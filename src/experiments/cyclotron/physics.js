// ============================================================================
// 回旋加速器物理内核（纯 JS，SI 单位，不依赖 three / DOM）
//   · 几何：两个中空 D 形电极，缝隙沿 x 轴、宽 d；缝隙内 E_y = V(t)/d，
//           D 形盒内部电场为零（静电屏蔽）；匀强磁场 B 沿 +z（垂直于中平面）
//   · 积分：相对论 Boris —— 把 γm 作为等效质量传给 em.js 的 borisStep，
//           固定子步长（保证每个回旋周期 ≥ 600 步）
//   · 统计：过缝隙次数、每次过缝隙的能量增益、相位差 Δφ、回旋周期、引出能量
//   状态量为 Float64Array（索引见 S），由 inject() 初始化、advance() 原地推进
// ============================================================================
import { QE, C_LIGHT, ME, MP, MN, E_CHARGE_MEV, borisStep } from '../../physics/em.js';

export { QE, C_LIGHT, ME, MP, MN, E_CHARGE_MEV };

const TWO_PI = 2 * Math.PI;

/** 可选粒子：电荷 q（C）、质量 m（kg） */
export const SPECIES = [
  { key: 'p', name: '质子 p', sym: 'p', q: QE, m: MP },
  { key: 'd', name: '氘核 d', sym: 'd', q: QE, m: MP + MN },
  { key: 'a', name: 'α 粒子', sym: 'α', q: 2 * QE, m: 2 * (MP + MN) },
  { key: 'e', name: '电子 e⁻', sym: 'e⁻', q: -QE, m: ME },
];

// —— 状态量索引 ——
export const S = {
  X: 0, // 位置 x (m)
  Y: 1, // 位置 y (m)
  VX: 2, // 速度 vx (m/s)
  VY: 3, // 速度 vy (m/s)
  T: 4, // 本轮物理时间 (s)
  THETA: 5, // 累计回旋相位 ∫ω_c dt (rad)
  DPHI: 6, // 相位差 Δφ = θ − ω_RF·t（规范到 (−π, π]）
  CROSS: 7, // 过缝隙次数
  GAIN: 8, // 最近一次过缝隙的能量增益 (J)
  KCROSS: 9, // 上一次过缝隙时刻的动能 (J)
  SIDE: 10, // 所在 D 形盒：+1 / −1 / 0（缝隙内）
  STATUS: 11, // 0 加速中 · 1 已引出 · 2 已离开（等待重新注入）
  EEXT: 12, // 最近一次引出能量 (J)
  TEXT: 13, // 最近一次引出时刻（物理秒）
  NEX: 14, // 累计引出次数
  RMAX: 15, // 本轮达到的最大轨道半径 (m)
  TURN_T: 16, // 最近一次测得的回旋周期 (s)
  T_PREV: 17, // 上一次同向过缝隙的物理时间 (s)
  HAS_PREV: 18, // 是否已有同向参考时刻
  TA: 19, // 第一个 V₀ 下测得的回旋周期 (s)
  V0A: 20, // 第一个 V₀ (V)
  TB: 21, // 第二个（不同）V₀ 下测得的回旋周期 (s)
  V0B: 22, // 第二个 V₀ (V)
  KIN: 23, // 当前动能 (J)
  RAD: 24, // 当前轨道半径 (m)
  TGAP: 25, // 停留在缝隙内的累计时间 (s)
  REINJ: 26, // 重新注入倒计时（仿真秒）
  FLY_T: 27, // 引出后已飞行的时间（仿真秒）
  CROSS_ALL: 28, // 自上次重置以来累计过缝隙次数（跨多次注入）
  THETA_PREV: 29, // 上一次同向过缝隙时的累计回旋相位 (rad)
  N_STATE: 30,
};

export const STATUS = { RUN: 0, OUT: 1, GONE: 2 };

/** 缝隙宽度 d (m) */
export const GAP = 0.006;
/** 每个回旋周期的最少积分子步数 */
export const MIN_STEPS_PER_TURN = 600;
/** 单个物理步内的子步数上限（极端参数下保底，避免卡顿） */
export const MAX_SUBSTEPS = 160;
/** 离子碰到真空室壁（未进入引出偏转板）即判定丢失 */
export const LOST_R = 0.56;
/** 速度超过该值视为数值发散（丢失） */
export const V_LOST = 3 * C_LIGHT;
/** 至少过这么多次缝隙后才开始记录回旋周期（头几圈过缝隙很慢，会把周期"拉长"） */
export const MIN_CROSS_FOR_TURN = 8;
/** 离子靠近缝隙时，每个子步再细分成这么多步（让穿越缝隙的过程被充分分辨） */
export const GAP_SUB = 8;

