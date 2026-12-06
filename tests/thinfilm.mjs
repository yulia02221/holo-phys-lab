// 薄膜干涉（劈尖）：物理内核校验（纯数值，不依赖浏览器）+ 实验模块全生命周期冒烟测试
import * as P from '../src/experiments/thinfilm/physics.js';

export function physicsTests() {
  const out = [];
  const add = (name, value, pass) => out.push({ name, value, pass: !!pass });
  const base = { lam: 589e-9, d: 10e-6, L: 0.05, x: 0.01 };
  const mk = (o) => {
    const s = new Float64Array(P.S.N);
    P.initThinfilm(s, { ...base, ...o });
    return s;
  };
  const run = (s, p, secs) => {
    const h = 1 / 240;
    for (let i = 0; i < Math.round(secs / h); i++) P.stepThinfilm(s, p, h);
  };

  // 1. 膜厚与干涉条件
  {
    const p = { ...base };
    add('膜厚 t(x) = x·d/L（x = 2.5 cm，nm）', (P.thickness(p, 0.025) * 1e9).toFixed(1), Math.abs(P.thickness(p, 0.025) - 5e-6) < 1e-12);
    add('暗纹：t = mλ/2 处反射光强为 0（m = 3）', P.intensity(p, (3 * p.lam * p.L) / (2 * p.d)).toExponential(2), Math.abs(P.intensity(p, (3 * p.lam * p.L) / (2 * p.d))) < 1e-18);
    add('亮纹：t = (m + ½)λ/2 处反射光强为 1（m = 3）', P.intensity(p, ((3.5) * p.lam * p.L) / (2 * p.d)).toFixed(6), Math.abs(P.intensity(p, (3.5 * p.lam * p.L) / (2 * p.d)) - 1) < 1e-12);
    add('左端（膜厚 0）为暗纹', P.intensity(p, 0).toExponential(2), Math.abs(P.intensity(p, 0)) < 1e-18);
    add('反射与透射互补：I + I_t = 1', (P.intensity(p, 0.013) + P.transmitted(p, 0.013)).toFixed(6), Math.abs(P.intensity(p, 0.013) + P.transmitted(p, 0.013) - 1) < 1e-12);
  }

  // 2. 条纹间距
  {
    const p = { ...base };
    const dx = P.fringeSpacing(p);
    add('条纹间距 Δx = λL/(2d)（mm）', (dx * 1000).toFixed(4), Math.abs(dx - (589e-9 * 0.05) / (2 * 10e-6)) < 1e-12);
    add('由间距反推垫片直径 d（μm）', (P.wireDiameter(p.lam, p.L, dx) * 1e6).toFixed(3), Math.abs(P.wireDiameter(p.lam, p.L, dx) - p.d) < 1e-12);
    add('Δx 与波长成正比（650 nm / 589 nm）', (P.fringeSpacing({ ...p, lam: 650e-9 }) / dx).toFixed(5), Math.abs(P.fringeSpacing({ ...p, lam: 650e-9 }) / dx - 650 / 589) < 1e-9);
    add('Δx 与劈尖角成反比（d 加倍）', (P.fringeSpacing({ ...p, d: 20e-6 }) / dx).toFixed(5), Math.abs(P.fringeSpacing({ ...p, d: 20e-6 }) / dx - 0.5) < 1e-12);
    add('劈尖内条纹总数 L/Δx', (p.L / dx).toFixed(2), Math.abs(p.L / dx - 33.96) < 0.1);
  }

  // 3. 级次
  {
    const p = { ...base };
    const xm = (5 * p.lam * p.L) / (2 * p.d);
    add('第 5 级暗纹处级次 m = 5', P.orderAt(p, xm).toFixed(4), Math.abs(P.orderAt(p, xm) - 5) < 1e-9);
    add('级次随位置线性增加', (P.orderAt(p, 0.02) / P.orderAt(p, 0.01)).toFixed(4), Math.abs(P.orderAt(p, 0.02) / P.orderAt(p, 0.01) - 2) < 1e-9);
  }

  // 4. 目镜跟随与读数
  {
    const p = { ...base, x: 0.02 };
    const s = mk({ x: 0.02 });
    run(s, p, 1);
    add('目镜 1 秒后收敛到目标位置（cm）', (s[P.S.X] * 100).toFixed(4), Math.abs(s[P.S.X] - 0.02) < 1e-4);
    add('读数与解析式一致', s[P.S.I].toFixed(5), Math.abs(s[P.S.I] - P.intensity(p, s[P.S.X])) < 1e-12);
    add('膜厚读数正确（nm）', (s[P.S.TH] * 1e9).toFixed(1), Math.abs(s[P.S.TH] - 4e-6) < 1e-9);
  }

  // 5. 长时间运行稳定
  {
    const p = { ...base, x: 0.03 };
    const s = mk({ x: 0.03 });
    run(s, p, 60);
    let ok = true;
    for (const v of s) if (!Number.isFinite(v)) ok = false;
    add('60 秒长时间运行无 NaN', ok, ok);
  }

  return out;
}
