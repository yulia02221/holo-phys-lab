// ============================================================================
// 实验 04 · 耦合振子与共振
// 气垫导轨上的三个弹簧耦合小车：简正模与模态分解、拍频与能量传递、
// 受迫振动与共振、频率响应曲线
// ============================================================================
import * as THREE from 'three';
import { Experiment, DEG, sci, sciHtml } from '../../core/experiment.js';
import { LinePlot, BarPlot, CustomPlot, PALETTE, niceTicks } from '../../core/plotting.js';
import { VectorArrow, Trail } from '../../core/interact.js';
import { drawnTexture } from '../../core/textures.js';
import { helixSpring, placeAlongX, tubeCable } from '../../core/props.js';
import { LAB } from '../../core/environment.js';
import * as P from './physics.js';

export const meta = {
  id: 'oscillators',
  name: '耦合振子',
  en: 'OSCILLATORS · RESONANCE',
  tagline: '简正模、拍频与共振',
};

// —— 器材尺寸（米；root 局部坐标：y = 0 为实验台面）——
const RAIL_LEN = 1.6; // 导轨长度
const RAIL_Y0 = 0.062; // 导轨底面高度
const RAIL_H = 0.076; // 导轨截面高
const BASE_HW = 0.046; // 截面底面半宽
const TOP_HW = 0.008; // 截面顶面半宽（气垫面）
const APEX = RAIL_Y0 + RAIL_H; // 导轨顶面高度
const X_PLATE = 0.82; // 两端挡板位置
const X_ANCHOR = 0.7; // 弹簧固定端（左侧为振动台伸缩杆端）
const X_EQ = [-0.35, 0, 0.35]; // 三个小车的平衡位置
const CART_L = 0.11; // 小车长度
const CART_H = 0.04;
const CART_W = 0.072;
const Y_BODY = APEX + 0.03; // 车体中心高度
const Y_SPRING = APEX + 0.014; // 弹簧轴线高度
const HOOK = 0.014; // 挂钩伸出长度
const HOOK_X = CART_L / 2 + HOOK; // 弹簧挂点距车体中心
const Y_LABEL = APEX + 0.135; // 空间标签高度
const Y_VEL = APEX + 0.19; // 速度矢量高度
const Y_DISP = APEX + 0.23; // 位移条高度
const Y_RIB0 = APEX + 0.27; // 频闪丝带起点
const RIB_RATE = 0.13; // 丝带时间轴比例（米/秒）
const RIB_WIN = 1.3; // 丝带时间窗（秒）
const RIB_N = 150; // 丝带采样点数
const VEL_SCALE = 0.12; // 速度矢量显示比例（米 / (米/秒)）
const SWEEP_MAX = 6000; // 扫频实测点上限
const ROD_X0 = -0.78; // 伸缩杆中心（未驱动时）

const SUB = ['₁', '₂', '₃'];
const CART_HEX = [0xd8392f, 0x2b6fe0, 0xf0a030]; // 红 / 蓝 / 琥珀
const CART_CSS = [PALETTE.red, PALETTE.cyan, PALETTE.amber];
const CART_DIM = ['#8f3a36', '#2c7f8f', '#8f6a2c']; // 柱状图里的势能配色
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const COL_COOL = new THREE.Color(0x3fd8ff); // 弹簧压缩
const COL_WARM = new THREE.Color(0xff7a3c); // 弹簧拉伸
const COL_TMP = new THREE.Color();
const COL_STEEL = new THREE.Color(0xcfd6de); // 弹簧基色
const LED_ON = new THREE.Color(0xff4a4a).multiplyScalar(3.2);
const LED_OFF = new THREE.Color(0xff4a4a).multiplyScalar(0.25);
const DRIVE_ON = new THREE.Color(0x7dffb0).multiplyScalar(3);
const DRIVE_OFF = new THREE.Color(0x1d3a2a);

/** 导轨顶面的气孔贴图 */
function drawHoles(g, w, h) {
  g.fillStyle = '#3b4048';
  g.fillRect(0, 0, w, h);
  g.fillStyle = '#05070a';
  const n = 78;
  for (let i = 0; i < n; i++) {
    g.beginPath();
    g.arc(((i + 0.5) / n) * w, h / 2, h * 0.3, 0, Math.PI * 2);
    g.fill();
  }
}

/** 刻度尺贴图：-80 … +80 cm，零点对准导轨中心 */
function drawRuler(g, w, h) {
  g.fillStyle = '#141a21';
  g.fillRect(0, 0, w, h);
  const grad = g.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, 'rgba(255,255,255,0.06)');
  grad.addColorStop(1, 'rgba(0,0,0,0.25)');
  g.fillStyle = grad;
  g.fillRect(0, 0, w, h);
  g.strokeStyle = '#d4ecf7';
  g.fillStyle = '#d4ecf7';
  g.font = '600 22px Bahnschrift, Consolas, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'top';
  const cm = w / 160;
  for (let c = 0; c <= 160; c++) {
    const x = c * cm;
    const len = c % 10 === 0 ? h * 0.5 : c % 5 === 0 ? h * 0.36 : h * 0.22;
    g.lineWidth = c % 10 === 0 ? 2.6 : 1.5;
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x, len);
    g.stroke();
    if (c % 10 === 0) g.fillText(String(c - 80), x, h * 0.56);
  }
}

/** 幅频响应曲线：三条理论曲线 + 扫频实测点 + 简正频率标记 */
function drawResponse(plot, g, w, h, exp) {
  const sys = exp._sys;
  const cur = exp.respCurve();
  const wMax = cur.wMax;
  let lo = Infinity;
  let hi = -Infinity;
  for (const c of cur.curves) {
    for (const a of c) {
      if (a > 0) {
        if (a < lo) lo = a;
        if (a > hi) hi = a;
      }
    }
  }
  const sw = exp.sweep;
  for (let i = 0; i < sw.n; i++) {
    for (let c = 0; c < 3; c++) {
      const a = sw.a[i * 3 + c] * 100;
      if (a > 0) {
        if (a < lo) lo = a;
        if (a > hi) hi = a;
      }
    }
  }
  if (!isFinite(lo)) {
    lo = 0.01;
    hi = 10;
  }
  const yr = [Math.log10(lo) - 0.2, Math.log10(hi) + 0.2];
  const yTicks = [];
  for (let v = Math.ceil(yr[0]); v <= yr[1]; v++) yTicks.push(v);
  const xr = [0, wMax];
  const R = plot._axes(g, w, h, xr, yr, { xTicks: niceTicks(0, wMax, 5), yTicks, logY: true });
  const X = (v) => R.x0 + (R.pw * (v - xr[0])) / (xr[1] - xr[0]);
  const Y = (v) => R.y0 + R.ph * (1 - (Math.log10(Math.max(v, 1e-6)) - yr[0]) / (yr[1] - yr[0]));
  g.save();
  g.beginPath();
  g.rect(R.x0, R.y0, R.pw, R.ph);
  g.clip();
  g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
  // 简正频率竖线
  sys.w.forEach((wn, i) => {
    const x = X(wn);
    g.strokeStyle = 'rgba(190, 225, 255, 0.35)';
    g.lineWidth = 1;
    g.setLineDash([4, 4]);
    g.beginPath();
    g.moveTo(x, R.y0);
    g.lineTo(x, R.y0 + R.ph);
    g.stroke();
    g.setLineDash([]);
    g.fillStyle = 'rgba(205, 236, 255, 0.8)';
    g.textAlign = 'center';
    g.textBaseline = 'top';
    g.fillText(`ω${SUB[i]}`, x, R.y0 + 2);
  });
  // 当前驱动频率
  if (exp.p.drive) {
    const x = X(exp.p.w);
    g.strokeStyle = PALETTE.green;
    g.lineWidth = 1.4;
    g.beginPath();
    g.moveTo(x, R.y0);
    g.lineTo(x, R.y0 + R.ph);
    g.stroke();
  }
  // 理论曲线
  g.lineJoin = 'round';
  for (let c = 0; c < 3; c++) {
    g.strokeStyle = CART_CSS[c];
    g.lineWidth = 1.5;
    g.globalAlpha = 0.9;
    g.beginPath();
    let started = false;
    for (let i = 0; i <= cur.N; i++) {
      const a = cur.curves[c][i];
      if (!(a > 0)) {
        started = false;
        continue;
      }
      const px = X((wMax * i) / cur.N);
      const py = Y(a);
      if (!started) {
        g.moveTo(px, py);
        started = true;
      } else g.lineTo(px, py);
    }
    g.stroke();
  }
  g.globalAlpha = 1;
  // 扫频实测点
  for (let c = 0; c < 3; c++) {
    g.fillStyle = CART_CSS[c];
    for (let i = 0; i < sw.n; i++) {
      const a = sw.a[i * 3 + c] * 100;
      if (!(a > 0)) continue;
      g.fillRect(X(sw.w[i]) - 1.2, Y(a) - 1.2, 2.4, 2.4);
    }
  }
  // 检出的共振峰
  for (const pk of exp.sweepPeaks()) {
    if (!pk || pk.rel > 0.03) continue;
    const x = X(pk.w);
    g.fillStyle = PALETTE.white;
    g.beginPath();
    g.moveTo(x, R.y0 + R.ph - 2);
    g.lineTo(x - 4, R.y0 + R.ph - 9);
    g.lineTo(x + 4, R.y0 + R.ph - 9);
    g.closePath();
    g.fill();
  }
  g.restore();
}

