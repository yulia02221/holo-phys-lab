// ============================================================================
// 实验 · 密立根油滴
// 传统教具难以展示：单个油滴在电场中的匀速上升 / 下降，以及"电量量子化"的测量过程
//   · 物理内核：src/experiments/millikan/physics.js（受力、终速、反演、最大公约数、布朗运动）
//   · 画面：油滴室（上下平行板电极 + 观察窗 + 喷雾口）、油滴喷雾器、读数显微镜、
//           高压直流电源（旋钮 / 极性开关 / 电压表）、计时器与 CCD 显示屏、线缆
//   · 电量来自对模拟油滴运动的测量：位置–时间曲线拟合出 v_f 与 v_r，再由公式反推 r 与 q
// ============================================================================
import * as THREE from 'three';
import { Experiment, sci } from '../../core/experiment.js';
import { CustomPlot, PALETTE, niceTicks } from '../../core/plotting.js';
import { VectorArrow, Trail } from '../../core/interact.js';
import { drawnTexture } from '../../core/textures.js';
import { LAB } from '../../core/environment.js';
import { tubeCable } from '../../core/props.js';
import * as P from './physics.js';

export const meta = {
  id: 'millikan',
  name: '密立根油滴',
  en: 'MILLIKAN OIL DROP',
  tagline: '油滴带电量的量子化与元电荷的测量',
};

// —— 场景尺寸（米；root 局部坐标，y = 0 为台面）——
const BASE_T = 0.016; // 底板厚
const CX = -0.02; // 油滴室中心
const CZ = -0.02;
const CH_R = 0.085; // 玻璃筒（观察窗）半径
const CH_Y0 = 0.105; // 下极板上表面高度
const GAP_VIS = 0.02; // 极板间距每毫米的显示高度（20 倍放大）
const PLATE_T = 0.012; // 极板厚
const PLATE_R = 0.094; // 极板半径
const ROD_R = 0.0052; // 导杆半径
const ROD_Y = CH_Y0 + 0.245; // 导杆顶端
const ROD_RAD = 0.106; // 导杆到中心的距离
const PORT_Y = CH_Y0 + 0.03; // 喷雾口高度
const SCOPE_X = 0.185; // 显微镜立柱
const SCOPE_Y = CH_Y0 + 0.07; // 显微镜光轴（随间隙中心升降）
const MON_X = 0.43; // CCD 显示屏
const MON_Z = 0.1;
const PSU_X = -0.31; // 高压直流电源
const PSU_Z = -0.13;
const ATOM_X = -0.44; // 喷雾器
const ATOM_Z = 0.09;
const N_DROP = P.N_DROP;
const MAXREC = 24; // 测量记录条数
const REC_STRIDE = 10;
const BATCH_N = 8; // "依次测量"一次测量的油滴数
const SCREEN_W = 512;
const SCREEN_H = 320;
const PANEL_W = 512;
const PANEL_H = 256;
const TRAIL_MAX = 420;

// —— 状态量索引（Float64Array）——
const I_T = 0; // 物理时间 (s)
const I_SEED = 1; // 随机数状态
const I_STUCK = 2; // 已粘到极板的油滴数
const I_SEG = 3; // 匀速段测量累加器（P.SEG_STRIDE = 12）
const I_NEXT = 15; // 下次结算的窗口时长
const I_V0 = 16; // 无场下落终速（带符号，m/s）
const I_HAVE0 = 17;
const I_T0_0 = 18; // 该段起点时间
const I_Y0_0 = 19; // 拟合直线在起点的截距
const I_V1 = 20; // 加场终速（带符号，m/s）
const I_HAVE1 = 21;
const I_T0_1 = 22;
const I_Y0_1 = 23;
const I_U1 = 24; // 加场段测量时的电压 (V)
const I_D1 = 25; // 加场段测量时的极板间距 (m)
const I_SEQ = 26; // 自动测量：0 待机 / 1 测 v_f / 2 测 v_r / 3 批量
const I_SEQT = 27; // 阶段计时 (s)
const I_SEQI = 28; // 批量：当前油滴序号
const I_NREC = 29; // 记录条数
const I_SPRAY = 30; // 喷雾动画计时 (s)
const HDR = 31;
const I_DROPS = HDR; // 油滴：N_DROP × P.STRIDE
const I_REC = I_DROPS + N_DROP * P.STRIDE; // 记录：MAXREC × REC_STRIDE
const N_STATE = I_REC + MAXREC * REC_STRIDE;

const _m4 = new THREE.Matrix4();
const _c = new THREE.Color();
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const COL_DROP = new THREE.Color(0xffe0b0);
const COL_SEL = new THREE.Color(0x7dffb0);
const C_FALL = PALETTE.cyan;
const C_RISE = PALETTE.amber;

/** 图像用环形缓冲 */
class Ring {
  constructor(max, cols) {
    this.max = max;
    this.cols = cols;
    this.d = new Float32Array(max * cols);
    this.n = 0;
    this.head = 0;
  }
  push(a, b, c) {
    const o = this.head * this.cols;
    this.d[o] = a;
    this.d[o + 1] = b;
    if (this.cols > 2) this.d[o + 2] = c;
    this.head = (this.head + 1) % this.max;
    if (this.n < this.max) this.n++;
  }
  /** 第 i 个样本（0 为最旧）的第 c 列 */
  at(i, c) {
    return this.d[((this.head - this.n + i + this.max * 2) % this.max) * this.cols + c];
  }
  clear() {
    this.n = 0;
    this.head = 0;
  }
}

export class MillikanExperiment extends Experiment {
  constructor(ctx) {
    super(ctx);
    Object.assign(this, meta);
    this.physicsDt = 1 / 240;
    this.historyInterval = 0.2;
    this.sampleInterval = 1 / 60;
    this.camera = { position: [0.3, 1.66, 1.95], target: [0, 1.12, 0] };
    this.activePreset = 'standard';
    this._pop = P.makePopulation();
    this._env = null;
    this._envKey = '';
    this._labels = [];
    this._arrows = [];
    this._dragPlane = new THREE.Plane();
    this._wasPaused = false;
    this._dragging = false;
    this._yt = new Ring(600, 3); // 被测油滴：物理时间、y(mm)、电场开关
    this._bt = new Ring(600, 3); // 布朗运动：物理时间、x(μm)、z(μm)
    this._scrKey = '';
    this._panelKey = '';
    this._k0 = new THREE.Vector3();
    this._u0 = 400;
    this.tips = [
      '先点"自动测量"：仪器先撤电场测下落终速 v_f，再加电场测上升终速 v_r，最后反推半径 r 与电量 q。',
      '油滴在电场中匀速上升：电场力、浮力与粘滞阻力平衡。拖动上极板改变间距 d，观察上升速度的变化。',
      '把电压从 300 V 改到 450 V 再测同一个油滴：q 不变，但 v_r 变了——电量是油滴固有的。',
      '测完 3 个以上油滴后看"q 直方图"：所有电量都落在 e 的整数倍上，这就是电荷量子化。',
      '把布朗运动强度调到 4、时间流速调到 8：油滴不再走直线，而是不断抖动——这是空气分子撞击的结果。',
      '极板间距只有 5–10 mm，油滴直径约 2–3 μm：画面里的油滴和间距都放大了 20 倍以上。',
      '想测得更准，就把时间流速调大（物理时间走得快，采样点更多）或把布朗运动强度调小。',
    ];
  }

  // ------------------------------------------------------------------ 参数
  defineParams() {
    return [
      { key: 'U', label: '极板电压 U', unit: 'V', min: 0, max: 600, step: 5, value: 400, group: '电场 · FIELD', hint: '也可直接拖拽电源旋钮' },
      { key: 'd', label: '极板间距 d', unit: 'mm', min: 5, max: 10, step: 0.1, value: 6, group: '电场 · FIELD', hint: '也可直接拖拽上极板', onChange: (v, e) => e._invalidate('极板间距改变，测量数据已清除') },
      { key: 'pol', label: '极性', type: 'select', value: 0, options: [{ value: 0, label: '上极板接正（油滴上升）' }, { value: 1, label: '上极板接负（油滴加速下落）' }], group: '电场 · FIELD' },
      { key: 'field', label: '加电场 / 撤电场', type: 'toggle', value: false, group: '电场 · FIELD', hint: '撤电场测 v_f，加电场测 v_r' },
      { key: 'oil', label: '油品（密度）', type: 'select', value: 0, options: P.OILS.map((o, i) => ({ value: i, label: o.label })), group: '油滴 · DROPS', onChange: (v, e) => e._invalidate('油品改变，测量数据已清除') },
      { key: 'T', label: '空气温度 T', unit: 'K', min: 273, max: 323, step: 1, value: 293, group: '油滴 · DROPS', hint: '影响空气粘滞系数 η（293 K ≈ 20 °C）', onChange: (v, e) => e._invalidate('温度改变，测量数据已清除') },
      { key: 'drop', label: '被测油滴', type: 'select', value: 0, options: Array.from({ length: N_DROP }, (_, i) => ({ value: i, label: `油滴 #${i + 1}` })), group: '油滴 · DROPS', hint: '也可在画面中点击油滴', onChange: (v, e) => e._clearMeas() },
      { key: 'rate', label: '时间流速', unit: '×', min: 1, max: 100, step: 1, value: 20, group: '显示 · VIEW', hint: '真实油滴穿过极板需数十秒' },
      { key: 'brown', label: '布朗运动强度', unit: '×', min: 0, max: 8, step: 0.1, value: 1, group: '显示 · VIEW', hint: '1 = 物理真实值；调大可看清抖动' },
    ];
  }

  _set(o) {
    for (const [k, v] of Object.entries(o)) this.params[k] = v;
  }

  definePresets() {
    return [
      { id: 'standard', name: '标准测量', desc: '400 V、间距 6 mm：先撤电场测 v_f，再加电场测 v_r，反推 r 与 q。', apply: (e) => e._set({ U: 400, d: 6, pol: 0, field: false, oil: 0, T: 293, drop: 0, rate: 20, brown: 1 }) },
      { id: 'voltage', name: '改变电压对比', desc: '300 V 下测一次，再把电压改到 450 V 测同一个油滴：q 不变，v_r 改变。', apply: (e) => e._set({ U: 300, d: 6, pol: 0, field: false, oil: 0, T: 293, drop: 0, rate: 20, brown: 1 }) },
      { id: 'high', name: '高电场', desc: '600 V、间距 5 mm（E = 120 kV/m）：油滴上升很快，注意它会很快粘到上极板。', apply: (e) => e._set({ U: 600, d: 5, pol: 0, field: false, oil: 0, T: 293, drop: 0, rate: 20, brown: 1 }) },
      { id: 'low', name: '低电场', desc: '200 V、间距 8 mm（E = 25 kV/m）：电场力小于重力，油滴只是下落地更慢。', apply: (e) => e._set({ U: 200, d: 8, pol: 0, field: false, oil: 0, T: 293, drop: 0, rate: 20, brown: 1 }) },
      { id: 'other', name: '不同油滴', desc: '换一个油滴（#8）测量：它的半径与电荷数都不同，q 应当是 e 的另一个整数倍。', apply: (e) => e._set({ U: 400, d: 6, pol: 0, field: false, oil: 0, T: 293, drop: 7, rate: 20, brown: 1 }) },
      { id: 'brown', name: '布朗运动观察', desc: '布朗强度 ×4、时间流速 8×：油滴明显偏离直线运动，测量速度的重复性变差。', apply: (e) => e._set({ U: 400, d: 6, pol: 0, field: false, oil: 0, T: 293, drop: 0, rate: 8, brown: 4 }) },
      { id: 'reverse', name: '反向电场', desc: '上极板接负：带负电的油滴被向下拉，测到的是"加速下落"的速度，公式同样适用。', apply: (e) => e._set({ U: 400, d: 6, pol: 1, field: false, oil: 0, T: 293, drop: 0, rate: 20, brown: 1 }) },
    ];
  }

