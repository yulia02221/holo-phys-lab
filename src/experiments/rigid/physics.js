// ============================================================================
// 刚体转动动力学：欧拉方程 + 姿态四元数
// （纯 JS 物理内核：不 import three、不碰 DOM，可直接在 Node 中校验）
//
//   状态 s = [ω₁, ω₂, ω₃, qw, qx, qy, qz]
//     ω_b = (ω₁, ω₂, ω₃)     本体系（主轴系）角速度
//     q   = (qw, qx, qy, qz) 姿态四元数：把本体系矢量旋转到实验室系
//
//   欧拉方程   I·ω̇_b = −ω_b × (I ω_b) + τ_b
//   姿态方程   q̇ = ½ q ⊗ (0, ω_b)
//   力矩       自由转动 τ = 0；
//              重力矩 τ_b = −M g (d × u)，d 为"支点→质心"（本体系），
//              u = Rᵀ ŷ 为竖直方向在本体系中的分量
//   积分       经典 RK4，固定步长，每步归一化四元数
// ============================================================================

export const S_W = 0; // 角速度（本体系）偏移
export const S_Q = 3; // 姿态四元数偏移（w, x, y, z）
export const N_STATE = 7;

// ---------------------------------------------------------------------------
// 形状定义：由长方体 / 圆柱 / 球组合而成，惯量张量按解析公式 + 平行轴定理计算
//   kind: 'box'  size=[a,b,c]（沿 x,y,z）
//         'cyl'  axis=0|1|2（轴向），r=半径，len=长度
//         'sph'  r=半径
//   up    : 初始时让形状系中的哪个方向指向竖直方向
//   pivot : 重力矩模式下支点在形状系中的位置
//   marks : 沿形状系 x/y/z 三个方向的主轴标记杆范围（相对质心，米）
// ---------------------------------------------------------------------------
export const SHAPES = {
  book: {
    label: '长方体板',
    up: [0, 1, 0], // 0.20 m 边（中间惯量轴）竖直：绕它旋转最不稳定
    pivot: [0, 0, -0.025],
    marks: [[-0.19, 0.19], [-0.14, 0.14], [-0.06, 0.06]],
    parts: [{ kind: 'box', mass: 1.6, size: [0.3, 0.2, 0.05], pos: [0, 0, 0], mat: 'aluminum' }],
  },
  tee: {
    label: 'T 形手柄',
    up: [0, 1, 0], // 细杆（中间惯量轴）竖直：经典"翼形螺母"翻转
    pivot: [0, 0, 0],
    marks: [[-0.12, 0.12], [-0.07, 0.25], [-0.05, 0.05]],
    parts: [
      { kind: 'cyl', axis: 1, r: 0.006, len: 0.24, mass: 0.12, pos: [0, 0.12, 0], mat: 'steel' },
      { kind: 'cyl', axis: 0, r: 0.006, len: 0.16, mass: 0.08, pos: [0, 0, 0], mat: 'steel' },
      { kind: 'sph', r: 0.017, mass: 0.25, pos: [0.075, 0, 0], mat: 'brass' },
      { kind: 'sph', r: 0.017, mass: 0.25, pos: [-0.075, 0, 0], mat: 'brass' },
    ],
  },
  rotor: {
    label: '对称转子',
    up: [0, 0, 1], // 对称轴（最大惯量轴）竖直
    pivot: [0, 0, -0.025], // 支点在轴的下端
    marks: [[-0.09, 0.09], [-0.09, 0.09], [-0.03, 0.11]],
    parts: [
      { kind: 'cyl', axis: 2, r: 0.065, len: 0.014, mass: 0.62, pos: [0, 0, 0], mat: 'brass' },
      { kind: 'cyl', axis: 2, r: 0.006, len: 0.085, mass: 0.05, pos: [0, 0, 0.0175], mat: 'steel' },
    ],
  },
};
export const SHAPE_KEYS = ['book', 'tee', 'rotor'];

// ---------------------------------------------------------------------------
// 物理参数
// ---------------------------------------------------------------------------
export function makeParams(o = {}) {
  return { I1: 1, I2: 2, I3: 3, M: 1, g: 9.81, dx: 0, dy: 0, dz: 0, damp: 0, grav: false, ...o };
}

// ---------------------------------------------------------------------------
// 转动惯量
// ---------------------------------------------------------------------------

