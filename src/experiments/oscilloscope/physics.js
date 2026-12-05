// ============================================================================
// 示波器与交流电（RLC 串联谐振）物理内核（纯 JS，SI 单位，不依赖 three / DOM，可在 Node 中运行）
//   · 信号源：正弦 / 方波 / 三角波，u(τ) = U·wave(θ)，θ = ωτ（τ 为物理时间）
//   · RLC 串联：L·di/dτ + R·i + u_C = u(τ)，C·du_C/dτ = i
//       稳态：Z = R + j(ωL − 1/ωC)，f₀ = 1/(2π√(LC))，Q = ω₀L/R = √(L/C)/R，Δf = f₀/Q = R/(2πL)
//       暂态：s² + (R/L)s + 1/(LC) = 0；欠阻尼时 e^(−ατ)·(cos ω_d τ + …)，α = R/(2L)，ω_d = √(ω₀² − α²)
//   · 数值积分：固定步长 RK4 + 自适应子步（保证 ω_max·h ≤ 0.1，长时间运行不发散、不出 NaN）
//   · 测量：整数周期盒式平均求基波相量（振幅比、相位差）、平均功率、电流有效值、功率因数；
//           自由振荡（信号源断开）时由相邻峰值之比求衰减系数 α
//   · 示波器：扫描模式（时基 + 触发）与 X-Y 模式（李萨如图形）共用的数据缓冲
//   · 示波管：电子枪、两对偏转板、荧光屏（"电子束"视图）
// ============================================================================
import { QE, ME } from '../../physics/em.js';

export const TWO_PI = Math.PI * 2;
export const U_PRE = 5; // 自由振荡（信号源断开）时电容的预充电电压 (V)

// ---------------------------------------------------------------------------
// 信号源波形
// ---------------------------------------------------------------------------
export const WAVES = [
  { id: 0, key: 'sine', label: '正弦波' },
  { id: 1, key: 'square', label: '方波' },
  { id: 2, key: 'triangle', label: '三角波' },
];

export function waveOf(id) {
  const i = Math.max(0, Math.min(WAVES.length - 1, Math.round(Number(id) || 0)));
  return WAVES[i];
}

/** 归一化波形（幅值 1）：θ 为相位（弧度），周期 2π */
export function waveValue(kind, theta) {
  const s = Math.sin(theta);
  if (kind === 1) return s >= 0 ? 1 : -1; // 方波
  if (kind === 2) return (2 / Math.PI) * Math.asin(s); // 三角波
  return s; // 正弦波
}

/** 有效值 / 幅值 */
export function waveRms(kind) {
  return kind === 1 ? 1 : kind === 2 ? Math.sqrt(1 / 3) : Math.SQRT1_2;
}

/** 基波幅值 / 幅值（方波 4/π ≈ 1.273，三角波 8/π² ≈ 0.811） */
export function waveFundamental(kind) {
  return kind === 1 ? 4 / Math.PI : kind === 2 ? 8 / Math.PI ** 2 : 1;
}

// ---------------------------------------------------------------------------
// RLC 串联电路的解析关系
// ---------------------------------------------------------------------------
/** 谐振角频率 ω₀ = 1/√(LC) (rad/s) */
export function omega0(L, C) {
  return 1 / Math.sqrt(L * C);
}

/** 谐振频率 f₀ = 1/(2π√(LC)) (Hz) */
export function resonantFreq(L, C) {
  return omega0(L, C) / TWO_PI;
}

/** 品质因数 Q = ω₀L/R = 1/(ω₀CR) = √(L/C)/R */
export function qualityFactor(L, C, R) {
  return Math.sqrt(L / C) / R;
}

/** 通频带宽度 Δf = f₀/Q = R/(2πL) (Hz) */
export function bandwidth(L, R) {
  return R / (TWO_PI * L);
}