  defineActions() {
    return [
      { id: 'measure', label: '自动测量该油滴', primary: true, hint: '重新喷雾 → 撤电场测 v_f → 加电场测 v_r → 反推 r、q', run: (e) => e.startMeasure() },
      { id: 'field', label: '加电场 / 撤电场', hint: '手动切换电场：撤电场测下落终速，加电场测加场终速', run: (e) => e.setParam('field', !e.params.field) },
      { id: 'batch', label: `依次测量 ${BATCH_N} 个油滴`, hint: '对前 8 个油滴逐个自动测量，用于求元电荷', run: (e) => e.startBatch() },
      { id: 'spray', label: '重新喷雾', hint: '让油滴重新进入油滴室（半径与电荷数不变）', run: (e) => e.spray() },
      { id: 'clear', label: '清除测量数据', run: (e) => e.clearData() },
    ];
  }

  // ------------------------------------------------------------------ 教学数据
  defineTasks() {
    return [
      {
        id: 'quant',
        title: '测出油滴电量并验证量子化',
        prompt: '点击"自动测量该油滴"：由测得的 v_f 与 v_r 反推电量 q，确认它是元电荷 e 的整数倍（偏差小于 3%）。',
        hint: '测量完成后看右侧"电量 q / e"：它应当非常接近一个整数。',
        explain: '油滴所带电荷只能是电子电荷的整数倍：q = n·e。密立根正是由此测得元电荷 e = 1.602×10⁻¹⁹ C。',
        check: (e) => {
          const recs = e._records();
          let best = null;
          for (const r of recs) {
            const dev = P.chargeDeviation(r.q);
            if (!best || dev < best.dev) best = { dev, r };
          }
          if (!best) return { done: false, progress: 0, note: '尚未完成测量：请点击"自动测量该油滴"' };
          return {
            done: best.dev < 0.03,
            progress: Math.min(1, 1 - best.dev / 0.03),
            note: `油滴 #${best.r.drop + 1}：q = ${(best.r.q / P.QE).toFixed(3)} e，偏差 ${(best.dev * 100).toFixed(2)}%`,
          };
        },
      },
      {
        id: 'gcd',
        title: '由多个油滴求元电荷',
        prompt: '点击"依次测量 8 个油滴"（或手动测 3 个以上不同的油滴），用最大公约数法求出元电荷 e（与理论值偏差小于 3%）。',
        hint: '测得的电量各不相同，但都是同一个最小电量的整数倍——这个最小电量就是 e。',
        explain: '把若干个油滴的电量放在一起求最大公约数：q₁ = n₁·e、q₂ = n₂·e……公约数正是 e。这是最早直接测出元电荷的方法。',
        check: (e) => {
          const recs = e._records();
          const seen = new Set();
          const qs = [];
          for (const r of recs) {
            if (seen.has(r.drop)) continue;
            seen.add(r.drop);
            qs.push(r.q);
          }
          if (qs.length < 3) return { done: false, progress: qs.length / 3, note: `已测 ${qs.length} 个不同油滴（至少需要 3 个）` };
          const g = P.findElementaryCharge(qs);
          const rel = g ? Math.abs(g.e / P.QE - 1) : 1;
          return {
            done: rel < 0.03,
            progress: Math.min(1, 1 - rel / 0.03),
            note: g ? `由 ${qs.length} 个油滴求得 e = ${sci(g.e, 3)} C（偏差 ${(rel * 100).toFixed(2)}%）` : '数据不足',
          };
        },
      },
      {
        id: 'voltage',
        title: '改变电压验证电量不变',
        prompt: '在两个差别明显的电压下（例如 300 V 与 450 V）测量同一个油滴，确认两次得到的 q 相同（偏差小于 3%）。',
        hint: '先在当前电压下点"自动测量"，再把电压 U 改掉，重新点一次"自动测量"。',
        explain: '电压只改变电场力与油滴的运动速度，不改变油滴本身带的电荷。所以 q 与电压无关，而 v_r 随电压明显变化。',
        check: (e) => {
          const recs = e._records();
          let pair = false;
          for (let i = 0; i < recs.length; i++) {
            for (let j = i + 1; j < recs.length; j++) {
              const a = recs[i];
              const b = recs[j];
              if (a.drop !== b.drop) continue;
              if (Math.abs(a.U - b.U) < 0.1 * Math.max(a.U, b.U)) continue;
              pair = true;
              const rel = Math.abs(a.q / b.q - 1);
              if (rel < 0.03) return { done: true, progress: 1, note: `油滴 #${a.drop + 1}：${a.U} V 与 ${b.U} V 的 q 相差 ${(rel * 100).toFixed(2)}%` };
            }
          }
          return { done: false, progress: pair ? 0.8 : Math.min(0.5, recs.length * 0.25), note: pair ? '两个电压下测得的 q 相差超过 3%，请重新测量' : '需要在两个不同电压下各测一次同一个油滴' };
        },
      },
      {
        id: 'radius',
        title: '由下落终速反推油滴半径',
        prompt: '测量任意一个油滴，用 r = √(9η·v_f/(2Δρ·g))（含 Cunningham 修正）由 v_f 反推半径，与油滴的真实半径比较（偏差小于 3%）。',
        hint: '右侧读数同时给出"反推半径"与"真实半径"，两者应当一致。',
        explain: '油滴匀速下落时重力（减去浮力）与斯托克斯阻力平衡：v_f = 2Δρ·g·r²·C/(9η)。因此只要测出 v_f，就能算出油滴半径——这是整个测量的第一步。',
        check: (e) => {
          const recs = e._records();
          let best = null;
          for (const r of recs) {
            const rt = e._pop.r[r.drop];
            const dev = Math.abs(r.r / rt - 1);
            if (!best || dev < best.dev) best = { dev, r, rt };
          }
          if (!best) return { done: false, progress: 0, note: '尚未完成测量' };
          return {
            done: best.dev < 0.03,
            progress: Math.min(1, 1 - best.dev / 0.03),
            note: `油滴 #${best.r.drop + 1}：反推 ${(best.r.r * 1e6).toFixed(3)} μm，真实 ${(best.rt * 1e6).toFixed(3)} μm，偏差 ${(best.dev * 100).toFixed(2)}%`,
          };
        },
      },
      {
        id: 'brown',
        title: '观察布朗运动',
        prompt: '把"布朗运动强度"调到 3 以上、"时间流速"调到 10 以下，观察被测油滴的横向抖动（图中"布朗运动"曲线）。',
        hint: '布朗运动是空气分子不断撞击油滴的结果：油滴越小，抖动越明显。',
        explain: '油滴的均方位移 ⟨Δr²⟩ = 2Dt，D = k_B·T/(6π·η·r)。它给终速的测量带来约 1% 的随机误差——密立根当年正是靠长时间测量与多次平均克服了这一点。',
        check: (e) => {
          const q = e.params;
          const ok = q.brown >= 3 && q.rate <= 10;
          // 横向位置的摆动幅度（布朗运动使其不断变化）
          const ring = e._bt;
          let lo = Infinity;
          let hi = -Infinity;
          for (let i = 0; i < ring.n; i++) {
            const v = ring.at(i, 1);
            if (v < lo) lo = v;
            if (v > hi) hi = v;
          }
          const range = ring.n > 1 ? hi - lo : 0;
          return {
            done: ok && range > 10,
            progress: Math.min(1, Math.min(1, q.brown / 3) * 0.4 + (q.rate <= 10 ? 0.3 : 0) + Math.min(0.3, range / 60)),
            note: `强度 ×${q.brown.toFixed(1)}，流速 ${q.rate}×，横向摆动 ${range.toFixed(1)} μm`,
          };
        },
      },
    ];
  }

  defineKnowledge() {
    return [
      {
        title: '油滴的受力与终速',
        html: `油滴在竖直方向受三个力：重力 m·g（向下）、空气浮力（向上，等于同体积空气的重量）、粘滞阻力 6π·η·r·v（与速度相反），加上电场后还有电场力 q·E：
        <div class="formula">m·dv/dt = −m·g + F<sub>浮</sub> − 6π·η·r·v/C + q·E</div>
        油滴质量极小（10⁻¹⁵ kg 量级），速度弛豫时间只有 10⁻⁵ s，所以它几乎瞬间就达到终速，匀速运动：
        <div class="formula">v<sub>f</sub> = 2(ρ<sub>油</sub> − ρ<sub>空气</sub>)·g·r²·C/(9η)</div>`,
      },
      {
        title: 'Cunningham 修正',
        html: `油滴半径只有 1 μm 左右，与空气分子的平均自由程（约 68 nm）可比拟，分子会在油滴表面"滑移"，实际阻力比斯托克斯定律小：
        <div class="formula">C = 1 + b/(p·r)，　b = 6.17×10⁻⁶ m·cmHg ≈ 8.23×10⁻³ Pa·m</div>
        r = 1 μm、1 atm 时 C ≈ 1.08：不修正会让算出的半径偏小约 4%，电量偏小约 11%。`,
      },
      {
        title: '由两个终速反推电量',
        html: `先撤掉电场测下落终速 v<sub>f</sub>，再加上电场测上升终速 v<sub>r</sub>。阻力系数 k = 6πηr/C 在两次测量中相同，因此
        <div class="formula">q·E = k·(v<sub>f</sub> + v<sub>r</sub>)，　E = U/d</div>
        代入 k = m'g/v<sub>f</sub> 得
        <div class="formula">q = (4/3)·π·r³·(ρ<sub>油</sub> − ρ<sub>空气</sub>)·g·(v<sub>f</sub> + v<sub>r</sub>)/(E·v<sub>f</sub>)</div>
        其中半径 r 由 v<sub>f</sub> 反推。若油滴在电场中加速下落，则用通用式 q = m'g·|v₁ − v₀|/(E·|v₀|)。`,
      },
      {
        title: '电量量子化与元电荷',
        html: `对许多油滴重复测量，会发现所有电量都是同一个最小值的整数倍：
        <div class="formula">q = n·e，　e = 1.602176634×10⁻¹⁹ C</div>
        把若干个 q 放在一起求"最大公约数"就得到 e。这直接证明了电荷是不连续的——电子带有基本电荷。`,
      },
      {
        title: '布朗运动与测量精度',
        html: `空气分子不断撞击油滴，使它做随机游走：
        <div class="formula">⟨Δr²⟩ = 2·D·t，　D = k<sub>B</sub>·T/(6π·η·r)</div>
        r = 1 μm 的油滴在 10 s 内抖动约 15 μm，相对 1 mm 的下落距离约 1.5%。这就是测量必须用"位置–时间直线拟合"并多次平均的原因。`,
      },
      {
        title: '密立根的历史意义',
        html: `1909–1917 年，密立根用"油滴法"测得 e = (4.774 ± 0.009)×10⁻¹⁰ esu（换算为 1.592×10⁻¹⁹ C，偏低约 0.6%，原因是当时采用的空气粘滞系数偏小）。
        <div class="formula">e = 1.602176634×10⁻¹⁹ C（现代精确值）</div>
        这项工作为电荷的量子化提供了直接证据，密立根因此获得 1923 年诺贝尔物理学奖。`,
      },
    ];
  }

  defineExtensions() {
    return [
      { q: '为什么不能直接用"油滴带几个电子"来算，而要测速度？', a: '因为油滴上的电子数无法直接看到。密立根的做法是：测出油滴在无电场和有电场时的两个匀速速度，由力学平衡反推电量，再对许多油滴的电量求最大公约数。' },
      { q: '电压越高，测得的电量会变大吗？', a: '不会。电压只改变电场力，从而改变油滴的上升速度 v_r；油滴带的电荷 q 是它固有的属性，与电压无关。把电压调高一倍，v_r 明显变大，但反推出的 q 不变。' },
      { q: '为什么要用"最大公约数"而不是取最小电量？', a: '因为最小的那个油滴未必只带一个电子（可能带 2 个、3 个）。只有当所有油滴的电荷数互质时，最大公约数才等于 e；这也是密立根要测大量油滴的原因。' },
      { q: '油滴为什么带负电？', a: '喷雾器把油吹成细小油滴时，油滴与空气、喷嘴摩擦会带上电荷，通常是负电（多带几个电子）。所以"上极板接正"时油滴上升，接负时加速下落。' },
      { q: '如果忽略空气浮力会怎样？', a: '空气密度约为油密度的 0.13%，忽略浮力会让算出的半径与电量都偏大 0.13% 左右。虽然很小，但密立根的测量精度达到 0.1%，所以必须扣除。' },
      { q: '为什么测量时要先"撤电场"再"加电场"？', a: '撤电场时油滴只受重力与阻力，测到的 v_f 用来求半径；加电场后油滴上升（或加速下落），两个速度之差给出电场力，从而求出电量。两个速度缺一不可。' },
    ];
  }

