// 核裂变反应堆：物理内核校验（纯数值）
import * as P from '../src/experiments/reactor/physics.js';

export function physicsTests() {
  const out = [];
  const BETA = P.BETA_TOTAL;
  const LAM = P.LAMBDA_PROMPT;

  // 1. 反应性与增殖系数的换算
  {
    const k = 1.05;
    const rho = P.reactivity(k);
    const back = P.kFromReactivity(rho);
    out.push({
      name: '反应性 ρ = (k − 1)/k 与 k = 1/(1 − ρ) 互逆（k = 1.05）',
      value: rho,
      pass: Math.abs(rho - 0.05 / 1.05) < 1e-15 && Math.abs(back - k) < 1e-12 && Math.abs(P.pcm(rho) - 4761.9) < 0.1,
    });
    out.push({
      name: '临界时 ρ = 0（k = 1）',
      value: P.reactivity(1),
      pass: P.reactivity(1) === 0 && P.kFromReactivity(0) === 1,
    });
  }

  // 2. 缓发中子份额与先驱核数据
  {
    let sum = 0;
    for (const g of P.DELAYED_GROUPS) sum += g.beta;
    out.push({ name: '缓发中子份额 β = Σβ_i', value: sum, pass: Math.abs(sum - BETA) < 1e-12 && Math.abs(BETA - 0.0065) < 1e-9 });
    const halves = P.DELAYED_GROUPS.map((g) => g.half);
    const okHalf = P.DELAYED_GROUPS.every((g) => Math.abs(g.lambda - Math.LN2 / g.half) < 1e-15);
    out.push({
      name: '6 组先驱核半衰期范围 0.2 s ~ 55 s，λ_i = ln2/T½',
      value: Math.max(...halves),
      pass: P.N_GROUPS === 6 && okHalf && Math.min(...halves) > 0.2 && Math.min(...halves) < 0.25 && Math.max(...halves) > 50 && Math.max(...halves) < 56,
    });
    // 平衡先驱核浓度：C_i = β_i·n/(Λ·λ_i)
    const C = P.equilibriumPrecursors(1);
    let s = 0;
    for (let i = 0; i < P.N_GROUPS; i++) s += P.DELAYED_GROUPS[i].lambda * C[i];
    out.push({ name: '临界平衡时 Σλ_i·C_i = β·n/Λ（1/s）', value: s, pass: Math.abs(s / (BETA / LAM) - 1) < 1e-12 });
  }

  // 3. 点堆动力学：阶跃反应性下的数值解与解析解
  {
    const rho = 0.001; // 100 pcm < β：缓发临界
    const n0 = 1;
    const C0 = P.equilibriumPrecursors(n0);
    // 解析解（7 个特征根）
    const ana = (t) => P.pointKineticsAnalytic(rho, n0, C0, t);
    // 数值解（指数积分器，步长 1/240 s）
    const st = new Float64Array(8);
    st[0] = n0;
    st.set(C0, 1);
    const h = 1 / 240;
    const num = (T) => {
      const s = new Float64Array(st);
      const n = Math.round(T / h);
      for (let i = 0; i < n; i++) P.stepPointKinetics(s, 0, rho, h);
      return s[0];
    };
    let maxRel = 0;
    for (const t of [0.05, 1, 10, 50, 120]) maxRel = Math.max(maxRel, Math.abs(num(t) / ana(t).n - 1));
    out.push({ name: '点堆动力学数值解与解析解的最大相对偏差（ρ = 100 pcm，0~120 s）', value: maxRel, pass: maxRel < 5e-3 });
    // 瞬发跳变近似：n(0.1 s)/n₀ ≈ β/(β − ρ)
    const pj = num(0.1) / n0;
    out.push({
      name: '瞬发跳变 n⁺/n⁻ 与 β/(β − ρ) 的相对偏差',
      value: Math.abs(pj / P.promptJump(rho) - 1),
      pass: Math.abs(pj / P.promptJump(rho) - 1) < 0.01,
    });
    // 长时间：n(t) ∝ e^{ωt}，ω = 1/T（稳定周期）
    const T = P.stablePeriod(rho);
    const w = 1 / T;
    const rel = Math.abs(Math.log(num(200) / num(100)) / (100 * w) - 1);
    out.push({ name: '稳定周期 T（ρ = 100 pcm，s）', value: T, pass: T > 20 && T < 120 && rel < 0.02 && Math.abs(P.inhourRho(T) / rho - 1) < 1e-6 });
  }

  // 4. 缓发中子的作用：关掉缓发中子后响应快得多
  {
    const rho = 0.001;
    const n0 = 1;
    const C0 = P.equilibriumPrecursors(n0);
    const run = (beta) => {
      const s = new Float64Array(8);
      s[0] = n0;
      s.set(C0, 1);
      const h = 1 / 240;
      let t = 0;
      while (s[0] < 2 * n0 && t < 400) {
        P.stepPointKinetics(s, 0, rho, h, beta);
        t += h;
      }
      return t;
    };
    const tOn = run(BETA);
    const tOff = run(0);
    out.push({ name: '中子数翻倍时间：含缓发中子 (s)', value: tOn, pass: tOn > 5 && tOn < 200 });
    out.push({ name: '中子数翻倍时间：关掉缓发中子 (s)', value: tOff, pass: tOff > 0 && tOff < tOn / 20 });
  }

  // 5. 瞬发临界：ρ > β 时周期 T_p = Λ/(ρ − β)
  {
    const rho = 0.01;
    const Tp = P.promptPeriod(rho);
    const s = new Float64Array(8);
    s[0] = 1;
    const C0 = P.equilibriumPrecursors(1);
    s.set(C0, 1);
    const h = 1 / 2400;
    let t = 0;
    while (s[0] < 4 && t < 5) {
      P.stepPointKinetics(s, 0, rho, h);
      t += h;
    }
    // 缓发中子源在短时间内近似不变，中子数按 e^{(ρ−β)t/Λ} 增长
    const w = (rho - BETA) / LAM;
    out.push({ name: '瞬发临界周期 Λ/(ρ − β)（s）', value: Tp, pass: Math.abs(Tp - 1 / w) < 1e-15 && t > 0.5 * Tp && t < 2.2 * Tp });
  }

  // 6. Maxwell 裂变中子谱
  {
    const T = P.T_MAXWELL;
    const N = 40000;
    const Emax = 12 * T;
    let s0 = 0;
    let s1 = 0;
    for (let i = 0; i < N; i++) {
      const E = ((i + 0.5) * Emax) / N;
      const f = P.maxwellSpectrum(E, T);
      s0 += f * (Emax / N);
      s1 += f * E * (Emax / N);
    }
    out.push({ name: 'Maxwell 谱归一化偏差', value: Math.abs(s0 - 1), pass: Math.abs(s0 - 1) < 1e-4 });
    out.push({ name: 'Maxwell 谱平均能量 ⟨E⟩ = 3T/2（MeV）', value: s1, pass: Math.abs(s1 / P.maxwellMean(T) - 1) < 1e-3 && Math.abs(P.maxwellMean() - 1.935) < 1e-3 });
    out.push({
      name: '最概然能量 E_p = T/2 处谱密度最大（MeV）',
      value: P.maxwellMode(T),
      pass: P.maxwellSpectrum(P.maxwellMode(T), T) > P.maxwellSpectrum(P.maxwellMode(T) * 0.98, T) && P.maxwellSpectrum(P.maxwellMode(T), T) > P.maxwellSpectrum(P.maxwellMode(T) * 1.02, T),
    });
    // 抽样：χ²₃ 抽样的平均能量与分布（xorshift32 伪随机数）
    const seedBox = new Float64Array(1);
    seedBox[0] = 20240607;
    let mean = 0;
    const n = 40000;
    const hist = new Float64Array(24);
    for (let i = 0; i < n; i++) {
      const E = P.sampleFissionEnergy(T, P.rnd(seedBox, 0), P.rnd(seedBox, 0), P.rnd(seedBox, 0), P.rnd(seedBox, 0));
      mean += E;
      const b = Math.floor((E / (4 * T)) * 24);
      if (b >= 0 && b < 24) hist[b]++;
    }
    mean /= n;
    out.push({ name: '抽样裂变中子平均能量（MeV）', value: mean, pass: Math.abs(mean / P.maxwellMean(T) - 1) < 0.02 });
    let chi2 = 0;
    let nb = 0;
    const dE = (4 * T) / 24;
    for (let b = 0; b < 24; b++) {
      const expect = n * (P.maxwellCdf((b + 1) * dE, T) - P.maxwellCdf(b * dE, T));
      if (expect < 60) continue;
      chi2 += (hist[b] - expect) ** 2 / expect;
      nb++;
    }
    out.push({ name: '抽样能谱与 Maxwell 分布的 χ²/自由度', value: chi2 / Math.max(1, nb - 1), pass: chi2 / Math.max(1, nb - 1) < 3 });
  }

  // 7. 慢化：对数能降、碰撞次数、慢化后能量
  {
    const xiH = P.logDecrement(1);
    const xiC = P.logDecrement(12);
    out.push({ name: '对数能降 ξ（氢 A = 1）', value: xiH, pass: xiH === 1 });
    out.push({ name: '对数能降 ξ（碳 A = 12）', value: xiC, pass: Math.abs(xiC - 0.158) < 2e-3 });
    const E0 = 2e6; // 2 MeV
    const nH = P.collisionsToThermal(E0, P.E_THERMAL, 1);
    const nC = P.collisionsToThermal(E0, P.E_THERMAL, 12);
    out.push({ name: '2 MeV → 热中子所需碰撞次数（氢）', value: nH, pass: nH > 17 && nH < 20 });
    out.push({ name: '2 MeV → 热中子所需碰撞次数（碳）', value: nC, pass: nC > 100 && nC < 130 });
    const eAfter = P.slowingEnergy(E0, Math.ceil(nH), 1);
    const eAvg = P.slowingEnergyAvg(E0, nH, 1);
    out.push({ name: '氢慢化 N 次碰撞后的平均能量 E₀·exp(−Nξ)（eV）', value: eAvg, pass: Math.abs(eAvg / P.E_THERMAL - 1) < 1e-9 && eAfter === 0 });
    // 能量损失系数 α = ((A−1)/(A+1))²（单次碰撞的最大能量损失），平均能量按 E₀·exp(−Nξ) 衰减
    const eMinC = P.slowingEnergy(E0, nC, 12);
    const eAvgC = P.slowingEnergyAvg(E0, nC, 12);
    out.push({
      name: '碳的能量损失系数 α = ((A−1)/(A+1))²，平均能量 E₀·exp(−Nξ)',
      value: P.alpha(12),
      pass: Math.abs(P.alpha(12) - (11 / 13) ** 2) < 1e-15 && Math.abs(eAvgC / P.E_THERMAL - 1) < 1e-9 && eMinC < eAvgC,
    });
  }

  // 8. 蒙特卡罗输运：单中子慢化到热能区并被吸收 / 泄漏
  {
    const env = P.makeEnv({ enrichment: 0.03, moderator: 'water', rod: 0.3, size: 1, refl: 1 });
    const st = new Float64Array(P.STRIDE + 1);
    const SEED = P.STRIDE;
    st[SEED] = 2024;
    let n = 0;
    let thermalized = 0;
    let eTh = 0;
    let nTh = 0;
    const tally = [0, 0, 0, 0, 0];
    for (let i = 0; i < 400; i++) {
      P.sampleCorePoint(env, st, 0, SEED);
      P.spawnNeutron(st, 0, st[0], st[1], st[2], P.sampleFissionEnergyEv(st, SEED), env, SEED);
      let r = 0;
      let guard = 0;
      let was = false;
      while (r === 0 && guard++ < 40000) {
        r = P.stepNeutron(st, 0, 1 / 100, env, SEED);
        if (!was && st[6] <= P.E_THERMAL * 1.05) {
          was = true;
          thermalized++;
          eTh += st[6];
          nTh++;
        }
      }
      tally[r]++;
      n++;
    }
    out.push({ name: '慢化后热中子平均能量（eV）', value: eTh / Math.max(1, nTh), pass: nTh > 100 && eTh / nTh > 0.4 * P.E_THERMAL && eTh / nTh < 1.05 * P.E_THERMAL });
    out.push({ name: '单代中子结局：裂变 + 俘获 + 泄漏 + 控制棒 = 全部终止', value: tally[1] + tally[2] + tally[3] + tally[4], pass: tally[1] + tally[2] + tally[3] + tally[4] + tally[0] === n && tally[0] === 0 });
  }

  // 9. k_eff 统计：收敛、与六因子公式一致、控制棒单调
  {
    const q = { enrichment: 0.03, moderator: 'water', rod: 0.3, size: 1, refl: 1 };
    const env = P.makeEnv(q);
    const r1 = P.kEffMonteCarlo(env, { neutrons: 200, generations: 40, skip: 8, seed: 4242 });
    const r2 = P.kEffMonteCarlo(env, { neutrons: 200, generations: 90, skip: 8, seed: 97531 });
    const kAna = env.L.kGeom;
    out.push({ name: '蒙特卡罗 k_eff（40 代）', value: r1.k, pass: r1.generations >= 30 && r1.err < 0.03 });
    out.push({ name: '蒙特卡罗 k_eff（90 代）与 40 代结果之差', value: Math.abs(r2.k - r1.k), pass: Math.abs(r2.k - r1.k) < 0.05 && r2.err < r1.err });
    out.push({ name: '蒙特卡罗 k_eff 与六因子公式的相对偏差', value: Math.abs(r2.k / kAna - 1), pass: Math.abs(r2.k / kAna - 1) < 0.06 });
    // 控制棒越深 k 越小
    const ks = [0, 0.5, 1].map((rod) => P.kEffMonteCarlo(P.makeEnv({ ...q, rod }), { neutrons: 160, generations: 40, skip: 8, seed: 31337 }).k);
    out.push({ name: '蒙特卡罗 k_eff 随控制棒插入深度单调下降（棒位 0 / 50% / 100%）', value: ks[0], pass: ks[0] > ks[1] + 0.1 && ks[1] > ks[2] + 0.1 });
  }

  // 10. 六因子公式与临界条件
  {
    const q = { enrichment: 0.03, moderator: 'water', rod: 0.3, size: 1, refl: 1 };
    const L = P.latticeFactors(q);
    const k6 = L.eta * L.p * L.f * L.eps * L.Pf * L.Pt;
    out.push({ name: '六因子乘积 k∞·P_f·P_t·P_ε 与 k_geom 一致', value: k6, pass: Math.abs(k6 / L.kGeom - 1) < 1e-12 && Math.abs(L.kInf - L.eta * L.p * L.f) < 1e-12 });
    out.push({ name: '热中子利用系数 f（棒位 30%）', value: L.f, pass: L.f > 0.5 && L.f < 0.9 && L.Pf > 0.9 && L.Pf < 1 && L.Pt > 0.98 && L.Pt <= 1 });
    // 临界棒位
    const rod = P.criticalRod(q, P.T_REF);
    const k = P.kEffWithFeedback(P.latticeFactors({ ...q, rod }).kGeom, P.T_REF);
    out.push({ name: '临界控制棒位置（3% 富集、轻水、中堆芯）', value: rod, pass: rod != null && rod > 0.02 && rod < 0.9 && Math.abs(k - 1) < 1e-6 });
    const kOut = P.latticeFactors({ ...q, rod: 0 }).kGeom;
    const kIn = P.latticeFactors({ ...q, rod: 1 }).kGeom;
    out.push({ name: '控制棒全拔出 / 全插入的 k_eff', value: kOut, pass: kOut > 1.05 && kIn < 0.9 && kOut > kIn });
    // 泄漏随堆芯增大而减小
    const p0 = P.latticeFactors({ ...q, size: 0, refl: 0 }).Pf;
    const p2 = P.latticeFactors({ ...q, size: 2, refl: 2 }).Pf;
    out.push({ name: '快中子不泄漏概率 P_f（小堆芯无反射层 → 大堆芯厚反射层）', value: p2, pass: p2 > p0 + 0.02 && p2 <= 1 });
  }

  // 11. 温度反馈（多普勒）与慢化剂、富集度的影响
  {
    const q = { enrichment: 0.03, moderator: 'water', rod: 0.3, size: 1, refl: 1 };
    const kGeom = P.latticeFactors(q).kGeom;
    const kCold = P.kEffWithFeedback(kGeom, 500);
    const kHot = P.kEffWithFeedback(kGeom, 900);
    out.push({ name: '燃料温度 500 K → 900 K 时 k_eff 的下降量', value: kCold - kHot, pass: kCold > kHot && Math.abs((kCold - kHot) / kGeom - P.ALPHA_DOPPLER * 400) < 1e-12 });
    const kw = P.latticeFactors({ ...q, moderator: 'water', rod: 0 }).kGeom;
    const kg = P.latticeFactors({ ...q, moderator: 'graphite', rod: 0 }).kGeom;
    out.push({ name: '石墨慢化的 k_eff 高于轻水（棒位 0）', value: kg, pass: kg > kw });
    const kLow = P.latticeFactors({ ...q, enrichment: 0.007 }).kGeom;
    out.push({ name: '天然铀（0.7%）+ 轻水的 k_eff 始终小于 1', value: kLow, pass: kLow < 0.9 && P.criticalRod({ ...q, enrichment: 0.007 }, P.T_REF) === null });
  }

  // 12. 功率、裂变率、中子数标度
  {
    out.push({
      name: '额定功率 1 MW 对应的裂变率（1/s）',
      value: P.fissionRate(1),
      pass: Math.abs(P.fissionRate(1) / 3.12e16 - 1) < 0.01 && P.thermalPower(1) === 1e6 && P.neutronPopulation(1) === 1e15,
    });
  }

  return out;
}
