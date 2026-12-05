// ============================================================================
// 密立根油滴实验 · 物理内核（纯 JS，SI 单位，不依赖 three / DOM）
//   · 受力：重力 − 空气浮力、斯托克斯粘滞阻力 6π·η·r·v（带 Cunningham 修正）、电场力 q·E
//   · 运动方程 m·dv/dt = 合力；线性阻力下用指数积分（解析解，无截断误差）
//   · 测量链：位置–时间曲线最小二乘拟合终速 → 反推半径 → 反推电量 → 最大公约数得元电荷
//   · 布朗运动：过阻尼朗之万随机行走（涨落–耗散定理 D = k_B·T/k）
// ============================================================================
import { QE, K_BOLTZMANN } from '../../physics/em.js';

export { QE, K_BOLTZMANN };

export const G = 9.80665; // 重力加速度 (m/s²)
export const P_ATM = 101325; // 标准大气压 (Pa)
export const CUNNINGHAM_B = 8.226e-3; // Cunningham 常数 b (Pa·m) = 6.17×10⁻⁶ m·cmHg × 1333.22 Pa/cmHg
export const R_GAS = 8.314462618; // 普适气体常量 (J/(mol·K))
export const M_AIR = 0.0289647; // 空气摩尔质量 (kg/mol)
export const N_DROP = 14; // 油滴数
export const R_CHAMBER = 5e-3; // 油滴室半径 (m)
export const R_MIN = 1.0e-6; // 油滴半径下限 (m)
export const R_MAX = 1.5e-6; // 油滴半径上限 (m)
export const T_DESIGN = 293.15; // 设计温度 (K)
export const U_DESIGN = 400; // 设计电压 (V)
export const D_DESIGN = 6e-3; // 设计极板间距 (m)
export const SETTLE_T = 1.0; // 换段后等待速度稳定的时间 (s)
export const MEAS_T = 16; // 自动测量的采样窗口 (s)
export const MIN_T = 3; // 可接受的最小采样窗口 (s)
export const FINALIZE_DT = 2; // 读数刷新间隔 (s)
export const D_VIS_JITTER = 1.2e-7; // 显示用横向抖动强度（米²/秒，仅用于画面，不参与测量）

/** 油品：密度决定油滴质量与浮力修正 */
export const OILS = [
  { id: 'watch', label: '钟表油（920 kg/m³）', rho: 920 },
  { id: 'mineral', label: '变压器油（880 kg/m³）', rho: 880 },
  { id: 'silicone', label: '硅油（965 kg/m³）', rho: 965 },
  { id: 'castor', label: '蓖麻油（961 kg/m³）', rho: 961 },
];

export function oilAt(i) {
  const k = Math.round(Number(i) || 0);
  return OILS[Math.max(0, Math.min(OILS.length - 1, k))];
}

// ---------------------------------------------------------------------------
// 空气物性
// ---------------------------------------------------------------------------
/** 空气粘滞系数（Sutherland 公式）η(T) (Pa·s) */
export function airViscosity(T) {
  return 1.716e-5 * (T / 273.15) ** 1.5 * ((273.15 + 110.4) / (T + 110.4));
}

/** 空气密度（理想气体）ρ = p·M/(R·T) (kg/m³) */
export function airDensity(T, p = P_ATM) {
  return (p * M_AIR) / (R_GAS * T);
}

/** Cunningham 修正因子 C = 1 + b/(p·r)：小油滴所受阻力比斯托克斯定律小 C 倍 */
export function cunningham(r, p = P_ATM) {
  return 1 + CUNNINGHAM_B / (p * r);
}

// ---------------------------------------------------------------------------
// 油滴受力与终速
// ---------------------------------------------------------------------------
/** 油滴质量 m = (4/3)·π·r³·ρ_油 (kg) */
export function dropMass(r, rhoOil) {
  return (4 / 3) * Math.PI * r * r * r * rhoOil;
}

/** 扣除空气浮力后的有效质量 m' = (4/3)·π·r³·(ρ_油 − ρ_空气) (kg) */
export function effectiveMass(r, rhoOil, rhoAir) {
  return (4 / 3) * Math.PI * r * r * r * (rhoOil - rhoAir);
}

/** 浮力占比 ρ_空气/ρ_油（重力中被浮力抵消的比例） */
export function buoyancyFraction(rhoOil, rhoAir) {
  return rhoAir / rhoOil;
}

