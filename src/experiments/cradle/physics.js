// ============================================================================
// 牛顿摆 · 物理内核（纯 JS，SI 单位，不依赖 three / DOM）
//   · 每个球是等长摆：θ'' = −(g/L)·sinθ − c·ω（RK4 积分）
//   · 相邻两球在 θ_{i+1} ≤ θ_i（中心距 ≤ 2R）且相互接近时发生碰撞，按恢复系数 e 交换动量
//   · 一次"链式传递"（一球撞一串）在同一子步内逐对传递完成：这就是"进几球出几球"的来源
//   · 碰撞冲量按一般质量处理（末球可设为重球），能量损失 ΔE = ½μ(1 − e²)u² 逐次累计
// ============================================================================

export const N_MAX = 7;

/** 接近速度超过这个值的碰撞才计为一次"碰撞事件"（残余的微小碰撞仍按物理处理，但不计次） */
export const EVENT_U = 0.05;

/** 一串"链式传递"（逐对碰撞）跨越的时间上限：超过它才算新的碰撞事件 */
export const CHAIN_DT = 0.01;

/** 状态量布局（Float64Array） */
export const S = {
  TH: 0, // 各球摆角 θ_i（弧度，向右为正）
  OM: N_MAX, // 各球角速度 ω_i
  P: 2 * N_MAX, // 当前总水平动量
  E: 2 * N_MAX + 1, // 当前总机械能
  EK: 2 * N_MAX + 2, // 动能
  EP: 2 * N_MAX + 3, // 势能
  P_BEFORE: 2 * N_MAX + 4, // 最近一次碰撞事件前后的总水平动量
  P_AFTER: 2 * N_MAX + 5,
  E_BEFORE: 2 * N_MAX + 6, // 最近一次碰撞事件前后的总机械能
  E_AFTER: 2 * N_MAX + 7,
  NCOL: 2 * N_MAX + 8, // 碰撞事件计数（一次链式传递算一次）
  ELOSS: 2 * N_MAX + 9, // 碰撞累计能量损失 (J)
  LAST_U: 2 * N_MAX + 10, // 最近一次两球碰撞的接近速度 (m/s)
  LAST_E: 2 * N_MAX + 11, // 由最近一次两球碰撞实测的恢复系数
  OUT_N: 2 * N_MAX + 12, // 最近一次链式碰撞后向外运动的球数
  IN_N: 2 * N_MAX + 13, // 碰撞前向内运动的球数
  T: 2 * N_MAX + 14, // 仿真时间 (s)
  LAST_T: 2 * N_MAX + 15, // 最近一次碰撞事件的时刻 (s)
  N: 2 * N_MAX + 16,
};

/** 第 i 个球的质量（末球可按 mRatio 加重） */
export function ballMass(i, p) {
  return i === p.n - 1 ? p.m * p.mRatio : p.m;
}

/** 第 i 个球悬挂点的 x 坐标（以中间球为原点） */
export function pivotX(i, p) {
  return (i - (p.n - 1) / 2) * 2 * p.R;
}

/** 球心位置（相对悬挂点，x 向右、y 向上） */
export function ballPos(i, p, th) {
  return { x: pivotX(i, p) + p.L * Math.sin(th), y: -p.L * Math.cos(th) };
}

/** 总水平动量 Σ m·L·ω·cosθ */
export function momentum(s, p) {
  let m = 0;
  for (let i = 0; i < p.n; i++) m += ballMass(i, p) * p.L * s[S.OM + i] * Math.cos(s[S.TH + i]);
  return m;
}

/** 动能、势能、总机械能 */
export function energies(s, p) {
  let ek = 0;
  let ep = 0;
  for (let i = 0; i < p.n; i++) {
    const mi = ballMass(i, p);
    const om = s[S.OM + i];
    const th = s[S.TH + i];
    ek += 0.5 * mi * p.L * p.L * om * om;
    ep += mi * p.g * p.L * (1 - Math.cos(th));
  }
  return { ek, ep, e: ek + ep };
}

function refresh(s, p) {
  const en = energies(s, p);
  s[S.P] = momentum(s, p);
  s[S.E] = en.e;
  s[S.EK] = en.ek;
  s[S.EP] = en.ep;
}