export class OscillatorsExperiment extends Experiment {
  constructor(ctx) {
    super(ctx);
    Object.assign(this, meta);
    this.physicsDt = 1 / 2000; // 0.5 ms 固定步长（单帧 33 步，开销远小于 3 ms）
    this.historyInterval = 1 / 120;
    this.sampleInterval = 1 / 120;
    this.camera = { position: [0.26, 1.8, 2.72], target: [-0.04, 1.2, 0] };
    this.p = P.makeParams();
    this._sys = null;
    this._me = [0, 0, 0];
    this._meT = -1;
    this._ce = { T: [0, 0, 0], V: [0, 0, 0] };
    this._ceT = -1;
    this._labels = [];
    this.tips = [
      '直接拖动任意一辆小车，可以设置它的初始位移。',
      '点"第一阶简正模"：三个小车同相振动，中间那辆的振幅是两端的两倍。',
      '点"拍频"：两端小车初位移相同，能量会在两端小车与中间小车之间来回传递。',
      '打开驱动，把频率比调到 1.00：共振时第 1 辆小车的振幅可达静态位移的二十倍。',
      '点"扫频"并把时间倍率调到 2×：右侧幅频曲线上的实测点会依次画出三个共振峰。',
      '把阻尼 b 调到 0：机械能严格守恒，"能量相对误差"读数应小于 10⁻⁹。',
    ];
  }

  // ------------------------------------------------------------------ 参数
  defineParams() {
    return [
      { key: 'k', label: '弹簧劲度系数 k', unit: 'N/m', min: 5, max: 60, step: 1, value: 20, group: '器材 · APPARATUS', hint: '四根弹簧相同', onChange: () => this._rebase() },
      { key: 'm', label: '小车质量 m', unit: 'kg', min: 0.2, max: 1.5, step: 0.05, value: 0.5, hint: '三个小车质量相同', onChange: () => this._rebase() },
      { key: 'b', label: '阻尼系数 b', unit: 'N·s/m', min: 0, max: 1, step: 0.01, value: 0.02, hint: '0 表示无阻尼（气垫导轨近似）', onChange: () => this._syncParams() },
      { key: 'drive', label: '驱动开关', type: 'toggle', value: false, group: '驱动 · DRIVING', hint: '左端振动台推动第 1 辆小车', onChange: () => this._syncParams() },
      { key: 'ratio', label: '驱动频率比 ω/ω₁', unit: '', min: 0.3, max: 3.2, step: 0.01, value: 1, hint: '1.00 即共振；扫频时由扫频控制', onChange: () => this._syncParams() },
      { key: 'F0', label: '驱动幅度 F₀', unit: 'N', min: 0.005, max: 0.5, value: 0.08, log: true, format: (v) => v.toFixed(3), hint: '静态位移 F₀/k，伸缩杆振幅 F₀/k', onChange: () => this._syncParams() },
      { key: 'sweep', label: '扫频', type: 'toggle', value: false, hint: '驱动频率从 0.6ω₁ 线性扫到 1.3ω₃', reset: true, onChange: (v) => this._onSweep(v) },
      { key: 'sweepT', label: '扫频时长', unit: 's', min: 20, max: 400, step: 10, value: 240, hint: '太短时响应来不及建立，峰位会偏高', reset: true, onChange: () => this._syncParams() },
      { key: 'x1', label: '小车 1 初始位移', unit: 'cm', min: -12, max: 12, step: 0.1, value: 2.83, group: '初始条件 · INITIAL', hint: '也可以直接拖拽小车', reset: true },
      { key: 'x2', label: '小车 2 初始位移', unit: 'cm', min: -12, max: 12, step: 0.1, value: 4, reset: true },
      { key: 'x3', label: '小车 3 初始位移', unit: 'cm', min: -12, max: 12, step: 0.1, value: 2.83, reset: true },
    ];
  }

  _set(o) {
    for (const [k, v] of Object.entries(o)) this.params[k] = v;
  }

  definePresets() {
    return [
      { id: 'mode1', name: '第一阶简正模', desc: '三个小车同相振动，中间小车振幅最大（是两端的两倍），系统只以最低的简正频率 ω₁ 振动。', apply: (e) => e._set({ k: 20, m: 0.5, b: 0, drive: false, sweep: false, x1: 2.83, x2: 4, x3: 2.83 }) },
      { id: 'mode2', name: '第二阶简正模', desc: '中间小车始终静止，两端小车反相振动，频率 ω₂ = √2 ω₀。', apply: (e) => e._set({ k: 20, m: 0.5, b: 0, drive: false, sweep: false, x1: 4, x2: 0, x3: -4 }) },
      { id: 'mode3', name: '第三阶简正模', desc: '两端小车同相、中间小车反相，频率最高（ω₃ = 1.85 ω₀）。', apply: (e) => e._set({ k: 20, m: 0.5, b: 0, drive: false, sweep: false, x1: 2.83, x2: -4, x3: 2.83 }) },
      { id: 'beat', name: '拍频', desc: '两端小车初位移相同：能量在"两端小车"与"中间小车"之间来回传递，传递周期 2π/(ω₃−ω₁) ≈ 0.9 s。', apply: (e) => e._set({ k: 20, m: 0.5, b: 0, drive: false, sweep: false, x1: 4, x2: 0, x3: 4 }) },
      { id: 'resonance', name: '共振', desc: '驱动频率等于 ω₁：振幅持续增大直到被阻尼限制，第 1 辆小车的振幅可达静态位移 F₀/k 的二十倍。', apply: (e) => e._set({ k: 20, m: 0.5, b: 0.05, drive: true, sweep: false, ratio: 1, F0: 0.08, x1: 0, x2: 0, x3: 0 }) },
      { id: 'sweep', name: '扫频', desc: '驱动频率从 0.6ω₁ 线性扫到 1.3ω₃（约 4 分钟，可用 2×–4× 加快）：依次经过三个共振峰，实测点应落在理论曲线上。', apply: (e) => e._set({ k: 20, m: 0.5, b: 0.5, drive: true, sweep: true, sweepT: 240, ratio: 1, F0: 0.3, x1: 0, x2: 0, x3: 0 }) },
    ];
  }

