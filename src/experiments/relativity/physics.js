// ============================================================================
// 相对论碰撞物理内核（纯 JS：不 import three、不碰 DOM，可在 Node 中直接校验）
//   自然单位：c = 1；能量 MeV，质量 MeV/c²，动量 MeV/c
//   粒子由静止质量 m 与速度矢量 β = v/c（二维）描述
//   四动量 p^μ = (E, p)：E = γmc²，p = γmβc，γ = 1/√(1−β²)
//   弹性碰撞（静止质量不变）：
//     ① 求总四动量与质心系 β_cm = p_tot c / E_tot
//     ② 质心系中两粒子动量大小 p* = √[(s−(m₁+m₂)²)(s−(m₁−m₂)²)] / (2√s)
//     ③ 按硬球散射角 χ = π − 2·asin(b/R) 转动 p₁*（χ = π 为正碰），p₂* = −p₁*
//     ④ 洛伦兹变换回实验室系
//   完全非弹性（聚变）：复合粒子静止质量 M = √s，Δm = M − m₁ − m₂
//   牛顿对照：伽利略变换 + 硬球散射（同样的初始速度与瞄准距离）
// ============================================================================

/** 洛伦兹因子 γ = 1/√(1−β²)，beta 为速率（c 的倍数）；β ≥ 1 时返回 Infinity */
export function gammaOf(beta) {
  const b2 = beta * beta;
  return b2 >= 1 ? Infinity : 1 / Math.sqrt(1 - b2);
}

/** 由速度矢量 (βx, βy) 求 γ */
export function gamma(bx, by) {
  return gammaOf(Math.hypot(bx, by));
}

/** 四动量 p^μ = (E, px, py) */
export function fourMomentum(m, bx, by, out = {}) {
  const g = gamma(bx, by);
  out.E = g * m;
  out.px = g * m * bx;
  out.py = g * m * by;
  out.gamma = g;
  return out;
}

/** 质心系中两粒子的动量大小 p* = √[(s − (m₁+m₂)²)(s − (m₁−m₂)²)] / (2√s) */
export function pStar(m1, m2, s) {
  const a = s - (m1 + m2) * (m1 + m2);
  const b = s - (m1 - m2) * (m1 - m2);
  const num = a * b;
  return num > 0 && s > 0 ? Math.sqrt(num) / (2 * Math.sqrt(s)) : 0;
}

/** 两粒子体系的总四动量与洛伦兹不变量 s = E_tot² − (p_tot c)² */
export function initialFourMomentum(m1, v1, m2, v2, out = {}) {
  const g1 = gamma(v1[0], v1[1]);
  const g2 = gamma(v2[0], v2[1]);
  const E = g1 * m1 + g2 * m2;
  const px = g1 * m1 * v1[0] + g2 * m2 * v2[0];
  const py = g1 * m1 * v1[1] + g2 * m2 * v2[1];
  out.g1 = g1;
  out.g2 = g2;
  out.E = E;
  out.px = px;
  out.py = py;
  out.s = E * E - px * px - py * py;
  out.sqrtS = Math.sqrt(Math.max(0, out.s));
  return out;
}

/** 质心系：β_cm = p_tot c / E_tot，并给出 γ_cm 与 p* */
export function cmFrame(m1, v1, m2, v2, out = {}) {
  initialFourMomentum(m1, v1, m2, v2, out);
  out.bx = out.px / out.E;
  out.by = out.py / out.E;
  out.gamma = gammaOf(Math.hypot(out.bx, out.by));
  out.pStar = pStar(m1, m2, out.s);
  return out;
}

/** 把四动量 (E, p) 洛伦兹变换到以 β = (bx, by) 运动的参考系（c = 1） */
export function boost(E, px, py, bx, by, out = {}) {
  const b2 = bx * bx + by * by;
  if (b2 < 1e-20) {
    out.E = E;
    out.px = px;
    out.py = py;
    return out;
  }
  const g = 1 / Math.sqrt(1 - b2);
  const bp = bx * px + by * py;
  const k = ((g - 1) * bp) / b2 - g * E;
  out.E = g * (E - bp);
  out.px = px + k * bx;
  out.py = py + k * by;
  return out;
}

/** 速度的洛伦兹变换：v' = (v/γ − β + ((γ−1)/(γβ²))(β·v)β) / (1 − β·v) */
export function boostVelocity(v, bx, by, out = [0, 0]) {
  const b2 = bx * bx + by * by;
  if (b2 < 1e-20) {
    out[0] = v[0];
    out[1] = v[1];
    return out;
  }
  const g = 1 / Math.sqrt(1 - b2);
  const bv = bx * v[0] + by * v[1];
  const k = ((g - 1) / (g * b2)) * bv;
  const den = 1 - bv;
  out[0] = (v[0] / g + k * bx - bx) / den;
  out[1] = (v[1] / g + k * by - by) / den;
  return out;
}

