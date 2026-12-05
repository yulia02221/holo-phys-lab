// ============================================================================
// 波动与干涉 · 二维波动方程 FDTD 内核（纯 JS：不 import three、不碰 DOM，可在 Node 中直接校验）
//
//   u_tt = ∇·( c²(x,y) ∇u ) − γ u_t + s(x,y,t)
//
//   · N×N 网格，四周各留 1 格幽灵层（永不写入，链接系数恒为 0）
//   · 9 点各向同性拉普拉斯算子：边 2/3、对角 1/6、中心 −10/3（各向同性到 k⁴ 阶）
//   · 蛙跳（显式二阶）格式，Courant 数 S = c·dt/dx ≤ 0.5
//   · 池壁：Neumann 反射（丢弃越界链接）；可选海绵吸收层
//   · 固体挡板：丢弃指向固体的链接 → 硬墙反射（缝宽可调）
//   · 透镜：椭圆区域内 c² 变小 → 折射聚焦
//   · 源：高斯足迹软源（点源 / 线源），可匀速运动（多普勒）
//   · 离散能量取"交叉时间"形式，无源无阻尼时严格守恒
//
// 坐标约定：格心在整数格坐标上，格 (i,j) 的中心即 (i,j)，i,j ∈ [1,N]
// ============================================================================

/** 9 点各向同性拉普拉斯算子的权重 */
export const W_AXIAL = 2 / 3;
export const W_DIAG = 1 / 6;
export const W_CENTER = -(4 * W_AXIAL + 4 * W_DIAG); // −10/3

/** 源振幅标定用的参考距离（米）：使点源在 0.3 m 处的辐射振幅等于设定振幅 */
export const R_REF = 0.3;

// 8 个邻接方向：[di, dj, 权重]
const DIRS = [
  [1, 0, W_AXIAL],
  [-1, 0, W_AXIAL],
  [0, 1, W_AXIAL],
  [0, -1, W_AXIAL],
  [1, 1, W_DIAG],
  [-1, 1, W_DIAG],
  [1, -1, W_DIAG],
  [-1, -1, W_DIAG],
];

// ---------------------------------------------------------------------------
// 波场
// ---------------------------------------------------------------------------

/**
 * 创建波场
 * @param {number} N 每边网格数
 * @param {{dx?:number, c?:number, dt?:number}} o 网格间距（米）、波速（m/s）、时间步长（秒）
 */
export function createField(N = 224, { dx = 1, c = 1, dt = 1 } = {}) {
  const W = N + 2; // 含幽灵层的行宽
  const n = W * W;
  const f = {
    N,
    W,
    n,
    dx,
    dt,
    c,
    t: 0,
    gamma: 0, // 全局阻尼（1/s）
    u: new Float32Array(n), // 当前时刻 uⁿ
    uOld: new Float32Array(n), // 上一时刻 uⁿ⁻¹
    uNew: new Float32Array(n), // 推进缓冲
    c2: new Float32Array(n), // 波速平方（m²/s²），可随位置变化
    solid: new Uint8Array(n), // 1 = 固体（挡板）
    sponge: new Float32Array(n), // 吸收层阻尼（1/s）
    damp: new Float32Array(n), // 逐点总阻尼 = γ + 海绵层
    k: [], // 8 个方向的链接系数 w·c²/dx²
    sources: [],
    screens: [],
  };
  for (let d = 0; d < 8; d++) f.k.push(new Float32Array(n));
  setWaveSpeed(f, c);
  return f;
}

/** 清空波场（保留介质与障碍） */
export function clearField(f) {
  f.u.fill(0);
  f.uOld.fill(0);
  f.uNew.fill(0);
  f.t = 0;
}

/** 均匀介质：全场波速设为 c（同时清除透镜） */
export function setWaveSpeed(f, c) {
  f.c = c;
  f.c2.fill(c * c);
  rebuildLinks(f);
}

/** 由 c² 与固体标记重建 8 个方向的链接系数（丢弃越界链接与指向固体的链接） */
export function rebuildLinks(f) {
  const { N, W, c2, solid, k, dx } = f;
  const inv = 1 / (dx * dx);
  for (let d = 0; d < 8; d++) {
    const [di, dj, w] = DIRS[d];
    const arr = k[d];
    arr.fill(0);
    for (let j = 1; j <= N; j++) {
      const jj = j + dj;
      if (jj < 1 || jj > N) continue;
      for (let i = 1; i <= N; i++) {
        const ii = i + di;
        if (ii < 1 || ii > N) continue;
        const p = j * W + i;
        const q = jj * W + ii;
        if (solid[p] || solid[q]) continue;
        arr[p] = w * 0.5 * (c2[p] + c2[q]) * inv;
      }
    }
  }
}

