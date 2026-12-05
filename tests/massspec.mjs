// 质谱仪：物理内核校验（纯数值，不依赖浏览器）
import { QE, borisStep, uniformField } from '../src/physics/em.js';
import {
  U_KG,
  GEO,
  ION_SETS,
  makeParams,
  accelVelocity,
  analyzerRadius,
  massOverChargeFromRadius,
  halfTurnTime,
  selectorBand,
  selectorDeflection,
  SEL_L,
  SEL_DRIFT,
  SEL_LEFF2,
  resolution,
  resolutionFromRadii,
  binOf,
  NBINS,
  HIT_DET,
  HIT_WALL,
  ionOf,
  simulate,
} from '../src/experiments/massspec/physics.js';

const DT = 5e-10; // 物理步长（秒），对应仿真步长 1/4000 s × 时间流速 2 μs/s
const NE = ION_SETS[0].ions;

/** 发射一个指定速度的离子（质量、电荷固定，靠改变加速电压来改变速度） */
function runAt(p, m, q, v) {
  const U = (m * v * v) / (2 * q);
  return simulate({ ...p, U }, { m, q, v }, DT);
}

export function physicsTests() {
  const out = [];
  const p0 = makeParams({ U: 1000, anaB: 0.14, selE: 0, selB: 0, slitW: 0.002 });

  // 1. 加速电场：数值积分匀强电场，末速度应等于 √(2qU/m)
  {
    const m = NE[0].m * U_KG;
    const d = GEO.xAcc2 - GEO.xAcc1;
    const E0 = p0.U / d;
    const vTh = Math.sqrt((2 * QE * p0.U) / m);
    const T = (2 * d) / vTh; // 匀加速走完极板间距所需时间
    const n = 4000;
    const dt = T / n;
    const pos = new Float64Array(3);
    const vel = new Float64Array(3);
    const E = uniformField([E0, 0, 0]);
    for (let i = 0; i < n; i++) borisStep(QE, m, pos, vel, E, null, dt);
    const rel = Math.abs(vel[0] / vTh - 1);
    // 位置用更新后的速度推进（一阶），n 步后比解析值多走 1/n
    out.push({ name: '加速后速度 v = √(2qU/m) 相对偏差', value: rel, pass: rel < 1e-12 && Math.abs(pos[0] / d - 1) < 2 / n });
  }

  // 2. 磁分析器：数值模拟的落点 d 应等于 2r = 2√(2mU/q)/B
  {
    let max = 0;
    let allDet = true;
    for (const spec of NE) {
      const ion = ionOf(spec, p0.U);
      const r = analyzerRadius(ion.m, ion.q, p0.U, p0.anaB);
      const res = simulate(p0, ion, DT);
      if (res.event !== HIT_DET) allDet = false;
      max = Math.max(max, Math.abs(res.land / (2 * r) - 1));
    }
    out.push({ name: '落点 d = 2r = 2√(2mU/q)/B 相对偏差', value: max, pass: allDet && max < 1e-4 });
  }

  // 3. 轨道半径之比等于 √m 之比（氖 20/21/22）
  {
    const lands = NE.map((spec) => {
      const ion = ionOf(spec, p0.U);
      return simulate(p0, ion, DT).land;
    });
    let max = 0;
    for (let k = 1; k < NE.length; k++) {
      const th = Math.sqrt(NE[k].m / NE[0].m);
      max = Math.max(max, Math.abs(lands[k] / lands[0] / th - 1));
    }
    out.push({ name: '半径比 r₂/r₁ 与 √(m₂/m₁) 相对偏差', value: max, pass: max < 1e-4 });
  }

  // 4. 速度选择器：只有 v = E/B_s 的离子能穿过狭缝到达探测屏
  {
    const ion = ionOf(NE[0], p0.U);
    const v0 = ion.v;
    const Bs = 0.05;
    const p = { ...p0, selB: Bs, selE: v0 * Bs };
    const band = selectorBand(ion.m, ion.q, p.U, Bs, p.slitW);
    let ok = true;
    for (const k of [-1.5, -1.2, -0.8, -0.5, 0, 0.5, 0.8, 1.2, 1.5]) {
      const res = runAt(p, ion.m, ion.q, v0 * (1 + k * band));
      const dy = Math.abs(selectorDeflection(ion.m, ion.q, (ion.m * (v0 * (1 + k * band)) ** 2) / (2 * ion.q), p.selE, Bs));
      const shouldPass = dy < p.slitW / 2;
      if ((res.event === HIT_DET) !== shouldPass) ok = false;
    }
    out.push({ name: '选择器只放行 v ≈ E/B_s（通带内通过、带外被挡）', value: band, pass: ok });
  }

  // 5. 选择器通带边界：数值结果应与交叉场的精确解（漂移系中的圆周运动 + 出射后的匀速直线）一致
  {
    const ion = ionOf(NE[0], p0.U);
    const Bs = 0.05;
    const p = { ...p0, selB: Bs, selE: ion.v * Bs };
    const wd = (ion.q * Bs) / ion.m; // 回旋角频率
    const vd = p.selE / Bs; // E×B 漂移速度 = 被选速度
    // 二分求数值模拟的边界速度：恰能穿过狭缝的最低速度
    let lo = ion.v * 0.5;
    let hi = ion.v;
    for (let i = 0; i < 60; i++) {
      const mid = 0.5 * (lo + hi);
      if (runAt(p, ion.m, ion.q, mid).event === HIT_DET) hi = mid;
      else lo = mid;
    }
    // 精确解：在交叉场中 v_d·t + (v − v_d)·sin(ωt)/ω = L_s，出射后匀速直线走完漂移段
    let t0 = 0;
    let t1 = (3 * SEL_L) / hi;
    for (let i = 0; i < 80; i++) {
      const tm = 0.5 * (t0 + t1);
      const x = vd * tm + ((hi - vd) * Math.sin(wd * tm)) / wd;
      if (x < SEL_L) t0 = tm;
      else t1 = tm;
    }
    const th = wd * 0.5 * (t0 + t1);
    const vy1 = -(hi - vd) * Math.sin(th); // 出射时的横向速度
    const vx1 = vd + (hi - vd) * Math.cos(th);
    const dyExact = (Math.abs(hi - vd) * (1 - Math.cos(th))) / wd + (Math.abs(vy1) * SEL_DRIFT) / vx1;
    const rel = Math.abs(dyExact / (p.slitW / 2) - 1); // 边界处偏移恰为半缝宽
    // 一阶通带 Δv/v₀ = w√(2mU/q)/(B·L_eff²) 与精确边界的偏差为二阶小量
    const band = selectorBand(ion.m, ion.q, p.U, Bs, p.slitW);
    const firstOrder = Math.abs((ion.v - hi) / ion.v / band - 1);
    out.push({ name: '选择器通带边界与交叉场精确解的相对偏差', value: rel, pass: rel < 2e-3 && firstOrder < 0.1 });
  }

  // 6. 关掉选择器电场（E = 0、只留磁场）：离子全部被偏转挡掉
  {
    const ion = ionOf(NE[0], p0.U);
    const p = { ...p0, selB: 0.05, selE: 0 };
    const res = simulate(p, ion, DT);
    out.push({ name: 'E = 0 时离子被选择器磁场偏转挡掉', value: res.event, pass: res.event === HIT_WALL });
  }

  // 7. 半圆飞行时间 t = πm/(qB)
  {
    let max = 0;
    for (const spec of NE) {
      const ion = ionOf(spec, p0.U);
      const res = simulate(p0, ion, DT);
      const tHalf = res.tof - res.tAna;
      const th = halfTurnTime(ion.m, ion.q, p0.anaB);
      max = Math.max(max, Math.abs(tHalf / th - 1));
    }
    out.push({ name: '半圆飞行时间 t = πm/(qB) 相对偏差', value: max, pass: max < 1e-3 });
  }

  // 8. Boris 积分能量守恒：纯磁场中速率（动能）不变
  {
    let max = 0;
    for (const spec of NE) {
      const ion = ionOf(spec, p0.U);
      const res = simulate(p0, ion, DT);
      max = Math.max(max, res.maxDev);
    }
    out.push({ name: 'Boris 积分速率相对偏差（能量守恒）', value: max, pass: max < 1e-12 });
  }

  // 9. 由轨道半径反推质荷比 m/q = r²B²/(2U)
  {
    let max = 0;
    for (const spec of NE) {
      const ion = ionOf(spec, p0.U);
      const r = analyzerRadius(ion.m, ion.q, p0.U, p0.anaB);
      const back = massOverChargeFromRadius(r, p0.U, p0.anaB);
      max = Math.max(max, Math.abs(back / (ion.m / ion.q) - 1));
      // 由数值模拟得到的落点反推
      const res = simulate(p0, ion, DT);
      const mq = massOverChargeFromRadius(res.land / 2, p0.U, p0.anaB);
      max = Math.max(max, Math.abs(mq / (ion.m / ion.q) - 1));
    }
    out.push({ name: '由轨道半径反推 m/q 的相对偏差', value: max, pass: max < 1e-4 });
  }

  // 10. 离子速度 v ∝ 1/√m（相同加速电压下）
  {
    const v20 = accelVelocity(QE, NE[0].m * U_KG, p0.U);
    const v22 = accelVelocity(QE, NE[2].m * U_KG, p0.U);
    const rel = Math.abs(v20 / v22 / Math.sqrt(NE[2].m / NE[0].m) - 1);
    out.push({ name: '速度比 v₂₀/v₂₂ 与 √(m₂₂/m₂₀) 相对偏差', value: rel, pass: rel < 1e-12 });
  }

  // 11. 分辨率：r ∝ √m 时 R = m/Δm ≈ r/(2Δr)（差分解的偏差为二阶小量 Δm/4m）
  {
    const r1 = analyzerRadius(NE[0].m * U_KG, QE, p0.U, p0.anaB);
    const r2 = analyzerRadius(NE[1].m * U_KG, QE, p0.U, p0.anaB);
    const exact = Math.abs((r2 / r1) ** 2 / (NE[1].m / NE[0].m) - 1);
    const approx = Math.abs(resolutionFromRadii(r1, r2) / resolution(NE[0].m, NE[1].m) - 1);
    out.push({ name: '分辨率 R = m/Δm ≈ r/(2Δr)（二阶修正）', value: approx, pass: exact < 1e-12 && approx < 0.02 });
  }

  // 12. 直方图箱号：落点 d 落在 [d, d+Δ) 对应的箱内，且箱号单调、越界被钳制
  {
    const d = 2 * analyzerRadius(NE[0].m * U_KG, QE, p0.U, p0.anaB);
    const b = binOf(d);
    const lo = (b / NBINS) * GEO.lDet;
    const hi = ((b + 1) / NBINS) * GEO.lDet;
    const ok = d >= lo && d < hi && binOf(0) === 0 && binOf(GEO.lDet * 2) === NBINS - 1 && binOf(d + 0.01) >= b;
    out.push({ name: '直方图箱号与落点坐标一致', value: b, pass: ok });
  }

  return out;
}
