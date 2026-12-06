// ============================================================================
// 实验 · 亥姆霍兹线圈
// 传统教具难以呈现：轴线上磁场随位置变化的完整曲线、"为什么间距等于半径时最均匀"、
// 以及反亥姆霍兹线圈（磁阱）中心场为零却存在场梯度
//   · 物理内核：src/experiments/helmholtz/physics.js（轴线解析解 + 毕奥-萨伐尔离轴场）
//   · 画面：两个同轴铜线圈 + 可拖拽霍尔探针 + 三维磁场矢量
// ============================================================================
import * as THREE from 'three';
import { Experiment, sci } from '../../core/experiment.js';
import { LinePlot, CustomPlot, PALETTE } from '../../core/plotting.js';
import { VectorArrow } from '../../core/interact.js';
import { LAB } from '../../core/environment.js';
import * as P from './physics.js';

export const meta = {
  id: 'helmholtz',
  name: '亥姆霍兹线圈',
  en: 'HELMHOLTZ COILS',
  tagline: '间距等于半径：得到一段均匀磁场',
};

const BASE_T = 0.02;
const Y0 = 0.22; // 线圈轴线高度

const _w = new THREE.Vector3();
const _v = new THREE.Vector3();
const _n = new THREE.Vector3();

export class HelmholtzExperiment extends Experiment {
  constructor(ctx) {
    super(ctx);
    Object.assign(this, meta);
    this.camera = { position: [0.16, 1.62, 1.14], target: [0, 1.14, 0] };
    this.activePreset = 'helmholtz';
    this._dragPlane = new THREE.Plane();
    this._labels = [];
    this._pts = [];
    this._curve = [];
    this._arrows = [];
    this._unif = null;
    this._unifKey = '';
    this._bKey = '';
    this.tips = [
      '把间距调到等于半径：中心附近磁场最均匀，这是亥姆霍兹条件。',
      '拖动霍尔探针沿轴线移动：读数随位置变化，中心处最大。',
      '把间距拉大到 2 倍半径：中心场强下降，均匀区明显变窄。',
      '把两个线圈的电流反向（反亥姆霍兹）：中心磁场为零，但两侧有场梯度——这就是磁阱的原理。',
      '增加匝数或电流：磁场按比例增强，曲线形状完全不变。',
      '点"扫描轴线"：探针自动扫过整条轴线，测出完整的 B–z 曲线。',
    ];
  }

  // ------------------------------------------------------------------ 参数
  defineParams() {
    const rebuild = (v, e) => e._rebuild();
    return [
      { key: 'R', label: '线圈半径 R', unit: 'cm', min: 5, max: 15, step: 0.5, value: 10, group: '线圈 · COILS', hint: '改变后重建线圈', reset: true, onChange: rebuild },
      { key: 'd', label: '线圈间距 d', unit: 'cm', min: 2, max: 30, step: 0.5, value: 10, group: '线圈 · COILS', hint: 'd = R 时最均匀', reset: true, onChange: rebuild },
      { key: 'N', label: '每个线圈匝数 N', unit: '匝', min: 10, max: 500, step: 10, value: 130, group: '线圈 · COILS', hint: '磁场与匝数成正比' },
      { key: 'I', label: '电流 I', unit: 'A', min: 0, max: 5, step: 0.05, value: 1, group: '激励 · CURRENT', hint: '两个线圈电流相同' },
      { key: 'anti', label: '反向电流（反亥姆霍兹）', type: 'toggle', value: false, group: '激励 · CURRENT', hint: '两线圈电流反向：中心场为零' },
      { key: 'z', label: '探针位置 z', unit: 'cm', min: -20, max: 20, step: 0.1, value: 0, group: '测量 · PROBE', hint: '也可直接拖拽探针' },
      { key: 'rate', label: '时间流速', unit: '×', min: 0.2, max: 2, step: 0.1, value: 1, group: '测量 · PROBE', hint: '放慢后可以看清探针移动' },
    ];
  }

  _set(o) {
    for (const [k, v] of Object.entries(o)) this.params[k] = v;
  }

