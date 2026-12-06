// ============================================================================
// 实验 · 单缝衍射（夫琅禾费）
// 传统教具难以呈现：中央明纹与次级明纹的完整光强分布（含对数坐标下的次级极大）、
// 暗纹位置与级次的线性关系、以及"用暗纹位置反推波长"
//   · 物理内核：src/experiments/singleslit/physics.js（I = (sin β / β)²）
//   · 画面：激光器 + 可调狭缝 + 观察屏 + 可拖拽探测器，上方为衍射图样条
// ============================================================================
import * as THREE from 'three';
import { Experiment, DEG, sci } from '../../core/experiment.js';
import { LinePlot, CustomPlot, PALETTE } from '../../core/plotting.js';
import { LAB } from '../../core/environment.js';
import { drawnTexture } from '../../core/textures.js';
import * as P from './physics.js';

export const meta = {
  id: 'singleslit',
  name: '单缝衍射',
  en: 'SINGLE-SLIT DIFFRACTION',
  tagline: 'I = (sin β / β)²，中央明纹宽度 2λL/a',
};

const BASE_T = 0.02;
const Y0 = 0.12; // 光轴高度
const X_LASER = -0.36;
const X_SLIT = -0.2;
const X_SCREEN = 0.24;
const Z_HALF = 0.22; // 屏的半宽（显示用）
const X_MAX = 0.03; // 屏上坐标范围 ±30 mm
const STRIP_W = 0.44;
const STRIP_Y = 0.26;

const _w = new THREE.Vector3();
const _v = new THREE.Vector3();

/** 波长 → 颜色 */
function lightColor(nm) {
  let r = 0;
  let g = 0;
  let b = 0;
  if (nm < 440) {
    r = -(nm - 440) / 60;
    b = 1;
  } else if (nm < 490) {
    g = (nm - 440) / 50;
    b = 1;
  } else if (nm < 510) {
    g = 1;
    b = -(nm - 510) / 20;
  } else if (nm < 580) {
    r = (nm - 510) / 70;
    g = 1;
  } else if (nm < 645) {
    r = 1;
    g = -(nm - 645) / 65;
  } else r = 1;
  return [r, g, b];
}

export class SingleslitExperiment extends Experiment {
  constructor(ctx) {
    super(ctx);
    Object.assign(this, meta);
    this.camera = { position: [0.1, 1.5, 0.95], target: [0, 1.06, 0] };
    this.activePreset = 'red';
    this._dragPlane = new THREE.Plane();
    this._labels = [];
    this._pts = [];
    this._stripKey = '';
    this.tips = [
      '激光通过单缝后不再沿直线传播，而是在屏上形成明暗相间的条纹——这就是衍射。',
      '拖动探测器：中央明纹最亮，两侧对称分布；暗纹位置满足 a·sinθ = mλ。',
      '中央明纹的宽度是次级明纹的两倍：w = 2λL/a。',
      '把缝宽调小：条纹反而变宽——缝越窄，衍射越明显。',
      '把屏拉远：条纹间距按比例变大。',
      '点"自动寻暗纹"可以把探测器移到最近的暗纹上，再记录就能拟合波长。',
    ];
  }

  // ------------------------------------------------------------------ 参数
  defineParams() {
    const rebuild = (v, e) => e._rebuild();
    return [
      { key: 'a', label: '缝宽 a', unit: 'mm', min: 0.05, max: 0.5, step: 0.01, value: 0.1, group: '狭缝 · SLIT', hint: '改变后重建狭缝', reset: true, onChange: rebuild },
      { key: 'lam', label: '激光波长 λ', unit: 'nm', min: 400, max: 700, step: 1, value: 650, group: '光源 · LASER', hint: '红光 650 nm；绿光 532 nm' },
      { key: 'L', label: '屏距 L', unit: 'm', min: 0.5, max: 3, step: 0.05, value: 1.5, group: '观察屏 · SCREEN', hint: '缝到屏的距离', reset: true, onChange: rebuild },
      { key: 'x', label: '探测器位置 x', unit: 'mm', min: -30, max: 30, step: 0.01, value: 0, group: '测量 · DETECTOR', hint: '也可直接拖拽探测器' },
      { key: 'log', label: '图像用对数坐标', type: 'toggle', value: false, group: '测量 · DETECTOR', hint: '对数坐标下能看清次级明纹' },
      { key: 'rate', label: '时间流速', unit: '×', min: 0.2, max: 2, step: 0.1, value: 1, group: '测量 · DETECTOR', hint: '放慢后可以看清探测器移动' },
    ];
  }

