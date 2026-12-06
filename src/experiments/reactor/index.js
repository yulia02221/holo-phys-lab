// ============================================================================
// 实验 · 核裂变反应堆
// 传统教具难以展示：链式反应的微观图像、控制棒与临界、缓发中子使反应堆"变慢"
//   · 物理内核：src/experiments/reactor/physics.js（纯 JS）
//   · 画面：剖开的压力容器 + 燃料组件栅格 + 慢化剂 + 可拖拽控制棒 + 反射层 + 控制台 + 中子探测器
//   · 链式反应实时可见：实例化发光小球（快中子偏白、热中子偏青）在堆芯中飞行，裂变处闪光
// ============================================================================
import * as THREE from 'three';
import { Experiment, sci, sciHtml } from '../../core/experiment.js';
import { LinePlot, CustomPlot, PALETTE, niceTicks } from '../../core/plotting.js';
import { VectorArrow, Trail } from '../../core/interact.js';
import { drawnTexture } from '../../core/textures.js';
import { LAB } from '../../core/environment.js';
import { tubeCable } from '../../core/props.js';
import * as P from './physics.js';

export const meta = {
  id: 'reactor',
  name: '核裂变反应堆',
  en: 'NUCLEAR FISSION REACTOR',
  tagline: '链式反应、临界与缓发中子',
};

// —— 状态量布局（Float64Array）——
const MAXN = 400; // 示意中子数上限
const STRIDE = P.STRIDE; // 每个中子 9 个量
const N_FLASH = 48; // 裂变闪光池
const N_HIST = 24; // 裂变中子能谱分箱数
const HDR = 24;
const E_BASE = HDR; // 中子块
const FLASH_BASE = E_BASE + MAXN * STRIDE; // 闪光块（x, y, z, life）
const HIST_BASE = FLASH_BASE + N_FLASH * 4; // 能谱直方图
const N_STATE = HIST_BASE + N_HIST;

const I_N = 0; // 归一化中子数 n（额定功率 = 1）
const I_C = 1; // 先驱核浓度 C_1 … C_6（占 1..6）
const I_DT = 7; // 燃料温升 ΔT (K)
const I_TF = 8; // 燃料温度 (K)
const I_KEFF = 9; // k_eff（含温度反馈）
const I_RHO = 10; // 反应性 ρ
const I_KGEOM = 11; // 冷态 k_geom（无反馈）
const I_SEED = 12; // 随机数状态（xorshift32）
const I_FISS = 13; // 累计裂变事件数
const I_ABS = 14; // 累计辐射俘获数
const I_LEAK = 15; // 累计泄漏数
const I_ROD = 16; // 累计控制棒吸收数
const I_ALIVE = 17; // 在飞中子数
const I_FISSRATE = 18; // 裂变事件率（个/秒，漏积分）
const I_TERMRATE = 19; // 终止率（个/秒，漏积分）
const I_KMC = 20; // 蒙特卡罗 k_eff 估计
const I_AVGE = 21; // 在飞中子平均能量（eV，漏积分）
const I_SRC = 22; // 累计源中子数
const I_FLASH = 23; // 闪光池游标

// —— 场景尺寸（米；root 局部坐标，y = 0 为台面）——
const BASE_T = 0.018; // 底板厚
const RX = -0.27; // 反应堆轴线
const RZ = -0.03;
const CORE_Y0 = 0.14; // 堆芯底面
const VESSEL_R = 0.27; // 压力容器外半径
const VESSEL_Y0 = 0.05;
const VESSEL_H = 0.62;
const OPENING = 2.5; // 容器剖口张角 (rad)，朝向相机
const OPEN_DIR = 0.2; // 剖口中心方向（自 +z 起算）
const TH0 = OPEN_DIR + OPENING / 2; // 剖开壳体的起始方位角
const THL = Math.PI * 2 - OPENING; // 剖开壳体保留的方位角范围
const CON_X = 0.43; // 控制台
const CON_Z = 0.02;
const DET_X = 0.1; // 中子探测器
const DET_Z = 0.27;
const N_REF = 120; // 额定功率下可见中子数
const TAU_FLASH = 0.22; // 裂变闪光寿命 (s)
const TAU_RATE = 3.0; // 蒙特卡罗统计的漏积分时间常数 (s)
const TAU_AVGE = 0.6; // 平均能量的漏积分时间常数 (s)
const SRC_K = 1e-7; // 中子源项系数（相对额定中子数 / 秒）
const SRC_VIS = 5; // 源强为 1 时维持的可见中子数
const TRACKS = 6; // 轨迹跟踪数
const PINS_MAX = 460; // 燃料棒实例上限
const PIN_PITCH = 0.0215; // 燃料棒栅距
const ROD_R = 0.0062; // 控制棒半径
const ROD_POS = [
  [0, 0],
  [0.52, 0],
  [-0.52, 0],
  [0, 0.52],
  [0, -0.52],
]; // 控制棒位置（相对堆芯半径）

const _m4 = new THREE.Matrix4();
const _c = new THREE.Color();
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const COL_FAST = new THREE.Color(0xf2fbff);
const COL_TH = new THREE.Color(0x4fd8ff);
const COL_FLASH = new THREE.Color(0xfff0c8);

/** 自发光小屏：按 key 变化动态重绘 */
function makeScreen(w, h, width, height, gain = 1.2) {
  const tex = drawnTexture(
    (g, cw, ch) => {
      g.fillStyle = '#02060a';
      g.fillRect(0, 0, cw, ch);
    },
    { w, h }
  );
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(gain, gain, gain) }));
  mesh.material.userData.shared = false;
  return { mesh, tex, g: tex.image.getContext('2d'), w, h, key: '' };
}

function paint(scr, key, fn) {
  if (scr.key === key) return;
  scr.key = key;
  fn(scr.g, scr.w, scr.h);
  scr.tex.needsUpdate = true;
}

/** 控制台主屏：k_eff / 反应性 / 功率 / 中子计数 */
function drawConsole(g, w, h, o) {
  g.fillStyle = '#02060a';
  g.fillRect(0, 0, w, h);
  g.strokeStyle = 'rgba(111,230,255,0.28)';
  g.lineWidth = 2;
  g.strokeRect(3, 3, w - 6, h - 6);
  g.textBaseline = 'alphabetic';
  g.textAlign = 'left';
  const cell = (x, y, cw, ch, title, big, small, color) => {
    g.strokeStyle = 'rgba(111,230,255,0.2)';
    g.lineWidth = 1;
    g.strokeRect(x + 0.5, y + 0.5, cw - 1, ch - 1);
    g.fillStyle = 'rgba(190,225,245,0.7)';
    g.font = '600 15px Bahnschrift, "Microsoft YaHei UI", sans-serif';
    g.fillText(title, x + 7, y + 17);
    g.fillStyle = color;
    g.font = '600 30px Bahnschrift, Consolas, monospace';
    g.fillText(big, x + 7, y + ch - 18);
    g.fillStyle = 'rgba(190,225,245,0.45)';
    g.font = '600 13px Bahnschrift, Consolas, sans-serif';
    g.fillText(small, x + 7, y + ch - 4);
  };
  const cw = w / 2;
  const ch = h / 2;
  cell(4, 4, cw - 4, ch - 4, '有效增殖系数 k_eff', o.k, o.kNote, o.kColor);
  cell(cw, 4, cw - 4, ch - 4, '反应性 ρ', o.rho, 'pcm', o.rhoColor);
  cell(4, ch, cw - 4, ch - 4, '热功率 P', o.power, o.powerNote, '#ffb454');
  cell(cw, ch, cw - 4, ch - 4, '中子计数率', o.count, o.countNote, '#6fe6ff');
}

function fmtPower(p) {
  if (!(p > 0)) return '0';
  if (p >= 100) return p.toFixed(0);
  if (p >= 10) return p.toFixed(1);
  if (p >= 0.1) return p.toFixed(2);
  return sci(p, 2);
}

export class ReactorExperiment extends Experiment {
  constructor(ctx) {
    super(ctx);
    Object.assign(this, meta);
    this.physicsDt = 1 / 240;
    this.historyInterval = 0.2;
    this.sampleInterval = 1 / 60;
    this.camera = { position: [0.28, 1.76, 2.02], target: [0.02, 1.2, 0] };
    this.activePreset = 'critical';
    this._env = null;
    this._envKey = '';
    this._coreKey = '';
    this._labels = [];
    this._tracks = [];
    this._slotTrack = new Int8Array(MAXN).fill(-1);
    this._arrows = [];
    this._dragPlane = new THREE.Plane();
    this._wasPaused = false;
    this._slotCur = 0;
    this._initN = 1;
    this._critT = 0;
    this._rodSamples = [];
    this._lastRod = -1;
    this._resp = { on: null, off: null };
    this._respRun = null;
    this._autoRun = null;
    this._superRef = null;
    this._t0Power = 1;
    this._scrAcc = 0;
    this._heatRef = null;
    this.tips = [
      '拖动堆芯上方的控制棒：插入越深，k_eff 越小，中子数随之下降——反应堆就是这样"刹车"的。',
      '把控制棒全部拔出：k_eff > 1，中子数按指数增长；温度反馈会把功率拉回稳定值。',
      '点击"自动寻找临界棒位"：把 k_eff 调到 1，反应堆在额定功率附近稳定运行。',
      '关掉"缓发中子"开关再改变棒位：响应快了两个数量级——缓发中子正是反应堆可控的原因。',
      '把慢化剂换成石墨、富集度降到 0.7%（天然铀）：轻水不能临界，石墨却可以。',
      '把燃料温度调高：多普勒效应使 k_eff 下降，这是反应堆的"负反馈"安全机制。',
      '中子探测器与控制台之间的线缆把计数率送到屏幕上；右侧图像里青线是快中子，白点是裂变闪光。',
    ];
  }

