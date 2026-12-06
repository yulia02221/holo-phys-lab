// ============================================================================
// 实验 · 霍尔效应
// 传统教具难以呈现：载流子在磁场中的偏转、边缘电荷积累、霍尔电场从零建立到平衡的全过程，
// 以及霍尔系数 / 载流子浓度 / 迁移率 / 载流子类型的定量测量
//   · 物理内核：src/experiments/hall/physics.js（复用 src/physics/em.js）
//   · 画面：带气隙的电磁铁 + 可绕竖直轴旋转的霍尔片 + 电流源 / 电压表 / 高斯计 / 励磁电源
// ============================================================================
import * as THREE from 'three';
import { Experiment, DEG, sci, sciHtml } from '../../core/experiment.js';
import { LinePlot, CustomPlot, PALETTE, fmtNum, niceTicks } from '../../core/plotting.js';
import { VectorArrow, Trail } from '../../core/interact.js';
import { drawnTexture } from '../../core/textures.js';
import { tubeCable } from '../../core/props.js';
import { LAB } from '../../core/environment.js';
import * as P from './physics.js';

export const meta = {
  id: 'hall',
  name: '霍尔效应',
  en: 'HALL EFFECT',
  tagline: '磁场中的载流子偏转与霍尔电压',
};

// —— 器材尺寸（米，root 局部坐标：y = 0 为实验台面）——
const Y0 = 0.36; // 电磁铁轴线（霍尔片中心）离台面高度
const BORE = 0.125; // 极靴内孔半径（留出观察通道）
const POLE_Z = 0.05; // 极面到样品中心的距离（气隙半宽）
const PLATE_T = 0.002; // 霍尔片显示厚度（真实厚度见参数 t）
const N_CAR = 150; // 载流子数
const N_TRAIL = 10; // 保留轨迹的载流子数
const NP_SWEEP = 21; // 扫场点数
const SW_RAMP = 0.35; // 扫场单点过渡时间（秒）
const DIAL_R = 0.085; // 转台刻度盘半径
const V_REF = 0.5; // 漂移速度显示参考值 (m/s)
const U_REF = 0.0125; // 霍尔电压显示参考值 (V)
const MUB_REF = 0.07; // 霍尔角正切显示参考值
const VIS_V = 0.085; // 载流子显示速度基准 (m/s)
const K_COIL = 0.3; // 励磁电流 → 磁感应强度 (T/A)

// —— 状态量索引（Float64Array）——
const U_H = 0; // 动态霍尔电压 (V)
const U_INF = 1; // 稳态霍尔电压 (V)
const N_DENS = 2; // 载流子浓度 (m⁻³)
const MU = 3; // 迁移率 (m²/V·s)
const VD = 4; // 漂移速度大小 (m/s)
const THETA = 5; // 霍尔角 (rad)
const SIGMA = 6; // 电导率 (S/m)
const TAU = 7; // 电荷弛豫时间（真实值，s）
const SW_PHASE = 8; // 扫场：0 待机 / 1 进行中 / 2 完成
const SW_K = 9; // 当前扫场点序号
const SW_T = 10; // 当前点已用时间 (s)
const SW_N = 11; // 已记录点数
const SW_B = 12; // 扫场当前磁感应强度 (T)
const RNG = 13; // 随机数状态
const N_SCAL = 14;
const CAR = N_SCAL; // 载流子：x、y、热运动方向角
const PTS = CAR + N_CAR * 3; // 扫场记录点：B、U_H
const N_STATE = PTS + NP_SWEEP * 2;

const C_E = 0x6fe6ff; // 电子（青）
const C_H = 0xff6fb5; // 空穴（品红）
const C_B = 0xffb454; // 磁场（琥珀）
const C_EH = 0x7dffb0; // 霍尔电场（绿）
const C_FB = 0xff6fb5; // 洛伦兹力（品红）
const C_NET = 0xf2fbff; // 合力（白）
const _w = new THREE.Vector3();
const _v = new THREE.Vector3();
const _m4 = new THREE.Matrix4();

/** 电压自动量程显示：返回 [数值字符串, 单位] */
function fmtVolt(v) {
  const a = Math.abs(v);
  if (!(a > 0)) return ['0.000', 'V'];
  if (a >= 1) return [v.toFixed(3), 'V'];
  if (a >= 1e-3) return [(v * 1e3).toFixed(3), 'mV'];
  if (a >= 1e-6) return [(v * 1e6).toFixed(3), 'µV'];
  if (a >= 1e-9) return [(v * 1e9).toFixed(3), 'nV'];
  return [v.toExponential(2), 'V'];
}

/** 示意压缩：把跨数量级的物理量映射到可见长度（对数压缩，保留符号） */
function visLen(v, ref, lo = 0.25, hi = 2.2, p = 0.35) {
  const a = Math.abs(v);
  if (!(a > 0)) return 0;
  const f = Math.min(hi, Math.max(lo, (a / ref) ** p));
  return v < 0 ? -f : f;
}

/** 线圈绕组贴图：明暗相间的铜线 */
function drawCoil(g, w, h) {
  for (let i = 0; i < 4; i++) {
    const y = (i / 4) * h;
    const grd = g.createLinearGradient(0, y, 0, y + h / 4);
    grd.addColorStop(0, '#5a2f18');
    grd.addColorStop(0.42, '#f2a476');
    grd.addColorStop(0.62, '#e08650');
    grd.addColorStop(1, '#4a2612');
    g.fillStyle = grd;
    g.fillRect(0, y, w, h / 4 + 1);
  }
}

/** 转台刻度盘：0° 在画布右侧（对应样品长轴方向），逆时针为正 */
function drawDial(g, w, h) {
  const cx = w / 2;
  const cy = h / 2;
  const R = (m) => (m / DIAL_R) * (w / 2);
  g.clearRect(0, 0, w, h);
  g.strokeStyle = '#7fe8ff';
  g.fillStyle = '#c8f5ff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  for (let deg = -90; deg <= 90; deg += 5) {
    const a = (deg * Math.PI) / 180;
    const long = deg % 30 === 0;
    const mid = deg % 15 === 0;
    const r0 = R(0.08);
    const r1 = R(long ? 0.066 : mid ? 0.071 : 0.075);
    g.globalAlpha = long ? 0.95 : mid ? 0.6 : 0.35;
    g.lineWidth = long ? 3 : 2;
    g.beginPath();
    g.moveTo(cx + r0 * Math.cos(a), cy - r0 * Math.sin(a));
    g.lineTo(cx + r1 * Math.cos(a), cy - r1 * Math.sin(a));
    g.stroke();
    if (long) {
      g.font = '600 26px Bahnschrift, Consolas, sans-serif';
      g.fillText(`${deg}°`, cx + R(0.052) * Math.cos(a), cy - R(0.052) * Math.sin(a));
    }
  }
  g.globalAlpha = 0.28;
  g.lineWidth = 2;
  g.beginPath();
  g.arc(cx, cy, R(0.08), 0, Math.PI * 2);
  g.stroke();
  g.globalAlpha = 1;
}

/** 自发光小屏：按 key 变化动态重绘 */
function makeScreen(w, h, width, height) {
  const tex = drawnTexture(
    (g, cw, ch) => {
      g.fillStyle = '#02060a';
      g.fillRect(0, 0, cw, ch);
    },
    { w, h }
  );
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(1.35, 1.35, 1.35) }));
  return { mesh, tex, g: tex.image.getContext('2d'), w, h, key: '' };
}

function paint(scr, key, fn) {
  if (scr.key === key) return;
  scr.key = key;
  fn(scr.g, scr.w, scr.h);
  scr.tex.needsUpdate = true;
}

function drawScreen(g, w, h, title, big, small, color) {
  g.fillStyle = '#02060a';
  g.fillRect(0, 0, w, h);
  g.strokeStyle = 'rgba(111,230,255,0.3)';
  g.lineWidth = 2;
  g.strokeRect(3, 3, w - 6, h - 6);
  g.textBaseline = 'middle';
  g.textAlign = 'left';
  g.fillStyle = 'rgba(190,225,245,0.72)';
  g.font = '600 17px Bahnschrift, "Microsoft YaHei UI", sans-serif';
  g.fillText(title, 10, 19);
  g.fillStyle = color || '#7dffb0';
  g.font = '600 33px Bahnschrift, Consolas, monospace';
  g.fillText(big, 10, h * 0.58);
  g.fillStyle = 'rgba(190,225,245,0.5)';
  g.font = '600 14px Bahnschrift, Consolas, sans-serif';
  g.fillText(small, 10, h - 13);
}

