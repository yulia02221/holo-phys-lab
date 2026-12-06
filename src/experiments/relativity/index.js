// ============================================================================
// 实验 03 · 相对论碰撞
// 教室教具绝对无法呈现：接近光速的碰撞 —— 相对论动量、质能关系、时间膨胀、长度收缩，
// 以及牛顿力学在高速下的定量失效
// ============================================================================
import * as THREE from 'three';
import { Experiment, DEG, sci } from '../../core/experiment.js';
import { LinePlot, BarPlot, CustomPlot, PALETTE, fmtNum, niceTicks } from '../../core/plotting.js';
import { VectorArrow, Trail } from '../../core/interact.js';
import { drawnTexture } from '../../core/textures.js';
import { holoMaterial } from '../../core/materials.js';
import { tubeCable } from '../../core/props.js';
import { LAB } from '../../core/environment.js';
import * as P from './physics.js';

export const meta = {
  id: 'relativity',
  name: '相对论碰撞',
  en: 'RELATIVITY · COLLISIONS',
  tagline: '高速世界里的动量、能量与质量',
};

// —— 器材尺寸（米，root 局部坐标：y = 0 为实验台面）——
const AXIS_Y = 0.3; // 对撞腔轴线离台面高度
const AXIS_Z = 0; // 对撞腔轴线 z
const TUBE_L = 1.5; // 玻璃筒长度
const TUBE_R = 0.11; // 玻璃筒半径
const X_START = 0.5; // 粒子初始位置 |x|（注入器喷口前）
const PLATE = 0.014; // 仪器底板厚度
const X_OUT = TUBE_L / 2 - 0.03; // 到达端盖 → 判定飞出
const Y_OUT = TUBE_R - 0.015; // 撞到玻璃壁 → 判定飞出
const CLOCK_HZ = 2; // 光子钟的实验室系闪烁频率（Hz）
const FLASH_T = 0.55; // 碰撞闪光持续时间（秒）
const ARROW_L0 = 0.06; // 速度箭头最小显示长度（保证低速时端点仍可拖拽）
const ARROW_L1 = 0.26; // 速度箭头随 β 的增量

// —— 状态量索引（Float64Array）——
const X1 = 0;
const Y1 = 1;
const X2 = 2;
const Y2 = 3;
const VX1 = 4;
const VY1 = 5;
const VX2 = 6;
const VY2 = 7;
const PHASE = 8; // 0 接近中 · 1 已碰撞 · 2 已错过（未碰撞）
const TAU1 = 9; // 固有时 τ₁（秒）
const TAU2 = 10;
const CLK1 = 11; // 光子钟相位（周期数）
const CLK2 = 12;
const RUN_T0 = 13; // 本轮发射时刻（仿真秒）
const FLASH = 14; // 碰撞闪光进度（0→1）
const FX = 15; // 碰撞点
const FY = 16;
const GX1 = 17; // 牛顿"幽灵粒子"位置
const GY1 = 18;
const GX2 = 19;
const GY2 = 20;
const RUNS = 21; // 已完成的发射轮数
const OUT1 = 22; // 是否已飞出腔体
const OUT2 = 23;
const N_STATE = 24;

const C1 = 0x6fe6ff; // 粒子 1（青）
const C2 = 0xff6fb5; // 粒子 2（品红）
const X_AXIS = new THREE.Vector3(1, 0, 0);
const _d = new THREE.Vector3();
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();

const MASSES = [
  { value: 0.511, label: '电子 e⁻ · 0.511' },
  { value: 105.7, label: 'μ 子 · 105.7' },
  { value: 938.3, label: '质子 p · 938.3' },
  { value: 939.6, label: '中子 n · 939.6' },
];

/** CustomPlot 通用绘制：坐标轴 + 参考线 + 理论曲线 + 当前工作点 */
function drawCurve(plot, g, w, h, o) {
  const xr = o.xr;
  const yr = o.yr;
  const R = plot._axes(g, w, h, xr, yr, { xTicks: niceTicks(xr[0], xr[1], 5), yTicks: niceTicks(yr[0], yr[1], 4) });
  const X = (v) => R.x0 + (R.pw * (v - xr[0])) / (xr[1] - xr[0]);
  const Y = (v) => R.y0 + R.ph * (1 - (v - yr[0]) / (yr[1] - yr[0]));
  g.save();
  g.beginPath();
  g.rect(R.x0, R.y0, R.pw, R.ph);
  g.clip();
  g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
  for (const r of o.refs || []) {
    g.strokeStyle = r.color;
    g.lineWidth = 1;
    g.setLineDash([4, 4]);
    const y = Y(r.y);
    g.beginPath();
    g.moveTo(R.x0, y);
    g.lineTo(R.x0 + R.pw, y);
    g.stroke();
    g.setLineDash([]);
    if (r.label) {
      g.fillStyle = r.color;
      g.textAlign = 'left';
      g.textBaseline = 'bottom';
      g.fillText(r.label, R.x0 + 4, y - 2);
    }
  }
  // 理论曲线
  g.strokeStyle = o.color;
  g.lineWidth = 1.7;
  g.lineJoin = 'round';
  g.shadowColor = o.color;
  g.shadowBlur = 6;
  g.beginPath();
  const N = 180;
  for (let i = 0; i <= N; i++) {
    const x = xr[0] + ((xr[1] - xr[0]) * i) / N;
    const y = o.fn(x);
    if (!isFinite(y)) continue;
    const px = X(x);
    const py = Y(Math.min(yr[1], Math.max(yr[0], y)));
    if (i === 0) g.moveTo(px, py);
    else g.lineTo(px, py);
  }
  g.stroke();
  g.shadowBlur = 0;
  // 工作点
  for (const m of o.marks || []) {
    if (!isFinite(m.x) || !isFinite(m.y)) continue;
    const px = X(Math.min(xr[1], Math.max(xr[0], m.x)));
    const py = Y(Math.min(yr[1], Math.max(yr[0], m.y)));
    g.fillStyle = m.color;
    g.shadowColor = m.color;
    g.shadowBlur = 10;
    g.beginPath();
    g.arc(px, py, 3.4, 0, Math.PI * 2);
    g.fill();
    g.shadowBlur = 0;
    g.fillStyle = '#fff';
    g.beginPath();
    g.arc(px, py, 1.4, 0, Math.PI * 2);
    g.fill();
    if (m.label) {
      g.fillStyle = m.color;
      g.textAlign = 'left';
      g.textBaseline = 'bottom';
      g.fillText(m.label, px + 6, py - 3);
    }
  }
  g.restore();
}

/** 电源面板贴图（自发光小屏） */
function drawPanel(g, w, h) {
  g.fillStyle = '#03080d';
  g.fillRect(0, 0, w, h);
  g.strokeStyle = 'rgba(111,230,255,0.35)';
  g.lineWidth = 3;
  g.strokeRect(6, 6, w - 12, h - 12);
  g.textBaseline = 'middle';
  g.fillStyle = '#6fe6ff';
  g.font = '600 30px Bahnschrift, "Microsoft YaHei UI", sans-serif';
  g.fillText('对撞腔磁铁电源', 22, 38);
  g.font = '600 20px Bahnschrift, Consolas, sans-serif';
  g.fillStyle = 'rgba(190,225,245,0.75)';
  g.fillText('COLLIDER · COIL PSU', 22, 70);
  g.fillStyle = '#7dffb0';
  g.font = '600 44px Bahnschrift, Consolas, sans-serif';
  g.fillText('β  0.900 c', 22, 124);
  g.fillStyle = '#ffb454';
  g.fillText('I  128.4 A', 22, 176);
  g.fillStyle = 'rgba(111,230,255,0.6)';
  g.font = '600 18px Bahnschrift, Consolas, sans-serif';
  g.fillText('VACUUM 4.2e-7 Pa', 22, 218);
  for (let i = 0; i < 14; i++) {
    g.fillStyle = i % 4 === 0 ? '#7dffb0' : 'rgba(111,230,255,0.45)';
    g.fillRect(w - 40 - i * 16, h - 44, 10, 20);
  }
}

export class RelativityExperiment extends Experiment {
  constructor(ctx) {
    super(ctx);
    Object.assign(this, meta);
    // 自由飞行是匀速直线运动，积分器是"解析精确 + 事件驱动"（碰撞时刻精确到子步长），
    // 因此不存在截断误差；固定步长 1/240 s 只决定采样与历史粒度
    this.physicsDt = 1 / 240;
    this.historyInterval = 1 / 120;
    this.sampleInterval = 1 / 120;
    this.camera = { position: [0.34, 1.72, 2.92], target: [0, 1.2, 0] };
    this.activePreset = 'fast'; // 默认参数即「0.9c 正碰」
    this.plan = null;
    this._labels = [];
    this.tips = [
      '拖拽粒子速度箭头的端点，可以改变速度大小与入射方向。',
      '上下拖拽粒子本体改变瞄准距离 b；b ≥ R 时两粒子擦肩而过，不发生碰撞。',
      '打开"牛顿对照"：碰撞后出现的暗白色幽灵粒子，就是牛顿力学预测的位置。',
      '把速度调到 0.99c：粒子外壳沿运动方向被"压扁"（长度收缩），光子钟明显变慢。',
      '点击"快进到碰撞前"，不必等待低速粒子飞完整个腔体。',
      '右侧"γ–β 关系"图中的工作点随速度移动：β = 0.9c 时 γ 已达 2.29。',
      '选择"完全非弹性"：动能没有消失，而是变成了复合粒子的静止质量 Δm。',
      '等质量、等速度的正碰是"巧合"：相对论与牛顿给出相同的末速度。把质量或速度调成不对称，偏差立刻出现。',
    ];
  }

