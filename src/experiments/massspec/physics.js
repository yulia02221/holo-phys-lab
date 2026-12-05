// ============================================================================
// 质谱仪物理内核（纯 JS，SI 单位，不依赖 three / DOM）
//   离子源 → 加速电场（赋予相同动能 qU）→ 速度选择器（维恩滤速器）→ 磁分析器（半圆轨道）→ 探测屏
//   离子在中平面（z = 0）内运动，用 src/physics/em.js 的 Boris 算法推进；
//   场函数按区域给出：选择器内 E ⊥ B，分析器内只有 B，其余区域无场。
// ============================================================================
import { QE, borisStep } from '../../physics/em.js';

/** 原子质量常量 1 u (kg) */
export const U_KG = 1.6605390666e-27;

// —— 装置几何（米；root 局部坐标，中平面内 x 沿束流方向、y 竖直向上、z 垂直于运动平面）——
export const GEO = {
  beamY: 0.46, // 束流轴线离台面高度
  xEmit: -0.26, // 离子源引出孔（离子由此射出）
  xAcc1: -0.23, // 加速极板 1
  xAcc2: -0.17, // 加速极板 2
  xSel0: -0.13, // 速度选择器入口
  xSel1: -0.03, // 速度选择器出口
  xSlit: -0.01, // 出口狭缝（挡板）所在平面
  xAna: 0.14, // 磁分析器入口 = 探测屏平面
  wAna: 0.21, // 分析器磁场区宽度（x 方向）
  hAna: 0.4, // 分析器磁场区高度（自束流轴线向下）
  lDet: 0.4, // 探测屏有效长度（落点坐标 d = beamY − y 的上限）
  detGap: 0.02, // 探测屏上端与束流轴线的间隙（d 的下限）
  yWall: 0.03, // 束流管道内壁半高
};

/** 速度选择器长度 L_s（米） */
export const SEL_L = GEO.xSel1 - GEO.xSel0;
/** 选择器出口到狭缝的漂移段长度（米） */
export const SEL_DRIFT = GEO.xSlit - GEO.xSel1;
/**
 * 选择器的等效长度平方 L_eff² = L_s² + 2·L_s·d。
 * 离子在选择器内被加速偏转，离开后带着横向速度继续漂移 d 才到达狭缝，
 * 因此狭缝处的总偏移为 Δy = a·(L_s²/2 + L_s·d)/v²，等效于长度 L_eff 的选择器。
 */
export const SEL_LEFF2 = SEL_L * SEL_L + 2 * SEL_L * SEL_DRIFT;

// —— 离子种类：质量 (u)、电荷数 q (以元电荷为单位)、天然丰度与教学用丰度 (%) ——
export const ION_SETS = [
  {
    id: 'neon',
    name: '氖同位素',
    ions: [
      { sym: '²⁰Ne⁺', m: 19.99244, q: 1, natural: 90.48, teach: 68 },
      { sym: '²¹Ne⁺', m: 20.99385, q: 1, natural: 0.27, teach: 14 },
      { sym: '²²Ne⁺', m: 21.99139, q: 1, natural: 9.25, teach: 18 },
    ],
  },
  {
    id: 'hydrogen',
    name: '氢离子',
    ions: [
      { sym: 'H⁺', m: 1.007276, q: 1, natural: 60, teach: 55 },
      { sym: 'H₂⁺', m: 2.01565, q: 1, natural: 30, teach: 28 },
      { sym: 'H₃⁺', m: 3.02347, q: 1, natural: 10, teach: 17 },
    ],
  },
  {
    id: 'carbon',
    name: '碳同位素',
    ions: [
      { sym: '¹²C⁺', m: 11.999451, q: 1, natural: 98.93, teach: 58 },
      { sym: '¹³C⁺', m: 13.002806, q: 1, natural: 1.07, teach: 26 },
      { sym: '¹²C²⁺', m: 11.999451, q: 2, natural: 0.01, teach: 16 },
    ],
  },
  {
    id: 'lithium',
    name: '锂同位素',
    ions: [
      { sym: '⁶Li⁺', m: 6.014574, q: 1, natural: 7.59, teach: 40 },
      { sym: '⁷Li⁺', m: 7.015455, q: 1, natural: 92.41, teach: 44 },
      { sym: '⁷Li²⁺', m: 7.015455, q: 2, natural: 0.01, teach: 16 },
    ],
  },
];

