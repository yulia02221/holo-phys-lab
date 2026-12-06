// ============================================================================
// 实验 · 麦克斯韦滚摆
// 传统教具难以呈现：平动动能与转动动能如何在下降过程中按固定比例分配、
// 触底瞬间"线反向缠绕"造成的平动速度反向、以及如何用下降时间反推 g
//   · 物理内核：src/experiments/maxwell/physics.js（解析解 + 事件驱动，无数值漂移）
//   · 画面：龙门支架 + 黄铜飞轮 + 双线悬挂 + 竖直刻度尺，可直接拖拽飞轮改变释放高度
// ============================================================================
import * as THREE from 'three';
import { Experiment, sci } from '../../core/experiment.js';
import { LinePlot, CustomPlot, PALETTE, niceTicks } from '../../core/plotting.js';
import { VectorArrow } from '../../core/interact.js';
import { LAB } from '../../core/environment.js';
import { drawnTexture } from '../../core/textures.js';
import * as P from './physics.js';

export const meta = {
  id: 'maxwell',
  name: '麦克斯韦滚摆',
  en: "MAXWELL'S WHEEL",
  tagline: '机械能守恒：平动、转动与势能的此消彼长',
};

// —— 器材尺寸（米，root 局部坐标：y = 0 为实验台面）——
const Y_BOT = 0.13; // 轮心能到达的最低高度
const H_MAX = 0.45; // 释放高度上限
const Y_BEAM = Y_BOT + H_MAX + 0.12; // 顶梁高度
const Z_AXLE = 0.075; // 轴半长（两根线分别绕在轴的两端）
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

export class MaxwellExperiment extends Experiment {
  constructor(ctx) {
    super(ctx);
    Object.assign(this, meta);
    this.camera = { position: [0.42, 1.5, 1.5], target: [0, 1.25, 0] };
    this.activePreset = 'disk';
    this._dragPlane = new THREE.Plane();
    this._labels = [];
    this._pts = [];
    this._wheel = null;
    this._strings = [];
    this.tips = [
      '把飞轮拖到高处松手：它一边下落一边加速旋转，势能同时变成平动动能和转动动能。',
      '落到最低点时线刚好放完，随后反向缠绕——轮心速度瞬间反向，而飞轮转向不变。',
      '把"触底损耗"调到 0：每次回弹都能回到原来的高度，总机械能是一条水平线。',
      '由下降高度 h 与用时 t 可得 a = 2h/t²，再乘以 (1 + I/mr²) 就是 g——这就是滚摆测重力加速度的原理。',
      '把形状从圆盘换成圆环：转动惯量变大，下降变慢、周期变长。',
      '把轴半径调小：同样的飞轮，线放得越慢，下降加速度越小。',
    ];
  }

  // ------------------------------------------------------------------ 参数
  defineParams() {
    const rebuild = (v, e) => e._rebuild();
    return [
      { key: 'm', label: '飞轮质量 m', unit: 'g', min: 100, max: 1500, step: 10, value: 600, group: '飞轮 · FLYWHEEL', hint: '黄铜飞轮约 600 g' },
      { key: 'R', label: '飞轮半径 R', unit: 'cm', min: 4, max: 10, step: 0.5, value: 7, group: '飞轮 · FLYWHEEL', hint: '改变后重建飞轮', reset: true, onChange: rebuild },
      { key: 'r', label: '轴半径 r', unit: 'mm', min: 2, max: 8, step: 0.5, value: 4, group: '飞轮 · FLYWHEEL', hint: '细线绕在轴上：r 越小放线越慢', reset: true, onChange: rebuild },
      { key: 'shape', label: '飞轮形状', type: 'select', value: 'disk', options: P.SHAPES.map((s) => ({ value: s.key, label: `${s.label}（k = ${s.k}）` })), group: '飞轮 · FLYWHEEL', hint: '转动惯量 I = k·m·R²', reset: true, onChange: rebuild },
      { key: 'h0', label: '释放高度 h₀', unit: 'm', min: 0.1, max: H_MAX, step: 0.01, value: 0.4, group: '初始条件 · RELEASE', hint: '也可直接拖拽飞轮', reset: true },
      { key: 'loss', label: '触底能量损耗', unit: '%', min: 0, max: 30, step: 0.5, value: 0, group: '损耗 · LOSSES', hint: '每次触底（线换向）损失的能量比例' },
      { key: 'damp', label: '空气阻尼', unit: '1/s', min: 0, max: 0.5, step: 0.01, value: 0, group: '损耗 · LOSSES', hint: '空气阻力与轴承摩擦造成的连续损耗' },
      { key: 'g', label: '重力加速度 g', unit: 'm/s²', min: 0.5, max: 25, step: 0.1, value: 9.8, group: '环境 · WORLD', hint: '地球 9.8 / 月球 1.62 / 木星 24.8' },
      { key: 'rate', label: '时间流速', unit: '×', min: 0.2, max: 2, step: 0.1, value: 1, group: '环境 · WORLD', hint: '放慢后可以看清触底瞬间' },
    ];
  }

