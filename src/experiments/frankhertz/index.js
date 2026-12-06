// ============================================================================
// 实验 · 弗兰克-赫兹
// 传统教具难以展示：电子在加速电场中一次次把能量交给原子（原子被激发并发光），
// 以及"板流随加速电压周期性下降"背后能级量子化的微观图像
//   · 物理内核：src/experiments/frankhertz/physics.js（纯 JS）
//   · 画面：加热炉中的弗兰克-赫兹管 + 加速电压源 / 减速电压源 / 微安表 / 记录仪
// ============================================================================
import * as THREE from 'three';
import { Experiment, sci } from '../../core/experiment.js';
import { LinePlot, BarPlot, CustomPlot, PALETTE, niceTicks } from '../../core/plotting.js';
import { VectorArrow, Trail } from '../../core/interact.js';
import { drawnTexture, mulberry32 } from '../../core/textures.js';
import { LAB } from '../../core/environment.js';
import { tubeCable } from '../../core/props.js';
import * as P from './physics.js';

export const meta = {
  id: 'frankhertz',
  name: '弗兰克-赫兹',
  en: 'FRANCK-HERTZ',
  tagline: '电子与原子的非弹性碰撞与原子能级的量子化',
};

// —— 状态量布局（Float64Array）——
const MAXN = 300; // 示意电子上限
const MAX_INEL = P.MAX_INEL; // 每个电子记录的碰撞位置数
const N_FLASH = 36; // 碰撞闪光池
const N_HIST = 60; // 栅极能量直方图的分箱数（1 eV/箱）
const HIST_MAX = 60; // 直方图能量上限 (eV)
const HDR = 16;
const STRIDE = P.STRIDE;
const E_BASE = HDR; // 电子块
const POS_BASE = E_BASE + MAXN * STRIDE; // 非弹性碰撞位置块
const FLASH_BASE = POS_BASE + MAXN * MAX_INEL; // 闪光块（x, y, z, life）
const HIST_BASE = FLASH_BASE + N_FLASH * 4; // 栅极能量直方图
const N_STATE = HIST_BASE + N_HIST;

const I_ACC = 0; // 发射累加器
const I_RATE = 1; // "能到达板极"的电子率（个/秒，漏积分）
const I_SEQ = 2; // 发射序号（低差异序列）
const I_SEED = 3; // 随机数状态
const I_EMIT = 4; // 累计发射数
const I_INEL = 5; // 累计非弹性碰撞数
const I_ELAS = 6; // 累计弹性碰撞数
const I_COLL = 7; // 累计到达板极数
const I_RET = 8; // 累计被减速场挡回数
const I_ALIVE = 9; // 在飞电子数
const R_INEL = 10; // 非弹性碰撞率（次/秒）
const R_ELAS = 11; // 弹性碰撞率（次/秒）
const R_COLL = 12; // 收集率（个/秒）
const R_RET = 13; // 挡回率（个/秒）
const I_KIN = 14; // 栅极处平均动能（V，漏积分）
const I_FLASH = 15; // 闪光池游标

// —— 场景尺寸（米；root 局部坐标，y = 0 为台面）——
const BASE_T = 0.016; // 底板厚
const TUBE_Y = 0.245; // 管轴高度
const TUBE_Z = -0.06; // 管轴前后位置
const TUBE_R = 0.046; // 玻璃管半径
const TUBE_L = 0.22; // 玻璃管长度
const X_K = -0.052; // 阴极位置
const VIS = 8.75; // 物理长度 → 画面长度的放大倍数
const X_G = X_K + P.GAP_CG * VIS; // 栅极
const X_A = X_G + P.GAP_GA * VIS; // 板极
const X_F = X_K - 0.022; // 灯丝
const R_E = 0.027; // 电子束的横向半径
const Q_M0 = 4e-9; // 每个示意电子代表的电荷基准 (C)
const R_MAX = 260; // 示意电子发射率上限（个/秒）
const TAU = 0.18; // 电流表时间常数（秒）
const TAU_HIST = 1.2; // 能量直方图的衰减时间（秒）
const TAU_FLASH = 0.26; // 原子闪光寿命（秒）
const SWEEP_SPEED = 1.2; // 自动扫描速度 (V/s)
const SWEEP_STEP = 0.25; // 扫描记录间隔 (V)
const TRACKS = 6; // 轨迹跟踪数
const N_ATOM = 120; // 气体原子示意

const VS_X = -0.44; // 加速电压源
const VS_Z = 0.15;
const UG_X = -0.44; // 减速电压源
const UG_Z = -0.13;
const AM_X = 0.44; // 微安表
const AM_Z = 0.16;
const SC_X = 0.42; // 记录仪
const SC_Z = -0.13;

const _m4 = new THREE.Matrix4();
const _c = new THREE.Color();
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const COL_SLOW = new THREE.Color(0x4aa8ff);
const COL_FAST = new THREE.Color(0xf2fbff);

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

