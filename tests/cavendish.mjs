// 卡文迪许扭秤：物理内核校验（纯数值，不依赖浏览器）
import {
  makeParams,
  refresh,
  S,
  STATE_SIZE,
  torque,
  energy,
  period,
  dampedPeriod,
  decayTime,
  equilibrium,
  invertG,
  earthMass,
  phiNear,
  step,
  measure,
  clearMeasure,
  G_GRAV,
  M_EARTH_REF,
} from '../src/experiments/cavendish/physics.js';

const H = 2e-3; // 固定物理步长（秒）

function newState(th = 0, om = 0) {
  const s = new Float64Array(STATE_SIZE);
  s[S.th] = th;
  s[S.om] = om;
  return s;
}

/** 以固定步长推进若干物理秒；each(i) 每步回调 */
function run(s, p, seconds, each = null) {
  const n = Math.round(seconds / H);
  for (let i = 0; i < n; i++) {
    step(s, H, p);
    if (each) each(i);
  }
}

/** 收集全部转折点 */
function turningPoints(s, p, seconds) {
  const out = [];
  let last = s[S.n];
  run(s, p, seconds, () => {
    if (s[S.n] !== last) {
      last = s[S.n];
      out.push({ t: s[S.tp1], th: s[S.th1] });
    }
  });
  return out;
}

