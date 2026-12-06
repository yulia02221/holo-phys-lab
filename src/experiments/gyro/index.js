// ============================================================================
// 实验 · 陀螺进动仪
// 传统教具难以呈现：进动与章动同时存在时对称轴的"花瓣状"轨迹、
// 进动角速度与自转角速度的反比关系、以及为什么"匀速进动"只是一个近似
//   · 物理内核：src/experiments/gyro/physics.js（欧拉角 + 两个守恒量 + RK4）
//   · 画面：底座 + 支点立柱 + 倾斜的杆与黄铜转子，可直接拖拽转子改变初始倾角
// ============================================================================
import * as THREE from 'three';
import { Experiment, DEG, sci } from '../../core/experiment.js';
import { LinePlot, CustomPlot, PALETTE } from '../../core/plotting.js';
import { VectorArrow, Trail } from '../../core/interact.js';
import { LAB } from '../../core/environment.js';
import * as P from './physics.js';

export const meta = {
  id: 'gyro',
  name: '陀螺进动仪',
  en: 'GYROSCOPE PRECESSION',
  tagline: '角动量定理：自转越慢，进动越快',
};

// —— 器材尺寸（米，root 局部坐标：y = 0 为实验台面）——
const BASE_T = 0.02;
const Y_PIVOT = 0.32; // 支点高度
const SHAFT_EXTRA = 0.05; // 杆在转子之外再伸出一小段

const _w = new THREE.Vector3();
const _v = new THREE.Vector3();
const _e = new THREE.Vector3();

export class GyroExperiment extends Experiment {
  constructor(ctx) {
    super(ctx);
    Object.assign(this, meta);
    this.camera = { position: [0.5, 1.6, 1.3], target: [0, 1.3, 0] };
    this.activePreset = 'slow';
    this._dragPlane = new THREE.Plane();
    this._labels = [];
    this._pts = [];
    this.tips = [
      '转子高速自转时，重力矩并不让杆倒下，而是让对称轴绕竖直方向缓慢进动。',
      '把自转角速度调小：进动反而变快，同时章动（对称轴的上下摆动）变得明显。',
      '用"匀速进动"预设：初始进动角速度恰好等于理论值时章动消失，θ 保持不变。',
      '把重力调为 0：陀螺变成自由刚体，角动量方向与大小都不变，对称轴只绕角动量方向画圆锥。',
      '打开摩擦：自转逐渐变慢，进动越来越快——这正是 Ω = mgl/(I₃ω₃) 的反比关系。',
      '直接拖拽转子可以改变初始倾角，松手后重新释放。',
    ];
  }

  // ------------------------------------------------------------------ 参数
  defineParams() {
    const rebuild = (v, e) => e._rebuild();
    return [
      { key: 'm', label: '转子质量 m', unit: 'g', min: 100, max: 2000, step: 10, value: 500, group: '转子 · ROTOR', hint: '黄铜转子' },
      { key: 'R', label: '转子半径 R', unit: 'cm', min: 3, max: 8, step: 0.5, value: 5, group: '转子 · ROTOR', hint: '决定轴向转动惯量 I₃ = ½mR²', reset: true, onChange: rebuild },
      { key: 'l', label: '支点到转子中心 l', unit: 'cm', min: 5, max: 20, step: 0.5, value: 10, group: '转子 · ROTOR', hint: '重力矩的力臂', reset: true, onChange: rebuild },
      { key: 'spin', label: '自转角速度 ω₃', unit: 'rad/s', min: 20, max: 600, step: 5, value: 300, group: '初始条件 · RELEASE', hint: '转得越慢，进动越快', reset: true },
      { key: 'tilt', label: '初始倾角 θ₀', unit: '°', min: 5, max: 85, step: 1, value: 60, group: '初始条件 · RELEASE', hint: '对称轴与竖直方向的夹角；也可直接拖拽转子', reset: true },
      { key: 'prec0', label: '初始进动角速度 φ′₀', unit: 'rad/s', min: -30, max: 30, step: 0.05, value: 0, group: '初始条件 · RELEASE', hint: '取理论值时章动消失', reset: true },
      { key: 'g', label: '重力加速度 g', unit: 'm/s²', min: 0, max: 25, step: 0.1, value: 9.8, group: '环境 · WORLD', hint: '0 即自由陀螺；月球 1.62' },
      { key: 'fric', label: '自转摩擦', unit: '1/s', min: 0, max: 0.3, step: 0.005, value: 0, group: '环境 · WORLD', hint: '自转角速度按 e^(−fric·t) 衰减' },
      { key: 'rate', label: '时间流速', unit: '×', min: 0.1, max: 2, step: 0.1, value: 1, group: '环境 · WORLD', hint: '放慢后可以看清章动' },
    ];
  }