/** 粘滞阻力系数 k = 6π·η·r/C (N·s/m)：阻力 F = −k·v */
export function dragCoefficient(r, eta, p = P_ATM) {
  return (6 * Math.PI * eta * r) / cunningham(r, p);
}

/** 斯托克斯终速（无电场、未作 Cunningham 修正）v_f = 2(ρ_油 − ρ_空气)·g·r²/(9η) (m/s) */
export function stokesTerminalVelocity(r, rhoOil, rhoAir, eta) {
  return (2 * (rhoOil - rhoAir) * G * r * r) / (9 * eta);
}

/** 实际终速（无电场，含 Cunningham 修正）v_f = 2(ρ_油 − ρ_空气)·g·r²·C/(9η) (m/s) */
export function terminalVelocity(r, rhoOil, rhoAir, eta, p = P_ATM) {
  return stokesTerminalVelocity(r, rhoOil, rhoAir, eta) * cunningham(r, p);
}

/**
 * 竖直电场中的终速（向上为正）v = (q·E_y − m'·g)/k
 *   E_y 为电场竖直分量；油滴带负电（q < 0）、上极板接正（E_y < 0）时电场力向上
 */
export function fieldTerminalVelocity(r, q, Ey, rhoOil, rhoAir, eta, p = P_ATM) {
  const k = dragCoefficient(r, eta, p);
  return (q * Ey - effectiveMass(r, rhoOil, rhoAir) * G) / k;
}

/** 速度弛豫时间 τ = m'/k (s)：油滴在 10⁻⁵ s 量级即达到终速 */
export function relaxationTime(r, rhoOil, rhoAir, eta, p = P_ATM) {
  return effectiveMass(r, rhoOil, rhoAir) / dragCoefficient(r, eta, p);
}

/** 使油滴悬浮所需的电场强度 E = m'·g/|q| (V/m) */
export function balanceField(r, q, rhoOil, rhoAir) {
  return (effectiveMass(r, rhoOil, rhoAir) * G) / Math.abs(q);
}

/** 竖直电场分量（向上为正）：极性 0 = 上极板接正（电场向下），1 = 上极板接负（电场向上） */
export function fieldY(U, d, pol = 0) {
  return pol === 0 ? -U / d : U / d;
}

// ---------------------------------------------------------------------------
// 反演：由测得的终速求半径与电量
// ---------------------------------------------------------------------------
/** 由下落终速反推半径（斯托克斯公式，未修正）r = √(9η·v_f/(2Δρ·g)) */
export function radiusFromFallSpeed(vf, rhoOil, rhoAir, eta) {
  const A = (9 * eta * Math.abs(vf)) / (2 * (rhoOil - rhoAir) * G);
  return A > 0 ? Math.sqrt(A) : NaN;
}

/**
 * 由下落终速反推半径（含 Cunningham 修正）
 *   r²·C(r) = 9η·v_f/(2Δρ·g)，C(r) = 1 + b/(p·r) → 不动点迭代 r ← √(A/C(r))
 */
export function radiusFromFallSpeedCorrected(vf, rhoOil, rhoAir, eta, p = P_ATM) {
  const A = (9 * eta * Math.abs(vf)) / (2 * (rhoOil - rhoAir) * G);
  if (!(A > 0)) return NaN;
  let r = Math.sqrt(A);
  for (let i = 0; i < 80; i++) {
    const rn = Math.sqrt(A / cunningham(r, p));
    if (Math.abs(rn - r) <= 1e-14 * r) {
      r = rn;
      break;
    }
    r = rn;
  }
  return r;
}

/**
 * 经典公式（油滴在电场中上升）：q = (4/3)·π·r³·(ρ_油 − ρ_空气)·g·(v_f + v_r)/(E·v_f)
 *   v_f 为无场下落终速，v_r 为加场上升终速，E = U/d
 */
export function chargeFromSpeeds(r, vf, vr, E, rhoOil, rhoAir) {
  if (!(E > 0) || !(vf > 0)) return NaN;
  return (effectiveMass(r, rhoOil, rhoAir) * G * (vf + vr)) / (E * vf);
}