  _set(o) {
    for (const [k, v] of Object.entries(o)) this.params[k] = v;
  }

  definePresets() {
    return [
      { id: 'red', name: '红光（650 nm）', desc: 'a = 0.1 mm、L = 1.5 m：第一级暗纹在 ±9.75 mm，中央明纹宽 19.5 mm。', apply: (e) => e._set({ a: 0.1, lam: 650, L: 1.5, x: 0, log: false, rate: 1 }) },
      { id: 'green', name: '绿光（532 nm）', desc: '波长变短：条纹变窄，第一级暗纹在 ±7.98 mm。', apply: (e) => e._set({ a: 0.1, lam: 532, L: 1.5, x: 0, log: false, rate: 1 }) },
      { id: 'wide', name: '宽缝（0.2 mm）', desc: '缝宽加倍：中央明纹宽度减半（约 9.75 mm）。', apply: (e) => e._set({ a: 0.2, lam: 650, L: 1.5, x: 0, log: false, rate: 1 }) },
      { id: 'narrow', name: '窄缝（0.05 mm）', desc: '缝宽减半：条纹变宽（约 39 mm），衍射更明显。', apply: (e) => e._set({ a: 0.05, lam: 650, L: 1.5, x: 0, log: false, rate: 1 }) },
      { id: 'far', name: '远屏（L = 3 m）', desc: '屏距加倍：条纹间距按比例加倍。', apply: (e) => e._set({ a: 0.1, lam: 650, L: 3, x: 0, log: false, rate: 1 }) },
    ];
  }

  defineActions() {
    return [
      { id: 'record', label: '记录当前点', primary: true, hint: '记录探测器位置与光强（暗纹处光强接近 0）', run: (e) => e.record() },
      { id: 'dark', label: '自动寻暗纹', hint: '把探测器移到离当前位置最近的暗纹上', run: (e) => e.findDark() },
      { id: 'clear', label: '清空测量数据', run: (e) => e.clearData() },
    ];
  }

