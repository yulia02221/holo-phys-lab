// ============================================================================
// 傅科摆物理内核（纯 JS，SI 单位，不依赖 three / DOM）
//   · 小摆角下摆锤在水平面内的运动（含科里奥利力）：
//       x″ = −(g/L)·x + 2Ω·sinφ·y′，  y″ = −(g/L)·y − 2Ω·sinφ·x′
//     坐标：x 向东、y 向北、z 竖直向上；Ω 沿竖直方向的分量为 Ω·sinφ
//   · 精确解：令 z = x + iy、Ω_s = k·Ω·sinφ，则 z″ + 2iΩ_s z′ + ω₀² z = 0，
//       z(t) = e^{−iΩ_s t}·(A·e^{iωt} + B·e^{−iωt})，  ω = √(ω₀² + Ω_s²)
//     → 摆动平面以角速度 Ω_s 匀速转动（北半球顺时针、南半球逆时针），
//       轨迹是不断进动的椭圆，在地面留下玫瑰线
//   · 数值积分：固定步长 RK4；进动角速度由"极值点方位角"的最小二乘直线拟合实测
//   · "自转加速倍率 k"只放大科里奥利项（相当于把地球自转加快 k 倍），
//     摆本身的周期保持真实速度：实测进动率 ÷ k = Ω·sinφ
// ============================================================================

export const OMEGA_EARTH = 7.2921e-5; // 地球自转角速度 (rad/s)
export const G0 = 9.80665; // 标准重力加速度 (m/s²)
export const DEG = Math.PI / 180;
export const HOUR = 3600;
export const SIDEREAL_DAY = (2 * Math.PI) / OMEGA_EARTH; // 恒星日 ≈ 86164 s ≈ 23.93 h

const TAU = Math.PI * 2;

function wrapPi(a) {
  a = (a + Math.PI) % TAU;
  if (a <= 0) a += TAU;
  return a - Math.PI;
}

/** 把角度差折到 [−π/2, π/2)：摆动平面只有"方向"没有"指向"，故以 π 为周期 */
function wrapHalfPi(d) {
  d = (d + Math.PI / 2) % Math.PI;
  if (d < 0) d += Math.PI;
  return d - Math.PI / 2;
}

// ---------------------------------------------------------------------------
// 基本关系
// ---------------------------------------------------------------------------
/**
 * 摆动平面进动角速度 ω_p = k·Ω·sinφ (rad/s)
 * 符号约定：罗盘方位角（北 = 0，东 = π/2，顺时针为正）。
 * 北半球（φ > 0）为正 → 顺时针；南半球为负 → 逆时针；赤道为 0。
 */
export function precessionRate(latDeg, k = 1) {
  return k * OMEGA_EARTH * Math.sin(latDeg * DEG);
}

/** 进动周期 T_p = 2π/ω_p (s)；赤道处为 Infinity */
export function precessionPeriod(latDeg, k = 1) {
  const w = Math.abs(precessionRate(latDeg, k));
  return w > 0 ? TAU / w : Infinity;
}

/** 单摆固有角频率 ω₀ = √(g/L) */
export function pendulumOmega(L, g = G0) {
  return Math.sqrt(g / L);
}

/** 单摆周期 T = 2π·√(L/g) */
export function pendulumPeriod(L, g = G0) {
  return TAU / pendulumOmega(L, g);
}

/**
 * 科里奥利加速度 a = 2Ω_s·(y′, −x′)（东、北分量），写入 out[0..1]
 * 它始终垂直于速度，故不做功——无阻尼时机械能严格守恒
 */
export function coriolisAccel(vx, vy, latDeg, k, out) {
  const c = 2 * precessionRate(latDeg, k);
  out[0] = c * vy;
  out[1] = -c * vx;
  return out;
}

/** 由实验参数生成内核参数（缓存用） */
export function makeParams(o = {}) {
  const L = o.L ?? 10;
  const g = o.g ?? G0;
  const lat = o.lat ?? 39.9;
  const k = o.k ?? 600;
  const damp = o.damp ?? 0;
  const w02 = g / L;
  const om = precessionRate(lat, k);
  return { L, g, lat, k, damp, w0: Math.sqrt(w02), w02, om, w: Math.sqrt(w02 + om * om) };
}

