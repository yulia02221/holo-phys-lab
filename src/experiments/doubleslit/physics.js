// ============================================================================
// 杨氏双缝干涉物理内核（纯 JS，SI 单位，不依赖 three / DOM）
//   · 双缝干涉：光程差 Δ ≈ d·y/L，I(y) = 4·I₀·cos²(π·d·y/(λ·L))，条纹间距 Δy = λ·L/d
//   · 单缝衍射包络：β = π·a·y/(λ·L)，包络 (sin β/β)²，第一暗纹 y = λ·L/a
//   · 路径信息（which-way）：一条缝后加偏振片标记路径 → 相干度 γ = 1 − mark，
//     I(y) = 2·I₀·(sin β/β)²·(1 + γ·cos(2π·d·y/(λ·L)))；mark = 1 时退化为两条单缝衍射之和
//   · 单光子累积：光子落点服从 I(y) 分布（随机化低差异序列 + 逆变换抽样）
//   · 测量：由累积直方图反推条纹间距、可见度、单缝第一暗纹位置、与理论分布的偏差
// ============================================================================

export const TWO_PI = Math.PI * 2;
export const PHI = 0.6180339887498949; // 黄金比例共轭（备用的一维低差异序列步长）
export const QMC_BLOCK = 1024; // 随机平移的分块大小（每个分块重抽一次平移量）

// ---------------------------------------------------------------------------
// 强度分布
// ---------------------------------------------------------------------------

/** 单缝衍射包络 (sin β/β)²，β = π·a·y/(λ·L) */
export function diffractionEnvelope(y, p) {
  const beta = (Math.PI * p.a * y) / (p.lambda * p.L);
  const b = Math.abs(beta);
  if (b < 1e-5) return 1 - (b * b) / 3;
  const s = Math.sin(b) / b;
  return s * s;
}

/** 双缝干涉因子 cos²(π·d·y/(λ·L)) */
export function interferenceFactor(y, p) {
  const c = Math.cos((Math.PI * p.d * y) / (p.lambda * p.L));
  return c * c;
}

/** 屏上 y 处的光程差 Δ ≈ d·y/L (m) */
export function pathDifference(y, p) {
  return (p.d * y) / p.L;
}

/**
 * 屏上强度（以 I₀ 为单位）
 *   I(y) = 4·I₀·cos²(π·d·y/(λ·L))·(sin β/β)²            （mark = 0，理想双缝）
 *   I(y) = 2·I₀·(sin β/β)²·(1 + (1 − mark)·cos 2φ)       （一般情形，φ = π·d·y/(λ·L)）
 * mark ∈ [0,1] 为路径标记强度：mark = 1 时干涉项消失，总强度为两条单缝衍射之和
 */
export function intensity(y, p) {
  const env = diffractionEnvelope(y, p);
  const I0 = p.I0 ?? 1;
  const mark = p.mark ?? 0;
  const phi = (Math.PI * p.d * y) / (p.lambda * p.L);
  return 2 * I0 * env * (1 + (1 - mark) * Math.cos(2 * phi));
}

/** 条纹间距 Δy = λ·L/d (m) */
export function fringeSpacing(p) {
  return (p.lambda * p.L) / p.d;
}

/** 单缝衍射第一暗纹位置 y₁ = λ·L/a (m) */
export function firstDarkFringe(p) {
  return (p.lambda * p.L) / p.a;
}

/** 第 m 级亮纹位置 y = m·λ·L/d */
export function brightFringeY(m, p) {
  return (m * p.lambda * p.L) / p.d;
}

/** 第 m 级暗纹位置 y = (m + ½)·λ·L/d */
export function darkFringeY(m, p) {
  return ((m + 0.5) * p.lambda * p.L) / p.d;
}

// ---------------------------------------------------------------------------
// 可见度与路径信息
// ---------------------------------------------------------------------------

