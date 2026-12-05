// ============================================================================
// 实时绘图：折线图 / 相图 / 柱状图（Canvas 2D，按设备像素比渲染保证锐利）
// ============================================================================

const C = {
  grid: 'rgba(120, 220, 255, 0.09)',
  gridStrong: 'rgba(120, 220, 255, 0.2)',
  axis: 'rgba(150, 232, 255, 0.5)',
  text: 'rgba(205, 236, 255, 0.74)',
  textDim: 'rgba(190, 220, 245, 0.45)',
};

export const PALETTE = {
  cyan: '#6fe6ff',
  teal: '#3ff0d0',
  amber: '#ffb454',
  magenta: '#ff6fb5',
  green: '#7dffb0',
  red: '#ff6464',
  white: '#f2fbff',
  violet: '#b79bff',
};

export function niceTicks(min, max, count = 5) {
  if (!(max > min)) {
    max = min + 1;
    min -= 0;
  }
  const span = max - min;
  const raw = span / Math.max(1, count);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const step = (norm < 1.5 ? 1 : norm < 3.5 ? 2 : norm < 7.5 ? 5 : 10) * mag;
  const first = Math.ceil(min / step - 1e-9) * step;
  const out = [];
  for (let v = first; v <= max + step * 1e-6 && out.length < 40; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  return out;
}

export function fmtNum(v, digits = 3) {
  if (v == null || !isFinite(v)) return '—';
  const a = Math.abs(v);
  if (a === 0) return '0';
  if (a >= 1e5 || a < 1e-3) {
    const s = v.toExponential(Math.max(0, digits - 1));
    const [m, e] = s.split('e');
    const ei = Number(e);
    return `${m}×10^${ei}`;
  }
  return Number(v.toPrecision(digits)).toString();
}

export function fmtTick(v, step) {
  if (v === 0) return '0';
  const a = Math.abs(v);
  if (a >= 1e5 || a < 1e-3) {
    const e = Math.floor(Math.log10(a));
    const m = v / 10 ** e;
    const ms = Math.abs(m - Math.round(m)) < 1e-6 ? String(Math.round(m)) : m.toFixed(1);
    return `${ms}e${e}`;
  }
  const dec = step ? Math.max(0, Math.min(6, -Math.floor(Math.log10(step)) + (Number.isInteger(step / 10 ** Math.floor(Math.log10(step))) ? 0 : 1))) : 3;
  return v.toFixed(dec);
}

/** 粘性范围：扩张立即生效，收缩缓慢过渡，避免坐标轴抖动 */
class StickyRange {
  constructor() {
    this.lo = 0;
    this.hi = 1;
    this.ready = false;
  }
  reset() {
    this.ready = false;
  }
  update(lo, hi, k = 0.1) {
    if (!isFinite(lo) || !isFinite(hi)) return;
    if (hi - lo < 1e-12) {
      lo -= 0.5;
      hi += 0.5;
    }
    if (!this.ready) {
      this.lo = lo;
      this.hi = hi;
      this.ready = true;
      return;
    }
    this.lo = lo < this.lo ? lo : this.lo + (lo - this.lo) * k;
    this.hi = hi > this.hi ? hi : this.hi + (hi - this.hi) * k;
  }
}

const M = { l: 46, r: 10, t: 10, b: 22 };

export class Plot {
  constructor(o = {}) {
    this.title = o.title || '';
    this.height = o.height || 150;
    this.sampleEvery = o.sampleEvery || 1 / 120;
    this.xLabel = o.xLabel || '';
    this.yLabel = o.yLabel || '';
    this.legend = o.legend || null;
    this._last = -Infinity;
  }
  clear() {
    this._last = -Infinity;
    this._clear();
  }
  _clear() {}
  sample(exp, t) {
    if (t >= this._last && t - this._last < this.sampleEvery - 1e-9) return;
    this._last = t;
    this._sample(exp, t);
  }
  _sample() {}
  draw(g, w, h, exp) {
    g.clearRect(0, 0, w, h);
    this._draw(g, w, h, exp);
  }
  _draw() {}

  _axes(g, w, h, xr, yr, { xTicks = null, yTicks = null, logY = false } = {}) {
    const x0 = M.l;
    const y0 = M.t;
    const pw = Math.max(10, w - M.l - M.r);
    const ph = Math.max(10, h - M.t - M.b);
    g.save();
    g.font = '10px Bahnschrift, Consolas, sans-serif';
    g.lineWidth = 1;
    // 网格 + 刻度
    if (yTicks) {
      for (const v of yTicks) {
        const y = logY ? y0 + ph * (1 - (v - yr[0]) / (yr[1] - yr[0])) : y0 + ph * (1 - (v - yr[0]) / (yr[1] - yr[0]));
        if (y < y0 - 0.5 || y > y0 + ph + 0.5) continue;
        g.strokeStyle = C.grid;
        g.beginPath();
        g.moveTo(x0, Math.round(y) + 0.5);
        g.lineTo(x0 + pw, Math.round(y) + 0.5);
        g.stroke();
        g.fillStyle = C.textDim;
        g.textAlign = 'right';
        g.textBaseline = 'middle';
        g.fillText(logY ? `1e${Math.round(v)}` : fmtTick(v, (yr[1] - yr[0]) / 5), x0 - 5, y);
      }
    }
    if (xTicks) {
      const step = xTicks.length > 1 ? xTicks[1] - xTicks[0] : 1;
      for (const v of xTicks) {
        const x = x0 + (pw * (v - xr[0])) / (xr[1] - xr[0]);
        if (x < x0 - 0.5 || x > x0 + pw + 0.5) continue;
        g.strokeStyle = C.grid;
        g.beginPath();
        g.moveTo(Math.round(x) + 0.5, y0);
        g.lineTo(Math.round(x) + 0.5, y0 + ph);
        g.stroke();
        g.fillStyle = C.textDim;
        g.textAlign = 'center';
        g.textBaseline = 'top';
        g.fillText(fmtTick(v, step), x, y0 + ph + 4);
      }
    }
    // 边框
    g.strokeStyle = C.axis;
    g.strokeRect(Math.round(x0) + 0.5, Math.round(y0) + 0.5, Math.round(pw), Math.round(ph));
    // 轴标签
    g.fillStyle = C.text;
    g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
    if (this.xLabel) {
      g.textAlign = 'right';
      g.textBaseline = 'bottom';
      g.fillText(this.xLabel, w - M.r, h - 1);
    }
    if (this.yLabel) {
      g.textAlign = 'left';
      g.textBaseline = 'top';
      g.fillText(this.yLabel, 4, 1);
    }
    g.restore();
    return { x0, y0, pw, ph };
  }
}

// ---------------------------------------------------------------------------
export class LinePlot extends Plot {
  /**
   * series: [{ label, color, get(exp) → number }]
   * window: 显示的时间窗口（秒）；logY: 纵轴对数
   */
  constructor(o) {
    super(o);
    this.series = o.series || [];
    this.window = o.window ?? 20;
    this.logY = !!o.logY;
    this.fixedY = o.yMin != null && o.yMax != null ? [o.yMin, o.yMax] : null;
    this.maxPoints = o.maxPoints || 6000;
    this.legend = this.series.map((s) => ({ label: s.label, color: s.color }));
    this.data = this.series.map(() => ({ t: new Float64Array(this.maxPoints), v: new Float64Array(this.maxPoints), n: 0, head: 0 }));
    this.yr = new StickyRange();
    this.tEnd = 0;
    this.unit = o.unit || '';
  }
  _clear() {
    for (const d of this.data) {
      d.n = 0;
      d.head = 0;
    }
    this.yr.reset();
    this.tEnd = 0;
  }
  _sample(exp, t) {
    this.tEnd = t;
    for (let i = 0; i < this.series.length; i++) {
      const d = this.data[i];
      const v = this.series[i].get(exp);
      d.t[d.head] = t;
      d.v[d.head] = Number.isFinite(v) ? v : NaN;
      d.head = (d.head + 1) % this.maxPoints;
      if (d.n < this.maxPoints) d.n++;
    }
  }
  _draw(g, w, h) {
    const tEnd = this.tEnd;
    const tStart = tEnd > this.window ? tEnd - this.window : 0;
    const xr = [tStart, Math.max(this.window, tEnd)];
    // 可见范围
    let lo = Infinity;
    let hi = -Infinity;
    for (const d of this.data) {
      for (let k = 0; k < d.n; k++) {
        const i = (d.head - 1 - k + this.maxPoints * 2) % this.maxPoints;
        if (d.t[i] < tStart) break;
        const v = this.logY ? (d.v[i] > 0 ? Math.log10(d.v[i]) : NaN) : d.v[i];
        if (!isFinite(v)) continue;
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    }
    let yr;
    if (this.fixedY) yr = this.logY ? [Math.log10(this.fixedY[0]), Math.log10(this.fixedY[1])] : this.fixedY;
    else {
      if (!isFinite(lo)) {
        lo = this.logY ? -6 : -1;
        hi = this.logY ? 0 : 1;
      }
      const pad = (hi - lo) * 0.1 || 0.5;
      this.yr.update(lo - pad, hi + pad);
      yr = [this.yr.lo, this.yr.hi];
    }
    const yTicks = this.logY
      ? (() => {
          const out = [];
          for (let v = Math.ceil(yr[0]); v <= yr[1]; v++) out.push(v);
          return out;
        })()
      : niceTicks(yr[0], yr[1], 4);
    const xTicks = niceTicks(xr[0], xr[1], 5);
    const R = this._axes(g, w, h, xr, yr, { xTicks, yTicks, logY: this.logY });
    g.save();
    g.beginPath();
    g.rect(R.x0, R.y0, R.pw, R.ph);
    g.clip();
    g.lineJoin = 'round';
    g.lineCap = 'round';
    for (let s = 0; s < this.series.length; s++) {
      const d = this.data[s];
      if (d.n < 2) continue;
      const col = this.series[s].color || PALETTE.cyan;
      const stride = Math.max(1, Math.ceil(d.n / (R.pw * 2)));
      g.strokeStyle = col;
      g.lineWidth = 1.6;
      g.shadowColor = col;
      g.shadowBlur = 6;
      g.beginPath();
      let started = false;
      for (let k = 0; k < d.n; k += stride) {
        const i = (d.head - 1 - k + this.maxPoints * 2) % this.maxPoints;
        const t = d.t[i];
        if (t < tStart) break;
        const raw = d.v[i];
        const v = this.logY ? (raw > 0 ? Math.log10(raw) : NaN) : raw;
        if (!isFinite(v)) {
          started = false;
          continue;
        }
        const x = R.x0 + (R.pw * (t - xr[0])) / (xr[1] - xr[0]);
        const y = R.y0 + R.ph * (1 - (v - yr[0]) / (yr[1] - yr[0]));
        if (!started) {
          g.moveTo(x, y);
          started = true;
        } else g.lineTo(x, y);
      }
      g.stroke();
      g.shadowBlur = 0;
      // 末端光点
      const last = (d.head - 1 + this.maxPoints) % this.maxPoints;
      if (d.n > 0 && isFinite(d.v[last]) && (!this.logY || d.v[last] > 0)) {
        const v = this.logY ? Math.log10(d.v[last]) : d.v[last];
        const x = R.x0 + (R.pw * (d.t[last] - xr[0])) / (xr[1] - xr[0]);
        const y = R.y0 + R.ph * (1 - (v - yr[0]) / (yr[1] - yr[0]));
        if (x >= R.x0 && x <= R.x0 + R.pw && y >= R.y0 && y <= R.y0 + R.ph) {
          g.fillStyle = '#fff';
          g.beginPath();
          g.arc(x, y, 2.4, 0, Math.PI * 2);
          g.fill();
          g.strokeStyle = col;
          g.lineWidth = 1.5;
          g.stroke();
        }
      }
    }
    g.restore();
  }
}

// ---------------------------------------------------------------------------
export class PhasePlot extends Plot {
  /**
   * series: [{ x(exp), y(exp), color, label }]；trail：每条曲线保留点数
   * 也兼容单曲线写法：{ x, y, color }
   */
  constructor(o) {
    const series = o.series || [{ x: o.x, y: o.y, color: o.color || PALETTE.cyan, label: o.label }];
    super({ ...o, legend: series.filter((s) => s.label).map((s) => ({ label: s.label, color: s.color })) });
    this.series = series;
    this.trail = o.trail || 900;
    this.fixedX = o.xRange || null;
    this.fixedY = o.yRange || null;
    this.bufs = series.map(() => new Float64Array(this.trail * 2));
    this.ns = series.map(() => 0);
    this.heads = series.map(() => 0);
    this.curs = series.map(() => [0, 0]);
    this.xr = new StickyRange();
    this.yr = new StickyRange();
  }
  _clear() {
    this.ns.fill(0);
    this.heads.fill(0);
    this.xr.reset();
    this.yr.reset();
  }
  _sample(exp) {
    for (let s = 0; s < this.series.length; s++) {
      const x = this.series[s].x(exp);
      const y = this.series[s].y(exp);
      if (!isFinite(x) || !isFinite(y)) continue;
      const buf = this.bufs[s];
      const head = this.heads[s];
      buf[head * 2] = x;
      buf[head * 2 + 1] = y;
      this.heads[s] = (head + 1) % this.trail;
      if (this.ns[s] < this.trail) this.ns[s]++;
      this.curs[s][0] = x;
      this.curs[s][1] = y;
    }
  }
  _draw(g, w, h) {
    let xlo = Infinity;
    let xhi = -Infinity;
    let ylo = Infinity;
    let yhi = -Infinity;
    for (let s = 0; s < this.series.length; s++) {
      const buf = this.bufs[s];
      const n = this.ns[s];
      const head = this.heads[s];
      for (let k = 0; k < n; k++) {
        const i = ((head - 1 - k + this.trail * 2) % this.trail) * 2;
        const x = buf[i];
        const y = buf[i + 1];
        if (x < xlo) xlo = x;
        if (x > xhi) xhi = x;
        if (y < ylo) ylo = y;
        if (y > yhi) yhi = y;
      }
    }
    if (!isFinite(xlo)) {
      xlo = -1;
      xhi = 1;
      ylo = -1;
      yhi = 1;
    }
    const xr = this.fixedX || [0, 0];
    const yr = this.fixedY || [0, 0];
    if (!this.fixedX) {
      const pad = (xhi - xlo) * 0.12 || 0.5;
      this.xr.update(xlo - pad, xhi + pad);
      xr[0] = this.xr.lo;
      xr[1] = this.xr.hi;
    }
    if (!this.fixedY) {
      const pad = (yhi - ylo) * 0.12 || 0.5;
      this.yr.update(ylo - pad, yhi + pad);
      yr[0] = this.yr.lo;
      yr[1] = this.yr.hi;
    }
    const R = this._axes(g, w, h, xr, yr, { xTicks: niceTicks(xr[0], xr[1], 4), yTicks: niceTicks(yr[0], yr[1], 4) });
    const X = (v) => R.x0 + (R.pw * (v - xr[0])) / (xr[1] - xr[0]);
    const Y = (v) => R.y0 + R.ph * (1 - (v - yr[0]) / (yr[1] - yr[0]));
    g.save();
    g.beginPath();
    g.rect(R.x0, R.y0, R.pw, R.ph);
    g.clip();
    g.lineJoin = 'round';
    g.lineCap = 'round';
    // 分段渐隐
    const chunks = 18;
    for (let s = 0; s < this.series.length; s++) {
      const buf = this.bufs[s];
      const n = this.ns[s];
      const head = this.heads[s];
      const color = this.series[s].color || PALETTE.cyan;
      const per = Math.max(1, Math.ceil(n / chunks));
      for (let c = 0; c < chunks; c++) {
        const k0 = c * per;
        const k1 = Math.min(n, k0 + per);
        if (k0 >= n) break;
        g.strokeStyle = color;
        g.globalAlpha = 0.06 + 0.94 * ((c + 1) / chunks) ** 1.6;
        g.lineWidth = 1.2 + 0.9 * ((c + 1) / chunks);
        g.beginPath();
        for (let k = k0; k < k1; k++) {
          const i = ((head - 1 - k + this.trail * 2) % this.trail) * 2;
          const x = X(buf[i]);
          const y = Y(buf[i + 1]);
          if (k === k0) g.moveTo(x, y);
          else g.lineTo(x, y);
        }
        g.stroke();
      }
      g.globalAlpha = 1;
      if (n > 0) {
        const x = X(this.curs[s][0]);
        const y = Y(this.curs[s][1]);
        g.fillStyle = color;
        g.shadowColor = color;
        g.shadowBlur = 10;
        g.beginPath();
        g.arc(x, y, 3.2, 0, Math.PI * 2);
        g.fill();
        g.shadowBlur = 0;
        g.fillStyle = '#fff';
        g.beginPath();
        g.arc(x, y, 1.4, 0, Math.PI * 2);
        g.fill();
      }
    }
    g.restore();
  }
}

// ---------------------------------------------------------------------------
export class BarPlot extends Plot {
  /** bars: [{ label, color, get(exp) }]；stacked: 堆叠显示 */
  constructor(o) {
    super({ ...o, sampleEvery: o.sampleEvery || 1 / 30 });
    this.bars = o.bars || [];
    this.stacked = !!o.stacked;
    this.fixedMax = o.yMax ?? null;
    this.legend = o.legend === false ? null : this.bars.map((b) => ({ label: b.label, color: b.color }));
    this.vals = new Float64Array(this.bars.length);
    this.ymax = new StickyRange();
  }
  _clear() {
    this.vals.fill(0);
    this.ymax.reset();
  }
  _sample(exp) {
    for (let i = 0; i < this.bars.length; i++) {
      const v = this.bars[i].get(exp);
      this.vals[i] = Number.isFinite(v) ? v : 0;
    }
  }
  _draw(g, w, h) {
    const n = this.bars.length;
    if (!n) return;
    let total = 0;
    let mx = 0;
    for (let i = 0; i < n; i++) {
      const v = Math.max(0, this.vals[i]);
      total += v;
      if (v > mx) mx = v;
    }
    let top = this.stacked ? total : mx;
    if (this.fixedMax != null) top = this.fixedMax;
    else {
      this.ymax.update(0, top * 1.18 || 1, 0.2);
      top = this.ymax.hi;
    }
    const yTicks = niceTicks(0, top, 3);
    const R = this._axes(g, w, h, [0, n], [0, top], { xTicks: null, yTicks });
    const bw = Math.min(54, (R.pw / n) * 0.62);
    g.save();
    g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
    g.textAlign = 'center';
    let acc = 0;
    for (let i = 0; i < n; i++) {
      const cx = R.x0 + (R.pw * (i + 0.5)) / n;
      const v = Math.max(0, this.vals[i]);
      const base = this.stacked ? acc : 0;
      const bh = (R.ph * v) / top;
      const y = R.y0 + R.ph - (R.ph * base) / top - bh;
      const col = this.bars[i].color || PALETTE.cyan;
      const grad = g.createLinearGradient(0, y, 0, y + bh);
      grad.addColorStop(0, col);
      grad.addColorStop(1, 'rgba(0,0,0,0.15)');
      g.fillStyle = col;
      g.globalAlpha = 0.9;
      g.shadowColor = col;
      g.shadowBlur = 8;
      g.fillRect(cx - bw / 2, y, bw, Math.max(1, bh));
      g.shadowBlur = 0;
      g.globalAlpha = 1;
      g.fillStyle = grad;
      g.globalAlpha = 0.25;
      g.fillRect(cx - bw / 2, y, bw, Math.max(1, bh));
      g.globalAlpha = 1;
      if (bh > 14) {
        g.fillStyle = '#04121c';
        g.textBaseline = 'middle';
        g.fillText(fmtNum(v, 3), cx, y + Math.min(bh / 2, 9));
      }
      g.fillStyle = C.text;
      g.textBaseline = 'top';
      g.fillText(this.bars[i].label, cx, R.y0 + R.ph + 4);
      acc += v;
    }
    g.restore();
  }
}

// ---------------------------------------------------------------------------
/** 自定义绘图：draw(g, w, h, exp)；可选 onSample(exp, t) 按采样节拍调用 */
export class CustomPlot extends Plot {
  constructor(o) {
    super(o);
    this.fn = o.draw;
    this.onSample = o.onSample || null;
  }
  _sample(exp, t) {
    if (this.onSample) this.onSample(exp, t);
  }
  _draw(g, w, h, exp) {
    this.fn(g, w, h, exp);
  }
}