/** 单个部件绕自身中心的惯量张量（9 元数组，行主序） */
export function partInertia(part) {
  const m = part.mass;
  const I = new Array(9).fill(0);
  if (part.kind === 'box') {
    const [a, b, c] = part.size;
    I[0] = (m / 12) * (b * b + c * c);
    I[4] = (m / 12) * (a * a + c * c);
    I[8] = (m / 12) * (a * a + b * b);
  } else if (part.kind === 'cyl') {
    const Ia = 0.5 * m * part.r * part.r; // 绕自身轴
    const It = (m * (3 * part.r * part.r + part.len * part.len)) / 12; // 绕横向
    I[0] = I[4] = I[8] = It;
    I[part.axis * 4] = Ia;
  } else {
    const k = 0.4 * m * part.r * part.r;
    I[0] = I[4] = I[8] = k;
  }
  return I;
}

/** 组合体绕质心的惯量张量：Σ(部件自身惯量 + 平行轴定理) */
export function inertiaOf(shape) {
  const parts = typeof shape === 'string' ? SHAPES[shape].parts : shape.parts;
  let M = 0;
  const com = [0, 0, 0];
  for (const p of parts) {
    M += p.mass;
    for (let i = 0; i < 3; i++) com[i] += p.mass * p.pos[i];
  }
  for (let i = 0; i < 3; i++) com[i] /= M;
  const I = new Array(9).fill(0);
  for (const p of parts) {
    const Ip = partInertia(p);
    const d = [p.pos[0] - com[0], p.pos[1] - com[1], p.pos[2] - com[2]];
    const d2 = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
    for (let a = 0; a < 3; a++) {
      for (let b = 0; b < 3; b++) {
        I[a * 3 + b] += Ip[a * 3 + b] + p.mass * ((a === b ? d2 : 0) - d[a] * d[b]);
      }
    }
  }
  return { mass: M, com, I, parts };
}

/** 平行轴定理：把绕质心的惯量张量平移到距质心 d 的点 */
export function inertiaAboutPoint(I, M, d) {
  const d2 = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
  const out = new Array(9);
  for (let a = 0; a < 3; a++) {
    for (let b = 0; b < 3; b++) out[a * 3 + b] = I[a * 3 + b] + M * ((a === b ? d2 : 0) - d[a] * d[b]);
  }
  return out;
}

const PAIRS = [
  [0, 1],
  [0, 2],
  [1, 2],
];

/**
 * 实对称 3×3 矩阵对角化（Jacobi 旋转法）
 * 返回 { values: [I₁, I₂, I₃]（升序）, R: 9 元数组（列向量为主轴，v形状 = R · v主轴） }
 */
export function principal(I) {
  const A = [I[0], I[1], I[2], I[3], I[4], I[5], I[6], I[7], I[8]];
  const V = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const scale = Math.abs(A[0]) + Math.abs(A[4]) + Math.abs(A[8]) + 1e-300;
  for (let sweep = 0; sweep < 64; sweep++) {
    if (Math.abs(A[1]) + Math.abs(A[2]) + Math.abs(A[5]) < 1e-18 * scale) break;
    for (const [p, q] of PAIRS) {
      const apq = A[p * 3 + q];
      if (Math.abs(apq) < 1e-300) continue;
      const theta = (A[q * 3 + q] - A[p * 3 + p]) / (2 * apq);
      const t = (theta >= 0 ? 1 : -1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
      const c = 1 / Math.sqrt(t * t + 1);
      const s = t * c;
      for (let i = 0; i < 3; i++) {
        const aip = A[i * 3 + p];
        const aiq = A[i * 3 + q];
        A[i * 3 + p] = c * aip - s * aiq;
        A[i * 3 + q] = s * aip + c * aiq;
      }
      for (let i = 0; i < 3; i++) {
        const api = A[p * 3 + i];
        const aqi = A[q * 3 + i];
        A[p * 3 + i] = c * api - s * aqi;
        A[q * 3 + i] = s * api + c * aqi;
      }
      for (let i = 0; i < 3; i++) {
        const vip = V[i * 3 + p];
        const viq = V[i * 3 + q];
        V[i * 3 + p] = c * vip - s * viq;
        V[i * 3 + q] = s * vip + c * viq;
      }
    }
  }
  // 特征值升序排列，并保证主轴系为右手系
  const order = [0, 1, 2].sort((a, b) => A[a * 3 + a] - A[b * 3 + b]);
  const values = order.map((k) => A[k * 3 + k]);
  const R = new Array(9);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) R[i * 3 + j] = V[i * 3 + order[j]];
  const det =
    R[0] * (R[4] * R[8] - R[5] * R[7]) - R[1] * (R[3] * R[8] - R[5] * R[6]) + R[2] * (R[3] * R[7] - R[4] * R[6]);
  if (det < 0) {
    R[2] = -R[2];
    R[5] = -R[5];
    R[8] = -R[8];
  }
  return { values, R };
}

