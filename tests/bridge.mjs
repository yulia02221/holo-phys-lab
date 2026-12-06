// 惠斯通电桥：物理内核校验（纯数值，不依赖浏览器）+ 实验模块全生命周期冒烟测试
import * as P from '../src/experiments/bridge/physics.js';

export function physicsTests() {
  const out = [];
  const add = (name, value, pass) => out.push({ name, value, pass: !!pass });
  const base = { Lw: 1.0, Rw: 10, pos: 0.5, R3: 10, Rx: 15, E: 3, r: 0.5, Rg: 100 };
  const mk = (o) => {
    const s = new Float64Array(P.S.N);
    P.initBridge(s, { ...base, ...o });
    return s;
  };
  const run = (s, p, secs) => {
    const h = 1 / 240;
    const n = Math.round(secs / h);
    for (let i = 0; i < n; i++) P.stepBridge(s, p, h);
  };

  // 1. 平衡条件
  {
    const p = { ...base, pos: P.balancePos(base) };
    const r = P.solve(p);
    add('平衡位置 I_g（A）', r.IG.toExponential(2), Math.abs(r.IG) < 1e-12);
    add('平衡位置 V_C = V_D', `${r.VC.toFixed(6)} / ${r.VD.toFixed(6)}`, Math.abs(r.VC - r.VD) < 1e-12);
    add('平衡条件 R₁·Rₓ = R₂·R₃', `${(r.R1 * p.Rx).toFixed(6)} / ${(r.R2 * p.R3).toFixed(6)}`, Math.abs(r.R1 * p.Rx - r.R2 * p.R3) < 1e-12);
    add('由平衡位置反推 Rₓ = 设定值', P.rxFromPos(p).toFixed(6), Math.abs(P.rxFromPos(p) / p.Rx - 1) < 1e-12);
  }

  // 2. 不平衡时的电流方向
  {
    const p = { ...base, pos: 0.5 };
    const r = P.solve(p);
    add('x/L = 0.5 时 I_g < 0（Rₓ > R₃ 时 V_D > V_C）', r.IG.toExponential(3), r.IG < 0);
    // 平衡时检流计无电流，两个桥臂各自成为分压器
    const pb = { ...base, pos: P.balancePos(base) };
    const rb = P.solve(pb);
    add('平衡时 V_C = V_A·R₂/(R₁+R₂)（V）', rb.VC.toFixed(5), Math.abs(rb.VC - (rb.VA * rb.R2) / (rb.R1 + rb.R2)) < 1e-9);
    add('平衡时 V_D = V_A·Rₓ/(R₃+Rₓ)（V）', rb.VD.toFixed(5), Math.abs(rb.VD - (rb.VA * pb.Rx) / (pb.R3 + pb.Rx)) < 1e-9);
  }

  // 3. 节点电流守恒（KCL）
  {
    const p = { ...base, pos: 0.42 };
    const r = P.solve(p);
    add('节点 C：I₁ = I₂ + I_g（相对偏差）', Math.abs((r.I1 - r.I2 - r.IG) / r.I1).toExponential(2), Math.abs(r.I1 - r.I2 - r.IG) < 1e-12);
    add('节点 D：I₃ + I_g = Iₓ（相对偏差）', Math.abs((r.I3 + r.IG - r.IX) / r.IX).toExponential(2), Math.abs(r.I3 + r.IG - r.IX) < 1e-12);
    add('电源电流 = I₁ + I₃（相对偏差）', Math.abs((r.ISRC - r.I1 - r.I3) / r.ISRC).toExponential(2), Math.abs(r.ISRC - r.I1 - r.I3) < 1e-9);
  }

  // 4. 平衡点与电源电压无关；电流与电压成正比
  {
    const b = P.balancePos(base);
    const r1 = P.solve({ ...base, pos: b, E: 1 });
    const r6 = P.solve({ ...base, pos: b, E: 6 });
    add('E = 1 V 与 6 V 时平衡点电流都为零', `${r1.IG.toExponential(1)} / ${r6.IG.toExponential(1)}`, Math.abs(r1.IG) < 1e-12 && Math.abs(r6.IG) < 1e-12);
    const a = P.solve({ ...base, pos: 0.5, E: 1 }).IG;
    const c = P.solve({ ...base, pos: 0.5, E: 6 }).IG;
    add('不平衡电流与 E 成正比（I(6V)/I(1V)）', (c / a).toFixed(6), Math.abs(c / a - 6) < 1e-9);
  }

  // 5. 灵敏度随电压、检流计内阻变化
  {
    const s3 = P.sensitivity({ ...base, pos: 0.5, E: 3 });
    const s6 = P.sensitivity({ ...base, pos: 0.5, E: 6 });
    add('灵敏度与 E 成正比（S(6V)/S(3V)）', (s6 / s3).toFixed(6), Math.abs(s6 / s3 - 2) < 1e-6);
    const g30 = P.solve({ ...base, pos: 0.5, Rg: 30 }).IG;
    const g300 = P.solve({ ...base, pos: 0.5, Rg: 300 }).IG;
    add('检流计内阻越小电流越大（|I_g|：30 Ω vs 300 Ω）', `${Math.abs(g30).toExponential(3)} vs ${Math.abs(g300).toExponential(3)}`, Math.abs(g30) > 1.5 * Math.abs(g300));
  }

  // 6. 检流计指针：收敛到平衡值、有限幅
  {
    const p = { ...base, pos: 0.45 };
    const s = mk({ pos: 0.45 });
    run(s, p, 4);
    const eq = Math.max(-P.TH_MAX, Math.min(P.TH_MAX, (P.solve(p).IG / P.I_FS) * P.TH_MAX));
    add('指针稳定后与平衡偏转角一致（相对偏差）', Math.abs(s[P.S.NEEDLE] / eq - 1).toExponential(2), Math.abs(s[P.S.NEEDLE] / eq - 1) < 0.01);
    let maxN = 0;
    const s2 = mk({ pos: 0.45 });
    for (let i = 0; i < 240; i++) {
      P.stepBridge(s2, p, 1 / 240);
      maxN = Math.max(maxN, Math.abs(s2[P.S.NEEDLE]));
    }
    add('指针响应有界（不超过满偏）', maxN.toFixed(4), maxN <= P.TH_MAX + 1e-9);
    const pFar = { ...base, pos: 0.05 };
    const s3 = mk({ pos: 0.05 });
    run(s3, pFar, 3);
    add('严重不平衡时指针打满（饱和在满偏角）', s3[P.S.NEEDLE].toFixed(4), Math.abs(Math.abs(s3[P.S.NEEDLE]) - P.TH_MAX) < 1e-6);
  }

  // 7. 滑线电阻分段
  {
    const p = { ...base, pos: 0.3 };
    const { R1, R2 } = P.arms(p);
    add('滑线两段电阻 R₁ = R_w·x/L，R₂ = R_w·(1 − x/L)', `${R1.toFixed(3)} / ${R2.toFixed(3)}`, Math.abs(R1 - 3) < 1e-12 && Math.abs(R2 - 7) < 1e-12);
    add('两段之和 = 滑线总电阻', (R1 + R2).toFixed(6), Math.abs(R1 + R2 - p.Rw) < 1e-12);
  }

  // 8. 长时间运行稳定
  {
    const p = { ...base, pos: 0.37 };
    const s = mk({ pos: 0.37 });
    run(s, p, 60);
    let ok = true;
    for (const v of s) if (!Number.isFinite(v)) ok = false;
    add('60 秒长时间运行无 NaN', ok, ok);
  }

  return out;
}
