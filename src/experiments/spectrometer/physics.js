// ============================================================================
// 实验 · 棱镜分光计 物理内核（纯 JS，SI 单位，不依赖 three / DOM）
//   · 棱镜折射：斯涅尔定律 n·sin i₁ = sin r₁、n·sin r₂ = sin i₂，r₁ + r₂ = A，
//               偏向角 δ = i₁ + i₂ − A
//   · 最小偏向角：δ_m = 2·arcsin(n·sin(A/2)) − A（光路对称 i₁ = i₂），
//               n = sin((A + δ_m)/2)/sin(A/2)
//   · 色散：柯西公式 n(λ) = A_c + B_c/λ²；角色散 dδ/dλ = (dδ/dn)(dn/dλ)；
//               分辨本领 R = b·|dn/dλ|（b 为棱镜底边长度）
//   · 全反射：sin θ_c = 1/n（r₂ 超过临界角时光线不能从第二面出射）
//   · 光谱灯：氢（巴尔末线）、钠（双线）、汞、氦的谱线；白炽灯的连续谱
// ============================================================================

export const DEG = Math.PI / 180;
export const RAD = 180 / Math.PI;

export const PRISM_SIDE = 0.062; // 棱镜腰长（场景尺寸，m）
export const F_COLLIMATOR = 0.25; // 平行光管焦距 (m)
export const FOV_APPARENT = 8 * DEG; // 目镜表观视场角（全角）
export const LAMBDA_MIN = 380e-9; // 可见光下限（紫）
export const LAMBDA_MAX = 760e-9; // 可见光上限（红）
export const T_FILAMENT = 2800; // 白炽灯灯丝温度 (K)
const HC_OVER_K = 1.438776877e-2; // h·c/k_B (m·K)
const SIGMA_FWHM = 2.354820045; // 高斯分布：FWHM = 2.3548·σ

// ---------------------------------------------------------------------------
// 玻璃：柯西系数 n(λ) = ca + cb/λ²（λ 以米计，cb 的单位为 m²）
// ---------------------------------------------------------------------------
export const GLASSES = [
  { id: 'crown', label: '冕牌玻璃 BK7', ca: 1.5046, cb: 4.2e-15, nd: 1.5168 },
  { id: 'flint', label: '火石玻璃 F2', ca: 1.5942, cb: 8.915e-15, nd: 1.62 },
  { id: 'quartz', label: '熔融石英', ca: 1.44825, cb: 3.539e-15, nd: 1.4585 },
];

export function glassById(id) {
  return GLASSES.find((g) => g.id === id) || GLASSES[0];
}

export function glassIndex(id) {
  const k = GLASSES.findIndex((g) => g.id === id);
  return k < 0 ? 0 : k;
}

function glassOf(glass) {
  return typeof glass === 'string' ? glassById(glass) : glass || GLASSES[0];
}

/** 柯西公式：折射率 n(λ) = A_c + B_c/λ²（λ 单位 m） */
export function cauchy(lambda, glass) {
  const g = glassOf(glass);
  if (!(lambda > 0)) return NaN;
  return g.ca + g.cb / (lambda * lambda);
}

/** 柯西公式的色散 dn/dλ = −2B_c/λ³（单位 1/m） */
export function cauchyDnDlambda(lambda, glass) {
  const g = glassOf(glass);
  if (!(lambda > 0)) return NaN;
  return (-2 * g.cb) / (lambda * lambda * lambda);
}

// ---------------------------------------------------------------------------
// 光谱灯
// ---------------------------------------------------------------------------
export const LAMPS = [
  {
    id: 'hydrogen',
    label: '氢灯 H',
    color: [1.0, 0.62, 0.78],
    continuous: false,
    lines: [
      { name: 'Hα', lambda: 656.3e-9, intensity: 1.0 },
      { name: 'Hβ', lambda: 486.1e-9, intensity: 0.8 },
      { name: 'Hγ', lambda: 434.0e-9, intensity: 0.45 },
      { name: 'Hδ', lambda: 410.2e-9, intensity: 0.22 },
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
    ],
  },
  {
    id: 'helium',
    label: '氦灯 He',
    color: [1.0, 0.82, 0.6],
    continuous: false,
    lines: [
      { name: 'D₃', lambda: 587.6e-9, intensity: 1.0 },
      { name: 'He 668', lambda: 667.8e-9, intensity: 0.5 },
      { name: 'He 502', lambda: 501.6e-9, intensity: 0.4 },
    ],
  },
  {
    id: 'incandescent',
    label: '白炽灯',
    color: [1.0, 0.9, 0.74],
    continuous: true,
    lines: [],
  },
];