  _set(o) {
    for (const [k, v] of Object.entries(o)) this.params[k] = v;
  }

  definePresets() {
    return [
      {
        id: 'slow',
        name: '慢进动（高速自转）',
        desc: 'ω₃ = 300 rad/s：进动角速度约 2.6 rad/s，章动幅度很小——最接近"匀速进动"。',
        apply: (e) => e._set({ m: 500, R: 5, l: 10, spin: 300, tilt: 60, prec0: 0, g: 9.8, fric: 0, rate: 1 }),
      },
      {
        id: 'steady',
        name: '匀速进动（无章动）',
        desc: '初始进动角速度取理论稳态值：θ 保持不变，只有进动——说明"匀速进动"是方程的精确解。',
        apply: (e) => {
          e._set({ m: 500, R: 5, l: 10, spin: 300, tilt: 60, prec0: 0, g: 9.8, fric: 0, rate: 1 });
          const p = e._p();
          const r = P.steadyRates(p, p.spin, p.tilt);
          if (Number.isFinite(r[0])) e.params.prec0 = Math.max(-30, Math.min(30, r[0]));
        },
      },
      {
        id: 'nutation',
        name: '章动明显（低速自转）',
        desc: 'ω₃ = 60 rad/s：进动加快到约 13 rad/s，同时对称轴明显上下摆动，轴端轨迹呈花瓣状。',
        apply: (e) => e._set({ m: 500, R: 5, l: 10, spin: 60, tilt: 60, prec0: 0, g: 9.8, fric: 0, rate: 1 }),
      },
      {
        id: 'free',
        name: '自由陀螺（无重力）',
        desc: 'g = 0：没有外力矩，角动量守恒；对称轴绕角动量方向画圆锥，θ 在两个值之间摆动。',
        apply: (e) => e._set({ m: 500, R: 5, l: 10, spin: 200, tilt: 60, prec0: 6, g: 0, fric: 0, rate: 1 }),
      },
      {
        id: 'friction',
        name: '摩擦使进动加快',
        desc: '自转摩擦 0.08 /s：自转越来越慢，进动越来越快，最后陀螺倒下。',
        apply: (e) => e._set({ m: 500, R: 5, l: 10, spin: 300, tilt: 60, prec0: 0, g: 9.8, fric: 0.08, rate: 1 }),
      },
      {
        id: 'moon',
        name: '月面陀螺',
        desc: 'g = 1.62 m/s²：重力矩变小，进动角速度按同样比例变慢。',
        apply: (e) => e._set({ m: 500, R: 5, l: 10, spin: 300, tilt: 60, prec0: 0, g: 1.62, fric: 0, rate: 1 }),
      },
    ];
  }

  defineActions() {
    return [
      { id: 'release', label: '重新释放', primary: true, hint: '回到初始倾角与自转角速度后松手', run: (e) => e.ctx.app.reset() },
      { id: 'steady', label: '设为匀速进动', hint: '把初始进动角速度设为理论稳态值（章动消失）', run: (e) => e.setSteady() },
      { id: 'record', label: '记录当前测量', hint: '把实测进动角速度、章动幅度与理论值记入测量表', run: (e) => e.record() },
      { id: 'clear', label: '清空测量数据', run: (e) => e.clearData() },
    ];
  }