/** 条纹可见度 V = (I_max − I_min)/(I_max + I_min) */
export function visibilityFromIntensities(Imax, Imin) {
  const s = Imax + Imin;
  return s > 0 ? Math.max(0, Math.min(1, (Imax - Imin) / s)) : 0;
}

/** 由参数给出的理论可见度：理想双缝 V = 1；完全路径标记 V = 0 */
export function visibility(p) {
  return Math.max(0, Math.min(1, 1 - (p.mark ?? 0)));
}

/** 一条缝后加偏振片（与另一缝的偏振夹角 θ）时的相干度 γ = |cos θ| */
export function coherenceFromAngle(theta) {
  return Math.abs(Math.cos(theta));
}

/** 偏振片夹角 θ 对应的路径标记强度 mark = 1 − |cos θ| */
export function markFromAngle(theta) {
  return 1 - coherenceFromAngle(theta);
}

// ---------------------------------------------------------------------------
// 理论曲线与积分
// ---------------------------------------------------------------------------

/** 理论强度曲线 [y0, I0, y1, I1, …]（y 单位：米） */
export function theoryCurve(p, half, n = 240, out = new Float64Array((n + 1) * 2)) {
  for (let i = 0; i <= n; i++) {
    const y = -half + (2 * half * i) / n;
    out[i * 2] = y;
    out[i * 2 + 1] = intensity(y, p);
  }
  return out;
}

/** 屏上 [-half, half] 内的总光强 ∫I(y)dy（辛普森积分） */
export function screenIntegral(p, half, n = 400) {
  const w = (2 * half) / n;
  let acc = 0;
  for (let i = 0; i < n; i++) {
    const y0 = -half + i * w;
    acc += ((intensity(y0, p) + 4 * intensity(y0 + 0.5 * w, p) + intensity(y0 + w, p)) * w) / 6;
  }
  return acc;
}

/** 各 bin 的理论概率（辛普森积分后归一化），写入 out */
export function binProbabilities(p, half, n, out = new Float64Array(n)) {
  const w = (2 * half) / n;
  let total = 0;
  for (let i = 0; i < n; i++) {
    const y0 = -half + i * w;
    out[i] = ((intensity(y0, p) + 4 * intensity(y0 + 0.5 * w, p) + intensity(y0 + w, p)) * w) / 6;
    total += out[i];
  }
  if (total > 0) for (let i = 0; i < n; i++) out[i] /= total;
  return out;
}

/** 直方图 bin 序号（越界时钳制到两端） */
export function binIndex(y, half, n) {
  const i = Math.floor(((y + half) / (2 * half)) * n);
  return i < 0 ? 0 : i >= n ? n - 1 : i;
}

/** 第 i 个 bin 的中心坐标 (m) */
export function binCenter(i, half, n) {
  return -half + ((i + 0.5) * 2 * half) / n;
}

const _prob = new Float64Array(1024);

/**
 * 累积直方图与理论分布的最大偏差（以理论分布的峰值为 1 归一化）
 *   dev = max_b |count_b/N − P_b| / max_b P_b
 */
export function histogramDeviation(counts, p, half) {
  const n = counts.length;
  let total = 0;
  for (let i = 0; i < n; i++) total += counts[i];
  if (!(total > 0)) return 1;
  const P = binProbabilities(p, half, n, n <= _prob.length ? _prob.subarray(0, n) : new Float64Array(n));
  let pmax = 0;
  for (let i = 0; i < n; i++) if (P[i] > pmax) pmax = P[i];
  if (!(pmax > 0)) return 1;
  let dev = 0;
  for (let i = 0; i < n; i++) {
    const d = Math.abs(counts[i] / total - P[i]) / pmax;
    if (d > dev) dev = d;
  }
  return dev;
}

// ---------------------------------------------------------------------------
// 单光子抽样
// ---------------------------------------------------------------------------

