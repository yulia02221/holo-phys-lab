// ============================================================================
// 变压器与电磁感应物理内核（纯 JS，SI 单位，不依赖 three / DOM）
//   · 理想变压器：U₁/U₂ = N₁/N₁'（变压比 n = N₂/N₁），磁通 Φ(t) = U₁√2/(ωN₁)·sin(ωt)
//   · 法拉第电磁感应：ε₂ = −k·N₂·dΦ/dt（楞次定律：感应电动势总是阻碍磁通的变化）
//   · 负载与功率：I₂ = U₂/R；理想时 U₁I₁ = U₂I₂，I₁ = I₀ + (N₂/N₁)·I₂
//   · 磁路：L = μ₀μᵣN²S/l，M = k√(L₁L₂)；铁芯饱和用 B = B_sat·tanh(μ₀μᵣH/B_sat) 描述
//   · 损耗：铜损 I²R、涡流损耗 ∝ f²B²（硅钢片叠压减小涡流）、磁滞损耗 ∝ f·B^1.6
//   · 频率效应：U₁ 固定时 U₂ 与频率无关，但 Φ ∝ 1/f；频率过低 → 磁通过大 → 铁芯饱和
// ============================================================================
import { MU_0 } from '../../physics/em.js';

export { MU_0 };

// ---------------------------------------------------------------------------
// 几何与材料常量
// ---------------------------------------------------------------------------
/** 闭合铁芯：截面积 S、平均磁路长度 l、体积 V */
export const CORE_S = 4.0e-4; // 4 cm²（20 mm × 20 mm）
export const CORE_L = 0.2; // 0.2 m
export const CORE_V = CORE_S * CORE_L;
/** 绕组：每匝平均长度、铜线直径、铜的电阻率 */
export const TURN_LEN = 0.08; // m
export const WIRE_D = 1.2e-3; // m
export const RHO_CU = 1.68e-8; // Ω·m

/**
 * 铁芯材料
 *   muR  相对磁导率；k 耦合系数；Bsat 饱和磁感应强度 (T)
 *   kh   磁滞损耗系数 (W·m⁻³·Hz⁻¹·T⁻ⁿ)；ke 涡流损耗系数 (W·m⁻³·Hz⁻²·T⁻²)
 *   n    磁滞损耗的指数（Steinmetz 经验公式）
 */
export const CORES = [
  { id: 'silicon', label: '硅钢片（叠压）', muR: 7000, k: 0.995, Bsat: 1.6, kh: 20, ke: 0.12, n: 1.6 },
  { id: 'ferrite', label: '铁氧体', muR: 2000, k: 0.98, Bsat: 0.4, kh: 12, ke: 0.002, n: 1.6 },
  { id: 'air', label: '空气芯', muR: 1, k: 0.15, Bsat: Infinity, kh: 0, ke: 0, n: 1.6 },
];

export function coreById(id) {
  return CORES.find((c) => c.id === id) || CORES[0];
}

// ---------------------------------------------------------------------------
// 基本关系
// ---------------------------------------------------------------------------
/** 角频率 ω = 2πf (rad/s) */
export function omegaOf(f) {
  return 2 * Math.PI * f;
}

/** 变压比 n = N₂/N₁ */
export function turnsRatio(N1, N2) {
  return N2 / N1;
}

/**
 * 磁通幅值 Φ_m = U₁√2/(ω·N₁) (Wb)
 *   正弦稳态、忽略线圈电阻时由原边电压唯一确定（"电压决定磁通"）
 */
export function fluxAmplitude(U1, f, N1) {
  return (U1 * Math.SQRT2) / (omegaOf(f) * N1);
}

/** 磁感应强度 B = Φ/S (T) */
export function fluxDensity(Phi, S = CORE_S) {
  return Phi / S;
}

/** 自感 L = μ₀·μᵣ·N²·S/l (H)，闭合铁芯 */
export function selfInductance(N, muR, S = CORE_S, l = CORE_L) {
  return (MU_0 * muR * N * N * S) / l;
}

/** 互感 M = k·√(L₁·L₂) (H) */
export function mutualInductance(L1, L2, k = 1) {
  return k * Math.sqrt(L1 * L2);
}

/** 耦合系数 k = M/√(L₁·L₂) */
export function couplingCoefficient(M, L1, L2) {
  return M / Math.sqrt(L1 * L2);
}

/** 副边电压有效值 U₂ = k·(N₂/N₁)·U₁ (V)；理想变压器 k = 1 */
export function secondaryVoltage(U1, N1, N2, k = 1) {
  return (k * N2 * U1) / N1;
}

/** 负载电流 I₂ = U₂/R (A)；开路（R = ∞）时为 0 */
export function loadCurrent(U2, R) {
  return R > 0 && Number.isFinite(R) ? U2 / R : 0;
}

/** 绕组电阻 R = ρ·N·l_匝/A (Ω) */
export function windingResistance(N, d = WIRE_D, turnLen = TURN_LEN) {
  return (RHO_CU * N * turnLen) / (Math.PI * (d / 2) ** 2);
}

