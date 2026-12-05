// ============================================================================
// 核裂变反应堆物理内核（纯 JS，SI 单位，不依赖 three / DOM）
//   · 点堆动力学（含 6 组缓发中子）：指数积分器 + 阶跃反应性解析解（inhour 方程求根）
//   · 六因子公式：k_eff = k∞·P_f·P_t·P_ε，k∞ = η·p·f；ρ = (k_eff − 1)/k_eff
//   · 裂变中子能谱（Maxwell 分布）、慢化（对数能降 ξ、碰撞次数）
//   · 蒙特卡罗中子输运（简化）：吸收 / 散射减速 / 裂变 / 泄漏，逐代统计 k_eff
// ============================================================================
import { E_CHARGE_MEV } from '../../physics/em.js';

export const NU = 2.43; // ²³⁵U 每次裂变放出的平均中子数 ν
export const E_FISSION_MEV = 200; // 每次裂变释放的能量 (MeV)
export const BETA_TOTAL = 0.0065; // 缓发中子份额 β
export const LAMBDA_PROMPT = 1e-4; // 瞬发中子寿命 Λ (s)
export const E_THERMAL = 0.0253; // 热中子能量 (eV)，对应 293 K
export const T_MAXWELL = 1.29; // 裂变中子谱的 Maxwell 温度 (MeV)
export const E_FAST_REF = 2.0; // 慢化计算用的参考快中子能量 (MeV)
export const P_NOMINAL = 1e6; // 额定热功率 (W)
export const N_NOMINAL = 1e15; // 额定中子数（示意标度）
export const FISSION_RATE_NOMINAL = P_NOMINAL / (E_FISSION_MEV * E_CHARGE_MEV); // 额定裂变率 (1/s)

// —— 6 组缓发中子先驱核（²³⁵U，Keepin 数据）：半衰期 (s) 与相对份额 ——
const RAW_GROUPS = [
  [55.6, 2.31],
  [22.7, 1.53],
  [6.22, 13.7],
  [2.3, 27.6],
  [0.61, 8.05],
  [0.23, 2.29],
];
const RAW_SUM = RAW_GROUPS.reduce((s, g) => s + g[1], 0);
export const DELAYED_GROUPS = RAW_GROUPS.map(([half, w]) => ({
  half,
  lambda: Math.LN2 / half, // 衰变常量 (1/s)
  beta: (BETA_TOTAL * w) / RAW_SUM, // 该组占全部中子的份额
}));
export const N_GROUPS = DELAYED_GROUPS.length;

// ---------------------------------------------------------------------------
// 反应性
// ---------------------------------------------------------------------------
/** 反应性 ρ = (k − 1)/k */
export function reactivity(k) {
  return (k - 1) / k;
}

/** 由反应性反推 k = 1/(1 − ρ) */
export function kFromReactivity(rho) {
  return 1 / (1 - rho);
}

/** 反应性（pcm，1 pcm = 1e-5） */
export function pcm(rho) {
  return rho * 1e5;
}

/** 瞬发跳变：阶跃引入 ρ（ρ < β）后中子数的跃升比 n⁺/n⁻ = β/(β − ρ) */
export function promptJump(rho, beta = BETA_TOTAL) {
  return beta / (beta - rho);
}

/** 瞬发临界时的中子倍增周期 T_p = Λ/(ρ − β) (s) */
export function promptPeriod(rho, beta = BETA_TOTAL, Lambda = LAMBDA_PROMPT) {
  return Lambda / (rho - beta);
}

/** 反应堆稳定周期 T 对应的反应性（inhour 方程）：ρ = Λ/T + Σ β_i/(1 + λ_i·T) */
export function inhourRho(T, beta = BETA_TOTAL, Lambda = LAMBDA_PROMPT) {
  if (!isFinite(T) || T <= 0) return T > 0 ? Infinity : -Infinity;
  let s = Lambda / T;
  for (const g of DELAYED_GROUPS) s += (beta * (g.beta / BETA_TOTAL)) / (1 + g.lambda * T);
  return s;
}

/**
 * 求解稳定周期：ρ > 0 时 T > 0，ρ < 0 时 T < 0（主导衰减周期），ρ = 0 时 T = ∞。
 * 周期由 inhour 方程的 7 个特征根中最接近 0 的"主导根"给出：T = 1/ω_max
 */
export function stablePeriod(rho, beta = BETA_TOTAL, Lambda = LAMBDA_PROMPT) {
  if (!isFinite(rho) || Math.abs(rho) < 1e-12) return Infinity;
  if (!(beta > 0)) return Lambda / rho; // 无缓发中子：T = Λ/ρ
  const w = inhourRoots(rho, beta, Lambda);
  return 1 / w[N_GROUPS];
}

