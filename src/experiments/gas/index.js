// ============================================================================
// 实验 · 气体动理论
// 传统教具难以展示：分子热运动的微观图像、麦克斯韦速率分布、压强的微观起源、布朗运动
// ============================================================================
import * as THREE from 'three';
import { Experiment, sci, sciHtml } from '../../core/experiment.js';
import { LinePlot, CustomPlot, PALETTE, niceTicks } from '../../core/plotting.js';
import { VectorArrow, Trail } from '../../core/interact.js';
import { drawnTexture } from '../../core/textures.js';
import { LAB } from '../../core/environment.js';
import { tubeCable } from '../../core/props.js';
import { K_BOLTZMANN } from '../../physics/em.js';
import * as P from './physics.js';

export const meta = {
  id: 'gas',
  name: '气体动理论',
  en: 'KINETIC THEORY OF GASES',
  tagline: '分子热运动、速率分布与压强的微观起源',
};

const BOX = [0.36, 0.3, 0.36]; // 容器内尺寸（米）
const R = 0.006; // 分子示意半径
const BOX_Y0 = 0.12; // 容器底面离台面高度
const MAXN = 600;
const BINS = 30;
const GASES = [
  { value: 'he', label: '氦 He（4 u）', mass: 4 * P.AMU },
  { value: 'n2', label: '氮气 N₂（28 u）', mass: 28 * P.AMU },
  { value: 'o2', label: '氧气 O₂（32 u）', mass: 32 * P.AMU },
  { value: 'ar', label: '氩 Ar（40 u）', mass: 40 * P.AMU },
];
const BIG_MASS_RATIO = 400; // 布朗粒子质量 / 分子质量
const BIG_RADIUS = 4 * R;
const G_EFF = 6e5; // 沉降预设的等效重力（放大后的示意值，m/s²）

const STOPS = [
  [0, new THREE.Color(0x2a5cff)],
  [0.35, new THREE.Color(0x3fd8ff)],
  [0.65, new THREE.Color(0xf2fbff)],
  [0.85, new THREE.Color(0xffb454)],
  [1.15, new THREE.Color(0xff5a3c)],
];
function speedColor(u, out) {
  if (u <= STOPS[0][0]) return out.copy(STOPS[0][1]);
  for (let i = 1; i < STOPS.length; i++) {
    if (u <= STOPS[i][0]) {
      const a = STOPS[i - 1];
      const b = STOPS[i];
      return out.copy(a[1]).lerp(b[1], (u - a[0]) / (b[0] - a[0]));
    }
  }
  return out.copy(STOPS[STOPS.length - 1][1]);
}

const _m4 = new THREE.Matrix4();
const _c = new THREE.Color();
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _d = new THREE.Vector3();
const COL_A = new THREE.Color(0x4fd8ff);
const COL_B = new THREE.Color(0xff6fb5);