/** 形状系矢量 → 主轴系：v主轴 = Rᵀ · v形状 */
export function toPrincipal(R, v) {
  return [R[0] * v[0] + R[3] * v[1] + R[6] * v[2], R[1] * v[0] + R[4] * v[1] + R[7] * v[2], R[2] * v[0] + R[5] * v[1] + R[8] * v[2]];
}

/** 主轴系矢量 → 形状系：v形状 = R · v主轴 */
export function toShape(R, v) {
  return [R[0] * v[0] + R[1] * v[1] + R[2] * v[2], R[3] * v[0] + R[4] * v[1] + R[5] * v[2], R[6] * v[0] + R[7] * v[1] + R[8] * v[2]];
}

/**
 * 形状的完整"物理设置"：主惯量、主轴、支点与质心
 *   grav=true 时惯量张量取绕支点（重力矩模式的固定点）
 */
export function setupOf(key, { grav = false } = {}) {
  const shape = SHAPES[key];
  const { mass, com, I } = inertiaOf(shape);
  const piv = shape.pivot || [0, 0, 0];
  const dShape = [com[0] - piv[0], com[1] - piv[1], com[2] - piv[2]];
  const Ip = grav ? inertiaAboutPoint(I, mass, dShape) : I;
  const pr = principal(Ip);
  const origin = grav ? piv : com;
  const d = grav ? toPrincipal(pr.R, dShape) : [0, 0, 0];
  const [I1, I2, I3] = pr.values;
  const span = I3 - I1;
  // 对称轴：重力矩模式下质心偏移所沿的主轴
  let symAxis = -1;
  if (grav) symAxis = d[0] * d[0] > d[1] * d[1] ? (d[0] * d[0] > d[2] * d[2] ? 0 : 2) : d[1] * d[1] > d[2] * d[2] ? 1 : 2;
  return {
    key,
    shape,
    mass,
    com,
    values: pr.values, // [I₁, I₂, I₃]，升序
    R: pr.R, // 列向量为主轴（形状系）
    d, // 支点→质心（主轴系）
    l: grav ? Math.hypot(dShape[0], dShape[1], dShape[2]) : 0, // 支点到质心的距离
    originP: toPrincipal(pr.R, origin), // 物体原点（质心或支点）在主轴系中的位置
    originShape: origin,
    upP: toPrincipal(pr.R, shape.up), // 初始竖直方向（主轴系）
    symAxis, // 对称陀螺的对称轴（主轴序号），自由转动时为 −1
    triaxial: span > 1e-9 * I3 && I2 - I1 > 1e-6 * span && I3 - I2 > 1e-6 * span, // 三个主惯量互不相等
    symmetric: span > 1e-9 * I3 && (I2 - I1 <= 1e-6 * span || I3 - I2 <= 1e-6 * span), // 对称陀螺（两个主惯量相等）
  };
}

// ---------------------------------------------------------------------------
// 四元数工具
// ---------------------------------------------------------------------------

/** 单位四元数归一化（就地修改） */
export function normalizeQuat(s, o) {
  const n = Math.hypot(s[o], s[o + 1], s[o + 2], s[o + 3]);
  if (n > 0) {
    s[o] /= n;
    s[o + 1] /= n;
    s[o + 2] /= n;
    s[o + 3] /= n;
  }
  return s;
}

/** 轴角 → 四元数 (w, x, y, z) */
export function quatFromAxisAngle(ax, ay, az, ang, out = new Float64Array(4), o = 0) {
  const h = ang / 2;
  const s = Math.sin(h);
  const n = Math.hypot(ax, ay, az) || 1;
  out[o] = Math.cos(h);
  out[o + 1] = (ax / n) * s;
  out[o + 2] = (ay / n) * s;
  out[o + 3] = (az / n) * s;
  return out;
}