/**
 * 阶跃反应性下点堆动力学的 7 个特征根 ω_j（inhour 方程的根）：
 *   ρ = Λ·ω + Σ β_i·ω/(ω + λ_i)
 * g(ω) 在每个极点区间内严格单调递增，故每个区间恰有一个根
 */
export function inhourRoots(rho, beta = BETA_TOTAL, Lambda = LAMBDA_PROMPT) {
  const lam = DELAYED_GROUPS.map((g) => g.lambda);
  const b = DELAYED_GROUPS.map((g) => beta * (g.beta / BETA_TOTAL));
  const g = (w) => {
    let s = Lambda * w - rho;
    for (let i = 0; i < N_GROUPS; i++) {
      const d = w + lam[i];
      if (Math.abs(d) < 1e-300) return w + lam[i] > 0 ? Infinity : -Infinity;
      s += (b[i] * w) / d;
    }
    return s;
  };
  const out = new Float64Array(N_GROUPS + 1);
  // 极点：−λ_6 < −λ_5 < … < −λ_1 < 0
  const poles = lam.map((l) => -l).sort((x, y) => x - y);
  const bisect = (lo, hi) => {
    let flo = g(lo);
    for (let i = 0; i < 200; i++) {
      const mid = 0.5 * (lo + hi);
      const fm = g(mid);
      if (!isFinite(fm)) {
        hi = mid;
        continue;
      }
      if ((flo > 0) === (fm > 0)) {
        lo = mid;
        flo = fm;
      } else hi = mid;
      if (hi - lo < 1e-14 * (1 + Math.abs(lo) + Math.abs(hi))) break;
    }
    return 0.5 * (lo + hi);
  };
  // 1) (−∞, −λ_6)
  let lo = poles[0] - 1;
  let guard = 0;
  while (g(lo) > 0 && guard++ < 200) lo = poles[0] - (poles[0] - lo) * 4 - 1;
  out[0] = bisect(lo, poles[0]);
  // 2) 每个极点区间
  for (let i = 0; i < N_GROUPS - 1; i++) out[i + 1] = bisect(poles[i], poles[i + 1]);
  // 3) 最后一个区间：ρ ≥ 0 时根在 (0, ∞)；ρ < 0 时根在 (−λ_1, 0)
  if (rho >= 0) {
    let hi = 1;
    guard = 0;
    while (g(hi) < 0 && guard++ < 200) hi *= 4;
    out[N_GROUPS] = bisect(0, hi);
  } else {
    out[N_GROUPS] = bisect(poles[N_GROUPS - 1], 0);
  }
  return out;
}

/** 临界平衡时的先驱核浓度：C_i = β_i·n/(Λ·λ_i) */
export function equilibriumPrecursors(n, beta = BETA_TOTAL, Lambda = LAMBDA_PROMPT, out = new Float64Array(N_GROUPS)) {
  for (let i = 0; i < N_GROUPS; i++) {
    const g = DELAYED_GROUPS[i];
    out[i] = (beta * (g.beta / BETA_TOTAL) * n) / (Lambda * g.lambda);
  }
  return out;
}

/**
 * 点堆动力学（阶跃反应性）的解析解：n(t) = Σ A_j·e^{ω_j t}，
 * C_i(t) = Σ_j (β_i/Λ)·A_j·e^{ω_j t}/(ω_j + λ_i)，系数 A_j 由初始条件解线性方程组得到
 * 返回 { n, C }（C 为长度 6 的数组）
 */
export function pointKineticsAnalytic(rho, n0, C0, t, beta = BETA_TOTAL, Lambda = LAMBDA_PROMPT) {
  const w = inhourRoots(rho, beta, Lambda);
  const m = N_GROUPS + 1;
  // 解 Σ_j A_j = n0；Σ_j (β_i/Λ)·A_j/(ω_j + λ_i) = C0_i
  const A = new Float64Array(m);
  const M = new Float64Array(m * m);
  const rhs = new Float64Array(m);
  for (let j = 0; j < m; j++) M[j] = 1;
  rhs[0] = n0;
  for (let i = 0; i < N_GROUPS; i++) {
    const bi = (beta * (DELAYED_GROUPS[i].beta / BETA_TOTAL)) / Lambda;
    for (let j = 0; j < m; j++) M[(i + 1) * m + j] = bi / (w[j] + DELAYED_GROUPS[i].lambda);
    rhs[i + 1] = C0 ? C0[i] : 0;
  }
  if (!solveLinear(M, rhs, m)) {
    return { n: n0, C: new Float64Array(N_GROUPS) };
  }
  for (let j = 0; j < m; j++) A[j] = rhs[j];
  let n = 0;
  const C = new Float64Array(N_GROUPS);
  for (let j = 0; j < m; j++) {
    const e = A[j] * Math.exp(w[j] * t);
    if (!isFinite(e)) continue;
    n += e;
    for (let i = 0; i < N_GROUPS; i++) {
      const bi = (beta * (DELAYED_GROUPS[i].beta / BETA_TOTAL)) / Lambda;
      C[i] += (bi * e) / (w[j] + DELAYED_GROUPS[i].lambda);
    }
  }
  return { n, C };
}

