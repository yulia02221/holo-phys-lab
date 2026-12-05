// ============================================================================
// 凸透镜成像物理内核（纯 JS，SI 单位，不依赖 three / DOM）
//   · 薄透镜公式：1/u + 1/v = 1/f，放大率 m = v/u
//   · 厚透镜焦距（透镜制造者公式）、柯西色散、弥散圆
//   · 逐条光线追迹：两个球面折射（斯涅尔定律的矢量形式），自然给出球差与色差
// ============================================================================

/** 薄透镜成像公式：1/u + 1/v = 1/f。u>0 为实物，v>0 为实像，v<0 为虚像 */
export function thinLensImage(u, f) {
  return (u * f) / (u - f);
}

/** 横向放大率 m = −v/u（负号表示倒立实像） */
export function magnification(u, f) {
  return -thinLensImage(u, f) / u;
}

/** 薄透镜制造者公式：1/f = (n−1)(1/R₁ − 1/R₂) */
export function lensMakerThin(n, R1, R2) {
  return 1 / ((n - 1) * (1 / R1 - 1 / R2));
}

/** 厚透镜焦距：1/f = (n−1)[1/R₁ − 1/R₂ + (n−1)t/(n·R₁·R₂)] */
export function thickLensFocal(n, R1, R2, t) {
  return 1 / ((n - 1) * (1 / R1 - 1 / R2 + ((n - 1) * t) / (n * R1 * R2)));
}

/** 柯西色散：n(λ) = A + B/λ²（λ 单位：米） */
export function cauchyIndex(A, B, lambda) {
  return A + B / (lambda * lambda);
}

/** 屏不在像面时的弥散圆直径（薄透镜近似）：c = D·|s − v|/|v| */
export function blurDiameter(u, f, D, s) {
  const v = thinLensImage(u, f);
  return (D * Math.abs(s - v)) / Math.abs(v);
}

/** 光焦度 P = 1/f（屈光度 D，f 单位：米） */
export function diopter(f) {
  return 1 / f;
}

/**
 * 球面折射：入射点 p、方向 d（单位矢量）、球心 c、半径 R、折射率 n1 → n2
 * 结果写入 out.p（出射点）与 out.d（折射方向，单位矢量）；全反射或无交点返回 false
 */
export function refractSphere(p, d, c, R, n1, n2, out) {
  const ox = p[0] - c[0];
  const oy = p[1] - c[1];
  const b = ox * d[0] + oy * d[1];
  const cc = ox * ox + oy * oy - R * R;
  const disc = b * b - cc;
  if (disc < 0) return false;
  const sq = Math.sqrt(disc);
  let t = -b - sq;
  if (t < 0) t = -b + sq; // 起点在球内：取出口
  if (t < 0) return false;
  const hx = p[0] + t * d[0];
  const hy = p[1] + t * d[1];
  let nx = (hx - c[0]) / R;
  let ny = (hy - c[1]) / R;
  if (nx * d[0] + ny * d[1] > 0) {
    nx = -nx;
    ny = -ny;
  }
  const cosi = -(nx * d[0] + ny * d[1]);
  const eta = n1 / n2;
  const k = 1 - eta * eta * (1 - cosi * cosi);
  if (k < 0) return false; // 全反射
  const s = eta * cosi - Math.sqrt(k);
  const dx = eta * d[0] + s * nx;
  const dy = eta * d[1] + s * ny;
  const L = Math.hypot(dx, dy) || 1;
  out.d[0] = dx / L;
  out.d[1] = dy / L;
  out.p[0] = hx;
  out.p[1] = hy;
  return true;
}

const _o1 = { p: [0, 0], d: [0, 0] };
const _o2 = { p: [0, 0], d: [0, 0] };

/**
 * 追迹一条光线：物点 (ox, oy) 发出的光射向透镜平面上的 (0, yl)
 * lens: { R1, R2, t, n }（双凸透镜：R1 > 0、R2 < 0，透镜中心在原点）
 * 结果写入 out：p1（前表面入射点）、p2（后表面出射点）、d（出射方向）
 */
export function traceLens(ox, oy, yl, lens, out) {
  let dx = -ox;
  let dy = yl - oy;
  const L = Math.hypot(dx, dy);
  if (!(L > 0)) return false;
  dx /= L;
  dy /= L;
  const p = [ox, oy];
  const c1 = [-lens.t / 2 + lens.R1, 0];
  if (!refractSphere(p, [dx, dy], c1, lens.R1, 1, lens.n, _o1)) return false;
  const c2 = [lens.t / 2 + lens.R2, 0];
  if (!refractSphere(_o1.p, _o1.d, c2, lens.R2, lens.n, 1, _o2)) return false;
  out.p1[0] = _o1.p[0];
  out.p1[1] = _o1.p[1];
  out.p2[0] = _o2.p[0];
  out.p2[1] = _o2.p[1];
  out.d[0] = _o2.d[0];
  out.d[1] = _o2.d[1];
  return true;
}

/**
 * 由若干出射光线求像点（最小二乘交点）
 * rays: [{ p2: [x, y], d: [dx, dy] }]（dx ≠ 0）
 * 返回 { x, y }：像的位置与高度
 */
export function imageFromRays(rays) {
  let sbb = 0;
  let sb = 0;
  let sab = 0;
  let sa = 0;
  let n = 0;
  for (const r of rays) {
    if (Math.abs(r.d[0]) < 1e-9) continue;
    const b = r.d[1] / r.d[0];
    const a = r.p2[1] - b * r.p2[0];
    sbb += b * b;
    sb += b;
    sab += a * b;
    sa += a;
    n++;
  }
  if (n < 2) return null;
  const det = sbb * n - sb * sb;
  if (Math.abs(det) < 1e-18) return null;
  const x = (-sab * n + sb * sa) / det;
  const y = (sbb * sa - sb * sab) / det;
  return { x, y };
}
