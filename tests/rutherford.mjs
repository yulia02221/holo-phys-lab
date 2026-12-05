// 卢瑟福散射：物理内核断言（由 tests/run.mjs 调用）
import * as P from '../src/experiments/rutherford/physics.js';

export function physicsTests() {
  const out = [];
  const add = (name, value, pass) => out.push({ name, value, pass: !!pass });
  const E = 5;
  const z1 = 2;
  const z2 = 79;
  const a = P.charLength(z1, z2, E);

  // 1. 特征长度 a：5 MeV α 对金 ≈ 45.5 fm
  add('a(5 MeV α → Au) ≈ 45.5 fm', a.toFixed(3) + ' fm', Math.abs(a - 45.5) / 45.5 < 0.01);

  // 2. 数值轨道散射角与 b = (a/2)cot(θ/2) 一致
  let worst = 0;
  let worstRaw = 0;
  for (const b of [0, 1, 5, 20, 60, 150, 400]) {
    const r = P.integrateOrbit({ b, E, z1, z2 });
    const th = P.scatterAngle(b, a);
    const dev = Math.abs(r.theta - th) / Math.max(th, 1e-12);
    if (dev > worst) worst = dev;
    const devRaw = Math.abs(r.thetaRaw - th) / Math.max(th, 1e-12);
    if (devRaw > worstRaw) worstRaw = devRaw;
  }
  add('数值散射角 vs b=(a/2)cot(θ/2)（相对偏差）', worst.toExponential(2), worst < 1e-3);
  add('末速度方向散射角（有限截断）相对偏差 < 1%', worstRaw.toExponential(2), worstRaw < 0.01);

  // 3. 能量、角动量守恒
  const o = P.integrateOrbit({ b: 30, E, z1, z2 });
  add('RK4 能量相对漂移', o.dE.toExponential(2), o.dE < 1e-8);
  add('RK4 角动量相对漂移', o.dL.toExponential(2), o.dL < 1e-8);

  // 4. 最近距离
  let devR = 0;
  for (const b of [0, 10, 50, 200]) {
    const r = P.integrateOrbit({ b, E, z1, z2 });
    const th = P.closestApproach(b, a);
    devR = Math.max(devR, Math.abs(r.rmin - th) / th);
  }
  add('数值最近距离 vs (a/2)(1+√(1+(2b/a)²))（相对偏差）', devR.toExponential(2), devR < 1e-4);
  const head = P.integrateOrbit({ b: 0, E, z1, z2 });
  add('对心碰撞最近距离 = a（相对偏差）', (Math.abs(head.rmin - a) / a).toExponential(2), Math.abs(head.rmin - a) / a < 0.02);

  // 5. 微分截面积分 = πa²cot²(θ₀/2)/4
  const th0 = (60 * Math.PI) / 180;
  const N = 20000;
  let sum = 0;
  for (let i = 0; i < N; i++) {
    const t = th0 + ((Math.PI - th0) * (i + 0.5)) / N;
    sum += P.dsigma(t, a) * 2 * Math.PI * Math.sin(t);
  }
  const sig = (sum * (Math.PI - th0)) / N;
  const sigTh = P.totalCrossSection(th0, a);
  add('∫dσ/dΩ dΩ = πa²cot²(θ₀/2)/4（相对偏差）', (Math.abs(sig - sigTh) / sigTh).toExponential(2), Math.abs(sig - sigTh) / sigTh < 1e-4);

  // 6. 散射角随 b 单调递减
  let mono = true;
  let prev = Infinity;
  for (let b = 0.5; b <= 600; b *= 1.25) {
    const t = P.scatterAngle(b, a);
    if (!(t < prev)) mono = false;
    prev = t;
  }
  add('θ(b) 随 b 单调递减', mono ? 'yes' : 'no', mono);

  // 7. 大角度散射份额 f(>θ) 与公式一致（蒙特卡洛，b 按面积均匀）
  const bMax = 300;
  const thCut = (40 * Math.PI) / 180;
  const rnd = P.mulberry32(20261205);
  const M = 400000;
  let hit = 0;
  for (let i = 0; i < M; i++) {
    const b = bMax * Math.sqrt(rnd());
    if (P.scatterAngle(b, a) > thCut) hit++;
  }
  const fMc = hit / M;
  const nt = 1 / (Math.PI * bMax * bMax * P.FM * P.FM); // 令 f = nt·π·b₀²
  const fTh = P.fractionAbove(thCut, a, nt, 1);
  add('f(>40°) 蒙特卡洛 vs 公式（相对偏差）', (Math.abs(fMc - fTh) / fTh).toExponential(2), Math.abs(fMc - fTh) / fTh < 0.03);

  // 8. 汤姆孙模型：最大散射角远小于 1°
  const thMax = P.thomsonMaxNumeric({ E, z1, z2 });
  const thEst = P.thomsonMaxAngle(a);
  add('汤姆孙模型最大散射角 < 1e-3 rad', thMax.toExponential(3) + ' rad', thMax < 1e-3);
  add('汤姆孙最大散射角与 a/Ra 同量级', (thMax / thEst).toFixed(3), thMax / thEst > 0.3 && thMax / thEst < 3);

  // 9. 极限：b ≫ a 时 θ ≈ a/b
  const big = 1e4 * a;
  const t = P.scatterAngle(big, a);
  add('b ≫ a 时 θ·b/a → 1（偏差）', Math.abs(t * big / a - 1).toExponential(2), Math.abs((t * big) / a - 1) < 0.01);

  // 10. Z² 依赖：金 : 铝 的 a 之比 = 79/13
  const aAl = P.charLength(z1, 13, E);
  add('a(金)/a(铝) = 79/13', (a / aAl).toFixed(4), Math.abs(a / aAl - 79 / 13) < 1e-9);

  // 11. 轨道参数与解析散射角自洽
  const os = P.orbitSetup(30, a);
  add('双曲线轨道渐近角 = 2·arctan(a/2b)', Math.abs(os.theta - P.scatterAngle(30, a)).toExponential(2), Math.abs(os.theta - P.scatterAngle(30, a)) < 1e-12);

  return out;
}
