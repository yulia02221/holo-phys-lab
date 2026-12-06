// ============================================================================
// 实验 05 · 刚体转动
// 传统教具难以呈现：中间轴定理（贾尼别科夫效应）、潘索几何构造、重陀螺进动
// ============================================================================
import * as THREE from 'three';
import { Experiment, DEG, sciHtml } from '../../core/experiment.js';
import { LinePlot, PhasePlot, PALETTE, fmtNum } from '../../core/plotting.js';
import { VectorArrow, Trail } from '../../core/interact.js';
import { holoMaterial } from '../../core/materials.js';
import * as P from './physics.js';

export const meta = {
  id: 'rigid',
  name: '刚体转动',
  en: 'RIGID BODY · DZHANIBEKOV',
  tagline: '贾尼别科夫效应与潘索构造',
};

// —— 状态量布局（state 为 Float64Array）——
const I_W = 0; // ω₁, ω₂, ω₃（本体系主轴系）
const I_Q = 3; // 姿态四元数 (w, x, y, z)
const I_FLIPS = 7; // 中间轴翻转次数
const I_MAXFLIP = 8; // 中间轴与初始方向的最大夹角（rad）
const I_NUTMIN = 9; // 章动角最小值
const I_NUTMAX = 10; // 章动角最大值
const I_PREC = 11; // 对称轴方位角累计（rad）
const I_PRECPREV = 12; // 上一步方位角
const I_PRECREF = 13; // 进动测量参考方位角
const I_PRECREFT = 14; // 进动测量参考时刻
const I_PRECRATE = 15; // 实测进动角速度（rad/s）
const I_E0 = 16; // 初始动能
const I_L0 = 17; // 初始角动量模
const I_AX0 = 18; // 初始中间轴方向（实验室系，3 分量）
const I_SIDE = 21; // 翻转判定（+1 / −1 / 0）
const I_FLIPT = 22; // 首次翻转时刻（−1 表示尚未翻转）
const I_DRIFT_E = 23; // 动能最大相对漂移
const I_DRIFT_L = 24; // 角动量最大相对漂移
const N_STATE = 25;

const CENTER = new THREE.Vector3(0, 0.45, 0); // 刚体中心（root 局部坐标，米）
const ELL = 0.26; // 惯量椭球最大半轴的显示长度（米）
const L_LEN = 0.3; // 角动量箭头的显示长度（米）
const C_L = 0x58dcff; // 角动量：青
const C_W = 0xffb454; // 角速度：琥珀
const C_A = 0xb79bff; // 角加速度：紫
const C_AXIS = [0x7dffb0, 0xff6fb5, 0xf2fbff]; // 主轴 1 / 2 / 3
const AXIS_NAME = ['主轴1', '主轴2', '主轴3'];
const LABEL_COLOR = ['green', 'magenta', 'white'];

const UP = new THREE.Vector3(0, 1, 0);
const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _n = new THREE.Vector3();
const _wb = new THREE.Vector3();
const _wl = new THREE.Vector3();
const _Lb = new THREE.Vector3();
const _Ll = new THREE.Vector3();
const _Lh = new THREE.Vector3();
const _tipW = new THREE.Vector3();
const _tipL = new THREE.Vector3();
const _f3 = new Float64Array(3);
const _f3b = new Float64Array(3);
const _f3c = new Float64Array(3);

export class RigidExperiment extends Experiment {
  constructor(ctx) {
    super(ctx);
    Object.assign(this, meta);
    this.physicsDt = 1 / 4000; // 0.25 ms 固定步长
    this.historyInterval = 1 / 120;
    this.sampleInterval = 1 / 240;
    this.camera = { position: [0.72, 1.82, 2.1], target: [0, 1.33, 0] };
    this.activePreset = 'mid'; // 默认参数即「中间轴定理」预设
    this.p = P.makeParams();
    this.setup = null;
    this.triaxial = false;
    this.Imin = 1;
    this.kL = 1;
    this.kA = 1;
    this._labels = [];
    this._axisAnchors = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    this._axisWorld = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    this._pW = new THREE.Vector3();
    this._pL = new THREE.Vector3();
    this._q0 = new THREE.Quaternion();
    this._wTipLen = ELL;
    this._polE = 0;
    this._polL = 0;
    this._polT = -1;
    this.tips = [
      '直接拖动琥珀色的 ω 箭头端点，可以设置初始角速度的大小与方向。',
      '绕"主轴 2"（中间惯量轴）旋转：刚体会周期性地翻转 180°，这就是贾尼别科夫效应。',
      '青色箭头 L 在空间中恒定不动，琥珀色箭头 ω 却在摆动——角动量守恒但角速度不守恒。',
      '打开"惯量椭球"与"不变平面"：椭球在平面上纯滚动，ω 端点同时画出极迹与空间迹线。',
      '把"初始转轴"选为自定义方向，调节 θ、φ 观察章动：ω 与 L 的夹角随时间起伏。',
      '切换到"对称转子"并打开"重力矩"：高速自旋的陀螺会缓慢进动，进动角速度 ≈ Mgl/(I₃ω₃)。',
      '想看清翻转细节，把时间倍率调到 0.1× 或 0.01×；物理步长不变，只是放慢了播放。',
    ];
  }

  // ------------------------------------------------------------------ 参数
  defineParams() {
    return [
      {
        key: 'shape',
        label: '刚体形状',
        type: 'select',
        value: 0,
        group: '器材 · APPARATUS',
        reset: true,
        options: P.SHAPE_KEYS.map((k, i) => ({ value: i, label: P.SHAPES[k].label })),
        onChange: () => this._applyShape(),
      },
      { key: 'gravity', label: '重力矩（支点固定）', type: 'toggle', value: false, group: '器材 · APPARATUS', reset: true, hint: '开启后刚体绕支点转动', onChange: () => this._applyShape() },
      { key: 'damp', label: '章动阻尼 c', unit: '1/s', min: 0, max: 0.5, step: 0.005, value: 0, group: '器材 · APPARATUS', hint: '阻尼力矩 τ = −c·ω' },
      {
        key: 'omega',
        label: '角速度大小 |ω|',
        unit: 'rad/s',
        min: 0.5,
        max: 200,
        value: 10,
        log: true,
        reset: true,
        group: '初始条件 · INITIAL',
        format: (v) => (v < 10 ? v.toFixed(2) : v.toFixed(1)),
        hint: '也可直接拖拽 ω 箭头',
      },
      {
        key: 'axis',
        label: '初始转轴',
        type: 'select',
        value: 1,
        reset: true,
        group: '初始条件 · INITIAL',
        options: [
          { value: 0, label: '主轴 1（最小惯量）' },
          { value: 1, label: '主轴 2（中间惯量）' },
          { value: 2, label: '主轴 3（最大惯量）' },
          { value: 3, label: '自定义方向' },
        ],
      },
      { key: 'eps', label: '偏角 ε', unit: '°', min: 0, max: 20, step: 0.1, value: 0.5, reset: true, group: '初始条件 · INITIAL', hint: '绕主轴旋转时叠加的微小扰动' },
      { key: 'theta', label: '自定义方向 θ', unit: '°', min: 0, max: 180, step: 0.5, value: 90, reset: true, group: '初始条件 · INITIAL', hint: '与主轴 1 的夹角' },
      { key: 'phi', label: '自定义方向 φ', unit: '°', min: -180, max: 180, step: 0.5, value: 3, reset: true, group: '初始条件 · INITIAL', hint: '在垂直于主轴 1 的平面内与主轴 2 的夹角' },
      { key: 'tilt', label: '初始倾角', unit: '°', min: 0, max: 60, step: 0.5, value: 0, reset: true, group: '初始条件 · INITIAL', hint: '刚体对称轴偏离竖直的角度' },
      { key: 'ellipsoid', label: '惯量椭球', type: 'toggle', value: true, group: '潘索构造 · POINSOT', onChange: () => this._syncPoinsot() },
      { key: 'plane', label: '不变平面', type: 'toggle', value: true, group: '潘索构造 · POINSOT', onChange: () => this._syncPoinsot() },
      { key: 'polhode', label: '极迹 / 空间迹线', type: 'toggle', value: true, group: '潘索构造 · POINSOT', onChange: () => this._syncPoinsot() },
      { key: 'accel', label: '角加速度矢量', type: 'toggle', value: false, group: '潘索构造 · POINSOT', onChange: () => this._syncVectors() },
    ];
  }