/** 半功率（−3 dB）频率：f₁,₂ = f₀·(√(1 + 1/4Q²) ∓ 1/2Q) */
export function halfPowerFreqs(L, C, R) {
  const f0 = resonantFreq(L, C);
  const Q = qualityFactor(L, C, R);
  const g = Math.sqrt(1 + 1 / (4 * Q * Q));
  return { f1: f0 * (g - 1 / (2 * Q)), f2: f0 * (g + 1 / (2 * Q)) };
}

/** 电容电压幅值最大时的频率（略低于 f₀）：f_C = f₀·√(1 − 1/2Q²) */
export function capPeakFreq(L, C, R) {
  const Q = qualityFactor(L, C, R);
  const v = 1 - 1 / (2 * Q * Q);
  return v > 0 ? resonantFreq(L, C) * Math.sqrt(v) : 0;
}

/** 感抗、容抗与总电抗：X = ωL − 1/ωC */
export function reactance(L, C, f) {
  const w = TWO_PI * f;
  const XL = w * L;
  const XC = 1 / (w * C);
  return { XL, XC, X: XL - XC };
}

/** 阻抗：Z = R + jX，返回模、相角（电流滞后于电压的角度）与各分量 */
export function impedance(R, L, C, f) {
  const { XL, XC, X } = reactance(L, C, f);
  return { R, XL, XC, X, Z: Math.hypot(R, X), phase: Math.atan2(X, R) };
}

/** 电流幅值 I_m = U/|Z|（U 为峰值） */
export function currentAmplitude(U, R, L, C, f) {
  return U / impedance(R, L, C, f).Z;
}

/** 电容电压幅值 U_Cm = I_m/(ωC) */
export function capacitorAmplitude(U, R, L, C, f) {
  return currentAmplitude(U, R, L, C, f) / (TWO_PI * f * C);
}

/** 幅频特性 |U_C/U| = 1/(ωC|Z|) */
export function transferMag(R, L, C, f) {
  return 1 / (TWO_PI * f * C * impedance(R, L, C, f).Z);
}

/** 相频特性 arg(U_C/U) = −π/2 − atan2(ωL − 1/ωC, R)（电容电压相对电源电压的相位） */
export function transferPhase(R, L, C, f) {
  return -Math.PI / 2 - Math.atan2(reactance(L, C, f).X, R);
}

/** 功率因数 cosφ = R/|Z| */
export function powerFactor(R, L, C, f) {
  return R / impedance(R, L, C, f).Z;
}

/** 平均有功功率 P = ½·I_m²·R（U 为峰值） */
export function averagePower(U, R, L, C, f) {
  const I = currentAmplitude(U, R, L, C, f);
  return 0.5 * I * I * R;
}

/** 衰减系数 α = R/(2L) (1/s) */
export function dampingAlpha(L, R) {
  return R / (2 * L);
}

/** 暂态衰减时间常数 τ = 1/α = 2L/R (s) */
export function decayTime(L, R) {
  return (2 * L) / R;
}

/** 阻尼振荡角频率 ω_d = √(ω₀² − α²)（过阻尼时为 0） */
export function dampedOmega(L, C, R) {
  const a = dampingAlpha(L, R);
  const w0 = omega0(L, C);
  return w0 > a ? Math.sqrt(w0 * w0 - a * a) : 0;
}

/** 阻尼比 ζ = α/ω₀ = (R/2)·√(C/L) */
export function dampingRatio(L, C, R) {
  return (R / 2) * Math.sqrt(C / L);
}

/**
 * 数值积分的"刚性"尺度：取 ω₀、ω、R/L 三者中的最大者
 *   系统矩阵的特征值为 s = −R/(2L) ± √((R/2L)² − 1/(LC))，|s| 的上界即此值
 */
export function stiffness(L, C, R, f) {
  return Math.max(omega0(L, C), TWO_PI * f, R / L);
}

/** 子步数：保证 ω_max·h_sub ≤ 0.1（RK4 稳定域为 2.78，0.1 时相位误差约 1e-5） */
export function substepsFor(wmax, h) {
  return Math.max(1, Math.min(8192, Math.ceil((wmax * h) / 0.1)));
}

