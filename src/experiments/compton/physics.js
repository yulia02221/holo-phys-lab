// ============================================================================
// 康普顿效应 · 物理内核（纯 JS，SI 单位，不依赖 three / DOM）
//   · 光子被静止电子散射后波长变长：λ′ = λ + λ_C·(1 − cosθ)，λ_C = h/(m_e·c) = 2.426 pm
//   · 能量守恒：E = E′ + T_e；动量守恒：p_e = √(p² + p′² − 2pp′cosθ)
//   · 反冲电子方向：tanφ = p′·sinθ / (p − p′·cosθ)
//   · 散射强度按克莱因-仁科公式分布（相对值）
// ============================================================================

export const H_PLANCK = 6.62607015e-34;
export const C_LIGHT = 2.99792458e8;
export const M_E = 9.1093837e-31;
export const EV = 1.602176634e-19;
export const R_E = 2.8179403262e-15; // 电子经典半径 (m)

/** 电子的康普顿波长 λ_C = h/(m_e c) */
export const LAMBDA_C = H_PLANCK / (M_E * C_LIGHT);

/** 状态量布局（Float64Array） */
export const S = {
  TH: 0, // 探测器（散射）角 (rad)
  WL1: 1, // 散射光子波长 (m)
  E1: 2, // 散射光子能量 (eV)
  TE: 3, // 反冲电子动能 (eV)
  PE: 4, // 反冲电子动量 (kg·m/s)
  PHI: 5, // 反冲电子方向与入射方向的夹角 (rad)
  INT: 6, // 散射相对强度（克莱因-仁科）
  T: 7, // 仿真时间 (s)
  N: 8,
};

/** 光子能量 E = hc/λ (eV) */
export function photonEnergy(wl) {
  return (H_PLANCK * C_LIGHT) / wl / EV;
}

/** 光子动量 p = h/λ (kg·m/s) */
export function photonMomentum(wl) {
  return H_PLANCK / wl;
}

/** 散射光子波长 λ′ = λ + λ_C(1 − cosθ) */
export function scatteredWavelength(p, theta) {
  return p.lam + LAMBDA_C * (1 - Math.cos(theta));
}

/** 波长移动 Δλ = λ_C(1 − cosθ) */
export function wavelengthShift(theta) {
  return LAMBDA_C * (1 - Math.cos(theta));
}

/** 反冲电子动能 T = E − E′ (eV) */
export function recoilKinetic(p, theta) {
  return photonEnergy(p.lam) - photonEnergy(scatteredWavelength(p, theta));
}

/** 反冲电子动量 (kg·m/s) */
export function recoilMomentum(p, theta) {
  const p1 = photonMomentum(p.lam);
  const p2 = photonMomentum(scatteredWavelength(p, theta));
  return Math.sqrt(Math.max(0, p1 * p1 + p2 * p2 - 2 * p1 * p2 * Math.cos(theta)));
}

/** 反冲电子方向 φ（与入射方向的夹角） */
export function recoilAngle(p, theta) {
  const p1 = photonMomentum(p.lam);
  const p2 = photonMomentum(scatteredWavelength(p, theta));
  return Math.atan2(p2 * Math.sin(theta), p1 - p2 * Math.cos(theta));
}

/** 克莱因-仁科散射截面（相对值，dσ/dΩ ∝ (E′/E)²(E/E′ + E′/E − sin²θ)） */
export function kleinNishina(p, theta) {
  const r = photonEnergy(scatteredWavelength(p, theta)) / photonEnergy(p.lam);
  const s = Math.sin(theta);
  return 0.5 * r * r * (1 / r + r - s * s);
}

/** 初始化 */
export function initCompton(s, p) {
  s.fill(0);
  s[S.TH] = p.theta;
  s[S.WL1] = scatteredWavelength(p, p.theta);
  s[S.E1] = photonEnergy(s[S.WL1]);
  s[S.TE] = recoilKinetic(p, p.theta);
  s[S.PE] = recoilMomentum(p, p.theta);
  s[S.PHI] = recoilAngle(p, p.theta);
  s[S.INT] = kleinNishina(p, p.theta);
}

/**
 * 推进一个物理步：探测器按一阶响应跟随目标角度。
 *   p: { lam, theta }
 */
export function stepCompton(s, p, h) {
  if (!(h > 0)) return;
  const k = 1 - Math.exp(-h / 0.08);
  s[S.TH] += (p.theta - s[S.TH]) * k;
  const th = s[S.TH];
  s[S.WL1] = scatteredWavelength(p, th);
  s[S.E1] = photonEnergy(s[S.WL1]);
  s[S.TE] = recoilKinetic(p, th);
  s[S.PE] = recoilMomentum(p, th);
  s[S.PHI] = recoilAngle(p, th);
  s[S.INT] = kleinNishina(p, th);
  s[S.T] += h;
}

/** 由记录点拟合电子康普顿波长：Δλ = λ_C·(1 − cosθ)，过原点最小二乘 */
export function fitComptonWavelength(points) {
  let sxy = 0;
  let sxx = 0;
  for (const pt of points) {
    const x = 1 - Math.cos(pt.theta);
    sxy += x * pt.dlam;
    sxx += x * x;
  }
  return sxx > 0 ? sxy / sxx : 0;
}