  // ------------------------------------------------------------------ 教学数据
  defineTasks() {
    return [
      {
        id: 'central',
        title: '测量中央明纹宽度',
        prompt: '在两侧的第一级暗纹（x = ±x₁）各记录一次：中央明纹宽度 w = 2·x₁ 应等于 2λL/a（偏差小于 3%）。',
        hint: '用"自动寻暗纹"把探测器移到暗纹上再记录；注意记录的是 |x| 相同的两个点。',
        explain: '中央明纹的边界是 m = ±1 的两条暗纹，所以它的宽度是次级明纹的两倍。',
        check: (e) => {
          const q = e.params;
          const p = e._p();
          const dark = e._pts.filter((r) => Math.abs(r.i) < 0.01 && Math.abs(r.a - q.a) < 1e-6 && Math.abs(r.lam - q.lam) < 0.5);
          const pos = dark.filter((r) => r.x > 0);
          const neg = dark.filter((r) => r.x < 0);
          if (!pos.length || !neg.length) return { done: false, progress: 0.35, note: `已记录暗纹 ${dark.length} 条（需要 x > 0 与 x < 0 各一条）` };
          const w = pos[0].x - neg[0].x;
          const ref = P.centralWidth(p);
          const dev = Math.abs(w / ref - 1);
          return {
            done: dev < 0.03,
            progress: Math.min(0.95, 0.6 + 0.35 * (1 - Math.min(1, dev / 0.1))),
            note: `w = ${(w * 1000).toFixed(2)} mm，理论 2λL/a = ${(ref * 1000).toFixed(2)} mm，偏差 ${(dev * 100).toFixed(2)}%`,
          };
        },
      },
      {
        id: 'minima',
        title: '验证暗纹条件',
        prompt: '记录第 1、2、3 级暗纹的位置：它们应满足 x_m ≈ m·λ·L/a（偏差小于 3%）。',
        hint: '逐级寻暗纹并记录；小角度近似下 x_m 与级次 m 成正比。',
        explain: '暗纹条件 a·sinθ = mλ 给出各级暗纹的角位置；屏距很大时 sinθ ≈ x/L，所以暗纹等间距。',
        check: (e) => {
          const q = e.params;
          const p = e._p();
          const dark = e._pts.filter((r) => Math.abs(r.i) < 0.01 && r.x > 0 && Math.abs(r.a - q.a) < 1e-6 && Math.abs(r.lam - q.lam) < 0.5 && Math.abs(r.L - q.L) < 0.01);
          const orders = new Set();
          let ok = 0;
          for (const r of dark) {
            const m = Math.round((r.x * 1000) / ((q.lam * 1e-9 * q.L) / (q.a * 1e-3)));
            if (m >= 1 && m <= 3 && Math.abs(P.minimaX(p, m) / r.x - 1) < 0.03) {
              orders.add(m);
              ok++;
            }
          }
          return {
            done: orders.size >= 3,
            progress: 0.2 + 0.25 * orders.size,
            note: `已验证 ${orders.size} / 3 级暗纹（${[...orders].sort().join('、') || '无'}）`,
          };
        },
      },
      {
        id: 'inverse',
        title: '条纹宽度与缝宽成反比',
        prompt: '把缝宽从 0.1 mm 改成 0.2 mm：中央明纹宽度应减半（偏差小于 5%）。',
        hint: 'w = 2λL/a：a 加倍，w 减半。',
        explain: '缝越窄，衍射越显著，条纹越宽——这是"障碍物越小，衍射越明显"的体现。',
        check: (e) => {
          const q = e.params;
          const p = e._p();
          const w = P.centralWidth(p);
          const wRef = ((2 * q.lam * 1e-9 * q.L) / (0.1e-3)) * 1000; // a = 0.1 mm 时的宽度 (mm)
          const dev = Math.abs((w * 1000) / (wRef / 2) - 1);
          return {
            done: Math.abs(q.a - 0.2) < 0.005 && dev < 0.05,
            progress: Math.abs(q.a - 0.2) < 0.005 ? Math.min(0.95, 0.6 + 0.35 * (1 - Math.min(1, dev / 0.1))) : 0.3,
            note: `a = ${q.a} mm：w = ${(w * 1000).toFixed(2)} mm（a = 0.1 mm 时为 ${wRef.toFixed(2)} mm）`,
          };
        },
      },
      {
        id: 'wavelength',
        title: '用暗纹位置测激光波长',
        prompt: '记录第 2 级暗纹的位置：由 λ = a·sinθ/2 反推波长，与设定值偏差应小于 2%。',
        hint: '先用"自动寻暗纹"找到第 2 级暗纹（|x| 约为第 1 级的两倍）再记录。',
        explain: '单缝衍射把波长直接换算成屏上的长度：只要缝宽与屏距已知，暗纹位置就唯一对应波长。',
        check: (e) => {
          const q = e.params;
          const p = e._p();
          const dark = e._pts.filter((r) => Math.abs(r.i) < 0.01 && Math.abs(r.x) > 1.5 * ((q.lam * 1e-9 * q.L) / (q.a * 1e-3)) && Math.abs(r.a - q.a) < 1e-6 && Math.abs(r.L - q.L) < 0.01);
          if (!dark.length) return { done: false, progress: 0.35, note: '尚未记录第 2 级暗纹' };
          const r = dark[dark.length - 1];
          const m = Math.round(Math.abs(r.x) / ((q.lam * 1e-9 * q.L) / (q.a * 1e-3)));
          const lam = P.wavelengthFromMinima(p, Math.abs(r.x), m);
          const dev = Math.abs(lam / (q.lam * 1e-9) - 1);
          return {
            done: m === 2 && dev < 0.02,
            progress: m === 2 ? Math.min(0.95, 0.6 + 0.35 * (1 - Math.min(1, dev / 0.05))) : 0.4,
            note: `第 ${m} 级暗纹 |x| = ${(Math.abs(r.x) * 1000).toFixed(2)} mm：λ = ${(lam * 1e9).toFixed(1)} nm（设定 ${q.lam} nm，偏差 ${(dev * 100).toFixed(2)}%）`,
          };
        },
      },
    ];
  }