  definePresets() {
    return [
      { id: 'helmholtz', name: '亥姆霍兹条件（d = R）', desc: 'R = d = 10 cm、N = 130、I = 1 A：中心磁场约 1.17 mT，均匀区最宽。', apply: (e) => e._set({ R: 10, d: 10, N: 130, I: 1, anti: false, z: 0, rate: 1 }) },
      { id: 'wide', name: '间距过大（d = 2R）', desc: 'd = 20 cm：中心场强下降，中心附近出现"双峰"，均匀区明显变窄。', apply: (e) => e._set({ R: 10, d: 20, N: 130, I: 1, anti: false, z: 0, rate: 1 }) },
      { id: 'close', name: '间距过小（d = R/2）', desc: 'd = 5 cm：两个线圈的场叠加更强，但均匀区变窄。', apply: (e) => e._set({ R: 10, d: 5, N: 130, I: 1, anti: false, z: 0, rate: 1 }) },
      { id: 'anti', name: '反亥姆霍兹（磁阱）', desc: '两线圈电流反向：中心磁场为零，两侧场强随位置线性变化——原子磁阱的基本构型。', apply: (e) => e._set({ R: 10, d: 10, N: 130, I: 1, anti: true, z: 0, rate: 1 }) },
      { id: 'strong', name: '强磁场', desc: 'N = 500、I = 3 A：磁场按比例增强，曲线形状不变。', apply: (e) => e._set({ R: 10, d: 10, N: 500, I: 3, anti: false, z: 0, rate: 1 }) },
      { id: 'small', name: '小线圈（R = 5 cm）', desc: '半径减半：同样的匝数与电流，中心磁场翻倍。', apply: (e) => e._set({ R: 5, d: 5, N: 130, I: 1, anti: false, z: 0, rate: 1 }) },
    ];
  }

  defineActions() {
    return [
      { id: 'scan', label: '扫描轴线', primary: true, hint: '探针自动从 −1.5R 扫到 +1.5R 并记录 B–z 曲线', run: (e) => e.startScan() },
      { id: 'record', label: '记录当前点', hint: '把探针位置与测得的磁场记入测量表', run: (e) => e.record() },
      { id: 'clear', label: '清空测量数据', run: (e) => e.clearData() },
    ];
  }