  // ------------------------------------------------------------------ 图像
  defineGraphs() {
    return [
      new CustomPlot({
        title: '被测油滴位置–时间（斜率 = 速度）',
        height: 200,
        xLabel: 't (s)',
        yLabel: 'y (mm)',
        onSample: (e) => e._sampleYT(),
        draw: function (g, w, h, e) {
          e._drawYT(this, g, w, h);
        },
      }),
      new CustomPlot({
        title: '多个油滴的电量 q（直方图：量子化台阶）',
        height: 190,
        xLabel: 'q / e',
        yLabel: '油滴数',
        onSample: () => {},
        draw: function (g, w, h, e) {
          e._drawHist(this, g, w, h);
        },
      }),
      new CustomPlot({
        title: 'q–1/U 关系（同一油滴换电压：q 不变）',
        height: 180,
        xLabel: '1000/U (1/kV)',
        yLabel: 'q / e',
        onSample: () => {},
        draw: function (g, w, h, e) {
          e._drawQU(this, g, w, h);
        },
      }),
      new CustomPlot({
        title: 'v_f–r² 关系（验证斯托克斯定律）',
        height: 180,
        xLabel: 'r² (μm²)',
        yLabel: 'v_f (mm/s)',
        onSample: () => {},
        draw: function (g, w, h, e) {
          e._drawVr(this, g, w, h);
        },
      }),
      new CustomPlot({
        title: '布朗运动：被测油滴的横向位移',
        height: 170,
        xLabel: 't (s)',
        yLabel: 'μm',
        onSample: (e) => e._sampleBT(),
        draw: function (g, w, h, e) {
          e._drawBT(this, g, w, h);
        },
      }),
    ];
  }

