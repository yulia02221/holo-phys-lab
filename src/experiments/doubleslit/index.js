// ============================================================================
// 实验 · 杨氏双缝干涉
// 传统教具难以展示：单缝衍射包络如何"掐断"干涉条纹、单个光子如何一个一个
// 落到屏上并逐渐堆出干涉图样、以及"路径信息"如何让干涉条纹消失
//   · 物理内核：src/experiments/doubleslit/physics.js
//   · 画面：光学导轨 + 单光子源（散热片 / 出光口 / 准直透镜）+ 双缝片（缝间距、缝宽随参数变化）
//           + 探测屏（canvas 逐点累积光子落点 + 着色器绘制理论强度分布）+ 偏振片（路径标记）
//   · 交互：左右拖拽探测屏改变屏距 L；上下拖拽双缝片改变缝间距 d
// ============================================================================
import * as THREE from 'three';
import { Experiment } from '../../core/experiment.js';
import { LinePlot, CustomPlot, PALETTE, niceTicks } from '../../core/plotting.js';
import { VectorArrow } from '../../core/interact.js';
import { drawnTexture } from '../../core/textures.js';
import { LAB } from '../../core/environment.js';
import { tubeCable, placeAlongX } from '../../core/props.js';
import * as P from './physics.js';

export const meta = {
  id: 'doubleslit',
  name: '杨氏双缝干涉',
  en: "YOUNG'S DOUBLE SLIT",
  tagline: '双缝干涉、单缝衍射包络与单光子累积',
};

// —— 器材尺寸（米；root 局部坐标，y = 0 为实验台面）——
const Y0 = 0.17; // 光轴离台面高度
const BASE_T = 0.018; // 黑色阳极氧化底板厚度
const RAIL_T = 0.012; // 导轨厚度
const RAIL_TOP = BASE_T + RAIL_T;
const X_SRC0 = -0.6; // 光源尾端
const X_SRC1 = -0.42; // 光源前端
const X_AP = X_SRC1 + 0.029; // 出光口
const X_LENS = X_AP + 0.03; // 准直透镜
const X_SLIT = -0.16; // 双缝片
const L_BASE = 0.14; // 屏距显示：L_disp = L_BASE + L_K·L（画面按比例缩小）
const L_K = 0.16;
const SCREEN_W = 0.2; // 探测屏在场景中的宽度（沿狭缝方向）
const SCREEN_H = 0.24; // 探测屏在场景中的高度（沿干涉方向）
const SCREEN_HALF = 0.02; // 探测屏半宽（物理量，±20 mm）
const K_SLIT = 60; // 缝间距 / 缝宽在画面中的放大倍数
const SLIT_LEN = 0.05; // 狭缝长度（画面）
const PLATE_H = 0.14; // 双缝片高度
const PLATE_W = 0.14; // 双缝片宽度
const PLATE_T = 0.002; // 双缝片厚度
const SCR_CW = 128; // 屏上落点画布（沿狭缝方向）
const SCR_CH = 512; // 屏上落点画布（沿干涉方向）
const BOX_X = -0.36; // 读数盒
const BOX_Z = 0.17;

// —— 状态量索引（Float64Array）——
const I_ACC = 0; // 发射累加器
const I_SEQ = 1; // 光子序号（低差异序列计数器）
const I_SEED = 2; // xorshift 随机种子
const I_SHIFT = 3; // 当前分块的随机平移量
const I_COUNT = 4; // 已落到屏上的光子数
const I_EMIT = 5; // 已发射的光子数
const I_LASTY = 6; // 最近一个光子的落点 y (m)
const I_SUMY = 7; // Σy
const I_SUMY2 = 8; // Σy²
const I_MARK = 9; // 路径标记强度（0 → 1 弛豫）
const I_LASTZ = 10; // 最近一个光子的落点（沿狭缝方向，0..1）
const I_ALIVE = 11; // 飞行中的光子数
const HDR = 16;
const HIST = HDR; // 探测屏直方图（BINS 个 bin）
const BINS = 200;
const PH = HIST + BINS; // 飞行中的光子
const STRIDE = 5; // 每个光子：u（进度 0..1）、落点 y、经过的缝（±1）、z 位置、存活标记
const MAXPH = 320;
const N_STATE = PH + STRIDE * MAXPH;

const T_FLIGHT = 0.45; // 光子示意的飞行时间（仿真秒）
const U_SLIT = 0.34; // 飞行进度中"到达双缝"的比例
const TAU_MARK = 0.12; // 偏振片推入光路的时间常数（秒）
const MIN_REC = 400; // 记录测量点所需的最少光子数

const _m4 = new THREE.Matrix4();
const _c = new THREE.Color();
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _rgb = [1, 0, 0];

// —— 探测屏着色器：理论强度分布（带解析抗锯齿）+ 画布累积的光子落点 ——
const ScreenShader = {
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: /* glsl */ `
    uniform float uHalf;      // 屏半宽 (m)
    uniform float uKEnv;      // π·a/(λ·L)
    uniform float uKFringe;   // 2π·d/(λ·L)
    uniform float uMark;      // 路径标记强度 0..1
    uniform float uGain;      // 理论图样显示增益
    uniform float uPx;        // 一个像素对应的屏上尺寸 (m)
    uniform vec3 uColor;
    uniform sampler2D uDots;  // 逐点累积的光子落点
    uniform float uDotsGain;
    varying vec2 vUv;
    void main() {
      float y = (vUv.y - 0.5) * 2.0 * uHalf;
      float beta = uKEnv * y;
      float sb = abs(beta) < 1e-4 ? 1.0 : sin(beta) / beta;
      float env = sb * sb;
      float ph = uKFringe * y;
      // 一个像素内的相位变化量 → 解析抗锯齿（条纹过密时退化为平均亮度）
      float g = uKFringe * uPx;
      float att = g > 1e-3 ? max(0.0, sin(0.5 * g) / (0.5 * g)) : 1.0;
      float I = 2.0 * env * (1.0 + (1.0 - uMark) * att * cos(ph));
      vec3 col = vec3(0.010, 0.013, 0.017) + uColor * (I * uGain * 0.25);
      col += uColor * texture2D(uDots, vUv).r * uDotsGain;
      gl_FragColor = vec4(col, 1.0);
    }`,
};

/** 自发光小屏：按 key 变化动态重绘 */
function makeScreen(w, h, width, height) {
  const tex = drawnTexture(
    (g, cw, ch) => {
      g.fillStyle = '#02060a';
      g.fillRect(0, 0, cw, ch);
    },
    { w, h }
  );
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(1.15, 1.15, 1.15) }));
  return { mesh, tex, g: tex.image.getContext('2d'), w, h, key: '' };
}

function paint(scr, key, fn) {
  if (scr.key === key) return;
  scr.key = key;
  fn(scr.g, scr.w, scr.h);
  scr.tex.needsUpdate = true;
}

function fmtMm(v) {
  if (!Number.isFinite(v)) return '—';
  return (v * 1e3).toFixed(2);
}

export class DoubleSlitExperiment extends Experiment {
  constructor(ctx) {
    super(ctx);
    Object.assign(this, meta);
    this.physicsDt = 1 / 240; // 固定步长：光子发射与飞行、偏振片弛豫都稳定
    this.historyInterval = 0.1;
    this.sampleInterval = 1 / 60;
    this.camera = { position: [-1.05, 1.6, 1.6], target: [-0.08, 1.06, 0] };
    this.activePreset = 'red';
    this._labels = [];
    this._arrows = [];
    this._landed = [];
    this._p = { lambda: 650e-9, d: 0.5e-3, a: 0.08e-3, L: 1.5, mark: 0, I0: 1 };
    this._th = null;
    this._thKey = '';
    this._cdf = null;
    this._meas = null;
    this._measKey = '';
    this._measT = -1;
    this._ptsL = [];
    this._ptsLam = [];
    this._recLast = { d: null, a: null, mark: null, L: null, lam: null };
    this._sweep = null;
    this._sweepBusy = false;
    this._dotsRedraw = false;
    this._dotsTexDirty = false;
    this._scrAcc = 0;
    this._wasPaused = false;
    this._dragPlane = new THREE.Plane();
    this.tips = [
      '把屏距 L 拖大：条纹间距 Δy = λL/d 随之变大，屏上的条纹变疏。',
      '把缝宽 a 调大：衍射包络变窄，中央亮纹被"掐"成很窄的一条——干涉条纹是包络里的"细节"。',
      '把发射率调到 8 个/s：光子一个一个落到屏上，起初毫无规律，累积多了才浮现出干涉条纹。',
      '打开"路径标记"：一条缝后插入偏振片，光子走哪条缝被记录下来，干涉条纹随之消失。',
      '点击"自动测量 Δy–L"：仪器自动改变屏距并记录实测条纹间距，验证 Δy ∝ L。',
      '把波长从 700 nm 调到 400 nm：条纹间距与波长成正比，紫光条纹最密。',
      '拖拽双缝片可以改变缝间距 d：d 越大条纹越密，Δy = λL/d。',
    ];
  }

  // ------------------------------------------------------------------ 参数
  defineParams() {
    return [
      { key: 'lambda', label: '波长 λ', unit: 'nm', min: 400, max: 700, step: 1, value: 650, group: '光源 · SOURCE', hint: '红光 650 nm · 蓝光 450 nm', onChange: () => this._onParam('lambda') },
      { key: 'rate', label: '光子发射率', unit: '个/s', min: 1, max: 600, step: 1, value: 300, group: '光源 · SOURCE', hint: '调低可观察光子逐个到达' },
      { key: 'd', label: '缝间距 d', unit: 'mm', min: 0.1, max: 1.0, step: 0.01, value: 0.5, group: '双缝 · SLITS', hint: '也可上下拖拽双缝片', onChange: () => this._onParam('d') },
      { key: 'a', label: '缝宽 a', unit: 'mm', min: 0.02, max: 0.2, step: 0.005, value: 0.08, group: '双缝 · SLITS', hint: '决定衍射包络：a 越大包络越窄', onChange: () => this._onParam('a') },
      { key: 'L', label: '屏距 L', unit: 'm', min: 0.5, max: 3, step: 0.01, value: 1.5, group: '探测屏 · SCREEN', hint: '也可左右拖拽探测屏', onChange: () => this._onParam('L') },
      { key: 'mark', label: '路径标记（一条缝后加偏振片）', type: 'toggle', value: false, group: '路径信息 · WHICH-WAY', hint: '标记光子走哪条缝 → 干涉条纹消失', onChange: () => this._onParam('mark') },
      { key: 'speed', label: '时间流速', unit: '×', min: 0.1, max: 4, step: 0.1, value: 1, group: '显示 · VIEW', hint: '只改变光子飞行的快慢，不改变物理结果' },
    ];
  }

