// ============================================================================
// 实验 · 牛顿摆
// 传统教具难以呈现：碰撞瞬间的动量传递（"进几球出几球"）、碰撞前后总动量的定量比较、
// 恢复系数与能量损失的来源，以及末球加重后回弹沿整串球传回的过程
//   · 物理内核：src/experiments/cradle/physics.js（等长摆 RK4 + 逐对碰撞 + 链式传递）
//   · 画面：镀铬支架 + 双线悬挂的钢球 + 底座，可直接拖拽小球改变拉开角度
// ============================================================================
import * as THREE from 'three';
import { Experiment, DEG, sci } from '../../core/experiment.js';
import { LinePlot, CustomPlot, PALETTE, niceTicks } from '../../core/plotting.js';
import { LAB } from '../../core/environment.js';
import * as P from './physics.js';

export const meta = {
  id: 'cradle',
  name: '牛顿摆',
  en: "NEWTON'S CRADLE",
  tagline: '动量守恒与弹性碰撞：进几球，出几球',
};

// —— 器材尺寸（米，root 局部坐标：y = 0 为实验台面）——
const Y_BALL = 0.13; // 静止时球心离台面高度
const DZ = 0.085; // 前后两根顶梁的半间距（双线悬挂）
const R_BALL = 0.018; // 钢球半径
const BASE_T = 0.02;

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _d = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _w = new THREE.Vector3();
const _v = new THREE.Vector3();

/** 把单位高度（沿 Y）的圆柱摆到 a→b 两点之间 */
function setSeg(mesh, ax, ay, az, bx, by, bz) {
  _a.set(ax, ay, az);
  _b.set(bx, by, bz);
  mesh.position.copy(_a).add(_b).multiplyScalar(0.5);
  _d.copy(_b).sub(_a);
  const len = _d.length();
  mesh.scale.set(1, len, 1);
  mesh.quaternion.setFromUnitVectors(_up, _d.normalize());
}

export class CradleExperiment extends Experiment {
  constructor(ctx) {
    super(ctx);
    Object.assign(this, meta);
    this.camera = { position: [0.3, 1.36, 1.2], target: [0, 1.13, 0] };
    this.activePreset = 'one';
    this._dragPlane = new THREE.Plane();
    this._labels = [];
    this._pts = [];
    this._grab = null;
    this._balls = [];
    this._strings = [];
    this._frame = null;
    this.tips = [
      '拉开 1 个球释放：另一端恰好弹出 1 个球；拉开 2 个球，两端各出 2 个球——这就是动量守恒。',
      '直接拖拽小球：抓住哪个球，它和它那一侧的球会一起被拉开，松手即释放。',
      '把恢复系数调低：碰撞会损失能量，中间几个球开始跟着晃动，摆动很快衰减。',
      '把末球质量比调到 3：入射球会被弹回，重球只获得一半速度——回弹会沿整串球传回。',
      '打开"牛顿对照"关掉后，可以在"总动量"图上看到碰撞前后总动量几乎不变。',
      '把重力调到月球（1.62 m/s²）：摆动周期变长，碰撞规律完全不变。',
    ];
  }

  // ------------------------------------------------------------------ 参数
  defineParams() {
    const rebuild = (v, e) => e._rebuild();
    return [
      { key: 'balls', label: '球数 N', type: 'select', value: 5, options: [3, 4, 5, 6, 7].map((n) => ({ value: n, label: `${n} 个球` })), group: '摆 · CRADLE', hint: '改变球数会重建支架', reset: true, onChange: rebuild },
      { key: 'L', label: '悬线长 L', unit: 'm', min: 0.12, max: 0.3, step: 0.01, value: 0.2, group: '摆 · CRADLE', hint: '决定摆动周期 T = 2π√(L/g)', reset: true, onChange: rebuild },
      { key: 'm', label: '球质量 m', unit: 'g', min: 50, max: 500, step: 10, value: 190, group: '摆 · CRADLE', hint: '钢球（约 190 g）' },
      { key: 'mRatio', label: '末球质量比', unit: '×', min: 1, max: 4, step: 0.1, value: 1, group: '摆 · CRADLE', hint: '把最右边的球换成重球' },
      { key: 'pull', label: '拉开球数', unit: '个', min: 1, max: 3, step: 1, value: 1, group: '初始条件 · RELEASE', hint: '一起拉开左侧几个球', reset: true },
      { key: 'angle', label: '拉开角度', unit: '°', min: 5, max: 60, step: 1, value: 30, group: '初始条件 · RELEASE', hint: '也可直接拖拽小球', reset: true },
      { key: 'e', label: '恢复系数 e', unit: '', min: 0.5, max: 1, step: 0.01, value: 0.98, group: '碰撞 · COLLISION', hint: 'e = 1 为完全弹性碰撞' },
      { key: 'damp', label: '空气阻尼', unit: '1/s', min: 0, max: 0.5, step: 0.01, value: 0.02, group: '碰撞 · COLLISION', hint: '空气阻力造成的摆幅衰减' },
      { key: 'g', label: '重力加速度 g', unit: 'm/s²', min: 0, max: 25, step: 0.1, value: 9.8, group: '环境 · WORLD', hint: '地球 9.8 / 月球 1.62 / 木星 24.8' },
      { key: 'rate', label: '时间流速', unit: '×', min: 0.2, max: 2, step: 0.1, value: 1, group: '环境 · WORLD', hint: '放慢后可以看清碰撞瞬间' },
    ];
  }

