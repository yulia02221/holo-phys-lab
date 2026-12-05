// ============================================================================
// 实验 · 衍射光栅 物理内核（纯 JS，SI 单位，不依赖 three / DOM，可在 Node 中直接校验）
//   · 光栅方程：d·(sinθ_m − sinθ_i) = mλ；正入射时 θ_m = arcsin(mλ/d)
//   · 强度分布：I(θ) = I₀·(sinβ/β)²·(sin Nα / sin α)²，
//               β = π·a·Δ/λ，α = π·d·Δ/λ，Δ = sinθ − sinθ_i（正入射时 Δ = sinθ）
//   · 缺级：当 m·a/d 为非零整数时该级次恰好落在单缝零点而消失
//   · 色散率：dθ/dλ = m/(d·cosθ_m)
//   · 分辨本领：R = λ/Δλ = m·N（瑞利判据）
//   · 级次重叠：不同波长的不同级次落在同一角度（m₁λ₁ = m₂λ₂）
//   · 光源：汞灯特征谱线、钠双线、可调单色激光、白炽灯连续谱、未知谱线
// ============================================================================

export const DEG = Math.PI / 180;
export const RAD = 180 / Math.PI;
export const LAMBDA_MIN = 380e-9; // 可见光下限（紫）
export const LAMBDA_MAX = 760e-9; // 可见光上限（红）
export const F_COLLIMATOR = 0.25; // 准直管焦距 (m)
export const FOV_APPARENT = 8 * DEG; // 目镜表观视场角（全角）
export const MAX_ORDER = 12; // 计算与绘制的最大级次
export const SIGMA_FWHM = 2.354820045; // 高斯分布：FWHM = 2.3548·σ
export const T_FILAMENT = 2800; // 白炽灯灯丝温度 (K)
const HC_OVER_K = 1.438776877e-2; // h·c/k_B (m·K)
const EPS = 1e-9;

// ---------------------------------------------------------------------------
// 光源
// ---------------------------------------------------------------------------
/**
 * 光源：线状光谱灯给出若干特征谱线；可调激光只有一条谱线（波长由参数给定）；
 * 白炽灯为连续谱（按 nSamples 采样）；未知谱线的波长对界面隐藏（用于测量任务）
 */
export const SOURCES = [
  {
    id: 'mercury',
    label: '汞灯 Hg',
    color: [0.72, 0.86, 1.0],
    continuous: false,
    lines: [
      { name: 'h', lambda: 404.7e-9, intensity: 0.35 },
      { name: 'g', lambda: 435.8e-9, intensity: 0.9 },
      { name: 'e', lambda: 546.1e-9, intensity: 1.0 },
      { name: 'y', lambda: 577.0e-9, intensity: 0.5 },
      { name: 'y′', lambda: 579.1e-9, intensity: 0.45 },
    ],
  },
  {
    id: 'sodium',
    label: '钠灯 Na',
    color: [1.0, 0.78, 0.12],
    continuous: false,
    lines: [
      { name: 'D₂', lambda: 589.0e-9, intensity: 1.0 },
      { name: 'D₁', lambda: 589.6e-9, intensity: 0.62 },
    ],
  },
  { id: 'laser', label: '可调激光', color: [0.3, 1.0, 0.5], continuous: false, tunable: true, lines: [] },
  { id: 'white', label: '白炽灯（连续谱）', color: [1.0, 0.9, 0.74], continuous: true, lines: [] },
  {
    id: 'unknown',
    label: '未知谱线',
    color: [0.45, 0.9, 1.0],
    continuous: false,
    hidden: true,
    lines: [{ name: '?', lambda: 486.1e-9, intensity: 1.0 }],
  },
];

export function sourceById(id) {
  return SOURCES.find((s) => s.id === id) || SOURCES[0];
}

export function sourceIndex(id) {
  const k = SOURCES.findIndex((s) => s.id === id);
  return k < 0 ? 0 : k;
}

function sourceOf(source) {
  return typeof source === 'string' ? sourceById(source) : source || SOURCES[0];
}

/** 黑体辐射的相对强度（未归一化）：I(λ) ∝ λ⁻⁵/(e^{hc/λkT} − 1) */
export function planckRelative(lambda, T = T_FILAMENT) {
  const x = HC_OVER_K / (lambda * T);
  return 1 / (lambda ** 5 * (Math.exp(x) - 1));
}

