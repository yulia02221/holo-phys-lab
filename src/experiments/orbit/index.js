// ============================================================================
// 实验 02 · 引力与轨道
// 传统教具难以呈现：开普勒三定律的定量验证、引力弹弓、拉格朗日点、三体问题与引力混沌
//   · 物理内核：N 体 + 四阶 Yoshida 辛积分（见 physics.js）
//   · 画面：全息沙盘上的星系、可形变引力势阱、开普勒面积扫掠、可拖拽的速度矢量
// ============================================================================
import * as THREE from 'three';
import { Experiment, DEG, sciHtml } from '../../core/experiment.js';
import { LinePlot, PhasePlot, BarPlot, PALETTE, fmtNum } from '../../core/plotting.js';
import { VectorArrow, Trail } from '../../core/interact.js';
import { drawnTexture, mulberry32 } from '../../core/textures.js';
import { holoEmitter } from '../../core/props.js';
import { LAB } from '../../core/environment.js';
import * as P from './physics.js';

export const meta = {
  id: 'orbit',
  name: '引力与轨道',
  en: 'GRAVITY · ORBITS',
  tagline: '开普勒定律、引力弹弓与三体混沌',
};

// —— 场景尺度 ——
const AU = 0.28; // 1 AU 对应的场景长度（米）
const SYS_Y = 0.6; // 星系所在高度（root 局部坐标，米）
const SYS_YW = SYS_Y + LAB.benchY; // 星系所在高度（世界坐标）
const V_SCALE = 0.045; // 速度矢量显示比例（米 / (AU/yr)）
const V_MAX = 80 / P.KMS; // 拖拽速度上限（AU/yr）
const PROBE_M = 1e-6; // 探测器名义质量（M☉，可忽略，仅用于能量统计）
const B_GAIN = 1.01; // 对照探测器 B 的初速度比 A 大 1%

// —— 状态数组布局 ——
const MAX = P.MAX_BODIES; // 8 个天体
const BODY = 4 * MAX; // 主系统：8 × [x, y, vx, vy]
const REF0 = BODY; // 参考系统（8 字形未受扰轨道）起点
const REFN = 12; // 3 体 × 4
const X = REF0 + REFN; // 附加标量起点
const X_T = X; // 仿真时间（年）
const X_E0 = X + 1; // 初始总机械能
const X_S0 = X + 2; // 能量标度（恒正，用于归一化误差）
const X_DT = X + 3; // 面积扫掠的时间间隔（年）
const X_TS = X + 4; // 当前扇形已用时间
const X_AX = X + 5; // 当前扇形已扫面积
const X_NSEC = X + 6; // 已完成的扇形数
const X_EPS0 = X + 7; // 探测器初始比机械能
const X_EPS1 = X + 8; // 掠过行星后的比机械能
const X_FLY = X + 9; // 弹弓状态：0 未进入 / 1 作用范围内 / 2 已离开 / 3 已测定
const X_DEV = X + 10; // 与参考 8 字形轨道的偏差（AU）
const X_KICK = X + 11; // 是否施加过速度扰动
const X_PX = X + 12; // 上一步的相对位置（面积累加用）
const X_PY = X + 13;
const X_NB = X + 14; // 天体数
const X_RREF = X + 15; // 弹弓测量的参考日心距离（行星轨道半径）
const NSEC = 6; // 保留的扇形数
const ARCN = 10; // 每个扇形的弧线采样点数
const X_AREA = X + 16; // NSEC 个扇形面积（环形缓冲）
const X_ARC = X_AREA + NSEC; // NSEC × ARCN × 2：已完成扇形的弧线点
const X_CUR = X_ARC + NSEC * ARCN * 2; // ARCN × 2：当前扇形的弧线点
const X_NCUR = X_CUR + ARCN * 2; // 当前扇形已采点数
const SIZE = X_NCUR + 1;

// —— 引力势阱网格 ——
const WELL_N = 64; // 每边顶点数（≤ 96）
const WELL_NV = WELL_N * WELL_N;
const WELL_HALF = 2.2; // 半宽（AU）
const WELL_Y = SYS_Y - 0.015; // 网格基准高度（root 局部）
const WELL_EPS = 0.25; // 势阱自身的软化长度（AU），避免漏斗无限深
const WELL_K = 0.07 / P.G; // 深度比例：1 AU 处 1 M☉ 的势 → 0.07 m
const WELL_MAX = 0.42; // 深度上限（米）

const COL_A = [0.22, 0.86, 1.0]; // 扇形颜色 A
const COL_B = [1.0, 0.7, 0.28]; // 扇形颜色 B

const _w = new THREE.Vector3();
const _v = new THREE.Vector3();

// —— 天体外观 ——
const STYLE = {
  star: { r: 0.042, glow: 0xffd08a, k: 3.4, halo: 0.34, trail: 0xffc46a },
  star2: { r: 0.034, glow: 0x9fd4ff, k: 3.2, halo: 0.28, trail: 0x8fc8ff },
  star3: { r: 0.034, glow: 0xff9d7a, k: 3.2, halo: 0.28, trail: 0xff9070 },
  planet: { r: 0.013, tex: 'gas', color: 0xffffff, trail: 0xd8b48a },
  probe: { r: 0.011, glow: 0x6fe6ff, k: 2.6, trail: 0x6fe6ff },
  probeB: { r: 0.009, glow: 0xff6fb5, k: 2.6, trail: 0xff6fb5 },
};

function drawHalo(g, w, h) {
  const c = w / 2;
  const grd = g.createRadialGradient(c, c, 0, c, c, c);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.22, 'rgba(255,255,255,0.5)');
  grd.addColorStop(0.55, 'rgba(255,255,255,0.12)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, w, h);
}

function drawGrid(g, w, h) {
  g.clearRect(0, 0, w, h);
  g.fillStyle = 'rgba(255,255,255,0.045)';
  g.fillRect(0, 0, w, h);
  g.strokeStyle = 'rgba(255,255,255,0.85)';
  g.lineWidth = 5;
  g.strokeRect(0, 0, w, h);
}

function drawGas(g, w, h) {
  const rnd = mulberry32(11);
  const bands = 13;
  for (let i = 0; i < bands; i++) {
    const v = 140 + rnd() * 90;
    g.fillStyle = `rgb(${Math.min(255, v + 40)},${v},${Math.max(0, v - 50)})`;
    g.fillRect(0, (i / bands) * h, w, h / bands + 1);
  }
  for (let i = 0; i < 120; i++) {
    g.fillStyle = `rgba(255,244,214,${0.04 + rnd() * 0.12})`;
    g.fillRect(0, rnd() * h, w, 1 + rnd() * 3);
  }
  for (let i = 0; i < 6; i++) {
    const x = rnd() * w;
    const y = h * (0.25 + rnd() * 0.5);
    const r = 9 + rnd() * 20;
    const grd = g.createRadialGradient(x, y, 0, x, y, r);
    grd.addColorStop(0, 'rgba(255,190,140,0.8)');
    grd.addColorStop(1, 'rgba(255,190,140,0)');
    g.fillStyle = grd;
    g.beginPath();
    g.ellipse(x, y, r * 1.7, r, 0, 0, Math.PI * 2);
    g.fill();
  }
}

function drawRock(g, w, h) {
  g.fillStyle = '#8b95a3';
  g.fillRect(0, 0, w, h);
  const rnd = mulberry32(23);
  for (let i = 0; i < 320; i++) {
    const v = rnd() < 0.5 ? 40 : 214;
    g.fillStyle = `rgba(${v},${v},${v + 12},${0.07 + rnd() * 0.17})`;
    g.beginPath();
    g.arc(rnd() * w, rnd() * h, 2 + rnd() * 14, 0, Math.PI * 2);
    g.fill();
  }
}

export class OrbitExperiment extends Experiment {
  constructor(ctx) {
    super(ctx);
    Object.assign(this, meta);
    this.physicsDt = 1 / 2000; // 0.5 ms 固定步长（仿真秒）
    this.historyInterval = 1 / 60;
    this.sampleInterval = 1 / 60;
    this.camera = { position: [0.35, 2.02, 2.05], target: [0, 1.44, 0] };
    this.activePreset = 'circle'; // 默认参数即「圆轨道」预设
    this.scenario = 'circle'; // 当前场景（由预设切换）
    this.sys = P.createSystem({ capacity: MAX, soft: 0.005 });
    this.refSys = null;
    this.bodies = new Array(MAX).fill(null); // 天体描述（外观/名称/质量）
    this.vis = []; // 每个槽位的画面对象
    this.probeIdx = -1;
    this.planetIdx = -1;
    this.bIdx = -1;
    this.sweepIdx = -1;
    this.trackIdx = 1;
    this.refIdx = 0;
    this._el = {};
    this._elB = {};
    this._labels = [];
    this._hover = -1;
    this._drag = null;
    this._wm = new Float64Array(MAX);
    this._wx = new Float64Array(MAX);
    this._wy = new Float64Array(MAX);
    this._gx = new Float32Array(WELL_NV);
    this._gy = new Float32Array(WELL_NV);
    this.tips = [
      '直接拖动探测器的速度箭头，可以改变它的初速度大小与方向；拖动天体本身可以改变位置。',
      '打开"面积扫掠"：每隔 1/12 周期画一个扇形——椭圆轨道上这些扇形的面积竟然完全相等（开普勒第二定律）。',
      '"引力势阱"把引力势画成一张下陷的网：越靠近恒星，井越深；行星质量越大，它自己砸出的坑也越深。',
      '打开"对照探测器 B"：B 的初速度只比 A 大 1%，圆轨道上两者几乎重合，椭圆轨道上逐渐分开。',
      '切换到"引力弹弓"预设：探测器从行星后方掠过，被行星的引力拖着加速，在行星轨道处的速度从 17.9 km/s 提高到 28.2 km/s。',
      '切换到"三体 8 字形"预设，点击"扰动天体速度"：三颗恒星会逐渐偏离 8 字形轨道，最终分崩离析。',
      '右侧"扇形面积"柱状图是开普勒第二定律的定量证据；"能量相对误差"反映辛积分的精度（通常 < 10⁻¹⁰）。',
    ];
  }