/** 初始化：把左侧 pull 个球一起拉开 angle 角（弧度），其余静止 */
export function initCradle(s, p) {
  s.fill(0);
  for (let i = 0; i < p.n; i++) s[S.TH + i] = i < p.pull ? -p.angle : 0;
  refresh(s, p);
  s[S.P_BEFORE] = s[S.P];
  s[S.P_AFTER] = s[S.P];
  s[S.E_BEFORE] = s[S.E];
  s[S.E_AFTER] = s[S.E];
}

/** 拖拽：把 i0..i1 号球一起拉到 theta 角并停住（其余球保持不动） */
export function setPull(s, p, i0, i1, theta) {
  for (let i = i0; i <= i1; i++) {
    s[S.TH + i] = theta;
    s[S.OM + i] = 0;
  }
  refresh(s, p);
}

/** 单个摆的角加速度 */
function acc(th, om, p) {
  return -(p.g / p.L) * Math.sin(th) - p.damp * om;
}

/** RK4 推进一个摆（无碰撞） */
function rk4(s, i, p, h) {
  const th = s[S.TH + i];
  const om = s[S.OM + i];
  const k1v = acc(th, om, p);
  const k1x = om;
  const k2v = acc(th + 0.5 * h * k1x, om + 0.5 * h * k1v, p);
  const k2x = om + 0.5 * h * k1v;
  const k3v = acc(th + 0.5 * h * k2x, om + 0.5 * h * k2v, p);
  const k3x = om + 0.5 * h * k2v;
  const k4v = acc(th + h * k3x, om + h * k3v, p);
  const k4x = om + h * k3v;
  s[S.TH + i] = th + (h / 6) * (k1x + 2 * k2x + 2 * k3x + k4x);
  s[S.OM + i] = om + (h / 6) * (k1v + 2 * k2v + 2 * k3v + k4v);
}

/**
 * 推进一个物理步。
 *   p: { n, m, mRatio, R, L, g, e, damp, pull, angle, sub }
 *   返回 true 表示本步内发生过碰撞
 */
