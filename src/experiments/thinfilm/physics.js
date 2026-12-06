// ============================================================================
// 薄膜干涉（劈尖）· 物理内核（纯 JS，SI 单位，不依赖 three / DOM）
//   · 两块玻璃板一端相接、另一端夹一根细丝，中间形成空气劈尖：厚度 t(x) = x·d/L
//   · 单色光垂直入射，反射光的光程差为 2t + λ/2（下表面反射有半波损失）
//   · 反射光暗纹：2t = mλ（m = 0,1,2,…）；亮纹：2t = (m + ½)λ
//   · 条纹间距：Δx = λ·L/(2d)　⇒　细丝直径 d = λ·L/(2·Δx)
// ============================================================================

/** 状态量布局（Float64Array） */
export const S = {
  X: 0, // 测微目镜位置 (m)
  I: 1, // 反射光相对强度（0–1）
  IT: 2, // 透射光相对强度（0–1）
  TH: 3, // 该处空气膜厚度 (m)
  M: 4, // 干涉级次 2t/λ（暗纹处为整数）
  T: 5, // 仿真时间 (s)
  N: 6,
};

/** 空气膜厚度 t(x) = x·d/L */
export function thickness(p, x) {
  return (Math.max(0, x) * p.d) / p.L;
}

/** 反射光相对强度：I = sin²(2πt/λ)（暗纹在 t = mλ/2） */
export function intensity(p, x) {
  const t = thickness(p, x);
  const s = Math.sin((2 * Math.PI * t) / p.lam);
  return s * s;
}

/** 透射光相对强度（与反射光互补） */
export function transmitted(p, x) {
  return 1 - intensity(p, x);
}

/** 干涉级次 m = 2t/λ */
export function orderAt(p, x) {
  return (2 * thickness(p, x)) / p.lam;
}

/** 相邻暗纹的间距 Δx = λL/(2d) */
export function fringeSpacing(p) {
  return (p.lam * p.L) / (2 * p.d);
}

/** 由条纹间距反推细丝直径 d = λL/(2Δx) */
export function wireDiameter(lam, L, dx) {
  return (lam * L) / (2 * dx);
}

/** 初始化 */
export function initThinfilm(s, p) {
  s.fill(0);
  s[S.X] = p.x;
  s[S.I] = intensity(p, p.x);
  s[S.IT] = transmitted(p, p.x);
  s[S.TH] = thickness(p, p.x);
  s[S.M] = orderAt(p, p.x);
}

/**
 * 推进一个物理步：测微目镜按一阶响应跟随目标位置。
 *   p: { lam, d, L, x }
 */
export function stepThinfilm(s, p, h) {
  if (!(h > 0)) return;
  const k = 1 - Math.exp(-h / 0.08);
  s[S.X] += (p.x - s[S.X]) * k;
  s[S.I] = intensity(p, s[S.X]);
  s[S.IT] = transmitted(p, s[S.X]);
  s[S.TH] = thickness(p, s[S.X]);
  s[S.M] = orderAt(p, s[S.X]);
  s[S.T] += h;
}