  defineKnowledge() {
    return [
      {
        title: '单缝衍射的强度分布',
        html: `缝宽为 a 的单缝，屏上各点的相对强度：
        <div class="formula">I = I₀·(<span class="frac"><span>sin β</span><span>β</span></span>)²，　β = <span class="frac"><span>π·a·sinθ</span><span>λ</span></span></div>
        中央（β → 0）强度最大，两侧对称地衰减并出现零点。`,
      },
      {
        title: '暗纹条件',
        html: `当缝内各点发出的子波相位差恰为 2π 的整数倍时相消：
        <div class="formula">a·sinθ = m·λ，　m = ±1, ±2, ±3, …</div>
        屏上位置（sinθ ≈ x/L）：x<sub>m</sub> = m·λ·L/a。`,
      },
      {
        title: '中央明纹宽度',
        html: `中央明纹的边界是 m = ±1 的暗纹：
        <div class="formula">w = 2·<span class="frac"><span>λ·L</span><span>a</span></span></div>
        它是次级明纹宽度的两倍，也是整个衍射图样中最亮的部分。`,
      },
      {
        title: '缝越窄，条纹越宽',
        html: `由 w = 2λL/a：
        <div class="formula">a ↓ ⇒ w ↑</div>
        这与"障碍物越小衍射越明显"一致；缝很宽时衍射条纹挤在中央，看起来就是直线传播。`,
      },
      {
        title: '用衍射测波长',
        html: `已知缝宽 a 与屏距 L，测出第 m 级暗纹的位置即可反推波长：
        <div class="formula">λ = <span class="frac"><span>a·sinθ</span><span>m</span></span> ≈ <span class="frac"><span>a·x<sub>m</sub></span><span>m·L</span></span></div>
        光栅就是利用大量狭缝的衍射叠加来提高测量精度的。`,
      },
    ];
  }

  defineExtensions() {
    return [
      { q: '为什么中央明纹最宽最亮？', a: '中央方向上缝内各点的光程差为零，所有子波同相叠加；两侧的子波相互抵消得越来越厉害。' },
      { q: '为什么中央明纹宽度是次级明纹的两倍？', a: '中央明纹夹在 m = ±1 两条暗纹之间（宽 2λL/a），而每条次级明纹夹在相邻两条暗纹之间（宽 λL/a）。' },
      { q: '次级明纹的强度是多少？', a: '第 1 级次级明纹约为中央的 4.7%，第 2 级约 1.6%——所以肉眼往往只能看到中央明纹和第一级。' },
      { q: '缝宽和波长哪个对条纹影响更大？', a: '由 w = 2λL/a：条纹宽度与波长成正比、与缝宽成反比；两者对条纹宽度的影响是对称的。' },
      { q: '单缝衍射与双缝干涉有什么区别？', a: '双缝干涉的条纹等间距、等亮度；单缝衍射的条纹中央宽、两侧窄且亮度迅速衰减。' },
      { q: '为什么激光是理想光源？', a: '激光单色性好、方向性强，能得到清晰的夫琅禾费衍射图样；白光会让各级条纹因波长不同而互相错开、变得模糊。' },
    ];
  }

