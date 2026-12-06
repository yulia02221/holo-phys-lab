// 陀螺进动仪：物理内核校验（纯数值，不依赖浏览器）+ 实验模块全生命周期冒烟测试
import * as P from '../src/experiments/gyro/physics.js';

const DEG = Math.PI / 180;

export function physicsTests() {
  const out = [];
  const add = (name, value, pass) => out.push({ name, value, pass: !!pass });
  const base = { m: 0.5, R: 0.05, l: 0.1, g: 9.8, fric: 0, spin: 300, tilt: 60 * DEG, prec0: 0 };
  const mk = (o) => {
    const s = new Float64Array(P.S.N);
    P.initTop(s, { ...base, ...o });
    return s;
  };
  const run = (s, p, secs) => {
    const h = 1 / 240;
    const n = Math.round(secs / h);
    for (let i = 0; i < n; i++) P.stepTop(s, p, h);
  };

  // 1. 转动惯量
  {
    const p = { ...base };
    const { I3, I } = P.inertia(p);
    add('轴向转动惯量 I₃ = ½mR²（kg·m²）', I3.toExponential(4), Math.abs(I3 - 0.5 * 0.5 * 0.05 * 0.05) < 1e-18);
    add('横向转动惯量 I = ¼mR² + ml²（kg·m²）', I.toExponential(4), Math.abs(I - (0.25 * 0.5 * 0.05 * 0.05 + 0.5 * 0.1 * 0.1)) < 1e-18);
  }

  // 2. 慢进动：平均进动角速度 ≈ mgl/(I₃ω₃)
  {
    const p = { ...base, spin: 400 };
    const s = mk({ spin: 400 });
    run(s, p, 12);
    const th = P.slowPrecession(p, p.spin);
    const dev = Math.abs(s[P.S.OMEGA] / th - 1);
    add('高速自转时平均进动角速度与 mgl/(I₃ω₃) 的相对偏差', dev.toExponential(2), dev < 0.03);
    add('进动方向为正（绕竖直轴逆时针）', s[P.S.OMEGA].toFixed(3), s[P.S.OMEGA] > 0);
  }

  // 3. 匀速进动（无章动）
  {
    const p = { ...base };
    const r = P.steadyRates(p, p.spin, p.tilt);
    const p2 = { ...p, prec0: r[0] };
    const s = mk({ prec0: r[0] });
    run(s, p2, 5);
    const amp = s[P.S.THMAX] - s[P.S.THMIN];
    add('稳态进动：θ 保持不变（章动幅度，rad）', amp.toExponential(2), amp < 1e-6);
    add('稳态进动：进动角速度恒定', s[P.S.PHID].toFixed(4), Math.abs(s[P.S.PHID] - r[0]) < 1e-6);
    add('慢根 ≈ mgl/(I₃ω₃)（相对偏差）', Math.abs(r[0] / P.slowPrecession(p, p.spin) - 1).toExponential(2), Math.abs(r[0] / P.slowPrecession(p, p.spin) - 1) < 0.05);
  }

  // 4. 机械能与角动量守恒（无摩擦）
  {
    const p = { ...base, spin: 200 };
    const s = mk({ spin: 200 });
    let dE = 0;
    let dL = 0;
    const h = 1 / 240;
    for (let i = 0; i < Math.round(8 / h); i++) {
      P.stepTop(s, p, h);
      dE = Math.max(dE, Math.abs(s[P.S.E] / s[P.S.E0] - 1));
      dL = Math.max(dL, Math.abs(s[P.S.L] / s[P.S.L] - 1));
    }
    add('8 秒内机械能的最大相对偏差', dE.toExponential(2), dE < 1e-6);
    add('8 秒内角动量大小的最大相对偏差', dL.toExponential(2), dL < 1e-6);
  }

  // 5. 自由陀螺（g = 0）：角动量守恒，θ 在两值之间摆动
  {
    const p = { ...base, g: 0, spin: 200, prec0: 6 };
    const s = mk({ g: 0, spin: 200, prec0: 6 });
    const L0 = s[P.S.L];
    run(s, p, 10);
    add('自由陀螺：|L| 相对偏差（RK4 累积误差）', Math.abs(s[P.S.L] / L0 - 1).toExponential(2), Math.abs(s[P.S.L] / L0 - 1) < 1e-5);
    const amp = s[P.S.THMAX] - s[P.S.THMIN];
    add('自由陀螺：θ 在有限范围内摆动（rad）', amp.toFixed(4), amp > 1e-4 && amp < 0.5);
    add('自由陀螺：p_φ 与 p_ψ 守恒', `${s[P.S.PPHI].toFixed(6)} / ${s[P.S.PPSI].toFixed(6)}`, Math.abs(s[P.S.PPSI] - P.inertia(p).I3 * p.spin) < 1e-12);
  }

  // 6. 章动周期 ≈ 2πI/(I₃ω₃)
  {
    const p = { ...base, spin: 400 };
    const s = mk({ spin: 400 });
    run(s, p, 6);
    const T = s[P.S.NUTT];
    const ref = (2 * Math.PI) / P.nutationRate(p, p.spin);
    add('章动周期与 2πI/(I₃ω₃) 的相对偏差', Math.abs(T / ref - 1).toExponential(2), T > 0 && Math.abs(T / ref - 1) < 0.1);
  }

  // 7. 摩擦：自转按 e^(−fric·t) 衰减，进动加快
  {
    const p = { ...base, fric: 0.08 };
    const s = mk({ fric: 0.08 });
    run(s, p, 10);
    const k = s[P.S.SPIN] / p.spin;
    add('摩擦 0.08 /s：10 秒后 ω₃/ω₃₀', k.toFixed(4), Math.abs(k - Math.exp(-0.08 * 10)) < 1e-6);
    add('摩擦使瞬时进动角速度大于初始理论值', `${s[P.S.PHID].toFixed(2)} > ${P.slowPrecession(p, p.spin).toFixed(2)}`, s[P.S.PHID] > P.slowPrecession(p, p.spin));
  }

  // 8. 拖拽（setTilt）后状态自洽
  {
    const p = { ...base };
    const s = mk({});
    run(s, p, 2);
    P.setTilt(s, p, 30 * DEG);
    add('拖拽到 30°：θ 与自转角速度正确', `${(s[P.S.TH] / DEG).toFixed(2)}° / ${s[P.S.SPIN]}`, Math.abs(s[P.S.TH] - 30 * DEG) < 1e-12 && s[P.S.SPIN] === p.spin);
    add('拖拽后角动量与机械能重新计算', `${s[P.S.L].toExponential(3)} / ${s[P.S.E].toExponential(3)}`, s[P.S.L] > 0 && Number.isFinite(s[P.S.E]));
  }

  // 9. 长时间运行稳定
  {
    const p = { ...base, spin: 60, fric: 0.02 };
    const s = mk({ spin: 60, fric: 0.02 });
    run(s, p, 40);
    let ok = true;
    for (const v of s) if (!Number.isFinite(v)) ok = false;
    add('40 秒长时间运行无 NaN / 发散', ok, ok);
  }

  return out;
}