/** 刷新逐点阻尼（全局 γ + 吸收层） */
export function refreshDamp(f) {
  const { n, gamma, sponge, damp } = f;
  for (let p = 0; p < n; p++) damp[p] = gamma + sponge[p];
}

/**
 * 海绵吸收层：距池壁 width 格内阻尼按 (1 − d/width)² 递增
 * @param {number} width 层厚（格），0 表示关闭
 * @param {number} sigma0 贴壁处的最大阻尼（1/s）
 */
export function setSponge(f, width = 0, sigma0 = 0) {
  const { N, W, sponge } = f;
  sponge.fill(0);
  if (width > 0 && sigma0 > 0) {
    for (let j = 1; j <= N; j++) {
      for (let i = 1; i <= N; i++) {
        const d = Math.min(i - 1, N - i, j - 1, N - j);
        if (d >= width) continue;
        const r = 1 - d / width;
        sponge[j * W + i] = sigma0 * r * r;
      }
    }
  }
  refreshDamp(f);
}

/** 清除全部固体 */
export function clearSolids(f) {
  f.solid.fill(0);
  rebuildLinks(f);
}

/**
 * 带缝挡板：位于 y = y0（格坐标）处、沿 x 方向延伸的硬墙，缝中心在 x = N/2 + 1/2
 * @param {number} y0 挡板所在格坐标
 * @param {number} halfGap 半缝宽（格）
 * @param {number} thick 挡板厚度（格）
 */
export function setBarrier(f, y0, halfGap, thick = 2) {
  const { N, W, solid } = f;
  solid.fill(0);
  const j0 = Math.max(1, Math.round(y0 - (thick - 1) / 2));
  const j1 = Math.min(N, j0 + thick - 1);
  const xc = (N + 1) / 2;
  for (let j = j0; j <= j1; j++) {
    for (let i = 1; i <= N; i++) {
      if (Math.abs(i - xc) < halfGap) continue; // 缝：透波
      solid[j * W + i] = 1;
    }
  }
  rebuildLinks(f);
}

/**
 * 折射透镜：椭圆区域内波速降为 c/n（n 为折射率）
 * @param {number} cx 中心 x（格） @param {number} cy 中心 y（格）
 * @param {number} rx 半轴 x（格） @param {number} ry 半轴 y（格）
 */
export function setLens(f, cx, cy, rx, ry, n) {
  const { N, W, c2, c } = f;
  const v = (c / n) * (c / n);
  for (let j = 1; j <= N; j++) {
    for (let i = 1; i <= N; i++) {
      const ex = (i - cx) / rx;
      const ey = (j - cy) / ry;
      if (ex * ex + ey * ey <= 1) c2[j * W + i] = v;
    }
  }
  rebuildLinks(f);
}

// ---------------------------------------------------------------------------
// 源
// ---------------------------------------------------------------------------

/**
 * 添加一个软源（高斯足迹，余弦驱动）
 * @param {object} f 波场
 * @param {object} o { type:'point'|'line', x, y, amp, freq, phase, sigma, vx, vy, x1 }
 *   amp 为辐射振幅（米）；vx/vy 为运动速度（格/秒）；x1 为运动终点（格）
 *   相位缺省取 π/2（余弦驱动）：正弦驱动自 t=0 开启时时间积分不为零，
 *   会在波场中留下一个不随时间衰减的零频（静态）偏移
 */
export function addSource(f, o) {
  const s = {
    type: o.type || 'point',
    x: o.x,
    y: o.y,
    amp: o.amp ?? 1e-3,
    freq: o.freq ?? 1,
    phase: o.phase ?? Math.PI / 2,
    sigma: o.sigma ?? 2.5,
    tau: o.tau ?? 0, // 开启包络时间常数（秒），0 = 瞬时开启
    vx: o.vx ?? 0,
    vy: o.vy ?? 0,
    x1: o.x1 ?? null,
    y1: o.y1 ?? null,
    omega: 0,
    S0: 0,
    r: 0,
  };
  calibrateSource(f, s);
  f.sources.push(s);
  return s;
}

