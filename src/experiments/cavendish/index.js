// ============================================================================
// 实验 · 卡文迪许扭秤
// 用扭丝悬挂的横梁两端各挂一个小铅球，转台上的两个大铅球对小球施加引力矩，
// 使横梁绕新的平衡位置摆动；由摆动周期与平衡偏转角即可反推引力常量 G，
// 进而"称量"地球。画面把真实摆角（10⁻⁴ rad 量级）按"显示放大倍数"放大显示。
// ============================================================================
import * as THREE from 'three';
import { Experiment, DEG, sciHtml } from '../../core/experiment.js';
import { LinePlot, CustomPlot, PALETTE, niceTicks } from '../../core/plotting.js';
import { VectorArrow, Trail } from '../../core/interact.js';
import { drawnTexture } from '../../core/textures.js';
import { LAB } from '../../core/environment.js';
import { tubeCable } from '../../core/props.js';
import * as P from './physics.js';

export const meta = {
  id: 'cavendish',
  name: '卡文迪许扭秤',
  en: 'CAVENDISH TORSION BALANCE',
  tagline: '用扭秤称量地球',
};

// —— 器材尺寸（米；root 局部坐标：y = 0 为实验台面）——
const RHO_LEAD = 11340; // 铅的密度 (kg/m³)
const PAD_H = 0.012; // 橡胶垫厚度
const BASE_W = 1.0; // 石墩宽
const BASE_D = 0.8; // 石墩深
const BASE_H = 0.06; // 石墩厚
const BASE_Y0 = PAD_H; // 石墩底面
const TT_H = 0.012; // 转台厚度
const TT_Y0 = BASE_Y0 + BASE_H; // 转台底面
const TT_TOP = TT_Y0 + TT_H; // 转台顶面
const Y_BEAM = 0.2; // 横梁（也是大、小球心）高度
const Y_TOP = 0.56; // 玻璃罩顶
const MIRROR_Y = 0.02; // 小镜相对横梁的高度
const LASER_AZ = 200 * DEG; // 激光器方位角
const RULER_AZ = 160 * DEG; // 标尺方位角
const RULER_LEN = 0.26; // 标尺长度（±130 mm）
const TH_MAX = 0.5; // 画面显示摆角上限 (rad)
const SPOT_MAX = 0.125; // 画面显示光斑位移上限 (m)
const VEC_LEN = 0.13; // 矢量在参考值处的显示长度
const RIB_N = 150; // 频闪丝带采样点数
const RIB_WIN = 2.4; // 丝带时间窗（秒）
const RIB_RATE = 0.05; // 丝带时间轴比例（米/秒）
const RIB_Y0 = 0.07; // 丝带起点（相对标尺中心的高度）

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _d = new THREE.Vector3();
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _x = new THREE.Vector3(1, 0, 0);

/** 铅球半径（按密度换算） */
function ballRadius(mass) {
  return Math.cbrt((3 * mass) / (4 * Math.PI * RHO_LEAD));
}

/** 标尺贴图：±130 mm 毫米刻度 */
function drawRuler(g, w, h) {
  g.fillStyle = '#141a21';
  g.fillRect(0, 0, w, h);
  g.strokeStyle = '#d4ecf7';
  g.fillStyle = '#d4ecf7';
  g.font = '600 20px Bahnschrift, Consolas, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'top';
  const mm = w / 260;
  for (let i = 0; i <= 260; i++) {
    const x = i * mm;
    const len = i % 10 === 0 ? h * 0.5 : i % 5 === 0 ? h * 0.36 : h * 0.22;
    g.lineWidth = i % 10 === 0 ? 2.4 : 1.3;
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x, len);
    g.stroke();
    if (i % 20 === 0) g.fillText(String(i - 130), x, h * 0.55);
  }
}

/** 转台刻度盘贴图（每 2° 一格） */
function drawDial(g, w, h) {
  const cx = w / 2;
  const cy = h / 2;
  const R = w / 2;
  g.clearRect(0, 0, w, h);
  g.strokeStyle = '#c8f5ff';
  for (let a = 0; a < 360; a += 2) {
    const th = a * DEG;
    const major = a % 30 === 0;
    const mid = a % 10 === 0;
    const r1 = R * 0.985;
    const r0 = R * (major ? 0.905 : mid ? 0.93 : 0.95);
    g.globalAlpha = major ? 0.95 : mid ? 0.7 : 0.4;
    g.lineWidth = major ? 3 : 1.5;
    g.beginPath();
    g.moveTo(cx + r0 * Math.cos(th), cy + r0 * Math.sin(th));
    g.lineTo(cx + r1 * Math.cos(th), cy + r1 * Math.sin(th));
    g.stroke();
  }
  g.globalAlpha = 1;
}

