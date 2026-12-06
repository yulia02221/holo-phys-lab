// ============================================================================
// 实验 · 示波器与交流电（RLC 串联谐振）
// 传统教具难以呈现：电流与电容电压的相位关系、谐振时电容电压被放大 Q 倍、
// 幅频/相频特性曲线的形成过程，以及示波管内电子束在偏转板间的运动
//   · 物理内核：src/experiments/oscilloscope/physics.js（RK4 + 解析解 + 整数周期相量测量）
//   · 画面：台式示波器（实时荧光屏）+ 信号发生器 + RLC 实验板 + 剖开的示波管（电子束）
// ============================================================================
import * as THREE from 'three';
import { Experiment, DEG, sci } from '../../core/experiment.js';
import { LinePlot, CustomPlot, PALETTE, niceTicks } from '../../core/plotting.js';
import { drawnTexture } from '../../core/textures.js';
import { LAB } from '../../core/environment.js';
import { tubeCable } from '../../core/props.js';
import * as P from './physics.js';

export const meta = {
  id: 'oscilloscope',
  name: '示波器与交流电',
  en: 'OSCILLOSCOPE & RLC RESONANCE',
  tagline: 'RLC 串联谐振、幅频相频特性与示波管里的电子束',
};

// —— 器材尺寸（米，root 局部坐标：y = 0 为实验台面）——
const SCOPE_POS = [-0.14, 0, -0.08]; // 示波器
const SCOPE_W = 0.34;
const SCOPE_H = 0.22;
const SCOPE_D = 0.26;
const GEN_POS = [-0.37, 0, 0.2]; // 信号发生器
const GEN_ROT = 0.32;
const BOARD_POS = [0.2, 0, 0.24]; // RLC 实验板
const TUBE_POS = [0.24, 0.13, -0.24]; // 示波管
const TUBE_ROT = -0.28;
const UA = 400; // 示波管加速电压 (V)
const N_BEAM = 28;

const _w = new THREE.Vector3();
const _v = new THREE.Vector3();

function fmtHz(f) {
  if (!Number.isFinite(f)) return '—';
  return f >= 1000 ? `${(f / 1000).toFixed(3)} kHz` : `${f.toFixed(0)} Hz`;
}

/** 取"整齐"的量程档位（1 / 2 / 5 × 10ⁿ） */
function niceStep(v) {
  if (!(v > 0)) return 1;
  const e = Math.floor(Math.log10(v));
  const m = v / 10 ** e;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * 10 ** e;
}

function makeScreen(w, h, width, height, gain = 1.25) {
  const tex = drawnTexture(
    (g, cw, ch) => {
      g.fillStyle = '#02060a';
      g.fillRect(0, 0, cw, ch);
    },
    { w, h }
  );
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(gain, gain, gain) }));
  return { mesh, tex, g: tex.image.getContext('2d'), w, h };
}

/** 线圈绕组贴图：明暗相间的铜线 */
function drawCoil(g, w, h) {
  const n = 9;
  for (let i = 0; i < n; i++) {
    const y = (i / n) * h;
    const grd = g.createLinearGradient(0, y, 0, y + h / n);
    grd.addColorStop(0, '#4a2612');
    grd.addColorStop(0.4, '#f2a476');
    grd.addColorStop(0.62, '#e08650');
    grd.addColorStop(1, '#3a1d0c');
    g.fillStyle = grd;
    g.fillRect(0, y, w, h / n + 1);
  }
}

/** 电阻色环贴图 */
function drawResistor(g, w, h) {
  g.fillStyle = '#d8c9a8';
  g.fillRect(0, 0, w, h);
  const bands = ['#8a5a2b', '#111', '#111', '#c8a020'];
  bands.forEach((c, i) => {
    g.fillStyle = c;
    g.fillRect(w * (0.18 + i * 0.16), 0, w * 0.07, h);
  });
  g.fillStyle = '#b89a20';
  g.fillRect(w * 0.84, 0, w * 0.06, h);
}

export class OscilloscopeExperiment extends Experiment {
  constructor(ctx) {
    super(ctx);
    Object.assign(this, meta);
    this.camera = { position: [0.5, 1.56, 1.42], target: [0.02, 1.08, 0] };
    this.activePreset = 'resonance';
    this._dragPlane = new THREE.Plane();
    this._labels = [];
    this._m = {}; // measureCircuit 的输出对象
    this._bp = { x: 0, y: 0 }; // beamPoint 的输出对象
    this._scrAcc = 0;
    this._dragRef = null;
    this.tips = [
      '把频率调到谐振点 f₀ = 1/(2π√(LC))：电容电压被放大 Q 倍，且与电源电压相差 90°。',
      '频率远低于 f₀ 时电容电压几乎等于电源电压；远高于 f₀ 时电容电压趋近于零——这就是"通低频、阻高频"。',
      '点"自动扫频"：幅频与相频特性曲线会逐点描出，带宽 Δf = R/(2πL) 可由 −3 dB 点读出。',
      '断开信号源：电容通过 R、L 自由放电，振幅按 e^(−Rt/2L) 衰减，是欠阻尼振荡的典型波形。',
      '切到 X-Y 模式：CH1 与 CH2 合成李萨如图形，椭圆的长短轴之比反映两者的相位差。',
      '右侧剖开的示波管里能看到电子束在两对偏转板之间偏转——荧光屏上的光点就是这样移动的。',
    ];
  }

  // ------------------------------------------------------------------ 参数
  defineParams() {
    const clear = (e) => {
      if (e.state.length) P.clearMeasure(e.state);
      if (e.state[P.S.SW_PHASE] === 1) e.state[P.S.SW_PHASE] = 0;
    };
    return [
      { key: 'f', label: '信号源频率 f', unit: 'Hz', min: 300, max: 6000, step: 1, value: 1592, group: '信号源 · SOURCE', hint: '也可拖拽发生器上的频率旋钮', onChange: (v, e) => clear(e) },
      { key: 'U', label: '幅度 U（峰值）', unit: 'V', min: 0.5, max: 10, step: 0.1, value: 5, group: '信号源 · SOURCE', hint: '正弦波的峰值；方波与三角波同为峰值', onChange: (v, e) => clear(e) },
      { key: 'wave', label: '波形', type: 'select', value: 'sine', options: P.WAVES.map((w) => ({ value: w.key, label: w.label })), group: '信号源 · SOURCE', hint: '方波与三角波含高次谐波', onChange: (v, e) => clear(e) },
      { key: 'src', label: '信号源接入', type: 'toggle', value: true, group: '信号源 · SOURCE', hint: '断开后电容通过 R、L 自由振荡', reset: true },
      { key: 'R', label: '电阻 R', unit: 'Ω', min: 5, max: 200, step: 1, value: 20, group: 'RLC 电路 · CIRCUIT', hint: 'R 越小，Q 越高、谐振峰越尖', onChange: (v, e) => clear(e) },
      { key: 'L', label: '电感 L', unit: 'mH', min: 2, max: 50, step: 0.5, value: 10, group: 'RLC 电路 · CIRCUIT', hint: '与 C 一起决定谐振频率', onChange: (v, e) => clear(e) },
      { key: 'C', label: '电容 C', unit: 'μF', min: 0.2, max: 5, step: 0.05, value: 1, group: 'RLC 电路 · CIRCUIT', hint: '与 L 一起决定谐振频率', onChange: (v, e) => clear(e) },
      { key: 'ch2', label: 'CH2 通道', type: 'select', value: 0, options: [{ value: 0, label: '电容电压 u_C' }, { value: 1, label: '电阻电压 u_R（∝ 电流）' }, { value: 2, label: '电感电压 u_L' }], group: '示波器 · SCOPE', hint: '切换 CH2 观察的电压' },
      { key: 'tb', label: '时基（每屏周期数）', unit: '周期', min: 1, max: 6, step: 1, value: 3, group: '示波器 · SCOPE', hint: '一屏显示多少个周期' },
      { key: 'mode', label: '显示模式', type: 'select', value: 'scan', options: [{ value: 'scan', label: '扫描（u–t）' }, { value: 'xy', label: 'X-Y（李萨如）' }], group: '示波器 · SCOPE', hint: 'X-Y 模式把 CH1 加到 X 轴、CH2 加到 Y 轴' },
      { key: 'xref', label: 'X 轴接参考源', type: 'toggle', value: false, group: '示波器 · SCOPE', hint: '打开后 X 轴改接另一台信号源（频率比可调）' },
      { key: 'ratio', label: '参考源频率比 f_X/f', type: 'select', value: 2, options: [{ value: 1, label: '1 : 1' }, { value: 2, label: '2 : 1' }, { value: 0.5, label: '1 : 2' }, { value: 1.5, label: '3 : 2' }, { value: 0.6667, label: '2 : 3' }, { value: 0.75, label: '3 : 4' }], group: '示波器 · SCOPE', hint: '仅在"X 轴接参考源"时生效' },
      { key: 'phase', label: '参考源初相', unit: '°', min: 0, max: 180, step: 5, value: 0, group: '示波器 · SCOPE', hint: '改变李萨如图形的形状' },
      { key: 'rate', label: '时间流速', unit: '×10⁻³', min: 0.2, max: 5, step: 0.1, value: 1.5, group: '显示 · VIEW', hint: '真实电路的时间被放慢约 1000 倍以便观察' },
    ];
  }

