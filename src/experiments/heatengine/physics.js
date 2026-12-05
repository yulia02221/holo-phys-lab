// ============================================================================
// 热机（斯特林循环）与卡诺极限 · 物理内核（纯 JS，SI 单位，不依赖 three / DOM）
//   · 工质：理想气体（n、γ 可设），气缸由曲柄连杆驱动：V(φ) = V₁ + (V₂ − V₁)·(x(φ) − x_min)/(2r_c)
//   · 循环：等温膨胀（T_h）→ 等容冷却（回热器）→ 等温压缩（T_c）→ 等容加热（回热器）
//           等容换热在曲柄转角的极小窗口内完成（理想回热时与外界无热交换）
//   · 逐分支累加 dW = p·dV 与 dQ = n·C_V·dT + p·dV；每个循环给出净功、吸热、放热与效率
//   · 不可逆损失：回热器效率 < 1（等容换热需由热源/冷源补足）与机械摩擦（损失功排入冷源）
// ============================================================================

export const R_GAS = 8.314462618; // 摩尔气体常量 (J/(mol·K))

export const GASES = [
  { key: 'diatomic', label: '双原子气体（空气，γ = 1.4）', gamma: 1.4 },
  { key: 'monoatomic', label: '单原子气体（氦，γ = 5/3）', gamma: 5 / 3 },
];

/** 等容换热在曲柄转角上占据的半宽（rad） */
export const EPS = 0.05;

/** 状态量布局 */
export const S = {
  PHI: 0, // 曲柄转角（rad）
  W: 1, // 本循环已累计的净功 (J)
  Q_ISO_H: 2, // 本循环等温膨胀吸收的热量 (J)
  Q_ISO_C: 3, // 本循环等温压缩放出的热量 (J，负值)
  Q_RC: 4, // 本循环等容冷却放出的热量 (J，负值)
  Q_RH: 5, // 本循环等容加热吸收的热量 (J)
  T: 6, // 气体温度 (K)
  V: 7, // 气体体积 (m³)
  P: 8, // 气体压强 (Pa)
  ENT: 9, // 气体熵 (J/K)
  NCYC: 10, // 已完成的循环数
  W_TOT: 11, // 累计净功 (J)
  QH_TOT: 12, // 累计吸热 (J)
  W_LAST: 13, // 上一循环的净功 / 吸热 / 放热 / 效率
  QH_LAST: 14,
  QC_LAST: 15,
  ETA_LAST: 16,
  CYC_T: 17, // 本循环已用时间 (s)
  QISOH_LAST: 18, // 上一循环各分支与外界的热交换（未计入回热器回收的部分）
  QISOC_LAST: 19,
  QRC_LAST: 20,
  QRH_LAST: 21,
  N: 22,
};

/** 活塞位移（曲柄销到曲轴中心的"等效距离"）：x(φ) = r_c·cosφ + √(l_r² − r_c²·sin²φ) */
export function pistonX(phi, rc, lr) {
  const s = Math.sin(phi);
  return rc * Math.cos(phi) + Math.sqrt(Math.max(0, lr * lr - rc * rc * s * s));
}

export function gasOf(key) {
  return GASES.find((g) => g.key === key) || GASES[0];
}

/** 定容摩尔热容 C_V = R/(γ − 1) */
export function cvOf(gamma) {
  return R_GAS / (gamma - 1);
}

/**
 * 给定曲柄转角 φ，返回工质的状态。
 *   g: { V1, V2, Th, Tc, rc, lr }（体积 m³，温度 K，曲柄半径与连杆长 m）
 *   返回 { V, T, branch }，branch：0 等温膨胀 / 1 等容冷却 / 2 等温压缩 / 3 等容加热
 */
export function stateAt(phi, g) {
  const x = pistonX(phi, g.rc, g.lr);
  // 曲柄销在 (x_c − r_c·cosφ, r_c·sinφ)，十字头在 x_c − x(φ)：φ = 0 时活塞最靠左（V₁），φ = π 时最靠右（V₂）
  const u = (g.lr + g.rc - x) / (2 * g.rc); // 0（V₁）… 1（V₂）
  const V = g.V1 + (g.V2 - g.V1) * u;
  const e = EPS;
  let T;
  let branch;
  if (phi < e) {
    T = g.Tc + (g.Th - g.Tc) * (0.5 + 0.5 * (phi / e));
    branch = 3;
  } else if (phi < Math.PI - e) {
    T = g.Th;
    branch = 0;
  } else if (phi < Math.PI + e) {
    T = g.Th - (g.Th - g.Tc) * (0.5 + 0.5 * ((phi - Math.PI) / e));
    branch = 1;
  } else if (phi < 2 * Math.PI - e) {
    T = g.Tc;
    branch = 2;
  } else {
    T = g.Tc + (g.Th - g.Tc) * (0.5 * ((phi - (2 * Math.PI - e)) / e));
    branch = 3;
  }
  return { V, T, branch };
}

/** 理想气体的压强与熵 */
export function pressure(n, T, V) {
  return (n * R_GAS * T) / V;
}

export function entropy(n, cv, T, V) {
  return n * cv * Math.log(T) + n * R_GAS * Math.log(V);
}

// ---------------------------------------------------------------------------
// 解析结果（用于与数值积分对比）
// ---------------------------------------------------------------------------

