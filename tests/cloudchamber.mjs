// 威尔逊云室物理内核校验
import * as P from '../src/experiments/cloudchamber/physics.js';
import { QE, ME, MU, C_LIGHT, E_CHARGE_MEV } from '../src/physics/em.js';

/** 构造一个处于飞行状态的粒子状态（位于原点，沿 +x 方向） */
function mkParticle(kind, E0, dir = [1, 0, 0]) {
  const st = new Float64Array(P.PSTRIDE);
  st[P.OFF_X] = 0;
  st[P.OFF_Y] = 0;
  st[P.OFF_Z] = 0;
  st[P.OFF_DX] = dir[0];
  st[P.OFF_DY] = dir[1];
  st[P.OFF_DZ] = dir[2];
  st[P.OFF_E] = E0;
  st[P.OFF_E0] = E0;
  st[P.OFF_KIND] = P.particleOf(kind).index;
  st[P.OFF_ALIVE] = 1;
  return st;
}

/** 以固定路径步长推进到停止或飞出边界 */
function runTrack(st, B, env = {}, ds = 1.2 / 240, maxSteps = 20000) {
  let r = 0;
  let n = 0;
  while (r === 0 && n++ < maxSteps) r = P.stepParticle(st, 0, ds, B, env);
  return r;
}