  defineActions() {
    return [
      { id: 'mode1', label: '第一阶简正模', primary: true, hint: '按简正振型设置初始位移', run: (e) => e.exciteMode(0) },
      { id: 'mode2', label: '第二阶简正模', run: (e) => e.exciteMode(1) },
      { id: 'mode3', label: '第三阶简正模', run: (e) => e.exciteMode(2) },
      { id: 'tune', label: '调到共振 ω₁', hint: '把驱动频率比设为 1.00 并打开驱动', run: (e) => e.tuneResonance() },
      { id: 'rest', label: '全部静止', run: (e) => e.restAll() },
    ];
  }

  defineTasks() {
    const frac = (e, n) => {
      const E = e.modalE();
      const tot = E[0] + E[1] + E[2];
      return tot > 1e-15 ? E[n] / tot : 0;
    };
    const modeTask = (n) => ({
      done: (e) => e.time >= 10 && frac(e, n) > 0.95,
      progress: (e) => (frac(e, n) > 0.95 ? Math.min(1, e.time / 10) : Math.min(0.5, frac(e, n))),
      note: (e) => `第 ${n + 1} 模态能量占比 ${(frac(e, n) * 100).toFixed(1)}%`,
    });
    const t1 = modeTask(0);
    const t2 = modeTask(1);
    return [
      {
        id: 'mode1',
        title: '激发第一阶简正模',
        prompt: '让系统只以第一阶简正模振动：运行 10 秒后，第 1 模态的能量占比超过 95%。',
        hint: '点击左下角"第一阶简正模"按钮，或把初始位移设为 x₁ = x₃ = 2.83 cm、x₂ = 4 cm（振型 1 : √2 : 1）。',
        explain: '简正模是系统的"固有振动方式"：三个小车按 1 : √2 : 1 的比例同相振动时，每个小车受到的合力都恰好与位移成正比，因此各自做简谐振动、频率相同（ω₁ = 2ω₀sin(π/8)）。此时其余两个模态完全没有被激发，"简正模能量"图上只有一条曲线。',
        check: (e) => ({ done: t1.done(e), progress: t1.progress(e), note: t1.note(e) }),
      },
      {
        id: 'mode2',
        title: '激发第二阶简正模',
        prompt: '让中间小车保持静止、两端小车反相振动：运行 10 秒后第 2 模态的能量占比超过 95%。',
        hint: '点击"第二阶简正模"按钮，或把初始位移设为 x₁ = 4 cm、x₂ = 0、x₃ = −4 cm。',
        explain: '第二阶简正模的振型是 (1, 0, −1)：中间小车受到左右两根弹簧的拉力大小相等、方向相反，合力恒为零，所以它始终不动。频率 ω₂ = 2ω₀sin(π/4) = √2 ω₀。',
        check: (e) => ({ done: t2.done(e), progress: t2.progress(e), note: t2.note(e) }),
      },
      {
        id: 'beat',
        title: '拍频与能量传递',
        prompt: '让两端小车的振幅能量在 30 秒内完成一次来回传递：占比从 80% 以上降到 20% 以下，再回到 80% 以上。',
        hint: '点击"拍频"预设（x₁ = x₃ = 4 cm、x₂ = 0），或直接用鼠标把两端小车拖到相同位移。',
        explain: '两端小车初位移相同 ⇒ 只激发第 1、3 两个简正模，它们以各自的频率 ω₁、ω₃ 振动并叠加成"拍"：x₁ = x₃ = A·cos(ω̄t)·cos(Δωt/2)，振幅被缓慢调制。半个拍频周期后两端小车的振幅降为零，能量全部转移到中间小车；再过半个周期又全部传回。',
        check: (e) => {
          const st = e.state[P.S.beatStage];
          return { done: st >= 3, progress: st >= 3 ? 1 : st === 2 ? 0.66 : st === 1 ? 0.33 : 0, note: `两端小车振幅能量占比 ${(e.beatShare() * 100).toFixed(0)}%` };
        },
      },
      {
        id: 'resonance',
        title: '共振',
        prompt: '打开驱动并把频率调到 ω₁ 的 ±2% 以内，使第 1 辆小车的振幅超过静态位移 F₀/k 的 10 倍。',
        hint: '点击"共振"预设（ω/ω₁ = 1.00、b = 0.05），然后等待十几秒让振幅建立起来；也可以用 2× 倍率加快。',
        explain: '共振时驱动力的频率等于系统固有频率，能量持续注入，振幅不断增大，直到每个周期内阻尼耗散的能量等于驱动力做的功。稳态振幅 ≈ 模态参与因子 × F₀/(bω₁)，即与品质因数 Q = ω₁m/b 成正比：阻尼越小，共振峰越高越尖。',
        check: (e) => {
          const st = e.params.F0 / e.params.k;
          const ratio = st > 0 ? Math.sqrt(e.state[P.S.env1]) / st : 0;
          const near = Math.abs(e.params.ratio - 1) <= 0.02;
          return { done: e.params.drive && near && ratio > 10, progress: e.params.drive ? Math.min(1, ratio / 10) : 0, note: e.params.drive ? `振幅 / 静态位移 = ${ratio.toFixed(1)} 倍${near ? '' : '（频率偏离 ω₁ 超过 2%）'}` : '请先打开驱动' };
        },
      },
      {
        id: 'sweep',
        title: '扫频找共振峰',
        prompt: '完成一次扫频，并在幅频响应曲线上找到 3 个共振峰（峰位与简正频率偏差小于 3%）。',
        hint: '点击"扫频"预设，把时间倍率调到 2× 或 4× 等待扫频结束；扫频太快时响应跟不上，峰位会偏高。',
        explain: '频率响应 |x(ω)| = |(K − ω²M + iωb)⁻¹F| 在三个简正频率处各有一个共振峰，峰高 ∝ Q。实测时驱动频率连续变化，系统的响应需要弛豫时间 2m/b 才能建立，因此扫频速率必须远小于峰宽，否则峰位会向高频偏移、峰高也会偏低。',
        check: (e) => {
          const fin = e.state[P.S.sweep];
          const pk = e.sweepPeaks();
          const found = pk.filter((x) => x && x.rel < 0.03).length;
          return { done: fin >= 1 && found === 3, progress: fin >= 1 ? found / 3 : fin, note: fin >= 1 ? `已找到 ${found} / 3 个共振峰` : `扫频进度 ${(fin * 100).toFixed(0)}%` };
        },
      },
      {
        id: 'energy',
        title: '能量守恒检验',
        prompt: '关闭驱动并把阻尼调到 0，连续运行 30 秒，确认机械能相对误差小于 10⁻⁶。',
        hint: '观察右侧"能量相对误差"读数；用"第一阶简正模"预设最方便。',
        explain: '无阻尼时机械能严格守恒。数值积分会带来微小误差：RK4 的全局误差 ∝ h⁴，本实验步长 0.5 ms，30 秒内相对误差约 10⁻¹⁰。步长越小越精确，但计算量越大——这是数值模拟的基本权衡。',
        check: (e) => ({ done: !e.params.drive && e.params.b === 0 && e.time >= 30 && e.energyError() < 1e-6, progress: Math.min(1, e.time / 30), note: `相对误差 ${sci(e.energyError(), 1)}` }),
      },
    ];
  }

