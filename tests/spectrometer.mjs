// 棱镜分光计物理内核校验
import * as P from '../src/experiments/spectrometer/physics.js';

const DEG = Math.PI / 180;

export function physicsTests() {
  const out = [];
  const A60 = 60 * DEG;
  const N15 = 1.5;

  // 1. 最小偏向角公式
  {
    const dm = P.minimumDeviation(A60, N15);
    const expect = 2 * Math.asin(N15 * Math.sin(A60 / 2)) - A60;
    out.push({
      name: '最小偏向角 δ_m（60° 棱镜，n = 1.5，°）',
      value: dm / DEG,
      pass: Math.abs(dm / expect - 1) < 1e-14 && Math.abs(dm / DEG - 37.1808) < 1e-3,
    });
  }

  // 2. 由最小偏向角反推折射率
  {
    let worst = 0;
    for (const A of [30, 45, 60, 70]) {
      for (const n of [1.45, 1.5, 1.62, 1.75]) {
        const dm = P.minimumDeviation(A * DEG, n);
        if (!Number.isFinite(dm)) continue;
        worst = Math.max(worst, Math.abs(P.refractiveIndexFromMinDev(A * DEG, dm) / n - 1));
      }
    }
    out.push({ name: '由 δ_m 反推折射率 n = sin((A+δ_m)/2)/sin(A/2) 的最大相对偏差', value: worst, pass: worst < 1e-12 });
  }

  // 3. r₁ + r₂ = A
  {
    let worst = 0;
    for (const A of [30, 45, 60, 70]) {
      for (const n of [1.45, 1.5, 1.62]) {
        for (let i1 = 20; i1 <= 80; i1 += 2) {
          const ra = P.refractionAngles(A * DEG, n, i1 * DEG, {});
          worst = Math.max(worst, Math.abs(ra.r1 + ra.r2 - A * DEG));
        }
      }
    }
    out.push({ name: 'r₁ + r₂ = A 的最大偏差（rad）', value: worst, pass: worst < 1e-14 });
  }

  // 4. 对称性：最小偏向角处 i₁ = i₂，且 δ(i₁) 取最小值
  {
    const i1m = P.minimumDeviationIncidence(A60, N15);
    const ra = P.refractionAngles(A60, N15, i1m, {});
    const dm = P.minimumDeviation(A60, N15);
    let minD = Infinity;
    for (let i1 = 28; i1 <= 80; i1 += 0.02) {
      const d = P.deviation(A60, N15, i1 * DEG);
      if (Number.isFinite(d) && d < minD) minD = d;
    }
    out.push({
      name: '最小偏向角处 i₁ − i₂（rad）',
      value: Math.abs(ra.i1 - ra.i2),
      pass: Math.abs(ra.i1 - ra.i2) < 1e-12 && Math.abs(dm - minD) < 1e-6 && Math.abs(ra.delta - dm) < 1e-12,
    });
  }

  // 5. 柯西色散：n 随波长单调递减，且与标称 n_d 一致
  {
    let mono = true;
    let ndErr = 0;
    for (const g of P.GLASSES) {
      for (let l = 400; l < 700; l += 5) if (!(P.cauchy((l + 5) * 1e-9, g) < P.cauchy(l * 1e-9, g))) mono = false;
      ndErr = Math.max(ndErr, Math.abs(P.cauchy(587.56e-9, g) / g.nd - 1));
    }
    out.push({ name: '柯西公式 n(λ) 随波长单调递减，且 n_d 相对偏差', value: ndErr, pass: mono && ndErr < 1e-3 });
  }

  // 6. 角色散 dδ/dλ 与数值导数一致
  {
    let worst = 0;
    const g = P.glassById('flint');
    for (const i1 of [40, 48.6, 60]) {
      for (const lam of [450e-9, 550e-9, 650e-9]) {
        const n = P.cauchy(lam, g);
        const th = P.angularDispersion(A60, n, lam, g, i1 * DEG);
        const h = 1e-11;
        const num = (P.deviation(A60, P.cauchy(lam + h, g), i1 * DEG) - P.deviation(A60, P.cauchy(lam - h, g), i1 * DEG)) / (2 * h);
        worst = Math.max(worst, Math.abs(th / num - 1));
      }
    }
    out.push({ name: '角色散 dδ/dλ 与数值导数的最大相对偏差', value: worst, pass: worst < 1e-6 });
  }

  // 7. 最小偏向角处 dδ/dn = 2·sin(A/2)/cos i₁
  {
    let worst = 0;
    for (const A of [45, 60, 70]) {
      for (const n of [1.5, 1.62]) {
        const i1m = P.minimumDeviationIncidence(A * DEG, n);
        const k = P.dDeltaDn(A * DEG, n, i1m);
        worst = Math.max(worst, Math.abs(k / ((2 * Math.sin((A * DEG) / 2)) / Math.cos(i1m)) - 1));
      }
    }
    out.push({ name: '最小偏向角处 dδ/dn = 2·sin(A/2)/cos i₁ 的最大相对偏差', value: worst, pass: worst < 1e-12 });
  }

  // 8. 分辨本领 R = b·|dn/dλ| 与瑞利判据
  {
    const g = P.glassById('flint');
    const lam = 589.3e-9;
    const b = P.prismBase(A60);
    const R = P.resolvingPower(b, lam, g);
    const dl = P.resolutionLimit(b, lam, g);
    const expect = b * Math.abs(P.cauchyDnDlambda(lam, g));
    out.push({
      name: '分辨本领 R = b·|dn/dλ|（火石玻璃，589.3 nm，b = 62 mm）',
      value: R,
      pass: Math.abs(R / expect - 1) < 1e-12 && Math.abs(dl / (lam / R) - 1) < 1e-12 && dl < 0.6e-9,
    });
  }

  // 9. 临界角与全反射判据
  {
    const tc = P.criticalAngle(N15);
    const i1c = P.tirIncidenceLimit(A60, N15);
    const below = P.refractionAngles(A60, N15, i1c - 1 * DEG, {});
    const above = P.refractionAngles(A60, N15, i1c + 1 * DEG, {});
    out.push({
      name: '临界角 θ_c = arcsin(1/n)（n = 1.5，°）',
      value: tc / DEG,
      pass: Math.abs(tc / DEG - 41.8103) < 1e-3 && below.tir === true && above.tir === false && !Number.isFinite(below.delta) && Number.isFinite(above.delta),
    });
    out.push({
      name: '全反射入射角上限 i₁,c（60° 棱镜，n = 1.5，°）',
      value: i1c / DEG,
      pass: Math.abs(i1c / DEG - 27.92) < 0.02,
    });
  }

  // 10. 偏向角对入射角的导数在最小偏向角处为零（一阶导为零、二阶导为正 → 确为极小值）
  {
    const i1m = P.minimumDeviationIncidence(A60, N15);
    const h = 1e-4;
    const d1 = (P.deviation(A60, N15, i1m + h) - P.deviation(A60, N15, i1m - h)) / (2 * h);
    const d2 = (P.deviation(A60, N15, i1m + h) - 2 * P.minimumDeviation(A60, N15) + P.deviation(A60, N15, i1m - h)) / (h * h);
    const d1off = (P.deviation(A60, N15, i1m + 0.1) - P.deviation(A60, N15, i1m)) / 0.1;
    out.push({
      name: '最小偏向角处 dδ/di₁（数值微分）',
      value: d1,
      pass: Math.abs(d1) < 1e-7 && d2 > 0 && d1off > 1e-3,
    });
  }

  // 11. 光路可逆：δ(i₁) = δ(i₂)
  {
    const ra = P.refractionAngles(A60, N15, 50 * DEG, {});
    const d2 = P.deviation(A60, N15, ra.i2);
    out.push({ name: '光路可逆 δ(i₁) − δ(i₂)（rad）', value: Math.abs(ra.delta - d2), pass: Math.abs(ra.delta - d2) < 1e-12 });
  }

  // 12. 光路追迹：入射点/出射点落在棱镜面上，偏向角等于入射与出射方向的夹角
  {
    const tr = P.tracePrism(A60, N15, 48.6 * DEG, { face: 0.5, lenIn: 0.3, lenOut: 0.4 });
    const hA = A60 / 2;
    // 入射方向与面 1 内法线的夹角 = i₁
    const n1 = [Math.cos(hA), -Math.sin(hA)];
    const cosIn = tr.dirIn[0] * n1[0] + tr.dirIn[1] * n1[1];
    // 出射方向与面 2 外法线的夹角 = i₂
    const n2 = [Math.cos(hA), Math.sin(hA)];
    const cosOut = tr.dirOut[0] * n2[0] + tr.dirOut[1] * n2[1];
    // 入射与出射方向的夹角 = δ
    const cross = tr.dirIn[0] * tr.dirOut[1] - tr.dirIn[1] * tr.dirOut[0];
    const dot = tr.dirIn[0] * tr.dirOut[0] + tr.dirIn[1] * tr.dirOut[1];
    const ang = Math.atan2(cross, dot);
    const err = Math.max(Math.abs(Math.acos(cosIn) - 48.6 * DEG), Math.abs(Math.acos(cosOut) - tr.i2), Math.abs(Math.abs(ang) - tr.delta));
    out.push({
      name: '追迹几何：入射角、出射角与偏向角的最大偏差（rad）',
      value: err,
      pass: tr.ok && err < 1e-12 && tr.u2 > 0 && tr.u2 < 1 && Math.abs(tr.p1[0] + 0.5 * tr.side * Math.sin(hA)) < 1e-12,
    });
  }

  // 13. 谱线数据：巴尔末线与钠双线
  {
    const h = P.spectralLines('hydrogen').map((l) => l.lambda * 1e9);
    const na = P.spectralLines('sodium').map((l) => l.lambda * 1e9);
    const okH = h.length === 4 && Math.abs(h[0] - 656.3) < 1e-6 && Math.abs(h[1] - 486.1) < 1e-6 && Math.abs(h[2] - 434.0) < 1e-6 && Math.abs(h[3] - 410.2) < 1e-6;
    const okNa = na.length === 2 && Math.abs(na[0] - 589.0) < 1e-6 && Math.abs(na[1] - 589.6) < 1e-6;
    const cont = P.spectralLines('incandescent', 24);
    out.push({ name: '氢灯巴尔末线 656.3/486.1/434.0/410.2 nm 与钠双线 589.0/589.6 nm', value: h[0], pass: okH && okNa && cont.length === 24 });
  }

  // 14. 色散曲线：波长越短偏向角越大；白炽灯连续谱强度在蓝端明显下降
  {
    const smp = P.dispersedSamples('hydrogen', A60, 'crown', 48.6 * DEG, 0, { face: 0.5 });
    // 氢灯谱线按波长从大到小排列（Hα → Hδ），偏向角应随之单调增大
    let mono = true;
    for (let k = 1; k < smp.length; k++) if (!(smp[k].delta > smp[k - 1].delta)) mono = false;
    const cont = P.spectralLines('incandescent', 24);
    out.push({
      name: '氢灯四条谱线：波长越短偏向角越大（Hα 偏向角，°）',
      value: smp[0].delta / DEG,
      pass: mono && smp.every((s) => s.ok) && cont[0].intensity < 0.2 * cont[cont.length - 1].intensity,
    });
  }

  // 15. 狭缝宽度与谱线宽度：先随狭缝变窄而变窄，过窄后受衍射限制
  {
    const b = P.prismBase(A60);
    const lam = 550e-9;
    const w1 = P.lineFwhm(0.5e-3, lam, b);
    const w2 = P.lineFwhm(0.05e-3, lam, b);
    const w3 = P.lineFwhm(0.01e-3, lam, b);
    const diff = lam / b;
    out.push({
      name: '谱线角半高宽（0.5 / 0.05 / 0.01 mm 狭缝，rad）',
      value: w2,
      pass: w1 > w2 && w2 > w3 && w1 / (0.5e-3 / P.F_COLLIMATOR) > 0.99 && w3 > diff,
    });
  }

  // 16. 目镜接收强度：谱线中心达到该线强度，偏离 5 个半高宽后趋零
  {
    const smp = P.dispersedSamples('sodium', A60, 'flint', 48.6 * DEG, 0, { face: 0.5 });
    const b = P.prismBase(A60);
    const w = 0.05e-3;
    const d = smp[0].delta;
    const fwhm = P.lineFwhm(w, smp[0].lambda, b);
    const on = P.intensityAt(smp, d, w, b);
    const off = P.intensityAt(smp, d + 5 * fwhm, w, b);
    out.push({ name: '谱线中心强度与偏离 5 个半高宽处的强度之比', value: on / Math.max(1e-12, off), pass: on > 0.9 * smp[0].intensity && off < 1e-3 });
  }

  return out;
}