/**
 * 自由响应（电源为零）的解析解：给定初始电流 i₀ 与电容电压 u_C0
 *   欠阻尼：u_C = e^(−αt)(A·cos ω_d t + B·sin ω_d t)，A = u_C0，B = (i₀/C + α·u_C0)/ω_d
 *   过阻尼 / 临界阻尼：按实特征根 s₁,₂ 展开
 */
export function freeResponse(i0, uC0, L, C, R, t, out = {}) {
  const a = R / (2 * L);
  const d = a * a - 1 / (L * C);
  if (d < 0) {
    const wd = Math.sqrt(-d);
    const A = uC0;
    const B = (i0 / C + a * uC0) / wd;
    const e = Math.exp(-a * t);
    const c = Math.cos(wd * t);
    const s = Math.sin(wd * t);
    out.uC = e * (A * c + B * s);
    out.i = C * e * ((wd * B - a * A) * c - (a * B + wd * A) * s);
    return out;
  }
  const r = Math.sqrt(d);
  if (r > 1e-12) {
    const s1 = -a + r;
    const s2 = -a - r;
    const A = (i0 / C - s2 * uC0) / (s1 - s2);
    const B = uC0 - A;
    out.uC = A * Math.exp(s1 * t) + B * Math.exp(s2 * t);
    out.i = C * (A * s1 * Math.exp(s1 * t) + B * s2 * Math.exp(s2 * t));
    return out;
  }
  // 临界阻尼：u_C = (u_C0 + K·t)·e^(−αt)，K = i₀/C + α·u_C0
  const K = i0 / C + a * uC0;
  const e = Math.exp(-a * t);
  out.uC = (uC0 + K * t) * e;
  out.i = C * (K - a * (uC0 + K * t)) * e;
  return out;
}

const _tr = { i: 0, uC: 0 };

/**
 * 正弦电源 u = U·sin(ωt) 在 t = 0 接入时的完整解析解（稳态 + 暂态）
 *   稳态：i_ss = I_m·sin(ωt − φ)，u_C,ss = U_Cm·sin(ωt − φ − π/2)，φ = atan2(X, R)
 *   暂态：初始条件取"总初始值 − 稳态初值"，再套用自由响应
 */
export function sineResponse(i0, uC0, U, f, L, C, R, t, out = {}) {
  const w = TWO_PI * f;
  const X = w * L - 1 / (w * C);
  const Z = Math.hypot(R, X);
  const phi = Math.atan2(X, R);
  const Im = U / Z;
  const Ucm = Im / (w * C);
  const a = w * t - phi;
  const iss = Im * Math.sin(a);
  const ucss = Ucm * Math.sin(a - Math.PI / 2);
  const iss0 = Im * Math.sin(-phi);
  const ucss0 = Ucm * Math.sin(-phi - Math.PI / 2);
  freeResponse(i0 - iss0, uC0 - ucss0, L, C, R, t, _tr);
  out.i = iss + _tr.i;
  out.uC = ucss + _tr.uC;
  return out;
}

