// ============================================================================
// 实验 · 牛顿环
// 传统教具难以呈现：等厚干涉条纹如何由薄膜厚度逐点决定、环半径与级次的定量关系，
// 以及"读数显微镜 + 螺旋测微鼓轮"如何把几毫米的干涉环测到微米量级
//   · 物理内核：src/experiments/newtonrings/physics.js
//   · 画面：钠光灯 → 聚光透镜 → 读数显微镜（45° 照明窗）→ 平凸透镜 + 平板玻璃（带调压螺钉）
//           + 螺旋测微鼓轮与导轨刻度 + CCD 显示屏（着色器实时绘制同心干涉环）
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
  id: 'newtonrings',
  name: '牛顿环',
  en: "NEWTON'S RINGS",
  tagline: '等厚干涉、薄膜厚度与环半径的定量测量',
};

// —— 器材尺寸（米，root 局部坐标：y = 0 为实验台面）——
const BASE_T = 0.02; // 黑色阳极氧化底板厚度
const Y_AXIS = 0.3; // 照明光轴（显微镜 45° 照明窗）离台面高度
const LENS_Y = 0.128; // 平板玻璃上表面（薄膜下表面）
const LENS_R = 0.048; // 平凸透镜半径
const K_X = 12; // 显微镜像距的示意放大倍数：1 mm 测量位移 ↔ 12 mm 场景位移
const X_MAX = 3; // 显微镜行程 ±3 mm
const VIEW_HALF = 3e-3; // 目镜 / CCD 视野半宽（米，对应薄膜上的真实尺寸）
const FILM_R = VIEW_HALF * K_X; // 薄膜上可视干涉区的场景半径
const LAMP_X = -0.44; // 钠光灯中心
const AP_X = LAMP_X + 0.1255; // 出光口
const COND_X = -0.2; // 聚光透镜
const RAIL_Z = -0.085; // 导轨
const DISP_X = 0.5; // CCD 显示屏
const DISP_Z = 0.02;
const TUBE_R = 0.021; // 显微镜镜筒半径
const TAU_X = 0.1; // 显微镜滑台跟随设定值的时间常数 (s)
const TAU_T0 = 0.16; // 调压螺钉 → 中心厚度的时间常数 (s)
const TAU_AL = 0.14; // 劈尖调节的时间常数 (s)
const TAU_LAMP = 0.6; // 钠光灯预热时间常数 (s)
const SCAN_V = 1.2; // 自动扫描速度 (mm/s)
const NP_SCAN = 200; // 扫描记录点数
const NP_MEAS = 32; // 测量记录点数
const MEAS_STRIDE = 7; // 测量记录：x、I、m、xTh、n、λ、R

// —— 状态量索引（Float64Array）——
const X_ACT = 0; // 显微镜实际位置 (m)
const T0_ACT = 1; // 中心残留厚度实际值 (m)
const AL_ACT = 2; // 劈尖角实际值 (rad)
const LAMP = 3; // 钠光灯强度（0~1，预热）
const SCAN = 4; // 自动扫描方向：0 停止，+1 / −1
const N_PT = 5; // 扫描记录点数
const PT_HEAD = 6; // 扫描记录写指针
const N_MEAS = 7; // 测量记录点数
const MEAS_HEAD = 8; // 测量记录写指针
const LAST_X = 9; // 上一次记录扫描点的位置 (m)
const X0 = 10; // 扫描起点 (m)
const PT = 11; // 扫描记录：x、I
const MEAS = PT + NP_SCAN * 2; // 测量记录
const N_STATE = MEAS + NP_MEAS * MEAS_STRIDE;

const _w = new THREE.Vector3();
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();

/** 两次记录的曲率半径是否相同（平板时 R = Infinity） */
function sameR(a, b) {
  return Number.isFinite(a) && Number.isFinite(b) ? Math.abs(a - b) < 1e-9 : a === b;
}

/** 自发光小屏：按 key 变化动态重绘 */
function makeScreen(w, h, width, height) {
  const tex = drawnTexture(
    (g, cw, ch) => {
      g.fillStyle = '#02060a';
      g.fillRect(0, 0, cw, ch);
    },
    { w, h }
  );
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(1.3, 1.3, 1.3) }));
  return { mesh, tex, g: tex.image.getContext('2d'), w, h, key: '' };
}

function paint(scr, key, fn) {
  if (scr.key === key) return;
  scr.key = key;
  fn(scr.g, scr.w, scr.h);
  scr.tex.needsUpdate = true;
}

function drawScreen(g, w, h, title, big, small, color) {
  g.fillStyle = '#02060a';
  g.fillRect(0, 0, w, h);
  g.strokeStyle = 'rgba(111,230,255,0.3)';
  g.lineWidth = 2;
  g.strokeRect(3, 3, w - 6, h - 6);
  g.textBaseline = 'middle';
  g.textAlign = 'left';
  g.fillStyle = 'rgba(190,225,245,0.72)';
  g.font = '600 17px Bahnschrift, "Microsoft YaHei UI", sans-serif';
  g.fillText(title, 10, 19);
  g.fillStyle = color || '#7dffb0';
  g.font = '600 32px Bahnschrift, Consolas, monospace';
  g.fillText(big, 10, h * 0.56);
  g.fillStyle = 'rgba(190,225,245,0.5)';
  g.font = '600 14px Bahnschrift, Consolas, sans-serif';
  g.fillText(small, 10, h - 13);
}

/** 导轨刻度尺：±7.5 mm（测量坐标），每 0.5 mm 一格，每 5 mm 标数 */
function drawScale(g, w, h) {
  g.fillStyle = '#0c1014';
  g.fillRect(0, 0, w, h);
  g.strokeStyle = '#cfe6f2';
  g.fillStyle = '#cfe6f2';
  g.textAlign = 'center';
  g.textBaseline = 'top';
  g.font = '600 22px Bahnschrift, Consolas, sans-serif';
  const N = 30;
  for (let k = 0; k <= N; k++) {
    const mm = -7.5 + (15 * k) / N;
    const x = (k / N) * w;
    const major = k % 10 === 0;
    g.lineWidth = major ? 3 : 1.5;
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x, major ? h * 0.5 : h * 0.32);
    g.stroke();
    if (major) g.fillText(String(Math.round(mm)), x, h * 0.55);
  }
}

/** 螺旋测微鼓轮刻度筒：50 格 */
function drawDrum(g, w, h) {
  g.fillStyle = '#b9bfc6';
  g.fillRect(0, 0, w, h);
  g.strokeStyle = '#14171b';
  g.fillStyle = '#14171b';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = '600 18px Bahnschrift, Consolas, sans-serif';
  for (let k = 0; k <= 50; k++) {
    const x = (k / 50) * w;
    const long = k % 5 === 0;
    g.lineWidth = long ? 2.5 : 1.5;
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x, long ? h * 0.42 : h * 0.26);
    g.stroke();
    if (k % 10 === 0) g.fillText(String(k / 10), x, h * 0.68);
  }
}

/** 钠光灯铭牌 */
function drawPlate(g, w, h) {
  g.fillStyle = '#0b1117';
  g.fillRect(0, 0, w, h);
  g.strokeStyle = 'rgba(255,180,84,0.55)';
  g.lineWidth = 3;
  g.strokeRect(5, 5, w - 10, h - 10);
  g.fillStyle = '#ffb454';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = '600 40px Bahnschrift, "Microsoft YaHei UI", sans-serif';
  g.fillText('钠光灯 Na', w / 2, h * 0.36);
  g.fillStyle = 'rgba(207,230,242,0.75)';
  g.font = '600 28px Bahnschrift, Consolas, sans-serif';
  g.fillText('D 线 589.3 nm', w / 2, h * 0.72);
}

