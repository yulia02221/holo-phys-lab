// ============================================================================
// 惠斯通电桥（滑线式）· 物理内核（纯 JS，SI 单位，不依赖 three / DOM）
//   · 四个桥臂：R₁、R₂（滑线的两段）、R₃（标准电阻）、Rₓ（待测电阻）
//   · 检流计接在两个中间节点之间：I_g = 0 时电桥平衡，R₁·Rₓ = R₂·R₃
//   · 用节点电压法解三节点网络（电源内阻 r、检流计内阻 R_g 都计入）
//   · 检流计指针按二阶阻尼系统响应，读数有真实的时间延迟
// ============================================================================

/** 状态量布局（Float64Array） */
export const S = {
  VA: 0, // 电源正极节点电位 (V)
  VC: 1, // R₁–R₃ 节点电位 (V)
  VD: 2, // R₂–Rₓ 节点电位 (V)
  IG: 3, // 检流计电流 (A)，C → D 为正
  NEEDLE: 4, // 指针偏转角 (rad)
  NEEDLEV: 5, // 指针角速度 (rad/s)
  T: 6, // 仿真时间 (s)
  R1: 7, // 滑线左段电阻 (Ω)
  R2: 8, // 滑线右段电阻 (Ω)
  RXM: 9, // 由当前滑片位置算出的 Rₓ = R₃·R₂/R₁ (Ω)
  UNBAL: 10, // 不平衡度 (R₁Rₓ − R₂R₃)/(R₁Rₓ)
  SENS: 11, // 灵敏度 dI_g/dx (A/m)
  I1: 12, // R₁ 支路电流 (A)
  I2: 13, // R₂ 支路电流 (A)
  I3: 14, // R₃ 支路电流 (A)
  IX: 15, // Rₓ 支路电流 (A)
  ISRC: 16, // 电源输出电流 (A)
  N: 17,
};

/** 检流计满偏电流 (A) 与指针最大偏转角 (rad) */
export const I_FS = 5e-3;
export const TH_MAX = 0.9;

/** 滑线两段电阻：滑片位置 pos ∈ (0,1) */
export function arms(p) {
  const R1 = Math.max(1e-6, p.Rw * p.pos);
  const R2 = Math.max(1e-6, p.Rw * (1 - p.pos));
  return { R1, R2 };
}

/** 平衡时滑片应在的位置 pos = R₃/(R₃ + Rₓ) */
export function balancePos(p) {
  return p.R3 / (p.R3 + p.Rx);
}

/** 由滑片位置反推待测电阻 Rₓ = R₃·(1 − pos)/pos */
export function rxFromPos(p) {
  return (p.R3 * (1 - p.pos)) / p.pos;
}

/** 求解三节点网络：返回各节点电位与支路电流 */
export function solve(p) {
  const { R1, R2 } = arms(p);
  const R3 = p.R3;
  const Rx = p.Rx;
  const Rg = Math.max(1e-6, p.Rg);
  const r = Math.max(1e-6, p.r);
  const E = p.E;
  // 滑线电桥拓扑（V_B = 0）：
  //   A：滑线左端 + R₃ 的一端 + 电源正极
  //   C：滑片（R₁ 与 R₂ 的节点）+ 检流计一端
  //   D：R₃ 与 Rₓ 的节点 + 检流计另一端
  //   B：滑线右端 + Rₓ 的一端 + 电源负极
  //   A: (V_A − V_C)/R₁ + (V_A − V_D)/R₃ + (V_A − E)/r = 0
  //   C: (V_C − V_A)/R₁ + V_C/R₂ + (V_C − V_D)/R_g = 0
  //   D: (V_D − V_A)/R₃ + V_D/Rₓ + (V_D − V_C)/R_g = 0
  const m = [
    [1 / R1 + 1 / R3 + 1 / r, -1 / R1, -1 / R3, E / r],
    [-1 / R1, 1 / R1 + 1 / R2 + 1 / Rg, -1 / Rg, 0],
    [-1 / R3, -1 / Rg, 1 / R3 + 1 / Rx + 1 / Rg, 0],
  ];
  // 高斯消元（列主元）
  for (let c = 0; c < 3; c++) {
    let piv = c;
    for (let k = c + 1; k < 3; k++) if (Math.abs(m[k][c]) > Math.abs(m[piv][c])) piv = k;
    if (piv !== c) {
      const t = m[c];
      m[c] = m[piv];
      m[piv] = t;
    }
    const d = m[c][c];
    if (Math.abs(d) < 1e-18) continue;
    for (let k = c + 1; k < 3; k++) {
      const f = m[k][c] / d;
      for (let j = c; j < 4; j++) m[k][j] -= f * m[c][j];
    }
  }
  const x = [0, 0, 0];
  for (let i = 2; i >= 0; i--) {
    let s = m[i][3];
    for (let j = i + 1; j < 3; j++) s -= m[i][j] * x[j];
    x[i] = Math.abs(m[i][i]) > 1e-18 ? s / m[i][i] : 0;
  }
  const [VA, VC, VD] = x;
  return {
    VA,
    VC,
    VD,
    IG: (VC - VD) / Rg,
    I1: (VA - VC) / R1,
    I2: VC / R2,
    I3: (VA - VD) / R3,
    IX: VD / Rx,
    ISRC: (E - VA) / r,
    R1,
    R2,
  };
}