  _set(o) {
    for (const [k, v] of Object.entries(o)) this.params[k] = v;
  }

  definePresets() {
    const base = { lambda: 650, d: 0.5, a: 0.08, L: 1.5, rate: 300, mark: false, speed: 1 };
    return [
      { id: 'red', name: '红光双缝', desc: '650 nm 红光、d = 0.5 mm、L = 1.5 m：条纹间距 Δy = 1.95 mm，单缝第一暗纹在 12.2 mm 处。', apply: (e) => e._set({ ...base }) },
      { id: 'blue', name: '蓝光双缝', desc: '450 nm 蓝光：条纹间距缩小为 1.35 mm，条纹更密——Δy 与波长成正比。', apply: (e) => e._set({ ...base, lambda: 450 }) },
      { id: 'wide', name: '宽缝 · 衍射包络', desc: '缝宽加到 0.2 mm、屏距 1 m：中央亮纹只有 ±3.25 mm 宽，干涉条纹被衍射包络"掐断"。', apply: (e) => e._set({ ...base, a: 0.2, L: 1.0 }) },
      { id: 'single', name: '单光子累积', desc: '发射率降到 8 个/s：光子一个一个落到屏上，起初是散乱的点，累积多了才浮现干涉条纹。', apply: (e) => e._set({ ...base, rate: 8 }) },
      { id: 'whichway', name: '路径信息', desc: '在一条缝后插入偏振片：光子的路径被标记，两条缝不再相干，屏上只剩两条单缝衍射之和。', apply: (e) => e._set({ ...base, mark: true }) },
      { id: 'violet', name: '紫光 · 密条纹', desc: '400 nm、d = 0.8 mm、L = 2 m：条纹间距只有 1.0 mm，屏上能看到几十条条纹。', apply: (e) => e._set({ ...base, lambda: 400, d: 0.8, a: 0.05, L: 2.0 }) },
    ];
  }

  defineActions() {
    return [
      { id: 'autoL', label: '自动测量 Δy–L', primary: true, hint: '自动改变屏距并记录实测条纹间距，验证 Δy = λL/d', run: (e) => e.startSweep('L') },
      { id: 'autoLambda', label: '自动测量 Δy–λ', hint: '自动改变波长并记录实测条纹间距，验证 Δy ∝ λ', run: (e) => e.startSweep('lambda') },
      { id: 'record', label: '记录测量点', hint: '把当前实测条纹间距记入"条纹间距–屏距 / –波长"图', run: (e) => e.recordPoint() },
      { id: 'clear', label: '清空累积', hint: '清空屏上的光子落点与直方图（已记录的测量点保留）', run: (e) => e.clearAccumulation(true) },
    ];
  }

  // ------------------------------------------------------------------ 教学数据
  defineTasks() {
    return [
      {
        id: 'spacing',
        title: '测量条纹间距',
        prompt: '让屏上累积至少 500 个光子，测出条纹间距并与理论值 Δy = λL/d 比较，偏差须小于 3%。',
        hint: '用"红光双缝"预设直接运行即可；也可改变屏距或缝间距后再测。条纹太密（Δy < 0.8 mm）时屏上分辨不出来。',
        explain: '两缝到屏上同一点的光程差 Δ ≈ d·y/L，相邻亮纹的光程差相差一个波长：d·Δy/L = λ，于是 Δy = λL/d。它只与波长、屏距、缝间距有关，与缝宽无关。',
        check: (e) => {
          const m = e._measure();
          const th = e._th.spacing;
          if (!Number.isFinite(m.spacing)) return { done: false, progress: Math.min(0.5, m.count / 500), note: m.count < 500 ? `已累积 ${m.count} 个光子（需要 500 个以上）` : '屏上分辨不出条纹：请增大屏距 L 或减小缝间距 d' };
          const dev = Math.abs(m.spacing / th - 1);
          return { done: m.count >= 500 && dev < 0.03, progress: Math.min(0.5, m.count / 500) + (dev < 0.03 ? 0.5 : 0.2), note: `实测 Δy = ${fmtMm(m.spacing)} mm，理论 ${fmtMm(th)} mm，偏差 ${(dev * 100).toFixed(2)}%` };
        },
      },
      {
        id: 'dark',
        title: '验证单缝衍射第一暗纹',
        prompt: '测出单缝衍射包络的第一暗纹位置，与理论值 y₁ = λL/a 比较，偏差须小于 8%。',
        hint: '第一暗纹必须在屏内（y₁ < 19 mm）：把缝宽 a 调大或屏距 L 调小，例如"宽缝 · 衍射包络"预设。',
        explain: '每条缝自身也有衍射：单缝的暗纹条件是 a·sinθ = kλ，即 y = kλL/a。第一暗纹（k = 1）之外干涉条纹几乎消失——这就是"干涉条纹被衍射包络掐断"的来源。',
        check: (e) => {
          const m = e._measure();
          const th = e._th.firstDark;
          if (!(th < 1.15 * SCREEN_HALF)) return { done: false, progress: 0, note: `理论第一暗纹在 ${fmtMm(th)} mm，已超出探测屏（±${SCREEN_HALF * 1e3} mm）：请增大缝宽 a 或减小屏距 L` };
          if (!Number.isFinite(m.firstDark)) return { done: false, progress: Math.min(0.5, m.count / 800), note: `已累积 ${m.count} 个光子（需要 800 个以上）` };
          const dev = Math.abs(m.firstDark / th - 1);
          return { done: m.count >= 800 && dev < 0.08, progress: 0.5 + (dev < 0.08 ? 0.5 : 0.2), note: `实测 y₁ = ${fmtMm(m.firstDark)} mm，理论 ${fmtMm(th)} mm，偏差 ${(dev * 100).toFixed(2)}%` };
        },
      },
      {
        id: 'accumulate',
        title: '单光子累积出干涉条纹',
        prompt: '让光子累积到 2000 个以上，确认直方图与理论曲线的最大偏差小于 10%。',
        hint: '把发射率调到 300 个/s 以上大约 7 秒即可；也可以先切到"单光子累积"预设看光子逐个到达，再把发射率调高。',
        explain: '每个光子落点服从 I(y) 分布：单个光子的落点完全随机，但大量光子的统计分布必然收敛到干涉图样。统计涨落随光子数按 1/√N 减小——这就是波粒二象性的统计本质。',
        check: (e) => {
          const m = e._measure();
          return { done: m.count >= 2000 && m.dev < 0.1, progress: Math.min(0.7, m.count / 2000) + (m.dev < 0.1 && m.count >= 2000 ? 0.3 : 0), note: `已累积 ${m.count} 个光子，最大偏差 ${(m.dev * 100).toFixed(1)}%` };
        },
      },
      {
        id: 'whichway',
        title: '路径信息让干涉条纹消失',
        prompt: '打开"路径标记"并让光子累积 500 个以上，确认屏上干涉条纹消失（实测可见度小于 0.2）。',
        hint: '点击"路径信息"预设，或直接打开"路径标记"开关；等待光子重新累积。',
        explain: '在一条缝后放一块偏振片，光子经过哪条缝就被"标记"下来，两条路径的偏振互相垂直而不再相干。屏上的强度变成两条单缝衍射之和（总亮度不变），干涉条纹消失——这就是"路径信息"与"干涉"的互补性。',
        check: (e) => {
          const m = e._measure();
          const on = e.params.mark;
          if (!on) return { done: false, progress: 0, note: '请打开"路径标记"' };
          if (m.count < 500) return { done: false, progress: Math.min(0.6, m.count / 500), note: `已累积 ${m.count} 个光子（需要 500 个以上）` };
          return { done: Number.isFinite(m.visibility) && m.visibility < 0.2, progress: 0.7 + (m.visibility < 0.2 ? 0.3 : 0), note: `实测可见度 V = ${Number.isFinite(m.visibility) ? m.visibility.toFixed(3) : '—'}（理论 0）` };
        },
      },
      {
        id: 'color',
        title: '比较红光与蓝光的条纹间距',
        prompt: '在红光（λ ≥ 620 nm）与蓝光（λ ≤ 470 nm）下各测一次条纹间距，确认两者之比等于波长之比（偏差小于 5%）。',
        hint: '点击"自动测量 Δy–λ"可一次扫完整个可见光波段；也可以手动把波长分别调到 650 nm 与 450 nm，各等光子累积到 400 个以上。',
        explain: '条纹间距 Δy = λL/d 与波长成正比：红光条纹宽、蓝光条纹窄。比较两种颜色就能验证 Δy ∝ λ，这正是杨氏实验能测出光波长的原因。',
        check: (e) => {
          const pts = e._ptsLam;
          const red = pts.find((p) => p.lam >= 620);
          const blue = pts.find((p) => p.lam <= 470);
          if (!red || !blue) return { done: false, progress: Math.min(0.5, pts.length / 2), note: `已记录 ${pts.length} 个波长点（需要红光与蓝光各一个）` };
          const ratio = red.dy / blue.dy;
          const expect = red.lam / blue.lam;
          const dev = Math.abs(ratio / expect - 1);
          return { done: dev < 0.05, progress: 0.6 + (dev < 0.05 ? 0.4 : 0.1), note: `Δy(红)/Δy(蓝) = ${ratio.toFixed(3)}，λ红/λ蓝 = ${expect.toFixed(3)}，偏差 ${(dev * 100).toFixed(2)}%` };
        },
      },
      {
        id: 'linear',
        title: '条纹间距与屏距成正比',
        prompt: '在至少 3 个不同的屏距下测出条纹间距，确认 Δy 与 L 成正比（过原点直线的斜率与 λ/d 的偏差小于 5%）。',
        hint: '点击"自动测量 Δy–L"：仪器会自动把屏距从 0.6 m 扫到 3 m 并记录实测点。',
        explain: '屏距 L 增大时，屏上同一点对应的光程差 d·y/L 变小，要让光程差再改变一个波长，y 必须移动得更远：Δy = λL/d 与 L 成正比，图像是一条过原点的直线。',
        check: (e) => {
          const pts = e._ptsL;
          if (pts.length < 3) return { done: false, progress: Math.min(0.5, pts.length / 3), note: `已记录 ${pts.length} 个屏距点（需要 3 个以上）` };
          let sxy = 0;
          let sxx = 0;
          for (const p of pts) {
            sxy += p.L * p.dy;
            sxx += p.L * p.L;
          }
          if (!(sxx > 0)) return { done: false, progress: 0.5, note: '数据不足' };
          const slope = sxy / sxx;
          const expect = e._p.lambda / e._p.d;
          const dev = Math.abs(slope / expect - 1);
          return { done: dev < 0.05, progress: 0.6 + (dev < 0.05 ? 0.4 : 0.1), note: `${pts.length} 个屏距点，拟合斜率 ${(slope * 1e3).toFixed(3)} mm/m，理论 λ/d = ${(expect * 1e3).toFixed(3)} mm/m，偏差 ${(dev * 100).toFixed(2)}%` };
        },
      },
    ];
  }