  _set(o) {
    for (const [k, v] of Object.entries(o)) this.params[k] = v;
  }

  definePresets() {
    return [
      {
        id: 'mid',
        name: '中间轴定理',
        desc: '长方体板绕中间惯量轴（主轴 2）旋转：轴的方向周期性翻转 180°，即贾尼别科夫效应（网球拍定理）。',
        apply: (e) => e._set({ shape: 0, gravity: false, damp: 0, omega: 10, axis: 1, eps: 0.5, tilt: 0 }),
      },
      {
        id: 'max',
        name: '绕最大惯量轴',
        desc: '绕最大惯量轴（主轴 3）旋转：微小扰动只引起小幅章动，转轴稳定不翻转。',
        apply: (e) => e._set({ shape: 0, gravity: false, damp: 0, omega: 12, axis: 2, eps: 0.5, tilt: 0 }),
      },
      {
        id: 'min',
        name: '绕最小惯量轴',
        desc: '绕最小惯量轴（主轴 1）旋转：同样稳定，ω 端点绕 L 画出一个小圆。',
        apply: (e) => e._set({ shape: 0, gravity: false, damp: 0, omega: 12, axis: 0, eps: 0.5, tilt: 0 }),
      },
      {
        id: 'general',
        name: '一般运动（章动）',
        desc: 'ω 偏离主轴 40°：刚体既翻转又章动，ω 与 L 的夹角随时间起伏，极迹是一条闭合曲线。',
        apply: (e) => e._set({ shape: 0, gravity: false, damp: 0, omega: 10, axis: 3, theta: 90, phi: 40, eps: 0, tilt: 0 }),
      },
      {
        id: 'tee',
        name: 'T 形手柄翻转',
        desc: '经典"翼形螺母"：细杆是中间惯量轴，绕它旋转时手柄会周期性地掉头。',
        apply: (e) => e._set({ shape: 1, gravity: false, damp: 0, omega: 14, axis: 1, eps: 0.5, tilt: 0 }),
      },
      {
        id: 'top',
        name: '重陀螺进动',
        desc: '对称转子 + 重力矩：高速自旋（130 rad/s）时对称轴缓慢绕竖直方向进动，并伴随微小章动。',
        apply: (e) => e._set({ shape: 2, gravity: true, damp: 0, omega: 130, axis: 2, eps: 0, tilt: 20 }),
      },
    ];
  }

  defineActions() {
    return [
      { id: 'reverse', label: '时间反演（角速度反向）', primary: true, hint: '把角速度取反，刚体将沿原路返回', run: (e) => e.reverseTime() },
      { id: 'random', label: '随机初始角速度', run: (e) => e.randomize() },
      { id: 'clear', label: '清空迹线', run: (e) => e.clearTrails() },
    ];
  }

  defineTasks() {
    return [
      {
        id: 'flip',
        title: '找到不稳定的转轴',
        prompt: '选择"主轴 2（中间惯量）"并以足够大的角速度旋转，20 秒内观察到中间轴方向翻转（与初始方向夹角超过 150°）。',
        hint: '在"初始条件"里把初始转轴选为主轴 2，角速度调到 10 rad/s 以上，偏角 ε 保持 0.5°。也可以直接点击"中间轴定理"预设。',
        explain: '欧拉方程绕中间惯量轴线性化后，横向扰动满足 ω̈ = +λ²ω（λ = ω₂√((I₃−I₂)(I₂−I₁)/(I₁I₃))），是<b>指数增长</b>的；绕最大或最小惯量轴时则为 ω̈ = −λ²ω 的振荡。因此绕中间轴旋转是不稳定平衡：任何微小扰动都会被放大成 180° 翻转。',
        check: (e) => {
          if (!e.triaxial) return { done: false, progress: 0, note: '当前形状是对称体（两个主惯量相等），不存在中间轴；请改用长方体板或 T 形手柄' };
          const ang = e.state[I_MAXFLIP] / DEG;
          const t = e.state[I_FLIPT];
          const done = t >= 0 && t <= 20 && ang > 150;
          return {
            done,
            progress: Math.min(1, ang / 150),
            note: `中间轴与初始方向最大夹角 ${ang.toFixed(1)}°${t >= 0 ? `，首次翻转在 t = ${t.toFixed(2)} s` : '，尚未翻转'}`,
          };
        },
      },
      {
        id: 'stable',
        title: '稳定旋转',
        prompt: '绕最大惯量轴（主轴 3）旋转 20 秒，章动角（ω 与 L 的夹角）变化小于 5°。',
        hint: '把初始转轴选为"主轴 3（最大惯量）"，关闭重力矩与阻尼，偏角 ε 取 0.5°~2°；运行 20 秒。',
        explain: '绕最大惯量轴旋转是稳定平衡：横向扰动做简谐振荡而不增长，ω 端点绕 L 画出一条小闭合曲线（极迹），章动角始终很小。绕最小惯量轴同样稳定，只有中间轴不稳定。',
        check: (e) => {
          const ok = e.params.axis === 2 && !e.params.gravity && e.params.damp === 0;
          const span = (e.state[I_NUTMAX] - e.state[I_NUTMIN]) / DEG;
          const done = ok && e.time >= 20 && span < 5;
          return {
            done,
            progress: Math.min(1, e.time / 20) * (ok ? 1 : 0.3),
            note: ok ? `章动角变化 ${span.toFixed(2)}°（已运行 ${e.time.toFixed(1)} s）` : '请把初始转轴选为"主轴 3（最大惯量）"，并关闭重力矩与阻尼',
          };
        },
      },
      {
        id: 'conserve',
        title: '角动量守恒',
        prompt: '自由转动（无重力矩、无阻尼）连续运行 30 秒，|L| 与 E 的相对漂移小于 10⁻⁶。',
        hint: '保持阻尼为 0、重力矩关闭；观察右侧"|L| 相对漂移"与"E 相对漂移"两个读数。',
        explain: '无力矩时角动量 L 与转动动能 E 严格守恒。数值积分会带来微小误差：RK4 的全局误差 ∝ h⁴。本实验步长 0.25 ms，30 秒内相对漂移约 10⁻¹²，远小于 10⁻⁶。注意 ω 本身并不守恒——它在本体中摆动，在空间中绕 L 进动。',
        check: (e) => {
          const ok = !e.params.gravity && e.params.damp === 0;
          const d = Math.max(e.state[I_DRIFT_E], e.state[I_DRIFT_L]);
          const done = ok && e.time >= 30 && d < 1e-6;
          return {
            done,
            progress: Math.min(1, e.time / 30) * (ok ? 1 : 0.3),
            note: ok ? `最大相对漂移 ${d.toExponential(1)}（已运行 ${e.time.toFixed(1)} s）` : '需要关闭重力矩与阻尼（自由转动）',
          };
        },
      },
      {
        id: 'precession',
        title: '重陀螺进动',
        prompt: '开启重力矩（对称转子），让陀螺运行 6 秒以上，实测进动角速度与 Mgl/(I₃ω₃) 的偏差小于 10%。',
        hint: '点击"重陀螺进动"预设，或：形状选"对称转子"、打开重力矩、初始转轴选主轴 3、角速度 100 rad/s 以上、初始倾角 20°。',
        explain: '高速自旋的陀螺：重力矩 τ = Mgl sinθ 垂直于角动量 L，只改变 L 的方向而不改变其大小，于是 L（也就是对称轴）绕竖直方向匀速进动，角速度 Ω = Mgl/(I₃ω₃)。若初始没有进动角速度，陀螺在进动的同时还会叠加小幅章动。',
        check: (e) => {
          const su = e.setup;
          const ok = e.params.gravity && e.params.damp === 0 && e.params.shape === 2 && su.symAxis >= 0;
          if (!ok) return { done: false, progress: 0, note: '请使用"对称转子"、开启重力矩并关闭阻尼' };
          const w3 = e.state[su.symAxis];
          const th = P.precessionRate(e.p, Math.abs(w3) > 1e-6 ? w3 : 1e-6, su.symAxis);
          const rate = e.state[I_PRECRATE];
          const dev = Math.abs(th) > 1e-9 ? Math.abs(rate - th) / Math.abs(th) : 1;
          const done = e.time >= 6 && dev < 0.1;
          return {
            done,
            progress: Math.min(1, e.time / 6),
            note: `实测 Ω = ${rate.toFixed(3)} rad/s，理论 ${th.toFixed(3)} rad/s，偏差 ${(dev * 100).toFixed(1)}%`,
          };
        },
      },
      {
        id: 'count',
        title: '数一数翻转次数',
        prompt: '在中间轴定理的条件下连续运行，累计观察到 6 次以上 180° 翻转。',
        hint: '保持"主轴 2"旋转，把时间倍率调到 2× 加快观察；每次翻转都会让中间轴与初始方向的夹角从 0° 跳到 180°。',
        explain: '翻转是周期性的：ω 在本体中沿极迹绕行一周，回到中间轴附近时完成一次 180° 翻转。翻转周期约为 π/λ，其中 λ = ω₂√((I₃−I₂)(I₂−I₁)/(I₁I₃))——角速度越大、三个主惯量差别越悬殊，翻转越快。',
        check: (e) => {
          if (!e.triaxial) return { done: false, progress: 0, note: '对称体没有中间轴翻转' };
          const n = e.state[I_FLIPS];
          return { done: n >= 6, progress: Math.min(1, n / 6), note: `已翻转 ${n} 次` };
        },
      },
    ];
  }

