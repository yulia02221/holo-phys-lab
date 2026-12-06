// ============================================================================
// 实验 · 光电效应
// 传统教具难以展示：单个光电子的发射、能量分布，以及"遏止电压"的微观图像
// ============================================================================
import * as THREE from 'three';
import { Experiment, sci } from '../../core/experiment.js';
import { LinePlot, CustomPlot, PALETTE, niceTicks } from '../../core/plotting.js';
import { VectorArrow, Trail } from '../../core/interact.js';
import { drawnTexture } from '../../core/textures.js';
import { LAB } from '../../core/environment.js';
import { tubeCable } from '../../core/props.js';
import { H_PLANCK, QE, ME } from '../../physics/em.js';
import * as P from './physics.js';

export const meta = {
  id: 'photoelectric',
  name: '光电效应',
  en: 'PHOTOELECTRIC EFFECT',
  tagline: '光子打出电子：E_k,max = hν − W 与普朗克常量',
};

// —— 场景尺寸（米；root 局部坐标，y = 0 为台面）——
const MAXN = 400; // 示意光电子上限
const HDR = 10; // 状态量头部：发射累加、电流表、序列、计数器、随机种子
const STRIDE = P.STRIDE;
const TUBE_R = 0.052; // 光电管半径
const TUBE_Y = 0.175; // 管轴高度
const CATHODE_X = 0.065; // 阴极板位置
const PLATE = 0.046; // 极板边长
const BEAM_R = 0.0115; // 光束半径
const SRC_X = -0.44; // 光源中心
const APERTURE_X = -0.29; // 出光口
const VS_X = 0.46; // 电压源
const VS_Z = -0.16;
const AM_X = 0.34; // 电流表
const AM_Z = 0.13;
const BASE_T = 0.016; // 底板厚
const EMIT_R = 0.006; // 阴极上光斑（发射区）半径
const PHOTON_V = 0.42; // 光子示意的传播速度（米/秒）
const PHOTON_MAX = 80;
const Q_M0 = 6e-9; // 每个示意粒子代表的电荷基准（C）
const R_MAX = 140; // 示意粒子发射率上限（个/秒）
const TAU = 1.0; // 电流表时间常数（秒）
const TRACKS = 6; // 轨迹跟踪数
const I_ACC = 0;
const I_RATE = 1;
const I_SEQ = 2;
const I_SEQ2 = 3;
const I_EMIT = 4;
const I_COLL = 5;
const I_RET = 6;
const I_SEED = 7;
const I_ALIVE = 8;

const _m4 = new THREE.Matrix4();
const _c = new THREE.Color();
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const COL_PHOTO = new THREE.Color(0x6fe6ff);
const COL_DARK = new THREE.Color(0xffb454);
const COL_WHITE = new THREE.Color(0xf2fbff);

/** 波长 → 颜色（可见光按 CIE 近似；紫外、红外用暗淡的示意色） */
function wavelengthColor(nm, out) {
  let r = 0;
  let g = 0;
  let b = 0;
  let f = 1;
  if (nm < 380) {
    r = 0.42;
    g = 0.22;
    b = 0.95;
    f = 0.5;
  } else if (nm > 780) {
    r = 0.75;
    g = 0.08;
    b = 0.06;
    f = 0.4;
  } else {
    if (nm < 440) {
      r = -(nm - 440) / 60;
      b = 1;
    } else if (nm < 490) {
      g = (nm - 440) / 50;
      b = 1;
    } else if (nm < 510) {
      g = 1;
      b = -(nm - 510) / 20;
    } else if (nm < 580) {
      r = (nm - 510) / 70;
      g = 1;
    } else if (nm < 645) {
      r = 1;
      g = -(nm - 645) / 65;
    } else r = 1;
    if (nm < 420) f = 0.35 + (0.65 * (nm - 380)) / 40;
    else if (nm > 700) f = 0.35 + (0.65 * (780 - nm)) / 80;
  }
  const gm = 0.8;
  return out.setRGB(Math.pow(r * f, gm), Math.pow(g * f, gm), Math.pow(b * f, gm), THREE.SRGBColorSpace);
}

function fmtCurrent(I) {
  const a = Math.abs(I);
  if (a >= 1e-3) return { value: (I * 1e3).toFixed(3), unit: 'mA' };
  if (a >= 1e-9) return { value: (I * 1e6).toFixed(3), unit: 'μA' };
  if (a > 1e-30) return { value: sci(I * 1e6, 2), unit: 'μA' };
  return { value: '0', unit: 'μA' };
}

/** 电流表量程：取 1/2/5×10^k，且不小于 1.15·I */
function niceRange(I) {
  if (!(I > 0)) return 1e-6;
  const x = I * 1.15;
  const e = Math.floor(Math.log10(x));
  const m = x / 10 ** e;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * 10 ** e;
}

function drawMeter(g, w, h) {
  const cx = w / 2;
  const cy = h * 0.66;
  const R = w * 0.4;
  g.clearRect(0, 0, w, h);
  g.fillStyle = '#0a1016';
  g.fillRect(0, 0, w, h);
  g.strokeStyle = 'rgba(159,180,196,0.9)';
  g.lineWidth = 3;
  g.beginPath();
  g.arc(cx, cy, R, 0, Math.PI * 2);
  g.stroke();
  // 刻度弧：-60° … +60°（0 在左，10 在右）
  g.strokeStyle = '#cfe6f2';
  g.fillStyle = '#cfe6f2';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  for (let i = 0; i <= 50; i++) {
    const a = ((-60 + i * 2.4) * Math.PI) / 180;
    const major = i % 5 === 0;
    const r0 = R * (major ? 0.72 : 0.8);
    g.lineWidth = major ? 3 : 1.5;
    g.beginPath();
    g.moveTo(cx + r0 * Math.sin(a), cy - r0 * Math.cos(a));
    g.lineTo(cx + R * 0.88 * Math.sin(a), cy - R * 0.88 * Math.cos(a));
    g.stroke();
    if (i % 10 === 0) {
      g.font = `600 ${Math.round(w * 0.075)}px Bahnschrift, Consolas, sans-serif`;
      g.fillText(String(i / 5), cx + R * 0.56 * Math.sin(a), cy - R * 0.56 * Math.cos(a));
    }
  }
  g.fillStyle = '#6fe6ff';
  g.font = `600 ${Math.round(w * 0.085)}px Bahnschrift, "Microsoft YaHei UI", sans-serif`;
  g.fillText('μA', cx, cy + R * 0.4);
  g.fillStyle = 'rgba(207,230,242,0.6)';
  g.font = `${Math.round(w * 0.05)}px Bahnschrift, "Microsoft YaHei UI", sans-serif`;
  g.fillText('× 量程', cx, cy + R * 0.62);
}

function drawSourcePanel(g, w, h) {
  g.clearRect(0, 0, w, h);
  g.fillStyle = '#0b1117';
  g.fillRect(0, 0, w, h);
  g.strokeStyle = 'rgba(120,220,255,0.3)';
  g.lineWidth = 2;
  g.strokeRect(4, 4, w - 8, h - 8);
  // 显示窗
  g.fillStyle = '#04090d';
  g.fillRect(w * 0.06, h * 0.18, w * 0.38, h * 0.52);
  g.strokeStyle = 'rgba(111,230,255,0.55)';
  g.strokeRect(w * 0.06, h * 0.18, w * 0.38, h * 0.52);
  g.fillStyle = 'rgba(207,230,242,0.7)';
  g.font = `600 ${Math.round(h * 0.13)}px Bahnschrift, "Microsoft YaHei UI", sans-serif`;
  g.textAlign = 'left';
  g.textBaseline = 'alphabetic';
  g.fillText('U / V', w * 0.07, h * 0.9);
  // 旋钮刻度（-150° … +150°）
  const cx = w * 0.73;
  const cy = h * 0.58;
  const R = h * 0.42;
  g.strokeStyle = '#cfe6f2';
  for (let i = 0; i <= 32; i++) {
    const a = ((-150 + i * 9.375) * Math.PI) / 180;
    const major = i % 4 === 0;
    g.lineWidth = major ? 2.5 : 1.2;
    g.beginPath();
    g.moveTo(cx + R * 0.78 * Math.sin(a), cy - R * 0.78 * Math.cos(a));
    g.lineTo(cx + R * (major ? 0.98 : 0.9) * Math.sin(a), cy - R * (major ? 0.98 : 0.9) * Math.cos(a));
    g.stroke();
  }
}

export class PhotoelectricExperiment extends Experiment {
  constructor(ctx) {
    super(ctx);
    Object.assign(this, meta);
    this.physicsDt = 1 / 240;
    this.historyInterval = 0.2;
    this.sampleInterval = 1 / 60;
    this.camera = { position: [0.25, 1.5, 1.42], target: [0, 1.06, 0] };
    this.activePreset = 'visible';
    this._th = null;
    this._thKey = '';
    this._ip = 0; // 每个示意粒子代表的电流（A）
    this._rateVis = 0; // 示意粒子发射率（个/秒）
    this._cdfPhoto = null;
    this._iv = []; // 记录的 (U, I) 数据点
    this._u0Fit = null;
    this._hData = [];
    this._hFit = null;
    this._sweep = null;
    this._hRun = null;
    this._sawCurrent = false;
    this._curveKey = '';
    this._curve = null;
    this._beamKey = '';
    this._beamColor = new THREE.Color();
    this._tracks = [];
    this._slotTrack = new Int8Array(MAXN).fill(-1);
    this._labels = [];
    this._arrows = [];
    this._dragPlane = new THREE.Plane();
    this._wasPaused = false;
    this.tips = [
      '把波长从 700 nm 慢慢调短：低于阈值波长后，光电子突然出现——这就是"截止频率"。',
      '拖动光电管里的阳极栅网改变极板间距：遏止电压与间距无关，因为电场力做功只取决于电压。',
      '把电压调到正值（阳极接负）：慢的光电子被电场拉回阴极，电流逐渐减小到零。',
      '点击"自动扫描 I–U"：仪器自动改变电压并记录伏安曲线，用 √I–U 直线外推出遏止电压。',
      '点击"自动测量 h"：在 4 个波长下测出遏止电压，由 E_max–ν 直线的斜率得到普朗克常量。',
      '把阴极温度升到 800 K：即使波长高于阈值也有电流——这是热电子发射，不是光电效应。',
      '光强只改变光电子的数目，不改变它们的最大初动能：把光强调到 5 mW 试试。',
    ];
  }

