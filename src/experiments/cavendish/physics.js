// ============================================================================
// 卡文迪许扭秤：扭摆动力学 + 在线测量 + 引力常量 G 的反演
//
// 几何（俯视，悬丝在原点，角度逆时针为正）：
//   · 横梁半长 d，两端各有一个质量 m 的小铅球，位置 ±d·(cosθ, sinθ)
//   · 转台上对称放着两个质量 M 的大铅球，位于半径 R = √(d² + r²) 的圆周上，
//     方位角为 φ 与 φ + π；r 是"近位"时大球与小球的心距
//   · 大球 A 与小球 1 的心距 |Δ|² = R² + d² − 2Rd·cos(φ − θ)
//   · 引力矩（精确，含摆角对心距的影响）：
//       τ_g(θ) = 2·G·M·m·d·R·sin(φ − θ) / |Δ|³
//     当 φ = φ₀ = atan2(r, d)、θ ≈ 0 时 R·sinφ₀ = r、|Δ| = r，
//     退化为教材公式 τ_g = 2·G·M·m·d / r²
// 运动方程：I·θ̈ + b·θ̇ + κ·θ = τ_g(θ)，I = 2md² + m_梁d²/3，κ = 4π²I/T₀²
// 全部 SI 单位，纯 JS（不依赖 three / DOM）
// ============================================================================
import { G_GRAV } from '../../physics/em.js';

export { G_GRAV };
export const R_EARTH = 6.371e6; // 地球平均半径 (m)
export const G_EARTH = 9.81; // 地表重力加速度 (m/s²)
export const M_EARTH_REF = 5.972e24; // 地球质量参考值 (kg)

/** 状态量布局（全部为 Float64Array 下标） */
export const S = {
  th: 0, // 摆角 θ (rad)
  om: 1, // 角速度 ω (rad/s)
  tPhys: 2, // 物理时间 (s)
  tp1: 3, // 最近一次转折点时刻 (s)
  tp2: 4, // 上一次转折点时刻 (s)
  th1: 5, // 最近一次转折点摆角 (rad)
  th2: 6, // 上一次转折点摆角 (rad)
  n: 7, // 已记录的转折点个数
  T: 8, // 实测周期 (s)
  eq: 9, // 实测平衡位置 (rad)
  eq0: 10, // 换边前的平衡位置 (rad)
  G: 11, // 测得的 G (m³·kg⁻¹·s⁻²)
  E0: 12, // 初始机械能 (J)
  rRef: 13, // 平方反比检验的参考球心距 (m)
  thRef: 14, // 平方反比检验的参考偏转角 (rad)
  stage: 15, // 任务阶段：0 未换边 / 1 已换边等待新测量 / 2 换边后测量完成
};
export const STATE_SIZE = 16;

/** 物理参数（phi 为弧度） */
export function makeParams(o = {}) {
  const p = { M: 15, m: 0.25, d: 0.06, r: 0.16, T0: 120, b: 0, phi: 0, L: 0.55, G: G_GRAV, mBeam: 0.05, ...o };
  return refresh(p);
}

/** 转动惯量：两端小球 + 细杆横梁（绕中心） */
export function inertia(p) {
  return 2 * p.m * p.d * p.d + (p.mBeam * p.d * p.d) / 3;
}

/** 扭丝扭转系数 κ = 4π²I/T₀² */
export function kappa(p) {
  return (4 * Math.PI * Math.PI * inertia(p)) / (p.T0 * p.T0);
}

/** 转台半径（大球到悬丝轴线的距离） */
export function armRadius(p) {
  return Math.hypot(p.d, p.r);
}

/** "近位"方位角 φ₀ = atan2(r, d)：此时大球与小球心距恰为 r */
export function phiNear(p) {
  return Math.atan2(p.r, p.d);
}

/** 刷新派生量（改参数后调用） */
export function refresh(p) {
  p.I = inertia(p);
  p.kappa = kappa(p);
  p.R = armRadius(p);
  return p;
}

/** 大球与小球的心距 |Δ|（随摆角变化） */
export function separation(th, p) {
  const R = armRadius(p);
  const a = p.phi - th;
  return Math.sqrt(Math.max(1e-12, R * R + p.d * p.d - 2 * R * p.d * Math.cos(a)));
}

/** 引力矩 τ_g(θ)（N·m） */
export function torque(th, p) {
  const R = armRadius(p);
  const a = p.phi - th;
  const D2 = Math.max(1e-12, R * R + p.d * p.d - 2 * R * p.d * Math.cos(a));
  return (2 * p.G * p.M * p.m * p.d * R * Math.sin(a)) / (D2 * Math.sqrt(D2));
}

/** 小球所受引力大小 F = G·M·m/|Δ|²（N） */
export function force(th, p) {
  const D = separation(th, p);
  return (p.G * p.M * p.m) / (D * D);
}

/** 状态导数：out = [θ̇, ω̇] */
export function deriv(s, p, out, o = 0) {
  const th = s[o];
  const om = s[o + 1];
  out[0] = om;
  out[1] = (torque(th, p) - p.b * om - p.kappa * th) / p.I;
}

const _k1 = new Float64Array(2);
const _k2 = new Float64Array(2);
const _k3 = new Float64Array(2);
const _k4 = new Float64Array(2);
const _t = new Float64Array(2);

