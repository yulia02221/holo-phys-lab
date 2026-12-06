// ============================================================================
// 实验 · 放射性半衰期与盖革计数器
// 传统教具难以呈现：计数率随时间的指数衰减（含统计涨落）、ln R–t 的线性关系、
// 计数率随距离的平方反比律、以及死时间造成的"计数率饱和"
//   · 物理内核：src/experiments/decay/physics.js（指数衰变 + 泊松计数 + 死时间）
//   · 画面：放射源 + 铅屏蔽 + 可拖拽的盖革管 + 计数器（实时读数）
// ============================================================================
import * as THREE from 'three';
import { Experiment, sci } from '../../core/experiment.js';
import { LinePlot, CustomPlot, PALETTE } from '../../core/plotting.js';
import { LAB } from '../../core/environment.js';
import { drawnTexture } from '../../core/textures.js';
import * as P from './physics.js';

export const meta = {
  id: 'decay',
  name: '半衰期与盖革计数器',
  en: 'HALF-LIFE & GEIGER COUNTER',
  tagline: 'R(t) = R₀·2^(−t/T½)，计数服从泊松分布',
};

const BASE_T = 0.02;
const Y0 = 0.13;
const X_SRC = -0.2;
const X_TUBE0 = -0.05; // 盖革管窗口位置（r = 10 cm 时）

const _w = new THREE.Vector3();
const _v = new THREE.Vector3();

/** 把时间格式化为易读形式 */
function fmtTime(t) {
  if (t < 120) return `${t.toFixed(1)} s`;
  if (t < 7200) return `${(t / 60).toFixed(2)} min`;
  if (t < 172800) return `${(t / 3600).toFixed(2)} h`;
  if (t < 3.156e7) return `${(t / 86400).toFixed(2)} d`;
  return `${(t / 3.156e7).toFixed(2)} y`;
}

export class DecayExperiment extends Experiment {
  constructor(ctx) {
    super(ctx);
    Object.assign(this, meta);
    this.camera = { position: [0.06, 1.5, 0.95], target: [0, 1.02, 0] };
    this.activePreset = 'ba';
    this._dragPlane = new THREE.Plane();
    this._labels = [];
    this._pts = [];
    this._hist = [];
    this._dispKey = '';
    this._flash = 0;
    this.tips = [
      '放射源每时每刻都在衰变：计数率随时间按指数规律下降，每隔一个半衰期减半。',
      '把计数率取对数：ln R 与时间成直线，斜率的绝对值就是 ln2/T½。',
      '拖动盖革管改变距离：计数率按 1/r² 变化（探测器对源所张的立体角）。',
      '加入铅屏蔽：计数率按 e^(−μx) 衰减。',
      '把死时间调大：计数率越高，"漏计"越严重，实测计数率会饱和。',
      '计数有随机涨落：1 秒内计数 N 的相对涨落约为 1/√N——这就是放射性测量的统计误差。',
    ];
  }

  defineParams() {
    return [
      { key: 'isotope', label: '放射源', type: 'select', value: 'ba137m', options: P.ISOTOPES.map((i) => ({ value: i.key, label: i.label })), group: '放射源 · SOURCE', hint: '切换后重新开始衰变', reset: true },
      { key: 'r', label: '源到探测器距离 r', unit: 'cm', min: 5, max: 30, step: 0.5, value: 10, group: '几何 · GEOMETRY', hint: '也可直接拖拽盖革管' },
      { key: 'shield', label: '铅屏蔽厚度 x', unit: 'mm', min: 0, max: 20, step: 0.5, value: 0, group: '几何 · GEOMETRY', hint: '0 表示不加屏蔽' },
      { key: 'bg', label: '本底计数率', unit: '1/s', min: 0, max: 3, step: 0.05, value: 0.3, group: '探测器 · GEIGER', hint: '宇宙射线与环境辐射' },
      { key: 'tau', label: '死时间 τ', unit: 'μs', min: 0, max: 500, step: 5, value: 100, group: '探测器 · GEIGER', hint: '盖革管每次放电后的恢复时间' },
      { key: 'speed', label: '时间加速', unit: '×', min: 1, max: 1e8, value: 10, log: true, group: '探测器 · GEIGER', hint: '长半衰期需要加速时间' },
    ];
  }

