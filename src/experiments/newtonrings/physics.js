// ============================================================================
// 牛顿环物理内核（纯 JS，SI 单位，不依赖 three / DOM）
//   · 薄膜厚度：平凸透镜压在平板玻璃上 t(r) = t₀ + r²/(2R)；含劈尖项时
//     t(x, y) = t₀ + ½κ(x² + y²) + α·x（κ = 1/R，平板时 κ = 0）
//   · 反射光程差 Δ = 2nt + λ/2（下表面反射有半波损失）
//   · 强度：等振幅时 I_r = I₀·sin²(2πnt/λ)、I_t = I₀·cos²(2πnt/λ)；
//     一般情形 I = I₀·(1 ∓ V·cos(4πnt/λ))/(1 + V)，V = 2√(I₁I₂)/(I₁ + I₂)
//   · 暗环条件 2nt = mλ → r_m = √((mλ − 2nt₀)·R/n)；亮环 2nt = (m + ½)λ
//   · 劈尖（等厚直条纹）：t(x) = t₀ + αx，条纹间距 Δx = λ/(2nα)
//   · 可见度由薄膜上下两束反射光的强度比给出（菲涅耳反射率）
// ============================================================================

export const LAMBDA_NA = 589.3e-9; // 钠黄光波长 (m)
export const LAMBDA_MIN = 400e-9; // 可见光下限
export const LAMBDA_MAX = 700e-9; // 可见光上限
export const TWO_PI = Math.PI * 2;
export const N_GLASS = 1.5; // 透镜与平板玻璃的折射率

/** 可选薄膜介质（n 为折射率，select 的 value 直接取 n） */
export const MEDIA = [
  { n: 1, label: '空气（n = 1.000）' },
  { n: 1.33, label: '水（n = 1.330）' },
  { n: 1.47, label: '油（n = 1.470）' },
];

export function mediumOf(n) {
  const v = Number(n);
  for (const m of MEDIA) if (Math.abs(m.n - v) < 1e-6) return m;
  return MEDIA[0];
}

// ---------------------------------------------------------------------------
// 薄膜厚度
// ---------------------------------------------------------------------------

/** 牛顿环薄膜厚度 t(r) = t₀ + r²/(2R)（米） */
export function thickness(r, R, t0 = 0) {
  return t0 + (r * r) / (2 * R);
}

/** 劈尖薄膜厚度 t(x) = t₀ + α·x（米） */
export function wedgeThickness(x, t0, alpha) {
  return t0 + alpha * x;
}

/**
 * 统一的薄膜厚度 t(x, y) = t₀ + ½κ(x² + y²) + α·x
 *   p = { t0, kappa, alpha }：kappa = 1/R（平板时为 0），alpha 为劈尖角（弧度）
 */
export function filmThickness(x, y, p) {
  return p.t0 + 0.5 * p.kappa * (x * x + y * y) + p.alpha * x;
}

// ---------------------------------------------------------------------------
// 光程差与干涉强度
// ---------------------------------------------------------------------------

/** 光程差 Δ = 2·n·t；给出波长时计入下表面反射的半波损失 λ/2 */
export function pathDifference(t, n, lambda = 0) {
  return 2 * n * t + (lambda > 0 ? lambda / 2 : 0);
}

/**
 * 反射光强 I_r = I₀·(1 − V·cos(4πnt/λ))/(1 + V)
 *   V = 1（两束光等强）时即 I_r = I₀·sin²(2πnt/λ)：2nt = mλ 处为暗环
 */
export function reflectedIntensity(t, n, lambda, V = 1, I0 = 1) {
  const c = Math.cos((2 * TWO_PI * n * t) / lambda);
  return (I0 * (1 - V * c)) / (1 + V);
}

/** 透射光强 I_t = I₀·(1 + V·cos(4πnt/λ))/(1 + V)；V = 1 时即 I₀·cos²(2πnt/λ)，与反射互补 */
export function transmittedIntensity(t, n, lambda, V = 1, I0 = 1) {
  const c = Math.cos((2 * TWO_PI * n * t) / lambda);
  return (I0 * (1 + V * c)) / (1 + V);
}