// ---------------------------------------------------------------------------
// 状态量布局（全部放进一个 Float64Array）
// ---------------------------------------------------------------------------
export const S = {
  TAU: 0, // 物理时间 τ（秒）——受"时间流速"放慢
  THETA: 1, // 信号源相位 θ（弧度，0…2π）
  THETA_X: 2, // 参考源相位（X 输入）
  I: 3, // 电流 i (A)
  UC: 4, // 电容电压 u_C (V)
  U1: 5, // 电源电压瞬时值 (V)
  U2: 6, // CH2 瞬时值 (V)
  UX: 7, // X 输入瞬时值 (V)
  Z1R: 8, // 电源电压基波相量（实测）
  Z1I: 9,
  ZCR: 10, // 电容电压基波相量（实测）
  ZCI: 11,
  AMP1: 12, // 实测电源基波幅值 (V)
  AMPC: 13, // 实测电容电压基波幅值 (V)
  PHIC: 14, // 实测相位差 arg(U_C) − arg(U)（rad）
  RATIO: 15, // 实测振幅比 |U_C/U|
  PAVG: 16, // 实测平均有功功率 (W)
  IRMS: 17, // 实测电流有效值 (A)
  U1RMS: 18, // 实测电源电压有效值 (V)
  COSPHI: 19, // 实测功率因数
  PK_T1: 20, // 自由振荡：最近两个峰值的时间与幅值
  PK_A1: 21,
  PK_T2: 22,
  PK_A2: 23,
  PK_CNT: 24, // 已捕获的峰值数
  ALPHA: 25, // 实测衰减系数 (1/s)
  PK_P1: 26, // 峰值检测：上一步 |u_C|、上上步 |u_C|、上一步时刻
  PK_P2: 27,
  PK_TP: 28,
  SUB_H: 29, // 最近一次子步长 (s)
  BUF_N: 30, // 示波缓冲：样本数 / 写指针 / 最近记录时刻
  BUF_H: 31,
  BUF_T: 32,
  MEAS_N: 33, // 测量环：样本数 / 写指针 / 最近记录时刻 / 记录间隔
  MEAS_H: 34,
  MEAS_T: 35,
  MEAS_DT: 36,
  SW_PHASE: 37, // 扫频：0 待机 / 1 进行中 / 2 完成
  SW_K: 38, // 当前扫频点序号
  SW_T: 39, // 当前点已等待的物理时间 (s)
  SW_N: 40, // 已记录点数
  SW_F0: 41, // 扫频前的频率（结束后恢复）
  MEAS_AGE: 42, // 距离上次测量的步数
  N_SCAL: 43,
};

export const N_BUF = 512; // 示波缓冲样本数
export const BUF_STRIDE = 5; // τ、u₁、u_C、i、u_x
export const N_MEAS = 480; // 测量环样本数
export const MEAS_STRIDE = 5; // τ、θ、u₁、u_C、i
export const NP_SWEEP = 31; // 扫频点数
export const PTS_STRIDE = 3; // f、振幅比、相位差
export const BUF0 = S.N_SCAL;
export const MEAS0 = BUF0 + N_BUF * BUF_STRIDE;
export const PTS0 = MEAS0 + N_MEAS * MEAS_STRIDE;
export const N_STATE = PTS0 + NP_SWEEP * PTS_STRIDE;

/** 扫频：第 k 个点的频率（相对 f₀ 的倍率，在谐振点附近加密） */
export function sweepRatio(k, n = NP_SWEEP) {
  const v = (2 * k) / (n - 1) - 1; // −1 … 1
  const u = Math.sign(v) * Math.abs(v) ** 1.5;
  return Math.exp(1.1 * u); // e^(−1.1) ≈ 0.33 … e^(1.1) ≈ 3.0
}

// ---------------------------------------------------------------------------
// 数值积分
// ---------------------------------------------------------------------------
/** 初始化（或重置）电路状态：信号源断开时电容预充电到 U_PRE */
export function initCircuit(s, p) {
  s.fill(0);
  s[S.THETA_X] = p.refPhase || 0;
  s[S.UC] = p.src ? 0 : U_PRE;
  s[S.COSPHI] = 1;
  s[S.BUF_T] = -1e9;
  s[S.MEAS_T] = -1e9;
  s[S.MEAS_DT] = 1e-5;
  s[S.SW_F0] = p.f || 0;
}

/** 清空测量环（频率变化后旧样本不再适用） */
export function clearMeasure(s) {
  s[S.MEAS_N] = 0;
  s[S.MEAS_H] = 0;
  s[S.MEAS_T] = -1e9;
  s[S.Z1R] = 0;
  s[S.Z1I] = 0;
  s[S.ZCR] = 0;
  s[S.ZCI] = 0;
  s[S.AMP1] = 0;
  s[S.AMPC] = 0;
  s[S.RATIO] = 0;
}

/** 清空示波缓冲 */
export function clearScope(s) {
  s[S.BUF_N] = 0;
  s[S.BUF_H] = 0;
  s[S.BUF_T] = -1e9;
}

