// ============================================================================
// 威尔逊云室物理内核（纯 JS，不依赖 three / DOM）
//   · 带电粒子在气体中的电离能量损失（Bethe–Bloch 简化式）与韧致辐射
//   · α 粒子的射程–能量经验关系 R = 0.32·E^1.5 cm 及其微分得到的阻止本领
//   · 相对论动量、回旋半径 r = p/(qB)、正负电子的相反偏转
//   · 沿径迹按电离密度产生雾滴（凝结核），雾滴扩散、在清除电场中漂移并蒸发
//   · 由径迹采样点做圆拟合反推曲率半径与动量（Kåsa 最小二乘）
// 单位约定：能量参数一律以 MeV 计（核物理惯例），其余物理量
//   （长度 m、磁感应强度 T、动量 kg·m/s、压强 Pa、时间 s、电荷 C）均为 SI 单位
// ============================================================================
import { QE, C_LIGHT, ME, MU, E_CHARGE_MEV } from '../../physics/em.js';

export { QE, C_LIGHT, ME, MU };

export const MEV = E_CHARGE_MEV; // 1 MeV 对应的焦耳
export const P_STD = 101325; // 标准大气压 (Pa)
export const ALPHA_MASS = 6.6446573357e-27; // ⁴He 核质量 (kg)
export const M_ALPHA = (ALPHA_MASS * C_LIGHT * C_LIGHT) / MEV; // ≈ 3727.4 MeV
export const M_E = (ME * C_LIGHT * C_LIGHT) / MEV; // 0.511 MeV
export const M_MU = (MU * C_LIGHT * C_LIGHT) / MEV; // 105.66 MeV

export const W_ION = 34e-6; // 空气中产生一对离子的平均能量 (MeV)
export const RHO_AIR = 1.204e-3; // 标准状况空气密度 (g/cm³)
export const Z_OVER_A = 0.5; // 空气的 Z/A
export const I_AIR = 85.7e-6; // 空气的平均激发能 (MeV)
export const K_BB = 0.307075; // Bethe–Bloch 常量 (MeV·cm²/mol)
export const X0_AIR = 36.62; // 空气的辐射长度 (m)

export const ALPHA_A = 0.32; // α 射程–能量关系系数 (cm·MeV^-1.5)
export const ALPHA_N = 1.5; // α 射程–能量关系指数
export const E_MIN = 5e-3; // 粒子停止阈值 (MeV)

export const PLATE_GAP = 0.1; // 清除电极间距 (m)
export const MU_DROP = 2e-5; // 雾滴在清除电场中的有效迁移率 (m²/V·s，示意值)
export const K_VIS = 300; // 示意雾滴产生率系数（每个雾滴代表大量离子对）
export const VIS_EXP = 0.55; // 雾滴产生率对电离密度的压缩指数
export const SIGMA_BASE = 0.25e-3; // 径迹初始横向展宽的基准 (m)
export const SIGMA_DELTA = 1.6e-3; // δ 电子造成的附加展宽上限 (m)
export const DIFFUSION = 1.2e-3; // 雾滴扩散系数 (m/√s)

export const PSTRIDE = 59; // 每个粒子占用的状态量个数
export const NPTS = 12; // 用于曲率拟合的路径采样点数
export const NCURVE = 8; // 能量–路程曲线采样点数
export const DSTRIDE = 7; // 每个雾滴占用的状态量个数

/**
 * 粒子种类：q 带符号（决定磁场中的偏转方向），m 为静质量 (kg)
 *   eMin / eMax：源能量的有效范围 (MeV)
 */