const PLANCK_REF = planckRelative(555e-9);

/** 白炽灯连续谱的相对强度（以 555 nm 处为 1） */
export function continuumIntensity(lambda) {
  return planckRelative(lambda) / PLANCK_REF;
}

/**
 * 光源的谱线列表（λ 单位 m，带相对强度与颜色）
 *   · 线状光谱灯：返回其特征谱线
 *   · 可调激光：返回波长为 lambdaLaser 的单条谱线
 *   · 连续谱：返回 nSamples 个等间隔采样点
 */
export function sourceLines(source, lambdaLaser = 532e-9, nSamples = 48) {
  const S = sourceOf(source);
  if (S.tunable) return [{ name: '激光', lambda: lambdaLaser, intensity: 1, rgb: wavelengthToRGB(lambdaLaser, [0, 0, 0]) }];
  if (!S.continuous) return S.lines.map((l) => ({ name: l.name, lambda: l.lambda, intensity: l.intensity, rgb: wavelengthToRGB(l.lambda, [0, 0, 0]) }));
  const out = [];
  const n = Math.max(2, nSamples | 0);
  for (let k = 0; k < n; k++) {
    const lambda = LAMBDA_MIN + ((LAMBDA_MAX - LAMBDA_MIN) * (k + 0.5)) / n;
    out.push({ name: `${(lambda * 1e9).toFixed(0)}`, lambda, intensity: continuumIntensity(lambda), rgb: wavelengthToRGB(lambda, [0, 0, 0]) });
  }
  return out;
}

/** 光源的参考波长：线状灯取最强的一条谱线，连续谱取 550 nm，可调激光取给定波长 */
export function referenceWavelength(source, lambdaLaser = 532e-9) {
  const S = sourceOf(source);
  if (S.tunable) return lambdaLaser;
  if (S.continuous) return 550e-9;
  let best = S.lines[0];
  for (const l of S.lines) if (l.intensity > best.intensity) best = l;
  return best.lambda;
}

// ---------------------------------------------------------------------------
// 光栅方程
// ---------------------------------------------------------------------------
/** 光栅方程：sinθ_m = mλ/d + sinθ_i（θ_m 相对光栅法线，θ_i 为入射角） */
export function gratingSin(m, lambda, d, thetaI = 0) {
  return (m * lambda) / d + Math.sin(thetaI);
}

/** 第 m 级衍射角 θ_m（rad，相对光栅法线）；该级次不可达（|sinθ_m| > 1）时返回 NaN */
export function diffractionAngle(m, lambda, d, thetaI = 0) {
  const s = gratingSin(m, lambda, d, thetaI);
  return Math.abs(s) <= 1 ? Math.asin(s) : NaN;
}

/** 允许的级次范围 { min, max }（含 0 级，受 maxOrder 限制） */
export function orderRange(lambda, d, thetaI = 0, maxOrder = MAX_ORDER) {
  const s0 = Math.sin(thetaI);
  const k = d / lambda;
  let mx = Math.floor((1 - s0) * k + EPS);
  let mn = Math.ceil((-1 - s0) * k - EPS);
  if (mx > maxOrder) mx = maxOrder;
  if (mn < -maxOrder) mn = -maxOrder;
  if (mx < 0) mx = 0;
  if (mn > 0) mn = 0;
  return { min: mn, max: mx };
}

/** 缺级判据：m·a/d 为非零整数时，该级次恰好落在单缝零点而消失 */
export function isMissingOrder(m, a, d) {
  if (m === 0) return false;
  const k = (m * a) / d;
  const r = Math.round(k);
  return r !== 0 && Math.abs(k - r) < 1e-7;
}

/** 最小的正缺级（不超过 maxM）；maxM 范围内没有缺级时返回 0 */
export function firstMissingOrder(a, d, maxM) {
  for (let m = 1; m <= maxM; m++) if (isMissingOrder(m, a, d)) return m;
  return 0;
}