  // ------------------------------------------------------------------ 教学数据
  defineTasks() {
    return [
      {
        id: 'precession',
        title: '验证进动角速度公式',
        prompt: '保持自转角速度 ≥ 200 rad/s、倾角 40°–80°、无摩擦，运行 3 秒以上：实测平均进动角速度应接近 m·g·l/(I₃ω₃)（偏差小于 5%）。',
        hint: '用"慢进动"预设；"进动角 φ"图的斜率就是平均进动角速度。',
        explain: '重力矩 τ = m·g·l·sinθ 始终垂直于角动量方向，只改变角动量的方向而不改变大小，因此角动量（对称轴）绕竖直方向转动。',
        check: (e) => {
          const s = e.state;
          const q = e.params;
          const p = e._p();
          const th = P.slowPrecession(p, q.spin);
          if (s[P.S.T] < 3) return { done: false, progress: 0.3, note: `已运行 ${s[P.S.T].toFixed(1)} s（需 3 s 以上）` };
          const dev = Math.abs(s[P.S.OMEGA] / th - 1);
          const ok = q.spin >= 200 && q.tilt >= 40 && q.tilt <= 80 && q.fric <= 0.001 && dev < 0.05;
          return {
            done: ok,
            progress: ok ? 1 : Math.min(0.9, 0.5 + 0.4 * (1 - Math.min(1, dev / 0.2))),
            note: `实测 Ω = ${s[P.S.OMEGA].toFixed(3)} rad/s，理论 ${th.toFixed(3)} rad/s，偏差 ${(dev * 100).toFixed(2)}%（ω₃ = ${q.spin}）`,
          };
        },
      },
      {
        id: 'steady',
        title: '让章动消失',
        prompt: '点"设为匀速进动"后重新释放：章动幅度（θ 的摆动范围）应小于 0.5°。',
        hint: '章动角加速度为零时方程给出两个精确解（慢进动与快进动）；高速自转时取慢根。',
        explain: '章动来自初始条件与稳态解的偏差：把初始进动角速度设成稳态值，对称轴就只做匀速进动。',
        check: (e) => {
          const s = e.state;
          const q = e.params;
          const amp = (s[P.S.THMAX] - s[P.S.THMIN]) / DEG;
          const r = P.steadyRates(e._p(), q.spin, q.tilt);
          const near = Number.isFinite(r[0]) && Math.abs(q.prec0 - r[0]) < 0.02 * Math.max(0.2, Math.abs(r[0]));
          return {
            done: near && s[P.S.T] > 1.5 && amp < 0.5,
            progress: near ? Math.min(0.95, 0.5 + 0.45 * (1 - Math.min(1, amp / 3))) : 0.3,
            note: `初始进动 ${q.prec0.toFixed(3)} rad/s（稳态值 ${Number.isFinite(r[0]) ? r[0].toFixed(3) : '—'}）：章动幅度 ${amp.toFixed(3)}°`,
          };
        },
      },
      {
        id: 'angmom',
        title: '自由陀螺的角动量守恒',
        prompt: '把重力调为 0、摩擦调为 0，运行 5 秒：角动量大小 |L| 应保持不变（相对偏差小于 0.1%）。',
        hint: '无外力矩时角动量守恒；对称轴绕角动量方向进动，θ 只在两个固定值之间摆动。',
        explain: '自由对称陀螺的运动是"自转 + 章动 + 进动"的组合，但角动量矢量在空间中方向与大小都不变。',
        check: (e) => {
          const s = e.state;
          const q = e.params;
          const L0 = e._L0 || 0;
          const dev = L0 > 0 ? Math.abs(s[P.S.L] / L0 - 1) : 1;
          const clean = q.g <= 0.001 && q.fric <= 0.001;
          return {
            done: clean && s[P.S.T] > 5 && dev < 1e-3,
            progress: clean ? Math.min(0.95, 0.4 + 0.5 * (1 - Math.min(1, dev / 0.01))) : 0.2,
            note: `g = ${q.g}：|L| 相对偏差 ${(dev * 100).toFixed(4)}%，已运行 ${s[P.S.T].toFixed(1)} s`,
          };
        },
      },
      {
        id: 'friction',
        title: '摩擦使进动加快',
        prompt: '把自转摩擦调到 0.05 /s 以上并运行 10 秒：自转角速度应明显下降，而进动角速度上升。',
        hint: 'Ω = m·g·l/(I₃ω₃)：ω₃ 变小，Ω 变大。真实陀螺最后会因自转太慢而倒下。',
        explain: '轴承摩擦消耗自转动能，自转角动量减小，重力矩造成的进动就变快。',
        check: (e) => {
          const s = e.state;
          const q = e.params;
          const k = q.spin > 0 ? s[P.S.SPIN] / q.spin : 1;
          const fast = s[P.S.PHID] > 1.15 * P.slowPrecession(e._p(), q.spin);
          return {
            done: q.fric >= 0.05 && s[P.S.T] > 10 && k < 0.7 && fast,
            progress: q.fric >= 0.05 ? Math.min(0.9, 0.3 + 0.3 * Math.min(1, s[P.S.T] / 10) + (k < 0.7 ? 0.2 : 0) + (fast ? 0.1 : 0)) : 0.2,
            note: `摩擦 ${q.fric} /s，运行 ${s[P.S.T].toFixed(1)} s：ω₃/ω₃₀ = ${(k * 100).toFixed(1)}%，瞬时进动 ${s[P.S.PHID].toFixed(2)} rad/s`,
          };
        },
      },
    ];
  }