  // ------------------------------------------------------------------ 场景
  build() {
    const { mat } = this.ctx;
    const add = (geo, material, cast = true, receive = true, parent = this.root) => {
      const m = new THREE.Mesh(geo, material);
      m.castShadow = cast;
      m.receiveShadow = receive;
      parent.add(m);
      return m;
    };

    // —— 底板 ——
    const base = add(new THREE.BoxGeometry(1.16, BASE_T, 0.46), mat.blackAnodized);
    base.position.set(0, BASE_T / 2, 0);

    // —— 油滴室 ——
    const ch = new THREE.Group();
    ch.position.set(CX, 0, CZ);
    this.root.add(ch);
    // 支柱 + 下极板
    const pedH = CH_Y0 - PLATE_T - BASE_T;
    const ped = add(new THREE.CylinderGeometry(0.036, 0.042, pedH, 40), mat.darkMetal, true, true, ch);
    ped.position.y = BASE_T + pedH / 2;
    const lowPlate = add(new THREE.CylinderGeometry(PLATE_R, PLATE_R, PLATE_T, 64), mat.darkMetal, true, true, ch);
    lowPlate.position.y = CH_Y0 - PLATE_T / 2;
    const lowRing = add(new THREE.TorusGeometry(PLATE_R * 0.98, 0.0025, 10, 96).rotateX(Math.PI / 2), mat.brass, false, false, ch);
    lowRing.position.y = CH_Y0 + 0.001;
    // 上极板（可拖拽，随间距 d 升降）
    this.upperPlate = new THREE.Group();
    this.upperPlate.position.set(0, CH_Y0 + 6 * GAP_VIS, 0);
    ch.add(this.upperPlate);
    const upPlate = add(new THREE.CylinderGeometry(PLATE_R, PLATE_R, PLATE_T, 64), mat.darkMetal, true, true, this.upperPlate);
    upPlate.position.y = PLATE_T / 2;
    const upRing = add(new THREE.TorusGeometry(PLATE_R * 0.98, 0.0025, 10, 96).rotateX(Math.PI / 2), mat.brass, false, false, this.upperPlate);
    upRing.position.y = -0.001;
    const hub = add(new THREE.CylinderGeometry(0.014, 0.014, 0.02, 24), mat.brass, true, true, this.upperPlate);
    hub.position.y = PLATE_T + 0.01;
    for (let i = 0; i < 3; i++) {
      const a = (i * 2 * Math.PI) / 3 + Math.PI / 6;
      const ear = add(new THREE.BoxGeometry(0.03, 0.01, 0.018), mat.darkMetal, true, true, this.upperPlate);
      ear.position.set(Math.cos(a) * (ROD_RAD - 0.006), PLATE_T / 2, Math.sin(a) * (ROD_RAD - 0.006));
      ear.rotation.y = -a;
    }
    // 三根导杆（固定在底板上，上极板沿其滑动）
    const rodH = ROD_Y - BASE_T;
    for (let i = 0; i < 3; i++) {
      const a = (i * 2 * Math.PI) / 3 + Math.PI / 6;
      const rod = add(new THREE.CylinderGeometry(ROD_R, ROD_R, rodH, 20), mat.steel, true, true, ch);
      rod.position.set(Math.cos(a) * ROD_RAD, BASE_T + rodH / 2, Math.sin(a) * ROD_RAD);
      const nut = add(new THREE.CylinderGeometry(0.009, 0.009, 0.008, 6), mat.brass, true, true, ch);
      nut.position.set(Math.cos(a) * ROD_RAD, ROD_Y + 0.004, Math.sin(a) * ROD_RAD);
    }
    // 观察窗玻璃筒（随间距伸缩）
    const glass = mat.glass.clone();
    glass.userData.shared = false;
    glass.opacity = 0.06;
    glass.envMapIntensity = 0.5;
    glass.side = THREE.FrontSide;
    this.glassCyl = add(new THREE.CylinderGeometry(CH_R, CH_R, 1, 56, 1, true).translate(0, 0.5, 0), glass, false, false, ch);
    this.glassCyl.position.y = CH_Y0;
    // 喷雾口
    const port = add(new THREE.CylinderGeometry(0.006, 0.006, 0.05, 20).rotateZ(Math.PI / 2), mat.brass, true, true, ch);
    port.position.set(-CH_R - 0.022, PORT_Y, 0);
    const portTip = add(new THREE.CylinderGeometry(0.004, 0.007, 0.014, 20).rotateZ(-Math.PI / 2), mat.steel, true, true, ch);
    portTip.position.set(-CH_R - 0.002, PORT_Y, 0);
    this.sprayMat = new THREE.MeshBasicMaterial({ color: 0xbfe8ff, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    this.sprayMat.userData.shared = false;
    this.sprayCone = add(new THREE.ConeGeometry(0.03, 0.07, 24, 1, true).rotateZ(Math.PI / 2), this.sprayMat, false, false, ch);
    this.sprayCone.position.set(-CH_R + 0.035, PORT_Y, 0);
    // 照明灯（照亮油滴）
    const lamp = add(new THREE.CylinderGeometry(0.016, 0.02, 0.04, 28).rotateX(Math.PI / 2), mat.darkMetal, true, true, ch);
    lamp.position.set(0, CH_Y0 + 0.06, -CH_R - 0.022);
    const lampLens = add(new THREE.CircleGeometry(0.014, 28), mat.glow(0xfff0d0, 1.5), false, false, ch);
    lampLens.position.set(0, CH_Y0 + 0.06, -CH_R - 0.0015);
    const lampArm = add(new THREE.CylinderGeometry(0.004, 0.004, CH_Y0 + 0.06 - BASE_T, 12), mat.steel, true, true, ch);
    lampArm.position.set(0, (CH_Y0 + 0.06 + BASE_T) / 2, -CH_R - 0.03);

    // —— 油滴（实例化小球）——
    const dMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    dMat.userData.shared = false;
    this.drops = new THREE.InstancedMesh(new THREE.SphereGeometry(0.0034, 14, 10), dMat, N_DROP);
    this.drops.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.drops.setColorAt(0, new THREE.Color(1, 1, 1));
    this.drops.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.drops.frustumCulled = false;
    this.drops.castShadow = false;
    ch.add(this.drops);
    // 被测油滴标记环
    this.selRing = add(new THREE.TorusGeometry(0.0075, 0.0007, 8, 40), mat.glow(0x7dffb0, 1.9), false, false, ch);
    // 点击代理（不可见，便于在油滴室中点选油滴）
    this.proxy = add(new THREE.CylinderGeometry(CH_R, CH_R, 1, 24, 1, true).translate(0, 0.5, 0), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }), false, false, ch);
    this.proxy.position.y = CH_Y0;

    // —— 油滴喷雾器 ——
    const atom = new THREE.Group();
    atom.position.set(ATOM_X, 0, ATOM_Z);
    this.root.add(atom);
    const bottle = add(new THREE.CylinderGeometry(0.034, 0.036, 0.1, 40, 1, true), glass, false, false, atom);
    bottle.position.y = BASE_T + 0.05;
    const oilMat = mat.std({ color: 0x3a2808, metalness: 0, roughness: 0.25 });
    const oil = add(new THREE.CylinderGeometry(0.031, 0.033, 0.05, 40), oilMat, false, false, atom);
    oil.position.y = BASE_T + 0.026;
    const cap = add(new THREE.CylinderGeometry(0.036, 0.038, 0.022, 40), mat.darkMetal, true, true, atom);
    cap.position.y = BASE_T + 0.111;
    const nozzle = add(new THREE.CylinderGeometry(0.005, 0.005, 0.06, 18).rotateZ(Math.PI / 2), mat.brass, true, true, atom);
    nozzle.position.set(0.05, BASE_T + 0.118, 0);
    const bulb = add(new THREE.SphereGeometry(0.027, 28, 20), mat.rubber, true, true, atom);
    bulb.position.set(-0.052, BASE_T + 0.135, 0);
    const neck = add(new THREE.CylinderGeometry(0.006, 0.006, 0.04, 14).rotateZ(0.6), mat.steel, true, true, atom);
    neck.position.set(-0.026, BASE_T + 0.125, 0);

    // —— 读数显微镜 ——
    this.scope = new THREE.Group();
    this.scope.position.set(0, SCOPE_Y, CZ);
    this.root.add(this.scope);
    const tube = add(new THREE.CylinderGeometry(0.016, 0.016, 0.15, 32).rotateZ(Math.PI / 2), mat.blackAnodized, true, true, this.scope);
    tube.position.set(SCOPE_X - 0.012, 0, 0);
    const obj = add(new THREE.CylinderGeometry(0.011, 0.014, 0.03, 28).rotateZ(Math.PI / 2), mat.brass, true, true, this.scope);
    obj.position.set(SCOPE_X - 0.102, 0, 0);
    const lens = add(new THREE.CylinderGeometry(0.0095, 0.0095, 0.003, 24).rotateZ(Math.PI / 2), mat.phys({ color: 0x0a1820, metalness: 0.4, roughness: 0.15, clearcoat: 1, clearcoatRoughness: 0.1, envMapIntensity: 0.5 }), false, false, this.scope);
    lens.position.set(SCOPE_X - 0.118, 0, 0);
    const eye = add(new THREE.CylinderGeometry(0.013, 0.015, 0.03, 28).rotateZ(Math.PI / 2), mat.blackAnodized, true, true, this.scope);
    eye.position.set(SCOPE_X + 0.078, 0, 0);
    const cup = add(new THREE.TorusGeometry(0.0135, 0.004, 12, 32).rotateY(Math.PI / 2), mat.rubber, true, true, this.scope);
    cup.position.set(SCOPE_X + 0.094, 0, 0);
    // 目镜刻度尺
    const reticle = drawnTexture(
      (g, w, h) => {
        g.fillStyle = '#06111a';
        g.fillRect(0, 0, w, h);
        g.strokeStyle = 'rgba(160,230,255,0.85)';
        g.fillStyle = 'rgba(190,235,255,0.85)';
        g.lineWidth = 2;
        for (let i = 0; i <= 20; i++) {
          const x = 10 + (i * (w - 20)) / 20;
          const big = i % 5 === 0;
          g.beginPath();
          g.moveTo(x, h * 0.2);
          g.lineTo(x, h * (big ? 0.75 : 0.5));
          g.stroke();
          if (big) {
            g.font = `${Math.round(h * 0.3)}px Bahnschrift, Consolas, sans-serif`;
            g.textAlign = 'center';
            g.textBaseline = 'top';
            g.fillText(String(i / 5), x, h * 0.78);
          }
        }
      },
      { w: 256, h: 64 }
    );
    const retMat = new THREE.MeshStandardMaterial({ map: reticle, roughness: 0.5, metalness: 0.2, emissive: 0xffffff, emissiveMap: reticle, emissiveIntensity: 0.35 });
    retMat.userData.shared = false;
    const ret = add(new THREE.PlaneGeometry(0.06, 0.015), retMat, false, false, this.scope);
    ret.position.set(SCOPE_X + 0.02, 0.0235, 0.0165);
    const retBack = add(new THREE.BoxGeometry(0.066, 0.021, 0.004), mat.darkMetal, true, true, this.scope);
    retBack.position.set(SCOPE_X + 0.02, 0.0235, 0.0145);
    const clamp = add(new THREE.BoxGeometry(0.03, 0.05, 0.05), mat.darkMetal, true, true, this.scope);
    clamp.position.set(SCOPE_X, 0, 0);
    const knob = add(new THREE.CylinderGeometry(0.011, 0.011, 0.014, 24).rotateX(Math.PI / 2), mat.brass, true, true, this.scope);
    knob.position.set(SCOPE_X, -0.004, 0.032);
    // 立柱与底座
    const postH = 0.4 - BASE_T;
    const post = add(new THREE.CylinderGeometry(0.011, 0.011, postH, 24), mat.steel, true, true);
    post.position.set(SCOPE_X, BASE_T + postH / 2, CZ - 0.03);
    const foot = add(new THREE.BoxGeometry(0.08, 0.018, 0.09), mat.darkMetal, true, true);
    foot.position.set(SCOPE_X, BASE_T + 0.009, CZ - 0.02);
    const postTop = add(new THREE.CylinderGeometry(0.014, 0.014, 0.01, 20), mat.brass, true, true);
    postTop.position.set(SCOPE_X, 0.405, CZ - 0.03);
    // 立柱刻度（游标）
    const vernier = drawnTexture(
      (g, w, h) => {
        g.fillStyle = '#0a1218';
        g.fillRect(0, 0, w, h);
        g.strokeStyle = 'rgba(180,235,255,0.8)';
        g.lineWidth = 2;
        for (let i = 0; i <= 40; i++) {
          const y = 8 + (i * (h - 16)) / 40;
          const big = i % 5 === 0;
          g.beginPath();
          g.moveTo(0, y);
          g.lineTo(w * (big ? 0.7 : 0.4), y);
          g.stroke();
        }
      },
      { w: 64, h: 512 }
    );
    const vMat = new THREE.MeshStandardMaterial({ map: vernier, roughness: 0.5, metalness: 0.2, emissive: 0xffffff, emissiveMap: vernier, emissiveIntensity: 0.25 });
    vMat.userData.shared = false;
    const vPlane = add(new THREE.PlaneGeometry(0.012, 0.3), vMat, false, false);
    vPlane.position.set(SCOPE_X + 0.0125, 0.24, CZ - 0.03);

    // —— 高压直流电源 ——
    const psu = add(new THREE.BoxGeometry(0.26, 0.15, 0.18), mat.darkMetal);
    psu.position.set(PSU_X, BASE_T + 0.075, PSU_Z);
    this.panelTex = drawnTexture((g, w, h) => this._drawPanel(g, w, h), { w: PANEL_W, h: PANEL_H });
    const panelMat = new THREE.MeshStandardMaterial({ map: this.panelTex, roughness: 0.5, metalness: 0.2, emissive: 0xffffff, emissiveMap: this.panelTex, emissiveIntensity: 0.45 });
    panelMat.userData.shared = false;
    const panel = add(new THREE.PlaneGeometry(0.24, 0.13), panelMat, false, false);
    panel.position.set(PSU_X, BASE_T + 0.075, PSU_Z + 0.0905);
    this.knob = new THREE.Group();
    this.knob.position.set(PSU_X + 0.062, BASE_T + 0.07, PSU_Z + 0.098);
    this.root.add(this.knob);
    add(new THREE.CylinderGeometry(0.021, 0.023, 0.016, 36).rotateX(Math.PI / 2), mat.steel, true, true, this.knob);
    const kMark = add(new THREE.BoxGeometry(0.003, 0.012, 0.002), mat.glowCyan, false, false, this.knob);
    kMark.position.set(0, 0.011, 0.0085);
    // 极性开关
    this.swBase = add(new THREE.BoxGeometry(0.02, 0.03, 0.006), mat.plasticBlack, true, true);
    this.swBase.position.set(PSU_X - 0.005, BASE_T + 0.036, PSU_Z + 0.093);
    this.swLever = new THREE.Group();
    this.swLever.position.set(PSU_X - 0.005, BASE_T + 0.036, PSU_Z + 0.096);
    this.root.add(this.swLever);
    add(new THREE.CylinderGeometry(0.0035, 0.0035, 0.02, 14).translate(0, 0.01, 0), mat.chrome, true, true, this.swLever);
    const termGeo = new THREE.CylinderGeometry(0.006, 0.006, 0.016, 18).rotateX(Math.PI / 2);
    const tPos = add(termGeo, mat.plasticRed);
    tPos.position.set(PSU_X - 0.095, BASE_T + 0.03, PSU_Z + 0.098);
    const tNeg = add(termGeo, mat.plasticBlack);
    tNeg.position.set(PSU_X - 0.06, BASE_T + 0.03, PSU_Z + 0.098);

    // —— 计时器 / CCD 显示屏 ——
    const mon = new THREE.Group();
    mon.position.set(MON_X, 0, MON_Z);
    mon.rotation.y = -0.32;
    this.root.add(mon);
    const monFoot = add(new THREE.BoxGeometry(0.12, 0.016, 0.09), mat.darkMetal, true, true, mon);
    monFoot.position.y = BASE_T + 0.008;
    const monNeck = add(new THREE.CylinderGeometry(0.01, 0.012, 0.07, 20), mat.steel, true, true, mon);
    monNeck.position.y = BASE_T + 0.05;
    const monBox = add(new THREE.BoxGeometry(0.3, 0.21, 0.03), mat.plasticBlack, true, true, mon);
    monBox.position.set(0, BASE_T + 0.19, 0);
    this.screenTex = drawnTexture((g, w, h) => this._drawScreen(g, w, h), { w: SCREEN_W, h: SCREEN_H });
    const scrMat = new THREE.MeshBasicMaterial({ map: this.screenTex, color: new THREE.Color(1.2, 1.2, 1.2) });
    scrMat.userData.shared = false;
    const scr = add(new THREE.PlaneGeometry(0.275, 0.172), scrMat, false, false, mon);
    scr.position.set(0, BASE_T + 0.19, 0.0155);

    // —— 线缆 ——
    this.root.add(tubeCable([[ATOM_X + 0.08, BASE_T + 0.118, ATOM_Z], [-0.3, 0.05, 0.07], [-0.2, 0.06, 0.03], [CX - CH_R - 0.047, PORT_Y, CZ]], 0.0035, mat.rubber));
    this.root.add(tubeCable([[PSU_X - 0.095, BASE_T + 0.03, PSU_Z + 0.106], [-0.42, 0.02, -0.02], [-0.3, 0.03, 0.02], [CX - ROD_RAD * 0.87, ROD_Y + 0.012, CZ - ROD_RAD * 0.5]], 0.0032, mat.plasticRed));
    this.root.add(tubeCable([[PSU_X - 0.06, BASE_T + 0.03, PSU_Z + 0.106], [-0.25, 0.02, -0.05], [-0.16, 0.02, 0.03], [CX - 0.03, CH_Y0 - 0.004, CZ + 0.085]], 0.0032, mat.rubber));
    this.root.add(tubeCable([[SCOPE_X + 0.04, BASE_T + 0.02, CZ + 0.02], [0.26, 0.02, 0.06], [0.34, 0.02, 0.09], [MON_X - 0.04, BASE_T + 0.02, MON_Z - 0.01]], 0.003, mat.rubber));

    // —— 轨迹 ——
    this.trail = new Trail({ max: TRAIL_MAX, color: 0x7dffb0, width: 1.6, fade: true, minStep: 0.0004 });
    this.root.add(this.trail.line);

    // —— 受力矢量 ——
    for (let i = 0; i < 3; i++) {
      const a = new VectorArrow({ color: 0xffb454, radius: 0.0014, headLength: 0.012, headRadius: 0.004 });
      this.root.add(a.group);
      this._arrows.push(a);
    }

    // —— 空间标签 ——
    const L = this.ctx.labels;
    const world = (x, y, z) => _w.set(x, y + LAB.benchY, z);
    this.labChamber = L.add({ text: () => `油滴室 · d = ${this.params.d.toFixed(1)} mm · E = ${(this._fieldE() / 1e3).toFixed(1)} kV/m`, position: () => world(CX, this.upperPlate.position.y + 0.06, CZ), color: 'cyan', offset: [0, -4] });
    this.labDrop = L.add({
      text: () => {
        const s = this.state;
        const sel = this.params.drop;
        const r = this._pop.r[sel];
        const q = this.params;
        return `被测油滴 #${sel + 1} · r = ${(r * 1e6).toFixed(2)} μm · ${q.field ? '加电场' : '撤电场'}`;
      },
      position: () => {
        const s = this.state;
        const sel = this.params.drop;
        const o = I_DROPS + sel * P.STRIDE;
        const d = this.params.d * 1e-3;
        let y = s.length ? s[o] : 0.5 * d;
        if (!Number.isFinite(y)) y = 0.5 * d;
        const yy = CH_Y0 + (y / d) * this.params.d * GAP_VIS;
        return _w.set(CX + 0.11, yy + LAB.benchY, CZ + 0.02);
      },
      color: 'green',
      offset: [0, -4],
    });
    this.labPsu = L.add({ text: () => `高压电源 · U = ${this.params.U.toFixed(0)} V · ${this.params.pol === 0 ? '上正' : '上负'}`, position: () => world(PSU_X, BASE_T + 0.17, PSU_Z), color: 'amber', offset: [0, -4] });
    this.labScope = L.add({ text: () => '读数显微镜 · 目镜刻度尺', position: () => world(SCOPE_X, this.scope.position.y + 0.05, CZ), color: 'white', cls: 'plain', offset: [0, -2] });
    this.labAtom = L.add({ text: () => `喷雾器 · ${P.oilAt(this.params.oil).label.split('（')[0]}`, position: () => world(ATOM_X, BASE_T + 0.17, ATOM_Z), color: 'white', cls: 'plain', offset: [0, -2] });
    this.labMon = L.add({
      text: () => {
        const a = this._cur();
        return a ? `计时/CCD · q = ${(a.q / P.QE).toFixed(2)} e` : '计时/CCD · 等待测量';
      },
      position: () => world(MON_X, BASE_T + 0.32, MON_Z),
      color: 'cyan',
      offset: [0, -4],
    });
    this.labNote = L.add({ text: () => '示意：油滴与极板间距已放大 20 倍显示', position: () => world(0, 0.01, 0.2), color: 'amber', cls: 'plain', offset: [0, -2] });
    this._labels.push(this.labChamber, this.labDrop, this.labPsu, this.labScope, this.labAtom, this.labMon, this.labNote);

    // —— 拖拽：上极板改变极板间距 ——
    this.ctx.drag.add(this.upperPlate, {
      plane: () => this._dragPlane.setFromNormalAndCoplanarPoint(_v.set(0, 0, 1), _w.set(CX, this.upperPlate.position.y + LAB.benchY, CZ)),
      onStart: () => {
        this._wasPaused = this.ctx.app.sim.paused;
        this.ctx.app.sim.paused = true;
        this._dragging = true;
      },
      onDrag: (pt) => {
        const dmm = (pt.y - LAB.benchY - CH_Y0) / GAP_VIS;
        this.setParam('d', Math.min(10, Math.max(5, Math.round(dmm * 10) / 10)));
      },
      onEnd: () => {
        this._dragging = false;
        this.ctx.app.sim.paused = this._wasPaused;
        this.ctx.app.ui.syncTransport();
      },
    });

    // —— 拖拽：电源旋钮改变电压 ——
    this.ctx.drag.add(this.knob, {
      plane: () => this._dragPlane.setFromNormalAndCoplanarPoint(_v.set(0, 0, 1), this.knob.getWorldPosition(_w)),
      onStart: (pt) => {
        this._wasPaused = this.ctx.app.sim.paused;
        this.ctx.app.sim.paused = true;
        this._k0.copy(pt);
        this._u0 = this.params.U;
      },
      onDrag: (pt) => {
        const dx = pt.x - this._k0.x;
        this.setParam('U', Math.round(Math.min(600, Math.max(0, this._u0 + dx * 2600)) / 5) * 5);
      },
      onEnd: () => {
        this.ctx.app.sim.paused = this._wasPaused;
        this.ctx.app.ui.syncTransport();
      },
    });

    // —— 拖拽：在油滴室中点选 / 划过油滴 ——
    this.ctx.drag.add(this.proxy, {
      cursor: 'pointer',
      plane: () => this._dragPlane.setFromNormalAndCoplanarPoint(_v.set(0, 0, 1), _w.set(CX, CH_Y0 + LAB.benchY + 0.05, CZ)),
      onStart: (pt) => {
        this._wasPaused = this.ctx.app.sim.paused;
        this.ctx.app.sim.paused = true;
        this._pickDrop(pt);
      },
      onDrag: (pt) => this._pickDrop(pt),
      onEnd: () => {
        this.ctx.app.sim.paused = this._wasPaused;
        this.ctx.app.ui.syncTransport();
      },
    });
  }