/** CustomPlot 通用绘制：坐标轴 + 理论曲线 + 实测散点 + 工作点 */
function drawXY(plot, g, w, h, o) {
  const xr = o.xr;
  const yr = o.yr;
  const R = plot._axes(g, w, h, xr, yr, { xTicks: niceTicks(xr[0], xr[1], 5), yTicks: niceTicks(yr[0], yr[1], 4) });
  const X = (v) => R.x0 + (R.pw * (v - xr[0])) / (xr[1] - xr[0]);
  const Y = (v) => R.y0 + R.ph * (1 - (v - yr[0]) / (yr[1] - yr[0]));
  g.save();
  g.beginPath();
  g.rect(R.x0, R.y0, R.pw, R.ph);
  g.clip();
  g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
  if (o.zero) {
    g.strokeStyle = 'rgba(190,220,245,0.28)';
    g.lineWidth = 1;
    g.setLineDash([4, 4]);
    g.beginPath();
    g.moveTo(R.x0, Y(0));
    g.lineTo(R.x0 + R.pw, Y(0));
    g.stroke();
    g.setLineDash([]);
  }
  for (const ln of o.lines || []) {
    g.strokeStyle = ln.color;
    g.lineWidth = 1.7;
    g.lineJoin = 'round';
    g.shadowColor = ln.color;
    g.shadowBlur = 6;
    g.beginPath();
    const N = 140;
    for (let i = 0; i <= N; i++) {
      const x = xr[0] + ((xr[1] - xr[0]) * i) / N;
      const y = ln.fn(x);
      if (!isFinite(y)) continue;
      const px = X(x);
      const py = Y(Math.min(yr[1], Math.max(yr[0], y)));
      if (i === 0) g.moveTo(px, py);
      else g.lineTo(px, py);
    }
    g.stroke();
    g.shadowBlur = 0;
  }
  const p = o.pts;
  if (p && p.n > 0) {
    g.fillStyle = p.color;
    g.shadowColor = p.color;
    g.shadowBlur = 8;
    for (let k = 0; k < p.n; k++) {
      const x = p.xs[p.ix + k * p.stride];
      const y = p.ys[p.iy + k * p.stride];
      if (!isFinite(x) || !isFinite(y)) continue;
      g.beginPath();
      g.arc(X(x), Y(y), 2.5, 0, Math.PI * 2);
      g.fill();
    }
    g.shadowBlur = 0;
  }
  for (const mk of o.marks || []) {
    if (!isFinite(mk.x) || !isFinite(mk.y)) continue;
    const px = X(Math.min(xr[1], Math.max(xr[0], mk.x)));
    const py = Y(Math.min(yr[1], Math.max(yr[0], mk.y)));
    g.fillStyle = mk.color;
    g.shadowColor = mk.color;
    g.shadowBlur = 10;
    g.beginPath();
    g.arc(px, py, 3.3, 0, Math.PI * 2);
    g.fill();
    g.shadowBlur = 0;
    g.fillStyle = '#fff';
    g.beginPath();
    g.arc(px, py, 1.3, 0, Math.PI * 2);
    g.fill();
    if (mk.label) {
      g.fillStyle = mk.color;
      g.textAlign = 'left';
      g.textBaseline = 'bottom';
      g.fillText(mk.label, Math.min(px + 6, R.x0 + R.pw - 60), py - 3);
    }
  }
  g.restore();
}

export class HallExperiment extends Experiment {
  constructor(ctx) {
    super(ctx);
    Object.assign(this, meta);
    this.physicsDt = 1 / 240; // 固定步长：随机行走与指数建立都稳定
    this.historyInterval = 1 / 30;
    this.sampleInterval = 1 / 60;
    this.camera = { position: [0.44, 1.68, 1.62], target: [0, 1.18, 0] };
    this.activePreset = 'nsi';
    this._labels = [];
    this._cp = { vx: 0, vy: 0, vth: 0, tau: 0.05, halfL: P.SAMPLE_L / 2, halfW: P.SAMPLE_W / 2 };
    // 任务用的观察记录（不属于仿真状态，切换样品/重置后仍保留）
    this.obs = { rec: [null, null, null], angMask: 0, angDev: 0 };
    this._scrAcc = 0;
    this._bDirty = false;
    this.tips = [
      '拖拽气隙中的霍尔片，可以绕竖直轴旋转样品，改变它与磁场的夹角 φ。',
      '把磁感应强度 B 调成 0：载流子不再偏转，边缘电荷消失，霍尔电压归零。',
      '把 B 或电流 I 取负值：载流子偏向另一侧，霍尔电压的符号随之翻转。',
      '打开"扫场"：磁场从 −B_max 逐点扫到 +B_max，直线 U_H–B 的斜率就是 R_H·I/t。',
      '切换 N 型硅与 P 型锗：载流子偏向同一侧，但积累的电荷符号相反，所以霍尔电压符号相反。',
      '把半导体类型换成金属铜：载流子浓度高出 6 个数量级，霍尔电压小到纳伏量级。',
      '把温度 T 拖到 77 K：杂质电离不完全，载流子浓度骤降；迁移率则按 T^(−3/2) 升高。',
    ];
  }

  // ------------------------------------------------------------------ 参数
  defineParams() {
    return [
      { key: 'type', label: '半导体类型', type: 'select', options: [{ value: 0, label: 'N 型硅（电子）' }, { value: 1, label: 'P 型锗（空穴）' }, { value: 2, label: '金属铜（电子）' }], value: 0, group: '样品 · SAMPLE', reset: true, hint: '切换后载流子浓度取该材料典型值', onChange: (v) => this._onType(v) },
      { key: 'n', label: '载流子浓度 n（300 K）', unit: 'm⁻³', min: 1e20, max: 1e29, value: 1.0e22, log: true, format: (v) => v.toExponential(1), group: '样品 · SAMPLE', hint: '对数滑块：跨 9 个数量级', onChange: () => this._restartIfSweeping() },
      { key: 't', label: '霍尔片厚度 t', unit: 'mm', min: 0.1, max: 2, step: 0.05, value: 0.5, group: '样品 · SAMPLE', hint: 'U_H 与厚度成反比', onChange: () => this._restartIfSweeping() },
      { key: 'T', label: '温度 T', unit: 'K', min: 77, max: 600, step: 1, value: 300, group: '样品 · SAMPLE', hint: '影响载流子浓度与迁移率', onChange: () => this._restartIfSweeping() },
      { key: 'phi', label: '样品转角 φ', unit: '°', min: -90, max: 90, step: 1, value: 0, group: '样品 · SAMPLE', hint: '也可直接拖拽霍尔片', onChange: () => this._restartIfSweeping() },
      { key: 'I', label: '电流 I', unit: 'mA', min: -100, max: 100, step: 1, value: 20, group: '激励 · EXCITATION', hint: '负值即电流反向', onChange: () => this._restartIfSweeping() },
      { key: 'B', label: '磁感应强度 B', unit: 'T', min: -1.5, max: 1.5, step: 0.01, value: 0.5, group: '激励 · EXCITATION', hint: '沿气隙轴线，正值由后极指向前极', onChange: () => this._onB() },
      { key: 'sweep', label: '扫场', type: 'toggle', value: false, group: '扫场测量 · SWEEP', hint: '自动从 −B_max 扫到 +B_max 并记录 U_H', onChange: (v) => this._onSweep(v) },
      { key: 'Bmax', label: '扫场范围 B_max', unit: 'T', min: 0.1, max: 1.5, step: 0.05, value: 1.0, group: '扫场测量 · SWEEP', hint: '每点等待 4τ 后读数，共 21 点', onChange: () => this._restartIfSweeping() },
    ];
  }

  _set(o) {
    for (const [k, v] of Object.entries(o)) this.params[k] = v;
  }

  _onType(v) {
    const m = P.materialOf(v);
    this.params.n = m.n300;
    this.ctx.ui?.onParamChanged?.('n', m.n300);
  }

  _onB() {
    if (this.state[SW_PHASE] === 1) {
      this.state[SW_PHASE] = 0;
      this.params.sweep = false;
      this.ctx.ui?.onParamChanged?.('sweep', false);
      this.ctx.ui?.toast?.('已手动改变磁场：扫场中止', 'info', 2200);
    }
  }

  _onSweep(on) {
    if (on) this._startSweep();
    else {
      this.state[SW_PHASE] = 0;
      this.state[SW_N] = 0;
    }
  }

  _restartIfSweeping() {
    if (this.state[SW_PHASE] === 1) this._startSweep();
  }

  _startSweep() {
    const s = this.state;
    s[SW_PHASE] = 1;
    s[SW_K] = 0;
    s[SW_T] = 0;
    s[SW_N] = 0;
    s[SW_B] = this.params.B;
  }

  definePresets() {
    return [
      { id: 'nsi', name: 'N 型硅', desc: '多数载流子为电子（青色）：磁场开启后电子向一侧偏转并在边缘积累，建立霍尔电场；稳定后霍尔电压为负（−12.5 mV）。', apply: (e) => e._set({ type: 0, n: 1.0e22, t: 0.5, T: 300, phi: 0, I: 20, B: 0.5, sweep: false, Bmax: 1.0 }) },
      { id: 'pge', name: 'P 型锗', desc: '多数载流子为空穴（品红）：空穴同样偏向同一侧，但积累的是正电荷，霍尔电压为正（+125 mV，比硅大一个数量级）。', apply: (e) => e._set({ type: 1, n: 1.0e21, t: 0.5, T: 300, phi: 0, I: 20, B: 0.5, sweep: false, Bmax: 1.0 }) },
      { id: 'cu', name: '金属铜', desc: '自由电子浓度高达 8.5×10²⁸ m⁻³：同样条件下霍尔电压只有约 1.5 nV，比硅小 7 个数量级——金属的霍尔效应极难测量。', apply: (e) => e._set({ type: 2, n: 8.5e28, t: 0.5, T: 300, phi: 0, I: 20, B: 0.5, sweep: false, Bmax: 1.0 }) },
      { id: 'temp', name: '变温测量', desc: '把温度降到 77 K：杂质电离不完全，载流子浓度降到室温的 20% 左右，霍尔电压随之升高；迁移率按 T^(−3/2) 增大到室温的 7.5 倍。拖动温度滑块可在 77–600 K 之间观察三段变化。', apply: (e) => e._set({ type: 0, n: 1.0e21, t: 0.5, T: 77, phi: 0, I: 20, B: 0.5, sweep: false, Bmax: 1.0 }) },
      { id: 'sweep', name: '扫场测霍尔系数', desc: '磁场自动从 −1 T 逐点扫到 +1 T，每点等待电压稳定后读数，共 21 个点；对 U_H–B 做线性拟合，斜率 × t / I 就是霍尔系数。', apply: (e) => e._set({ type: 0, n: 1.0e22, t: 0.5, T: 300, phi: 0, I: 20, B: 0.5, sweep: true, Bmax: 1.0 }) },
      { id: 'angle', name: '角度依赖', desc: '样品绕竖直轴转过 60°：只有磁场的垂直分量起作用，霍尔电压降到 cos60° = 50%。转到 90° 时样品与磁场平行，霍尔电压为零。', apply: (e) => e._set({ type: 0, n: 1.0e22, t: 0.5, T: 300, phi: 60, I: 20, B: 0.5, sweep: false, Bmax: 1.0 }) },
    ];
  }

