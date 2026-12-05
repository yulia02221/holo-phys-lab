// ============================================================================
// 迈克尔逊干涉仪物理内核（纯 JS，SI 单位，不依赖 three / DOM）
//   · 光程差：Δ = 2(d₂ − d₁) + 2(n − 1)·L_cell + 2α·x
//   · 屏上强度：I = I₀·[1 + V·cos(2π·Δ_eff/λ)]/2；等振幅（V = 1）时即 I₀·cos²(π·Δ_eff/λ)
//   · 等倾干涉（Haidinger 环）：Δ_eff = Δ·cosθ，第 m 级亮环 2d·cosθ = mλ，r_m = f·tanθ_m
//   · 等厚干涉（直条纹）：Δ(x) = 2d + 2α·x，条纹间距 λ/(2α)
//   · 测量：动镜移动 d → N = 2d/λ；气体室 → N = 2(n − 1)·L/λ
// ============================================================================

export const LAMBDA_HENE = 632.8e-9; // He-Ne 激光波长 (m)
export const LAMBDA_MIN = 400e-9; // 可见光下限（紫）
export const LAMBDA_MAX = 700e-9; // 可见光上限（红）
export const TWO_PI = Math.PI * 2;
export const FINESSE_TWO_BEAM = 2; // 两束光干涉（cos² 型条纹）的精细度：条纹间距 / 半高宽

// ---------------------------------------------------------------------------
// 光程差与条纹级次
// ---------------------------------------------------------------------------

/**
 * 光程差 Δ = 2(d₂ − d₁) + 2(n − 1)·L + 2α·x
 *   d：动镜与固定镜的镜面距离之差（米，带符号）
 *   n：气体室折射率；L：气体室长度（米）；α：等效楔角（弧度）；x：屏上沿楔方向的坐标（米）
 */
export function pathDifference(d, n = 1, L = 0, alpha = 0, x = 0) {
  return 2 * d + 2 * (n - 1) * L + 2 * alpha * x;
}

/** 条纹级次 m = Δ/λ：整数处为亮纹，半整数处为暗纹 */
export function fringeOrder(delta, lambda) {
  return delta / lambda;
}

/**
 * 两束光叠加后的强度 I = I₀·[1 + V·cos(2πΔ/λ)]/2
 *   等振幅（V = 1）时退化为 I₀·cos²(πΔ/λ)；V = 0 时为均匀背景 I₀/2
 */
export function intensity(delta, lambda, V = 1, I0 = 1) {
  return 0.5 * I0 * (1 + V * Math.cos((TWO_PI * delta) / lambda));
}

// ---------------------------------------------------------------------------
// 可见度与分束板
// ---------------------------------------------------------------------------

/** 条纹可见度 V = 2√(I₁·I₂)/(I₁ + I₂)，范围 [0, 1] */
export function visibility(I1, I2) {
  const a = Math.max(0, I1);
  const b = Math.max(0, I2);
  const s = a + b;
  return s > 0 ? (2 * Math.sqrt(a * b)) / s : 0;
}

/** 两束光同相叠加时的峰值强度 I₀ = (√I₁ + √I₂)² */
export function peakIntensity(I1, I2) {
  const a = Math.sqrt(Math.max(0, I1));
  const b = Math.sqrt(Math.max(0, I2));
  return (a + b) * (a + b);
}

/**
 * 两束返回光的强度（以入射光强为 1）
 *   R：分束板反射率；T = 1 − R 为透射率
 *   A：分束板玻璃的单次吸收（强度），k₁/k₂：两束光穿过玻璃板的次数
 *       未装补偿板时一束 3 次、一束 1 次；装上补偿板后同为 3 次
 *   rho1 / rho2：两臂反射镜的反射率（往返两次 → 强度乘 ρ²）
 * 两束光各经历一次反射与一次透射，因此 R 只影响屏上总亮度；
 * 可见度下降来自两束光穿过玻璃板的次数不同（吸收不同）与两臂反射率不同。
 */
export function beamIntensities({ R = 0.5, A = 0, k1 = 3, k2 = 3, rho1 = 1, rho2 = 1 } = {}) {
  const T = Math.max(0, 1 - R);
  const t = Math.max(0, 1 - A);
  return [R * T * t ** k1 * rho1 * rho1, R * T * t ** k2 * rho2 * rho2];
}

/** 由分束比、吸收与反射率给出的条纹可见度 */
export function splitterVisibility(opts) {
  const [a, b] = beamIntensities(opts);
  return visibility(a, b);
}

/**
 * 精细度 F = π√R/(1 − R)（多光束干涉，如法布里–珀罗干涉仪）
 * 两束光干涉的条纹是 cos² 型，半高宽为条纹间距的一半，故精细度恒为 2（FINESSE_TWO_BEAM）
 */