const _pos = new Float64Array(3);
const _vel = new Float64Array(3);
const _Bf = new Float64Array(3);

/** 把角度规范到 (−π, π] */
export function wrapPi(a) {
  a = (a + Math.PI) % TWO_PI;
  if (a <= 0) a += TWO_PI;
  return a - Math.PI;
}

/** 洛伦兹因子 γ = 1/√(1 − v²/c²) */
export function gammaOf(v) {
  const b = v / C_LIGHT;
  return 1 / Math.sqrt(Math.max(1e-12, 1 - b * b));
}

/** 经典回旋角频率 ω_c = |q|B/m (rad/s) */
export function omegaC(q, m, B) {
  return (Math.abs(q) * B) / m;
}

/** 经典回旋频率 f_c = |q|B/(2πm) (Hz) */
export function cyclotronFreq(q, m, B) {
  return (Math.abs(q) * B) / (TWO_PI * m);
}

/** 相对论回旋角频率 ω_c = |q|B/(γm) (rad/s) */
export function relOmega(q, m, B, v) {
  return (Math.abs(q) * B) / (gammaOf(v) * m);
}

/** 轨道半径 r = p⊥/(|q|B)，相对论时 p = γmv */
export function orbitRadius(m, v, q, B, rel = false) {
  const p = rel ? gammaOf(v) * m * v : m * v;
  return p / (Math.abs(q) * B);
}

/** 理论引出能量（经典）E_max = q²B²R²/(2m) (J) */
export function maxEnergy(q, m, B, R) {
  const qa = Math.abs(q);
  return (qa * qa * B * B * R * R) / (2 * m);
}

/** 加速圈数 N ≈ E_max/(2|q|V₀)（每圈过缝隙两次，每次最多获得 |q|V₀） */
export function turnsNeeded(q, m, B, R, V0) {
  return maxEnergy(q, m, B, R) / (2 * Math.abs(q) * V0);
}

/** 过缝隙次数（加速次数）= 2N ≈ E_max/(|q|V₀) */
export function crossingsNeeded(q, m, B, R, V0) {
  return maxEnergy(q, m, B, R) / (Math.abs(q) * V0);
}

/** 等时性修正磁场：B(r) = B₀/√(1 − (r/r_c)²)，r_c = mc/(|q|B₀) 为 v = c 时的半径 */
export function isochronousField(B0, r, rc) {
  const k = r / rc;
  return B0 / Math.sqrt(Math.max(0.04, 1 - k * k));
}

/**
 * 离子源横向偏移：离子从缝隙中心出发，第一次只走过半个缝隙（获得 qV₀/2），
 * 第一圈轨道半径 r_a = √(mV₀/|q|)/B。数值标定表明：把源放在 x = −0.59·r_a 处，
 * 轨道圆心就会落在机器轴线上（真实加速器同样要调离子源位置做轨道对中）。
 */
export function sourceOffset(q, m, B, V0) {
  return (-0.59 * Math.sqrt((m * V0) / Math.abs(q))) / B;
}

/** 给定粒子与磁场下的共振频率 (MHz) */
export function resonanceMHz(species, B) {
  const sp = SPECIES[species] || SPECIES[0];
  return cyclotronFreq(sp.q, sp.m, B) / 1e6;
}

/** 由参数建立模型：粒子、场函数与全部理论量 */
export function makeModel(o) {
  const sp = SPECIES[o.species] || SPECIES[0];
  const q = sp.q;
  const m = sp.m;
  const qa = Math.abs(q);
  const B0 = o.B;
  const V0 = o.V0;
  const fRF = o.fRF;
  const gap = o.gap ?? GAP;
  const R = o.R;
  const rel = !!o.rel;
  const iso = !!o.iso;
  const half = gap / 2;
  const wRF = TWO_PI * fRF;
  const omega0 = omegaC(q, m, B0);
  const rc = (m * C_LIGHT) / (qa * B0);
  const st = { dy: 0 }; // 当前子步内离子的 y 向位移（供缝隙场取平均用）
  // 缝隙内 E_y = V(t)/d；D 形盒内电场为零（静电屏蔽）。
  // 数值上对本步内离子走过的 y 区间取平均（对均匀场做解析积分），
  // 这样即使步长比穿越缝隙的时间还长，每次过缝隙获得的能量仍精确等于 qV(t)。
  const E = (x, y, z, t, out) => {
    out[0] = 0;
    out[2] = 0;
    const dy = st.dy;
    let frac;
    if (dy === 0) frac = y > -half && y < half ? 1 : 0;
    else {
      const a = Math.min(y, y + dy);
      const b = Math.max(y, y + dy);
      const lo = Math.max(a, -half);
      const hi = Math.min(b, half);
      frac = hi > lo ? (hi - lo) / Math.abs(dy) : 0;
    }
    out[1] = frac * (V0 / gap) * Math.cos(wRF * t);
  };
  // 磁场沿 +z；等时性修正时随半径增大
  const B = (x, y, z, t, out) => {
    out[0] = 0;
    out[1] = 0;
    out[2] = iso ? isochronousField(B0, Math.hypot(x, y), rc) : B0;
  };
  const Emax = maxEnergy(q, m, B0, R);
  return {
    sp,
    q,
    m,
    qa,
    B0,
    V0,
    fRF,
    wRF,
    gap,
    half,
    R,
    rel,
    iso,
    omega0,
    fc: omega0 / TWO_PI,
    T0: TWO_PI / omega0,
    rc,
    Emax,
    Ncross: Emax / (qa * V0),
    Nturn: Emax / (2 * qa * V0),
    srcX: sourceOffset(q, m, B0, V0),
    st,
    E,
    B,
  };
}

