// ============================================================================
// 弗兰克-赫兹实验物理内核（纯 JS，SI 单位，不依赖 three / DOM）
//   · 热阴极发射（Richardson 定律）与空间电荷限制
//   · 电子在阴极—栅极间的加速电场中运动，与气体原子碰撞：
//       弹性碰撞（动能损失 2m_e/M）与非弹性碰撞（动能 ≥ E* 时把 E* 交给原子）
//   · 栅极—板极间的减速电压 U_g：只有动能 > e·U_g 的电子能到达板极形成板流
//   · 板流随加速电压出现周期性下降：相邻峰间距 = E*/e（汞 4.9 V，氩 18.3 V）
//   · 平均自由程 λ = kT/(√2·π·d²·p) 决定碰撞概率与峰谷的尖锐程度
//
// 能量记账一律用"伏特"（电子动能 E/e），长度用米，电流用安培。
// ============================================================================
import { QE, ME, K_BOLTZMANN } from '../../physics/em.js';

export { QE, ME, K_BOLTZMANN };

export const EV = QE; // 1 eV 对应的焦耳
export const AMU = 1.6605390666e-27; // 原子质量单位 (kg)
export const TORR = 133.322368; // 1 Torr 对应的帕斯卡

// —— 真实弗兰克-赫兹管的几何 ——
export const GAP_CG = 8e-3; // 阴极—栅极距离（加速区）(m)
export const GAP_GA = 3e-3; // 栅极—板极距离（减速区）(m)
export const MAX_INEL = 13; // 单个电子最多可发生的非弹性碰撞次数（60 V / 4.9 eV ≈ 12）

// —— 阴极发射 ——
export const T_REF = 1900; // 灯丝温度基准 (K)
export const I_REF = 2.0e-6; // 基准温度下的发射电流 (A)
export const W_EFF = 1.5 * EV; // 阴极有效逸出功（氧化物阴极）
export const U_C = 22; // 空间电荷限制的特征电压 (V)

/**
 * 气体：Estar 为第一激发能；d 为气体动理论碰撞直径；mass 为原子质量
 *   汞：4.9 eV（253.7 nm 紫外跃迁）；氩：18.3 eV
 */
export const GASES = [
  { id: 'hg', name: '汞', symbol: 'Hg', label: '汞 Hg（4.9 eV）', Estar: 4.9 * EV, d: 3.0e-10, mass: 200.59 * AMU, wave: 253.7 },
  { id: 'ar', name: '氩', symbol: 'Ar', label: '氩 Ar（18.3 eV）', Estar: 18.3 * EV, d: 3.4e-10, mass: 39.948 * AMU, wave: 696.5 },
];

export function gasById(id) {
  return GASES.find((g) => g.id === id) || GASES[0];
}

/** 第一激发能 E* (J)；gas 可以是 id 或气体对象 */
export function excitationEnergy(gas) {
  return (typeof gas === 'string' ? gasById(gas) : gas).Estar;
}

/** 相邻峰间距 = E* / e (V) */
export function peakSpacing(gas) {
  return excitationEnergy(gas) / QE;
}

/** 碰撞截面 σ = π·d² (m²) */
export function collisionCrossSection(gas) {
  const d = (typeof gas === 'string' ? gasById(gas) : gas).d;
  return Math.PI * d * d;
}

/** 气体数密度 n = p/(kT) (1/m³) */
export function numberDensity(p, T) {
  return p / (K_BOLTZMANN * T);
}

/** 平均自由程 λ = kT/(√2·π·d²·p) (m)；p 为压强 (Pa)，d 为碰撞直径 (m) */
export function meanFreePath(p, T, d) {
  return (K_BOLTZMANN * T) / (Math.SQRT2 * Math.PI * d * d * Math.max(1e-9, p));
}

/** 气体的平均自由程（便捷封装） */
export function gasMeanFreePath(p, T, gas) {
  return meanFreePath(p, T, (typeof gas === 'string' ? gasById(gas) : gas).d);
}

/** 飞行距离 L 内至少发生一次碰撞的概率 P = 1 − exp(−L/λ) */
export function collisionProbability(L, lambda) {
  return 1 - Math.exp(-L / Math.max(1e-12, lambda));
}