// ---------------------------------------------------------------------------
// 状态布局（Float64Array）
// ---------------------------------------------------------------------------
export const I_X = 0; // 东向位移 (m)
export const I_Y = 1; // 北向位移 (m)
export const I_VX = 2; // 东向速度 (m/s)
export const I_VY = 3; // 北向速度 (m/s)
export const I_PSI = 4; // 摆动平面方位角（展开，rad；罗盘方位，顺时针为正）
export const I_N = 5; // 参与拟合的极值点个数
export const I_ST = 6; // Στ（τ = t − t_ref）
export const I_SP = 7; // Σψ
export const I_STT = 8; // Στ²
export const I_STP = 9; // Στψ
export const I_TREF = 10; // 拟合时间原点 (s)
export const I_TPREV = 11; // 上一个极值点时刻 (s)
export const I_PPREV = 12; // 上一个极值点的平面方位角（展开）
export const I_AZPREV = 13; // 上一个极值点的方位角（未折叠，用于判别同侧）
export const I_R1 = 14; // r²（上一物理步）
export const I_R2 = 15; // r²（上两个物理步）
export const I_T1 = 16; // 上一物理步时刻
export const I_T2 = 17; // 上两个物理步时刻
export const I_X1 = 18; // 上一物理步位置
export const I_Y1 = 19;
export const I_X2 = 20; // 上两个物理步位置
export const I_Y2 = 21;
export const I_E0 = 22; // 初始机械能（单位质量，J/kg）
export const I_AMP = 23; // 最近一次极值点的振幅 r (m)
export const I_DTS = 24; // Σ(同侧相邻极值点间隔)
export const I_DTN = 25; // 间隔个数
export const I_T = 26; // 累计物理时间 (s)
export const I_WARM = 27; // 已推进的步数（极值检测预热）
export const I_TPREV2 = 28; // 上上个极值点时刻 (s)
export const I_AZPREV2 = 29; // 上上个极值点的方位角
export const N_STATE = 30;

/** 单位质量机械能 E = ½v² + ½ω₀²r² (J/kg) */
export function energy(state, off, p) {
  const x = state[off + I_X];
  const y = state[off + I_Y];
  const vx = state[off + I_VX];
  const vy = state[off + I_VY];
  return 0.5 * (vx * vx + vy * vy) + 0.5 * p.w02 * (x * x + y * y);
}

/**
 * 初始化状态：摆锤位于 (x0, y0)、速度 (vx0, vy0)
 * 初始时刻一般不是极值点，故测量累加器从零开始，由随后检测到的极值点起算
 */
export function initPendulum(state, off, x0, y0, vx0, vy0, p) {
  state[off + I_X] = x0;
  state[off + I_Y] = y0;
  state[off + I_VX] = vx0;
  state[off + I_VY] = vy0;
  const r2 = x0 * x0 + y0 * y0;
  state[off + I_R1] = r2;
  state[off + I_R2] = r2;
  state[off + I_T1] = 0;
  state[off + I_T2] = 0;
  state[off + I_X1] = x0;
  state[off + I_Y1] = y0;
  state[off + I_X2] = x0;
  state[off + I_Y2] = y0;
  state[off + I_T] = 0;
  state[off + I_TREF] = 0;
  state[off + I_AMP] = Math.sqrt(r2);
  state[off + I_DTS] = 0;
  state[off + I_DTN] = 0;
  state[off + I_WARM] = 0;
  const az = Math.atan2(x0, y0);
  const psi = wrapHalfPi(az);
  state[off + I_PSI] = psi;
  state[off + I_PPREV] = psi;
  state[off + I_AZPREV] = az;
  state[off + I_TPREV] = 0;
  state[off + I_TPREV2] = 0;
  state[off + I_AZPREV2] = az;
  state[off + I_N] = 0;
  state[off + I_ST] = 0;
  state[off + I_SP] = 0;
  state[off + I_STT] = 0;
  state[off + I_STP] = 0;
  state[off + I_E0] = energy(state, off, p);
}

/** 清空测量累加器（纬度 / 摆长 / 倍率改变后调用）；摆动状态本身保持不变 */
export function resetMeasure(state, off = 0) {
  state[off + I_N] = 0;
  state[off + I_ST] = 0;
  state[off + I_SP] = 0;
  state[off + I_STT] = 0;
  state[off + I_STP] = 0;
  state[off + I_TREF] = state[off + I_T];
  state[off + I_DTS] = 0;
  state[off + I_DTN] = 0;
  state[off + I_WARM] = 0;
  state[off + I_TPREV] = state[off + I_T];
  state[off + I_TPREV2] = state[off + I_T];
  state[off + I_AZPREV2] = state[off + I_AZPREV];
  state[off + I_R1] = state[off + I_X] ** 2 + state[off + I_Y] ** 2;
  state[off + I_R2] = state[off + I_R1];
  state[off + I_T1] = state[off + I_T];
  state[off + I_T2] = state[off + I_T];
  state[off + I_X1] = state[off + I_X];
  state[off + I_Y1] = state[off + I_Y];
  state[off + I_X2] = state[off + I_X];
  state[off + I_Y2] = state[off + I_Y];
}

