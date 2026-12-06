// ============================================================================
// 麦克斯韦滚摆 · 物理内核（纯 JS，SI 单位，不依赖 three / DOM）
//   · 飞轮（质量 m、转动惯量 I = k·m·R²）通过绕在轴（半径 r）上的两根细线悬挂
//   · 细线不可伸长且不打滑：|v| = ω·r（平动与转动由同一根线约束）
//   · 平动：m·a = m·g − 2T；转动：I·α = 2T·r  ⇒  a = g / (1 + I/(m·r²)) = g / (1 + k·R²/r²)
//   · 轮心落到最低点时线恰好放完，随后反向缠绕：平动速度反向而转动方向不变（ω 始终同号）
//   · 匀加速运动用解析解 + 事件驱动（触底 / 到顶）推进，无数值漂移
// ============================================================================

/** 状态量布局（Float64Array） */
export const S = {
  H: 0, // 轮心离最低点的高度 (m)
  V: 1, // 轮心竖直速度 (m/s)，向下为负
  PHI: 2, // 飞轮转角 (rad)
  OM: 3, // 飞轮角速度 (rad/s)，始终 ≥ 0（转向不变）
  T: 4, // 仿真时间 (s)
  E: 5, // 总机械能 (J)
  EK: 6, // 平动动能 (J)
  ER: 7, // 转动动能 (J)
  EP: 8, // 重力势能 (J)
  E0: 9, // 初始总机械能 (J)
  NB: 10, // 触底次数
  T0: 11, // 本次下降的起始时刻 (s)
  H0: 12, // 本次下降的起始高度 (m)
  T_DESC: 13, // 最近一次下降用时 (s)
  A: 14, // 由最近一次下降测得的加速度 (m/s²)
  G: 15, // 由最近一次下降测得的重力加速度 (m/s²)
  HMAX: 16, // 最近一次回弹到达的最高点 (m)
  VMAX: 17, // 最近一次触底前的速度大小 (m/s)
  N: 18,
};

/** 飞轮形状：转动惯量 I = k·m·R² */
export const SHAPES = [
  { key: 'disk', label: '圆盘', k: 0.5 },
  { key: 'flywheel', label: '带辐条飞轮（轮缘为主）', k: 0.62 },
  { key: 'ring', label: '圆环', k: 1.0 },
  { key: 'sphere', label: '球体', k: 0.4 },
];

export function shapeK(key) {
  return (SHAPES.find((s) => s.key === key) || SHAPES[0]).k;
}

/** 转动惯量 I = k·m·R² */
export function inertia(p) {
  return p.k * p.m * p.R * p.R;
}

/** 下降加速度大小 a = g / (1 + I/(m·r²)) */
export function accel(p) {
  return p.g / (1 + (p.k * p.R * p.R) / (p.r * p.r));
}

/** 一个完整周期（下降 + 上升）的理论值 T = 2·√(2h/a) */
export function period(p) {
  const a = accel(p);
  return a > 0 ? 2 * Math.sqrt((2 * p.h0) / a) : Infinity;
}

/** 机械能各部分 */
export function energies(s, p) {
  const I = inertia(p);
  const om = s[S.OM];
  const ek = 0.5 * p.m * s[S.V] * s[S.V];
  const er = 0.5 * I * om * om;
  const ep = p.m * p.g * s[S.H];
  return { ek, er, ep, e: ek + er + ep };
}

function refresh(s, p) {
  const en = energies(s, p);
  s[S.EK] = en.ek;
  s[S.ER] = en.er;
  s[S.EP] = en.ep;
  s[S.E] = en.e;
}

/** 初始化：把飞轮提到 h0 高度后释放（初速度为零） */
export function initMaxwell(s, p) {
  s.fill(0);
  s[S.H] = p.h0;
  s[S.HMAX] = p.h0;
  s[S.H0] = p.h0;
  refresh(s, p);
  s[S.E0] = s[S.E];
}