  // ------------------------------------------------------------------ 参数
  defineParams() {
    return [
      { key: 'lambda', label: '入射波长 λ', unit: 'nm', min: 200, max: 800, step: 1, value: 450, group: '光源 · LIGHT' },
      { key: 'power', label: '光强（入射功率）P', unit: 'mW', min: 0.1, max: 5, step: 0.1, value: 2, group: '光源 · LIGHT', hint: '光束截面积 1 cm²' },
      { key: 'material', label: '阴极材料', type: 'select', value: 'na', options: P.MATERIALS.map((m) => ({ value: m.id, label: m.label })), group: '光电管 · CELL' },
      { key: 'T', label: '阴极温度 T', unit: 'K', min: 200, max: 800, step: 10, value: 300, group: '光电管 · CELL', hint: '高温时出现热电子发射' },
      { key: 'gap', label: '极板间距 d', unit: 'cm', min: 2, max: 6, step: 0.1, value: 3, group: '光电管 · CELL', hint: '可直接拖拽阳极栅网' },
      { key: 'U', label: '电压 U（阳极相对阴极）', unit: 'V', min: -3, max: 5, step: 0.01, value: 0, group: '电路 · CIRCUIT', hint: '正值 = 遏止电压，负值 = 加速电压' },
      { key: 'rate', label: '时间流速', unit: 'ns/s', min: 5, max: 200, step: 5, value: 60, group: '显示 · VIEW', hint: '每秒演进的物理时间（电子飞行被放慢约 10⁷ 倍）' },
    ];
  }

  _set(o) {
    for (const [k, v] of Object.entries(o)) this.params[k] = v;
  }

  definePresets() {
    return [
      { id: 'visible', name: '可见光 · 钠', desc: '450 nm 蓝光照射钠阴极：光子能量 2.76 eV 大于逸出功 2.28 eV，打出光电子。', apply: (e) => e._set({ lambda: 450, power: 2, material: 'na', T: 300, gap: 3, U: 0, rate: 60 }) },
      { id: 'uv', name: '紫外光 · 锌', desc: '锌的逸出功 4.31 eV，可见光打不出电子；250 nm 紫外光（4.96 eV）可以。', apply: (e) => e._set({ lambda: 250, power: 2, material: 'zn', T: 300, gap: 3, U: 0, rate: 60 }) },
      { id: 'threshold', name: '截止波长', desc: '把波长调到 560 nm（大于钠的阈值波长 544 nm）：光子能量不足，没有光电子。', apply: (e) => e._set({ lambda: 560, power: 2, material: 'na', T: 300, gap: 3, U: 0, rate: 60 }) },
      { id: 'stop', name: '遏止电压', desc: '把电压调到 U₀ ≈ 0.48 V：所有光电子在到达阳极前被电场拉回，电流为零。', apply: (e) => e._set({ lambda: 450, power: 2, material: 'na', T: 300, gap: 3, U: 0.48, rate: 60 }) },
      { id: 'accelerate', name: '加速电压', desc: '阳极接正（U = −2 V）：所有光电子都被拉到阳极，电流达到饱和值。', apply: (e) => e._set({ lambda: 450, power: 2, material: 'na', T: 300, gap: 3, U: -2, rate: 60 }) },
      { id: 'hot', name: '高温热发射', desc: '把阴极加热到 800 K 并让波长高于阈值：几乎没有光照也有电流——热电子发射。', apply: (e) => e._set({ lambda: 620, power: 0.5, material: 'na', T: 800, gap: 3, U: 0, rate: 60 }) },
      { id: 'intense', name: '强光 · 铯', desc: '铯的逸出功只有 1.95 eV，5 mW 的 400 nm 光可打出数微安的光电流。', apply: (e) => e._set({ lambda: 400, power: 5, material: 'cs', T: 300, gap: 3, U: 0, rate: 60 }) },
    ];
  }

  defineActions() {
    return [
      { id: 'sweep', label: '自动扫描 I–U', primary: true, hint: '自动改变电压并记录伏安曲线，用 √I–U 直线外推出遏止电压', run: (e) => e.startSweep() },
      { id: 'h', label: '自动测量 h', hint: '在 4 个波长下测出遏止电压，由 E_max–ν 直线斜率得到普朗克常量', run: (e) => e.startH() },
      { id: 'record', label: '记录数据点', hint: '把当前的 (U, I) 记入伏安曲线', run: (e) => e.recordPoint() },
      { id: 'clear', label: '清除测量数据', run: (e) => e.clearData() },
    ];
  }

  // ------------------------------------------------------------------ 教学数据
  defineTasks() {
    return [
      {
        id: 'stop',
        title: '找到遏止电压',
        prompt: '让波长低于阈值（能打出光电子），把电压 U 调大，直到电流表读数恰好为零——此时的电压就是遏止电压 U₀（与理论值相差小于 0.03 V）。',
        hint: '电压从 0 逐渐增大：光电子越来越难到达阳极，电流随之减小到零。',
        explain: '遏止电压 U₀ 满足 e·U₀ = hν − W：能量最大的光电子刚好无法到达阳极。它只取决于光的频率和阴极材料，与光强、极板间距都无关。',
        check: (e) => {
          const th = e._th;
          const active = th.Emax > 0.05 * QE;
          const near = Math.abs(e.params.U - th.U0) < 0.03;
          const zero = e.measuredCurrent() < 0.03 * th.Itotal;
          const prog = active ? Math.min(1, Math.max(0, 1 - Math.abs(e.params.U - th.U0) / Math.max(0.25, th.U0))) : 0;
          return {
            done: active && near && zero && e.params.U > 0,
            progress: prog,
            note: active ? `当前 U = ${e.params.U.toFixed(2)} V，理论 U₀ = ${th.U0.toFixed(3)} V` : '请先让波长低于阈值波长',
          };
        },
      },
      {
        id: 'intensity',
        title: '光电流与光强成正比',
        prompt: '在加速电压（U ≤ 0）下，用两个不同的光强各记录一个数据点（点击"记录数据点"），确认电流之比等于光强之比（偏差小于 10%）。',
        hint: '保持波长与材料不变，只改光强 P；每次改完等电流表稳定再记录。',
        explain: '光强越大，单位时间入射的光子越多，打出的光电子也越多，所以饱和光电流与光强成正比；但每个光子的能量 hν 不变，因此最大初动能与光强无关。',
        check: (e) => {
          const pts = e._iv.filter((p) => p.U <= 0);
          for (let i = 0; i < pts.length; i++) {
            for (let j = i + 1; j < pts.length; j++) {
              const a = pts[i];
              const b = pts[j];
              if (Math.abs(a.lambda - b.lambda) > 1 || a.mat !== b.mat) continue;
              const pr = b.P / a.P;
              if (pr < 1.4 && pr > 1 / 1.4) continue;
              const ir = b.I / a.I;
              if (Math.abs(ir / pr - 1) < 0.1) return { done: true, progress: 1, note: `光强比 ${pr.toFixed(2)}，电流比 ${ir.toFixed(2)}` };
            }
          }
          return { done: false, progress: Math.min(0.9, pts.length / 2), note: `已记录 ${pts.length} 个饱和点（需要两个不同光强）` };
        },
      },
      {
        id: 'h',
        title: '测量普朗克常量',
        prompt: '点击"自动测量 h"：仪器在 4 个波长下测出遏止电压并拟合 E_max–ν 直线，斜率就是普朗克常量（与理论值偏差小于 5%）。',
        hint: '也可以手动操作：在 4 个不同波长下分别把电压调到电流为零，用"记录数据点"记下 (U₀, ν)。',
        explain: '密立根正是这样测出普朗克常量的：E_k,max = hν − W 是关于频率的直线，斜率为 h，截距为 −W。',
        check: (e) => {
          const f = e._hFit;
          const rel = f ? Math.abs(f.h / H_PLANCK - 1) : 1;
          return { done: !!f && rel < 0.05, progress: f ? Math.min(1, 1 - rel / 0.05) : Math.min(0.8, e._hData.length / 4), note: f ? `h = ${sci(f.h, 3)} J·s（偏差 ${(rel * 100).toFixed(2)}%）` : `已测 ${e._hData.length}/4 个波长` };
        },
      },
      {
        id: 'threshold',
        title: '验证截止波长',
        prompt: '先让光电流明显不为零，再把波长调到阈值波长以上（λ > λ₀），确认电流消失。',
        hint: '钠的阈值波长约 544 nm：把波长从 450 nm 调大到 600 nm 观察。',
        explain: '当 hν < W 时，单个光子的能量不足以把电子从金属中"拉"出来，无论光多强都不会有光电子——这是光的粒子性的直接证据。',
        check: (e) => {
          const th = e._th;
          const lam = e.params.lambda;
          const above = lam > th.lam0 * 1e9 * 1.02;
          const zero = e.measuredCurrent() < 0.02 * th.Itotal + 1e-12;
          return {
            done: e._sawCurrent && above && zero,
            progress: e._sawCurrent ? (above ? 1 : 0.5) : 0,
            note: e._sawCurrent ? `λ = ${lam} nm，阈值 λ₀ = ${(th.lam0 * 1e9).toFixed(1)} nm` : '请先让光电流明显不为零',
          };
        },
      },
      {
        id: 'gap',
        title: '极板间距不影响遏止电压',
        prompt: '拖动阳极栅网把间距调到 5 cm 以上，再把电压调到遏止电压附近，确认电流仍然为零。',
        hint: '间距变大 → 电场变弱，但电子被减速的距离也变长，电压做功 eU 不变。',
        explain: '电场力对电子做的功 W = e·U 只由电压决定，与极板间距无关（U = E·d，E 与 d 成反比）。所以遏止电压与间距无关。',
        check: (e) => {
          const th = e._th;
          const active = th.Emax > 0.05 * QE;
          const ok = active && e.params.gap >= 5 && Math.abs(e.params.U - th.U0) < 0.05 && e.measuredCurrent() < 0.03 * th.Itotal;
          return { done: ok, progress: active ? Math.min(1, (e.params.gap - 2) / 3) * 0.6 : 0, note: `d = ${e.params.gap.toFixed(1)} cm，U = ${e.params.U.toFixed(2)} V` };
        },
      },
      {
        id: 'dark',
        title: '热电子发射',
        prompt: '把阴极温度升到 750 K 以上，并让波长高于阈值，确认没有光照时也有电流（暗电流大于 0.1 μA）。',
        hint: '钠在 800 K 时热电子发射约 0.3 μA，与光电流同量级；锌则几乎没有。',
        explain: '高温时金属中动能足够大的电子可以克服逸出功逸出（Richardson 定律），这与光电效应不同：它的能量来自热运动，而不是单个光子。',
        check: (e) => {
          const th = e._th;
          const hot = e.params.T >= 750;
          const above = e.params.lambda > th.lam0 * 1e9;
          const dark = th.Idark > 1e-7;
          return { done: hot && above && dark && e.measuredCurrent() > 5e-8, progress: hot ? (above ? 0.9 : 0.5) : 0, note: `T = ${e.params.T} K，暗电流 ${fmtCurrent(th.Idark).value} ${fmtCurrent(th.Idark).unit}` };
        },
      },
    ];
  }

