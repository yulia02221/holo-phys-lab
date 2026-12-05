// ============================================================================
// 实验 · 凸透镜成像
// 传统教具难以展示：每条光线在透镜两个球面上的折射、球差与色差的来源、弥散圆的形成
// ============================================================================
import * as THREE from 'three';
import { Experiment, sci } from '../../core/experiment.js';
import { LinePlot, CustomPlot, PALETTE, niceTicks } from '../../core/plotting.js';
import { Trail } from '../../core/interact.js';
import { drawnTexture } from '../../core/textures.js';
import { LAB } from '../../core/environment.js';
import * as P from './physics.js';

export const meta = {
  id: 'lens',
  name: '凸透镜成像',
  en: 'CONVEX LENS IMAGING',
  tagline: '1/u + 1/v = 1/f：光线追迹、球差与色差',
};

const OBJ_X = -0.42; // 物（发光箭头）位置
const AXIS_Y = 0.2; // 光轴高度
const LENS_T = 0.008; // 透镜中心厚度
const N_TIP = 9; // 物点（箭头尖端）光线数
const N_BASE = 5; // 物点（箭头底端）光线数
const S = { V: 0, H: 1, BLUR: 2, TIPY: 3, BASEY: 4, SPX: 5, SPY: 6 };
const N_STATE = 7;

const _w = new THREE.Vector3();
const _v = new THREE.Vector3();
const _r = { p1: [0, 0], p2: [0, 0], d: [0, 0] };
const _rays = [];

function drawMonitor(g, w, h) {
  g.clearRect(0, 0, w, h);
  g.fillStyle = '#0b1117';
  g.fillRect(0, 0, w, h);
  g.strokeStyle = 'rgba(120,220,255,0.3)';
  g.lineWidth = 2;
  g.strokeRect(4, 4, w - 8, h - 8);
  g.fillStyle = 'rgba(207,230,242,0.75)';
  g.font = `600 ${Math.round(h * 0.09)}px Bahnschrift, "Microsoft YaHei UI", sans-serif`;
  g.textAlign = 'left';
  g.textBaseline = 'alphabetic';
  g.fillText('观察屏（像）', w * 0.05, h * 0.95);
}

export class LensExperiment extends Experiment {
  constructor(ctx) {
    super(ctx);
    Object.assign(this, meta);
    this.physicsDt = 1 / 120;
    this.historyInterval = 0.5;
    this.sampleInterval = 1 / 30;
    this.camera = { position: [0.05, 1.5, 1.4], target: [0.02, 1.12, 0] };
    this.activePreset = 'standard';
    this._pts = []; // 记录的 (u, v, h', f, λ, D)
    this._n = 1.5;
    this._R = 0.1;
    this._lens = { R1: 0.1, R2: -0.1, t: LENS_T, n: 1.5 };
    this._A = 0.028; // 透镜通光半口径（几何限制）
    this._rays = [];
    this._labels = [];
    this._dragPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
    this._wasPaused = false;
    this.tips = [
      '拖拽透镜改变物距 u，拖拽观察屏改变屏距 s；把屏移到光斑最小时就是像面。',
      'u > 2f 时成倒立缩小的实像，f < u < 2f 时成倒立放大的实像，u < f 时成虚像（屏上没有像）。',
      '点击"自动对焦"：仪器把屏移到像距 v 处，验证 1/u + 1/v = 1/f。',
      '把口径 D 调大：边缘光线的焦点比近轴光线更近，像变模糊——这就是球差。',
      '把波长从 700 nm 调到 400 nm：折射率变大、焦距变短，像距随之变小——色差。',
      '右侧"光路图"实时显示每条光线在两个球面上的折射，可以看清像是怎么形成的。',
    ];
  }

  // ------------------------------------------------------------------ 参数
  defineParams() {
    return [
      { key: 'u', label: '物距 u', unit: 'cm', min: 5, max: 60, step: 0.5, value: 25, group: '物与屏 · OBJECT', hint: '可直接拖拽透镜' },
      { key: 'h', label: '物高 h', unit: 'cm', min: 0.5, max: 4, step: 0.1, value: 2, group: '物与屏 · OBJECT' },
      { key: 's', label: '屏距 s', unit: 'cm', min: 5, max: 60, step: 0.5, value: 16.7, group: '物与屏 · OBJECT', hint: '可直接拖拽观察屏' },
      { key: 'f', label: '焦距 f', unit: 'cm', min: 5, max: 20, step: 0.5, value: 10, group: '透镜 · LENS' },
      { key: 'D', label: '口径 D（光阑）', unit: 'cm', min: 0.6, max: 5, step: 0.1, value: 3, group: '透镜 · LENS', hint: '口径越大球差越明显' },
      { key: 'lambda', label: '波长 λ', unit: 'nm', min: 400, max: 700, step: 5, value: 589, group: '透镜 · LENS', hint: '决定折射率（色散）' },
      { key: 'nrays', label: '光线数', min: 3, max: 15, step: 2, value: 9, group: '显示 · VIEW' },
    ];
  }

  _set(o) {
    for (const [k, v] of Object.entries(o)) this.params[k] = v;
  }

