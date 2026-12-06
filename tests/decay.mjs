// 半衰期与盖革计数器：物理内核校验（纯数值，不依赖浏览器）+ 实验模块全生命周期冒烟测试
import * as P from '../src/experiments/decay/physics.js';

export function physicsTests() {
  const out = [];
  const add = (name, value, pass) => out.push({ name, value, pass: !!pass });
  const base = { isotope: 'ba137m', r: 0.1, bg: 0.3, tau: 100e-6, shield: 0 };
  const mk = (o) => {
    const s = new Float64Array(P.S.N);
    P.initDecay(s, { ...base, ...o });
    return s;
  };
  const run = (s, p, secs, h = 1 / 240) => {
    for (let i = 0; i < Math.round(secs / h); i++) P.stepDecay(s, p, h);
  };

  // 1. 指数衰变与半衰期
  {
    const p = { ...base, bg: 0 };
    const R0 = P.trueRate(p, 0);
    const half = P.halfLife(p);
    add('半衰期 T½（钡-137m，s）', half.toFixed(1), Math.abs(half - 153) < 1e-9);
    add('t = T½ 时计数率减半', (P.trueRate(p, half) / R0).toFixed(6), Math.abs(P.trueRate(p, half) / R0 - 0.5) < 1e-12);
    add('t = 2T½ 时计数率为 1/4', (P.trueRate(p, 2 * half) / R0).toFixed(6), Math.abs(P.trueRate(p, 2 * half) / R0 - 0.25) < 1e-12);
    add('剩余核素比例 2^(−t/T½)', P.remaining(p, half).toFixed(6), Math.abs(P.remaining(p, half) - 0.5) < 1e-12);
  }

  // 2. 几何因子与屏蔽
  {
    const p = { ...base, bg: 0 };
    const R1 = P.trueRate(p, 0);
    const R2 = P.trueRate({ ...p, r: 0.2 }, 0);
    add('距离加倍：计数率降为 1/4', (R2 / R1).toFixed(6), Math.abs(R2 / R1 - 0.25) < 1e-12);
    const Rs = P.trueRate({ ...p, shield: 0.01 }, 0);
    add('1 cm 铅屏蔽：按 e^(−μx) 衰减', (Rs / R1).toExponential(4), Math.abs(Rs / R1 - Math.exp(-P.MU_LEAD * 0.01)) < 1e-12);
    add('本底加在计数率上', (P.trueRate({ ...p, bg: 1 }, 0) - R1).toFixed(4), Math.abs(P.trueRate({ ...p, bg: 1 }, 0) - R1 - 1) < 1e-12);
  }

  // 3. 死时间
  {
    const p = { ...base, bg: 0 };
    const R = P.trueRate(p, 0);
    const Rm = P.measuredRate(p, 0);
    add('死时间使实测计数率降低', (Rm / R).toFixed(6), Rm < R && Math.abs(Rm / R - 1 / (1 + R * p.tau)) < 1e-12);
    add('高计数率时趋于饱和（上限 1/τ）', P.measuredRate({ ...p, r: 0.05 }, 0).toFixed(1), P.measuredRate({ ...p, r: 0.05 }, 0) < 1 / p.tau);
  }

  // 4. 泊松统计
  {
    const s = new Float64Array(P.S.N);
    P.initDecay(s, base);
    const lam = 20;
    const n = 20000;
    let sum = 0;
    let sum2 = 0;
    for (let i = 0; i < n; i++) {
      const k = P.poisson(s, P.S.RNG, lam);
      sum += k;
      sum2 += k * k;
    }
    const mean = sum / n;
    const sd = Math.sqrt(sum2 / n - mean * mean);
    add('泊松抽样：均值 ≈ λ', mean.toFixed(3), Math.abs(mean / lam - 1) < 0.02);
    add('泊松抽样：标准差 ≈ √λ', sd.toFixed(3), Math.abs(sd / Math.sqrt(lam) - 1) < 0.03);
    add('λ = 0 时计数为 0', String(P.poisson(s, P.S.RNG, 0)), P.poisson(s, P.S.RNG, 0) === 0);
    const big = P.poisson(s, P.S.RNG, 500);
    add('大 λ 时用正态近似，结果合理', String(big), big > 350 && big < 650);
  }

  // 5. 计数过程与拟合
  {
    const p = { ...base, bg: 0 };
    const s = mk({ bg: 0 });
    run(s, p, 300, 1 / 240);
    add('300 秒后累计计数为正且有限', Math.round(s[P.S.CNT]).toString(), s[P.S.CNT] > 0 && Number.isFinite(s[P.S.CNT]));
    add('剩余核素比例随时间下降', s[P.S.FRAC].toFixed(4), s[P.S.FRAC] < 0.3 && s[P.S.FRAC] > 0.1);
    // 用理论点拟合
    const half = P.halfLife(p);
    const pts = [0, 0.25, 0.5, 0.75, 1, 1.5, 2].map((k) => ({ t: k * half, rate: P.trueRate(p, k * half) }));
    const f = P.fitHalfLife(pts);
    add('由理论点拟合半衰期（s）', f.half.toFixed(2), Math.abs(f.half / half - 1) < 1e-6);
    add('拟合相关系数接近 −1', f.r.toFixed(6), f.r < -0.9999);
  }

  // 6. 长时间运行稳定
  {
    const p = { ...base, isotope: 'co60' };
    const s = mk({ isotope: 'co60' });
    run(s, p, 120);
    let ok = true;
    for (const v of s) if (!Number.isFinite(v)) ok = false;
    add('120 秒长时间运行无 NaN', ok, ok);
  }

  return out;
}
