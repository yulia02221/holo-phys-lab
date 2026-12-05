// ============================================================================
// 光电效应物理内核（纯 JS，SI 单位，不依赖 three / DOM）
//   · 光子能量、逸出功、阈值波长、遏止电压
//   · Fowler 光电发射定律：光电子能量分布 N(E) ∝ ln(1 + e^{(E_max − E)/kT})，
//     量子效率 ∝ T²·F(μ)，μ = (hν − W)/kT，F 为 Fowler 函数
//   · Richardson 热电子发射（暗电流）
//   · 平行板间匀强电场中光电子的运动（解析积分）
// ============================================================================
import { QE, C_LIGHT, ME, K_BOLTZMANN, H_PLANCK } from '../../physics/em.js';

export { QE, C_LIGHT, ME, K_BOLTZMANN, H_PLANCK };

export const EV = QE; // 1 eV 对应的焦耳
export const RICHARDSON = 1.2e6; // Richardson 常量 A (A·m⁻²·K⁻²)
export const ETA0 = 0.002; // 量子效率基准（E_max = 1 eV、T = 300 K 时每入射光子打出 0.2%）
export const AREA = 1e-4; // 阴极受光面积 1 cm² (m²)
export const T_REF = 300; // 量子效率基准温度 (K)
export const E_REF = EV; // 量子效率基准最大初动能 1 eV

export const MATERIALS = [
  { id: 'cs', label: '铯 Cs（1.95 eV）', W: 1.95 * EV },
  { id: 'na', label: '钠 Na（2.28 eV）', W: 2.28 * EV },
  { id: 'zn', label: '锌 Zn（4.31 eV）', W: 4.31 * EV },
  { id: 'cu', label: '铜 Cu（4.65 eV）', W: 4.65 * EV },
  { id: 'ag', label: '银 Ag（4.73 eV）', W: 4.73 * EV },
];

export function materialById(id) {
  return MATERIALS.find((m) => m.id === id) || MATERIALS[1];
}

// ---------------------------------------------------------------------------
// 基本关系
// ---------------------------------------------------------------------------
/** 光子能量 E = hν = hc/λ (J) */
export function photonEnergy(lambda) {
  return (H_PLANCK * C_LIGHT) / lambda;
}

/** 光子能量 (eV) */
export function photonEnergyEv(lambda) {
  return photonEnergy(lambda) / EV;
}

/** 阈值（截止）波长 λ₀ = hc/W (m) */
export function thresholdWavelength(W) {
  return (H_PLANCK * C_LIGHT) / W;
}

/** 阈值频率 ν₀ = W/h (Hz) */
export function thresholdFrequency(W) {
  return W / H_PLANCK;
}

/** 最大初动能 E_k,max = hν − W (J)，可为负（低于阈值） */
export function maxKineticEnergy(lambda, W) {
  return photonEnergy(lambda) - W;
}

/** 遏止电压 U₀ = (hν − W)/e (V) */
export function stoppingPotential(lambda, W) {
  return maxKineticEnergy(lambda, W) / QE;
}

/** 入射光子通量 Φ = P/(hν) (1/s) */
export function photonFlux(power, lambda) {
  return power / photonEnergy(lambda);
}

// ---------------------------------------------------------------------------
// Fowler 函数与光电子能量分布
// ---------------------------------------------------------------------------
const PI2_12 = (Math.PI * Math.PI) / 12;

/** A(a) = ∫₀^a ln(1 + e^{−t}) dt（a > 40 时已收敛到 π²/12） */
function fowlerA(a) {
  if (a <= 0) return 0;
  if (a > 40) return PI2_12;
  const n = 200;
  const h = a / n;
  let s = 0;
  for (let i = 0; i <= n; i++) {
    const f = Math.log1p(Math.exp(-i * h));
    s += f * (i === 0 || i === n ? 1 : i % 2 ? 4 : 2);
  }
  return (s * h) / 3;
}

/**
 * Fowler 函数 F(μ) = ∫₀^∞ ln(1 + e^{μ−x}) dx
 *   μ ≫ 1：F ≈ μ²/2 + π²/6；μ ≪ −1：F ≈ e^μ；F(0) = π²/12
 * 写法上把被积函数拆成 (μ−x)₊ + ln(1 + e^{−|μ−x|})，避免在 x = μ 处的折点影响积分精度
 */
