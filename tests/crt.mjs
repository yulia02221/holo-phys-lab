// 阴极射线管（示波管）物理内核校验
import * as P from '../src/experiments/crt/physics.js';
import { QE, ME } from '../src/physics/em.js';

export function physicsTests() {
  const out = [];
  const G = P.GEOM;
  const UA = 1000;
  const lY = G.zY1 - G.zY0;
  const DY = G.zScreen - G.zY1;

  // 1. 电子速度
  {
    const v = P.electronSpeed(UA);
    const rel = Math.abs(v / Math.sqrt((2 * QE * UA) / ME) - 1);
    out.push({ name: '电子速度 v = √(2eU_a/m)（1 kV，m/s）', value: v, pass: rel < 1e-12 && Math.abs(v - 1.876e7) < 1e4 });
  }

  // 2. 偏转灵敏度：模拟光点 vs 解析公式
  {
    const Uy = 20;
    const s = P.spot(UA, Uy, 0);
    const S = P.sensitivity(UA, lY, DY, G.dY);
    const rel = Math.abs(s.y / (S * Uy) - 1);
    out.push({ name: '屏上偏转 y 与灵敏度公式 S·U_y 的相对偏差', value: rel, pass: rel < 1e-9 && !s.blocked && s.onScreen });
  }

  // 3. 偏转与板压成正比
  {
    const y1 = P.spot(UA, 10, 0).y;
    const y2 = P.spot(UA, 30, 0).y;
    const rel = Math.abs(y2 / y1 - 3);
    out.push({ name: '偏转与板压成正比（y(3U)/y(U) 相对偏差）', value: rel, pass: rel < 1e-12 });
  }

  // 4. 偏转与加速电压成反比
  {
    const y1 = P.spot(1000, 20, 0).y;
    const y2 = P.spot(2000, 20, 0).y;
    const rel = Math.abs(y1 / y2 - 2);
    out.push({ name: '偏转与加速电压成反比（U_a 加倍，y 减半）', value: rel, pass: rel < 1e-12 });
  }

  // 5. 偏转板出口处的偏转与速度
  {
    const Uy = 15;
    const s = P.spot(UA, Uy, 0);
    const a = P.plateAccel(Uy, G.dY);
    const t = lY / s.v;
    const relY = Math.abs(s.yExit / (0.5 * a * t * t) - 1);
    const relV = Math.abs(s.vy / (a * t) - 1);
    out.push({ name: '偏转板出口偏转 = ½at² 相对偏差', value: relY, pass: relY < 1e-12 && relV < 1e-12 });
  }

  // 6. 沿 z 方向速度不变（偏转板不做功于 z 方向）：两对板互不影响
  {
    const a = P.spot(UA, 20, 0);
    const b = P.spot(UA, 20, 30);
    const rel = Math.abs(a.y / b.y - 1);
    out.push({ name: '水平偏转不影响竖直偏转（相对偏差）', value: rel, pass: rel < 1e-12 && b.x > 0 });
  }

  // 7. 打到偏转板：板压过大时电子束被挡住
  {
    const s = P.spot(UA, 400, 0);
    const ok = P.spot(UA, 40, 0);
    out.push({ name: '板压过大时电子束被偏转板挡住', value: s.yExit, pass: s.blockedY && !ok.blockedY });
  }

  // 8. 光点超出荧光屏
  {
    const s = P.spot(UA, 0, 300);
    out.push({ name: '偏转过大时电子束打到管壁（屏外）', value: Math.hypot(s.x, s.y), pass: !s.onScreen && Math.hypot(s.x, s.y) > G.rScreen });
  }

  // 9. 轨迹连续性：偏转板边界处无跳变
  {
    const Uy = 25;
    const eps = 1e-7;
    const a = P.beamPoint(UA, Uy, 0, G.zY0 - eps);
    const b = P.beamPoint(UA, Uy, 0, G.zY0 + eps);
    const c = P.beamPoint(UA, Uy, 0, G.zY1 - eps);
    const d = P.beamPoint(UA, Uy, 0, G.zY1 + eps);
    const jump = Math.max(Math.abs(a.y - b.y), Math.abs(c.y - d.y));
    out.push({ name: '轨迹在偏转板边界处的最大跳变（m）', value: jump, pass: jump < 1e-5 });
  }

  // 10. 轨迹终点等于屏上光点
  {
    const pts = P.beamPath(UA, 20, 25, 60);
    const n = pts.length / 3 - 1;
    const s = P.spot(UA, 20, 25);
    const err = Math.hypot(pts[n * 3] - s.x, pts[n * 3 + 1] - s.y);
    out.push({ name: '轨迹终点与屏上光点的偏差（m）', value: err, pass: err < 1e-9 });
  }

  // 11. 李萨如图形：同频同幅、相位 90° 为圆（两对偏转板灵敏度相同）
  {
    let dev = 0;
    const A = 30;
    const S = P.sensitivity(UA, lY, DY, G.dY);
    const SX = P.sensitivity(UA, G.zX1 - G.zX0, G.zScreen - G.zX1, G.dX);
    for (let k = 0; k < 64; k++) {
      const t = k / 64;
      const uy = P.signal(0, A, 50, t, Math.PI / 2);
      const ux = P.signal(0, A, 50, t, 0);
      const s = P.spot(UA, uy, ux);
      const R = Math.hypot(s.x / SX, s.y / S);
      dev = Math.max(dev, Math.abs(R - A));
    }
    out.push({ name: '同频同幅相位 90° 的李萨如图形半径偏差（V）', value: dev, pass: dev < 1e-9 && Math.abs(SX / S - 1) < 2e-3 });
  }

  // 12. 灵敏度拟合
  {
    const pts = [];
    for (const u of [5, 10, 15, 20, 25]) pts.push({ U: u, y: P.spot(UA, u, 0).y });
    const f = P.fitSensitivity(pts);
    const rel = f ? Math.abs(f.k / P.sensitivity(UA, lY, DY, G.dY) - 1) : 1;
    out.push({ name: '由数据点拟合的灵敏度与理论值相对偏差', value: rel, pass: !!f && rel < 1e-9 && f.r2 > 0.999 });
  }

  return out;
}
