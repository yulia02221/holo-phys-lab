// ============================================================================
// 库仑扭秤物理内核（纯 JS，SI 单位，不依赖 three / DOM）
//   · 库仑定律 F = k·q₁q₂/r²
//   · 扭摆动力学：I·θ″ = −κ·θ − b·θ′ + τ（τ 为静电力对悬线的力矩）
//   · 由平衡角反推力：F = κ·θ/L；由自由振荡周期求扭转系数：κ = 4π²·I/T²
// ============================================================================
import { K_COULOMB } from '../../physics/em.js';

export { K_COULOMB };

/** 库仑力大小 F = k·q₁·q₂/r²（q 带符号，异号相吸） */
export function coulombForce(q1, q2, r) {
  return (K_COULOMB * q1 * q2) / (r * r);
}

/** 细杆（质量 m₁、长 L）端点小球（质量 m₂）的转动惯量 I = m₁L²/12 + m₂L² */
export function momentOfInertia(mRod, mBall, L) {
  return (mRod * L * L) / 12 + mBall * L * L;
}

/** 扭转系数 κ = 4π²·I/T² */
export function torsionCoeff(I, T) {
  return (4 * Math.PI * Math.PI * I) / (T * T);
}

/** 平衡角（力与杆垂直时）θ = F·L/κ */
export function equilibriumAngle(F, L, kappa) {
  return (F * L) / kappa;
}

/** 由平衡角反推力 F = κ·θ/L */
export function forceFromAngle(theta, L, kappa) {
  return (kappa * theta) / L;
}

/**
 * 扭摆一步积分（辛欧拉，固定步长）
 *   state[off] = θ，state[off+1] = ω
 *   tau：外力矩（N·m）
 */
export function stepTorsion(state, off, h, I, kappa, b, tau) {
  const th = state[off];
  const om = state[off + 1];
  const acc = (-kappa * th - b * om + tau) / I;
  const om2 = om + acc * h;
  state[off + 1] = om2;
  state[off] = th + om2 * h;
}

/**
 * 探针球与杆端小球的相对几何（用于计算力矩）
 *   L：杆长（悬点到小球）；theta：杆的转角；r0：探针球到小球平衡位置的距离（沿垂直于杆的方向）
 *   探针球位于 (L, r0)，这样静电力沿切向，对悬线产生力矩
 * 返回 { d（两球距离）, tau（静电力对悬线的力矩）, F（库仑力大小） }
 */
export function probeGeometry(L, theta, r0, q1, q2) {
  const sx = L * Math.cos(theta);
  const sy = L * Math.sin(theta);
  const px = L;
  const py = r0;
  const dx = px - sx;
  const dy = py - sy;
  const d = Math.hypot(dx, dy);
  if (!(d > 1e-9)) return { d: 0, tau: 0, F: 0 };
  const F = Math.abs(coulombForce(q1, q2, d));
  // 力作用在小球上，方向沿两球连线：同号相斥（背离探针），异号相吸（指向探针）
  const sgn = q1 * q2 >= 0 ? 1 : -1;
  const fx = (-dx / d) * F * sgn;
  const fy = (-dy / d) * F * sgn;
  // 力矩 τ = r × F（z 分量）
  const tau = sx * fy - sy * fx;
  return { d, tau, F };
}

/**
 * 对数据点做幂律拟合 F = A·rⁿ（对数线性回归），返回 { A, n, r2 }
 * points: [{ r, F }]
 */
export function fitPowerLaw(points) {
  const pts = points.filter((p) => p.r > 0 && p.F > 0);
  if (pts.length < 3) return null;
  const n = pts.length;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  for (const p of pts) {
    const x = Math.log(p.r);
    const y = Math.log(p.F);
    sx += x;
    sy += y;
    sxx += x * x;
    sxy += x * y;
  }
  const den = n * sxx - sx * sx;
  if (Math.abs(den) < 1e-18) return null;
  const k = (n * sxy - sx * sy) / den;
  const b = (sy - k * sx) / n;
  let ssr = 0;
  let sst = 0;
  const ym = sy / n;
  for (const p of pts) {
    const y = Math.log(p.F);
    ssr += (y - (k * Math.log(p.r) + b)) ** 2;
    sst += (y - ym) ** 2;
  }
  return { A: Math.exp(b), n: k, r2: sst > 0 ? 1 - ssr / sst : 1, count: n };
}

/** 过原点的最小二乘比例系数 k（y = k·x） */
export function fitProportional(points) {
  let sxx = 0;
  let sxy = 0;
  for (const p of points) {
    sxx += p.x * p.x;
    sxy += p.x * p.y;
  }
  if (!(sxx > 0)) return null;
  const k = sxy / sxx;
  let ssr = 0;
  let sst = 0;
  let mean = 0;
  for (const p of points) mean += p.y;
  mean /= Math.max(1, points.length);
  for (const p of points) {
    ssr += (p.y - k * p.x) ** 2;
    sst += (p.y - mean) ** 2;
  }
  return { k, r2: sst > 0 ? 1 - ssr / sst : 1, count: points.length };
}
