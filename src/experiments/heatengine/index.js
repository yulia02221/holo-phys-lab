// ============================================================================
// 实验 · 热机与卡诺循环
// 传统教具难以呈现：斯特林循环的四个分支、p-V 图所围面积与净功的对应关系、
// 回热器与摩擦损耗如何把效率压到卡诺极限以下，以及工质在气缸里的真实运动
//   · 物理内核：src/experiments/heatengine/physics.js（曲柄运动学 + 逐分支功热累加）
//   · 画面：剖开的玻璃气缸（电热源、水冷套、活塞）+ 曲柄连杆飞轮 + 负载灯泡 + 压力表
// ============================================================================
import * as THREE from 'three';
import { Experiment, DEG, sci } from '../../core/experiment.js';
import { LinePlot, CustomPlot, PALETTE, niceTicks } from '../../core/plotting.js';
import { drawnTexture } from '../../core/textures.js';
import { LAB } from '../../core/environment.js';
import { tubeCable } from '../../core/props.js';
import * as P from './physics.js';

export const meta = {
  id: 'heatengine',
  name: '热机与卡诺循环',
  en: 'HEAT ENGINE & CARNOT CYCLE',
  tagline: '斯特林热机、p-V 循环与卡诺极限',
};

// —— 器材尺寸（米，root 局部坐标：y = 0 为实验台面）——
const Y0 = 0.14; // 气缸轴线高度
const RC = 0.04; // 曲柄半径（活塞行程 = 2·RC）
const LR = 0.14; // 连杆长度
const ROD = 0.14; // 活塞杆长度（活塞左端面 → 十字头）
const XC = 0.14; // 曲轴中心 x
const CYL_R = 0.042; // 气缸内半径
const VD = 3e-4; // 气缸排量 (m³)
const LOAD_POS = [0.3, 0, 0.15];
const N_MOL = 22; // 示意分子数

const _w = new THREE.Vector3();
const _v = new THREE.Vector3();
const _c = new THREE.Color();