/**
 * 励磁（空载）电流的有效值 (A)
 *   磁化曲线 B = B_sat·tanh(μ₀μᵣH/B_sat) 的反函数给出 H(B)：
 *     B ≪ B_sat 时 H ≈ B/(μ₀μᵣ)（线性区，I₀ ∝ Φ ∝ 1/f）；
 *     B → B_sat 时 H 急剧增大（铁芯饱和）。
 *   深度饱和（B ≥ B_sat）时磁通无法在铁芯中建立，励磁电流由原边绕组电阻限制：I₀ = U₁/R₁。
 */
export function magnetizingCurrent(N1, U1, f, core, R1 = 0) {
  const B = fluxDensity(fluxAmplitude(U1, f, N1));
  const mu = MU_0 * core.muR;
  const hasSat = Number.isFinite(core.Bsat) && core.Bsat > 0;
  const xs = hasSat ? B / core.Bsat : 0;
  let I;
  if (hasSat && xs >= 0.999) I = R1 > 0 ? U1 / R1 : 1e3;
  else {
    const H = hasSat ? (core.Bsat / mu) * Math.atanh(xs) : B / mu;
    I = (H * CORE_L) / N1 / Math.SQRT2;
  }
  // 串联的绕组电阻限制了励磁电流（空气芯在低频下几乎短路）
  if (R1 > 0) I = Math.min(I, U1 / R1);
  return I;
}

/** 线性区励磁电流（不考虑饱和），用于对比饱和程度 */
export function linearMagnetizingCurrent(N1, U1, f, core) {
  const B = fluxDensity(fluxAmplitude(U1, f, N1));
  return (B * CORE_L) / (MU_0 * core.muR * N1) / Math.SQRT2;
}

// ---------------------------------------------------------------------------
// 损耗与效率
// ---------------------------------------------------------------------------
/** 磁滞损耗 P_h = k_h·f·Bⁿ·V (W) */
export function hysteresisLoss(f, B, core) {
  return core.kh * f * Math.pow(Math.abs(B), core.n) * CORE_V;
}

/** 涡流损耗 P_e = k_e·f²·B²·V (W)；硅钢片叠压（薄片 + 片间绝缘）使 k_e 大幅减小 */
export function eddyLoss(f, B, core) {
  return core.ke * f * f * B * B * CORE_V;
}

/** 铁损（磁滞 + 涡流）(W) */
export function coreLoss(f, B, core) {
  return hysteresisLoss(f, B, core) + eddyLoss(f, B, core);
}

/** 铜损 P_cu = I₁²R₁ + I₂²R₂ (W) */
export function copperLoss(I1, R1, I2, R2) {
  return I1 * I1 * R1 + I2 * I2 * R2;
}

/** 效率 η = P₂/(P₂ + 铜损 + 铁损) */
export function efficiency(P2, Pcu, Pfe) {
  const t = P2 + Pcu + Pfe;
  return t > 0 ? P2 / t : 0;
}

/** 理想变压器功率守恒的检验量 S₁/S₂ = U₁I₁/(U₂I₂)，理想值为 1；开路时为 ∞ */
export function powerBalance(U1, I1, U2, I2) {
  const s2 = U2 * I2;
  return s2 > 0 ? (U1 * I1) / s2 : Infinity;
}

// ---------------------------------------------------------------------------
// 波形（瞬时值）
//   约定：Φ(θ) = Φ_m·sin θ，θ = ωt 为电角度
//     u₁ = N₁·dΦ/dt = U₁√2·cos θ            （原边电压超前磁通 90°）
//     ε₂ = −k·N₂·dΦ/dt = −k·N₂·ω·Φ_m·cos θ  （副边电动势滞后磁通 90°，与 u₁ 反相）
//     u₂ = −ε₂                              （端电压：绕组极性使电压表读数为正，与 u₁ 同相）
//     i₂ = u₂/R                             （电阻负载：与 u₂ 同相）
//     i₁ = I₁p·√2·cos θ + I₀·√2·sin θ       （有功分量与 u₁ 同相，励磁分量与磁通同相）
// ---------------------------------------------------------------------------
/** 瞬时值：s 为 solve() 的结果，out 为可复用的输出对象 */
export function instantaneous(theta, s, out = {}) {
  const c = Math.cos(theta);
  const sn = Math.sin(theta);
  out.u1 = s.U1 * Math.SQRT2 * c;
  out.phi = s.Phi * sn;
  out.dphi = s.Phi * s.omega * c;
  out.e2 = -s.k * s.N2 * out.dphi;
  out.u2 = -out.e2;
  out.i2 = s.open ? 0 : out.u2 / s.R;
  out.i1 = s.I1p * Math.SQRT2 * c + s.I0 * Math.SQRT2 * sn;
  return out;
}

/** 原边电压瞬时值 u₁(t) = U₁√2·cos(ωt) (V) */
export function primaryVoltage(t, U1, f) {
  return U1 * Math.SQRT2 * Math.cos(omegaOf(f) * t);
}

