// ============================================================================
// 实验 · 衍射光栅
// 传统教具难以呈现：同一束光被光栅按波长"扇形"展开成各级光谱、缺级现象、
// 级次重叠，以及由衍射角反推光栅常数 / 波长的完整测量过程
//   · 物理内核：src/experiments/grating/physics.js（光栅方程、强度分布、缺级、色散率、分辨本领）
//   · 画面：分光计风格本体（底座 + 刻度盘 + 准直管 + 可转动的载物台与光栅片 + 可转动的望远镜）、
//           光谱灯、弧形观察屏（canvas 纹理实时绘制各级光谱）、目镜视野显示屏（canvas 实时绘制）
// ============================================================================
import * as THREE from 'three';
import { Experiment } from '../../core/experiment.js';
import { LinePlot, CustomPlot, PALETTE, fmtNum, niceTicks } from '../../core/plotting.js';
import { VectorArrow } from '../../core/interact.js';
import { drawnTexture } from '../../core/textures.js';
import { LAB } from '../../core/environment.js';
import { tubeCable, placeAlongX } from '../../core/props.js';
import * as P from './physics.js';

export const meta = {
  id: 'grating',
  name: '衍射光栅',
  en: 'DIFFRACTION GRATING',
  tagline: '光栅方程、缺级、色散率与分辨本领',
};

const DEG = P.DEG;
const RAD = P.RAD;

// —— 器材尺寸（米，root 局部坐标：y = 0 为实验台面）——
const Y0 = 0.165; // 光轴离台面高度
const BASE_R = 0.16; // 底座半径
const BASE_T = 0.022; // 底座厚度
const TABLE_R = 0.07; // 载物台半径
const TABLE_T = 0.012; // 载物台厚度
const TABLE_Y = 0.132; // 载物台顶面高度
const GRAT_H = 0.05; // 光栅片高度
const GRAT_W = 0.036; // 光栅片宽度
const COL_R0 = 0.18; // 准直管物镜端到转轴的距离
const COL_R1 = 0.38; // 准直管狭缝端到转轴的距离
const LAMP_X = -0.5; // 光谱灯中心
const TEL_R0 = 0.18; // 望远镜物镜端到转轴的距离
const TEL_R1 = 0.4; // 望远镜目镜端到转轴的距离
const SCR_R = 0.46; // 弧形观察屏半径
const SCR_H = 0.11; // 观察屏高度
const SCR_PHI0 = -10 * DEG; // 观察屏起始角
const SCR_PHI1 = 75 * DEG; // 观察屏终止角
const MON_X = -0.36; // 目镜视野显示屏位置
const MON_Z = 0.27;
const EYE_W = 384; // 目镜视野画布宽
const EYE_H = 160; // 目镜视野画布高
const ARC_W = 1024; // 观察屏画布宽
const ARC_H = 128; // 观察屏画布高
const MAX_BEAMS = 18; // 衍射光束上限
const N_CONT = 48; // 连续谱采样数
const NP_REC = 10; // 谱线位置记录条数
const REC_STRIDE = 6; // 每条记录：波长、级次、读数、刻线密度、入射角、光源
const TELE_MIN = -75;
const TELE_MAX = 75;
const TI_MIN = -40;
const TI_MAX = 40;
const TAU_TEL = 0.12; // 望远镜转动的时间常数 (s)
const TAU_TI = 0.16; // 载物台转动的时间常数 (s)
const TAU_SLIT = 0.08; // 狭缝调节的时间常数 (s)
const TAU_LAMP = 0.45; // 灯预热的时间常数 (s)
const Q_READ = 0.01 * DEG; // 游标读数分辨率

// —— 状态量索引（Float64Array）——
const S_PHI = 0; // 望远镜实际转角 (rad)
const S_TI = 1; // 载物台（光栅）实际转角 = 入射角 (rad)
const S_SLIT = 2; // 实际狭缝宽度 (m)
const S_LAMP = 3; // 灯亮度（0..1）
const S_PH = 4; // 灯闪烁相位 (rad)
const S_NREC = 5; // 谱线位置记录条数
const S_REC = 6; // 谱线记录（REC_STRIDE 个量一条）
const N_STATE = S_REC + NP_REC * REC_STRIDE;

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Color();

/** 第 m 级谱线的绝对转角 φ = θ_i + θ_m（度）；不可达时返回 NaN */
function phiDeg(m, lambdaNm, lines, thetaIDeg = 0) {
  const ti = thetaIDeg * DEG;
  const th = P.diffractionAngle(m, lambdaNm * 1e-9, 1e-3 / lines, ti);
  return Number.isFinite(th) ? (ti + th) / DEG : NaN;
}

/** 预设用的望远镜转角（度，两位小数，限制在可调范围内） */
function teleOf(m, lambdaNm, lines, thetaIDeg = 0) {
  const v = phiDeg(m, lambdaNm, lines, thetaIDeg);
  const r = Math.round(v * 100) / 100;
  return Math.min(TELE_MAX, Math.max(TELE_MIN, Number.isFinite(r) ? r : 0));
}

/** 自发光小屏：按 key 变化动态重绘 */
function makeScreen(w, h, width, height, gain = 1.25) {
  const tex = drawnTexture(
    (g, cw, ch) => {
      g.fillStyle = '#02060a';
      g.fillRect(0, 0, cw, ch);
    },
    { w, h }
  );
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(gain, gain, gain) }));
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