export function finesse(R = 0.5) {
  const Rr = Math.max(0, Math.min(1, R));
  return Rr > 0 && Rr < 1 ? (Math.PI * Math.sqrt(Rr)) / (1 - Rr) : Infinity;
}

// ---------------------------------------------------------------------------
// 屏上的强度分布
// ---------------------------------------------------------------------------

/**
 * 屏上某点的有效光程差 Δ_eff = Δ·cosθ + 2α·x
 *   θ 为出射角：tanθ = r/f，r = √(x² + y²) 为屏上到中心的距离，f 为观察透镜焦距
 *   （气体室项与倾角无关，采用近轴近似）
 */
export function screenDelta(x, y, p) {
  const cosT = 1 / Math.sqrt(1 + (x * x + y * y) / (p.f * p.f));
  return (2 * p.d + 2 * (p.n - 1) * p.L) * cosT + 2 * p.alpha * x;
}

/** 屏上 (x, y) 处的强度；p = { d, n, L, alpha, lambda, f, V, I0 }（SI 单位） */
export function screenIntensity(x, y, p) {
  return intensity(screenDelta(x, y, p), p.lambda, p.V ?? 1, p.I0 ?? 1);
}

/** 沿 +x 方向（楔角方向）的径向强度分布 I(r)，写入 out */
export function radialProfile(radii, p, out = new Float64Array(radii.length)) {
  for (let i = 0; i < radii.length; i++) out[i] = screenIntensity(radii[i], 0, p);
  return out;
}

/** 屏上任意一组坐标 (xs[i], ys[i]) 的强度，写入 out */
export function sampleScreen(xs, ys, p, out = new Float64Array(xs.length)) {
  for (let i = 0; i < xs.length; i++) out[i] = screenIntensity(xs[i], ys[i], p);
  return out;
}

/** 统计一维剖面内部的极大值（亮纹）个数；端点不计（边界处无法判断单调性） */
export function countMaxima(profile) {
  let n = 0;
  for (let i = 1; i < profile.length - 1; i++) {
    if (profile[i] > profile[i - 1] && profile[i] >= profile[i + 1]) n++;
  }
  return n;
}

/**
 * 直条纹度：沿垂直于楔的方向（y）强度偏离 I(x, 0) 的最大值（以调制幅度 I₀·V/2 归一化）
 *   纯等厚直条纹为 0；等倾环纹可接近 2
 */
export function straightness(p, half, n = 20) {
  const amp = Math.max(1e-12, 0.5 * (p.I0 ?? 1) * (p.V ?? 1));
  let worst = 0;
  for (let i = 0; i <= n; i++) {
    const x = -half + (2 * half * i) / n;
    const i0 = screenIntensity(x, 0, p);
    for (let j = 1; j <= n; j++) {
      const y = -half + (2 * half * j) / n;
      worst = Math.max(worst, Math.abs(screenIntensity(x, y, p) - i0) / amp);
    }
  }
  return worst;
}

// ---------------------------------------------------------------------------
// 等倾干涉（Haidinger 环）
// ---------------------------------------------------------------------------

/** 第 m 级亮环的出射角余弦：cosθ = mλ/(2|d|) */
export function ringCos(m, d, lambda) {
  const ad = Math.abs(2 * d);
  return ad > 0 ? (m * lambda) / ad : NaN;
}

/** 第 m 级亮环在屏上的半径 r = f·tanθ；该级不可见（mλ > 2|d|）时返回 NaN */
export function ringRadius(m, d, lambda, f) {
  const c = ringCos(m, d, lambda);
  if (!(c > 0) || c > 1) return NaN;
  return (f * Math.sqrt(1 - c * c)) / c;
}

/** 最靠近中心的那一级亮环（m = ⌊2|d|/λ⌋，中心恰为亮纹时取其外侧一级）的半径 */
export function firstRingRadius(d, lambda, f) {
  const ad = Math.abs(2 * d);
  if (!(ad > 0)) return NaN;
  const q = ad / lambda;
  let m = Math.floor(q);
  if (Math.abs(q - m) < 1e-9) m -= 1; // 中心恰为亮纹：取外侧第一环
  if (m < 1) return NaN;
  return ringRadius(m, d, lambda, f);
}

/**
 * 屏半径 R 内的亮环数（Haidinger 环）
 *   亮环级次满足 2|d|·cosθ_max ≤ mλ ≤ 2|d|，即 m ∈ [⌈2|d|cosθ_max/λ⌉, ⌊2|d|/λ⌋]
 */