  _set(o) {
    for (const [k, v] of Object.entries(o)) this.params[k] = v;
  }

  definePresets() {
    const f0 = (L, C) => Math.round(P.resonantFreq(L * 1e-3, C * 1e-6));
    return [
      { id: 'resonance', name: '谐振（f = f₀）', desc: 'L = 10 mH、C = 1 μF、R = 20 Ω：谐振频率约 1.59 kHz，电容电压被放大 Q ≈ 5 倍，且落后电源电压 90°。', apply: (e) => e._set({ f: f0(10, 1), U: 5, wave: 'sine', src: true, R: 20, L: 10, C: 1, ch2: 0, tb: 3, mode: 'scan', xref: false, rate: 1.5 }) },
      { id: 'lowfreq', name: '低频（f ≪ f₀）', desc: '频率降到 0.3 f₀：容抗很大、感抗很小，电容电压几乎等于电源电压，相位差接近 0°。', apply: (e) => e._set({ f: Math.round(f0(10, 1) * 0.3), U: 5, wave: 'sine', src: true, R: 20, L: 10, C: 1, ch2: 0, tb: 3, mode: 'scan', xref: false, rate: 1.5 }) },
      { id: 'highfreq', name: '高频（f ≫ f₀）', desc: '频率升到 3 f₀：容抗很小，电容电压趋近于零，相位差接近 −180°——这就是"通低频、阻高频"。', apply: (e) => e._set({ f: Math.round(f0(10, 1) * 3), U: 5, wave: 'sine', src: true, R: 20, L: 10, C: 1, ch2: 0, tb: 3, mode: 'scan', xref: false, rate: 1.5 }) },
      { id: 'highQ', name: '高 Q 谐振', desc: '把电阻降到 5 Ω：Q 提高到 20，谐振峰更尖，带宽更窄。', apply: (e) => e._set({ f: f0(10, 1), U: 5, wave: 'sine', src: true, R: 5, L: 10, C: 1, ch2: 0, tb: 3, mode: 'scan', xref: false, rate: 1.5 }) },
      { id: 'free', name: '自由振荡（断开信号源）', desc: '信号源断开后电容通过 R、L 放电：欠阻尼振荡，振幅按 e^(−Rt/2L) 衰减。', apply: (e) => e._set({ f: f0(10, 1), U: 5, wave: 'sine', src: false, R: 20, L: 10, C: 1, ch2: 0, tb: 6, mode: 'scan', xref: false, rate: 0.4 }) },
      { id: 'lissajous', name: '李萨如图形', desc: 'X-Y 模式 + X 轴接 2 倍频的参考源：荧光屏上出现"8 字"形李萨如图形。', apply: (e) => e._set({ f: f0(10, 1), U: 5, wave: 'sine', src: true, R: 20, L: 10, C: 1, ch2: 0, tb: 3, mode: 'xy', xref: true, ratio: 2, phase: 0, rate: 1.5 }) },
    ];
  }

  defineActions() {
    return [
      { id: 'sweep', label: '自动扫频', primary: true, hint: '在 f₀ 附近逐点改变频率，描出幅频与相频特性曲线', run: (e) => e.toggleSweep() },
      { id: 'settle', label: '跳到稳态', hint: '按解析稳态直接设置电流与电容电压，跳过暂态过程', run: (e) => e.settle() },
      { id: 'clear', label: '清空扫频数据', run: (e) => e.clearData() },
    ];
  }