export const PARTICLES = [
  { id: 'alpha', index: 0, label: 'α 粒子（⁴He²⁺）', short: 'α', z: 2, m: ALPHA_MASS, q: 2 * QE, eMin: 4, eMax: 8, eDef: 5, spread: 1.5 * (Math.PI / 180) },
  { id: 'beta-', index: 1, label: 'β⁻ 粒子（电子）', short: 'β⁻', z: -1, m: ME, q: -QE, eMin: 0.1, eMax: 2, eDef: 1, spread: 4 * (Math.PI / 180) },
  { id: 'beta+', index: 2, label: 'β⁺ 粒子（正电子）', short: 'β⁺', z: 1, m: ME, q: QE, eMin: 0.1, eMax: 2, eDef: 1, spread: 4 * (Math.PI / 180) },
  { id: 'muon', index: 3, label: '宇宙线 μ 子', short: 'μ', z: -1, m: MU, q: -QE, eMin: 500, eMax: 10000, eDef: 2000, spread: 0 },
];

/** 按 id（字符串）、序号或粒子对象取粒子定义 */
export function particleOf(id) {
  if (id && typeof id === 'object' && 'z' in id) return id;
  if (typeof id === 'number') return PARTICLES[Math.max(0, Math.min(PARTICLES.length - 1, Math.round(id)))];
  return PARTICLES.find((p) => p.id === id) || PARTICLES[0];
}

// ---------------------------------------------------------------------------
// 射程与阻止本领
// ---------------------------------------------------------------------------
/**
 * α 粒子在空气中的射程 (m)：R = 0.32·E^1.5 cm（E 以 MeV 计），
 * 并按气体压强反比缩放（射程 ∝ 1/ρ ∝ 1/p）
 */
export function alphaRange(E, p = P_STD) {
  const e = Math.max(0, E);
  return ALPHA_A * Math.pow(e, ALPHA_N) * 1e-2 * (P_STD / Math.max(1, p));
}

/**
 * α 粒子的阻止本领 −dE/dx (MeV/m)：由射程律微分得到 S = 1/(dR/dE)
 *   S = 1/(a·n·E^(n−1))，与 Bethe–Bloch 在 4–8 MeV 区间的积分结果一致
 */
export function alphaStoppingPower(E, p = P_STD) {
  const e = Math.max(1e-6, E);
  const dRdE = ALPHA_A * ALPHA_N * Math.pow(e, ALPHA_N - 1) * 1e-2 * (P_STD / Math.max(1, p));
  return 1 / dRdE;
}

/** Bethe–Bloch 的对数因子 L = ln(1 + 2m_e c²β²γ²/I) − β²（用 ln(1+x) 形式保证低能时非负） */
export function betheLog(beta2, gamma2, I = I_AIR) {
  return Math.log1p((2 * M_E * beta2 * gamma2) / I) - beta2;
}

/**
 * 相对论性阻止本领（Bethe–Bloch 简化式），返回 MeV/m
 *   −dE/dx = K·(Z/A)·(z²/β²)·L(β)·ρ
 */
export function betheStoppingPower(kind, E, p = P_STD) {
  const pt = particleOf(kind);
  const g = gammaOf(E, pt.m);
  const b2 = Math.max(1e-9, 1 - 1 / (g * g));
  const L = Math.max(0.05, betheLog(b2, g * g));
  const rho = RHO_AIR * (Math.max(1, p) / P_STD);
  return K_BB * Z_OVER_A * ((pt.z * pt.z) / b2) * L * rho * 100;
}

/**
 * 韧致辐射能量损失率 (MeV/m)：−dE/dx_rad ≈ E / X₀（辐射长度近似），仅对电子有效
 */
export function bremsstrahlungLoss(kind, E, p = P_STD) {
  const pt = particleOf(kind);
  if (pt.id !== 'beta-' && pt.id !== 'beta+') return 0;
  return (Math.max(0, E) / X0_AIR) * (Math.max(1, p) / P_STD);
}

/**
 * 阻止本领（电离能量损失率）−dE/dx (MeV/m)
 *   α 粒子：由射程–能量经验关系微分得到；电子与 μ 子：Bethe–Bloch 简化式
 */
export function energyLossRate(kind, E, p = P_STD) {
  const pt = particleOf(kind);
  return pt.id === 'alpha' ? alphaStoppingPower(E, p) : betheStoppingPower(pt, E, p);
}