  defineKnowledge() {
    return [
      {
        title: '角动量定理与进动',
        html: `重力矩 τ = r × m·g 始终垂直于角动量 L：
        <div class="formula">d<b>L</b>/dt = <b>τ</b>，　|<b>τ</b>| = m·g·l·sinθ</div>
        力矩不改变角动量的大小，只改变它的方向——于是对称轴绕竖直方向缓慢转动，这就是进动。`,
      },
      {
        title: '进动角速度',
        html: `由 dL = L·sinθ·dφ 与 dL = τ·dt 可得：
        <div class="formula">Ω = <span class="frac"><span>m·g·l</span><span>I₃·ω₃</span></span></div>
        进动角速度与自转角速度成反比：转得越慢，进动越快；与倾角 θ 无关（慢进动近似）。`,
      },
      {
        title: '章动',
        html: `如果初始条件不满足稳态进动，对称轴在进动的同时还会上下摆动：
        <div class="formula">ω<sub>章动</sub> ≈ <span class="frac"><span>I₃·ω₃</span><span>I</span></span>，　θ 在 θ<sub>min</sub> 与 θ<sub>max</sub> 之间往复</div>
        轴端轨迹因此呈"花瓣状"；把初始进动角速度设为稳态值，章动就消失。`,
      },
      {
        title: '两个守恒量',
        html: `陀螺的运动由两个守恒量决定：
        <div class="formula">p<sub>ψ</sub> = I₃·ω₃，　p<sub>φ</sub> = I·φ′·sin²θ + I₃·ω₃·cosθ</div>
        前者是自转角动量，后者是角动量的竖直分量（重力矩沿竖直方向分量为零）。`,
      },
      {
        title: '陀螺的定轴性',
        html: `高速自转的陀螺具有"定轴性"：角动量很大时，同样的外力矩只能让它缓慢进动。
        <div class="formula">ΔL = τ·Δt　⇒　Ω = τ/L</div>
        自行车、轮船的陀螺罗经、航天器的姿态控制都利用了这一性质。`,
      },
    ];
  }

  defineExtensions() {
    return [
      { q: '为什么进动方向是"绕竖直轴"而不是"倒下"？', a: '重力矩的方向是水平的（垂直于对称轴与竖直方向构成的平面），它推动角动量的方向沿水平方向转动，于是对称轴绕竖直轴进动而不是向下倒。' },
      { q: '为什么高速自转时章动幅度很小？', a: '章动幅度约为 Δθ ≈ 2·m·g·l·I/(I₃ω₃)²：ω₃ 越大，幅度按 1/ω₃² 迅速减小，所以高速陀螺看起来只是平稳进动。' },
      { q: '进动角速度与倾角无关吗？', a: '慢进动近似 Ω = mgl/(I₃ω₃) 与 θ 无关；但精确的稳态解里 θ 通过 cosθ 出现在二次方程中，大倾角时偏差才显现。' },
      { q: '如果自转方向反过来会怎样？', a: '角动量方向反向后，进动方向也随之反向：Ω 的符号由 ω₃ 的符号决定。' },
      { q: '无重力的陀螺为什么还会"进动"？', a: '那不是重力矩引起的进动，而是对称轴绕角动量方向画圆锥（自由章动），角动量本身在空间中方向不变。' },
      { q: '为什么摩擦会让陀螺最终倒下？', a: '摩擦使自转角动量减小，进动加快、章动幅度变大；当自转慢到无法维持进动时，重力矩就把陀螺拉倒。' },
    ];
  }