  // ------------------------------------------------------------------ 教学数据
  defineTasks() {
    return [
      {
        id: 'resonance',
        title: '找出谐振频率',
        prompt: '调节信号源频率，使实测振幅比 |u_C/u₁| 达到最大：此时应接近品质因数 Q（偏差小于 5%），且频率与 f₀ = 1/(2π√(LC)) 相差不超过 3%。',
        hint: '可以从"谐振（f = f₀）"预设出发，再微调频率观察振幅比的变化。',
        explain: '谐振时感抗与容抗相等、互相抵消，电路呈纯电阻性：电流最大，电容电压 U_C = I/(ωC) = Q·U。',
        check: (e) => {
          const s = e.state;
          const q = e.params;
          if (!q.src) return { done: false, progress: 0, note: '请先接入信号源' };
          const L = q.L * 1e-3;
          const C = q.C * 1e-6;
          const f0 = P.resonantFreq(L, C);
          const Q = P.qualityFactor(L, C, q.R);
          const ratio = s[P.S.RATIO];
          const dev = Math.abs(ratio / Q - 1);
          const fd = Math.abs(q.f / f0 - 1);
          const ok = s[P.S.MEAS_N] > 60 && dev < 0.05 && fd < 0.03;
          return {
            done: ok,
            progress: s[P.S.MEAS_N] > 60 ? Math.min(0.9, 0.4 + 0.5 * Math.max(0, 1 - dev / 0.5)) : 0.2,
            note: `实测 |u_C/u₁| = ${ratio.toFixed(3)}（Q = ${Q.toFixed(3)}，偏差 ${(dev * 100).toFixed(1)}%）· f = ${q.f.toFixed(0)} Hz（f₀ = ${f0.toFixed(0)} Hz）`,
          };
        },
      },
      {
        id: 'bandwidth',
        title: '测量通频带宽度',
        prompt: '点击"自动扫频"，由扫频数据读出 −3 dB 带宽 Δf，与理论值 R/(2πL) 比较（偏差小于 15%）。',
        hint: '扫频结束后"带宽 Δf（实测）"读数会给出结果；也可以在幅频特性图上读出两个半功率点。',
        explain: '半功率点（|u_C/u₁| 降到峰值的 1/√2）之间的频率范围就是通频带：Δf = f₀/Q = R/(2πL)，只由 R 和 L 决定。',
        check: (e) => {
          const bw = P.bandwidthFromSweep(e.state);
          const q = e.params;
          const th = P.bandwidth(q.L * 1e-3, q.R);
          if (!bw) return { done: false, progress: e.state[P.S.SW_N] / P.NP_SWEEP * 0.6, note: `扫频进度 ${e.state[P.S.SW_N]}/${P.NP_SWEEP}（需要跨过谐振峰两侧的 −3 dB 点）` };
          const dev = Math.abs(bw.df / th - 1);
          return {
            done: dev < 0.15,
            progress: Math.min(1, 0.7 + 0.3 * (1 - dev / 0.15)),
            note: `实测 Δf = ${bw.df.toFixed(1)} Hz（f₁ = ${bw.f1.toFixed(0)} Hz，f₂ = ${bw.f2.toFixed(0)} Hz），理论 ${th.toFixed(1)} Hz，偏差 ${(dev * 100).toFixed(1)}%`,
          };
        },
      },
      {
        id: 'phase',
        title: '验证谐振时的相位关系',
        prompt: '在谐振点附近（f 与 f₀ 相差不超过 3%）测量 u_C 与 u₁ 的相位差：应接近 −90°（偏差小于 5°）。',
        hint: '把 CH2 设为"电容电压 u_C"，在"相频特性"图上可以看到相位差随频率从 0° 变到 −180°。',
        explain: '电容电压 u_C = (1/C)∫i dt 比电流落后 90°；谐振时电流与电源电压同相，所以 u_C 比 u₁ 落后 90°。',
        check: (e) => {
          const s = e.state;
          const q = e.params;
          if (!q.src) return { done: false, progress: 0, note: '请先接入信号源' };
          const f0 = P.resonantFreq(q.L * 1e-3, q.C * 1e-6);
          const phi = s[P.S.PHIC] / DEG;
          const fd = Math.abs(q.f / f0 - 1);
          const dev = Math.abs(phi + 90);
          const ok = s[P.S.MEAS_N] > 60 && fd < 0.03 && dev < 5;
          return {
            done: ok,
            progress: s[P.S.MEAS_N] > 60 ? Math.min(0.9, 0.4 + 0.5 * Math.max(0, 1 - dev / 45)) : 0.2,
            note: `实测相位差 ${phi.toFixed(1)}°（理论 −90°）· f = ${q.f.toFixed(0)} Hz（f₀ = ${f0.toFixed(0)} Hz）`,
          };
        },
      },
      {
        id: 'decay',
        title: '测量自由振荡的衰减系数',
        prompt: '断开信号源，由相邻峰值的衰减求出衰减系数 α，与理论值 R/(2L) 比较（偏差小于 10%）。',
        hint: '用"自由振荡"预设（已把时间流速放慢），等振幅衰减几个周期后读出"实测衰减系数 α"。',
        explain: '欠阻尼振荡的振幅按 e^(−αt) 衰减，α = R/(2L)：相邻两个峰值之比的对数除以间隔时间就是 α。',
        check: (e) => {
          const s = e.state;
          const q = e.params;
          const th = P.dampingAlpha(q.L * 1e-3, q.R);
          const al = s[P.S.ALPHA];
          if (q.src) return { done: false, progress: 0, note: '请断开信号源（切换"信号源接入"）' };
          if (!(al > 0)) return { done: false, progress: 0.3, note: `已捕获峰值 ${s[P.S.PK_CNT]} 个（需要至少 2 个）` };
          const dev = Math.abs(al / th - 1);
          return {
            done: dev < 0.1,
            progress: Math.min(1, 0.6 + 0.4 * (1 - dev / 0.1)),
            note: `实测 α = ${al.toFixed(1)} 1/s，理论 R/(2L) = ${th.toFixed(1)} 1/s，偏差 ${(dev * 100).toFixed(1)}%`,
          };
        },
      },
    ];
  }

  defineKnowledge() {
    return [
      {
        title: 'RLC 串联电路的阻抗',
        html: `电阻、电感、电容串联时，总阻抗为
        <div class="formula">Z = R + j(ωL − 1/ωC)，　|Z| = √(R² + (ωL − 1/ωC)²)</div>
        感抗 ωL 随频率增大，容抗 1/ωC 随频率减小：低频时电容"阻断"，高频时电感"阻断"。`,
      },
      {
        title: '串联谐振',
        html: `当 ωL = 1/ωC 时电抗为零，电路呈纯电阻性：
        <div class="formula">f₀ = <span class="frac"><span>1</span><span>2π√(LC)</span></span>，　Q = <span class="frac"><span>ω₀L</span><span>R</span></span> = <span class="frac"><span>√(L/C)</span><span>R</span></span></div>
        谐振时电流最大，电容电压 U_C = I/(ω₀C) = Q·U 被放大 Q 倍——收音机的调谐正是利用这一点。`,
      },
      {
        title: '幅频与相频特性',
        html: `电容电压与电源电压之比：
        <div class="formula">|u_C/u₁| = <span class="frac"><span>1</span><span>ωC·|Z|</span></span>，　arg(u_C/u₁) = −90° − arctan<span class="frac"><span>ωL − 1/ωC</span><span>R</span></span></div>
        通频带宽度 Δf = f₀/Q = R/(2πL)：Q 越高，谐振峰越尖、选择性越好。`,
      },
      {
        title: '暂态与自由振荡',
        html: `信号源断开后，电容通过 R、L 放电：
        <div class="formula">L·d²q/dt² + R·dq/dt + q/C = 0　⇒　q ∝ e<sup>−αt</sup>·cos(ω_d t)，α = <span class="frac"><span>R</span><span>2L</span></span>，ω_d = √(ω₀² − α²)</div>
        R 小于临界值 2√(L/C) 时为欠阻尼振荡；R 很大时为过阻尼，电容电压单调衰减。`,
      },
      {
        title: '示波管与电子束',
        html: `示波管由电子枪、加速阳极、两对偏转板和荧光屏组成。电子经加速电压 U_a 加速后
        <div class="formula">v = √(2eU_a/m)，　偏转灵敏度 S = <span class="frac"><span>l·(l/2 + D)</span><span>2·U_a·d</span></span></div>
        竖直偏转板加 CH2 电压、水平偏转板加扫描电压（或 CH1），电子束在荧光屏上描出波形。`,
      },
    ];
  }

  defineExtensions() {
    return [
      { q: '为什么示波器要把时间"放慢"一千倍？', a: 'RLC 电路的谐振频率通常在千赫兹量级，周期只有零点几毫秒，远快于人眼。放慢后既能看到波形的形成过程，又能逐点测量相位与幅值。' },
      { q: 'X-Y 模式下的椭圆说明什么？', a: '两个同频正弦信号分别加到 X、Y 轴时，荧光屏上是椭圆：椭圆越扁，两者的相位差越接近 90°；退化成直线说明同相或反相。不同频率比则得到李萨如图形。' },
      { q: '为什么方波激励时电容电压不是正弦？', a: '方波含 3、5、7… 次谐波。RLC 电路对不同频率的响应不同（幅频、相频特性），各次谐波被分别放大和移相后叠加，波形就偏离了正弦。' },
      { q: 'Q 值是不是越高越好？', a: '不是。Q 越高谐振峰越尖、选择性越好，但通频带越窄，信号更容易失真；实际电路要在选择性与带宽之间折中。' },
      { q: '示波管的偏转灵敏度由什么决定？', a: 'S = l(l/2 + D)/(2·U_a·d)：偏转板越长、离屏越远、间距越小、加速电压越低，灵敏度越高。但加速电压低时电子速度慢，图像亮度也会下降。' },
      { q: '为什么谐振时电容电压会比电源电压还高？', a: '谐振时电感与电容的电抗互相抵消，电流达到 U/R；电容电压 U_C = I/(ω₀C) = U·√(L/C)/R = Q·U。能量在电感与电容之间来回交换，并不违反能量守恒。' },
    ];
  }