/** 总能量损失率 = 电离 + 韧致辐射 (MeV/m) */
export function totalLossRate(kind, E, p = P_STD) {
  return energyLossRate(kind, E, p) + bremsstrahlungLoss(kind, E, p);
}

/** 单位长度上产生的离子对数 (1/m) = (−dE/dx)/W */
export function ionPairsPerMeter(kind, E, p = P_STD) {
  return energyLossRate(kind, E, p) / W_ION;
}

/**
 * 示意雾滴产生率 (1/m)：与电离密度的 0.55 次方成正比
 *   真实的离子对数（α 约 10⁵ 对/条）无法逐一绘制，这里按 (−dE/dx)^0.55 压缩，
 *   使 α 与 β 径迹的雾滴数都落在可见范围内，同时保持"电离越密、雾滴越多"的趋势
 */
export function dropletsPerMeter(kind, E, p = P_STD, sat = 2, visScale = 1) {
  const s = energyLossRate(kind, E, p);
  return K_VIS * (Math.max(0, sat) / 2) * Math.pow(Math.max(0, s), VIS_EXP) * Math.max(0, visScale);
}

/** 连续慢化（CSDA）射程 (m)：对总能量损失率做数值积分 */
export function csdaRange(kind, E0, p = P_STD, n = 400) {
  const pt = particleOf(kind);
  const E = Math.max(0, E0);
  if (!(E > 0)) return 0;
  const h = E / n;
  let R = 0;
  for (let i = 0; i < n; i++) {
    const e = Math.max(1e-6, E - (i + 0.5) * h);
    R += h / Math.max(1e-12, totalLossRate(pt, e, p));
  }
  return R;
}

/** 径迹的初始横向展宽 σ₀ (m)：随电离密度增大（δ 电子的射程更长） */
export function trackWidth(kind, E, p = P_STD) {
  const s = energyLossRate(kind, E, p);
  return SIGMA_BASE + SIGMA_DELTA * Math.min(1, Math.sqrt(Math.max(0, s) / 100));
}

/** 径迹的预期路程 (m)：α 取射程，β 与 μ 子取腔体尺度的典型路程（用于曲线采样间隔） */
export function expectedPath(kind, E0, p = P_STD) {
  const pt = particleOf(kind);
  if (pt.id === 'alpha') return Math.max(1e-3, alphaRange(E0, p) * 1.02);
  return 0.32;
}

/** 雾滴随时间的横向展宽 (m)：σ(τ) = σ₀ + D·√τ（径迹随时间变粗） */
export function trackSpread(sigma0, age) {
  return sigma0 + DIFFUSION * Math.sqrt(Math.max(0, age));
}

// ---------------------------------------------------------------------------
// 相对论运动学
// ---------------------------------------------------------------------------
/** 洛伦兹因子 γ = 1 + E/(m c²)（E 为动能） */
export function gammaOf(E, m) {
  return 1 + (Math.max(0, E) * MEV) / (m * C_LIGHT * C_LIGHT);
}

/** 相对论速度比 β = v/c */
export function betaOf(E, m) {
  const g = gammaOf(E, m);
  return Math.sqrt(Math.max(0, 1 - 1 / (g * g)));
}

/** 粒子速度 v = βc (m/s) */
export function speedOf(E, m) {
  return betaOf(E, m) * C_LIGHT;
}

/** 相对论动量 p = √(E(E + 2mc²))/c (kg·m/s) */
export function relativisticMomentum(E, m) {
  const e = Math.max(0, E) * MEV;
  const mc2 = m * C_LIGHT * C_LIGHT;
  return Math.sqrt(e * (e + 2 * mc2)) / C_LIGHT;
}

/** 动量，单位 MeV/c */
export function momentumMeV(E, m) {
  return (relativisticMomentum(E, m) * C_LIGHT) / MEV;
}

/** 回旋半径 r = p/(|q|·B) (m)；B = 0 时返回 Infinity */
export function cyclotronRadius(p, q, B) {
  const b = Math.abs(B);
  return b > 1e-12 ? Math.abs(p) / (Math.abs(q) * b) : Infinity;
}