/** 四元数乘法 out = a ⊗ b */
export function quatMul(a, ao, b, bo, out = new Float64Array(4), oo = 0) {
  const aw = a[ao];
  const ax = a[ao + 1];
  const ay = a[ao + 2];
  const az = a[ao + 3];
  const bw = b[bo];
  const bx = b[bo + 1];
  const by = b[bo + 2];
  const bz = b[bo + 3];
  out[oo] = aw * bw - ax * bx - ay * by - az * bz;
  out[oo + 1] = aw * bx + ax * bw + ay * bz - az * by;
  out[oo + 2] = aw * by - ax * bz + ay * bw + az * bx;
  out[oo + 3] = aw * bz + ax * by - ay * bx + az * bw;
  return out;
}

/**
 * 初始姿态：先让主轴系中的方向 v 指向竖直方向，再绕实验室 x 轴倾斜 tilt（弧度）
 * （v 由 setupOf().upP 给出；倾斜用于重陀螺等需要偏离竖直的初态）
 */
export function initialQuat(v, tilt, out = new Float64Array(4)) {
  const n = Math.hypot(v[0], v[1], v[2]) || 1;
  const vx = v[0] / n;
  const vy = v[1] / n;
  const vz = v[2] / n;
  const ang = Math.acos(vy > 1 ? 1 : vy < -1 ? -1 : vy);
  const base = new Float64Array(4);
  if (ang < 1e-9) base.set([1, 0, 0, 0]);
  else if (ang > Math.PI - 1e-6) quatFromAxisAngle(1, 0, 0, Math.PI, base);
  else quatFromAxisAngle(-vz, 0, vx, ang, base); // 轴 = v × ŷ
  const t = quatFromAxisAngle(1, 0, 0, tilt);
  return quatMul(t, 0, base, 0, out, 0);
}

/** 用四元数把本体系矢量旋转到实验室系：out = q v q* */
export function rotateByQuat(s, oq, vx, vy, vz, out, oo = 0) {
  const qw = s[oq];
  const qx = s[oq + 1];
  const qy = s[oq + 2];
  const qz = s[oq + 3];
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  out[oo] = vx + qw * tx + (qy * tz - qz * ty);
  out[oo + 1] = vy + qw * ty + (qz * tx - qx * tz);
  out[oo + 2] = vz + qw * tz + (qx * ty - qy * tx);
  return out;
}

/** 第 i 条主轴在实验室系中的方向（旋转矩阵的第 i 列） */
export function axisLab(s, o, i, out = new Float64Array(3)) {
  const w = s[o + 3];
  const x = s[o + 4];
  const y = s[o + 5];
  const z = s[o + 6];
  if (i === 0) {
    out[0] = 1 - 2 * (y * y + z * z);
    out[1] = 2 * (x * y + w * z);
    out[2] = 2 * (x * z - w * y);
  } else if (i === 1) {
    out[0] = 2 * (x * y - w * z);
    out[1] = 1 - 2 * (x * x + z * z);
    out[2] = 2 * (y * z + w * x);
  } else {
    out[0] = 2 * (x * z + w * y);
    out[1] = 2 * (y * z - w * x);
    out[2] = 1 - 2 * (x * x + y * y);
  }
  return out;
}

// ---------------------------------------------------------------------------
// 运动方程与积分
// ---------------------------------------------------------------------------

/**
 * 状态导数：out = [ω̇₁, ω̇₂, ω̇₃, q̇w, q̇x, q̇y, q̇z]
 *   s   状态数组；o 状态偏移；p 物理参数；out 输出；oo 输出偏移
 */
