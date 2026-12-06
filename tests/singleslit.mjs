// 单缝衍射：物理内核校验（纯数值，不依赖浏览器）+ 实验模块全生命周期冒烟测试
import * as P from '../src/experiments/singleslit/physics.js';

export function physicsTests() {
  const out = [];
  const add = (name, value, pass) => out.push({ name, value, pass: !!pass });
  const base = { a: 1e-4, lam: 650e-9, L: 1.5, x: 0 };
  const mk = (o) => {
    const s = new Float64Array(P.S.N);
    P.initSingleslit(s, { ...base, ...o });
    return s;
  };
  const run = (s, p, secs) => {
    const h = 1 / 240;
    for (let i = 0; i < Math.round(secs / h); i++) P.stepSingleslit(s, p, h);
  };

  // 1. 强度分布
  {
    const p = { ...base };
    add('中央（x = 0）强度为 1', P.intensity(p, 0).toFixed(6), Math.abs(P.intensity(p, 0) - 1) < 1e-12);
    const x1 = P.minimaX(p, 1);
    add('第一级暗纹处强度为 0', P.intensity(p, x1).toExponential(2), Math.abs(P.intensity(p, x1)) < 1e-12);
    add('强度分布关于 x = 0 对称', P.intensity(p, 0.004).toFixed(6), Math.abs(P.intensity(p, 0.004) - P.intensity(p, -0.004)) < 1e-15);
    // 第一级次级明纹 ≈ 4.7%
    let best = 0;
    let bx = 0;
    for (let x = x1; x < 2 * x1; x += x1 / 400) {
      const v = P.intensity(p, x);
      if (v > best) {
        best = v;
        bx = x;
      }
    }
    add('第一级次级明纹强度（约为中央的 4.7%）', best.toFixed(4), Math.abs(best - 0.0472) < 0.002);
    add('次级明纹位于 1.43·x₁ 附近', (bx / x1).toFixed(3), Math.abs(bx / x1 - 1.43) < 0.02);
  }

  // 2. 暗纹位置与中央明纹宽度
  {
    const p = { ...base };
    const x1 = P.minimaX(p, 1);
    add('第一级暗纹 |x₁| = λL/a（小角度近似，mm）', (x1 * 1000).toFixed(3), Math.abs(x1 / ((p.lam * p.L) / p.a) - 1) < 0.001);
    add('中央明纹宽度 w = 2x₁（mm）', (P.centralWidth(p) * 1000).toFixed(3), Math.abs(P.centralWidth(p) - 2 * x1) < 1e-12);
    add('第 2 级暗纹 ≈ 2·x₁（偏差）', Math.abs(P.minimaX(p, 2) / (2 * x1) - 1).toExponential(2), Math.abs(P.minimaX(p, 2) / (2 * x1) - 1) < 0.01);
    add('w 与缝宽成反比（a 加倍）', (P.centralWidth({ ...p, a: 2e-4 }) / P.centralWidth(p)).toFixed(5), Math.abs(P.centralWidth({ ...p, a: 2e-4 }) / P.centralWidth(p) - 0.5) < 1e-3);
    add('w 与波长成正比（650 → 532 nm）', (P.centralWidth({ ...p, lam: 532e-9 }) / P.centralWidth(p)).toFixed(5), Math.abs(P.centralWidth({ ...p, lam: 532e-9 }) / P.centralWidth(p) - 532 / 650) < 1e-3);
    add('w 与屏距成正比（L 加倍）', (P.centralWidth({ ...p, L: 3 }) / P.centralWidth(p)).toFixed(5), Math.abs(P.centralWidth({ ...p, L: 3 }) / P.centralWidth(p) - 2) < 2e-3);
  }

  // 3. 由暗纹位置反推波长
  {
    const p = { ...base };
    const x2 = P.minimaX(p, 2);
    const lam = P.wavelengthFromMinima(p, x2, 2);
    add('由第 2 级暗纹反推波长（nm）', (lam * 1e9).toFixed(2), Math.abs(lam / p.lam - 1) < 1e-9);
    const x1 = P.minimaX(p, 1);
    add('由第 1 级暗纹反推波长（nm）', (P.wavelengthFromMinima(p, x1, 1) * 1e9).toFixed(2), Math.abs(P.wavelengthFromMinima(p, x1, 1) / p.lam - 1) < 1e-9);
  }

  // 4. 大角度与不存在级次
  {
    const p = { ...base, a: 5e-5, lam: 700e-9, L: 0.5 };
    const x1 = P.minimaX(p, 1);
    add('缝很窄时 sinθ 仍小于 1', (P.sinTheta(p, x1)).toFixed(4), P.sinTheta(p, x1) < 1);
    const wide = { ...base, a: 5e-4, lam: 400e-9 };
    add('缝很宽时高级次暗纹可能不存在', String(P.minimaX(wide, 1)), Number.isFinite(P.minimaX(wide, 1)));
  }

  // 5. 探测器跟随
  {
    const p = { ...base, x: 0.005 };
    const s = mk({ x: 0.005 });
    run(s, p, 1);
    add('探测器 1 秒后收敛到目标位置（mm）', (s[P.S.X] * 1000).toFixed(3), Math.abs(s[P.S.X] - 0.005) < 1e-4);
    add('读数与解析式一致', s[P.S.I].toFixed(5), Math.abs(s[P.S.I] - P.intensity(p, s[P.S.X])) < 1e-12);
  }

  // 6. 长时间运行稳定
  {
    const p = { ...base, x: 0.012 };
    const s = mk({ x: 0.012 });
    run(s, p, 60);
    let ok = true;
    for (const v of s) if (!Number.isFinite(v)) ok = false;
    add('60 秒长时间运行无 NaN', ok, ok);
  }

  return out;
}