/** 由实测曲率半径反推动量 p = |q|·B·r (kg·m/s) */
export function momentumFromRadius(r, q, B) {
  return Math.abs(q) * Math.abs(B) * Math.abs(r);
}

// ---------------------------------------------------------------------------
// 清除电场与雾滴寿命
// ---------------------------------------------------------------------------
/** 清除电场强度 E = U/d (V/m) */
export function clearingField(V) {
  return Math.max(0, V) / PLATE_GAP;
}

/** 雾滴在清除电场中的漂移速度 v = μ·E (m/s) */
export function driftSpeed(V) {
  return MU_DROP * clearingField(V);
}

/** 清除电压对雾滴密度的抑制因子（离子被电场迅速扫走，来不及成核） */
export function densityFactor(V) {
  return 1 - 0.45 * Math.min(1, Math.max(0, V) / 300);
}

/** 雾滴寿命 (s)：1.0–1.8 s 的随机分布，清除电压越高寿命越短 */
export function dropletLifetime(V, u) {
  const base = 1.0 + 0.8 * Math.min(1, Math.max(0, u));
  return base * Math.max(0.35, 1 - 0.45 * Math.min(1, Math.max(0, V) / 300));
}

// ---------------------------------------------------------------------------
// 随机数：xorshift32，状态存放在 s[i]（无符号 32 位，可精确存入 Float64）
// ---------------------------------------------------------------------------
export function rnd(s, i) {
  let x = s[i] | 0;
  if (x === 0) x = 0x1234567;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  s[i] = x;
  return (x >>> 0) / 4294967296;
}

// ---------------------------------------------------------------------------
// 粒子沿路径的推进
//   状态布局（PSTRIDE = 59）：
//     0 x  1 y  2 z  3 dx  4 dy  5 dz  6 E  7 s  8 alive  9 kind  10 E0
//     11 ion  12 ndrop  13 sumW2  14 npts  15 lastS  16 dropAcc  17 ncurve  18 curveEvery
//     19…42  曲率拟合用的路径点 (x, z)，共 NPTS = 12 个
//     43…58  能量–路程曲线采样 (s, E)，共 NCURVE = 8 个
//   推进以"路径长度"为自变量：方向按 dθ = (qB/p)·ds 精确旋转，能量按 −dE/dx 扣减
// ---------------------------------------------------------------------------
export const OFF_X = 0;
export const OFF_Y = 1;
export const OFF_Z = 2;
export const OFF_DX = 3;
export const OFF_DY = 4;
export const OFF_DZ = 5;
export const OFF_E = 6;
export const OFF_S = 7;
export const OFF_ALIVE = 8;
export const OFF_KIND = 9;
export const OFF_E0 = 10;
export const OFF_ION = 11;
export const OFF_NDROP = 12;
export const OFF_SUMW2 = 13;
export const OFF_NPTS = 14;
export const OFF_LASTS = 15;
export const OFF_DROPACC = 16;
export const OFF_NCURVE = 17;
export const OFF_CURVE_EVERY = 18;
export const OFF_PTS = 19;
export const OFF_CURVE = 19 + NPTS * 2;

/**
 * 沿路径推进一个带电粒子 ds (m)
 *   env: { p, half, yMin, yMax, sat, visScale, dens, clearV, fitEvery, curveEvery,
 *          s, dropBase, dropN, iDrop, iSeed }
 *   返回 0 = 仍在飞行；1 = 能量耗尽而停止；2 = 飞出腔体
 */