  defineGraphs() {
    return [
      new LinePlot({
        title: '章动角 θ（对称轴与竖直方向的夹角）',
        window: 10,
        yLabel: '°',
        xLabel: 't (s)',
        series: [{ label: 'θ', color: PALETTE.amber, get: (e) => e.state[P.S.TH] / DEG }],
      }),
      new LinePlot({
        title: '进动角 φ 与瞬时进动角速度 φ′',
        window: 10,
        yLabel: 'rad · rad/s',
        xLabel: 't (s)',
        series: [
          { label: 'φ', color: PALETTE.cyan, get: (e) => e.state[P.S.PHI] },
          { label: 'φ′', color: PALETTE.violet, get: (e) => e.state[P.S.PHID] },
        ],
      }),
      new LinePlot({
        title: '自转角速度 ω₃ 与平均进动角速度 Ω',
        window: 10,
        yLabel: 'rad/s',
        xLabel: 't (s)',
        series: [
          { label: 'ω₃', color: PALETTE.green, get: (e) => e.state[P.S.SPIN] },
          { label: 'Ω（平均）', color: PALETTE.magenta, get: (e) => e.state[P.S.OMEGA] },
        ],
      }),
      new CustomPlot({
        title: '进动角速度：实测 vs 理论',
        height: 190,
        xLabel: '',
        yLabel: 'rad/s',
        draw: function (g, w, h, e) {
          const s = e.state;
          const p = e._p();
          const th = P.slowPrecession(p, s[P.S.SPIN]);
          const maxV = Math.max(0.5, Math.abs(s[P.S.OMEGA]) * 1.3, Math.abs(th) * 1.3);
          const R = this._axes(g, w, h, [0, 3], [0, maxV], { xTicks: null, yTicks: null });
          const items = [
            { x: R.x0 + R.pw * 0.25, v: Math.abs(s[P.S.OMEGA]), c: PALETTE.cyan, t: '实测 Ω' },
            { x: R.x0 + R.pw * 0.75, v: Math.abs(th), c: PALETTE.magenta, t: '理论 mgl/(I₃ω₃)' },
          ];
          g.save();
          for (const it of items) {
            const bh = Math.min(R.ph, (R.ph * it.v) / maxV);
            const y = R.y0 + R.ph - bh;
            g.fillStyle = it.c;
            g.shadowColor = it.c;
            g.shadowBlur = 8;
            g.fillRect(it.x - 34, y, 68, Math.max(1, bh));
            g.shadowBlur = 0;
            g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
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
    this.gun = mat.darkMetal.clone();
    this.gun.color.setHex(0x343940);
    this.gun.roughness = 0.62;
    this.gun.userData.shared = false;
    this.baseMat = mat.std({ color: 0x1c2026, metalness: 0.3, roughness: 0.5 });
    this.baseMat.userData.shared = false;
    // 转子盘面朝向相机：纯金属只反射暗环境会发黑，用"半金属"让主光能照亮
    this.brass = mat.std({ color: 0xd9a441, metalness: 0.42, roughness: 0.46 });
    this.brass.userData.shared = false;
    this.steel = mat.std({ color: 0xb4bac2, metalness: 0.6, roughness: 0.35 });
    this.steel.userData.shared = false;
    // 底座 + 立柱 + 支点
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.44, BASE_T, 0.44), this.baseMat);
    base.position.set(0, BASE_T / 2, 0);
    base.castShadow = true;
    base.receiveShadow = true;
    this.root.add(base);
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.013, Y_PIVOT - BASE_T, 20), this.gun);
    post.position.set(0, BASE_T + (Y_PIVOT - BASE_T) / 2, 0);
    post.castShadow = true;
    this.root.add(post);
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.036, 0.014, 24), this.gun);
    foot.position.set(0, BASE_T + 0.007, 0);
    this.root.add(foot);
    const pivot = new THREE.Mesh(new THREE.SphereGeometry(0.012, 20, 16), this.steel);
    pivot.position.set(0, Y_PIVOT, 0);
    this.root.add(pivot);
    // 对称轴（杆 + 转子）：绕 y 轴进动、绕 z 轴倾斜
    this.axis = new THREE.Group();
    this.axis.position.set(0, Y_PIVOT, 0);
    this.axis.rotation.order = 'YZX';
    this.root.add(this.axis);
    this._rebuild();
    // 轴端轨迹
    this.trail = new Trail({ max: 1200, color: 0x6fe6ff, width: 2.1, fade: true, minStep: 0.0012 });
    this.root.add(this.trail.line);
    // 矢量箭头：角动量 L、重力 m·g、力矩 τ
    this.lArrow = new VectorArrow({ color: 0x6fe6ff, radius: 0.004, headLength: 0.03, headRadius: 0.011 });
    this.gArrow = new VectorArrow({ color: 0xffb454, radius: 0.004, headLength: 0.03, headRadius: 0.011 });
    this.tArrow = new VectorArrow({ color: 0x7dffb0, radius: 0.004, headLength: 0.03, headRadius: 0.011 });
    this.root.add(this.lArrow.group, this.gArrow.group, this.tArrow.group);
    // 空间标签
    const L2 = this.ctx.labels;
    const world = (x, y, z) => _w.set(x, y + LAB.benchY, z);
    this.labA = L2.add({
      text: () => `θ = ${(this.state[P.S.TH] / DEG).toFixed(1)}° · φ = ${(((this.state[P.S.PHI] / DEG) % 360 + 360) % 360).toFixed(0)}°`,
      position: () => world(0, Y_PIVOT - 0.06, 0),
      color: 'amber',
      offset: [0, 6],
    });
    this.labW = L2.add({
      text: () => `ω₃ = ${this.state[P.S.SPIN].toFixed(0)} rad/s · Ω = ${this.state[P.S.OMEGA].toFixed(2)} rad/s`,
      position: () => world(0, 0.06, 0.2),
      color: 'cyan',
      offset: [0, -2],
    });
    this.labHit = L2.add({ text: () => '拖拽转子可改变初始倾角', position: () => world(0, 0.06, -0.2), color: 'white', cls: 'plain', offset: [0, -2] });
    this._labels.push(this.labA, this.labW, this.labHit);
  }

  /** 重建杆与转子（半径、力臂变化时调用） */
  _rebuild() {
    const p = this._p();
    if (this._rotor) {
      this.axis.remove(this._rotor);
      this._rotor.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
      });
    }
    this.ctx.drag.clear();
    const g = new THREE.Group();
    const L = p.l + SHAFT_EXTRA;
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.0035, 0.0035, L, 12), this.steel);
    shaft.position.set(0, L / 2, 0);
    shaft.castShadow = true;
    g.add(shaft);
    // 转子与标记放在一个子组里，绕对称轴（局部 y）自转
    const spin = new THREE.Group();
    const rotor = new THREE.Mesh(new THREE.CylinderGeometry(p.R, p.R, 0.018, 48), this.brass);
    rotor.position.set(0, p.l, 0);
    rotor.castShadow = true;
    rotor.receiveShadow = true;
    spin.add(rotor);
    for (let i = 0; i < 3; i++) {
      const mk = new THREE.Mesh(new THREE.BoxGeometry(p.R * 0.9, 0.02, 0.004), this.steel);
      const a = (i / 3) * Math.PI * 2;
      mk.position.set((Math.cos(a) * p.R) / 2, p.l, (Math.sin(a) * p.R) / 2);
      mk.rotation.y = -a;
      spin.add(mk);
    }
    g.add(spin);
    this._spin = spin;
    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.006, 14, 12), this.steel);
    tip.position.set(0, L, 0);
    g.add(tip);
    this.axis.add(g);
    this._rotor = g;
    this._shaftLen = L;
    this._geoKey = `${this.params.R}|${this.params.l}`;
    // 拖拽：改变初始倾角
    this.ctx.drag.add(g, {
      plane: () => this._dragPlane.setFromNormalAndCoplanarPoint(_v.set(0, 0, 1), _w.set(0, Y_PIVOT + LAB.benchY, 0)),
      keepOffset: false,
      onStart: (pt) => {
        this._wasPaused = this.ctx.app.sim.paused;
        this.ctx.app.sim.paused = true;
        this._applyGrab(pt);
      },
      onDrag: (pt) => this._applyGrab(pt),
      onEnd: () => {
        this.params.tilt = Math.max(5, Math.min(85, this.state[P.S.TH] / DEG));
        this.ctx.ui?.onParamChanged?.('tilt', this.params.tilt);
        this._L0 = this.state[P.S.L];
        this.ctx.app.sim.paused = this._wasPaused;
        this.ctx.app.ui.syncTransport();
      },
    });
    this.sync(1, 0);
  }

  _applyGrab(pt) {
    const dx = pt.x;
    const dy = pt.y - (Y_PIVOT + LAB.benchY);
    const dz = pt.z;
    const len = Math.hypot(dx, dy, dz);
    if (!(len > 1e-6)) return;
    const c = Math.max(-1, Math.min(1, dy / len));
    const th = Math.max(5 * DEG, Math.min(85 * DEG, Math.acos(c)));
    P.setTilt(this.state, this._p(), th);
    this.trail.reset();
  }

  // ------------------------------------------------------------------ 物理
  _p() {
    const q = this.params;
    return {
      m: q.m / 1000,
      R: q.R / 100,
      l: q.l / 100,
      g: q.g,
      fric: q.fric,
      spin: q.spin,
      tilt: q.tilt * DEG,
      prec0: q.prec0,
    };
  }

  _initState() {
    P.initTop(this.state, this._p());
    this._L0 = this.state[P.S.L];
  }

  _afterReset() {
    this._pts = [];
    this.trail?.reset();
    const key = `${this.params.R}|${this.params.l}`;
    if (this._geoKey !== key) this._rebuild();
  }

  _step(h) {
    const s = this.state;
    const p = this._p();
    P.stepTop(s, p, h * this.params.rate);
    // 轴端轨迹
    const th = s[P.S.TH];
    const ph = s[P.S.PHI];
    const L = this._shaftLen || 0.15;
    this.trail?._push(L * Math.sin(th) * Math.cos(ph), Y_PIVOT + L * Math.cos(th), L * Math.sin(th) * Math.sin(ph));
    // 转子旋转的"呼呼"声：自转越快音调越高、越响
    const k = Math.min(1, s[P.S.SPIN] / 400);
    this.ctx.audio?.hum?.('gyro', { freq: 70 + 150 * k, gain: s[P.S.SPIN] > 5 ? 0.006 + 0.022 * k : 0 });
  }

  setSteady() {
    const p = this._p();
    const r = P.steadyRates(p, p.spin, p.tilt);
    if (!Number.isFinite(r[0])) {
      this.ctx.ui?.toast?.('当前参数下没有匀速进动解（自转太慢或倾角太小）', 'warn', 2800);
      return;
    }
    this.setParam('prec0', Math.max(-30, Math.min(30, r[0])));
    this.ctx.ui?.toast?.(`初始进动角速度已设为稳态值 ${r[0].toFixed(3)} rad/s：重新释放后章动消失`, 'good', 2800);
  }

  record() {
    const s = this.state;
    const q = this.params;
    if (s[P.S.T] < 1) {
      this.ctx.ui?.toast?.('运行时间不足 1 秒，请稍候再记录', 'info', 2200);
      return;
    }
    const th = P.slowPrecession(this._p(), q.spin);
    this._pts.push({ spin: q.spin, omega: s[P.S.OMEGA], theory: th, amp: (s[P.S.THMAX] - s[P.S.THMIN]) / DEG, tilt: q.tilt, g: q.g });
    if (this._pts.length > 20) this._pts.shift();
    this.ctx.ui?.toast?.(`已记录：ω₃ = ${q.spin} rad/s，实测 Ω = ${s[P.S.OMEGA].toFixed(3)}，理论 ${th.toFixed(3)} rad/s`, 'good', 2600);
  }

  clearData() {
    this._pts = [];
    this.ctx.ui?.toast?.('测量数据已清空', 'info', 1800);
  }

  // ------------------------------------------------------------------ 画面同步
  sync(alpha = 1) {
    const s = this.state;
    const p = this._p();
    const th = this.s(P.S.TH, alpha);
    const ph = this.s(P.S.PHI, alpha);
    const psi = this.s(P.S.PSI, alpha);
    this.axis.rotation.set(0, -ph, -th);
    if (this._spin) this._spin.rotation.y = psi;
    // 矢量：L（沿对称轴）、重力（转子中心竖直向下）、力矩 τ = r × m·g
    const show = this.show.vectors;
    const e3 = _e.set(Math.sin(th) * Math.cos(ph), Math.cos(th), Math.sin(th) * Math.sin(ph));
    const c = _w.set(p.l * e3.x, Y_PIVOT + p.l * e3.y, p.l * e3.z);
    if (this.lArrow) {
      this.lArrow.setVisible(show);
      this.gArrow.setVisible(show);
      this.tArrow.setVisible(show);
      if (show) {
        const Lm = s[P.S.L];
        const k = Math.min(0.16, 0.02 + Lm * 0.4);
        this.lArrow.set(c, _v.copy(e3).multiplyScalar(k));
        this.gArrow.set(c, _v.set(0, -Math.min(0.1, 0.02 + p.m * p.g * 0.012), 0));
        // τ = r × F，r = l·e3，F = (0, −mg, 0)
        const mg = p.m * p.g;
        const tx = p.l * e3.y * mg;
        const tz = -p.l * e3.x * mg;
        const tm = Math.hypot(tx, tz);
        const tk = tm > 1e-9 ? Math.min(0.12, 0.02 + tm * 0.05) / tm : 0;
        this.tArrow.set(c, _v.set(tx * tk, 0, tz * tk));
      }
    }
    this.trail?.setVisible(this.show.trails);
    this.trail?.update();
    const lab = this.show.labels;
    for (const l of this._labels) l.setVisible(lab);
  }

  onShowChange(key, v) {
    if (key === 'labels') for (const l of this._labels) l.setVisible(v);
    if (key === 'trails') this.trail?.setVisible(v);
  }

  // ------------------------------------------------------------------ 读数
  readouts() {
    const s = this.state;
    const q = this.params;
    const p = this._p();
    const { I3, I } = P.inertia(p);
    const th = P.slowPrecession(p, s[P.S.SPIN]);
    const dev = Math.abs(th) > 1e-9 ? s[P.S.OMEGA] / th - 1 : 0;
    const amp = (s[P.S.THMAX] - s[P.S.THMIN]) / DEG;
    const list = [
      { label: '章动角 θ', value: (s[P.S.TH] / DEG).toFixed(2), unit: '°', tone: 'a' },
      { label: '进动角 φ', value: ((((s[P.S.PHI] / DEG) % 360) + 360) % 360).toFixed(1), unit: '°' },
      { label: '自转角速度 ω₃', value: s[P.S.SPIN].toFixed(1), unit: 'rad/s' },
      { label: '瞬时进动角速度 φ′', value: s[P.S.PHID].toFixed(3), unit: 'rad/s' },
      { label: '平均进动角速度 Ω', value: s[P.S.OMEGA].toFixed(3), unit: 'rad/s', tone: 'b' },
      { label: '理论 Ω = mgl/(I₃ω₃)', value: th.toFixed(3), unit: 'rad/s' },
      { label: 'Ω 实测 / 理论', value: `${(dev * 100).toFixed(2)} %`, unit: '', tone: Math.abs(dev) < 0.05 ? 'good' : 'warn' },
      { label: '章动幅度 Δθ', value: amp.toFixed(3), unit: '°' },
      { label: '章动周期', value: s[P.S.NUTT] > 0 ? s[P.S.NUTT].toFixed(3) : '—', unit: 's' },
      { label: '理论章动角频率 I₃ω₃/I', value: P.nutationRate(p, s[P.S.SPIN]).toFixed(2), unit: 'rad/s' },
      { label: '角动量大小 |L|', value: sci(s[P.S.L], 3), unit: 'kg·m²/s' },
      { label: '机械能 E', value: sci(s[P.S.E], 3), unit: 'J' },
      { label: '轴向转动惯量 I₃', value: sci(I3, 3), unit: 'kg·m²' },
      { label: '横向转动惯量 I', value: sci(I, 3), unit: 'kg·m²' },
      { label: '重力矩 m·g·l·sinθ', value: sci(p.m * p.g * p.l * Math.sin(s[P.S.TH]), 3), unit: 'N·m' },
    ];
    if (this._pts.length) {
      const r = this._pts[this._pts.length - 1];
      list.push({ label: '最近记录：ω₃ / Ω 实测 / 理论', value: `${r.spin} / ${r.omega.toFixed(2)} / ${r.theory.toFixed(2)}`, unit: 'rad/s', tone: 'good' });
    }
    return list;
  }

  series() {
    const s = this.state;
    const q = this.params;
    return {
      theta: s[P.S.TH],
      phi: s[P.S.PHI],
      spin: s[P.S.SPIN],
      phi_rate: s[P.S.PHID],
      omega_avg: s[P.S.OMEGA],
      L: s[P.S.L],
      E: s[P.S.E],
      nutation_amp: s[P.S.THMAX] - s[P.S.THMIN],
      tilt0: q.tilt,
      g: q.g,
    };
  }
}

export function create(ctx) {
  return new GyroExperiment(ctx);
}