  // ------------------------------------------------------------------ 参数
  defineParams() {
    return [
      { key: 'starMass', label: '中心天体质量 M', unit: 'M☉', min: 0.5, max: 2, step: 0.01, value: 1, group: '天体 · BODIES', reset: true, hint: '双星/三体场景下为各恒星质量的基准' },
      { key: 'planetMass', label: '行星质量 m', unit: 'M☉', min: 0, max: 0.05, step: 0.0005, value: 0, group: '天体 · BODIES', reset: true, hint: '0 = 试验粒子（不受反作用）' },
      { key: 'probeR', label: '探测器初始距离 r₀', unit: 'AU', min: 0.2, max: 3.4, step: 0.01, value: 1, group: '探测器初始条件 · PROBE', reset: true, hint: '到中心天体的初始距离' },
      { key: 'probePos', label: '探测器初始方位角', unit: '°', min: 0, max: 360, step: 0.5, value: 0, group: '探测器初始条件 · PROBE', reset: true, hint: '在轨道面内的初始位置角度' },
      { key: 'probeV', label: '探测器初速度 v₀', unit: 'km/s', min: 0, max: 80, step: 0.1, value: 29.78, group: '探测器初始条件 · PROBE', reset: true, hint: '1 AU 圆轨道需 29.78 km/s' },
      { key: 'probeAng', label: '探测器发射角 φ', unit: '°', min: -180, max: 180, step: 1, value: 0, group: '探测器初始条件 · PROBE', reset: true, hint: '0° = 沿切向；±90° = 沿径向' },
      { key: 'rate', label: '时间流速', unit: '年/秒', min: 0.01, max: 2, value: 0.12, log: true, group: '仿真 · SIMULATION', format: (v) => Number(v).toPrecision(3), hint: '每仿真秒推进多少年' },
      { key: 'kick', label: '速度扰动幅度', unit: '%', min: 0.1, max: 10, step: 0.1, value: 1, group: '仿真 · SIMULATION', hint: '供"扰动天体速度"动作使用' },
      { key: 'well', label: '引力势阱', type: 'toggle', value: true, group: '显示 · VIEW', hint: '把引力势画成下陷的网格', onChange: () => this._applyVisibility() },
      { key: 'sweep', label: '面积扫掠', type: 'toggle', value: true, group: '显示 · VIEW', hint: '开普勒第二定律：等时扇形', onChange: () => this._applyVisibility() },
      { key: 'compare', label: '对照探测器 B', type: 'toggle', value: false, group: '显示 · VIEW', hint: 'B 的初速度比 A 大 1%', onChange: (v) => this._onCompare(v) },
    ];
  }

  _set(o) {
    for (const [k, v] of Object.entries(o)) {
      if (k === 'scenario') this.scenario = v;
      else this.params[k] = v;
    }
  }

  definePresets() {
    const S = P.SLINGSHOT;
    return [
      { id: 'circle', name: '圆轨道', desc: '探测器在 1 AU 处以 29.78 km/s 沿切向发射：偏心率 e ≈ 0，周期恰为 1 年（开普勒第三定律）。', apply: (e) => e._set({ scenario: 'circle', starMass: 1, planetMass: 0, probeR: 1, probePos: 0, probeV: 29.78, probeAng: 0, rate: 0.12, well: true, sweep: true, compare: false }) },
      { id: 'ellipse', name: '大椭圆轨道', desc: 'a = 1 AU、e = 0.6：从远日点 1.6 AU 以 14.89 km/s 发射，近日点 0.4 AU 处速度高达 59.6 km/s——面积速度却始终不变。', apply: (e) => e._set({ scenario: 'ellipse', starMass: 1, planetMass: 0, probeR: 1.6, probePos: 0, probeV: 14.89, probeAng: 0, rate: 0.12, well: true, sweep: true, compare: false }) },
      { id: 'comet', name: '彗星', desc: 'a = 1 AU、e = 0.85：远日点 1.85 AU 处仅 8.5 km/s，近日点 0.15 AU 处飙到 105 km/s。等时扇形在近日点又长又窄、在远日点又短又宽，面积却相等。', apply: (e) => e._set({ scenario: 'comet', starMass: 1, planetMass: 0, probeR: 1.85, probePos: 0, probeV: 8.48, probeAng: 0, rate: 0.12, well: true, sweep: true, compare: false }) },
      { id: 'hohmann', name: '霍曼转移', desc: '从 1 AU 圆轨道加速 2.9 km/s（v = 32.71 km/s），沿转移椭圆飞向 1.52 AU，恰好与行星同时到达远日点——这是最省燃料的转移方式。', apply: (e) => e._set({ scenario: 'hohmann', starMass: 1, planetMass: 0, probeR: 1, probePos: 0, probeV: 32.71, probeAng: 0, rate: 0.12, well: true, sweep: true, compare: false }) },
      { id: 'slingshot', name: '引力弹弓', desc: '探测器沿转移轨道飞到 1.3 AU，被 0.03 M☉ 的行星从后方追上并"拖"着加速：在行星轨道处速度由 17.9 km/s 提高到 28.2 km/s（+57%）。', apply: (e) => e._set({ scenario: 'slingshot', starMass: 1, planetMass: S.planetMass, probeR: S.probeR, probePos: 0, probeV: S.probeV, probeAng: S.probeAng, rate: 0.08, well: true, sweep: true, compare: false }) },
      { id: 'lagrange', name: '拉格朗日点 L4', desc: '探测器位于行星前方 60°、距恒星 1.6 AU 处，以与行星相同的速度绕转：三者构成等边三角形并同步旋转（特洛伊小行星）。这是限制性三体问题的稳定平衡点。', apply: (e) => e._set({ scenario: 'lagrange', starMass: 1, planetMass: 0.01, probeR: 1.6, probePos: 60, probeV: 23.664, probeAng: 0, rate: 0.12, well: true, sweep: true, compare: false }) },
      { id: 'three', name: '三体 8 字形', desc: '三颗等质量恒星沿同一条 8 字形轨道互相追逐（Chenciner–Montgomery 解），周期 6.33 年。点击"扰动天体速度"给其中一颗 1% 的速度扰动，轨道将逐渐瓦解。', apply: (e) => e._set({ scenario: 'three', starMass: 1, planetMass: 0, rate: 1, well: true, sweep: false, compare: false, kick: 1 }) },
      { id: 'binary', name: '双星系统', desc: '两颗恒星（1 M☉ 与 0.7 M☉）绕共同质心转动，探测器在 1.8 AU 的环双星轨道上运行，行星在 2.1 AU。', apply: (e) => e._set({ scenario: 'binary', starMass: 1, planetMass: 0, probeR: 1.8, probePos: 0, probeV: 28.94, probeAng: 0, rate: 0.12, well: true, sweep: true, compare: false }) },
    ];
  }

  defineActions() {
    return [
      { id: 'circular', label: '设为圆轨道速度', primary: true, hint: '把探测器初速度设为初始距离处的圆轨道速度', run: (e) => e.setCircular() },
      { id: 'escape', label: '设为逃逸速度', hint: '把探测器初速度设为初始距离处逃逸速度的 1.05 倍（e > 1）', run: (e) => e.setEscape() },
      { id: 'kick', label: '扰动天体速度', hint: '按"速度扰动幅度"放大第 3 个天体的速度（三体 8 字形轨道瓦解）', run: (e) => e.kick() },
      { id: 'clear', label: '清空轨迹', run: (e) => e.clearTrails() },
    ];
  }