  // ------------------------------------------------------------------ 参数
  defineParams() {
    return [
      { key: 'rod', label: '控制棒插入深度', unit: '%', min: 0, max: 100, step: 0.1, value: 26, group: '控制棒 · ROD', hint: '也可直接拖拽堆芯上方的控制棒（1% ≈ 540 pcm）' },
      { key: 'enrichment', label: '燃料富集度（²³⁵U）', unit: '%', min: 0.7, max: 5, step: 0.1, value: 3, group: '堆芯 · CORE', hint: '天然铀 0.7%，核电站燃料 3%~5%' },
      { key: 'moderator', label: '慢化剂', type: 'select', value: 'water', options: P.MODERATORS ? Object.values(P.MODERATORS).map((m) => ({ value: m.id, label: m.label })) : [], group: '堆芯 · CORE', hint: '把快中子减速成热中子' },
      { key: 'size', label: '堆芯尺寸', type: 'select', value: 1, options: P.CORE_SIZES.map((c) => ({ value: c.id, label: c.label })), group: '堆芯 · CORE', hint: '堆芯越大，中子泄漏越少' },
      { key: 'refl', label: '反射层', type: 'select', value: 1, options: P.REFLECTORS.map((r) => ({ value: r.id, label: r.label })), group: '堆芯 · CORE', hint: '把泄漏的中子反射回堆芯' },
      { key: 'Tfuel', label: '燃料基准温度 T₀', unit: 'K', min: 300, max: 1200, step: 10, value: 600, group: '堆芯 · CORE', hint: '多普勒反馈：温度越高 k_eff 越小' },
      { key: 'source', label: '中子源强度', unit: '×10⁸ n/s', min: 0, max: 2, step: 0.1, value: 1, group: '中子源 · SOURCE', hint: '停堆时维持少量中子，用于启动与监测' },
      { key: 'delayed', label: '缓发中子', type: 'toggle', value: true, group: '点堆动力学 · KINETICS', hint: '关闭后只剩瞬发中子，响应快两个数量级' },
      { key: 'auto', label: '自动功率控制', type: 'toggle', value: false, group: '点堆动力学 · KINETICS', hint: '按功率设定值自动移动控制棒' },
      { key: 'pset', label: '功率设定值 P_set', unit: 'MW', min: 0.1, max: 2, step: 0.01, value: 1, group: '点堆动力学 · KINETICS', hint: '也可拖拽控制台旋钮' },
      { key: 'rate', label: '时间流速', unit: '×', min: 0.2, max: 4, step: 0.05, value: 1, group: '显示 · VIEW', hint: '每仿真秒推进的物理时间' },
    ];
  }

  _set(o) {
    for (const [k, v] of Object.entries(o)) this.params[k] = v;
  }

  /** 当前参数下的临界棒位（热态：燃料温度含额定功率温升） */
  _criticalRodPct(n = 1) {
    const q = this.params;
    const T = q.Tfuel + P.GAMMA_HEAT * P.TAU_HEAT * n;
    const r = P.criticalRod({ enrichment: q.enrichment / 100, moderator: q.moderator, size: q.size, refl: q.refl }, T);
    return r == null ? null : Math.round(r * 1000) / 10;
  }

  definePresets() {
    return [
      {
        id: 'critical',
        name: '临界运行',
        desc: '3% 富集、轻水慢化、中堆芯：控制棒停在临界位置，k_eff = 1，反应堆在额定功率 1 MW 稳定运行。',
        apply: (e) => {
          e._initN = 1;
          e._set({ rod: 26, enrichment: 3, moderator: 'water', size: 1, refl: 1, Tfuel: 600, source: 1, delayed: true, auto: false, pset: 1, rate: 1 });
          const r = e._criticalRodPct(1);
          if (r != null) e.params.rod = r;
        },
      },
      {
        id: 'shutdown',
        name: '停堆（控制棒全插入）',
        desc: '控制棒 100% 插入：k_eff ≈ 0.75，链式反应迅速衰减，只剩中子源维持的少量中子。',
        apply: (e) => {
          e._initN = 1;
          e._set({ rod: 100, enrichment: 3, moderator: 'water', size: 1, refl: 1, Tfuel: 600, source: 1, delayed: true, auto: false, pset: 1, rate: 1 });
        },
      },
      {
        id: 'supercritical',
        name: '超临界（控制棒全拔出）',
        desc: '控制棒全部拔出：k_eff ≈ 1.23，反应堆瞬发超临界，中子数指数增长，直到温度负反馈把功率拉回。',
        apply: (e) => {
          e._initN = 0.05;
          e._set({ rod: 0, enrichment: 3, moderator: 'water', size: 1, refl: 1, Tfuel: 600, source: 1, delayed: true, auto: false, pset: 1, rate: 1 });
        },
      },
      {
        id: 'delayed',
        name: '缓发中子效应',
        desc: '在 2% 额定功率下把控制棒拔出 0.4%（约 200 pcm）：有缓发中子时中子数要十几秒才翻倍，关掉缓发中子后几十毫秒就翻倍。',
        apply: (e) => {
          e._initN = 0.02;
          e._set({ rod: 26, enrichment: 3, moderator: 'water', size: 1, refl: 1, Tfuel: 600, source: 1, delayed: true, auto: false, pset: 0.02, rate: 1 });
          const r = e._criticalRodPct(0.02);
          if (r != null) e.params.rod = r;
        },
      },
      {
        id: 'graphite',
        name: '石墨慢化 · 天然铀',
        desc: '0.7% 天然铀 + 石墨慢化 + 大堆芯 + 厚反射层：轻水做不到的临界，石墨做到了（第一座反应堆正是这样）。',
        apply: (e) => {
          e._initN = 0.4;
          e._set({ rod: 2, enrichment: 0.7, moderator: 'graphite', size: 2, refl: 2, Tfuel: 600, source: 1, delayed: true, auto: false, pset: 0.4, rate: 1 });
          const r = e._criticalRodPct(0.4);
          if (r != null) e.params.rod = r;
        },
      },
      {
        id: 'natural',
        name: '天然铀 · 轻水（始终次临界）',
        desc: '0.7% 天然铀 + 轻水慢化：k_eff ≈ 0.65，无论怎么拔控制棒都达不到临界——所以核电站必须用浓缩燃料。',
        apply: (e) => {
          e._initN = 0.3;
          e._set({ rod: 0, enrichment: 0.7, moderator: 'water', size: 1, refl: 1, Tfuel: 600, source: 1, delayed: true, auto: false, pset: 0.3, rate: 1 });
        },
      },
    ];
  }

  // ------------------------------------------------------------------ 教学数据
  defineTasks() {
    return [
      {
        id: 'critical',
        title: '让反应堆达到临界',
        prompt: '调节控制棒（直接拖拽堆芯上方的控制棒，或用左侧滑块），使 k_eff 稳定在 1±0.02，并让功率保持在 0.6~1.4 MW，持续 3 秒。',
        hint: '控制棒插入越深 k_eff 越小。先点"自动寻找临界棒位"看参考位置，再微调：k_eff > 1 时功率会上升，< 1 时会下降。',
        explain: 'k_eff = 1 时每代中子数与上一代相等，链式反应既不增长也不衰减，反应堆处于临界状态。温度负反馈使功率稳定在某个水平——只有把棒位调到"热态临界"位置，功率才恰好等于额定值。',
        check: (e) => {
          const k = e.state[I_KEFF];
          const n = e.state[I_N];
          const ok = Math.abs(k - 1) < 0.02 && n > 0.6 && n < 1.4;
          return {
            done: e._critT >= 3,
            progress: ok ? Math.min(0.95, e._critT / 3) : Math.min(0.45, e._critT / 3),
            note: `k_eff = ${k.toFixed(4)}，P = ${fmtPower(n)} MW${ok ? '' : '（需 k_eff ≈ 1 且功率 0.6~1.4 MW）'}`,
          };
        },
      },
      {
        id: 'super',
        title: '观察超临界的指数增长',
        prompt: '把控制棒拔出到 k_eff > 1.02，让中子数增长到起始值的 10 倍以上（对数坐标下是一条直线）。',
        hint: '点预设"超临界（控制棒全拔出）"，或手动把控制棒插入深度调到 0%。注意温度反馈最终会把功率拉回。',
        explain: 'k_eff > 1 时中子数按 n(t) = n₀·e^{ωt} 指数增长，ω 由 inhour 方程给出。ρ 超过 β（650 pcm）后进入瞬发临界，周期只有几十毫秒——所以反应堆必须靠缓发中子与负反馈来控制。',
        check: (e) => {
          const ref = e._superRef;
          const n = e.state[I_N];
          if (!ref) return { done: false, progress: 0, note: '请把控制棒拔出，使 k_eff > 1.02' };
          const ratio = n / Math.max(1e-30, ref.n);
          return {
            done: ratio >= 10,
            progress: Math.min(0.95, Math.log10(Math.max(1, ratio))),
            note: `中子数已增长到起始值的 ${ratio.toFixed(1)} 倍（需 ≥ 10 倍）`,
          };
        },
      },
      {
        id: 'rodmono',
        title: '验证控制棒越深 k_eff 越小',
        prompt: '在 3 个以上不同的控制棒位置（跨度 ≥ 30%）记录 k_eff，确认插入越深 k_eff 越小。',
        hint: '把控制棒依次停在 0%、50%、100% 附近各停一下，右侧"k_eff–控制棒位置"图会自动记录数据点。',
        explain: '控制棒由硼、镉等强吸收体做成，插入堆芯后吸收热中子，使热中子利用系数 f 下降：f = Σ_a,燃料/(Σ_a,燃料 + Σ_a,慢化剂 + Σ_a,控制棒)。f 越小，k_eff 越小。',
        check: (e) => {
          const s = e._rodSamples;
          let ok = false;
          for (let i = 0; i < s.length && !ok; i++) {
            for (let j = i + 1; j < s.length && !ok; j++) {
              for (let k = j + 1; k < s.length && !ok; k++) {
                const arr = [s[i], s[j], s[k]].sort((x, y) => x.rod - y.rod);
                if (arr[2].rod - arr[0].rod >= 30 && arr[0].k > arr[1].k + 0.005 && arr[1].k > arr[2].k + 0.005) ok = true;
              }
            }
          }
          return {
            done: ok,
            progress: Math.min(0.9, s.length / 3),
            note: `已记录 ${s.length} 个棒位（需 3 个跨度 ≥ 30% 且 k_eff 依次下降）`,
          };
        },
      },
      {
        id: 'delayed',
        title: '比较缓发中子的作用',
        prompt: '在"缓发中子"开与关两种状态下各做一次控制棒阶跃，比较中子数翻倍所需的时间（关掉缓发中子后应快 3 倍以上）。',
        hint: '直接点击"自动对比缓发中子"：仪器会先降到 2% 额定功率（温度反馈很弱），再拔出 0.2% 控制棒并计时。手动操作时请在低功率下进行，否则温度负反馈会掩盖缓发中子的作用。',
        explain: '缓发中子由裂变产物（先驱核）衰变产生，占全部中子的 0.65%，但半衰期长达 0.2~55 s。正是它们把反应堆的响应时间从毫秒拉长到秒~分钟量级，使控制棒来得及调节。',
        check: (e) => {
          const r = e._resp;
          if (r.on == null || r.off == null) {
            return { done: false, progress: r.on != null || r.off != null ? 0.5 : 0, note: '需在"缓发中子"开与关两种状态下各做一次阶跃（可点"自动对比缓发中子"）' };
          }
          return { done: r.off < r.on / 3, progress: 0.9, note: `含缓发中子 ${r.on.toFixed(2)} s，关掉后 ${r.off.toFixed(3)} s` };
        },
      },
      {
        id: 'heat',
        title: '验证温度负反馈',
        prompt: '在反应堆稳定运行时把燃料基准温度 T₀ 调到 900 K 以上，观察 k_eff 与功率的下降（功率需下降 30% 以上）。',
        hint: '温度升高使 ²³⁸U 的共振吸收变强（多普勒展宽），k_eff 下降，功率随之降低。',
        explain: 'k_eff = k_geom·(1 − α·(T − T_ref))：燃料温度越高，k_eff 越小。这种负反馈是反应堆的固有安全性——功率过高会自动"刹车"。',
        check: (e) => {
          const ref = e._heatRef;
          if (!ref) return { done: false, progress: 0, note: '请把燃料基准温度调到 900 K 以上' };
          const drop = 1 - e.state[I_N] / Math.max(1e-30, ref.n);
          const hot = e.params.Tfuel >= 900;
          return {
            done: hot && drop > 0.3,
            progress: hot ? Math.min(0.95, Math.max(0, drop) / 0.3) : 0,
            note: `T₀ = ${e.params.Tfuel} K，功率较升温前下降 ${(Math.max(0, drop) * 100).toFixed(0)}%（需 ≥ 30%）`,
          };
        },
      },
    ];
  }

