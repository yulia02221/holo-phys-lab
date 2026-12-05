// 衍射光栅：物理内核校验（纯数值，不依赖浏览器）+ 实验模块全生命周期冒烟测试
import * as P from '../src/experiments/grating/physics.js';
import { smoke } from './harness.mjs';

const DEG = Math.PI / 180;
const D2 = 2e-6; // 500 线/mm 的光栅常数
const LAM = 546.1e-9; // 汞灯绿线

export function physicsTests() {
  const out = [];

  // 1. 光栅方程（正入射）：θ_m = arcsin(mλ/d)，且可由衍射角反推 d
  {
    let worst = 0;
    for (const m of [1, 2, 3]) {
      const th = P.diffractionAngle(m, LAM, D2, 0);
      worst = Math.max(worst, Math.abs(th / Math.asin((m * LAM) / D2) - 1));
      worst = Math.max(worst, Math.abs(P.gratingConstantFromAngle(m, LAM, th, 0) / D2 - 1));
    }
    const th1 = P.diffractionAngle(1, LAM, D2, 0) / DEG;
    out.push({ name: '光栅方程 θ_m = arcsin(mλ/d)（m = 1,2,3）最大相对偏差', value: worst, pass: worst < 1e-14 && Math.abs(th1 - 15.8458) < 1e-3 });
  }

  // 2. 光栅方程（斜入射）：d·(sinθ_m − sinθ_i) = mλ
  {
    const ti = 15 * DEG;
    let worst = 0;
    let n = 0;
    for (const m of [1, 2, -1]) {
      const th = P.diffractionAngle(m, LAM, D2, ti);
      if (!Number.isFinite(th)) continue;
      worst = Math.max(worst, Math.abs((D2 * (Math.sin(th) - Math.sin(ti))) / (m * LAM) - 1));
      n++;
    }
    out.push({ name: '斜入射（θ_i = 15°）光栅方程的最大相对偏差', value: worst, pass: n === 3 && worst < 1e-14 });
  }

  // 3. 级次范围与不可达级次
  {
    const th4 = P.diffractionAngle(4, LAM, D2, 0);
    const rg = P.orderRange(LAM, D2, 0);
    const rgV = P.orderRange(404.7e-9, D2, 0);
    out.push({ name: '级次范围（546.1 nm：±3 级；404.7 nm：±4 级），不可达级次返回 NaN', value: rg.max, pass: !Number.isFinite(th4) && rg.min === -3 && rg.max === 3 && rgV.max === 4 && rgV.min === -4 });
  }

  // 4. 斜入射时 ±1 级不再对称
  {
    const ti = 20 * DEG;
    const p1 = P.diffractionAngle(1, LAM, D2, ti);
    const n1 = P.diffractionAngle(-1, LAM, D2, ti);
    const rg = P.orderRange(LAM, D2, ti);
    out.push({ name: '斜入射 20°：+1 级与 −1 级衍射角之和（°，正入射时应为 0）', value: (p1 + n1) / DEG, pass: Math.abs(p1 + n1) > 1e-3 && rg.max >= 1 && rg.min <= -1 && Number.isFinite(p1) && Number.isFinite(n1) });
  }

  // 5. 缺级判据：m·a/d 为非零整数
  {
    const cases = [
      [0.5, 2],
      [1 / 3, 3],
      [0.25, 4],
      [0.2, 5],
      [2 / 3, 3],
      [0.3, 10],
    ];
    let ok = true;
    for (const [f, m] of cases) {
      if (!P.isMissingOrder(m, f * D2, D2)) ok = false;
      if (P.isMissingOrder(1, f * D2, D2)) ok = false;
      if (P.isMissingOrder(0, f * D2, D2)) ok = false;
      if (P.firstMissingOrder(f * D2, D2, m) !== m) ok = false;
    }
    const env2 = P.singleSlitEnvelope(P.gratingSin(2, LAM, D2, 0), 0.5 * D2, LAM);
    const env1 = P.singleSlitEnvelope(P.gratingSin(1, LAM, D2, 0), 0.5 * D2, LAM);
    out.push({ name: '缺级判据（a/d = 1/2 → 第 2 级；1/3 → 第 3 级；1/4 → 第 4 级；1/5 → 第 5 级）', value: env2, pass: ok && env2 < 1e-24 && env1 > 0.3 });
  }

  // 6. 缺级在衍射光束中体现：a/d = 1/3 时第 3 级 env = 0
  {
    const smp = P.diffractedSamples('mercury', { d: D2, a: D2 / 3, thetaI: 0 });
    const m3 = smp.filter((x) => x.m === 3);
    const m2 = smp.filter((x) => x.m === 2);
    out.push({ name: 'a/d = 1/3 时第 3 级全部缺级（env = 0），第 2 级正常', value: m3.length ? m3[0].env : NaN, pass: m3.length > 0 && m3.every((x) => x.missing && x.env < 1e-24) && m2.length > 0 && m2.every((x) => !x.missing && x.env > 0.05) });
  }

  // 7. 主极大强度 = 单缝包络值
  {
    const a = 0.25 * D2;
    const N = 20;
    let worst = 0;
    for (const m of [0, 1, 2, 3]) {
      const th = P.diffractionAngle(m, LAM, D2, 0);
      const I = P.gratingIntensity(th, LAM, D2, a, N, 0);
      const env = P.singleSlitEnvelope((m * LAM) / D2, a, LAM);
      worst = Math.max(worst, Math.abs(I / env - 1));
    }
    const I1 = P.gratingIntensity(P.diffractionAngle(1, LAM, D2, 0), LAM, D2, a, N, 0);
    const envRef = (Math.sin(Math.PI / 4) / (Math.PI / 4)) ** 2; // (sinβ/β)²，β = π/4
    out.push({ name: '主极大强度 = 单缝包络（a/d = 1/4，第 1 级 (sinβ/β)² = 0.8106）', value: I1, pass: worst < 1e-12 && Math.abs(I1 / envRef - 1) < 1e-12 });
  }

  // 8. 强度零点：N 缝零点（Δ = λ/(N·d)）与单缝零点（Δ = λ/a）
  {
    const a = 0.25 * D2;
    const N = 20;
    const I1 = P.gratingIntensity(Math.asin(LAM / (N * D2)), LAM, D2, a, N, 0);
    const lam2 = 450e-9;
    const I2 = P.gratingIntensity(Math.asin(lam2 / a), lam2, D2, a, N, 0);
    out.push({ name: '强度零点（N 缝零点 Δ = λ/(N·d)；单缝零点 Δ = λ/a）', value: I1, pass: I1 < 1e-20 && I2 < 1e-24 && Number.isFinite(I1) && Number.isFinite(I2) });
  }

  // 9. 主极大角半宽：数值扫描第一个零点，与精确解 Δθ = asin(sinθ + λ/(N·d)) − θ 比较
  //    （physics.js 里的 principalHalfWidth 用小角近似 λ/(N·d·cosθ)，误差约 4e-4）
  {
    const N = 100;
    const th = P.diffractionAngle(1, LAM, D2, 0);
    const hw = P.principalHalfWidth(LAM, D2, N, th);
    const hwExact = Math.asin(Math.sin(th) + LAM / (N * D2)) - th;
    const Ihw = P.gratingFactor((Math.PI * D2 * Math.sin(th + hwExact)) / LAM, N);
    const Ihw2 = P.gratingFactor((Math.PI * D2 * Math.sin(th + hwExact / 2)) / LAM, N);
    let firstZero = NaN;
    const M = 20000;
    for (let k = 1; k <= M; k++) {
      const dd = (2 * hwExact * k) / M;
      if (P.gratingFactor((Math.PI * D2 * Math.sin(th + dd)) / LAM, N) < 1e-10) {
        firstZero = dd;
        break;
      }
    }
    out.push({
      name: '主极大角半宽：数值搜索第一个零点与精确解之比',
      value: firstZero / hwExact,
      pass: Math.abs(firstZero / hwExact - 1) < 1e-3 && Math.abs(hw / hwExact - 1) < 5e-3 && Ihw < 1e-20 && Ihw2 > 0.1,
    });
  }

  // 10. 色散率 dθ/dλ = m/(d·cosθ_m) 与数值导数一致
  {
    let worst = 0;
    for (const ti of [0, 15 * DEG]) {
      for (const m of [1, 2]) {
        for (const lam of [450e-9, 546.1e-9, 650e-9]) {
          if (!Number.isFinite(P.diffractionAngle(m, lam, D2, ti))) continue;
          const hs = 1e-11;
          const num = (P.diffractionAngle(m, lam + hs, D2, ti) - P.diffractionAngle(m, lam - hs, D2, ti)) / (2 * hs);
          worst = Math.max(worst, Math.abs(P.angularDispersion(m, lam, D2, ti) / num - 1));
        }
      }
    }
    const D1 = P.angularDispersion(1, LAM, D2, 0) * (180 / Math.PI) * 1e-9;
    out.push({ name: '色散率 dθ/dλ = m/(d·cosθ) 与数值导数的最大相对偏差', value: worst, pass: worst < 1e-6 && D1 > 0.029 && D1 < 0.031 });
  }

  // 11. 分辨本领 R = m·N 与瑞利判据
  {
    const N = 1000;
    const lam = 589.3e-9;
    const R = P.resolvingPower(1, N);
    const dLam = P.resolutionLimit(lam, 1, N);
    const thA = P.diffractionAngle(1, lam, D2, 0);
    const thB = P.diffractionAngle(1, lam + dLam, D2, 0);
    const sep = thB - thA;
    const hw = P.principalHalfWidth(lam, D2, N, thA);
    out.push({ name: '分辨本领 R = m·N = 1000；瑞利判据下角距离与主极大半宽之比', value: sep / hw, pass: R === 1000 && Math.abs(dLam / (lam / N) - 1) < 1e-15 && Math.abs(sep / hw - 1) < 1e-3 && P.resolvingPower(2, N) === 2000 });
  }

  // 12. 级次重叠：600 nm 的第 2 级与 400 nm 的第 3 级落在同一角度
  {
    const src = { id: 'test', label: '测试', continuous: false, lines: [{ name: 'a', lambda: 600e-9, intensity: 1 }, { name: 'b', lambda: 400e-9, intensity: 1 }] };
    const smp = P.diffractedSamples(src, { d: D2, a: 0.25 * D2, thetaI: 0 });
    const ov = P.orderOverlaps(smp, 1e-12);
    const A = smp.find((s) => s.name === 'a' && s.m === 2);
    const B = smp.find((s) => s.name === 'b' && s.m === 3);
    out.push({ name: '级次重叠：600 nm 第 2 级与 400 nm 第 3 级的角距离（rad）', value: Math.abs(A.phi - B.phi), pass: ov.length >= 1 && Math.abs(A.phi - B.phi) < 1e-12 && Math.abs(2 * 600e-9 - 3 * 400e-9) < 1e-18 && P.orderOverlaps(smp, 1e-12).every((o) => o.a.m !== o.b.m) });
  }

  // 13. 钠双线的角距离
  {
    const smp = P.diffractedSamples('sodium', { d: D2, a: 0.25 * D2, thetaI: 0 });
    const d2 = smp.find((x) => x.name === 'D₂' && x.m === 1);
    const d1 = smp.find((x) => x.name === 'D₁' && x.m === 1);
    const sep = d1.phi - d2.phi;
    const th = P.diffractionAngle(1, 589.0e-9, D2, 0);
    const ref = 0.6e-9 / (D2 * Math.cos(th));
    out.push({ name: '钠双线第 1 级角距离（°）与 m·Δλ/(d·cosθ)', value: sep / DEG, pass: Math.abs(sep / ref - 1) < 2e-3 && sep / DEG > 0.017 && sep / DEG < 0.019 });
  }

  // 14. 谱线数据：汞灯五条谱线、钠双线、可调激光、未知谱线、连续谱采样
  {
    const hg = P.sourceLines('mercury').map((l) => l.lambda * 1e9);
    const na = P.sourceLines('sodium').map((l) => l.lambda * 1e9);
    const la = P.sourceLines('laser', 532e-9);
    const un = P.sourceLines('unknown');
    const wh = P.sourceLines('white', 0, 24);
    const okHg = hg.length === 5 && [404.7, 435.8, 546.1, 577.0, 579.1].every((v, i) => Math.abs(hg[i] - v) < 1e-9);
    const okNa = na.length === 2 && Math.abs(na[0] - 589.0) < 1e-9 && Math.abs(na[1] - 589.6) < 1e-9;
    out.push({ name: '汞灯 404.7/435.8/546.1/577.0/579.1 nm 与钠双线 589.0/589.6 nm', value: hg[2], pass: okHg && okNa && la.length === 1 && Math.abs(la[0].lambda - 532e-9) < 1e-18 && un.length === 1 && P.sourceById('unknown').hidden === true && wh.length === 24 });
  }

  // 15. 连续谱：蓝端明显比绿端暗，红端比蓝端亮（2800 K 黑体）
  {
    const iB = P.continuumIntensity(420e-9);
    const iG = P.continuumIntensity(555e-9);
    const iR = P.continuumIntensity(680e-9);
    out.push({ name: '白炽灯连续谱：I(420 nm)/I(555 nm)', value: iB, pass: Math.abs(iG - 1) < 1e-12 && iB < 0.4 && iR > iB && iR > 1 });
  }

  // 16. 波长 → RGB
  {
    const g = P.wavelengthToRGB(546.1e-9, [0, 0, 0]);
    const r = P.wavelengthToRGB(650e-9, [0, 0, 0]);
    const b = P.wavelengthToRGB(435.8e-9, [0, 0, 0]);
    const ok = g[1] > 0.9 && g[1] >= g[0] && g[1] >= g[2] && r[0] > 0.9 && r[1] < 0.1 && b[2] > 0.9 && b[0] < 0.2;
    out.push({ name: '波长 → RGB（546 nm 绿、650 nm 红、436 nm 蓝）', value: g[1], pass: ok && [g, r, b].every((c) => c.every((v) => v >= 0 && v <= 1)) });
  }

  // 17. 一阶弛豫：与解析解一致（数值积分稳定）
  {
    const Uinf = 1.0;
    const tau = 0.2;
    const h = 1 / 240;
    const n = 240;
    let U = 0;
    for (let i = 0; i < n; i++) U = P.relax(U, Uinf, tau, h);
    const exact = Uinf * (1 - Math.exp((-n * h) / tau));
    out.push({ name: '一阶弛豫（机械转动）与解析解的相对偏差', value: Math.abs(U / exact - 1), pass: Math.abs(U / exact - 1) < 1e-12 });
  }

  // 18. 目镜接收强度：谱线中心 ≈ 强度 × 包络；偏离 0.5° 后趋零
  {
    const smp = P.diffractedSamples('mercury', { d: D2, a: 0.25 * D2, thetaI: 0 });
    const s = smp.find((x) => x.name === 'e' && x.m === 1);
    const on = P.intensityAt(smp, s.phi, 0.05e-3, D2, 1500);
    const off = P.intensityAt(smp, s.phi + 0.5 * DEG, 0.05e-3, D2, 1500);
    out.push({ name: '目镜接收强度：谱线中心 / (强度 × 包络)', value: on / (s.intensity * s.env), pass: Math.abs(on / (s.intensity * s.env) - 1) < 1e-6 && off < 1e-6 });
  }

  // 19. 大 N 时数值稳定：主极大处 I/I₀ = 包络，未归一化 I = I₀·N²·包络
  {
    const N = 6000;
    const a = 0.25 * D2;
    const th = P.diffractionAngle(1, LAM, D2, 0);
    const I = P.gratingIntensity(th, LAM, D2, a, N, 0);
    const raw = P.gratingIntensityRaw(th, LAM, D2, a, N, 0);
    const env = P.singleSlitEnvelope(LAM / D2, a, LAM);
    out.push({ name: '大 N（6000）主极大处数值稳定：I/(I₀·N²·包络)', value: raw / (N * N * env), pass: Number.isFinite(I) && Math.abs(I / env - 1) < 1e-12 && Math.abs(raw / (N * N * env) - 1) < 1e-12 });
  }

  // 20. 游标读数量化（0.01°）后反推 d 与 λ
  {
    const q = 0.01 * DEG;
    const th = P.diffractionAngle(1, LAM, D2, 0);
    const rd = P.quantize(th, q);
    const d = P.gratingConstantFromAngle(1, LAM, rd, 0);
    const lam = P.wavelengthFromAngle(1, D2, rd, 0);
    out.push({ name: '游标读数量化（0.01°）后反推 d 的相对偏差', value: Math.abs(d / D2 - 1), pass: Math.abs(rd - th) <= q / 2 + 1e-12 && Math.abs(d / D2 - 1) < 1e-3 && Math.abs(lam / LAM - 1) < 1e-3 });
  }

  return out;
}

// ============================================================================
// 实验模块全生命周期冒烟测试（构建 → 预设 → 参数扫描 → 动作 → 任务 → 快照 → 释放）
// ============================================================================
export async function smokeTest() {
  const { create } = await import('../src/experiments/grating/index.js');
  return smoke(create, { seconds: 2 });
}

const isEntry = /grating\.mjs$/.test(String(process.argv[1] || '').replace(/\\/g, '/'));
const { exp } = await smokeTest();
if (isEntry) {
  console.log(`✔ 冒烟测试通过：${exp.presets.length} 预设 / ${exp.tasks.length} 任务 / ${exp.graphs.length} 图像 / ${exp.paramDefs.length} 参数 / ${exp.knowledge.length} 知识卡 / ${exp.extensions.length} 举一反三 / ${exp.tips.length} 提示 / ${exp.actions.length} 动作 / 读数 ${exp.readouts().length} 项 / 状态量 ${exp.state.length}`);
}