/** 屏上落点分布的累积分布表（用于逆变换抽样） */
export function buildPhotonCdf(p, half, n = 512) {
  const cdf = new Float64Array(n + 1);
  const w = (2 * half) / n;
  let acc = 0;
  let prev = intensity(-half, p);
  cdf[0] = 0;
  for (let i = 1; i <= n; i++) {
    const f = intensity(-half + i * w, p);
    acc += 0.5 * (f + prev) * w;
    cdf[i] = acc;
    prev = f;
  }
  const total = acc > 0 ? acc : 1;
  for (let i = 0; i <= n; i++) cdf[i] /= total;
  return { cdf, n, half, w, total };
}

/** 逆变换抽样：分位数 u ∈ [0,1) → 光子落点 y (m) */
export function samplePhoton(tab, u) {
  const { cdf, n, half, w } = tab;
  let lo = 0;
  let hi = n;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cdf[mid] <= u) lo = mid;
    else hi = mid;
  }
  const c0 = cdf[lo];
  const c1 = cdf[hi];
  const t = c1 > c0 ? (u - c0) / (c1 - c0) : 0;
  const y = -half + (lo + Math.min(1, Math.max(0, t))) * w;
  return Math.min(half, Math.max(-half, y));
}

/** 落点分布的累积分布函数值（由累积分布表线性插值） */
export function photonCdf(tab, y) {
  const { cdf, n, half, w } = tab;
  const x = (y + half) / w;
  if (x <= 0) return 0;
  if (x >= n) return 1;
  const i = Math.floor(x);
  const t = x - i;
  return cdf[i] + (cdf[i + 1] - cdf[i]) * t;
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

/**
 * van der Corput 序列（基数 2）：一维低差异序列，偏差 O(log N / N)
 * 用整数算术实现，k 可达 2^53
 */
export function vdc(k) {
  let v = 0;
  let f = 0.5;
  let m = k;
  while (m >= 1) {
    const half = Math.floor(m / 2);
    if (m - 2 * half > 0.5) v += f;
    m = half;
    f *= 0.5;
  }
  return v;
}

/**
 * 随机化低差异序列（van der Corput + 分块随机平移）的下一个分位数 u ∈ [0,1)
 *   u_k = frac(vdc(k) + shift)，每 QMC_BLOCK 个光子用 xorshift 重抽一次 shift。
 * 统计涨落真实（来自随机平移），但比纯蒙特卡洛小得多：2000 个光子即可让直方图贴合理论曲线。
 */
export function nextQuantile(state, iSeq, iShift, iSeed) {
  const k = state[iSeq];
  state[iSeq] = k + 1;
  if (k % QMC_BLOCK === 0) state[iShift] = rnd(state, iSeed);
  let u = (vdc(k) + state[iShift]) % 1;
  if (u < 0) u += 1;
  return u;
}

// ---------------------------------------------------------------------------
// 直方图测量
// ---------------------------------------------------------------------------

/**
 * 平滑后的局部极大值（抛物线插值做亚 bin 定位）
 *   minRel：峰值相对全局最大值的下限（滤掉包络尾部的噪声）
 *   minProm：地形显著度下限（相对峰值自身），即"峰顶必须比两侧谷底高出这么多"，
 *            用于滤掉谷底的噪声凸起——没有它，谷底的偶然涨落会被当成一条亮纹
 * 返回 { peaks: [{ y, v }], sm: 平滑后的计数, mx: 最大值 }
 */
export function findPeaks(counts, half, { smooth = true, minRel = 0.1, minProm = 0.35 } = {}) {
  const n = counts.length;
  const dy = (2 * half) / n;
  const sm = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = counts[Math.max(0, i - 1)];
    const b = counts[i];
    const c = counts[Math.min(n - 1, i + 1)];
    sm[i] = smooth ? 0.25 * a + 0.5 * b + 0.25 * c : b;
  }
  let mx = 0;
  for (let i = 0; i < n; i++) if (sm[i] > mx) mx = sm[i];
  const peaks = [];
  if (!(mx > 0)) return { peaks, sm, mx: 0 };
  for (let i = 1; i < n - 1; i++) {
    if (!(sm[i] > sm[i - 1] && sm[i] >= sm[i + 1] && sm[i] >= minRel * mx)) continue;
    const v = sm[i];
    // 地形显著度：向左、向右各走到更高的值为止，取途中最小值
    let lmin = v;
    for (let k = i - 1; k >= 0 && sm[k] <= v; k--) if (sm[k] < lmin) lmin = sm[k];
    let rmin = v;
    for (let k = i + 1; k < n && sm[k] <= v; k++) if (sm[k] < rmin) rmin = sm[k];
    const prom = v - Math.max(lmin, rmin);
    if (prom < minProm * v) continue;
    const a = sm[i - 1];
    const c = sm[i + 1];
    const den = a - 2 * v + c;
    const off = Math.abs(den) > 1e-12 ? (0.5 * (a - c)) / den : 0;
    peaks.push({ y: -half + (i + 0.5 + Math.max(-0.5, Math.min(0.5, off))) * dy, v });
  }
  return { peaks, sm, mx };
}