  _set(o) {
    for (const [k, v] of Object.entries(o)) this.params[k] = v;
  }

  definePresets() {
    return [
      { id: 'disk', name: '圆盘飞轮（标准）', desc: '圆盘（k = 0.5）+ 4 mm 轴：下降加速度约 0.3 m/s²，周期约 3.3 s。', apply: (e) => e._set({ m: 600, R: 7, r: 4, shape: 'disk', h0: 0.4, loss: 0, damp: 0, g: 9.8, rate: 1 }) },
      { id: 'ring', name: '圆环飞轮', desc: '圆环（k = 1）：转动惯量翻倍，下降更慢、周期更长——转动动能占比更大。', apply: (e) => e._set({ m: 600, R: 7, r: 4, shape: 'ring', h0: 0.4, loss: 0, damp: 0, g: 9.8, rate: 1 }) },
      { id: 'thin', name: '细轴（放线慢）', desc: '轴半径 2 mm：I/mr² 变大 4 倍，下降加速度只有圆盘的 1/5 左右。', apply: (e) => e._set({ m: 600, R: 7, r: 2, shape: 'disk', h0: 0.4, loss: 0, damp: 0, g: 9.8, rate: 1 }) },
      { id: 'measure', name: '测重力加速度', desc: '无损耗、h₀ = 0.45 m：读出"实测 g"，与设定值比较。', apply: (e) => e._set({ m: 600, R: 7, r: 4, shape: 'disk', h0: 0.45, loss: 0, damp: 0, g: 9.8, rate: 1 }) },
      { id: 'lossy', name: '有损耗（回弹递减）', desc: '每次触底损失 8% 能量：回弹高度一次比一次低，最终停在最低点。', apply: (e) => e._set({ m: 600, R: 7, r: 4, shape: 'disk', h0: 0.4, loss: 8, damp: 0.02, g: 9.8, rate: 1 }) },
      { id: 'moon', name: '月面滚摆', desc: 'g = 1.62 m/s²：下降加速度按同样比例变小，周期约为地球的 2.5 倍。', apply: (e) => e._set({ m: 600, R: 7, r: 4, shape: 'disk', h0: 0.4, loss: 0, damp: 0, g: 1.62, rate: 1 }) },
    ];
  }

  defineActions() {
    return [
      { id: 'release', label: '重新释放', primary: true, hint: '把飞轮放回释放高度后松手', run: (e) => e.ctx.app.reset() },
      { id: 'record', label: '记录本次测量', hint: '把最近一次下降的 h₀、t、a 与实测 g 记入测量表', run: (e) => e.record() },
      { id: 'clear', label: '清空测量数据', run: (e) => e.clearData() },
    ];
  }