  definePresets() {
    return [
      { id: 'standard', name: '标准成像', desc: 'u = 25 cm、f = 10 cm：成倒立缩小的实像，像距 v ≈ 16.7 cm。', apply: (e) => e._set({ u: 25, h: 2, s: 16.7, f: 10, D: 3, lambda: 589, nrays: 9 }) },
      { id: 'magnify', name: '放大镜（虚像）', desc: 'u = 6 cm < f：成正立放大的虚像，观察屏上得不到像。', apply: (e) => e._set({ u: 6, h: 2, s: 30, f: 10, D: 3, lambda: 589, nrays: 9 }) },
      { id: 'equal', name: '等大倒立', desc: 'u = 2f = 20 cm：像距也是 20 cm，像与物等大、倒立。', apply: (e) => e._set({ u: 20, h: 2, s: 20, f: 10, D: 3, lambda: 589, nrays: 9 }) },
      { id: 'far', name: '远物成像', desc: 'u = 50 cm：像距 v ≈ 12.5 cm，接近焦距——平行光成像的极限。', apply: (e) => e._set({ u: 50, h: 2, s: 12.5, f: 10, D: 3, lambda: 589, nrays: 9 }) },
      { id: 'sphere', name: '大口径球差', desc: '口径 5 cm：边缘光线焦点前移，像面弥散圆变大。', apply: (e) => e._set({ u: 25, h: 2, s: 16.7, f: 10, D: 5, lambda: 589, nrays: 15 }) },
      { id: 'chroma', name: '短波长色差', desc: 'λ = 420 nm：折射率变大，焦距变短，像距变小。', apply: (e) => e._set({ u: 25, h: 2, s: 16.7, f: 10, D: 3, lambda: 420, nrays: 9 }) },
    ];
  }

  defineActions() {
    return [
      { id: 'focus', label: '自动对焦', primary: true, hint: '把观察屏移到像距 v 处（薄透镜公式）', run: (e) => e.autoFocus() },
      { id: 'record', label: '记录数据点', hint: '记录当前的 (u, v, 像高, f, λ, D)', run: (e) => e.recordPoint() },
      { id: 'clear', label: '清除测量数据', run: (e) => e.clearData() },
    ];
  }

  // ------------------------------------------------------------------ 教学数据
  _theoryV() {
    return P.thinLensImage(this.params.u * 0.01, this.params.f * 0.01);
  }

  defineTasks() {
    return [
      {
        id: 'formula',
        title: '验证薄透镜公式',
        prompt: '在 u > f 时，把观察屏移到光斑最小的位置（像面），点击"记录数据点"；记录两个不同物距的数据，验证 1/u + 1/v = 1/f（偏差小于 3%）。',
        hint: '把 u 调到 25 cm 记录一次，再调到 35 cm 记录一次；也可以点"自动对焦"再记录。',
        explain: '薄透镜成像公式 1/u + 1/v = 1/f 是几何光学的核心。物距越大，像距越接近焦距；u = 2f 时像与物等大。',
        check: (e) => {
          const pts = e._pts.filter((p) => p.u > p.f * 1.05);
          for (let i = 0; i < pts.length; i++) {
            for (let j = i + 1; j < pts.length; j++) {
              const a = pts[i];
              const b = pts[j];
              if (Math.abs(a.u - b.u) < 3 || Math.abs(a.f - b.f) > 0.01) continue;
              const ra = Math.abs(1 / a.u + 1 / a.v - 1 / a.f) * a.f;
              const rb = Math.abs(1 / b.u + 1 / b.v - 1 / b.f) * b.f;
              if (ra < 0.03 && rb < 0.03) return { done: true, progress: 1, note: `u = ${a.u} cm → v = ${a.v.toFixed(1)} cm；u = ${b.u} cm → v = ${b.v.toFixed(1)} cm` };
            }
          }
          return { done: false, progress: Math.min(0.7, pts.length / 2), note: `已记录 ${pts.length} 个有效点（需两个不同物距）` };
        },
      },
      {
        id: 'magnify',
        title: '验证放大率',
        prompt: '记录一个清晰成像的数据点，确认像高与物高之比等于 v/u（偏差小于 5%）。',
        hint: '先用"自动对焦"把屏移到像面，再记录。',
        explain: '横向放大率 m = −v/u：像的放大倍数只由物距和像距决定，与物高无关；负号表示倒立。',
        check: (e) => {
          for (const p of e._pts) {
            if (p.u <= p.f * 1.05) continue;
            const rel = Math.abs(Math.abs(p.hImg / p.h) - p.v / p.u) / (p.v / p.u);
            if (rel < 0.05) return { done: true, progress: 1, note: `像高/物高 = ${Math.abs(p.hImg / p.h).toFixed(3)}，v/u = ${(p.v / p.u).toFixed(3)}` };
          }
          return { done: false, progress: Math.min(0.6, e._pts.length / 1), note: `已记录 ${e._pts.length} 个点` };
        },
      },
      {
        id: 'virtual',
        title: '观察虚像',
        prompt: '把物距调到小于焦距（u < f），确认此时像距 v < 0（虚像），观察屏上得不到像。',
        hint: '把 u 调到 6 cm（f = 10 cm）。',
        explain: '物体在焦点以内时，折射光线发散，反向延长线相交成虚像——放大镜就是这样工作的。虚像不能呈现在屏上。',
        check: (e) => {
          const q = e.params;
          const ok = q.u < q.f * 0.95 && this._theoryV() < 0;
          return { done: ok, progress: ok ? 1 : Math.min(0.8, q.f / Math.max(1, q.u) - 0.9), note: `u = ${q.u} cm，f = ${q.f} cm，v = ${(this._theoryV() * 100).toFixed(1)} cm` };
        },
      },
      {
        id: 'focal',
        title: '用远物法测焦距',
        prompt: '把物距调到 8 倍焦距以上并让屏清晰成像，记录数据点：像距与焦距的偏差应小于 3%。',
        hint: 'u = 50 cm（f = 10 cm）时像距约 12.5 cm；u 越大越接近 f。',
        explain: '物体在无穷远时像距等于焦距。实验中常用"平行光法"或"远物法"粗测焦距。',
        check: (e) => {
          for (const p of e._pts) {
            if (p.u < 8 * p.f) continue;
            const rel = Math.abs(p.v / p.f - 1);
            if (rel < 0.03) return { done: true, progress: 1, note: `u = ${p.u} cm 时 v = ${p.v.toFixed(2)} cm（f = ${p.f} cm）` };
          }
          return { done: false, progress: 0.3, note: '请把 u 调到 8f 以上并记录' };
        },
      },
      {
        id: 'sphere',
        title: '观察球差',
        prompt: '在同一物距下，分别用小口径（≤1.5 cm）和大口径（≥4 cm）记录清晰像距，确认大口径时像距变短。',
        hint: '口径 D 调大后，边缘光线焦点前移，像距变小。',
        explain: '球面透镜边缘的折射能力比近轴强，边缘光线的焦点更近，像面不再是理想的一点——这就是球差。缩小口径可以减小球差。',
        check: (e) => {
          const pts = e._pts.filter((p) => Math.abs(p.u - e.params.u) < 0.6);
          const small = pts.find((p) => p.D <= 1.5);
          const big = pts.find((p) => p.D >= 4);
          if (small && big && big.v < small.v - 0.05) return { done: true, progress: 1, note: `D = ${small.D} cm → v = ${small.v.toFixed(2)} cm；D = ${big.D} cm → v = ${big.v.toFixed(2)} cm` };
          return { done: false, progress: pts.length ? 0.6 : 0.2, note: '需要同一物距下小口径与大口径各记录一次' };
        },
      },
      {
        id: 'chroma',
        title: '观察色差',
        prompt: '在同一物距与口径下，分别用长波长（≥650 nm）和短波长（≤450 nm）记录清晰像距，确认短波长的像距更短。',
        hint: '玻璃对短波长的折射率更大，焦距更短。',
        explain: '同一块透镜对不同波长的光焦距不同（色散），因此白光通过透镜后不同颜色的像位置不同——这就是色差。',
        check: (e) => {
          const pts = e._pts.filter((p) => Math.abs(p.u - e.params.u) < 0.6);
          const red = pts.find((p) => p.lambda >= 650);
          const blue = pts.find((p) => p.lambda <= 450);
          if (red && blue && blue.v < red.v - 0.02) return { done: true, progress: 1, note: `λ = ${red.lambda} nm → v = ${red.v.toFixed(2)} cm；λ = ${blue.lambda} nm → v = ${blue.v.toFixed(2)} cm` };
          return { done: false, progress: pts.length ? 0.6 : 0.2, note: '需要同一物距下长波与短波各记录一次' };
        },
      },
    ];
  }

