// 牛顿环：物理内核校验（纯数值，不依赖浏览器）
import * as P from '../src/experiments/newtonrings/physics.js';

const LAM = P.LAMBDA_NA; // 589.3 nm
const R0 = 1.0; // 透镜曲率半径 (m)
const HALF = 3e-3; // 视野半宽 (m)

/** 构造一组薄膜参数 */
const mk = (o = {}) => ({ t0: 0, kappa: 1 / R0, alpha: 0, n: 1, lambda: LAM, V: 1, I0: 1, R: R0, ...o });

export function physicsTests() {
  const out = [];

  // 1. 暗环 / 亮环条件：2nt = mλ 处反射光强为零，2nt = (m + ½)λ 处为 I₀；透射光与之互补
  {
    let dark = 0;
    let bright = 0;
    let comp = 0;
    for (let m = 0; m <= 24; m++) {
      const tD = (m * LAM) / 2; // 2nt = mλ
      const tB = ((m + 0.5) * LAM) / 2;
      dark = Math.max(dark, Math.abs(P.reflectedIntensity(tD, 1, LAM, 1, 1)));
      bright = Math.max(bright, Math.abs(P.reflectedIntensity(tB, 1, LAM, 1, 1) - 1));
      comp = Math.max(comp, Math.abs(P.transmittedIntensity(tD, 1, LAM, 1, 1) - 1));
      comp = Math.max(comp, Math.abs(P.reflectedIntensity(tD, 1, LAM, 1, 1) + P.transmittedIntensity(tD, 1, LAM, 1, 1) - 1));
    }
    // 与 I₀·sin²(2πnt/λ) 的定义式逐点比对
    const tq = 0.37 * LAM;
    const ref = Math.sin((2 * Math.PI * 1 * tq) / LAM) ** 2;
    const exact = Math.abs(P.reflectedIntensity(tq, 1, LAM, 1, 1) / ref - 1);
    out.push({
      name: '暗环条件 2nt = mλ 处反射光强偏离 0 的最大值',
      value: dark,
      pass: dark < 1e-12 && bright < 1e-12 && comp < 1e-12 && exact < 1e-12,
    });
  }

  // 2. 暗环半径公式 r_m = √(mλR/n)，且 r_m² ∝ m（过原点的直线）
  {
    let worst = 0;
    let lin = 0;
    const k0 = P.ringRadius(1, LAM, R0, 1) ** 2;
    for (let m = 1; m <= 40; m++) {
      const r = P.ringRadius(m, LAM, R0, 1);
      worst = Math.max(worst, Math.abs(r / Math.sqrt((m * LAM * R0) / 1) - 1));
      lin = Math.max(lin, Math.abs(r * r / (m * k0) - 1));
    }
    const r1 = P.ringRadius(1, LAM, R0, 1);
    out.push({
      name: '第 1 级暗环半径 r₁ = √(λR/n)（mm）',
      value: r1 * 1e3,
      pass: worst < 1e-12 && lin < 1e-12 && Math.abs(r1 * 1e3 - 0.767658) < 1e-4,
    });
  }

  // 3. r_m ∝ 1/√n：水膜、油膜下同级暗环半径按 1/√n 收缩
  {
    const rAir = P.ringRadius(8, LAM, R0, 1);
    const rWater = P.ringRadius(8, LAM, R0, 1.33);
    const rOil = P.ringRadius(8, LAM, R0, 1.47);
    const dW = Math.abs(rWater / rAir - 1 / Math.sqrt(1.33));
    const dO = Math.abs(rOil / rAir - 1 / Math.sqrt(1.47));
    out.push({
      name: 'r_m ∝ 1/√n 的最大相对偏差（水、油）',
      value: Math.max(dW, dO),
      pass: Math.max(dW, dO) < 1e-12 && rOil < rWater && rWater < rAir,
    });
  }

  // 4. 强度的周期性：t → t + λ/(2n) 时强度不变；反射 + 透射 = 2I₀/(1+V)
  {
    const p = mk({ t0: 0.35e-6, n: 1.33, V: 0.86, I0: 1.4 });
    const per = LAM / (2 * p.n);
    let worst = 0;
    let sum = 0;
    const V = p.V;
    for (let k = 0; k <= 40; k++) {
      const t = (k * per) / 7;
      worst = Math.max(worst, Math.abs(P.reflectedIntensity(t + per, p.n, LAM, V, 1.4) - P.reflectedIntensity(t, p.n, LAM, V, 1.4)));
      sum = Math.max(sum, Math.abs(P.reflectedIntensity(t, p.n, LAM, V, 1.4) + P.transmittedIntensity(t, p.n, LAM, V, 1.4) - (2 * 1.4) / (1 + V)));
    }
    out.push({
      name: '强度周期性（t + λ/2n）与互补性 I_r + I_t = 2I₀/(1+V) 的最大偏差',
      value: Math.max(worst, sum),
      pass: Math.max(worst, sum) < 1e-12,
    });
  }

  // 5. 劈尖（等厚直条纹）：t(x) = t₀ + αx，条纹间距 Δx = λ/(2nα)，沿 y 方向强度不变
  {
    const alpha = 300e-6;
    const p = mk({ kappa: 0, alpha, t0: 0.2e-6 });
    const sp = P.fringeSpacing(alpha, LAM, 1);
    const x0 = 0.0011;
    const i0 = P.fieldIntensity(x0, 0, p);
    const i1 = P.fieldIntensity(x0 + sp, 0, p);
    let along = 0;
    for (let j = 0; j <= 16; j++) along = Math.max(along, Math.abs(P.fieldIntensity(x0, -HALF + (2 * HALF * j) / 16, p) - i0));
    const tCheck = Math.abs(P.wedgeThickness(x0, p.t0, alpha) - (p.t0 + alpha * x0));
    out.push({
      name: '劈尖条纹间距 Δx = λ/(2nα)（α = 300 μrad，mm）',
      value: sp * 1e3,
      pass: Math.abs(sp - LAM / (2 * alpha)) < 1e-15 && Math.abs(i1 - i0) < 1e-9 && along < 1e-12 && tCheck < 1e-18,
    });
  }

  // 6. 中心残留厚度 t₀ 使环整体外移：r_m² = (mλ − 2nt₀)·R/n，且该处级次恰为整数 m
  {
    const t0 = 0.4e-6;
    const n = 1.33;
    let worst = 0;
    let ord = 0;
    let exist = 0;
    for (let m = 0; m <= 20; m++) {
      const r = P.ringRadius(m, LAM, R0, n, t0);
      if (!Number.isFinite(r)) continue; // 2nt₀ > mλ 的低级次暗环不存在
      exist++;
      worst = Math.max(worst, Math.abs((r * r) / (((m * LAM - 2 * n * t0) * R0) / n) - 1));
      ord = Math.max(ord, Math.abs(P.ringOrder(r, LAM, R0, n, t0) - m));
    }
    const rA = P.ringRadius(6, LAM, R0, n, 0);
    const rB = P.ringRadius(6, LAM, R0, n, t0);
    const nan = Number.isNaN(P.ringRadius(0, LAM, R0, n, t0));
    out.push({
      name: 't₀ = 0.4 μm 时第 6 级暗环半径内移量（mm）',
      value: (rA - rB) * 1e3,
      pass: worst < 1e-12 && ord < 1e-9 && rB < rA && nan && exist === 19,
    });
  }

  // 7. 可见度：V = 2√(I₁I₂)/(I₁+I₂) ∈ [0,1]；空气膜 V ≈ 0.9988，薄膜有吸收时下降
  {
    const V = P.visibility(1, 0.25);
    const vAir = P.filmVisibility(1);
    const vAbs = P.filmVisibility(1, 0.3);
    const [a, b] = P.beamIntensities({ nFilm: 1 });
    const ratio = Math.abs(b / a - (1 - P.fresnelR(1, P.N_GLASS)) ** 2);
    out.push({
      name: '空气膜的条纹可见度 V（两束反射光强比）',
      value: vAir,
      pass:
        Math.abs(V - 0.8) < 1e-12 &&
        P.visibility(1, 1) === 1 &&
        P.visibility(1, 0) === 0 &&
        vAir > 0.998 && vAir <= 1 &&
        vAbs < vAir &&
        ratio < 1e-12 &&
        Math.abs(P.peakIntensity(a, b) - (Math.sqrt(a) + Math.sqrt(b)) ** 2) < 1e-18,
    });
  }

  // 8. 环间距随级次增大而变小；视野内的暗环数与剖面极小值个数一致
  {
    let mono = true;
    let prev = Infinity;
    for (let m = 1; m <= 30; m++) {
      const d = P.ringSpacing(m, LAM, R0, 1);
      if (!(d < prev)) mono = false;
      prev = d;
    }
    const p = mk();
    const N = 4000;
    const radii = new Float64Array(N + 1);
    for (let i = 0; i <= N; i++) radii[i] = (HALF * i) / N;
    const prof = P.radialProfile(radii, p);
    const cnt = P.countMinima(prof);
    const rings = P.ringCount(p, HALF);
    out.push({
      name: '视野（r ≤ 3 mm）内的暗环数（剖面极小值个数）',
      value: cnt,
      pass: mono && cnt === rings - 1 && rings === 16,
    });
  }

  // 9. 测量反演：由两个暗环半径求 R 与 λ（往返一致）
  {
    const r1 = P.ringRadius(4, LAM, R0, 1.33);
    const r2 = P.ringRadius(19, LAM, R0, 1.33);
    const R = P.curvatureFromRings(r1, 4, r2, 19, LAM, 1.33);
    const lam = P.wavelengthFromRings(r1, 4, r2, 19, R0, 1.33);
    out.push({
      name: '由 r₄、r₁₉ 反推曲率半径 R 的相对偏差',
      value: Math.abs(R / R0 - 1),
      pass: Math.abs(R / R0 - 1) < 1e-12 && Math.abs(lam / LAM - 1) < 1e-12,
    });
  }

  // 10. 着色器相位重构：phase0 + K·r² + wedge·x ≡ 4πnt/λ (mod 2π)
  {
    const p = mk({ t0: 1.2e-6, n: 1.33, alpha: 300e-6 });
    const sh = P.shaderParams(p);
    let worst = 0;
    for (let i = 0; i <= 24; i++) {
      const x = -HALF + (2 * HALF * i) / 24;
      for (let j = 0; j <= 24; j++) {
        const y = -HALF + (2 * HALF * j) / 24;
        const ph = sh.phase0 + sh.K * (x * x + y * y) + sh.wedge * x;
        const ref = (4 * Math.PI * p.n * P.filmThickness(x, y, p)) / LAM;
        let diff = (ph - ref) % (2 * Math.PI);
        if (diff > Math.PI) diff -= 2 * Math.PI;
        if (diff < -Math.PI) diff += 2 * Math.PI;
        worst = Math.max(worst, Math.abs(diff));
      }
    }
    out.push({
      name: '着色器相位与精确相位 4πnt/λ 之差的最大值（rad）',
      value: worst,
      pass: worst < 1e-9 && sh.phase0 >= 0 && sh.phase0 < 2 * Math.PI,
    });
  }

  // 11. 暗纹位置（统一式）：透镜 + 劈尖时为偏心环，平板 + 劈尖时为等间距直条纹
  {
    const p = mk({ alpha: 300e-6 });
    const a = P.darkPositions(5, p);
    const mid = (a[0] + a[1]) / 2;
    const ord = Math.max(Math.abs(P.ringOrderAt(a[0], p) - 5), Math.abs(P.ringOrderAt(a[1], p) - 5));
    const flat = mk({ kappa: 0, alpha: 300e-6 });
    const f5 = P.darkPositions(5, flat)[0];
    const f6 = P.darkPositions(6, flat)[0];
    const sp = Math.abs(f6 - f5);
    out.push({
      name: '劈尖 + 透镜时暗环中心偏移 −αR（mm）',
      value: mid * 1e3,
      pass:
        Math.abs(mid / (-300e-6 * R0) - 1) < 1e-12 &&
        ord < 1e-9 &&
        Math.abs(sp / P.fringeSpacing(300e-6, LAM, 1) - 1) < 1e-12 &&
        P.darkPositions(5, mk({ kappa: 0, alpha: 0 })) === null,
    });
  }

  // 12. 波长 → 颜色：589 nm 为钠黄光
  {
    const c = P.wavelengthToRGB(LAM, [0, 0, 0]);
    const g = P.wavelengthToRGB(532e-9, [0, 0, 0]);
    out.push({
      name: '钠黄光（589.3 nm）的 R 分量',
      value: c[0],
      pass: c[0] > 0.95 && c[1] > 0.5 && c[2] < 0.1 && g[1] > 0.9 && g[0] < 0.5,
    });
  }

  return out;
}