export function fowlerFunction(mu) {
  if (mu < -40) return Math.exp(mu);
  if (mu >= 0) return 0.5 * mu * mu + fowlerA(mu) + PI2_12;
  return PI2_12 - fowlerA(-mu);
}

const FOWLER_REF = fowlerFunction(E_REF / (K_BOLTZMANN * T_REF));

/** 光电子能量分布（未归一化）N(E) = ln(1 + e^{(E_max − E)/kT}) */
export function fowlerDensity(E, Emax, T) {
  const x = (Emax - E) / (K_BOLTZMANN * T);
  return x > 30 ? x : Math.log1p(Math.exp(x));
}

/**
 * 量子效率 η（每入射光子打出的电子数）
 *   η = η₀ · T²·F(μ) / (T_ref²·F(μ_ref))，μ = (hν − W)/kT
 *   E_max ≫ kT 时 F ≈ μ²/2，T² 与 μ² 中的 T 抵消，η ≈ η₀·(E_max/1 eV)²（与温度无关）
 */
export function quantumEfficiency(lambda, W, T) {
  const mu = maxKineticEnergy(lambda, W) / (K_BOLTZMANN * T);
  return (ETA0 * T * T * fowlerFunction(mu)) / (T_REF * T_REF * FOWLER_REF);
}

/** 饱和光电流 I_sat = e·η·Φ (A) */
export function saturationCurrent(power, lambda, W, T) {
  return QE * quantumEfficiency(lambda, W, T) * photonFlux(power, lambda);
}

/** 暗电流（Richardson 热电子发射）I = A·S·T²·exp(−W/kT) (A) */
export function darkCurrent(W, T) {
  return RICHARDSON * AREA * T * T * Math.exp(-W / (K_BOLTZMANN * T));
}

/** 遏止电压 U 下的光电流收集率 F(μ − eU/kT)/F(μ)；U ≤ 0（加速）时全部收集 */
export function photoFraction(U, lambda, W, T) {
  if (U <= 0) return 1;
  const kT = K_BOLTZMANN * T;
  const mu = maxKineticEnergy(lambda, W) / kT;
  return fowlerFunction(mu - (QE * U) / kT) / fowlerFunction(mu);
}

/** 遏止电压 U 下热电子的收集率 exp(−eU/kT)（一维麦克斯韦分布） */
export function darkFraction(U, T) {
  return U <= 0 ? 1 : Math.exp(-(QE * U) / (K_BOLTZMANN * T));
}

/** 总电流（光电流 + 暗电流）(A) */
export function totalCurrent(U, power, lambda, W, T) {
  return saturationCurrent(power, lambda, W, T) * photoFraction(U, lambda, W, T) + darkCurrent(W, T) * darkFraction(U, T);
}

// ---------------------------------------------------------------------------
// 抽样
// ---------------------------------------------------------------------------
/** 预计算光电子能量分布的累积分布表（用于按分布抽样） */
export function buildEnergyCdf(Emax, T, n = 512) {
  const kT = K_BOLTZMANN * T;
  const top = Math.max(0, Emax) + 14 * kT;
  const E = new Float64Array(n + 1);
  const cdf = new Float64Array(n + 1);
  const dx = top / n;
  let acc = 0;
  let prev = fowlerDensity(0, Emax, T);
  for (let i = 0; i <= n; i++) {
    const e = i * dx;
    const f = fowlerDensity(e, Emax, T);
    E[i] = e;
    if (i > 0) acc += 0.5 * (f + prev) * dx;
    cdf[i] = acc;
    prev = f;
  }
  const total = acc > 0 ? acc : 1;
  for (let i = 0; i <= n; i++) cdf[i] /= total;
  return { E, cdf, n, top, total };
}

/** 由累积分布表按分位数 u ∈ [0,1) 抽样（二分查找 + 线性插值） */
export function sampleCdf(tab, u) {
  let lo = 0;
  let hi = tab.n;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (tab.cdf[mid] <= u) lo = mid;
    else hi = mid;
  }
  const c0 = tab.cdf[lo];
  const c1 = tab.cdf[hi];
  const t = c1 > c0 ? Math.min(1, Math.max(0, (u - c0) / (c1 - c0))) : 0;
  return tab.E[lo] + (tab.E[hi] - tab.E[lo]) * t;
}