/**
 * 标定源强度：使远场辐射振幅等于 amp
 *   · 线源（一维格林函数）：|u| = S₀·√(2π)σ·e^{−k²σ²/2} / (2kc²)
 *   · 点源（二维格林函数）：|u| = S₀·πσ²/(2c²)·√(2/(πkr))·e^{−k²σ²/2}
 *   e^{−k²σ²/2} 为高斯足迹的形状因子（远场只看到 ĝ(k) 而非 ĝ(0)）；
 *   末尾两个系数为数值标定修正（把网格色散与近场修正一并吸收）
 */
export function calibrateSource(f, s) {
  const c = f.c;
  const omega = 2 * Math.PI * s.freq;
  const k = omega / c;
  const sig = s.sigma * f.dx;
  const form = Math.exp(0.5 * k * k * sig * sig); // 形状因子的倒数
  if (s.type === 'line') {
    s.S0 = (0.92 * s.amp * 2 * k * c * c * form) / (Math.sqrt(2 * Math.PI) * sig);
  } else {
    s.S0 = ((1.18 * s.amp * 2 * c * c * form) / (Math.PI * sig * sig)) * Math.sqrt((Math.PI * k * R_REF) / 2);
  }
  s.omega = omega;
  s.r = 3 * s.sigma;
  return s;
}

/** 移除全部源 */
export function clearSources(f) {
  f.sources.length = 0;
}

function addPointTerm(f, s, acc, dt2) {
  const { W, N, uNew } = f;
  const i0 = Math.max(1, Math.floor(s.x - s.r));
  const i1 = Math.min(N, Math.ceil(s.x + s.r));
  const j0 = Math.max(1, Math.floor(s.y - s.r));
  const j1 = Math.min(N, Math.ceil(s.y + s.r));
  const inv = 1 / (2 * s.sigma * s.sigma);
  const a = acc * dt2;
  for (let j = j0; j <= j1; j++) {
    const dy = j - s.y;
    const row = j * W;
    for (let i = i0; i <= i1; i++) {
      const dx = i - s.x;
      const g = Math.exp(-(dx * dx + dy * dy) * inv);
      if (g > 1e-4) uNew[row + i] += a * g;
    }
  }
}

function addLineTerm(f, s, acc, dt2) {
  const { W, N, uNew } = f;
  const j0 = Math.max(1, Math.floor(s.y - s.r));
  const j1 = Math.min(N, Math.ceil(s.y + s.r));
  const inv = 1 / (2 * s.sigma * s.sigma);
  const a = acc * dt2;
  for (let j = j0; j <= j1; j++) {
    const dy = j - s.y;
    const g = Math.exp(-dy * dy * inv);
    if (g < 1e-4) continue;
    const row = j * W;
    for (let i = 1; i <= N; i++) uNew[row + i] += a * g;
  }
}

// ---------------------------------------------------------------------------
// 时间推进
// ---------------------------------------------------------------------------

/** 推进一个固定步长（蛙跳格式 + 软源） */
export function step(f) {
  const { W, N, k, damp, dt } = f;
  const u = f.u;
  const uOld = f.uOld;
  const uNew = f.uNew;
  const kE = k[0];
  const kW = k[1];
  const kN = k[2];
  const kS = k[3];
  const kNE = k[4];
  const kNW = k[5];
  const kSE = k[6];
  const kSW = k[7];
  const dt2 = dt * dt;
  for (let j = 1; j <= N; j++) {
    let p = j * W + 1;
    for (let i = 1; i <= N; i++, p++) {
      const uc = u[p];
      const uo = uOld[p];
      const lap =
        kE[p] * (u[p + 1] - uc) +
        kW[p] * (u[p - 1] - uc) +
        kN[p] * (u[p + W] - uc) +
        kS[p] * (u[p - W] - uc) +
        kNE[p] * (u[p + W + 1] - uc) +
        kNW[p] * (u[p + W - 1] - uc) +
        kSE[p] * (u[p - W + 1] - uc) +
        kSW[p] * (u[p - W - 1] - uc);
      uNew[p] = 2 * uc - uo + dt2 * lap - dt * damp[p] * (uc - uo);
    }
  }
  // 源项：软源直接叠加到加速度（不产生反射）
  const t = f.t + dt;
  const src = f.sources;
  for (let q = 0; q < src.length; q++) {
    const s = src[q];
    if (s.vx !== 0 || s.vy !== 0) {
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      if (s.x1 != null && s.x >= s.x1) {
        s.x = s.x1;
        s.vx = 0;
      }
      if (s.y1 != null && s.y >= s.y1) {
        s.y = s.y1;
        s.vy = 0;
      }
    }
    const env = s.tau > 0 ? 1 - Math.exp(-t / s.tau) : 1;
    const acc = s.S0 * env * Math.sin(s.omega * t + s.phase);
    if (acc !== 0) {
      if (s.type === 'line') addLineTerm(f, s, acc, dt2);
      else addPointTerm(f, s, acc, dt2);
    }
  }
  // 轮换缓冲：uOld ← uⁿ，u ← uⁿ⁺¹
  f.uOld = u;
  f.u = uNew;
  f.uNew = uOld;
  f.t = t;
  for (let q = 0; q < f.screens.length; q++) updateScreen(f, f.screens[q]);
  return f;
}

