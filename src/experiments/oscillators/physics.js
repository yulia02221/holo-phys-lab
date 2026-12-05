// ============================================================================
// 耦合振子动力学：气垫导轨上的三个弹簧耦合小车
//   状态 s = [x₁, x₂, x₃, v₁, v₂, v₃, φ, 扫频进度, E₀, 包络²×3, 峰值×3, 拍频阶段, 拍频起点]
//   运动方程  M ẍ = −K x − b ẋ + F(t)
//   左端壁面（振动台伸缩杆）按 d(t) = A cos φ 运动，A = F₀/k，
//   这与"在第 1 个小车上施加简谐力 F₀ cos φ"完全等价（两者对 K 的贡献相同）
//   积分：经典四阶龙格-库塔法（RK4），固定步长
//   本文件不依赖 three / DOM，可直接在 Node 中做数值校验
// ============================================================================

/** 状态量下标 */
export const S = {
  x1: 0, x2: 1, x3: 2,
  v1: 3, v2: 4, v3: 5,
  phi: 6, // 驱动相位 φ（φ̇ = ω）
  sweep: 7, // 扫频进度 0..1
  E0: 8, // 参考机械能（能量守恒检验用）
  env1: 9, env2: 10, env3: 11, // 驱动频率下的解析包络平方（平滑后）
  pk1: 12, pk2: 13, pk3: 14, // 位移峰值包络（自由振动用）
  beatStage: 15, // 拍频能量传递阶段：0 待机 / 1 已高 / 2 已低 / 3 完成
  beatT0: 16, // 本轮传递的起始时刻
};
export const STATE_SIZE = 17;

export function makeParams(o = {}) {
  return {
    k: 20, // 弹簧劲度系数（N/m）
    m: 0.5, // 每个小车的质量（kg）
    b: 0.02, // 阻尼系数（N·s/m）
    drive: false, // 是否开启驱动
    F0: 0.08, // 驱动幅度（N）
    w: 0, // 当前驱动角频率（rad/s）
    sweep: false, // 是否扫频
    sweepT: 40, // 扫频时长（s）
    wStart: 0, // 扫频起点（rad/s）
    wEnd: 0, // 扫频终点（rad/s）
    tau: 0.12, // 包络平滑时间常数（s）
    ...o,
  };
}

// ---------------------------------------------------------------------------
// 矩阵与本征分解
// ---------------------------------------------------------------------------

/** 刚度矩阵 K（行主序）：两端固定、相邻小车之间各一根弹簧 */
export function stiffnessMatrix(k) {
  return [2 * k, -k, 0, -k, 2 * k, -k, 0, -k, 2 * k];
}

/** 质量矩阵 M（行主序）；m 可为单个质量或三个质量组成的数组 */
export function massMatrix(m) {
  const a = Array.isArray(m) ? m : [m, m, m];
  return [a[0], 0, 0, 0, a[1], 0, 0, 0, a[2]];
}

/**
 * 3×3 实对称矩阵的 Jacobi 本征分解（循环旋转，平方收敛）。
 * 返回升序本征值与对应的正交归一特征向量（每个特征向量为一个数组）。
 */
