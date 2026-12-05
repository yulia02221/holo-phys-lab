// ============================================================================
// 霍尔效应物理内核（纯 JS，SI 单位，不依赖 three / DOM）
//   · 复用 src/physics/em.js：元电荷、霍尔电压、霍尔系数、漂移速度
//   · 稳态：洛伦兹力与霍尔电场力平衡 → U_H = I·B·cosφ/(n·q·t)（带符号）
//   · 动态：dU_H/dt = (U_H∞ − U_H)/τ，用解析解逐步推进（无截断误差）
//   · 微观：N 个载流子的二维随机行走 + 漂移（Drude 散射），横向漂移随 U_H → U_H∞ 消失
//   · 变温：杂质电离区 / 饱和区 / 本征区三段 n(T)，晶格散射 μ ∝ T^(−3/2)
// ============================================================================
import { QE, hallVoltage, hallCoefficient, driftVelocity } from '../../physics/em.js';

export const SAMPLE_L = 0.09; // 霍尔片长度（米，沿电流方向 x）
export const SAMPLE_W = 0.045; // 霍尔片宽度（米，沿霍尔电压方向 y）
export const KB_EV = 8.617333262e-5; // 玻尔兹曼常量 (eV/K)
export const EPS0 = 8.8541878128e-12; // 真空介电常量 (F/m)
export const TAU_VIS = 0.2; // 画面中的电荷弛豫时间（秒，示意；真实值约 1e-13 s）
export const T_REF = 300; // 迁移率与载流子浓度的参考温度 (K)

/**
 * 样品材料：q 带符号（电子为负、空穴为正）
 *   n300 / mu300：300 K 时的载流子浓度 (m⁻³) 与迁移率 (m²/V·s)
 *   Eg：禁带宽度 (eV)；ni300：300 K 本征载流子浓度 (m⁻³)
 *   tf / dT：杂质电离（冻结）温度与过渡宽度 (K)；muExp：迁移率的温度指数
 */
export const MATERIALS = [
  { id: 0, name: 'N 型硅', short: 'N-Si', carrier: '电子', q: -QE, n300: 1.0e22, mu300: 0.14, Eg: 1.12, ni300: 1.0e10, eps: 11.7, tf: 100, dT: 18, muExp: -1.5 },
  { id: 1, name: 'P 型锗', short: 'P-Ge', carrier: '空穴', q: QE, n300: 1.0e21, mu300: 0.19, Eg: 0.66, ni300: 2.4e16, eps: 16.2, tf: 90, dT: 16, muExp: -1.5 },
  { id: 2, name: '金属铜', short: 'Cu', carrier: '自由电子', q: -QE, n300: 8.5e28, mu300: 4.3e-3, Eg: 0, ni300: 0, eps: 1, tf: 0, dT: 1, muExp: -1 },
];

export function materialOf(type) {
  const i = Math.max(0, Math.min(MATERIALS.length - 1, Math.round(Number(type) || 0)));
  return MATERIALS[i];
}

// ---------------------------------------------------------------------------
// 变温模型
// ---------------------------------------------------------------------------

/** 杂质电离分数 s(T)：低温电离不完全（载流子冻结），高温趋于 1（饱和区） */
export function ionFraction(T, tf, dT) {
  if (!(tf > 0)) return 1;
  return 1 / (1 + Math.exp((tf - T) / dT));
}

/** 本征载流子浓度 n_i(T) ∝ T^(3/2)·exp(−E_g/(2kT))，以 300 K 为基准 */
export function intrinsicDensity(m, T) {
  if (!(m.ni300 > 0)) return 0;
  return m.ni300 * (T / T_REF) ** 1.5 * Math.exp((-m.Eg / (2 * KB_EV)) * (1 / T - 1 / T_REF));
}

/**
 * 载流子浓度 n(T) = n₃₀₀·s(T)/s(300) + [n_i(T) − n_i(300)]
 *   · 杂质电离区（T < tf）：n 随 T 升高
 *   · 饱和区（tf ≪ T ≪ 本征区）：n ≈ n₃₀₀ 不变
 *   · 本征区（高温）：n 随 T 指数上升
 * 金属（tf = 0、ni300 = 0）n 与温度无关
 */
export function carrierDensity(m, n300, T) {
  const s = ionFraction(T, m.tf, m.dT) / ionFraction(T_REF, m.tf, m.dT);
  const n = n300 * s + (intrinsicDensity(m, T) - intrinsicDensity(m, T_REF));
  return Math.max(n, 1e12);
}

/** 迁移率 μ(T) = μ₃₀₀·(T/300)^muExp（半导体晶格散射 ∝ T^(−3/2)，金属 ∝ T^(−1)） */
export function mobilityAt(m, T) {
  return m.mu300 * (T / T_REF) ** m.muExp;
}

// ---------------------------------------------------------------------------
// 稳态量
// ---------------------------------------------------------------------------

/** 电导率 σ = n·|q|·μ */
export function conductivity(n, q, mu) {
  return n * Math.abs(q) * mu;
}

/** 稳态霍尔电压 U_H∞ = I·B·cosφ/(n·q·t)（带符号：电子为负、空穴为正） */
export function hallSteady(I, B, n, q, t, cosPhi = 1) {
  return hallVoltage(I, B * cosPhi, n, q, t);
}

/** 霍尔系数 R_H = 1/(n·q)（带符号） */
export function hallCoeff(n, q) {
  return hallCoefficient(n, q);
}

/** 载流子沿 x 的漂移速度（带符号：电子与电流方向相反） */
export function carrierDrift(I, n, q, w = SAMPLE_W, t = 5e-4) {
  return Math.sign(q) * driftVelocity(I, n, q, w * t);
}