  /** 由世界坐标在油滴室中找最近的油滴并选中 */
  _pickDrop(pt) {
    const s = this.state;
    if (!s.length) return;
    const q = this.params;
    const d = q.d * 1e-3;
    const gv = q.d * GAP_VIS;
    const lx = pt.x - CX;
    const ly = pt.y - LAB.benchY - CH_Y0;
    const lz = pt.z - CZ;
    let best = -1;
    let bestD = 0.05;
    for (let i = 0; i < N_DROP; i++) {
      const o = I_DROPS + i * P.STRIDE;
      const dx = (s[o + 2] / P.R_CHAMBER) * CH_R - lx;
      const dy = (s[o] / d) * gv - ly;
      const dz = (s[o + 3] / P.R_CHAMBER) * CH_R - lz;
      const dd = Math.hypot(dx, dy, dz);
      if (dd < bestD) {
        bestD = dd;
        best = i;
      }
    }
    if (best >= 0 && best !== q.drop) this.setParam('drop', best);
  }

  // ------------------------------------------------------------------ 物理
  _ensureEnv() {
    const q = this.params;
    const key = `${q.oil}|${q.T}|${q.d}`;
    if (key === this._envKey && this._env) return this._env;
    this._envKey = key;
    const T = q.T;
    this._env = {
      U: q.U,
      d: q.d * 1e-3,
      T,
      p: P.P_ATM,
      g: P.G,
      eta: P.airViscosity(T),
      rhoOil: P.oilAt(q.oil).rho,
      rhoAir: P.airDensity(T),
      brown: q.brown,
      R: P.R_CHAMBER,
      Ey: 0,
    };
    return this._env;
  }

  _fieldE() {
    const q = this.params;
    return q.U / (q.d * 1e-3);
  }

  _initState() {
    this.allocState(N_STATE);
    const s = this.state;
    s[I_SEED] = 0x2f6e2b1;
    this._envKey = '';
    this._ensureEnv();
    this._placeDrops();
    P.segReset(s, I_SEG, this.params.field ? 1 : 0, 0);
    s[I_NEXT] = P.FINALIZE_DT;
    s[I_SPRAY] = 1.2;
  }

  _afterReset() {
    this._yt.clear();
    this._bt.clear();
    this.trail.reset();
    this._scrKey = '';
    this._panelKey = '';
  }

  _afterRestore() {
    this._yt.clear();
    this._bt.clear();
    this.trail.reset();
    this._scrKey = '';
  }

  onSeek() {
    this._yt.clear();
    this._bt.clear();
    this.trail.reset();
  }

  /** 喷雾：把油滴重新放进油滴室（半径与电荷数不变） */
  _placeDrops() {
    const s = this.state;
    const d = this.params.d * 1e-3;
    this._bt.clear(); // 油滴位置被重置，横向位移曲线重新开始
    for (let i = 0; i < N_DROP; i++) {
      const o = I_DROPS + i * P.STRIDE;
      const u = P.rand(s, I_SEED);
      const a = P.rand(s, I_SEED) * Math.PI * 2;
      const rr = P.R_CHAMBER * 0.82 * Math.sqrt(P.rand(s, I_SEED));
      P.initDrop(s, o, d * (0.72 + 0.22 * u), rr * Math.cos(a), rr * Math.sin(a));
    }
  }

  /** 清空当前被测油滴的测量结果 */
  _clearMeas() {
    const s = this.state;
    if (!s.length) return;
    s[I_HAVE0] = 0;
    s[I_HAVE1] = 0;
    s[I_V0] = 0;
    s[I_V1] = 0;
    s[I_T0_0] = 0;
    s[I_T0_1] = 0;
    s[I_Y0_0] = 0;
    s[I_Y0_1] = 0;
    s[I_U1] = 0;
    s[I_D1] = 0;
    P.segReset(s, I_SEG, this.params.field ? 1 : 0, s[I_T]);
    s[I_NEXT] = P.FINALIZE_DT;
  }

  /** 环境参数（油品 / 温度 / 间距）改变：测量数据全部作废 */
  _invalidate(msg) {
    if (!this.state.length) return;
    this.state[I_NREC] = 0;
    this._clearMeas();
    if (msg && !this._dragging) this.ctx.ui.toast(msg, 'info', 2400);
  }

  /** 把当前段的拟合结果写入对应槽位 */
  _storeSeg() {
    const s = this.state;
    const key = s[I_SEG + P.S_KEY];
    if (key > 0.5) {
      s[I_V1] = s[I_SEG + P.S_V];
      s[I_HAVE1] = 1;
      s[I_T0_1] = s[I_SEG + P.S_T0];
      s[I_Y0_1] = s[I_SEG + P.S_Y0];
      s[I_U1] = this.params.U;
      s[I_D1] = this.params.d * 1e-3;
    } else {
      s[I_V0] = s[I_SEG + P.S_V];
      s[I_HAVE0] = 1;
      s[I_T0_0] = s[I_SEG + P.S_T0];
      s[I_Y0_0] = s[I_SEG + P.S_Y0];
    }
    this._maybeRecord();
  }

  /** 两段都测到后记一条记录（同油滴、同电压不重复记录） */
  _maybeRecord() {
    const s = this.state;
    if (s[I_HAVE0] < 0.5 || s[I_HAVE1] < 0.5) return;
    const q = this.params;
    if (!(q.U > 0)) return;
    const n = s[I_NREC] | 0;
    for (let i = 0; i < n; i++) {
      const o = I_REC + i * REC_STRIDE;
      if (s[o] === q.drop && Math.abs(s[o + 3] - q.U) < 1e-6 && Math.abs(s[o + 4] - q.d * 1e-3) < 1e-9 && Math.abs(s[o + 5] - q.T) < 1e-6 && s[o + 6] === q.oil && s[o + 7] === q.pol) return;
    }
    const o = I_REC + (n % MAXREC) * REC_STRIDE;
    s[o] = q.drop;
    s[o + 1] = s[I_V0];
    s[o + 2] = s[I_V1];
    s[o + 3] = q.U;
    s[o + 4] = q.d * 1e-3;
    s[o + 5] = q.T;
    s[o + 6] = q.oil;
    s[o + 7] = q.pol;
    s[o + 8] = s[I_T];
    s[o + 9] = 0;
    s[I_NREC] = Math.min(MAXREC, n + 1);
  }

  /** 当前被测油滴的测量分析（两段都测到才有） */
  _cur() {
    const s = this.state;
    if (!s.length || s[I_HAVE0] < 0.5 || s[I_HAVE1] < 0.5) return null;
    const env = this._ensureEnv();
    const a = P.analyse(s[I_V0], s[I_V1], s[I_U1], s[I_D1], env.rhoOil, env.rhoAir, env.eta);
    if (!Number.isFinite(a.q)) return null;
    return a;
  }

  /** 全部测量记录（含反推出的 r、q、n） */
  _records() {
    const s = this.state;
    const out = [];
    if (!s.length) return out;
    const n = s[I_NREC] | 0;
    for (let i = 0; i < n; i++) {
      const o = I_REC + i * REC_STRIDE;
      const T = s[o + 5];
      const oil = P.oilAt(s[o + 6]);
      const a = P.analyse(s[o + 1], s[o + 2], s[o + 3], s[o + 4], oil.rho, P.airDensity(T), P.airViscosity(T));
      if (!Number.isFinite(a.q)) continue;
      out.push({ i, drop: Math.round(s[o]), v0: s[o + 1], v1: s[o + 2], U: s[o + 3], d: s[o + 4], T, oil: Math.round(s[o + 6]), pol: Math.round(s[o + 7]), t: s[o + 8], ...a });
    }
    return out;
  }

  /** 由全部记录求元电荷（最大公约数） */
  _eFromRecords() {
    const recs = this._records();
    const seen = new Set();
    const qs = [];
    for (const r of recs) {
      if (seen.has(r.drop)) continue;
      seen.add(r.drop);
      qs.push(r.q);
    }
    return qs.length ? P.findElementaryCharge(qs) : null;
  }

  _step(h) {
    const q = this.params;
    const s = this.state;
    const env = this._ensureEnv();
    const hp = h * q.rate; // 物理步长（秒）
    s[I_T] += hp;
    env.Ey = q.field ? P.fieldY(q.U, env.d, q.pol) : 0;
    env.brown = q.brown;

    // 推进全部油滴
    let stuck = 0;
    for (let i = 0; i < N_DROP; i++) {
      const o = I_DROPS + i * P.STRIDE;
      P.stepDrop(s, o, hp, env, this._pop.r[i], -Math.round(this._pop.qn[i]) * P.QE, I_SEED);
      if (s[o + 4] > 0.5) stuck++;
    }
    s[I_STUCK] = stuck;
    if (s[I_SPRAY] > 0) s[I_SPRAY] = Math.max(0, s[I_SPRAY] - h);

    // 被测油滴的匀速段测量
    const sel = q.drop;
    const o = I_DROPS + sel * P.STRIDE;
    const key = q.field ? 1 : 0;
    if (s[I_SEG + P.S_KEY] !== key) {
      if (P.segFinalize(s, I_SEG)) this._storeSeg();
      P.segReset(s, I_SEG, key, s[I_T]);
      s[I_NEXT] = P.FINALIZE_DT;
    }
    if (s[o + 4] < 0.5) {
      P.segPush(s, I_SEG, s[I_T], s[o], hp);
      if (s[I_SEG + P.S_DUR] >= s[I_NEXT]) {
        if (P.segFinalize(s, I_SEG)) this._storeSeg();
        s[I_NEXT] = s[I_SEG + P.S_DUR] + P.FINALIZE_DT;
      }
    } else if (s[I_SEG + P.S_HAVE] < 0.5 && P.segFinalize(s, I_SEG)) this._storeSeg();

    if (s[I_SEQ] > 0.5) this._seqStep(hp);
  }