  // ------------------------------------------------------------------ 教学数据
  defineTasks() {
    return [
      {
        id: 'center',
        title: '验证亥姆霍兹条件下的中心磁场',
        prompt: '把间距 d 调到等于半径 R：中心磁场应等于 (4/5)^{3/2}·μ₀NI/R（偏差小于 1%）。',
        hint: '用"亥姆霍兹条件"预设；读数里的"理论中心场"就是 (4/5)^{3/2}·μ₀NI/R。',
        explain: '两个线圈的场在中心叠加：d = R 时 B(0) = 2·(μ₀NI/2)·R²/(R² + R²/4)^{3/2} = (4/5)^{3/2}·μ₀NI/R。',
        check: (e) => {
          const s = e.state;
          const q = e.params;
          const p = e._p();
          const ref = P.helmholtzCenter(p);
          const dev = ref > 0 ? Math.abs(s[P.S.B0] / ref - 1) : 1;
          const ok = Math.abs(q.d - q.R) < 0.01 && dev < 0.01;
          return {
            done: ok,
            progress: Math.abs(q.d - q.R) < 0.01 ? Math.min(0.95, 0.6 + 0.35 * (1 - Math.min(1, dev / 0.05))) : 0.3,
            note: `d = ${q.d} cm，R = ${q.R} cm：B(0) = ${(s[P.S.B0] * 1e3).toFixed(4)} mT，理论 ${(ref * 1e3).toFixed(4)} mT，偏差 ${(dev * 100).toFixed(3)}%`,
          };
        },
      },
      {
        id: 'uniform',
        title: '测量均匀区宽度',
        prompt: '在 d = R 时读出 1% 均匀区的半宽：它应不小于 0.1R（中心附近 20% 半径范围内磁场变化小于 1%）。',
        hint: '均匀区越宽，越适合做"匀强磁场"实验（霍尔效应、磁光效应等）。',
        explain: 'd = R 时 B(z) 在中心的二阶导数为零，磁场曲线在中心附近最平坦，所以均匀区最宽。',
        check: (e) => {
          const s = e.state;
          const q = e.params;
          const ok = Math.abs(q.d - q.R) < 0.01 && s[P.S.ZU] >= 0.1 * q.R * 0.01;
          return {
            done: ok,
            progress: Math.abs(q.d - q.R) < 0.01 ? (ok ? 1 : 0.6) : 0.3,
            note: `d = ${q.d} cm：1% 均匀区半宽 ${(s[P.S.ZU] * 100).toFixed(2)} cm（R = ${q.R} cm）`,
          };
        },
      },
      {
        id: 'wide',
        title: '间距偏离时均匀区变窄',
        prompt: '把间距调到 2R：1% 均匀区半宽应小于 d = R 时的 60%。',
        hint: '间距过大时两个线圈的场峰分开，中心出现"凹坑"。',
        explain: '均匀性取决于 B(z) 在中心附近的展开：只有 d = R 时二阶项消失，其余间距都会出现二阶项，均匀区随之变窄。',
        check: (e) => {
          const s = e.state;
          const q = e.params;
          const p = e._p();
          const zuR = P.uniformHalfWidth({ ...p, d: p.R });
          const ok = Math.abs(q.d - 2 * q.R) < 0.01 && s[P.S.ZU] < 0.6 * zuR;
          return {
            done: ok,
            progress: Math.abs(q.d - 2 * q.R) < 0.01 ? (ok ? 1 : 0.6) : 0.3,
            note: `d = ${q.d} cm：均匀区半宽 ${(s[P.S.ZU] * 100).toFixed(2)} cm（d = R 时 ${(zuR * 100).toFixed(2)} cm）`,
          };
        },
      },
      {
        id: 'trap',
        title: '反亥姆霍兹线圈与磁阱',
        prompt: '打开"反向电流"：中心磁场应为零（小于 1 μT），而探针偏离中心 5 cm 时场强不为零。',
        hint: '反亥姆霍兹线圈在中心产生"零场 + 线性梯度"，是磁阱（冷原子俘获）的基本构型。',
        explain: '两线圈电流反向时，它们在中心的场相互抵消；但在偏离中心处，一侧线圈的场更强，于是出现沿轴线的场梯度。',
        check: (e) => {
          const s = e.state;
          const q = e.params;
          const p = e._p();
          const b5 = Math.abs(P.fieldAxis({ ...p, z: 0.05 }, 0.05));
          const ok = q.anti && Math.abs(s[P.S.B0]) < 1e-6 && b5 > 1e-5;
          return {
            done: ok,
            progress: q.anti ? (Math.abs(s[P.S.B0]) < 1e-6 && b5 > 1e-5 ? 1 : 0.6) : 0.25,
            note: `反向电流：中心场 ${(s[P.S.B0] * 1e6).toFixed(3)} μT，z = 5 cm 处 ${(b5 * 1e3).toFixed(4)} mT`,
          };
        },
      },
    ];
  }

  defineKnowledge() {
    return [
      {
        title: '圆电流轴线上的磁场',
        html: `半径 R、匝数 N、电流 I 的圆线圈，在轴线上距圆心 z 处：
        <div class="formula">B(z) = <span class="frac"><span>μ₀·N·I·R²</span><span>2·(R² + z²)^{3/2}</span></span></div>
        圆心处 B = μ₀NI/(2R)；远离线圈时按 1/z³ 衰减。`,
      },
      {
        title: '亥姆霍兹条件',
        html: `两个同轴线圈相距 d 时，轴线上磁场是两者的叠加。令 d = R：
        <div class="formula">B(0) = <span class="frac"><span>4</span><span>5</span></span>^{3/2}·<span class="frac"><span>μ₀·N·I</span><span>R</span></span> ≈ 0.7155·<span class="frac"><span>μ₀·N·I</span><span>R</span></span></div>
        此时 B(z) 在中心的二阶导数为零，中心附近磁场最平坦——这就是亥姆霍兹条件。`,
      },
      {
        title: '均匀区',
        html: `匀强磁场的"均匀程度"用场强相对变化来衡量：
        <div class="formula"><span class="frac"><span>|B(z) − B(0)|</span><span>B(0)</span></span> &lt; 1%</div>
        d = R 时 1% 均匀区半宽约 0.1R–0.15R；间距偏离 R 后均匀区迅速变窄。`,
      },
      {
        title: '反亥姆霍兹线圈与磁阱',
        html: `两线圈电流反向时：
        <div class="formula">B(z) = <span class="frac"><span>μ₀NI</span><span>2</span></span>·[R²/(R² + (z + d/2)²)^{3/2} − R²/(R² + (z − d/2)²)^{3/2}]</div>
        中心 B = 0，但存在线性场梯度——原子在磁场中能量随场强变化，梯度力可以把原子俘获在中心。`,
      },
      {
        title: '量级估算',
        html: `实验室常见参数：R = 10 cm、N = 130 匝、I = 1 A：
        <div class="formula">B(0) ≈ 0.7155 × 4π×10⁻⁷ × 130 × 1 / 0.1 ≈ 1.17 mT</div>
        地球磁场约 50 μT，所以亥姆霍兹线圈可以产生比地磁场强二十多倍的匀强磁场。`,
      },
    ];
  }