export function ringCount(d, lambda, f, R) {
  const ad = Math.abs(2 * d);
  if (!(ad > 0)) return 0;
  const cosMax = 1 / Math.sqrt(1 + (R * R) / (f * f));
  const mHi = Math.floor(ad / lambda + 1e-9);
  const mLo = Math.ceil((ad * cosMax) / lambda - 1e-9);
  return Math.max(0, mHi - mLo + 1);
}

// ---------------------------------------------------------------------------
// 等厚干涉（直条纹）与测量反演
// ---------------------------------------------------------------------------

/** 等厚条纹间距 Δx = λ/(2|α|)；α = 0 时为无穷大 */
export function wedgeFringeSpacing(alpha, lambda) {
  const a = Math.abs(alpha);
  return a > 0 ? lambda / (2 * a) : Infinity;
}

/** 动镜移动 d 时中心条纹的移动数 N = 2d/λ（带符号） */
export function fringeCount(d, lambda) {
  return (2 * d) / lambda;
}

/** 由条纹移动数 N 与动镜位移 d 反推波长：λ = 2d/N */
export function wavelengthFromCount(N, d) {
  return N !== 0 ? (2 * d) / N : NaN;
}

/** 由条纹移动数 N、波长 λ 与气体室长度 L 反推折射率：n = 1 + Nλ/(2L) */
export function refractiveIndexFromCount(N, lambda, L) {
  return L > 0 ? 1 + (N * lambda) / (2 * L) : NaN;
}

// ---------------------------------------------------------------------------
// 画面与数据处理辅助
// ---------------------------------------------------------------------------

/**
 * 观察屏着色器参数（相位已在双精度下对 2π 取模，避免单精度丢失）
 *   屏上某点相位 φ = phase0 + K·(cosθ − 1) + wedge·x
 *   phase0 = 2π·frac(Δ/λ)，K = 2π·Δ/λ，wedge = 2π·2α/λ
 */
export function shaderParams(p, out = {}) {
  const delta = 2 * p.d + 2 * (p.n - 1) * p.L;
  const cyc = delta / p.lambda;
  out.phase0 = TWO_PI * (cyc - Math.floor(cyc));
  out.K = TWO_PI * cyc;
  out.wedge = (TWO_PI * 2 * p.alpha) / p.lambda;
  out.V = p.V ?? 1;
  out.I0 = p.I0 ?? 1;
  return out;
}

/** 波长 → 近似 RGB（0–1），用于激光束与条纹着色 */
export function wavelengthToRGB(lambda, out = [0, 0, 0]) {
  const w = lambda * 1e9;
  let r = 0;
  let g = 0;
  let b = 0;
  if (w >= 380 && w < 440) {
    r = -(w - 440) / 60;
    b = 1;
  } else if (w >= 440 && w < 490) {
    g = (w - 440) / 50;
    b = 1;
  } else if (w >= 490 && w < 510) {
    g = 1;
    b = -(w - 510) / 20;
  } else if (w >= 510 && w < 580) {
    r = (w - 510) / 70;
    g = 1;
  } else if (w >= 580 && w < 645) {
    r = 1;
    g = -(w - 645) / 65;
  } else if (w >= 645 && w <= 780) r = 1;
  let k = 1; // 靠近紫端 / 红端时视觉亮度下降
  if (w >= 380 && w < 420) k = 0.3 + (0.7 * (w - 380)) / 40;
  else if (w > 700 && w <= 780) k = 0.3 + (0.7 * (780 - w)) / 80;
  out[0] = Math.min(1, Math.max(0, r * k));
  out[1] = Math.min(1, Math.max(0, g * k));
  out[2] = Math.min(1, Math.max(0, b * k));
  return out;
}

/** 一阶弛豫：v ← target + (v − target)·e^(−h/τ)，即 dv/dt = (target − v)/τ 的解析解 */
export function relax(v, target, tau, h) {
  return target + (v - target) * Math.exp(-h / tau);
}

/**
 * 最小二乘直线拟合 y = k·x + b
 *   第 k 个数据点为 (arr[ix + k·stride], arr[iy + k·stride])，返回 { slope, intercept, r2 }
 */
export function linearFit(arr, n, ix, iy, stride = 1) {
  if (!(n >= 2)) return null;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (let k = 0; k < n; k++) {
    const x = arr[ix + k * stride];
    const y = arr[iy + k * stride];
    sx += x;
    sy += y;
    sxx += x * x;
    sxy += x * y;
    syy += y * y;
  }
  const d = n * sxx - sx * sx;
  if (!(Math.abs(d) > 1e-30)) return null;
  const slope = (n * sxy - sx * sy) / d;
  const intercept = (sy - slope * sx) / n;
  const dy = n * syy - sy * sy;
  const r2 = dy > 1e-30 ? (n * sxy - sx * sy) ** 2 / (d * dy) : 1;
  return { slope, intercept, r2 };
}