/** 硬球散射角 χ = π − 2·asin(b/R)；b ≥ R（不碰撞）时返回 −1 */
export function scatter(b, R) {
  if (!(R > 0) || !(b < R)) return -1;
  return Math.PI - 2 * Math.asin(Math.max(0, b / R));
}

/**
 * 相对论弹性碰撞（静止质量不变）
 *   chi  质心系散射角（χ = π 为正碰）
 *   sign 散射转向（+1 逆时针，−1 顺时针），由质心系中两粒子相对位置决定
 *   out  { v1, v2, E1, E2, p1, p2, T1, T2, pStar, s, sqrtS, bx, by, gamma }
 */
export function elastic(m1, v1, m2, v2, chi, sign = 1, out = {}) {
  const f = cmFrame(m1, v1, m2, v2);
  // 质心系中的四动量
  const a = boost(f.g1 * m1, f.g1 * m1 * v1[0], f.g1 * m1 * v1[1], f.bx, f.by, {});
  const b = boost(f.g2 * m2, f.g2 * m2 * v2[0], f.g2 * m2 * v2[1], f.bx, f.by, {});
  // p₁* 的方向（质心系中 p₂* = −p₁*），大小取解析式 p*
  let ux = a.px - b.px;
  let uy = a.py - b.py;
  let ul = Math.hypot(ux, uy);
  if (ul < 1e-14) {
    ux = v1[0] - v2[0];
    uy = v1[1] - v2[1];
    ul = Math.hypot(ux, uy);
  }
  if (ul < 1e-14) {
    ux = 1;
    uy = 0;
    ul = 1;
  }
  ux /= ul;
  uy /= ul;
  const ps = f.pStar;
  // 散射：把 p₁* 转过 sign·χ
  const c = Math.cos(sign * chi);
  const s = Math.sin(sign * chi);
  const q1x = ps * (ux * c - uy * s);
  const q1y = ps * (ux * s + uy * c);
  // 质心系中 p₂* = −p₁*，能量由质壳关系 E² = p² + m² 给出
  const E1s = Math.sqrt(m1 * m1 + q1x * q1x + q1y * q1y);
  const E2s = Math.sqrt(m2 * m2 + q1x * q1x + q1y * q1y);
  // 变换回实验室系
  const r1 = boost(E1s, q1x, q1y, -f.bx, -f.by, {});
  const r2 = boost(E2s, -q1x, -q1y, -f.bx, -f.by, {});
  out.v1 = [r1.px / r1.E, r1.py / r1.E];
  out.v2 = [r2.px / r2.E, r2.py / r2.E];
  out.E1 = r1.E;
  out.E2 = r2.E;
  out.p1 = [r1.px, r1.py];
  out.p2 = [r2.px, r2.py];
  out.T1 = r1.E - m1;
  out.T2 = r2.E - m2;
  out.pStar = ps;
  out.s = f.s;
  out.sqrtS = f.sqrtS;
  out.bx = f.bx;
  out.by = f.by;
  out.gamma = f.gamma;
  return out;
}

/**
 * 完全非弹性碰撞（聚变）：两粒子并成一个复合粒子
 *   复合粒子静止质量 M = √s，新增静止质量 Δm = M − m₁ − m₂
 *   Δm·c² = 质心系总动能；复合粒子速度 = 质心速度 β_cm
 */
export function inelastic(m1, v1, m2, v2, out = {}) {
  const f = cmFrame(m1, v1, m2, v2);
  out.M = f.sqrtS;
  out.dM = f.sqrtS - m1 - m2; // 新增静止质量
  out.Tcm = f.sqrtS - m1 - m2; // 质心系总动能
  out.E = f.E;
  out.px = f.px;
  out.py = f.py;
  out.bx = f.bx;
  out.by = f.by;
  out.gamma = f.gamma;
  out.v = [f.bx, f.by];
  out.T = f.E - f.sqrtS; // 复合粒子的实验室系动能
  out.s = f.s;
  out.sqrtS = f.sqrtS;
  out.pStar = f.pStar;
  return out;
}

/**
 * 牛顿弹性碰撞（伽利略变换 + 硬球散射）
 *   在伽利略质心系中把两粒子的相对速度转过 χ，再加回质心速度
 */
