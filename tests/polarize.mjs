// 偏振：物理内核校验（纯数值，不依赖浏览器）+ 实验模块全生命周期冒烟测试
import * as P from '../src/experiments/polarize/physics.js';

const DEG = Math.PI / 180;

export function physicsTests() {
  const out = [];
  const add = (name, value, pass) => out.push({ name, value, pass: !!pass });
  const base = { mode: 'malus', I0: 4e-3, th1: 0, th2: 30 * DEG, third: false, th3: 45 * DEG, n: 1.5, inc: 45 * DEG, pol: 'natural' };
  const mk = (o) => {
    const s = new Float64Array(P.S.N);
    P.initPolarize(s, { ...base, ...o });
    return s;
  };
  const run = (s, p, secs) => {
    const h = 1 / 240;
    const n = Math.round(secs / h);
    for (let i = 0; i < n; i++) P.stepPolarize(s, p, h);
  };

  // 1. 马吕斯定律
  {
    for (const d of [0, 30, 45, 60, 90]) {
      const p = { ...base, th2: d * DEG };
      const I = P.malusChain(p);
      const ref = 2e-3 * Math.cos(d * DEG) ** 2;
      add(`马吕斯：Δθ = ${d}° 时 I = I₀/2·cos²Δθ（mW）`, (I * 1e3).toFixed(4), Math.abs(I - ref) < 1e-12);
    }
  }

  // 2. 三偏振片消光复活
  {
    const cross = { ...base, th2: 90 * DEG };
    add('正交消光：I = 0', P.malusChain(cross).toExponential(2), Math.abs(P.malusChain(cross)) < 1e-15);
    const rev = { ...cross, third: true, th3: 45 * DEG };
    const I = P.malusChain(rev);
    add('插入 45° 中间片：I = I₀/8（mW）', (I * 1e3).toFixed(4), Math.abs(I / (4e-3 / 8) - 1) < 1e-12);
    const rev30 = { ...cross, third: true, th3: 30 * DEG };
    add('中间片 30°：I = I₀/2·cos²30°·cos²60°', (P.malusChain(rev30) * 1e3).toFixed(4), Math.abs(P.malusChain(rev30) / (2e-3 * 0.75 * 0.25) - 1) < 1e-12);
  }

  // 3. 菲涅耳公式：垂直入射
  {
    const f = P.fresnel(1, 1.5, 0);
    const ref = ((1.5 - 1) / (1.5 + 1)) ** 2;
    add('垂直入射：R_s = R_p = ((n−1)/(n+1))²', `${f.Rs.toFixed(5)} / ${f.Rp.toFixed(5)}`, Math.abs(f.Rs - ref) < 1e-12 && Math.abs(f.Rp - ref) < 1e-12);
  }

  // 4. 布儒斯特角
  {
    const n = 1.5;
    const thB = P.brewsterAngle(n);
    const f = P.fresnel(1, n, thB);
    add('布儒斯特角 θ_B = arctan(n)（°）', (thB / DEG).toFixed(4), Math.abs(thB / DEG - 56.3099) < 1e-3);
    add('θ_B 处 R_p = 0', f.Rp.toExponential(2), Math.abs(f.Rp) < 1e-12);
    add('θ_B 处 θ_B + θ_t = 90°', ((thB + f.tht) / DEG).toFixed(4), Math.abs(thB + f.tht - Math.PI / 2) < 1e-9);
    add('θ_B 处 R_s 仍不为零', (f.Rs * 100).toFixed(2), f.Rs > 0.05);
  }

  // 5. 掠入射：反射率趋于 1
  {
    const f = P.fresnel(1, 1.5, 89.5 * DEG);
    add('掠入射 89.5°：R_s、R_p 都接近 1', `${f.Rs.toFixed(4)} / ${f.Rp.toFixed(4)}`, f.Rs > 0.95 && f.Rp > 0.6);
  }

  // 6. 反射光强与偏振度
  {
    const p = { ...base, mode: 'brewster', inc: 45 * DEG, pol: 'natural' };
    const b = P.brewsterChain(p);
    add('自然光：I_r = I₀·(R_s + R_p)/2', (b.Ir * 1e3).toFixed(4), Math.abs(b.Ir / (p.I0 * 0.5 * (b.Rs + b.Rp)) - 1) < 1e-12);
    add('反射光 + 折射光 = 入射光', (b.Ir + b.It).toExponential(4), Math.abs(b.Ir + b.It - p.I0) < 1e-15);
    const pp = { ...p, pol: 'p', inc: P.brewsterAngle(p.n) };
    add('p 偏振入射、布儒斯特角：反射光强为零', P.brewsterChain(pp).Ir.toExponential(2), Math.abs(P.brewsterChain(pp).Ir) < 1e-14);
    const pol = (b.Rs - b.Rp) / (b.Rs + b.Rp);
    add('45° 时反射光偏振度 P', pol.toFixed(4), pol > 0.3 && pol < 1);
  }

  // 7. 探测器响应
  {
    const p = { ...base };
    const s = mk({});
    run(s, p, 2);
    add('探测器 2 秒后收敛到理想光强（相对偏差）', Math.abs(s[P.S.I] / s[P.S.IDEAL] - 1).toExponential(2), Math.abs(s[P.S.I] / s[P.S.IDEAL] - 1) < 1e-3);
    const p2 = { ...p, th2: 90 * DEG };
    const s2 = mk({ th2: 90 * DEG });
    run(s2, p2, 2);
    add('消光后探测器读数趋近于零', s2[P.S.I].toExponential(2), Math.abs(s2[P.S.I]) < 1e-6);
  }

  // 8. 长时间运行稳定
  {
    const p = { ...base, mode: 'brewster', inc: 60 * DEG };
    const s = mk({ mode: 'brewster', inc: 60 * DEG });
    run(s, p, 60);
    let ok = true;
    for (const v of s) if (!Number.isFinite(v)) ok = false;
    add('60 秒长时间运行无 NaN', ok, ok);
  }

  return out;
}