// ---------------------------------------------------------------------------
// 强度分布
// ---------------------------------------------------------------------------
/** 单缝衍射包络 (sinβ/β)²，β = π·a·Δ/λ，Δ = sinθ − sinθ_i */
export function singleSlitEnvelope(delta, a, lambda) {
  if (!(a > 0) || !(lambda > 0)) return 1;
  const b = (Math.PI * a * delta) / lambda;
  if (Math.abs(b) < 1e-12) return 1;
  const s = Math.sin(b) / b;
  return s * s;
}

/**
 * N 缝干涉因子 (sin Nα / sin α)²/N²，α = π·d·Δ/λ
 *   主极大（α = kπ）处取极限值 1，避免 0/0
 */
export function gratingFactor(alpha, N) {
  const sa = Math.sin(alpha);
  if (Math.abs(sa) < 1e-9) return 1; // 主极大：sinNα/sinα → N
  const f = Math.sin(N * alpha) / sa;
  return (f * f) / (N * N);
}

/** 光栅衍射强度（以中央主极大归一化为 1）：I/I₀ = (sinβ/β)²·(sinNα/sinα)²/N² */
export function gratingIntensity(theta, lambda, d, a, N, thetaI = 0) {
  const delta = Math.sin(theta) - Math.sin(thetaI);
  const alpha = (Math.PI * d * delta) / lambda;
  return singleSlitEnvelope(delta, a, lambda) * gratingFactor(alpha, N);
}

/** 未归一化的强度：I = I₀·(sinβ/β)²·(sinNα/sinα)²（中央主极大为 I₀·N²） */
export function gratingIntensityRaw(theta, lambda, d, a, N, thetaI = 0, I0 = 1) {
  const delta = Math.sin(theta) - Math.sin(thetaI);
  const alpha = (Math.PI * d * delta) / lambda;
  const b = (Math.PI * a * delta) / lambda;
  const env = Math.abs(b) < 1e-12 ? 1 : (Math.sin(b) / b) ** 2;
  const sa = Math.sin(alpha);
  const f = Math.abs(sa) < 1e-9 ? N : Math.sin(N * alpha) / sa;
  return I0 * env * f * f;
}

// ---------------------------------------------------------------------------
// 色散率与分辨本领
// ---------------------------------------------------------------------------
/** 角色散 dθ/dλ = m/(d·cosθ_m)（rad/m）；该级次不可达时返回 NaN */
export function angularDispersion(m, lambda, d, thetaI = 0) {
  const th = diffractionAngle(m, lambda, d, thetaI);
  if (!Number.isFinite(th)) return NaN;
  return m / (d * Math.cos(th));
}

/** 分辨本领 R = λ/Δλ = |m|·N */
export function resolvingPower(m, N) {
  return Math.abs(m) * N;
}

/** 瑞利判据下能分辨的最小波长差 Δλ = λ/(|m|·N) (m) */
export function resolutionLimit(lambda, m, N) {
  const R = resolvingPower(m, N);
  return R > 0 ? lambda / R : Infinity;
}

/** 主极大的角半宽（到第一个零点）Δθ = λ/(N·d·cosθ)（rad） */
export function principalHalfWidth(lambda, d, N, theta) {
  return lambda / (N * d * Math.max(1e-6, Math.cos(theta)));
}

/**
 * 谱线在望远镜中的角半高宽（rad）：狭缝像 w/f 与光栅主极大衍射宽度 λ/(N·d·cosθ) 的合成
 *   w 狭缝宽度 (m)，f 准直管焦距 (m)
 */
export function lineFwhm(w, lambda, d, N, theta, f = F_COLLIMATOR) {
  return Math.hypot(w / f, principalHalfWidth(lambda, d, N, theta));
}

/** 谱线的高斯 σ（rad） */
export function lineSigma(w, lambda, d, N, theta, f = F_COLLIMATOR) {
  return lineFwhm(w, lambda, d, N, theta, f) / SIGMA_FWHM;
}

// ---------------------------------------------------------------------------
// 衍射光束
// ---------------------------------------------------------------------------
/**
 * 光源各谱线经光栅后的各级衍射信息
 *   o.d 光栅常数 (m)；o.a 缝宽 (m)；o.thetaI 入射角 (rad)；
 *   o.lambdaLaser 可调激光波长；o.nSamples 连续谱采样数；o.maxOrder 最大级次
 *   返回 [{ name, lambda, m, theta, phi, intensity, env, missing, rgb }]
 *     theta：相对光栅法线的衍射角；phi：相对入射方向的绝对转角（= θ_i + θ_m）
 *     env  ：该级次处的单缝包络值（缺级时为 0）
 */
