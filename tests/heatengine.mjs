// 热机（斯特林循环）与卡诺极限：物理内核校验（纯数值，不依赖浏览器）+ 实验模块全生命周期冒烟测试
import * as P from '../src/experiments/heatengine/physics.js';

export function physicsTests() {
  const out = [];
  const add = (name, value, pass) => out.push({ name, value, pass: !!pass });

  const g = { n: 0.01, gamma: 1.4, V1: 2e-4, V2: 5e-4, Th: 600, Tc: 300, rc: 0.04, lr: 0.14, regen: 1, loss: 0, omega: (2 * Math.PI * 240) / 60 };
  const cv = P.cvOf(g.gamma);
  const runCycle = (gg) => {
    const s = new Float64Array(P.S.N);
    P.initEngine(s, gg);
    let done = false;
    let guard = 0;
    while (!done && guard++ < 400000) done = P.stepEngine(s, gg, 1 / 240);
    return s;
  };

  // 1. 活塞运动学
  add('活塞位移范围：x(π) = l_r − r_c，x(0) = l_r + r_c', `${P.pistonX(Math.PI, g.rc, g.lr).toFixed(4)} / ${P.pistonX(0, g.rc, g.lr).toFixed(4)}`, Math.abs(P.pistonX(Math.PI, g.rc, g.lr) - (g.lr - g.rc)) < 1e-12 && Math.abs(P.pistonX(0, g.rc, g.lr) - (g.lr + g.rc)) < 1e-12);

  // 2. 等温膨胀段：p·V = n·R·T_h
  {
    let worst = 0;
    for (let phi = 0.1; phi < Math.PI - 0.1; phi += 0.2) {
      const st = P.stateAt(phi, g);
      worst = Math.max(worst, Math.abs((P.pressure(g.n, st.T, st.V) * st.V) / (g.n * P.R_GAS * g.Th) - 1));
    }
    add('等温膨胀段 p·V/(n·R·T_h) 的最大偏差', worst.toExponential(2), worst < 1e-12);
  }

  // 3. 等容换热窗口内体积几乎不变
  {
    let worst = 0;
    for (let phi = Math.PI - P.EPS; phi <= Math.PI + P.EPS; phi += 0.01) {
      const st = P.stateAt(phi, g);
      worst = Math.max(worst, Math.abs(st.V / g.V2 - 1));
    }
    add('等容换热窗口内体积的最大相对变化', worst.toExponential(2), worst < 5e-3);
  }

  // 4. 一个完整循环：数值积分与解析式一致
  {
    const s = runCycle(g);
    const W = s[P.S.W_LAST];
    const Wth = P.cycleWork(g.n, g.Th, g.Tc, g.V1, g.V2);
    add('循环净功（数值）与 n·R·(T_h − T_c)·ln(V₂/V₁) 的相对偏差', Math.abs(W / Wth - 1).toExponential(2), Math.abs(W / Wth - 1) < 5e-3);
    const Qhth = P.cycleHeatIn(g.n, cv, g.Th, g.Tc, g.V1, g.V2, g.regen);
    add('循环吸热（数值）与解析式的相对偏差', Math.abs(s[P.S.QH_LAST] / Qhth - 1).toExponential(2), Math.abs(s[P.S.QH_LAST] / Qhth - 1) < 5e-3);
    add('热力学第一定律：W_out = Q_h − Q_c + 回热器净供热', Math.abs((s[P.S.W_LAST] * (1 - g.loss) - (s[P.S.QH_LAST] - s[P.S.QC_LAST] + s[P.S.QRC_LAST] + s[P.S.QRH_LAST])) / s[P.S.W_LAST]).toExponential(2), Math.abs(s[P.S.W_LAST] * (1 - g.loss) - (s[P.S.QH_LAST] - s[P.S.QC_LAST] + s[P.S.QRC_LAST] + s[P.S.QRH_LAST])) / s[P.S.W_LAST] < 1e-9);
    add('理想回热 + 无摩擦时效率 = 卡诺极限（600 K / 300 K）', s[P.S.ETA_LAST].toFixed(5), Math.abs(s[P.S.ETA_LAST] - P.carnotEfficiency(g.Th, g.Tc)) < 5e-3);
  }

  // 5. 熵是状态函数：沿路径积分 dS = n·C_V·dT/T + n·R·dV/V 应等于熵函数的差
  {
    let worst = 0;
    const phi0 = P.EPS;
    const a = P.stateAt(phi0, g);
    const Sstart = P.entropy(g.n, cv, a.T, a.V);
    let acc = 0;
    const N = 4000;
    for (let i = 1; i <= N; i++) {
      const phi = phi0 + ((2 * Math.PI) * i) / N;
      const b = P.stateAt(phi, g);
      acc += g.n * cv * ((b.T - a.T) / (0.5 * (a.T + b.T))) + g.n * P.R_GAS * ((b.V - a.V) / (0.5 * (a.V + b.V)));
      if (i % 500 === 0) {
        const S1 = P.entropy(g.n, cv, b.T, b.V);
        worst = Math.max(worst, Math.abs(acc - (S1 - Sstart)));
      }
      a.T = b.T;
      a.V = b.V;
    }
    add('沿路径积分 dS 与熵函数之差的最大值（J/K）', worst.toExponential(2), worst < 1e-4);
  }

  // 6. 回热器效率 < 1：效率下降
  {
    const g2 = { ...g, regen: 0.6 };
    const s = runCycle(g2);
    const th = P.cycleEfficiency(g2.n, cv, g2.Th, g2.Tc, g2.V1, g2.V2, g2.regen, g2.loss);
    add('回热效率 0.6 时的效率（数值 / 解析）', `${s[P.S.ETA_LAST].toFixed(4)} / ${th.toFixed(4)}`, Math.abs(s[P.S.ETA_LAST] / th - 1) < 5e-3 && s[P.S.ETA_LAST] < P.carnotEfficiency(g2.Th, g2.Tc) - 0.02);
  }

  // 7. 摩擦损失：输出功 = Q_h − Q_c，效率低于卡诺极限
  {
    const g3 = { ...g, loss: 0.2 };
    const s = runCycle(g3);
    const Wout = s[P.S.W_LAST] * (1 - g3.loss);
    add('摩擦损失 20%：输出功 = Q_h − Q_c + 回热器净供热', Math.abs((Wout - (s[P.S.QH_LAST] - s[P.S.QC_LAST] + s[P.S.QRC_LAST] + s[P.S.QRH_LAST])) / Wout).toExponential(2), Math.abs(Wout - (s[P.S.QH_LAST] - s[P.S.QC_LAST] + s[P.S.QRC_LAST] + s[P.S.QRH_LAST])) / Wout < 1e-9);
    add('摩擦损失 20%：效率低于卡诺极限', s[P.S.ETA_LAST].toFixed(4), s[P.S.ETA_LAST] < P.carnotEfficiency(g3.Th, g3.Tc) - 0.05);
  }

  // 8. 参数扫描：效率永远不超过卡诺极限
  {
    let worst = -1;
    for (const regen of [0, 0.5, 1]) {
      for (const loss of [0, 0.1, 0.4]) {
        for (const Tc of [250, 300, 380]) {
          for (const Th of [450, 600, 900]) {
            const eta = P.cycleEfficiency(g.n, cv, Th, Tc, g.V1, g.V2, regen, loss);
            worst = Math.max(worst, eta - P.carnotEfficiency(Th, Tc));
          }
        }
      }
    }
    add('参数扫描：η − η_C 的最大值（应 ≤ 0）', worst.toExponential(2), worst <= 1e-12);
  }

  // 9. 累计功：8 个循环的输出功 = 8 × 单循环净功
  {
    const s = new Float64Array(P.S.N);
    P.initEngine(s, g);
    let guard = 0;
    while (s[P.S.NCYC] < 8 && guard++ < 400000) P.stepEngine(s, g, 1 / 240);
    const W = P.cycleWork(g.n, g.Th, g.Tc, g.V1, g.V2);
    add('8 个循环的累计输出功与 8·W 的相对偏差', Math.abs(s[P.S.W_TOT] / (8 * W) - 1).toExponential(2), s[P.S.NCYC] === 8 && Math.abs(s[P.S.W_TOT] / (8 * W) - 1) < 5e-3);
    add('平均效率 = 累计输出功 / 累计吸热', (s[P.S.W_TOT] / s[P.S.QH_TOT]).toFixed(5), Math.abs(s[P.S.W_TOT] / s[P.S.QH_TOT] - P.carnotEfficiency(g.Th, g.Tc)) < 5e-3);
  }

  // 10. 气体：定容摩尔热容
  add('双原子气体 C_V = R/(γ − 1) = 2.5R', P.cvOf(1.4).toFixed(4), Math.abs(P.cvOf(1.4) / P.R_GAS - 2.5) < 1e-12);
  add('单原子气体 C_V = 1.5R', P.cvOf(5 / 3).toFixed(4), Math.abs(P.cvOf(5 / 3) / P.R_GAS - 1.5) < 1e-12);

  return out;
}