  defineActions() {
    return [
      { id: 'sweep', label: '重新扫场', primary: true, hint: '从 −B_max 到 +B_max 逐点测量 U_H', run: (e) => e.startSweep() },
      { id: 'settle', label: '跳到稳态', hint: '把霍尔电压直接设为稳态值，跳过建立过程', run: (e) => e.settle() },
      { id: 'zero', label: '转角归零', hint: '把样品转角 φ 调回 0°', run: (e) => e.setParam('phi', 0) },
      { id: 'clear', label: '清空扫场数据', run: (e) => e.clearSweep() },
    ];
  }

  defineTasks() {
    return [
      {
        id: 'sweep',
        title: '扫场测霍尔系数',
        prompt: '开启"扫场"，让磁场从 −B_max 逐点扫到 +B_max；用线性拟合得到的霍尔系数与理论值 1/(n·q) 的偏差须小于 2%。',
        hint: '点击"扫场测霍尔系数"预设（或打开"扫场"开关），等待约 25 秒；把时间倍率调到 4× 可以更快。',
        explain: 'U_H = R_H·I·B/t 对 B 是线性的：斜率 k = R_H·I/t，因此 R_H = k·t/I。用正负对称的磁场扫描可以抵消接触电势等与磁场无关的偏移量，这是霍尔测量的标准做法。',
        check: (e) => {
          const f = e.sweepFit();
          const n = e.state[SW_N];
          if (!f) return { done: false, progress: (0.5 * n) / NP_SWEEP, note: `已记录 ${n} / ${NP_SWEEP} 个点` };
          const ok = f.n >= NP_SWEEP - 2 && f.dev < 0.02;
          return {
            done: ok,
            progress: Math.min(0.5, (0.5 * f.n) / NP_SWEEP) + (f.dev < 0.02 ? 0.5 : 0),
            note: `R_H = ${fmtNum(f.RH, 3)} m³/C · 与理论偏差 ${(f.dev * 100).toFixed(2)}% · r² = ${f.r2.toFixed(5)}`,
          };
        },
      },
      {
        id: 'type',
        title: '判断载流子类型',
        prompt: '在相同的电流、磁场与厚度下分别测量 N 型硅与 P 型锗的霍尔电压，确认电压符号相反（电子为负、空穴为正）。',
        hint: '在"样品"里把半导体类型切到 N 型硅，运行到电压稳定；再切到 P 型锗，同样等电压稳定。两次测量的 I、B、t、φ 必须相同。',
        explain: '霍尔电压的符号只取决于载流子的电荷符号：U_H = I·B/(n·q·t)。注意电子与空穴在磁场中都偏向同一侧（由 I×B 决定），但积累的电荷符号相反，因此电压符号相反——这正是霍尔效应判断载流子类型的原理。',
        check: (e) => {
          const [a, b] = e.obs.rec;
          const same = !!a && !!b && Math.abs(a.k / b.k - 1) < 1e-6;
          const flip = !!a && !!b && a.sign !== b.sign;
          const c = (a ? 1 : 0) + (b ? 1 : 0) + (flip ? 1 : 0) + (same ? 1 : 0);
          let note = `N 型硅${a ? `（${a.sign < 0 ? '负' : '正'}号）` : '未测'} · P 型锗${b ? `（${b.sign < 0 ? '负' : '正'}号）` : '未测'}`;
          if (a && b && !same) note += ' · 两次的 I/B/t/φ 不一致';
          return { done: c === 4, progress: c / 4, note };
        },
      },
      {
        id: 'angle',
        title: '验证 U_H ∝ cosφ',
        prompt: '把样品依次转到 20°–40°、40°–60°、60°–78° 三个区间各测一次，确认 |U_H| 与 |U_H(0)|·cosφ 的偏差小于 2%。',
        hint: '直接拖动气隙中的霍尔片绕竖直轴旋转；每转到一个角度后等待约 1 秒让电压稳定。',
        explain: '只有垂直于样品的磁场分量 B·cosφ 产生洛伦兹力，平行于样品的分量不产生横向力，因此 U_H = R_H·I·B·cosφ/t。测出 U_H 随角度的余弦关系，可以检验霍尔电压确实来自垂直磁场分量。',
        check: (e) => {
          const m = e.obs.angMask;
          const c = ((m & 1) ? 1 : 0) + ((m & 2) ? 1 : 0) + ((m & 4) ? 1 : 0);
          return { done: c === 3, progress: c / 3, note: `已验证 ${c} / 3 个转角区间 · 当前偏差 ${(e.obs.angDev * 100).toFixed(2)}%` };
        },
      },
      {
        id: 'metal',
        title: '金属与半导体',
        prompt: '在相同电流、磁场与厚度下分别测量 N 型硅与金属铜的霍尔电压，确认铜的霍尔电压比硅小 1000 倍以上。',
        hint: '先在 N 型硅下等电压稳定，再把半导体类型切到"金属铜"，同样等电压稳定。两次测量的 I、B、t、φ 必须相同。',
        explain: 'U_H 与载流子浓度成反比。硅的 n ≈ 10²² m⁻³，而铜的自由电子浓度约 8.5×10²⁸ m⁻³，高出 6 个数量级，因此铜的霍尔电压只有纳伏量级——这也是霍尔效应主要用于半导体测量与器件的原因。',
        check: (e) => {
          const [a, , c] = e.obs.rec;
          if (!a || !c) return { done: false, progress: 0.25 * ((a ? 1 : 0) + (c ? 1 : 0)), note: `硅${a ? '已测' : '未测'} · 铜${c ? '已测' : '未测'}` };
          const same = Math.abs(a.k / c.k - 1) < 1e-6;
          const ratio = c.U / a.U;
          return {
            done: same && ratio < 1e-3,
            progress: (same ? 0.5 : 0.25) + (ratio < 1e-3 ? 0.5 : 0),
            note: same ? `U_H(铜)/U_H(硅) = ${sci(ratio, 2)}` : '两次的 I/B/t/φ 不一致，无法直接比较',
          };
        },
      },
      {
        id: 'temp',
        title: '变温测量',
        prompt: '把温度降到 150 K 以下并等电压稳定，确认迁移率满足 μ ∝ T^(−3/2)（与理论值偏差小于 2%）。',
        hint: '在"样品"里把温度 T 拖到 150 K 以下；观察右侧"迁移率 μ"读数与"变温曲线"图。',
        explain: '低温下晶格振动减弱，载流子被声子散射的概率下降，迁移率按 μ ∝ T^(−3/2) 升高；同时杂质电离不完全，载流子浓度下降。霍尔系数 R_H = 1/(n·q) 随浓度下降而增大，所以低温下霍尔电压反而变大。',
        check: (e) => {
          const q = e.params;
          const m = P.materialOf(q.type);
          const mu = e.state[MU];
          const ref = m.mu300 * (q.T / 300) ** m.muExp;
          const dev = ref > 0 ? Math.abs(mu / ref - 1) : 1;
          const cold = q.T <= 150;
          return {
            done: cold && dev < 0.02 && mu > 0,
            progress: cold ? 0.5 + (dev < 0.02 ? 0.5 : 0) : 0,
            note: `T = ${q.T.toFixed(0)} K · μ = ${fmtNum(mu, 3)} m²/(V·s) · 与理论偏差 ${(dev * 100).toFixed(2)}%`,
          };
        },
      },
    ];
  }

  defineKnowledge() {
    return [
      {
        title: '霍尔电压与霍尔系数',
        html: `霍尔片长 L、宽 w、厚 t，电流 I 沿长度方向，磁场 B 垂直于样品。稳态时洛伦兹力与霍尔电场力平衡：
        <div class="formula">q·v_d·B = q·E_H　→　U_H = E_H·w = I·B/(n·q·t)</div>
        <div class="formula">R_H = 1/(n·q)，　U_H = R_H·I·B/t</div>
        其中 <b>R_H 称为霍尔系数</b>，只由载流子浓度与电荷符号决定。测出 U_H、I、B、t 就能算出 R_H，进而得到载流子浓度 n = 1/(|R_H|·e)。`,
      },
      {
        title: '洛伦兹力与霍尔电场的平衡',
        html: `载流子以漂移速度 v_d 运动时受到洛伦兹力 <b>F_B = q·v_d×B</b>，方向垂直于电流与磁场。载流子向一侧偏转并在边缘积累，产生横向的霍尔电场，直到电场力与洛伦兹力平衡：
        <div class="formula">v_d = I/(n·|q|·w·t)，　tanθ_H = μ·B</div>
        霍尔角 θ_H 是载流子偏转方向与电流方向的夹角。迁移率 μ 越大、磁场越强，偏转越显著。稳态下
        <div class="formula">μ = |R_H|·σ</div>
        即由霍尔系数与电导率即可求出迁移率。`,
      },
      {
        title: '霍尔电压的建立过程',
        html: `磁场开启的瞬间，载流子开始偏转，边缘电荷逐渐积累，霍尔电压按一阶弛豫规律建立：
        <div class="formula">dU_H/dt = (U_H∞ − U_H)/τ_H，　U_H(t) = U_H∞·(1 − e<sup>−t/τ_H</sup>)</div>
        其中 <b>τ_H = ε/σ 是电荷弛豫时间</b>。对硅它只有 10⁻¹³ s 量级——真实过程瞬间完成。<br>画面中的建立过程放慢了约 12 个数量级（τ = 0.2 s），<b>仅作示意</b>，用来观察"偏转 → 积累 → 建立电场 → 横向漂移消失"的完整链条。`,
      },
      {
        title: '载流子类型与电压符号',
        html: `对同样的电流与磁场方向，<b>电子与空穴都偏向同一侧</b>（由 I×B 决定），但它们在边缘积累的电荷符号相反：
        <div class="formula">N 型（电子，q = −e）：U_H &lt; 0　　P 型（空穴，q = +e）：U_H &gt; 0</div>
        这就是霍尔效应判断载流子类型的方法。注意电子的漂移方向与电流方向相反，因此"载流子往哪边偏"与"电压符号"是两件事。`,
      },
      {
        title: '角度依赖与扫场测量',
        html: `只有垂直于样品的磁场分量产生横向洛伦兹力，因此样品绕竖直轴转过 φ 后：
        <div class="formula">U_H = R_H·I·B·cosφ/t</div>
        扫场测量时让 B 从 −B_max 逐点变到 +B_max，每点等待电压稳定后读数，再对 U_H–B 做线性拟合：
        <div class="formula">k = dU_H/dB = R_H·I/t　→　R_H = k·t/I</div>
        正负对称扫描可以抵消接触电势等与磁场无关的偏移量，是霍尔测量的标准做法。`,
      },
      {
        title: '变温测量：三个温区',
        html: `杂质半导体的载流子浓度随温度分三段变化：
        <div class="formula">杂质电离区：n 随 T 升高　·　饱和区：n ≈ 杂质浓度不变　·　本征区：n 指数上升</div>
        迁移率主要由晶格（声子）散射决定：
        <div class="formula">μ(T) = μ₃₀₀·(T/300)<sup>−3/2</sup></div>
        因此低温下 n 减小、μ 增大：霍尔电压 U_H ∝ 1/n 变大，而霍尔角 tanθ_H = μB 变小。金属的 n 几乎不随温度变化，μ ∝ T^(−1)。`,
      },
    ];
  }

