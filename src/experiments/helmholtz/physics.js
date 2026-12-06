// ============================================================================
// 亥姆霍兹线圈 · 物理内核（纯 JS，SI 单位，不依赖 three / DOM）
//   · 两个同轴圆线圈（半径 R、间距 d、各 N 匝、电流 I），轴线沿 x 方向，原点在两线圈中点
//   · 轴线上磁场（解析解）：B(z) = (μ₀NI/2)·[ R²/(R² + (z + d/2)²)^{3/2} + R²/(R² + (z − d/2)²)^{3/2} ]
//   · d = R 时中心附近最均匀（亥姆霍兹条件），B(0) = (4/5)^{3/2}·μ₀NI/R ≈ 0.7155·μ₀NI/R
//   · 两线圈电流反向时为"反亥姆霍兹线圈"：中心场为零，存在场梯度（可用于磁阱）
//   · 离轴磁场用毕奥-萨伐尔定律对圆环分段求和（用于三维场矢量显示）
// ============================================================================

export const MU0 = 4 * Math.PI * 1e-7;

/** 状态量布局（Float64Array） */
export const S = {
  Z: 0, // 霍尔探针位置（沿轴线，m）
  B: 1, // 探针处的磁感应强度（轴向分量，T）
  T: 2, // 仿真时间 (s)
  B0: 3, // 中心磁场 B(0)（T）
  ZU: 4, // 1% 均匀区的半宽（m）
  BMAX: 5, // 轴线上 |z| ≤ R 范围内的最大场强（T）
  N: 6,
};

/** 轴线上 z 处的磁场（解析解；anti = true 时两线圈电流反向） */
export function fieldAxis(p, z) {
  const R = p.R;
  const d = p.d;
  const a = z + d / 2;
  const b = z - d / 2;
  const f1 = (R * R) / Math.pow(R * R + a * a, 1.5);
  const f2 = (R * R) / Math.pow(R * R + b * b, 1.5);
  return (MU0 * p.N * p.I * 0.5) * (p.anti ? f1 - f2 : f1 + f2);
}

/** 中心磁场 B(0) */
export function fieldCenter(p) {
  return fieldAxis(p, 0);
}

/** 亥姆霍兹条件下的中心磁场 (4/5)^{3/2}·μ₀NI/R */
export function helmholtzCenter(p) {
  return Math.pow(0.8, 1.5) * ((MU0 * p.N * p.I) / p.R);
}

/** 1% 均匀区的半宽：从中心向外找到 |B(z)/B(0) − 1| 超过 tol 的位置 */
export function uniformHalfWidth(p, tol = 0.01) {
  const B0 = fieldCenter(p);
  if (Math.abs(B0) < 1e-15) return 0;
  const step = p.R * 0.002;
  const zMax = p.R * 2.5;
  for (let z = step; z <= zMax; z += step) {
    if (Math.abs(fieldAxis(p, z) / B0 - 1) > tol) return z - step;
  }
  return zMax;
}

/** 轴线上 |z| ≤ R 范围内的最大场强 */
export function axisMax(p) {
  let m = 0;
  for (let i = -50; i <= 50; i++) {
    const z = (i / 50) * p.R;
    m = Math.max(m, Math.abs(fieldAxis(p, z)));
  }
  return m;
}

/**
 * 空间任意点的磁场（毕奥-萨伐尔，圆环分段求和）。
 * 线圈轴线沿 x 方向，两线圈位于 x = ±d/2；返回 [Bx, By, Bz]。
 */
export function fieldAt(p, x, y, z, nSeg = 48) {
  const R = p.R;
  const d = p.d;
  const k = (MU0 * p.N * p.I) / (4 * Math.PI);
  let bx = 0;
  let by = 0;
  let bz = 0;
  const dphi = (2 * Math.PI) / nSeg;
  for (let c = 0; c < 2; c++) {
    const x0 = c === 0 ? -d / 2 : d / 2;
    const dir = p.anti ? (c === 0 ? 1 : -1) : 1; // 反亥姆霍兹：第二个线圈电流反向
    for (let i = 0; i < nSeg; i++) {
      const phi = (i + 0.5) * dphi;
      const cy = Math.cos(phi);
      const sz = Math.sin(phi);
      // 电流元位置与方向（线圈位于 yz 平面）
      const px = x0;
      const py = R * cy;
      const pz = R * sz;
      const dlx = 0;
      const dly = -R * sz * dphi * dir;
      const dlz = R * cy * dphi * dir;
      const rx = x - px;
      const ry = y - py;
      const rz = z - pz;
      const r2 = rx * rx + ry * ry + rz * rz;
      const r3 = Math.pow(r2, 1.5);
      if (r2 < 1e-10) continue;
      // dl × r
      bx += (dly * rz - dlz * ry) / r3;
      by += (dlz * rx - dlx * rz) / r3;
      bz += (dlx * ry - dly * rx) / r3;
    }
  }
  return [k * bx, k * by, k * bz];
}

/** 初始化 */
export function initHelmholtz(s, p) {
  s.fill(0);
  s[S.Z] = p.z;
  s[S.B] = fieldAxis(p, p.z);
  s[S.B0] = fieldCenter(p);
  s[S.ZU] = uniformHalfWidth(p);
  s[S.BMAX] = axisMax(p);
}

/**
 * 推进一个物理步：探针位置按一阶响应跟随目标位置（模拟探针移动的时间延迟），
 * 磁场由解析式给出（霍尔片响应足够快）。
 *   p: { R, d, N, I, anti, z }
 *   recompute: 参数（线圈几何 / 电流）是否变化；未变化时跳过均匀区等派生量的重算
 */
export function stepHelmholtz(s, p, h, recompute = true) {
  if (!(h > 0)) return;
  const k = 1 - Math.exp(-h / 0.08);
  s[S.Z] += (p.z - s[S.Z]) * k;
  s[S.B] = fieldAxis(p, s[S.Z]);
  if (recompute) {
    s[S.B0] = fieldCenter(p);
    s[S.ZU] = uniformHalfWidth(p);
    s[S.BMAX] = axisMax(p);
  }
  s[S.T] += h;
}