export function physicsTests() {
  const out = [];

  // 1. α 射程公式 R = 0.32·E^1.5 cm
  {
    const R5 = P.alphaRange(5);
    const expect = 0.32 * 5 ** 1.5 * 1e-2;
    out.push({
      name: 'α 射程公式 R = 0.32·E^1.5 cm（5 MeV，cm）',
      value: R5 * 100,
      pass: Math.abs(R5 / expect - 1) < 1e-12 && Math.abs(R5 * 100 - 3.578) < 1e-3,
    });
  }

  // 2. 射程随能量单调增加
  {
    let mono = true;
    let prev = P.alphaRange(3);
    for (let e = 3.2; e <= 9; e += 0.2) {
      const r = P.alphaRange(e);
      if (!(r > prev)) mono = false;
      prev = r;
    }
    const ratio = P.alphaRange(8) / P.alphaRange(4);
    out.push({
      name: 'α 射程随能量单调增加（R(8)/R(4) = 2^1.5）',
      value: ratio,
      pass: mono && Math.abs(ratio / 2 ** 1.5 - 1) < 1e-12,
    });
  }

  // 3. 射程与气体压强成反比
  {
    const r1 = P.alphaRange(5, 101325);
    const r2 = P.alphaRange(5, 50662.5);
    out.push({
      name: 'α 射程与压强成反比（R(p/2)/R(p)）',
      value: r2 / r1,
      pass: Math.abs(r2 / r1 - 2) < 1e-12,
    });
  }

  // 4. 阻止本领的数值积分（CSDA 射程）与射程公式一致
  {
    const dev = [];
    for (const e of [4, 5, 6, 8]) dev.push(Math.abs(P.csdaRange('alpha', e) / P.alphaRange(e) - 1));
    const worst = Math.max(...dev);
    out.push({ name: 'CSDA 射程（对 −dE/dx 积分）与射程公式的最大相对偏差', value: worst, pass: worst < 5e-3 });
  }

  // 5. 相对论动量 p = √(E(E+2mc²))/c
  {
    const E = 1.0;
    const p = P.relativisticMomentum(E, ME);
    const mc2 = ME * C_LIGHT * C_LIGHT;
    const expect = (Math.sqrt(E * E_CHARGE_MEV * (E * E_CHARGE_MEV + 2 * mc2))) / C_LIGHT;
    // 非相对论极限：E ≪ mc² 时 p → √(2mE)
    const Elow = 1e-4;
    const plow = P.relativisticMomentum(Elow, ME);
    const nr = Math.sqrt(2 * ME * Elow * E_CHARGE_MEV);
    out.push({
      name: '相对论动量 p = √(E(E+2mc²))/c（1 MeV 电子，MeV/c）',
      value: (p * C_LIGHT) / E_CHARGE_MEV,
      pass: Math.abs(p / expect - 1) < 1e-12 && Math.abs(plow / nr - 1) < 1e-3,
    });
  }

  // 6. 回旋半径 r = p/(qB)
  {
    const p = P.relativisticMomentum(1, ME);
    const B = 0.15;
    const r = P.cyclotronRadius(p, QE, B);
    const expect = p / (QE * B);
    const rMu = P.cyclotronRadius(P.relativisticMomentum(2000, MU), QE, 0.5);
    out.push({
      name: '回旋半径 r = p/(qB)（1 MeV 电子，B = 0.15 T，cm）',
      value: r * 100,
      pass: Math.abs(r / expect - 1) < 1e-12 && r > 1e-2 && r < 1 && rMu > 5 && P.cyclotronRadius(p, QE, 0) === Infinity,
    });
  }

  // 7. 正负电子在磁场中的偏转方向相反
  {
    const env = { half: 10, yMin: -10, yMax: 10 };
    const em = mkParticle('beta-', 1);
    const ep = mkParticle('beta+', 1);
    for (let i = 0; i < 20; i++) {
      P.stepParticle(em, 0, 2e-3, 0.1, env);
      P.stepParticle(ep, 0, 2e-3, 0.1, env);
    }
    const fm = P.fitCircle(em, P.NPTS, P.OFF_PTS);
    const fp = P.fitCircle(ep, P.NPTS, P.OFF_PTS);
    out.push({
      name: '正负电子偏转方向相反（β⁻ 与 β⁺ 的横向位移，mm）',
      value: em[P.OFF_Z] * 1e3,
      pass: em[P.OFF_Z] * ep[P.OFF_Z] < 0 && Math.abs(em[P.OFF_Z]) > 1e-4 && !!fm && !!fp && fm.sgn === -fp.sgn,
    });
  }

  // 8. 能量损失使 α 粒子停止，且射程与理论一致
  {
    const st = mkParticle('alpha', 5);
    const r = runTrack(st, 0, { half: 10, yMin: -10, yMax: 10 });
    const s = st[P.OFF_S];
    const R = P.alphaRange(5);
    out.push({
      name: 'α 粒子能量耗尽而停止（实测射程 / 理论射程）',
      value: s / R,
      pass: r === 1 && st[P.OFF_E] <= P.E_MIN && Math.abs(s / R - 1) < 0.02,
    });
  }

  // 9. dE/dx 与 1/v² 的关系（Bethe–Bloch：S ∝ z²/β² · 对数因子）
  {
    const E1 = 0.2;
    const E2 = 2.0;
    const b1 = P.betaOf(E1, ME);
    const b2 = P.betaOf(E2, ME);
    const S1 = P.betheStoppingPower('beta-', E1);
    const S2 = P.betheStoppingPower('beta-', E2);
    const L1 = P.betheLog(b1 * b1, 1 / (1 - b1 * b1));
    const L2 = P.betheLog(b2 * b2, 1 / (1 - b2 * b2));
    // S·β²/L 应与能量无关
    const k1 = (S1 * b1 * b1) / L1;
    const k2 = (S2 * b2 * b2) / L2;
    const relK = Math.abs(k1 / k2 - 1);
    // 去掉对数因子后的 1/v² 关系
    const v2ratio = (b2 * b2) / (b1 * b1);
    const corr = S1 / S2 / v2ratio;
    // 同一速度下 S ∝ z²
    const z1 = P.betheStoppingPower({ id: 'x', z: 1, m: ME }, 1);
    const z2 = P.betheStoppingPower({ id: 'x', z: 2, m: ME }, 1);
    out.push({
      name: 'dE/dx ∝ 1/v²：S·β²/L 与能量无关（相对偏差）',
      value: relK,
      pass: relK < 1e-9 && v2ratio > 1.5 && corr > 0.5 && corr < 1.5,
    });
    out.push({
      name: 'dE/dx ∝ z²：z=2 与 z=1 的阻止本领之比',
      value: z2 / z1,
      pass: Math.abs(z2 / z1 - 4) < 1e-9,
    });
  }

  // 10. α 的 Bethe–Bloch 阻止本领与射程律微分值一致
  {
    const a = P.alphaStoppingPower(5);
    const b = P.betheStoppingPower('alpha', 5);
    out.push({
      name: 'α 阻止本领：射程律微分值与 Bethe–Bloch 之比（5 MeV）',
      value: b / a,
      pass: Math.abs(b / a - 1) < 0.05 && a > 50 && a < 140,
    });
  }

  // 11. 径迹电离数与能量损失成正比：离子对数 = 损失的能量 / W
  {
    const ion = [];
    let pairs = 0;
    for (const e of [4, 6, 8]) {
      const st = mkParticle('alpha', e);
      runTrack(st, 0, { half: 10, yMin: -10, yMax: 10 });
      ion.push((st[P.OFF_ION] * P.W_ION) / (e - st[P.OFF_E]));
      pairs = Math.max(pairs, st[P.OFF_ION]);
    }
    const worst = Math.max(...ion.map((v) => Math.abs(v - 1)));
    out.push({
      name: '径迹电离数与能量损失成正比（离子对数·W / 损失能量）',
      value: worst,
      pass: worst < 1e-9 && pairs > 1e5,
    });
  }

  // 12. 圆拟合：由径迹采样点反推曲率半径与动量
  {
    const E0 = 1.0;
    const B = 0.12;
    const st = mkParticle('beta-', E0);
    runTrack(st, B, { half: 10, yMin: -10, yMax: 10 }, 1.2 / 240, 400);
    const fit = P.fitCircle(st, st[P.OFF_NPTS], P.OFF_PTS);
    const pTrue = P.relativisticMomentum(E0, ME);
    const pMeas = P.momentumFromRadius(fit ? fit.r : 0, QE, B);
    const dev = Math.abs(pMeas / pTrue - 1);
    out.push({
      name: '由 β 径迹曲率半径反推动量（相对偏差）',
      value: dev,
      pass: !!fit && dev < 0.08 && fit.sgn === -1,
    });
  }

  // 13. 圆拟合本身：已知圆上的点
  {
    const R = 0.05;
    const n = 12;
    const pts = new Float64Array(n * 2);
    for (let i = 0; i < n; i++) {
      const a = (i / (n - 1)) * 0.6;
      pts[i * 2] = R * Math.sin(a);
      pts[i * 2 + 1] = R * (1 - Math.cos(a));
    }
    const fit = P.fitCircle(pts, n);
    out.push({
      name: 'Kåsa 圆拟合：已知半径 5 cm 的圆弧（拟合半径，cm）',
      value: fit ? fit.r * 100 : 0,
      pass: !!fit && Math.abs(fit.r / R - 1) < 1e-6 && fit.sgn === 1,
    });
  }

  // 14. 雾滴：产生率随电离密度增大，展宽随时间增大
  {
    const dA = P.dropletsPerMeter('alpha', 5, P.P_STD, 2);
    const dB = P.dropletsPerMeter('beta-', 1, P.P_STD, 2);
    const w0 = P.trackWidth('alpha', 5);
    const w1 = P.trackWidth('beta-', 1);
    const s0 = P.trackSpread(w0, 0);
    const s1 = P.trackSpread(w0, 1.5);
    out.push({
      name: '雾滴产生率与径迹宽度：α / β（1 MeV）',
      value: dA / dB,
      pass: dA > dB && w0 > 2 * w1 && s1 > s0 && Math.abs(P.densityFactor(0) - 1) < 1e-12 && P.densityFactor(300) < 0.6,
    });
  }

  return out;
}
