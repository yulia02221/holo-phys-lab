// 密立根油滴：物理内核校验（纯数值，不依赖浏览器）
import * as P from '../src/experiments/millikan/physics.js';
import { QE } from '../src/physics/em.js';

const T0 = 293.15;
const RHO_OIL = P.OILS[0].rho; // 钟表油 920 kg/m³
const RHO_AIR = P.airDensity(T0);
const ETA = P.airViscosity(T0);
const D0 = 6e-3;
const U0 = 400;

export function physicsTests() {
  const out = [];
  const pop = P.makePopulation();

  // 1. 空气粘滞系数（Sutherland）与空气密度
  {
    const eta = P.airViscosity(T0);
    const etaHot = P.airViscosity(323.15);
    out.push({
      name: '空气粘滞系数 η(293 K)（μPa·s）',
      value: eta * 1e6,
      pass: Math.abs(eta / 1.813e-5 - 1) < 0.01 && etaHot > eta * 1.05 && Math.abs(P.airDensity(T0) / 1.204 - 1) < 0.01,
    });
  }

  // 2. 终速公式：v_f = 2(ρ_油 − ρ_空气)·g·r²/(9η)，并含 Cunningham 修正
  {
    const r = 1.2e-6;
    const vs = P.stokesTerminalVelocity(r, RHO_OIL, RHO_AIR, ETA);
    const ref = (2 * (RHO_OIL - RHO_AIR) * P.G * r * r) / (9 * ETA);
    const vf = P.terminalVelocity(r, RHO_OIL, RHO_AIR, ETA);
    const C = P.cunningham(r);
    out.push({
      name: '斯托克斯终速 v_f = 2Δρ·g·r²/(9η)（r = 1.2 μm，mm/s）',
      value: vs * 1e3,
      pass: Math.abs(vs / ref - 1) < 1e-12 && Math.abs(vf / (vs * C) - 1) < 1e-12 && vf > 1.5e-4 && vf < 1.9e-4,
    });
  }

  // 3. Cunningham 修正：C = 1 + b/(p·r)，随半径减小、压强降低而增大
  {
    const c1 = P.cunningham(1e-6);
    const c2 = P.cunningham(2e-6);
    const cLow = P.cunningham(1e-6, 1e4);
    const ref = 1 + P.CUNNINGHAM_B / (P.P_ATM * 1e-6);
    out.push({
      name: 'Cunningham 修正因子 C(r = 1 μm)',
      value: c1,
      pass: Math.abs(c1 / ref - 1) < 1e-12 && c1 > 1.07 && c1 < 1.09 && c2 < c1 && cLow > c1 * 1.5 && Math.abs(P.cunningham(1e-3) - 1) < 1e-4,
    });
  }

  // 4. 浮力修正：有效质量与浮力占比
  {
    const r = 1.2e-6;
    const mp = P.effectiveMass(r, RHO_OIL, RHO_AIR);
    const m = P.dropMass(r, RHO_OIL);
    const frac = P.buoyancyFraction(RHO_OIL, RHO_AIR);
    const vNoB = P.terminalVelocity(r, RHO_OIL, 0, ETA);
    const vB = P.terminalVelocity(r, RHO_OIL, RHO_AIR, ETA);
    out.push({
      name: '浮力占比 ρ_空气/ρ_油',
      value: frac,
      pass: Math.abs(mp / (m * (1 - frac)) - 1) < 1e-12 && frac > 1e-3 && frac < 2e-3 && Math.abs(vB / vNoB - (1 - frac)) < 1e-12,
    });
  }

  // 5. 半径反演：由 v_f 反推 r（修正后与真值一致，未修正偏小约 2.5–4%）
  {
    let worst = 0;
    let worstRaw = 0;
    for (const r of [1.0e-6, 1.2e-6, 1.5e-6]) {
      const vf = P.terminalVelocity(r, RHO_OIL, RHO_AIR, ETA);
      worst = Math.max(worst, Math.abs(P.radiusFromFallSpeedCorrected(vf, RHO_OIL, RHO_AIR, ETA) / r - 1));
      worstRaw = Math.max(worstRaw, Math.abs(P.radiusFromFallSpeed(vf, RHO_OIL, RHO_AIR, ETA) / r - 1));
    }
    out.push({
      name: '由 v_f 反推半径（含 Cunningham 修正）最大相对偏差',
      value: worst,
      pass: worst < 1e-9 && worstRaw > 0.02 && worstRaw < 0.07,
    });
  }

  // 6. 电量反演：q = (4/3)π r³ Δρ g (v_f + v_r)/(E·v_f) = n·e
  {
    const r = 1.2e-6;
    const n = 9;
    const q = -n * QE;
    const E = U0 / D0;
    const Ey = P.fieldY(U0, D0, 0);
    const vf = P.terminalVelocity(r, RHO_OIL, RHO_AIR, ETA);
    const vr = P.fieldTerminalVelocity(r, q, Ey, RHO_OIL, RHO_AIR, ETA);
    const qm = P.chargeFromSpeeds(r, vf, vr, E, RHO_OIL, RHO_AIR);
    out.push({
      name: '经典公式反推电量 q/(n·e) − 1',
      value: qm / (n * QE) - 1,
      pass: vr > 0 && Math.abs(qm / (n * QE) - 1) < 1e-9,
    });
  }

  // 7. 通用公式：上升与"加速下落"两种情形都给出 n·e
  {
    const r = 1.2e-6;
    const n = 9;
    const q = -n * QE;
    const E = U0 / D0;
    const vf = P.terminalVelocity(r, RHO_OIL, RHO_AIR, ETA);
    const vUp = P.fieldTerminalVelocity(r, q, P.fieldY(U0, D0, 0), RHO_OIL, RHO_AIR, ETA);
    const vDown = P.fieldTerminalVelocity(r, q, P.fieldY(U0, D0, 1), RHO_OIL, RHO_AIR, ETA);
    const qUp = P.chargeFromSignedSpeeds(r, -vf, vUp, E, RHO_OIL, RHO_AIR);
    const qDown = P.chargeFromSignedSpeeds(r, -vf, vDown, E, RHO_OIL, RHO_AIR);
    const qClassic = P.chargeFromSpeeds(r, vf, vUp, E, RHO_OIL, RHO_AIR);
    const dev = Math.max(Math.abs(qUp / (n * QE) - 1), Math.abs(qDown / (n * QE) - 1));
    out.push({
      name: '通用公式（上升 / 加速下落）反推电量与 n·e 的最大相对偏差',
      value: dev,
      pass: vUp > 0 && vDown < -vf && Math.abs(qUp / qClassic - 1) < 1e-12 && dev < 1e-9,
    });
  }

  // 8. 电量量子化：油滴群的 q 都是 e 的整数倍；最大公约数给出 e
  {
    const qs = [];
    let allInt = true;
    let minN = Infinity;
    let maxN = 0;
    for (let i = 0; i < pop.r.length; i++) {
      const n = pop.qn[i];
      if (Math.abs(n - Math.round(n)) > 1e-12) allInt = false;
      minN = Math.min(minN, n);
      maxN = Math.max(maxN, n);
      qs.push(n * QE);
    }
    const g = P.findElementaryCharge(qs);
    out.push({
      name: '油滴群电荷量子化：最大公约数 e（相对偏差）',
      value: g ? Math.abs(g.e / QE - 1) : 1,
      pass: allInt && !!g && Math.abs(g.e / QE - 1) < 1e-9 && g.maxDev < 1e-9 && minN >= 2 && maxN <= 40,
    });
  }

  // 9. 最大公约数算法抗噪：给 q 加 1.5% 的随机扰动仍能恢复 e
  {
    let u = 0.137;
    const qs = [];
    for (let i = 0; i < pop.r.length; i++) {
      u = (u + 0.6180339887) % 1;
      const n = Math.round(pop.qn[i]);
      qs.push(n * QE * (1 + 0.015 * (2 * u - 1)));
    }
    const g = P.findElementaryCharge(qs);
    out.push({
      name: '带 1.5% 测量噪声时由最大公约数恢复 e 的相对偏差',
      value: g ? Math.abs(g.e / QE - 1) : 1,
      pass: !!g && Math.abs(g.e / QE - 1) < 0.02 && g.maxDev < 0.03,
    });
  }

  // 10. 悬浮条件：q·E = m'·g 时油滴静止
  {
    const r = 1.2e-6;
    const n = 8;
    const q = -n * QE;
    const Eb = P.balanceField(r, q, RHO_OIL, RHO_AIR);
    const v = P.fieldTerminalVelocity(r, q, P.fieldY(Eb * D0, D0, 0), RHO_OIL, RHO_AIR, ETA);
    out.push({
      name: '悬浮电场下油滴终速（m/s）',
      value: Math.abs(v),
      pass: Math.abs(v) < 1e-12 && Math.abs(Eb - (P.effectiveMass(r, RHO_OIL, RHO_AIR) * P.G) / (n * QE)) < 1e-6,
    });
  }

  // 11. 指数积分：无布朗运动时模拟得到的终速与解析终速一致
  {
    const r = 1.2e-6;
    const n = 9;
    const env = P.makeEnv({ U: U0, d: D0, T: T0, oil: 0, pol: 0, field: false, brown: 0 });
    const s = new Float64Array(P.STRIDE + 1);
    s[P.STRIDE] = 12345;
    P.initDrop(s, 0, 0.9 * D0, 0, 0);
    const hp = 20 / 240;
    for (let i = 0; i < 240; i++) P.stepDrop(s, 0, hp, env, r, -n * QE, P.STRIDE);
    const vf = P.terminalVelocity(r, RHO_OIL, RHO_AIR, ETA);
    const rel = Math.abs(s[1] / -vf - 1);
    env.Ey = P.fieldY(U0, D0, 0);
    for (let i = 0; i < 240; i++) P.stepDrop(s, 0, hp, env, r, -n * QE, P.STRIDE);
    const vOn = P.fieldTerminalVelocity(r, -n * QE, env.Ey, RHO_OIL, RHO_AIR, ETA);
    const rel2 = Math.abs(s[1] / vOn - 1);
    out.push({
      name: '指数积分终速与解析解的最大相对偏差（无场 / 加场）',
      value: Math.max(rel, rel2),
      pass: Math.max(rel, rel2) < 1e-9 && vOn > 0,
    });
  }

  // 12. 布朗运动：均方位移 ⟨Δy²⟩ ≈ 2·D·t
  {
    const r = 1.2e-6;
    const env = P.makeEnv({ U: 0, d: 0.5, T: T0, oil: 0, pol: 0, field: false, brown: 1 });
    const hp = 0.05;
    const N = 400;
    const s = new Float64Array(P.STRIDE + 1);
    let sum = 0;
    env.g = 0; // 关闭重力，只留布朗运动
    for (let k = 0; k < N; k++) {
      s[P.STRIDE] = 1000 + k * 7919;
      P.initDrop(s, 0, 0.25, 0, 0);
      const y0 = s[0];
      for (let i = 0; i < 200; i++) P.stepDrop(s, 0, hp, env, r, 0, P.STRIDE);
      const dy = s[0] - y0;
      sum += dy * dy;
    }
    env.g = P.G;
    const msd = sum / N;
    const expect = 2 * P.brownianD(r, ETA, T0) * 200 * hp;
    out.push({
      name: '布朗运动均方位移 ⟨Δy²⟩ 与 2Dt 的相对偏差',
      value: Math.abs(msd / expect - 1),
      pass: Math.abs(msd / expect - 1) < 0.15,
    });
  }

  // 13. 完整测量链（含布朗运动）：撤场测 v_f → 加场测 v_r → 反推 r、q、n
  {
    let worst = 0;
    let worstR = 0;
    let okN = true;
    for (let i = 0; i < 6; i++) {
      const r = pop.r[i];
      const n = Math.round(pop.qn[i]);
      const m = P.simulateMeasurement({ r, n, U: U0, d: D0, T: T0, oil: 0, pol: 0, brown: 1, seed: 4242 + i * 97, y0: 0.9 * D0 });
      worst = Math.max(worst, Math.abs(m.q / (n * QE) - 1));
      worstR = Math.max(worstR, Math.abs(m.r / r - 1));
      if (P.quantize(m.q) !== n) okN = false;
    }
    out.push({
      name: '完整测量链（含布朗运动）反推电量 q 的最大相对偏差',
      value: worst,
      pass: worst < 0.03 && worstR < 0.02 && okN,
    });
  }

  // 14. 改变电压 q 不变；改变极性 q 不变
  {
    const r = pop.r[8];
    const n = Math.round(pop.qn[8]);
    const a = P.simulateMeasurement({ r, n, U: 300, d: D0, T: T0, brown: 1, seed: 777, y0: 0.9 * D0 });
    const b = P.simulateMeasurement({ r, n, U: 450, d: D0, T: T0, brown: 1, seed: 778, y0: 0.9 * D0 });
    const c = P.simulateMeasurement({ r, n, U: 300, d: D0, T: T0, pol: 1, brown: 1, seed: 779, y0: 0.9 * D0 });
    const rel = Math.max(Math.abs(a.q / b.q - 1), Math.abs(a.q / c.q - 1));
    out.push({
      name: '不同电压 / 极性下同一油滴 q 的最大相对偏差',
      value: rel,
      pass: rel < 0.04 && Math.abs(a.q / (n * QE) - 1) < 0.03 && Math.abs(b.q / (n * QE) - 1) < 0.03 && c.v1 < 0,
    });
  }

  // 15. 油滴群在设计电压下可测量（加场后上升，终速为下落终速的 0.5–2 倍）
  {
    let ok = true;
    let lo = Infinity;
    let hi = 0;
    const Ey = P.fieldY(U0, D0, 0);
    for (let i = 0; i < pop.r.length; i++) {
      const r = pop.r[i];
      const q = -Math.round(pop.qn[i]) * QE;
      const vf = P.terminalVelocity(r, RHO_OIL, RHO_AIR, ETA);
      const vOn = P.fieldTerminalVelocity(r, q, Ey, RHO_OIL, RHO_AIR, ETA);
      const k = vOn / vf;
      lo = Math.min(lo, k);
      hi = Math.max(hi, k);
      if (!(vOn > 0)) ok = false;
      if (Math.abs(P.relaxationTime(r, RHO_OIL, RHO_AIR, ETA)) > 1e-3) ok = false;
    }
    out.push({
      name: '设计电压下油滴上升终速 / 下落终速（范围）',
      value: hi,
      pass: ok && lo > 0.4 && hi < 2.2,
    });
  }

  // 16. 段测量累加器：匀速运动的拟合斜率
  {
    const s = new Float64Array(P.SEG_STRIDE);
    P.segReset(s, 0, 0, 0, 0);
    const v = -1.5e-4;
    for (let i = 1; i <= 120; i++) {
      const t = i * 0.1;
      P.segPush(s, 0, t, 0.004 + v * t, 0.1);
    }
    const ok = P.segFinalize(s, 0);
    out.push({
      name: '匀速段最小二乘拟合斜率相对偏差',
      value: Math.abs(s[P.S_V] / v - 1),
      pass: ok && Math.abs(s[P.S_V] / v - 1) < 1e-9 && Math.abs(s[P.S_Y0] - 0.004) < 1e-9,
    });
  }

  return out;
}
