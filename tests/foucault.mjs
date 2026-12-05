// 傅科摆：物理内核校验（纯数值，不依赖浏览器）
import * as P from '../src/experiments/foucault/physics.js';

const DEG = Math.PI / 180;
const H = 1 / 480;

export function physicsTests() {
  const out = [];
  const OMEGA = 7.2921e-5;

  // 1. 进动角速度公式 ω_p = Ω·sinφ
  {
    const r1 = P.precessionRate(39.9);
    const e1 = OMEGA * Math.sin(39.9 * DEG);
    const rel = Math.abs(r1 / e1 - 1);
    out.push({
      name: '进动角速度 ω_p = Ω·sinφ（39.9°N，rad/s）',
      value: r1,
      pass: rel < 1e-15 && Math.abs(P.precessionRate(0)) < 1e-20 && Math.abs(P.precessionRate(90) - OMEGA) < 1e-20 && Math.abs(P.precessionRate(-90) + OMEGA) < 1e-20,
    });
    out.push({ name: '北京 39.9°N 的进动率（°/h）', value: (r1 * 3600) / DEG, pass: Math.abs((r1 * 3600) / DEG - 9.65) < 0.02 });
  }

  // 2. 进动周期 T_p = 2π/(Ω·sinφ) ≈ 24 h / sinφ
  {
    const tp = P.precessionPeriod(90);
    const tp2 = P.precessionPeriod(39.9);
    const rel1 = Math.abs(tp / P.SIDEREAL_DAY - 1);
    const rel2 = Math.abs(tp2 / (86400 / Math.sin(39.9 * DEG)) - 1);
    out.push({
      name: '极点进动周期 T_p = 2π/Ω（s）',
      value: tp,
      pass: rel1 < 1e-12 && Math.abs(tp / 3600 - 23.934) < 0.01 && rel2 < 0.005 && P.precessionPeriod(0) === Infinity,
    });
    out.push({ name: '北京进动周期 T_p（h）', value: tp2 / 3600, pass: Math.abs(tp2 / 3600 - 37.3) < 0.2 });
  }

  // 3. 单摆周期 T = 2π√(L/g)
  {
    const T1 = P.pendulumPeriod(1);
    const T20 = P.pendulumPeriod(20);
    const rel = Math.abs(T1 / (2 * Math.PI * Math.sqrt(1 / 9.80665)) - 1);
    out.push({
      name: '单摆周期 T = 2π√(L/g)（L = 1 m，s）',
      value: T1,
      pass: rel < 1e-15 && Math.abs(T1 - 2.0064) < 1e-3 && Math.abs(T20 / T1 - Math.sqrt(20)) < 1e-12,
    });
  }

  // 4. 科里奥利加速度垂直于速度（不做功）
  {
    const a = P.coriolisAccel(0.3, -0.2, 39.9, 600, new Float64Array(2));
    const dot = a[0] * 0.3 + a[1] * -0.2;
    const mag = Math.hypot(a[0], a[1]);
    const expect = 2 * 600 * OMEGA * Math.sin(39.9 * DEG) * Math.hypot(0.3, 0.2);
    out.push({ name: '科里奥利加速度 a·v（应为 0）', value: Math.abs(dot), pass: Math.abs(dot) < 1e-18 });
    out.push({ name: '科里奥利加速度大小 |a| = 2Ω sinφ·|v|（相对偏差）', value: Math.abs(mag / expect - 1), pass: Math.abs(mag / expect - 1) < 1e-14 });
  }

  // 5. 能量守恒（无阻尼，科里奥利力不做功）
  {
    const p = P.makeParams({ L: 10, lat: 90, k: 2000, damp: 0 });
    const r = P.simulate({ p, x0: 0.2, y0: 0, vx0: 0, vy0: 0.1, seconds: 200, h: H });
    out.push({ name: '无阻尼 200 s 能量相对误差', value: r.maxErr, pass: r.maxErr < 1e-9 });
  }

  // 6. 数值积分得到的进动率与 k·Ω·sinφ 的相对偏差
  {
    const p = P.makeParams({ L: 10, lat: 39.9, k: 1000, damp: 0 });
    const r = P.simulate({ p, x0: 0.2, y0: 0, vx0: 0, vy0: 0.02, seconds: 120, h: H });
    const th = P.precessionRate(39.9, 1000);
    const rel = Math.abs(r.rate / th - 1);
    out.push({ name: '实测进动率 / (k·Ω·sinφ) 相对偏差', value: rel, pass: rel < 1e-3 && r.n > 10 });
    out.push({ name: '实测进动率 ÷ k 与 Ω·sinφ 的相对偏差', value: Math.abs(r.rate / 1000 / P.precessionRate(39.9) - 1), pass: Math.abs(r.rate / 1000 / P.precessionRate(39.9) - 1) < 1e-3 });
  }

  // 7. 进动方向：北半球顺时针（方位角增大）、南半球逆时针
  {
    const pn = P.makeParams({ L: 6, lat: 39.9, k: 800, damp: 0 });
    const ps = P.makeParams({ L: 6, lat: -39.9, k: 800, damp: 0 });
    const rn = P.simulate({ p: pn, x0: 0, y0: 0.2, seconds: 90, h: H });
    const rs = P.simulate({ p: ps, x0: 0, y0: 0.2, seconds: 90, h: H });
    out.push({
      name: '北纬实测进动率（°/h，应为正 = 顺时针）',
      value: (rn.rate * 3600) / DEG,
      pass: rn.rate > 0 && Math.abs(rn.rate / P.precessionRate(39.9, 800) - 1) < 1e-3,
    });
    out.push({
      name: '南纬实测进动率（°/h，应为负 = 逆时针）',
      value: (rs.rate * 3600) / DEG,
      pass: rs.rate < 0 && Math.abs(rs.rate / P.precessionRate(-39.9, 800) - 1) < 1e-3 && Math.abs(rn.rate + rs.rate) < 1e-6,
    });
  }

  // 8. 赤道处不进动
  {
    const p = P.makeParams({ L: 6, lat: 0, k: 1000, damp: 0 });
    const r = P.simulate({ p, x0: 0.2, y0: 0.05, vx0: 0, vy0: 0.03, seconds: 120, h: H });
    out.push({ name: '赤道处实测进动率（rad/s，应为 0）', value: Math.abs(r.rate), pass: Math.abs(r.rate) < 1e-6 && r.n > 10 });
  }

  // 9. 极点处进动率 = Ω（k = 1，长时间积分）
  {
    const p = P.makeParams({ L: 1, lat: 90, k: 1, damp: 0 });
    const r = P.simulate({ p, x0: 0.2, y0: 0, seconds: 3000, h: H });
    const rel = Math.abs(r.rate / OMEGA - 1);
    out.push({ name: '极点 k = 1 实测进动率 / Ω 相对偏差', value: rel, pass: rel < 1e-3 && r.n > 500 });
  }

  // 10. RK4 与精确解（复振幅）一致
  {
    const p = P.makeParams({ L: 8, lat: 45, k: 1500, damp: 0 });
    const x0 = 0.18;
    const y0 = -0.07;
    const vx0 = 0.02;
    const vy0 = 0.11;
    const st = new Float64Array(P.N_STATE);
    P.initPendulum(st, 0, x0, y0, vx0, vy0, p);
    const n = Math.round(100 / H);
    for (let i = 0; i < n; i++) P.stepPendulum(st, 0, H, p);
    const ex = P.exactState(st[P.I_T], x0, y0, vx0, vy0, p);
    const err = Math.hypot(st[P.I_X] - ex[0], st[P.I_Y] - ex[1]);
    out.push({ name: 'RK4 与精确解 100 s 后的位置偏差（m）', value: err, pass: err < 1e-7 });
  }

  // 11. 实测周期与 T = 2π√(L/g)
  {
    const p = P.makeParams({ L: 10, lat: 39.9, k: 600, damp: 0 });
    const r = P.simulate({ p, x0: 0.2, y0: 0, seconds: 90, h: H });
    const T = P.pendulumPeriod(10);
    const rel = Math.abs(r.period / T - 1);
    out.push({ name: '实测周期与 2π√(L/g) 的相对偏差', value: rel, pass: rel < 1e-3 });
  }

  // 12. 测量器：极值点不足时不给结论；resetMeasure 后重新起算
  {
    const p = P.makeParams({ L: 10, lat: 39.9, k: 600, damp: 0 });
    const st = new Float64Array(P.N_STATE);
    P.initPendulum(st, 0, 0.2, 0, 0, 0, p);
    const m0 = P.measurePrecession(st, 0);
    for (let i = 0; i < Math.round(4 / H); i++) P.stepPendulum(st, 0, H, p);
    P.resetMeasure(st, 0);
    const m1 = P.measurePrecession(st, 0);
    for (let i = 0; i < Math.round(60 / H); i++) P.stepPendulum(st, 0, H, p);
    const m2 = P.measurePrecession(st, 0);
    out.push({
      name: '测量器状态（初始 / 重置后 / 重置并运行 60 s 的极值点数）',
      value: m2.n,
      pass: m0.n === 0 && Number.isNaN(m0.rate) && m1.n === 0 && Number.isNaN(m1.rate) && m2.n > 5 && Math.abs(m2.rate / P.precessionRate(39.9, 600) - 1) < 1e-3 && Math.abs(m2.period / P.pendulumPeriod(10) - 1) < 1e-3,
    });
  }

  return out;
}