/**
 * 由直方图测量条纹间距：对各亮纹位置做最小二乘直线拟合 y = y₀ + m·Δy
 *   · 亮纹位置：先由平滑后的局部极大值粗定位，再在 ±0.3·间距 的窗口内取计数质心
 *     （cos² 峰关于峰顶对称，质心无偏，且比三点抛物线插值稳健得多）
 *   · 衍射包络在窗口内单调，会把峰顶向中心"拉"：y_峰 ≈ y − y·Δy²/(3·y₁²)，
 *     这里用由数据拟合出的包络零点 y₁ 做一阶修正（不使用理论值）
 *   · 级次 m 由"相邻亮纹间距的中位数"自洽给出
 * 条纹过密（间距 < 4 个 bin）或亮纹不足 3 条时返回 null。
 */
export function measureFringeSpacing(counts, half) {
  const n = counts.length;
  const dy = (2 * half) / n;
  const { peaks } = findPeaks(counts, half, { minRel: 0.12 });
  if (peaks.length < 3) return null;
  const sp = [];
  for (let k = 1; k < peaks.length; k++) sp.push(peaks[k].y - peaks[k - 1].y);
  const sorted = sp.slice().sort((a, b) => a - b);
  const med = sorted[sorted.length >> 1];
  if (!(med > 4 * dy)) return null;
  const env = measureEnvelopeZero(counts, half);
  const kEnv = env ? (med * med) / (3 * env.y1 * env.y1) : 0;
  const win = 0.3 * med;
  const m = peaks.length;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (const pk of peaks) {
    let sw = 0;
    let swy = 0;
    for (let i = 0; i < n; i++) {
      const y = -half + (i + 0.5) * dy;
      if (Math.abs(y - pk.y) > win) continue;
      const c = counts[i];
      if (!(c > 0)) continue;
      sw += c;
      swy += c * y;
    }
    const yc = sw > 0 ? swy / sw : pk.y;
    const y = yc + yc * kEnv; // 包络斜率引起的一阶修正
    const ord = Math.round(yc / med);
    sx += ord;
    sy += y;
    sxx += ord * ord;
    sxy += ord * y;
    syy += y * y;
  }
  const den = m * sxx - sx * sx;
  if (!(Math.abs(den) > 0)) return null;
  const slope = (m * sxy - sx * sy) / den;
  const intercept = (sy - slope * sx) / m;
  const dyy = m * syy - sy * sy;
  const r2 = dyy > 0 ? (m * sxy - sx * sy) ** 2 / (den * dyy) : 1;
  if (!(slope > 0)) return null;
  return { spacing: slope, center: intercept, r2, peaks: m, median: med, envZero: env ? env.y1 : NaN };
}

