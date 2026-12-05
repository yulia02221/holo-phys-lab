// ============================================================================
// 卢瑟福散射 · 物理内核（纯 JS，SI 单位，不依赖 three / DOM）
//   · 入射粒子（α 粒子 / 质子）在靶核库仑排斥场中的运动：RK4 数值积分
//   · 解析结果：b–θ 关系、微分截面、最近距离、薄膜散射份额、汤姆孙模型偏转角
//   · 内部单位：长度 fm（1 fm = 1e-15 m），能量 MeV，速度 c，质量 MeV/c²
//     （库仑常量用 e²/(4πε₀) = 1.43996 MeV·fm 表示，数值上最稳定）
// ============================================================================

export const QE = 1.602176634e-19; // 元电荷 (C)
export const K_COULOMB = 8.9875517923e9; // 库仑常量 k (N·m²/C²)
export const E_CHARGE_MEV = 1.602176634e-13; // 1 MeV 对应的焦耳 (J)
export const AMU = 1.6605390666e-27; // 原子质量单位 (kg)
export const N_A = 6.02214076e23; // 阿伏伽德罗常量 (1/mol)
export const C_LIGHT = 299792458; // 光速 (m/s)
export const FM = 1e-15; // 1 fm (m)
export const R_ATOM = 1e-10; // 汤姆孙模型中正电荷球的半径（原子半径，m）
export const R_ATOM_FM = R_ATOM / FM; // 同上（fm）

/** e²/(4πε₀) ≈ 1.43996 MeV·fm */
export const K_MEV_FM = (K_COULOMB * QE * QE) / (E_CHARGE_MEV * FM);

/** 靶材：Z 核电荷数、A 摩尔质量 (g/mol)、rho 密度 (kg/m³)、color 画面颜色 */
export const TARGETS = [
  { key: 'Au', name: '金', Z: 79, A: 196.97, rho: 19300, color: 0xffd47c },
  { key: 'Ag', name: '银', Z: 47, A: 107.87, rho: 10490, color: 0xe6ebf0 },
  { key: 'Cu', name: '铜', Z: 29, A: 63.55, rho: 8960, color: 0xea956c },
  { key: 'Al', name: '铝', Z: 13, A: 26.98, rho: 2700, color: 0xd8dce0 },
];

/** 入射粒子：z 电荷数、massMeV 静止质量 (MeV/c²) */
export const PROJECTILES = [
  { key: 'alpha', name: 'α 粒子', z: 2, A: 4, massMeV: 3727.379 },
  { key: 'proton', name: '质子', z: 1, A: 1, massMeV: 938.272 },
];

// ---------------------------------------------------------------------------
// 解析公式
// ---------------------------------------------------------------------------

/** 特征长度 a = Z₁Z₂e²/(4πε₀E)（fm）；也是对心碰撞的最近距离 */
export function charLength(z1, z2, E) {
  return (K_MEV_FM * z1 * z2) / E;
}

/** 瞄准距离 b（fm）→ 散射角 θ（rad）：θ = 2·arctan(a/2b) */
export function scatterAngle(b, a) {
  return 2 * Math.atan2(a, 2 * Math.abs(b));
}

/** 散射角 θ（rad）→ 瞄准距离 b（fm）：b = (a/2)·cot(θ/2) */
export function impactParam(theta, a) {
  const t = Math.tan(theta / 2);
  if (!(t > 1e-300)) return Infinity;
  return a / 2 / t;
}

/** 微分截面 dσ/dΩ = (a/4)² / sin⁴(θ/2)（fm²/sr） */
export function dsigma(theta, a) {
  const s = Math.sin(Math.max(theta, 1e-9) / 2);
  return (a * a) / 16 / (s * s * s * s);
}

/** 最近距离 r_min = (a/2)·(1 + √(1 + (2b/a)²))（fm）；b = 0 时退化为 a */
export function closestApproach(b, a) {
  const u = (2 * Math.abs(b)) / a;
  return (a / 2) * (1 + Math.sqrt(1 + u * u));
}

/** 散射角大于 θ 的总截面 σ(>θ) = ∫dσ/dΩ·dΩ = πa²cot²(θ/2)/4（fm²） */
export function totalCrossSection(theta, a) {
  const c = 1 / Math.tan(Math.max(theta, 1e-9) / 2);
  return (Math.PI * a * a * c * c) / 4;
}

/** 靶材数密度 n = ρ·N_A/M（1/m³） */
export function numberDensity(target) {
  return (target.rho * N_A) / (target.A * 1e-3);
}

/** 薄膜（厚度 t 米）中散射角大于 θ 的粒子份额 f(>θ) = n·t·π·a²·cot²(θ/2)/4 */
export function fractionAbove(theta, a_fm, n, t) {
  const am = a_fm * FM;
  const c = 1 / Math.tan(Math.max(theta, 1e-9) / 2);
  return (n * t * Math.PI * am * am * c * c) / 4;
}

