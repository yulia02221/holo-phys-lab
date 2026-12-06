// ============================================================================
// 氢原子光谱与玻尔模型 · 物理内核（纯 JS，SI 单位，不依赖 three / DOM）
//   · 玻尔能级：E_n = −13.6 eV / n²
//   · 跃迁光子：1/λ = R_∞·(1/n₁² − 1/n₂²)（n₂ > n₁），R_∞ = 1.097×10⁷ m⁻¹
//   · 线系：n₁ = 1 赖曼（紫外）、2 巴尔末（可见）、3 帕邢（红外）…
//   · 光栅分光：m·λ = d·sinθ；谱线宽度由狭缝角宽度决定
//   · 激发阈值：只有激发能 ≤ 入射电子能量的能级才能被激发（决定哪些谱线出现）
// ============================================================================

export const R_INF = 1.097373157e7; // 里德伯常数 (m⁻¹)
export const E_ION = 13.605693; // 氢原子电离能 (eV)
export const H_PLANCK = 6.62607015e-34; // 普朗克常量 (J·s)
export const C_LIGHT = 2.99792458e8; // 光速 (m/s)
export const EV = 1.602176634e-19; // 电子伏 (J)

/** 状态量布局（Float64Array） */
export const S = {
  TH: 0, // 望远镜转角 (rad)
  I: 1, // 探测器读数（相对强度）
  T: 2, // 仿真时间 (s)
  WL: 3, // 该角度对应的波长 (m)
  PH: 4, // 光子飞行动画进度 0→1
  NPH: 5, // 已探测到的光子数
  EXC: 6, // 电子所处状态：1 = 激发态 n₂，0 = 基态 n₁
  TCYC: 7, // 光子循环计时 (s)
  LASTT: 8, // 上一子步的循环内时间（判断光子是否到达）
  N: 9,
};

/** 玻尔能级 E_n = −13.6/n² eV */
export function levelEnergy(n) {
  return -E_ION / (n * n);
}

/** 从基态激发到第 n 能级所需的能量 (eV) */
export function excitationEnergy(n) {
  return E_ION * (1 - 1 / (n * n));
}

/** 波数 1/λ = R(1/n₁² − 1/n₂²) (m⁻¹) */
export function wavenumber(n1, n2) {
  return R_INF * (1 / (n1 * n1) - 1 / (n2 * n2));
}

/** 跃迁波长 (m) */
export function wavelength(n1, n2) {
  return 1 / wavenumber(n1, n2);
}

/** 跃迁光子能量 (eV) */
export function photonEnergy(n1, n2) {
  return E_ION * (1 / (n1 * n1) - 1 / (n2 * n2));
}

/** 跃迁频率 (Hz) */
export function frequency(n1, n2) {
  return C_LIGHT * wavenumber(n1, n2);
}

/** 线系名称 */
export function seriesName(n1) {
  return ['', '赖曼', '巴尔末', '帕邢', '布拉开', '普丰德'][n1] || `n₁ = ${n1}`;
}

/** 是否在可见光范围（380–780 nm） */
export function isVisible(wl) {
  const nm = wl * 1e9;
  return nm >= 380 && nm <= 780;
}

/** 波长 → RGB（可见光用近似色表；紫外偏紫、红外偏暗红） */
export function colorOf(wl) {
  const nm = wl * 1e9;
  if (nm < 380) return { rgb: [0.35, 0.2, 0.75], visible: false, name: '紫外' };
  if (nm > 780) return { rgb: [0.45, 0.08, 0.05], visible: false, name: '红外' };
  let r = 0;
  let g = 0;
  let b = 0;
  if (nm < 440) {
    r = -(nm - 440) / (440 - 380);
    b = 1;
  } else if (nm < 490) {
    g = (nm - 440) / (490 - 440);
    b = 1;
  } else if (nm < 510) {
    g = 1;
    b = -(nm - 510) / (510 - 490);
  } else if (nm < 580) {
    r = (nm - 510) / (580 - 510);
    g = 1;
  } else if (nm < 645) {
    r = 1;
    g = -(nm - 645) / (645 - 580);
  } else {
    r = 1;
  }
  let f = 1;
  if (nm < 420) f = 0.3 + (0.7 * (nm - 380)) / 40;
  else if (nm > 700) f = 0.3 + (0.7 * (780 - nm)) / 80;
  return { rgb: [r * f, g * f, b * f], visible: true, name: '可见光' };
}