  defineKnowledge() {
    return [
      {
        title: '欧拉方程：刚体为什么这样转',
        html: `刚体绕定点的转动用<b>欧拉方程</b>描述（本体系、主轴系）：
        <div class="formula">I₁ω̇₁ = (I₂ − I₃)ω₂ω₃ + τ₁</div>
        <div class="formula">I₂ω̇₂ = (I₃ − I₁)ω₃ω₁ + τ₂</div>
        <div class="formula">I₃ω̇₃ = (I₁ − I₂)ω₁ω₂ + τ₃</div>
        姿态用四元数 q 演化：<div class="formula">q̇ = ½ q ⊗ (0, ω_b)</div>
        无力矩时 <b>L 与 E 守恒</b>，但角速度 ω 并不守恒：它在本体系中沿极迹运动，在空间中绕 L 进动。本实验用 RK4 固定步长 0.25 ms 积分，每步归一化四元数。`,
      },
      {
        title: '中间轴定理（贾尼别科夫效应）',
        html: `三个主惯量 I₁ &lt; I₂ &lt; I₃。绕主轴旋转时，横向微扰的线性化方程为
        <div class="formula">ω̈⊥ = −λ² ω⊥，λ² = ω²·(I₃ − I₂)(I₂ − I₁)/(I₁I₃)·(±1)</div>
        绕<b>最大</b>或<b>最小</b>惯量轴：λ² 为负 → 振荡，<b>稳定</b>；绕<b>中间</b>惯量轴：λ² 为正 → 指数增长，<b>不稳定</b>。
        因此绕中间轴旋转的刚体会周期性翻转 180°——1985 年苏联宇航员贾尼别科夫在礼炮七号上用翼形螺母演示了这一现象（"网球拍定理"）。`,
      },
      {
        title: '潘索构造：转动的几何图像',
        html: `把刚体的角速度矢量 ω 画在<b>惯量椭球</b> x·I·x = 2E 上，则：
        <div class="formula">ω 端点处椭球的法线 = Iω = L</div>
        由于 L 与 E 都守恒，ω 端点处的切平面是一个<b>不动的平面</b>（不变平面，垂直于 L）。于是椭球在平面上<b>纯滚动</b>：
        <div class="formula">椭球上的迹线 = 极迹 polhode（固连于刚体）</div>
        <div class="formula">平面上的迹线 = 空间迹线 herpolhode（实验室系）</div>
        中间轴附近的极迹是穿过 ±e₂ 的"∞"形曲线，这正是翻转的几何来源。`,
      },
      {
        title: '重陀螺进动',
        html: `对称陀螺（I₁ = I₂）绕定点转动、质心在对称轴上距支点 l 处时，重力矩为
        <div class="formula">τ = M g l sinθ，方向垂直于 L</div>
        力矩只改变 L 的<b>方向</b>而不改变其大小，于是对称轴绕竖直方向进动：
        <div class="formula">Ω ≈ M g l / (I₃ω₃)</div>
        自旋越快（ω₃ 越大），进动越慢——这就是陀螺"站得住"的原因。若释放时没有进动角速度，还会叠加频率约 L/I₁ 的小章动。`,
      },
      {
        title: '守恒量与数值精度',
        html: `自由转动有两个守恒量：角动量 <b>L = R·Iω_b</b>（实验室系中恒定不动）与动能 <b>E = ½ω·Iω</b>。
        由此可得恒等式 <div class="formula">ω · L = 2E</div>
        右侧"能量与 |L|"图应是两条水平线；读数中的相对漂移反映数值积分精度（RK4，步长 0.25 ms 时约 10⁻¹²）。注意阻尼开启后 E 与 |L| 都会衰减。`,
      },
    ];
  }