  defineKnowledge() {
    return [
      {
        title: '薄透镜成像公式',
        html: `物距 u、像距 v、焦距 f 满足
        <div class="formula">1/u + 1/v = 1/f，　放大率 m = −v/u</div>
        符号约定：实物 u &gt; 0，实像 v &gt; 0，虚像 v &lt; 0；m &lt; 0 表示倒立。`,
      },
      {
        title: '成像规律',
        html: `<b>u &gt; 2f</b>：倒立、缩小的实像（照相机）；<br>
        <b>u = 2f</b>：倒立、等大的实像；<br>
        <b>f &lt; u &lt; 2f</b>：倒立、放大的实像（投影仪、幻灯机）；<br>
        <b>u &lt; f</b>：正立、放大的虚像（放大镜），像与物同侧，屏上得不到像。`,
      },
      {
        title: '三条特殊光线',
        html: `作图法常用三条光线：<br>
        ① 平行于主光轴的光线，折射后过焦点；<br>
        ② 过光心的光线，方向不变；<br>
        ③ 过焦点的光线，折射后平行于主光轴。<br>
        三条光线的交点就是像点。本实验用<b>逐条光线追迹</b>（两个球面折射）代替作图法，能看到真实透镜的偏差。`,
      },
      {
        title: '球差',
        html: `球面透镜边缘的折射能力比近轴部分强，边缘光线的焦点比近轴光线更近：
        <div class="formula">f<sub>边缘</sub> &lt; f<sub>近轴</sub></div>
        因此即使屏在像面，光斑也不是理想的一点。缩小口径（光阑）可以减小球差——这也是望远镜、相机镜头要限制口径的原因之一。`,
      },
      {
        title: '色差',
        html: `玻璃的折射率随波长变化（柯西色散）：
        <div class="formula">n(λ) = A + B/λ²，　1/f = (n − 1)(1/R₁ − 1/R₂)</div>
        短波长（蓝光）折射率大、焦距短；长波长（红光）焦距长。白光成像时不同颜色的像位置不同，这就是色差。`,
      },
    ];
  }

  defineExtensions() {
    return [
      { q: '为什么把屏前后移动时像会变模糊？', a: '只有屏在像面时，所有光线才会聚到一点。屏偏离像面时，光线在屏上形成大小不等的弥散圆（c = D·|s − v|/v），所以像变模糊。' },
      { q: '为什么实像是倒立的？', a: '物点发出的光经过透镜后汇聚到另一侧：上方的光线折射后落到下方，下方的落到上方，所以实像上下颠倒。虚像则是反向延长线相交，保持正立。' },
      { q: '缩小口径能提高清晰度吗？', a: '能减小球差，但光通量变小、像变暗，而且衍射限制也会让光斑变大。实际镜头是综合权衡。' },
      { q: '为什么相机镜头要用多片透镜？', a: '单片球面透镜有球差、色差、像散等多种像差。多片透镜用不同折射率的玻璃互相补偿，可以把像差降到很小。' },
      { q: '物距越大像距为什么越接近焦距？', a: '由 1/v = 1/f − 1/u：u → ∞ 时 1/u → 0，v → f。这就是"平行光聚焦在焦点"的含义，也是远物法测焦距的依据。' },
      { q: '虚像能用眼睛看到，为什么屏上得不到？', a: '虚像是折射光线反向延长线的交点，实际光线并没有在那里会聚，所以屏上不会有光斑；但眼睛的晶状体能把这些发散光线重新会聚到视网膜上。' },
    ];
  }

