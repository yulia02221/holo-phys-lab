// 波动与干涉：物理内核校验（纯数值，不依赖浏览器）
import {
  createField,
  step,
  addSource,
  poke,
  energy,
  sample,
  removeMean,
  setSponge,
  setBarrier,
  wavelengthAlong,
  createScreen,
  analyzeFringes,
  W_AXIAL,
  W_DIAG,
  W_CENTER,
} from '../src/experiments/waves/physics.js';

const N = 224;
const DX = 1.2 / N;
const C = 0.3;
const DT = (0.5 * DX) / C;
const SIG = 1.5;
const gx = (x) => (x + 0.6) / DX + 0.5;
const SPONGE = 20;

function mk({ sponge = SPONGE, sigma = 34 } = {}) {
  const f = createField(N, { dx: DX, c: C, dt: DT });
  if (sponge) setSponge(f, sponge, sigma);
  return f;
}

/** 推进 seconds 秒，每 8 步扣除一次全场平均值（与实验模块一致） */
function run(f, seconds, { mean = true } = {}) {
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) {
    step(f);
    if (mean && i % 8 === 0) removeMean(f);
  }
}

/** 上升过零点时刻（线性插值） */
function zeroCrossings(ts, vs, tMin = 0) {
  const out = [];
  for (let i = 1; i < vs.length; i++) {
    if (ts[i] < tMin) continue;
    if (vs[i - 1] <= 0 && vs[i] > 0) out.push(ts[i - 1] + ((ts[i] - ts[i - 1]) * -vs[i - 1]) / (vs[i] - vs[i - 1]));
  }
  return out;
}

