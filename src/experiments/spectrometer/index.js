// ============================================================================
// 实验 · 棱镜分光计
// 传统教具难以呈现：最小偏向角的对称光路、同一束光被棱镜按波长"扇形"展开、
// 望远镜目镜里随转角滑过的光谱线，以及由最小偏向角反推折射率的完整测量过程
//   · 物理内核：src/experiments/spectrometer/physics.js
//   · 画面：分光计本体（载物台 + 平行光管 + 可旋转望远镜 + 游标刻度盘）、
//           三棱镜（顶角与玻璃随参数变化）、色散光束（细长发光圆柱 + 加色混合）、
//           目镜视野显示屏（canvas 纹理实时绘制光谱线）、光谱灯、线缆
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
  id: 'spectrometer',
  name: '棱镜分光计',
  en: 'PRISM SPECTROMETER',
  tagline: '最小偏向角、棱镜色散与光谱线',
};

const DEG = P.DEG;
const RAD = P.RAD;

// —— 器材尺寸（米，root 局部坐标：y = 0 为实验台面）——
const Y0 = 0.165; // 光轴离台面高度
const BASE_R = 0.185; // 底座半径
const BASE_T = 0.024; // 底座厚度
const TABLE_R = 0.078; // 载物台半径
const TABLE_T = 0.012; // 载物台厚度
const TABLE_Y = 0.14; // 载物台顶面高度
const PRISM_H = 0.05; // 棱镜高度
const PRISM_SIDE = P.PRISM_SIDE; // 棱镜腰长
const COL_R0 = 0.21; // 平行光管物镜端到转轴的距离
const COL_R1 = 0.5; // 平行光管狭缝端到转轴的距离
const LAMP_X = -0.64; // 光谱灯中心
const TEL_R0 = 0.21; // 望远镜物镜端到转轴的距离
const TEL_R1 = 0.5; // 望远镜目镜端到转轴的距离
const L_OUT = 0.44; // 出射光束的绘制长度
const MAX_BEAMS = 16; // 出射色散光束上限
const NP_SCAN = 180; // 光谱扫描记录点数
const NP_REC = 8; // 谱线位置记录条数
const REC_STRIDE = 5; // 每条记录：波长、读数、入射角、玻璃、灯
const EYE_W = 384; // 目镜视野画布宽
const EYE_H = 160; // 目镜视野画布高
const MON_X = -0.46; // 目镜视野显示屏位置
const MON_Z = 0.31;
const I1_MIN = 20;
const I1_MAX = 80;
const TELE_MIN = -10;
const TELE_MAX = 110;
const TAU_TEL = 0.12; // 望远镜转动的时间常数 (s)
const TAU_TABLE = 0.18; // 载物台转动的时间常数 (s)
const TAU_SLIT = 0.08; // 狭缝调节的时间常数 (s)
const TAU_LAMP = 0.45; // 灯预热的时间常数 (s)
const SEEK_SPEED = 14; // 自动寻找最小偏向角的角速度 (°/s)

// —— 状态量索引（Float64Array）——
const S_I1 = 0; // 实际入射角 (rad)
const S_TEL = 1; // 望远镜实际转角 (rad)
const S_SLIT = 2; // 实际狭缝宽度 (m)
const S_LAMP = 3; // 灯亮度（0..1）
const S_PH = 4; // 灯闪烁相位 (rad)
const S_SCAN = 5; // 光谱扫描方向：0 停止，+1 / −1
const S_SEEK = 6; // 自动寻找最小偏向角：0 / 1
const S_SCANACC = 7; // 上一个扫描记录点的转角 (rad)
const S_NSCAN = 8; // 扫描记录点数
const S_SCANPH = 9; // 扫描记录：望远镜转角 (rad)
const S_SCANI = S_SCANPH + NP_SCAN; // 扫描记录：接收强度
const S_NREC = S_SCANI + NP_SCAN; // 谱线位置记录条数
const S_REC = S_NREC + 1; // 谱线记录（REC_STRIDE 个量一条）
const N_STATE = S_REC + NP_REC * REC_STRIDE;

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Color();

/** 自发光小屏：按 key 变化动态重绘 */
function makeScreen(w, h, width, height) {
  const tex = drawnTexture(
    (g, cw, ch) => {
      g.fillStyle = '#02060a';
      g.fillRect(0, 0, cw, ch);
    },
    { w, h }
  );
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(1.25, 1.25, 1.25) }));
  return { mesh, tex, g: tex.image.getContext('2d'), w, h, key: '' };
}

function paint(scr, key, fn) {
  if (scr.key === key) return;
  scr.key = key;
  fn(scr.g, scr.w, scr.h);
  scr.tex.needsUpdate = true;
}

/** 刻度盘：外圈 360° 刻度（每 1° 一格，每 10° 标数），读数方向与望远镜转角一致 */
function drawCircle(g, w, h) {
  const cx = w / 2;
  const cy = h / 2;
  const R = w / 2;
  g.fillStyle = '#0c1117';
  g.fillRect(0, 0, w, h);
  g.strokeStyle = '#cfe6f2';
  g.fillStyle = '#cfe6f2';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  for (let d = 0; d < 360; d++) {
    const a = -d * DEG; // 画布 y 向下：取负号使刻度指向 (cos d, 0, −sin d)
    const major = d % 10 === 0;
    const mid = d % 5 === 0;
    const r0 = R * (major ? 0.9 : mid ? 0.93 : 0.955);
    const r1 = R * 0.99;
    g.lineWidth = major ? 4 : mid ? 3 : 2;
    g.beginPath();
    g.moveTo(cx + r0 * Math.cos(a), cy + r0 * Math.sin(a));
    g.lineTo(cx + r1 * Math.cos(a), cy + r1 * Math.sin(a));
    g.stroke();
    if (major) {
      g.save();
      g.translate(cx + R * 0.855 * Math.cos(a), cy + R * 0.855 * Math.sin(a));
      g.rotate(a + Math.PI / 2);
      g.font = '600 30px Bahnschrift, Consolas, sans-serif';
      g.fillText(String(d), 0, 0);
      g.restore();
    }
  }
}

/** 游标：0–10 分度（每格 0.1°） */
function drawVernier(g, w, h) {
  g.fillStyle = '#0c1117';
  g.fillRect(0, 0, w, h);
  g.strokeStyle = '#cfe6f2';
  g.fillStyle = '#cfe6f2';
  g.textAlign = 'center';
  g.textBaseline = 'top';
  g.font = '600 22px Bahnschrift, Consolas, sans-serif';
  for (let k = 0; k <= 10; k++) {
    const x = (k / 10) * w;
    g.lineWidth = k % 5 === 0 ? 3 : 2;
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x, h * (k % 5 === 0 ? 0.5 : 0.32));
    g.stroke();
    if (k % 5 === 0) g.fillText(String(k), x, h * 0.56);
  }
}

/** 灯铭牌 */
function drawLampPlate(g, w, h, label) {
  g.fillStyle = '#0b1117';
  g.fillRect(0, 0, w, h);
  g.strokeStyle = 'rgba(255,180,84,0.5)';
  g.lineWidth = 2;
  g.strokeRect(4, 4, w - 8, h - 8);
  g.fillStyle = '#ffb454';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = '600 30px Bahnschrift, "Microsoft YaHei UI", sans-serif';
  g.fillText(label, w / 2, h * 0.52);
}

/**
 * 三棱镜实体：截面为等腰三角形（顶角 A，腰长 side），沿 y 方向拉伸 height
 * 局部坐标：u → x，v → z；底边在 z = 0，顶点在 (0, height)
 */