  defineExtensions() {
    return [
      { q: '为什么霍尔电压与样品厚度成反比？', a: 'U_H = R_H·I·B/t：厚度越大，同样电流下电流密度 J = I/(w·t) 越小，漂移速度越慢，洛伦兹力越弱；同时电荷积累在上下两个面上，厚度越大两个面之间的"距离"越远。两者合起来使 U_H 与 t 成反比。所以薄膜样品的霍尔电压更大，测量更灵敏。' },
      { q: '铜的霍尔电压为什么这么小？', a: '金属的自由电子浓度约 10²⁸–10²⁹ m⁻³，比半导体高 6–7 个数量级，而 U_H ∝ 1/n。铜在 0.5 T、20 mA 下只有纳伏量级，需要极灵敏的电压表和精密的电流换向技术才能测出。' },
      { q: '霍尔效应有什么实际用途？', a: '霍尔传感器无处不在：电机与硬盘的磁场测量、电流钳表（非接触测电流）、汽车轮速与位置传感器、键盘与接近开关。半导体霍尔片还可以用来测量载流子浓度与迁移率，是半导体材料表征的基本手段。' },
      { q: '为什么扫场要从负磁场扫到正磁场？', a: '实际测量中电压表读数里除了霍尔电压，还有接触电势、整流效应等与磁场无关的偏移 U₀。U_H = U₀ + k·B：对正负对称的磁场取平均，偏移项被抵消，只留下霍尔电压。拟合直线的截距就是 U₀。' },
      { q: '画面里载流子的运动速度为什么与读数中的漂移速度不同？', a: '真实漂移速度从半导体的 0.5 m/s 到金属的 10⁻⁷ m/s 跨了 7 个数量级，无法同时看清。画面中的速度经过对数压缩（示意），只用于展示"漂移 + 偏转 + 散射"的微观图像；定量数据请以右侧读数为准。' },
      { q: '把样品转到 90° 会怎样？', a: '此时磁场平行于样品平面，垂直分量为零，洛伦兹力消失，霍尔电压为零。继续转过 90° 后垂直分量反向，霍尔电压符号翻转——这与把磁场反向是等效的。' },
    ];
  }

  defineGraphs() {
    this.plotUB = new CustomPlot({
      title: 'U_H – B（扫场实测点与理论直线）',
      xLabel: 'B (T)',
      yLabel: 'U_H',
      height: 172,
      legend: [
        { label: '理论直线', color: PALETTE.white },
        { label: '扫场实测点', color: PALETTE.cyan },
        { label: '当前工作点', color: PALETTE.green },
      ],
      draw: (g, w, h) => this._drawUB(g, w, h),
    });
    this.plotUI = new CustomPlot({
      title: 'U_H – I（霍尔电压随电流线性变化）',
      xLabel: 'I (mA)',
      yLabel: 'U_H',
      height: 160,
      legend: [
        { label: '理论直线', color: PALETTE.white },
        { label: '当前工作点', color: PALETTE.green },
      ],
      draw: (g, w, h) => this._drawUI(g, w, h),
    });
    this.plotUC = new CustomPlot({
      title: 'U_H – cosφ（角度依赖）',
      xLabel: 'cosφ',
      yLabel: 'U_H',
      height: 160,
      legend: [
        { label: '理论直线', color: PALETTE.white },
        { label: '当前工作点', color: PALETTE.green },
      ],
      draw: (g, w, h) => this._drawUC(g, w, h),
    });
    this.plotTemp = new CustomPlot({
      title: '载流子浓度与迁移率随温度（对 300 K 归一化）',
      xLabel: 'T (K)',
      yLabel: '相对值',
      height: 172,
      legend: [
        { label: 'n(T)/n(300K)', color: PALETTE.cyan },
        { label: 'μ(T)/μ(300K)', color: PALETTE.amber },
      ],
      draw: (g, w, h) => this._drawTemp(g, w, h),
    });
    const plotT = new LinePlot({
      title: '霍尔电压的建立过程',
      window: 12,
      yLabel: 'U_H',
      xLabel: 't (s)',
      height: 150,
      series: [
        { label: 'U_H（动态）', color: PALETTE.cyan, get: (e) => e.state[U_H] },
        { label: 'U_H∞（稳态）', color: PALETTE.white, get: (e) => e.state[U_INF] },
      ],
    });
    return [this.plotUB, this.plotUI, this.plotUC, this.plotTemp, plotT];
  }

  // ------------------------------------------------------------------ 场景
  _mesh(geo, material, cast = true, receive = true, parent = this.root) {
    const m = new THREE.Mesh(geo, material);
    m.castShadow = cast;
    m.receiveShadow = receive;
    parent.add(m);
    return m;
  }

  /** 回转体环（带倒角），轴线沿 Z 方向 */
  _ring(rIn, rOut, h, material, { bevel = 0.003, seg = 72, cast = true } = {}) {
    const pts = [
      new THREE.Vector2(rIn, -h / 2),
      new THREE.Vector2(rOut - bevel, -h / 2),
      new THREE.Vector2(rOut, -h / 2 + bevel),
      new THREE.Vector2(rOut, h / 2 - bevel),
      new THREE.Vector2(rOut - bevel, h / 2),
      new THREE.Vector2(rIn, h / 2),
      new THREE.Vector2(rIn, -h / 2),
    ];
    return this._mesh(new THREE.LatheGeometry(pts, seg).rotateX(Math.PI / 2), material, cast, true);
  }

  build() {
    const { mat } = this.ctx;
    this.allocState(N_STATE);

    // —— 底座 ——
    const base = this._mesh(new THREE.BoxGeometry(1.0, 0.03, 0.62), mat.blackAnodized);
    base.position.set(0, 0.015, 0);
    const boltGeo = new THREE.CylinderGeometry(0.008, 0.008, 0.006, 6);
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) {
        const b = this._mesh(boltGeo, mat.chrome);
        b.position.set(sx * 0.46, 0.033, sz * 0.27);
      }

    this._buildMagnet();
    this._buildProbe();
    this._buildInstruments();