  defineKnowledge() {
    return [
      {
        title: '光电效应方程',
        html: `一个光子只与一个电子作用，把能量 <b>hν</b> 全部交给它。电子克服逸出功 W 后剩余的能量就是最大初动能：
        <div class="formula">E<sub>k,max</sub> = hν − W = h·(c/λ) − W</div>
        频率越高（波长越短），光电子的最大初动能越大；与光强无关。`,
      },
      {
        title: '遏止电压',
        html: `给光电管加反向电压（阳极接负），电子被减速。当电压增大到恰好没有电子能到达阳极时，电流为零：
        <div class="formula">e·U₀ = E<sub>k,max</sub> = hν − W</div>
        遏止电压只由频率和材料决定，与光强、极板间距无关。`,
      },
      {
        title: '阈值频率与截止波长',
        html: `当 hν &lt; W 时光子能量不足，无论光多强都打不出电子。临界频率为
        <div class="formula">ν₀ = W/h，　λ₀ = hc/W</div>
        钠 λ₀ ≈ 544 nm（可见光可以），锌 λ₀ ≈ 288 nm（必须用紫外光）。`,
      },
      {
        title: '光电流与光强',
        html: `光强越大，单位时间入射的光子越多，光电流越大：
        <div class="formula">I<sub>sat</sub> = e·η·Φ，　Φ = P/(hν)</div>
        其中 Φ 是光子通量，η 是量子效率。光强只改变电子的<b>数目</b>，不改变<b>能量</b>——这是"光子"概念的关键证据。`,
      },
      {
        title: '光电子的能量分布（Fowler 定律）',
        html: `金属中电子的能量服从费米–狄拉克分布，光电子的能量并非都等于最大值，而是按
        <div class="formula">N(E) ∝ ln(1 + e<sup>(E<sub>max</sub> − E)/kT</sup>)</div>
        分布，在 E<sub>max</sub> 附近以 kT 的宽度截止。因此 I–U 曲线不是折线：经典做法是把 √I–U 图的直线段外推到 I = 0 得到 U₀；本实验用完整的 Fowler 曲线拟合（图中绿色虚线），在 U₀ 较小时更准确。`,
      },
      {
        title: '普朗克常量的测量',
        html: `在若干频率下测出遏止电压，得到 E<sub>k,max</sub> = e·U₀，再对频率作图：
        <div class="formula">e·U₀ = h·ν − W</div>
        直线斜率为 h，截距为 −W。密立根 1916 年用此法精确测出 h，证实了爱因斯坦的光量子假说。`,
      },
    ];
  }

  defineExtensions() {
    return [
      { q: '为什么光强增大不能把电子打得更"快"？', a: '因为电子每次只吸收一个光子。光强增大只是让单位时间入射的光子数增多，打出的电子更多，但每个电子得到的能量仍是 hν − W。' },
      { q: '如果把光强调到极弱，会怎样？', a: '光子一个一个地到达：每隔一段时间才打出一个光电子，电流表读数会变成一个个脉冲。这说明光是"粒子式"地与电子作用的——光电倍增管正是利用这一点。' },
      { q: '为什么锌需要紫外光才能打出电子？', a: '锌的逸出功 4.31 eV，对应阈值波长 288 nm，属于紫外。紫光（400 nm）的光子能量只有 3.1 eV，不足以把电子拉出来。' },
      { q: '遏止电压为什么与极板间距无关？', a: '电子从阴极到阳极克服电场力做的功是 e·U，与距离无关（间距加倍，电场减半）。拖动阳极验证一下：间距变化时 U₀ 不变。' },
      { q: '温度升高时"阈值"为什么变得不尖锐？', a: '热运动使一部分电子本来就带有额外能量，于是 hν 略小于 W 时也能打出少量电子（Fowler 定律中的 e^(−ΔE/kT) 因子）。同时高温还会产生热电子发射（暗电流）。' },
      { q: '光电流的"饱和"是什么意思？', a: '加速电压足够大时，所有被打出的光电子都被阳极收集，再增大电压电流也不再增加。饱和电流由光强和量子效率决定。' },
    ];
  }