function prismGeometry(A, side, height) {
  const hA = A / 2;
  const h = side * Math.cos(hA);
  const b2 = side * Math.sin(hA);
  const pts = [
    [0, h],
    [-b2, 0],
    [b2, 0],
  ];
  const pos = [];
  const tri = (p, q, r) => pos.push(p[0], p[1], p[2], q[0], q[1], q[2], r[0], r[1], r[2]);
  const P3 = (p, y) => [p[0], y, p[1]];
  tri(P3(pts[0], height), P3(pts[2], height), P3(pts[1], height)); // 顶面（法线 +y）
  tri(P3(pts[0], 0), P3(pts[1], 0), P3(pts[2], 0)); // 底面（法线 −y）
  for (let k = 0; k < 3; k++) {
    const a = pts[k];
    const c = pts[(k + 1) % 3];
    tri(P3(a, 0), P3(c, height), P3(c, 0));
    tri(P3(a, 0), P3(a, height), P3(c, height));
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  return geo;
}

export class SpectrometerExperiment extends Experiment {
  constructor(ctx) {
    super(ctx);
    Object.assign(this, meta);
    this.physicsDt = 1 / 240; // 固定步长：机械弛豫与扫描都稳定
    this.historyInterval = 1 / 30;
    this.sampleInterval = 1 / 60;
    this.camera = { position: [0.34, 1.76, 2.02], target: [-0.06, 1.0, 0] };
    this.activePreset = 'sodium';
    this._labels = [];
    this._arrows = [];
    this._pts = []; // (i₁, δ) 实测点
    this._smp = [];
    this._smpKey = '';
    this._ref = null;
    this._prismKey = '';
    this._rho = 0;
    this._p1 = [0, 0];
    this._scrAcc = 0;
    this._wasPaused = false;
    this._i1Dirty = false;
    this._teleDirty = false;
    this._dragA0 = 0;
    this._dragV0 = 0;
    this._dragPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -(LAB.benchY + Y0));
    this.tips = [
      '拖拽望远镜（或用"望远镜转角 φ"滑块）：目镜视野里的光谱线随之左右移动，把谱线调到十字丝上即可读出它的偏向角。',
      '拖拽载物台改变入射角 i₁：偏向角先减小后增大，中间有一个最小值——最小偏向角。',
      '点击"自动寻找最小偏向角"：载物台自动转到 δ 最小处，此时入射角等于出射角，光路对称。',
      '把光源换成氢灯：望远镜里能看到巴尔末线 Hα（红）、Hβ（青）、Hγ（蓝）、Hδ（紫）。',
      '把狭缝调窄：谱线变细；继续调窄到 0.02 mm 以下，谱线反而变宽——这是狭缝的衍射。',
      '把顶角 A 调到 70° 并减小入射角：第二面上发生全反射，光线无法出射。',
      '点击"自动扫描光谱"：望远镜匀速扫过色散光束，右侧图像给出光强随转角的分布。',
    ];
  }

  // ------------------------------------------------------------------ 参数
  defineParams() {
    return [
      { key: 'A', label: '棱镜顶角 A', unit: '°', min: 30, max: 70, step: 0.5, value: 60, group: '棱镜 · PRISM', hint: '顶角越大色散越强，但过大会全反射' },
      { key: 'glass', label: '玻璃材料', type: 'select', value: 'crown', options: P.GLASSES.map((g) => ({ value: g.id, label: g.label })), group: '棱镜 · PRISM', hint: '决定柯西系数 n(λ) = A_c + B_c/λ²' },
      { key: 'lamp', label: '光源', type: 'select', value: 'sodium', options: P.LAMPS.map((l) => ({ value: l.id, label: l.label })), group: '光源 · SOURCE', hint: '线状光谱灯或白炽灯连续谱' },
      { key: 'i1', label: '入射角 i₁', unit: '°', min: I1_MIN, max: I1_MAX, step: 0.1, value: 48.6, group: '光路 · RAY', hint: '也可直接拖拽载物台（棱镜）' },
      { key: 'tele', label: '望远镜转角 φ', unit: '°', min: TELE_MIN, max: TELE_MAX, step: 0.01, value: 37.2, group: '光路 · RAY', hint: '也可直接拖拽望远镜' },
      { key: 'slit', label: '狭缝宽度', unit: 'mm', min: 0.01, max: 0.5, step: 0.01, value: 0.05, group: '光源 · SOURCE', hint: '越窄谱线越细，过窄会被衍射展宽' },
      { key: 'mag', label: '目镜倍率 M', unit: '×', min: 4, max: 40, step: 1, value: 8, group: '显示 · VIEW', hint: '视场半角 = 4°/M' },
      { key: 'rate', label: '时间流速', unit: '×', min: 0.1, max: 4, step: 0.1, value: 1, group: '显示 · VIEW', hint: '机械转动与扫描的快慢' },
    ];
  }

  _set(o) {
    for (const [k, v] of Object.entries(o)) this.params[k] = v;
  }

  definePresets() {
    // 最小偏向角处：入射角与偏向角（度）
    const at = (A, glass, lambdaNm) => {
      const n = P.cauchy(lambdaNm * 1e-9, glass);
      const a = A * DEG;
      return { i1: Math.round((P.minimumDeviationIncidence(a, n) / DEG) * 100) / 100, tele: Math.round((P.minimumDeviation(a, n) / DEG) * 100) / 100 };
    };
    const atI1 = (A, glass, lambdaNm, i1) => {
      const n = P.cauchy(lambdaNm * 1e-9, glass);
      return { i1, tele: Math.round((P.deviation(A * DEG, n, i1 * DEG) / DEG) * 100) / 100 };
    };
    return [
      { id: 'sodium', name: '钠灯双线', desc: '火石玻璃 + 钠灯 + 0.01 mm 狭缝 + 40× 目镜：D₂（589.0 nm）与 D₁（589.6 nm）两条黄线清晰分开。', apply: (e) => e._set({ A: 60, glass: 'flint', lamp: 'sodium', slit: 0.01, mag: 40, rate: 1, ...at(60, 'flint', 589.3) }) },
      { id: 'hydrogen', name: '氢巴尔末线', desc: '冕牌玻璃 + 氢灯：Hα 656.3 nm（红）、Hβ 486.1 nm（青）、Hγ 434.0 nm（蓝）、Hδ 410.2 nm（紫）依次排开。', apply: (e) => e._set({ A: 60, glass: 'crown', lamp: 'hydrogen', slit: 0.05, mag: 4, rate: 1, ...at(60, 'crown', 486.1) }) },
      { id: 'mercury', name: '汞灯', desc: '汞灯的 404.7 / 435.8 / 546.1 / 577.0 nm 四条谱线：紫、蓝、绿、黄，波长越短偏向角越大。', apply: (e) => e._set({ A: 60, glass: 'crown', lamp: 'mercury', slit: 0.05, mag: 4, rate: 1, ...at(60, 'crown', 546.1) }) },
      { id: 'minDev', name: '最小偏向角测量', desc: '入射角故意偏离最小偏向角（55°）：转动载物台并重新对准谱线，找出偏向角不再变化的那一点。', apply: (e) => e._set({ A: 60, glass: 'crown', lamp: 'sodium', slit: 0.05, mag: 8, rate: 1, ...atI1(60, 'crown', 589.3, 55) }) },
      { id: 'white', name: '白炽灯连续光谱', desc: '白炽灯发出连续谱：经棱镜后展开成一条从红到紫的彩色光带，蓝端明显比红端暗。', apply: (e) => e._set({ A: 60, glass: 'flint', lamp: 'incandescent', slit: 0.05, mag: 4, rate: 1, ...at(60, 'flint', 550) }) },
      { id: 'tir', name: '全反射', desc: '入射角 22° 小于全反射上限 27.9°：光线在第二面上被完全反射，不能从棱镜出射。', apply: (e) => e._set({ A: 60, glass: 'crown', lamp: 'sodium', slit: 0.05, mag: 8, rate: 1, i1: 22, tele: 40 }) },
    ];
  }

  defineActions() {
    return [
      { id: 'seek', label: '自动寻找最小偏向角', primary: true, hint: '自动转动载物台，直到偏向角达到最小值', run: (e) => e.startSeek() },
      { id: 'record', label: '记录谱线位置', hint: '把十字丝附近的谱线波长与望远镜读数记入测量表', run: (e) => e.recordLine() },
      { id: 'scan', label: '自动扫描光谱', hint: '望远镜匀速扫过色散光束，记录光强随转角的分布', run: (e) => e.toggleScan() },
      { id: 'align', label: '望远镜对准亮线', hint: '把望远镜转到当前最强谱线的出射方向', run: (e) => e.alignTelescope() },
      { id: 'clear', label: '清除测量数据', run: (e) => e.clearData() },
    ];
  }

  // ------------------------------------------------------------------ 教学数据
  defineTasks() {
    return [
      {
        id: 'minDev',
        title: '测量最小偏向角并反推折射率',
        prompt: '把入射角调到最小偏向角处（偏差小于 1°），并让望远镜对准参考谱线；由读出的偏向角 δ 用 n = sin((A+δ)/2)/sin(A/2) 反推折射率，与真实值的偏差须小于 1%。',
        hint: '点击"自动寻找最小偏向角"可自动到位；再用"望远镜对准亮线"或直接拖拽望远镜把谱线调到十字丝上。',
        explain: '最小偏向角处光路对称（i₁ = i₂），偏向角对入射角的一阶导数为零，因此测量对入射角的微小误差不敏感——这正是分光计测量折射率精度高的原因。',
        check: (e) => {
          const q = e.params;
          const A = q.A * DEG;
          const lam = P.referenceWavelength(P.lampById(q.lamp));
          const n = P.cauchy(lam, q.glass);
          const i1 = e.s(S_I1);
          const phi = e.s(S_TEL);
          const i1m = P.minimumDeviationIncidence(A, n);
          const delta = P.deviation(A, n, i1);
          const near = Math.abs(i1 - i1m) < 1 * DEG;
          const aligned = Number.isFinite(delta) && Math.abs(phi - delta) < 0.15 * DEG;
          const nM = P.refractiveIndexFromMinDev(A, phi);
          const dev = Math.abs(nM / n - 1);
          return {
            done: near && aligned && dev < 0.01,
            progress: (near ? 0.4 : 0) + (aligned ? 0.3 : 0) + (dev < 0.01 ? 0.3 : 0),
            note: !Number.isFinite(delta) ? '光线无法出射（全反射），请增大入射角' : `i₁ = ${(i1 / DEG).toFixed(2)}°（最小偏向角处 ${(i1m / DEG).toFixed(2)}°）· δ = ${(phi / DEG).toFixed(2)}° · n测 = ${nM.toFixed(4)}（真值 ${n.toFixed(4)}，偏差 ${(dev * 100).toFixed(2)}%）`,
          };
        },
      },
      {
        id: 'dispersion',
        title: '测量角色散',
        prompt: '在同一个入射角下，把望远镜分别对准两条波长相差 8 nm 以上的谱线并点击"记录谱线位置"各一次，由 Δφ/Δλ 得到角色散，与理论值比较（偏差小于 5%）。',
        hint: '推荐用氢灯或汞灯（谱线分得开）；记录前先让望远镜稳定，十字丝附近必须有谱线。',
        explain: '角色散 dδ/dλ = (dδ/dn)(dn/dλ) 描述单位波长差对应的偏向角差。棱镜的角色散随波长变化：短波处色散更强（柯西公式中 dn/dλ ∝ −1/λ³）。',
        check: (e) => {
          const recs = e.records();
          let best = null;
          for (let i = 0; i < recs.length; i++) {
            for (let j = i + 1; j < recs.length; j++) {
              const a = recs[i];
              const b = recs[j];
              if (a.glass.id !== b.glass.id || a.lamp.id !== b.lamp.id) continue;
              if (Math.abs(a.i1 - b.i1) > 0.05 * DEG) continue;
              const dLam = b.lambda - a.lambda;
              if (Math.abs(dLam) < 8e-9) continue;
              const meas = (b.phi - a.phi) / dLam;
              const A = e.params.A * DEG;
              const th = (P.deviation(A, P.cauchy(b.lambda, b.glass), b.i1) - P.deviation(A, P.cauchy(a.lambda, a.glass), a.i1)) / dLam;
              const dev = Math.abs(meas / th - 1);
              if (!best || dev < best.dev) best = { dev, meas, th, a, b };
            }
          }
          const pr = Math.min(0.9, recs.length / 2);
          return {
            done: !!best && best.dev < 0.05,
            progress: best ? Math.min(1, 0.9 + 0.1 * (1 - best.dev / 0.05)) : pr,
            note: best
              ? `${(best.a.lambda * 1e9).toFixed(1)} nm 与 ${(best.b.lambda * 1e9).toFixed(1)} nm：实测 ${(best.meas * RAD * 1e-9).toFixed(4)} °/nm，理论 ${(best.th * RAD * 1e-9).toFixed(4)} °/nm，偏差 ${(best.dev * 100).toFixed(2)}%`
              : `已记录 ${recs.length} 条谱线（需要同一入射角下的两条不同谱线）`,
          };
        },
      },
      {
        id: 'symmetry',
        title: '验证最小偏向角时光路对称',
        prompt: '调节入射角，使入射角 i₁ 与出射角 i₂ 相等（偏差小于 1°），并确认此时偏向角就是最小偏向角。',
        hint: '偏向角随入射角先减小后增大；i₁ = i₂ 的那一点就是最小偏向角。',
        explain: '由 dδ/di₁ = 0 可推出 i₁ = i₂：最小偏向角处光线在棱镜内平行于底边，光路左右对称。此时 r₁ = r₂ = A/2。',
        check: (e) => {
          const q = e.params;
          const A = q.A * DEG;
          const lam = P.referenceWavelength(P.lampById(q.lamp));
          const n = P.cauchy(lam, q.glass);
          const i1 = e.s(S_I1);
          const ra = P.refractionAngles(A, n, i1, {});
          const dm = P.minimumDeviation(A, n);
          const d = Math.abs(ra.i1 - ra.i2);
          const atMin = Number.isFinite(ra.delta) && Math.abs(ra.delta - dm) < 0.1 * DEG;
          return {
            done: !ra.tir && d < 1 * DEG && atMin,
            progress: ra.tir ? 0 : Math.max(0, 1 - d / (6 * DEG)),
            note: ra.tir ? '光线无法出射（全反射）' : `i₁ = ${(ra.i1 / DEG).toFixed(2)}°，i₂ = ${(ra.i2 / DEG).toFixed(2)}°，相差 ${(d / DEG).toFixed(2)}° · δ = ${(ra.delta / DEG).toFixed(3)}°（δ_m = ${(dm / DEG).toFixed(3)}°）`,
          };
        },
      },
      {
        id: 'balmer',
        title: '识别氢灯的巴尔末线',
        prompt: '把光源换成氢灯，用望远镜依次找到并记录巴尔末线中的任意三条（656.3 / 486.1 / 434.0 / 410.2 nm）。',
        hint: '氢灯谱线从红到紫依次是 Hα、Hβ、Hγ、Hδ；用"望远镜对准亮线"可以快速跳到最强的那一条。',
        explain: '巴尔末线是氢原子电子从 n ≥ 3 跃迁回 n = 2 时发出的谱线：1/λ = R(1/2² − 1/n²)。棱镜分光计正是靠测量这些谱线的偏向角来研究原子结构的。',
        check: (e) => {
          if (e.params.lamp !== 'hydrogen') return { done: false, progress: 0, note: '请先把光源换成氢灯' };
          const target = [656.3, 486.1, 434.0, 410.2];
          const hit = new Set();
          for (const r of e.records()) {
            if (r.lamp.id !== 'hydrogen') continue;
            for (const t of target) if (Math.abs(r.lambda * 1e9 - t) < 1.5) hit.add(t);
          }
          return { done: hit.size >= 3, progress: Math.min(0.95, hit.size / 3), note: `已识别 ${hit.size} 条巴尔末线（需 3 条）${hit.size ? `：${[...hit].map((v) => v.toFixed(1)).join(' / ')} nm` : ''}` };
        },
      },
      {
        id: 'tir',
        title: '观察全反射',
        prompt: '减小入射角（或增大顶角），使第二面上的入射角 r₂ 超过临界角 θ_c：光线在棱镜内被完全反射，无法出射。',
        hint: '60° 冕牌玻璃棱镜的全反射入射角上限约 27.9°，把入射角调到 25° 以下即可。',
        explain: '光从光密介质射向光疏介质时，若入射角大于临界角 θ_c = arcsin(1/n)，折射光线消失，全部光能被反射回棱镜内部——分光计的棱镜顶角因此不能无限增大。',
        check: (e) => {
          const q = e.params;
          const A = q.A * DEG;
          const lam = P.referenceWavelength(P.lampById(q.lamp));
          const n = P.cauchy(lam, q.glass);
          const i1 = e.s(S_I1);
          const ra = P.refractionAngles(A, n, i1, {});
          const i1c = P.tirIncidenceLimit(A, n);
          const tc = P.criticalAngle(n);
          return {
            done: ra.tir === true,
            progress: ra.tir ? 1 : Number.isFinite(i1c) ? Math.max(0, Math.min(0.9, 1 - (i1 - i1c) / (10 * DEG))) : 0,
            note: ra.tir ? `r₂ = ${(ra.r2 / DEG).toFixed(2)}° > θ_c = ${(tc / DEG).toFixed(2)}°：全反射` : `r₂ = ${(ra.r2 / DEG).toFixed(2)}°，θ_c = ${(tc / DEG).toFixed(2)}°${Number.isFinite(i1c) ? `，全反射上限 i₁ < ${(i1c / DEG).toFixed(2)}°` : ''}`,
          };
        },
      },
      {
        id: 'resolve',
        title: '分辨钠双线',
        prompt: '用钠灯，把狭缝调窄到谱线半高宽小于 0.6 nm，并让望远镜对准双线，目镜里应能看到两条分开的黄线。',
        hint: '点击"钠灯双线"预设可直接到位；也可手动把狭缝调到 0.02 mm 以下、目镜倍率调到 20× 以上。',
        explain: '谱线宽度由狭缝像 w/f 与棱镜口径衍射 λ/b 共同决定。只有当谱线宽度小于两条谱线的波长差（0.6 nm）时，双线才能被分辨开。',
        check: (e) => {
          const q = e.params;
          const A = q.A * DEG;
          const b = P.prismBase(A);
          const slit = e.s(S_SLIT);
          const lam = 589.3e-9;
          const disp = Math.abs(P.angularDispersion(A, P.cauchy(lam, q.glass), lam, q.glass, e.s(S_I1)));
          const dLam = disp > 0 ? P.lineFwhm(slit, lam, b) / disp : Infinity;
          const half = P.FOV_APPARENT / (2 * q.mag);
          const smp = e._samplesFor(e.s(S_I1));
          const na = smp.filter((s) => s.ok && Math.abs(s.lambda * 1e9 - 589.3) < 1);
          const inView = na.length > 0 && na.every((s) => Math.abs(s.delta - e.s(S_TEL)) < half);
          const ok = q.lamp === 'sodium' && dLam < 0.6e-9 && inView;
          return {
            done: ok,
            progress: (q.lamp === 'sodium' ? 0.3 : 0) + (dLam < 0.6e-9 ? 0.4 : 0) + (inView ? 0.3 : 0),
            note: q.lamp !== 'sodium' ? '请先把光源换成钠灯' : `谱线半高宽 Δλ = ${(dLam * 1e9).toFixed(2)} nm（双线间隔 0.6 nm）${inView ? ' · 双线已在视场内' : ' · 请把望远镜对准双线'}`,
          };
        },
      },
    ];
  }

  defineKnowledge() {
    return [
      {
        title: '棱镜的折射与偏向角',
        html: `光线在两个折射面上各折射一次，满足斯涅尔定律，两次折射角之和等于顶角：
        <div class="formula">n·sin i₁ = sin r₁，　n·sin r₂ = sin i₂，　r₁ + r₂ = A</div>
        出射光线相对入射方向转过的角度就是偏向角
        <div class="formula">δ = i₁ + i₂ − A</div>
        其中 i₁、i₂ 是光线与两个折射面法线的夹角。`,
      },
      {
        title: '最小偏向角',
        html: `固定顶角与折射率，偏向角随入射角先减小后增大。当光路对称（i₁ = i₂，棱镜内的光线平行于底边）时偏向角最小：
        <div class="formula">δ<sub>m</sub> = 2·arcsin(n·sin(A/2)) − A</div>
        反过来，由测得的最小偏向角可以求折射率——这就是分光计测折射率的原理：
        <div class="formula">n = sin((A + δ<sub>m</sub>)/2) / sin(A/2)</div>`,
      },
      {
        title: '柯西色散公式',
        html: `玻璃的折射率随波长变化（正常色散：波长越长折射率越小），可用柯西公式近似：
        <div class="formula">n(λ) = A<sub>c</sub> + B<sub>c</sub>/λ²，　dn/dλ = −2B<sub>c</sub>/λ³</div>
        火石玻璃的 B<sub>c</sub> 约为冕牌玻璃的两倍，所以火石玻璃的色散更强、谱线分得更开。`,
      },
      {
        title: '角色散与分辨本领',
        html: `角色散是单位波长差对应的偏向角差：
        <div class="formula">dδ/dλ = (dδ/dn)·(dn/dλ)，　dδ/dn = sin A / (cos r₁·cos i₂)</div>
        棱镜的分辨本领由被照亮的底边长度 b 决定（瑞利判据）：
        <div class="formula">R = b·|dn/dλ|，　Δλ<sub>min</sub> = λ/R</div>
        底边越长、玻璃色散越强，能分辨的波长差越小。`,
      },
      {
        title: '全反射与临界角',
        html: `光从玻璃射向空气时，若入射角超过临界角，折射光线消失：
        <div class="formula">sin θ<sub>c</sub> = 1/n</div>
        在棱镜中，当 r₂ &gt; θ<sub>c</sub> 时光线不能从第二面出射。因此棱镜顶角不能无限增大（n = 1.5 时 A &lt; 2θ<sub>c</sub> ≈ 83.6°），入射角也有下限。`,
      },
      {
        title: '光谱灯与谱线',
        html: `气体放电灯发出线状光谱：氢的巴尔末线 656.3 / 486.1 / 434.0 / 410.2 nm，钠的 D 双线 589.0 / 589.6 nm，汞的 404.7 / 435.8 / 546.1 / 577.0 nm。白炽灯则是连续谱。
        <div class="formula">1/λ = R·(1/2² − 1/n²)（巴尔末线，n = 3, 4, 5, 6）</div>
        谱线的角宽度由狭缝像与棱镜口径衍射共同决定：Δφ ≈ √((w/f)² + (λ/b)²)。`,
      },
    ];
  }

  defineExtensions() {
    return [
      { q: '为什么偏向角会有最小值？', a: '入射角增大时，第一面的折射角 r₁ 增大而第二面的入射角 r₂ 减小，两种效应相互竞争；只有当 i₁ = i₂（光路对称）时两者正好抵消，dδ/di₁ = 0，偏向角取极小值。' },
      { q: '为什么测量最小偏向角比测量任意偏向角更准？', a: '最小偏向角处 dδ/di₁ = 0，入射角的小误差只引起偏向角的二阶小误差，所以反推出的折射率对入射角的误差不敏感。' },
      { q: '狭缝越窄谱线越细，为什么不能无限窄？', a: '谱线宽度是狭缝像 w/f 与衍射 λ/b 的合成。狭缝窄到 w/f 与 λ/b 同量级后，衍射展宽占主导，谱线反而变宽，同时光强也迅速下降。' },
      { q: '钠双线只差 0.6 nm，棱镜能分开吗？', a: '能，但要求底边足够长、狭缝足够窄。火石玻璃棱镜（b = 62 mm）在 589 nm 处的分辨本领约 5400，可分辨的最小波长差约 0.11 nm，远小于 0.6 nm；用 0.01 mm 狭缝时谱线半高宽约 0.3 nm，双线可以分开。' },
      { q: '顶角越大色散越强，为什么不把棱镜做成 90°？', a: '顶角过大时 r₂ 容易超过临界角，光线在第二面全反射而无法出射。n = 1.5 时要求 A < 2θ_c ≈ 83.6°，实际棱镜通常取 60° 左右。' },
      { q: '白炽灯的光谱为什么是连续的？', a: '白炽灯是固体灯丝的热辐射，原子间距很小、能级连续成带，辐射谱是黑体型的连续谱（2800 K 时峰值在红外，蓝端明显比红端暗）。' },
    ];
  }

  defineGraphs() {
    this.plotI1 = new CustomPlot({
      title: '偏向角 δ – 入射角 i₁（曲线：理论 · 圆点：实测）',
      height: 196,
      xLabel: 'i₁ (°)',
      yLabel: 'δ (°)',
      legend: [
        { label: '理论曲线', color: PALETTE.cyan },
        { label: '实测点', color: PALETTE.amber },
        { label: '最小偏向角', color: PALETTE.green },
      ],
      draw: function (g, w, h, e) {
        e._drawDeltaI1(g, w, h, this);
      },
    });
    this.plotLam = new CustomPlot({
      title: '偏向角 δ – 波长 λ（色散曲线 + 谱线）',
      height: 186,
      xLabel: 'λ (nm)',
      yLabel: 'δ (°)',
      legend: [
        { label: '色散曲线', color: PALETTE.cyan },
        { label: '望远镜转角', color: PALETTE.white },
      ],
      draw: function (g, w, h, e) {
        e._drawDeltaLambda(g, w, h, this);
      },
    });
    this.plotScan = new CustomPlot({
      title: '望远镜扫描的谱线强度分布',
      height: 186,
      xLabel: '望远镜转角 φ (°)',
      yLabel: 'I / I₀',
      legend: [
        { label: '理论分布', color: PALETTE.cyan },
        { label: '扫描实测点', color: PALETTE.amber },
      ],
      draw: function (g, w, h, e) {
        e._drawScan(g, w, h, this);
      },
    });
    this.plotDisp = new CustomPlot({
      title: '角色散 |dδ/dλ| – 波长',
      height: 176,
      xLabel: 'λ (nm)',
      yLabel: '°/nm',
      legend: [
        { label: '角色散', color: PALETTE.violet },
        { label: '谱线位置', color: PALETTE.amber },
      ],
      draw: function (g, w, h, e) {
        e._drawDispersion(g, w, h, this);
      },
    });
    this.plotT = new LinePlot({
      title: '目镜光强随时间（十字丝处）',
      window: 20,
      height: 150,
      yLabel: 'I / I₀',
      xLabel: 't (s)',
      yMin: 0,
      series: [{ label: '十字丝光强', color: PALETTE.teal, get: (e) => e.eyeIntensity() }],
    });
    return [this.plotI1, this.plotLam, this.plotScan, this.plotDisp, this.plotT];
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

    // —— 材质（非共享，可随参数改变）——
    this.glassMat = mat.glass.clone();
    this.glassMat.userData.shared = false;
    this.glassMat.opacity = 0.08;
    this.glassMat.envMapIntensity = 0.55;
    this.glassMat.side = THREE.FrontSide;
    this.prismMat = this.glassMat.clone();
    this.prismMat.userData.shared = false;
    this.prismMat.opacity = 0.08;
    this.prismMat.envMapIntensity = 0.55;
    this.prismMat.side = THREE.FrontSide;
    this.lampMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.beamMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false });
    this.beamMidMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.34, blending: THREE.AdditiveBlending, depthWrite: false });
    this.refMat = new THREE.MeshBasicMaterial({ color: 0x9fd8ff, transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending, depthWrite: false });
    // 镜筒：枪灰色金属——比黑阳极氧化亮一档，能从深色台面上分离出来，又不至于被主光打成纯白
    this.tubeMat = this.ctx.mat.darkMetal.clone();
    this.tubeMat.color.setHex(0x343940);
    this.tubeMat.roughness = 0.62;
    this.tubeMat.userData.shared = false;

    this._buildBase();
    this._buildTable();
    this._buildCollimator();
    this._buildLamp();
    this._buildTelescope();
    this._buildMonitor();
    this._buildBeams();
    this._buildLabels();
    this._buildDrag();
    this._updatePrism(this.params.A * DEG);
  }

  /** 底座 + 刻度盘 + 中轴 */
  _buildBase() {
    const { mat } = this.ctx;
    const base = this._mesh(new THREE.CylinderGeometry(BASE_R, BASE_R * 1.04, BASE_T, 72), mat.blackAnodized);
    base.position.y = BASE_T / 2;
    const footGeo = new THREE.CylinderGeometry(0.016, 0.02, 0.012, 20);
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * Math.PI * 2 + 0.5;
      const f = this._mesh(footGeo, mat.steel);
      f.position.set(Math.cos(a) * BASE_R * 0.9, BASE_T + 0.006, Math.sin(a) * BASE_R * 0.9);
    }
    // 刻度盘（暗色、粗糙，避免大面积反光）
    const tex = drawnTexture(drawCircle, { w: 1024, h: 1024, aniso: 8 });
    this.scaleMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.62, metalness: 0.2, envMapIntensity: 0.4 });
    this.scaleMat.userData.shared = false;
    const ring = this._mesh(new THREE.RingGeometry(0.146, BASE_R - 0.002, 96).rotateX(-Math.PI / 2), this.scaleMat, false, true);
    ring.position.y = BASE_T + 0.0012;
    // 中轴
    const h = TABLE_Y - TABLE_T - BASE_T;
    const col = this._mesh(new THREE.CylinderGeometry(0.02, 0.026, h, 32), mat.darkMetal);
    col.position.y = BASE_T + h / 2;
    const nut = this._mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.012, 6), mat.steel);
    nut.position.y = BASE_T + 0.006;
  }

  /** 载物台（可绕竖直轴旋转）+ 棱镜 */
  _buildTable() {
    const { mat } = this.ctx;
    this.tableGroup = new THREE.Group();
    this.root.add(this.tableGroup);
    const table = this._mesh(new THREE.CylinderGeometry(TABLE_R, TABLE_R, TABLE_T, 64), mat.darkMetal, true, true, this.tableGroup);
    table.position.y = TABLE_Y - TABLE_T / 2;
    const screwGeo = new THREE.CylinderGeometry(0.004, 0.004, 0.012, 14);
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * Math.PI * 2 + 1.1;
      const s = this._mesh(screwGeo, mat.steel, true, true, this.tableGroup);
      s.position.set(Math.cos(a) * 0.068, TABLE_Y + 0.006, Math.sin(a) * 0.068);
    }
    // 棱镜（顶角变化时重建几何）
    const geo = prismGeometry(60 * DEG, PRISM_SIDE, PRISM_H);
    this.prismMesh = this._mesh(geo, this.prismMat, false, false, this.tableGroup);
    this.prismEdges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: new THREE.Color(0x8fd8ff).multiplyScalar(0.5) }));
    this.tableGroup.add(this.prismEdges);
  }

  /** 平行光管：物镜、镜筒、狭缝、支柱 */
  _buildCollimator() {
    const { mat } = this.ctx;
    const g = new THREE.Group();
    this.root.add(g);
    const len = COL_R1 - COL_R0;
    const tube = this._mesh(new THREE.CylinderGeometry(0.024, 0.024, len, 36).rotateZ(Math.PI / 2), this.tubeMat, true, true, g);
    tube.position.set(-(COL_R0 + COL_R1) / 2, Y0, 0);
    const ring = this._mesh(new THREE.CylinderGeometry(0.027, 0.027, 0.014, 36).rotateZ(Math.PI / 2), mat.brass, true, true, g);
    ring.position.set(-COL_R0 + 0.007, Y0, 0);
    const lens = this._mesh(new THREE.CylinderGeometry(0.021, 0.021, 0.004, 32).rotateZ(Math.PI / 2), this.glassMat, false, false, g);
    lens.position.set(-COL_R0 + 0.001, Y0, 0);
    // 狭缝盒与两片刀口（刀口在盒与镜筒之间，朝向光源）
    const box = this._mesh(new THREE.BoxGeometry(0.02, 0.07, 0.06), mat.plasticBlack, true, true, g);
    box.position.set(-COL_R1 - 0.016, Y0, 0);
    const jawGeo = new THREE.BoxGeometry(0.003, 0.052, 0.028);
    this.slitA = this._mesh(jawGeo, mat.steel, true, true, g);
    this.slitB = this._mesh(jawGeo, mat.steel, true, true, g);
    this.slitA.position.set(-COL_R1 - 0.0035, Y0, -0.016);
    this.slitB.position.set(-COL_R1 - 0.0035, Y0, 0.016);
    // 狭缝调节旋钮
    const knob = this._mesh(new THREE.CylinderGeometry(0.01, 0.012, 0.02, 24).rotateX(Math.PI / 2), mat.steel, true, true, g);
    knob.position.set(-COL_R1 - 0.016, Y0, 0.04);
    // 支柱
    const ph = Y0 - 0.024;
    const post = this._mesh(new THREE.CylinderGeometry(0.012, 0.012, ph, 20), mat.steel, true, true, g);
    post.position.set(-0.4, ph / 2, 0);
    const clamp = this._mesh(new THREE.BoxGeometry(0.04, 0.03, 0.06), mat.darkMetal, true, true, g);
    clamp.position.set(-0.4, Y0 - 0.03, 0);
    const flange = this._mesh(new THREE.CylinderGeometry(0.036, 0.04, 0.01, 32), mat.darkMetal, true, true, g);
    flange.position.set(-0.4, 0.005, 0);
  }

  /** 光谱灯：灯箱、散热片、出光窗、铭牌、电源线 */
  _buildLamp() {
    const { mat } = this.ctx;
    const g = new THREE.Group();
    g.position.set(LAMP_X, Y0, 0);
    this.root.add(g);
    const housing = this._mesh(new THREE.BoxGeometry(0.12, 0.13, 0.12), mat.darkMetal, true, true, g);
    const finGeo = new THREE.BoxGeometry(0.13, 0.01, 0.006);
    for (let i = 0; i < 6; i++) {
      const fin = this._mesh(finGeo, mat.aluminum, true, true, g);
      fin.position.set(0, 0.045 - i * 0.018, 0.063);
    }
    const nose = this._mesh(new THREE.CylinderGeometry(0.03, 0.034, 0.03, 32).rotateZ(-Math.PI / 2), mat.blackAnodized, true, true, g);
    nose.position.set(0.075, 0, 0);
    const win = this._mesh(new THREE.CircleGeometry(0.024, 32).rotateY(Math.PI / 2), this.lampMat, false, false, g);
    win.position.set(0.0905, 0, 0);
    const handle = this._mesh(new THREE.TorusGeometry(0.03, 0.005, 10, 24, Math.PI), mat.steel, true, true, g);
    handle.position.set(0, 0.065, 0);
    const led = this._mesh(new THREE.SphereGeometry(0.004, 12, 8), mat.glowGreen, false, false, g);
    led.position.set(-0.045, 0.05, 0.0605);
    // 铭牌（随光源变化重绘）
    this.scrLamp = makeScreen(256, 64, 0.1, 0.026);
    this.scrLamp.mesh.position.set(0.01, -0.01, 0.0608);
    g.add(this.scrLamp.mesh);
    // 灯座
    const ph = Y0 - 0.065;
    const post = this._mesh(new THREE.CylinderGeometry(0.014, 0.014, ph, 20), mat.steel, true, true, g);
    post.position.set(0, -0.065 - ph / 2, 0);
    const flange = this._mesh(new THREE.CylinderGeometry(0.04, 0.044, 0.01, 32), mat.darkMetal, true, true, g);
    flange.position.set(0, -Y0 + 0.005, 0);
    // 电源线
    this.root.add(tubeCable([[LAMP_X - 0.06, Y0 - 0.02, 0.03], [LAMP_X - 0.09, 0.06, 0.09], [-0.66, 0.02, 0.22], [-0.62, 0.02, 0.44]], 0.004, mat.rubber, { segments: 60, radial: 8 }));
  }

  /** 望远镜：物镜、镜筒、目镜、调焦旋钮、支臂、支柱、游标 */
  _buildTelescope() {
    const { mat } = this.ctx;
    this.teleGroup = new THREE.Group();
    this.root.add(this.teleGroup);
    const len = TEL_R1 - TEL_R0 - 0.07;
    this.teleMat = this.tubeMat.clone();
    this.teleMat.userData.shared = false;
    const tube = this._mesh(new THREE.CylinderGeometry(0.026, 0.026, len, 36).rotateZ(Math.PI / 2), this.teleMat, true, true, this.teleGroup);
    tube.position.set(TEL_R0 + len / 2, Y0, 0);
    const ring = this._mesh(new THREE.CylinderGeometry(0.029, 0.029, 0.014, 36).rotateZ(Math.PI / 2), mat.brass, true, true, this.teleGroup);
    ring.position.set(TEL_R0 + 0.007, Y0, 0);
    const lens = this._mesh(new THREE.CylinderGeometry(0.023, 0.023, 0.004, 32).rotateZ(Math.PI / 2), this.glassMat, false, false, this.teleGroup);
    lens.position.set(TEL_R0 + 0.001, Y0, 0);
    const eyeTube = this._mesh(new THREE.CylinderGeometry(0.017, 0.021, 0.07, 28).rotateZ(Math.PI / 2), mat.darkMetal, true, true, this.teleGroup);
    eyeTube.position.set(TEL_R1 - 0.035, Y0, 0);
    const cup = this._mesh(new THREE.CylinderGeometry(0.023, 0.019, 0.016, 28).rotateZ(Math.PI / 2), mat.rubber, true, true, this.teleGroup);
    cup.position.set(TEL_R1 + 0.006, Y0, 0);
    const knob = this._mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.024, 20).rotateX(Math.PI / 2), mat.steel, true, true, this.teleGroup);
    knob.position.set(TEL_R1 - 0.09, Y0, 0.036);
    // 支臂：从中轴连到镜筒
    const armLen = TEL_R0 + 0.02;
    const arm = this._mesh(new THREE.BoxGeometry(armLen, 0.014, 0.036), mat.darkMetal, true, true, this.teleGroup);
    arm.position.set(armLen / 2 - 0.005, Y0 - 0.05, 0);
    const yoke = this._mesh(new THREE.BoxGeometry(0.03, 0.04, 0.05), mat.darkMetal, true, true, this.teleGroup);
    yoke.position.set(TEL_R0 + 0.06, Y0 - 0.036, 0);
    const collar = this._mesh(new THREE.CylinderGeometry(0.03, 0.034, 0.02, 32), mat.blackAnodized, true, true, this.teleGroup);
    collar.position.set(0, Y0 - 0.05, 0);
    // 支柱
    const ph = Y0 - 0.026;
    const post = this._mesh(new THREE.CylinderGeometry(0.012, 0.012, ph, 20), mat.steel, true, true, this.teleGroup);
    post.position.set(0.36, ph / 2, 0);
    const clamp = this._mesh(new THREE.BoxGeometry(0.04, 0.03, 0.06), mat.darkMetal, true, true, this.teleGroup);
    clamp.position.set(0.36, Y0 - 0.032, 0);
    const flange = this._mesh(new THREE.CylinderGeometry(0.034, 0.038, 0.01, 32), mat.darkMetal, true, true, this.teleGroup);
    flange.position.set(0.36, 0.005, 0);
    // 游标与指针
    const vtex = drawnTexture(drawVernier, { w: 256, h: 64 });
    this.vernMat = new THREE.MeshStandardMaterial({ map: vtex, roughness: 0.6, metalness: 0.2, envMapIntensity: 0.4 });
    this.vernMat.userData.shared = false;
    const plate = this._mesh(new THREE.BoxGeometry(0.05, 0.006, 0.024), mat.darkMetal, true, true, this.teleGroup);
    plate.position.set(0.152, BASE_T + 0.011, 0);
    const scale = this._mesh(new THREE.PlaneGeometry(0.046, 0.012).rotateX(-Math.PI / 2), this.vernMat, false, true, this.teleGroup);
    scale.position.set(0.152, BASE_T + 0.0145, 0);
    const ptr = this._mesh(new THREE.BoxGeometry(0.03, 0.0014, 0.0022), mat.glow(0x58dcff, 0.9), false, false, this.teleGroup);
    ptr.position.set(0.172, BASE_T + 0.0152, 0);
  }

  /** 目镜视野显示屏（canvas 纹理实时绘制光谱线） */
  _buildMonitor() {
    const { mat } = this.ctx;
    const g = new THREE.Group();
    g.position.set(MON_X, 0, MON_Z);
    g.rotation.y = 0.45;
    this.root.add(g);
    const box = this._mesh(new THREE.BoxGeometry(0.27, 0.125, 0.05), mat.plasticBlack, true, true, g);
    box.position.set(0, 0.086, 0);
    const stand = this._mesh(new THREE.BoxGeometry(0.06, 0.026, 0.04), mat.darkMetal, true, true, g);
    stand.position.set(0, 0.013, 0);
    const bezel = this._mesh(new THREE.BoxGeometry(0.25, 0.106, 0.004), mat.darkMetal, true, true, g);
    bezel.position.set(0, 0.086, 0.0255);
    this.scrEye = makeScreen(EYE_W, EYE_H, 0.24, 0.1);
    this.scrEye.mesh.position.set(0, 0.086, 0.0282);
    g.add(this.scrEye.mesh);
    // 数据线：显示屏 → 底座
    this.root.add(tubeCable([[MON_X + 0.1, 0.03, MON_Z - 0.02], [-0.3, 0.016, 0.26], [-0.16, 0.016, 0.2], [-0.07, 0.03, 0.13]], 0.0032, mat.rubber, { segments: 56, radial: 8 }));
  }

  /** 光束：入射束、棱镜内束、色散出射束（细长发光圆柱 + 加色混合）、全反射束 */
  _buildBeams() {
    const geo = (r) => new THREE.CylinderGeometry(r, r, 1, 12, 1, true).rotateZ(Math.PI / 2).translate(0.5, 0, 0);
    const gIn = geo(0.0024);
    const gMid = geo(0.002);
    const gOut = geo(0.0017);
    const mk = (g, m) => {
      const b = this._mesh(g, m, false, false);
      b.renderOrder = 3;
      b.frustumCulled = false;
      return b;
    };
    this.bIn = mk(gIn, this.beamMat);
    this.bMid = mk(gMid, this.beamMidMat);
    this.bTir = mk(gMid, this.beamMidMat);
    this.bRef = mk(geo(0.0012), this.refMat);
    this.bOut = [];
    for (let k = 0; k < MAX_BEAMS; k++) {
      const m = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.62, blending: THREE.AdditiveBlending, depthWrite: false });
      const b = mk(gOut, m);
      b.visible = false;
      this.bOut.push(b);
    }
    // 方向箭头（"矢量箭头"显示开关）
    const arrow = (color) => {
      const a = new VectorArrow({ color, radius: 0.0022, headLength: 0.02, headRadius: 0.0065, intensity: 1.25 });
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
    const lampName = () => P.lampById(this.params.lamp).label;
    this.labCol = L.add({ text: () => '平行光管', position: () => world(-0.34, Y0 + 0.045, 0), color: 'white', cls: 'plain', offset: [0, -2] });
    this.labSlit = L.add({ text: () => `狭缝 ${this.params.slit.toFixed(2)} mm`, position: () => world(-COL_R1 - 0.014, Y0 + 0.055, 0), color: 'white', cls: 'plain', offset: [0, -2] });
    this.labLamp = L.add({ text: () => lampName(), position: () => world(LAMP_X, Y0 + 0.1, 0), color: 'amber', offset: [0, -4] });
    this.labPrism = L.add({ text: () => `棱镜 A = ${this.params.A.toFixed(1)}° · ${P.glassById(this.params.glass).label.split(' ')[0]}`, position: () => world(0, TABLE_Y + PRISM_H + 0.02, 0), color: 'cyan', offset: [0, -4] });
    this.labTele = L.add({ text: () => `望远镜 φ = ${(this.s(S_TEL) / DEG).toFixed(2)}°`, position: () => world(Math.cos(this.s(S_TEL)) * 0.34, Y0 + 0.05, -Math.sin(this.s(S_TEL)) * 0.34), color: 'green', offset: [0, -4] });
    this.labDelta = L.add({ text: () => this._deltaText(), position: () => world(0.02, Y0 - 0.03, 0.1), color: 'cyan', cls: 'plain', offset: [0, -2] });
    this.labEye = L.add({ text: () => '目镜视野', position: () => world(MON_X, 0.165, MON_Z), color: 'white', cls: 'plain', offset: [0, -2] });
    this.labTir = L.add({ text: () => (this._tirNow() ? '全反射：光线无法出射' : ''), position: () => world(0.06, Y0 + 0.075, -0.06), color: 'magenta', offset: [0, -4] });
    this._labels.push(this.labCol, this.labSlit, this.labLamp, this.labPrism, this.labTele, this.labDelta, this.labEye, this.labTir);
  }

  _deltaText() {
    const A = this.params.A * DEG;
    const lam = P.referenceWavelength(P.lampById(this.params.lamp));
    const d = P.deviation(A, P.cauchy(lam, this.params.glass), this.s(S_I1));
    if (!Number.isFinite(d)) return 'δ = —（全反射）';
    return `δ = ${(d / DEG).toFixed(2)}° · n = ${P.cauchy(lam, this.params.glass).toFixed(4)}`;
  }

  _tirNow() {
    const A = this.params.A * DEG;
    const lam = P.referenceWavelength(P.lampById(this.params.lamp));
    return P.refractionAngles(A, P.cauchy(lam, this.params.glass), this.s(S_I1), {}).tir === true;
  }

  /** 拖拽：望远镜（转角 φ）与载物台（入射角 i₁） */
  _buildDrag() {
    const hitMat = new THREE.MeshBasicMaterial({ visible: false });
    const pause = () => {
      this._wasPaused = this.ctx.app.sim.paused;
      this.ctx.app.sim.paused = true;
    };
    const resume = () => {
      this.ctx.app.sim.paused = this._wasPaused;
      this.ctx.app.ui.syncTransport();
    };
    // ① 望远镜 → 转角 φ
    const hitT = new THREE.Mesh(new THREE.BoxGeometry(TEL_R1 - TEL_R0 + 0.06, 0.1, 0.1), hitMat);
    hitT.position.set((TEL_R0 + TEL_R1) / 2, Y0, 0);
    this.teleGroup.add(hitT);
    this.ctx.drag.add(hitT, {
      plane: this._dragPlane,
      keepOffset: false,
      onStart: (pt) => {
        pause();
        this._dragV0 = this.params.tele * DEG;
        this._dragA0 = Math.atan2(-pt.z, pt.x);
      },
      onDrag: (pt) => {
        let d = Math.atan2(-pt.z, pt.x) - this._dragA0;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        this.setParam('tele', (this._dragV0 + d) / DEG);
        this._applyNow();
      },
      onEnd: resume,
      onHover: (on) => this.teleMat.emissive.setScalar(on ? 0.2 : 0),
    });
    // ② 载物台（棱镜）→ 入射角 i₁
    const hitP = new THREE.Mesh(new THREE.CylinderGeometry(TABLE_R, TABLE_R, 0.09, 24), hitMat);
    hitP.position.set(0, TABLE_Y + 0.02, 0);
    this.tableGroup.add(hitP);
    this.ctx.drag.add(hitP, {
      plane: this._dragPlane,
      keepOffset: false,
      onStart: (pt) => {
        pause();
        this._dragV0 = this.params.i1 * DEG;
        this._dragA0 = Math.atan2(-pt.z, pt.x);
      },
      onDrag: (pt) => {
        let d = Math.atan2(-pt.z, pt.x) - this._dragA0;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        this.setParam('i1', (this._dragV0 + d) / DEG);
        this._applyNow();
      },
      onEnd: resume,
    });
  }

  // ------------------------------------------------------------------ 物理
  /** 顶角变化时重建棱镜几何，并把入射点（面 1 的中点）放到转轴上 */
  _updatePrism(A) {
    const key = A.toFixed(4);
    if (key === this._prismKey) return;
    this._prismKey = key;
    const p1 = P.face1Point(A, 0.5, PRISM_SIDE);
    this._p1 = p1;
    const geo = prismGeometry(A, PRISM_SIDE, PRISM_H);
    this.prismMesh.geometry.dispose();
    this.prismMesh.geometry = geo;
    this.prismEdges.geometry.dispose();
    this.prismEdges.geometry = new THREE.EdgesGeometry(geo);
    this.prismMesh.position.set(-p1[0], TABLE_Y, -p1[1]);
    this.prismEdges.position.copy(this.prismMesh.position);
  }

  /** 当前灯各谱线的出射信息（按参数缓存） */
  _samplesFor(i1) {
    const q = this.params;
    const key = `${q.lamp}|${q.glass}|${q.A}|${i1.toFixed(5)}`;
    if (key === this._smpKey) return this._smp;
    const lamp = P.lampById(q.lamp);
    const list = P.dispersedSamples(lamp, q.A * DEG, q.glass, i1, lamp.continuous ? 40 : 0, { side: PRISM_SIDE, face: 0.5, lenIn: 0.3, lenOut: L_OUT });
    let ref = null;
    for (const s of list) {
      s.rgb = P.wavelengthToRGB(s.lambda, [0, 0, 0]);
      if (!ref || s.intensity > ref.intensity) ref = s;
    }
    this._ref = ref;
    this._smpKey = key;
    this._smp = list;
    return list;
  }

  /** 棱镜局部 (u, v) → root 局部坐标（绕转轴转过 rho 角） */
  _toWorld(u, v, out) {
    const c = Math.cos(this._rho);
    const s = Math.sin(this._rho);
    const du = u - this._p1[0];
    const dv = v - this._p1[1];
    return out.set(du * c - dv * s, Y0, du * s + dv * c);
  }

  lampLevel(alpha = 1) {
    const ph = this.s(S_PH, alpha);
    return this.s(S_LAMP, alpha) * (1 + 0.012 * Math.sin(ph) + 0.008 * Math.sin(3 * ph));
  }

  /** 十字丝处的接收强度 */
  eyeIntensity() {
    const q = this.params;
    const i1 = this.s(S_I1);
    const smp = this._samplesFor(i1);
    return P.intensityAt(smp, this.s(S_TEL), this.s(S_SLIT), P.prismBase(q.A * DEG)) * this.lampLevel();
  }

  /** 离十字丝最近、且在视场内的谱线 */
  nearestLine() {
    const q = this.params;
    const phi = this.s(S_TEL);
    const half = P.FOV_APPARENT / (2 * q.mag);
    const smp = this._samplesFor(this.s(S_I1));
    let best = null;
    let bd = Infinity;
    for (const s of smp) {
      if (!s.ok) continue;
      const d = Math.abs(s.delta - phi);
      if (d < bd) {
        bd = d;
        best = s;
      }
    }
    return best && bd <= half ? { sample: best, offset: phi - best.delta } : null;
  }

  /** 光谱扫描的转角范围（覆盖全部谱线的偏向角） */
  scanRange(smp = this._smp) {
    let lo = Infinity;
    let hi = -Infinity;
    for (const s of smp) {
      if (!s.ok) continue;
      if (s.delta < lo) lo = s.delta;
      if (s.delta > hi) hi = s.delta;
    }
    if (!Number.isFinite(lo)) {
      lo = this.s(S_TEL) - 0.05;
      hi = this.s(S_TEL) + 0.05;
    }
    const span = Math.max(2 * DEG, hi - lo + 1.6 * DEG);
    const c = 0.5 * (lo + hi);
    return { lo: Math.max(TELE_MIN * DEG, c - span / 2), hi: Math.min(TELE_MAX * DEG, c + span / 2) };
  }

  /** 已记录的谱线位置 */
  records() {
    const s = this.state;
    const n = Math.min(NP_REC, s[S_NREC]);
    const out = [];
    for (let k = 0; k < n; k++) {
      const o = S_REC + k * REC_STRIDE;
      out.push({ lambda: s[o], phi: s[o + 1], i1: s[o + 2], glass: P.GLASSES[s[o + 3] | 0] || P.GLASSES[0], lamp: P.LAMPS[s[o + 4] | 0] || P.LAMPS[0] });
    }
    return out;
  }

  _initState() {
    const s = this.state;
    const q = this.params;
    s[S_I1] = q.i1 * DEG;
    s[S_TEL] = q.tele * DEG;
    s[S_SLIT] = q.slit * 1e-3;
    s[S_LAMP] = 1;
    s[S_PH] = 0;
    s[S_SCAN] = 0;
    s[S_SEEK] = 0;
    s[S_SCANACC] = 0;
    s[S_NSCAN] = 0;
    for (let k = 0; k < NP_SCAN; k++) {
      s[S_SCANPH + k] = 0;
      s[S_SCANI + k] = 0;
    }
    s[S_NREC] = 0;
    for (let k = 0; k < NP_REC * REC_STRIDE; k++) s[S_REC + k] = 0;
    this._pts = [];
    this._smpKey = '';
    if (this.scrEye) this.scrEye.key = '';
    if (this.scrLamp) this.scrLamp.key = '';
  }

  _afterReset() {
    if (this.scrEye) this.scrEye.key = '';
  }

  _afterRestore() {
    // 回溯后把参数同步回状态，保证界面与画面一致
    const s = this.state;
    const q = this.params;
    const sync = (key, v, lo, hi) => {
      const c = Math.min(hi, Math.max(lo, v));
      if (Math.abs(q[key] - c) > 1e-6) {
        q[key] = c;
        this.ctx.ui?.onParamChanged?.(key, c);
      }
    };
    sync('i1', s[S_I1] / DEG, I1_MIN, I1_MAX);
    sync('tele', s[S_TEL] / DEG, TELE_MIN, TELE_MAX);
    this._smpKey = '';
  }

  onSeek() {
    this._smpKey = '';
  }

  /** 拖拽时仿真暂停：把设定值直接写入状态，画面立即响应 */
  _applyNow() {
    const s = this.state;
    const q = this.params;
    s[S_I1] = q.i1 * DEG;
    s[S_TEL] = q.tele * DEG;
    s[S_SLIT] = q.slit * 1e-3;
    this.prev[S_I1] = s[S_I1];
    this.prev[S_TEL] = s[S_TEL];
    this.prev[S_SLIT] = s[S_SLIT];
    this._smpKey = '';
  }

  _step(h) {
    const s = this.state;
    const q = this.params;
    const hh = h * q.rate;
    const A = q.A * DEG;
    const lam = P.referenceWavelength(P.lampById(q.lamp));
    const nRef = P.cauchy(lam, q.glass);
    // —— 自动寻找最小偏向角 ——
    if (s[S_SEEK] > 0.5) {
      const i1m = P.minimumDeviationIncidence(A, nRef) / DEG;
      if (!Number.isFinite(i1m)) {
        s[S_SEEK] = 0;
        this.ctx.ui?.toast?.('当前顶角过大，棱镜无法出射光线', 'warn', 3200);
      } else {
        const d = i1m - q.i1;
        const v = SEEK_SPEED * hh;
        q.i1 = Math.abs(d) <= v ? i1m : q.i1 + Math.sign(d) * v;
        this._i1Dirty = true;
        if (Math.abs(d) <= v) {
          s[S_SEEK] = 0;
          this.ctx.ui?.toast?.(`已到达最小偏向角：i₁ = ${i1m.toFixed(2)}°，δ_m = ${(P.minimumDeviation(A, nRef) / DEG).toFixed(2)}°`, 'good', 3600);
        }
      }
    }
    // —— 自动扫描光谱（S_SCAN = ±2 预滚到起点，±1 匀速扫描）——
    if (s[S_SCAN] !== 0) {
      const smp = this._samplesFor(s[S_I1]);
      const rng = this.scanRange(smp);
      const dir = s[S_SCAN] > 0 ? 1 : -1;
      const start = dir > 0 ? rng.lo : rng.hi;
      const end = dir > 0 ? rng.hi : rng.lo;
      if (Math.abs(s[S_SCAN]) > 1.5) {
        // 预滚：把望远镜转到扫描起点（等待机械弛豫完成）
        q.tele = start / DEG;
        this._teleDirty = true;
        if (Math.abs(s[S_TEL] - start) < 0.01 * DEG) {
          s[S_SCAN] = dir;
          s[S_SCANACC] = start;
          s[S_NSCAN] = 0;
        }
      } else {
        const speed = (rng.hi - rng.lo) / 6;
        let phi = q.tele * DEG + dir * speed * hh;
        let done = false;
        if ((dir > 0 && phi >= end) || (dir < 0 && phi <= end)) {
          phi = end;
          done = true;
        }
        q.tele = phi / DEG;
        this._teleDirty = true;
        // 扫描期间望远镜直接跟随（无弛豫滞后），保证记录的转角与光强一一对应
        s[S_TEL] = phi;
        if (Math.abs(phi - s[S_SCANACC]) >= (rng.hi - rng.lo) / NP_SCAN) {
          s[S_SCANACC] = phi;
          const k = s[S_NSCAN] % NP_SCAN;
          s[S_SCANPH + k] = phi;
          s[S_SCANI + k] = P.intensityAt(smp, phi, s[S_SLIT], P.prismBase(A));
          s[S_NSCAN] += 1;
        }
        if (done) {
          s[S_SCAN] = 0;
          this.ctx.ui?.toast?.(`光谱扫描完成：共记录 ${Math.min(NP_SCAN, s[S_NSCAN])} 个点`, 'good', 3000);
        }
      }
    }
    // —— 机械弛豫 ——
    s[S_I1] = P.relax(s[S_I1], q.i1 * DEG, TAU_TABLE, hh);
    s[S_TEL] = P.relax(s[S_TEL], q.tele * DEG, TAU_TEL, hh);
    s[S_SLIT] = P.relax(s[S_SLIT], q.slit * 1e-3, TAU_SLIT, hh);
    s[S_LAMP] = P.relax(s[S_LAMP], 1, TAU_LAMP, hh);
    s[S_PH] += 2 * Math.PI * 6.3 * hh;
    if (s[S_PH] > 2 * Math.PI * 1000) s[S_PH] -= 2 * Math.PI * 1000;
    // —— 自动记录 (i₁, δ) 实测点：望远镜对准参考谱线且机械件稳定 ——
    const dRef = P.deviation(A, nRef, s[S_I1]);
    if (Number.isFinite(dRef) && Math.abs(s[S_TEL] - dRef) < 0.03 * DEG && Math.abs(s[S_I1] - q.i1 * DEG) < 0.02 * DEG && Math.abs(s[S_TEL] - q.tele * DEG) < 0.02 * DEG) {
      const last = this._pts[this._pts.length - 1];
      if (!last || Math.abs(last.i1 - s[S_I1]) > 0.3 * DEG) {
        this._pts.push({ i1: s[S_I1], delta: s[S_TEL] });
        if (this._pts.length > 240) this._pts.shift();
      }
    }
  }

  // ------------------------------------------------------------------ 操作
  startSeek() {
    const s = this.state;
    s[S_SCAN] = 0;
    s[S_SEEK] = 1;
    this.ctx.ui?.toast?.('开始寻找最小偏向角：载物台自动转动…', 'info', 2600);
  }

  toggleScan() {
    const s = this.state;
    if (s[S_SCAN] !== 0) {
      s[S_SCAN] = 0;
      this.ctx.ui?.toast?.('已停止光谱扫描', 'info', 1800);
      return;
    }
    const smp = this._samplesFor(s[S_I1]);
    if (!smp.some((x) => x.ok)) {
      this.ctx.ui?.toast?.('当前光线无法出射（全反射），无法扫描光谱', 'warn', 3200);
      return;
    }
    const rng = this.scanRange(smp);
    const phi = this.params.tele * DEG;
    const dir = phi < 0.5 * (rng.lo + rng.hi) ? 1 : -1;
    s[S_SCAN] = dir * 2; // 预滚：先转到扫描起点
    s[S_SCANACC] = dir > 0 ? rng.lo : rng.hi;
    s[S_NSCAN] = 0;
    this.ctx.ui?.toast?.(`开始扫描光谱：望远镜从 ${(rng.lo / DEG).toFixed(2)}° 扫到 ${(rng.hi / DEG).toFixed(2)}°`, 'info', 3000);
  }

  alignTelescope() {
    const smp = this._samplesFor(this.s(S_I1));
    let best = null;
    for (const x of smp) if (x.ok && (!best || x.intensity > best.intensity)) best = x;
    if (!best) {
      this.ctx.ui?.toast?.('当前没有可出射的谱线（全反射）', 'warn', 3000);
      return;
    }
    this.setParam('tele', best.delta / DEG);
    this.ctx.ui?.toast?.(`望远镜已对准 ${best.name}（${(best.lambda * 1e9).toFixed(1)} nm）`, 'info', 2600);
  }

  recordLine() {
    const s = this.state;
    const q = this.params;
    if (Math.abs(s[S_TEL] - q.tele * DEG) > 0.02 * DEG) {
      this.ctx.ui?.toast?.('望远镜尚未稳定，请稍候再记录', 'warn', 2400);
      return;
    }
    const near = this.nearestLine();
    if (!near) {
      this.ctx.ui?.toast?.('十字丝附近没有谱线：请先转动望远镜对准一条谱线', 'warn', 3200);
      return;
    }
    const smp = near.sample;
    const Q = 0.002 * DEG; // 目镜分划的读数分辨率
    const reading = Math.round(smp.delta / Q) * Q;
    const gi = P.glassIndex(q.glass);
    const li = P.lampIndex(q.lamp);
    // 同一谱线重复记录时覆盖旧值
    let slot = -1;
    for (let k = 0; k < Math.min(NP_REC, s[S_NREC]); k++) {
      const o = S_REC + k * REC_STRIDE;
      if (Math.abs(s[o] - smp.lambda) < 1e-10 && s[o + 3] === gi && s[o + 4] === li) slot = k;
    }
    if (slot < 0) {
      slot = s[S_NREC] % NP_REC;
      s[S_NREC] += 1;
    }
    const o = S_REC + slot * REC_STRIDE;
    s[o] = smp.lambda;
    s[o + 1] = reading;
    s[o + 2] = this.s(S_I1);
    s[o + 3] = gi;
    s[o + 4] = li;
    this.ctx.ui?.toast?.(`已记录：${smp.name} · λ = ${(smp.lambda * 1e9).toFixed(1)} nm · 读数 ${(reading / DEG).toFixed(3)}°`, 'info', 3000);
  }

  clearData() {
    const s = this.state;
    s[S_NSCAN] = 0;
    s[S_NREC] = 0;
    for (let k = 0; k < NP_SCAN; k++) {
      s[S_SCANPH + k] = 0;
      s[S_SCANI + k] = 0;
    }
    for (let k = 0; k < NP_REC * REC_STRIDE; k++) s[S_REC + k] = 0;
    this._pts = [];
    this.ctx.ui?.toast?.('已清除测量数据', 'info', 2000);
  }

  // ------------------------------------------------------------------ 画面同步
  sync(alpha, realDt = 1 / 60) {
    const q = this.params;
    const A = q.A * DEG;
    const hA = A / 2;
    const i1 = this.s(S_I1, alpha);
    const phi = this.s(S_TEL, alpha);
    const slit = this.s(S_SLIT, alpha);
    const lamp = P.lampById(q.lamp);
    const lampLv = this.lampLevel(alpha);
    if (this._i1Dirty) {
      this._i1Dirty = false;
      this.ctx.ui?.onParamChanged?.('i1', q.i1);
    }
    if (this._teleDirty) {
      this._teleDirty = false;
      this.ctx.ui?.onParamChanged?.('tele', q.tele);
    }
    // —— 棱镜与机械件 ——
    this._updatePrism(A);
    this._rho = hA - i1;
    this.tableGroup.rotation.y = i1 - hA;
    this.teleGroup.rotation.y = phi;
    const gap = 0.0014 + slit; // 画面中狭缝的显示宽度（真实狭缝太窄，做了显示放大）
    this.slitA.position.z = -(0.014 + gap / 2);
    this.slitB.position.z = 0.014 + gap / 2;
    // —— 灯（出光窗随光源变色）——
    _c.setRGB(lamp.color[0], lamp.color[1], lamp.color[2], THREE.SRGBColorSpace);
    this.lampMat.color.copy(_c).multiplyScalar(1.5 * lampLv);
    // —— 光束 ——
    const smp = this._samplesFor(i1);
    const ref = this._ref;
    const b = P.prismBase(A);
    this.bIn.visible = true;
    placeAlongX(this.bIn, _a.set(-COL_R0, Y0, 0), _b.set(0, Y0, 0));
    this.beamMat.color.copy(_c).multiplyScalar(0.75 * lampLv);
    if (ref && ref.tr.blocked === false) {
      const p2 = this._toWorld(ref.tr.p2[0], ref.tr.p2[1], _a);
      placeAlongX(this.bMid, _b.set(0, Y0, 0), p2);
      this.bMid.visible = true;
      this.beamMidMat.color.copy(_c).multiplyScalar(0.6 * lampLv);
    } else this.bMid.visible = false;
    // 全反射：棱镜内的反射光线
    if (ref && ref.tr.tir && ref.tr.pTir) {
      const p2 = this._toWorld(ref.tr.p2[0], ref.tr.p2[1], _a);
      const p3 = this._toWorld(ref.tr.pTir[0], ref.tr.pTir[1], _b);
      placeAlongX(this.bTir, p2, p3);
      this.bTir.visible = true;
    } else this.bTir.visible = false;
    // 未偏向的参考方向（入射方向的延长线）
    this.bRef.visible = this.show.trails;
    if (this.show.trails) placeAlongX(this.bRef, _a.set(0, Y0, 0), _b.set(0.3, Y0, 0));
    // 出射色散光束
    const n = smp.length;
    const stride = Math.max(1, Math.ceil(n / MAX_BEAMS));
    const cR = Math.cos(this._rho);
    const sR = Math.sin(this._rho);
    let used = 0;
    for (let k = 0; k < n && used < MAX_BEAMS; k += stride, used++) {
      const s = smp[k];
      const mesh = this.bOut[used];
      if (!s.ok) {
        mesh.visible = false;
        continue;
      }
      const tr = s.tr;
      const p2 = this._toWorld(tr.p2[0], tr.p2[1], _a);
      const wx = tr.dirOut[0] * cR - tr.dirOut[1] * sR;
      const wz = tr.dirOut[0] * sR + tr.dirOut[1] * cR;
      placeAlongX(mesh, p2, _b.set(p2.x + wx * L_OUT, Y0, p2.z + wz * L_OUT));
      mesh.material.color.setRGB(s.rgb[0], s.rgb[1], s.rgb[2], THREE.SRGBColorSpace).multiplyScalar((0.5 + 0.8 * s.intensity) * lampLv);
      mesh.visible = true;
    }
    for (let k = used; k < MAX_BEAMS; k++) this.bOut[k].visible = false;
    // —— 方向箭头 ——
    const av = this.show.vectors;
    if (av) {
      this.arIn.set(_a.set(-0.16, Y0 + 0.016, 0), _b.set(0.07, 0, 0));
      if (ref && ref.ok) {
        const tr = ref.tr;
        const p2 = this._toWorld(tr.p2[0], tr.p2[1], _a);
        const wx = tr.dirOut[0] * cR - tr.dirOut[1] * sR;
        const wz = tr.dirOut[0] * sR + tr.dirOut[1] * cR;
        this.arOut.set(_b.set(p2.x + wx * 0.1, Y0 + 0.016, p2.z + wz * 0.1), _v.set(wx * 0.07, 0, wz * 0.07));
        this.arOut.setColor(_c.setRGB(ref.rgb[0], ref.rgb[1], ref.rgb[2], THREE.SRGBColorSpace), 1.25);
      } else this.arOut.group.visible = false;
    } else for (const a of this._arrows) a.group.visible = false;
    // —— 显示屏（限频重绘）——
    this._scrAcc += realDt;
    if (this._scrAcc > 0.05) {
      this._scrAcc = 0;
      const half = P.FOV_APPARENT / (2 * q.mag);
      const key = `${phi.toFixed(4)}|${i1.toFixed(4)}|${q.lamp}|${q.glass}|${q.A}|${slit.toFixed(5)}|${q.mag}|${Math.round(lampLv * 20)}`;
      paint(this.scrEye, key, (g, w, h) => this._paintEye(g, w, h, smp, phi, half, slit, b, lampLv));
      paint(this.scrLamp, q.lamp, (g, w, h) => drawLampPlate(g, w, h, lamp.label));
    }
    // —— 标签可见性 ——
    const lab = this.show.labels;
    for (const l of this._labels) l.setVisible(lab);
    this.labTir.setVisible(lab && this._tirNow());
  }

  /** 目镜视野：按望远镜转角实时绘制各谱线的像（角度 → 画布横坐标） */
  _paintEye(g, w, h, smp, phi, half, slit, b, lampLv) {
    g.fillStyle = '#02050a';
    g.fillRect(0, 0, w, h);
    const y0 = h * 0.13;
    const y1 = h * 0.87;
    const n = smp.length;
    // 各谱线的角宽度只与狭缝、棱镜口径有关：预先算好，避免逐列重复计算
    const sig = new Float64Array(n);
    for (let k = 0; k < n; k++) sig[k] = P.lineSigma(slit, smp[k].lambda, b);
    for (let x = 0; x < w; x++) {
      const ang = phi + ((x + 0.5) / w - 0.5) * 2 * half;
      let r = 0;
      let gg = 0;
      let bb = 0;
      for (let k = 0; k < n; k++) {
        const s = smp[k];
        if (!s.ok) continue;
        const u = (ang - s.delta) / sig[k];
        if (u > 4.5 || u < -4.5) continue;
        const kk = s.intensity * lampLv * Math.exp(-0.5 * u * u);
        r += s.rgb[0] * kk;
        gg += s.rgb[1] * kk;
        bb += s.rgb[2] * kk;
      }
      if (r + gg + bb < 0.006) continue;
      const R = Math.round(255 * (1 - Math.exp(-1.7 * r)));
      const G = Math.round(255 * (1 - Math.exp(-1.7 * gg)));
      const B = Math.round(255 * (1 - Math.exp(-1.7 * bb)));
      g.fillStyle = `rgb(${R},${G},${B})`;
      g.fillRect(x, y0, 1, y1 - y0);
    }
    // 狭缝像的上下边缘
    const grad = g.createLinearGradient(0, y0, 0, y1);
    grad.addColorStop(0, 'rgba(2,5,10,1)');
    grad.addColorStop(0.14, 'rgba(2,5,10,0)');
    grad.addColorStop(0.86, 'rgba(2,5,10,0)');
    grad.addColorStop(1, 'rgba(2,5,10,1)');
    g.fillStyle = grad;
    g.fillRect(0, y0, w, y1 - y0);
    // 分划：十字丝与刻度
    g.strokeStyle = 'rgba(111,230,255,0.55)';
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(w / 2 + 0.5, y0);
    g.lineTo(w / 2 + 0.5, y1);
    g.stroke();
    g.strokeStyle = 'rgba(207,230,242,0.45)';
    g.lineWidth = 1;
    g.beginPath();
    for (let k = -4; k <= 4; k++) {
      if (k === 0) continue;
      const x = w / 2 + (k / 4) * (w / 2);
      g.moveTo(x + 0.5, y1 - 9);
      g.lineTo(x + 0.5, y1);
    }
    g.moveTo(0, y1 + 0.5);
    g.lineTo(w, y1 + 0.5);
    g.stroke();
    g.strokeStyle = 'rgba(111,230,255,0.3)';
    g.lineWidth = 2;
    g.strokeRect(2, 2, w - 4, h - 4);
  }

  onShowChange(key, v) {
    if (key === 'vectors') for (const a of this._arrows) a.setVisible(v);
    else if (key === 'labels') for (const l of this._labels) l.setVisible(v);
    // 'trails'：未偏向的参考方向线在 sync 中按 this.show.trails 处理
  }

  // ------------------------------------------------------------------ 图像
  _drawDeltaI1(g, w, h, plot) {
    const q = this.params;
    const A = q.A * DEG;
    const lam = P.referenceWavelength(P.lampById(q.lamp));
    const n = P.cauchy(lam, q.glass);
    const i1m = P.minimumDeviationIncidence(A, n);
    const dm = P.minimumDeviation(A, n);
    const xlo = I1_MIN;
    const xhi = I1_MAX;
    const pts = [];
    let ylo = Infinity;
    let yhi = -Infinity;
    for (let k = 0; k <= 240; k++) {
      const i1 = (xlo + ((xhi - xlo) * k) / 240) * DEG;
      const d = P.deviation(A, n, i1);
      if (!Number.isFinite(d)) continue;
      pts.push(i1 / DEG, d / DEG);
      if (d / DEG < ylo) ylo = d / DEG;
      if (d / DEG > yhi) yhi = d / DEG;
    }
    if (!Number.isFinite(ylo)) {
      ylo = 0;
      yhi = 90;
    }
    ylo = Math.max(0, Math.min(ylo, Number.isFinite(dm) ? dm / DEG : ylo) - 2);
    yhi = Math.min(yhi + 2, ylo + 40);
    const R = plot._axes(g, w, h, [xlo, xhi], [ylo, yhi], { xTicks: niceTicks(xlo, xhi, 6), yTicks: niceTicks(ylo, yhi, 4) });
    const X = (v) => R.x0 + (R.pw * (v - xlo)) / (xhi - xlo);
    const Y = (v) => R.y0 + R.ph * (1 - (v - ylo)) / (yhi - ylo);
    g.save();
    g.beginPath();
    g.rect(R.x0, R.y0, R.pw, R.ph);
    g.clip();
    // 全反射区
    const i1c = P.tirIncidenceLimit(A, n);
    if (Number.isFinite(i1c) && i1c / DEG > xlo) {
      g.fillStyle = 'rgba(255,100,100,0.09)';
      g.fillRect(X(xlo), R.y0, X(Math.min(xhi, i1c / DEG)) - X(xlo), R.ph);
    }
    // 理论曲线
    g.strokeStyle = PALETTE.cyan;
    g.lineWidth = 2;
    g.shadowColor = PALETTE.cyan;
    g.shadowBlur = 6;
    g.beginPath();
    for (let k = 0; k < pts.length; k += 2) {
      if (k === 0) g.moveTo(X(pts[k]), Y(pts[k + 1]));
      else g.lineTo(X(pts[k]), Y(pts[k + 1]));
    }
    g.stroke();
    g.shadowBlur = 0;
    // 最小偏向角标记
    if (Number.isFinite(i1m) && Number.isFinite(dm)) {
      g.strokeStyle = PALETTE.green;
      g.setLineDash([3, 3]);
      g.lineWidth = 1.2;
      g.beginPath();
      g.moveTo(X(i1m / DEG), R.y0);
      g.lineTo(X(i1m / DEG), R.y0 + R.ph);
      g.moveTo(R.x0, Y(dm / DEG));
      g.lineTo(X(i1m / DEG), Y(dm / DEG));
      g.stroke();
      g.setLineDash([]);
      g.fillStyle = PALETTE.green;
      g.beginPath();
      g.arc(X(i1m / DEG), Y(dm / DEG), 3, 0, Math.PI * 2);
      g.fill();
    }
    // 实测点
    g.fillStyle = PALETTE.amber;
    for (const p of this._pts) {
      g.beginPath();
      g.arc(X(p.i1 / DEG), Y(p.delta / DEG), 2.2, 0, Math.PI * 2);
      g.fill();
    }
    g.restore();
    // 当前工作点
    const i1 = this.s(S_I1);
    const d = P.deviation(A, n, i1);
    g.save();
    g.strokeStyle = 'rgba(242,251,255,0.35)';
    g.beginPath();
    g.moveTo(X(i1 / DEG), R.y0);
    g.lineTo(X(i1 / DEG), R.y0 + R.ph);
    g.stroke();
    if (Number.isFinite(d)) {
      g.fillStyle = '#fff';
      g.shadowColor = PALETTE.white;
      g.shadowBlur = 8;
      g.beginPath();
      g.arc(X(i1 / DEG), Y(Math.min(yhi, Math.max(ylo, d / DEG))), 3, 0, Math.PI * 2);
      g.fill();
    }
    g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
    g.textBaseline = 'top';
    g.textAlign = 'left';
    g.fillStyle = PALETTE.green;
    if (Number.isFinite(dm)) g.fillText(`δ_m = ${(dm / DEG).toFixed(2)}° @ i₁ = ${(i1m / DEG).toFixed(2)}°`, R.x0 + 4, R.y0 + 3);
    if (Number.isFinite(i1c) && i1c / DEG > xlo) {
      g.fillStyle = 'rgba(255,130,130,0.9)';
      g.textAlign = 'right';
      g.fillText('全反射', R.x0 + R.pw - 4, R.y0 + 3);
    }
    g.restore();
  }

  _drawDeltaLambda(g, w, h, plot) {
    const q = this.params;
    const A = q.A * DEG;
    const i1 = this.s(S_I1);
    const phi = this.s(S_TEL);
    const xlo = 380;
    const xhi = 760;
    const pts = [];
    let ylo = Infinity;
    let yhi = -Infinity;
    for (let k = 0; k <= 160; k++) {
      const l = xlo + ((xhi - xlo) * k) / 160;
      const d = P.deviation(A, P.cauchy(l * 1e-9, q.glass), i1);
      if (!Number.isFinite(d)) continue;
      pts.push(l, d / DEG);
      if (d / DEG < ylo) ylo = d / DEG;
      if (d / DEG > yhi) yhi = d / DEG;
    }
    if (!Number.isFinite(ylo)) {
      ylo = 0;
      yhi = 90;
    }
    const pad = Math.max(0.4, (yhi - ylo) * 0.18);
    ylo -= pad;
    yhi += pad;
    const R = plot._axes(g, w, h, [xlo, xhi], [ylo, yhi], { xTicks: niceTicks(xlo, xhi, 6), yTicks: niceTicks(ylo, yhi, 4) });
    const X = (v) => R.x0 + (R.pw * (v - xlo)) / (xhi - xlo);
    const Y = (v) => R.y0 + R.ph * (1 - (v - ylo)) / (yhi - ylo);
    g.save();
    g.beginPath();
    g.rect(R.x0, R.y0, R.pw, R.ph);
    g.clip();
    // 连续谱：底部色带
    const lamp = P.lampById(q.lamp);
    if (lamp.continuous) {
      for (let x = R.x0; x < R.x0 + R.pw; x += 2) {
        const l = xlo + ((x - R.x0) / R.pw) * (xhi - xlo);
        const c = P.wavelengthToRGB(l * 1e-9, [0, 0, 0]);
        g.fillStyle = `rgb(${Math.round(255 * c[0])},${Math.round(255 * c[1])},${Math.round(255 * c[2])})`;
        g.globalAlpha = 0.55;
        g.fillRect(x, R.y0 + R.ph - 5, 2, 5);
      }
      g.globalAlpha = 1;
    }
    // 色散曲线
    g.strokeStyle = PALETTE.cyan;
    g.lineWidth = 2;
    g.shadowColor = PALETTE.cyan;
    g.shadowBlur = 6;
    g.beginPath();
    for (let k = 0; k < pts.length; k += 2) {
      if (k === 0) g.moveTo(X(pts[k]), Y(pts[k + 1]));
      else g.lineTo(X(pts[k]), Y(pts[k + 1]));
    }
    g.stroke();
    g.shadowBlur = 0;
    // 谱线标记
    for (const s of this._smp) {
      if (!s.ok) continue;
      const x = X(s.lambda * 1e9);
      if (x < R.x0 || x > R.x0 + R.pw) continue;
      g.strokeStyle = `rgb(${Math.round(255 * s.rgb[0])},${Math.round(255 * s.rgb[1])},${Math.round(255 * s.rgb[2])})`;
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(x, Y(s.delta / DEG) - 7);
      g.lineTo(x, Y(s.delta / DEG) + 7);
      g.stroke();
      g.fillStyle = g.strokeStyle;
      g.beginPath();
      g.arc(x, Y(s.delta / DEG), 2.4, 0, Math.PI * 2);
      g.fill();
    }
    // 望远镜转角
    g.strokeStyle = PALETTE.white;
    g.setLineDash([4, 3]);
    g.lineWidth = 1.2;
    g.beginPath();
    g.moveTo(R.x0, Y(phi / DEG));
    g.lineTo(R.x0 + R.pw, Y(phi / DEG));
    g.stroke();
    g.setLineDash([]);
    g.restore();
    g.save();
    g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
    g.textBaseline = 'top';
    g.textAlign = 'right';
    g.fillStyle = PALETTE.white;
    g.fillText(`φ = ${(phi / DEG).toFixed(2)}°`, R.x0 + R.pw - 4, R.y0 + 3);
    g.restore();
  }

  _drawScan(g, w, h, plot) {
    const q = this.params;
    const A = q.A * DEG;
    const i1 = this.s(S_I1);
    const phi = this.s(S_TEL);
    const slit = this.s(S_SLIT);
    const b = P.prismBase(A);
    const smp = this._samplesFor(i1);
    const rng = this.scanRange(smp);
    const xlo = rng.lo / DEG;
    const xhi = rng.hi / DEG;
    let top = 0.05;
    const N = 240;
    const curve = new Float64Array((N + 1) * 2);
    for (let k = 0; k <= N; k++) {
      const a = rng.lo + ((rng.hi - rng.lo) * k) / N;
      const v = P.intensityAt(smp, a, slit, b);
      curve[k * 2] = a / DEG;
      curve[k * 2 + 1] = v;
      if (v > top) top = v;
    }
    const R = plot._axes(g, w, h, [xlo, xhi], [0, top * 1.12], { xTicks: niceTicks(xlo, xhi, 5), yTicks: niceTicks(0, top * 1.12, 3) });
    const X = (v) => R.x0 + (R.pw * (v - xlo)) / (xhi - xlo);
    const Y = (v) => R.y0 + R.ph * (1 - v / (top * 1.12));
    g.save();
    g.beginPath();
    g.rect(R.x0, R.y0, R.pw, R.ph);
    g.clip();
    g.strokeStyle = PALETTE.cyan;
    g.lineWidth = 1.8;
    g.shadowColor = PALETTE.cyan;
    g.shadowBlur = 6;
    g.beginPath();
    for (let k = 0; k <= N; k++) {
      if (k === 0) g.moveTo(X(curve[k * 2]), Y(curve[k * 2 + 1]));
      else g.lineTo(X(curve[k * 2]), Y(curve[k * 2 + 1]));
    }
    g.stroke();
    g.shadowBlur = 0;
    // 扫描实测点
    const s = this.state;
    const n = Math.min(NP_SCAN, s[S_NSCAN]);
    g.fillStyle = PALETTE.amber;
    for (let k = 0; k < n; k++) {
      const a = s[S_SCANPH + k] / DEG;
      if (a < xlo || a > xhi) continue;
      g.beginPath();
      g.arc(X(a), Y(Math.min(top * 1.12, s[S_SCANI + k])), 1.8, 0, Math.PI * 2);
      g.fill();
    }
    // 当前望远镜转角
    g.strokeStyle = 'rgba(242,251,255,0.4)';
    g.beginPath();
    g.moveTo(X(phi / DEG), R.y0);
    g.lineTo(X(phi / DEG), R.y0 + R.ph);
    g.stroke();
    g.restore();
    g.save();
    g.fillStyle = '#fff';
    g.shadowColor = PALETTE.white;
    g.shadowBlur = 8;
    g.beginPath();
    g.arc(X(Math.min(xhi, Math.max(xlo, phi / DEG))), Y(Math.min(top * 1.12, P.intensityAt(smp, phi, slit, b))), 3, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }

  _drawDispersion(g, w, h, plot) {
    const q = this.params;
    const A = q.A * DEG;
    const i1 = this.s(S_I1);
    const xlo = 380;
    const xhi = 760;
    const pts = [];
    let top = 1e-6;
    for (let k = 0; k <= 160; k++) {
      const l = xlo + ((xhi - xlo) * k) / 160;
      const lam = l * 1e-9;
      const v = Math.abs(P.angularDispersion(A, P.cauchy(lam, q.glass), lam, q.glass, i1)) * RAD * 1e-9;
      if (!Number.isFinite(v)) continue;
      pts.push(l, v);
      if (v > top) top = v;
    }
    const R = plot._axes(g, w, h, [xlo, xhi], [0, top * 1.12], { xTicks: niceTicks(xlo, xhi, 6), yTicks: niceTicks(0, top * 1.12, 3) });
    const X = (v) => R.x0 + (R.pw * (v - xlo)) / (xhi - xlo);
    const Y = (v) => R.y0 + R.ph * (1 - v / (top * 1.12));
    g.save();
    g.beginPath();
    g.rect(R.x0, R.y0, R.pw, R.ph);
    g.clip();
    g.strokeStyle = PALETTE.violet;
    g.lineWidth = 2;
    g.shadowColor = PALETTE.violet;
    g.shadowBlur = 6;
    g.beginPath();
    for (let k = 0; k < pts.length; k += 2) {
      if (k === 0) g.moveTo(X(pts[k]), Y(pts[k + 1]));
      else g.lineTo(X(pts[k]), Y(pts[k + 1]));
    }
    g.stroke();
    g.shadowBlur = 0;
    for (const s of this._smp) {
      const l = s.lambda * 1e9;
      if (l < xlo || l > xhi) continue;
      const v = Math.abs(P.angularDispersion(A, s.n, s.lambda, q.glass, i1)) * RAD * 1e-9;
      if (!Number.isFinite(v)) continue;
      g.fillStyle = PALETTE.amber;
      g.beginPath();
      g.arc(X(l), Y(v), 2.4, 0, Math.PI * 2);
      g.fill();
    }
    g.restore();
  }

  // ------------------------------------------------------------------ 读数
  readouts() {
    const q = this.params;
    const A = q.A * DEG;
    const i1 = this.s(S_I1);
    const phi = this.s(S_TEL);
    const slit = this.s(S_SLIT);
    const lamp = P.lampById(q.lamp);
    const lam = P.referenceWavelength(lamp);
    const n = P.cauchy(lam, q.glass);
    const ra = P.refractionAngles(A, n, i1, {});
    const dm = P.minimumDeviation(A, n);
    const b = P.prismBase(A);
    const disp = P.angularDispersion(A, n, lam, q.glass, i1);
    const R = P.resolvingPower(b, lam, q.glass);
    const fwhm = P.lineFwhm(slit, lam, b);
    const dLam = Math.abs(disp) > 0 ? fwhm / Math.abs(disp) : Infinity;
    const near = this.nearestLine();
    const tc = P.criticalAngle(n);
    const fin = (v, d) => (Number.isFinite(v) ? v.toFixed(d) : '—');
    return [
      { label: '入射角 i₁', value: fin(i1 / DEG, 2), unit: '°', tone: 'a' },
      { label: '出射角 i₂', value: ra.tir ? '全反射' : fin(ra.i2 / DEG, 2), unit: ra.tir ? '' : '°', tone: ra.tir ? 'warn' : '' },
      { label: '偏向角 δ', value: fin(ra.delta / DEG, 3), unit: '°', tone: 'a' },
      { label: `折射率 n（${(lam * 1e9).toFixed(1)} nm）`, value: fin(n, 4), unit: '' },
      { label: '最小偏向角 δ_m', value: fin(dm / DEG, 3), unit: '°' },
      { label: '由 δ_m 反推的 n', value: fin(P.refractiveIndexFromMinDev(A, dm), 4), unit: '' },
      { label: '由实测 δ 反推的 n', value: ra.tir ? '—' : fin(P.refractiveIndexFromMinDev(A, ra.delta), 4), unit: '', tone: 'good' },
      { label: '角色散 dδ/dλ', value: fin(disp * RAD * 1e-9, 4), unit: '°/nm', tone: 'b' },
      { label: '分辨本领 R = b·|dn/dλ|', value: fin(R, 0), unit: '' },
      { label: '谱线半高宽 Δλ', value: Number.isFinite(dLam) ? (dLam * 1e9).toFixed(2) : '∞', unit: 'nm' },
      { label: '望远镜转角 φ', value: fin(phi / DEG, 2), unit: '°', tone: 'a' },
      { label: '视场内的谱线波长', value: near ? (near.sample.lambda * 1e9).toFixed(1) : '—', unit: near ? 'nm' : '', tone: near ? 'good' : '' },
      { label: '临界角 θ_c', value: fin(tc / DEG, 2), unit: '°' },
      { label: '狭缝宽度', value: (slit * 1e3).toFixed(3), unit: 'mm' },
      { label: '光源', value: lamp.label, unit: '' },
    ];
  }

  series() {
    const q = this.params;
    const A = q.A * DEG;
    const i1 = this.s(S_I1);
    const phi = this.s(S_TEL);
    const lamp = P.lampById(q.lamp);
    const lam = P.referenceWavelength(lamp);
    const n = P.cauchy(lam, q.glass);
    const ra = P.refractionAngles(A, n, i1, {});
    const b = P.prismBase(A);
    return {
      A_deg: q.A,
      glass: q.glass,
      lamp: q.lamp,
      lambda_nm: lam * 1e9,
      i1_deg: i1 / DEG,
      i2_deg: ra.tir ? NaN : ra.i2 / DEG,
      delta_deg: ra.tir ? NaN : ra.delta / DEG,
      delta_m_deg: P.minimumDeviation(A, n) / DEG,
      n,
      n_from_delta: ra.tir ? NaN : P.refractiveIndexFromMinDev(A, ra.delta),
      ddelta_dlambda_deg_per_nm: P.angularDispersion(A, n, lam, q.glass, i1) * RAD * 1e-9,
      R: P.resolvingPower(b, lam, q.glass),
      phi_deg: phi / DEG,
      slit_mm: this.s(S_SLIT) * 1e3,
      I_eye: this.eyeIntensity(),
    };
  }
}

export function create(ctx) {
  return new SpectrometerExperiment(ctx);
}