// ---------------------------------------------------------------------------
// 极值点跟踪：摆动平面方位角 = 最大振幅点（椭圆长轴端）的方位角
// ---------------------------------------------------------------------------
function recordExtremum(state, off, t, x, y, r) {
  const az = Math.atan2(x, y);
  const pPrev = state[off + I_PPREV];
  const psi = pPrev + wrapHalfPi(az - pPrev); // 以 π 为周期展开
  const n = state[off + I_N] + 1;
  const tau = t - state[off + I_TREF];
  state[off + I_N] = n;
  state[off + I_ST] += tau;
  state[off + I_SP] += psi;
  state[off + I_STT] += tau * tau;
  state[off + I_STP] += tau * psi;
  state[off + I_PSI] = psi;
  state[off + I_AMP] = r;
  // |z| 的极大值每半个周期出现一次，且在长轴两端交替；
  // 与上一次（或上上次）极值点位于同侧（方位角相差不到 90°）时，其间隔就是一个完整周期
  if (n >= 2) {
    if (Math.abs(wrapPi(az - state[off + I_AZPREV])) < Math.PI / 2) {
      state[off + I_DTS] += t - state[off + I_TPREV];
      state[off + I_DTN] += 1;
    } else if (n >= 3 && Math.abs(wrapPi(az - state[off + I_AZPREV2])) < Math.PI / 2) {
      state[off + I_DTS] += t - state[off + I_TPREV2];
      state[off + I_DTN] += 1;
    }
  }
  state[off + I_TPREV2] = state[off + I_TPREV];
  state[off + I_AZPREV2] = state[off + I_AZPREV];
  state[off + I_TPREV] = t;
  state[off + I_PPREV] = psi;
  state[off + I_AZPREV] = az;
}

function trackExtrema(state, off, x, y, t) {
  const rn = x * x + y * y;
  const r1 = state[off + I_R1];
  const r2 = state[off + I_R2];
  if (state[off + I_WARM] >= 2 && r1 > r2 && r1 >= rn) {
    // 用三点抛物线细化极值点（位置与 r² 同时细化）
    const t1 = state[off + I_T1];
    const t2 = state[off + I_T2];
    const h1 = t1 - t2;
    const h2 = t - t1;
    if (h1 > 0 && h2 > 0) {
      const x1 = state[off + I_X1];
      const y1 = state[off + I_Y1];
      const x2 = state[off + I_X2];
      const y2 = state[off + I_Y2];
      const den = h1 * (h1 + h2);
      const a = (r2 - r1 + (h1 * (rn - r1)) / h2) / den;
      const b = (rn - r1) / h2 - a * h2;
      let u = a < 0 ? -b / (2 * a) : 0;
      if (u < -h1) u = -h1;
      else if (u > h2) u = h2;
      const ax = (x2 - x1 + (h1 * (x - x1)) / h2) / den;
      const bx = (x - x1) / h2 - ax * h2;
      const ay = (y2 - y1 + (h1 * (y - y1)) / h2) / den;
      const by = (y - y1) / h2 - ay * h2;
      const rm = r1 + b * u + a * u * u;
      recordExtremum(state, off, t1 + u, x1 + bx * u + ax * u * u, y1 + by * u + ay * u * u, Math.sqrt(Math.max(0, rm)));
    }
  }
  state[off + I_R2] = r1;
  state[off + I_R1] = rn;
  state[off + I_T2] = state[off + I_T1];
  state[off + I_T1] = t;
  state[off + I_X2] = state[off + I_X1];
  state[off + I_Y2] = state[off + I_Y1];
  state[off + I_X1] = x;
  state[off + I_Y1] = y;
  state[off + I_WARM] += 1;
}

// ---------------------------------------------------------------------------
// 推进
// ---------------------------------------------------------------------------
/**
 * 用固定步长 RK4 推进一步，并更新极值点跟踪
 *   方程：x″ = −ω₀²x + 2Ω_s·y′ − γx′，  y″ = −ω₀²y − 2Ω_s·x′ − γy′
 */
