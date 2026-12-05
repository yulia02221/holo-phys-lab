// ============================================================================
// 实验 01 · 混沌双摆
// 传统教具难以呈现：初值敏感性（蝴蝶效应）、指数发散、时间反演、能量守恒精度
// ============================================================================
import * as THREE from 'three';
import { Experiment, DEG, wrapPi, sci, sciHtml } from '../../core/experiment.js';
import { LinePlot, PhasePlot, PALETTE } from '../../core/plotting.js';
import { VectorArrow, Trail } from '../../core/interact.js';
import { drawnTexture } from '../../core/textures.js';
import { LAB } from '../../core/environment.js';
import { tubeCable } from '../../core/props.js';
import * as P from './physics.js';

export const meta = {
  id: 'chaos',
  name: '混沌双摆',
  en: 'CHAOS · DOUBLE PENDULUM',
  tagline: '确定性系统中的不可预测性',
};

const Z_A = 0.034;
const Z_B = -0.034;
const DIAL = 1.5; // 量角全息屏边长（米）
const UP = new THREE.Vector3(0, 1, 0);
const _d = new THREE.Vector3();
const _w = new THREE.Vector3();
const _v = new THREE.Vector3();

function drawDial(g, w, h) {
  const cx = w / 2;
  const cy = h / 2;
  const R = (m) => (m / DIAL) * w;
  g.clearRect(0, 0, w, h);
  g.strokeStyle = '#7fe8ff';
  g.fillStyle = '#c8f5ff';
  g.lineWidth = 2;
  g.font = '600 20px Bahnschrift, Consolas, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  for (let r = 0.1; r <= 0.71; r += 0.1) {
    g.globalAlpha = Math.abs(r - 0.7) < 1e-6 ? 0.95 : 0.26;
    g.beginPath();
    g.arc(cx, cy, R(r), 0, Math.PI * 2);
    g.stroke();
  }
  for (let deg = 0; deg < 360; deg += 5) {
    const th = (deg * Math.PI) / 180;
    const long = deg % 30 === 0;
    const mid = deg % 15 === 0;
    const r0 = R(0.7);
    const r1 = R(long ? 0.652 : mid ? 0.674 : 0.688);
    g.globalAlpha = long ? 1 : mid ? 0.7 : 0.42;
    g.lineWidth = long ? 2.6 : 1.5;
    g.beginPath();
    g.moveTo(cx + r0 * Math.sin(th), cy + r0 * Math.cos(th));
    g.lineTo(cx + r1 * Math.sin(th), cy + r1 * Math.cos(th));
    g.stroke();
    if (long) {
      const rt = R(0.612);
      g.fillText(`${deg > 180 ? deg - 360 : deg}°`, cx + rt * Math.sin(th), cy + rt * Math.cos(th));
    }
  }
  g.globalAlpha = 0.22;
  g.lineWidth = 1.5;
  g.beginPath();
  g.moveTo(cx - R(0.7), cy);
  g.lineTo(cx + R(0.7), cy);
  g.moveTo(cx, cy - R(0.7));
  g.lineTo(cx, cy + R(0.7));
  g.stroke();
  g.globalAlpha = 1;
}

export class ChaosExperiment extends Experiment {
  constructor(ctx) {
    super(ctx);
    Object.assign(this, meta);
    this.physicsDt = 1 / 4000; // 0.25 ms 固定步长
    this.historyInterval = 1 / 120;
    this.sampleInterval = 1 / 240;
    this.camera = { position: [0.42, 1.8, 2.6], target: [0, 1.62, 0] };
    this.activePreset = 'chaos'; // 默认参数即「混沌」预设
    this.p = P.makeParams();
    this.E0 = 0;
    this.H = 0.8;
    this._labels = [];
    this.tips = [
      '直接拖动黄铜摆球，可以改变初始角度。',
      '打开"对照双摆 B"：两个摆初始只差 δ，几秒后却完全不同。',
      '把 δ 调到 10⁻⁹ rad，再把时间倍率调到 0.1×，观察分离角如何从一条直线开始增长。',
      '运行几秒后点击"时间反演"，摆会沿原路返回——经典力学在时间上是对称的。',
      '把重力 g 调到 0：混沌消失，运动变得规则。',
      '右侧"分离角"图是对数坐标：指数增长会表现为直线，斜率就是李雅普诺夫指数。',
    ];
  }