export function deriv(s, o, p, out, oo = 0) {
  const w1 = s[o];
  const w2 = s[o + 1];
  const w3 = s[o + 2];
  const qw = s[o + 3];
  const qx = s[o + 4];
  const qy = s[o + 5];
  const qz = s[o + 6];
  const { I1, I2, I3, M, g, dx, dy, dz, damp } = p;
  let t1 = 0;
  let t2 = 0;
  let t3 = 0;
  if (p.grav) {
    // u = Rᵀ ŷ（竖直方向在本体系中的分量）= 旋转矩阵的第二行（ŷ 为第二个基矢）
    const ux = 2 * (qx * qy + qw * qz);
    const uy = 1 - 2 * (qx * qx + qz * qz);
    const uz = 2 * (qy * qz - qw * qx);
    // τ_b = −M g (d × u)
    const k = -M * g;
    t1 = k * (dy * uz - dz * uy);
    t2 = k * (dz * ux - dx * uz);
    t3 = k * (dx * uy - dy * ux);
  }
  out[oo] = ((I2 - I3) * w2 * w3 + t1) / I1 - damp * w1;
  out[oo + 1] = ((I3 - I1) * w3 * w1 + t2) / I2 - damp * w2;
  out[oo + 2] = ((I1 - I2) * w1 * w2 + t3) / I3 - damp * w3;
  // q̇ = ½ q ⊗ (0, ω_b)
  out[oo + 3] = -0.5 * (qx * w1 + qy * w2 + qz * w3);
  out[oo + 4] = 0.5 * (qw * w1 + qy * w3 - qz * w2);
  out[oo + 5] = 0.5 * (qw * w2 + qz * w1 - qx * w3);
  out[oo + 6] = 0.5 * (qw * w3 + qx * w2 - qy * w1);
}

const _k1 = new Float64Array(7);
const _k2 = new Float64Array(7);
const _k3 = new Float64Array(7);
const _k4 = new Float64Array(7);
const _t = new Float64Array(7);

/** 经典四阶龙格-库塔法推进一个固定步长 h，并归一化四元数 */
export function step(s, o, h, p) {
  deriv(s, o, p, _k1, 0);
  for (let i = 0; i < 7; i++) _t[i] = s[o + i] + 0.5 * h * _k1[i];
  deriv(_t, 0, p, _k2, 0);
  for (let i = 0; i < 7; i++) _t[i] = s[o + i] + 0.5 * h * _k2[i];
  deriv(_t, 0, p, _k3, 0);
  for (let i = 0; i < 7; i++) _t[i] = s[o + i] + h * _k3[i];
  deriv(_t, 0, p, _k4, 0);
  const h6 = h / 6;
  for (let i = 0; i < 7; i++) s[o + i] += h6 * (_k1[i] + 2 * _k2[i] + 2 * _k3[i] + _k4[i]);
  normalizeQuat(s, o + S_Q);
}

// ---------------------------------------------------------------------------
// 守恒量与诊断
// ---------------------------------------------------------------------------

/** 转动动能 E = ½ ω·Iω */
export function energy(s, o, p) {
  const w1 = s[o];
  const w2 = s[o + 1];
  const w3 = s[o + 2];
  return 0.5 * (p.I1 * w1 * w1 + p.I2 * w2 * w2 + p.I3 * w3 * w3);
}

/** 角动量在本体系中的分量 L_b = I ω_b */
export function angularMomentumBody(s, o, p, out = new Float64Array(3)) {
  out[0] = p.I1 * s[o];
  out[1] = p.I2 * s[o + 1];
  out[2] = p.I3 * s[o + 2];
  return out;
}

const _Lb = new Float64Array(3);

/** 角动量在实验室系中的分量 L = R · I ω_b（自由转动时恒定不动） */
export function angularMomentum(s, o, p, out = new Float64Array(3)) {
  angularMomentumBody(s, o, p, _Lb);
  return rotateByQuat(s, o + S_Q, _Lb[0], _Lb[1], _Lb[2], out, 0);
}

/** 角速度在实验室系中的分量 ω = R ω_b */
export function omegaLab(s, o, out = new Float64Array(3)) {
  return rotateByQuat(s, o + S_Q, s[o], s[o + 1], s[o + 2], out, 0);
}

/** 角加速度在本体系中的分量 ω̇_b（欧拉方程右端，不含阻尼） */
export function alphaBody(s, o, p, out = new Float64Array(3)) {
  out[0] = ((p.I2 - p.I3) * s[o + 1] * s[o + 2]) / p.I1;
  out[1] = ((p.I3 - p.I1) * s[o + 2] * s[o]) / p.I2;
  out[2] = ((p.I1 - p.I2) * s[o] * s[o + 1]) / p.I3;
  return out;
}

/** ω 与 L 的夹角（章动角，弧度）：cosθ = 2E / (|ω||L|) */
export function nutation(s, o, p) {
  const w = Math.hypot(s[o], s[o + 1], s[o + 2]);
  const L = Math.hypot(p.I1 * s[o], p.I2 * s[o + 1], p.I3 * s[o + 2]);
  if (!(w > 1e-12) || !(L > 1e-15)) return 0;
  const c = (2 * energy(s, o, p)) / (w * L);
  return Math.acos(c > 1 ? 1 : c < -1 ? -1 : c);
}