/** 汤姆孙模型（正电荷均匀分布于半径 Ra 的球内）的偏转角：冲量近似 θ ≈ a·b/Ra² */
export function thomsonAngle(b, a, Ra = R_ATOM_FM) {
  return (a * Math.abs(b)) / (Ra * Ra);
}

/** 汤姆孙模型的最大偏转角（b = Ra 时）：θ_max ≈ a/Ra */
export function thomsonMaxAngle(a, Ra = R_ATOM_FM) {
  return a / Ra;
}

// ---------------------------------------------------------------------------
// 确定性伪随机数（mulberry32）
// ---------------------------------------------------------------------------
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// 双曲线轨道（排斥库仑势的精确解）：用于画面中粒子的轨迹
//   轨道方程 r(u) = p / (e·cos u − 1)，u 为相对近日点的角距
//   写成 r = p(e·cos u + 1) / (κ²cos²u − sin²u)，κ = 2b/a，避免小 b 时 e·cos u − 1 的相消误差
// ---------------------------------------------------------------------------

/** 由瞄准距离 b 与特征长度 a 得到轨道参数 */
export function orbitSetup(b, a) {
  const kappa = (2 * Math.abs(b)) / a;
  const e = Math.sqrt(1 + kappa * kappa);
  const p = (kappa * kappa * a) / 2;
  const phiInf = Math.atan(kappa); // 渐近线对应的角距（cos φ∞ = 1/e）
  const sgn = b >= 0 ? -1 : 1; // 绕行方向（b>0 时顺时针）
  const psiP = b >= 0 ? Math.PI - phiInf : Math.PI + phiInf; // 近日点方向角
  return { kappa, e, p, phiInf, sgn, psiP, theta: Math.PI - 2 * phiInf };
}

/** 轨道上角距 u 处的矢径 r（fm）；o 为 orbitSetup 的结果 */
export function orbitR(u, o) {
  const c = Math.cos(u);
  const s = Math.sin(u);
  const den = o.kappa * o.kappa * c * c - s * s;
  if (!(den > 1e-300)) return Infinity;
  return (o.p * (o.e * c + 1)) / den;
}

/** dr/du（fm/rad） */
export function orbitDR(u, o) {
  const c = Math.cos(u);
  const s = Math.sin(u);
  const den = o.kappa * o.kappa * c * c - s * s;
  if (!(den > 1e-300)) return Infinity;
  const ec1 = o.e * c + 1;
  return (o.p * o.e * s * ec1 * ec1) / (den * den);
}