  defineKnowledge() {
    return [
      {
        title: '链式反应与核裂变',
        html: `热中子被 <b>²³⁵U</b> 吸收后，原子核分裂成两个中等质量的碎片，同时放出 2~3 个快中子和约 200 MeV 能量：
        <div class="formula">²³⁵U + n → 裂变产物 + ν·n（ν ≈ 2.43）+ 200 MeV</div>
        新生的快中子又能引起下一次裂变——只要平均每次裂变放出的中子里有 <b>1 个</b>能引起下一次裂变，链式反应就能持续下去。`,
      },
      {
        title: '有效增殖系数与临界',
        html: `有效增殖系数 k_eff 是"下一代中子数 / 上一代中子数"，由六因子公式给出：
        <div class="formula">k_eff = k<sub>∞</sub>·P<sub>f</sub>·P<sub>t</sub>·P<sub>ε</sub>，　k<sub>∞</sub> = η·p·f</div>
        其中 η 是每次燃料吸收放出的中子数，p 是共振逃脱概率，f 是热中子利用系数，P<sub>f</sub>、P<sub>t</sub> 是快、热中子不泄漏概率，P<sub>ε</sub> 是快裂变因子。反应性定义为
        <div class="formula">ρ = (k<sub>eff</sub> − 1)/k<sub>eff</sub></div>
        k<sub>eff</sub> = 1（ρ = 0）称为<b>临界</b>；k<sub>eff</sub> &gt; 1 超临界，k<sub>eff</sub> &lt; 1 次临界。`,
      },
      {
        title: '点堆动力学方程',
        html: `把堆芯看作一个点，中子数 n 与 6 组缓发中子先驱核浓度 C<sub>i</sub> 满足：
        <div class="formula">dn/dt = (ρ − β)/Λ·n + Σλ<sub>i</sub>·C<sub>i</sub>，　dC<sub>i</sub>/dt = β<sub>i</sub>/Λ·n − λ<sub>i</sub>·C<sub>i</sub></div>
        其中 β ≈ 0.0065 是缓发中子份额，Λ ≈ 10⁻⁴ s 是瞬发中子寿命。方程是刚性的：Λ 极小，ρ 稍大一点中子数就按 e<sup>(ρ−β)t/Λ</sup> 暴涨，因此本实验用指数积分器求解。`,
      },
      {
        title: '缓发中子与反应堆周期',
        html: `裂变产物（先驱核）衰变时放出的中子叫缓发中子，半衰期 0.2~55 s。阶跃引入反应性 ρ 后，中子数先<b>瞬发跳变</b>到 β/(β − ρ) 倍，再按稳定周期 T 变化：
        <div class="formula">ρ = Λ/T + Σ β<sub>i</sub>/(1 + λ<sub>i</sub>·T)　（inhour 方程）</div>
        ρ 远小于 β 时 T ≈ (Σβ<sub>i</sub>/λ<sub>i</sub>)/ρ ≈ 0.054 s/ρ：ρ = 100 pcm 时周期约 30 s。关掉缓发中子（β = 0）后，任何正反应性都立即导致瞬发临界——这就是缓发中子使反应堆可控的原因。`,
      },
      {
        title: '控制棒与温度负反馈',
        html: `控制棒由硼、镉等强吸收体做成，插入越深吸收的热中子越多：
        <div class="formula">f = Σ<sub>a,燃料</sub> / (Σ<sub>a,燃料</sub> + Σ<sub>a,慢化剂</sub> + Σ<sub>a,控制棒</sub>)</div>
        燃料温度升高时，²³⁸U 的共振峰展宽（多普勒效应），吸收增强，k<sub>eff</sub> 下降：
        <div class="formula">k<sub>eff</sub> = k<sub>geom</sub>·(1 − α<sub>D</sub>·(T − T<sub>ref</sub>))</div>
        这种负反馈使反应堆功率过高时自动"刹车"，是固有安全性的来源。`,
      },
      {
        title: '裂变中子能谱与慢化',
        html: `裂变中子能量服从 Maxwell 分布，最概然能量 0.65 MeV、平均 1.94 MeV：
        <div class="formula">χ(E) = 2√(E/π)/T<sup>3/2</sup>·e<sup>−E/T</sup>，　T = 1.29 MeV，⟨E⟩ = 3T/2</div>
        只有热中子（0.025 eV）才容易被 ²³⁵U 俘获，所以要用慢化剂（水、石墨）把快中子减速下来。每次弹性散射的平均对数能降为
        <div class="formula">ξ = 1 + (A − 1)²/(2A)·ln((A − 1)/(A + 1))</div>
        氢 ξ = 1（18 次碰撞即可），碳 ξ ≈ 0.158（需 115 次）——这就是轻水慢化能力强、石墨慢化慢的原因。`,
      },
      {
        title: '蒙特卡罗统计 k_eff',
        html: `本实验用蒙特卡罗方法逐代跟踪中子：快中子被慢化（途中可能被 ²³⁸U 共振俘获），热中子被燃料、慢化剂或控制棒吸收，或者泄漏出堆芯；被反射层弹回的中子重新参与链式反应。相邻两代中子数之比就是 k<sub>eff</sub>：
        <div class="formula">k<sub>eff</sub> = ν·（本代裂变数）/（本代中子数）</div>
        统计误差约 1/√N，所以需要多代累积。画面中的中子数由点堆动力学驱动（每个小球代表大量中子），蒙特卡罗只负责微观图像与独立校验。`,
      },
    ];
  }

  defineExtensions() {
    return [
      { q: '为什么反应堆一定要有缓发中子才能控制？', a: '瞬发中子的寿命只有 10⁻⁴ s，如果只有瞬发中子，k_eff 只要比 1 大一点点（ρ > 0）中子数就会在毫秒内暴涨，控制棒根本来不及动作。缓发中子（β ≈ 0.65%）把响应时间拉长到秒~分钟量级，控制棒才有时间调节。' },
      { q: '为什么控制棒用硼或镉做？', a: '硼（¹⁰B）和镉（¹¹³Cd）的热中子吸收截面极大（数千巴恩），做成棒插入堆芯后能大量吸收热中子，使热中子利用系数 f 显著下降。停堆时全部插入，保证 k_eff < 1。' },
      { q: '为什么天然铀不能直接做轻水堆燃料？', a: '天然铀的 η ≈ 1.33，而轻水中的氢会吸收热中子，使 f 偏低，k∞ = η·ε·p·f < 1，无论堆芯多大都无法临界。石墨吸收截面很小，天然铀 + 石墨 + 大堆芯 + 厚反射层才能临界——第一座反应堆（CP-1）正是这样建成的。' },
      { q: '反射层起什么作用？', a: '反射层把本来要泄漏出堆芯的中子散射回来，相当于增大了堆芯的有效尺寸，提高不泄漏概率 P_f、P_t，从而提高 k_eff。堆芯越小，反射层的作用越明显。' },
      { q: '如果反应堆突然超临界会怎样？', a: 'ρ 超过 β（650 pcm）后进入瞬发临界，中子数按 e^{(ρ−β)t/Λ} 暴涨，周期只有几十毫秒。功率上升使燃料温度升高，多普勒负反馈迅速把 k_eff 拉回 1，反应堆"自我刹车"。若负反馈不足，就会发生堆芯熔毁事故。' },
      { q: '中子探测器是怎么工作的？', a: '常用的 BF₃ 或 ³He 正比计数管：入射中子与 ¹⁰B 发生 (n,α) 反应，产生的 α 粒子电离气体，形成电脉冲。脉冲数与中子通量成正比，计数率就能反映反应堆功率。' },
      { q: '为什么堆芯里既有快中子又有热中子？', a: '裂变放出的中子是快中子（平均 1.94 MeV），而 ²³⁵U 的裂变截面在热能区最大（约 585 巴恩）。慢化剂把快中子减速到 0.025 eV，链式反应才容易持续。所以堆芯中始终是"快中子产生 → 慢化 → 热中子裂变"的循环。' },
    ];
  }