export function stepPendulum(state, off, h, p) {
  const x = state[off + I_X];
  const y = state[off + I_Y];
  const vx = state[off + I_VX];
  const vy = state[off + I_VY];
  const w2 = p.w02;
  const c = 2 * p.om;
  const d = p.damp;
  const hh = 0.5 * h;

  const ax1 = -w2 * x + c * vy - d * vx;
  const ay1 = -w2 * y - c * vx - d * vy;
  const x2 = x + hh * vx;
  const y2 = y + hh * vy;
  const vx2 = vx + hh * ax1;
  const vy2 = vy + hh * ay1;
  const ax2 = -w2 * x2 + c * vy2 - d * vx2;
  const ay2 = -w2 * y2 - c * vx2 - d * vy2;
  const x3 = x + hh * vx2;
  const y3 = y + hh * vy2;
  const vx3 = vx + hh * ax2;
  const vy3 = vy + hh * ay2;
  const ax3 = -w2 * x3 + c * vy3 - d * vx3;
  const ay3 = -w2 * y3 - c * vx3 - d * vy3;
  const x4 = x + h * vx3;
  const y4 = y + h * vy3;
  const vx4 = vx + h * ax3;
  const vy4 = vy + h * ay3;
  const ax4 = -w2 * x4 + c * vy4 - d * vx4;
  const ay4 = -w2 * y4 - c * vx4 - d * vy4;

  const nx = x + (h / 6) * (vx + 2 * vx2 + 2 * vx3 + vx4);
  const ny = y + (h / 6) * (vy + 2 * vy2 + 2 * vy3 + vy4);
  state[off + I_X] = nx;
  state[off + I_Y] = ny;
  state[off + I_VX] = vx + (h / 6) * (ax1 + 2 * ax2 + 2 * ax3 + ax4);
  state[off + I_VY] = vy + (h / 6) * (ay1 + 2 * ay2 + 2 * ay3 + ay4);
  const t = state[off + I_T] + h;
  state[off + I_T] = t;
  trackExtrema(state, off, nx, ny, t);
}

/**
 * 精确解（仅无阻尼时成立）：由初值给出 t 时刻的 (x, y, vx, vy)
 *   z(t) = e^{−iΩ_s t}(A e^{iωt} + B e^{−iωt})，  A + B = z₀，  A − B = (ż₀ + iΩ_s z₀)/(iω)
 */
export function exactState(t, x0, y0, vx0, vy0, p, out = new Float64Array(4)) {
  const om = p.om;
  const w = p.w;
  const qr = vx0 - om * y0;
  const qi = vy0 + om * x0;
  const dr = qi / w;
  const di = -qr / w;
  const Ar = 0.5 * (x0 + dr);
  const Ai = 0.5 * (y0 + di);
  const Br = 0.5 * (x0 - dr);
  const Bi = 0.5 * (y0 - di);
  const cw = Math.cos(w * t);
  const sw = Math.sin(w * t);
  const co = Math.cos(om * t);
  const so = Math.sin(om * t);
  const wr = Ar * cw - Ai * sw + Br * cw + Bi * sw;
  const wi = Ar * sw + Ai * cw - Br * sw + Bi * cw;
  out[0] = wr * co + wi * so;
  out[1] = wi * co - wr * so;
  const ur = Ar * cw - Ai * sw - Br * cw - Bi * sw;
  const ui = Ar * sw + Ai * cw + Br * sw - Bi * cw;
  const fr = -w * ui;
  const fi = w * ur;
  out[2] = fr * co + fi * so + om * out[1];
  out[3] = fi * co - fr * so - om * out[0];
  return out;
}

/**
 * 由模拟结果实测进动角速度（极值点方位角的最小二乘直线斜率）
 * 返回 { rate (rad/s，模拟时间，已含倍率 k), psi (rad，展开), n, amp (m), period (s) }
 * 极值点不足两个时 rate 为 NaN
 */
export function measurePrecession(state, off = 0) {
  const n = state[off + I_N];
  const dtn = state[off + I_DTN];
  let rate = NaN;
  if (n >= 2) {
    const st = state[off + I_ST];
    const sp = state[off + I_SP];
    const stt = state[off + I_STT];
    const stp = state[off + I_STP];
    const den = n * stt - st * st;
    if (Math.abs(den) > 1e-14) rate = (n * stp - st * sp) / den;
  }
  return {
    rate,
    psi: state[off + I_PSI],
    n,
    amp: state[off + I_AMP],
    period: dtn > 0 ? state[off + I_DTS] / dtn : NaN,
  };
}

/** 推进若干秒并返回测量结果（测试与校验用） */
export function simulate({ p, x0 = 0.2, y0 = 0, vx0 = 0, vy0 = 0, seconds = 60, h = 1 / 480 } = {}) {
  const state = new Float64Array(N_STATE);
  initPendulum(state, 0, x0, y0, vx0, vy0, p);
  const E0 = state[I_E0];
  let maxErr = 0;
  const n = Math.max(1, Math.round(seconds / h));
  for (let i = 0; i < n; i++) {
    stepPendulum(state, 0, h, p);
    if (i % 64 === 0) maxErr = Math.max(maxErr, Math.abs((energy(state, 0, p) - E0) / E0));
  }
  const m = measurePrecession(state, 0);
  return { ...m, state, E0, E: energy(state, 0, p), maxErr, t: state[I_T] };
}
