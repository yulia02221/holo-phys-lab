// 戴维森-革末电子衍射：物理内核校验（纯数值，不依赖浏览器）+ 实验模块全生命周期冒烟测试
import * as P from '../src/experiments/davisson/physics.js';

const DEG = Math.PI / 180;

export function physicsTests() {
  const out = [];
  const add = (name, value, pass) => out.push({ name, value, pass: !!pass });
  const base = { U: 54, d: 0.203e-9, phi: 50 * DEG, sig: 4 * DEG, lam: P.deBroglie(54) };
  const mk = (o) => {
    const s = new Float64Array(P.S.N);
    P.initDavisson(s, { ...base, ...o });
    return s;
  };
  const run = (s, p, secs) => {
    const h = 1 / 240;
    for (let i = 0; i < Math.round(secs / h); i++) P.stepDavisson(s, p, h);
  };

  // 1. 德布罗意波长
  {
    add('54 V 电子波长（nm）', (P.deBroglie(54) * 1e9).toFixed(4), Math.abs(P.deBroglie(54) * 1e9 - 0.1667) < 0.002);
    add('λ ∝ 1/√U（54 V 与 100 V 之比）', (P.deBroglie(54) / P.deBroglie(100)).toFixed(4), Math.abs(P.deBroglie(54) / P.deBroglie(100) - Math.sqrt(100 / 54)) < 0.01);
    const ref = P.H_PLANCK / Math.sqrt(2 * P.M_E * P.EV * 54);
    add('与 h/√(2meU) 的相对偏差（相对论修正）', Math.abs(P.deBroglie(54) / ref - 1).toExponential(2), Math.abs(P.deBroglie(54) / ref - 1) < 1e-3);
  }

  // 2. 布拉格公式与峰位置
  {
    const p = { ...base };
    const phi1 = P.peakAngle(p, 1);
    add('一级衍射峰位置 φ₁（°）', (phi1 / DEG).toFixed(2), Math.abs(phi1 / DEG - 48.5) < 1.5);
    add('峰位置满足 2d·sin(φ/2) = λ', (2 * p.d * Math.sin(phi1 / 2) / p.lam).toFixed(6), Math.abs((2 * p.d * Math.sin(phi1 / 2)) / p.lam - 1) < 1e-12);
    const phi2 = P.peakAngle(p, 2);
    add('二级峰位置 φ₂（°）', (phi2 / DEG).toFixed(2), Math.abs((2 * p.d * Math.sin(phi2 / 2)) / (2 * p.lam) - 1) < 1e-12);
    add('由峰位置反推晶面间距（nm）', (P.latticeFromPeak(p, phi1, 1) * 1e9).toFixed(4), Math.abs(P.latticeFromPeak(p, phi1, 1) / p.d - 1) < 1e-12);
    add('波长变短（100 V）时峰向小角度移动', (P.peakAngle({ ...p, lam: P.deBroglie(100) }, 1) / DEG).toFixed(2), P.peakAngle({ ...p, lam: P.deBroglie(100) }, 1) < phi1);
  }

  // 3. 强度分布
  {
    const p = { ...base };
    const phi1 = P.peakAngle(p, 1);
    add('峰位置处强度 ≈ 1', P.intensity(p, phi1).toFixed(4), P.intensity(p, phi1) > 0.95);
    add('远离峰处强度接近 0', P.intensity(p, 20 * DEG).toExponential(2), P.intensity(p, 20 * DEG) < 0.01);
    add('峰宽随 σ 增大而变宽', (P.intensity({ ...p, sig: 8 * DEG }, phi1 + 6 * DEG) / P.intensity(p, phi1 + 6 * DEG)).toFixed(2), P.intensity({ ...p, sig: 8 * DEG }, phi1 + 6 * DEG) > P.intensity(p, phi1 + 6 * DEG));
  }

  // 4. 探测器跟随
  {
    const p = { ...base, phi: 48.5 * DEG };
    const s = mk({ phi: 48.5 * DEG });
    run(s, p, 1);
    add('探测器 1 秒后收敛到目标角度（°）', (s[P.S.PHI] / DEG).toFixed(3), Math.abs(s[P.S.PHI] / DEG - 48.5) < 1e-3);
    add('最近峰级次为 1', String(s[P.S.NPK]), s[P.S.NPK] === 1);
    add('与峰位置偏差接近 0（°）', (s[P.S.DPK] / DEG).toFixed(3), Math.abs(s[P.S.DPK] / DEG) < 0.5);
  }

  // 5. 长时间运行稳定
  {
    const p = { ...base, phi: 120 * DEG };
    const s = mk({ phi: 120 * DEG });
    run(s, p, 60);
    let ok = true;
    for (const v of s) if (!Number.isFinite(v)) ok = false;
    add('60 秒长时间运行无 NaN', ok, ok);
  }

  return out;
}
