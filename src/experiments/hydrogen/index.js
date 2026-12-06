// ============================================================================
// 实验 · 氢原子光谱与玻尔模型
// 传统教具难以呈现：巴尔末线系各条谱线的波长与强度、能级量子化与激发阈值、
// 以及"谱线位置 → 里德伯常数"的定量拟合
//   · 物理内核：src/experiments/hydrogen/physics.js（玻尔能级 + 光栅分光 + 谱线轮廓）
//   · 画面：左侧玻尔原子模型（电子在能级间跃迁并放出光子），右侧放电管 + 光栅 + 可拖拽望远镜
// ============================================================================
import * as THREE from 'three';
import { Experiment, DEG, sci } from '../../core/experiment.js';
import { LinePlot, CustomPlot, PALETTE } from '../../core/plotting.js';
import { LAB } from '../../core/environment.js';
import { drawnTexture } from '../../core/textures.js';
import * as P from './physics.js';

export const meta = {
  id: 'hydrogen',
  name: '氢原子光谱',
  en: 'HYDROGEN SPECTRUM',
  tagline: '玻尔能级与巴尔末线系',
};

const BASE_T = 0.02;
const Y0 = 0.13; // 光轴高度
const AX = -0.3; // 原子模型中心 x
const AY = 0.27; // 原子模型中心 y
const ORB = (n) => 0.0035 * n * n; // 轨道半径（示意，按 n² 比例）
const X_TUBE = 0.03; // 放电管中心
const X_SLIT = 0.12;
const X_GRAT = 0.15;
const ARM = 0.22; // 望远镜臂长
const STRIP_W = 0.46;
const STRIP_X = 0.12;
const STRIP_Y = 0.42;
const WL_MIN = 380e-9;
const WL_MAX = 780e-9;

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _d = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _w = new THREE.Vector3();
const _v = new THREE.Vector3();

/** 把单位高度（沿 Y）的圆柱摆到 a→b 两点之间 */
function setSeg(mesh, ax, ay, az, bx, by, bz) {
  _a.set(ax, ay, az);
  _b.set(bx, by, bz);
  mesh.position.copy(_a).add(_b).multiplyScalar(0.5);
  _d.copy(_b).sub(_a);
  const len = _d.length();
  mesh.scale.set(1, len, 1);
  mesh.quaternion.setFromUnitVectors(_up, _d.normalize());
}

export class HydrogenExperiment extends Experiment {
  constructor(ctx) {
    super(ctx);
    Object.assign(this, meta);
    this.camera = { position: [-0.04, 1.52, 1.5], target: [-0.04, 1.15, 0] };
    this.activePreset = 'balmer';
    this._dragPlane = new THREE.Plane();
    this._labels = [];
    this._pts = [];
    this._specKey = '';
    this.tips = [
      '放电管里的氢原子被激发后，电子从高能级跃迁回低能级并放出光子——每条谱线对应一次跃迁。',
      '巴尔末线系（n₁ = 2）是可见光：Hα 656 nm（红）、Hβ 486 nm（青）、Hγ 434 nm（蓝）、Hδ 410 nm（紫）。',
      '拖动望远镜臂：探测器读数随角度变化，谱线处出现峰值——谱线位置满足 m·λ = d·sinθ。',
      '把电子能量调到 10.2–12 eV：只有 n = 2 能被激发，可见光全部消失（只剩紫外赖曼 α）。',
      '点"自动寻峰"可以自动把望远镜转到最近的谱线峰值位置。',
      '记录几条谱线后，"里德伯拟合"图会给出 1/λ 与 (1/n₁² − 1/n₂²) 的直线，斜率就是里德伯常数。',
    ];
  }

  // ------------------------------------------------------------------ 参数
  defineParams() {
    return [
      { key: 'n1', label: '下能级 n₁（线系）', type: 'select', value: 2, options: [1, 2, 3, 4, 5].map((n) => ({ value: n, label: `n₁ = ${n}（${P.seriesName(n)}系）` })), group: '跃迁 · TRANSITION', hint: '决定线系：1 赖曼 / 2 巴尔末 / 3 帕邢', reset: true },
      { key: 'n2', label: '上能级 n₂', type: 'select', value: 3, options: [2, 3, 4, 5, 6, 7].map((n) => ({ value: n, label: `n₂ = ${n}` })), group: '跃迁 · TRANSITION', hint: '玻尔模型中电子所在的激发态', reset: true },
      { key: 'd', label: '光栅常数 d', unit: 'nm', min: 500, max: 2000, step: 50, value: 1000, group: '分光 · SPECTROMETER', hint: 'd 越大，同样波长对应的衍射角越小' },
      { key: 'theta', label: '望远镜转角 θ', unit: '°', min: 0, max: 70, step: 0.05, value: 41, group: '分光 · SPECTROMETER', hint: '也可直接拖拽望远镜臂' },
      { key: 'order', label: '衍射级次 m', type: 'select', value: 1, options: [1, 2].map((m) => ({ value: m, label: `m = ${m}` })), group: '分光 · SPECTROMETER', hint: 'm·λ = d·sinθ' },
      { key: 'slit', label: '狭缝宽度', unit: 'mm', min: 0.05, max: 0.5, step: 0.01, value: 0.15, group: '分光 · SPECTROMETER', hint: '狭缝越宽谱线越宽、分辨率越低' },
      { key: 'Ee', label: '入射电子能量 E', unit: 'eV', min: 10, max: 20, step: 0.1, value: 20, group: '激发 · EXCITATION', hint: '只有激发能 ≤ E 的能级才能被激发' },
      { key: 'rate', label: '时间流速', unit: '×', min: 0.2, max: 2, step: 0.1, value: 1, group: '激发 · EXCITATION', hint: '放慢后可以看清电子跃迁与光子飞行' },
    ];
  }