/**
 * 扣除全场平均值（零频分量）：水面体积守恒，同时消除源开启时留下的静态偏移。
 * 只处理内部格点，幽灵层保持为 0。
 */
export function removeMean(f) {
  const { W, N, u, uOld } = f;
  let s = 0;
  for (let j = 1; j <= N; j++) {
    let p = j * W + 1;
    for (let i = 1; i <= N; i++, p++) s += u[p];
  }
  const m = s / (N * N);
  if (m === 0) return 0;
  for (let j = 1; j <= N; j++) {
    let p = j * W + 1;
    for (let i = 1; i <= N; i++, p++) {
      u[p] -= m;
      uOld[p] -= m;
    }
  }
  return m;
}

/** 在 (x,y) 处"戳"一个高斯波包（位移与上一时刻同步增加 → 初速度为零，裂成两圈向外的波） */
export function poke(f, x, y, amp, sigma = 3) {
  const { W, N, u, uOld, solid } = f;
  const r = 3 * sigma;
  const i0 = Math.max(1, Math.floor(x - r));
  const i1 = Math.min(N, Math.ceil(x + r));
  const j0 = Math.max(1, Math.floor(y - r));
  const j1 = Math.min(N, Math.ceil(y + r));
  const inv = 1 / (2 * sigma * sigma);
  for (let j = j0; j <= j1; j++) {
    const dy = j - y;
    for (let i = i0; i <= i1; i++) {
      const dx = i - x;
      const g = amp * Math.exp(-(dx * dx + dy * dy) * inv);
      if (g < 1e-5 * Math.abs(amp)) continue;
      const p = j * W + i;
      if (solid[p]) continue;
      u[p] += g;
      uOld[p] += g;
    }
  }
}

// ---------------------------------------------------------------------------
// 诊断量
// ---------------------------------------------------------------------------

/**
 * 波场总能量（动能 + 势能）。
 * 势能取"交叉时间"形式 ¼ΣΣ k·Δuⁿ·Δuⁿ⁻¹，无源无阻尼时为蛙跳格式的严格守恒量。
 */
export function energy(f) {
  const { W, N, k, dt, dx } = f;
  const u = f.u;
  const uOld = f.uOld;
  const kE = k[0];
  const kW = k[1];
  const kN = k[2];
  const kS = k[3];
  const kNE = k[4];
  const kNW = k[5];
  const kSE = k[6];
  const kSW = k[7];
  const inv = 1 / dt;
  let kin = 0;
  let pot = 0;
  for (let j = 1; j <= N; j++) {
    let p = j * W + 1;
    for (let i = 1; i <= N; i++, p++) {
      const uc = u[p];
      const uo = uOld[p];
      const v = (uc - uo) * inv;
      kin += v * v;
      pot +=
        kE[p] * (u[p + 1] - uc) * (uOld[p + 1] - uo) +
        kW[p] * (u[p - 1] - uc) * (uOld[p - 1] - uo) +
        kN[p] * (u[p + W] - uc) * (uOld[p + W] - uo) +
        kS[p] * (u[p - W] - uc) * (uOld[p - W] - uo) +
        kNE[p] * (u[p + W + 1] - uc) * (uOld[p + W + 1] - uo) +
        kNW[p] * (u[p + W - 1] - uc) * (uOld[p + W - 1] - uo) +
        kSE[p] * (u[p - W + 1] - uc) * (uOld[p - W + 1] - uo) +
        kSW[p] * (u[p - W - 1] - uc) * (uOld[p - W - 1] - uo);
    }
  }
  const dA = dx * dx;
  const kinetic = 0.5 * kin * dA;
  const potential = 0.25 * pot * dA;
  return { kinetic, potential, total: kinetic + potential };
}

