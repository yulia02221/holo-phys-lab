// ============================================================================
// 双摆动力学（质点摆球 + 无质量刚性摆杆）
//   状态 s = [θ₁, θ₂, ω₁, ω₂]，角度从竖直向下方向量起，逆时针为正
//   运动方程由拉格朗日量 L = T − V 导出，用经典 RK4 积分
// ============================================================================

export function makeParams(o = {}) {
  return { m1: 1, m2: 1, L1: 0.32, L2: 0.32, g: 9.81, damp: 0, ...o };
}

/** 状态导数：out = [θ̇₁, θ̇₂, ω̇₁, ω̇₂]；o 为状态数组中的偏移 */
export function deriv(s, p, out, o = 0) {
  const th1 = s[o];
  const th2 = s[o + 1];
  const w1 = s[o + 2];
  const w2 = s[o + 3];
  const { m1, m2, L1, L2, g, damp } = p;
  const d = th1 - th2;
  const sinD = Math.sin(d);
  const cosD = Math.cos(d);
  const den = 2 * m1 + m2 - m2 * Math.cos(2 * d);
  const a1 =
    (-g * (2 * m1 + m2) * Math.sin(th1) - m2 * g * Math.sin(th1 - 2 * th2) - 2 * sinD * m2 * (w2 * w2 * L2 + w1 * w1 * L1 * cosD)) /
    (L1 * den);
  const a2 = (2 * sinD * (w1 * w1 * L1 * (m1 + m2) + g * (m1 + m2) * Math.cos(th1) + w2 * w2 * L2 * m2 * cosD)) / (L2 * den);
  out[0] = w1;
  out[1] = w2;
  out[2] = a1 - damp * w1;
  out[3] = a2 - damp * w2;
}

const _k1 = new Float64Array(4);
const _k2 = new Float64Array(4);
const _k3 = new Float64Array(4);
const _k4 = new Float64Array(4);
const _t = new Float64Array(4);

/** 经典四阶龙格-库塔法推进一个固定步长 h */
export function rk4(s, o, h, p) {
  deriv(s, p, _k1, o);
  for (let i = 0; i < 4; i++) _t[i] = s[o + i] + 0.5 * h * _k1[i];
  deriv(_t, p, _k2, 0);
  for (let i = 0; i < 4; i++) _t[i] = s[o + i] + 0.5 * h * _k2[i];
  deriv(_t, p, _k3, 0);
  for (let i = 0; i < 4; i++) _t[i] = s[o + i] + h * _k3[i];
  deriv(_t, p, _k4, 0);
  const h6 = h / 6;
  for (let i = 0; i < 4; i++) s[o + i] += h6 * (_k1[i] + 2 * _k2[i] + 2 * _k3[i] + _k4[i]);
}

export function kinetic(s, p, o = 0) {
  const th1 = s[o];
  const th2 = s[o + 1];
  const w1 = s[o + 2];
  const w2 = s[o + 3];
  const { m1, m2, L1, L2 } = p;
  return 0.5 * m1 * L1 * L1 * w1 * w1 + 0.5 * m2 * (L1 * L1 * w1 * w1 + L2 * L2 * w2 * w2 + 2 * L1 * L2 * w1 * w2 * Math.cos(th1 - th2));
}

export function potential(s, p, o = 0) {
  const { m1, m2, L1, L2, g } = p;
  return -(m1 + m2) * g * L1 * Math.cos(s[o]) - m2 * g * L2 * Math.cos(s[o + 1]);
}

export function energy(s, p, o = 0) {
  return kinetic(s, p, o) + potential(s, p, o);
}

/** 摆球位置（以悬点为原点，y 向上） */
export function positions(s, p, o = 0, out = {}) {
  const x1 = p.L1 * Math.sin(s[o]);
  const y1 = -p.L1 * Math.cos(s[o]);
  out.x1 = x1;
  out.y1 = y1;
  out.x2 = x1 + p.L2 * Math.sin(s[o + 1]);
  out.y2 = y1 - p.L2 * Math.cos(s[o + 1]);
  return out;
}

/** 下摆球速度（m/s） */
export function velocity2(s, p, o = 0, out = {}) {
  const w1 = s[o + 2];
  const w2 = s[o + 3];
  out.vx = p.L1 * w1 * Math.cos(s[o]) + p.L2 * w2 * Math.cos(s[o + 1]);
  out.vy = p.L1 * w1 * Math.sin(s[o]) + p.L2 * w2 * Math.sin(s[o + 1]);
  return out;
}

/** 绕悬点的角动量（g = 0 时守恒） */
export function angularMomentum(s, p, o = 0) {
  const { m1, m2, L1, L2 } = p;
  const th1 = s[o];
  const th2 = s[o + 1];
  const w1 = s[o + 2];
  const w2 = s[o + 3];
  return m1 * L1 * L1 * w1 + m2 * (L1 * L1 * w1 + L2 * L2 * w2 + L1 * L2 * (w1 + w2) * Math.cos(th1 - th2));
}