  _set(o) {
    for (const [k, v] of Object.entries(o)) this.params[k] = v;
  }

  definePresets() {
    return [
      { id: 'balmer', name: '巴尔末线系（可见光）', desc: 'n₁ = 2：望远镜对准 Hα（656.3 nm，θ ≈ 41°），可以看到红色谱线。', apply: (e) => e._set({ n1: 2, n2: 3, d: 1000, theta: 41, order: 1, slit: 0.15, Ee: 20, rate: 1 }) },
      { id: 'hbeta', name: 'Hβ 谱线', desc: '望远镜对准 Hβ（486.1 nm，θ ≈ 29.1°）：青绿色谱线。', apply: (e) => e._set({ n1: 2, n2: 4, d: 1000, theta: 29.1, order: 1, slit: 0.15, Ee: 20, rate: 1 }) },
      { id: 'lyman', name: '赖曼线系（紫外）', desc: 'n₁ = 1：谱线在紫外（121.6 nm 起），肉眼不可见，但可以由公式预测。', apply: (e) => e._set({ n1: 1, n2: 2, d: 1000, theta: 7, order: 1, slit: 0.15, Ee: 20, rate: 1 }) },
      { id: 'paschen', name: '帕邢线系（红外）', desc: 'n₁ = 3：3→5 谱线 1281 nm，需把光栅常数调到 2000 nm 才能在一级衍射中看到。', apply: (e) => e._set({ n1: 3, n2: 5, d: 2000, theta: 39.85, order: 1, slit: 0.15, Ee: 20, rate: 1 }) },
      { id: 'threshold', name: '激发阈值（10.5 eV）', desc: '电子能量 10.5 eV：只有 n = 2 能被激发，可见光全部消失。', apply: (e) => e._set({ n1: 2, n2: 3, d: 1000, theta: 41, order: 1, slit: 0.15, Ee: 10.5, rate: 1 }) },
      { id: 'second', name: '二级衍射', desc: 'm = 2：同样波长对应更小的角度，谱线更分散。', apply: (e) => e._set({ n1: 2, n2: 3, d: 1000, theta: 19.3, order: 2, slit: 0.15, Ee: 20, rate: 1 }) },
    ];
  }

  defineActions() {
    return [
      { id: 'peak', label: '自动寻峰', primary: true, hint: '把望远镜转到离当前角度最近的谱线峰值位置', run: (e) => e.findPeak() },
      { id: 'record', label: '记录当前谱线', hint: '把当前望远镜角度对应的波长记入测量表', run: (e) => e.record() },
      { id: 'clear', label: '清空测量数据', run: (e) => e.clearData() },
    ];
  }