  _set(o) {
    for (const [k, v] of Object.entries(o)) this.params[k] = v;
  }

  definePresets() {
    return [
      { id: 'ba', name: '钡-137m（2.55 min）', desc: '经典实验：每 153 秒计数率减半，十几秒内就能测出半衰期。', apply: (e) => e._set({ isotope: 'ba137m', r: 10, shield: 0, bg: 0.3, tau: 100, speed: 10 }) },
      { id: 'na', name: '钠-24（15 h）', desc: '半衰期很长：需要把时间加速到 2×10⁴ 倍。', apply: (e) => e._set({ isotope: 'na24', r: 10, shield: 0, bg: 0.3, tau: 100, speed: 2e4 }) },
      { id: 'i', name: '碘-131（8.02 d）', desc: '医学常用同位素：时间加速到 10⁶ 倍。', apply: (e) => e._set({ isotope: 'i131', r: 10, shield: 0, bg: 0.3, tau: 100, speed: 1e6 }) },
      { id: 'co', name: '钴-60（5.27 y）', desc: '半衰期以年计：时间加速到 10⁸ 倍。', apply: (e) => e._set({ isotope: 'co60', r: 10, shield: 0, bg: 0.3, tau: 100, speed: 1e8 }) },
      { id: 'far', name: '远距离（平方反比）', desc: '距离加倍到 20 cm：计数率降为 1/4。', apply: (e) => e._set({ isotope: 'ba137m', r: 20, shield: 0, bg: 0.3, tau: 100, speed: 10 }) },
    ];
  }

  defineActions() {
    return [
      { id: 'record', label: '记录当前计数率', primary: true, hint: '把当前时刻与计数率记入测量表', run: (e) => e.record() },
      { id: 'reset', label: '重新开始衰变', hint: '把放射源换回"刚制备好"的状态', run: (e) => e.ctx.app.reset() },
      { id: 'clear', label: '清空测量数据', run: (e) => e.clearData() },
    ];
  }