  defineExtensions() {
    return [
      { q: '为什么 d = R 时最均匀？', a: '把 B(z) 在中心按 z 的幂展开：d = R 时二阶项系数为零，只剩四阶项，所以中心附近最平坦。' },
      { q: '为什么不用一个线圈？', a: '单个线圈的场在中心附近按 1/z² 变化，均匀性差；两个线圈适当间距可以抵消二阶项，得到更宽的均匀区。' },
      { q: '线圈半径越小越好吗？', a: '半径越小中心场越强（∝ 1/R），但均匀区也按比例变窄（∝ R）。要兼顾场强与均匀区就要选合适的半径。' },
      { q: '反亥姆霍兹线圈为什么能俘获原子？', a: '原子磁矩在磁场中的能量与场强有关，场强为零处能量最低；梯度力把原子推向中心，形成磁阱。' },
      { q: '如何产生更强的匀强磁场？', a: '增加匝数与电流（受发热限制），或改用超导线圈；也可以把多对线圈组合成"四极"构型。' },
      { q: '磁场方向怎么判断？', a: '右手螺旋定则：四指沿电流方向弯曲，拇指指向线圈中心的磁场方向；两个线圈电流同向时中心场同向叠加。' },
    ];
  }

  defineGraphs() {
    return [
      new LinePlot({
        title: '探针处的磁感应强度 B（随探针移动）',
        window: 20,
        yLabel: 'mT',
        xLabel: 't (s)',
        series: [{ label: 'B', color: PALETTE.cyan, get: (e) => e.state[P.S.B] * 1e3 }],
      }),
      new CustomPlot({
        title: '轴线磁场 B(z)：理论曲线 + 测量点',
        height: 190,
        xLabel: 'z (cm)',
        yLabel: 'B (mT)',
        draw: function (g, w, h, e) {
          const p = e._p();
          const span = Math.max(0.2, p.R * 1.6);
          const bmax = Math.max(1e-9, P.axisMax(p)) * 1e3;
          const bmin = Math.min(0, P.fieldAxis(p, -span) * 1e3, P.fieldAxis(p, span) * 1e3);
          const R = this._axes(g, w, h, [-span * 100, span * 100], [bmin * 1.1, bmax * 1.15], { xTicks: [-15, -10, -5, 0, 5, 10, 15], yTicks: null });
          const X = (v) => R.x0 + (R.pw * (v + span * 100)) / (2 * span * 100);
          const Y = (v) => R.y0 + (R.ph * (1 - (v - bmin * 1.1) / (bmax * 1.15 - bmin * 1.1)));
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          g.strokeStyle = 'rgba(111,230,255,0.6)';
          g.lineWidth = 1.5;
          g.beginPath();
          for (let i = 0; i <= 140; i++) {
            const z = -span + (2 * span * i) / 140;
            const b = P.fieldAxis(p, z) * 1e3;
            if (i === 0) g.moveTo(X(z * 100), Y(b));
            else g.lineTo(X(z * 100), Y(b));
          }
          g.stroke();
          g.fillStyle = PALETTE.amber;
          for (const pt of e._curve) {
            g.beginPath();
            g.arc(X(pt.z * 100), Y(pt.b * 1e3), 2, 0, Math.PI * 2);
            g.fill();
          }
          g.strokeStyle = '#f2fbff';
          g.lineWidth = 1;
          g.beginPath();
          g.moveTo(X(e.state[P.S.Z] * 100), R.y0);
          g.lineTo(X(e.state[P.S.Z] * 100), R.y0 + R.ph);
          g.stroke();
          g.restore();
        },
      }),
      new CustomPlot({
        title: '均匀性 B(z)/B(0)（1% 均匀区）',
        height: 190,
        xLabel: 'z / R',
        yLabel: 'B / B(0)',
        draw: function (g, w, h, e) {
          const p = e._p();
          const B0 = P.fieldCenter(p);
          const R = this._axes(g, w, h, [-1, 1], [0.8, 1.1], { xTicks: [-1, -0.5, 0, 0.5, 1], yTicks: [0.8, 0.9, 1.0, 1.1] });
          const X = (v) => R.x0 + (R.pw * (v + 1)) / 2;
          const Y = (v) => R.y0 + (R.ph * (1 - (v - 0.8) / 0.3));
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          // 1% 带
          g.fillStyle = 'rgba(125,255,176,0.12)';
          g.fillRect(R.x0, Y(1.01), R.pw, Y(0.99) - Y(1.01));
          if (Math.abs(B0) > 1e-12) {
            g.strokeStyle = PALETTE.cyan;
            g.lineWidth = 1.6;
            g.beginPath();
            for (let i = 0; i <= 120; i++) {
              const z = -1 + (2 * i) / 120;
              const v = P.fieldAxis(p, z * p.R) / B0;
              if (i === 0) g.moveTo(X(z), Y(Math.max(0.8, Math.min(1.1, v))));
              else g.lineTo(X(z), Y(Math.max(0.8, Math.min(1.1, v))));
            }
            g.stroke();
          }
          const zu = e.state[P.S.ZU] / p.R;
          g.strokeStyle = PALETTE.green;
          g.setLineDash([4, 3]);
          for (const sgn of [-1, 1]) {
            g.beginPath();
            g.moveTo(X(sgn * zu), R.y0);
            g.lineTo(X(sgn * zu), R.y0 + R.ph);
            g.stroke();
          }
          g.setLineDash([]);
          g.restore();
        },
      }),
      new CustomPlot({
        title: '1% 均匀区半宽随间距 d 的变化（d = R 时最大）',
        height: 190,
        xLabel: 'd / R',
        yLabel: '均匀区半宽 / R',
        draw: function (g, w, h, e) {
          const p = e._p();
          const pts = e._unifCurve();
          const top = Math.max(0.05, ...pts.map((q) => q.zu)) * 1.2;
          const R = this._axes(g, w, h, [0.2, 3], [0, top], { xTicks: [0.5, 1, 1.5, 2, 2.5, 3], yTicks: null });
          const X = (v) => R.x0 + (R.pw * (v - 0.2)) / 2.8;
          const Y = (v) => R.y0 + R.ph * (1 - v / top);
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          g.strokeStyle = PALETTE.violet;
          g.lineWidth = 1.6;
          g.beginPath();
          pts.forEach((q, i) => (i ? g.lineTo(X(q.d), Y(q.zu)) : g.moveTo(X(q.d), Y(q.zu))));
          g.stroke();
          g.strokeStyle = PALETTE.green;
          g.setLineDash([4, 3]);
          g.beginPath();
          g.moveTo(X(1), R.y0);
          g.lineTo(X(1), R.y0 + R.ph);
          g.stroke();
          g.setLineDash([]);
          g.strokeStyle = '#f2fbff';
          g.beginPath();
          g.moveTo(X(p.d / p.R), R.y0);
          g.lineTo(X(p.d / p.R), R.y0 + R.ph);
          g.stroke();
          g.restore();
        },
      }),
    ];
  }