/** 全场最大位移绝对值 */
export function maxAbs(f) {
  const { W, N, u } = f;
  let m = 0;
  for (let j = 1; j <= N; j++) {
    let p = j * W + 1;
    for (let i = 1; i <= N; i++, p++) {
      const v = Math.abs(u[p]);
      if (v > m) m = v;
    }
  }
  return m;
}

/**
 * 把"上一时刻 → 当前时刻"的插值场写入带幽灵层的 tmp（渲染插值用，慢放也平滑）
 * @param {number} alpha 插值系数（1 = 当前时刻）
 */
export function mixField(f, tmp, alpha = 1) {
  const { W, N, u, uOld } = f;
  const a = alpha;
  const b = 1 - alpha;
  for (let j = 1; j <= N; j++) {
    let p = j * W + 1;
    for (let i = 1; i <= N; i++, p++) tmp[p] = b * uOld[p] + a * u[p];
  }
  return tmp;
}

/**
 * 9 点各向同性拉普拉斯算子（等权），结果写入不带幽灵层的 out（N×N）
 * @param {Float32Array} src 带幽灵层的源场（缺省为当前场）
 */
export function laplacian(f, out, src = f.u) {
  const { W, N, dx } = f;
  const inv = 1 / (dx * dx);
  const wA = W_AXIAL * inv;
  const wD = W_DIAG * inv;
  const wC = W_CENTER * inv;
  let q = 0;
  for (let j = 1; j <= N; j++) {
    let p = j * W + 1;
    for (let i = 1; i <= N; i++, p++, q++) {
      out[q] =
        wA * (src[p + 1] + src[p - 1] + src[p + W] + src[p - W]) +
        wD * (src[p + W + 1] + src[p + W - 1] + src[p - W + 1] + src[p - W - 1]) +
        wC * src[p];
    }
  }
  return out;
}

/** 双线性插值取样（格坐标，格心在整数上） */
export function sample(f, x, y, u = f.u) {
  const { W, N } = f;
  if (x < 1) x = 1;
  else if (x > N) x = N;
  if (y < 1) y = 1;
  else if (y > N) y = N;
  let i = Math.floor(x);
  let j = Math.floor(y);
  if (i > N - 1) i = N - 1;
  if (j > N - 1) j = N - 1;
  const fx = x - i;
  const fy = y - j;
  const p = j * W + i;
  const a = u[p] + (u[p + 1] - u[p]) * fx;
  const b = u[p + W] + (u[p + W + 1] - u[p + W]) * fx;
  return a + (b - a) * fy;
}

/** 沿一条线段取样 n 个点（等间距），返回剖面 */
export function profileAlong(f, x0, y0, x1, y1, n = 256, out = new Float32Array(n)) {
  for (let i = 0; i < n; i++) {
    const s = i / (n - 1);
    out[i] = sample(f, x0 + (x1 - x0) * s, y0 + (y1 - y0) * s);
  }
  return out;
}

/**
 * 沿一条线段测量空间波长（上升过零点的平均间距），返回与输入坐标相同的单位
 * @returns {{lambda:number, count:number}}
 */
export function wavelengthAlong(f, x0, y0, x1, y1, n = 400) {
  const len = Math.hypot(x1 - x0, y1 - y0);
  const ds = len / (n - 1);
  const zc = [];
  let prev = sample(f, x0, y0);
  for (let i = 1; i < n; i++) {
    const s = i / (n - 1);
    const v = sample(f, x0 + (x1 - x0) * s, y0 + (y1 - y0) * s);
    if (prev <= 0 && v > 0) zc.push((i - 1 + prev / (prev - v)) * ds);
    prev = v;
  }
  if (zc.length < 2) return { lambda: 0, count: zc.length };
  return { lambda: (zc[zc.length - 1] - zc[0]) / (zc.length - 1), count: zc.length - 1 };
}

// ---------------------------------------------------------------------------
// 屏幕线：时间平均强度（振幅平方的指数滑动平均）
// ---------------------------------------------------------------------------

/**
 * 创建屏幕线
 * @param {number} tau 滑动平均时间常数（秒）
 */