  defineKnowledge() {
    return [
      {
        title: '光程差与干涉条件',
        html: `屏上距中心 y 处，两缝到该点的光程差为
        <div class="formula">Δ ≈ d·y/L</div>
        两束光叠加后的强度为
        <div class="formula">I(y) = 4·I₀·cos²(π·d·y/(λ·L))</div>
        <b>Δ = mλ</b>（y = mλL/d）时为亮纹，<b>Δ = (m + ½)λ</b> 时为暗纹。相邻亮纹的间距为
        <div class="formula">Δy = λ·L/d</div>`,
      },
      {
        title: '单缝衍射包络',
        html: `每条缝自身也会衍射。单缝的强度分布为
        <div class="formula">I₁(y) = I₀·(sin β/β)²，　β = π·a·y/(λ·L)</div>
        暗纹条件 a·sinθ = kλ，即 <b>y = kλL/a</b>。双缝的总强度是干涉因子与衍射包络的乘积：
        <div class="formula">I(y) = 4·I₀·cos²(π·d·y/(λ·L))·(sin β/β)²</div>
        干涉条纹只出现在包络的中央亮纹里——缝越宽，包络越窄，能看到的条纹越少。`,
      },
      {
        title: '可见度',
        html: `条纹的明暗反差用<b>可见度</b>描述：
        <div class="formula">V = (I<sub>max</sub> − I<sub>min</sub>)/(I<sub>max</sub> + I<sub>min</sub>)</div>
        两缝光强相等时 V = 1（暗纹全黑）；两束光强不等或相干性下降时 V &lt; 1。本实验用"路径标记"连续调节相干性：标记越强，V 越小。`,
      },
      {
        title: '路径信息（which-way）与干涉',
        html: `在一条缝后放一块偏振片，光子经过哪条缝就被"标记"下来。若两缝的偏振夹角为 θ，两束光的相干度为
        <div class="formula">γ = |cos θ|，　I(y) = 2·I₀·(sin β/β)²·(1 + γ·cos 2φ)</div>
        θ = 90° 时 γ = 0，<b>干涉条纹完全消失</b>，屏上只剩两条单缝衍射之和（总光强不变）。知道光子走哪条缝，就再也看不到干涉——这是量子力学"互补性"最直观的体现。`,
      },
      {
        title: '单光子累积',
        html: `把光强降到极弱，光子一个一个到达探测屏：每个光子的落点服从 I(y) 分布，单个光子的落点完全随机。
        <div class="formula">P(y) ∝ I(y)，　N 很大时 N(y)/N → I(y)/∫I dy</div>
        光子数越多，直方图越贴近理论曲线，统计涨落按 1/√N 减小。本实验用"随机化低差异序列"抽样，涨落真实但比纯随机抽样收敛更快。`,
      },
      {
        title: '用双缝测波长',
        html: `测出条纹间距 Δy、已知缝间距 d 与屏距 L，就能反推光的波长：
        <div class="formula">λ = d·Δy/L</div>
        杨氏 1801 年正是用这个方法第一次测出了光的波长，并证明光是波动。650 nm 红光在 d = 0.5 mm、L = 1.5 m 下的条纹间距只有 1.95 mm——所以双缝实验对"毫米级的几何量"极其敏感。`,
      },
    ];
  }

  defineExtensions() {
    return [
      { q: '为什么缝宽 a 不影响条纹间距？', a: '缝宽只决定衍射包络（sin β/β）² 的宽窄，而条纹间距由 cos²(πdy/λL) 决定，只与 λ、L、d 有关。调大 a 会让包络变窄，能看到的条纹数变少，但相邻亮纹的距离不变。' },
      { q: '为什么打开路径标记后总亮度不变？', a: '偏振片只破坏两条路径之间的相干性，并不吸收光子（理想情况下）。相干项 2√(I₁I₂)·cos Δφ 消失后，强度变成 I₁ + I₂，总光能守恒——只是从"有明暗"变成"均匀"。' },
      { q: '如果两条缝的偏振夹角是 45° 而不是 90° 呢？', a: '相干度 γ = |cos 45°| ≈ 0.707，条纹还在但对比度下降：V ≈ 0.71。这说明"路径信息"是连续的：标记得越清楚（偏振夹角越接近 90°），干涉越弱。' },
      { q: '单个光子是怎么"同时穿过两条缝"的？', a: '这是量子力学的核心问题。光子的概率振幅同时沿两条路径传播并在屏上相干叠加，所以落点分布呈现干涉条纹；但一旦测量它走哪条缝，振幅的相干性就被破坏，条纹消失。' },
      { q: '为什么把屏拉远条纹会变宽？', a: '屏距 L 越大，同样的缝间距 d 对应的光程差 d·y/L 随 y 变化得越慢，要让光程差改变一个波长需要移动更长的距离，所以 Δy = λL/d 变大。' },
      { q: '真实的双缝实验用什么做探测屏？', a: '常用光电倍增管或单光子探测器阵列（CCD / EMCCD）：每个光子触发一次计数，累积几分钟后才能看出干涉图样——这也是"单光子累积"预设想呈现的实验过程。' },
    ];
  }

  defineGraphs() {
    this.plotI = new CustomPlot({
      title: '屏上强度分布（直方图：累积光子 · 曲线：理论）',
      height: 210,
      xLabel: 'y (mm)',
      yLabel: 'I / I₀',
      legend: [
        { label: '理论 I(y)', color: PALETTE.amber },
        { label: '光子直方图', color: PALETTE.cyan },
        { label: '单缝第一暗纹', color: PALETTE.green },
      ],
      // 用普通函数：this 指向绘图对象，才能调用其 _axes 画坐标轴
      draw: function (g, w, h, e) {
        e._drawProfile(g, w, h, this);
      },
    });
    this.plotL = new CustomPlot({
      title: '条纹间距 Δy – 屏距 L（斜率 = λ/d）',
      height: 180,
      xLabel: 'L (m)',
      yLabel: 'Δy (mm)',
      legend: [
        { label: '理论直线', color: PALETTE.white },
        { label: '实测点', color: PALETTE.cyan },
        { label: '当前', color: PALETTE.green },
      ],
      onSample: (e) => e.recordPoint(),
      draw: function (g, w, h, e) {
        e._drawSpacing(g, w, h, this, 'L');
      },
    });
    this.plotLam = new CustomPlot({
      title: '条纹间距 Δy – 波长 λ（正比于 λ）',
      height: 180,
      xLabel: 'λ (nm)',
      yLabel: 'Δy (mm)',
      legend: [
        { label: '理论直线', color: PALETTE.white },
        { label: '实测点', color: PALETTE.cyan },
        { label: '当前', color: PALETTE.green },
      ],
      draw: function (g, w, h, e) {
        e._drawSpacing(g, w, h, this, 'lambda');
      },
    });
    this.plotV = new LinePlot({
      title: '条纹可见度（实测 / 理论）',
      window: 20,
      yLabel: 'V',
      xLabel: 't (s)',
      height: 150,
      yMin: 0,
      yMax: 1.05,
      series: [
        { label: '实测 V', color: PALETTE.cyan, get: (e) => e._measure().visibility },
        { label: '理论 V', color: PALETTE.amber, get: (e) => e._th.visibility },
      ],
    });
    this.plotN = new LinePlot({
      title: '累积光子数',
      window: 30,
      yLabel: 'N',
      xLabel: 't (s)',
      height: 150,
      series: [{ label: '累积光子数', color: PALETTE.green, get: (e) => e.state[I_COUNT] }],
    });
    return [this.plotI, this.plotL, this.plotLam, this.plotV, this.plotN];
  }

  // ------------------------------------------------------------------ 场景
  _mesh(geo, material, cast = true, receive = true, parent = this.root) {
    const m = new THREE.Mesh(geo, material);
    m.castShadow = cast;
    m.receiveShadow = receive;
    parent.add(m);
    return m;
  }

  /** 立柱 + 底座夹块：从导轨顶面升到指定高度 */
  _post(x, z, top, r = 0.011, parent = this.root) {
    const h = top - RAIL_TOP;
    if (!(h > 0)) return null;
    const post = this._mesh(new THREE.CylinderGeometry(r, r, h, 20), this.ctx.mat.steel, true, true, parent);
    post.position.set(x, RAIL_TOP + h / 2, z);
    const clamp = this._mesh(new THREE.CylinderGeometry(r + 0.014, r + 0.018, 0.012, 24), this.ctx.mat.darkMetal, true, true, parent);
    clamp.position.set(x, RAIL_TOP + 0.006, z);
    return post;
  }

  build() {
    const { mat } = this.ctx;

    // —— 黑色阳极氧化底板 + 导轨（深色高粗糙度，避免大面积反光）——
    const base = this._mesh(new THREE.BoxGeometry(1.16, BASE_T, 0.36), mat.blackAnodized);
    base.position.set(-0.065, BASE_T / 2, 0);
    const rail = this._mesh(new THREE.BoxGeometry(1.06, RAIL_T, 0.05), mat.darkMetal);
    rail.position.set(-0.065, BASE_T + RAIL_T / 2, 0);
    const boltGeo = new THREE.CylinderGeometry(0.007, 0.007, 0.005, 6);
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) {
        const b = this._mesh(boltGeo, mat.chrome);
        b.position.set(-0.065 + sx * 0.55, BASE_T + 0.0025, sz * 0.15);
      }

