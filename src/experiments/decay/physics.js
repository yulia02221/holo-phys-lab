// ============================================================================
// 放射性衰变与盖革计数器 · 物理内核（纯 JS，SI 单位，不依赖 three / DOM）
//   · 指数衰变：N(t) = N₀·2^(−t/T½)，计数率 R(t) = R₀·2^(−t/T½)
//   · 几何因子：R ∝ 1/r²（探测器对源所张立体角）
//   · 屏蔽：R ∝ e^(−μ·x)
//   · 盖革管的死时间 τ：实测计数率 R_m = R/(1 + R·τ)
//   · 计数服从泊松分布：相对涨落 ≈ 1/√N
// ============================================================================

/** 状态量布局（Float64Array） */
export const S = {
  T: 0, // 仿真时间 (s)
  CNT: 1, // 累计计数
  RATE: 2, // 实测计数率（平滑，1/s）
  RTRUE: 3, // 真实计数率（含本底，未受死时间影响，1/s）
  RM: 4, // 受死时间影响后的计数率 (1/s)
  FRAC: 5, // 剩余核素比例
  LASTC: 6, // 上一步的计数
  RNG: 7, // 随机数状态
  TLAST: 8, // 上一次统计的计数时刻
  CNT1: 9, // 最近 1 秒内的计数（用于统计涨落）
  T1: 10, // 最近 1 秒窗口的计时
  N: 11,
};

/** 常用放射源 */
export const ISOTOPES = [
  { key: 'ba137m', label: '钡-137m（T½ = 2.55 min）', half: 153, R0: 260 },
  { key: 'na24', label: '钠-24（T½ = 15 h）', half: 54000, R0: 260 },
  { key: 'i131', label: '碘-131（T½ = 8.02 d）', half: 692928, R0: 260 },
  { key: 'co60', label: '钴-60（T½ = 5.27 y）', half: 1.663e8, R0: 260 },
];

/** 铅对 γ 射线的线性吸收系数（1/m，取 0.5 MeV 附近） */
export const MU_LEAD = 80;

/** 状态量里的线性同余随机数（0–1） */
export function rand(s, idx) {
  let x = Math.floor(s[idx]) || 12345;
  x = (x * 1664525 + 1013904223) % 4294967296;
  s[idx] = x;
  return x / 4294967296;
}

/** 泊松随机数（λ 小时用 Knuth 法，大时用正态近似） */
export function poisson(s, idx, lam) {
  if (!(lam > 0)) return 0;
  if (lam < 30) {
    const L = Math.exp(-lam);
    let k = 0;
    let p = 1;
    do {
      k++;
      p *= rand(s, idx);
    } while (p > L && k < 1000);
    return k - 1;
  }
  // 正态近似：均值 λ，标准差 √λ
  const u1 = Math.max(1e-12, rand(s, idx));
  const u2 = rand(s, idx);
  const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  return Math.max(0, Math.round(lam + Math.sqrt(lam) * z));
}

/** 真实计数率（含几何因子、屏蔽与本底） */
export function trueRate(p, t) {
  const iso = ISOTOPES.find((i) => i.key === p.isotope) || ISOTOPES[0];
  const decay = Math.pow(2, -t / iso.half);
  const geo = Math.pow(0.1 / p.r, 2);
  const att = Math.exp(-MU_LEAD * p.shield);
  return iso.R0 * decay * geo * att + p.bg;
}

/** 受死时间影响后的计数率 */
export function measuredRate(p, t) {
  const R = trueRate(p, t);
  return R / (1 + R * p.tau);
}

/** 剩余核素比例 */
export function remaining(p, t) {
  const iso = ISOTOPES.find((i) => i.key === p.isotope) || ISOTOPES[0];
  return Math.pow(2, -t / iso.half);
}

/** 半衰期 T½ (s) */
export function halfLife(p) {
  return (ISOTOPES.find((i) => i.key === p.isotope) || ISOTOPES[0]).half;
}

/** 初始化 */
export function initDecay(s, p) {
  s.fill(0);
  s[S.RNG] = 20260606;
  s[S.RTRUE] = trueRate(p, 0);
  s[S.RM] = measuredRate(p, 0);
  s[S.RATE] = s[S.RM];
  s[S.FRAC] = 1;
}

/**
 * 推进一个物理步（h 为已含时间加速的仿真步长）。
 *   p: { isotope, r, bg, tau, shield }
 */
export function stepDecay(s, p, h) {
  if (!(h > 0)) return;
  const R = measuredRate(p, s[S.T]);
  const lam = R * h;
  const n = poisson(s, S.RNG, lam);
  s[S.CNT] += n;
  s[S.LASTC] = n;
  s[S.T] += h;
  s[S.RTRUE] = trueRate(p, s[S.T]);
  s[S.RM] = measuredRate(p, s[S.T]);
  s[S.FRAC] = remaining(p, s[S.T]);
  // 计数率：按最近 1 秒窗口平均（更接近真实计数器的显示）
  s[S.CNT1] += n;
  s[S.T1] += h;
  if (s[S.T1] >= 1) {
    s[S.RATE] = s[S.CNT1] / s[S.T1];
    s[S.CNT1] = 0;
    s[S.T1] = 0;
  }
  s[S.TLAST] = s[S.T];
}

/** 由记录点拟合半衰期：ln R = ln R₀ − (ln2/T½)·t，返回 T½ (s) 与相关系数 */
export function fitHalfLife(points) {
  const n = points.length;
  if (n < 3) return { half: 0, r: 0 };
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (const pt of points) {
    const x = pt.t;
    const y = Math.log(Math.max(1e-9, pt.rate));
    sx += x;
    sy += y;
    sxx += x * x;
    sxy += x * y;
    syy += y * y;
  }
  const den = n * sxx - sx * sx;
  if (Math.abs(den) < 1e-12) return { half: 0, r: 0 };
  const k = (n * sxy - sx * sy) / den;
  const r = (n * sxy - sx * sy) / Math.sqrt(Math.max(1e-30, den * (n * syy - sy * sy)));
  return { half: k < 0 ? Math.LN2 / -k : 0, r };
}