/** 物理参数（SI）：加速电压、选择器电场/磁场、分析磁场、狭缝宽度、时间流速（微秒/仿真秒） */
export function makeParams(o = {}) {
  return { U: 1000, selE: 0, selB: 0, anaB: 0.14, slitW: 0.002, rate: 2, ...o };
}

// ---------------------------------------------------------------------------
// 解析结果
// ---------------------------------------------------------------------------
/** 加速电压 U 赋予的离子速度 v = √(2qU/m) */
export function accelVelocity(q, m, U) {
  return Math.sqrt((2 * q * U) / m);
}

/** 磁分析器中的轨道半径 r = mv/(qB) = √(2mU/q)/B */
export function analyzerRadius(m, q, U, B) {
  return Math.sqrt((2 * m * U) / q) / B;
}

/** 由轨道半径反推质荷比 m/q = r²B²/(2U) (kg/C) */
export function massOverChargeFromRadius(r, U, B) {
  return (r * r * B * B) / (2 * U);
}

/** 由轨道半径反推质量 m = q·r²B²/(2U) (kg) */
export function massFromRadius(r, q, U, B) {
  return (q * r * r * B * B) / (2 * U);
}

/** 半圆飞行时间 t = πm/(qB)（回旋周期的一半） */
export function halfTurnTime(m, q, B) {
  return (Math.PI * m) / (Math.abs(q) * B);
}

/** 速度选择器被选速度 v = E/B */
export function selectedVelocity(E, B) {
  return E / B;
}

/**
 * 选择器通带的相对半宽 Δv/v（速度偏离 E/B 超过此值的离子会被狭缝挡掉）。
 *   偏移 Δy = (q/m)(E − vB)·(L_s²/2 + L_s·d)/v²，令 Δy = w/2 得
 *   Δv/v = w·v·m / (q·B·L_eff²) = w·√(2mU/q) / (B·L_eff²)
 */
export function selectorBand(m, q, U, B, w = 0.002) {
  if (!(B > 0) || !(U > 0)) return Infinity;
  return (w * Math.sqrt((2 * m * U) / q)) / (B * SEL_LEFF2);
}

/** 离子在选择器出口狭缝处的横向偏移 Δy = (q/m)(E − vB)(L_s²/2 + L_s·d)/v² */
export function selectorDeflection(m, q, U, E, B) {
  const v = accelVelocity(q, m, U);
  if (!(v > 0)) return 0;
  return ((q / m) * (E - v * B) * (0.5 * SEL_L * SEL_L + SEL_L * SEL_DRIFT)) / (v * v);
}

/** 探测屏上的峰位 d = 2r */
export function landingPosition(r) {
  return 2 * r;
}

/** 相邻两峰的间距 Δ(2r) = 2(r₂ − r₁) */
export function peakSpacing(m1, m2, q, U, B) {
  return 2 * (analyzerRadius(m2, q, U, B) - analyzerRadius(m1, q, U, B));
}

/**
 * 质量分辨率 R = m/Δm。由 r ∝ √(m/q) 得 Δm/m = 2Δr/r，故 R = r/(2Δr)。
 * （若按屏上峰位 d = 2r 计，则 R = d/(2Δd)，两者等价。）
 */
export function resolution(m1, m2) {
  return m1 / Math.abs(m2 - m1);
}

/** 由两个轨道半径算分辨率 R = r/(2Δr) */
export function resolutionFromRadii(r1, r2) {
  return r1 / (2 * Math.abs(r2 - r1));
}