  /** 均匀区半宽随 d/R 的变化（带缓存，避免每帧重算） */
  _unifCurve() {
    const q = this.params;
    const key = `${q.R}|${q.N}|${q.I}|${q.anti}`;
    if (this._unif && this._unifKey === key) return this._unif;
    const p = this._p();
    const out = [];
    for (let k = 0.2; k <= 3.001; k += 0.1) {
      const pp = { ...p, d: k * p.R };
      // 粗步长版本（每帧只画一条曲线，不必用 0.002R 的细步长）
      const B0 = P.fieldCenter(pp);
      let zu = 0;
      if (Math.abs(B0) > 1e-15) {
        const step = p.R * 0.01;
        for (let z = step; z <= p.R * 2.5; z += step) {
          if (Math.abs(P.fieldAxis(pp, z) / B0 - 1) > 0.01) {
            zu = (z - step) / p.R;
            break;
          }
          zu = z / p.R;
        }
      }
      out.push({ d: k, zu });
    }
    this._unif = out;
    this._unifKey = key;
    return out;
  }

  // ------------------------------------------------------------------ 场景
  build() {
    const { mat } = this.ctx;
    this.allocState(P.S.N);
    this.gun = mat.darkMetal.clone();
    this.gun.color.setHex(0x343940);
    this.gun.roughness = 0.62;
    this.gun.userData.shared = false;
    this.boardMat = mat.std({ color: 0x1c2026, metalness: 0.3, roughness: 0.5 });
    this.boardMat.userData.shared = false;
    this.copper = mat.copper.clone();
    this.copper.userData.shared = false;
    this.steel = mat.std({ color: 0x9aa0a8, metalness: 1, roughness: 0.25 });
    this.steel.userData.shared = false;
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.7, BASE_T, 0.2), this.boardMat);
    base.position.set(0, BASE_T / 2, 0);
    base.castShadow = true;
    base.receiveShadow = true;
    this.root.add(base);
    // 轴线（细虚线感的浅色细棒）
    const axis = new THREE.Mesh(new THREE.CylinderGeometry(0.0012, 0.0012, 0.62, 8).rotateZ(Math.PI / 2), this.steel);
    axis.position.set(0, Y0, 0);
    this.root.add(axis);
    this._rebuild();
    // 磁场矢量（水平面内的网格）
    this._arrows = [];
    for (let ix = -3; ix <= 3; ix++) {
      for (let iz = -1; iz <= 1; iz++) {
        const a = new VectorArrow({ color: 0x6fe6ff, radius: 0.0022, headLength: 0.016, headRadius: 0.006, intensity: 1.6 });
        this.root.add(a.group);
        this._arrows.push({ a, x: ix * 0.07, z: iz * 0.07 });
      }
    }
    // 空间标签
    const L2 = this.ctx.labels;
    const world = (x, y, z) => _w.set(x, y + LAB.benchY, z);
    this.labZ = L2.add({ text: () => `z = ${(this.state[P.S.Z] * 100).toFixed(1)} cm · B = ${(this.state[P.S.B] * 1e3).toFixed(3)} mT`, position: () => world(this.state[P.S.Z], Y0 + 0.05, 0), color: 'cyan', offset: [0, -6] });
    this.labC = L2.add({ text: () => `中心 B(0) = ${(this.state[P.S.B0] * 1e3).toFixed(3)} mT · 1% 均匀区 ±${(this.state[P.S.ZU] * 100).toFixed(1)} cm`, position: () => world(0, Y0 + this.params.R / 100 + 0.05, 0), color: 'amber', offset: [0, -4] });
    this.labHit = L2.add({ text: () => '拖拽探针沿轴线移动', position: () => world(0, 0.03, 0.1), color: 'white', cls: 'plain', offset: [0, -2] });
    this._labels.push(this.labZ, this.labC, this.labHit);
  }

  /** 重建线圈与探针（半径、间距变化时调用） */
  _rebuild() {
    const q = this.params;
    const R = q.R / 100;
    const d = q.d / 100;
    if (this._coils) {
      this.root.remove(this._coils);
      this._coils.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
      });
    }
    this.ctx.drag.clear();
    const g = new THREE.Group();
    this.root.add(g);
    this._coils = g;
    for (const sx of [-1, 1]) {
      const x = (sx * d) / 2;
      const coil = new THREE.Mesh(new THREE.TorusGeometry(R, 0.012, 16, 72).rotateY(Math.PI / 2), this.copper);
      coil.position.set(x, Y0, 0);
      coil.castShadow = true;
      g.add(coil);
      // 线圈骨架与支柱
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.01, Y0 - R - BASE_T, 16), this.gun);
      post.position.set(x, BASE_T + (Y0 - R - BASE_T) / 2, 0);
      post.castShadow = true;
      g.add(post);
      const clamp = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.02, 0.03), this.gun);
      clamp.position.set(x, Y0 - R, 0);
      g.add(clamp);
    }
    // 霍尔探针
    const probe = new THREE.Group();
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.012, 0.026), this.gun);
    head.castShadow = true;
    probe.add(head);
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, Y0 - BASE_T - 0.006, 12), this.steel);
    stem.position.set(0, -(Y0 - BASE_T - 0.006) / 2 - 0.006, 0);
    probe.add(stem);
    const foot = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.012, 0.03), this.gun);
    foot.position.set(0, -(Y0 - BASE_T) + 0.006, 0);
    probe.add(foot);
    probe.position.set(0, Y0, 0);
    g.add(probe);
    this._probe = probe;
    this._geoKey = `${q.R}|${q.d}`;
    this.ctx.drag.add(probe, {
      plane: () => this._dragPlane.setFromNormalAndCoplanarPoint(_v.set(0, 0, 1), _w.set(0, Y0 + LAB.benchY, 0)),
      keepOffset: false,
      onStart: (pt) => this._applyGrab(pt),
      onDrag: (pt) => this._applyGrab(pt),
      onEnd: () => this.ctx.ui?.onParamChanged?.('z', this.params.z),
    });
    this.sync(1, 0);
  }

  _applyGrab(pt) {
    const z = Math.max(-20, Math.min(20, pt.x * 100));
    this.params.z = Math.round(z * 10) / 10;
    this.armTasks();
  }

  // ------------------------------------------------------------------ 物理
  _p() {
    const q = this.params;
    return { R: q.R / 100, d: q.d / 100, N: q.N, I: q.I, anti: !!q.anti, z: q.z / 100 };
  }

  _initState() {
    P.initHelmholtz(this.state, this._p());
  }

  _afterReset() {
    this._pts = [];
    this._curve = [];
    this._scan = null;
    this._bKey = '';
    const key = `${this.params.R}|${this.params.d}`;
    if (this._geoKey !== key) this._rebuild();
  }

  _step(h) {
    const q = this.params;
    const hEff = h * q.rate;
    // 扫描：探针匀速扫过轴线
    if (this._scan) {
      const sc = this._scan;
      sc.t += hEff;
      const span = 1.5 * (q.R / 100);
      const pos = -span + (2 * span * sc.t) / sc.dur;
      if (pos >= span) {
        q.z = span * 100;
        this._scan = null;
        this.ctx.ui?.toast?.('轴线扫描完成：B–z 曲线已记录', 'good', 2400);
      } else q.z = pos * 100;
      this.ctx.ui?.onParamChanged?.('z', q.z);
    }
    const p = this._p();
    const key = `${q.R}|${q.d}|${q.N}|${q.I}|${q.anti}`;
    const changed = key !== this._bKey;
    if (changed) {
      this._bKey = key;
      this._curve = [];
    }
    P.stepHelmholtz(this.state, p, hEff, changed);
    // 记录 B–z 曲线上的点
    const z = this.state[P.S.Z];
    const last = this._curve[this._curve.length - 1];
    if (!last || Math.abs(z - last.z) > 0.002) {
      this._curve.push({ z, b: this.state[P.S.B] });
      if (this._curve.length > 400) this._curve.shift();
    }
  }

  startScan() {
    const q = this.params;
    this._scan = { t: 0, dur: 6 };
    q.z = -1.5 * q.R;
    this.ctx.ui?.onParamChanged?.('z', q.z);
    this.ctx.ui?.toast?.('开始扫描轴线：探针从 −1.5R 移动到 +1.5R', 'info', 2400);
  }

  record() {
    const s = this.state;
    const q = this.params;
    this._pts.push({ z: s[P.S.Z] * 100, b: s[P.S.B] * 1e3, d: q.d, R: q.R, anti: !!q.anti });
    if (this._pts.length > 30) this._pts.shift();
    this.ctx.ui?.toast?.(`已记录：z = ${(s[P.S.Z] * 100).toFixed(1)} cm，B = ${(s[P.S.B] * 1e3).toFixed(4)} mT`, 'good', 2400);
  }

  clearData() {
    this._pts = [];
    this._curve = [];
    this.ctx.ui?.toast?.('测量数据已清空', 'info', 1800);
  }

  // ------------------------------------------------------------------ 画面同步
  sync(alpha = 1) {
    const s = this.state;
    const q = this.params;
    const p = this._p();
    const z = this.s(P.S.Z, alpha);
    if (this._probe) this._probe.position.set(z, Y0, 0);
    // 磁场矢量
    const show = this.show.vectors;
    const bmax = Math.max(1e-9, s[P.S.BMAX]);
    for (const it of this._arrows) {
      it.a.setVisible(show);
      if (!show) continue;
      const [bx, by, bz] = P.fieldAt(p, it.x, 0, it.z, 32);
      const m = Math.hypot(bx, by, bz);
      if (m < 1e-12) {
        it.a.set(_w.set(it.x, Y0, it.z), _v.set(0, 0, 0));
        continue;
      }
      const len = Math.min(0.06, 0.012 + (0.05 * m) / bmax);
      it.a.set(_w.set(it.x, Y0, it.z), _v.set((bx / m) * len, (by / m) * len, (bz / m) * len));
    }
    const lab = this.show.labels;
    for (const l of this._labels) l.setVisible(lab);
  }

  onShowChange(key, v) {
    if (key === 'labels') for (const l of this._labels) l.setVisible(v);
  }

  // ------------------------------------------------------------------ 读数
  readouts() {
    const s = this.state;
    const q = this.params;
    const p = this._p();
    const list = [
      { label: '探针位置 z', value: (s[P.S.Z] * 100).toFixed(2), unit: 'cm', tone: 'a' },
      { label: '探针处磁场 B', value: (s[P.S.B] * 1e3).toFixed(4), unit: 'mT', tone: 'b' },
      { label: '中心磁场 B(0)', value: (s[P.S.B0] * 1e3).toFixed(4), unit: 'mT' },
      { label: 'B(z)/B(0)', value: Math.abs(s[P.S.B0]) > 1e-12 ? (s[P.S.B] / s[P.S.B0]).toFixed(4) : '—', unit: '' },
      { label: '亥姆霍兹理论中心场', value: (P.helmholtzCenter(p) * 1e3).toFixed(4), unit: 'mT' },
      { label: '1% 均匀区半宽', value: (s[P.S.ZU] * 100).toFixed(2), unit: 'cm', tone: 'good' },
      { label: '均匀区半宽 / R', value: (s[P.S.ZU] / p.R).toFixed(3), unit: '' },
      { label: '轴线最大场强（|z| ≤ R）', value: (s[P.S.BMAX] * 1e3).toFixed(4), unit: 'mT' },
      { label: '线圈磁矩 m = N·I·πR²', value: sci(p.N * p.I * Math.PI * p.R * p.R, 3), unit: 'A·m²' },
      { label: '间距 / 半径 d/R', value: (p.d / p.R).toFixed(2), unit: '', tone: Math.abs(p.d - p.R) < 0.005 ? 'good' : '' },
      { label: '电流方向', value: q.anti ? '反向（反亥姆霍兹）' : '同向（亥姆霍兹）', unit: '' },
    ];
    if (this._pts.length) {
      const r = this._pts[this._pts.length - 1];
      list.push({ label: '最近记录：z / B', value: `${r.z.toFixed(1)} / ${r.b.toFixed(3)}`, unit: 'cm · mT', tone: 'good' });
    }
    return list;
  }

  series() {
    const s = this.state;
    const q = this.params;
    return {
      z: s[P.S.Z],
      B: s[P.S.B],
      B0: s[P.S.B0],
      uniform_halfwidth: s[P.S.ZU],
      d_over_R: q.d / q.R,
      I: q.I,
      N: q.N,
      anti: q.anti ? 1 : 0,
    };
  }
}

export function create(ctx) {
  return new HelmholtzExperiment(ctx);
}