  // ------------------------------------------------------------------ 参数
  defineParams() {
    return [
      { key: 'm1', label: '粒子 1 静止质量 m₁', type: 'select', options: MASSES, value: 0.511, group: '粒子 · PARTICLES', reset: true, hint: '质量相差越大，相对论效应越显著' },
      { key: 'm2', label: '粒子 2 静止质量 m₂', type: 'select', options: MASSES, value: 0.511, reset: true },
      { key: 'beta1', label: '粒子 1 速度 β₁', unit: 'c', min: 0.01, max: 0.995, value: 0.9, log: true, format: (v) => v.toFixed(3), group: '初始条件 · INITIAL', reset: true, hint: '对数滑块：便于精确调到低速极限' },
      { key: 'beta2', label: '粒子 2 速度 β₂', unit: 'c', min: 0.01, max: 0.995, value: 0.9, log: true, format: (v) => v.toFixed(3), reset: true },
      { key: 'ang1', label: '粒子 1 入射偏角 θ₁', unit: '°', min: -12, max: 12, step: 0.5, value: 0, reset: true, hint: '相对腔轴的偏角（保证束流不撞到玻璃壁）' },
      { key: 'ang2', label: '粒子 2 入射偏角 θ₂', unit: '°', min: -12, max: 12, step: 0.5, value: 0, reset: true },
      { key: 'bRatio', label: '瞄准距离 b/R', min: 0, max: 1, step: 0.01, value: 0, group: '碰撞 · COLLISION', reset: true, hint: 'b ≥ R 时两粒子不碰撞' },
      { key: 'R', label: '相互作用半径 R', unit: 'cm', min: 2, max: 8, step: 0.1, value: 5, reset: true, hint: '硬球模型中两粒子半径之和' },
      { key: 'type', label: '碰撞类型', type: 'select', options: [{ value: 0, label: '弹性（质量不变）' }, { value: 1, label: '完全非弹性（聚变）' }], value: 0, reset: true },
      { key: 'newton', label: '牛顿对照', type: 'toggle', value: true, group: '对照与显示 · A/B', hint: '显示牛顿力学预测的幽灵粒子' },
      { key: 'autoRepeat', label: '自动重复发射', type: 'toggle', value: true, hint: '两粒子飞出腔体后自动重新发射' },
    ];
  }

  _set(o) {
    for (const [k, v] of Object.entries(o)) this.params[k] = v;
  }

  definePresets() {
    return [
      { id: 'lowspeed', name: '低速极限', desc: '电子与质子均以 0.01c 正碰：相对论与牛顿力学的末速度几乎完全一致（偏差约 0.03%），验证经典极限。点击"快进到碰撞前"可立即观察。', apply: (e) => e._set({ m1: 0.511, m2: 938.3, beta1: 0.01, beta2: 0.01, ang1: 0, ang2: 0, bRatio: 0, R: 5, type: 0, newton: true, autoRepeat: true }) },
      { id: 'half', name: '0.5c 正碰', desc: '等质量粒子以 0.5c 对撞：γ = 1.155，时间膨胀 15%，动量已是牛顿值的 1.155 倍。等质量正碰时两套理论恰好都给出"速度交换"，偏差为 0 —— 这是对称性的巧合。', apply: (e) => e._set({ m1: 0.511, m2: 0.511, beta1: 0.5, beta2: 0.5, ang1: 0, ang2: 0, bRatio: 0, R: 5, type: 0, newton: true, autoRepeat: true }) },
      { id: 'fast', name: '0.9c 正碰', desc: '0.9c 对撞：γ = 2.29，时间膨胀 2.29 倍，长度收缩到 43.6%，光子钟明显变慢。把两个粒子调成不同质量或不同速度，即可看到牛顿预测的偏差。', apply: (e) => e._set({ m1: 0.511, m2: 0.511, beta1: 0.9, beta2: 0.9, ang1: 0, ang2: 0, bRatio: 0, R: 5, type: 0, newton: true, autoRepeat: true }) },
      { id: 'ultra', name: '0.99c 正碰', desc: '0.99c 对撞：γ = 7.09，长度收缩到 14%，粒子外壳被压成"薄饼"，光子钟只有实验室频率的 1/7。', apply: (e) => e._set({ m1: 0.511, m2: 0.511, beta1: 0.99, beta2: 0.99, ang1: 0, ang2: 0, bRatio: 0, R: 5, type: 0, newton: true, autoRepeat: true }) },
      { id: 'ep', name: '电子–质子对撞', desc: '质量比 1 : 1836 的对撞：牛顿力学预测电子以 2.70c 反弹（超过光速！），相对论给出 0.9997c，偏差约 170%。', apply: (e) => e._set({ m1: 0.511, m2: 938.3, beta1: 0.9, beta2: 0.9, ang1: 0, ang2: 0, bRatio: 0, R: 5, type: 0, newton: true, autoRepeat: true }) },
      { id: 'fixed', name: '固定靶散射', desc: '电子以 0.9c 轰击近乎静止的质子：轻粒子带走 96% 的动能，重粒子几乎不动 —— 这是"轻粒子带走绝大部分能量"的定量含义。', apply: (e) => e._set({ m1: 0.511, m2: 938.3, beta1: 0.9, beta2: 0.01, ang1: 0, ang2: 0, bRatio: 0, R: 5, type: 0, newton: true, autoRepeat: true }) },
      { id: 'ee', name: '正负电子对撞', desc: '等质量 0.99c 对撞：不变质量 √s = 2γm ≈ 7.24 MeV，实验室系 6.22 MeV 的总动能全部转化为"可用能量"。', apply: (e) => e._set({ m1: 0.511, m2: 0.511, beta1: 0.99, beta2: 0.99, ang1: 0, ang2: 0, bRatio: 0, R: 5, type: 0, newton: true, autoRepeat: true }) },
      { id: 'fusion', name: '完全非弹性聚变', desc: '两个 0.9c 质子聚变成一个复合粒子：新增静止质量 Δm ≈ 2428 MeV/c²，恰好等于质心系总动能 —— 质能关系 E = mc² 的直接验证。', apply: (e) => e._set({ m1: 938.3, m2: 938.3, beta1: 0.9, beta2: 0.9, ang1: 0, ang2: 0, bRatio: 0, R: 5, type: 1, newton: true, autoRepeat: true }) },
    ];
  }

  defineActions() {
    return [
      { id: 'jump', label: '快进到碰撞前', primary: true, hint: '把两粒子直接放到碰撞前 0.08 s 的位置', run: (e) => e.jumpToCollision() },
      { id: 'relaunch', label: '重新发射', hint: '回到注入器喷口重新开始本轮', run: (e) => e.relaunch() },
      { id: 'clear', label: '清空轨迹', run: (e) => e.clearTrails() },
    ];
  }

