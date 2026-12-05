// 库仑扭秤物理内核校验
import * as P from '../src/experiments/coulomb/physics.js';
import { K_COULOMB } from '../src/physics/em.js';

export function physicsTests() {
  const out = [];
  const L = 0.1;
  const KAPPA = 2e-5;

  // 1. 库仑定律
  {
    const F = P.coulombForce(2e-6, 3e-6, 0.05);
    const rel = Math.abs(F / ((K_COULOMB * 6e-12) / 0.0025) - 1);
    out.push({ name: '库仑力 F = kq₁q₂/r²（2 μC、3 μC、5 cm，N）', value: F, pass: rel < 1e-12 && Math.abs(F - 21.57) < 0.01 });
  }

  // 2. 平方反比：距离加倍，力减为 1/4
  {
    const f1 = P.coulombForce(1e-6, 1e-6, 0.04);
    const f2 = P.coulombForce(1e-6, 1e-6, 0.08);
    out.push({ name: '距离加倍时力减为 1/4（相对偏差）', value: Math.abs(f1 / f2 - 4), pass: Math.abs(f1 / f2 - 4) < 1e-12 });
  }

  // 3. 平衡角与力的反演
  {
    const F = P.coulombForce(2e-6, 2e-6, 0.05);
    const th = P.equilibriumAngle(F, L, KAPPA);
    const rel = Math.abs(P.forceFromAngle(th, L, KAPPA) / F - 1);
    out.push({ name: '平衡角 θ = F·L/κ 与反演力的一致性', value: rel, pass: rel < 1e-12 && th > 0 });
  }

  // 4. 扭转系数 κ = 4π²I/T²
  {
    const I = P.momentOfInertia(0.002, 0.004, L);
    const T = 2.4;
    const k = P.torsionCoeff(I, T);
    const rel = Math.abs(k / ((4 * Math.PI * Math.PI * I) / (T * T)) - 1);
    out.push({ name: '扭转系数 κ = 4π²I/T²（N·m/rad）', value: k, pass: rel < 1e-12 });
  }

  // 5. 探针几何：两球距离与力矩
  {
    const g = P.probeGeometry(L, 0, 0.05, 2e-6, 2e-6);
    const rel = Math.abs(g.d / 0.05 - 1);
    const tau = g.tau;
    out.push({ name: '探针几何：θ = 0 时两球距离 = r₀、力矩 = F·L', value: rel, pass: rel < 1e-12 && Math.abs(Math.abs(tau) / (g.F * L) - 1) < 1e-9 });
  }

  // 6. 异号电荷相吸：力矩符号相反
  {
    const a = P.probeGeometry(L, 0.02, 0.05, 2e-6, 2e-6);
    const b = P.probeGeometry(L, 0.02, 0.05, 2e-6, -2e-6);
    out.push({ name: '同号相斥、异号相吸（力矩符号相反）', value: a.tau / b.tau, pass: Math.sign(a.tau) === -Math.sign(b.tau) });
  }

  // 7. 扭摆动力学：自由振荡周期
  {
    const I = P.momentOfInertia(0.002, 0.004, L);
    const k = 2e-5;
    const st = new Float64Array(2);
    st[0] = 0.05;
    st[1] = 0;
    const h = 1 / 2000;
    let t = 0;
    let prev = st[0];
    let crossings = [];
    for (let i = 0; i < 400000 && crossings.length < 3; i++) {
      P.stepTorsion(st, 0, h, I, k, 0, 0);
      t += h;
      if (prev > 0 && st[0] <= 0) crossings.push(t);
      prev = st[0];
    }
    const T = crossings.length >= 2 ? crossings[1] - crossings[0] : 0;
    const Tex = 2 * Math.PI * Math.sqrt(I / k);
    out.push({ name: '自由振荡周期与 2π√(I/κ) 相对偏差', value: Math.abs(T / Tex - 1), pass: Math.abs(T / Tex - 1) < 2e-3 });
  }

  // 8. 阻尼振荡：振幅指数衰减
  {
    const I = P.momentOfInertia(0.002, 0.004, L);
    const k = 2e-5;
    const b = 2e-6;
    const st = new Float64Array(2);
    st[0] = 0.05;
    const h = 1 / 2000;
    const peaks = [];
    let prevOm = 0;
    let t = 0;
    for (let i = 0; i < 400000 && peaks.length < 3; i++) {
      P.stepTorsion(st, 0, h, I, k, b, 0);
      t += h;
      if (i > 0 && prevOm > 0 && st[1] <= 0) peaks.push({ t, th: st[0] });
      prevOm = st[1];
    }
    const T = peaks.length >= 3 ? peaks[2].t - peaks[1].t : 0;
    const ratio = peaks.length >= 3 ? peaks[2].th / peaks[1].th : 0;
    const expect = Math.exp((-b / (2 * I)) * T);
    out.push({ name: '阻尼振荡相邻峰值的衰减比与 exp(−bT/2I) 相对偏差', value: Math.abs(ratio / expect - 1), pass: ratio > 0 && Math.abs(ratio / expect - 1) < 0.02 });
  }

  // 9. 幂律拟合：由模拟的 (r, F) 数据反推指数 n ≈ 2
  {
    const pts = [];
    for (const r of [0.03, 0.04, 0.05, 0.06, 0.08]) pts.push({ r, F: P.coulombForce(2e-6, 2e-6, r) });
    const f = P.fitPowerLaw(pts);
    out.push({ name: '幂律拟合指数 n（应为 2）', value: f ? f.n : 0, pass: !!f && Math.abs(f.n + 2) < 1e-6 && f.r2 > 0.9999 });
  }

  // 10. 比例拟合：F ∝ q₁q₂
  {
    const pts = [];
    for (const q of [1e-6, 2e-6, 3e-6]) pts.push({ x: q * q, y: P.coulombForce(q, q, 0.05) });
    const f = P.fitProportional(pts);
    const expect = K_COULOMB / 0.0025;
    out.push({ name: '比例拟合系数与 k/r² 相对偏差', value: f ? Math.abs(f.k / expect - 1) : 1, pass: !!f && Math.abs(f.k / expect - 1) < 1e-9 });
  }

  // 11. 平衡态：动力学积分的平衡角满足 κθ = τ(θ)
  {
    const I = P.momentOfInertia(0.002, 0.004, L);
    const k = 1e-4;
    const b = 4e-6;
    const q = 5e-9;
    const r0 = 0.05;
    // 二分法求平衡角：f(θ) = κθ − τ(θ)
    let lo = -0.5;
    let up = 0.5;
    for (let i = 0; i < 60; i++) {
      const mid = 0.5 * (lo + up);
      const g = P.probeGeometry(L, mid, r0, q, q);
      if (k * mid - g.tau > 0) up = mid;
      else lo = mid;
    }
    const thEq = 0.5 * (lo + up);
    const st = new Float64Array(2);
    const h = 1 / 1000;
    for (let i = 0; i < 600000; i++) {
      const g = P.probeGeometry(L, st[0], r0, q, q);
      P.stepTorsion(st, 0, h, I, k, b, g.tau);
    }
    out.push({ name: '动力学积分的平衡角与 κθ = τ(θ) 的解相对偏差', value: Math.abs(st[0] / thEq - 1), pass: Math.abs(st[0] / thEq - 1) < 2e-3 && Math.abs(thEq) > 1e-3 });
  }

  return out;
}