    // —— 非共享材质（随参数变化）——
    this.glassMat = mat.glass.clone();
    this.glassMat.userData.shared = false;
    this.glassMat.opacity = 0.06;
    this.glassMat.envMapIntensity = 0.5;
    this.glassMat.side = THREE.FrontSide;
    this.plateMat = mat.std({ color: 0x39404a, metalness: 0.9, roughness: 0.56 });
    this.plateMat.userData.shared = false;
    this.beamMat = new THREE.MeshBasicMaterial({ color: 0xff2a1a, transparent: true, opacity: 0.34, blending: THREE.AdditiveBlending, depthWrite: false });
    this.beamMat.userData.shared = false;
    this.apMat = new THREE.MeshBasicMaterial({ color: 0xff2a1a });
    this.apMat.userData.shared = false;
    this.slitGlowMat = new THREE.MeshBasicMaterial({ color: 0xff2a1a, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    this.slitGlowMat.userData.shared = false;
    this.fanMat = new THREE.MeshBasicMaterial({ color: 0xff2a1a, transparent: true, opacity: 0.05, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    this.fanMat.userData.shared = false;
    this.pathMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false });
    this.pathMat.userData.shared = false;
    this.markMat = new THREE.MeshBasicMaterial({ color: 0xffb454 });
    this.markMat.userData.shared = false;
    this.housingMat = mat.darkMetal.clone();
    this.housingMat.userData.shared = false;
    this.ledMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0x7dffb0).multiplyScalar(1.5) });
    this.ledMat.userData.shared = false;
    this.axisMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffb454).multiplyScalar(1.5) });
    this.axisMat.userData.shared = false;

    // —— 屏上落点画布（逐点累积）——
    this.dotsTex = drawnTexture(
      (g, w, h) => {
        g.fillStyle = '#000';
        g.fillRect(0, 0, w, h);
      },
      { w: SCR_CW, h: SCR_CH, srgb: false }
    );
    this.dotsG = this.dotsTex.image.getContext('2d');
    this.screenU = {
      uHalf: { value: SCREEN_HALF },
      uKEnv: { value: 0 },
      uKFringe: { value: 0 },
      uMark: { value: 0 },
      uGain: { value: 1.05 },
      uPx: { value: 3e-4 },
      uColor: { value: new THREE.Color(1, 0.15, 0.05) },
      uDots: { value: this.dotsTex },
      uDotsGain: { value: 0.8 },
    };

    this._buildSource();
    this._buildSlits();
    this._buildScreen();
    this._buildReadout();
    this._buildPhotons();
    this._buildBeams();
    this._buildLabels();
    this._buildDrag();
  }

  /** 单光子源：散热片、出光口、准直透镜、顶部状态屏、电源线 */
  _buildSource() {
    const { mat } = this.ctx;
    const g = new THREE.Group();
    this.root.add(g);
    const len = X_SRC1 - X_SRC0;
    const cx = (X_SRC0 + X_SRC1) / 2;
    const body = this._mesh(new THREE.CylinderGeometry(0.034, 0.034, len, 36).rotateZ(Math.PI / 2), mat.darkMetal, true, true, g);
    body.position.set(cx, Y0, 0);
    const finGeo = new THREE.CylinderGeometry(0.043, 0.043, 0.004, 36).rotateZ(Math.PI / 2);
    for (let k = 0; k < 9; k++) {
      const f = this._mesh(finGeo, mat.blackAnodized, true, true, g);
      f.position.set(X_SRC0 + 0.026 + k * 0.011, Y0, 0);
    }
    const nose = this._mesh(new THREE.CylinderGeometry(0.021, 0.03, 0.026, 32).rotateZ(-Math.PI / 2), mat.blackAnodized, true, true, g);
    nose.position.set(X_SRC1 + 0.013, Y0, 0);
    const hole = this._mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.004, 24).rotateZ(Math.PI / 2), mat.rubber, false, false, g);
    hole.position.set(X_SRC1 + 0.0265, Y0, 0);
    const ap = this._mesh(new THREE.CircleGeometry(0.0062, 24).rotateY(Math.PI / 2), this.apMat, false, false, g);
    ap.position.set(X_AP - 0.0002, Y0, 0);
    // 准直透镜（低反射玻璃）
    const lensRing = this._mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.012, 32).rotateZ(Math.PI / 2), mat.darkMetal, true, true, g);
    lensRing.position.set(X_LENS, Y0, 0);
    const lens = this._mesh(new THREE.SphereGeometry(0.021, 28, 18).scale(0.3, 1, 1), this.glassMat, false, false, g);
    lens.position.set(X_LENS, Y0, 0);
    this._post(X_LENS, 0, Y0 - 0.022, 0.009, g);
    // 顶部状态屏
    const box = this._mesh(new THREE.BoxGeometry(0.115, 0.02, 0.04), mat.plasticBlack, true, true, g);
    box.position.set(cx + 0.035, Y0 + 0.043, 0);
    this.scrS = makeScreen(256, 64, 0.1, 0.025);
    this.scrS.mesh.rotation.x = -Math.PI / 2;
    this.scrS.mesh.position.set(cx + 0.035, Y0 + 0.0535, 0);
    this.root.add(this.scrS.mesh);
    for (const x of [X_SRC0 + 0.04, X_SRC1 - 0.03]) this._post(x, 0, Y0 - 0.03, 0.012, g);
    const tail = this._mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.016, 28).rotateZ(Math.PI / 2), mat.plasticBlack, true, true, g);
    tail.position.set(X_SRC0 - 0.008, Y0, 0);
    const led = this._mesh(new THREE.SphereGeometry(0.004, 12, 8), this.ledMat, false, false, g);
    led.position.set(X_SRC0 + 0.02, Y0 + 0.036, 0.02);
    // 电源线
    this.root.add(
      tubeCable(
        [
          [X_SRC0 - 0.016, Y0, 0],
          [X_SRC0 - 0.04, Y0 - 0.03, 0.02],
          [-0.615, 0.035, 0.06],
          [-0.63, 0.03, 0.14],
          [-0.625, 0.03, 0.2],
        ],
        0.0038,
        mat.rubber,
        { segments: 60, radial: 8 }
      )
    );
  }

  /** 双缝片：薄金属片上的两条狭缝（缝间距与缝宽随参数变化）+ 可推入的偏振片 */
  _buildSlits() {
    const { mat } = this.ctx;
    const g = new THREE.Group();
    g.position.set(X_SLIT, 0, 0);
    this.root.add(g);
    this.slitGroup = g;
    // 镜架：左右两根立柱 + 上下横梁
    const barV = new THREE.BoxGeometry(0.012, PLATE_H + 0.02, 0.012);
    for (const sz of [-1, 1]) {
      const b = this._mesh(barV, mat.darkMetal, true, true, g);
      b.position.set(0.004, Y0, sz * (PLATE_W / 2 + 0.008));
    }
    const barH = new THREE.BoxGeometry(0.012, 0.01, PLATE_W + 0.028);
    for (const sy of [-1, 1]) {
      const b = this._mesh(barH, mat.darkMetal, true, true, g);
      b.position.set(0.004, Y0 + sy * (PLATE_H / 2 + 0.006), 0);
    }
    this._post(0.004, 0, Y0 - PLATE_H / 2 - 0.011, 0.011, g);
    // 缝片：3 条横条 + 4 个缝端挡块（单位立方体，按参数缩放）
    const unit = new THREE.BoxGeometry(1, 1, 1);
    this.slitBars = [];
    for (let i = 0; i < 3; i++) this.slitBars.push(this._mesh(unit, this.plateMat, true, true, g));
    this.slitEnds = [];
    for (let i = 0; i < 4; i++) this.slitEnds.push(this._mesh(unit, this.plateMat, true, true, g));
    // 缝口的微弱辉光（表示被照亮）
    this.slitGlows = [];
    for (let i = 0; i < 2; i++) {
      const m = this._mesh(new THREE.PlaneGeometry(1, 1).rotateY(Math.PI / 2), this.slitGlowMat, false, false, g);
      m.renderOrder = 2;
      this.slitGlows.push(m);
    }
    // 偏振片（路径标记）：推入一条缝的后方
    this.polGroup = new THREE.Group();
    g.add(this.polGroup);
    const pol = this._mesh(new THREE.BoxGeometry(0.003, 0.03, 0.042), this.glassMat, false, false, this.polGroup);
    pol.position.set(0, 0, 0);
    const fb = new THREE.BoxGeometry(0.006, 0.004, 0.05);
    for (const sy of [-1, 1]) {
      const b = this._mesh(fb, mat.darkMetal, true, true, this.polGroup);
      b.position.set(0, sy * 0.017, 0);
    }
    const fs = new THREE.BoxGeometry(0.006, 0.038, 0.004);
    for (const sz of [-1, 1]) {
      const b = this._mesh(fs, mat.darkMetal, true, true, this.polGroup);
      b.position.set(0, 0, sz * 0.023);
    }
    const axis = this._mesh(new THREE.BoxGeometry(0.0015, 0.03, 0.0015), this.axisMat, false, false, this.polGroup);
    axis.position.set(-0.002, 0, 0);
    // 拖拽代理（不可见）
    this.slitHit = this._mesh(new THREE.BoxGeometry(0.03, PLATE_H + 0.03, PLATE_W + 0.03), new THREE.MeshBasicMaterial({ visible: false }), false, false, g);
    this.slitHit.position.set(0.004, Y0, 0);
  }

  /** 探测屏：canvas 逐点累积光子落点 + 着色器绘制理论强度分布 */
  _buildScreen() {
    const { mat } = this.ctx;
    const g = new THREE.Group();
    this.root.add(g);
    this.screenGroup = g;
    this.screenMat = new THREE.ShaderMaterial({
      uniforms: this.screenU,
      vertexShader: ScreenShader.vertexShader,
      fragmentShader: ScreenShader.fragmentShader,
      side: THREE.DoubleSide,
    });
    this.screenMat.userData.shared = false;
    this.screenMesh = this._mesh(new THREE.PlaneGeometry(SCREEN_W, SCREEN_H).rotateY(-Math.PI / 2), this.screenMat, false, false, g);
    this.screenMesh.position.set(0, Y0, 0);
    // 屏框与外壳
    const fb = new THREE.BoxGeometry(0.012, 0.008, SCREEN_W + 0.024);
    for (const sy of [-1, 1]) {
      const b = this._mesh(fb, mat.darkMetal, true, true, g);
      b.position.set(0.004, Y0 + sy * (SCREEN_H / 2 + 0.004), 0);
    }
    const fs = new THREE.BoxGeometry(0.012, SCREEN_H + 0.016, 0.008);
    for (const sz of [-1, 1]) {
      const b = this._mesh(fs, mat.darkMetal, true, true, g);
      b.position.set(0.004, Y0, sz * (SCREEN_W / 2 + 0.004));
    }
    const housing = this._mesh(new THREE.BoxGeometry(0.03, SCREEN_H + 0.02, SCREEN_W + 0.02), this.housingMat, true, true, g);
    housing.position.set(0.022, Y0, 0);
    // 滑台与立柱
    const car = this._mesh(new THREE.BoxGeometry(0.07, 0.02, 0.09), this.housingMat, true, true, g);
    car.position.set(0.02, RAIL_TOP + 0.01, 0);
    this._post(0.02, 0, Y0 - SCREEN_H / 2 - 0.01, 0.012, g);
    // 最近一个光子落点的标记线
    this.lastMark = this._mesh(new THREE.BoxGeometry(0.002, 0.0035, SCREEN_W * 0.98), this.markMat, false, false, g);
    this.lastMark.position.set(-0.002, Y0, 0);
    this.lastMark.visible = false;
    // 拖拽代理（不可见）
    this.screenHit = this._mesh(new THREE.BoxGeometry(0.06, SCREEN_H + 0.04, SCREEN_W + 0.04), new THREE.MeshBasicMaterial({ visible: false }), false, false, g);
    this.screenHit.position.set(0.012, Y0, 0);
    // 屏 → 导轨的短线缆（随屏移动）
    g.add(
      tubeCable(
        [
          [0.03, RAIL_TOP + 0.02, 0.045],
          [0.035, RAIL_TOP + 0.006, 0.06],
          [0.02, RAIL_TOP + 0.002, 0.075],
        ],
        0.003,
        mat.rubber,
        { segments: 24, radial: 8 }
      )
    );
  }

  /** 读数盒（光子计数器）与线缆 */
  _buildReadout() {
    const { mat } = this.ctx;
    const box = this._mesh(new THREE.BoxGeometry(0.16, 0.075, 0.11), mat.plasticBlack);
    box.position.set(BOX_X, BASE_T + 0.0375, BOX_Z);
    const face = this._mesh(new THREE.BoxGeometry(0.15, 0.066, 0.004), mat.darkMetal);
    face.position.set(BOX_X, BASE_T + 0.0375, BOX_Z + 0.056);
    this.scrR = makeScreen(256, 96, 0.13, 0.049);
    this.scrR.mesh.position.set(BOX_X, BASE_T + 0.04, BOX_Z + 0.0585);
    this.root.add(this.scrR.mesh);
    const knob = this._mesh(new THREE.CylinderGeometry(0.01, 0.012, 0.012, 24).rotateX(Math.PI / 2), mat.steel);
    knob.position.set(BOX_X + 0.062, BASE_T + 0.02, BOX_Z + 0.06);
    const led = this._mesh(new THREE.SphereGeometry(0.004, 12, 8), this.ledMat, false, false);
    led.position.set(BOX_X - 0.062, BASE_T + 0.02, BOX_Z + 0.058);
    // 线缆：读数盒 → 导轨、读数盒 → 双缝片架
    this.root.add(
      tubeCable(
        [
          [BOX_X + 0.05, BASE_T + 0.012, BOX_Z - 0.056],
          [BOX_X + 0.07, BASE_T + 0.008, 0.09],
          [-0.2, BASE_T + 0.01, 0.04],
          [-0.14, RAIL_TOP + 0.004, 0.027],
        ],
        0.0032,
        mat.rubber,
        { segments: 48, radial: 8 }
      )
    );
    this.root.add(
      tubeCable(
        [
          [BOX_X - 0.05, BASE_T + 0.012, BOX_Z - 0.056],
          [BOX_X - 0.06, BASE_T + 0.008, 0.1],
          [-0.47, BASE_T + 0.01, 0.05],
          [-0.5, RAIL_TOP + 0.004, 0.027],
        ],
        0.0032,
        mat.plasticRed,
        { segments: 48, radial: 8 }
      )
    );
  }

  /** 光路中的光子（发光小球，实例化网格） */
  _buildPhotons() {
    this.photonMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.photonMat.userData.shared = false;
    this.photons = new THREE.InstancedMesh(new THREE.SphereGeometry(0.0034, 10, 8), this.photonMat, MAXPH);
    this.photons.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.photons.frustumCulled = false;
    this.photons.count = 0;
    this.root.add(this.photons);
  }

  /** 入射光束、衍射扇面、方向箭头与两条光程线 */
  _buildBeams() {
    const unit = new THREE.CylinderGeometry(1, 1, 1, 14, 1, true).rotateZ(Math.PI / 2).translate(0.5, 0, 0);
    this.beamIn = this._mesh(unit, this.beamMat, false, false);
    this.beamIn.renderOrder = 3;
    // 衍射扇面：双缝 → 探测屏（动态四边形）
    const fanGeo = new THREE.BufferGeometry();
    fanGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(12), 3));
    fanGeo.setIndex([0, 1, 2, 2, 1, 3]);
    this.fan = this._mesh(fanGeo, this.fanMat, false, false);
    this.fan.frustumCulled = false;
    this.fan.renderOrder = 1;
    // 两条光程线（缝 → 最近一个光子的落点）
    this.pathA = this._mesh(unit, this.pathMat, false, false);
    this.pathB = this._mesh(unit, this.pathMat, false, false);
    this.pathA.renderOrder = 3;
    this.pathB.renderOrder = 3;
    // 方向箭头
    const arrow = (color, r = 0.0026, hl = 0.022, hr = 0.0075) => {
      const a = new VectorArrow({ color, radius: r, headLength: hl, headRadius: hr, intensity: 1.3 });
      this.root.add(a.group);
      this._arrows.push(a);
      return a;
    };
    this.arIn = arrow(0xffffff);
    this.arOut = arrow(0xffd0a0);
  }

  _buildLabels() {
    const L = this.ctx.labels;
    const world = (x, y, z) => _w.set(x, y + LAB.benchY, z);
    const cx = (X_SRC0 + X_SRC1) / 2;
    this.labSrc = L.add({ text: () => `λ = ${this.params.lambda} nm · ${this.params.rate} 个/s`, position: () => world(cx + 0.035, Y0 + 0.078, 0), color: 'amber', cls: 'plain', offset: [0, -4] });
    this.labSlit = L.add({ text: () => `双缝 · d = ${this.params.d.toFixed(2)} mm · a = ${this.params.a.toFixed(3)} mm`, position: () => world(X_SLIT, Y0 + PLATE_H / 2 + 0.03, 0), color: 'cyan', offset: [0, -4] });
    this.labScreen = L.add({ text: () => `探测屏 · L = ${this.params.L.toFixed(2)} m`, position: () => world(this.screenGroup.position.x, Y0 + SCREEN_H / 2 + 0.03, 0), color: 'cyan', offset: [0, -4] });
    this.labFringe = L.add({ text: () => `条纹间距 Δy = ${fmtMm(this._th.spacing)} mm`, position: () => world(this.screenGroup.position.x, Y0 - SCREEN_H / 2 - 0.012, 0.02), color: 'white', cls: 'plain', offset: [0, -2] });
    this.labDelta = L.add({ text: () => `光程差 Δ = ${this._deltaText()}`, position: () => world(this.screenGroup.position.x - 0.03, Y0 + this._lastYScene(), 0), color: 'amber', offset: [0, -2] });
    this.labCount = L.add({ text: () => `N = ${this.state[I_COUNT].toFixed(0)} 个光子`, position: () => world(BOX_X, BASE_T + 0.09, BOX_Z), color: 'green', offset: [0, -4] });
    this.labPol = L.add({ text: () => '偏振片（路径标记）', position: () => world(X_SLIT + 0.02, Y0 + PLATE_H / 2 + 0.012, 0.05), color: 'magenta', cls: 'plain', offset: [0, -2] });
    this._labels.push(this.labSrc, this.labSlit, this.labScreen, this.labFringe, this.labDelta, this.labCount, this.labPol);
  }

  /** 拖拽：探测屏（改变屏距 L）、双缝片（改变缝间距 d） */
  _buildDrag() {
    const pause = () => {
      this._wasPaused = this.ctx.app.sim.paused;
      this.ctx.app.sim.paused = true;
    };
    const resume = () => {
      this.ctx.app.sim.paused = this._wasPaused;
      this.ctx.app.ui.syncTransport();
    };
    // ① 探测屏：沿光轴（x）拖动 → 屏距 L
    let L0 = 0;
    let x0 = 0;
    this.ctx.drag.add(this.screenHit, {
      plane: () => this._dragPlane.setFromNormalAndCoplanarPoint(_v.set(0, 1, 0), _w.set(0, Y0 + LAB.benchY, 0)),
      keepOffset: false,
      onStart: (pt) => {
        pause();
        L0 = this.params.L;
        x0 = pt.x;
      },
      onDrag: (pt) => {
        this.setParam('L', L0 + (pt.x - x0) / L_K);
      },
      onEnd: resume,
      onHover: (on) => this.housingMat.emissive.setScalar(on ? 0.2 : 0),
    });
    // ② 双缝片：沿竖直方向（y）拖动 → 缝间距 d
    let d0 = 0;
    let y0 = 0;
    this.ctx.drag.add(this.slitHit, {
      plane: () => this._dragPlane.setFromNormalAndCoplanarPoint(_v.set(0, 0, 1), _w.set(X_SLIT, Y0 + LAB.benchY, 0)),
      keepOffset: false,
      onStart: (pt) => {
        pause();
        d0 = this.params.d;
        y0 = pt.y;
      },
      onDrag: (pt) => {
        this.setParam('d', d0 + ((pt.y - y0) / K_SLIT) * 1e3);
      },
      onEnd: resume,
      onHover: (on) => this.plateMat.emissive.setScalar(on ? 0.18 : 0),
    });
  }

  // ------------------------------------------------------------------ 物理
  /** 由参数与状态填充物理参数对象（画面、读数、图像共用） */
  _ensureTheory() {
    const q = this.params;
    const s = this.state;
    const mark = s && s.length > I_MARK ? s[I_MARK] : q.mark ? 1 : 0;
    const key = `${q.lambda}|${q.d}|${q.a}|${q.L}|${mark.toFixed(3)}`;
    if (key === this._thKey && this._th) return;
    this._thKey = key;
    const p = this._p;
    p.lambda = q.lambda * 1e-9;
    p.d = q.d * 1e-3;
    p.a = q.a * 1e-3;
    p.L = q.L;
    p.mark = mark;
    p.I0 = 1;
    this._th = {
      spacing: P.fringeSpacing(p),
      firstDark: P.firstDarkFringe(p),
      visibility: P.visibility(p),
      total: P.screenIntegral(p, SCREEN_HALF, 400),
    };
    this._cdf = P.buildPhotonCdf(p, SCREEN_HALF, 512);
  }

  _initState() {
    this.allocState(N_STATE);
    const s = this.state;
    s[I_SEQ] = 0;
    s[I_SEED] = 0x9e3779b9;
    s[I_SHIFT] = 0;
    s[I_MARK] = this.params.mark ? 1 : 0;
    this._landed = [];
    this._thKey = '';
    this._meas = null;
    this._measKey = '';
    this._measT = -1;
    this._ensureTheory();
  }

  _afterReset() {
    this._landed = [];
    this._ptsL.length = 0;
    this._ptsLam.length = 0;
    this._recLast = { d: null, a: null, mark: null, L: null, lam: null };
    this._sweep = null;
    this._meas = null;
    this._measKey = '';
    if (this.scrS) this.scrS.key = '';
    if (this.scrR) this.scrR.key = '';
    this._clearDots();
  }

  _afterRestore() {
    this._landed = [];
    this._dotsRedraw = true;
    this._meas = null;
    this._measKey = '';
  }

  onSeek() {
    this._afterRestore();
  }

  /** 参数改变：累积的光子不再对应新的分布，清空后重新累积 */
  _onParam(key) {
    this.clearAccumulation();
    const q = this.params;
    const last = this._recLast;
    if (key === 'd' || key === 'a' || key === 'mark') {
      // 两条直线（Δy–L 与 Δy–λ）的斜率都变了：实测点全部作废
      this._ptsL.length = 0;
      this._ptsLam.length = 0;
      last.d = q.d;
      last.a = q.a;
      last.mark = q.mark;
      last.L = null;
      last.lam = null;
    } else if (key === 'lambda') {
      // Δy–L 直线的斜率 λ/d 变了；Δy–λ 的点仍然有效（λ 正是被扫描的变量）
      this._ptsL.length = 0;
      last.L = null;
    } else if (key === 'L') {
      // Δy–λ 直线的斜率 L/d 变了；Δy–L 的点仍然有效
      this._ptsLam.length = 0;
      last.lam = null;
    }
    if (!this._sweepBusy) this._sweep = null;
  }

  /** 清空屏上累积（直方图、落点画布、计数） */
  clearAccumulation(toast = false) {
    const s = this.state;
    if (s && s.length >= N_STATE) {
      for (let i = 0; i < BINS; i++) s[HIST + i] = 0;
      // 飞行中的光子仍按旧参数抽样，一并清除，避免旧分布污染新的累积
      for (let i = 0; i < MAXPH; i++) s[PH + i * STRIDE + 4] = 0;
      s[I_COUNT] = 0;
      s[I_SUMY] = 0;
      s[I_SUMY2] = 0;
      s[I_LASTY] = 0;
      s[I_ALIVE] = 0;
    }
    this._landed = [];
    this._meas = null;
    this._measKey = '';
    this._clearDots();
    if (toast) this.ctx.ui?.toast?.('已清空屏上的光子累积', 'info', 2000);
  }

  _clearDots() {
    if (!this.dotsG) return;
    const g = this.dotsG;
    g.globalCompositeOperation = 'source-over';
    g.fillStyle = '#000';
    g.fillRect(0, 0, SCR_CW, SCR_CH);
    this.dotsTex.needsUpdate = true;
    this._dotsRedraw = false;
  }

  /** 回溯后由直方图重建落点画布（保证画面与状态一致） */
  _redrawDotsFromHistogram() {
    const s = this.state;
    const g = this.dotsG;
    g.globalCompositeOperation = 'source-over';
    g.fillStyle = '#000';
    g.fillRect(0, 0, SCR_CW, SCR_CH);
    g.globalCompositeOperation = 'lighter';
    g.fillStyle = 'rgba(255,255,255,0.6)';
    for (let b = 0; b < BINS; b++) {
      const c = s[HIST + b];
      if (!(c > 0)) continue;
      const py = (1 - (b + 0.5) / BINS) * SCR_CH;
      const n = Math.min(400, Math.round(c));
      for (let k = 0; k < n; k++) {
        const px = ((k * 0.7548776662 + b * 0.6180339887) % 1) * SCR_CW;
        g.fillRect(px - 1.5, py - 2, 3, 4);
      }
    }
    this.dotsTex.needsUpdate = true;
    this._dotsRedraw = false;
  }

  /** 发射一个光子：落点由随机化低差异序列抽样 */
  _emitOne(s) {
    let slot = -1;
    for (let i = 0; i < MAXPH; i++) {
      if (s[PH + i * STRIDE + 4] < 0.5) {
        slot = i;
        break;
      }
    }
    if (slot < 0) return;
    const o = PH + slot * STRIDE;
    const u = P.nextQuantile(s, I_SEQ, I_SHIFT, I_SEED);
    const k = s[I_SEQ];
    s[o] = 0;
    s[o + 1] = P.samplePhoton(this._cdf, u);
    s[o + 2] = (k * 0.4142135623730951) % 1 < 0.5 ? 1 : -1;
    s[o + 3] = (k * 0.7548776662466927) % 1;
    s[o + 4] = 1;
    s[I_EMIT] += 1;
  }

  _step(h) {
    const q = this.params;
    const s = this.state;
    // —— 偏振片推入光路（路径标记强度弛豫）——
    s[I_MARK] = P.relax(s[I_MARK], q.mark ? 1 : 0, TAU_MARK, h);
    this._ensureTheory();
    if (this._sweep) this._advanceSweep(h);
    // —— 发射 ——
    const dt = h * q.speed;
    s[I_ACC] += q.rate * dt;
    let emit = 0;
    while (s[I_ACC] >= 1) {
      s[I_ACC] -= 1;
      emit++;
    }
    for (let k = 0; k < emit; k++) this._emitOne(s);
    // —— 推进飞行中的光子，到达探测屏时落入直方图 ——
    const du = dt / T_FLIGHT;
    let alive = 0;
    let landed = 0;
    for (let i = 0; i < MAXPH; i++) {
      const o = PH + i * STRIDE;
      if (s[o + 4] < 0.5) continue;
      s[o] += du;
      if (s[o] < 1) {
        alive++;
        continue;
      }
      const y = s[o + 1];
      s[HIST + P.binIndex(y, SCREEN_HALF, BINS)] += 1;
      s[I_COUNT] += 1;
      landed++;
      s[I_LASTY] = y;
      s[I_LASTZ] = s[o + 3];
      s[I_SUMY] += y;
      s[I_SUMY2] += y * y;
      s[o] = 0;
      s[o + 4] = 0;
      if (this._landed.length < 4000) this._landed.push(y, s[o + 3]);
    }
    s[I_ALIVE] = alive;
    if (landed > 0) {
      // 单光子探测器：每个光子落到屏上"嗒"一声
      this.ctx.audio?.click?.({ gain: 0.2, freq: 3600 + Math.random() * 500, key: 'doubleslit', gap: 32 });
    }
  }

  // —— 测量（限频缓存）——
  _measure(force = false) {
    const s = this.state;
    if (!s || s.length < N_STATE) return { count: 0, dev: 1, spacing: NaN, visibility: NaN, firstDark: NaN, peaks: 0, r2: 0, mean: 0, rms: 0 };
    this._ensureTheory();
    const key = `${this._thKey}|${s[I_COUNT]}`;
    if (!force && this._meas && key === this._measKey && this.time - this._measT < 0.25) return this._meas;
    const p = this._p;
    const hist = s.subarray(HIST, HIST + BINS);
    const n = s[I_COUNT];
    const m = this._meas || (this._meas = {});
    m.count = n;
    m.dev = n > 0 ? P.histogramDeviation(hist, p, SCREEN_HALF) : 1;
    const spTh = this._th.spacing;
    m.visibility = n >= 20 ? P.measureVisibility(hist, SCREEN_HALF, spTh, 1.5) : NaN;
    const sp = n >= 60 ? P.measureFringeSpacing(hist, SCREEN_HALF) : null;
    // 没有干涉条纹（可见度很低）时，间距测量没有意义
    const fringes = !Number.isFinite(m.visibility) || m.visibility >= 0.2;
    m.spacing = sp && fringes ? sp.spacing : NaN;
    m.spacingR2 = sp && fringes ? sp.r2 : 0;
    m.peaks = sp ? sp.peaks : 0;
    const env = n >= 200 && this._th.firstDark < 1.15 * SCREEN_HALF ? P.measureEnvelopeZero(hist, SCREEN_HALF) : null;
    m.firstDark = env ? env.y1 : NaN;
    m.firstDarkR2 = env ? env.r2 : 0;
    m.mean = n > 0 ? s[I_SUMY] / n : 0;
    m.rms = n > 0 ? Math.sqrt(Math.max(0, s[I_SUMY2] / n)) : 0;
    this._measKey = key;
    this._measT = this.time;
    return m;
  }

  /** 记录实测点（由图像采样节拍调用） */
  recordPoint() {
    const m = this._measure();
    if (!(m.count >= MIN_REC) || !Number.isFinite(m.spacing)) return;
    const q = this.params;
    const last = this._recLast;
    if (last.d !== q.d || last.a !== q.a || last.mark !== q.mark) {
      this._ptsL.length = 0;
      this._ptsLam.length = 0;
    }
    if (last.L == null || Math.abs(q.L - last.L) > 0.02) {
      this._ptsL.push({ L: q.L, dy: m.spacing });
      if (this._ptsL.length > 240) this._ptsL.shift();
      last.L = q.L;
    }
    if (last.lam == null || Math.abs(q.lambda - last.lam) > 0.5) {
      this._ptsLam.push({ lam: q.lambda, dy: m.spacing });
      if (this._ptsLam.length > 240) this._ptsLam.shift();
      last.lam = q.lambda;
    }
    last.d = q.d;
    last.a = q.a;
    last.mark = q.mark;
  }

  /** 自动扫描某个参数（'L' 或 'lambda'），在每个取值处等待光子累积后自动记录 */
  startSweep(key) {
    const values = key === 'L' ? [0.6, 0.9, 1.2, 1.5, 1.8, 2.1, 2.4, 2.7, 3.0] : [400, 430, 460, 490, 520, 550, 580, 610, 640, 670, 700];
    this._sweep = { key, values, i: 0, t: 0, need: 500, max: 3.5 };
    this._sweepBusy = true;
    this.setParam(key, values[0]);
    this._sweepBusy = false;
    this.ctx.ui?.toast?.(key === 'L' ? '开始自动测量：屏距从 0.6 m 扫到 3.0 m' : '开始自动测量：波长从 400 nm 扫到 700 nm', 'info', 3000);
  }

  _advanceSweep(h) {
    const sw = this._sweep;
    sw.t += h;
    const n = this.state[I_COUNT];
    if (n < sw.need && sw.t < sw.max) return;
    sw.i++;
    if (sw.i >= sw.values.length) {
      this._sweep = null;
      this.ctx.ui?.toast?.('自动测量完成：实测点已记入图像', 'good', 3200);
      return;
    }
    sw.t = 0;
    this._sweepBusy = true;
    this.setParam(sw.key, sw.values[sw.i]);
    this._sweepBusy = false;
  }

  // ------------------------------------------------------------------ 画面同步
  _lastYScene() {
    return (this.state[I_LASTY] / SCREEN_HALF) * (SCREEN_H / 2);
  }

  _deltaText() {
    const s = this.state;
    if (!(s[I_COUNT] > 0)) return '—';
    const dl = (P.pathDifference(s[I_LASTY], this._p) / this._p.lambda).toFixed(2);
    return `${dl} λ`;
  }

  /** 按缝间距 d 与缝宽 a 摆放缝片的几何 */
  _updateSlits(mark) {
    const q = this.params;
    const dVis = q.d * 1e-3 * K_SLIT;
    const aVis = Math.min(q.a * 1e-3 * K_SLIT, 0.7 * dVis);
    const half = PLATE_H / 2;
    const y1 = dVis / 2 + aVis / 2; // 上缝上沿
    const y2 = dVis / 2 - aVis / 2; // 上缝下沿
    const y3 = -y2; // 下缝上沿
    const y4 = -y1; // 下缝下沿
    const bar = (m, top, bot) => {
      const hgt = Math.max(1e-5, top - bot);
      m.scale.set(PLATE_T, hgt, PLATE_W);
      m.position.set(0, Y0 + (top + bot) / 2, 0);
    };
    bar(this.slitBars[0], half, y1);
    bar(this.slitBars[1], y2, y3);
    bar(this.slitBars[2], y4, -half);
    const endW = (PLATE_W - SLIT_LEN) / 2;
    const ends = [
      [y1, y2, 1],
      [y1, y2, -1],
      [y3, y4, 1],
      [y3, y4, -1],
    ];
    for (let i = 0; i < 4; i++) {
      const [top, bot, sgn] = ends[i];
      const m = this.slitEnds[i];
      m.scale.set(PLATE_T, Math.max(1e-5, top - bot), endW);
      m.position.set(0, Y0 + (top + bot) / 2, sgn * (SLIT_LEN / 2 + endW / 2));
    }
    for (let i = 0; i < 2; i++) {
      const sgn = i === 0 ? 1 : -1;
      const m = this.slitGlows[i];
      m.scale.set(1, aVis, SLIT_LEN);
      m.position.set(-0.0015, Y0 + (sgn * dVis) / 2, 0);
    }
    // 偏振片：推入上缝后方
    this.polGroup.position.set(0.016, Y0 + dVis / 2, (1 - mark) * 0.1);
    this.polGroup.visible = mark > 0.02;
  }

  sync(alpha, realDt = 1 / 60) {
    const s = this.state;
    const p = this.prev;
    const q = this.params;
    if (!s || s.length < N_STATE) return;
    this._ensureTheory();
    const pp = this._p;
    const mark = this.s(I_MARK, alpha);

    // —— 探测屏与双缝片的位置 ——
    const xScr = X_SLIT + L_BASE + L_K * q.L;
    this.screenGroup.position.x = xScr;
    this._updateSlits(mark);

    // —— 颜色 ——
    const c = P.wavelengthToRGB(pp.lambda, _rgb);
    _c.setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace);
    this.beamMat.color.copy(_c).multiplyScalar(1.25);
    this.apMat.color.copy(_c).multiplyScalar(1.7);
    this.slitGlowMat.color.copy(_c).multiplyScalar(1.2);
    this.fanMat.color.copy(_c);
    this.pathMat.color.copy(_c).multiplyScalar(1.2);
    this.photonMat.color.copy(_c).multiplyScalar(1.6);
    this.screenU.uColor.value.copy(_c);

    // —— 探测屏着色器 ——
    const u = this.screenU;
    u.uKEnv.value = (Math.PI * pp.a) / (pp.lambda * pp.L);
    u.uKFringe.value = (2 * Math.PI * pp.d) / (pp.lambda * pp.L);
    u.uMark.value = mark;
    const cam = this.ctx.camera;
    if (cam) {
      _v.set(xScr, Y0 + LAB.benchY, 0).project(cam);
      const y0 = _v.y;
      _v.set(xScr, Y0 + LAB.benchY + SCREEN_H / 2, 0).project(cam);
      const px = Math.abs(_v.y - y0) * 0.5 * (this.ctx.pipeline?.cssH ?? 900);
      u.uPx.value = SCREEN_HALF / Math.max(1, px);
    }

    // —— 光束、扇面 ——
    placeAlongX(this.beamIn, _a.set(X_AP, Y0, 0), _b.set(X_SLIT - 0.001, Y0, 0));
    this.beamIn.scale.set(X_SLIT - 0.001 - X_AP, 0.0022, 0.0022);
    const dVis = q.d * 1e-3 * K_SLIT;
    const fp = this.fan.geometry.attributes.position;
    fp.setXYZ(0, X_SLIT, Y0 + dVis / 2, 0);
    fp.setXYZ(1, X_SLIT, Y0 - dVis / 2, 0);
    fp.setXYZ(2, xScr, Y0 + SCREEN_H / 2, 0);
    fp.setXYZ(3, xScr, Y0 - SCREEN_H / 2, 0);
    fp.needsUpdate = true;

    // —— 光子 ——
    const yScr = (y) => (y / SCREEN_HALF) * (SCREEN_H / 2);
    let k = 0;
    for (let i = 0; i < MAXPH; i++) {
      const o = PH + i * STRIDE;
      if (s[o + 4] < 0.5) continue;
      const uu = Math.min(1, Math.max(0, p[o] + (s[o] - p[o]) * alpha));
      const yT = s[o + 1];
      const sg = s[o + 2];
      const zf = s[o + 3];
      const ySlit = (sg * dVis) / 2;
      const zSlit = (zf - 0.5) * SLIT_LEN;
      const zScr = (zf - 0.5) * SCREEN_W * 0.94;
      let x;
      let y;
      let z;
      if (uu < U_SLIT) {
        const t = uu / U_SLIT;
        x = X_AP + (X_SLIT - X_AP) * t;
        y = Y0 + ySlit * t;
        z = zSlit * t;
      } else {
        const t = (uu - U_SLIT) / (1 - U_SLIT);
        x = X_SLIT + (xScr - 0.001 - X_SLIT) * t;
        y = Y0 + ySlit + (yScr(yT) - ySlit) * t;
        z = zSlit + (zScr - zSlit) * t;
      }
      _m4.makeTranslation(x, y, z);
      this.photons.setMatrixAt(k, _m4);
      k++;
    }
    this.photons.count = k;
    this.photons.instanceMatrix.needsUpdate = true;

    // —— 屏上落点画布（限频上传）——
    this._scrAcc += realDt;
    const land = this._landed;
    if (land.length) {
      const g = this.dotsG;
      g.globalCompositeOperation = 'lighter';
      g.fillStyle = 'rgba(255,255,255,0.6)';
      for (let i = 0; i < land.length; i += 2) {
        const py = (1 - (land[i] + SCREEN_HALF) / (2 * SCREEN_HALF)) * SCR_CH;
        g.fillRect(land[i + 1] * SCR_CW - 1.5, py - 2, 3, 4);
      }
      land.length = 0;
      this._dotsTexDirty = true;
    }
    if (this._dotsRedraw && this._scrAcc > 0.1) this._redrawDotsFromHistogram();
    if (this._dotsTexDirty && this._scrAcc > 0.05) {
      this._dotsTexDirty = false;
      this.dotsTex.needsUpdate = true;
    }

    // —— 最近一个光子的落点标记与两条光程线 ——
    const has = s[I_COUNT] > 0;
    this.lastMark.visible = has;
    if (has) {
      const ys = yScr(s[I_LASTY]);
      const zs = (s[I_LASTZ] - 0.5) * SCREEN_W * 0.94;
      this.lastMark.position.set(-0.002, Y0 + ys, 0);
      const tr = this.show.trails;
      this.pathA.visible = tr;
      this.pathB.visible = tr;
      if (tr) {
        placeAlongX(this.pathA, _a.set(X_SLIT, Y0 + dVis / 2, 0), _b.set(xScr - 0.002, Y0 + ys, zs));
        this.pathA.scale.set(_b.distanceTo(_a), 0.0011, 0.0011);
        placeAlongX(this.pathB, _a.set(X_SLIT, Y0 - dVis / 2, 0), _b.set(xScr - 0.002, Y0 + ys, zs));
        this.pathB.scale.set(_b.distanceTo(_a), 0.0011, 0.0011);
      }
    } else {
      this.pathA.visible = false;
      this.pathB.visible = false;
    }

    // —— 方向箭头 ——
    const av = this.show.vectors;
    this.arIn.set(_a.set(X_AP + 0.05, Y0 + 0.018, 0), _b.set(0.07, 0, 0));
    this.arOut.set(_a.set(X_SLIT + 0.05, Y0 + 0.018, 0), _b.set(0.07, 0, 0));
    if (!av) for (const a of this._arrows) a.group.visible = false;

    // —— 仪器显示屏（限频重绘）——
    if (this._scrAcc > 0.1) {
      this._scrAcc = 0;
      paint(this.scrS, `${q.lambda}|${q.rate}`, (g, w, h) => {
        g.fillStyle = '#02060a';
        g.fillRect(0, 0, w, h);
        g.strokeStyle = 'rgba(111,230,255,0.3)';
        g.lineWidth = 2;
        g.strokeRect(3, 3, w - 6, h - 6);
        g.textBaseline = 'middle';
        g.textAlign = 'left';
        g.fillStyle = 'rgba(190,225,245,0.7)';
        g.font = '600 15px Bahnschrift, "Microsoft YaHei UI", sans-serif';
        g.fillText('单光子源', 10, h * 0.5);
        g.fillStyle = '#ffb454';
        g.font = '600 22px Bahnschrift, Consolas, monospace';
        g.fillText(`${q.lambda} nm`, 96, h * 0.36);
        g.fillStyle = '#7dffb0';
        g.font = '600 15px Bahnschrift, Consolas, monospace';
        g.fillText(`${q.rate} 个/s`, 96, h * 0.74);
      });
      const m = this._measure();
      paint(this.scrR, `${s[I_COUNT]}|${Number.isFinite(m.spacing) ? m.spacing.toFixed(5) : 'x'}`, (g, w, h) => {
        g.fillStyle = '#02060a';
        g.fillRect(0, 0, w, h);
        g.strokeStyle = 'rgba(111,230,255,0.28)';
        g.lineWidth = 2;
        g.strokeRect(3, 3, w - 6, h - 6);
        g.textBaseline = 'middle';
        g.textAlign = 'left';
        g.fillStyle = 'rgba(190,225,245,0.72)';
        g.font = '600 15px Bahnschrift, "Microsoft YaHei UI", sans-serif';
        g.fillText('光子计数', 10, 19);
        g.fillStyle = '#7dffb0';
        g.font = '600 28px Bahnschrift, Consolas, monospace';
        g.fillText(`${s[I_COUNT].toFixed(0)}`, 10, h * 0.56);
        g.fillStyle = 'rgba(190,225,245,0.6)';
        g.font = '600 13px Bahnschrift, "Microsoft YaHei UI", sans-serif';
        g.fillText('个', 110, h * 0.62);
        g.fillStyle = '#6fe6ff';
        g.font = '600 15px Bahnschrift, Consolas, monospace';
        g.fillText(`Δy = ${Number.isFinite(m.spacing) ? fmtMm(m.spacing) : '—'} mm`, 10, h - 14);
      });
    }

    // —— 标签可见性 ——
    const lab = this.show.labels;
    for (const l of this._labels) l.setVisible(lab);
    this.labPol.setVisible(lab && mark > 0.5);
    this.labDelta.setVisible(lab && has);
  }

  onShowChange(key, v) {
    if (key === 'vectors') for (const a of this._arrows) a.setVisible(v);
    else if (key === 'labels') for (const l of this._labels) l.setVisible(v);
    // 'trails'（两条光程线）在 sync 中按 this.show.trails 处理
  }

  // ------------------------------------------------------------------ 图像
  _drawProfile(g, w, h, plot) {
    const s = this.state;
    const pp = this._p;
    const half = SCREEN_HALF;
    const xr = [-half * 1e3, half * 1e3];
    const yr = [0, 4.3];
    const A = plot._axes(g, w, h, xr, yr, { xTicks: niceTicks(xr[0], xr[1], 5), yTicks: [0, 1, 2, 3, 4] });
    const X = (v) => A.x0 + (A.pw * (v - xr[0])) / (xr[1] - xr[0]);
    const Y = (v) => A.y0 + A.ph * (1 - (v - yr[0]) / (yr[1] - yr[0]));
    g.save();
    g.beginPath();
    g.rect(A.x0, A.y0, A.pw, A.ph);
    g.clip();
    // 直方图（光子计数，换算成与理论曲线相同的单位）
    const n = s[I_COUNT];
    if (n > 0) {
      const bw = (2 * half) / BINS;
      const k = this._th.total / (n * bw);
      g.fillStyle = 'rgba(111,230,255,0.3)';
      for (let b = 0; b < BINS; b++) {
        const c = s[HIST + b];
        if (!(c > 0)) continue;
        const x0 = X((-half + b * bw) * 1e3);
        const x1 = X((-half + (b + 1) * bw) * 1e3);
        const y = Y(Math.min(yr[1], c * k));
        g.fillRect(x0, y, Math.max(1, x1 - x0), A.y0 + A.ph - y);
      }
    }
    // 理论曲线
    g.strokeStyle = PALETTE.amber;
    g.lineWidth = 1.6;
    g.lineJoin = 'round';
    g.shadowColor = PALETTE.amber;
    g.shadowBlur = 5;
    g.beginPath();
    const N = 480;
    for (let i = 0; i <= N; i++) {
      const y = -half + (2 * half * i) / N;
      const v = P.intensity(y, pp);
      if (i === 0) g.moveTo(X(y * 1e3), Y(Math.min(yr[1], v)));
      else g.lineTo(X(y * 1e3), Y(Math.min(yr[1], v)));
    }
    g.stroke();
    g.shadowBlur = 0;
    g.restore();
    // 标记
    g.save();
    g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
    g.textBaseline = 'top';
    g.textAlign = 'center';
    const mark = (v, label, color) => {
      if (!(v > xr[0] && v < xr[1])) return;
      const x = X(v);
      g.strokeStyle = color;
      g.setLineDash([3, 3]);
      g.beginPath();
      g.moveTo(x, A.y0 + 2);
      g.lineTo(x, A.y0 + A.ph);
      g.stroke();
      g.setLineDash([]);
      g.fillStyle = color;
      g.fillText(label, x, A.y0 + 2);
    };
    const y1 = this._th.firstDark * 1e3;
    mark(y1, 'y₁', PALETTE.green);
    mark(-y1, '', PALETTE.green);
    const m = this._measure();
    if (Number.isFinite(m.firstDark)) mark(m.firstDark * 1e3, '实测', PALETTE.magenta);
    // 最近一个光子的落点
    if (s[I_COUNT] > 0) {
      const x = X(s[I_LASTY] * 1e3);
      g.fillStyle = '#fff';
      g.shadowColor = PALETTE.white;
      g.shadowBlur = 8;
      g.beginPath();
      g.arc(x, A.y0 + A.ph - 5, 2.6, 0, Math.PI * 2);
      g.fill();
    }
    g.restore();
  }

  /** 条纹间距 vs 屏距 L / 波长 λ：理论直线 + 实测点 */
  _drawSpacing(g, w, h, plot, key) {
    const q = this.params;
    const pp = this._p;
    const isL = key === 'L';
    const xr = isL ? [0.4, 3.1] : [390, 710];
    // 斜率：Δy(mm) = λ·L/d·1e3 → 对 L 为 λ/d·1e3（mm/m），对 λ(nm) 为 L/d·1e-6（mm/nm）
    const slope = isL ? (pp.lambda / pp.d) * 1e3 : (pp.L / pp.d) * 1e-6;
    const top = Math.max(0.4, slope * xr[1] * 1.12);
    const yr = [0, top];
    const A = plot._axes(g, w, h, xr, yr, { xTicks: niceTicks(xr[0], xr[1], 5), yTicks: niceTicks(0, top, 4) });
    const X = (v) => A.x0 + (A.pw * (v - xr[0])) / (xr[1] - xr[0]);
    const Y = (v) => A.y0 + A.ph * (1 - (v - yr[0]) / (yr[1] - yr[0]));
    g.save();
    g.beginPath();
    g.rect(A.x0, A.y0, A.pw, A.ph);
    g.clip();
    // 理论直线（过原点）
    g.strokeStyle = PALETTE.white;
    g.lineWidth = 1.5;
    g.globalAlpha = 0.8;
    g.beginPath();
    g.moveTo(X(xr[0]), Y(slope * xr[0]));
    g.lineTo(X(xr[1]), Y(Math.min(top, slope * xr[1])));
    g.stroke();
    g.globalAlpha = 1;
    // 实测点
    const pts = isL ? this._ptsL : this._ptsLam;
    g.fillStyle = PALETTE.cyan;
    g.shadowColor = PALETTE.cyan;
    g.shadowBlur = 6;
    for (const pt of pts) {
      const xv = isL ? pt.L : pt.lam;
      if (xv < xr[0] || xv > xr[1]) continue;
      g.beginPath();
      g.arc(X(xv), Y(Math.min(top, pt.dy * 1e3)), 2.4, 0, Math.PI * 2);
      g.fill();
    }
    g.shadowBlur = 0;
    // 当前工作点
    const m = this._measure();
    const cur = isL ? q.L : q.lambda;
    if (cur >= xr[0] && cur <= xr[1]) {
      g.strokeStyle = 'rgba(242,251,255,0.3)';
      g.beginPath();
      g.moveTo(X(cur), A.y0);
      g.lineTo(X(cur), A.y0 + A.ph);
      g.stroke();
      const yv = Number.isFinite(m.spacing) ? m.spacing * 1e3 : slope * cur;
      g.fillStyle = PALETTE.green;
      g.shadowColor = PALETTE.green;
      g.shadowBlur = 9;
      g.beginPath();
      g.arc(X(cur), Y(Math.min(top, yv)), 3.2, 0, Math.PI * 2);
      g.fill();
      g.shadowBlur = 0;
    }
    g.restore();
  }

  // ------------------------------------------------------------------ 读数
  readouts() {
    const q = this.params;
    const s = this.state;
    this._ensureTheory();
    const th = this._th;
    const m = this._measure();
    const spDev = Number.isFinite(m.spacing) ? Math.abs(m.spacing / th.spacing - 1) : NaN;
    const y1Dev = Number.isFinite(m.firstDark) ? Math.abs(m.firstDark / th.firstDark - 1) : NaN;
    const dense = th.spacing < 4 * ((2 * SCREEN_HALF) / BINS);
    return [
      { label: '波长 λ', value: q.lambda.toFixed(0), unit: 'nm', tone: 'a' },
      { label: '缝间距 d', value: q.d.toFixed(2), unit: 'mm' },
      { label: '缝宽 a', value: q.a.toFixed(3), unit: 'mm' },
      { label: '屏距 L', value: q.L.toFixed(2), unit: 'm' },
      { label: '理论条纹间距 Δy', value: fmtMm(th.spacing), unit: 'mm', tone: 'a' },
      { label: '实测条纹间距 Δy', value: Number.isFinite(m.spacing) ? fmtMm(m.spacing) : '—', unit: 'mm', tone: Number.isFinite(spDev) && spDev < 0.03 ? 'good' : 'warn' },
      { label: '条纹间距偏差', value: Number.isFinite(spDev) ? (spDev * 100).toFixed(2) : '—', unit: '%' },
      { label: '理论可见度 V', value: th.visibility.toFixed(3), tone: th.visibility > 0.99 ? 'good' : 'warn' },
      { label: '实测可见度 V', value: Number.isFinite(m.visibility) ? m.visibility.toFixed(3) : '—', tone: Number.isFinite(m.visibility) && m.visibility < 0.2 ? 'b' : '' },
      { label: '累积光子数 N', value: s[I_COUNT].toFixed(0), unit: '个', tone: 'b' },
      { label: '当前光子落点 y', value: s[I_COUNT] > 0 ? fmtMm(s[I_LASTY]) : '—', unit: 'mm' },
      { label: '单缝第一暗纹 y₁（理论）', value: fmtMm(th.firstDark), unit: 'mm' },
      { label: '单缝第一暗纹 y₁（实测）', value: Number.isFinite(m.firstDark) ? fmtMm(m.firstDark) : '—', unit: 'mm', tone: Number.isFinite(y1Dev) && y1Dev < 0.08 ? 'good' : '' },
      { label: '直方图与理论的最大偏差', value: m.count > 0 ? (m.dev * 100).toFixed(1) : '—', unit: '%', tone: m.dev < 0.1 ? 'good' : 'warn' },
      { label: '屏上亮纹数（理论）', value: Math.max(0, Math.floor((2 * SCREEN_HALF) / th.spacing + 1e-9)).toFixed(0), unit: '条' },
      { label: '飞行中的光子', value: s[I_ALIVE].toFixed(0), unit: '个' },
      { label: '屏上可分辨条纹', value: dense ? '过密' : '可分辨', tone: dense ? 'warn' : 'good' },
    ];
  }

  series() {
    const q = this.params;
    const s = this.state;
    this._ensureTheory();
    const th = this._th;
    const m = this._measure();
    return {
      lambda_nm: q.lambda,
      d_mm: q.d,
      a_mm: q.a,
      L_m: q.L,
      rate: q.rate,
      mark: q.mark ? 1 : 0,
      dy_theory_mm: th.spacing * 1e3,
      dy_meas_mm: Number.isFinite(m.spacing) ? m.spacing * 1e3 : NaN,
      V_theory: th.visibility,
      V_meas: m.visibility,
      photons: s[I_COUNT],
      last_y_mm: s[I_LASTY] * 1e3,
      y1_theory_mm: th.firstDark * 1e3,
      y1_meas_mm: Number.isFinite(m.firstDark) ? m.firstDark * 1e3 : NaN,
      deviation: m.dev,
    };
  }
}

export function create(ctx) {
  return new DoubleSlitExperiment(ctx);
}