  defineGraphs() {
    return [
      new LinePlot({
        title: '示波器波形（CH1 电源电压 / CH2 所选电压）',
        window: 12,
        yLabel: 'V',
        xLabel: 't (s)',
        series: [
          { label: 'u₁', color: PALETTE.amber, get: (e) => e.state[P.S.U1] },
          { label: 'u₂', color: PALETTE.cyan, get: (e) => e.state[P.S.U2] },
        ],
      }),
      new CustomPlot({
        title: '幅频特性 |u_C/u₁|（对数横轴，谐振峰高度 = Q）',
        height: 200,
        xLabel: 'f (Hz)',
        yLabel: '|u_C/u₁|',
        draw: function (g, w, h, e) {
          const q = e.params;
          const L = q.L * 1e-3;
          const C = q.C * 1e-6;
          const f0 = P.resonantFreq(L, C);
          const xr = [f0 / 3.2, f0 * 3.2];
          const Q = P.qualityFactor(L, C, q.R);
          const yr = [0, Math.max(1.2, Q * 1.12)];
          const R = this._axes(g, w, h, xr, yr, { xTicks: null, yTicks: niceTicks(0, yr[1], 4) });
          const lx = (f) => Math.log(f / xr[0]) / Math.log(xr[1] / xr[0]);
          const X = (f) => R.x0 + R.pw * lx(f);
          const Y = (v) => R.y0 + R.ph * (1 - v / yr[1]);
          g.save();
          g.font = '10px Bahnschrift, Consolas, sans-serif';
          g.fillStyle = 'rgba(190,220,245,0.55)';
          g.textAlign = 'center';
          g.textBaseline = 'top';
          for (const m of [0.5, 1, 2, 3]) {
            const f = f0 * m;
            if (f < xr[0] || f > xr[1]) continue;
            g.fillText(`${(f / 1000).toFixed(2)}k`, X(f), R.y0 + R.ph + 4);
          }
          g.restore();
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          g.strokeStyle = PALETTE.cyan;
          g.lineWidth = 1.8;
          g.shadowColor = PALETTE.cyan;
          g.shadowBlur = 6;
          g.beginPath();
          for (let i = 0; i <= 160; i++) {
            const f = xr[0] * (xr[1] / xr[0]) ** (i / 160);
            const v = P.transferMag(q.R, L, C, f);
            if (i === 0) g.moveTo(X(f), Y(Math.min(yr[1], v)));
            else g.lineTo(X(f), Y(Math.min(yr[1], v)));
          }
          g.stroke();
          g.shadowBlur = 0;
          // −3 dB 线
          g.strokeStyle = 'rgba(255,180,84,0.45)';
          g.lineWidth = 1.2;
          g.setLineDash([4, 3]);
          g.beginPath();
          g.moveTo(R.x0, Y(Q / Math.SQRT2));
          g.lineTo(R.x0 + R.pw, Y(Q / Math.SQRT2));
          g.stroke();
          g.setLineDash([]);
          // 扫频实测点
          const s = e.state;
          g.fillStyle = PALETTE.amber;
          for (let k = 0; k < s[P.S.SW_N]; k++) {
            const f = s[P.PTS0 + k * P.PTS_STRIDE];
            const v = s[P.PTS0 + k * P.PTS_STRIDE + 1];
            g.beginPath();
            g.arc(X(f), Y(Math.min(yr[1], v)), 2.6, 0, Math.PI * 2);
            g.fill();
          }
          // 当前工作点
          g.fillStyle = PALETTE.green;
          g.beginPath();
          g.arc(X(Math.min(xr[1], Math.max(xr[0], q.f))), Y(Math.min(yr[1], s[P.S.RATIO])), 3.6, 0, Math.PI * 2);
          g.fill();
          g.restore();
        },
      }),
      new CustomPlot({
        title: '相频特性 arg(u_C/u₁)（谐振点处为 −90°）',
        height: 190,
        xLabel: 'f (Hz)',
        yLabel: '相位差 (°)',
        draw: function (g, w, h, e) {
          const q = e.params;
          const L = q.L * 1e-3;
          const C = q.C * 1e-6;
          const f0 = P.resonantFreq(L, C);
          const xr = [f0 / 3.2, f0 * 3.2];
          const yr = [-180, 0];
          const R = this._axes(g, w, h, xr, yr, { xTicks: null, yTicks: [-180, -135, -90, -45, 0] });
          const lx = (f) => Math.log(f / xr[0]) / Math.log(xr[1] / xr[0]);
          const X = (f) => R.x0 + R.pw * lx(f);
          const Y = (v) => R.y0 + R.ph * (1 - (v + 180) / 180);
          g.save();
          g.font = '10px Bahnschrift, Consolas, sans-serif';
          g.fillStyle = 'rgba(190,220,245,0.55)';
          g.textAlign = 'center';
          g.textBaseline = 'top';
          for (const m of [0.5, 1, 2, 3]) {
            const f = f0 * m;
            if (f < xr[0] || f > xr[1]) continue;
            g.fillText(`${(f / 1000).toFixed(2)}k`, X(f), R.y0 + R.ph + 4);
          }
          g.restore();
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          g.strokeStyle = PALETTE.violet;
          g.lineWidth = 1.8;
          g.shadowColor = PALETTE.violet;
          g.shadowBlur = 6;
          g.beginPath();
          for (let i = 0; i <= 160; i++) {
            const f = xr[0] * (xr[1] / xr[0]) ** (i / 160);
            const v = P.transferPhase(q.R, L, C, f) / DEG;
            if (i === 0) g.moveTo(X(f), Y(v));
            else g.lineTo(X(f), Y(v));
          }
          g.stroke();
          g.shadowBlur = 0;
          const s = e.state;
          g.fillStyle = PALETTE.amber;
          for (let k = 0; k < s[P.S.SW_N]; k++) {
            const f = s[P.PTS0 + k * P.PTS_STRIDE];
            const v = s[P.PTS0 + k * P.PTS_STRIDE + 2] / DEG;
            g.beginPath();
            g.arc(X(f), Y(v), 2.6, 0, Math.PI * 2);
            g.fill();
          }
          g.fillStyle = PALETTE.green;
          g.beginPath();
          g.arc(X(Math.min(xr[1], Math.max(xr[0], q.f))), Y(s[P.S.PHIC] / DEG), 3.6, 0, Math.PI * 2);
          g.fill();
          g.restore();
        },
      }),
      new LinePlot({
        title: '有功功率 P 与功率因数 cosφ（实测）',
        window: 30,
        yLabel: 'W / 1',
        xLabel: 't (s)',
        series: [
          { label: 'P (W)', color: PALETTE.green, get: (e) => (e.params.src ? e.state[P.S.PAVG] : NaN) },
          { label: 'cosφ', color: PALETTE.magenta, get: (e) => (e.params.src ? e.state[P.S.COSPHI] : NaN) },
        ],
      }),
    ];
  }

