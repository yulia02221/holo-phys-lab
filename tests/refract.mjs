// 插针法测折射率：物理内核校验（纯数值，不依赖浏览器）+ 实验模块全生命周期冒烟测试
import * as P from '../src/experiments/refract/physics.js';

const DEG = Math.PI / 180;

export function physicsTests() {
  const out = [];
  const add = (name, value, pass) => out.push({ name, value, pass: !!pass });
  const base = { n: 1.5, n1: 1.0, h: 0.03, L: 0.1 };
  const mk = (ang, o) => {
    const s = new Float64Array(P.S.N);
    P.initRefract(s, { ...base, ...o }, ang);
    return s;
  };

  // 1. 折射定律
  {
    for (const i of [20, 40, 60]) {
      const r = P.snell(1, 1.5, i * DEG);
      add(`折射定律：i = ${i}° 时 n₁ sin i = n₂ sin r`, (Math.sin(i * DEG) / Math.sin(r)).toFixed(5), Math.abs(Math.sin(i * DEG) / Math.sin(r) - 1.5) < 1e-12);
    }
    add('全反射：光从玻璃射向空气、入射角 60° 时无折射光', String(P.snell(1.5, 1.0, 60 * DEG)), Number.isNaN(P.snell(1.5, 1.0, 60 * DEG)));
    add('临界角 sin C = n₁/n₂（玻璃→空气，°）', (Math.asin(1 / 1.5) / DEG).toFixed(3), Math.abs(Math.asin(1 / 1.5) / DEG - 41.81) < 0.01);
  }

  // 2. 初始状态：插针对准，测得的折射率等于设定值
  {
    const s = mk(40 * DEG);
    add('初始对准：实测折射率与设定值的偏差', Math.abs(s[P.S.NM] / 1.5 - 1).toExponential(2), Math.abs(s[P.S.NM] / 1.5 - 1) < 1e-9);
    add('初始对准：对准误差（°）', (s[P.S.ALIGN] / DEG).toExponential(2), s[P.S.ALIGN] < 1e-6);
    add('出射光与入射光平行（夹角，°）', (s[P.S.PAR] / DEG).toExponential(2), s[P.S.PAR] < 1e-6);
    add('入射角 = 设定值（°）', (s[P.S.I] / DEG).toFixed(3), Math.abs(s[P.S.I] / DEG - 40) < 1e-6);
  }

  // 3. 改变入射角但不重新对准：对准误差变大、折射率偏离
  {
    const p = { ...base };
    const s = mk(40 * DEG);
    // 把 P₂ 往 +x 方向挪 3 cm（入射角变大），出射针不动
    s[P.S.X2] += 0.03;
    P.measure(s, p);
    add('未重新对准：对准误差明显变大（°）', (s[P.S.ALIGN] / DEG).toFixed(3), s[P.S.ALIGN] > 1 * DEG);
    add('未重新对准：测得的折射率偏离设定值', s[P.S.NM].toFixed(4), Math.abs(s[P.S.NM] / 1.5 - 1) > 0.005);
    // 重新对准
    const ok = P.alignPins(s, p);
    add('自动对准后：对准误差回到 0（°）', (s[P.S.ALIGN] / DEG).toExponential(2), ok && s[P.S.ALIGN] < 1e-6);
    add('自动对准后：实测折射率回到设定值', s[P.S.NM].toFixed(5), Math.abs(s[P.S.NM] / 1.5 - 1) < 1e-9);
  }

  // 4. 侧移：几何定义与公式一致
  {
    const p = { ...base };
    const s = mk(50 * DEG);
    const i = s[P.S.I];
    const r = P.snell(p.n1, p.n, i);
    // 入射方向（单位矢量）与 A→B 矢量
    const vix = s[P.S.X1] - s[P.S.X2];
    const viz = s[P.S.Z1] - s[P.S.Z2];
    const n = Math.hypot(vix, viz);
    const bx = s[P.S.XB] - s[P.S.XA];
    const bz = -p.h;
    const perp = Math.abs(bx * (viz / n) - bz * (vix / n));
    add('侧移：几何垂距与 h·sin(i−r)/cos r 的相对偏差', Math.abs(perp / s[P.S.SHIFT] - 1).toExponential(2), Math.abs(perp / s[P.S.SHIFT] - 1) < 1e-9);
    add('侧移随入射角增大而增大', `${(mk(30 * DEG)[P.S.SHIFT] * 100).toFixed(3)} → ${(s[P.S.SHIFT] * 100).toFixed(3)} cm`, s[P.S.SHIFT] > mk(30 * DEG)[P.S.SHIFT]);
    void r;
  }

  // 5. 相对折射率（玻璃在水中）
  {
    const s = mk(40 * DEG, { n: 1.5, n1: 1.33 });
    add('水中玻璃：实测相对折射率 n₂/n₁', s[P.S.NM].toFixed(4), Math.abs(s[P.S.NM] / (1.5 / 1.33) - 1) < 1e-9);
  }

  // 6. 步进与长时间运行
  {
    const p = { ...base };
    const s = mk(40 * DEG);
    for (let i = 0; i < 240 * 30; i++) P.stepRefract(s, p, 1 / 240);
    let ok = true;
    for (const v of s) if (!Number.isFinite(v)) ok = false;
    add('30 秒运行无 NaN', ok, ok);
  }

  return out;
}