/** 中间轴与 ω 的夹角余弦 = ω₂/|ω_b|（≈ ±1 表示绕中间轴旋转） */
export function flipCos(s, o) {
  const w = Math.hypot(s[o], s[o + 1], s[o + 2]);
  return w > 1e-12 ? s[o + 1] / w : 0;
}

/** 重陀螺进动角速度近似 Ω ≈ M g l / (I_sym ω_sym)（axis 为对称轴的主轴序号） */
export function precessionRate(p, w, axis = 2) {
  const I = axis === 0 ? p.I1 : axis === 1 ? p.I2 : p.I3;
  return (p.M * p.g * p.l) / (I * w);
}

// ---------------------------------------------------------------------------
// 潘索构造：本体迹线（极迹 polhode）
// ---------------------------------------------------------------------------

/**
 * 极迹：惯量椭球 yᵀIy = 1 与动量椭球 yᵀI²y = κ 的交线（κ = L²/(2E)）
 *   返回主轴系中的点列（单位 1/√I，两条闭合环：κ ≥ I₂ 时环绕 ±e₃，κ < I₂ 时环绕 ±e₁）
 *   乘以 √I_min · 显示长度 即为场景中的尺寸
 */
export function polhode(p, kappa, n = 72) {
  const { I1, I2, I3 } = p;
  const pts = [];
  if (kappa >= I2) {
    const wMin = Math.max(0, (kappa - I2) / (I3 * (I3 - I2)));
    const wMax = Math.max(wMin, (kappa - I1) / (I3 * (I3 - I1)));
    for (const sz of [1, -1]) {
      const seg = [];
      for (let i = 0; i <= n; i++) {
        const w = wMin + ((wMax - wMin) * i) / n;
        const u = Math.max(0, (I2 - kappa + I3 * (I3 - I2) * w) / (I1 * (I2 - I1)));
        const v = Math.max(0, (kappa - I1 - I3 * (I3 - I1) * w) / (I2 * (I2 - I1)));
        seg.push(Math.sqrt(u), Math.sqrt(v), sz * Math.sqrt(w));
      }
      for (let i = 0; i <= n; i++) pts.push(seg[i * 3], seg[i * 3 + 1], seg[i * 3 + 2]);
      for (let i = n; i >= 0; i--) pts.push(seg[i * 3], -seg[i * 3 + 1], seg[i * 3 + 2]);
      for (let i = 0; i <= n; i++) pts.push(-seg[i * 3], -seg[i * 3 + 1], seg[i * 3 + 2]);
      for (let i = n; i >= 0; i--) pts.push(-seg[i * 3], seg[i * 3 + 1], seg[i * 3 + 2]);
      pts.push(seg[0], seg[1], seg[2]);
    }
  } else {
    const uMin = Math.max(0, (I2 - kappa) / (I1 * (I2 - I1)));
    const uMax = Math.max(uMin, (I3 - kappa) / (I1 * (I3 - I1)));
    for (const sx of [1, -1]) {
      const seg = [];
      for (let i = 0; i <= n; i++) {
        const u = uMin + ((uMax - uMin) * i) / n;
        const v = Math.max(0, (I3 - kappa - I1 * (I3 - I1) * u) / (I2 * (I3 - I2)));
        const w = Math.max(0, (kappa - I2 + I1 * (I2 - I1) * u) / (I3 * (I3 - I2)));
        seg.push(sx * Math.sqrt(u), Math.sqrt(v), Math.sqrt(w));
      }
      for (let i = 0; i <= n; i++) pts.push(seg[i * 3], seg[i * 3 + 1], seg[i * 3 + 2]);
      for (let i = n; i >= 0; i--) pts.push(seg[i * 3], seg[i * 3 + 1], -seg[i * 3 + 2]);
      for (let i = 0; i <= n; i++) pts.push(seg[i * 3], -seg[i * 3 + 1], -seg[i * 3 + 2]);
      for (let i = n; i >= 0; i--) pts.push(seg[i * 3], -seg[i * 3 + 1], seg[i * 3 + 2]);
      pts.push(seg[0], seg[1], seg[2]);
    }
  }
  return pts;
}