/**
 * 通用公式（上升或加速下落均可）：q = m'·g·|v₁ − v₀|/(E·|v₀|)
 *   v₀ 为无场终速、v₁ 为加场终速（均带符号，向上为正）
 *   上升时 |v₁ − v₀| = v_f + v_r，退化为经典公式
 */
export function chargeFromSignedSpeeds(r, v0, v1, E, rhoOil, rhoAir) {
  if (!(E > 0) || !(Math.abs(v0) > 0)) return NaN;
  return (effectiveMass(r, rhoOil, rhoAir) * G * Math.abs(v1 - v0)) / (E * Math.abs(v0));
}

/** 电量对应的元电荷整数倍 n = round(q/e) */
export function quantize(q) {
  return Math.max(1, Math.round(Math.abs(q) / QE));
}

/** 相对偏差：q 与最近整数倍 n·e 的偏离 */
export function chargeDeviation(q) {
  const n = quantize(q);
  return Math.abs(Math.abs(q) / (n * QE) - 1);
}

/**
 * 由若干个测得的电量求最大公约数（= 元电荷 e）
 *   思路：真实电荷数 n 较小时"q/e 是否接近整数"的判别最灵敏（测量噪声的绝对偏差 ∝ n），
 *   因此只用最小的 K 个电量来检验候选 e = q_min/m（m = 1,2,3,…）：
 *     · 每个候选先用最小二乘 e = Σq_i·n_i/Σn_i² 细化（n_i = round(q_i/e)）
 *     · 再算 χ² = Σ (q_i/e − n_i)²/σ²，σ² = (σ_rel·n_i)² + σ_rel²（相对测量噪声 σ_rel）
 *   取"χ² 不劣于最小值的 3 倍"的候选中 m 最小（e 最大）的一个，即最大公约数。
 *   注意：若所有油滴的电荷数都是某个公因子的倍数（例如全为偶数），只能得到该公因子倍的 e
 */
export function findElementaryCharge(qs, { K = 5, maxMult = 24, sigma = 0.03 } = {}) {
  const list = [];
  for (const q of qs) if (Number.isFinite(q) && Math.abs(q) > 0) list.push(Math.abs(q));
  if (!list.length) return null;
  list.sort((a, b) => a - b);
  const k = Math.min(K, list.length);
  const cands = [];
  for (let m = 1; m <= maxMult; m++) {
    let e = list[0] / m;
    if (!(e > 0)) break;
    let ns = null;
    for (let it = 0; it < 40; it++) {
      const n2 = [];
      let snn = 0;
      let sqn = 0;
      for (let i = 0; i < k; i++) {
        const n = Math.max(1, Math.round(list[i] / e));
        n2.push(n);
        snn += n * n;
        sqn += list[i] * n;
      }
      const en = snn > 0 ? sqn / snn : e;
      const same = ns !== null && n2.every((n, i) => n === ns[i]);
      ns = n2;
      e = en;
      if (same) break;
    }
    let chi = 0;
    let dev = 0;
    for (let i = 0; i < k; i++) {
      const x = list[i] / e;
      const f = x - Math.round(x);
      const s2 = (sigma * Math.round(x)) ** 2 + sigma * sigma;
      chi += (f * f) / s2;
      dev = Math.max(dev, Math.abs(f));
    }
    cands.push({ e, mult: m, dev, chi });
  }
  if (!cands.length) return null;
  let chiMin = Infinity;
  for (const c of cands) if (c.chi < chiMin) chiMin = c.chi;
  const lim = 3 * chiMin + 0.02;
  let best = cands[cands.length - 1];
  for (const c of cands) {
    if (c.chi <= lim) {
      best = c;
      break;
    }
  }
  const e = best.e;
  const ns = list.map((q) => Math.max(1, Math.round(q / e)));
  let maxDev = 0;
  for (let i = 0; i < list.length; i++) maxDev = Math.max(maxDev, Math.abs(list[i] / (ns[i] * e) - 1));
  return { e, ns, maxDev, n: list.length, mult: best.mult, dev: best.dev, chi: best.chi };
}

/**
 * 由两段实测终速反推油滴参数
 *   v0：无场终速（带符号，向上为正，通常为负）；v1：加场终速（带符号）
 */
