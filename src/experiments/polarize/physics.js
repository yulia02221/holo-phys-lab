// ============================================================================
// 偏振 · 物理内核（纯 JS，SI 单位，不依赖 three / DOM）
//   · 马吕斯定律：偏振光通过偏振片后光强 I = I₀·cos²θ（θ 为两偏振化方向的夹角）
//   · 三偏振片"消光复活"：在两个正交偏振片之间插入 45° 偏振片，光重新出现
//   · 布儒斯特角：tanθ_B = n₂/n₁，此时 p 偏振光的反射系数为零，反射光为完全线偏振光
//   · 菲涅耳公式给出 s / p 两个分量的反射率
// ============================================================================

/** 状态量布局（Float64Array） */
export const S = {
  I: 0, // 探测器读数（带响应时间，W）
  T: 1, // 仿真时间 (s)
  IDEAL: 2, // 探测器处的理想光强（W）
  RS: 3, // s 分量反射率
  RP: 4, // p 分量反射率
  THT: 5, // 折射角 (rad)
  IR: 6, // 反射光强（W）
  IT: 7, // 透射光强（W）
  N: 8,
};

/** 布儒斯特角 θ_B = arctan(n₂/n₁) */
export function brewsterAngle(n2, n1 = 1) {
  return Math.atan(n2 / n1);
}

/**
 * 菲涅耳反射系数（光从 n₁ 射向 n₂，入射角 thi）
 * 返回 { rs, rp, Rs, Rp, tht }
 */
export function fresnel(n1, n2, thi) {
  const s = Math.sin(thi);
  const sinT = (n1 / n2) * s;
  const tht = Math.asin(Math.max(-1, Math.min(1, sinT)));
  const ci = Math.cos(thi);
  const ct = Math.cos(tht);
  const rs = (n1 * ci - n2 * ct) / (n1 * ci + n2 * ct);
  const rp = (n2 * ci - n1 * ct) / (n2 * ci + n1 * ct);
  return { rs, rp, Rs: rs * rs, Rp: rp * rp, tht };
}

/** 马吕斯链：起偏器 th1 →（中间 th3）→ 检偏器 th2，返回探测器处的光强 */
export function malusChain(p) {
  let I = p.I0 * 0.5; // 自然光通过第一片偏振片后光强减半
  const d1 = p.th3 - p.th1;
  if (p.third) I *= Math.cos(d1) * Math.cos(d1);
  const d2 = p.th2 - (p.third ? p.th3 : p.th1);
  I *= Math.cos(d2) * Math.cos(d2);
  return I;
}

/** 布儒斯特构型：返回反射光强与各分量反射率 */
export function brewsterChain(p) {
  const f = fresnel(1, p.n, p.inc);
  const ws = p.pol === 's' ? 1 : p.pol === 'p' ? 0 : 0.5;
  const wp = p.pol === 'p' ? 1 : p.pol === 's' ? 0 : 0.5;
  const Ir = p.I0 * (ws * f.Rs + wp * f.Rp);
  return { ...f, Ir, It: p.I0 - Ir };
}

/** 探测器处的理想光强（按模式） */
export function idealIntensity(p) {
  return p.mode === 'brewster' ? brewsterChain(p).Ir : malusChain(p);
}

/** 初始化 */
export function initPolarize(s, p) {
  s.fill(0);
  s[S.IDEAL] = idealIntensity(p);
  s[S.I] = s[S.IDEAL];
  if (p.mode === 'brewster') {
    const f = brewsterChain(p);
    s[S.RS] = f.Rs;
    s[S.RP] = f.Rp;
    s[S.THT] = f.tht;
    s[S.IR] = f.Ir;
    s[S.IT] = f.It;
  }
}

/**
 * 推进一个物理步：探测器按一阶响应跟随理想光强（光电二极管的响应时间）。
 *   p: { mode, I0, th1, th2, third, th3, n, inc, pol }
 */
export function stepPolarize(s, p, h) {
  if (!(h > 0)) return;
  const k = 1 - Math.exp(-h / 0.12);
  s[S.IDEAL] = idealIntensity(p);
  s[S.I] += (s[S.IDEAL] - s[S.I]) * k;
  s[S.T] += h;
  if (p.mode === 'brewster') {
    const f = brewsterChain(p);
    s[S.RS] = f.Rs;
    s[S.RP] = f.Rp;
    s[S.THT] = f.tht;
    s[S.IR] = f.Ir;
    s[S.IT] = f.It;
  } else {
    s[S.RS] = 0;
    s[S.RP] = 0;
    s[S.THT] = 0;
    s[S.IR] = 0;
    s[S.IT] = s[S.I];
  }
}