/** 注入新离子：复位与单轮加速有关的状态（保留引出统计与周期对照） */
export function inject(model, s) {
  s[S.X] = model.srcX;
  s[S.Y] = 0;
  s[S.VX] = 0;
  s[S.VY] = 0;
  s[S.T] = 0;
  s[S.THETA] = 0;
  s[S.DPHI] = 0;
  s[S.CROSS] = 0;
  s[S.GAIN] = 0;
  s[S.KCROSS] = 0;
  s[S.SIDE] = 0;
  s[S.STATUS] = STATUS.RUN;
  s[S.RMAX] = 0;
  s[S.TURN_T] = 0;
  s[S.T_PREV] = 0;
  s[S.THETA_PREV] = 0;
  s[S.HAS_PREV] = 0;
  s[S.KIN] = 0;
  s[S.RAD] = 0;
  s[S.TGAP] = 0;
  s[S.REINJ] = 0;
  s[S.FLY_T] = 0;
}

/** 把一个物理步拆成多少个固定子步（保证每个回旋周期 ≥ MIN_STEPS_PER_TURN 步） */
export function substeps(model, dtPhys) {
  const n = Math.ceil((dtPhys * model.omega0 * MIN_STEPS_PER_TURN) / TWO_PI);
  return Math.max(1, Math.min(MAX_SUBSTEPS, n));
}

/** 记录一次回旋周期测量（用于验证"周期与速度无关"：比较两个不同 V₀ 下的周期） */
function recordPeriod(s, T, V0) {
  if (!(s[S.V0A] > 0)) {
    s[S.TA] = T;
    s[S.V0A] = V0;
  } else if (Math.abs(V0 / s[S.V0A] - 1) > 0.12) {
    s[S.TB] = T;
    s[S.V0B] = V0;
  } else {
    s[S.TA] = T;
    s[S.V0A] = V0;
  }
}