  // ------------------------------------------------------------------ 教学数据
  defineTasks() {
    return [
      {
        id: 'energy',
        title: '验证机械能守恒',
        prompt: '把"触底损耗"和"空气阻尼"都调到 0，释放后运行 10 秒：总机械能应保持不变（相对波动小于 0.5%）。',
        hint: '总机械能 = 平动动能 + 转动动能 + 重力势能；下落时势能减少的部分按固定比例分给两种动能。',
        explain: '细线的拉力对飞轮做功的功率等于平动与转动两部分之和，没有其他能量去向，因此机械能守恒。',
        check: (e) => {
          const s = e.state;
          const q = e.params;
          const clean = q.loss <= 0.001 && q.damp <= 0.001;
          const dev = s[P.S.E0] > 0 ? Math.abs(s[P.S.E] / s[P.S.E0] - 1) : 0;
          return {
            done: clean && s[P.S.NB] >= 2 && dev < 0.005,
            progress: clean ? Math.min(0.95, 0.3 + 0.3 * Math.min(1, s[P.S.NB] / 2) + 0.3 * (1 - Math.min(1, dev / 0.02))) : 0.2,
            note: `损耗 ${q.loss}% / 阻尼 ${q.damp}：触底 ${Math.round(s[P.S.NB])} 次，E/E₀ 偏差 ${(dev * 100).toFixed(3)}%`,
          };
        },
      },
      {
        id: 'g',
        title: '用滚摆测重力加速度',
        prompt: '释放高度不低于 0.3 m，等飞轮触底一次：读出"实测 g"，与设定值比较（偏差小于 2%）。',
        hint: 'h = ½·a·t² ⇒ a = 2h/t²；再由 a = g/(1 + I/mr²) 反推 g。',
        explain: '滚摆把"测 g"变成了"测时间"：只要知道飞轮的转动惯量与轴半径，下降时间就唯一对应 g。',
        check: (e) => {
          const s = e.state;
          const q = e.params;
          if (s[P.S.NB] < 1) return { done: false, progress: 0.25, note: '等待第一次触底…' };
          const dev = Math.abs(s[P.S.G] / q.g - 1);
          return {
            done: q.h0 >= 0.3 && dev < 0.02,
            progress: q.h0 >= 0.3 ? Math.min(0.95, 0.6 + 0.35 * (1 - Math.min(1, dev / 0.05))) : 0.35,
            note: `h₀ = ${q.h0.toFixed(2)} m，t = ${s[P.S.T_DESC].toFixed(3)} s：实测 g = ${s[P.S.G].toFixed(3)} m/s²（设定 ${q.g.toFixed(2)}，偏差 ${(dev * 100).toFixed(2)}%）`,
          };
        },
      },
      {
        id: 'bounce',
        title: '回弹高度逐次降低',
        prompt: '把"触底损耗"调到 5% 以上：连续触底 3 次后，最近一次回弹的最高点应明显低于释放高度。',
        hint: '每次触底都会损失一部分机械能，所以回弹高度一次比一次低；阻尼则让能量在下降途中就慢慢减少。',
        explain: '真实的滚摆每次触底都有能量损失（线的弹性、轴承摩擦、空气阻力），所以它最终会停在最低点。',
        check: (e) => {
          const s = e.state;
          const q = e.params;
          const ratio = q.h0 > 0 ? s[P.S.HMAX] / q.h0 : 1;
          return {
            done: q.loss >= 5 && s[P.S.NB] >= 3 && ratio < 0.8,
            progress: q.loss >= 5 ? Math.min(0.9, 0.3 + 0.3 * Math.min(1, s[P.S.NB] / 3) + (ratio < 0.8 ? 0.3 : 0)) : 0.2,
            note: `损耗 ${q.loss}%，触底 ${Math.round(s[P.S.NB])} 次：最近回弹最高点 h = ${s[P.S.HMAX].toFixed(3)} m（h₀ = ${q.h0.toFixed(2)} m）`,
          };
        },
      },
      {
        id: 'inertia',
        title: '转动惯量决定下降快慢',
        prompt: '把形状改成"圆环"并释放：下降用时应等于理论值 √(2h₀/a)（偏差小于 3%），且明显长于圆盘。',
        hint: 'a = g/(1 + I/mr²)：I 越大，分配给转动的能量越多，下落越慢。',
        explain: '同样的质量与半径，圆环的转动惯量是圆盘的两倍，因此下降加速度更小、周期更长。',
        check: (e) => {
          const s = e.state;
          const q = e.params;
          const p = e._p();
          const tTheory = Math.sqrt((2 * q.h0) / P.accel(p));
          if (s[P.S.NB] < 1) return { done: false, progress: 0.3, note: '等待第一次触底…' };
          const dev = Math.abs(s[P.S.T_DESC] / tTheory - 1);
          return {
            done: q.shape === 'ring' && dev < 0.03,
            progress: q.shape === 'ring' ? Math.min(0.95, 0.55 + 0.4 * (1 - Math.min(1, dev / 0.1))) : 0.3,
            note: `形状 ${q.shape}：实测 t = ${s[P.S.T_DESC].toFixed(3)} s，理论 ${tTheory.toFixed(3)} s，偏差 ${(dev * 100).toFixed(2)}%`,
          };
        },
      },
    ];
  }