/** CH2 通道电压：0 电容电压 / 1 电阻电压（∝ 电流）/ 2 电感电压 */
export function ch2Voltage(ch2, u1, uc, i, R) {
  return ch2 === 1 ? R * i : ch2 === 2 ? u1 - R * i - uc : uc;
}

/**
 * 推进一个物理步（h 为"放慢后"的物理时间步长 = 时间流速 × 仿真步长）
 *   p: { R, L, C, U, f, wave, src, ch2, ratio, refPhase, xref, span }
 *     R(Ω) L(H) C(F) U(峰值 V) f(Hz) wave(0/1/2) src(1 接入 / 0 断开) ch2(0/1/2)
 *     ratio 参考源频率比 f_x/f；refPhase 参考源初相（rad）；xref X 输入是否接参考源
 *     span 示波缓冲需要覆盖的时间跨度（秒）
 */
export function stepCircuit(s, p, h) {
  const R = p.R;
  const L = p.L;
  const C = p.C;
  const f = p.f;
  const w = TWO_PI * f;
  const n = substepsFor(stiffness(L, C, R, f), h);
  const hs = h / n;
  const dtBuf = Math.max(hs, (p.span || 8 / f) / N_BUF);
  const dtMeas = Math.max(hs, 8 / f / N_MEAS);
  const dth = w * hs;
  const dthx = (p.ratio || 1) * dth;
  const uAmp = p.src ? p.U : 0;
  const wave = p.wave;
  const ch2 = p.ch2;
  const xref = !!p.xref;
  const U = p.U;
  let tau = s[S.TAU];
  let th = s[S.THETA];
  let thx = s[S.THETA_X];
  let i = s[S.I];
  let uc = s[S.UC];
  let bufT = s[S.BUF_T];
  let measT = s[S.MEAS_T];
  let pA = s[S.PK_P1];
  let pA2 = s[S.PK_P2];
  let pT = s[S.PK_TP];
  const invL = 1 / L;
  const invC = 1 / C;
  for (let k = 0; k < n; k++) {
    // —— RK4：状态 (i, u_C)，外力 u(θ) 在子步的起点 / 中点 / 终点取值 ——
    const u0 = uAmp * waveValue(wave, th);
    const um = uAmp * waveValue(wave, th + 0.5 * dth);
    const u1 = uAmp * waveValue(wave, th + dth);
    const k1i = (u0 - R * i - uc) * invL;
    const k1u = i * invC;
    const i2 = i + 0.5 * hs * k1i;
    const c2 = uc + 0.5 * hs * k1u;
    const k2i = (um - R * i2 - c2) * invL;
    const k2u = i2 * invC;
    const i3 = i + 0.5 * hs * k2i;
    const c3 = uc + 0.5 * hs * k2u;
    const k3i = (um - R * i3 - c3) * invL;
    const k3u = i3 * invC;
    const i4 = i + hs * k3i;
    const c4 = uc + hs * k3u;
    const k4i = (u1 - R * i4 - c4) * invL;
    const k4u = i4 * invC;
    i += (hs / 6) * (k1i + 2 * k2i + 2 * k3i + k4i);
    uc += (hs / 6) * (k1u + 2 * k2u + 2 * k3u + k4u);
    tau += hs;
    th += dth;
    if (th >= TWO_PI) th -= TWO_PI;
    thx += dthx;
    if (thx >= TWO_PI) thx -= TWO_PI;
    const uEnd = u1;
    const ux = xref ? U * Math.sin(thx) : uEnd;

    // —— 示波缓冲（按时间跨度抽稀，保证覆盖整个扫描窗口）——
    if (tau - bufT >= dtBuf) {
      const o = BUF0 + s[S.BUF_H] * BUF_STRIDE;
      s[o] = tau;
      s[o + 1] = uEnd;
      s[o + 2] = uc;
      s[o + 3] = i;
      s[o + 4] = ux;
      s[S.BUF_H] = (s[S.BUF_H] + 1) % N_BUF;
      if (s[S.BUF_N] < N_BUF) s[S.BUF_N]++;
      bufT = tau;
    }

    // —— 测量环（保证覆盖 8 个周期，供整数周期盒式平均使用）——
    if (tau - measT >= dtMeas) {
      const o = MEAS0 + s[S.MEAS_H] * MEAS_STRIDE;
      s[o] = tau;
      s[o + 1] = th;
      s[o + 2] = uEnd;
      s[o + 3] = uc;
      s[o + 4] = i;
      s[S.MEAS_H] = (s[S.MEAS_H] + 1) % N_MEAS;
      if (s[S.MEAS_N] < N_MEAS) s[S.MEAS_N]++;
      measT = tau;
    }

    // —— 自由振荡：捕获 |u_C| 的局部极大值，用于求衰减系数 ——
    if (!p.src) {
      const a = uc < 0 ? -uc : uc;
      if (pA2 < pA && pA >= a && pA > 1e-9) {
        s[S.PK_T2] = s[S.PK_T1];
        s[S.PK_A2] = s[S.PK_A1];
        s[S.PK_T1] = pT;
        s[S.PK_A1] = pA;
        s[S.PK_CNT] += 1;
        const dtk = s[S.PK_T1] - s[S.PK_T2];
        if (s[S.PK_CNT] >= 2 && dtk > 0 && s[S.PK_A2] > s[S.PK_A1] && s[S.PK_A1] > 1e-12) {
          s[S.ALPHA] = Math.log(s[S.PK_A2] / s[S.PK_A1]) / dtk;
        }
      }
      pA2 = pA;
      pA = a;
      pT = tau;
    }
  }
  s[S.TAU] = tau;
  s[S.THETA] = th;
  s[S.THETA_X] = thx;
  s[S.I] = i;
  s[S.UC] = uc;
  const uNow = uAmp * waveValue(wave, th);
  s[S.U1] = uNow;
  s[S.U2] = ch2Voltage(ch2, uNow, uc, i, R);
  s[S.UX] = xref ? U * Math.sin(thx) : uNow;
  s[S.SUB_H] = hs;
  s[S.BUF_T] = bufT;
  s[S.MEAS_T] = measT;
  s[S.MEAS_DT] = dtMeas;
  s[S.PK_P1] = pA;
  s[S.PK_P2] = pA2;
  s[S.PK_TP] = pT;
}