/** 求矢径等于 r（fm）时的角距 u ∈ (0, φ∞)（二分法，r 随 u 单调递增） */
export function orbitU(r, o) {
  let lo = 0;
  let hi = o.phiInf;
  for (let i = 0; i < 64; i++) {
    const mid = 0.5 * (lo + hi);
    if (orbitR(mid, o) < r) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}

// ---------------------------------------------------------------------------
// 数值积分：RK4（自适应步长 h = hRel·r/v），用于校验解析公式
//   状态 s = [x, y, vx, vy]（fm、c）；mode = 0 点核库仑场，mode = 1 汤姆孙均匀带电球
// ---------------------------------------------------------------------------

/** 势能 V(r)（MeV）：k = Z₁Z₂e²/(4πε₀)（MeV·fm） */
export function potential(r, k, mode = 0, Ra = R_ATOM_FM) {
  if (mode === 1 && r < Ra) return k * (1.5 / Ra - (r * r) / (2 * Ra * Ra * Ra));
  return k / r;
}

function accel(x, y, mu, mode, Ra, out) {
  const r2 = x * x + y * y;
  const r = Math.sqrt(r2);
  if (!(r > 1e-12)) {
    out[2] = 0;
    out[3] = 0;
    return;
  }
  // 球内：a = μ·r/Ra³（谐振子型）；球外：a = μ/r²
  const f = mode === 1 && r < Ra ? (mu * r) / (Ra * Ra * Ra) : mu / r2;
  out[2] = (f * x) / r;
  out[3] = (f * y) / r;
}

const _k1 = new Float64Array(4);
const _k2 = new Float64Array(4);
const _k3 = new Float64Array(4);
const _k4 = new Float64Array(4);
const _t = new Float64Array(4);

function deriv(s, mu, mode, Ra, out) {
  out[0] = s[2];
  out[1] = s[3];
  accel(s[0], s[1], mu, mode, Ra, out);
}

/** 经典四阶龙格-库塔法推进一个步长 h */
export function rk4(s, o, h, mu, mode, Ra) {
  deriv(s, mu, mode, Ra, _k1);
  for (let i = 0; i < 4; i++) _t[i] = s[o + i] + 0.5 * h * _k1[i];
  deriv(_t, mu, mode, Ra, _k2);
  for (let i = 0; i < 4; i++) _t[i] = s[o + i] + 0.5 * h * _k2[i];
  deriv(_t, mu, mode, Ra, _k3);
  for (let i = 0; i < 4; i++) _t[i] = s[o + i] + h * _k3[i];
  deriv(_t, mu, mode, Ra, _k4);
  const h6 = h / 6;
  for (let i = 0; i < 4; i++) s[o + i] += h6 * (_k1[i] + 2 * _k2[i] + 2 * _k3[i] + _k4[i]);
}

/**
 * 积分一条散射轨道（入射方向沿 +x，起点在 (-R0, b)）。
 * 返回：
 *   theta    渐近散射角（由数值末态的守恒量算出，无截断误差）
 *   thetaRaw 末速度方向与 +x 的夹角（含有限截断半径的误差）
 *   rmin     轨道上的最小距离（fm）
 *   dE/dL    能量、角动量的最大相对漂移
 */
export function integrateOrbit({ b = 0, E = 5, z1 = 2, z2 = 79, massMeV = 3727.379, mode = 0, Ra = R_ATOM_FM, R0 = 0, hRel = 0.01, maxSteps = 200000 } = {}) {
  const a = charLength(z1, z2, E);
  const k = a * E; // Z₁Z₂e²/(4πε₀)（MeV·fm）
  const mu = k / massMeV; // 加速度系数（fm/τ²，τ = fm/c）
  const R = R0 > 0 ? R0 : Math.max(400 * a, 40 * Math.abs(b) + 40 * a);
  const v0 = Math.sqrt(Math.max(0, (2 * (E - potential(R, k, mode, Ra))) / massMeV));
  // 起点横向位置取 y0 = b·v∞/v(R)，保证无穷远处的瞄准距离恰为 b（角动量 L = m·v∞·b）
  const y0 = b * Math.sqrt(E / Math.max(E - potential(R, k, mode, Ra), 1e-30));
  const s = new Float64Array([-R, y0, v0, 0]);
  const E0 = 0.5 * massMeV * v0 * v0 + potential(R, k, mode, Ra);
  const L0 = massMeV * (s[0] * s[3] - s[1] * s[2]);
  let rmin = R;
  let dE = 0;
  let dL = 0;
  let steps = 0;
  while (steps < maxSteps) {
    const x = s[0];
    const y = s[1];
    const r = Math.hypot(x, y);
    const sp = Math.hypot(s[2], s[3]);
    if (steps > 4 && r >= R && x * s[2] + y * s[3] > 0) break; // 已离开相互作用区
    if (r < rmin) rmin = r;
    // 步长取"穿越时间 r/v"与"力场时间 √(r³/μ)"的较小者，避免在转向点（v→0）步长发散
    const h = hRel * Math.min(r / Math.max(sp, 1e-9), Math.sqrt((r * r * r) / mu));
    rk4(s, 0, h, mu, mode, Ra);
    steps++;
    const ra = Math.hypot(s[0], s[1]);
    if (ra < rmin) rmin = ra;
    if (steps % 16 === 0) {
      const rn = Math.hypot(s[0], s[1]);
      const En = 0.5 * massMeV * (s[2] * s[2] + s[3] * s[3]) + potential(rn, k, mode, Ra);
      dE = Math.max(dE, Math.abs(En - E0) / E0);
      const Ln = massMeV * (s[0] * s[3] - s[1] * s[2]);
      dL = Math.max(dL, Math.abs(Ln - L0) / Math.max(Math.abs(L0), 1e-30));
    }
  }
  const rEnd = Math.hypot(s[0], s[1]);
  const Lz = massMeV * (s[0] * s[3] - s[1] * s[2]);
  // 偏心率矢量 e⃗ = (v × L)/k + r̂（排斥势），近日点方向即 e⃗ 方向
  const ex = (s[3] * Lz) / k + s[0] / rEnd;
  const ey = (-s[2] * Lz) / k + s[1] / rEnd;
  const e = Math.hypot(ex, ey);
  const phiInf = Math.atan(Math.sqrt(Math.max(0, e * e - 1)));
  const thetaAsym = Math.PI - 2 * phiInf;
  const thetaRaw = Math.abs(Math.atan2(s[3], s[2]));
  return {
    a,
    theta: mode === 0 ? thetaAsym : thetaRaw,
    thetaRaw,
    rmin,
    steps,
    dE,
    dL,
    E0,
    L0,
    s,
  };
}

/** 汤姆孙模型：扫描 b ≤ Ra 得到的最大散射角（数值，rad） */
export function thomsonMaxNumeric({ E = 5, z1 = 2, z2 = 79, massMeV = 3727.379, Ra = R_ATOM_FM, samples = 9 } = {}) {
  let worst = 0;
  for (let i = 0; i < samples; i++) {
    const b = (Ra * i) / (samples - 1);
    const r = integrateOrbit({ b, E, z1, z2, massMeV, mode: 1, Ra, R0: 3 * Ra, hRel: 0.01 });
    if (r.theta > worst) worst = r.theta;
  }
  return worst;
}