  defineKnowledge() {
    return [
      {
        title: '运动方程',
        html: `三个质量为 m 的小车放在光滑气垫导轨上，相邻小车之间以及两端小车与固定端之间各有一根劲度系数为 k 的弹簧。以三个小车的位移为广义坐标：
        <div class="formula">M ẍ = −K x − b ẋ + F(t)，K = k·[[2, −1, 0], [−1, 2, −1], [0, −1, 2]]</div>
        方程是<b>线性</b>的，这正是它能被彻底求解的原因：任何复杂的运动都可以分解为若干个互不干扰的简谐振动——<b>简正模</b>。`,
      },
      {
        title: '简正模与简正频率',
        html: `简正模是 K 的本征向量。对等质量等刚度的三车系统，振型与频率可以解析写出：
        <div class="formula">ωₙ = 2ω₀ sin(nπ/8)，ω₀ = √(k/m)，n = 1, 2, 3</div>
        <div class="formula">振型：(1, √2, 1) · (1, 0, −1) · (1, −√2, 1)</div>
        <b>第一阶</b>：三车同相，中间振幅最大；<b>第二阶</b>：中间静止、两端反相；<b>第三阶</b>：两端同相、中间反相。三个模态彼此<b>正交</b>，各自独立振动、互不交换能量。`,
      },
      {
        title: '模态分解',
        html: `把位移按简正模展开 <b>x = Σ qₙ(t)·φₙ</b>，每个模态坐标都满足独立的简谐振动方程：
        <div class="formula">q̈ₙ + (b/m) q̇ₙ + ωₙ² qₙ = φₙᵀF(t)</div>
        因此总机械能可以按模态拆分：<div class="formula">E = Σ Eₙ，Eₙ = ½q̇ₙ² + ½ωₙ²qₙ²</div>
        "简正模能量"图中三条曲线互不交叉——<b>无阻尼时每个模态的能量都严格守恒</b>。这是"自由度解耦"最直观的证据。`,
      },
      {
        title: '拍频与能量传递',
        html: `当两个简正模同时被激发时，它们以不同频率振动并叠加成"拍"。两端小车初位移相同（x₁ = x₃ = A、x₂ = 0）时只激发第 1、3 模态：
        <div class="formula">x₁ = x₃ = A cos(ω̄t) cos(Δω·t/2)，ω̄ = (ω₁+ω₃)/2，Δω = ω₃−ω₁</div>
        振幅被缓慢调制，周期 <b>T = 2π/Δω</b>。半个周期后两端小车振幅为零，能量全部转移到中间小车；再过半个周期又全部传回——这是"能量在物体之间传递而不消失"的经典演示。`,
      },
      {
        title: '受迫振动与共振',
        html: `左端振动台以 d = A cos ωt 推动第 1 辆小车（A = F₀/k）。稳态时三个小车都以驱动频率振动，振幅由频率响应决定：
        <div class="formula">x(ω) = (K − ω²M + iωb)⁻¹ F，F = (F₀, 0, 0)</div>
        当 ω 接近某个简正频率 ωₙ 时，<b>分母趋于零，振幅出现共振峰</b>，峰高由品质因数 <b>Q = ω₁m/b</b> 决定：阻尼越小，峰越高越尖。共振时第 1 辆小车的振幅 ≈ 模态参与因子 × F₀/(bω₁)。`,
      },
      {
        title: '扫频与频率响应',
        html: `让驱动频率从 0.6ω₁ 线性扫到 1.3ω₃，系统的稳态振幅随频率的变化就是<b>幅频响应曲线</b>。三个共振峰分别对应三个简正模，峰位就是简正频率的实验测量值。
        <br>实测时要注意：系统的响应需要弛豫时间 <b>2m/b</b> 才能建立，如果扫频太快，振幅会滞后于驱动，峰位向高频偏移、峰高偏低。这就是"扫频速率必须远小于峰宽"的原因。`,
      },
    ];
  }

  defineExtensions() {
    return [
      { q: '为什么中间小车在第二阶简正模里能保持静止？', a: '第二阶振型是 (1, 0, −1)：中间小车左右两侧的弹簧一伸一缩，拉力大小相等、方向相反，合力恒为零。没有合力就没有加速度，所以它从静止开始永远静止。这与"对称性"密切相关。' },
      { q: '把弹簧劲度系数 k 加倍，简正频率会怎样？', a: 'ω₀ = √(k/m)，所以三个简正频率都变为原来的 √2 倍，振动节奏加快，但振型（各小车的振幅比例）完全不变。试试把 k 从 20 调到 40，读数里的 ω₁ 会从 4.84 变为 6.85 rad/s。' },
      { q: '阻尼为 0 时共振会发生什么？', a: '振幅会随时间线性增长（共振时能量持续注入而没有耗散），理论上没有上限。真实系统里总存在阻尼，而且大振幅会破坏线性近似。实验中把 b 调到 0 并把频率比设为 1.00，可以观察振幅持续增大的过程。' },
      { q: '拍频与"能量传递"是同一件事吗？', a: '在耦合振子里两者是同一现象的两种说法：两个简正模的叠加表现为振幅的拍频，从单个小车看就是能量在它们之间来回传递。拍频周期 2π/Δω 越短，能量传递越快。' },
      { q: '为什么扫频时实测峰位会比简正频率略高？', a: '因为响应滞后于驱动：驱动频率变化后，系统需要约 2m/b 的时间才能建立新的稳态振幅。扫频越慢、阻尼越大，这种滞后越小。把"扫频时长"从 240 s 改成 60 s 再试一次，峰位会明显偏高。' },
      { q: '这套方法能推广到更多小车吗？', a: '完全可以。N 个小车有 N 个简正模，频率 ωₙ = 2ω₀ sin(nπ/(2N+2))，振型为 sin(nπj/(N+1))。这就是固体物理中"晶格振动与声子"的出发点——简正模的概念贯穿整个物理学。' },
    ];
  }

  defineGraphs() {
    return [
      new LinePlot({
        title: '小车位移 x₁ x₂ x₃',
        window: 10,
        yLabel: 'cm',
        xLabel: 't (s)',
        height: 150,
        series: [
          { label: 'x₁', color: CART_CSS[0], get: (e) => e.state[0] * 100 },
          { label: 'x₂', color: CART_CSS[1], get: (e) => e.state[1] * 100 },
          { label: 'x₃', color: CART_CSS[2], get: (e) => e.state[2] * 100 },
        ],
      }),
      new LinePlot({
        title: '简正模能量',
        window: 20,
        yLabel: 'mJ',
        xLabel: 't (s)',
        height: 150,
        series: [
          { label: '模态 1', color: PALETTE.cyan, get: (e) => e.modalE()[0] * 1000 },
          { label: '模态 2', color: PALETTE.magenta, get: (e) => e.modalE()[1] * 1000 },
          { label: '模态 3', color: PALETTE.amber, get: (e) => e.modalE()[2] * 1000 },
        ],
      }),
      new BarPlot({
        title: '各小车能量（动能 T / 势能 V）',
        yLabel: 'mJ',
        height: 150,
        bars: [
          { label: 'T₁', color: CART_CSS[0], get: (e) => e.cartE().T[0] * 1000 },
          { label: 'V₁', color: CART_DIM[0], get: (e) => e.cartE().V[0] * 1000 },
          { label: 'T₂', color: CART_CSS[1], get: (e) => e.cartE().T[1] * 1000 },
          { label: 'V₂', color: CART_DIM[1], get: (e) => e.cartE().V[1] * 1000 },
          { label: 'T₃', color: CART_CSS[2], get: (e) => e.cartE().T[2] * 1000 },
          { label: 'V₃', color: CART_DIM[2], get: (e) => e.cartE().V[2] * 1000 },
        ],
      }),
      new CustomPlot({
        title: '幅频响应 |x(ω)|：理论曲线 + 扫频实测点',
        yLabel: 'cm',
        xLabel: 'ω (rad/s)',
        height: 190,
        legend: [
          { label: 'x₁', color: CART_CSS[0] },
          { label: 'x₂', color: CART_CSS[1] },
          { label: 'x₃', color: CART_CSS[2] },
        ],
        draw(g, w, h, exp) {
          drawResponse(this, g, w, h, exp);
        },
        onSample: (exp) => exp.sampleSweep(),
      }),
    ];
  }