/**
 * 可见度测量：在 |y| ≤ span·spacing 的窗口内对计数做最小二乘拟合 c(y) = A + B·cos(2π·y/spacing)，
 *   V = B/A，并除以 bin 平均带来的衰减因子 sinc(π·w/spacing)。
 * 窗口内包络近似为常数，故包络的影响在一阶上抵消；spacing 由调用者给出（理论条纹间距）。
 * 窗口内 bin 数不足 4 个时返回 NaN（条纹过密，无法分辨）。
 */
export function measureVisibility(counts, half, spacing, span = 1.5) {
  const n = counts.length;
  if (!(spacing > 0)) return NaN;
  const dy = (2 * half) / n;
  const ymax = span * spacing;
  let S0 = 0;
  let S1 = 0;
  let S2 = 0;
  let T0 = 0;
  let T1 = 0;
  for (let i = 0; i < n; i++) {
    const y = -half + (i + 0.5) * dy;
    if (Math.abs(y) > ymax) continue;
    const c = counts[i];
    const cs = Math.cos((TWO_PI * y) / spacing);
    S0 += 1;
    S1 += cs;
    S2 += cs * cs;
    T0 += c;
    T1 += c * cs;
  }
  if (S0 < 4 || !(T0 > 0)) return NaN;
  const den = S0 * S2 - S1 * S1;
  if (!(Math.abs(den) > 1e-9)) return NaN;
  const A = (T0 * S2 - T1 * S1) / den;
  const B = (T1 * S0 - T0 * S1) / den;
  if (!(A > 0)) return NaN;
  const x = (Math.PI * dy) / spacing;
  const att = x > 1e-6 ? Math.sin(x) / x : 1;
  return Math.max(0, Math.min(1, B / A / att));
}

function sinc2(x) {
  const ax = Math.abs(x);
  if (ax < 1e-6) return 1;
  const s = Math.sin(Math.PI * ax) / (Math.PI * ax);
  return s * s;
}

/**
 * 由直方图测量单缝衍射第一暗纹位置：用各亮纹的高度拟合包络 h(y) = A·(sin(π·y/y₁)/(π·y/y₁))²，
 * 扫描 y₁ 取残差最小者。返回 { y1, A, r2 }，亮纹不足或拟合优度过低时返回 null。
 */
export function measureEnvelopeZero(counts, half) {
  const { peaks } = findPeaks(counts, half, { minRel: 0.03 });
  if (peaks.length < 4) return null;
  let ymax = 0;
  let vsum = 0;
  for (const pk of peaks) {
    ymax = Math.max(ymax, Math.abs(pk.y));
    vsum += pk.v;
  }
  if (!(ymax > 0)) return null;
  const mean = vsum / peaks.length;
  let best = null;
  const N = 300;
  for (let k = 0; k <= N; k++) {
    const y1 = ymax * (0.1 + (1.7 * k) / N);
    let sA = 0;
    let sAA = 0;
    for (const pk of peaks) {
      const f = sinc2(pk.y / y1);
      sA += pk.v * f;
      sAA += f * f;
    }
    if (!(sAA > 0)) continue;
    const A = sA / sAA;
    let ssr = 0;
    let sst = 0;
    for (const pk of peaks) {
      const r = pk.v - A * sinc2(pk.y / y1);
      ssr += r * r;
      sst += (pk.v - mean) ** 2;
    }
    if (!best || ssr < best.ssr) best = { y1, A, ssr, r2: sst > 0 ? 1 - ssr / sst : 1 };
  }
  if (!best || best.r2 < 0.8) return null;
  return best;
}

// ---------------------------------------------------------------------------
// 画面与显示辅助
// ---------------------------------------------------------------------------

/** 一阶弛豫：v ← target + (v − target)·e^(−h/τ) */
export function relax(v, target, tau, h) {
  return target + (v - target) * Math.exp(-h / tau);
}

/** 波长 → 近似 RGB（0–1），用于激光束与屏上条纹着色 */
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