  defineGraphs() {
    const g1 = new LinePlot({
      title: '中子数随时间（对数坐标）',
      window: 40,
      logY: true,
      yLabel: 'n / n_额定',
      xLabel: 't (s)',
      series: [
        { label: '点堆动力学 n(t)', color: PALETTE.cyan, get: (e) => Math.max(1e-8, e.state[I_N]) },
        { label: '可见中子数 / 120', color: PALETTE.amber, get: (e) => Math.max(1e-8, e.state[I_ALIVE] / N_REF) },
      ],
    });
    const g2 = new CustomPlot({
      title: 'k_eff 随控制棒位置（曲线：六因子公式 · 圆点：记录值）',
      height: 190,
      xLabel: '控制棒插入深度 (%)',
      yLabel: 'k_eff',
      draw: function (g, w, h, e) {
        const q = e.params;
        const kNow = e.state[I_KEFF];
        const ylo = Math.min(0.4, kNow - 0.15);
        const yhi = Math.max(1.4, kNow + 0.12);
        const R = this._axes(g, w, h, [0, 100], [ylo, yhi], { xTicks: niceTicks(0, 100, 5), yTicks: niceTicks(ylo, yhi, 5) });
        const X = (r) => R.x0 + (R.pw * r) / 100;
        const Y = (k) => R.y0 + R.ph * (1 - (k - ylo) / (yhi - ylo));
        g.save();
        g.beginPath();
        g.rect(R.x0, R.y0, R.pw, R.ph);
        g.clip();
        // k = 1 临界线
        g.strokeStyle = 'rgba(125,255,176,0.45)';
        g.lineWidth = 1;
        g.setLineDash([4, 4]);
        g.beginPath();
        g.moveTo(R.x0, Y(1));
        g.lineTo(R.x0 + R.pw, Y(1));
        g.stroke();
        g.setLineDash([]);
        // 冷态曲线（无温度反馈）
        const base = { enrichment: q.enrichment / 100, moderator: q.moderator, size: q.size, refl: q.refl };
        g.strokeStyle = PALETTE.cyan;
        g.lineWidth = 2;
        g.shadowColor = PALETTE.cyan;
        g.shadowBlur = 6;
        g.beginPath();
        for (let i = 0; i <= 60; i++) {
          const r = i / 60;
          const k = P.latticeFactors({ ...base, rod: r }).kGeom;
          if (i === 0) g.moveTo(X(r * 100), Y(Math.min(yhi, Math.max(ylo, k))));
          else g.lineTo(X(r * 100), Y(Math.min(yhi, Math.max(ylo, k))));
        }
        g.stroke();
        g.shadowBlur = 0;
        // 记录的数据点
        g.fillStyle = PALETTE.amber;
        for (const p of e._rodSamples) {
          const y = Y(p.k);
          if (y < R.y0 || y > R.y0 + R.ph) continue;
          g.beginPath();
          g.arc(X(p.rod), y, 2.6, 0, Math.PI * 2);
          g.fill();
        }
        g.restore();
        g.save();
        g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
        g.textBaseline = 'top';
        g.textAlign = 'left';
        g.fillStyle = PALETTE.green;
        g.fillText('k = 1 临界', R.x0 + 4, Y(1) + 2);
        // 当前工作点
        const cx = X(q.rod);
        g.strokeStyle = 'rgba(242,251,255,0.35)';
        g.beginPath();
        g.moveTo(cx, R.y0);
        g.lineTo(cx, R.y0 + R.ph);
        g.stroke();
        g.fillStyle = '#fff';
        g.shadowColor = PALETTE.white;
        g.shadowBlur = 8;
        g.beginPath();
        g.arc(cx, Y(Math.min(yhi, Math.max(ylo, kNow))), 3.2, 0, Math.PI * 2);
        g.fill();
        g.restore();
      },
    });
    const g3 = new CustomPlot({
      title: '裂变中子能谱（曲线：Maxwell 分布 · 柱：蒙特卡罗统计）',
      height: 190,
      xLabel: 'E (MeV)',
      yLabel: 'χ(E)',
      draw: function (g, w, h, e) {
        const T = P.T_MAXWELL;
        const xhi = 4 * T;
        let peak = P.maxwellSpectrum(P.maxwellMode(T), T) * 1.12;
        let total = 0;
        for (let i = 0; i < N_HIST; i++) total += e.state[HIST_BASE + i];
        const dE = xhi / N_HIST;
        const R = this._axes(g, w, h, [0, xhi], [0, peak], { xTicks: niceTicks(0, xhi, 5), yTicks: niceTicks(0, peak, 3) });
        const X = (E) => R.x0 + (R.pw * E) / xhi;
        const Y = (f) => R.y0 + R.ph * (1 - f / peak);
        g.save();
        g.beginPath();
        g.rect(R.x0, R.y0, R.pw, R.ph);
        g.clip();
        // 统计直方图（归一化为概率密度）
        if (total > 0) {
          g.fillStyle = 'rgba(255,180,84,0.45)';
          for (let i = 0; i < N_HIST; i++) {
            const f = e.state[HIST_BASE + i] / (total * dE);
            const bh = (R.ph * f) / peak;
            g.fillRect(X(i * dE) + 1, R.y0 + R.ph - bh, Math.max(1, X((i + 1) * dE) - X(i * dE) - 2), bh);
          }
        }
        g.strokeStyle = PALETTE.cyan;
        g.lineWidth = 2;
        g.shadowColor = PALETTE.cyan;
        g.shadowBlur = 6;
        g.beginPath();
        for (let i = 0; i <= 120; i++) {
          const E = (xhi * i) / 120;
          const y = Y(P.maxwellSpectrum(E, T));
          if (i === 0) g.moveTo(X(E), y);
          else g.lineTo(X(E), y);
        }
        g.stroke();
        g.shadowBlur = 0;
        g.restore();
        g.save();
        g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
        g.textBaseline = 'top';
        g.textAlign = 'center';
        g.fillStyle = PALETTE.amber;
        const xm = X(P.maxwellMean(T));
        g.fillText('⟨E⟩ = 1.94 MeV', Math.min(xm, R.x0 + R.pw - 60), R.y0 + 3);
        g.fillStyle = 'rgba(190,225,245,0.6)';
        g.textAlign = 'right';
        g.fillText(`样本 ${total.toFixed(0)}`, R.x0 + R.pw - 4, R.y0 + 3);
        g.restore();
      },
    });
    const g4 = new LinePlot({
      title: '缓发中子先驱核浓度 C_i（对数坐标）',
      window: 60,
      logY: true,
      yLabel: 'C_i / n_额定',
      xLabel: 't (s)',
      series: P.DELAYED_GROUPS.map((grp, i) => ({
        label: `T½ = ${grp.half} s`,
        color: [PALETTE.cyan, PALETTE.teal, PALETTE.green, PALETTE.amber, PALETTE.magenta, PALETTE.violet][i],
        get: (e) => Math.max(1e-6, e.state[I_C + i]),
      })),
    });
    const g5 = new LinePlot({
      title: '反应性 ρ（pcm）',
      window: 40,
      yLabel: 'pcm',
      xLabel: 't (s)',
      series: [{ label: 'ρ (pcm)', color: PALETTE.green, get: (e) => e.state[I_RHO] * 1e5 }],
    });
    return [g1, g2, g3, g4, g5];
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
    const base = add(new THREE.BoxGeometry(1.56, BASE_T, 0.9), mat.blackAnodized);
    base.position.set(0.02, BASE_T / 2, 0.04);

    // —— 压力容器（剖开）——
    const vessel = new THREE.Group();
    vessel.position.set(RX, 0, RZ);
    this.root.add(vessel);
    const shellMat = mat.std({ color: 0x3a4048, metalness: 0.9, roughness: 0.55, side: THREE.DoubleSide });
    const shell = add(new THREE.CylinderGeometry(VESSEL_R, VESSEL_R, VESSEL_H, 72, 1, true, TH0, THL), shellMat, true, true, vessel);
    shell.position.y = VESSEL_Y0 + VESSEL_H / 2;
    // 剖口处的玻璃罩
    const glass = mat.glass.clone();
    glass.userData.shared = false;
    glass.opacity = 0.05;
    glass.envMapIntensity = 0.45;
    glass.side = THREE.FrontSide;
    const cover = add(new THREE.CylinderGeometry(VESSEL_R + 0.002, VESSEL_R + 0.002, VESSEL_H, 40, 1, true, OPEN_DIR - OPENING / 2, OPENING), glass, false, false, vessel);
    cover.position.y = VESSEL_Y0 + VESSEL_H / 2;
    // 上下封头与法兰
    const capGeo = new THREE.CylinderGeometry(VESSEL_R + 0.012, VESSEL_R + 0.012, 0.026, 72);
    const capB = add(capGeo, mat.darkMetal, true, true, vessel);
    capB.position.y = VESSEL_Y0;
    const capT = add(capGeo, mat.darkMetal, true, true, vessel);
    capT.position.y = VESSEL_Y0 + VESSEL_H;
    const flangeGeo = new THREE.TorusGeometry(VESSEL_R + 0.012, 0.008, 10, 72).rotateX(Math.PI / 2);
    for (const y of [VESSEL_Y0 + 0.05, VESSEL_Y0 + VESSEL_H - 0.05]) {
      const f = add(flangeGeo, mat.steel, true, true, vessel);
      f.position.y = y;
    }
    // 支座
    const ped = add(new THREE.CylinderGeometry(VESSEL_R + 0.02, VESSEL_R + 0.04, VESSEL_Y0 - BASE_T, 64), mat.darkMetal, true, true, vessel);
    ped.position.y = BASE_T + (VESSEL_Y0 - BASE_T) / 2;
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.3;
      const bolt = add(new THREE.CylinderGeometry(0.009, 0.009, 0.012, 12), mat.steel, false, false, vessel);
      bolt.position.set(Math.cos(a) * (VESSEL_R + 0.004), VESSEL_Y0 + 0.019, Math.sin(a) * (VESSEL_R + 0.004));
    }