/** 高斯消元解 m×m 线性方程组（原地修改 M、rhs）；奇异返回 false */
function solveLinear(M, rhs, m) {
  for (let c = 0; c < m; c++) {
    let piv = c;
    let best = Math.abs(M[c * m + c]);
    for (let r = c + 1; r < m; r++) {
      const v = Math.abs(M[r * m + c]);
      if (v > best) {
        best = v;
        piv = r;
      }
    }
    if (!(best > 1e-300)) return false;
    if (piv !== c) {
      for (let k = c; k < m; k++) {
        const t = M[c * m + k];
        M[c * m + k] = M[piv * m + k];
        M[piv * m + k] = t;
      }
      const t = rhs[c];
      rhs[c] = rhs[piv];
      rhs[piv] = t;
    }
    const d = M[c * m + c];
    for (let r = c + 1; r < m; r++) {
      const f = M[r * m + c] / d;
      if (f === 0) continue;
      for (let k = c; k < m; k++) M[r * m + k] -= f * M[c * m + k];
      rhs[r] -= f * rhs[c];
    }
  }
  for (let c = m - 1; c >= 0; c--) {
    let s = rhs[c];
    for (let k = c + 1; k < m; k++) s -= M[c * m + k] * rhs[k];
    rhs[c] = s / M[c * m + c];
  }
  return true;
}

/**
 * 点堆动力学单步（指数积分器）：对角衰减项精确积分，耦合项取步初值
 *   dn/dt = (ρ − β)/Λ·n + Σλ_i·C_i，dC_i/dt = β_i/Λ·n − λ_i·C_i
 * st[off] = n，st[off+1 … off+6] = C_i；src 为外中子源项（1/s）
 * 无条件稳定：Λ = 1e-4 s、步长 1/240 s 时显式欧拉早已发散
 */
export function stepPointKinetics(st, off, rho, dt, beta = BETA_TOTAL, Lambda = LAMBDA_PROMPT, src = 0) {
  const a = (rho - beta) / Lambda;
  const n0 = st[off];
  // n(t) = n0·e^{a·dt} + (S/a)(e^{a·dt} − 1)，S = Σλ_i C_i + src
  let S = src;
  for (let i = 0; i < N_GROUPS; i++) S += DELAYED_GROUPS[i].lambda * st[off + 1 + i];
  let ea;
  let k;
  if (Math.abs(a * dt) < 1e-6) {
    ea = 1 + a * dt + 0.5 * a * dt * a * dt;
    k = dt * (1 + 0.5 * a * dt);
  } else {
    ea = Math.exp(a * dt);
    k = (ea - 1) / a;
  }
  const n1 = n0 * ea + S * k;
  for (let i = 0; i < N_GROUPS; i++) {
    const g = DELAYED_GROUPS[i];
    const bi = (beta * (g.beta / BETA_TOTAL)) / Lambda;
    const el = Math.exp(-g.lambda * dt);
    st[off + 1 + i] = st[off + 1 + i] * el + bi * n0 * ((1 - el) / g.lambda);
  }
  st[off] = n1 > 0 ? n1 : 0;
  return st[off];
}

// ---------------------------------------------------------------------------
// 裂变中子能谱（Maxwell 分布）与慢化
// ---------------------------------------------------------------------------
/** Maxwell 裂变中子谱 χ(E) = 2√(E/π)/T^{1.5}·exp(−E/T)（E、T 同单位） */
export function maxwellSpectrum(E, T = T_MAXWELL) {
  if (!(E > 0)) return 0;
  return (2 * Math.sqrt(E / Math.PI) * Math.exp(-E / T)) / (T * Math.sqrt(T));
}