  // ------------------------------------------------------------------ 参数
  defineParams() {
    return [
      { key: 'L1', label: '上摆杆长 L₁', unit: 'm', min: 0.15, max: 0.5, step: 0.01, value: 0.32, group: '器材 · APPARATUS', onChange: () => this.layout() },
      { key: 'L2', label: '下摆杆长 L₂', unit: 'm', min: 0.15, max: 0.5, step: 0.01, value: 0.32, group: '器材 · APPARATUS', onChange: () => this.layout() },
      { key: 'm1', label: '上摆球质量 m₁', unit: 'kg', min: 0.2, max: 3, step: 0.05, value: 1, group: '器材 · APPARATUS', onChange: () => this.layout() },
      { key: 'm2', label: '下摆球质量 m₂', unit: 'kg', min: 0.2, max: 3, step: 0.05, value: 1, group: '器材 · APPARATUS', onChange: () => this.layout() },
      { key: 'g', label: '重力加速度 g', unit: 'm/s²', min: 0, max: 20, step: 0.01, value: 9.81, group: '环境 · ENVIRONMENT', hint: '0 即失重' },
      { key: 'damp', label: '阻尼系数 b', unit: '1/s', min: 0, max: 0.5, step: 0.01, value: 0, group: '环境 · ENVIRONMENT', hint: '0 即无阻尼' },
      { key: 'th1', label: '初始角 θ₁', unit: '°', min: -180, max: 180, step: 0.1, value: 120, group: '初始条件 · INITIAL', reset: true },
      { key: 'th2', label: '初始角 θ₂', unit: '°', min: -180, max: 180, step: 0.1, value: -10, reset: true },
      { key: 'w1', label: '初始角速度 ω₁', unit: 'rad/s', min: -12, max: 12, step: 0.1, value: 0, reset: true },
      { key: 'w2', label: '初始角速度 ω₂', unit: 'rad/s', min: -12, max: 12, step: 0.1, value: 0, reset: true },
      { key: 'compare', label: '对照双摆 B', type: 'toggle', value: true, group: '对照实验 · A/B', hint: '与 A 初始仅差 δ', onChange: (v) => this._onCompare(v) },
      { key: 'delta', label: '初始角度差 δ', unit: 'rad', min: 1e-9, max: 1e-1, value: 1e-4, log: true, reset: true, format: (v) => v.toExponential(0), hint: 'B 的 θ₁ 比 A 大 δ' },
    ];
  }

  _set(o) {
    for (const [k, v] of Object.entries(o)) this.params[k] = v;
  }

  definePresets() {
    return [
      { id: 'chaos', name: '混沌', desc: '大角度释放：两个初始仅差 10⁻⁴ rad 的双摆，几秒后轨迹完全不同。', apply: (e) => e._set({ L1: 0.32, L2: 0.32, m1: 1, m2: 1, g: 9.81, damp: 0, th1: 120, th2: -10, w1: 0, w2: 0, compare: true, delta: 1e-4 }) },
      { id: 'periodic', name: '周期轨道', desc: 'θ₁ = 47.68°、θ₂ = 61.96° 静止释放：运动每 3.11 s 精确重复，是混沌海洋中的一座"孤岛"。', apply: (e) => e._set({ L1: 0.32, L2: 0.32, m1: 1, m2: 1, g: 9.81, damp: 0, th1: 47.678, th2: 61.958, w1: 0, w2: 0, compare: true, delta: 1e-6 }) },
      { id: 'small', name: '小角度', desc: '小角度下方程近似线性：两个简正模叠加，运动规则、可预测。', apply: (e) => e._set({ g: 9.81, damp: 0, th1: 5, th2: 7, w1: 0, w2: 0, compare: true, delta: 1e-4 }) },
      { id: 'strong', name: '强混沌', desc: '接近倒立释放：能量高、翻转频繁，混沌特征最明显。', apply: (e) => e._set({ g: 9.81, damp: 0, th1: 165, th2: -160, w1: 0, w2: 0, compare: true, delta: 1e-4 }) },
      { id: 'zeroG', name: '零重力', desc: 'g = 0：系统可积（能量与角动量守恒），混沌消失，只剩规则转动。', apply: (e) => e._set({ g: 0, damp: 0, th1: 90, th2: 0, w1: 2, w2: -3, compare: true, delta: 1e-4 }) },
      { id: 'damped', name: '有阻尼', desc: '加入阻尼：机械能不断耗散，振幅减小，最终退化为规则的小幅摆动。', apply: (e) => e._set({ g: 9.81, damp: 0.12, th1: 120, th2: -10, w1: 0, w2: 0, compare: true, delta: 1e-4 }) },
    ];
  }