export function stepParticle(st, off, ds, B, env = {}) {
  const s = env.s || null;
  const p = env.p ?? P_STD;
  const pt = particleOf(st[off + OFF_KIND]);
  const half = env.half ?? 0.125;
  const yMin = env.yMin ?? 0.165;
  const yMax = env.yMax ?? 0.265;
  const sat = env.sat ?? 2;
  const visScale = env.visScale ?? 1;
  const dens = env.dens ?? 1;
  const clearV = env.clearV ?? 0;
  const fitEvery = env.fitEvery ?? 2e-3;
  const curveEvery = st[off + OFF_CURVE_EVERY] > 0 ? st[off + OFF_CURVE_EVERY] : (env.curveEvery ?? 1e-2);
  let x = st[off + OFF_X];
  let y = st[off + OFF_Y];
  let z = st[off + OFF_Z];
  let dx = st[off + OFF_DX];
  let dy = st[off + OFF_DY];
  let dz = st[off + OFF_DZ];
  let E = st[off + OFF_E];
  let sPath = st[off + OFF_S];
  let ion = st[off + OFF_ION];
  let ndrop = st[off + OFF_NDROP];
  let sumW2 = st[off + OFF_SUMW2];
  let npts = st[off + OFF_NPTS];
  let lastS = st[off + OFF_LASTS];
  let dropAcc = st[off + OFF_DROPACC];
  let ncurve = st[off + OFF_NCURVE];
  let exit = 0;

  // 子步数：保证每步的回旋角与能量变化都足够小
  const S0 = totalLossRate(pt, E, p);
  const r0 = cyclotronRadius(relativisticMomentum(E, pt.m), pt.q, B);
  let nSub = 1;
  if (isFinite(r0) && r0 > 0) nSub = Math.max(nSub, Math.ceil(ds / (0.06 * r0)));
  nSub = Math.max(nSub, Math.ceil((S0 * ds) / (0.02 * Math.max(E, 1e-6))));
  if (!(nSub >= 1) || !isFinite(nSub)) nSub = 1;
  if (nSub > 64) nSub = 64;
  const h = ds / nSub;

  for (let k = 0; k < nSub; k++) {
    // 磁场沿 +y：洛伦兹力使方向在 x–z 平面内旋转，dθ/ds = qB/p
    const mom = relativisticMomentum(E, pt.m);
    const dth = ((pt.q * B) / Math.max(1e-30, mom)) * h;
    const c = Math.cos(dth);
    const sn = Math.sin(dth);
    const ndx = dx * c - dz * sn;
    const ndz = dx * sn + dz * c;
    dx = ndx;
    dz = ndz;
    const nrm = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
    dx /= nrm;
    dy /= nrm;
    dz /= nrm;
    // 能量损失（Heun 二阶格式）
    const S1 = totalLossRate(pt, E, p);
    const E1 = Math.max(1e-6, E - S1 * h);
    const S2 = totalLossRate(pt, E1, p);
    const dE = Math.min(0.5 * (S1 + S2) * h, E);
    E -= dE;
    ion += dE / W_ION;
    x += dx * h;
    y += dy * h;
    z += dz * h;
    sPath += h;

    // 电离 → 雾滴（沿径迹按电离密度随机产生）
    const sigma0 = trackWidth(pt, Math.max(E, 1e-3), p);
    dropAcc += dropletsPerMeter(pt, Math.max(E, 1e-3), p, sat, visScale) * dens * h;
    while (dropAcc >= 1) {
      dropAcc -= 1;
      ndrop++;
      sumW2 += sigma0 * sigma0;
      if (s && env.dropBase != null && env.dropN > 0) {
        const di = s[env.iDrop] | 0;
        const o = env.dropBase + di * DSTRIDE;
        s[o] = x;
        s[o + 1] = y;
        s[o + 2] = z;
        s[o + 3] = 0;
        s[o + 4] = dropletLifetime(clearV, rnd(s, env.iSeed));
        s[o + 5] = sigma0;
        s[o + 6] = pt.index;
        s[env.iDrop] = (di + 1) % env.dropN;
      }
    }
    // 曲率拟合用的路径点（只取径迹起始的一段）
    if (npts < NPTS && sPath - lastS >= fitEvery) {
      const o = off + OFF_PTS + npts * 2;
      st[o] = x;
      st[o + 1] = z;
      npts++;
      lastS = sPath;
    }
    // 能量–路程曲线采样
    if (ncurve < NCURVE && sPath >= (ncurve + 1) * curveEvery) {
      const o = off + OFF_CURVE + ncurve * 2;
      st[o] = sPath;
      st[o + 1] = E;
      ncurve++;
    }
    if (E <= E_MIN) {
      exit = 1;
      break;
    }
    if (x * x + z * z > half * half || y < yMin || y > yMax) {
      exit = 2;
      break;
    }
  }

  st[off + OFF_X] = x;
  st[off + OFF_Y] = y;
  st[off + OFF_Z] = z;
  st[off + OFF_DX] = dx;
  st[off + OFF_DY] = dy;
  st[off + OFF_DZ] = dz;
  st[off + OFF_E] = E;
  st[off + OFF_S] = sPath;
  st[off + OFF_ION] = ion;
  st[off + OFF_NDROP] = ndrop;
  st[off + OFF_SUMW2] = sumW2;
  st[off + OFF_NPTS] = npts;
  st[off + OFF_LASTS] = lastS;
  st[off + OFF_DROPACC] = dropAcc;
  st[off + OFF_NCURVE] = ncurve;
  return exit;
}