export function physicsTests() {
  const out = [];
  const p = makeParams({ phi: phiNear(makeParams()) });
  const ths = equilibrium(p);
  const T0 = period(p);

  // 1. G 的反演公式自洽：用理论 T、θ_s 代回应得 G = 6.674e-11
  {
    const G = invertG(T0, ths, p);
    const rel = Math.abs(G - G_GRAV) / G_GRAV;
    out.push({ name: 'G 反演自洽：由理论 T、θ_s 代回得 G 的相对偏差', value: rel, pass: rel < 1e-9 });
  }

  // 2. 平衡偏转角 = τ_g/κ（解析解与强阻尼数值积分的稳态值一致）
  {
    const resid = Math.abs(p.kappa * ths - torque(ths, p)) / Math.abs(p.kappa * ths);
    const q = refresh({ ...p, b: (2 * p.I) / 30 }); // 衰减时间常数 30 s
    const s = newState(0, 0);
    run(s, q, 900); // 30 个时间常数，振幅衰减到 e⁻³⁰
    const rel = Math.abs(s[S.th] - ths) / Math.abs(ths);
    out.push({ name: '平衡偏转角：κθ_s = τ_g(θ_s) 的相对残差', value: resid, pass: resid < 1e-12 });
    out.push({ name: '平衡偏转角：数值稳态与解析解的相对偏差', value: rel, pass: rel < 1e-6 });
  }

  // 3. 周期 T = 2π√(I/κ)：自由扭摆（无大球）的数值周期与解析值一致
  {
    const q = refresh({ ...p, G: 0 });
    const s = newState(1e-3, 0);
    const tp = turningPoints(s, q, 4 * T0);
    const T = 2 * (tp[tp.length - 1].t - tp[tp.length - 2].t);
    const rel = Math.abs(T - period(q)) / period(q);
    out.push({ name: '周期：数值实测 T 与 2π√(I/κ) 的相对偏差', value: rel, pass: rel < 1e-4 && tp.length >= 6 });
  }

  // 4. 无阻尼机械能守恒（以振荡能量 ½κθ_s² 归一）
  {
    const q = refresh({ ...p, b: 0 });
    const s = newState(0, 0);
    const E0 = energy(s, q);
    const scale = 0.5 * q.kappa * ths * ths;
    let max = 0;
    run(s, q, 3 * T0, (i) => {
      if (i % 20 === 0) max = Math.max(max, Math.abs(energy(s, q) - E0) / scale);
    });
    out.push({ name: '无阻尼机械能相对误差（3 个周期，按 ½κθ_s² 归一）', value: max, pass: max < 1e-8 });
  }

  // 5. 引力矩几何：近位精确式、对称性、旋转不变性、小角度 cos 因子
  {
    const near = phiNear(p);
    const a = refresh({ ...p, phi: near });
    const b = refresh({ ...p, phi: -near });
    const exact = (2 * a.G * a.M * a.m * a.d) / (a.r * a.r);
    const relNear = Math.abs(torque(0, a) - exact) / exact;
    const anti = Math.abs(torque(0, b) + torque(0, a)) / exact;
    // 旋转不变：τ(θ, φ) 只依赖 α = φ − θ
    const c = refresh({ ...p, phi: near + 0.3 });
    const rot = Math.abs(torque(0.3, c) - torque(0, a)) / exact;
    // 大球转到横梁轴线上（φ = θ）时力矩为零
    const zero = Math.abs(torque(near, a)) / exact;
    // 小角度下教材近似 τ = 2GMmd·cosθ / r² 与精确几何的偏差
    const th = 1e-3;
    const text = (2 * a.G * a.M * a.m * a.d * Math.cos(th)) / (a.r * a.r);
    const relText = Math.abs(torque(th, a) - text) / exact;
    out.push({ name: '引力矩几何：近位 τ_g 与 2GMmd/r² 的相对偏差', value: relNear, pass: relNear < 1e-12 });
    out.push({ name: '引力矩几何：换边反对称 τ(−φ₀) = −τ(+φ₀)', value: anti, pass: anti < 1e-12 });
    out.push({ name: '引力矩几何：旋转不变 τ(θ,φ) = τ(0, φ−θ)', value: rot, pass: rot < 1e-12 });
    out.push({ name: '引力矩几何：大球在横梁轴线上时力矩为零', value: zero, pass: zero < 1e-12 });
    out.push({ name: '引力矩几何：小角度 cosθ 近似与精确式的相对偏差', value: relText, pass: relText < 2e-3 });
  }

  // 6. 地球质量公式 M_⊕ = g·R_⊕²/G
  {
    const M = earthMass(G_GRAV);
    const rel = Math.abs(M - M_EARTH_REF) / M_EARTH_REF;
    out.push({ name: '地球质量 M_⊕ = gR²/G 的相对偏差', value: rel, pass: rel < 5e-3 });
  }

  // 7. 阻尼衰减时间常数 τ_d = 2I/b（由相邻同向转折点的振幅比测得）
  {
    const q = refresh({ ...p, b: 1.5e-5 });
    const eq = equilibrium(q);
    const s = newState(0, 0);
    const tp = turningPoints(s, q, 5 * T0);
    const A0 = Math.abs(tp[0].th - eq);
    const A2 = Math.abs(tp[2].th - eq);
    const tau = (tp[2].t - tp[0].t) / Math.log(A0 / A2);
    const rel = Math.abs(tau - decayTime(q)) / decayTime(q);
    out.push({ name: '阻尼衰减时间常数：实测与 2I/b 的相对偏差', value: rel, pass: rel < 1e-2 && Math.abs(dampedPeriod(q) - T0) / T0 < 0.02 });
  }

  // 8. 大球换边：平衡位置由 +θ_s 变为 −θ_s（移动量 2θ_s）
  {
    const q = refresh({ ...p, phi: -phiNear(p) });
    const eq2 = equilibrium(q);
    const shift = Math.abs(eq2 - ths);
    const rel = Math.abs(shift - 2 * Math.abs(ths)) / (2 * Math.abs(ths));
    out.push({ name: '大球换边：平衡位置移动量与 2θ_s 的相对偏差', value: rel, pass: rel < 1e-9 });
  }

  // 9. 平方反比：球心距加倍，引力矩变为 1/4、偏转角随之变为 1/4
  {
    const q = refresh({ ...p, r: 2 * p.r, phi: phiNear({ ...p, r: 2 * p.r }) });
    const tauRatio = torque(0, q) / torque(0, p);
    const relTau = Math.abs(tauRatio - 0.25) / 0.25;
    const th2 = equilibrium(q);
    const rel = Math.abs(th2 / ths - 0.25) / 0.25; // 精确几何含 |Δ(θ)| 的微小修正
    out.push({ name: '平方反比：r 加倍后引力矩与 ¼ 的相对偏差', value: relTau, pass: relTau < 1e-12 });
    out.push({ name: '平方反比：r 加倍后 θ_s 与 ¼θ_s 的相对偏差', value: rel, pass: rel < 1e-3 });
  }

  // 10. 在线测量全流程：转折点 → 周期与平衡位置 → 反推 G 与地球质量
  {
    const s = newState(0, 0);
    run(s, p, 3 * T0);
    const m = measure(s, p);
    const relG = m ? Math.abs(m.G - G_GRAV) / G_GRAV : 1;
    const relT = m ? Math.abs(m.T - T0) / T0 : 1;
    const relM = m ? Math.abs(m.M_earth - M_EARTH_REF) / M_EARTH_REF : 1;
    out.push({ name: '在线测量：实测周期与 T₀ 的相对偏差', value: relT, pass: !!m && relT < 1e-3 });
    out.push({ name: '在线测量：反推 G 与 6.674e-11 的相对偏差', value: relG, pass: !!m && relG < 1e-2 });
    out.push({ name: '在线测量：地球质量与 5.97e24 kg 的相对偏差', value: relM, pass: !!m && relM < 2e-2 });
  }

  // 11. 清空测量后重新开始：clearMeasure 不破坏状态
  {
    const s = newState(0, 0);
    run(s, p, 2 * T0);
    clearMeasure(s);
    const before = measure(s, p);
    run(s, p, 2 * T0);
    const after = measure(s, p);
    out.push({ name: '清空测量后重新测得的 G 是否有限', value: after ? after.G : 0, pass: before === null && !!after && isFinite(after.G) && after.G > 0 });
  }

  return out;
}