/** 循环净功 W = n·R·(T_h − T_c)·ln(V₂/V₁) */
export function cycleWork(n, Th, Tc, V1, V2) {
  return n * R_GAS * (Th - Tc) * Math.log(V2 / V1);
}

/** 回热器效率 regen 时，热源每循环供给的热量 Q_h */
export function cycleHeatIn(n, cv, Th, Tc, V1, V2, regen) {
  return n * R_GAS * Th * Math.log(V2 / V1) + (1 - regen) * n * cv * (Th - Tc);
}

/** 冷源每循环接收的热量 Q_c（不含摩擦损失） */
export function cycleHeatOut(n, cv, Th, Tc, V1, V2, regen) {
  return n * R_GAS * Tc * Math.log(V2 / V1) + (1 - regen) * n * cv * (Th - Tc);
}

/** 卡诺极限 η_C = 1 − T_c/T_h */
export function carnotEfficiency(Th, Tc) {
  return 1 - Tc / Th;
}

/** 计入摩擦损失后的效率 η = W·(1 − loss)/Q_h */
export function cycleEfficiency(n, cv, Th, Tc, V1, V2, regen, loss) {
  const W = cycleWork(n, Th, Tc, V1, V2);
  const Qh = cycleHeatIn(n, cv, Th, Tc, V1, V2, regen);
  return Qh > 0 ? (W * (1 - loss)) / Qh : 0;
}

// ---------------------------------------------------------------------------
// 数值推进
// ---------------------------------------------------------------------------

/** 初始化状态：曲柄停在等温膨胀的起点 */
export function initEngine(s, g) {
  s.fill(0);
  s[S.PHI] = EPS;
  const st = stateAt(EPS, g);
  s[S.T] = st.T;
  s[S.V] = st.V;
  s[S.P] = pressure(g.n, st.T, st.V);
  s[S.ENT] = entropy(g.n, cvOf(g.gamma), st.T, st.V);
}

/**
 * 推进一个时间步：把转角增量再细分为若干小段，逐段用梯形法则累加功与热量。
 *   g: { n, gamma, V1, V2, Th, Tc, rc, lr, regen, loss, omega }
 *   返回 true 表示本步完成了一个循环（状态量里已写入上一循环的结果）
 */
export function stepEngine(s, g, h) {
  const cv = cvOf(g.gamma);
  const dphi = g.omega * h;
  const n = Math.max(1, Math.min(64, Math.ceil(dphi / 0.004)));
  const d = dphi / n;
  let phi = s[S.PHI];
  let done = false;
  for (let i = 0; i < n; i++) {
    // 小段在循环终点处再切一刀，保证每个循环恰好覆盖 [EPS, 2π + EPS]，温度与熵严格回到初值
    let rem = d;
    while (rem > 1e-12) {
      const toEnd = 2 * Math.PI + EPS - phi;
      const step = Math.min(rem, toEnd);
      const a = stateAt(phi, g);
      const b = stateAt(phi + step, g);
      const Tm = 0.5 * (a.T + b.T);
      const Vm = 0.5 * (a.V + b.V);
      const pm = (g.n * R_GAS * Tm) / Vm;
      const dV = b.V - a.V;
      const dT = b.T - a.T;
      const dW = pm * dV;
      const dQ = g.n * cv * dT + dW;
      s[S.W] += dW;
      if (b.branch === 0) s[S.Q_ISO_H] += dQ;
      else if (b.branch === 2) s[S.Q_ISO_C] += dQ;
      else if (b.branch === 1) s[S.Q_RC] += dQ;
      else s[S.Q_RH] += dQ;
      phi += step;
      rem -= step;
      s[S.CYC_T] += (h / n) * (step / d);
      if (phi >= 2 * Math.PI + EPS - 1e-9) {
        // —— 一个循环结束：结算 ——
        phi = EPS;
        const qRh = s[S.Q_RH];
        const qRc = -s[S.Q_RC];
        const Qh = s[S.Q_ISO_H] + (1 - g.regen) * qRh;
        const Qc = -s[S.Q_ISO_C] + (1 - g.regen) * qRc + s[S.W] * g.loss;
        s[S.W_LAST] = s[S.W];
        s[S.QH_LAST] = Qh;
        s[S.QC_LAST] = Qc;
        s[S.QISOH_LAST] = s[S.Q_ISO_H];
        s[S.QISOC_LAST] = s[S.Q_ISO_C];
        s[S.QRC_LAST] = s[S.Q_RC];
        s[S.QRH_LAST] = s[S.Q_RH];
        s[S.ETA_LAST] = Qh > 0 ? (s[S.W] * (1 - g.loss)) / Qh : 0;
        s[S.W_TOT] += s[S.W] * (1 - g.loss);
        s[S.QH_TOT] += Qh;
        s[S.NCYC] += 1;
        s[S.W] = 0;
        s[S.Q_ISO_H] = 0;
        s[S.Q_ISO_C] = 0;
        s[S.Q_RC] = 0;
        s[S.Q_RH] = 0;
        s[S.CYC_T] = 0;
        done = true;
      }
    }
  }
  s[S.PHI] = phi;
  const st = stateAt(phi, g);
  s[S.T] = st.T;
  s[S.V] = st.V;
  s[S.P] = pressure(g.n, st.T, st.V);
  s[S.ENT] = entropy(g.n, cv, st.T, st.V);
  return done;
}
