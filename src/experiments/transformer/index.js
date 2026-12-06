// ============================================================================
// 实验 · 变压器与电磁感应
// 传统教具难以展示：铁芯中的磁通随频率反比变化、两个绕组间的相位关系、
// 楞次定律的方向性，以及"理想变压器"与"有损耗变压器"的差别
//   · 物理内核：src/experiments/transformer/physics.js
//   · 画面：叠压硅钢铁芯 + 铜漆包线绕组 + 信号发生器 + 滑线变阻器 + 白炽灯泡
//           + 四只指针式电表 + 实时绘制 U₁/U₂/Φ 波形的示波器 + 铁芯磁力线
// ============================================================================
import * as THREE from 'three';
import { Experiment, sci } from '../../core/experiment.js';
import { LinePlot, CustomPlot, PALETTE, niceTicks } from '../../core/plotting.js';
import { drawnTexture } from '../../core/textures.js';
import { LAB } from '../../core/environment.js';
import { tubeCable } from '../../core/props.js';
import * as P from './physics.js';

export const meta = {
  id: 'transformer',
  name: '变压器',
  en: 'TRANSFORMER',
  tagline: '电磁感应、变压比与能量传输',
};

// —— 器材尺寸（米，root 局部坐标：y = 0 为实验台面）——
const BASE_T = 0.016;
const BASE_W = 1.3;
const BASE_D = 0.6;
// 铁芯
const CORE_CX = -0.13;
const CORE_OUT = 0.24;
const CORE_LEG = 0.046;
const CORE_DEPTH = 0.062;
const CORE_FOOT = 0.022;
const CORE_CY = BASE_T + CORE_FOOT + CORE_OUT / 2;
const LEG_DX = (CORE_OUT - CORE_LEG) / 2;
const LEG_LX = CORE_CX - LEG_DX; // 原边绕组所在的左柱
const LEG_RX = CORE_CX + LEG_DX; // 副边绕组所在的右柱
const COIL_H = 0.126;
const COIL_R0 = 0.0395;
const COIL_R1 = 0.0475;
const TERM_Z = 0.058;
const TERM_DY = 0.04;
// 信号发生器
const SG_X = -0.47;
const SG_Z = -0.13;
const SG_W = 0.24;
const SG_H = 0.115;
const SG_D = 0.15;
const SG_ZF = SG_Z + SG_D / 2;
// 示波器
const SC_X = 0.19;
const SC_Z = -0.17;
const SC_W = 0.26;
const SC_H = 0.19;
const SC_D = 0.14;
// 滑线变阻器
const RH_X = 0.39;
const RH_Z = 0.07;
const RH_LEN = 0.22;
const RH_R = 0.02;
const RH_Y = BASE_T + 0.09;
const RH_BAR = 0.036;
const SLIDER_X0 = RH_X - RH_LEN / 2 + 0.016;
const SLIDER_X1 = RH_X + RH_LEN / 2 - 0.016;
// 灯泡
const LAMP_X = 0.55;
const LAMP_Z = -0.03;
const LAMP_P = 3; // 灯泡额定功率 (W)
// 电表
const METER_Z = 0.22;
const METER_W = 0.11;
const METER_H = 0.095;
const METER_D = 0.07;
const METER_ZF = METER_Z + METER_D / 2;
const METERS = [
  { key: 'U1', idx: 1, x: -0.5, unit: 'V', title: 'V₁' },
  { key: 'I1', idx: 3, x: -0.37, unit: 'A', title: 'A₁' },
  { key: 'I2', idx: 4, x: 0.1, unit: 'A', title: 'A₂' },
  { key: 'U2', idx: 2, x: 0.23, unit: 'V', title: 'V₂' },
];

// —— 状态量索引（Float64Array）——
const S = { PHASE: 0, U1M: 1, U2M: 2, I1M: 3, I2M: 4, P2M: 5, PHIM: 6, I0M: 7, ETAM: 8 };
const N_STATE = 9;
const WRAP = 2000 * Math.PI;
const TAU_METER = 0.16; // 电表响应时间常数（秒）
const TAU_LAMP = 0.4; // 灯丝热惯性（秒）
const TAU_FLUX = 0.08;
const PHI_REF = 1.35e-4; // 磁力线亮度参考磁通 (Wb)

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const COL_FLUX = new THREE.Color(0x3ff0d0);

/** 线圈外半径：匝数越多，绕组越厚 */
function coilRadius(N) {
  return COIL_R0 + ((COIL_R1 - COIL_R0) * (N - 50)) / 450;
}

/** 绕组贴图上可见的线匝数（随匝数变化） */
function turnsVisible(N) {
  return Math.max(6, Math.min(60, Math.round(N / 8)));
}

/** 电流自动量程：取 1/2/5×10^k，且不小于 1.15·I */
function niceRange(I) {
  if (!(I > 0)) return 1e-3;
  const x = I * 1.15;
  const e = Math.floor(Math.log10(x));
  const m = x / 10 ** e;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * 10 ** e;
}

/** 带滞回的自动量程：读数落在 [range/4, range] 内时保持不变，避免量程频繁跳变 */
function autoRange(v, cur) {
  const need = niceRange(Math.max(v, 1e-6));
  if (cur && v <= cur && v >= cur / 4) return cur;
  return need;
}

function fmtCur(I) {
  const a = Math.abs(I);
  if (a >= 1) return { value: I.toFixed(3), unit: 'A' };
  if (a >= 1e-3) return { value: (I * 1e3).toFixed(2), unit: 'mA' };
  if (a > 1e-9) return { value: (I * 1e6).toFixed(1), unit: 'μA' };
  return { value: '0', unit: 'A' };
}

function fmtRange(r) {
  if (r >= 1) return `${r.toFixed(r >= 10 ? 0 : 1)} A`;
  if (r >= 1e-3) return `${(r * 1e3).toFixed(r >= 1e-2 ? 0 : 1)} mA`;
  return `${(r * 1e6).toFixed(0)} μA`;
}

/** 铜漆包线贴图：4 匝明暗相间的圆线 */
function drawWire(g, w, h) {
  for (let i = 0; i < 4; i++) {
    const y = (i / 4) * h;
    const gr = g.createLinearGradient(0, y, 0, y + h / 4);
    gr.addColorStop(0, '#2e1608');
    gr.addColorStop(0.34, '#c9793f');
    gr.addColorStop(0.55, '#f2ab7c');
    gr.addColorStop(1, '#2e1608');
    g.fillStyle = gr;
    g.fillRect(0, y, w, h / 4 + 1);
  }
}

