// 引力与轨道：物理内核校验（纯数值，不依赖浏览器）
//   覆盖：圆轨道周期、面积速度守恒、能量/角动量守恒、开普勒第三定律、
//         8 字形三体回归、逃逸速度判据、引力弹弓速度增益、三体受扰瓦解
import {
  G,
  KMS,
  FIGURE8,
  SLINGSHOT,
  createSystem,
  addBody,
  step,
  energy,
  energyScale,
  angularMomentum,
  elements,
  center,
  circularSpeed,
  escapeSpeed,
  keplerPeriod,
  sphereOfInfluence,
} from '../src/experiments/orbit/physics.js';

const DEG = Math.PI / 180;
const SOFT = 0.005; // index.js 中主系统的软化长度（AU）

/** 试验粒子绕 1 M☉ 中心天体：返回 (sys, 探测器的状态偏移 4) */
function twoBody({ r = 1, v, soft = 0, mass = 1 }) {
  const sys = createSystem({ soft });
  addBody(sys, mass, 0, 0, 0, 0);
  addBody(sys, 0, r, 0, 0, v);
  return sys;
}

/** 测量轨道周期：探测器从 (r,0) 出发，检测它再次穿过 +x 轴（y 由负变正）的时刻 */
function measurePeriod(sys, h, tmax) {
  let t = 0;
  let prevY = sys.s[5];
  for (let i = 0; i < tmax / h; i++) {
    step(sys, h);
    t += h;
    const y = sys.s[5];
    if (prevY < 0 && y >= 0 && sys.s[4] > 0) return t - (h * y) / (y - prevY);
    prevY = y;
  }
  return NaN;
}