/** 磁通瞬时值 Φ(t) = Φ_m·sin(ωt) (Wb) */
export function fluxAt(t, Phi, f) {
  return Phi * Math.sin(omegaOf(f) * t);
}

/** 磁通变化率 dΦ/dt = Φ_m·ω·cos(ωt) (Wb/s) */
export function fluxRateAt(t, Phi, f) {
  return Phi * omegaOf(f) * Math.cos(omegaOf(f) * t);
}

/** 副边电动势 ε₂(t) = −k·N₂·dΦ/dt (V) */
export function secondaryEmfAt(t, Phi, f, N2, k = 1) {
  return -k * N2 * fluxRateAt(t, Phi, f);
}

// ---------------------------------------------------------------------------
// 稳态求解
// ---------------------------------------------------------------------------
/**
 * 求解变压器的全部稳态量
 *   p: { N1, N2, U1, f, R, core }；R ≤ 0 或非有限值视为开路
 *   opts.ideal: 理想变压器（无损耗、k = 1、无励磁电流），用于验证理想关系
 */
export function solve(p, { ideal = false } = {}) {
  const N1 = Math.max(1, Number(p.N1) || 1);
  const N2 = Math.max(1, Number(p.N2) || 1);
  const U1 = Math.max(0, Number(p.U1) || 0);
  const f = Math.max(1e-6, Number(p.f) || 1e-6);
  const R = p.R > 0 && Number.isFinite(p.R) ? Number(p.R) : Infinity;
  const core = coreById(p.core);
  const omega = omegaOf(f);
  const ratio = N2 / N1;
  const k = ideal ? 1 : core.k;
  const R1 = ideal ? 0 : windingResistance(N1);
  const R2 = ideal ? 0 : windingResistance(N2);
  const Phi = fluxAmplitude(U1, f, N1);
  const B = fluxDensity(Phi);
  const L1 = selfInductance(N1, core.muR);
  const L2 = selfInductance(N2, core.muR);
  const M = mutualInductance(L1, L2, k);
  const U2 = secondaryVoltage(U1, N1, N2, k);
  const open = !Number.isFinite(R);
  const I2 = open ? 0 : U2 / R;
  const P2 = U2 * I2;
  const I0 = ideal ? 0 : magnetizingCurrent(N1, U1, f, core, R1);
  const Pcu2 = I2 * I2 * R2;
  const Pfe = ideal ? 0 : coreLoss(f, B, core);
  // 输入有功功率 P₁ = P₂ + 铜损 + 铁损，而 P₁ = U₁·I₁p、I₁² = I₁p² + I₀²，
  // 消去 I₁p 得关于 x = I₁² 的二次方程：R₁²x² + (2AR₁ − U₁²)x + (A² + I₀²U₁²) = 0，A = P₂ + P_cu2 + P_fe
  const A = P2 + Pcu2 + Pfe;
  let x = 0;
  if (U1 > 0) {
    x = (A / U1) ** 2 + I0 * I0; // R₁ = 0 时的解
    if (R1 > 0) {
      const a = R1 * R1;
      const b = 2 * A * R1 - U1 * U1;
      const c0 = A * A + I0 * I0 * U1 * U1;
      const disc = b * b - 4 * a * c0;
      if (disc > 0) {
        const root = b < 0 ? (2 * c0) / (-b + Math.sqrt(disc)) : (-b - Math.sqrt(disc)) / (2 * a);
        if (Number.isFinite(root) && root > 0) x = root;
      }
    }
  }
  const I1 = Math.sqrt(Math.max(0, x));
  const Pcu1 = x * R1;
  const P1 = A + Pcu1;
  const I1p = U1 > 0 ? P1 / U1 : 0;
  const cosPhi = I1 > 0 ? Math.min(1, I1p / I1) : 1;
  const Pcu = Pcu1 + Pcu2;
  const eta = efficiency(P2, Pcu, Pfe);
  const sat = Number.isFinite(core.Bsat) && core.Bsat > 0 ? B / core.Bsat : 0;
  return {
    N1,
    N2,
    U1,
    f,
    R,
    core,
    omega,
    ratio,
    k,
    Phi,
    B,
    L1,
    L2,
    M,
    U2,
    I1,
    I2,
    I0,
    I1p,
    cosPhi,
    P1,
    P2,
    Pcu1,
    Pcu2,
    Pcu,
    Pfe,
    Ploss: Pcu + Pfe,
    eta,
    R1,
    R2,
    sat,
    open,
    saturated: sat >= 0.999,
  };
}

/** 理想变压器原边电流 I₁ = (N₂/N₁)·I₂（无励磁电流） */
export function idealPrimaryCurrent(N1, N2, I2) {
  return (N2 / N1) * I2;
}

/** 反射到原边的等效阻抗 Z₁ = (N₁/N₂)²·R (Ω) */
export function reflectedImpedance(N1, N2, R) {
  return (N1 / N2) ** 2 * R;
}