/** 薄膜上 (x, y) 处的强度；p = { t0, kappa, alpha, n, lambda, V, I0 } */
export function fieldIntensity(x, y, p, transmitted = false) {
  const t = filmThickness(x, y, p);
  const V = p.V ?? 1;
  const I0 = p.I0 ?? 1;
  return transmitted ? transmittedIntensity(t, p.n, p.lambda, V, I0) : reflectedIntensity(t, p.n, p.lambda, V, I0);
}

/** 沿 +x 轴距中心 r 处的强度（含劈尖项） */
export function intensity(r, p, transmitted = false) {
  return fieldIntensity(r, 0, p, transmitted);
}

// ---------------------------------------------------------------------------
// 环半径、级次与条纹间距
// ---------------------------------------------------------------------------

/** 第 m 级暗环半径 r_m = √((mλ − 2nt₀)·R/n)；t₀ 过大使根号内为负时返回 NaN */
export function ringRadius(m, lambda, R, n = 1, t0 = 0) {
  const d = 2 * R * ((m * lambda) / (2 * n) - t0);
  return d >= 0 ? Math.sqrt(d) : NaN;
}

/** 第 m 级亮环半径 r = √(((m + ½)λ − 2nt₀)·R/n) */
export function brightRingRadius(m, lambda, R, n = 1, t0 = 0) {
  const d = 2 * R * (((m + 0.5) * lambda) / (2 * n) - t0);
  return d >= 0 ? Math.sqrt(d) : NaN;
}

/** 干涉级次 m = 2nt(r)/λ = 2n(t₀ + r²/2R)/λ：整数处为暗环，半整数处为亮环 */
export function ringOrder(r, lambda, R, n = 1, t0 = 0) {
  return (2 * n * thickness(r, R, t0)) / lambda;
}

/** 薄膜上 x 处的干涉级次（含劈尖项） */
export function ringOrderAt(x, p) {
  return (2 * p.n * filmThickness(x, 0, p)) / p.lambda;
}

/** 相邻暗环间距 Δr = r_{m+1} − r_m（随 m 增大而变小） */
export function ringSpacing(m, lambda, R, n = 1, t0 = 0) {
  const a = ringRadius(m, lambda, R, n, t0);
  const b = ringRadius(m + 1, lambda, R, n, t0);
  return Number.isFinite(a) && Number.isFinite(b) ? b - a : NaN;
}

/** 劈尖条纹间距 Δx = λ/(2nα)；α = 0 时为无穷大 */
export function fringeSpacing(alpha, lambda, n = 1) {
  const a = Math.abs(alpha);
  return a > 0 ? lambda / (2 * n * a) : Infinity;
}

/**
 * 第 m 级暗纹的位置（沿 x 轴）：解 2n(t₀ + ½κx² + αx) = mλ
 *   返回 [x₋, x₊]；该级不存在时返回 null
 *   κ = 0（平板）且 α ≠ 0 时退化为单个位置 x = (mλ/2n − t₀)/α
 */
export function darkPositions(m, p) {
  const target = (m * p.lambda) / (2 * p.n) - p.t0;
  const k = p.kappa;
  if (k > 0) {
    const disc = (p.alpha * p.alpha) / (k * k) + (2 * target) / k;
    if (!(disc >= 0)) return null;
    const sq = Math.sqrt(disc);
    const c = -p.alpha / k;
    return [c - sq, c + sq];
  }
  if (Math.abs(p.alpha) > 0) {
    const x = target / p.alpha;
    return [x, x];
  }
  return null;
}

/** 第 m 级暗纹中离 x 最近的位置 */
export function darkPositionNear(m, p, x) {
  const a = darkPositions(m, p);
  if (!a) return NaN;
  return Math.abs(a[0] - x) <= Math.abs(a[1] - x) ? a[0] : a[1];
}

/** 视野半径 rMax 内的暗环数（κ > 0 时按半径统计） */
export function ringCount(p, rMax) {
  if (!(p.kappa > 0)) return 0;
  const mHi = Math.floor(ringOrderAt(rMax, p) + 1e-9);
  const mLo = Math.ceil(ringOrderAt(0, p) - 1e-9);
  return Math.max(0, mHi - mLo + 1);
}

// ---------------------------------------------------------------------------
// 可见度：两束反射光的强度比
// ---------------------------------------------------------------------------