/** 光栅刻线：细密竖线（示意） */
function drawRulings(g, w, h) {
  g.clearRect(0, 0, w, h);
  g.strokeStyle = 'rgba(150,225,255,0.6)';
  g.lineWidth = 1;
  for (let x = 1.5; x < w; x += 4) {
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x, h);
    g.stroke();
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

export class GratingExperiment extends Experiment {
  constructor(ctx) {
    super(ctx);
    Object.assign(this, meta);
    this.physicsDt = 1 / 240; // 固定步长：机械弛豫稳定
    this.historyInterval = 1 / 30;
    this.sampleInterval = 1 / 60;
    this.camera = { position: [0.56, 1.42, 1.38], target: [0.03, 1.06, 0] };
    this.activePreset = 'hg';
    this._labels = [];
    this._arrows = [];
    this._smp = [];
    this._beams = [];
    this._ref = null;
    this._smpKey = '';
    this._scrAcc = 0;
    this._wasPaused = false;
    this._dragA0 = 0;
    this._dragV0 = 0;
    this._dragPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -(LAB.benchY + Y0));
    this.tips = [
      '拖拽望远镜（或用"望远镜转角 φ"滑块）：目镜视野里的谱线随之左右移动，把谱线调到十字丝上即可读出它的衍射角。',
      '拖拽载物台上的光栅片改变入射角 θ_i：正入射时 ±m 级左右对称，斜入射时不再对称，级次位置整体平移。',
      '点击"记录谱线位置"：把十字丝附近的谱线波长、级次与游标读数记入测量表，用 d = mλ/sinθ 就能反推光栅常数。',
      '把光源换成钠灯：589.0 nm 与 589.6 nm 两条黄线只差 0.6 nm，只有分辨本领 R = m·N 足够大才能分开。',
      '把占空比 a/d 调成 1/2：偶数级全部消失——这就是"缺级"，因为这些级次恰好落在单缝衍射的零点上。',
      '把光源换成白炽灯：连续谱被展开成彩色光带，第 2 级与第 3 级会互相重叠（级次重叠）。',
      '调节"被照亮的狭缝数 N"：主极大变窄，分辨本领 R = m·N 线性提高，能分辨的波长差随之减小。',
    ];
  }

  // ------------------------------------------------------------------ 参数
  defineParams() {
    return [
      { key: 'source', label: '光源', type: 'select', value: 'mercury', options: P.SOURCES.map((s) => ({ value: s.id, label: s.label })), group: '光源 · SOURCE', hint: '线状光谱灯 / 可调激光 / 连续谱 / 未知谱线' },
      { key: 'lambda', label: '激光波长 λ', unit: 'nm', min: 400, max: 700, step: 1, value: 532, group: '光源 · SOURCE', hint: '仅在光源为"可调激光"时生效' },
      { key: 'slit', label: '狭缝宽度', unit: 'mm', min: 0.01, max: 0.3, step: 0.01, value: 0.05, group: '光源 · SOURCE', hint: '决定谱线像的宽度' },
      { key: 'lines', label: '刻线密度', unit: '线/mm', min: 200, max: 1000, step: 10, value: 500, group: '光栅 · GRATING', hint: '光栅常数 d = 1/刻线密度' },
      { key: 'fill', label: '占空比 a/d', type: 'select', value: 1 / 3, options: [{ value: 0.25, label: '1/4（缺 4、8… 级）' }, { value: 1 / 3, label: '1/3（缺 3、6… 级）' }, { value: 0.5, label: '1/2（缺偶数级）' }, { value: 2 / 3, label: '2/3（缺 3、6… 级）' }, { value: 0.2, label: '1/5（缺 5、10… 级）' }], group: '光栅 · GRATING', hint: 'a/d 为简单分数时出现缺级' },
      { key: 'N', label: '被照亮的狭缝数 N', unit: '', min: 100, max: 6000, step: 50, value: 1500, group: '光栅 · GRATING', hint: '分辨本领 R = m·N' },
      { key: 'thetaI', label: '光栅转角（入射角 θ_i）', unit: '°', min: TI_MIN, max: TI_MAX, step: 0.1, value: 0, group: '光路 · RAY', hint: '也可直接拖拽载物台上的光栅片' },
      { key: 'tele', label: '望远镜转角 φ', unit: '°', min: TELE_MIN, max: TELE_MAX, step: 0.01, value: teleOf(1, 546.1, 500, 0), group: '光路 · RAY', hint: '也可直接拖拽望远镜' },
      { key: 'mag', label: '目镜倍率 M', unit: '×', min: 4, max: 40, step: 1, value: 8, group: '显示 · VIEW', hint: '视场半角 = 4°/M' },
      { key: 'rate', label: '时间流速', unit: '×', min: 0.1, max: 4, step: 0.1, value: 1, group: '显示 · VIEW', hint: '机械转动的快慢' },
    ];
  }

  _set(o) {
    for (const [k, v] of Object.entries(o)) this.params[k] = v;
  }

  definePresets() {
    return [
      {
        id: 'hg',
        name: '汞灯 · 测光栅常数',
        desc: '汞灯 + 500 线/mm 光栅：404.7 / 435.8 / 546.1 / 577.0 / 579.1 nm 五条谱线在第 1、2、3 级依次排开；占空比 a/d = 1/3，所以第 3 级恰好缺级。',
        apply: (e) => e._set({ source: 'mercury', lambda: 532, slit: 0.05, lines: 500, fill: 1 / 3, N: 1500, thetaI: 0, tele: teleOf(1, 546.1, 500, 0), mag: 8, rate: 1 }),
      },
      {
        id: 'na',
        name: '钠双线 · 分辨本领',
        desc: '钠灯 + 1000 条被照亮的狭缝：第 1 级的分辨本领 R = m·N = 1000，恰好能分辨 589.0 与 589.6 nm（Δλ = 0.6 nm）；40× 目镜下双线清晰分开。',
        apply: (e) => e._set({ source: 'sodium', lambda: 532, slit: 0.02, lines: 500, fill: 0.25, N: 1000, thetaI: 0, tele: teleOf(1, 589.3, 500, 0), mag: 40, rate: 1 }),
      },
      {
        id: 'laser',
        name: '可调激光 · 多级衍射',
        desc: '532 nm 单色激光 + 300 线/mm 光栅 + 占空比 1/2：第 1、3、5 级明亮，第 2、4 级缺级——偶数级全部落在单缝衍射的零点上。',
        apply: (e) => e._set({ source: 'laser', lambda: 532, slit: 0.05, lines: 300, fill: 0.5, N: 600, thetaI: 0, tele: teleOf(1, 532, 300, 0), mag: 4, rate: 1 }),
      },
      {
        id: 'missing',
        name: '缺级观察',
        desc: '汞灯 + 300 线/mm + 占空比 1/2：望远镜已对准第 2 级（546.1 nm 应在 19.12°），但目镜里一片漆黑——第 2 级是缺级。',
        apply: (e) => e._set({ source: 'mercury', lambda: 532, slit: 0.05, lines: 300, fill: 0.5, N: 1200, thetaI: 0, tele: teleOf(2, 546.1, 300, 0), mag: 8, rate: 1 }),
      },
      {
        id: 'oblique',
        name: '斜入射',
        desc: '把光栅转过 15°：光栅方程 d(sinθ_m − sinθ_i) = mλ 仍然成立，各级谱线整体向一侧平移，±m 级不再对称。',
        apply: (e) => e._set({ source: 'mercury', lambda: 532, slit: 0.05, lines: 500, fill: 0.25, N: 1500, thetaI: 15, tele: teleOf(1, 546.1, 500, 15), mag: 8, rate: 1 }),
      },
      {
        id: 'white',
        name: '连续谱 · 级次重叠',
        desc: '白炽灯的连续谱被展开成彩色光带：第 2 级的红端与第 3 级的蓝端落在同一角度，不同级次互相重叠。',
        apply: (e) => e._set({ source: 'white', lambda: 532, slit: 0.05, lines: 300, fill: 0.25, N: 1200, thetaI: 0, tele: teleOf(1, 550, 300, 0), mag: 4, rate: 1 }),
      },
    ];
  }

  defineActions() {
    return [
      { id: 'record', label: '记录谱线位置', primary: true, hint: '把十字丝附近的谱线波长、级次与游标读数记入测量表', run: (e) => e.recordLine() },
      { id: 'align', label: '望远镜对准亮线', hint: '把望远镜转到当前最亮衍射级次的方向', run: (e) => e.alignTelescope() },
      { id: 'next', label: '跳到下一级', hint: '把望远镜转到参考波长相邻的下一个级次', run: (e) => e.nextOrder() },
      { id: 'zero', label: '光栅转角归零', hint: '把入射角 θ_i 调回 0°（正入射）', run: (e) => e.setParam('thetaI', 0) },
      { id: 'clear', label: '清除测量数据', run: (e) => e.clearData() },
    ];
  }

  // ------------------------------------------------------------------ 教学数据
  defineTasks() {
    return [
      {
        id: 'measureD',
        title: '用已知波长测光栅常数',
        prompt: '用汞灯绿线 546.1 nm：把望远镜分别对准它的第 1 级与第 2 级谱线，各点击一次"记录谱线位置"；由 d = mλ/sinθ 算出的光栅常数与真实值偏差须小于 1%。',
        hint: '正入射（θ_i = 0）时第 1 级在 15.84°、第 2 级在 33.11°（500 线/mm）；拖动望远镜或点"跳到下一级"可以快速到位。',
        explain: '光栅方程 d·sinθ_m = mλ 给出了各级谱线的方向。用已知波长的谱线测出两个级次的衍射角，就能反推光栅常数 d；用两个级次互相校核，可以抵消转台零位误差。',
        check: (e) => {
          const dTrue = 1e-3 / e.params.lines;
          const hit = [];
          for (const r of e.records()) {
            if (r.source.id !== 'mercury' || Math.abs(r.lambda - 546.1e-9) > 1e-10 || r.m === 0) continue;
            if (Math.abs(r.thetaI) > 1e-6) continue;
            const d = P.gratingConstantFromAngle(r.m, r.lambda, r.phi, r.thetaI);
            if (!Number.isFinite(d)) continue;
            hit.push({ m: r.m, d, dev: Math.abs(d / dTrue - 1) });
          }
          const ok = hit.filter((x) => x.dev < 0.01);
          const orders = new Set(ok.map((x) => x.m));
          const best = hit.length ? hit.reduce((p, q) => (q.dev < p.dev ? q : p)) : null;
          return {
            done: orders.size >= 2,
            progress: Math.min(0.95, orders.size / 2),
            note: best ? `已测 ${hit.length} 条：m = ${best.m} → d = ${(best.d * 1e6).toFixed(4)} μm（真值 ${(dTrue * 1e6).toFixed(4)} μm，偏差 ${(best.dev * 100).toFixed(2)}%）· 合格的级次 ${orders.size} / 2` : '尚未记录：请把望远镜对准 546.1 nm 的第 1、2 级并点击"记录谱线位置"',
          };
        },
      },
      {
        id: 'measureLambda',
        title: '用已知 d 测未知谱线波长',
        prompt: '把光源换成"未知谱线"，用已知的光栅常数 d 测出它的波长：把望远镜对准它的任意一个非零级次并记录，由 λ = d·sinθ/m 算出的波长与真值偏差须小于 1%。',
        hint: '在"光源"里选择"未知谱线"，再用"望远镜对准亮线"或"跳到下一级"找到它的谱线，记录后右侧任务卡会给出测量结果。',
        explain: '光栅方程反过来用：已知 d，测出某一级谱线的衍射角 θ_m，就得到 λ = d·sinθ_m/m。光栅光谱仪正是这样把角度标定成波长的。',
        check: (e) => {
          const dTrue = 1e-3 / e.params.lines;
          let best = null;
          for (const r of e.records()) {
            if (r.source.id !== 'unknown' || r.m === 0) continue;
            const lam = P.wavelengthFromAngle(r.m, dTrue, r.phi, r.thetaI);
            if (!Number.isFinite(lam)) continue;
            const dev = Math.abs(lam / r.lambda - 1);
            if (!best || dev < best.dev) best = { m: r.m, lam, dev };
          }
          return {
            done: !!best && best.dev < 0.01,
            progress: best ? Math.min(1, 1 - best.dev) : 0,
            note: best ? `m = ${best.m}：λ测 = ${(best.lam * 1e9).toFixed(2)} nm · 与真值偏差 ${(best.dev * 100).toFixed(2)}%` : '尚未记录：请把光源换成"未知谱线"，对准它的一个级次后点击"记录谱线位置"',
          };
        },
      },
      {
        id: 'resolve',
        title: '验证分辨本领 R = m·N',
        prompt: '用钠灯：调节"被照亮的狭缝数 N"，使第 1 级的分辨本领 R = m·N 恰好等于 λ/Δλ = 589.3/0.6 ≈ 982（偏差小于 5%），并让望远镜对准钠双线。',
        hint: '点击"钠双线 · 分辨本领"预设可直接到位（N = 1000）；也可以手动把 N 调到 950–1000 之间。',
        explain: '光栅的分辨本领 R = λ/Δλ = m·N：级次越高、被照亮的狭缝数越多，主极大越窄，能分辨的波长差越小。钠双线只差 0.6 nm，所以需要 N ≳ 982（m = 1）才能分开。',
        check: (e) => {
          const q = e.params;
          const lam = 589.3e-9;
          const need = lam / 0.6e-9;
          const R1 = P.resolvingPower(1, q.N);
          const dev = Math.abs(R1 / need - 1);
          const phiM = phiDeg(1, 589.3, q.lines, q.thetaI) * DEG;
          const aligned = Number.isFinite(phiM) && Math.abs(e.s(S_PHI) - phiM) < 0.15 * DEG;
          const ok = q.source === 'sodium' && dev < 0.05 && aligned;
          return {
            done: ok,
            progress: (q.source === 'sodium' ? 0.3 : 0) + (dev < 0.05 ? 0.4 : 0) + (aligned ? 0.3 : 0),
            note: q.source !== 'sodium' ? '请先把光源换成钠灯' : `R = m·N = ${R1.toFixed(0)}（需要 ${need.toFixed(0)}，偏差 ${(dev * 100).toFixed(1)}%）· Δλ_min = ${(P.resolutionLimit(lam, 1, q.N) * 1e9).toFixed(3)} nm${aligned ? ' · 已对准双线' : ' · 请把望远镜对准双线'}`,
          };
        },
      },
      {
        id: 'dispersion',
        title: '比较第 1、2 级的色散率',
        prompt: '在同一入射角下，把望远镜对准两条波长相差 8 nm 以上的谱线，在第 1 级与第 2 级各记录一次；由 Δφ/Δλ 得到色散率，与理论值 m/(d·cosθ) 的偏差须小于 5%，并确认第 2 级色散率更大。',
        hint: '推荐用汞灯的 435.8 nm 与 546.1 nm（或 546.1 与 577.0 nm）；注意占空比不要取 1/2，否则第 2 级缺级。',
        explain: '色散率 dθ/dλ = m/(d·cosθ_m)：级次越高、衍射角越大，角色散越强，所以高阶光谱能把波长分得更开——但高阶光谱的强度更弱，而且容易与相邻级次重叠。',
        check: (e) => {
          const recs = e.records();
          const res = [];
          for (let i = 0; i < recs.length; i++) {
            for (let j = 0; j < recs.length; j++) {
              if (i === j) continue;
              const a = recs[i];
              const b = recs[j];
              if (a.m === 0 || a.m !== b.m) continue;
              if (a.lines !== b.lines || Math.abs(a.thetaI - b.thetaI) > 1e-6) continue;
              const dLam = b.lambda - a.lambda;
              if (Math.abs(dLam) < 8e-9) continue;
              const d = 1e-3 / a.lines;
              const thA = P.diffractionAngle(a.m, a.lambda, d, a.thetaI);
              const thB = P.diffractionAngle(b.m, b.lambda, d, b.thetaI);
              if (!Number.isFinite(thA) || !Number.isFinite(thB)) continue;
              const meas = (b.phi - a.phi) / dLam;
              const th = (thB - thA) / dLam;
              if (!(Math.abs(th) > 0)) continue;
              const dev = Math.abs(meas / th - 1);
              const cur = res.find((x) => x.m === a.m);
              if (!cur || dev < cur.dev) res.push({ m: a.m, meas, th, dev, a, b });
            }
          }
          const d1 = res.find((x) => x.m === 1);
          const d2 = res.find((x) => x.m === 2);
          const ok = !!d1 && !!d2 && d1.dev < 0.05 && d2.dev < 0.05 && Math.abs(d2.meas) > Math.abs(d1.meas);
          const f = (x) => (x ? `${(Math.abs(x.meas) * RAD * 1e-9).toFixed(4)} °/nm（理论 ${(Math.abs(x.th) * RAD * 1e-9).toFixed(4)}，偏差 ${(x.dev * 100).toFixed(2)}%）` : '未测');
          return {
            done: ok,
            progress: (d1 ? 0.45 : 0) + (d2 ? 0.45 : 0) + (ok ? 0.1 : 0),
            note: `第 1 级：${f(d1)} · 第 2 级：${f(d2)}`,
          };
        },
      },
      {
        id: 'missing',
        title: '观察缺级',
        prompt: '把占空比调成使某一级消失（如 a/d = 1/2 时偶数级缺级），再把望远镜对准该级次应有的位置：目镜里应当看不到谱线。',
        hint: '点击"缺级观察"预设可直接到位：望远镜已对准 546.1 nm 的第 2 级（19.12°），但那里是单缝衍射的零点。',
        explain: '光栅的每个主极大都被单缝衍射包络调制。当 m·a/d 恰为整数时，该级次落在包络的零点上，强度为零——这就是缺级。它直接证明了"多缝干涉 × 单缝衍射"的图像。',
        check: (e) => {
          const q = e.params;
          const src = P.sourceById(q.source);
          const lam = P.referenceWavelength(src, q.lambda * 1e-9);
          const d = 1e-3 / q.lines;
          const a = q.fill * d;
          const ti = e.s(S_TI);
          const rg = P.orderRange(lam, d, ti);
          const mMiss = P.firstMissingOrder(a, d, rg.max);
          if (!mMiss) return { done: false, progress: 0, note: '当前占空比在可见级次内没有缺级（a/d 不是简单分数或该级次不可达）' };
          const th = P.diffractionAngle(mMiss, lam, d, ti);
          const phiM = ti + th;
          const off = Math.abs(e.s(S_PHI) - phiM);
          const I = e.eyeIntensity();
          const dark = I < 2e-3;
          const ok = off < 0.3 * DEG && dark;
          return {
            done: ok,
            progress: (off < 0.3 * DEG ? 0.5 : 0) + (dark ? 0.5 : 0),
            note: `第 ${mMiss} 级缺级（应在 φ = ${(phiM / DEG).toFixed(2)}°）· 望远镜偏离 ${(off / DEG).toFixed(2)}° · 十字丝处光强 I/I₀ = ${fmtNum(I, 2)}`,
          };
        },
      },
    ];
  }

  defineKnowledge() {
    return [
      {
        title: '光栅方程',
        html: `光栅是大量等间距平行狭缝的集合。相邻两缝发出的光在衍射角 θ 处有光程差 d·sinθ，当它等于波长的整数倍时各缝的光同相叠加，形成主极大：
        <div class="formula">d·(sinθ<sub>m</sub> − sinθ<sub>i</sub>) = mλ，　m = 0, ±1, ±2, …</div>
        其中 d 是光栅常数（相邻狭缝的间距），θ<sub>i</sub> 是入射角。正入射时化为
        <div class="formula">sinθ<sub>m</sub> = mλ/d，　θ<sub>m</sub> = arcsin(mλ/d)</div>
        由光栅方程可知：波长越长、级次越高，衍射角越大；d 越小（刻线越密），光谱展开得越宽。`,
      },
      {
        title: '强度分布与缺级',
        html: `N 条狭缝、缝宽 a 的光栅，其强度分布是"单缝衍射包络"与"N 缝干涉因子"的乘积：
        <div class="formula">I(θ) = I₀·(sinβ/β)²·(sin Nα / sin α)²，　β = π·a·sinθ/λ，　α = π·d·sinθ/λ</div>
        主极大位于 α = mπ。若某个主极大恰好落在单缝零点（β = kπ）上，该级次就会消失——这就是<b>缺级</b>：
        <div class="formula">m·a/d = k（k 为非零整数）　→　第 m 级缺级</div>
        例如 a/d = 1/2 时所有偶数级都缺级；a/d = 1/3 时第 3、6、9… 级缺级。`,
      },
      {
        title: '色散率',
        html: `角色散率描述单位波长差对应的衍射角差，对光栅方程求导即可得到：
        <div class="formula">dθ/dλ = m / (d·cosθ<sub>m</sub>)</div>
        级次越高、衍射角越大，色散率越大（cosθ<sub>m</sub> 越小）；光栅常数 d 越小，色散率也越大。因此高阶光谱能把波长分得更开。`,
      },
      {
        title: '分辨本领',
        html: `主极大的角半宽为 Δθ = λ/(N·d·cosθ<sub>m</sub>)。按瑞利判据，两条谱线刚好能分辨时，它们的角距离等于主极大的半宽，于是
        <div class="formula">R = λ/Δλ = m·N，　Δλ<sub>min</sub> = λ/(m·N)</div>
        可见分辨本领只由级次 m 与被照亮的狭缝数 N 决定，与光栅常数无关。钠双线相差 0.6 nm，在 589 nm 处需要 m·N ≳ 982 才能分开。`,
      },
      {
        title: '级次重叠',
        html: `不同级次的谱线可以落在同一角度：只要 m₁λ₁ = m₂λ₂。例如 600 nm 的第 2 级与 400 nm 的第 3 级完全重合：
        <div class="formula">m₁·λ₁ = m₂·λ₂　→　θ<sub>m₁</sub>(λ₁) = θ<sub>m₂</sub>(λ₂)</div>
        用连续光源（白炽灯）时，第 2 级的红端会与第 3 级的蓝端重叠，高阶光谱因此互相干扰——实际光谱仪常用滤光片或交叉色散来消除重叠。`,
      },
      {
        title: '斜入射与测量方法',
        html: `光栅可以绕竖直轴转动，此时入射角 θ<sub>i</sub> 不为零，光栅方程写成
        <div class="formula">d·(sinθ<sub>m</sub> − sinθ<sub>i</sub>) = mλ</div>
        测量时把望远镜依次对准各级谱线，读出游标刻度盘上的角度 θ<sub>m</sub>，即可由
        <div class="formula">d = mλ/(sinθ<sub>m</sub> − sinθ<sub>i</sub>)，　λ = d·(sinθ<sub>m</sub> − sinθ<sub>i</sub>)/m</div>
        反推光栅常数或未知波长。用两个级次互相校核，可以抵消转台零位误差。`,
      },
    ];
  }

  defineExtensions() {
    return [
      { q: '为什么光栅常数 d 越小，光谱展开得越宽？', a: '由 sinθ_m = mλ/d 可知，d 越小，同样波长差的谱线角距离越大，角色散 dθ/dλ = m/(d·cosθ) 也就越大。所以刻线越密（常见 600–1200 线/mm），光谱仪的色散越强。' },
      { q: '缺级现象说明了什么？', a: '缺级说明光栅的衍射图样是"多缝干涉"与"单缝衍射"两者的乘积：干涉决定主极大的位置，衍射包络决定各级主极大的强弱。缺级正是两者在特定角度上"重合"的结果。' },
      { q: '分辨本领为什么与光栅常数无关？', a: '主极大的角半宽为 λ/(N·d·cosθ)，而相邻波长谱线的角距离为 m·Δλ/(d·cosθ)，两者相除时 d 与 cosθ 都约掉了，只剩下 m·N。所以提高分辨本领只能靠增加被照亮的狭缝数 N（把光栅做宽）或使用更高的级次。' },
      { q: '为什么高阶光谱的强度会变弱？', a: '各级主极大的强度被单缝衍射包络 (sinβ/β)² 调制：级次越高，β 越大，包络值越小（缺级时甚至为零）。所以高阶光谱虽然色散大、分辨高，但亮度明显下降。' },
      { q: '级次重叠有什么实际影响？', a: '用连续光源时，第 m 级的长波端会与第 m+1 级的短波端重叠，使光谱变得混乱。实际光谱仪用滤光片滤掉不需要的级次，或用棱镜 + 光栅的交叉色散把不同级次在另一个方向上分开。' },
      { q: '为什么测量时要读两个游标？', a: '分光计的刻度盘与转轴之间常有偏心误差，两个相差 180° 的游标读数取平均可以抵消这种偏心。用第 1、2 级两个级次互相校核，则可以抵消转台零位误差。' },
    ];
  }

  defineGraphs() {
    this.plotFine = new CustomPlot({
      title: '主极大附近的精细结构 I(θ)',
      xLabel: 'φ (°)',
      yLabel: 'I / I₀',
      height: 176,
      legend: [
        { label: '光栅衍射图样', color: PALETTE.cyan },
        { label: '单缝包络', color: PALETTE.amber },
      ],
      draw: function (g, w, h, e) {
        e._drawFine(g, w, h, this);
      },
    });
    this.plotOrders = new CustomPlot({
      title: '各级谱线位置 θ_m – 波长 λ',
      xLabel: 'λ (nm)',
      yLabel: 'θ (°)',
      height: 186,
      legend: [
        { label: 'm = 1', color: PALETTE.cyan },
        { label: 'm = 2', color: PALETTE.amber },
        { label: 'm = 3', color: PALETTE.green },
        { label: '望远镜', color: PALETTE.white },
      ],
      draw: function (g, w, h, e) {
        e._drawOrders(g, w, h, this);
      },
    });
    this.plotDisp = new CustomPlot({
      title: '色散率 dθ/dλ – 波长（第 1、2 级）',
      xLabel: 'λ (nm)',
      yLabel: '°/nm',
      height: 176,
      legend: [
        { label: '第 1 级', color: PALETTE.cyan },
        { label: '第 2 级', color: PALETTE.amber },
      ],
      draw: function (g, w, h, e) {
        e._drawDispersion(g, w, h, this);
      },
    });
    this.plotEnv = new CustomPlot({
      title: '单缝包络与缺级（I/I₀ – φ）',
      xLabel: 'φ (°)',
      yLabel: 'I / I₀',
      height: 186,
      legend: [
        { label: '单缝包络', color: PALETTE.cyan },
        { label: '各级主极大', color: PALETTE.amber },
        { label: '缺级', color: PALETTE.red },
      ],
      draw: function (g, w, h, e) {
        e._drawEnvelope(g, w, h, this);
      },
    });
    const plotT = new LinePlot({
      title: '十字丝处的光强随时间',
      window: 20,
      yLabel: 'I / I₀',
      xLabel: 't (s)',
      height: 150,
      yMin: 0,
      series: [{ label: '十字丝光强', color: PALETTE.teal, get: (e) => e.eyeIntensity() }],
    });
    return [this.plotFine, this.plotOrders, this.plotDisp, this.plotEnv, plotT];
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
    this.lampMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.beamMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false });
    this.zeroMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.42, blending: THREE.AdditiveBlending, depthWrite: false });
    this.refMat = new THREE.MeshBasicMaterial({ color: 0x9fd8ff, transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending, depthWrite: false });
    // 镜筒：枪灰色金属——比黑阳极氧化亮一档，能从深色台面上分离出来，又不至于被主光打成纯白
    this.tubeMat = mat.darkMetal.clone();
    this.tubeMat.color.setHex(0x343940);
    this.tubeMat.roughness = 0.62;
    this.tubeMat.userData.shared = false;

    this._buildBase();
    this._buildTable();
    this._buildCollimator();
    this._buildLamp();
    this._buildTelescope();
    this._buildScreen();
    this._buildMonitor();
    this._buildBeams();
    this._buildLabels();
    this._buildDrag();
  }

  /** 底座 + 刻度盘 + 中轴 */
  _buildBase() {
    const { mat } = this.ctx;
    const base = this._mesh(new THREE.CylinderGeometry(BASE_R, BASE_R * 1.04, BASE_T, 72), mat.darkMetal);
    base.position.y = BASE_T / 2;
    const footGeo = new THREE.CylinderGeometry(0.014, 0.018, 0.012, 20);
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * Math.PI * 2 + 0.5;
      const f = this._mesh(footGeo, mat.steel);
      f.position.set(Math.cos(a) * BASE_R * 0.9, BASE_T + 0.006, Math.sin(a) * BASE_R * 0.9);
    }
    // 刻度盘（暗色、粗糙，避免大面积反光）
    const tex = drawnTexture(drawCircle, { w: 1024, h: 1024, aniso: 8 });
    this.scaleMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.62, metalness: 0.2, envMapIntensity: 0.4 });
    this.scaleMat.userData.shared = false;
    const ring = this._mesh(new THREE.RingGeometry(0.128, BASE_R - 0.002, 96).rotateX(-Math.PI / 2), this.scaleMat, false, true);
    ring.position.y = BASE_T + 0.0012;
    // 中轴
    const h = TABLE_Y - TABLE_T - BASE_T;
    const col = this._mesh(new THREE.CylinderGeometry(0.018, 0.024, h, 32), mat.darkMetal);
    col.position.y = BASE_T + h / 2;
    const nut = this._mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.012, 6), mat.steel);
    nut.position.y = BASE_T + 0.006;
  }

  /** 载物台（可绕竖直轴旋转）+ 光栅片夹 + 指针 */
  _buildTable() {
    const { mat } = this.ctx;
    this.tableGroup = new THREE.Group();
    this.root.add(this.tableGroup);
    const table = this._mesh(new THREE.CylinderGeometry(TABLE_R, TABLE_R, TABLE_T, 64), mat.darkMetal, true, true, this.tableGroup);
    table.position.y = TABLE_Y - TABLE_T / 2;
    const rim = this._mesh(new THREE.TorusGeometry(TABLE_R, 0.0028, 10, 72).rotateX(Math.PI / 2), mat.steel, false, false, this.tableGroup);
    rim.position.y = TABLE_Y - TABLE_T / 2;
    const screwGeo = new THREE.CylinderGeometry(0.0036, 0.0036, 0.01, 14);
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * Math.PI * 2 + 1.1;
      const s = this._mesh(screwGeo, mat.steel, true, true, this.tableGroup);
      s.position.set(Math.cos(a) * 0.06, TABLE_Y + 0.005, Math.sin(a) * 0.06);
    }
    // 光栅片：玻璃薄片 + 刻线 + 黄铜边框
    const plate = this._mesh(new THREE.BoxGeometry(0.002, GRAT_H, GRAT_W), this.glassMat, false, false, this.tableGroup);
    plate.position.set(0, Y0, 0);
    plate.renderOrder = 1;
    const ruleTex = drawnTexture(drawRulings, { w: 256, h: 64 });
    this.ruleMat = new THREE.MeshBasicMaterial({ map: ruleTex, transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    const rulings = this._mesh(new THREE.PlaneGeometry(GRAT_W, GRAT_H).rotateY(Math.PI / 2), this.ruleMat, false, false, this.tableGroup);
    rulings.position.set(0.0014, Y0, 0);
    rulings.renderOrder = 2;
    const barGeo = new THREE.BoxGeometry(0.005, 0.004, GRAT_W + 0.01);
    for (const sy of [-1, 1]) {
      const b = this._mesh(barGeo, mat.brass, true, true, this.tableGroup);
      b.position.set(0, Y0 + sy * (GRAT_H / 2 + 0.002), 0);
    }
    const sideGeo = new THREE.BoxGeometry(0.005, GRAT_H + 0.008, 0.004);
    for (const sz of [-1, 1]) {
      const b = this._mesh(sideGeo, mat.brass, true, true, this.tableGroup);
      b.position.set(0, Y0, sz * (GRAT_W / 2 + 0.002));
    }
    const foot = this._mesh(new THREE.BoxGeometry(0.016, Y0 - GRAT_H / 2 - TABLE_Y, 0.02), mat.brass, true, true, this.tableGroup);
    foot.position.set(0, (Y0 - GRAT_H / 2 + TABLE_Y) / 2, 0);
    // 指针：随载物台转动，指向底座刻度盘
    const arm = this._mesh(new THREE.BoxGeometry(0.1, 0.0022, 0.004), mat.darkMetal, false, false, this.tableGroup);
    arm.position.set(0.098, BASE_T + 0.008, 0);
    const ptr = this._mesh(new THREE.BoxGeometry(0.026, 0.0014, 0.0022), mat.glow(0x58dcff, 0.9), false, false, this.tableGroup);
    ptr.position.set(0.146, BASE_T + 0.0096, 0);
  }

  /** 准直管：物镜、镜筒、狭缝、支柱 */
  _buildCollimator() {
    const { mat } = this.ctx;
    const g = new THREE.Group();
    this.root.add(g);
    const len = COL_R1 - COL_R0;
    const tube = this._mesh(new THREE.CylinderGeometry(0.022, 0.022, len, 36).rotateZ(Math.PI / 2), this.tubeMat, true, true, g);
    tube.position.set(-(COL_R0 + COL_R1) / 2, Y0, 0);
    const ring = this._mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.014, 36).rotateZ(Math.PI / 2), mat.brass, true, true, g);
    ring.position.set(-COL_R0 + 0.007, Y0, 0);
    const lens = this._mesh(new THREE.CylinderGeometry(0.019, 0.019, 0.004, 32).rotateZ(Math.PI / 2), this.glassMat, false, false, g);
    lens.position.set(-COL_R0 + 0.001, Y0, 0);
    // 狭缝盒与两片刀口（刀口在盒与镜筒之间，朝向光源）
    const box = this._mesh(new THREE.BoxGeometry(0.02, 0.064, 0.056), mat.plasticBlack, true, true, g);
    box.position.set(-COL_R1 - 0.016, Y0, 0);
    const jawGeo = new THREE.BoxGeometry(0.003, 0.048, 0.026);
    this.slitA = this._mesh(jawGeo, mat.steel, true, true, g);
    this.slitB = this._mesh(jawGeo, mat.steel, true, true, g);
    this.slitA.position.set(-COL_R1 - 0.0035, Y0, -0.014);
    this.slitB.position.set(-COL_R1 - 0.0035, Y0, 0.014);
    const knob = this._mesh(new THREE.CylinderGeometry(0.009, 0.011, 0.02, 24).rotateX(Math.PI / 2), mat.steel, true, true, g);
    knob.position.set(-COL_R1 - 0.016, Y0, 0.038);
    // 支柱
    const ph = Y0 - 0.022;
    const post = this._mesh(new THREE.CylinderGeometry(0.011, 0.011, ph, 20), mat.steel, true, true, g);
    post.position.set(-0.3, ph / 2, 0);
    const clamp = this._mesh(new THREE.BoxGeometry(0.038, 0.028, 0.056), mat.darkMetal, true, true, g);
    clamp.position.set(-0.3, Y0 - 0.028, 0);
    const flange = this._mesh(new THREE.CylinderGeometry(0.034, 0.038, 0.01, 32), mat.darkMetal, true, true, g);
    flange.position.set(-0.3, 0.005, 0);
  }

  /** 光谱灯：灯箱、散热片、出光窗、铭牌、电源线 */
  _buildLamp() {
    const { mat } = this.ctx;
    const g = new THREE.Group();
    g.position.set(LAMP_X, Y0, 0);
    this.root.add(g);
    const housing = this._mesh(new THREE.BoxGeometry(0.11, 0.12, 0.11), mat.darkMetal, true, true, g);
    const finGeo = new THREE.BoxGeometry(0.12, 0.009, 0.006);
    for (let i = 0; i < 6; i++) {
      const fin = this._mesh(finGeo, mat.aluminum, true, true, g);
      fin.position.set(0, 0.042 - i * 0.017, 0.058);
    }
    const nose = this._mesh(new THREE.CylinderGeometry(0.028, 0.032, 0.028, 32).rotateZ(-Math.PI / 2), mat.blackAnodized, true, true, g);
    nose.position.set(0.069, 0, 0);
    const win = this._mesh(new THREE.CircleGeometry(0.022, 32).rotateY(Math.PI / 2), this.lampMat, false, false, g);
    win.position.set(0.0835, 0, 0);
    const handle = this._mesh(new THREE.TorusGeometry(0.028, 0.0045, 10, 24, Math.PI), mat.steel, true, true, g);
    handle.position.set(0, 0.06, 0);
    const led = this._mesh(new THREE.SphereGeometry(0.0036, 12, 8), mat.glowGreen, false, false, g);
    led.position.set(-0.04, 0.046, 0.056);
    // 铭牌（随光源变化重绘）
    this.scrLamp = makeScreen(256, 64, 0.092, 0.024);
    this.scrLamp.mesh.position.set(0.01, -0.012, 0.0562);
    g.add(this.scrLamp.mesh);
    // 灯座
    const ph = Y0 - 0.06;
    const post = this._mesh(new THREE.CylinderGeometry(0.013, 0.013, ph, 20), mat.steel, true, true, g);
    post.position.set(0, -0.06 - ph / 2, 0);
    const flange = this._mesh(new THREE.CylinderGeometry(0.038, 0.042, 0.01, 32), mat.darkMetal, true, true, g);
    flange.position.set(0, -Y0 + 0.005, 0);
    // 电源线
    this.root.add(tubeCable([[LAMP_X - 0.055, Y0 - 0.02, 0.03], [LAMP_X - 0.08, 0.06, 0.09], [-0.6, 0.02, 0.2], [-0.56, 0.02, 0.42]], 0.004, mat.rubber, { segments: 60, radial: 8 }));
  }

  /** 望远镜：物镜、镜筒、目镜、调焦旋钮、支臂、支柱、游标 */
  _buildTelescope() {
    const { mat } = this.ctx;
    this.teleGroup = new THREE.Group();
    this.root.add(this.teleGroup);
    const len = TEL_R1 - TEL_R0 - 0.07;
    this.teleMat = this.tubeMat.clone();
    this.teleMat.userData.shared = false;
    const tube = this._mesh(new THREE.CylinderGeometry(0.024, 0.024, len, 36).rotateZ(Math.PI / 2), this.teleMat, true, true, this.teleGroup);
    tube.position.set(TEL_R0 + len / 2, Y0, 0);
    const ring = this._mesh(new THREE.CylinderGeometry(0.027, 0.027, 0.014, 36).rotateZ(Math.PI / 2), mat.brass, true, true, this.teleGroup);
    ring.position.set(TEL_R0 + 0.007, Y0, 0);
    const lens = this._mesh(new THREE.CylinderGeometry(0.021, 0.021, 0.004, 32).rotateZ(Math.PI / 2), this.glassMat, false, false, this.teleGroup);
    lens.position.set(TEL_R0 + 0.001, Y0, 0);
    const eyeTube = this._mesh(new THREE.CylinderGeometry(0.016, 0.02, 0.07, 28).rotateZ(Math.PI / 2), mat.darkMetal, true, true, this.teleGroup);
    eyeTube.position.set(TEL_R1 - 0.035, Y0, 0);
    const cup = this._mesh(new THREE.CylinderGeometry(0.022, 0.018, 0.016, 28).rotateZ(Math.PI / 2), mat.rubber, true, true, this.teleGroup);
    cup.position.set(TEL_R1 + 0.006, Y0, 0);
    const knob = this._mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.022, 20).rotateX(Math.PI / 2), mat.steel, true, true, this.teleGroup);
    knob.position.set(TEL_R1 - 0.09, Y0, 0.034);
    // 支臂：从中轴连到镜筒
    const armLen = TEL_R0 + 0.02;
    const arm = this._mesh(new THREE.BoxGeometry(armLen, 0.014, 0.034), mat.darkMetal, true, true, this.teleGroup);
    arm.position.set(armLen / 2 - 0.005, Y0 - 0.046, 0);
    const yoke = this._mesh(new THREE.BoxGeometry(0.03, 0.038, 0.048), mat.darkMetal, true, true, this.teleGroup);
    yoke.position.set(TEL_R0 + 0.055, Y0 - 0.034, 0);
    const collar = this._mesh(new THREE.CylinderGeometry(0.028, 0.032, 0.02, 32), mat.blackAnodized, true, true, this.teleGroup);
    collar.position.set(0, Y0 - 0.046, 0);
    // 支柱
    const ph = Y0 - 0.024;
    const post = this._mesh(new THREE.CylinderGeometry(0.011, 0.011, ph, 20), mat.steel, true, true, this.teleGroup);
    post.position.set(0.3, ph / 2, 0);
    const clamp = this._mesh(new THREE.BoxGeometry(0.038, 0.028, 0.056), mat.darkMetal, true, true, this.teleGroup);
    clamp.position.set(0.3, Y0 - 0.03, 0);
    const flange = this._mesh(new THREE.CylinderGeometry(0.032, 0.036, 0.01, 32), mat.darkMetal, true, true, this.teleGroup);
    flange.position.set(0.3, 0.005, 0);
    // 游标与指针
    const vtex = drawnTexture(drawVernier, { w: 256, h: 64 });
    this.vernMat = new THREE.MeshStandardMaterial({ map: vtex, roughness: 0.6, metalness: 0.2, envMapIntensity: 0.4 });
    this.vernMat.userData.shared = false;
    const plate = this._mesh(new THREE.BoxGeometry(0.05, 0.006, 0.024), mat.darkMetal, true, true, this.teleGroup);
    plate.position.set(0.132, BASE_T + 0.011, 0);
    const scale = this._mesh(new THREE.PlaneGeometry(0.046, 0.012).rotateX(-Math.PI / 2), this.vernMat, false, true, this.teleGroup);
    scale.position.set(0.132, BASE_T + 0.0145, 0);
    const ptr = this._mesh(new THREE.BoxGeometry(0.03, 0.0014, 0.0022), mat.glow(0x58dcff, 0.9), false, false, this.teleGroup);
    ptr.position.set(0.152, BASE_T + 0.0152, 0);
  }

  /** 弧形观察屏：外侧深色金属壳 + 内侧 canvas 纹理（实时绘制各级光谱） */
  _buildScreen() {
    const { mat } = this.ctx;
    const th0 = SCR_PHI0 + Math.PI / 2; // 圆柱几何的 theta = φ + π/2
    const thLen = SCR_PHI1 - SCR_PHI0;
    const shell = this._mesh(new THREE.CylinderGeometry(SCR_R + 0.004, SCR_R + 0.004, SCR_H + 0.012, 64, 1, true, th0, thLen), mat.darkMetal, true, true);
    shell.position.y = Y0;
    this.scrArc = makeScreen(ARC_W, ARC_H, 1, 1, 1.3);
    this.arcMat = this.scrArc.mesh.material;
    this.arcMat.side = THREE.BackSide;
    this.scrArc.mesh.geometry.dispose();
    this.scrArc.mesh.geometry = new THREE.CylinderGeometry(SCR_R, SCR_R, SCR_H, 64, 1, true, th0, thLen);
    this.scrArc.mesh.position.y = Y0;
    this.scrArc.mesh.castShadow = false;
    this.scrArc.mesh.receiveShadow = false;
    this.root.add(this.scrArc.mesh);
    // 两端支柱
    for (const phi of [SCR_PHI0, SCR_PHI1]) {
      const x = Math.cos(phi) * (SCR_R + 0.002);
      const z = -Math.sin(phi) * (SCR_R + 0.002);
      const h = Y0 - SCR_H / 2 - 0.006;
      const post = this._mesh(new THREE.CylinderGeometry(0.007, 0.007, h, 16), mat.steel);
      post.position.set(x, h / 2, z);
      const foot = this._mesh(new THREE.CylinderGeometry(0.026, 0.03, 0.01, 24), mat.darkMetal);
      foot.position.set(x, 0.005, z);
    }
  }

  /** 目镜视野显示屏（canvas 纹理实时绘制光谱线） */
  _buildMonitor() {
    const { mat } = this.ctx;
    const g = new THREE.Group();
    g.position.set(MON_X, 0, MON_Z);
    g.rotation.y = 0.45;
    this.root.add(g);
    const box = this._mesh(new THREE.BoxGeometry(0.26, 0.12, 0.05), mat.plasticBlack, true, true, g);
    box.position.set(0, 0.084, 0);
    const stand = this._mesh(new THREE.BoxGeometry(0.06, 0.024, 0.04), mat.darkMetal, true, true, g);
    stand.position.set(0, 0.012, 0);
    const bezel = this._mesh(new THREE.BoxGeometry(0.24, 0.102, 0.004), mat.darkMetal, true, true, g);
    bezel.position.set(0, 0.084, 0.0255);
    this.scrEye = makeScreen(EYE_W, EYE_H, 0.232, 0.096);
    this.scrEye.mesh.position.set(0, 0.084, 0.0282);
    g.add(this.scrEye.mesh);
    // 数据线：显示屏 → 底座
    this.root.add(tubeCable([[MON_X + 0.09, 0.03, MON_Z - 0.02], [-0.26, 0.016, 0.24], [-0.15, 0.016, 0.18], [-0.06, 0.03, 0.12]], 0.0032, mat.rubber, { segments: 56, radial: 8 }));
  }

  /** 光束：入射束、0 级透射束、各级色散束（细长发光圆柱 + 加色混合）、光栅法线参考线 */
  _buildBeams() {
    const geo = (r) => new THREE.CylinderGeometry(r, r, 1, 12, 1, true).rotateZ(Math.PI / 2).translate(0.5, 0, 0);
    const gIn = geo(0.0022);
    const gOut = geo(0.0016);
    const mk = (g, m) => {
      const b = this._mesh(g, m, false, false);
      b.renderOrder = 3;
      b.frustumCulled = false;
      return b;
    };
    this.bIn = mk(gIn, this.beamMat);
    this.bZero = mk(gIn, this.zeroMat);
    this.bNorm = mk(geo(0.0011), this.refMat);
    this.bOut = [];
    for (let k = 0; k < MAX_BEAMS - 1; k++) {
      const m = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false });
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
    this.labLamp = L.add({ text: () => P.sourceById(this.params.source).label, position: () => world(LAMP_X, Y0 + 0.1, 0), color: 'amber', offset: [0, -4] });
    this.labCol = L.add({ text: () => '准直管', position: () => world(-0.29, Y0 + 0.05, 0), color: 'white', cls: 'plain', offset: [0, -2] });
    this.labGrat = L.add({ text: () => `光栅 d = ${(1e3 / this.params.lines).toFixed(3)} μm · a/d = ${this._fillText()}`, position: () => world(0, Y0 + GRAT_H / 2 + 0.03, 0), color: 'cyan', offset: [0, -4] });
    this.labTele = L.add({
      text: () => `望远镜 φ = ${(this.s(S_PHI) / DEG).toFixed(2)}°`,
      position: () => {
        const p = this.s(S_PHI);
        return world(Math.cos(p) * (TEL_R0 + 0.1), Y0 + 0.05, -Math.sin(p) * (TEL_R0 + 0.1));
      },
      color: 'green',
      offset: [0, -4],
    });
    this.labScr = L.add({ text: () => '观察屏（+m 级光谱）', position: () => world(SCR_R * Math.cos(68 * DEG), Y0 + SCR_H / 2 + 0.03, -SCR_R * Math.sin(68 * DEG)), color: 'white', cls: 'plain', offset: [0, -2] });
    this.labEye = L.add({ text: () => '目镜视野', position: () => world(MON_X + 0.09, 0.17, MON_Z), color: 'white', cls: 'plain', offset: [0, -2] });
    this._labels.push(this.labLamp, this.labCol, this.labGrat, this.labTele, this.labScr, this.labEye);
  }

  /** 占空比的显示文本（1/3、1/2 等简单分数） */
  _fillText() {
    const f = this.params.fill;
    for (const [num, den] of [
      [1, 2],
      [1, 3],
      [2, 3],
      [1, 4],
      [3, 4],
      [1, 5],
      [2, 5],
      [3, 5],
      [4, 5],
      [1, 10],
      [3, 10],
      [7, 10],
      [9, 10],
    ]) {
      if (Math.abs(f - num / den) < 1e-9) return `${num}/${den}`;
    }
    return f.toFixed(2);
  }

  /** 拖拽：望远镜（转角 φ）与载物台（入射角 θ_i） */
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
    // ② 载物台（光栅片）→ 入射角 θ_i
    const hitP = new THREE.Mesh(new THREE.CylinderGeometry(TABLE_R, TABLE_R, 0.09, 24), hitMat);
    hitP.position.set(0, TABLE_Y + 0.02, 0);
    this.tableGroup.add(hitP);
    this.ctx.drag.add(hitP, {
      plane: this._dragPlane,
      keepOffset: false,
      onStart: (pt) => {
        pause();
        this._dragV0 = this.params.thetaI * DEG;
        this._dragA0 = Math.atan2(-pt.z, pt.x);
      },
      onDrag: (pt) => {
        let d = Math.atan2(-pt.z, pt.x) - this._dragA0;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        this.setParam('thetaI', (this._dragV0 + d) / DEG);
        this._applyNow();
      },
      onEnd: resume,
    });
  }

  // ------------------------------------------------------------------ 物理
  /** 当前光源各谱线经光栅后的各级衍射信息（按参数缓存） */
  _samplesFor(ti) {
    const q = this.params;
    const key = `${q.source}|${q.lambda}|${q.lines}|${q.fill}|${ti.toFixed(5)}`;
    if (key === this._smpKey) return this._smp;
    const d = 1e-3 / q.lines;
    const a = q.fill * d;
    const list = P.diffractedSamples(P.sourceById(q.source), { d, a, thetaI: ti, lambdaLaser: q.lambda * 1e-9, nSamples: N_CONT });
    let ref = null;
    const beams = [];
    for (const s of list) {
      const k = s.intensity * s.env;
      if (s.m !== 0 && k > 0.02) {
        beams.push(s);
        if (!ref || k > ref.intensity * ref.env) ref = s;
      }
    }
    beams.sort((p, r) => r.intensity * r.env - p.intensity * p.env);
    this._beams = beams.slice(0, MAX_BEAMS - 1);
    this._ref = ref;
    this._smpKey = key;
    this._smp = list;
    return list;
  }

  /** 已记录的谱线位置 */
  records() {
    const s = this.state;
    const n = Math.min(NP_REC, s[S_NREC]);
    const out = [];
    for (let k = 0; k < n; k++) {
      const o = S_REC + k * REC_STRIDE;
      out.push({ lambda: s[o], m: s[o + 1], phi: s[o + 2], lines: s[o + 3], thetaI: s[o + 4], source: P.SOURCES[s[o + 5] | 0] || P.SOURCES[0] });
    }
    return out;
  }

  _initState() {
    const s = this.state;
    const q = this.params;
    s[S_PHI] = q.tele * DEG;
    s[S_TI] = q.thetaI * DEG;
    s[S_SLIT] = q.slit * 1e-3;
    s[S_LAMP] = 1;
    s[S_PH] = 0;
    s[S_NREC] = 0;
    for (let k = 0; k < NP_REC * REC_STRIDE; k++) s[S_REC + k] = 0;
    this._smpKey = '';
    if (this.scrEye) this.scrEye.key = '';
    if (this.scrArc) this.scrArc.key = '';
    if (this.scrLamp) this.scrLamp.key = '';
  }

  _afterReset() {
    if (this.scrEye) this.scrEye.key = '';
    if (this.scrArc) this.scrArc.key = '';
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
    sync('tele', s[S_PHI] / DEG, TELE_MIN, TELE_MAX);
    sync('thetaI', s[S_TI] / DEG, TI_MIN, TI_MAX);
    this._smpKey = '';
  }

  onSeek() {
    this._smpKey = '';
  }

  /** 拖拽时仿真暂停：把设定值直接写入状态，画面立即响应 */
  _applyNow() {
    const s = this.state;
    const q = this.params;
    s[S_PHI] = q.tele * DEG;
    s[S_TI] = q.thetaI * DEG;
    s[S_SLIT] = q.slit * 1e-3;
    this.prev[S_PHI] = s[S_PHI];
    this.prev[S_TI] = s[S_TI];
    this.prev[S_SLIT] = s[S_SLIT];
    this._smpKey = '';
  }

  _step(h) {
    const s = this.state;
    const q = this.params;
    const hh = h * q.rate;
    // —— 机械弛豫（解析解，无截断误差）——
    s[S_PHI] = P.relax(s[S_PHI], q.tele * DEG, TAU_TEL, hh);
    s[S_TI] = P.relax(s[S_TI], q.thetaI * DEG, TAU_TI, hh);
    s[S_SLIT] = P.relax(s[S_SLIT], q.slit * 1e-3, TAU_SLIT, hh);
    s[S_LAMP] = P.relax(s[S_LAMP], 1, TAU_LAMP, hh);
    s[S_PH] += 2 * Math.PI * 6.3 * hh;
    if (s[S_PH] > 2 * Math.PI * 1000) s[S_PH] -= 2 * Math.PI * 1000;
  }

  // ------------------------------------------------------------------ 操作
  lampLevel(alpha = 1) {
    const ph = this.s(S_PH, alpha);
    return this.s(S_LAMP, alpha) * (1 + 0.012 * Math.sin(ph) + 0.008 * Math.sin(3 * ph));
  }

  /** 十字丝处的接收强度 */
  eyeIntensity() {
    const q = this.params;
    const d = 1e-3 / q.lines;
    return P.intensityAt(this._samplesFor(this.s(S_TI)), this.s(S_PHI), this.s(S_SLIT), d, q.N) * this.lampLevel();
  }

  /** 离十字丝最近、且在视场内的谱线 */
  nearestSample() {
    const q = this.params;
    const phi = this.s(S_PHI);
    const half = P.FOV_APPARENT / (2 * q.mag);
    const smp = this._samplesFor(this.s(S_TI));
    let best = null;
    let bd = Infinity;
    for (const s of smp) {
      if (!(s.env > 1e-6)) continue;
      const dd = Math.abs(s.phi - phi);
      if (dd < bd) {
        bd = dd;
        best = s;
      }
    }
    return best && bd <= half ? { sample: best, offset: phi - best.phi } : null;
  }

  recordLine() {
    const s = this.state;
    const q = this.params;
    if (Math.abs(s[S_PHI] - q.tele * DEG) > 0.02 * DEG) {
      this.ctx.ui?.toast?.('望远镜尚未稳定，请稍候再记录', 'warn', 2400);
      return;
    }
    const near = this.nearestSample();
    if (!near) {
      this.ctx.ui?.toast?.('十字丝附近没有谱线：请先转动望远镜对准一条谱线', 'warn', 3200);
      return;
    }
    const smp = near.sample;
    const src = P.sourceById(q.source);
    const reading = P.quantize(smp.phi, Q_READ);
    const si = P.sourceIndex(q.source);
    // 同一谱线同一级次重复记录时覆盖旧值
    let slot = -1;
    for (let k = 0; k < Math.min(NP_REC, s[S_NREC]); k++) {
      const o = S_REC + k * REC_STRIDE;
      if (Math.abs(s[o] - smp.lambda) < 1e-10 && s[o + 1] === smp.m && s[o + 3] === q.lines && s[o + 5] === si) slot = k;
    }
    if (slot < 0) {
      slot = s[S_NREC] % NP_REC;
      s[S_NREC] += 1;
    }
    const o = S_REC + slot * REC_STRIDE;
    s[o] = smp.lambda;
    s[o + 1] = smp.m;
    s[o + 2] = reading;
    s[o + 3] = q.lines;
    s[o + 4] = this.s(S_TI);
    s[o + 5] = si;
    const lamTxt = src.hidden ? '未知谱线' : `${(smp.lambda * 1e9).toFixed(1)} nm`;
    this.ctx.ui?.toast?.(`已记录：m = ${smp.m} · ${lamTxt} · 读数 ${(reading / DEG).toFixed(2)}°`, 'info', 3000);
  }

  alignTelescope() {
    const smp = this._samplesFor(this.s(S_TI));
    let best = null;
    for (const x of smp) {
      if (x.m === 0 || !(x.env > 1e-6)) continue;
      if (!best || x.intensity * x.env > best.intensity * best.env) best = x;
    }
    if (!best) {
      this.ctx.ui?.toast?.('当前没有可观察的衍射级次', 'warn', 3000);
      return;
    }
    this.setParam('tele', best.phi / DEG);
    const src = P.sourceById(this.params.source);
    this.ctx.ui?.toast?.(`望远镜已对准第 ${best.m} 级${src.hidden ? '' : `（${(best.lambda * 1e9).toFixed(1)} nm）`}：φ = ${(best.phi / DEG).toFixed(2)}°`, 'info', 2800);
  }

  nextOrder() {
    const q = this.params;
    const src = P.sourceById(q.source);
    const lam = P.referenceWavelength(src, q.lambda * 1e-9);
    const d = 1e-3 / q.lines;
    const ti = this.s(S_TI);
    const cur = this.s(S_PHI);
    const rg = P.orderRange(lam, d, ti);
    let best = 0;
    let bd = Infinity;
    for (let m = rg.min; m <= rg.max; m++) {
      const th = P.diffractionAngle(m, lam, d, ti);
      if (!Number.isFinite(th)) continue;
      const dd = Math.abs(ti + th - cur);
      if (dd < bd) {
        bd = dd;
        best = m;
      }
    }
    let m = best + 1;
    if (m > rg.max) m = rg.min;
    const th = P.diffractionAngle(m, lam, d, ti);
    if (!Number.isFinite(th)) {
      this.ctx.ui?.toast?.('当前没有可观察的级次', 'warn', 2800);
      return;
    }
    this.setParam('tele', (ti + th) / DEG);
    this.ctx.ui?.toast?.(`望远镜已跳到第 ${m} 级：φ = ${((ti + th) / DEG).toFixed(2)}°`, 'info', 2600);
  }

  clearData() {
    const s = this.state;
    s[S_NREC] = 0;
    for (let k = 0; k < NP_REC * REC_STRIDE; k++) s[S_REC + k] = 0;
    this.ctx.ui?.toast?.('已清除测量数据', 'info', 2000);
  }

  // ------------------------------------------------------------------ 画面同步
  sync(alpha, realDt = 1 / 60) {
    const q = this.params;
    const phi = this.s(S_PHI, alpha);
    const ti = this.s(S_TI, alpha);
    const slit = this.s(S_SLIT, alpha);
    const src = P.sourceById(q.source);
    const lampLv = this.lampLevel(alpha);
    const d = 1e-3 / q.lines;
    // —— 机械件 ——
    this.teleGroup.rotation.y = phi;
    this.tableGroup.rotation.y = ti;
    const gap = 0.0012 + slit; // 画面中狭缝的显示宽度（真实狭缝太窄，做了显示放大）
    this.slitA.position.z = -(0.012 + gap / 2);
    this.slitB.position.z = 0.012 + gap / 2;
    // —— 灯（出光窗随光源变色）——
    _c.setRGB(src.color[0], src.color[1], src.color[2], THREE.SRGBColorSpace);
    this.lampMat.color.copy(_c).multiplyScalar(1.5 * lampLv);
    // —— 光束 ——
    const smp = this._samplesFor(ti);
    this.bIn.visible = true;
    placeAlongX(this.bIn, _a.set(-COL_R0, Y0, 0), _b.set(0, Y0, 0));
    this.beamMat.color.copy(_c).multiplyScalar(0.7 * lampLv);
    // 0 级（未色散的透射束）
    const len0 = ti >= SCR_PHI0 && ti <= SCR_PHI1 ? SCR_R : 0.26;
    placeAlongX(this.bZero, _a.set(0, Y0, 0), _b.set(Math.cos(ti) * len0, Y0, -Math.sin(ti) * len0));
    this.zeroMat.color.copy(_c).multiplyScalar(0.6 * lampLv);
    // 光栅法线方向（参考线）
    this.bNorm.visible = this.show.trails;
    if (this.show.trails) placeAlongX(this.bNorm, _a.set(0, Y0, 0), _b.set(Math.cos(ti) * 0.3, Y0, -Math.sin(ti) * 0.3));
    // 各级色散光束
    const beams = this._beams;
    for (let k = 0; k < MAX_BEAMS - 1; k++) {
      const mesh = this.bOut[k];
      const s = beams[k];
      if (!s) {
        mesh.visible = false;
        continue;
      }
      const len = s.phi >= SCR_PHI0 && s.phi <= SCR_PHI1 ? SCR_R : 0.26;
      placeAlongX(mesh, _a.set(0, Y0, 0), _b.set(Math.cos(s.phi) * len, Y0, -Math.sin(s.phi) * len));
      mesh.material.color.setRGB(s.rgb[0], s.rgb[1], s.rgb[2], THREE.SRGBColorSpace).multiplyScalar((0.42 + 0.72 * s.intensity * s.env) * lampLv);
      mesh.visible = true;
    }
    // —— 方向箭头 ——
    this.arIn.set(_a.set(-0.15, Y0 + 0.016, 0), _b.set(0.07, 0, 0));
    const ref = this._ref;
    if (ref) {
      this.arOut.set(_a.set(Math.cos(ref.phi) * 0.1, Y0 + 0.016, -Math.sin(ref.phi) * 0.1), _b.set(Math.cos(ref.phi) * 0.07, 0, -Math.sin(ref.phi) * 0.07));
      this.arOut.setColor(_c.setRGB(ref.rgb[0], ref.rgb[1], ref.rgb[2], THREE.SRGBColorSpace), 1.25);
    } else this.arOut.group.visible = false;
    // —— 显示屏（限频重绘）——
    this._scrAcc += realDt;
    if (this._scrAcc > 0.05) {
      this._scrAcc = 0;
      const half = P.FOV_APPARENT / (2 * q.mag);
      const lk = Math.round(lampLv * 20);
      paint(this.scrEye, `${phi.toFixed(4)}|${this._smpKey}|${slit.toFixed(5)}|${q.mag}|${q.N}|${lk}`, (g, w, h) => this._paintEye(g, w, h, smp, phi, half, slit, d, q.N, lampLv, src));
      paint(this.scrArc, `${this._smpKey}|${lk}`, (g, w, h) => this._paintArc(g, w, h, smp, lampLv));
      paint(this.scrLamp, q.source, (g, w, h) => drawLampPlate(g, w, h, src.label));
    }
    // —— 标签可见性 ——
    const lab = this.show.labels;
    for (const l of this._labels) l.setVisible(lab);
  }

  /** 目镜视野：按望远镜转角实时绘制各谱线的像（角度 → 画布横坐标） */
  _paintEye(g, w, h, smp, phi, half, slit, d, N, lampLv, src) {
    g.fillStyle = '#02050a';
    g.fillRect(0, 0, w, h);
    const y0 = h * 0.24;
    const y1 = h * 0.88;
    // 只保留视场内的衍射级次，避免逐列重复计算
    const near = [];
    for (const s of smp) {
      if (!(s.env > 0)) continue;
      const sig = P.lineSigma(slit, s.lambda, d, N, s.theta);
      if (Math.abs(s.phi - phi) > half + 6 * sig) continue;
      near.push(s, sig);
    }
    const n = near.length / 2;
    for (let x = 0; x < w; x++) {
      const ang = phi + ((x + 0.5) / w - 0.5) * 2 * half;
      let r = 0;
      let gg = 0;
      let bb = 0;
      for (let k = 0; k < n; k++) {
        const s = near[k * 2];
        const u = (ang - s.phi) / near[k * 2 + 1];
        if (u > 5 || u < -5) continue;
        const kk = s.intensity * s.env * lampLv * Math.exp(-0.5 * u * u);
        r += s.rgb[0] * kk;
        gg += s.rgb[1] * kk;
        bb += s.rgb[2] * kk;
      }
      if (r + gg + bb < 0.004) continue;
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
    // 读数文字
    g.font = '600 15px Bahnschrift, "Microsoft YaHei UI", sans-serif';
    g.textAlign = 'left';
    g.textBaseline = 'top';
    g.fillStyle = 'rgba(205,236,255,0.8)';
    g.fillText(`φ = ${(phi / DEG).toFixed(2)}°`, 8, 6);
    let best = null;
    let bd = half;
    for (const s of smp) {
      if (!(s.env > 1e-6)) continue;
      const dd = Math.abs(s.phi - phi);
      if (dd < bd) {
        bd = dd;
        best = s;
      }
    }
    if (best) {
      g.textAlign = 'right';
      g.fillStyle = 'rgba(125,255,176,0.9)';
      g.fillText(`m = ${best.m} · ${src.hidden ? '未知谱线' : `${(best.lambda * 1e9).toFixed(1)} nm`}`, w - 8, 6);
    }
    g.strokeStyle = 'rgba(111,230,255,0.3)';
    g.lineWidth = 2;
    g.strokeRect(2, 2, w - 4, h - 4);
  }

  /** 弧形观察屏：横坐标 = 绝对转角 φ，实时绘制各级光谱线（加色混合） */
  _paintArc(g, w, h, smp, lampLv) {
    g.fillStyle = '#04070b';
    g.fillRect(0, 0, w, h);
    const y0 = h * 0.2;
    const y1 = h * 0.8;
    const X = (phi) => ((phi - SCR_PHI0) / (SCR_PHI1 - SCR_PHI0)) * w;
    g.globalCompositeOperation = 'lighter';
    for (const s of smp) {
      if (!(s.env > 1e-4)) continue;
      const x = X(s.phi);
      if (x < -1 || x > w + 1) continue;
      const k = s.intensity * s.env * lampLv;
      const R = Math.round(255 * (1 - Math.exp(-1.5 * k * s.rgb[0])));
      const G = Math.round(255 * (1 - Math.exp(-1.5 * k * s.rgb[1])));
      const B = Math.round(255 * (1 - Math.exp(-1.5 * k * s.rgb[2])));
      if (R + G + B < 3) continue;
      g.fillStyle = `rgb(${R},${G},${B})`;
      // 谱线的真实衍射宽度只有约 0.01°，在画布上不足 1 像素：加宽并叠一层柔光，保证在 3D 弧面上看得见
      g.fillStyle = `rgba(${R},${G},${B},0.3)`;
      g.fillRect(x - 5, y0, 10, y1 - y0);
      g.fillStyle = `rgb(${R},${G},${B})`;
      g.fillRect(x - 1.6, y0, 3.2, y1 - y0);
    }
    g.globalCompositeOperation = 'source-over';
    // 角度刻度（每 5° 一格，每 10° 标数）
    g.strokeStyle = 'rgba(111,230,255,0.42)';
    g.fillStyle = 'rgba(190,225,245,0.7)';
    g.lineWidth = 1.2;
    g.font = '600 15px Bahnschrift, Consolas, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'bottom';
    for (let deg = Math.ceil(SCR_PHI0 / DEG / 5) * 5; deg <= SCR_PHI1 / DEG; deg += 5) {
      const x = X(deg * DEG);
      const major = deg % 10 === 0;
      g.beginPath();
      g.moveTo(x + 0.5, y1 + 2);
      g.lineTo(x + 0.5, y1 + (major ? 12 : 7));
      g.stroke();
      if (major) g.fillText(`${deg}°`, x, h - 2);
    }
    // 级次标注：取该级次中最亮的一条谱线
    const best = new Map();
    for (const s of smp) {
      if (!(s.env > 0.02)) continue;
      const x = X(s.phi);
      if (x < 14 || x > w - 14) continue;
      const cur = best.get(s.m);
      if (!cur || s.intensity * s.env > cur.k) best.set(s.m, { x, k: s.intensity * s.env });
    }
    g.font = '600 16px Bahnschrift, "Microsoft YaHei UI", sans-serif';
    g.textBaseline = 'top';
    g.fillStyle = 'rgba(255,180,84,0.85)';
    for (const [m, v] of best) {
      if (Math.abs(m) > 8) continue;
      g.fillText(m === 0 ? '0 级' : `m=${m}`, v.x, 3);
    }
    g.strokeStyle = 'rgba(111,230,255,0.28)';
    g.lineWidth = 2;
    g.strokeRect(1, 1, w - 2, h - 2);
  }

  onShowChange(key, v) {
    if (key === 'vectors') for (const a of this._arrows) a.setVisible(v);
    else if (key === 'labels') for (const l of this._labels) l.setVisible(v);
    // 'trails'：光栅法线参考线在 sync 中按 this.show.trails 处理
  }

  // ------------------------------------------------------------------ 图像
  _drawFine(g, w, h, plot) {
    const q = this.params;
    const ti = this.s(S_TI);
    const ref = this._ref || this._samplesFor(ti).find((x) => x.m === 1) || null;
    const d = 1e-3 / q.lines;
    const a = q.fill * d;
    const N = q.N;
    const xlo = ref ? ref.phi : ti;
    const lam = ref ? ref.lambda : P.referenceWavelength(P.sourceById(q.source), q.lambda * 1e-9);
    const th = ref ? ref.theta : 0;
    const hw = Math.max(1e-7, 3.2 * P.principalHalfWidth(lam, d, N, th));
    const xr = [(xlo - hw) / DEG, (xlo + hw) / DEG];
    const R = plot._axes(g, w, h, xr, [0, 1.08], { xTicks: niceTicks(xr[0], xr[1], 5), yTicks: niceTicks(0, 1.08, 4) });
    const X = (v) => R.x0 + (R.pw * (v - xr[0])) / (xr[1] - xr[0]);
    const Y = (v) => R.y0 + R.ph * (1 - v / 1.08);
    g.save();
    g.beginPath();
    g.rect(R.x0, R.y0, R.pw, R.ph);
    g.clip();
    const NP = 320;
    const fn = (x, f) => {
      g.beginPath();
      for (let i = 0; i <= NP; i++) {
        const phi = (xr[0] + ((xr[1] - xr[0]) * i) / NP) * DEG;
        const y = Math.min(1.08, Math.max(0, f(phi)));
        if (i === 0) g.moveTo(X(phi / DEG), Y(y));
        else g.lineTo(X(phi / DEG), Y(y));
      }
      g.stroke();
    };
    g.strokeStyle = PALETTE.amber;
    g.lineWidth = 1.4;
    g.globalAlpha = 0.75;
    fn(0, (phi) => P.singleSlitEnvelope(Math.sin(phi) - Math.sin(ti), a, lam));
    g.globalAlpha = 1;
    g.strokeStyle = PALETTE.cyan;
    g.lineWidth = 1.6;
    g.shadowColor = PALETTE.cyan;
    g.shadowBlur = 6;
    fn(0, (phi) => P.gratingIntensity(phi, lam, d, a, N, ti));
    g.shadowBlur = 0;
    // 望远镜转角
    const phi = this.s(S_PHI);
    if (phi >= xr[0] * DEG && phi <= xr[1] * DEG) {
      g.strokeStyle = PALETTE.white;
      g.setLineDash([4, 3]);
      g.lineWidth = 1.2;
      g.beginPath();
      g.moveTo(X(phi / DEG), R.y0);
      g.lineTo(X(phi / DEG), R.y0 + R.ph);
      g.stroke();
      g.setLineDash([]);
    }
    g.restore();
    g.save();
    g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
    g.textBaseline = 'top';
    g.textAlign = 'left';
    g.fillStyle = PALETTE.cyan;
    const hwid = P.principalHalfWidth(lam, d, N, th);
    g.fillText(`第 ${ref ? ref.m : 1} 级 · 主极大半宽 Δφ = ${(hwid / DEG).toFixed(5)}° · R = m·N = ${Math.abs(ref ? ref.m : 1) * N}`, R.x0 + 4, R.y0 + 3);
    g.restore();
  }

  _drawOrders(g, w, h, plot) {
    const q = this.params;
    const ti = this.s(S_TI);
    const d = 1e-3 / q.lines;
    const xlo = 380;
    const xhi = 760;
    const ylo = 0;
    const yhi = 90;
    const R = plot._axes(g, w, h, [xlo, xhi], [ylo, yhi], { xTicks: niceTicks(xlo, xhi, 6), yTicks: niceTicks(ylo, yhi, 4) });
    const X = (v) => R.x0 + (R.pw * (v - xlo)) / (xhi - xlo);
    const Y = (v) => R.y0 + R.ph * (1 - (v - ylo) / (yhi - ylo));
    g.save();
    g.beginPath();
    g.rect(R.x0, R.y0, R.pw, R.ph);
    g.clip();
    const cols = [PALETTE.cyan, PALETTE.amber, PALETTE.green];
    for (let m = 1; m <= 3; m++) {
      g.strokeStyle = cols[m - 1];
      g.lineWidth = 1.7;
      g.shadowColor = cols[m - 1];
      g.shadowBlur = 6;
      g.beginPath();
      let started = false;
      for (let i = 0; i <= 190; i++) {
        const l = xlo + ((xhi - xlo) * i) / 190;
        const th = P.diffractionAngle(m, l * 1e-9, d, ti);
        if (!Number.isFinite(th)) {
          started = false;
          continue;
        }
        const px = X(l);
        const py = Y(th / DEG);
        if (!started) {
          g.moveTo(px, py);
          started = true;
        } else g.lineTo(px, py);
      }
      g.stroke();
      g.shadowBlur = 0;
    }
    // 谱线标记（缺级用空心圆）
    const a = q.fill * d;
    for (const s of this._smp) {
      if (s.m === 0 || s.m > 3) continue;
      const l = s.lambda * 1e9;
      if (l < xlo || l > xhi) continue;
      const px = X(l);
      const py = Y(s.theta / DEG);
      const col = `rgb(${Math.round(255 * s.rgb[0])},${Math.round(255 * s.rgb[1])},${Math.round(255 * s.rgb[2])})`;
      if (P.isMissingOrder(s.m, a, d)) {
        g.strokeStyle = PALETTE.red;
        g.lineWidth = 1.4;
        g.beginPath();
        g.arc(px, py, 3.2, 0, Math.PI * 2);
        g.stroke();
      } else {
        g.fillStyle = col;
        g.beginPath();
        g.arc(px, py, 2.6, 0, Math.PI * 2);
        g.fill();
      }
    }
    // 望远镜转角（换算到相对光栅法线的角度）
    const thT = (this.s(S_PHI) - ti) / DEG;
    g.strokeStyle = PALETTE.white;
    g.setLineDash([4, 3]);
    g.lineWidth = 1.2;
    g.beginPath();
    g.moveTo(R.x0, Y(Math.min(yhi, Math.max(ylo, thT))));
    g.lineTo(R.x0 + R.pw, Y(Math.min(yhi, Math.max(ylo, thT))));
    g.stroke();
    g.setLineDash([]);
    g.restore();
    g.save();
    g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
    g.textBaseline = 'top';
    g.textAlign = 'right';
    g.fillStyle = PALETTE.white;
    g.fillText(`θ(望远镜) = ${thT.toFixed(2)}°`, R.x0 + R.pw - 4, R.y0 + 3);
    g.restore();
  }

  _drawDispersion(g, w, h, plot) {
    const q = this.params;
    const ti = this.s(S_TI);
    const d = 1e-3 / q.lines;
    const xlo = 380;
    const xhi = 760;
    let top = 1e-4;
    const curves = [];
    for (let m = 1; m <= 2; m++) {
      const pts = [];
      for (let i = 0; i <= 190; i++) {
        const l = xlo + ((xhi - xlo) * i) / 190;
        const v = P.angularDispersion(m, l * 1e-9, d, ti) * RAD * 1e-9;
        if (!Number.isFinite(v) || v <= 0) continue;
        pts.push(l, v);
        if (v > top) top = v;
      }
      curves.push(pts);
    }
    const R = plot._axes(g, w, h, [xlo, xhi], [0, top * 1.12], { xTicks: niceTicks(xlo, xhi, 6), yTicks: niceTicks(0, top * 1.12, 3) });
    const X = (v) => R.x0 + (R.pw * (v - xlo)) / (xhi - xlo);
    const Y = (v) => R.y0 + R.ph * (1 - v / (top * 1.12));
    g.save();
    g.beginPath();
    g.rect(R.x0, R.y0, R.pw, R.ph);
    g.clip();
    const cols = [PALETTE.cyan, PALETTE.amber];
    for (let c = 0; c < curves.length; c++) {
      const pts = curves[c];
      if (pts.length < 4) continue;
      g.strokeStyle = cols[c];
      g.lineWidth = 1.8;
      g.shadowColor = cols[c];
      g.shadowBlur = 6;
      g.beginPath();
      for (let k = 0; k < pts.length; k += 2) {
        if (k === 0) g.moveTo(X(pts[k]), Y(pts[k + 1]));
        else g.lineTo(X(pts[k]), Y(pts[k + 1]));
      }
      g.stroke();
      g.shadowBlur = 0;
    }
    for (const s of this._smp) {
      if (s.m !== 1 && s.m !== 2) continue;
      const l = s.lambda * 1e9;
      if (l < xlo || l > xhi) continue;
      const v = P.angularDispersion(s.m, s.lambda, d, ti) * RAD * 1e-9;
      if (!Number.isFinite(v) || v <= 0) continue;
      g.fillStyle = cols[s.m - 1];
      g.beginPath();
      g.arc(X(l), Y(v), 2.6, 0, Math.PI * 2);
      g.fill();
    }
    g.restore();
  }

  _drawEnvelope(g, w, h, plot) {
    const q = this.params;
    const ti = this.s(S_TI);
    const d = 1e-3 / q.lines;
    const a = q.fill * d;
    const lam = P.referenceWavelength(P.sourceById(q.source), q.lambda * 1e-9);
    const xlo = -80;
    const xhi = 80;
    const R = plot._axes(g, w, h, [xlo, xhi], [0, 1.08], { xTicks: niceTicks(xlo, xhi, 6), yTicks: niceTicks(0, 1.08, 4) });
    const X = (v) => R.x0 + (R.pw * (v - xlo)) / (xhi - xlo);
    const Y = (v) => R.y0 + R.ph * (1 - v / 1.08);
    g.save();
    g.beginPath();
    g.rect(R.x0, R.y0, R.pw, R.ph);
    g.clip();
    g.strokeStyle = PALETTE.cyan;
    g.lineWidth = 1.7;
    g.shadowColor = PALETTE.cyan;
    g.shadowBlur = 6;
    g.beginPath();
    const NP = 360;
    for (let i = 0; i <= NP; i++) {
      const phi = (xlo + ((xhi - xlo) * i) / NP) * DEG;
      const y = P.singleSlitEnvelope(Math.sin(phi) - Math.sin(ti), a, lam);
      if (i === 0) g.moveTo(X(phi / DEG), Y(y));
      else g.lineTo(X(phi / DEG), Y(y));
    }
    g.stroke();
    g.shadowBlur = 0;
    // 各级主极大（缺级用红色空心圆标出）
    const rg = P.orderRange(lam, d, ti);
    for (let m = rg.min; m <= rg.max; m++) {
      const th = P.diffractionAngle(m, lam, d, ti);
      if (!Number.isFinite(th)) continue;
      const phi = (ti + th) / DEG;
      if (phi < xlo || phi > xhi) continue;
      const env = P.singleSlitEnvelope(P.gratingSin(m, lam, d, ti), a, lam);
      const px = X(phi);
      const py = Y(env);
      if (P.isMissingOrder(m, a, d)) {
        g.strokeStyle = PALETTE.red;
        g.lineWidth = 1.5;
        g.beginPath();
        g.arc(px, py, 3.4, 0, Math.PI * 2);
        g.stroke();
      } else {
        g.strokeStyle = PALETTE.amber;
        g.lineWidth = 1.6;
        g.beginPath();
        g.moveTo(px, py);
        g.lineTo(px, Y(0));
        g.stroke();
        g.fillStyle = PALETTE.amber;
        g.beginPath();
        g.arc(px, py, 2.4, 0, Math.PI * 2);
        g.fill();
      }
    }
    // 望远镜转角
    const phiT = this.s(S_PHI) / DEG;
    g.strokeStyle = PALETTE.white;
    g.setLineDash([4, 3]);
    g.lineWidth = 1.2;
    g.beginPath();
    g.moveTo(X(Math.min(xhi, Math.max(xlo, phiT))), R.y0);
    g.lineTo(X(Math.min(xhi, Math.max(xlo, phiT))), R.y0 + R.ph);
    g.stroke();
    g.setLineDash([]);
    g.restore();
    g.save();
    g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
    g.textBaseline = 'top';
    g.textAlign = 'left';
    g.fillStyle = PALETTE.cyan;
    const mMiss = P.firstMissingOrder(a, d, rg.max);
    g.fillText(`a/d = ${this._fillText()} · ${mMiss ? `第 ${mMiss} 级缺级` : '可见级次内无缺级'}`, R.x0 + 4, R.y0 + 3);
    g.restore();
  }

  // ------------------------------------------------------------------ 读数
  readouts() {
    const q = this.params;
    const phi = this.s(S_PHI);
    const ti = this.s(S_TI);
    const src = P.sourceById(q.source);
    const d = 1e-3 / q.lines;
    const a = q.fill * d;
    const lam = P.referenceWavelength(src, q.lambda * 1e-9);
    const rg = P.orderRange(lam, d, ti);
    const mMiss = P.firstMissingOrder(a, d, rg.max);
    const th1 = P.diffractionAngle(1, lam, d, ti);
    const D1 = P.angularDispersion(1, lam, d, ti);
    const R1 = P.resolvingPower(1, q.N);
    const dLam = P.resolutionLimit(lam, 1, q.N);
    const near = this.nearestSample();
    const fin = (v, dig) => (Number.isFinite(v) ? v.toFixed(dig) : '—');
    const hidden = !!src.hidden;
    const out = [
      { label: '望远镜转角 φ', value: fin(phi / DEG, 2), unit: '°', tone: 'a' },
      { label: '入射角 θ_i', value: fin(ti / DEG, 2), unit: '°', tone: 'a' },
      { label: '光栅常数 d', value: (d * 1e6).toFixed(4), unit: 'μm' },
      { label: '缝宽 a', value: (a * 1e6).toFixed(4), unit: 'μm' },
      { label: '被照亮的狭缝数 N', value: String(q.N), unit: '' },
      { label: `参考波长${hidden ? '（未知）' : ''}`, value: hidden ? '?' : (lam * 1e9).toFixed(1), unit: hidden ? '' : 'nm' },
      { label: '最高级次 m_max', value: String(rg.max), unit: '', tone: 'b' },
      { label: '缺级', value: mMiss ? `第 ${mMiss} 级` : '无', unit: '', tone: mMiss ? 'warn' : '' },
      { label: '第 1 级衍射角 θ₁', value: fin(th1 / DEG, 3), unit: '°' },
      { label: '第 1 级色散率 dθ/dλ', value: fin(D1 * RAD * 1e-9, 4), unit: '°/nm', tone: 'b' },
      { label: '第 1 级分辨本领 R = m·N', value: String(R1), unit: '' },
      { label: '最小可分辨波长差 Δλ', value: Number.isFinite(dLam) ? (dLam * 1e9).toFixed(3) : '∞', unit: 'nm' },
      { label: '十字丝处光强 I/I₀', value: fmtNum(this.eyeIntensity(), 3), unit: '', tone: 'good' },
      { label: '视场内的谱线', value: near ? `m = ${near.sample.m}${hidden ? '' : ` · ${(near.sample.lambda * 1e9).toFixed(1)} nm`}` : '—', unit: '', tone: near ? 'good' : '' },
      { label: '狭缝宽度', value: (this.s(S_SLIT) * 1e3).toFixed(3), unit: 'mm' },
      { label: '已记录谱线', value: String(Math.min(NP_REC, this.state[S_NREC])), unit: '条' },
      { label: '光源', value: src.label, unit: '' },
    ];
    return out;
  }

  series() {
    const q = this.params;
    const src = P.sourceById(q.source);
    const hidden = !!src.hidden;
    const ti = this.s(S_TI);
    const d = 1e-3 / q.lines;
    const lam = P.referenceWavelength(src, q.lambda * 1e-9);
    const rg = P.orderRange(lam, d, ti);
    const th1 = P.diffractionAngle(1, lam, d, ti);
    return {
      source: q.source,
      lambda_nm: hidden ? NaN : lam * 1e9,
      lines_per_mm: q.lines,
      d_um: d * 1e6,
      a_um: q.fill * d * 1e6,
      N: q.N,
      thetaI_deg: ti / DEG,
      phi_deg: this.s(S_PHI) / DEG,
      m_max: rg.max,
      theta1_deg: Number.isFinite(th1) ? th1 / DEG : NaN,
      dispersion_deg_per_nm: P.angularDispersion(1, lam, d, ti) * RAD * 1e-9,
      R: P.resolvingPower(1, q.N),
      dLambda_nm: P.resolutionLimit(lam, 1, q.N) * 1e9,
      I_eye: this.eyeIntensity(),
      records: Math.min(NP_REC, this.state[S_NREC]),
    };
  }
}

export function create(ctx) {
  return new GratingExperiment(ctx);
}
