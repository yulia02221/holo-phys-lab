// 亥姆霍兹线圈：物理内核校验（纯数值，不依赖浏览器）+ 实验模块全生命周期冒烟测试
import * as P from '../src/experiments/helmholtz/physics.js';

export function physicsTests() {
  const out = [];
  const add = (name, value, pass) => out.push({ name, value, pass: !!pass });
  const base = { R: 0.1, d: 0.1, N: 130, I: 1, anti: false, z: 0 };
  const mk = (o) => {
    const s = new Float64Array(P.S.N);
    P.initHelmholtz(s, { ...base, ...o });
    return s;
  };
  const run = (s, p, secs) => {
    const h = 1 / 240;
    const n = Math.round(secs / h);
    for (let i = 0; i < n; i++) P.stepHelmholtz(s, p, h, true);
  };

  // 1. 亥姆霍兹条件下的中心磁场
  {
    const p = { ...base };
    const b0 = P.fieldCenter(p);
    const ref = P.helmholtzCenter(p);
    add('d = R 时 B(0) = (4/5)^{3/2}·μ₀NI/R（mT）', (b0 * 1e3).toFixed(5), Math.abs(b0 / ref - 1) < 1e-12);
    add('(4/5)^{3/2} ≈ 0.7155', Math.pow(0.8, 1.5).toFixed(5), Math.abs(Math.pow(0.8, 1.5) - 0.71554) < 1e-4);
  }

  // 2. 两线圈重合（d → 0）：等效为一个 2N 匝的线圈
  {
    const p = { ...base, d: 1e-9 };
    const b0 = P.fieldCenter(p);
    const ref = (P.MU0 * p.N * p.I) / p.R;
    add('d → 0 时 B(0) = μ₀NI/R（相对偏差）', Math.abs(b0 / ref - 1).toExponential(2), Math.abs(b0 / ref - 1) < 1e-6);
  }

  // 3. 远场按 1/z³ 衰减
  {
    const p = { ...base };
    const b1 = P.fieldAxis(p, 10 * p.R);
    const b2 = P.fieldAxis(p, 20 * p.R);
    add('远场 B(20R)/B(10R) ≈ 1/8', (b2 / b1).toFixed(5), Math.abs(b2 / b1 - 0.125) < 0.02);
  }

  // 4. 均匀区：d = R 最宽
  {
    const p = { ...base };
    const zuR = P.uniformHalfWidth(p);
    const zuWide = P.uniformHalfWidth({ ...p, d: 2 * p.R });
    const zuClose = P.uniformHalfWidth({ ...p, d: 0.5 * p.R });
    add('d = R：1% 均匀区半宽 / R', (zuR / p.R).toFixed(3), zuR / p.R > 0.1);
    add('d = 2R：均匀区半宽 < 0.6 × (d = R 时)', (zuWide / zuR).toFixed(3), zuWide < 0.6 * zuR);
    add('d = R/2：均匀区半宽 < d = R 时', (zuClose / zuR).toFixed(3), zuClose < zuR);
    const b1 = P.fieldAxis(p, 0.1 * p.R) / P.fieldCenter(p);
    add('d = R：|z| = 0.1R 处 B/B(0)', b1.toFixed(5), Math.abs(b1 - 1) < 0.01);
  }

  // 5. 反亥姆霍兹：中心场为零、反对称、存在梯度
  {
    const p = { ...base, anti: true };
    add('反向电流：B(0) = 0', P.fieldCenter(p).toExponential(2), Math.abs(P.fieldCenter(p)) < 1e-15);
    const b1 = P.fieldAxis(p, 0.05);
    const b2 = P.fieldAxis(p, -0.05);
    add('反向电流：B(−z) = −B(z)', `${b1.toExponential(3)} / ${b2.toExponential(3)}`, Math.abs(b1 + b2) < 1e-15);
    const grad = (P.fieldAxis(p, 0.01) - P.fieldAxis(p, -0.01)) / 0.02;
    add('反向电流：中心处场梯度（T/m）', grad.toExponential(3), Math.abs(grad) > 1e-3);
  }

  // 6. 场强与 N、I 成正比，与 R 成反比
  {
    const b = P.fieldCenter(base);
    add('B ∝ N（匝数加倍）', (P.fieldCenter({ ...base, N: 260 }) / b).toFixed(6), Math.abs(P.fieldCenter({ ...base, N: 260 }) / b - 2) < 1e-12);
    add('B ∝ I（电流加倍）', (P.fieldCenter({ ...base, I: 2 }) / b).toFixed(6), Math.abs(P.fieldCenter({ ...base, I: 2 }) / b - 2) < 1e-12);
    const half = P.fieldCenter({ ...base, R: 0.05, d: 0.05 });
    add('d = R 时 B ∝ 1/R（半径减半）', (half / b).toFixed(6), Math.abs(half / b - 2) < 1e-12);
  }

  // 7. 毕奥-萨伐尔离轴场与轴线解析解一致
  {
    const p = { ...base };
    let maxDev = 0;
    for (const z of [0, 0.02, 0.05, 0.1, 0.15]) {
      const [bx] = P.fieldAt(p, z, 0, 0, 96);
      const ref = P.fieldAxis(p, z);
      maxDev = Math.max(maxDev, Math.abs(bx / ref - 1));
    }
    add('毕奥-萨伐尔轴线场与解析解的最大相对偏差', maxDev.toExponential(2), maxDev < 2e-3);
    const [bx, by, bz] = P.fieldAt(p, 0.03, 0.05, 0, 64);
    add('离轴点（不在中平面）：磁场有径向分量', `Bₓ = ${bx.toExponential(2)}，B_y = ${by.toExponential(2)}`, Number.isFinite(bx) && Math.abs(by) > 1e-6 && Math.abs(bz) < 1e-12);
    const [mx, my] = P.fieldAt(p, 0, 0.05, 0, 64);
    add('中平面内：径向分量为零（镜像对称）', `B_y = ${my.toExponential(2)}`, Math.abs(my) < 1e-12 && Math.abs(mx) > 1e-6);
  }

  // 8. 探针位置跟随
  {
    const p = { ...base, z: 0.05 };
    const s = mk({ z: 0.05 });
    run(s, p, 1);
    add('探针 1 秒后收敛到目标位置（cm）', (s[P.S.Z] * 100).toFixed(3), Math.abs(s[P.S.Z] - 0.05) < 1e-3);
    add('探针处磁场与解析解一致', (s[P.S.B] * 1e3).toFixed(4), Math.abs(s[P.S.B] / P.fieldAxis(p, s[P.S.Z]) - 1) < 1e-12);
  }

  // 9. 长时间运行稳定
  {
    const p = { ...base, z: 0.03 };
    const s = mk({ z: 0.03 });
    run(s, p, 60);
    let ok = true;
    for (const v of s) if (!Number.isFinite(v)) ok = false;
    add('60 秒长时间运行无 NaN', ok, ok);
  }

  return out;
}