/** 全部跃迁谱线（n₁ = 1…5，n₂ ≤ 7），强度 ∝ 1/n₂³ */
export function allLines(nMax = 7) {
  const out = [];
  for (let n1 = 1; n1 <= 5; n1++) {
    for (let n2 = n1 + 1; n2 <= nMax; n2++) out.push({ n1, n2, wl: wavelength(n1, n2), A: 1 / (n2 * n2 * n2) });
  }
  return out;
}

/** 在给定激发能量下实际出现的谱线 */
export function activeLines(p) {
  return allLines().filter((l) => excitationEnergy(l.n2) <= p.Ee + 1e-9);
}

/** 望远镜转角 θ 处对应的波长 λ = d·sinθ/m */
export function wavelengthAt(p, theta) {
  return (p.d * Math.sin(theta)) / p.order;
}

/** 谱线宽度（波长单位，m）：由狭缝角宽度决定 */
export function lineSigma(p, theta) {
  const dTheta = p.slit / 1000 / (2 * p.arm); // 狭缝角宽度的一半 (rad)
  return ((p.d * Math.cos(theta)) / p.order) * dTheta;
}

/** 探测器处的相对光强（各谱线的高斯轮廓叠加） */
export function intensityAt(p, theta) {
  const wl = wavelengthAt(p, theta);
  const sg = Math.max(1e-12, lineSigma(p, theta));
  let I = 0;
  for (const l of activeLines(p)) {
    const dx = wl - l.wl;
    I += l.A * Math.exp(-(dx * dx) / (2 * sg * sg));
  }
  return I;
}

/** 初始化 */
export function initHydrogen(s, p) {
  s.fill(0);
  s[S.TH] = p.theta;
  s[S.WL] = wavelengthAt(p, p.theta);
  s[S.I] = intensityAt(p, p.theta);
  s[S.EXC] = 1;
}

/**
 * 推进一个物理步。返回 'photon' 表示本步有一个光子到达探测器。
 *   p: { n1, n2, d, theta, order, slit, arm, Ee }
 */
export function stepHydrogen(s, p, h) {
  if (!(h > 0)) return null;
  const k = 1 - Math.exp(-h / 0.08);
  s[S.TH] += (p.theta - s[S.TH]) * k;
  s[S.WL] = wavelengthAt(p, s[S.TH]);
  s[S.I] += (intensityAt(p, s[S.TH]) - s[S.I]) * (1 - Math.exp(-h / 0.1));
  s[S.T] += h;
  // 光子循环：激发态停留 → 跃迁发光 → 光子飞向探测器 → 重新激发
  const cyc = 1.6;
  const tPrev = s[S.TCYC] % cyc;
  s[S.TCYC] += h;
  const t = s[S.TCYC] % cyc;
  s[S.LASTT] = t;
  s[S.EXC] = t < 0.3 ? 1 : t < 1.3 ? 0 : (t - 1.3) / 0.3;
  s[S.PH] = t < 0.3 ? 0 : Math.min(1, (t - 0.3) / 1.0);
  let ev = null;
  if (tPrev < 1.3 && t >= 1.3) {
    s[S.NPH] += 1;
    ev = 'photon';
  }
  return ev;
}

/** 由记录点拟合里德伯常数：1/λ = R·(1/n₁² − 1/n₂²)，过原点最小二乘 */
export function rydbergFit(points) {
  let sxy = 0;
  let sxx = 0;
  for (const pt of points) {
    const x = 1 / (pt.n1 * pt.n1) - 1 / (pt.n2 * pt.n2);
    const y = 1 / pt.wl;
    sxy += x * y;
    sxx += x * x;
  }
  return sxx > 0 ? sxy / sxx : 0;
}
