// 杨氏双缝干涉物理内核校验
import * as P from '../src/experiments/doubleslit/physics.js';

const HALF = 0.02; // 探测屏半宽 (m)
const BINS = 200;
const RED = { lambda: 650e-9, d: 0.5e-3, a: 0.08e-3, L: 1.5, mark: 0, I0: 1 };
const BLUE = { ...RED, lambda: 450e-9 };
const WIDE = { ...RED, a: 0.2e-3, L: 1.0 };

/** 用随机化低差异序列抽样 N 个光子，返回直方图 */
function sample(p, N, seed = 0x9e3779b9) {
  const tab = P.buildPhotonCdf(p, HALF, 512);
  const st = new Float64Array(8);
  st[1] = 0;
  st[2] = seed;
  st[3] = 0;
  const hist = new Float64Array(BINS);
  for (let i = 0; i < N; i++) hist[P.binIndex(P.samplePhoton(tab, P.nextQuantile(st, 1, 3, 2)), HALF, BINS)]++;
  return hist;
}

export function physicsTests() {
  const out = [];
  const p = RED;

  // 1. 条纹间距公式 Δy = λL/d
  {
    const dy = P.fringeSpacing(p);
    const expect = (p.lambda * p.L) / p.d;
    out.push({ name: '条纹间距 Δy = λL/d（650 nm，d=0.5 mm，L=1.5 m，mm）', value: dy * 1e3, pass: Math.abs(dy / expect - 1) < 1e-12 && Math.abs(dy * 1e3 - 1.95) < 1e-9 });
    // 干涉因子 cos² 的极大值位置 = m·λL/d（缝极窄时包络几乎不移动峰位）
    const narrow = { ...p, a: 0.005e-3 };
    let peakErr = 0;
    for (const m of [1, 2, 3, 5, 8]) {
      const y0 = P.brightFringeY(m, p);
      let best = y0;
      let bestI = P.intensity(y0, narrow);
      for (let k = -100; k <= 100; k++) {
        const y = y0 + k * 5e-7;
        const v = P.intensity(y, narrow);
        if (v > bestI) {
          bestI = v;
          best = y;
        }
      }
      peakErr = Math.max(peakErr, Math.abs(best - y0));
    }
    out.push({ name: '强度极大值位置与 m·λL/d 的最大偏差（mm）', value: peakErr * 1e3, pass: peakErr < 2e-6 });
    // 暗纹位置不受包络影响：总强度在 (m+½)·λL/d 处严格为零
    let darkMax = 0;
    for (let m = -6; m <= 6; m++) darkMax = Math.max(darkMax, Math.abs(P.intensity(P.darkFringeY(m, p), p)));
    out.push({ name: '总强度在各级暗纹处的最大值', value: darkMax, pass: darkMax < 1e-12 });
  }

  // 2. 亮纹 / 暗纹条件
  {
    const y1 = P.brightFringeY(3, p);
    const y2 = P.darkFringeY(3, p);
    const Ib = P.intensity(y1, p);
    const Id = P.intensity(y2, p);
    const env = P.diffractionEnvelope(y1, p);
    out.push({ name: '亮纹处强度 / (4·I₀·包络)', value: Ib / (4 * env), pass: Math.abs(Ib / (4 * env) - 1) < 1e-9 });
    out.push({ name: '暗纹处强度 / (4·I₀·包络)', value: Id / (4 * env), pass: Math.abs(Id) < 1e-9 * 4 });
    // 光程差：亮纹 Δ = mλ，暗纹 Δ = (m+½)λ
    const dB = P.pathDifference(y1, p) / p.lambda;
    const dD = P.pathDifference(y2, p) / p.lambda;
    out.push({ name: '亮纹光程差 Δ/λ（应为 3）', value: dB, pass: Math.abs(dB - 3) < 1e-9 });
    out.push({ name: '暗纹光程差 Δ/λ（应为 3.5）', value: dD, pass: Math.abs(dD - 3.5) < 1e-9 });
  }

  // 3. 单缝衍射包络零点：第一暗纹 y = λL/a
  {
    const y1 = P.firstDarkFringe(p);
    const env0 = P.diffractionEnvelope(y1, p);
    const env2 = P.diffractionEnvelope(2 * y1, p);
    const envMid = P.diffractionEnvelope(0.5 * y1, p);
    out.push({ name: '单缝第一暗纹位置 λL/a（mm）', value: y1 * 1e3, pass: Math.abs(y1 / ((p.lambda * p.L) / p.a) - 1) < 1e-12 && Math.abs(y1 * 1e3 - 12.1875) < 1e-6 });
    out.push({ name: '包络在 y = λL/a 与 2λL/a 处的值', value: env0, pass: Math.abs(env0) < 1e-12 && Math.abs(env2) < 1e-12 && envMid > 0.4 });
    // 包络极大值在中央，第二极大约 0.047
    const side = P.diffractionEnvelope(1.4303 * y1, p);
    out.push({ name: '包络次极大（β ≈ 1.43π）相对值', value: side, pass: side > 0.04 && side < 0.055 });
    // 双缝总强度在包络零点处也为零
    out.push({ name: '总强度在包络零点处的值', value: P.intensity(y1, p), pass: Math.abs(P.intensity(y1, p)) < 1e-12 });
  }

  // 4. 强度积分守恒：路径标记不改变总光能
  {
    const wide = 0.2; // 积分范围 ±0.2 m（远大于衍射包络，条纹已充分分辨）
    const Ic = P.screenIntegral({ ...p, mark: 0 }, wide, 4000);
    const Ii = P.screenIntegral({ ...p, mark: 1 }, wide, 4000);
    out.push({ name: '相干与非相干总光强之比（能量守恒）', value: Ic / Ii, pass: Math.abs(Ic / Ii - 1) < 5e-3 });
    // 非相干（路径标记）总光强 = 2·I₀·λL/a（两条单缝衍射之和）；取 ±5 m 积分以压低截断误差
    const IiWide = P.screenIntegral({ ...p, mark: 1 }, 5, 4000);
    const expect = (2 * p.lambda * p.L) / p.a;
    out.push({ name: '非相干（路径标记）总光强 / (2·I₀·λL/a)', value: IiWide / expect, pass: Math.abs(IiWide / expect - 1) < 2e-3 });
    // 屏内积分：与 bin 概率归一化一致
    const tot = P.screenIntegral(p, HALF, 400);
    const P0 = P.binProbabilities(p, HALF, BINS);
    let sum = 0;
    for (let i = 0; i < BINS; i++) sum += P0[i];
    out.push({ name: 'bin 概率归一化（ΣP）', value: sum, pass: Math.abs(sum - 1) < 1e-9 && tot > 0 });
  }

  // 5. 可见度范围
  {
    const v0 = P.visibility(p);
    const v1 = P.visibility({ ...p, mark: 1 });
    const vh = P.visibility({ ...p, mark: 0.5 });
    const Imax = P.intensity(0, p);
    const Imin = P.intensity(P.darkFringeY(0, p), p);
    const vI = P.visibilityFromIntensities(Imax, Imin);
    out.push({ name: '理想双缝可见度 V（应为 1）', value: v0, pass: v0 === 1 && Math.abs(vI - 1) < 1e-9 });
    out.push({ name: '半标记时可见度 V（应为 0.5）', value: vh, pass: Math.abs(vh - 0.5) < 1e-12 });
    out.push({ name: '完全路径标记时可见度 V（应为 0）', value: v1, pass: v1 === 0 });
    // 由强度直接计算：mark = 0.5 时中央亮纹与相邻暗纹的可见度（缝极窄 → 包络在相邻条纹间几乎不变）
    const pm = { ...p, a: 0.005e-3, mark: 0.5 };
    const a = P.intensity(0, pm);
    const b = P.intensity(P.darkFringeY(0, pm), pm);
    out.push({ name: 'mark = 0.5 时由 (I_max − I_min)/(I_max + I_min) 得到的 V', value: (a - b) / (a + b), pass: Math.abs((a - b) / (a + b) - 0.5) < 1e-3 });
    // 同一包络值下的严格关系：I/env = 2·I₀·(1 + V·cos 2φ)
    const pd = P.darkFringeY(0, p);
    const vLocal = (P.intensity(0, { ...p, mark: 0.3 }) / P.diffractionEnvelope(0, p) - P.intensity(pd, { ...p, mark: 0.3 }) / P.diffractionEnvelope(pd, p)) / (P.intensity(0, { ...p, mark: 0.3 }) / P.diffractionEnvelope(0, p) + P.intensity(pd, { ...p, mark: 0.3 }) / P.diffractionEnvelope(pd, p));
    out.push({ name: 'mark = 0.3 时按包络归一化后的可见度（应为 0.7）', value: vLocal, pass: Math.abs(vLocal - 0.7) < 1e-9 });
    // 偏振片夹角 → 相干度
    const g45 = P.coherenceFromAngle(Math.PI / 4);
    const g90 = P.coherenceFromAngle(Math.PI / 2);
    out.push({ name: '偏振夹角 45° / 90° 的相干度 γ', value: g45, pass: Math.abs(g45 - Math.SQRT1_2) < 1e-12 && g90 < 1e-12 && Math.abs(P.markFromAngle(Math.PI / 2) - 1) < 1e-12 });
  }

  // 6. which-way：干涉条纹消失，总强度为两条单缝衍射之和
  {
    const pw = { ...p, mark: 1 };
    let maxDev = 0;
    for (let i = 0; i <= 400; i++) {
      const y = -HALF + (2 * HALF * i) / 400;
      const two = 2 * P.diffractionEnvelope(y, pw); // 两条单缝之和
      maxDev = Math.max(maxDev, Math.abs(P.intensity(y, pw) - two));
    }
    out.push({ name: '路径标记时强度与"两条单缝衍射之和"的最大偏差', value: maxDev, pass: maxDev < 1e-12 });
    // 相干项消失：强度与缝间距 d 无关
    const pa = { ...pw, d: 0.2e-3 };
    const pb = { ...pw, d: 0.9e-3 };
    let dd = 0;
    for (let i = 0; i <= 200; i++) {
      const y = -HALF + (2 * HALF * i) / 200;
      dd = Math.max(dd, Math.abs(P.intensity(y, pa) - P.intensity(y, pb)));
    }
    out.push({ name: '路径标记后强度与缝间距无关（最大差）', value: dd, pass: dd < 1e-12 });
  }

  // 7. 抽样直方图与理论分布的偏差（统计检验）
  {
    const N = 20000;
    const hist = sample(p, N);
    const dev = P.histogramDeviation(hist, p, HALF);
    out.push({ name: '20000 个光子直方图与理论分布的最大偏差（相对峰值）', value: dev, pass: dev < 0.02 });
    // 累积分布函数检验（Kolmogorov–Smirnov 统计量）
    const tab = P.buildPhotonCdf(p, HALF, 2048);
    const st = new Float64Array(8);
    st[2] = 20240101;
    const ys = [];
    for (let i = 0; i < 5000; i++) ys.push(P.samplePhoton(tab, P.nextQuantile(st, 1, 3, 2)));
    ys.sort((a, b) => a - b);
    let ks = 0;
    for (let i = 0; i < ys.length; i++) {
      const F = P.photonCdf(tab, ys[i]);
      ks = Math.max(ks, Math.abs(F - (i + 1) / ys.length), Math.abs(F - i / ys.length));
    }
    out.push({ name: '抽样落点的经验 CDF 与理论 CDF 的最大偏差（KS）', value: ks, pass: ks < 0.01 });
    // 抽样落在屏内的比例应为 1，且均值接近 0（对称分布）
    let sum = 0;
    for (const y of ys) sum += y;
    out.push({ name: '落点均值（对称分布应为 0，mm）', value: (sum / ys.length) * 1e3, pass: Math.abs(sum / ys.length) < 5e-5 });
  }

  // 8. 低差异序列：涨落真实但不过分大；2000 个光子即可收敛
  {
    const d2000 = [];
    const d20000 = [];
    for (let k = 0; k < 12; k++) {
      d2000.push(P.histogramDeviation(sample(p, 2000, 1000 + k * 7919), p, HALF));
      d20000.push(P.histogramDeviation(sample(p, 20000, 1000 + k * 7919), p, HALF));
    }
    const w2 = Math.max(...d2000);
    const w20 = Math.max(...d20000);
    const a2 = d2000.reduce((a, b) => a + b, 0) / d2000.length;
    const a20 = d20000.reduce((a, b) => a + b, 0) / d20000.length;
    out.push({ name: '2000 个光子的最大偏差（12 组最坏值）', value: w2, pass: w2 < 0.1 });
    out.push({ name: '20000 个光子的最大偏差（12 组最坏值）', value: w20, pass: w20 < 0.03 && a20 < a2 });
    // 纯蒙特卡洛对照：涨落更大
    const st = new Float64Array(8);
    st[2] = 424242;
    const tab = P.buildPhotonCdf(p, HALF, 512);
    const hist = new Float64Array(BINS);
    for (let i = 0; i < 20000; i++) hist[P.binIndex(P.samplePhoton(tab, P.rnd(st, 2)), HALF, BINS)]++;
    const devMC = P.histogramDeviation(hist, p, HALF);
    out.push({ name: '纯蒙特卡洛 20000 个光子的偏差（应明显大于低差异序列）', value: devMC, pass: devMC > a20 });
  }

  // 9. 快照可复现：同一状态 → 同一序列
  {
    const a = new Float64Array(8);
    const b = new Float64Array(8);
    a[1] = 0;
    a[2] = 0x1234567;
    b.set(a);
    let same = true;
    for (let i = 0; i < 5000; i++) {
      if (P.nextQuantile(a, 1, 3, 2) !== P.nextQuantile(b, 1, 3, 2)) same = false;
    }
    out.push({ name: '相同状态量给出完全相同的分位数序列', value: same ? 1 : 0, pass: same && a[1] === 5000 });
  }

  // 10. 由直方图测量条纹间距、可见度、单缝第一暗纹
  {
    const hist = sample(p, 8000, 777);
    const m = P.measureFringeSpacing(hist, HALF);
    const sp = P.fringeSpacing(p);
    const rel = m ? Math.abs(m.spacing / sp - 1) : 1;
    out.push({ name: '由直方图测得的条纹间距相对偏差', value: rel, pass: !!m && rel < 0.02 && m.r2 > 0.999 });
    const v = P.measureVisibility(hist, HALF, sp, 1.5);
    out.push({ name: '由直方图测得的可见度（理想双缝应为 1）', value: v, pass: Math.abs(v - 1) < 0.03 });
    const env = P.measureEnvelopeZero(hist, HALF);
    const y1 = P.firstDarkFringe(p);
    const relY = env ? Math.abs(env.y1 / y1 - 1) : 1;
    out.push({ name: '由直方图测得的单缝第一暗纹位置相对偏差', value: relY, pass: !!env && relY < 0.03 });
    // 路径标记后：可见度趋近 0，条纹间距不可测
    const hw = sample({ ...p, mark: 1 }, 8000, 777);
    const vw = P.measureVisibility(hw, HALF, sp, 1.5);
    const mw = P.measureFringeSpacing(hw, HALF);
    out.push({ name: '路径标记后由直方图测得的可见度（应 < 0.2）', value: vw, pass: vw < 0.2 });
    out.push({ name: '路径标记后由直方图测得的条纹间距（无条纹，应为 null 或不可信）', value: mw ? mw.spacing * 1e3 : 0, pass: !mw || Math.abs(mw.spacing / sp - 1) > 0.05 });
  }

  // 11. 宽缝：衍射包络明显；蓝光条纹更密
  {
    const hw = sample(WIDE, 6000, 31337);
    const mw = P.measureFringeSpacing(hw, HALF);
    const spW = P.fringeSpacing(WIDE);
    const relW = mw ? Math.abs(mw.spacing / spW - 1) : 1;
    const envW = P.measureEnvelopeZero(hw, HALF);
    const y1W = P.firstDarkFringe(WIDE);
    out.push({ name: '宽缝（a = 0.2 mm）实测条纹间距相对偏差', value: relW, pass: !!mw && relW < 0.03 });
    out.push({ name: '宽缝实测单缝第一暗纹相对偏差', value: envW ? Math.abs(envW.y1 / y1W - 1) : 1, pass: !!envW && Math.abs(envW.y1 / y1W - 1) < 0.05 });
    const ratio = P.fringeSpacing(RED) / P.fringeSpacing(BLUE);
    out.push({ name: '红光 / 蓝光条纹间距之比（应等于波长之比）', value: ratio, pass: Math.abs(ratio / (650 / 450) - 1) < 1e-12 });
    // 条纹间距与屏距成正比、与缝间距成反比
    const rL = P.fringeSpacing({ ...p, L: 3 }) / P.fringeSpacing(p);
    const rD = P.fringeSpacing({ ...p, d: 1e-3 }) / P.fringeSpacing(p);
    out.push({ name: '屏距 ×2 → 条纹间距 ×2；缝间距 ×2 → 条纹间距 ÷2', value: rL, pass: Math.abs(rL - 2) < 1e-12 && Math.abs(rD - 0.5) < 1e-12 });
  }

  // 12. 波长 → 颜色与弛豫
  {
    const r = P.wavelengthToRGB(650e-9, [0, 0, 0]);
    const b = P.wavelengthToRGB(450e-9, [0, 0, 0]);
    out.push({ name: '650 nm 的 RGB（应偏红）', value: r[0], pass: r[0] > 0.9 && r[2] < 0.1 });
    out.push({ name: '450 nm 的 RGB（应偏蓝）', value: b[2], pass: b[2] > 0.9 && b[0] < 0.1 });
    const v = P.relax(0, 1, 0.12, 0.12);
    out.push({ name: '一阶弛豫 relax(0 → 1, τ = h)', value: v, pass: Math.abs(v - (1 - Math.exp(-1))) < 1e-12 });
  }

  return out;
}
