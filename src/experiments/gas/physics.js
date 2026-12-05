// ============================================================================
// 气体动理论内核：三维硬球气体（弹性碰撞）+ 布朗粒子
//   · 分子之间、分子与器壁、分子与布朗粒子之间均为完全弹性碰撞
//   · 用格子列表（cell list）做近邻搜索，N ≤ 600 时单步开销 < 0.2 ms
//   · 压强由器壁受到的冲量直接统计得到（微观起源），与 n·k·T 比较
// ============================================================================
import { K_BOLTZMANN } from '../../physics/em.js';

export const AMU = 1.6605390666e-27; // 原子质量单位 (kg)

/** 麦克斯韦速率分布密度 f(v)（三维） */
export function maxwellSpeed(v, m, T) {
  const a = m / (2 * K_BOLTZMANN * T);
  return 4 * Math.PI * (a / Math.PI) ** 1.5 * v * v * Math.exp(-a * v * v);
}

export function rmsSpeed(m, T) {
  return Math.sqrt((3 * K_BOLTZMANN * T) / m);
}

export function mostProbableSpeed(m, T) {
  return Math.sqrt((2 * K_BOLTZMANN * T) / m);
}

export function meanSpeed(m, T) {
  return Math.sqrt((8 * K_BOLTZMANN * T) / (Math.PI * m));
}

