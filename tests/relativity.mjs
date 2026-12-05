// 相对论碰撞：物理内核校验（纯数值，不依赖浏览器）
import {
  gammaOf,
  gamma,
  initialFourMomentum,
  cmFrame,
  pStar,
  boost,
  boostVelocity,
  scatter,
  elastic,
  inelastic,
  newtonian,
  newtonianInelastic,
  doppler,
  closestApproach,
  cmImpact,
} from '../src/experiments/relativity/physics.js';

// 若干组典型的对撞条件：质量 MeV/c²，速度 c 的倍数
const CASES = [
  { m1: 0.511, m2: 0.511, v1: [0.9, 0], v2: [-0.9, 0], chi: Math.PI, sign: 1 },
  { m1: 0.511, m2: 938.3, v1: [0.9, 0], v2: [-0.9, 0], chi: Math.PI, sign: 1 },
  { m1: 938.3, m2: 938.3, v1: [0.99, 0], v2: [-0.5, 0], chi: 2.2, sign: -1 },
  { m1: 105.7, m2: 939.6, v1: [0.6, 0.05], v2: [-0.8, -0.03], chi: 1.1, sign: 1 },
  { m1: 0.511, m2: 0.511, v1: [0.01, 0], v2: [-0.01, 0], chi: Math.PI, sign: 1 },
];