export function analyse(v0, v1, U, d, rhoOil, rhoAir, eta, p = P_ATM) {
  const vf = Math.abs(v0);
  const E = U / d;
  const r = radiusFromFallSpeedCorrected(vf, rhoOil, rhoAir, eta, p);
  const q = chargeFromSignedSpeeds(r, v0, v1, E, rhoOil, rhoAir);
  return {
    r,
    q,
    n: Number.isFinite(q) ? q / QE : NaN,
    E,
    vf,
    vOn: v1,
    vr: Math.abs(v1),
    C: Number.isFinite(r) ? cunningham(r, p) : NaN,
    eta,
    rhoOil,
    rhoAir,
  };
}

// ---------------------------------------------------------------------------
// 布朗运动
// ---------------------------------------------------------------------------
/** 布朗扩散系数 D = k_B·T/k (m²/s)（涨落–耗散定理） */
export function brownianD(r, eta, T, p = P_ATM) {
  return (K_BOLTZMANN * T) / dragCoefficient(r, eta, p);
}

/** 时间 t 内布朗运动的均方位移根 √(2Dt) (m) */
export function brownianRms(r, eta, T, t, p = P_ATM) {
  return Math.sqrt(2 * brownianD(r, eta, T, p) * Math.max(0, t));
}

// ---------------------------------------------------------------------------
// 伪随机数（状态存放在 s[i]，保证快照 / 回溯可复现）
// ---------------------------------------------------------------------------
/** xorshift32：返回 [0,1) */
export function rand(s, i) {
  let x = s[i] | 0;
  if (x === 0) x = 0x1234567;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  s[i] = x;
  return (x >>> 0) / 4294967296;
}

// ---------------------------------------------------------------------------
// 油滴群（固定种群：半径与电荷数由种子确定，保证测量可重复）
// ---------------------------------------------------------------------------
function prng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 生成油滴群：半径 1.0–1.5 μm；电荷数取"悬浮所需电荷数"的 1.6–2.2 倍，
 * 使油滴在设计电压下以 0.6–1.2 倍下落终速上升（可测量）。
 * 油滴带负电（摩擦起电），电荷数 n 为整数 → q = −n·e
 */
export function makePopulation(n = N_DROP, seed = 1909) {
  const r = new Float64Array(n);
  const qn = new Float64Array(n);
  const rnd = prng(seed);
  const rhoOil = OILS[0].rho;
  const rhoAir = airDensity(T_DESIGN);
  const E0 = U_DESIGN / D_DESIGN;
  for (let i = 0; i < n; i++) {
    const rad = R_MIN + (R_MAX - R_MIN) * ((i * 0.6180339887 + 0.13) % 1);
    r[i] = rad;
    const nb = (effectiveMass(rad, rhoOil, rhoAir) * G) / (QE * E0);
    qn[i] = Math.max(2, Math.round(nb * (1.6 + 0.6 * rnd())));
  }
  // 至少要有一个奇数电荷数，否则最大公约数会是 2e
  let odd = 0;
  for (let i = 0; i < n; i++) if (Math.round(qn[i]) % 2 !== 0) odd++;
  if (!odd) qn[0] += 1;
  return { r, qn };
}

// ---------------------------------------------------------------------------
// 油滴状态推进
//   每个油滴占 STRIDE 个状态量：
//     0 y      距下极板的高度 (m)，向上为正
//     1 vy     竖直速度 (m/s)，向上为正
//     2 x      横向位置 (m)
//     3 z      横向位置 (m)
//     4 stuck  0 自由 / 1 粘在下极板 / 2 粘在上极板
//     5 xj     显示用横向抖动（米，仅用于画面）
//     6 zj     显示用横向抖动（米，仅用于画面）
//     7 保留
// ---------------------------------------------------------------------------
export const STRIDE = 8;

/** 构造环境参数对象（供 stepDrop 使用） */
export function makeEnv({ U = U_DESIGN, d = D_DESIGN, T = T_DESIGN, oil = 0, pol = 0, field = false, brown = 1, p = P_ATM } = {}) {
  const o = oilAt(oil);
  return {
    U,
    d,
    T,
    p,
    g: G,
    eta: airViscosity(T),
    rhoOil: o.rho,
    rhoAir: airDensity(T, p),
    brown,
    R: R_CHAMBER,
    Ey: field ? fieldY(U, d, pol) : 0,
  };
}