export function physicsTests() {
  const out = [];

  // 1. 圆轨道周期：1 AU、1 M☉ 的圆轨道周期恰为 1 年（用实验实际采用的软化长度）
  {
    const sys = twoBody({ r: 1, v: circularSpeed(G, 1), soft: SOFT });
    const T = measurePeriod(sys, 1e-4, 1.3);
    const rel = Math.abs(T - 1);
    out.push({ name: '1 AU 圆轨道周期相对偏差', value: rel, pass: rel < 1e-4 });
  }

  // 2. 椭圆轨道的面积速度守恒：e = 0.6，每 1/12 周期一个扇形，连续 3 个周期
  {
    const a = 1.5;
    const e = 0.6;
    const rp = a * (1 - e);
    const sys = twoBody({ r: rp, v: Math.sqrt((G * (1 + e)) / rp), soft: SOFT });
    const T = keplerPeriod(G, a);
    const per = Math.round((T / 12) / 2e-5); // 每个扇形的步数（保证边界对齐）
    const h = T / 12 / per;
    const areas = [];
    let cur = 0;
    let px = sys.s[4];
    let py = sys.s[5];
    for (let k = 0; k < 36; k++) {
      for (let i = 0; i < per; i++) {
        step(sys, h);
        const x = sys.s[4];
        const y = sys.s[5];
        cur += 0.5 * (px * y - py * x);
        px = x;
        py = y;
      }
      areas.push(Math.abs(cur));
      cur = 0;
    }
    const last = areas.slice(-12);
    const mean = last.reduce((s, v) => s + v, 0) / last.length;
    const disp = (Math.max(...last) - Math.min(...last)) / mean;
    out.push({ name: '椭圆轨道等时扇形面积相对离散度', value: disp, pass: disp < 1e-4 });
    // 面积速度 dA/dt 应等于 h/2
    const el = elements(sys, 1, 0, {});
    out.push({ name: '面积速度 dA/dt 与 h/2 的相对偏差', value: Math.abs(mean / (T / 12) / (el.h / 2) - 1), pass: Math.abs(mean / (T / 12) / (el.h / 2) - 1) < 1e-4 });
  }

  // 3. 能量与角动量守恒：太阳 + 两颗真实质量行星 + 一颗偏心彗星，演化 200 年
  {
    const sys = createSystem({ soft: SOFT });
    addBody(sys, 1, 0, 0, 0, 0);
    addBody(sys, 0.001, 1.52, 0, 0, Math.sqrt((G * 1.001) / 1.52));
    addBody(sys, 0.0005, 0.7, 0, 0, Math.sqrt((G * 1.0015) / 0.7));
    addBody(sys, 1e-6, 2.4, 0, 0, Math.sqrt((G * 1.0015) / 2.4) * 0.55);
    center(sys);
    const E0 = energy(sys);
    const S = energyScale(sys);
    const L0 = angularMomentum(sys);
    const h = 1e-4;
    let maxE = 0;
    let maxL = 0;
    for (let i = 0; i < 200 / h; i++) {
      step(sys, h);
      if (i % 1000 === 0) {
        maxE = Math.max(maxE, Math.abs((energy(sys) - E0) / S));
        maxL = Math.max(maxL, Math.abs((angularMomentum(sys) - L0) / L0));
      }
    }
    out.push({ name: '200 年能量相对漂移', value: maxE, pass: maxE < 1e-7 });
    out.push({ name: '200 年角动量相对漂移', value: maxL, pass: maxL < 1e-10 });
  }

  // 4. 开普勒第三定律：T² ∝ a³（a = 0.5 / 1 / 2 / 4 AU）
  {
    let worst = 0;
    for (const a of [0.5, 1, 2, 4]) {
      const sys = twoBody({ r: a, v: circularSpeed(G, a), soft: 0 });
      const T = measurePeriod(sys, 2e-5, a ** 1.5 * 1.3);
      worst = Math.max(worst, Math.abs((T * T) / (a * a * a) - 1));
    }
    out.push({ name: '开普勒第三定律 T²/a³ 最大相对偏差', value: worst, pass: worst < 1e-4 });
  }

  // 5. 三体 8 字形：一个周期（6.3259 年）后回到初始位置
  {
    const sys = createSystem({ soft: 0.002 }); // index.js 中三体场景的软化长度
    const m = FIGURE8.mass;
    const x0 = [FIGURE8.x1, -FIGURE8.x1, 0];
    const y0 = [FIGURE8.y1, -FIGURE8.y1, 0];
    addBody(sys, m, x0[0], y0[0], -FIGURE8.v3x / 2, -FIGURE8.v3y / 2);
    addBody(sys, m, x0[1], y0[1], -FIGURE8.v3x / 2, -FIGURE8.v3y / 2);
    addBody(sys, m, x0[2], y0[2], FIGURE8.v3x, FIGURE8.v3y);
    const n = Math.round(FIGURE8.period / 6e-5);
    const h = FIGURE8.period / n;
    for (let i = 0; i < n; i++) step(sys, h);
    let err = 0;
    for (let i = 0; i < 3; i++) err = Math.max(err, Math.hypot(sys.s[4 * i] - x0[i], sys.s[4 * i + 1] - y0[i]));
    out.push({ name: '8 字形三体一个周期后回归误差 (AU)', value: err, pass: err < 1e-3 });
  }

  // 6. 逃逸速度判据：1.01 倍逃逸速度 → 双曲线并远离；0.99 倍 → 仍被束缚
  {
    const vesc = escapeSpeed(G, 1);
    const a1 = twoBody({ r: 1, v: vesc * 1.01, soft: 0 });
    const el1 = elements(a1, 1, 0, {});
    for (let i = 0; i < 5 / 1e-4; i++) step(a1, 1e-4);
    const r1 = Math.hypot(a1.s[4], a1.s[5]);
    out.push({ name: '1.01×逃逸速度的偏心率', value: el1.e, pass: el1.e > 1 && r1 > 3 });
    const a2 = twoBody({ r: 1, v: vesc * 0.99, soft: 0 });
    const el2 = elements(a2, 1, 0, {});
    out.push({ name: '0.99×逃逸速度的偏心率', value: el2.e, pass: el2.e < 1 && el2.a > 0 });
  }

  // 7. 引力弹弓：与 index.js 的 slingshot 场景完全相同的初值，速度增益应 > 20%
  {
    const S = SLINGSHOT;
    const sys = createSystem({ soft: SOFT });
    addBody(sys, 1, 0, 0, 0, 0); // 恒星
    const v = S.probeV / KMS;
    const ph = S.probeAng * DEG;
    addBody(sys, 1e-6, S.probeR, 0, v * Math.sin(ph), v * Math.cos(ph)); // 探测器 A
    const vp = Math.sqrt((G * (1 + S.planetMass)) / S.planetA);
    const th = S.planetAngle * DEG;
    addBody(sys, S.planetMass, S.planetA * Math.cos(th), S.planetA * Math.sin(th), -vp * Math.sin(th), vp * Math.cos(th)); // 行星
    addBody(sys, 0, S.probeR, 0, v * 1.01 * Math.sin(ph), v * 1.01 * Math.cos(ph)); // 对照探测器 B（质量 0）
    center(sys);
    const mu = G * (1 + 1e-6);
    const epsIn = elements(sys, 1, 0, {}).eps;
    const h = 6e-5;
    let state = 0;
    let epsOut = NaN;
    let dmin = Infinity;
    for (let i = 0; i < 6 / h && state < 3; i++) {
      step(sys, h);
      const s = sys.s;
      const d = Math.hypot(s[4] - s[8], s[5] - s[9]);
      if (d < dmin) dmin = d;
      const rp = Math.hypot(s[8] - s[0], s[9] - s[1]);
      const soi = sphereOfInfluence(rp, S.planetMass, 1);
      if (state === 0 && d < soi) state = 1;
      else if (state === 1 && d > soi) state = 2;
      else if (state === 2 && d > 2.5 * soi) {
        epsOut = elements(sys, 1, 0, {}).eps;
        state = 3;
      }
    }
    const vIn = Math.sqrt(2 * (epsIn + mu / S.planetA));
    const vOut = Math.sqrt(2 * (epsOut + mu / S.planetA));
    const gain = vOut / vIn - 1;
    out.push({ name: '引力弹弓速度增益（行星轨道处）', value: gain, pass: gain > 0.2 });
    out.push({ name: '引力弹弓最近距离 (AU)', value: dmin, pass: dmin > 0.04 && dmin < 0.2 });
  }

  // 8. 三体混沌：给第 3 颗恒星 1% 的速度扰动，60 年内偏离参考 8 字形轨道超过 1 AU
  {
    const mk = () => {
      const sys = createSystem({ soft: 0.002 });
      const m = FIGURE8.mass;
      addBody(sys, m, FIGURE8.x1, FIGURE8.y1, -FIGURE8.v3x / 2, -FIGURE8.v3y / 2);
      addBody(sys, m, -FIGURE8.x1, -FIGURE8.y1, -FIGURE8.v3x / 2, -FIGURE8.v3y / 2);
      addBody(sys, m, 0, 0, FIGURE8.v3x, FIGURE8.v3y);
      return sys;
    };
    const sys = mk();
    const ref = mk();
    sys.s[10] *= 1.01;
    sys.s[11] *= 1.01;
    const h = 1e-4;
    let t = 0;
    let tDiv = Infinity;
    for (let i = 0; i < 60 / h; i++) {
      step(sys, h);
      step(ref, h);
      t += h;
      let dev = 0;
      for (let b = 0; b < 3; b++) dev = Math.max(dev, Math.hypot(sys.s[4 * b] - ref.s[4 * b], sys.s[4 * b + 1] - ref.s[4 * b + 1]));
      if (tDiv === Infinity && dev > 1) tDiv = t;
    }
    out.push({ name: '1% 扰动后偏差超过 1 AU 的时间 (年)', value: tDiv, pass: tDiv < 60 });
  }

  return out;
}