  defineActions() {
    return [
      { id: 'reverse', label: '时间反演（速度反向）', primary: true, hint: '把角速度全部取反，看摆是否沿原路返回', run: (e) => e.reverseTime() },
      { id: 'random', label: '随机初始状态', run: (e) => e.randomize() },
      { id: 'clear', label: '清空轨迹', run: (e) => e.clearTrails() },
    ];
  }

  defineTasks() {
    return [
      {
        id: 'butterfly',
        title: '蝴蝶效应',
        prompt: '保持对照双摆 B 开启，把初始角度差 δ 调到 10⁻⁴ rad 以下并运行 15 秒，观察两个双摆何时分道扬镳。',
        hint: '在左侧"对照实验"里把 δ 滑块向左拖；然后把时间倍率调到 2× 加快观察。',
        explain: '混沌系统的相邻轨道以指数速率分离：|Δθ(t)| ≈ |Δθ(0)|·e^{λt}。本实验的 λ 约为 1–2 s⁻¹，因此 10⁻⁴ rad 的差异只需几秒就能被放大到宏观尺度。这就是"长期预测不可能"的定量含义。',
        check: (e) => ({ done: e.params.compare && e.params.delta <= 1e-4 && e.time >= 15 && e.state[13] > 0.3, progress: Math.min(1, e.time / 15), note: e.params.compare ? `当前分离角 Δθ = ${e.divergence().toFixed(3)} rad` : '请先开启对照双摆 B' }),
      },
      {
        id: 'tame',
        title: '驯服混沌',
        prompt: '调节参数，让两个双摆在 20 秒内的最大分离角始终小于 5°（规则运动）。',
        hint: '试试把初始角调到 10° 以内，或者把重力 g 调到 0。',
        explain: '并非所有双摆运动都是混沌的：小角度下方程近似线性（可积），零重力时系统有两个守恒量（能量、角动量），运动都是规则的。混沌只出现在相空间的某些区域。',
        check: (e) => ({ done: e.params.compare && e.time >= 20 && e.state[13] < 5 * DEG, progress: Math.min(1, e.time / 20), note: `最大分离角 ${(e.state[13] / DEG).toFixed(2)}°` }),
      },
      {
        id: 'reverse',
        title: '时间反演',
        prompt: '让摆运动 3 秒以上，点击"时间反演"，观察它是否沿原路返回到初始位置（误差 < 1°）。',
        hint: '反演后系统会精确地逆着原轨迹运动，在 t = 2t₀ 时刻回到起点。可用 2× 倍率加快等待。',
        explain: '经典力学方程在 t → −t、速度反向的变换下不变，因此运动是"可逆"的。数值积分保留了这种对称性，所以摆能精确返回。但真实世界里无法把速度精确反向——极小的误差会被混沌指数放大，这正是宏观不可逆性的来源。',
        check: (e) => ({ done: e.state[8] > 0.5 && e.state[12] < 1 * DEG, progress: e.state[8] > 0.5 ? (isFinite(e.state[12]) ? 1 : 0.5) : 0, note: e.state[8] > 0.5 ? (isFinite(e.state[12]) ? `最小回归误差 ${(e.state[12] / DEG).toExponential(1)}°` : `预计在 t ≈ ${(2 * e.state[9]).toFixed(1)} s 回到起点`) : '' }),
      },
      {
        id: 'energy',
        title: '能量守恒检验',
        prompt: '阻尼为 0 时连续运行 30 秒，确认机械能相对误差小于 10⁻⁶。',
        hint: '观察右侧"实时数据"里的"能量相对误差"读数与"机械能"图中的总能曲线。',
        explain: '无阻尼双摆的机械能严格守恒。数值积分会带来微小误差，RK4 的误差 ∝ h⁴：本实验步长 0.25 ms，30 秒内相对误差约 10⁻⁸。步长越小越精确，但计算量越大——这是数值模拟的基本权衡。',
        check: (e) => ({ done: e.params.damp === 0 && e.time >= 30 && e.energyError() < 1e-6, progress: Math.min(1, e.time / 30), note: `相对误差 ${sci(e.energyError(), 1)}` }),
      },
    ];
  }