  defineKnowledge() {
    return [
      {
        title: '机械能守恒',
        html: `飞轮的机械能由三部分组成：
        <div class="formula">E = <span class="frac"><span>1</span><span>2</span></span>m·v² + <span class="frac"><span>1</span><span>2</span></span>I·ω² + m·g·h = 常数</div>
        下落时重力势能减少，减少的部分同时变成平动动能与转动动能；触底后反向缠绕，动能再变回势能。`,
      },
      {
        title: '平动与转动的联立方程',
        html: `对轮心用牛顿第二定律、对轴用转动定律，并代入约束 v = ω·r：
        <div class="formula">m·a = m·g − 2T，　I·α = 2T·r，　a = α·r　⇒　a = <span class="frac"><span>g</span><span>1 + I/(m·r²)</span></span></div>
        可见加速度与质量无关，只取决于转动惯量与轴半径之比。`,
      },
      {
        title: '线放完的瞬间发生了什么',
        html: `轮心落到最低点时细线恰好放完，飞轮继续沿原方向旋转，线改为反向缠绕：
        <div class="formula">v → −v（平动反向），　ω 方向不变，　|v| = ω·r 始终成立</div>
        理想情况下没有任何能量损失，所以飞轮能回到原来的高度。`,
      },
      {
        title: '用滚摆测重力加速度',
        html: `匀加速下降：h = ½·a·t²，测出 h 与 t 就得到 a，再反推 g：
        <div class="formula">a = <span class="frac"><span>2h</span><span>t²</span></span>，　g = a·(1 + I/(m·r²)) = a·(1 + k·R²/r²)</div>
        只要知道飞轮的 k、R 与轴半径 r，下降时间就唯一对应 g。`,
      },
      {
        title: '能量损失的来源',
        html: `真实滚摆每次触底都会损失能量：细线换向时的弹性冲击、轴承摩擦、空气阻力。
        <div class="formula">h<sub>n+1</sub> = (1 − 损耗)·h<sub>n</sub></div>
        所以回弹高度一次比一次低，最终停在最低点——这正是它不能"永动"的原因。`,
      },
    ];
  }

  defineExtensions() {
    return [
      { q: '为什么加速度与飞轮质量无关？', a: 'm·a = m·g − 2T 与 I·α = 2T·r 中，I ∝ m，两式消去 m 后只剩下 I/m = k·R²，所以 a 只由形状与几何尺寸决定。' },
      { q: '为什么把轴做细会让它下落得更慢？', a: 'a = g/(1 + k·R²/r²)：r 越小，k·R²/r² 越大，分母越大，加速度越小。轴越细，同样转一圈放出的线越少。' },
      { q: '平动动能和转动动能的比例是多少？', a: 'E_转/E_平 = I/(m·r²) = k·R²/r²，与下落快慢无关——因为两者由同一根线约束，速度始终满足 v = ω·r。' },
      { q: '滚摆能用来测转动惯量吗？', a: '可以。已知 g 时，由 a = 2h/t² 反推 I = m·r²·(g/a − 1)。这正是"滚摆法测转动惯量"的原理。' },
      { q: '月球上的滚摆会怎样？', a: '加速度按 g 的比例变小，周期按 1/√g 变长；但平动与转动动能的比例、触底反向的规律完全不变。' },
      { q: '为什么两根线要绕在轴的两端？', a: '两根线一左一右缠绕，水平方向的分力相互抵消，飞轮才不会绕竖直轴摆动，可以稳定地上下运动。' },
    ];
  }