/** 初始化一个油滴的状态（喷雾） */
export function initDrop(s, o, y, x, z) {
  s[o] = y;
  s[o + 1] = 0;
  s[o + 2] = x;
  s[o + 3] = z;
  s[o + 4] = 0;
  s[o + 5] = 0;
  s[o + 6] = 0;
  s[o + 7] = 0;
}

/**
 * 推进一个油滴一个物理步长 h（秒）
 *   线性阻力下 v(t) = v_∞ + (v₀ − v_∞)·e^(−h/τ) 为精确解；
 *   布朗位移按过阻尼朗之万给出：Δ = √(2·D·h)·N(0,1)，D = k_B·T/k
 *   返回 0 = 仍在运动；1 = 粘到下极板；2 = 粘到上极板
 */
export function stepDrop(s, o, h, env, r, q, iRng) {
  if (s[o + 4] > 0.5) {
    s[o + 1] = 0;
    return s[o + 4];
  }
  const k = dragCoefficient(r, env.eta, env.p);
  const mp = effectiveMass(r, env.rhoOil, env.rhoAir);
  const vinf = (q * env.Ey - mp * env.g) / k; // 终速（向上为正）
  const tau = mp / k;
  const e = Math.exp(-h / tau);
  const v0 = s[o + 1];
  let y = s[o] + vinf * h + (v0 - vinf) * tau * (1 - e);
  let v = vinf + (v0 - vinf) * e;
  let x = s[o + 2];
  let z = s[o + 3];
  if (env.brown > 0) {
    const sig = Math.sqrt(2 * env.brown * ((K_BOLTZMANN * env.T) / k) * h);
    let u1 = rand(s, iRng);
    if (u1 < 1e-12) u1 = 1e-12;
    const a1 = rand(s, iRng) * 2 * Math.PI;
    const m1 = sig * Math.sqrt(-2 * Math.log(u1));
    y += m1 * Math.cos(a1);
    x += m1 * Math.sin(a1);
    let u2 = rand(s, iRng);
    if (u2 < 1e-12) u2 = 1e-12;
    const a2 = rand(s, iRng) * 2 * Math.PI;
    z += sig * Math.sqrt(-2 * Math.log(u2)) * Math.cos(a2);
    // 显示用抖动（不参与测量）：让布朗运动在画面上可见
    const sj = Math.sqrt(2 * env.brown * D_VIS_JITTER * h);
    let xj = s[o + 5] + sj * (rand(s, iRng) + rand(s, iRng) + rand(s, iRng) - 1.5) * 1.1547;
    let zj = s[o + 6] + sj * (rand(s, iRng) + rand(s, iRng) + rand(s, iRng) - 1.5) * 1.1547;
    if (xj > 0.02) xj = 0.02;
    else if (xj < -0.02) xj = -0.02;
    if (zj > 0.02) zj = 0.02;
    else if (zj < -0.02) zj = -0.02;
    s[o + 5] = xj;
    s[o + 6] = zj;
  } else {
    s[o + 5] = 0;
    s[o + 6] = 0;
  }
  // 器壁反射
  const rr = Math.hypot(x, z);
  if (rr > env.R) {
    const kk = (2 * env.R - rr) / rr;
    x *= kk;
    z *= kk;
  }
  let st = 0;
  if (y <= 0) {
    y = 0;
    v = 0;
    st = 1;
  } else if (y >= env.d) {
    y = env.d;
    v = 0;
    st = 2;
  }
  s[o] = y;
  s[o + 1] = v;
  s[o + 2] = x;
  s[o + 3] = z;
  s[o + 4] = st;
  return st;
}

// ---------------------------------------------------------------------------
// 匀速段测量：位置–时间最小二乘拟合（累加量存放在状态数组中，快照可复现）
// ---------------------------------------------------------------------------
export const SEG_STRIDE = 12;
export const S_KEY = 0; // 段标记：0 无电场（下落）/ 1 加电场
export const S_T0 = 1; // 段起点时间（物理秒）
export const S_SETTLE = 2; // 剩余稳定时间
export const S_N = 3; // 采样点数
export const S_ST = 4; // Σt
export const S_SY = 5; // Σy
export const S_STT = 6; // Σt²
export const S_STY = 7; // Σt·y
export const S_V = 8; // 拟合速度（带符号，m/s）
export const S_HAVE = 9; // 是否已有有效拟合
export const S_DUR = 10; // 当前窗口时长 (s)
export const S_Y0 = 11; // 拟合直线在段起点处的截距 (m)