  defineTasks() {
    return [
      {
        id: 'halflife',
        title: '测量半衰期',
        prompt: '记录至少 6 个计数率点（时间跨度超过一个半衰期）：拟合出的半衰期与设定值偏差应小于 10%。',
        hint: '每隔几秒点一次"记录当前计数率"；拟合在"ln R – t"图上自动完成。',
        explain: '指数衰变 R = R₀·2^(−t/T½) 取对数后是直线：ln R = ln R₀ − (ln2/T½)·t，斜率给出半衰期。',
        check: (e) => {
          const q = e.params;
          const pts = e._pts.filter((r) => r.iso === q.isotope);
          if (pts.length < 6) return { done: false, progress: 0.15 + 0.08 * pts.length, note: `已记录 ${pts.length} 个点（需 6 个以上）` };
          const half = P.halfLife(e._p());
          const span = pts[pts.length - 1].t - pts[0].t;
          if (span < half) return { done: false, progress: 0.6, note: `时间跨度 ${fmtTime(span)}，还不到一个半衰期（${fmtTime(half)}）` };
          const f = P.fitHalfLife(pts);
          const dev = Math.abs(f.half / half - 1);
          return {
            done: dev < 0.1,
            progress: Math.min(0.95, 0.7 + 0.25 * (1 - Math.min(1, dev / 0.2))),
            note: `拟合 T½ = ${fmtTime(f.half)}（设定 ${fmtTime(half)}，偏差 ${(dev * 100).toFixed(1)}%）`,
          };
        },
      },
      {
        id: 'exponential',
        title: '验证指数衰变',
        prompt: '记录 6 个以上计数率点：ln R 与时间应成直线（相关系数大于 0.98）。',
        hint: '直线关系说明衰变率与剩余核数成正比——这正是指数衰变的特征。',
        explain: '每时每刻都有相同比例的核衰变，所以剩余核数按指数规律减少。',
        check: (e) => {
          const q = e.params;
          const pts = e._pts.filter((r) => r.iso === q.isotope);
          if (pts.length < 6) return { done: false, progress: 0.2 + 0.08 * pts.length, note: `已记录 ${pts.length} 个点（需 6 个以上）` };
          const f = P.fitHalfLife(pts);
          return {
            done: f.r < -0.98,
            progress: Math.min(0.95, 0.5 + 0.45 * Math.min(1, Math.abs(f.r))),
            note: `相关系数 r = ${f.r.toFixed(4)}（需 |r| > 0.98）`,
          };
        },
      },
      {
        id: 'inverse',
        title: '验证平方反比律',
        prompt: '在两个不同距离（都小于 15 cm）下各记录一次计数率：两者之比应等于距离平方的反比（偏差小于 10%）。',
        hint: '把盖革管拖到 10 cm 记录一次，再拖到 15 cm 记录一次。',
        explain: '探测器接收到的粒子数与它对源所张的立体角成正比，而立体角 ∝ 1/r²。',
        check: (e) => {
          const pts = e._pts.filter((r) => r.iso === e.params.isotope && r.shield < 0.01 && r.r < 0.15);
          const byR = new Map();
          for (const r of pts) if (!byR.has(r.r) || byR.get(r.r).t < r.t) byR.set(r.r, r);
          const arr = [...byR.values()].filter((r) => Math.abs(r.t - (byR.get(r.r) || r).t) < 1e-9);
          if (arr.length < 2) return { done: false, progress: 0.3, note: `已记录 ${arr.length} 个不同距离的计数率（需 2 个以上）` };
          const a = arr[0];
          const b = arr[arr.length - 1];
          const net = (x) => Math.max(0.01, x.rate - e.params.bg);
          const dev = Math.abs(net(a) / net(b) / ((b.r / a.r) ** 2) - 1);
          return {
            done: dev < 0.1,
            progress: Math.min(0.95, 0.6 + 0.35 * (1 - Math.min(1, dev / 0.2))),
            note: `r = ${(a.r * 100).toFixed(1)} cm 与 ${(b.r * 100).toFixed(1)} cm：计数率比 ${(net(a) / net(b)).toFixed(3)}（理论 ${((b.r / a.r) ** 2).toFixed(3)}，偏差 ${(dev * 100).toFixed(1)}%）`,
          };
        },
      },
      {
        id: 'statistic',
        title: '观察统计涨落',
        prompt: '运行一段时间（计数率较高）：1 秒计数的相对标准差应接近 1/√N（偏差小于 30%）。',
        hint: '放射性计数服从泊松分布：标准差等于 √N，所以计数越多相对误差越小。',
        explain: '每个核的衰变是独立的随机事件，所以计数服从泊松分布；这是放射性测量误差的来源。',
        check: (e) => {
          const h = e._hist;
          if (h.length < 20) return { done: false, progress: 0.3, note: `已收集 ${h.length} 个 1 秒计数（需 20 个以上）` };
          const mean = h.reduce((a, b) => a + b, 0) / h.length;
          const sd = Math.sqrt(h.reduce((a, b) => a + (b - mean) * (b - mean), 0) / h.length);
          const rel = mean > 0 ? sd / mean : 1;
          const ref = mean > 0 ? 1 / Math.sqrt(mean) : 1;
          const dev = Math.abs(rel / ref - 1);
          return {
            done: dev < 0.3,
            progress: Math.min(0.95, 0.5 + 0.45 * (1 - Math.min(1, dev / 0.6))),
            note: `平均 ${mean.toFixed(1)} 计数/秒，相对标准差 ${(rel * 100).toFixed(1)}%（泊松理论 ${(ref * 100).toFixed(1)}%，偏差 ${(dev * 100).toFixed(1)}%）`,
          };
        },
      },
    ];
  }

  defineKnowledge() {
    return [
      {
        title: '指数衰变与半衰期',
        html: `放射性核素的数目按指数规律减少：
        <div class="formula">N(t) = N₀·2<sup>−t/T½</sup>，　R(t) = R₀·2<sup>−t/T½</sup></div>
        半衰期 T½ 是核数减少一半所需的时间；计数率同样每过一个半衰期减半。`,
      },
      {
        title: '用计数率测半衰期',
        html: `取对数后得到直线：
        <div class="formula">ln R = ln R₀ − <span class="frac"><span>ln 2</span><span>T½</span></span>·t</div>
        测出直线的斜率 k 即可得到 T½ = ln2/|k|。`,
      },
      {
        title: '平方反比律',
        html: `探测器接收到的粒子数与它对源所张的立体角成正比：
        <div class="formula">R ∝ <span class="frac"><span>1</span><span>r²</span></span></div>
        距离加倍，计数率降为 1/4。`,
      },
      {
        title: '盖革计数器与死时间',
        html: `盖革管每次放电后有一段"死时间"τ，期间入射粒子不被记录：
        <div class="formula">R<sub>实测</sub> = <span class="frac"><span>R</span><span>1 + R·τ</span></span></div>
        计数率很高时漏计严重，实测计数率会趋于饱和（上限 1/τ）。`,
      },
      {
        title: '统计涨落',
        html: `放射性计数服从泊松分布：
        <div class="formula">σ = √N，　相对误差 = <span class="frac"><span>1</span><span>√N</span></span></div>
        所以要提高测量精度就必须增加计数——延长测量时间或提高计数率。`,
      },
    ];
  }