/** 径迹的平均横向宽度 (m)：由雾滴初始展宽的均方根给出 */
export function measuredWidth(st, off) {
  const n = st[off + OFF_NDROP];
  return n > 0 ? Math.sqrt(st[off + OFF_SUMW2] / n) : 0;
}

// ---------------------------------------------------------------------------
// 雾滴：老化、漂移与蒸发
//   状态布局（DSTRIDE = 7）：0 x₀  1 y₀  2 z₀  3 年龄  4 寿命  5 σ₀  6 粒子种类
// ---------------------------------------------------------------------------
/**
 * 老化全部雾滴并回收已蒸发的（寿命置 0），返回存活数
 *   drift：清除电场引起的漂移速度 (m/s)，yMax：腔体上边界
 */
export function stepDroplets(s, base, n, dt, drift = 0, yMax = Infinity) {
  let alive = 0;
  for (let i = 0; i < n; i++) {
    const o = base + i * DSTRIDE;
    const life = s[o + 4];
    if (!(life > 0)) continue;
    const age = s[o + 3] + dt;
    if (age >= life || s[o + 1] + drift * age > yMax) {
      s[o + 3] = 0;
      s[o + 4] = 0;
      continue;
    }
    s[o + 3] = age;
    alive++;
  }
  return alive;
}

/** 由固定的伪随机序列生成每个雾滴槽位的扩散方向（单位球内，竖直分量压扁）与径向因子 */
export function buildDirectionTable(n, seed = 20260101) {
  const dx = new Float32Array(n);
  const dy = new Float32Array(n);
  const dz = new Float32Array(n);
  const s = new Float64Array(2);
  s[0] = seed | 0;
  s[1] = 0x51ed270b;
  for (let i = 0; i < n; i++) {
    const a = 2 * Math.PI * rnd(s, 0);
    const g = Math.sqrt(rnd(s, 1)); // 径向因子：中心密、边缘疏
    dx[i] = Math.cos(a) * g;
    dz[i] = Math.sin(a) * g;
    dy[i] = (rnd(s, 0) * 2 - 1) * 0.35 * g; // 竖直分量压扁：径迹保持在灵敏层内
  }
  return { dx, dy, dz };
}

// ---------------------------------------------------------------------------
// 发射方向
// ---------------------------------------------------------------------------
/**
 * 放射源的发射方向（单位矢量），写入 out[0..2]
 *   az：源的方位角 (rad)；tilt：相对"径向向内"的偏转角 (rad)；
 *   spread：随机展宽的锥半角 (rad)；u1、u2 ∈ [0,1) 为随机数
 */