  _set(o) {
    for (const [k, v] of Object.entries(o)) this.params[k] = v;
  }

  definePresets() {
    return [
      { id: 'one', name: '一球释放（经典）', desc: '拉开左侧 1 个球释放：右侧恰好弹出 1 个球，中间三个球几乎不动——动量与机械能一起守恒。', apply: (e) => e._set({ balls: 5, L: 0.2, m: 190, mRatio: 1, pull: 1, angle: 30, e: 0.98, damp: 0.02, g: 9.8, rate: 1 }) },
      { id: 'two', name: '两球释放', desc: '一起拉开左侧 2 个球：右侧同时弹出 2 个球。', apply: (e) => e._set({ balls: 5, L: 0.2, m: 190, mRatio: 1, pull: 2, angle: 30, e: 0.98, damp: 0.02, g: 9.8, rate: 1 }) },
      { id: 'three', name: '三球释放', desc: '一起拉开左侧 3 个球：右侧同时弹出 3 个球。', apply: (e) => e._set({ balls: 5, L: 0.2, m: 190, mRatio: 1, pull: 3, angle: 30, e: 0.98, damp: 0.02, g: 9.8, rate: 1 }) },
      { id: 'inelastic', name: '非弹性碰撞', desc: '恢复系数降到 0.6：每次碰撞都损失能量，中间球开始跟着晃动，摆动很快衰减。', apply: (e) => e._set({ balls: 5, L: 0.2, m: 190, mRatio: 1, pull: 1, angle: 30, e: 0.6, damp: 0.02, g: 9.8, rate: 1 }) },
      { id: 'damped', name: '强阻尼', desc: '空气阻尼 0.3 /s：即使碰撞完全弹性，摆幅也会因空气阻力而衰减。', apply: (e) => e._set({ balls: 5, L: 0.2, m: 190, mRatio: 1, pull: 1, angle: 30, e: 1, damp: 0.3, g: 9.8, rate: 1 }) },
      { id: 'heavy', name: '末球加重', desc: '最右边的球换成 3 倍质量：入射球被弹回，重球只获得一半速度，回弹沿整串球传回。', apply: (e) => e._set({ balls: 5, L: 0.2, m: 190, mRatio: 3, pull: 1, angle: 30, e: 0.98, damp: 0.02, g: 9.8, rate: 1 }) },
      { id: 'moon', name: '月面牛顿摆', desc: '重力 1.62 m/s²：摆动周期变长（约为地球的 2.5 倍），碰撞规律完全不变。', apply: (e) => e._set({ balls: 5, L: 0.2, m: 190, mRatio: 1, pull: 1, angle: 30, e: 0.98, damp: 0, g: 1.62, rate: 1 }) },
      { id: 'large', name: '大角度 60°', desc: '拉开 60°：碰撞速度更大，能量损失（∝ u²）也更明显。', apply: (e) => e._set({ balls: 5, L: 0.2, m: 190, mRatio: 1, pull: 1, angle: 60, e: 0.9, damp: 0.02, g: 9.8, rate: 1 }) },
    ];
  }

  defineActions() {
    return [
      { id: 'release', label: '重新释放', primary: true, hint: '回到初始状态：把左侧几个球拉开后松手', run: (e) => e.ctx.app.reset() },
      { id: 'record', label: '记录当前碰撞', hint: '把最近一次碰撞前后的动量、能量与进出球数记入测量表', run: (e) => e.record() },
      { id: 'clear', label: '清空测量数据', run: (e) => e.clearData() },
    ];
  }