  defineGraphs() {
    return [
      new CustomPlot({
        title: '光路图（物、透镜、屏与追迹光线）',
        height: 210,
        xLabel: 'x (cm)',
        yLabel: 'y (cm)',
        draw: function (g, w, h, e) {
          const q = e.params;
          const u = q.u * 0.01;
          const s = q.s * 0.01;
          const xlo = -u - 0.04;
          const xhi = s + 0.04;
          const ym = Math.max(0.07, q.h * 0.01 * 2.2);
          const R = this._axes(g, w, h, [xlo * 100, xhi * 100], [-ym * 100, ym * 100], { xTicks: niceTicks(xlo * 100, xhi * 100, 6), yTicks: niceTicks(-ym * 100, ym * 100, 4) });
          const X = (x) => R.x0 + (R.pw * (x * 100 - xlo * 100)) / ((xhi - xlo) * 100);
          const Y = (y) => R.y0 + R.ph * (1 - (y * 100 + ym * 100) / (2 * ym * 100));
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          // 光轴
          g.strokeStyle = 'rgba(150,232,255,0.35)';
          g.lineWidth = 1;
          g.beginPath();
          g.moveTo(X(xlo), Y(0));
          g.lineTo(X(xhi), Y(0));
          g.stroke();
          // 透镜
          g.strokeStyle = PALETTE.cyan;
          g.fillStyle = 'rgba(111,230,255,0.16)';
          g.lineWidth = 1.6;
          g.beginPath();
          g.ellipse(X(0), Y(0), Math.max(3, (LENS_T * 100 * R.pw) / ((xhi - xlo) * 100)), Math.abs(Y(e._A) - Y(0)), 0, 0, Math.PI * 2);
          g.fill();
          g.stroke();
          // 光线
          for (const r of e._rays) {
            g.strokeStyle = r.tip ? 'rgba(255,180,84,0.75)' : 'rgba(125,255,176,0.6)';
            g.lineWidth = r.tip ? 1.2 : 1;
            g.beginPath();
            g.moveTo(X(r.ox), Y(r.oy));
            g.lineTo(X(r.p1x), Y(r.p1y));
            g.lineTo(X(r.p2x), Y(r.p2y));
            g.lineTo(X(r.sx), Y(r.sy));
            g.stroke();
          }
          // 物（箭头）
          g.strokeStyle = PALETTE.amber;
          g.lineWidth = 2.4;
          g.beginPath();
          g.moveTo(X(-u), Y(0));
          g.lineTo(X(-u), Y(q.h * 0.01));
          g.stroke();
          // 屏
          g.strokeStyle = PALETTE.white;
          g.lineWidth = 2.4;
          g.beginPath();
          g.moveTo(X(s), Y(-ym * 0.9));
          g.lineTo(X(s), Y(ym * 0.9));
          g.stroke();
          g.restore();
          g.save();
          g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
          g.textBaseline = 'top';
          g.textAlign = 'center';
          g.fillStyle = PALETTE.amber;
          g.fillText('物', X(-u), R.y0 + 2);
          g.fillStyle = PALETTE.cyan;
          g.fillText('透镜', X(0), R.y0 + 2);
          g.fillStyle = PALETTE.white;
          g.fillText('屏', X(s), R.y0 + 2);
          g.restore();
        },
      }),
      new CustomPlot({
        title: '像距 v – 物距 u（理论曲线与实测点）',
        height: 190,
        xLabel: 'u (cm)',
        yLabel: 'v (cm)',
        draw: function (g, w, h, e) {
          const f = e.params.f;
          const xlo = f * 1.05;
          const xhi = 62;
          const yhi = 62;
          const R = this._axes(g, w, h, [xlo, xhi], [0, yhi], { xTicks: niceTicks(xlo, xhi, 6), yTicks: niceTicks(0, yhi, 4) });
          const X = (u) => R.x0 + (R.pw * (u - xlo)) / (xhi - xlo);
          const Y = (v) => R.y0 + R.ph * (1 - v / yhi);
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          g.strokeStyle = PALETTE.cyan;
          g.lineWidth = 2;
          g.shadowColor = PALETTE.cyan;
          g.shadowBlur = 6;
          g.beginPath();
          for (let i = 0; i <= 120; i++) {
            const u = xlo + ((xhi - xlo) * i) / 120;
            const v = (u * f) / (u - f);
            if (i === 0) g.moveTo(X(u), Y(Math.min(yhi, v)));
            else g.lineTo(X(u), Y(Math.min(yhi, v)));
          }
          g.stroke();
          g.shadowBlur = 0;
          // v = f 渐近线
          g.strokeStyle = 'rgba(255,180,84,0.5)';
          g.setLineDash([4, 3]);
          g.beginPath();
          g.moveTo(X(xlo), Y(f));
          g.lineTo(X(xhi), Y(f));
          g.stroke();
          g.setLineDash([]);
          g.fillStyle = PALETTE.amber;
          for (const p of e._pts) {
            if (p.u <= f * 1.02) continue;
            g.beginPath();
            g.arc(X(p.u), Y(Math.min(yhi, p.v)), 3, 0, Math.PI * 2);
            g.fill();
          }
          g.restore();
          // 当前工作点
          const v = e._theoryV() * 100;
          if (v > 0 && v < yhi) {
            g.fillStyle = '#fff';
            g.shadowColor = PALETTE.white;
            g.shadowBlur = 8;
            g.beginPath();
            g.arc(X(e.params.u), Y(v), 3.2, 0, Math.PI * 2);
            g.fill();
            g.shadowBlur = 0;
          }
        },
      }),
      new CustomPlot({
        title: '放大率 |m| – 物距 u',
        height: 190,
        xLabel: 'u (cm)',
        yLabel: '|m|',
        draw: function (g, w, h, e) {
          const f = e.params.f;
          const xlo = f * 1.05;
          const xhi = 62;
          const yhi = 6;
          const R = this._axes(g, w, h, [xlo, xhi], [0, yhi], { xTicks: niceTicks(xlo, xhi, 6), yTicks: niceTicks(0, yhi, 4) });
          const X = (u) => R.x0 + (R.pw * (u - xlo)) / (xhi - xlo);
          const Y = (m) => R.y0 + R.ph * (1 - Math.min(yhi, m) / yhi);
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          g.strokeStyle = PALETTE.violet;
          g.lineWidth = 2;
          g.shadowColor = PALETTE.violet;
          g.shadowBlur = 6;
          g.beginPath();
          for (let i = 0; i <= 120; i++) {
            const u = xlo + ((xhi - xlo) * i) / 120;
            const m = Math.abs(f / (u - f));
            if (i === 0) g.moveTo(X(u), Y(m));
            else g.lineTo(X(u), Y(m));
          }
          g.stroke();
          g.shadowBlur = 0;
          g.fillStyle = PALETTE.amber;
          for (const p of e._pts) {
            if (p.u <= f * 1.02) continue;
            g.beginPath();
            g.arc(X(p.u), Y(Math.abs(p.hImg / p.h)), 3, 0, Math.PI * 2);
            g.fill();
          }
          g.restore();
        },
      }),
      new LinePlot({
        title: '屏上弥散圆直径（越接近像面越小）',
        window: 30,
        yLabel: 'mm',
        xLabel: 't (s)',
        series: [{ label: '弥散圆', color: PALETTE.green, get: (e) => e.state[S.BLUR] * 1000 }],
      }),
    ];
  }