// ---------------------------------------------------------------------------
// 状态量布局（Float64Array）
// ---------------------------------------------------------------------------
export const N_ION = 10; // 同时在飞的离子数
export const ION_STRIDE = 14;
// —— 单个离子 ——
export const I_X = 0; // 位置 x (m)
export const I_Y = 1; // 位置 y (m)
export const I_VX = 2; // 速度 vx (m/s)
export const I_VY = 3; // 速度 vy (m/s)
export const I_M = 4; // 质量 (kg)
export const I_Q = 5; // 电荷 (C)
export const I_SPEC = 6; // 离子种类序号
export const I_PHASE = 7; // 0 等待发射 · 1 飞行中
export const I_TFLY = 8; // 本次飞行已用物理时间 (s)
export const I_TOF = 9; // 上一次完整飞行的物理时间 (s)
export const I_PASSED = 10; // 是否已穿过选择器出口狭缝
export const I_INANA = 11; // 是否已进入磁分析器
export const I_TIMER = 12; // 距离发射的剩余物理时间 (s)
export const I_LAND = 13; // 上一次落在探测屏上的位置 d (m)
// —— 全局 ——
export const NBINS = 200; // 探测屏计数直方图的箱数
export const G_HIST = N_ION * ION_STRIDE; // 直方图：NBINS 个计数
export const G_COUNT = G_HIST + NBINS; // 各离子到达探测屏的计数（3）
export const G_SUMD = G_COUNT + 3; // 各离子落点坐标之和（3），用于求平均峰位
export const G_BLOCK = G_SUMD + 3; // 各离子被选择器/腔壁挡掉的计数（3）
export const G_TOTAL = G_BLOCK + 3; // 到达探测屏的总数
export const G_SLIT = G_TOTAL + 1; // 落在接收狭缝内的计数
export const G_RNG = G_SLIT + 1; // 随机数状态（mulberry32）
export const G_EMIT = G_RNG + 1; // 累计发射次数
export const N_STATE = G_EMIT + 1;

// —— 事件码 ——
export const FLY = 0; // 仍在飞行
export const HIT_DET = 1; // 打到探测屏
export const HIT_WALL = 2; // 被选择器出口狭缝或腔壁吸收

/** 落点坐标 d 所属的直方图箱号 */
export function binOf(d) {
  const b = Math.floor((d / GEO.lDet) * NBINS);
  return b < 0 ? 0 : b >= NBINS ? NBINS - 1 : b;
}