/** 开始新的一段测量 */
export function segReset(s, o, key, t, settle = SETTLE_T) {
  s[o + S_KEY] = key;
  s[o + S_T0] = t;
  s[o + S_SETTLE] = settle;
  s[o + S_N] = 0;
  s[o + S_ST] = 0;
  s[o + S_SY] = 0;
  s[o + S_STT] = 0;
  s[o + S_STY] = 0;
  s[o + S_V] = 0;
  s[o + S_HAVE] = 0;
  s[o + S_DUR] = 0;
  s[o + S_Y0] = 0;
}

/** 推进稳定计时并累加一个采样点 (t, y)；返回 true 表示该点已计入拟合 */
export function segPush(s, o, t, y, h) {
  if (s[o + S_SETTLE] > 0) {
    s[o + S_SETTLE] = Math.max(0, s[o + S_SETTLE] - h);
    return false;
  }
  const dt = t - s[o + S_T0];
  s[o + S_N] += 1;
  s[o + S_ST] += dt;
  s[o + S_SY] += y;
  s[o + S_STT] += dt * dt;
  s[o + S_STY] += dt * y;
  s[o + S_DUR] = dt;
  return true;
}

/** 由累加量求拟合斜率（速度，m/s）；数据不足时返回 NaN */
export function segSlope(s, o) {
  const n = s[o + S_N];
  if (!(n >= 2)) return NaN;
  const den = n * s[o + S_STT] - s[o + S_ST] * s[o + S_ST];
  if (!(Math.abs(den) > 1e-30)) return NaN;
  return (n * s[o + S_STY] - s[o + S_ST] * s[o + S_SY]) / den;
}

/** 结算当前段：窗口足够长时把拟合速度写入状态 */
export function segFinalize(s, o, minT = MIN_T) {
  const n = s[o + S_N];
  const v = segSlope(s, o);
  const ok = Number.isFinite(v) && s[o + S_DUR] >= minT && n >= 8;
  if (ok) {
    s[o + S_V] = v;
    s[o + S_Y0] = (s[o + S_SY] - v * s[o + S_ST]) / n;
    s[o + S_HAVE] = 1;
  }
  return ok;
}

// ---------------------------------------------------------------------------
// 参考测量流程（与实验中的"自动测量"使用完全相同的数学，供测试校验）
//   撤电场 → 测下落终速 v_f → 加电场 → 测加场终速 → 反推 r、q
// ---------------------------------------------------------------------------
export function simulateMeasurement(o = {}) {
  const r = o.r ?? 1.2e-6;
  const nq = o.n ?? 8;
  const U = o.U ?? U_DESIGN;
  const d = o.d ?? D_DESIGN;
  const T = o.T ?? T_DESIGN;
  const oil = o.oil ?? 0;
  const pol = o.pol ?? 0;
  const brown = o.brown ?? 1;
  const rate = o.rate ?? 20;
  const h = o.h ?? 1 / 240;
  const tMeas = o.tMeas ?? MEAS_T;
  const s = new Float64Array(STRIDE + SEG_STRIDE + 1);
  const iRng = STRIDE + SEG_STRIDE;
  s[iRng] = (o.seed ?? 12345) | 0;
  const env = makeEnv({ U, d, T, oil, pol, field: false, brown });
  const q = -nq * QE;
  initDrop(s, 0, o.y0 ?? 0.82 * d, 0, 0);
  const hp = h * rate;
  let t = 0;
  const seg = (fieldOn) => {
    env.Ey = fieldOn ? fieldY(U, d, pol) : 0;
    segReset(s, STRIDE, fieldOn ? 1 : 0, t);
    const tStop = t + SETTLE_T + tMeas;
    while (t < tStop - 1e-9) {
      const st = stepDrop(s, 0, hp, env, r, q, iRng);
      t += hp;
      if (st > 0) break; // 油滴粘到极板：结算已有数据（与实验中的处理一致）
      segPush(s, STRIDE, t, s[0], hp);
    }
    return segFinalize(s, STRIDE) ? s[STRIDE + S_V] : NaN;
  };
  const v0 = seg(false);
  const v1 = seg(true);
  const res = analyse(v0, v1, U, d, env.rhoOil, env.rhoAir, env.eta);
  return { ...res, v0, v1, t };
}