/** 理想气体压强 P = n·k·T（n 为数密度 1/m³） */
export function idealPressure(numberDensity, T) {
  return numberDensity * K_BOLTZMANN * T;
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 按麦克斯韦分布采样速度（Box–Muller），写入 out[o..o+2] */
export function sampleMaxwell(m, T, rnd, out, o = 0) {
  const s = Math.sqrt((K_BOLTZMANN * T) / m);
  const r1 = Math.sqrt(-2 * Math.log(rnd() || 1e-300));
  const r2 = Math.sqrt(-2 * Math.log(rnd() || 1e-300));
  const p1 = 2 * Math.PI * rnd();
  const p2 = 2 * Math.PI * rnd();
  out[o] = s * r1 * Math.cos(p1);
  out[o + 1] = s * r1 * Math.sin(p1);
  out[o + 2] = s * r2 * Math.cos(p2);
}

export class HardSphereGas {
  /**
   * n: 分子数；mass: 单个分子质量 (kg)；radius: 分子半径（场景中的示意半径，米）
   * box: [Lx, Ly, Lz] 容器内尺寸（米）
   */
  constructor({ n = 300, mass = 28 * AMU, radius = 0.006, box = [0.36, 0.3, 0.36], seed = 20240 } = {}) {
    this.radius = radius;
    this.box = box;
    this.rnd = mulberry32(seed);
    this.time = 0;
    this.gravity = 0;
    this.impulse = new Float64Array(6); // 六个器壁累计冲量 (N·s)：−x +x −y +y −z +z
    this.impulseTime = 0;
    this.pEma = 0; // 压强的指数滑动平均 (Pa)
    this.big = { active: false, pos: new Float64Array(3), vel: new Float64Array(3), mass: 0, radius: 0, msd: 0, hits: 0 };
    this.alloc(n, mass);
  }

  alloc(n, mass) {
    this.n = n;
    this.mass0 = mass;
    this.pos = new Float64Array(n * 3);
    this.vel = new Float64Array(n * 3);
    this.mass = new Float64Array(n).fill(mass);
    this.species = new Uint8Array(n);
    const cell = 2 * this.radius;
    const [Lx, Ly, Lz] = this.box;
    const nx = Math.max(1, Math.floor(Lx / cell));
    const ny = Math.max(1, Math.floor(Ly / cell));
    const nz = Math.max(1, Math.floor(Lz / cell));
    this.grid = { cell, nx, ny, nz };
    this.head = new Int32Array(nx * ny * nz);
    this.next = new Int32Array(n);
  }

  /**
   * 初始化：随机不重叠位置 + 麦克斯韦速度
   * species: 'single'（单一气体）| 'half'（左半盒 A 种、右半盒 B 种，用于扩散）
   * big: { mass, radius } 布朗粒子（可选）
   */
  init({ T = 300, species = 'single', massB = null, big = null, gravity = 0 } = {}) {
    const { n, pos, vel, mass, rnd, radius } = this;
    const [Lx, Ly, Lz] = this.box;
    const minD2 = (2.15 * radius) ** 2;
    for (let i = 0; i < n; i++) {
      const k = 3 * i;
      let ok = false;
      let tries = 0;
      while (!ok && tries++ < 400) {
        pos[k] = radius + rnd() * (Lx - 2 * radius);
        pos[k + 1] = radius + rnd() * (Ly - 2 * radius);
        pos[k + 2] = radius + rnd() * (Lz - 2 * radius);
        ok = true;
        for (let j = 0; j < i; j++) {
          const dx = pos[3 * j] - pos[k];
          const dy = pos[3 * j + 1] - pos[k + 1];
          const dz = pos[3 * j + 2] - pos[k + 2];
          if (dx * dx + dy * dy + dz * dz < minD2) {
            ok = false;
            break;
          }
        }
      }
      this.species[i] = species === 'half' && pos[k] > Lx / 2 ? 1 : 0;
      mass[i] = this.species[i] === 1 && massB ? massB : this.mass0;
      sampleMaxwell(mass[i], T, rnd, vel, k);
    }
    this._removeDrift();
    this.big.active = !!big;
    if (big) {
      this.big.mass = big.mass;
      this.big.radius = big.radius;
      this.big.pos.set([Lx / 2, Ly / 2, Lz / 2]);
      sampleMaxwell(big.mass, T, rnd, this.big.vel, 0);
      this.big.msd = 0;
      this.big.hits = 0;
      // 避免与分子重叠
      for (let i = 0; i < n; i++) {
        const k = 3 * i;
        const dx = pos[k] - this.big.pos[0];
        const dy = pos[k + 1] - this.big.pos[1];
        const dz = pos[k + 2] - this.big.pos[2];
        const d = Math.hypot(dx, dy, dz);
        const min = big.radius + radius;
        if (d < min) {
          const s = d > 1e-9 ? min / d : 1;
          pos[k] = this.big.pos[0] + dx * s;
          pos[k + 1] = this.big.pos[1] + dy * s;
          pos[k + 2] = this.big.pos[2] + dz * s;
        }
      }
    }
    this.gravity = gravity;
    this.time = 0;
    this.impulse.fill(0);
    this.impulseTime = 0;
    this.pEma = 0;
    this._pInit = false;
  }

  /** 去掉质心漂移（总动量归零） */
  _removeDrift() {
    const { n, vel, mass } = this;
    let px = 0;
    let py = 0;
    let pz = 0;
    let mt = 0;
    for (let i = 0; i < n; i++) {
      const k = 3 * i;
      px += mass[i] * vel[k];
      py += mass[i] * vel[k + 1];
      pz += mass[i] * vel[k + 2];
      mt += mass[i];
    }
    if (mt <= 0) return;
    px /= mt;
    py /= mt;
    pz /= mt;
    for (let i = 0; i < n; i++) {
      vel[3 * i] -= px;
      vel[3 * i + 1] -= py;
      vel[3 * i + 2] -= pz;
    }
  }

  /** 把所有速度按比例缩放到目标温度（瞬时加热/冷却） */
  scaleTemperature(T) {
    const T0 = this.temperature();
    if (!(T0 > 0)) return;
    const s = Math.sqrt(T / T0);
    for (let i = 0; i < this.vel.length; i++) this.vel[i] *= s;
    if (this.big.active) for (let i = 0; i < 3; i++) this.big.vel[i] *= s;
  }

  /** 推进一个物理步长 dt（秒） */
  step(dt) {
    const { n, pos, vel, mass, radius, impulse } = this;
    const [Lx, Ly, Lz] = this.box;
    const g = this.gravity;
    const lo = radius;
    const hx = Lx - radius;
    const hy = Ly - radius;
    const hz = Lz - radius;
    const I0 = impulse[0] + impulse[1] + impulse[2] + impulse[3] + impulse[4] + impulse[5];
    // 1. 自由飞行 + 器壁弹性反射（统计器壁冲量）
    for (let i = 0; i < n; i++) {
      const k = 3 * i;
      if (g) vel[k + 1] -= g * dt;
      let x = pos[k] + vel[k] * dt;
      let y = pos[k + 1] + vel[k + 1] * dt;
      let z = pos[k + 2] + vel[k + 2] * dt;
      const m = mass[i];
      if (x < lo) {
        x = 2 * lo - x;
        impulse[0] += 2 * m * Math.abs(vel[k]);
        vel[k] = -vel[k];
      } else if (x > hx) {
        x = 2 * hx - x;
        impulse[1] += 2 * m * Math.abs(vel[k]);
        vel[k] = -vel[k];
      }
      if (y < lo) {
        y = 2 * lo - y;
        impulse[2] += 2 * m * Math.abs(vel[k + 1]);
        vel[k + 1] = -vel[k + 1];
      } else if (y > hy) {
        y = 2 * hy - y;
        impulse[3] += 2 * m * Math.abs(vel[k + 1]);
        vel[k + 1] = -vel[k + 1];
      }
      if (z < lo) {
        z = 2 * lo - z;
        impulse[4] += 2 * m * Math.abs(vel[k + 2]);
        vel[k + 2] = -vel[k + 2];
      } else if (z > hz) {
        z = 2 * hz - z;
        impulse[5] += 2 * m * Math.abs(vel[k + 2]);
        vel[k + 2] = -vel[k + 2];
      }
      pos[k] = x;
      pos[k + 1] = y;
      pos[k + 2] = z;
    }
    // 2. 布朗粒子
    const big = this.big;
    if (big.active) this._stepBig(dt);
    // 3. 分子间碰撞
    this._collide();
    this.time += dt;
    this.impulseTime += dt;
    // 压强（器壁冲量 / 面积 / 时间）的指数滑动平均：只用本步新增的冲量
    const area = 2 * (Lx * Ly + Ly * Lz + Lz * Lx);
    const I1 = impulse[0] + impulse[1] + impulse[2] + impulse[3] + impulse[4] + impulse[5];
    const pInst = (I1 - I0) / (area * dt);
    const tau = 2e-3; // 物理时间尺度（秒）
    const a = Math.min(1, dt / tau);
    if (!this._pInit) {
      this.pEma = pInst;
      this._pInit = true;
    } else this.pEma += (pInst - this.pEma) * a;
  }

  _stepBig(dt) {
    const big = this.big;
    const { n, pos, vel, mass, radius } = this;
    const [Lx, Ly, Lz] = this.box;
    const R = big.radius;
    const M = big.mass;
    const ox = big.pos[0];
    const oy = big.pos[1];
    const oz = big.pos[2];
    let x = ox + big.vel[0] * dt;
    let y = oy + big.vel[1] * dt;
    let z = oz + big.vel[2] * dt;
    if (x < R) {
      x = 2 * R - x;
      big.vel[0] = -big.vel[0];
    } else if (x > Lx - R) {
      x = 2 * (Lx - R) - x;
      big.vel[0] = -big.vel[0];
    }
    if (y < R) {
      y = 2 * R - y;
      big.vel[1] = -big.vel[1];
    } else if (y > Ly - R) {
      y = 2 * (Ly - R) - y;
      big.vel[1] = -big.vel[1];
    }
    if (z < R) {
      z = 2 * R - z;
      big.vel[2] = -big.vel[2];
    } else if (z > Lz - R) {
      z = 2 * (Lz - R) - z;
      big.vel[2] = -big.vel[2];
    }
    big.pos[0] = x;
    big.pos[1] = y;
    big.pos[2] = z;
    // 与所有小分子碰撞（大质量粒子只被轻微反冲）
    const min = R + radius;
    const min2 = min * min;
    for (let i = 0; i < n; i++) {
      const k = 3 * i;
      const dx = pos[k] - x;
      const dy = pos[k + 1] - y;
      const dz = pos[k + 2] - z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= min2 || d2 < 1e-18) continue;
      const d = Math.sqrt(d2);
      const nx = dx / d;
      const ny = dy / d;
      const nz = dz / d;
      const m = mass[i];
      const vn = (vel[k] - big.vel[0]) * nx + (vel[k + 1] - big.vel[1]) * ny + (vel[k + 2] - big.vel[2]) * nz;
      if (vn < 0) {
        // 弹性碰撞：沿连心线交换动量，冲量 J = 2·m·M·v_n/(m + M)
        const j = (2 * m * M * vn) / (M + m);
        vel[k] -= (j / m) * nx;
        vel[k + 1] -= (j / m) * ny;
        vel[k + 2] -= (j / m) * nz;
        big.vel[0] += (j / M) * nx;
        big.vel[1] += (j / M) * ny;
        big.vel[2] += (j / M) * nz;
        big.hits++;
      }
      const push = min - d;
      pos[k] += nx * push;
      pos[k + 1] += ny * push;
      pos[k + 2] += nz * push;
    }
    const ex = x - Lx / 2;
    const ey = y - Ly / 2;
    const ez = z - Lz / 2;
    big.msd = ex * ex + ey * ey + ez * ez;
  }

  _collide() {
    const { n, pos, vel, mass, radius, head, next } = this;
    const { cell, nx, ny, nz } = this.grid;
    const [Lx, Ly, Lz] = this.box;
    const inv = 1 / cell;
    head.fill(-1);
    // 装格子
    for (let i = 0; i < n; i++) {
      const k = 3 * i;
      let cx = (pos[k] * inv) | 0;
      let cy = (pos[k + 1] * inv) | 0;
      let cz = (pos[k + 2] * inv) | 0;
      if (cx >= nx) cx = nx - 1;
      if (cy >= ny) cy = ny - 1;
      if (cz >= nz) cz = nz - 1;
      const c = cx + nx * (cy + ny * cz);
      next[i] = head[c];
      head[c] = i;
    }
    const d2max = 4 * radius * radius;
    for (let i = 0; i < n; i++) {
      const k = 3 * i;
      const xi = pos[k];
      const yi = pos[k + 1];
      const zi = pos[k + 2];
      let cx = (xi * inv) | 0;
      let cy = (yi * inv) | 0;
      let cz = (zi * inv) | 0;
      if (cx >= nx) cx = nx - 1;
      if (cy >= ny) cy = ny - 1;
      if (cz >= nz) cz = nz - 1;
      const x0 = cx > 0 ? cx - 1 : 0;
      const x1 = cx < nx - 1 ? cx + 1 : nx - 1;
      const y0 = cy > 0 ? cy - 1 : 0;
      const y1 = cy < ny - 1 ? cy + 1 : ny - 1;
      const z0 = cz > 0 ? cz - 1 : 0;
      const z1 = cz < nz - 1 ? cz + 1 : nz - 1;
      for (let z = z0; z <= z1; z++) {
        for (let y = y0; y <= y1; y++) {
          for (let x = x0; x <= x1; x++) {
            let j = head[x + nx * (y + ny * z)];
            while (j !== -1) {
              if (j > i) {
                const q = 3 * j;
                const dx = pos[q] - xi;
                const dy = pos[q + 1] - yi;
                const dz = pos[q + 2] - zi;
                const d2 = dx * dx + dy * dy + dz * dz;
                if (d2 < d2max && d2 > 1e-18) {
                  const d = Math.sqrt(d2);
                  const ux = dx / d;
                  const uy = dy / d;
                  const uz = dz / d;
                  const mi = mass[i];
                  const mj = mass[j];
                  const vn = (vel[k] - vel[q]) * ux + (vel[k + 1] - vel[q + 1]) * uy + (vel[k + 2] - vel[q + 2]) * uz;
                  if (vn > 0) {
                    // 弹性碰撞（任意质量比）
                    const jn = (2 * mi * mj * vn) / (mi + mj);
                    vel[k] -= (jn / mi) * ux;
                    vel[k + 1] -= (jn / mi) * uy;
                    vel[k + 2] -= (jn / mi) * uz;
                    vel[q] += (jn / mj) * ux;
                    vel[q + 1] += (jn / mj) * uy;
                    vel[q + 2] += (jn / mj) * uz;
                  }
                  const push = (2 * radius - d) * 0.5;
                  pos[k] -= ux * push;
                  pos[k + 1] -= uy * push;
                  pos[k + 2] -= uz * push;
                  pos[q] += ux * push;
                  pos[q + 1] += uy * push;
                  pos[q + 2] += uz * push;
                }
              }
              j = next[j];
            }
          }
        }
      }
    }
  }

  /** 分子平动动能总和 (J) */
  kineticEnergy() {
    const { n, vel, mass } = this;
    let e = 0;
    for (let i = 0; i < n; i++) {
      const k = 3 * i;
      e += 0.5 * mass[i] * (vel[k] * vel[k] + vel[k + 1] * vel[k + 1] + vel[k + 2] * vel[k + 2]);
    }
    return e;
  }

  /** 由平均平动动能得到的温度：T = 2⟨E_k⟩/(3k)（单原子分子，三维） */
  temperature() {
    return (2 * this.kineticEnergy()) / (3 * this.n * K_BOLTZMANN);
  }

  /** 各方向平均动能（能量均分：三者应相等，均为 ½kT） */
  axisEnergies() {
    const { n, vel, mass } = this;
    const e = [0, 0, 0];
    for (let i = 0; i < n; i++) {
      const k = 3 * i;
      e[0] += 0.5 * mass[i] * vel[k] * vel[k];
      e[1] += 0.5 * mass[i] * vel[k + 1] * vel[k + 1];
      e[2] += 0.5 * mass[i] * vel[k + 2] * vel[k + 2];
    }
    return e.map((v) => v / n);
  }

  /** 器壁压强（冲量统计的时间平均，Pa） */
  pressure() {
    const [Lx, Ly, Lz] = this.box;
    const area = 2 * (Lx * Ly + Ly * Lz + Lz * Lx);
    const I = this.impulse[0] + this.impulse[1] + this.impulse[2] + this.impulse[3] + this.impulse[4] + this.impulse[5];
    return this.impulseTime > 0 ? I / (area * this.impulseTime) : 0;
  }

  /** 压强的指数滑动平均 (Pa) */
  pressureEma() {
    return this.pEma;
  }

  /** 分子数密度（按分子中心可活动的体积计，1/m³） */
  numberDensity() {
    const [Lx, Ly, Lz] = this.box;
    const d = 2 * this.radius;
    return this.n / ((Lx - d) * (Ly - d) * (Lz - d));
  }

  /** 速率数组（每次调用分配新数组，供直方图使用） */
  speeds(out = new Float64Array(this.n)) {
    const { n, vel } = this;
    for (let i = 0; i < n; i++) {
      const k = 3 * i;
      out[i] = Math.sqrt(vel[k] * vel[k] + vel[k + 1] * vel[k + 1] + vel[k + 2] * vel[k + 2]);
    }
    return out;
  }

  /** 两种气体的"混合度"：1 表示完全均匀混合，0 表示完全分离 */
  mixing() {
    const { n, pos, species } = this;
    const [Lx] = this.box;
    let aL = 0;
    let bR = 0;
    let na = 0;
    let nb = 0;
    for (let i = 0; i < n; i++) {
      const left = pos[3 * i] < Lx / 2;
      if (species[i] === 0) {
        na++;
        if (left) aL++;
      } else {
        nb++;
        if (!left) bR++;
      }
    }
    if (!na || !nb) return 0;
    // 均匀混合时 A 在左半的比例为 0.5；完全分离时为 1
    const p = aL / na;
    const q = bR / nb;
    return Math.max(0, 1 - 2 * Math.abs(p - 0.5)) * 0.5 + Math.max(0, 1 - 2 * Math.abs(q - 0.5)) * 0.5;
  }
}