  // ------------------------------------------------------------------ 教学数据
  defineTasks() {
    return [
      {
        id: 'momentum',
        title: '验证动量守恒',
        prompt: '释放后等一次碰撞完成，读出碰撞前后的总水平动量：两者应相等（相对偏差小于 1%）。',
        hint: '用"一球释放"预设；"总动量"图上碰撞前后是同一条水平线。',
        explain: '碰撞过程中相邻球之间的作用力与反作用力大小相等、方向相反，内力之和为零，因此整串球的总动量不变。',
        check: (e) => {
          const s = e.state;
          if (!s[P.S.NCOL]) return { done: false, progress: 0.2, note: '等待第一次碰撞…' };
          const pb = s[P.S.P_BEFORE];
          const pa = s[P.S.P_AFTER];
          const dev = Math.abs((pa - pb) / Math.max(1e-9, Math.abs(pb)));
          return {
            done: dev < 0.01,
            progress: Math.min(1, 0.6 + 0.4 * (1 - dev / 0.01)),
            note: `碰撞前 p = ${pb.toFixed(4)}，碰撞后 p = ${pa.toFixed(4)} kg·m/s，相对偏差 ${(dev * 100).toFixed(3)}%`,
          };
        },
      },
      {
        id: 'energy',
        title: '验证弹性碰撞机械能守恒',
        prompt: '把恢复系数调到 1、空气阻尼调到 0，再释放：碰撞前后的总机械能应相等（相对偏差小于 1%）。',
        hint: '完全弹性碰撞（e = 1）时动能与势能之和不变；e < 1 时每次碰撞都会损失 ½μ(1 − e²)u² 的能量。',
        explain: '弹性碰撞中动能只在小球之间转移，不转化为内能；机械能守恒与动量守恒一起决定了"速度交换"的结果。',
        check: (e) => {
          const s = e.state;
          const q = e.params;
          if (!s[P.S.NCOL]) return { done: false, progress: 0.2, note: '等待第一次碰撞…' };
          const eb = s[P.S.E_BEFORE];
          const ea = s[P.S.E_AFTER];
          const dev = Math.abs((ea - eb) / Math.max(1e-9, eb));
          const ok = q.e >= 0.999 && q.damp <= 0.001 && dev < 0.01;
          return {
            done: ok,
            progress: q.e >= 0.999 && q.damp <= 0.001 ? Math.min(0.95, 0.5 + 0.5 * (1 - dev / 0.05)) : 0.3,
            note: `碰撞前 E = ${eb.toFixed(4)}，碰撞后 E = ${ea.toFixed(4)} J，相对偏差 ${(dev * 100).toFixed(3)}%（e = ${q.e.toFixed(2)}，阻尼 ${q.damp.toFixed(2)}）`,
          };
        },
      },
      {
        id: 'count',
        title: '进几球，出几球',
        prompt: '把"拉开球数"设为 2 并释放：观察碰撞后另一端弹出的球数，应等于 2。',
        hint: '也可以直接拖拽左边的两个球一起拉开。读数里的"进 / 出球数"由碰撞前后的速度统计得到。',
        explain: '两个球一起撞上静止的球串时，动量与动能要同时守恒：唯一满足条件的结果是另一端也弹出两个球，且速度与入射球相同。',
        check: (e) => {
          const s = e.state;
          const q = e.params;
          if (!s[P.S.NCOL]) return { done: false, progress: 0.2, note: '等待第一次碰撞…' };
          const ok = q.pull === 2 && s[P.S.IN_N] === 2 && s[P.S.OUT_N] === 2;
          return {
            done: ok,
            progress: q.pull === 2 ? (ok ? 1 : 0.6) : 0.3,
            note: `拉开 ${q.pull} 个球：最近一次碰撞 进 ${s[P.S.IN_N]} 球 → 出 ${s[P.S.OUT_N]} 球`,
          };
        },
      },
      {
        id: 'restitution',
        title: '测量恢复系数',
        prompt: '释放后读出由最近一次碰撞实测的恢复系数 e_测，与设定值比较（偏差小于 5%）。',
        hint: '恢复系数 e = 分离速度 / 接近速度；把 e 调到 0.6 观察能量损失的占比。',
        explain: 'e = (v₂′ − v₁′)/(v₁ − v₂)：完全弹性碰撞 e = 1，完全非弹性碰撞 e = 0。钢球的 e 约 0.95–0.98。',
        check: (e) => {
          const s = e.state;
          const q = e.params;
          if (!s[P.S.NCOL]) return { done: false, progress: 0.2, note: '等待第一次碰撞…' };
          const dev = Math.abs(s[P.S.LAST_E] / q.e - 1);
          return {
            done: dev < 0.05,
            progress: Math.min(0.95, 0.6 + 0.4 * (1 - dev / 0.05)),
            note: `设定 e = ${q.e.toFixed(2)}，实测 e = ${s[P.S.LAST_E].toFixed(4)}，偏差 ${(dev * 100).toFixed(2)}%`,
          };
        },
      },
      {
        id: 'decay',
        title: '阻尼与能量衰减',
        prompt: '把空气阻尼调到 0.2 以上并运行 10 秒：总机械能应下降到初始值的 70% 以下。',
        hint: '阻尼只影响摆动过程中的能量耗散；碰撞损失则由恢复系数决定。两者可以分别验证。',
        explain: '空气阻力与速度成正比：dE/dt = −c·Σm(Lω)²，摆幅按指数衰减；恢复系数 < 1 时每次碰撞还要再损失一部分能量。',
        check: (e) => {
          const s = e.state;
          const q = e.params;
          const e0 = e._e0;
          const ratio = e0 > 0 ? s[P.S.E] / e0 : 1;
          const ok = q.damp >= 0.2 && s[P.S.T] > 10 && ratio < 0.7;
          return {
            done: ok,
            progress: q.damp >= 0.2 ? Math.min(0.9, (s[P.S.T] / 10) * 0.6 + (ratio < 0.7 ? 0.3 : 0)) : 0.2,
            note: `阻尼 ${q.damp.toFixed(2)} /s，已运行 ${s[P.S.T].toFixed(1)} s：E/E₀ = ${(ratio * 100).toFixed(1)}%`,
          };
        },
      },
    ];
  }