export function diffractedSamples(source, o) {
  const d = o.d;
  const a = o.a ?? d / 4;
  const thetaI = o.thetaI ?? 0;
  const lines = sourceLines(source, o.lambdaLaser ?? 532e-9, o.nSamples ?? 48);
  const out = [];
  for (const L of lines) {
    const rg = orderRange(L.lambda, d, thetaI, o.maxOrder ?? MAX_ORDER);
    for (let m = rg.min; m <= rg.max; m++) {
      const th = diffractionAngle(m, L.lambda, d, thetaI);
      if (!Number.isFinite(th)) continue;
      const delta = gratingSin(m, L.lambda, d, thetaI);
      out.push({
        name: L.name,
        lambda: L.lambda,
        m,
        theta: th,
        phi: thetaI + th,
        intensity: L.intensity,
        env: singleSlitEnvelope(delta, a, L.lambda),
        missing: isMissingOrder(m, a, d),
        rgb: L.rgb,
      });
    }
  }
  return out;
}

/** 望远镜在转角 phi 处接收到的相对强度（各谱线各级次的高斯轮廓之和） */
export function intensityAt(samples, phi, w, d, N, f = F_COLLIMATOR) {
  let sum = 0;
  for (let k = 0; k < samples.length; k++) {
    const s = samples[k];
    if (!(s.env > 0)) continue;
    const sig = lineSigma(w, s.lambda, d, N, s.theta, f);
    const u = (phi - s.phi) / sig;
    if (u > 6 || u < -6) continue;
    sum += s.intensity * s.env * Math.exp(-0.5 * u * u);
  }
  return sum;
}

/**
 * 级次重叠：找出不同波长的不同级次落在同一角度的组合（|m₁λ₁ − m₂λ₂| ≤ tol）
 *   tol 默认 3 nm；返回 [{ a, b, dTheta }]，dTheta 为两者的角距离（rad）
 */
export function orderOverlaps(samples, tol = 3e-9) {
  const out = [];
  for (let i = 0; i < samples.length; i++) {
    for (let j = i + 1; j < samples.length; j++) {
      const A = samples[i];
      const B = samples[j];
      if (A.m === B.m || A.m === 0 || B.m === 0) continue;
      if (Math.abs(A.lambda - B.lambda) < 1e-12) continue;
      if (Math.abs(A.m * A.lambda - B.m * B.lambda) > tol) continue;
      out.push({ a: A, b: B, dTheta: Math.abs(A.phi - B.phi) });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// 辅助
// ---------------------------------------------------------------------------
/** 波长 → 近似 RGB（0–1），用于光束与目镜视野着色 */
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
  if (w >= 380 && w < 420) k = 0.35 + (0.65 * (w - 380)) / 40;
  else if (w > 700 && w <= 780) k = 0.35 + (0.65 * (780 - w)) / 80;
  out[0] = Math.min(1, Math.max(0, r * k));
  out[1] = Math.min(1, Math.max(0, g * k));
  out[2] = Math.min(1, Math.max(0, b * k));
  return out;
}

/** 一阶弛豫：v ← target + (v − target)·e^(−h/τ)，即 dv/dt = (target − v)/τ 的解析解 */
export function relax(v, target, tau, h) {
  return target + (v - target) * Math.exp(-h / tau);
}

/** 按读数分辨率量化（模拟游标读数） */
export function quantize(v, q) {
  return Math.round(v / q) * q;
}

/** 由第 m 级的衍射角反推光栅常数：d = mλ/(sinθ_m − sinθ_i) */
export function gratingConstantFromAngle(m, lambda, theta, thetaI = 0) {
  const s = Math.sin(theta) - Math.sin(thetaI);
  return s !== 0 ? (m * lambda) / s : NaN;
}

/** 由第 m 级的衍射角反推波长：λ = d·(sinθ_m − sinθ_i)/m */
export function wavelengthFromAngle(m, d, theta, thetaI = 0) {
  return m !== 0 ? (d * (Math.sin(theta) - Math.sin(thetaI))) / m : NaN;
}