/** Maxwell 分布的累积分布函数 F(E) = erf(√(E/T)) − 2√(E/πT)·exp(−E/T) */
export function maxwellCdf(E, T = T_MAXWELL) {
  if (!(E > 0)) return 0;
  const x = Math.sqrt(E / T);
  return erf(x) - ((2 * x) / Math.sqrt(Math.PI)) * Math.exp(-x * x);
}

/** 误差函数（Abramowitz–Stegun 7.1.26，绝对误差 < 1.5e-7） */
export function erf(x) {
  const s = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-ax * ax);
  return s * y;
}

/** Maxwell 谱的平均能量 ⟨E⟩ = 3T/2 */
export function maxwellMean(T = T_MAXWELL) {
  return 1.5 * T;
}

/** Maxwell 谱的最概然能量 E_p = T/2 */
export function maxwellMode(T = T_MAXWELL) {
  return 0.5 * T;
}

/**
 * 按 Maxwell 谱抽样裂变中子能量：E = (T/2)·χ²₃，χ²₃ = g₁² + g₂² + g₃²（g 为标准正态）
 * u1..u4 ∈ (0,1) 为随机数
 */
export function sampleFissionEnergy(T, u1, u2, u3, u4) {
  const r1 = Math.sqrt(-2 * Math.log(u1 > 1e-12 ? u1 : 1e-12));
  const p1 = 2 * Math.PI * u2;
  const r2 = Math.sqrt(-2 * Math.log(u3 > 1e-12 ? u3 : 1e-12));
  const p2 = 2 * Math.PI * u4;
  const g1 = r1 * Math.cos(p1);
  const g2 = r1 * Math.sin(p1);
  const g3 = r2 * Math.cos(p2);
  return 0.5 * T * (g1 * g1 + g2 * g2 + g3 * g3);
}

/** 弹性散射的能量损失系数 α = ((A − 1)/(A + 1))² */
export function alpha(A) {
  const k = (A - 1) / (A + 1);
  return k * k;
}

/** 对数能降 ξ = 1 + (A − 1)²/(2A)·ln((A − 1)/(A + 1))；A = 1 时 ξ = 1 */
export function logDecrement(A) {
  if (A <= 1) return 1;
  return 1 + ((A - 1) * (A - 1) * Math.log((A - 1) / (A + 1))) / (2 * A);
}

/** 勒（lethargy）u = ln(E0/E1) */
export function lethargy(E0, E1) {
  return Math.log(E0 / E1);
}

/** 从 E0 慢化到 E1 所需的平均碰撞次数 N = ln(E0/E1)/ξ */
export function collisionsToThermal(E0, E1, A) {
  return lethargy(E0, E1) / logDecrement(A);
}

/** 经过 n 次碰撞后的能量 E_n = E0·α^n（α 为最大能量损失下的剩余比例） */
export function slowingEnergy(E0, n, A) {
  return E0 * alpha(A) ** n;
}

/** 经过 n 次碰撞后的平均能量 ⟨E_n⟩ = E0·exp(−n·ξ)（对数能降的定义） */
export function slowingEnergyAvg(E0, n, A) {
  return E0 * Math.exp(-n * logDecrement(A));
}

/** 慢化剂参数：A 为等效核质量，ξ 为对数能降，label 为显示名 */
export const MODERATORS = {
  water: { id: 'water', label: '轻水 H₂O', A: 1.0, xi: 0.92, aMod: 4.0, mSlow: 2.5, pRefl: 0 },
  graphite: { id: 'graphite', label: '石墨 C', A: 12.0, xi: 0.158, aMod: 0.3, mSlow: 2.6, pRefl: 0 },
};

export function moderatorById(id) {
  return MODERATORS[id] || MODERATORS.water;
}