export function stepCradle(s, p, h) {
  const sub = p.sub || 8;
  const hs = h / sub;
  const n = p.n;
  const vBefore = new Float64Array(N_MAX);
  let hit = false;
  for (let k = 0; k < sub; k++) {
    for (let i = 0; i < n; i++) rk4(s, i, p, hs);
    const pb = momentum(s, p);
    const eb = energies(s, p).e;
    let vmaxB = 0;
    for (let i = 0; i < n; i++) {
      vBefore[i] = p.L * s[S.OM + i] * Math.cos(s[S.TH + i]);
      vmaxB = Math.max(vmaxB, Math.abs(vBefore[i]));
    }
    let any = false;
    let uMax = 0;
    let uMaxNx = 0;
    // 链式传递：反复扫描相邻球对，直到没有新的接近碰撞
    for (let pass = 0; pass < n; pass++) {
      let again = false;
      for (let i = 0; i < n - 1; i++) {
        const th1 = s[S.TH + i];
        let th2 = s[S.TH + i + 1];
        const s1 = Math.sin(th1);
        const c1 = Math.cos(th1);
        // 两球球心距（悬挂点相距 2R，摆长相同）
        let dx = 2 * p.R + p.L * (Math.sin(th2) - s1);
        let dy = p.L * (c1 - Math.cos(th2));
        let d2 = dx * dx + dy * dy;
        const D = 2 * p.R;
        if (d2 > D * D + 1e-12) continue; // 两球没接触
        let d = Math.sqrt(d2);
        // 位置修正：把右球沿切向推开，消除重叠（先修正，再按修正后的角度换算速度，
        // 这样碰撞前后的动量不会被位置修正破坏）
        if (d < D - 1e-9) {
          th2 += (D - d) / p.L;
          s[S.TH + i + 1] = th2;
          dx = 2 * p.R + p.L * (Math.sin(th2) - s1);
          dy = p.L * (c1 - Math.cos(th2));
          d2 = dx * dx + dy * dy;
          d = Math.sqrt(d2);
        }
        const s2 = Math.sin(th2);
        const c2 = Math.cos(th2);
        const nx = dx / d; // 连心线方向（从左球指向右球）
        const ny = dy / d;
        const v1x = p.L * s[S.OM + i] * c1;
        const v1y = p.L * s[S.OM + i] * s1;
        const v2x = p.L * s[S.OM + i + 1] * c2;
        const v2y = p.L * s[S.OM + i + 1] * s2;
        const u = (v1x - v2x) * nx + (v1y - v2y) * ny; // 沿连心线的接近速度
        if (u <= 1e-9) continue; // 没有相互接近
        const m1 = ballMass(i, p);
        const m2 = ballMass(i + 1, p);
        const j = ((1 + p.e) * u) / (1 / m1 + 1 / m2); // 碰撞冲量
        // 新速度 = 旧速度 ∓ 冲量/m·n，再投影回切向（悬线只能承受径向力）
        const n1x = v1x - (j / m1) * nx;
        const n1y = v1y - (j / m1) * ny;
        const n2x = v2x + (j / m2) * nx;
        const n2y = v2y + (j / m2) * ny;
        s[S.OM + i] = (n1x * c1 + n1y * s1) / p.L;
        s[S.OM + i + 1] = (n2x * c2 + n2y * s2) / p.L;
        s[S.ELOSS] += 0.5 * ((m1 * m2) / (m1 + m2)) * (1 - p.e * p.e) * u * u;
        if (u > uMax) {
          uMax = u;
          uMaxNx = Math.abs(nx);
          s[S.LAST_U] = u;
          // 由投影后的实际速度测量恢复系数：分离速度 / 接近速度
          const sep = (p.L * s[S.OM + i + 1] * c2 - p.L * s[S.OM + i] * c1) * nx + (p.L * s[S.OM + i + 1] * s2 - p.L * s[S.OM + i] * s1) * ny;
          s[S.LAST_E] = sep / u;
        }
        again = true;
        any = true;
      }
      if (!again) break;
    }
    // 只有接近速度足够大、且连心线接近水平（正碰）的碰撞才算一次"事件"：
    // 残余的微小碰撞仍然按物理处理，但不计次，也不写入"最近一次碰撞"的读数
    if (any && uMax > EVENT_U && uMaxNx > 0.995) {
      hit = true;
      // 一串"链式传递"可能跨几个子步（球之间有微小间隙时逐对传递）：只算一次事件，
      // 动量/能量的"前"取传递开始前，"后"取传递结束后
      const chain = s[S.T] - s[S.LAST_T] < CHAIN_DT;
      if (!chain) {
        s[S.NCOL] += 1;
        s[S.P_BEFORE] = pb;
        s[S.E_BEFORE] = eb;
        let vmaxB = 0;
        for (let i = 0; i < n; i++) vmaxB = Math.max(vmaxB, Math.abs(vBefore[i]));
        let inN = 0;
        for (let i = 0; i < n; i++) if (Math.abs(vBefore[i]) > 0.15 * vmaxB) inN++;
        s[S.IN_N] = inN;
      }
      refresh(s, p);
      s[S.P_AFTER] = s[S.P];
      s[S.E_AFTER] = s[S.E];
      s[S.LAST_T] = s[S.T];
      // 统计"出去几个球"：以最大速度的 15% 为阈值
      let vmaxA = 0;
      for (let i = 0; i < n; i++) vmaxA = Math.max(vmaxA, Math.abs(p.L * s[S.OM + i]));
      let outN = 0;
      for (let i = 0; i < n; i++) if (Math.abs(p.L * s[S.OM + i]) > 0.15 * vmaxA) outN++;
      s[S.OUT_N] = outN;
    }
    s[S.T] += hs;
  }
  refresh(s, p);
  return hit;
}

/** 解析参考：单摆周期 T = 2π√(L/g) */
export function pendulumPeriod(L, g) {
  return 2 * Math.PI * Math.sqrt(L / g);
}

/** 拉开 angle 角释放时的最大速度 v = √(2gL(1 − cosθ)) */
export function releaseSpeed(L, g, angle) {
  return Math.sqrt(2 * g * L * (1 - Math.cos(angle)));
}