/** 引力矩 τ_g 随大球方位角 φ 的变化曲线 + 当前工作点 */
function drawTorqueCurve(plot, g, w, h, exp) {
  const p = exp.p;
  const N = 240;
  const vals = new Float64Array(N + 1);
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i <= N; i++) {
    const a = (-180 + (360 * i) / N) * DEG;
    const v = P.torque(0, { ...p, phi: a });
    vals[i] = v;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  if (!isFinite(lo) || hi - lo < 1e-20) {
    lo = -1e-9;
    hi = 1e-9;
  }
  const pad = (hi - lo) * 0.12;
  const xr = [-180, 180];
  const yr = [lo - pad, hi + pad];
  const R = plot._axes(g, w, h, xr, yr, { xTicks: niceTicks(-180, 180, 6), yTicks: niceTicks(yr[0], yr[1], 4) });
  const X = (v) => R.x0 + (R.pw * (v - xr[0])) / (xr[1] - xr[0]);
  const Y = (v) => R.y0 + R.ph * (1 - (v - yr[0]) / (yr[1] - yr[0]));
  g.save();
  g.beginPath();
  g.rect(R.x0, R.y0, R.pw, R.ph);
  g.clip();
  g.strokeStyle = 'rgba(190, 225, 255, 0.3)';
  g.lineWidth = 1;
  g.setLineDash([4, 4]);
  g.beginPath();
  g.moveTo(X(0), R.y0);
  g.lineTo(X(0), R.y0 + R.ph);
  g.stroke();
  g.setLineDash([]);
  g.lineJoin = 'round';
  g.strokeStyle = PALETTE.magenta;
  g.lineWidth = 1.6;
  g.beginPath();
  for (let i = 0; i <= N; i++) {
    const px = X(-180 + (360 * i) / N);
    const py = Y(vals[i]);
    if (i === 0) g.moveTo(px, py);
    else g.lineTo(px, py);
  }
  g.stroke();
  // 当前工作点
  const cur = P.torque(exp.state[P.S.th], p);
  const cx = X(exp.params.phi);
  const cy = Y(cur);
  g.fillStyle = '#fff';
  g.beginPath();
  g.arc(cx, cy, 2.6, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = PALETTE.cyan;
  g.lineWidth = 1.5;
  g.stroke();
  g.restore();
}

export class CavendishExperiment extends Experiment {
  constructor(ctx) {
    super(ctx);
    Object.assign(this, meta);
    this.physicsDt = 1 / 2000; // 0.5 ms 固定步长（仿真秒），物理步长 = 0.5 ms × 时间流速
    this.historyInterval = 1 / 60;
    this.sampleInterval = 1 / 60;
    this.camera = { position: [0.78, 1.62, 1.16], target: [0, 1.24, 0] };
    this.activePreset = 'modern'; // 默认参数即「现代教学型」预设
    this.p = P.makeParams();
    this._ths = 0;
    this._tauRef = 1e-9;
    this._fRef = 1e-9;
    this._geo = { rs: 0.02, rb: 0.06, glassR: 0.1, R: 0.17, ttR: 0.25 };
    this._swap = null;
    this._autoSwap = null;
    this._grab = 0;
    this._labels = [];
    this._rib = { n: 0, head: 0, t: new Float64Array(RIB_N), x: new Float64Array(RIB_N) };
    this._rulerPos = new THREE.Vector3();
    this._rulerDir = new THREE.Vector3();
    this._laserTip = new THREE.Vector3();
    this.tips = [
      '直接拖动大铅球（或转台手柄）绕竖直轴转动：把大球从一侧转到另一侧，平衡位置会移动 2θ_s。',
      '点击"大球换边"：观察摆角曲线如何围绕新的平衡位置摆动。',
      '真实摆角只有 10⁻⁴ rad 量级，画面按"显示放大倍数"放大显示；标签里的数字才是真实值。',
      '把大球转到横梁轴线上（φ = 0）：引力矩几乎为零，横梁做自由扭摆，可用来测周期 T₀。',
      '把阻尼 b 调大：振幅按 e^(−t/τ_d) 衰减，最终停在平衡位置 θ_s。',
      '改变球心距 r：偏转角按 1/r² 变化——这就是平方反比定律。',
      '光杠杆把微小摆角放大：光斑位移 x = 2Lθ，标尺距离 L 越大越灵敏。',
    ];
  }

  // ------------------------------------------------------------------ 参数
  defineParams() {
    return [
      { key: 'M', label: '大铅球质量 M', unit: 'kg', min: 1, max: 200, value: 15, log: true, group: '器材 · APPARATUS', format: (v) => Number(v).toPrecision(3), hint: '转台上的两个大球', onChange: () => this._onApparatus() },
      { key: 'm', label: '小铅球质量 m', unit: 'kg', min: 0.05, max: 0.5, step: 0.01, value: 0.25, hint: '横梁两端的小球', onChange: () => this._onApparatus() },
      { key: 'd', label: '横梁半长 d', unit: 'm', min: 0.04, max: 0.1, step: 0.005, value: 0.06, hint: '悬丝到小球的距离', onChange: () => this._onGeom() },
      { key: 'r', label: '大小球心距 r', unit: 'm', min: 0.16, max: 0.3, step: 0.005, value: 0.16, hint: '大球在近位时与小球的距离', onChange: () => this._onGeom() },
      { key: 'T0', label: '扭丝周期 T₀', unit: 's', min: 30, max: 1200, value: 120, log: true, format: (v) => Number(v).toPrecision(3), hint: '自由扭摆周期，决定 κ = 4π²I/T₀²', onChange: () => this._onApparatus() },
      { key: 'b', label: '阻尼系数 b', unit: 'N·m·s', min: 0, max: 2e-5, step: 5e-7, value: 0, format: (v) => v.toExponential(1), hint: '0 即无阻尼；振幅衰减时间常数 2I/b', onChange: () => this._onApparatus() },
      { key: 'phi', label: '大球方位角 φ', unit: '°', min: -180, max: 180, step: 1, value: 69, group: '大球位置 · POSITION', hint: '可直接拖拽大铅球或手柄；±φ₀ 为近位', onChange: () => this._onPhi() },
      { key: 'L', label: '标尺距离 L', unit: 'm', min: 0.5, max: 0.9, step: 0.01, value: 0.6, group: '光学杠杆 · OPTICS', hint: '小镜到标尺的距离，光斑位移 x = 2Lθ', onChange: () => this.layout() },
      { key: 'th0', label: '初始摆角 θ₀', unit: 'mrad', min: -1, max: 1, step: 0.05, value: 0, group: '初始条件 · INITIAL', reset: true, hint: '释放时横梁偏离平衡位置的初始角' },
      { key: 'rate', label: '时间流速', unit: '×', min: 1, max: 200, value: 12, log: true, group: '仿真 · SIMULATION', format: (v) => Number(v).toPrecision(3), hint: '每仿真秒推进的物理秒数' },
      { key: 'gain', label: '显示放大倍数', unit: '×', min: 1, max: 2000, value: 200, log: true, format: (v) => Number(v).toPrecision(3), hint: '画面把真实摆角放大显示（真实摆角仅 10⁻⁴ rad 量级）' },
    ];
  }

  _set(o) {
    for (const [k, v] of Object.entries(o)) this.params[k] = v;
  }

  definePresets() {
    const base = { M: 15, m: 0.25, d: 0.06, r: 0.16, T0: 120, b: 0, L: 0.6, th0: 0, rate: 12, gain: 200 };
    const near = (o) => P.phiNear(P.makeParams(o)) / DEG;
    const put = (e, o, phi) => {
      e._autoSwap = null;
      e._set(o);
      e._set({ phi: phi === undefined ? near(o) : phi });
    };
    return [
      {
        id: 'modern',
        name: '现代教学型',
        desc: '周期 T₀ = 120 s 的紧凑扭秤：大球在近位时横梁绕 +θ_s 摆动，平衡偏转角约 0.23 mrad，光斑移动约 0.28 mm。画面按 200 倍放大显示。',
        apply: (e) => put(e, base),
      },
      {
        id: 'original',
        name: '卡文迪许原版（缩小比例）',
        desc: '周期 15 min、摆动极慢：需要把时间流速调到 90× 才能在十几秒内看完一个周期。原版横梁长 1.8 m、大球 158 kg，这里按比例缩小到实验台尺寸，偏转角约 5 mrad。',
        apply: (e) => put(e, { ...base, M: 15, m: 0.73, d: 0.1, r: 0.2, T0: 900, rate: 90, gain: 5 }),
      },
      {
        id: 'swap',
        name: '大球换边',
        desc: '运行约 1 秒后转台自动把大球从一侧转到另一侧：平衡位置由 +θ_s 变为 −θ_s，移动量恰为 2θ_s，横梁绕新的平衡位置重新摆动。',
        apply: (e) => {
          put(e, base);
          e._autoSwap = 1.0;
        },
      },
      {
        id: 'free',
        name: '无阻尼振荡（测周期）',
        desc: '大球转到横梁轴线上（φ = 0）：引力矩几乎为零，横梁做无阻尼自由扭摆，相邻转折点间隔恒为 T₀/2，可直接测出周期。',
        apply: (e) => put(e, { ...base, th0: 0.3, gain: 60 }, 0),
      },
      {
        id: 'damped',
        name: '阻尼振荡（平衡位置建立）',
        desc: '加入阻尼（τ_d = 2I/b ≈ 250 s）：振幅按指数衰减，横梁最终停在平衡位置 θ_s，这正是卡文迪许法"取摆动两端中点"测偏转角的依据。',
        apply: (e) => put(e, { ...base, b: 1.5e-5 }),
      },
    ];
  }

  defineActions() {
    return [
      { id: 'swap', label: '大球换边', primary: true, hint: '把转台转到另一侧（φ → −φ），平衡位置移动 2θ_s', run: (e) => e.swapSides() },
      { id: 'axis', label: '大球转到轴线', hint: 'φ = 0：引力矩为零，做自由扭摆', run: (e) => e.toAxis() },
      { id: 'remeasure', label: '重新测量', hint: '清空转折点记录，重新开始测周期与平衡位置', run: (e) => e.remeasure() },
      { id: 'still', label: '横梁静止', hint: '把横梁放回 θ = 0 并重新开始', run: (e) => e.restBeam() },
    ];
  }

  defineTasks() {
    return [
      {
        id: 'measureG',
        title: '测出引力常量 G',
        prompt: '让横梁摆动至少 2 个转折点，由实测周期 T 与平衡偏转角 θ_s 反推 G，与 6.674×10⁻¹¹ 偏差小于 5%。',
        hint: '直接运行即可：摆角曲线每出现一个转折点（极大/极小）就记一次；连续两个转折点后"测得的 G"读数出现。',
        explain: '卡文迪许法：κ = 4π²I/T²，κ·θ_s = τ_g = 2GMmd·R·sin(φ−θ_s)/|Δ|³，两式消去 κ 即得 G。周期与偏转角都能从摆动曲线上直接量出，不需要知道扭丝的扭转系数。',
        check: (e) => {
          const m = e.measured();
          if (!m) return { done: false, progress: Math.min(0.6, e.state[P.S.n] / 2), note: `已记录 ${e.state[P.S.n]} 个转折点（需要 2 个）` };
          const dev = Math.abs(m.G - P.G_GRAV) / P.G_GRAV;
          return { done: dev < 0.05, progress: Math.min(1, 0.6 + 0.4 * Math.min(1, e.state[P.S.n] / 4)), note: `G = ${m.G.toExponential(3)}，偏差 ${(dev * 100).toFixed(2)}%` };
        },
      },
      {
        id: 'weighEarth',
        title: '称量地球',
        prompt: '由测得的 G 算出地球质量 M_⊕ = g·R_⊕²/G，与 5.97×10²⁴ kg 偏差小于 5%。',
        hint: '先完成"测出引力常量 G"，读数里的"地球质量"会随 G 的测量值自动更新。',
        explain: '地面重力加速度 g = G·M_⊕/R_⊕²，所以 M_⊕ = g·R_⊕²/G。卡文迪许把实验结果表述为"称量地球"：一旦 G 已知，地球的质量就由地表重力加速度和地球半径决定。',
        check: (e) => {
          const m = e.measured();
          if (!m) return { done: false, progress: 0, note: '等待测量结果' };
          const dev = Math.abs(m.M_earth - P.M_EARTH_REF) / P.M_EARTH_REF;
          return { done: dev < 0.05, progress: Math.min(1, 1 - dev / 0.05), note: `M_⊕ = ${m.M_earth.toExponential(3)} kg，偏差 ${(dev * 100).toFixed(2)}%` };
        },
      },
      {
        id: 'inverseSquare',
        title: '验证平方反比',
        prompt: '改变大小球心距 r，测出新的平衡偏转角，检验 θ_s ∝ 1/r²（偏差小于 5%）。',
        hint: '先让横梁摆出 2 个转折点（获得一次测量），再把"大小球心距 r"改到另一个值，等新的测量出现即可。',
        explain: '引力矩 τ_g = 2GMmd/r²，平衡时 κ·θ_s = τ_g，所以 θ_s ∝ 1/r²。把 r 加倍，偏转角应变为 1/4——这正是牛顿万有引力定律的平方反比关系。',
        check: (e) => {
          const s = e.state;
          const m = e.measured();
          const rRef = s[P.S.rRef];
          if (!(rRef > 0) || !m || Math.abs(rRef - e.params.r) < 1e-6) {
            return { done: false, progress: m ? 0.5 : 0.2, note: m ? '请把球心距 r 改到另一个值' : '等待测量结果' };
          }
          const expect = (rRef / e.params.r) ** 2;
          const got = Math.abs(m.theta_s) / Math.abs(s[P.S.thRef]);
          const dev = Math.abs(got - expect) / expect;
          return { done: dev < 0.05, progress: Math.min(1, 1 - dev / 0.05), note: `r：${rRef.toFixed(3)} → ${e.params.r.toFixed(3)} m，偏转角比 ${got.toFixed(3)}（理论 ${expect.toFixed(3)}）` };
        },
      },
      {
        id: 'swapSides',
        title: '大球换边',
        prompt: '点击"大球换边"，测量平衡位置的移动量，它应等于 2θ_s（偏差小于 5%）。',
        hint: '换边后横梁会绕新的平衡位置摆动，等出现 2 个新的转折点即完成测量。也可以用"大球换边"预设自动演示。',
        explain: '大球从一侧换到另一侧，引力矩反向，平衡位置由 +θ_s 变为 −θ_s，移动量恰为 2θ_s。卡文迪许正是用这个"换边"操作把偏转角放大一倍，从而抵消了横梁零点的不确定性。',
        check: (e) => {
          const s = e.state;
          if (s[P.S.stage] < 1) return { done: false, progress: 0, note: '请先点击"大球换边"' };
          if (s[P.S.stage] < 2) return { done: false, progress: 0.5, note: `等待换边后的测量（已记录 ${s[P.S.n]} / 2 个转折点）` };
          const shift = Math.abs(s[P.S.eq] - s[P.S.eq0]);
          const ref = 2 * Math.abs(s[P.S.eq0]);
          const dev = ref > 0 ? Math.abs(shift - ref) / ref : 1;
          return { done: dev < 0.05, progress: Math.min(1, 1 - dev / 0.05), note: `平衡位置移动 ${(shift * 1e3).toFixed(4)} mrad，2θ_s = ${(ref * 1e3).toFixed(4)} mrad` };
        },
      },
      {
        id: 'period',
        title: '测周期',
        prompt: '测出扭摆周期 T，与设定的扭丝周期 T₀ 偏差小于 1%。',
        hint: '用"无阻尼振荡（测周期）"预设最方便：横梁自由摆动，相邻转折点间隔恒为 T₀/2。',
        explain: '扭摆的周期只由转动惯量与扭丝扭转系数决定：T = 2π√(I/κ)。测出周期即可得到 κ = 4π²I/T²，这是反推 G 的关键一步。',
        check: (e) => {
          const m = e.measured();
          if (!m) return { done: false, progress: 0, note: '等待测量结果' };
          const dev = Math.abs(m.T - e.params.T0) / e.params.T0;
          return { done: dev < 0.01, progress: Math.min(1, 1 - dev / 0.01), note: `T = ${m.T.toFixed(2)} s，T₀ = ${e.params.T0.toFixed(2)} s，偏差 ${(dev * 100).toFixed(3)}%` };
        },
      },
    ];
  }

  defineKnowledge() {
    return [
      {
        title: '扭秤与引力矩',
        html: `横梁两端各有一个质量 m 的小铅球，半长为 d；转台上对称放着两个质量 M 的大铅球，到悬丝轴线的距离为 <b>R = √(d² + r²)</b>，方位角为 φ。设摆角为 θ，大球与小球的心距为
        <div class="formula">|Δ|² = R² + d² − 2Rd·cos(φ − θ)</div>
        两个小球受到的引力对悬丝轴的力矩同向相加，得到<b>精确</b>的引力矩
        <div class="formula">τ_g(θ) = 2·G·M·m·d·R·sin(φ − θ) / |Δ|³</div>
        当大球处在"近位" φ₀ = atan2(r, d) 且摆角很小时，R·sinφ₀ = r、|Δ| ≈ r，上式退化为教材上的 <b>τ_g = 2GMmd/r²</b>。`,
      },
      {
        title: '运动方程与周期',
        html: `扭丝的回复力矩与扭转角成正比：<b>τ_丝 = −κ·θ</b>。横梁的转动惯量为两端小球加细杆横梁：
        <div class="formula">I = 2md² + m_梁d²/3，κ = 4π²I/T₀²</div>
        于是运动方程为
        <div class="formula">I·θ̈ + b·θ̇ + κ·θ = τ_g(θ)</div>
        无阻尼时横梁绕平衡位置做简谐振动，周期 <b>T = 2π√(I/κ)</b>，只由转动惯量与扭丝决定；阻尼使振幅按 <b>e^(−t/τ_d)</b> 衰减，τ_d = 2I/b。本实验用 RK4 固定步长积分。`,
      },
      {
        title: '卡文迪许法测 G',
        html: `大球从一侧换到另一侧后，横梁绕新的平衡位置摆动。取<b>相邻两个转折点的中点</b>即得平衡位置 θ_s（阻尼很小时两端转折点关于平衡位置对称）：
        <div class="formula">κ·θ_s = τ_g(θ_s)，κ = 4π²I/T²</div>
        消去 κ 得到引力常量
        <div class="formula">G = 4π²I·θ_s·|Δ(θ_s)|³ / (2·M·m·d·R·sin(φ − θ_s)·T²)</div>
        小角度、近位时它就是常见的 <b>G = 2π²I·r²·θ_s/(M·m·d·T²)</b>。卡文迪许 1798 年用 1.8 m 的横梁、158 kg 的大铅球和周期约 15 min 的扭丝，测得 G ≈ 6.74×10⁻¹¹。`,
      },
      {
        title: '光学杠杆',
        html: `横梁中央装一面小反射镜，激光束经小镜反射后落到远处的标尺上。小镜转过 θ，反射光束转过 <b>2θ</b>，标尺上的光斑移动
        <div class="formula">x = 2·L·θ</div>
        L = 0.6 m、θ = 2×10⁻⁴ rad 时，x ≈ 0.24 mm。真实摆角只有 10⁻⁴ rad 量级，肉眼根本看不出横梁转动——<b>光学杠杆把微小角度放大了 2L/（横梁长）倍</b>，这正是扭秤能测出极微弱引力的关键。`,
      },
      {
        title: '称量地球',
        html: `地面重力加速度就是地球对地面物体的引力产生的：
        <div class="formula">g = G·M_⊕/R_⊕²  ⇒  M_⊕ = g·R_⊕²/G</div>
        取 R_⊕ = 6.371×10⁶ m、g = 9.81 m/s²、G = 6.674×10⁻¹¹，得 <b>M_⊕ ≈ 5.97×10²⁴ kg</b>。卡文迪许把自己的实验称为"称量地球"：他测出的其实是地球的平均密度（约 5.5 g/cm³），而这在当时的宇宙观里是极其惊人的结论。`,
      },
    ];
  }

  defineExtensions() {
    return [
      { q: '为什么扭丝越细（周期越长）越好？', a: '周期 T₀ 越长，κ = 4π²I/T₀² 越小，同样的引力矩产生的偏转角 θ_s = τ_g/κ 越大，越容易测量。但周期太长会让实验变得极其缓慢（卡文迪许的扭丝周期约 15 分钟）。' },
      { q: '为什么要在横梁中央装反射镜？', a: '直接用肉眼读横梁的偏转角几乎不可能（10⁻⁴ rad ≈ 0.006°）。反射镜把角度变化转成光斑在标尺上的位移 x = 2Lθ，L 越大越灵敏，这就是"光学杠杆"。' },
      { q: '为什么要"换边"而不是直接读偏转角？', a: '换边后平衡位置从 +θ_s 移到 −θ_s，移动量是 2θ_s，可以抵消横梁零点漂移与扭丝初始扭转带来的系统误差。卡文迪许正是这样做的。' },
      { q: '大球的质量越大越好吗？', a: '引力矩 τ_g ∝ M，偏转角随 M 线性增大。但大球越重，转台越难转动，且大球自身尺寸变大、最近心距 r 也变大（r 增大使 τ_g 按 1/r² 减小），需要权衡。' },
      { q: '阻尼对测量有什么影响？', a: '阻尼使振幅按 e^(−t/τ_d) 衰减，但只要衰减时间常数远大于周期，相邻转折点仍然关于平衡位置对称，中点法依然准确。阻尼太大时中点会偏离平衡位置，需要改用"多周期拟合"。' },
    ];
  }

  defineGraphs() {
    return [
      new LinePlot({
        title: '摆角 θ(t) 与平衡位置',
        window: 30,
        yLabel: 'mrad',
        xLabel: 't (s)',
        height: 160,
        series: [
          { label: 'θ', color: PALETTE.cyan, get: (e) => e.state[P.S.th] * 1e3 },
          { label: '平衡位置', color: PALETTE.amber, get: (e) => (e.state[P.S.n] >= 2 ? e.state[P.S.eq] * 1e3 : NaN) },
        ],
      }),
      new LinePlot({
        title: '光斑位置 x = 2Lθ',
        window: 30,
        yLabel: 'mm',
        xLabel: 't (s)',
        height: 150,
        series: [{ label: 'x', color: PALETTE.red, get: (e) => P.spotX(e.state[P.S.th], e.params.L) * 1e3 }],
      }),
      new LinePlot({
        title: '周期测量（相邻转折点间隔）',
        window: 60,
        yLabel: 's',
        xLabel: 't (s)',
        height: 150,
        series: [
          { label: '实测 T/2', color: PALETTE.green, get: (e) => (e.state[P.S.n] >= 2 ? e.state[P.S.T] / 2 : NaN) },
          { label: 'T₀/2', color: PALETTE.amber, get: (e) => e.params.T0 / 2 },
        ],
      }),
      new CustomPlot({
        title: '引力矩 τ_g 随大球方位角 φ 的变化',
        yLabel: 'N·m',
        xLabel: 'φ (°)',
        height: 180,
        legend: [
          { label: 'τ_g(φ)', color: PALETTE.magenta },
          { label: '当前工作点', color: PALETTE.cyan },
        ],
        draw(g, w, h, exp) {
          drawTorqueCurve(this, g, w, h, exp);
        },
      }),
    ];
  }

  // ------------------------------------------------------------------ 场景
  _mesh(geo, material, cast = true, receive = true, parent = this.root) {
    const m = new THREE.Mesh(geo, material);
    m.castShadow = cast;
    m.receiveShadow = receive;
    parent.add(m);
    return m;
  }

  /** 新建一个由本实验独占的材质（释放实验时一并销毁） */
  _own(m) {
    m.userData.shared = false;
    return m;
  }

  /** 把沿 +X 的单位圆柱摆到 a→b 之间（半径 r） */
  _place(mesh, a, b, r) {
    _d.subVectors(b, a);
    const len = _d.length();
    if (!(len > 1e-9)) {
      mesh.visible = false;
      return;
    }
    mesh.visible = true;
    mesh.position.copy(a);
    mesh.quaternion.setFromUnitVectors(_x, _d.multiplyScalar(1 / len));
    mesh.scale.set(len, r, r);
  }

  build() {
    const { mat } = this.ctx;
    this.allocState(P.STATE_SIZE);
    this._syncParams();

    // —— 减振基座：橡胶垫 + 厚重石墩 + 台面板 ——
    const padGeo = new THREE.CylinderGeometry(0.045, 0.05, PAD_H, 24);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const pad = this._mesh(padGeo, mat.rubber);
        pad.position.set(sx * (BASE_W / 2 - 0.08), PAD_H / 2, sz * (BASE_D / 2 - 0.08));
      }
    }
    const stoneMat = this._own(mat.std({ color: 0x4a4e55, metalness: 0.05, roughness: 0.9, roughnessMap: mat.tex.micro }));
    const base = this._mesh(new THREE.BoxGeometry(BASE_W, BASE_H - 0.008, BASE_D), stoneMat);
    base.position.y = BASE_Y0 + (BASE_H - 0.008) / 2;
    const plateMat = this._own(mat.darkMetal.clone());
    plateMat.color.setHex(0x343940);
    plateMat.roughness = 0.62;
    const plate = this._mesh(new THREE.BoxGeometry(BASE_W - 0.04, 0.008, BASE_D - 0.04), plateMat);
    plate.position.y = TT_Y0 - 0.004;
    const boltGeo = new THREE.CylinderGeometry(0.008, 0.008, 0.006, 6);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const bolt = this._mesh(boltGeo, mat.chrome);
        bolt.position.set(sx * (BASE_W / 2 - 0.05), TT_Y0 + 0.003, sz * (BASE_D / 2 - 0.05));
      }
    }

    // —— 转台（可绕竖直轴转动）：台面 + 刻度盘 + 两个大铅球 + 手柄 ——
    this.turnGroup = new THREE.Group();
    this.root.add(this.turnGroup);
    this.turntable = this._mesh(new THREE.CylinderGeometry(1, 1, TT_H, 72), plateMat, true, true, this.turnGroup);
    const dialTex = drawnTexture(drawDial, { w: 1024, h: 1024 });
    const dialMat = this._own(mat.std({ map: dialTex, transparent: true, metalness: 0.3, roughness: 0.6 }));
    this.dial = this._mesh(new THREE.RingGeometry(0.9, 0.985, 96).rotateX(-Math.PI / 2), dialMat, false, true, this.turnGroup);
    this.dial.position.y = TT_TOP + 0.0008;
    const leadMat = this._own(mat.std({ color: 0x5c626b, metalness: 0.55, roughness: 0.72, roughnessMap: mat.tex.micro }));
    this.leadMat = leadMat;
    const sphereGeo = new THREE.SphereGeometry(1, 40, 28);
    this.bigA = this._mesh(sphereGeo, leadMat, true, true, this.turnGroup);
    this.bigB = this._mesh(sphereGeo, leadMat, true, true, this.turnGroup);
    const postGeo = new THREE.CylinderGeometry(0.009, 0.013, 1, 16);
    this.bigPostA = this._mesh(postGeo, mat.steel, true, true, this.turnGroup);
    this.bigPostB = this._mesh(postGeo, mat.steel, true, true, this.turnGroup);
    const ringGeo = new THREE.TorusGeometry(0.014, 0.0035, 10, 28);
    this.bigRingA = this._mesh(ringGeo, mat.brass, true, false, this.turnGroup);
    this.bigRingB = this._mesh(ringGeo, mat.brass, true, false, this.turnGroup);
    // 手柄
    this.handle = new THREE.Group();
    this.turnGroup.add(this.handle);
    const hPost = this._mesh(new THREE.CylinderGeometry(0.007, 0.007, 0.075, 16), mat.steel, true, true, this.handle);
    hPost.position.y = 0.0375;
    const hGrip = this._mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.05, 24), mat.brass, true, true, this.handle);
    hGrip.position.y = 0.085;
    // 固定指针（指示大球方位角）
    const pointer = this._mesh(new THREE.BoxGeometry(0.012, 0.006, 0.05), mat.brass, true, true);
    pointer.position.set(0, TT_TOP + 0.004, 0.25);

    // —— 玻璃罩内的扭秤：悬丝 + 横梁 + 小铅球 + 反射镜 ——
    this.beamGroup = new THREE.Group();
    this.beamGroup.position.y = Y_BEAM;
    this.root.add(this.beamGroup);
    const rodGeo = new THREE.CylinderGeometry(1, 1, 1, 12).rotateZ(Math.PI / 2);
    this.beam = this._mesh(rodGeo, mat.aluminum, true, true, this.beamGroup);
    this.ballA = this._mesh(sphereGeo, leadMat, true, true, this.beamGroup);
    this.ballB = this._mesh(sphereGeo, leadMat, true, true, this.beamGroup);
    const mirrorMat = this._own(mat.std({ color: 0xdde6f0, metalness: 1, roughness: 0.12 }));
    const mirror = this._mesh(new THREE.BoxGeometry(0.004, 0.03, 0.036), mirrorMat, false, false, this.beamGroup);
    mirror.position.set(-0.002, MIRROR_Y, 0);
    const mirrorBack = this._mesh(new THREE.BoxGeometry(0.006, 0.036, 0.04), plateMat, true, true, this.beamGroup);
    mirrorBack.position.set(0.003, MIRROR_Y, 0);
    const fiberMat = this._own(mat.std({ color: 0x9aa3ad, metalness: 0.6, roughness: 0.5 }));
    this.fiber = this._mesh(new THREE.CylinderGeometry(1, 1, 1, 8), fiberMat, false, false);
    // 玻璃罩与顶盖
    const glassMat = this._own(mat.phys({ color: 0xbfe6ff, metalness: 0, roughness: 0.04, transparent: true, opacity: 0.06, envMapIntensity: 0.5, depthWrite: false, side: THREE.FrontSide }));
    this.glass = this._mesh(new THREE.CylinderGeometry(1, 1, 1, 64, 1, true), glassMat, false, false);
    this.lid = this._mesh(new THREE.CylinderGeometry(1, 1, 0.016, 48), plateMat, true, true);
    this.rim = this._mesh(new THREE.TorusGeometry(1, 0.006, 10, 64).rotateX(Math.PI / 2), mat.brass, true, false);
    // 黄铜夹头与调节旋钮
    const chuck = this._mesh(new THREE.CylinderGeometry(0.014, 0.018, 0.03, 24), mat.brass, true, true);
    chuck.position.y = Y_TOP + 0.03;
    const knob = this._mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.01, 32), mat.brass, true, true);
    knob.position.y = Y_TOP + 0.052;
    const knobCap = this._mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.014, 16), mat.steel, true, true);
    knobCap.position.y = Y_TOP + 0.062;

    // —— 光学杠杆：激光器 + 入射/反射光束 + 标尺 ——
    const laser = new THREE.Group();
    this.root.add(laser);
    laser.position.set(Math.cos(LASER_AZ), Y_BEAM, Math.sin(LASER_AZ));
    laser.rotation.y = Math.atan2(-Math.cos(LASER_AZ), -Math.sin(LASER_AZ)); // 镜筒指向悬丝轴
    const lBody = this._mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.09, 24).rotateX(Math.PI / 2), mat.blackAnodized, true, true, laser);
    lBody.position.z = -0.045;
    const lRing = this._mesh(new THREE.CylinderGeometry(0.0175, 0.0175, 0.012, 24).rotateX(Math.PI / 2), mat.brass, true, false, laser);
    lRing.position.z = -0.012;
    const lTip = this._mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.004, 16).rotateX(Math.PI / 2), mat.glow(0xff5a5a, 2.6), false, false, laser);
    lTip.position.z = -0.004;
    const lPost = this._mesh(new THREE.CylinderGeometry(0.008, 0.008, Y_BEAM - 0.016, 16), mat.steel, true, true, laser);
    lPost.position.set(0, -(Y_BEAM - 0.016) / 2 - 0.016, -0.045);
    const lFoot = this._mesh(new THREE.CylinderGeometry(0.035, 0.04, 0.012, 24), plateMat, true, true, laser);
    lFoot.position.set(0, -Y_BEAM + 0.006, -0.045);
    const beamMat = this._own(new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff4a4a).multiplyScalar(1.5), transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending, depthWrite: false }));
    const beamGeo = new THREE.CylinderGeometry(1, 1, 1, 8).rotateZ(Math.PI / 2);
    this.beamIn = this._mesh(beamGeo, beamMat, false, false);
    this.beamOut = this._mesh(beamGeo, beamMat, false, false);
    // 标尺
    const ruler = new THREE.Group();
    this.root.add(ruler);
    ruler.position.set(Math.cos(RULER_AZ), Y_BEAM, Math.sin(RULER_AZ));
    ruler.rotation.y = Math.atan2(-Math.cos(RULER_AZ), -Math.sin(RULER_AZ)); // 刻度面朝向小镜
    const rulerTex = drawnTexture(drawRuler, { w: 2048, h: 64 });
    const rulerMat = this._own(mat.std({ map: rulerTex, metalness: 0.3, roughness: 0.6 }));
    const rFace = this._mesh(new THREE.PlaneGeometry(RULER_LEN, 0.045), rulerMat, false, true, ruler);
    rFace.position.z = 0.006;
    const rBack = this._mesh(new THREE.BoxGeometry(RULER_LEN + 0.01, 0.055, 0.01), plateMat, true, true, ruler);
    const rPost = this._mesh(new THREE.CylinderGeometry(0.008, 0.008, Y_BEAM - 0.03, 16), mat.steel, true, true, ruler);
    rPost.position.set(0, -(Y_BEAM - 0.03) / 2 - 0.03, -0.004);
    const rFoot = this._mesh(new THREE.CylinderGeometry(0.035, 0.04, 0.012, 24), plateMat, true, true, ruler);
    rFoot.position.set(0, -Y_BEAM + 0.006, -0.004);
    this.spot = this._mesh(new THREE.SphereGeometry(0.006, 16, 12), mat.glow(0xff5a5a, 2.6), false, false);

    // —— 读数屏、接线柱、旋钮与线缆 ——
    const box = new THREE.Group();
    this.root.add(box);
    box.position.set(0.42, BASE_Y0 + BASE_H, 0.3);
    box.rotation.y = -0.5;
    const cBody = this._mesh(new THREE.BoxGeometry(0.14, 0.05, 0.09), mat.plasticBlack, true, true, box);
    cBody.position.y = 0.025;
    const cLcd = this._mesh(new THREE.PlaneGeometry(0.08, 0.028).rotateX(-Math.PI / 2), mat.glow(0x58dcff, 1.2), false, false, box);
    cLcd.position.set(-0.02, 0.0506, 0);
    const cKnob = this._mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.012, 20), mat.brass, true, true, box);
    cKnob.position.set(0.045, 0.056, 0.02);
    const termGeo = new THREE.CylinderGeometry(0.005, 0.005, 0.016, 12);
    for (const sz of [-1, 1]) {
      const t = this._mesh(termGeo, mat.brass, true, false, box);
      t.position.set(0.045, 0.058, -0.025 + sz * 0.012);
    }
    this.root.add(
      tubeCable(
        [
          [0.42, BASE_Y0 + BASE_H + 0.04, 0.26],
          [0.4, BASE_Y0 + BASE_H + 0.01, 0.2],
          [0.44, BASE_Y0 + BASE_H + 0.006, 0.1],
          [0.5, 0.02, -0.06],
          [0.52, 0.014, -0.2],
          [0.5, 0.014, -0.34],
        ],
        0.004,
        mat.rubber
      )
    );

    // —— 矢量与频闪丝带 ——
    this.vecF = [new VectorArrow({ color: 0xff6fb5, intensity: 1.8, radius: 0.004, headLength: 0.03, headRadius: 0.011 }), new VectorArrow({ color: 0xff6fb5, intensity: 1.8, radius: 0.004, headLength: 0.03, headRadius: 0.011 })];
    this.vecTau = new VectorArrow({ color: 0x6fe6ff, intensity: 1.8, radius: 0.0045, headLength: 0.03, headRadius: 0.012 });
    for (const a of this.vecF) this.root.add(a.group);
    this.root.add(this.vecTau.group);
    this.ribbon = new Trail({ max: RIB_N, color: 0xff5a5a, width: 1.9, fade: true, minStep: 0 });
    this.root.add(this.ribbon.line);

    // —— 空间标签（世界坐标）——
    const L = this.ctx.labels;
    const world = (x, y, z) => _w.set(x, y + LAB.benchY, z);
    this.labTh = L.add({
      text: () => `θ = ${(this.state[P.S.th] * 1e3).toFixed(4)} mrad（画面 ×${Number(this.params.gain).toPrecision(2)}）`,
      position: () => world(0, Y_BEAM + 0.075, 0),
      color: 'cyan',
      cls: 'plain',
      offset: [0, -4],
    });
    this.labTau = L.add({
      text: () => `τ_g = ${P.torque(this.state[P.S.th], this.p).toExponential(2)} N·m`,
      position: () => world(0, Y_TOP + 0.09, 0),
      color: 'magenta',
      offset: [0, -6],
    });
    this.labSpot = L.add({
      text: () => `光斑 x = ${(P.spotX(this.state[P.S.th], this.params.L) * 1e3).toFixed(4)} mm`,
      position: () => world(this.spot.position.x, this.spot.position.y + 0.045, this.spot.position.z),
      color: 'amber',
      offset: [0, -4],
    });
    this.labPhi = L.add({
      text: () => `大球方位 φ = ${this.params.phi.toFixed(1)}°`,
      position: () => world(0, TT_TOP + 0.05, this._geo.ttR + 0.03),
      color: 'green',
      offset: [0, -4],
    });
    this.labG = L.add({
      text: () => {
        const m = this.measured();
        return m ? `G = ${m.G.toExponential(3)}` : 'G = —（等待测量）';
      },
      position: () => world(0.42, BASE_Y0 + BASE_H + 0.09, 0.3),
      color: 'white',
      cls: 'plain',
      offset: [0, -4],
    });
    this._labels.push(this.labTh, this.labTau, this.labSpot, this.labPhi, this.labG);

    // —— 拖拽大铅球 / 手柄 / 转台：绕竖直轴转动转台 ——
    const plane = () => new THREE.Plane(new THREE.Vector3(0, 1, 0), -(LAB.benchY + Y_BEAM));
    const opts = {
      plane,
      keepOffset: false,
      onStart: (pt) => {
        this._wasPaused = this.ctx.app.sim.paused;
        this.ctx.app.sim.paused = true;
        this._grab = Math.atan2(pt.z, pt.x) - this.params.phi * DEG; // 抓取点方位与当前方位之差
      },
      onDrag: (pt) => {
        let deg = (Math.atan2(pt.z, pt.x) - this._grab) / DEG;
        deg = ((((deg + 180) % 360) + 360) % 360) - 180;
        this.setParam('phi', Math.round(deg * 10) / 10);
      },
      onEnd: () => {
        this.ctx.app.sim.paused = this._wasPaused;
        this.ctx.app.ui.syncTransport();
      },
      onHover: (on) => this.leadMat.emissive.setScalar(on ? 0.16 : 0),
    };
    for (const o of [this.bigA, this.bigB, this.handle, this.turntable]) this.ctx.drag.add(o, opts);

    this.layout();
  }

  /** 依据参数重排器材 */
  layout() {
    if (!this.beam) return;
    const q = this.params;
    const d = q.d;
    const R = Math.hypot(d, q.r);
    const rs = Math.min(ballRadius(q.m), 0.03);
    const glassR = Math.min(d + rs + 0.022, 0.16);
    const rb = Math.max(0.026, Math.min(ballRadius(q.M), R - glassR - 0.008, 0.09));
    const ttR = Math.max(R + rb + 0.06, glassR + 0.08);
    this._geo = { rs, rb, glassR, R, ttR };

    // 横梁、小球、悬丝
    this.beam.scale.set(2 * d, 0.0035, 0.0035);
    this.ballA.position.set(d, 0, 0);
    this.ballB.position.set(-d, 0, 0);
    this.ballA.scale.setScalar(rs);
    this.ballB.scale.setScalar(rs);
    const fl = Y_TOP - Y_BEAM;
    this.fiber.scale.set(0.0014, fl, 0.0014);
    this.fiber.position.y = Y_BEAM + fl / 2;
    // 玻璃罩、顶盖
    const gh = Y_TOP - TT_TOP;
    this.glass.scale.set(glassR, gh, glassR);
    this.glass.position.y = TT_TOP + gh / 2;
    this.lid.scale.set(glassR * 1.05, 1, glassR * 1.05);
    this.lid.position.y = Y_TOP + 0.008;
    this.rim.scale.set(glassR, 1, glassR);
    this.rim.position.y = TT_TOP + 0.004;
    // 转台、大球、刻度盘、手柄
    this.turntable.scale.set(ttR, 1, ttR);
    this.turntable.position.y = TT_Y0 + TT_H / 2;
    this.dial.scale.set(ttR, 1, ttR);
    const postH = Math.max(0.006, Y_BEAM - rb - TT_TOP);
    for (const [ball, post, ring, s] of [
      [this.bigA, this.bigPostA, this.bigRingA, 1],
      [this.bigB, this.bigPostB, this.bigRingB, -1],
    ]) {
      ball.position.set(s * R, Y_BEAM, 0);
      ball.scale.setScalar(rb);
      post.scale.set(1, postH, 1);
      post.position.set(s * R, TT_TOP + postH / 2, 0);
      ring.position.set(s * R, Y_BEAM + rb + 0.012, 0);
      ring.rotation.y = Math.PI / 2;
    }
    this.handle.position.set(0, TT_TOP, -(ttR - 0.035));
    // 标尺与激光器位置（随 L 变化）
    const Lr = q.L;
    this._rulerPos.set(Math.cos(RULER_AZ) * Lr, Y_BEAM, Math.sin(RULER_AZ) * Lr);
    this._rulerDir.set(-Math.sin(RULER_AZ), 0, Math.cos(RULER_AZ));
    this._laserTip.set(Math.cos(LASER_AZ) * (Lr - 0.012), Y_BEAM + MIRROR_Y * 0, Math.sin(LASER_AZ) * (Lr - 0.012));
    this._laserTip.y = Y_BEAM + MIRROR_Y;
  }

  // ------------------------------------------------------------------ 物理
  /** 把界面参数同步到物理内核 */
  _syncParams() {
    const q = this.params;
    Object.assign(this.p, { M: q.M, m: q.m, d: q.d, r: q.r, T0: q.T0, b: q.b, L: q.L, phi: q.phi * DEG });
    P.refresh(this.p);
    this._ths = P.equilibrium(this.p);
    this._tauRef = Math.abs(this.p.kappa * this._ths) || 1e-12;
    this._fRef = (this.p.G * this.p.M * this.p.m) / (this.p.r * this.p.r) || 1e-12;
  }

  /** 器材参数变化：重新推导并清空测量 */
  _onApparatus() {
    if (this.state.length) {
      P.clearMeasure(this.state);
      this.state[P.S.E0] = P.energy(this.state, this.p);
    }
    this._syncParams();
    if (this.state.length) this.state[P.S.E0] = P.energy(this.state, this.p);
    this.layout();
  }

  /** 几何（d / r）变化：记录平方反比参考点，并让大球保持近位 */
  _onGeom() {
    const s = this.state;
    if (s.length) {
      const m = P.measure(s, this.p);
      s[P.S.rRef] = this.p.r;
      s[P.S.thRef] = m ? m.theta_s : this._ths;
    }
    this._onApparatus();
    const deg = P.phiNear(this.p) / DEG;
    if (Math.abs(this.params.phi - deg) > 1e-9) {
      this.params.phi = deg;
      this._onPhi();
      this.ctx.ui?.onParamChanged?.('phi', deg);
    }
  }

  /** 大球方位变化：平衡位置改变，重新开始测量 */
  _onPhi() {
    if (!this.state.length) return;
    this.p.phi = this.params.phi * DEG;
    this._ths = P.equilibrium(this.p);
    this._tauRef = Math.abs(this.p.kappa * this._ths) || 1e-12;
    P.clearMeasure(this.state);
    this.state[P.S.E0] = P.energy(this.state, this.p);
  }

  _initState() {
    const q = this.params;
    this._syncParams();
    const s = this.state;
    s.fill(0);
    s[P.S.th] = q.th0 * 1e-3;
    s[P.S.E0] = P.energy(s, this.p);
    this._swap = null;
    this._rib.n = 0;
    this._rib.head = 0;
    this.layout();
  }

  _afterReset() {
    this.ribbon?.reset();
  }

  onSeek() {
    this.ribbon?.reset();
    this._rib.n = 0;
    this._rib.head = 0;
  }

  _step(h) {
    const s = this.state;
    const q = this.params;
    this.p.phi = q.phi * DEG; // 大球方位可被拖拽实时改变
    P.step(s, h * q.rate, this.p);
    if (s[P.S.stage] === 1 && s[P.S.n] >= 2) s[P.S.stage] = 2;
    if (this._autoSwap != null && this.time >= this._autoSwap) {
      this._autoSwap = null;
      this.swapSides();
    }
  }

  /** 在线测量结果（数据不足时为 null） */
  measured() {
    return P.measure(this.state, this.p);
  }

  /** 机械能相对误差（以振荡能量 ½κθ_s² 归一） */
  energyError() {
    const E = P.energy(this.state, this.p);
    const scale = 0.5 * this.p.kappa * this._ths * this._ths;
    return scale > 0 ? Math.abs(E - this.state[P.S.E0]) / scale : 0;
  }

  // ------------------------------------------------------------------ 操作
  /** 把转台转到另一侧（φ → −φ），平衡位置移动 2θ_s */
  swapSides() {
    const s = this.state;
    const near = P.phiNear(this.p) / DEG;
    const m = P.measure(s, this.p);
    s[P.S.eq0] = m ? m.theta_s : this._ths;
    s[P.S.stage] = 1;
    P.clearMeasure(s);
    const cur = this.params.phi;
    const to = Math.abs(cur - near) <= Math.abs(cur + near) ? -near : near;
    this._swap = { from: cur, to, k: 0, dur: 1.2 };
    this.ctx.ui.toast(`大球换边：φ ${cur.toFixed(1)}° → ${to.toFixed(1)}°，平衡位置移动 2θ_s ≈ ${(2 * Math.abs(s[P.S.eq0]) * 1e3).toFixed(4)} mrad`, 'info', 4200);
  }

  /** 大球转到横梁轴线（φ = 0）：引力矩为零 */
  toAxis() {
    this._swap = null;
    this.setParam('phi', 0);
    this.ctx.ui.toast('大球已转到横梁轴线：引力矩几乎为零，横梁做自由扭摆', 'info');
  }

  remeasure() {
    P.clearMeasure(this.state);
    this.state[P.S.stage] = 0;
    this.ctx.ui.toast('已清空转折点记录，重新开始测量', 'info');
  }

  restBeam() {
    this._set({ th0: 0 });
    this.ctx.app.reset();
    this.ctx.ui.refreshParams();
  }

  // ------------------------------------------------------------------ 显示开关
  onShowChange(key, v) {
    if (key === 'vectors') {
      for (const a of this.vecF) a.setVisible(v);
      this.vecTau.setVisible(v);
    } else if (key === 'trails') {
      this.ribbon.setVisible(v);
    } else if (key === 'labels') {
      for (const l of this._labels) l.setVisible(v);
    }
  }

  // ------------------------------------------------------------------ 画面同步
  sync(alpha, realDt = 1 / 60) {
    const q = this.params;
    const s = this.state;
    const p = this.p;
    const g = this._geo;

    // ① 大球换边动画（按真实时间推进，暂停时也能转）
    if (this._swap) {
      const sw = this._swap;
      sw.k = Math.min(1, sw.k + realDt / sw.dur);
      const e = sw.k * sw.k * (3 - 2 * sw.k);
      const v = sw.k >= 1 ? sw.to : sw.from + (sw.to - sw.from) * e;
      if (sw.k >= 1) this._swap = null;
      this.setParam('phi', v);
    }

    // ② 横梁与转台（画面摆角按显示放大倍数放大）
    const th = this.s(P.S.th, alpha);
    const thD = Math.max(-TH_MAX, Math.min(TH_MAX, th * q.gain));
    this.beamGroup.rotation.y = -thD;
    this.turnGroup.rotation.y = -q.phi * DEG;

    // ③ 光斑与反射光束（x = 2Lθ，按同一倍数放大显示）
    const xD = Math.max(-SPOT_MAX, Math.min(SPOT_MAX, P.spotX(thD, q.L)));
    _a.copy(this._rulerPos).addScaledVector(this._rulerDir, xD);
    this.spot.position.copy(_a);
    _b.set(0, Y_BEAM + MIRROR_Y, 0);
    this._place(this.beamOut, _b, _a, 0.0022);
    this._place(this.beamIn, this._laserTip, _b, 0.0022);

    // ④ 矢量：小球所受引力（品红，指向大球）与扭丝回复力矩（青色）
    const F = P.force(th, p);
    const fl = Math.min(0.3, VEC_LEN * (F / this._fRef));
    const cs = Math.cos(thD);
    const sn = Math.sin(thD);
    const cp = Math.cos(q.phi * DEG);
    const sp = Math.sin(q.phi * DEG);
    for (let i = 0; i < 2; i++) {
      const sg = i === 0 ? 1 : -1;
      _a.set(sg * g.R * cp, Y_BEAM, sg * g.R * sp);
      _b.set(sg * q.d * cs, Y_BEAM, sg * q.d * sn);
      _v.subVectors(_a, _b);
      const len = _v.length();
      if (len > 1e-6) _v.multiplyScalar(fl / len);
      this.vecF[i].set(_b, _v);
    }
    const tl = Math.min(0.3, VEC_LEN * (Math.abs(p.kappa * th) / this._tauRef));
    this.vecTau.set(_a.set(0, Y_BEAM + 0.05, 0), _v.set(0, th >= 0 ? -tl : tl, 0));

    // ⑤ 频闪丝带：把最近 RIB_WIN 秒的光斑位移画成一条竖直的时间–位移曲线
    const tNow = this.time - (1 - alpha) * this.physicsDt;
    const H = this._rib;
    H.t[H.head] = tNow;
    H.x[H.head] = xD;
    H.head = (H.head + 1) % RIB_N;
    if (H.n < RIB_N) H.n++;
    const tr = this.ribbon;
    tr.reset();
    for (let k = 0; k < H.n; k++) {
      const j = (H.head - H.n + k + RIB_N * 2) % RIB_N;
      const age = tNow - H.t[j];
      if (age > RIB_WIN || age < 0) continue;
      _a.copy(this._rulerPos).addScaledVector(this._rulerDir, H.x[j]);
      _a.y += RIB_Y0 + age * RIB_RATE;
      tr._push(_a.x, _a.y, _a.z);
    }
    tr.update();
  }

  readouts() {
    const s = this.state;
    const p = this.p;
    const q = this.params;
    const m = this.measured();
    const th = s[P.S.th];
    const x = P.spotX(th, q.L);
    const err = this.energyError();
    const lossy = q.b > 0;
    return [
      { label: '摆角 θ', value: (th * 1e3).toFixed(4), unit: 'mrad', tone: 'a' },
      { label: '光斑位移 x = 2Lθ', value: (x * 1e3).toFixed(4), unit: 'mm', tone: 'a' },
      { label: '实测周期 T', value: m ? m.T.toFixed(2) : '—', unit: m ? 's' : '', tone: 'b' },
      { label: '平衡偏转角 θ_s', value: m ? (m.theta_s * 1e3).toFixed(4) : '—', unit: m ? 'mrad' : '' },
      { label: '扭力系数 κ', value: sciHtml(p.kappa, 3), unit: 'N·m/rad', html: true },
      { label: '引力矩 τ_g', value: sciHtml(P.torque(th, p), 3), unit: 'N·m', html: true },
      { label: '测得的 G', value: m ? sciHtml(m.G, 3) : '—', unit: 'm³·kg⁻¹·s⁻²', html: true, tone: m ? 'good' : '' },
      { label: '地球质量 M_⊕', value: m ? sciHtml(m.M_earth, 3) : '—', unit: 'kg', html: true },
      { label: '大球方位角 φ', value: q.phi.toFixed(1), unit: '°' },
      { label: '转动惯量 I', value: sciHtml(p.I, 3), unit: 'kg·m²', html: true },
      { label: lossy ? '机械能变化 |ΔE/E₀|' : '能量相对误差 |ΔE/E₀|', value: sciHtml(err, 1), unit: '', html: true, tone: lossy ? 'warn' : err < 1e-6 ? 'good' : 'warn' },
    ];
  }

  series() {
    const s = this.state;
    const p = this.p;
    const q = this.params;
    return {
      theta: s[P.S.th],
      omega: s[P.S.om],
      spot_mm: P.spotX(s[P.S.th], q.L) * 1e3,
      tau_g: P.torque(s[P.S.th], p),
      phi_deg: q.phi,
      E: P.energy(s, p),
      T_meas: s[P.S.T],
      theta_eq: s[P.S.eq],
      G_meas: s[P.S.G],
      t_phys: s[P.S.tPhys],
    };
  }
}

export function create(ctx) {
  return new CavendishExperiment(ctx);
}