// —— 目镜 / CCD 视野着色器：实时绘制同心干涉环（带解析抗锯齿）——
const ScreenShader = {
  uniforms: {
    uPhase0: { value: 0 }, // 中心相位 4πnt₀/λ（已对 2π 取模）
    uK: { value: 0 }, // 2πnκ/λ（rad/m²）
    uWedge: { value: 0 }, // 4πnα/λ（rad/m）
    uV: { value: 1 }, // 可见度
    uSign: { value: -1 }, // −1 反射光 / +1 透射光
    uGain: { value: 1 }, // 显示增益（克制，避免过曝）
    uHalf: { value: VIEW_HALF }, // 视野半宽 (m)
    uPx: { value: 3e-5 }, // 一个像素对应的薄膜尺寸 (m)
    uX: { value: 0 }, // 显微镜十字丝位置 (m)
    uCross: { value: 1 }, // 十字丝与测量标记
    uBar: { value: 1 }, // 1 mm 标尺
    uColor: { value: new THREE.Color(1, 0.75, 0.2) },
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
    uniform float uSign;
    uniform float uGain;
    uniform float uHalf;
    uniform float uPx;
    uniform float uX;
    uniform float uCross;
    uniform float uBar;
    uniform vec3 uColor;
    varying vec2 vUv;
    void main() {
      vec2 p = (vUv - 0.5) * 2.0 * uHalf;   // 薄膜上的坐标 (m)
      float r = length(p);
      float ph = uPhase0 + uK * dot(p, p) + uWedge * p.x;
      // 相位梯度 → 像素内的相位变化量，用于解析抗锯齿（条纹过密时自动退化为平均亮度）
      vec2 g = vec2(2.0 * uK * p.x + uWedge, 2.0 * uK * p.y);
      float d = length(g) * uPx;
      float att = d > 1e-3 ? max(0.0, sin(0.5 * d) / (0.5 * d)) : 1.0;
      float I = uGain * (1.0 + uSign * uV * att * cos(ph)) / (1.0 + uV);
      float env = exp(-dot(p, p) / (2.0 * 0.68 * 0.68 * uHalf * uHalf)); // 光斑包络
      float mask = smoothstep(uHalf * 0.99, uHalf * 0.95, r);
      vec3 col = vec3(0.006, 0.009, 0.012) + uColor * (I * env * mask);
      // 十字丝与测量点
      float lw = uPx * 1.6;
      float cx = smoothstep(lw, 0.0, abs(p.x - uX)) * mask;
      float cy = smoothstep(lw, 0.0, abs(p.y)) * mask;
      float ring = smoothstep(uPx * 2.0, 0.0, abs(length(p - vec2(uX, 0.0)) - uHalf * 0.07)) * mask;
      col += vec3(0.3, 0.85, 1.0) * (0.3 * max(cx, cy) + 0.55 * ring) * uCross;
      // 1 mm 标尺
      float bar = step(-0.8 * uHalf, p.x) * step(p.x, -0.8 * uHalf + 1.0e-3) * smoothstep(uPx * 2.0, 0.0, abs(p.y + 0.88 * uHalf));
      col += vec3(0.7, 0.82, 0.9) * 0.4 * bar * uCross * uBar;
      gl_FragColor = vec4(col, 1.0);
    }`,
};

export class NewtonRingsExperiment extends Experiment {
  constructor(ctx) {
    super(ctx);
    Object.assign(this, meta);
    this.physicsDt = 1 / 240; // 固定步长：机械弛豫与扫描都稳定
    this.historyInterval = 1 / 30;
    this.sampleInterval = 1 / 60;
    this.camera = { position: [0.3, 1.75, 1.85], target: [0, 1.1, 0] };
    this.activePreset = 'standard';
    this.p = { t0: 0, kappa: 1, alpha: 0, n: 1, lambda: P.LAMBDA_NA, V: 1, I0: 1, R: 1, x: 0, lamp: 1, I1: 0, I2: 0 };
    this._labels = [];
    this._arrows = [];
    this._sh = {};
    this._rgb = [1, 0.75, 0.2];
    this._colKey = '';
    this._scrAcc = 0;
    this._xDirty = false;
    this._wasPaused = false;
    this._dragPlane = new THREE.Plane();
    this._fitBuf = new Float64Array(NP_MEAS * 2);
    this.tips = [
      '拖拽读数显微镜（或拖动"显微镜位置 x"）：十字丝在同心环上移动，把十字丝对准某一级暗环即可读出它的半径。',
      '拖拽透镜架上的调压螺钉（或调"中心厚度 t₀"）：薄膜整体变厚，各级暗环向中心收缩，中心暗斑逐渐变亮。',
      '把薄膜折射率从空气换成水：同一级暗环的半径缩小为 1/√1.33 ≈ 86.7%，环变得又密又细。',
      '把"上表面"换成平板玻璃并调大劈尖角 α：同心环变成等间距的平行直条纹，间距 λ/(2nα)。',
      '点击"自动扫描"：显微镜从 −3 mm 匀速扫到 +3 mm，右侧"强度–位置"图上出现一条条暗纹的谷。',
      '把观察方式切到"透射光"：明暗正好互补——反射光里的暗环在透射光里是亮环。',
      '点击"记录测量点"记下两三个暗环，用右侧"r_m – √m"直线的斜率 √(λR/n) 就能反推透镜的曲率半径。',
    ];
  }

  // ------------------------------------------------------------------ 参数
  defineParams() {
    return [
      { key: 'lambda', label: '入射波长 λ', unit: 'nm', min: 400, max: 700, step: 1, value: 589, group: '光源 · LIGHT', hint: '默认 589 nm（钠黄光）', onChange: () => this._onOptics() },
      { key: 'R', label: '透镜曲率半径 R', unit: 'm', min: 0.5, max: 3, step: 0.01, value: 1, group: '牛顿环 · RINGS', hint: 'r_m = √(mλR/n)：R 越大环越疏', onChange: () => this._onOptics() },
      { key: 'n', label: '薄膜折射率 n', type: 'select', value: 1, options: P.MEDIA.map((m) => ({ value: m.n, label: m.label })), group: '牛顿环 · RINGS', hint: '环半径 ∝ 1/√n', onChange: () => this._onOptics() },
      { key: 'plate', label: '上表面', type: 'select', value: 0, options: [{ value: 0, label: '平凸透镜（同心环）' }, { value: 1, label: '平板玻璃（劈尖直条纹）' }], group: '牛顿环 · RINGS', hint: '平板时膜厚只随 αx 变化', onChange: () => this._onOptics() },
      { key: 't0', label: '中心厚度 t₀', unit: 'μm', min: 0, max: 2, step: 0.001, value: 0, group: '牛顿环 · RINGS', hint: '调压螺钉：环整体向中心移动', onChange: () => this._onOptics() },
      { key: 'alpha', label: '劈尖角 α', unit: 'μrad', min: 0, max: 1000, step: 1, value: 0, group: '牛顿环 · RINGS', hint: '条纹间距 Δx = λ/(2nα)', onChange: () => this._onOptics() },
      { key: 'x', label: '显微镜位置 x', unit: 'mm', min: -X_MAX, max: X_MAX, step: 0.01, value: 0, group: '读数显微镜 · SCOPE', hint: '也可直接拖拽显微镜' },
      { key: 'mode', label: '观察方式', type: 'select', value: 0, options: [{ value: 0, label: '反射光（暗环）' }, { value: 1, label: '透射光（亮环）' }], group: '读数显微镜 · SCOPE', hint: '反射与透射互补' },
      { key: 'rate', label: '时间流速', unit: '×', min: 0.1, max: 4, step: 0.1, value: 1, group: '显示 · VIEW', hint: '机械调节与扫描的速度' },
    ];
  }

  _set(o) {
    for (const [k, v] of Object.entries(o)) this.params[k] = v;
  }

  /** 光学参数改变后，之前扫描得到的强度曲线不再对应新图案 */
  _onOptics() {
    const s = this.state;
    if (s && s.length) {
      s[N_PT] = 0;
      s[PT_HEAD] = 0;
    }
  }

  definePresets() {
    const base = { lambda: 589, R: 1, n: 1, plate: 0, t0: 0, alpha: 0, x: 0, mode: 0, rate: 1 };
    return [
      { id: 'standard', name: '标准牛顿环', desc: '钠黄光 589 nm、透镜曲率半径 R = 1 m、空气膜、紧密接触（t₀ = 0）：中心为暗斑，向外是越来越密的同心暗环。', apply: (e) => e._set({ ...base }) },
      { id: 'gap', name: '中心残留厚度', desc: 't₀ = 0.4 μm（2nt₀ ≈ 1.36λ）：薄膜整体变厚，各级暗环向中心收缩，中心暗斑变成亮斑——接触不良时就会这样。', apply: (e) => e._set({ ...base, t0: 0.4 }) },
      { id: 'water', name: '水膜', desc: '在薄膜里注入水（n = 1.33）：同一级暗环半径缩小为 1/√1.33 ≈ 86.7%，环变得更密。', apply: (e) => e._set({ ...base, n: 1.33 }) },
      { id: 'wedge', name: '劈尖直条纹', desc: '把上表面换成平板玻璃、劈尖角 α = 300 μrad：膜厚只随位置线性变化，得到等间距的平行直条纹，间距 λ/(2nα) ≈ 0.98 mm。', apply: (e) => e._set({ ...base, plate: 1, alpha: 300 }) },
      { id: 'green', name: '换波长对比', desc: '换成 532 nm 绿光：r_m ∝ √λ，同级暗环半径缩小到 95%，环略微变密。', apply: (e) => e._set({ ...base, lambda: 532 }) },
      { id: 'transmit', name: '透射光', desc: '观察透射光：明暗与反射光正好互补，反射光里的暗环在透射光里是亮环，中心是亮斑。', apply: (e) => e._set({ ...base, mode: 1 }) },
      { id: 'oil', name: '油膜 + 微小倾角', desc: '油膜（n = 1.47）并给一个 120 μrad 的微小倾角：同心环整体偏向一侧，环心移出视野中心。', apply: (e) => e._set({ ...base, n: 1.47, alpha: 120 }) },
    ];
  }

  defineActions() {
    return [
      { id: 'record', label: '记录测量点', primary: true, hint: '记下当前显微镜位置、强度与干涉级次（用于验证 r_m 与反推 R、λ）', run: (e) => e.recordPoint() },
      { id: 'scan', label: '自动扫描', hint: '显微镜从 −3 mm 匀速扫到 +3 mm 并记录强度–位置曲线', run: (e) => e.startScan() },
      { id: 'center', label: '显微镜回中', hint: '把显微镜移回环中心 x = 0', run: (e) => e.centerScope() },
      { id: 'clear', label: '清除测量数据', run: (e) => e.clearData() },
    ];
  }

  // ------------------------------------------------------------------ 教学数据
  defineTasks() {
    return [
      {
        id: 'radius',
        title: '测量暗环半径并验证 r_m = √(mλR/n)',
        prompt: '把显微镜十字丝移到某一级暗环上（级次 m ≥ 3，该处强度接近 0），点击"记录测量点"：实测半径与理论值 r_m = √(mλR/n) 的偏差须小于 3%。',
        hint: '拖拽显微镜或用"显微镜位置 x"滑块慢慢移动；右侧"该处强度 I/I₀"接近 0 且"干涉级次 m"接近整数时就是暗环。',
        explain: '反射光在薄膜下表面反射时有半波损失，暗环条件为 2nt = mλ。代入 t = r²/(2R) 得 r_m = √(mλR/n)：环半径与 √m 成正比，级次越高环越密。读数显微镜的螺旋测微鼓轮每转一圈移动 0.5 mm，因此可以把环半径测到微米量级。',
        check: (e) => {
          if (!(e._fillP(1).kappa > 0)) return { done: false, progress: 0, note: '请把"上表面"换回平凸透镜：劈尖直条纹没有"环半径"' };
          const pts = e.measPoints();
          let best = null;
          for (const p of pts) {
            if (!(p.m >= 3) || !(Math.abs(p.xTh) > 1e-5) || !(p.I < 0.12)) continue;
            const dev = Math.abs(Math.abs(p.x) - Math.abs(p.xTh)) / Math.abs(p.xTh);
            if (!best || dev < best.dev) best = { p, dev };
          }
          return {
            done: !!best && best.dev < 0.03,
            progress: best ? 0.1 + 0.9 * Math.max(0, Math.min(1, 1 - best.dev / 0.03)) : Math.min(0.3, pts.length / 3),
            note: best
              ? `m = ${best.p.m}：实测 ${(Math.abs(best.p.x) * 1e3).toFixed(3)} mm，理论 ${(Math.abs(best.p.xTh) * 1e3).toFixed(3)} mm，偏差 ${(best.dev * 100).toFixed(2)}%`
              : `已记录 ${pts.length} 个点（需要 m ≥ 3 的暗环）`,
          };
        },
      },
      {
        id: 'curvature',
        title: '由相邻暗环求透镜曲率半径',
        prompt: '在同一种薄膜下记录两个级次相差 2 以上的暗环，用 R = n(r₂² − r₁²)/[(m₂ − m₁)λ] 求曲率半径，与设定值的偏差须小于 5%。',
        hint: '例如记录 m = 4 与 m = 10 两个暗环；两次记录之间不要改波长与折射率。',
        explain: '由 r_m² = mλR/n 可得 r₂² − r₁² = (m₂ − m₁)λR/n，于是 R = n(r₂² − r₁²)/[(m₂ − m₁)λ]。用两个环作差可以消去中心残留厚度 t₀ 的影响——这正是实验中"用相邻环求 R"的做法。',
        check: (e) => {
          const pts = e.measPoints().filter((p) => p.I < 0.15 && Math.abs(p.x) > 1e-5 && Number.isFinite(p.R));
          let best = null;
          for (let i = 0; i < pts.length; i++) {
            for (let j = i + 1; j < pts.length; j++) {
              const a = pts[i];
              const b = pts[j];
              if (Math.abs(a.lambda - b.lambda) > 1e-12 || Math.abs(a.n - b.n) > 1e-6) continue;
              if (Math.abs(b.m - a.m) < 2) continue;
              const R = P.curvatureFromRings(Math.abs(a.x), a.m, Math.abs(b.x), b.m, a.lambda, a.n);
              if (!(R > 0) || !Number.isFinite(R)) continue;
              const dev = Math.abs(R / a.R - 1);
              if (!best || dev < best.dev) best = { R, dev, a, b };
            }
          }
          return {
            done: !!best && best.dev < 0.05,
            progress: best ? 0.1 + 0.9 * Math.max(0, Math.min(1, 1 - best.dev / 0.05)) : Math.min(0.3, pts.length / 2),
            note: best ? `m = ${best.a.m} 与 ${best.b.m}：R测 = ${best.R.toFixed(3)} m，设定 ${best.a.R.toFixed(2)} m，偏差 ${(best.dev * 100).toFixed(2)}%` : `可用的暗环记录 ${pts.length} 个（需要两个级次相差 ≥ 2 的暗环）`,
          };
        },
      },
      {
        id: 'index',
        title: '验证 r_m ∝ 1/√n',
        prompt: '在空气膜与水膜（或油膜）下各记录同一级次 m 的暗环，验证 r(水)/r(空气) = √(n空气/n水)，偏差须小于 5%。',
        hint: '先在空气膜下把十字丝对准 m = 6 的暗环并记录；再把薄膜折射率换成水，重新找到 m = 6 的暗环（半径变小了）并记录。',
        explain: '暗环条件 2nt = mλ 中，薄膜折射率 n 与厚度 t 以乘积出现：n 增大相当于膜变"厚"，因此同级暗环半径按 1/√n 缩小。这也是用牛顿环测量液体折射率的原理。',
        check: (e) => {
          if (!(e._fillP(1).kappa > 0)) return { done: false, progress: 0, note: '请把"上表面"换回平凸透镜：劈尖直条纹的条纹位置 ∝ 1/n，不满足 r_m ∝ 1/√n' };
          const pts = e.measPoints().filter((p) => p.I < 0.15 && Math.abs(p.x) > 1e-5 && Math.abs(p.xTh) > 1e-5 && Math.abs(Math.abs(p.x) / Math.abs(p.xTh) - 1) < 0.05);
          let best = null;
          for (let i = 0; i < pts.length; i++) {
            for (let j = i + 1; j < pts.length; j++) {
              const a = pts[i];
              const b = pts[j];
              if (Math.abs(a.n - b.n) < 1e-6 || Math.abs(a.lambda - b.lambda) > 1e-12) continue;
              if (Math.abs(a.m - b.m) > 0.5 || a.m < 1) continue;
              const k = (Math.abs(b.x) / Math.abs(a.x)) * Math.sqrt(b.n / a.n);
              const dev = Math.abs(k - 1);
              if (!best || dev < best.dev) best = { k, dev, a, b };
            }
          }
          return {
            done: !!best && best.dev < 0.05,
            progress: best ? 0.1 + 0.9 * Math.max(0, Math.min(1, 1 - best.dev / 0.05)) : Math.min(0.3, pts.length / 2),
            note: best
              ? `m = ${best.a.m}：n = ${best.a.n.toFixed(2)} 时 r = ${(Math.abs(best.a.x) * 1e3).toFixed(3)} mm，n = ${best.b.n.toFixed(2)} 时 r = ${(Math.abs(best.b.x) * 1e3).toFixed(3)} mm，比值 ×√(n₂/n₁) = ${best.k.toFixed(4)}`
              : `需要两种不同折射率下同一级次的暗环记录（当前可用 ${pts.length} 个）`,
          };
        },
      },
      {
        id: 'wavelength',
        title: '数环求波长',
        prompt: '记录两个级次相差 3 以上的暗环，用 λ = n(r₂² − r₁²)/[(m₂ − m₁)R] 反推波长，与设定值的偏差须小于 3%。',
        hint: '两个暗环之间的级次差就是"数出来的环数"；R 用当前透镜的曲率半径。',
        explain: '在牛顿环实验中数出两个暗环之间的环数 Δm，并测出它们的半径 r₁、r₂，就得到 λ = n(r₂² − r₁²)/(Δm·R)。用白光时不同波长的环半径不同，因此环会呈现彩色——这正是牛顿环被用来测量波长的原因。',
        check: (e) => {
          const pts = e.measPoints().filter((p) => p.I < 0.15 && Math.abs(p.x) > 1e-5 && Number.isFinite(p.R));
          let best = null;
          for (let i = 0; i < pts.length; i++) {
            for (let j = i + 1; j < pts.length; j++) {
              const a = pts[i];
              const b = pts[j];
              if (Math.abs(a.n - b.n) > 1e-6 || Math.abs(a.R - b.R) > 1e-9) continue;
              if (Math.abs(b.m - a.m) < 3) continue;
              const lam = P.wavelengthFromRings(Math.abs(a.x), a.m, Math.abs(b.x), b.m, a.R, a.n);
              if (!(lam > 0) || !Number.isFinite(lam)) continue;
              const dev = Math.abs(lam / a.lambda - 1);
              if (!best || dev < best.dev) best = { lam, dev, a, b };
            }
          }
          return {
            done: !!best && best.dev < 0.03,
            progress: best ? 0.1 + 0.9 * Math.max(0, Math.min(1, 1 - best.dev / 0.03)) : Math.min(0.3, pts.length / 2),
            note: best ? `数出 ${Math.abs(best.b.m - best.a.m)} 个环：λ测 = ${(best.lam * 1e9).toFixed(1)} nm，设定 ${(best.a.lambda * 1e9).toFixed(0)} nm，偏差 ${(best.dev * 100).toFixed(2)}%` : `可用的暗环记录 ${pts.length} 个（需要两个级次相差 ≥ 3 的暗环）`,
          };
        },
      },
      {
        id: 'center',
        title: '让中心成为亮斑',
        prompt: '调节调压螺钉改变中心厚度 t₀，使反射光下环中心（r = 0）成为亮斑：2nt₀ = (m + ½)λ，偏差小于 0.03 个条纹。',
        hint: '把"中心厚度 t₀"从 0 慢慢调大：中心先变亮；t₀ = λ/(4n) ≈ 0.147 μm 时中心最亮。',
        explain: '中心处膜厚为 t₀，反射光强 I ∝ sin²(2πnt₀/λ)。t₀ = 0 时中心为暗斑（半波损失使两束光反相）；t₀ = λ/(4n) 时中心变为亮斑。接触压力不足、透镜与平板之间有灰尘时就会出现这种"中心不暗"的现象。',
        check: (e) => {
          const p = e._fillP(1);
          const m0 = (2 * p.n * p.t0) / p.lambda;
          const dev = Math.abs(m0 - 0.5 - Math.round(m0 - 0.5));
          return {
            done: p.t0 > 0 && dev < 0.03,
            progress: p.t0 > 0 ? Math.max(0.05, Math.min(1, 1 - dev / 0.25)) : 0,
            note: `t₀ = ${(p.t0 * 1e6).toFixed(3)} μm，2nt₀/λ = ${m0.toFixed(3)}，距最近亮斑 ${dev.toFixed(3)} 条`,
          };
        },
      },
      {
        id: 'wedge',
        title: '测量劈尖条纹间距',
        prompt: '把"上表面"换成平板玻璃、劈尖角 α 调到 50 μrad 以上，记录相邻两条暗纹，验证间距等于 λ/(2nα)，偏差须小于 5%。',
        hint: '劈尖直条纹下暗纹位置随 x 线性变化；记录两个相邻的暗纹（级次相差 1）后点击本任务查看结果。',
        explain: '劈尖薄膜的厚度 t(x) = t₀ + αx 只与位置有关，是典型的等厚干涉：2n(t₀ + αx) = mλ 给出等间距的平行直条纹，间距 Δx = λ/(2nα) 与 t₀ 无关。α 只需几百微弧度，间距就落到毫米量级。',
        check: (e) => {
          const p = e._fillP(1);
          if (p.kappa > 0 || !(p.alpha > 50e-6)) {
            return { done: false, progress: 0, note: '请把"上表面"换成平板玻璃，并把劈尖角 α 调到 50 μrad 以上' };
          }
          const sp = P.fringeSpacing(p.alpha, p.lambda, p.n);
          const pts = e.measPoints().filter((q) => q.I < 0.15 && Math.abs(q.n - p.n) < 1e-6 && Math.abs(q.lambda - p.lambda) < 1e-12 && sameR(q.R, p.R));
          let best = null;
          for (let i = 0; i < pts.length; i++) {
            for (let j = i + 1; j < pts.length; j++) {
              const a = pts[i];
              const b = pts[j];
              const dm = Math.abs(b.m - a.m);
              if (dm !== 1) continue;
              const d = Math.abs(b.x - a.x);
              const dev = Math.abs(d / sp - 1);
              if (!best || dev < best.dev) best = { d, dev, a, b };
            }
          }
          return {
            done: !!best && best.dev < 0.05,
            progress: best ? 0.1 + 0.9 * Math.max(0, Math.min(1, 1 - best.dev / 0.05)) : Math.min(0.3, pts.length / 2),
            note: best ? `相邻暗纹间距 ${(best.d * 1e3).toFixed(3)} mm，理论 λ/(2nα) = ${(sp * 1e3).toFixed(3)} mm，偏差 ${(best.dev * 100).toFixed(2)}%` : `理论间距 ${(sp * 1e3).toFixed(3)} mm；需要两条相邻暗纹的记录（当前 ${pts.length} 个）`,
          };
        },
      },
    ];
  }

  defineKnowledge() {
    return [
      {
        title: '等厚干涉与光程差',
        html: `平凸透镜压在平板玻璃上，两者之间形成一层厚度随位置变化的薄膜：离接触点越远，膜越厚。
        <div class="formula">t(r) = t₀ + r²/(2R)</div>
        反射光中，第一束在透镜下表面反射，第二束穿过薄膜后在平板玻璃上表面反射。<b>下表面反射时有半波损失</b>，因此两束光的光程差为
        <div class="formula">Δ = 2·n·t + λ/2</div>
        相同厚度处光程差相同，于是出现<b>等厚干涉条纹</b>——薄膜厚度相同的点构成同心圆，条纹就是同心圆环。`,
      },
      {
        title: '暗环与亮环条件',
        html: `反射光强为
        <div class="formula">I<sub>r</sub> = I₀·sin²(2πnt/λ)，　I<sub>t</sub> = I₀·cos²(2πnt/λ)</div>
        因此暗环与亮环分别满足
        <div class="formula">暗环：2nt = mλ　　亮环：2nt = (m + ½)λ　（m = 0, 1, 2, …）</div>
        中心处 t = 0，属于 m = 0 的暗环——反射光下牛顿环中心是<b>暗斑</b>，这是半波损失存在的直接证据。透射光与反射光互补，中心为亮斑。`,
      },
      {
        title: '暗环半径与环间距',
        html: `把 t = r²/(2R) 代入暗环条件：
        <div class="formula">r<sub>m</sub> = √(mλR/n)　（t₀ = 0）</div>
        可见 r<sub>m</sub> ∝ √m：<b>r<sub>m</sub> – √m 是一条过原点的直线，斜率为 √(λR/n)</b>。相邻暗环间距
        <div class="formula">Δr = r<sub>m+1</sub> − r<sub>m</sub> ≈ λR/(2nr<sub>m</sub>)</div>
        随级次增大而变小，所以越靠外的环越密。若薄膜折射率由 n₁ 变为 n₂，同级暗环半径按 √(n₁/n₂) 变化——这正是用牛顿环测液体折射率的方法。`,
      },
      {
        title: '中心残留厚度 t₀',
        html: `若透镜与平板没有完全接触（存在灰尘、压力不足），中心残留厚度 t₀ > 0，暗环条件给出
        <div class="formula">r<sub>m</sub> = √[(mλ − 2nt₀)·R/n]</div>
        各级暗环整体<b>向中心收缩</b>，中心不再是暗斑。实验中用两个暗环作差
        <div class="formula">R = n(r₂² − r₁²)/[(m₂ − m₁)λ]</div>
        即可消去 t₀ 的影响，这是测量透镜曲率半径的标准做法。`,
      },
      {
        title: '劈尖与等厚直条纹',
        html: `把上表面换成平板玻璃并让两者形成微小夹角 α，膜厚只随位置线性变化：
        <div class="formula">t(x) = t₀ + α·x　→　Δx = λ/(2nα)</div>
        此时条纹变成<b>等间距的平行直条纹</b>。α 只需几百微弧度（0.02°），间距就只有毫米量级——所以劈尖干涉对微小角度和微小位移极其敏感，可用来测量细丝直径、滚珠直径与表面平整度。`,
      },
      {
        title: '可见度与读数显微镜',
        html: `两束反射光的强度越接近，条纹明暗反差越大，用<b>可见度</b>描述：
        <div class="formula">V = 2√(I₁·I₂)/(I₁ + I₂) = (I<sub>max</sub> − I<sub>min</sub>)/(I<sub>max</sub> + I<sub>min</sub>)</div>
        薄膜上下两个界面的反射率相同（只是相位差 π），因此 V 接近 1；若薄膜有吸收或散射，V 下降、暗环不再全黑。<br>读数显微镜的螺旋测微鼓轮螺距 0.5 mm，鼓轮一周刻 50 格，每格 0.01 mm——把十字丝先后对准同一暗环的左右两侧读出两个位置，其差值就是该暗环的直径。`,
      },
    ];
  }

  defineExtensions() {
    return [
      { q: '为什么反射光下牛顿环中心是暗斑？', a: '中心处膜厚 t = 0，两束光的光程差只来自半波损失（λ/2），相位相反而完全相消。若中心是亮斑，说明透镜与平板之间有残留厚度 t₀ —— 可以在本实验里调"中心厚度 t₀"亲自验证。' },
      { q: '为什么越靠外的环越密？', a: '膜厚 t = r²/(2R) 随 r 的增长越来越快（∝ r²），而每增加 λ/2 的厚度才多出一条环，所以环间距 Δr ≈ λR/(2nr) 随半径增大而缩小。把曲率半径 R 调大，环会整体变疏。' },
      { q: '注入液体后环为什么会收缩？', a: '暗环条件是 2nt = mλ，n 增大相当于膜"变厚"，达到同一级次所需的半径变小：r_m ∝ 1/√n。水（n = 1.33）使环半径缩小到 86.7%，油（n = 1.47）缩小到 82.5%。' },
      { q: '劈尖条纹的间距为什么与 t₀ 无关？', a: '条纹间距取决于膜厚随位置的变化率：t(x) = t₀ + αx 中 t₀ 只是一个常数偏移，只会让整组条纹平移，不改变相邻暗纹之间的距离 λ/(2nα)。' },
      { q: '牛顿环能用来测什么？', a: '测透镜的曲率半径（由 r_m – √m 直线的斜率）、测单色光的波长（数环）、测液体或气体的折射率（由环半径的收缩比）、检验表面平整度（条纹的畸变），还可以用来测量薄膜厚度与细丝直径。' },
      { q: '为什么用钠光灯而不用白光？', a: '白光是连续光谱，不同波长的环半径不同（r_m ∝ √λ），各级彩色环会互相错开并重叠，只有零级是白色的，条纹很快模糊。钠光灯的 D 线（589.3 nm）几乎是单色光，条纹清晰且可数。' },
    ];
  }

  defineGraphs() {
    this.plotProfile = new CustomPlot({
      title: '径向强度分布 I(r)（虚线：各级暗环）',
      xLabel: 'r (mm)',
      yLabel: 'I / I₀',
      height: 176,
      legend: [
        { label: 'I(r)', color: PALETTE.cyan },
        { label: '暗环位置', color: PALETTE.amber },
        { label: '显微镜位置', color: PALETTE.green },
      ],
      // 用普通函数：this 指向绘图对象，才能调用其 _axes 画坐标轴
      draw: function (g, w, h, e) {
        e._drawProfile(g, w, h, this);
      },
    });
    this.plotRings = new CustomPlot({
      title: '环半径 r_m – √m（斜率 = √(λR/n)）',
      xLabel: '√m',
      yLabel: 'r (mm)',
      height: 176,
      legend: [
        { label: '理论直线', color: PALETTE.white },
        { label: '实测暗环', color: PALETTE.amber },
        { label: '线性拟合', color: PALETTE.green },
      ],
      draw: function (g, w, h, e) {
        e._drawRings(g, w, h, this);
      },
    });
    this.plotScan = new CustomPlot({
      title: '显微镜扫描：强度 – 位置（曲线：理论 · 圆点：实测）',
      xLabel: 'x (mm)',
      yLabel: 'I / I₀',
      height: 176,
      legend: [
        { label: '理论 I(x)', color: PALETTE.cyan },
        { label: '扫描实测点', color: PALETTE.amber },
        { label: '当前十字丝', color: PALETTE.green },
      ],
      draw: function (g, w, h, e) {
        e._drawScan(g, w, h, this);
      },
    });
    this.plotComp = new CustomPlot({
      title: '反射 / 透射互补曲线（随膜厚 t）',
      xLabel: 't (nm)',
      yLabel: 'I / I₀',
      height: 168,
      legend: [
        { label: '反射 I_r', color: PALETTE.cyan },
        { label: '透射 I_t', color: PALETTE.magenta },
        { label: '当前膜厚', color: PALETTE.green },
      ],
      draw: function (g, w, h, e) {
        e._drawComp(g, w, h, this);
      },
    });
    const plotT = new LinePlot({
      title: '显微镜处的光强随时间',
      window: 14,
      yLabel: 'I / I₀',
      xLabel: 't (s)',
      height: 150,
      yMin: 0,
      yMax: 1.05,
      series: [{ label: '实测 I', color: PALETTE.teal, get: (e) => e.measuredIntensity() }],
    });
    return [this.plotProfile, this.plotRings, this.plotScan, this.plotComp, plotT];
  }

  // ------------------------------------------------------------------ 场景
  _mesh(geo, material, cast = true, receive = true, parent = this.root) {
    const m = new THREE.Mesh(geo, material);
    m.castShadow = cast;
    m.receiveShadow = receive;
    parent.add(m);
    return m;
  }

  build() {
    const { mat } = this.ctx;
    this.allocState(N_STATE);

    // —— 黑色阳极氧化底板（深色高粗糙度，避免大面积反光）——
    const base = this._mesh(new THREE.BoxGeometry(1.3, BASE_T, 0.62), mat.blackAnodized);
    base.position.set(0, BASE_T / 2, 0);
    const boltGeo = new THREE.CylinderGeometry(0.008, 0.008, 0.006, 6);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const b = this._mesh(boltGeo, mat.chrome);
        b.position.set(sx * 0.61, BASE_T + 0.003, sz * 0.27);
      }
    }

    // —— 非共享材质（随参数变化）——
    this.glassMat = mat.glass.clone();
    this.glassMat.userData.shared = false;
    this.glassMat.opacity = 0.06;
    this.glassMat.envMapIntensity = 0.5;
    this.glassMat.side = THREE.FrontSide;
    this.lampMat = new THREE.MeshBasicMaterial({ color: 0xffc040 });
    this.lampMat.userData.shared = false;
    this.beamMat = new THREE.MeshBasicMaterial({ color: 0xffc040, transparent: true, opacity: 0.14, blending: THREE.AdditiveBlending, depthWrite: false });
    this.beamMat.userData.shared = false;
    this.screenU = THREE.UniformsUtils.clone(ScreenShader.uniforms);
    this.filmU = THREE.UniformsUtils.clone(ScreenShader.uniforms);
    this.filmU.uBar.value = 0;
    this.filmU.uGain.value = 0.55;
    this.screenMat = new THREE.ShaderMaterial({ uniforms: this.screenU, vertexShader: ScreenShader.vertexShader, fragmentShader: ScreenShader.fragmentShader });
    this.filmMat = new THREE.ShaderMaterial({
      uniforms: this.filmU,
      vertexShader: ScreenShader.vertexShader,
      fragmentShader: ScreenShader.fragmentShader,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this._buildLamp();
    this._buildRings();
    this._buildScope();
    this._buildDisplay();
    this._buildReadout();
    this._buildBeams();
    this._buildLabels();
    this._buildDrag();
  }

  /** 钠光灯：灯箱 + 散热片 + 出光口 + 铭牌 + 立柱与电源线 */
  _buildLamp() {
    const { mat } = this.ctx;
    const g = new THREE.Group();
    g.position.set(LAMP_X, Y_AXIS, 0);
    this.root.add(g);
    this._mesh(new THREE.BoxGeometry(0.15, 0.11, 0.13), mat.darkMetal, true, true, g);
    const finGeo = new THREE.BoxGeometry(0.005, 0.02, 0.12);
    for (let i = 0; i < 8; i++) {
      const f = this._mesh(finGeo, mat.aluminum, true, true, g);
      f.position.set(-0.056 + i * 0.016, 0.064, 0);
    }
    const barrel = this._mesh(new THREE.CylinderGeometry(0.026, 0.031, 0.05, 36).rotateZ(-Math.PI / 2), mat.blackAnodized, true, true, g);
    barrel.position.set(0.1, 0, 0);
    const ring = this._mesh(new THREE.TorusGeometry(0.026, 0.0032, 12, 48).rotateY(Math.PI / 2), mat.brass, true, true, g);
    ring.position.set(0.125, 0, 0);
    const ap = this._mesh(new THREE.CircleGeometry(0.02, 40).rotateY(Math.PI / 2), this.lampMat, false, false, g);
    ap.position.set(0.1255, 0, 0);
    const plateTex = drawnTexture(drawPlate, { w: 256, h: 128 });
    const plateMat = mat.std({ map: plateTex, roughness: 0.55, metalness: 0.2, emissive: 0xffffff, emissiveMap: plateTex, emissiveIntensity: 0.25 });
    plateMat.userData.shared = false;
    const plate = this._mesh(new THREE.PlaneGeometry(0.11, 0.055), plateMat, false, false, g);
    plate.position.set(-0.005, -0.005, 0.0655);
    const led = this._mesh(new THREE.SphereGeometry(0.004, 12, 8), mat.glowGreen, false, false, g);
    led.position.set(0.055, 0.04, 0.066);
    const postH = Y_AXIS - 0.055 - BASE_T;
    const post = this._mesh(new THREE.CylinderGeometry(0.014, 0.014, postH, 24), mat.steel);
    post.position.set(LAMP_X, BASE_T + postH / 2, 0);
    const flange = this._mesh(new THREE.CylinderGeometry(0.042, 0.046, 0.008, 40), mat.darkMetal);
    flange.position.set(LAMP_X, BASE_T + 0.004, 0);
    // 电源线
    this.root.add(tubeCable([[LAMP_X - 0.075, Y_AXIS, 0], [LAMP_X - 0.11, Y_AXIS - 0.04, 0.02], [-0.6, 0.05, 0.06], [-0.62, 0.03, 0.16], [-0.6, 0.03, 0.26]], 0.0036, mat.rubber, { segments: 60, radial: 8 }));

    // —— 聚光透镜 ——
    const holder = this._mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.014, 36).rotateZ(Math.PI / 2), mat.darkMetal);
    holder.position.set(COND_X, Y_AXIS, 0);
    const lens = this._mesh(new THREE.SphereGeometry(0.026, 28, 18).scale(0.3, 1, 1), this.glassMat, false, false);
    lens.position.set(COND_X, Y_AXIS, 0);
    const cpH = Y_AXIS - 0.03 - BASE_T;
    const cp = this._mesh(new THREE.CylinderGeometry(0.01, 0.01, cpH, 20), mat.steel);
    cp.position.set(COND_X, BASE_T + cpH / 2, 0);
    const cf = this._mesh(new THREE.CylinderGeometry(0.03, 0.034, 0.012, 28), mat.darkMetal);
    cf.position.set(COND_X, BASE_T + 0.006, 0);
  }

  /** 牛顿环仪：平板玻璃 + 平凸透镜 + 薄膜干涉区 + 压环与调压螺钉 */
  _buildRings() {
    const { mat } = this.ctx;
    const post = this._mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.078, 28), mat.steel);
    post.position.set(0, BASE_T + 0.039, 0);
    const collar = this._mesh(new THREE.CylinderGeometry(0.034, 0.038, 0.014, 32), mat.darkMetal);
    collar.position.set(0, BASE_T + 0.007, 0);
    const stage = this._mesh(new THREE.BoxGeometry(0.17, 0.022, 0.17), mat.darkMetal);
    stage.position.set(0, 0.109, 0);
    // 平板玻璃
    const plate = this._mesh(new THREE.BoxGeometry(0.13, 0.008, 0.13), this.glassMat, false, false);
    plate.position.set(0, LENS_Y - 0.004, 0);
    plate.renderOrder = 2;
    // 平凸透镜（凸面朝下与平板玻璃接触，薄膜夹在两者之间；用回转体生成）
    const pts = [];
    const N = 18;
    const sag = 0.009; // 球冠矢高
    const edge = 0.003; // 边缘厚度
    for (let i = 0; i <= N; i++) {
      const r = (LENS_R * i) / N;
      pts.push(new THREE.Vector2(r, sag * (r / LENS_R) ** 2));
    }
    pts.push(new THREE.Vector2(LENS_R, sag + edge), new THREE.Vector2(0, sag + edge));
    const lensGeo = new THREE.LatheGeometry(pts, 56);
    const lens = this._mesh(lensGeo, this.glassMat, false, false);
    lens.position.set(0, LENS_Y, 0);
    lens.renderOrder = 3;
    // 薄膜干涉区：与显示屏使用同一着色器（真实比例）
    const film = this._mesh(new THREE.CircleGeometry(FILM_R, 64).rotateX(-Math.PI / 2), this.filmMat, false, false);
    film.position.set(0, LENS_Y + 0.0006, 0);
    film.renderOrder = 1;
    // 压环
    const ringPts = [new THREE.Vector2(0.052, 0), new THREE.Vector2(0.066, 0), new THREE.Vector2(0.066, 0.016), new THREE.Vector2(0.052, 0.016), new THREE.Vector2(0.052, 0)];
    const ring = this._mesh(new THREE.LatheGeometry(ringPts, 56), mat.darkMetal);
    ring.position.set(0, LENS_Y - 0.002, 0);
    // 三个调压螺钉（前方一个可拖拽）
    this.screwHead = new THREE.Group();
    this.screwHead.position.set(0, LENS_Y + 0.036, 0.059);
    this.root.add(this.screwHead);
    const screwGeo = new THREE.CylinderGeometry(0.0045, 0.0045, 0.03, 16);
    const headGeo = new THREE.CylinderGeometry(0.0095, 0.0095, 0.008, 20);
    for (let k = 0; k < 3; k++) {
      const a = Math.PI / 2 + (k * 2 * Math.PI) / 3;
      const sx = 0.059 * Math.cos(a);
      const sz = 0.059 * Math.sin(a);
      const s = this._mesh(screwGeo, mat.steel);
      s.position.set(sx, LENS_Y + 0.02, sz);
      if (k === 0) {
        this._mesh(headGeo, mat.brass, true, true, this.screwHead);
        this._mesh(new THREE.BoxGeometry(0.002, 0.009, 0.018), mat.plasticRed, false, false, this.screwHead).position.set(0, 0.0005, 0);
      } else {
        const h = this._mesh(headGeo, mat.brass);
        h.position.set(sx, LENS_Y + 0.036, sz);
      }
    }
    // 劈尖调节螺钉（可拖拽）
    this.wedgeScrew = new THREE.Group();
    this.wedgeScrew.position.set(0.098, 0.109, 0.045);
    this.root.add(this.wedgeScrew);
    this._mesh(new THREE.CylinderGeometry(0.005, 0.005, 0.03, 16).rotateZ(Math.PI / 2), mat.steel, true, true, this.wedgeScrew).position.x = -0.004;
    this._mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.012, 24).rotateZ(Math.PI / 2), mat.brass, true, true, this.wedgeScrew).position.x = 0.015;
    this._mesh(new THREE.BoxGeometry(0.013, 0.002, 0.018), mat.plasticRed, false, false, this.wedgeScrew).position.set(0.015, 0.011, 0);
  }

  /** 读数显微镜（可沿 x 移动）+ 导轨 + 刻度尺 + 螺旋测微鼓轮 */
  _buildScope() {
    const { mat } = this.ctx;
    // —— 导轨（静止）——
    const rail = this._mesh(new THREE.BoxGeometry(0.36, 0.014, 0.028), mat.darkMetal);
    rail.position.set(0, Y_AXIS - 0.024, RAIL_Z);
    const scaleTex = drawnTexture(drawScale, { w: 1024, h: 64 });
    const scaleMat = mat.std({ map: scaleTex, metalness: 0.5, roughness: 0.55 });
    scaleMat.userData.shared = false;
    const scale = this._mesh(new THREE.PlaneGeometry(0.18, 0.012), scaleMat, false, false);
    scale.position.set(0, Y_AXIS - 0.024, RAIL_Z + 0.0145);
    const postH = Y_AXIS - 0.031 - BASE_T;
    for (const sx of [-1, 1]) {
      const p = this._mesh(new THREE.CylinderGeometry(0.011, 0.011, postH, 20), mat.steel);
      p.position.set(sx * 0.165, BASE_T + postH / 2, RAIL_Z);
      const f = this._mesh(new THREE.CylinderGeometry(0.026, 0.03, 0.012, 24), mat.darkMetal);
      f.position.set(sx * 0.165, BASE_T + 0.006, RAIL_Z);
    }
    // 螺旋测微鼓轮
    this.drum = new THREE.Group();
    this.drum.position.set(0.2, Y_AXIS - 0.024, RAIL_Z);
    this.root.add(this.drum);
    const drumTex = drawnTexture(drawDrum, { w: 512, h: 64, wrap: true });
    const drumMat = mat.std({ map: drumTex, metalness: 0.85, roughness: 0.42 });
    drumMat.userData.shared = false;
    this._mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.05, 32, 1, true).rotateZ(Math.PI / 2), drumMat, true, true, this.drum);
    this._mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.02, 32).rotateZ(Math.PI / 2), mat.steel, true, true, this.drum).position.x = 0.035;
    this._mesh(new THREE.BoxGeometry(0.02, 0.002, 0.002), mat.plasticRed, false, false, this.drum).position.set(0.035, 0.018, 0);
    const bracket = this._mesh(new THREE.BoxGeometry(0.016, 0.05, 0.04), mat.darkMetal);
    bracket.position.set(0.172, Y_AXIS - 0.036, RAIL_Z);

    // —— 显微镜（随 x 移动）——
    const g = (this.scope = new THREE.Group());
    this.root.add(g);
    this._mesh(new THREE.BoxGeometry(0.05, 0.036, 0.046), mat.darkMetal, true, true, g).position.set(0, Y_AXIS, RAIL_Z);
    this._mesh(new THREE.BoxGeometry(0.026, 0.024, 0.058), mat.darkMetal, true, true, g).position.set(0, Y_AXIS, -0.042);
    this._mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.032, 32), mat.darkMetal, true, true, g).position.set(0, Y_AXIS, 0);
    this._mesh(new THREE.CylinderGeometry(TUBE_R, TUBE_R, 0.23, 36), mat.blackAnodized, true, true, g).position.set(0, 0.315, 0);
    this._mesh(new THREE.CylinderGeometry(0.02, 0.014, 0.04, 28), mat.steel, true, true, g).position.set(0, 0.18, 0);
    this._mesh(new THREE.CylinderGeometry(0.009, 0.011, 0.016, 24), mat.steel, true, true, g).position.set(0, 0.156, 0);
    // 45° 照明窗
    this._mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.03, 24).rotateZ(Math.PI / 2), mat.blackAnodized, true, true, g).position.set(-0.03, Y_AXIS, 0);
    this._mesh(new THREE.CircleGeometry(0.011, 24).rotateY(-Math.PI / 2), this.glassMat, false, false, g).position.set(-0.0452, Y_AXIS, 0);
    // CCD 相机
    this._mesh(new THREE.BoxGeometry(0.05, 0.05, 0.055), mat.plasticBlack, true, true, g).position.set(0, 0.455, 0);
    this._mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.012, 24), mat.steel, true, true, g).position.set(0, 0.486, 0);
    this._mesh(new THREE.SphereGeometry(0.004, 12, 8), mat.glowGreen, false, false, g).position.set(0.018, 0.47, 0.028);
    // 指针（指向导轨刻度）
    this._mesh(new THREE.BoxGeometry(0.003, 0.012, 0.003), mat.glowAmber, false, false, g).position.set(0, Y_AXIS - 0.024, RAIL_Z + 0.017);
    // 物镜下方的照明光束（随显微镜移动）
    const beamGeo = new THREE.CylinderGeometry(0.008, 0.008, 1, 16, 1, true).translate(0, 0.5, 0);
    this.beamDown = this._mesh(beamGeo, this.beamMat, false, false, g);
    this.beamDown.position.set(0, LENS_Y + 0.0125, 0);
    this.beamDown.scale.set(1, 0.148 - (LENS_Y + 0.0125), 1);
    // CCD 线缆（随显微镜移动）
    g.add(tubeCable([[0, 0.47, -0.03], [0.012, 0.43, -0.06], [0.012, 0.36, -0.09], [0, Y_AXIS + 0.02, -0.1]], 0.003, mat.rubber, { segments: 40, radial: 8 }));
  }

  /** CCD 显示屏（着色器实时绘制干涉环） */
  _buildDisplay() {
    const { mat } = this.ctx;
    const g = new THREE.Group();
    g.position.set(DISP_X, 0, DISP_Z);
    g.rotation.y = -0.3;
    this.root.add(g);
    this._mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.12, 20), mat.steel, true, true, g).position.set(0, BASE_T + 0.06, -0.02);
    this._mesh(new THREE.CylinderGeometry(0.042, 0.046, 0.012, 32), mat.darkMetal, true, true, g).position.set(0, BASE_T + 0.006, -0.02);
    this._mesh(new THREE.BoxGeometry(0.36, 0.28, 0.022), mat.plasticBlack, true, true, g).position.set(0, 0.27, 0);
    this.screenMesh = this._mesh(new THREE.PlaneGeometry(0.33, 0.25), this.screenMat, false, false, g);
    this.screenMesh.position.set(0, 0.27, 0.0115);
    this._mesh(new THREE.SphereGeometry(0.004, 12, 8), mat.glowGreen, false, false, g).position.set(0.16, 0.14, 0.012);
    // 线缆：显示屏 → 读数盒
    this.root.add(tubeCable([[DISP_X - 0.05, BASE_T + 0.03, DISP_Z - 0.03], [0.42, 0.03, 0.1], [0.33, 0.03, 0.19], [0.275, BASE_T + 0.035, 0.215]], 0.0034, mat.rubber, { segments: 56, radial: 8 }));
  }

  /** 读数盒：实时显示显微镜位置与该处光强 */
  _buildReadout() {
    const { mat } = this.ctx;
    const box = this._mesh(new THREE.BoxGeometry(0.15, 0.075, 0.09), mat.plasticBlack);
    box.position.set(0.2, BASE_T + 0.0375, 0.21);
    const face = this._mesh(new THREE.BoxGeometry(0.14, 0.065, 0.004), mat.darkMetal);
    face.position.set(0.2, BASE_T + 0.0375, 0.256);
    this.scrR = makeScreen(256, 112, 0.125, 0.055);
    this.scrR.mesh.position.set(0.2, BASE_T + 0.0375, 0.2585);
    this.root.add(this.scrR.mesh);
    this._mesh(new THREE.CylinderGeometry(0.008, 0.01, 0.012, 20).rotateX(Math.PI / 2), mat.steel).position.set(0.255, BASE_T + 0.012, 0.262);
    const led = this._mesh(new THREE.SphereGeometry(0.0035, 12, 8), mat.glowGreen, false, false);
    led.position.set(0.14, BASE_T + 0.012, 0.2585);
    // 线缆：导轨 → 读数盒
    this.root.add(tubeCable([[0.165, Y_AXIS - 0.04, RAIL_Z], [0.17, 0.1, -0.04], [0.19, 0.03, 0.06], [0.2, BASE_T + 0.04, 0.165]], 0.0034, mat.rubber, { segments: 56, radial: 8 }));
  }

  /** 照明光束与方向箭头 */
  _buildBeams() {
    const geo = new THREE.CylinderGeometry(0.007, 0.007, 1, 16, 1, true).rotateZ(-Math.PI / 2).translate(0.5, 0, 0);
    this.beamIn = this._mesh(geo, this.beamMat, false, false);
    this.beamIn.renderOrder = 3;
    this._arrows.push(new VectorArrow({ color: 0xffffff, radius: 0.0022, headLength: 0.02, headRadius: 0.0065, intensity: 1.2 }));
    this.arMove = new VectorArrow({ color: 0x7dffb0, radius: 0.0022, headLength: 0.02, headRadius: 0.0065, intensity: 1.2 });
    this._arrows.push(this.arMove);
    for (const a of this._arrows) this.root.add(a.group);
  }

  _buildLabels() {
    const L = this.ctx.labels;
    const world = (x, y, z) => _w.set(x, y + LAB.benchY, z);
    this.labLamp = L.add({ text: () => `钠光灯 · λ = ${this.params.lambda.toFixed(0)} nm`, position: () => world(LAMP_X, Y_AXIS + 0.1, 0), color: 'amber', offset: [0, -4] });
    this.labRings = L.add({ text: () => `牛顿环 · ${this.params.plate === 1 ? '平板劈尖' : `R = ${this.params.R.toFixed(2)} m`} · n = ${P.mediumOf(this.params.n).n.toFixed(2)}`, position: () => world(0, 0.2, -0.03), color: 'cyan', offset: [0, -4] });
    this.labScope = L.add({ text: () => `读数显微镜 · x = ${(this.state[X_ACT] * 1e3).toFixed(2)} mm`, position: () => world(this.scope.position.x, 0.5, 0), color: 'green', offset: [0, -4] });
    this.labScrew = L.add({ text: () => `调压螺钉 · t₀ = ${(this.state[T0_ACT] * 1e6).toFixed(3)} μm`, position: () => world(0, LENS_Y + 0.05, 0.059), color: 'white', cls: 'plain', offset: [0, -2] });
    this.labWedge = L.add({ text: () => `劈尖调节 · α = ${(this.state[AL_ACT] * 1e6).toFixed(0)} μrad`, position: () => world(0.11, 0.145, 0.045), color: 'white', cls: 'plain', offset: [0, -2] });
    this.labDisp = L.add({ text: () => `CCD 视野 · I/I₀ = ${this.measuredIntensity().toFixed(3)}`, position: () => world(DISP_X, 0.43, DISP_Z), color: 'cyan', offset: [0, -4] });
    this.labDrum = L.add({ text: () => `螺旋测微鼓轮 · ${(this.state[X_ACT] * 1e3).toFixed(2)} mm`, position: () => world(0.23, Y_AXIS + 0.01, RAIL_Z), color: 'white', cls: 'plain', offset: [0, -2] });
    this._labels.push(this.labLamp, this.labRings, this.labScope, this.labScrew, this.labWedge, this.labDisp, this.labDrum);
  }

  /** 拖拽：显微镜（→ x）、调压螺钉（→ t₀）、劈尖螺钉（→ α） */
  _buildDrag() {
    const pause = () => {
      this._wasPaused = this.ctx.app.sim.paused;
      this.ctx.app.sim.paused = true;
    };
    const resume = () => {
      this.ctx.app.sim.paused = this._wasPaused;
      this.ctx.app.ui.syncTransport();
    };
    const planeAt = (y, z = 0) => () => this._dragPlane.setFromNormalAndCoplanarPoint(_v.set(0, 0, 1), _w.set(0, y + LAB.benchY, z));
    const hitMat = new THREE.MeshBasicMaterial({ visible: false });

    // ① 显微镜 → 位置 x（mm）
    this.ctx.drag.add(this.scope, {
      plane: planeAt(Y_AXIS),
      onStart: pause,
      onDrag: (pt) => {
        const x = (pt.x / K_X) * 1e3;
        this.setParam('x', Math.round(Math.min(X_MAX, Math.max(-X_MAX, x)) * 100) / 100);
        this._applyNow(true);
      },
      onEnd: resume,
    });

    // ② 调压螺钉 → 中心厚度 t₀（μm）：向上拖动 = 抬起透镜 = 膜变厚
    const hitS = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.05, 12), hitMat);
    hitS.position.set(0, LENS_Y + 0.03, 0.059);
    this.root.add(hitS);
    let t0 = 0;
    let y0 = 0;
    this.ctx.drag.add(hitS, {
      plane: planeAt(LENS_Y + 0.03, 0.059),
      keepOffset: false,
      onStart: (pt) => {
        pause();
        t0 = this.params.t0;
        y0 = pt.y;
      },
      onDrag: (pt) => {
        this.setParam('t0', Math.round((t0 + (pt.y - y0) * 40) * 1000) / 1000);
        this._applyNow(false);
      },
      onEnd: resume,
    });

    // ③ 劈尖调节螺钉 → 劈尖角 α（μrad）
    const hitW = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.03, 0.03), hitMat);
    hitW.position.set(0.1, 0.109, 0.045);
    this.root.add(hitW);
    let al = 0;
    let x0 = 0;
    this.ctx.drag.add(hitW, {
      plane: planeAt(0.109, 0.045),
      keepOffset: false,
      onStart: (pt) => {
        pause();
        al = this.params.alpha;
        x0 = pt.x;
      },
      onDrag: (pt) => {
        this.setParam('alpha', Math.round(al + (pt.x - x0) * 12000));
        this._applyNow(false);
      },
      onEnd: resume,
    });
  }

  // ------------------------------------------------------------------ 物理
  /** 由状态与参数填充物理参数对象（画面、读数、图像共用） */
  _fillP(alpha = 1) {
    const q = this.params;
    const p = this.p;
    const flat = q.plate === 1;
    p.kappa = flat ? 0 : 1 / q.R;
    p.R = flat ? Infinity : q.R;
    p.n = P.mediumOf(q.n).n;
    p.lambda = q.lambda * 1e-9;
    p.t0 = this.s(T0_ACT, alpha);
    p.alpha = this.s(AL_ACT, alpha);
    p.x = this.s(X_ACT, alpha);
    p.lamp = this.s(LAMP, alpha);
    const [I1, I2] = P.beamIntensities({ nFilm: p.n });
    p.I1 = I1;
    p.I2 = I2;
    p.V = P.visibility(I1, I2);
    p.I0 = 1;
    return p;
  }

  /** 薄膜上 x 处的实测光强（含钠光灯预热因子） */
  intensityAt(x) {
    return P.fieldIntensity(x, 0, this.p, this.params.mode === 1) * this.state[LAMP];
  }

  measuredIntensity() {
    return this.intensityAt(this.state[X_ACT]);
  }

  /** 测量记录点（按时间顺序） */
  measPoints() {
    const s = this.state;
    const n = Math.min(s[N_MEAS], NP_MEAS);
    const out = [];
    for (let k = 0; k < n; k++) {
      const i = (s[MEAS_HEAD] - n + k + NP_MEAS * 2) % NP_MEAS;
      const o = MEAS + i * MEAS_STRIDE;
      out.push({ x: s[o], I: s[o + 1], m: s[o + 2], xTh: s[o + 3], n: s[o + 4], lambda: s[o + 5], R: s[o + 6] });
    }
    return out;
  }

  /** 由记录的暗环拟合 r_m – √m 直线：斜率 = √(λR/n) */
  ringFit() {
    const p = this.p;
    if (!(p.kappa > 0)) return null; // 平板劈尖没有"环半径"
    const pts = this.measPoints().filter((q) => q.I < 0.15 && Math.abs(q.x) > 1e-5 && Math.abs(q.n - p.n) < 1e-6 && Math.abs(q.lambda - p.lambda) < 1e-12);
    if (pts.length < 2) return null;
    const buf = this._fitBuf;
    for (let i = 0; i < pts.length; i++) {
      buf[i * 2] = Math.sqrt(Math.max(0, pts[i].m));
      buf[i * 2 + 1] = Math.abs(pts[i].x);
    }
    const fit = P.linearFit(buf, pts.length, 0, 1, 2);
    if (!fit || !(fit.slope > 0)) return null;
    const k2 = fit.slope * fit.slope * p.n;
    const R = k2 / p.lambda;
    const lam = k2 / p.R;
    return { ...fit, n: pts.length, R, lambda: lam, Rdev: Math.abs(R / p.R - 1), lamDev: Math.abs(lam / p.lambda - 1) };
  }

  _initState() {
    const s = this.state;
    const q = this.params;
    s[X_ACT] = q.x * 1e-3;
    s[T0_ACT] = q.t0 * 1e-6;
    s[AL_ACT] = q.alpha * 1e-6;
    s[LAMP] = 0.15; // 钠光灯预热
    s[SCAN] = 0;
    s[N_PT] = 0;
    s[PT_HEAD] = 0;
    s[N_MEAS] = 0;
    s[MEAS_HEAD] = 0;
    s[LAST_X] = s[X_ACT];
    s[X0] = s[X_ACT];
    this._fillP(1);
  }

  _afterReset() {
    if (this.scrR) this.scrR.key = '';
  }

  _afterRestore() {
    // 扫描进行中时显微镜位置由状态决定，回溯后同步回参数
    const s = this.state;
    if (s[SCAN] !== 0) {
      const x = s[X_ACT] * 1e3;
      if (Math.abs(x - this.params.x) > 1e-6) {
        this.params.x = Math.min(X_MAX, Math.max(-X_MAX, x));
        this.ctx.ui?.onParamChanged?.('x', this.params.x);
      }
    }
  }

  onSeek() {
    this._xDirty = false;
  }

  _step(h) {
    const s = this.state;
    const q = this.params;
    const hs = h * q.rate;
    if (s[SCAN] !== 0) {
      // 自动扫描：显微镜匀速移动（直接驱动，不经过弛豫）
      let x = q.x + s[SCAN] * SCAN_V * hs;
      if (x >= X_MAX) {
        x = X_MAX;
        this._stopScan('显微镜已到达行程右端，扫描停止');
      } else if (x <= -X_MAX) {
        x = -X_MAX;
        this._stopScan('显微镜已到达行程左端，扫描停止');
      }
      q.x = x;
      s[X_ACT] = x * 1e-3;
      this._xDirty = true;
    } else {
      s[X_ACT] = P.relax(s[X_ACT], q.x * 1e-3, TAU_X, hs);
    }
    s[T0_ACT] = P.relax(s[T0_ACT], q.t0 * 1e-6, TAU_T0, hs);
    s[AL_ACT] = P.relax(s[AL_ACT], q.alpha * 1e-6, TAU_AL, hs);
    s[LAMP] = P.relax(s[LAMP], 1, TAU_LAMP, hs);
    this._fillP(1);
    this._pushScan(false);
  }

  /** 记录扫描点（显微镜像距超过 0.04 mm 才记） */
  _pushScan(force) {
    const s = this.state;
    const x = s[X_ACT];
    if (!force && Math.abs(x - s[LAST_X]) < 4e-5) return;
    const k = s[PT_HEAD] % NP_SCAN;
    s[PT + k * 2] = x;
    s[PT + k * 2 + 1] = this.intensityAt(x);
    s[PT_HEAD] = k + 1;
    s[N_PT] = Math.min(NP_SCAN, s[N_PT] + 1);
    s[LAST_X] = x;
  }

  /** 拖拽时仿真处于暂停状态：把设定值直接写入状态，画面立即响应 */
  _applyNow(record) {
    const s = this.state;
    const q = this.params;
    s[X_ACT] = q.x * 1e-3;
    s[T0_ACT] = q.t0 * 1e-6;
    s[AL_ACT] = q.alpha * 1e-6;
    this.prev[X_ACT] = s[X_ACT];
    this.prev[T0_ACT] = s[T0_ACT];
    this.prev[AL_ACT] = s[AL_ACT];
    this._fillP(1);
    if (record) this._pushScan(true);
  }

  _stopScan(msg) {
    this.state[SCAN] = 0;
    if (msg) this.ctx.ui?.toast?.(msg, 'info', 2600);
  }

  // —— 操作 ——
  startScan() {
    const s = this.state;
    if (this.params.x <= -X_MAX + 1e-6) s[SCAN] = 1;
    else if (this.params.x >= X_MAX - 1e-6) s[SCAN] = -1;
    else s[SCAN] = this.params.x > 0 ? -1 : 1;
    s[X0] = s[X_ACT];
    this.ctx.ui?.toast?.(`显微镜开始自动扫描（${SCAN_V} mm/s）：十字丝经过的每一条暗环都会在"强度–位置"图上留下一个谷`, 'info', 3200);
  }

  centerScope() {
    this.setParam('x', 0);
  }

  recordPoint() {
    const s = this.state;
    const p = this._fillP(1);
    const x = s[X_ACT];
    const I = this.intensityAt(x);
    const m = Math.round(P.ringOrderAt(x, p));
    const xTh = P.darkPositionNear(m, p, x);
    const k = s[MEAS_HEAD] % NP_MEAS;
    const o = MEAS + k * MEAS_STRIDE;
    s[o] = x;
    s[o + 1] = I;
    s[o + 2] = m;
    s[o + 3] = Number.isFinite(xTh) ? xTh : 0;
    s[o + 4] = p.n;
    s[o + 5] = p.lambda;
    s[o + 6] = p.R;
    s[MEAS_HEAD] = k + 1;
    s[N_MEAS] = Math.min(NP_MEAS, s[N_MEAS] + 1);
    this.ctx.ui?.toast?.(`已记录：x = ${(x * 1e3).toFixed(3)} mm，级次 m = ${m}，I/I₀ = ${I.toFixed(3)}`, 'info', 2600);
  }

  clearData() {
    const s = this.state;
    s[N_MEAS] = 0;
    s[MEAS_HEAD] = 0;
    s[N_PT] = 0;
    s[PT_HEAD] = 0;
    s[LAST_X] = s[X_ACT];
    this.ctx.ui?.toast?.('测量记录与扫描曲线已清空', 'info', 2000);
  }

  // ------------------------------------------------------------------ 显示
  onShowChange(key, v) {
    if (key === 'vectors') for (const a of this._arrows) a.setVisible(v);
    else if (key === 'labels') for (const l of this._labels) l.setVisible(v);
    // 'trails'（运动轨迹）：对应显示屏与薄膜上的十字丝、1 mm 标尺，在 sync 中读取
  }

  // ------------------------------------------------------------------ 画面同步
  sync(alpha, realDt = 1 / 60) {
    const q = this.params;
    const p = this._fillP(alpha);
    const xm = p.x * K_X;
    this.scope.position.x = xm;
    this.drum.rotation.x = ((p.x * 1e3) / 0.5) * Math.PI * 2;
    this.screwHead.rotation.y = p.t0 * 1e6 * 1.4;
    this.wedgeScrew.rotation.x = p.alpha * 1e6 * 0.004;
    if (this._xDirty) {
      this._xDirty = false;
      this.ctx.ui?.onParamChanged?.('x', q.x);
    }

    // —— 颜色（钠黄光随波长变化）——
    const colKey = `${q.lambda}`;
    if (colKey !== this._colKey) {
      this._colKey = colKey;
      P.wavelengthToRGB(p.lambda, this._rgb);
    }
    const c = this._rgb;
    const lamp = 0.25 + 0.75 * p.lamp;
    this.lampMat.color.setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace).multiplyScalar(1.55 * lamp);
    this.beamMat.color.setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace).multiplyScalar(0.95 * lamp);

    // —— 光束与方向箭头 ——
    placeAlongX(this.beamIn, _a.set(AP_X, Y_AXIS, 0), _b.set(xm - 0.046, Y_AXIS, 0));
    this._arrows[0].set(_a.set(AP_X + 0.03, Y_AXIS + 0.022, 0), _b.set(0.07, 0, 0));
    this.arMove.set(_a.set(xm, Y_AXIS + 0.05, 0), _b.set(0.045, 0, 0));
    if (!this.show.vectors) for (const a of this._arrows) a.group.visible = false;

    // —— 干涉环着色器（显示屏 + 薄膜）——
    const sh = P.shaderParams(p, this._sh);
    const cam = this.ctx.camera;
    const sign = q.mode === 1 ? 1 : -1;
    const cross = this.show.trails ? 1 : 0;
    for (const u of [this.screenU, this.filmU]) {
      u.uPhase0.value = sh.phase0;
      u.uK.value = sh.K;
      u.uWedge.value = sh.wedge;
      u.uV.value = sh.V;
      u.uSign.value = sign;
      u.uX.value = p.x;
      u.uCross.value = cross;
      u.uColor.value.setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace);
    }
    this.screenU.uGain.value = 1.05 * lamp;
    this.filmU.uGain.value = 0.55 * lamp;
    if (cam) {
      const cssH = this.ctx.pipeline?.cssH ?? 900;
      // 显示屏：视野 2·VIEW_HALF 映射到屏幕高度
      this.screenMesh.getWorldPosition(_v);
      _v2.set(_v.x, _v.y + 0.125, _v.z).project(cam);
      _v.project(cam);
      const pxS = Math.abs(_v2.y - _v.y) * 0.5 * cssH;
      this.screenU.uPx.value = VIEW_HALF / Math.max(12, pxS);
      // 薄膜：视野半径 FILM_R 映射到透镜上的干涉区
      _v.set(0, LENS_Y + LAB.benchY, 0).project(cam);
      _v2.set(FILM_R, LENS_Y + LAB.benchY, 0).project(cam);
      const pxF = Math.abs(_v2.x - _v.x) * 0.5 * (this.ctx.pipeline?.cssW ?? 1600);
      this.filmU.uPx.value = VIEW_HALF / Math.max(6, pxF);
    }

    // —— 读数盒（限频重绘）——
    this._scrAcc += realDt;
    if (this._scrAcc > 0.1) {
      this._scrAcc = 0;
      const x = (this.state[X_ACT] * 1e3).toFixed(3);
      const I = this.measuredIntensity().toFixed(3);
      paint(this.scrR, `${x}|${I}`, (g, w, h) => drawScreen(g, w, h, '读数显微镜', `x = ${x} mm`, `I/I₀ = ${I}`, '#7dffb0'));
    }

    // —— 标签可见性 ——
    const lab = this.show.labels;
    for (const l of this._labels) l.setVisible(lab);
  }

  // ------------------------------------------------------------------ 图像
  _drawProfile(g, w, h, plot) {
    const p = this.p;
    const tr = this.params.mode === 1;
    const xr = [0, VIEW_HALF * 1e3];
    const yr = [0, 1.08];
    const A = plot._axes(g, w, h, xr, yr, { xTicks: niceTicks(0, xr[1], 5), yTicks: [0, 0.5, 1] });
    const X = (v) => A.x0 + (A.pw * (v - xr[0])) / (xr[1] - xr[0]);
    const Y = (v) => A.y0 + A.ph * (1 - (v - yr[0]) / (yr[1] - yr[0]));
    g.save();
    g.beginPath();
    g.rect(A.x0, A.y0, A.pw, A.ph);
    g.clip();
    // 各级暗环位置
    const marks = [];
    const mHi = Math.ceil(P.ringOrderAt(VIEW_HALF, p)) + 1;
    for (let m = Math.max(0, Math.floor(P.ringOrderAt(0, p)) - 1); m <= mHi; m++) {
      const a = P.darkPositions(m, p);
      if (!a) continue;
      for (const x of a) if (x >= 0 && x <= VIEW_HALF) marks.push({ m, x });
    }
    g.strokeStyle = PALETTE.amber;
    g.globalAlpha = 0.45;
    g.lineWidth = 1;
    g.setLineDash([3, 3]);
    for (const mk of marks) {
      g.beginPath();
      g.moveTo(X(mk.x * 1e3), A.y0);
      g.lineTo(X(mk.x * 1e3), A.y0 + A.ph);
      g.stroke();
    }
    g.setLineDash([]);
    g.globalAlpha = 1;
    // 强度曲线
    g.strokeStyle = PALETTE.cyan;
    g.lineWidth = 1.7;
    g.lineJoin = 'round';
    g.shadowColor = PALETTE.cyan;
    g.shadowBlur = 6;
    g.beginPath();
    const N = 480;
    for (let i = 0; i <= N; i++) {
      const r = (VIEW_HALF * i) / N;
      const y = P.intensity(r, p, tr);
      if (i === 0) g.moveTo(X(r * 1e3), Y(y));
      else g.lineTo(X(r * 1e3), Y(y));
    }
    g.stroke();
    g.shadowBlur = 0;
    // 显微镜位置
    const xm = Math.abs(this.state[X_ACT]);
    if (xm <= VIEW_HALF) {
      g.strokeStyle = PALETTE.green;
      g.lineWidth = 1.2;
      g.beginPath();
      g.moveTo(X(xm * 1e3), A.y0);
      g.lineTo(X(xm * 1e3), A.y0 + A.ph);
      g.stroke();
      g.fillStyle = PALETTE.green;
      g.shadowColor = PALETTE.green;
      g.shadowBlur = 8;
      g.beginPath();
      g.arc(X(xm * 1e3), Y(Math.min(1.08, this.intensityAt(this.state[X_ACT]))), 3, 0, Math.PI * 2);
      g.fill();
      g.shadowBlur = 0;
    }
    g.restore();
    // 暗环级次标注（条纹不太密时才标）
    if (marks.length <= 12) {
      g.save();
      g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
      g.fillStyle = PALETTE.amber;
      g.textAlign = 'center';
      g.textBaseline = 'top';
      for (const mk of marks) g.fillText(String(mk.m), X(mk.x * 1e3), A.y0 + 2);
      g.restore();
    }
  }

  _drawRings(g, w, h, plot) {
    const p = this.p;
    const mMax = Math.max(4, Math.ceil(P.ringOrderAt(VIEW_HALF, p)));
    const xr = [0, Math.sqrt(mMax) * 1.06];
    const yr = [0, VIEW_HALF * 1e3 * 1.1];
    const A = plot._axes(g, w, h, xr, yr, { xTicks: niceTicks(0, xr[1], 5), yTicks: niceTicks(0, yr[1], 4) });
    const X = (v) => A.x0 + (A.pw * (v - xr[0])) / (xr[1] - xr[0]);
    const Y = (v) => A.y0 + A.ph * (1 - (v - yr[0]) / (yr[1] - yr[0]));
    g.save();
    g.beginPath();
    g.rect(A.x0, A.y0, A.pw, A.ph);
    g.clip();
    // 理论直线 r = √(λR/n)·√m
    if (p.kappa > 0) {
      const slope = Math.sqrt((p.lambda * p.R) / p.n) * 1e3;
      g.strokeStyle = PALETTE.white;
      g.globalAlpha = 0.85;
      g.lineWidth = 1.6;
      g.beginPath();
      g.moveTo(X(0), Y(0));
      g.lineTo(X(xr[1]), Y(slope * xr[1]));
      g.stroke();
      g.globalAlpha = 1;
    }
    // 线性拟合
    const fit = this.ringFit();
    if (fit) {
      g.strokeStyle = PALETTE.green;
      g.lineWidth = 1.5;
      g.setLineDash([5, 4]);
      g.beginPath();
      g.moveTo(X(0), Y(fit.intercept * 1e3));
      g.lineTo(X(xr[1]), Y((fit.intercept + fit.slope * xr[1]) * 1e3));
      g.stroke();
      g.setLineDash([]);
    }
    // 实测暗环
    g.fillStyle = PALETTE.amber;
    g.shadowColor = PALETTE.amber;
    g.shadowBlur = 7;
    for (const q of this.measPoints()) {
      if (!(q.I < 0.15) || !(Math.abs(q.x) > 1e-5)) continue;
      if (Math.abs(q.n - p.n) > 1e-6 || Math.abs(q.lambda - p.lambda) > 1e-12) continue;
      g.beginPath();
      g.arc(X(Math.sqrt(Math.max(0, q.m))), Y(Math.abs(q.x) * 1e3), 2.6, 0, Math.PI * 2);
      g.fill();
    }
    g.shadowBlur = 0;
    // 当前工作点
    const mNow = Math.max(0, P.ringOrderAt(this.state[X_ACT], p));
    g.fillStyle = '#fff';
    g.shadowColor = PALETTE.green;
    g.shadowBlur = 9;
    g.beginPath();
    g.arc(X(Math.sqrt(mNow)), Y(Math.abs(this.state[X_ACT]) * 1e3), 3.2, 0, Math.PI * 2);
    g.fill();
    g.shadowBlur = 0;
    g.restore();
    g.save();
    g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
    g.textAlign = 'left';
    g.textBaseline = 'top';
    g.fillStyle = PALETTE.white;
    if (p.kappa > 0) g.fillText(`斜率 √(λR/n) = ${(Math.sqrt((p.lambda * p.R) / p.n) * 1e3).toFixed(4)} mm`, A.x0 + 6, A.y0 + 4);
    if (fit) {
      g.fillStyle = PALETTE.green;
      g.fillText(`拟合 R = ${Number.isFinite(fit.R) ? fit.R.toFixed(3) : '—'} m · λ = ${Number.isFinite(fit.lambda) ? (fit.lambda * 1e9).toFixed(1) : '—'} nm · r² = ${fit.r2.toFixed(5)}`, A.x0 + 6, A.y0 + 17);
    }
    g.restore();
  }

  _drawScan(g, w, h, plot) {
    const p = this.p;
    const tr = this.params.mode === 1;
    const xr = [-X_MAX, X_MAX];
    const yr = [0, 1.08];
    const A = plot._axes(g, w, h, xr, yr, { xTicks: niceTicks(-X_MAX, X_MAX, 6), yTicks: [0, 0.5, 1] });
    const X = (v) => A.x0 + (A.pw * (v - xr[0])) / (xr[1] - xr[0]);
    const Y = (v) => A.y0 + A.ph * (1 - (v - yr[0]) / (yr[1] - yr[0]));
    const s = this.state;
    g.save();
    g.beginPath();
    g.rect(A.x0, A.y0, A.pw, A.ph);
    g.clip();
    // 理论曲线
    g.strokeStyle = PALETTE.cyan;
    g.lineWidth = 1.6;
    g.lineJoin = 'round';
    g.shadowColor = PALETTE.cyan;
    g.shadowBlur = 6;
    g.beginPath();
    const N = 420;
    for (let i = 0; i <= N; i++) {
      const x = (-X_MAX + (2 * X_MAX * i) / N) * 1e-3;
      const y = this.intensityAt(x);
      if (i === 0) g.moveTo(X(x * 1e3), Y(y));
      else g.lineTo(X(x * 1e3), Y(y));
    }
    g.stroke();
    g.shadowBlur = 0;
    // 扫描实测点
    const n = Math.min(s[N_PT], NP_SCAN);
    g.fillStyle = PALETTE.amber;
    for (let k = 0; k < n; k++) {
      const i = (s[PT_HEAD] - n + k + NP_SCAN * 2) % NP_SCAN;
      const x = s[PT + i * 2];
      const y = s[PT + i * 2 + 1];
      if (!(Math.abs(x) <= X_MAX * 1e-3)) continue;
      g.beginPath();
      g.arc(X(x * 1e3), Y(Math.min(1.08, y)), 1.7, 0, Math.PI * 2);
      g.fill();
    }
    // 当前十字丝
    const xc = s[X_ACT];
    g.strokeStyle = PALETTE.green;
    g.lineWidth = 1.2;
    g.beginPath();
    g.moveTo(X(xc * 1e3), A.y0);
    g.lineTo(X(xc * 1e3), A.y0 + A.ph);
    g.stroke();
    g.fillStyle = '#fff';
    g.shadowColor = PALETTE.green;
    g.shadowBlur = 9;
    g.beginPath();
    g.arc(X(xc * 1e3), Y(Math.min(1.08, this.measuredIntensity())), 3.2, 0, Math.PI * 2);
    g.fill();
    g.shadowBlur = 0;
    g.restore();
    g.save();
    g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
    g.fillStyle = PALETTE.amber;
    g.textAlign = 'left';
    g.textBaseline = 'top';
    g.fillText(`扫描点 ${n} 个${p.kappa > 0 ? '' : ` · 条纹间距 ${(P.fringeSpacing(p.alpha, p.lambda, p.n) * 1e3).toFixed(3)} mm`}`, A.x0 + 6, A.y0 + 4);
    g.restore();
  }

  _drawComp(g, w, h, plot) {
    const p = this.p;
    const xr = [0, 3 * p.lambda * 1e9];
    const yr = [0, 1.08];
    const A = plot._axes(g, w, h, xr, yr, { xTicks: niceTicks(0, xr[1], 6), yTicks: [0, 0.5, 1] });
    const X = (v) => A.x0 + (A.pw * (v - xr[0])) / (xr[1] - xr[0]);
    const Y = (v) => A.y0 + A.ph * (1 - (v - yr[0]) / (yr[1] - yr[0]));
    g.save();
    g.beginPath();
    g.rect(A.x0, A.y0, A.pw, A.ph);
    g.clip();
    // 暗环条件 2nt = mλ
    g.strokeStyle = 'rgba(255,180,84,0.4)';
    g.lineWidth = 1;
    g.setLineDash([3, 3]);
    for (let m = 0; m <= 6; m++) {
      const t = ((m * p.lambda) / (2 * p.n)) * 1e9;
      if (t > xr[1]) break;
      g.beginPath();
      g.moveTo(X(t), A.y0);
      g.lineTo(X(t), A.y0 + A.ph);
      g.stroke();
    }
    g.setLineDash([]);
    const N = 300;
    for (const [fn, color] of [
      [(t) => P.reflectedIntensity(t, p.n, p.lambda, p.V, 1), PALETTE.cyan],
      [(t) => P.transmittedIntensity(t, p.n, p.lambda, p.V, 1), PALETTE.magenta],
    ]) {
      g.strokeStyle = color;
      g.lineWidth = 1.7;
      g.lineJoin = 'round';
      g.shadowColor = color;
      g.shadowBlur = 6;
      g.beginPath();
      for (let i = 0; i <= N; i++) {
        const t = (xr[1] * i) / N;
        const y = fn(t * 1e-9);
        if (i === 0) g.moveTo(X(t), Y(y));
        else g.lineTo(X(t), Y(y));
      }
      g.stroke();
      g.shadowBlur = 0;
    }
    // 当前膜厚
    const tNow = P.filmThickness(this.state[X_ACT], 0, p);
    g.strokeStyle = PALETTE.green;
    g.lineWidth = 1.2;
    g.beginPath();
    g.moveTo(X(tNow * 1e9), A.y0);
    g.lineTo(X(tNow * 1e9), A.y0 + A.ph);
    g.stroke();
    g.restore();
    g.save();
    g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
    g.fillStyle = PALETTE.green;
    g.textAlign = 'left';
    g.textBaseline = 'top';
    g.fillText(`当前膜厚 t = ${(tNow * 1e9).toFixed(1)} nm（虚线：2nt = mλ）`, A.x0 + 6, A.y0 + 4);
    g.restore();
  }

  // ------------------------------------------------------------------ 读数
  readouts() {
    const q = this.params;
    const s = this.state;
    const p = this._fillP(1);
    const x = s[X_ACT];
    const t = P.filmThickness(x, 0, p);
    const delta = P.pathDifference(t, p.n, p.lambda);
    const m = P.ringOrderAt(x, p);
    const mR = Math.round(m);
    const xTh = P.darkPositionNear(mR, p, x);
    const I = this.measuredIntensity();
    const sp = P.fringeSpacing(p.alpha, p.lambda, p.n);
    const dr = p.kappa > 0 ? P.ringSpacing(mR, p.lambda, p.R, p.n, p.t0) : NaN;
    const out = [
      { label: '显微镜位置 x', value: (x * 1e3).toFixed(3), unit: 'mm', tone: 'a' },
      { label: '该处膜厚 t', value: (t * 1e9).toFixed(1), unit: 'nm' },
      { label: '光程差 Δ = 2nt + λ/2', value: (delta * 1e9).toFixed(1), unit: 'nm' },
      { label: '干涉级次 m = 2nt/λ', value: m.toFixed(3), tone: Math.abs(m - mR) < 0.03 ? 'good' : '' },
      { label: `第 ${mR} 级暗纹位置`, value: Number.isFinite(xTh) ? (Math.abs(xTh) * 1e3).toFixed(3) : '—', unit: 'mm', tone: 'b' },
      { label: '该处强度 I/I₀', value: I.toFixed(3), tone: I < 0.1 ? 'good' : I > 0.9 ? 'warn' : '' },
      { label: '可见度 V', value: p.V.toFixed(4) },
      { label: '相邻暗环间距 Δr', value: Number.isFinite(dr) ? (dr * 1e3).toFixed(3) : '—', unit: 'mm' },
      { label: '劈尖条纹间距 λ/(2nα)', value: Number.isFinite(sp) && sp < 0.1 ? (sp * 1e3).toFixed(3) : '∞', unit: 'mm' },
      { label: '波长 λ', value: q.lambda.toFixed(0), unit: 'nm' },
      { label: '曲率半径 R', value: p.kappa > 0 ? p.R.toFixed(2) : '∞（平板）', unit: p.kappa > 0 ? 'm' : '' },
      { label: '薄膜折射率 n', value: p.n.toFixed(3), tone: 'a' },
      { label: '中心厚度 t₀', value: (p.t0 * 1e6).toFixed(3), unit: 'μm' },
      { label: '钠光灯强度', value: (p.lamp * 100).toFixed(0), unit: '%', tone: p.lamp > 0.95 ? 'good' : 'warn' },
    ];
    const f = this.ringFit();
    if (f) {
      if (Number.isFinite(f.R)) out.push({ label: '实测曲率半径 R（r_m–√m 拟合）', value: f.R.toFixed(3), unit: 'm', tone: f.Rdev < 0.05 ? 'good' : 'warn' });
      if (Number.isFinite(f.lambda)) out.push({ label: '实测波长 λ（r_m–√m 拟合）', value: (f.lambda * 1e9).toFixed(1), unit: 'nm', tone: f.lamDev < 0.03 ? 'good' : 'warn' });
    }
    return out;
  }

  series() {
    const q = this.params;
    const s = this.state;
    const p = this._fillP(1);
    const x = s[X_ACT];
    const t = P.filmThickness(x, 0, p);
    const mR = Math.round(P.ringOrderAt(x, p));
    const xTh = P.darkPositionNear(mR, p, x);
    const sp = P.fringeSpacing(p.alpha, p.lambda, p.n);
    return {
      x_mm: x * 1e3,
      t_nm: t * 1e9,
      delta_nm: P.pathDifference(t, p.n, p.lambda) * 1e9,
      order: P.ringOrderAt(x, p),
      I_meas: this.measuredIntensity(),
      V: p.V,
      lambda_nm: q.lambda,
      R_m: p.kappa > 0 ? p.R : NaN,
      n: p.n,
      t0_um: p.t0 * 1e6,
      alpha_urad: p.alpha * 1e6,
      ring_mm: Number.isFinite(xTh) ? Math.abs(xTh) * 1e3 : NaN,
      spacing_mm: Number.isFinite(sp) && sp < 0.1 ? sp * 1e3 : NaN,
      lamp: p.lamp,
      scanPts: s[N_PT],
      measPts: s[N_MEAS],
    };
  }
}

export function create(ctx) {
  return new NewtonRingsExperiment(ctx);
}