  /** 自动测量流程 */
  _seqStep(hp) {
    const s = this.state;
    const seq = s[I_SEQ];
    s[I_SEQT] += hp;
    const key = s[I_SEG + P.S_KEY];
    const dur = s[I_SEG + P.S_DUR];
    const have = s[I_SEG + P.S_HAVE] > 0.5;
    const sel = this.params.drop;
    const stuck = s[I_DROPS + sel * P.STRIDE + 4] > 0.5;
    const done = have && (dur >= P.MEAS_T || stuck);
    const timeout = s[I_SEQT] > 4 * P.MEAS_T;
    if (seq === 1) {
      if (done && key < 0.5) {
        this.setParam('field', true);
        s[I_SEQ] = 2;
        s[I_SEQT] = 0;
      } else if (timeout) this._seqFail('油滴已到达极板，测量中断：请重新喷雾后再试');
    } else if (seq === 2) {
      if (done && key > 0.5) {
        s[I_SEQ] = 0;
        const a = this._cur();
        if (a) this.ctx.ui.toast(`测量完成：油滴 #${sel + 1}，r = ${(a.r * 1e6).toFixed(3)} μm，q = ${(a.q / P.QE).toFixed(3)} e（n = ${P.quantize(a.q)}）`, 'good', 5200);
        else this.ctx.ui.toast('测量完成，但数据无效（电压为 0？）', 'warn', 3600);
      } else if (timeout) this._seqFail('油滴已到达极板，测量中断：请重新喷雾后再试');
    } else if (seq === 3) {
      const i = s[I_SEQI] | 0;
      if (i >= BATCH_N) {
        s[I_SEQ] = 0;
        const g = this._eFromRecords();
        this.ctx.ui.toast(g ? `批量测量完成：e = ${sci(g.e, 3)} C（理论 ${sci(P.QE, 3)} C）` : '批量测量完成', 'good', 5200);
        return;
      }
      const next = () => {
        s[I_SEQI] = i + 1;
        s[I_SEQT] = 0;
        if (i + 1 < BATCH_N) {
          this._placeDrops();
          s[I_SPRAY] = 1.2;
          this.setParam('drop', i + 1);
          this.setParam('field', false);
        }
      };
      if (done) {
        if (key < 0.5) {
          this.setParam('field', true);
          s[I_SEQT] = 0;
        } else next();
      } else if (timeout) next();
    }
  }

  _seqFail(msg) {
    this.state[I_SEQ] = 0;
    this.ctx.ui.toast(msg, 'warn', 4200);
  }

  // —— 动作 ——
  startMeasure() {
    const s = this.state;
    if (!s.length) return;
    const q = this.params;
    const o = I_DROPS + q.drop * P.STRIDE;
    if (s[o + 4] > 0.5 || s[o] < 0.55 * q.d * 1e-3 || s[o] > 0.95 * q.d * 1e-3) {
      this._placeDrops();
      s[I_SPRAY] = 1.2;
    }
    this._clearMeas();
    this.setParam('field', false);
    s[I_SEQ] = 1;
    s[I_SEQT] = 0;
    this.ctx.ui.toast(`自动测量油滴 #${q.drop + 1}：撤电场，测下落终速 v_f …`, 'info', 2800);
  }

  startBatch() {
    const s = this.state;
    if (!s.length) return;
    this._placeDrops();
    s[I_SPRAY] = 1.2;
    this.setParam('drop', 0);
    this.setParam('field', false);
    this._clearMeas();
    s[I_SEQ] = 3;
    s[I_SEQT] = 0;
    s[I_SEQI] = 0;
    this.ctx.ui.toast(`开始依次测量 ${BATCH_N} 个油滴（每个约需 ${Math.round((2 * (P.SETTLE_T + P.MEAS_T)) / this.params.rate)} 秒）…`, 'info', 3600);
  }

  spray() {
    const s = this.state;
    if (!s.length) return;
    this._placeDrops();
    s[I_SPRAY] = 1.2;
    this._clearMeas();
    s[I_SEQ] = 0;
    this.ctx.ui.toast('已重新喷雾：油滴重新进入油滴室', 'info', 2200);
  }

  clearData() {
    const s = this.state;
    if (!s.length) return;
    s[I_NREC] = 0;
    this._clearMeas();
    s[I_SEQ] = 0;
    this.ctx.ui.toast('已清除测量数据', 'info', 2000);
  }

  // ------------------------------------------------------------------ 画面同步
  sync(alpha, realDt = 1 / 60) {
    const s = this.state;
    const q = this.params;
    this._ensureEnv();
    const d = q.d * 1e-3;
    const gv = q.d * GAP_VIS;
    const sel = q.drop;

    // 极板、玻璃筒、显微镜随间距变化
    this.upperPlate.position.y = CH_Y0 + gv;
    this.glassCyl.scale.y = gv;
    this.proxy.scale.y = gv;
    this.scope.position.y = CH_Y0 + gv / 2;

    // 油滴
    const kx = CH_R / P.R_CHAMBER;
    let sy = CH_Y0;
    let sx = CX;
    let sz = CZ;
    for (let i = 0; i < N_DROP; i++) {
      const o = I_DROPS + i * P.STRIDE;
      const y = this.s(o, alpha);
      const x = this.s(o + 2, alpha);
      const z = this.s(o + 3, alpha);
      const xj = this.s(o + 5, alpha);
      const zj = this.s(o + 6, alpha);
      const vy = (y / d) * gv;
      const sc = 0.72 + 0.6 * ((this._pop.r[i] - P.R_MIN) / (P.R_MAX - P.R_MIN));
      _m4.makeTranslation(CX + x * kx + xj, CH_Y0 + vy, CZ + z * kx + zj);
      _m4.scale(_v.set(sc, sc, sc));
      this.drops.setMatrixAt(i, _m4);
      if (i === sel) {
        _c.copy(COL_SEL).multiplyScalar(2.3);
        sx = CX + x * kx + xj;
        sy = CH_Y0 + vy;
        sz = CZ + z * kx + zj;
      } else _c.copy(COL_DROP).multiplyScalar(s[o + 4] > 0.5 ? 0.7 : 1.45);
      this.drops.setColorAt(i, _c);
    }
    this.drops.instanceMatrix.needsUpdate = true;
    if (this.drops.instanceColor) this.drops.instanceColor.needsUpdate = true;
    this.selRing.position.set(sx - CX, sy, sz - CZ);
    this.selRing.visible = true;
    if (this.show.trails) this.trail._push(sx, sy, sz);
    this.trail.update();

    // 喷雾动画
    const sp = s[I_SPRAY] / 1.2;
    this.sprayMat.opacity = sp > 0 ? 0.22 * sp : 0;
    this.sprayCone.visible = sp > 0;

    // 受力矢量（按最大力归一化，箭头长度 ∝ √|F|）
    const env = this._env;
    const o = I_DROPS + sel * P.STRIDE;
    const r = this._pop.r[sel];
    const qq = -Math.round(this._pop.qn[sel]) * P.QE;
    const free = s[o + 4] < 0.5;
    if (this.show.vectors && free) {
      const k = P.dragCoefficient(r, env.eta, env.p);
      const fg = P.effectiveMass(r, env.rhoOil, env.rhoAir) * P.G;
      const fe = Math.abs(qq * env.Ey);
      const fd = Math.abs(k * s[o + 1]);
      const fmax = Math.max(fg, fe, fd, 1e-30);
      const len = (f) => 0.042 * Math.sqrt(Math.min(1, f / fmax));
      const ox = sx;
      const oy = sy;
      const oz = sz + 0.006;
      this._arrows[0].set(_v.set(ox, oy, oz), _w.set(0, -len(fg), 0));
      this._arrows[0].setColor(0xffb454, 1.7);
      if (fe > 0) {
        this._arrows[1].set(_v.set(ox, oy, oz), _w.set(0, qq * env.Ey > 0 ? len(fe) : -len(fe), 0));
        this._arrows[1].setColor(0x6fe6ff, 1.7);
      } else this._arrows[1].group.visible = false;
      const vdir = s[o + 1] >= 0 ? -1 : 1;
      this._arrows[2].set(_v.set(ox, oy, oz), _w.set(0, vdir * len(fd), 0));
      this._arrows[2].setColor(0xff6fb5, 1.7);
    } else for (const a of this._arrows) a.group.visible = false;

    // 仪器
    this.knob.rotation.z = -((-150 + 300 * (q.U / 600)) * Math.PI) / 180;
    this.swLever.rotation.x = q.pol === 0 ? -0.5 : 0.5;

    // 显示屏与电源面板（按内容变化重绘）
    const a = this._cur();
    const scrKey = `${sel}|${q.field}|${q.U}|${q.d}|${q.pol}|${Math.round(s[I_T] * 4)}|${a ? (a.q / P.QE).toFixed(2) : '-'}`;
    if (scrKey !== this._scrKey) {
      this._scrKey = scrKey;
      this._drawScreen(this.screenTex.image.getContext('2d'), SCREEN_W, SCREEN_H);
      this.screenTex.needsUpdate = true;
    }
    const panelKey = `${q.U}|${q.pol}|${q.field}`;
    if (panelKey !== this._panelKey) {
      this._panelKey = panelKey;
      this._drawPanel(this.panelTex.image.getContext('2d'), PANEL_W, PANEL_H);
      this.panelTex.needsUpdate = true;
    }
  }

  onShowChange(key, v) {
    if (key === 'vectors') for (const a of this._arrows) a.setVisible(v);
    else if (key === 'trails') this.trail.setVisible(v);
    else if (key === 'labels') for (const l of this._labels) l.setVisible(v);
  }

  // ------------------------------------------------------------------ 显示屏绘制
  /** CCD 显示屏：左为油滴室放大视图（含刻度尺），右为计时与测量值 */
  _drawScreen(g, w, h) {
    const s = this.state;
    const q = this.params;
    const d = q.d * 1e-3;
    g.fillStyle = '#02060a';
    g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(111,230,255,0.28)';
    g.lineWidth = 2;
    g.strokeRect(3, 3, w - 6, h - 6);
    // —— 左：油滴室放大视图 ——
    const x0 = 34;
    const x1 = w * 0.56;
    const yTop = 34;
    const yBot = h - 34;
    g.fillStyle = '#061019';
    g.fillRect(x0, yTop, x1 - x0, yBot - yTop);
    g.fillStyle = '#2b3138';
    g.fillRect(x0 - 6, yTop - 9, x1 - x0 + 12, 9);
    g.fillRect(x0 - 6, yBot, x1 - x0 + 12, 9);
    g.strokeStyle = 'rgba(111,230,255,0.35)';
    g.lineWidth = 1;
    g.strokeRect(x0 + 0.5, yTop + 0.5, x1 - x0 - 1, yBot - yTop - 1);
    // 刻度尺（mm）
    g.strokeStyle = 'rgba(190,230,250,0.75)';
    g.fillStyle = 'rgba(190,230,250,0.75)';
    g.font = '11px Bahnschrift, Consolas, sans-serif';
    g.textAlign = 'right';
    g.textBaseline = 'middle';
    const nTick = Math.round(q.d);
    for (let i = 0; i <= nTick * 2; i++) {
      const mm = i / 2;
      const y = yBot - ((yBot - yTop) * mm) / q.d;
      const big = i % 2 === 0;
      g.beginPath();
      g.moveTo(x0, y);
      g.lineTo(x0 - (big ? 9 : 5), y);
      g.stroke();
      if (big) g.fillText(String(mm), x0 - 12, y);
    }
    g.textAlign = 'left';
    g.fillStyle = 'rgba(190,230,250,0.55)';
    g.fillText('mm', 4, yTop - 16);
    // 油滴
    if (s.length) {
      for (let i = 0; i < N_DROP; i++) {
        const o = I_DROPS + i * P.STRIDE;
        const px = x0 + 10 + ((x1 - x0 - 20) * (s[o + 2] / P.R_CHAMBER + 1)) / 2;
        const py = yBot - ((yBot - yTop) * s[o]) / d;
        const isSel = i === q.drop;
        g.fillStyle = isSel ? '#7dffb0' : s[o + 4] > 0.5 ? 'rgba(255,224,176,0.4)' : '#ffe0b0';
        g.beginPath();
        g.arc(px, py, isSel ? 4 : 2.6, 0, Math.PI * 2);
        g.fill();
        if (isSel) {
          g.strokeStyle = 'rgba(125,255,176,0.85)';
          g.lineWidth = 1.2;
          g.beginPath();
          g.arc(px, py, 8, 0, Math.PI * 2);
          g.moveTo(px - 13, py);
          g.lineTo(px - 4, py);
          g.moveTo(px + 4, py);
          g.lineTo(px + 13, py);
          g.stroke();
          g.fillStyle = '#7dffb0';
          g.font = '600 12px Bahnschrift, Consolas, sans-serif';
          g.textAlign = 'left';
          g.fillText(`#${i + 1}`, px + 10, py - 10);
        }
      }
    }
    // —— 右：计时与测量 ——
    const tx = w * 0.6;
    g.textAlign = 'left';
    g.textBaseline = 'alphabetic';
    g.fillStyle = 'rgba(190,225,245,0.7)';
    g.font = '600 15px Bahnschrift, "Microsoft YaHei UI", sans-serif';
    g.fillText('计时器 · 物理时间', tx, 26);
    g.fillStyle = '#f2fbff';
    g.font = '600 30px Bahnschrift, Consolas, monospace';
    g.fillText(`${s.length ? s[I_T].toFixed(1) : '0.0'} s`, tx, 60);
    g.font = '600 14px Bahnschrift, "Microsoft YaHei UI", sans-serif';
    g.fillStyle = q.field ? '#ffb454' : '#6fe6ff';
    g.fillText(q.field ? '电场：已加' : '电场：已撤', tx, 86);
    const line = (label, val, y, color) => {
      g.fillStyle = 'rgba(190,225,245,0.62)';
      g.font = '600 13px Bahnschrift, "Microsoft YaHei UI", sans-serif';
      g.fillText(label, tx, y);
      g.fillStyle = color || '#7dffb0';
      g.font = '600 17px Bahnschrift, Consolas, monospace';
      g.fillText(val, tx, y + 20);
    };
    const have0 = s.length && s[I_HAVE0] > 0.5;
    const have1 = s.length && s[I_HAVE1] > 0.5;
    line('v_f（无场下落）', have0 ? `${(Math.abs(s[I_V0]) * 1e3).toFixed(4)} mm/s` : '—', 114, '#6fe6ff');
    line('v_r（加电场）', have1 ? `${(s[I_V1] * 1e3).toFixed(4)} mm/s` : '—', 160, '#ffb454');
    const a = this._cur();
    line('电量 q', a ? `${(a.q / P.QE).toFixed(3)} e` : '—', 206);
    line('q / e → n', a ? `${P.quantize(a.q)}（偏差 ${(P.chargeDeviation(a.q) * 100).toFixed(2)}%）` : '—', 252, '#f2fbff');
    g.fillStyle = 'rgba(190,225,245,0.5)';
    g.font = '600 12px Bahnschrift, "Microsoft YaHei UI", sans-serif';
    g.fillText(`U = ${q.U} V · d = ${q.d.toFixed(1)} mm · 油滴 #${q.drop + 1}`, tx, h - 30);
    g.fillText(`已粘到极板 ${s.length ? s[I_STUCK] | 0 : 0} / ${N_DROP} 个（可点"重新喷雾"）`, tx, h - 14);
  }