export function lampById(id) {
  return LAMPS.find((l) => l.id === id) || LAMPS[0];
}

export function lampIndex(id) {
  const k = LAMPS.findIndex((l) => l.id === id);
  return k < 0 ? 0 : k;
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
 * 光谱灯的谱线（λ 单位 m，带相对强度）
 *   线状光谱灯：返回其特征谱线；白炽灯：返回 nSamples 个连续谱采样点
 */
export function spectralLines(lamp, nSamples = 24) {
  const L = typeof lamp === 'string' ? lampById(lamp) : lamp || LAMPS[0];
  if (!L.continuous) return L.lines.map((l) => ({ name: l.name, lambda: l.lambda, intensity: l.intensity }));
  const out = [];
  const n = Math.max(2, nSamples | 0);
  for (let k = 0; k < n; k++) {
    const lambda = LAMBDA_MIN + ((LAMBDA_MAX - LAMBDA_MIN) * (k + 0.5)) / n;
    out.push({ name: `${(lambda * 1e9).toFixed(0)}`, lambda, intensity: continuumIntensity(lambda) });
  }
  return out;
}

/** 灯的参考波长：线状灯取最强的一条谱线，白炽灯取 550 nm */
export function referenceWavelength(lamp) {
  const L = typeof lamp === 'string' ? lampById(lamp) : lamp || LAMPS[0];
  if (L.continuous) return 550e-9;
  let best = L.lines[0];
  for (const l of L.lines) if (l.intensity > best.intensity) best = l;
  return best.lambda;
}

// ---------------------------------------------------------------------------
// 折射与偏向角
// ---------------------------------------------------------------------------
/** 斯涅尔定律 n₁·sin i = n₂·sin r；全反射时返回 NaN */
export function snell(n1, n2, i) {
  const s = (n1 / n2) * Math.sin(i);
  return Math.abs(s) > 1 ? NaN : Math.asin(s);
}

/**
 * 棱镜两个折射面上的角度关系（角度单位 rad）
 *   r₁ = arcsin(sin i₁ / n)，r₂ = A − r₁，n·sin r₂ = sin i₂，δ = i₁ + i₂ − A
 *   r₂、i₂ 取带符号的角度（r₁ > A 时为负，光线从另一侧出射）
 *   tir = true 表示第二面发生全反射（n·|sin r₂| > 1），此时 i₂、δ 无意义
 */
export function refractionAngles(A, n, i1, out = {}) {
  out.i1 = i1;
  const s1 = n > 0 ? Math.sin(i1) / n : NaN;
  if (!(Math.abs(s1) <= 1)) {
    out.r1 = NaN;
    out.r2 = NaN;
    out.i2 = NaN;
    out.delta = NaN;
    out.tir = true;
    return out;
  }
  const r1 = Math.asin(s1);
  const r2 = A - r1;
  const s2 = n * Math.sin(r2);
  out.r1 = r1;
  out.r2 = r2;
  out.tir = Math.abs(s2) > 1;
  out.i2 = out.tir ? NaN : Math.asin(s2);
  out.delta = out.tir ? NaN : i1 + out.i2 - A;
  return out;
}

/** 偏向角 δ = i₁ + i₂ − A（rad）；全反射时返回 NaN */
export function deviation(A, n, i1) {
  return refractionAngles(A, n, i1, {}).delta;
}

/** 最小偏向角 δ_m = 2·arcsin(n·sin(A/2)) − A（rad）；棱镜顶角过大无法出射时返回 NaN */
export function minimumDeviation(A, n) {
  const s = n * Math.sin(A / 2);
  if (!(Math.abs(s) <= 1)) return NaN;
  return 2 * Math.asin(s) - A;
}

/** 最小偏向角对应的入射角 i₁ = arcsin(n·sin(A/2))（此时 i₁ = i₂，光路对称） */
export function minimumDeviationIncidence(A, n) {
  const s = n * Math.sin(A / 2);
  if (!(Math.abs(s) <= 1)) return NaN;
  return Math.asin(s);
}

/** 由最小偏向角反推折射率 n = sin((A + δ_m)/2)/sin(A/2) */
export function refractiveIndexFromMinDev(A, delta) {
  return Math.sin((A + delta) / 2) / Math.sin(A / 2);
}

/** 临界角 θ_c = arcsin(1/n)（n ≤ 1 时无全反射，返回 NaN） */
export function criticalAngle(n) {
  return n > 1 ? Math.asin(1 / n) : NaN;
}

/** 发生全反射的入射角上限 i₁,c = arcsin(n·sin(A − θ_c))（A > θ_c 时存在） */
export function tirIncidenceLimit(A, n) {
  const tc = criticalAngle(n);
  if (!Number.isFinite(tc) || A <= tc) return NaN;
  const s = n * Math.sin(A - tc);
  return Math.abs(s) > 1 ? NaN : Math.asin(s);
}

// ---------------------------------------------------------------------------
// 色散与分辨本领
// ---------------------------------------------------------------------------
/**
 * dδ/dn（固定入射角 i₁）：dδ/dn = sin A / (cos r₁ · cos i₂)
 * 最小偏向角处化为 2·sin(A/2)/cos i₁
 */
export function dDeltaDn(A, n, i1) {
  const ra = refractionAngles(A, n, i1, {});
  if (ra.tir) return NaN;
  return Math.sin(A) / (Math.cos(ra.r1) * Math.cos(ra.i2));
}

/**
 * 角色散 dδ/dλ = (dδ/dn)·(dn/dλ)（单位 rad/m）
 *   i1 缺省时取最小偏向角处的入射角
 */
export function angularDispersion(A, n, lambda, glass, i1 = NaN) {
  const ii = Number.isFinite(i1) ? i1 : minimumDeviationIncidence(A, n);
  const k = dDeltaDn(A, n, ii);
  return k * cauchyDnDlambda(lambda, glass);
}

/** 棱镜的分辨本领 R = b·|dn/dλ|（b 为被照亮的底边长度，m） */
export function resolvingPower(b, lambda, glass) {
  return Math.abs(b * cauchyDnDlambda(lambda, glass));
}

/** 瑞利判据下能分辨的最小波长差 Δλ = λ/R (m) */
export function resolutionLimit(b, lambda, glass) {
  const R = resolvingPower(b, lambda, glass);
  return R > 0 ? lambda / R : Infinity;
}

/**
 * 谱线的角半高宽（rad）：狭缝像 w/f 与棱镜口径衍射 λ/b 的合成
 *   w 狭缝宽度 (m)，f 平行光管焦距 (m)，b 棱镜底边长度 (m)
 */
export function lineFwhm(w, lambda, b, f = F_COLLIMATOR) {
  const s1 = w / f;
  const s2 = lambda / Math.max(1e-6, b);
  return Math.hypot(s1, s2);
}

/** 谱线的高斯 σ（rad） */
export function lineSigma(w, lambda, b, f = F_COLLIMATOR) {
  return lineFwhm(w, lambda, b, f) / SIGMA_FWHM;
}

/** 望远镜在转角 phi 处接收到的相对强度（各谱线高斯轮廓之和） */
export function intensityAt(samples, phi, w, b, f = F_COLLIMATOR) {
  let sum = 0;
  for (let k = 0; k < samples.length; k++) {
    const s = samples[k];
    if (!Number.isFinite(s.delta)) continue;
    const u = (phi - s.delta) / lineSigma(w, s.lambda, b, f);
    sum += s.intensity * Math.exp(-0.5 * u * u);
  }
  return sum;
}

// ---------------------------------------------------------------------------
// 光路追迹（二维截面：u 水平向右，v 竖直向上，底边在 v = 0，顶点在 (0, h)）
//   面 1（左）：顶点 → 左底角，外法线 (−cos(A/2), sin(A/2))
//   面 2（右）：顶点 → 右底角，外法线 (cos(A/2), sin(A/2))
//   入射方向与面 1 的内法线成 i₁ 角：θ₀ = i₁ − A/2（相对 u 轴）
// ---------------------------------------------------------------------------
/** 棱镜的底边长度 b = 2·side·sin(A/2)（side 为腰长） */
export function prismBase(A, side = PRISM_SIDE) {
  return 2 * side * Math.sin(A / 2);
}

/** 棱镜的高（顶点到底边）h = side·cos(A/2) */
export function prismHeight(A, side = PRISM_SIDE) {
  return side * Math.cos(A / 2);
}

/** 面 1 上位置参数为 face（0 = 顶点，1 = 底角）的点 */
export function face1Point(A, face, side = PRISM_SIDE) {
  const hA = A / 2;
  const h = side * Math.cos(hA);
  return [-face * side * Math.sin(hA), h - face * side * Math.cos(hA)];
}

/**
 * 追迹一条光线穿过棱镜
 * @param A 顶角 (rad)
 * @param n 折射率
 * @param i1 入射角 (rad)
 * @param opts.side 腰长 (m)；opts.face 入射点在面 1 上的位置参数；
 *             opts.lenIn / opts.lenOut 入射段与出射段的绘制长度
 * @returns {{ok:boolean,tir:boolean,blocked:boolean,r1:number,r2:number,i2:number,delta:number,
 *            apex:number[],base:number,height:number,p0:number[],p1:number[],p2:number[],p3:number[]|null,
 *            dirIn:number[],dirMid:number[],dirOut:number[]|null,u2:number,dirTir:number[]|null,pTir:number[]|null}}
 */
export function tracePrism(A, n, i1, opts = {}) {
  const side = opts.side ?? PRISM_SIDE;
  const face = opts.face ?? 0.5;
  const lenIn = opts.lenIn ?? 0.3;
  const lenOut = opts.lenOut ?? 0.4;
  const hA = A / 2;
  const h = side * Math.cos(hA);
  const b = 2 * side * Math.sin(hA);
  const ax = 0;
  const ay = h;
  const f2x = Math.sin(hA);
  const f2y = -Math.cos(hA);
  const n2x = Math.cos(hA);
  const n2y = Math.sin(hA);
  // 入射点（面 1 上）
  const p1x = -face * side * Math.sin(hA);
  const p1y = h - face * side * Math.cos(hA);
  // 入射方向与棱镜内的方向
  const th0 = i1 - hA;
  const d0x = Math.cos(th0);
  const d0y = Math.sin(th0);
  const ra = refractionAngles(A, n, i1, {});
  const th1 = ra.r1 - hA;
  const d1x = Math.cos(th1);
  const d1y = Math.sin(th1);
  // 与面 2 求交：n₂·X = n₂·顶点
  const c2 = n2x * ax + n2y * ay;
  const den = n2x * d1x + n2y * d1y;
  const t = den > 1e-9 ? (c2 - (n2x * p1x + n2y * p1y)) / den : NaN;
  const p2x = p1x + t * d1x;
  const p2y = p1y + t * d1y;
  const u2 = ((p2x - ax) * f2x + (p2y - ay) * f2y) / side; // 面 2 上的位置参数
  const onFace2 = Number.isFinite(t) && t > 1e-9 && u2 >= -1e-9 && u2 <= 1 + 1e-9;
  const out = {
    A,
    n,
    i1,
    side,
    base: b,
    height: h,
    apex: [ax, ay],
    r1: ra.r1,
    r2: ra.r2,
    i2: ra.i2,
    delta: ra.delta,
    tir: ra.tir,
    blocked: !onFace2,
    ok: onFace2 && !ra.tir,
    u2,
    p0: [p1x - lenIn * d0x, p1y - lenIn * d0y],
    p1: [p1x, p1y],
    p2: [p2x, p2y],
    p3: null,
    dirIn: [d0x, d0y],
    dirMid: [d1x, d1y],
    dirOut: null,
    dirTir: null,
    pTir: null,
  };
  if (out.ok) {
    const th2 = hA - ra.i2;
    const d2x = Math.cos(th2);
    const d2y = Math.sin(th2);
    out.dirOut = [d2x, d2y];
    out.p3 = [p2x + lenOut * d2x, p2y + lenOut * d2y];
  } else if (onFace2 && ra.tir) {
    // 全反射：反射光线在棱镜内继续传播，直到到达底边
    const k = d1x * n2x + d1y * n2y;
    const rx = d1x - 2 * k * n2x;
    const ry = d1y - 2 * k * n2y;
    const tb = ry < -1e-9 ? -p2y / ry : NaN;
    out.dirTir = [rx, ry];
    out.pTir = Number.isFinite(tb) ? [p2x + tb * rx, p2y + tb * ry] : null;
  }
  return out;
}

/**
 * 灯的各谱线（或连续谱采样点）经棱镜后的出射信息
 *   返回 [{ name, lambda, intensity, n, delta, tir, blocked, ok, tr }]
 */
export function dispersedSamples(lamp, A, glass, i1, nSamples = 0, opts = {}) {
  const L = typeof lamp === 'string' ? lampById(lamp) : lamp || LAMPS[0];
  const src = spectralLines(L, nSamples);
  const out = [];
  for (const s of src) {
    const n = cauchy(s.lambda, glass);
    const tr = tracePrism(A, n, i1, opts);
    out.push({ name: s.name, lambda: s.lambda, intensity: s.intensity, n, delta: tr.delta, tir: tr.tir, blocked: tr.blocked, ok: tr.ok, tr });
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