  // ------------------------------------------------------------------ 场景
  build() {
    const { mat } = this.ctx;
    const add = (geo, material, cast = true, receive = true, parent = this.root) => {
      const m = new THREE.Mesh(geo, material);
      m.castShadow = cast;
      m.receiveShadow = receive;
      parent.add(m);
      return m;
    };

    // —— 光学导轨 ——
    const rail = add(new THREE.BoxGeometry(1.5, 0.024, 0.07), mat.blackAnodized);
    rail.position.set(0, 0.012, 0);
    const rulerTex = drawnTexture(
      (g, w, h) => {
        g.fillStyle = '#14181d';
        g.fillRect(0, 0, w, h);
        g.strokeStyle = 'rgba(207,230,242,0.75)';
        g.fillStyle = 'rgba(207,230,242,0.75)';
        g.font = '600 20px Bahnschrift, Consolas, sans-serif';
        g.textAlign = 'center';
        g.textBaseline = 'top';
        for (let i = 0; i <= 150; i++) {
          const x = (w * i) / 150;
          const major = i % 10 === 0;
          g.lineWidth = major ? 3 : 1.5;
          g.beginPath();
          g.moveTo(x, 0);
          g.lineTo(x, major ? 40 : 22);
          g.stroke();
          if (major) g.fillText(String(i - 75), x, 44);
        }
      },
      { w: 2048, h: 96 }
    );
    const rulerMat = new THREE.MeshStandardMaterial({ map: rulerTex, roughness: 0.55, metalness: 0.3 });
    rulerMat.userData.shared = false;
    const ruler = add(new THREE.PlaneGeometry(1.5, 0.05).rotateX(-Math.PI / 2), rulerMat, false, true);
    ruler.position.set(0, 0.0245, 0);

    // —— 物（发光箭头）——
    this.objGroup = new THREE.Group();
    this.objGroup.position.set(OBJ_X, 0, 0);
    this.root.add(this.objGroup);
    const post = (parent, yTop) => {
      const h = yTop - 0.024;
      const p = add(new THREE.CylinderGeometry(0.006, 0.006, h, 16), mat.steel, true, true, parent);
      p.position.y = 0.024 + h / 2;
      const b = add(new THREE.BoxGeometry(0.05, 0.012, 0.06), mat.darkMetal, true, true, parent);
      b.position.y = 0.03;
      return p;
    };
    post(this.objGroup, AXIS_Y - 0.03);
    add(new THREE.BoxGeometry(0.012, 0.05, 0.03), mat.darkMetal, true, true, this.objGroup).position.y = AXIS_Y - 0.03;
    this.arrowMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffb454).multiplyScalar(1.5) });
    this.arrowMat.userData.shared = false;
    this.arrowShaft = add(new THREE.BoxGeometry(0.003, 1, 0.003), this.arrowMat, false, false, this.objGroup);
    this.arrowHead = add(new THREE.ConeGeometry(0.006, 0.014, 16), this.arrowMat, false, false, this.objGroup);

    // —— 透镜 ——
    this.lensGroup = new THREE.Group();
    this.root.add(this.lensGroup);
    post(this.lensGroup, AXIS_Y - 0.045);
    const ring = add(new THREE.TorusGeometry(0.034, 0.004, 12, 48).rotateY(Math.PI / 2), mat.darkMetal, true, true, this.lensGroup);
    ring.position.y = AXIS_Y;
    const lensMat = mat.phys({ color: 0xbfe6ff, metalness: 0, roughness: 0.03, transparent: true, opacity: 0.16, envMapIntensity: 0.7, depthWrite: false, side: THREE.FrontSide });
    lensMat.userData.shared = false;
    this.lensMesh = add(new THREE.SphereGeometry(0.1, 40, 24), lensMat, false, false, this.lensGroup);
    this.lensMesh.position.y = AXIS_Y;

    // —— 观察屏 ——
    this.screenGroup = new THREE.Group();
    this.root.add(this.screenGroup);
    post(this.screenGroup, AXIS_Y - 0.06);
    const cardMat = mat.std({ color: 0x8f949a, metalness: 0, roughness: 0.6 });
    cardMat.userData.shared = false;
    this.card = add(new THREE.BoxGeometry(0.003, 0.12, 0.1), cardMat, true, true, this.screenGroup);
    this.card.position.y = AXIS_Y;

    // —— 监视器（显示屏上的像）——
    this.monCanvas = document.createElement('canvas');
    this.monCanvas.width = 256;
    this.monCanvas.height = 256;
    this.mctx = this.monCanvas.getContext('2d');
    this.monTex = new THREE.CanvasTexture(this.monCanvas);
    this.monTex.colorSpace = THREE.SRGBColorSpace;
    const monTex2 = drawnTexture(drawMonitor, { w: 512, h: 256 });
    const monMat = new THREE.MeshStandardMaterial({ map: monTex2, roughness: 0.5, metalness: 0.2, emissive: 0xffffff, emissiveMap: monTex2, emissiveIntensity: 0.2 });
    monMat.userData.shared = false;
    const mon = add(new THREE.BoxGeometry(0.3, 0.2, 0.06), mat.plasticBlack);
    mon.position.set(0.32, 0.124, -0.24);
    const monFace = add(new THREE.PlaneGeometry(0.27, 0.17), monMat, false, false);
    monFace.position.set(0.32, 0.128, -0.2095);
    this.monMat = new THREE.MeshBasicMaterial({ map: this.monTex });
    this.monMat.userData.shared = false;
    const monImg = add(new THREE.PlaneGeometry(0.13, 0.13), this.monMat, false, false);
    monImg.position.set(0.385, 0.13, -0.209);

    // —— 光线 ——
    this.tipTrails = [];
    this.baseTrails = [];
    for (let i = 0; i < N_TIP; i++) {
      const t = new Trail({ max: 8, color: 0xffb454, width: 1.5, fade: false, minStep: 0, opacity: 0.85 });
      this.root.add(t.line);
      this.tipTrails.push(t);
    }
    for (let i = 0; i < N_BASE; i++) {
      const t = new Trail({ max: 8, color: 0x7dffb0, width: 1.2, fade: false, minStep: 0, opacity: 0.7 });
      this.root.add(t.line);
      this.baseTrails.push(t);
    }

    // —— 空间标签 ——
    const L = this.ctx.labels;
    const world = (x, y, z) => _w.set(x, y + LAB.benchY, z);
    this.labObj = L.add({ text: () => `物 · u = ${this.params.u.toFixed(1)} cm`, position: () => world(OBJ_X, AXIS_Y + 0.06, 0), color: 'amber', offset: [0, -4] });
    this.labLens = L.add({ text: () => `透镜 · f = ${this.params.f.toFixed(1)} cm`, position: () => world(this.lensGroup.position.x, AXIS_Y + 0.075, 0), color: 'cyan', offset: [0, -4] });
    this.labScreen = L.add({ text: () => `屏 · s = ${this.params.s.toFixed(1)} cm`, position: () => world(this.screenGroup.position.x, AXIS_Y + 0.09, 0), color: 'white', cls: 'plain', offset: [0, -4] });
    this.labImg = L.add({ text: () => { const v = this._theoryV(); return v > 0 ? `像距 v = ${(v * 100).toFixed(1)} cm（理论）` : `虚像 · v = ${(v * 100).toFixed(1)} cm`; }, position: () => world((this.lensGroup.position.x + this.screenGroup.position.x) / 2, AXIS_Y - 0.075, 0.03), color: 'green', offset: [0, -2] });
    this.labBlur = L.add({ text: () => `弥散圆 ${(this.state[S.BLUR] * 1000).toFixed(2)} mm`, position: () => world(this.screenGroup.position.x + 0.02, AXIS_Y - 0.09, 0.05), color: 'white', cls: 'plain', offset: [0, -2] });
    this._labels.push(this.labObj, this.labLens, this.labScreen, this.labImg, this.labBlur);

    // —— 拖拽：透镜（改物距）与屏（改屏距）——
    const planeFn = () => this._dragPlane.setFromNormalAndCoplanarPoint(_v.set(0, 0, 1), _w.set(0, AXIS_Y + LAB.benchY, 0));
    this.ctx.drag.add(this.lensGroup, {
      plane: planeFn,
      onStart: () => {
        this._wasPaused = this.ctx.app.sim.paused;
        this.ctx.app.sim.paused = true;
      },
      onDrag: (pt) => {
        const u = (pt.x - OBJ_X) * 100;
        this.setParam('u', Math.min(60, Math.max(5, Math.round(u * 2) / 2)));
      },
      onEnd: () => {
        this.ctx.app.sim.paused = this._wasPaused;
        this.ctx.app.ui.syncTransport();
      },
    });
    this.ctx.drag.add(this.screenGroup, {
      plane: planeFn,
      onStart: () => {
        this._wasPaused = this.ctx.app.sim.paused;
        this.ctx.app.sim.paused = true;
      },
      onDrag: (pt) => {
        const s = (pt.x - this.lensGroup.position.x) * 100;
        this.setParam('s', Math.min(60, Math.max(5, Math.round(s * 2) / 2)));
      },
      onEnd: () => {
        this.ctx.app.sim.paused = this._wasPaused;
        this.ctx.app.ui.syncTransport();
      },
    });
  }

  // ------------------------------------------------------------------ 物理
  _updateLens() {
    const q = this.params;
    const lam = q.lambda * 1e-9;
    const n = P.cauchyIndex(1.5046, 4.2e-15, lam);
    const f = q.f * 0.01;
    const R = 2 * (n - 1) * f; // 由薄透镜公式反推曲率半径
    this._n = n;
    this._R = R;
    this._lens = { R1: R, R2: -R, t: LENS_T, n };
    this._A = Math.sqrt(Math.max(1e-6, R * R - (R - LENS_T / 2) ** 2));
  }

  _initState() {
    this.allocState(N_STATE);
    this._updateLens();
    this._trace();
  }

  _afterReset() {
    this._updateLens();
    this._trace();
  }

  _afterRestore() {
    this._updateLens();
    this._trace();
  }

  /** 追迹全部光线，写入 this._rays 并更新状态量（像位置、像高、弥散圆） */
  _trace() {
    const q = this.params;
    this._updateLens();
    const u = q.u * 0.01;
    const s = q.s * 0.01;
    const hObj = q.h * 0.01;
    const D = Math.min(q.D * 0.01, 2 * this._A) / 2; // 有效半口径
    const lens = this._lens;
    const rays = [];
    const tipHits = [];
    const baseHits = [];
    const nTip = Math.max(1, Math.min(N_TIP, Math.round(q.nrays)));
    const nBase = Math.max(1, Math.min(N_BASE, Math.round(q.nrays / 2)));
    const traceSet = (oy, count, tip) => {
      for (let i = 0; i < count; i++) {
        const yl = count === 1 ? 0 : -D + (2 * D * i) / (count - 1);
        const r = { p1: [0, 0], p2: [0, 0], d: [0, 0] };
        if (!P.traceLens(-u, oy, yl, lens, r)) continue;
        const k = r.d[1] / r.d[0];
        const sy = r.p2[1] + k * (s - r.p2[0]);
        rays.push({ tip, ox: -u, oy, p1x: r.p1[0], p1y: r.p1[1], p2x: r.p2[0], p2y: r.p2[1], sx: s, sy, r });
        (tip ? tipHits : baseHits).push(sy);
      }
    };
    traceSet(hObj, nTip, true);
    traceSet(0, nBase, false);
    this._rays = rays;
    // 由出射光线求像点（最小二乘）
    const img = P.imageFromRays(rays.map((x) => x.r));
    const st = this.state;
    st[S.V] = img ? img.x : NaN;
    st[S.H] = img ? img.y : NaN;
    // 屏上弥散圆：尖端光线落点的最大差
    let blur = 0;
    if (tipHits.length > 1) blur = Math.max(...tipHits) - Math.min(...tipHits);
    st[S.BLUR] = blur;
    st[S.TIPY] = tipHits.length ? tipHits.reduce((a, b) => a + b, 0) / tipHits.length : NaN;
    st[S.BASEY] = baseHits.length ? baseHits.reduce((a, b) => a + b, 0) / baseHits.length : NaN;
    st[S.SPX] = s;
    st[S.SPY] = st[S.TIPY];
  }

  _step() {
    this._trace();
  }

  // —— 测量 ——
  recordPoint() {
    const q = this.params;
    const v = this._theoryV();
    if (!(v > 0)) {
      this.ctx.ui.toast('当前成虚像（u < f），观察屏上得不到像，无法记录', 'warn', 3200);
      return;
    }
    const blur = this.state[S.BLUR];
    const hImg = this.state[S.TIPY];
    this._pts.push({ u: q.u, v: q.s, hImg: Math.abs(hImg), h: q.h, f: q.f, lambda: q.lambda, D: q.D, blur });
    if (this._pts.length > 300) this._pts.shift();
    this.ctx.ui.toast(`已记录：u = ${q.u} cm，屏距 s = ${q.s} cm，像高 ${(Math.abs(hImg) * 100).toFixed(2)} cm，弥散圆 ${(blur * 1000).toFixed(2)} mm`, 'info', 2800);
  }

  autoFocus() {
    const v = this._theoryV();
    if (!(v > 0)) {
      this.ctx.ui.toast('当前成虚像（u < f），没有实像面可以对焦', 'warn', 3200);
      return;
    }
    this.setParam('s', Math.round(v * 100 * 2) / 2);
    this.ctx.ui.toast(`已把屏移到像距 v = ${(v * 100).toFixed(1)} cm`, 'good', 2600);
  }

  clearData() {
    this._pts = [];
    this.ctx.ui.toast('已清除测量数据', 'info', 2000);
  }

  // ------------------------------------------------------------------ 画面同步
  _drawMonitor() {
    const g = this.mctx;
    const S2 = 256;
    const half = S2 / 2;
    const q = this.params;
    g.fillStyle = '#04090d';
    g.fillRect(0, 0, S2, S2);
    const k = (half - 12) / 0.06; // 屏上 ±6 cm 映射到画布
    // 十字丝
    g.strokeStyle = 'rgba(120,220,255,0.25)';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(half, 0);
    g.lineTo(half, S2);
    g.moveTo(0, half);
    g.lineTo(S2, half);
    g.stroke();
    // 光斑
    for (const r of this._rays) {
      const px = half + r.p2y * 0; // 光线落点在屏上只有竖直方向（屏垂直于光轴）
      void px;
    }
    // 屏上的光斑：尖端光线（琥珀）与底端光线（青）
    for (const r of this._rays) {
      const py = half - r.sy * k;
      g.fillStyle = r.tip ? 'rgba(255,180,84,0.85)' : 'rgba(125,255,176,0.85)';
      g.beginPath();
      g.arc(half, py, r.tip ? 5 : 4, 0, Math.PI * 2);
      g.fill();
    }
    // 像（箭头）：连接底端与尖端的平均落点
    const tipY = this.state[S.TIPY];
    const baseY = this.state[S.BASEY];
    if (Number.isFinite(tipY) && Number.isFinite(baseY)) {
      g.strokeStyle = 'rgba(242,251,255,0.9)';
      g.lineWidth = 3;
      g.beginPath();
      g.moveTo(half, half - baseY * k);
      g.lineTo(half, half - tipY * k);
      g.stroke();
      const dir = tipY > baseY ? 1 : -1;
      g.fillStyle = 'rgba(242,251,255,0.9)';
      g.beginPath();
      g.moveTo(half, half - tipY * k + dir * 9);
      g.lineTo(half - 6, half - tipY * k);
      g.lineTo(half + 6, half - tipY * k);
      g.closePath();
      g.fill();
    }
    this.monTex.needsUpdate = true;
    void q;
  }

  sync() {
    const q = this.params;
    const u = q.u * 0.01;
    const s = q.s * 0.01;
    this.lensGroup.position.x = OBJ_X + u;
    this.screenGroup.position.x = OBJ_X + u + s;
    // 物（箭头）
    const h = q.h * 0.01;
    this.arrowShaft.scale.y = Math.max(0.001, h);
    this.arrowShaft.position.y = AXIS_Y + h / 2;
    this.arrowHead.position.y = AXIS_Y + h + 0.007;
    // 透镜外形（球面）
    const R = this._R;
    const sc = 1;
    this.lensMesh.scale.set((LENS_T / 2 / R) * 1.0 + 0.02, sc, sc);
    void sc;
    // 光线
    let it = 0;
    let ib = 0;
    for (const r of this._rays) {
      const t = r.tip ? this.tipTrails[it++] : this.baseTrails[ib++];
      if (!t) continue;
      t.reset();
      t._push(OBJ_X + r.ox, AXIS_Y + r.oy, 0);
      t._push(this.lensGroup.position.x + r.p1x, AXIS_Y + r.p1y, 0);
      t._push(this.lensGroup.position.x + r.p2x, AXIS_Y + r.p2y, 0);
      t._push(this.screenGroup.position.x, AXIS_Y + r.sy, 0);
      t.update();
    }
    for (; it < N_TIP; it++) {
      this.tipTrails[it].reset();
      this.tipTrails[it].update();
    }
    for (; ib < N_BASE; ib++) {
      this.baseTrails[ib].reset();
      this.baseTrails[ib].update();
    }
    this._drawMonitor();
  }

  onShowChange(key, v) {
    if (key === 'labels') for (const l of this._labels) l.setVisible(v);
    else if (key === 'trails') {
      for (const t of this.tipTrails) t.setVisible(v);
      for (const t of this.baseTrails) t.setVisible(v);
    }
  }

  // ------------------------------------------------------------------ 读数
  readouts() {
    const q = this.params;
    const st = this.state;
    const u = q.u * 0.01;
    const f = q.f * 0.01;
    const v = this._theoryV();
    const m = P.magnification(u, f);
    const vMeas = st[S.V];
    const type = v > 0 ? (Math.abs(m) > 1.001 ? (m < 0 ? '倒立放大实像' : '正立放大实像') : Math.abs(m) < 0.999 ? '倒立缩小实像' : '倒立等大实像') : '正立放大虚像';
    const list = [
      { label: '物距 u', value: q.u.toFixed(1), unit: 'cm' },
      { label: '焦距 f', value: q.f.toFixed(1), unit: 'cm' },
      { label: '像距 v（薄透镜公式）', value: (v * 100).toFixed(2), unit: 'cm', tone: 'a' },
      { label: '像距 v（光线追迹）', value: Number.isFinite(vMeas) ? (vMeas * 100).toFixed(2) : '—', unit: 'cm', tone: 'a' },
      { label: '屏距 s', value: q.s.toFixed(1), unit: 'cm' },
      { label: '放大率 m', value: m.toFixed(3), unit: '×', tone: 'b' },
      { label: '像高 h′', value: (Math.abs(m) * q.h).toFixed(2), unit: 'cm', tone: 'b' },
      { label: '像的性质', value: type, unit: '', tone: 'good' },
      { label: '屏上弥散圆', value: (st[S.BLUR] * 1000).toFixed(2), unit: 'mm' },
      { label: '折射率 n(λ)', value: this._n.toFixed(4), unit: '' },
      { label: '曲率半径 R', value: (this._R * 100).toFixed(1), unit: 'cm' },
      { label: '光焦度 1/f', value: P.diopter(f).toFixed(1), unit: 'D' },
    ];
    return list;
  }

  series() {
    const q = this.params;
    const st = this.state;
    return {
      u_cm: q.u,
      f_cm: q.f,
      s_cm: q.s,
      v_theory_cm: this._theoryV() * 100,
      v_trace_cm: Number.isFinite(st[S.V]) ? st[S.V] * 100 : 0,
      h_img_cm: Number.isFinite(st[S.TIPY]) ? st[S.TIPY] * 100 : 0,
      blur_mm: st[S.BLUR] * 1000,
      n: this._n,
    };
  }
}

export function create(ctx) {
  return new LensExperiment(ctx);
}