    // —— 磁场：矢量箭头 + 气隙中的磁感线 ——
    this.arB = new VectorArrow({ color: C_B, radius: 0.0036, headLength: 0.03, headRadius: 0.0098, intensity: 1.7 });
    this.root.add(this.arB.group);
    this.fieldMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(C_B).multiplyScalar(1.1), transparent: true, opacity: 0.2, depthWrite: false });
    const flGeo = new THREE.CylinderGeometry(0.0007, 0.0007, 0.095, 6).rotateX(Math.PI / 2);
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2 + 0.45;
      const m = this._mesh(flGeo, this.fieldMat, false, false);
      m.position.set(0.098 * Math.cos(a), Y0 + 0.098 * Math.sin(a), 0);
    }

    // —— 空间标签（世界坐标）——
    const L = this.ctx.labels;
    const world = (x, y, z) => _w.set(x, y + LAB.benchY, z);
    this.labU = L.add({ text: () => `U_H = ${fmtVolt(this.state[U_H]).join(' ')}`, position: () => world(0, Y0 + 0.082, 0), color: 'white', offset: [0, -4] });
    this.labB = L.add({ text: () => `B = ${this.params.B.toFixed(2)} T`, position: () => world(0.09, Y0 + 0.045, 0.02), color: 'amber', cls: 'plain', offset: [0, -4] });
    this.labI = L.add({ text: () => `I = ${this.params.I.toFixed(0)} mA`, position: () => this._rotWorld(0, P.SAMPLE_W / 2 + 0.028, 0), color: 'white', cls: 'plain', offset: [0, -4] });
    this.labEdgeP = L.add({ text: () => this._edgeText(1), position: () => this._rotWorld(0.05, P.SAMPLE_W / 2 + 0.008, 0), color: 'red', cls: 'plain', offset: [0, -2] });
    this.labEdgeN = L.add({ text: () => this._edgeText(-1), position: () => this._rotWorld(0.05, -P.SAMPLE_W / 2 - 0.008, 0), color: 'blue', cls: 'plain', offset: [0, 12] });
    this.labPhi = L.add({ text: () => `φ = ${this.params.phi.toFixed(0)}°`, position: () => world(0.095, 0.075, 0.085), color: 'cyan', cls: 'plain', offset: [0, -2] });
    this._labels.push(this.labU, this.labB, this.labI, this.labEdgeP, this.labEdgeN, this.labPhi);

    // —— 拖拽：旋转霍尔片 ——
    const hit = new THREE.Mesh(new THREE.BoxGeometry(P.SAMPLE_L + 0.03, P.SAMPLE_W + 0.03, 0.024), new THREE.MeshBasicMaterial({ visible: false }));
    this.probe.add(hit);
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -(this.root.position.y + Y0));
    this.ctx.drag.add(hit, {
      plane,
      keepOffset: false,
      onStart: () => {
        this._wasPaused = this.ctx.app.sim.paused;
        this.ctx.app.sim.paused = true;
      },
      onDrag: (pt) => {
        const dx = pt.x - this.root.position.x;
        const dz = pt.z - this.root.position.z;
        if (Math.hypot(dx, dz) < 0.012) return;
        const a = Math.atan2(-dz, dx) / DEG;
        this.setParam('phi', Math.max(-90, Math.min(90, a)));
      },
      onEnd: () => {
        this.ctx.app.sim.paused = this._wasPaused;
        this.ctx.app.ui.syncTransport();
      },
      onHover: (on) => this.plateMat.emissive.setScalar(on ? 0.3 : 0),
    });
  }

  /** 电磁铁：两个同轴线圈 + 空心铁芯极靴 + 磁轭板 + 侧梁 + 立柱 */
  _buildMagnet() {
    const { mat } = this.ctx;
    const Y = Y0;
    const coilTex = drawnTexture(drawCoil, { w: 64, h: 64, wrap: true });
    coilTex.repeat.set(1, 18);
    const coilMat = new THREE.MeshStandardMaterial({ map: coilTex, metalness: 1, roughness: 0.42 });
    for (const s of [-1, 1]) {
      // 极靴（空心铁芯），极面朝向气隙
      const pole = this._ring(BORE, BORE + 0.02, 0.085, mat.steel, { bevel: 0.002 });
      pole.position.set(0, Y, s * (POLE_Z + 0.0425));
      const shoe = this._ring(BORE, BORE + 0.036, 0.012, mat.darkMetal, { bevel: 0.003 });
      shoe.position.set(0, Y, s * (POLE_Z + 0.006));
      // 线圈骨架与铜绕组
      for (const z of [0.058, 0.124]) {
        const fl = this._ring(BORE + 0.02, BORE + 0.074, 0.006, mat.plasticBlack, { bevel: 0.002 });
        fl.position.set(0, Y, s * z);
      }
      const coil = this._ring(BORE + 0.02, BORE + 0.066, 0.06, coilMat, { bevel: 0.004 });
      coil.position.set(0, Y, s * 0.091);
      // 磁轭板
      const yoke = this._ring(BORE, BORE + 0.09, 0.02, mat.darkMetal, { bevel: 0.004 });
      yoke.position.set(0, Y, s * 0.14);
      // 极性标记：N 极在后（z<0），S 极在前，磁场由 N 指向 S（+z）
      const tag = this._mesh(new THREE.BoxGeometry(0.03, 0.014, 0.004), s < 0 ? mat.plasticRed : mat.plasticBlue);
      tag.position.set(0, Y + BORE + 0.075, s * 0.151);
      // 线圈接线盒
      const tb = this._mesh(new THREE.BoxGeometry(0.035, 0.026, 0.03), mat.plasticBlack);
      tb.position.set(0.13, 0.155, s * 0.091);
      const lug = this._mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.012, 12).rotateX(Math.PI / 2), mat.brass);
      lug.position.set(0.13, 0.155, s * (0.091 + 0.02));
    }
    // 侧梁与立柱
    for (const sx of [-1, 1]) {
      const beam = this._mesh(new THREE.BoxGeometry(0.03, 0.06, 0.3), mat.darkMetal);
      beam.position.set(sx * 0.2, Y, 0);
      const post = this._mesh(new THREE.CylinderGeometry(0.016, 0.019, Y - 0.063, 24), mat.steel);
      post.position.set(sx * 0.2, 0.03 + (Y - 0.063) / 2, 0);
      const collar = this._mesh(new THREE.CylinderGeometry(0.028, 0.032, 0.02, 24), mat.darkMetal);
      collar.position.set(sx * 0.2, 0.04, 0);
    }
  }

  /** 转台 + 探针杆 + 霍尔片（四端引线）+ 载流子 + 电荷积累条 + 矢量 */
  _buildProbe() {
    const { mat } = this.ctx;
    const L = P.SAMPLE_L;
    const W = P.SAMPLE_W;
    // 转台（静止部分）与刻度盘
    const tt = this._mesh(new THREE.CylinderGeometry(0.08, 0.084, 0.02, 64), mat.darkMetal);
    tt.position.set(0, 0.04, 0);
    const ring = this._mesh(new THREE.TorusGeometry(0.088, 0.004, 10, 72).rotateX(Math.PI / 2), mat.chrome);
    ring.position.set(0, 0.034, 0);
    const dialTex = drawnTexture(drawDial, { w: 512, h: 512 });
    this.dial = new THREE.Mesh(
      new THREE.PlaneGeometry(DIAL_R * 2, DIAL_R * 2).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: dialTex, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false })
    );
    this.dial.position.set(0, 0.0512, 0);
    this.root.add(this.dial);

    // 可旋转的探针组件（原点 = 霍尔片中心）
    const g = (this.probe = new THREE.Group());
    g.position.set(0, Y0, 0);
    this.root.add(g);
    // 霍尔片：半透明深色薄片
    this.plateMat = new THREE.MeshPhysicalMaterial({ color: 0x0b1c2a, metalness: 0.15, roughness: 0.22, transparent: true, opacity: 0.62, depthWrite: false, envMapIntensity: 0.5 });
    const plate = this._mesh(new THREE.BoxGeometry(L, W, PLATE_T), this.plateMat, false, false, g);
    plate.renderOrder = 1;
    // 电极：两端电流电极 + 两侧霍尔电极
    const padGeo = new THREE.BoxGeometry(0.003, 0.016, 0.0034);
    for (const sx of [-1, 1]) {
      const p = this._mesh(padGeo, mat.gold, false, false, g);
      p.position.set(sx * (L / 2 + 0.0005), 0, 0);
    }
    const padGeo2 = new THREE.BoxGeometry(0.014, 0.003, 0.0034);
    for (const sy of [-1, 1]) {
      const p = this._mesh(padGeo2, mat.gold, false, false, g);
      p.position.set(0, sy * (W / 2 + 0.0005), 0);
    }
    // 陶瓷载片、探针杆、滑环与指针
    const carrier = this._mesh(new THREE.BoxGeometry(0.052, 0.007, 0.013), mat.ceramic, true, true, g);
    carrier.position.set(0, -W / 2 - 0.0055, 0);
    const stemLen = 0.2535;
    const stem = this._mesh(new THREE.CylinderGeometry(0.005, 0.005, stemLen, 20), mat.steel, true, true, g);
    stem.position.set(0, -W / 2 - 0.012 - stemLen / 2, 0);
    const hub = this._mesh(new THREE.CylinderGeometry(0.017, 0.021, 0.022, 28), mat.darkMetal, true, true, g);
    hub.position.set(0, -0.299, 0);
    const pointer = this._mesh(new THREE.BoxGeometry(0.034, 0.003, 0.005), mat.chrome, false, false, g);
    pointer.position.set(0.052, -0.303, 0);
    const tip = this._mesh(new THREE.ConeGeometry(0.004, 0.01, 12).rotateZ(-Math.PI / 2), mat.plasticRed, false, false, g);
    tip.position.set(0.072, -0.303, 0);
    // 四端引线（沿探针杆下引到滑环）
    const lead = (pts) => {
      const m = tubeCable(pts, 0.0009, mat.copper, { segments: 40, radial: 6 });
      g.add(m);
    };
    lead([[L / 2 + 0.001, 0, 0], [0.03, -0.03, 0.004], [0.0062, -0.09, 0.004], [0.0062, -0.288, 0.004]]);
    lead([[-L / 2 - 0.001, 0, 0], [-0.03, -0.03, -0.004], [-0.0062, -0.09, -0.004], [-0.0062, -0.288, -0.004]]);
    lead([[0, W / 2 + 0.001, 0], [0.006, W / 2 + 0.008, -0.004], [0.014, 0.0, -0.006], [0.0055, -0.09, -0.0055], [0.0055, -0.288, -0.0055]]);
    lead([[0, -W / 2 - 0.001, 0], [0.004, -W / 2 - 0.01, 0.005], [0.0055, -0.09, 0.0055], [0.0055, -0.288, 0.0055]]);

    // 边缘电荷积累条（红 + / 蓝 −），长度随 |U_H| 变化
    const barGeo = new THREE.BoxGeometry(1, 0.0036, 0.0044);
    this.barMat = [new THREE.MeshBasicMaterial({ color: 0xff5a5a }), new THREE.MeshBasicMaterial({ color: 0x4aa8ff })];
    this.bars = [1, -1].map((sy) => {
      const b = this._mesh(barGeo, this.barMat[0], false, false, g);
      b.position.set(0, sy * (W / 2 + 0.0036), PLATE_T / 2 + 0.0012);
      b.scale.x = 1e-4;
      return b;
    });

    // 载流子：发光小球（实例化）
    this.carMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(C_E).multiplyScalar(2.3) });
    this.carriers = new THREE.InstancedMesh(new THREE.SphereGeometry(0.0021, 10, 8), this.carMat, N_CAR);
    this.carriers.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.carriers.frustumCulled = false;
    g.add(this.carriers);
    this.carMark = this._mesh(new THREE.TorusGeometry(0.0042, 0.0007, 8, 28), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffffff).multiplyScalar(1.4) }), false, false, g);
    this.carMark.position.z = PLATE_T / 2 + 0.002;

    // 轨迹（少量代表载流子）
    this.trails = [];
    for (let k = 0; k < N_TRAIL; k++) {
      const t = new Trail({ max: 260, color: C_E, width: 1.7, fade: true, minStep: 0.0016, opacity: 0.8 });
      g.add(t.line);
      this.trails.push(t);
    }

    // 矢量（样品坐标系内）
    const mk = (color, r = 0.0024, hl = 0.02, hr = 0.0066, it = 1.7) => {
      const a = new VectorArrow({ color, radius: r, headLength: hl, headRadius: hr, intensity: it });
      g.add(a.group);
      return a;
    };
    this.arV = mk(C_E);
    this.arEH = mk(C_EH);
    this.arFB = mk(C_FB);
    this.arNet = mk(C_NET, 0.002, 0.016, 0.0056, 1.4);
    this.arI = mk(0xffffff, 0.0018, 0.016, 0.0054, 1.1);
  }

  /** 电流源、电压表、高斯计、励磁电源与线缆 */
  _buildInstruments() {
    const { mat } = this.ctx;
    // —— 恒流源（样品电流）——
    const cs = this._mesh(new THREE.BoxGeometry(0.26, 0.11, 0.16), mat.plasticBlack);
    cs.position.set(-0.32, 0.085, 0.2);
    const csFace = this._mesh(new THREE.BoxGeometry(0.24, 0.094, 0.004), mat.darkMetal);
    csFace.position.set(-0.32, 0.085, 0.281);
    this.scrI = makeScreen(256, 96, 0.115, 0.043);
    this.scrI.mesh.position.set(-0.365, 0.105, 0.2835);
    this.root.add(this.scrI.mesh);
    for (let k = 0; k < 2; k++) {
      const knob = this._mesh(new THREE.CylinderGeometry(0.012, 0.014, 0.014, 24).rotateX(Math.PI / 2), mat.steel);
      knob.position.set(-0.265, 0.118 - k * 0.04, 0.29);
      const cap = this._mesh(new THREE.CylinderGeometry(0.005, 0.005, 0.004, 16).rotateX(Math.PI / 2), mat.chrome);
      cap.position.set(-0.265, 0.118 - k * 0.04, 0.299);
    }
    for (const [x, m] of [
      [-0.375, mat.plasticRed],
      [-0.335, mat.plasticBlack],
    ]) {
      const t = this._mesh(new THREE.CylinderGeometry(0.007, 0.007, 0.016, 16).rotateX(Math.PI / 2), m);
      t.position.set(x, 0.052, 0.29);
      const b = this._mesh(new THREE.TorusGeometry(0.0075, 0.0016, 8, 24), mat.brass);
      b.position.set(x, 0.052, 0.298);
    }
    const led = this._mesh(new THREE.SphereGeometry(0.004, 12, 8), mat.glowGreen, false, false);
    led.position.set(-0.44, 0.132, 0.282);

    // —— 霍尔电压表 ——
    const vm = this._mesh(new THREE.BoxGeometry(0.24, 0.1, 0.15), mat.plasticBlack);
    vm.position.set(0.32, 0.08, 0.2);
    const vmFace = this._mesh(new THREE.BoxGeometry(0.22, 0.084, 0.004), mat.darkMetal);
    vmFace.position.set(0.32, 0.08, 0.276);
    this.scrU = makeScreen(256, 96, 0.12, 0.045);
    this.scrU.mesh.position.set(0.295, 0.1, 0.2785);
    this.root.add(this.scrU.mesh);
    for (const [x, m] of [
      [0.375, mat.plasticRed],
      [0.41, mat.plasticBlack],
    ]) {
      const t = this._mesh(new THREE.CylinderGeometry(0.007, 0.007, 0.016, 16).rotateX(Math.PI / 2), m);
      t.position.set(x, 0.052, 0.285);
      const b = this._mesh(new THREE.TorusGeometry(0.0075, 0.0016, 8, 24), mat.brass);
      b.position.set(x, 0.052, 0.293);
    }
    const knob = this._mesh(new THREE.CylinderGeometry(0.011, 0.013, 0.014, 24).rotateX(Math.PI / 2), mat.steel);
    knob.position.set(0.395, 0.1, 0.284);
    const led2 = this._mesh(new THREE.SphereGeometry(0.004, 12, 8), mat.glowGreen, false, false);
    led2.position.set(0.425, 0.118, 0.277);

    // —— 高斯计与探头 ——
    const gs = this._mesh(new THREE.BoxGeometry(0.16, 0.09, 0.12), mat.plasticBlack);
    gs.position.set(-0.4, 0.075, -0.16);
    this.scrB = makeScreen(256, 96, 0.1, 0.038);
    this.scrB.mesh.position.set(-0.4, 0.088, -0.0985);
    this.root.add(this.scrB.mesh);
    const gpost = this._mesh(new THREE.CylinderGeometry(0.008, 0.01, 0.38, 20), mat.steel);
    gpost.position.set(-0.33, 0.22, 0);
    const gfoot = this._mesh(new THREE.CylinderGeometry(0.03, 0.034, 0.016, 28), mat.darkMetal);
    gfoot.position.set(-0.33, 0.038, 0);
    const gclamp = this._mesh(new THREE.BoxGeometry(0.03, 0.026, 0.024), mat.darkMetal);
    gclamp.position.set(-0.33, 0.41, 0);
    const probe = this._mesh(new THREE.CylinderGeometry(0.0042, 0.0042, 0.3, 16).rotateZ(Math.PI / 2), mat.plasticBlack);
    probe.position.set(-0.21, 0.41, 0);
    const ptip = this._mesh(new THREE.CylinderGeometry(0.003, 0.0042, 0.018, 16).rotateZ(-Math.PI / 2), mat.brass);
    ptip.position.set(-0.052, 0.41, 0);

    // —— 励磁电源 ——
    const ps = this._mesh(new THREE.BoxGeometry(0.2, 0.1, 0.14), mat.plasticBlack);
    ps.position.set(0.4, 0.08, -0.16);
    this.scrC = makeScreen(256, 96, 0.11, 0.041);
    this.scrC.mesh.position.set(0.385, 0.095, -0.0885);
    this.root.add(this.scrC.mesh);
    for (const [x, m] of [
      [0.36, mat.plasticRed],
      [0.4, mat.plasticBlack],
    ]) {
      const t = this._mesh(new THREE.CylinderGeometry(0.007, 0.007, 0.016, 16).rotateX(Math.PI / 2), m);
      t.position.set(x, 0.05, -0.083);
    }

    // —— 线缆 ——
    const cable = (pts, r = 0.0036) => {
      const m = tubeCable(pts, r, mat.rubber, { segments: 56, radial: 8 });
      this.root.add(m);
      return m;
    };
    // 电流源 → 探针滑环
    cable([[-0.375, 0.052, 0.3], [-0.36, 0.038, 0.24], [-0.22, 0.036, 0.14], [-0.11, 0.036, 0.075], [-0.078, 0.04, 0.052]]);
    cable([[-0.335, 0.052, 0.3], [-0.32, 0.038, 0.23], [-0.2, 0.036, 0.1], [-0.12, 0.036, 0.02], [-0.092, 0.04, 0.0]]);
    // 电压表 → 探针滑环
    cable([[0.375, 0.052, 0.295], [0.36, 0.038, 0.24], [0.22, 0.036, 0.14], [0.11, 0.036, 0.075], [0.078, 0.04, 0.052]]);
    cable([[0.41, 0.052, 0.295], [0.4, 0.038, 0.23], [0.26, 0.036, 0.1], [0.13, 0.036, 0.02], [0.092, 0.04, 0.0]]);
    // 高斯计 → 探头
    cable([[-0.41, 0.11, -0.1], [-0.43, 0.16, -0.06], [-0.42, 0.3, -0.03], [-0.385, 0.405, -0.008], [-0.36, 0.41, 0]], 0.0032);
    // 励磁电源 → 两个线圈
    cable([[0.36, 0.05, -0.076], [0.34, 0.038, -0.02], [0.26, 0.038, 0.06], [0.18, 0.05, 0.09], [0.135, 0.142, 0.091]]);
    cable([[0.4, 0.05, -0.076], [0.36, 0.038, -0.09], [0.24, 0.038, -0.095], [0.16, 0.05, -0.092], [0.135, 0.142, -0.091]]);
  }

  // ------------------------------------------------------------------ 物理
  _initState() {
    const s = this.state;
    const q = this.params;
    const m = P.materialOf(q.type);
    const I = q.I * 1e-3;
    const t = q.t * 1e-3;
    const n = P.carrierDensity(m, q.n, q.T);
    const mu = P.mobilityAt(m, q.T);
    s[U_H] = 0; // 磁场"开启"后霍尔电压从零建立
    s[U_INF] = P.hallSteady(I, q.B * Math.cos(q.phi * DEG), n, m.q, t, 1);
    s[N_DENS] = n;
    s[MU] = mu;
    s[VD] = P.driftSpeed(I, n, m.q, P.SAMPLE_W, t);
    s[THETA] = P.hallAngle(mu, q.B * Math.cos(q.phi * DEG));
    s[SIGMA] = P.conductivity(n, m.q, mu);
    s[TAU] = P.relaxationTime(m, n, mu);
    s[SW_PHASE] = 0;
    s[SW_K] = 0;
    s[SW_T] = 0;
    s[SW_N] = 0;
    s[SW_B] = q.B;
    s[RNG] = 0x9e3779b9;
    P.initCarriers(s, CAR, N_CAR, RNG);
    if (q.sweep) this._startSweep();
    this._applyType();
  }

  _applyType() {
    const m = P.materialOf(this.params.type);
    const c = m.q > 0 ? C_H : C_E;
    this.carMat.color.set(c).multiplyScalar(2.3);
    for (const t of this.trails) t.baseColor.set(c);
  }

  _afterReset() {
    for (const t of this.trails) t.reset();
    this.scrI.key = '';
    this.scrU.key = '';
    this.scrB.key = '';
    this.scrC.key = '';
  }

  onSeek() {
    for (const t of this.trails) t.reset();
  }

  _afterRestore() {
    // 扫场进行中时磁场由状态决定，回溯后同步回参数
    if (this.state[SW_PHASE] > 0 && this.params.B !== this.state[SW_B]) {
      this.params.B = this.state[SW_B];
      this.ctx.ui?.onParamChanged?.('B', this.params.B);
    }
  }

  /** 扫场：逐点改变磁场，每点等待 4τ（首点 8τ）后记录 U_H */
  _sweepStep(h) {
    const s = this.state;
    const k = s[SW_K];
    const Bs = this.params.Bmax;
    const target = -Bs + (2 * Bs * k) / (NP_SWEEP - 1);
    const t = s[SW_T] + h;
    s[SW_T] = t;
    const from = s[SW_B];
    s[SW_B] = t < SW_RAMP ? from + (target - from) * (t / SW_RAMP) : target;
    this.params.B = s[SW_B];
    this._bDirty = true;
    const hold = (k === 0 ? 8 : 4) * P.TAU_VIS;
    if (t >= SW_RAMP + hold) {
      const o = PTS + s[SW_N] * 2;
      s[o] = target;
      s[o + 1] = s[U_H];
      s[SW_N] += 1;
      s[SW_K] = k + 1;
      s[SW_T] = 0;
      if (k + 1 >= NP_SWEEP) {
        s[SW_PHASE] = 2;
        const f = this.sweepFit();
        this.ctx.ui?.toast?.(`扫场完成：21 个点，R_H = ${f ? fmtNum(f.RH, 3) : '—'} m³/C`, 'good', 3600);
      }
    }
  }

  _step(h) {
    const s = this.state;
    const q = this.params;
    const m = P.materialOf(q.type);
    const sq = Math.sign(m.q);
    const I = q.I * 1e-3;
    const t = q.t * 1e-3;
    const cosPhi = Math.cos(q.phi * DEG);
    if (s[SW_PHASE] === 1) this._sweepStep(h);
    const Beff = q.B * cosPhi; // 只有垂直于样品的分量产生霍尔电压
    const n = P.carrierDensity(m, q.n, q.T);
    const mu = P.mobilityAt(m, q.T);
    const Uinf = P.hallSteady(I, Beff, n, m.q, t, 1);
    s[N_DENS] = n;
    s[MU] = mu;
    s[VD] = P.driftSpeed(I, n, m.q, P.SAMPLE_W, t);
    s[THETA] = P.hallAngle(mu, Beff);
    s[SIGMA] = P.conductivity(n, m.q, mu);
    s[TAU] = P.relaxationTime(m, n, mu);
    s[U_INF] = Uinf;
    s[U_H] = P.relax(s[U_H], Uinf, P.TAU_VIS, h); // 指数建立（解析解）

    // —— 载流子随机行走（示意：速度经对数压缩）——
    const vx = P.carrierDrift(I, n, m.q, P.SAMPLE_W, t);
    const vxv = VIS_V * visLen(vx, V_REF, 0.3, 2.0);
    const ratio = Uinf !== 0 ? s[U_H] / Uinf : 0;
    const tanVis = visLen(mu * Beff, MUB_REF, 0.15, 1.2);
    const cp = this._cp;
    cp.vx = vxv;
    cp.vy = P.transverseDrift(vxv, tanVis, 1, ratio, sq);
    cp.vth = 0.55 * Math.abs(vxv) + 0.006;
    P.stepCarriers(s, CAR, N_CAR, RNG, h, cp);
    // 励磁电流与电磁铁的嗡鸣：电流、磁场越大越响
    this.ctx.audio?.hum?.('hall', { freq: 50, gain: 0.005 + 0.018 * Math.min(1, Math.abs(q.I) / 100) + 0.012 * Math.min(1, Math.abs(q.B) / 1.5) });
    this._flags(I, cosPhi, n, m, t);
  }

  /** 任务用的观察记录：电压稳定后记下各材料的 |U_H|、符号与激励条件 */
  _flags(I, cosPhi, n, m, t) {
    const s = this.state;
    const q = this.params;
    const Uinf = s[U_INF];
    if (!(Math.abs(Uinf) > 1e-12)) return;
    if (Math.abs(s[U_H] - Uinf) > 0.02 * Math.abs(Uinf)) return; // 尚未稳定
    const o = this.obs;
    const r = o.rec[q.type] || (o.rec[q.type] = { U: 0, sign: 0, k: 0 });
    r.U = Math.abs(Uinf);
    r.sign = Math.sign(Uinf);
    r.k = Math.abs((I * q.B * cosPhi) / t); // 激励条件（不含 n、q）
    const a = Math.abs(q.phi);
    if (a >= 20 && Math.abs(cosPhi) > 0.25) {
      const U0 = Math.abs(P.hallSteady(I, q.B, n, m.q, t, 1));
      const dev = U0 > 0 ? Math.abs(Math.abs(s[U_H]) / (U0 * Math.abs(cosPhi)) - 1) : 1;
      o.angDev = dev;
      if (dev < 0.02) o.angMask |= a < 40 ? 1 : a < 60 ? 2 : 4;
    }
  }

  // ------------------------------------------------------------------ 操作
  startSweep() {
    if (!this.params.sweep) {
      this.setParam('sweep', true); // onChange 会启动扫场
      return;
    }
    this._startSweep();
    this.ctx.ui?.toast?.('已重新开始扫场', 'info', 1800);
  }

  settle() {
    const s = this.state;
    s[U_H] = s[U_INF];
    this.prev[U_H] = s[U_H];
  }

  clearSweep() {
    const s = this.state;
    s[SW_N] = 0;
    if (s[SW_PHASE] === 2) s[SW_PHASE] = 0;
  }

  /** 扫场数据的线性拟合结果 */
  sweepFit() {
    const s = this.state;
    const n = s[SW_N];
    if (n < 2) return null;
    const fit = P.linearFit(s, n, PTS, PTS + 1, 2);
    if (!fit) return null;
    const m = P.materialOf(this.params.type);
    const RH = P.hallFromSlope(fit.slope, this.params.I * 1e-3, this.params.t * 1e-3);
    const RHth = P.hallCoeff(s[N_DENS], m.q);
    const dev = RHth !== 0 ? Math.abs(RH / RHth - 1) : 0;
    return { n, slope: fit.slope, intercept: fit.intercept, r2: fit.r2, RH, RHth, dev };
  }

  // ------------------------------------------------------------------ 显示
  onShowChange(key, v) {
    if (key === 'vectors') {
      for (const a of [this.arB, this.arV, this.arEH, this.arFB, this.arNet, this.arI]) a.setVisible(v);
    } else if (key === 'trails') {
      for (const t of this.trails) t.setVisible(v);
    } else if (key === 'labels') {
      for (const l of this._labels) l.setVisible(v);
    }
  }

  _rotWorld(x, y, z) {
    const a = this.params.phi * DEG;
    const c = Math.cos(a);
    const s = Math.sin(a);
    return _w.set(x * c + z * s + this.root.position.x, y + Y0 + LAB.benchY, -x * s + z * c + this.root.position.z);
  }

  /** 边缘电荷符号：+1 上边缘 / −1 下边缘 */
  _edgeSign(side) {
    const q = this.params;
    const m = P.materialOf(q.type);
    const d = Math.sign(q.I * q.B * Math.cos(q.phi * DEG));
    if (d === 0) return 0;
    // 载流子积累的一侧：edge = −sign(I·B⊥)；该侧电荷符号 = sign(q)
    const edge = -d;
    return (side > 0 ? edge : -edge) * Math.sign(m.q);
  }

  _edgeText(side) {
    const sg = this._edgeSign(side);
    return sg > 0 ? '＋ 正电荷积累' : sg < 0 ? '－ 负电荷积累' : '';
  }

  // ------------------------------------------------------------------ 画面同步
  sync(alpha, realDt = 1 / 60) {
    const s = this.state;
    const q = this.params;
    const m = P.materialOf(q.type);
    const sq = Math.sign(m.q);
    const phi = q.phi * DEG;
    const I = q.I * 1e-3;
    const B = q.B;
    const t = q.t * 1e-3;
    const Beff = B * Math.cos(phi);
    const U = this.s(U_H, alpha);
    const Uinf = s[U_INF];
    this.probe.rotation.y = phi;
    if (this._bDirty) {
      this._bDirty = false;
      this.ctx.ui?.onParamChanged?.('B', q.B);
    }

    // —— 载流子与轨迹 ——
    const zc = PLATE_T / 2 + 0.002;
    const halfL = P.SAMPLE_L / 2;
    for (let k = 0; k < N_CAR; k++) {
      const o = CAR + k * 3;
      let x = this.s(o, alpha);
      let y = this.s(o + 1, alpha);
      if (Math.abs(s[o] - this.prev[o]) > halfL) x = s[o]; // 环绕时不做插值
      if (k < N_TRAIL) {
        const tr = this.trails[k];
        if (Math.abs(s[o] - this.prev[o]) > halfL) tr.reset();
        tr._push(x, y, zc);
        tr.update();
      }
      _m4.makeTranslation(x, y, zc);
      this.carriers.setMatrixAt(k, _m4);
      if (k === 0) this.carMark.position.set(x, y, zc);
    }
    this.carriers.instanceMatrix.needsUpdate = true;

    // —— 矢量 ——
    const zf = PLATE_T / 2 + 0.003;
    const vx = P.carrierDrift(I, s[N_DENS], m.q, P.SAMPLE_W, t);
    const lenV = 0.036 * Math.abs(visLen(vx, V_REF, 0.3, 2.0));
    this.arV.set(_v.set(0, 0, zf), _w.set(Math.sign(vx) * lenV, 0, 0));
    const lenFB = 0.034 * Math.abs(visLen(Uinf, U_REF, 0.25, 1.6));
    const dIB = Math.sign(I * Beff);
    this.arFB.set(_v.set(-0.024, 0, zf), _w.set(0, -dIB * lenFB, 0));
    const kEH = Uinf !== 0 ? U / Uinf : 0;
    this.arEH.set(_v.set(0, 0, zf), _w.set(0, Math.sign(U) * lenFB * Math.abs(kEH), 0));
    const dU = Uinf !== 0 ? (U - Uinf) / Uinf : 0;
    this.arNet.set(_v.set(0.024, 0, zf), _w.set(0, sq * Math.sign(dU) * lenFB * Math.abs(dU), 0));
    const lenI = I !== 0 ? 0.02 + 0.045 * Math.min(1, Math.abs(I) / 0.1) : 0;
    this.arI.set(_v.set(-Math.sign(I) * (halfL + 0.004), P.SAMPLE_W / 2 + 0.017, 0), _w.set(Math.sign(I) * lenI, 0, 0));
    const lenB = Math.abs(B) > 1e-6 ? 0.05 + 0.09 * Math.min(1, Math.abs(B) / 1.5) : 0;
    this.arB.set(_v.set(0.09, Y0 + 0.03, -0.048), _w.set(0, 0, Math.sign(B) * lenB));
    this.fieldMat.opacity = 0.04 + 0.26 * Math.min(1, Math.abs(B) / 1.5);

    // —— 边缘电荷积累条 ——
    const frac = Uinf !== 0 ? Math.min(1, Math.abs(U) / Math.abs(Uinf)) : 0;
    const mag = 0.3 + 0.7 * Math.min(1, Math.max(0, (Math.log10(Math.abs(Uinf) + 1e-15) + 9) / 6));
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? 1 : -1;
      const sg = this._edgeSign(side);
      const b = this.bars[i];
      b.scale.x = Math.max(1e-4, P.SAMPLE_L * frac * mag);
      b.visible = sg !== 0 && frac > 0.002;
      if (sg !== 0) this.barMat[i].color.set(sg > 0 ? 0xff5a5a : 0x4aa8ff).multiplyScalar(0.5 + 1.5 * frac * mag);
    }

    // —— 仪器显示屏（限频重绘）——
    this._scrAcc += realDt;
    if (this._scrAcc > 0.1) {
      this._scrAcc = 0;
      const fi = `${q.I.toFixed(1)}`;
      paint(this.scrI, fi, (g, w, h) => drawScreen(g, w, h, '恒流源 · 样品电流', `${fi} mA`, 'CC 模式 · 输出 ON', '#7dffb0'));
      const fv = fmtVolt(U);
      paint(this.scrU, `${fv[0]}${fv[1]}`, (g, w, h) => drawScreen(g, w, h, '霍尔电压表', `${fv[0]} ${fv[1]}`, 'AUTO 量程 · 高阻输入', '#6fe6ff'));
      const fb = B.toFixed(3);
      paint(this.scrB, fb, (g, w, h) => drawScreen(g, w, h, '高斯计', `${fb} T`, '探头 · 轴向分量', '#ffb454'));
      const fc = (B / K_COIL).toFixed(3);
      paint(this.scrC, fc, (g, w, h) => drawScreen(g, w, h, '励磁电源', `${fc} A`, `B = ${K_COIL} T/A · 线圈`, '#ffb454'));
    }

    // —— 标签可见性 ——
    const lab = this.show.labels;
    const hasU = Math.abs(Uinf) > 1e-12;
    this.labU.setVisible(lab);
    this.labB.setVisible(lab && Math.abs(B) > 1e-6);
    this.labI.setVisible(lab && I !== 0);
    this.labEdgeP.setVisible(lab && hasU && this._edgeSign(1) !== 0);
    this.labEdgeN.setVisible(lab && hasU && this._edgeSign(-1) !== 0);
    this.labPhi.setVisible(lab);
  }

  // ------------------------------------------------------------------ 图像
  _drawUB(g, w, h) {
    const q = this.params;
    const s = this.state;
    const m = P.materialOf(q.type);
    const k = (q.I * 1e-3 * Math.cos(q.phi * DEG)) / (s[N_DENS] * m.q * q.t * 1e-3);
    const Bs = Math.max(0.1, q.Bmax);
    const Umax = Math.abs(k * Bs);
    drawXY(this.plotUB, g, w, h, {
      xr: [-Bs * 1.05, Bs * 1.05],
      yr: Umax > 0 ? [-1.2 * Umax, 1.2 * Umax] : [-1e-3, 1e-3],
      zero: true,
      lines: [{ fn: (x) => k * x, color: PALETTE.white }],
      pts: { xs: s, ys: s, n: s[SW_N], ix: PTS, iy: PTS + 1, stride: 2, color: PALETTE.cyan },
      marks: [{ x: q.B, y: s[U_H], color: PALETTE.green, label: fmtVolt(s[U_H]).join(' ') }],
    });
  }

  _drawUI(g, w, h) {
    const q = this.params;
    const s = this.state;
    const m = P.materialOf(q.type);
    const k = (q.B * Math.cos(q.phi * DEG)) / (s[N_DENS] * m.q * q.t * 1e-3); // U_H = k·I
    const Umax = Math.abs(k * 0.1);
    drawXY(this.plotUI, g, w, h, {
      xr: [-105, 105],
      yr: Umax > 0 ? [-1.15 * Umax, 1.15 * Umax] : [-1e-3, 1e-3],
      zero: true,
      lines: [{ fn: (x) => k * x * 1e-3, color: PALETTE.white }],
      marks: [{ x: q.I, y: s[U_H], color: PALETTE.green, label: fmtVolt(s[U_H]).join(' ') }],
    });
  }

  _drawUC(g, w, h) {
    const q = this.params;
    const s = this.state;
    const m = P.materialOf(q.type);
    const U0 = (q.I * 1e-3 * q.B) / (s[N_DENS] * m.q * q.t * 1e-3); // φ = 0 时的霍尔电压
    const Umax = Math.abs(U0);
    drawXY(this.plotUC, g, w, h, {
      xr: [0, 1.05],
      yr: Umax > 0 ? [-1.15 * Umax, 1.15 * Umax] : [-1e-3, 1e-3],
      zero: true,
      lines: [{ fn: (x) => U0 * x, color: PALETTE.white }],
      marks: [{ x: Math.cos(q.phi * DEG), y: s[U_H], color: PALETTE.green, label: `φ = ${q.phi.toFixed(0)}°` }],
    });
  }

  _drawTemp(g, w, h) {
    const q = this.params;
    const m = P.materialOf(q.type);
    const n300 = P.carrierDensity(m, q.n, 300);
    const mu300 = P.mobilityAt(m, 300);
    const fn = (T) => P.carrierDensity(m, q.n, T) / n300;
    const fm = (T) => P.mobilityAt(m, T) / mu300;
    drawXY(this.plotTemp, g, w, h, {
      xr: [77, 600],
      yr: [0, 8],
      zero: true,
      lines: [
        { fn, color: PALETTE.cyan },
        { fn: fm, color: PALETTE.amber },
      ],
      marks: [
        { x: q.T, y: fn(q.T), color: PALETTE.cyan, label: `n = ${fmtNum(fn(q.T), 3)}` },
        { x: q.T, y: fm(q.T), color: PALETTE.amber, label: `μ = ${fmtNum(fm(q.T), 3)}` },
      ],
    });
  }

  // ------------------------------------------------------------------ 读数
  readouts() {
    const s = this.state;
    const q = this.params;
    const m = P.materialOf(q.type);
    const n = s[N_DENS];
    const mu = s[MU];
    const RH = P.hallCoeff(n, m.q);
    const U = s[U_H];
    const fv = fmtVolt(U);
    const fu = fmtVolt(s[U_INF]);
    const f = this.sweepFit();
    const out = [
      { label: '霍尔电压 U_H', value: fv[0], unit: fv[1], tone: 'a' },
      { label: '稳态值 U_H∞', value: fu[0], unit: fu[1] },
      { label: '霍尔系数 R_H', value: sciHtml(RH, 3), unit: 'm³/C', html: true, tone: RH < 0 ? 'b' : 'warn' },
      { label: '载流子浓度 n', value: sciHtml(n, 3), unit: 'm⁻³', html: true },
      { label: '漂移速度 v_d', value: fmtNum(s[VD], 3), unit: 'm/s' },
      { label: '迁移率 μ', value: fmtNum(mu, 3), unit: 'm²/(V·s)' },
      { label: '霍尔角 θ_H', value: (s[THETA] / DEG).toFixed(2), unit: '°', tone: 'good' },
      { label: '电流 I', value: q.I.toFixed(1), unit: 'mA' },
      { label: '磁感应强度 B', value: q.B.toFixed(3), unit: 'T' },
      { label: '电导率 σ', value: sciHtml(s[SIGMA], 3), unit: 'S/m', html: true },
      { label: '样品转角 φ', value: q.phi.toFixed(1), unit: '°' },
      { label: '温度 T', value: q.T.toFixed(0), unit: 'K' },
      { label: '载流子类型', value: m.carrier, tone: m.q < 0 ? 'b' : 'warn' },
      { label: '电荷弛豫时间 τ_H（真实值，画面为示意）', value: sciHtml(s[TAU], 2), unit: 's', html: true },
    ];
    if (f) {
      out.push({ label: '扫场拟合 R_H', value: sciHtml(f.RH, 3), unit: 'm³/C', html: true, tone: f.dev < 0.02 ? 'good' : 'warn' });
      out.push({ label: '扫场拟合偏差', value: `${(f.dev * 100).toFixed(2)}%`, tone: f.dev < 0.02 ? 'good' : 'warn' });
    }
    return out;
  }

  series() {
    const s = this.state;
    const q = this.params;
    const m = P.materialOf(q.type);
    return {
      UH: s[U_H],
      Uinf: s[U_INF],
      RH: P.hallCoeff(s[N_DENS], m.q),
      n: s[N_DENS],
      vd: s[VD],
      mu: s[MU],
      thetaH: s[THETA],
      sigma: s[SIGMA],
      I_mA: q.I,
      B: q.B,
      phi_deg: q.phi,
      T: q.T,
      sweepN: s[SW_N],
    };
  }
}

export function create(ctx) {
  return new HallExperiment(ctx);
}