  defineKnowledge() {
    return [
      {
        title: '动量守恒定律',
        html: `不受外力（或外力之和为零）时，系统的总动量保持不变：
        <div class="formula">p = Σ m·v = 常数　⇒　m₁v₁ + m₂v₂ = m₁v₁′ + m₂v₂′</div>
        牛顿摆里球与球之间的作用力是内力，整串球的总动量在碰撞前后相等——这就是"进几球出几球"的来源。`,
      },
      {
        title: '弹性碰撞与速度交换',
        html: `等质量的两球发生完全弹性碰撞时，速度直接交换：
        <div class="formula">v₁′ = v₂，　v₂′ = v₁　（m₁ = m₂，e = 1）</div>
        因此一串等质量钢球会把入射球的速度逐个传下去：入射球停下，最末一个球以同样的速度弹出。`,
      },
      {
        title: '恢复系数',
        html: `恢复系数定义为分离速度与接近速度之比：
        <div class="formula">e = <span class="frac"><span>v₂′ − v₁′</span><span>v₁ − v₂</span></span>，　ΔE = <span class="frac"><span>1</span><span>2</span></span>·μ·(1 − e²)·u²，μ = <span class="frac"><span>m₁m₂</span><span>m₁ + m₂</span></span></div>
        e = 1 完全弹性（机械能守恒），e = 0 完全非弹性（动能损失最大）。钢球的 e ≈ 0.95–0.98。`,
      },
      {
        title: '为什么中间球几乎不动',
        html: `碰撞在球串中以"应力波"的形式传递：每个球被压紧再弹开，把动量交给下一个球。
        逐对处理时，1 号球撞 2 号 → 2 号撞 3 号 → … → 5 号弹出，中间球只是"过路"，
        所以几乎静止。若两球一起撞上来，同样的过程重复两次，另一端就弹出两个球。`,
      },
      {
        title: '机械能与阻尼',
        html: `摆动过程中机械能在动能与势能之间转换：
        <div class="formula">E = Σ <span class="frac"><span>1</span><span>2</span></span>m(Lω)² + Σ mgL(1 − cosθ)</div>
        空气阻力使摆幅按 e<sup>−ct/2</sup> 衰减；恢复系数 < 1 时每次碰撞还要再损失一部分机械能。`,
      },
    ];
  }

