// ============================================================================
// 戴维森-革末电子衍射 · 物理内核（纯 JS，SI 单位，不依赖 three / DOM）
//   · 德布罗意关系：λ = h/p，加速电压 U 下 p = √(2·m_e·e·U·(1 + eU/(2m_e c²)))（含相对论修正）
//   · 布拉格公式：2·d·sinθ = n·λ，θ 为掠射角（探测器角 φ = 2θ）
//   · 衍射峰：φ_n = 2·arcsin(n·λ/(2d))
//   · 强度：各级布拉格峰按高斯轮廓叠加
// ============================================================================

export const H_PLANCK = 6.62607015e-34;
export const M_E = 9.1093837e-31;
export const EV = 1.602176634e-19;
export const C_LIGHT = 2.99792458e8;

/** 状态量布局（Float64Array） */
export const S = {
  PHI: 0, // 探测器角 (rad)
  I: 1, // 相对强度
  LAM: 2, // 电子波长 (m)
  NPK: 3, // 最近峰对应的级次
  DPK: 4, // 探测器角与最近峰的偏差 (rad)
  T: 5,
  N: 6,
};

/** 德布罗意波长（含相对论修正） */
export function deBroglie(U) {
  const eU = EV * U;
  const p = Math.sqrt(2 * M_E * eU * (1 + eU / (2 * M_E * C_LIGHT * C_LIGHT)));
  return H_PLANCK / p;
}

/** 布拉格掠射角 θ = arcsin(nλ/(2d))；不存在时返回 NaN */
export function braggAngle(d, lam, n = 1) {
  const s = (n * lam) / (2 * d);
  return s <= 1 ? Math.asin(s) : NaN;
}

/** 第 n 级衍射峰的探测器角 φ_n = 2θ */
export function peakAngle(p, n = 1) {
  const th = braggAngle(p.d, p.lam, n);
  return Number.isFinite(th) ? 2 * th : NaN;
}

/** 各级衍射峰（n = 1…3） */
export function peaks(p) {
  const out = [];
  for (let n = 1; n <= 3; n++) {
    const phi = peakAngle(p, n);
    if (Number.isFinite(phi) && phi <= Math.PI) out.push({ n, phi, A: 1 / (n * n) });
  }
  return out;
}

/** 探测器角 φ 处的相对强度 */
export function intensity(p, phi) {
  const sg = p.sig;
  let I = 0;
  for (const pk of peaks(p)) {
    const dx = phi - pk.phi;
    I += pk.A * Math.exp(-(dx * dx) / (2 * sg * sg));
  }
  return I;
}

/** 由衍射峰位置反推晶面间距 d = nλ/(2·sin(φ/2)) */
export function latticeFromPeak(p, phi, n = 1) {
  return (n * p.lam) / (2 * Math.sin(phi / 2));
}

/** 初始化 */
export function initDavisson(s, p) {
  s.fill(0);
  s[S.PHI] = p.phi;
  s[S.LAM] = p.lam;
  s[S.I] = intensity(p, p.phi);
  const pk = peaks(p);
  let best = null;
  for (const q of pk) if (!best || Math.abs(q.phi - p.phi) < Math.abs(best.phi - p.phi)) best = q;
  s[S.NPK] = best ? best.n : 0;
  s[S.DPK] = best ? p.phi - best.phi : NaN;
}

/**
 * 推进一个物理步：探测器按一阶响应跟随目标角度。
 *   p: { U, d, phi, sig }
 */
export function stepDavisson(s, p, h) {
  if (!(h > 0)) return;
  const k = 1 - Math.exp(-h / 0.08);
  s[S.PHI] += (p.phi - s[S.PHI]) * k;
  s[S.LAM] = p.lam;
  s[S.I] = intensity(p, s[S.PHI]);
  const pk = peaks(p);
  let best = null;
  for (const q of pk) if (!best || Math.abs(q.phi - s[S.PHI]) < Math.abs(best.phi - s[S.PHI])) best = q;
  s[S.NPK] = best ? best.n : 0;
  s[S.DPK] = best ? s[S.PHI] - best.phi : NaN;
  s[S.T] += h;
}