/** 经典四阶龙格-库塔法推进一个固定步长 h（物理时间） */
export function rk4(s, o, h, p) {
  deriv(s, p, _k1, o);
  for (let i = 0; i < 2; i++) _t[i] = s[o + i] + 0.5 * h * _k1[i];
  deriv(_t, p, _k2, 0);
  for (let i = 0; i < 2; i++) _t[i] = s[o + i] + 0.5 * h * _k2[i];
  deriv(_t, p, _k3, 0);
  for (let i = 0; i < 2; i++) _t[i] = s[o + i] + h * _k3[i];
  deriv(_t, p, _k4, 0);
  const h6 = h / 6;
  for (let i = 0; i < 2; i++) s[o + i] += h6 * (_k1[i] + 2 * _k2[i] + 2 * _k3[i] + _k4[i]);
}

/** 动能 T = ½Iω² */
export function kinetic(s, p) {
  return 0.5 * p.I * s[S.om] * s[S.om];
}

/** 势能 U = ½κθ² − 2GMm/|Δ|（扭丝 + 大小球引力势） */
export function potential(s, p) {
  const th = s[S.th];
  return 0.5 * p.kappa * th * th - (2 * p.G * p.M * p.m) / separation(th, p);
}

export function energy(s, p) {
  return kinetic(s, p) + potential(s, p);
}

/** 无阻尼周期 T = 2π√(I/κ) */
export function period(p) {
  return 2 * Math.PI * Math.sqrt(p.I / p.kappa);
}

/** 阻尼周期 T_d = 2π/√(κ/I − (b/2I)²) */
export function dampedPeriod(p) {
  const w2 = p.kappa / p.I - (p.b / (2 * p.I)) ** 2;
  return w2 > 0 ? (2 * Math.PI) / Math.sqrt(w2) : Infinity;
}

/** 振幅衰减时间常数 τ_d = 2I/b */
export function decayTime(p) {
  return p.b > 0 ? (2 * p.I) / p.b : Infinity;
}

/** 平衡偏转角 θ_s：解 κ·θ = τ_g(θ)（牛顿迭代，精确到机器精度） */
export function equilibrium(p, guess = 0) {
  let th = guess;
  const h = 1e-9;
  for (let i = 0; i < 60; i++) {
    const f = p.kappa * th - torque(th, p);
    const df = p.kappa - (torque(th + h, p) - torque(th - h, p)) / (2 * h);
    const d = f / df;
    th -= d;
    if (Math.abs(d) < 1e-17) break;
  }
  return th;
}

/**
 * 由实测周期 T 与平衡偏转角 θ_s 反推 G（自洽于上面的精确几何）：
 *   κ = 4π²I/T²，κ·θ_s = 2·G·M·m·d·R·sin(φ−θ_s)/|Δ(θ_s)|³
 */
export function invertG(T, ths, p) {
  if (!(T > 0) || !isFinite(ths)) return NaN;
  const k = (4 * Math.PI * Math.PI * p.I) / (T * T);
  const R = armRadius(p);
  const a = p.phi - ths;
  const sn = Math.sin(a);
  if (Math.abs(sn) < 1e-9) return NaN;
  const D2 = R * R + p.d * p.d - 2 * R * p.d * Math.cos(a);
  return (k * ths * D2 * Math.sqrt(D2)) / (2 * p.M * p.m * p.d * R * sn);
}

/** 地球质量 M_⊕ = g·R_⊕²/G */
export function earthMass(G) {
  return (G_EARTH * R_EARTH * R_EARTH) / G;
}

/** 光学杠杆：光斑位移 x = 2·L·θ */
export function spotX(th, L) {
  return 2 * L * th;
}

/** 清空在线测量记录（换边 / 改参数后调用） */
export function clearMeasure(s) {
  s[S.tp1] = 0;
  s[S.tp2] = 0;
  s[S.th1] = 0;
  s[S.th2] = 0;
  s[S.n] = 0;
  s[S.T] = 0;
  s[S.eq] = 0;
  s[S.G] = 0;
}

/** 推进一个物理步长 h，并做在线测量（记录角速度过零的转折点） */
export function step(s, h, p) {
  const th0 = s[S.th];
  const om0 = s[S.om];
  rk4(s, 0, h, p);
  s[S.tPhys] += h;
  const om1 = s[S.om];
  if (om0 !== 0 && om1 !== 0 && om0 > 0 !== om1 > 0) {
    const f = om0 / (om0 - om1); // 线性插值求过零时刻
    const t = s[S.tPhys] - h * (1 - f);
    const th = th0 + (s[S.th] - th0) * f;
    s[S.tp2] = s[S.tp1];
    s[S.th2] = s[S.th1];
    s[S.tp1] = t;
    s[S.th1] = th;
    s[S.n] += 1;
    if (s[S.n] >= 2) {
      const dT = s[S.tp1] - s[S.tp2]; // 相邻转折点间隔 = T/2
      if (dT > 0) {
        s[S.T] = 2 * dT;
        s[S.eq] = 0.5 * (s[S.th1] + s[S.th2]); // 两端转折点中点 = 平衡位置
        const G = invertG(s[S.T], s[S.eq], p);
        s[S.G] = isFinite(G) && G > 0 ? G : 0;
      }
    }
  }
}

/** 读取在线测量结果；数据不足（少于 2 个转折点）时返回 null */
export function measure(s, p) {
  if (!(s[S.n] >= 2) || !(s[S.T] > 0) || !(s[S.G] > 0)) return null;
  return { T: s[S.T], theta_s: s[S.eq], G: s[S.G], M_earth: earthMass(s[S.G]), n: s[S.n] };
}