// ---------------------------------------------------------------------------
// 六因子公式：k_eff = k∞·P_f·P_t·P_ε，k∞ = η·p·f
//   η  每次燃料吸收放出的中子数（中子产额）      ν·Σ_f/(Σ_f + Σ_c)
//   p  共振逃脱概率（慢化过程中不被 ²³⁸U 俘获）   exp(−κ(1−e)/m)
//   f  热中子利用系数（被燃料吸收的比例）        Σ_a,燃料/(Σ_a,燃料 + Σ_a,慢化剂 + Σ_a,控制棒)
//   P_ε 快裂变因子（²³⁸U 的快中子裂变）           1.02 ~ 1.05
//   P_f / P_t  快 / 热中子不泄漏概率               1/(1 + L²·B²)
// 截面取 ²³⁵U 热中子截面（barn）作相对单位，Σ 均按"每燃料原子"计
// ---------------------------------------------------------------------------
export const SIGMA_F = 585; // ²³⁵U 热裂变截面
export const SIGMA_C235 = 99; // ²³⁵U 辐射俘获截面
export const SIGMA_C238 = 2.7; // ²³⁸U 辐射俘获截面
export const A_ROD = 18; // 控制棒全插入时的等效吸收（硼/镉强吸收体）
export const KAPPA_RES = 0.6; // 共振吸收强度
export const EPS0 = 1.02; // 快裂变因子基准
export const EPS1 = 0.03; // 快裂变因子随 ²³⁸U 含量的增量
export const ALPHA_DOPPLER = 4e-4; // 多普勒/空泡负反馈系数 (1/K)
export const T_REF = 600; // 反馈参考温度 (K)
export const GAMMA_HEAT = 120; // 功率 → 燃料升温速率 (K/s 每单位额定功率)
export const TAU_HEAT = 1.0; // 燃料—冷却剂传热时间常数 (s)
export const EXTRAP = 0.02; // 外推长度 (m)
/** 快 / 热中子泄漏系数 (m²)：由蒙特卡罗泄漏统计标定（示意输运的平均自由程约 1 cm） */
export const DIFFUSION = {
  water: { Lf2: 2.3e-4, Lt2: 2e-5 },
  graphite: { Lf2: 2.3e-4, Lt2: 2e-5 },
};
/** 反射层对几何曲率的修正系数（0 = 无反射层，1 = 厚反射层） */
export const REFL_SAVING = 0.28;
export const REFL_LEN = 0.011; // 反射层修正的饱和长度 (m)

export const CORE_SIZES = [
  { id: 0, label: '小堆芯（Φ26 × 30 cm）', Rc: 0.13, Hc: 0.3 },
  { id: 1, label: '中堆芯（Φ32 × 36 cm）', Rc: 0.16, Hc: 0.36 },
  { id: 2, label: '大堆芯（Φ38 × 42 cm）', Rc: 0.19, Hc: 0.42 },
];
export const REFLECTORS = [
  { id: 0, label: '无反射层', thick: 0 },
  { id: 1, label: '薄石墨反射层（2.5 cm）', thick: 0.025 },
  { id: 2, label: '厚石墨反射层（5 cm）', thick: 0.05 },
];