export function newtonian(m1, v1, m2, v2, chi, sign = 1, out = {}) {
  const M = m1 + m2;
  const Vx = (m1 * v1[0] + m2 * v2[0]) / M;
  const Vy = (m1 * v1[1] + m2 * v2[1]) / M;
  const u1x = v1[0] - Vx;
  const u1y = v1[1] - Vy;
  const u2x = v2[0] - Vx;
  const u2y = v2[1] - Vy;
  const c = Math.cos(sign * chi);
  const s = Math.sin(sign * chi);
  const n1x = u1x * c - u1y * s;
  const n1y = u1x * s + u1y * c;
  const n2x = u2x * c - u2y * s;
  const n2y = u2x * s + u2y * c;
  out.v1 = [Vx + n1x, Vy + n1y];
  out.v2 = [Vx + n2x, Vy + n2y];
  out.T1 = 0.5 * m1 * (out.v1[0] * out.v1[0] + out.v1[1] * out.v1[1]);
  out.T2 = 0.5 * m2 * (out.v2[0] * out.v2[0] + out.v2[1] * out.v2[1]);
  out.V = [Vx, Vy];
  return out;
}

/** 牛顿完全非弹性碰撞：复合粒子速度 = (m₁v₁ + m₂v₂)/(m₁+m₂) */
export function newtonianInelastic(m1, v1, m2, v2, out = {}) {
  const M = m1 + m2;
  const vx = (m1 * v1[0] + m2 * v2[0]) / M;
  const vy = (m1 * v1[1] + m2 * v2[1]) / M;
  const T0 = 0.5 * m1 * (v1[0] * v1[0] + v1[1] * v1[1]) + 0.5 * m2 * (v2[0] * v2[0] + v2[1] * v2[1]);
  out.v = [vx, vy];
  out.T = 0.5 * M * (vx * vx + vy * vy);
  out.Tloss = T0 - out.T;
  return out;
}

/**
 * 相对论多普勒因子：观察到的频率 / 固有频率 = 1 / (γ(1 − β cosθ))
 *   θ 为观察方向与粒子运动方向的夹角；横向观察（cosθ = 0）时即 1/γ（钟慢）
 */
export function doppler(beta, cosTheta = 1) {
  const g = gammaOf(beta);
  if (!isFinite(g)) return Infinity;
  const den = g * (1 - beta * cosTheta);
  return den > 0 ? 1 / den : Infinity;
}

/**
 * 实验室系中两条匀速直线世界线 x_i(t) = r_i + v_i t 的最近距离时刻 t_c 与瞄准距离 b
 *   sign：散射转向（相对速度 × 最近距离矢量 的 z 分量符号）
 */
export function closestApproach(r1, v1, r2, v2, out = {}) {
  const dx = r1[0] - r2[0];
  const dy = r1[1] - r2[1];
  const vx = v1[0] - v2[0];
  const vy = v1[1] - v2[1];
  const vv = vx * vx + vy * vy;
  out.vrel = Math.sqrt(vv);
  out.tc = vv > 1e-18 ? -(dx * vx + dy * vy) / vv : 0;
  const ex = dx + vx * out.tc;
  const ey = dy + vy * out.tc;
  out.b = Math.hypot(ex, ey);
  out.sign = vx * ey - vy * ex >= 0 ? 1 : -1;
  return out;
}

/**
 * 质心系中的瞄准距离 b*（洛伦兹不变量）与散射转向
 *   把两条世界线变换到质心系，在质心系中求最近距离；横向坐标在沿轴向的洛伦兹变换下不变，
 *   因此两束沿腔轴对撞的粒子 b* 恰好等于实验室系中的横向间距
 */
export function cmImpact(r1, v1, m1, r2, v2, m2, out = {}) {
  const f = cmFrame(m1, v1, m2, v2);
  const b2 = f.bx * f.bx + f.by * f.by;
  const g = f.gamma;
  const u1 = boostVelocity(v1, f.bx, f.by, [0, 0]);
  const u2 = boostVelocity(v2, f.bx, f.by, [0, 0]);
  // 实验室系 t = 0 的事件 → 质心系 (t', x')，再外推到质心系 t' = 0
  const at = (r, u) => {
    const bp = f.bx * r[0] + f.by * r[1];
    const k = b2 > 1e-20 ? ((g - 1) * bp) / b2 : 0;
    const t0 = -g * bp;
    return [r[0] + k * f.bx - u[0] * t0, r[1] + k * f.by - u[1] * t0];
  };
  const p1 = at(r1, u1);
  const p2 = at(r2, u2);
  const dx = p1[0] - p2[0];
  const dy = p1[1] - p2[1];
  const vx = u1[0] - u2[0];
  const vy = u1[1] - u2[1];
  const vv = vx * vx + vy * vy;
  const tc = vv > 1e-18 ? -(dx * vx + dy * vy) / vv : 0;
  const ex = dx + vx * tc;
  const ey = dy + vy * tc;
  out.b = Math.hypot(ex, ey);
  out.tc = tc;
  out.vrel = Math.sqrt(vv);
  out.sign = vx * ey - vy * ex >= 0 ? 1 : -1;
  out.bx = f.bx;
  out.by = f.by;
  out.gamma = g;
  out.s = f.s;
  out.sqrtS = f.sqrtS;
  out.pStar = f.pStar;
  return out;
}