  // ------------------------------------------------------------------ 场景
  _mesh(geo, material, cast = true, receive = true) {
    const m = new THREE.Mesh(geo, material);
    m.castShadow = cast;
    m.receiveShadow = receive;
    this.root.add(m);
    return m;
  }

  /** 新建一个由本实验独占的材质（释放实验时一并销毁） */
  _own(m) {
    m.userData.shared = false;
    return m;
  }

  build() {
    const { mat } = this.ctx;
    this.allocState(P.STATE_SIZE);
    this._sys = P.eigen(this.params.m, this.params.k);
    this.sweep = { n: 0, t: -1, w: new Float64Array(SWEEP_MAX), a: new Float64Array(SWEEP_MAX * 3), peaks: null };
    this._resp = null;
    this._rib = { n: 0, head: 0, t: new Float64Array(RIB_N), x: [new Float64Array(RIB_N), new Float64Array(RIB_N), new Float64Array(RIB_N)] };

    // —— 气垫导轨（阳极氧化铝，梯形截面）——
    const shape = new THREE.Shape();
    shape.moveTo(-BASE_HW, 0);
    shape.lineTo(BASE_HW, 0);
    shape.lineTo(TOP_HW, RAIL_H);
    shape.lineTo(-TOP_HW, RAIL_H);
    shape.closePath();
    const railGeo = new THREE.ExtrudeGeometry(shape, { depth: RAIL_LEN, bevelEnabled: false });
    railGeo.translate(0, 0, -RAIL_LEN / 2);
    railGeo.rotateY(Math.PI / 2);
    const railMat = this._own(mat.std({ color: 0x30353c, metalness: 0.85, roughness: 0.6 }));
    const rail = this._mesh(railGeo, railMat);
    rail.position.y = RAIL_Y0;
    const holeTex = drawnTexture(drawHoles, { w: 2048, h: 32 });
    const holeMat = this._own(mat.std({ map: holeTex, color: 0x8a9098, metalness: 0.5, roughness: 0.72 }));
    const holes = this._mesh(new THREE.PlaneGeometry(RAIL_LEN - 0.04, 0.014).rotateX(-Math.PI / 2), holeMat, false, true);
    holes.position.y = APEX + 0.0006;

    // —— 两端挡板 ——
    const plateGeo = new THREE.BoxGeometry(0.018, 0.2, 0.18);
    for (const sx of [-1, 1]) {
      const pl = this._mesh(plateGeo, mat.blackAnodized);
      pl.position.set(sx * X_PLATE, 0.1, 0);
    }

    // —— 四个调平支脚 ——
    const barGeo = new THREE.BoxGeometry(0.05, 0.016, 0.26);
    const screwGeo = new THREE.CylinderGeometry(0.007, 0.007, 0.05, 14);
    const knobGeo = new THREE.CylinderGeometry(0.019, 0.019, 0.012, 28);
    const padGeo = new THREE.CylinderGeometry(0.022, 0.024, 0.01, 24);
    for (const sx of [-0.55, 0.55]) {
      const bar = this._mesh(barGeo, mat.darkMetal);
      bar.position.set(sx, RAIL_Y0 - 0.008, 0);
      for (const sz of [-0.115, 0.115]) {
        const sc = this._mesh(screwGeo, mat.steel);
        sc.position.set(sx, 0.035, sz);
        const kn = this._mesh(knobGeo, mat.brass);
        kn.position.set(sx, 0.03, sz);
        const pd = this._mesh(padGeo, mat.rubber);
        pd.position.set(sx, 0.005, sz);
      }
    }

    // —— 三个小车 ——
    const bodyGeo = new THREE.BoxGeometry(CART_L, CART_H, CART_W);
    const saddleGeo = new THREE.BoxGeometry(CART_L * 0.92, 0.012, 0.03);
    const skirtGeo = new THREE.BoxGeometry(CART_L * 0.8, 0.004, 0.03);
    const hookGeo = new THREE.CylinderGeometry(0.004, 0.004, HOOK, 12).rotateZ(Math.PI / 2);
    const flagGeo = new THREE.BoxGeometry(0.006, 0.03, 0.028);
    const hitGeo = new THREE.BoxGeometry(CART_L + 0.04, 0.1, CART_W + 0.05);
    const hitMat = new THREE.MeshBasicMaterial({ visible: false });
    const markerGeo = new THREE.BoxGeometry(0.004, 0.003, 0.046);
    this.carts = [];
    for (let i = 0; i < 3; i++) {
      const g = new THREE.Group();
      this.root.add(g);
      const bodyMat = this._own(mat.std({ color: CART_HEX[i], metalness: 0.15, roughness: 0.38, roughnessMap: mat.tex.micro }));
      const body = new THREE.Mesh(bodyGeo, bodyMat);
      body.position.y = Y_BODY;
      const saddle = new THREE.Mesh(saddleGeo, mat.darkMetal);
      saddle.position.y = APEX + 0.007;
      g.add(body, saddle);
      for (const sz of [-1, 1]) {
        const sk = new THREE.Mesh(skirtGeo, mat.darkMetal);
        sk.position.set(0, APEX - 0.017, sz * 0.02);
        sk.rotation.x = sz * 26.6 * DEG;
        g.add(sk);
        const hk = new THREE.Mesh(hookGeo, mat.chrome);
        hk.position.set(sz * (CART_L / 2 + HOOK / 2), Y_SPRING, 0);
        g.add(hk);
      }
      const flag = new THREE.Mesh(flagGeo, mat.plasticBlack);
      flag.position.y = Y_BODY + CART_H / 2 + 0.015;
      g.add(flag);
      const hit = new THREE.Mesh(hitGeo, hitMat);
      hit.position.y = Y_BODY;
      g.add(hit);
      g.traverse((o) => {
        if (o.isMesh && o !== hit) {
          o.castShadow = true;
          o.receiveShadow = true;
        }
      });
      // 刻度尺上的位置游标
      const markerMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(CART_HEX[i]).multiplyScalar(2.2) });
      const marker = this._mesh(markerGeo, markerMat, false, false);
      marker.position.set(X_EQ[i], 0.05, 0.176);
      this.carts.push({ group: g, body, bodyMat, marker, hit });
    }

    // —— 四根螺旋弹簧（颜色随应变变化）——
    this.springs = [];
    for (let i = 0; i < 4; i++) {
      const m = this._own(mat.steel.clone());
      m.emissive = new THREE.Color(0x000000);
      const mesh = helixSpring(m, { radius: 0.011, turns: 15, wire: 0.0017, segments: 320 });
      this.root.add(mesh);
      this.springs.push({ mesh, mat: m, L0: i === 0 || i === 3 ? X_ANCHOR - (X_EQ[2] + HOOK_X) : X_EQ[1] - X_EQ[0] - 2 * HOOK_X });
    }

    // —— 左端电磁振动台 ——
    const shBase = this._mesh(new THREE.BoxGeometry(0.15, 0.085, 0.13), mat.blackAnodized);
    shBase.position.set(-0.935, 0.0425, 0);
    const shBody = this._mesh(new THREE.CylinderGeometry(0.058, 0.058, 0.15, 40).rotateZ(Math.PI / 2), mat.darkMetal);
    shBody.position.set(-0.935, Y_SPRING, 0);
    const shCoil = this._mesh(new THREE.CylinderGeometry(0.0595, 0.0595, 0.032, 40).rotateZ(Math.PI / 2), mat.copper);
    shCoil.position.set(-0.935, Y_SPRING, 0);
    const shCap = this._mesh(new THREE.CylinderGeometry(0.04, 0.058, 0.022, 40).rotateZ(Math.PI / 2), mat.steel);
    shCap.position.set(-0.85, Y_SPRING, 0);
    this.rod = this._mesh(new THREE.CylinderGeometry(0.007, 0.007, 0.16, 20).rotateZ(Math.PI / 2), mat.chrome);
    this.rod.position.set(ROD_X0, Y_SPRING, 0);
    this.rodTip = this._mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.006, 20).rotateZ(Math.PI / 2), mat.brass);
    this.rodTip.position.set(-X_ANCHOR, Y_SPRING, 0);
    this.driveLed = this._mesh(new THREE.SphereGeometry(0.006, 16, 12), new THREE.MeshBasicMaterial({ color: DRIVE_OFF.clone() }), false, false);
    this.driveLed.position.set(-0.96, Y_SPRING + 0.058, 0.02);
    const cable = tubeCable(
      [
        [-0.99, 0.05, -0.04],
        [-1.08, 0.02, -0.16],
        [-1.12, 0.012, -0.36],
        [-1.1, 0.012, -0.58],
        [-1.06, -0.04, -0.76],
        [-1.04, -0.16, -0.9],
      ],
      0.007,
      mat.rubber
    );
    this.root.add(cable);

    // —— 导轨前侧刻度尺（斜面朝向观察者）——
    const ruler = new THREE.Group();
    ruler.position.set(0, 0.03, 0.176);
    ruler.rotation.x = -55 * DEG;
    this.root.add(ruler);
    const rulerTex = drawnTexture(drawRuler, { w: 2048, h: 64 });
    const rulerMat = this._own(mat.std({ map: rulerTex, metalness: 0.3, roughness: 0.6 }));
    const face = new THREE.Mesh(new THREE.PlaneGeometry(RAIL_LEN, 0.05), rulerMat);
    face.position.z = 0.0055;
    face.receiveShadow = true;
    const back = new THREE.Mesh(new THREE.BoxGeometry(RAIL_LEN, 0.05, 0.01), mat.darkMetal);
    back.castShadow = true;
    back.receiveShadow = true;
    ruler.add(face, back);
    for (const sx of [-0.78, 0.78]) {
      const br = this._mesh(new THREE.BoxGeometry(0.02, 0.05, 0.05), mat.darkMetal);
      br.position.set(sx, 0.025, 0.168);
    }

    // —— 两个光电门（U 形黑框 + 红色 LED）——
    this.gateLeds = [];
    const postGeo = new THREE.CylinderGeometry(0.006, 0.006, 0.25, 16);
    const footGeo = new THREE.CylinderGeometry(0.02, 0.022, 0.012, 20);
    const barGeo2 = new THREE.BoxGeometry(0.016, 0.012, 0.224);
    const armGeo = new THREE.BoxGeometry(0.014, 0.07, 0.012);
    for (const xg of [X_EQ[0], X_EQ[2]]) {
      for (const sz of [-0.105, 0.105]) {
        const po = this._mesh(postGeo, mat.steel);
        po.position.set(xg, 0.125, sz);
        const ft = this._mesh(footGeo, mat.blackAnodized);
        ft.position.set(xg, 0.006, sz);
      }
      const tb = this._mesh(barGeo2, mat.plasticBlack);
      tb.position.set(xg, 0.25, 0);
      for (const sz of [-0.062, 0.062]) {
        const ar = this._mesh(armGeo, mat.plasticBlack);
        ar.position.set(xg, 0.215, sz);
      }
      const led = this._mesh(new THREE.SphereGeometry(0.005, 14, 10), new THREE.MeshBasicMaterial({ color: LED_OFF.clone() }), false, false);
      led.position.set(xg, 0.212, 0.055);
      this.gateLeds.push(led);
      const det = this._mesh(new THREE.BoxGeometry(0.008, 0.014, 0.004), mat.darkMetal, false, false);
      det.position.set(xg, 0.212, -0.055);
    }

    // —— 气泵软管 ——
    const conn = this._mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.03, 20).rotateX(Math.PI / 2), mat.brass);
    conn.position.set(0.62, 0.09, -0.06);
    const hose = tubeCable(
      [
        [0.62, 0.09, -0.075],
        [0.62, 0.07, -0.15],
        [0.66, 0.025, -0.28],
        [0.76, 0.014, -0.48],
        [0.86, 0.014, -0.64],
        [0.9, -0.05, -0.78],
        [0.92, -0.2, -0.92],
      ],
      0.009,
      mat.rubber
    );
    this.root.add(hose);

    // —— 全息位移条与速度矢量 ——
    this.vel = [];
    this.disp = [];
    this.ribbons = [];
    for (let i = 0; i < 3; i++) {
      const va = new VectorArrow({ color: 0xf2fbff, radius: 0.004, headLength: 0.03, headRadius: 0.011 });
      const da = new VectorArrow({ color: CART_HEX[i], intensity: 2.2, radius: 0.005, headLength: 0.03, headRadius: 0.013 });
      this.root.add(va.group, da.group);
      this.vel.push(va);
      this.disp.push(da);
      const tick = this._mesh(new THREE.BoxGeometry(0.0025, 0.022, 0.0025), new THREE.MeshBasicMaterial({ color: new THREE.Color(CART_HEX[i]).multiplyScalar(1.6) }), false, false);
      tick.position.set(X_EQ[i], Y_DISP, 0);
      const tr = new Trail({ max: RIB_N, color: CART_HEX[i], width: 1.9, fade: true, minStep: 0 });
      this.root.add(tr.line);
      this.ribbons.push(tr);
    }

    // —— 空间标签（世界坐标）——
    const L = this.ctx.labels;
    const world = (x, y, z) => _w.set(x, y + LAB.benchY, z);
    this.labX = [0, 1, 2].map((i) =>
      L.add({
        text: () => `x${SUB[i]} = ${(this.state[i] * 100 >= 0 ? '+' : '') + (this.state[i] * 100).toFixed(2)} cm`,
        position: () => world(this.carts[i].group.position.x, Y_LABEL, 0),
        color: 'white',
        cls: 'plain',
        offset: [0, -4],
      })
    );
    this.labDrive = L.add({
      text: () => (this.p.drive ? `驱动 ω = ${this.p.w.toFixed(2)} rad/s（${(this.p.w / this._sys.w[0]).toFixed(2)} ω₁）` : '驱动关闭'),
      position: () => world(-0.93, Y_SPRING + 0.1, 0),
      color: 'green',
      offset: [0, -6],
    });
    this.labE = L.add({
      text: () => `E = ${(P.energy(this.state, this.p) * 1000).toFixed(2)} mJ`,
      position: () => world(0, Y_DISP + 0.05, 0),
      color: 'cyan',
      offset: [0, -6],
    });
    this._labels.push(...this.labX, this.labDrive, this.labE);

    // —— 拖拽小车设置初始位移（拖拽平面：导轨轴线所在的竖直平面）——
    const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
    for (let i = 0; i < 3; i++) {
      const c = this.carts[i];
      this.ctx.drag.add(c.hit, {
        plane,
        keepOffset: false,
        onStart: (pt) => {
          this._wasPaused = this.ctx.app.sim.paused;
          this.ctx.app.sim.paused = true;
          this._grab = pt.x - (X_EQ[i] + this.state[i]); // 记录抓取点与小车中心的偏移，避免按下时跳动
        },
        onDrag: (pt) => this._dragTo(i, pt),
        onEnd: () => {
          this.ctx.app.sim.paused = this._wasPaused;
          this.ctx.app.ui.syncTransport();
        },
        onHover: (on) => c.bodyMat.emissive.setScalar(on ? 0.22 : 0),
      });
    }
  }

  _dragTo(i, pt) {
    const key = `x${i + 1}`;
    const cm = Math.max(-12, Math.min(12, (pt.x - (this._grab || 0) - X_EQ[i]) * 100));
    const v = Math.round(cm * 10) / 10;
    if (this.params[key] === v) this.ctx.app.reset(); // 数值未变时也要把状态拉回初始位移
    else this.setParam(key, v);
  }

  // ------------------------------------------------------------------ 物理
  /** 把界面参数同步到物理内核 */
  _syncParams() {
    if (!this._sys) return;
    const q = this.params;
    const w1 = this._sys.w[0];
    Object.assign(this.p, { k: q.k, m: q.m, b: q.b, drive: q.drive, F0: q.F0, sweep: q.sweep, sweepT: q.sweepT, wStart: 0.6 * w1, wEnd: 1.3 * this._sys.w[2] });
    if (!q.sweep) this.p.w = q.ratio * w1;
  }

  /** 器材参数变化：重新做本征分解，并把参考能量重设为当前值 */
  _rebase() {
    if (!this._sys) return;
    this._sys = P.eigen(this.params.m, this.params.k);
    this._resp = null;
    this._syncParams();
    if (this.state.length) this.state[P.S.E0] = P.energy(this.state, this.p);
  }

  _onSweep(on) {
    if (!this._sys) return;
    if (!on && this.p.drive) {
      // 关闭扫频：把驱动频率比停在当前扫到的位置
      const r = Math.max(0.3, Math.min(3.2, this.p.w / this._sys.w[0]));
      this.params.ratio = Math.round(r * 100) / 100;
      this.ctx.ui?.onParamChanged?.('ratio', this.params.ratio);
    }
    this._syncParams();
  }

  _initState() {
    const q = this.params;
    this._sys = P.eigen(q.m, q.k);
    this._resp = null;
    this._syncParams();
    const s = this.state;
    s.fill(0);
    s[0] = q.x1 / 100;
    s[1] = q.x2 / 100;
    s[2] = q.x3 / 100;
    s[P.S.phi] = -Math.PI / 2; // 驱动位移从 0 起步
    s[P.S.E0] = P.energy(s, this.p);
    for (let i = 0; i < 3; i++) s[P.S.pk1 + i] = Math.abs(s[i]);
    this._meT = -1;
    this._ceT = -1;
  }

  _afterReset() {
    this.sweep.n = 0;
    this.sweep.t = -1;
    this.sweep.peaks = null;
    this._rib.n = 0;
    this._rib.head = 0;
    for (const r of this.ribbons) r.reset();
  }

  _afterRestore() {
    this._rib.n = 0;
    this._rib.head = 0;
    this._meT = -1;
    this._ceT = -1;
  }

  _step(h) {
    const s = this.state;
    P.step(s, h, this.p);
    // 气垫导轨供气的轻微嘶声（真实气垫轨道的底噪）
    this.ctx.audio?.hiss?.('oscillators', { gain: 0.007, freq: 2600, q: 0.6 });
    // 拍频任务：跟踪两端小车振幅能量占比的"高 → 低 → 高"
    if (s[P.S.beatStage] < 3) {
      const e = s[0] * s[0] + s[1] * s[1] + s[2] * s[2];
      if (e > 1e-12) {
        const share = (s[0] * s[0] + s[2] * s[2]) / e;
        let st = s[P.S.beatStage];
        if (st > 0 && this.time - s[P.S.beatT0] > 30) st = s[P.S.beatStage] = 0;
        if (share > 0.8) {
          if (st === 0) {
            s[P.S.beatStage] = 1;
            s[P.S.beatT0] = this.time;
          } else if (st === 2) s[P.S.beatStage] = 3;
        } else if (share < 0.2 && st === 1) s[P.S.beatStage] = 2;
      }
    }
  }

  /** 简正模能量（按仿真时刻缓存，避免同一采样内重复计算） */
  modalE() {
    if (this._meT !== this.time) {
      P.modalEnergy(this.state, this._sys, this._me);
      this._meT = this.time;
    }
    return this._me;
  }

  /** 各小车的动能与势能（同样按时刻缓存） */
  cartE() {
    if (this._ceT !== this.time) {
      P.cartEnergy(this.state, this.p, this._ce);
      this._ceT = this.time;
    }
    return this._ce;
  }

  energyError() {
    const E = P.energy(this.state, this.p);
    const E0 = this.state[P.S.E0];
    return E0 !== 0 ? Math.abs((E - E0) / E0) : Math.abs(E - E0);
  }

  /** 两端小车的振幅能量占比 (x₁²+x₃²)/(x₁²+x₂²+x₃²) */
  beatShare() {
    const s = this.state;
    const e = s[0] * s[0] + s[1] * s[1] + s[2] * s[2];
    return e > 1e-12 ? (s[0] * s[0] + s[2] * s[2]) / e : 0;
  }

  /** 第 1 辆小车的当前振幅（驱动时取锁相包络，否则取峰值包络） */
  amplitude() {
    const s = this.state;
    return this.p.drive ? Math.sqrt(s[P.S.env1]) : s[P.S.pk1];
  }

  /** 理论幅频响应曲线（参数不变时缓存） */
  respCurve() {
    const p = this.p;
    const sig = `${p.k}|${p.m}|${p.b}|${p.F0}`;
    if (this._resp && this._resp.sig === sig) return this._resp;
    const N = 240;
    const wMax = 1.35 * this._sys.w[2];
    const curves = [new Float64Array(N + 1), new Float64Array(N + 1), new Float64Array(N + 1)];
    const out = {};
    for (let i = 0; i <= N; i++) {
      P.response((wMax * i) / N, p, out);
      for (let c = 0; c < 3; c++) curves[c][i] = Math.min(1e3, out.amp[c] * 100);
    }
    this._resp = { sig, wMax, N, curves };
    return this._resp;
  }

  /** 扫频时按 0.05 s 节拍记录实测幅值 */
  sampleSweep() {
    if (!this.p.drive || !this.params.sweep) return;
    const sw = this.sweep;
    if (sw.n >= SWEEP_MAX) return;
    if (sw.t >= 0 && this.time - sw.t < 0.05) return;
    sw.t = this.time;
    const s = this.state;
    sw.w[sw.n] = this.p.w;
    for (let c = 0; c < 3; c++) sw.a[sw.n * 3 + c] = Math.sqrt(s[P.S.env1 + c]);
    sw.n++;
    sw.peaks = null;
  }

  /** 实测曲线上的共振峰（与简正频率匹配） */
  sweepPeaks() {
    const sw = this.sweep;
    if (sw.peaks) return sw.peaks;
    const W = Array.from(sw.w.subarray(0, sw.n));
    const A = new Array(sw.n);
    for (let i = 0; i < sw.n; i++) A[i] = Math.hypot(sw.a[i * 3], sw.a[i * 3 + 1], sw.a[i * 3 + 2]);
    sw.peaks = P.findPeaks(W, A, this._sys.w);
    return sw.peaks;
  }

  // ------------------------------------------------------------------ 操作
  exciteMode(n) {
    const A = 4;
    const sh = this._sys.shape[n];
    this._set({ drive: false, sweep: false, b: 0, x1: Math.round(A * sh[0] * 100) / 100, x2: Math.round(A * sh[1] * 100) / 100, x3: Math.round(A * sh[2] * 100) / 100 });
    this.ctx.app.reset();
    this.ctx.ui.refreshParams();
    this.ctx.ui.toast(`已设置第 ${n + 1} 阶简正模初值（振型 ${sh.map((c) => c.toFixed(2)).join(' : ')}）`, 'info');
  }

  tuneResonance() {
    this._set({ drive: true, sweep: false, ratio: 1 });
    this.ctx.app.reset();
    this.ctx.ui.refreshParams();
    this.ctx.ui.toast(`驱动频率已调到 ω₁ = ${this._sys.w[0].toFixed(2)} rad/s`, 'info');
  }

  restAll() {
    this._set({ x1: 0, x2: 0, x3: 0 });
    this.ctx.app.reset();
    this.ctx.ui.refreshParams();
  }

  // ------------------------------------------------------------------ 显示开关
  onShowChange(key, v) {
    if (key === 'vectors') {
      for (let i = 0; i < 3; i++) {
        this.vel[i].setVisible(v);
        this.disp[i].setVisible(v);
      }
    } else if (key === 'trails') {
      for (const r of this.ribbons) r.setVisible(v);
    } else if (key === 'labels') {
      for (const l of this._labels) l.setVisible(v);
    }
  }

  // ------------------------------------------------------------------ 画面同步
  sync(alpha) {
    const p = this.p;
    const x0 = this.s(0, alpha);
    const x1 = this.s(1, alpha);
    const x2 = this.s(2, alpha);
    const xs = [x0, x1, x2];
    const d = p.drive && p.k > 0 ? (p.F0 / p.k) * Math.cos(this.s(P.S.phi, alpha)) : 0;
    const tNow = this.time - (1 - alpha) * this.physicsDt;

    // ① 小车、游标、速度矢量与位移条
    for (let i = 0; i < 3; i++) {
      const c = this.carts[i];
      const cx = X_EQ[i] + xs[i];
      c.group.position.x = cx;
      c.marker.position.x = cx;
      this.vel[i].set(_w.set(cx, Y_VEL, 0), _v.set(this.s(3 + i, alpha) * VEL_SCALE, 0, 0));
      this.disp[i].set(_w.set(X_EQ[i], Y_DISP, 0), _v.set(xs[i], 0, 0));
    }

    // ② 弹簧（两端随小车与伸缩杆移动，颜色随应变变化）
    const ext = [x0 - d, x1 - x0, x2 - x1, -x2];
    const A = [-X_ANCHOR + d, X_EQ[0] + x0 + HOOK_X, X_EQ[1] + x1 + HOOK_X, X_EQ[2] + x2 + HOOK_X];
    const B = [X_EQ[0] + x0 - HOOK_X, X_EQ[1] + x1 - HOOK_X, X_EQ[2] + x2 - HOOK_X, X_ANCHOR];
    for (let i = 0; i < 4; i++) {
      const sp = this.springs[i];
      placeAlongX(sp.mesh, _a.set(A[i], Y_SPRING, 0), _b.set(B[i], Y_SPRING, 0));
      const t = Math.max(-1, Math.min(1, ext[i] / sp.L0 / 0.12)); // ±12% 应变对应满色
      COL_TMP.lerpColors(COL_COOL, COL_WARM, (t + 1) / 2);
      sp.mat.color.copy(COL_TMP).lerp(COL_STEEL, 0.55);
      sp.mat.emissive.copy(COL_TMP).multiplyScalar(Math.abs(t) * 1.5);
    }

    // ③ 振动台伸缩杆与指示灯
    this.rod.position.x = ROD_X0 + d;
    this.rodTip.position.x = -X_ANCHOR + d;
    this.driveLed.material.color.copy(p.drive ? DRIVE_ON : DRIVE_OFF);

    // ④ 光电门 LED：挡光片遮住光束时点亮
    this.gateLeds[0].material.color.copy(Math.abs(x0) < 0.008 ? LED_ON : LED_OFF);
    this.gateLeds[1].material.color.copy(Math.abs(x2) < 0.008 ? LED_ON : LED_OFF);

    // ⑤ 频闪丝带：把最近 RIB_WIN 秒的位移历史画成一条竖直的时间–位移曲线
    const H = this._rib;
    H.t[H.head] = tNow;
    for (let i = 0; i < 3; i++) H.x[i][H.head] = xs[i];
    H.head = (H.head + 1) % RIB_N;
    if (H.n < RIB_N) H.n++;
    for (let i = 0; i < 3; i++) {
      const tr = this.ribbons[i];
      tr.reset();
      for (let k = 0; k < H.n; k++) {
        const j = (H.head - H.n + k + RIB_N * 2) % RIB_N;
        const age = tNow - H.t[j];
        if (age > RIB_WIN || age < 0) continue;
        tr._push(X_EQ[i] + H.x[i][j], Y_RIB0 + age * RIB_RATE, 0);
      }
      tr.update();
    }
  }

  readouts() {
    const s = this.state;
    const p = this.p;
    const sys = this._sys;
    const E = this.modalE();
    const tot = E[0] + E[1] + E[2];
    const pct = (v) => (tot > 1e-15 ? ((100 * v) / tot).toFixed(1) : '0.0');
    const err = this.energyError();
    const lossy = p.drive || p.b > 0;
    const st = p.k > 0 ? p.F0 / p.k : 0;
    const amp = this.amplitude();
    return [
      { label: 'x₁', value: (s[0] * 100).toFixed(2), unit: 'cm', tone: 'a' },
      { label: 'x₂', value: (s[1] * 100).toFixed(2), unit: 'cm', tone: 'a' },
      { label: 'x₃', value: (s[2] * 100).toFixed(2), unit: 'cm', tone: 'a' },
      { label: '第 1 小车振幅', value: (amp * 100).toFixed(2), unit: 'cm', tone: 'b' },
      { label: '简正频率 ω₁', value: sys.w[0].toFixed(2), unit: 'rad/s' },
      { label: '简正频率 ω₂', value: sys.w[1].toFixed(2), unit: 'rad/s' },
      { label: '简正频率 ω₃', value: sys.w[2].toFixed(2), unit: 'rad/s' },
      { label: '当前驱动频率 ω', value: p.drive ? p.w.toFixed(2) : '—', unit: p.drive ? 'rad/s' : '', tone: p.drive ? 'good' : '' },
      { label: '模态 1 能量占比', value: pct(E[0]), unit: '%' },
      { label: '模态 2 能量占比', value: pct(E[1]), unit: '%' },
      { label: '模态 3 能量占比', value: pct(E[2]), unit: '%' },
      { label: '品质因数 Q', value: p.b > 0 ? ((sys.w[0] * sys.m[0]) / p.b).toFixed(1) : '∞', unit: '' },
      { label: '总机械能 E', value: (P.energy(s, p) * 1000).toFixed(2), unit: 'mJ' },
      { label: lossy ? '机械能变化 |ΔE/E₀|' : '能量相对误差 |ΔE/E₀|', value: sciHtml(err, 1), unit: '', html: true, tone: lossy ? 'warn' : err < 1e-6 ? 'good' : 'warn' },
      { label: '两端小车振幅能量占比', value: (this.beatShare() * 100).toFixed(0), unit: '%' },
      { label: '振幅 / 静态位移 F₀/k', value: st > 0 ? (amp / st).toFixed(1) : '—', unit: st > 0 ? '倍' : '' },
    ];
  }

  series() {
    const s = this.state;
    const p = this.p;
    const E = this.modalE();
    return {
      x1: s[0],
      x2: s[1],
      x3: s[2],
      v1: s[3],
      v2: s[4],
      v3: s[5],
      E: P.energy(s, p),
      T: P.kinetic(s, p),
      V: P.potential(s, p),
      Em1: E[0],
      Em2: E[1],
      Em3: E[2],
      amp1: this.amplitude(),
      wDrive: p.w,
      beatShare: this.beatShare(),
    };
  }
}

export function create(ctx) {
  return new OscillatorsExperiment(ctx);
}
