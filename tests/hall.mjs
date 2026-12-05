// 霍尔效应：物理内核校验（纯数值，不依赖浏览器）
import * as P from '../src/experiments/hall/physics.js';
import { QE, hallVoltage, hallCoefficient, driftVelocity } from '../src/physics/em.js';

const I0 = 20e-3; // 20 mA
const B0 = 0.5; // 0.5 T
const T0 = 5e-4; // 0.5 mm
const N_SI = 1.0e22; // N 型硅载流子浓度
const W = P.SAMPLE_W;
const L = P.SAMPLE_L;

export function physicsTests() {
  const out = [];
  const nsi = P.MATERIALS[0];
  const pge = P.MATERIALS[1];
  const cu = P.MATERIALS[2];

  // 1. 霍尔电压公式 U_H = I·B/(n·q·t)：与共享内核一致，且 N 型（电子）为负
  {
    const U = P.hallSteady(I0, B0, N_SI, nsi.q, T0, 1);
    const ref = hallVoltage(I0, B0, N_SI, nsi.q, T0);
    const Up = P.hallSteady(I0, B0, N_SI, pge.q, T0, 1);
    out.push({
      name: '霍尔电压 U_H = I·B/(n·q·t)（N 型，V）',
      value: U,
      pass: Math.abs(U - ref) < 1e-18 && U < 0 && Up > 0 && Math.abs(Up + U) < 1e-18,
    });
  }

  // 2. 数值量级：20 mA、0.5 T、n = 1e22 m⁻³、t = 0.5 mm → 约 −12.5 mV
  {
    const U = P.hallSteady(I0, B0, N_SI, nsi.q, T0, 1) * 1e3;
    out.push({ name: '霍尔电压量级（mV）', value: U, pass: U < -12 && U > -13 });
  }

  // 3. 霍尔角：tanθ_H = μ·B
  {
    const mu = P.mobilityAt(nsi, 300);
    const th = P.hallAngle(mu, B0);
    const rel = Math.abs(Math.tan(th) / (mu * B0) - 1);
    out.push({ name: '霍尔角 tanθ_H = μB 相对偏差', value: rel, pass: rel < 1e-12 && th > 0 });
  }

  // 4. 漂移速度 v_d = I/(n·|q|·w·t)；电子漂移方向与电流相反
  {
    const vd = P.driftSpeed(I0, N_SI, nsi.q, W, T0);
    const ref = driftVelocity(I0, N_SI, nsi.q, W * T0);
    const vx = P.carrierDrift(I0, N_SI, nsi.q, W, T0);
    const vxp = P.carrierDrift(I0, N_SI, pge.q, W, T0);
    out.push({
      name: '漂移速度 v_d = I/(n|q|wt)（m/s）',
      value: vd,
      pass: Math.abs(vd - ref) < 1e-15 && Math.abs(vd / (I0 / (N_SI * QE * W * T0)) - 1) < 1e-12 && vx < 0 && vxp > 0 && Math.abs(vx + vxp) < 1e-15,
    });
  }

  // 5. 角度依赖：U_H ∝ cosφ
  {
    const U0 = P.hallSteady(I0, B0, N_SI, nsi.q, T0, 1);
    let worst = 0;
    for (const deg of [15, 30, 45, 60, 80]) {
      const c = Math.cos((deg * Math.PI) / 180);
      const U = P.hallSteady(I0, B0, N_SI, nsi.q, T0, c);
      worst = Math.max(worst, Math.abs(U / (U0 * c) - 1));
    }
    out.push({ name: 'U_H ∝ cosφ 最大相对偏差', value: worst, pass: worst < 1e-12 });
  }

  // 6. 变温模型：饱和区 n 不变；低温电离不完全；迁移率 ∝ T^(−3/2)
  {
    const n300 = P.carrierDensity(nsi, N_SI, 300);
    const n250 = P.carrierDensity(nsi, N_SI, 250);
    const n350 = P.carrierDensity(nsi, N_SI, 350);
    const sat = Math.max(Math.abs(n250 / n300 - 1), Math.abs(n350 / n300 - 1));
    out.push({ name: '饱和区载流子浓度相对变化（250–350 K）', value: sat, pass: sat < 2e-3 && Math.abs(n300 / N_SI - 1) < 1e-9 });

    const n77 = P.carrierDensity(nsi, N_SI, 77);
    out.push({ name: '杂质电离区 n(77 K)/n(300 K)', value: n77 / n300, pass: n77 / n300 < 0.4 && n77 / n300 > 0.01 });

    const m77 = P.mobilityAt(nsi, 77) / P.mobilityAt(nsi, 300);
    const mref = (77 / 300) ** -1.5;
    out.push({ name: '迁移率 μ(77 K)/μ(300 K) 与 T^(−3/2) 相对偏差', value: Math.abs(m77 / mref - 1), pass: Math.abs(m77 / mref - 1) < 1e-12 });

    // 本征区：锗在高温下 n 指数上升
    const g300 = P.carrierDensity(pge, pge.n300, 300);
    const g600 = P.carrierDensity(pge, pge.n300, 600);
    out.push({ name: '本征区 n(600 K)/n(300 K)（锗）', value: g600 / g300, pass: g600 / g300 > 1.01 });
  }

  // 7. 金属与半导体霍尔电压之比
  {
    const Usi = Math.abs(P.hallSteady(I0, B0, N_SI, nsi.q, T0, 1));
    const Ucu = Math.abs(P.hallSteady(I0, B0, cu.n300, cu.q, T0, 1));
    const ratio = Ucu / Usi;
    out.push({ name: '铜/硅 霍尔电压之比', value: ratio, pass: ratio < 1e-3 && Math.abs(ratio - N_SI / cu.n300) < 1e-15 });
  }

  // 8. 霍尔电压的指数建立：解析解 U(t) = U∞(1 − e^(−t/τ))
  {
    const Uinf = 0.0125;
    const tau = P.TAU_VIS;
    const h = 1 / 240;
    let U = 0;
    const n = 240;
    for (let i = 0; i < n; i++) U = P.relax(U, Uinf, tau, h);
    const exact = Uinf * (1 - Math.exp((-n * h) / tau));
    const rel = Math.abs(U / exact - 1);
    out.push({ name: '霍尔电压指数建立与解析解相对偏差', value: rel, pass: rel < 1e-12 });
  }

  // 9. 平衡条件：稳态时横向漂移消失；平衡前 v_y = −sgn(q)·μ·B·v_x（电子与空穴偏向同一侧）
  {
    const mu = P.mobilityAt(nsi, 300);
    const vx = P.carrierDrift(I0, N_SI, nsi.q, W, T0);
    const vxp = P.carrierDrift(I0, N_SI, pge.q, W, T0);
    const v0 = P.transverseDrift(vx, mu, B0, 0, Math.sign(nsi.q));
    const v0p = P.transverseDrift(vxp, mu, B0, 0, Math.sign(pge.q));
    const v1 = P.transverseDrift(vx, mu, B0, 1, Math.sign(nsi.q));
    const rel = Math.abs(v0 / (-Math.sign(nsi.q) * mu * B0 * vx) - 1);
    out.push({ name: '横向漂移 v_y = −sgn(q)·μBv_x 相对偏差（稳态应为 0）', value: rel, pass: rel < 1e-12 && v1 === 0 && v0 < 0 && v0p < 0 });
  }

  // 10. 迁移率恒等式 μ = |R_H|·σ
  {
    const mu = P.mobilityAt(nsi, 300);
    const n = P.carrierDensity(nsi, N_SI, 300);
    const sigma = P.conductivity(n, nsi.q, mu);
    const RH = P.hallCoeff(n, nsi.q);
    const rel = Math.abs((Math.abs(RH) * sigma) / mu - 1);
    out.push({ name: '迁移率恒等式 |R_H|·σ = μ 相对偏差', value: rel, pass: rel < 1e-12 && RH < 0 && Math.abs(RH - hallCoefficient(n, nsi.q)) < 1e-30 });
  }

  // 11. 载流子随机行走：平衡后横向净漂移为 0（统计守恒），未平衡时向一侧积累且不越界
  {
    const N = 150;
    const off = 3;
    const s = new Float64Array(off + N * 3);
    s[0] = 0x2f6e2b1;
    P.initCarriers(s, off, N, 0);
    const h = 1 / 240;
    const base = { vx: 0.085, vy: 0, vth: 0.05, tau: 0.05, halfL: L / 2, halfW: W / 2 };
    // 平衡态：横向漂移为零，平均位置应保持在 0 附近
    for (let i = 0; i < 480; i++) P.stepCarriers(s, off, N, 0, h, base);
    const yEq = Math.abs(P.meanY(s, off, N));
    out.push({ name: '平衡态载流子平均横向位置 |⟨y⟩|（m）', value: yEq, pass: yEq < 0.006 });
    // 未平衡：横向漂移把载流子推向一侧
    s[0] = 0x2f6e2b1;
    P.initCarriers(s, off, N, 0);
    let maxOut = 0;
    for (let i = 0; i < 240; i++) {
      P.stepCarriers(s, off, N, 0, h, { ...base, vy: -0.05 });
      for (let k = 0; k < N; k++) {
        maxOut = Math.max(maxOut, Math.abs(s[off + k * 3]) - L / 2, Math.abs(s[off + k * 3 + 1]) - W / 2);
      }
    }
    const yDrift = P.meanY(s, off, N);
    out.push({ name: '未平衡时载流子平均横向位置 ⟨y⟩（m）', value: yDrift, pass: yDrift < -0.006 && maxOut < 1e-12 });
  }

  // 12. 线性拟合：由 U_H–B 数据反推霍尔系数
  {
    const NP = 21;
    const Bs = 1.0;
    const s = new Float64Array(NP * 2);
    const RH = P.hallCoeff(N_SI, nsi.q);
    for (let k = 0; k < NP; k++) {
      const B = -Bs + (2 * Bs * k) / (NP - 1);
      s[k * 2] = B;
      s[k * 2 + 1] = (RH * I0 * B) / T0;
    }
    const fit = P.linearFit(s, NP, 0, 1, 2);
    const RHm = P.hallFromSlope(fit.slope, I0, T0);
    const rel = Math.abs(RHm / RH - 1);
    out.push({ name: '扫场线性拟合反推霍尔系数相对偏差', value: rel, pass: rel < 1e-10 && fit.r2 > 0.999999 });
  }

  return out;
}