export function sourceDirection(az, tilt, spread, u1, u2, out) {
  const a = az + Math.PI + tilt;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const th = spread * Math.sqrt(Math.max(0, Math.min(1, u1)));
  const ph = 2 * Math.PI * u2;
  const st = Math.sin(th);
  const ct = Math.cos(th);
  // 基矢：e1 = 水平发射方向，e2 = 水平垂直方向，e3 = 竖直方向
  out[0] = ct * c + st * Math.cos(ph) * -s;
  out[1] = st * Math.sin(ph);
  out[2] = ct * s + st * Math.cos(ph) * c;
  const n = Math.sqrt(out[0] * out[0] + out[1] * out[1] + out[2] * out[2]) || 1;
  out[0] /= n;
  out[1] /= n;
  out[2] /= n;
  return out;
}

// ---------------------------------------------------------------------------
// 曲率半径的测量：Kåsa 最小二乘圆拟合
// ---------------------------------------------------------------------------
function solve3(a11, a12, a13, a21, a22, a23, a31, a32, a33, b1, b2, b3) {
  const det = a11 * (a22 * a33 - a23 * a32) - a12 * (a21 * a33 - a23 * a31) + a13 * (a21 * a32 - a22 * a31);
  if (!(Math.abs(det) > 1e-30)) return null;
  const x = (b1 * (a22 * a33 - a23 * a32) - a12 * (b2 * a33 - a23 * b3) + a13 * (b2 * a32 - a22 * b3)) / det;
  const y = (a11 * (b2 * a33 - a23 * b3) - b1 * (a21 * a33 - a23 * a31) + a13 * (a21 * b3 - b2 * a31)) / det;
  const z = (a11 * (a22 * b3 - b2 * a32) - a12 * (a21 * b3 - b2 * a31) + b1 * (a21 * a32 - a22 * a31)) / det;
  return [x, y, z];
}

/**
 * 对径迹采样点 pts = [x₀, z₀, x₁, z₁, …]（共 n 个点）做圆拟合
 *   返回 { cx, cz, r, sgn }：圆心、半径与偏转方向符号
 *   sgn = +1 表示在 x–z 平面内逆时针偏转（正电荷在 +y 磁场中的偏转方向）
 */
export function fitCircle(pts, n, off = 0) {
  if (!(n >= 4)) return null;
  let mx = 0;
  let mz = 0;
  for (let i = 0; i < n; i++) {
    mx += pts[off + i * 2];
    mz += pts[off + i * 2 + 1];
  }
  mx /= n;
  mz /= n;
  let su = 0;
  let sv = 0;
  let suu = 0;
  let svv = 0;
  let suv = 0;
  let suuu = 0;
  let suuv = 0;
  let suvv = 0;
  let svvv = 0;
  for (let i = 0; i < n; i++) {
    const u = pts[off + i * 2] - mx;
    const v = pts[off + i * 2 + 1] - mz;
    su += u;
    sv += v;
    suu += u * u;
    svv += v * v;
    suv += u * v;
    suuu += u * u * u;
    suuv += u * u * v;
    suvv += u * v * v;
    svvv += v * v * v;
  }
  // 法方程：[suu suv su; suv svv sv; su sv n]·[a b c]ᵀ = [suuu+suvv; suuv+svvv; suu+svv]ᵀ
  const sol = solve3(suu, suv, su, suv, svv, sv, su, sv, n, suuu + suvv, suuv + svvv, suu + svv);
  if (!sol) return null;
  const cu = sol[0] / 2;
  const cv = sol[1] / 2;
  const rr = sol[2] + cu * cu + cv * cv;
  if (!(rr > 0) || !isFinite(rr)) return null;
  // 偏转方向：相邻弦矢量叉积之和的符号
  let cross = 0;
  for (let i = 0; i + 2 < n; i++) {
    const ax = pts[off + (i + 1) * 2] - pts[off + i * 2];
    const az = pts[off + (i + 1) * 2 + 1] - pts[off + i * 2 + 1];
    const bx = pts[off + (i + 2) * 2] - pts[off + (i + 1) * 2];
    const bz = pts[off + (i + 2) * 2 + 1] - pts[off + (i + 1) * 2 + 1];
    cross += ax * bz - az * bx;
  }
  return { cx: cu + mx, cz: cv + mz, r: Math.sqrt(rr), sgn: cross >= 0 ? 1 : -1 };
}