/** 漂移速度大小 v_d = I/(n·|q|·w·t)（恒为正，用于读数） */
export function driftSpeed(I, n, q, w = SAMPLE_W, t = 5e-4) {
  return Math.abs(driftVelocity(I, n, q, w * t));
}

/** 霍尔角 θ_H = arctan(μ·B)，即 tanθ_H = μB */
export function hallAngle(mu, B) {
  return Math.atan(mu * B);
}

/** 真实电荷弛豫时间 τ = ε_r·ε₀/σ（量级 1e-13 s，画面中的建立过程为示意放慢） */
export function relaxationTime(m, n, mu) {
  return (m.eps * EPS0) / (n * Math.abs(m.q) * mu);
}

// ---------------------------------------------------------------------------
// 动态过程
// ---------------------------------------------------------------------------

/** 指数建立：U ← U∞ + (U − U∞)·e^(−h/τ)，即 dU/dt = (U∞ − U)/τ 的解析解 */
export function relax(U, Uinf, tau, h) {
  return Uinf + (U - Uinf) * Math.exp(-h / tau);
}

/**
 * 横向漂移速度 v_y = −sgn(q)·μ·B·v_x·(1 − U_H/U_H∞)
 *   由 v_y = (τ/m)·F_y 与 F_y = −q·v_x·B 得 v_y = −sgn(q)·μ·B·v_x
 *   平衡前（U_H < U_H∞）载流子向一侧偏转；平衡后（U_H → U_H∞）横向漂移消失
 *   等价于 v_y = v_d·(B/B_c)·(1 − U_H/U_H∞)，其中 B_c = 1/μ
 *   注意：同一电流与磁场方向下，电子与空穴都偏向同一侧（积累电荷的符号相反）
 */
export function transverseDrift(vx, mu, B, ratio, sgn = 1) {
  return -sgn * mu * B * vx * (1 - ratio);
}

// ---------------------------------------------------------------------------
// 载流子随机行走（Drude 模型）
// ---------------------------------------------------------------------------
const TWO_PI = Math.PI * 2;

/** xorshift32 伪随机数：状态存放在 s[i]（无符号 32 位，可精确存入 Float64） */
export function rand(s, i) {
  let x = s[i] | 0;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  s[i] = x >>> 0;
  return (x >>> 0) / 4294967296;
}

/** 初始化 N 个载流子：样品内均匀分布，热运动方向随机（每个占 3 个状态量：x、y、方向角） */
export function initCarriers(s, off, N, iRng, halfL = SAMPLE_L / 2, halfW = SAMPLE_W / 2) {
  for (let k = 0; k < N; k++) {
    const o = off + k * 3;
    s[o] = (rand(s, iRng) * 2 - 1) * halfL;
    s[o + 1] = (rand(s, iRng) * 2 - 1) * halfW;
    s[o + 2] = rand(s, iRng) * TWO_PI;
  }
}

/**
 * 推进 N 个载流子一个固定步长（二维随机行走 + 漂移）
 *   p = { vx, vy, vth, tau, halfL, halfW }
 *   · 每步以 h/τ 的概率随机改变速度方向（Drude 散射，平均自由时间 τ）
 *   · 横向边界反射（电荷在边缘积累），电流方向环绕（稳恒电流）
 */
export function stepCarriers(s, off, N, iRng, h, p) {
  const { vx, vy, vth, tau, halfL, halfW } = p;
  const pScatter = h / tau;
  const span = 2 * halfL;
  for (let k = 0; k < N; k++) {
    const o = off + k * 3;
    if (rand(s, iRng) < pScatter) s[o + 2] = rand(s, iRng) * TWO_PI; // 散射：速度方向随机改变
    const a = s[o + 2];
    let x = s[o] + (vx + vth * Math.cos(a)) * h;
    let y = s[o + 1] + (vy + vth * Math.sin(a)) * h;
    if (y > halfW) {
      y = 2 * halfW - y;
      s[o + 2] = -a;
    } else if (y < -halfW) {
      y = -2 * halfW - y;
      s[o + 2] = -a;
    }
    if (x > halfL) x -= span;
    else if (x < -halfL) x += span;
    s[o] = x;
    s[o + 1] = y;
  }
}

/** 载流子沿 y 的平均位置（用于检验横向漂移与积累） */
export function meanY(s, off, N) {
  let a = 0;
  for (let k = 0; k < N; k++) a += s[off + k * 3 + 1];
  return a / N;
}

// ---------------------------------------------------------------------------
// 数据处理
// ---------------------------------------------------------------------------

/**
 * 最小二乘直线拟合 y = k·x + b
 *   第 k 个数据点为 (s[ix + k·stride], s[iy + k·stride])
 *   返回 { slope, intercept, r2 }；点数不足或退化时返回 null
 */
export function linearFit(s, n, ix, iy, stride = 1) {
  if (!(n >= 2)) return null;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (let k = 0; k < n; k++) {
    const x = s[ix + k * stride];
    const y = s[iy + k * stride];
    sx += x;
    sy += y;
    sxx += x * x;
    sxy += x * y;
    syy += y * y;
  }
  const d = n * sxx - sx * sx;
  if (!(Math.abs(d) > 1e-30)) return null;
  const slope = (n * sxy - sx * sy) / d;
  const intercept = (sy - slope * sx) / n;
  const dy = n * syy - sy * sy;
  const r2 = dy > 1e-30 ? ((n * sxy - sx * sy) ** 2) / (d * dy) : 1;
  return { slope, intercept, r2 };
}

/** 由 U_H–B 拟合斜率求霍尔系数：R_H = k·t/I */
export function hallFromSlope(slope, I, t) {
  return I !== 0 ? (slope * t) / I : 0;
}