  defineTasks() {
    return [
      {
        id: 'circle',
        title: '发射圆轨道',
        prompt: '调节探测器初速度（或直接拖动速度箭头），使它成为圆轨道：偏心率 e < 0.05。',
        hint: '圆轨道速度 v = √(GM/r)：1 AU 处约 29.78 km/s。也可以直接点击"设为圆轨道速度"。发射角 φ 取 0°（沿切向）。',
        explain: '圆轨道是椭圆轨道的特例（e = 0）。由牛顿第二定律与圆周运动条件 GMm/r² = mv²/r 得 v = √(GM/r)，与探测器质量无关。1 AU 处 v = 29.78 km/s，周期 T = 2πr/v = 1 年。',
        check: (e) => {
          if (e.probeIdx < 0) return { done: false, note: '当前场景没有探测器，请切换到含探测器的预设' };
          const el = e.trackEl();
          const ok = el.a > 0 && el.e < 0.05;
          return { done: ok, progress: ok ? 1 : Math.max(0, 1 - el.e / 0.5), note: `当前 e = ${el.e.toFixed(4)}（要求 < 0.05）` };
        },
      },
      {
        id: 'escape',
        title: '让探测器逃逸',
        prompt: '把探测器加速到逃逸速度以上，使轨道偏心率 e ≥ 1（双曲线轨道）。',
        hint: '逃逸速度 v = √(2GM/r)：1 AU 处约 42.1 km/s，是圆轨道速度的 √2 倍。把初速度调到 42.5 km/s 以上试试。',
        explain: '比机械能 ε = v²/2 − GM/r 决定轨道的形状：ε < 0 椭圆（束缚），ε = 0 抛物线，ε > 0 双曲线（逃逸）。临界速度 v = √(2GM/r) 就是逃逸速度。逃逸后探测器的速度趋于 √(2ε) 而不再减小。',
        check: (e) => {
          if (e.probeIdx < 0) return { done: false, note: '当前场景没有探测器，请切换到含探测器的预设' };
          const el = e.trackEl();
          return { done: el.e >= 1, progress: Math.min(1, el.e / 1), note: `当前 e = ${el.e.toFixed(3)}，比机械能 ε = ${(el.eps * P.KMS2).toFixed(1)} km²/s²` };
        },
      },
      {
        id: 'kepler2',
        title: '验证开普勒第二定律',
        prompt: '保持"面积扫掠"开启并连续运行，直到最近 6 个扇形面积的相对离散度小于 1%。',
        hint: '圆轨道上扇形全等；切换到"大椭圆轨道"或"彗星"预设，才能看出扇形形状不同而面积相等。右侧"扇形面积"柱状图是定量证据。',
        explain: '行星与恒星的连线在相等时间内扫过相等的面积：dA/dt = h/2 = 常数（h 为比角动量）。这是有心力场中角动量守恒的直接结果——引力始终指向恒星，对恒星的力矩为零。本实验用辛积分逐个物理步累加 ½(r × Δr)，因此面积是精确的。',
        check: (e) => {
          if (e.sweepIdx < 0) return { done: false, note: '当前场景不做面积扫掠' };
          const n = e.state[X_NSEC];
          if (n < NSEC) return { done: false, progress: (n / NSEC) * 0.9, note: `已扫过 ${n} / ${NSEC} 个扇形` };
          const d = e.sectorDispersion();
          if (!isFinite(d)) return { done: false, note: '等待扇形数据…' };
          return { done: d < 0.01, progress: Math.max(0, 1 - d / 0.05), note: `最近 6 个扇形面积的相对离散度 ${(d * 100).toFixed(4)}%` };
        },
      },
      {
        id: 'slingshot',
        title: '引力弹弓',
        prompt: '切换到"引力弹弓"预设并运行：探测器离开行星作用范围后，在行星轨道处的速度比接近前提高 20% 以上。',
        hint: '探测器在远日点附近被行星从后方追上，行星的引力把它向前"拖"。可以打开"对照探测器 B"对比：只差 1% 的初速度，结果却截然不同。',
        explain: '在行星参考系中，探测器的速率只改变方向（弹性碰撞）；但换回恒星参考系，行星的轨道速度叠加进来，使探测器的速度与能量都增加——这就是"借力"：能量来自行星的轨道运动，行星则被反推减速（太阳系中木星的质量因此缓慢减少）。',
        check: (e) => {
          if (e.planetIdx < 0 || e.probeIdx < 0) return { done: false, note: '需要含行星与探测器的场景（霍曼转移 / 引力弹弓 / L4）' };
          const st = e.state[X_FLY];
          if (st < 2.5) return { done: false, progress: st * 0.3, note: st > 1.5 ? '正在离开行星作用范围…' : st > 0.5 ? '探测器正在掠过行星…' : '尚未进入行星作用范围' };
          const g = e.flybyGain();
          return { done: g > 0.2, progress: Math.max(0, Math.min(1, g / 0.2)), note: `行星轨道处速度 ${e.flybySpeeds()[0].toFixed(1)} → ${e.flybySpeeds()[1].toFixed(1)} km/s（+${(g * 100).toFixed(1)}%）` };
        },
      },
      {
        id: 'three',
        title: '三体轨道瓦解',
        prompt: '切换到"三体 8 字形"预设，点击"扰动天体速度"给第 3 颗恒星 1% 的速度扰动，观察它与未受扰 8 字形轨道的偏差超过 1 AU。',
        hint: '8 字形是三体问题极其特殊的周期解，对初值敏感。扰动后偏差先缓慢增长（约 3 年后 0.1 AU），随后加速；把时间倍率调到 2×–4× 可以加快等待。',
        explain: '三体问题没有一般解析解，但存在少数周期解。8 字形解（Chenciner 与 Montgomery 2000 年证明）是最著名的一个：三颗等质量天体沿同一条 8 字曲线追逐。它在一定扰动范围内是稳定的，但扰动会被放大，最终轨道面目全非——这正是"确定性 chaos"的含义。',
        check: (e) => {
          if (e.scenario !== 'three') return { done: false, note: '请先切换到"三体 8 字形"预设' };
          if (e.state[X_KICK] < 0.5) return { done: false, note: '尚未施加扰动：点击左侧"扰动天体速度"' };
          const d = e.state[X_DEV];
          return { done: d > 1, progress: Math.min(1, d / 1), note: `与未受扰 8 字形轨道的偏差 ${d.toFixed(3)} AU` };
        },
      },
    ];
  }

  defineKnowledge() {
    return [
      {
        title: '开普勒三定律',
        html: `行星绕恒星运动的三条经验定律（开普勒 1609–1619）：
        <div class="formula">① 轨道是椭圆，恒星位于椭圆的一个焦点</div>
        <div class="formula">② 行星与恒星的连线在<b>相等时间内扫过相等的面积</b>：dA/dt = h/2 = 常数</div>
        <div class="formula">③ T² ∝ a³，具体为 T = 2π√(a³/GM)</div>
        牛顿后来证明：这三条定律都是<b>平方反比引力</b>的必然结果——第②条来自角动量守恒（有心力对恒星的力矩为零），第③条来自引力与向心力的平衡。本实验可以逐条定量验证。`,
      },
      {
        title: '轨道根数与活力公式',
        html: `任意时刻的位置与速度就决定了整条轨道：
        <div class="formula">ε = v²/2 − GM/r　（比机械能）</div>
        <div class="formula">a = −GM/(2ε)　　h = r × v　　e = √(1 + 2εh²/(GM)²)</div>
        <div class="formula">v² = GM(2/r − 1/a)　（活力公式）</div>
        ε < 0 为椭圆（束缚），ε = 0 为抛物线，ε > 0 为双曲线（逃逸）。<b>半长轴只由能量决定</b>，偏心率还取决于角动量。读数面板里的 a、e、T 就是这样实时算出来的。`,
      },
      {
        title: '引力弹弓',
        html: `探测器掠过行星时，行星的引力使它在<b>行星参考系</b>中只改变方向、不改变速率；但换回<b>恒星参考系</b>，行星的轨道速度会叠加进来：
        <div class="formula">v<sub>日心</sub> = v<sub>行星</sub> + v<sub>相对</sub></div>
        <div class="formula">Δε = v<sub>行星</sub> · (v<sub>相对,出</sub> − v<sub>相对,入</sub>)</div>
        从行星<b>后方</b>掠过被"拖"着加速，从前方掠过则被减速。能量来自行星的轨道运动——所以木星的质量会因此极其缓慢地减小。旅行者号正是靠木星与土星的弹弓才飞出太阳系的。`,
      },
      {
        title: '三体问题与混沌',
        html: `三体问题没有一般解析解，但有极少数周期解。最著名的是 <b>8 字形解</b>（Chenciner–Montgomery，2000）：
        <div class="formula">x₁ = −x₂ = (0.97000436, −0.24308753)，x₃ = 0</div>
        <div class="formula">v₃ = (−0.93240737, −0.86473146)，v₁ = v₂ = −v₃/2，T ≈ 6.3259</div>
        它在有限扰动下是稳定的，但扰动会被放大——本实验把"未受扰的参考轨道"同步积分，实时显示偏差。给某颗恒星 1% 的速度扰动，约 40 年后偏差超过 1 AU，8 字形彻底瓦解。`,
      },
      {
        title: '拉格朗日点',
        html: `在旋转参考系中，三体问题有 5 个平衡点（L1–L5）。其中 <b>L4、L5 与恒星、行星构成等边三角形</b>，并且是稳定的（当行星质量小于恒星质量的 4.85% 时）：
        <div class="formula">r<sub>L4</sub> = r<sub>行星</sub>，夹角 = 60°</div>
        位于 L4、L5 的小天体被称为"特洛伊小行星"——木星轨道上有上千颗。切换到"拉格朗日点 L4"预设可以看到探测器与行星同步绕转。`,
      },
      {
        title: '辛积分与数值精度',
        html: `本实验采用<b>四阶 Yoshida 辛积分</b>（每步 4 次位置更新 + 3 次力计算），步长固定为 0.5 ms 仿真时间。辛积分器保持相空间的辛结构，因此能量误差<b>有界振荡而不随时间累积</b>——这是它优于普通龙格-库塔法的地方（后者误差单调增长）。"能量相对误差"读数通常在 10⁻¹² 量级。`,
      },
    ];
  }

