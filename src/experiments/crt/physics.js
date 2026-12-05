// ============================================================================
// 阴极射线管（示波管）物理内核：电子枪、静电偏转板、荧光屏
//   电子经加速电压 U_a 获得速度 v = √(2eU_a/m)，进入偏转板后在匀强电场中做抛体运动，
//   离开偏转板后沿切线匀速飞到荧光屏。竖直、水平两对偏转板互不影响（电场均垂直于电子速度）。
// ============================================================================
import { QE, ME } from '../../physics/em.js';

export { QE, ME };

export const GEOM = {
  zGun: 0, // 阴极
  zAnode: 0.05, // 加速阳极
  zY0: 0.085, // 竖直偏转板入口
  zY1: 0.13, // 竖直偏转板出口
  dY: 0.012, // 竖直偏转板间距
  zX0: 0.145, // 水平偏转板入口
  zX1: 0.2181, // 水平偏转板出口（板更长，使两对偏转板的灵敏度相同）
  dX: 0.012, // 水平偏转板间距
  zScreen: 0.3, // 荧光屏
  rScreen: 0.05, // 荧光屏半径
};

/** 电子经加速电压 U_a 后的速度 v = √(2eU_a/m) */
export function electronSpeed(Ua) {
  return Math.sqrt((2 * QE * Ua) / ME);
}

/** 电子动能 E = e·U_a */
export function beamEnergy(Ua) {
  return QE * Ua;
}

/** 偏转板内电子的加速度大小 a = eU/(m·d) */
export function plateAccel(U, d) {
  return (QE * U) / (ME * d);
}

/**
 * 偏转灵敏度 S = y/U_d = l·(l/2 + D)/(2·U_a·d)
 *   l：偏转板长度；D：偏转板出口到荧光屏的距离
 */
export function sensitivity(Ua, l, D, d) {
  return (l * (l / 2 + D)) / (2 * Ua * d);
}

/** 屏上光点位置与电子束状态（给定两对偏转板的电压） */
export function spot(Ua, Uy, Ux) {
  const G = GEOM;
  const v = electronSpeed(Ua);
  const aY = plateAccel(Uy, G.dY);
  const aX = plateAccel(Ux, G.dX);
  const tY = (G.zY1 - G.zY0) / v;
  const tX = (G.zX1 - G.zX0) / v;
  const yExit = 0.5 * aY * tY * tY;
  const vy = aY * tY;
  const xExit = 0.5 * aX * tX * tX;
  const vx = aX * tX;
  const y = yExit + vy * ((G.zScreen - G.zY1) / v);
  const x = xExit + vx * ((G.zScreen - G.zX1) / v);
  const blockedY = Math.abs(yExit) > G.dY / 2;
  const blockedX = Math.abs(xExit) > G.dX / 2;
  return {
    x,
    y,
    xExit,
    yExit,
    vx,
    vy,
    v,
    blockedY,
    blockedX,
    blocked: blockedY || blockedX,
    onScreen: Math.hypot(x, y) <= G.rScreen,
  };
}

/** 电子束在 z 处的横向位置（分段解析解） */
export function beamPoint(Ua, Uy, Ux, z, out = { x: 0, y: 0 }) {
  const G = GEOM;
  const v = electronSpeed(Ua);
  let y = 0;
  let x = 0;
  if (z > G.zY0) {
    const aY = plateAccel(Uy, G.dY);
    const tY = (G.zY1 - G.zY0) / v;
    const u = (Math.min(z, G.zY1) - G.zY0) / v;
    y = 0.5 * aY * u * u;
    if (z > G.zY1) y += aY * tY * ((z - G.zY1) / v);
  }
  if (z > G.zX0) {
    const aX = plateAccel(Ux, G.dX);
    const tX = (G.zX1 - G.zX0) / v;
    const u = (Math.min(z, G.zX1) - G.zX0) / v;
    x = 0.5 * aX * u * u;
    if (z > G.zX1) x += aX * tX * ((z - G.zX1) / v);
  }
  out.x = x;
  out.y = y;
  return out;
}

/** 电子束轨迹（沿 z 等距采样），返回 Float64Array(x, y, z) */
export function beamPath(Ua, Uy, Ux, n = 40) {
  const G = GEOM;
  const pts = new Float64Array((n + 1) * 3);
  const p = { x: 0, y: 0 };
  for (let i = 0; i <= n; i++) {
    const z = (G.zScreen * i) / n;
    beamPoint(Ua, Uy, Ux, z, p);
    pts[i * 3] = p.x;
    pts[i * 3 + 1] = p.y;
    pts[i * 3 + 2] = z;
  }
  return pts;
}

/** 信号源：U(t) = dc + amp·sin(2π·f·t + φ) */
export function signal(dc, amp, f, t, phase = 0) {
  return dc + amp * Math.sin(2 * Math.PI * f * t + phase);
}

/** 由 (U_y, y) 数据点拟合偏转灵敏度（过原点最小二乘） */
export function fitSensitivity(points) {
  if (points.length < 2) return null;
  let suu = 0;
  let suy = 0;
  for (const p of points) {
    suu += p.U * p.U;
    suy += p.U * p.y;
  }
  if (!(suu > 0)) return null;
  const k = suy / suu;
  let ssr = 0;
  let sst = 0;
  let mean = 0;
  for (const p of points) mean += p.y;
  mean /= points.length;
  for (const p of points) {
    ssr += (p.y - k * p.U) ** 2;
    sst += (p.y - mean) ** 2;
  }
  return { k, r2: sst > 0 ? 1 - ssr / sst : 1, n: points.length };
}