/** 弹性碰撞的动能损失分数 2m_e/M（电子质量远小于原子质量） */
export function elasticLossFraction(gas) {
  return (2 * ME) / (typeof gas === 'string' ? gasById(gas) : gas).mass;
}

/** 电子在电压 U 下获得的动能 e·U (J) */
export function energyGain(U) {
  return QE * U;
}

/** 电子速度 v = √(2E/m) (m/s)，E 为焦耳 */
export function speedOf(E) {
  return Math.sqrt((2 * Math.max(0, E)) / ME);
}

/** 电子速度 v = √(2·e·u/m) (m/s)，u 为以伏特计的动能 */
export function speedOfV(u) {
  return Math.sqrt((2 * Math.max(0, u) * QE) / ME);
}

// ---------------------------------------------------------------------------
// 阴极发射
// ---------------------------------------------------------------------------
/** Richardson 发射电流 I = I₀·(T/T₀)²·exp(−W/k·(1/T − 1/T₀)) (A) */
export function richardsonCurrent(Tf) {
  return I_REF * (Tf / T_REF) ** 2 * Math.exp((-W_EFF / K_BOLTZMANN) * (1 / Tf - 1 / T_REF));
}

/** 空间电荷限制因子：低电压下 I ∝ U^{3/2}（Child–Langmuir），高电压下趋于 1 */
export function spaceChargeFactor(Ua) {
  const x = Math.max(0, Ua) / U_C;
  return 1 - Math.exp(-(x ** 1.5));
}

/** 阴极实际发射电流 (A) */
export function emissionCurrent(Tf, Ua) {
  return richardsonCurrent(Tf) * spaceChargeFactor(Ua);
}

// ---------------------------------------------------------------------------
// 热初动能分布（一维麦克斯韦：轴向动能的分布函数为 erf(√(E/kT))）
// ---------------------------------------------------------------------------
export function erf(x) {
  const s = x < 0 ? -1 : 1;
  const a = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * a);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-a * a);
  return s * y;
}

