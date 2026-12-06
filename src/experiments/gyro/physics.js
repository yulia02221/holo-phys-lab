// ============================================================================
// 陀螺进动仪 · 物理内核（纯 JS，SI 单位，不依赖 three / DOM）
//   · 重对称陀螺（转子 + 杆，支点固定在杆的一端），用欧拉角 (θ 章动, φ 进动, ψ 自转) 描述
//   · 拉格朗日量：L = ½I(θ'² + φ'²sin²θ) + ½I₃(ψ' + φ'cosθ)² − m·g·l·cosθ
//   · 两个守恒量：p_ψ = I₃ω₃（自转角动量）、p_φ = Iφ'sin²θ + I₃ω₃cosθ（竖直分量）
//   · θ 的运动方程：I·θ'' = I·φ'²·sinθcosθ − p_ψ·φ'·sinθ + m·g·l·sinθ
//   · 慢进动近似：Ω ≈ m·g·l/(I₃·ω₃)；章动角频率：ω_n ≈ I₃ω₃/I
// ============================================================================

/** 状态量布局（Float64Array） */
export const S = {
  TH: 0, // 章动角 θ：对称轴与竖直方向的夹角 (rad)
  THD: 1, // θ' (rad/s)
  PHI: 2, // 进动角 φ (rad)
  PSI: 3, // 自转角 ψ (rad)
  PPHI: 4, // 角动量竖直分量 p_φ
  PPSI: 5, // 自转角动量 p_ψ = I₃·ω₃
  T: 6, // 仿真时间 (s)
  E: 7, // 机械能 (J)
  PHID: 8, // 瞬时进动角速度 φ' (rad/s)
  OMEGA: 9, // 自释放以来的平均进动角速度 (rad/s)
  THMIN: 10, // 本次运行中 θ 的最小值
  THMAX: 11, // 本次运行中 θ 的最大值
  SPIN: 12, // 当前自转角速度 ω₃ (rad/s)
  NUTT: 13, // 最近一次章动周期 (s)
  E0: 14, // 初始机械能 (J)
  L: 15, // 角动量大小 |L| (kg·m²/s)
  TMAX: 16, // 上一次到达 θ 最大值的时刻（测章动周期用）
  PHI0: 17, // 释放时的进动角
  N: 18,
};

/** 转动惯量：转子为质量 m、半径 R 的圆盘，支点到转子中心距离为 l */
export function inertia(p) {
  const I3 = 0.5 * p.m * p.R * p.R; // 绕对称轴
  const I = 0.25 * p.m * p.R * p.R + p.m * p.l * p.l; // 绕支点的横向轴
  return { I3, I };
}

/** 慢进动近似 Ω = m·g·l/(I₃·ω₃) */
export function slowPrecession(p, spin) {
  const { I3 } = inertia(p);
  return (p.m * p.g * p.l) / (I3 * Math.max(1e-9, spin));
}

/**
 * 匀速进动（无章动）的精确解：θ'' = 0 ⇒ I·φ'²·cosθ − p_ψ·φ' + m·g·l = 0
 * 返回 [慢根, 快根]；高速自转时慢根 ≈ m·g·l/(I₃ω₃)
 */
export function steadyRates(p, spin, th) {
  const { I3, I } = inertia(p);
  const ppsi = I3 * spin;
  const c = Math.cos(th);
  if (Math.abs(c) < 1e-9) return [NaN, NaN];
  const disc = ppsi * ppsi - 4 * I * p.m * p.g * p.l * c;
  if (disc < 0) return [NaN, NaN];
  const sq = Math.sqrt(disc);
  const a = (ppsi - sq) / (2 * I * c);
  const b = (ppsi + sq) / (2 * I * c);
  return a < b ? [a, b] : [b, a];
}

/** 章动角频率 ω_n ≈ I₃ω₃/I */
export function nutationRate(p, spin) {
  const { I3, I } = inertia(p);
  return (I3 * spin) / I;
}

/** 机械能 E = ½I(θ'² + φ'²sin²θ) + ½I₃ω₃² + m·g·l·cosθ */
export function energy(s, p) {
  const { I3, I } = inertia(p);
  const sn = Math.sin(s[S.TH]);
  return 0.5 * I * (s[S.THD] * s[S.THD] + s[S.PHID] * s[S.PHID] * sn * sn) + 0.5 * I3 * s[S.SPIN] * s[S.SPIN] + p.m * p.g * p.l * Math.cos(s[S.TH]);
}

/** 角动量大小 |L|² = I²θ'² + (p_φ² + p_ψ² − 2p_φp_ψcosθ)/sin²θ */
export function angMom(s, p) {
  const { I } = inertia(p);
  const sn = Math.sin(s[S.TH]);
  const s2 = Math.max(1e-9, sn * sn);
  const l2 = I * I * s[S.THD] * s[S.THD] + (s[S.PPHI] * s[S.PPHI] + s[S.PPSI] * s[S.PPSI] - 2 * s[S.PPHI] * s[S.PPSI] * Math.cos(s[S.TH])) / s2;
  return Math.sqrt(Math.max(0, l2));
}

