// ============================================================================
// 引力与轨道 · 物理内核（N 体问题）
//   纯数值模块：不 import three、不触碰 DOM，可直接在 Node 中校验
//   单位制：长度 AU、时间 年、质量 太阳质量 M☉
//   引力常数 G = 4π² AU³/(M☉·yr²)  →  1 M☉ 中心天体的 1 AU 圆轨道周期恰为 1 年
//   状态布局：每个天体占 4 个连续量 [x, y, vx, vy]，自偏移 o 起依次排列
//   积分器：四阶 Yoshida 辛积分（保持辛结构，长时间演化无长期能量漂移）
// ============================================================================

export const G = 4 * Math.PI * Math.PI; // AU³/(M☉·yr²)
export const KMS = 4.74; // 1 AU/yr = 4.74 km/s
export const KMS2 = KMS * KMS; // (AU/yr)² → (km/s)²
export const MAX_BODIES = 8;

// —— 四阶 Yoshida 辛积分系数（w₁ = 1/(2 − 2^{1/3})，w₀ = 1 − 2w₁）——
const CBRT2 = Math.cbrt(2);
const W1 = 1 / (2 - CBRT2);
const W0 = -CBRT2 / (2 - CBRT2);
const C1 = W1 / 2; // 位置漂移系数（首尾）
const C2 = (W0 + W1) / 2; // 位置漂移系数（中间两次）
const D1 = W1; // 速度冲击系数（首尾）
const D2 = W0; // 速度冲击系数（中间）

/** 轨道根数计算的临时对象 */
const _bc = { m: 0, x: 0, y: 0, vx: 0, vy: 0 };

/**
 * 天体系统：质量数组 + 状态数组（可与实验的 this.state 共用同一块内存）
 *   s: 状态数组（长度 ≥ o + 4·capacity），o: 起始偏移，soft: 引力软化长度（AU）
 */
export class System {
  constructor({ s = null, o = 0, capacity = MAX_BODIES, soft = 0.005 } = {}) {
    this.capacity = capacity;
    this.s = s || new Float64Array(capacity * 4);
    this.o = o;
    this.n = 0;
    this.m = new Float64Array(capacity);
    this.soft = soft;
    this.acc = new Float64Array(capacity * 2);
  }

  clear() {
    this.n = 0;
  }

  /** 追加一个天体，返回其索引；容量已满时返回 −1 */
  addBody(m, x, y, vx = 0, vy = 0) {
    return addBody(this, m, x, y, vx, vy);
  }

  /** 以固定步长 h（年）推进一个辛积分步 */
  step(h) {
    step(this, h);
  }

  energy() {
    return energy(this);
  }

  energyScale() {
    return energyScale(this);
  }

  angularMomentum() {
    return angularMomentum(this);
  }

  totalMass() {
    return totalMass(this);
  }

  /** 第 i 个天体相对 ref（默认 0 号主星；−1 表示系统质心）的轨道根数 */
  elements(i, ref = 0, out = {}) {
    return elements(this, i, ref, out);
  }

  accelerations(out = this.acc) {
    return accelerations(this, out);
  }

  /** 把质心移到原点、总线动量归零 */
  center() {
    center(this);
  }
}

/** 新建一个天体系统 */
export function createSystem(opts = {}) {
  return new System(opts);
}

/** 追加一个天体：质量 m，位置 (x, y)，速度 (vx, vy) */
export function addBody(sys, m, x, y, vx = 0, vy = 0) {
  if (sys.n >= sys.capacity) return -1;
  const i = sys.n++;
  sys.m[i] = m;
  const k = sys.o + 4 * i;
  sys.s[k] = x;
  sys.s[k + 1] = y;
  sys.s[k + 2] = vx;
  sys.s[k + 3] = vy;
  return i;
}

/**
 * 计算全部天体的加速度（out[2i], out[2i+1] = aₓ, a_y）
 * 引力采用软化形式 F ∝ r/(r² + ε²)^{3/2}，避免天体重合时出现奇点
 */
export function accelerations(sys, out = sys.acc) {
  const { s, o, n, m } = sys;
  const e2 = sys.soft * sys.soft;
  for (let i = 0; i < n; i++) {
    out[2 * i] = 0;
    out[2 * i + 1] = 0;
  }
  for (let i = 0; i < n; i++) {
    const xi = s[o + 4 * i];
    const yi = s[o + 4 * i + 1];
    const gi = G * m[i];
    for (let j = i + 1; j < n; j++) {
      const dx = s[o + 4 * j] - xi;
      const dy = s[o + 4 * j + 1] - yi;
      const r2 = dx * dx + dy * dy + e2;
      const inv = 1 / (r2 * Math.sqrt(r2));
      const fx = dx * inv;
      const fy = dy * inv;
      const gj = G * m[j];
      out[2 * i] += gj * fx;
      out[2 * i + 1] += gj * fy;
      out[2 * j] -= gi * fx;
      out[2 * j + 1] -= gi * fy;
    }
  }
  return out;
}