export function physicsTests() {
  const out = [];

  // 1. 弹性碰撞前后总四动量守恒（能量与动量）
  {
    let max = 0;
    for (const c of CASES) {
      const f0 = initialFourMomentum(c.m1, c.v1, c.m2, c.v2);
      const e = elastic(c.m1, c.v1, c.m2, c.v2, c.chi, c.sign);
      const f1 = initialFourMomentum(c.m1, e.v1, c.m2, e.v2);
      max = Math.max(max, Math.abs(f1.E - f0.E) / f0.E, Math.hypot(f1.px - f0.px, f1.py - f0.py) / f0.E);
    }
    out.push({ name: '弹性碰撞总四动量守恒相对误差', value: max, pass: max < 1e-10 });
  }

  // 2. 质心系总动量为零
  {
    let max = 0;
    for (const c of CASES) {
      const f = cmFrame(c.m1, c.v1, c.m2, c.v2);
      const a = boost(f.g1 * c.m1, f.g1 * c.m1 * c.v1[0], f.g1 * c.m1 * c.v1[1], f.bx, f.by, {});
      const b = boost(f.g2 * c.m2, f.g2 * c.m2 * c.v2[0], f.g2 * c.m2 * c.v2[1], f.bx, f.by, {});
      max = Math.max(max, Math.hypot(a.px + b.px, a.py + b.py) / f.E);
    }
    out.push({ name: '质心系总动量 |p*₁+p*₂|/E', value: max, pass: max < 1e-12 });
  }

  // 3. 低速极限：β = 0.01 时相对论结果与牛顿结果一致（偏差 < 1%）
  {
    let max = 0;
    for (const [m1, m2, b] of [
      [0.511, 0.511, 0],
      [0.511, 938.3, 0],
      [938.3, 938.3, 0.6],
      [105.7, 939.6, 0.9],
    ]) {
      const R = 0.05;
      const v1 = [0.01, 0];
      const v2 = [-0.01, 0];
      const chi = scatter(b * R, R);
      const e = elastic(m1, v1, m2, v2, chi, 1);
      const n = newtonian(m1, v1, m2, v2, chi, 1);
      const dev = Math.max(
        Math.hypot(e.v1[0] - n.v1[0], e.v1[1] - n.v1[1]) / Math.hypot(e.v1[0], e.v1[1]),
        Math.hypot(e.v2[0] - n.v2[0], e.v2[1] - n.v2[1]) / Math.hypot(e.v2[0], e.v2[1])
      );
      max = Math.max(max, dev);
    }
    out.push({ name: '低速极限（β=0.01）相对论与牛顿偏差', value: max, pass: max < 0.01 });
  }

  // 4. 完全非弹性：Δm·c² = 质心系总动能（质心系动能由两粒子四动量独立算出）
  {
    let max = 0;
    for (const c of CASES) {
      const f = cmFrame(c.m1, c.v1, c.m2, c.v2);
      const a = boost(f.g1 * c.m1, f.g1 * c.m1 * c.v1[0], f.g1 * c.m1 * c.v1[1], f.bx, f.by, {});
      const b = boost(f.g2 * c.m2, f.g2 * c.m2 * c.v2[0], f.g2 * c.m2 * c.v2[1], f.bx, f.by, {});
      const Tcm = a.E - c.m1 + (b.E - c.m2);
      const n = inelastic(c.m1, c.v1, c.m2, c.v2);
      max = Math.max(max, Math.abs(n.dM - Tcm) / Tcm);
    }
    out.push({ name: '完全非弹性 |Δm·c² − 质心系动能|/T*', value: max, pass: max < 1e-10 });
  }

  // 5. 质壳关系 E² = p²c² + m²c⁴ 恒成立（初态与末态）
  {
    let max = 0;
    for (const c of CASES) {
      const e = elastic(c.m1, c.v1, c.m2, c.v2, c.chi, c.sign);
      for (const [m, v] of [
        [c.m1, c.v1],
        [c.m2, c.v2],
        [c.m1, e.v1],
        [c.m2, e.v2],
      ]) {
        const g = gamma(v[0], v[1]);
        const E = g * m;
        const p = g * m * Math.hypot(v[0], v[1]);
        max = Math.max(max, Math.abs(E * E - p * p - m * m) / (m * m));
      }
    }
    out.push({ name: '质壳关系 |E²−p²−m²|/m²', value: max, pass: max < 1e-12 });
  }

  // 6. 等质量正碰：相对论情形下两粒子速度精确交换
  {
    let max = 0;
    for (const [b1, b2] of [
      [0.9, 0.9],
      [0.99, 0.2],
      [0.5, 0.05],
    ]) {
      const e = elastic(0.511, [b1, 0], 0.511, [-b2, 0], Math.PI, 1);
      max = Math.max(max, Math.hypot(e.v1[0] + b2, e.v1[1]), Math.hypot(e.v2[0] - b1, e.v2[1]));
    }
    out.push({ name: '等质量正碰速度交换误差', value: max, pass: max < 1e-10 });
  }

  // 7. 散射后质心系动量大小仍为 p*（弹性碰撞不改变 p*）
  {
    let max = 0;
    for (const c of CASES) {
      const e = elastic(c.m1, c.v1, c.m2, c.v2, c.chi, c.sign);
      const a = boost(e.E1, e.p1[0], e.p1[1], e.bx, e.by, {});
      const b = boost(e.E2, e.p2[0], e.p2[1], e.bx, e.by, {});
      const ps = pStar(c.m1, c.m2, e.s);
      max = Math.max(max, Math.abs(Math.hypot(a.px, a.py) - ps) / ps, Math.abs(Math.hypot(b.px, b.py) - ps) / ps);
    }
    out.push({ name: '散射后质心系动量 |p*| 相对偏差', value: max, pass: max < 1e-10 });
  }

  // 8. 速度的洛伦兹变换与四动量的洛伦兹变换一致
  {
    let max = 0;
    const vs = [
      [0.9, 0],
      [0.5, 0.3],
      [-0.99, 0.05],
      [0.01, -0.02],
    ];
    const bs = [
      [0.6, 0],
      [-0.3, 0.4],
      [0.99, 0],
      [0, 0.8],
    ];
    for (const v of vs)
      for (const b of bs) {
        const g = gamma(v[0], v[1]);
        const r = boost(g, g * v[0], g * v[1], b[0], b[1], {});
        const u = boostVelocity(v, b[0], b[1], [0, 0]);
        max = Math.max(max, Math.abs(r.px / r.E - u[0]), Math.abs(r.py / r.E - u[1]));
      }
    out.push({ name: '速度变换与四动量变换之差', value: max, pass: max < 1e-12 });
  }

  // 9. 洛伦兹不变量 s 在任意整体 boost 下不变
  {
    let max = 0;
    for (const c of CASES) {
      const f = cmFrame(c.m1, c.v1, c.m2, c.v2);
      for (const b of [
        [0.5, 0.2],
        [-0.9, 0.1],
        [0, 0.95],
      ]) {
        const r = boost(f.E, f.px, f.py, b[0], b[1], {});
        const s2 = r.E * r.E - r.px * r.px - r.py * r.py;
        max = Math.max(max, Math.abs(s2 - f.s) / f.s);
      }
    }
    out.push({ name: '不变质量 s 的洛伦兹不变性相对误差', value: max, pass: max < 1e-10 });
  }

  // 10. 牛顿弹性碰撞动能守恒，且完全非弹性时损失的动能 = 质心系动能（牛顿）
  {
    let max = 0;
    for (const c of CASES) {
      const n = newtonian(c.m1, c.v1, c.m2, c.v2, c.chi, c.sign);
      const T0 = 0.5 * c.m1 * (c.v1[0] ** 2 + c.v1[1] ** 2) + 0.5 * c.m2 * (c.v2[0] ** 2 + c.v2[1] ** 2);
      max = Math.max(max, Math.abs(n.T1 + n.T2 - T0) / T0);
      const ni = newtonianInelastic(c.m1, c.v1, c.m2, c.v2);
      const V = ni.v;
      const M = c.m1 + c.m2;
      const TcmN = 0.5 * c.m1 * ((c.v1[0] - V[0]) ** 2 + (c.v1[1] - V[1]) ** 2) + 0.5 * c.m2 * ((c.v2[0] - V[0]) ** 2 + (c.v2[1] - V[1]) ** 2);
      max = Math.max(max, Math.abs(ni.Tloss - TcmN) / Math.max(1e-12, TcmN));
    }
    out.push({ name: '牛顿碰撞动能守恒 / 非弹性损失 = 质心系动能', value: max, pass: max < 1e-10 });
  }

  // 11. γ 的定义：固有时 τ = t/γ 满足间隔不变 √(t² − x²) = τ
  {
    let max = 0;
    for (const b of [0.01, 0.3, 0.9, 0.99, 0.995]) {
      const t = 3;
      const tau = t / gammaOf(b);
      max = Math.max(max, Math.abs(Math.sqrt(t * t - (b * t) ** 2) - tau) / tau);
    }
    out.push({ name: '固有时 τ = t/γ 与间隔不变之差', value: max, pass: max < 1e-12 });
  }

  // 12. 硬球散射角：χ = π − 2·asin(b/R)；b ≥ R 不碰撞
  {
    const R = 0.05;
    const e1 = Math.abs(scatter(0, R) - Math.PI);
    const e2 = Math.abs(scatter(0.5 * R, R) - (Math.PI - 2 * Math.asin(0.5)));
    const e3 = scatter(1.2 * R, R) === -1 && scatter(R, R) === -1 ? 0 : 1;
    const e4 = Math.abs(scatter(0.999 * R, R) - (Math.PI - 2 * Math.asin(0.999))) + (scatter(0.999 * R, R) > 0 ? 0 : 1);
    const v = e1 + e2 + e3 + e4;
    out.push({ name: '硬球散射角公式误差', value: v, pass: v < 1e-12 });
  }

  // 13. 质心系瞄准距离 b*：沿轴对撞时等于实验室系横向间距；横向多普勒因子 = 1/γ
  {
    const r1 = [-0.5, 0.02];
    const r2 = [0.5, -0.02];
    const v1 = [0.9, 0];
    const v2 = [-0.5, 0];
    const lab = closestApproach(r1, v1, r2, v2);
    const cm = cmImpact(r1, v1, 0.511, r2, v2, 938.3);
    const e1 = Math.abs(cm.b - lab.b);
    const e2 = Math.abs(doppler(0.9, 0) - 1 / gammaOf(0.9));
    const v = e1 + e2;
    out.push({ name: 'b* = b（轴向对撞）与横向多普勒 = 1/γ 误差', value: v, pass: v < 1e-12 });
  }

  return out;
}