/** 分布的累积分布函数值（解析积分，用于校验抽样） */
export function fowlerCdf(E, Emax, T) {
  const kT = K_BOLTZMANN * T;
  // ∫₀^E ln(1+e^{(Emax−x)/kT}) dx = kT·[F(Emax/kT) − F((Emax−E)/kT)]
  const total = fowlerFunction(Emax / kT);
  if (!(total > 0)) return 0;
  return Math.min(1, Math.max(0, 1 - fowlerFunction((Emax - E) / kT) / total));
}

/** xorshift32 伪随机数：状态存放在 state[idx]，保证快照/回溯可复现 */
export function rnd(state, idx) {
  let x = state[idx] | 0;
  if (x === 0) x = 0x1234567;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  state[idx] = x;
  return (x >>> 0) / 4294967296;
}

// ---------------------------------------------------------------------------
// 光电子在平行板间的运动
//   状态布局（每个粒子 8 个量）：s, y, z, vs, vy, vz, type, alive
//     s  距阴极的距离 (m)，朝阳极为正
//     vs 沿电场方向的速度 (m/s)
//   匀强电场中 a = −e·U/(m·d)：U > 0（阳极接负）时电子减速
// ---------------------------------------------------------------------------
export const STRIDE = 8;

/** 匀强场中由 (s0, v0) 出发到达 s = target 所需时间（最小正根）；无解返回 NaN */
export function timeToReach(s0, v0, a, target) {
  const c = s0 - target;
  if (Math.abs(a) < 1e-30) return -c / v0; // 匀速：t = (target − s0)/v0
  const disc = v0 * v0 - 2 * a * c;
  if (disc < 0) return NaN;
  // ½at² + v0·t + c = 0 的两个根中，取 (−v0 + √disc)/a：无论 a 的符号它都是"先到达"的那个根
  return (-v0 + Math.sqrt(disc)) / a;
}

/**
 * 推进一个电子一个时间步（匀强场，解析积分）
 * 到达阳极 / 返回阴极时按精确到达时刻给出速度（能量守恒到舍入误差）
 * 返回 1 = 到达阳极；2 = 被电场拉回阴极；0 = 仍在飞行
 */
export function stepElectron(state, off, dt, a, d) {
  const s0 = state[off];
  const v0 = state[off + 3];
  let s = s0 + v0 * dt + 0.5 * a * dt * dt;
  let vs = v0 + a * dt;
  if (s >= d) {
    const t = timeToReach(s0, v0, a, d);
    state[off] = d;
    state[off + 3] = Number.isFinite(t) ? v0 + a * t : vs;
    return 1;
  }
  if (s <= 0 && vs < 0) {
    const t = timeToReach(s0, v0, a, 0);
    state[off] = 0;
    state[off + 3] = Number.isFinite(t) ? v0 + a * t : vs;
    return 2;
  }
  state[off] = s;
  state[off + 3] = vs;
  state[off + 1] += state[off + 4] * dt;
  state[off + 2] += state[off + 5] * dt;
  return 0;
}

/** 电子速度 v = √(2E/m) (m/s) */
export function speedOf(E) {
  return Math.sqrt((2 * Math.max(0, E)) / ME);
}

// ---------------------------------------------------------------------------
// 测量：√I–U 直线外推求遏止电压；E_max–ν 直线拟合求普朗克常量
// ---------------------------------------------------------------------------
/**
 * 由若干 (U, I) 点拟合 √I = k·(U₀ − U)，外推到 I = 0 得到遏止电压
 * points: [{ U, I, Isat }]
 */
export function fitStoppingPotential(points) {
  // 只用 √I–U 图近似直线的中段（两端分别受热展宽与饱和区影响）
  const pts = points.filter((p) => p.U > 0 && p.I > 0.12 * p.Isat && p.I < 0.95 * p.Isat);
  if (pts.length < 3) return null;
  const n = pts.length;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  for (const p of pts) {
    const x = p.U;
    const y = Math.sqrt(p.I);
    sx += x;
    sy += y;
    sxx += x * x;
    sxy += x * y;
  }
  const den = n * sxx - sx * sx;
  if (!(Math.abs(den) > 0)) return null;
  const k = (n * sxy - sx * sy) / den;
  const b = (sy - k * sx) / n;
  if (!(k < 0)) return null;
  let ssr = 0;
  let sst = 0;
  const ym = sy / n;
  for (const p of pts) {
    const y = Math.sqrt(p.I);
    ssr += (y - (k * p.U + b)) ** 2;
    sst += (y - ym) ** 2;
  }
  return { U0: -b / k, k, b, r2: sst > 0 ? 1 - ssr / sst : 1, n };
}