  // ------------------------------------------------------------------ 教学数据
  defineTasks() {
    return [
      {
        id: 'balmer',
        title: '测量巴尔末线系',
        prompt: '在 n₁ = 2 时找到并记录 Hα、Hβ、Hγ、Hδ 四条谱线（各记录一次）：测得的波长与理论值偏差应小于 1%。',
        hint: '用"自动寻峰"逐条找峰再记录；四条谱线分别在 656、486、434、410 nm 附近。',
        explain: '巴尔末线系是电子从 n ≥ 3 跃迁回 n = 2 放出的光子，落在可见光区——这也是氢原子光谱最早被研究的部分。',
        check: (e) => {
          const want = [3, 4, 5, 6];
          const got = want.filter((n2) => e._pts.some((r) => r.n1 === 2 && r.n2 === n2 && Math.abs(r.wl / P.wavelength(2, n2) - 1) < 0.01));
          return {
            done: got.length === 4,
            progress: 0.2 + 0.2 * got.length,
            note: `已测得 ${got.length} / 4 条巴尔末谱线（${got.map((n) => `n₂ = ${n}`).join('、') || '无'}）`,
          };
        },
      },
      {
        id: 'rydberg',
        title: '拟合里德伯常数',
        prompt: '记录至少 4 条谱线后，看"里德伯拟合"图：拟合出的里德伯常数与 1.097×10⁷ m⁻¹ 相差应小于 2%。',
        hint: '1/λ = R·(1/n₁² − 1/n₂²)：以 (1/n₁² − 1/n₂²) 为横轴、1/λ 为纵轴，直线斜率就是 R。',
        explain: '里德伯常数是原子光谱的核心常数之一，由它可以算出氢原子的能级与电离能。',
        check: (e) => {
          const pts = e._pts;
          if (pts.length < 4) return { done: false, progress: 0.2 + 0.1 * pts.length, note: `已记录 ${pts.length} 条谱线（需 4 条以上）` };
          const R = P.rydbergFit(pts);
          const dev = Math.abs(R / P.R_INF - 1);
          return {
            done: dev < 0.02,
            progress: Math.min(0.95, 0.6 + 0.35 * (1 - Math.min(1, dev / 0.05))),
            note: `由 ${pts.length} 条谱线拟合：R = ${R.toExponential(4)} m⁻¹（偏差 ${(dev * 100).toFixed(3)}%）`,
          };
        },
      },
      {
        id: 'threshold',
        title: '验证激发阈值',
        prompt: '把入射电子能量调到 10.2–12 eV：可见光区应没有任何谱线（巴尔末线系消失）。',
        hint: '激发到 n = 3 需要 12.09 eV；电子能量不足时高能级无法被激发。',
        explain: '弗兰克-赫兹实验正是利用这一阈值测出原子的能级间隔：只有电子能量超过阈值时才会出现相应的谱线。',
        check: (e) => {
          const q = e.params;
          const vis = P.activeLines(e._p()).filter((l) => P.isVisible(l.wl));
          const ok = q.Ee >= 10.2 && q.Ee <= 12 && vis.length === 0;
          return {
            done: ok,
            progress: q.Ee <= 12 ? (vis.length === 0 ? 1 : 0.6) : 0.3,
            note: `E = ${q.Ee.toFixed(1)} eV：可见光区谱线 ${vis.length} 条（可激发到 n = ${P.activeLines(e._p()).reduce((m, l) => Math.max(m, l.n2), 1)}）`,
          };
        },
      },
      {
        id: 'paschen',
        title: '观察帕邢线系（红外）',
        prompt: '把线系切到 n₁ = 3、光栅常数调到 2000 nm，找到并记录 3→5 谱线（约 1281 nm）：与理论值偏差小于 1%。',
        hint: '一级衍射要求 sinθ = λ/d ≤ 1，所以红外谱线需要较大的光栅常数。',
        explain: '帕邢线系落在红外区，肉眼看不见，但同样满足 1/λ = R(1/n₁² − 1/n₂²)。',
        check: (e) => {
          const hit = e._pts.some((r) => r.n1 === 3 && r.n2 === 5 && Math.abs(r.wl / P.wavelength(3, 5) - 1) < 0.01);
          return {
            done: hit,
            progress: hit ? 1 : e.params.n1 === 3 ? 0.5 : 0.2,
            note: hit ? `已记录 3→5 谱线：${(P.wavelength(3, 5) * 1e9).toFixed(1)} nm` : '尚未记录 3→5 谱线',
          };
        },
      },
    ];
  }

  defineKnowledge() {
    return [
      {
        title: '玻尔能级',
        html: `氢原子的电子只能处在一系列分立轨道上：
        <div class="formula">E<sub>n</sub> = −<span class="frac"><span>13.6 eV</span><span>n²</span></span>，　n = 1, 2, 3, …</div>
        n = 1 是基态（−13.6 eV），n → ∞ 时能量趋于 0（电离）。`,
      },
      {
        title: '跃迁与谱线',
        html: `电子从 n₂ 跃迁到 n₁（n₂ > n₁）时放出一个光子：
        <div class="formula"><span class="frac"><span>1</span><span>λ</span></span> = R<sub>∞</sub>·(<span class="frac"><span>1</span><span>n₁²</span></span> − <span class="frac"><span>1</span><span>n₂²</span></span>)，　R<sub>∞</sub> = 1.097×10⁷ m⁻¹</div>
        光子能量 hν = E<sub>n₂</sub> − E<sub>n₁</sub>。`,
      },
      {
        title: '线系',
        html: `按终态 n₁ 分类：
        <div class="formula">n₁ = 1 赖曼（紫外）、n₁ = 2 巴尔末（可见）、n₁ = 3 帕邢（红外）</div>
        巴尔末线系是唯一落在可见光区的线系：Hα 656.3 nm、Hβ 486.1 nm、Hγ 434.0 nm、Hδ 410.2 nm。`,
      },
      {
        title: '光栅分光',
        html: `光栅把不同波长的光衍射到不同方向：
        <div class="formula">m·λ = d·sinθ</div>
        测出衍射角 θ 与光栅常数 d 就能算出波长；狭缝越窄，谱线越锐利。`,
      },
      {
        title: '激发阈值',
        html: `从基态激发到第 n 能级需要：
        <div class="formula">ΔE = 13.6·(1 − <span class="frac"><span>1</span><span>n²</span></span>) eV</div>
        n = 2 需 10.2 eV，n = 3 需 12.09 eV，n = 4 需 12.75 eV。电子能量不足时相应能级无法被激发，谱线随之消失。`,
      },
    ];
  }

