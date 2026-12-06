// 牛顿摆：物理内核校验（纯数值，不依赖浏览器）+ 实验模块全生命周期冒烟测试
import * as P from '../src/experiments/cradle/physics.js';

const DEG = Math.PI / 180;

export function physicsTests() {
  const out = [];
  const add = (name, value, pass) => out.push({ name, value, pass: !!pass });
  const base = { n: 5, m: 0.19, mRatio: 1, R: 0.018, L: 0.2, g: 9.8, e: 1, damp: 0, pull: 1, angle: 30 * DEG, sub: 8 };
  const mk = (o) => {
    const s = new Float64Array(P.S.N);
    P.initCradle(s, { ...base, ...o });
    return s;
  };
  const runUntilHit = (s, p, maxSecs = 3) => {
    const h = 1 / 240;
    const n = Math.round(maxSecs / h);
    for (let i = 0; i < n; i++) if (P.stepCradle(s, p, h)) return true;
    return false;
  };
  const run = (s, p, secs) => {
    const h = 1 / 240;
    const n = Math.round(secs / h);
    for (let i = 0; i < n; i++) P.stepCradle(s, p, h);
  };

  // 1. 初始状态与释放速度
  {
    const p = { ...base };
    const s = mk({});
    add('初始：1 号球拉开 30°，其余静止', s[P.S.TH].toFixed(4), Math.abs(s[P.S.TH] + 30 * DEG) < 1e-12 && s[P.S.TH + 1] === 0 && s[P.S.OM] === 0);
    const v0 = P.releaseSpeed(p.L, p.g, p.angle);
    add('释放到最低点的速度 √(2gL(1 − cosθ))（m/s）', v0.toFixed(4), Math.abs(v0 - Math.sqrt(2 * 9.8 * 0.2 * (1 - Math.cos(30 * DEG)))) < 1e-12);
  }

  // 2. 弹性碰撞：动量、机械能守恒；1 球进 1 球出；中间球静止
  {
    const p = { ...base, e: 1 };
    const s = mk({});
    const hit = runUntilHit(s, p);
    const dp = Math.abs(s[P.S.P_AFTER] - s[P.S.P_BEFORE]) / Math.max(1e-12, Math.abs(s[P.S.P_BEFORE]));
    add('弹性碰撞：碰撞前后总动量的相对偏差', dp.toExponential(2), hit && dp < 1e-9);
    // 位置修正（把重叠的两球贴齐）会让势能与动能变化约 1e-5 量级，属于数值上的微小效应
    const de = Math.abs(s[P.S.E_AFTER] - s[P.S.E_BEFORE]) / s[P.S.E_BEFORE];
    add('弹性碰撞：碰撞前后总机械能的相对偏差', de.toExponential(2), de < 1e-3);
    add('1 球进 → 1 球出', `${s[P.S.IN_N]} → ${s[P.S.OUT_N]}`, hit && s[P.S.IN_N] === 1 && s[P.S.OUT_N] === 1);
    const vOut = Math.abs(p.L * s[P.S.OM + 4]);
    add('出射球速度与入射球碰撞前速度的相对偏差', Math.abs(vOut / s[P.S.LAST_U] - 1).toExponential(2), vOut > 0.5 && Math.abs(vOut / s[P.S.LAST_U] - 1) < 1e-4);
    let mid = 0;
    for (let i = 1; i < 4; i++) mid = Math.max(mid, Math.abs(p.L * s[P.S.OM + i]));
    add('中间球的速度（m/s，应接近 0）', mid.toExponential(2), mid < 1e-4);
  }

  // 3. 2 球进 2 球出
  {
    const p = { ...base, e: 1, pull: 2 };
    const s = mk({ pull: 2 });
    const hit = runUntilHit(s, p);
    const v3 = p.L * s[P.S.OM + 3];
    const v4 = p.L * s[P.S.OM + 4];
    add('2 球进 → 2 球出', `${s[P.S.IN_N]} → ${s[P.S.OUT_N]}`, hit && s[P.S.IN_N] === 2 && s[P.S.OUT_N] === 2);
    add('出射两球速度相等（m/s）', `${v3.toFixed(3)} / ${v4.toFixed(3)}`, Math.abs(v3 - v4) < 1e-9 && v4 > 0.5);
  }

  // 4. 3 球进 3 球出
  {
    const p = { ...base, e: 1, pull: 3 };
    const s = mk({ pull: 3 });
    const hit = runUntilHit(s, p);
    add('3 球进 → 3 球出', `${s[P.S.IN_N]} → ${s[P.S.OUT_N]}`, hit && s[P.S.IN_N] === 3 && s[P.S.OUT_N] === 3);
  }

  // 5. 恢复系数与能量损失
  {
    const p = { ...base, e: 0.8 };
    const s = mk({ e: 0.8 });
    const hit = runUntilHit(s, p);
    add('实测恢复系数与设定值 0.8 的偏差', Math.abs(s[P.S.LAST_E] - 0.8).toExponential(2), hit && Math.abs(s[P.S.LAST_E] - 0.8) < 1e-4);
    const loss = s[P.S.E_BEFORE] - s[P.S.E_AFTER];
    add('碰撞能量损失 = 碰撞前后机械能之差（相对偏差）', Math.abs(s[P.S.ELOSS] / loss - 1).toExponential(2), loss > 0 && Math.abs(s[P.S.ELOSS] / loss - 1) < 5e-3);
    add('非弹性碰撞：碰撞后机械能下降', (s[P.S.E_AFTER] / s[P.S.E_BEFORE]).toFixed(4), s[P.S.E_AFTER] < s[P.S.E_BEFORE] - 1e-6);
  }

  // 6. 单摆周期（n = 1，小角度）
  {
    const p = { ...base, n: 1, pull: 1, angle: 5 * DEG };
    const s = mk({ n: 1, angle: 5 * DEG });
    const h = 1 / 2400;
    let t = 0;
    let passed = false;
    let tPeriod = 0;
    while (t < 3) {
      P.stepCradle(s, p, h);
      t += h;
      const th = s[P.S.TH];
      if (!passed && th > 0) passed = true;
      else if (passed && th <= -5 * DEG + 1e-6) {
        tPeriod = t;
        break;
      }
    }
    const T0 = P.pendulumPeriod(p.L, p.g);
    add('单摆周期（5° 小角度）与 2π√(L/g) 的相对偏差', Math.abs(tPeriod / T0 - 1).toExponential(2), tPeriod > 0 && Math.abs(tPeriod / T0 - 1) < 1e-3);
  }

  // 7. 阻尼：机械能随时间衰减
  {
    const p = { ...base, n: 1, damp: 0.5 };
    const s = mk({ n: 1, damp: 0.5 });
    const E0 = s[P.S.E];
    run(s, p, 3);
    add('阻尼 0.5 /s：3 秒后机械能下降', (s[P.S.E] / E0).toFixed(4), s[P.S.E] < 0.6 * E0);
  }

  // 8. 末球加重：动量仍守恒，重球只获得一半速度
  {
    const p = { ...base, e: 1, mRatio: 3 };
    const s = mk({ mRatio: 3 });
    const hit = runUntilHit(s, p);
    const dp = Math.abs(s[P.S.P_AFTER] - s[P.S.P_BEFORE]) / Math.abs(s[P.S.P_BEFORE]);
    add('末球加重 3 倍：碰撞前后总动量的相对偏差', dp.toExponential(2), hit && dp < 1e-6);
    const vIn = s[P.S.P_BEFORE] / p.m; // 碰撞前只有入射球在运动
    const vHeavy = p.L * s[P.S.OM + 4];
    const vBack = p.L * s[P.S.OM + 0];
    add('重球获得的速度 = v/2，入射球以 −v/2 反弹（回弹经中间球传回）', `${vHeavy.toFixed(3)} / ${vBack.toFixed(3)}`, Math.abs(vHeavy / vIn - 0.5) < 1e-4 && Math.abs(vBack / vIn + 0.5) < 1e-4);
  }

  // 9. 长时间运行稳定
  {
    const p = { ...base, e: 0.95, damp: 0.02 };
    const s = mk({ e: 0.95, damp: 0.02 });
    run(s, p, 30);
    let ok = true;
    for (let i = 0; i < p.n; i++) if (!Number.isFinite(s[P.S.TH + i]) || !Number.isFinite(s[P.S.OM + i])) ok = false;
    add('30 秒长时间运行无 NaN / 发散', ok, ok && s[P.S.NCOL] > 10);
  }

  return out;
}