/** 自发光小屏：按 key 变化动态重绘 */
function makeScreen(w, h, width, height, gain = 1.15) {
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

/** 仪器面板：左侧数值显示窗 + 右侧旋钮刻度 */
function drawPanel(g, w, h, title, big, unit, color) {
  g.clearRect(0, 0, w, h);
  g.fillStyle = '#0b1117';
  g.fillRect(0, 0, w, h);
  g.strokeStyle = 'rgba(120,220,255,0.3)';
  g.lineWidth = 2;
  g.strokeRect(4, 4, w - 8, h - 8);
  g.fillStyle = 'rgba(207,230,242,0.72)';
  g.font = `600 ${Math.round(h * 0.12)}px Bahnschrift, "Microsoft YaHei UI", sans-serif`;
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  g.fillText(title, w * 0.05, h * 0.14);
  // 显示窗
  g.fillStyle = '#04090d';
  g.fillRect(w * 0.05, h * 0.26, w * 0.46, h * 0.46);
  g.strokeStyle = 'rgba(111,230,255,0.55)';
  g.lineWidth = 2;
  g.strokeRect(w * 0.05, h * 0.26, w * 0.46, h * 0.46);
  g.fillStyle = color || '#7dffb0';
  g.font = `600 ${Math.round(h * 0.24)}px Bahnschrift, Consolas, monospace`;
  g.textAlign = 'right';
  g.textBaseline = 'middle';
  g.fillText(big, w * 0.49, h * 0.5);
  g.fillStyle = 'rgba(207,230,242,0.6)';
  g.font = `600 ${Math.round(h * 0.11)}px Bahnschrift, "Microsoft YaHei UI", sans-serif`;
  g.textAlign = 'left';
  g.fillText(unit, w * 0.05, h * 0.88);
  // 旋钮刻度（-150° … +150°）
  const cx = w * 0.76;
  const cy = h * 0.56;
  const R = h * 0.4;
  g.strokeStyle = '#cfe6f2';
  for (let i = 0; i <= 30; i++) {
    const a = ((-150 + i * 10) * Math.PI) / 180;
    const major = i % 5 === 0;
    g.lineWidth = major ? 2.5 : 1.2;
    g.beginPath();
    g.moveTo(cx + R * 0.78 * Math.sin(a), cy - R * 0.78 * Math.cos(a));
    g.lineTo(cx + R * (major ? 0.98 : 0.9) * Math.sin(a), cy - R * (major ? 0.98 : 0.9) * Math.cos(a));
    g.stroke();
  }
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

export class FranckHertzExperiment extends Experiment {
  constructor(ctx) {
    super(ctx);
    Object.assign(this, meta);
    this.physicsDt = 1 / 240;
    this.historyInterval = 0.2;
    this.sampleInterval = 1 / 60;
    this.camera = { position: [0.16, 1.66, 2.06], target: [0, 1.1, -0.02] };
    this.activePreset = 'hg';
    this._th = null;
    this._thKey = '';
    this._curve = null;
    this._curveTop = 0;
    this._ip = 0;
    this._rateVis = 0;
    this._range = 1e-6;
    this._iv = []; // 实测 (U_a, I_a) 数据点
    this._runs = []; // 每次扫描的分析结果
    this._peakRes = null;
    this._peakFit = null;
    this._sweep = null;
    this._tracks = [];
    this._slotTrack = new Int8Array(MAXN).fill(-1);
    this._labels = [];
    this._arrows = [];
    this._cp = { a1: 0, a2: 0, d1: P.GAP_CG, d2: P.GAP_GA, g: 0, Ug: 0, Us: 4.9 };
    this._dragPlane = new THREE.Plane();
    this._wasPaused = false;
    this._scrAcc = 0;
    this._gasColor = new THREE.Color(0xa8c8ff);
    this._atomPhase = new Float32Array(N_ATOM);
    this.tips = [
      '把加速电压从 0 慢慢调大：电子一次次被加速，又一次次把能量交给原子——每次损失恰好 E*。',
      '板流不是随电压单调上升，而是出现周期性的"峰—谷"：相邻峰间距就等于 E*/e。',
      '点击"自动扫描 I_a–U_a"：记录仪会画出整条曲线，仪器自动找出各峰并拟合出峰间距。',
      '把减速电压 U_g 调大：谷变深、谷位向高电压一侧移动，而峰位几乎不变。',
      '升高炉温（汞蒸气压不变时 λ 变长）或降低压强：碰撞变少，峰谷变浅变宽。',
      '把气体换成氩：E* = 18.3 eV，峰间距变成 18.3 V，0–60 V 内只能看到三个峰。',
      '调高灯丝温度：发射率按 Richardson 定律急剧增大，整条曲线整体抬高。',
    ];
  }

  // ------------------------------------------------------------------ 参数
  defineParams() {
    return [
      { key: 'Ua', label: '加速电压 U_a', unit: 'V', min: 0, max: 60, step: 0.1, value: 12, group: '电压 · VOLTAGE', hint: '阴极—栅极之间的电压，可直接拖拽电压源旋钮' },
      { key: 'Ug', label: '减速电压 U_g', unit: 'V', min: 0, max: 5, step: 0.05, value: 1.5, group: '电压 · VOLTAGE', hint: '栅极—板极之间的反向电压，只有动能 > e·U_g 的电子能到板极' },
      { key: 'gas', label: '管内气体', type: 'select', value: 'hg', options: P.GASES.map((g) => ({ value: g.id, label: g.label })), group: '弗兰克-赫兹管 · TUBE' },
      { key: 'Tf', label: '灯丝温度 T_f', unit: 'K', min: 1400, max: 2400, step: 10, value: 1900, group: '弗兰克-赫兹管 · TUBE', hint: '决定热电子发射率（Richardson 定律）' },
      { key: 'T', label: '炉温（管内温度）T', unit: 'K', min: 300, max: 520, step: 5, value: 420, group: '弗兰克-赫兹管 · TUBE', hint: '可拖拽加热炉旋钮；与压强共同决定平均自由程' },
      { key: 'p', label: '气体压强 p', unit: 'Torr', min: 0.05, max: 2, step: 0.01, value: 0.5, group: '弗兰克-赫兹管 · TUBE', hint: 'λ = kT/(√2·π·d²·p)' },
      { key: 'rate', label: '时间流速', unit: 'ns/s', min: 2, max: 60, step: 1, value: 20, group: '显示 · VIEW', hint: '每秒演进的物理时间（电子飞行被放慢约 10⁸ 倍）' },
    ];
  }

  _set(o) {
    for (const [k, v] of Object.entries(o)) this.params[k] = v;
  }

  definePresets() {
    return [
      { id: 'hg', name: '汞 · 4.9 eV 标准曲线', desc: '汞蒸气 0.5 Torr、炉温 420 K：板流在 4.9 V、9.8 V、14.7 V… 处周期性下降，峰间距 4.9 V。', apply: (e) => e._set({ gas: 'hg', Ua: 12, Ug: 1.5, Tf: 1900, T: 420, p: 0.5, rate: 20 }) },
      { id: 'ar', name: '氩 · 18.3 eV', desc: '氩的第一激发能高达 18.3 eV：0–60 V 内只有三个峰，峰间距 18.3 V。', apply: (e) => e._set({ gas: 'ar', Ua: 12, Ug: 1.5, Tf: 1900, T: 300, p: 0.5, rate: 20 }) },
      { id: 'ug', name: '减速电压 3.5 V', desc: '把 U_g 增大到 3.5 V：谷变深，谷位向高电压一侧移动约 2 V，峰位基本不变。', apply: (e) => e._set({ gas: 'hg', Ua: 12, Ug: 3.5, Tf: 1900, T: 420, p: 0.5, rate: 20 }) },
      { id: 'hot', name: '高温 · 长平均自由程', desc: '炉温 520 K：λ 变长，碰撞变少，峰谷变浅变宽（曲线形状变模糊）。', apply: (e) => e._set({ gas: 'hg', Ua: 12, Ug: 1.5, Tf: 1900, T: 520, p: 0.5, rate: 20 }) },
      { id: 'cold', name: '低温 · 短平均自由程', desc: '炉温 300 K：λ 变短，碰撞频繁，峰谷更深更尖锐。', apply: (e) => e._set({ gas: 'hg', Ua: 12, Ug: 1.5, Tf: 1900, T: 300, p: 0.5, rate: 20 }) },
      { id: 'emit', name: '高发射率', desc: '灯丝温度升到 2300 K：发射电流按 Richardson 定律急剧增大，整条曲线整体抬高。', apply: (e) => e._set({ gas: 'hg', Ua: 12, Ug: 1.5, Tf: 2300, T: 420, p: 0.5, rate: 20 }) },
    ];
  }

  defineActions() {
    return [
      { id: 'sweep', label: '自动扫描 I_a–U_a', primary: true, hint: '自动把加速电压从 0 扫到 60 V，记录仪实时画出板流曲线并自动分析峰间距', run: (e) => e.startSweep() },
      { id: 'record', label: '记录数据点', hint: '把当前的 (U_a, I_a) 记入曲线', run: (e) => e.recordPoint() },
      { id: 'analyze', label: '分析当前曲线', hint: '由已记录的数据点找出各峰并拟合峰间距', run: (e) => e.analyze() },
      { id: 'clear', label: '清除测量数据', run: (e) => e.clearData() },
    ];
  }

  // ------------------------------------------------------------------ 教学数据
  defineTasks() {
    return [
      {
        id: 'spacing',
        title: '测出峰间距并验证 E*/e',
        prompt: '点击"自动扫描 I_a–U_a"记录整条曲线，仪器会自动找出各峰并拟合峰间距。确认实测峰间距与 E*/e 的偏差小于 3%。',
        hint: '汞的 E*/e = 4.9 V，氩为 18.3 V；扫描范围 0–60 V，扫描约需 40 秒。',
        explain: '电子每获得 E* 的能量就能把原子激发一次，栅极处的动能因此被"量子化"为 eU_a − nE*。每当 eU_a 恰好等于 E* 的整数倍，电子就在栅极前失去几乎全部动能，板流骤降——所以相邻峰间距恒等于 E*/e。',
        check: (e) => {
          const r = e._bestRun();
          if (!r || !r.fit) return { done: false, progress: Math.min(0.6, e._runs.length * 0.3), note: '请先完成一次自动扫描（或记录足够的数据点后点击"分析当前曲线"）' };
          const rel = Math.abs(r.fit.spacing / r.Us - 1);
          return {
            done: rel < 0.03,
            progress: Math.min(0.95, Math.max(0.2, 1 - rel / 0.03)),
            note: `实测峰间距 ${r.fit.spacing.toFixed(2)} V，E*/e = ${r.Us.toFixed(2)} V（偏差 ${(rel * 100).toFixed(1)}%）`,
          };
        },
      },
      {
        id: 'first',
        title: '验证第一激发能',
        prompt: '扫描一条曲线，找到第一个峰（电流第一次骤降的位置），确认它出现在 U_a ≈ E*/e 附近（偏差小于 8% 或 0.5 V）。',
        hint: '汞的第一个峰在 4.9 V 附近；氩在 18.3 V 附近。电流表与记录仪都有响应时间，实测峰位会略偏高。',
        explain: '第一个峰标志着电子第一次获得足以激发原子的能量：e·U_a = E*。弗兰克与赫兹正是由这个"第一峰"测出了汞原子的第一激发能，并由此证明原子能级是量子化的。',
        check: (e) => {
          const r = e._latestRun();
          if (!r || !r.drops || !r.drops.length) return { done: false, progress: 0, note: '请先完成一次自动扫描' };
          const u1 = r.drops[0];
          const tol = Math.max(0.5, 0.08 * r.Us);
          const dev = Math.abs(u1 - r.Us);
          return { done: dev < tol, progress: Math.min(0.95, Math.max(0.2, 1 - dev / tol)), note: `第一峰位 ${u1.toFixed(2)} V，E*/e = ${r.Us.toFixed(2)} V` };
        },
      },
      {
        id: 'ug',
        title: '减速电压使谷位移动',
        prompt: '在两个不同的减速电压 U_g 下（相差 0.5 V 以上）各扫描一次，确认谷位向高电压一侧移动（移动量与 ΔU_g 同量级），而峰位基本不变。',
        hint: 'U_g = 1.5 V 与 3.5 V 各扫一次：谷位应移动约 2 V，峰位几乎不动。',
        explain: '谷底对应"电子刚失去 E* 后剩余动能仍不足以克服减速电压"的情形：eU_a − nE* < eU_g。U_g 增大，这一临界点向高电压一侧移动 ΔU_g；而峰位由 E* 决定，与 U_g 无关。',
        check: (e) => {
          const runs = e._runs.filter((r) => r.gas === e.params.gas && r.valleys.length >= 2 && r.drops.length >= 2);
          for (let i = 0; i < runs.length; i++) {
            for (let j = i + 1; j < runs.length; j++) {
              const a = runs[i];
              const b = runs[j];
              const dUg = b.Ug - a.Ug;
              if (Math.abs(dUg) < 0.5) continue;
              const n = Math.min(a.valleys.length, b.valleys.length);
              let sh = 0;
              for (let k = 0; k < n; k++) sh += b.valleys[k] - a.valleys[k];
              sh /= n;
              let pk = 0;
              const m = Math.min(a.drops.length, b.drops.length);
              for (let k = 0; k < m; k++) pk += b.drops[k] - a.drops[k];
              pk /= m;
              if (Math.abs(sh - dUg) < 0.35 * Math.abs(dUg) + 0.25 && Math.abs(pk) < 0.6) {
                return { done: true, progress: 1, note: `U_g ${a.Ug.toFixed(1)} → ${b.Ug.toFixed(1)} V：谷位移动 ${sh.toFixed(2)} V，峰位移动 ${pk.toFixed(2)} V` };
              }
            }
          }
          return { done: false, progress: Math.min(0.8, runs.length * 0.4), note: `已有 ${runs.length} 次可用的扫描（需要两个不同的 U_g）` };
        },
      },
      {
        id: 'temp',
        title: '温度对曲线形状的影响',
        prompt: '改变炉温或气体压强使平均自由程变化 25% 以上，再扫描一次：确认平均自由程变长时峰谷变浅（谷峰比增大）。',
        hint: 'λ = kT/(√2·π·d²·p)：炉温 300 K 与 520 K 的 λ 相差 1.7 倍。',
        explain: '平均自由程越长，电子在获得 E* 之前飞过的距离越短，碰撞次数越少，"恰好在栅极前失去能量"的概率下降，于是峰谷变浅变宽——曲线形状直接反映了碰撞概率。',
        check: (e) => {
          const runs = e._runs.filter((r) => r.gas === e.params.gas && r.ratio != null);
          for (let i = 0; i < runs.length; i++) {
            for (let j = i + 1; j < runs.length; j++) {
              const a = runs[i];
              const b = runs[j];
              if (Math.abs(a.Ug - b.Ug) > 0.05) continue;
              const ratio = Math.max(a.lambda, b.lambda) / Math.min(a.lambda, b.lambda);
              if (ratio < 1.2) continue;
              if (Math.abs(a.ratio - b.ratio) >= 0.03) {
                const long = a.lambda > b.lambda ? a : b;
                const short = a.lambda > b.lambda ? b : a;
                return { done: true, progress: 1, note: `λ ${(short.lambda * 1e3).toFixed(2)} → ${(long.lambda * 1e3).toFixed(2)} mm：谷峰比 ${short.ratio.toFixed(3)} → ${long.ratio.toFixed(3)}` };
              }
            }
          }
          return { done: false, progress: Math.min(0.8, runs.length * 0.4), note: `已有 ${runs.length} 次可用的扫描（需要两个不同的平均自由程）` };
        },
      },
      {
        id: 'emit',
        title: '板流与灯丝温度的关系',
        prompt: '保持其他条件不变，在两个不同的灯丝温度下（相差 150 K 以上）各扫描一次，确认板流之比约等于 Richardson 发射电流之比（偏差小于 25%）。',
        hint: '灯丝温度 1700 K 与 2300 K 的发射电流相差十几倍。',
        explain: '热阴极的发射电流 I ∝ T²·exp(−W/kT)，随温度指数增长。板流正比于发射电流，所以提高灯丝温度会把整条 I_a–U_a 曲线整体抬高，但峰位与峰间距都不变。',
        check: (e) => {
          const runs = e._runs.filter((r) => r.gas === e.params.gas && r.peakMax > 0);
          for (let i = 0; i < runs.length; i++) {
            for (let j = i + 1; j < runs.length; j++) {
              const a = runs[i];
              const b = runs[j];
              if (Math.abs(a.Ug - b.Ug) > 0.05 || Math.abs(a.lambda - b.lambda) > 1e-6) continue;
              if (Math.abs(b.Tf - a.Tf) < 150) continue;
              const ir = b.peakMax / a.peakMax;
              const rr = P.richardsonCurrent(b.Tf) / P.richardsonCurrent(a.Tf);
              if (Math.abs(ir / rr - 1) < 0.25) {
                return { done: true, progress: 1, note: `T_f ${a.Tf} → ${b.Tf} K：板流比 ${ir.toFixed(2)}，发射电流比 ${rr.toFixed(2)}` };
              }
            }
          }
          return { done: false, progress: Math.min(0.8, runs.length * 0.4), note: `已有 ${runs.length} 次可用的扫描（需要两个不同的灯丝温度）` };
        },
      },
    ];
  }

  defineKnowledge() {
    return [
      {
        title: '实验原理：电子把能量交给原子',
        html: `热阴极发射的电子在阴极—栅极间的电场中被加速，获得动能 <b>e·U_a</b>。电子与气体原子碰撞时：
        <div class="formula">E<sub>k</sub> ≥ E* 时：非弹性碰撞，电子动能减少 E*，原子被激发</div>
        <div class="formula">E<sub>k</sub> &lt; E* 时：弹性碰撞，电子只损失约 2m<sub>e</sub>/M 的动能</div>
        原子被激发后很快回到基态并发出光子——管内的一次次闪光就是原子被激发的证据。`,
      },
      {
        title: '板流的周期性下降',
        html: `电子到达栅极时的动能被"量子化"：
        <div class="formula">E<sub>k,栅</sub> = e·U_a − n·E*，　n = 0, 1, 2, …</div>
        每当 e·U_a 接近 E* 的整数倍，电子就在栅极前发生最后一次非弹性碰撞，几乎失去全部动能；而栅极—板极之间有减速电压 U_g，只有动能大于 e·U_g 的电子才能到达板极。于是板流随 U_a 增大出现周期性的峰—谷结构，<b>相邻峰间距</b>为
        <div class="formula">ΔU = E*/e</div>
        汞：ΔU = 4.9 V；氩：ΔU = 18.3 V。`,
      },
      {
        title: '减速电压的作用',
        html: `栅极与板极之间的反向电压 U_g 是"能量分析器"：
        <div class="formula">E<sub>k,栅</sub> &gt; e·U_g ⟹ 电子到达板极，形成板流 I_a</div>
        U_g 越大，被挡回的电子越多，谷越深；同时谷底位置由 eU_a − nE* = eU_g 决定，因此 U_g 增大 ΔU_g 时谷位右移 ΔU_g，而峰位不变。`,
      },
      {
        title: '平均自由程与曲线形状',
        html: `电子在两次碰撞之间飞过的平均距离由气体压强与温度决定：
        <div class="formula">λ = kT / (√2·π·d²·p)</div>
        加速区内至少发生一次碰撞的概率为 1 − exp(−d/λ)。每飞过一个平均自由程，电子获得能量 ΔE = eU_a·λ/d。λ 越短，碰撞越频繁，谷越深越尖锐；λ 越长，峰谷越浅越宽。`,
      },
      {
        title: '热电子发射（Richardson 定律）',
        html: `阴极发射电流随灯丝温度指数增长：
        <div class="formula">I = A·S·T²·exp(−W/kT)</div>
        低加速电压下还受空间电荷限制（Child–Langmuir 定律，I ∝ U_a<sup>3/2</sup>），所以板流曲线在低电压段随 U_a 上升。提高灯丝温度只会抬高整条曲线，不改变峰位与峰间距。`,
      },
      {
        title: '历史意义：原子能级的量子化',
        html: `1914 年弗兰克与赫兹用这套装置测出汞原子的第一激发能 4.9 eV（对应 253.7 nm 紫外光），直接证明了玻尔理论中"原子只能取分立能级"的假设：
        <div class="formula">hν = E₂ − E₁ = 4.9 eV ⟹ λ = hc/ΔE = 253.7 nm</div>
        这是量子理论最早的实验证据之一，二人因此获得 1925 年诺贝尔物理学奖。`,
      },
    ];
  }

  defineExtensions() {
    return [
      { q: '为什么电子损失的能量恰好是 E*，而不是连续的一段？', a: '因为原子的能级是分立的。电子只能把原子从基态激发到第一激发态，多余的能量不能"部分交给"原子（除非电子动能超过更高能级的阈值）。所以每次非弹性碰撞电子都恰好损失 E*。' },
      { q: '为什么第一个峰略低于 E*/e？', a: '峰顶对应"电子刚要发生非弹性碰撞"的位置，而电流的下降有一定宽度（由热初动能与每自由程获得的能量 ΔE = eU_a·λ/d 决定），峰顶因此比 n·E*/e 略低；用"半降点"估计峰位可以消除这个偏差。' },
      { q: '如果管内是真空，会怎样？', a: '没有原子可碰撞，电子的动能随 U_a 连续增长，板流不会出现任何峰谷结构——这正是弗兰克-赫兹实验的对照实验。' },
      { q: '为什么汞的峰谷比氩的更密？', a: '汞的 E* = 4.9 eV，氩为 18.3 eV。同样 0–60 V 的扫描范围内，汞能出现 12 个峰，氩只有 3 个。' },
      { q: '弹性碰撞对曲线有什么影响？', a: '弹性碰撞只损失约 2m_e/M 的动能（汞约 5×10⁻⁶），几乎不改变电子的能量，但会改变电子的运动方向。在本模型中它主要体现为碰撞次数的统计涨落。' },
      { q: '为什么提高灯丝温度曲线只是整体抬高？', a: '发射率只改变单位时间飞出的电子数，而峰谷结构由能量关系 eU_a − nE* 与 eU_g 决定，与电子数无关。' },
    ];
  }

  // ------------------------------------------------------------------ 图像
  defineGraphs() {
    return [
      new CustomPlot({
        title: '板流–加速电压 I_a–U_a（曲线：理论 · 圆点：实测）',
        height: 210,
        xLabel: 'U_a (V)',
        yLabel: 'I_a (μA)',
        draw: function (g, w, h, e) {
          const curve = e._curve;
          const ymax = Math.max(0.05, e._curveTop * 1.15);
          const R = this._axes(g, w, h, [0, 60], [0, ymax], { xTicks: niceTicks(0, 60, 6), yTicks: niceTicks(0, ymax, 4) });
          const X = (u) => R.x0 + (R.pw * u) / 60;
          const Y = (i) => R.y0 + R.ph * (1 - i / ymax);
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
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
          g.fillStyle = PALETTE.amber;
          for (const p of e._iv) {
            g.beginPath();
            g.arc(X(p.U), Y(Math.min(ymax, p.I * 1e6)), 2.2, 0, Math.PI * 2);
            g.fill();
          }
          g.restore();
          g.save();
          g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
          g.textBaseline = 'top';
          g.textAlign = 'center';
          const res = e._peakRes;
          if (res && res.drops) {
            g.strokeStyle = PALETTE.green;
            g.setLineDash([3, 3]);
            for (const u of res.drops) {
              if (!(u > 0 && u < 60)) continue;
              const x = X(u);
              g.beginPath();
              g.moveTo(x, R.y0 + 2);
              g.lineTo(x, R.y0 + R.ph);
              g.stroke();
            }
            g.setLineDash([]);
          }
          const cx = X(e.params.Ua);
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
      new LinePlot({
        title: '板流随时间（实测 / 理论）',
        window: 20,
        yLabel: 'μA',
        xLabel: 't (s)',
        series: [
          { label: '实测 I_a', color: PALETTE.cyan, get: (e) => e.measuredCurrent() * 1e6 },
          { label: '理论 I_a', color: PALETTE.amber, get: (e) => e.theoryCurrent() * 1e6 },
        ],
      }),
      new CustomPlot({
        title: '栅极处电子能量分布（亮区 = 能到达板极）',
        height: 190,
        xLabel: 'E_k (eV)',
        yLabel: 'N',
        draw: function (g, w, h, e) {
          const th = e._th;
          const s = e.state;
          const xhi = 60;
          let tot = 0;
          for (let i = 0; i < N_HIST; i++) tot += s[HIST_BASE + i];
          const peaks = P.gridEnergyPeaks(e.params.Ua, th.lambda, P.GAP_CG, th.gas.Estar, th.kTf);
          const ymax = 1.1;
          const R = this._axes(g, w, h, [0, xhi], [0, ymax], { xTicks: niceTicks(0, xhi, 6), yTicks: niceTicks(0, ymax, 3) });
          const X = (ev) => R.x0 + (R.pw * ev) / xhi;
          const Y = (f) => R.y0 + R.ph * (1 - Math.min(ymax, Math.max(0, f)) / ymax);
          const Ug = e.params.Ug;
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          // 阈值 eU_g 以上的部分能到达板极
          if (Ug > 0) {
            g.fillStyle = 'rgba(111,230,255,0.10)';
            g.fillRect(X(Ug), R.y0, X(xhi) - X(Ug), R.ph);
          }
          const bw = Math.max(2, R.pw / N_HIST);
          if (tot > 1e-6) {
            for (let i = 0; i < N_HIST; i++) {
              const v = s[HIST_BASE + i] / tot;
              if (!(v > 0)) continue;
              const ev = (i + 0.5) * (HIST_MAX / N_HIST);
              const y = Y(v);
              g.fillStyle = ev > Ug ? PALETTE.cyan : 'rgba(255,100,100,0.55)';
              g.fillRect(X(i * (HIST_MAX / N_HIST)) + 0.5, y, bw - 1, R.y0 + R.ph - y);
            }
          }
          // 理论峰位（竖线）
          g.strokeStyle = PALETTE.amber;
          g.lineWidth = 2;
          g.shadowColor = PALETTE.amber;
          g.shadowBlur = 6;
          for (const pk of peaks) {
            if (!(pk.E >= 0 && pk.E <= xhi)) continue;
            g.beginPath();
            g.moveTo(X(pk.E), R.y0 + R.ph);
            g.lineTo(X(pk.E), Y(pk.w));
            g.stroke();
          }
          g.shadowBlur = 0;
          g.restore();
          g.save();
          g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
          g.textBaseline = 'top';
          g.textAlign = 'center';
          if (Ug > 0 && Ug < xhi) {
            const x = X(Ug);
            g.strokeStyle = PALETTE.red;
            g.setLineDash([3, 3]);
            g.beginPath();
            g.moveTo(x, R.y0 + 2);
            g.lineTo(x, R.y0 + R.ph);
            g.stroke();
            g.setLineDash([]);
            g.fillStyle = PALETTE.red;
            g.fillText('eU_g', x, R.y0 + 2);
          }
          for (const pk of peaks) {
            if (!(pk.E > 0 && pk.E < xhi)) continue;
            g.fillStyle = PALETTE.amber;
            g.fillText(`eU_a − n·E*`, X(pk.E), R.y0 + 2);
          }
          g.restore();
        },
      }),
      new BarPlot({
        title: '碰撞与收集统计（每秒）',
        height: 170,
        yLabel: '次/秒',
        bars: [
          { label: '非弹性碰撞', color: PALETTE.magenta, get: (e) => e.state[R_INEL] },
          { label: '弹性碰撞', color: PALETTE.violet, get: (e) => e.state[R_ELAS] },
          { label: '到达板极', color: PALETTE.green, get: (e) => e.state[R_COLL] },
          { label: '被挡回', color: PALETTE.red, get: (e) => e.state[R_RET] },
        ],
      }),
      new CustomPlot({
        title: '峰间距拟合（峰位–序号，直线斜率 = 峰间距）',
        height: 190,
        xLabel: '峰序号 k',
        yLabel: 'U_k (V)',
        draw: function (g, w, h, e) {
          const res = e._peakRes;
          const fit = e._peakFit;
          const Us = e._th.Us;
          const drops = res && res.drops ? res.drops : [];
          const n = Math.max(3, drops.length + 1);
          const yhi = Math.max(Us * 2.2, (drops.length ? drops[drops.length - 1] : Us * 2) * 1.08);
          const R = this._axes(g, w, h, [0, n], [0, yhi], { xTicks: niceTicks(0, n, 6), yTicks: niceTicks(0, yhi, 4) });
          const X = (k) => R.x0 + (R.pw * k) / n;
          const Y = (u) => R.y0 + R.ph * (1 - u / yhi);
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          // 理论直线 U_k = k·E*/e
          g.strokeStyle = PALETTE.cyan;
          g.lineWidth = 2;
          g.shadowColor = PALETTE.cyan;
          g.shadowBlur = 6;
          g.beginPath();
          g.moveTo(X(0), Y(0));
          g.lineTo(X(n), Y(n * Us));
          g.stroke();
          g.shadowBlur = 0;
          if (fit) {
            g.strokeStyle = PALETTE.green;
            g.lineWidth = 1.6;
            g.setLineDash([4, 3]);
            g.beginPath();
            g.moveTo(X(0), Y(fit.intercept));
            g.lineTo(X(n), Y(fit.intercept + fit.spacing * n));
            g.stroke();
            g.setLineDash([]);
          }
          g.fillStyle = PALETTE.amber;
          for (let k = 0; k < drops.length; k++) {
            g.beginPath();
            g.arc(X(k + 1), Y(drops[k]), 3, 0, Math.PI * 2);
            g.fill();
          }
          g.restore();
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
    const base = add(new THREE.BoxGeometry(1.26, BASE_T, 0.54), mat.blackAnodized);
    base.position.set(0, BASE_T / 2, 0);

    // —— 加热炉 ——
    const fz = TUBE_Z + 0.005;
    const fBody = add(new THREE.BoxGeometry(0.34, 0.115, 0.19), mat.darkMetal);
    fBody.position.set(0, BASE_T + 0.0575, fz);
    const cavY0 = BASE_T + 0.115;
    const cavY1 = 0.35;
    const cavH = cavY1 - cavY0;
    const wallT = 0.018;
    const back = add(new THREE.BoxGeometry(0.34, cavH, wallT), mat.darkMetal);
    back.position.set(0, cavY0 + cavH / 2, fz - 0.095 + wallT / 2);
    const sideGeo = new THREE.BoxGeometry(wallT, cavH, 0.19);
    for (const sx of [-1, 1]) {
      const s = add(sideGeo, mat.darkMetal);
      s.position.set(sx * (0.17 - wallT / 2), cavY0 + cavH / 2, fz);
    }
    const top = add(new THREE.BoxGeometry(0.34, wallT, 0.19), mat.darkMetal);
    top.position.set(0, cavY1 + wallT / 2, fz);
    // 加热元件（炉丝）
    this.heatMat = new THREE.MeshBasicMaterial({ color: 0xff5a1e });
    this.heatMat.userData.shared = false;
    const rodGeo = new THREE.CylinderGeometry(0.0034, 0.0034, 0.29, 10).rotateZ(Math.PI / 2);
    for (let i = 0; i < 5; i++) {
      const r = add(rodGeo, this.heatMat, false, false);
      r.position.set(0, cavY0 + 0.03 + i * 0.042, fz - 0.07);
    }
    // 炉温控制面板（显示窗 + 旋钮）
    this.tScreen = makeScreen(512, 200, 0.15, 0.058);
    this.tScreen.mesh.position.set(0.075, 0.086, fz + 0.0955);
    this.root.add(this.tScreen.mesh);
    this.tknob = new THREE.Group();
    this.tknob.position.set(0.075 + 0.04, 0.086 - 0.0035, fz + 0.0955 + 0.008);
    this.root.add(this.tknob);
    add(new THREE.CylinderGeometry(0.015, 0.017, 0.014, 36).rotateX(Math.PI / 2), mat.steel, true, true, this.tknob);
    const tkm = add(new THREE.BoxGeometry(0.003, 0.01, 0.002), mat.glowAmber, false, false, this.tknob);
    tkm.position.set(0, 0.008, 0.0075);
    // 炉体接线柱（阴极 K / 栅极 G / 板极 A / 灯丝）
    const termGeo = new THREE.CylinderGeometry(0.006, 0.006, 0.016, 18).rotateX(Math.PI / 2);
    const capGeo = new THREE.CylinderGeometry(0.0085, 0.0085, 0.007, 18).rotateX(Math.PI / 2);
    const fTermX = [-0.14, -0.105, -0.07, -0.035];
    const fTermM = [mat.plasticRed, mat.plasticAmber, mat.plasticBlue, mat.plasticBlack];
    for (let i = 0; i < 4; i++) {
      const p = add(termGeo, mat.brass);
      p.position.set(fTermX[i], 0.036, fz + 0.095 + 0.008);
      const c = add(capGeo, fTermM[i]);
      c.position.set(fTermX[i], 0.036, fz + 0.095 + 0.017);
    }

    // —— 弗兰克-赫兹管 ——
    const glass = mat.glass.clone();
    glass.userData.shared = false;
    glass.opacity = 0.06;
    glass.envMapIntensity = 0.5;
    glass.side = THREE.FrontSide;
    const tube = add(new THREE.CylinderGeometry(TUBE_R, TUBE_R, TUBE_L, 48, 1, true).rotateZ(Math.PI / 2), glass, false, false);
    tube.position.set(0, TUBE_Y, TUBE_Z);
    const domeGeo = (sign) => new THREE.SphereGeometry(TUBE_R, 48, 20, 0, Math.PI * 2, 0, Math.PI / 2).rotateZ(sign * (Math.PI / 2)).scale(0.42, 1, 1);
    const domeL = add(domeGeo(1), glass, false, false);
    domeL.position.set(-TUBE_L / 2, TUBE_Y, TUBE_Z);
    const domeR = add(domeGeo(-1), glass, false, false);
    domeR.position.set(TUBE_L / 2, TUBE_Y, TUBE_Z);
    // 灯丝
    this.filMat = new THREE.MeshBasicMaterial({ color: 0xffa040 });
    this.filMat.userData.shared = false;
    const fil = add(new THREE.CylinderGeometry(0.0022, 0.0022, 0.05, 12), this.filMat, false, false);
    fil.position.set(X_F, TUBE_Y, TUBE_Z);
    // 阴极 K
    const cath = add(new THREE.CylinderGeometry(0.03, 0.03, 0.003, 40).rotateZ(Math.PI / 2), mat.darkMetal);
    cath.position.set(X_K - 0.0025, TUBE_Y, TUBE_Z);
    // 栅极 G（栅网）
    this.grid = new THREE.Group();
    this.grid.position.set(X_G, TUBE_Y, TUBE_Z);
    this.root.add(this.grid);
    add(new THREE.TorusGeometry(0.03, 0.0016, 10, 48).rotateY(Math.PI / 2), mat.gold, true, true, this.grid);
    for (let i = -4; i <= 4; i++) {
      const y = i * 0.0064;
      const half = Math.sqrt(Math.max(1e-6, 0.03 * 0.03 - y * y));
      const a = add(new THREE.BoxGeometry(0.0006, 0.0006, half * 2), mat.gold, false, false, this.grid);
      a.position.set(0, y, 0);
      const b = add(new THREE.BoxGeometry(0.0006, half * 2, 0.0006), mat.gold, false, false, this.grid);
      b.position.set(0, 0, y);
    }
    // 板极 A
    const plate = add(new THREE.CylinderGeometry(0.03, 0.03, 0.003, 40).rotateZ(Math.PI / 2), mat.steel);
    plate.position.set(X_A + 0.0025, TUBE_Y, TUBE_Z);
    // 电极引线
    const leadGeo = new THREE.CylinderGeometry(0.0018, 0.0018, TUBE_Y - TUBE_R - cavY0 + 0.02, 10);
    for (const [x, z] of [
      [X_F, 0],
      [X_K - 0.0025, 0.012],
      [X_G, -0.012],
      [X_A + 0.0025, 0.012],
    ]) {
      const l = add(leadGeo, mat.steel);
      l.position.set(x, cavY0 + (TUBE_Y - TUBE_R - cavY0 + 0.02) / 2 - 0.01, TUBE_Z + z);
    }
    // 管托
    for (const x of [-0.08, 0.08]) {
      const s = add(new THREE.TorusGeometry(TUBE_R + 0.004, 0.004, 12, 48, Math.PI).rotateY(Math.PI / 2).rotateX(Math.PI), mat.darkMetal);
      s.position.set(x, TUBE_Y, TUBE_Z);
      const p = add(new THREE.CylinderGeometry(0.006, 0.006, TUBE_Y - TUBE_R - cavY0, 16), mat.darkMetal);
      p.position.set(x, cavY0 + (TUBE_Y - TUBE_R - cavY0) / 2, TUBE_Z);
    }

    // —— 气体原子（示意）——
    const rnd = mulberry32(20240607);
    const atomMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    atomMat.userData.shared = false;
    this.atoms = new THREE.InstancedMesh(new THREE.SphereGeometry(0.0019, 8, 6), atomMat, N_ATOM);
    this.atoms.frustumCulled = false;
    this._atomPos = new Float32Array(N_ATOM * 3);
    for (let i = 0; i < N_ATOM; i++) {
      const x = (rnd() - 0.5) * (TUBE_L - 0.03);
      const r = 0.038 * Math.sqrt(rnd());
      const a = rnd() * Math.PI * 2;
      this._atomPos[i * 3] = x;
      this._atomPos[i * 3 + 1] = TUBE_Y + r * Math.cos(a);
      this._atomPos[i * 3 + 2] = TUBE_Z + r * Math.sin(a);
      this._atomPhase[i] = rnd() * Math.PI * 2;
      _m4.makeTranslation(this._atomPos[i * 3], this._atomPos[i * 3 + 1], this._atomPos[i * 3 + 2]);
      this.atoms.setMatrixAt(i, _m4);
      this.atoms.setColorAt(i, _c.set(0x6a8cb8).multiplyScalar(0.35));
    }
    this.atoms.instanceMatrix.needsUpdate = true;
    if (this.atoms.instanceColor) this.atoms.instanceColor.needsUpdate = true;
    this.root.add(this.atoms);

    // —— 电子（实例化发光小球）——
    const eMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    eMat.userData.shared = false;
    this.electrons = new THREE.InstancedMesh(new THREE.SphereGeometry(0.0026, 12, 8), eMat, MAXN);
    this.electrons.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.electrons.setColorAt(0, new THREE.Color(1, 1, 1));
    this.electrons.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.electrons.frustumCulled = false;
    this.electrons.count = 0;
    this.root.add(this.electrons);

    // —— 碰撞闪光（原子被激发）——
    const fMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false });
    fMat.userData.shared = false;
    this.flashes = new THREE.InstancedMesh(new THREE.SphereGeometry(0.006, 12, 8), fMat, N_FLASH);
    this.flashes.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.flashes.setColorAt(0, new THREE.Color(1, 1, 1));
    this.flashes.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.flashes.frustumCulled = false;
    this.flashes.count = 0;
    this.root.add(this.flashes);

    // —— 加速电压源 ——
    const vsBox = add(new THREE.BoxGeometry(0.2, 0.11, 0.13), mat.plasticBlack);
    vsBox.position.set(VS_X, BASE_T + 0.055, VS_Z);
    this.vsScreen = makeScreen(512, 200, 0.18, 0.07);
    this.vsScreen.mesh.position.set(VS_X, BASE_T + 0.066, VS_Z + 0.0655);
    this.root.add(this.vsScreen.mesh);
    this.vknob = new THREE.Group();
    this.vknob.position.set(VS_X + 0.046, BASE_T + 0.066 - 0.004, VS_Z + 0.0655 + 0.008);
    this.root.add(this.vknob);
    add(new THREE.CylinderGeometry(0.016, 0.018, 0.014, 36).rotateX(Math.PI / 2), mat.steel, true, true, this.vknob);
    const vkm = add(new THREE.BoxGeometry(0.003, 0.011, 0.002), mat.glowCyan, false, false, this.vknob);
    vkm.position.set(0, 0.009, 0.0075);
    const v1 = add(termGeo, mat.brass);
    v1.position.set(VS_X - 0.07, BASE_T + 0.016, VS_Z + 0.071);
    const v2 = add(termGeo, mat.brass);
    v2.position.set(VS_X + 0.07, BASE_T + 0.016, VS_Z + 0.071);

    // —— 减速电压源 ——
    const ugBox = add(new THREE.BoxGeometry(0.17, 0.09, 0.11), mat.plasticBlack);
    ugBox.position.set(UG_X, BASE_T + 0.045, UG_Z);
    this.ugScreen = makeScreen(512, 200, 0.15, 0.058);
    this.ugScreen.mesh.position.set(UG_X, BASE_T + 0.054, UG_Z + 0.0555);
    this.root.add(this.ugScreen.mesh);
    this.gknob = new THREE.Group();
    this.gknob.position.set(UG_X + 0.04, BASE_T + 0.054 - 0.0035, UG_Z + 0.0555 + 0.008);
    this.root.add(this.gknob);
    add(new THREE.CylinderGeometry(0.014, 0.016, 0.013, 36).rotateX(Math.PI / 2), mat.steel, true, true, this.gknob);
    const gkm = add(new THREE.BoxGeometry(0.003, 0.01, 0.002), mat.glowAmber, false, false, this.gknob);
    gkm.position.set(0, 0.008, 0.007);
    const g1 = add(termGeo, mat.brass);
    g1.position.set(UG_X - 0.055, BASE_T + 0.016, UG_Z + 0.061);
    const g2 = add(termGeo, mat.brass);
    g2.position.set(UG_X + 0.055, BASE_T + 0.016, UG_Z + 0.061);

    // —— 微安表 ——
    const amBox = add(new THREE.BoxGeometry(0.15, 0.115, 0.085), mat.darkMetal);
    amBox.position.set(AM_X, BASE_T + 0.0575, AM_Z);
    const meterTex = drawnTexture(drawMeter, { w: 256, h: 256 });
    const meterMat = new THREE.MeshStandardMaterial({ map: meterTex, roughness: 0.45, metalness: 0.1, emissive: 0xffffff, emissiveMap: meterTex, emissiveIntensity: 0.3 });
    meterMat.userData.shared = false;
    const face = add(new THREE.PlaneGeometry(0.092, 0.092), meterMat, false, false);
    face.position.set(AM_X, BASE_T + 0.062, AM_Z + 0.043);
    this.needle = new THREE.Group();
    this.needle.position.set(AM_X, BASE_T + 0.05, AM_Z + 0.0445);
    this.root.add(this.needle);
    add(new THREE.BoxGeometry(0.002, 0.036, 0.0012).translate(0, 0.016, 0), mat.glowAmber, false, false, this.needle);
    add(new THREE.CylinderGeometry(0.0045, 0.0045, 0.003, 20).rotateX(Math.PI / 2), mat.steel, false, false, this.needle);
    const m1 = add(termGeo, mat.brass);
    m1.position.set(AM_X - 0.055, BASE_T + 0.016, AM_Z + 0.049);
    const m2 = add(termGeo, mat.brass);
    m2.position.set(AM_X + 0.055, BASE_T + 0.016, AM_Z + 0.049);

    // —— 记录仪（实时绘制 I_a–U_a 曲线）——
    const scBox = add(new THREE.BoxGeometry(0.36, 0.25, 0.11), mat.plasticBlack);
    scBox.position.set(SC_X, BASE_T + 0.125, SC_Z);
    this.scope = makeScreen(640, 400, 0.33, 0.2);
    this.scope.mesh.position.set(SC_X, BASE_T + 0.135, SC_Z + 0.0555);
    this.root.add(this.scope.mesh);
    const btnGeo = new THREE.CylinderGeometry(0.006, 0.006, 0.006, 20).rotateX(Math.PI / 2);
    for (let i = 0; i < 4; i++) {
      const b = add(btnGeo, i === 0 ? mat.plasticRed : mat.darkMetal);
      b.position.set(SC_X - 0.12 + i * 0.03, BASE_T + 0.022, SC_Z + 0.058);
    }

    // —— 线缆 ——
    const fzFront = fz + 0.095 + 0.02;
    this.root.add(tubeCable([[fTermX[0], 0.036, fzFront], [-0.2, 0.022, 0.14], [-0.33, 0.018, 0.2], [VS_X + 0.07, BASE_T + 0.016, VS_Z + 0.078]], 0.0032, mat.plasticRed));
    this.root.add(tubeCable([[fTermX[1], 0.036, fzFront], [-0.17, 0.022, 0.1], [-0.3, 0.018, 0.03], [-0.37, 0.018, -0.05], [UG_X + 0.055, BASE_T + 0.016, UG_Z + 0.068]], 0.0032, mat.plasticAmber));
    this.root.add(tubeCable([[fTermX[2], 0.036, fzFront], [-0.03, 0.022, 0.12], [0.1, 0.018, 0.2], [0.28, 0.018, 0.23], [AM_X - 0.055, BASE_T + 0.016, AM_Z + 0.056]], 0.0032, mat.plasticBlue));
    this.root.add(tubeCable([[AM_X + 0.055, BASE_T + 0.016, AM_Z + 0.056], [0.52, 0.018, 0.25], [0.2, 0.018, 0.262], [-0.2, 0.018, 0.255], [VS_X - 0.07, BASE_T + 0.016, VS_Z + 0.078]], 0.0032, mat.rubber));
    this.root.add(tubeCable([[UG_X - 0.055, BASE_T + 0.016, UG_Z + 0.068], [-0.585, 0.018, -0.06], [-0.59, 0.018, 0.1], [VS_X - 0.07, BASE_T + 0.016, VS_Z + 0.078]], 0.0032, mat.rubber));

    // —— 轨迹 ——
    for (let i = 0; i < TRACKS; i++) {
      const t = new Trail({ max: 140, color: 0x6fe6ff, width: 1.4, fade: true, minStep: 0.0015 });
      this.root.add(t.line);
      this._tracks.push({ slot: -1, busy: false, linger: 0, trail: t });
    }

    // —— 电场矢量 ——
    for (let i = 0; i < 3; i++) {
      const a = new VectorArrow({ color: 0xffb454, radius: 0.0014, headLength: 0.011, headRadius: 0.004 });
      this.root.add(a.group);
      this._arrows.push(a);
    }

    // —— 空间标签 ——
    const L = this.ctx.labels;
    const world = (x, y, z) => _w.set(x, y + LAB.benchY, z);
    this.labUa = L.add({ text: () => `U_a = ${this.params.Ua.toFixed(1)} V`, position: () => world(VS_X, BASE_T + 0.125, VS_Z), color: 'cyan', offset: [0, -4] });
    this.labUg = L.add({ text: () => `U_g = ${this.params.Ug.toFixed(2)} V`, position: () => world(UG_X, BASE_T + 0.105, UG_Z), color: 'amber', offset: [0, -4] });
    this.labI = L.add({ text: () => { const c = fmtCurrent(this.measuredCurrent()); return `I_a = ${c.value} ${c.unit}`; }, position: () => world(AM_X, BASE_T + 0.13, AM_Z), color: 'cyan', offset: [0, -4] });
    this.labGas = L.add({ text: () => `${this._th.gas.name} ${this._th.gas.symbol} · E* = ${this._th.Us.toFixed(2)} eV`, position: () => world(0, 0.385, TUBE_Z), color: 'green', offset: [0, -4] });
    this.labLam = L.add({ text: () => `λ = ${(this._th.lambda * 1e3).toFixed(3)} mm`, position: () => world(-0.215, 0.27, TUBE_Z), color: 'white', cls: 'plain', offset: [0, -2] });
    this.labPeak = L.add({ text: () => (this._peakFit ? `峰间距 ${this._peakFit.spacing.toFixed(2)} V（E*/e = ${this._th.Us.toFixed(2)} V）` : '记录仪：等待扫描'), position: () => world(SC_X, BASE_T + 0.27, SC_Z), color: 'amber', offset: [0, -4] });
    this.labNote = L.add({ text: () => (this._ip > 0 ? `示意：每个亮点代表约 ${sci(this._ip / P.QE, 1)} 个电子` : '示意：电子尚未发射'), position: () => world(0, 0.02, 0.22), color: 'amber', cls: 'plain', offset: [0, -2] });
    this.labRange = L.add({ text: () => { const c = fmtCurrent(this._range); return `量程 ${c.value} ${c.unit}`; }, position: () => world(AM_X, 0.012, AM_Z + 0.09), color: 'white', cls: 'plain', offset: [0, -2] });
    this._labels.push(this.labUa, this.labUg, this.labI, this.labGas, this.labLam, this.labPeak, this.labNote, this.labRange);

    // —— 拖拽旋钮：加速电压 / 减速电压 / 炉温 ——
    const knobDrag = (knob, key, min, max, cursor) => {
      this.ctx.drag.add(knob, {
        plane: () => this._dragPlane.setFromNormalAndCoplanarPoint(_v.set(0, 0, 1), _w.set(knob.position.x, knob.position.y + LAB.benchY, knob.position.z)),
        keepOffset: false,
        cursor,
        onStart: () => {
          this._wasPaused = this.ctx.app.sim.paused;
          this.ctx.app.sim.paused = true;
        },
        onDrag: (pt) => {
          const dx = pt.x - knob.position.x;
          const dy = pt.y - (knob.position.y + LAB.benchY);
          if (Math.hypot(dx, dy) < 0.004) return;
          const deg = (Math.atan2(dx, dy) * 180) / Math.PI; // 0 = 正上方，顺时针为正
          if (Math.abs(deg) > 168) return; // 跳过指针跨越底部的跳变
          const f = (Math.max(-150, Math.min(150, deg)) + 150) / 300;
          const d = this.paramDefs.find((p) => p.key === key);
          const v = min + (max - min) * f;
          this.setParam(key, d && d.step ? Math.round(v / d.step) * d.step : v);
        },
        onEnd: () => {
          this.ctx.app.sim.paused = this._wasPaused;
          this.ctx.app.ui.syncTransport();
        },
      });
    };
    knobDrag(this.vknob, 'Ua', 0, 60, 'grab');
    knobDrag(this.gknob, 'Ug', 0, 5, 'grab');
    knobDrag(this.tknob, 'T', 300, 520, 'grab');
  }

  // ------------------------------------------------------------------ 物理
  _ensureTheory() {
    const q = this.params;
    const key = `${q.gas}|${q.Ug}|${q.T}|${q.p}|${q.Tf}`;
    if (key !== this._thKey || !this._th) {
      this._thKey = key;
      const gas = P.gasById(q.gas);
      const lambda = P.meanFreePath(q.p * P.TORR, q.T, gas.d);
      const kTf = P.K_BOLTZMANN * q.Tf;
      this._th = {
        gas,
        lambda,
        Us: gas.Estar / P.QE,
        kTf,
        kTv: kTf / P.QE,
        delta: P.elasticLossFraction(gas),
        nCol: P.GAP_CG / lambda,
        Irich: P.richardsonCurrent(q.Tf),
      };
      const n = 120;
      const curve = new Float64Array((n + 1) * 2);
      let top = 0;
      for (let i = 0; i <= n; i++) {
        const u = (60 * i) / n;
        const I = P.plateCurrent(P.emissionCurrent(q.Tf, u), u, q.Ug, lambda, P.GAP_CG, gas.Estar, kTf) * 1e6;
        curve[i * 2] = u;
        curve[i * 2 + 1] = I;
        if (I > top) top = I;
      }
      this._curve = curve;
      this._curveTop = top;
      this._range = niceRange(Math.max(top * 1e-6, P.emissionCurrent(q.Tf, 60)));
      this._gasColor.set(gas.id === 'hg' ? 0xa8c8ff : 0x7dffb0);
    }
    const th = this._th;
    th.Iemit = P.emissionCurrent(q.Tf, q.Ua);
    th.dE = (q.Ua * th.lambda) / P.GAP_CG;
    th.frac = P.plateFraction(q.Ua, q.Ug, th.lambda, P.GAP_CG, th.gas.Estar, th.kTf);
    return th;
  }

  _initState() {
    this.allocState(N_STATE);
    const s = this.state;
    s[I_SEQ] = 0;
    s[I_SEED] = 0x9e3779b9;
    s[I_FLASH] = 0;
    this._ip = 0;
    this._rateVis = 0;
    this._sweep = null;
    this._ensureTheory();
    this._clearTracks();
  }

  _afterReset() {
    this._clearTracks();
    this._scrAcc = 1;
  }

  _afterRestore() {
    this._clearTracks();
    this._sweep = null;
    this._scrAcc = 1;
  }

  onSeek() {
    this._clearTracks();
    this._sweep = null;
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

  /** 发射一个示意电子：先用解析模型"干跑"出它的碰撞序列与最终命运 */
  _emitOne(s, th, q) {
    let slot = -1;
    for (let i = 0; i < MAXN; i++) {
      if (s[E_BASE + i * STRIDE + 8] < 0.5) {
        slot = i;
        break;
      }
    }
    if (slot < 0) return 0;
    const o = E_BASE + slot * STRIDE;
    const n = s[I_SEQ];
    s[I_SEQ] = n + 1;
    const u0 = th.kTv * P.unitThermalQuantile(n % P.N_TH);
    const r = P.simulateElectron(u0, q.Ua, th.lambda, P.GAP_CG, th.Us, th.delta, n);
    const reach = r.uGrid > q.Ug;
    const u0e = Math.max(0.02, u0 - r.loss);
    s[o] = 0;
    const rr = R_E * Math.sqrt(P.rnd(s, I_SEED));
    const ang = 2 * Math.PI * P.rnd(s, I_SEED);
    s[o + 1] = rr * Math.cos(ang);
    s[o + 2] = rr * Math.sin(ang);
    s[o + 3] = u0e;
    s[o + 4] = 0;
    s[o + 5] = Math.min(MAX_INEL, r.nInel);
    s[o + 6] = reach ? 0 : 1;
    s[o + 7] = 0;
    s[o + 8] = 1;
    s[o + 9] = P.speedOfV(u0e);
    const po = POS_BASE + slot * MAX_INEL;
    const nInel = Math.min(MAX_INEL, r.nInel);
    for (let k = 0; k < MAX_INEL; k++) s[po + k] = k < nInel ? r.pos[k] : 1e9;
    // 统计
    s[I_EMIT] += 1;
    s[I_INEL] += r.nInel;
    s[I_ELAS] += r.nElas;
    const b = Math.min(N_HIST - 1, Math.max(0, Math.floor(r.uGrid / (HIST_MAX / N_HIST))));
    s[HIST_BASE + b] += 1;
    s[I_KIN] += (r.uGrid - s[I_KIN]) * 0.06;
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
    return reach ? 2 : 1;
  }

  _flash(s, o) {
    const i = s[I_FLASH] | 0;
    s[I_FLASH] = (i + 1) % N_FLASH;
    const fo = FLASH_BASE + i * 4;
    s[fo] = X_K + s[o] * VIS;
    s[fo + 1] = TUBE_Y + s[o + 1];
    s[fo + 2] = TUBE_Z + s[o + 2];
    s[fo + 3] = 1;
  }

  _step(h) {
    const q = this.params;
    const th = this._ensureTheory();
    const s = this.state;
    const dtPhys = h * q.rate * 1e-9;

    // 示意电子发射率：受发射电流与画面容量双重限制
    const eRef = Math.max(0.5 * q.Ua * P.QE, 0.2 * P.QE);
    const tTransit = (2.4 * (P.GAP_CG + P.GAP_GA)) / P.speedOf(eRef) / (q.rate * 1e-9);
    const rateVis = Math.max(0, Math.min(R_MAX, th.Iemit / Q_M0, (0.6 * MAXN) / tTransit));
    this._rateVis = rateVis;
    this._ip = rateVis > 0 ? th.Iemit / rateVis : 0;

    // 衰减：能量直方图与原子闪光
    const kd = Math.exp(-h / TAU_HIST);
    for (let i = 0; i < N_HIST; i++) s[HIST_BASE + i] *= kd;
    for (let i = 0; i < N_FLASH; i++) {
      const o = FLASH_BASE + i * 4 + 3;
      if (s[o] > 0) s[o] = Math.max(0, s[o] - h / TAU_FLASH);
    }

    // 推进在飞的电子
    const cp = this._cp;
    cp.a1 = (P.QE * q.Ua) / (P.ME * P.GAP_CG);
    cp.a2 = -(P.QE * q.Ug) / (P.ME * P.GAP_GA);
    cp.g = q.Ua / P.GAP_CG;
    cp.Ug = q.Ug;
    cp.Us = th.Us;
    let coll = 0;
    let ret = 0;
    let alive = 0;
    for (let i = 0; i < MAXN; i++) {
      const o = E_BASE + i * STRIDE;
      if (s[o + 8] < 0.5) continue;
      const r = P.stepElectron(s, o, POS_BASE + i * MAX_INEL, dtPhys, cp);
      if (r === 1) coll++;
      else if (r === 2) ret++;
      else {
        alive++;
        if (r === 3) this._flash(s, o);
      }
    }

    // 发射
    s[I_ACC] += rateVis * h;
    let emit = 0;
    while (s[I_ACC] >= 1) {
      s[I_ACC] -= 1;
      emit++;
    }
    const inel0 = s[I_INEL];
    const elas0 = s[I_ELAS];
    let reach = 0;
    for (let k = 0; k < emit; k++) {
      const r = this._emitOne(s, th, q);
      if (r > 0) alive++;
      if (r === 2) reach++;
    }

    // 电流表与各类速率（漏积分）
    const k = Math.min(1, h / TAU);
    s[I_RATE] += (reach / h - s[I_RATE]) * k;
    s[R_INEL] += ((s[I_INEL] - inel0) / h - s[R_INEL]) * k;
    s[R_ELAS] += ((s[I_ELAS] - elas0) / h - s[R_ELAS]) * k;
    s[R_COLL] += (coll / h - s[R_COLL]) * k;
    s[R_RET] += (ret / h - s[R_RET]) * k;
    s[I_COLL] += coll;
    s[I_RET] += ret;
    s[I_ALIVE] = alive;
    if (s[I_INEL] !== inel0) {
      // 电子把汞原子激发到 4.9 eV：每次非弹性碰撞一声很轻的"嗒"
      this.ctx.audio?.click?.({ gain: 0.15, freq: 2800 + Math.random() * 400, key: 'frankhertz', gap: 70 });
    }

    if (this._sweep) this._advanceSweep(h);
  }

  // —— 测量 ——
  measuredCurrent() {
    return this.state[I_RATE] * this._ip;
  }

  theoryCurrent() {
    return this._th.Iemit * this._th.frac;
  }

  /** 当前收集率（能到达板极的电子比例） */
  collectedFraction() {
    return this._rateVis > 0 ? Math.min(1, this.state[I_RATE] / this._rateVis) : 0;
  }

  recordPoint() {
    const q = this.params;
    this._iv.push({ U: q.Ua, I: this.measuredCurrent(), Ug: q.Ug, gas: q.gas });
    if (this._iv.length > 600) this._iv.shift();
    const c = fmtCurrent(this.measuredCurrent());
    this.ctx.ui.toast(`已记录：U_a = ${q.Ua.toFixed(1)} V，I_a = ${c.value} ${c.unit}`, 'info', 2400);
  }

  clearData() {
    this._iv = [];
    this._runs = [];
    this._peakRes = null;
    this._peakFit = null;
    this._sweep = null;
    this.ctx.ui.toast('已清除测量数据', 'info', 2000);
  }

  /** 由已记录的数据点找出各峰并拟合峰间距 */
  analyze() {
    const q = this.params;
    // U_a < U_g 时电子不可能到达板极（板流为零），这些点不参与极值分析
    const res = P.findPeaks(this._iv.filter((p) => p.U >= q.Ug - 1e-6));
    if (!res || res.drops.length < 2) {
      this._peakRes = res;
      this._peakFit = null;
      this.ctx.ui.toast('数据点不足：需要覆盖至少两个峰的 I_a–U_a 曲线（建议使用"自动扫描"）', 'warn', 3800);
      return null;
    }
    const fit = P.fitPeakSpacing(res.drops);
    this._peakRes = res;
    this._peakFit = fit;
    const th = this._th;
    // 谷峰比：每个谷与它前面最近的峰配对（忽略扫描首尾的假极值）
    let ratio = null;
    let peakMax = 0;
    for (let i = 0; i < res.peakI.length; i++) peakMax = Math.max(peakMax, res.peakI[i]);
    const pairs = [];
    for (let i = 0; i < res.valleys.length; i++) {
      if (res.valleys[i] > res.u1 - 0.4) continue;
      let k = -1;
      for (let m = 0; m < res.peaks.length; m++) if (res.peaks[m] < res.valleys[i]) k = m;
      if (k >= 0) pairs.push(res.valleyI[i] / Math.max(1e-12, res.peakI[k]));
    }
    if (pairs.length) ratio = pairs.reduce((a, b) => a + b, 0) / pairs.length;
    this._runs.push({
      gas: q.gas,
      Ug: q.Ug,
      T: q.T,
      p: q.p,
      Tf: q.Tf,
      lambda: th.lambda,
      Us: th.Us,
      peaks: res.peaks,
      valleys: res.valleys,
      drops: res.drops,
      fit,
      ratio,
      peakMax,
    });
    if (this._runs.length > 12) this._runs.shift();
    return fit;
  }

  startSweep() {
    this._iv = [];
    this._peakRes = null;
    this._peakFit = null;
    this._sweep = { next: 0, t: 0, settle: 0.5 };
    this.setParam('Ua', 0);
    // 扫描开始前把电流表归零，并留出稳定时间
    this.state[I_RATE] = 0;
    this.prev[I_RATE] = 0;
    this.ctx.ui.toast('开始自动扫描 I_a–U_a 曲线（0 → 60 V，约 50 秒）…', 'info', 3000);
  }

  _advanceSweep(h) {
    const sw = this._sweep;
    const q = this.params;
    if (sw.t < sw.settle) {
      sw.t += h;
      return;
    }
    const u = Math.min(60, q.Ua + SWEEP_SPEED * h);
    this.setParam('Ua', Math.round(u * 1000) / 1000);
    while (sw.next <= q.Ua + 1e-9) {
      this._iv.push({ U: sw.next, I: this.measuredCurrent(), Ug: q.Ug, gas: q.gas });
      sw.next += SWEEP_STEP;
    }
    if (u >= 60) {
      this._sweep = null;
      const fit = this.analyze();
      if (fit) {
        const rel = Math.abs(fit.spacing / this._th.Us - 1);
        this.ctx.ui.toast(`扫描完成：实测峰间距 ${fit.spacing.toFixed(2)} V（E*/e = ${this._th.Us.toFixed(2)} V，偏差 ${(rel * 100).toFixed(1)}%）`, 'good', 5200);
      }
    }
  }

  _bestRun() {
    let best = null;
    for (const r of this._runs) if (r.fit && r.drops.length >= 3 && (!best || r.fit.r2 > best.fit.r2)) best = r;
    return best;
  }

  _latestRun() {
    return this._runs.length ? this._runs[this._runs.length - 1] : null;
  }

  // ------------------------------------------------------------------ 画面同步
  sync(alpha, realDt = 1 / 60) {
    const s = this.state;
    const q = this.params;
    const th = this._ensureTheory();

    // —— 电子 ——
    let k2 = 0;
    for (let i = 0; i < MAXN; i++) {
      const o = E_BASE + i * STRIDE;
      const ti = this._slotTrack[i];
      if (s[o + 8] < 0.5) {
        if (ti >= 0) {
          const tr = this._tracks[ti];
          tr.slot = -1;
          tr.linger = 0.7;
          this._slotTrack[i] = -1;
        }
        continue;
      }
      const x = this.s(o, alpha);
      const y = this.s(o + 1, alpha);
      const z = this.s(o + 2, alpha);
      const vx = X_K + x * VIS;
      const vy = TUBE_Y + y;
      const vz = TUBE_Z + z;
      _m4.makeTranslation(vx, vy, vz);
      this.electrons.setMatrixAt(k2, _m4);
      const u = Math.max(0, s[o + 3] + (q.Ua / P.GAP_CG) * x - s[o + 4] * th.Us);
      const t = Math.min(1, u / 26);
      _c.copy(COL_SLOW).lerp(COL_FAST, t).multiplyScalar(1.15 + 1.25 * t);
      this.electrons.setColorAt(k2, _c);
      k2++;
      if (ti >= 0) this._tracks[ti].trail._push(vx, vy, vz);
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

    // —— 碰撞闪光 ——
    let f = 0;
    for (let i = 0; i < N_FLASH; i++) {
      const o = FLASH_BASE + i * 4;
      const life = s[o + 3];
      if (!(life > 0.002)) continue;
      const sc = 0.35 + 1.5 * life;
      _m4.makeScale(sc, sc, sc).setPosition(s[o], s[o + 1], s[o + 2]);
      this.flashes.setMatrixAt(f, _m4);
      _c.copy(this._gasColor).multiplyScalar(0.35 + 2.0 * life);
      this.flashes.setColorAt(f, _c);
      f++;
    }
    this.flashes.count = f;
    this.flashes.instanceMatrix.needsUpdate = true;
    if (this.flashes.instanceColor) this.flashes.instanceColor.needsUpdate = true;

    // —— 气体原子（微弱闪烁）——
    for (let i = 0; i < N_ATOM; i++) {
      const w = 0.3 + 0.12 * Math.sin(this.time * 2.2 + this._atomPhase[i]);
      this.atoms.setColorAt(i, _c.copy(this._gasColor).multiplyScalar(w));
    }
    if (this.atoms.instanceColor) this.atoms.instanceColor.needsUpdate = true;

    // —— 电场矢量 ——
    const showV = this.show.vectors && q.Ua > 0.5;
    for (let i = 0; i < this._arrows.length; i++) {
      const a = this._arrows[i];
      if (!showV) {
        a.group.visible = false;
        continue;
      }
      const z = TUBE_Z + (i - 1) * 0.016;
      if (i < 2) {
        const len = (X_G - X_K) * (0.25 + 0.45 * Math.min(1, q.Ua / 40));
        a.set(_v.set(X_K + 0.004, TUBE_Y + 0.02, z), _w.set(len, 0, 0));
        a.setColor(0xffb454, 1.7);
      } else {
        const len = (X_A - X_G) * (0.3 + 0.5 * Math.min(1, q.Ug / 3));
        a.set(_v.set(X_A - 0.003, TUBE_Y + 0.02, z), _w.set(-len, 0, 0));
        a.setColor(0xff6fb5, 1.7);
      }
    }

    // —— 仪器 ——
    const frac = Math.max(0, Math.min(1, this.measuredCurrent() / this._range));
    this.needle.rotation.z = ((60 - 120 * frac) * Math.PI) / 180;
    this.vknob.rotation.z = -((-150 + 300 * (q.Ua / 60)) * Math.PI) / 180;
    this.gknob.rotation.z = -((-150 + 300 * (q.Ug / 5)) * Math.PI) / 180;
    this.tknob.rotation.z = -((-150 + 300 * ((q.T - 300) / 220)) * Math.PI) / 180;
    this.heatMat.color.set(0xff5a1e).multiplyScalar(0.1 + 1.5 * Math.min(1, Math.max(0, (q.T - 300) / 220)));
    this.filMat.color.set(0xffa040).multiplyScalar(0.45 + 1.5 * Math.min(1, Math.max(0, (q.Tf - 1400) / 1000)));

    // —— 显示屏（限频重绘）——
    this._scrAcc += realDt;
    if (this._scrAcc > 0.066) {
      this._scrAcc = 0;
      this._paintScreens();
    }
  }

  _paintScreens() {
    const q = this.params;
    const th = this._th;
    paint(this.vsScreen, `ua|${q.Ua.toFixed(1)}`, (g, w, h) => drawPanel(g, w, h, '加速电压 U_a', q.Ua.toFixed(1), 'V', '#6fe6ff'));
    paint(this.ugScreen, `ug|${q.Ug.toFixed(2)}`, (g, w, h) => drawPanel(g, w, h, '减速电压 U_g', q.Ug.toFixed(2), 'V', '#ffb454'));
    paint(this.tScreen, `t|${q.T}|${th.gas.id}`, (g, w, h) => drawPanel(g, w, h, `炉温 T · ${th.gas.name}`, q.T.toFixed(0), 'K', '#ff8a5a'));
    this._paintScope();
  }

  /** 记录仪：实时绘制 I_a–U_a 曲线（扫描时曲线连续延伸） */
  _paintScope() {
    const scr = this.scope;
    const g = scr.g;
    const w = scr.w;
    const h = scr.h;
    const q = this.params;
    g.clearRect(0, 0, w, h);
    g.fillStyle = '#02060a';
    g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(111,230,255,0.28)';
    g.lineWidth = 2;
    g.strokeRect(3, 3, w - 6, h - 6);
    g.fillStyle = 'rgba(190,225,245,0.72)';
    g.font = '600 17px Bahnschrift, "Microsoft YaHei UI", sans-serif';
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    g.fillText('记录仪 I_a–U_a', 12, 20);
    const x0 = 44;
    const y0 = 38;
    const pw = w - x0 - 16;
    const ph = h - y0 - 34;
    const ymax = Math.max(0.05, this._curveTop * 1.15);
    const X = (u) => x0 + (pw * u) / 60;
    const Y = (i) => y0 + ph * (1 - Math.min(1, Math.max(0, i / ymax)));
    g.strokeStyle = 'rgba(120,220,255,0.13)';
    g.lineWidth = 1;
    for (let i = 0; i <= 6; i++) {
      const x = x0 + (pw * i) / 6;
      g.beginPath();
      g.moveTo(x + 0.5, y0);
      g.lineTo(x + 0.5, y0 + ph);
      g.stroke();
    }
    for (let i = 0; i <= 4; i++) {
      const y = y0 + (ph * i) / 4;
      g.beginPath();
      g.moveTo(x0, y + 0.5);
      g.lineTo(x0 + pw, y + 0.5);
      g.stroke();
    }
    g.strokeStyle = 'rgba(150,232,255,0.5)';
    g.strokeRect(x0 + 0.5, y0 + 0.5, pw, ph);
    g.fillStyle = 'rgba(190,220,245,0.5)';
    g.font = '600 13px Bahnschrift, Consolas, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'top';
    for (let i = 0; i <= 6; i++) g.fillText(String(i * 10), x0 + (pw * i) / 6, y0 + ph + 4);
    g.textAlign = 'right';
    g.textBaseline = 'middle';
    g.fillText(ymax.toFixed(2), x0 - 4, y0 + 6);
    g.fillText('0', x0 - 4, y0 + ph - 4);
    g.textAlign = 'left';
    g.fillStyle = 'rgba(190,225,245,0.6)';
    g.fillText('U_a / V', x0 + 4, h - 12);
    g.textAlign = 'right';
    g.fillText('I_a / μA', w - 14, h - 12);
    // 理论包络（暗淡）
    const curve = this._curve;
    g.strokeStyle = 'rgba(111,230,255,0.3)';
    g.lineWidth = 1.5;
    g.beginPath();
    for (let i = 0; i < curve.length; i += 2) {
      if (i === 0) g.moveTo(X(curve[i]), Y(curve[i + 1]));
      else g.lineTo(X(curve[i]), Y(curve[i + 1]));
    }
    g.stroke();
    // 实测曲线
    const iv = this._iv;
    if (iv.length > 1) {
      g.strokeStyle = '#7dffb0';
      g.lineWidth = 2.2;
      g.shadowColor = '#7dffb0';
      g.shadowBlur = 6;
      g.beginPath();
      for (let i = 0; i < iv.length; i++) {
        const x = X(iv[i].U);
        const y = Y(iv[i].I * 1e6);
        if (i === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.stroke();
      g.shadowBlur = 0;
    }
    // 当前工作点
    const cx = X(q.Ua);
    const cy = Y(this.measuredCurrent() * 1e6);
    g.fillStyle = '#fff';
    g.shadowColor = '#fff';
    g.shadowBlur = 8;
    g.beginPath();
    g.arc(cx, cy, 3.4, 0, Math.PI * 2);
    g.fill();
    g.shadowBlur = 0;
    // 峰位标记
    const res = this._peakRes;
    if (res && res.drops) {
      g.strokeStyle = 'rgba(255,180,84,0.55)';
      g.lineWidth = 1;
      g.setLineDash([3, 3]);
      for (const u of res.drops) {
        if (!(u > 0 && u < 60)) continue;
        g.beginPath();
        g.moveTo(X(u), y0 + 2);
        g.lineTo(X(u), y0 + ph);
        g.stroke();
      }
      g.setLineDash([]);
    }
    scr.tex.needsUpdate = true;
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
    const fit = this._peakFit;
    const res = this._peakRes;
    const s = this.state;
    const list = [
      { label: '加速电压 U_a', value: q.Ua.toFixed(1), unit: 'V', tone: 'a' },
      { label: '减速电压 U_g', value: q.Ug.toFixed(2), unit: 'V' },
      { label: '实测板流 I_a', value: cm.value, unit: cm.unit, tone: 'a' },
      { label: '理论板流 I_a', value: ct.value, unit: ct.unit },
      { label: '实测峰间距 ΔU', value: fit ? fit.spacing.toFixed(2) : '—', unit: 'V', tone: fit ? 'good' : '' },
      { label: '气体激发能 E*', value: th.Us.toFixed(2), unit: 'eV', tone: 'b' },
      { label: '第一峰位（半降点）', value: res && res.drops && res.drops.length ? res.drops[0].toFixed(2) : '—', unit: 'V' },
      { label: '最近谷位', value: res && res.valleys && res.valleys.length ? res.valleys[res.valleys.length - 1].toFixed(2) : '—', unit: 'V' },
      { label: '平均自由程 λ', value: (th.lambda * 1e3).toFixed(3), unit: 'mm', tone: 'b' },
      { label: '加速区碰撞次数 d/λ', value: th.nCol.toFixed(1), unit: '' },
      { label: '每自由程获得的能量 ΔE', value: th.dE.toFixed(3), unit: 'eV' },
      { label: '栅极处电子平均动能', value: s[I_KIN].toFixed(2), unit: 'eV' },
      { label: '碰撞率（非弹性 + 弹性）', value: (s[R_INEL] + s[R_ELAS]).toFixed(0), unit: '次/秒' },
      { label: '到达板极的电子比例', value: (this.collectedFraction() * 100).toFixed(1), unit: '%', tone: 'b' },
      { label: '发射电流 I_发射', value: fmtCurrent(th.Iemit).value, unit: fmtCurrent(th.Iemit).unit },
      { label: '灯丝温度 T_f', value: q.Tf.toFixed(0), unit: 'K' },
      { label: '炉温 T / 压强 p', value: `${q.T.toFixed(0)} / ${q.p.toFixed(2)}`, unit: `K / Torr` },
    ];
    return list;
  }

  series() {
    const q = this.params;
    const th = this._th;
    const s = this.state;
    return {
      Ua_V: q.Ua,
      Ug_V: q.Ug,
      gas: q.gas,
      Tf_K: q.Tf,
      T_K: q.T,
      p_Torr: q.p,
      I_meas_A: this.measuredCurrent(),
      I_theory_A: this.theoryCurrent(),
      I_emit_A: th.Iemit,
      lambda_m: th.lambda,
      Estar_eV: th.Us,
      reach_frac: this.collectedFraction(),
      kin_eV: s[I_KIN],
      alive: s[I_ALIVE],
    };
  }
}

export function create(ctx) {
  return new FranckHertzExperiment(ctx);
}