/** 磁力线虚线段贴图（加色混合：黑色 = 不发光） */
function drawDash(g, w, h) {
  g.fillStyle = '#000';
  g.fillRect(0, 0, w, h);
  const gr = g.createLinearGradient(0, 0, w, 0);
  gr.addColorStop(0, 'rgba(255,255,255,0)');
  gr.addColorStop(0.3, 'rgba(255,255,255,0.85)');
  gr.addColorStop(0.5, 'rgba(255,255,255,1)');
  gr.addColorStop(0.72, 'rgba(255,255,255,0.2)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, w, h);
}

/** 指针式电表表盘 */
function drawMeterFace(g, w, h, unit, rangeText) {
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
  g.fillText(unit, cx, cy + R * 0.4);
  g.fillStyle = 'rgba(207,230,242,0.62)';
  g.font = `${Math.round(w * 0.055)}px Bahnschrift, "Microsoft YaHei UI", sans-serif`;
  g.fillText(rangeText, cx, cy + R * 0.62);
}

/** 信号发生器面板（显示窗 + 两个旋钮的刻度） */
function drawSourcePanel(g, w, h, U1, f) {
  g.clearRect(0, 0, w, h);
  g.fillStyle = '#0b1117';
  g.fillRect(0, 0, w, h);
  g.strokeStyle = 'rgba(120,220,255,0.3)';
  g.lineWidth = 2;
  g.strokeRect(4, 4, w - 8, h - 8);
  const dx = w * 0.05;
  const dy = h * 0.12;
  const dw = w * 0.5;
  const dh = h * 0.6;
  g.fillStyle = '#04090d';
  g.fillRect(dx, dy, dw, dh);
  g.strokeStyle = 'rgba(111,230,255,0.55)';
  g.strokeRect(dx, dy, dw, dh);
  g.textAlign = 'left';
  g.textBaseline = 'alphabetic';
  g.fillStyle = '#6fe6ff';
  g.font = `600 ${Math.round(h * 0.18)}px Bahnschrift, Consolas, sans-serif`;
  g.fillText(`U₁ ${U1.toFixed(2)} V`, dx + 8, dy + dh * 0.44);
  g.fillStyle = '#ffb454';
  g.fillText(`f ${f.toFixed(0)} Hz`, dx + 8, dy + dh * 0.88);
  g.fillStyle = 'rgba(207,230,242,0.7)';
  g.font = `600 ${Math.round(h * 0.12)}px Bahnschrift, "Microsoft YaHei UI", sans-serif`;
  g.fillText('交流信号源 · AC SOURCE', dx, h * 0.94);
  // 旋钮刻度（-150° … +150°）
  for (const u of [0.636, 0.864]) {
    const cx = w * u;
    const cy = h * 0.526;
    const R = h * 0.24;
    g.strokeStyle = '#cfe6f2';
    for (let i = 0; i <= 32; i++) {
      const a = ((-150 + i * 9.375) * Math.PI) / 180;
      const major = i % 4 === 0;
      g.lineWidth = major ? 2.5 : 1.2;
      g.beginPath();
      g.moveTo(cx + R * 0.8 * Math.sin(a), cy - R * 0.8 * Math.cos(a));
      g.lineTo(cx + R * (major ? 1.0 : 0.92) * Math.sin(a), cy - R * (major ? 1.0 : 0.92) * Math.cos(a));
      g.stroke();
    }
  }
}

export class TransformerExperiment extends Experiment {
  constructor(ctx) {
    super(ctx);
    Object.assign(this, meta);
    this.physicsDt = 1 / 240;
    this.historyInterval = 0.25;
    this.sampleInterval = 1 / 60;
    this.camera = { position: [0.1, 1.7, 2.15], target: [0, 1.05, 0] };
    this.activePreset = 'stepdown';
    this._th = null;
    this._thKey = '';
    this._pts = [];
    this._sweep = null;
    this._inst = {};
    this._labels = [];
    this._loops = [];
    this._meters = [];
    this._phaseVis = 0;
    this._scKey = '';
    this._scAcc = 0;
    this._sgKey = '';
    this._coilKey = '';
    this._curveKey = '';
    this._etaCurve = null;
    this._wasPaused = false;
    this._dragPlane = new THREE.Plane();
    this.tips = [
      '把 N₂ 从 100 调到 400：副边电压升到 4 倍，而原边电压与磁通都不变——变压比只由匝数比决定。',
      '保持 U₁ 不变，把频率从 50 Hz 降到 20 Hz：磁通增大 2.5 倍，励磁电流急剧上升，铁芯进入饱和。',
      '拖动滑线变阻器的滑片改变负载：副边电流变化，原边电流也跟着变（反射阻抗），而 U₂ 基本不变。',
      '把负载开关切到"开路（空载）"：副边电流为零，原边只剩很小的励磁电流，灯泡熄灭。',
      '点击"自动扫描 R"：效率随负载电阻先升后降——太轻时铁损占比大，太重时铜损占比大。',
      '把铁芯换成空气芯：耦合系数只有 0.15，副边电压远低于理想值，励磁电流却大得惊人。',
      '示波器上 Φ（绿）比 u₁（青）滞后 90°，u₂（橙）与 u₁ 同相：这就是楞次定律的相位关系。',
    ];
  }

  // ------------------------------------------------------------------ 参数
  defineParams() {
    return [
      { key: 'N1', label: '原边匝数 N₁', unit: '匝', min: 50, max: 500, step: 10, value: 200, group: '变压器 · TRANSFORMER' },
      { key: 'N2', label: '副边匝数 N₂', unit: '匝', min: 50, max: 500, step: 10, value: 100, group: '变压器 · TRANSFORMER' },
      { key: 'core', label: '铁芯材料', type: 'select', value: 'silicon', options: P.CORES.map((c) => ({ value: c.id, label: c.label })), group: '变压器 · TRANSFORMER', hint: '决定磁导率、耦合系数与损耗' },
      { key: 'U1', label: '原边电压 U₁（有效值）', unit: 'V', min: 1, max: 20, step: 0.1, value: 6, group: '电源 · SOURCE', hint: '可拖拽信号发生器的电压旋钮' },
      { key: 'f', label: '频率 f', unit: 'Hz', min: 20, max: 400, step: 1, value: 50, group: '电源 · SOURCE', hint: '可拖拽信号发生器的频率旋钮' },
      { key: 'R', label: '负载电阻 R', unit: 'Ω', min: 1, max: 100, step: 0.5, value: 20, group: '负载 · LOAD', hint: '可拖拽滑线变阻器的滑片' },
      { key: 'load', label: '负载开关', type: 'select', value: 'on', options: [{ value: 'on', label: '接入负载' }, { value: 'open', label: '开路（空载）' }], group: '负载 · LOAD' },
      { key: 'rate', label: '时间流速', unit: '×', min: 0.002, max: 1, step: 0.002, value: 0.02, group: '显示 · VIEW', hint: '把交流电的振荡放慢显示（读数与图像仍按真实频率计算）' },
    ];
  }

  _set(o) {
    for (const [k, v] of Object.entries(o)) this.params[k] = v;
  }

  definePresets() {
    return [
      { id: 'stepdown', name: '降压变压器', desc: 'N₁ = 200、N₂ = 100：副边电压约为原边的一半，电流加倍——电力输送中用升压变压器正是为了减小线路电流与损耗。', apply: (e) => e._set({ N1: 200, N2: 100, core: 'silicon', U1: 6, f: 50, R: 20, load: 'on', rate: 0.02 }) },
      { id: 'stepup', name: '升压变压器', desc: 'N₁ = 100、N₂ = 400：副边电压升到 4 倍（24 V），负载电流只有原边的 1/4。', apply: (e) => e._set({ N1: 100, N2: 400, core: 'silicon', U1: 6, f: 50, R: 50, load: 'on', rate: 0.02 }) },
      { id: 'isolation', name: '等匝数（隔离）', desc: 'N₁ = N₂ = 200：U₂ ≈ U₁，变压器只起电气隔离作用，功率几乎不变。', apply: (e) => e._set({ N1: 200, N2: 200, core: 'silicon', U1: 6, f: 50, R: 20, load: 'on', rate: 0.02 }) },
      { id: 'open', name: '空载（开路）', desc: '副边开路：I₂ = 0，原边只剩励磁电流 I₀（与磁通同相），副边仍有感应电压。', apply: (e) => e._set({ N1: 200, N2: 100, core: 'silicon', U1: 6, f: 50, R: 20, load: 'open', rate: 0.02 }) },
      { id: 'lowfreq', name: '低频（磁通增大）', desc: 'f = 20 Hz、U₁ = 8 V、N₁ = 100：磁通增大到 B ≈ 2.3 T，超过硅钢的饱和值 1.6 T，励磁电流由绕组电阻限制。', apply: (e) => e._set({ N1: 100, N2: 100, core: 'silicon', U1: 8, f: 20, R: 30, load: 'on', rate: 0.02 }) },
      { id: 'ferrite', name: '铁氧体铁芯', desc: '铁氧体磁导率高但 B_sat 只有 0.4 T：同样的 U₁ 与频率下已接近饱和，励磁电流明显大于硅钢。', apply: (e) => e._set({ N1: 200, N2: 200, core: 'ferrite', U1: 6, f: 50, R: 20, load: 'on', rate: 0.02 }) },
      { id: 'air', name: '空气芯对比', desc: '空气芯 μᵣ = 1：电感极小，励磁电流达数安培；耦合系数只有 0.15，副边电压远低于匝数比给出的值。', apply: (e) => e._set({ N1: 100, N2: 100, core: 'air', U1: 2, f: 400, R: 20, load: 'on', rate: 0.004 }) },
    ];
  }

  defineActions() {
    return [
      { id: 'record', label: '记录数据点', primary: true, hint: '把当前仪表读数记入数据表（供任务判定与图像使用）', run: (e) => e.recordPoint() },
      { id: 'sweepR', label: '自动扫描 R', hint: '自动改变负载电阻并记录效率曲线', run: (e) => e.startSweep('R') },
      { id: 'sweepF', label: '自动扫描 f', hint: '自动改变频率并记录磁通幅值', run: (e) => e.startSweep('f') },
      { id: 'clear', label: '清除测量数据', run: (e) => e.clearData() },
    ];
  }

  // ------------------------------------------------------------------ 教学数据
  defineTasks() {
    return [
      {
        id: 'ratio',
        title: '验证变压比',
        prompt: '在两个不同的匝数比下各记录一个数据点（点击"记录数据点"），确认 U₂/U₁ 与 N₂/N₁ 的偏差都小于 3%。',
        hint: '空气芯的耦合系数只有 0.15，请使用硅钢或铁氧体铁芯；两个匝数比要相差 20% 以上。',
        explain: '理想变压器 U₁/U₂ = N₁/N₂：原边电压全部用来建立磁通，副边电压由同一磁通感应出来，因此电压比等于匝数比。实际变压器因漏磁（k < 1）略低于理想值。',
        check: (e) => {
          const pts = e._pts.filter((p) => p.I2th > 0);
          let best = 0;
          for (let i = 0; i < pts.length; i++) {
            for (let j = i + 1; j < pts.length; j++) {
              const a = pts[i];
              const b = pts[j];
              const ra = a.N2 / a.N1;
              const rb = b.N2 / b.N1;
              if (Math.abs(rb / ra - 1) < 0.2 && Math.abs(ra / rb - 1) < 0.2) continue;
              const da = Math.abs(a.U2 / a.U1 / ra - 1);
              const db = Math.abs(b.U2 / b.U1 / rb - 1);
              if (da < 0.03 && db < 0.03) return { done: true, progress: 1, note: `变压比 ${ra.toFixed(2)} 与 ${rb.toFixed(2)}：偏差 ${(da * 100).toFixed(1)}% / ${(db * 100).toFixed(1)}%` };
              best = Math.max(best, 1 - Math.max(da, db) / 0.03);
            }
          }
          return { done: false, progress: Math.min(0.85, 0.25 * Math.min(2, e._pts.length) + 0.3 * Math.max(0, best)), note: `已记录 ${e._pts.length} 个数据点（需要两个不同匝数比）` };
        },
      },
      {
        id: 'power',
        title: '验证功率守恒',
        prompt: '调节负载电阻，使输入有功功率 P₁ = U₁·I₁·cosφ 与输出功率 P₂ = U₂·I₂ 的偏差小于 5%（且 P₂ ≥ 0.2 W）。',
        hint: '负载太轻时铁损占比大，太重时铜损占比大——找一个损耗占比最小的负载。',
        explain: '理想变压器没有损耗，U₁I₁ = U₂I₂。实际变压器 P₁ = P₂ + 铜损 + 铁损，所以比值略大于 1；负载合适时损耗占比可以小于 5%。',
        check: (e) => {
          const th = e._ensureTheory();
          const dev = th.P1 > 0 ? Math.abs(th.P1 - th.P2) / th.P1 : 1;
          const heavy = th.P2 >= 0.2;
          return {
            done: heavy && dev < 0.05,
            progress: heavy ? Math.max(0, Math.min(0.95, 1 - dev / 0.25)) : 0,
            note: `P₁ = ${th.P1.toFixed(3)} W，P₂ = ${th.P2.toFixed(3)} W，偏差 ${(dev * 100).toFixed(1)}%`,
          };
        },
      },
      {
        id: 'eta',
        title: '测量效率',
        prompt: '在两个相差 2 倍以上的负载电阻下各记录一个数据点（等仪表稳定后再记录），确认实测效率与理论值偏差小于 2%，且其中一次效率高于 80%。',
        hint: '也可以点击"自动扫描 R"：仪器会自动改变负载并记录 14 个数据点。',
        explain: '效率 η = P₂/(P₂ + 铜损 + 铁损)。轻载时铁损（与负载无关）占主导，重载时铜损（∝ I²）占主导，因此效率随负载先升后降，存在一个最佳负载。',
        check: (e) => {
          const pts = e._pts.filter((p) => p.settled && Number.isFinite(p.R));
          let best = 0;
          for (let i = 0; i < pts.length; i++) {
            for (let j = i + 1; j < pts.length; j++) {
              const a = pts[i];
              const b = pts[j];
              const rr = Math.max(a.R, b.R) / Math.min(a.R, b.R);
              if (rr < 2) continue;
              const da = Math.abs(a.etaMeas / a.eta - 1);
              const db = Math.abs(b.etaMeas / b.eta - 1);
              if (da < 0.02 && db < 0.02 && Math.max(a.eta, b.eta) > 0.8) {
                return { done: true, progress: 1, note: `R = ${a.R.toFixed(1)} Ω：η = ${(a.etaMeas * 100).toFixed(1)}%（理论 ${(a.eta * 100).toFixed(1)}%）；R = ${b.R.toFixed(1)} Ω：η = ${(b.etaMeas * 100).toFixed(1)}%` };
              }
              best = Math.max(best, 1 - Math.max(da, db) / 0.02);
            }
          }
          return { done: false, progress: Math.min(0.85, 0.25 * Math.min(2, pts.length) + 0.3 * Math.max(0, best)), note: `已记录 ${e._pts.length} 个数据点（需 2 个不同负载，且仪表已稳定）` };
        },
      },
      {
        id: 'flux',
        title: '验证磁通与频率成反比',
        prompt: '保持 U₁ 与 N₁ 不变，在频率 f 与 2f 下各记录一个数据点，确认磁通幅值之比为 1 : 2（偏差小于 2%）。',
        hint: '例如先在 50 Hz 记录，再把频率调到 100 Hz 记录；也可以点击"自动扫描 f"。',
        explain: 'Φ_m = U₁√2/(ωN₁)：电压决定磁通，频率越低，同样的电压在一个周期内"积累"的磁通越多。这正是变压器不能无限降低频率的原因。',
        check: (e) => {
          const pts = e._pts.filter((p) => p.PhiTh > 0);
          for (let i = 0; i < pts.length; i++) {
            for (let j = i + 1; j < pts.length; j++) {
              const a = pts[i];
              const b = pts[j];
              if (Math.abs(a.U1 / b.U1 - 1) > 0.01 || Math.abs(a.N1 / b.N1 - 1) > 0.01) continue;
              const lo = a.f <= b.f ? a : b;
              const hi = a.f <= b.f ? b : a;
              if (Math.abs(hi.f / lo.f - 2) > 0.05) continue;
              const dev = Math.abs(hi.Phi / lo.Phi - 0.5);
              if (dev < 0.02) return { done: true, progress: 1, note: `f = ${lo.f} Hz：Φ = ${sci(lo.Phi * 1e3, 3)} mWb；f = ${hi.f} Hz：Φ = ${sci(hi.Phi * 1e3, 3)} mWb` };
            }
          }
          return { done: false, progress: Math.min(0.85, 0.3 * Math.min(2, pts.length)), note: `已记录 ${pts.length} 个数据点（需要 U₁、N₁ 相同而频率加倍的两点）` };
        },
      },
      {
        id: 'sat',
        title: '观察铁芯饱和',
        prompt: '降低频率或提高电压，使磁感应强度 B_m 达到饱和值 B_sat（饱和度 ≥ 1），观察励磁电流急剧增大。',
        hint: '硅钢 B_sat = 1.6 T：把 U₁ 调到 8 V、N₁ 调到 100、频率降到 20 Hz 试试。',
        explain: '铁芯的磁化曲线在 B_sat 附近变得平坦：要建立同样的磁通需要极大的励磁电流。此时磁通无法在铁芯中建立，励磁电流由原边绕组电阻限制。',
        check: (e) => {
          const th = e._ensureTheory();
          const lin = P.linearMagnetizingCurrent(th.N1, th.U1, th.f, th.core);
          const ratio = lin > 0 ? th.I0 / lin : 0;
          const ok = th.sat >= 0.999 && ratio > 5;
          return {
            done: ok,
            progress: Math.min(0.95, Math.max(0, th.sat)),
            note: th.sat > 0 ? `饱和度 B_m/B_sat = ${th.sat.toFixed(2)}，I₀ = 线性值的 ${ratio.toFixed(1)} 倍` : '空气芯不会饱和',
          };
        },
      },
      {
        id: 'open',
        title: '测量空载电流',
        prompt: '把负载开关切到"开路（空载）"并记录一个数据点，确认副边电流为零、原边电流约等于励磁电流。',
        hint: '空载时原边电流很小（几十毫安），功率因数也很低——变压器空载时几乎只"吃"无功功率。',
        explain: '空载时副边没有电流，原边电流只用来建立磁通（励磁电流 I₀，与磁通同相、滞后电压 90°），外加一个很小的铁损有功分量。',
        check: (e) => {
          const p = e._pts.find((x) => x.load === 'open');
          const th = e._ensureTheory();
          const now = th.open ? 0.5 : 0;
          return {
            done: !!p && p.I2 === 0 && Math.abs(p.I1 / Math.max(1e-9, p.I0) - 1) < 0.05,
            progress: p ? 1 : now,
            note: p ? `空载：I₁ = ${fmtCur(p.I1).value} ${fmtCur(p.I1).unit}，I₀ = ${fmtCur(p.I0).value} ${fmtCur(p.I0).unit}` : '请把负载开关切到"开路（空载）"后记录一个数据点',
          };
        },
      },
    ];
  }

  defineKnowledge() {
    return [
      {
        title: '变压器与变压比',
        html: `原边线圈接交流电压，铁芯中建立交变磁通；同一磁通穿过副边线圈，感应出电压。理想变压器满足
        <div class="formula">U₁/U₂ = N₁/N₂，　n = N₂/N₁</div>
        匝数比 n 决定了电压是升还是降。注意：<b>变压比只由匝数比决定</b>，与频率、负载、铁芯材料都无关（实际变压器因漏磁略低）。`,
      },
      {
        title: '法拉第电磁感应与楞次定律',
        html: `线圈中的感应电动势等于穿过它的磁通链的变化率：
        <div class="formula">ε = −N·dΦ/dt</div>
        负号就是楞次定律：感应电动势总是阻碍磁通的变化。因此 ε₂ 比 Φ 滞后 90°，而端电压 u₂ 与 u₁ 同相（绕组极性使电压表读数为正）。`,
      },
      {
        title: '电压决定磁通',
        html: `正弦稳态下（忽略线圈电阻）原边电压全部用于建立磁通：
        <div class="formula">Φ_m = U₁·√2/(ω·N₁)，　B_m = Φ_m/S</div>
        由此得到一个反直觉的结论：<b>U₁ 固定时，频率越低磁通越大</b>。频率过低时 B_m 超过饱和值 B_sat，励磁电流急剧增大——这就是变压器不能无限降频、也不能接直流的原因。`,
      },
      {
        title: '互感与耦合系数',
        html: `两个线圈通过同一磁路耦合：
        <div class="formula">L = μ₀μᵣN²S/l，　M = k·√(L₁L₂)</div>
        耦合系数 k 描述有多少磁通同时穿过两个线圈：闭合铁芯 k ≈ 1，空气芯只有 0.1–0.3。k < 1 时副边电压低于理想值 U₂ = k·(N₂/N₁)·U₁。`,
      },
      {
        title: '损耗与效率',
        html: `实际变压器有三类损耗：
        <div class="formula">P_cu = I₁²R₁ + I₂²R₂，　P_e ∝ f²B²，　P_h ∝ f·B<sup>1.6</sup></div>
        铜损来自绕组电阻；涡流损耗来自铁芯中感应的环形电流（所以硅钢片要<b>叠压成薄片并相互绝缘</b>）；磁滞损耗来自磁畴反复翻转。效率
        <div class="formula">η = P₂/(P₂ + P_cu + P_fe)</div>
        轻载时铁损占主导，重载时铜损占主导，因此 η 随负载先升后降。`,
      },
      {
        title: '功率守恒与反射阻抗',
        html: `理想变压器不消耗能量：
        <div class="formula">U₁·I₁ = U₂·I₂，　I₁ = I₀ + (N₂/N₁)·I₂</div>
        副边接负载 R 时，原边"看到"的等效阻抗是
        <div class="formula">Z₁ = (N₁/N₂)²·R</div>
        这就是变压器能"变换阻抗"的原因：升压变压器把负载阻抗放大 n² 倍，因而从电源吸取的电流更小。`,
      },
    ];
  }

  defineExtensions() {
    return [
      { q: '为什么变压器不能变换直流电压？', a: '直流电压下 dΦ/dt = 0，磁通不变化，副边没有感应电动势；同时原边线圈的感抗为零，电流只受绕组电阻限制，会大得烧毁线圈。' },
      { q: '为什么硅钢片要叠压成薄片？', a: '整块铁芯中交变磁通会感应出很大的涡流，涡流既发热又消耗能量。把铁芯做成彼此绝缘的薄片后，涡流回路被切断，损耗 ∝ f²B²·t² 大幅下降。' },
      { q: '频率降低为什么会让铁芯饱和？', a: 'Φ_m = U₁√2/(ωN₁)：频率减半，磁通加倍。铁芯的磁化曲线在 B_sat 附近变平，要建立这么大的磁通需要极大的励磁电流。' },
      { q: '空气芯变压器为什么效率极低？', a: '空气的磁导率只有 μ₀，自感 L = μ₀N²S/l 很小，励磁电流极大（几乎短路）；同时耦合系数 k 只有 0.1–0.3，副边电压远低于匝数比。空气芯变压器只适合高频。' },
      { q: '为什么原边电流会随负载变化？', a: '副边电流产生的磁通会抵消原边磁通（楞次定律），原边必须增加电流来维持磁通不变。从电路角度看，负载 R 被"反射"到原边成为 (N₁/N₂)²·R。' },
      { q: '涡流损耗为什么在 U₁ 固定时与频率无关？', a: '涡流损耗 ∝ f²B²，而 B ∝ 1/f，两者相消：频率升高使磁通减小，但变化率更快，涡流损耗保持不变。磁滞损耗则随频率升高而下降。' },
    ];
  }

  defineGraphs() {
    return [
      new CustomPlot({
        title: '波形：U₁ / U₂ / Φ（2 个周期，竖线 = 当前相位）',
        height: 190,
        xLabel: 'θ / π',
        yLabel: 'V',
        legend: [
          { label: 'u₁', color: PALETTE.cyan },
          { label: 'u₂（虚线，与 u₁ 同相）', color: PALETTE.amber },
          { label: 'Φ（按比例缩放）', color: PALETTE.green },
        ],
        draw: function (g, w, h, e) {
          const th = e._ensureTheory();
          const amp = Math.max(th.U1 * Math.SQRT2, th.U2 * Math.SQRT2, 1e-6);
          const yr = [-1.2 * amp, 1.2 * amp];
          const R = this._axes(g, w, h, [0, 4], yr, { xTicks: [0, 1, 2, 3, 4], yTicks: niceTicks(yr[0], yr[1], 4) });
          const X = (u) => R.x0 + (R.pw * u) / 4;
          const Y = (v) => R.y0 + R.ph * (1 - (v - yr[0]) / (yr[1] - yr[0]));
          const kPhi = th.Phi > 0 ? (0.8 * th.U1 * Math.SQRT2) / th.Phi : 0;
          const N = 200;
          const curve = (fn, color, dash) => {
            g.strokeStyle = color;
            g.lineWidth = 1.8;
            g.shadowColor = color;
            g.shadowBlur = 5;
            if (dash) g.setLineDash([6, 4]);
            g.beginPath();
            for (let i = 0; i <= N; i++) {
              const a = (4 * Math.PI * i) / N;
              const x = X(i / N);
              const y = Y(fn(a));
              if (i === 0) g.moveTo(x, y);
              else g.lineTo(x, y);
            }
            g.stroke();
            g.setLineDash([]);
            g.shadowBlur = 0;
          };
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          curve((a) => th.U1 * Math.SQRT2 * Math.cos(a), PALETTE.cyan, false);
          curve((a) => th.U2 * Math.SQRT2 * Math.cos(a), PALETTE.amber, true);
          curve((a) => th.Phi * kPhi * Math.sin(a), PALETTE.green, false);
          const u = e._phaseVis;
          const x = X(u);
          g.strokeStyle = 'rgba(242,251,255,0.4)';
          g.lineWidth = 1;
          g.beginPath();
          g.moveTo(x, R.y0);
          g.lineTo(x, R.y0 + R.ph);
          g.stroke();
          const a = 4 * Math.PI * u;
          const dot = (v, color) => {
            g.fillStyle = color;
            g.beginPath();
            g.arc(x, Y(v), 2.6, 0, Math.PI * 2);
            g.fill();
          };
          dot(th.U1 * Math.SQRT2 * Math.cos(a), PALETTE.cyan);
          dot(th.U2 * Math.SQRT2 * Math.cos(a), PALETTE.amber);
          dot(th.Phi * kPhi * Math.sin(a), PALETTE.green);
          g.restore();
        },
      }),
      new CustomPlot({
        title: '副边电压 U₂ vs 变压比 N₂/N₁（直线，斜率 = k·U₁）',
        height: 190,
        xLabel: 'N₂/N₁',
        yLabel: 'U₂ (V)',
        legend: [
          { label: '理论直线', color: PALETTE.cyan },
          { label: '记录点', color: PALETTE.amber },
        ],
        draw: function (g, w, h, e) {
          const th = e._ensureTheory();
          const xhi = 10.5;
          const yhi = Math.max(th.k * th.U1 * xhi, th.U2, 0.5) * 1.05;
          const R = this._axes(g, w, h, [0, xhi], [0, yhi], { xTicks: niceTicks(0, xhi, 5), yTicks: niceTicks(0, yhi, 4) });
          const X = (r) => R.x0 + (R.pw * r) / xhi;
          const Y = (v) => R.y0 + R.ph * (1 - v / yhi);
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          g.strokeStyle = PALETTE.cyan;
          g.lineWidth = 2;
          g.shadowColor = PALETTE.cyan;
          g.shadowBlur = 6;
          g.beginPath();
          g.moveTo(X(0), Y(0));
          g.lineTo(X(xhi), Y(th.k * th.U1 * xhi));
          g.stroke();
          g.shadowBlur = 0;
          g.fillStyle = PALETTE.amber;
          for (const p of e._pts) {
            g.beginPath();
            g.arc(X(p.N2 / p.N1), Y(p.U2), 2.4, 0, Math.PI * 2);
            g.fill();
          }
          g.restore();
          g.save();
          const cx = X(Math.min(xhi, th.ratio));
          const cy = Y(Math.min(yhi, th.U2));
          g.strokeStyle = 'rgba(242,251,255,0.35)';
          g.lineWidth = 1;
          g.beginPath();
          g.moveTo(cx, R.y0);
          g.lineTo(cx, R.y0 + R.ph);
          g.moveTo(R.x0, cy);
          g.lineTo(R.x0 + R.pw, cy);
          g.stroke();
          g.fillStyle = '#fff';
          g.shadowColor = PALETTE.white;
          g.shadowBlur = 8;
          g.beginPath();
          g.arc(cx, cy, 3.2, 0, Math.PI * 2);
          g.fill();
          g.restore();
        },
      }),
      new CustomPlot({
        title: '效率 η vs 负载电阻 R（横轴为 lg R）',
        height: 190,
        xLabel: 'lg R (Ω)',
        yLabel: 'η',
        legend: [
          { label: '理论曲线', color: PALETTE.green },
          { label: '记录点', color: PALETTE.amber },
        ],
        draw: function (g, w, h, e) {
          const th = e._ensureTheory();
          const R = this._axes(g, w, h, [0, 2], [0, 1.05], { xTicks: [0, 1, 2], yTicks: [0, 0.25, 0.5, 0.75, 1] });
          const X = (lg) => R.x0 + (R.pw * lg) / 2;
          const Y = (v) => R.y0 + R.ph * (1 - v / 1.05);
          const curve = e.etaCurve();
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          g.strokeStyle = PALETTE.green;
          g.lineWidth = 2;
          g.shadowColor = PALETTE.green;
          g.shadowBlur = 6;
          g.beginPath();
          for (let i = 0; i < curve.length; i += 2) {
            const x = X(curve[i]);
            const y = Y(curve[i + 1]);
            if (i === 0) g.moveTo(x, y);
            else g.lineTo(x, y);
          }
          g.stroke();
          g.shadowBlur = 0;
          g.fillStyle = PALETTE.amber;
          for (const p of e._pts) {
            if (!Number.isFinite(p.R)) continue;
            g.beginPath();
            g.arc(X(Math.log10(p.R)), Y(p.etaMeas), 2.4, 0, Math.PI * 2);
            g.fill();
          }
          g.restore();
          if (th.open) return;
          g.save();
          const cx = X(Math.log10(Math.max(1, th.R)));
          const cy = Y(Math.min(1.05, th.eta));
          g.fillStyle = '#fff';
          g.shadowColor = PALETTE.white;
          g.shadowBlur = 8;
          g.beginPath();
          g.arc(cx, cy, 3.2, 0, Math.PI * 2);
          g.fill();
          g.restore();
        },
      }),
      new CustomPlot({
        title: '磁通幅值 Φ_m vs 频率 f（横轴为 lg f）',
        height: 190,
        xLabel: 'lg f (Hz)',
        yLabel: 'Φ_m (mWb)',
        legend: [
          { label: 'Φ ∝ 1/f', color: PALETTE.cyan },
          { label: '饱和磁通 Φ_sat', color: PALETTE.red },
        ],
        draw: function (g, w, h, e) {
          const th = e._ensureTheory();
          const lgLo = Math.log10(20);
          const lgHi = Math.log10(400);
          const phiSat = Number.isFinite(th.core.Bsat) ? th.core.Bsat * P.CORE_S : 0;
          const phiLo = P.fluxAmplitude(th.U1, 20, th.N1);
          const yhi = Math.max(phiLo, phiSat, th.Phi, 1e-6) * 1.12 * 1e3;
          const R = this._axes(g, w, h, [lgLo, lgHi], [0, yhi], { xTicks: [lgLo, Math.log10(50), 2, Math.log10(200), lgHi], yTicks: niceTicks(0, yhi, 4) });
          const X = (lg) => R.x0 + (R.pw * (lg - lgLo)) / (lgHi - lgLo);
          const Y = (v) => R.y0 + R.ph * (1 - (v * 1e3) / yhi);
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          g.strokeStyle = PALETTE.cyan;
          g.lineWidth = 2;
          g.shadowColor = PALETTE.cyan;
          g.shadowBlur = 6;
          g.beginPath();
          const N = 120;
          for (let i = 0; i <= N; i++) {
            const f = 20 * 20 ** (i / N);
            const x = X(Math.log10(f));
            const y = Y(P.fluxAmplitude(th.U1, f, th.N1));
            if (i === 0) g.moveTo(x, y);
            else g.lineTo(x, y);
          }
          g.stroke();
          g.shadowBlur = 0;
          if (phiSat > 0) {
            g.strokeStyle = PALETTE.red;
            g.lineWidth = 1.6;
            g.setLineDash([5, 4]);
            g.beginPath();
            g.moveTo(X(lgLo), Y(phiSat));
            g.lineTo(X(lgHi), Y(phiSat));
            g.stroke();
            g.setLineDash([]);
          }
          g.fillStyle = PALETTE.amber;
          for (const p of e._pts) {
            g.beginPath();
            g.arc(X(Math.log10(p.f)), Y(p.Phi), 2.4, 0, Math.PI * 2);
            g.fill();
          }
          g.restore();
          g.save();
          const cx = X(Math.log10(Math.max(20, Math.min(400, th.f))));
          const cy = Y(Math.min(yhi * 1e-3, th.Phi));
          g.fillStyle = '#fff';
          g.shadowColor = PALETTE.white;
          g.shadowBlur = 8;
          g.beginPath();
          g.arc(cx, cy, 3.2, 0, Math.PI * 2);
          g.fill();
          g.restore();
        },
      }),
      new LinePlot({
        title: '电表读数随时间（U₂ / I₂ / I₁）',
        window: 20,
        yLabel: 'V · A',
        xLabel: 't (s)',
        series: [
          { label: 'U₂ (V)', color: PALETTE.amber, get: (e) => e.state[S.U2M] },
          { label: 'I₂ (A)', color: PALETTE.cyan, get: (e) => e.state[S.I2M] },
          { label: 'I₁ (A)', color: PALETTE.green, get: (e) => e.state[S.I1M] },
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
    const cable = (pts, material, r = 0.003) => this.root.add(tubeCable(pts, r, material));

    // —— 底板 ——
    const base = add(new THREE.BoxGeometry(BASE_W, BASE_T, BASE_D), mat.blackAnodized);
    base.position.set(0, BASE_T / 2, 0);

    // —— 铁芯：叠压硅钢片 ——
    const coreA = mat.std({ color: 0x2a2f36, metalness: 0.95, roughness: 0.52 });
    const coreB = mat.std({ color: 0x3b424b, metalness: 0.95, roughness: 0.46 });
    const LAM = 10;
    const lamT = CORE_DEPTH / LAM;
    const coreGroup = new THREE.Group();
    coreGroup.position.set(CORE_CX, CORE_CY, 0);
    this.root.add(coreGroup);
    const legGeo = new THREE.BoxGeometry(CORE_LEG, CORE_OUT - 2 * CORE_LEG, lamT - 0.0006);
    const yokeGeo = new THREE.BoxGeometry(CORE_OUT, CORE_LEG, lamT - 0.0006);
    for (let i = 0; i < LAM; i++) {
      const z = -CORE_DEPTH / 2 + lamT * (i + 0.5);
      const m = i % 2 ? coreB : coreA;
      for (const sx of [-1, 1]) {
        const leg = add(legGeo, m, true, true, coreGroup);
        leg.position.set(sx * LEG_DX, 0, z);
      }
      for (const sy of [-1, 1]) {
        const yoke = add(yokeGeo, m, true, true, coreGroup);
        yoke.position.set(0, sy * LEG_DX, z);
      }
    }
    for (const sx of [-1, 1]) {
      const foot = add(new THREE.BoxGeometry(0.05, CORE_FOOT, CORE_DEPTH + 0.012), mat.rubber);
      foot.position.set(CORE_CX + sx * (CORE_OUT / 2 - 0.03), BASE_T + CORE_FOOT / 2, 0);
    }

    // —— 绕组：铜漆包线 ——
    const wireTex = drawnTexture(drawWire, { w: 32, h: 256, wrap: true });
    const coilGeo = new THREE.CylinderGeometry(1, 1, COIL_H, 56, 1, true);
    const flangeGeo = new THREE.CylinderGeometry(1.15, 1.15, 0.007, 56);
    const mkCoil = (x) => {
      const group = new THREE.Group();
      group.position.set(x, CORE_CY, 0);
      this.root.add(group);
      const tex = wireTex.clone();
      tex.needsUpdate = true;
      const cm = new THREE.MeshStandardMaterial({ map: tex, metalness: 0.85, roughness: 0.4 });
      cm.userData.shared = false;
      add(coilGeo, cm, true, true, group);
      for (const sy of [-1, 1]) {
        const fl = add(flangeGeo, mat.plasticAmber, true, true, group);
        fl.position.y = sy * (COIL_H / 2 + 0.0035);
      }
      // 接线板与接线柱
      const block = add(new THREE.BoxGeometry(0.03, COIL_H * 0.86, 0.014), mat.plasticBlack);
      block.position.set(x, CORE_CY, 0.051);
      for (const sy of [-1, 1]) {
        const post = add(new THREE.CylinderGeometry(0.0055, 0.0055, 0.014, 16).rotateX(Math.PI / 2), mat.brass);
        post.position.set(x, CORE_CY + sy * TERM_DY, TERM_Z - 0.004);
        const cap = add(new THREE.CylinderGeometry(0.0075, 0.0075, 0.006, 16).rotateX(Math.PI / 2), sy > 0 ? mat.plasticRed : mat.plasticBlack);
        cap.position.set(x, CORE_CY + sy * TERM_DY, TERM_Z + 0.004);
      }
      return { group, tex };
    };
    this.coil1 = mkCoil(LEG_LX);
    this.coil2 = mkCoil(LEG_RX);

    // —— 磁力线：沿铁芯的动态发光闭合线 ——
    const dashTex = drawnTexture(drawDash, { w: 128, h: 16, wrap: true });
    const mkLoop = (inset, z, radius, dir) => {
      const a = CORE_OUT / 2 - inset;
      const r = Math.min(0.02, a * 0.4);
      const pts = [];
      const seg = 10;
      const corners = [
        [a - r, a - r, 0],
        [-(a - r), a - r, Math.PI / 2],
        [-(a - r), -(a - r), Math.PI],
        [a - r, -(a - r), Math.PI * 1.5],
      ];
      for (const [cx, cy, a0] of corners) {
        for (let i = 0; i <= seg; i++) {
          const t = a0 + ((i / seg) * Math.PI) / 2;
          pts.push(new THREE.Vector3(cx + r * Math.cos(t), cy + r * Math.sin(t), 0));
        }
      }
      const curve = new THREE.CatmullRomCurve3(pts, true);
      const tex = dashTex.clone();
      tex.needsUpdate = true;
      tex.repeat.set(12, 1);
      const m = new THREE.MeshBasicMaterial({ map: tex, color: 0x3ff0d0, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false });
      m.userData.shared = false;
      const mesh = new THREE.Mesh(new THREE.TubeGeometry(curve, 260, radius, 6, true), m);
      mesh.position.set(CORE_CX, CORE_CY, z);
      mesh.renderOrder = 2;
      this.root.add(mesh);
      this._loops.push({ mesh, mat: m, tex, dir });
    };
    mkLoop(0.007, CORE_DEPTH / 2 + 0.004, 0.0017, 1);
    mkLoop(0.027, CORE_DEPTH / 2 + 0.004, 0.0015, -1);
    mkLoop(-0.014, 0.0, 0.0016, 1);
    mkLoop(-0.034, 0.0, 0.0014, -1);

    // —— 信号发生器（交流电源）——
    const sgBox = add(new THREE.BoxGeometry(SG_W, SG_H, SG_D), mat.darkMetal);
    sgBox.position.set(SG_X, BASE_T + SG_H / 2, SG_Z);
    this.sgCanvas = document.createElement('canvas');
    this.sgCanvas.width = 512;
    this.sgCanvas.height = 200;
    this.sgCtx = this.sgCanvas.getContext('2d');
    this.sgTex = new THREE.CanvasTexture(this.sgCanvas);
    this.sgTex.colorSpace = THREE.SRGBColorSpace;
    const sgMat = new THREE.MeshStandardMaterial({ map: this.sgTex, roughness: 0.5, metalness: 0.2, emissive: 0xffffff, emissiveMap: this.sgTex, emissiveIntensity: 0.25 });
    sgMat.userData.shared = false;
    const sgPanel = add(new THREE.PlaneGeometry(SG_W - 0.02, SG_H - 0.02), sgMat, false, false);
    sgPanel.position.set(SG_X, BASE_T + SG_H / 2, SG_ZF + 0.0006);
    const mkKnob = (x, y) => {
      const g = new THREE.Group();
      g.position.set(x, y, SG_ZF + 0.008);
      this.root.add(g);
      add(new THREE.CylinderGeometry(0.016, 0.018, 0.014, 36).rotateX(Math.PI / 2), mat.steel, true, true, g);
      const mark = add(new THREE.BoxGeometry(0.003, 0.011, 0.002), mat.glow(0x58dcff, 1.5), false, false, g);
      mark.position.set(0, 0.009, 0.0075);
      return g;
    };
    const knobY = BASE_T + SG_H / 2 - 0.0025;
    this.knobU = mkKnob(SG_X + 0.03, knobY);
    this.knobF = mkKnob(SG_X + 0.08, knobY);
    const sgTermGeo = new THREE.CylinderGeometry(0.006, 0.006, 0.016, 18).rotateX(Math.PI / 2);
    const sgA = [SG_X - 0.085, BASE_T + 0.02, SG_ZF + 0.008];
    const sgB = [SG_X - 0.045, BASE_T + 0.02, SG_ZF + 0.008];
    const t1 = add(sgTermGeo, mat.brass);
    t1.position.set(sgA[0], sgA[1], sgA[2]);
    const t2 = add(sgTermGeo, mat.brass);
    t2.position.set(sgB[0], sgB[1], sgB[2]);

    // —— 示波器 ——
    this.scope = new THREE.Group();
    this.scope.position.set(SC_X, BASE_T, SC_Z);
    this.scope.rotation.x = -0.1;
    this.root.add(this.scope);
    const scBox = add(new THREE.BoxGeometry(SC_W, SC_H, SC_D), mat.darkMetal, true, true, this.scope);
    scBox.position.set(0, SC_H / 2, 0);
    this.scCanvas = document.createElement('canvas');
    this.scCanvas.width = 512;
    this.scCanvas.height = 320;
    this.scCtx = this.scCanvas.getContext('2d');
    this.scTex = new THREE.CanvasTexture(this.scCanvas);
    this.scTex.colorSpace = THREE.SRGBColorSpace;
    this.scMat = new THREE.MeshBasicMaterial({ map: this.scTex });
    this.scMat.userData.shared = false;
    const screen = add(new THREE.PlaneGeometry(0.176, 0.11), this.scMat, false, false, this.scope);
    screen.position.set(-0.032, SC_H * 0.56, SC_D / 2 + 0.0012);
    const bezel = add(new THREE.BoxGeometry(0.196, 0.13, 0.004), mat.blackAnodized, false, false, this.scope);
    bezel.position.set(-0.032, SC_H * 0.56, SC_D / 2 - 0.0008);
    for (let i = 0; i < 3; i++) {
      const k = add(new THREE.CylinderGeometry(0.012, 0.013, 0.012, 28).rotateX(Math.PI / 2), mat.steel, true, true, this.scope);
      k.position.set(0.1, SC_H * (0.76 - i * 0.2), SC_D / 2 + 0.006);
    }
    const led = add(new THREE.SphereGeometry(0.004, 12, 8), mat.glow(0x7dffb0, 1.4), false, false, this.scope);
    led.position.set(0.1, SC_H * 0.14, SC_D / 2 + 0.002);

    // —— 滑线变阻器（负载）——
    const rhTubeMat = new THREE.MeshStandardMaterial({ map: wireTex.clone(), color: 0x6a6c72, metalness: 0.75, roughness: 0.55 });
    rhTubeMat.userData.shared = false;
    rhTubeMat.map.needsUpdate = true;
    rhTubeMat.map.repeat.set(1, 12);
    const rhTube = add(new THREE.CylinderGeometry(RH_R, RH_R, RH_LEN, 36).rotateZ(Math.PI / 2), rhTubeMat);
    rhTube.position.set(RH_X, RH_Y, RH_Z);
    for (const sx of [-1, 1]) {
      const br = add(new THREE.BoxGeometry(0.012, RH_Y - BASE_T + 0.012, 0.05), mat.darkMetal);
      br.position.set(RH_X + sx * (RH_LEN / 2 + 0.006), BASE_T + (RH_Y - BASE_T + 0.012) / 2, RH_Z);
      const post = add(new THREE.CylinderGeometry(0.005, 0.005, 0.02, 14).rotateX(Math.PI / 2), mat.brass);
      post.position.set(RH_X + sx * (RH_LEN / 2 + 0.012), RH_Y, RH_Z + 0.03);
    }
    const bar = add(new THREE.CylinderGeometry(0.004, 0.004, RH_LEN + 0.02, 16).rotateZ(Math.PI / 2), mat.steel);
    bar.position.set(RH_X, RH_Y + RH_BAR, RH_Z);
    const barPost = add(new THREE.CylinderGeometry(0.005, 0.005, 0.02, 14).rotateX(Math.PI / 2), mat.brass);
    barPost.position.set(RH_X - RH_LEN / 2 - 0.012, RH_Y + RH_BAR, RH_Z + 0.03);
    this.slider = new THREE.Group();
    this.slider.position.set(SLIDER_X0, RH_Y + RH_BAR, RH_Z);
    this.root.add(this.slider);
    add(new THREE.BoxGeometry(0.026, 0.018, 0.03), mat.plasticRed, true, true, this.slider);
    add(new THREE.BoxGeometry(0.006, RH_BAR - RH_R + 0.006, 0.008), mat.brass, true, true, this.slider).position.set(0, -(RH_BAR - RH_R + 0.006) / 2, 0);

    // —— 白炽灯泡（功率指示）——
    const socket = add(new THREE.CylinderGeometry(0.022, 0.027, 0.03, 28), mat.plasticBlack);
    socket.position.set(LAMP_X, BASE_T + 0.015, LAMP_Z);
    const neck = add(new THREE.CylinderGeometry(0.015, 0.018, 0.024, 24), mat.brass);
    neck.position.set(LAMP_X, BASE_T + 0.042, LAMP_Z);
    const glass = mat.glass.clone();
    glass.userData.shared = false;
    glass.opacity = 0.07;
    glass.envMapIntensity = 0.5;
    glass.side = THREE.FrontSide;
    const bulb = add(new THREE.SphereGeometry(0.034, 32, 24), glass, false, false);
    bulb.position.set(LAMP_X, BASE_T + 0.088, LAMP_Z);
    this.filMat = new THREE.MeshBasicMaterial({ color: 0xffb060 });
    this.filMat.userData.shared = false;
    const fil = add(new THREE.TorusGeometry(0.008, 0.0011, 8, 28), this.filMat, false, false);
    fil.position.set(LAMP_X, BASE_T + 0.086, LAMP_Z);
    this.haloMat = new THREE.MeshBasicMaterial({ color: 0xffb060, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
    this.haloMat.userData.shared = false;
    const halo = add(new THREE.SphereGeometry(0.05, 24, 16), this.haloMat, false, false);
    halo.position.copy(bulb.position);
    const lampA = [LAMP_X - 0.016, BASE_T + 0.014, LAMP_Z + 0.03];
    const lampB = [LAMP_X + 0.016, BASE_T + 0.014, LAMP_Z + 0.03];
    for (const p of [lampA, lampB]) {
      const post = add(sgTermGeo, mat.brass);
      post.position.set(p[0], p[1], p[2] - 0.004);
    }

    // —— 四只指针式电表 ——
    const termGeo = new THREE.CylinderGeometry(0.0055, 0.0055, 0.014, 16).rotateX(Math.PI / 2);
    const needleGeo = new THREE.BoxGeometry(0.0018, 0.03, 0.001).translate(0, 0.014, 0);
    const hubGeo = new THREE.CylinderGeometry(0.004, 0.004, 0.003, 16).rotateX(Math.PI / 2);
    for (const d of METERS) {
      const box = add(new THREE.BoxGeometry(METER_W, METER_H, METER_D), mat.darkMetal);
      box.position.set(d.x, BASE_T + METER_H / 2, METER_Z);
      const cv = document.createElement('canvas');
      cv.width = 256;
      cv.height = 256;
      const tex = new THREE.CanvasTexture(cv);
      tex.colorSpace = THREE.SRGBColorSpace;
      const fm = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.45, metalness: 0.1, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.28 });
      fm.userData.shared = false;
      const face = add(new THREE.PlaneGeometry(0.082, 0.082), fm, false, false);
      const faceY = BASE_T + METER_H * 0.55;
      face.position.set(d.x, faceY, METER_ZF + 0.0006);
      const needle = new THREE.Group();
      needle.position.set(d.x, faceY - 0.0131, METER_ZF + 0.003);
      this.root.add(needle);
      add(needleGeo, mat.glow(0xffb454, 1.6), false, false, needle);
      add(hubGeo, mat.steel, false, false, needle);
      for (const sx of [-1, 1]) {
        const post = add(termGeo, mat.brass);
        post.position.set(d.x + sx * 0.035, BASE_T + 0.016, METER_ZF + 0.007);
      }
      this._meters.push({ def: d, cv, ctx: cv.getContext('2d'), tex, needle, range: d.unit === 'V' ? 10 : 1 });
    }

    // —— 线缆 ——
    const primTop = [LEG_LX, CORE_CY + TERM_DY, TERM_Z + 0.006];
    const primBot = [LEG_LX, CORE_CY - TERM_DY, TERM_Z + 0.006];
    const secTop = [LEG_RX, CORE_CY + TERM_DY, TERM_Z + 0.006];
    const secBot = [LEG_RX, CORE_CY - TERM_DY, TERM_Z + 0.006];
    const mt = (x, sx) => [x + sx * 0.035, BASE_T + 0.016, METER_ZF + 0.012];
    const rhL = [RH_X - RH_LEN / 2 - 0.012, RH_Y, RH_Z + 0.04];
    const rhB = [RH_X - RH_LEN / 2 - 0.012, RH_Y + RH_BAR, RH_Z + 0.04];
    cable([sgA, [SG_X - 0.06, 0.02, 0.02], [-0.4, 0.02, 0.14], mt(-0.37, -1)], mat.plasticRed);
    cable([mt(-0.37, 1), [-0.31, 0.03, 0.17], [LEG_LX - 0.02, 0.07, 0.11], primTop], mat.plasticRed);
    cable([primBot, [LEG_LX - 0.03, 0.05, 0.1], [-0.36, 0.02, 0.04], sgB], mat.rubber);
    cable([mt(-0.5, -1), [-0.52, 0.02, 0.12], [-0.52, 0.02, 0.02], sgA], mat.plasticRed, 0.0022);
    cable([mt(-0.5, 1), [-0.44, 0.02, 0.12], [-0.42, 0.02, 0.02], sgB], mat.rubber, 0.0022);
    cable([secTop, [LEG_RX + 0.02, 0.07, 0.11], [0.03, 0.03, 0.17], mt(0.1, -1)], mat.plasticAmber);
    cable([mt(0.1, 1), [0.17, 0.02, 0.16], [0.25, 0.03, 0.13], rhL], mat.plasticRed);
    cable([rhB, [0.24, 0.06, 0.14], [LEG_RX + 0.04, 0.05, 0.1], secBot], mat.rubber);
    cable([mt(0.23, -1), [0.21, 0.02, 0.17], [0.26, 0.03, 0.12], rhL], mat.plasticRed, 0.0022);
    cable([mt(0.23, 1), [0.28, 0.02, 0.17], [0.27, 0.05, 0.13], rhB], mat.rubber, 0.0022);
    cable([lampA, [0.5, 0.02, 0.1], [0.36, 0.02, 0.16], rhL], mat.plasticAmber, 0.0022);
    cable([lampB, [0.52, 0.02, 0.13], [0.38, 0.03, 0.18], rhB], mat.rubber, 0.0022);

    // —— 空间标签（世界坐标）——
    const L = this.ctx.labels;
    const world = (x, y, z) => _w.set(x, y + LAB.benchY, z);
    const T = () => this._th || this._ensureTheory();
    this.labN1 = L.add({ text: () => `原边 N₁ = ${this.params.N1} 匝`, position: () => world(LEG_LX - 0.02, CORE_CY + COIL_H / 2 + 0.03, 0.04), color: 'cyan', offset: [0, -4] });
    this.labN2 = L.add({ text: () => `副边 N₂ = ${this.params.N2} 匝`, position: () => world(LEG_RX + 0.02, CORE_CY + COIL_H / 2 + 0.03, 0.04), color: 'amber', offset: [0, -4] });
    this.labPhi = L.add({
      text: () => {
        const th = T();
        return `Φ_m = ${sci(th.Phi * 1e3, 3)} mWb · B = ${th.B.toFixed(2)} T${th.saturated ? ' · 饱和' : ''}`;
      },
      position: () => world(CORE_CX, CORE_CY + CORE_OUT / 2 + 0.035, 0),
      color: 'green',
      offset: [0, -4],
    });
    this.labSrc = L.add({ text: () => `U₁ = ${this.params.U1.toFixed(1)} V · f = ${this.params.f.toFixed(0)} Hz`, position: () => world(SG_X, BASE_T + SG_H + 0.03, SG_Z), color: 'cyan', offset: [0, -4] });
    this.labScope = L.add({ text: () => '示波器：u₁ / u₂ / Φ', position: () => world(SC_X - 0.02, BASE_T + SC_H + 0.03, SC_Z), color: 'white', cls: 'plain', offset: [0, -4] });
    this.labR = L.add({
      text: () => (this.params.load === 'open' ? 'R = ∞（开路）' : `R = ${this.params.R.toFixed(1)} Ω`),
      position: () => world(RH_X, RH_Y + RH_BAR + 0.05, RH_Z),
      color: 'white',
      offset: [0, -4],
    });
    this.labLamp = L.add({ text: () => `P₂ = ${T().P2.toFixed(3)} W`, position: () => world(LAMP_X, BASE_T + 0.15, LAMP_Z), color: 'amber', offset: [0, -4] });
    this.labNote = L.add({ text: () => `I₀ = ${fmtCur(T().I0).value} ${fmtCur(T().I0).unit} · η = ${(T().eta * 100).toFixed(1)}%`, position: () => world(CORE_CX, CORE_CY - CORE_OUT / 2 - 0.012, 0.05), color: 'white', cls: 'plain', offset: [0, -2] });
    this._labels.push(this.labN1, this.labN2, this.labPhi, this.labSrc, this.labScope, this.labR, this.labLamp, this.labNote);
    for (const m of this._meters) {
      const lab = L.add({
        text: () => `${m.def.title} 量程 ${m.def.unit === 'V' ? m.range.toFixed(m.range >= 10 ? 0 : 1) + ' V' : fmtRange(m.range)}`,
        position: () => world(m.def.x, BASE_T + 0.012, METER_ZF + 0.03),
        color: 'white',
        cls: 'plain',
        offset: [0, -2],
      });
      this._labels.push(lab);
    }

    // —— 拖拽：滑线变阻器滑片（改变 R）——
    this.ctx.drag.add(this.slider, {
      plane: () => this._dragPlane.setFromNormalAndCoplanarPoint(_v.set(0, 0, 1), _w.set(RH_X, RH_Y + RH_BAR + LAB.benchY, RH_Z)),
      onStart: () => {
        this._wasPaused = this.ctx.app.sim.paused;
        this.ctx.app.sim.paused = true;
      },
      onDrag: (pt) => {
        const u = Math.min(1, Math.max(0, (pt.x - SLIDER_X0) / (SLIDER_X1 - SLIDER_X0)));
        this.setParam('R', Math.round((1 + 99 * u) * 2) / 2);
      },
      onEnd: () => {
        this.ctx.app.sim.paused = this._wasPaused;
        this.ctx.app.ui.syncTransport();
      },
    });

    // —— 拖拽：信号发生器旋钮（改变 U₁ / f）——
    const knobDrag = (obj, key, min, max) => {
      let a0 = 0;
      let v0 = 0;
      const cy = obj.position.y + LAB.benchY;
      const cx = obj.position.x;
      this.ctx.drag.add(obj, {
        plane: () => this._dragPlane.setFromNormalAndCoplanarPoint(_v.set(0, 0, 1), _w.set(cx, cy, obj.position.z)),
        onStart: (pt) => {
          this._wasPaused = this.ctx.app.sim.paused;
          this.ctx.app.sim.paused = true;
          a0 = Math.atan2(pt.y - cy, pt.x - cx);
          v0 = this.params[key];
        },
        onDrag: (pt) => {
          const a = Math.atan2(pt.y - cy, pt.x - cx);
          let d = a - a0;
          if (d > Math.PI) d -= 2 * Math.PI;
          else if (d < -Math.PI) d += 2 * Math.PI;
          a0 = a;
          v0 = Math.min(max, Math.max(min, v0 + (d / (2 * Math.PI)) * (max - min) * 1.2));
          this.setParam(key, key === 'f' ? Math.round(v0) : Math.round(v0 * 10) / 10);
        },
        onEnd: () => {
          this.ctx.app.sim.paused = this._wasPaused;
          this.ctx.app.ui.syncTransport();
        },
      });
    };
    knobDrag(this.knobU, 'U1', 1, 20);
    knobDrag(this.knobF, 'f', 20, 400);

    this._updateCoils();

    // —— 初始绘制：表盘、信号发生器面板与示波器 ——
    const th0 = this._ensureTheory();
    for (const m of this._meters) {
      drawMeterFace(m.ctx, 256, 256, m.def.unit, m.def.unit === 'V' ? `× ${m.range.toFixed(m.range >= 10 ? 0 : 1)} V` : `× ${fmtRange(m.range)}`);
      m.tex.needsUpdate = true;
    }
    drawSourcePanel(this.sgCtx, 512, 200, this.params.U1, this.params.f);
    this.sgTex.needsUpdate = true;
    this._drawScope(0, th0);
  }

  _updateCoils() {
    const q = this.params;
    this._coilKey = `${q.N1}|${q.N2}`;
    for (const [c, N] of [
      [this.coil1, q.N1],
      [this.coil2, q.N2],
    ]) {
      const r = coilRadius(N);
      c.group.scale.set(r, 1, r);
      c.tex.repeat.set(1, turnsVisible(N) / 4);
    }
  }

  // ------------------------------------------------------------------ 物理
  _ensureTheory() {
    const q = this.params;
    const key = `${q.N1}|${q.N2}|${q.U1}|${q.f}|${q.R}|${q.load}|${q.core}`;
    if (this._thKey === key && this._th) return this._th;
    this._thKey = key;
    const R = q.load === 'open' ? Infinity : q.R;
    const th = P.solve({ N1: q.N1, N2: q.N2, U1: q.U1, f: q.f, R, core: q.core });
    th.key = key;
    this._th = th;
    return th;
  }

  _initState() {
    this.allocState(N_STATE);
    const th = this._ensureTheory();
    const s = this.state;
    s[S.PHASE] = 0;
    s[S.U1M] = th.U1;
    s[S.U2M] = th.U2;
    s[S.I1M] = th.I1;
    s[S.I2M] = th.I2;
    s[S.P2M] = th.P2;
    s[S.PHIM] = th.Phi;
    s[S.I0M] = th.I0;
    s[S.ETAM] = th.eta;
  }

  _afterReset() {
    this._scKey = '';
  }

  _afterRestore() {
    this._sweep = null;
    this._scKey = '';
  }

  onSeek() {
    this._sweep = null;
    this._scKey = '';
  }

  _step(h) {
    const th = this._ensureTheory();
    const s = this.state;
    let ph = s[S.PHASE] + th.omega * this.params.rate * h;
    if (ph > WRAP) ph -= WRAP;
    s[S.PHASE] = ph;
    const km = 1 - Math.exp(-h / TAU_METER);
    s[S.U1M] += (th.U1 - s[S.U1M]) * km;
    s[S.U2M] += (th.U2 - s[S.U2M]) * km;
    s[S.I1M] += (th.I1 - s[S.I1M]) * km;
    s[S.I2M] += (th.I2 - s[S.I2M]) * km;
    s[S.I0M] += (th.I0 - s[S.I0M]) * km;
    s[S.ETAM] += (th.eta - s[S.ETAM]) * km;
    s[S.PHIM] += (th.Phi - s[S.PHIM]) * (1 - Math.exp(-h / TAU_FLUX));
    s[S.P2M] += (th.P2 - s[S.P2M]) * (1 - Math.exp(-h / TAU_LAMP));
    // 铁芯磁致伸缩的嗡鸣：频率是电源频率的两倍，电压越高、负载越重越响
    const load = th.open ? 0.4 : 1;
    this.ctx.audio?.hum?.('transformer', { freq: 2 * this.params.f, gain: 0.008 + 0.03 * Math.min(1, this.params.U1 / 20) * load });
    if (this._sweep) this._advanceSweep(h);
  }

  /** 插值读取电角度（处理相位回绕） */
  _phaseAt(alpha) {
    const a = this.prev[S.PHASE];
    let d = this.state[S.PHASE] - a;
    if (d < -WRAP / 2) d += WRAP;
    return a + d * alpha;
  }

  // ------------------------------------------------------------------ 测量
  recordPoint(silent = false) {
    const th = this._ensureTheory();
    const s = this.state;
    const open = th.open;
    const p = {
      N1: th.N1,
      N2: th.N2,
      U1: s[S.U1M],
      U2: s[S.U2M],
      I1: s[S.I1M],
      I2: s[S.I2M],
      I0: s[S.I0M],
      Phi: s[S.PHIM],
      U2th: th.U2,
      I1th: th.I1,
      I2th: th.I2,
      PhiTh: th.Phi,
      eta: th.eta,
      etaMeas: 0,
      f: th.f,
      R: open ? Infinity : th.R,
      core: th.core.id,
      load: this.params.load,
      settled: false,
    };
    const P2m = p.U2 * p.I2;
    const P1m = p.U1 * p.I1 * th.cosPhi;
    p.etaMeas = P1m > 0 ? Math.min(1, P2m / P1m) : 0;
    p.settled = Math.abs(p.U2 / Math.max(1e-9, th.U2) - 1) < 0.03 && Math.abs(p.I1 / Math.max(1e-9, th.I1) - 1) < 0.03 && Math.abs(p.Phi / Math.max(1e-12, th.Phi) - 1) < 0.03;
    this._pts.push(p);
    if (this._pts.length > 200) this._pts.shift();
    if (!silent) this.ctx.ui.toast(`已记录：U₂ = ${p.U2.toFixed(3)} V，I₂ = ${fmtCur(p.I2).value} ${fmtCur(p.I2).unit}，η = ${(p.etaMeas * 100).toFixed(1)}%`, 'info', 2400);
    return p;
  }

  clearData() {
    this._pts = [];
    this._sweep = null;
    this.ctx.ui.toast('已清除测量数据', 'info', 2000);
  }

  startSweep(kind) {
    const vals = [];
    if (kind === 'R') {
      if (this.params.load === 'open') this.setParam('load', 'on');
      for (let i = 0; i < 14; i++) vals.push(Math.max(1, Math.round(10 ** ((2 * i) / 13) * 2) / 2));
    } else {
      // 包含 50 Hz 与 100 Hz（频率加倍），便于验证 Φ ∝ 1/f
      for (const v of [20, 25, 30, 40, 50, 60, 80, 100, 125, 160, 200, 250, 320, 400]) vals.push(v);
    }
    // 每点保持 0.7 s：电表时间常数 0.16 s，约 4.4 个时间常数后读数稳定（偏差 < 1.5%）
    this._sweep = { kind, vals, i: 0, t: 0, hold: 0.7 };
    this.setParam(kind, vals[0]);
    this.ctx.ui.toast(kind === 'R' ? '开始自动扫描负载电阻 R…' : '开始自动扫描频率 f…', 'info', 2600);
  }

  _advanceSweep(h) {
    const sw = this._sweep;
    if (!sw) return;
    sw.t += h;
    if (sw.t < sw.hold) return;
    sw.t = 0;
    this.recordPoint(true);
    sw.i++;
    if (sw.i >= sw.vals.length) {
      this._sweep = null;
      this.ctx.ui.toast(`扫描完成：共记录 ${sw.vals.length} 个数据点`, 'good', 3600);
      return;
    }
    this.setParam(sw.kind, sw.vals[sw.i]);
  }

  /** 效率–负载电阻理论曲线 [lgR0, η0, lgR1, η1, …]（按参数缓存） */
  etaCurve() {
    const th = this._ensureTheory();
    const key = `${this._thKey}`;
    if (this._curveKey === key && this._etaCurve) return this._etaCurve;
    const n = 80;
    const out = new Float64Array((n + 1) * 2);
    for (let i = 0; i <= n; i++) {
      const lg = (2 * i) / n;
      const s = P.solve({ N1: th.N1, N2: th.N2, U1: th.U1, f: th.f, R: 10 ** lg, core: th.core.id });
      out[i * 2] = lg;
      out[i * 2 + 1] = s.eta;
    }
    this._curveKey = key;
    this._etaCurve = out;
    return out;
  }

  // ------------------------------------------------------------------ 画面同步
  _drawScope(theta, th) {
    const g = this.scCtx;
    const W = 512;
    const H = 320;
    g.fillStyle = '#03080b';
    g.fillRect(0, 0, W, H);
    g.strokeStyle = 'rgba(120,220,255,0.13)';
    g.lineWidth = 1;
    g.beginPath();
    for (let i = 1; i < 8; i++) {
      const x = (W * i) / 8;
      g.moveTo(x, 0);
      g.lineTo(x, H);
    }
    for (let i = 1; i < 4; i++) {
      const y = (H * i) / 4;
      g.moveTo(0, y);
      g.lineTo(W, y);
    }
    g.stroke();
    const vAmp = Math.max(th.U1 * Math.SQRT2, th.U2 * Math.SQRT2, 1e-6);
    const cy1 = H * 0.27;
    const a1 = H * 0.19;
    const cy2 = H * 0.76;
    const a2 = H * 0.17;
    const N = 180;
    const trace = (cy, a, fn, color, dash) => {
      g.strokeStyle = color;
      g.lineWidth = 2.4;
      g.lineJoin = 'round';
      if (dash) g.setLineDash([7, 5]);
      else g.setLineDash([]);
      g.beginPath();
      for (let i = 0; i <= N; i++) {
        const u = i / N;
        const x = u * W;
        const y = cy - a * fn(4 * Math.PI * u);
        if (i === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.stroke();
      g.setLineDash([]);
    };
    trace(cy1, a1, (t) => (th.U1 * Math.SQRT2 * Math.cos(t)) / vAmp, '#6fe6ff', false);
    trace(cy1, a1, (t) => (th.U2 * Math.SQRT2 * Math.cos(t)) / vAmp, '#ffb454', true);
    trace(cy2, a2, (t) => Math.sin(t), '#7dffb0', false);
    const span = 4 * Math.PI;
    const u = (((theta % span) + span) % span) / span;
    const x = u * W;
    g.strokeStyle = 'rgba(242,251,255,0.42)';
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(x, 4);
    g.lineTo(x, H - 4);
    g.stroke();
    const t = span * u;
    const dot = (cy, a, v, color) => {
      g.fillStyle = color;
      g.beginPath();
      g.arc(x, cy - a * v, 4.5, 0, Math.PI * 2);
      g.fill();
    };
    dot(cy1, a1, (th.U1 * Math.SQRT2 * Math.cos(t)) / vAmp, '#6fe6ff');
    dot(cy1, a1, (th.U2 * Math.SQRT2 * Math.cos(t)) / vAmp, '#ffb454');
    dot(cy2, a2, Math.sin(t), '#7dffb0');
    g.font = '600 20px Bahnschrift, Consolas, sans-serif';
    g.textAlign = 'left';
    g.textBaseline = 'top';
    g.fillStyle = '#6fe6ff';
    g.fillText(`CH1 u₁ ${th.U1.toFixed(2)} V`, 10, 8);
    g.fillStyle = '#ffb454';
    g.fillText(`CH2 u₂ ${th.U2.toFixed(2)} V`, 210, 8);
    g.fillStyle = '#7dffb0';
    g.fillText(`CH3 Φ ${sci(th.Phi * 1e3, 3)} mWb`, 10, H * 0.5);
    this.scTex.needsUpdate = true;
  }

  sync(alpha, realDt = 1 / 60) {
    const q = this.params;
    const th = this._ensureTheory();
    const theta = this._phaseAt(alpha);
    const inst = P.instantaneous(theta, th, this._inst);
    // 当前相位在 2 个周期窗口内的归一化位置
    const span = 4 * Math.PI;
    this._phaseVis = (((theta % span) + span) % span) / span;

    // 绕组（匝数变化时更新贴图与粗细）
    if (this._coilKey !== `${q.N1}|${q.N2}`) this._updateCoils();

    // 电表
    for (const m of this._meters) {
      const v = this.s(m.def.idx, alpha);
      const want = autoRange(Math.max(v, m.def.unit === 'V' ? 0.5 : 1e-4), m.range);
      if (want !== m.range) {
        m.range = want;
        drawMeterFace(m.ctx, 256, 256, m.def.unit, m.def.unit === 'V' ? `× ${want.toFixed(want >= 10 ? 0 : 1)} V` : `× ${fmtRange(want)}`);
        m.tex.needsUpdate = true;
      }
      const frac = Math.max(0, Math.min(1, v / m.range));
      m.needle.rotation.z = ((60 - 120 * frac) * Math.PI) / 180;
    }

    // 信号发生器面板与旋钮
    const sgKey = `${q.U1}|${q.f}`;
    if (sgKey !== this._sgKey) {
      this._sgKey = sgKey;
      drawSourcePanel(this.sgCtx, 512, 200, q.U1, q.f);
      this.sgTex.needsUpdate = true;
    }
    this.knobU.rotation.z = -((-150 + 300 * ((q.U1 - 1) / 19)) * Math.PI) / 180;
    this.knobF.rotation.z = -((-150 + 300 * ((q.f - 20) / 380)) * Math.PI) / 180;

    // 滑线变阻器滑片
    const u = Math.min(1, Math.max(0, (q.R - 1) / 99));
    this.slider.position.x = SLIDER_X0 + (SLIDER_X1 - SLIDER_X0) * u;

    // 灯泡
    const P2 = this.s(S.P2M, alpha);
    const br = Math.min(1, Math.pow(Math.max(0, P2) / LAMP_P, 0.6));
    this.filMat.color.setRGB(1.0, 0.6, 0.28).multiplyScalar(0.22 + 2.2 * br);
    this.haloMat.opacity = 0.3 * br;

    // 磁力线：亮度随磁通强弱变化，虚线沿磁通方向流动
    const phiNow = th.Phi > 0 ? inst.phi / th.Phi : 0;
    const vis = 0.3 + 0.7 * Math.min(1, th.Phi / PHI_REF);
    for (const l of this._loops) {
      l.mat.color.copy(COL_FLUX).multiplyScalar(vis * (0.22 + 1.15 * Math.abs(phiNow)));
      l.tex.offset.x = (((l.tex.offset.x + phiNow * realDt * 0.9 * l.dir) % 1) + 1) % 1;
    }

    // 示波器（约 30 fps，仅在相位或参数变化时重绘）
    this._scAcc += realDt;
    if (this._scAcc >= 1 / 30) {
      this._scAcc = 0;
      const key = `${th.key}|${theta.toFixed(3)}`;
      if (key !== this._scKey) {
        this._scKey = key;
        this._drawScope(theta, th);
      }
    }
  }

  onShowChange(key, v) {
    if (key === 'vectors') for (const l of this._loops) l.mesh.visible = v;
    else if (key === 'labels') for (const l of this._labels) l.setVisible(v);
  }

  // ------------------------------------------------------------------ 读数
  readouts() {
    const th = this._ensureTheory();
    const c1 = fmtCur(th.I1);
    const c2 = fmtCur(th.I2);
    const c0 = fmtCur(th.I0);
    return [
      { label: '原边电压 U₁', value: th.U1.toFixed(2), unit: 'V' },
      { label: '副边电压 U₂', value: th.U2.toFixed(3), unit: 'V', tone: 'a' },
      { label: '变压比 N₂/N₁', value: th.ratio.toFixed(2), unit: '' },
      { label: '原边电流 I₁', value: c1.value, unit: c1.unit },
      { label: '副边电流 I₂', value: c2.value, unit: c2.unit, tone: 'a' },
      { label: '励磁电流 I₀', value: c0.value, unit: c0.unit, tone: 'b' },
      { label: '磁通幅值 Φ_m', value: sci(th.Phi * 1e3, 3), unit: 'mWb' },
      { label: '磁感应强度 B_m', value: th.B.toFixed(3), unit: 'T', tone: th.saturated ? 'warn' : '' },
      { label: '输入有功功率 P₁', value: th.P1.toFixed(3), unit: 'W' },
      { label: '输出功率 P₂', value: th.P2.toFixed(3), unit: 'W', tone: 'a' },
      { label: '效率 η', value: (th.eta * 100).toFixed(1), unit: '%', tone: 'good' },
      { label: '铜损 / 铁损', value: `${th.Pcu.toFixed(3)} / ${th.Pfe.toFixed(3)}`, unit: 'W' },
      { label: '互感 M', value: sci(th.M, 3), unit: 'H' },
      { label: '原边自感 L₁', value: sci(th.L1, 3), unit: 'H' },
      { label: '功率因数 cosφ', value: th.cosPhi.toFixed(3), unit: '' },
      { label: '饱和度 B_m/B_sat', value: Number.isFinite(th.sat) ? th.sat.toFixed(2) : '—', unit: '', tone: th.saturated ? 'warn' : '' },
    ];
  }

  series() {
    const th = this._ensureTheory();
    return {
      U1_V: th.U1,
      U2_V: th.U2,
      N1: th.N1,
      N2: th.N2,
      f_Hz: th.f,
      R_ohm: th.open ? Infinity : th.R,
      I1_A: th.I1,
      I2_A: th.I2,
      I0_A: th.I0,
      Phi_Wb: th.Phi,
      B_T: th.B,
      P1_W: th.P1,
      P2_W: th.P2,
      eta: th.eta,
      M_H: th.M,
      L1_H: th.L1,
    };
  }
}

export function create(ctx) {
  return new TransformerExperiment(ctx);
}