/** 灵敏度 dI_g/dx（数值差分，A/m） */
export function sensitivity(p) {
  const d = 1e-4;
  const a = solve({ ...p, pos: Math.max(1e-4, p.pos - d) }).IG;
  const b = solve({ ...p, pos: Math.min(1 - 1e-4, p.pos + d) }).IG;
  return Math.abs(b - a) / (2 * d * p.Lw);
}

/** 初始化 */
export function initBridge(s, p) {
  s.fill(0);
  const r = solve(p);
  s[S.VA] = r.VA;
  s[S.VC] = r.VC;
  s[S.VD] = r.VD;
  s[S.IG] = r.IG;
  s[S.R1] = r.R1;
  s[S.R2] = r.R2;
  s[S.RXM] = rxFromPos(p);
  s[S.UNBAL] = (r.R1 * p.Rx - r.R2 * p.R3) / (r.R1 * p.Rx);
  s[S.SENS] = sensitivity(p);
  s[S.I1] = r.I1;
  s[S.I2] = r.I2;
  s[S.I3] = r.I3;
  s[S.IX] = r.IX;
  s[S.ISRC] = r.ISRC;
  s[S.NEEDLE] = Math.max(-TH_MAX, Math.min(TH_MAX, (r.IG / I_FS) * TH_MAX));
  s[S.NEEDLEV] = 0;
}

/**
 * 推进一个物理步：网络是纯代数（立即跟随参数），指针按二阶阻尼系统响应。
 *   p: { Lw, Rw, pos, R3, Rx, E, r, Rg }
 */
export function stepBridge(s, p, h) {
  if (!(h > 0)) return;
  const r = solve(p);
  s[S.VA] = r.VA;
  s[S.VC] = r.VC;
  s[S.VD] = r.VD;
  s[S.IG] = r.IG;
  s[S.R1] = r.R1;
  s[S.R2] = r.R2;
  s[S.RXM] = rxFromPos(p);
  s[S.UNBAL] = (r.R1 * p.Rx - r.R2 * p.R3) / (r.R1 * p.Rx);
  s[S.SENS] = sensitivity(p);
  s[S.I1] = r.I1;
  s[S.I2] = r.I2;
  s[S.I3] = r.I3;
  s[S.IX] = r.IX;
  s[S.ISRC] = r.ISRC;
  s[S.T] += h;
  // 检流计指针：θ'' = ω²(θ_eq − θ) − 2ζω·θ'，ω = 2π·f，ζ ≈ 0.62（略欠阻尼，有真实过冲）
  const w = 2 * Math.PI * 2.6;
  const z = 0.62;
  const eq = Math.max(-TH_MAX, Math.min(TH_MAX, (r.IG / I_FS) * TH_MAX));
  const n = Math.max(1, Math.ceil((h * w) / 0.05));
  const hs = h / n;
  for (let i = 0; i < n; i++) {
    const acc = w * w * (eq - s[S.NEEDLE]) - 2 * z * w * s[S.NEEDLEV];
    s[S.NEEDLEV] += acc * hs;
    s[S.NEEDLE] += s[S.NEEDLEV] * hs;
    if (s[S.NEEDLE] > TH_MAX) {
      s[S.NEEDLE] = TH_MAX;
      s[S.NEEDLEV] = 0;
    } else if (s[S.NEEDLE] < -TH_MAX) {
      s[S.NEEDLE] = -TH_MAX;
      s[S.NEEDLEV] = 0;
    }
  }
}