/**
 * 由测量环做整数周期盒式平均，求基波相量与功率量（数据不足时返回 null）
 *   窗口 = 最近 k 个周期；A = (2/Δ)·∫u·e^(−jθ)dτ → |A| 为基波幅值，arg(A) 为相对 sin θ 的相位
 */
export function measureCircuit(s, f, out = {}, k = 4) {
  const n = s[S.MEAS_N];
  if (n < 8) return null;
  const span = k / f;
  const tEnd = s[S.MEAS_T];
  const tA = tEnd - span;
  const hr = s[S.MEAS_DT] * 0.5;
  const head = s[S.MEAS_H];
  let sw = 0;
  let a1r = 0;
  let a1i = 0;
  let acr = 0;
  let aci = 0;
  let sp = 0;
  let si2 = 0;
  let su2 = 0;
  for (let q = 0; q < n; q++) {
    const idx = (head - 1 - q + N_MEAS * 2) % N_MEAS;
    const o = MEAS0 + idx * MEAS_STRIDE;
    const t = s[o];
    if (t + hr <= tA) break;
    const lo = t - hr > tA ? t - hr : tA;
    const hi = t + hr < tEnd ? t + hr : tEnd;
    const wgt = hi - lo;
    if (wgt <= 0) continue;
    const th = s[o + 1];
    const c = Math.cos(th);
    const sn = Math.sin(th);
    const u1 = s[o + 2];
    const uc = s[o + 3];
    const ii = s[o + 4];
    a1r += wgt * 2 * u1 * c;
    a1i -= wgt * 2 * u1 * sn;
    acr += wgt * 2 * uc * c;
    aci -= wgt * 2 * uc * sn;
    sp += wgt * u1 * ii;
    si2 += wgt * ii * ii;
    su2 += wgt * u1 * u1;
    sw += wgt;
  }
  if (sw < 0.5 * span) return null;
  out.z1r = a1r / sw;
  out.z1i = a1i / sw;
  out.zcr = acr / sw;
  out.zci = aci / sw;
  out.amp1 = Math.hypot(out.z1r, out.z1i);
  out.ampc = Math.hypot(out.zcr, out.zci);
  let ph = Math.atan2(out.zci, out.zcr) - Math.atan2(out.z1i, out.z1r);
  if (ph > Math.PI) ph -= TWO_PI;
  else if (ph <= -Math.PI) ph += TWO_PI;
  out.phi = ph;
  out.ratio = out.amp1 > 0 ? out.ampc / out.amp1 : 0;
  out.P = sp / sw;
  out.irms = Math.sqrt(si2 / sw);
  out.u1rms = Math.sqrt(su2 / sw);
  out.cosPhi = out.u1rms * out.irms > 0 ? Math.max(-1, Math.min(1, out.P / (out.u1rms * out.irms))) : 1;
  return out;
}