function drift(sys, c) {
  const { s, o, n } = sys;
  for (let i = 0; i < n; i++) {
    const k = o + 4 * i;
    s[k] += c * s[k + 2];
    s[k + 1] += c * s[k + 3];
  }
}

function kick(sys, d) {
  const { s, o, n } = sys;
  const a = accelerations(sys);
  for (let i = 0; i < n; i++) {
    const k = o + 4 * i;
    s[k + 2] += d * a[2 * i];
    s[k + 3] += d * a[2 * i + 1];
  }
}

/** 四阶 Yoshida 辛积分：4 次位置漂移 + 3 次速度冲击（每步 3 次力计算） */
export function step(sys, h) {
  drift(sys, C1 * h);
  kick(sys, D1 * h);
  drift(sys, C2 * h);
  kick(sys, D2 * h);
  drift(sys, C2 * h);
  kick(sys, D1 * h);
  drift(sys, C1 * h);
}

/** 系统总机械能（动能 + 引力势能） */
export function energy(sys) {
  const { s, o, n, m } = sys;
  const e2 = sys.soft * sys.soft;
  let T = 0;
  let V = 0;
  for (let i = 0; i < n; i++) {
    const k = o + 4 * i;
    T += 0.5 * m[i] * (s[k + 2] * s[k + 2] + s[k + 3] * s[k + 3]);
    for (let j = i + 1; j < n; j++) {
      const dx = s[o + 4 * j] - s[k];
      const dy = s[o + 4 * j + 1] - s[k + 1];
      V -= (G * m[i] * m[j]) / Math.sqrt(dx * dx + dy * dy + e2);
    }
  }
  return T + V;
}

/** 能量标度（恒为正），用于把能量误差归一化，避免 E₀ ≈ 0 时除零 */
export function energyScale(sys) {
  const { s, o, n, m } = sys;
  const e2 = sys.soft * sys.soft;
  let T = 0;
  let V = 0;
  for (let i = 0; i < n; i++) {
    const k = o + 4 * i;
    T += 0.5 * m[i] * (s[k + 2] * s[k + 2] + s[k + 3] * s[k + 3]);
    for (let j = i + 1; j < n; j++) {
      const dx = s[o + 4 * j] - s[k];
      const dy = s[o + 4 * j + 1] - s[k + 1];
      V += (G * m[i] * m[j]) / Math.sqrt(dx * dx + dy * dy + e2);
    }
  }
  return T + V;
}

/** 系统总角动量（垂直于轨道面的分量） */
export function angularMomentum(sys) {
  const { s, o, n, m } = sys;
  let L = 0;
  for (let i = 0; i < n; i++) {
    const k = o + 4 * i;
    L += m[i] * (s[k] * s[k + 3] - s[k + 1] * s[k + 2]);
  }
  return L;
}

export function totalMass(sys) {
  let M = 0;
  for (let i = 0; i < sys.n; i++) M += sys.m[i];
  return M;
}

/** 系统质心（位置与速度） */
export function barycenter(sys, out = {}) {
  const { s, o, n, m } = sys;
  let M = 0;
  let x = 0;
  let y = 0;
  let vx = 0;
  let vy = 0;
  for (let i = 0; i < n; i++) {
    const k = o + 4 * i;
    const mi = m[i];
    M += mi;
    x += mi * s[k];
    y += mi * s[k + 1];
    vx += mi * s[k + 2];
    vy += mi * s[k + 3];
  }
  out.m = M;
  out.x = M > 0 ? x / M : 0;
  out.y = M > 0 ? y / M : 0;
  out.vx = M > 0 ? vx / M : 0;
  out.vy = M > 0 ? vy / M : 0;
  return out;
}

/** 把质心平移到原点，并使总线动量为零（之后质心保持静止） */
export function center(sys) {
  const b = barycenter(sys, _bc);
  if (!(b.m > 0)) return;
  const { s, o, n } = sys;
  for (let i = 0; i < n; i++) {
    const k = o + 4 * i;
    s[k] -= b.x;
    s[k + 1] -= b.y;
    s[k + 2] -= b.vx;
    s[k + 3] -= b.vy;
  }
}

/**
 * 轨道根数：第 i 个天体相对参考天体 ref 的二体近似
 *   ref = 0（默认）表示 0 号主星；ref = −1 表示系统质心（需已 center）
 *   返回：r 距离、v 速度、vr/vt 径向与切向速度、h 比角动量、eps 比机械能、
 *         a 半长轴、e 偏心率、T 周期、q 近心距、Q 远心距、mu 引力参数
 */
