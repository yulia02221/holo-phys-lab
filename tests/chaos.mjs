// 混沌双摆：物理内核校验（纯数值，不依赖浏览器）
import { makeParams, rk4, energy, angularMomentum } from '../src/experiments/chaos/physics.js';

const DEG = Math.PI / 180;

export function physicsTests() {
  const p = makeParams();
  const h = 2.5e-4;
  const out = [];

  // 1. 能量守恒（混沌轨道，30 s）
  {
    const s = new Float64Array([120 * DEG, -10 * DEG, 0, 0]);
    const E0 = energy(s, p);
    let max = 0;
    for (let i = 0; i < 30 / h; i++) {
      rk4(s, 0, h, p);
      if (i % 200 === 0) max = Math.max(max, Math.abs((energy(s, p) - E0) / E0));
    }
    out.push({ name: '能量相对误差（30 s）', value: max, pass: max < 1e-7 });
  }

  // 2. 小角度简正模周期：等质量等摆长，θ₂ = √2 θ₁，ω² = (2−√2) g / L
  {
    const wIn = Math.sqrt((2 - Math.SQRT2) * p.g / p.L1);
    const s = new Float64Array([0.01, 0.01 * Math.SQRT2, 0, 0]);
    let prev = s[0];
    let t = 0;
    const z = [];
    for (let i = 0; i < 400000 && z.length < 6; i++) {
      rk4(s, 0, h, p);
      t += h;
      if (prev > 0 && s[0] <= 0) z.push(t - (h * s[0]) / (s[0] - prev));
      prev = s[0];
    }
    const T = (z[z.length - 1] - z[0]) / (z.length - 1);
    const rel = Math.abs(T - (2 * Math.PI) / wIn) / ((2 * Math.PI) / wIn);
    out.push({ name: '简正模周期相对偏差', value: rel, pass: rel < 1e-4 });
  }

  // 3. 时间反演：5 s 后速度反向，再演化 5 s 应回到初态
  {
    const s = new Float64Array([120 * DEG, -10 * DEG, 0, 0]);
    const init = Array.from(s);
    for (let i = 0; i < 5 / h; i++) rk4(s, 0, h, p);
    s[2] = -s[2];
    s[3] = -s[3];
    for (let i = 0; i < 5 / h; i++) rk4(s, 0, h, p);
    const err = Math.hypot(s[0] - init[0], s[1] - init[1], s[2] - init[2], s[3] - init[3]);
    out.push({ name: '时间反演回归误差', value: err, pass: err < 1e-6 });
  }

  // 4. 混沌：1e-6 rad 的初值差异在 20 s 内被放大到 1 rad
  {
    const a = new Float64Array([120 * DEG, -10 * DEG, 0, 0]);
    const b = new Float64Array([120 * DEG + 1e-6, -10 * DEG, 0, 0]);
    let t = 0;
    let tDiv = Infinity;
    for (let i = 0; i < 20 / h; i++) {
      rk4(a, 0, h, p);
      rk4(b, 0, h, p);
      t += h;
      if (tDiv === Infinity && Math.hypot(a[0] - b[0], a[1] - b[1]) > 1) tDiv = t;
    }
    out.push({ name: '发散到 1 rad 的时间 (s)', value: tDiv, pass: tDiv < 20 });
  }

  // 5. g = 0：角动量守恒，且相邻轨道只线性分离
  {
    const q = makeParams({ g: 0 });
    const a = new Float64Array([90 * DEG, 0, 2, -3]);
    const b = new Float64Array([90 * DEG + 1e-4, 0, 2, -3]);
    const L0 = angularMomentum(a, q);
    for (let i = 0; i < 60 / h; i++) {
      rk4(a, 0, h, q);
      rk4(b, 0, h, q);
    }
    const dL = Math.abs(angularMomentum(a, q) - L0);
    const div = Math.hypot(a[0] - b[0], a[1] - b[1]);
    out.push({ name: 'g=0 角动量漂移', value: dL, pass: dL < 1e-9 });
    out.push({ name: 'g=0 60 s 后分离角 (rad)', value: div, pass: div < 0.05 });
  }

  // 6. 周期轨道：θ₁=47.678°, θ₂=61.958° 静止释放，T = 3.111 s
  {
    const s = new Float64Array([47.678 * DEG, 61.958 * DEG, 0, 0]);
    const i0 = s[0];
    const i1 = s[1];
    let best = Infinity;
    for (let i = 0; i < 3.111 / h; i++) {
      rk4(s, 0, h, p);
      best = Math.min(best, Math.hypot(s[0] - i0, s[1] - i1, s[2], s[3]));
    }
    out.push({ name: '周期轨道回归误差', value: best, pass: best < 1e-3 });
  }

  return out;
}