/** 直接跳到稳态（正弦源）：按解析稳态设置 i 与 u_C，并清空测量环 */
export function settleCircuit(s, p) {
  const w = TWO_PI * p.f;
  const X = w * p.L - 1 / (w * p.C);
  const Z = Math.hypot(p.R, X);
  const phi = Math.atan2(X, p.R);
  const Im = p.src ? p.U / Z : 0;
  const Ucm = Im / (w * p.C);
  const th = s[S.THETA];
  s[S.I] = Im * Math.sin(th - phi);
  s[S.UC] = Ucm * Math.sin(th - phi - Math.PI / 2);
  const uNow = p.src ? p.U * waveValue(p.wave, th) : 0;
  s[S.U1] = uNow;
  s[S.U2] = ch2Voltage(p.ch2, uNow, s[S.UC], s[S.I], p.R);
  s[S.UX] = p.xref ? p.U * Math.sin(s[S.THETA_X]) : uNow;
  clearMeasure(s);
}

// ---------------------------------------------------------------------------
// 示波器
// ---------------------------------------------------------------------------
/**
 * 在示波缓冲中寻找最近一次触发（CH1 穿过触发电平的时刻，线性插值）
 *   slope > 0 上升沿 / < 0 下降沿；tMax 之前（含）的最后一次穿越；找不到返回 null
 */
export function findTrigger(s, level, slope, tMax) {
  const n = s[S.BUF_N];
  if (n < 2) return null;
  const head = s[S.BUF_H];
  for (let q = 0; q < n - 1; q++) {
    const i1 = (head - 1 - q + N_BUF * 2) % N_BUF; // 较新
    const i0 = (head - 2 - q + N_BUF * 2) % N_BUF; // 较旧
    const o1 = BUF0 + i1 * BUF_STRIDE;
    const o0 = BUF0 + i0 * BUF_STRIDE;
    const t1 = s[o1];
    if (t1 > tMax) continue;
    const a = s[o0 + 1] - level;
    const b = s[o1 + 1] - level;
    const hit = slope > 0 ? a < 0 && b >= 0 : a > 0 && b <= 0;
    if (!hit) continue;
    const t0 = s[o0];
    return t0 + (t1 - t0) * (a / (a - b));
  }
  return null;
}