  defineExtensions() {
    return [
      { q: '把中心天体质量调到 2 M☉，圆轨道周期会怎么变？', a: '周期变短：T = 2π√(a³/GM)，质量加倍则周期变为 1/√2 ≈ 0.707 年。但注意：初速度 29.78 km/s 不再是圆轨道速度（需要 42.1 km/s），轨道会变成椭圆——试试"设为圆轨道速度"按钮。' },
      { q: '为什么彗星在近日点跑得那么快？', a: '因为角动量守恒：h = r·v_切。远日点 r 大、v 小，近日点 r 小、v 大。e = 0.85 的彗星近日点速度是远日点的 12 倍以上。打开"面积扫掠"可以看到：近日点的扇形又长又窄，远日点又短又宽，面积却完全相等。' },
      { q: '探测器能不能"停在"恒星旁边不动？', a: '不能。v = 0 时它会沿径向自由落向恒星（偏心率 e = 1 的退化椭圆）。引力是吸引力，没有"静止轨道"。任何圆轨道都需要速度 v = √(GM/r)，r 越小速度越大。' },
      { q: '引力弹弓能无限制地加速吗？', a: '不能。行星参考系中速率不变，日心速度的最大增益约为 2×行星轨道速度（当偏转角接近 180° 时）。而且掠过之后探测器若不再遇到行星，就无法继续"借力"——旅行者号靠的是木星、土星、天王星、海王星的多重弹弓。' },
      { q: '为什么三体问题没有解析解，而双星问题有？', a: '二体问题有足够的守恒量（能量、角动量、质心）可以把运动方程完全积分；三体问题守恒量不够，系统"不可积"，只能数值积分，并且对初值指数敏感。8 字形是极少数被发现的周期解。' },
      { q: '如果把行星质量调得很大，探测器会怎样？', a: '行星会显著扰动探测器的轨道，"开普勒面积相等"不再成立——三体效应出现。试试在"大椭圆轨道"预设里把行星质量调到 0.01 M☉，观察扇形面积柱状图如何起伏。' },
    ];
  }

  defineGraphs() {
    const self = this;
    return [
      new LinePlot({ title: '探测器机械能', window: 40, yLabel: 'km²/s²', xLabel: 't (s)', series: [
        { label: '动能 T', color: PALETTE.cyan, get: (e) => e.energyPart(0) },
        { label: '势能 V', color: PALETTE.amber, get: (e) => e.energyPart(1) },
        { label: '总能 E', color: PALETTE.white, get: (e) => e.energyPart(2) },
      ] }),
      new PhasePlot({ title: '速度–距离相图', xLabel: 'r (AU)', yLabel: 'v (km/s)', trail: 1500, height: 170, series: [
        { label: 'A', color: PALETTE.cyan, x: (e) => e.trackEl().r, y: (e) => e.trackEl().v * P.KMS },
        { label: 'B', color: PALETTE.magenta, x: (e) => e.compareEl().r, y: (e) => e.compareEl().v * P.KMS },
      ] }),
      new BarPlot({
        title: '扇形面积（最近 6 个，开普勒第二定律）',
        yLabel: 'AU²',
        legend: false,
        // 标签用扇形序号（#1 最早），随仿真推进自动更新
        bars: Array.from({ length: NSEC }, (_, i) => ({
          get label() {
            const n = self.state[X_NSEC] - i;
            return n >= 1 ? `#${n}` : '—';
          },
          color: i % 2 ? PALETTE.amber : PALETTE.cyan,
          get: (e) => e.sectorArea(i),
        })),
      }),
      new LinePlot({ title: '探测器速度', window: 40, yLabel: 'km/s', xLabel: 't (s)', series: [
        { label: 'A', color: PALETTE.cyan, get: (e) => e.trackEl().v * P.KMS },
        { label: 'B', color: PALETTE.magenta, get: (e) => e.compareEl().v * P.KMS },
      ] }),
    ];
  }

  // ------------------------------------------------------------------ 场景
  _mesh(geo, material, cast = true, receive = true) {
    const m = new THREE.Mesh(geo, material);
    m.castShadow = cast;
    m.receiveShadow = receive;
    this.root.add(m);
    return m;
  }

  build() {
    const { mat } = this.ctx;
    this.allocState(SIZE);
    this.sys.s = this.state; // 物理内核与实验状态共用同一块内存
    this.refSys = P.createSystem({ s: this.state, o: REF0, capacity: 3, soft: 0.002 });
    this.dragPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -SYS_YW);