function phidOf(th, I, pphi, ppsi) {
  const sn = Math.sin(th);
  const s2 = Math.max(1e-8, sn * sn);
  return (pphi - ppsi * Math.cos(th)) / (I * s2);
}

function accOf(th, p, I, pphi, ppsi) {
  const sn = Math.sin(th);
  const cs = Math.cos(th);
  const phid = phidOf(th, I, pphi, ppsi);
  return (I * phid * phid * sn * cs - ppsi * phid * sn + p.m * p.g * p.l * sn) / I;
}

/** 初始化：对称轴与竖直方向夹角 tilt，自转角速度 spin，初始进动角速度 prec0 */
export function initTop(s, p) {
  const { I3, I } = inertia(p);
  s.fill(0);
  s[S.TH] = p.tilt;
  s[S.THD] = 0;
  s[S.SPIN] = p.spin;
  s[S.PPSI] = I3 * p.spin;
  const sn = Math.sin(p.tilt);
  s[S.PPHI] = I * p.prec0 * sn * sn + s[S.PPSI] * Math.cos(p.tilt);
  s[S.PHID] = p.prec0;
  s[S.THMIN] = p.tilt;
  s[S.THMAX] = p.tilt;
  s[S.TMAX] = -1;
  s[S.E] = energy(s, p);
  s[S.E0] = s[S.E];
  s[S.L] = angMom(s, p);
}

/** 拖拽：把对称轴直接摆到 th 角并停住（相当于重新释放） */
export function setTilt(s, p, th) {
  const { I3, I } = inertia(p);
  s.fill(0);
  s[S.TH] = th;
  s[S.SPIN] = p.spin;
  s[S.PPSI] = I3 * p.spin;
  s[S.PPHI] = I * p.prec0 * Math.sin(th) ** 2 + s[S.PPSI] * Math.cos(th);
  s[S.PHID] = p.prec0;
  s[S.THMIN] = th;
  s[S.THMAX] = th;
  s[S.TMAX] = -1;
  s[S.E] = energy(s, p);
  s[S.E0] = s[S.E];
  s[S.L] = angMom(s, p);
}

/**
 * 推进一个物理步。
 *   p: { m, R, l, g, fric, tilt, spin, prec0 }
 *   返回 true 表示本步内到达了一次章动最高点
 */
export function stepTop(s, p, h) {
  if (!(h > 0)) return false;
  const { I3, I } = inertia(p);
  const pphi = s[S.PPHI];
  const ppsi = s[S.PPSI];
  const th0 = s[S.TH];
  const thd0 = s[S.THD];
  // —— RK4 推进 (θ, θ') ——
  const k1x = thd0;
  const k1v = accOf(th0, p, I, pphi, ppsi);
  const k2x = thd0 + 0.5 * h * k1v;
  const k2v = accOf(th0 + 0.5 * h * k1x, p, I, pphi, ppsi);
  const k3x = thd0 + 0.5 * h * k2v;
  const k3v = accOf(th0 + 0.5 * h * k2x, p, I, pphi, ppsi);
  const k4x = thd0 + h * k3v;
  const k4v = accOf(th0 + h * k3x, p, I, pphi, ppsi);
  const th1 = th0 + (h / 6) * (k1x + 2 * k2x + 2 * k3x + k4x);
  const thd1 = thd0 + (h / 6) * (k1v + 2 * k2v + 2 * k3v + k4v);
  // —— 进动角与自转角（用步内平均角速度）——
  const phid0 = phidOf(th0, I, pphi, ppsi);
  const phid1 = phidOf(th1, I, pphi, ppsi);
  const phidM = 0.5 * (phid0 + phid1);
  const thM = 0.5 * (th0 + th1);
  s[S.PHI] += phidM * h;
  s[S.PSI] += (s[S.SPIN] - phidM * Math.cos(thM)) * h;
  s[S.TH] = th1;
  s[S.THD] = thd1;
  s[S.PHID] = phid1;
  s[S.T] += h;
  // —— 摩擦：自转角动量按 e^(−fric·t) 衰减，摩擦力矩的竖直分量同时改变 p_φ ——
  if (p.fric > 0) {
    const k = Math.exp(-p.fric * h);
    s[S.PPSI] = ppsi * k;
    s[S.PPHI] = pphi - p.fric * ppsi * Math.cos(thM) * h;
    s[S.SPIN] = s[S.PPSI] / I3;
  }
  // —— 观测量 ——
  if (th1 < s[S.THMIN]) s[S.THMIN] = th1;
  if (th1 > s[S.THMAX]) s[S.THMAX] = th1;
  let peak = false;
  if (thd0 > 0 && thd1 <= 0) {
    if (s[S.TMAX] >= 0) s[S.NUTT] = s[S.T] - s[S.TMAX];
    s[S.TMAX] = s[S.T];
    peak = true;
  }
  s[S.OMEGA] = s[S.T] > 1e-6 ? (s[S.PHI] - s[S.PHI0]) / s[S.T] : s[S.PHID];
  s[S.E] = energy(s, p);
  s[S.L] = angMom(s, p);
  return peak;
}