/** 状态量里的确定性随机数（mulberry32）：保证回溯与倒放可复现 */
export function rand(s, i) {
  const a = (s[i] + 0x6d2b79f5) | 0;
  s[i] = a;
  let t = a;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** 按丰度分布 ab（已归一化）抽样离子种类序号 */
export function sampleSpecies(s, i, ab) {
  const r = rand(s, i);
  let acc = 0;
  for (let k = 0; k < ab.length; k++) {
    acc += ab[k];
    if (r < acc) return k;
  }
  return ab.length - 1;
}

/** 由离子种类与加速电压算出质量 (kg)、电荷 (C)、速度 (m/s) */
export function ionOf(spec, U) {
  const m = spec.m * U_KG;
  const q = spec.q * QE;
  return { m, q, v: accelVelocity(q, m, U), r: analyzerRadius(m, q, U, 1) };
}

// ---------------------------------------------------------------------------
// 场函数与积分
// ---------------------------------------------------------------------------
/** 按区域给出电磁场：选择器内 E ⊥ B，分析器内只有 B，其余区域无场 */
export function makeFields(p) {
  const g = GEO;
  const yLow = g.beamY - g.hAna;
  const yHigh = g.beamY + g.yWall;
  const E = (x, y, z, t, out) => {
    const on = p.selE !== 0 && x >= g.xSel0 && x <= g.xSel1 && Math.abs(y - g.beamY) <= g.yWall;
    out[0] = 0;
    out[1] = on ? p.selE : 0;
    out[2] = 0;
  };
  const B = (x, y, z, t, out) => {
    let bz = 0;
    if (p.selB !== 0 && x >= g.xSel0 && x <= g.xSel1 && Math.abs(y - g.beamY) <= g.yWall) bz += p.selB;
    if (p.anaB !== 0 && x >= g.xAna && x <= g.xAna + g.wAna && y >= yLow && y <= yHigh) bz += p.anaB;
    out[0] = 0;
    out[1] = 0;
    out[2] = bz;
  };
  return { E, B };
}

const _pos = new Float64Array(3);
const _vel = new Float64Array(3);

/** 把一个离子放到离子源引出孔处（offset 为引出孔内的横向偏移，米） */
export function emitIon(s, o, m, q, v, spec, offset = 0) {
  s[o + I_X] = GEO.xEmit;
  s[o + I_Y] = GEO.beamY + offset;
  s[o + I_VX] = v;
  s[o + I_VY] = 0;
  s[o + I_M] = m;
  s[o + I_Q] = q;
  s[o + I_SPEC] = spec;
  s[o + I_PHASE] = 1;
  s[o + I_TFLY] = 0;
  s[o + I_TOF] = 0;
  s[o + I_PASSED] = 0;
  s[o + I_INANA] = 0;
  s[o + I_TIMER] = 0;
  s[o + I_LAND] = 0;
}

/**
 * 用 Boris 算法把一个离子推进一个固定步长 dt（物理秒），并判定是否被吸收。
 * 返回 FLY / HIT_DET / HIT_WALL；到达探测屏时把落点坐标写入 s[o + I_LAND]。
 */
export function stepIon(s, o, p, dt, fields) {
  if (s[o + I_PHASE] < 0.5) return FLY;
  const g = GEO;
  const m = s[o + I_M];
  const q = s[o + I_Q];
  _pos[0] = s[o + I_X];
  _pos[1] = s[o + I_Y];
  _pos[2] = 0;
  _vel[0] = s[o + I_VX];
  _vel[1] = s[o + I_VY];
  _vel[2] = 0;
  const x0 = _pos[0];
  const y0 = _pos[1];
  borisStep(q, m, _pos, _vel, fields.E, fields.B, dt, 0);
  const x = _pos[0];
  const y = _pos[1];
  s[o + I_X] = x;
  s[o + I_Y] = y;
  s[o + I_VX] = _vel[0];
  s[o + I_VY] = _vel[1];
  s[o + I_TFLY] += dt;
  if (s[o + I_INANA] < 0.5) {
    // —— 束流管道段：离子源 → 加速极板 → 速度选择器 → 出口狭缝 ——
    const dy = Math.abs(y - g.beamY);
    if (dy > g.yWall || x < g.xEmit - 0.02) return HIT_WALL;
    if (s[o + I_PASSED] < 0.5 && x >= g.xSlit) {
      if (dy > p.slitW / 2) return HIT_WALL; // 被出口狭缝的挡板挡掉
      s[o + I_PASSED] = 1;
    }
    if (x >= g.xAna) s[o + I_INANA] = 1;
    return FLY;
  }
  // —— 磁分析器段：半圆轨道，回到 x = xAna 平面即打在探测屏上 ——
  if (x <= g.xAna) {
    const k = x0 > x ? (x0 - g.xAna) / (x0 - x) : 1; // 线性插值求穿越探测屏平面的位置
    const d = g.beamY - (y0 + (y - y0) * k);
    if (d >= g.detGap && d <= g.lDet) {
      s[o + I_LAND] = d;
      s[o + I_TOF] = s[o + I_TFLY];
      return HIT_DET;
    }
    return HIT_WALL; // 轨道半径过小，从探测屏上方飞回 → 撞到腔壁
  }
  if (x > g.xAna + g.wAna || y < g.beamY - g.hAna || y > g.beamY + g.yWall) return HIT_WALL;
  return FLY;
}

/**
 * 发射一个离子并积分到它被吸收或到达探测屏（测试与校验用）。
 * ion: { m, q, v, offset? }；返回事件码、落点、飞行时间、进入分析器的时刻、速率最大相对偏差等。
 */
export function simulate(p, ion, dt, { maxSteps = 400000 } = {}) {
  const s = new Float64Array(ION_STRIDE);
  emitIon(s, 0, ion.m, ion.q, ion.v, 0, ion.offset || 0);
  const f = makeFields(p);
  const v0 = Math.hypot(s[I_VX], s[I_VY]);
  let maxDev = 0;
  let tAna = -1;
  for (let n = 0; n < maxSteps; n++) {
    const ev = stepIon(s, 0, p, dt, f);
    if (tAna < 0 && s[I_INANA] > 0.5) tAna = s[I_TFLY];
    const v = Math.hypot(s[I_VX], s[I_VY]);
    if (v0 > 0) maxDev = Math.max(maxDev, Math.abs(v / v0 - 1));
    if (ev !== FLY) {
      return { event: ev, land: s[I_LAND], tof: s[I_TOF], tAna, steps: n + 1, maxDev, x: s[I_X], y: s[I_Y], vx: s[I_VX], vy: s[I_VY], v0 };
    }
  }
  return { event: -1, land: s[I_LAND], tof: s[I_TOF], tAna, steps: maxSteps, maxDev, x: s[I_X], y: s[I_Y], vx: s[I_VX], vy: s[I_VY], v0 };
}
