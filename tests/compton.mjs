// 康普顿效应：物理内核校验（纯数值，不依赖浏览器）+ 实验模块全生命周期冒烟测试
import * as P from '../src/experiments/compton/physics.js';

const DEG = Math.PI / 180;

export function physicsTests() {
  const out = [];
  const add = (name, value, pass) => out.push({ name, value, pass: !!pass });
  const base = { lam: 71e-12, theta: 90 * DEG };
  const mk = (o) => {
    const s = new Float64Array(P.S.N);
    P.initCompton(s, { ...base, ...o });
    return s;
  };
  const run = (s, p, secs) => {
    const h = 1 / 240;
    for (let i = 0; i < Math.round(secs / h); i++) P.stepCompton(s, p, h);
  };

  // 1. 康普顿波长与公式
  {
    add('电子康普顿波长 λ_C = h/(m_e c)（pm）', (P.LAMBDA_C * 1e12).toFixed(4), Math.abs(P.LAMBDA_C * 1e12 - 2.4263) < 1e-3);
    add('θ = 0° 时波长不变', (P.scatteredWavelength(base, 0) * 1e12).toFixed(3), Math.abs(P.scatteredWavelength(base, 0) - base.lam) < 1e-18);
    add('θ = 90° 时 Δλ = λ_C', (P.wavelengthShift(90 * DEG) * 1e12).toFixed(4), Math.abs(P.wavelengthShift(90 * DEG) / P.LAMBDA_C - 1) < 1e-12);
    add('θ = 180° 时 Δλ = 2λ_C', (P.wavelengthShift(180 * DEG) * 1e12).toFixed(4), Math.abs(P.wavelengthShift(180 * DEG) / (2 * P.LAMBDA_C) - 1) < 1e-12);
    const s56 = P.scatteredWavelength({ lam: 56e-12, theta: 60 * DEG }, 60 * DEG) - 56e-12;
    const s154 = P.scatteredWavelength({ lam: 154e-12, theta: 60 * DEG }, 60 * DEG) - 154e-12;
    add('Δλ 与入射波长无关（56 pm 与 154 pm 的移动量，pm）', `${(s56 * 1e12).toFixed(4)} / ${(s154 * 1e12).toFixed(4)}`, Math.abs(s56 - s154) < 1e-18);
  }

  // 2. 能量守恒
  {
    for (const a of [30, 90, 150]) {
      const p = { ...base, theta: a * DEG };
      const E0 = P.photonEnergy(p.lam);
      const E1 = P.photonEnergy(P.scatteredWavelength(p, p.theta));
      const T = P.recoilKinetic(p, p.theta);
      add(`θ = ${a}°：E = E′ + T（keV）`, `${(E0 / 1000).toFixed(3)} = ${(E1 / 1000).toFixed(3)} + ${(T / 1000).toFixed(3)}`, Math.abs((E1 + T) / E0 - 1) < 1e-12);
    }
    add('入射光子能量 hc/λ（keV）', (P.photonEnergy(71e-12) / 1000).toFixed(3), Math.abs(P.photonEnergy(71e-12) / 1000 - 17.46) < 0.02);
  }

  // 3. 动量守恒
  {
    for (const a of [45, 90, 135]) {
      const p = { ...base, theta: a * DEG };
      const p1 = P.photonMomentum(p.lam);
      const p2 = P.photonMomentum(P.scatteredWavelength(p, p.theta));
      const pe = P.recoilMomentum(p, p.theta);
      // 矢量合成：入射沿 x，散射沿 (cosθ, sinθ)
      const vx = p1 - p2 * Math.cos(p.theta);
      const vy = -p2 * Math.sin(p.theta);
      const ref = Math.hypot(vx, vy);
      add(`θ = ${a}°：|p_e| = |p − p′|（相对偏差）`, Math.abs(pe / ref - 1).toExponential(2), Math.abs(pe / ref - 1) < 1e-12);
      const phi = P.recoilAngle(p, p.theta);
      add(`θ = ${a}°：反冲电子方向 φ 与矢量合成一致`, (phi / DEG).toFixed(2), Math.abs(Math.atan2(Math.abs(vy), vx) - phi) < 1e-9);
    }
    add('θ = 0° 时电子不动量', P.recoilMomentum(base, 0).toExponential(2), Math.abs(P.recoilMomentum(base, 0)) < 1e-30);
  }

  // 4. 克莱因-仁科强度
  {
    const p = { ...base };
    const i0 = P.kleinNishina(p, 0);
    const i90 = P.kleinNishina(p, 90 * DEG);
    const i180 = P.kleinNishina(p, 180 * DEG);
    add('散射强度：0° 最大，90° 附近最小', `${i0.toFixed(3)} / ${i90.toFixed(3)} / ${i180.toFixed(3)}`, i0 > i90 && i0 > i180 && i90 < i180);
    add('θ = 0° 时强度为 1', i0.toFixed(6), Math.abs(i0 - 1) < 1e-12);
  }

  // 5. 拟合康普顿波长
  {
    const pts = [30, 60, 90, 120].map((a) => ({ theta: a * DEG, dlam: P.wavelengthShift(a * DEG) }));
    const lc = P.fitComptonWavelength(pts);
    add('由 4 个角度拟合 λ_C（pm）', (lc * 1e12).toFixed(4), Math.abs(lc / P.LAMBDA_C - 1) < 1e-12);
  }

  // 6. 探测器跟随与长时间运行
  {
    const p = { ...base, theta: 60 * DEG };
    const s = mk({ theta: 60 * DEG });
    run(s, p, 1);
    add('探测器 1 秒后收敛到目标角度（°）', (s[P.S.TH] / DEG).toFixed(3), Math.abs(s[P.S.TH] / DEG - 60) < 1e-3);
    run(s, p, 60);
    let ok = true;
    for (const v of s) if (!Number.isFinite(v)) ok = false;
    add('60 秒长时间运行无 NaN', ok, ok);
  }

  return out;
}