function drawGauge(g, w, h) {
  const cx = w / 2;
  const cy = h / 2;
  g.clearRect(0, 0, w, h);
  g.fillStyle = '#0b1219';
  g.beginPath();
  g.arc(cx, cy, w * 0.48, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = '#9fb4c4';
  g.lineWidth = 4;
  g.stroke();
  g.fillStyle = '#cfe6f2';
  g.strokeStyle = '#cfe6f2';
  g.font = `600 ${Math.round(w * 0.085)}px Bahnschrift, Consolas, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  // 刻度：-120° … +120°
  for (let i = 0; i <= 24; i++) {
    const a = (-120 + i * 10) * (Math.PI / 180) - Math.PI / 2;
    const r0 = w * 0.36;
    const r1 = w * (i % 6 === 0 ? 0.43 : 0.4);
    g.lineWidth = i % 6 === 0 ? 3 : 1.5;
    g.beginPath();
    g.moveTo(cx + r0 * Math.cos(a), cy + r0 * Math.sin(a));
    g.lineTo(cx + r1 * Math.cos(a), cy + r1 * Math.sin(a));
    g.stroke();
    if (i % 6 === 0) g.fillText(String(i / 6), cx + w * 0.29 * Math.cos(a), cy + w * 0.29 * Math.sin(a));
  }
  g.fillStyle = '#6fe6ff';
  g.font = `600 ${Math.round(w * 0.07)}px Bahnschrift, "Microsoft YaHei UI", sans-serif`;
  g.fillText('P / P₀', cx, cy + w * 0.2);
}

export class GasExperiment extends Experiment {
  constructor(ctx) {
    super(ctx);
    Object.assign(this, meta);
    this.physicsDt = 1 / 1000;
    this.historyInterval = 0.25;
    this.sampleInterval = 1 / 60;
    this.camera = { position: [0.6, 1.64, 1.3], target: [0, 1.15, 0] };
    this.activePreset = 'maxwell';
    this.gas = new P.HardSphereGas({ n: 400, mass: 28 * P.AMU, radius: R, box: BOX });
    this.mass = 28 * P.AMU;
    this.hist = new Float64Array(BINS);
    this.histTotal = 0;
    this._sp = new Float64Array(MAXN);
    this._msd = [];
    this._msdT0 = 0;
    this._heatFx = 0;
    this._drag = null;
    this._dragPlane = new THREE.Plane();
    this._labels = [];
    this._arrows = [];
    this.tips = [
      '直接拖拽任意一个分子，可以"扔"出它——拖得越远，初速度越大。',
      '右侧"速率分布"里，柱状图会逐渐贴合麦克斯韦理论曲线。',
      '点击"加热 +50 K"：分子变快、分布变宽、器壁压强增大。',
      '打开"布朗粒子"：大粒子被分子撞得做无规则运动，轨迹用虚线记录。',
      '打开"两种气体"：看两种气体如何从各占半边逐渐混合均匀。',
      '把分子数调到 50：温度的瞬时涨落变得很大——温度是统计量。',
    ];
  }

  // ------------------------------------------------------------------ 参数
  defineParams() {
    return [
      { key: 'N', label: '分子数 N', min: 50, max: MAXN, step: 10, value: 400, group: '气体 · GAS', reset: true },
      { key: 'gas', label: '气体种类', type: 'select', value: 'n2', options: GASES.map((g) => ({ value: g.value, label: g.label })), group: '气体 · GAS', reset: true },
      { key: 'T', label: '温度 T', unit: 'K', min: 50, max: 1000, step: 10, value: 300, group: '气体 · GAS', reset: true, hint: '改变后重新抽样' },
      { key: 'rate', label: '时间流速', unit: 'ms/s', min: 0.2, max: 5, step: 0.1, value: 1, group: '气体 · GAS', hint: '每秒演进的物理时间' },
      { key: 'two', label: '两种气体（扩散）', type: 'toggle', value: false, group: '设置 · SETUP', reset: true, hint: '左半 A、右半 B' },
      { key: 'brown', label: '布朗粒子', type: 'toggle', value: false, group: '设置 · SETUP', reset: true, hint: '质量为分子 400 倍' },
      { key: 'gravity', label: '重力（沉降）', type: 'toggle', value: false, group: '设置 · SETUP', reset: true, hint: '等效重力已放大' },
    ];
  }

  _set(o) {
    for (const [k, v] of Object.entries(o)) this.params[k] = v;
  }

  definePresets() {
    return [
      { id: 'maxwell', name: '麦克斯韦分布', desc: '400 个分子在 300 K 下做弹性碰撞，速率分布逐渐收敛到麦克斯韦理论曲线。', apply: (e) => e._set({ N: 400, gas: 'n2', T: 300, rate: 1, two: false, brown: false, gravity: false }) },
      { id: 'brown', name: '布朗运动', desc: '一个比分子重 400 倍的大粒子被分子不断撞击，做永不停息的无规则运动。', apply: (e) => e._set({ N: 400, gas: 'n2', T: 300, rate: 1, two: false, brown: true, gravity: false }) },
      { id: 'diffuse', name: '扩散', desc: '两种气体起初各占半边，分子热运动使它们逐渐均匀混合。', apply: (e) => e._set({ N: 400, gas: 'n2', T: 300, rate: 1.5, two: true, brown: false, gravity: false }) },
      { id: 'hot', name: '高温 600 K', desc: '温度翻倍：分子平均动能翻倍，速率分布变宽，器壁压强增大。', apply: (e) => e._set({ N: 400, gas: 'n2', T: 600, rate: 1, two: false, brown: false, gravity: false }) },
      { id: 'cold', name: '低温 100 K', desc: '分子运动明显变慢，速率分布变窄，器壁压强减小。', apply: (e) => e._set({ N: 400, gas: 'n2', T: 100, rate: 1, two: false, brown: false, gravity: false }) },
      { id: 'sediment', name: '重力沉降', desc: '打开等效重力：分子数密度随高度按玻尔兹曼分布指数衰减——大气层也是如此。', apply: (e) => e._set({ N: 400, gas: 'n2', T: 300, rate: 1, two: false, brown: false, gravity: true }) },
    ];
  }

  defineActions() {
    return [
      { id: 'heat', label: '加热 +50 K', primary: true, hint: '所有分子速度按比例增大', run: (e) => e.heat(50) },
      { id: 'cool', label: '冷却 −50 K', hint: '所有分子速度按比例减小', run: (e) => e.heat(-50) },
      { id: 'resample', label: '重新抽样速率', run: (e) => e.resample() },
      { id: 'clear', label: '清空统计', run: (e) => e.clearStats() },
    ];
  }

  // ------------------------------------------------------------------ 教学数据
  defineTasks() {
    return [
      {
        id: 'maxwell',
        title: '验证麦克斯韦速率分布',
        prompt: '让 N ≥ 200 的气体运行 20 秒以上，确认速率直方图与麦克斯韦理论曲线的最大偏差小于 12%。',
        hint: '用"麦克斯韦分布"预设，把时间倍率调到 2× 加快统计。偏差会随样本增多而减小。',
        explain: '分子速率服从麦克斯韦分布 f(v) = 4π(m/2πkT)^{3/2}·v²·exp(−mv²/2kT)。它不是对称的钟形：最概然速率 v_p = √(2kT/m)，平均速率 √(8kT/πm)，方均根速率 √(3kT/m)，三者依次增大。',
        check: (e) => {
          const d = e.histDeviation();
          return { done: e.params.N >= 200 && e.time >= 20 && e.histTotal > 20000 && d < 0.12, progress: Math.min(1, e.time / 20), note: `当前最大偏差 ${(d * 100).toFixed(1)}%（样本 ${e.histTotal}）` };
        },
      },
      {
        id: 'ideal',
        title: '验证理想气体状态方程',
        prompt: 'N ≥ 200、运行 8 秒以上，确认器壁压强（由分子撞击器壁的冲量统计得到）与 n·k·T 的偏差小于 10%。',
        hint: '右侧"器壁压强"图中两条线应重合。分子数越多、统计时间越长，偏差越小。',
        explain: '压强的微观本质是分子对器壁的持续撞击：P = 单位时间单位面积上器壁受到的冲量。对理想气体 P = n·k·T，与气体种类无关，只取决于数密度与温度。本模型中分子被放大了约 3×10⁷ 倍，所以压强数值远小于真实气体，但比值 P/(nkT) 应接近 1。',
        check: (e) => {
          const r = e.pressureRatio();
          return { done: e.params.N >= 200 && e.time >= 8 && Math.abs(r - 1) < 0.1, progress: Math.min(1, e.time / 8), note: `P/(n·k·T) = ${r.toFixed(3)}` };
        },
      },
      {
        id: 'equipart',
        title: '能量均分',
        prompt: '运行 8 秒以上，确认 x、y、z 三个方向的平均分子动能彼此相差不到 10%。',
        hint: '温度不变时，三个方向的平均动能都应是 ½kT。',
        explain: '能量均分定理：处于温度 T 的经典系统，每个平动自由度平均分得 ½kT 的动能。三个方向各 ½kT，合计 3/2 kT——这正是 T = 2⟨E_k⟩/(3k) 的来源。',
        check: (e) => {
          const d = e.equipartitionDeviation();
          return { done: e.time >= 8 && d < 0.1, progress: Math.min(1, e.time / 8), note: `三个方向平均动能最大相差 ${(d * 100).toFixed(1)}%` };
        },
      },
      {
        id: 'brown',
        title: '布朗运动',
        prompt: '打开"布朗粒子"，运行 12 秒以上，确认它的均方位移随时间近似线性增长（线性拟合 R² > 0.85）。',
        hint: '右侧"布朗粒子均方位移"图应是一条上升的直线；时间倍率可调到 2×。',
        explain: '布朗粒子每时每刻都受到大量分子的不平衡撞击，从而做无规则运动。爱因斯坦证明：均方位移与时间成正比，⟨r²⟩ = 6Dt（三维）。佩兰正是利用这一关系测出了阿伏伽德罗常量，证实了原子的存在。',
        check: (e) => {
          const r2 = e.msdFit();
          return { done: e.params.brown && e.time >= 12 && e._msd.length >= 6 && r2 > 0.85, progress: e.params.brown ? Math.min(1, e.time / 12) : 0, note: e.params.brown ? `线性拟合 R² = ${r2.toFixed(3)}` : '请先打开"布朗粒子"' };
        },
      },
      {
        id: 'diffuse',
        title: '扩散',
        prompt: '打开"两种气体"，运行到混合度超过 80%。',
        hint: '混合度读数从 0 开始上升；把时间倍率调到 4× 更快。',
        explain: '扩散是分子热运动的宏观表现：两种气体分子各自做无规则运动，净效果是从高浓度区向低浓度区迁移，直到均匀。扩散速率随温度升高而加快。',
        check: (e) => ({ done: e.params.two && e.gas.mixing() > 0.8, progress: e.params.two ? Math.min(1, e.gas.mixing() / 0.8) : 0, note: e.params.two ? `混合度 ${(e.gas.mixing() * 100).toFixed(0)}%` : '请先打开"两种气体"' }),
      },
    ];
  }

  defineKnowledge() {
    return [
      {
        title: '分子热运动与速率分布',
        html: `气体分子做永不停息的无规则运动。平衡态下速率服从<b>麦克斯韦分布</b>：
        <div class="formula">f(v) = 4π·(m/2πkT)<sup>3/2</sup>·v²·exp(−mv²/2kT)</div>
        三种特征速率依次增大：
        <div class="formula">v<sub>p</sub> = √(2kT/m) &lt; v̄ = √(8kT/πm) &lt; v<sub>rms</sub> = √(3kT/m)</div>
        右侧直方图由模拟中所有分子的瞬时速率统计得到，会逐渐贴合理论曲线。`,
      },
      {
        title: '压强的微观解释',
        html: `压强不是"连续的压力"，而是大量分子持续撞击器壁的结果：
        <div class="formula">P = <span class="frac"><span>单位时间器壁受到的冲量</span><span>器壁面积</span></span> = n·k·T</div>
        这就是理想气体状态方程的微观来源。温度升高 → 分子平均动能增大 → 撞击更频繁、更猛烈 → 压强增大。`,
      },
      {
        title: '能量均分定理',
        html: `处于温度 T 的经典系统，每个平动自由度平均分得 <b>½kT</b> 的动能：
        <div class="formula">⟨½mv<sub>x</sub>²⟩ = ⟨½mv<sub>y</sub>²⟩ = ⟨½mv<sub>z</sub>²⟩ = ½kT</div>
        三个方向合计 3/2 kT，因此温度可由平均动能定义：T = 2⟨E<sub>k</sub>⟩/(3k)。`,
      },
      {
        title: '布朗运动',
        html: `1827 年布朗在显微镜下发现花粉颗粒的无规则运动；1905 年爱因斯坦给出定量解释：布朗粒子受到周围分子不平衡的撞击。
        <div class="formula">⟨r²⟩ = 6·D·t　（D 为扩散系数）</div>
        佩兰用实验验证了这一关系并测出阿伏伽德罗常量，证实了原子的客观存在——这是 20 世纪初物理学最漂亮的实验之一。`,
      },
      {
        title: '扩散与沉降',
        html: `扩散：分子热运动使不同气体自发混合均匀，宏观上服从菲克定律。<br>
        重力场中的平衡：分子数密度随高度按<b>玻尔兹曼分布</b>衰减：
        <div class="formula">n(h) = n₀·exp(−mgh/kT)</div>
        标高 H = kT/(mg)。地球大气就是如此：珠穆朗玛峰顶的气压约为地面的三分之一。`,
      },
    ];
  }

  defineExtensions() {
    return [
      { q: '为什么速率分布不是对称的钟形？', a: '因为速率是速度矢量的模。三个分量各自服从高斯分布，取模之后的分布就是麦克斯韦分布：峰值在 v_p = √(2kT/m)，右侧拖着长尾。' },
      { q: '温度升高一倍，分子速度和压强各怎么变？', a: '平均动能翻倍 → 方均根速率变为 √2 ≈ 1.41 倍；体积和分子数不变时压强翻倍（P ∝ T）。点击"加热 +50 K"验证。' },
      { q: '把分子数减少到 50 个，"温度"还有意义吗？', a: '温度是统计量。分子数为 N 时，瞬时"温度"的相对涨落约为 √(2/3N)：N = 400 时约 4%，N = 50 时约 12%，N = 5 时超过 35%。分子越少，温度只能理解为长时间平均值。' },
      { q: '真实气体分子之间有相互作用吗？', a: '有。真实分子之间存在范德华力（近距离排斥、中距离吸引），因此真实气体在高压、低温下会偏离理想气体状态方程。本模型把分子当作硬球，只在碰撞瞬间排斥，是稀薄气体的近似。' },
      { q: '布朗运动违背热力学第二定律吗？', a: '不违背。布朗粒子的无规则运动来自分子热运动的无规性，单个粒子可能"逆着"浓度梯度走，但大量粒子的统计行为总是熵增的。' },
    ];
  }

  defineGraphs() {
    return [
      new CustomPlot({
        title: '速率分布（直方图）与麦克斯韦理论曲线',
        height: 196,
        xLabel: 'v (m/s)',
        yLabel: 'f(v)',
        onSample: (e) => e.sampleSpeeds(),
        // 用普通函数：this 指向绘图对象，才能调用其 _axes 画坐标轴
        draw: function (g, w, h, e) {
          const m = e.mass;
          const T = e.gas.temperature();
          const vr = P.rmsSpeed(m, T);
          const vmax = 3.1 * vr;
          const dv = vmax / BINS;
          const dens = new Float64Array(BINS);
          let dmax = 0;
          for (let b = 0; b < BINS; b++) {
            dens[b] = e.histTotal > 0 ? e.hist[b] / e.histTotal / dv : 0;
            if (dens[b] > dmax) dmax = dens[b];
          }
          const fpeak = P.maxwellSpeed(P.mostProbableSpeed(m, T), m, T);
          const ymax = Math.max(dmax, fpeak) * 1.18 || 1;
          const xr = [0, vmax];
          const yr = [0, ymax];
          const R = this._axes(g, w, h, xr, yr, { xTicks: niceTicks(0, vmax, 5), yTicks: niceTicks(0, ymax, 3) });
          const X = (v) => R.x0 + (R.pw * v) / vmax;
          const Y = (f) => R.y0 + R.ph * (1 - f / ymax);
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          // 直方图
          g.fillStyle = 'rgba(111, 230, 255, 0.34)';
          g.strokeStyle = 'rgba(111, 230, 255, 0.85)';
          g.lineWidth = 1;
          for (let b = 0; b < BINS; b++) {
            const x = X(b * dv);
            const y = Y(dens[b]);
            g.fillRect(x + 0.5, y, R.pw / BINS - 1, R.y0 + R.ph - y);
            g.strokeRect(x + 0.5, y, R.pw / BINS - 1, R.y0 + R.ph - y);
          }
          // 理论曲线
          g.strokeStyle = PALETTE.amber;
          g.lineWidth = 2;
          g.shadowColor = PALETTE.amber;
          g.shadowBlur = 6;
          g.beginPath();
          for (let i = 0; i <= 120; i++) {
            const v = (i / 120) * vmax;
            const y = Y(P.maxwellSpeed(v, m, T));
            if (i === 0) g.moveTo(X(v), y);
            else g.lineTo(X(v), y);
          }
          g.stroke();
          g.restore();
          // 特征速率标记
          g.save();
          g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
          g.textBaseline = 'top';
          g.textAlign = 'center';
          const mark = (v, label, color) => {
            const x = X(v);
            g.strokeStyle = color;
            g.setLineDash([3, 3]);
            g.beginPath();
            g.moveTo(x, R.y0 + 2);
            g.lineTo(x, R.y0 + R.ph);
            g.stroke();
            g.setLineDash([]);
            g.fillStyle = color;
            g.fillText(label, x, R.y0 + 2);
          };
          mark(P.mostProbableSpeed(m, T), 'v_p', PALETTE.green);
          mark(P.meanSpeed(m, T), 'v̄', PALETTE.white);
          mark(vr, 'v_rms', PALETTE.magenta);
          g.restore();
        },
      }),
      new LinePlot({ title: '器壁压强（冲量统计）与 n·k·T', window: 30, yLabel: 'Pa', xLabel: 't (s)', series: [
        { label: '实测 P', color: PALETTE.cyan, get: (e) => e.gas.pressureEma() },
        { label: 'n·k·T', color: PALETTE.amber, get: (e) => P.idealPressure(e.gas.numberDensity(), e.gas.temperature()) },
      ] }),
      new LinePlot({ title: '布朗粒子均方位移 ⟨r²⟩', window: 40, yLabel: 'm²', xLabel: 't (s)', series: [
        { label: '⟨r²⟩', color: PALETTE.magenta, get: (e) => (e.gas.big.active ? e.gas.big.msd : NaN) },
      ] }),
      new LinePlot({ title: '温度（由平均动能得到）', window: 30, yLabel: 'K', xLabel: 't (s)', series: [
        { label: 'T', color: PALETTE.green, get: (e) => e.gas.temperature() },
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
    const [Lx, Ly, Lz] = BOX;
    const y0 = BOX_Y0;

    // 底板、加热环与支脚
    const base = this._mesh(new THREE.BoxGeometry(Lx + 0.08, 0.02, Lz + 0.08), mat.blackAnodized);
    base.position.set(0, y0 - 0.01, 0);
    this.heaterMat = mat.glow(0xff7a2a, 0.5);
    this.heaterMat.userData.shared = false;
    const heater = this._mesh(new THREE.TorusGeometry(0.11, 0.006, 10, 64).rotateX(Math.PI / 2), this.heaterMat, false, false);
    heater.position.set(0, y0 + 0.0005, 0);
    const legGeo = new THREE.CylinderGeometry(0.012, 0.014, y0 - 0.02, 20);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const leg = this._mesh(legGeo, mat.steel);
      leg.position.set(sx * (Lx / 2 + 0.02), (y0 - 0.02) / 2, sz * (Lz / 2 + 0.02));
    }

    // 玻璃容器：四壁 + 顶盖（低反射）
    const glass = mat.glass.clone();
    glass.userData.shared = false;
    glass.opacity = 0.055;
    glass.envMapIntensity = 0.45;
    glass.side = THREE.FrontSide;
    const wallT = 0.004;
    const w1 = this._mesh(new THREE.BoxGeometry(Lx, Ly, wallT), glass, false, false);
    w1.position.set(0, y0 + Ly / 2, Lz / 2 + wallT / 2);
    const w2 = this._mesh(new THREE.BoxGeometry(Lx, Ly, wallT), glass, false, false);
    w2.position.set(0, y0 + Ly / 2, -Lz / 2 - wallT / 2);
    const w3 = this._mesh(new THREE.BoxGeometry(wallT, Ly, Lz), glass, false, false);
    w3.position.set(Lx / 2 + wallT / 2, y0 + Ly / 2, 0);
    const w4 = this._mesh(new THREE.BoxGeometry(wallT, Ly, Lz), glass, false, false);
    w4.position.set(-Lx / 2 - wallT / 2, y0 + Ly / 2, 0);
    const top = this._mesh(new THREE.BoxGeometry(Lx + 2 * wallT, wallT, Lz + 2 * wallT), glass, false, false);
    top.position.set(0, y0 + Ly + wallT / 2, 0);

    // 角柱与上框
    const postGeo = new THREE.BoxGeometry(0.012, Ly + 0.012, 0.012);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const p = this._mesh(postGeo, mat.darkMetal);
      p.position.set(sx * (Lx / 2 + 0.008), y0 + Ly / 2 + 0.004, sz * (Lz / 2 + 0.008));
    }
    const barGeo = new THREE.BoxGeometry(Lx + 0.03, 0.01, 0.012);
    for (const sz of [-1, 1]) {
      const b = this._mesh(barGeo, mat.darkMetal);
      b.position.set(0, y0 + Ly + 0.008, sz * (Lz / 2 + 0.008));
    }

    // 温度计：玻璃管 + 红色液柱（高度随温度变化）
    const tube = this._mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.2, 16), glass, false, false);
    tube.position.set(-Lx / 2 + 0.03, y0 + Ly + 0.09, -Lz / 2 + 0.03);
    const bulb = this._mesh(new THREE.SphereGeometry(0.011, 20, 14), mat.plasticRed);
    bulb.position.set(-Lx / 2 + 0.03, y0 + Ly - 0.012, -Lz / 2 + 0.03);
    const colGeo = new THREE.CylinderGeometry(0.0032, 0.0032, 1, 12).translate(0, 0.5, 0);
    this.thermo = this._mesh(colGeo, mat.glowRed, false, false);
    this.thermo.position.set(-Lx / 2 + 0.03, y0 + Ly - 0.01, -Lz / 2 + 0.03);
    const cap = this._mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.012, 16), mat.steel);
    cap.position.set(-Lx / 2 + 0.03, y0 + Ly + 0.196, -Lz / 2 + 0.03);

    // 压强表：表盘 + 指针
    const gaugeTex = drawnTexture(drawGauge, { w: 256, h: 256 });
    const gauge = this._mesh(new THREE.CylinderGeometry(0.052, 0.052, 0.022, 48).rotateX(Math.PI / 2), mat.steel);
    gauge.position.set(Lx / 2 + 0.1, y0 + Ly * 0.62, Lz / 2 + 0.02);
    const face = this._mesh(new THREE.CircleGeometry(0.048, 48), mat.std({ map: gaugeTex, roughness: 0.5, metalness: 0.1, emissive: 0xffffff, emissiveMap: gaugeTex, emissiveIntensity: 0.25 }), false, false);
    face.position.set(Lx / 2 + 0.1, y0 + Ly * 0.62, Lz / 2 + 0.0315);
    const needleGeo = new THREE.BoxGeometry(0.003, 0.04, 0.002).translate(0, 0.016, 0);
    this.needle = this._mesh(needleGeo, mat.glowAmber, false, false);
    this.needle.position.set(Lx / 2 + 0.1, y0 + Ly * 0.62, Lz / 2 + 0.033);
    const stem = this._mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.07, 14).rotateZ(Math.PI / 2), mat.steel);
    stem.position.set(Lx / 2 + 0.035, y0 + Ly * 0.62, Lz / 2 + 0.02);
    // 数据采集盒与线缆
    const logger = this._mesh(new THREE.BoxGeometry(0.14, 0.06, 0.1), mat.plasticBlack);
    logger.position.set(Lx / 2 + 0.2, 0.03, Lz / 2 - 0.05);
    const led = this._mesh(new THREE.SphereGeometry(0.004, 12, 8), mat.glowGreen, false, false);
    led.position.set(Lx / 2 + 0.245, 0.062, Lz / 2 - 0.02);
    const lcd = this._mesh(new THREE.PlaneGeometry(0.07, 0.024).rotateX(-Math.PI / 2), mat.glowCyan, false, false);
    lcd.position.set(Lx / 2 + 0.18, 0.0605, Lz / 2 - 0.05);
    this.root.add(
      tubeCable(
        [
          [Lx / 2 + 0.1, y0 + Ly * 0.62 - 0.05, Lz / 2 + 0.02],
          [Lx / 2 + 0.14, y0 + 0.06, Lz / 2 + 0.03],
          [Lx / 2 + 0.2, 0.05, Lz / 2 + 0.01],
        ],
        0.0035,
        mat.rubber
      )
    );

    // 分子（实例化网格）
    const molGeo = new THREE.SphereGeometry(R, 16, 12);
    const molMat = mat.std({ color: 0xffffff, roughness: 0.36, metalness: 0.05, emissive: 0x16242c });
    this.mol = new THREE.InstancedMesh(molGeo, molMat, MAXN);
    this.mol.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mol.setColorAt(0, new THREE.Color(1, 1, 1));
    this.mol.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.mol.castShadow = true;
    this.mol.frustumCulled = false;
    this.mol.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, y0 + Ly / 2, 0), 0.45);
    this.root.add(this.mol);

    // 布朗粒子
    this.bigMesh = this._mesh(new THREE.SphereGeometry(BIG_RADIUS, 40, 28), mat.plasticAmber);
    this.bigTrail = new Trail({ max: 900, color: 0xffb454, width: 2.4, fade: true, minStep: 0.002 });
    this.root.add(this.bigTrail.line);

    // 速度矢量（抽取若干分子）与拖拽箭头
    for (let i = 0; i < 12; i++) {
      const a = new VectorArrow({ color: 0x6fe6ff, radius: 0.0022, headLength: 0.016, headRadius: 0.006, opacity: 0.9 });
      this.root.add(a.group);
      this._arrows.push(a);
    }
    this.dragArrow = new VectorArrow({ color: 0xffffff, radius: 0.003, headLength: 0.03, headRadius: 0.01 });
    this.dragArrow.group.visible = false;
    this.root.add(this.dragArrow.group);

    // 空间标签
    const L = this.ctx.labels;
    const world = (x, y, z) => _w.set(x, y + LAB.benchY, z);
    this.labT = L.add({ text: () => `T = ${this.gas.temperature().toFixed(0)} K`, position: () => world(-Lx / 2 + 0.03, y0 + Ly + 0.215, -Lz / 2 + 0.03), color: 'green', offset: [0, -4] });
    this.labP = L.add({ text: () => `P = ${sci(this.gas.pressureEma(), 2)} Pa`, position: () => world(Lx / 2 + 0.1, y0 + Ly * 0.62 + 0.065, Lz / 2 + 0.02), color: 'cyan', offset: [0, -4] });
    this.labV = L.add({ text: () => `v_rms = ${P.rmsSpeed(this.mass, this.gas.temperature()).toFixed(0)} m/s`, position: () => world(0, y0 + Ly + 0.02, Lz / 2), color: 'white', cls: 'plain', offset: [0, -2] });
    this.labN = L.add({ text: () => `N = ${this.gas.n}`, position: () => world(-Lx / 2 - 0.02, y0 + 0.03, Lz / 2 + 0.03), color: 'white', cls: 'plain', offset: [0, -2] });
    this.labNote = L.add({ text: () => '示意：分子直径放大约 3×10⁷ 倍', position: () => world(0, y0 - 0.05, Lz / 2 + 0.06), color: 'amber', cls: 'plain', offset: [0, -2] });
    this._labels.push(this.labT, this.labP, this.labV, this.labN, this.labNote);

    // 拖拽分子"扔"出去
    this.ctx.drag.add(this.mol, {
      keepOffset: false,
      plane: () => this._dragPlane,
      onStart: (pt, e, hit) => {
        if (!hit || hit.instanceId == null) return;
        const i = hit.instanceId;
        this._wasPaused = this.ctx.app.sim.paused;
        this.ctx.app.sim.paused = true;
        const s = this.state;
        const N3 = 3 * this.gas.n;
        const p = _v.set(s[i * 3] - Lx / 2, s[i * 3 + 1] + y0, s[i * 3 + 2] - Lz / 2);
        this._drag = { i, start: p.clone(), vel0: [s[N3 + i * 3], s[N3 + i * 3 + 1], s[N3 + i * 3 + 2]] };
        this.ctx.camera.getWorldDirection(_d);
        this._dragPlane.setFromNormalAndCoplanarPoint(_d, p.clone().add(_w.set(0, LAB.benchY, 0)));
      },
      onDrag: (pt) => {
        const dg = this._drag;
        if (!dg) return;
        const dx = pt.x - dg.start.x;
        const dy = pt.y - dg.start.y;
        const dz = pt.z - dg.start.z;
        const K = 25000; // 拖拽距离 → 物理速度 (1/s)
        const vmax = 2.2 * P.rmsSpeed(this.mass, this.gas.temperature());
        let vx = dx * K;
        let vy = dy * K;
        let vz = dz * K;
        const sp = Math.hypot(vx, vy, vz);
        if (sp > vmax) {
          const k = vmax / sp;
          vx *= k;
          vy *= k;
          vz *= k;
        }
        const s = this.state;
        const N3 = 3 * this.gas.n;
        s[N3 + dg.i * 3] = vx;
        s[N3 + dg.i * 3 + 1] = vy;
        s[N3 + dg.i * 3 + 2] = vz;
        this.dragArrow.set(dg.start, _v.set(dx, dy, dz));
        this.dragArrow.group.visible = true;
      },
      onEnd: () => {
        this._drag = null;
        this.dragArrow.group.visible = false;
        this.ctx.app.sim.paused = this._wasPaused;
        this.ctx.app.ui.syncTransport();
      },
    });
  }

  // ------------------------------------------------------------------ 物理
  _initState() {
    const q = this.params;
    const g = GASES.find((x) => x.value === q.gas) || GASES[1];
    const n = q.N;
    const N3 = 3 * n;
    this.gas.alloc(n, g.mass);
    this.allocState(2 * N3 + 7);
    const s = this.state;
    // 让物理内核直接使用实验状态数组（单一数据源，快照/回溯自动覆盖）
    this.gas.pos = s.subarray(0, N3);
    this.gas.vel = s.subarray(N3, 2 * N3);
    this.gas.big.pos = s.subarray(2 * N3, 2 * N3 + 3);
    this.gas.big.vel = s.subarray(2 * N3 + 3, 2 * N3 + 6);
    this.gas.init({
      T: q.T,
      species: q.two ? 'half' : 'single',
      massB: 32 * P.AMU,
      big: q.brown ? { mass: BIG_MASS_RATIO * g.mass, radius: BIG_RADIUS } : null,
      gravity: q.gravity ? G_EFF : 0,
    });
    s[2 * N3 + 6] = this.gas.time;
    this.mass = g.mass;
    this.clearStats();
    this._heatFx = 0;
    this.bigMesh.visible = q.brown;
    this.bigTrail.setVisible(q.brown && this.show.trails);
  }

  _afterReset() {
    this.bigTrail?.reset();
  }

  onSeek() {
    this.bigTrail?.reset();
    this._msd.length = 0;
  }

  _step(h) {
    this.gas.step(h * this.params.rate * 1e-3);
    this.state[this.state.length - 1] = this.gas.time;
    const a = this.ctx.audio;
    if (a) {
      // 分子热运动的"嘶嘶"声：分子越多（压强越大）越响，温度越高音调越高
      const T = this.gas.temperature();
      a.hiss?.('gas', { gain: 0.006 + 0.022 * Math.min(1, this.gas.n / 400), freq: 1800 + 2.2 * T, q: 0.8 });
      // 布朗粒子每被分子撞一次：一声很轻的"嗒"
      if (this.gas.big.active && this._bigHits != null && this.gas.big.hits !== this._bigHits) {
        this._bigHits = this.gas.big.hits;
        a.click?.({ gain: 0.14, freq: 2200 + Math.random() * 300, key: 'gas-brown', gap: 90 });
      }
    }
  }

  // —— 统计 ——
  sampleSpeeds() {
    const g = this.gas;
    if (this.time < 0.3) return;
    const sp = g.speeds(this._sp.subarray(0, g.n));
    const T = g.temperature();
    const vmax = 3.1 * P.rmsSpeed(this.mass, T);
    const decay = 0.9992; // 指数遗忘：加热/冷却后直方图能跟上
    for (let b = 0; b < BINS; b++) this.hist[b] *= decay;
    this.histTotal *= decay;
    for (let i = 0; i < g.n; i++) {
      const b = Math.floor((sp[i] / vmax) * BINS);
      if (b >= 0 && b < BINS) {
        this.hist[b]++;
        this.histTotal++;
      }
    }
    // 布朗粒子均方位移采样（每 1 s）
    if (g.big.active) {
      const k = Math.floor(this.time);
      if (k !== this._msdK) {
        this._msdK = k;
        this._msd.push([this.time, g.big.msd]);
        if (this._msd.length > 40) this._msd.shift();
      }
    }
  }

  /** 直方图与理论分布的最大相对偏差（只统计期望计数足够多的区间） */
  histDeviation() {
    if (this.histTotal < 2000) return 1;
    const T = this.gas.temperature();
    const vmax = 3.1 * P.rmsSpeed(this.mass, T);
    const dv = vmax / BINS;
    const peak = P.maxwellSpeed(P.mostProbableSpeed(this.mass, T), this.mass, T);
    let dev = 0;
    for (let b = 0; b < BINS; b++) {
      const f = P.maxwellSpeed((b + 0.5) * dv, this.mass, T);
      if (f < 0.12 * peak) continue;
      const expect = this.histTotal * f * dv;
      dev = Math.max(dev, Math.abs(this.hist[b] - expect) / expect);
    }
    return dev;
  }

  pressureRatio() {
    const pid = P.idealPressure(this.gas.numberDensity(), this.gas.temperature());
    return pid > 0 ? this.gas.pressureEma() / pid : 0;
  }

  equipartitionDeviation() {
    const e = this.gas.axisEnergies();
    const mean = (e[0] + e[1] + e[2]) / 3;
    return mean > 0 ? Math.max(Math.abs(e[0] / mean - 1), Math.abs(e[1] / mean - 1), Math.abs(e[2] / mean - 1)) : 1;
  }

  /** 布朗粒子均方位移对时间的线性拟合 R² */
  msdFit() {
    const a = this._msd;
    if (a.length < 4) return 0;
    const t0 = a[0][0];
    let sx = 0;
    let sy = 0;
    let sxx = 0;
    let sxy = 0;
    const n = a.length;
    for (const [t, y] of a) {
      const x = t - t0;
      sx += x;
      sy += y;
      sxx += x * x;
      sxy += x * y;
    }
    const k = (n * sxy - sx * sy) / Math.max(1e-12, n * sxx - sx * sx);
    const b = (sy - k * sx) / n;
    let ssr = 0;
    let sst = 0;
    const ym = sy / n;
    for (const [t, y] of a) {
      const x = t - t0;
      ssr += (y - (k * x + b)) ** 2;
      sst += (y - ym) ** 2;
    }
    return sst > 0 ? 1 - ssr / sst : 0;
  }

  // —— 动作 ——
  heat(dT) {
    const T = Math.min(1000, Math.max(50, this.params.T + dT));
    this.params.T = T;
    this.gas.scaleTemperature(T);
    this._heatFx = dT > 0 ? 1 : -1;
    this.ctx.ui.onParamChanged('T', T);
    this.ctx.ui.toast(dT > 0 ? `加热到 ${T} K：所有分子速度按比例增大` : `冷却到 ${T} K：所有分子速度按比例减小`, 'info', 2600);
  }

  resample() {
    const g = this.gas;
    for (let i = 0; i < g.n; i++) P.sampleMaxwell(g.mass[i], this.params.T, g.rnd, g.vel, 3 * i);
    g._removeDrift();
    this.clearStats();
  }

  clearStats() {
    this.hist.fill(0);
    this.histTotal = 0;
    this._msd.length = 0;
    this._msdK = -1;
  }

  onShowChange(key, v) {
    if (key === 'vectors') for (const a of this._arrows) a.setVisible(v);
    else if (key === 'trails') this.bigTrail.setVisible(v && this.params.brown);
    else if (key === 'labels') for (const l of this._labels) l.setVisible(v);
  }

  // ------------------------------------------------------------------ 画面同步
  sync(alpha, realDt = 1 / 60) {
    const s = this.state;
    const p = this.prev;
    const g = this.gas;
    const n = g.n;
    const N3 = 3 * n;
    const [Lx, , Lz] = BOX;
    const y0 = BOX_Y0;
    const vr = P.rmsSpeed(this.mass, g.temperature()) || 1;
    const two = this.params.two;
    const step = Math.max(1, Math.floor(n / this._arrows.length));
    let ai = 0;
    for (let i = 0; i < n; i++) {
      const k = 3 * i;
      const x = p[k] + (s[k] - p[k]) * alpha - Lx / 2;
      const y = p[k + 1] + (s[k + 1] - p[k + 1]) * alpha + y0;
      const z = p[k + 2] + (s[k + 2] - p[k + 2]) * alpha - Lz / 2;
      _m4.makeTranslation(x, y, z);
      this.mol.setMatrixAt(i, _m4);
      if (two) _c.copy(g.species[i] ? COL_B : COL_A);
      else speedColor(Math.hypot(s[N3 + k], s[N3 + k + 1], s[N3 + k + 2]) / vr, _c);
      if (this._drag && this._drag.i === i) _c.set(0xffffff);
      this.mol.setColorAt(i, _c);
      if (i % step === 0 && ai < this._arrows.length) {
        const a = this._arrows[ai++];
        // 速度矢量（场景速度 = 物理速度 × 时间流速）
        const vs = this.params.rate * 1e-3 * 0.05;
        a.set(_v.set(x, y, z), _d.set(s[N3 + k], s[N3 + k + 1], s[N3 + k + 2]).multiplyScalar(vs));
      }
    }
    this.mol.count = n;
    this.mol.instanceMatrix.needsUpdate = true;
    this.mol.instanceColor.needsUpdate = true;

    if (g.big.active) {
      const bx = p[2 * N3] + (s[2 * N3] - p[2 * N3]) * alpha - Lx / 2;
      const by = p[2 * N3 + 1] + (s[2 * N3 + 1] - p[2 * N3 + 1]) * alpha + y0;
      const bz = p[2 * N3 + 2] + (s[2 * N3 + 2] - p[2 * N3 + 2]) * alpha - Lz / 2;
      this.bigMesh.position.set(bx, by, bz);
      this.bigTrail._push(bx, by, bz);
      this.bigTrail.update();
    }

    // 温度计液柱与压强表指针
    const T = g.temperature();
    this.thermo.scale.y = Math.max(0.004, Math.min(0.185, (T / 1000) * 0.185));
    const ratio = Math.max(0, Math.min(4, this.pressureRatio()));
    this.needle.rotation.z = (((2 - ratio) * 60) * Math.PI) / 180; // 表盘刻度 0–4，2 在正上方
    // 加热/冷却指示
    if (this._heatFx !== 0) {
      const k = Math.max(0, Math.abs(this._heatFx) - realDt * 0.7);
      this._heatFx = k > 0 ? Math.sign(this._heatFx) * k : 0;
    }
    const glow = this._heatFx > 0 ? 0.5 + 2.2 * this._heatFx : this._heatFx < 0 ? 0.5 * (1 - this._heatFx) + 0.05 : 0.5;
    this.heaterMat.color.set(this._heatFx < 0 ? 0x3fa8ff : 0xff7a2a).multiplyScalar(glow);
  }

  readouts() {
    const g = this.gas;
    const T = g.temperature();
    const list = [
      { label: '温度 T（由平均动能）', value: T.toFixed(1), unit: 'K', tone: 'good' },
      { label: '方均根速率 v_rms', value: P.rmsSpeed(this.mass, T).toFixed(0), unit: 'm/s' },
      { label: '最概然速率 v_p', value: P.mostProbableSpeed(this.mass, T).toFixed(0), unit: 'm/s' },
      { label: '数密度 n', value: sciHtml(g.numberDensity(), 2), html: true, unit: 'm⁻³' },
      { label: '器壁压强 P（冲量统计）', value: sciHtml(g.pressureEma(), 2), html: true, unit: 'Pa', tone: 'a' },
      { label: 'n·k·T', value: sciHtml(P.idealPressure(g.numberDensity(), T), 2), html: true, unit: 'Pa', tone: 'a' },
      { label: 'P /(n·k·T)', value: this.pressureRatio().toFixed(3) },
      { label: '分子总动能', value: sciHtml(g.kineticEnergy(), 2), html: true, unit: 'J' },
    ];
    if (this.params.two) list.push({ label: '混合度', value: (g.mixing() * 100).toFixed(0), unit: '%', tone: 'b' });
    if (g.big.active) list.push({ label: '布朗粒子 ⟨r²⟩', value: sciHtml(g.big.msd, 2), html: true, unit: 'm²', tone: 'b' });
    return list;
  }

  series() {
    const g = this.gas;
    return {
      T: g.temperature(),
      P: g.pressureEma(),
      nkT: P.idealPressure(g.numberDensity(), g.temperature()),
      vrms: P.rmsSpeed(this.mass, g.temperature()),
      Ek: g.kineticEnergy(),
      msd: g.big.active ? g.big.msd : 0,
      mixing: this.params.two ? g.mixing() : 0,
    };
  }
}

export function create(ctx) {
  return new GasExperiment(ctx);
}
