// ============================================================================
// 实验 · 迈克尔逊干涉仪
// 传统教具难以呈现：光程差如何决定条纹、动镜移动时条纹的连续涌出、
// 等倾环纹（Haidinger 环）与等厚直条纹的过渡，以及由条纹移动数反推波长与折射率
//   · 物理内核：src/experiments/michelson/physics.js
//   · 画面：光学平台上的黑色阳极氧化底板 + 激光器 / 扩束镜 / 分束板 / 补偿板 /
//           固定镜 / 千分尺位移台上的动镜 / 气体室 / 观察透镜 / 毛玻璃观察屏（着色器实时条纹）
// ============================================================================
import * as THREE from 'three';
import { Experiment, sci } from '../../core/experiment.js';
import { LinePlot, CustomPlot, PALETTE, niceTicks } from '../../core/plotting.js';
import { VectorArrow } from '../../core/interact.js';
import { drawnTexture } from '../../core/textures.js';
import { LAB } from '../../core/environment.js';
import { tubeCable, placeAlongX } from '../../core/props.js';
import * as P from './physics.js';

export const meta = {
  id: 'michelson',
  name: '迈克尔逊干涉仪',
  en: 'MICHELSON INTERFEROMETER',
  tagline: '光程差、干涉条纹与波长测量',
};

// —— 器材尺寸（米，root 局部坐标：y = 0 为实验台面）——
const Y0 = 0.13; // 光轴离台面高度
const BASE_T = 0.02; // 黑色阳极氧化底板厚度
const X_LASER0 = -0.52; // 激光器尾端
const X_LASER1 = -0.29; // 激光器出光端
const X_EXP = -0.2; // 扩束镜
const X_COMP = 0.09; // 补偿板
const X_M2 = 0.36; // 动镜镜面（d = 0 时的位置）
const Z_M1 = 0.28; // 固定镜镜面
const Z_CELL0 = 0.075; // 气体室前端
const Z_CELL1 = 0.215; // 气体室后端
const Z_LENS = -0.25; // 观察透镜
const Z_SCREEN = -0.34; // 观察屏
const SCREEN_HALF = 0.03; // 屏半宽（物理尺寸）
const SCREEN_W = 0.11; // 屏在场景中的宽度（物理尺寸 SCREEN_HALF 的显示放大）
const D_VIS = 15; // 动镜位移在画面中的放大倍数（2 mm → 30 mm）
const CELL_OUT = 0.085; // 气体室移出光路的横向距离
const COMP_OUT = 0.08; // 补偿板移出光路的距离
const D_MIN = -0.05; // 动镜行程下限 (mm)
const D_MAX = 2; // 动镜行程上限 (mm)
const NP = 48; // N–d 记录点数
const TAU_STAGE = 0.12; // 位移台跟随设定值的时间常数 (s)
const TAU_GAS = 0.35; // 气体室充气/抽气的时间常数 (s)
const TAU_MECH = 0.18; // 机械件滑动的时间常数 (s)
const K_DRAG_D = 8; // 拖拽动镜：米 → 毫米
const K_DRAG_FINE = 4000; // 拖拽千分尺旋钮：米 → 纳米

// —— 状态量索引（Float64Array）——
const D_ACT = 0; // 动镜实际位移（含微调，米）
const N_ACT = 1; // 气体室实际折射率（未插入光路时为 1）
const CELL_K = 2; // 气体室位置：0 在光路中 / 1 已移出
const COMP_K = 3; // 补偿板位置：0 在光路中 / 1 已移出
const SCAN = 4; // 自动扫描方向：0 停止，+1 / −1
const CYC_D = 5; // 动镜累计条纹数（连续值，带符号）
const D0 = 6; // 测量起点：动镜位移 (m)
const N_D = 7; // 已数过的整数条纹数（动镜）
const N_C = 8; // 已数过的整数条纹数（气体室，相对真空）
const N_PT = 9; // N–d 记录点数
const N_PMAX = 10; // 已记录的最大整数条纹数
const PT_D = 11; // 记录点：动镜位移 (m)
const PT_N = PT_D + NP; // 记录点：条纹数
const N_STATE = PT_D + NP * 2;

const _w = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _v = new THREE.Vector3();

/** 自发光小屏：按 key 变化动态重绘 */
function makeScreen(w, h, width, height) {
  const tex = drawnTexture(
    (g, cw, ch) => {
      g.fillStyle = '#02060a';
      g.fillRect(0, 0, cw, ch);
    },
    { w, h }
  );
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(1.2, 1.2, 1.2) }));
  return { mesh, tex, g: tex.image.getContext('2d'), w, h, key: '' };
}

function paint(scr, key, fn) {
  if (scr.key === key) return;
  scr.key = key;
  fn(scr.g, scr.w, scr.h);
  scr.tex.needsUpdate = true;
}