export function jacobi3(A) {
  const a = [A[0], A[1], A[2], A[3], A[4], A[5], A[6], A[7], A[8]];
  const v = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const pairs = [[0, 1], [0, 2], [1, 2]];
  for (let sweep = 0; sweep < 60; sweep++) {
    const diag = Math.abs(a[0]) + Math.abs(a[4]) + Math.abs(a[8]);
    const off = Math.abs(a[1]) + Math.abs(a[2]) + Math.abs(a[5]);
    if (off <= 1e-16 * diag || off === 0) break;
    for (const [p, q] of pairs) {
      const apq = a[p * 3 + q];
      if (Math.abs(apq) < 1e-300) continue;
      const app = a[p * 3 + p];
      const aqq = a[q * 3 + q];
      const theta = (aqq - app) / (2 * apq);
      const t = (theta >= 0 ? 1 : -1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
      const c = 1 / Math.sqrt(t * t + 1);
      const s = t * c;
      // A ← JᵀAJ（先右乘再左乘）
      for (let i = 0; i < 3; i++) {
        const aip = a[i * 3 + p];
        const aiq = a[i * 3 + q];
        a[i * 3 + p] = c * aip - s * aiq;
        a[i * 3 + q] = s * aip + c * aiq;
      }
      for (let i = 0; i < 3; i++) {
        const api = a[p * 3 + i];
        const aqi = a[q * 3 + i];
        a[p * 3 + i] = c * api - s * aqi;
        a[q * 3 + i] = s * api + c * aqi;
      }
      // V ← VJ
      for (let i = 0; i < 3; i++) {
        const vip = v[i * 3 + p];
        const viq = v[i * 3 + q];
        v[i * 3 + p] = c * vip - s * viq;
        v[i * 3 + q] = s * vip + c * viq;
      }
    }
  }
  const values = [a[0], a[4], a[8]];
  const vectors = [
    [v[0], v[3], v[6]],
    [v[1], v[4], v[7]],
    [v[2], v[5], v[8]],
  ];
  const order = [0, 1, 2].sort((i, j) => values[i] - values[j]);
  return { values: order.map((i) => values[i]), vectors: order.map((i) => vectors[i]) };
}

/**
 * 简正模分析：对 M⁻¹K 做本征分解（通过对称矩阵 M^{-1/2}KM^{-1/2}）。
 * 返回简正频率 w（升序）、M-正交归一振型 phi、归一化振型 shape（最大分量为 1）、
 * 单振子频率 w0 = √(k/m₁) 与质量数组 m。
 */
export function eigen(m, k) {
  const ms = Array.isArray(m) ? m.slice() : [m, m, m];
  const K = stiffnessMatrix(k);
  const A = new Array(9);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) A[i * 3 + j] = K[i * 3 + j] / Math.sqrt(ms[i] * ms[j]);
  const { values, vectors } = jacobi3(A);
  const phi = vectors.map((u) => u.map((ui, i) => ui / Math.sqrt(ms[i])));
  // 统一符号：第 1 个分量取正，得到教科书的振型 (1,√2,1)、(1,0,−1)、(1,−√2,1)
  for (const f of phi) {
    if (f[0] < 0) for (let i = 0; i < 3; i++) f[i] = -f[i];
  }
  const w = values.map((x) => Math.sqrt(Math.max(0, x)));
  const shape = phi.map((f) => {
    const mx = Math.max(Math.abs(f[0]), Math.abs(f[1]), Math.abs(f[2]));
    return f.map((c) => c / mx);
  });
  return { w, phi, shape, m: ms, k, w0: Math.sqrt(k / ms[0]) };
}

/** 模态坐标 q = ΦᵀMx 与模态速度 q̇ = ΦᵀMv */
export function modalCoords(s, sys, q = [0, 0, 0], qd = [0, 0, 0]) {
  const ms = sys.m;
  for (let n = 0; n < 3; n++) {
    const f = sys.phi[n];
    q[n] = f[0] * ms[0] * s[0] + f[1] * ms[1] * s[1] + f[2] * ms[2] * s[2];
    qd[n] = f[0] * ms[0] * s[3] + f[1] * ms[1] * s[4] + f[2] * ms[2] * s[5];
  }
  return q;
}

/** 各简正模的能量 E_n = ½q̇_n² + ½ω_n²q_n²（总和等于总机械能） */
export function modalEnergy(s, sys, out = [0, 0, 0]) {
  const q = [0, 0, 0];
  const qd = [0, 0, 0];
  modalCoords(s, sys, q, qd);
  for (let n = 0; n < 3; n++) out[n] = 0.5 * qd[n] * qd[n] + 0.5 * sys.w[n] * sys.w[n] * q[n] * q[n];
  return out;
}

// ---------------------------------------------------------------------------
// 动力学
// ---------------------------------------------------------------------------