  defineExtensions() {
    return [
      { q: '为什么巴尔末线系在可见光而赖曼线系在紫外？', a: '赖曼线系的能级差更大（n₁ = 1，ΔE ≥ 10.2 eV），光子能量高、波长短，落在紫外；巴尔末线系的能级差较小（1.9–3.0 eV），落在可见光。' },
      { q: '为什么谱线越来越密？', a: '能级随 n 增大越来越密（E_n → 0），相邻能级差越来越小，所以谱线在短波方向逐渐密集并趋于一个极限（线系限）。' },
      { q: '谱线强度为什么不同？', a: '跃迁概率与能级布居共同决定强度：低激发态的布居数多，跃迁概率大，所以 Hα 最强，越靠线系限越弱。' },
      { q: '里德伯常数为什么这么重要？', a: '它把原子光谱与原子结构联系起来：R = m_e e⁴/(8ε₀²h³c)，由它可以算出玻尔半径与电离能。' },
      { q: '为什么需要把光栅常数调大才能看到红外谱线？', a: '一级衍射要求 sinθ = λ/d ≤ 1，即 d ≥ λ。1282 nm 的谱线需要 d ≥ 1282 nm 的光栅。' },
      { q: '玻尔模型有什么局限？', a: '它只能解释氢原子与类氢离子的光谱；多电子原子、谱线强度与精细结构需要量子力学才能解释。' },
    ];
  }