  defineExtensions() {
    return [
      { q: '为什么计数率会"饱和"？', a: '死时间 τ 内盖革管无法响应新的粒子，计数率的上限是 1/τ；高计数率时实测值明显低于真实值。' },
      { q: '本底辐射从哪里来？', a: '宇宙射线、土壤与建筑材料中的天然放射性核素；测量时必须先测本底并从计数率中扣除。' },
      { q: '为什么半衰期测量要记录多个点？', a: '单次计数有统计涨落，多点拟合才能得到可靠的斜率；时间跨度至少要覆盖一个半衰期。' },
      { q: '铅屏蔽为什么能减少计数？', a: 'γ 射线通过物质时按 e^(−μx) 衰减：铅的吸收系数大，是常用的屏蔽材料。' },
      { q: '钡-137m 为什么适合教学？', a: '半衰期只有 2.55 分钟，十几分钟内就能完成测量，而且可以从铯-137 发生器中方便地"淋洗"出来。' },
      { q: '怎样减小统计误差？', a: '增加计数：延长测量时间、缩短源到探测器的距离、提高计数率（但要避免死时间饱和）。' },
    ];
  }

  defineGraphs() {
    return [
      new CustomPlot({
        title: '计数率随时间（对数坐标）',
        height: 190,
        xLabel: 't',
        yLabel: 'R (1/s)',
        draw: function (g, w, h, e) {
          const pts = e._pts;
          const tmax = Math.max(10, pts.length ? pts[pts.length - 1].t : e.state[P.S.T]);
          const rmax = Math.max(10, ...pts.map((r) => r.rate), e.state[P.S.RM]);
          const R = this._axes(g, w, h, [0, tmax], [Math.log10(0.1), Math.log10(rmax * 2)], { xTicks: null, yTicks: null, logY: true });
          const X = (v) => R.x0 + (R.pw * v) / tmax;
          const Y = (v) => R.y0 + R.ph * (1 - (Math.log10(Math.max(0.1, v)) - Math.log10(0.1)) / (Math.log10(rmax * 2) - Math.log10(0.1)));
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          // 理论曲线
          g.strokeStyle = 'rgba(111,230,255,0.5)';
          g.lineWidth = 1.3;
          g.beginPath();
          for (let i = 0; i <= 100; i++) {
            const t = (tmax * i) / 100;
            const v = P.measuredRate(e._p(), t);
            if (i === 0) g.moveTo(X(t), Y(v));
            else g.lineTo(X(t), Y(v));
          }
          g.stroke();
          g.fillStyle = PALETTE.amber;
          for (const pt of pts) {
            g.beginPath();
            g.arc(X(pt.t), Y(pt.rate), 2.8, 0, Math.PI * 2);
            g.fill();
          }
          g.restore();
          g.save();
          g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
          g.fillStyle = 'rgba(205,236,255,0.74)';
          g.textAlign = 'left';
          g.textBaseline = 'top';
          g.fillText(`T½ = ${fmtTime(P.halfLife(e._p()))}，当前 t = ${fmtTime(e.state[P.S.T])}`, R.x0 + 6, R.y0 + 4);
          g.restore();
        },
      }),
      new CustomPlot({
        title: 'ln R – t（斜率 = −ln2/T½）',
        height: 190,
        xLabel: 't',
        yLabel: 'ln R',
        draw: function (g, w, h, e) {
          const pts = e._pts;
          const tmax = Math.max(10, pts.length ? pts[pts.length - 1].t : e.state[P.S.T]);
          const ys = pts.map((r) => Math.log(Math.max(1e-3, r.rate)));
          const ylo = ys.length ? Math.min(...ys) - 0.3 : 0;
          const yhi = ys.length ? Math.max(...ys) + 0.3 : 6;
          const R = this._axes(g, w, h, [0, tmax], [ylo, yhi], { xTicks: null, yTicks: null });
          const X = (v) => R.x0 + (R.pw * v) / tmax;
          const Y = (v) => R.y0 + R.ph * (1 - (v - ylo) / (yhi - ylo));
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          if (pts.length >= 2) {
            const f = P.fitHalfLife(pts);
            const n = pts.length;
            const sx = pts.reduce((a, r) => a + r.t, 0);
            const sy = ys.reduce((a, v) => a + v, 0);
            const sxx = pts.reduce((a, r) => a + r.t * r.t, 0);
            const sxy = pts.reduce((a, r, i) => a + r.t * ys[i], 0);
            const k = (n * sxy - sx * sy) / Math.max(1e-12, n * sxx - sx * sx);
            const b = (sy - k * sx) / n;
            g.strokeStyle = PALETTE.amber;
            g.lineWidth = 1.5;
            g.beginPath();
            g.moveTo(X(0), Y(b));
            g.lineTo(X(tmax), Y(b + k * tmax));
            g.stroke();
            void f;
          }
          g.fillStyle = '#fff';
          for (const pt of pts) {
            g.beginPath();
            g.arc(X(pt.t), Y(Math.log(Math.max(1e-3, pt.rate))), 3, 0, Math.PI * 2);
            g.fill();
          }
          g.restore();
          g.save();
          g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
          g.fillStyle = 'rgba(205,236,255,0.74)';
          g.textAlign = 'left';
          g.textBaseline = 'top';
          const f = P.fitHalfLife(pts);
          g.fillText(pts.length >= 3 ? `拟合 T½ = ${fmtTime(f.half)}，r = ${f.r.toFixed(3)}` : '记录 3 个以上点后显示拟合', R.x0 + 6, R.y0 + 4);
          g.restore();
        },
      }),
      new CustomPlot({
        title: '计数率随距离（平方反比律）',
        height: 190,
        xLabel: 'r (cm)',
        yLabel: 'R (1/s)',
        draw: function (g, w, h, e) {
          const p = e._p();
          const top = Math.max(10, P.measuredRate({ ...p, r: 0.05 }, 0)) * 1.1;
          const R = this._axes(g, w, h, [5, 30], [0, top], { xTicks: [5, 10, 20, 30], yTicks: null });
          const X = (v) => R.x0 + (R.pw * (v - 5)) / 25;
          const Y = (v) => R.y0 + R.ph * (1 - v / top);
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          g.strokeStyle = 'rgba(179,155,255,0.7)';
          g.lineWidth = 1.5;
          g.beginPath();
          for (let i = 0; i <= 100; i++) {
            const r = 0.05 + (0.25 * i) / 100;
            const v = P.measuredRate({ ...p, r }, 0);
            if (i === 0) g.moveTo(X(r * 100), Y(Math.min(top, v)));
            else g.lineTo(X(r * 100), Y(Math.min(top, v)));
          }
          g.stroke();
          g.fillStyle = PALETTE.amber;
          for (const pt of e._pts) {
            g.beginPath();
            g.arc(X(pt.r * 100), Y(Math.min(top, pt.rate)), 2.8, 0, Math.PI * 2);
            g.fill();
          }
          g.strokeStyle = '#f2fbff';
          g.beginPath();
          g.moveTo(X(e.params.r), R.y0);
          g.lineTo(X(e.params.r), R.y0 + R.ph);
          g.stroke();
          g.restore();
        },
      }),
      new CustomPlot({
        title: '1 秒计数的统计分布（泊松分布）',
        height: 190,
        xLabel: '计数 N',
        yLabel: '概率',
        draw: function (g, w, h, e) {
          const hist = e._hist;
          const mean = hist.length ? hist.reduce((a, b) => a + b, 0) / hist.length : 0;
          const sd = hist.length ? Math.sqrt(hist.reduce((a, b) => a + (b - mean) * (b - mean), 0) / hist.length) : 1;
          const lo = Math.max(0, Math.floor(mean - 4 * Math.max(1, sd)));
          const hi = Math.ceil(mean + 4 * Math.max(1, sd));
          const bins = new Array(hi - lo + 1).fill(0);
          for (const c of hist) if (c >= lo && c <= hi) bins[c - lo]++;
          const top = Math.max(0.05, ...bins.map((b) => b / Math.max(1, hist.length)));
          const R = this._axes(g, w, h, [lo, hi], [0, top * 1.15], { xTicks: null, yTicks: null });
          const X = (v) => R.x0 + (R.pw * (v - lo)) / Math.max(1, hi - lo);
          const Y = (v) => R.y0 + R.ph * (1 - v / (top * 1.15));
          g.save();
          g.fillStyle = 'rgba(111,230,255,0.55)';
          for (let i = 0; i < bins.length; i++) {
            const v = bins[i] / Math.max(1, hist.length);
            const bw = Math.max(2, (R.pw / bins.length) * 0.7);
            g.fillRect(X(lo + i) - bw / 2, Y(v), bw, Math.max(1, R.y0 + R.ph - Y(v)));
          }
          // 泊松理论
          if (mean > 0) {
            g.strokeStyle = PALETTE.amber;
            g.lineWidth = 1.5;
            g.beginPath();
            let lf = 0;
            for (let k = lo; k <= hi; k++) {
              if (k === lo) lf = k * Math.log(mean) - mean;
              else lf += Math.log(mean) - Math.log(k);
              const v = Math.exp(lf);
              if (k === lo) g.moveTo(X(k), Y(v));
              else g.lineTo(X(k), Y(v));
            }
            g.stroke();
          }
          g.restore();
          g.save();
          g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
          g.fillStyle = 'rgba(205,236,255,0.74)';
          g.textAlign = 'left';
          g.textBaseline = 'top';
          g.fillText(hist.length ? `平均 ${mean.toFixed(1)}，σ = ${sd.toFixed(2)}（√N = ${Math.sqrt(mean).toFixed(2)}），${hist.length} 个样本` : '运行后显示统计分布', R.x0 + 6, R.y0 + 4);
          g.restore();
        },
      }),
    ];
  }