    // —— 全息沙盘底座 ——
    const em = holoEmitter(mat, { radius: 0.64, height: 0.06 });
    this.root.add(em);
    const postGeo = new THREE.CylinderGeometry(0.014, 0.02, 0.11, 20);
    const tipGeo = new THREE.SphereGeometry(0.011, 16, 12);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + Math.PI / 6;
      const post = this._mesh(postGeo, mat.steel);
      post.position.set(0.7 * Math.cos(a), 0.055, 0.7 * Math.sin(a));
      const tip = this._mesh(tipGeo, mat.glowCyan, false, false);
      tip.position.set(0.7 * Math.cos(a), 0.118, 0.7 * Math.sin(a));
      const foot = this._mesh(new THREE.CylinderGeometry(0.03, 0.034, 0.012, 24), mat.blackAnodized);
      foot.position.set(0.7 * Math.cos(a), 0.006, 0.7 * Math.sin(a));
    }
    // 标尺：1 AU
    const rulerTex = drawnTexture(
      (g, w, h) => {
        g.clearRect(0, 0, w, h);
        g.strokeStyle = '#7fe8ff';
        g.fillStyle = '#c8f5ff';
        g.lineWidth = 3;
        g.beginPath();
        g.moveTo(8, h - 10);
        g.lineTo(w - 8, h - 10);
        g.moveTo(8, h - 26);
        g.lineTo(8, h - 10);
        g.moveTo(w - 8, h - 26);
        g.lineTo(w - 8, h - 10);
        g.stroke();
        g.font = '600 26px Bahnschrift, Consolas, sans-serif';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText('1 AU', w / 2, h / 2 - 6);
      },
      { w: 512, h: 96 }
    );
    const ruler = new THREE.Mesh(
      new THREE.PlaneGeometry(AU, AU * (96 / 512)),
      new THREE.MeshBasicMaterial({ map: rulerTex, transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false })
    );
    ruler.rotation.x = -Math.PI / 2;
    ruler.position.set(0, 0.062, 0.5);
    this.root.add(ruler);

    // —— 天体外观槽位 ——
    const sphere = new THREE.SphereGeometry(1, 48, 32);
    const haloTex = drawnTexture(drawHalo, { w: 256, h: 256 });
    this.tex = { gas: drawnTexture(drawGas, { w: 512, h: 256, wrap: true }), rock: drawnTexture(drawRock, { w: 512, h: 256, wrap: true }) };
    const hitGeo = new THREE.SphereGeometry(0.032, 12, 8);
    const hitMat = new THREE.MeshBasicMaterial({ visible: false });
    const ringGeo = new THREE.RingGeometry(0.8, 1, 40).rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0x6fe6ff).multiplyScalar(1.6), transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    for (let i = 0; i < MAX; i++) {
      const group = new THREE.Group();
      const pbrMat = mat.std({ color: 0xffffff, metalness: 0, roughness: 0.72, map: this.tex.gas });
      pbrMat.userData.shared = false;
      const pbr = new THREE.Mesh(sphere, pbrMat);
      pbr.castShadow = true;
      pbr.receiveShadow = true;
      const glowMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
      const glow = new THREE.Mesh(sphere, glowMat);
      const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: haloTex, color: 0xffffff, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }));
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.visible = false;
      group.add(pbr, glow, halo, ring);
      group.visible = false;
      this.root.add(group);
      const trail = new Trail({ max: 1000, color: 0x6fe6ff, width: 2.2, fade: true, minStep: 0.0035 });
      const arrow = new VectorArrow({ color: 0x6fe6ff, radius: 0.0032, headLength: 0.03, headRadius: 0.011 });
      this.root.add(trail.line, arrow.group);
      const hitPos = new THREE.Mesh(hitGeo, hitMat);
      const hitVel = new THREE.Mesh(hitGeo, hitMat);
      hitPos.visible = false;
      hitVel.visible = false;
      this.root.add(hitPos, hitVel);
      this.vis.push({ group, pbr, glow, halo, ring, trail, arrow, hitPos, hitVel });
    }

    // —— 引力势阱网格 ——
    const pos = new Float32Array(WELL_NV * 3);
    const col = new Float32Array(WELL_NV * 3);
    const uv = new Float32Array(WELL_NV * 2);
    for (let j = 0; j < WELL_N; j++) {
      for (let i = 0; i < WELL_N; i++) {
        const v = j * WELL_N + i;
        const gx = -WELL_HALF + (2 * WELL_HALF * i) / (WELL_N - 1);
        const gy = -WELL_HALF + (2 * WELL_HALF * j) / (WELL_N - 1);
        this._gx[v] = gx;
        this._gy[v] = gy;
        pos[v * 3] = gx * AU;
        pos[v * 3 + 1] = WELL_Y;
        pos[v * 3 + 2] = -gy * AU;
        uv[v * 2] = i / (WELL_N - 1);
        uv[v * 2 + 1] = j / (WELL_N - 1);
      }
    }
    const idx = [];
    for (let j = 0; j < WELL_N - 1; j++) {
      for (let i = 0; i < WELL_N - 1; i++) {
        const a = j * WELL_N + i;
        idx.push(a, a + WELL_N, a + 1, a + 1, a + WELL_N, a + WELL_N + 1);
      }
    }
    const wellGeo = new THREE.BufferGeometry();
    wellGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    wellGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    wellGeo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    wellGeo.setIndex(idx);
    const gridTex = drawnTexture(drawGrid, { w: 64, h: 64, wrap: true });
    gridTex.repeat.set(WELL_N - 1, WELL_N - 1);
    this.wellPos = pos;
    this.wellCol = col;
    this.wellGeo = wellGeo;
    this.well = new THREE.Mesh(
      wellGeo,
      new THREE.MeshBasicMaterial({ map: gridTex, vertexColors: true, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
    );
    this.well.frustumCulled = false;
    this.well.renderOrder = 1;
    this.root.add(this.well);

    // —— 开普勒面积扫掠 ——
    const MAXTRI = NSEC * (ARCN - 1) + ARCN;
    this.sectorPos = new Float32Array(MAXTRI * 9);
    this.sectorCol = new Float32Array(MAXTRI * 9);
    const secGeo = new THREE.BufferGeometry();
    secGeo.setAttribute('position', new THREE.BufferAttribute(this.sectorPos, 3));
    secGeo.setAttribute('color', new THREE.BufferAttribute(this.sectorCol, 3));
    secGeo.setDrawRange(0, 0);
    this.sectorGeo = secGeo;
    this.sectorMesh = new THREE.Mesh(
      secGeo,
      new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.34, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
    );
    this.sectorMesh.frustumCulled = false;
    this.sectorMesh.renderOrder = 1;
    this.root.add(this.sectorMesh);

    // —— 恒星光源（照亮行星）——
    this.starLight = new THREE.PointLight(0xfff0d8, 0.55, 0, 2);
    this.starLight.position.set(0, SYS_Y, 0);
    this.root.add(this.starLight);

    // —— 空间标签（≤6）——
    const L = this.ctx.labels;
    const at = (i, dy) => () => {
      const p = this.vis[i].group.position;
      return _w.set(p.x, p.y + dy + LAB.benchY, p.z);
    };
    this.labStar = L.add({ text: () => this._starText(), position: at(0, 0.075), color: 'amber', offset: [0, -6] });
    this.labA = L.add({ text: () => this._bodyText(this._lb[1]), position: () => at(this._lb[1], 0.04)(), color: 'cyan', cls: 'plain', offset: [0, -4] });
    this.labC = L.add({ text: () => this._bodyText(this._lb[2]), position: () => at(this._lb[2], 0.04)(), color: 'green', cls: 'plain', offset: [0, -4] });
    this.labR = L.add({ text: () => `r = ${this.trackEl().r.toFixed(2)} AU`, position: () => this._midWorld(), color: 'white', cls: 'plain', offset: [0, -4] });
    this.labOrbit = L.add({ text: () => this._orbitText(), position: () => _w.set(0, SYS_Y + 0.34 + LAB.benchY, 0), color: 'cyan', offset: [0, -6] });
    this.labB = L.add({ text: () => `B v = ${(this.compareEl().v * P.KMS).toFixed(1)} km/s`, position: () => at(this.bIdx >= 0 ? this.bIdx : 0, 0.03)(), color: 'magenta', cls: 'plain', offset: [0, -4] });
    this._labels = [this.labStar, this.labA, this.labC, this.labR, this.labOrbit, this.labB];
    this._lb = [0, 1, 2];

    // —— 拖拽：天体位置 / 速度箭头端点 ——
    for (let i = 0; i < MAX; i++) {
      const v = this.vis[i];
      const reg = (obj, kind) =>
        this.ctx.drag.add(obj, {
          plane: this.dragPlane,
          keepOffset: false,
          onStart: () => this._dragStart(i, kind),
          onDrag: (pt) => this._dragMove(i, kind, pt),
          onEnd: () => this._dragEnd(),
          onHover: (on) => {
            this._hover = on ? i : -1;
          },
        });
      reg(v.hitPos, 'pos');
      reg(v.hitVel, 'vel');
    }
  }

  // ------------------------------------------------------------------ 场景构建
  /** 按当前场景把天体写入物理系统，并记录探测器/行星/扫掠索引 */
  _buildScenario() {
    const q = this.params;
    const sys = this.sys;
    sys.clear();
    sys.soft = 0.005;
    const M = q.starMass;
    const list = [];
    const push = (kind, name, m, x, y, vx, vy, style, drag = true) => {
      list.push({ kind, name, m, x, y, vx, vy, style, drag });
      return list.length - 1;
    };
    // 探测器：位置由 r₀ / 方位角决定，速度由 v₀ / 发射角决定（φ = 0 沿切向，90° 沿径向向外）
    const probe = () => {
      const a = q.probePos * DEG;
      const v = q.probeV / P.KMS;
      const ph = q.probeAng * DEG;
      const vr = v * Math.sin(ph);
      const vt = v * Math.cos(ph);
      return push('probe', '探测器', PROBE_M, q.probeR * Math.cos(a), q.probeR * Math.sin(a), vr * Math.cos(a) - vt * Math.sin(a), vr * Math.sin(a) + vt * Math.cos(a), STYLE.probe);
    };
    // 行星：圆轨道（a 为到中心天体的距离；Mc 为中心天体总质量，双星场景需传入）
    const planet = (a, angDeg, m, Mc = M) => {
      const vv = Math.sqrt((P.G * (Mc + m)) / a);
      const th = angDeg * DEG;
      return push('planet', '行星', m, a * Math.cos(th), a * Math.sin(th), -vv * Math.sin(th), vv * Math.cos(th), STYLE.planet);
    };
    let probeIdx = -1;
    let planetIdx = -1;
    let ref = 0;
    let sweep = -1;
    switch (this.scenario) {
      case 'ellipse':
        push('star', '恒星', M, 0, 0, 0, 0, STYLE.star, false);
        probeIdx = probe();
        planetIdx = planet(2.2, 200, q.planetMass);
        sweep = probeIdx;
        break;
      case 'comet':
        push('star', '恒星', M, 0, 0, 0, 0, STYLE.star, false);
        probeIdx = probe();
        planetIdx = planet(2.0, 150, q.planetMass);
        sweep = probeIdx;
        break;
      case 'hohmann': {
        push('star', '恒星', M, 0, 0, 0, 0, STYLE.star, false);
        probeIdx = probe();
        // 行星相位：使探测器到达远日点（1.52 AU）时行星恰好在那里
        const tr = P.hohmann(P.G * M, q.probeR, 1.52);
        const Tp = P.keplerPeriod(P.G * (M + q.planetMass), 1.52);
        planetIdx = planet(1.52, q.probePos + 180 - 360 * (tr.time / Tp), q.planetMass);
        sweep = probeIdx;
        break;
      }
      case 'slingshot':
        push('star', '恒星', M, 0, 0, 0, 0, STYLE.star, false);
        probeIdx = probe();
        planetIdx = planet(P.SLINGSHOT.planetA, P.SLINGSHOT.planetAngle, q.planetMass);
        sweep = probeIdx;
        break;
      case 'lagrange':
        push('star', '恒星', M, 0, 0, 0, 0, STYLE.star, false);
        probeIdx = probe();
        planetIdx = planet(1.6, 0, q.planetMass);
        sweep = probeIdx;
        break;
      case 'three': {
        const F = P.FIGURE8;
        const m = M * F.mass;
        sys.soft = 0.002;
        push('star', '恒星 1', m, F.x1, F.y1, -F.v3x / 2, -F.v3y / 2, STYLE.star);
        push('star', '恒星 2', m, -F.x1, -F.y1, -F.v3x / 2, -F.v3y / 2, STYLE.star2);
        push('star', '恒星 3', m, 0, 0, F.v3x, F.v3y, STYLE.star3);
        ref = -1;
        break;
      }
      case 'binary': {
        const m2 = 0.7 * M;
        const d = 0.5;
        const Mt = M + m2;
        const vrel = Math.sqrt((P.G * Mt) / d);
        push('star', '恒星 A', M, (-d * m2) / Mt, 0, 0, (-vrel * m2) / Mt, STYLE.star);
        push('star', '恒星 B', m2, (d * M) / Mt, 0, 0, (vrel * M) / Mt, STYLE.star2);
        probeIdx = probe();
        planetIdx = planet(2.1, 200, q.planetMass, Mt);
        ref = -1;
        sweep = probeIdx;
        break;
      }
      default: // circle
        push('star', '恒星', M, 0, 0, 0, 0, STYLE.star, false);
        probeIdx = probe();
        planetIdx = planet(1.52, 120, q.planetMass);
        sweep = probeIdx;
    }
    // 对照探测器 B：始终占一个槽位（质量 0，不参与任何作用）
    let bIdx = -1;
    if (probeIdx >= 0) {
      const a = list[probeIdx];
      bIdx = push('probeB', '探测器 B', 0, a.x, a.y, a.vx * B_GAIN, a.vy * B_GAIN, STYLE.probeB, false);
    }
    // 写入物理系统并把质心归零
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      P.addBody(sys, b.m, b.x, b.y, b.vx, b.vy);
      this.bodies[i] = b;
    }
    for (let i = list.length; i < MAX; i++) this.bodies[i] = null;
    P.center(sys);
    this.probeIdx = probeIdx;
    this.planetIdx = planetIdx;
    this.bIdx = bIdx;
    this.refIdx = ref;
    this.sweepIdx = sweep;
    this.trackIdx = sweep >= 0 ? sweep : 1;
    this._lb = [0, probeIdx >= 0 ? probeIdx : 1, planetIdx >= 0 ? planetIdx : 2];
    // 参考系统：三体 8 字形的未受扰轨道
    this.refSys.clear();
    if (this.scenario === 'three') {
      const F = P.FIGURE8;
      const m = M * F.mass;
      P.addBody(this.refSys, m, F.x1, F.y1, -F.v3x / 2, -F.v3y / 2);
      P.addBody(this.refSys, m, -F.x1, -F.y1, -F.v3x / 2, -F.v3y / 2);
      P.addBody(this.refSys, m, 0, 0, F.v3x, F.v3y);
    }
  }

  /** 面积扫掠的时间间隔：取追踪天体当前周期的 1/12 */
  _sweepInterval() {
    const k = this.sweepIdx;
    if (k < 0) return 0;
    const el = P.elements(this.sys, k, this.refIdx, this._el);
    let T;
    if (el.e < 1 && el.a > 0 && isFinite(el.T)) T = el.T;
    else T = P.keplerPeriod(el.mu, Math.max(el.r, 0.05)); // 非束缚轨道：取当地圆轨道周期
    return Math.min(1.5, Math.max(0.004, T / 12));
  }

  /** 重新建立守恒量基准与扇形累加（初始化、拖拽结束时调用） */
  _rebase() {
    const s = this.state;
    s[X_E0] = P.energy(this.sys);
    s[X_S0] = P.energyScale(this.sys);
    s[X_DT] = this._sweepInterval();
    s[X_TS] = 0;
    s[X_AX] = 0;
    s[X_NSEC] = 0;
    s[X_NCUR] = 0;
    for (let i = 0; i < NSEC; i++) s[X_AREA + i] = 0;
    for (let i = 0; i < NSEC * ARCN * 2 + ARCN * 2; i++) s[X_ARC + i] = 0;
    s[X_FLY] = 0;
    s[X_EPS0] = 0;
    s[X_EPS1] = 0;
    const k = this.sweepIdx;
    if (k >= 0) {
      const r = this.refIdx;
      const rx = s[4 * k] - (r >= 0 ? s[4 * r] : 0);
      const ry = s[4 * k + 1] - (r >= 0 ? s[4 * r + 1] : 0);
      s[X_PX] = rx;
      s[X_PY] = ry;
      s[X_CUR] = rx;
      s[X_CUR + 1] = ry;
      s[X_NCUR] = 1;
    }
    if (this.probeIdx >= 0) s[X_EPS0] = P.elements(this.sys, this.probeIdx, 0, this._el).eps;
    if (this.planetIdx >= 0) {
      const p = 4 * this.planetIdx;
      s[X_RREF] = Math.hypot(s[p] - s[0], s[p + 1] - s[1]);
    }
  }

  _initState() {
    const s = this.state;
    s.fill(0);
    this._buildScenario();
    s[X_NB] = this.sys.n;
    s[X_KICK] = 0;
    s[X_DEV] = 0;
    s[X_T] = 0;
    this._rebase();
    this._applyBodies();
    this._applyVisibility();
  }

  _afterReset() {
    for (const v of this.vis) v.trail.reset();
  }

  _afterRestore() {
    // 轨迹与扇形弧线不在状态数组里，回溯后清空重画
    for (const v of this.vis) v.trail.reset();
  }

  /** 依据场景配置每个槽位的材质、尺寸与轨迹颜色 */
  _applyBodies() {
    for (let i = 0; i < MAX; i++) {
      const b = this.bodies[i];
      const v = this.vis[i];
      if (!b) continue;
      const st = b.style;
      v.pbr.visible = b.kind === 'planet';
      v.glow.visible = b.kind !== 'planet';
      v.halo.visible = b.kind === 'star';
      v.pbr.scale.setScalar(st.r);
      v.glow.scale.setScalar(st.r);
      v.halo.scale.setScalar(st.halo || 0.2);
      v.ring.scale.setScalar(Math.max(0.03, st.r * 2.4));
      if (b.kind === 'planet') {
        v.pbr.material.color.set(st.color);
        v.pbr.material.map = this.tex[st.tex] || null;
        v.pbr.material.needsUpdate = true;
      } else {
        v.glow.material.color.set(st.glow).multiplyScalar(st.k);
        v.halo.material.color.set(st.glow);
      }
      v.trail.baseColor.set(st.trail);
      v.arrow.setColor(st.trail, 1.6);
      v.hitPos.visible = false;
      v.hitVel.visible = false;
    }
    // 恒星光源跟随主星
    this.starLight.visible = !!this.bodies[0] && this.bodies[0].kind === 'star';
    this._applyVisibility();
  }

  /** 依据显示开关 / 对照开关刷新可见性（不破坏其他开关状态） */
  _applyVisibility() {
    const q = this.params;
    const cmp = !!q.compare;
    for (let i = 0; i < MAX; i++) {
      const b = this.bodies[i];
      const v = this.vis[i];
      const on = !!b && (b.kind !== 'probeB' || cmp);
      v.group.visible = on;
      v.trail.setVisible(on && this.show.trails);
      v.arrow.setVisible(on && this.show.vectors);
      v.hitPos.visible = on && b.drag;
      v.hitVel.visible = on && b.drag;
    }
    this.well.visible = !!q.well;
    this.sectorMesh.visible = !!q.sweep && this.sweepIdx >= 0;
    const L = this.show.labels;
    this.labStar.setVisible(L);
    this.labA.setVisible(L && !!this.bodies[this._lb[1]]);
    this.labC.setVisible(L && !!this.bodies[this._lb[2]]);
    this.labR.setVisible(L && this.sweepIdx >= 0);
    this.labOrbit.setVisible(L);
    this.labB.setVisible(L && cmp && this.bIdx >= 0);
  }

  _onCompare() {
    const s = this.state;
    if (this.bIdx >= 0 && this.probeIdx >= 0) {
      const a = 4 * this.probeIdx;
      const b = 4 * this.bIdx;
      s[b] = s[a];
      s[b + 1] = s[a + 1];
      s[b + 2] = s[a + 2] * B_GAIN;
      s[b + 3] = s[a + 3] * B_GAIN;
      this.prev.set(s);
      this.vis[this.bIdx].trail.reset();
    }
    this._applyVisibility();
  }

  // ------------------------------------------------------------------ 物理
  _step(h) {
    const s = this.state;
    const hy = h * this.params.rate; // 仿真秒 → 年
    if (!(hy > 0)) return;
    this.sys.step(hy);
    if (this.scenario === 'three') this.refSys.step(hy);
    s[X_T] += hy;

    // —— 对照探测器 B 关闭时跟随 A（质量为 0，不产生任何作用）——
    if (this.bIdx >= 0 && !this.params.compare) {
      const a = 4 * this.probeIdx;
      const b = 4 * this.bIdx;
      s[b] = s[a];
      s[b + 1] = s[a + 1];
      s[b + 2] = s[a + 2];
      s[b + 3] = s[a + 3];
    }

    // —— 开普勒面积扫掠：逐物理步累加 ½(r × Δr)，每 1/12 周期收成一个扇形 ——
    const k = this.sweepIdx;
    if (k >= 0 && s[X_DT] > 0) {
      const r = this.refIdx;
      const rx = s[4 * k] - (r >= 0 ? s[4 * r] : 0);
      const ry = s[4 * k + 1] - (r >= 0 ? s[4 * r + 1] : 0);
      s[X_AX] += 0.5 * (s[X_PX] * ry - s[X_PY] * rx);
      s[X_PX] = rx;
      s[X_PY] = ry;
      s[X_TS] += hy;
      let n = s[X_NCUR];
      if (n < ARCN && s[X_TS] >= (s[X_DT] * n) / (ARCN - 1)) {
        s[X_CUR + n * 2] = rx;
        s[X_CUR + n * 2 + 1] = ry;
        s[X_NCUR] = ++n;
      }
      if (s[X_TS] >= s[X_DT]) {
        if (n < ARCN) {
          s[X_CUR + n * 2] = rx;
          s[X_CUR + n * 2 + 1] = ry;
          s[X_NCUR] = ARCN;
        }
        const slot = s[X_NSEC] % NSEC;
        s[X_AREA + slot] = Math.abs(s[X_AX]);
        const base = X_ARC + slot * ARCN * 2;
        for (let j = 0; j < ARCN * 2; j++) s[base + j] = s[X_CUR + j];
        s[X_NSEC] += 1;
        s[X_CUR] = rx;
        s[X_CUR + 1] = ry;
        s[X_NCUR] = 1;
        s[X_TS] = 0;
        s[X_AX] = 0;
      }
    }

    // —— 引力弹弓：记录进入/离开行星作用范围前后的比机械能 ——
    const pi = this.planetIdx;
    const ki = this.probeIdx;
    if (pi >= 0 && ki >= 0 && s[X_FLY] < 2.5 && this.sys.m[pi] > 1e-4) {
      const m = this.sys.m;
      const rp = Math.hypot(s[4 * pi] - s[0], s[4 * pi + 1] - s[1]);
      const soi = P.sphereOfInfluence(rp, m[pi], m[0]);
      const d = Math.hypot(s[4 * ki] - s[4 * pi], s[4 * ki + 1] - s[4 * pi + 1]);
      const st = s[X_FLY];
      if (st < 0.5) {
        if (d < soi) s[X_FLY] = 1;
      } else if (st < 1.5) {
        if (d > soi) s[X_FLY] = 2;
      } else if (d > 2.5 * soi) {
        s[X_EPS1] = P.elements(this.sys, ki, 0, this._el).eps;
        s[X_FLY] = 3;
      }
    }

    // —— 三体：与未受扰参考轨道的偏差 ——
    if (this.scenario === 'three') {
      let dev = 0;
      for (let i = 0; i < 3; i++) {
        const dx = s[4 * i] - s[REF0 + 4 * i];
        const dy = s[4 * i + 1] - s[REF0 + 4 * i + 1];
        const d2 = dx * dx + dy * dy;
        if (d2 > dev) dev = d2;
      }
      s[X_DEV] = Math.sqrt(dev);
    }
  }

  // ------------------------------------------------------------------ 交互动作
  /** 把探测器初速度设为初始位置的圆轨道速度 */
  setCircular() {
    this._setSpeed((mu, r) => P.circularSpeed(mu, r), '圆轨道速度');
  }

  /** 把探测器初速度设为略高于逃逸速度（1.05 倍，确保 e > 1） */
  setEscape() {
    this._setSpeed((mu, r) => 1.05 * P.escapeSpeed(mu, r), '逃逸速度的 1.05 倍');
  }

  _setSpeed(fn, name) {
    if (this.probeIdx < 0) {
      this.ctx.ui.toast('当前场景没有探测器', 'warn');
      return;
    }
    // 按当前参数重建一次初始几何，取得探测器到恒星的精确初始距离
    this._buildScenario();
    const s = this.state;
    const k = 4 * this.probeIdx;
    const r = Math.hypot(s[k] - s[0], s[k + 1] - s[1]);
    if (!(r > 1e-6)) return;
    const mu = P.G * (this.sys.m[0] + this.sys.m[this.probeIdx]);
    const v = fn(mu, r) * P.KMS;
    this.setParam('probeV', v, { silent: true });
    this.setParam('probeAng', 0, { silent: true });
    this.ctx.app.reset();
    this.ctx.app.ui.refreshParams?.();
    this.ctx.ui.toast(`探测器初速度已设为${name}：v = ${v.toFixed(2)} km/s（r = ${r.toFixed(3)} AU）`, 'good');
  }

  /** 给第 3 个天体（8 字形中的恒星 3）施加速度扰动 */
  kick() {
    const s = this.state;
    const n = this.sys.n;
    if (!n) return;
    const i = Math.min(2, n - 1);
    const k = 1 + this.params.kick / 100;
    s[4 * i + 2] *= k;
    s[4 * i + 3] *= k;
    s[X_KICK] = 1;
    this.prev.set(s);
    this._rebase();
    const b = this.bodies[i];
    this.ctx.ui.toast(`已把「${b ? b.name : `天体 ${i + 1}`}」的速度提高 ${this.params.kick.toFixed(1)}%`, 'info');
  }

  clearTrails() {
    for (const v of this.vis) v.trail.reset();
  }

  // ------------------------------------------------------------------ 拖拽
  _dragStart(i, kind) {
    this._wasPaused = this.ctx.app.sim.paused;
    this.ctx.app.sim.paused = true;
    this._drag = { i, kind };
  }

  _dragMove(i, kind, pt) {
    const b = this.bodies[i];
    if (!b || !b.drag) return;
    const s = this.state;
    const p = this.prev;
    const k = 4 * i;
    if (kind === 'pos') {
      let px = pt.x / AU;
      let py = -pt.z / AU;
      const r = Math.hypot(px, py);
      const lim = Math.min(3.4, Math.max(0.25, r || 0.25));
      if (r < 1e-9) {
        px = lim;
        py = 0;
      } else {
        px *= lim / r;
        py *= lim / r;
      }
      s[k] = p[k] = px;
      s[k + 1] = p[k + 1] = py;
    } else {
      let vx = (pt.x - s[k] * AU) / V_SCALE;
      let vy = -(pt.z + s[k + 1] * AU) / V_SCALE;
      const sp = Math.hypot(vx, vy);
      if (sp > V_MAX) {
        vx *= V_MAX / sp;
        vy *= V_MAX / sp;
      }
      s[k + 2] = p[k + 2] = vx;
      s[k + 3] = p[k + 3] = vy;
    }
    // 对照探测器 B 跟随 A
    if (this.bIdx >= 0 && i === this.probeIdx) {
      const a = 4 * this.probeIdx;
      const c = 4 * this.bIdx;
      s[c] = p[c] = s[a];
      s[c + 1] = p[c + 1] = s[a + 1];
      s[c + 2] = p[c + 2] = s[a + 2] * B_GAIN;
      s[c + 3] = p[c + 3] = s[a + 3] * B_GAIN;
    }
    if (this.scenario === 'three' && kind === 'vel') s[X_KICK] = 1;
  }

  _dragEnd() {
    const d = this._drag;
    this._drag = null;
    this.ctx.app.sim.paused = this._wasPaused;
    if (d) {
      const b = this.bodies[d.i];
      if (b && d.i === this.probeIdx) {
        // 探测器：把拖拽结果写回"初始条件"参数并重置仿真
        const s = this.state;
        const k = 4 * d.i;
        const r = Math.hypot(s[k], s[k + 1]);
        const ux = r > 1e-9 ? s[k] / r : 1;
        const uy = r > 1e-9 ? s[k + 1] / r : 0;
        const vr = s[k + 2] * ux + s[k + 3] * uy;
        const vt = -s[k + 2] * uy + s[k + 3] * ux;
        this.setParam('probeR', r, { silent: true });
        this.setParam('probePos', Math.atan2(s[k + 1], s[k]) / DEG, { silent: true });
        this.setParam('probeV', Math.hypot(s[k + 2], s[k + 3]) * P.KMS, { silent: true });
        this.setParam('probeAng', Math.atan2(vr, vt) / DEG, { silent: true });
        this.ctx.app.reset();
        this.ctx.app.ui.refreshParams?.();
      } else {
        this._rebase();
      }
    }
    this.ctx.app.ui.syncTransport();
  }

  // ------------------------------------------------------------------ 物理量
  trackEl(out = this._el) {
    return P.elements(this.sys, this.trackIdx, this.refIdx, out);
  }

  /** 对照探测器 B 的轨道根数（未开启时返回 NaN） */
  compareEl() {
    if (this.bIdx < 0 || !this.params.compare) {
      this._elB.r = NaN;
      this._elB.v = NaN;
      return this._elB;
    }
    return P.elements(this.sys, this.bIdx, this.refIdx, this._elB);
  }

  /** 追踪天体的动能 / 势能 / 总能（km²/s²） */
  energyPart(which) {
    const el = this.trackEl();
    const T = 0.5 * el.v * el.v;
    const V = -el.mu / el.r;
    return (which === 0 ? T : which === 1 ? V : T + V) * P.KMS2;
  }

  energyError() {
    const s = this.state;
    const S = s[X_S0];
    if (!(S > 1e-12)) return 0;
    return Math.abs((P.energy(this.sys) - s[X_E0]) / S);
  }

  /** 第 i 个扇形的面积（i = 0 为最新完成的） */
  sectorArea(i) {
    const s = this.state;
    const seq = s[X_NSEC] - 1 - i;
    if (seq < 0) return 0;
    return s[X_AREA + (seq % NSEC)];
  }

  /** 最近 6 个扇形面积的相对离散度 (max − min) / mean */
  sectorDispersion() {
    let lo = Infinity;
    let hi = -Infinity;
    let sum = 0;
    for (let i = 0; i < NSEC; i++) {
      const a = this.sectorArea(i);
      if (!(a > 0)) return Infinity;
      if (a < lo) lo = a;
      if (a > hi) hi = a;
      sum += a;
    }
    const mean = sum / NSEC;
    return mean > 0 ? (hi - lo) / mean : Infinity;
  }

  /** 弹弓前后探测器在行星轨道半径处的速度（km/s） */
  flybySpeeds() {
    const s = this.state;
    if (s[X_FLY] < 2.5 || this.probeIdx < 0) return [NaN, NaN];
    const mu = P.G * (this.sys.m[this.probeIdx] + this.sys.m[0]);
    const rr = s[X_RREF];
    const a = 2 * (s[X_EPS0] + mu / rr);
    const b = 2 * (s[X_EPS1] + mu / rr);
    return [a > 0 ? Math.sqrt(a) * P.KMS : NaN, b > 0 ? Math.sqrt(b) * P.KMS : NaN];
  }

  flybyGain() {
    const [a, b] = this.flybySpeeds();
    if (!(a > 0) || !(b > 0)) return NaN;
    return b / a - 1;
  }

  // ------------------------------------------------------------------ 画面同步
  _midWorld() {
    const a = this.vis[this.trackIdx].group.position;
    if (this.refIdx < 0) return _w.set(a.x / 2, SYS_Y + 0.02 + LAB.benchY, a.z / 2); // 参考点为质心（原点）
    const b = this.vis[this.refIdx].group.position;
    return _w.set((a.x + b.x) / 2, SYS_Y + 0.02 + LAB.benchY, (a.z + b.z) / 2);
  }

  _starText() {
    const b = this.bodies[0];
    if (!b) return '';
    return `${b.name} · M = ${b.m.toFixed(3)} M☉`;
  }

  _bodyText(i) {
    const b = this.bodies[i];
    if (!b) return '';
    if (b.kind === 'planet') {
      const s = this.state;
      return `${b.name} · r = ${Math.hypot(s[4 * i] - s[0], s[4 * i + 1] - s[1]).toFixed(2)} AU`;
    }
    const s = this.state;
    const r = this.refIdx;
    const v = Math.hypot(s[4 * i + 2] - (r >= 0 ? s[4 * r + 2] : 0), s[4 * i + 3] - (r >= 0 ? s[4 * r + 3] : 0));
    return `${b.name} · v = ${(v * P.KMS).toFixed(1)} km/s`;
  }

  _orbitText() {
    const s = this.state;
    if (this.scenario === 'three') return `三体 8 字形 · 与参考轨道偏差 ${s[X_DEV].toFixed(3)} AU`;
    const el = this.trackEl();
    if (this.scenario === 'binary') return `双星系统 · 环双星轨道 e = ${el.e.toFixed(3)}`;
    if (!(el.e < 1)) return `逃逸轨道（双曲线）e = ${el.e.toFixed(3)}`;
    if (el.e < 0.02) return `圆轨道 e = ${el.e.toFixed(4)}`;
    return `椭圆轨道 e = ${el.e.toFixed(3)} · a = ${el.a.toFixed(2)} AU`;
  }

  /** 每帧在 CPU 上更新引力势阱网格：深度 ∝ −Σ mᵢ/√(r² + ε²) */
  _updateWell(alpha) {
    if (!this.well.visible) return;
    const n = this.sys.n;
    const m = this.sys.m;
    let nb = 0;
    for (let i = 0; i < n; i++) {
      if (m[i] < 1e-4) continue;
      this._wm[nb] = m[i];
      this._wx[nb] = this.s(4 * i, alpha);
      this._wy[nb] = this.s(4 * i + 1, alpha);
      nb++;
    }
    const pos = this.wellPos;
    const col = this.wellCol;
    const gx = this._gx;
    const gy = this._gy;
    const e2 = WELL_EPS * WELL_EPS;
    const wk = P.G * WELL_K;
    for (let v = 0; v < WELL_NV; v++) {
      const px = gx[v];
      const py = gy[v];
      let phi = 0;
      for (let b = 0; b < nb; b++) {
        const dx = px - this._wx[b];
        const dy = py - this._wy[b];
        phi += this._wm[b] / Math.sqrt(dx * dx + dy * dy + e2);
      }
      let d = phi * wk;
      if (d > WELL_MAX) d = WELL_MAX;
      pos[v * 3 + 1] = WELL_Y - d;
      const t = d / WELL_MAX;
      col[v * 3] = 0.14 + 0.86 * t;
      col[v * 3 + 1] = 0.55 + 0.35 * t;
      col[v * 3 + 2] = 1.0 - 0.3 * t;
    }
    this.wellGeo.attributes.position.needsUpdate = true;
    this.wellGeo.attributes.color.needsUpdate = true;
  }

  /** 重画面积扫掠的扇形（三角形扇面：参考点 + 弧线相邻两点） */
  _updateSectors(alpha) {
    const s = this.state;
    const k = this.sweepIdx;
    if (!this.sectorMesh.visible || k < 0) {
      this.sectorGeo.setDrawRange(0, 0);
      return;
    }
    const r = this.refIdx;
    const ox = (r >= 0 ? this.s(4 * r, alpha) : 0) * AU;
    const oz = -(r >= 0 ? this.s(4 * r + 1, alpha) : 0) * AU;
    const y = SYS_Y - 0.004;
    const pos = this.sectorPos;
    const col = this.sectorCol;
    let n = 0;
    const tri = (ax, ay, bx, by, c) => {
      const o = n * 9;
      pos[o] = ox;
      pos[o + 1] = y;
      pos[o + 2] = oz;
      pos[o + 3] = ox + ax * AU;
      pos[o + 4] = y;
      pos[o + 5] = oz - ay * AU;
      pos[o + 6] = ox + bx * AU;
      pos[o + 7] = y;
      pos[o + 8] = oz - by * AU;
      for (let j = 0; j < 3; j++) {
        col[o + j * 3] = c[0];
        col[o + j * 3 + 1] = c[1];
        col[o + j * 3 + 2] = c[2];
      }
      n++;
    };
    const done = Math.min(NSEC, s[X_NSEC]);
    for (let j = 0; j < done; j++) {
      const seq = s[X_NSEC] - 1 - j;
      const base = X_ARC + (seq % NSEC) * ARCN * 2;
      const c = seq % 2 === 0 ? COL_A : COL_B;
      for (let p = 0; p < ARCN - 1; p++) tri(s[base + p * 2], s[base + p * 2 + 1], s[base + p * 2 + 2], s[base + p * 2 + 3], c);
    }
    // 正在扫掠的扇形：已采样的弧线点 + 追踪天体的实时位置
    const nc = s[X_NCUR];
    if (nc >= 1) {
      const lx = this.s(4 * k, alpha) - (r >= 0 ? this.s(4 * r, alpha) : 0);
      const ly = this.s(4 * k + 1, alpha) - (r >= 0 ? this.s(4 * r + 1, alpha) : 0);
      const c = s[X_NSEC] % 2 === 0 ? COL_A : COL_B;
      for (let p = 0; p < nc - 1; p++) tri(s[X_CUR + p * 2], s[X_CUR + p * 2 + 1], s[X_CUR + p * 2 + 2], s[X_CUR + p * 2 + 3], c);
      tri(s[X_CUR + (nc - 1) * 2], s[X_CUR + (nc - 1) * 2 + 1], lx, ly, c);
    }
    this.sectorGeo.setDrawRange(0, n * 3);
    this.sectorGeo.attributes.position.needsUpdate = true;
    this.sectorGeo.attributes.color.needsUpdate = true;
  }

  sync(alpha) {
    const n = this.sys.n;
    for (let i = 0; i < MAX; i++) {
      const b = this.bodies[i];
      const v = this.vis[i];
      if (!b || i >= n) continue;
      const x = this.s(4 * i, alpha) * AU;
      const z = -this.s(4 * i + 1, alpha) * AU;
      const vx = this.s(4 * i + 2, alpha);
      const vy = this.s(4 * i + 3, alpha);
      v.group.position.set(x, SYS_Y, z);
      v.ring.visible = this._hover === i;
      v.trail._push(x, SYS_Y, z);
      v.trail.update();
      _v.set(vx * V_SCALE, 0, -vy * V_SCALE);
      v.arrow.set(v.group.position, _v);
      if (b.drag) {
        v.hitPos.position.set(x, SYS_Y, z);
        v.hitVel.position.set(x + vx * V_SCALE, SYS_Y, z - vy * V_SCALE);
      }
    }
    const s0 = this.vis[0].group.position;
    this.starLight.position.set(s0.x, SYS_Y, s0.z);
    this._updateWell(alpha);
    this._updateSectors(alpha);
  }

  // ------------------------------------------------------------------ 读数与导出
  readouts() {
    const s = this.state;
    const el = this.trackEl();
    const err = this.energyError();
    const disp = s[X_NSEC] >= NSEC ? this.sectorDispersion() : NaN;
    const out = [
      { label: '半长轴 a', value: fmtNum(el.a, 4), unit: 'AU' },
      { label: '偏心率 e', value: el.e.toFixed(4), tone: el.e < 1 ? 'good' : 'warn' },
      { label: '周期 T', value: isFinite(el.T) ? el.T.toFixed(3) : '—', unit: '年' },
      { label: '瞬时速度 v', value: (el.v * P.KMS).toFixed(2), unit: 'km/s' },
      { label: '日心距离 r', value: el.r.toFixed(3), unit: 'AU' },
      { label: '比机械能 ε', value: (el.eps * P.KMS2).toFixed(2), unit: 'km²/s²' },
      { label: '比角动量 h', value: el.h.toFixed(3), unit: 'AU²/yr' },
      { label: '能量相对误差', value: sciHtml(err, 1), html: true, tone: err < 1e-6 ? 'good' : 'warn' },
      { label: '仿真时间', value: s[X_T].toFixed(3), unit: '年' },
      { label: '扇形面积离散度', value: isFinite(disp) ? (disp * 100).toFixed(4) : '—', unit: '%', tone: isFinite(disp) && disp < 0.01 ? 'good' : '' },
    ];
    if (this.scenario === 'three') {
      out.push({ label: '与参考轨道偏差', value: s[X_DEV].toFixed(3), unit: 'AU', tone: s[X_DEV] > 1 ? 'warn' : '' });
    } else if (this.planetIdx >= 0 && this.probeIdx >= 0) {
      const sp = this.flybySpeeds();
      const g = this.flybyGain();
      out.push({
        label: '弹弓速度增益',
        value: isFinite(g) ? `${sp[0].toFixed(1)}→${sp[1].toFixed(1)}` : '—',
        unit: isFinite(g) ? `km/s (+${(g * 100).toFixed(0)}%)` : '',
        tone: isFinite(g) && g > 0.2 ? 'good' : '',
      });
    }
    return out;
  }

  series() {
    const el = this.trackEl();
    const s = this.state;
    return {
      t_yr: s[X_T],
      r_AU: el.r,
      v_kms: el.v * P.KMS,
      vr_kms: el.vr * P.KMS,
      vt_kms: el.vt * P.KMS,
      a_AU: el.a,
      e: el.e,
      T_yr: el.T,
      eps: el.eps * P.KMS2,
      h: el.h,
      E_err: this.energyError(),
      area: this.sectorArea(0),
      dev_AU: s[X_DEV],
    };
  }

  onShowChange() {
    this._applyVisibility();
  }
}

export function create(ctx) {
  return new OrbitExperiment(ctx);
}