/** 压力表表盘 */
function drawGauge(g, w, h, frac) {
  const cx = w / 2;
  const cy = h / 2;
  const R = w / 2 - 6;
  g.clearRect(0, 0, w, h);
  g.fillStyle = '#0a1016';
  g.beginPath();
  g.arc(cx, cy, R, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = 'rgba(127,232,255,0.7)';
  g.lineWidth = 3;
  g.stroke();
  for (let i = 0; i <= 10; i++) {
    const a = Math.PI * 0.75 + (i / 10) * Math.PI * 1.5;
    g.strokeStyle = i >= 8 ? 'rgba(255,110,110,0.9)' : 'rgba(190,225,245,0.8)';
    g.lineWidth = i % 5 === 0 ? 3 : 1.5;
    g.beginPath();
    g.moveTo(cx + R * 0.78 * Math.cos(a), cy + R * 0.78 * Math.sin(a));
    g.lineTo(cx + R * 0.92 * Math.cos(a), cy + R * 0.92 * Math.sin(a));
    g.stroke();
  }
  const a = Math.PI * 0.75 + Math.min(1, Math.max(0, frac)) * Math.PI * 1.5;
  g.strokeStyle = '#ffb454';
  g.lineWidth = 4;
  g.beginPath();
  g.moveTo(cx, cy);
  g.lineTo(cx + R * 0.72 * Math.cos(a), cy + R * 0.72 * Math.sin(a));
  g.stroke();
  g.fillStyle = '#f2fbff';
  g.beginPath();
  g.arc(cx, cy, 5, 0, Math.PI * 2);
  g.fill();
}

export class HeatEngineExperiment extends Experiment {
  constructor(ctx) {
    super(ctx);
    Object.assign(this, meta);
    this.camera = { position: [0.36, 1.42, 1.16], target: [0.02, 1.08, 0] };
    this.activePreset = 'ideal';
    this._dragPlane = new THREE.Plane();
    this._labels = [];
    this._pts = []; // 记录点：{ x: Tc/Th, eta, etaC, W, Qh, rpm, regen, loss }
    this._pv = []; // 本循环的 (V, p, T, S) 轨迹
    this._pvLast = [];
    this._stepN = 0;
    this._gaugeAcc = 0;
    this._mol = [];
    this._dragRef = null;
    this.tips = [
      'p-V 图上曲线所围的面积就是每个循环的净功——把热变成功的"账单"就在这张图里。',
      '回热器把等容冷却放出的热存起来、等容加热时再还回去：回热效率越接近 1，效率越接近卡诺极限。',
      '卡诺极限 η_C = 1 − T_c/T_h 只由两个热源的温度决定：提高 T_h 或降低 T_c 都能提高效率上限。',
      '摩擦损耗把一部分功变成热排回冷源，所以实际效率总是低于卡诺极限。',
      '转速加倍，每个循环的净功不变，但每秒做功的次数加倍——输出功率随之加倍。',
      '等温膨胀时气体温度不变、压强按 p ∝ 1/V 下降；等容换热时体积不变、温度在两个热源之间切换。',
    ];
  }

  // ------------------------------------------------------------------ 参数
  defineParams() {
    return [
      { key: 'Th', label: '高温热源 T_h', unit: 'K', min: 400, max: 1200, step: 10, value: 600, group: '热源 · RESERVOIRS', hint: '电热源的温度' },
      { key: 'Tc', label: '低温热源 T_c', unit: 'K', min: 250, max: 400, step: 5, value: 300, group: '热源 · RESERVOIRS', hint: '水冷套的温度（T_c 必须低于 T_h）' },
      { key: 'ratio', label: '压缩比 V₂/V₁', unit: '', min: 1.5, max: 6, step: 0.1, value: 2.5, group: '气缸 · CYLINDER', hint: '等温膨胀的体积比：越大做功越多' },
      { key: 'n', label: '工质物质的量 n', unit: 'mol', min: 0.002, max: 0.05, step: 0.001, value: 0.01, group: '气缸 · CYLINDER', hint: '工质越多，每个循环的功与热量越大' },
      { key: 'gas', label: '工质气体', type: 'select', value: 'diatomic', options: P.GASES.map((g) => ({ value: g.key, label: g.label })), group: '气缸 · CYLINDER', hint: '决定定容摩尔热容 C_V = R/(γ − 1)' },
      { key: 'regen', label: '回热器效率', unit: '', min: 0, max: 1, step: 0.05, value: 0.9, group: '损耗 · LOSSES', hint: '等容换热时回热器回收的热量比例' },
      { key: 'loss', label: '摩擦与寄生损耗', unit: '', min: 0, max: 0.5, step: 0.01, value: 0.05, group: '损耗 · LOSSES', hint: '损失的功变成热排入冷源' },
      { key: 'rpm', label: '飞轮转速', unit: 'r/min', min: 60, max: 600, step: 10, value: 240, group: '运行 · DRIVE', hint: '也可拖拽飞轮调节' },
      { key: 'rate', label: '时间流速', unit: '×', min: 0.1, max: 2, step: 0.1, value: 1, group: '运行 · DRIVE', hint: '放慢后可以看清四个分支的切换' },
    ];
  }

  _set(o) {
    for (const [k, v] of Object.entries(o)) this.params[k] = v;
  }

  definePresets() {
    return [
      { id: 'ideal', name: '理想回热（η = η_C）', desc: '回热器效率 1、无摩擦：斯特林循环的效率等于卡诺极限 1 − T_c/T_h = 50%。', apply: (e) => e._set({ Th: 600, Tc: 300, ratio: 2.5, n: 0.01, gas: 'diatomic', regen: 1, loss: 0, rpm: 240, rate: 1 }) },
      { id: 'real', name: '实际热机', desc: '回热效率 0.9、摩擦损耗 5%：效率降到卡诺极限以下，这是真实热机的处境。', apply: (e) => e._set({ Th: 600, Tc: 300, ratio: 2.5, n: 0.01, gas: 'diatomic', regen: 0.9, loss: 0.05, rpm: 240, rate: 1 }) },
      { id: 'highTh', name: '提高热源温度', desc: '把 T_h 提到 1000 K：卡诺极限升到 70%，同样的损耗下效率也更高。', apply: (e) => e._set({ Th: 1000, Tc: 300, ratio: 2.5, n: 0.01, gas: 'diatomic', regen: 0.9, loss: 0.05, rpm: 240, rate: 1 }) },
      { id: 'noRegen', name: '无回热器', desc: '回热效率 0：等容换热全部由热源/冷源承担，效率明显下降。', apply: (e) => e._set({ Th: 600, Tc: 300, ratio: 2.5, n: 0.01, gas: 'diatomic', regen: 0, loss: 0.05, rpm: 240, rate: 1 }) },
      { id: 'slow', name: '慢速观察四个分支', desc: '把转速降到 60 r/min 并放慢时间流速：可以逐个看清等温膨胀、等容冷却、等温压缩、等容加热。', apply: (e) => e._set({ Th: 600, Tc: 300, ratio: 2.5, n: 0.01, gas: 'diatomic', regen: 0.9, loss: 0.05, rpm: 60, rate: 0.5 }) },
      { id: 'fast', name: '高速运转', desc: '转速 600 r/min：输出功率随转速成正比增加，灯泡更亮。', apply: (e) => e._set({ Th: 600, Tc: 300, ratio: 2.5, n: 0.01, gas: 'diatomic', regen: 0.9, loss: 0.05, rpm: 600, rate: 1 }) },
    ];
  }

  defineActions() {
    return [
      { id: 'record', label: '记录当前循环', primary: true, hint: '把当前工况的效率、净功、吸热记入测量表', run: (e) => e.record() },
      { id: 'clear', label: '清空测量数据', run: (e) => e.clearData() },
      { id: 'zero', label: '累计量清零', hint: '把累计输出功与累计吸热归零，重新统计平均效率', run: (e) => e.zeroTotals() },
    ];
  }

  // ------------------------------------------------------------------ 教学数据
  defineTasks() {
    return [
      {
        id: 'carnot',
        title: '验证卡诺极限',
        prompt: '把回热器效率调到 1、摩擦损耗调到 0，读出实测效率：应与卡诺极限 1 − T_c/T_h 一致（偏差小于 1%）。',
        hint: '用"理想回热"预设最快；等至少一个循环完成后读数更新。',
        explain: '理想回热的斯特林循环与卡诺循环一样，只有两个热源参与热交换，因此效率同样等于 1 − T_c/T_h。',
        check: (e) => {
          const s = e.state;
          const q = e.params;
          if (s[P.S.NCYC] < 1) return { done: false, progress: 0.2, note: '等待第一个循环完成…' };
          const etaC = P.carnotEfficiency(q.Th, q.Tc);
          const eta = s[P.S.ETA_LAST];
          const dev = Math.abs(eta / etaC - 1);
          const ok = q.regen >= 0.999 && q.loss <= 0.001 && dev < 0.01;
          return {
            done: ok,
            progress: q.regen >= 0.999 && q.loss <= 0.001 ? Math.min(0.95, 0.5 + 0.5 * (1 - dev / 0.05)) : 0.3,
            note: `实测 η = ${(eta * 100).toFixed(2)}%，卡诺极限 ${(etaC * 100).toFixed(2)}%，偏差 ${(dev * 100).toFixed(2)}%（回热 ${q.regen.toFixed(2)}，损耗 ${q.loss.toFixed(2)}）`,
          };
        },
      },
      {
        id: 'work',
        title: '验证循环净功',
        prompt: '读出一个循环的净功 W，与解析式 n·R·(T_h − T_c)·ln(V₂/V₁) 比较（偏差小于 2%）。',
        hint: '净功就是 p-V 图所围的面积；改变压缩比或温差可以看到 W 的变化。',
        explain: '两个等温过程各做功 nRT·ln(V₂/V₁)，一正一负；净功 = nR(T_h − T_c)ln(V₂/V₁)，与气体种类无关。',
        check: (e) => {
          const s = e.state;
          const g = e._g();
          if (s[P.S.NCYC] < 1) return { done: false, progress: 0.2, note: '等待第一个循环完成…' };
          const th = P.cycleWork(g.n, g.Th, g.Tc, g.V1, g.V2);
          const dev = Math.abs(s[P.S.W_LAST] / th - 1);
          return {
            done: dev < 0.02,
            progress: Math.min(0.95, 0.5 + 0.5 * (1 - dev / 0.1)),
            note: `实测 W = ${s[P.S.W_LAST].toFixed(3)} J，解析 ${th.toFixed(3)} J，偏差 ${(dev * 100).toFixed(2)}%`,
          };
        },
      },
      {
        id: 'regen',
        title: '回热器对效率的影响',
        prompt: '把回热器效率调到 0.5 以下：效率应明显低于卡诺极限（η < 0.9·η_C）。',
        hint: '回热器效率越低，等容换热越依赖外界热源，吸热 Q_h 增大，效率下降。',
        explain: '回热效率为 ε 时，热源还要额外供给 (1 − ε)·n·C_V·(T_h − T_c) 的热量，效率 η = W/Q_h 随之下降。',
        check: (e) => {
          const s = e.state;
          const q = e.params;
          if (s[P.S.NCYC] < 1) return { done: false, progress: 0.2, note: '等待第一个循环完成…' };
          const etaC = P.carnotEfficiency(q.Th, q.Tc);
          const eta = s[P.S.ETA_LAST];
          const ok = q.regen <= 0.5 && eta < 0.9 * etaC;
          return {
            done: ok,
            progress: q.regen <= 0.5 ? (ok ? 1 : 0.6) : 0.3,
            note: `回热效率 ${q.regen.toFixed(2)}：η = ${(eta * 100).toFixed(2)}%，卡诺极限 ${(etaC * 100).toFixed(2)}%`,
          };
        },
      },
      {
        id: 'power',
        title: '功率与转速的关系',
        prompt: '把转速提高一倍（并等待新的循环完成）：输出功率应约增加一倍（偏差小于 10%）。',
        hint: '输出功率 P = 每循环净功 × 每秒循环数；可以用"高速运转"预设与 240 r/min 对比。',
        explain: '每个循环的净功只由温差、压缩比与工质决定；转速只改变每秒做功的次数，因此功率与转速成正比。',
        check: (e) => {
          const s = e.state;
          const q = e.params;
          const pw = e._power();
          const pts = e._pts.filter((p) => Math.abs(p.Th - q.Th) < 1e-6 && Math.abs(p.Tc - q.Tc) < 1e-6 && Math.abs(p.ratio - q.ratio) < 1e-9 && Math.abs(p.regen - q.regen) < 1e-9 && Math.abs(p.loss - q.loss) < 1e-9);
          let best = null;
          for (const p of pts) {
            if (p.rpm <= 0 || Math.abs(p.rpm / q.rpm - 2) > 0.15) continue;
            const dev = Math.abs(pw / p.P - 2);
            if (!best || dev < best.dev) best = { dev, p };
          }
          return {
            done: !!best && best.dev < 0.1,
            progress: best ? Math.min(0.95, 0.6 + 0.4 * (1 - best.dev / 0.1)) : 0.3,
            note: best ? `当前 ${q.rpm} r/min：P = ${pw.toFixed(1)} W；记录 ${best.p.rpm} r/min：P = ${best.p.P.toFixed(1)} W，比值 ${(pw / best.p.P).toFixed(2)}` : '需要先在较低转速下记录一次，再把转速提高一倍',
          };
        },
      },
    ];
  }

  defineKnowledge() {
    return [
      {
        title: '斯特林循环',
        html: `工质在气缸里经历四个过程：
        <div class="formula">等温膨胀（T_h）→ 等容冷却 → 等温压缩（T_c）→ 等容加热</div>
        两个等温过程与热源/冷源交换热量，两个等容过程由回热器完成热交换——理想回热时与外界无热交换。`,
      },
      {
        title: '循环净功与 p-V 图',
        html: `每个循环的净功等于 p-V 图上曲线所围的面积：
        <div class="formula">W = ∮ p·dV = n·R·(T_h − T_c)·ln<span class="frac"><span>V₂</span><span>V₁</span></span></div>
        等温膨胀做正功、等温压缩做负功，两者的差就是净功。`,
      },
      {
        title: '卡诺极限',
        html: `工作在两个热源之间的任何热机，效率都不超过卡诺极限：
        <div class="formula">η_C = 1 − <span class="frac"><span>T_c</span><span>T_h</span></span></div>
        它只由两个热源的温度决定，与工质无关。理想回热的斯特林循环正好达到这个极限。`,
      },
      {
        title: '回热器与实际效率',
        html: `回热器效率为 ε 时，热源还要额外供给等容加热所需的热量：
        <div class="formula">Q_h = n·R·T_h·ln<span class="frac"><span>V₂</span><span>V₁</span></span> + (1 − ε)·n·C_V·(T_h − T_c)，　η = <span class="frac"><span>W·(1 − 摩擦损耗)</span><span>Q_h</span></span></div>
        ε 越低、摩擦越大，实际效率越低于卡诺极限。`,
      },
      {
        title: '热力学第一定律',
        html: `一个循环里工质的内能回到原值，因此
        <div class="formula">W = Q_h − Q_c</div>
        吸热与放热之差就是净功；效率 η = W/Q_h = 1 − Q_c/Q_h。`,
      },
    ];
  }

  defineExtensions() {
    return [
      { q: '为什么实际热机要用回热器？', a: '等容冷却放出的热量如果不回收，就要白白排给冷源，等容加热时还要从热源重新吸热。回热器把这份热量存起来再用，效率因此大幅提高。' },
      { q: '卡诺循环和斯特林循环有什么区别？', a: '卡诺循环用绝热过程代替等容过程，两个绝热过程与外界无热交换；斯特林循环用等容过程加回热器。理想回热时两者效率相同，但斯特林循环更容易在工程上实现。' },
      { q: '提高热源温度为什么能提高效率？', a: '卡诺极限 η_C = 1 − T_c/T_h 随 T_h 增大而增大。同时在相同温差下，净功 W ∝ (T_h − T_c) 也增大，所以提高 T_h 是提高效率与功率的主要途径。' },
      { q: '摩擦损耗为什么把功变成热排给冷源？', a: '摩擦消耗的机械能最终都变成热，通常通过冷却水带走，所以冷源多接收了这部分热量，输出功减少，效率下降。' },
      { q: '压缩比越大越好吗？', a: '压缩比越大，等温膨胀的体积比越大，净功越大；但实际气缸的容积有限，而且压缩比过大时换热时间不够，循环会偏离理想过程。' },
      { q: '热机能把热全部变成功吗？', a: '不能。热力学第二定律要求必须有热量排给低温热源，效率不可能达到 100%，更不可能超过卡诺极限。' },
    ];
  }

  defineGraphs() {
    return [
      new CustomPlot({
        title: 'p-V 图（示功图）：所围面积 = 每循环净功',
        height: 210,
        xLabel: 'V (cm³)',
        yLabel: 'p (kPa)',
        draw: function (g, w, h, e) {
          const gg = e._g();
          const xlo = gg.V1 * 0.94;
          const xhi = gg.V2 * 1.06;
          const pmax = (gg.n * P.R_GAS * gg.Th) / gg.V1;
          const R = this._axes(g, w, h, [xlo * 1e6, xhi * 1e6], [0, pmax * 1.08 / 1000], { xTicks: niceTicks(xlo * 1e6, xhi * 1e6, 4), yTicks: niceTicks(0, (pmax * 1.08) / 1000, 4) });
          const X = (v) => R.x0 + (R.pw * (v * 1e6 - xlo * 1e6)) / (xhi * 1e6 - xlo * 1e6);
          const Y = (v) => R.y0 + R.ph * (1 - v / ((pmax * 1.08) / 1000));
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          const path = (pts, color, lw, alpha) => {
            if (pts.length < 2) return;
            g.strokeStyle = color;
            g.lineWidth = lw;
            g.globalAlpha = alpha;
            g.beginPath();
            for (let i = 0; i < pts.length; i++) {
              const x = X(pts[i][0]);
              const y = Y(pts[i][1] / 1000);
              if (i === 0) g.moveTo(x, y);
              else g.lineTo(x, y);
            }
            g.stroke();
            g.globalAlpha = 1;
          };
          path(e._pvLast, PALETTE.cyan, 1.4, 0.35);
          path(e._pv, PALETTE.cyan, 2, 0.95);
          // 当前状态点
          const s = e.state;
          g.fillStyle = PALETTE.amber;
          g.beginPath();
          g.arc(X(s[P.S.V]), Y(s[P.S.P] / 1000), 3.6, 0, Math.PI * 2);
          g.fill();
          g.restore();
        },
      }),
      new CustomPlot({
        title: 'T-S 图：斯特林循环是一个矩形',
        height: 190,
        xLabel: 'S (J/K)',
        yLabel: 'T (K)',
        draw: function (g, w, h, e) {
          const gg = e._g();
          const cv = P.cvOf(gg.gamma);
          const S1 = P.entropy(gg.n, cv, gg.Tc, gg.V1);
          const S2 = P.entropy(gg.n, cv, gg.Th, gg.V2);
          const pad = (S2 - S1) * 0.12;
          const R = this._axes(g, w, h, [S1 - pad, S2 + pad], [gg.Tc * 0.94, gg.Th * 1.06], { xTicks: niceTicks(S1 - pad, S2 + pad, 4), yTicks: niceTicks(gg.Tc * 0.94, gg.Th * 1.06, 4) });
          const X = (v) => R.x0 + (R.pw * (v - (S1 - pad))) / (S2 - S1 + 2 * pad);
          const Y = (v) => R.y0 + R.ph * (1 - (v - gg.Tc * 0.94) / (gg.Th * 1.06 - gg.Tc * 0.94));
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          // 理论矩形
          g.strokeStyle = 'rgba(111,230,255,0.4)';
          g.lineWidth = 1.3;
          g.setLineDash([4, 3]);
          g.strokeRect(X(S1), Y(gg.Th), X(S2) - X(S1), Y(gg.Tc) - Y(gg.Th));
          g.setLineDash([]);
          const path = (pts, alpha) => {
            if (pts.length < 2) return;
            g.strokeStyle = PALETTE.magenta;
            g.lineWidth = 2;
            g.globalAlpha = alpha;
            g.beginPath();
            for (let i = 0; i < pts.length; i++) {
              const x = X(pts[i][3]);
              const y = Y(pts[i][2]);
              if (i === 0) g.moveTo(x, y);
              else g.lineTo(x, y);
            }
            g.stroke();
            g.globalAlpha = 1;
          };
          path(e._pvLast, 0.35);
          path(e._pv, 0.95);
          const s = e.state;
          g.fillStyle = PALETTE.amber;
          g.beginPath();
          g.arc(X(s[P.S.ENT]), Y(s[P.S.T]), 3.6, 0, Math.PI * 2);
          g.fill();
          g.restore();
        },
      }),
      new LinePlot({
        title: '每循环的净功 W、吸热 Q_h、放热 Q_c',
        window: 40,
        yLabel: 'J',
        xLabel: 't (s)',
        series: [
          { label: 'W', color: PALETTE.green, get: (e) => (e.state[P.S.NCYC] ? e.state[P.S.W_LAST] : NaN) },
          { label: 'Q_h', color: PALETTE.amber, get: (e) => (e.state[P.S.NCYC] ? e.state[P.S.QH_LAST] : NaN) },
          { label: 'Q_c', color: PALETTE.violet, get: (e) => (e.state[P.S.NCYC] ? e.state[P.S.QC_LAST] : NaN) },
        ],
      }),
      new CustomPlot({
        title: '效率 η 随 T_c/T_h（虚线为卡诺极限）',
        height: 190,
        xLabel: 'T_c / T_h',
        yLabel: 'η',
        draw: function (g, w, h, e) {
          const R = this._axes(g, w, h, [0.2, 1], [0, 0.85], { xTicks: niceTicks(0.2, 1, 5), yTicks: niceTicks(0, 0.85, 4) });
          const X = (v) => R.x0 + (R.pw * (v - 0.2)) / 0.8;
          const Y = (v) => R.y0 + R.ph * (1 - v / 0.85);
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          // 卡诺极限
          g.strokeStyle = PALETTE.white;
          g.lineWidth = 1.5;
          g.setLineDash([5, 4]);
          g.beginPath();
          g.moveTo(X(0.2), Y(0.8));
          g.lineTo(X(1), Y(0));
          g.stroke();
          g.setLineDash([]);
          // 当前工况下的理论效率曲线
          const q = e.params;
          const gg = e._g();
          const cv = P.cvOf(gg.gamma);
          g.strokeStyle = PALETTE.cyan;
          g.lineWidth = 1.8;
          g.beginPath();
          for (let i = 0; i <= 80; i++) {
            const x = 0.2 + (0.8 * i) / 80;
            const Th = q.Tc / x;
            const v = P.cycleEfficiency(gg.n, cv, Th, q.Tc, gg.V1, gg.V2, q.regen, q.loss);
            if (i === 0) g.moveTo(X(x), Y(Math.min(0.85, v)));
            else g.lineTo(X(x), Y(Math.min(0.85, v)));
          }
          g.stroke();
          // 记录点
          g.fillStyle = PALETTE.amber;
          for (const p of e._pts) {
            g.beginPath();
            g.arc(X(p.x), Y(Math.min(0.85, p.eta)), 3.2, 0, Math.PI * 2);
            g.fill();
          }
          // 当前工作点
          g.fillStyle = PALETTE.green;
          g.beginPath();
          g.arc(X(q.Tc / q.Th), Y(Math.min(0.85, e.state[P.S.ETA_LAST])), 3.8, 0, Math.PI * 2);
          g.fill();
          g.restore();
        },
      }),
    ];
  }

  // ------------------------------------------------------------------ 场景
  build() {
    const { mat } = this.ctx;
    this.allocState(P.S.N);
    const add = (geo, material, cast = true, receive = true, parent = this.root) => {
      const m = new THREE.Mesh(geo, material);
      m.castShadow = cast;
      m.receiveShadow = receive;
      parent.add(m);
      return m;
    };
    const gun = mat.darkMetal.clone();
    gun.color.setHex(0x343940);
    gun.roughness = 0.62;
    gun.userData.shared = false;
    const glass = mat.glass.clone();
    glass.userData.shared = false;
    glass.opacity = 0.06;
    glass.envMapIntensity = 0.5;
    glass.side = THREE.FrontSide;

    // —— 底板 ——
    add(new THREE.BoxGeometry(0.8, 0.02, 0.36), mat.darkMetal).position.set(0.02, 0.01, 0);

    // —— 气缸组（随压缩比左右移动）——
    this.cyl = new THREE.Group();
    this.root.add(this.cyl);
    this.glassTube = add(new THREE.CylinderGeometry(CYL_R, CYL_R, 1, 36, 1, true).rotateZ(Math.PI / 2), glass, false, false, this.cyl);
    this.gasMat = new THREE.MeshBasicMaterial({ color: 0xff8a4a, transparent: true, opacity: 0.1, blending: THREE.AdditiveBlending, depthWrite: false });
    this.gasMat.userData.shared = false;
    this.gas = add(new THREE.CylinderGeometry(CYL_R - 0.003, CYL_R - 0.003, 1, 28).rotateZ(Math.PI / 2), this.gasMat, false, false, this.cyl);
    this.piston = add(new THREE.CylinderGeometry(CYL_R - 0.002, CYL_R - 0.002, 0.02, 28).rotateZ(Math.PI / 2), gun, true, true, this.cyl);
    // 高温端：电热块 + 发光电热丝
    add(new THREE.BoxGeometry(0.06, 0.11, 0.11), gun, true, true, this.cyl).position.set(-0.03, 0, 0);
    this.coilMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.0, 0.3, 0.09) });
    this.coilMat.userData.shared = false;
    for (let i = 0; i < 3; i++) {
      const t = add(new THREE.TorusGeometry(CYL_R + 0.006, 0.0035, 8, 32).rotateY(Math.PI / 2), this.coilMat, false, false, this.cyl);
      t.position.set(0.012 + i * 0.016, 0, 0);
    }
    // 低温端：水冷套
    const jacketMat = mat.std({ color: 0x2a3a4a, metalness: 0.6, roughness: 0.5 });
    jacketMat.userData.shared = false;
    this.jacket = add(new THREE.CylinderGeometry(CYL_R + 0.009, CYL_R + 0.009, 0.06, 32, 1, true).rotateZ(Math.PI / 2), jacketMat, true, true, this.cyl);
    for (const sz of [-1, 1]) {
      const pipe = add(new THREE.CylinderGeometry(0.005, 0.005, 0.05, 12), mat.steel, false, false, this.cyl);
      pipe.position.set(0, 0.05, sz * 0.02);
    }
    // 支撑
    add(new THREE.BoxGeometry(0.02, Y0 - CYL_R - 0.006, 0.05), gun, true, true, this.cyl).position.set(-0.03, -(CYL_R + 0.006 + (Y0 - CYL_R - 0.006) / 2) + 0.0, 0);
    // 压力表
    this.gaugeTex = drawnTexture((g, cw, ch) => drawGauge(g, cw, ch, 0), { w: 128, h: 128 });
    const gaugeMat = new THREE.MeshStandardMaterial({ map: this.gaugeTex, roughness: 0.4, metalness: 0.2, emissive: 0xffffff, emissiveMap: this.gaugeTex, emissiveIntensity: 0.35 });
    gaugeMat.userData.shared = false;
    this.gauge = add(new THREE.CircleGeometry(0.026, 28), gaugeMat, false, false, this.cyl);
    this.gauge.position.set(0.03, CYL_R + 0.045, 0.004);
    add(new THREE.CylinderGeometry(0.004, 0.004, 0.02, 12), mat.steel, false, false, this.cyl).position.set(0.03, CYL_R + 0.012, 0);
    add(new THREE.CylinderGeometry(0.028, 0.028, 0.008, 28).rotateX(Math.PI / 2), gun, false, false, this.cyl).position.set(0.03, CYL_R + 0.045, -0.002);

    // —— 曲柄连杆与飞轮 ——
    const cg = new THREE.Group();
    cg.position.set(XC, Y0, 0);
    this.root.add(cg);
    add(new THREE.CylinderGeometry(0.05, 0.05, 0.012, 32).rotateX(Math.PI / 2), mat.steel, true, true, cg);
    this.pin = add(new THREE.CylinderGeometry(0.006, 0.006, 0.03, 14).rotateX(Math.PI / 2), mat.brass, false, false, cg);
    this.rod = add(new THREE.BoxGeometry(LR, 0.01, 0.008), mat.aluminum, true, false, cg);
    this.cross = add(new THREE.BoxGeometry(0.03, 0.022, 0.02), gun, true, true, cg);
    this.pistonRod = add(new THREE.CylinderGeometry(0.005, 0.005, ROD, 12).rotateZ(Math.PI / 2), gun, true, false, this.root);
    // 十字头导轨
    add(new THREE.BoxGeometry(0.24, 0.006, 0.03), mat.steel, true, true).position.set(XC - 0.1, Y0 - 0.016, 0);
    // 飞轮
    this.fly = new THREE.Group();
    this.fly.position.set(0, 0, -0.05);
    cg.add(this.fly);
    const rim = add(new THREE.TorusGeometry(0.085, 0.009, 12, 48), gun, true, true, this.fly);
    rim.position.z = 0;
    add(new THREE.CylinderGeometry(0.085, 0.085, 0.012, 48, 1, true).rotateX(Math.PI / 2), gun, false, false, this.fly);
    for (let i = 0; i < 6; i++) {
      const sp = add(new THREE.BoxGeometry(0.16, 0.008, 0.006), mat.steel, false, false, this.fly);
      sp.rotation.z = (i * Math.PI) / 6;
    }
    add(new THREE.CylinderGeometry(0.014, 0.014, 0.03, 20).rotateX(Math.PI / 2), mat.steel, true, false, this.fly);
    // 轴承座
    add(new THREE.BoxGeometry(0.03, Y0 - 0.01, 0.05), gun, true, true).position.set(XC, (Y0 - 0.01) / 2 + 0.01, -0.05);
    add(new THREE.BoxGeometry(0.03, Y0 - 0.01, 0.03), gun, true, true).position.set(XC, (Y0 - 0.01) / 2 + 0.01, 0.0);

    // —— 负载（灯泡）——
    const lx = LOAD_POS[0];
    const lz = LOAD_POS[2];
    add(new THREE.BoxGeometry(0.13, 0.07, 0.1), gun).position.set(lx, 0.055, lz);
    this.lampMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.0, 0.85, 0.45) });
    this.lampMat.userData.shared = false;
    add(new THREE.SphereGeometry(0.017, 20, 14), this.lampMat, false, false).position.set(lx, 0.112, lz);
    add(new THREE.CylinderGeometry(0.012, 0.014, 0.02, 16), mat.brass, false, false).position.set(lx, 0.098, lz);
    this.root.add(
      tubeCable(
        [
          [XC, 0.03, -0.02],
          [0.2, 0.024, 0.06],
          [lx - 0.04, 0.03, lz - 0.05],
        ],
        0.0034,
        mat.rubber,
        { segments: 48, radial: 8 }
      )
    );

    // —— 示意分子 ——
    this.molMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.3, 1.2, 0.9) });
    this.molMat.userData.shared = false;
    const molGeo = new THREE.SphereGeometry(0.0035, 8, 6);
    for (let i = 0; i < N_MOL; i++) {
      const m = add(molGeo, this.molMat, false, false);
      const a = Math.random() * Math.PI * 2;
      const r = 0.03 * Math.sqrt(Math.random());
      this._mol.push({ mesh: m, u: Math.random(), a, r, vu: (Math.random() - 0.5) * 2, va: (Math.random() - 0.5) * 6 });
    }

    // —— 空间标签 ——
    const L2 = this.ctx.labels;
    const world = (x, y, z) => _w.set(x, y + LAB.benchY, z);
    this.labHot = L2.add({ text: () => `高温热源 T_h = ${this.params.Th} K`, position: () => world(this._xl - 0.05, Y0 + 0.135, 0), color: 'amber', offset: [0, -4] });
    this.labCold = L2.add({ text: () => `低温水套 T_c = ${this.params.Tc} K`, position: () => world(this._xl + this._lmax + 0.07, Y0 + 0.135, 0), color: 'cyan', offset: [0, -4] });
    this.labGas = L2.add({ text: () => `工质 p = ${(this.state[P.S.P] / 1000).toFixed(0)} kPa · T = ${this.state[P.S.T].toFixed(0)} K`, position: () => world(this._xl + this._lmax * 0.5, Y0 - 0.075, 0.05), color: 'white', cls: 'plain', offset: [0, -2] });
    this.labFly = L2.add({ text: () => `飞轮 ${this.params.rpm} r/min · P = ${this._power().toFixed(1)} W`, position: () => world(XC + 0.02, Y0 + 0.11, -0.05), color: 'green', offset: [0, -4] });
    this._labels.push(this.labHot, this.labCold, this.labGas, this.labFly);

    // —— 拖拽飞轮调节转速 ——
    this.root.updateMatrixWorld(true);
    this.fly.getWorldPosition(_w);
    const fx = _w.x;
    const fy = _w.y;
    const fz = _w.z;
    this.ctx.drag.add(this.fly, {
      plane: () => this._dragPlane.setFromNormalAndCoplanarPoint(_v.set(0, 0, 1), _w.set(fx, fy, fz)),
      onStart: () => {
        this._wasPaused = this.ctx.app.sim.paused;
        this.ctx.app.sim.paused = true;
        this._dragRef = null;
      },
      onDrag: (pt) => {
        if (!this._dragRef) this._dragRef = { x: pt.x, rpm: this.params.rpm };
        const rpm = this._dragRef.rpm * Math.exp((pt.x - this._dragRef.x) * 4);
        this.setParam('rpm', Math.round(Math.min(600, Math.max(60, rpm)) / 10) * 10);
      },
      onEnd: () => {
        this.ctx.app.sim.paused = this._wasPaused;
        this.ctx.app.ui.syncTransport();
      },
    });
  }

  // ------------------------------------------------------------------ 物理
  _g() {
    const q = this.params;
    const r = q.ratio;
    const V1 = VD / (r - 1);
    const V2 = (VD * r) / (r - 1);
    return {
      n: q.n,
      gamma: P.gasOf(q.gas).gamma,
      V1,
      V2,
      Th: q.Th,
      Tc: Math.min(q.Tc, q.Th - 20),
      rc: RC,
      lr: LR,
      regen: q.regen,
      loss: q.loss,
      omega: ((2 * Math.PI * q.rpm) / 60) * q.rate,
    };
  }

  /** 输出功率（W）：每循环净功 × 每秒循环数 × (1 − 损耗) */
  _power() {
    const s = this.state;
    const q = this.params;
    if (!s[P.S.NCYC]) return 0;
    return (s[P.S.W_LAST] * (1 - q.loss) * q.rpm) / 60;
  }

  _initState() {
    const g = this._g();
    P.initEngine(this.state, g);
    this._xl = XC - 0.24 - (2 * RC * g.V2) / (g.V2 - g.V1); // 气缸左端（热端）位置
    this._lmax = (2 * RC * g.V2) / (g.V2 - g.V1);
  }

  _afterReset() {
    this._pv = [];
    this._pvLast = [];
    this._pts = [];
    this._stepN = 0;
  }

  _step(h) {
    const s = this.state;
    const g = this._g();
    const phi0 = s[P.S.PHI];
    const done = P.stepEngine(s, g, h);
    this._stepN++;
    if (this._stepN % 2 === 0) {
      if (this._pv.length < 600) this._pv.push([s[P.S.V], s[P.S.P], s[P.S.T], s[P.S.ENT]]);
    }
    const a = this.ctx.audio;
    if (a) {
      // 活塞每经过一次止点"咚"一声（每转两次），转速越高越密
      if (Math.floor(s[P.S.PHI] / Math.PI) !== Math.floor(phi0 / Math.PI)) a.thump?.({ gain: 0.24, freq: 75, dur: 0.09, key: 'heatengine', gap: 75 });
      // 飞轮与连杆的低频轰鸣：频率随转速变化
      a.hum?.('heatengine', { freq: Math.max(36, (this.params.rpm / 60) * 8), gain: 0.02 + 0.012 * Math.min(1, this.params.rpm / 600) });
    }
    if (done) {
      this._pvLast = this._pv;
      this._pv = [];
    }
  }

  record() {
    const s = this.state;
    const q = this.params;
    if (!s[P.S.NCYC]) {
      this.ctx.ui?.toast?.('还没有完成一个循环，请稍候', 'info', 2200);
      return;
    }
    this._pts.push({ x: q.Tc / q.Th, eta: s[P.S.ETA_LAST], etaC: P.carnotEfficiency(q.Th, q.Tc), W: s[P.S.W_LAST], Qh: s[P.S.QH_LAST], P: this._power(), rpm: q.rpm, ratio: q.ratio, regen: q.regen, loss: q.loss, Th: q.Th, Tc: q.Tc });
    if (this._pts.length > 40) this._pts.shift();
    this.ctx.ui?.toast?.(`已记录：η = ${(s[P.S.ETA_LAST] * 100).toFixed(1)}%（卡诺极限 ${(P.carnotEfficiency(q.Th, q.Tc) * 100).toFixed(1)}%）`, 'good', 2600);
  }

  clearData() {
    this._pts = [];
    this.ctx.ui?.toast?.('测量数据已清空', 'info', 1800);
  }

  zeroTotals() {
    const s = this.state;
    s[P.S.W_TOT] = 0;
    s[P.S.QH_TOT] = 0;
    s[P.S.NCYC] = 0;
    this.ctx.ui?.toast?.('累计量已清零', 'info', 1800);
  }

  // ------------------------------------------------------------------ 画面同步
  sync(alpha = 1, realDt = 1 / 60) {
    const s = this.state;
    const q = this.params;
    const g = this._g();
    const phi = this.s(P.S.PHI, alpha);
    const V = this.s(P.S.V, alpha);
    const T = this.s(P.S.T, alpha);
    // 气缸几何随压缩比变化
    const lmax = (2 * RC * g.V2) / (g.V2 - g.V1);
    const xl = XC - 0.24 - lmax;
    const lg = (lmax * V) / g.V2;
    this.cyl.position.set(xl, Y0, 0);
    this.glassTube.scale.x = lmax + 0.03;
    this.glassTube.position.set((lmax + 0.03) / 2, 0, 0);
    this.gas.scale.x = Math.max(0.004, lg);
    this.gas.position.set(lg / 2, 0, 0);
    this.piston.position.set(lg + 0.01, 0, 0);
    this.jacket.position.set(lmax * 0.55, 0, 0);
    // 气体颜色随温度
    const k = Math.min(1, Math.max(0, (T - g.Tc) / Math.max(1, g.Th - g.Tc)));
    this.gasMat.color.setRGB(0.2 + 0.7 * k, 0.35 + 0.2 * k, 0.8 - 0.6 * k);
    this.gasMat.opacity = 0.07 + 0.07 * k;
    // 曲柄连杆
    const x = P.pistonX(phi, RC, LR);
    const pinX = XC - RC * Math.cos(phi);
    const pinY = Y0 + RC * Math.sin(phi);
    const chX = XC - x;
    this.pin.position.set(-RC * Math.cos(phi), RC * Math.sin(phi), 0.012);
    this.cross.position.set(chX - XC, 0, 0);
    this.rod.position.set((pinX + chX) / 2 - XC, (pinY + Y0) / 2 - Y0, 0.012);
    this.rod.rotation.z = Math.atan2(Y0 - pinY, chX - pinX);
    this.pistonRod.position.set((xl + lg + 0.02 + chX) / 2, Y0, 0);
    this.fly.rotation.z = Math.PI - phi;
    // 示意分子
    const speed = 0.6 + 1.6 * Math.sqrt(Math.max(0.05, T / 600));
    for (const m of this._mol) {
      m.u += m.vu * speed * realDt * 0.5;
      if (m.u < 0) {
        m.u = 0;
        m.vu = Math.abs(m.vu);
      } else if (m.u > 1) {
        m.u = 1;
        m.vu = -Math.abs(m.vu);
      }
      m.a += m.va * speed * realDt;
      m.mesh.position.set(xl + 0.004 + m.u * Math.max(0.004, lg - 0.008), Y0 + m.r * Math.cos(m.a), m.r * Math.sin(m.a));
      m.mesh.visible = this.show.trails;
    }
    // 负载灯泡亮度随输出功率
    const pw = this._power();
    const lum = Math.min(1.0, 0.3 + pw / 130);
    this.lampMat.color.setRGB(0.95 * lum, 0.78 * lum, 0.4 * lum);
    // 压力表
    this._gaugeAcc += realDt;
    if (this._gaugeAcc > 0.1) {
      this._gaugeAcc = 0;
      const pmax = (g.n * P.R_GAS * g.Th) / g.V1;
      drawGauge(this.gaugeTex.image.getContext('2d'), 128, 128, this.s(P.S.P, alpha) / pmax);
      this.gaugeTex.needsUpdate = true;
    }
    const lab = this.show.labels;
    for (const l of this._labels) l.setVisible(lab);
  }

  onShowChange(key, v) {
    if (key === 'labels') for (const l of this._labels) l.setVisible(v);
  }

  // ------------------------------------------------------------------ 读数
  readouts() {
    const s = this.state;
    const q = this.params;
    const g = this._g();
    const cv = P.cvOf(g.gamma);
    const etaC = P.carnotEfficiency(g.Th, g.Tc);
    const avg = s[P.S.QH_TOT] > 0 ? s[P.S.W_TOT] / s[P.S.QH_TOT] : NaN;
    const list = [
      { label: '本循环净功 W', value: s[P.S.NCYC] ? s[P.S.W_LAST].toFixed(3) : '—', unit: 'J', tone: 'a' },
      { label: '本循环吸热 Q_h', value: s[P.S.NCYC] ? s[P.S.QH_LAST].toFixed(3) : '—', unit: 'J' },
      { label: '本循环放热 Q_c', value: s[P.S.NCYC] ? s[P.S.QC_LAST].toFixed(3) : '—', unit: 'J' },
      { label: '实测效率 η', value: s[P.S.NCYC] ? (s[P.S.ETA_LAST] * 100).toFixed(2) : '—', unit: '%', tone: 'good' },
      { label: '卡诺极限 η_C', value: (etaC * 100).toFixed(2), unit: '%', tone: 'b' },
      { label: '平均效率（累计）', value: Number.isFinite(avg) ? (avg * 100).toFixed(2) : '—', unit: '%' },
      { label: '输出功率 P', value: this._power().toFixed(1), unit: 'W' },
      { label: '气体温度 T', value: s[P.S.T].toFixed(0), unit: 'K' },
      { label: '气体压强 p', value: (s[P.S.P] / 1000).toFixed(1), unit: 'kPa' },
      { label: '气体体积 V', value: (s[P.S.V] * 1e6).toFixed(1), unit: 'cm³' },
      { label: '熵 S', value: s[P.S.ENT].toFixed(3), unit: 'J/K' },
      { label: '已完成循环数', value: String(Math.round(s[P.S.NCYC])), unit: '' },
      { label: '解析净功 nRΔT·ln(V₂/V₁)', value: P.cycleWork(g.n, g.Th, g.Tc, g.V1, g.V2).toFixed(3), unit: 'J' },
      { label: '定容摩尔热容 C_V', value: cv.toFixed(2), unit: 'J/(mol·K)' },
    ];
    return list;
  }

  series() {
    const s = this.state;
    const q = this.params;
    return {
      W_J: s[P.S.W_LAST],
      Qh_J: s[P.S.QH_LAST],
      Qc_J: s[P.S.QC_LAST],
      eta: s[P.S.ETA_LAST],
      eta_carnot: P.carnotEfficiency(q.Th, q.Tc),
      P_W: this._power(),
      T_K: s[P.S.T],
      p_kPa: s[P.S.P] / 1000,
      V_cm3: s[P.S.V] * 1e6,
      cycles: s[P.S.NCYC],
    };
  }
}

export function create(ctx) {
  return new HeatEngineExperiment(ctx);
}