  defineGraphs() {
    return [
      new LinePlot({
        title: '轮心高度 h（锯齿：下降—触底—回弹）',
        window: 12,
        yLabel: 'm',
        xLabel: 't (s)',
        series: [{ label: 'h', color: PALETTE.cyan, get: (e) => e.state[P.S.H] }],
      }),
      new LinePlot({
        title: '平动速度 v 与角速度 ω',
        window: 12,
        yLabel: 'm/s · rad/s',
        xLabel: 't (s)',
        series: [
          { label: 'v', color: PALETTE.amber, get: (e) => e.state[P.S.V] },
          { label: 'ω', color: PALETTE.violet, get: (e) => e.state[P.S.OM] },
        ],
      }),
      new LinePlot({
        title: '平动动能 / 转动动能 / 势能 / 总机械能',
        window: 12,
        yLabel: 'J',
        xLabel: 't (s)',
        series: [
          { label: '平动', color: PALETTE.amber, get: (e) => e.state[P.S.EK] },
          { label: '转动', color: PALETTE.violet, get: (e) => e.state[P.S.ER] },
          { label: '势能', color: PALETTE.cyan, get: (e) => e.state[P.S.EP] },
          { label: '总机械能', color: PALETTE.green, get: (e) => e.state[P.S.E] },
        ],
      }),
      new CustomPlot({
        title: '最近一次下降的测量（h₀、t、a、g）',
        height: 190,
        xLabel: '',
        yLabel: '',
        draw: function (g, w, h, e) {
          const s = e.state;
          const q = e.params;
          const p = e._p();
          const rows = [
            ['释放高度 h₀', `${q.h0.toFixed(3)} m`],
            ['下降用时 t', s[P.S.NB] ? `${s[P.S.T_DESC].toFixed(3)} s` : '—'],
            ['实测加速度 a', s[P.S.NB] ? `${s[P.S.A].toFixed(4)} m/s²` : '—'],
            ['理论加速度', `${P.accel(p).toFixed(4)} m/s²`],
            ['实测 g', s[P.S.NB] ? `${s[P.S.G].toFixed(3)} m/s²` : '—'],
            ['设定 g', `${q.g.toFixed(2)} m/s²`],
            ['触底次数', String(Math.round(s[P.S.NB]))],
          ];
          g.save();
          g.font = '11px Bahnschrift, "Microsoft YaHei UI", sans-serif';
          const x0 = 12;
          let y = 16;
          for (const [k, v] of rows) {
            g.fillStyle = 'rgba(190,220,245,0.6)';
            g.textAlign = 'left';
            g.textBaseline = 'middle';
            g.fillText(k, x0, y);
            g.fillStyle = '#f2fbff';
            g.textAlign = 'right';
            g.fillText(v, w - 12, y);
            y += (h - 22) / rows.length;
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
    this.gun = mat.darkMetal.clone();
    this.gun.color.setHex(0x343940);
    this.gun.roughness = 0.62;
    this.gun.userData.shared = false;
    this.baseMat = mat.std({ color: 0x1c2026, metalness: 0.3, roughness: 0.5 });
    this.baseMat.userData.shared = false;
    // 飞轮正对相机：纯金属会只反射到暗处的环境而发黑，改用"半金属"让主光能照亮盘面
    this.brass = mat.std({ color: 0xd9a441, metalness: 0.42, roughness: 0.46 });
    this.brass.userData.shared = false;
    this.steel = mat.std({ color: 0xb4bac2, metalness: 0.6, roughness: 0.35 });
    this.steel.userData.shared = false;
    this.stringMat = mat.std({ color: 0xd8dce2, metalness: 0.1, roughness: 0.7 });
    this.stringMat.userData.shared = false;
    // 底座
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.56, BASE_T, 0.3), this.baseMat);
    base.position.set(0, BASE_T / 2, 0);
    base.castShadow = true;
    base.receiveShadow = true;
    this.root.add(base);
    // 龙门支架
    const postGeo = new THREE.CylinderGeometry(0.008, 0.008, Y_BEAM - BASE_T, 16);
    for (const sx of [-1, 1]) {
      const post = new THREE.Mesh(postGeo, this.gun);
      post.position.set(sx * 0.24, BASE_T + (Y_BEAM - BASE_T) / 2, 0);
      post.castShadow = true;
      this.root.add(post);
      const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.024, 0.012, 20), this.gun);
      foot.position.set(sx * 0.24, BASE_T + 0.006, 0);
      this.root.add(foot);
    }
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.52, 16).rotateZ(Math.PI / 2), this.gun);
    beam.position.set(0, Y_BEAM, 0);
    beam.castShadow = true;
    this.root.add(beam);
    // 竖直刻度尺（0 刻度对准轮心最低位置）
    const tex = drawnTexture(
      (g, w, h) => {
        g.fillStyle = '#12161b';
        g.fillRect(0, 0, w, h);
        g.strokeStyle = 'rgba(210,235,250,0.85)';
        g.fillStyle = 'rgba(210,235,250,0.9)';
        g.font = `${Math.round(w * 0.32)}px Bahnschrift, Consolas, sans-serif`;
        g.textBaseline = 'middle';
        const cm = H_MAX * 100;
        for (let i = 0; i <= cm; i++) {
          const y = h - (i / cm) * h;
          const long = i % 10 === 0;
          const mid = i % 5 === 0;
          g.lineWidth = long ? 3 : 1.5;
          g.beginPath();
          g.moveTo(w, y);
          g.lineTo(w * (long ? 0.45 : mid ? 0.6 : 0.75), y);
          g.stroke();
          if (long) g.fillText(String(i), w * 0.4, y);
        }
      },
      { w: 96, h: 1024 }
    );
    const rulerMat = mat.std({ map: tex, metalness: 0.1, roughness: 0.6 });
    rulerMat.userData.shared = false;
    const board = new THREE.Mesh(new THREE.BoxGeometry(0.034, H_MAX + 0.02, 0.008), this.baseMat);
    board.position.set(-0.2, Y_BOT + H_MAX / 2, 0.06);
    this.root.add(board);
    const scale = new THREE.Mesh(new THREE.PlaneGeometry(0.032, H_MAX), rulerMat);
    scale.position.set(-0.2, Y_BOT + H_MAX / 2, 0.0645);
    this.root.add(scale);
    // 细线
    const strGeo = new THREE.CylinderGeometry(0.0009, 0.0009, 1, 8);
    this._strings = [];
    for (let i = 0; i < 2; i++) {
      const st = new THREE.Mesh(strGeo, this.stringMat);
      this.root.add(st);
      this._strings.push(st);
    }
    // 矢量箭头
    this.vArrow = new VectorArrow({ color: 0x6fe6ff });
    this.gArrow = new VectorArrow({ color: 0xffb454 });
    this.tArrow = new VectorArrow({ color: 0x7dffb0 });
    this.root.add(this.vArrow.group, this.gArrow.group, this.tArrow.group);
    // 空间标签
    const L2 = this.ctx.labels;
    const world = (x, y, z) => _w.set(x, y + LAB.benchY, z);
    this.labH = L2.add({ text: () => `h = ${this.state[P.S.H].toFixed(3)} m`, position: () => world(-0.2, Y_BOT + this.state[P.S.H], 0.07), color: 'cyan', offset: [-58, 0] });
    this.labV = L2.add({ text: () => `v = ${this.state[P.S.V].toFixed(2)} m/s · ω = ${this.state[P.S.OM].toFixed(1)} rad/s`, position: () => world(0.14, Y_BOT + this.state[P.S.H] + 0.06, 0), color: 'amber', offset: [0, -4] });
    this.labHit = L2.add({ text: () => '拖拽飞轮可改变释放高度', position: () => world(0, Y_BOT - 0.11, 0.1), color: 'white', cls: 'plain', offset: [0, -2] });
    this.labN = L2.add({ text: () => `触底 ${Math.round(this.state[P.S.NB])} 次${this.state[P.S.NB] ? ` · 最近一次下降 t = ${this.state[P.S.T_DESC].toFixed(3)} s` : ''}`, position: () => world(0, Y_BEAM - 0.05, 0), color: 'green', offset: [0, -4] });
    this._labels.push(this.labH, this.labV, this.labHit, this.labN);
    this._rebuild();
  }

  /** 重建飞轮与轴（半径、形状变化时调用） */
  _rebuild() {
    const p = this._p();
    if (this._wheel) {
      this.root.remove(this._wheel);
      this._wheel.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
      });
    }
    this.ctx.drag.clear();
    const g = new THREE.Group();
    const R = p.R;
    const r = p.r;
    const disc = (rad, th) => new THREE.CylinderGeometry(rad, rad, th, 48).rotateX(Math.PI / 2);
    if (p.shape === 'disk') {
      const d = new THREE.Mesh(disc(R, 0.014), this.brass);
      d.castShadow = true;
      g.add(d);
      const mark = new THREE.Mesh(new THREE.BoxGeometry(R * 0.92, 0.006, 0.016), this.steel);
      mark.position.set(0, 0, 0);
      g.add(mark);
    } else if (p.shape === 'sphere') {
      const sp = new THREE.Mesh(new THREE.SphereGeometry(R, 40, 28), this.brass);
      sp.castShadow = true;
      g.add(sp);
      const band = new THREE.Mesh(new THREE.TorusGeometry(R * 1.001, 0.004, 10, 64), this.steel);
      g.add(band);
    } else {
      // 圆环 / 带辐条飞轮：轮缘 + 轮毂 + 辐条
      const thick = p.shape === 'ring' ? 0.006 : 0.009;
      const rim = new THREE.Mesh(new THREE.TorusGeometry(R - thick, thick, 14, 72), this.brass);
      rim.castShadow = true;
      g.add(rim);
      const hub = new THREE.Mesh(disc(Math.max(r * 2.2, 0.012), 0.018), this.brass);
      g.add(hub);
      const nSpoke = p.shape === 'ring' ? 3 : 6;
      for (let i = 0; i < nSpoke; i++) {
        const sp = new THREE.Mesh(new THREE.BoxGeometry(R - thick - 0.004, 0.006, 0.006), this.brass);
        const a = (i / nSpoke) * Math.PI * 2;
        sp.position.set((Math.cos(a) * (R - thick)) / 2, (Math.sin(a) * (R - thick)) / 2, 0);
        sp.rotation.z = a;
        g.add(sp);
      }
    }
    // 轴（沿 z）
    const axle = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 2 * Z_AXLE + 0.02, 24).rotateX(Math.PI / 2), this.steel);
    axle.castShadow = true;
    g.add(axle);
    this.root.add(g);
    this._wheel = g;
    this._geoKey = `${this.params.shape}|${this.params.R}|${this.params.r}`;
    // 拖拽：上下拖动飞轮改变释放高度
    this.ctx.drag.add(g, {
      plane: () => this._dragPlane.setFromNormalAndCoplanarPoint(_v.set(0, 0, 1), _w.set(0, Y_BOT + LAB.benchY, 0)),
      keepOffset: false,
      onStart: (pt) => {
        this._wasPaused = this.ctx.app.sim.paused;
        this.ctx.app.sim.paused = true;
        this._applyGrab(pt);
      },
      onDrag: (pt) => this._applyGrab(pt),
      onEnd: () => {
        this.params.h0 = Math.max(0.1, Math.min(H_MAX, this.state[P.S.H]));
        this.ctx.ui?.onParamChanged?.('h0', this.params.h0);
        this.ctx.app.sim.paused = this._wasPaused;
        this.ctx.app.ui.syncTransport();
      },
    });
    this.sync(1, 0);
  }

  _applyGrab(pt) {
    const h = pt.y - LAB.benchY - Y_BOT;
    P.setHeight(this.state, this._p(), Math.max(0.02, Math.min(H_MAX, h)));
  }

  // ------------------------------------------------------------------ 物理
  _p() {
    const q = this.params;
    return {
      m: q.m / 1000,
      R: q.R / 100,
      r: q.r / 1000,
      k: P.shapeK(q.shape),
      shape: q.shape,
      h0: q.h0,
      loss: q.loss / 100,
      damp: q.damp,
      g: q.g,
      hMax: H_MAX,
    };
  }

  _initState() {
    P.initMaxwell(this.state, this._p());
  }

  _afterReset() {
    this._pts = [];
    // 预设会直接改参数：飞轮几何（半径 / 轴半径 / 形状）变了就重建
    const q = this.params;
    const key = `${q.shape}|${q.R}|${q.r}`;
    if (this._geoKey !== key) this._rebuild();
  }

  _step(h) {
    const s = this.state;
    const ev = P.stepMaxwell(s, this._p(), h * this.params.rate);
    const a = this.ctx.audio;
    if (a) {
      if (ev === 'bottom') {
        // 细线放完后反向缠绕：轮心速度瞬间反向，伴随一声清脆的"嗒"
        a.impact?.({ gain: Math.min(0.75, 0.14 + s[P.S.VMAX] * 0.22), freq: 1700 + Math.random() * 400, dur: 0.09, key: 'maxwell', gap: 60 });
      }
      // 飞轮旋转的"呼呼"声：转得越快音调越高、越响（静止时无声）
      const v = Math.abs(s[P.S.V]);
      const k = Math.min(1, v / 1.6);
      a.hum?.('maxwell', { freq: 55 + 130 * k, gain: v > 0.03 ? 0.006 + 0.02 * k : 0 });
    }
  }

  record() {
    const s = this.state;
    if (!s[P.S.NB]) {
      this.ctx.ui?.toast?.('还没有完成一次下降，请先释放飞轮', 'info', 2200);
      return;
    }
    this._pts.push({ h0: s[P.S.H0], t: s[P.S.T_DESC], a: s[P.S.A], g: s[P.S.G], shape: this.params.shape });
    if (this._pts.length > 20) this._pts.shift();
    this.ctx.ui?.toast?.(`已记录：h₀ = ${s[P.S.H0].toFixed(3)} m，t = ${s[P.S.T_DESC].toFixed(3)} s，实测 g = ${s[P.S.G].toFixed(3)} m/s²`, 'good', 2600);
  }

  clearData() {
    this._pts = [];
    this.ctx.ui?.toast?.('测量数据已清空', 'info', 1800);
  }

  // ------------------------------------------------------------------ 画面同步
  sync(alpha = 1) {
    const s = this.state;
    const p = this._p();
    const h = this.s(P.S.H, alpha);
    const y = Y_BOT + h;
    const phi = this.s(P.S.PHI, alpha);
    if (this._wheel) {
      this._wheel.position.set(0, y, 0);
      this._wheel.rotation.z = -phi;
    }
    // 两根线：分别从顶梁垂到轴的两端（x = ±r，z = ±Z_AXLE）
    const r = p.r;
    if (this._strings.length === 2) {
      setSeg(this._strings[0], r, Y_BEAM, Z_AXLE, r, y, Z_AXLE);
      setSeg(this._strings[1], -r, Y_BEAM, -Z_AXLE, -r, y, -Z_AXLE);
    }
    // 矢量箭头：速度、重力、线的拉力（两线拉力之和，匀加速下降时为常量）
    const show = this.show.vectors;
    const v = this.s(P.S.V, alpha);
    if (this.vArrow) {
      this.vArrow.setVisible(show);
      this.gArrow.setVisible(show);
      this.tArrow.setVisible(show);
      if (show) {
        const vy = Math.abs(v) * 0.09;
        this.vArrow.set(_w.set(0, y, Z_AXLE + 0.03), _v.set(0, Math.sign(v) * Math.min(0.22, vy), 0));
        this.gArrow.set(_w.set(0.03, y, Z_AXLE + 0.03), _v.set(0, -0.07, 0));
        const twoT = p.m * (p.g - P.accel(p));
        this.tArrow.set(_w.set(-0.03, y, Z_AXLE + 0.03), _v.set(0, Math.min(0.12, twoT * 0.012), 0));
      }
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
    const dev = s[P.S.E0] > 0 ? s[P.S.E] / s[P.S.E0] - 1 : 0;
    const list = [
      { label: '轮心高度 h', value: s[P.S.H].toFixed(3), unit: 'm', tone: 'a' },
      { label: '平动速度 v', value: s[P.S.V].toFixed(3), unit: 'm/s' },
      { label: '角速度 ω', value: s[P.S.OM].toFixed(1), unit: 'rad/s' },
      { label: '平动动能', value: sci(s[P.S.EK], 3), unit: 'J' },
      { label: '转动动能', value: sci(s[P.S.ER], 3), unit: 'J' },
      { label: '重力势能', value: sci(s[P.S.EP], 3), unit: 'J' },
      { label: '总机械能 E', value: sci(s[P.S.E], 3), unit: 'J', tone: 'b' },
      { label: 'E 相对 E₀ 的偏差', value: `${(dev * 100).toFixed(3)} %`, unit: '', tone: Math.abs(dev) < 0.005 ? 'good' : 'warn' },
      { label: '触底次数', value: String(Math.round(s[P.S.NB])), unit: '次' },
      { label: '最近一次下降用时 t', value: s[P.S.NB] ? s[P.S.T_DESC].toFixed(3) : '—', unit: 's', tone: 'good' },
      { label: '实测加速度 a', value: s[P.S.NB] ? s[P.S.A].toFixed(4) : '—', unit: 'm/s²' },
      { label: '实测 g', value: s[P.S.NB] ? s[P.S.G].toFixed(3) : '—', unit: 'm/s²', tone: 'good' },
      { label: '最近回弹最高点', value: s[P.S.NB] ? s[P.S.HMAX].toFixed(3) : '—', unit: 'm' },
      { label: '理论下降加速度', value: P.accel(p).toFixed(4), unit: 'm/s²' },
      { label: '理论周期 T', value: P.period(p).toFixed(3), unit: 's' },
      { label: '转动惯量 I = k·m·R²', value: sci(P.inertia(p), 3), unit: 'kg·m²' },
    ];
    if (this._pts.length) {
      const r = this._pts[this._pts.length - 1];
      list.push({ label: '最近记录：h₀ / t / g', value: `${r.h0.toFixed(2)} / ${r.t.toFixed(3)} / ${r.g.toFixed(2)}`, unit: 'm · s · m/s²', tone: 'good' });
    }
    return list;
  }

  series() {
    const s = this.state;
    const q = this.params;
    return {
      h: s[P.S.H],
      v: s[P.S.V],
      omega: s[P.S.OM],
      E: s[P.S.E],
      Ek: s[P.S.EK],
      Er: s[P.S.ER],
      Ep: s[P.S.EP],
      bounces: s[P.S.NB],
      t_desc: s[P.S.T_DESC],
      g_measured: s[P.S.G],
      h0: q.h0,
      g_set: q.g,
    };
  }
}

export function create(ctx) {
  return new MaxwellExperiment(ctx);
}