const _k1 = new Float64Array(6);
const _k2 = new Float64Array(6);
const _k3 = new Float64Array(6);
const _k4 = new Float64Array(6);

/** 状态导数：out = [v₁, v₂, v₃, a₁, a₂, a₃]；d 为左端壁面位移 */
function deriv(x1, x2, x3, v1, v2, v3, d, p, out) {
  const k = p.k;
  const im = 1 / p.m;
  const b = p.b;
  out[0] = v1;
  out[1] = v2;
  out[2] = v3;
  out[3] = (k * (x2 - 2 * x1 + d) - b * v1) * im;
  out[4] = (k * (x1 - 2 * x2 + x3) - b * v2) * im;
  out[5] = (k * (x2 - 2 * x3) - b * v3) * im;
}

/** 驱动位移（振动台伸缩杆）：d = (F₀/k) cos φ */
export function driveDisp(s, p) {
  return p.drive && p.k > 0 ? (p.F0 / p.k) * Math.cos(s[S.phi]) : 0;
}

/** 经典 RK4 推进一个固定步长 h（同时推进驱动相位） */
export function rk4(s, h, p) {
  const on = p.drive && p.k > 0;
  const A = on ? p.F0 / p.k : 0;
  const w = on ? p.w : 0;
  const ph = s[S.phi];
  const d0 = A * Math.cos(ph);
  const dH = A * Math.cos(ph + 0.5 * h * w);
  const d1 = A * Math.cos(ph + h * w);
  const x1 = s[0];
  const x2 = s[1];
  const x3 = s[2];
  const v1 = s[3];
  const v2 = s[4];
  const v3 = s[5];
  const hh = 0.5 * h;
  deriv(x1, x2, x3, v1, v2, v3, d0, p, _k1);
  deriv(x1 + hh * _k1[0], x2 + hh * _k1[1], x3 + hh * _k1[2], v1 + hh * _k1[3], v2 + hh * _k1[4], v3 + hh * _k1[5], dH, p, _k2);
  deriv(x1 + hh * _k2[0], x2 + hh * _k2[1], x3 + hh * _k2[2], v1 + hh * _k2[3], v2 + hh * _k2[4], v3 + hh * _k2[5], dH, p, _k3);
  deriv(x1 + h * _k3[0], x2 + h * _k3[1], x3 + h * _k3[2], v1 + h * _k3[3], v2 + h * _k3[4], v3 + h * _k3[5], d1, p, _k4);
  const h6 = h / 6;
  s[0] = x1 + h6 * (_k1[0] + 2 * _k2[0] + 2 * _k3[0] + _k4[0]);
  s[1] = x2 + h6 * (_k1[1] + 2 * _k2[1] + 2 * _k3[1] + _k4[1]);
  s[2] = x3 + h6 * (_k1[2] + 2 * _k2[2] + 2 * _k3[2] + _k4[2]);
  s[3] = v1 + h6 * (_k1[3] + 2 * _k2[3] + 2 * _k3[3] + _k4[3]);
  s[4] = v2 + h6 * (_k1[4] + 2 * _k2[4] + 2 * _k3[4] + _k4[4]);
  s[5] = v3 + h6 * (_k1[5] + 2 * _k2[5] + 2 * _k3[5] + _k4[5]);
  s[S.phi] = ph + h * w;
}

/**
 * 测量跟踪：
 *   · 解析包络：x = A cos(ωt+δ) 时 x² + v²/ω² = A² 恒定，取其平滑值作为"受迫振幅"
 *   · 峰值包络：|x| 的衰减峰值，作为自由振动振幅的估计
 */
export function track(s, p, h) {
  const drive = p.drive && p.w > 1e-6;
  const iw2 = drive ? 1 / (p.w * p.w) : 0;
  const a = Math.min(1, h / p.tau);
  const dec = Math.exp(-h / 0.4);
  for (let i = 0; i < 3; i++) {
    const x = s[i];
    const v = s[3 + i];
    const j = S.env1 + i;
    s[j] += ((drive ? x * x + v * v * iw2 : 0) - s[j]) * a;
    const pk = S.pk1 + i;
    const ax = Math.abs(x);
    s[pk] = ax > s[pk] * dec ? ax : s[pk] * dec;
  }
}