  defineTasks() {
    return [
      {
        id: 'classic',
        title: '经典极限',
        prompt: '把两粒子的速度都调到 ≤ 0.02c，并让它们发生一次碰撞，确认牛顿预测偏差 < 1%。',
        hint: '在"初始条件"里把 β₁、β₂ 的对数滑块拖到最左端，然后点击"快进到碰撞前"（0.01c 时飞完全程需要 50 s）。',
        explain: '当 β → 0 时 γ → 1 + β²/2，相对论动量 p = γmβ 退化为牛顿动量 mβ，洛伦兹变换退化为伽利略变换。因此低速下两套理论给出相同的末速度 —— 牛顿力学是相对论力学在 β ≪ 1 时的近似。偏差按 β² 增长：β = 0.01 时约 10⁻⁴，β = 0.1 时约 1%，β = 0.9 时超过 100%。',
        check: (e) => {
          const q = e.params;
          const slow = q.beta1 <= 0.02 && q.beta2 <= 0.02;
          const hit = e.state[PHASE] > 0.5;
          const dev = e.plan.dev;
          return {
            done: slow && hit && dev < 0.01,
            progress: (slow ? 0.4 : 0) + (hit ? 0.3 : 0) + (dev < 0.01 ? 0.3 : 0),
            note: `β = ${q.beta1.toFixed(3)}c / ${q.beta2.toFixed(3)}c · 牛顿偏差 ${(dev * 100).toFixed(3)}%${hit ? '' : ' · 等待碰撞'}`,
          };
        },
      },
      {
        id: 'relativity',
        title: '牛顿力学的失效',
        prompt: '让至少一个粒子的速度 ≥ 0.9c，并找到牛顿预测偏差 > 50% 的情形。',
        hint: '等质量、等速度的正碰是"巧合"的对称情形，两套理论给出相同的末速度。把两个粒子的质量调成不同（电子 + 质子），或让两粒子速度不等，偏差立刻出现。',
        explain: '牛顿力学用伽利略变换叠加速度：电子撞上迎面而来的质子时，被预测以 2.70c 反弹 —— 超过光速，这在相对论中不可能。相对论的答案是 0.9997c（电子反而被加速）。偏差定义为 maxᵢ|vᵢ 牛顿 − vᵢ 相对论| / max(|vᵢ 相对论|, β₀/4)。',
        check: (e) => {
          const q = e.params;
          const fast = Math.max(q.beta1, q.beta2) >= 0.9;
          const dev = e.plan.dev;
          const hit = e.state[PHASE] > 0.5;
          return {
            done: fast && hit && dev > 0.5,
            progress: (fast ? 0.4 : 0) + (dev > 0.5 ? 0.3 : 0) + (hit ? 0.3 : 0),
            note: `最大 β = ${Math.max(q.beta1, q.beta2).toFixed(3)}c · 牛顿偏差 ${(dev * 100).toFixed(1)}%${hit ? '' : ' · 等待碰撞'}`,
          };
        },
      },
      {
        id: 'fusion',
        title: '质能关系',
        prompt: '把碰撞类型改为"完全非弹性"并运行到碰撞发生，验证新增静止质量 Δm·c² 与质心系总动能相等（误差 < 1%）。',
        hint: '选择"完全非弹性（聚变）"，速度调到 0.5c 以上让 Δm 足够明显，再点击"快进到碰撞前"。右侧读数中的 Δm 应与"质心系动能"完全相等。',
        explain: '完全非弹性碰撞中，质心系的全部动能都转化为复合粒子的静止质量：M = √s，Δm = M − m₁ − m₂，而质心系总动能 T* = √s − m₁ − m₂，两者恒等。这就是 E = mc²：能量与质量是同一种东西的两种写法。质子–质子 0.9c 聚变时 Δm ≈ 2428 MeV/c²，相当于 2.6 个质子的质量。',
        check: (e) => {
          const q = e.params;
          const p = e.plan;
          const inel = q.type === 1 && p.collide;
          const hit = e.state[PHASE] > 0.5;
          const err = p.TcmBoost > 0 ? Math.abs(p.dM - p.TcmBoost) / p.TcmBoost : 1;
          return {
            done: inel && hit && err < 0.01 && p.dM > 0,
            progress: (inel ? 0.4 : 0) + (hit ? 0.3 : 0) + (err < 0.01 ? 0.3 : 0),
            note: inel ? `Δm·c² = ${fmtNum(p.dM, 4)} MeV · 质心系动能 ${fmtNum(p.TcmBoost, 4)} MeV · 相对误差 ${sci(err, 1)}` : '请先选择"完全非弹性"并让两粒子能够碰撞',
          };
        },
      },
      {
        id: 'light',
        title: '谁带走能量',
        prompt: '让电子（0.511 MeV/c²）与质子（938.3 MeV/c²）碰撞，调节速度使轻粒子带走 90% 以上的动能。',
        hint: '两个粒子都以 0.9c 对撞时，动能几乎全在质子身上。把质子的速度调到接近 0.01c（固定靶），让电子高速入射：电子几乎原速弹回，质子几乎不动。',
        explain: '碰撞中能量按动量守恒分配：轻粒子质量小、速度大，携带的动能 γm − m 却可以远大于重粒子。在"固定靶"构型（重粒子近乎静止）下，轻粒子被弹回时保留绝大部分动能，重粒子只获得极小的反冲能量。这正是卢瑟福散射中 α 粒子几乎原速反弹、而重核几乎不动的相对论版本。',
        check: (e) => {
          const q = e.params;
          const p = e.plan;
          const ratio = Math.min(q.m1, q.m2) / Math.max(q.m1, q.m2);
          const heavy = ratio < 0.01;
          const hit = e.state[PHASE] > 0.5;
          return {
            done: heavy && p.collide && hit && p.lightShare > 0.9,
            progress: (heavy ? 0.3 : 0) + (p.collide ? 0.2 : 0) + (hit ? 0.2 : 0) + (p.lightShare > 0.9 ? 0.3 : 0),
            note: heavy ? `质量比 1 : ${(1 / ratio).toFixed(0)} · 轻粒子末动能占比 ${(p.lightShare * 100).toFixed(1)}%` : '请把两个粒子质量调成电子与质子（质量比 > 100）',
          };
        },
      },
    ];
  }

  defineKnowledge() {
    return [
      {
        title: '相对论动量与能量',
        html: `相对论中动量与能量不再是独立的两条守恒律，而是同一个四维矢量 <b>p^μ = (E/c, p)</b> 的分量：
        <div class="formula">E = γmc²，p = γmβc，γ = 1/√(1−β²)</div>
        <div class="formula">E² = p²c² + m²c⁴</div>
        其中 β = v/c。质壳关系 <b>E² − p²c² = m²c⁴</b> 在任何参考系中都成立（洛伦兹不变量），因此它是判断"这个粒子是什么"的最基本判据。低速时 γ ≈ 1 + β²/2，p ≈ mβ，E ≈ mc² + ½mv²，退化为牛顿力学。`,
      },
      {
        title: '时间膨胀与长度收缩',
        html: `运动的钟变慢、运动的尺变短，二者由同一个因子 γ 联系：
        <div class="formula">Δt = γ·Δτ（实验室时间 = γ × 固有时）</div>
        <div class="formula">L = L₀/γ（沿运动方向收缩，垂直方向不变）</div>
        场景中每个粒子都带一个<b>光子钟</b>：发光环按固有时闪烁，闪烁频率是实验室频率的 <b>1/γ</b>；粒子外的半透明椭球壳沿运动方向被压扁 1/γ。β = 0.99 时 γ = 7.09，钟慢 7 倍、长度收缩到 14%。`,
      },
      {
        title: '质心系与不变质量',
        html: `两粒子体系的总四动量给出质心系速度与不变质量：
        <div class="formula">β_cm = p_tot c / E_tot</div>
        <div class="formula">√s = √(E_tot² − p_tot²c²)（洛伦兹不变量）</div>
        √s 是"可用来产生新粒子的能量"，与参考系无关。对撞机之所以要把两束粒子都加速到接近光速，正是为了把实验室系的动能尽可能多地变成 √s。右侧"不变质量 √s 随 β₁ 变化"图展示了这个收益。`,
      },
      {
        title: '弹性碰撞：质心系散射',
        html: `弹性碰撞不改变静止质量。做法是：先变换到质心系，在质心系中两粒子动量等大反向，碰撞只是把 <b>p₁*</b> 转过一个散射角 χ，再变换回实验室系：
        <div class="formula">p* = √[(s − (m₁+m₂)²)(s − (m₁−m₂)²)] / (2√s)</div>
        <div class="formula">χ = π − 2·asin(b/R)（硬球模型，χ = π 为正碰）</div>
        瞄准距离 b ≥ R 时两粒子不碰撞。注意<b>正碰且等质量</b>时，相对论与牛顿力学恰好都给出"速度交换"，这是对称性造成的巧合。`,
      },
      {
        title: '完全非弹性碰撞与质能关系',
        html: `两粒子并成一个复合粒子，静止质量不再是 m₁ + m₂：
        <div class="formula">M = √s / c²，Δm = M − m₁ − m₂</div>
        <div class="formula">Δm·c² = 质心系总动能 T*</div>
        动能没有"消失"，而是变成了复合粒子的<b>静止质量</b>。这正是核聚变放能的机制：聚变后总静止质量减小，差额以能量形式释放。两个 0.9c 质子聚变时 Δm ≈ 2428 MeV/c²，约为 2.6 个质子质量。`,
      },
      {
        title: '牛顿力学为什么会失效',
        html: `牛顿力学用伽利略变换叠加速度 v = v₁ + v₂，并认为质量与速度无关。在高速下这两点都不成立：
        <div class="formula">相对论速度叠加：v = (v₁ + v₂) / (1 + v₁v₂/c²)</div>
        电子与质子以 0.9c 迎面对撞时，牛顿力学预测电子以 <b>2.70c</b> 反弹（超过光速，荒谬），相对论给出 0.9997c。本实验用同样的初始速度与瞄准距离做牛顿硬球碰撞，得到暗白色的"幽灵粒子"与偏差读数，偏差定义为 maxᵢ|vᵢ<sup>牛</sup> − vᵢ<sup>相</sup>| / max(|vᵢ<sup>相</sup>|, β₀/4)。`,
      },
      {
        title: '光子钟与多普勒效应',
        html: `光子钟是"一根光棒两端来回反射"的理想钟，其读数只依赖固有时。实验室系看到的频率为：
        <div class="formula">f = f₀ / (γ(1 − β cosθ))</div>
        横向观察（cosθ = 0）时 f = f₀/γ，这正是<b>时间膨胀</b>；迎面观察（cosθ = 1）时还要再乘一个多普勒因子 1/(1−β)。场景中的发光环按横向多普勒因子闪烁，因此速度越快闪得越慢。`,
      },
    ];
  }

  defineExtensions() {
    return [
      { q: '为什么电子–质子对撞时，牛顿力学会预测出超过光速的速度？', a: '牛顿力学把碰撞看成"两个小球交换动量"，并用伽利略变换叠加速度：轻粒子被重粒子反弹时速度变为 2v₂ − v₁ = 2.7c。相对论中速度叠加是 (v₁+v₂)/(1+v₁v₂/c²)，永远不会超过 c；同时动量 p = γmβ 随速度急剧增大，碰撞必须把更多的能量留在重粒子身上，于是电子只能以 0.9997c 反弹。' },
      { q: '把两个粒子都调到 0.995c，为什么 √s 增长得越来越慢？', a: '√s ≈ 2γm，而 γ = 1/√(1−β²) 在 β → 1 时发散但极其缓慢：β 从 0.9 到 0.99，γ 只从 2.29 增到 7.09；再从 0.99 到 0.999，γ 也只到 22.4。继续提高速度的收益递减，这正是对撞机越造越大、越造越贵的原因。' },
      { q: '正负电子对撞时，实验室系的总动能和 √s 有什么区别？', a: '实验室系总动能是两个粒子动能之和 T = 2(γ−1)m；而 √s = 2γm 包含了静止质量。差值 2m 是"不能动用的"静止质量。对撞构型下 √s 远大于固定靶构型（固定靶时 √s ≈ m₂ + m₁γ₁，只有对撞的几分之一），所以现代对撞机都采用对撞束。' },
      { q: '完全非弹性碰撞中"消失"的动能真的变成了质量吗？', a: '是。复合粒子的静止质量 M = √s > m₁ + m₂，多出来的 Δm 就是质心系全部动能转化的结果。反过来，核聚变与核裂变则是静止质量减小、差额变成动能释放。E = mc² 说明能量与质量是同一种东西。' },
      { q: '为什么高速粒子的外壳看起来像"薄饼"？', a: '那是长度收缩：沿运动方向的长度变为 L₀/γ，而垂直方向不变。需要注意，"看到的形状"还包含光行时效应（Terrell 旋转），本实验只展示洛伦兹收缩的静态截面，不含光行时。' },
      { q: '如果把相互作用半径 R 调得很小，会发生什么？', a: 'R 越小，需要越精确的瞄准才能碰撞（b < R 的窗口越窄），散射角 χ = π − 2·asin(b/R) 对 b 越敏感：b 稍大一点就擦肩而过。这对应真实实验中"截面"的概念 —— 截面越小，粒子越难碰到一起。' },
    ];
  }

