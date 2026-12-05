// 回旋加速器：物理内核校验（纯数值，不依赖浏览器）
import * as P from '../src/experiments/cyclotron/physics.js';

const { S, STATUS } = P;
const TWO_PI = 2 * Math.PI;
const MEV = P.E_CHARGE_MEV;

/** 经典回旋频率 (MHz) */
const res = (sp, B) => P.resonanceMHz(sp, B) * 1e6;

/**
 * 纯磁场中转若干圈（V₀ = 0，缝隙内无电场）：返回数值角频率、轨道半径、速率偏差与轨道跨度
 * 起点取 (0, r)、速度沿 +x，正电荷的轨道圆心正好在机器轴线上。
 */
function orbit(model, v, turns = 4) {
  const s = new Float64Array(S.N_STATE);
  P.inject(model, s);
  const r = P.orbitRadius(model.m, v, model.q, model.B0, model.rel);
  s[S.X] = 0;
  s[S.Y] = r;
  s[S.VX] = v;
  s[S.VY] = 0;
  s[S.SIDE] = 1;
  const dt = model.T0 / 800;
  const steps = Math.round((turns * TWO_PI) / (model.omega0 * dt));
  let minY = Infinity;
  let maxY = -Infinity;
  let dev = 0;
  for (let i = 0; i < steps; i++) {
    P.stepIon(model, s, dt);
    minY = Math.min(minY, s[S.Y]);
    maxY = Math.max(maxY, s[S.Y]);
    dev = Math.max(dev, Math.abs(Math.hypot(s[S.VX], s[S.VY]) / v - 1));
  }
  return {
    omega: s[S.THETA] / (steps * dt),
    r: s[S.RAD],
    span: maxY - minY,
    dev,
    back: Math.hypot(s[S.X], s[S.Y] - r),
    r0: r,
  };
}

/** 纯磁场模型（V₀ = 0：缝隙内也没有电场） */
const pure = (o) => P.makeModel({ species: 0, B: 1.2, V0: 0, fRF: 1e6, R: 0.4, ...o });