  // ------------------------------------------------------------------ 场景
  build() {
    const { mat } = this.ctx;
    this.allocState(P.N_STATE);
    const add = (geo, material, cast = true, receive = true, parent = this.root) => {
      const m = new THREE.Mesh(geo, material);
      m.castShadow = cast;
      m.receiveShadow = receive;
      parent.add(m);
      return m;
    };
    // 仪器外壳：比黑塑料亮一档的中灰，能从深色台面上分离出来
    const shell = mat.std({ color: 0x4a5058, metalness: 0.15, roughness: 0.62 });
    shell.userData.shared = false;
    const gun = mat.darkMetal.clone();
    gun.color.setHex(0x343940);
    gun.roughness = 0.62;
    gun.userData.shared = false;
    const glass = mat.glass.clone();
    glass.userData.shared = false;
    glass.opacity = 0.06;
    glass.envMapIntensity = 0.5;
    glass.side = THREE.FrontSide;

    // —— 示波器 ——
    const sg = new THREE.Group();
    sg.position.set(SCOPE_POS[0], SCOPE_POS[1], SCOPE_POS[2]);
    this.root.add(sg);
    add(new THREE.BoxGeometry(SCOPE_W, SCOPE_H, SCOPE_D), shell, true, true, sg).position.set(0, SCOPE_H / 2, 0);
    const front = SCOPE_D / 2;
    add(new THREE.BoxGeometry(0.215, 0.165, 0.006), mat.plasticBlack, false, false, sg).position.set(-0.05, SCOPE_H / 2 + 0.005, front + 0.002);
    this.scrScope = makeScreen(480, 360, 0.2, 0.15, 1.3);
    this.scrScope.mesh.position.set(-0.05, SCOPE_H / 2 + 0.005, front + 0.0055);
    sg.add(this.scrScope.mesh);
    // 面板旋钮与 BNC 接口
    for (let i = 0; i < 6; i++) {
      const kx = 0.085 + (i % 2) * 0.05;
      const ky = 0.05 + Math.floor(i / 2) * 0.055;
      add(new THREE.CylinderGeometry(0.013, 0.015, 0.014, 20).rotateX(Math.PI / 2), mat.plasticBlack, false, false, sg).position.set(kx, ky, front + 0.007);
      add(new THREE.BoxGeometry(0.003, 0.012, 0.002), mat.glowWhite, false, false, sg).position.set(kx, ky + 0.006, front + 0.0145);
    }
    for (const [bx, by] of [
      [0.085, 0.2],
      [0.135, 0.2],
    ]) {
      add(new THREE.CylinderGeometry(0.008, 0.008, 0.02, 16).rotateX(Math.PI / 2), mat.brass, false, false, sg).position.set(bx, by, front + 0.01);
    }
    add(new THREE.SphereGeometry(0.004, 12, 8), mat.glowGreen, false, false, sg).position.set(-0.15, 0.025, front + 0.002);

    // —— 信号发生器 ——
    const gg = new THREE.Group();
    gg.position.set(GEN_POS[0], GEN_POS[1], GEN_POS[2]);
    gg.rotation.y = GEN_ROT;
    this.root.add(gg);
    add(new THREE.BoxGeometry(0.24, 0.1, 0.2), shell, true, true, gg).position.set(0, 0.05, 0);
    add(new THREE.BoxGeometry(0.15, 0.062, 0.005), mat.plasticBlack, false, false, gg).position.set(-0.035, 0.055, 0.1015);
    this.scrGen = makeScreen(256, 106, 0.14, 0.058, 1.25);
    this.scrGen.mesh.position.set(-0.035, 0.055, 0.1045);
    gg.add(this.scrGen.mesh);
    // 频率旋钮（可拖拽）
    this.knob = add(new THREE.CylinderGeometry(0.019, 0.021, 0.016, 24).rotateX(Math.PI / 2), mat.plasticBlack, true, false, gg);
    this.knob.position.set(0.085, 0.055, 0.108);
    this.knobMark = add(new THREE.BoxGeometry(0.003, 0.014, 0.002), mat.glowAmber, false, false, this.knob);
    this.knobMark.position.set(0, 0.01, 0.0085);
    add(new THREE.CylinderGeometry(0.008, 0.008, 0.02, 16).rotateX(Math.PI / 2), mat.brass, false, false, gg).position.set(0.085, 0.02, 0.108);

    // —— RLC 实验板 ——
    const bg = new THREE.Group();
    bg.position.set(BOARD_POS[0], BOARD_POS[1], BOARD_POS[2]);
    bg.rotation.y = -0.12;
    this.root.add(bg);
    add(new THREE.BoxGeometry(0.27, 0.012, 0.17), mat.plasticBlack, true, true, bg).position.set(0, 0.006, 0);
    const coilTex = drawnTexture(drawCoil, { w: 64, h: 128 });
    coilTex.wrapS = coilTex.wrapT = THREE.RepeatWrapping;
    const coilMat = new THREE.MeshStandardMaterial({ map: coilTex, metalness: 0.85, roughness: 0.38 });
    coilMat.userData.shared = false;
    this.coil = add(new THREE.CylinderGeometry(0.024, 0.024, 1, 28, 1, true), coilMat, true, true, bg);
    this.coilCore = add(new THREE.CylinderGeometry(0.016, 0.016, 1, 20), gun, true, true, bg);
    add(new THREE.CylinderGeometry(0.03, 0.03, 0.006, 28), mat.plasticBlack, true, true, bg).position.set(-0.085, 0.015, -0.01);
    // 电解电容
    this.capMat = mat.std({ color: 0x2c4a7a, metalness: 0.35, roughness: 0.5 });
    this.capMat.userData.shared = false;
    this.cap = add(new THREE.CylinderGeometry(0.016, 0.016, 0.05, 24), this.capMat, true, true, bg);
    this.cap.position.set(0.0, 0.037, 0.02);
    add(new THREE.CylinderGeometry(0.0165, 0.0165, 0.006, 24), mat.aluminum, false, false, bg).position.set(0.0, 0.063, 0.02);
    // 电阻
    const resTex = drawnTexture(drawResistor, { w: 128, h: 32 });
    const resMat = new THREE.MeshStandardMaterial({ map: resTex, metalness: 0.05, roughness: 0.6 });
    resMat.userData.shared = false;
    add(new THREE.CylinderGeometry(0.007, 0.007, 0.05, 16).rotateZ(Math.PI / 2), resMat, true, true, bg).position.set(0.085, 0.02, -0.02);
    // 接线柱
    for (const [px, pz, m] of [
      [-0.12, 0.06, mat.glowRed],
      [-0.12, -0.06, mat.plasticBlack],
      [0.12, 0.06, mat.glowRed],
      [0.12, -0.06, mat.plasticBlack],
    ]) {
      add(new THREE.CylinderGeometry(0.006, 0.006, 0.022, 14), mat.brass, true, true, bg).position.set(px, 0.023, pz);
      add(new THREE.CylinderGeometry(0.008, 0.008, 0.008, 14), m, false, false, bg).position.set(px, 0.036, pz);
    }

    // —— 示波管（剖开）——
    const tg = new THREE.Group();
    tg.position.set(TUBE_POS[0], TUBE_POS[1], TUBE_POS[2]);
    tg.rotation.y = TUBE_ROT;
    this.root.add(tg);
    const G = P.TUBE;
    add(new THREE.CylinderGeometry(0.045, 0.045, 0.16, 40, 1, true).rotateZ(-Math.PI / 2), glass, false, false, tg).position.set(0.08, 0, 0);
    add(new THREE.CylinderGeometry(0.06, 0.045, G.zScreen - 0.16, 40, 1, true).rotateZ(-Math.PI / 2), glass, false, false, tg).position.set((0.16 + G.zScreen) / 2, 0, 0);
    add(new THREE.CylinderGeometry(0.014, 0.014, 0.03, 20).rotateZ(-Math.PI / 2), gun, true, true, tg).position.set(0.015, 0, 0);
    add(new THREE.CylinderGeometry(0.03, 0.03, 0.004, 24).rotateZ(-Math.PI / 2), mat.steel, false, false, tg).position.set(G.zAnode, 0, 0);
    add(new THREE.SphereGeometry(0.006, 12, 8), mat.glowWarm, false, false, tg).position.set(-0.002, 0, 0);
    for (const sy of [-1, 1]) {
      add(new THREE.BoxGeometry(G.zY1 - G.zY0, 0.002, 0.03), mat.brass, false, false, tg).position.set((G.zY0 + G.zY1) / 2, (sy * G.dY) / 2, 0);
    }
    for (const sz of [-1, 1]) {
      add(new THREE.BoxGeometry(G.zX1 - G.zX0, 0.03, 0.002), mat.brass, false, false, tg).position.set((G.zX0 + G.zX1) / 2, 0, (sz * G.dX) / 2);
    }
    this.phosphor = new THREE.MeshStandardMaterial({ color: 0x06140e, roughness: 0.7, metalness: 0, emissive: 0x1c6a48, emissiveIntensity: 0.35, side: THREE.DoubleSide });
    this.phosphor.userData.shared = false;
    add(new THREE.CircleGeometry(G.rScreen, 40).rotateY(Math.PI / 2), this.phosphor, false, false, tg).position.set(G.zScreen, 0, 0);
    // 电子束
    this.beamPts = new Float32Array(N_BEAM * 3);
    const bg2 = new THREE.BufferGeometry();
    bg2.setAttribute('position', new THREE.BufferAttribute(this.beamPts, 3));
    this.beamMat = new THREE.LineBasicMaterial({ color: new THREE.Color(0.55, 1.5, 1.1), transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false });
    this.beamMat.userData.shared = false;
    this.beam = new THREE.Line(bg2, this.beamMat);
    this.beam.frustumCulled = false;
    tg.add(this.beam);
    this.spot = add(new THREE.SphereGeometry(0.004, 12, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.8, 1.6, 1.2) }), false, false, tg);
    this.spot.material.userData.shared = false;
    // 示波管支架
    add(new THREE.BoxGeometry(0.12, 0.012, 0.06), gun, true, true, tg).position.set(0.09, -0.062, 0);
    add(new THREE.CylinderGeometry(0.008, 0.008, TUBE_POS[1] - 0.068, 14), mat.steel, true, true).position.set(TUBE_POS[0] + 0.09 * Math.cos(TUBE_ROT), (TUBE_POS[1] - 0.068) / 2, TUBE_POS[2] - 0.09 * Math.sin(TUBE_ROT));
    add(new THREE.CylinderGeometry(0.03, 0.034, 0.008, 20), mat.darkMetal, true, true).position.set(TUBE_POS[0] + 0.09 * Math.cos(TUBE_ROT), 0.004, TUBE_POS[2] - 0.09 * Math.sin(TUBE_ROT));

    // —— 线缆 ——
    this.root.add(
      tubeCable(
        [
          [GEN_POS[0] + 0.11, 0.03, GEN_POS[2] + 0.02],
          [-0.2, 0.012, 0.3],
          [BOARD_POS[0] - 0.13, 0.03, BOARD_POS[2] + 0.05],
        ],
        0.0034,
        mat.rubber,
        { segments: 64, radial: 8 }
      )
    );
    this.root.add(
      tubeCable(
        [
          [BOARD_POS[0] + 0.13, 0.03, BOARD_POS[2] + 0.05],
          [0.16, 0.012, 0.1],
          [SCOPE_POS[0] + 0.085, 0.2, SCOPE_POS[2] + front + 0.02],
        ],
        0.0034,
        mat.rubber,
        { segments: 64, radial: 8 }
      )
    );

    // —— 空间标签 ——
    const L2 = this.ctx.labels;
    const world = (x, y, z) => _w.set(x, y + LAB.benchY, z);
    this.labGen = L2.add({ text: () => `信号发生器 ${fmtHz(this.params.f)}`, position: () => world(GEN_POS[0] + 0.06, 0.14, GEN_POS[2]), color: 'amber', offset: [0, -4] });
    this.labScope = L2.add({ text: () => `示波器 · ${this.params.mode === 'xy' ? 'X-Y' : '扫描'}`, position: () => world(SCOPE_POS[0] - 0.05, SCOPE_H + 0.035, SCOPE_POS[2]), color: 'green', offset: [0, -4] });
    this.labBoard = L2.add({
      text: () => `RLC 实验板 · L = ${this.params.L} mH · C = ${this.params.C} μF · R = ${this.params.R} Ω`,
      position: () => world(BOARD_POS[0], 0.11, BOARD_POS[2]),
      color: 'cyan',
      offset: [0, -4],
    });
    this.labTube = L2.add({ text: () => '示波管（剖开）· 电子束', position: () => world(TUBE_POS[0] + 0.1, TUBE_POS[1] + 0.09, TUBE_POS[2]), color: 'white', cls: 'plain', offset: [0, -2] });
    this._labels.push(this.labGen, this.labScope, this.labBoard, this.labTube);

    // —— 拖拽频率旋钮 ——
    this.root.updateMatrixWorld(true);
    this.knob.getWorldPosition(_w);
    const kx = _w.x;
    const ky = _w.y;
    const kz = _w.z;
    this.ctx.drag.add(this.knob, {
      plane: () => this._dragPlane.setFromNormalAndCoplanarPoint(_v.set(0, 0, 1), _w.set(kx, ky, kz)),
      onStart: () => {
        this._wasPaused = this.ctx.app.sim.paused;
        this.ctx.app.sim.paused = true;
        this._dragRef = null;
      },
      onDrag: (pt) => {
        if (!this._dragRef) this._dragRef = { x: pt.x, f: this.params.f };
        const f = this._dragRef.f * Math.exp((pt.x - this._dragRef.x) * 5);
        this.setParam('f', Math.round(f));
      },
      onEnd: () => {
        this.ctx.app.sim.paused = this._wasPaused;
        this.ctx.app.ui.syncTransport();
      },
    });
  }

  // ------------------------------------------------------------------ 物理
  _p() {
    const q = this.params;
    return {
      R: q.R,
      L: q.L * 1e-3,
      C: q.C * 1e-6,
      U: q.U,
      f: q.f,
      wave: P.waveOf(q.wave).id,
      src: q.src ? 1 : 0,
      ch2: q.ch2,
      ratio: q.ratio,
      refPhase: q.phase * DEG,
      xref: q.xref ? 1 : 0,
      span: (1.2 * q.tb) / q.f,
    };
  }

  _initState() {
    P.initCircuit(this.state, this._p());
  }

  _afterReset() {
    this._scrAcc = 0;
  }

  _step(h) {
    const s = this.state;
    const hPhys = h * this.params.rate * 1e-3;
    if (s[P.S.SW_PHASE] === 1) this._sweepStep(hPhys);
    const p = this._p();
    P.stepCircuit(s, p, hPhys);
    s[P.S.MEAS_AGE] += 1;
    if (s[P.S.MEAS_AGE] >= 4) {
      s[P.S.MEAS_AGE] = 0;
      const m = P.measureCircuit(s, p.f, this._m, 4);
      if (m) {
        s[P.S.Z1R] = m.z1r;
        s[P.S.Z1I] = m.z1i;
        s[P.S.ZCR] = m.zcr;
        s[P.S.ZCI] = m.zci;
        s[P.S.AMP1] = m.amp1;
        s[P.S.AMPC] = m.ampc;
        s[P.S.PHIC] = m.phi;
        s[P.S.RATIO] = m.ratio;
        s[P.S.PAVG] = m.P;
        s[P.S.IRMS] = m.irms;
        s[P.S.U1RMS] = m.u1rms;
        s[P.S.COSPHI] = m.cosPhi;
      }
    }
  }

  /** 扫频：在 f₀ 附近逐点跳到稳态并测量 */
  _sweepStep(hPhys) {
    const s = this.state;
    const q = this.params;
    const f0 = P.resonantFreq(q.L * 1e-3, q.C * 1e-6);
    if (s[P.S.SW_T] === 0) {
      q.f = Math.round(f0 * P.sweepRatio(s[P.S.SW_K]));
      P.settleCircuit(s, this._p());
      s[P.S.SW_T] = 1e-12;
    }
    s[P.S.SW_T] += hPhys;
    if (s[P.S.SW_T] < 2 / q.f) return;
    const m = P.measureCircuit(s, q.f, this._m, 2);
    if (m) {
      const o = P.PTS0 + s[P.S.SW_N] * P.PTS_STRIDE;
      s[o] = q.f;
      s[o + 1] = m.ratio;
      s[o + 2] = m.phi;
      s[P.S.SW_N] += 1;
    }
    s[P.S.SW_K] += 1;
    s[P.S.SW_T] = 0;
    if (s[P.S.SW_K] >= P.NP_SWEEP) {
      s[P.S.SW_PHASE] = 2;
      q.f = s[P.S.SW_F0];
      P.settleCircuit(s, this._p());
      this.ctx.ui?.onParamChanged?.('f', q.f);
      this.ctx.ui?.toast?.('扫频完成：幅频与相频特性曲线已描出', 'good', 2600);
    } else this.ctx.ui?.onParamChanged?.('f', q.f);
  }

  toggleSweep() {
    const s = this.state;
    if (s[P.S.SW_PHASE] === 1) {
      s[P.S.SW_PHASE] = 0;
      this.params.f = s[P.S.SW_F0];
      this.ctx.ui?.onParamChanged?.('f', this.params.f);
      this.ctx.ui?.toast?.('扫频已停止', 'info', 1800);
      return;
    }
    s[P.S.SW_F0] = this.params.f;
    s[P.S.SW_PHASE] = 1;
    s[P.S.SW_K] = 0;
    s[P.S.SW_T] = 0;
    s[P.S.SW_N] = 0;
    this.ctx.ui?.toast?.('开始扫频：在谐振频率附近逐点测量', 'info', 2400);
  }

  settle() {
    const s = this.state;
    if (!this.params.src) {
      this.ctx.ui?.toast?.('信号源已断开：无稳态可言', 'info', 2000);
      return;
    }
    P.settleCircuit(s, this._p());
    this.ctx.ui?.toast?.('已跳到稳态', 'good', 1800);
  }

  clearData() {
    const s = this.state;
    s[P.S.SW_N] = 0;
    s[P.S.SW_K] = 0;
    s[P.S.SW_T] = 0;
    if (s[P.S.SW_PHASE] === 2) s[P.S.SW_PHASE] = 0;
    this.ctx.ui?.toast?.('扫频数据已清空', 'info', 1800);
  }

  // ------------------------------------------------------------------ 画面同步
  sync(alpha = 1, realDt = 1 / 60) {
    const s = this.state;
    const q = this.params;
    // 电感、电容的外观随参数变化
    const coilH = 0.035 + 0.045 * (q.L / 50);
    this.coil.scale.y = coilH;
    this.coil.position.set(-0.085, 0.018 + coilH / 2, -0.01);
    this.coilCore.scale.y = coilH + 0.012;
    this.coilCore.position.set(-0.085, 0.018 + (coilH + 0.012) / 2, -0.01);
    const capR = 0.011 + 0.008 * (q.C / 5);
    this.cap.scale.set(capR / 0.016, 1, capR / 0.016);
    // 频率旋钮的角度
    this.knob.rotation.z = -Math.log(q.f / 300) * 0.9;
    // 电子束
    const ux = this.s(P.S.UX, alpha);
    const uy = this.s(P.S.U2, alpha);
    for (let i = 0; i < N_BEAM; i++) {
      const z = (P.TUBE.zScreen * i) / (N_BEAM - 1);
      P.beamPoint(UA, uy, ux, z, this._bp);
      this.beamPts[i * 3] = z;
      this.beamPts[i * 3 + 1] = this._bp.y;
      this.beamPts[i * 3 + 2] = this._bp.x;
    }
    this.beam.geometry.attributes.position.needsUpdate = true;
    this.beam.visible = this.show.vectors;
    this.spot.position.set(P.TUBE.zScreen + 0.001, this._bp.y, this._bp.x);
    this.spot.visible = this.show.vectors;
    // 屏幕重绘（限频）
    this._scrAcc += realDt;
    if (this._scrAcc > 1 / 40) {
      this._scrAcc = 0;
      this._paintScope(this.scrScope.g, this.scrScope.w, this.scrScope.h);
      this.scrScope.tex.needsUpdate = true;
      this._paintGen(this.scrGen.g, this.scrGen.w, this.scrGen.h);
      this.scrGen.tex.needsUpdate = true;
    }
    const lab = this.show.labels;
    for (const l of this._labels) l.setVisible(lab);
  }

  onShowChange(key, v) {
    if (key === 'labels') for (const l of this._labels) l.setVisible(v);
  }

  /** 示波器荧光屏：扫描模式画 u–t 波形，X-Y 模式画李萨如图形 */
  _paintScope(g, w, h) {
    const s = this.state;
    const q = this.params;
    g.fillStyle = '#03110c';
    g.fillRect(0, 0, w, h);
    const gx = w / 10;
    const gy = h / 8;
    g.strokeStyle = 'rgba(120,255,190,0.16)';
    g.lineWidth = 1;
    g.beginPath();
    for (let i = 1; i < 10; i++) {
      g.moveTo(i * gx, 0);
      g.lineTo(i * gx, h);
    }
    for (let j = 1; j < 8; j++) {
      g.moveTo(0, j * gy);
      g.lineTo(w, j * gy);
    }
    g.stroke();
    g.strokeStyle = 'rgba(120,255,190,0.32)';
    g.beginPath();
    g.moveTo(w / 2, 0);
    g.lineTo(w / 2, h);
    g.moveTo(0, h / 2);
    g.lineTo(w, h / 2);
    g.stroke();

    const n = s[P.S.BUF_N];
    const head = s[P.S.BUF_H];
    const idx = (k) => (head - 1 - k + P.N_BUF * 2) % P.N_BUF;
    const ch2 = (o) => P.ch2Voltage(q.ch2, s[o + 1], s[o + 2], s[o + 3], q.R);
    const xy = q.mode === 'xy';
    const win = q.tb / q.f;
    const oNew = P.BUF0 + idx(0) * P.BUF_STRIDE;
    const tNew = n ? s[oNew] : 0;
    const t0 = xy ? tNew - win : (P.findTrigger(s, 0, 1, tNew - win) ?? tNew - win);
    let m1 = 0;
    let m2 = 0;
    let mx = 0;
    for (let k = 0; k < n; k++) {
      const o = P.BUF0 + idx(k) * P.BUF_STRIDE;
      if (!xy && (s[o] < t0 || s[o] > t0 + win)) continue;
      m1 = Math.max(m1, Math.abs(s[o + 1]));
      m2 = Math.max(m2, Math.abs(ch2(o)));
      mx = Math.max(mx, Math.abs(s[o + 4]));
    }
    const d1 = niceStep(Math.max(m1, 1e-3) / 3.4);
    const d2 = niceStep(Math.max(m2, 1e-3) / 3.4);
    const dX = niceStep(Math.max(mx, 1e-3) / 4.4);
    g.save();
    g.lineJoin = 'round';
    g.lineCap = 'round';
    if (n >= 2) {
      if (xy) {
        g.strokeStyle = '#7dffb0';
        g.lineWidth = 2;
        g.shadowColor = '#7dffb0';
        g.shadowBlur = 10;
        g.beginPath();
        for (let k = n - 1; k >= 0; k--) {
          const o = P.BUF0 + idx(k) * P.BUF_STRIDE;
          const x = w / 2 + (s[o + 4] / dX) * gx;
          const y = h / 2 - (ch2(o) / d2) * gy;
          if (k === n - 1) g.moveTo(x, y);
          else g.lineTo(x, y);
        }
        g.stroke();
        g.shadowBlur = 0;
      } else {
        const trace = (getV, div, color) => {
          g.strokeStyle = color;
          g.lineWidth = 2;
          g.shadowColor = color;
          g.shadowBlur = 9;
          g.beginPath();
          let started = false;
          for (let k = n - 1; k >= 0; k--) {
            const o = P.BUF0 + idx(k) * P.BUF_STRIDE;
            const t = s[o];
            if (t < t0 - 1e-12) continue;
            if (t > t0 + win) break;
            const x = ((t - t0) / win) * w;
            const y = h / 2 - (getV(o) / div) * gy;
            if (!started) {
              g.moveTo(x, y);
              started = true;
            } else g.lineTo(x, y);
          }
          g.stroke();
          g.shadowBlur = 0;
        };
        trace((o) => s[o + 1], d1, '#ffe27a');
        trace(ch2, d2, '#7fe8ff');
      }
    }
    g.restore();
    // 屏上读数
    g.font = '600 15px Bahnschrift, Consolas, sans-serif';
    g.textBaseline = 'bottom';
    g.textAlign = 'left';
    if (xy) {
      g.fillStyle = '#ffe27a';
      g.fillText(`X ${dX < 1 ? dX.toFixed(2) : dX.toFixed(1)} V/div`, 8, h - 6);
      g.fillStyle = '#7fe8ff';
      g.fillText(`Y ${d2 < 1 ? d2.toFixed(2) : d2.toFixed(1)} V/div`, 150, h - 6);
    } else {
      g.fillStyle = '#ffe27a';
      g.fillText(`CH1 ${d1 < 1 ? d1.toFixed(2) : d1.toFixed(1)} V/div`, 8, h - 6);
      g.fillStyle = '#7fe8ff';
      g.fillText(`CH2 ${d2 < 1 ? d2.toFixed(2) : d2.toFixed(1)} V/div`, 150, h - 6);
    }
    g.textAlign = 'right';
    g.fillStyle = 'rgba(190,255,220,0.85)';
    g.fillText(xy ? 'X-Y' : `时基 ${(win * 1e3).toFixed(2)} ms`, w - 8, h - 6);
    g.textBaseline = 'top';
    g.fillText(fmtHz(q.f), w - 8, 6);
    g.textAlign = 'left';
    g.fillText(q.src ? 'TRIG’D' : '自由振荡', 8, 6);
  }

  _paintGen(g, w, h) {
    const q = this.params;
    g.fillStyle = '#02060a';
    g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(111,230,255,0.3)';
    g.lineWidth = 2;
    g.strokeRect(3, 3, w - 6, h - 6);
    g.textBaseline = 'top';
    g.textAlign = 'left';
    g.font = '600 14px Bahnschrift, "Microsoft YaHei UI", sans-serif';
    g.fillStyle = 'rgba(190,225,245,0.8)';
    g.fillText('频率', 10, 10);
    g.fillText('幅度', 10, 58);
    g.textAlign = 'right';
    g.font = '700 26px Bahnschrift, Consolas, sans-serif';
    g.fillStyle = '#7dffb0';
    g.fillText(fmtHz(q.f), w - 10, 22);
    g.fillStyle = '#ffb454';
    g.fillText(`${q.U.toFixed(1)} V`, w - 10, 70);
  }

  // ------------------------------------------------------------------ 读数
  readouts() {
    const s = this.state;
    const q = this.params;
    const L = q.L * 1e-3;
    const C = q.C * 1e-6;
    const f0 = P.resonantFreq(L, C);
    const Q = P.qualityFactor(L, C, q.R);
    const Z = P.impedance(q.R, L, C, q.f);
    const bw = P.bandwidthFromSweep(s);
    const list = [
      { label: '信号源频率 f', value: q.f.toFixed(0), unit: 'Hz', tone: 'a' },
      { label: '谐振频率 f₀', value: f0.toFixed(1), unit: 'Hz', tone: 'b' },
      { label: '品质因数 Q', value: Q.toFixed(2), unit: '' },
      { label: '通频带 Δf（理论）', value: P.bandwidth(L, q.R).toFixed(1), unit: 'Hz' },
      { label: '阻抗 |Z|', value: Z.Z.toFixed(1), unit: 'Ω' },
      { label: '实测振幅比 |u_C/u₁|', value: q.src ? s[P.S.RATIO].toFixed(3) : '—', unit: '', tone: 'good' },
      { label: '实测相位差', value: q.src ? (s[P.S.PHIC] / DEG).toFixed(1) : '—', unit: '°', tone: 'good' },
      { label: '实测电流有效值', value: q.src ? sci(s[P.S.IRMS], 3) : '—', unit: 'A' },
      { label: '实测有功功率', value: q.src ? sci(s[P.S.PAVG], 3) : '—', unit: 'W' },
      { label: '实测功率因数 cosφ', value: q.src ? s[P.S.COSPHI].toFixed(3) : '—', unit: '' },
      { label: '电容电压幅值（理论）', value: P.capacitorAmplitude(q.U, q.R, L, C, q.f).toFixed(2), unit: 'V' },
    ];
    if (!q.src) list.push({ label: '实测衰减系数 α', value: s[P.S.ALPHA] > 0 ? s[P.S.ALPHA].toFixed(1) : '—', unit: '1/s', tone: 'good' });
    if (bw) list.push({ label: '通频带 Δf（扫频实测）', value: bw.df.toFixed(1), unit: 'Hz', tone: 'good' });
    return list;
  }

  series() {
    const s = this.state;
    const q = this.params;
    return {
      f_Hz: q.f,
      f0_Hz: P.resonantFreq(q.L * 1e-3, q.C * 1e-6),
      Q: P.qualityFactor(q.L * 1e-3, q.C * 1e-6, q.R),
      ratio: s[P.S.RATIO],
      phase_deg: s[P.S.PHIC] / DEG,
      P_W: s[P.S.PAVG],
      cosphi: s[P.S.COSPHI],
      alpha: s[P.S.ALPHA],
    };
  }
}

export function create(ctx) {
  return new OscilloscopeExperiment(ctx);
}