  defineExtensions() {
    return [
      { q: '为什么绕中间轴旋转会翻转，而绕另外两个轴不会？', a: '关键在于陀螺力矩项 (I₂−I₃)ω₂ω₃ 的符号。绕中间轴时，横向扰动引起的力矩与扰动"同相"，不断把扰动放大（指数增长）；绕最大或最小轴时力矩与扰动反相，形成回复力（振荡）。这与"最大/最小势能位置稳定、鞍点不稳定"是同一个数学结构。' },
      { q: '角速度 ω 守恒吗？为什么 ω 箭头在摆动？', a: '不守恒。守恒的是角动量 L = Iω（本体系里 I 是张量，会把 ω"折"一下）。只有绕主轴旋转时 ω 才与 L 平行并保持不变；一般情况下 ω 在本体中沿极迹运动，在空间中绕 L 进动，所以看起来在摆动。' },
      { q: '翻转周期由什么决定？', a: '翻转周期约为 T ≈ π/λ，λ = ω₂√((I₃−I₂)(I₂−I₁)/(I₁I₃))。角速度越大翻转越快；三个主惯量越悬殊（例如细长的杆或薄板）翻转越快。把角速度调大 2 倍，翻转也快约 2 倍。' },
      { q: '为什么高速陀螺不会倒下？', a: '重力矩垂直于角动量，只改变 L 的方向而不改变大小，于是 L 只能绕竖直轴转动——这就是进动。进动角速度 Ω = Mgl/(I₃ω₃)：自旋越快，进动越慢，陀螺"站"得越稳。若自旋太慢（不满足 L² ≫ 4I₁Mgl），陀螺就会失去稳定而倒下。' },
      { q: '潘索构造里的"不变平面"为什么不动？', a: '因为它的法线方向是 L（守恒），而它到椭球中心的距离是 2E/|L|（也守恒）。所以这个平面在实验室系中既不平移也不转动，椭球只能在其上纯滚动。ω 端点同时在椭球上画出极迹、在平面上画出空间迹线。' },
    ];
  }