/** 推进一个固定步长：扫频 → RK4 → 测量跟踪 */
export function step(s, h, p) {
  if (p.sweep && p.drive && p.wEnd > p.wStart) {
    const u = Math.min(1, s[S.sweep] + h / p.sweepT);
    s[S.sweep] = u;
    p.w = p.wStart + (p.wEnd - p.wStart) * u;
  }
  rk4(s, h, p);
  track(s, p, h);
}

// ---------------------------------------------------------------------------
// 能量
// ---------------------------------------------------------------------------

export function kinetic(s, p) {
  return 0.5 * p.m * (s[3] * s[3] + s[4] * s[4] + s[5] * s[5]);
}

export function potential(s, p) {
  const k = p.k;
  const a = s[0] - driveDisp(s, p);
  const b = s[1] - s[0];
  const c = s[2] - s[1];
  const e = s[2];
  return 0.5 * k * (a * a + b * b + c * c + e * e);
}

export function energy(s, p) {
  return kinetic(s, p) + potential(s, p);
}

/** 各小车的动能与弹性势能（两端弹簧归相邻小车，耦合弹簧由相邻两车平分） */
export function cartEnergy(s, p, out = { T: [0, 0, 0], V: [0, 0, 0] }) {
  const k = p.k;
  const m = p.m;
  const a = s[0] - driveDisp(s, p);
  const b = s[1] - s[0];
  const c = s[2] - s[1];
  const e = s[2];
  for (let i = 0; i < 3; i++) out.T[i] = 0.5 * m * s[3 + i] * s[3 + i];
  out.V[0] = 0.5 * k * a * a + 0.25 * k * b * b;
  out.V[1] = 0.25 * k * b * b + 0.25 * k * c * c;
  out.V[2] = 0.25 * k * c * c + 0.5 * k * e * e;
  return out;
}

/** 四根弹簧的伸长量（相对平衡位置）：左端弹簧、1–2、2–3、右端弹簧 */
export function springExt(s, p, out = [0, 0, 0, 0]) {
  out[0] = s[0] - driveDisp(s, p);
  out[1] = s[1] - s[0];
  out[2] = s[2] - s[1];
  out[3] = -s[2];
  return out;
}

// ---------------------------------------------------------------------------
// 频率响应
// ---------------------------------------------------------------------------

/** 3×3 复线性方程组的高斯消元（列主元），输入行主序的实部/虚部数组 */
function solveComplex3(Ar, Ai, br, bi) {
  // a[i][j] = [实部, 虚部]
  const a = [0, 1, 2].map((i) => [0, 1, 2].map((j) => [Ar[i * 3 + j], Ai[i * 3 + j]]));
  const r = [0, 1, 2].map((i) => [br[i], bi[i]]);
  for (let col = 0; col < 3; col++) {
    let piv = col;
    let best = Math.hypot(a[col][col][0], a[col][col][1]);
    for (let i = col + 1; i < 3; i++) {
      const d = Math.hypot(a[i][col][0], a[i][col][1]);
      if (d > best) {
        best = d;
        piv = i;
      }
    }
    if (piv !== col) {
      [a[col], a[piv]] = [a[piv], a[col]];
      [r[col], r[piv]] = [r[piv], r[col]];
    }
    const [pr, pi] = a[col][col];
    const den = pr * pr + pi * pi;
    if (!(den > 1e-30)) return null; // 奇异（无阻尼且恰好共振）
    for (let i = col + 1; i < 3; i++) {
      const [qr, qi] = a[i][col];
      const fr = (qr * pr + qi * pi) / den;
      const fi = (qi * pr - qr * pi) / den;
      for (let c = col; c < 3; c++) {
        const [ur, ui] = a[i][c];
        const [vr, vi] = a[col][c];
        a[i][c] = [ur - (vr * fr - vi * fi), ui - (vr * fi + vi * fr)];
      }
      const [vr, vi] = r[col];
      r[i] = [r[i][0] - (vr * fr - vi * fi), r[i][1] - (vr * fi + vi * fr)];
    }
  }
  const x = [
    [0, 0],
    [0, 0],
    [0, 0],
  ];
  for (let i = 2; i >= 0; i--) {
    let sr = r[i][0];
    let si = r[i][1];
    for (let c = i + 1; c < 3; c++) {
      const [ur, ui] = a[i][c];
      sr -= ur * x[c][0] - ui * x[c][1];
      si -= ur * x[c][1] + ui * x[c][0];
    }
    const [pr, pi] = a[i][i];
    const den = pr * pr + pi * pi;
    if (!(den > 1e-30)) return null;
    x[i] = [(sr * pr + si * pi) / den, (si * pr - sr * pi) / den];
  }
  return x;
}