/**
 * 用 Fowler 曲线拟合伏安特性，求遏止电压（考虑热展宽，比 √I–U 直线外推更准确）
 *   模型：I(U) = A·F(μ − eU/kT)/F(μ)，μ = e·U₀/kT；A（饱和电流）与 U₀ 为自由参数
 * points: [{ U, I, Isat }]
 */
export function fitFowlerCurrent(points, T) {
  const pts = points.filter((p) => p.U > 0 && p.I > 0.02 * p.Isat);
  if (pts.length < 4) return null;
  const kT = K_BOLTZMANN * T;
  let uMax = 0;
  for (const p of pts) if (p.I > 0.1 * p.Isat) uMax = Math.max(uMax, p.U);
  if (!(uMax > 0)) return null;
  const model = (mu, U) => fowlerFunction(mu - (QE * U) / kT) / fowlerFunction(mu);
  const cost = (U0) => {
    const mu = (QE * U0) / kT;
    if (!(mu > 0) || !isFinite(mu)) return Infinity;
    let sim = 0;
    let smm = 0;
    const ms = [];
    for (const p of pts) {
      const m = model(mu, p.U);
      ms.push(m);
      sim += p.I * m;
      smm += m * m;
    }
    if (!(smm > 0)) return Infinity;
    const A = sim / smm;
    let ssr = 0;
    for (let i = 0; i < pts.length; i++) ssr += (pts[i].I - A * ms[i]) ** 2;
    return ssr;
  };
  // 粗扫 + 黄金分割细化
  let best = uMax * 1.02;
  let bestC = Infinity;
  const hi = uMax * 3;
  const N = 160;
  for (let i = 0; i <= N; i++) {
    const u = uMax * 1.02 + ((hi - uMax * 1.02) * i) / N;
    const c = cost(u);
    if (c < bestC) {
      bestC = c;
      best = u;
    }
  }
  let lo = best - (hi - uMax) / N;
  let up = best + (hi - uMax) / N;
  const gr = (Math.sqrt(5) - 1) / 2;
  for (let k = 0; k < 40; k++) {
    const c1 = up - gr * (up - lo);
    const c2 = lo + gr * (up - lo);
    if (cost(c1) < cost(c2)) up = c2;
    else lo = c1;
  }
  const U0 = 0.5 * (lo + up);
  // 拟合优度与幅值
  const mu = (QE * U0) / kT;
  let sim = 0;
  let smm = 0;
  for (const p of pts) {
    const m = model(mu, p.U);
    sim += p.I * m;
    smm += m * m;
  }
  const A = smm > 0 ? sim / smm : 0;
  let ssr = 0;
  let sst = 0;
  let mean = 0;
  for (const p of pts) mean += p.I;
  mean /= pts.length;
  for (const p of pts) {
    ssr += (p.I - A * model(mu, p.U)) ** 2;
    sst += (p.I - mean) ** 2;
  }
  return { U0, A, mu, r2: sst > 0 ? 1 - ssr / sst : 1, n: pts.length, T };
}

/**
 * 由若干 (ν, E_max) 点拟合 E_max = h·ν − W，返回普朗克常量与逸出功
 * points: [{ nu, Emax }]
 */
export function fitPlanck(points) {
  if (points.length < 3) return null;
  const n = points.length;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  for (const p of points) {
    sx += p.nu;
    sy += p.Emax;
    sxx += p.nu * p.nu;
    sxy += p.nu * p.Emax;
  }
  const den = n * sxx - sx * sx;
  if (!(Math.abs(den) > 0)) return null;
  const h = (n * sxy - sx * sy) / den;
  const b = (sy - h * sx) / n;
  let ssr = 0;
  let sst = 0;
  const ym = sy / n;
  for (const p of points) {
    ssr += (p.Emax - (h * p.nu + b)) ** 2;
    sst += (p.Emax - ym) ** 2;
  }
  return { h, W: -b, r2: sst > 0 ? 1 - ssr / sst : 1, n };
}