/** 示波读数屏：左侧数值 + 右侧波形 */
function drawScope(g, w, h, title, big, unit, trace, n, head, color) {
  g.fillStyle = '#02060a';
  g.fillRect(0, 0, w, h);
  g.strokeStyle = 'rgba(111,230,255,0.28)';
  g.lineWidth = 2;
  g.strokeRect(3, 3, w - 6, h - 6);
  g.textBaseline = 'middle';
  g.textAlign = 'left';
  g.fillStyle = 'rgba(190,225,245,0.72)';
  g.font = '600 16px Bahnschrift, "Microsoft YaHei UI", sans-serif';
  g.fillText(title, 10, 19);
  g.fillStyle = color;
  g.font = '600 30px Bahnschrift, Consolas, monospace';
  g.fillText(big, 10, h * 0.6);
  g.fillStyle = 'rgba(190,225,245,0.55)';
  g.font = '600 14px Bahnschrift, Consolas, sans-serif';
  g.fillText(unit, 10, h - 13);
  // 波形区
  const x0 = w * 0.42;
  const pw = w - x0 - 12;
  const y0 = 30;
  const ph = h - y0 - 12;
  g.strokeStyle = 'rgba(120,220,255,0.12)';
  g.lineWidth = 1;
  for (let i = 0; i <= 2; i++) {
    const y = y0 + (ph * i) / 2;
    g.beginPath();
    g.moveTo(x0, y + 0.5);
    g.lineTo(x0 + pw, y + 0.5);
    g.stroke();
  }
  if (n > 1) {
    const len = trace.length;
    g.strokeStyle = color;
    g.lineWidth = 2;
    g.shadowColor = color;
    g.shadowBlur = 5;
    g.beginPath();
    for (let k = 0; k < n; k++) {
      const i = (head - n + k + len * 2) % len;
      const x = x0 + (pw * k) / (len - 1);
      const y = y0 + ph * (1 - Math.min(1, Math.max(0, trace[i])));
      if (k === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.stroke();
    g.shadowBlur = 0;
  }
}

/** 千分尺刻度筒贴图 */
function drawMicrometer(g, w, h) {
  g.fillStyle = '#b9bfc6';
  g.fillRect(0, 0, w, h);
  g.strokeStyle = '#14171b';
  g.fillStyle = '#14171b';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = '600 18px Bahnschrift, Consolas, sans-serif';
  for (let k = 0; k <= 40; k++) {
    const x = (k / 40) * w;
    const long = k % 5 === 0;
    g.lineWidth = long ? 2.5 : 1.5;
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x, long ? h * 0.42 : h * 0.26);
    g.stroke();
    if (k % 10 === 0) g.fillText(String(k / 10), x, h * 0.68);
  }
}

// —— 观察屏着色器：实时绘制干涉条纹（等倾环 / 等厚直条纹，带解析抗锯齿）——
const ScreenShader = {
  uniforms: {
    uPhase0: { value: 0 }, // 中心相位（已对 2π 取模）
    uK: { value: 0 }, // 2π·Δ/λ
    uWedge: { value: 0 }, // 2π·2α/λ（rad/m）
    uV: { value: 1 }, // 可见度
    uI0: { value: 1 }, // 峰值强度
    uGain: { value: 1.1 }, // 显示增益（克制，避免过曝）
    uHalf: { value: SCREEN_HALF }, // 屏半宽 (m)
    uF: { value: 0.3 }, // 观察透镜焦距 (m)
    uPx: { value: 3e-4 }, // 一个像素对应的屏上尺寸 (m)
    uColor: { value: new THREE.Color(1, 0.15, 0.05) },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: /* glsl */ `
    uniform float uPhase0;
    uniform float uK;
    uniform float uWedge;
    uniform float uV;
    uniform float uI0;
    uniform float uGain;
    uniform float uHalf;
    uniform float uF;
    uniform float uPx;
    uniform vec3 uColor;
    varying vec2 vUv;
    void main() {
      vec2 p = (vUv - 0.5) * 2.0 * uHalf;      // 屏上坐标 (m)
      float r2 = dot(p, p);
      float c = 1.0 / sqrt(1.0 + r2 / (uF * uF)); // cosθ（等倾修正）
      float ph = uPhase0 + uK * (c - 1.0) + uWedge * p.x;
      // 相位梯度 → 像素内的相位变化量，用于解析抗锯齿（条纹过密时自动退化为平均亮度）
      float gr = uK * (sqrt(r2) / (uF * uF)) * c * c * c;
      float g = sqrt(gr * gr + uWedge * uWedge);
      float d = g * uPx;
      float att = d > 1e-3 ? max(0.0, sin(0.5 * d) / (0.5 * d)) : 1.0;
      float I = 0.5 * uI0 * (1.0 + uV * att * cos(ph));
      float env = exp(-r2 / (2.0 * 0.62 * 0.62 * uHalf * uHalf)); // 光斑包络
      vec3 col = vec3(0.010, 0.014, 0.018) + uColor * (I * uGain * env);
      gl_FragColor = vec4(col, 1.0);
    }`,
};

export class MichelsonExperiment extends Experiment {
  constructor(ctx) {
    super(ctx);
    Object.assign(this, meta);
    this.physicsDt = 1 / 240; // 固定步长：位移台与充气弛豫都稳定
    this.historyInterval = 1 / 60;
    this.sampleInterval = 1 / 120;
    this.camera = { position: [0.46, 1.62, 1.52], target: [0, 1.08, -0.05] };
    this.activePreset = 'rings';
    this._labels = [];
    this._arrows = [];
    this._trace = new Float32Array(240); // 光电探测器波形（最近 2 秒）
    this._traceN = 0;
    this._traceHead = 0;
    this._scrAcc = 0;
    this._dDirty = false;
    this._cellDrag = 0;
    this._wasPaused = false;
    this._sh = {};
    this._rgb = [1, 0, 0];
    this.p = { d: 0, n: 1, L: 0, alpha: 0, lambda: P.LAMBDA_HENE, f: 0.3, V: 1, I0: 1 };
    this.tips = [
      '拖拽动镜滑台或千分尺旋钮：动镜沿光轴移动，屏上条纹连续涌出或陷入中心。',
      '把倾角 α 调到 40 μrad 以上、动镜位移 d 调回 0 附近：同心环纹变成平直的等厚条纹。',
      '点击"自动扫描动镜"：中心强度按 cos² 规律明暗交替，数一数一共移动了多少条条纹。',
      '打开"气体室"并把折射率 n 从 1 调大：条纹移动数 N = 2(n−1)L/λ，可由此反推折射率。',
      '关掉"补偿板"：两束光穿过玻璃板的次数不同（3 次与 1 次），吸收不同，条纹可见度下降。',
      '把波长换成 532 nm：环纹变密——同样的动镜位移，条纹移动数更多。',
      '把观察透镜焦距 f 调大：环纹半径按 r = f·tanθ 放大，屏上能看到的环数减少。',
    ];
  }

  // ------------------------------------------------------------------ 参数
  defineParams() {
    return [
      { key: 'lambda', label: '激光波长 λ', unit: 'nm', min: 400, max: 700, step: 0.1, value: 632.8, group: '光源 · SOURCE', hint: '默认 632.8 nm（He-Ne 激光）', onChange: () => this._onLambda() },
      { key: 'd', label: '动镜位移 d', unit: 'mm', min: D_MIN, max: D_MAX, step: 0.001, value: 0.5, group: '干涉仪 · INTERFEROMETER', hint: '也可直接拖拽动镜滑台' },
      { key: 'fine', label: '动镜微调 δ', unit: 'nm', min: -500, max: 500, step: 1, value: 0, group: '干涉仪 · INTERFEROMETER', hint: '千分尺微分筒：也可拖拽旋钮' },
      { key: 'alpha', label: '镜面倾角 α', unit: 'μrad', min: -300, max: 300, step: 1, value: 0, group: '干涉仪 · INTERFEROMETER', hint: '两镜不严格垂直 → 等厚直条纹' },
      { key: 'f', label: '观察透镜焦距 f', unit: 'mm', min: 100, max: 500, step: 5, value: 300, group: '干涉仪 · INTERFEROMETER', hint: '环半径 r = f·tanθ' },
      { key: 'R', label: '分束比 R', min: 0.2, max: 0.8, step: 0.01, value: 0.5, group: '干涉仪 · INTERFEROMETER', hint: '只影响屏上总亮度' },
      { key: 'A', label: '玻璃板单次吸收 A', min: 0, max: 0.5, step: 0.01, value: 0.05, group: '干涉仪 · INTERFEROMETER', hint: '与补偿板共同决定可见度' },
      { key: 'comp', label: '补偿板（装入光路）', type: 'toggle', value: true, group: '干涉仪 · INTERFEROMETER', hint: '使两束光穿过玻璃板的次数相同', onChange: () => this._applyColor() },
      { key: 'cell', label: '气体室（插入光路）', type: 'toggle', value: false, group: '气体室 · GAS CELL', hint: '也可直接拖拽气体室' },
      { key: 'n', label: '气体室折射率 n', min: 1, max: 1.5, step: 0.0001, value: 1.0003, group: '气体室 · GAS CELL', hint: '1.0003 为空气，1.0000 为真空' },
      { key: 'L', label: '气体室长度 L', unit: 'mm', min: 20, max: 200, step: 5, value: 100, group: '气体室 · GAS CELL' },
      { key: 'scan', label: '自动扫描动镜', type: 'toggle', value: false, group: '扫描 · SCAN', hint: '匀速推动动镜，条纹连续移动', onChange: (v) => this._onScan(v) },
      { key: 'vscan', label: '扫描速度', unit: 'µm/s', min: 0.05, max: 5, step: 0.05, value: 1, group: '扫描 · SCAN', hint: '1 µm/s ≈ 3.2 条/秒（632.8 nm）' },
    ];
  }

  _set(o) {
    for (const [k, v] of Object.entries(o)) this.params[k] = v;
  }

  _onLambda() {
    // 波长改变后条纹计数不再有意义：清零重测
    this.resetMeasure(true);
    this._applyColor();
  }

  _onScan(on) {
    if (on) this._startScan();
    else this.state[SCAN] = 0;
  }

  definePresets() {
    const base = { lambda: 632.8, d: 0.5, fine: 0, alpha: 0, f: 300, R: 0.5, A: 0.05, comp: true, cell: false, n: 1.0003, L: 100, scan: false, vscan: 1 };
    return [
      { id: 'rings', name: '等倾环纹', desc: '两镜严格垂直（α = 0）、动镜位移 d = 0.5 mm：屏上出现同心圆环（Haidinger 环），越靠外越密。', apply: (e) => e._set({ ...base }) },
      { id: 'wedge', name: '等厚直条纹', desc: 'd ≈ 0、倾角 α = 60 μrad：光程差随屏上位置线性变化，条纹变成平行直条纹，间距 λ/(2α) ≈ 5.3 mm。', apply: (e) => e._set({ ...base, d: 0.001, alpha: 60 }) },
      { id: 'wave', name: '测波长', desc: '动镜自动匀速扫描：每移动 λ/2 就有一条条纹涌出中心，数出条纹移动数 N 即可由 λ = 2Δd/N 反推波长。', apply: (e) => e._set({ ...base, d: 0.02, scan: true, vscan: 1 }) },
      { id: 'gas', name: '测气体折射率', desc: '气体室已插入光路且抽成真空（n = 1）：把折射率调大，条纹移动数 N = 2(n−1)L/λ，可反推折射率。', apply: (e) => e._set({ ...base, d: 0.3, cell: true, n: 1 }) },
      { id: 'green', name: '短波长对比', desc: '换成 532 nm 绿光：同样的动镜位移，条纹移动数变为 632.8/532 ≈ 1.19 倍，环纹更密。', apply: (e) => e._set({ ...base, lambda: 532 }) },
      { id: 'nocomp', name: '去掉补偿板', desc: '拆掉补偿板：两束光分别穿过玻璃板 3 次与 1 次，吸收不同，条纹可见度 V 明显下降（亮纹不再那么亮）。', apply: (e) => e._set({ ...base, comp: false, A: 0.3 }) },
    ];
  }

  defineActions() {
    return [
      { id: 'scan', label: '自动扫描动镜', primary: true, hint: '匀速推动动镜，条纹连续移动并计数', run: (e) => e.toggleScan() },
      { id: 'zero', label: '测量清零', hint: '把条纹计数与 N–d 记录点清零', run: (e) => e.resetMeasure() },
      { id: 'cell', label: '气体室 插入/移出', hint: '也可直接拖拽气体室', run: (e) => e.setParam('cell', !e.params.cell) },
      { id: 'align', label: '倾角归零', hint: '把镜面倾角 α 调回 0（恢复等倾环纹）', run: (e) => e.setParam('alpha', 0) },
    ];
  }

  defineTasks() {
    return [
      {
        id: 'wave',
        title: '测激光波长',
        prompt: '移动动镜使中心条纹移动 80 条以上，用 λ = 2Δd/N 反推波长，与真实波长的偏差须小于 2%。',
        hint: '点击"自动扫描动镜"（或直接拖拽动镜滑台 / 千分尺旋钮），观察屏上条纹连续涌出；右侧"N–d 直线"的斜率就是 2/λ。',
        explain: '动镜每移动 λ/2，屏中心就有一条亮纹涌出或陷入。条纹移动数 N = 2Δd/λ 只取决于位移与波长，因此数出 N、量出 Δd 就能反推波长——这就是迈克尔逊干涉仪测量光波长的原理。',
        check: (e) => {
          const s = e.state;
          const dAbs = Math.abs(s[D_ACT] - s[D0]);
          const N = s[N_D];
          const lam = e.params.lambda;
          const lamM = N > 0 ? P.wavelengthFromCount(N, dAbs) * 1e9 : NaN;
          const dev = N > 0 ? Math.abs(lamM / lam - 1) : 1;
          return {
            done: N >= 80 && dev < 0.02,
            progress: Math.min(0.6, N / 80) + (N >= 80 && dev < 0.02 ? 0.4 : 0),
            note: N > 0 ? `Δd = ${(dAbs * 1e6).toFixed(2)} μm · N = ${N} 条 · λ测 = ${lamM.toFixed(2)} nm · 偏差 ${(dev * 100).toFixed(2)}%` : '尚未移动动镜',
          };
        },
      },
      {
        id: 'gas',
        title: '测气体折射率',
        prompt: '把气体室插入光路（起点 n = 1），改变折射率使中心条纹移动 40 条以上，用 n = 1 + Nλ/(2L) 反推，与设定值的偏差须小于 3%。',
        hint: '点击"测气体折射率"预设（气体室已插入、n = 1），再把折射率 n 调大；也可直接拖拽气体室把它移出 / 插入光路。',
        explain: '气体室使该臂的光程增加 2(n−1)L（光往返各穿过一次），条纹移动数 N = 2(n−1)L/λ。已知 λ 与 L，数出 N 就能反推折射率。空气的 n − 1 ≈ 3×10⁻⁴，100 mm 长的气室在 632.8 nm 下约移动 95 条条纹。',
        check: (e) => {
          const s = e.state;
          const q = e.params;
          const N = s[N_C];
          const nTrue = s[N_ACT];
          const nM = N > 0 ? P.refractiveIndexFromCount(N, q.lambda * 1e-9, q.L * 1e-3) : 1;
          const settled = Math.abs(nTrue - (q.cell ? q.n : 1)) < 2e-6;
          const dev = nTrue > 1 + 1e-9 ? Math.abs(nM - nTrue) / (nTrue - 1) : 1;
          const ok = q.cell && N >= 40 && settled && dev < 0.03;
          return {
            done: ok,
            progress: (q.cell ? 0.2 : 0) + Math.min(0.5, N / 80) + (ok ? 0.3 : 0),
            note: !q.cell ? '气体室未插入光路' : `N = ${N} 条 · n测 = ${nM.toFixed(5)} · 设定 ${nTrue.toFixed(5)} · 偏差 ${(dev * 100).toFixed(2)}%${settled ? '' : ' · 充气中'}`,
          };
        },
      },
      {
        id: 'wedge',
        title: '调出等厚直条纹',
        prompt: '让屏上出现至少 3 条平直的等厚条纹：给动镜一个微小倾角 α，并让动镜位移 d 足够小（环纹项可以忽略）。',
        hint: '点击"等厚直条纹"预设，或把 d 调到 0.005 mm 以下、α 调到 40 μrad 以上。',
        explain: '两镜不严格垂直时，两束光之间存在一个等效楔角 α，光程差随屏上位置线性变化：Δ(x) = 2d + 2αx，于是出现等间距的直条纹，间距 λ/(2α)。α 越大条纹越密。',
        check: (e) => {
          const p = e.p;
          const sp = P.wedgeFringeSpacing(p.alpha, p.lambda);
          const cnt = Number.isFinite(sp) ? (2 * SCREEN_HALF) / sp : 0;
          const st = P.straightness(p, SCREEN_HALF, 16);
          const ok = cnt >= 3 && st < 0.2;
          return {
            done: ok,
            progress: Math.min(0.5, cnt / 6) + (st < 0.2 ? 0.5 : 0),
            note: `屏上约 ${cnt.toFixed(1)} 条条纹 · 直条纹度 ${st.toFixed(3)}（0 为完全平直）`,
          };
        },
      },
      {
        id: 'bright',
        title: '让中心成为亮纹',
        prompt: '调节动镜位移 d（或气体室折射率 n），使屏中心为亮纹：Δ = mλ（偏差小于 0.05 个条纹）。',
        hint: '用"动镜微调 δ"滑块或拖拽千分尺旋钮做精细调节；看右侧"中心强度"读数接近 1。',
        explain: '屏中心的光程差 Δ = 2d + 2(n−1)L。Δ 为波长的整数倍时两束光同相叠加，中心最亮；Δ 为半波长的奇数倍时反相相消，中心最暗。',
        check: (e) => {
          const p = e.p;
          const m = P.fringeOrder(2 * p.d + 2 * (p.n - 1) * p.L, p.lambda);
          const dev = Math.abs(m - Math.round(m));
          return { done: dev < 0.05, progress: Math.max(0, 1 - dev / 0.25), note: `m = ${m.toFixed(3)} · 距最近亮纹 ${dev.toFixed(3)} 条` };
        },
      },
      {
        id: 'dark',
        title: '让中心成为暗纹',
        prompt: '调节动镜位移 d（或气体室折射率 n），使屏中心为暗纹：Δ = (m + ½)λ（偏差小于 0.05 个条纹）。',
        hint: '在"中心强度–动镜位移"图中把工作点移到波谷；用"动镜微调 δ"可以精确到位。',
        explain: '暗纹条件 Δ = (m + ½)λ：两束光的光程差恰为半个波长的奇数倍，相位相反。若两束光强完全相等，暗纹中心强度为 0；可见度 V < 1 时暗纹不会全黑。',
        check: (e) => {
          const p = e.p;
          const m = P.fringeOrder(2 * p.d + 2 * (p.n - 1) * p.L, p.lambda) - 0.5;
          const dev = Math.abs(m - Math.round(m));
          return { done: dev < 0.05, progress: Math.max(0, 1 - dev / 0.25), note: `m + ½ = ${(m + 0.5).toFixed(3)} · 距最近暗纹 ${dev.toFixed(3)} 条` };
        },
      },
      {
        id: 'rings',
        title: '调出等倾环纹',
        prompt: '把倾角 α 归零并让动镜位移足够大，使屏上出现 3 个以上的同心亮环（Haidinger 环）。',
        hint: '点击"等倾环纹"预设，或把 α 调到 0、d 调到 0.2 mm 以上。',
        explain: '两镜严格垂直时，同一出射角 θ 的光具有相同的光程差 Δ·cosθ，等光程差的轨迹是同心圆——这就是等倾干涉。d 越大，环越密；f 越大，环半径越大。',
        check: (e) => {
          const p = e.p;
          const n = P.ringCount(p.d, p.lambda, p.f, SCREEN_HALF);
          const ok = Math.abs(p.alpha) < 1e-7 && n >= 3;
          return { done: ok, progress: Math.min(0.6, n / 5) + (ok ? 0.4 : 0), note: `α = ${(p.alpha * 1e6).toFixed(0)} μrad · 屏上亮环 ${n} 个` };
        },
      },
    ];
  }

  defineKnowledge() {
    return [
      {
        title: '光程差与干涉条件',
        html: `分束板把激光分成两束，分别经固定镜 M₁ 与动镜 M₂ 反射后重新合束。两束光的光程差为
        <div class="formula">Δ = 2(d₂ − d₁) + 2(n − 1)·L<sub>cell</sub> + 2α·x</div>
        其中 d₂ − d₁ 是两臂镜面距离之差（光往返一次，所以乘 2），n 为气体室折射率，α 为两镜不垂直带来的等效楔角。屏上某点的强度为
        <div class="formula">I = I₀·[1 + V·cos(2π·Δ<sub>eff</sub>/λ)]/2，　等振幅时 I = I₀·cos²(π·Δ<sub>eff</sub>/λ)</div>
        <b>Δ<sub>eff</sub> = mλ</b> 时为亮纹，<b>Δ<sub>eff</sub> = (m + ½)λ</b> 时为暗纹。`,
      },
      {
        title: '等倾干涉（Haidinger 环）',
        html: `两镜严格垂直时，不同出射角 θ 的光走过不同的光程：Δ(θ) = Δ·cosθ。相同 θ 的光在屏上形成同心圆环：
        <div class="formula">2d·cosθ = mλ　→　r<sub>m</sub> = f·tanθ<sub>m</sub></div>
        这就是<b>等倾干涉条纹</b>：环心级次最高，越向外级次越低、条纹越密。d 越大环越密，透镜焦距 f 越大环半径越大。
        <div class="formula">屏内亮环数 ≈ d·R²/(λ·f²)</div>`,
      },
      {
        title: '等厚干涉（直条纹）',
        html: `若两镜不严格垂直（等效楔角 α），光程差随屏上位置线性变化：
        <div class="formula">Δ(x) = 2d + 2α·x　→　条纹间距 Δx = λ/(2α)</div>
        此时出现<b>平行直条纹</b>（等厚干涉）。α 只需几十微弧度，条纹间距就只有几毫米——所以迈克尔逊干涉仪对镜面倾角极其敏感：α = 60 μrad 时间距约 5.3 mm。`,
      },
      {
        title: '测量波长：N = 2d/λ',
        html: `动镜移动 d 时，屏中心的光程差改变 2d，每改变一个波长就有一条条纹涌出或陷入中心：
        <div class="formula">N = 2d/λ　→　λ = 2d/N</div>
        用千分尺读出 d、数出条纹移动数 N，就能测量激光波长。632.8 nm 的 He-Ne 激光，动镜每移动 0.3164 μm 移动一条条纹；移动 0.5 mm 就有约 1580 条。`,
      },
      {
        title: '测量折射率：N = 2(n − 1)L/λ',
        html: `在光路中插入长度为 L 的气体室，光往返各穿过一次，光程增加 2(n − 1)L：
        <div class="formula">N = 2(n − 1)·L/λ　→　n = 1 + Nλ/(2L)</div>
        空气的 n − 1 ≈ 3×10⁻⁴，100 mm 长的气室在 632.8 nm 下约移动 95 条条纹。这个方法也可以用来测量气体压强、温度变化引起的折射率改变。`,
      },
      {
        title: '可见度与补偿板',
        html: `两束光强不等时条纹的明暗反差下降，用<b>可见度</b>描述：
        <div class="formula">V = 2√(I₁·I₂)/(I₁ + I₂) = (I<sub>max</sub> − I<sub>min</sub>)/(I<sub>max</sub> + I<sub>min</sub>)</div>
        分束板的两束返回光各经历一次反射、一次透射，所以分束比 R 只影响屏上总亮度；<b>补偿板</b>的作用是让两束光穿过玻璃板的次数相同（都是 3 次），否则一束 3 次、一束 1 次，吸收不同，光程也不等，可见度下降。`,
      },
    ];
  }

  defineExtensions() {
    return [
      { q: '为什么动镜移动 λ/2 才会移动一条条纹？', a: '光在动镜臂中往返一次，动镜移动 d 使光程差改变 2d。要让光程差改变一个波长（从而移动一条条纹），需要 2d = λ，即 d = λ/2。对 632.8 nm 激光就是 0.3164 μm——这正是迈克尔逊干涉仪能测到亚微米位移的原因。' },
      { q: '为什么迈克尔逊干涉仪对镜面倾角这么敏感？', a: '条纹间距 λ/(2α) 与 α 成反比：只需 60 μrad（约 12 角秒）的倾角，条纹间距就只有 5 mm。实际调节时通常先把条纹调成很宽的直条纹（说明两镜接近平行），再微调成同心环。' },
      { q: '补偿板为什么与分束板厚度相同、平行放置？', a: '分束板是玻璃板，两束光穿过它的次数不同（3 次与 1 次），在玻璃中的光程不同，这会带来额外的光程差并破坏条纹的对称性。在另一臂放入一块厚度相同、平行放置的玻璃板，两束光在玻璃中的光程就相等了。' },
      { q: '等倾环纹和等厚条纹可以同时出现吗？', a: '可以。本实验的屏上强度同时包含 Δ·cosθ（等倾项）与 2αx（等厚项）：d 较大时环纹占主导，α 较大时条纹被拉成偏心的椭圆或近似直线。可以在"等倾环纹"预设里把 α 慢慢调大，观察环纹如何被"拉直"。' },
      { q: '白光也能产生干涉条纹吗？', a: '可以，但只有零级条纹是白色的：不同波长的零级亮纹重合在光程差为 0 处，两侧各级条纹因波长不同而错开并互相重叠成彩色。动镜移动几个微米后白光条纹就完全消失——所以白光干涉常用来确定零光程差的位置。' },
      { q: '条纹可见度为什么会下降？', a: 'V = 2√(I₁I₂)/(I₁+I₂)：两束光强越接近 V 越接近 1。本实验里可以去掉补偿板并调大玻璃板吸收 A 来观察；另外光源的相干长度、镜面污染、空气扰动也会使实际可见度下降。' },
    ];
  }

  defineGraphs() {
    this.plotR = new CustomPlot({
      title: '屏上径向强度分布 I(r)',
      xLabel: 'r (mm)',
      yLabel: 'I / I₀',
      height: 168,
      legend: [
        { label: 'I(r)', color: PALETTE.cyan },
        { label: '亮环半径', color: PALETTE.amber },
      ],
      // 用普通函数：this 指向绘图对象，才能调用其 _axes 画坐标轴
      draw: function (g, w, h, e) {
        e._drawProfile(g, w, h, this);
      },
    });
    this.plotC = new CustomPlot({
      title: '中心强度随动镜位移（cos² 曲线）',
      xLabel: 'd − d₀ (nm)',
      yLabel: 'I / I₀',
      height: 160,
      legend: [
        { label: 'cos² 曲线', color: PALETTE.white },
        { label: '当前工作点', color: PALETTE.green },
      ],
      draw: function (g, w, h, e) {
        e._drawCos(g, w, h, this);
      },
    });
    this.plotN = new CustomPlot({
      title: '条纹移动数 N – d（斜率 = 2/λ）',
      xLabel: 'd − d₀ (μm)',
      yLabel: 'N',
      height: 168,
      legend: [
        { label: '理论直线', color: PALETTE.white },
        { label: '实测点', color: PALETTE.cyan },
        { label: '线性拟合', color: PALETTE.amber },
      ],
      draw: function (g, w, h, e) {
        e._drawND(g, w, h, this);
      },
    });
    this.plotMap = new CustomPlot({
      title: '屏上强度分布（二维预览）',
      xLabel: 'x (mm)',
      yLabel: 'y (mm)',
      height: 196,
      onSample: (e) => e.pushTrace(),
      draw: function (g, w, h, e) {
        e._drawMap(g, w, h, this);
      },
    });
    this.plotT = new LinePlot({
      title: '光电探测器：中心强度随时间',
      window: 12,
      yLabel: 'I / I₀',
      xLabel: 't (s)',
      height: 150,
      yMin: 0,
      yMax: 1.05,
      series: [{ label: '中心强度', color: PALETTE.teal, get: (e) => e.centerIntensity() }],
    });
    return [this.plotR, this.plotC, this.plotN, this.plotMap, this.plotT];
  }

  // ------------------------------------------------------------------ 场景
  _mesh(geo, material, cast = true, receive = true, parent = this.root) {
    const m = new THREE.Mesh(geo, material);
    m.castShadow = cast;
    m.receiveShadow = receive;
    parent.add(m);
    return m;
  }

  /** 立柱 + 底座夹块：从底板顶面升到指定高度 */
  _post(x, z, top, r = 0.011, parent = this.root) {
    const h = top - BASE_T;
    const post = this._mesh(new THREE.CylinderGeometry(r, r, h, 20), this.ctx.mat.steel, true, true, parent);
    post.position.set(x, BASE_T + h / 2, z);
    const clamp = this._mesh(new THREE.CylinderGeometry(r + 0.014, r + 0.018, 0.014, 24), this.ctx.mat.darkMetal, true, true, parent);
    clamp.position.set(x, BASE_T + 0.007, z);
    return post;
  }

  /** 镜面组件：镜面朝 −x（局部），含镜座、背板与立柱 */
  _buildMirror(group, y, radius = 0.026) {
    const { mat } = this.ctx;
    const disc = this._mesh(new THREE.CylinderGeometry(radius, radius, 0.008, 40).rotateZ(Math.PI / 2), this.mirrorMat, true, true, group);
    disc.position.set(0.004, y, 0);
    const back = this._mesh(new THREE.CylinderGeometry(radius + 0.004, radius + 0.004, 0.012, 40).rotateZ(Math.PI / 2), mat.darkMetal, true, true, group);
    back.position.set(0.014, y, 0);
    const yoke = this._mesh(new THREE.BoxGeometry(0.02, 0.03, 0.03), mat.darkMetal, true, true, group);
    yoke.position.set(0.02, y - radius - 0.012, 0);
    this._post(0.02, 0, y - radius - 0.02, 0.011, group);
  }

  build() {
    const { mat } = this.ctx;
    this.allocState(N_STATE);

    // —— 黑色阳极氧化底板（深色高粗糙度，避免大面积反光）——
    const base = this._mesh(new THREE.BoxGeometry(1.16, BASE_T, 0.7), mat.blackAnodized);
    base.position.set(0, BASE_T / 2, -0.03);
    const boltGeo = new THREE.CylinderGeometry(0.008, 0.008, 0.006, 6);
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) {
        const b = this._mesh(boltGeo, mat.chrome);
        b.position.set(sx * 0.55, BASE_T + 0.003, -0.03 + sz * 0.32);
      }

    // —— 材质（非共享，可随参数改变）——
    this.glassMat = mat.glass.clone();
    this.glassMat.userData.shared = false;
    this.glassMat.opacity = 0.06;
    this.glassMat.envMapIntensity = 0.5;
    this.glassMat.side = THREE.FrontSide;
    this.mirrorMat = mat.std({ color: 0xa8b8c8, metalness: 1, roughness: 0.16, envMapIntensity: 0.7 });
    this.mirrorMat.userData.shared = false;
    this.m2Mat = mat.darkMetal.clone();
    this.m2Mat.userData.shared = false;
    this.beamMat = new THREE.MeshBasicMaterial({ color: 0xff2a1a, transparent: true, opacity: 0.42, blending: THREE.AdditiveBlending, depthWrite: false });
    this.beamMat2 = new THREE.MeshBasicMaterial({ color: 0xff2a1a, transparent: true, opacity: 0.26, blending: THREE.AdditiveBlending, depthWrite: false });
    this.apMat = new THREE.MeshBasicMaterial({ color: 0xff2a1a });
    this.spotMat = new THREE.MeshBasicMaterial({ color: 0xff2a1a, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false });
    this.screenU = THREE.UniformsUtils.clone(ScreenShader.uniforms);

    this._buildLaser();
    this._buildSplitter();
    this._buildMirrors();
    this._buildCell();
    this._buildScreen();
    this._buildDetector();
    this._buildBeams();
    this._buildLabels();
    this._buildDrag();
    this._applyColor();
  }

  /** 激光器：散热片、出光口、波长指示屏、电源线 */
  _buildLaser() {
    const { mat } = this.ctx;
    const g = new THREE.Group();
    this.root.add(g);
    const len = X_LASER1 - X_LASER0;
    const cx = (X_LASER0 + X_LASER1) / 2;
    const body = this._mesh(new THREE.CylinderGeometry(0.034, 0.034, len, 36).rotateZ(Math.PI / 2), mat.darkMetal, true, true, g);
    body.position.set(cx, Y0, 0);
    const finGeo = new THREE.CylinderGeometry(0.043, 0.043, 0.004, 36).rotateZ(Math.PI / 2);
    for (let k = 0; k < 9; k++) {
      const f = this._mesh(finGeo, mat.blackAnodized, true, true, g);
      f.position.set(X_LASER0 + 0.026 + k * 0.011, Y0, 0);
    }
    const nose = this._mesh(new THREE.CylinderGeometry(0.021, 0.03, 0.026, 32).rotateZ(-Math.PI / 2), mat.blackAnodized, true, true, g);
    nose.position.set(X_LASER1 + 0.013, Y0, 0);
    const hole = this._mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.004, 24).rotateZ(Math.PI / 2), mat.rubber, false, false, g);
    hole.position.set(X_LASER1 + 0.0265, Y0, 0);
    const ap = this._mesh(new THREE.CircleGeometry(0.0062, 24).rotateY(Math.PI / 2), this.apMat, false, false, g);
    ap.position.set(X_LASER1 + 0.0288, Y0, 0);
    // 波长指示：顶部小屏
    const box = this._mesh(new THREE.BoxGeometry(0.115, 0.02, 0.04), mat.plasticBlack, true, true, g);
    box.position.set(cx + 0.035, Y0 + 0.043, 0);
    this.scrL = makeScreen(256, 64, 0.1, 0.025);
    this.scrL.mesh.rotation.x = -Math.PI / 2;
    this.scrL.mesh.position.set(cx + 0.035, Y0 + 0.0535, 0);
    this.root.add(this.scrL.mesh);
    // 两根立柱与尾座
    for (const x of [X_LASER0 + 0.04, X_LASER1 - 0.03]) this._post(x, 0, Y0 - 0.03, 0.012, g);
    const tail = this._mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.016, 28).rotateZ(Math.PI / 2), mat.plasticBlack, true, true, g);
    tail.position.set(X_LASER0 - 0.008, Y0, 0);
    const led = this._mesh(new THREE.SphereGeometry(0.004, 12, 8), mat.glowGreen, false, false, g);
    led.position.set(X_LASER0 + 0.02, Y0 + 0.036, 0.02);
    // 电源线
    this.root.add(tubeCable([[X_LASER0 - 0.016, Y0, 0], [X_LASER0 - 0.04, Y0 - 0.03, 0.02], [-0.555, 0.035, 0.06], [-0.57, 0.03, 0.2], [-0.565, 0.03, 0.3]], 0.0038, mat.rubber, { segments: 60, radial: 8 }));
  }

  /** 扩束镜、分束板、补偿板 */
  _buildSplitter() {
    const { mat } = this.ctx;
    // —— 扩束镜 ——
    const er = this._mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.014, 32).rotateZ(Math.PI / 2), mat.darkMetal);
    er.position.set(X_EXP, Y0, 0);
    const el = this._mesh(new THREE.SphereGeometry(0.021, 28, 18).scale(0.3, 1, 1), this.glassMat, false, false);
    el.position.set(X_EXP, Y0, 0);
    this._post(X_EXP, 0, Y0 - 0.022);
    // —— 分束板（45° 半透半反）与镜架 ——
    const bs = new THREE.Group();
    bs.position.set(0, Y0, 0);
    bs.rotation.y = -Math.PI / 4; // 镜面法线 (1,0,−1)/√2：+x 入射光反射向 +z
    this.root.add(bs);
    this._mesh(new THREE.BoxGeometry(0.062, 0.062, 0.004), this.glassMat, false, false, bs);
    const fr = new THREE.BoxGeometry(0.07, 0.006, 0.012);
    for (const sy of [-1, 1]) {
      const b = this._mesh(fr, mat.darkMetal, true, true, bs);
      b.position.set(0, sy * 0.034, 0);
    }
    const fr2 = new THREE.BoxGeometry(0.006, 0.074, 0.012);
    for (const sx of [-1, 1]) {
      const b = this._mesh(fr2, mat.darkMetal, true, true, bs);
      b.position.set(sx * 0.034, 0, 0);
    }
    this._post(0, 0, Y0 - 0.037, 0.011);
    // —— 补偿板（与分束板平行、同厚度，可移出光路）——
    this.compGroup = new THREE.Group();
    this.root.add(this.compGroup);
    const cp = new THREE.Group();
    cp.position.set(X_COMP, Y0, 0);
    cp.rotation.y = -Math.PI / 4;
    this.compGroup.add(cp);
    this._mesh(new THREE.BoxGeometry(0.062, 0.062, 0.006), this.glassMat, false, false, cp);
    for (const sy of [-1, 1]) {
      const b = this._mesh(fr, mat.darkMetal, true, true, cp);
      b.position.set(0, sy * 0.034, 0);
    }
    const foot = this._mesh(new THREE.BoxGeometry(0.05, 0.012, 0.05), mat.darkMetal, true, true, this.compGroup);
    foot.position.set(X_COMP, BASE_T + 0.006, 0);
    this._post(X_COMP, 0, Y0 - 0.037, 0.009, this.compGroup);
  }

  /** 固定镜 M₁、动镜 M₂（千分尺位移台） */
  _buildMirrors() {
    const { mat } = this.ctx;
    // —— 固定镜 M₁（朝 −z）——
    this.m1Group = new THREE.Group();
    this.m1Group.position.set(0, 0, Z_M1);
    this.m1Group.rotation.y = -Math.PI / 2; // 局部 −x → 世界 −z
    this.root.add(this.m1Group);
    this._buildMirror(this.m1Group, Y0);
    // —— 位移台（静止部分）——
    const stageY = BASE_T + 0.018;
    const sb = this._mesh(new THREE.BoxGeometry(0.2, 0.018, 0.09), mat.darkMetal);
    sb.position.set(X_M2 + 0.07, BASE_T + 0.009, 0);
    const railGeo = new THREE.CylinderGeometry(0.005, 0.005, 0.17, 14).rotateZ(Math.PI / 2);
    for (const sz of [-1, 1]) {
      const r = this._mesh(railGeo, mat.steel);
      r.position.set(X_M2 + 0.065, stageY + 0.004, sz * 0.03);
    }
    // 千分尺：固定套筒 + 刻度筒 + 旋钮
    const barrel = this._mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.05, 24).rotateZ(Math.PI / 2), mat.steel);
    barrel.position.set(X_M2 + 0.135, stageY + 0.026, 0);
    const bracket = this._mesh(new THREE.BoxGeometry(0.016, 0.05, 0.04), mat.darkMetal);
    bracket.position.set(X_M2 + 0.112, stageY + 0.012, 0);
    const micTex = drawnTexture(drawMicrometer, { w: 256, h: 64, wrap: true });
    micTex.repeat.set(1, 1);
    const thimble = this._mesh(new THREE.CylinderGeometry(0.0165, 0.0165, 0.036, 28, 1, true).rotateZ(Math.PI / 2), mat.std({ map: micTex, metalness: 0.9, roughness: 0.42 }), true, true);
    thimble.position.set(X_M2 + 0.172, stageY + 0.026, 0);
    this.knob = new THREE.Group();
    this.knob.position.set(X_M2 + 0.2, stageY + 0.026, 0);
    this.root.add(this.knob);
    const kn = this._mesh(new THREE.CylinderGeometry(0.021, 0.021, 0.026, 32).rotateZ(Math.PI / 2), this.m2Mat, true, true, this.knob);
    const knCap = this._mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.006, 24).rotateZ(Math.PI / 2), mat.chrome, false, false, this.knob);
    knCap.position.x = 0.016;
    const mark = this._mesh(new THREE.BoxGeometry(0.027, 0.002, 0.002), mat.plasticRed, false, false, this.knob);
    mark.position.set(0, 0.0205, 0);
    // —— 动镜滑台（随 d 沿 x 移动）——
    this.m2Group = new THREE.Group();
    this.m2Group.position.set(X_M2, 0, 0);
    this.root.add(this.m2Group);
    const car = this._mesh(new THREE.BoxGeometry(0.07, 0.02, 0.08), this.m2Mat, true, true, this.m2Group);
    car.position.set(0.045, stageY + 0.014, 0);
    this._buildMirror(this.m2Group, Y0);
  }

  /** 气体室：玻璃管、端盖、进气口、气瓶与软管（可整体移出光路） */
  _buildCell() {
    const { mat } = this.ctx;
    this.cellGroup = new THREE.Group();
    this.root.add(this.cellGroup);
    const zc = (Z_CELL0 + Z_CELL1) / 2;
    const len = Z_CELL1 - Z_CELL0;
    const tube = this._mesh(new THREE.CylinderGeometry(0.021, 0.021, len, 36, 1, true).rotateX(Math.PI / 2), this.glassMat, false, false, this.cellGroup);
    tube.position.set(0, Y0, zc);
    const capGeo = new THREE.CylinderGeometry(0.025, 0.025, 0.014, 32).rotateX(Math.PI / 2);
    for (const z of [Z_CELL0, Z_CELL1]) {
      const c = this._mesh(capGeo, mat.darkMetal, true, true, this.cellGroup);
      c.position.set(0, Y0, z);
    }
    const win = this._mesh(new THREE.CylinderGeometry(0.019, 0.019, 0.002, 28).rotateX(Math.PI / 2), this.glassMat, false, false, this.cellGroup);
    win.position.set(0, Y0, Z_CELL0 - 0.007);
    const win2 = win.clone();
    win2.position.set(0, Y0, Z_CELL1 + 0.007);
    this.cellGroup.add(win2);
    // 进气口：宝塔接头 + 阀门手柄
    const nipple = this._mesh(new THREE.CylinderGeometry(0.005, 0.006, 0.03, 14), mat.brass, true, true, this.cellGroup);
    nipple.position.set(0, Y0 + 0.036, zc);
    const valve = this._mesh(new THREE.BoxGeometry(0.03, 0.008, 0.008), mat.plasticRed, false, false, this.cellGroup);
    valve.position.set(0, Y0 + 0.05, zc);
    // 托架与立柱
    const cradle = this._mesh(new THREE.BoxGeometry(0.05, 0.008, len + 0.02), mat.darkMetal, true, true, this.cellGroup);
    cradle.position.set(0, Y0 - 0.027, zc);
    this._post(0, zc, Y0 - 0.03, 0.011, this.cellGroup);
    // 小气瓶（随气体室一起移动）
    const bx = -0.078;
    const bottle = this._mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.12, 28), mat.steel, true, true, this.cellGroup);
    bottle.position.set(bx, BASE_T + 0.06, zc);
    const dome = this._mesh(new THREE.SphereGeometry(0.026, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), mat.steel, true, true, this.cellGroup);
    dome.position.set(bx, BASE_T + 0.12, zc);
    const vg = this._mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.024, 14), mat.brass, true, true, this.cellGroup);
    vg.position.set(bx, BASE_T + 0.155, zc);
    const foot = this._mesh(new THREE.CylinderGeometry(0.03, 0.033, 0.012, 28), mat.darkMetal, true, true, this.cellGroup);
    foot.position.set(bx, BASE_T + 0.006, zc);
    const hose = tubeCable(
      [
        [bx, BASE_T + 0.166, zc],
        [bx + 0.01, BASE_T + 0.19, zc + 0.012],
        [-0.03, Y0 + 0.085, zc + 0.008],
        [0, Y0 + 0.052, zc],
      ],
      0.003,
      mat.rubber,
      { segments: 48, radial: 8 }
    );
    this.cellGroup.add(hose);
  }

  /** 观察透镜 + 毛玻璃观察屏（着色器实时绘制干涉条纹） */
  _buildScreen() {
    const { mat } = this.ctx;
    // 观察透镜
    const lr = this._mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.014, 32).rotateX(Math.PI / 2), mat.darkMetal);
    lr.position.set(0, Y0, Z_LENS);
    const lens = this._mesh(new THREE.SphereGeometry(0.023, 28, 18).scale(1, 1, 0.3), this.glassMat, false, false);
    lens.position.set(0, Y0, Z_LENS);
    this._post(0, Z_LENS, Y0 - 0.024);
    // 毛玻璃屏（双面可见条纹）
    this.screenMat = new THREE.ShaderMaterial({
      uniforms: this.screenU,
      vertexShader: ScreenShader.vertexShader,
      fragmentShader: ScreenShader.fragmentShader,
      side: THREE.DoubleSide,
    });
    this.screenMesh = this._mesh(new THREE.PlaneGeometry(SCREEN_W, SCREEN_W), this.screenMat, false, false);
    this.screenMesh.position.set(0, Y0, Z_SCREEN);
    // 屏框
    const fb = new THREE.BoxGeometry(SCREEN_W + 0.016, 0.008, 0.01);
    for (const sy of [-1, 1]) {
      const b = this._mesh(fb, mat.darkMetal);
      b.position.set(0, Y0 + sy * (SCREEN_W / 2 + 0.004), Z_SCREEN);
    }
    const fs = new THREE.BoxGeometry(0.008, SCREEN_W + 0.016, 0.01);
    for (const sx of [-1, 1]) {
      const b = this._mesh(fs, mat.darkMetal);
      b.position.set(sx * (SCREEN_W / 2 + 0.004), Y0, Z_SCREEN);
    }
    this._post(0, Z_SCREEN, Y0 - SCREEN_W / 2 - 0.008);
    // 屏上亮环标记（等倾情形下标出前三级亮环半径 r = f·tanθ）
    this.ringMarks = [];
    for (let k = 0; k < 3; k++) {
      const m = this._mesh(new THREE.RingGeometry(0.985, 1, 72), new THREE.MeshBasicMaterial({ color: 0x6fe6ff, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }), false, false);
      m.position.set(0, Y0, Z_SCREEN + 0.0012);
      m.visible = false;
      this.ringMarks.push(m);
    }
  }

  /** 光电探测器 + 示波读数盒 + 线缆 */
  _buildDetector() {
    const { mat } = this.ctx;
    // 探测器：斜对观察屏中心
    const dg = new THREE.Group();
    dg.position.set(-0.095, Y0, -0.292);
    dg.rotation.y = 0.5;
    this.root.add(dg);
    const head = this._mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.05, 24).rotateZ(Math.PI / 2), mat.plasticBlack, true, true, dg);
    const ring = this._mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.008, 24).rotateZ(Math.PI / 2), mat.steel, true, true, dg);
    ring.position.x = 0.024;
    const win = this._mesh(new THREE.CircleGeometry(0.009, 20).rotateY(Math.PI / 2), this.spotMat, false, false, dg);
    win.position.x = 0.0285;
    this._post(-0.11, -0.3, Y0 - 0.012, 0.008);
    // 示波读数盒
    const bx = -0.38;
    const bz = 0.2;
    const box = this._mesh(new THREE.BoxGeometry(0.22, 0.1, 0.14), mat.plasticBlack);
    box.position.set(bx, BASE_T + 0.05, bz);
    const face = this._mesh(new THREE.BoxGeometry(0.2, 0.084, 0.004), mat.darkMetal);
    face.position.set(bx, BASE_T + 0.05, bz + 0.071);
    this.scrD = makeScreen(256, 96, 0.13, 0.049);
    this.scrD.mesh.position.set(bx - 0.028, BASE_T + 0.055, bz + 0.0735);
    this.root.add(this.scrD.mesh);
    const knob = this._mesh(new THREE.CylinderGeometry(0.012, 0.014, 0.014, 24).rotateX(Math.PI / 2), mat.steel);
    knob.position.set(bx + 0.072, BASE_T + 0.07, bz + 0.078);
    const led = this._mesh(new THREE.SphereGeometry(0.004, 12, 8), mat.glowGreen, false, false);
    led.position.set(bx + 0.072, BASE_T + 0.03, bz + 0.073);
    // 线缆：探测器 → 读数盒
    this.root.add(tubeCable([[-0.118, Y0 - 0.004, -0.29], [-0.16, 0.06, -0.26], [-0.3, 0.03, -0.14], [-0.36, 0.03, 0.02], [bx + 0.02, BASE_T + 0.02, bz - 0.07]], 0.0034, mat.rubber, { segments: 64, radial: 8 }));
  }

  /** 激光光路：细长发光圆柱 + 加色混合（分束后两路、返回后合束到屏） */
  _buildBeams() {
    const geo = (r) => new THREE.CylinderGeometry(r, r, 1, 14, 1, true).rotateZ(Math.PI / 2).translate(0.5, 0, 0);
    const g1 = geo(0.0022);
    const g2 = geo(0.0056);
    const g3 = geo(0.0076);
    const mk = (g, m) => {
      const b = this._mesh(g, m, false, false);
      b.renderOrder = 3;
      return b;
    };
    this.bIn = mk(g1, this.beamMat); // 激光器 → 扩束镜
    this.bCol = mk(g2, this.beamMat); // 扩束镜 → 分束板（扩束后）
    this.bArm2 = mk(g2, this.beamMat); // 分束板 → 动镜 M₂
    this.bArm2r = mk(g2, this.beamMat2); // 动镜 M₂ → 分束板（返回）
    this.bArm1 = mk(g2, this.beamMat); // 分束板 → 固定镜 M₁
    this.bArm1r = mk(g2, this.beamMat2); // 固定镜 M₁ → 分束板（返回）
    this.bOut = mk(g3, this.beamMat); // 合束 → 观察屏
    // 扩束镜焦点处的微光
    this.focus = this._mesh(new THREE.SphereGeometry(0.006, 16, 12), this.spotMat, false, false);
    this.focus.position.set(X_EXP, Y0, 0);
    // 光路方向箭头（"矢量箭头"显示开关）
    const arrow = (color, r = 0.0026, hl = 0.022, hr = 0.0075) => {
      const a = new VectorArrow({ color, radius: r, headLength: hl, headRadius: hr, intensity: 1.3 });
      this.root.add(a.group);
      this._arrows.push(a);
      return a;
    };
    this.arIn = arrow(0xffffff);
    this.arArm2 = arrow(0xffd0a0);
    this.arArm1 = arrow(0xffd0a0);
    this.arOut = arrow(0xffffff);
  }

  _buildLabels() {
    const L = this.ctx.labels;
    const world = (x, y, z) => _w.set(x, y + LAB.benchY, z);
    const cx = (X_LASER0 + X_LASER1) / 2;
    this.labLaser = L.add({ text: () => `λ = ${this.params.lambda.toFixed(1)} nm`, position: () => world(cx + 0.035, Y0 + 0.075, 0), color: 'red', cls: 'plain', offset: [0, -4] });
    this.labExp = L.add({ text: () => '扩束镜', position: () => world(X_EXP, Y0 + 0.04, 0), color: 'white', cls: 'plain', offset: [0, -2] });
    this.labBS = L.add({ text: () => '分束板 BS', position: () => world(0, Y0 + 0.055, 0), color: 'cyan', cls: 'plain', offset: [0, -2] });
    this.labComp = L.add({ text: () => (this.params.comp ? '补偿板' : '补偿板（已移出）'), position: () => world(X_COMP, Y0 + 0.055, this.compGroup.position.z), color: 'white', cls: 'plain', offset: [0, -2] });
    this.labM1 = L.add({ text: () => '固定镜 M₁', position: () => world(0, Y0 + 0.05, Z_M1), color: 'white', cls: 'plain', offset: [0, -2] });
    this.labM2 = L.add({ text: () => `动镜 M₂ · d = ${(this.p.d * 1e3).toFixed(4)} mm`, position: () => world(this.m2Group.position.x, Y0 + 0.05, 0), color: 'amber', offset: [0, -4] });
    this.labCell = L.add({ text: () => (this.params.cell ? `气体室 · n = ${this.p.n.toFixed(4)}` : '气体室（已移出光路）'), position: () => world(this.cellGroup.position.x, Y0 + 0.07, (Z_CELL0 + Z_CELL1) / 2), color: 'green', cls: 'plain', offset: [0, -2] });
    this.labScreen = L.add({ text: () => `观察屏 · Δ = ${((2 * this.p.d + 2 * (this.p.n - 1) * this.p.L) * 1e6).toFixed(2)} μm`, position: () => world(0, Y0 + SCREEN_W / 2 + 0.03, Z_SCREEN), color: 'cyan', offset: [0, -4] });
    this.labDet = L.add({ text: () => '光电探测器', position: () => world(-0.095, Y0 + 0.035, -0.292), color: 'white', cls: 'plain', offset: [0, -2] });
    this.labMic = L.add({ text: () => `千分尺 · δ = ${this.params.fine.toFixed(0)} nm`, position: () => world(X_M2 + 0.19, Y0 - 0.05, 0), color: 'white', cls: 'plain', offset: [0, -2] });
    this._labels.push(this.labLaser, this.labExp, this.labBS, this.labComp, this.labM1, this.labM2, this.labCell, this.labScreen, this.labDet, this.labMic);
  }

  /** 拖拽交互：动镜滑台（粗调 d）、千分尺旋钮（微调 δ）、气体室（插入/移出光路） */
  _buildDrag() {
    const planeAt = (y) => new THREE.Plane(new THREE.Vector3(0, 1, 0), -(LAB.benchY + y));
    const hitMat = new THREE.MeshBasicMaterial({ visible: false });
    const pause = () => {
      this._wasPaused = this.ctx.app.sim.paused;
      this.ctx.app.sim.paused = true;
    };
    const resume = () => {
      this.ctx.app.sim.paused = this._wasPaused;
      this.ctx.app.ui.syncTransport();
    };
    // ① 动镜滑台 → 动镜位移 d（mm）
    const hitM = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.12, 0.1), hitMat);
    hitM.position.set(0.02, Y0 - 0.02, 0);
    this.m2Group.add(hitM);
    let d0 = 0;
    let x0 = 0;
    this.ctx.drag.add(hitM, {
      plane: planeAt(Y0),
      keepOffset: false,
      onStart: (pt) => {
        pause();
        d0 = this.params.d;
        x0 = pt.x;
      },
      onDrag: (pt) => {
        this.setParam('d', d0 + (pt.x - x0) * K_DRAG_D);
        this._applyDNow();
      },
      onEnd: resume,
      onHover: (on) => this.m2Mat.emissive.setScalar(on ? 0.22 : 0),
    });
    // ② 千分尺旋钮 → 动镜微调 δ（nm）
    const hitK = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.05, 16).rotateZ(Math.PI / 2), hitMat);
    this.knob.add(hitK);
    let f0 = 0;
    let kx0 = 0;
    this.ctx.drag.add(hitK, {
      plane: planeAt(BASE_T + 0.044),
      keepOffset: false,
      onStart: (pt) => {
        pause();
        f0 = this.params.fine;
        kx0 = pt.x;
      },
      onDrag: (pt) => {
        this.setParam('fine', f0 + (pt.x - kx0) * K_DRAG_FINE);
        this._applyDNow();
      },
      onEnd: resume,
      onHover: (on) => this.m2Mat.emissive.setScalar(on ? 0.22 : 0),
    });
    // ③ 气体室：横向拖出/推入光路
    const hitC = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.09, 0.16), hitMat);
    hitC.position.set(0, Y0, (Z_CELL0 + Z_CELL1) / 2);
    this.cellGroup.add(hitC);
    let cx0 = 0;
    let cStart = 0;
    this.ctx.drag.add(hitC, {
      plane: planeAt(Y0),
      keepOffset: false,
      onStart: (pt) => {
        pause();
        cx0 = pt.x;
        cStart = this._cellDrag;
      },
      onDrag: (pt) => {
        this._cellDrag = cStart + (pt.x - cx0);
      },
      onEnd: () => {
        const moved = this._cellDrag;
        this._cellDrag = 0;
        // 拖动超过阈值 → 切换插入/移出状态（在光路中则向外拖出，已移出则向内推入）
        if (Math.abs(moved) > 0.035 && Math.sign(moved) === (this.params.cell ? -1 : 1)) this.setParam('cell', !this.params.cell);
        resume();
      },
    });
  }

  // ------------------------------------------------------------------ 物理
  /** 由状态与参数填充物理参数对象（画面、读数、图像共用） */
  _fillP(alpha = 1) {
    const s = this.state;
    const q = this.params;
    const p = this.p;
    p.d = this.s(D_ACT, alpha);
    p.n = this.s(N_ACT, alpha);
    p.L = q.L * 1e-3;
    p.alpha = q.alpha * 1e-6;
    p.lambda = q.lambda * 1e-9;
    p.f = q.f * 1e-3;
    const [I1, I2] = P.beamIntensities({ R: q.R, A: q.A, k1: 3, k2: q.comp ? 3 : 1 });
    p.V = P.visibility(I1, I2);
    p.I0 = P.peakIntensity(I1, I2);
    return p;
  }

  /** 激光颜色（光束、出光口、观察屏） */
  _applyColor() {
    if (!this.beamMat) return;
    const c = P.wavelengthToRGB(this.params.lambda * 1e-9, this._rgb);
    this.beamMat.color.setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace).multiplyScalar(1.3);
    this.beamMat2.color.setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace).multiplyScalar(1.3);
    this.apMat.color.setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace).multiplyScalar(1.7);
    this.spotMat.color.setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace).multiplyScalar(1.3);
    this.screenU.uColor.value.setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace);
  }

  _initState() {
    const s = this.state;
    const q = this.params;
    s[D_ACT] = q.d * 1e-3 + q.fine * 1e-9;
    s[N_ACT] = q.cell ? q.n : 1;
    s[CELL_K] = q.cell ? 0 : 1;
    s[COMP_K] = q.comp ? 0 : 1;
    s[SCAN] = 0;
    s[CYC_D] = 0;
    s[D0] = s[D_ACT];
    s[N_D] = 0;
    s[N_C] = 0;
    s[N_PT] = 0;
    s[N_PMAX] = 0;
    for (let i = 0; i < NP; i++) {
      s[PT_D + i] = 0;
      s[PT_N + i] = 0;
    }
    this._traceN = 0;
    this._traceHead = 0;
    this._cellDrag = 0;
    this._fillP(1);
    this._applyColor();
    if (q.scan) this._startScan();
  }

  _afterReset() {
    this.scrL.key = '';
    this.scrD.key = '';
  }

  _afterRestore() {
    // 扫描进行中时动镜位置由状态决定，回溯后同步回参数
    const s = this.state;
    if (s[SCAN] !== 0) {
      const d = s[D_ACT] * 1e3 - this.params.fine * 1e-6;
      if (Math.abs(d - this.params.d) > 1e-9) {
        this.params.d = Math.min(D_MAX, Math.max(D_MIN, d));
        this.ctx.ui?.onParamChanged?.('d', this.params.d);
      }
    }
  }

  _startScan() {
    // 已在行程上限则反向扫描
    this.state[SCAN] = this.params.d >= D_MAX - 1e-9 ? -1 : 1;
  }

  _stopScan(msg) {
    this.state[SCAN] = 0;
    if (this.params.scan) {
      this.params.scan = false;
      this.ctx.ui?.onParamChanged?.('scan', false);
    }
    if (msg) this.ctx.ui?.toast?.(msg, 'info', 2600);
  }

  _step(h) {
    const s = this.state;
    const q = this.params;
    const lam = q.lambda * 1e-9;
    const L = q.L * 1e-3;
    // —— 自动扫描：匀速推动动镜 ——
    if (s[SCAN] !== 0) {
      let d = q.d + s[SCAN] * q.vscan * 1e-3 * h; // µm/s → mm/s
      if (d >= D_MAX) {
        d = D_MAX;
        this._stopScan('动镜已到达行程上限，扫描停止');
      } else if (d <= D_MIN) {
        d = D_MIN;
        this._stopScan('动镜已到达行程下限，扫描停止');
      }
      q.d = d;
      this._dDirty = true;
    }
    // —— 动镜位移台：一阶弛豫跟随设定值（含微调）——
    const dOld = s[D_ACT];
    s[D_ACT] = P.relax(s[D_ACT], q.d * 1e-3 + q.fine * 1e-9, TAU_STAGE, h);
    // —— 气体室：折射率弛豫（充气/抽气），机械件滑动 ——
    s[N_ACT] = P.relax(s[N_ACT], q.cell ? q.n : 1, TAU_GAS, h);
    s[CELL_K] = P.relax(s[CELL_K], q.cell ? 0 : 1, TAU_MECH, h);
    s[COMP_K] = P.relax(s[COMP_K], q.comp ? 0 : 1, TAU_MECH, h);
    // —— 条纹计数 ——
    this._countD(dOld);
    s[N_C] = Math.floor(Math.abs((2 * (s[N_ACT] - 1) * L) / lam) + 1e-9);
  }

  /** 动镜位移由 dOld 变为当前值后：累计条纹移动数，并记录 N–d 点 */
  _countD(dOld) {
    const s = this.state;
    s[CYC_D] += (2 * (s[D_ACT] - dOld)) / (this.params.lambda * 1e-9);
    s[N_D] = Math.floor(Math.abs(s[CYC_D]) + 1e-9);
    // 只在整数条纹数增加时记录，保证点落在一条直线上
    if (s[N_D] > s[N_PMAX]) {
      s[N_PMAX] = s[N_D];
      const k = s[N_PT] % NP;
      s[PT_D + k] = s[D_ACT];
      s[PT_N + k] = s[N_D];
      s[N_PT] += 1;
    }
  }

  /** 拖拽动镜时仿真处于暂停状态：把设定值直接写入状态，画面立即响应 */
  _applyDNow() {
    const s = this.state;
    const dOld = s[D_ACT];
    s[D_ACT] = this.params.d * 1e-3 + this.params.fine * 1e-9;
    this.prev[D_ACT] = s[D_ACT];
    this._countD(dOld);
  }

  // ------------------------------------------------------------------ 操作
  toggleScan() {
    if (this.params.scan) {
      this._stopScan();
      this.ctx.ui?.toast?.('已停止扫描', 'info', 1800);
      return;
    }
    this.setParam('scan', true);
    this.ctx.ui?.toast?.(`动镜开始匀速扫描（${this.params.vscan} µm/s）：每移动 λ/2 移动一条条纹`, 'info', 3200);
  }

  resetMeasure(silent = false) {
    const s = this.state;
    s[CYC_D] = 0;
    s[D0] = s[D_ACT];
    s[N_D] = 0;
    s[N_PT] = 0;
    s[N_PMAX] = 0;
    if (!silent) this.ctx.ui?.toast?.('条纹计数与 N–d 记录点已清零', 'info', 2000);
  }

  /** 屏中心强度（对 I₀ 归一化） */
  centerIntensity() {
    const p = this.p;
    return P.intensity(2 * p.d + 2 * (p.n - 1) * p.L, p.lambda, p.V, p.I0) / Math.max(1e-9, p.I0);
  }

  /** N–d 记录点的线性拟合：斜率 = 2/λ */
  ndFit() {
    const s = this.state;
    const n = Math.min(s[N_PT], NP);
    if (n < 3) return null;
    const fit = P.linearFit(s, n, PT_D, PT_N, 1);
    if (!fit || !(fit.slope > 0)) return null;
    return { ...fit, n, lambda: (2 / fit.slope) * 1e9 };
  }

  pushTrace() {
    const t = this._trace;
    const v = this.centerIntensity();
    t[this._traceHead] = Number.isFinite(v) ? v : 0;
    this._traceHead = (this._traceHead + 1) % t.length;
    if (this._traceN < t.length) this._traceN++;
  }

  // ------------------------------------------------------------------ 显示
  onShowChange(key, v) {
    if (key === 'vectors') for (const a of this._arrows) a.setVisible(v);
    else if (key === 'labels') for (const l of this._labels) l.setVisible(v);
    // 'trails'（运动轨迹）：屏上亮环标记在 sync 中按 this.show.trails 处理
  }

  // ------------------------------------------------------------------ 画面同步
  sync(alpha, realDt = 1 / 60) {
    const s = this.state;
    const q = this.params;
    const p = this._fillP(alpha);
    if (this._dDirty) {
      this._dDirty = false;
      this.ctx.ui?.onParamChanged?.('d', q.d);
    }
    const dVis = p.d * D_VIS; // 画面中的动镜位移（放大显示）
    const m2x = X_M2 + dVis;
    this.m2Group.position.x = m2x;
    this.knob.rotation.x = ((p.d * 1e3) / 0.5) * Math.PI * 2; // 螺距 0.5 mm
    this.cellGroup.position.x = -this.s(CELL_K, alpha) * CELL_OUT + this._cellDrag;
    this.compGroup.position.z = this.s(COMP_K, alpha) * COMP_OUT;

    // —— 光束（分束后两路、返回后合束到屏）——
    placeAlongX(this.bIn, _a.set(X_LASER1 + 0.029, Y0, 0), _b.set(X_EXP, Y0, 0));
    placeAlongX(this.bCol, _a.set(X_EXP, Y0, 0), _b.set(0, Y0, 0));
    placeAlongX(this.bArm2, _a.set(0, Y0, 0), _b.set(m2x - 0.001, Y0, 0));
    placeAlongX(this.bArm2r, _a.set(m2x - 0.001, Y0, 0), _b.set(0, Y0, 0));
    placeAlongX(this.bArm1, _a.set(0, Y0, 0), _b.set(0, Y0, Z_M1 - 0.001));
    placeAlongX(this.bArm1r, _a.set(0, Y0, Z_M1 - 0.001), _b.set(0, Y0, 0));
    placeAlongX(this.bOut, _a.set(0, Y0, 0), _b.set(0, Y0, Z_SCREEN + 0.002));

    // —— 观察屏着色器 ——
    const sh = P.shaderParams(p, this._sh);
    const u = this.screenU;
    u.uPhase0.value = sh.phase0;
    u.uK.value = sh.K;
    u.uWedge.value = sh.wedge;
    u.uV.value = sh.V;
    u.uI0.value = sh.I0;
    u.uF.value = p.f;
    // 一个像素对应的屏上尺寸（用于条纹抗锯齿）
    const cam = this.ctx.camera;
    if (cam) {
      _v.set(0, Y0 + LAB.benchY, Z_SCREEN).project(cam);
      const x0 = _v.x;
      _v.set(SCREEN_W, Y0 + LAB.benchY, Z_SCREEN).project(cam);
      const px = Math.abs(_v.x - x0) * 0.5 * (this.ctx.pipeline?.cssW ?? 1600);
      u.uPx.value = SCREEN_W / Math.max(1, px);
    }

    // —— 屏上亮环标记（等倾情形）——
    const ringsOn = this.show.trails && Math.abs(p.alpha) < 1e-7;
    const ad = Math.abs(2 * p.d);
    const mHi = Math.floor(ad / p.lambda + 1e-9);
    for (let k = 0; k < this.ringMarks.length; k++) {
      const mk = this.ringMarks[k];
      const r = ringsOn ? P.ringRadius(mHi - k, p.d, p.lambda, p.f) : NaN;
      const ok = Number.isFinite(r) && r > 1e-4 && r < SCREEN_HALF;
      mk.visible = ok;
      if (ok) mk.scale.setScalar(r * (SCREEN_W / (2 * SCREEN_HALF)));
    }

    // —— 方向箭头 ——
    const av = this.show.vectors;
    this.arIn.set(_a.set(X_LASER1 + 0.06, Y0 + 0.016, 0), _b.set(0.06, 0, 0));
    this.arArm2.set(_a.set(0.06, Y0 + 0.016, 0), _b.set(0.07, 0, 0));
    this.arArm1.set(_a.set(0, Y0 + 0.016, 0.06), _b.set(0, 0, 0.07));
    this.arOut.set(_a.set(0, Y0 + 0.016, -0.07), _b.set(0, 0, -0.07));
    if (!av) for (const a of this._arrows) a.group.visible = false;

    // —— 仪器显示屏（限频重绘）——
    this._scrAcc += realDt;
    if (this._scrAcc > 0.1) {
      this._scrAcc = 0;
      const lam = q.lambda.toFixed(1);
      paint(this.scrL, lam, (g, w, h) => {
        g.fillStyle = '#02060a';
        g.fillRect(0, 0, w, h);
        g.strokeStyle = 'rgba(111,230,255,0.3)';
        g.lineWidth = 2;
        g.strokeRect(3, 3, w - 6, h - 6);
        g.fillStyle = 'rgba(190,225,245,0.7)';
        g.font = '600 16px Bahnschrift, "Microsoft YaHei UI", sans-serif';
        g.textAlign = 'left';
        g.textBaseline = 'middle';
        g.fillText('激光波长', 10, h * 0.5);
        g.fillStyle = '#ff8a6a';
        g.font = '600 26px Bahnschrift, Consolas, monospace';
        g.fillText(`${lam} nm`, 100, h * 0.52);
      });
      const Ic = this.centerIntensity();
      paint(this.scrD, `${Ic.toFixed(3)}|${this._traceN}`, (g, w, h) => drawScope(g, w, h, '光电探测器 · 中心强度', Ic.toFixed(3), `I/I₀ · N = ${s[N_D]} 条`, this._trace, this._traceN, this._traceHead, '#7dffb0'));
    }

    // —— 标签可见性 ——
    const lab = this.show.labels;
    for (const l of this._labels) l.setVisible(lab);
  }

  // ------------------------------------------------------------------ 图像
  _drawProfile(g, w, h, plot) {
    const p = this.p;
    const xr = [0, SCREEN_HALF * 1e3];
    const yr = [0, Math.max(1e-6, p.I0) * 1.08];
    const A = plot._axes(g, w, h, xr, yr, { xTicks: niceTicks(0, xr[1], 5), yTicks: niceTicks(0, yr[1], 4) });
    const X = (v) => A.x0 + (A.pw * (v - xr[0])) / (xr[1] - xr[0]);
    const Y = (v) => A.y0 + A.ph * (1 - (v - yr[0]) / (yr[1] - yr[0]));
    g.save();
    g.beginPath();
    g.rect(A.x0, A.y0, A.pw, A.ph);
    g.clip();
    // 亮环半径标记
    if (Math.abs(p.alpha) < 1e-7) {
      const ad = Math.abs(2 * p.d);
      const mHi = Math.floor(ad / p.lambda + 1e-9);
      g.strokeStyle = PALETTE.amber;
      g.globalAlpha = 0.5;
      g.lineWidth = 1;
      g.setLineDash([3, 3]);
      for (let k = 0; k < 24; k++) {
        const r = P.ringRadius(mHi - k, p.d, p.lambda, p.f);
        if (!Number.isFinite(r) || r > SCREEN_HALF) break;
        if (r < 1e-4) continue;
        g.beginPath();
        g.moveTo(X(r * 1e3), A.y0);
        g.lineTo(X(r * 1e3), A.y0 + A.ph);
        g.stroke();
      }
      g.setLineDash([]);
      g.globalAlpha = 1;
    }
    // 强度曲线
    const N = 600;
    g.strokeStyle = PALETTE.cyan;
    g.lineWidth = 1.6;
    g.lineJoin = 'round';
    g.shadowColor = PALETTE.cyan;
    g.shadowBlur = 6;
    g.beginPath();
    for (let i = 0; i <= N; i++) {
      const r = (SCREEN_HALF * i) / N;
      const y = P.screenIntensity(r, 0, p);
      if (i === 0) g.moveTo(X(r * 1e3), Y(y));
      else g.lineTo(X(r * 1e3), Y(y));
    }
    g.stroke();
    g.shadowBlur = 0;
    g.restore();
  }

  _drawCos(g, w, h, plot) {
    const p = this.p;
    const lam = p.lambda;
    const half = lam / 2; // 半个周期对应的动镜位移
    const d0 = p.d;
    const xr = [-half * 1e9, half * 1e9];
    const yr = [0, Math.max(1e-6, p.I0) * 1.08];
    const A = plot._axes(g, w, h, xr, yr, { xTicks: niceTicks(xr[0], xr[1], 5), yTicks: niceTicks(0, yr[1], 4) });
    const X = (v) => A.x0 + (A.pw * (v - xr[0])) / (xr[1] - xr[0]);
    const Y = (v) => A.y0 + A.ph * (1 - (v - yr[0]) / (yr[1] - yr[0]));
    const base = 2 * p.d + 2 * (p.n - 1) * p.L;
    g.save();
    g.beginPath();
    g.rect(A.x0, A.y0, A.pw, A.ph);
    g.clip();
    g.strokeStyle = PALETTE.white;
    g.lineWidth = 1.6;
    g.shadowColor = PALETTE.white;
    g.shadowBlur = 5;
    g.beginPath();
    const N = 240;
    for (let i = 0; i <= N; i++) {
      const dx = xr[0] + ((xr[1] - xr[0]) * i) / N;
      const y = P.intensity(base + 2 * dx * 1e-9, lam, p.V, p.I0);
      if (i === 0) g.moveTo(X(dx), Y(y));
      else g.lineTo(X(dx), Y(y));
    }
    g.stroke();
    g.shadowBlur = 0;
    const I = P.intensity(base, lam, p.V, p.I0);
    g.fillStyle = PALETTE.green;
    g.shadowColor = PALETTE.green;
    g.shadowBlur = 10;
    g.beginPath();
    g.arc(X(0), Y(I), 3.4, 0, Math.PI * 2);
    g.fill();
    g.shadowBlur = 0;
    g.restore();
    g.save();
    g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
    g.fillStyle = PALETTE.green;
    g.textAlign = 'left';
    g.textBaseline = 'bottom';
    g.fillText(`I = ${(I / Math.max(1e-9, p.I0)).toFixed(3)}`, X(0) + 6, Y(I) - 3);
    g.restore();
  }

  _drawND(g, w, h, plot) {
    const s = this.state;
    const p = this.p;
    const d0 = s[D0];
    const n = Math.min(s[N_PT], NP);
    let span = 20e-6;
    for (let k = 0; k < n; k++) span = Math.max(span, Math.abs(s[PT_D + k] - d0));
    span *= 1.15;
    const xr = [0, span * 1e6];
    const k2 = 2 / p.lambda; // N = k2·(d − d₀)
    const yr = [0, Math.max(1, k2 * span) * 1.1];
    const A = plot._axes(g, w, h, xr, yr, { xTicks: niceTicks(0, xr[1], 5), yTicks: niceTicks(0, yr[1], 4) });
    const X = (v) => A.x0 + (A.pw * (v - xr[0])) / (xr[1] - xr[0]);
    const Y = (v) => A.y0 + A.ph * (1 - (v - yr[0])) / (yr[1] - yr[0]);
    g.save();
    g.beginPath();
    g.rect(A.x0, A.y0, A.pw, A.ph);
    g.clip();
    // 理论直线
    g.strokeStyle = PALETTE.white;
    g.lineWidth = 1.5;
    g.globalAlpha = 0.8;
    g.beginPath();
    g.moveTo(X(0), Y(0));
    g.lineTo(X(xr[1]), Y(k2 * xr[1] * 1e-6));
    g.stroke();
    g.globalAlpha = 1;
    // 线性拟合
    const fit = this.ndFit();
    if (fit) {
      g.strokeStyle = PALETTE.amber;
      g.lineWidth = 1.4;
      g.setLineDash([5, 4]);
      g.beginPath();
      g.moveTo(X(0), Y(fit.intercept));
      g.lineTo(X(xr[1]), Y(fit.intercept + fit.slope * xr[1] * 1e-6));
      g.stroke();
      g.setLineDash([]);
    }
    // 实测点
    g.fillStyle = PALETTE.cyan;
    g.shadowColor = PALETTE.cyan;
    g.shadowBlur = 7;
    for (let k = 0; k < n; k++) {
      const dx = Math.abs(s[PT_D + k] - d0);
      if (dx > span) continue;
      g.beginPath();
      g.arc(X(dx * 1e6), Y(s[PT_N + k]), 2.5, 0, Math.PI * 2);
      g.fill();
    }
    g.shadowBlur = 0;
    // 当前工作点
    const cur = Math.abs(p.d - d0);
    g.fillStyle = PALETTE.green;
    g.shadowColor = PALETTE.green;
    g.shadowBlur = 10;
    g.beginPath();
    g.arc(X(Math.min(xr[1], cur * 1e6)), Y(Math.min(yr[1], k2 * cur)), 3.3, 0, Math.PI * 2);
    g.fill();
    g.shadowBlur = 0;
    g.restore();
    if (fit) {
      g.save();
      g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
      g.fillStyle = PALETTE.amber;
      g.textAlign = 'left';
      g.textBaseline = 'top';
      g.fillText(`拟合 λ = ${fit.lambda.toFixed(2)} nm · R² = ${fit.r2.toFixed(5)}`, A.x0 + 6, A.y0 + 4);
      g.restore();
    }
  }

  _drawMap(g, w, h, plot) {
    const p = this.p;
    const half = SCREEN_HALF;
    const xr = [-half * 1e3, half * 1e3];
    const yr = [-half * 1e3, half * 1e3];
    const A = plot._axes(g, w, h, xr, yr, { xTicks: niceTicks(xr[0], xr[1], 3), yTicks: niceTicks(yr[0], yr[1], 3) });
    const side = Math.min(A.pw, A.ph);
    const cx = A.x0 + A.pw / 2;
    const cy = A.y0 + A.ph / 2;
    const x0 = cx - side / 2;
    const y0 = cy - side / 2;
    const N = 56;
    const cs = side / N;
    const c = this._rgb;
    const k = Math.max(1e-6, p.I0);
    g.save();
    for (let j = 0; j < N; j++) {
      const y = half - ((j + 0.5) / N) * 2 * half;
      for (let i = 0; i < N; i++) {
        const x = -half + ((i + 0.5) / N) * 2 * half;
        const I = Math.min(1, Math.max(0, P.screenIntensity(x, y, p) / k));
        const r = Math.round(255 * Math.min(1, 0.02 + c[0] * I));
        const gg = Math.round(255 * Math.min(1, 0.03 + c[1] * I));
        const b = Math.round(255 * Math.min(1, 0.04 + c[2] * I));
        g.fillStyle = `rgb(${r},${gg},${b})`;
        g.fillRect(x0 + i * cs, y0 + j * cs, cs + 0.6, cs + 0.6);
      }
    }
    g.strokeStyle = 'rgba(150,232,255,0.5)';
    g.lineWidth = 1;
    g.strokeRect(Math.round(x0) + 0.5, Math.round(y0) + 0.5, Math.round(side), Math.round(side));
    g.restore();
  }

  // ------------------------------------------------------------------ 读数
  readouts() {
    const s = this.state;
    const q = this.params;
    const p = this.p;
    const delta = 2 * p.d + 2 * (p.n - 1) * p.L;
    const order = P.fringeOrder(delta, p.lambda);
    const Ic = this.centerIntensity();
    const dAbs = Math.abs(s[D_ACT] - s[D0]);
    const Nd = s[N_D];
    const lamM = Nd > 0 ? P.wavelengthFromCount(Nd, dAbs) * 1e9 : NaN;
    const Nc = s[N_C];
    const nM = Nc > 0 ? P.refractiveIndexFromCount(Nc, p.lambda, p.L) : 1;
    const r1 = P.firstRingRadius(p.d, p.lambda, p.f);
    const rings = P.ringCount(p.d, p.lambda, p.f, SCREEN_HALF);
    const sp = P.wedgeFringeSpacing(p.alpha, p.lambda);
    const fit = this.ndFit();
    const out = [
      { label: '光程差 Δ', value: (delta * 1e6).toFixed(3), unit: 'μm', tone: 'a' },
      { label: '条纹级次 m = Δ/λ', value: order.toFixed(3) },
      { label: '条纹移动数 N（动镜）', value: Nd.toFixed(0), unit: '条', tone: 'b' },
      { label: '由 N 反推波长 λ测', value: Nd > 0 ? lamM.toFixed(2) : '—', unit: 'nm', tone: Nd > 0 ? 'good' : '' },
      { label: '可见度 V', value: p.V.toFixed(4), tone: p.V > 0.99 ? 'good' : 'warn' },
      { label: '中心强度 I(0)/I₀', value: Ic.toFixed(3), tone: Ic > 0.95 ? 'good' : Ic < 0.05 ? 'b' : '' },
      { label: '气体室折射率 n', value: p.n.toFixed(4), tone: 'a' },
      { label: '气体室条纹移动数 N', value: Nc.toFixed(0), unit: '条' },
      { label: '由 N 反推折射率 n测', value: nM.toFixed(5) },
      { label: '第一亮环半径 r₁', value: Number.isFinite(r1) ? (r1 * 1e3).toFixed(2) : '—', unit: 'mm' },
      { label: '屏上亮环数', value: rings.toFixed(0), unit: '个' },
      { label: '等厚条纹间距 λ/(2α)', value: Number.isFinite(sp) && sp < 1 ? (sp * 1e3).toFixed(2) : '∞', unit: 'mm' },
      { label: '动镜位移 d', value: (p.d * 1e6).toFixed(3), unit: 'μm' },
      { label: '扫描速度', value: q.vscan.toFixed(2), unit: 'µm/s' },
    ];
    if (fit) out.push({ label: 'N–d 拟合波长', value: fit.lambda.toFixed(2), unit: 'nm', tone: 'good' });
    return out;
  }

  series() {
    const s = this.state;
    const q = this.params;
    const p = this.p;
    const delta = 2 * p.d + 2 * (p.n - 1) * p.L;
    return {
      d_um: p.d * 1e6,
      n: p.n,
      lambda_nm: q.lambda,
      L_mm: q.L,
      alpha_urad: q.alpha,
      f_mm: q.f,
      delta_um: delta * 1e6,
      order: delta / p.lambda,
      I_center: this.centerIntensity(),
      V: p.V,
      I0: p.I0,
      N_mirror: s[N_D],
      N_cell: s[N_C],
      rings: P.ringCount(p.d, p.lambda, p.f, SCREEN_HALF),
    };
  }
}

export function create(ctx) {
  return new MichelsonExperiment(ctx);
}