  defineGraphs() {
    const kineticPlot = new LinePlot({
      title: '两粒子动能（碰撞前后各为常数）',
      window: 16,
      yLabel: 'MeV',
      xLabel: 't (s)',
      height: 150,
      series: [
        { label: 'T₁', color: PALETTE.cyan, get: (e) => e.kinetic(0) },
        { label: 'T₂', color: PALETTE.magenta, get: (e) => e.kinetic(1) },
        { label: '总动能', color: PALETTE.white, get: (e) => e.kinetic(0) + e.kinetic(1) },
      ],
    });
    this.plotGamma = new CustomPlot({
      title: 'γ – β 关系（当前工作点）',
      xLabel: 'β (c)',
      yLabel: 'γ',
      height: 172,
      legend: [
        { label: 'γ(β) 理论曲线', color: PALETTE.white },
        { label: '粒子 1', color: PALETTE.cyan },
        { label: '粒子 2', color: PALETTE.magenta },
      ],
      draw: (g, w, h) => this._drawGammaBeta(g, w, h),
    });
    this.plotSqrtS = new CustomPlot({
      title: '不变质量 √s 随 β₁ 变化',
      xLabel: 'β₁ (c)',
      yLabel: '√s (MeV)',
      height: 172,
      legend: [
        { label: '√s(β₁) 理论曲线', color: PALETTE.amber },
        { label: '当前工作点', color: PALETTE.green },
      ],
      draw: (g, w, h) => this._drawSqrtS(g, w, h),
    });
    const barPlot = new BarPlot({
      title: '末动能：相对论 vs 牛顿',
      yLabel: 'MeV',
      height: 160,
      legend: false,
      bars: [
        { label: '①相对论', color: PALETTE.cyan, get: (e) => e.plan.TR1 },
        { label: '①牛顿', color: PALETTE.white, get: (e) => e.plan.TN1 },
        { label: '②相对论', color: PALETTE.magenta, get: (e) => e.plan.TR2 },
        { label: '②牛顿', color: PALETTE.white, get: (e) => e.plan.TN2 },
      ],
    });
    return [kineticPlot, this.plotGamma, barPlot, this.plotSqrtS];
  }

  // ------------------------------------------------------------------ 场景
  _mesh(geo, material, cast = true, receive = true) {
    const m = new THREE.Mesh(geo, material);
    m.castShadow = cast;
    m.receiveShadow = receive;
    this.root.add(m);
    return m;
  }

  /** 回转体环（带倒角），轴线沿 X 方向 */
  _ring(rIn, rOut, h, material, { bevel = 0.004, seg = 56, cast = true } = {}) {
    const pts = [
      new THREE.Vector2(rIn, -h / 2),
      new THREE.Vector2(rOut - bevel, -h / 2),
      new THREE.Vector2(rOut, -h / 2 + bevel),
      new THREE.Vector2(rOut, h / 2 - bevel),
      new THREE.Vector2(rOut - bevel, h / 2),
      new THREE.Vector2(rIn, h / 2),
      new THREE.Vector2(rIn, -h / 2),
    ];
    return this._mesh(new THREE.LatheGeometry(pts, seg).rotateZ(Math.PI / 2), material, cast, true);
  }

