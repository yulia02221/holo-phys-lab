// 变压器与电磁感应：物理内核校验（纯数值，不依赖浏览器）
import * as P from '../src/experiments/transformer/physics.js';

const NOMINAL = { N1: 200, N2: 100, U1: 6, f: 50, R: 20, core: 'silicon' };

export function physicsTests() {
  const out = [];

  // 1. 变压比 U₂/U₁ = N₂/N₁（理想变压器严格成立；有损耗时只差一个耦合系数 k）
  {
    const s = P.solve(NOMINAL, { ideal: true });
    const r = P.turnsRatio(NOMINAL.N1, NOMINAL.N2);
    const rel = Math.abs(s.U2 / s.U1 / r - 1);
    out.push({ name: '理想变压比 U₂/U₁ = N₂/N₁ 相对偏差', value: rel, pass: rel < 1e-12 && Math.abs(s.U2 - 3) < 1e-12 });

    const s2 = P.solve({ ...NOMINAL, N2: 400 });
    const dev = Math.abs(s2.U2 / s2.U1 / 2 - 1);
    out.push({ name: '硅钢变压器（k=0.995）变压比偏差', value: dev, pass: dev < 0.01 && Math.abs(dev - (1 - 0.995)) < 1e-12 });
  }

  // 2. 磁通幅值 Φ_m = U₁√2/(ωN₁)：与"对 u₁/N₁ 数值积分"独立对比
  {
    const { U1, f, N1 } = NOMINAL;
    const Phi = P.fluxAmplitude(U1, f, N1);
    const T = 1 / f;
    const n = 2000;
    let acc = 0;
    for (let i = 0; i <= n; i++) {
      const t = ((T / 4) * i) / n;
      const u = P.primaryVoltage(t, U1, f) / N1;
      acc += u * (i === 0 || i === n ? 1 : i % 2 ? 4 : 2);
    }
    acc *= (T / 4) / n / 3; // 辛普森积分：∫₀^{T/4} u₁/N₁ dt = Φ(T/4) − Φ(0) = Φ_m
    const rel = Math.abs(acc / Phi - 1);
    out.push({ name: '磁通幅值 Φ_m = U₁√2/(ωN₁) 与数值积分相对偏差', value: rel, pass: rel < 1e-9 });
    out.push({ name: '磁通幅值（mWb）', value: Phi * 1e3, pass: Phi > 1e-4 && Phi < 2e-4 });
  }

  // 3. 功率守恒：理想变压器 U₁I₁ = U₂I₂，I₁ = (N₂/N₁)·I₂；实际变压器 P₁ = P₂ + 损耗
  {
    const s = P.solve(NOMINAL, { ideal: true });
    const pb = P.powerBalance(s.U1, s.I1, s.U2, s.I2);
    const i1 = P.idealPrimaryCurrent(NOMINAL.N1, NOMINAL.N2, s.I2);
    out.push({
      name: '理想变压器 S₁/S₂ = U₁I₁/(U₂I₂)',
      value: pb,
      pass: Math.abs(pb - 1) < 1e-12 && Math.abs(s.I1 / i1 - 1) < 1e-12 && Math.abs(s.P1 / s.P2 - 1) < 1e-12,
    });
    // 反射阻抗 Z₁ = (N₁/N₂)²·R
    const z1 = s.U1 / s.I1;
    const zr = P.reflectedImpedance(NOMINAL.N1, NOMINAL.N2, NOMINAL.R);
    out.push({ name: '反射阻抗 Z₁ = (N₁/N₂)²R 相对偏差', value: Math.abs(z1 / zr - 1), pass: Math.abs(z1 / zr - 1) < 1e-12 });

    const r = P.solve({ ...NOMINAL, R: 10 });
    const bal = Math.abs(r.P1 - (r.P2 + r.Pcu + r.Pfe)) / r.P1;
    out.push({ name: '实际变压器 P₁ = P₂ + 铜损 + 铁损 相对偏差', value: bal, pass: bal < 1e-12 && r.P1 > r.P2 });
    const pb2 = P.powerBalance(r.U1, r.I1, r.U2, r.I2);
    out.push({ name: '额定负载下 S₁/S₂（有损耗，略大于 1）', value: pb2, pass: pb2 > 1 && pb2 < 1.08 });
  }

  // 4. 互感与耦合系数：M = k√(L₁L₂)，L = μ₀μᵣN²S/l
  {
    const c = P.coreById('silicon');
    const L1 = P.selfInductance(200, c.muR);
    const L1ref = (P.MU_0 * c.muR * 200 * 200 * P.CORE_S) / P.CORE_L;
    const L2 = P.selfInductance(100, c.muR);
    const M = P.mutualInductance(L1, L2, c.k);
    const k = P.couplingCoefficient(M, L1, L2);
    out.push({
      name: '自感 L₁ = μ₀μᵣN₁²S/l（H）',
      value: L1,
      pass: Math.abs(L1 / L1ref - 1) < 1e-12 && L1 > 0.3 && L1 < 1.5,
    });
    out.push({
      name: '耦合系数 k = M/√(L₁L₂) 相对偏差',
      value: Math.abs(k / c.k - 1),
      pass: Math.abs(k / c.k - 1) < 1e-12 && Math.abs(M * M / (c.k * c.k * L1 * L2) - 1) < 1e-12,
    });
    const sAir = P.solve({ ...NOMINAL, core: 'air' });
    const sSi = P.solve(NOMINAL);
    out.push({ name: '互感 M（硅钢 / 空气芯 之比）', value: sSi.M / sAir.M, pass: sSi.M > 100 * sAir.M && sAir.k < 0.3 });
  }

  // 5. 效率范围：0 < η < 1；硅钢在额定负载下效率高，空气芯效率极低
  {
    let ok = true;
    let best = 0;
    for (const core of ['silicon', 'ferrite', 'air']) {
      for (const R of [1, 5, 20, 100]) {
        const s = P.solve({ ...NOMINAL, R, core });
        if (!(s.eta > 0 && s.eta < 1)) ok = false;
        if (core === 'silicon') best = Math.max(best, s.eta);
      }
    }
    const sSi = P.solve({ ...NOMINAL, R: 10 });
    const sAir = P.solve({ ...NOMINAL, core: 'air', R: 10 });
    out.push({ name: '硅钢变压器最高效率', value: best, pass: ok && best > 0.85 && best < 0.995 });
    out.push({ name: '空气芯效率（10 Ω 负载）', value: sAir.eta, pass: sAir.eta < 0.05 && sSi.eta > 20 * sAir.eta });
  }

  // 6. 频率与磁通：U₁ 固定时 Φ ∝ 1/f，U₂ 与频率无关，空载电流随频率升高而减小
  {
    const a = P.solve({ ...NOMINAL, f: 50 });
    const b = P.solve({ ...NOMINAL, f: 100 });
    out.push({ name: 'Φ(100 Hz)/Φ(50 Hz)', value: b.Phi / a.Phi, pass: Math.abs(b.Phi / a.Phi - 0.5) < 1e-12 });
    out.push({ name: 'U₂ 与频率无关（相对偏差）', value: Math.abs(b.U2 / a.U2 - 1), pass: Math.abs(b.U2 / a.U2 - 1) < 1e-12 });
    out.push({ name: '空载电流 I₀(100)/I₀(50)', value: b.I0 / a.I0, pass: b.I0 < a.I0 && b.I0 / a.I0 > 0.45 && b.I0 / a.I0 < 0.55 });
    // 涡流损耗 ∝ f²B²，而 B ∝ 1/f → U₁ 固定时涡流损耗与频率无关
    const ea = P.eddyLoss(50, a.B, a.core);
    const eb = P.eddyLoss(100, b.B, b.core);
    const ha = P.hysteresisLoss(50, a.B, a.core);
    const hb = P.hysteresisLoss(100, b.B, b.core);
    out.push({ name: '涡流损耗 P_e(100)/P_e(50)（U₁ 固定）', value: eb / ea, pass: Math.abs(eb / ea - 1) < 1e-12 && hb < ha });
  }

  // 7. 楞次定律：ε₂ = −N₂·dΦ/dt（与数值微分对比），且 ε₂ 总与 dΦ/dt 反号
  {
    const { U1, f, N1, N2 } = NOMINAL;
    const Phi = P.fluxAmplitude(U1, f, N1);
    const h = 1e-7;
    const amp = N2 * P.omegaOf(f) * Phi; // ε₂ 的幅值
    let worst = 0;
    let signOk = true;
    for (let i = 0; i < 64; i++) {
      const t = (i / 64) * (1 / f);
      const num = -(N2 * (P.fluxAt(t + h, Phi, f) - P.fluxAt(t - h, Phi, f))) / (2 * h);
      const e2 = P.secondaryEmfAt(t, Phi, f, N2, 1);
      worst = Math.max(worst, Math.abs(num - e2) / amp);
      const dphi = P.fluxRateAt(t, Phi, f);
      if (Math.abs(dphi) > 1e-9 && e2 * dphi > 0) signOk = false;
    }
    out.push({ name: 'ε₂ = −N₂·dΦ/dt 与数值微分最大偏差（相对幅值）', value: worst, pass: worst < 1e-6 && signOk });
    // 相位：磁通过零上升时 ε₂ 取负的最大值；端电压 u₂ 与 u₁ 同相
    const s = P.solve(NOMINAL);
    const i0 = P.instantaneous(0, s);
    const iq = P.instantaneous(Math.PI / 2, s);
    out.push({
      name: '相位关系：Φ(0)=0 且上升时 ε₂ 取最小值（V）',
      value: i0.e2,
      pass: Math.abs(i0.phi) < 1e-12 && i0.dphi > 0 && i0.e2 < 0 && Math.abs(i0.u2 + i0.e2) < 1e-12 && Math.abs(iq.e2) < 1e-9 && iq.phi > 0,
    });
  }

  // 8. 负载电流与 R 的关系：I₂ = U₂/R，P₂ = U₂²/R
  {
    const a = P.solve({ ...NOMINAL, R: 10 });
    const b = P.solve({ ...NOMINAL, R: 20 });
    const ref = a.U2 / 10;
    out.push({
      name: 'I₂ = U₂/R 相对偏差',
      value: Math.abs(a.I2 / ref - 1),
      pass: Math.abs(a.I2 / ref - 1) < 1e-12 && Math.abs(b.I2 / a.I2 - 0.5) < 1e-12 && Math.abs(a.P2 / (a.U2 * a.U2 / 10) - 1) < 1e-12,
    });
    // 铜损 ∝ I²
    out.push({ name: '副边铜损 ∝ I₂²（P_cu2(10Ω)/P_cu2(20Ω)）', value: a.Pcu2 / b.Pcu2, pass: Math.abs(a.Pcu2 / b.Pcu2 - 4) < 1e-9 });
  }

  // 9. 空载（开路）：I₂ = 0、P₂ = 0，原边电流只剩励磁电流（外加很小的铁损有功分量）
  {
    const s = P.solve({ ...NOMINAL, R: Infinity });
    const s2 = P.solve({ ...NOMINAL, R: 0 }); // R ≤ 0 同样视为开路
    const si = P.solve({ ...NOMINAL, R: Infinity }, { ideal: true });
    out.push({
      name: '空载电流 I₁ ≈ I₀（A）',
      value: s.I1,
      pass: s.open && s.I2 === 0 && s.P2 === 0 && Math.abs(s.I1 / s.I0 - 1) < 0.02 && s2.I1 === s.I1 && s.I0 > 0.01 && si.I1 === 0,
    });
  }

  // 10. 铁芯饱和：频率过低 → 磁通超过 B_sat → 励磁电流由绕组电阻限制
  {
    const low = P.solve({ ...NOMINAL, N1: 100, U1: 8, f: 20 });
    const lin = P.linearMagnetizingCurrent(100, 8, 20, low.core);
    out.push({
      name: '低频饱和：B_m/B_sat',
      value: low.sat,
      pass: low.sat > 1 && low.saturated && Math.abs(low.I0 - low.U1 / low.R1) < 1e-9 && low.I0 > 50 * lin,
    });
    // 接近饱和：励磁电流明显大于线性值
    const mid = P.solve({ ...NOMINAL, U1: 18, f: 50 });
    const midLin = P.linearMagnetizingCurrent(200, 18, 50, mid.core);
    out.push({ name: '接近饱和时 I₀/线性 I₀', value: mid.I0 / midLin, pass: mid.sat > 0.5 && mid.sat < 0.999 && mid.I0 / midLin > 1.1 });
  }

  // 11. 磁通幅值与匝数、电压的关系：Φ ∝ U₁/N₁
  {
    const a = P.solve({ ...NOMINAL, U1: 6, N1: 200 });
    const b = P.solve({ ...NOMINAL, U1: 12, N1: 400 });
    out.push({ name: 'Φ(12 V, 400 匝)/Φ(6 V, 200 匝)', value: b.Phi / a.Phi, pass: Math.abs(b.Phi / a.Phi - 1) < 1e-12 });
  }

  // 12. 磁感应强度与饱和判据：B = Φ/S
  {
    const s = P.solve(NOMINAL);
    out.push({ name: '磁感应强度 B = Φ/S（T）', value: s.B, pass: Math.abs(s.B - s.Phi / P.CORE_S) < 1e-15 && s.B > 0.2 && s.B < 0.5 });
  }

  return out;
}