/** 推进一个固定子步 h（相对论 Boris + 事件判定） */
export function stepIon(model, s, h) {
  const { q, m, qa, half, wRF } = model;
  const t = s[S.T];
  const y0 = s[S.Y]; // 本子步开始时的 y（用于判定是否穿过缝隙中线）
  const g0 = model.rel ? gammaOf(Math.hypot(s[S.VX], s[S.VY])) : 1;
  _pos[0] = s[S.X];
  _pos[1] = s[S.Y];
  _pos[2] = 0;
  _vel[0] = s[S.VX];
  _vel[1] = s[S.VY];
  _vel[2] = 0;
  model.st.dy = s[S.VY] * h; // 缝隙电场按本步走过的 y 区间取平均
  // 相对论 Boris：等效质量取 γm（电场半冲量与磁场转角都随之修正）
  borisStep(q, m * g0, _pos, _vel, model.E, model.B, h, t);
  const x = _pos[0];
  const y = _pos[1];
  const vx = _vel[0];
  const vy = _vel[1];
  const v = Math.hypot(vx, vy);
  const g = model.rel ? gammaOf(v) : 1;
  const K = model.rel ? (g - 1) * m * C_LIGHT * C_LIGHT : 0.5 * m * v * v;
  model.B(x, y, 0, t, _Bf);
  const Bl = _Bf[2];
  const rad = (model.rel ? g * m * v : m * v) / (qa * Bl);
  const theta = s[S.THETA] + ((qa * Bl) / (m * g)) * h;
  const t1 = t + h;
  s[S.X] = x;
  s[S.Y] = y;
  s[S.VX] = vx;
  s[S.VY] = vy;
  s[S.T] = t1;
  s[S.THETA] = theta;
  s[S.DPHI] = wrapPi(theta - wRF * t1);
  s[S.KIN] = K;
  s[S.RAD] = rad;
  if (rad > s[S.RMAX]) s[S.RMAX] = rad;

  // —— 引出判定：轨道半径达到 R，且正在 +x 侧穿过缝隙中线（正对引出偏转板）——
  // 此时离子位于轨道最右端、速度沿 ∓y，正好沿切线从引出窗口飞出
  if (rad >= model.R && x > 0 && y0 * y <= 0 && y0 !== y) {
    s[S.STATUS] = STATUS.OUT;
    s[S.EEXT] = K;
    s[S.TEXT] = t1;
    s[S.NEX] += 1;
    return;
  }
  // 撞到真空室壁或数值发散 → 丢失
  if (Math.hypot(x, y) > LOST_R || v > V_LOST) {
    s[S.STATUS] = STATUS.GONE;
    return;
  }

  // —— 过缝隙判定：离子从缝隙进入某个 D 形盒即完成一次穿越 ——
  const side = y > half ? 1 : y < -half ? -1 : 0;
  if (side === 0) {
    s[S.TGAP] += h;
    // 射频严重失谐时离子会在缝隙里来回振荡、始终进不了 D 形盒 → 判定丢失
    if (s[S.TGAP] > 3 * model.T0) s[S.STATUS] = STATUS.GONE;
    return;
  }
  if (side !== s[S.SIDE]) {
    s[S.SIDE] = side;
    s[S.CROSS] += 1;
    s[S.CROSS_ALL] += 1;
    s[S.GAIN] = K - s[S.KCROSS];
    s[S.KCROSS] = K;
    s[S.TGAP] = 0;
    if (side > 0) {
      // 同向（进入 +y 半盒）两次之间：回旋相位增加 2π，周期 T = 2π·Δt/Δθ
      // （用回旋相位计时可排除"过缝隙耗时"的影响，失谐或轨道偏心时依然准确）
      if (s[S.HAS_PREV] > 0.5 && s[S.CROSS] >= MIN_CROSS_FOR_TURN) {
        const dth = theta - s[S.THETA_PREV];
        if (dth > 0.5 * TWO_PI) {
          const T = (TWO_PI * (t1 - s[S.T_PREV])) / dth;
          s[S.TURN_T] = T;
          recordPeriod(s, T, model.V0);
        }
      }
      s[S.T_PREV] = t1;
      s[S.THETA_PREV] = theta;
      s[S.HAS_PREV] = 1;
    }
  }
}

/** 推进一个物理步 dtPhys（内部拆成固定子步；已引出或已离开时不再积分） */
export function advance(model, s, dtPhys) {
  if (!(dtPhys > 0) || s[S.STATUS] > 0.5) return;
  const n = substeps(model, dtPhys);
  const h = dtPhys / n;
  // 缝隙附近的细分数：子步很多时（极端参数）减少细分，保证单步开销有上限
  const k = Math.max(1, Math.min(GAP_SUB, Math.floor(400 / n)));
  const hf = h / k;
  for (let i = 0; i < n && s[S.STATUS] < 0.5; i++) {
    // 靠近缝隙时改用细步长，让"穿越缝隙"的过程与过缝隙时刻被充分分辨
    if (Math.abs(s[S.Y]) < model.half + 2 * Math.abs(s[S.VY]) * h + 1e-5) {
      for (let j = 0; j < k && s[S.STATUS] < 0.5; j++) stepIon(model, s, hf);
    } else stepIon(model, s, h);
  }
}

/**
 * 跑完一整轮加速（供测试与快速评估使用）
 * 返回 { extracted, lost, E, cross, turns, t, rmax, dphi, T }
 */
export function runCycle(model, { dtPhys = 5e-11, tMax = 1e-4, onStep = null } = {}) {
  const s = new Float64Array(S.N_STATE);
  inject(model, s);
  let t = 0;
  while (t < tMax && s[S.STATUS] < 0.5) {
    advance(model, s, dtPhys);
    t += dtPhys;
    if (onStep) onStep(s, t);
  }
  return {
    s,
    extracted: s[S.STATUS] === STATUS.OUT,
    lost: s[S.STATUS] === STATUS.GONE,
    E: s[S.EEXT],
    cross: s[S.CROSS],
    turns: s[S.CROSS] / 2,
    t: s[S.T],
    rmax: s[S.RMAX],
    dphi: s[S.DPHI],
    T: s[S.TURN_T],
  };
}