  /** 电源面板：电压表读数、极性指示、旋钮刻度 */
  _drawPanel(g, w, h) {
    const q = this.params;
    g.fillStyle = '#0b1117';
    g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(120,220,255,0.3)';
    g.lineWidth = 2;
    g.strokeRect(4, 4, w - 8, h - 8);
    g.fillStyle = 'rgba(207,230,242,0.72)';
    g.font = `600 ${Math.round(h * 0.085)}px Bahnschrift, "Microsoft YaHei UI", sans-serif`;
    g.textAlign = 'left';
    g.textBaseline = 'alphabetic';
    g.fillText('高压直流电源 · HV DC', 16, h * 0.14);
    // 电压表
    g.fillStyle = '#04090d';
    g.fillRect(16, h * 0.22, w * 0.46, h * 0.4);
    g.strokeStyle = 'rgba(111,230,255,0.55)';
    g.strokeRect(16, h * 0.22, w * 0.46, h * 0.4);
    g.fillStyle = q.field ? '#7dffb0' : '#ffb454';
    g.font = `600 ${Math.round(h * 0.2)}px Bahnschrift, Consolas, monospace`;
    g.textBaseline = 'middle';
    g.fillText(`${q.U.toFixed(0)}`, 26, h * 0.42);
    g.fillStyle = 'rgba(207,230,242,0.7)';
    g.font = `600 ${Math.round(h * 0.09)}px Bahnschrift, "Microsoft YaHei UI", sans-serif`;
    g.fillText('V', 16 + w * 0.4, h * 0.44);
    g.fillText(q.field ? '输出：开' : '输出：关（极板短接）', 16, h * 0.72);
    g.fillStyle = 'rgba(207,230,242,0.6)';
    g.fillText(`极性：${q.pol === 0 ? '上极板 +' : '上极板 −'}`, 16, h * 0.86);
    // 旋钮刻度
    const cx = w * 0.74;
    const cy = h * 0.5;
    const R = h * 0.36;
    g.strokeStyle = '#cfe6f2';
    for (let i = 0; i <= 24; i++) {
      const a = ((-150 + i * 12.5) * Math.PI) / 180;
      const major = i % 4 === 0;
      g.lineWidth = major ? 2.5 : 1.2;
      g.beginPath();
      g.moveTo(cx + R * 0.78 * Math.sin(a), cy - R * 0.78 * Math.cos(a));
      g.lineTo(cx + R * (major ? 0.98 : 0.9) * Math.sin(a), cy - R * (major ? 0.98 : 0.9) * Math.cos(a));
      g.stroke();
    }
    g.fillStyle = 'rgba(207,230,242,0.6)';
    g.font = `600 ${Math.round(h * 0.07)}px Bahnschrift, "Microsoft YaHei UI", sans-serif`;
    g.textAlign = 'center';
    g.fillText('0', cx - R * 0.75, cy + R * 0.95);
    g.fillText('600', cx + R * 0.75, cy + R * 0.95);
  }

  // ------------------------------------------------------------------ 图像绘制
  _sampleYT() {
    const s = this.state;
    if (!s.length) return;
    const sel = this.params.drop;
    const o = I_DROPS + sel * P.STRIDE;
    this._yt.push(s[I_T], s[o] * 1e3, this.params.field ? 1 : 0);
  }

  _sampleBT() {
    const s = this.state;
    if (!s.length) return;
    const sel = this.params.drop;
    const o = I_DROPS + sel * P.STRIDE;
    this._bt.push(s[I_T], s[o + 2] * 1e6, s[o + 3] * 1e6);
  }

  _drawYT(plot, g, w, h) {
    const s = this.state;
    const q = this.params;
    const ring = this._yt;
    const tEnd = ring.n ? ring.at(ring.n - 1, 0) : 0;
    const span = Math.max(40, Math.min(120, tEnd));
    const t0 = Math.max(0, tEnd - span);
    const xr = [t0, t0 + span];
    const yr = [0, q.d];
    const R = plot._axes(g, w, h, xr, yr, { xTicks: niceTicks(xr[0], xr[1], 5), yTicks: niceTicks(0, q.d, 4) });
    const X = (t) => R.x0 + (R.pw * (t - xr[0])) / (xr[1] - xr[0]);
    const Y = (y) => R.y0 + R.ph * (1 - (y - yr[0]) / (yr[1] - yr[0]));
    g.save();
    g.beginPath();
    g.rect(R.x0, R.y0, R.pw, R.ph);
    g.clip();
    // 极板
    g.fillStyle = 'rgba(190,220,245,0.12)';
    g.fillRect(R.x0, Y(q.d), R.pw, 2);
    g.fillRect(R.x0, Y(0) - 2, R.pw, 2);
    // 轨迹（按电场状态分色）
    for (let pass = 0; pass < 2; pass++) {
      g.strokeStyle = pass ? C_RISE : C_FALL;
      g.lineWidth = 1.8;
      g.shadowColor = g.strokeStyle;
      g.shadowBlur = 5;
      g.beginPath();
      let started = false;
      for (let i = 0; i < ring.n; i++) {
        const t = ring.at(i, 0);
        if (t < t0) continue;
        const k = ring.at(i, 2);
        if ((k > 0.5 ? 1 : 0) !== pass) {
          started = false;
          continue;
        }
        const x = X(t);
        const y = Y(ring.at(i, 1));
        if (!started) {
          g.moveTo(x, y);
          started = true;
        } else g.lineTo(x, y);
      }
      g.stroke();
    }
    g.shadowBlur = 0;
    // 拟合直线
    if (s.length) {
      const fit = (t0s, y0s, v, color) => {
        if (!(t0s >= t0 - 1e-9) || !Number.isFinite(v)) return;
        const tA = Math.max(t0, t0s);
        const tB = Math.min(tEnd, t0s + 40);
        if (tB <= tA) return;
        g.strokeStyle = color;
        g.lineWidth = 1.2;
        g.setLineDash([4, 3]);
        g.beginPath();
        g.moveTo(X(tA), Y(y0s * 1e3 + v * 1e3 * (tA - t0s)));
        g.lineTo(X(tB), Y(y0s * 1e3 + v * 1e3 * (tB - t0s)));
        g.stroke();
        g.setLineDash([]);
      };
      if (s[I_HAVE0] > 0.5) fit(s[I_T0_0], s[I_Y0_0], s[I_V0], 'rgba(111,230,255,0.9)');
      if (s[I_HAVE1] > 0.5) fit(s[I_T0_1], s[I_Y0_1], s[I_V1], 'rgba(255,180,84,0.9)');
    }
    // 当前点
    if (ring.n) {
      const x = X(tEnd);
      const y = Y(ring.at(ring.n - 1, 1));
      g.fillStyle = '#fff';
      g.shadowColor = PALETTE.white;
      g.shadowBlur = 8;
      g.beginPath();
      g.arc(x, y, 3, 0, Math.PI * 2);
      g.fill();
    }
    g.restore();
    // 标注
    g.save();
    g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
    g.textBaseline = 'top';
    g.textAlign = 'left';
    if (s.length && s[I_HAVE0] > 0.5) {
      g.fillStyle = C_FALL;
      g.fillText(`v_f = ${(Math.abs(s[I_V0]) * 1e3).toFixed(4)} mm/s`, R.x0 + 6, R.y0 + 4);
    }
    if (s.length && s[I_HAVE1] > 0.5) {
      g.fillStyle = C_RISE;
      g.fillText(`v_r = ${(s[I_V1] * 1e3).toFixed(4)} mm/s`, R.x0 + 6, R.y0 + 17);
    }
    g.restore();
  }

  _drawHist(plot, g, w, h) {
    const recs = this._records();
    const xe = recs.map((r) => r.q / P.QE);
    const xmax = Math.max(6, Math.ceil(Math.max(0, ...xe)) + 2);
    let top = 1;
    const bins = new Int32Array(xmax + 1);
    for (const v of xe) bins[Math.max(0, Math.min(xmax, Math.round(v)))]++;
    for (let i = 0; i <= xmax; i++) top = Math.max(top, bins[i]);
    const R = plot._axes(g, w, h, [0, xmax], [0, top + 0.6], { xTicks: niceTicks(0, xmax, Math.min(8, xmax)), yTicks: niceTicks(0, top + 0.6, 3) });
    const X = (v) => R.x0 + (R.pw * v) / xmax;
    const Y = (c) => R.y0 + R.ph * (1 - c / (top + 0.6));
    g.save();
    g.beginPath();
    g.rect(R.x0, R.y0, R.pw, R.ph);
    g.clip();
    // 整数倍刻线
    g.strokeStyle = 'rgba(125,255,176,0.22)';
    g.lineWidth = 1;
    for (let i = 1; i <= xmax; i++) {
      g.beginPath();
      g.moveTo(X(i) + 0.5, R.y0);
      g.lineTo(X(i) + 0.5, R.y0 + R.ph);
      g.stroke();
    }
    // 直方柱
    for (let i = 0; i <= xmax; i++) {
      if (!bins[i]) continue;
      const bw = Math.min(26, (R.pw / xmax) * 0.62);
      const y = Y(bins[i]);
      g.fillStyle = PALETTE.cyan;
      g.globalAlpha = 0.85;
      g.shadowColor = PALETTE.cyan;
      g.shadowBlur = 6;
      g.fillRect(X(i) - bw / 2, y, bw, Math.max(1, R.y0 + R.ph - y));
      g.shadowBlur = 0;
      g.globalAlpha = 1;
    }
    // 每个测量点
    g.fillStyle = PALETTE.amber;
    for (const v of xe) {
      g.beginPath();
      g.arc(X(v), Y(0) - 4, 2.4, 0, Math.PI * 2);
      g.fill();
    }
    g.restore();
    g.save();
    g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
    g.textBaseline = 'top';
    g.textAlign = 'left';
    g.fillStyle = PALETTE.amber;
    g.fillText(recs.length ? `已测 ${recs.length} 次：圆点为各次测得的 q/e` : '尚无测量数据（点击"自动测量该油滴"）', R.x0 + 6, R.y0 + 4);
    const gq = this._eFromRecords();
    if (gq) {
      g.fillStyle = PALETTE.green;
      g.fillText(`最大公约数 e = ${sci(gq.e, 3)} C（偏差 ${(Math.abs(gq.e / P.QE - 1) * 100).toFixed(2)}%）`, R.x0 + 6, R.y0 + 17);
    }
    g.restore();
  }

