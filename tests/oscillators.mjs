// 耦合振子：物理内核校验（纯数值，不依赖浏览器）
import { makeParams, step, eigen, energy, modalCoords, modalEnergy, response, qualityFactor, findPeaks, S, STATE_SIZE } from '../src/experiments/oscillators/physics.js';

const H = 1 / 2000; // 固定物理步长

function newState(x1 = 0, x2 = 0, x3 = 0) {
  const s = new Float64Array(STATE_SIZE);
  s[0] = x1;
  s[1] = x2;
  s[2] = x3;
  s[S.phi] = -Math.PI / 2; // 驱动位移从 0 起步
  return s;
}

function run(s, p, seconds, each = null) {
  const n = Math.round(seconds / H);
  for (let i = 0; i < n; i++) {
    step(s, H, p);
    if (each) each(i);
  }
}

export function physicsTests() {
  const out = [];
  const k = 20;
  const m = 0.5;
  const w0 = Math.sqrt(k / m);
  const sys = eigen(m, k);

  // 1. 无阻尼无驱动：机械能守恒（30 s）
  {
    const p = makeParams({ k, m, b: 0, drive: false });
    const s = newState(0.03, -0.02, 0.05);
    s[S.E0] = energy(s, p);
    let max = 0;
    run(s, p, 30, (i) => {
      if (i % 200 === 0) max = Math.max(max, Math.abs((energy(s, p) - s[S.E0]) / s[S.E0]));
    });
    out.push({ name: '能量相对误差（30 s）', value: max, pass: max < 1e-7 });
  }

  // 2. 简正频率与解析式 ωₙ = 2ω₀ sin(nπ/8) 一致
  {
    let max = 0;
    for (let n = 1; n <= 3; n++) {
      const exact = 2 * w0 * Math.sin((n * Math.PI) / 8);
      max = Math.max(max, Math.abs(sys.w[n - 1] - exact) / exact);
    }
    out.push({ name: '简正频率与 2ω₀sin(nπ/8) 的相对偏差', value: max, pass: max < 1e-9 });
  }

  // 3. 简正模初值下保持单模（其余模态幅值 < 1e-9）
  {
    let worst = 0;
    for (let n = 0; n < 3; n++) {
      const A = 0.04;
      const s = newState(A * sys.shape[n][0], A * sys.shape[n][1], A * sys.shape[n][2]);
      const p = makeParams({ k, m, b: 0, drive: false });
      run(s, p, 10);
      const q = modalCoords(s, sys);
      for (let j = 0; j < 3; j++) if (j !== n) worst = Math.max(worst, Math.abs(q[j]) / Math.abs(q[n]));
    }
    out.push({ name: '单模初值下其余模态的相对幅值（10 s）', value: worst, pass: worst < 1e-9 });
  }

  // 4. 拍频：两端小车初位移相同 → 振幅能量在两端小车与中间小车之间完全转移
  {
    const p = makeParams({ k, m, b: 0, drive: false });
    const A = 0.04;
    const s = newState(A, 0, A);
    const T = (2 * Math.PI) / (sys.w[2] - sys.w[0]); // 拍频周期
    const share = () => (s[0] * s[0] + s[2] * s[2]) / (s[0] * s[0] + s[1] * s[1] + s[2] * s[2]);
    let lo = 1;
    let hi = 0;
    run(s, p, T, () => {
      const v = share();
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    });
    out.push({ name: '拍频：两端小车振幅能量占比最小值', value: lo, pass: lo < 0.01 });
    out.push({ name: '拍频：一个拍频周期后占比恢复', value: hi, pass: hi > 0.99 });
  }

  // 5. 稳态受迫振幅与频率响应解析解一致（误差 < 1%）
  {
    const p = makeParams({ k, m, b: 0.5, drive: true, F0: 0.1 });
    let max = 0;
    for (const w of [0.8 * sys.w[0], sys.w[1], 1.2 * sys.w[1]]) {
      p.w = w;
      const s = newState();
      run(s, p, 30);
      const th = response(w, p);
      for (let i = 0; i < 3; i++) max = Math.max(max, Math.abs(Math.sqrt(s[S.env1 + i]) - th.amp[i]) / th.amp[i]);
    }
    out.push({ name: '稳态受迫振幅与解析响应的相对偏差', value: max, pass: max < 1e-2 });
  }

  // 6. 共振：第 1 小车振幅 = 模态参与因子 × F₀/(bω₁)，品质因数 Q = ω₁m/b
  {
    const b = 0.2;
    const F0 = 0.08;
    const p = makeParams({ k, m, b, drive: true, F0, w: sys.w[0] });
    const s = newState();
    run(s, p, 100); // 远大于弛豫时间 2m/b = 5 s
    const amp = Math.sqrt(s[S.env1]);
    const single = F0 / (b * sys.w[0]); // 单振子共振振幅
    const factor = sys.m[0] * sys.phi[0][0] * sys.phi[0][0]; // 模态参与因子 m·φ₁₁²
    const rel = Math.abs(amp / single - factor) / factor;
    const Q = qualityFactor(sys, b);
    out.push({ name: '共振振幅与 F₀/(bω₁) 之比（应等于模态参与因子 1/4）', value: amp / single, pass: rel < 1e-2 && Math.abs(Q - (sys.w[0] * m) / b) < 1e-12 });
  }

  // 7. 扫频：实测响应曲线的三个共振峰与简正频率偏差 < 3%
  //    扫频速率必须足够慢（否则响应滞后于驱动，峰位会向高频偏移），
  //    这里取 b = 0.5 N·s/m（Q ≈ 4.8）、扫频 240 s，与实验的"扫频"预设一致
  {
    const p = makeParams({ k, m, b: 0.5, drive: true, F0: 0.3, sweep: true, sweepT: 240, wStart: 0.6 * sys.w[0], wEnd: 1.3 * sys.w[2] });
    const s = newState();
    const W = [];
    const A = [];
    let last = -1;
    run(s, p, 240.5, (i) => {
      if (s[S.sweep] >= 1) return;
      const t = (i + 1) * H;
      if (t - last >= 0.05) {
        last = t;
        W.push(p.w);
        // 系统总响应幅值 √(a₁²+a₂²+a₃²)
        A.push(Math.hypot(Math.sqrt(s[S.env1]), Math.sqrt(s[S.env2]), Math.sqrt(s[S.env3])));
      }
    });
    const peaks = findPeaks(W, A, sys.w);
    const worst = Math.max(...peaks.map((pk) => (pk ? pk.rel : 1)));
    out.push({ name: '扫频实测峰位与简正频率的最大相对偏差', value: worst, pass: worst < 0.03 && W.length > 100 });
  }

  // 8. 极限：ω → 0 时响应退化为静态解 x = K⁻¹F = (3/4, 1/2, 1/4)·F₀/k
  {
    const p = makeParams({ k, m, b: 0.02, drive: true, F0: 0.1 });
    const th = response(1e-6, p);
    const exact = [0.75, 0.5, 0.25].map((c) => (c * p.F0) / k);
    let max = 0;
    for (let i = 0; i < 3; i++) max = Math.max(max, Math.abs(th.amp[i] - exact[i]) / exact[i]);
    out.push({ name: 'ω→0 静态极限：响应与 K⁻¹F 的相对偏差', value: max, pass: max < 1e-9 });
  }

  // 9. 极限：ω → ∞ 时振幅按 F₀/(mω²) 衰减；k = 0 时小车做匀速直线运动
  {
    const p = makeParams({ k, m, b: 0, drive: true, F0: 0.1 });
    const w = 400 * sys.w[2];
    const th = response(w, p);
    const rel = Math.abs(th.amp[0] - p.F0 / (m * w * w)) / (p.F0 / (m * w * w));
    const q = makeParams({ k: 0, m, b: 0, drive: false });
    const s = newState();
    s[3] = 0.2;
    run(s, q, 1);
    out.push({ name: '高频极限：|x₁| 与 F₀/(mω²) 的相对偏差', value: rel, pass: rel < 1e-3 });
    out.push({ name: 'k=0 极限：1 s 后位移（应为 0.2 m）', value: s[0], pass: Math.abs(s[0] - 0.2) < 1e-12 });
  }

  // 10. 模态能量之和等于总机械能
  {
    const p = makeParams({ k, m, b: 0, drive: false });
    const s = newState(0.03, -0.02, 0.05);
    run(s, p, 3);
    const E = modalEnergy(s, sys);
    const rel = Math.abs(E[0] + E[1] + E[2] - energy(s, p)) / energy(s, p);
    out.push({ name: '模态能量之和与总机械能的相对偏差', value: rel, pass: rel < 1e-12 });
  }

  return out;
}