  defineGraphs() {
    return [
      new LinePlot({
        title: '探测器读数（相对强度）',
        window: 20,
        yLabel: '相对强度',
        xLabel: 't (s)',
        series: [{ label: 'I', color: PALETTE.cyan, get: (e) => e.state[P.S.I] }],
      }),
      new CustomPlot({
        title: '氢原子光谱（可见光区）与当前望远镜位置',
        height: 190,
        xLabel: '波长 (nm)',
        yLabel: '相对强度',
        draw: function (g, w, h, e) {
          const p = e._p();
          const lines = P.activeLines(p).filter((l) => l.wl >= WL_MIN && l.wl <= WL_MAX);
          const maxA = 1 / 27;
          const R = this._axes(g, w, h, [380, 780], [0, 1.05], { xTicks: [400, 500, 600, 700], yTicks: [0, 0.5, 1] });
          const X = (nm) => R.x0 + (R.pw * (nm - 380)) / 400;
          const Y = (v) => R.y0 + R.ph * (1 - v / 1.05);
          g.save();
          // 彩虹底色
          const grad = g.createLinearGradient(R.x0, 0, R.x0 + R.pw, 0);
          for (let i = 0; i <= 10; i++) {
            const nm = 380 + (400 * i) / 10;
            const c = P.colorOf(nm * 1e-9).rgb;
            grad.addColorStop(i / 10, `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},0.16)`);
          }
          g.fillStyle = grad;
          g.fillRect(R.x0, R.y0, R.pw, R.ph);
          // 谱线
          for (const l of lines) {
            const c = P.colorOf(l.wl).rgb;
            const col = `rgb(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)})`;
            const x = X(l.wl * 1e9);
            const top = Y(Math.min(1, l.A / maxA));
            g.strokeStyle = col;
            g.shadowColor = col;
            g.shadowBlur = 8;
            g.lineWidth = 2;
            g.beginPath();
            g.moveTo(x, R.y0 + R.ph);
            g.lineTo(x, top);
            g.stroke();
            g.shadowBlur = 0;
            g.fillStyle = col;
            g.font = '9px Bahnschrift, Consolas, sans-serif';
            g.textAlign = 'center';
            g.textBaseline = 'bottom';
            g.fillText(`${(l.wl * 1e9).toFixed(1)}`, x, top - 2);
          }
          // 已记录点
          g.fillStyle = '#fff';
          for (const pt of e._pts) {
            const nm = pt.wl * 1e9;
            if (nm < 380 || nm > 780) continue;
            g.beginPath();
            g.arc(X(nm), R.y0 + R.ph - 4, 2.6, 0, Math.PI * 2);
            g.fill();
          }
          // 当前望远镜位置
          const nmNow = e.state[P.S.WL] * 1e9;
          if (nmNow >= 380 && nmNow <= 780) {
            g.strokeStyle = '#f2fbff';
            g.lineWidth = 1;
            g.setLineDash([4, 3]);
            g.beginPath();
            g.moveTo(X(nmNow), R.y0);
            g.lineTo(X(nmNow), R.y0 + R.ph);
            g.stroke();
            g.setLineDash([]);
          }
          g.restore();
        },
      }),
      new CustomPlot({
        title: '玻尔能级图与当前跃迁',
        height: 190,
        xLabel: '',
        yLabel: 'E (eV)',
        draw: function (g, w, h, e) {
          const q = e.params;
          const R = this._axes(g, w, h, [0, 8], [-14, 0.5], { xTicks: null, yTicks: [-13.6, -10.2, -6.8, -3.4, 0] });
          const X = (n) => R.x0 + (R.pw * (n - 0.5)) / 7.5;
          const Y = (ev) => R.y0 + R.ph * (1 - (ev + 14) / 14.5);
          g.save();
          g.font = '9px Bahnschrift, Consolas, sans-serif';
          for (let n = 1; n <= 7; n++) {
            const ev = P.levelEnergy(n);
            const y = Y(ev);
            const on = n === q.n1 || n === q.n2;
            g.strokeStyle = on ? (n === q.n1 ? PALETTE.cyan : PALETTE.amber) : 'rgba(150,232,255,0.35)';
            g.lineWidth = on ? 2 : 1;
            g.beginPath();
            g.moveTo(X(n) - 0.42 * (R.pw / 7.5), y);
            g.lineTo(X(n) + 0.42 * (R.pw / 7.5), y);
            g.stroke();
            g.fillStyle = 'rgba(205,236,255,0.7)';
            g.textAlign = 'center';
            g.textBaseline = 'bottom';
            g.fillText(`n=${n}`, X(n), y - 1);
          }
          // 跃迁箭头
          const x1 = X(q.n1);
          const x2 = X(q.n2);
          g.strokeStyle = PALETTE.magenta;
          g.lineWidth = 1.6;
          g.beginPath();
          g.moveTo(x2, Y(P.levelEnergy(q.n2)));
          g.lineTo(x1, Y(P.levelEnergy(q.n1)));
          g.stroke();
          const mx = (x1 + x2) / 2;
          const my = (Y(P.levelEnergy(q.n2)) + Y(P.levelEnergy(q.n1))) / 2;
          g.fillStyle = PALETTE.magenta;
          g.textAlign = 'left';
          g.textBaseline = 'middle';
          g.fillText(`λ = ${(P.wavelength(q.n1, q.n2) * 1e9).toFixed(1)} nm`, mx + 6, my);
          // 电子能量阈值（相对基态）
          const ye = Y(-P.E_ION + q.Ee);
          g.strokeStyle = PALETTE.green;
          g.setLineDash([4, 3]);
          g.beginPath();
          g.moveTo(R.x0, ye);
          g.lineTo(R.x0 + R.pw, ye);
          g.stroke();
          g.setLineDash([]);
          g.fillStyle = PALETTE.green;
          g.textAlign = 'right';
          g.textBaseline = 'bottom';
          g.fillText(`电子能量 ${q.Ee.toFixed(1)} eV`, R.x0 + R.pw - 4, ye - 2);
          g.restore();
        },
      }),
      new CustomPlot({
        title: '里德伯拟合：1/λ 与 (1/n₁² − 1/n₂²)',
        height: 190,
        xLabel: '1/n₁² − 1/n₂²',
        yLabel: '1/λ (10⁷ m⁻¹)',
        draw: function (g, w, h, e) {
          const pts = e._pts;
          const R = this._axes(g, w, h, [0, 0.95], [0, 1.1], { xTicks: [0, 0.2, 0.4, 0.6, 0.8], yTicks: [0, 0.5, 1] });
          const X = (v) => R.x0 + (R.pw * v) / 0.95;
          const Y = (v) => R.y0 + R.ph * (1 - v / 1.1);
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          // 理论直线
          g.strokeStyle = 'rgba(111,230,255,0.5)';
          g.lineWidth = 1.2;
          g.beginPath();
          g.moveTo(X(0), Y(0));
          g.lineTo(X(0.95), Y((P.R_INF * 0.95) / 1e7));
          g.stroke();
          if (pts.length >= 2) {
            const Rf = P.rydbergFit(pts) / 1e7;
            g.strokeStyle = PALETTE.amber;
            g.lineWidth = 1.6;
            g.beginPath();
            g.moveTo(X(0), Y(0));
            g.lineTo(X(0.95), Y(Rf * 0.95));
            g.stroke();
          }
          g.fillStyle = '#fff';
          for (const pt of pts) {
            const x = 1 / (pt.n1 * pt.n1) - 1 / (pt.n2 * pt.n2);
            const y = 1 / pt.wl / 1e7;
            g.beginPath();
            g.arc(X(x), Y(y), 3, 0, Math.PI * 2);
            g.fill();
          }
          g.restore();
          g.save();
          g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
          g.fillStyle = 'rgba(205,236,255,0.74)';
          g.textAlign = 'left';
          g.textBaseline = 'top';
          const Rf = pts.length ? P.rydbergFit(pts) : 0;
          g.fillText(pts.length ? `拟合 R = ${Rf.toExponential(4)} m⁻¹（${pts.length} 点）` : '记录谱线后显示拟合结果', R.x0 + 6, R.y0 + 4);
          g.restore();
        },
      }),
    ];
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
    this.brass = mat.brass.clone();
    this.brass.userData.shared = false;
    this.steel = mat.std({ color: 0x9aa0a8, metalness: 1, roughness: 0.25 });
    this.steel.userData.shared = false;
    // 底板
    const base = new THREE.Mesh(new THREE.BoxGeometry(1.04, BASE_T, 0.3), this.boardMat);
    base.position.set(0, BASE_T / 2, 0);
    base.castShadow = true;
    base.receiveShadow = true;
    this.root.add(base);
    // —— 玻尔原子模型 ——
    this.nucleus = new THREE.Mesh(new THREE.SphereGeometry(0.008, 20, 16), mat.glowRed);
    this.nucleus.position.set(AX, AY, 0);
    this.root.add(this.nucleus);
    this.orbits = [];
    for (let n = 1; n <= 7; n++) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(ORB(n), 0.0009, 8, 64), new THREE.MeshBasicMaterial({ color: 0x6fe6ff, transparent: true, opacity: 0.28 }));
      ring.position.set(AX, AY, 0);
      this.root.add(ring);
      this.orbits.push(ring);
    }
    this.electron = new THREE.Mesh(new THREE.SphereGeometry(0.005, 16, 12), mat.glowCyan);
    this.root.add(this.electron);
    this.photon = new THREE.Mesh(new THREE.SphereGeometry(0.006, 16, 12), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    this.root.add(this.photon);
    // —— 分光装置 ——
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.14, 20).rotateZ(Math.PI / 2), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff9fb8).multiplyScalar(1.4), transparent: true, opacity: 0.55 }));
    tube.position.set(X_TUBE, Y0, 0);
    this.root.add(tube);
    for (const sx of [-1, 1]) {
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.016, 20).rotateZ(Math.PI / 2), this.gun);
      cap.position.set(X_TUBE + sx * 0.078, Y0, 0);
      this.root.add(cap);
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, Y0 - BASE_T - 0.016, 12), this.gun);
      post.position.set(X_TUBE + sx * 0.078, BASE_T + (Y0 - BASE_T - 0.016) / 2, 0);
      this.root.add(post);
    }
    const slit = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.08, 0.05), this.gun);
    slit.position.set(X_SLIT, Y0, 0);
    this.root.add(slit);
    const slitPost = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, Y0 - 0.04 - BASE_T, 12), this.gun);
    slitPost.position.set(X_SLIT, BASE_T + (Y0 - 0.04 - BASE_T) / 2, 0);
    this.root.add(slitPost);
    const grat = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.07, 0.07), this.brass);
    grat.position.set(X_GRAT, Y0, 0);
    this.root.add(grat);
    const gratPost = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, Y0 - 0.035 - BASE_T, 12), this.gun);
    gratPost.position.set(X_GRAT, BASE_T + (Y0 - 0.035 - BASE_T) / 2, 0);
    this.root.add(gratPost);
    // 望远镜臂 + 探测器
    this.arm = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 1, 12), this.gun);
    this.root.add(this.arm);
    this.det = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.06), this.gun);
    this.det.castShadow = true;
    this.root.add(this.det);
    this.beam = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 1, 10), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.4, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.root.add(this.beam);
    this.beamIn = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 1, 10), new THREE.MeshBasicMaterial({ color: 0xffc8d8, transparent: true, opacity: 0.35, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.root.add(this.beamIn);
    // 光谱条
    const stripMat = new THREE.MeshBasicMaterial({ map: null, transparent: true });
    stripMat.userData.shared = false;
    this._stripMat = stripMat;
    this.strip = new THREE.Mesh(new THREE.PlaneGeometry(STRIP_W, 0.05), stripMat);
    this.strip.position.set(STRIP_X, STRIP_Y, 0);
    this.root.add(this.strip);
    this.stripMark = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.06, 0.004), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    this.root.add(this.stripMark);
    // 拖拽望远镜臂
    this.ctx.drag.add(this.det, {
      plane: () => this._dragPlane.setFromNormalAndCoplanarPoint(_v.set(0, 1, 0), _w.set(X_GRAT, Y0 + LAB.benchY, 0)),
      keepOffset: false,
      onStart: (pt) => this._applyArm(pt),
      onDrag: (pt) => this._applyArm(pt),
      onEnd: () => this.ctx.ui?.onParamChanged?.('theta', this.params.theta),
    });
    this._drawSpectrum();
    // 空间标签
    const L2 = this.ctx.labels;
    const world = (x, y, z) => _w.set(x, y + LAB.benchY, z);
    this.labLine = L2.add({ text: () => `n₂ = ${this.params.n2} → n₁ = ${this.params.n1}：λ = ${(P.wavelength(this.params.n1, this.params.n2) * 1e9).toFixed(1)} nm`, position: () => world(AX, AY + ORB(7) + 0.03, 0), color: 'amber', offset: [0, -4] });
    this.labTh = L2.add({ text: () => `θ = ${(this.state[P.S.TH] / DEG).toFixed(2)}° · λ = ${(this.state[P.S.WL] * 1e9).toFixed(1)} nm`, position: () => world(X_GRAT + 0.12, Y0 + 0.09, 0), color: 'cyan', offset: [0, -4] });
    this.labHit = L2.add({ text: () => '拖拽望远镜臂改变衍射角', position: () => world(0.2, 0.03, 0.14), color: 'white', cls: 'plain', offset: [0, -2] });
    this._labels.push(this.labLine, this.labTh, this.labHit);
  }

  /** 绘制可见光谱条（谱线位置随可激发能级变化） */
  _drawSpectrum() {
    const q = this.params;
    const key = `${q.Ee}`;
    if (this._specKey === key) return;
    this._specKey = key;
    const tex = drawnTexture(
      (g, w, h) => {
        g.fillStyle = '#05080c';
        g.fillRect(0, 0, w, h);
        const grad = g.createLinearGradient(0, 0, w, 0);
        for (let i = 0; i <= 20; i++) {
          const nm = 380 + (400 * i) / 20;
          const c = P.colorOf(nm * 1e-9).rgb;
          grad.addColorStop(i / 20, `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},0.22)`);
        }
        g.fillStyle = grad;
        g.fillRect(0, 0, w, h);
        const p = { ...this._p(), Ee: q.Ee };
        for (const l of P.activeLines(p)) {
          const nm = l.wl * 1e9;
          if (nm < 380 || nm > 780) continue;
          const c = P.colorOf(l.wl).rgb;
          const x = ((nm - 380) / 400) * w;
          g.strokeStyle = `rgb(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)})`;
          g.shadowColor = g.strokeStyle;
          g.shadowBlur = 10;
          g.lineWidth = 3;
          g.beginPath();
          g.moveTo(x, 4);
          g.lineTo(x, h - 4);
          g.stroke();
          g.shadowBlur = 0;
        }
      },
      { w: 1024, h: 112 }
    );
    if (this._stripMat.map) this._stripMat.map.dispose();
    this._stripMat.map = tex;
    this._stripMat.needsUpdate = true;
  }

  _applyArm(pt) {
    const dx = pt.x - X_GRAT;
    const dz = pt.z;
    if (Math.hypot(dx, dz) < 1e-5) return;
    let a = Math.atan2(Math.abs(dz), dx) / DEG;
    if (dx < 0) a = 70;
    a = Math.round(Math.max(0, Math.min(70, a)) * 20) / 20;
    this.params.theta = a;
    this.armTasks();
  }

  // ------------------------------------------------------------------ 物理
  _p() {
    const q = this.params;
    const n1 = Math.min(q.n1, 5);
    const n2 = Math.max(n1 + 1, Math.min(7, q.n2));
    return { n1, n2, d: q.d * 1e-9, theta: q.theta * DEG, order: q.order, slit: q.slit, arm: ARM, Ee: q.Ee };
  }

  _initState() {
    P.initHydrogen(this.state, this._p());
  }

  _afterReset() {
    this._pts = [];
  }

  _step(h) {
    const p = this._p();
    const ev = P.stepHydrogen(this.state, p, h * this.params.rate);
    if (ev === 'photon') {
      // 光子到达探测器：单光子计数器的"嗒"声（声强随探测器读数变化）
      const k = Math.min(1, this.state[P.S.I] * 27);
      this.ctx.audio?.click?.({ gain: 0.08 + 0.22 * k, freq: 3000 + Math.random() * 600, key: 'hydrogen', gap: 60 });
    }
    // 放电管的嗡鸣
    this.ctx.audio?.hum?.('hydrogen', { freq: 50, gain: 0.006 + 0.01 * Math.min(1, p.Ee / 20) });
  }

  /** 自动寻峰：把望远镜转到离当前角度最近的谱线峰值 */
  findPeak() {
    const p = this._p();
    const step = 0.01 * DEG;
    const peaks = [];
    let pv = P.intensityAt(p, 0);
    for (let a = step; a <= 70 * DEG + step; a += step) {
      const cur = P.intensityAt(p, a);
      if (pv > 1e-9 && pv >= cur) peaks.push({ a: a - step, I: pv });
      pv = cur;
    }
    if (!peaks.length) {
      this.ctx.ui?.toast?.('当前条件下在 0–70° 范围内没有可观测的谱线（检查光栅常数、级次或电子能量）', 'warn', 3000);
      return;
    }
    let pick = peaks[0];
    for (const pk of peaks) if (Math.abs(pk.a - p.theta) < Math.abs(pick.a - p.theta)) pick = pk;
    const th = Math.round((pick.a / DEG) * 20) / 20;
    this.setParam('theta', th);
    const wl = P.wavelengthAt(p, th * DEG);
    this.ctx.ui?.toast?.(`已对准谱线：θ = ${th.toFixed(2)}°，λ = ${(wl * 1e9).toFixed(1)} nm`, 'good', 2600);
  }

  record() {
    const s = this.state;
    const p = this._p();
    const wl = s[P.S.WL];
    // 找离当前波长最近的谱线
    let best = null;
    let bd = Infinity;
    for (const l of P.activeLines(p)) {
      const d = Math.abs(l.wl - wl);
      if (d < bd) {
        bd = d;
        best = l;
      }
    }
    const sg = P.lineSigma(p, s[P.S.TH]);
    if (!best || bd > 3 * sg) {
      this.ctx.ui?.toast?.('当前角度没有谱线（读数接近零），请先寻峰再记录', 'warn', 2600);
      return;
    }
    this._pts.push({ n1: best.n1, n2: best.n2, wl, theta: this.params.theta, order: p.order, d: p.d });
    if (this._pts.length > 30) this._pts.shift();
    this.ctx.ui?.toast?.(`已记录：${best.n2} → ${best.n1}，λ = ${(wl * 1e9).toFixed(1)} nm（理论 ${(best.wl * 1e9).toFixed(1)} nm）`, 'good', 2600);
  }

  clearData() {
    this._pts = [];
    this.ctx.ui?.toast?.('测量数据已清空', 'info', 1800);
  }

  // ------------------------------------------------------------------ 画面同步
  sync(alpha = 1) {
    const s = this.state;
    const q = this.params;
    const p = this._p();
    const th = this.s(P.S.TH, alpha);
    // 望远镜臂与探测器
    const cx = Math.cos(th);
    const cz = Math.sin(th);
    const ex = X_GRAT + cx * ARM;
    const ez = cz * ARM;
    setSeg(this.arm, X_GRAT, Y0, 0, ex, Y0, ez);
    this.det.position.set(ex + cx * 0.03, Y0, ez + cz * 0.03);
    this.det.rotation.y = -th;
    // 衍射光束
    setSeg(this.beam, X_GRAT, Y0, 0, ex, Y0, ez);
    const c = P.colorOf(s[P.S.WL]).rgb;
    this.beam.material.color.setRGB(c[0], c[1], c[2]);
    this.beam.material.opacity = 0.05 + 0.6 * Math.min(1, this.s(P.S.I, alpha) * 27);
    setSeg(this.beamIn, X_TUBE + 0.075, Y0, 0, X_GRAT, Y0, 0);
    // 电子与光子
    const r = ORB(p.n1) + (ORB(p.n2) - ORB(p.n1)) * this.s(P.S.EXC, alpha);
    const ang = this.time * (2.2 / Math.pow(Math.max(1, p.n2 - 0.5 * (1 - this.s(P.S.EXC, alpha))), 1.5));
    this.electron.position.set(AX + r * Math.cos(ang), AY + r * Math.sin(ang), 0);
    const ph = this.s(P.S.PH, alpha);
    const lx = X_SLIT;
    this.photon.visible = ph > 0.001 && ph < 0.999;
    this.photon.position.set(AX + (lx - AX) * ph, AY + (Y0 - AY) * ph, 0);
    const pc = P.colorOf(P.wavelength(p.n1, p.n2)).rgb;
    this.photon.material.color.setRGB(pc[0], pc[1], pc[2]);
    // 轨道高亮
    this.orbits.forEach((ring, i) => {
      const n = i + 1;
      ring.material.opacity = n === p.n1 || n === p.n2 ? 0.85 : 0.22;
    });
    // 光谱条与标记
    this._drawSpectrum();
    const nm = s[P.S.WL] * 1e9;
    const inStrip = nm >= 380 && nm <= 780;
    this.stripMark.visible = inStrip;
    if (inStrip) this.stripMark.position.set(STRIP_X - STRIP_W / 2 + (STRIP_W * (nm - 380)) / 400, STRIP_Y, 0.004);
    const lab = this.show.labels;
    for (const l of this._labels) l.setVisible(lab);
    void q;
  }

  onShowChange(key, v) {
    if (key === 'labels') for (const l of this._labels) l.setVisible(v);
  }

  // ------------------------------------------------------------------ 读数
  readouts() {
    const s = this.state;
    const q = this.params;
    const p = this._p();
    const wl = P.wavelength(p.n1, p.n2);
    const col = P.colorOf(wl);
    const R = this._pts.length >= 2 ? P.rydbergFit(this._pts) : 0;
    const maxN = P.activeLines(p).reduce((m, l) => Math.max(m, l.n2), 1);
    const list = [
      { label: `跃迁 n₂ = ${p.n2} → n₁ = ${p.n1}`, value: `${P.seriesName(p.n1)}线系`, unit: '' },
      { label: '谱线波长 λ', value: (wl * 1e9).toFixed(2), unit: 'nm', tone: 'a' },
      { label: '谱线颜色', value: col.name, unit: '' },
      { label: '光子能量 ΔE', value: P.photonEnergy(p.n1, p.n2).toFixed(3), unit: 'eV' },
      { label: '光子频率 ν', value: sci(P.frequency(p.n1, p.n2), 3), unit: 'Hz' },
      { label: '波数 1/λ', value: sci(P.wavenumber(p.n1, p.n2), 3), unit: 'm⁻¹' },
      { label: '望远镜转角 θ', value: (s[P.S.TH] / DEG).toFixed(2), unit: '°', tone: 'b' },
      { label: '该角度对应波长', value: (s[P.S.WL] * 1e9).toFixed(1), unit: 'nm' },
      { label: '探测器读数', value: (s[P.S.I] * 27).toFixed(3), unit: '相对强度' },
      { label: '已记录谱线', value: String(this._pts.length), unit: '条' },
      { label: '里德伯常数拟合', value: R ? R.toExponential(4) : '—', unit: 'm⁻¹', tone: 'good' },
      { label: '可激发的最高能级', value: `n = ${maxN}`, unit: '' },
      { label: '激发到 n₂ 所需能量', value: P.excitationEnergy(p.n2).toFixed(2), unit: 'eV' },
      { label: '已探测光子数', value: String(Math.round(s[P.S.NPH])), unit: '个' },
    ];
    if (this._pts.length) {
      const r = this._pts[this._pts.length - 1];
      list.push({ label: '最近记录', value: `${r.n2} → ${r.n1}：${(r.wl * 1e9).toFixed(1)} nm`, unit: '', tone: 'good' });
    }
    return list;
  }

  series() {
    const s = this.state;
    const q = this.params;
    const p = this._p();
    return {
      theta: s[P.S.TH],
      I: s[P.S.I],
      lambda_obs: s[P.S.WL],
      lambda_line: P.wavelength(p.n1, p.n2),
      photons: s[P.S.NPH],
      n1: p.n1,
      n2: p.n2,
      d: q.d,
      order: q.order,
      Ee: q.Ee,
    };
  }
}

export function create(ctx) {
  return new HydrogenExperiment(ctx);
}