  _drawQU(plot, g, w, h) {
    const recs = this._records();
    const sel = this.params.drop;
    let pts = recs.filter((r) => r.drop === sel);
    if (pts.length < 2) pts = recs;
    const xs = pts.map((r) => 1000 / r.U);
    const ys = pts.map((r) => r.q / P.QE);
    const xlo = Math.max(0, Math.min(...xs, 1.6) - 0.6);
    const xhi = Math.max(...xs, 3.4) + 0.6;
    let ylo = Math.min(...ys, 1) - 1.5;
    let yhi = Math.max(...ys, 2) + 1.5;
    if (!Number.isFinite(ylo) || !Number.isFinite(yhi) || yhi - ylo < 1) {
      ylo = 0;
      yhi = 6;
    }
    const R = plot._axes(g, w, h, [xlo, xhi], [ylo, yhi], { xTicks: niceTicks(xlo, xhi, 5), yTicks: niceTicks(ylo, yhi, 4) });
    const X = (v) => R.x0 + (R.pw * (v - xlo)) / (xhi - xlo);
    const Y = (v) => R.y0 + R.ph * (1 - (v - ylo)) / (yhi - ylo);
    g.save();
    g.beginPath();
    g.rect(R.x0, R.y0, R.pw, R.ph);
    g.clip();
    // 整数倍参考线
    g.strokeStyle = 'rgba(125,255,176,0.2)';
    g.lineWidth = 1;
    for (let n = Math.ceil(ylo); n <= Math.floor(yhi); n++) {
      g.beginPath();
      g.moveTo(R.x0, Y(n) + 0.5);
      g.lineTo(R.x0 + R.pw, Y(n) + 0.5);
      g.stroke();
    }
    // 平均值
    if (ys.length) {
      const mean = ys.reduce((a, b) => a + b, 0) / ys.length;
      g.strokeStyle = PALETTE.green;
      g.lineWidth = 1.4;
      g.setLineDash([4, 3]);
      g.beginPath();
      g.moveTo(R.x0, Y(mean));
      g.lineTo(R.x0 + R.pw, Y(mean));
      g.stroke();
      g.setLineDash([]);
    }
    for (let i = 0; i < pts.length; i++) {
      g.fillStyle = pts[i].drop === sel ? PALETTE.amber : PALETTE.cyan;
      g.shadowColor = g.fillStyle;
      g.shadowBlur = 8;
      g.beginPath();
      g.arc(X(xs[i]), Y(ys[i]), 3.4, 0, Math.PI * 2);
      g.fill();
      g.shadowBlur = 0;
    }
    g.restore();
    g.save();
    g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
    g.textBaseline = 'top';
    g.textAlign = 'left';
    g.fillStyle = PALETTE.amber;
    g.fillText(pts.length ? `油滴 #${sel + 1}：${pts.length} 个电压下的 q/e（虚线为平均值）` : '尚无测量数据', R.x0 + 6, R.y0 + 4);
    g.restore();
  }

  _drawVr(plot, g, w, h) {
    const recs = this._records();
    const env = this._ensureEnv();
    const xr = [0.8, 2.5];
    const curve = [];
    let ymax = 0.2;
    for (let i = 0; i <= 60; i++) {
      const r = (0.9 + (0.7 * i) / 60) * 1e-6;
      const v = P.terminalVelocity(r, env.rhoOil, env.rhoAir, env.eta) * 1e3;
      curve.push(r * r * 1e12, v);
      ymax = Math.max(ymax, v);
    }
    const yr = [0, ymax * 1.15];
    const R = plot._axes(g, w, h, xr, yr, { xTicks: niceTicks(xr[0], xr[1], 5), yTicks: niceTicks(0, yr[1], 4) });
    const X = (v) => R.x0 + (R.pw * (v - xr[0])) / (xr[1] - xr[0]);
    const Y = (v) => R.y0 + R.ph * (1 - (v - yr[0]) / (yr[1] - yr[0]));
    g.save();
    g.beginPath();
    g.rect(R.x0, R.y0, R.pw, R.ph);
    g.clip();
    // 理论曲线 v_f = 2Δρ·g·r²·C/(9η)
    g.strokeStyle = PALETTE.cyan;
    g.lineWidth = 2;
    g.shadowColor = PALETTE.cyan;
    g.shadowBlur = 6;
    g.beginPath();
    for (let i = 0; i < curve.length; i += 2) {
      if (i === 0) g.moveTo(X(curve[i]), Y(curve[i + 1]));
      else g.lineTo(X(curve[i]), Y(curve[i + 1]));
    }
    g.stroke();
    g.shadowBlur = 0;
    // 实测点（横轴为油滴真实半径的平方）
    g.fillStyle = PALETTE.amber;
    for (const r of recs) {
      const rt = this._pop.r[r.drop];
      g.shadowColor = PALETTE.amber;
      g.shadowBlur = 8;
      g.beginPath();
      g.arc(X(rt * rt * 1e12), Y(r.vf * 1e3), 3.4, 0, Math.PI * 2);
      g.fill();
    }
    g.shadowBlur = 0;
    g.restore();
    g.save();
    g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
    g.textBaseline = 'top';
    g.textAlign = 'left';
    g.fillStyle = PALETTE.cyan;
    g.fillText('理论：v_f = 2Δρ·g·r²·C/(9η)', R.x0 + 6, R.y0 + 4);
    g.fillStyle = PALETTE.amber;
    g.fillText(`实测点 ${recs.length} 个（横轴取油滴真实半径的平方）`, R.x0 + 6, R.y0 + 17);
    g.restore();
  }

  _drawBT(plot, g, w, h) {
    const ring = this._bt;
    const tEnd = ring.n ? ring.at(ring.n - 1, 0) : 0;
    const span = Math.max(30, Math.min(120, tEnd));
    const t0 = Math.max(0, tEnd - span);
    let amp = 10;
    for (let i = 0; i < ring.n; i++) {
      if (ring.at(i, 0) < t0) continue;
      amp = Math.max(amp, Math.abs(ring.at(i, 1)), Math.abs(ring.at(i, 2)));
    }
    amp *= 1.2;
    const R = plot._axes(g, w, h, [t0, t0 + span], [-amp, amp], { xTicks: niceTicks(t0, t0 + span, 5), yTicks: niceTicks(-amp, amp, 4) });
    const X = (t) => R.x0 + (R.pw * (t - t0)) / span;
    const Y = (v) => R.y0 + R.ph * (1 - (v + amp) / (2 * amp));
    g.save();
    g.beginPath();
    g.rect(R.x0, R.y0, R.pw, R.ph);
    g.clip();
    for (let c = 1; c <= 2; c++) {
      g.strokeStyle = c === 1 ? PALETTE.cyan : PALETTE.magenta;
      g.lineWidth = 1.4;
      g.beginPath();
      let started = false;
      for (let i = 0; i < ring.n; i++) {
        const t = ring.at(i, 0);
        if (t < t0) continue;
        if (!started) {
          g.moveTo(X(t), Y(ring.at(i, c)));
          started = true;
        } else g.lineTo(X(t), Y(ring.at(i, c)));
      }
      g.stroke();
    }
    g.restore();
    g.save();
    g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
    g.textBaseline = 'top';
    g.textAlign = 'left';
    g.fillStyle = PALETTE.cyan;
    g.fillText(`横向位移 x（青）与 z（品红），强度 ×${this.params.brown.toFixed(1)}`, R.x0 + 6, R.y0 + 4);
    g.restore();
  }

  // ------------------------------------------------------------------ 读数
  readouts() {
    const q = this.params;
    const s = this.state;
    const env = this._ensureEnv();
    const sel = q.drop;
    const rTrue = this._pop.r[sel];
    const nTrue = Math.round(this._pop.qn[sel]);
    const a = this._cur();
    const have0 = s.length && s[I_HAVE0] > 0.5;
    const have1 = s.length && s[I_HAVE1] > 0.5;
    const C = P.cunningham(rTrue);
    const gq = this._eFromRecords();
    const list = [
      { label: '被测油滴', value: `#${sel + 1}`, unit: `（n = ${nTrue}）` },
      { label: '油滴半径 r（由 v_f 反推）', value: a ? (a.r * 1e6).toFixed(3) : '—', unit: 'μm', tone: 'good' },
      { label: '油滴半径（真实值）', value: (rTrue * 1e6).toFixed(3), unit: 'μm' },
      { label: '下落终速 v_f（实测）', value: have0 ? (Math.abs(s[I_V0]) * 1e3).toFixed(4) : '—', unit: 'mm/s', tone: 'a' },
      { label: '加场速度 v_r（实测）', value: have1 ? (s[I_V1] * 1e3).toFixed(4) : '—', unit: 'mm/s', tone: 'a' },
      { label: '电量 q（实测）', value: a ? sci(a.q, 3) : '—', unit: 'C', tone: 'good' },
      { label: 'q / e（实测）', value: a ? (a.q / P.QE).toFixed(3) : '—', unit: `→ n = ${a ? P.quantize(a.q) : '—'}`, tone: 'good' },
      { label: '电压 U', value: q.U.toFixed(0), unit: 'V' },
      { label: '电场强度 E = U/d', value: (this._fieldE() / 1e3).toFixed(2), unit: 'kV/m', tone: 'b' },
      { label: '空气粘滞系数 η', value: (env.eta * 1e6).toFixed(3), unit: 'μPa·s' },
      { label: 'Cunningham 修正因子 C', value: C.toFixed(4), unit: `（+${((C - 1) * 100).toFixed(1)}%）` },
      { label: '浮力占比 ρ空气/ρ油', value: (P.buoyancyFraction(env.rhoOil, env.rhoAir) * 100).toFixed(3), unit: '%' },
      { label: '元电荷 e（最大公约数）', value: gq ? sci(gq.e, 3) : '—', unit: 'C', tone: gq ? 'good' : '' },
      { label: '时间流速', value: q.rate.toFixed(0), unit: '×' },
      { label: '布朗运动强度', value: q.brown.toFixed(1), unit: '×' },
      { label: '已测油滴数 / 记录数', value: `${new Set(this._records().map((r) => r.drop)).size} / ${s.length ? s[I_NREC] | 0 : 0}`, unit: '' },
    ];
    return list;
  }

  series() {
    const q = this.params;
    const s = this.state;
    const env = this._ensureEnv();
    const sel = q.drop;
    const o = I_DROPS + sel * P.STRIDE;
    const a = this._cur();
    return {
      t_phys_s: s.length ? s[I_T] : 0,
      drop: sel + 1,
      U_V: q.U,
      d_mm: q.d,
      E_Vm: this._fieldE(),
      field_on: q.field ? 1 : 0,
      eta_Pas: env.eta,
      y_mm: s.length ? s[o] * 1e3 : 0,
      vy_mms: s.length ? s[o + 1] * 1e3 : 0,
      v_f_mms: s.length && s[I_HAVE0] > 0.5 ? s[I_V0] * 1e3 : NaN,
      v_r_mms: s.length && s[I_HAVE1] > 0.5 ? s[I_V1] * 1e3 : NaN,
      r_um: a ? a.r * 1e6 : NaN,
      q_C: a ? a.q : NaN,
      q_over_e: a ? a.q / P.QE : NaN,
      n_records: s.length ? s[I_NREC] | 0 : 0,
    };
  }
}

export function create(ctx) {
  return new MillikanExperiment(ctx);
}