/** 垂直入射时两种介质界面的强度反射率 R = ((n₁ − n₂)/(n₁ + n₂))² */
export function fresnelR(n1, n2) {
  const r = (n1 - n2) / (n1 + n2);
  return r * r;
}

/**
 * 薄膜上下两束反射光的强度（以入射光强为 1）
 *   I₁：上表面（玻璃/薄膜）反射；I₂：透入薄膜后在下表面（薄膜/玻璃）反射再透出
 *   T = 1 − R 为界面透射率；absorb 为薄膜单程的强度吸收（0 = 无吸收）
 */
export function beamIntensities({ nFilm = 1, nGlass = N_GLASS, absorb = 0 } = {}) {
  const R = fresnelR(nFilm, nGlass);
  const T = 1 - R;
  const a = Math.max(0, 1 - absorb);
  return [R, T * T * R * a * a];
}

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

/** 由薄膜折射率给出的可见度（含可选的薄膜吸收） */
export function filmVisibility(nFilm, absorb = 0, nGlass = N_GLASS) {
  const [a, b] = beamIntensities({ nFilm, nGlass, absorb });
  return visibility(a, b);
}

// ---------------------------------------------------------------------------
// 采样
// ---------------------------------------------------------------------------

/** 沿 +x 轴的径向强度分布 I(r)，写入 out */
export function radialProfile(radii, p, out = new Float64Array(radii.length), transmitted = false) {
  for (let i = 0; i < radii.length; i++) out[i] = intensity(radii[i], p, transmitted);
  return out;
}

/** 任意一组坐标 (xs[i], ys[i]) 的强度，写入 out */
export function sampleField(xs, ys, p, out = new Float64Array(xs.length), transmitted = false) {
  for (let i = 0; i < xs.length; i++) out[i] = fieldIntensity(xs[i], ys[i], p, transmitted);
  return out;
}

/** 统计一维剖面内部的极小值（暗纹）个数；端点不计 */
export function countMinima(profile) {
  let n = 0;
  for (let i = 1; i < profile.length - 1; i++) {
    if (profile[i] < profile[i - 1] && profile[i] <= profile[i + 1]) n++;
  }
  return n;
}

/** 统计一维剖面内部的极大值（亮纹）个数；端点不计 */
export function countMaxima(profile) {
  let n = 0;
  for (let i = 1; i < profile.length - 1; i++) {
    if (profile[i] > profile[i - 1] && profile[i] >= profile[i + 1]) n++;
  }
  return n;
}

// ---------------------------------------------------------------------------
// 测量反演
// ---------------------------------------------------------------------------

/** 由两个暗环半径求曲率半径：R = n(r₂² − r₁²)/((m₂ − m₁)λ) */
export function curvatureFromRings(r1, m1, r2, m2, lambda, n = 1) {
  const dm = m2 - m1;
  return dm !== 0 ? (n * (r2 * r2 - r1 * r1)) / (dm * lambda) : NaN;
}

/** 由两个暗环半径求波长：λ = n(r₂² − r₁²)/((m₂ − m₁)R) */
export function wavelengthFromRings(r1, m1, r2, m2, R, n = 1) {
  const dm = m2 - m1;
  return dm !== 0 && R > 0 ? (n * (r2 * r2 - r1 * r1)) / (dm * R) : NaN;
}

// ---------------------------------------------------------------------------
// 画面与数据处理辅助
// ---------------------------------------------------------------------------

/**
 * 观察屏着色器参数（相位在双精度下对 2π 取模，避免单精度丢失）
 *   屏上某点相位 φ = phase0 + K·r² + wedge·x，φ = 4πnt/λ
 *   phase0 = 2π·frac(2nt₀/λ)，K = 2πnκ/λ，wedge = 4πnα/λ
 */
export function shaderParams(p, out = {}) {
  const u = (2 * p.n * p.t0) / p.lambda;
  out.phase0 = TWO_PI * (u - Math.floor(u));
  out.K = (TWO_PI * p.n * p.kappa) / p.lambda;
  out.wedge = (2 * TWO_PI * p.n * p.alpha) / p.lambda;
  out.V = p.V ?? 1;
  return out;
}

/** 波长 → 近似 RGB（0–1），用于光束与干涉环着色 */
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