  /** 一个粒子：高亮核心 + 洛伦兹收缩椭球壳 + 光子钟发光环 */
  _makeParticle(color) {
    const mat = this.ctx.mat;
    const coreMat = mat.glow(color, 3.4);
    coreMat.userData.shared = false;
    const g = new THREE.Group();
    const core = new THREE.Mesh(new THREE.SphereGeometry(0.0105, 28, 18), coreMat);
    const shell = new THREE.Mesh(new THREE.SphereGeometry(1, 44, 28), holoMaterial({ color, opacity: 0.6, rim: 1.7, scan: 0.28, speed: 3 }));
    const clockMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(color) });
    const clock = new THREE.Mesh(new THREE.TorusGeometry(1, 0.1, 12, 72).rotateY(Math.PI / 2), clockMat);
    const bead = new THREE.Mesh(new THREE.SphereGeometry(0.17, 14, 10), mat.glowWhite);
    clock.add(bead);
    g.add(core, shell, clock);
    this.root.add(g);
    return { g, core, shell, clock, clockMat, bead, color: new THREE.Color(color) };
  }

  build() {
    const { mat } = this.ctx;
    this.allocState(N_STATE);
    const Y = AXIS_Y;
    const half = TUBE_L / 2;

    // —— 仪器底板 ——
    const plate = this._mesh(new THREE.BoxGeometry(1.92, PLATE, 0.62), mat.blackAnodized);
    plate.position.set(0, PLATE / 2, -0.07);
    const boltGeo = new THREE.CylinderGeometry(0.007, 0.007, 0.006, 6);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const b = this._mesh(boltGeo, mat.chrome);
      b.position.set(sx * 0.9, PLATE + 0.003, -0.07 + sz * 0.26);
    }

    // —— 真空对撞腔：水平玻璃圆筒（单面、低反射，避免泛白）——
    const tubeGlass = mat.glass.clone();
    tubeGlass.userData.shared = false;
    tubeGlass.opacity = 0.085;
    tubeGlass.envMapIntensity = 0.6;
    tubeGlass.side = THREE.FrontSide;
    const tube = this._mesh(new THREE.CylinderGeometry(TUBE_R, TUBE_R, TUBE_L, 72, 1, true).rotateZ(Math.PI / 2), tubeGlass, false, false);
    tube.position.set(0, Y, AXIS_Z);
    // 铜线圈环（磁铁）+ 线圈骨架
    for (const x of [-0.58, -0.3, 0.3, 0.58]) {
      const bob = this._ring(TUBE_R + 0.002, TUBE_R + 0.026, 0.056, mat.plasticBlack, { bevel: 0.003 });
      bob.position.set(x, Y, AXIS_Z);
      const coil = this._mesh(new THREE.TorusGeometry(TUBE_R + 0.02, 0.015, 18, 72).rotateY(Math.PI / 2), mat.copper);
      coil.position.set(x, Y, AXIS_Z);
      const band = this._mesh(new THREE.TorusGeometry(TUBE_R + 0.034, 0.003, 8, 72).rotateY(Math.PI / 2), mat.chrome);
      band.position.set(x, Y, AXIS_Z);
      const lug = this._mesh(new THREE.BoxGeometry(0.03, 0.02, 0.03), mat.brass);
      lug.position.set(x, Y - TUBE_R - 0.035, AXIS_Z - 0.06);
    }
    // 对撞区标记环（留出中心，保证碰撞点不被遮挡）
    for (const x of [-0.105, 0.105]) {
      const mark = this._ring(TUBE_R + 0.002, TUBE_R + 0.014, 0.012, mat.darkMetal, { bevel: 0.002 });
      mark.position.set(x, Y, AXIS_Z);
      const glow = this._mesh(new THREE.TorusGeometry(TUBE_R + 0.0155, 0.0028, 8, 72).rotateY(Math.PI / 2), mat.glowCyan, false, false);
      glow.position.set(x, Y, AXIS_Z);
    }
    // 金属端盖（注入器）：带束流孔的回转体法兰
    for (const s of [-1, 1]) {
      const flange = this._ring(0.032, 0.152, 0.026, mat.steel);
      flange.position.set(s * half, Y, AXIS_Z);
      const body = this._ring(0.032, 0.128, 0.1, mat.blackAnodized, { bevel: 0.006 });
      body.position.set(s * (half + 0.062), Y, AXIS_Z);
      const cap = this._ring(0.032, 0.1, 0.03, mat.darkMetal, { bevel: 0.005 });
      cap.position.set(s * (half + 0.126), Y, AXIS_Z);
      const seal = this._mesh(new THREE.TorusGeometry(0.132, 0.004, 8, 64).rotateY(Math.PI / 2), mat.chrome);
      seal.position.set(s * (half - 0.012), Y, AXIS_Z);
      const glow = this._mesh(new THREE.TorusGeometry(0.036, 0.003, 8, 48).rotateY(Math.PI / 2), mat.glowCyan, false, false);
      glow.position.set(s * (half - 0.014), Y, AXIS_Z);
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2 + Math.PI / 8;
        const b = this._mesh(boltGeo, mat.chrome);
        b.rotation.z = Math.PI / 2;
        b.position.set(s * (half - 0.014), Y + 0.132 * Math.cos(a), AXIS_Z + 0.132 * Math.sin(a));
      }
      // 注入器喷嘴（伸入腔体，束流由此射出；细端朝向腔体中心）
      const noz = this._mesh(new THREE.CylinderGeometry(0.02, 0.011, 0.16, 24).rotateZ((-s * Math.PI) / 2), mat.darkMetal);
      noz.position.set(s * (half - 0.085), Y, AXIS_Z);
      const nozTip = this._mesh(new THREE.TorusGeometry(0.0125, 0.0025, 8, 32).rotateY(Math.PI / 2), mat.brass);
      nozTip.position.set(s * (half - 0.166), Y, AXIS_Z);
    }

    // —— 两个支撑支架 ——
    const cradleGeo = new THREE.TorusGeometry(TUBE_R + 0.012, 0.012, 12, 36, Math.PI).rotateY(Math.PI / 2);
    for (const s of [-1, 1]) {
      const x = s * 0.7;
      const base = this._mesh(new THREE.BoxGeometry(0.15, 0.022, 0.26), mat.blackAnodized);
      base.position.set(x, PLATE + 0.011, AXIS_Z);
      const post = this._mesh(new THREE.CylinderGeometry(0.017, 0.022, Y - TUBE_R - PLATE - 0.024, 24), mat.steel);
      post.position.set(x, PLATE + 0.022 + (Y - TUBE_R - PLATE - 0.024) / 2, AXIS_Z);
      const cradle = this._mesh(cradleGeo, mat.darkMetal);
      cradle.position.set(x, Y, AXIS_Z);
      cradle.rotation.x = Math.PI; // 半环托住腔体下半部
      const collar = this._mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.016, 24), mat.chrome);
      collar.position.set(x, PLATE + 0.03, AXIS_Z);
      for (const sz of [-1, 1]) {
        const b = this._mesh(boltGeo, mat.chrome);
        b.position.set(x, PLATE + 0.025, AXIS_Z + sz * 0.1);
      }
    }

    // —— 底部真空泵（涡轮分子泵）与抽气管 ——
    const pumpX = 0.16;
    const pumpZ = -0.2;
    const pump = this._mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.12, 40), mat.darkMetal);
    pump.position.set(pumpX, PLATE + 0.06, pumpZ);
    const pumpHead = this._mesh(new THREE.CylinderGeometry(0.046, 0.07, 0.04, 40), mat.steel);
    pumpHead.position.set(pumpX, PLATE + 0.14, pumpZ);
    const pumpFlange = this._mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.03, 28), mat.chrome);
    pumpFlange.position.set(pumpX, PLATE + 0.175, pumpZ);
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2;
      const fin = this._mesh(new THREE.BoxGeometry(0.012, 0.1, 0.03), mat.aluminum);
      fin.position.set(pumpX + 0.078 * Math.cos(a), PLATE + 0.06, pumpZ + 0.078 * Math.sin(a));
      fin.rotation.y = -a + Math.PI / 2;
    }
    const pipe = tubeCable(
      [
        [pumpX, PLATE + 0.19, pumpZ],
        [pumpX, PLATE + 0.245, pumpZ * 0.8],
        [pumpX * 0.5, Y - TUBE_R - 0.035, pumpZ * 0.35],
        [0.03, Y - TUBE_R - 0.012, AXIS_Z],
      ],
      0.012,
      mat.steel,
      { segments: 48, radial: 12 }
    );
    this.root.add(pipe);
    const port = this._mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.026, 24), mat.chrome);
    port.position.set(0.03, Y - TUBE_R - 0.014, AXIS_Z);

    // —— 磁铁电源机箱（带自发光小屏）与线缆 ——
    const psuX = -0.45;
    const psuZ = -0.26;
    const psu = this._mesh(new THREE.BoxGeometry(0.34, 0.17, 0.22), mat.plasticBlack);
    psu.position.set(psuX, PLATE + 0.085, psuZ);
    const psuTop = this._mesh(new THREE.BoxGeometry(0.3, 0.008, 0.18), mat.aluminum);
    psuTop.position.set(psuX, PLATE + 0.174, psuZ);
    const panelTex = drawnTexture(drawPanel, { w: 512, h: 256 });
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.1), new THREE.MeshBasicMaterial({ map: panelTex, color: new THREE.Color(1.5, 1.5, 1.5) }));
    panel.position.set(psuX - 0.04, PLATE + 0.1, psuZ + 0.111);
    this.root.add(panel);
    for (let k = 0; k < 3; k++) {
      const knob = this._mesh(new THREE.CylinderGeometry(0.011, 0.013, 0.014, 20).rotateX(Math.PI / 2), mat.steel);
      knob.position.set(psuX + 0.1, PLATE + 0.14 - k * 0.04, psuZ + 0.116);
    }
    // 电源 → 左侧两组线圈（沿底板走线，再接到线圈接线柱）
    for (const [x, k] of [
      [-0.58, 0],
      [-0.3, 1],
    ]) {
      const cable = tubeCable(
        [
          [psuX - 0.05 + k * 0.1, PLATE + 0.04, psuZ + 0.112],
          [psuX - 0.05 + k * 0.1, PLATE + 0.018, -0.11],
          [x, PLATE + 0.014, -0.09],
          [x, Y - TUBE_R - 0.075, -0.066],
          [x, Y - TUBE_R - 0.04, -0.058],
        ],
        0.006,
        mat.rubber,
        { segments: 48, radial: 8 }
      );
      this.root.add(cable);
    }
    // 右侧两组线圈 → 接线盒
    const jbox = this._mesh(new THREE.BoxGeometry(0.11, 0.05, 0.08), mat.plasticBlack);
    jbox.position.set(0.62, PLATE + 0.025, -0.26);
    const jlid = this._mesh(new THREE.BoxGeometry(0.09, 0.006, 0.06), mat.aluminum);
    jlid.position.set(0.62, PLATE + 0.053, -0.26);
    for (const [x, k] of [
      [0.3, 0],
      [0.58, 1],
    ]) {
      const cable = tubeCable(
        [
          [x, Y - TUBE_R - 0.04, -0.058],
          [x, Y - TUBE_R - 0.075, -0.066],
          [x, PLATE + 0.014, -0.1 - k * 0.03],
          [0.62 - 0.03 + k * 0.06, PLATE + 0.016, -0.2],
          [0.62 - 0.03 + k * 0.06, PLATE + 0.03, -0.22],
        ],
        0.006,
        mat.rubber,
        { segments: 48, radial: 8 }
      );
      this.root.add(cable);
    }

    // —— 粒子、速度矢量、轨迹、牛顿幽灵粒子 ——
    this.P = [this._makeParticle(C1), this._makeParticle(C2)];
    this.vel = [
      new VectorArrow({ color: C1, radius: 0.0038, headLength: 0.042, headRadius: 0.012, intensity: 1.8 }),
      new VectorArrow({ color: C2, radius: 0.0038, headLength: 0.042, headRadius: 0.012, intensity: 1.8 }),
    ];
    this.trail = [
      new Trail({ max: 900, color: C1, width: 2.2, fade: true, minStep: 0.004 }),
      new Trail({ max: 900, color: C2, width: 2.2, fade: true, minStep: 0.004 }),
    ];
    for (const a of this.vel) this.root.add(a.group);
    for (const t of this.trail) this.root.add(t.line);
    const ghostMat = new THREE.MeshBasicMaterial({ color: 0xdfe8f0, transparent: true, opacity: 0.42, depthWrite: false });
    this.ghost = [0, 1].map(() => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.0095, 20, 14), ghostMat);
      this.root.add(m);
      return m;
    });
    // 初始位置标记环（粒子飞出后仍可在此处拖拽设置初始条件）
    this.marker = [C1, C2].map((c) => {
      const m = new THREE.Mesh(new THREE.TorusGeometry(0.017, 0.0022, 8, 40).rotateY(Math.PI / 2), mat.glow(c, 1.3));
      m.material.userData.shared = false;
      this.root.add(m);
      return m;
    });

    // —— 碰撞闪光：冲击环 + 光球 ——
    this.flashRing = new THREE.Mesh(
      new THREE.RingGeometry(0.74, 1, 64),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffffff).multiplyScalar(2.8), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
    );
    this.flashBall = new THREE.Mesh(
      new THREE.SphereGeometry(1, 24, 16),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffd890).multiplyScalar(3.2), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false })
    );
    this.root.add(this.flashRing, this.flashBall);

    // —— 拖拽手柄（不可见拾取体）——
    const hitGeo = new THREE.SphereGeometry(0.03, 12, 8);
    const hitMat = new THREE.MeshBasicMaterial({ visible: false });
    this.bodyHit = [0, 1].map(() => {
      const m = new THREE.Mesh(hitGeo, hitMat);
      this.root.add(m);
      return m;
    });
    this.tipHit = [0, 1].map(() => {
      const m = new THREE.Mesh(hitGeo, hitMat);
      this.root.add(m);
      return m;
    });
    // 拖拽平面：对撞腔轴线所在的竖直平面（世界坐标）
    const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -(this.root.position.z + AXIS_Z));
    const grab = (obj, i, onDrag, onHover) => {
      this.ctx.drag.add(obj, {
        plane,
        keepOffset: false,
        onStart: () => {
          this._wasPaused = this.ctx.app.sim.paused;
          this.ctx.app.sim.paused = true;
        },
        onDrag,
        onEnd: () => {
          this.ctx.app.sim.paused = this._wasPaused;
          this.ctx.app.ui.syncTransport();
        },
        onHover,
      });
    };
    for (let i = 0; i < 2; i++) {
      // 拖拽粒子本体：上下移动改变瞄准距离 b
      grab(this.bodyHit[i], i, (pt) => this._dragB(pt), (on) => this.marker[i].scale.setScalar(on ? 1.45 : 1));
      // 拖拽速度箭头端点：改变速度大小与方向
      grab(
        this.tipHit[i],
        i,
        (pt) => this._dragV(i, pt),
        (on) => this.vel[i].setColor(i === 0 ? C1 : C2, on ? 2.8 : 1.8)
      );
    }

    // —— 空间标签（世界坐标）——
    const L = this.ctx.labels;
    const world = (x, y, z) => _w.set(x, y + LAB.benchY, z);
    const beta = (i) => Math.hypot(i === 0 ? this.state[VX1] : this.state[VX2], i === 0 ? this.state[VY1] : this.state[VY2]);
    this.labP = [
      L.add({ text: () => `γ₁ = ${P.gammaOf(beta(0)).toFixed(2)} · β₁ = ${beta(0).toFixed(4)}c`, position: () => world(this.P[0].g.position.x, this.P[0].g.position.y + 0.045, AXIS_Z), color: 'cyan', cls: 'plain', offset: [0, -4] }),
      L.add({ text: () => `γ₂ = ${P.gammaOf(beta(1)).toFixed(2)} · β₂ = ${beta(1).toFixed(4)}c`, position: () => world(this.P[1].g.position.x, this.P[1].g.position.y - 0.045, AXIS_Z), color: 'magenta', cls: 'plain', offset: [0, 30] }),
    ];
    this.labHit = L.add({
      text: () => {
        const p = this.plan;
        if (this.state[PHASE] > 1.5) return '未碰撞（b ≥ R，两粒子擦肩而过）';
        return p.inelastic ? `聚变 · Δm = ${fmtNum(p.dM, 3)} MeV/c²` : `碰撞 · 质心系散射角 χ = ${(p.chi / DEG).toFixed(0)}°`;
      },
      position: () => world(this.state[FX], this.state[FY] + AXIS_Y + 0.075, AXIS_Z),
      color: 'amber',
      offset: [0, -6],
    });
    this.labGhost = L.add({
      text: () => {
        const p = this.plan;
        return `牛顿预测 v₁ = ${fmtNum(Math.hypot(p.vN1[0], p.vN1[1]), 3)}c · 偏差 ${(p.dev * 100).toFixed(0)}%`;
      },
      position: () => world(this.ghost[0].position.x, this.ghost[0].position.y - 0.03, AXIS_Z),
      color: 'white',
      cls: 'plain',
      offset: [0, 14],
    });
    this.labTube = L.add({ text: '真空对撞腔 · 1.5 m', position: () => world(-0.6, Y + TUBE_R + 0.05, AXIS_Z), color: 'white', cls: 'plain', offset: [0, -4] });
    this._labels.push(this.labP[0], this.labP[1], this.labHit, this.labGhost, this.labTube);
  }

  // ------------------------------------------------------------------ 物理
  /** 由当前参数计算本轮的碰撞方案（初始条件、碰撞时刻、相对论与牛顿的末速度） */
  _computePlan() {
    const q = this.params;
    const m1 = q.m1;
    const m2 = q.m2;
    const R = q.R / 100; // 相互作用半径（米）
    const b = q.bRatio * R; // 瞄准距离（米）
    const a1 = q.ang1 * DEG;
    const a2 = q.ang2 * DEG;
    const r1 = [-X_START, b / 2];
    const r2 = [X_START, -b / 2];
    const v1 = [q.beta1 * Math.cos(a1), q.beta1 * Math.sin(a1)];
    const v2 = [-q.beta2 * Math.cos(a2), q.beta2 * Math.sin(a2)];
    const f = P.cmFrame(m1, v1, m2, v2);
    const lab = P.closestApproach(r1, v1, r2, v2);
    const cm = P.cmImpact(r1, v1, m1, r2, v2, m2);
    const chi = P.scatter(cm.b, R); // 相对论：质心系硬球散射角
    const chiN = P.scatter(lab.b, R); // 牛顿：伽利略质心系硬球散射角
    const collide = chi >= 0 && lab.vrel > 1e-9;
    const inelastic = q.type === 1;
    // 实验室系接触时刻：两球心距等于 R 的最早时刻（最近距离之前）
    let tc = lab.tc;
    if (collide) tc = Math.max(0, lab.tc - Math.sqrt(Math.max(0, R * R - lab.b * lab.b)) / lab.vrel);
    // 质心系总动能（由两粒子四动量独立算出，用于验证 Δm·c² = T*）
    const e1 = P.boost(f.g1 * m1, f.g1 * m1 * v1[0], f.g1 * m1 * v1[1], f.bx, f.by, {});
    const e2 = P.boost(f.g2 * m2, f.g2 * m2 * v2[0], f.g2 * m2 * v2[1], f.bx, f.by, {});
    const p = {
      m1,
      m2,
      R,
      b,
      bStar: cm.b,
      r1,
      r2,
      v1,
      v2,
      collide,
      inelastic,
      tc,
      tcLab: lab.tc,
      chi: collide ? chi : 0,
      chiN,
      sign: cm.sign,
      signN: lab.sign,
      E: f.E,
      px: f.px,
      py: f.py,
      s: f.s,
      sqrtS: f.sqrtS,
      bx: f.bx,
      by: f.by,
      gamma: f.gamma,
      pStar: f.pStar,
      TcmBoost: e1.E - m1 + (e2.E - m2),
      M: 0,
      dM: 0,
      vR1: v1,
      vR2: v2,
      vN1: v1,
      vN2: v2,
      TR1: 0,
      TR2: 0,
      TN1: 0,
      TN2: 0,
      dev: 0,
      lightShare: 0,
    };
    if (collide) {
      if (inelastic) {
        const n = P.inelastic(m1, v1, m2, v2);
        p.M = n.M;
        p.dM = n.dM;
        p.vR1 = n.v;
        p.vR2 = n.v;
      } else {
        const e = P.elastic(m1, v1, m2, v2, chi, cm.sign);
        p.vR1 = e.v1;
        p.vR2 = e.v2;
      }
    }
    if (chiN >= 0) {
      if (inelastic) {
        const n = P.newtonianInelastic(m1, v1, m2, v2);
        p.vN1 = n.v;
        p.vN2 = n.v;
      } else {
        const n = P.newtonian(m1, v1, m2, v2, chiN, lab.sign);
        p.vN1 = n.v1;
        p.vN2 = n.v2;
      }
    }
    // 末动能（相对论 / 牛顿）
    const mR1 = inelastic && collide ? p.M : m1;
    const mR2 = inelastic && collide ? 0 : m2;
    p.TR1 = (P.gamma(p.vR1[0], p.vR1[1]) - 1) * mR1;
    p.TR2 = (P.gamma(p.vR2[0], p.vR2[1]) - 1) * mR2;
    const mN = inelastic ? m1 + m2 : 0;
    p.TN1 = inelastic ? 0.5 * mN * (p.vN1[0] * p.vN1[0] + p.vN1[1] * p.vN1[1]) : 0.5 * m1 * (p.vN1[0] * p.vN1[0] + p.vN1[1] * p.vN1[1]);
    p.TN2 = inelastic ? 0 : 0.5 * m2 * (p.vN2[0] * p.vN2[0] + p.vN2[1] * p.vN2[1]);
    // 牛顿预测偏差：maxᵢ|vᵢ 牛 − vᵢ 相| / max(|vᵢ 相|, β₀/4)
    const ref = 0.25 * Math.max(q.beta1, q.beta2);
    const one = (a, b2) => Math.hypot(a[0] - b2[0], a[1] - b2[1]) / Math.max(Math.hypot(b2[0], b2[1]), ref, 1e-6);
    p.dev = Math.max(one(p.vN1, p.vR1), one(p.vN2, p.vR2));
    // 轻粒子（质量较小者）在末态中带走的动能占比
    const lightFirst = m1 <= m2;
    const TL = lightFirst ? p.TR1 : p.TR2;
    const TH = lightFirst ? p.TR2 : p.TR1;
    p.lightShare = TL + TH > 0 ? TL / (TL + TH) : 0;
    return p;
  }

  _initState() {
    const q = this.params;
    const p = (this.plan = this._computePlan());
    const s = this.state;
    s[X1] = p.r1[0];
    s[Y1] = p.r1[1];
    s[X2] = p.r2[0];
    s[Y2] = p.r2[1];
    s[VX1] = p.v1[0];
    s[VY1] = p.v1[1];
    s[VX2] = p.v2[0];
    s[VY2] = p.v2[1];
    s[PHASE] = 0;
    s[TAU1] = 0;
    s[TAU2] = 0;
    s[CLK1] = 0;
    s[CLK2] = 0;
    s[RUN_T0] = this.time;
    s[FLASH] = 0;
    s[FX] = 0;
    s[FY] = 0;
    s[GX1] = p.r1[0];
    s[GY1] = p.r1[1];
    s[GX2] = p.r2[0];
    s[GY2] = p.r2[1];
    s[RUNS] = 0;
    s[OUT1] = 0;
    s[OUT2] = 0;
    this._applyVis();
  }

  _afterReset() {
    for (const t of this.trail) t.reset();
  }

  /** 自由飞行 dt 秒：匀速直线运动（解析精确），同时累计固有时与光子钟相位 */
  _advance(dt) {
    if (!(dt > 0)) return;
    const s = this.state;
    const p = this.plan;
    const g1 = P.gamma(s[VX1], s[VY1]);
    const g2 = P.gamma(s[VX2], s[VY2]);
    s[X1] += s[VX1] * dt;
    s[Y1] += s[VY1] * dt;
    s[X2] += s[VX2] * dt;
    s[Y2] += s[VY2] * dt;
    s[TAU1] += dt / g1;
    s[TAU2] += dt / g2;
    s[CLK1] += (CLOCK_HZ * dt) / g1;
    s[CLK2] += (CLOCK_HZ * dt) / g2;
    if (s[PHASE] > 0.5) {
      // 牛顿幽灵粒子按牛顿末速度飞行
      s[GX1] += p.vN1[0] * dt;
      s[GY1] += p.vN1[1] * dt;
      s[GX2] += p.vN2[0] * dt;
      s[GY2] += p.vN2[1] * dt;
    } else {
      s[GX1] = s[X1];
      s[GY1] = s[Y1];
      s[GX2] = s[X2];
      s[GY2] = s[Y2];
    }
  }

  _step(h) {
    const s = this.state;
    const p = this.plan;
    const t1 = this.time;
    const tau0 = t1 - h - s[RUN_T0];
    if (s[PHASE] < 0.5 && p.collide && tau0 + h >= p.tc) {
      // 事件驱动：先精确飞行到碰撞时刻，再换速度，再飞行剩余时间
      this._advance(Math.max(0, p.tc - tau0));
      s[VX1] = p.vR1[0];
      s[VY1] = p.vR1[1];
      s[VX2] = p.vR2[0];
      s[VY2] = p.vR2[1];
      if (p.inelastic) {
        // 复合粒子在两球接触点（中点）形成
        const mx = 0.5 * (s[X1] + s[X2]);
        const my = 0.5 * (s[Y1] + s[Y2]);
        s[X1] = mx;
        s[Y1] = my;
        s[X2] = mx;
        s[Y2] = my;
      }
      s[FX] = 0.5 * (s[X1] + s[X2]);
      s[FY] = 0.5 * (s[Y1] + s[Y2]);
      s[GX1] = s[X1];
      s[GY1] = s[Y1];
      s[GX2] = s[X2];
      s[GY2] = s[Y2];
      s[PHASE] = 1;
      s[FLASH] = 0;
      // 碰撞声：弹性碰撞是清脆的"铛"，完全非弹性（质量增加、放热）更闷更响
      this.ctx.audio?.impact?.({ gain: p.inelastic ? 0.8 : 0.55, freq: p.inelastic ? 1300 : 2300, dur: p.inelastic ? 0.25 : 0.12, key: 'relativity', gap: 80 });
      this._advance(Math.max(0, t1 - s[RUN_T0] - p.tc));
    } else {
      this._advance(h);
      if (s[PHASE] < 0.5 && !p.collide && tau0 + h >= p.tcLab) s[PHASE] = 2; // 擦肩而过
    }
    if (s[PHASE] === 1 && s[FLASH] < 2) s[FLASH] = Math.min(2, s[FLASH] + h / FLASH_T);
    // 飞出判定（到达端盖 / 撞到玻璃壁 / 碰撞后长时间静止）
    const dtCol = t1 - s[RUN_T0] - p.tc;
    for (let i = 0; i < 2; i++) {
      const o = i === 0 ? OUT1 : OUT2;
      if (s[o] > 0.5) continue;
      const x = i === 0 ? s[X1] : s[X2];
      const y = i === 0 ? s[Y1] : s[Y2];
      const v = Math.hypot(i === 0 ? s[VX1] : s[VX2], i === 0 ? s[VY1] : s[VY2]);
      const left = Math.abs(x) > X_OUT || Math.abs(y) > Y_OUT;
      const dwell = s[PHASE] === 1 && dtCol > 2.5 && v < 0.02;
      if (left || dwell) s[o] = 1;
    }
    if (this.params.autoRepeat && s[OUT1] > 0.5 && s[OUT2] > 0.5) this._relaunch();
  }

  /** 重新发射（不改变实验时钟，仅重置状态与轨迹） */
  _relaunch() {
    const n = this.state[RUNS] + 1;
    this._initState();
    this.state[RUNS] = n;
    this.prev.set(this.state); // 避免插值把粒子画在"飞出位置"与"喷口"之间
    for (const t of this.trail) t.reset();
  }

  relaunch() {
    this._relaunch();
    this.ctx.ui.toast('已重新发射', 'info', 1800);
  }

  /** 快进到碰撞前：不必等待低速粒子飞完全程 */
  jumpToCollision() {
    const p = this.plan;
    if (!p.collide) {
      this.ctx.ui.toast('当前参数下两粒子不会碰撞（b ≥ R，或束流方向偏离）', 'warn');
      return;
    }
    const lead = Math.min(0.08, p.tc * 0.5);
    const fly = p.tc - lead; // 需要先自由飞行的时长
    this._relaunch();
    this._advance(fly);
    this.state[RUN_T0] -= fly; // 等价于"本轮已经飞行了 fly 秒"
    this.prev.set(this.state);
    this.ctx.ui.toast(`已快进到碰撞前 ${lead.toFixed(3)} s（碰撞时刻 t_c = ${p.tc.toFixed(3)} s）`, 'info', 2600);
  }

  clearTrails() {
    for (const t of this.trail) t.reset();
  }

  /** 相对论动能 (γ−1)mc²；非弹性碰撞后粒子 2 并入复合粒子 */
  kinetic(i) {
    const s = this.state;
    const p = this.plan;
    const merged = p.inelastic && s[PHASE] === 1;
    const m = i === 0 ? (merged ? p.M : p.m1) : merged ? 0 : p.m2;
    const vx = i === 0 ? s[VX1] : s[VX2];
    const vy = i === 0 ? s[VY1] : s[VY2];
    return (P.gamma(vx, vy) - 1) * m;
  }

  /** 牛顿预测偏差（相对值） */
  deviation() {
    return this.plan ? this.plan.dev : 0;
  }

  // ------------------------------------------------------------------ 拖拽
  _dragB(pt) {
    const R = this.params.R / 100;
    const y = pt.y - LAB.benchY - AXIS_Y; // 相对腔轴的横向位置
    const b = Math.min(R, Math.max(0, 2 * Math.abs(y)));
    this.setParam('bRatio', R > 0 ? b / R : 0);
  }

  _dragV(i, pt) {
    const r = i === 0 ? this.plan.r1 : this.plan.r2;
    const dx = pt.x - r[0];
    const dy = pt.y - LAB.benchY - AXIS_Y - r[1];
    const len = Math.hypot(dx, dy);
    const beta = Math.min(0.995, Math.max(0.01, (len - ARROW_L0) / ARROW_L1));
    const ang = (i === 0 ? Math.atan2(dy, dx) : Math.atan2(dy, -dx)) / DEG;
    this.setParam(i === 0 ? 'beta1' : 'beta2', beta);
    this.setParam(i === 0 ? 'ang1' : 'ang2', ang);
  }

  // ------------------------------------------------------------------ 显示
  onShowChange() {
    this._applyVis();
  }

  _applyVis() {
    if (!this.P || !this.plan) return;
    const s = this.state;
    const q = this.params;
    const p = this.plan;
    const post = s[PHASE] === 1;
    const lab = this.show.labels;
    this.labP[0].setVisible(lab && s[OUT1] < 0.5);
    this.labP[1].setVisible(lab && s[OUT2] < 0.5 && !(p.inelastic && post));
    this.labHit.setVisible(lab && ((post && s[FLASH] < 1.4) || s[PHASE] === 2));
    this.labGhost.setVisible(lab && q.newton && post && s[OUT1] < 0.5);
    this.labTube.setVisible(lab);
    for (let i = 0; i < 2; i++) {
      this.ghost[i].visible = q.newton && post && (i === 0 ? s[OUT1] : s[OUT2]) < 0.5 && !(p.inelastic && i === 1);
      this.trail[i].setVisible(this.show.trails);
      this.vel[i].setVisible(this.show.vectors);
    }
  }

  // ------------------------------------------------------------------ 画面同步
  _pose(i, x, y, vx, vy, r, clock, visible, massScale, realDt) {
    const o = this.P[i];
    o.g.visible = visible;
    if (!visible) return;
    const b = Math.hypot(vx, vy);
    o.g.position.set(x, y + AXIS_Y, AXIS_Z);
    if (b > 1e-6) {
      _d.set(vx / b, vy / b, 0);
      o.g.quaternion.setFromUnitVectors(X_AXIS, _d);
    } else o.g.quaternion.identity();
    // 洛伦兹收缩：沿运动方向按 1/γ 压扁
    const k = 1 / P.gammaOf(b);
    o.shell.scale.set(Math.max(1e-4, r * k), r, r);
    o.shell.material.uniforms.time.value += realDt;
    // 光子钟：发光环按固有时闪烁（频率 = 实验室频率 / γ）
    o.clock.scale.setScalar(r * 1.28);
    const w = 0.5 + 0.5 * Math.cos(2 * Math.PI * clock);
    o.clockMat.color.copy(o.color).multiplyScalar(0.1 + 2.9 * w * w * w);
    const ph = 2 * Math.PI * clock;
    o.bead.position.set(0, Math.cos(ph), Math.sin(ph));
    o.core.scale.setScalar(Math.min(2, Math.cbrt(Math.max(1, massScale))));
  }

  sync(alpha, realDt = 1 / 60) {
    const s = this.state;
    const p = this.plan;
    if (!p) return;
    const x1 = this.s(X1, alpha);
    const y1 = this.s(Y1, alpha);
    const x2 = this.s(X2, alpha);
    const y2 = this.s(Y2, alpha);
    const post = s[PHASE] === 1;
    const merged = p.inelastic && post;
    const r = p.R / 2;
    this._applyVis();
    this._pose(0, x1, y1, s[VX1], s[VY1], r, s[CLK1], s[OUT1] < 0.5, merged ? p.M / p.m1 : 1, realDt);
    this._pose(1, x2, y2, s[VX2], s[VY2], r, s[CLK2], s[OUT2] < 0.5 && !merged, 1, realDt);

    // 速度矢量与拖拽手柄：粒子在腔内时跟随粒子，飞出后回到初始位置（可继续设置初始条件）
    for (let i = 0; i < 2; i++) {
      const out = (i === 0 ? s[OUT1] : s[OUT2]) > 0.5;
      const ax = out ? (i === 0 ? p.r1[0] : p.r2[0]) : i === 0 ? x1 : x2;
      const ay = out ? (i === 0 ? p.r1[1] : p.r2[1]) : i === 0 ? y1 : y2;
      const vx = out ? (i === 0 ? p.v1[0] : p.v2[0]) : i === 0 ? s[VX1] : s[VX2];
      const vy = out ? (i === 0 ? p.v1[1] : p.v2[1]) : i === 0 ? s[VY1] : s[VY2];
      const b = Math.hypot(vx, vy);
      const len = ARROW_L0 + ARROW_L1 * b;
      _v.set(vx, vy, 0);
      if (b > 1e-9) _v.multiplyScalar(len / b);
      else _v.set(len, 0, 0);
      this.vel[i].set(_w.set(ax, ay + AXIS_Y, AXIS_Z), _v);
      this.bodyHit[i].position.set(ax, ay + AXIS_Y, AXIS_Z);
      this.tipHit[i].position.set(ax + _v.x, ay + AXIS_Y + _v.y, AXIS_Z);
      this.marker[i].position.set(i === 0 ? p.r1[0] : p.r2[0], (i === 0 ? p.r1[1] : p.r2[1]) + AXIS_Y, AXIS_Z);
      // 轨迹
      const px = i === 0 ? x1 : x2;
      const py = i === 0 ? y1 : y2;
      if ((i === 0 ? s[OUT1] : s[OUT2]) < 0.5) this.trail[i]._push(px, py + AXIS_Y, AXIS_Z);
      this.trail[i].update();
      // 牛顿幽灵粒子
      const gx = i === 0 ? s[GX1] : s[GX2];
      const gy = i === 0 ? s[GY1] : s[GY2];
      this.ghost[i].position.set(gx, gy + AXIS_Y, AXIS_Z);
    }

    // 碰撞闪光：冲击环膨胀淡出
    const fl = this.s(FLASH, alpha);
    if (post && fl > 0 && fl < 1) {
      const k = fl;
      const fxp = s[FX];
      const fyp = s[FY] + AXIS_Y;
      this.flashRing.visible = true;
      this.flashBall.visible = true;
      this.flashRing.position.set(fxp, fyp, AXIS_Z + 0.002);
      this.flashRing.scale.setScalar(0.03 + 0.25 * (1 - (1 - k) * (1 - k)));
      this.flashRing.material.opacity = (1 - k) ** 1.5;
      this.flashBall.position.set(fxp, fyp, AXIS_Z);
      this.flashBall.scale.setScalar(0.018 + 0.085 * k);
      this.flashBall.material.opacity = (1 - k) ** 2;
    } else {
      this.flashRing.visible = false;
      this.flashBall.visible = false;
    }
  }

  // ------------------------------------------------------------------ 图像
  _drawGammaBeta(g, w, h) {
    const s = this.state;
    const b1 = Math.hypot(s[VX1], s[VY1]);
    const b2 = Math.hypot(s[VX2], s[VY2]);
    const g1 = P.gammaOf(b1);
    const g2 = P.gammaOf(b2);
    const top = Math.max(2.2, 1.18 * Math.max(g1, g2));
    drawCurve(this.plotGamma, g, w, h, {
      xr: [0, 1],
      yr: [0, top],
      color: PALETTE.white,
      fn: (x) => P.gammaOf(Math.min(0.9995, x)),
      refs: [{ y: 1, color: 'rgba(190,220,245,0.42)', label: '牛顿力学 γ = 1' }],
      marks: [
        { x: b1, y: g1, color: PALETTE.cyan, label: `① γ = ${g1.toFixed(2)}` },
        { x: b2, y: g2, color: PALETTE.magenta, label: `② γ = ${g2.toFixed(2)}` },
      ],
    });
  }

  _drawSqrtS(g, w, h) {
    const q = this.params;
    // 固定粒子 2 的速度与两粒子质量，扫描 β₁
    const fn = (x) => {
      const v1 = [x, 0];
      const v2 = [-q.beta2, 0];
      return P.cmFrame(q.m1, v1, q.m2, v2).sqrtS;
    };
    let top = 0;
    for (let i = 0; i <= 40; i++) top = Math.max(top, fn(0.01 + (0.985 * i) / 40));
    const cur = P.cmFrame(q.m1, [q.beta1, 0], q.m2, [-q.beta2, 0]).sqrtS;
    drawCurve(this.plotSqrtS, g, w, h, {
      xr: [0, 1],
      yr: [0, top * 1.08],
      color: PALETTE.amber,
      fn,
      refs: [{ y: q.m1 + q.m2, color: 'rgba(125,255,176,0.4)', label: `静止阈值 m₁+m₂ = ${fmtNum(q.m1 + q.m2, 3)}` }],
      marks: [{ x: q.beta1, y: cur, color: PALETTE.green, label: `√s = ${fmtNum(cur, 4)} MeV` }],
    });
  }

  // ------------------------------------------------------------------ 读数
  readouts() {
    const s = this.state;
    const p = this.plan;
    const q = this.params;
    const merged = p.inelastic && s[PHASE] === 1;
    const b1 = Math.hypot(s[VX1], s[VY1]);
    const b2 = Math.hypot(s[VX2], s[VY2]);
    const g1 = P.gammaOf(b1);
    const g2 = P.gammaOf(b2);
    const m1 = merged ? p.M : p.m1;
    const m2 = merged ? 0 : p.m2;
    const E1 = g1 * m1;
    const E2 = g2 * m2;
    const p1 = E1 * b1;
    const p2 = E2 * b2;
    const ptot = Math.hypot(E1 * s[VX1] + E2 * s[VX2], E1 * s[VY1] + E2 * s[VY2]);
    const dev = p.dev;
    const vN1 = Math.hypot(p.vN1[0], p.vN1[1]);
    return [
      { label: 'γ₁', value: g1.toFixed(3), tone: 'a' },
      { label: 'γ₂', value: merged ? '—' : g2.toFixed(3), tone: 'b' },
      { label: '相对论动量 p₁', value: fmtNum(p1, 4), unit: 'MeV/c', tone: 'a' },
      { label: '相对论动量 p₂', value: merged ? '—' : fmtNum(p2, 4), unit: 'MeV/c', tone: 'b' },
      { label: '能量 E₁', value: fmtNum(E1, 4), unit: 'MeV', tone: 'a' },
      { label: '能量 E₂', value: merged ? '—' : fmtNum(E2, 4), unit: 'MeV', tone: 'b' },
      { label: '总能量 E', value: fmtNum(E1 + E2, 4), unit: 'MeV' },
      { label: '总动量 |p|', value: fmtNum(ptot, 4), unit: 'MeV/c' },
      { label: '不变质量 √s', value: fmtNum(p.sqrtS, 4), unit: 'MeV/c²', tone: 'good' },
      { label: '质心系速度 β_cm', value: Math.hypot(p.bx, p.by).toFixed(4), unit: 'c' },
      { label: '质心系散射角 χ', value: p.collide ? (p.chi / DEG).toFixed(1) : '—', unit: '°' },
      { label: '碰撞类型', value: !p.collide ? '未碰撞' : p.inelastic ? '完全非弹性' : '弹性', tone: !p.collide ? 'warn' : '' },
      { label: '牛顿预测偏差', value: `${(dev * 100).toFixed(dev < 0.01 ? 3 : 1)}%`, tone: dev > 0.5 ? 'bad' : dev > 0.01 ? 'warn' : 'good' },
      { label: '牛顿预测 v₁', value: fmtNum(vN1, 3), unit: 'c', tone: vN1 > 1 ? 'bad' : '' },
      { label: '新增静止质量 Δm', value: p.inelastic && p.collide ? fmtNum(p.dM, 4) : '—', unit: 'MeV/c²', tone: 'warn' },
      { label: '固有时 τ₁', value: s[TAU1].toFixed(3), unit: 's', tone: 'a' },
    ];
  }

  series() {
    const s = this.state;
    const p = this.plan;
    const merged = p.inelastic && s[PHASE] === 1;
    const b1 = Math.hypot(s[VX1], s[VY1]);
    const b2 = Math.hypot(s[VX2], s[VY2]);
    const g1 = P.gammaOf(b1);
    const g2 = P.gammaOf(b2);
    const m1 = merged ? p.M : p.m1;
    const m2 = merged ? 0 : p.m2;
    return {
      x1: s[X1],
      y1: s[Y1],
      x2: s[X2],
      y2: s[Y2],
      beta1: b1,
      beta2: b2,
      gamma1: g1,
      gamma2: g2,
      E1: g1 * m1,
      E2: g2 * m2,
      p1: g1 * m1 * b1,
      p2: g2 * m2 * b2,
      Etot: g1 * m1 + g2 * m2,
      ptot: Math.hypot(g1 * m1 * s[VX1] + g2 * m2 * s[VX2], g1 * m1 * s[VY1] + g2 * m2 * s[VY2]),
      sqrtS: p.sqrtS,
      T1: this.kinetic(0),
      T2: this.kinetic(1),
      tau1: s[TAU1],
      tau2: s[TAU2],
      phase: s[PHASE],
      runs: s[RUNS],
      dev: p.dev,
    };
  }
}

export function create(ctx) {
  return new RelativityExperiment(ctx);
}