export function erfInv(q) {
  if (!(q > 0)) return 0;
  if (q >= 1) return 6;
  let lo = 0;
  let hi = 6;
  for (let i = 0; i < 64; i++) {
    const mid = 0.5 * (lo + hi);
    if (erf(mid) < q) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}

export const N_TH = 24; // 热初动能的分位数个数（用于解析公式的求积）
const _UQ = (() => {
  const out = new Float64Array(N_TH);
  for (let i = 0; i < N_TH; i++) out[i] = erfInv((i + 0.5) / N_TH) ** 2;
  return out;
})();

/** 第 i 个热初动能分位数 E/kT（单位：kT） */
export function unitThermalQuantile(i, n = N_TH) {
  return n === N_TH ? _UQ[i] : erfInv((i + 0.5) / n) ** 2;
}

// ---------------------------------------------------------------------------
// 低差异序列：让碰撞抽样在统计上远比纯随机平滑（与光电效应实验同一思路）
// ---------------------------------------------------------------------------
const A1 = 0.7548776662466927;
const A2 = 0.5698402909980532;
const B1 = 0.6180339887498949; // 黄金比：电子序号方向的一维序列（分布最均匀）
const B2 = 0.4142135623730951;

/** 二维 Kronecker 序列：第 n 个电子的第 k 次碰撞事件所用的均匀数 ∈ [0,1) */
export function lattice(n, k) {
  const v = n * A1 + k * A2;
  return v - Math.floor(v);
}

/**
 * 非弹性碰撞"过冲距离"专用的序列：第 n 个电子的第 j 次非弹性碰撞
 *   对同一次扫描内的所有电子，j 几乎相同，因此它在 n 方向上退化为一维黄金比序列，
 *   使"到达板极的比例"这一关键统计量的涨落远小于纯随机抽样
 */
export function latticeOver(n, j) {
  const v = n * B1 + j * B2;
  return v - Math.floor(v);
}

function mod(a, m) {
  const r = a % m;
  return r < 0 ? r + m : r;
}

// ---------------------------------------------------------------------------
// 单个电子的解析轨迹（"干跑"）：由自由程序列决定非弹性碰撞的位置
//   匀强加速场中电子动能随位置线性增长：u(x) = u₀ + (U_a/d)·x − n(x)·U*
//   碰撞事件是速率为 1/λ 的泊松过程；动能 ≥ U* 时发生非弹性碰撞（原子被激发）
//   返回的 uGrid 为到达栅极时的动能（伏特）
// ---------------------------------------------------------------------------
const _sim = { uGrid: 0, nInel: 0, nElas: 0, loss: 0, pos: new Float64Array(MAX_INEL) };

/**
 * @param u0     初始动能（伏特）
 * @param Ua     加速电压 (V)
 * @param lambda 平均自由程 (m)
 * @param d      阴极—栅极距离 (m)
 * @param Us     激发能 E* / e (V)
 * @param delta  弹性碰撞的动能损失分数
 * @param nSeq   电子序号（决定低差异序列的起点）
 * @returns 共享的临时对象 { uGrid, nInel, nElas, loss, pos }
 */
export function simulateElectron(u0, Ua, lambda, d, Us, delta, nSeq) {
  const g = Ua / d;
  const pos = _sim.pos;
  _sim.uGrid = u0;
  _sim.nInel = 0;
  _sim.nElas = 0;
  _sim.loss = 0;
  if (!(g > 0)) return _sim;
  let x = 0;
  let u = u0;
  let k = 0; // 碰撞事件序号
  let j = 0; // 非弹性碰撞序号
  let nElas = 0;
  let loss = 0;
  for (let guard = 0; guard < 20000; guard++) {
    const toGrid = d - x;
    const L1 = (Us - u) / g; // 到达下一个激发阈值还需飞过的距离
    const ell = -lambda * Math.log(1 - lattice(nSeq, k));
    k++;
    if (L1 >= toGrid) {
      // 激发阈值在栅极之后：这段路上只可能发生弹性碰撞
      if (ell >= toGrid) {
        u += g * toGrid;
        break;
      }
      u += g * ell;
      const du = u * delta;
      u -= du;
      loss += du;
      x += ell;
      nElas++;
      continue;
    }
    if (ell < L1) {
      // 弹性碰撞：只损失很少的动能
      u += g * ell;
      const du = u * delta;
      u -= du;
      loss += du;
      x += ell;
      nElas++;
      continue;
    }
    // 越过激发阈值：下一个碰撞事件是非弹性碰撞，过冲距离取自专用低差异序列
    const over = -lambda * Math.log(1 - latticeOver(nSeq, j));
    const L1c = L1 > 0 ? L1 : 0;
    const xn = x + L1c + over;
    if (xn >= d) {
      u += g * toGrid; // 电子在碰撞之前就飞到了栅极
      break;
    }
    if (j < MAX_INEL) pos[j] = xn;
    j++;
    u = Math.max(0, u + g * (L1c + over) - Us);
    x = xn;
  }
  _sim.uGrid = u;
  _sim.nInel = j;
  _sim.nElas = nElas;
  _sim.loss = loss;
  return _sim;
}

/**
 * 到达板极的电子比例（解析式）
 *   设 R = (U_a + u₀) mod U*，ΔE = U_a·λ/d 为每平均自由程获得的能量。
 *   恰好发生 N 次非弹性碰撞的电子在栅极处动能只有 R；少碰撞 m 次的电子动能为 R + m·U*。
 *   发生第 N 次非弹性碰撞的概率为 1 − exp(−R/ΔE)，少碰撞一次的概率为 exp(−R/ΔE)，
 *   更少碰撞的概率再乘一个 exp(−(R+U*)/ΔE)（通常可以忽略）。
 *   动能大于 e·U_g 的电子才能到达板极。
 */
export function plateFraction(Ua, Ug, lambda, d, Estar, kTfil) {
  const Us = Estar / QE;
  const dE = (Ua * lambda) / d;
  const kTv = kTfil / QE;
  let sum = 0;
  for (let i = 0; i < N_TH; i++) {
    const R = mod(Ua + kTv * _UQ[i], Us);
    if (!(dE > 1e-9)) {
      sum += R > Ug ? 1 : 0;
      continue;
    }
    const p1 = Math.exp(-R / dE);
    const p0 = 1 - p1;
    const p2 = p1 * Math.exp(-(R + Us) / dE);
    sum += (R > Ug ? p0 : 0) + (R + Us > Ug ? p1 : 0) + (R + 2 * Us > Ug ? p2 : 0);
  }
  return Math.min(1, sum / N_TH);
}

/** 蒙特卡洛统计的到达比例（用于校验解析式） */
export function plateFractionMC(Ua, Ug, lambda, d, Estar, kTfil, N = 2000, delta = 0) {
  const Us = Estar / QE;
  const kTv = kTfil / QE;
  let hit = 0;
  for (let i = 0; i < N; i++) {
    const r = simulateElectron(kTv * _UQ[i % N_TH], Ua, lambda, d, Us, delta, i);
    if (r.uGrid > Ug) hit++;
  }
  return hit / N;
}

/** 板流 I_a = I_发射 × 到达比例 (A) */
export function plateCurrent(Iemit, Ua, Ug, lambda, d, Estar, kTfil) {
  return Iemit * plateFraction(Ua, Ug, lambda, d, Estar, kTfil);
}

/**
 * 栅极处电子动能的理论分布（直方图，归一化）
 *   峰位在 R（刚完成第 N 次非弹性碰撞）与 R + U*（少碰撞一次），峰宽由热初动能决定
 */
export function gridEnergySpectrum(Ua, lambda, d, Estar, kTfil, nBins, eMax) {
  const out = new Float64Array(nBins);
  const Us = Estar / QE;
  const dE = (Ua * lambda) / d;
  const kTv = kTfil / QE;
  const de = eMax / nBins;
  let tot = 0;
  for (let i = 0; i < N_TH; i++) {
    const R = mod(Ua + kTv * _UQ[i], Us);
    const wN = dE > 1e-9 ? 1 - Math.exp(-R / dE) : R > 0 ? 1 : 0;
    const b1 = Math.min(nBins - 1, Math.max(0, Math.floor(R / de)));
    const b2 = Math.min(nBins - 1, Math.max(0, Math.floor((R + Us) / de)));
    out[b1] += wN;
    out[b2] += 1 - wN;
    tot += 1;
  }
  if (tot > 0) for (let i = 0; i < nBins; i++) out[i] /= tot;
  return out;
}

/** 理论峰位（伏特）与权重：[{ E, w }]，用于在图上画出"能级台阶" */
export function gridEnergyPeaks(Ua, lambda, d, Estar, kTfil) {
  const Us = Estar / QE;
  const dE = (Ua * lambda) / d;
  const kTv = kTfil / QE;
  let R = 0;
  let wN = 0;
  for (let i = 0; i < N_TH; i++) {
    const r = mod(Ua + kTv * _UQ[i], Us);
    R += r;
    wN += dE > 1e-9 ? 1 - Math.exp(-r / dE) : r > 0 ? 1 : 0;
  }
  R /= N_TH;
  wN /= N_TH;
  return [
    { E: R, w: wN },
    { E: R + Us, w: 1 - wN },
  ];
}

// ---------------------------------------------------------------------------
// 电子在管内的运动（画面示意用，解析能量 + 匀强场精确积分）
//   状态布局（每个电子 10 个量）：
//     0 x (m)        距阴极的距离
//     1 y, 2 z       画面中的横向偏移 (m)
//     3 u0 (V)       初始动能（已扣除弹性碰撞损失，使栅极处与"干跑"完全一致）
//     4 nInel        已发生的非弹性碰撞数
//     5 nInelTot     预计的非弹性碰撞总数
//     6 fate         0 = 能到达板极；1 = 被减速场挡回
//     7 phase        0 = 加速区；1 = 减速区
//     8 alive
//     9 v (m/s)
// ---------------------------------------------------------------------------
export const STRIDE = 10;

/**
 * 推进一个电子一个时间步。cp = { a1, a2, d1, d2, g, Ug, Us }
 *   a1：加速区加速度（> 0）；a2：减速区加速度（< 0）；g = U_a/d1 (V/m)
 * 返回 0 = 仍在飞行；1 = 到达板极；2 = 被减速场拉回栅极；3 = 本步发生了非弹性碰撞
 */
export function stepElectron(s, o, po, dt, cp) {
  let x = s[o];
  let v = s[o + 9];
  const phase = s[o + 7];
  const a = phase < 0.5 ? cp.a1 : cp.a2;
  x += v * dt + 0.5 * a * dt * dt;
  let nInel = s[o + 4];
  const nTot = s[o + 5];
  let hit = false;
  while (nInel < nTot && x >= s[po + nInel]) {
    nInel++;
    hit = true;
  }
  s[o + 4] = nInel;
  const u0 = s[o + 3];
  if (phase < 0.5) {
    if (x >= cp.d1) {
      // 越过栅极：进入减速区，动能取栅极处的解析值（保留极小下限，避免 U_g = 0 时电子停住）
      s[o + 7] = 1;
      v = speedOfV(Math.max(0.02, u0 + cp.g * cp.d1 - nInel * cp.Us));
    } else {
      // 加速区：动能随位置线性增长（保留极小的下限，避免数值异常时电子停住）
      v = speedOfV(Math.max(0.02, u0 + cp.g * x - nInel * cp.Us));
    }
  } else {
    // 减速区：恒定加速度，标准积分对匀强场是精确的
    v += cp.a2 * dt;
    if (x >= cp.d1 + cp.d2) {
      s[o] = cp.d1 + cp.d2;
      s[o + 9] = v;
      s[o + 8] = 0;
      return 1;
    }
    if (v <= 0) s[o + 7] = 2; // 动能耗尽，被减速场挡回
    if (s[o + 7] > 1.5 && x <= cp.d1) {
      s[o] = cp.d1;
      s[o + 9] = v;
      s[o + 8] = 0;
      return 2;
    }
  }
  s[o] = x;
  s[o + 9] = v;
  return hit ? 3 : 0;
}

// ---------------------------------------------------------------------------
// 曲线分析：由 I_a–U_a 实测曲线找出峰与谷，并拟合峰间距
// ---------------------------------------------------------------------------
/**
 * points: [{ U, I }]（U 升序或任意顺序）
 * 返回 { peaks, valleys, peakI, valleyI, u0, u1, step, y }，数据不足时返回 null
 */
export function findPeaks(points, { step = 0.2, smooth = 0.2, minProm = 0.05, win = 1.2, promWin = 2.6 } = {}) {
  if (!points || points.length < 8) return null;
  const pts = points.filter((p) => p && Number.isFinite(p.U) && Number.isFinite(p.I) && p.I >= 0).sort((a, b) => a.U - b.U);
  if (pts.length < 8) return null;
  const u0 = pts[0].U;
  const u1 = pts[pts.length - 1].U;
  if (!(u1 - u0 > 1)) return null;
  const n = Math.max(8, Math.round((u1 - u0) / step) + 1);
  const du = (u1 - u0) / (n - 1);
  const y = new Float64Array(n);
  let j = 0;
  for (let i = 0; i < n; i++) {
    const u = u0 + du * i;
    while (j < pts.length - 2 && pts[j + 1].U < u) j++;
    const a = pts[j];
    const b = pts[j + 1];
    const t = b.U > a.U ? Math.min(1, Math.max(0, (u - a.U) / (b.U - a.U))) : 0;
    y[i] = a.I + (b.I - a.I) * t;
  }
  const w = Math.max(1, Math.round(smooth / du));
  const ys = new Float64Array(n);
  let ymax = 0;
  for (let i = 0; i < n; i++) {
    let s = 0;
    let c = 0;
    for (let k = Math.max(0, i - w); k <= Math.min(n - 1, i + w); k++) {
      s += y[k];
      c++;
    }
    ys[i] = s / c;
    if (ys[i] > ymax) ymax = ys[i];
  }
  if (!(ymax > 0)) return null;
  const W = Math.max(2, Math.round(win / du));
  const PW = Math.max(3, Math.round(promWin / du));
  const peaks = [];
  const valleys = [];
  const peakI = [];
  const valleyI = [];
  for (let i = 0; i < n; i++) {
    let isMax = true;
    let isMin = true;
    for (let k = Math.max(0, i - W); k <= Math.min(n - 1, i + W); k++) {
      if (ys[k] > ys[i]) isMax = false;
      if (ys[k] < ys[i]) isMin = false;
    }
    const u = u0 + du * i;
    if (isMax) {
      let mn = Infinity;
      for (let k = i; k <= Math.min(n - 1, i + PW); k++) if (ys[k] < mn) mn = ys[k];
      if (ys[i] - mn >= minProm * ymax) {
        peaks.push(u);
        peakI.push(ys[i]);
      }
    }
    if (isMin) {
      let mx = -Infinity;
      for (let k = Math.max(0, i - PW); k <= i; k++) if (ys[k] > mx) mx = ys[k];
      if (mx - ys[i] >= minProm * ymax) {
        valleys.push(u);
        valleyI.push(ys[i]);
      }
    }
  }
  // 合并相邻的重复极值（平台顶部可能并列多个点）
  const merge = (us, is) => {
    const ou = [];
    const oi = [];
    for (let k = 0; k < us.length; k++) {
      if (ou.length && us[k] - ou[ou.length - 1] < win) {
        if (is[k] > oi[oi.length - 1]) {
          ou[ou.length - 1] = us[k];
          oi[oi.length - 1] = is[k];
        }
      } else {
        ou.push(us[k]);
        oi.push(is[k]);
      }
    }
    return [ou, oi];
  };
  const [pu, pi] = merge(peaks, peakI);
  const [vu, vi] = merge(valleys, valleyI);
  // 每个峰之后的"半降点"：电流降到峰谷中值的位置——峰位的稳健估计（不受峰顶圆化影响）
  const drops = [];
  for (let k = 0; k < pu.length; k++) {
    const iPeak = Math.min(n - 1, Math.max(0, Math.round((pu[k] - u0) / du)));
    let iValley = n - 1;
    for (let m = 0; m < vu.length; m++) {
      if (vu[m] > pu[k]) {
        iValley = Math.min(n - 1, Math.max(0, Math.round((vu[m] - u0) / du)));
        break;
      }
    }
    const half = 0.5 * (ys[iPeak] + ys[iValley]);
    let idx = iPeak;
    while (idx < iValley && ys[idx] > half) idx++;
    let ud = u0 + du * idx;
    if (idx > iPeak && ys[idx - 1] > ys[idx]) {
      const t = (ys[idx - 1] - half) / (ys[idx - 1] - ys[idx]);
      ud = u0 + du * (idx - 1 + t);
    }
    drops.push(ud);
  }
  // 平台顶部若出现两个紧邻的极大值，它们的半降点会重合：合并
  const dd = [];
  for (const u of drops) if (!dd.length || u - dd[dd.length - 1] > 0.8) dd.push(u);
  return { peaks: pu, valleys: vu, peakI: pi, valleyI: vi, drops: dd, u0, u1, step: du, y: ys };
}

/** 由峰位序列拟合 U_k = k·ΔU + b，返回 { spacing, intercept, r2, n } */
export function fitPeakSpacing(peaks) {
  const n = peaks ? peaks.length : 0;
  if (n < 2) return null;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    const x = i + 1;
    const y = peaks[i];
    sx += x;
    sy += y;
    sxx += x * x;
    sxy += x * y;
  }
  const den = n * sxx - sx * sx;
  if (!(Math.abs(den) > 0)) return null;
  const k = (n * sxy - sx * sy) / den;
  const b = (sy - k * sx) / n;
  let ssr = 0;
  let sst = 0;
  const ym = sy / n;
  for (let i = 0; i < n; i++) {
    const y = peaks[i];
    ssr += (y - (k * (i + 1) + b)) ** 2;
    sst += (y - ym) ** 2;
  }
  return { spacing: k, intercept: b, r2: sst > 0 ? 1 - ssr / sst : 1, n };
}

// ---------------------------------------------------------------------------
// 伪随机数（画面中的横向偏移用）：状态存放在 state[idx]，保证快照/回溯可复现
// ---------------------------------------------------------------------------
export function rnd(state, idx) {
  let x = state[idx] | 0;
  if (x === 0) x = 0x1234567;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  state[idx] = x;
  return (x >>> 0) / 4294967296;
}
