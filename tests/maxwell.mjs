// 麦克斯韦滚摆：物理内核校验（纯数值，不依赖浏览器）+ 实验模块全生命周期冒烟测试
import * as P from '../src/experiments/maxwell/physics.js';

export function physicsTests() {
  const out = [];
  const add = (name, value, pass) => out.push({ name, value, pass: !!pass });
  const base = { m: 0.6, R: 0.07, r: 0.004, k: 0.5, shape: 'disk', h0: 0.4, loss: 0, damp: 0, g: 9.8, hMax: 0.5 };
  const mk = (o) => {
    const s = new Float64Array(P.S.N);
    P.initMaxwell(s, { ...base, ...o });
    return s;
  };
  const run = (s, p, secs) => {
    const h = 1 / 240;
    const n = Math.round(secs / h);
    let ev = null;
    for (let i = 0; i < n; i++) {
      const e = P.stepMaxwell(s, p, h);
      if (e) ev = e;
    }
    return ev;
  };
  const runUntil = (s, p, want, maxSecs = 20) => {
    const h = 1 / 240;
    const n = Math.round(maxSecs / h);
    for (let i = 0; i < n; i++) if (P.stepMaxwell(s, p, h) === want) return true;
    return false;
  };

  // 1. 加速度公式
  {
    const p = { ...base };
    const a = P.accel(p);
    const ref = 9.8 / (1 + (0.5 * 0.07 * 0.07) / (0.004 * 0.004));
    add('下降加速度 a = g/(1 + k·R²/r²)（m/s²）', a.toFixed(5), Math.abs(a - ref) < 1e-12);
    add('加速度与质量无关', P.accel({ ...p, m: 1.2 }).toFixed(6), Math.abs(P.accel({ ...p, m: 1.2 }) - a) < 1e-12);
  }

  // 2. 下降用时与实测 a、g
  {
    const p = { ...base };
    const s = mk({});
    const hit = runUntil(s, p, 'bottom');
    const tRef = Math.sqrt((2 * p.h0) / P.accel(p));
    add('下降用时 t = √(2h₀/a)（相对偏差）', Math.abs(s[P.S.T_DESC] / tRef - 1).toExponential(2), hit && Math.abs(s[P.S.T_DESC] / tRef - 1) < 1e-6);
    add('实测加速度 a = 2h₀/t²（m/s²）', s[P.S.A].toFixed(5), Math.abs(s[P.S.A] - P.accel(p)) < 1e-6);
    add('实测 g 与设定值的相对偏差', Math.abs(s[P.S.G] / p.g - 1).toExponential(2), Math.abs(s[P.S.G] / p.g - 1) < 1e-6);
  }

  // 3. 机械能守恒（无损耗）
  {
    const p = { ...base };
    const s = mk({});
    let maxDev = 0;
    const h = 1 / 240;
    for (let i = 0; i < Math.round(12 / h); i++) {
      P.stepMaxwell(s, p, h);
      maxDev = Math.max(maxDev, Math.abs(s[P.S.E] / s[P.S.E0] - 1));
    }
    add('12 秒内总机械能的最大相对偏差（无损耗）', maxDev.toExponential(2), maxDev < 1e-9);
  }

  // 4. 触底：速度反向、大小不变；角速度方向不变
  {
    const p = { ...base };
    const s = mk({});
    const vTop = 0;
    runUntil(s, p, 'bottom');
    add('触底后平动速度反向（v > 0）', s[P.S.V].toFixed(4), s[P.S.V] > 0);
    const vRef = Math.sqrt(2 * P.accel(p) * p.h0);
    add('触底速度大小 = √(2·a·h₀)（m/s）', s[P.S.VMAX].toFixed(4), Math.abs(s[P.S.VMAX] / vRef - 1) < 1e-6);
    add('角速度方向不变（ω ≥ 0）且满足 |v| = ω·r', `${s[P.S.OM].toFixed(2)} rad/s`, s[P.S.OM] >= 0 && Math.abs(s[P.S.OM] * p.r - s[P.S.V]) < 1e-9);
    add('触底后已重新上升（高度接近 0）', s[P.S.H].toFixed(5), s[P.S.H] < 0.01 && s[P.S.NB] === 1);
    void vTop;
  }

  // 5. 无损耗时回到原高度
  {
    const p = { ...base };
    const s = mk({});
    runUntil(s, p, 'top', 20);
    add('无损耗：回弹最高点 = 释放高度（相对偏差）', Math.abs(s[P.S.HMAX] / p.h0 - 1).toExponential(2), Math.abs(s[P.S.HMAX] / p.h0 - 1) < 1e-6);
  }

  // 6. 触底损耗：回弹高度按 (1 − loss) 递减
  {
    const p = { ...base, loss: 0.1 };
    const s = mk({ loss: 0.1 });
    runUntil(s, p, 'bottom');
    runUntil(s, p, 'top', 20);
    const h1 = s[P.S.HMAX];
    runUntil(s, p, 'bottom', 20);
    runUntil(s, p, 'top', 20);
    const h2 = s[P.S.HMAX];
    add('损耗 10%：第一次回弹高度 / 释放高度', (h1 / p.h0).toFixed(4), Math.abs(h1 / p.h0 - 0.9) < 1e-6);
    add('损耗 10%：相邻两次回弹高度之比', (h2 / h1).toFixed(4), Math.abs(h2 / h1 - 0.9) < 1e-6);
  }

  // 7. 转动惯量越大下降越慢
  {
    const p1 = { ...base, k: 0.5 };
    const p2 = { ...base, k: 1.0 };
    const s1 = mk({});
    const s2 = mk({ k: 1.0 });
    runUntil(s1, p1, 'bottom');
    runUntil(s2, p2, 'bottom');
    add('圆环（k = 1）下降用时 > 圆盘（k = 0.5）', `${s2[P.S.T_DESC].toFixed(3)} s > ${s1[P.S.T_DESC].toFixed(3)} s`, s2[P.S.T_DESC] > s1[P.S.T_DESC] * 1.2);
    const ratio = s2[P.S.T_DESC] / s1[P.S.T_DESC];
    const ref = Math.sqrt((1 + (1.0 * 0.07 * 0.07) / (0.004 * 0.004)) / (1 + (0.5 * 0.07 * 0.07) / (0.004 * 0.004)));
    add('两者用时之比与理论值一致', Math.abs(ratio / ref - 1).toExponential(2), Math.abs(ratio / ref - 1) < 1e-6);
  }

  // 8. 能量耗尽后停在最低点（损耗 100%）
  {
    const p = { ...base, loss: 1 };
    const s = mk({ loss: 1 });
    run(s, p, 6);
    add('损耗 100%：飞轮停在最低点且不再运动', `${s[P.S.H].toFixed(4)} m, v = ${s[P.S.V].toExponential(1)}`, s[P.S.H] === 0 && Math.abs(s[P.S.V]) < 1e-9);
  }

  // 9. 拖拽（setHeight）后状态归零、能量基准更新
  {
    const p = { ...base };
    const s = mk({});
    run(s, p, 1.2);
    P.setHeight(s, p, 0.25);
    add('拖拽到 0.25 m：速度为零、能量基准 = m·g·h', `${s[P.S.V]} / ${s[P.S.E0].toFixed(4)}`, s[P.S.V] === 0 && Math.abs(s[P.S.E0] - p.m * p.g * 0.25) < 1e-12);
    add('拖拽超出上限时按上限截断', P.setHeight(s, p, 9) ?? s[P.S.H].toFixed(3), s[P.S.H] === p.hMax);
  }

  // 10. 长时间运行稳定
  {
    const p = { ...base, loss: 0.05, damp: 0.05 };
    const s = mk({ loss: 0.05, damp: 0.05 });
    run(s, p, 60);
    let ok = true;
    for (const v of s) if (!Number.isFinite(v)) ok = false;
    add('60 秒长时间运行无 NaN / 发散', ok, ok && s[P.S.NB] > 5);
  }

  return out;
}