export function physicsTests() {
  const out = [];

  // 0. 9 点各向同性拉普拉斯算子的权重：边 2/3、对角 1/6、中心 −10/3
  {
    const w = 4 * W_AXIAL + 4 * W_DIAG + W_CENTER;
    out.push({ name: '拉普拉斯算子权重之和（应为 0）', value: w, pass: Math.abs(w) < 1e-12 && Math.abs(W_CENTER + 10 / 3) < 1e-12 });
  }

  // 1. 平面波传播速度：线源激发平面波，由空间波长与已知频率反推相速度
  {
    const f = mk();
    const lam = 0.08;
    const freq = C / lam;
    addSource(f, { type: 'line', x: gx(0), y: gx(-0.3), amp: 0.003, freq, sigma: SIG, tau: (4 * lam) / C });
    run(f, 4.5);
    const y0 = gx(-0.1);
    const y1 = gx(0.45);
    const n = 800;
    const zc = [];
    let prev = sample(f, gx(0), y0);
    for (let i = 1; i < n; i++) {
      const y = y0 + ((y1 - y0) * i) / (n - 1);
      const v = sample(f, gx(0), y);
      if (prev <= 0 && v > 0) zc.push((i - 1 + prev / (prev - v)) * ((y1 - y0) * DX) / (n - 1));
      prev = v;
    }
    const lamNum = (zc[zc.length - 1] - zc[0]) / (zc.length - 1);
    const cNum = lamNum * freq;
    const rel = Math.abs(cNum - C) / C;
    out.push({ name: '平面波相速度相对偏差', value: rel, pass: rel < 0.02 && zc.length >= 3 });
  }

  // 2. 无源无阻尼总能量守恒（交叉时间形式的离散能量应为蛙跳格式的守恒量）
  {
    const f = mk({ sponge: 0 });
    poke(f, N / 2, N / 2, 0.004, 8);
    const E0 = energy(f).total;
    let worst = 0;
    const n = Math.round(2.5 / DT);
    for (let i = 0; i < n; i++) {
      step(f);
      if (i % 32 === 0) worst = Math.max(worst, Math.abs((energy(f).total - E0) / E0));
    }
    out.push({ name: '无源无阻尼总能量相对变化（2.5 s）', value: worst, pass: worst < 0.05 });
  }

  // 3. 驻波频率：闭合水池中的本征模 u = A·cos(nπx/W)·cos(ωt)
  {
    const f = mk({ sponge: 0 });
    const n = 4;
    const k = (n * Math.PI) / (N * DX);
    const A = 0.002;
    for (let j = 1; j <= N; j++) {
      for (let i = 1; i <= N; i++) {
        const v = A * Math.cos(k * (i - 0.5) * DX);
        f.u[j * f.W + i] = v;
        f.uOld[j * f.W + i] = v;
      }
    }
    const px = Math.round(gx(0.15));
    const py = Math.round(N / 2);
    const ts = [];
    const vs = [];
    for (let i = 0; i < 4 / DT; i++) {
      step(f);
      ts.push(f.t);
      vs.push(sample(f, px, py));
    }
    const z = zeroCrossings(ts, vs, 0.2);
    const T = (z[z.length - 1] - z[0]) / (z.length - 1);
    const fNum = 1 / T;
    const fTh = (C * k) / (2 * Math.PI);
    const rel = Math.abs(fNum - fTh) / fTh;
    out.push({ name: '驻波本征频率相对偏差', value: rel, pass: rel < 2e-3 });
  }

  // 4. 双源干涉：远场条纹间距与 λL/d 的偏差
  {
    const f = mk();
    const lam = 0.05;
    const d = 0.36;
    const L = 0.75;
    const ys = gx(-0.3);
    const xc = (N + 1) / 2;
    const tau = (4 * lam) / C;
    addSource(f, { x: xc - d / 2 / DX, y: ys, amp: 0.003, freq: C / lam, sigma: SIG, tau });
    addSource(f, { x: xc + d / 2 / DX, y: ys, amp: 0.003, freq: C / lam, sigma: SIG, tau });
    const m = SPONGE + 2;
    const sc = createScreen(f, 1 + m, ys + L / DX, N - m, ys + L / DX, 240, 1.2);
    f.screens.push(sc);
    run(f, 9);
    const r = analyzeFringes(f, sc);
    const th = (lam * L) / d;
    const meas = r.spacing * DX;
    const rel = Math.abs(meas - th) / th;
    out.push({ name: '双源干涉条纹间距相对偏差', value: rel, pass: rel < 0.05 && r.count >= 5 });
  }

  // 5. 多普勒频移：运动声源前方波长 ≈ λ(1 − v/c)
  {
    const f = mk();
    const lam = 0.12;
    const mach = 0.6;
    const ys = gx(-0.3);
    const s = addSource(f, { x: gx(-0.5), y: ys, amp: 0.003, freq: C / lam, sigma: SIG, tau: (4 * lam) / C, vx: (mach * C) / DX, x1: gx(0.12) });
    const T = (gx(0.12) - gx(-0.5)) / ((mach * C) / DX);
    run(f, T * 0.92);
    const lamC = lam / DX;
    const front = gx(-0.5) + (C / DX) * f.t - 3;
    const x0 = s.x + 1.5 * lamC * (1 - mach) + 2;
    const x1 = Math.min(s.x + 9 * lamC, N - SPONGE - 2, front);
    const w = wavelengthAlong(f, x0, ys, x1, ys, 400);
    const th = lam * (1 - mach);
    const rel = Math.abs(w.lambda * DX - th) / th;
    out.push({ name: '多普勒前方波长相对偏差', value: rel, pass: rel < 0.1 && w.count >= 2 });
  }

  // 6. 各向同性：点源波前在 8 个方向上的相速度差
  {
    const f = mk();
    const lam = 0.08;
    const c0 = (N + 1) / 2;
    addSource(f, { x: c0, y: c0, amp: 0.003, freq: C / lam, sigma: SIG, tau: (4 * lam) / C });
    const r1 = 0.16;
    const r2 = 0.34;
    const dirs = [];
    for (let a = 0; a < 8; a++) dirs.push((a * Math.PI) / 4);
    const rec = dirs.map(() => ({ ts: [], v1: [], v2: [] }));
    for (let i = 0; i < 5 / DT; i++) {
      step(f);
      if (i % 8 === 0) removeMean(f);
      for (let q = 0; q < 8; q++) {
        rec[q].ts.push(f.t);
        rec[q].v1.push(sample(f, c0 + (r1 / DX) * Math.cos(dirs[q]), c0 + (r1 / DX) * Math.sin(dirs[q])));
        rec[q].v2.push(sample(f, c0 + (r2 / DX) * Math.cos(dirs[q]), c0 + (r2 / DX) * Math.sin(dirs[q])));
      }
    }
    const cs = [];
    for (let q = 0; q < 8; q++) {
      const z1 = zeroCrossings(rec[q].ts, rec[q].v1, 2.0);
      const z2 = zeroCrossings(rec[q].ts, rec[q].v2, 2.6);
      const k = Math.min(z1.length, z2.length) - 1;
      if (k < 1) continue;
      let d = 0;
      for (let i = 1; i <= k; i++) d += z2[i] - z1[i];
      cs.push((r2 - r1) / (d / k));
    }
    const mean = cs.reduce((a, b) => a + b, 0) / cs.length;
    const spread = (Math.max(...cs) - Math.min(...cs)) / mean;
    out.push({ name: '点源波前各向异性（8 方向相速度极差）', value: spread, pass: spread < 0.02 && cs.length === 8 });
  }

  // 7. 衍射：窄缝（a = λ）时波绕进几何阴影区
  {
    const f = mk();
    const lam = 0.06;
    const a = 0.06;
    const ys = gx(-0.3);
    const yb = gx(-0.02);
    addSource(f, { type: 'line', x: gx(0), y: ys, amp: 0.003, freq: C / lam, sigma: SIG, tau: (4 * lam) / C });
    setBarrier(f, yb, a / 2 / DX, 2);
    const inc = { x: gx(0), y: yb - 0.1 / DX };
    const sh = { x: gx(a / 2 + 0.06), y: yb + 0.25 / DX };
    const k = 1 - Math.exp(-DT / 0.6);
    let e1 = 0;
    let e2 = 0;
    const n = Math.round(8 / DT);
    for (let i = 0; i < n; i++) {
      step(f);
      if (i % 8 === 0) removeMean(f);
      if (i > 5.5 / DT) {
        e1 += (sample(f, inc.x, inc.y) ** 2 - e1) * k;
        e2 += (sample(f, sh.x, sh.y) ** 2 - e2) * k;
      }
    }
    const ratio = Math.sqrt(e2 / e1);
    out.push({ name: '单缝衍射：阴影区/入射振幅（a = λ）', value: ratio, pass: ratio > 0.1 });
  }

  // 8. 吸收边界：池壁反射系数（由吸收层前一点处包络的极大/极小值反推）
  {
    const f = mk();
    const lam = 0.06;
    addSource(f, { type: 'line', x: gx(0), y: gx(-0.3), amp: 0.003, freq: C / lam, sigma: SIG, tau: (4 * lam) / C });
    const py = N - SPONGE - 8;
    let mx = 0;
    let mn = 0;
    const n = Math.round(7 / DT);
    for (let i = 0; i < n; i++) {
      step(f);
      if (i % 8 === 0) removeMean(f);
      if (f.t > 5) {
        const v = sample(f, gx(0), py);
        if (v > mx) mx = v;
        if (v < mn) mn = v;
      }
    }
    const R = (mx + mn) / (mx - mn);
    out.push({ name: '吸收边界：池壁反射系数', value: R, pass: R < 0.2 });
  }

  return out;
}
