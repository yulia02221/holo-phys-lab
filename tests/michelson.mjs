// 迈克尔逊干涉仪：物理内核校验（纯数值，不依赖浏览器）
import * as P from '../src/experiments/michelson/physics.js';

const LAM = P.LAMBDA_HENE; // 632.8 nm
const F = 0.3; // 观察透镜焦距 (m)
const HALF = 0.03; // 屏半宽 (m)

/** 构造一组屏上参数 */
const mk = (o = {}) => ({ d: 0, n: 1, L: 0, alpha: 0, lambda: LAM, f: F, V: 1, I0: 1, ...o });

export function physicsTests() {
  const out = [];

  // 1. 条纹移动数 N = 2d/λ 与波长反演
  {
    const d = 0.5e-3;
    const N = P.fringeCount(d, LAM);
    const lam = P.wavelengthFromCount(N, d);
    out.push({
      name: '条纹移动数 N = 2d/λ（d = 0.5 mm）',
      value: N,
      pass: Math.abs(N - (2 * d) / LAM) < 1e-9 && Math.abs(lam / LAM - 1) < 1e-12 && Math.abs(N - 1580.278) < 1e-3,
    });
  }

  // 2. 亮暗纹条件：Δ = mλ 为亮纹，Δ = (m + ½)λ 为暗纹；等振幅时 I = I₀·cos²(πΔ/λ)
  {
    let worst = 0;
    let bright = 0;
    let dark = 0;
    for (const m of [0, 1, 2, 17, 316, 1580]) {
      const Ib = P.intensity(m * LAM, LAM, 1, 1);
      const Id = P.intensity((m + 0.5) * LAM, LAM, 1, 1);
      bright = Math.max(bright, Math.abs(Ib - 1));
      dark = Math.max(dark, Math.abs(Id));
      const ref = Math.cos((Math.PI * m * LAM) / LAM) ** 2;
      worst = Math.max(worst, Math.abs(Ib / ref - 1));
    }
    out.push({ name: '亮纹 Δ = mλ 处强度偏离 I₀ 的最大值', value: bright, pass: bright < 1e-9 && worst < 1e-9 && dark < 1e-9 });
  }

  // 3. 可见度范围与定义：V = 2√(I₁I₂)/(I₁+I₂)，且 (I_max − I_min)/(I_max + I_min) = V
  {
    const V = P.visibility(1, 0.25);
    const Imax = P.intensity(0, LAM, V, 1);
    const Imin = P.intensity(LAM / 2, LAM, V, 1);
    const v2 = (Imax - Imin) / (Imax + Imin);
    out.push({
      name: '可见度 V(I₁=1, I₂=0.25)（应≈0.8）',
      value: V,
      pass: Math.abs(V - 0.8) < 1e-12 && Math.abs(v2 - V) < 1e-12 && P.visibility(1, 1) === 1 && P.visibility(1, 0) === 0 && V <= 1,
    });
  }

  // 4. 分束比与吸收：装补偿板时 V = 1；未装时 V = 2t/(1 + t²)，t = 1 − A
  {
    const [a, b] = P.beamIntensities({ R: 0.5, A: 0.3, k1: 3, k2: 1 });
    const t = 0.7;
    const V = P.visibility(a, b);
    const Vref = (2 * t) / (1 + t * t);
    const Vcomp = P.splitterVisibility({ R: 0.5, A: 0.3, k1: 3, k2: 3 });
    const I0 = P.peakIntensity(a, b);
    out.push({
      name: '未装补偿板时可见度 V = 2t/(1+t²)（A = 0.3）',
      value: V,
      pass: Math.abs(V / Vref - 1) < 1e-12 && Math.abs(Vcomp - 1) < 1e-12 && I0 > 0 && Math.abs(a / b - t * t) < 1e-12,
    });
  }

  // 5. 等倾环：r_m = f·tanθ_m 处为亮纹；第一亮环半径；屏内亮环数与剖面极大值个数一致
  {
    const d = 0.5e-3;
    const p = mk({ d });
    const mHi = Math.floor((2 * d) / LAM);
    const r = P.ringRadius(mHi, d, LAM, F);
    const Ib = P.screenIntensity(r, 0, p);
    const r1 = P.firstRingRadius(d, LAM, F);
    const n = 4000;
    const radii = new Float64Array(n + 1);
    for (let i = 0; i <= n; i++) radii[i] = (HALF * i) / n;
    const prof = P.radialProfile(radii, p);
    const cnt = P.countMaxima(prof);
    const rings = P.ringCount(d, LAM, F, HALF);
    out.push({
      name: '第 m 级亮环半径 r_m = f·tanθ_m（mm）',
      value: r * 1e3,
      pass: Math.abs(Ib - 1) < 1e-6 && Math.abs(r1 / r - 1) < 1e-12 && cnt === rings && rings === 8,
    });
  }

  // 6. 折射率反演：N = 2(n − 1)L/λ → n = 1 + Nλ/(2L)
  {
    const L = 0.1;
    const n = 1.0003;
    const N = (2 * (n - 1) * L) / LAM;
    const nb = P.refractiveIndexFromCount(N, LAM, L);
    // 中心强度随 n 的变化：折射率改变 Δn 时相位改变 2π·2Δn·L/λ；取 Δn = 1.5λ/(2L) → 相位差 3π → 强度互补
    const p0 = mk({ d: 0.2e-3, n: 1, L });
    const p1 = mk({ d: 0.2e-3, n: 1 + (1.5 * LAM) / (2 * L), L });
    const i0 = P.intensity(P.screenDelta(0, 0, p0), LAM, 1, 1);
    const i1 = P.intensity(P.screenDelta(0, 0, p1), LAM, 1, 1);
    out.push({
      name: '气体室条纹移动数 N = 2(n−1)L/λ（n = 1.0003, L = 100 mm）',
      value: N,
      pass: Math.abs(nb / n - 1) < 1e-12 && Math.abs(N - 94.816) < 1e-2 && Math.abs(i0 + i1 - 1) < 1e-9,
    });
  }

  // 7. 强度分布的周期性（Δ → Δ + λ 不变）与对称性（α = 0 时圆对称、镜面对称）
  {
    const p = mk({ d: 0.4e-3, n: 1.0002, L: 0.08 });
    let per = 0;
    let sym = 0;
    for (let i = 0; i <= 40; i++) {
      const x = -HALF + (2 * HALF * i) / 40;
      for (let j = 0; j <= 40; j++) {
        const y = -HALF + (2 * HALF * j) / 40;
        const I = P.screenIntensity(x, y, p);
        per = Math.max(per, Math.abs(P.intensity(P.screenDelta(x, y, p) + LAM, LAM, 1, 1) - I));
        sym = Math.max(
          sym,
          Math.abs(P.screenIntensity(-x, y, p) - I),
          Math.abs(P.screenIntensity(x, -y, p) - I),
          Math.abs(P.screenIntensity(y, x, p) - I)
        );
      }
    }
    out.push({ name: '强度分布周期性（Δ+λ）与圆对称性的最大偏差', value: Math.max(per, sym), pass: Math.max(per, sym) < 1e-9 });
  }

  // 8. cos² 曲线与条纹移动数一致：I(d + λ/4) = I₀ − I(d)；[d₀, d₀+Δd] 内的极大值个数 = 2Δd/λ
  {
    const d0 = 0.31e-3;
    const dd = 5 * LAM;
    let comp = 0;
    let cnt = 0;
    const N = 40000;
    let prev = P.intensity(2 * d0, LAM, 1, 1);
    let prev2 = NaN;
    for (let i = 1; i <= N; i++) {
      const d = d0 + (dd * i) / N;
      const I = P.intensity(2 * d, LAM, 1, 1);
      if (prev > prev2 && prev >= I) cnt++;
      comp = Math.max(comp, Math.abs(P.intensity(2 * (d + LAM / 4), LAM, 1, 1) - (1 - I)));
      prev2 = prev;
      prev = I;
    }
    out.push({
      name: '中心强度 cos² 曲线：Δd = 5λ 内的极大值个数（应为 10）',
      value: cnt,
      pass: cnt === 10 && comp < 1e-9 && Math.abs(P.fringeCount(dd, LAM) - 10) < 1e-9,
    });
  }

  // 9. 等厚直条纹：Δ(x) = 2d + 2αx，条纹间距 λ/(2α)，沿 y 方向强度不变
  {
    const alpha = 60e-6;
    const p = mk({ d: 0, alpha });
    const sp = P.wedgeFringeSpacing(alpha, LAM);
    const x = 0.004;
    const I0 = P.screenIntensity(x, 0, p);
    const I1 = P.screenIntensity(x + sp, 0, p);
    const st = P.straightness(p, HALF, 16);
    let along = 0;
    for (let j = 0; j <= 16; j++) along = Math.max(along, Math.abs(P.screenIntensity(x, -HALF + (2 * HALF * j) / 16, p) - I0));
    out.push({
      name: '等厚条纹间距 λ/(2α)（α = 60 μrad，mm）',
      value: sp * 1e3,
      pass: Math.abs(sp - LAM / (2 * alpha)) < 1e-12 && Math.abs(I1 - I0) < 1e-9 && st < 1e-9 && along < 1e-12,
    });
  }

  // 10. 着色器相位重构：phase0 + K(cosθ − 1) + wedge·x ≡ 2π·Δ_eff/λ (mod 2π)
  {
    const p = mk({ d: 1.2e-3, n: 1.02, L: 0.12, alpha: 80e-6 });
    const sh = P.shaderParams(p);
    let worst = 0;
    for (let i = 0; i <= 24; i++) {
      const x = -HALF + (2 * HALF * i) / 24;
      for (let j = 0; j <= 24; j++) {
        const y = -HALF + (2 * HALF * j) / 24;
        const cosT = 1 / Math.sqrt(1 + (x * x + y * y) / (F * F));
        const ph = sh.phase0 + sh.K * (cosT - 1) + sh.wedge * x;
        const ref = (2 * Math.PI * P.screenDelta(x, y, p)) / LAM;
        let diff = (ph - ref) % (2 * Math.PI);
        if (diff > Math.PI) diff -= 2 * Math.PI;
        if (diff < -Math.PI) diff += 2 * Math.PI;
        worst = Math.max(worst, Math.abs(diff));
      }
    }
    out.push({ name: '着色器相位与精确相位之差的最大值（rad）', value: worst, pass: worst < 1e-9 && sh.phase0 >= 0 && sh.phase0 < 2 * Math.PI });
  }

  // 11. 精细度：两束光干涉的条纹半高宽为间距的一半 → F = 2
  {
    const half1 = P.intensity(LAM / 4, LAM, 1, 1); // 亮纹峰值的一半
    const half2 = P.intensity(-LAM / 4, LAM, 1, 1);
    const fwhm = LAM / 2;
    const F = LAM / fwhm;
    out.push({
      name: '两束光干涉精细度 F = 间距/半高宽（cos² 条纹）',
      value: F,
      pass: Math.abs(half1 - 0.5) < 1e-12 && Math.abs(half2 - 0.5) < 1e-12 && Math.abs(F - P.FINESSE_TWO_BEAM) < 1e-12 && Math.abs(P.finesse(0.5) - 4.4429) < 1e-3,
    });
  }

  // 12. 波长 → 颜色：632.8 nm 为红光，532 nm 为绿光
  {
    const r = P.wavelengthToRGB(LAM, [0, 0, 0]);
    const g = P.wavelengthToRGB(532e-9, [0, 0, 0]);
    out.push({
      name: 'He-Ne 激光（632.8 nm）的 R 分量',
      value: r[0],
      pass: r[0] > 0.9 && r[2] < 0.1 && g[1] > 0.9 && g[0] < 0.5 && r[1] > 0 && r[1] < 0.4,
    });
  }

  return out;
}