  defineGraphs() {
    return [
      new LinePlot({
        title: '本体系角速度分量（翻转表现为分量变号）',
        window: 12,
        yLabel: 'rad/s',
        xLabel: 't (s)',
        height: 150,
        series: [
          { label: 'ω₁', color: PALETTE.green, get: (e) => e.state[0] },
          { label: 'ω₂', color: PALETTE.magenta, get: (e) => e.state[1] },
          { label: 'ω₃', color: PALETTE.white, get: (e) => e.state[2] },
        ],
      }),
      new LinePlot({
        title: '动能 E 与角动量 |L|（应为水平线）',
        window: 20,
        yLabel: 'J / kg·m²·s⁻¹',
        xLabel: 't (s)',
        height: 150,
        series: [
          { label: 'E', color: PALETTE.cyan, get: (e) => P.energy(e.state, 0, e.p) },
          {
            label: '|L|',
            color: PALETTE.amber,
            get: (e) => {
              const b = P.angularMomentumBody(e.state, 0, e.p, _f3b);
              return Math.hypot(b[0], b[1], b[2]);
            },
          },
        ],
      }),
      new LinePlot({
        title: 'ω 与 L 的夹角（章动角）',
        window: 20,
        yLabel: '°',
        xLabel: 't (s)',
        height: 140,
        series: [{ label: 'θ', color: PALETTE.violet, get: (e) => P.nutation(e.state, 0, e.p) / DEG }],
      }),
      new LinePlot({
        title: '中间轴与初始方向的夹角（绕中间轴旋转时有效）',
        window: 20,
        yLabel: '°',
        xLabel: 't (s)',
        height: 140,
        series: [{ label: '翻转角', color: PALETTE.teal, get: (e) => e.flipAngle(true) / DEG }],
      }),
      new PhasePlot({
        title: '极迹相图 ω₂ – ω₃',
        xLabel: 'ω₂ (rad/s)',
        yLabel: 'ω₃ (rad/s)',
        trail: 1200,
        height: 180,
        series: [{ label: 'ω', color: PALETTE.amber, x: (e) => e.state[1], y: (e) => e.state[2] }],
      }),
      new PhasePlot({
        title: '极迹相图 ω₁ – ω₂',
        xLabel: 'ω₁ (rad/s)',
        yLabel: 'ω₂ (rad/s)',
        trail: 1200,
        height: 180,
        series: [{ label: 'ω', color: PALETTE.green, x: (e) => e.state[0], y: (e) => e.state[1] }],
      }),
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
    this.allocState(N_STATE);
    this._matFlip = mat.std({ color: 0x2b6fe0, metalness: 0.85, roughness: 0.36 }); // 蓝阳极氧化（标记面）
    this._matMark = mat.plasticRed;
    this._axisMats = C_AXIS.map((c) => mat.glow(c, 1.5));

    this._buildChamber();

    // 刚体（主轴系）与形状系
    this.bodyGroup = new THREE.Group();
    this.bodyGroup.position.copy(CENTER);
    this.root.add(this.bodyGroup);

    // 惯量椭球（固连于刚体）
    this.ellipsoid = new THREE.Mesh(new THREE.SphereGeometry(1, 56, 40), holoMaterial({ color: 0x6fe6ff, opacity: 0.42, rim: 1.5, scan: 0.22, speed: 2.2 }));
    this.ellipsoid.renderOrder = 1;
    this.bodyGroup.add(this.ellipsoid);

    // 极迹（固连于刚体）与空间迹线（实验室系）
    this.trailPol = new Trail({ max: 560, color: 0xff6fb5, width: 2.1, opacity: 0.9, minStep: 1e-5 });
    this.bodyGroup.add(this.trailPol.line);
    this.trailHerp = new Trail({ max: 1600, color: 0x6fe6ff, width: 2.3, fade: true, minStep: 0.0015 });
    this.root.add(this.trailHerp.line);

    // 不变平面（垂直于 L，与椭球相切于 ω 端点）
    this.planeGroup = new THREE.Group();
    const discMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0x2f9fd8).multiplyScalar(0.5), transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    const disc = new THREE.Mesh(new THREE.CircleGeometry(0.31, 72).rotateX(-Math.PI / 2), discMat);
    disc.renderOrder = 1;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.31, 0.0018, 10, 120).rotateX(Math.PI / 2), mat.glowCyan);
    this.planeGroup.add(disc, ring);
    this.root.add(this.planeGroup);

    // 矢量箭头：L（青）、ω（琥珀）、角加速度（紫）
    this.arrowL = new VectorArrow({ color: C_L, radius: 0.005, headLength: 0.05, headRadius: 0.015 });
    this.arrowW = new VectorArrow({ color: C_W, radius: 0.005, headLength: 0.05, headRadius: 0.015 });
    this.arrowA = new VectorArrow({ color: C_A, radius: 0.004, headLength: 0.04, headRadius: 0.012 });
    this.root.add(this.arrowL.group, this.arrowW.group, this.arrowA.group);

    // 空间标签（≤6）
    const L = this.ctx.labels;
    const world = (v) => _w.copy(v).add(this.root.position);
    this.labL = L.add({ text: () => 'L', position: () => world(this._pL), color: 'cyan', cls: 'plain', offset: [0, -6] });
    this.labW = L.add({ text: () => `ω = ${fmtNum(Math.hypot(this.state[0], this.state[1], this.state[2]), 3)} rad/s`, position: () => world(this._pW), color: 'amber', cls: 'plain', offset: [0, -6] });
    this.labFlip = L.add({ text: () => (this.triaxial ? `翻转 ${this.state[I_FLIPS]} 次` : '对称体 · 无翻转'), position: () => world(_v.set(0, 0.84, 0)), color: 'white', cls: 'plain', offset: [0, -6] });
    this.labAxis = [0, 1, 2].map((j) => L.add({ text: () => AXIS_NAME[j], position: () => world(this._axisWorld[j]), color: LABEL_COLOR[j], cls: 'plain', offset: [0, -4] }));
    this._labels = [this.labL, this.labW, this.labFlip, ...this.labAxis];

    // 拖拽 ω 端点：设置初始角速度的大小与方向
    this.wHandle = new THREE.Mesh(new THREE.SphereGeometry(0.045, 12, 8), new THREE.MeshBasicMaterial({ visible: false }));
    this.root.add(this.wHandle);
    const plane = new THREE.Plane();
    const centerW = new THREE.Vector3();
    this.ctx.drag.add(this.wHandle, {
      // 过刚体中心且朝向相机的平面（世界坐标）
      plane: () => {
        centerW.copy(CENTER).add(this.root.position);
        this.ctx.camera.getWorldDirection(_n);
        return plane.setFromNormalAndCoplanarPoint(_n, centerW);
      },
      keepOffset: false,
      onStart: () => {
        this._wasPaused = this.ctx.app.sim.paused;
        this.ctx.app.sim.paused = true;
      },
      onDrag: (pt) => this._dragOmega(pt),
      onEnd: () => {
        this.ctx.app.sim.paused = this._wasPaused;
        this.ctx.app.ui.syncTransport();
      },
      onHover: (on) => this.arrowW.setColor(on ? 0xffffff : C_W, on ? 2.2 : 1.7),
    });

    this._applyShape();
  }

  /** 真空腔：底座、法兰、玻璃球罩、励磁线圈、支点支架 */
  _buildChamber() {
    const { mat } = this.ctx;
    const base = this._mesh(new THREE.CylinderGeometry(0.37, 0.39, 0.05, 72), mat.blackAnodized);
    base.position.y = 0.025;
    const collar = this._mesh(new THREE.CylinderGeometry(0.325, 0.3, 0.09, 72), mat.darkMetal);
    collar.position.y = 0.095;
    const flange = this._mesh(new THREE.TorusGeometry(0.325, 0.013, 16, 96).rotateX(Math.PI / 2), mat.steel);
    flange.position.y = 0.14;
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const b = this._mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.012, 6), mat.steel);
      b.position.set(0.325 * Math.cos(a), 0.146, 0.325 * Math.sin(a));
    }
    // 玻璃球罩（单面、低反射，避免遮挡腔内刚体）
    const domeGlass = mat.glass.clone();
    domeGlass.userData.shared = false;
    domeGlass.opacity = 0.06;
    domeGlass.envMapIntensity = 0.5;
    domeGlass.side = THREE.FrontSide;
    const glass = new THREE.Mesh(new THREE.SphereGeometry(0.44, 64, 48), domeGlass);
    glass.position.copy(CENTER);
    glass.renderOrder = 5;
    this.root.add(glass);
    // 励磁线圈（铜色 torus）与支架
    const coilGeo = new THREE.TorusGeometry(0.17, 0.03, 20, 72).rotateX(Math.PI / 2);
    const coilB = this._mesh(coilGeo, mat.copper);
    coilB.position.y = 0.2;
    const coilT = this._mesh(coilGeo, mat.copper);
    coilT.position.y = 0.7;
    const postGeo = new THREE.CylinderGeometry(0.005, 0.005, 0.56, 12);
    const spokeGeo = new THREE.CylinderGeometry(0.004, 0.004, 0.1, 10).rotateZ(Math.PI / 2);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + 0.5;
      const post = this._mesh(postGeo, mat.steel);
      post.position.set(0.27 * Math.cos(a), 0.42, 0.27 * Math.sin(a));
      for (const y of [0.2, 0.7]) {
        const spoke = this._mesh(spokeGeo, mat.steel);
        spoke.position.set(0.22 * Math.cos(a), y, 0.22 * Math.sin(a));
        spoke.rotation.y = -a;
      }
    }
    // 支点支架（仅重力矩模式显示）：立杆 + 轴承
    this.stand = new THREE.Group();
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.008, 0.3, 20), mat.steel);
    rod.position.y = 0.3;
    rod.castShadow = true;
    const bearing = new THREE.Mesh(new THREE.SphereGeometry(0.014, 24, 16), mat.chrome);
    bearing.position.y = 0.45;
    bearing.castShadow = true;
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.045, 0.03, 28), mat.darkMetal);
    foot.position.y = 0.155;
    this.stand.add(rod, bearing, foot);
    this.root.add(this.stand);
  }

  /** 依形状与重力矩模式重建刚体网格，并更新转动惯量 */
  _applyShape() {
    const key = P.SHAPE_KEYS[this.params.shape] || 'book';
    this._builtKey = key;
    this._builtGrav = !!this.params.gravity;
    this.setup = P.setupOf(key, { grav: !!this.params.gravity });
    this.triaxial = this.setup.triaxial;
    if (this.stand) this.stand.visible = !!this.params.gravity;

    const su = this.setup;
    const { mat } = this.ctx;
    if (this.shapeGroup) {
      this.bodyGroup.remove(this.shapeGroup);
      this.shapeGroup.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
      });
    }
    const g = (this.shapeGroup = new THREE.Group());
    this.bodyGroup.add(g);
    // 形状系 → 主轴系：v主轴 = Rᵀ v形状
    const R = su.R;
    const m = new THREE.Matrix4().set(R[0], R[3], R[6], 0, R[1], R[4], R[7], 0, R[2], R[5], R[8], 0, 0, 0, 0, 1);
    g.quaternion.setFromRotationMatrix(m);
    g.position.set(-su.originP[0], -su.originP[1], -su.originP[2]);

    for (const part of su.shape.parts) {
      const material = mat[part.mat] || mat.aluminum;
      let mesh;
      if (part.kind === 'box') {
        const [a, b, c] = part.size;
        // BoxGeometry 的 6 个面依次为 +x −x +y −y +z −z：把 −z 面换成蓝色，翻转一目了然
        mesh = new THREE.Mesh(new THREE.BoxGeometry(a, b, c), [material, material, material, material, material, this._matFlip]);
      } else if (part.kind === 'cyl') {
        const geo = new THREE.CylinderGeometry(part.r, part.r, part.len, 40);
        if (part.axis === 0) geo.rotateZ(Math.PI / 2);
        else if (part.axis === 2) geo.rotateX(Math.PI / 2);
        mesh = new THREE.Mesh(geo, material);
      } else {
        mesh = new THREE.Mesh(new THREE.SphereGeometry(part.r, 40, 28), material);
      }
      mesh.position.set(part.pos[0], part.pos[1], part.pos[2]);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      g.add(mesh);
    }
    this._decorate(g, su.key);

    // 三个主轴标记杆（沿形状系坐标轴，颜色对应主轴序号）
    su.shape.marks.forEach((mk, k) => {
      const len = mk[1] - mk[0];
      const mid = (mk[0] + mk[1]) / 2;
      const geo = new THREE.CylinderGeometry(0.0024, 0.0024, len, 10);
      if (k === 0) geo.rotateZ(Math.PI / 2);
      else if (k === 2) geo.rotateX(Math.PI / 2);
      // 该形状轴对应的主轴序号：R 的第 k 行中绝对值最大的分量
      let j = 0;
      for (let t = 1; t < 3; t++) if (Math.abs(R[k * 3 + t]) > Math.abs(R[k * 3 + j])) j = t;
      const rod = new THREE.Mesh(geo, this._axisMats[j]);
      rod.position.set(k === 0 ? mid : 0, k === 1 ? mid : 0, k === 2 ? mid : 0);
      g.add(rod);
      // 标签锚点（主轴系）：沿主轴方向取标记杆远端
      const sgn = R[k * 3 + j] >= 0 ? 1 : -1;
      const end = sgn > 0 ? mk[1] : mk[0];
      const ps = [0, 0, 0];
      ps[k] = end;
      const pp = P.toPrincipal(R, ps);
      this._axisAnchors[j].set(pp[0] - su.originP[0], pp[1] - su.originP[1], pp[2] - su.originP[2]);
    });

    // 惯量椭球：半轴 ∝ 1/√I，最大半轴取 ELL
    const k = ELL * Math.sqrt(su.values[0]);
    this.ellipsoid.scale.set(k / Math.sqrt(su.values[0]), k / Math.sqrt(su.values[1]), k / Math.sqrt(su.values[2]));
    this.Imin = su.values[0];
    this._syncPoinsot();
    this._syncVectors();
  }

  /** 刻线与翻转标记 */
  _decorate(g, key) {
    const { mat } = this.ctx;
    const add = (geo, material, x, y, z) => {
      const m = new THREE.Mesh(geo, material);
      m.position.set(x, y, z);
      g.add(m);
      return m;
    };
    if (key === 'book') {
      const z = 0.0254;
      for (const y of [-0.06, 0, 0.06]) add(new THREE.BoxGeometry(0.27, 0.0016, 0.0008), mat.blackAnodized, 0, y, z);
      for (const x of [-0.1, -0.05, 0, 0.05, 0.1]) add(new THREE.BoxGeometry(0.0016, 0.17, 0.0008), mat.blackAnodized, x, 0, z);
      add(new THREE.BoxGeometry(0.034, 0.034, 0.001), this._matMark, 0.118, 0.068, z);
    } else if (key === 'tee') {
      add(new THREE.CylinderGeometry(0.0078, 0.0078, 0.022, 24), this._matMark, 0, 0.212, 0);
      add(new THREE.CylinderGeometry(0.0078, 0.0078, 0.012, 24), this._matMark, 0, 0.03, 0);
    } else {
      add(new THREE.BoxGeometry(0.128, 0.012, 0.0152), this._matMark, 0, 0, 0);
      add(new THREE.BoxGeometry(0.012, 0.128, 0.0152), this._matMark, 0, 0, 0);
    }
  }

  _syncVectors() {
    const v = this.show.vectors;
    if (!this.arrowL) return;
    this.arrowL.setVisible(v);
    this.arrowW.setVisible(v);
    this.arrowA.setVisible(v && !!this.params.accel);
  }

  _syncPoinsot() {
    const free = !this.params.gravity;
    const tr = this.show.trails;
    if (this.ellipsoid) this.ellipsoid.visible = !!this.params.ellipsoid;
    if (this.planeGroup) this.planeGroup.visible = free && !!this.params.plane;
    if (this.trailPol) this.trailPol.setVisible(tr && free && !!this.params.polhode);
    if (this.trailHerp) this.trailHerp.setVisible(tr && free && !!this.params.polhode);
  }

  // ------------------------------------------------------------------ 物理
  _azimuth(s) {
    const sym = this.setup.symAxis;
    if (sym < 0) return 0;
    const a = P.axisLab(s, 0, sym, _f3c);
    return Math.atan2(a[0], a[2]);
  }

  _initState() {
    const q = this.params;
    // 预设等直接改写参数时，也要保证刚体与转动惯量已按当前形状/重力矩重建
    const key = P.SHAPE_KEYS[q.shape] || 'book';
    const grav = !!q.gravity;
    if (!this.setup || this._builtKey !== key || this._builtGrav !== grav) this._applyShape();
    const su = this.setup;
    const s = this.state;
    Object.assign(this.p, {
      I1: su.values[0],
      I2: su.values[1],
      I3: su.values[2],
      M: su.mass,
      g: 9.81,
      dx: su.d[0],
      dy: su.d[1],
      dz: su.d[2],
      damp: q.damp,
      grav: !!q.gravity,
    });
    this.p.l = su.l;
    this.Imin = su.values[0];

    // 初始角速度（本体系）
    const W = q.omega;
    const d = [0, 0, 0];
    if (q.axis < 3) {
      const other = q.axis === 2 ? 1 : 2; // 偏角朝相邻主轴倾斜
      const e = q.eps * DEG;
      d[q.axis] = Math.cos(e);
      d[other] = Math.sin(e);
    } else {
      const th = q.theta * DEG;
      const ph = q.phi * DEG;
      d[0] = Math.cos(th);
      d[1] = Math.sin(th) * Math.cos(ph);
      d[2] = Math.sin(th) * Math.sin(ph);
    }
    s[I_W] = d[0] * W;
    s[I_W + 1] = d[1] * W;
    s[I_W + 2] = d[2] * W;

    // 初始姿态：形状的 up 方向指向竖直，再按初始倾角倾斜
    const q0 = P.initialQuat(su.upP, q.tilt * DEG);
    s[I_Q] = q0[0];
    s[I_Q + 1] = q0[1];
    s[I_Q + 2] = q0[2];
    s[I_Q + 3] = q0[3];
    this._q0.set(q0[1], q0[2], q0[3], q0[0]);

    // 诊断量
    const E = P.energy(s, 0, this.p);
    const Lb = P.angularMomentumBody(s, 0, this.p, _f3);
    const Lmag = Math.hypot(Lb[0], Lb[1], Lb[2]);
    s[I_E0] = E;
    s[I_L0] = Lmag;
    const a = P.axisLab(s, 0, 1, _f3);
    s[I_AX0] = a[0];
    s[I_AX0 + 1] = a[1];
    s[I_AX0 + 2] = a[2];
    const nut = P.nutation(s, 0, this.p);
    s[I_NUTMIN] = nut;
    s[I_NUTMAX] = nut;
    s[I_FLIPS] = 0;
    s[I_MAXFLIP] = 0;
    s[I_SIDE] = 0;
    s[I_FLIPT] = -1;
    s[I_DRIFT_E] = 0;
    s[I_DRIFT_L] = 0;
    s[I_PREC] = 0;
    s[I_PRECPREV] = this._azimuth(s);
    s[I_PRECREF] = 0;
    s[I_PRECREFT] = 0;
    s[I_PRECRATE] = 0;

    // 显示比例
    this.kL = Lmag > 1e-9 ? L_LEN / Lmag : 1;
    this.kA = ELL * Math.sqrt(this.Imin) / (Math.sqrt(Math.max(2 * E, 1e-12)) * Math.max(W, 1e-6));
    this._polT = -1;
  }

  _afterReset() {
    this.trailHerp?.reset();
    this.trailPol?.reset();
    this._updatePolhode();
    this._syncPoinsot();
    this._syncVectors();
  }

  _afterRestore() {
    this._afterReset();
  }

  _step(h) {
    const s = this.state;
    const p = this.p;
    P.step(s, I_W, h, p);

    const w1 = s[I_W];
    const w2 = s[I_W + 1];
    const w3 = s[I_W + 2];
    const wmag = Math.hypot(w1, w2, w3);
    // 高速旋转时的"呼呼"声：角速度越大音调越高、越响
    const wk = Math.min(1, wmag / 30);
    this.ctx.audio?.hum?.('rigid', { freq: 45 + 90 * wk, gain: 0.004 + 0.02 * wk });
    const L1 = p.I1 * w1;
    const L2 = p.I2 * w2;
    const L3 = p.I3 * w3;
    const Lmag = Math.hypot(L1, L2, L3);
    const E = 0.5 * (p.I1 * w1 * w1 + p.I2 * w2 * w2 + p.I3 * w3 * w3);

    // 守恒量漂移
    const dE = Math.abs((E - s[I_E0]) / (s[I_E0] || 1));
    const dL = Math.abs((Lmag - s[I_L0]) / (s[I_L0] || 1));
    if (dE > s[I_DRIFT_E]) s[I_DRIFT_E] = dE;
    if (dL > s[I_DRIFT_L]) s[I_DRIFT_L] = dL;

    // 章动角极值
    const nut = P.nutation(s, 0, p);
    if (nut < s[I_NUTMIN]) s[I_NUTMIN] = nut;
    if (nut > s[I_NUTMAX]) s[I_NUTMAX] = nut;

    // 中间轴翻转检测（仅三轴不等时才有意义）
    if (this.triaxial) {
      const c = wmag > 1e-12 ? w2 / wmag : 0; // 中间轴与 ω 的夹角余弦
      if (c > 0.7) {
        if (s[I_SIDE] < 0) {
          s[I_FLIPS]++;
          if (s[I_FLIPT] < 0) s[I_FLIPT] = this.time;
        }
        s[I_SIDE] = 1;
      } else if (c < -0.7) {
        if (s[I_SIDE] > 0) {
          s[I_FLIPS]++;
          if (s[I_FLIPT] < 0) s[I_FLIPT] = this.time;
        }
        s[I_SIDE] = -1;
      }
      if (Math.abs(c) > 0.5) {
        const ang = this.flipAngle();
        if (ang > s[I_MAXFLIP]) s[I_MAXFLIP] = ang;
      }
    }

    // 重陀螺进动角速度（对称轴方位角的变化率）
    if (this.params.gravity && this.setup.symAxis >= 0) {
      const az = this._azimuth(s);
      let d = az - s[I_PRECPREV];
      if (d > Math.PI) d -= 2 * Math.PI;
      else if (d < -Math.PI) d += 2 * Math.PI;
      s[I_PREC] += d;
      s[I_PRECPREV] = az;
      const dt = this.time - s[I_PRECREFT];
      if (dt >= 1.5) {
        s[I_PRECRATE] = (s[I_PREC] - s[I_PRECREF]) / dt;
        s[I_PRECREF] = s[I_PREC];
        s[I_PRECREFT] = this.time;
      }
    }
  }

  /**
   * 中间轴在实验室系中的方向与初始方向的夹角（rad）
   * aligned=true 时只在中间轴与 ω 基本对齐（|ω₂|/|ω| > 0.5）时给出数值，否则返回 NaN——
   * 绕最大/最小轴旋转时中间轴只是随刚体自转，不属于"翻转"
   */
  flipAngle(aligned = false) {
    if (!this.triaxial) return aligned ? NaN : 0;
    const s = this.state;
    if (aligned) {
      const w = Math.hypot(s[I_W], s[I_W + 1], s[I_W + 2]);
      if (!(w > 1e-12) || Math.abs(s[I_W + 1]) / w < 0.5) return NaN;
    }
    const a = P.axisLab(s, 0, 1, _f3);
    const d = a[0] * s[I_AX0] + a[1] * s[I_AX0 + 1] + a[2] * s[I_AX0 + 2];
    return Math.acos(d > 1 ? 1 : d < -1 ? -1 : d);
  }

  /** 重新计算极迹（本体迹线） */
  _updatePolhode() {
    const p = this.p;
    const s = this.state;
    const E = P.energy(s, 0, p);
    const Lb = P.angularMomentumBody(s, 0, p, _f3);
    const L2 = Lb[0] * Lb[0] + Lb[1] * Lb[1] + Lb[2] * Lb[2];
    this._polE = E;
    this._polL = Math.sqrt(L2);
    if (!(E > 1e-12) || !this.trailPol) return;
    const pts = P.polhode(p, L2 / (2 * E), 60);
    const k = ELL * Math.sqrt(this.Imin);
    this.trailPol.reset();
    for (let i = 0; i < pts.length; i += 3) this.trailPol._push(pts[i] * k, pts[i + 1] * k, pts[i + 2] * k);
    this.trailPol.update();
  }

  // ------------------------------------------------------------------ 交互
  /** 拖拽 ω 端点：方向取拖拽方向，大小按拖拽距离与当前端点距离之比缩放 */
  _dragOmega(pt) {
    _v.copy(pt).sub(this.root.position).sub(CENTER);
    const len = _v.length();
    if (len < 1e-4) return;
    _v.multiplyScalar(1 / len);
    _q.copy(this._q0).invert(); // 实验室系 → 主轴系（用初始姿态换算）
    _v.applyQuaternion(_q);
    const th = Math.acos(_v.x > 1 ? 1 : _v.x < -1 ? -1 : _v.x);
    const ph = Math.atan2(_v.z, _v.y);
    const W = this.params.omega * (len / Math.max(this._wTipLen, 1e-3));
    this.setParam('axis', 3);
    this.setParam('theta', th / DEG);
    this.setParam('phi', ph / DEG);
    this.setParam('omega', W);
  }

  reverseTime() {
    const s = this.state;
    s[I_W] = -s[I_W];
    s[I_W + 1] = -s[I_W + 1];
    s[I_W + 2] = -s[I_W + 2];
    this.trailHerp?.reset();
    this.ctx.ui.toast('角速度已反向：刚体将沿原路返回（经典力学在时间反演下不变）', 'info', 4200);
  }

  randomize() {
    this._set({
      axis: 3,
      theta: Math.round(20 + Math.random() * 140),
      phi: Math.round(-180 + Math.random() * 360),
      omega: Number((4 + Math.random() * 26).toFixed(1)),
    });
    this.ctx.app.reset();
    this.ctx.ui.refreshParams();
  }

  clearTrails() {
    this.trailHerp?.reset();
  }

  onShowChange(key, v) {
    if (key === 'vectors') this._syncVectors();
    else if (key === 'trails') this._syncPoinsot();
    else if (key === 'labels') for (const l of this._labels) l.setVisible(v);
  }

  // ------------------------------------------------------------------ 画面同步
  sync(alpha, realDt = 1 / 60) {
    const pr = this.prev;
    const p = this.p;
    if (!this.bodyGroup) return;

    // 姿态四元数：最短路径归一化插值
    let qw = this.s(I_Q, alpha);
    let qx = this.s(I_Q + 1, alpha);
    let qy = this.s(I_Q + 2, alpha);
    let qz = this.s(I_Q + 3, alpha);
    if (qw * pr[I_Q] + qx * pr[I_Q + 1] + qy * pr[I_Q + 2] + qz * pr[I_Q + 3] < 0) {
      qw = -qw;
      qx = -qx;
      qy = -qy;
      qz = -qz;
    }
    const n = Math.hypot(qw, qx, qy, qz) || 1;
    _q.set(qx / n, qy / n, qz / n, qw / n);
    this.bodyGroup.quaternion.copy(_q);

    // 角速度与角动量（实验室系）
    const w1 = this.s(I_W, alpha);
    const w2 = this.s(I_W + 1, alpha);
    const w3 = this.s(I_W + 2, alpha);
    const E = 0.5 * (p.I1 * w1 * w1 + p.I2 * w2 * w2 + p.I3 * w3 * w3);
    const kW = (ELL * Math.sqrt(this.Imin)) / Math.sqrt(Math.max(2 * E, 1e-12));
    _wb.set(w1, w2, w3);
    _wl.copy(_wb).applyQuaternion(_q);
    _Lb.set(p.I1 * w1, p.I2 * w2, p.I3 * w3);
    _Ll.copy(_Lb).applyQuaternion(_q);

    // ω 显示矢量：端点落在惯量椭球上
    _tipW.copy(_wl).multiplyScalar(kW);
    this._wTipLen = _tipW.length();
    this._pW.copy(CENTER).add(_tipW);
    // L 显示矢量
    _tipL.copy(_Ll).multiplyScalar(this.kL);
    this._pL.copy(CENTER).add(_tipL);

    this.arrowW.set(CENTER, _tipW);
    this.arrowL.set(CENTER, _tipL);
    this.wHandle.position.copy(this._pW);

    // 角加速度
    if (this.params.accel && this.show.vectors) {
      P.alphaBody(this.state, I_W, p, _f3);
      _v.set(_f3[0], _f3[1], _f3[2]).applyQuaternion(_q).multiplyScalar(this.kA);
      this.arrowA.set(CENTER, _v);
    }

    // 不变平面：垂直于 L，过 ω 端点在 L̂ 上的投影（与椭球相切于 ω 端点）
    const Lmag = _Ll.length();
    if (Lmag > 1e-12) {
      _Lh.copy(_Ll).multiplyScalar(1 / Lmag);
      this.planeGroup.position.copy(CENTER).addScaledVector(_Lh, _tipW.dot(_Lh));
      this.planeGroup.quaternion.setFromUnitVectors(UP, _Lh);
    }

    // 空间迹线：ω 端点在实验室系中的轨迹
    if (this.show.trails && !this.params.gravity && this.params.polhode) {
      this.trailHerp._push(this._pW.x, this._pW.y, this._pW.z);
      this.trailHerp.update();
    }

    // 极迹随能量/角动量变化而更新（有阻尼时）
    if (!this.params.gravity && this.params.polhode && this.time - this._polT > 0.25) {
      this._polT = this.time;
      const Ec = P.energy(this.state, 0, p);
      const Lb = P.angularMomentumBody(this.state, 0, p, _f3);
      const Lc = Math.hypot(Lb[0], Lb[1], Lb[2]);
      if (Math.abs(Ec - this._polE) > 1e-3 * Math.max(this._polE, 1e-12) || Math.abs(Lc - this._polL) > 1e-3 * Math.max(this._polL, 1e-12)) this._updatePolhode();
    }
    this.trailPol.update();

    // 主轴标签锚点（世界坐标）
    for (let j = 0; j < 3; j++) this._axisWorld[j].copy(this._axisAnchors[j]).applyQuaternion(_q).add(CENTER);

    // 全息材质扫描线动画
    if (this.ellipsoid.material.uniforms?.time) this.ellipsoid.material.uniforms.time.value += realDt;
  }

  readouts() {
    const s = this.state;
    const p = this.p;
    const su = this.setup;
    const E = P.energy(s, 0, p);
    const Lb = P.angularMomentumBody(s, 0, p, _f3);
    const Lmag = Math.hypot(Lb[0], Lb[1], Lb[2]);
    const wmag = Math.hypot(s[I_W], s[I_W + 1], s[I_W + 2]);
    const nut = P.nutation(s, 0, p);
    const grav = !!this.params.gravity;
    const dE = s[I_DRIFT_E];
    const dL = s[I_DRIFT_L];
    const conserve = !grav && this.params.damp === 0;
    const driftTone = !conserve ? 'warn' : dE < 1e-6 && dL < 1e-6 ? 'good' : 'warn';
    const driftLabel = conserve ? '相对漂移' : '相对变化';
    const sym = su.symAxis;
    const fa = this.flipAngle(true);
    const out = [
      { label: '角速度 |ω|', value: fmtNum(wmag, 4), unit: 'rad/s', tone: 'b' },
      { label: '角动量 |L|', value: fmtNum(Lmag, 4), unit: 'kg·m²/s' },
      { label: '转动动能 E', value: fmtNum(E, 4), unit: 'J' },
      { label: 'ω 与 L 的夹角', value: (nut / DEG).toFixed(2), unit: '°' },
      { label: '主惯量 I₁', value: sciHtml(su.values[0], 4), unit: 'kg·m²', html: true },
      { label: '主惯量 I₂', value: sciHtml(su.values[1], 4), unit: 'kg·m²', html: true },
      { label: '主惯量 I₃', value: sciHtml(su.values[2], 4), unit: 'kg·m²', html: true },
      { label: `|L| ${driftLabel}`, value: sciHtml(dL, 1), unit: '', html: true, tone: driftTone },
      { label: `E ${driftLabel}`, value: sciHtml(dE, 1), unit: '', html: true, tone: driftTone },
      { label: '中间轴翻转次数', value: this.triaxial ? String(s[I_FLIPS]) : '—', unit: '次' },
      { label: '中间轴与初始方向夹角', value: Number.isFinite(fa) ? (fa / DEG).toFixed(1) : '—', unit: '°' },
    ];
    if (grav && sym >= 0) {
      out.push({ label: '进动角速度 Ω（实测）', value: s[I_PRECRATE] !== 0 ? fmtNum(s[I_PRECRATE], 3) : '—', unit: 'rad/s', tone: 'b' });
      if (su.symmetric) {
        const th = P.precessionRate(p, Math.abs(s[I_W + sym]) > 1e-6 ? s[I_W + sym] : 1e-6, sym);
        out.push({ label: '理论值 Mgl/(I₃ω₃)', value: fmtNum(th, 3), unit: 'rad/s' });
      }
    } else {
      out.push({ label: '进动角速度 Ω', value: '—', unit: 'rad/s' });
    }
    return out;
  }

  series() {
    const s = this.state;
    const p = this.p;
    const w = P.omegaLab(s, I_W, _f3);
    const L = P.angularMomentum(s, I_W, p, _f3b);
    return {
      w1: s[I_W],
      w2: s[I_W + 1],
      w3: s[I_W + 2],
      wx: w[0],
      wy: w[1],
      wz: w[2],
      Lx: L[0],
      Ly: L[1],
      Lz: L[2],
      E: P.energy(s, 0, p),
      nut: P.nutation(s, 0, p),
      flip: this.flipAngle(),
      flips: s[I_FLIPS],
      prec: s[I_PREC],
    };
  }
}

export function create(ctx) {
  return new RigidExperiment(ctx);
}