export function elements(sys, i, ref = 0, out = {}) {
  const { s, o, m } = sys;
  const k = o + 4 * i;
  let rx;
  let ry;
  let vx;
  let vy;
  let mu;
  if (ref < 0) {
    rx = s[k];
    ry = s[k + 1];
    vx = s[k + 2];
    vy = s[k + 3];
    mu = G * totalMass(sys);
  } else {
    const j = o + 4 * ref;
    rx = s[k] - s[j];
    ry = s[k + 1] - s[j + 1];
    vx = s[k + 2] - s[j + 2];
    vy = s[k + 3] - s[j + 3];
    mu = G * (m[i] + m[ref]);
  }
  const r = Math.hypot(rx, ry);
  const v2 = vx * vx + vy * vy;
  const v = Math.sqrt(v2);
  out.mu = mu;
  out.r = r;
  out.v = v;
  if (!(r > 1e-12) || !(mu > 0)) {
    out.vr = 0;
    out.vt = 0;
    out.h = 0;
    out.eps = 0;
    out.a = Infinity;
    out.e = 0;
    out.T = Infinity;
    out.q = 0;
    out.Q = Infinity;
    return out;
  }
  const h = rx * vy - ry * vx;
  const eps = 0.5 * v2 - mu / r;
  const ecc2 = 1 + (2 * eps * h * h) / (mu * mu);
  const e = Math.sqrt(ecc2 > 0 ? ecc2 : 0);
  let a = Infinity;
  let T = Infinity;
  if (Math.abs(eps) > 1e-14) {
    a = -mu / (2 * eps);
    if (eps < 0) T = 2 * Math.PI * Math.sqrt((a * a * a) / mu);
  }
  out.vr = (rx * vx + ry * vy) / r;
  out.vt = h / r;
  out.h = h;
  out.eps = eps;
  out.a = a;
  out.e = e;
  out.T = T;
  out.q = e < 1 ? a * (1 - e) : a * (1 - e);
  out.Q = e < 1 ? a * (1 + e) : Infinity;
  return out;
}

/** 圆轨道速度（引力参数 mu、轨道半径 r） */
export function circularSpeed(mu, r) {
  return Math.sqrt(mu / r);
}

/** 逃逸速度 */
export function escapeSpeed(mu, r) {
  return Math.sqrt((2 * mu) / r);
}

/** 开普勒第三定律：周期（年） */
export function keplerPeriod(mu, a) {
  return 2 * Math.PI * Math.sqrt((a * a * a) / mu);
}

/** 行星作用范围（希尔球近似）半径 */
export function sphereOfInfluence(a, mp, ms) {
  return mp > 0 && ms > 0 ? a * Math.pow(mp / ms, 0.4) : 0;
}

/** 霍曼转移：内轨道 r1 → 外轨道 r2 所需的切向速度与转移时间（圆轨道近似） */
export function hohmann(mu, r1, r2) {
  const at = (r1 + r2) / 2;
  const v1 = Math.sqrt(mu * (2 / r1 - 1 / at));
  const v2 = Math.sqrt(mu * (2 / r2 - 1 / at));
  return { a: at, v1, v2, time: Math.PI * Math.sqrt((at * at * at) / mu) };
}

// ---------------------------------------------------------------------------
// 场景初值常量（供 index.js 与 tests/orbit.mjs 共用，保证"同一份初值"）
// ---------------------------------------------------------------------------

/**
 * 三体 8 字形（Chenciner–Montgomery 等质量解）
 *   原始解在 G = 1、m = 1 单位下给出；本实验取长度 1 AU，
 *   令每个天体质量 m = 1/(4π²) M☉，则 G·m = 1，初值与周期（≈ 6.3259 年）保持不变
 */
export const FIGURE8 = {
  mass: 1 / (4 * Math.PI * Math.PI),
  period: 6.3259,
  x1: 0.97000436,
  y1: -0.24308753,
  v3x: -0.93240737,
  v3y: -0.86473146,
};

/**
 * 引力弹弓预设初值（由 Node 脚本数值搜索并复核）
 *   探测器从 0.4 AU 出发，沿霍曼转移轨道飞向 1.3 AU，在远日点附近被行星从后方追上并"拖"着加速。
 *   在 1.3 AU 处，探测器速度由 17.9 km/s 提高到 28.2 km/s（+57%），掠过后轨道 a ≈ 1.56 AU、Q ≈ 2.0 AU。
 *   行星质量取 0.03 M☉（约 31 倍木星质量的褐矮星），使弹弓效应在 1 AU 尺度内清晰可见。
 */
export const SLINGSHOT = {
  planetMass: 0.03,
  planetA: 1.3,
  planetAngle: 66.95, // 行星初始方位角（度）
  probeR: 0.4,
  probeV: 58.24, // 霍曼转移速度（km/s）
  probeAng: 0,
};