  defineKnowledge() {
    return [
      {
        title: '运动方程',
        html: `双摆是经典力学中最简单的"不可积"系统之一。以 θ₁、θ₂ 为广义坐标，拉格朗日量 <b>L = T − V</b>：
        <div class="formula">T = ½m₁L₁²ω₁² + ½m₂[L₁²ω₁² + L₂²ω₂² + 2L₁L₂ω₁ω₂cos(θ₁−θ₂)]</div>
        <div class="formula">V = −(m₁+m₂)gL₁cosθ₁ − m₂gL₂cosθ₂</div>
        由此得到两个耦合的非线性二阶微分方程，<b>没有初等函数解</b>，只能数值积分。本实验采用四阶龙格-库塔法（RK4），固定步长 0.25 ms。`,
      },
      {
        title: '混沌与蝴蝶效应',
        html: `混沌系统的相邻轨道以指数速率分离：
        <div class="formula">|Δθ(t)| ≈ |Δθ(0)|·e<sup>λt</sup></div>
        λ 称为<b>李雅普诺夫指数</b>，λ &gt; 0 即混沌。右侧"分离角"图使用对数坐标：指数增长表现为一条直线，直线的斜率就是 λ。初始 10⁻⁴ rad 的差别，约 5–8 秒后就会被放大到 1 rad 以上。`,
      },
      {
        title: '能量守恒与数值精度',
        html: `无阻尼时机械能守恒。"机械能"图中的总能应为水平线；"能量相对误差"读数反映数值积分精度（通常 &lt; 10⁻⁷）。RK4 的全局误差 ∝ h⁴：步长减半，误差缩小约 16 倍，而计算量翻倍。`,
      },
      {
        title: '确定性 ≠ 可预测',
        html: `双摆的运动方程<b>完全确定</b>，没有 randomness：给定初始条件，未来唯一确定。但要预测 10 秒后的状态，需要把初始角度测准到小数点后十几位——这在物理上不可能。<br>同样的机制出现在：<em>天气与气候</em>、<em>太阳系长期稳定性</em>、<em>三体问题</em>、<em>湍流</em>。`,
      },
      {
        title: '时间反演与不可逆性',
        html: `经典力学方程在"时间反演"（t → −t、速度反向）下不变。点击"时间反演"可以验证：摆会精确地沿原路返回。<br>但若反演时存在极小误差（如 10⁻⁶ rad），混沌会把误差指数放大，系统便回不到起点——<b>宏观世界的不可逆性正是这样产生的</b>。`,
      },
    ];
  }

  defineExtensions() {
    return [
      { q: '把两个摆长都加倍，混沌会消失吗？', a: '不会。摆长只改变时间尺度（周期 ∝ √L），不改变相空间结构，混沌依然存在，只是节奏变慢。可以在"器材"里把 L₁、L₂ 都调到 0.5 m 验证。' },
      { q: '零重力下双摆还会混沌吗？', a: '不会。g = 0 时系统有两个独立守恒量（能量与角动量），成为可积系统，运动是规则的。试试"零重力"预设，并把 δ 调小：分离角只线性增长，不会指数爆炸。' },
      { q: '为什么真实的双摆最终会停下来？', a: '空气阻力与轴承摩擦使机械能耗散，振幅逐渐减小，最终进入小角度区域，运动变得规则。阻尼是"混沌的退烧药"——把 b 调到 0.1 试试。' },
      { q: '混沌完全无法预测吗？有没有用处？', a: '短期可以预测，长期不可以。有趣的是混沌也有用途：伪随机数发生器、密码学、混沌控制（Ott–Grebogi–Yorke 方法）、以及利用混沌的航天低能转移轨道。' },
      { q: '如果把两个摆球质量调成 1 : 100，会怎样？', a: 'm₂ 很大时，下摆球几乎不被上摆球影响，运动会接近"可积"情形，混沌减弱；反之 m₁ 很大时也类似。试试把 m₂ 调到 3 kg、m₁ 调到 0.2 kg，观察分离角增长是否变慢。' },
    ];
  }