  defineGraphs() {
    return [
      new CustomPlot({
        title: '屏上光强分布 I(x)',
        height: 190,
        xLabel: 'x (mm)',
        yLabel: '相对强度',
        draw: function (g, w, h, e) {
          const p = e._p();
          const log = e.params.log;
          const R = this._axes(g, w, h, [-30, 30], log ? [-4, 0.1] : [0, 1.05], { xTicks: [-30, -20, -10, 0, 10, 20, 30], yTicks: log ? [-4, -2, 0] : [0, 0.5, 1], logY: log });
          const X = (v) => R.x0 + (R.pw * (v + 30)) / 60;
          const Y = (v) => R.y0 + R.ph * (1 - (v - (log ? -4 : 0)) / (log ? 4.1 : 1.05));
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          g.strokeStyle = 'rgba(111,230,255,0.7)';
          g.lineWidth = 1.3;
          g.beginPath();
          for (let i = 0; i <= 400; i++) {
            const xm = -30 + (60 * i) / 400;
            const I = P.intensity(p, xm * 1e-3);
            const v = log ? Math.log10(Math.max(1e-5, I)) : I;
            if (i === 0) g.moveTo(X(xm), Y(v));
            else g.lineTo(X(xm), Y(v));
          }
          g.stroke();
          g.fillStyle = PALETTE.amber;
          for (const pt of e._pts) {
            const v = log ? Math.log10(Math.max(1e-5, pt.i)) : pt.i;
            g.beginPath();
            g.arc(X(pt.x * 1000), Y(Math.max(log ? -4 : 0, v)), 2.6, 0, Math.PI * 2);
            g.fill();
          }
          g.strokeStyle = '#f2fbff';
          g.lineWidth = 1;
          g.beginPath();
          g.moveTo(X(e.state[P.S.X] * 1000), R.y0);
          g.lineTo(X(e.state[P.S.X] * 1000), R.y0 + R.ph);
          g.stroke();
          g.restore();
        },
      }),
      new LinePlot({
        title: '探测器读数（随探测器移动）',
        window: 20,
        yLabel: '相对强度',
        xLabel: 't (s)',
        series: [{ label: 'I', color: PALETTE.cyan, get: (e) => e.state[P.S.I] }],
      }),
      new CustomPlot({
        title: '中央明纹宽度随缝宽的变化',
        height: 190,
        xLabel: 'a (mm)',
        yLabel: 'w (mm)',
        draw: function (g, w, h, e) {
          const q = e.params;
          const p = e._p();
          const top = ((2 * q.lam * 1e-9 * q.L) / (0.05e-3)) * 1000 * 1.1;
          const R = this._axes(g, w, h, [0.05, 0.5], [0, top], { xTicks: [0.1, 0.2, 0.3, 0.4, 0.5], yTicks: null });
          const X = (v) => R.x0 + (R.pw * (v - 0.05)) / 0.45;
          const Y = (v) => R.y0 + R.ph * (1 - v / top);
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          g.strokeStyle = 'rgba(179,155,255,0.7)';
          g.lineWidth = 1.5;
          g.beginPath();
          for (let i = 0; i <= 100; i++) {
            const a = 0.05 + (0.45 * i) / 100;
            const ww = ((2 * q.lam * 1e-9 * q.L) / (a * 1e-3)) * 1000;
            if (i === 0) g.moveTo(X(a), Y(Math.min(top, ww)));
            else g.lineTo(X(a), Y(Math.min(top, ww)));
          }
          g.stroke();
          g.fillStyle = PALETTE.amber;
          g.beginPath();
          g.arc(X(q.a), Y(Math.min(top, P.centralWidth(p) * 1000)), 4, 0, Math.PI * 2);
          g.fill();
          g.restore();
        },
      }),
      new CustomPlot({
        title: '暗纹位置与级次（斜率 = λL/a）',
        height: 190,
        xLabel: '级次 m',
        yLabel: 'x_m (mm)',
        draw: function (g, w, h, e) {
          const q = e.params;
          const p = e._p();
          const x1 = (q.lam * 1e-9 * q.L) / (q.a * 1e-3);
          const top = Math.min(30, 3.2 * x1 * 1000) * 1.1;
          const R = this._axes(g, w, h, [0, 3.2], [0, top], { xTicks: [1, 2, 3], yTicks: null });
          const X = (v) => R.x0 + (R.pw * v) / 3.2;
          const Y = (v) => R.y0 + R.ph * (1 - v / top);
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          g.strokeStyle = 'rgba(125,255,176,0.6)';
          g.lineWidth = 1.3;
          g.beginPath();
          for (let m = 0; m <= 3.2; m += 0.05) {
            const xm = P.minimaX(p, m);
            const v = Number.isFinite(xm) ? xm * 1000 : NaN;
            if (m === 0) g.moveTo(X(m), Y(0));
            else if (Number.isFinite(v)) g.lineTo(X(m), Y(Math.min(top, v)));
          }
          g.stroke();
          g.fillStyle = PALETTE.amber;
          for (const pt of e._pts) {
            if (Math.abs(pt.i) > 0.01 || pt.x <= 0) continue;
            const m = Math.round(pt.x / x1);
            if (m < 1 || m > 3) continue;
            g.beginPath();
            g.arc(X(m), Y(Math.min(top, pt.x * 1000)), 3, 0, Math.PI * 2);
            g.fill();
          }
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
    this.steel = mat.std({ color: 0xb4bac2, metalness: 0.6, roughness: 0.35 });
    this.steel.userData.shared = false;
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.8, BASE_T, 0.12), this.gun);
    rail.position.set(0, BASE_T / 2, 0);
    rail.castShadow = true;
    rail.receiveShadow = true;
    this.root.add(rail);
    // 激光器
    const laser = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.06, 0.06), this.gun);
    laser.position.set(X_LASER, Y0, 0);
    laser.castShadow = true;
    this.root.add(laser);
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, Y0 - 0.03 - BASE_T, 12), this.gun);
    post.position.set(X_LASER, BASE_T + (Y0 - 0.03 - BASE_T) / 2, 0);
    this.root.add(post);
    // 狭缝（两块挡板，中间留缝）
    this.slitGroup = new THREE.Group();
    for (const sz of [-1, 1]) {
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.09, 0.06), this.gun);
      blade.position.set(X_SLIT, Y0, sz * 0.034);
      this.slitGroup.add(blade);
    }
    const sPost = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, Y0 - 0.045 - BASE_T, 12), this.gun);
    sPost.position.set(X_SLIT, BASE_T + (Y0 - 0.045 - BASE_T) / 2, 0);
    this.slitGroup.add(sPost);
    this.root.add(this.slitGroup);
    // 观察屏（沿 z 展开）
    const screen = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.09, 2 * Z_HALF + 0.04), this.gun);
    screen.position.set(X_SCREEN + 0.004, Y0, 0);
    screen.castShadow = true;
    this.root.add(screen);
    const sPost2 = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, Y0 - 0.045 - BASE_T, 12), this.gun);
    sPost2.position.set(X_SCREEN + 0.004, BASE_T + (Y0 - 0.045 - BASE_T) / 2, 0);
    this.root.add(sPost2);
    // 光束：激光 → 狭缝（细光束）+ 狭缝 → 屏（扇形）
    this.beamMat = new THREE.MeshBasicMaterial({ color: 0xff5a5a, transparent: true, opacity: 0.5, depthWrite: false, blending: THREE.AdditiveBlending });
    this.beamMat.userData.shared = false;
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.003, 0.003, X_SLIT - X_LASER - 0.06, 10).rotateZ(Math.PI / 2), this.beamMat);
    beam.position.set((X_LASER + 0.06 + X_SLIT) / 2, Y0, 0);
    this.root.add(beam);
    this.fanMat = new THREE.MeshBasicMaterial({ color: 0xff5a5a, transparent: true, opacity: 0.07, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    this.fanMat.userData.shared = false;
    const fanGeo = new THREE.BufferGeometry();
    const fx = X_SCREEN - X_SLIT;
    fanGeo.setAttribute('position', new THREE.Float32BufferAttribute([X_SLIT, Y0, 0, X_SCREEN, Y0, Z_HALF, X_SCREEN, Y0, -Z_HALF], 3));
    fanGeo.setIndex([0, 1, 2]);
    this.fan = new THREE.Mesh(fanGeo, this.fanMat);
    this.root.add(this.fan);
    void fx;
    // 衍射图样条
    this.stripMat = new THREE.MeshBasicMaterial({ map: null, transparent: true });
    this.stripMat.userData.shared = false;
    this.strip = new THREE.Mesh(new THREE.PlaneGeometry(STRIP_W, 0.09), this.stripMat);
    this.strip.position.set(0.02, STRIP_Y, -0.02);
    this.root.add(this.strip);
    this.stripMark = new THREE.Mesh(new THREE.BoxGeometry(0.003, 0.1, 0.003), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    this.root.add(this.stripMark);
    // 探测器
    this.det = new THREE.Group();
    const dBody = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, 0.024), this.gun);
    dBody.castShadow = true;
    this.det.add(dBody);
    const dWin = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.004, 16).rotateZ(Math.PI / 2), this.steel);
    dWin.position.set(-0.016, 0, 0);
    this.det.add(dWin);
    this.root.add(this.det);
    this.ctx.drag.add(this.det, {
      plane: () => this._dragPlane.setFromNormalAndCoplanarPoint(_v.set(0, 1, 0), _w.set(X_SCREEN, Y0 + LAB.benchY, 0)),
      keepOffset: false,
      onStart: (pt) => this._applyDet(pt),
      onDrag: (pt) => this._applyDet(pt),
      onEnd: () => this.ctx.ui?.onParamChanged?.('x', this.params.x),
    });
    this._rebuild();
    // 空间标签
    const L2 = this.ctx.labels;
    const world = (x, y, z) => _w.set(x, y + LAB.benchY, z);
    this.labX = L2.add({ text: () => `x = ${(this.state[P.S.X] * 1000).toFixed(2)} mm · I = ${this.state[P.S.I].toFixed(3)}`, position: () => world(X_SCREEN, Y0 + 0.07, this.state[P.S.X] / X_MAX * Z_HALF), color: 'cyan', offset: [0, -4] });
    this.labW = L2.add({ text: () => `中央明纹宽 w = ${(P.centralWidth(this._p()) * 1000).toFixed(2)} mm`, position: () => world(0.02, STRIP_Y + 0.06, -0.02), color: 'amber', offset: [0, -4] });
    this.labHit = L2.add({ text: () => '拖拽探测器测量光强分布', position: () => world(0, 0.03, 0.12), color: 'white', cls: 'plain', offset: [0, -2] });
    this._labels.push(this.labX, this.labW, this.labHit);
  }

  /** 按缝宽与屏距重建狭缝与图样 */
  _rebuild() {
    const q = this.params;
    // 狭缝两片挡板的间隙按缝宽放大显示（真实缝宽 0.05–0.5 mm，肉眼不可见）
    const gap = 0.004 + (q.a / 0.5) * 0.02;
    this.slitGroup.children[0].position.z = -(gap / 2 + 0.03);
    this.slitGroup.children[1].position.z = gap / 2 + 0.03;
    this._geoKey = `${q.a}|${q.L}`;
    this._drawStrip();
    this.sync(1, 0);
  }

  /** 绘制衍射图样条 */
  _drawStrip() {
    const q = this.params;
    const key = `${q.a}|${q.lam}|${q.L}`;
    if (this._stripKey === key) return;
    this._stripKey = key;
    const p = this._p();
    const c = lightColor(q.lam);
    const tex = drawnTexture(
      (g, w, h) => {
        g.fillStyle = '#04060a';
        g.fillRect(0, 0, w, h);
        const n = 1024;
        for (let i = 0; i < n; i++) {
          const x = -X_MAX + (2 * X_MAX * (i + 0.5)) / n;
          const v = Math.pow(P.intensity(p, x), 0.45); // 伽马压缩，让次级明纹可见
          const k = 0.03 + 0.97 * v;
          g.fillStyle = `rgb(${Math.round(c[0] * 255 * k)},${Math.round(c[1] * 255 * k)},${Math.round(c[2] * 255 * k)})`;
          g.fillRect((i * w) / n, 0, Math.ceil(w / n) + 1, h);
        }
      },
      { w: 1024, h: 96 }
    );
    if (this.stripMat.map) this.stripMat.map.dispose();
    this.stripMat.map = tex;
    this.stripMat.needsUpdate = true;
    this.beamMat.color.setRGB(c[0], c[1], c[2]);
    this.fanMat.color.setRGB(c[0], c[1], c[2]);
  }

  _applyDet(pt) {
    const x = Math.max(-X_MAX, Math.min(X_MAX, (pt.z / Z_HALF) * X_MAX));
    this.params.x = Math.round(x * 1e5) / 100; // 精确到 0.01 mm
    this.armTasks();
  }

  // ------------------------------------------------------------------ 物理
  _p() {
    const q = this.params;
    return { a: q.a * 1e-3, lam: q.lam * 1e-9, L: q.L, x: q.x * 1e-3 };
  }

  _initState() {
    P.initSingleslit(this.state, this._p());
  }

  _afterReset() {
    this._pts = [];
    if (this._geoKey !== `${this.params.a}|${this.params.L}`) this._rebuild();
    this._drawStrip();
  }

  _step(h) {
    P.stepSingleslit(this.state, this._p(), h * this.params.rate);
  }

  /** 把探测器移到最近的暗纹（|x| 最小的那一级） */
  findDark() {
    const p = this._p();
    let best = null;
    for (let m = 1; m <= 12; m++) {
      const xm = P.minimaX(p, m);
      if (!Number.isFinite(xm) || xm > X_MAX) break;
      if (best === null || Math.abs(xm - p.x) < Math.abs(best.x - p.x)) best = { m, x: xm };
    }
    if (!best) {
      this.ctx.ui?.toast?.('当前参数下屏上范围内没有暗纹（缝太宽或屏太近）', 'warn', 2800);
      return;
    }
    const sgn = p.x < 0 ? -1 : 1;
    this.setParam('x', Math.round(sgn * best.x * 1e5) / 100);
    this.ctx.ui?.toast?.(`已对准第 ${best.m} 级暗纹：x = ${(sgn * best.x * 1000).toFixed(2)} mm`, 'good', 2200);
  }

  record() {
    const s = this.state;
    const q = this.params;
    this._pts.push({ x: s[P.S.X], i: s[P.S.I], a: q.a, lam: q.lam, L: q.L });
    if (this._pts.length > 60) this._pts.shift();
    this.ctx.ui?.toast?.(`已记录：x = ${(s[P.S.X] * 1000).toFixed(2)} mm，I = ${s[P.S.I].toFixed(4)}`, 'good', 2200);
  }

  clearData() {
    this._pts = [];
    this.ctx.ui?.toast?.('测量数据已清空', 'info', 1800);
  }

  // ------------------------------------------------------------------ 画面同步
  sync(alpha = 1) {
    const s = this.state;
    const x = this.s(P.S.X, alpha);
    const z = (x / X_MAX) * Z_HALF;
    if (this.det) this.det.position.set(X_SCREEN - 0.018, Y0, z);
    if (this.stripMark) {
      const nm = (x / X_MAX) * (STRIP_W / 2);
      this.stripMark.position.set(0.02 + nm, STRIP_Y, -0.018);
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
    const x1 = P.minimaX(p, 1);
    const list = [
      { label: '探测器位置 x', value: (s[P.S.X] * 1000).toFixed(2), unit: 'mm', tone: 'a' },
      { label: '相对强度 I', value: s[P.S.I].toFixed(4), unit: '', tone: 'b' },
      { label: 'β = π·a·sinθ/λ', value: s[P.S.BETA].toFixed(3), unit: '' },
      { label: '衍射角 θ', value: (s[P.S.TH] / DEG).toFixed(3), unit: '°' },
      { label: '第一级暗纹 |x₁|', value: Number.isFinite(x1) ? (x1 * 1000).toFixed(2) : '—', unit: 'mm' },
      { label: '中央明纹宽度 w', value: Number.isFinite(P.centralWidth(p)) ? (P.centralWidth(p) * 1000).toFixed(2) : '—', unit: 'mm', tone: 'good' },
      { label: '缝宽 a', value: q.a.toFixed(2), unit: 'mm' },
      { label: '波长 λ', value: q.lam.toFixed(0), unit: 'nm' },
      { label: '屏距 L', value: q.L.toFixed(2), unit: 'm' },
      { label: '已记录数据点', value: String(this._pts.length), unit: '个' },
    ];
    const dark = this._pts.filter((r) => Math.abs(r.i) < 0.01 && Math.abs(r.a - q.a) < 1e-6 && Math.abs(r.lam - q.lam) < 0.5 && Math.abs(r.L - q.L) < 0.01 && r.x > 0);
    if (dark.length) {
      const r = dark[dark.length - 1];
      const m = Math.max(1, Math.round(r.x / ((q.lam * 1e-9 * q.L) / (q.a * 1e-3))));
      list.push({ label: `由第 ${m} 级暗纹反推 λ`, value: (P.wavelengthFromMinima(p, r.x, m) * 1e9).toFixed(1), unit: 'nm', tone: 'good' });
    }
    return list;
  }

  series() {
    const s = this.state;
    const q = this.params;
    const p = this._p();
    return {
      x: s[P.S.X],
      I: s[P.S.I],
      beta: s[P.S.BETA],
      theta: s[P.S.TH],
      central_width: P.centralWidth(p),
      a: q.a,
      lambda: q.lam,
      L: q.L,
    };
  }
}

export function create(ctx) {
  return new SingleslitExperiment(ctx);
}
