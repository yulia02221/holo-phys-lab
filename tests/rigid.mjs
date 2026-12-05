// 刚体转动：物理内核校验（纯数值，不依赖浏览器）
import {
  SHAPES,
  setupOf,
  makeParams,
  step,
  energy,
  angularMomentum,
  angularMomentumBody,
  omegaLab,
  axisLab,
  nutation,
  principal,
  inertiaOf,
  inertiaAboutPoint,
  initialQuat,
  precessionRate,
} from '../src/experiments/rigid/physics.js';

const DEG = Math.PI / 180;
const H = 1 / 4000; // 与实验一致的固定步长

/** 以固定步长推进若干秒 */
function run(s, p, seconds, each) {
  const n = Math.round(seconds / H);
  for (let i = 0; i < n; i++) {
    step(s, 0, H, p);
    if (each) each(i + 1);
  }
}

/** 由形状构造自由转动参数 */
function freeParams(key) {
  const su = setupOf(key);
  return makeParams({ I1: su.values[0], I2: su.values[1], I3: su.values[2], M: su.mass });
}

export function physicsTests() {
  const out = [];

  // 1. 自由转动：能量与角动量守恒（60 s，一般取向）
  {
    const p = freeParams('book');
    const s = new Float64Array([3.1, -7.4, 5.2, 1, 0, 0, 0]);
    const E0 = energy(s, 0, p);
    const L0 = angularMomentum(s, 0, p);
    const L0m = Math.hypot(L0[0], L0[1], L0[2]);
    let dE = 0;
    let dL = 0;
    run(s, p, 60, (i) => {
      if (i % 200) return;
      dE = Math.max(dE, Math.abs((energy(s, 0, p) - E0) / E0));
      const L = angularMomentum(s, 0, p);
      dL = Math.max(dL, Math.hypot(L[0] - L0[0], L[1] - L0[1], L[2] - L0[2]) / L0m);
    });
    out.push({ name: '自由转动能量相对漂移（60 s）', value: dE, pass: dE < 1e-8 });
    out.push({ name: '自由转动角动量矢量相对漂移（60 s）', value: dL, pass: dL < 1e-8 });
  }

  // 2. 球对称体（I₁=I₂=I₃）：角速度恒定
  {
    const p = makeParams({ I1: 2, I2: 2, I3: 2 });
    const s = new Float64Array([4, -3, 6, 1, 0, 0, 0]);
    let dev = 0;
    run(s, p, 20, (i) => {
      if (i % 400) return;
      dev = Math.max(dev, Math.hypot(s[0] - 4, s[1] + 3, s[2] - 6));
    });
    out.push({ name: '球对称体角速度漂移 (rad/s)', value: dev, pass: dev < 1e-12 });
  }

  // 3. 绕主轴旋转：角速度不变（精确解），三个主轴都验证
  {
    const p = freeParams('book');
    let dev = 0;
    for (let k = 0; k < 3; k++) {
      const w = new Float64Array([0, 0, 0]);
      w[k] = 11;
      const s = new Float64Array([w[0], w[1], w[2], 1, 0, 0, 0]);
      run(s, p, 10, (i) => {
        if (i % 400) return;
        dev = Math.max(dev, Math.hypot(s[0] - w[0], s[1] - w[1], s[2] - w[2]));
      });
    }
    out.push({ name: '绕主轴旋转角速度偏差 (rad/s)', value: dev, pass: dev < 1e-12 });
  }

  // 4. 中间轴不稳定：微小扰动按 e^{λt} 指数增长，λ = ω₂√((I₃−I₂)(I₂−I₁)/(I₁I₃))
  {
    const p = freeParams('book');
    const w2 = 10;
    const lam = w2 * Math.sqrt(((p.I3 - p.I2) * (p.I2 - p.I1)) / (p.I1 * p.I3));
    const d = 1e-6;
    const s = new Float64Array([d, w2, 0, 1, 0, 0, 0]);
    run(s, p, 1);
    const dev = Math.abs(s[0] / (d * Math.cosh(lam)) - 1);
    out.push({ name: '中间轴扰动增长与 cosh(λt) 的相对偏差', value: dev, pass: dev < 1e-2 && s[0] / d > 100 });
  }

  // 5. 最大 / 最小惯量轴稳定：微小扰动保持有界
  {
    const p = freeParams('book');
    const d = 1e-3;
    let dev = 0;
    for (const k of [0, 2]) {
      const w = new Float64Array([0, 0, 0]);
      w[k] = 10;
      const s = new Float64Array([w[0] + (k === 0 ? 0 : d), w[1] + (k === 0 ? d : 0), w[2], 1, 0, 0, 0]);
      let m = 0;
      run(s, p, 20, (i) => {
        if (i % 400) return;
        const t1 = k === 0 ? s[1] : s[0];
        const t2 = k === 0 ? s[2] : s[1];
        m = Math.max(m, Math.hypot(t1, t2));
      });
      dev = Math.max(dev, m / d);
    }
    out.push({ name: '最大/最小轴横向扰动与初值之比（应保持有界）', value: dev, pass: dev < 5 });
  }

  // 6. 对称陀螺无力矩：章动角 cosθ = 2E/(|ω||L|) 守恒、L₃ 守恒
  {
    const p = makeParams({ I1: 1, I2: 1, I3: 3 });
    const s = new Float64Array([2, 0, 8, 1, 0, 0, 0]);
    const c0 = Math.cos(nutation(s, 0, p));
    const L30 = p.I3 * s[2];
    let dc = 0;
    let dL3 = 0;
    run(s, p, 30, (i) => {
      if (i % 400) return;
      dc = Math.max(dc, Math.abs(Math.cos(nutation(s, 0, p)) - c0));
      dL3 = Math.max(dL3, Math.abs(p.I3 * s[2] - L30));
    });
    out.push({ name: '对称陀螺章动角 cosθ 漂移', value: dc, pass: dc < 1e-9 });
    out.push({ name: '对称陀螺 L₃ 漂移 (kg·m²/s)', value: dL3, pass: dL3 < 1e-10 });
  }

  // 7. 对称陀螺无力矩：ω 绕 L 的进动角速度 = |L|/I₁（解析解）
  {
    const p = makeParams({ I1: 1, I2: 1, I3: 3 });
    const s = new Float64Array([2, 0, 8, 1, 0, 0, 0]);
    const L = angularMomentum(s, 0, p);
    const Lm = Math.hypot(L[0], L[1], L[2]);
    const lh = [L[0] / Lm, L[1] / Lm, L[2] / Lm];
    const w0 = omegaLab(s, 0);
    const dot = w0[0] * lh[0] + w0[1] * lh[1] + w0[2] * lh[2];
    const e1 = [w0[0] - dot * lh[0], w0[1] - dot * lh[1], w0[2] - dot * lh[2]];
    const n1 = Math.hypot(e1[0], e1[1], e1[2]);
    for (let i = 0; i < 3; i++) e1[i] /= n1;
    const e2 = [lh[1] * e1[2] - lh[2] * e1[1], lh[2] * e1[0] - lh[0] * e1[2], lh[0] * e1[1] - lh[1] * e1[0]];
    const az = () => {
      const w = omegaLab(s, 0);
      return Math.atan2(w[0] * e2[0] + w[1] * e2[1] + w[2] * e2[2], w[0] * e1[0] + w[1] * e1[1] + w[2] * e1[2]);
    };
    const a0 = az();
    const T = 0.1;
    run(s, p, T);
    const rate = (az() - a0) / T;
    const rel = Math.abs(rate - Lm / p.I1) / (Lm / p.I1);
    out.push({ name: 'ω 绕 L 进动角速度与 |L|/I₁ 的相对偏差', value: rel, pass: rel < 1e-5 });
  }

  // 8. 重陀螺进动：实测进动角速度与 Mgl/(I₃ω₃) 的偏差
  {
    const su = setupOf('rotor', { grav: true });
    const p = makeParams({
      I1: su.values[0],
      I2: su.values[1],
      I3: su.values[2],
      M: su.mass,
      g: 9.81,
      dx: su.d[0],
      dy: su.d[1],
      dz: su.d[2],
      grav: true,
    });
    p.l = su.l;
    const sym = su.symAxis;
    const q0 = initialQuat(su.upP, 20 * DEG);
    const w = new Float64Array(3);
    w[sym] = 130;
    const s = new Float64Array([w[0], w[1], w[2], q0[0], q0[1], q0[2], q0[3]]);
    const azOf = () => {
      const a = axisLab(s, 0, sym);
      return Math.atan2(a[0], a[2]);
    };
    let prev = azOf();
    let acc = 0;
    run(s, p, 2, () => {
      const a = azOf();
      let d = a - prev;
      if (d > Math.PI) d -= 2 * Math.PI;
      else if (d < -Math.PI) d += 2 * Math.PI;
      acc += d;
      prev = a;
    });
    const acc0 = acc;
    run(s, p, 10, () => {
      const a = azOf();
      let d = a - prev;
      if (d > Math.PI) d -= 2 * Math.PI;
      else if (d < -Math.PI) d += 2 * Math.PI;
      acc += d;
      prev = a;
    });
    const measured = (acc - acc0) / 10;
    const theory = precessionRate(p, s[sym], sym);
    const rel = Math.abs(measured - theory) / Math.abs(theory);
    out.push({ name: '重陀螺进动角速度与 Mgl/(I₃ω₃) 的相对偏差', value: rel, pass: rel < 0.1 });
  }

  // 9. 转动惯量：长方体解析值、平行轴定理与对角化重构
  {
    const { mass, I } = inertiaOf(SHAPES.book);
    const [a, b, c] = SHAPES.book.parts[0].size;
    const ref = [(mass / 12) * (b * b + c * c), (mass / 12) * (a * a + c * c), (mass / 12) * (a * a + b * b)];
    const dev = Math.max(Math.abs(I[0] - ref[0]), Math.abs(I[4] - ref[1]), Math.abs(I[8] - ref[2]));
    // 平行轴定理：平移后迹增加 2 M d²
    const d = [0.03, -0.02, 0.05];
    const Ip = inertiaAboutPoint(I, mass, d);
    const d2 = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
    const tr = Ip[0] + Ip[4] + Ip[8] - (I[0] + I[4] + I[8]) - 2 * mass * d2;
    // 对角化：R·diag·Rᵀ 应还原原矩阵
    const pr = principal(Ip);
    let rec = 0;
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        let v = 0;
        for (let k = 0; k < 3; k++) v += pr.R[i * 3 + k] * pr.values[k] * pr.R[j * 3 + k];
        rec = Math.max(rec, Math.abs(v - Ip[i * 3 + j]));
      }
    }
    out.push({ name: '长方体转动惯量与解析值的偏差 (kg·m²)', value: dev, pass: dev < 1e-15 });
    out.push({ name: '平行轴定理迹增量偏差', value: Math.abs(tr), pass: Math.abs(tr) < 1e-15 });
    out.push({ name: '主轴对角化重构误差 (kg·m²)', value: rec, pass: rec < 1e-14 });
  }

  // 10. T 形手柄：中间惯量轴沿细杆（形状系 y 轴）；对称转子 I₁ = I₂
  {
    const tee = setupOf('tee');
    const R = tee.R;
    // 第 2 主轴（中间轴，索引 1）在形状系中的方向应为 ±y
    const dev = Math.abs(Math.abs(R[1 * 3 + 1]) - 1);
    out.push({ name: 'T 形手柄中间轴与细杆方向的偏差', value: dev, pass: dev < 1e-9 });
    const rotor = setupOf('rotor');
    const dI = Math.abs(rotor.values[1] - rotor.values[0]) / rotor.values[0];
    out.push({ name: '对称转子 I₁ 与 I₂ 的相对差', value: dI, pass: dI < 1e-9 });
  }

  // 11. 恒等式 ω·L = 2E 与四元数模长
  {
    const p = freeParams('tee');
    const s = new Float64Array([2.2, -5.1, 3.7, 0.8, 0.3, -0.4, 0.2]);
    const qn0 = Math.hypot(s[3], s[4], s[5], s[6]);
    for (let i = 3; i < 7; i++) s[i] /= qn0; // 先归一化姿态
    const w = omegaLab(s, 0);
    const L = angularMomentum(s, 0, p);
    const wL = w[0] * L[0] + w[1] * L[1] + w[2] * L[2];
    const dev = Math.abs(wL - 2 * energy(s, 0, p)) / Math.abs(wL);
    run(s, p, 5);
    const qn = Math.abs(Math.hypot(s[3], s[4], s[5], s[6]) - 1);
    out.push({ name: '恒等式 ω·L = 2E 的相对偏差', value: dev, pass: dev < 1e-12 });
    out.push({ name: '四元数模长偏差', value: qn, pass: qn < 1e-12 });
  }

  // 12. 角动量本体系分量与能量一致：自由转动时 |L| 与 E 同时守恒（对称转子）
  {
    const p = freeParams('rotor');
    const s = new Float64Array([1.5, -0.5, 9, 1, 0, 0, 0]);
    const E0 = energy(s, 0, p);
    const Lb = angularMomentumBody(s, 0, p);
    const L0 = Math.hypot(Lb[0], Lb[1], Lb[2]);
    let dE = 0;
    let dL = 0;
    run(s, p, 60, (i) => {
      if (i % 400) return;
      dE = Math.max(dE, Math.abs((energy(s, 0, p) - E0) / E0));
      const b = angularMomentumBody(s, 0, p);
      dL = Math.max(dL, Math.abs((Math.hypot(b[0], b[1], b[2]) - L0) / L0));
    });
    out.push({ name: '对称转子自由转动 |L| 相对漂移（60 s）', value: dL, pass: dL < 1e-8 && dE < 1e-8 });
  }

  return out;
}
