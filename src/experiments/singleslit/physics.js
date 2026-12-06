// ============================================================================
// 单缝衍射（夫琅禾费）· 物理内核（纯 JS，SI 单位，不依赖 three / DOM）
//   · 强度分布：I(θ) = I₀·(sin β / β)²，β = π·a·sinθ / λ
//   · 暗纹条件：a·sinθ = m·λ（m = ±1, ±2, …）
//   · 中央明纹宽度（屏上）：w = 2·λ·L / a；次级明纹宽度为中央的一半
//   · 屏上坐标 x 与角度的关系：sinθ = x / √(x² + L²)
// ============================================================================

/** 状态量布局（Float64Array） */
export const S = {
  X: 0, // 探测器在屏上的位置 (m)
  I: 1, // 相对强度
  BETA: 2, // β = π·a·sinθ/λ
  TH: 3, // 衍射角 (rad)
  T: 4, // 仿真时间 (s)
  N: 5,
};

/** sinθ = x / √(x² + L²) */
export function sinTheta(p, x) {
  return x / Math.sqrt(x * x + p.L * p.L);
}

/** β = π·a·sinθ/λ */
export function betaAt(p, x) {
  return (Math.PI * p.a * sinTheta(p, x)) / p.lam;
}

/** 相对强度 I = (sin β / β)²（β → 0 时为 1） */
export function intensity(p, x) {
  const b = betaAt(p, x);
  if (Math.abs(b) < 1e-9) return 1;
  const s = Math.sin(b) / b;
  return s * s;
}

/** 第 m 级暗纹在屏上的位置（m ≥ 1） */
export function minimaX(p, m) {
  const s = (m * p.lam) / p.a;
  if (s >= 1) return NaN; // 该级次不存在
  return (s * p.L) / Math.sqrt(1 - s * s);
}

/** 中央明纹宽度 w = 2·x₁ */
export function centralWidth(p) {
  const x1 = minimaX(p, 1);
  return Number.isFinite(x1) ? 2 * x1 : NaN;
}

/** 由第 m 级暗纹位置反推波长 λ = a·sinθ/m */
export function wavelengthFromMinima(p, xm, m) {
  return (p.a * sinTheta(p, xm)) / m;
}

/** 初始化 */
export function initSingleslit(s, p) {
  s.fill(0);
  s[S.X] = p.x;
  s[S.I] = intensity(p, p.x);
  s[S.BETA] = betaAt(p, p.x);
  s[S.TH] = Math.asin(Math.max(-1, Math.min(1, sinTheta(p, p.x))));
}

/**
 * 推进一个物理步：探测器按一阶响应跟随目标位置。
 *   p: { a, lam, L, x }
 */
export function stepSingleslit(s, p, h) {
  if (!(h > 0)) return;
  const k = 1 - Math.exp(-h / 0.08);
  s[S.X] += (p.x - s[S.X]) * k;
  s[S.I] = intensity(p, s[S.X]);
  s[S.BETA] = betaAt(p, s[S.X]);
  s[S.TH] = Math.asin(Math.max(-1, Math.min(1, sinTheta(p, s[S.X]))));
  s[S.T] += h;
}