    // —— 堆芯：燃料组件栅格（实例化燃料棒）——
    const pinMat = mat.std({ color: 0x4a5058, metalness: 0.95, roughness: 0.52 });
    this.pins = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.0046, 0.0046, 1, 8), pinMat, PINS_MAX);
    this.pins.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.pins.castShadow = true;
    this.pins.receiveShadow = true;
    this.pins.count = 0;
    this.pins.frustumCulled = false;
    vessel.add(this.pins);
    // 慢化剂（半透明体）
    this.modMat = new THREE.MeshBasicMaterial({ color: 0x2a86c8, transparent: true, opacity: 0.07, depthWrite: false, side: THREE.FrontSide });
    this.modMat.userData.shared = false;
    this.modMesh = add(new THREE.CylinderGeometry(1, 1, 1, 48, 1, false), this.modMat, false, false, vessel);
    this.modMesh.renderOrder = 3;
    // 反射层（剖开的厚壁圆筒）
    this.reflMat = mat.std({ color: 0x2b2f36, metalness: 0.1, roughness: 0.82, side: THREE.DoubleSide });
    this.reflMesh = add(new THREE.BufferGeometry(), this.reflMat, true, true, vessel);
    this.reflMesh.visible = false;
    // 堆芯上下栅板
    this.gridTop = add(new THREE.CylinderGeometry(1, 1, 0.008, 48), mat.darkMetal, true, true, vessel);
    this.gridBot = add(new THREE.CylinderGeometry(1, 1, 0.008, 48), mat.darkMetal, true, true, vessel);

    // —— 控制棒（可拖拽）——
    this.rods = new THREE.Group();
    vessel.add(this.rods);
    this.rodMat = mat.std({ color: 0x15181c, metalness: 0.6, roughness: 0.45 });
    const rodGeo = new THREE.CylinderGeometry(ROD_R, ROD_R, 1, 16).translate(0, 0.5, 0);
    this.rodMeshes = ROD_POS.map(([fx, fz]) => {
      const m = add(rodGeo, this.rodMat, true, true, this.rods);
      m.userData.fx = fx;
      m.userData.fz = fz;
      return m;
    });
    // 驱动机构（固定在容器顶盖上）
    const driveY = VESSEL_Y0 + VESSEL_H + 0.013;
    const drivePlate = add(new THREE.CylinderGeometry(0.1, 0.11, 0.02, 40), mat.darkMetal, true, true, vessel);
    drivePlate.position.y = driveY + 0.01;
    this.driveY = VESSEL_Y0 + VESSEL_H - 0.03;
    for (const [fx, fz] of ROD_POS) {
      const motor = add(new THREE.CylinderGeometry(0.016, 0.016, 0.06, 20), mat.steel, true, true, vessel);
      motor.position.set(fx * 0.08, driveY + 0.05, fz * 0.08);
      const cap = add(new THREE.CylinderGeometry(0.019, 0.019, 0.008, 20), mat.brass, true, true, vessel);
      cap.position.set(fx * 0.08, driveY + 0.084, fz * 0.08);
    }
    // 拖拽代理（覆盖控制棒驱动机构与堆芯上部）
    const proxy = add(new THREE.BoxGeometry(0.22, 0.34, 0.22), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }), false, false, vessel);
    proxy.position.y = 0.6;

    // —— 冷却管道 ——
    const pipeR = 0.015;
    const mkPipe = (pts) => {
      const m = tubeCable(pts, pipeR, mat.copper, { segments: 48, radial: 12 });
      this.root.add(m);
      return m;
    };
    mkPipe([
      [RX - 0.17, 0.24, RZ - 0.19],
      [RX - 0.25, 0.24, RZ - 0.27],
      [RX - 0.3, 0.16, RZ - 0.31],
      [RX - 0.31, 0.05, RZ - 0.31],
      [RX - 0.44, 0.03, RZ - 0.31],
    ]);
    mkPipe([
      [RX - 0.17, 0.52, RZ - 0.19],
      [RX - 0.25, 0.52, RZ - 0.27],
      [RX - 0.32, 0.44, RZ - 0.33],
      [RX - 0.33, 0.05, RZ - 0.33],
      [RX - 0.5, 0.03, RZ - 0.33],
    ]);

    // —— 控制台 ——
    const con = new THREE.Group();
    con.position.set(CON_X, BASE_T, CON_Z);
    this.root.add(con);
    add(new THREE.BoxGeometry(0.32, 0.2, 0.22), mat.plasticBlack, true, true, con).position.y = 0.1;
    add(new THREE.BoxGeometry(0.33, 0.012, 0.23), mat.darkMetal, true, true, con).position.y = 0.206;
    const bezel = add(new THREE.BoxGeometry(0.29, 0.155, 0.008), mat.darkMetal, true, true, con);
    bezel.position.set(0, 0.125, 0.111);
    this.scr = makeScreen(512, 256, 0.27, 0.135);
    this.scr.mesh.position.set(0, 0.125, 0.1155);
    con.add(this.scr.mesh);
    // 功率设定旋钮（可拖拽）
    this.knob = new THREE.Group();
    this.knob.position.set(-0.085, 0.042, 0.118);
    con.add(this.knob);
    add(new THREE.CylinderGeometry(0.021, 0.024, 0.016, 36).rotateX(Math.PI / 2), mat.steel, true, true, this.knob);
    const mark = add(new THREE.BoxGeometry(0.003, 0.013, 0.002), mat.glowCyan, false, false, this.knob);
    mark.position.set(0, 0.012, 0.0085);
    // 指示灯与接线柱
    this.ledMat = new THREE.MeshBasicMaterial({ color: 0x7dffb0 });
    this.ledMat.userData.shared = false;
    const led = add(new THREE.SphereGeometry(0.006, 12, 8), this.ledMat, false, false, con);
    led.position.set(0.12, 0.045, 0.112);
    const termGeo = new THREE.CylinderGeometry(0.007, 0.007, 0.018, 18).rotateX(Math.PI / 2);
    const t1 = add(termGeo, mat.brass, true, true, con);
    t1.position.set(0.06, 0.04, 0.118);
    const t2 = add(termGeo, mat.brass, true, true, con);
    t2.position.set(0.095, 0.04, 0.118);

    // —— 中子探测器（BF₃ 正比计数管）——
    const det = new THREE.Group();
    det.position.set(DET_X, BASE_T, DET_Z);
    this.root.add(det);
    add(new THREE.BoxGeometry(0.07, 0.016, 0.07), mat.darkMetal, true, true, det).position.y = 0.008;
    const tube = add(new THREE.CylinderGeometry(0.021, 0.021, 0.17, 28).rotateZ(Math.PI / 2), mat.darkMetal, true, true, det);
    tube.position.y = 0.055;
    const tip = add(new THREE.CylinderGeometry(0.023, 0.023, 0.016, 28).rotateZ(Math.PI / 2), mat.brass, true, true, det);
    tip.position.set(0.09, 0.055, 0);
    const saddle = add(new THREE.BoxGeometry(0.03, 0.03, 0.05), mat.steel, true, true, det);
    saddle.position.set(-0.03, 0.03, 0);
    this.detGlow = new THREE.MeshBasicMaterial({ color: 0x6fe6ff });
    this.detGlow.userData.shared = false;
    const dled = add(new THREE.SphereGeometry(0.005, 10, 8), this.detGlow, false, false, det);
    dled.position.set(-0.07, 0.078, 0);

    // —— 线缆 ——
    this.root.add(tubeCable([[DET_X + 0.1, BASE_T + 0.055, DET_Z], [DET_X + 0.17, 0.03, DET_Z + 0.02], [CON_X - 0.24, 0.03, CON_Z + 0.1], [CON_X - 0.16, BASE_T + 0.04, CON_Z + 0.06]], 0.0042, mat.rubber));
    this.root.add(tubeCable([[CON_X - 0.16, BASE_T + 0.06, CON_Z - 0.05], [CON_X - 0.26, 0.03, CON_Z - 0.12], [RX + 0.2, 0.03, RZ - 0.16], [RX + 0.1, VESSEL_Y0 + VESSEL_H + 0.02, RZ - 0.05]], 0.0042, mat.plasticRed));

    // —— 中子（实例化发光小球）——
    const nMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    nMat.userData.shared = false;
    this.neutrons = new THREE.InstancedMesh(new THREE.SphereGeometry(0.0058, 10, 8), nMat, MAXN);
    this.neutrons.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.neutrons.setColorAt(0, new THREE.Color(1, 1, 1));
    this.neutrons.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.neutrons.frustumCulled = false;
    this.neutrons.count = 0;
    this.root.add(this.neutrons);

    // —— 裂变闪光 ——
    const fMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false });
    fMat.userData.shared = false;
    this.flashes = new THREE.InstancedMesh(new THREE.SphereGeometry(0.019, 12, 8), fMat, N_FLASH);
    this.flashes.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.flashes.setColorAt(0, new THREE.Color(1, 1, 1));
    this.flashes.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.flashes.frustumCulled = false;
    this.flashes.count = 0;
    this.root.add(this.flashes);

    // —— 轨迹与速度矢量 ——
    for (let i = 0; i < TRACKS; i++) {
      const t = new Trail({ max: 140, color: 0x6fe6ff, width: 1.4, fade: true, minStep: 0.0012 });
      this.root.add(t.line);
      this._tracks.push({ slot: -1, busy: false, linger: 0, trail: t });
    }
    for (let i = 0; i < 3; i++) {
      const a = new VectorArrow({ color: 0xffb454, radius: 0.0012, headLength: 0.011, headRadius: 0.004 });
      this.root.add(a.group);
      this._arrows.push(a);
    }

    // —— 空间标签 ——
    const L = this.ctx.labels;
    const world = (x, y, z) => _w.set(x, y + LAB.benchY, z);
    this.labVessel = L.add({ text: () => `压力容器 · 堆芯 Φ${(this.env ? this.env.Rc * 200 : 32).toFixed(0)} cm`, position: () => world(RX, VESSEL_Y0 + VESSEL_H + 0.13, RZ), color: 'cyan', offset: [0, -4] });
    this.labRod = L.add({ text: () => `控制棒 · 插入 ${this.params.rod.toFixed(1)}%`, position: () => world(RX + 0.13, VESSEL_Y0 + VESSEL_H + 0.03, RZ + 0.13), color: 'amber', offset: [0, -4] });
    this.labCore = L.add({ text: () => `慢化剂 ${P.moderatorById(this.params.moderator).label.split(' ')[0]} · 富集度 ${this.params.enrichment.toFixed(1)}%`, position: () => world(RX - 0.2, 0.3, RZ + 0.22), color: 'green', offset: [0, -2] });
    this.labDet = L.add({ text: () => `中子探测器 · ${this.detCountRate().toFixed(0)} cps`, position: () => world(DET_X, BASE_T + 0.11, DET_Z), color: 'cyan', offset: [0, -4] });
    this.labCon = L.add({ text: () => `功率设定 ${this.params.pset.toFixed(2)} MW${this.params.auto ? ' · 自动' : ''}`, position: () => world(CON_X - 0.085, BASE_T + 0.09, CON_Z + 0.12), color: 'white', cls: 'plain', offset: [0, -2] });
    this.labPipe = L.add({ text: () => '冷却水 进出口', position: () => world(RX - 0.4, 0.09, RZ - 0.31), color: 'white', cls: 'plain', offset: [0, -2] });
    this._labels.push(this.labVessel, this.labRod, this.labCore, this.labDet, this.labCon, this.labPipe);

    // —— 拖拽控制棒改变插入深度 ——
    this.ctx.drag.add(proxy, {
      plane: () => this._dragPlane.setFromNormalAndCoplanarPoint(_v.set(0, 0, 1), _w.set(RX, 0.6 + LAB.benchY, RZ)),
      onStart: () => {
        this._wasPaused = this.ctx.app.sim.paused;
        this.ctx.app.sim.paused = true;
      },
      onDrag: (pt) => {
        const Hc = this.env ? this.env.Hc : 0.36;
        const ins = 1 - (pt.y - LAB.benchY - CORE_Y0) / Hc;
        this.setParam('rod', Math.min(100, Math.max(0, Math.round(ins * 1000) / 10)));
      },
      onEnd: () => {
        this.ctx.app.sim.paused = this._wasPaused;
        this.ctx.app.ui.syncTransport();
      },
    });

    // —— 拖拽控制台旋钮改变功率设定 ——
    this.ctx.drag.add(this.knob, {
      keepOffset: false,
      plane: () => this._dragPlane.setFromNormalAndCoplanarPoint(_v.set(0, 0, 1), _w.set(CON_X - 0.085, BASE_T + 0.042 + LAB.benchY, CON_Z + 0.118)),
      onStart: () => {
        this._wasPaused = this.ctx.app.sim.paused;
        this.ctx.app.sim.paused = true;
      },
      onDrag: (pt) => {
        const a = Math.atan2(pt.x - (CON_X - 0.085), pt.y - LAB.benchY - (BASE_T + 0.042)); // 0 = 正上方，顺时针为正
        const f = Math.min(1, Math.max(0, (a + 2.4) / 4.8));
        this.setParam('pset', Math.round((0.1 + f * 1.9) * 100) / 100);
      },
      onEnd: () => {
        this.ctx.app.sim.paused = this._wasPaused;
        this.ctx.app.ui.syncTransport();
      },
    });

    this._rebuildCore();
  }

  /** 按当前堆芯参数重建燃料栅格、慢化剂与反射层 */
  _rebuildCore() {
    const q = this.params;
    const key = `${q.size}|${q.refl}|${q.moderator}`;
    if (key === this._coreKey) return;
    this._coreKey = key;
    const geo = P.coreGeometry(q.size, q.refl);
    const Rc = geo.Rc;
    const Hc = geo.Hc;
    // 燃料棒：正方栅格，只保留落在堆芯内的位置
    let n = 0;
    const half = Math.ceil(Rc / PIN_PITCH);
    for (let i = -half; i <= half; i++) {
      for (let j = -half; j <= half; j++) {
        const x = i * PIN_PITCH;
        const z = j * PIN_PITCH;
        if (x * x + z * z > (Rc - 0.008) * (Rc - 0.008) || n >= PINS_MAX) continue;
        _m4.makeScale(1, Hc, 1);
        _m4.setPosition(x, CORE_Y0 + Hc / 2, z);
        this.pins.setMatrixAt(n++, _m4);
      }
    }
    this.pins.count = n;
    this.pins.instanceMatrix.needsUpdate = true;
    // 慢化剂
    this.modMesh.scale.set(Rc * 0.985, Hc, Rc * 0.985);
    this.modMesh.position.y = CORE_Y0 + Hc / 2;
    if (q.moderator === 'graphite') this.modMat.color.set(0x30343a).multiplyScalar(1.6);
    else this.modMat.color.set(0x2a86c8);
    this.modMat.opacity = q.moderator === 'graphite' ? 0.09 : 0.07;
    // 栅板
    for (const g of [this.gridTop, this.gridBot]) g.scale.set(Rc, 1, Rc);
    this.gridTop.position.y = CORE_Y0 + Hc + 0.004;
    this.gridBot.position.y = CORE_Y0 - 0.004;
    // 反射层（剖开）
    if (geo.thick > 0.001) {
      const Rr = geo.Rr;
      const pts = [new THREE.Vector2(Rc, 0), new THREE.Vector2(Rr, 0), new THREE.Vector2(Rr, Hc), new THREE.Vector2(Rc, Hc), new THREE.Vector2(Rc, 0)];
      this.reflMesh.geometry.dispose();
      this.reflMesh.geometry = new THREE.LatheGeometry(pts, 48, TH0, THL);
      this.reflMesh.position.y = CORE_Y0;
      this.reflMesh.visible = true;
    } else this.reflMesh.visible = false;
  }

  // ------------------------------------------------------------------ 物理
  _ensureEnv() {
    const q = this.params;
    const key = `${q.enrichment}|${q.moderator}|${q.size}|${q.refl}|${q.rod}`;
    if (key === this._envKey && this._env) return;
    this._envKey = key;
    this._env = P.makeEnv({ enrichment: q.enrichment / 100, moderator: q.moderator, rod: q.rod / 100, size: q.size, refl: q.refl });
  }

  /** 探测器计数率（正比于中子通量，cps） */
  detCountRate() {
    const n = this.state[I_N];
    return n > 0 ? n * 2.4e6 : 0;
  }

  /** 可见中子数目标：随功率按 n^0.6 增长，并保留中子源维持的下限 */
  _targetCount() {
    const n = Math.max(0, this.state[I_N]);
    const vis = Math.round(N_REF * Math.pow(n, 0.6));
    const floor = Math.round(this.params.source * SRC_VIS);
    return Math.min(MAXN, Math.max(vis, floor));
  }

  _freeSlot(s) {
    for (let k = 0; k < MAXN; k++) {
      const i = (this._slotCur + k) % MAXN;
      if (s[E_BASE + i * STRIDE + 7] < 0.5) {
        this._slotCur = (i + 1) % MAXN;
        return i;
      }
    }
    return -1;
  }

  _assignTrack(slot) {
    for (let t = 0; t < TRACKS; t++) {
      const tr = this._tracks[t];
      if (!tr.busy) {
        tr.slot = slot;
        tr.busy = true;
        tr.linger = 0;
        tr.trail.reset();
        this._slotTrack[slot] = t;
        return;
      }
    }
  }

  /** 裂变事件：闪光、能谱统计、放出 2~3 个子代中子（受可见中子数上限约束） */
  _onFission(s, o, env, alive, target) {
    s[I_FISS]++;
    const x = s[o];
    const y = s[o + 1];
    const z = s[o + 2];
    const fi = (s[I_FLASH] = (s[I_FLASH] + 1) % N_FLASH);
    const fo = FLASH_BASE + fi * 4;
    s[fo] = x;
    s[fo + 1] = y;
    s[fo + 2] = z;
    s[fo + 3] = 1;
    const nu = env.nuMc;
    const base = Math.floor(nu);
    const nSpawn = base + (P.rnd(s, I_SEED) < nu - base ? 1 : 0);
    for (let k = 0; k < nSpawn; k++) {
      const E = P.sampleFissionEnergyEv(s, I_SEED);
      if (k === 0) {
        const b = Math.floor((E / 1e6 / (4 * P.T_MAXWELL)) * N_HIST);
        if (b >= 0 && b < N_HIST) s[HIST_BASE + b] += 1;
      }
      if (alive + this._spawned >= target) continue;
      const slot = this._freeSlot(s);
      if (slot < 0) continue;
      P.spawnNeutron(s, E_BASE + slot * STRIDE, x, y, z, E, env, I_SEED);
      this._spawned++;
      this._assignTrack(slot);
    }
  }

  _initState() {
    this.allocState(N_STATE);
    const s = this.state;
    this._ensureEnv();
    const n0 = Math.max(1e-6, this._initN);
    s[I_N] = n0;
    P.equilibriumPrecursors(n0, P.BETA_TOTAL, P.LAMBDA_PROMPT, s.subarray(I_C, I_C + 6));
    s[I_DT] = P.GAMMA_HEAT * P.TAU_HEAT * n0;
    s[I_TF] = this.params.Tfuel + s[I_DT];
    s[I_KGEOM] = this._env.L.kGeom;
    s[I_KEFF] = P.kEffWithFeedback(s[I_KGEOM], s[I_TF]);
    s[I_RHO] = P.reactivity(s[I_KEFF]);
    s[I_KMC] = s[I_KEFF];
    s[I_AVGE] = 1e6;
    s[I_SEED] = 0x9e3779b9;
    this._slotCur = 0;
    this._spawned = 0;
    this._critT = 0;
    this._superRef = null;
    this._respRun = null;
    this._autoRun = null;
    this._autoI = 0;
    this._heatRef = { n: n0 };
    this._lastTfuel = this.params.Tfuel;
    this._lastRod = this.params.rod;
    this._clearTracks();
  }

  _afterReset() {
    this._clearTracks();
    this._scrAcc = 1;
  }

  _afterRestore() {
    this._clearTracks();
    this._respRun = null;
    this._autoRun = null;
  }

  onSeek() {
    this._clearTracks();
    this._respRun = null;
    this._autoRun = null;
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

  _recordRod(rod, k) {
    for (const p of this._rodSamples) {
      if (Math.abs(p.rod - rod) < 2) {
        p.k = k;
        return;
      }
    }
    this._rodSamples.push({ rod, k });
    if (this._rodSamples.length > 40) this._rodSamples.shift();
  }

  /** 自动功率控制：按设定值移动控制棒（比例–积分控制） */
  _autoRod(dt) {
    const q = this.params;
    const n = Math.max(1e-9, this.state[I_N]);
    const err = Math.log(n / q.pset);
    this._autoI = Math.max(-40, Math.min(40, this._autoI + err * dt * 3));
    const d = (err * 5 + this._autoI) * dt * 8;
    const rod = Math.min(100, Math.max(0, q.rod + d));
    if (Math.abs(rod - q.rod) > 1e-9) this.setParam('rod', rod);
  }

  _startResp(mode) {
    this._respRun = { mode, t: 0, n0: Math.max(1e-30, this.state[I_N]) };
  }

  /** 阶跃响应计时：中子数变化达到 ln2（翻倍或减半）所需时间 */
  _advanceResp(dt) {
    const r = this._respRun;
    if (!r) return;
    r.t += dt;
    const n = Math.max(1e-30, this.state[I_N]);
    if (Math.abs(Math.log(n / r.n0)) >= Math.LN2) {
      this._resp[r.mode] = r.t;
      this._respRun = null;
    } else if (r.t > 90) {
      this._resp[r.mode] = null;
      this._respRun = null;
    }
  }

  /** "自动对比缓发中子"状态机：含缓发中子阶跃 → 关掉缓发中子再阶跃 */
  _advanceAuto(dt) {
    const a = this._autoRun;
    if (!a) return;
    a.t += dt;
    if (a.phase === 'settle') {
      if (a.t >= a.wait) {
        this.setParam('rod', a.rodStep);
        this._startResp(a.mode);
        a.phase = 'measure';
        a.t = 0;
      }
    } else if (!this._respRun) {
      if (a.mode === 'on') {
        this.setParam('delayed', false);
        this.setParam('rod', a.rod0);
        a.mode = 'off';
        a.phase = 'settle';
        a.t = 0;
        a.wait = 2.5;
      } else {
        this.setParam('delayed', true);
        this.setParam('rod', a.rod0);
        this._autoRun = null;
        const r = this._resp;
        this.ctx.ui.toast(`缓发中子对比完成：含缓发中子 ${r.on == null ? '—' : r.on.toFixed(2) + ' s'}，关掉后 ${r.off == null ? '—' : r.off.toFixed(3) + ' s'}`, 'good', 5200);
      }
    }
  }

  _step(h) {
    const q = this.params;
    this._ensureEnv();
    const env = this._env;
    const s = this.state;
    const dt = h * q.rate;
    const beta = q.delayed ? P.BETA_TOTAL : 0;

    if (q.auto) this._autoRod(dt);

    // —— 点堆动力学（刚性：瞬发临界时按 (ρ−β)/Λ·dt 自适应细分，让温度反馈跟得上）——
    const kGeom = env.L.kGeom;
    const nPrev = s[I_N];
    const aRate = (P.reactivity(P.kEffWithFeedback(kGeom, q.Tfuel + s[I_DT])) - beta) / P.LAMBDA_PROMPT;
    const ns = Math.min(64, Math.max(1, Math.ceil((Math.max(aRate, 0) * dt) / 0.25)));
    const hs = dt / ns;
    for (let i = 0; i < ns; i++) {
      const kNow = P.kEffWithFeedback(kGeom, q.Tfuel + s[I_DT]);
      P.stepPointKinetics(s, I_N, P.reactivity(kNow), hs, beta, P.LAMBDA_PROMPT, q.source * SRC_K);
      s[I_DT] += (P.GAMMA_HEAT * s[I_N] - s[I_DT] / P.TAU_HEAT) * hs;
      if (s[I_DT] < 0) s[I_DT] = 0;
      if (s[I_DT] > 4000) s[I_DT] = 4000;
    }
    if (!(s[I_N] > 0)) s[I_N] = 0;
    if (s[I_N] > 1e6) s[I_N] = 1e6;
    const kEff = P.kEffWithFeedback(kGeom, q.Tfuel + s[I_DT]);
    const rho = P.reactivity(kEff);
    s[I_TF] = q.Tfuel + s[I_DT];
    s[I_KEFF] = kEff;
    s[I_RHO] = rho;
    s[I_KGEOM] = kGeom;

    // —— 蒙特卡罗中子输运（示意中子）——
    const target = this._targetCount();
    this._spawned = 0;
    let alive = 0;
    let fiss = 0;
    let term = 0;
    let eSum = 0;
    for (let i = 0; i < MAXN; i++) {
      const o = E_BASE + i * STRIDE;
      if (s[o + 7] < 0.5) continue;
      const r = P.stepNeutron(s, o, dt, env, I_SEED);
      if (r === 0) {
        alive++;
        eSum += s[o + 6];
        continue;
      }
      term++;
      if (r === 1) {
        fiss++;
        this._onFission(s, o, env, alive, target);
      } else if (r === 3) s[I_LEAK]++;
      else if (r === 4) s[I_ROD]++;
      else s[I_ABS]++;
    }
    // 补充：保持目标中子数（不足部分由中子源补充）
    let guard = 0;
    while (alive + this._spawned < target && guard++ < 40) {
      const slot = this._freeSlot(s);
      if (slot < 0) break;
      const o = E_BASE + slot * STRIDE;
      P.sampleCorePoint(env, s, o, I_SEED);
      P.spawnNeutron(s, o, s[o], s[o + 1], s[o + 2], P.sampleFissionEnergyEv(s, I_SEED), env, I_SEED);
      this._spawned++;
      s[I_SRC]++;
      this._assignTrack(slot);
    }
    s[I_ALIVE] = alive + this._spawned;
    // 漏积分统计：裂变率、终止率、蒙特卡罗 k_eff、平均能量
    const a = Math.min(1, dt / TAU_RATE);
    s[I_FISSRATE] += (fiss / dt - s[I_FISSRATE]) * a;
    s[I_TERMRATE] += (term / dt - s[I_TERMRATE]) * a;
    if (s[I_TERMRATE] > 1e-6) s[I_KMC] += ((env.nuMc * s[I_FISSRATE]) / s[I_TERMRATE] - s[I_KMC]) * Math.min(1, dt / 1.5);
    if (alive > 0) s[I_AVGE] += (eSum / alive - s[I_AVGE]) * Math.min(1, dt / TAU_AVGE);
    // 闪光衰减
    for (let i = 0; i < N_FLASH; i++) {
      const fo = FLASH_BASE + i * 4;
      if (s[fo + 3] > 0) s[fo + 3] = Math.max(0, s[fo + 3] - dt / TAU_FLASH);
    }
    if (fiss > 0) {
      // 每次裂变：探测器"嗒"一声
      this.ctx.audio?.click?.({ gain: 0.14, freq: 2500 + Math.random() * 500, key: 'reactor', gap: 60 });
    }
    // 冷却剂泵与堆芯的低频嗡鸣，功率越高越响（停堆后只剩泵的底噪）
    this.ctx.audio?.hum?.('reactor', { freq: 50, gain: 0.008 + 0.03 * Math.min(1.5, Math.max(0, s[I_N])) });

    // —— 任务用的观测量（不属于仿真状态）——
    const n = s[I_N];
    if (Math.abs(kEff - 1) < 0.02 && n > 0.6 && n < 1.4) this._critT += dt;
    else this._critT = 0;
    if (kEff > 1.02) {
      if (!this._superRef) this._superRef = { n: Math.max(1e-30, nPrev), t: this.time };
    } else if (this._superRef && n < 0.5 * this._superRef.n) this._superRef = null;
    if (q.rod !== this._lastRod) {
      this._lastRod = q.rod;
      this._recordRod(q.rod, kGeom);
    }
    if (q.Tfuel !== this._lastTfuel) {
      this._lastTfuel = q.Tfuel;
      this._heatRef = { n: Math.max(1e-30, n) };
    }
    this._advanceResp(dt);
    if (this._autoRun) this._advanceAuto(dt);
  }

  // ------------------------------------------------------------------ 画面同步
  sync(alpha, realDt = 1 / 60) {
    const s = this.state;
    const p = this.prev;
    const q = this.params;
    this._ensureEnv();
    const env = this._env;
    this._rebuildCore();
    const Hc = env.Hc;
    const Rc = env.Rc;

    // 控制棒
    const yb = CORE_Y0 + Hc * (1 - q.rod / 100);
    for (const m of this.rodMeshes) {
      m.position.set(m.userData.fx * Rc, yb, m.userData.fz * Rc);
      m.scale.set(1, Math.max(0.02, this.driveY - yb), 1);
    }

    // 中子
    let k = 0;
    let ai = 0;
    for (let i = 0; i < MAXN; i++) {
      const o = E_BASE + i * STRIDE;
      const ti = this._slotTrack[i];
      if (s[o + 7] < 0.5) {
        if (ti >= 0) {
          const tr = this._tracks[ti];
          tr.slot = -1;
          tr.linger = 0.6;
          this._slotTrack[i] = -1;
        }
        continue;
      }
      const x = RX + (p[o] + (s[o] - p[o]) * alpha);
      const y = CORE_Y0 + (p[o + 1] + (s[o + 1] - p[o + 1]) * alpha);
      const z = RZ + (p[o + 2] + (s[o + 2] - p[o + 2]) * alpha);
      _m4.makeTranslation(x, y, z);
      this.neutrons.setMatrixAt(k, _m4);
      const t = Math.min(1, Math.max(0, Math.log10(Math.max(1, s[o + 6] / P.E_THERMAL)) / 6));
      _c.copy(COL_TH).lerp(COL_FAST, t).multiplyScalar(1.25 + 0.55 * t);
      this.neutrons.setColorAt(k, _c);
      k++;
      if (ti >= 0) this._tracks[ti].trail._push(x, y, z);
      if (ai < this._arrows.length && this.show.vectors) {
        const a = this._arrows[ai++];
        a.set(_v.set(x, y, z), _w.set(s[o + 3], s[o + 4], s[o + 5]).multiplyScalar(0.045));
        a.setColor(t > 0.5 ? 0xf2fbff : 0xffb454, 1.6);
      }
    }
    this.neutrons.count = k;
    this.neutrons.instanceMatrix.needsUpdate = true;
    if (this.neutrons.instanceColor) this.neutrons.instanceColor.needsUpdate = true;
    for (let i = ai; i < this._arrows.length; i++) this._arrows[i].group.visible = false;

    // 裂变闪光
    let fk = 0;
    for (let i = 0; i < N_FLASH; i++) {
      const fo = FLASH_BASE + i * 4;
      const life = s[fo + 3];
      if (life <= 0) continue;
      const sc = 0.35 + 1.5 * life;
      _m4.makeScale(sc, sc, sc);
      _m4.setPosition(RX + s[fo], CORE_Y0 + s[fo + 1], RZ + s[fo + 2]);
      this.flashes.setMatrixAt(fk, _m4);
      _c.copy(COL_FLASH).multiplyScalar(0.4 + 1.7 * life);
      this.flashes.setColorAt(fk, _c);
      fk++;
    }
    this.flashes.count = fk;
    this.flashes.instanceMatrix.needsUpdate = true;
    if (this.flashes.instanceColor) this.flashes.instanceColor.needsUpdate = true;

    // 轨迹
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

    // 控制台屏幕（限频重绘）
    this._scrAcc += realDt;
    if (this._scrAcc >= 0.12) {
      this._scrAcc = 0;
      const kEff = s[I_KEFF];
      const n = s[I_N];
      const key = `${kEff.toFixed(3)}|${(s[I_RHO] * 1e5).toFixed(0)}|${fmtPower(n)}|${s[I_ALIVE]}`;
      paint(this.scr, key, (g, w, h) =>
        drawConsole(g, w, h, {
          k: kEff.toFixed(4),
          kNote: kEff > 1.005 ? '超临界' : kEff < 0.995 ? '次临界' : '临界',
          kColor: kEff > 1.005 ? '#ff6fb5' : kEff < 0.995 ? '#6fe6ff' : '#7dffb0',
          rho: (s[I_RHO] * 1e5).toFixed(0),
          rhoColor: s[I_RHO] > 0 ? '#ffb454' : '#6fe6ff',
          power: fmtPower(n),
          powerNote: 'MW（热功率）',
          count: s[I_ALIVE].toFixed(0),
          countNote: `可见中子 · 源 ${q.source.toFixed(1)}`,
        })
      );
    }
    // 旋钮、指示灯
    this.knob.rotation.z = -(-2.4 + 4.8 * ((q.pset - 0.1) / 1.9));
    const hot = Math.min(1, Math.max(0, (s[I_TF] - 600) / 600));
    this.ledMat.color.setRGB(0.49 + 1.4 * hot, 1.0 - 0.5 * hot, 0.69 - 0.5 * hot);
    const cnt = Math.min(1, s[I_N] / 1.5);
    this.detGlow.color.set(0x6fe6ff).multiplyScalar(0.25 + 1.5 * cnt);
  }

  onShowChange(key, v) {
    if (key === 'vectors') for (const a of this._arrows) a.setVisible(v);
    else if (key === 'trails') for (const t of this._tracks) t.trail.setVisible(v);
    else if (key === 'labels') for (const l of this._labels) l.setVisible(v);
  }

  // ------------------------------------------------------------------ 读数
  readouts() {
    const q = this.params;
    const s = this.state;
    const env = this._env || P.makeEnv({ enrichment: q.enrichment / 100, moderator: q.moderator, rod: q.rod / 100, size: q.size, refl: q.refl });
    const L = env.L;
    const k = s[I_KEFF];
    const rho = s[I_RHO];
    const T = Math.abs(rho) > 1e-9 ? P.stablePeriod(rho, q.delayed ? P.BETA_TOTAL : 0) : Infinity;
    const list = [
      { label: '有效增殖系数 k_eff', value: k.toFixed(4), unit: '', tone: Math.abs(k - 1) < 0.005 ? 'good' : k > 1 ? 'warn' : 'a' },
      { label: '反应性 ρ', value: (rho * 1e5).toFixed(0), unit: 'pcm', tone: rho > 0 ? 'warn' : 'b' },
      { label: '中子数 N', value: sciHtml(P.neutronPopulation(s[I_N]), 2), html: true, unit: '个' },
      { label: '裂变率', value: sciHtml(P.fissionRate(s[I_N]), 2), html: true, unit: '次/s', tone: 'a' },
      { label: '热功率 P', value: fmtPower(s[I_N]), unit: 'MW', tone: 'a' },
      { label: '控制棒位置', value: q.rod.toFixed(1), unit: '%' },
      { label: '堆芯（燃料）温度', value: s[I_TF].toFixed(0), unit: 'K', tone: 'b' },
      { label: '平均中子能量', value: sciHtml(s[I_AVGE], 2), html: true, unit: 'eV' },
      { label: '缓发中子份额 β', value: (q.delayed ? P.BETA_TOTAL : 0).toFixed(4), unit: '' },
      { label: '瞬发中子寿命 Λ', value: P.LAMBDA_PROMPT.toExponential(0), unit: 's' },
      { label: '冷态 k_geom（无反馈）', value: s[I_KGEOM].toFixed(4), unit: '' },
      { label: '蒙特卡罗统计 k_eff', value: s[I_KMC].toFixed(3), unit: '', tone: 'b' },
      { label: '反应堆周期 T', value: Number.isFinite(T) ? (Math.abs(T) > 1e4 ? sci(T, 2) : T.toFixed(2)) : '∞', unit: 's' },
      { label: '可见中子数', value: s[I_ALIVE].toFixed(0), unit: '个' },
      { label: '热中子利用系数 f', value: L.f.toFixed(3), unit: '' },
      { label: '共振逃脱概率 p', value: L.p.toFixed(3), unit: '' },
      { label: '不泄漏概率 P_f·P_t', value: (L.Pf * L.Pt).toFixed(3), unit: '' },
      { label: '探测器计数率', value: sciHtml(this.detCountRate(), 2), html: true, unit: 'cps' },
    ];
    return list;
  }

  series() {
    const q = this.params;
    const s = this.state;
    return {
      rod_pct: q.rod,
      enrichment_pct: q.enrichment,
      moderator: q.moderator,
      Tfuel_base_K: q.Tfuel,
      n_rel: s[I_N],
      power_MW: s[I_N],
      k_eff: s[I_KEFF],
      k_geom: s[I_KGEOM],
      rho_pcm: s[I_RHO] * 1e5,
      Tfuel_K: s[I_TF],
      neutrons_visible: s[I_ALIVE],
      k_mc: s[I_KMC],
      avgE_eV: s[I_AVGE],
      fissions: s[I_FISS],
      absorbed: s[I_ABS],
      leaked: s[I_LEAK],
      rod_absorbed: s[I_ROD],
      source_neutrons: s[I_SRC],
    };
  }

  // ------------------------------------------------------------------ 操作
  defineActions() {
    return [
      { id: 'critical', label: '自动寻找临界棒位', primary: true, hint: '把控制棒调到使 k_eff = 1（按额定功率的热态温度计算）', run: (e) => e.autoCritical() },
      { id: 'delayed', label: '自动对比缓发中子', hint: '自动做两次控制棒阶跃，比较含缓发中子与关掉缓发中子时的响应时间', run: (e) => e.autoDelayed() },
      { id: 'scram', label: '紧急停堆 SCRAM', warn: true, hint: '控制棒全部插入，链式反应迅速停止', run: (e) => e.scram() },
      { id: 'clear', label: '清除记录数据', hint: '清空 k_eff–控制棒位置的记录点与能谱统计', run: (e) => e.clearData() },
    ];
  }

  autoCritical() {
    const r = this._criticalRodPct(1);
    if (r == null) {
      this.ctx.ui.toast('当前堆芯参数下无法达到临界（控制棒全拔出仍 k_eff < 1，或全插入仍 k_eff > 1）', 'warn', 4200);
      return;
    }
    this.setParam('auto', false);
    this.setParam('rod', r);
    this.ctx.ui.toast(`已把控制棒调到 ${r.toFixed(1)}%：k_eff ≈ 1，反应堆将在额定功率附近稳定`, 'good', 4200);
  }

  autoDelayed() {
    const r = this._criticalRodPct(0.02);
    if (r == null) {
      this.ctx.ui.toast('当前堆芯参数下无法达到临界，请先调整富集度或慢化剂', 'warn', 4200);
      return;
    }
    this.setParam('auto', false);
    this.setParam('delayed', true);
    this.params.rod = r;
    this._initN = 0.02;
    this._resp.on = null;
    this._resp.off = null;
    // 低功率下温度反馈很弱，响应完全由点堆动力学决定
    if (this.ctx.app && this.ctx.app.reset) this.ctx.app.reset();
    else this.reset();
    this.ctx.ui.refreshParams?.();
    this._autoRun = { phase: 'settle', t: 0, wait: 1.5, mode: 'on', rod0: r, rodStep: Math.max(0, r - 0.4) };
    this.ctx.ui.toast('已降到 2% 额定功率：先在含缓发中子时拔出 0.4% 控制棒并计时…', 'info', 3600);
  }

  scram() {
    this.setParam('auto', false);
    this.setParam('rod', 100);
    this.ctx.ui.toast('紧急停堆：控制棒全部插入', 'warn', 3000);
  }

  clearData() {
    this._rodSamples = [];
    for (let i = 0; i < N_HIST; i++) this.state[HIST_BASE + i] = 0;
    this.ctx.ui.toast('已清除记录数据', 'info', 2000);
  }
}

export function create(ctx) {
  return new ReactorExperiment(ctx);
}