export function createScreen(f, x0, y0, x1, y1, n = 200, tau = 1.2) {
  const sc = {
    x0,
    y0,
    x1,
    y1,
    n,
    tau,
    decay: Math.exp(-f.dt / tau),
    acc: new Float64Array(n),
    xs: new Float64Array(n),
    ys: new Float64Array(n),
    len: Math.hypot(x1 - x0, y1 - y0),
  };
  for (let i = 0; i < n; i++) {
    const s = i / (n - 1);
    sc.xs[i] = x0 + (x1 - x0) * s;
    sc.ys[i] = y0 + (y1 - y0) * s;
  }
  return sc;
}

/** 每步调用：acc ← acc·decay + u²·(1 − decay) */
export function updateScreen(f, sc) {
  const { u } = f;
  const d = sc.decay;
  const a = 1 - d;
  const acc = sc.acc;
  for (let i = 0; i < sc.n; i++) acc[i] = acc[i] * d + sample(f, sc.xs[i], sc.ys[i], u) ** 2 * a;
}

/** 屏幕线上的时间平均强度剖面 ⟨u²⟩ */
export function intensityAlong(f, sc) {
  return sc.acc;
}

/** 清空屏幕线统计 */
export function clearScreen(sc) {
  sc.acc.fill(0);
}

// ---------------------------------------------------------------------------
// 明纹分析
// ---------------------------------------------------------------------------

/** 局部极大（严格大于两侧）且高于 minRel·max；抛物线细化到亚采样精度 */
export function findPeaks(prof, { minRel = 0.3, minGap = 3 } = {}) {
  const n = prof.length;
  let mx = 0;
  for (let i = 0; i < n; i++) if (prof[i] > mx) mx = prof[i];
  if (!(mx > 0)) return [];
  const thr = mx * minRel;
  const out = [];
  for (let i = 1; i < n - 1; i++) {
    if (prof[i] < thr) continue;
    if (prof[i] >= prof[i - 1] && prof[i] > prof[i + 1]) {
      if (out.length && i - out[out.length - 1] < minGap) {
        if (prof[i] > prof[out[out.length - 1]]) out[out.length - 1] = i;
      } else out.push(i);
    }
  }
  return out;
}

function refinePeak(prof, i) {
  if (i <= 0 || i >= prof.length - 1) return i;
  const a = prof[i - 1];
  const b = prof[i];
  const c = prof[i + 1];
  const den = a - 2 * b + c;
  return den === 0 ? i : i + (0.5 * (a - c)) / den;
}

/**
 * 分析屏幕线上的干涉条纹
 * @returns {{count:number, spacing:number, positions:number[], profile:Float64Array, ok:boolean}}
 *   spacing 为以最亮明纹为中心的 2·half+1 条明纹的最小二乘间距（与屏幕线长度同单位）
 */
export function analyzeFringes(f, sc, { minRel = 0.3, half = 1 } = {}) {
  const n = sc.n;
  const prof = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = sc.acc[Math.max(0, i - 1)];
    const b = sc.acc[i];
    const c = sc.acc[Math.min(n - 1, i + 1)];
    prof[i] = (a + 2 * b + c) / 4;
  }
  const pk = findPeaks(prof, { minRel });
  const ds = sc.len / (n - 1);
  const positions = pk.map((i) => refinePeak(prof, i) * ds);
  if (pk.length < 2) return { count: pk.length, spacing: 0, positions, profile: prof, ok: false };
  let bi = 0;
  for (let i = 1; i < pk.length; i++) if (prof[pk[i]] > prof[pk[bi]]) bi = i;
  const i0 = Math.max(0, bi - half);
  const i1 = Math.min(pk.length - 1, bi + half);
  const m = i1 - i0 + 1;
  if (m < 2) return { count: pk.length, spacing: 0, positions, profile: prof, ok: false };
  let sk = 0;
  let sp = 0;
  let skk = 0;
  let skp = 0;
  for (let q = 0; q < m; q++) {
    const pos = positions[i0 + q];
    sk += q;
    sp += pos;
    skk += q * q;
    skp += q * pos;
  }
  const den = m * skk - sk * sk;
  const spacing = den > 0 ? (m * skp - sk * sp) / den : 0;
  return { count: pk.length, spacing, positions, profile: prof, ok: spacing > 0 };
}

/** 多普勒效应：声源前方（运动方向）波长 λ′ = λ(1 − v/c) */
export function dopplerWavelength(lambda, mach) {
  return lambda * (1 - mach);
}
