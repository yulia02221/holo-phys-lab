// 光电效应物理内核校验
import * as P from '../src/experiments/photoelectric/physics.js';
import { QE, H_PLANCK, C_LIGHT, ME, K_BOLTZMANN } from '../src/physics/em.js';

export function physicsTests() {
  const out = [];
  const W_NA = 2.28 * QE;
  const W_ZN = 4.31 * QE;
  const T0 = 300;
  const kT = K_BOLTZMANN * T0;
  const lam = 450e-9;
  const P0 = 2e-3;

  // 1. 光子能量
  {
    const E = P.photonEnergyEv(400e-9);
    out.push({ name: '光子能量 hν（400 nm，eV）', value: E, pass: Math.abs(E - 3.0996) < 1e-3 && Math.abs(P.photonEnergy(400e-9) - (H_PLANCK * C_LIGHT) / 400e-9) < 1e-30 });
  }

  // 2. 阈值波长
  {
    const lam0 = P.thresholdWavelength(W_NA) * 1e9;
    const rel = Math.abs(lam0 / ((H_PLANCK * C_LIGHT) / W_NA / 1e-9) - 1);
    out.push({ name: '钠的阈值波长 λ₀（nm）', value: lam0, pass: rel < 1e-12 && Math.abs(lam0 - 543.8) < 0.2 });
  }

  // 3. 遏止电压
  {
    const U0 = P.stoppingPotential(lam, W_NA);
    const expect = (P.photonEnergy(lam) - W_NA) / QE;
    out.push({ name: '遏止电压 U₀ = (hν − W)/e（450 nm 钠，V）', value: U0, pass: Math.abs(U0 / expect - 1) < 1e-12 && U0 > 0.4 && U0 < 0.55 });
  }

  // 4. 光电流与光强成正比，且最大初动能与光强无关
  {
    const i1 = P.saturationCurrent(P0, lam, W_NA, T0);
    const i2 = P.saturationCurrent(2 * P0, lam, W_NA, T0);
    const rel = Math.abs(i2 / i1 - 2);
    const e1 = P.maxKineticEnergy(lam, W_NA);
    const e2 = P.maxKineticEnergy(lam, W_NA);
    out.push({ name: '饱和光电流与光强成正比（I(2P)/I(P) 相对偏差）', value: rel, pass: rel < 1e-12 && e1 === e2 });
  }

  // 5. Fowler 函数
  {
    const f0 = P.fowlerFunction(0);
    const r0 = Math.abs(f0 / (Math.PI ** 2 / 12) - 1);
    const f40 = P.fowlerFunction(40);
    const r40 = Math.abs(f40 / (0.5 * 1600 + Math.PI ** 2 / 6) - 1);
    const fm = P.fowlerFunction(-10);
    const rm = Math.abs(fm / Math.exp(-10) - 1);
    out.push({ name: 'Fowler 函数 F(0) = π²/12 相对偏差', value: r0, pass: r0 < 1e-9 });
    out.push({ name: 'Fowler 函数大 μ 渐近式 F ≈ μ²/2 + π²/6 相对偏差', value: r40, pass: r40 < 1e-3 });
    out.push({ name: 'Fowler 函数负 μ 渐近式 F ≈ e^μ 相对偏差', value: rm, pass: rm < 1e-3 });
  }

  // 6. I–U 曲线：U = 0 饱和、单调递减、U > U₀ 时电流趋零
  {
    const U0 = P.stoppingPotential(lam, W_NA);
    const Isat = P.saturationCurrent(P0, lam, W_NA, T0);
    const i0 = P.totalCurrent(0, P0, lam, W_NA, T0);
    const iStop = P.totalCurrent(U0 + 0.15, P0, lam, W_NA, T0);
    let mono = true;
    let prev = i0;
    for (let u = 0.02; u < U0 + 0.2; u += 0.02) {
      const i = P.totalCurrent(u, P0, lam, W_NA, T0);
      if (i > prev + 1e-30) mono = false;
      prev = i;
    }
    out.push({ name: 'U = 0 时电流等于饱和值（相对偏差）', value: Math.abs(i0 / Isat - 1), pass: Math.abs(i0 / Isat - 1) < 1e-12 });
    out.push({ name: 'U = U₀ + 0.15 V 时光电流 / I_sat', value: iStop / Isat, pass: iStop / Isat < 1e-3 && mono });
  }

  // 7. √I–U 直线外推求遏止电压
  {
    const U0 = P.stoppingPotential(lam, W_NA);
    const Isat = P.saturationCurrent(P0, lam, W_NA, T0);
    const pts = [];
    for (let u = 0.04; u < U0; u += 0.04) pts.push({ U: u, I: P.totalCurrent(u, P0, lam, W_NA, T0), Isat });
    const fit = P.fitStoppingPotential(pts);
    const rel = fit ? Math.abs(fit.U0 / U0 - 1) : 1;
    out.push({ name: '√I–U 直线外推遏止电压相对偏差', value: rel, pass: !!fit && rel < 0.02 && fit.r2 > 0.995 });
  }

  // 7b. Fowler 曲线拟合求遏止电压（对热展宽不敏感）
  {
    const U0 = P.stoppingPotential(lam, W_NA);
    const Isat = P.saturationCurrent(P0, lam, W_NA, T0);
    const pts = [];
    for (let u = 0.02; u < U0 * 1.05; u += 0.04) pts.push({ U: u, I: P.totalCurrent(u, P0, lam, W_NA, T0), Isat });
    const fit = P.fitFowlerCurrent(pts, T0);
    const rel = fit ? Math.abs(fit.U0 / U0 - 1) : 1;
    out.push({ name: 'Fowler 曲线拟合遏止电压相对偏差', value: rel, pass: !!fit && rel < 0.01 && fit.r2 > 0.999 });
  }

  // 8. 暗电流（Richardson）
  {
    const d300 = P.darkCurrent(W_NA, 300);
    const d800 = P.darkCurrent(W_NA, 800);
    const dzn = P.darkCurrent(W_ZN, 800);
    out.push({ name: '钠 300 K 暗电流（A）', value: d300, pass: d300 < 1e-20 });
    out.push({ name: '钠 800 K 暗电流（μA）', value: d800 * 1e6, pass: d800 > 1e-8 && d800 < 1e-6 });
    out.push({ name: '锌 800 K 暗电流 / 钠 800 K 暗电流', value: dzn / d800, pass: dzn / d800 < 1e-6 });
  }

  // 9. 能量抽样与理论分布一致（低差异序列）
  {
    const Emax = P.maxKineticEnergy(lam, W_NA);
    const tab = P.buildEnergyCdf(Emax, T0, 512);
    const N = 20000;
    let u = 0.137;
    const samples = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      u = (u + 0.6180339887) % 1;
      samples[i] = P.sampleCdf(tab, u);
    }
    samples.sort();
    let dev = 0;
    for (const q of [0.05, 0.25, 0.5, 0.75, 0.95]) {
      const e = samples[Math.floor(q * N)];
      dev = Math.max(dev, Math.abs(P.fowlerCdf(e, Emax, T0) - q));
    }
    out.push({ name: '抽样能量分布与理论 CDF 的最大偏差', value: dev, pass: dev < 2e-3 });
  }

  // 10. 电子推进：到达阳极时动能 = E_x − eU；能量不足则被拉回
  {
    const d = 0.03;
    const dt = 1e-11;
    const st = new Float64Array(P.STRIDE);
    st[7] = 1;
    // E_x = 1 eV，U = 0.5 V：应当到达阳极，末速度对应 0.5 eV
    st[0] = 0;
    st[3] = P.speedOf(1 * QE);
    const a = -(QE * 0.5) / (ME * d);
    let r = 0;
    let guard = 0;
    while (r === 0 && guard++ < 100000) r = P.stepElectron(st, 0, dt, a, d);
    const vEnd = st[3];
    const eEnd = 0.5 * ME * vEnd * vEnd / QE;
    out.push({ name: '到达阳极时的动能 E_x − eU（eV）', value: eEnd, pass: r === 1 && Math.abs(eEnd / 0.5 - 1) < 1e-6 });
    // E_x = 0.3 eV，U = 0.5 V：应当被拉回阴极
    st[0] = 0;
    st[3] = P.speedOf(0.3 * QE);
    st[7] = 1;
    r = 0;
    guard = 0;
    let maxS = 0;
    while (r === 0 && guard++ < 100000) {
      r = P.stepElectron(st, 0, dt, a, d);
      maxS = Math.max(maxS, st[0]);
    }
    out.push({ name: '能量不足的电子被拉回阴极（最大前进距离，m）', value: maxS, pass: r === 2 && maxS < d && maxS > 0 });
  }

  // 10b. 到达时间：匀强场（a = 0）与减速场两种情形
  {
    const d = 0.03;
    const v = P.speedOf(0.5 * QE);
    const t0 = P.timeToReach(0.01, v, 0, d);
    const a = -(QE * 0.2) / (ME * d);
    const t1 = P.timeToReach(0.01, v, a, d);
    const t1b = P.timeToReach(0.01, v, -(QE * 0.6) / (ME * d), d);
    out.push({
      name: '到达时间（匀速与减速场，s）',
      value: t0,
      pass: Math.abs(t0 / (0.02 / v) - 1) < 1e-12 && t1 > t0 && t1 < 2 * t0 && t1b > t1 && t1b < 3 * t0,
    });
  }

  // 11. 收集率统计：低差异序列抽样 + 判据 E_x ≥ eU
  {
    const Emax = P.maxKineticEnergy(lam, W_NA);
    const tab = P.buildEnergyCdf(Emax, T0, 512);
    const U = 0.4 * (Emax / QE);
    const N = 4000;
    let u = 0.291;
    let hit = 0;
    for (let i = 0; i < N; i++) {
      u = (u + 0.6180339887) % 1;
      if (P.sampleCdf(tab, u) >= QE * U) hit++;
    }
    const frac = hit / N;
    const th = P.photoFraction(U, lam, W_NA, T0);
    out.push({ name: '收集率统计与理论 F(μ−eU/kT)/F(μ) 的偏差', value: Math.abs(frac - th), pass: Math.abs(frac - th) < 0.01 });
  }

  // 12. 量子效率 ∝ (hν − W)²（E_max ≫ kT）
  {
    const e1 = P.quantumEfficiency(400e-9, W_NA, T0);
    const e2 = P.quantumEfficiency(300e-9, W_NA, T0);
    const m1 = P.maxKineticEnergy(400e-9, W_NA);
    const m2 = P.maxKineticEnergy(300e-9, W_NA);
    const rel = Math.abs(e1 / e2 - (m1 / m2) ** 2);
    out.push({ name: '量子效率比与 (E_max1/E_max2)² 的相对偏差', value: rel, pass: rel < 2e-3 });
  }

  // 13. 暗电流随遏止电压按 exp(−eU/kT) 衰减
  {
    const U = 0.2;
    const rel = Math.abs(P.darkFraction(U, 800) / Math.exp(-(QE * U) / (K_BOLTZMANN * 800)) - 1);
    out.push({ name: '暗电流收集率 = exp(−eU/kT) 相对偏差', value: rel, pass: rel < 1e-12 });
  }

  // 14. 阈值以下的热辅助发射：很小但不为零；阈值以上显著
  {
    const lam0 = P.thresholdWavelength(W_NA);
    const below = P.saturationCurrent(P0, lam0 * 1.03, W_NA, T0);
    const above = P.saturationCurrent(P0, lam0 * 0.9, W_NA, T0);
    out.push({ name: '阈值以下（1.03λ₀）光电流 / 阈值以上（0.9λ₀）光电流', value: below / above, pass: below > 0 && below / above < 5e-3 });
  }

  // 15. 普朗克常量拟合：由 4 个波长的 (ν, e·U₀) 拟合斜率
  {
    const pts = [];
    for (const k of [0.9, 0.82, 0.74, 0.66]) {
      const l = P.thresholdWavelength(W_NA) * k;
      pts.push({ nu: C_LIGHT / l, Emax: P.maxKineticEnergy(l, W_NA) });
    }
    const fit = P.fitPlanck(pts);
    const rel = fit ? Math.abs(fit.h / H_PLANCK - 1) : 1;
    out.push({ name: 'E_max–ν 直线斜率反推普朗克常量相对偏差', value: rel, pass: !!fit && rel < 1e-9 && Math.abs(fit.W / W_NA - 1) < 1e-6 });
  }

  return out;
}
