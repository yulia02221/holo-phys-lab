// 弗兰克-赫兹实验物理内核校验
import * as P from '../src/experiments/frankhertz/physics.js';
import { QE, ME, K_BOLTZMANN } from '../src/physics/em.js';

export function physicsTests() {
  const out = [];
  const HG = P.gasById('hg');
  const AR = P.gasById('ar');
  const d1 = P.GAP_CG;
  const d2 = P.GAP_GA;
  const UsHg = P.peakSpacing('hg');
  const UsAr = P.peakSpacing('ar');
  const pDef = 0.5 * P.TORR; // 0.5 Torr
  const TDef = 420;
  const lamHg = P.meanFreePath(pDef, TDef, HG.d);
  const kTf = K_BOLTZMANN * 1900;

  // 1. 激发能
  {
    const eHg = P.excitationEnergy('hg') / QE;
    const eAr = P.excitationEnergy('ar') / QE;
    out.push({ name: '汞的第一激发能 E*（eV）', value: eHg, pass: Math.abs(eHg - 4.9) < 1e-12 });
    out.push({ name: '氩的第一激发能 E*（eV）', value: eAr, pass: Math.abs(eAr - 18.3) < 1e-12 });
  }

  // 2. 峰间距 = E*/e
  {
    const rel = Math.abs(P.peakSpacing('hg') / (P.excitationEnergy('hg') / QE) - 1);
    out.push({ name: '汞的峰间距 E*/e（V）', value: UsHg, pass: rel < 1e-15 && Math.abs(UsHg - 4.9) < 1e-12 });
    out.push({ name: '氩的峰间距 E*/e（V）', value: UsAr, pass: Math.abs(UsAr - 18.3) < 1e-12 });
  }

  // 3. 不同气体的峰间距之比
  {
    const ratio = P.peakSpacing('ar') / P.peakSpacing('hg');
    out.push({ name: '氩/汞 峰间距之比（应 = 18.3/4.9）', value: ratio, pass: Math.abs(ratio / (18.3 / 4.9) - 1) < 1e-12 });
  }

  // 4. 平均自由程公式 λ = kT/(√2·π·d²·p)
  {
    const ref = (K_BOLTZMANN * TDef) / (Math.SQRT2 * Math.PI * HG.d * HG.d * pDef);
    const rel = Math.abs(lamHg / ref - 1);
    const lam2 = P.meanFreePath(pDef, 2 * TDef, HG.d);
    const lam3 = P.meanFreePath(2 * pDef, TDef, HG.d);
    out.push({
      name: '平均自由程 λ（mm，420 K / 0.5 Torr 汞）',
      value: lamHg * 1e3,
      pass: rel < 1e-12 && Math.abs(lam2 / lamHg - 2) < 1e-12 && Math.abs(lam3 / lamHg - 0.5) < 1e-12,
    });
    out.push({
      name: '平均自由程与碰撞截面 σ = πd² 的关系（λ·σ·p/(kT) = 1/√2）',
      value: (lamHg * P.collisionCrossSection('hg') * pDef) / (K_BOLTZMANN * TDef),
      pass: Math.abs((lamHg * P.collisionCrossSection('hg') * pDef) / (K_BOLTZMANN * TDef) - Math.SQRT1_2) < 1e-12,
    });
  }

  // 5. 碰撞概率 P = 1 − exp(−L/λ)
  {
    const L = d1;
    const pr = P.collisionProbability(L, lamHg);
    const ref = 1 - Math.exp(-L / lamHg);
    out.push({ name: '加速区内至少碰撞一次的概率', value: pr, pass: Math.abs(pr / ref - 1) < 1e-12 && pr > 0.99 });
  }

  // 6. 无碰撞时电子的动能增益 = e·U_a；非弹性碰撞使动能减少 E*
  {
    // λ 极大 → 整个加速区不发生碰撞：栅极处动能 = u₀ + U_a
    const r0 = P.simulateElectron(0.2, 20, 1e3, d1, UsHg, 0, 7);
    out.push({ name: '无碰撞时栅极处动能 = u₀ + U_a（V）', value: r0.uGrid, pass: Math.abs(r0.uGrid - 20.2) < 1e-9 && r0.nInel === 0 && r0.nElas === 0 });
    // 能量记账：u_grid = u₀ + U_a − n·E*/e − 弹性损失
    const r1 = P.simulateElectron(0.1, 26, lamHg, d1, UsHg, P.elasticLossFraction('hg'), 3);
    const expect = 0.1 + 26 - r1.nInel * UsHg - r1.loss;
    out.push({
      name: '能量守恒：u_grid = u₀ + U_a − n·E*/e − 弹性损失（V）',
      value: Math.abs(r1.uGrid - expect),
      pass: Math.abs(r1.uGrid - expect) < 1e-9 && r1.nInel >= 4 && r1.nInel <= 6,
    });
    out.push({ name: '弹性碰撞的动能损失分数 2m_e/M（汞）', value: P.elasticLossFraction('hg'), pass: Math.abs(P.elasticLossFraction('hg') / ((2 * ME) / HG.mass) - 1) < 1e-15 && P.elasticLossFraction('hg') < 1e-4 });
  }

  // 7. 板流判据：栅极处动能 > e·U_g 才能到达板极
  {
    const cp = { a1: (QE * 20) / (ME * d1), a2: -(QE * 1.5) / (ME * d2), d1, d2, g: 20 / d1, Ug: 1.5, Us: UsHg };
    const dt = 5e-11;
    const runOne = (nInel) => {
      const s = new Float64Array(P.STRIDE + P.MAX_INEL);
      s[3] = 0;
      s[5] = nInel;
      s[8] = 1;
      s[9] = 0;
      // 第 k 次非弹性碰撞发生在动能达到 k·E* 的位置：x_k = k·U*·d/U_a
      for (let k = 0; k < nInel; k++) s[P.STRIDE + k] = ((k + 1) * UsHg * d1) / 20;
      let r = 0;
      let guard = 0;
      while (r === 0 || r === 3) {
        r = P.stepElectron(s, 0, P.STRIDE, dt, cp);
        if (guard++ > 200000) break;
      }
      return { r, s };
    };
    // u_grid = 20 − 4·4.9 = 0.4 V < 1.5 V → 被挡回
    const a = runOne(4);
    // u_grid = 20 − 3·4.9 = 5.3 V > 1.5 V → 到达板极
    const b = runOne(3);
    out.push({ name: '栅极动能 0.4 V < eU_g：被减速场挡回（返回码）', value: a.r, pass: a.r === 2 && a.s[4] === 4 });
    out.push({ name: '栅极动能 5.3 V > eU_g：到达板极（返回码）', value: b.r, pass: b.r === 1 && b.s[4] === 3 });
  }

  // 8. 匀强加速场中电子的能量增益 = e·U（时间步进与解析式一致）
  {
    const cp = { a1: (QE * 12) / (ME * d1), a2: -(QE * 0) / (ME * d2), d1, d2, g: 12 / d1, Ug: 0, Us: UsHg };
    const s = new Float64Array(P.STRIDE);
    s[3] = 0.5; // 初动能 0.5 eV
    s[8] = 1;
    s[9] = P.speedOfV(0.5);
    const dt = 1e-11;
    let r = 0;
    let guard = 0;
    let vAtGrid = 0;
    while (guard++ < 100000) {
      const before = s[7];
      r = P.stepElectron(s, 0, 0, dt, cp);
      if (before < 0.5 && s[7] > 0.5) {
        vAtGrid = s[9];
        break;
      }
      if (r === 1 || r === 2) break;
    }
    const eGain = (0.5 * ME * vAtGrid * vAtGrid) / QE;
    out.push({ name: '越过栅极时的动能 = u₀ + U_a（V）', value: eGain, pass: Math.abs(eGain / 12.5 - 1) < 1e-6 });
  }

  // 9. 解析的到达比例与蒙特卡洛统计一致（含 U_g 接近 E*/e 的极端情形）
  {
    let dev = 0;
    for (const [Ua, Ug] of [
      [5.2, 1.5],
      [7.4, 1.5],
      [10.5, 1.5],
      [19.0, 1.5],
      [23.0, 1.5],
      [12.0, 3.0],
      [20.0, 5.0],
      [25.0, 5.0],
    ]) {
      const th = P.plateFraction(Ua, Ug, lamHg, d1, HG.Estar, kTf);
      const mc = P.plateFractionMC(Ua, Ug, lamHg, d1, HG.Estar, kTf, 4000);
      dev = Math.max(dev, Math.abs(th - mc));
    }
    out.push({ name: '解析到达比例与蒙特卡洛统计的最大偏差', value: dev, pass: dev < 0.02 });
  }

  // 10. 板流的周期性：谷底出现在 U_a ≈ n·E*/e 之后，峰在 n·E*/e 之前
  {
    let ok = true;
    for (let n = 1; n <= 4; n++) {
      const uDip = n * UsHg + 0.8; // 谷内（R ≈ 0.8 V）
      const uPeak = n * UsHg - 0.4; // 峰顶（刚要发生第 n 次非弹性碰撞之前）
      const fDip = P.plateFraction(uDip, 1.5, lamHg, d1, HG.Estar, kTf);
      const fPeak = P.plateFraction(uPeak, 1.5, lamHg, d1, HG.Estar, kTf);
      if (!(fDip < 0.3 && fPeak > 0.95)) ok = false;
    }
    const f0 = P.plateFraction(0.5, 1.5, lamHg, d1, HG.Estar, kTf);
    out.push({ name: 'U_a < U_g 时板流为零（到达比例）', value: f0, pass: f0 < 1e-3 && ok });
  }

  // 11. 减速电压越大谷越深；平均自由程越长谷越浅
  {
    const f1 = P.plateFraction(4.9 + 0.8, 1.0, lamHg, d1, HG.Estar, kTf);
    const f2 = P.plateFraction(4.9 + 0.8, 2.5, lamHg, d1, HG.Estar, kTf);
    const lamLong = lamHg * 2;
    const f3 = P.plateFraction(4.9 + 0.8, 1.5, lamHg, d1, HG.Estar, kTf);
    const f4 = P.plateFraction(4.9 + 0.8, 1.5, lamLong, d1, HG.Estar, kTf);
    out.push({ name: 'U_g 增大使谷变深（到达比例之比）', value: f2 / f1, pass: f2 < f1 && f2 / f1 < 0.6 });
    out.push({ name: '平均自由程加倍使谷变浅（到达比例之比）', value: f4 / f3, pass: f4 > f3 && f4 / f3 > 1.2 });
  }

  // 12. 发射电流随灯丝温度单调增大（Richardson），并受空间电荷限制
  {
    const i1 = P.richardsonCurrent(1700);
    const i2 = P.richardsonCurrent(2000);
    const i3 = P.richardsonCurrent(2300);
    const mono = i1 < i2 && i2 < i3;
    const low = P.emissionCurrent(1900, 5) / P.richardsonCurrent(1900);
    const high = P.emissionCurrent(1900, 60) / P.richardsonCurrent(1900);
    out.push({ name: '发射电流随灯丝温度单调增大（I(2300K)/I(1700K)）', value: i3 / i1, pass: mono && i3 / i1 > 10 });
    out.push({ name: '空间电荷限制因子（5 V / 60 V）', value: low, pass: low < 0.2 && high > 0.95 && P.spaceChargeFactor(0) === 0 });
  }

  // 13. 峰间距拟合：由理论曲线找峰（半降点），拟合斜率 = E*/e
  {
    const pts = [];
    for (let u = 0; u <= 60; u += 0.25) pts.push({ U: u, I: P.plateCurrent(P.emissionCurrent(1900, u), u, 1.5, lamHg, d1, HG.Estar, kTf) });
    const res = P.findPeaks(pts);
    const fit = res ? P.fitPeakSpacing(res.drops) : null;
    const rel = fit ? Math.abs(fit.spacing / UsHg - 1) : 1;
    out.push({ name: '由理论 I_a–U_a 曲线拟合的峰间距相对偏差', value: rel, pass: !!fit && rel < 0.01 && fit.r2 > 0.999 && res.drops.length >= 8 });
    out.push({
      name: '第一峰（半降点）位置与 E*/e 的偏差（V）',
      value: Math.abs(res.drops[0] - UsHg),
      pass: Math.abs(res.drops[0] - UsHg) < 0.15,
    });
  }

  // 14. 氩气的曲线：峰间距 18.3 V
  {
    const lamAr = P.meanFreePath(pDef, 300, AR.d);
    const pts = [];
    for (let u = 0; u <= 60; u += 0.25) pts.push({ U: u, I: P.plateCurrent(P.emissionCurrent(1900, u), u, 1.5, lamAr, d1, AR.Estar, kTf) });
    const res = P.findPeaks(pts);
    const fit = res ? P.fitPeakSpacing(res.drops) : null;
    const rel = fit ? Math.abs(fit.spacing / UsAr - 1) : 1;
    out.push({ name: '氩气曲线拟合的峰间距相对偏差', value: rel, pass: !!fit && rel < 0.01 && res.drops.length >= 2 });
  }

  // 15. 栅极处能量分布：两个峰，间距 = E*/e，高于 eU_g 的峰才能到达板极
  {
    const Ua = 20.4; // R ≈ 0.8 V < U_g
    const peaks = P.gridEnergyPeaks(Ua, lamHg, d1, HG.Estar, kTf);
    const dE = Math.abs(peaks[1].E - peaks[0].E);
    const wsum = peaks[0].w + peaks[1].w;
    const hist = P.gridEnergySpectrum(Ua, lamHg, d1, HG.Estar, kTf, 60, 60);
    let tot = 0;
    for (let i = 0; i < 60; i++) tot += hist[i];
    const frac = P.plateFraction(Ua, 1.5, lamHg, d1, HG.Estar, kTf);
    out.push({
      name: '栅极处能量分布两峰间距 = E*/e（V）',
      value: dE,
      pass: Math.abs(dE / UsHg - 1) < 1e-9 && Math.abs(wsum - 1) < 1e-12 && Math.abs(tot - 1) < 1e-9,
    });
    out.push({
      name: '高于 eU_g 的电子比例与板流判据一致（偏差）',
      value: Math.abs(peaks[1].w - frac),
      pass: peaks[0].E < 1.5 && peaks[1].E > 1.5 && Math.abs(peaks[1].w - frac) < 1e-3,
    });
  }

  return out;
}
