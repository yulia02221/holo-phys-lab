// ============================================================================
// 插针法测玻璃折射率 · 物理内核（纯 JS，SI 单位，不依赖 three / DOM）
//   · 坐标系：纸面为 (x, z) 平面，玻璃上表面在 z = 0，玻璃占 z ∈ [−h, 0]
//   · 入射针 P₁、P₂ 在 z > 0 一侧，出射针 P₃、P₄ 在 z < −h 一侧
//   · 入射光线：过 P₁、P₂ 的直线，与上表面交于 A；出射光线：过 P₃、P₄ 的直线，与下表面交于 B
//   · 折射角由 A、B 两点确定：r = arctan(|xB − xA| / h)
//   · 折射率由插针位置算出：n₂/n₁ = sin i / sin r（与真实实验一致，不直接读理论值）
//   · 同时给出理论出射光（按设定的 n 计算）用于比较与"对准"判断
// ============================================================================

/** 状态量布局（Float64Array） */
export const S = {
  X1: 0, // 入射针 P₁
  Z1: 1,
  X2: 2, // 入射针 P₂
  Z2: 3,
  X3: 4, // 出射针 P₃
  Z3: 5,
  X4: 6, // 出射针 P₄
  Z4: 7,
  XA: 8, // 入射点 A 的 x
  XB: 9, // 出射点 B 的 x
  I: 10, // 入射角 (rad)
  R: 11, // 折射角 (rad)，由插针位置算出
  NM: 12, // 实测折射率 n₂/n₁
  SHIFT: 13, // 侧移 (m)
  PAR: 14, // 出射光与入射光的夹角 (rad)
  ALIGN: 15, // 出射针与理论出射光的夹角 (rad)
  XBT: 16, // 理论出射点 x
  T: 17,
  N: 18,
};

/** 折射定律：n₁ sin i = n₂ sin r */
export function snell(n1, n2, i) {
  const s = (n1 / n2) * Math.sin(i);
  if (Math.abs(s) > 1) return NaN; // 全反射
  return Math.asin(s);
}

/** 侧移：d = h·sin(i − r)/cos r */
export function lateralShift(h, i, r) {
  return (h * Math.sin(i - r)) / Math.cos(r);
}

/** 过 (xa, za)、(xb, zb) 的直线与水平线 z = z0 的交点 x */
function crossAt(xa, za, xb, zb, z0) {
  const dz = zb - za;
  if (Math.abs(dz) < 1e-9) return NaN;
  return xa + ((xb - xa) * (z0 - za)) / dz;
}

/** 两个二维矢量的夹角 (rad) */
function angleBetween(ax, az, bx, bz) {
  const c = (ax * bx + az * bz) / (Math.hypot(ax, az) * Math.hypot(bx, bz));
  return Math.acos(Math.max(-1, Math.min(1, c)));
}

/**
 * 由插针位置计算全部观测量。
 *   p: { n, n1, h, L }
 *   s: 状态量（读写 X1..Z4，其余为输出）
 */
export function measure(s, p) {
  const h = p.h;
  // 入射光线与上表面 z = 0 的交点、出射光线与下表面 z = −h 的交点
  const xa = crossAt(s[S.X1], s[S.Z1], s[S.X2], s[S.Z2], 0);
  const xb = crossAt(s[S.X3], s[S.Z3], s[S.X4], s[S.Z4], -h);
  s[S.XA] = xa;
  s[S.XB] = xb;
  // 传播方向：入射 P₂ → P₁，出射 P₃ → P₄
  const vix = s[S.X1] - s[S.X2];
  const viz = s[S.Z1] - s[S.Z2];
  const vox = s[S.X4] - s[S.X3];
  const voz = s[S.Z4] - s[S.Z3];
  // 入射角：入射光线与法线的夹角；折射角：A → B 连线与法线的夹角
  const i = Math.atan2(Math.abs(vix), Math.abs(viz));
  const r = Math.atan2(Math.abs(xb - xa), h);
  s[S.I] = i;
  s[S.R] = r;
  s[S.NM] = Math.sin(r) > 1e-9 ? Math.sin(i) / Math.sin(r) : NaN;
  // 理论出射点（按设定折射率）与侧移
  const rT = snell(p.n1, p.n, i);
  const sx = Math.sign(vix) || 1;
  const xbT = Number.isFinite(rT) ? xa + sx * h * Math.tan(rT) : NaN;
  s[S.XBT] = xbT;
  s[S.SHIFT] = Number.isFinite(rT) ? lateralShift(h, i, rT) : NaN;
  // 出射光与入射光的夹角（理想情况为 0：出射光平行于入射光）
  s[S.PAR] = angleBetween(vix, viz, vox, voz);
  // 对准误差：从 P₄ 观察，P₃ 与理论出射光（过理论出射点、方向同入射光）的夹角
  if (Number.isFinite(xbT) && Math.abs(viz) > 1e-9) {
    const xTh3 = xbT + (vix / viz) * (s[S.Z3] + h);
    s[S.ALIGN] = angleBetween(s[S.X3] - s[S.X4], s[S.Z3] - s[S.Z4], xTh3 - s[S.X4], s[S.Z3] - s[S.Z4]);
  } else s[S.ALIGN] = NaN;
  return s;
}

/** 初始化：把四根针摆在理论出射光上（默认对准），入射角取 ang */
export function initRefract(s, p, ang = 0.7) {
  s.fill(0);
  const h = p.h;
  const xa = 0;
  const r = snell(p.n1, p.n, ang);
  const xb = xa + h * Math.tan(r);
  const t = Math.tan(ang);
  // 入射针：从 A 沿入射方向（朝 +z）走 0.05 m、0.11 m
  s[S.X1] = xa - 0.05 * t;
  s[S.Z1] = 0.05;
  s[S.X2] = xa - 0.11 * t;
  s[S.Z2] = 0.11;
  // 出射针：从 B 沿出射方向（朝 −z）走 0.05 m、0.11 m
  s[S.X3] = xb + 0.05 * t;
  s[S.Z3] = -h - 0.05;
  s[S.X4] = xb + 0.11 * t;
  s[S.Z4] = -h - 0.11;
  measure(s, p);
}

/** 把出射针 P₃、P₄ 摆到理论出射光上（"自动对准"） */
export function alignPins(s, p) {
  const h = p.h;
  const i = s[S.I];
  const xa = s[S.XA];
  const r = snell(p.n1, p.n, i);
  if (!Number.isFinite(r)) return false;
  const sx = Math.sign(s[S.X1] - s[S.X2]) || 1;
  const xb = xa + sx * h * Math.tan(r);
  const t = Math.tan(i) * sx;
  s[S.X3] = xb + 0.05 * t;
  s[S.Z3] = -h - 0.05;
  s[S.X4] = xb + 0.11 * t;
  s[S.Z4] = -h - 0.11;
  measure(s, p);
  return true;
}

/** 推进一个物理步（静态实验：只重算观测量与时间） */
export function stepRefract(s, p, h) {
  if (!(h > 0)) return;
  s[S.T] += h;
  measure(s, p);
}
