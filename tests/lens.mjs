// 凸透镜成像物理内核校验
import * as P from '../src/experiments/lens/physics.js';

export function physicsTests() {
  const out = [];
  const F = 0.1;
  const lens = { R1: 0.1, R2: -0.1, t: 0.008, n: 1.5 };

  // 1. 薄透镜公式
  {
    const u = 0.25;
    const v = P.thinLensImage(u, F);
    const rel = Math.abs(1 / u + 1 / v - 1 / F) / (1 / F);
    out.push({ name: '薄透镜公式 1/u + 1/v = 1/f 相对偏差', value: rel, pass: rel < 1e-12 && Math.abs(v - 0.1667) < 1e-3 });
  }

  // 2. 放大率 m = v/u，且像高 = m·物高
  {
    const u = 0.3;
    const v = P.thinLensImage(u, F);
    const m = P.magnification(u, F);
    out.push({ name: '放大率 m = −v/u（倒立实像为负）', value: m, pass: Math.abs(m + v / u) < 1e-12 && m < 0 });
  }

  // 3. 物距与像距的关系：u = 2f 时 v = 2f（等大倒立实像）
  {
    const v = P.thinLensImage(2 * F, F);
    out.push({ name: 'u = 2f 时 v = 2f、m = −1', value: v, pass: Math.abs(v / (2 * F) - 1) < 1e-12 && Math.abs(P.magnification(2 * F, F) + 1) < 1e-12 });
  }

  // 4. 虚像：u < f 时 v < 0
  {
    const v = P.thinLensImage(0.5 * F, F);
    out.push({ name: 'u < f 时成虚像（v < 0）', value: v, pass: v < 0 && Math.abs(v + F) < 1e-12 });
  }

  // 5. 透镜制造者公式
  {
    const f = P.lensMakerThin(1.5, 0.1, -0.1);
    const ft = P.thickLensFocal(1.5, 0.1, -0.1, 0.008);
    out.push({ name: '薄透镜制造者公式 f = R/(2(n−1))（m）', value: f, pass: Math.abs(f - 0.1) < 1e-12 });
    out.push({ name: '厚透镜焦距与薄透镜相差很小（m）', value: ft, pass: ft > 0.9 * f && ft < 1.1 * f && Math.abs(ft / f - 1) > 1e-3 });
  }

  // 6. 柯西色散：波长越短折射率越大
  {
    const n1 = P.cauchyIndex(1.5046, 4.2e-15, 400e-9);
    const n2 = P.cauchyIndex(1.5046, 4.2e-15, 700e-9);
    out.push({ name: '柯西色散：n(400 nm) − n(700 nm)', value: n1 - n2, pass: n1 > n2 && n1 - n2 > 0.01 && n1 - n2 < 0.05 });
  }

  // 7. 弥散圆：屏在像面时最小
  {
    const u = 0.25;
    const v = P.thinLensImage(u, F);
    const c0 = P.blurDiameter(u, F, 0.03, v);
    const c1 = P.blurDiameter(u, F, 0.03, v + 0.02);
    out.push({ name: '屏在像面时弥散圆为 0（m）', value: c0, pass: c0 < 1e-12 && c1 > 1e-3 });
  }

  // 8. 光线追迹：近轴光线的像距与薄透镜公式一致
  {
    const rays = [];
    for (const yl of [-0.002, 0, 0.002]) {
      const r = { p1: [0, 0], p2: [0, 0], d: [0, 0] };
      if (!P.traceLens(-0.25, 0.02, yl, lens, r)) continue;
      rays.push(r);
    }
    const img = P.imageFromRays(rays);
    const v = P.thinLensImage(0.25, F);
    const rel = img ? Math.abs(img.x / v - 1) : 1;
    out.push({ name: '近轴光线追迹像距与薄透镜公式相对偏差', value: rel, pass: !!img && rel < 0.03 });
  }

  // 9. 追迹像高 = 放大率 × 物高（倒立）
  {
    const rays = [];
    for (const yl of [-0.002, 0.0015]) {
      const r = { p1: [0, 0], p2: [0, 0], d: [0, 0] };
      if (!P.traceLens(-0.25, 0.02, yl, lens, r)) continue;
      rays.push(r);
    }
    const img = P.imageFromRays(rays);
    const m = P.magnification(0.25, F);
    const rel = img ? Math.abs(img.y / (m * 0.02) - 1) : 1;
    out.push({ name: '追迹像高与 m·h 的相对偏差', value: rel, pass: !!img && rel < 0.05 && img.y < 0 });
  }

  // 10. 球差：边缘光线的焦点比近轴光线更近
  {
    const near = [];
    const far = [];
    for (const yl of [0.001, -0.001]) {
      const r = { p1: [0, 0], p2: [0, 0], d: [0, 0] };
      if (P.traceLens(-0.25, 0.0, yl, lens, r)) near.push(r);
    }
    for (const yl of [0.02, -0.02]) {
      const r = { p1: [0, 0], p2: [0, 0], d: [0, 0] };
      if (P.traceLens(-0.25, 0.0, yl, lens, r)) far.push(r);
    }
    const a = P.imageFromRays(near);
    const b = P.imageFromRays(far);
    out.push({ name: '球差：边缘光线焦点比近轴光线更近（m）', value: b ? a.x - b.x : 0, pass: !!a && !!b && a.x - b.x > 1e-4 });
  }

  // 11. 色差：波长越短焦距越短
  {
    const f = (n) => P.thickLensFocal(n, 0.1, -0.1, 0.008);
    const fBlue = f(P.cauchyIndex(1.5046, 4.2e-15, 450e-9));
    const fRed = f(P.cauchyIndex(1.5046, 4.2e-15, 650e-9));
    out.push({ name: '色差：蓝光焦距比红光短（m）', value: fRed - fBlue, pass: fRed > fBlue && fRed - fBlue > 1e-4 });
  }

  // 12. 折射定律（球面）：光从空气进入玻璃，折射角小于入射角
  {
    const p = [-0.05, 0.02];
    const d = [Math.cos(0.3), -Math.sin(0.3)];
    const o = { p: [0, 0], d: [0, 0] };
    const ok = P.refractSphere(p, d, [0.1, 0], 0.1, 1, 1.5, o);
    const cosi = -(d[0] * ((o.p[0] - 0.1) / 0.1) + d[1] * (o.p[1] / 0.1));
    const cosr = -(o.d[0] * ((o.p[0] - 0.1) / 0.1) + o.d[1] * (o.p[1] / 0.1));
    out.push({ name: '斯涅尔定律：sin i / sin r = n', value: Math.sqrt(1 - cosr * cosr) / Math.sqrt(1 - cosi * cosi), pass: ok && Math.abs(Math.sqrt(1 - cosi * cosi) / Math.sqrt(1 - cosr * cosr) / 1.5 - 1) < 1e-6 });
  }

  return out;
}
