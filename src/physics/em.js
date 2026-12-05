// ============================================================================
// 共享物理内核：带电粒子在电磁场中的运动（纯 JS，SI 单位，不依赖 three / DOM）
// 供霍尔效应、回旋加速器、质谱仪、阴极射线管等实验复用
// ============================================================================

export const QE = 1.602176634e-19; // 元电荷 (C)
export const C_LIGHT = 299792458; // 真空光速 (m/s)
export const ME = 9.1093837015e-31; // 电子质量 (kg)
export const MP = 1.67262192369e-27; // 质子质量 (kg)
export const MN = 1.67492749804e-27; // 中子质量 (kg)
export const MU = 1.883531627e-28; // μ 子质量 (kg)
export const K_COULOMB = 8.9875517923e9; // 库仑常量 k (N·m²/C²)
export const G_GRAV = 6.6743e-11; // 万有引力常量 G (N·m²/kg²)
export const H_PLANCK = 6.62607015e-34; // 普朗克常量 h (J·s)
export const K_BOLTZMANN = 1.380649e-23; // 玻尔兹曼常量 k_B (J/K)
export const EPSILON_0 = 8.8541878128e-12; // 真空介电常量 (F/m)
export const MU_0 = 1.25663706212e-6; // 真空磁导率 (T·m/A)
export const N_A = 6.02214076e23; // 阿伏伽德罗常量 (1/mol)
export const E_CHARGE_MEV = 1.602176634e-13; // 1 MeV 对应的焦耳

const _E = new Float64Array(3);
const _B = new Float64Array(3);

/** 洛伦兹力产生的加速度 a = (q/m)(E + v × B)，写入 out（长度 3） */
export function lorentzAccel(q, m, vel, E, B, out) {
  out[0] = (q / m) * (E[0] + vel[1] * B[2] - vel[2] * B[1]);
  out[1] = (q / m) * (E[1] + vel[2] * B[0] - vel[0] * B[2]);
  out[2] = (q / m) * (E[2] + vel[0] * B[1] - vel[1] * B[0]);
  return out;
}

/**
 * Boris 算法推进一个固定步长（带电粒子模拟的工业标准）。
 *   pos、vel：长度 3 的 Float64Array，原地更新
 *   E、B：场函数 (x, y, z, t, out) => void，或 null（无该场）
 * 纯磁场下该格式对速度做严格旋转，速率（动能）守恒到舍入误差。
 */
export function borisStep(q, m, pos, vel, E, B, dt, t = 0) {
  let ex = 0;
  let ey = 0;
  let ez = 0;
  if (E) {
    E(pos[0], pos[1], pos[2], t, _E);
    ex = _E[0];
    ey = _E[1];
    ez = _E[2];
  }
  let bx = 0;
  let by = 0;
  let bz = 0;
  if (B) {
    B(pos[0], pos[1], pos[2], t, _B);
    bx = _B[0];
    by = _B[1];
    bz = _B[2];
  }
  const k = (q * dt) / (2 * m);
  // v⁻ = v + (qΔt/2m)E
  const vmx = vel[0] + k * ex;
  const vmy = vel[1] + k * ey;
  const vmz = vel[2] + k * ez;
  // t = (qΔt/2m)B，s = 2t/(1+|t|²)
  const tx = k * bx;
  const ty = k * by;
  const tz = k * bz;
  const s = 2 / (1 + tx * tx + ty * ty + tz * tz);
  // v′ = v⁻ + v⁻ × t
  const vpx = vmx + (vmy * tz - vmz * ty);
  const vpy = vmy + (vmz * tx - vmx * tz);
  const vpz = vmz + (vmx * ty - vmy * tx);
  // v⁺ = v⁻ + v′ × s
  const vx = vmx + (vpy * s * tz - vpz * s * ty) + k * ex;
  const vy = vmy + (vpz * s * tx - vpx * s * tz) + k * ey;
  const vz = vmz + (vpx * s * ty - vpy * s * tx) + k * ez;
  vel[0] = vx;
  vel[1] = vy;
  vel[2] = vz;
  pos[0] += vx * dt;
  pos[1] += vy * dt;
  pos[2] += vz * dt;
}

/** 均匀场函数工厂：field = [fx, fy, fz] */
export function uniformField(field) {
  const fx = field[0];
  const fy = field[1];
  const fz = field[2];
  return (x, y, z, t, out) => {
    out[0] = fx;
    out[1] = fy;
    out[2] = fz;
  };
}

/** 经典回旋角频率 ω = |q|B/m (rad/s) */
export function cyclotronOmega(q, m, B) {
  return (Math.abs(q) * B) / m;
}

/** 回旋半径 r = m·v⊥/(|q|·B) */
export function gyroradius(m, vPerp, q, B) {
  return (m * vPerp) / (Math.abs(q) * B);
}

/** 霍尔电压 U_H = I·B/(n·q·t)，q 带符号（电子为负，所得为带符号电压） */
export function hallVoltage(I, B, n, q, t) {
  return (I * B) / (n * q * t);
}

/** 霍尔系数 R_H = 1/(n·q) */
export function hallCoefficient(n, q) {
  return 1 / (n * q);
}

/** 载流子漂移速度 v_d = I/(n·|q|·A) */
export function driftVelocity(I, n, q, A) {
  return I / (n * Math.abs(q) * A);
}

/** E×B 漂移速度 v = (E × B)/B²，写入 out */
export function exbDrift(E, B, out = new Float64Array(3)) {
  const b2 = B[0] * B[0] + B[1] * B[1] + B[2] * B[2];
  out[0] = (E[1] * B[2] - E[2] * B[1]) / b2;
  out[1] = (E[2] * B[0] - E[0] * B[2]) / b2;
  out[2] = (E[0] * B[1] - E[1] * B[0]) / b2;
  return out;
}

/** 库仑力大小 F = k|q₁q₂|/r² */
export function coulombForce(q1, q2, r) {
  return (K_COULOMB * Math.abs(q1 * q2)) / (r * r);
}

/** 平行板电容器内部场强 E = U/d（忽略边缘效应） */
export function plateField(U, d) {
  return U / d;
}

/** 速度选择器：电场 E 与磁场 B 垂直时，被选速度 v = E/B */
export function selectorVelocity(E, B) {
  return E / B;
}