/** 拖拽：把飞轮直接放到 h 高度并停住（其余状态清零，相当于重新绕线） */
export function setHeight(s, p, h) {
  s[S.H] = Math.max(0, Math.min(p.hMax ?? 0.6, h));
  s[S.V] = 0;
  s[S.OM] = 0;
  s[S.T0] = s[S.T];
  s[S.H0] = s[S.H];
  s[S.T_DESC] = 0;
  s[S.A] = 0;
  s[S.G] = 0;
  refresh(s, p);
  s[S.E0] = s[S.E];
}

/** 匀加速推进 t 秒（解析解）：h += v·t − ½a·t²，v −= a·t */
function advance(s, p, a, t) {
  if (!(t > 0)) return;
  const v0 = s[S.V];
  const h0 = s[S.H];
  s[S.H] = Math.max(0, h0 + v0 * t - 0.5 * a * t * t);
  s[S.V] = v0 - a * t;
  // 转向不变：角速度大小 = |v|/r
  const om = Math.abs(s[S.V]) / p.r;
  s[S.PHI] += 0.5 * (Math.abs(v0) + Math.abs(s[S.V])) * (t / p.r);
  s[S.OM] = om;
  s[S.T] += t;
}

/**
 * 推进一个物理步（h 为仿真步长，已含时间流速）。
 *   p: { m, R, r, k, h0, loss, damp, g }
 *   返回 'bottom'（本步触底）或 'top'（本步到达最高点），否则 null
 */
export function stepMaxwell(s, p, h) {
  const a = accel(p);
  if (!(a > 0) || !(h > 0)) {
    refresh(s, p);
    return null;
  }
  let rem = h;
  let event = null;
  let guard = 0;
  while (rem > 1e-12 && guard++ < 12) {
    const v0 = s[S.V];
    // 能量耗尽、停在最低点：不再运动
    if (s[S.H] <= 1e-12 && Math.abs(v0) <= 1e-9) {
      s[S.H] = 0;
      s[S.V] = 0;
      s[S.OM] = 0;
      break;
    }
    if (v0 < 0) {
      // 下降中：求触底时刻（解 ½a·t² − v0·t − h0 = 0 的正根）
      const tB = (v0 + Math.sqrt(v0 * v0 + 2 * a * Math.max(0, s[S.H]))) / a;
      if (tB <= rem) {
        advance(s, p, a, tB);
        rem -= tB;
        // 触底：线放完后反向缠绕，平动速度反向；损失一部分机械能
        const v = Math.abs(s[S.V]);
        const keep = Math.sqrt(Math.max(0, 1 - (p.loss || 0)));
        s[S.V] = v * keep;
        s[S.OM] = s[S.V] / p.r;
        s[S.VMAX] = v;
        s[S.NB] += 1;
        s[S.T_DESC] = s[S.T] - s[S.T0];
        if (s[S.T_DESC] > 1e-6) {
          s[S.A] = (2 * s[S.H0]) / (s[S.T_DESC] * s[S.T_DESC]);
          s[S.G] = s[S.A] * (1 + (p.k * p.R * p.R) / (p.r * p.r));
        }
        s[S.H] = 0;
        event = 'bottom';
      } else {
        advance(s, p, a, rem);
        rem = 0;
      }
    } else {
      // 上升中（或静止在最高点）：到最高点（v = 0）所需时间
      const tT = v0 > 0 ? v0 / a : 0;
      if (v0 > 0 && tT <= rem) {
        advance(s, p, a, tT);
        rem -= tT;
        s[S.V] = 0;
        s[S.OM] = 0;
        s[S.HMAX] = s[S.H];
        // 新的下降从这里开始计时
        s[S.T0] = s[S.T];
        s[S.H0] = s[S.H];
        event = 'top';
      } else {
        advance(s, p, a, rem);
        rem = 0;
      }
    }
  }
  // 空气阻尼：只衰减速度（不改变 |v| = ω·r 的约束关系）
  if (p.damp > 0) {
    const k = Math.exp(-p.damp * h);
    s[S.V] *= k;
    s[S.OM] = Math.abs(s[S.V]) / p.r;
  }
  refresh(s, p);
  return event;
}