  build() {
    const { mat } = this.ctx;
    this.allocState(P.S.N);
    this.gun = mat.darkMetal.clone();
    this.gun.color.setHex(0x343940);
    this.gun.roughness = 0.62;
    this.gun.userData.shared = false;
    this.steel = mat.std({ color: 0xb4bac2, metalness: 0.6, roughness: 0.35 });
    this.steel.userData.shared = false;
    this.lead = mat.std({ color: 0x5a6068, metalness: 0.5, roughness: 0.6 });
    this.lead.userData.shared = false;
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.9, BASE_T, 0.14), this.gun);
    rail.position.set(0, BASE_T / 2, 0);
    rail.castShadow = true;
    rail.receiveShadow = true;
    this.root.add(rail);
    // 放射源
    const src = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.04, 20), this.steel);
    src.position.set(X_SRC, Y0, 0);
    src.castShadow = true;
    this.root.add(src);
    const srcPost = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, Y0 - 0.02 - BASE_T, 12), this.gun);
    srcPost.position.set(X_SRC, BASE_T + (Y0 - 0.02 - BASE_T) / 2, 0);
    this.root.add(srcPost);
    this.srcGlow = new THREE.Mesh(new THREE.SphereGeometry(0.014, 16, 12), mat.glowGreen);
    this.srcGlow.position.set(X_SRC, Y0, 0);
    this.root.add(this.srcGlow);
    // 铅屏蔽
    this.shield = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.1, 0.1), this.lead);
    this.shield.position.set(X_SRC + 0.05, Y0, 0);
    this.root.add(this.shield);
    // 盖革管
    this.tube = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.14, 20).rotateZ(Math.PI / 2), this.gun);
    body.position.x = 0.07;
    body.castShadow = true;
    this.tube.add(body);
    const win = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.004, 16).rotateZ(Math.PI / 2), this.steel);
    win.position.x = -0.001;
    this.tube.add(win);
    this.flash = new THREE.Mesh(new THREE.SphereGeometry(0.012, 12, 10), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0 }));
    this.flash.position.x = 0.0;
    this.tube.add(this.flash);
    const tPost = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, Y0 - 0.018 - BASE_T, 12), this.gun);
    tPost.position.set(0.07, -(Y0 - 0.018 - BASE_T) / 2 - 0.018, 0);
    this.tube.add(tPost);
    this.tube.position.set(X_TUBE0, Y0, 0);
    this.root.add(this.tube);
    this.ctx.drag.add(this.tube, {
      plane: () => this._dragPlane.setFromNormalAndCoplanarPoint(_v.set(0, 1, 0), _w.set(0, Y0 + LAB.benchY, 0)),
      keepOffset: false,
      onStart: (pt) => this._applyTube(pt),
      onDrag: (pt) => this._applyTube(pt),
      onEnd: () => this.ctx.ui?.onParamChanged?.('r', this.params.r),
    });
    // 计数器
    const counter = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.11, 0.1), this.gun);
    counter.position.set(0.22, BASE_T + 0.055, -0.1);
    counter.castShadow = true;
    this.root.add(counter);
    this.dispMat = new THREE.MeshBasicMaterial({ map: null });
    this.dispMat.userData.shared = false;
    const disp = new THREE.Mesh(new THREE.PlaneGeometry(0.17, 0.08), this.dispMat);
    disp.position.set(0.22, BASE_T + 0.058, -0.049);
    this.root.add(disp);
    // 空间标签
    const L2 = this.ctx.labels;
    const world = (x, y, z) => _w.set(x, y + LAB.benchY, z);
    this.labR = L2.add({ text: () => `r = ${this.params.r.toFixed(1)} cm`, position: () => world(X_SRC + 0.5 * (this.tube.position.x - X_SRC), Y0 + 0.07, 0), color: 'cyan', offset: [0, -4] });
    this.labS = L2.add({ text: () => `剩余 ${(this.state[P.S.FRAC] * 100).toFixed(1)}% · t = ${fmtTime(this.state[P.S.T])}`, position: () => world(X_SRC, Y0 + 0.12, 0), color: 'green', offset: [0, -4] });
    this.labHit = L2.add({ text: () => '拖拽盖革管改变距离', position: () => world(0, 0.03, 0.1), color: 'white', cls: 'plain', offset: [0, -2] });
    this._labels.push(this.labR, this.labS, this.labHit);
    this.sync(1, 0);
  }

  _applyTube(pt) {
    const r = Math.max(0.05, Math.min(0.3, pt.x - X_SRC));
    this.params.r = Math.round(r * 1000) / 10;
    this.armTasks();
  }

  _p() {
    const q = this.params;
    return { isotope: q.isotope, r: q.r / 100, bg: q.bg, tau: q.tau * 1e-6, shield: q.shield * 1e-3 };
  }

  _initState() {
    P.initDecay(this.state, this._p());
    this._hist = [];
  }

  _afterReset() {
    this._pts = [];
    this._hist = [];
  }

  _step(h) {
    const q = this.params;
    const s = this.state;
    const before = s[P.S.CNT1];
    const t1Before = s[P.S.T1];
    P.stepDecay(s, this._p(), h * q.speed);
    // 1 秒窗口结束时记录一次计数（用于统计涨落）
    if (s[P.S.T1] < t1Before && t1Before > 0) {
      this._hist.push(before);
      if (this._hist.length > 400) this._hist.shift();
    }
    // 盖革计数声：每步的计数都响（限频由音频层处理）
    const n = s[P.S.LASTC];
    if (n > 0) {
      this._flash = 1;
      this.ctx.audio?.click?.({ gain: 0.14, freq: 2400 + Math.random() * 600, key: 'decay', gap: 35 });
    }
  }

  record() {
    const s = this.state;
    const q = this.params;
    this._pts.push({ t: s[P.S.T], rate: s[P.S.RATE], iso: q.isotope, r: q.r / 100, shield: q.shield / 1000 });
    if (this._pts.length > 80) this._pts.shift();
    this.ctx.ui?.toast?.(`已记录：t = ${fmtTime(s[P.S.T])}，R = ${s[P.S.RATE].toFixed(2)} /s`, 'good', 2200);
  }

  clearData() {
    this._pts = [];
    this._hist = [];
    this.ctx.ui?.toast?.('测量数据已清空', 'info', 1800);
  }

  sync(alpha = 1) {
    const s = this.state;
    const q = this.params;
    const r = q.r / 100;
    this.tube.position.set(X_SRC + r, Y0, 0);
    this.shield.visible = q.shield > 0;
    this.shield.scale.x = Math.max(1, q.shield / 10);
    this.shield.position.set(X_SRC + 0.5 * r, Y0, 0);
    this._flash = Math.max(0, this._flash - 0.08);
    this.flash.material.opacity = 0.7 * this._flash;
    this.srcGlow.scale.setScalar(0.4 + 0.6 * s[P.S.FRAC]);
    // 计数器显示（每秒刷新一次）
    const key = `${Math.round(s[P.S.RATE] * 10)}|${Math.round(s[P.S.CNT])}|${Math.round(s[P.S.T])}`;
    if (key !== this._dispKey) {
      this._dispKey = key;
      const tex = drawnTexture(
        (g, w, h) => {
          g.fillStyle = '#061014';
          g.fillRect(0, 0, w, h);
          g.strokeStyle = 'rgba(111,230,255,0.5)';
          g.lineWidth = 3;
          g.strokeRect(3, 3, w - 6, h - 6);
          g.fillStyle = '#7dffb0';
          g.font = `${Math.round(h * 0.34)}px Bahnschrift, Consolas, monospace`;
          g.textAlign = 'right';
          g.textBaseline = 'middle';
          g.fillText(`${s[P.S.RATE].toFixed(1)} /s`, w - 14, h * 0.34);
          g.fillStyle = '#6fe6ff';
          g.font = `${Math.round(h * 0.22)}px Bahnschrift, Consolas, monospace`;
          g.fillText(`N = ${Math.round(s[P.S.CNT])}`, w - 14, h * 0.7);
          g.textAlign = 'left';
          g.fillText(`t = ${fmtTime(s[P.S.T])}`, 14, h * 0.7);
        },
        { w: 512, h: 240 }
      );
      if (this.dispMat.map) this.dispMat.map.dispose();
      this.dispMat.map = tex;
      this.dispMat.needsUpdate = true;
    }
    const lab = this.show.labels;
    for (const l of this._labels) l.setVisible(lab);
    void alpha;
  }

  onShowChange(key, v) {
    if (key === 'labels') for (const l of this._labels) l.setVisible(v);
  }

  readouts() {
    const s = this.state;
    const q = this.params;
    const p = this._p();
    const half = P.halfLife(p);
    const f = P.fitHalfLife(this._pts.filter((r) => r.iso === q.isotope));
    const list = [
      { label: '仿真时间 t', value: fmtTime(s[P.S.T]), unit: '', tone: 'a' },
      { label: '实测计数率 R', value: s[P.S.RATE].toFixed(2), unit: '1/s', tone: 'b' },
      { label: '真实计数率（含本底）', value: s[P.S.RTRUE].toFixed(2), unit: '1/s' },
      { label: '受死时间影响后', value: s[P.S.RM].toFixed(2), unit: '1/s' },
      { label: '累计计数 N', value: Math.round(s[P.S.CNT]).toString(), unit: '' },
      { label: '剩余核素比例', value: `${(s[P.S.FRAC] * 100).toFixed(2)} %`, unit: '' },
      { label: '已过半衰期数', value: (s[P.S.T] / half).toFixed(2), unit: '个' },
      { label: '设定半衰期 T½', value: fmtTime(half), unit: '', tone: 'good' },
      { label: '拟合半衰期', value: f.half ? fmtTime(f.half) : '—', unit: '', tone: 'good' },
      { label: '源到探测器距离 r', value: q.r.toFixed(1), unit: 'cm' },
      { label: '死时间 τ', value: q.tau.toFixed(0), unit: 'μs' },
      { label: '计数率上限 1/τ', value: q.tau > 0 ? (1e6 / q.tau).toFixed(0) : '∞', unit: '1/s' },
      { label: '已记录数据', value: String(this._pts.length), unit: '组' },
    ];
    return list;
  }

  series() {
    const s = this.state;
    const q = this.params;
    return {
      t: s[P.S.T],
      rate: s[P.S.RATE],
      true_rate: s[P.S.RTRUE],
      counts: s[P.S.CNT],
      remaining: s[P.S.FRAC],
      isotope: q.isotope,
      r: q.r,
      speed: q.speed,
    };
  }
}

export function create(ctx) {
  return new DecayExperiment(ctx);
}