  defineGraphs() {
    return [
      new CustomPlot({
        title: '伏安特性 I–U（曲线：理论 · 圆点：实测）',
        height: 210,
        xLabel: 'U (V)',
        yLabel: 'I (μA)',
        draw: function (g, w, h, e) {
          const q = e.params;
          const th = e._th;
          const xlo = -1;
          const xhi = Math.max(1.4, th.U0 * 1.3 + 0.4);
          const ymax = Math.max(0.2, th.Itotal * 1e6 * 1.15);
          const R = this._axes(g, w, h, [xlo, xhi], [0, ymax], { xTicks: niceTicks(xlo, xhi, 6), yTicks: niceTicks(0, ymax, 4) });
          const X = (u) => R.x0 + (R.pw * (u - xlo)) / (xhi - xlo);
          const Y = (i) => R.y0 + R.ph * (1 - i / ymax);
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          // 理论曲线
          const curve = e.ivCurve(xlo, xhi, 160);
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
          // Fowler 曲线拟合（实测遏止电压）
          const fit = e._u0Fit;
          if (fit) {
            g.strokeStyle = PALETTE.green;
            g.lineWidth = 1.6;
            g.setLineDash([4, 3]);
            g.beginPath();
            const kT = P.K_BOLTZMANN * fit.T;
            const f0 = P.fowlerFunction(fit.mu);
            for (let k = 0; k <= 60; k++) {
              const u = (fit.U0 * k) / 60;
              const i = ((fit.A * P.fowlerFunction(fit.mu - (QE * u) / kT)) / f0) * 1e6;
              if (k === 0) g.moveTo(X(u), Y(i));
              else g.lineTo(X(u), Y(i));
            }
            g.stroke();
            g.setLineDash([]);
          }
          // 实测点
          g.fillStyle = PALETTE.amber;
          for (const p of e._iv) {
            g.beginPath();
            g.arc(X(p.U), Y(p.I * 1e6), 2.3, 0, Math.PI * 2);
            g.fill();
          }
          g.restore();
          // 标记
          g.save();
          g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
          g.textBaseline = 'top';
          g.textAlign = 'center';
          const mark = (u, label, color) => {
            if (!(u > xlo && u < xhi)) return;
            const x = X(u);
            g.strokeStyle = color;
            g.setLineDash([3, 3]);
            g.beginPath();
            g.moveTo(x, R.y0 + 2);
            g.lineTo(x, R.y0 + R.ph);
            g.stroke();
            g.setLineDash([]);
            g.fillStyle = color;
            g.fillText(label, x, R.y0 + 2);
          };
          if (th.U0 > 0) mark(th.U0, 'U₀', PALETTE.amber);
          if (fit) mark(fit.U0, '实测 U₀', PALETTE.green);
          // 当前工作点
          const cx = X(q.U);
          g.strokeStyle = 'rgba(242,251,255,0.35)';
          g.beginPath();
          g.moveTo(cx, R.y0);
          g.lineTo(cx, R.y0 + R.ph);
          g.stroke();
          const cy = Y(Math.min(ymax, e.measuredCurrent() * 1e6));
          g.fillStyle = '#fff';
          g.shadowColor = PALETTE.white;
          g.shadowBlur = 8;
          g.beginPath();
          g.arc(cx, cy, 3, 0, Math.PI * 2);
          g.fill();
          g.restore();
        },
      }),
      new CustomPlot({
        title: '光谱响应 I–λ（当前光强与温度）',
        height: 190,
        xLabel: 'λ (nm)',
        yLabel: 'I (μA)',
        draw: function (g, w, h, e) {
          const q = e.params;
          const th = e._th;
          const xlo = 200;
          const xhi = 800;
          const curve = e.ilCurve(xlo, xhi, 150);
          let top = 0;
          for (let i = 1; i < curve.length; i += 2) top = Math.max(top, curve[i]);
          const ymax = Math.max(0.05, top * 1.12);
          const R = this._axes(g, w, h, [xlo, xhi], [0, ymax], { xTicks: niceTicks(xlo, xhi, 6), yTicks: niceTicks(0, ymax, 3) });
          const X = (l) => R.x0 + (R.pw * (l - xlo)) / (xhi - xlo);
          const Y = (i) => R.y0 + R.ph * (1 - i / ymax);
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          // 阈值以上（无光电子）区域
          const lam0 = th.lam0 * 1e9;
          if (lam0 < xhi) {
            g.fillStyle = 'rgba(255,100,100,0.07)';
            g.fillRect(X(Math.max(xlo, lam0)), R.y0, X(xhi) - X(Math.max(xlo, lam0)), R.ph);
          }
          g.strokeStyle = PALETTE.violet;
          g.lineWidth = 2;
          g.shadowColor = PALETTE.violet;
          g.shadowBlur = 6;
          g.beginPath();
          for (let i = 0; i < curve.length; i += 2) {
            if (i === 0) g.moveTo(X(curve[i]), Y(curve[i + 1]));
            else g.lineTo(X(curve[i]), Y(curve[i + 1]));
          }
          g.stroke();
          g.shadowBlur = 0;
          g.restore();
          g.save();
          g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
          g.textBaseline = 'top';
          g.textAlign = 'center';
          if (lam0 > xlo && lam0 < xhi) {
            const x = X(lam0);
            g.strokeStyle = PALETTE.amber;
            g.setLineDash([3, 3]);
            g.beginPath();
            g.moveTo(x, R.y0 + 2);
            g.lineTo(x, R.y0 + R.ph);
            g.stroke();
            g.setLineDash([]);
            g.fillStyle = PALETTE.amber;
            g.fillText('λ₀', x, R.y0 + 2);
          }
          const cur = (th.Iphoto + th.Idark) * 1e6;
          const x = X(q.lambda);
          g.strokeStyle = 'rgba(242,251,255,0.35)';
          g.beginPath();
          g.moveTo(x, R.y0);
          g.lineTo(x, R.y0 + R.ph);
          g.stroke();
          g.fillStyle = '#fff';
          g.shadowColor = PALETTE.white;
          g.shadowBlur = 8;
          g.beginPath();
          g.arc(x, Y(Math.min(ymax, cur)), 3, 0, Math.PI * 2);
          g.fill();
          g.restore();
        },
      }),
      new CustomPlot({
        title: '最大初动能–频率（直线斜率 = 普朗克常量 h）',
        height: 190,
        xLabel: 'ν (10¹⁴ Hz)',
        yLabel: 'E_k,max (eV)',
        draw: function (g, w, h, e) {
          const th = e._th;
          const xlo = 2;
          const xhi = 16;
          const yhi = 4.6;
          const R = this._axes(g, w, h, [xlo, xhi], [0, yhi], { xTicks: niceTicks(xlo, xhi, 6), yTicks: niceTicks(0, yhi, 4) });
          const X = (nu) => R.x0 + (R.pw * (nu - xlo)) / (xhi - xlo);
          const Y = (ev) => R.y0 + R.ph * (1 - ev / yhi);
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          // 理论直线 E = hν − W
          const nu0 = th.W / H_PLANCK / 1e14;
          const eV = (nu) => ((H_PLANCK * nu * 1e14 - th.W) / QE);
          g.strokeStyle = PALETTE.cyan;
          g.lineWidth = 2;
          g.shadowColor = PALETTE.cyan;
          g.shadowBlur = 6;
          g.beginPath();
          g.moveTo(X(nu0), Y(0));
          g.lineTo(X(xhi), Y(Math.min(yhi, eV(xhi))));
          g.stroke();
          g.shadowBlur = 0;
          // 拟合直线
          const f = e._hFit;
          if (f) {
            const n0 = f.W / f.h / 1e14;
            const ev = (nu) => (f.h * nu * 1e14 - f.W) / QE;
            g.strokeStyle = PALETTE.green;
            g.lineWidth = 1.6;
            g.setLineDash([4, 3]);
            g.beginPath();
            g.moveTo(X(n0), Y(0));
            g.lineTo(X(xhi), Y(Math.min(yhi, ev(xhi))));
            g.stroke();
            g.setLineDash([]);
          }
          // 实测点
          g.fillStyle = PALETTE.amber;
          for (const p of e._hData) {
            g.beginPath();
            g.arc(X(p.nu / 1e14), Y(p.Emax / QE), 3, 0, Math.PI * 2);
            g.fill();
          }
          g.restore();
          g.save();
          g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
          g.textBaseline = 'top';
          g.textAlign = 'center';
          if (nu0 > xlo && nu0 < xhi) {
            const x = X(nu0);
            g.strokeStyle = PALETTE.amber;
            g.setLineDash([3, 3]);
            g.beginPath();
            g.moveTo(x, R.y0 + 2);
            g.lineTo(x, R.y0 + R.ph);
            g.stroke();
            g.setLineDash([]);
            g.fillStyle = PALETTE.amber;
            g.fillText('ν₀', x, R.y0 + 2);
          }
          g.restore();
        },
      }),
      new CustomPlot({
        title: '光电子能量分布 N(E)（亮区 = 能到达阳极）',
        height: 190,
        xLabel: 'E (eV)',
        yLabel: 'N(E)',
        draw: function (g, w, h, e) {
          const q = e.params;
          const th = e._th;
          const xhi = Math.max(0.6, th.Emax / QE + 0.45);
          const n = 150;
          const ys = new Float64Array(n + 1);
          let peak = 0;
          for (let i = 0; i <= n; i++) {
            const f = P.fowlerDensity(((xhi * i) / n) * QE, th.Emax, q.T);
            ys[i] = f;
            peak = Math.max(peak, f);
          }
          if (!(peak > 0)) peak = 1;
          const R = this._axes(g, w, h, [0, xhi], [0, 1.08], { xTicks: niceTicks(0, xhi, 5), yTicks: [0, 0.5, 1] });
          const X = (ev) => R.x0 + (R.pw * ev) / xhi;
          const Y = (f) => R.y0 + R.ph * (1 - f / 1.08);
          const eU = Math.max(0, q.U);
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          // 阴影：E ≥ eU 的部分能到达阳极
          const fill = (from, to, style) => {
            if (to <= from) return;
            g.fillStyle = style;
            g.beginPath();
            g.moveTo(X(from), R.y0 + R.ph);
            for (let i = 0; i <= n; i++) {
              const ev = (xhi * i) / n;
              if (ev < from || ev > to) continue;
              g.lineTo(X(ev), Y(ys[i] / peak));
            }
            g.lineTo(X(to), R.y0 + R.ph);
            g.closePath();
            g.fill();
          };
          fill(0, Math.min(xhi, eU), 'rgba(255,100,100,0.16)');
          fill(Math.min(xhi, eU), xhi, 'rgba(111,230,255,0.24)');
          g.strokeStyle = PALETTE.cyan;
          g.lineWidth = 2;
          g.shadowColor = PALETTE.cyan;
          g.shadowBlur = 6;
          g.beginPath();
          for (let i = 0; i <= n; i++) {
            const x = X((xhi * i) / n);
            const y = Y(ys[i] / peak);
            if (i === 0) g.moveTo(x, y);
            else g.lineTo(x, y);
          }
          g.stroke();
          g.shadowBlur = 0;
          g.restore();
          g.save();
          g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
          g.textBaseline = 'top';
          g.textAlign = 'center';
          const mark = (ev, label, color) => {
            if (!(ev > 0 && ev < xhi)) return;
            const x = X(ev);
            g.strokeStyle = color;
            g.setLineDash([3, 3]);
            g.beginPath();
            g.moveTo(x, R.y0 + 2);
            g.lineTo(x, R.y0 + R.ph);
            g.stroke();
            g.setLineDash([]);
            g.fillStyle = color;
            g.fillText(label, x, R.y0 + 2);
          };
          if (eU > 0) mark(eU, 'eU', PALETTE.red);
          if (th.Emax > 0) mark(th.Emax / QE, 'E_max', PALETTE.amber);
          g.restore();
        },
      }),
      new LinePlot({
        title: '电流表读数（实测 / 理论）',
        window: 20,
        yLabel: 'μA',
        xLabel: 't (s)',
        series: [
          { label: '实测 I', color: PALETTE.cyan, get: (e) => e.measuredCurrent() * 1e6 },
          { label: '理论 I', color: PALETTE.amber, get: (e) => e.theoryCurrent() * 1e6 },
        ],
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
    const base = add(new THREE.BoxGeometry(1.26, BASE_T, 0.5), mat.blackAnodized);
    base.position.set(0, BASE_T / 2, 0);

    // —— 光源 ——
    const src = new THREE.Group();
    src.position.set(SRC_X, TUBE_Y, 0);
    this.root.add(src);
    add(new THREE.BoxGeometry(0.16, 0.11, 0.13), mat.darkMetal, true, true, src);
    const finGeo = new THREE.BoxGeometry(0.15, 0.016, 0.005);
    for (let i = 0; i < 7; i++) {
      const fin = add(finGeo, mat.aluminum, true, true, src);
      fin.position.set(0, 0.063, -0.048 + i * 0.016);
    }
    const barrel = add(new THREE.CylinderGeometry(0.026, 0.031, 0.07, 40).rotateZ(-Math.PI / 2), mat.blackAnodized, true, true, src);
    barrel.position.set(0.115, 0, 0);
    const ring = add(new THREE.TorusGeometry(0.027, 0.0035, 12, 48).rotateY(Math.PI / 2), mat.brass, true, true, src);
    ring.position.set(0.15, 0, 0);
    this.apertureMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.apertureMat.userData.shared = false;
    const ap = add(new THREE.CircleGeometry(0.021, 40).rotateY(Math.PI / 2), this.apertureMat, false, false, src);
    ap.position.set(0.1506, 0, 0);
    // 波长调节旋钮
    this.dial = new THREE.Group();
    this.dial.position.set(-0.08, 0, 0);
    src.add(this.dial);
    add(new THREE.CylinderGeometry(0.022, 0.022, 0.014, 36).rotateZ(Math.PI / 2), mat.steel, true, true, this.dial);
    const dmark = add(new THREE.BoxGeometry(0.002, 0.014, 0.003), mat.glowCyan, false, false, this.dial);
    dmark.position.set(-0.0075, 0.012, 0);
    const led = add(new THREE.SphereGeometry(0.004, 12, 8), mat.glowGreen, false, false, src);
    led.position.set(0.05, 0.04, 0.0655);
    const postH = TUBE_Y - 0.055 - BASE_T;
    const post = add(new THREE.CylinderGeometry(0.014, 0.014, postH, 24), mat.steel);
    post.position.set(SRC_X, BASE_T + postH / 2, 0);
    const flange = add(new THREE.CylinderGeometry(0.042, 0.046, 0.008, 40), mat.darkMetal);
    flange.position.set(SRC_X, BASE_T + 0.004, 0);

    // —— 光束 ——
    const beamLen = CATHODE_X - 0.0015 - APERTURE_X;
    this.beamMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    this.beamMat.userData.shared = false;
    const beam = add(new THREE.CylinderGeometry(BEAM_R, BEAM_R * 0.8, beamLen, 32, 1, true).rotateZ(-Math.PI / 2), this.beamMat, false, false);
    beam.position.set(APERTURE_X + beamLen / 2, TUBE_Y, 0);
    this.beamCoreMat = this.beamMat.clone();
    this.beamCoreMat.userData.shared = false;
    this.beamCoreMat.opacity = 0.3;
    const core = add(new THREE.CylinderGeometry(BEAM_R * 0.42, BEAM_R * 0.34, beamLen, 20, 1, true).rotateZ(-Math.PI / 2), this.beamCoreMat, false, false);
    core.position.copy(beam.position);

    // —— 光电管 ——
    const glass = mat.glass.clone();
    glass.userData.shared = false;
    glass.opacity = 0.06;
    glass.envMapIntensity = 0.5;
    glass.side = THREE.FrontSide;
    const tube = add(new THREE.CylinderGeometry(TUBE_R, TUBE_R, 0.19, 48, 1, true).rotateZ(-Math.PI / 2), glass, false, false);
    tube.position.set(0.02, TUBE_Y, 0);
    const win = add(new THREE.CircleGeometry(TUBE_R, 48).rotateY(-Math.PI / 2), glass, false, false);
    win.position.set(-0.075, TUBE_Y, 0);
    const dome = add(new THREE.SphereGeometry(TUBE_R, 48, 20, 0, Math.PI * 2, 0, Math.PI / 2).rotateZ(-Math.PI / 2).scale(0.42, 1, 1), glass, false, false);
    dome.position.set(0.115, TUBE_Y, 0);
    const tip = add(new THREE.CylinderGeometry(0.008, 0.011, 0.03, 20).rotateZ(-Math.PI / 2), glass, false, false);
    tip.position.set(0.15, TUBE_Y, 0);
    // 阴极：金属基片 + 光敏层 + 加热环
    const cathode = add(new THREE.BoxGeometry(0.0025, PLATE, PLATE), mat.darkMetal);
    cathode.position.set(CATHODE_X, TUBE_Y, 0);
    const spotTex = drawnTexture(
      (g, w, h) => {
        const gr = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
        gr.addColorStop(0, 'rgba(255,255,255,1)');
        gr.addColorStop(0.5, 'rgba(255,255,255,0.5)');
        gr.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = gr;
        g.fillRect(0, 0, w, h);
      },
      { w: 128, h: 128 }
    );
    this.spotMat = new THREE.MeshStandardMaterial({ color: 0x10161c, metalness: 0.6, roughness: 0.45, emissive: 0xffffff, emissiveMap: spotTex, emissiveIntensity: 0.5 });
    this.spotMat.userData.shared = false;
    const spot = add(new THREE.PlaneGeometry(BEAM_R * 3.4, BEAM_R * 3.4).rotateY(-Math.PI / 2), this.spotMat, false, false);
    spot.position.set(CATHODE_X - 0.0014, TUBE_Y, 0);
    this.heaterMat = new THREE.MeshBasicMaterial({ color: 0xff6a2a });
    this.heaterMat.userData.shared = false;
    const heater = add(new THREE.TorusGeometry(0.012, 0.0016, 10, 40).rotateY(Math.PI / 2), this.heaterMat, false, false);
    heater.position.set(CATHODE_X + 0.006, TUBE_Y, 0);
    const leadLen = TUBE_Y - PLATE / 2 - 0.05;
    const leadK = add(new THREE.CylinderGeometry(0.0022, 0.0022, leadLen, 12), mat.steel);
    leadK.position.set(CATHODE_X, 0.05 + leadLen / 2, 0);

    // 阳极：栅网（可拖拽）
    this.anode = new THREE.Group();
    this.anode.position.set(CATHODE_X - this.params.gap * 0.01, TUBE_Y, 0);
    this.root.add(this.anode);
    const bar = 0.0028;
    const frameBar = (yLen, zLen, y, z) => {
      const m = add(new THREE.BoxGeometry(0.0016, yLen, zLen), mat.gold, true, true, this.anode);
      m.position.set(0, y, z);
    };
    frameBar(PLATE, bar, 0, PLATE / 2 - bar / 2);
    frameBar(PLATE, bar, 0, -PLATE / 2 + bar / 2);
    frameBar(bar, PLATE, PLATE / 2 - bar / 2, 0);
    frameBar(bar, PLATE, -PLATE / 2 + bar / 2, 0);
    const wireV = new THREE.BoxGeometry(0.0005, PLATE - bar, 0.0005);
    const wireH = new THREE.BoxGeometry(0.0005, 0.0005, PLATE - bar);
    for (let i = 1; i <= 6; i++) {
      const k = -PLATE / 2 + (PLATE * i) / 7;
      const a = add(wireV, mat.gold, false, false, this.anode);
      a.position.set(0, 0, k);
      const b = add(wireH, mat.gold, false, false, this.anode);
      b.position.set(0, k, 0);
    }
    const leadA = add(new THREE.CylinderGeometry(0.0022, 0.0022, leadLen, 12), mat.steel, true, true, this.anode);
    leadA.position.set(0, -PLATE / 2 - leadLen / 2, 0);
    const proxy = add(new THREE.PlaneGeometry(PLATE, PLATE).rotateY(-Math.PI / 2), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }), false, false, this.anode);
    proxy.position.set(0, 0, 0);

    // 管座、接线柱与鞍座
    const socket = add(new THREE.BoxGeometry(0.24, 0.034, 0.14), mat.plasticBlack);
    socket.position.set(0.02, BASE_T + 0.017, 0);
    const postGeo = new THREE.CylinderGeometry(0.007, 0.007, 0.02, 20).rotateX(Math.PI / 2);
    const capGeo = new THREE.CylinderGeometry(0.0095, 0.0095, 0.008, 20).rotateX(Math.PI / 2);
    const mkPost = (x, capMat) => {
      const p = add(postGeo, mat.brass);
      p.position.set(x, BASE_T + 0.017, 0.078);
      const c = add(capGeo, capMat);
      c.position.set(x, BASE_T + 0.017, 0.09);
    };
    mkPost(0.02, mat.plasticRed);
    mkPost(0.065, mat.plasticBlack);
    const saddleH = TUBE_Y - TUBE_R - BASE_T - 0.034;
    for (const x of [-0.03, 0.09]) {
      const s = add(new THREE.TorusGeometry(TUBE_R + 0.004, 0.004, 12, 48, Math.PI).rotateY(Math.PI / 2).rotateX(Math.PI), mat.darkMetal);
      s.position.set(x, TUBE_Y, 0);
      const p = add(new THREE.CylinderGeometry(0.006, 0.006, saddleH, 16), mat.darkMetal);
      p.position.set(x, BASE_T + 0.034 + saddleH / 2, 0);
    }
    const getter = add(new THREE.TorusGeometry(0.013, 0.0022, 10, 36).rotateY(Math.PI / 2), mat.chrome, false, false);
    getter.position.set(0.1, TUBE_Y, 0);

    // —— 电压源 ——
    const srcBox = add(new THREE.BoxGeometry(0.16, 0.08, 0.12), mat.plasticBlack);
    srcBox.position.set(VS_X, BASE_T + 0.04, VS_Z);
    const panelTex = drawnTexture(drawSourcePanel, { w: 512, h: 200 });
    const panelMat = new THREE.MeshStandardMaterial({ map: panelTex, roughness: 0.5, metalness: 0.2, emissive: 0xffffff, emissiveMap: panelTex, emissiveIntensity: 0.22 });
    panelMat.userData.shared = false;
    const panel = add(new THREE.PlaneGeometry(0.15, 0.062), panelMat, false, false);
    panel.position.set(VS_X, BASE_T + 0.04, VS_Z + 0.0605);
    this.knob = new THREE.Group();
    this.knob.position.set(VS_X + 0.035, BASE_T + 0.035, VS_Z + 0.0685);
    this.root.add(this.knob);
    add(new THREE.CylinderGeometry(0.016, 0.018, 0.014, 36).rotateX(Math.PI / 2), mat.steel, true, true, this.knob);
    const km = add(new THREE.BoxGeometry(0.003, 0.011, 0.002), mat.glowCyan, false, false, this.knob);
    km.position.set(0, 0.009, 0.0075);
    const termGeo = new THREE.CylinderGeometry(0.006, 0.006, 0.016, 18).rotateX(Math.PI / 2);
    const t1 = add(termGeo, mat.brass);
    t1.position.set(VS_X - 0.055, BASE_T + 0.016, VS_Z + 0.066);
    const t2 = add(termGeo, mat.brass);
    t2.position.set(VS_X + 0.055, BASE_T + 0.016, VS_Z + 0.066);

    // —— 电流表 ——
    const meterBox = add(new THREE.BoxGeometry(0.13, 0.11, 0.08), mat.darkMetal);
    meterBox.position.set(AM_X, BASE_T + 0.055, AM_Z);
    const meterTex = drawnTexture(drawMeter, { w: 256, h: 256 });
    const meterMat = new THREE.MeshStandardMaterial({ map: meterTex, roughness: 0.45, metalness: 0.1, emissive: 0xffffff, emissiveMap: meterTex, emissiveIntensity: 0.3 });
    meterMat.userData.shared = false;
    const face = add(new THREE.PlaneGeometry(0.085, 0.085), meterMat, false, false);
    face.position.set(AM_X, BASE_T + 0.06, AM_Z + 0.0405);
    this.needle = new THREE.Group();
    this.needle.position.set(AM_X, BASE_T + 0.046, AM_Z + 0.042);
    this.root.add(this.needle);
    add(new THREE.BoxGeometry(0.002, 0.034, 0.0012).translate(0, 0.015, 0), mat.glowAmber, false, false, this.needle);
    add(new THREE.CylinderGeometry(0.0045, 0.0045, 0.003, 20).rotateX(Math.PI / 2), mat.steel, false, false, this.needle);
    const m1 = add(termGeo, mat.brass);
    m1.position.set(AM_X - 0.048, BASE_T + 0.016, AM_Z + 0.046);
    const m2 = add(termGeo, mat.brass);
    m2.position.set(AM_X + 0.048, BASE_T + 0.016, AM_Z + 0.046);

    // —— 线缆 ——
    this.root.add(tubeCable([[0.065, BASE_T + 0.017, 0.096], [0.09, 0.022, 0.16], [0.19, 0.016, 0.2], [0.27, 0.016, 0.195], [AM_X - 0.048, BASE_T + 0.016, AM_Z + 0.052]], 0.0032, mat.rubber));
    this.root.add(tubeCable([[0.02, BASE_T + 0.017, 0.096], [0.05, 0.022, 0.13], [0.15, 0.016, 0.1], [0.28, 0.016, -0.03], [VS_X - 0.055, BASE_T + 0.016, VS_Z + 0.072]], 0.0032, mat.plasticRed));
    this.root.add(tubeCable([[VS_X + 0.055, BASE_T + 0.016, VS_Z + 0.072], [0.55, 0.016, -0.03], [0.5, 0.016, 0.1], [AM_X + 0.048, BASE_T + 0.016, AM_Z + 0.052]], 0.0032, mat.rubber));

    // —— 光电子（实例化网格）——
    const eMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    eMat.userData.shared = false;
    this.electrons = new THREE.InstancedMesh(new THREE.SphereGeometry(0.0028, 12, 8), eMat, MAXN);
    this.electrons.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.electrons.setColorAt(0, new THREE.Color(1, 1, 1));
    this.electrons.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.electrons.frustumCulled = false;
    this.electrons.count = 0;
    this.root.add(this.electrons);

    // —— 光子（示意，沿光束运动）——
    const pMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    pMat.userData.shared = false;
    this.photons = new THREE.InstancedMesh(new THREE.SphereGeometry(0.0021, 10, 6), pMat, PHOTON_MAX);
    this.photons.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.photons.frustumCulled = false;
    this.photons.count = 0;
    this.root.add(this.photons);
    this._phPhase = new Float32Array(PHOTON_MAX);
    this._phR = new Float32Array(PHOTON_MAX);
    this._phA = new Float32Array(PHOTON_MAX);
    for (let i = 0; i < PHOTON_MAX; i++) {
      this._phPhase[i] = (i * 0.6180339887) % 1;
      this._phR[i] = BEAM_R * 0.72 * Math.sqrt(((i * 0.7548776662) % 1 + 0.13) % 1);
      this._phA[i] = ((i * 2.399963) % (Math.PI * 2));
    }

    // —— 轨迹 ——
    for (let i = 0; i < TRACKS; i++) {
      const t = new Trail({ max: 160, color: 0x6fe6ff, width: 1.5, fade: true, minStep: 0.0012 });
      this.root.add(t.line);
      this._tracks.push({ slot: -1, busy: false, linger: 0, trail: t });
    }

    // —— 电场矢量 ——
    for (let i = 0; i < 3; i++) {
      const a = new VectorArrow({ color: 0xffb454, radius: 0.0016, headLength: 0.012, headRadius: 0.0045 });
      this.root.add(a.group);
      this._arrows.push(a);
    }

    // —— 空间标签 ——
    const L = this.ctx.labels;
    const world = (x, y, z) => _w.set(x, y + LAB.benchY, z);
    this.labLambda = L.add({ text: () => `λ = ${this.params.lambda} nm · ${this._bandText()}`, position: () => world(SRC_X, TUBE_Y + 0.095, 0), color: 'cyan', offset: [0, -4] });
    this.labPower = L.add({ text: () => `P = ${this.params.power.toFixed(1)} mW`, position: () => world(SRC_X, TUBE_Y - 0.07, 0.066), color: 'white', cls: 'plain', offset: [0, -2] });
    this.labCell = L.add({ text: () => `阴极 ${P.materialById(this.params.material).label.split('（')[0]} · W = ${(this._th.W / QE).toFixed(2)} eV`, position: () => world(CATHODE_X + 0.085, TUBE_Y + 0.082, 0), color: 'green', offset: [0, -4] });
    this.labAnode = L.add({ text: () => `阳极栅网 · d = ${this.params.gap.toFixed(1)} cm`, position: () => world(this.anode.position.x - 0.07, TUBE_Y + 0.05, 0), color: 'amber', offset: [0, -4] });
    this.labEmax = L.add({ text: () => `E_k,max = ${(this._th.Emax / QE).toFixed(2)} eV`, position: () => world((CATHODE_X + this.anode.position.x) / 2, TUBE_Y - 0.058, 0.04), color: 'white', cls: 'plain', offset: [0, -2] });
    this.labU = L.add({ text: () => `U = ${this.params.U >= 0 ? '+' : '−'}${Math.abs(this.params.U).toFixed(2)} V`, position: () => world(VS_X - 0.02, BASE_T + 0.09, VS_Z), color: 'cyan', offset: [0, -4] });
    this.labI = L.add({ text: () => { const c = fmtCurrent(this.measuredCurrent()); return `I = ${c.value} ${c.unit}`; }, position: () => world(AM_X, BASE_T + 0.12, AM_Z), color: 'cyan', offset: [0, -4] });
    this.labRange = L.add({ text: () => { const c = fmtCurrent(this._range); return `量程 ${c.value} ${c.unit}`; }, position: () => world(AM_X, 0.012, AM_Z + 0.085), color: 'white', cls: 'plain', offset: [0, -2] });
    this.labNote = L.add({ text: () => `示意：每个光电子代表约 ${sci(this._ip / QE, 1)} 个电子`, position: () => world(0.02, 0.03, 0.1), color: 'amber', cls: 'plain', offset: [0, -2] });
    this._labels.push(this.labLambda, this.labPower, this.labCell, this.labAnode, this.labEmax, this.labU, this.labI, this.labRange, this.labNote);
    this._range = 1e-6;

    // —— 拖拽阳极改变极板间距 ——
    this.ctx.drag.add(this.anode, {
      plane: () => this._dragPlane.setFromNormalAndCoplanarPoint(_v.set(0, 0, 1), _w.set(this.anode.position.x, TUBE_Y + LAB.benchY, 0)),
      onStart: () => {
        this._wasPaused = this.ctx.app.sim.paused;
        this.ctx.app.sim.paused = true;
      },
      onDrag: (pt) => {
        const gap = (CATHODE_X - pt.x) * 100;
        this.setParam('gap', Math.min(6, Math.max(2, Math.round(gap * 10) / 10)));
      },
      onEnd: () => {
        this.ctx.app.sim.paused = this._wasPaused;
        this.ctx.app.ui.syncTransport();
      },
    });
  }

  _bandText() {
    const l = this.params.lambda;
    return l < 380 ? '紫外（不可见）' : l > 780 ? '红外（不可见）' : '可见光';
  }

  // ------------------------------------------------------------------ 物理
  _ensureTheory() {
    const q = this.params;
    const key = `${q.lambda}|${q.power}|${q.material}|${q.T}`;
    if (key === this._thKey && this._th) return;
    this._thKey = key;
    const m = P.materialById(q.material);
    const W = m.W;
    const T = q.T;
    const lam = q.lambda * 1e-9;
    const power = q.power * 1e-3;
    const Emax = P.maxKineticEnergy(lam, W);
    const Iphoto = P.saturationCurrent(power, lam, W, T);
    const Idark = P.darkCurrent(W, T);
    const Itotal = Iphoto + Idark;
    this._th = {
      name: m.label.split('（')[0],
      W,
      T,
      kT: P.K_BOLTZMANN * T,
      lam,
      hnu: P.photonEnergy(lam),
      Emax,
      U0: Emax / QE,
      Iphoto,
      Idark,
      Itotal,
      pPhoto: Itotal > 0 ? Iphoto / Itotal : 0,
      lam0: P.thresholdWavelength(W),
      eta: P.quantumEfficiency(lam, W, T),
      flux: P.photonFlux(power, lam),
    };
    this._cdfPhoto = P.buildEnergyCdf(Emax, T, 512);
    this._curveKey = '';
    this._range = niceRange(Itotal);
  }

  _initState() {
    this.allocState(HDR + STRIDE * MAXN);
    const s = this.state;
    s[I_SEQ] = 0.137;
    s[I_SEQ2] = 0.291;
    s[I_SEED] = 0x9e3779b9;
    this._ip = 0;
    this._rateVis = 0;
    this._ensureTheory();
    this._clearTracks();
  }

  _afterReset() {
    this._clearTracks();
    this._beamKey = '';
  }

  _afterRestore() {
    this._clearTracks();
    this._sweep = null;
    this._hRun = null;
  }

  onSeek() {
    this._clearTracks();
    this._sweep = null;
    this._hRun = null;
  }

  _clearTracks() {
    for (const tr of this._tracks) {
      tr.slot = -1;
      tr.busy = false;
      tr.linger = 0;
      tr.trail.reset();
    }
    this._slotTrack.fill(-1);
  }

  /** 发射一个示意光电子（能量取自低差异序列，使统计涨落远小于纯随机抽样）
   *  返回 0 = 没有空闲槽位；1 = 已发射但能量不足以到达阳极；2 = 已发射且能到达阳极 */
  _emitOne(s, th, d, U) {
    let slot = -1;
    for (let i = 0; i < MAXN; i++) {
      if (s[HDR + i * STRIDE + 7] < 0.5) {
        slot = i;
        break;
      }
    }
    if (slot < 0) return 0;
    const o = HDR + slot * STRIDE;
    s[I_SEQ2] = (s[I_SEQ2] + 0.7548776662) % 1;
    const isPhoto = s[I_SEQ2] < th.pPhoto;
    s[I_SEQ] = (s[I_SEQ] + 0.6180339887) % 1;
    const Ex = isPhoto ? P.sampleCdf(this._cdfPhoto, s[I_SEQ]) : -th.kT * Math.log(1 - s[I_SEQ] * 0.999999);
    const v = P.speedOf(Ex);
    const r = EMIT_R * Math.sqrt(P.rnd(s, I_SEED));
    const phi = 2 * Math.PI * P.rnd(s, I_SEED);
    const tanMax = Math.min(0.25, 0.65 / d);
    const tanT = tanMax * Math.sqrt(P.rnd(s, I_SEED));
    const ang = 2 * Math.PI * P.rnd(s, I_SEED);
    let vperp = v * tanT;
    if (isPhoto) {
      const left = th.Emax - Ex;
      vperp = left > 0 ? Math.min(vperp, P.speedOf(left)) : 0;
    }
    s[o] = 0;
    s[o + 1] = r * Math.cos(phi);
    s[o + 2] = r * Math.sin(phi);
    s[o + 3] = v;
    s[o + 4] = vperp * Math.cos(ang);
    s[o + 5] = vperp * Math.sin(ang);
    s[o + 6] = isPhoto ? 0 : 1;
    s[o + 7] = 1;
    s[I_EMIT] += 1;
    for (let t = 0; t < TRACKS; t++) {
      const tr = this._tracks[t];
      if (!tr.busy) {
        tr.slot = slot;
        tr.busy = true;
        tr.linger = 0;
        tr.trail.reset();
        this._slotTrack[slot] = t;
        break;
      }
    }
    return Ex >= QE * U ? 2 : 1;
  }

  _step(h) {
    const q = this.params;
    this._ensureTheory();
    const th = this._th;
    const s = this.state;
    const d = q.gap * 0.01;
    const a = -(QE * q.U) / (ME * d);
    const dtPhys = h * q.rate * 1e-9;

    // 示意粒子发射率：受光电流与画面容量双重限制
    const eRef = Math.max(0.5 * th.Emax, 0.1 * QE, 3 * th.kT);
    const tTransit = (2.2 * d) / P.speedOf(eRef) / (q.rate * 1e-9);
    const rateVis = Math.max(0, Math.min(R_MAX, th.Itotal / Q_M0, (0.6 * MAXN) / tTransit));
    this._rateVis = rateVis;
    this._ip = rateVis > 0 ? th.Itotal / rateVis : 0;

    // 推进在飞行的电子
    let coll = 0;
    let ret = 0;
    let alive = 0;
    for (let i = 0; i < MAXN; i++) {
      const o = HDR + i * STRIDE;
      if (s[o + 7] < 0.5) continue;
      const r = P.stepElectron(s, o, dtPhys, a, d);
      if (r === 1) {
        s[o + 7] = 0;
        coll++;
      } else if (r === 2) {
        s[o + 7] = 0;
        ret++;
      } else alive++;
    }
    // 发射
    s[I_ACC] += rateVis * h;
    let emit = 0;
    while (s[I_ACC] >= 1) {
      s[I_ACC] -= 1;
      emit++;
    }
    // 电流计：按发射时刻判定——能量足够到达阳极（E_x ≥ eU）的光电子计入电流。
    // 稳态下它等于阳极收集到的电子流；光电子能量分布很宽、慢电子要飞很久才到，
    // 若直接数"到达数"，读数会对电压变化严重滞后，无法用来测伏安曲线。
    let reach = 0;
    for (let k = 0; k < emit; k++) {
      const r = this._emitOne(s, th, d, q.U);
      if (r > 0) alive++;
      if (r === 2) reach++;
    }
    // 电流表（漏积分）
    s[I_RATE] += (reach / h - s[I_RATE]) * Math.min(1, h / TAU);
    s[I_COLL] += coll;
    s[I_RET] += ret;
    s[I_ALIVE] = alive;
    if (reach > 0) {
      // 光电子被阳极收集：电流计"嗒"声（光强越大越密）
      this.ctx.audio?.click?.({ gain: 0.15, freq: 3400 + Math.random() * 500, key: 'photoelectric', gap: 55 });
    }
    if (!this._sawCurrent && th.Emax > 0.05 * QE && s[I_RATE] * this._ip > 0.3 * th.Itotal) this._sawCurrent = true;
    if (this._sweep) this._advanceSweep(h, reach);
    if (this._hRun && this._hRun.phase === 'wait') {
      this._hRun.t += h;
      if (this._hRun.t >= 1.0) this._hRunStartSweep();
    }
  }

  // —— 测量 ——
  measuredCurrent() {
    return this.state[I_RATE] * this._ip;
  }

  theoryCurrent() {
    const q = this.params;
    return P.totalCurrent(q.U, q.power * 1e-3, q.lambda * 1e-9, this._th.W, q.T);
  }

  /** 当前收集率（到达阳极的电子比例） */
  collectedFraction() {
    return this._rateVis > 0 ? Math.min(1, this.state[I_RATE] / this._rateVis) : 0;
  }

  /** 理论伏安曲线 [U0, I0, U1, I1, …]（V, μA），按参数缓存 */
  ivCurve(xlo, xhi, n) {
    const q = this.params;
    const key = `${this._thKey}|${xlo}|${xhi}|${n}`;
    if (key === this._curveKey && this._curve) return this._curve;
    const out = new Float64Array((n + 1) * 2);
    const power = q.power * 1e-3;
    const lam = q.lambda * 1e-9;
    for (let i = 0; i <= n; i++) {
      const u = xlo + ((xhi - xlo) * i) / n;
      out[i * 2] = u;
      out[i * 2 + 1] = P.totalCurrent(u, power, lam, this._th.W, q.T) * 1e6;
    }
    this._curveKey = key;
    this._curve = out;
    return out;
  }

  /** 理论光谱响应 [λ0, I0, λ1, I1, …]（nm, μA） */
  ilCurve(xlo, xhi, n) {
    const q = this.params;
    const key = `il|${this._thKey}|${xlo}|${xhi}|${n}`;
    if (key === this._ilKey && this._il) return this._il;
    const out = new Float64Array((n + 1) * 2);
    const power = q.power * 1e-3;
    const dark = this._th.Idark;
    for (let i = 0; i <= n; i++) {
      const l = xlo + ((xhi - xlo) * i) / n;
      out[i * 2] = l;
      out[i * 2 + 1] = (P.saturationCurrent(power, l * 1e-9, this._th.W, q.T) + dark) * 1e6;
    }
    this._ilKey = key;
    this._il = out;
    return out;
  }

  recordPoint() {
    const q = this.params;
    this._iv.push({ U: q.U, I: this.measuredCurrent(), Isat: this._th.Itotal, P: q.power, lambda: q.lambda, mat: q.material });
    if (this._iv.length > 400) this._iv.shift();
    this._u0Fit = P.fitFowlerCurrent(this._iv, q.T);
    this.ctx.ui.toast(`已记录：U = ${q.U.toFixed(2)} V，I = ${fmtCurrent(this.measuredCurrent()).value} ${fmtCurrent(this.measuredCurrent()).unit}`, 'info', 2400);
  }

  clearData() {
    this._iv = [];
    this._u0Fit = null;
    this._hData = [];
    this._hFit = null;
    this._sweep = null;
    this._hRun = null;
    this.ctx.ui.toast('已清除测量数据', 'info', 2000);
  }

  startSweep() {
    this._ensureTheory();
    const U0 = Math.max(0.05, this._th.U0);
    const hi = Math.min(5, U0 * 1.12 + 0.1);
    const us = [];
    const n = 12;
    for (let i = 0; i < n; i++) us.push(hi * (1 - i / (n - 1)));
    us.push(-0.4);
    this._hRun = null;
    this._sweep = { us, i: 0, t: 0, phase: 'settle', settle: 0.15, hold: 1.0, acc: 0, mode: 'iv', restoreU: this.params.U };
    this.setParam('U', us[0]);
    this.ctx.ui.toast('开始自动扫描 I–U 曲线…', 'info', 2600);
  }

  startH() {
    this._ensureTheory();
    const lam0 = this._th.lam0 * 1e9;
    const lambdas = [0.88, 0.8, 0.72, 0.64].map((k) => Math.max(200, Math.round(lam0 * k)));
    this._hData = [];
    this._hFit = null;
    this._hRun = { lambdas, i: 0, lam0: this.params.lambda, U0: this.params.U, t: 0, phase: 'wait' };
    this._sweep = null;
    this.ctx.ui.toast('开始测量普朗克常量：将在 4 个波长下扫描遏止电压…', 'info', 3200);
    this._hRunNext();
  }

  _hRunNext() {
    const hr = this._hRun;
    if (!hr) return;
    if (hr.i >= hr.lambdas.length) {
      this._hFit = P.fitPlanck(this._hData);
      this.setParam('lambda', hr.lam0);
      this.setParam('U', hr.U0);
      this._hRun = null;
      if (this._hFit) this.ctx.ui.toast(`测量完成：h = ${sci(this._hFit.h, 3)} J·s（理论 ${sci(H_PLANCK, 3)}）`, 'good', 5200);
      return;
    }
    this.setParam('lambda', hr.lambdas[hr.i]);
    hr.phase = 'wait';
    hr.t = 0;
  }

  _hRunStartSweep() {
    const hr = this._hRun;
    if (!hr) return;
    this._ensureTheory();
    const U0 = Math.max(0.05, this._th.U0);
    const hi = Math.min(5, U0 * 1.12 + 0.08);
    const us = [];
    const n = 11;
    for (let i = 0; i < n; i++) us.push(hi * (1 - i / (n - 1)));
    this._sweep = { us, i: 0, t: 0, phase: 'settle', settle: 0.15, hold: 0.8, acc: 0, mode: 'h', restoreU: null };
    this.setParam('U', us[0]);
    hr.phase = 'sweep';
  }

  _advanceSweep(h, reach) {
    const sw = this._sweep;
    if (!sw) return;
    if (sw.phase === 'settle') {
      sw.t += h;
      if (sw.t >= sw.settle) {
        sw.phase = 'hold';
        sw.t = 0;
        sw.acc = 0;
      }
      return;
    }
    sw.t += h;
    sw.acc += reach;
    if (sw.t < sw.hold) return;
    // 记录本点：保持窗口内"能到达阳极"的粒子数 / 窗口时长 × 每个粒子代表的电流
    const I = (sw.acc / sw.t) * this._ip;
    const q = this.params;
    this._iv.push({ U: q.U, I, Isat: this._th.Itotal, P: q.power, lambda: q.lambda, mat: q.material });
    if (this._iv.length > 400) this._iv.shift();
    sw.i++;
    if (sw.i < sw.us.length) {
      this.setParam('U', sw.us[sw.i]);
      sw.phase = 'settle';
      sw.t = 0;
      return;
    }
    this._sweep = null;
    const fit = P.fitFowlerCurrent(this._iv.filter((p) => Math.abs(p.lambda - q.lambda) < 0.5 && p.mat === q.material), q.T);
    this._u0Fit = fit;
    if (sw.mode === 'h' && this._hRun) {
      if (fit) {
        this._hData.push({ nu: P.C_LIGHT / (q.lambda * 1e-9), Emax: QE * fit.U0, lambda: q.lambda, U0: fit.U0 });
        this._hFit = this._hData.length >= 3 ? P.fitPlanck(this._hData) : null;
      }
      this._hRun.i++;
      this._hRunNext();
    } else {
      if (sw.restoreU != null) this.setParam('U', sw.restoreU);
      if (fit) this.ctx.ui.toast(`扫描完成：实测遏止电压 U₀ = ${fit.U0.toFixed(3)} V（理论 ${this._th.U0.toFixed(3)} V）`, 'good', 4600);
      else this.ctx.ui.toast('扫描完成，但数据点不足，无法拟合遏止电压', 'warn', 4000);
    }
  }

  // ------------------------------------------------------------------ 画面同步
  sync(alpha, realDt = 1 / 60) {
    const s = this.state;
    const p = this.prev;
    const q = this.params;
    this._ensureTheory();
    const th = this._th;
    const d = q.gap * 0.01;

    // 阳极位置
    this.anode.position.x = CATHODE_X - d;

    // 光束颜色
    const beamKey = `${q.lambda}|${q.power}`;
    if (beamKey !== this._beamKey) {
      this._beamKey = beamKey;
      wavelengthColor(q.lambda, this._beamColor);
    }
    const vis = q.lambda >= 380 && q.lambda <= 780;
    const k = (vis ? 1 : 0.55) * (0.55 + 0.45 * (q.power / 5));
    this.beamMat.color.copy(this._beamColor).multiplyScalar(1.1 * k);
    this.beamCoreMat.color.copy(this._beamColor).multiplyScalar(1.5 * k);
    this.apertureMat.color.copy(this._beamColor).multiplyScalar(2.2);
    this.spotMat.emissive.copy(this._beamColor);
    this.spotMat.emissiveIntensity = (vis ? 0.75 : 0.4) * (0.3 + 0.7 * (q.power / 5));
    this.heaterMat.color.set(0xff6a2a).multiplyScalar(0.12 + 2.4 * Math.max(0, (q.T - 340) / 460));

    // 光子
    const nPh = Math.max(3, Math.min(PHOTON_MAX, Math.round(q.power * 16)));
    const Lb = CATHODE_X - 0.002 - APERTURE_X;
    _c.copy(this._beamColor).multiplyScalar(vis ? 2.2 : 1.2);
    for (let i = 0; i < nPh; i++) {
      const u = (this.time * (PHOTON_V / Lb) + this._phPhase[i]) % 1;
      _m4.makeTranslation(APERTURE_X + u * Lb, TUBE_Y + this._phR[i] * Math.cos(this._phA[i]), this._phR[i] * Math.sin(this._phA[i]));
      this.photons.setMatrixAt(i, _m4);
    }
    this.photons.count = nPh;
    this.photons.instanceMatrix.needsUpdate = true;
    this.photons.material.color.copy(_c);

    // 光电子
    const eRef = Math.max(1e-3, th.Emax);
    let k2 = 0;
    for (let i = 0; i < MAXN; i++) {
      const o = HDR + i * STRIDE;
      const ti = this._slotTrack[i];
      if (s[o + 7] < 0.5) {
        if (ti >= 0) {
          const tr = this._tracks[ti];
          tr.slot = -1;
          tr.linger = 0.7;
          this._slotTrack[i] = -1;
        }
        continue;
      }
      const sv = p[o] + (s[o] - p[o]) * alpha;
      const y = p[o + 1] + (s[o + 1] - p[o + 1]) * alpha;
      const z = p[o + 2] + (s[o + 2] - p[o + 2]) * alpha;
      const x = CATHODE_X - sv;
      _m4.makeTranslation(x, TUBE_Y + y, z);
      this.electrons.setMatrixAt(k2, _m4);
      if (s[o + 6] < 0.5) {
        const ek = 0.5 * ME * s[o + 3] * s[o + 3];
        const t = Math.min(1, ek / eRef);
        _c.copy(COL_PHOTO).lerp(COL_WHITE, 0.1 + 0.6 * t).multiplyScalar(1.3 + 1.5 * t);
      } else _c.copy(COL_DARK).multiplyScalar(1.9);
      this.electrons.setColorAt(k2, _c);
      k2++;
      if (ti >= 0) this._tracks[ti].trail._push(x, TUBE_Y + y, z);
    }
    this.electrons.count = k2;
    this.electrons.instanceMatrix.needsUpdate = true;
    if (this.electrons.instanceColor) this.electrons.instanceColor.needsUpdate = true;
    for (const tr of this._tracks) {
      if (tr.slot >= 0) tr.trail.update();
      else if (tr.linger > 0) {
        tr.linger -= realDt;
        if (tr.linger <= 0) {
          tr.trail.reset();
          tr.busy = false;
        }
      }
    }

    // 电场矢量（阳极接负时电场由阴极指向阳极）
    const U = q.U;
    const len = d * (0.22 + 0.42 * Math.min(1, Math.abs(U) / 0.8));
    for (let i = 0; i < this._arrows.length; i++) {
      const a = this._arrows[i];
      if (!this.show.vectors || Math.abs(U) < 0.02) {
        a.group.visible = false;
        continue;
      }
      const z = (i - 1) * 0.015;
      if (U > 0) a.set(_v.set(CATHODE_X - 0.003, TUBE_Y + 0.019, z), _w.set(-len, 0, 0));
      else a.set(_v.set(CATHODE_X - d + 0.003, TUBE_Y + 0.019, z), _w.set(len, 0, 0));
      a.setColor(U > 0 ? 0xffb454 : 0x6fe6ff, 1.7);
    }

    // 仪器
    const frac = Math.max(0, Math.min(1, this.measuredCurrent() / this._range));
    this.needle.rotation.z = ((60 - 120 * frac) * Math.PI) / 180;
    this.knob.rotation.z = -((-150 + 300 * ((U + 3) / 8)) * Math.PI) / 180;
    this.dial.rotation.x = ((q.lambda - 200) / 600) * Math.PI * 1.6;
  }

  onShowChange(key, v) {
    if (key === 'vectors') for (const a of this._arrows) a.setVisible(v);
    else if (key === 'trails') for (const t of this._tracks) t.trail.setVisible(v);
    else if (key === 'labels') for (const l of this._labels) l.setVisible(v);
  }

  // ------------------------------------------------------------------ 读数
  readouts() {
    const q = this.params;
    const th = this._th;
    const cm = fmtCurrent(this.measuredCurrent());
    const ct = fmtCurrent(this.theoryCurrent());
    const cs = fmtCurrent(th.Itotal);
    const cd = fmtCurrent(th.Idark);
    const list = [
      { label: '入射光子能量 hν', value: (th.hnu / QE).toFixed(3), unit: 'eV' },
      { label: '逸出功 W', value: (th.W / QE).toFixed(2), unit: 'eV' },
      { label: '最大初动能 E_k,max', value: (th.Emax / QE).toFixed(3), unit: 'eV', tone: th.Emax > 0 ? 'good' : 'warn' },
      { label: '遏止电压 U₀（理论）', value: th.U0.toFixed(3), unit: 'V', tone: 'a' },
      { label: '实测电流 I', value: cm.value, unit: cm.unit, tone: 'a' },
      { label: '理论电流 I', value: ct.value, unit: ct.unit },
      { label: '饱和电流 I_sat', value: cs.value, unit: cs.unit },
      { label: '暗电流（热发射）', value: cd.value, unit: cd.unit, tone: 'b' },
      { label: '阈值波长 λ₀', value: (th.lam0 * 1e9).toFixed(1), unit: 'nm' },
      { label: '光子通量 Φ', value: sci(th.flux, 2), unit: 's⁻¹' },
      { label: '量子效率 η', value: sci(th.eta, 2), unit: '' },
      { label: '收集率（到达阳极）', value: (this.collectedFraction() * 100).toFixed(1), unit: '%', tone: 'b' },
      { label: '极板间距 d', value: q.gap.toFixed(1), unit: 'cm' },
      { label: '电场强度 E = U/d', value: (q.U / (q.gap * 0.01)).toFixed(1), unit: 'V/m' },
    ];
    if (this._u0Fit) list.push({ label: '实测遏止电压（Fowler 拟合）', value: this._u0Fit.U0.toFixed(3), unit: 'V', tone: 'good' });
    if (this._hFit) list.push({ label: '实测普朗克常量 h', value: sci(this._hFit.h, 3), unit: 'J·s', tone: 'good' });
    return list;
  }

  series() {
    const q = this.params;
    const th = this._th;
    return {
      U_V: q.U,
      lambda_nm: q.lambda,
      power_mW: q.power,
      T_K: q.T,
      gap_cm: q.gap,
      I_meas_A: this.measuredCurrent(),
      I_theory_A: this.theoryCurrent(),
      I_sat_A: th.Itotal,
      Emax_eV: th.Emax / QE,
      U0_V: th.U0,
      alive: this.state[I_ALIVE],
    };
  }
}

export function create(ctx) {
  return new PhotoelectricExperiment(ctx);
}