/**
 * 稳态频率响应：解 (K − ω²M + iωb) x = F，其中 F = (F₀, 0, 0)。
 * 返回 out.re / out.im（各车复振幅）与 out.amp（幅值）。无阻尼且恰在共振点时幅值为 Infinity。
 */
export function response(w, p, out = {}) {
  const k = p.k;
  const m = p.m;
  const b = p.b;
  const d = 2 * k - w * w * m;
  const Ar = [d, -k, 0, -k, d, -k, 0, -k, d];
  const Ai = [w * b, 0, 0, 0, w * b, 0, 0, 0, w * b];
  const x = solveComplex3(Ar, Ai, [p.F0, 0, 0], [0, 0, 0]);
  const re = out.re || [0, 0, 0];
  const im = out.im || [0, 0, 0];
  const amp = out.amp || [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    if (x) {
      re[i] = x[i][0];
      im[i] = x[i][1];
      amp[i] = Math.hypot(re[i], im[i]);
    } else {
      re[i] = 0;
      im[i] = 0;
      amp[i] = Infinity;
    }
  }
  out.re = re;
  out.im = im;
  out.amp = amp;
  return out;
}

/** 品质因数 Q = ω₁m/b（b = 0 时为无穷大） */
export function qualityFactor(sys, b) {
  return b > 0 ? (sys.w[0] * sys.m[0]) / b : Infinity;
}

/**
 * 在扫频实测数据中寻找共振峰：先做滑动平均压掉残余纹波，再取局部极大，
 * 最后为每个简正频率匹配最接近的峰位。
 * W: 采样频率数组；A: 对应的实测幅值；ws: 简正频率数组
 * 返回 [{ w, amp, rel } | null]，rel 为峰位与简正频率的相对偏差
 */
export function findPeaks(W, A, ws) {
  const n = A.length;
  if (n < 12) return ws.map(() => null);
  const R = Math.max(2, Math.round(n / 120)); // 平滑半径（约 2 s）
  const sm = new Float64Array(n);
  let mx = 0;
  for (let i = 0; i < n; i++) {
    let a = 0;
    let c = 0;
    for (let j = Math.max(0, i - R); j <= Math.min(n - 1, i + R); j++) {
      a += A[j];
      c++;
    }
    sm[i] = a / c;
    if (sm[i] > mx) mx = sm[i];
  }
  const peaks = [];
  for (let i = R + 1; i < n - R - 1; i++) {
    let top = true;
    for (let j = i - R; j <= i + R && top; j++) if (j !== i && sm[j] > sm[i]) top = false;
    if (top && sm[i] > 0.2 * mx) peaks.push({ w: W[i], amp: sm[i] });
  }
  return ws.map((wn) => {
    let best = null;
    let bd = Infinity;
    for (const pk of peaks) {
      const d = Math.abs(pk.w - wn) / wn;
      if (d < bd) {
        bd = d;
        best = pk;
      }
    }
    return best ? { w: best.w, amp: best.amp, rel: bd } : null;
  });
}