  defineExtensions() {
    return [
      { q: '为什么不是"进 1 球、出 2 球"？', a: '那样总动量与总动能都无法守恒：两个球各以 v/2 弹出时动量守恒，但动能只有入射的一半。动量与动能同时守恒的唯一解就是"进几个出几个"。' },
      { q: '为什么中间球会慢慢跟着晃？', a: '钢球的恢复系数略小于 1，每次碰撞都会留下一点残余速度；再加上空气阻力，摆动几十次后所有球都会一起小幅晃动。' },
      { q: '牛顿摆的能量最后去哪了？', a: '碰撞损失变成球的内能（温度略升）与声波，空气阻力把动能变成空气的内能，所以摆动最终会停下来。' },
      { q: '末球加重后为什么会反弹？', a: '质量为 3m 的静止球被质量 m、速度 v 的球撞击：v′ = (m − 3m)/(m + 3m)·v = −v/2，入射球反弹，重球获得 v/2。回弹会沿整串球传回最左端。' },
      { q: '月球上的牛顿摆有什么不同？', a: '周期 T = 2π√(L/g) 变长（g = 1.62 时约为地球的 2.5 倍），但碰撞过程与动量守恒完全一样——动量守恒与重力无关。' },
      { q: '牛顿摆和"永动机"有关系吗？', a: '没有。它每次碰撞都会损失能量、摆动会衰减，不存在无中生有的能量。牛顿摆是动量守恒与弹性碰撞的演示，不是永动机。' },
      { q: '真实牛顿摆的碰撞有多快？', a: '钢球之间的接触时间只有几十微秒，应力波在球串中的传播速度约 5 km/s——远快于肉眼的分辨能力，所以看上去是"瞬间"完成的。' },
    ];
  }

  defineGraphs() {
    return [
      new LinePlot({
        title: '各球水平速度 v = Lω（碰撞瞬间发生交换）',
        window: 8,
        yLabel: 'm/s',
        xLabel: 't (s)',
        series: [0, 1, 2, 3, 4, 5, 6].map((i) => ({
          label: `${i + 1}`,
          color: [PALETTE.amber, PALETTE.cyan, PALETTE.violet, PALETTE.green, PALETTE.magenta, PALETTE.blue, PALETTE.red][i],
          get: (e) => (i < e.params.balls ? e.params.L * e.state[P.S.OM + i] : NaN),
        })),
      }),
      new LinePlot({
        title: '总水平动量 p（碰撞前后应相等）',
        window: 8,
        yLabel: 'kg·m/s',
        xLabel: 't (s)',
        series: [{ label: 'p', color: PALETTE.cyan, get: (e) => e.state[P.S.P] }],
      }),
      new LinePlot({
        title: '动能 / 势能 / 总机械能',
        window: 8,
        yLabel: 'J',
        xLabel: 't (s)',
        series: [
          { label: '动能', color: PALETTE.amber, get: (e) => e.state[P.S.EK] },
          { label: '势能', color: PALETTE.violet, get: (e) => e.state[P.S.EP] },
          { label: '总机械能', color: PALETTE.green, get: (e) => e.state[P.S.E] },
        ],
      }),
      new CustomPlot({
        title: '最近一次碰撞：前后的总动量与总机械能',
        height: 190,
        xLabel: '',
        yLabel: '相对值（碰撞前 = 1）',
        draw: function (g, w, h, e) {
          const s = e.state;
          const R = this._axes(g, w, h, [0, 2], [0, 1.25], { xTicks: [0.5, 1.5], yTicks: niceTicks(0, 1.25, 4) });
          const Y = (v) => R.y0 + R.ph * (1 - v / 1.25);
          const cx = [R.x0 + R.pw * 0.25, R.x0 + R.pw * 0.75];
          const has = s[P.S.NCOL] > 0;
          const pb = has ? s[P.S.P_BEFORE] : 0;
          const pa = has ? s[P.S.P_AFTER] : 0;
          const eb = has ? s[P.S.E_BEFORE] : 1;
          const ea = has ? s[P.S.E_AFTER] : 1;
          const sc = Math.max(1e-9, Math.abs(pb));
          const items = [
            { x: cx[0] - 26, v: pb / sc, c: 'rgba(111,230,255,0.55)', t: 'p 前' },
            { x: cx[0] + 26, v: pa / sc, c: PALETTE.cyan, t: 'p 后' },
            { x: cx[1] - 26, v: eb / eb, c: 'rgba(125,255,176,0.55)', t: 'E 前' },
            { x: cx[1] + 26, v: ea / eb, c: PALETTE.green, t: 'E 后' },
          ];
          g.save();
          for (const it of items) {
            const y = Y(Math.max(0, Math.min(1.25, it.v)));
            g.fillStyle = it.c;
            g.fillRect(it.x - 20, y, 40, R.y0 + R.ph - y);
            g.font = '10px Bahnschrift, Consolas, sans-serif';
            g.fillStyle = 'rgba(210,235,250,0.85)';
            g.textAlign = 'center';
            g.textBaseline = 'top';
            g.fillText(it.t, it.x, R.y0 + R.ph + 4);
            g.textBaseline = 'bottom';
            g.fillText(it.v.toFixed(3), it.x, y - 2);
          }
          g.restore();
        },
      }),
    ];
  }