export function coreGeometry(size = 1, refl = 1) {
  const c = CORE_SIZES[size] || CORE_SIZES[1];
  const r = REFLECTORS[refl] || REFLECTORS[1];
  return { Rc: c.Rc, Hc: c.Hc, Rr: c.Rc + r.thick, thick: r.thick };
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

/** 圆柱堆芯的几何曲率 B² = (2.405/(R+d))² + (π/(H+2d))²，含反射层修正 */
export function buckling(geo, refl = 1) {
  const r = REFLECTORS[refl] || REFLECTORS[1];
  const k = 1 - REFL_SAVING * (1 - Math.exp(-r.thick / REFL_LEN));
  const b = (2.405 / (geo.Rc + EXTRAP)) ** 2 + (Math.PI / (geo.Hc + 2 * EXTRAP)) ** 2;
  return b * k;
}

/**
 * 由堆芯参数计算六因子与冷态（无温度反馈）k_eff
 * q: { enrichment(0.007~0.05), moderator('water'|'graphite'), rod(0~1), size(0|1|2), refl(0|1|2) }
 */
export function latticeFactors(q) {
  const e = clamp(Number(q.enrichment) || 0.03, 0.001, 0.2);
  const mod = moderatorById(q.moderator);
  const rod = clamp(Number(q.rod) || 0, 0, 1);
  const size = q.size ?? 1;
  const refl = q.refl ?? 1;
  const geo = coreGeometry(size, refl);
  const sf = SIGMA_F * e; // 裂变截面
  const sc = SIGMA_C235 * e + SIGMA_C238 * (1 - e); // 燃料俘获截面
  const saf = sf + sc; // 燃料总吸收
  const eta = (NU * sf) / saf;
  const eps = EPS0 + EPS1 * (1 - e / 0.05);
  const p = Math.exp((-KAPPA_RES * (1 - e)) / mod.mSlow);
  const f = saf / (saf + mod.aMod + A_ROD * rod);
  const kInf = eta * p * f;
  const B2 = buckling(geo, refl);
  const d = DIFFUSION[mod.id] || DIFFUSION.water;
  const Pf = 1 / (1 + d.Lf2 * B2);
  const Pt = 1 / (1 + d.Lt2 * B2);
  const kGeom = kInf * eps * Pf * Pt;
  return { e, mod, rod, size, refl, geo, sf, sc, saf, eta, eps, p, f, kInf, B2, Pf, Pt, kGeom };
}

/** 温度反馈（多普勒 + 空泡）：k_eff = k_geom·(1 − α·(T_fuel − T_ref)) */
export function kEffWithFeedback(kGeom, Tfuel) {
  const k = kGeom * (1 - ALPHA_DOPPLER * (Tfuel - T_REF));
  return k > 0.05 ? k : 0.05;
}

/** 反应堆状态：功率 n（额定 = 1）对应的热功率 (W) */
export function thermalPower(n) {
  return n * P_NOMINAL;
}

/** 裂变率 (1/s) */
export function fissionRate(n) {
  return n * FISSION_RATE_NOMINAL;
}

/** 堆芯中子总数（示意标度） */
export function neutronPopulation(n) {
  return n * N_NOMINAL;
}

/**
 * 求临界控制棒位置：解 k_geom(rod)·(1 − α(T − T_ref)) = 1（对 rod 单调递减，二分法）
 * 无解返回 null（停堆或超临界）
 */
export function criticalRod(q, Tfuel = T_REF) {
  const f = (rod) => kEffWithFeedback(latticeFactors({ ...q, rod }).kGeom, Tfuel);
  const k0 = f(0);
  const k1 = f(1);
  if (k0 < 1) return null; // 控制棒全拔出仍不能临界
  if (k1 > 1) return null; // 全插入仍不能停堆
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 60; i++) {
    const mid = 0.5 * (lo + hi);
    if (f(mid) > 1) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}

// ---------------------------------------------------------------------------
// 蒙特卡罗中子输运（简化）
//   · 中子在圆柱堆芯内飞行，径向 r < Rc 为堆芯，Rc ≤ r < Rr 为反射层，越过边界即泄漏
//   · 快中子：每次碰撞以概率 p_res 被共振俘获，否则按固定能量损失系数减速（慢化）
//   · 热中子：每次碰撞以概率 p_scatter 继续散射，否则按截面比例发生
//     裂变 / 燃料俘获 / 慢化剂俘获 / 控制棒吸收（控制棒只存在于顶部插入区）
//   · 反射层：少量吸收 + 弹性散射（把中子反射回堆芯，降低泄漏）
//   坐标为堆芯局部坐标：y = 0 为堆芯底面，y = Hc 为顶面
// ---------------------------------------------------------------------------
export const STRIDE = 9; // x, y, z, dx, dy, dz, E(eV), alive, 慢化能量因子
export const V_THERMAL = 0.055; // 热中子示意速度 (m/s)，快中子按 E^0.08 放大
export const TAU_COLL = 0.045; // 平均碰撞时间 (s)：平均自由程 ≈ 1 cm，远小于堆芯尺寸
export const P_SCATTER_TH = 0.55; // 热中子碰撞时继续散射的概率（只影响寿命，不影响 k）
export const ALPHA_REFL = 1.0; // 反射层散射的能量损失系数（石墨反射近似弹性）
export const N_SLOW_VIS = 0.65; // 示意慢化碰撞次数的压缩系数（真实次数见 collisionsToThermal）

/** 中子示意速度：热中子 V_THERMAL，快中子按 (E/E_th)^0.08 平滑放大（2 MeV 时约 0.5 m/s） */
export function neutronSpeed(E) {
  const r = E / E_THERMAL;
  const v = V_THERMAL * Math.pow(r > 1 ? r : 1, 0.08);
  return v > 0.75 ? 0.75 : v;
}

/** xorshift32 伪随机数：状态存放在 state[idx]，保证快照/回溯可复现 */
export function rnd(state, idx) {
  let x = state[idx] | 0;
  if (x === 0) x = 0x1234567;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  state[idx] = x;
  return (x >>> 0) / 4294967296;
}

/** 由堆芯参数生成蒙特卡罗输运环境 */
export function makeEnv(q) {
  const L = latticeFactors(q);
  const { geo, mod } = L;
  // 慢化碰撞次数（示意压缩，上限 18，避免石墨慢化耗时过长）；存活概率恰为 p
  const nSlow = clamp(Math.round((N_SLOW_VIS * lethargy(E_FAST_REF * 1e6, E_THERMAL)) / mod.xi), 6, 18);
  const fSlow = Math.pow(E_THERMAL / (E_FAST_REF * 1e6), 1 / nSlow);
  const pRes = 1 - Math.pow(L.p, 1 / nSlow);
  const nuMc = NU * L.eps; // 含快裂变因子的等效 ν
  // 控制棒吸收按堆芯均匀化处理（与六因子公式的 f 一致），rodY 仅用于画面
  const denom = L.saf + mod.aMod + A_ROD * L.rod;
  return {
    Rc: geo.Rc,
    Rr: geo.Rr,
    Hc: geo.Hc,
    Rc2: geo.Rc * geo.Rc,
    Rr2: geo.Rr * geo.Rr,
    rodY: geo.Hc * (1 - L.rod), // 控制棒插入区：y > rodY（画面用）
    nSlow,
    fSlow,
    pRes,
    nuMc,
    ch: { fiss: L.sf / denom, cap: L.sc / denom, mod: mod.aMod / denom, rod: (A_ROD * L.rod) / denom },
    pScatterTh: P_SCATTER_TH,
    pReflAbs: mod.pRefl,
    alphaRefl: ALPHA_REFL,
    tauColl: TAU_COLL,
    L,
  };
}

/** 各向同性散射：重新抽取方向 */
function scatter(st, off, seed) {
  const c = 2 * rnd(st, seed) - 1;
  const s = Math.sqrt(1 - c * c);
  const p = 2 * Math.PI * rnd(st, seed);
  st[off + 3] = s * Math.cos(p);
  st[off + 4] = c;
  st[off + 5] = s * Math.sin(p);
}

/**
 * 推进一个中子一个时间步。
 * 返回 0 = 仍在飞行；1 = 裂变（被吸收）；2 = 辐射俘获（燃料 / 慢化剂 / 反射层 / 共振）；
 *      3 = 泄漏；4 = 被控制棒吸收
 */
export function stepNeutron(st, off, dt, env, seed) {
  const v = neutronSpeed(st[off + 6]);
  const x = st[off] + st[off + 3] * v * dt;
  const y = st[off + 1] + st[off + 4] * v * dt;
  const z = st[off + 2] + st[off + 5] * v * dt;
  st[off] = x;
  st[off + 1] = y;
  st[off + 2] = z;
  const r2 = x * x + z * z;
  if (r2 > env.Rr2 || y < 0 || y > env.Hc) {
    st[off + 7] = 0;
    return 3;
  }
  if (rnd(st, seed) >= 1 - Math.exp(-dt / env.tauColl)) return 0;
  const E = st[off + 6];
  const thermal = E <= E_THERMAL * 1.05;
  if (r2 >= env.Rc2) {
    // 反射层
    if (rnd(st, seed) < env.pReflAbs) {
      st[off + 7] = 0;
      return 2;
    }
    if (!thermal) st[off + 6] = E * env.alphaRefl;
    scatter(st, off, seed);
    return 0;
  }
  if (!thermal) {
    // 慢化：共振俘获或弹性散射减速（每次碰撞能量按步进因子下降，恰经 nSlow 次碰撞到达热区）
    if (rnd(st, seed) < env.pRes) {
      st[off + 7] = 0;
      return 2;
    }
    st[off + 6] = E * st[off + 8];
    scatter(st, off, seed);
    return 0;
  }
  // 热中子
  if (rnd(st, seed) < env.pScatterTh) {
    scatter(st, off, seed);
    return 0;
  }
  const ch = env.ch;
  const u = rnd(st, seed);
  st[off + 7] = 0;
  if (u < ch.fiss) return 1;
  if (u < ch.fiss + ch.cap) return 2;
  if (u < ch.fiss + ch.cap + ch.mod) return 2;
  return 4;
}

/** 在堆芯内随机取一点（均匀分布），写入 st[off..off+2] */
export function sampleCorePoint(env, st, off, seed) {
  const r = env.Rc * Math.sqrt(rnd(st, seed));
  const a = 2 * Math.PI * rnd(st, seed);
  st[off] = r * Math.cos(a);
  st[off + 1] = env.Hc * rnd(st, seed);
  st[off + 2] = r * Math.sin(a);
}

/** 按 Maxwell 谱抽取裂变中子能量 (eV) */
export function sampleFissionEnergyEv(st, seed, T = T_MAXWELL) {
  return sampleFissionEnergy(T, rnd(st, seed), rnd(st, seed), rnd(st, seed), rnd(st, seed)) * 1e6;
}

/**
 * 在 (x, y, z) 处放出一个能量为 E (eV) 的中子：各向同性方向，
 * 慢化步进因子取 (E_th/E)^(1/nSlow)，保证恰经 nSlow 次碰撞到达热区
 */
export function spawnNeutron(st, off, x, y, z, E, env, seed) {
  st[off] = x;
  st[off + 1] = y;
  st[off + 2] = z;
  st[off + 6] = E;
  st[off + 7] = 1;
  st[off + 8] = E > E_THERMAL * 1.05 ? Math.pow(E_THERMAL / E, 1 / env.nSlow) : 1;
  scatter(st, off, seed);
}

/**
 * 逐代蒙特卡罗统计 k_eff（无种群控制，无偏估计）
 *   每一代跟踪全部中子直到终止；裂变产生的下一代中子数 / 本代中子数 = k_g
 * 返回 { k, err, ks, fissions, absorbed, leaked, rodAbsorbed, generations }
 */
export function kEffMonteCarlo(env, { neutrons = 200, generations = 60, skip = 10, seed = 12345, dt = 1 / 100, maxSteps = 40000 } = {}) {
  const st = new Float64Array(STRIDE + 1);
  const SEED = STRIDE;
  st[SEED] = seed;
  const cap = neutrons * 4;
  let cur = new Float64Array(cap * 3);
  let next = new Float64Array(cap * 3);
  let nCur = Math.min(neutrons, cap);
  for (let i = 0; i < nCur; i++) {
    sampleCorePoint(env, st, 0, SEED);
    cur[i * 3] = st[0];
    cur[i * 3 + 1] = st[1];
    cur[i * 3 + 2] = st[2];
  }
  const ks = [];
  let fiss = 0;
  let absorbed = 0;
  let leaked = 0;
  let rodAbsorbed = 0;
  let leakFast = 0; // 慢化阶段泄漏
  let leakThermal = 0; // 热中子阶段泄漏
  let thermalized = 0; // 到达热能区的中子数
  for (let g = 0; g < generations; g++) {
    let births = 0;
    let nNext = 0;
    for (let i = 0; i < nCur; i++) {
      const o = 0;
      st[o] = cur[i * 3];
      st[o + 1] = cur[i * 3 + 1];
      st[o + 2] = cur[i * 3 + 2];
      spawnNeutron(st, o, st[o], st[o + 1], st[o + 2], sampleFissionEnergyEv(st, SEED), env, SEED);
      let r = 0;
      let steps = 0;
      let wasThermal = false;
      while (r === 0 && steps++ < maxSteps) {
        r = stepNeutron(st, o, dt, env, SEED);
        if (!wasThermal && st[o + 6] <= E_THERMAL * 1.05) {
          wasThermal = true;
          thermalized++;
        }
      }
      if (r === 0) continue; // 超时：极罕见，丢弃
      if (r === 1) {
        fiss++;
        births += env.nuMc;
        if (nNext < cap) {
          // 记录裂变点：ν 个子代中子都从这里出生（能量、方向各自独立抽取）
          next[nNext * 3] = st[o];
          next[nNext * 3 + 1] = st[o + 1];
          next[nNext * 3 + 2] = st[o + 2];
          nNext++;
        }
      } else if (r === 3) {
        leaked++;
        if (wasThermal) leakThermal++;
        else leakFast++;
      } else if (r === 4) rodAbsorbed++;
      else absorbed++;
    }
    if (g >= skip) ks.push(nCur > 0 ? births / nCur : 0);
    if (nNext === 0) break;
    // 下一代固定取 neutrons 个：从裂变点中等概率抽取（等价于在 ν·nNext 个子代中均匀抽样），
    // 使种群规模恒定、统计稳定；k_g = ν·裂变数 / 本代中子数 仍是无偏估计
    for (let i = 0; i < neutrons; i++) {
      const j = Math.min(nNext - 1, Math.floor(rnd(st, SEED) * nNext));
      cur[i * 3] = next[j * 3];
      cur[i * 3 + 1] = next[j * 3 + 1];
      cur[i * 3 + 2] = next[j * 3 + 2];
    }
    nCur = neutrons;
  }
  let mean = 0;
  for (const k of ks) mean += k;
  mean = ks.length ? mean / ks.length : 0;
  let s2 = 0;
  for (const k of ks) s2 += (k - mean) * (k - mean);
  const err = ks.length > 1 ? Math.sqrt(s2 / (ks.length * (ks.length - 1))) : 0;
  const born = generations > 0 ? nCur * (ks.length + skip) : 0;
  return {
    k: mean,
    err,
    ks,
    fissions: fiss,
    absorbed,
    leaked,
    rodAbsorbed,
    generations: ks.length,
    // 不泄漏概率：P_f = 1 − 慢化阶段泄漏 / 出生中子数；P_t = 1 − 热中子泄漏 / 到达热区的中子数
    Pf: born > 0 ? 1 - leakFast / born : 1,
    Pt: thermalized > 0 ? 1 - leakThermal / thermalized : 1,
  };
}