/** 由扫频记录点（f、振幅比）线性插值求 −3 dB 带宽；点数不足或未跨过阈值时返回 null */
export function bandwidthFromSweep(s, n = s[S.SW_N]) {
  if (n < 5) return null;
  let ip = 0;
  for (let k = 1; k < n; k++) if (s[PTS0 + k * PTS_STRIDE + 1] > s[PTS0 + ip * PTS_STRIDE + 1]) ip = k;
  const peak = s[PTS0 + ip * PTS_STRIDE + 1];
  if (!(peak > 0) || ip === 0 || ip === n - 1) return null;
  const thr = peak / Math.SQRT2;
  const cross = (dir) => {
    for (let k = ip; k + dir >= 0 && k + dir < n; k += dir) {
      const a = s[PTS0 + k * PTS_STRIDE + 1];
      const b = s[PTS0 + (k + dir) * PTS_STRIDE + 1];
      if (a >= thr && b < thr) {
        const fa = s[PTS0 + k * PTS_STRIDE];
        const fb = s[PTS0 + (k + dir) * PTS_STRIDE];
        return fa + ((fb - fa) * (a - thr)) / (a - b);
      }
    }
    return null;
  };
  const f1 = cross(-1);
  const f2 = cross(1);
  if (f1 == null || f2 == null) return null;
  return { f1, f2, peak, df: f2 - f1 };
}

// ---------------------------------------------------------------------------
// 示波管（电子束视图）
// ---------------------------------------------------------------------------
export const TUBE = {
  zGun: 0, // 阴极
  zAnode: 0.028, // 加速阳极
  zY0: 0.052, // 竖直偏转板入口
  zY1: 0.092, // 竖直偏转板出口
  dY: 0.016, // 竖直偏转板间距
  zX0: 0.106, // 水平偏转板入口
  zX1: 0.152, // 水平偏转板出口
  dX: 0.016, // 水平偏转板间距
  zScreen: 0.205, // 荧光屏
  rScreen: 0.06, // 荧光屏半径（物理模型用）
};

/** 电子经加速电压 U_a 后的速度 v = √(2eU_a/m) */
export function electronSpeed(Ua) {
  return Math.sqrt((2 * QE * Ua) / ME);
}

/** 偏转灵敏度 S = y/U_d = l·(l/2 + D)/(2·U_a·d) */
export function tubeSensitivity(Ua, l, D, d) {
  return (l * (l / 2 + D)) / (2 * Ua * d);
}

/** 电子束在轴向 z 处的横向偏移：x 由水平偏转板（U_x）产生，y 由竖直偏转板（U_y）产生 */
export function beamPoint(Ua, Uy, Ux, z, out = { x: 0, y: 0 }) {
  const G = TUBE;
  const v = electronSpeed(Ua);
  let x = 0;
  let y = 0;
  if (z > G.zY0) {
    const aY = (QE * Uy) / (ME * G.dY);
    const tY = (G.zY1 - G.zY0) / v;
    const u = (Math.min(z, G.zY1) - G.zY0) / v;
    y = 0.5 * aY * u * u;
    if (z > G.zY1) y += aY * tY * ((z - G.zY1) / v);
  }
  if (z > G.zX0) {
    const aX = (QE * Ux) / (ME * G.dX);
    const tX = (G.zX1 - G.zX0) / v;
    const u = (Math.min(z, G.zX1) - G.zX0) / v;
    x = 0.5 * aX * u * u;
    if (z > G.zX1) x += aX * tX * ((z - G.zX1) / v);
  }
  out.x = x;
  out.y = y;
  return out;
}

/** 荧光屏上的光点位置与电子束状态 */
export function beamSpot(Ua, Uy, Ux, out = {}) {
  const G = TUBE;
  const v = electronSpeed(Ua);
  const aY = (QE * Uy) / (ME * G.dY);
  const aX = (QE * Ux) / (ME * G.dX);
  const tY = (G.zY1 - G.zY0) / v;
  const tX = (G.zX1 - G.zX0) / v;
  const yExit = 0.5 * aY * tY * tY;
  const xExit = 0.5 * aX * tX * tX;
  const y = yExit + aY * tY * ((G.zScreen - G.zY1) / v);
  const x = xExit + aX * tX * ((G.zScreen - G.zX1) / v);
  out.x = x;
  out.y = y;
  out.xExit = xExit;
  out.yExit = yExit;
  out.blocked = Math.abs(yExit) > G.dY / 2 || Math.abs(xExit) > G.dX / 2;
  out.onScreen = Math.hypot(x, y) <= G.rScreen;
  return out;
}