  defineGraphs() {
    return [
      new LinePlot({ title: '分离角 |Δθ|（对数坐标）', window: 30, logY: true, yLabel: 'rad', xLabel: 't (s)', height: 156, series: [{ label: 'A–B', color: PALETTE.magenta, get: (e) => (e.params.compare ? Math.max(e.divergence(), 1e-12) : NaN) }] }),
      new LinePlot({ title: '机械能', window: 20, yLabel: 'J', xLabel: 't (s)', series: [
        { label: '动能 T', color: PALETTE.cyan, get: (e) => P.kinetic(e.state, e.p, 0) },
        { label: '势能 V', color: PALETTE.amber, get: (e) => P.potential(e.state, e.p, 0) },
        { label: '总能 E', color: PALETTE.white, get: (e) => P.energy(e.state, e.p, 0) },
      ] }),
      new LinePlot({ title: '摆角', window: 12, yLabel: 'rad', xLabel: 't (s)', series: [
        { label: 'θ₁', color: PALETTE.cyan, get: (e) => e.state[0] },
        { label: 'θ₂', color: PALETTE.teal, get: (e) => e.state[1] },
      ] }),
      new PhasePlot({ title: '相图 θ₁ – ω₁', xLabel: 'θ₁ (rad)', yLabel: 'ω₁ (rad/s)', trail: 1400, height: 190, series: [
        { label: 'A', color: PALETTE.cyan, x: (e) => e.state[0], y: (e) => e.state[2] },
        { label: 'B', color: PALETTE.magenta, x: (e) => e.state[4], y: (e) => e.state[6] },
      ] }),
    ];
  }

  // ------------------------------------------------------------------ 场景
  _mesh(geo, material, cast = true, receive = true) {
    const m = new THREE.Mesh(geo, material);
    m.castShadow = cast;
    m.receiveShadow = receive;
    this.root.add(m);
    return m;
  }