export function physicsTests() {
  const out = [];

  // 1. 回旋角频率 ω_c = |q|B/m（质子 / 氘核 / α 粒子 / 电子）
  {
    let max = 0;
    for (const [sp, B] of [
      [0, 1.2],
      [1, 1.2],
      [2, 1.2],
      [3, 0.01],
    ]) {
      const m = pure({ species: sp, B });
      const v = (0.05 * m.qa * B) / m.m; // 轨道半径 5 cm
      const o = orbit(m, v);
      max = Math.max(max, Math.abs(o.omega / m.omega0 - 1));
    }
    out.push({ name: '回旋角频率 ω_c = |q|B/m 相对偏差（p/d/α/e）', value: max, pass: max < 1e-4 });
    // 频率之比等于质量之比（与 B 无关）：f_d/f_p = m_p/m_d，f_α/f_p = 2m_p/m_α
    const mp = P.SPECIES[0].m;
    const r1 = P.cyclotronFreq(P.QE, P.SPECIES[1].m, 1.2) / P.cyclotronFreq(P.QE, mp, 1.2);
    const r2 = P.cyclotronFreq(2 * P.QE, P.SPECIES[2].m, 1.2) / P.cyclotronFreq(P.QE, mp, 1.2);
    const err = Math.abs(r1 - mp / P.SPECIES[1].m) + Math.abs(r2 - (2 * mp) / P.SPECIES[2].m);
    out.push({ name: '氘核/α 与质子回旋频率比 = 质量比 误差', value: err, pass: err < 1e-12 });
  }

  // 2. 回旋半径 r = mv/(|q|B)：状态量、轨道几何跨度与"转整数圈回到原点"
  {
    const m = pure({ species: 0, B: 1.2 });
    const v = (0.05 * m.qa * 1.2) / m.m;
    const o = orbit(m, v, 8);
    const err = Math.max(Math.abs(o.r / o.r0 - 1), Math.abs(o.span / (2 * o.r0) - 1));
    out.push({ name: '回旋半径 r = mv/(qB) 相对偏差（状态量与轨道跨度）', value: err, pass: err < 1e-4 });
    out.push({ name: '转 8 圈后回到起点偏差 / r', value: o.back / o.r0, pass: o.back / o.r0 < 1e-3 });
  }

  // 3. Boris 积分在纯磁场下速率严格守恒（经典与相对论两种模式）
  {
    const m1 = pure({ species: 0, B: 1.2 });
    const v1 = (0.05 * m1.qa * 1.2) / m1.m;
    const d1 = orbit(m1, v1, 20).dev;
    const m2 = pure({ species: 3, B: 0.01, rel: true });
    const v2 = 0.3 * P.C_LIGHT;
    const d2 = orbit(m2, v2, 20).dev;
    out.push({ name: '纯磁场速率相对偏差（经典 / 相对论）', value: Math.max(d1, d2), pass: Math.max(d1, d2) < 1e-12 });
  }

  // 4. 理论引出能量 E_max = q²B²R²/(2m)，并与数值引出能量对比（偏差 < 3%）
  {
    let max = 0;
    for (const sp of [0, 1, 2]) {
      const B = 1.2;
      const m = P.makeModel({ species: sp, B, V0: 150e3, fRF: res(sp, B), R: 0.4 });
      const E = P.maxEnergy(m.q, m.m, B, 0.4);
      const formula = (m.qa * m.qa * B * B * 0.4 * 0.4) / (2 * m.m);
      max = Math.max(max, Math.abs(E / formula - 1));
      const r = P.runCycle(m, { dtPhys: 5e-11, tMax: 2e-5 });
      if (r.extracted) max = Math.max(max, Math.abs(r.E / E - 1));
      else max = 1;
    }
    out.push({ name: '引出能量与 E_max = q²B²R²/(2m) 相对偏差', value: max, pass: max < 0.03 });
  }

  // 5. 加速圈数 N = E_max/(2|q|V₀)（每圈过缝隙两次）
  {
    const B = 1.2;
    const m = P.makeModel({ species: 0, B, V0: 150e3, fRF: res(0, B), R: 0.4 });
    const N = P.turnsNeeded(m.q, m.m, B, 0.4, 150e3);
    const formula = m.Emax / (2 * m.qa * 150e3);
    const r = P.runCycle(m, { dtPhys: 5e-11, tMax: 2e-5 });
    const err = Math.max(Math.abs(N / formula - 1), Math.abs(r.turns / N - 1));
    out.push({ name: '加速圈数 N = E_max/(2qV₀) 相对偏差（公式与数值）', value: err, pass: err < 0.05 && r.extracted });
  }

  // 6. 共振时每次过缝隙能量单调增加；失谐 20% 时到不了引出半径
  {
    const B = 1.2;
    const mk = (k) => P.makeModel({ species: 0, B, V0: 150e3, fRF: k * res(0, B), R: 0.4 });
    const m1 = mk(1);
    let minGain = Infinity; // 第 2 次及以后（完整穿越缝隙）的最小增益
    let firstGain = 0; // 第 1 次只从缝隙中心走到 D 形盒边缘，约半个 qV₀
    let lastK = 0;
    let mono = true;
    const r1 = P.runCycle(m1, {
      dtPhys: 5e-11,
      tMax: 2e-5,
      onStep: (s) => {
        if (s[S.CROSS] > lastK) {
          lastK = s[S.CROSS];
          if (s[S.CROSS] === 1) firstGain = s[S.GAIN];
          else if (s[S.GAIN] < minGain) minGain = s[S.GAIN];
          if (!(s[S.KIN] > 0)) mono = false;
        }
      },
    });
    const m2 = mk(1.2);
    const r2 = P.runCycle(m2, { dtPhys: 5e-11, tMax: 2e-5 });
    out.push({
      name: '共振：单次过缝隙最小能量增益 / qV₀（且成功引出）',
      value: minGain / (m1.qa * 150e3),
      pass: r1.extracted && mono && minGain > 0.8 * m1.qa * 150e3 && firstGain > 0.3 * m1.qa * 150e3,
    });
    out.push({
      name: '失谐 20%：最大轨道半径 / 引出半径（未引出）',
      value: r2.rmax / 0.4,
      pass: !r2.extracted && r2.rmax < 0.4 && r2.cross >= 20,
    });
  }

  // 7. 相对论修正：ω_c = |q|B/(γm)
  {
    const m = pure({ species: 3, B: 0.01, rel: true });
    const v = 0.3 * P.C_LIGHT;
    const o = orbit(m, v, 6);
    const rel = Math.abs(o.omega / (m.qa * 0.01 / (P.gammaOf(v) * m.m)) - 1);
    const ratio = o.omega / m.omega0; // 应等于 1/γ
    out.push({ name: '相对论回旋频率 ω_c/γ 相对偏差', value: rel, pass: rel < 1e-4 && Math.abs(ratio - 1 / P.gammaOf(v)) < 1e-4 });
  }

  // 8. 等时性修正：磁场随半径增大，高能时周期仍为 2πm/(|q|B₀)
  {
    const m = pure({ species: 0, B: 2, rel: true, iso: true });
    const v = 0.2 * P.C_LIGHT;
    const o = orbit(m, v, 6);
    const err = Math.abs(o.omega / m.omega0 - 1);
    out.push({ name: '等时性修正后 ω_c 保持不变 相对偏差', value: err, pass: err < 1e-3 });
    // 对照：不做修正时同样速度下频率应降低到 1/γ
    const m0 = pure({ species: 0, B: 2, rel: true });
    const o0 = orbit(m0, v, 6);
    const drop = Math.abs(o0.omega / m0.omega0 - 1 / P.gammaOf(v));
    out.push({ name: '无修正时 ω_c 降到 ω₀/γ 相对偏差', value: drop, pass: drop < 1e-3 });
  }

  // 9. 相位差：共振时保持恒定，失谐时持续漂移
  {
    const B = 1.2;
    const run = (k) => {
      const m = P.makeModel({ species: 0, B, V0: 150e3, fRF: k * res(0, B), R: 0.4 });
      let max = 0;
      P.runCycle(m, {
        dtPhys: 5e-11,
        tMax: 4e-6,
        onStep: (s) => {
          max = Math.max(max, Math.abs(s[S.DPHI]));
        },
      });
      return max;
    };
    const a = run(1);
    const b = run(1.2);
    out.push({ name: '共振时 |Δφ| 最大值 (rad) / 失谐 20% 时 |Δφ| 最大值 (rad)', value: a, pass: a < 0.05 && b > 1 });
  }

  return out;
}