  // ------------------------------------------------------------------ 场景
  build() {
    const { mat } = this.ctx;
    this.allocState(P.S.N);
    this.steel = mat.std({ color: 0x8a9098, metalness: 1, roughness: 0.22 });
    this.steel.userData.shared = false;
    this.gun = mat.darkMetal.clone();
    this.gun.color.setHex(0x4a5058);
    this.gun.roughness = 0.55;
    this.gun.userData.shared = false;
    this.stringMat = mat.std({ color: 0xc8ccd2, metalness: 0.2, roughness: 0.6 });
    this.stringMat.userData.shared = false;
    this.baseMat = mat.std({ color: 0x1c2026, metalness: 0.3, roughness: 0.5 });
    this.baseMat.userData.shared = false;
    // 底座
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.66, BASE_T, 0.3), this.baseMat);
    base.position.set(0, BASE_T / 2, 0);
    base.castShadow = true;
    base.receiveShadow = true;
    this.root.add(base);
    this._rebuild();
    // 空间标签
    const L2 = this.ctx.labels;
    const world = (x, y, z) => _w.set(x, y + LAB.benchY, z);
    this.labTop = L2.add({ text: () => `悬线长 L = ${this.params.L.toFixed(2)} m · ${this.params.balls} 个球`, position: () => world(0, this._ytop + 0.03, 0), color: 'cyan', offset: [0, -4] });
    this.labHit = L2.add({ text: () => '拖拽小球可改变拉开角度', position: () => world(0, Y_BALL - R_BALL - 0.035, 0.06), color: 'white', cls: 'plain', offset: [0, -2] });
    this.labOut = L2.add({
      text: () => `最近一次碰撞：进 ${this.state[P.S.IN_N]} 球 → 出 ${this.state[P.S.OUT_N]} 球`,
      position: () => world(0, Y_BALL + 0.055, 0),
      color: 'amber',
      offset: [0, -4],
    });
    this._labels.push(this.labTop, this.labHit, this.labOut);
  }

  /** 重建支架、钢球与悬线（球数或悬线长变化时调用） */
  _rebuild() {
    const { mat } = this.ctx;
    const q = this.params;
    const n = q.balls;
    const L = q.L;
    const yTop = Y_BALL + L;
    this._ytop = yTop;
    // 清理旧对象
    if (this._frame) {
      this.root.remove(this._frame);
      this._frame.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
      });
    }
    for (const b of this._balls) this.root.remove(b);
    for (const st of this._strings) this.root.remove(st);
    this._balls = [];
    this._strings = [];
    this.ctx.drag.clear();

    const g = new THREE.Group();
    this.root.add(g);
    this._frame = g;
    const W = n * 2 * R_BALL + 0.12;
    const tube = (len, r = 0.006) => new THREE.CylinderGeometry(r, r, len, 16);
    // 顶梁（前后各一根）+ 支腿 + 端部横梁
    for (const sz of [-1, 1]) {
      const bar = new THREE.Mesh(tube(W).rotateZ(Math.PI / 2), this.gun);
      bar.position.set(0, yTop, sz * DZ);
      bar.castShadow = true;
      g.add(bar);
      for (const sx of [-1, 1]) {
        const leg = new THREE.Mesh(tube(yTop - BASE_T), this.gun);
        leg.position.set((sx * W) / 2, BASE_T + (yTop - BASE_T) / 2, sz * DZ);
        leg.castShadow = true;
        g.add(leg);
        const joint = new THREE.Mesh(new THREE.SphereGeometry(0.0075, 16, 12), this.gun);
        joint.position.set((sx * W) / 2, yTop, sz * DZ);
        g.add(joint);
      }
    }
    for (const sx of [-1, 1]) {
      const cross = new THREE.Mesh(tube(2 * DZ).rotateX(Math.PI / 2), this.gun);
      cross.position.set((sx * W) / 2, yTop, 0);
      cross.castShadow = true;
      g.add(cross);
    }
    // 钢球与悬线
    const ballGeo = new THREE.SphereGeometry(R_BALL, 40, 28);
    const hookGeo = new THREE.CylinderGeometry(0.0022, 0.0022, 0.008, 10);
    const strGeo = new THREE.CylinderGeometry(0.0009, 0.0009, 1, 8);
    for (let i = 0; i < n; i++) {
      const b = new THREE.Mesh(ballGeo, this.steel);
      b.castShadow = true;
      b.receiveShadow = true;
      const hook = new THREE.Mesh(hookGeo, this.gun);
      hook.position.set(0, R_BALL + 0.003, 0);
      b.add(hook);
      this.root.add(b);
      this._balls.push(b);
      for (const sz of [-1, 1]) {
        const st = new THREE.Mesh(strGeo, this.stringMat);
        st.castShadow = false;
        this.root.add(st);
        this._strings.push(st);
      }
      // 拖拽：抓住第 i 个球，它与它那一侧的球一起被拉开
      this.ctx.drag.add(b, {
        plane: () => this._dragPlane.setFromNormalAndCoplanarPoint(_v.set(0, 0, 1), _w.set(0, Y_BALL + LAB.benchY, 0)),
        keepOffset: false,
        onStart: (pt) => {
          this._wasPaused = this.ctx.app.sim.paused;
          this.ctx.app.sim.paused = true;
          const left = i < n / 2;
          this._grab = { i, i0: left ? 0 : i, i1: left ? i : n - 1 };
          this._applyGrab(pt);
        },
        onDrag: (pt) => this._applyGrab(pt),
        onEnd: () => {
          this._grab = null;
          this.ctx.app.sim.paused = this._wasPaused;
          this.ctx.app.ui.syncTransport();
        },
      });
    }
    this.sync(1, 0);
  }

  _applyGrab(pt) {
    const gr = this._grab;
    if (!gr) return;
    const q = this.params;
    const px = P.pivotX(gr.i, this._p());
    const sx = Math.max(-0.87, Math.min(0.87, (pt.x - px) / q.L));
    const th = Math.asin(sx);
    P.setPull(this.state, this._p(), gr.i0, gr.i1, th);
  }

  // ------------------------------------------------------------------ 物理
  _p() {
    const q = this.params;
    return {
      n: q.balls,
      m: q.m / 1000,
      mRatio: q.mRatio,
      R: R_BALL,
      L: q.L,
      g: q.g,
      e: q.e,
      damp: q.damp,
      pull: Math.min(q.pull, q.balls - 1),
      angle: q.angle * DEG,
      sub: 8,
    };
  }

  _initState() {
    const p = this._p();
    P.initCradle(this.state, p);
    this._e0 = this.state[P.S.E];
  }

  _afterReset() {
    this._pts = [];
  }

  _step(h) {
    const s = this.state;
    const before = s[P.S.NCOL];
    P.stepCradle(s, this._p(), h * this.params.rate);
    if (s[P.S.NCOL] !== before) {
      // 钢球碰撞：音量随接近速度变化，音高略带随机，避免连续碰撞听起来像电子音
      const u = s[P.S.LAST_U];
      this.ctx.audio?.impact?.({ gain: Math.min(0.9, 0.16 + u * 0.75), freq: 2400 + Math.random() * 800, dur: 0.1, key: 'cradle', gap: 22 });
    }
  }

  record() {
    const s = this.state;
    if (!s[P.S.NCOL]) {
      this.ctx.ui?.toast?.('还没有发生碰撞，请先释放小球', 'info', 2200);
      return;
    }
    this._pts.push({ p1: s[P.S.P_BEFORE], p2: s[P.S.P_AFTER], e1: s[P.S.E_BEFORE], e2: s[P.S.E_AFTER], inN: s[P.S.IN_N], outN: s[P.S.OUT_N], em: s[P.S.LAST_E] });
    if (this._pts.length > 20) this._pts.shift();
    this.ctx.ui?.toast?.(`已记录：p ${s[P.S.P_BEFORE].toFixed(3)} → ${s[P.S.P_AFTER].toFixed(3)} kg·m/s，进 ${s[P.S.IN_N]} 出 ${s[P.S.OUT_N]}`, 'good', 2600);
  }

  clearData() {
    this._pts = [];
    this.ctx.ui?.toast?.('测量数据已清空', 'info', 1800);
  }

  // ------------------------------------------------------------------ 画面同步
  sync(alpha = 1) {
    const s = this.state;
    const q = this.params;
    const n = q.balls;
    const L = q.L;
    const yTop = this._ytop ?? Y_BALL + L;
    for (let i = 0; i < n; i++) {
      const th = this.s(P.S.TH + i, alpha);
      const px = P.pivotX(i, this._p());
      const bx = px + L * Math.sin(th);
      const by = yTop - L * Math.cos(th);
      const b = this._balls[i];
      if (!b) continue;
      b.position.set(bx, by, 0);
      b.rotation.z = -th;
      const k = L - R_BALL;
      const hx = px + k * Math.sin(th);
      const hy = yTop - k * Math.cos(th);
      const s1 = this._strings[i * 2];
      const s2 = this._strings[i * 2 + 1];
      if (s1) setSeg(s1, px, yTop, DZ, hx, hy, 0);
      if (s2) setSeg(s2, px, yTop, -DZ, hx, hy, 0);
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
    const p = this._p();
    let amax = 0;
    for (let i = 0; i < p.n; i++) amax = Math.max(amax, Math.abs(s[P.S.TH + i]));
    const list = [
      { label: '总水平动量 p', value: s[P.S.P].toFixed(4), unit: 'kg·m/s', tone: 'a' },
      { label: '总机械能 E', value: s[P.S.E].toFixed(4), unit: 'J', tone: 'b' },
      { label: '动能 / 势能', value: `${s[P.S.EK].toFixed(4)} / ${s[P.S.EP].toFixed(4)}`, unit: 'J' },
      { label: '最近碰撞：动量 前 → 后', value: s[P.S.NCOL] ? `${s[P.S.P_BEFORE].toFixed(4)} → ${s[P.S.P_AFTER].toFixed(4)}` : '—', unit: 'kg·m/s', tone: 'good' },
      { label: '最近碰撞：机械能 前 → 后', value: s[P.S.NCOL] ? `${s[P.S.E_BEFORE].toFixed(4)} → ${s[P.S.E_AFTER].toFixed(4)}` : '—', unit: 'J' },
      { label: '进 / 出球数', value: s[P.S.NCOL] ? `${s[P.S.IN_N]} → ${s[P.S.OUT_N]}` : '—', unit: '个', tone: 'good' },
      { label: '恢复系数 e（设定 / 实测）', value: `${q.e.toFixed(2)} / ${s[P.S.NCOL] ? s[P.S.LAST_E].toFixed(4) : '—'}`, unit: '' },
      { label: '碰撞次数', value: String(Math.round(s[P.S.NCOL])), unit: '次' },
      { label: '碰撞累计能量损失', value: sci(s[P.S.ELOSS], 3), unit: 'J' },
      { label: '最大摆角', value: (amax / DEG).toFixed(1), unit: '°' },
      { label: '摆动周期 T = 2π√(L/g)', value: P.pendulumPeriod(q.L, Math.max(0.01, q.g)).toFixed(3), unit: 's' },
      { label: '释放速度 √(2gL(1−cosθ))', value: P.releaseSpeed(q.L, q.g, q.angle * DEG).toFixed(3), unit: 'm/s' },
    ];
    if (this._pts.length) {
      const r = this._pts[this._pts.length - 1];
      list.push({ label: '最近记录：p 前 → 后', value: `${r.p1.toFixed(3)} → ${r.p2.toFixed(3)}`, unit: 'kg·m/s', tone: 'good' });
    }
    return list;
  }

  series() {
    const s = this.state;
    const q = this.params;
    return {
      p: s[P.S.P],
      E: s[P.S.E],
      Ek: s[P.S.EK],
      Ep: s[P.S.EP],
      collisions: s[P.S.NCOL],
      in_out: `${s[P.S.IN_N]}-${s[P.S.OUT_N]}`,
      e_measured: s[P.S.LAST_E],
      period: P.pendulumPeriod(q.L, Math.max(0.01, q.g)),
    };
  }
}

export function create(ctx) {
  return new CradleExperiment(ctx);
}