  build() {
    const { mat } = this.ctx;
    this.allocState(15);

    // 底座与立柱
    const base = this._mesh(new THREE.BoxGeometry(0.6, 0.03, 0.4), mat.blackAnodized);
    base.position.set(0, 0.015, -0.08);
    const boltGeo = new THREE.CylinderGeometry(0.011, 0.011, 0.01, 6);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const b = this._mesh(boltGeo, mat.chrome);
      b.position.set(sx * 0.26, 0.035, -0.08 + sz * 0.16);
    }
    const collar = this._mesh(new THREE.CylinderGeometry(0.036, 0.044, 0.05, 32), mat.darkMetal);
    collar.position.set(0, 0.055, -0.11);
    this.column = this._mesh(new THREE.CylinderGeometry(0.022, 0.022, 1, 28), mat.steel);
    this.head = this._mesh(new THREE.BoxGeometry(0.078, 0.078, 0.085), mat.blackAnodized);
    this.arm = this._mesh(new THREE.CylinderGeometry(0.013, 0.013, 1, 20).rotateX(Math.PI / 2), mat.steel);
    this.axle = this._mesh(new THREE.CylinderGeometry(0.0065, 0.0065, 0.19, 20).rotateX(Math.PI / 2), mat.chrome);
    // 角度编码器
    this.encoder = this._mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.02, 48).rotateX(Math.PI / 2), mat.darkMetal);
    this.encoderRing = this._mesh(new THREE.TorusGeometry(0.036, 0.0016, 8, 64), mat.glowCyan, false, false);
    // 控制盒、指示灯与线缆
    const ctrl = this._mesh(new THREE.BoxGeometry(0.13, 0.05, 0.09), mat.plasticBlack);
    ctrl.position.set(0.2, 0.055, 0.05);
    const led = this._mesh(new THREE.SphereGeometry(0.0045, 12, 8), mat.glowGreen, false, false);
    led.position.set(0.245, 0.0815, 0.08);
    const lcd = this._mesh(new THREE.PlaneGeometry(0.06, 0.022).rotateX(-Math.PI / 2), mat.glowCyan, false, false);
    lcd.position.set(0.185, 0.0805, 0.05);
    this.root.add(
      tubeCable(
        [
          [0.14, 0.05, 0.05],
          [0.08, 0.04, 0.02],
          [0.03, 0.05, -0.06],
          [0.0, 0.08, -0.1],
        ],
        0.004,
        mat.rubber
      )
    );

    // 量角全息屏
    const dialTex = drawnTexture(drawDial, { w: 1024, h: 1024 });
    this.dial = new THREE.Mesh(
      new THREE.PlaneGeometry(DIAL, DIAL),
      new THREE.MeshBasicMaterial({ map: dialTex, transparent: true, opacity: 0.36, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
    );
    this.root.add(this.dial);

    // 两套摆
    const rodGeo = new THREE.CylinderGeometry(0.005, 0.005, 1, 16).translate(0, 0.5, 0);
    const bobGeo = new THREE.SphereGeometry(1, 48, 32);
    const hubGeo = new THREE.CylinderGeometry(0.017, 0.017, 0.014, 28).rotateX(Math.PI / 2);
    this.matA = mat.brass.clone();
    this.matA.userData.shared = false;
    this.matB = mat.std({ color: 0xff5aa6, metalness: 0.9, roughness: 0.28, roughnessMap: mat.tex.brushedR });
    this.matB.userData.shared = false;
    const mk = (matBob, z) => {
      const hub = this._mesh(hubGeo, mat.steel);
      const a1 = this._mesh(rodGeo, mat.steel);
      const a2 = this._mesh(rodGeo, mat.steel);
      const b1 = this._mesh(bobGeo, matBob);
      const b2 = this._mesh(bobGeo, matBob);
      hub.position.z = z;
      b1.position.z = z;
      b2.position.z = z;
      a1.position.z = z;
      a2.position.z = z;
      return { hub, a1, a2, b1, b2, z };
    };
    this.A = mk(this.matA, Z_A);
    this.B = mk(this.matB, Z_B);

    // 轨迹与速度矢量
    this.trailA = new Trail({ max: 1500, color: 0x6fe6ff, width: 2.3, fade: true, minStep: 0.0025 });
    this.trailB = new Trail({ max: 1500, color: 0xff6fb5, width: 2.3, fade: true, minStep: 0.0025 });
    this.root.add(this.trailA.line, this.trailB.line);
    this.velA = new VectorArrow({ color: 0x6fe6ff, radius: 0.0045, headLength: 0.045, headRadius: 0.013 });
    this.velB = new VectorArrow({ color: 0xff6fb5, radius: 0.0045, headLength: 0.045, headRadius: 0.013 });
    this.root.add(this.velA.group, this.velB.group);

    // 空间标签
    const L = this.ctx.labels;
    const world = (x, y, z) => _w.set(x, y + LAB.benchY, z);
    this.labTh1 = L.add({ text: () => `θ₁ = ${(this.state[0] / DEG).toFixed(1)}°`, position: () => world(this.A.b1.position.x, this.A.b1.position.y + 0.045, Z_A), color: 'cyan', cls: 'plain', offset: [0, -4] });
    this.labTh2 = L.add({ text: () => `θ₂ = ${(this.state[1] / DEG).toFixed(1)}°`, position: () => world(this.A.b2.position.x, this.A.b2.position.y + 0.045, Z_A), color: 'cyan', cls: 'plain', offset: [0, -4] });
    this.labDiv = L.add({ text: () => `Δθ = ${this.divergence().toFixed(3)} rad`, position: () => world(0, this.H + 0.09, 0), color: 'magenta', offset: [0, -6] });
    this.labE = L.add({ text: () => `E = ${P.energy(this.state, this.p, 0).toFixed(3)} J`, position: () => world(-0.22, 0.07, 0.1), color: 'white', cls: 'plain', offset: [0, -4] });
    this._labels.push(this.labTh1, this.labTh2, this.labDiv, this.labE);

    // 拖拽摆球设置初始角度
    const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
    const hitGeo = new THREE.SphereGeometry(0.06, 12, 8);
    const hitMat = new THREE.MeshBasicMaterial({ visible: false });
    const grab = (bob, which) => {
      const hit = new THREE.Mesh(hitGeo, hitMat);
      bob.add(hit);
      this.ctx.drag.add(hit, {
        plane,
        keepOffset: false,
        onStart: () => {
          this._wasPaused = this.ctx.app.sim.paused;
          this.ctx.app.sim.paused = true;
        },
        onDrag: (pt) => this._dragTo(which, pt),
        onEnd: () => {
          this.ctx.app.sim.paused = this._wasPaused;
          this.ctx.app.ui.syncTransport();
        },
        onHover: (on) => {
          bob.material.emissive.setScalar(on ? 0.18 : 0);
        },
      });
    };
    grab(this.A.b1, 1);
    grab(this.A.b2, 2);

    this.layout();
  }

  /** 依据摆长/质量重排器材 */
  layout() {
    if (!this.column) return;
    const q = this.params;
    const H = (this.H = q.L1 + q.L2 + 0.16);
    this.column.scale.y = H - 0.08;
    this.column.position.set(0, 0.08 + (H - 0.08) / 2, -0.11);
    this.head.position.set(0, H, -0.11);
    this.arm.scale.z = 0.08;
    this.arm.position.set(0, H, -0.05);
    this.axle.position.set(0, H, 0.0);
    this.encoder.position.set(0, H, -0.052);
    this.encoderRing.position.set(0, H, -0.0415);
    this.dial.position.set(0, H, -0.062);
    this.A.hub.position.set(0, H, Z_A);
    this.B.hub.position.set(0, H, Z_B);
    const r1 = 0.026 * Math.cbrt(q.m1);
    const r2 = 0.024 * Math.cbrt(q.m2);
    for (const P2 of [this.A, this.B]) {
      P2.b1.scale.setScalar(r1);
      P2.b2.scale.setScalar(r2);
    }
  }

  _dragTo(which, pt) {
    const q = this.params;
    const x = pt.x;
    const y = pt.y - LAB.benchY;
    if (which === 1) {
      this.setParam('th1', Math.atan2(x, -(y - this.H)) / DEG);
    } else {
      const x1 = q.L1 * Math.sin(this.state[0]);
      const y1 = this.H - q.L1 * Math.cos(this.state[0]);
      this.setParam('th2', Math.atan2(x - x1, -(y - y1)) / DEG);
    }
  }

  _onCompare(on) {
    const s = this.state;
    if (on) {
      s[4] = s[0] + this.params.delta;
      s[5] = s[1];
      s[6] = s[2];
      s[7] = s[3];
    }
    if (this.B) {
      for (const o of [this.B.hub, this.B.a1, this.B.a2, this.B.b1, this.B.b2]) o.visible = on;
      this.trailB.setVisible(on && this.show.trails);
      this.trailB.reset();
      this.velB.setVisible(on && this.show.vectors);
      this.labDiv?.setVisible(on && this.show.labels);
    }
  }

  // ------------------------------------------------------------------ 物理
  _initState() {
    const q = this.params;
    Object.assign(this.p, { m1: q.m1, m2: q.m2, L1: q.L1, L2: q.L2, g: q.g, damp: q.damp });
    const s = this.state;
    s[0] = q.th1 * DEG;
    s[1] = q.th2 * DEG;
    s[2] = q.w1;
    s[3] = q.w2;
    s[4] = s[0] + q.delta;
    s[5] = s[1];
    s[6] = s[2];
    s[7] = s[3];
    s[8] = 0; // 时间反演进行中
    s[9] = 0; // 反演时刻
    s[10] = s[0]; // 初始角（返回目标）
    s[11] = s[1];
    s[12] = Infinity; // 反演后与初始位置的最小偏差
    s[13] = 0; // 最大分离角
    s[14] = 0;
    this.E0 = P.energy(s, this.p, 0);
    this.layout();
    this._onCompare(q.compare);
  }

  _afterReset() {
    this.trailA?.reset();
    this.trailB?.reset();
  }

  onSeek() {
    this.trailA?.reset();
    this.trailB?.reset();
  }

  _step(h) {
    const s = this.state;
    const p = this.p;
    P.rk4(s, 0, h, p);
    if (this.params.compare) P.rk4(s, 4, h, p);
    else {
      s[4] = s[0];
      s[5] = s[1];
      s[6] = s[2];
      s[7] = s[3];
    }
    const d = this.divergence();
    if (d > s[13]) s[13] = d;
    if (s[8] > 0.5 && this.time >= 1.8 * s[9]) {
      const dd = Math.hypot(wrapPi(s[0] - s[10]), wrapPi(s[1] - s[11]));
      if (dd < s[12]) s[12] = dd;
    }
  }

  divergence() {
    const s = this.state;
    return Math.hypot(wrapPi(s[0] - s[4]), wrapPi(s[1] - s[5]));
  }

  energyError() {
    const E = P.energy(this.state, this.p, 0);
    return this.E0 !== 0 ? Math.abs((E - this.E0) / this.E0) : Math.abs(E - this.E0);
  }

  lyapunov() {
    if (!this.params.compare || this.time < 0.5) return null;
    const d0 = this.params.delta;
    const d = this.divergence();
    if (d <= d0 * 1.0001 || d > 0.3) return null;
    return Math.log(d / d0) / this.time;
  }

  reverseTime() {
    const s = this.state;
    if (s[8] > 0.5) {
      s[8] = 0;
      s[12] = Infinity;
      this.ctx.ui.toast('已取消反演标记', 'info');
      return;
    }
    s[2] = -s[2];
    s[3] = -s[3];
    s[6] = -s[6];
    s[7] = -s[7];
    s[8] = 1;
    s[9] = this.time;
    s[12] = Infinity;
    this.ctx.ui.toast(`速度已反向（t₀ = ${this.time.toFixed(2)} s）：摆应沿原路返回，在 t ≈ ${(2 * this.time).toFixed(2)} s 回到起点`, 'info', 5200);
  }

  randomize() {
    const r = () => (Math.random() < 0.5 ? -1 : 1);
    this._set({ th1: r() * (40 + Math.random() * 130), th2: r() * (20 + Math.random() * 150), w1: 0, w2: 0 });
    this.ctx.app.reset();
    this.ctx.ui.refreshParams();
  }

  clearTrails() {
    this.trailA.reset();
    this.trailB.reset();
  }

  onShowChange(key, v) {
    if (key === 'vectors') {
      this.velA.setVisible(v);
      this.velB.setVisible(v);
    } else if (key === 'trails') {
      this.trailA.setVisible(v);
      this.trailB.setVisible(v);
    } else if (key === 'labels') {
      for (const l of this._labels) l.setVisible(v);
      this.labDiv.setVisible(v && this.params.compare);
    }
  }

  // ------------------------------------------------------------------ 画面同步
  _place(rod, ax, ay, bx, by, z) {
    _d.set(bx - ax, by - ay, 0);
    const len = _d.length();
    rod.position.set(ax, ay, z);
    rod.quaternion.setFromUnitVectors(UP, _d.multiplyScalar(1 / len));
    rod.scale.set(1, len, 1);
  }

  _pose(set, o, alpha) {
    const p = this.p;
    const H = this.H;
    const th1 = this.s(o, alpha);
    const th2 = this.s(o + 1, alpha);
    const w1 = this.s(o + 2, alpha);
    const w2 = this.s(o + 3, alpha);
    const x1 = p.L1 * Math.sin(th1);
    const y1 = H - p.L1 * Math.cos(th1);
    const x2 = x1 + p.L2 * Math.sin(th2);
    const y2 = y1 - p.L2 * Math.cos(th2);
    this._place(set.a1, 0, H, x1, y1, set.z);
    this._place(set.a2, x1, y1, x2, y2, set.z);
    set.b1.position.set(x1, y1, set.z);
    set.b2.position.set(x2, y2, set.z);
    return { x2, y2, vx: p.L1 * w1 * Math.cos(th1) + p.L2 * w2 * Math.cos(th2), vy: p.L1 * w1 * Math.sin(th1) + p.L2 * w2 * Math.sin(th2) };
  }

  sync(alpha) {
    const a = this._pose(this.A, 0, alpha);
    this.trailA._push(a.x2, a.y2, Z_A);
    this.trailA.update();
    _v.set(a.vx, a.vy, 0).multiplyScalar(0.07);
    this.velA.set(_w.set(a.x2, a.y2, Z_A + 0.03), _v);
    if (this.params.compare) {
      const b = this._pose(this.B, 4, alpha);
      this.trailB._push(b.x2, b.y2, Z_B);
      this.trailB.update();
      _v.set(b.vx, b.vy, 0).multiplyScalar(0.07);
      this.velB.set(_w.set(b.x2, b.y2, Z_B - 0.03), _v);
    }
  }

  readouts() {
    const s = this.state;
    const lam = this.lyapunov();
    const err = this.energyError();
    const damped = this.params.damp > 0;
    return [
      { label: '分离角 Δθ', value: this.divergence().toFixed(3), unit: 'rad', tone: 'b' },
      { label: '发散指数 λ', value: lam == null ? '—' : lam.toFixed(2), unit: 's⁻¹', tone: 'b' },
      { label: '机械能 E', value: P.energy(s, this.p, 0).toFixed(3), unit: 'J' },
      { label: damped ? '机械能变化 |ΔE/E₀|' : '能量相对误差 |ΔE/E₀|', value: sciHtml(err, 1), html: true, tone: damped ? 'warn' : err < 1e-6 ? 'good' : 'warn' },
      { label: 'θ₁', value: (s[0] / DEG).toFixed(1), unit: '°' },
      { label: 'θ₂', value: (s[1] / DEG).toFixed(1), unit: '°' },
      { label: 'ω₁', value: s[2].toFixed(2), unit: 'rad/s' },
      { label: 'ω₂', value: s[3].toFixed(2), unit: 'rad/s' },
    ];
  }

  series() {
    const s = this.state;
    return { th1: s[0], th2: s[1], w1: s[2], w2: s[3], dTheta: this.divergence(), E: P.energy(s, this.p, 0), T: P.kinetic(s, this.p, 0), V: P.potential(s, this.p, 0) };
  }
}

export function create(ctx) {
  return new ChaosExperiment(ctx);
}
