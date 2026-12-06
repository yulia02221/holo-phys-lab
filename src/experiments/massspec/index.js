// ============================================================================
// 实验 · 质谱仪
//   离子源 → 加速电极板 → 速度选择器（维恩滤速器）→ 磁分析器（C 形铁轭）→ 探测屏
//   加速电场赋予所有离子相同动能 qU（速度 v ∝ 1/√(m/q)），选择器只放行 v = E/B_s 的离子，
//   分析磁场把离子甩成半圆轨道，落在探测屏上 2r = 2√(2mU/q)/B_a 处 —— 按质荷比分离。
// ============================================================================
import * as THREE from 'three';
import { Experiment } from '../../core/experiment.js';
import { CustomPlot, PALETTE, niceTicks } from '../../core/plotting.js';
import { VectorArrow, Trail } from '../../core/interact.js';
import { drawnTexture } from '../../core/textures.js';
import { tubeCable } from '../../core/props.js';
import { LAB } from '../../core/environment.js';
import { QE } from '../../physics/em.js';
import * as P from './physics.js';

export const meta = {
  id: 'massspec',
  name: '质谱仪',
  en: 'MASS SPECTROMETER',
  tagline: '按质荷比分离离子',
};

const G = P.GEO;
const Y = G.beamY; // 束流轴线高度
const N_ION = P.N_ION;
const C_SPEC = [0x6fe6ff, 0xffb454, 0xff6fb5]; // 三种离子的颜色（青 / 琥珀 / 品红）
const C_E = 0x7dffb0; // 电场矢量（绿）
const C_B = 0xffb454; // 磁场矢量（琥珀）
const DET_SLIT = 0.003; // 接收狭缝半宽（米）
const BALL_R = 0.0065; // 离子小球半径（米）
const SCREEN_DZ = 0.1; // 探测屏宽度（z 方向，米）
const SCREEN_W = 256;
const SCREEN_H = 1024;
const FLASH_T = 1.6; // 落点闪光持续时间（仿真秒）
const KNOB = { x: 0.405, y: 0.118, z: -0.113 }; // 励磁电源上 B_a 旋钮的位置
const BA_MIN = 0;
const BA_MAX = 0.4;
const KNOB_SWEEP = 2.2; // 旋钮可转动的最大角度（弧度，约 ±126°）
const _w = new THREE.Vector3();
const _v = new THREE.Vector3();

/** 坐标轴 + 映射（供 CustomPlot 使用）；nx 传 null 表示不画横轴刻度 */
function axesOf(plot, g, w, h, xr, yr, nx = 5, ny = 4) {
  const R = plot._axes(g, w, h, xr, yr, { xTicks: nx === null ? null : niceTicks(xr[0], xr[1], nx), yTicks: niceTicks(yr[0], yr[1], ny) });
  return {
    R,
    X: (v) => R.x0 + (R.pw * (v - xr[0])) / (xr[1] - xr[0]),
    Y: (v) => R.y0 + R.ph * (1 - (v - yr[0])) / (yr[1] - yr[0]),
  };
}

/** 高压电源面板 */
function drawHvPanel(g, w, h) {
  g.fillStyle = '#03080d';
  g.fillRect(0, 0, w, h);
  g.strokeStyle = 'rgba(111,230,255,0.35)';
  g.lineWidth = 3;
  g.strokeRect(6, 6, w - 12, h - 12);
  g.textBaseline = 'middle';
  g.fillStyle = '#6fe6ff';
  g.font = '600 30px Bahnschrift, "Microsoft YaHei UI", sans-serif';
  g.fillText('加速高压电源', 22, 40);
  g.font = '600 19px Bahnschrift, Consolas, sans-serif';
  g.fillStyle = 'rgba(190,225,245,0.7)';
  g.fillText('ION SOURCE · HV PSU', 22, 72);
  g.fillStyle = '#7dffb0';
  g.font = '600 46px Bahnschrift, Consolas, sans-serif';
  g.fillText('U  1.000 kV', 22, 128);
  g.fillStyle = '#ffb454';
  g.font = '600 22px Bahnschrift, Consolas, sans-serif';
  g.fillText('E_k = qU  ·  离子源灯丝 6.3 V', 22, 178);
  for (let i = 0; i < 16; i++) {
    g.fillStyle = i % 4 === 0 ? '#7dffb0' : 'rgba(111,230,255,0.42)';
    g.fillRect(w - 40 - i * 15, h - 42, 9, 18);
  }
}

/** 励磁电源面板 */
function drawCoilPanel(g, w, h) {
  g.fillStyle = '#03080d';
  g.fillRect(0, 0, w, h);
  g.strokeStyle = 'rgba(255,180,84,0.35)';
  g.lineWidth = 3;
  g.strokeRect(6, 6, w - 12, h - 12);
  g.textBaseline = 'middle';
  g.fillStyle = '#ffb454';
  g.font = '600 30px Bahnschrift, "Microsoft YaHei UI", sans-serif';
  g.fillText('磁分析器励磁电源', 22, 40);
  g.font = '600 19px Bahnschrift, Consolas, sans-serif';
  g.fillStyle = 'rgba(190,225,245,0.7)';
  g.fillText('ANALYZER · COIL PSU', 22, 72);
  g.fillStyle = '#6fe6ff';
  g.font = '600 46px Bahnschrift, Consolas, sans-serif';
  g.fillText('B  0.140 T', 22, 128);
  g.fillStyle = 'rgba(190,225,245,0.75)';
  g.font = '600 20px Bahnschrift, Consolas, sans-serif';
  g.fillText('r = √(2mU/q) / B', 22, 178);
}

export class MassSpecExperiment extends Experiment {
  constructor(ctx) {
    super(ctx);
    Object.assign(this, meta);
    this.physicsDt = 1 / 4000; // 固定步长 0.25 ms（仿真秒）；物理时间 = 步长 × 时间流速
    this.historyInterval = 1 / 30;
    this.sampleInterval = 1 / 60;
    this.camera = { position: [0.55, 1.72, 1.78], target: [0.02, 1.2, 0] };
    this.activePreset = 'neon'; // 默认参数即「氖同位素」
    this.p = P.makeParams();
    this.ions = [];
    this.ab = [1, 0, 0];
    this.lands = []; // 探测屏上的落点闪光（仅用于画面，不进状态）
    this._labels = [];
    this._canvasAcc = 1;
    this.tips = [
      '拖拽探测屏上的绿色接收狭缝（游标），只统计落在该位置的离子。',
      '拖拽励磁电源上的旋钮调节分析磁场 B_a：轨道半径 r = √(2mU/q)/B_a 随之改变。',
      '把"时间流速"调到 8 微秒/秒，计数累积更快；调小则能看清离子飞行的全过程。',
      '把选择器电场 E 调到 0（只留磁场）：所有离子都被偏转挡掉 —— 这就是滤速器的原理。',
      '选"碳同位素"并关掉选择器：¹²C²⁺（m/q = 6）的峰落在 ¹²C⁺（m/q = 12）峰的 √½ 处 —— 质谱仪按质荷比分离。',
      '调小"狭缝宽度"或增大"加速电压 U"，相邻同位素的峰分得更开。',
      '"质谱图"里的橙色虚线是理论峰位 2r，绿色带是接收狭缝的窗口。',
    ];
  }

  // ------------------------------------------------------------------ 参数
  defineParams() {
    const sets = P.ION_SETS;
    return [
      {
        key: 'species',
        label: '离子种类',
        type: 'select',
        options: sets.map((s, i) => ({ value: i, label: `${s.name} · ${s.ions.map((x) => x.sym).join(' / ')}` })),
        value: 0,
        group: '离子 · IONS',
        reset: true,
        hint: '切换后三种离子的丰度自动改为该种类的教学值',
        onChange: (v) => this._onSpecies(v),
      },
      { key: 'ab0', label: '丰度 ①', unit: '%', min: 0, max: 100, step: 0.1, value: sets[0].ions[0].teach, group: '离子 · IONS', reset: true, hint: '离子源中第一种离子的占比（三种自动归一化）' },
      { key: 'ab1', label: '丰度 ②', unit: '%', min: 0, max: 100, step: 0.1, value: sets[0].ions[1].teach, group: '离子 · IONS', reset: true, hint: '离子源中第二种离子的占比' },
      { key: 'ab2', label: '丰度 ③', unit: '%', min: 0, max: 100, step: 0.1, value: sets[0].ions[2].teach, group: '离子 · IONS', reset: true, hint: '离子源中第三种离子的占比' },
      { key: 'U', label: '加速电压 U', unit: 'kV', min: 0.2, max: 5, step: 0.05, value: 1, group: '加速 · ACCELERATION', reset: true, hint: '所有离子获得相同动能 qU，速度 v = √(2qU/m)' },
      { key: 'E', label: '选择器电场 E', unit: 'kV/m', min: 0, max: 40, step: 0.05, value: 4.79, group: '速度选择器 · WIEN FILTER', reset: true, hint: '与 B_s 垂直；被选速度 v = E/B_s' },
      { key: 'Bs', label: '选择器磁场 B_s', unit: 'T', min: 0, max: 0.2, step: 0.001, value: 0.05, group: '速度选择器 · WIEN FILTER', reset: true, hint: 'E = 0 时所有离子都被磁场偏转挡掉' },
      { key: 'Ba', label: '分析磁场 B_a', unit: 'T', min: BA_MIN, max: BA_MAX, step: 0.001, value: 0.14, group: '磁分析器 · ANALYZER', reset: true, hint: '轨道半径 r = √(2mU/q)/B_a' },
      { key: 'slit', label: '狭缝宽度 w', unit: 'mm', min: 0.5, max: 8, step: 0.1, value: 2, group: '磁分析器 · ANALYZER', reset: true, hint: '决定峰宽，也决定选择器的速度分辨率', onChange: () => this.layout() },
      { key: 'rdec', label: '接收狭缝位置 r_dec', unit: 'cm', min: 1, max: 20, step: 0.01, value: 14.5, group: '探测 · DETECTOR', hint: '只统计落在该位置（屏上 2r_dec 处）的离子；也可直接拖拽屏上的游标' },
      { key: 'rate', label: '时间流速', unit: 'μs/s', min: 0.2, max: 12, step: 0.1, value: 2, log: true, format: (v) => v.toFixed(1), group: '仿真 · SIMULATION', hint: '每仿真秒对应的物理时间（离子飞行时间约几微秒）' },
    ];
  }

  _set(o) {
    for (const [k, v] of Object.entries(o)) this.params[k] = v;
  }

  /** 切换离子种类：把三种丰度改成该种类的教学值 */
  _onSpecies(v) {
    const set = P.ION_SETS[Number(v)] || P.ION_SETS[0];
    this.params.ab0 = set.ions[0].teach;
    this.params.ab1 = set.ions[1].teach;
    this.params.ab2 = set.ions[2].teach;
    this.ctx.ui?.refreshParams?.();
  }

  definePresets() {
    return [
      {
        id: 'neon',
        name: '氖同位素',
        desc: '经典质谱：屏上出现 ²⁰Ne⁺、²¹Ne⁺、²²Ne⁺ 三个峰。三种同位素速度只差 2.4%，落在选择器的通带内（±5.8%），因此都能进入分析器；峰距 2r₂₁ − 2r₂₀ ≈ 0.72 cm，远大于 2 mm 的狭缝宽度。（丰度为教学用值 68 : 14 : 18，点"设为天然丰度"可改成真实的 90.48 : 0.27 : 9.25。）',
        apply: (e) => e._set({ species: 0, ab0: 68, ab1: 14, ab2: 18, U: 1, E: 4.79, Bs: 0.05, Ba: 0.14, slit: 2, rate: 2, rdec: 14.5 }),
      },
      {
        id: 'hydrogen',
        name: '氢离子',
        desc: 'H⁺、H₂⁺、H₃⁺ 质量相差 2 倍和 3 倍，轨道半径按 √1 : √2 : √3 排列 —— 关闭速度选择器（E = 0、B_s = 0）让三种离子全部进入分析器，屏上出现三个相距很远的峰。',
        apply: (e) => e._set({ species: 1, ab0: 55, ab1: 28, ab2: 17, U: 0.6, E: 0, Bs: 0, Ba: 0.035, slit: 2, rate: 2, rdec: 10.1 }),
      },
      {
        id: 'carbon',
        name: '碳同位素',
        desc: '选择器调谐到 ¹²C⁺ 与 ¹³C⁺ 的平均速度：两者速度只差 4%，都落在通带内，屏上出现两个峰；而 ¹²C²⁺（m/q = 6）速度高 44%，被选择器挡掉 —— 质谱仪按质荷比分离，关掉选择器才能看到它的峰。',
        apply: (e) => e._set({ species: 2, ab0: 58, ab1: 26, ab2: 16, U: 1, E: 6.22, Bs: 0.05, Ba: 0.105, slit: 3.5, rate: 2, rdec: 15 }),
      },
      {
        id: 'lithium',
        name: '关闭速度选择器',
        desc: '锂的两种同位素 ⁶Li⁺、⁷Li⁺ 加上 ⁷Li²⁺：关掉选择器后全部进入分析器，屏上出现三个峰（m/q = 6、7、3.5）。与"碳同位素"预设对比，可以看出选择器挡住了哪些离子。',
        apply: (e) => e._set({ species: 3, ab0: 40, ab1: 44, ab2: 16, U: 1, E: 0, Bs: 0, Ba: 0.07, slit: 2, rate: 2, rdec: 12.2 }),
      },
      {
        id: 'hires',
        name: '高分辨',
        desc: '把加速电压提高到 2 kV（r ∝ √U，峰距随之增大）并把狭缝收窄到 1 mm：氖的三个峰被彻底分开，相邻峰距约为狭缝宽度的 18 倍。',
        apply: (e) => e._set({ species: 0, ab0: 68, ab1: 14, ab2: 18, U: 2, E: 6.78, Bs: 0.05, Ba: 0.16, slit: 1, rate: 2, rdec: 18 }),
      },
      {
        id: 'selector',
        name: '只放行 H⁺',
        desc: '选择器调谐到 H⁺ 的速度：H₂⁺、H₃⁺ 的速度低 29% 和 42%，在选择器里被偏转撞上挡板，屏上只剩 H⁺ 一个峰 —— 速度选择器的筛选作用一目了然。',
        apply: (e) => e._set({ species: 1, ab0: 55, ab1: 28, ab2: 17, U: 0.6, E: 16.9, Bs: 0.05, Ba: 0.035, slit: 2, rate: 2, rdec: 10.1 }),
      },
    ];
  }

  defineActions() {
    return [
      { id: 'natural', label: '设为天然丰度', hint: '把三种离子的丰度改成天然同位素丰度（²¹Ne 只有 0.27%，峰会很弱）', run: (e) => e.useNaturalAbundance() },
      { id: 'align', label: '狭缝对准最强峰', primary: true, hint: '把接收狭缝移到当前计数最多的峰上', run: (e) => e.alignSlit() },
      { id: 'clear', label: '清空计数', hint: '清除探测屏上的计数直方图与轨迹', run: (e) => e.clearCounts() },
    ];
  }

  defineTasks() {
    return [
      {
        id: 'neon',
        title: '分离氖同位素',
        prompt: '选择"氖同位素"，让屏上出现三个可分辨的峰（相邻峰距大于 2 倍狭缝宽度）。',
        hint: '用"氖同位素"预设即可。若峰挤在一起，可增大加速电压 U（r ∝ √U）或调小狭缝宽度 w。',
        explain: '三种氖离子获得相同动能 qU，但质量不同 → 速度 v ∝ 1/√m → 轨道半径 r ∝ √m。²⁰Ne⁺、²¹Ne⁺、²²Ne⁺ 的峰位 2r 之比为 √20 : √21 : √22，相邻峰距约 0.7 cm，而峰宽只有狭缝宽度 2 mm，因此三个峰清晰可辨。',
        check: (e) => e._taskNeon(),
      },
      {
        id: 'sqrtm',
        title: '验证 r ∝ √m',
        prompt: '让三种离子都到达探测屏（计数 ≥ 8），验证它们的轨道半径之比与 √m 之比偏差小于 2%。',
        hint: '氖或氢都可以（三种离子必须带相同电荷）。选择器会挡住速度偏离 E/B_s 的离子，必要时把 E、B_s 调到 0。',
        explain: 'r = √(2mU/q)/B_a：相同 U、相同 q 时 r ∝ √m。用屏上实测的峰位 2r 作比值，与 √(m₂/m₁) 比较，偏差来自狭缝宽度带来的峰位偏移（≤ w/2）。',
        check: (e) => e._taskSqrtM(),
      },
      {
        id: 'selector',
        title: '速度选择',
        prompt: '调节 E 与 B_s，使 E/B_s 等于某一种离子的速度（误差 < 2%），并让只有这一种离子到达探测屏（其余被挡板挡掉）。',
        hint: '氖的三种同位素速度只差 2.4%，落在选择器通带内；换用"氢离子"（速度相差 30%）就能看出筛选作用。',
        explain: '速度选择器里 E ⊥ B，只有 v = E/B_s 的离子受力为零、直线穿过；其余离子被偏转，撞上出口狭缝的挡板。通带的相对半宽约为 w√(2mU/q)/(B_s·L_eff²) —— 狭缝越窄、选择器越长、磁场越强，选择性越好。把 E 调到 0 后所有离子都会被磁场偏转挡掉。',
        check: (e) => e._taskSelector(),
      },
      {
        id: 'unknown',
        title: '未知样品',
        prompt: '把接收狭缝拖到某个峰上（计数 ≥ 6），由轨道半径反推质荷比 m/q，与真实值相差小于 1%。',
        hint: '拖拽探测屏上的绿色游标，或点"狭缝对准最强峰"。反推公式 m/q = r²B_a²/(2U)。',
        explain: '质谱仪之所以能"称量"原子，是因为轨道半径、加速电压与磁场三者满足 r = √(2mU/q)/B_a。测出 r（屏上峰位的一半）、已知 U 与 B_a，即可算出 m/q = r²B_a²/(2U)。这就是质谱分析的基本原理。',
        check: (e) => e._taskUnknown(),
      },
      {
        id: 'hires',
        title: '提高分辨率',
        prompt: '调节参数，使相邻两个峰的间距大于 4 倍狭缝宽度（峰完全分开）。',
        hint: '增大加速电压 U 让轨道半径变大（峰距 ∝ √U），或调小狭缝宽度 w。注意：增大分析磁场 B_a 会让半径变小、峰距缩小。',
        explain: '峰的宽度由狭缝决定，峰的间距由轨道半径差决定。Δ(2r) = 2r(√(m₂/m₁) − 1)：r 越大、m₂/m₁ 越接近 1，峰越难分开。分辨率 R = m/Δm ≈ r/(2Δr)，要提高分辨率就得增大 r 或减小缝宽。',
        check: (e) => e._taskHires(),
      },
    ];
  }

  defineKnowledge() {
    return [
      {
        title: '加速电场：相同动能，不同速度',
        html: `离子在加速电极板间被电压 U 加速，电场力做功 <b>W = qU</b> 全部变成动能：
        <div class="formula">qU = ½mv²　→　v = √(2qU/m)</div>
        关键在于：<b>所有离子获得相同的动能 qU</b>，但质量不同，所以速度不同 —— v ∝ 1/√(m/q)。例如 1 kV 加速下 ²⁰Ne⁺ 约 98 km/s，²²Ne⁺ 只有 94 km/s，¹²C²⁺（带两个电荷）则比 ¹²C⁺ 快 √2 倍。`,
      },
      {
        title: '速度选择器（维恩滤速器）',
        html: `选择器内同时存在相互垂直的匀强电场 E 与磁场 B_s。离子沿束流方向运动时，电场力 qE 与洛伦兹力 qvB_s 方向相反：
        <div class="formula">qE = qvB_s　→　v = E / B_s</div>
        只有速度恰为 <b>E/B_s</b> 的离子受力为零、直线穿过；其余离子被偏转，撞上出口狭缝的挡板。通带的相对半宽约为
        <div class="formula">Δv/v ≈ w·√(2mU/q) / (B_s·L_eff²)</div>
        狭缝越窄、选择器越长、磁场越强，选择性越好。把电场调到 0（只留磁场）时，所有离子都会被偏转挡掉。`,
      },
      {
        title: '磁分析器：半圆轨道',
        html: `进入分析磁场 B_a 后，洛伦兹力始终垂直于速度，只改变方向、不做功，充当向心力：
        <div class="formula">qvB_a = mv²/r　→　r = mv/(qB_a) = √(2mU/q) / B_a</div>
        轨道是半径 r 的<b>半圆</b>，偏转 180° 后落在探测屏上，屏上峰位为
        <div class="formula">d = 2r = 2√(2mU/q)/B_a　∝　√(m/q)</div>
        所以质谱仪是按<b>质荷比 m/q</b> 分离离子的：¹²C²⁺（m/q = 6）与质量 6 的单电荷离子落在同一位置。`,
      },
      {
        title: '质谱图与分辨率',
        html: `屏上每个峰对应一种 m/q。相邻两峰的间距为 Δ(2r) = 2r(√(m₂/m₁) − 1)，峰宽则由狭缝宽度 w 决定。分辨率定义为
        <div class="formula">R = m/Δm ≈ r/(2Δr)</div>
        （由 r ∝ √m 可得 Δm/m = 2Δr/r）。要分开两个相近的峰，需要 Δ(2r) &gt; 2w —— 增大加速电压（r ∝ √U）让峰距变大，或收窄狭缝，都能提高分辨率；<b>增大分析磁场只会让半径变小、峰挤得更近</b>。`,
      },
      {
        title: '由轨道半径反推质量',
        html: `把 r = √(2mU/q)/B_a 反解，就得到质谱仪"称量"原子的公式：
        <div class="formula">m/q = r²B_a² / (2U)</div>
        只要测出屏上的峰位 2r（接收狭缝对准该峰时的读数），再已知加速电压 U 与分析磁场 B_a，就能算出这种离子的质荷比。真实的质谱仪正是这样把未知样品与已知标准样品比对，从而鉴定元素与同位素。`,
      },
      {
        title: '数值模拟方法',
        html: `离子在中平面内的运动用 <b>Boris 算法</b>积分（带电粒子模拟的工业标准）：纯磁场下它对速度做严格旋转，<b>速率（动能）守恒到舍入误差</b>。本实验固定步长 0.25 ms（仿真秒），每步对应的物理时间为
        <div class="formula">Δt_phys = h × 时间流速</div>
        默认时间流速 2 μs/s，即每仿真秒推进 2 微秒物理时间；离子飞完整个装置约需 9 微秒，相当于 4.5 仿真秒。步长固定 → 结果可复现；调快时间流速只增加每帧步数，不改变精度。`,
      },
    ];
  }

  defineExtensions() {
    return [
      { q: '为什么 ¹²C²⁺ 的峰不在 ¹²C⁺ 旁边，而是出现在质量 6 的位置？', a: '质谱仪按质荷比 m/q 分离。¹²C²⁺ 带两个电荷，m/q = 12/2 = 6，所以它与质量 6 的单电荷离子落在同一位置（2r ∝ √6）。它获得的动能是 2eU，速度是 ¹²C⁺ 的 √2 倍 —— 开启速度选择器时它会被挡掉，关掉选择器才能看到它的峰。' },
      { q: '加速电压加倍，屏上的峰会发生什么变化？', a: 'r ∝ √U，所以轨道半径变为原来的 √2 倍，峰位 2r 也变为 √2 倍，相邻峰距同样放大 √2 倍（峰更容易分开），但离子速度也变为 √2 倍，飞行时间缩短为 1/√2。分辨率 R = m/Δm 由同位素本身决定，不随 U 改变。' },
      { q: '把分析磁场 B_a 调大，为什么峰反而挤在一起？', a: 'r = √(2mU/q)/B_a 与 B_a 成反比。B_a 增大 → 所有轨道半径同比例缩小 → 相邻峰距也同比例缩小，而峰宽（狭缝宽度）不变，所以分辨能力下降。想把峰分开应该增大 U 或减小 B_a。' },
      { q: '为什么真实质谱仪里的峰会有宽度，而不是一条线？', a: '真实离子源的能量与方向都有分散，狭缝也有有限宽度，离子通过分析器时轨道半径略有差异，落在屏上就形成有宽度的峰。本实验用"狭缝宽度"参数模拟这一效应：峰宽 ≈ w，峰高正比于该种离子的丰度。' },
      { q: '速度选择器能不能完全代替磁分析器？', a: '不能。选择器只能按速度筛选，而速度 v = √(2qU/m) 与 √(m/q) 有关：相同电荷、相同加速电压时，速度与质量的平方根成反比，所以它能区分质量差别大的离子（如 H⁺ 与 H₃⁺），却分不开质量相近的同位素（如 ²⁰Ne⁺ 与 ²²Ne⁺）。磁分析器按 √(m/q) 分离，分辨能力更高，两者配合才能得到干净的质谱。' },
      { q: '为什么离子的飞行时间这么短（微秒量级）？', a: '1 kV 加速的氖离子速度约 10⁵ m/s，装置长度不到 1 m，飞完全程只需几微秒；半圆段的飞行时间为 t = πm/(qB_a)，对 ²⁰Ne⁺ 在 0.14 T 下约 4.7 μs。所以仿真必须把时间放慢百万倍才能看清 —— 这就是"时间流速"参数的作用。' },
    ];
  }

  defineGraphs() {
    this.plotSpectrum = new CustomPlot({
      title: '探测屏计数分布（质谱图）',
      xLabel: '落点 2r (cm)',
      yLabel: '计数',
      height: 176,
      legend: [
        { label: '计数', color: PALETTE.cyan },
        { label: '理论峰位 2r', color: PALETTE.amber },
        { label: '接收狭缝', color: PALETTE.green },
      ],
      draw: (g, w, h) => this._drawSpectrum(g, w, h),
    });
    this.plotRadius = new CustomPlot({
      title: '轨道半径 vs 质荷比',
      xLabel: 'm/q (u/e)',
      yLabel: 'r (cm)',
      height: 168,
      legend: [
        { label: 'r = √(2mU/q)/B_a', color: PALETTE.white },
        { label: '当前离子', color: PALETTE.cyan },
        { label: '屏上实测', color: PALETTE.green },
      ],
      draw: (g, w, h) => this._drawRadius(g, w, h),
    });
    this.plotVelocity = new CustomPlot({
      title: '离子速度 vs 质荷比（含选择器通带）',
      xLabel: 'm/q (u/e)',
      yLabel: 'v (km/s)',
      height: 168,
      legend: [
        { label: 'v = √(2qU/m)', color: PALETTE.white },
        { label: '选择器通带', color: PALETTE.amber },
        { label: '当前离子', color: PALETTE.cyan },
      ],
      draw: (g, w, h) => this._drawVelocity(g, w, h),
    });
    this.plotAbundance = new CustomPlot({
      title: '各同位素丰度：设定 vs 探测计数占比',
      yLabel: '%',
      height: 164,
      legend: [
        { label: '设定丰度', color: PALETTE.cyan },
        { label: '探测计数占比', color: PALETTE.amber },
      ],
      draw: (g, w, h) => this._drawAbundance(g, w, h),
    });
    return [this.plotSpectrum, this.plotRadius, this.plotVelocity, this.plotAbundance];
  }

  // ------------------------------------------------------------------ 场景
  _mesh(geo, material, cast = true, receive = true) {
    const m = new THREE.Mesh(geo, material);
    m.castShadow = cast;
    m.receiveShadow = receive;
    this.root.add(m);
    return m;
  }

  /** 带中心孔的圆盘（轴线沿 x 方向） */
  _washer(rIn, rOut, h, material, seg = 48) {
    const pts = [
      new THREE.Vector2(rIn, -h / 2),
      new THREE.Vector2(rOut, -h / 2),
      new THREE.Vector2(rOut, h / 2),
      new THREE.Vector2(rIn, h / 2),
      new THREE.Vector2(rIn, -h / 2),
    ];
    return this._mesh(new THREE.LatheGeometry(pts, seg).rotateZ(Math.PI / 2), material);
  }

  build() {
    const { mat } = this.ctx;
    const g = G;
    // 绝缘瓷件用偏暗的米灰色，避免在主光下过曝泛白
    const ceramic = mat.std({ color: 0x8c897f, metalness: 0, roughness: 0.55 });
    this.allocState(P.N_STATE);
    const PLATE_T = 0.022; // 底板厚度
    const XC0 = -0.42;
    const XC1 = g.xAna + g.wAna + 0.02; // 腔体左右边界
    const YC0 = 0.042; // 腔体内底面
    const YC1 = Y + g.yWall + 0.015; // 腔体内顶面
    const ZC = 0.06; // 腔体半厚

    // —— 仪器底板 ——
    const plate = this._mesh(new THREE.BoxGeometry(1.08, PLATE_T, 0.54), mat.blackAnodized);
    plate.position.set(0, PLATE_T / 2, -0.03);
    const boltGeo = new THREE.CylinderGeometry(0.008, 0.008, 0.006, 6);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const b = this._mesh(boltGeo, mat.chrome);
      b.position.set(sx * 0.5, PLATE_T + 0.003, -0.03 + sz * 0.23);
    }

    // —— 真空腔体：金属边框 + 前后低反射玻璃 ——
    const frameMat = mat.darkMetal;
    const top = this._mesh(new THREE.BoxGeometry(XC1 - XC0 + 0.04, 0.02, ZC * 2), frameMat);
    top.position.set((XC0 + XC1) / 2, YC1 + 0.01, 0);
    const bottom = this._mesh(new THREE.BoxGeometry(XC1 - XC0 + 0.04, YC0 - PLATE_T, ZC * 2), frameMat);
    bottom.position.set((XC0 + XC1) / 2, (YC0 + PLATE_T) / 2, 0);
    const left = this._mesh(new THREE.BoxGeometry(0.02, YC1 - YC0, ZC * 2), frameMat);
    left.position.set(XC0 - 0.01, (YC0 + YC1) / 2, 0);
    const right = this._mesh(new THREE.BoxGeometry(0.02, YC1 - YC0, ZC * 2), frameMat);
    right.position.set(XC1 + 0.01, (YC0 + YC1) / 2, 0);
    const glass = mat.glass.clone();
    glass.userData.shared = false;
    glass.opacity = 0.07;
    glass.envMapIntensity = 0.55;
    glass.side = THREE.FrontSide;
    const glassGeo = new THREE.PlaneGeometry(XC1 - XC0, YC1 - YC0);
    const front = this._mesh(glassGeo, glass, false, false);
    front.position.set((XC0 + XC1) / 2, (YC0 + YC1) / 2, ZC - 0.002);
    const back = this._mesh(glassGeo, glass, false, false);
    back.position.set((XC0 + XC1) / 2, (YC0 + YC1) / 2, -ZC + 0.002);
    back.rotation.y = Math.PI;
    // 边框上的紧固螺栓与观察窗压框
    for (let k = 0; k < 7; k++) {
      const x = XC0 + 0.06 + (k * (XC1 - XC0 - 0.12)) / 6;
      const b1 = this._mesh(boltGeo, mat.chrome);
      b1.position.set(x, YC1 + 0.021, ZC - 0.02);
      const b2 = this._mesh(boltGeo, mat.chrome);
      b2.position.set(x, YC1 + 0.021, -ZC + 0.02);
    }

    // —— 离子源：小腔体 + 灯丝发光 + 引出孔 ——
    const srcX = g.xEmit - 0.075;
    const srcBody = this._mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.13, 40).rotateZ(Math.PI / 2), mat.std({ color: 0x8a9098, metalness: 1, roughness: 0.58 }));
    srcBody.position.set(srcX, Y, 0);
    const srcCap = this._mesh(new THREE.CylinderGeometry(0.046, 0.046, 0.018, 40).rotateZ(Math.PI / 2), mat.darkMetal);
    srcCap.position.set(srcX - 0.072, Y, 0);
    const srcNozzle = this._mesh(new THREE.CylinderGeometry(0.02, 0.036, 0.03, 32).rotateZ(-Math.PI / 2), mat.darkMetal);
    srcNozzle.position.set(g.xEmit - 0.012, Y, 0);
    const srcRing = this._mesh(new THREE.TorusGeometry(0.021, 0.003, 10, 40).rotateY(Math.PI / 2), mat.brass);
    srcRing.position.set(g.xEmit + 0.003, Y, 0);
    for (const dx of [-0.03, 0.03]) {
      const ins = this._mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.01, 40).rotateZ(Math.PI / 2), ceramic);
      ins.position.set(srcX + dx, Y, 0);
    }
    // 灯丝（离子源的焦点，亮度可略高）
    this.filament = this._mesh(new THREE.SphereGeometry(0.0065, 16, 12), mat.glow(0xffe2b0, 1.9), false, false);
    this.filament.position.set(g.xEmit + 0.006, Y, 0);
    const filRing = this._mesh(new THREE.TorusGeometry(0.016, 0.0022, 8, 36).rotateY(Math.PI / 2), mat.glow(0xffb454, 1.2), false, false);
    filRing.position.set(srcX - 0.083, Y, 0);
    // 离子源支架
    const srcPost = this._mesh(new THREE.CylinderGeometry(0.012, 0.012, Y - 0.04 - PLATE_T, 24), mat.steel);
    srcPost.position.set(srcX, (PLATE_T + Y - 0.04) / 2, 0);
    const srcClamp = this._mesh(new THREE.BoxGeometry(0.06, 0.014, 0.05), mat.darkMetal);
    srcClamp.position.set(srcX, Y - 0.046, 0);
    const srcFoot = this._mesh(new THREE.CylinderGeometry(0.026, 0.03, 0.014, 28), mat.darkMetal);
    srcFoot.position.set(srcX, PLATE_T + 0.007, 0);
    // 进气接头
    const gasFit = this._mesh(new THREE.CylinderGeometry(0.007, 0.007, 0.05, 16), mat.brass);
    gasFit.position.set(srcX, Y + 0.062, 0);
    const gasNut = this._mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.012, 6), mat.brass);
    gasNut.position.set(srcX, Y + 0.085, 0);

    // —— 加速电极板对：两片带孔金属板 ——
    for (const [x, m] of [
      [g.xAcc1, mat.brass],
      [g.xAcc2, mat.brass],
    ]) {
      const w = this._washer(0.0065, 0.044, 0.004, m);
      w.position.set(x, Y, 0);
      const ring = this._mesh(new THREE.TorusGeometry(0.0075, 0.0012, 8, 28).rotateY(Math.PI / 2), mat.glowCyan, false, false);
      ring.position.set(x, Y, 0);
    }
    for (const sz of [-1, 1]) {
      const rod = this._mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.1, 14).rotateZ(Math.PI / 2), ceramic);
      rod.position.set((g.xAcc1 + g.xAcc2) / 2, Y, sz * 0.038);
    }
    // 高压引出：穿过腔体顶框的绝缘子与接线柱
    const hvRod = this._mesh(new THREE.CylinderGeometry(0.0035, 0.0035, 0.1, 14), mat.brass);
    hvRod.position.set(g.xAcc2, Y + 0.09, 0);
    const hvIns = this._mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.04, 24), ceramic);
    hvIns.position.set(g.xAcc2, YC1 + 0.012, 0);
    const hvPost = this._mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.016, 20), mat.brass);
    hvPost.position.set(g.xAcc2, YC1 + 0.04, 0);
    const hvCap = this._mesh(new THREE.SphereGeometry(0.008, 16, 12), mat.gold);
    hvCap.position.set(g.xAcc2, YC1 + 0.05, 0);
    const gndStrap = this._mesh(new THREE.BoxGeometry(0.004, 0.06, 0.012), mat.brass);
    gndStrap.position.set(g.xAcc1, YC1 - 0.03, 0.04);

    // —— 速度选择器：上下平行极板 + 两侧小型磁极 ——
    const selX = (g.xSel0 + g.xSel1) / 2;
    for (const sy of [-1, 1]) {
      const pl = this._mesh(new THREE.BoxGeometry(P.SEL_L, 0.004, 0.07), mat.copper);
      pl.position.set(selX, Y + sy * 0.021, 0);
    }
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const so = this._mesh(new THREE.CylinderGeometry(0.005, 0.005, 0.042, 14), ceramic);
      so.position.set(selX + sx * (P.SEL_L / 2 - 0.006), Y, sz * 0.03);
    }
    for (const sz of [-1, 1]) {
      const pole = this._mesh(new THREE.BoxGeometry(P.SEL_L, 0.05, 0.012), mat.darkMetal);
      pole.position.set(selX, Y, sz * 0.043);
      const coil = this._mesh(new THREE.BoxGeometry(P.SEL_L + 0.006, 0.03, 0.008), mat.copper);
      coil.position.set(selX, Y, sz * 0.053);
      const lug = this._mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.012, 12), mat.brass);
      lug.position.set(selX, Y + 0.02, sz * 0.053);
    }
    const selPost = this._mesh(new THREE.CylinderGeometry(0.01, 0.01, Y - 0.03 - PLATE_T, 20), mat.steel);
    selPost.position.set(selX, (PLATE_T + Y - 0.03) / 2, -0.05);
    const selFoot = this._mesh(new THREE.CylinderGeometry(0.022, 0.026, 0.012, 24), mat.darkMetal);
    selFoot.position.set(selX, PLATE_T + 0.006, -0.05);

    // —— 出口狭缝（挡板）：缝宽由「狭缝宽度」参数决定 ——
    this.jaws = [1, -1].map((sgn) => {
      const j = this._mesh(new THREE.BoxGeometry(0.004, 1, 0.06), mat.darkMetal);
      j.userData.sgn = sgn;
      return j;
    });
    for (const sz of [-1, 1]) {
      const rail = this._mesh(new THREE.BoxGeometry(0.006, g.yWall * 2 + 0.01, 0.008), mat.steel);
      rail.position.set(g.xSlit, Y, sz * 0.034);
    }

    // —— 磁分析器：C 形铁轭（后极板实心、前极板带观察窗）+ 线圈 ——
    const ax0 = g.xAna - 0.015;
    const ax1 = 0.43; // 极板右端接到铁轭
    const poleW = ax1 - ax0;
    const poleX = (ax0 + ax1) / 2;
    const yLow = Y - g.hAna;
    const yHigh = Y + g.yWall;
    const backPole = this._mesh(new THREE.BoxGeometry(poleW, yHigh - yLow + 0.03, 0.04), mat.darkMetal);
    backPole.position.set(poleX, (yLow + yHigh) / 2, -ZC - 0.02);
    const fTop = this._mesh(new THREE.BoxGeometry(poleW, 0.03, 0.04), mat.darkMetal);
    fTop.position.set(poleX, yHigh + 0.015, ZC + 0.02);
    const fBot = this._mesh(new THREE.BoxGeometry(poleW, yLow - PLATE_T, 0.04), mat.darkMetal);
    fBot.position.set(poleX, (yLow + PLATE_T) / 2, ZC + 0.02);
    const fLeft = this._mesh(new THREE.BoxGeometry(0.03, Y - 0.035 - yLow, 0.04), mat.darkMetal);
    fLeft.position.set(g.xAna - 0.015, (yLow + Y - 0.035) / 2, ZC + 0.02);
    const fRight = this._mesh(new THREE.BoxGeometry(ax1 - (g.xAna + g.wAna), yHigh - yLow, 0.04), mat.darkMetal);
    fRight.position.set((ax1 + g.xAna + g.wAna) / 2, (yLow + yHigh) / 2, ZC + 0.02);
    const spineX = 0.425;
    const spine = this._mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.5, 32), mat.darkMetal);
    spine.position.set(spineX, 0.275, 0);
    for (const dy of [-0.115, 0.115]) {
      const coil = this._mesh(new THREE.CylinderGeometry(0.058, 0.058, 0.17, 40), mat.copper);
      coil.position.set(spineX, 0.275 + dy, 0);
      for (const e of [-1, 1]) {
        const band = this._mesh(new THREE.TorusGeometry(0.058, 0.004, 8, 48).rotateX(Math.PI / 2), mat.brass);
        band.position.set(spineX, 0.275 + dy + e * 0.085, 0);
      }
    }
    const yokeFoot = this._mesh(new THREE.BoxGeometry(0.13, 0.026, 0.24), mat.darkMetal);
    yokeFoot.position.set(spineX, PLATE_T + 0.013, 0);
    const lugA = this._mesh(new THREE.BoxGeometry(0.02, 0.014, 0.02), mat.brass);
    lugA.position.set(spineX, 0.5, -0.05);
    const lugB = this._mesh(new THREE.BoxGeometry(0.02, 0.014, 0.02), mat.brass);
    lugB.position.set(spineX, 0.5, 0.05);

    // —— 探测屏：荧光屏 + 接收狭缝（游标）——
    const detY = Y - (g.detGap + g.lDet) / 2;
    const detH = g.lDet - g.detGap;
    const detBack = this._mesh(new THREE.BoxGeometry(0.008, detH + 0.02, SCREEN_DZ + 0.012), mat.plasticBlack);
    detBack.position.set(g.xAna - 0.004, detY, 0);
    this.screenTex = drawnTexture((gc, w, h) => this._drawScreen(gc, w, h), { w: SCREEN_W, h: SCREEN_H });
    this.screenCanvas = this.screenTex.image;
    const screenMat = new THREE.MeshBasicMaterial({ map: this.screenTex, color: new THREE.Color(1.25, 1.25, 1.25) });
    const screen = this._mesh(new THREE.PlaneGeometry(SCREEN_DZ, detH).rotateY(Math.PI / 2), screenMat, false, false);
    screen.position.set(g.xAna + 0.0006, detY, 0);
    for (const sy of [-1, 1]) {
      const bar = this._mesh(new THREE.BoxGeometry(0.005, 0.006, SCREEN_DZ + 0.014), mat.brass);
      bar.position.set(g.xAna + 0.001, detY + sy * (detH / 2 + 0.003), 0);
    }
    for (const sz of [-1, 1]) {
      const bar = this._mesh(new THREE.BoxGeometry(0.005, detH + 0.012, 0.006), mat.brass);
      bar.position.set(g.xAna + 0.001, detY, sz * (SCREEN_DZ / 2 + 0.004));
    }
    const detFoot = this._mesh(new THREE.BoxGeometry(0.02, 0.014, SCREEN_DZ + 0.012), mat.darkMetal);
    detFoot.position.set(g.xAna - 0.004, YC0 + 0.007, 0);
    // 接收狭缝游标：两道发光条 + 黄铜滑块
    this.cursor = new THREE.Group();
    this.root.add(this.cursor);
    const curMat = mat.glow(0x7dffb0, 1.7);
    this.cursorBars = [-1, 1].map((sy) => {
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.003, 0.0022, SCREEN_DZ + 0.006), curMat);
      b.position.set(0, sy * DET_SLIT, 0);
      this.cursor.add(b);
      return b;
    });
    const curBlock = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.02, 0.014), mat.brass);
    curBlock.position.set(0.002, 0, SCREEN_DZ / 2 + 0.018);
    curBlock.castShadow = true;
    this.cursor.add(curBlock);
    const curKnob = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.012, 16).rotateZ(Math.PI / 2), mat.chrome);
    curKnob.position.set(0.014, 0, SCREEN_DZ / 2 + 0.018);
    this.cursor.add(curKnob);
    const hitMat = new THREE.MeshBasicMaterial({ visible: false });
    this.cursorHit = new THREE.Mesh(new THREE.SphereGeometry(0.04, 12, 8), hitMat);
    this.cursor.add(this.cursorHit);
    this.cursorHit.position.set(0.01, 0, 0.03);

    // —— 高压电源机箱 ——
    const psuX = -0.33;
    const psuZ = -0.21;
    const psu = this._mesh(new THREE.BoxGeometry(0.34, 0.17, 0.18), mat.plasticBlack);
    psu.position.set(psuX, PLATE_T + 0.085, psuZ);
    const psuTop = this._mesh(new THREE.BoxGeometry(0.3, 0.006, 0.14), mat.aluminum);
    psuTop.position.set(psuX, PLATE_T + 0.173, psuZ);
    const hvTex = drawnTexture(drawHvPanel, { w: 512, h: 256 });
    const hvPanel = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.1), new THREE.MeshBasicMaterial({ map: hvTex, color: new THREE.Color(1.4, 1.4, 1.4) }));
    hvPanel.position.set(psuX - 0.045, PLATE_T + 0.1, psuZ + 0.0905);
    this.root.add(hvPanel);
    for (const dy of [0.045, -0.01]) {
      const knob = this._mesh(new THREE.CylinderGeometry(0.011, 0.013, 0.014, 20).rotateX(Math.PI / 2), mat.steel);
      knob.position.set(psuX + 0.11, PLATE_T + 0.1 + dy, psuZ + 0.095);
    }
    for (const dx of [0.09, 0.13]) {
      const post = this._mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.016, 16).rotateX(Math.PI / 2), mat.brass);
      post.position.set(psuX + dx, PLATE_T + 0.04, psuZ + 0.096);
    }

    // —— 励磁电源机箱（面板上的旋钮可拖拽，用于调节 B_a）——
    const csuX = 0.33;
    const csu = this._mesh(new THREE.BoxGeometry(0.34, 0.17, 0.18), mat.plasticBlack);
    csu.position.set(csuX, PLATE_T + 0.085, psuZ);
    const csuTop = this._mesh(new THREE.BoxGeometry(0.3, 0.006, 0.14), mat.aluminum);
    csuTop.position.set(csuX, PLATE_T + 0.173, psuZ);
    const coilTex = drawnTexture(drawCoilPanel, { w: 512, h: 256 });
    const coilPanel = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.1), new THREE.MeshBasicMaterial({ map: coilTex, color: new THREE.Color(1.4, 1.4, 1.4) }));
    coilPanel.position.set(csuX - 0.045, PLATE_T + 0.1, psuZ + 0.0905);
    this.root.add(coilPanel);
    // B_a 旋钮（带指针刻线）
    this.knobBa = new THREE.Group();
    this.knobBa.position.set(KNOB.x, KNOB.y, KNOB.z);
    this.root.add(this.knobBa);
    const knobBody = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.016, 0.016, 28).rotateX(Math.PI / 2), mat.steel);
    knobBody.castShadow = true;
    this.knobBa.add(knobBody);
    const knobMark = new THREE.Mesh(new THREE.BoxGeometry(0.0022, 0.011, 0.002), mat.glow(0xffb454, 1.8));
    knobMark.position.set(0, 0.008, 0.0085);
    this.knobBa.add(knobMark);
    const knobRing = this._mesh(new THREE.TorusGeometry(0.02, 0.0012, 8, 40), mat.glow(0xffb454, 1.2), false, false);
    knobRing.position.set(KNOB.x, KNOB.y, KNOB.z + 0.001);
    for (const dx of [0.09, 0.13]) {
      const post = this._mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.016, 16).rotateX(Math.PI / 2), mat.brass);
      post.position.set(csuX + dx, PLATE_T + 0.04, psuZ + 0.096);
    }
    this.knobHit = new THREE.Mesh(new THREE.SphereGeometry(0.032, 12, 8), hitMat);
    this.knobHit.position.set(KNOB.x, KNOB.y, KNOB.z + 0.01);
    this.root.add(this.knobHit);

    // —— 真空泵与抽气管 ——
    const pumpX = 0.0;
    const pumpZ = -0.2;
    const pump = this._mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.12, 40), mat.darkMetal);
    pump.position.set(pumpX, PLATE_T + 0.06, pumpZ);
    const pumpHead = this._mesh(new THREE.CylinderGeometry(0.034, 0.055, 0.035, 40), mat.steel);
    pumpHead.position.set(pumpX, PLATE_T + 0.1375, pumpZ);
    const pumpFlange = this._mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.022, 28), mat.chrome);
    pumpFlange.position.set(pumpX, PLATE_T + 0.165, pumpZ);
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      const fin = this._mesh(new THREE.BoxGeometry(0.01, 0.09, 0.024), mat.aluminum);
      fin.position.set(pumpX + 0.061 * Math.cos(a), PLATE_T + 0.06, pumpZ + 0.061 * Math.sin(a));
      fin.rotation.y = -a + Math.PI / 2;
    }
    this.root.add(
      tubeCable(
        [
          [pumpX, PLATE_T + 0.176, pumpZ],
          [pumpX, PLATE_T + 0.215, pumpZ * 0.82],
          [pumpX, 0.2, -0.11],
          [pumpX, 0.185, -ZC - 0.012],
        ],
        0.01,
        mat.steel,
        { segments: 40, radial: 12 }
      )
    );
    const port = this._mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.022, 24).rotateX(Math.PI / 2), mat.chrome);
    port.position.set(pumpX, 0.185, -ZC - 0.01);

    // —— 线缆 ——
    this.root.add(
      tubeCable(
        [
          [psuX + 0.09, PLATE_T + 0.04, psuZ + 0.105],
          [psuX + 0.09, PLATE_T + 0.05, psuZ + 0.14],
          [-0.2, 0.3, -0.095],
          [-0.185, YC1 + 0.07, -0.05],
          [g.xAcc2, YC1 + 0.075, 0],
          [g.xAcc2, YC1 + 0.052, 0],
        ],
        0.005,
        mat.rubber,
        { segments: 64, radial: 8 }
      )
    );
    this.root.add(
      tubeCable(
        [
          [csuX + 0.11, PLATE_T + 0.04, psuZ + 0.105],
          [csuX + 0.11, PLATE_T + 0.05, psuZ + 0.14],
          [0.47, 0.3, -0.13],
          [0.47, 0.5, -0.1],
          [spineX + 0.01, 0.5, -0.06],
        ],
        0.006,
        mat.rubber,
        { segments: 64, radial: 8 }
      )
    );
    this.root.add(
      tubeCable(
        [
          [spineX + 0.01, 0.5, 0.06],
          [0.5, 0.44, 0.09],
          [0.51, 0.2, 0.08],
          [0.5, 0.06, -0.06],
          [csuX + 0.11, PLATE_T + 0.04, psuZ + 0.105],
        ],
        0.006,
        mat.rubber,
        { segments: 64, radial: 8 }
      )
    );
    // 选择器极板引线（裸铜线，穿过腔体前壁的绝缘子）
    for (const sy of [-1, 1]) {
      const wy = Y + sy * 0.021;
      const feed = this._mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.016, 14).rotateX(Math.PI / 2), mat.brass);
      feed.position.set(selX + 0.04, wy + sy * 0.03, ZC);
      this.root.add(
        tubeCable(
          [
            [selX + 0.04, wy, 0.03],
            [selX + 0.04, wy + sy * 0.03, 0.045],
            [selX + 0.04, wy + sy * 0.03, 0.075],
            [selX + 0.05, 0.25, 0.1],
            [selX + 0.05, PLATE_T + 0.02, 0.11],
            [selX + 0.02, PLATE_T + 0.012, 0.13],
          ],
          0.0028,
          mat.copper,
          { segments: 48, radial: 6 }
        )
      );
    }
    // 离子源进气管与进气阀
    const gasValve = this._mesh(new THREE.BoxGeometry(0.022, 0.018, 0.022), mat.brass);
    gasValve.position.set(srcX - 0.03, YC1 + 0.032, -0.1);
    this.root.add(
      tubeCable(
        [
          [srcX, Y + 0.09, 0],
          [srcX, YC1 + 0.06, -0.02],
          [srcX - 0.03, YC1 + 0.055, -0.08],
          [srcX - 0.03, YC1 + 0.04, -0.1],
        ],
        0.004,
        mat.rubber,
        { segments: 32, radial: 8 }
      )
    );

    // —— 离子小球、轨迹 ——
    this.ionMats = C_SPEC.map((c) => mat.glow(c, 1.7));
    const ballGeo = new THREE.SphereGeometry(BALL_R, 18, 12);
    this.balls = [];
    this.trails = [];
    this.zJit = [];
    for (let i = 0; i < N_ION; i++) {
      const b = new THREE.Mesh(ballGeo, this.ionMats[0]);
      b.visible = false;
      this.root.add(b);
      this.balls.push(b);
      const t = new Trail({ max: 460, color: C_SPEC[0], width: 2.1, fade: true, minStep: 0.0025 });
      this.root.add(t.line);
      this.trails.push(t);
      // 束流在 z 方向也有宽度：给每个离子一个固定的视觉偏移（物理仍在中平面内）
      this.zJit.push((((i * 0.618034) % 1) - 0.5) * 0.026);
    }

    // —— 场矢量：E（绿）、B（琥珀）——
    this.arrows = [];
    const addArrow = (kind, x, y, z, vec) => {
      const a = new VectorArrow({ color: kind === 'E' ? C_E : C_B, radius: 0.0022, headLength: 0.012, headRadius: 0.0058, intensity: 1.7 });
      this.root.add(a.group);
      this.arrows.push({ a, kind, x, y, z, vec });
    };
    for (const x of [g.xSel0 + 0.02, selX, g.xSel1 - 0.02]) addArrow('E', x, Y - 0.016, 0, new THREE.Vector3(0, 0.032, 0));
    for (const x of [selX - 0.025, selX + 0.025]) addArrow('B', x, Y, -0.02, new THREE.Vector3(0, 0, 0.04));
    for (const x of [g.xAna + 0.05, g.xAna + 0.15]) for (const y of [0.13, 0.25, 0.37]) addArrow('B', x, y, -0.022, new THREE.Vector3(0, 0, 0.044));

    // —— 空间标签（世界坐标）——
    const L = this.ctx.labels;
    const world = (x, y, z) => _w.set(x, y + LAB.benchY, z);
    this.labSrc = L.add({ text: '离子源 · 灯丝', position: () => world(srcX, Y + 0.11, 0), color: 'white', cls: 'plain', offset: [0, -4] });
    this.labAcc = L.add({ text: () => `加速电极 U = ${this.params.U.toFixed(2)} kV`, position: () => world((g.xAcc1 + g.xAcc2) / 2, Y + 0.085, 0), color: 'white', cls: 'plain', offset: [0, -4] });
    this.labSel = L.add({
      text: () => (this.p.selE > 0 && this.p.selB > 0 ? `选择器 v = E/B = ${(this.p.selE / this.p.selB / 1000).toFixed(1)} km/s` : this.p.selB > 0 ? '选择器：只留磁场（全部偏转）' : '选择器：已关闭'),
      position: () => world(selX, Y + 0.075, 0),
      color: 'green',
      cls: 'plain',
      offset: [0, -4],
    });
    this.labAna = L.add({ text: () => `分析磁场 B = ${this.params.Ba.toFixed(3)} T`, position: () => world(g.xAna + g.wAna / 2, yHigh + 0.07, 0), color: 'amber', cls: 'plain', offset: [0, -4] });
    this.labDet = L.add({ text: '探测屏', position: () => world(g.xAna + 0.01, detY - detH / 2 - 0.03, SCREEN_DZ / 2), color: 'white', cls: 'plain', offset: [0, 14] });
    this.labCur = L.add({
      text: () => `接收狭缝 r = ${this.params.rdec.toFixed(2)} cm · 计数 ${this.state[P.G_SLIT]}`,
      position: () => world(g.xAna + 0.02, this.cursor.position.y, SCREEN_DZ / 2 + 0.02),
      color: 'cyan',
      offset: [0, -8],
    });
    this._labels.push(this.labSrc, this.labAcc, this.labSel, this.labAna, this.labDet, this.labCur);

    // —— 直接拖拽：接收狭缝游标（沿直径方向移动）——
    const planeMid = new THREE.Plane(new THREE.Vector3(0, 0, 1), -this.root.position.z);
    this.ctx.drag.add(this.cursorHit, {
      plane: planeMid,
      keepOffset: false,
      onStart: () => {
        this._wasPaused = this.ctx.app.sim.paused;
        this.ctx.app.sim.paused = true;
      },
      onDrag: (pt) => {
        const d = Y - (pt.y - LAB.benchY); // 落点坐标
        this.setParam('rdec', Math.min(20, Math.max(1, (d / 2) * 100)));
      },
      onEnd: () => {
        this.ctx.app.sim.paused = this._wasPaused;
        this.ctx.app.ui.syncTransport();
      },
      onHover: (on) => {
        for (const b of this.cursorBars) b.scale.y = on ? 2.4 : 1;
      },
    });
    // —— 直接拖拽：励磁电源旋钮（调节分析磁场 B_a）——
    const planeKnob = new THREE.Plane(new THREE.Vector3(0, 0, 1), -(this.root.position.z + KNOB.z));
    this.ctx.drag.add(this.knobHit, {
      plane: planeKnob,
      keepOffset: false,
      onStart: () => {
        this._wasPaused = this.ctx.app.sim.paused;
        this.ctx.app.sim.paused = true;
      },
      onDrag: (pt) => {
        const dx = pt.x - KNOB.x;
        const dy = pt.y - LAB.benchY - KNOB.y;
        const a = Math.max(-KNOB_SWEEP, Math.min(KNOB_SWEEP, Math.atan2(dx, dy))); // 0 = 正上方，顺时针为正
        const t = (a + KNOB_SWEEP) / (2 * KNOB_SWEEP);
        this.setParam('Ba', Number((BA_MIN + t * (BA_MAX - BA_MIN)).toFixed(3)));
      },
      onEnd: () => {
        this.ctx.app.sim.paused = this._wasPaused;
        this.ctx.app.ui.syncTransport();
      },
      onHover: (on) => {
        this.knobBa.scale.setScalar(on ? 1.18 : 1);
      },
    });

    this.layout();
  }

  /** 依据「狭缝宽度」重排出口狭缝的挡板 */
  layout() {
    if (!this.jaws) return;
    const w = Math.max(1e-4, (this.params.slit || 2) / 1000);
    const h = Math.max(1e-4, G.yWall - w / 2);
    for (const j of this.jaws) {
      j.scale.y = h;
      j.position.set(G.xSlit, Y + j.userData.sgn * (w / 2 + h / 2), 0);
    }
  }

  // ------------------------------------------------------------------ 物理
  _initState() {
    const q = this.params;
    Object.assign(this.p, { U: q.U * 1000, selE: q.E * 1000, selB: q.Bs, anaB: q.Ba, slitW: q.slit / 1000, rate: q.rate });
    this.fields = P.makeFields(this.p);
    this.set = P.ION_SETS[Number(q.species)] || P.ION_SETS[0];
    const ab = [q.ab0, q.ab1, q.ab2].map((v) => Math.max(0, Number(v) || 0));
    const tot = ab[0] + ab[1] + ab[2];
    this.ab = tot > 0 ? ab.map((v) => v / tot) : [1 / 3, 1 / 3, 1 / 3];
    this.ions = this.set.ions.map((ion) => {
      const m = ion.m * P.U_KG;
      const qq = ion.q * QE;
      return { sym: ion.sym, m, q: qq, mq: ion.m / ion.q, v: P.accelVelocity(qq, m, this.p.U), r: P.analyzerRadius(m, qq, this.p.U, this.p.anaB) };
    });
    const s = this.state;
    s.fill(0);
    s[P.G_RNG] = 20261205;
    // 交错发射：让束流从一开始就连续
    const ion0 = this.ions[0];
    const path = G.xAna - G.xEmit + Math.PI * Math.min(ion0.r, G.wAna);
    const cycle = path / Math.max(1, ion0.v);
    for (let i = 0; i < N_ION; i++) {
      s[i * P.ION_STRIDE + P.I_PHASE] = 0;
      s[i * P.ION_STRIDE + P.I_TIMER] = (i / N_ION) * cycle * 0.7;
    }
    this.lands.length = 0;
    this._canvasAcc = 1;
    this.layout();
  }

  _afterReset() {
    for (const t of this.trails) t.reset();
    this.lands.length = 0;
    this._canvasAcc = 1;
  }

  _afterRestore() {
    for (const t of this.trails) t.reset();
    this.lands.length = 0;
    this._canvasAcc = 1;
  }

  onSeek() {
    for (const t of this.trails) t.reset();
    this.lands.length = 0;
    this._canvasAcc = 1;
  }

  /** 从离子源重新发射一个离子（按丰度抽样种类） */
  _emit(i) {
    const s = this.state;
    const o = i * P.ION_STRIDE;
    const k = P.sampleSpecies(s, P.G_RNG, this.ab);
    const ion = this.ions[k] || this.ions[0];
    const off = (P.rand(s, P.G_RNG) - 0.5) * this.p.slitW;
    P.emitIon(s, o, ion.m, ion.q, ion.v, k, off);
    s[P.G_EMIT] += 1;
    const t = this.trails[i];
    if (t) {
      t.baseColor.setHex(C_SPEC[k] || C_SPEC[0]);
      t.reset();
    }
  }

  _step(h) {
    const s = this.state;
    const p = this.p;
    const dt = h * p.rate * 1e-6; // 物理时间步长（秒）
    const fields = this.fields;
    const dDec = (this.params.rdec / 100) * 2; // 接收狭缝中心的落点坐标
    for (let i = 0; i < N_ION; i++) {
      const o = i * P.ION_STRIDE;
      if (s[o + P.I_PHASE] < 0.5) {
        s[o + P.I_TIMER] -= dt;
        if (s[o + P.I_TIMER] <= 0) this._emit(i);
        continue;
      }
      const ev = P.stepIon(s, o, p, dt, fields);
      const x = s[o + P.I_X];
      const y = s[o + P.I_Y];
      const z = this.zJit[i];
      this.trails[i]._push(x, y, z);
      if (ev === P.FLY) continue;
      const k = s[o + P.I_SPEC];
      if (ev === P.HIT_DET) {
        const d = s[o + P.I_LAND];
        s[P.G_HIST + P.binOf(d)] += 1;
        s[P.G_COUNT + k] += 1;
        s[P.G_SUMD + k] += d;
        s[P.G_TOTAL] += 1;
        if (Math.abs(d - dDec) <= DET_SLIT) s[P.G_SLIT] += 1;
        // 离子打到探测屏：一声"嗒"
        this.ctx.audio?.click?.({ gain: 0.22, freq: 3000 + Math.random() * 500, key: 'massspec', gap: 35 });
        this.lands.push({ d, z, t: this.time });
        if (this.lands.length > 96) this.lands.shift();
      } else {
        s[P.G_BLOCK + k] += 1;
      }
      this._emit(i);
    }
  }

  // ------------------------------------------------------------------ 任务判定
  /** 各离子由屏上峰位测得的轨道半径（米）与计数 */
  _measured() {
    const s = this.state;
    return this.ions.map((ion, k) => {
      const n = s[P.G_COUNT + k];
      return { n, d: n > 0 ? s[P.G_SUMD + k] / n : NaN, r: n > 0 ? s[P.G_SUMD + k] / n / 2 : NaN, rTh: ion.r, mq: ion.mq, sym: ion.sym };
    });
  }

  /** 按落点排序后的相邻峰距（米） */
  _gaps(ms) {
    const ds = ms.filter((m) => m.n > 0).map((m) => m.d).sort((a, b) => a - b);
    const out = [];
    for (let i = 1; i < ds.length; i++) out.push(ds[i] - ds[i - 1]);
    return out;
  }

  _taskNeon() {
    const ms = this._measured();
    const w = this.p.slitW;
    const need = 8;
    const gaps = this._gaps(ms);
    const minGap = gaps.length ? Math.min(...gaps) : 0;
    const have = ms.filter((m) => m.n >= need).length;
    const isNeon = this.set.id === 'neon';
    const done = isNeon && have === 3 && gaps.length === 2 && minGap > 2 * w;
    return {
      done,
      progress: (isNeon ? 0.3 : 0) + 0.4 * (have / 3) + (minGap > 2 * w ? 0.3 : 0),
      note: !isNeon ? '请先选择"氖同位素"' : have < 3 ? `已有 ${have}/3 个峰达到 ${need} 次计数` : `最小峰距 ${(minGap * 100).toFixed(2)} cm · 狭缝 ${(w * 1000).toFixed(1)} mm`,
    };
  }

  _taskSqrtM() {
    const ms = this._measured();
    const need = 8;
    const sameQ = this.ions.every((ion) => Math.abs(ion.q - QE) < 1e-30);
    if (!sameQ) return { done: false, progress: 0, note: '三种离子必须带相同电荷（请选氖或氢）' };
    const ok = ms.every((m) => m.n >= need);
    const base = ms.reduce((a, b) => (b.mq < a.mq ? b : a), ms[0]);
    let maxDev = 0;
    for (const m of ms) {
      if (m === base || !(m.n > 0)) continue;
      const th = Math.sqrt(m.mq / base.mq);
      maxDev = Math.max(maxDev, Math.abs(m.r / base.r / th - 1));
    }
    return {
      done: ok && maxDev < 0.02,
      progress: (ok ? 0.5 : 0.2 * (ms.filter((m) => m.n >= need).length / 3)) + (maxDev < 0.02 ? 0.5 : 0),
      note: ok ? `半径比与 √m 比的最大偏差 ${(maxDev * 100).toFixed(2)}%` : `等待三种离子都达到 ${need} 次计数`,
    };
  }

  _taskSelector() {
    const s = this.state;
    const p = this.p;
    const on = p.selE > 0 && p.selB > 0;
    if (!on) return { done: false, progress: 0, note: '请同时给选择器加上电场 E 与磁场 B_s' };
    const vs = p.selE / p.selB;
    let best = 0;
    let bd = Infinity;
    this.ions.forEach((ion, k) => {
      const dd = Math.abs(ion.v - vs) / ion.v;
      if (dd < bd) {
        bd = dd;
        best = k;
      }
    });
    const counts = this.ions.map((ion, k) => s[P.G_COUNT + k]);
    const others = counts.reduce((a, c, k) => a + (k === best ? 0 : c), 0);
    const total = s[P.G_TOTAL];
    const done = bd < 0.02 && counts[best] >= 8 && others === 0;
    return {
      done,
      progress: (bd < 0.02 ? 0.4 : 0.2 * (1 - Math.min(1, bd / 0.2))) + (others === 0 && total > 0 ? 0.3 : 0) + (counts[best] >= 8 ? 0.3 : 0),
      note: `E/B_s 与 ${this.ions[best].sym} 速度相差 ${(bd * 100).toFixed(2)}% · 通过 ${counts[best]} · 被挡 ${others}`,
    };
  }

  _taskUnknown() {
    const s = this.state;
    const p = this.p;
    const r = this.params.rdec / 100;
    const mq = (P.massOverChargeFromRadius(r, p.U, p.anaB) * QE) / P.U_KG; // kg/C → u/e
    let best = null;
    let bd = Infinity;
    for (const ion of this.ions) {
      const dd = Math.abs(mq - ion.mq) / ion.mq;
      if (dd < bd) {
        bd = dd;
        best = ion;
      }
    }
    const n = s[P.G_SLIT];
    const done = !!best && n >= 6 && bd < 0.01;
    return {
      done,
      progress: (n >= 6 ? 0.5 : 0.2 * Math.min(1, n / 6)) + (bd < 0.01 ? 0.5 : 0),
      note: best ? `反推 m/q = ${mq.toFixed(3)} u/e · ${best.sym} 的 ${best.mq.toFixed(3)} u/e · 偏差 ${(bd * 100).toFixed(2)}% · 狭缝计数 ${n}` : '',
    };
  }

  _taskHires() {
    const ms = this._measured();
    const w = this.p.slitW;
    const gaps = this._gaps(ms);
    const minGap = gaps.length ? Math.min(...gaps) : 0;
    const ratio = w > 0 ? minGap / w : 0;
    const done = gaps.length >= 1 && ratio > 4 && ms.filter((m) => m.n >= 6).length >= 2;
    return {
      done,
      progress: Math.min(1, ratio / 4) * 0.7 + (ms.filter((m) => m.n >= 6).length >= 2 ? 0.3 : 0),
      note: `最小峰距 / 狭缝宽度 = ${ratio.toFixed(1)}（需 > 4）`,
    };
  }

  // ------------------------------------------------------------------ 动作
  useNaturalAbundance() {
    const set = this.set;
    this.params.ab0 = set.ions[0].natural;
    this.params.ab1 = set.ions[1].natural;
    this.params.ab2 = set.ions[2].natural;
    this.ctx.ui?.refreshParams?.();
    this.ctx.app.reset();
    this.ctx.ui.toast(`已设为天然丰度：${set.ions.map((i) => `${i.sym} ${i.natural}%`).join(' · ')}（稀有的同位素峰会很弱）`, 'info', 4200);
  }

  /** 把接收狭缝移到当前计数最多的峰上 */
  alignSlit() {
    const ms = this._measured();
    let best = null;
    for (const m of ms) if (m.n > 0 && (!best || m.n > best.n)) best = m;
    if (!best) {
      this.ctx.ui.toast('探测屏上还没有计数，请先运行实验', 'warn');
      return;
    }
    this.setParam('rdec', Math.min(20, Math.max(1, best.r * 100)));
    this.ctx.ui.toast(`接收狭缝已对准 ${best.sym} 的峰（r = ${(best.r * 100).toFixed(2)} cm）`, 'good', 2600);
  }

  clearCounts() {
    const s = this.state;
    for (let i = P.G_HIST; i < P.G_TOTAL; i++) s[i] = 0;
    s[P.G_SLIT] = 0;
    this.lands.length = 0;
    for (const t of this.trails) t.reset();
    this._canvasAcc = 1;
    this.ctx.ui.toast('已清空计数直方图', 'info', 1800);
  }

  // ------------------------------------------------------------------ 画面同步
  onShowChange() {
    this._applyVis();
  }

  _applyVis() {
    const lab = this.show.labels;
    for (const l of this._labels) l.setVisible(lab);
    for (const t of this.trails) t.setVisible(this.show.trails);
  }

  sync(alpha, realDt = 1 / 60) {
    const s = this.state;
    const p = this.p;
    this._applyVis();
    // 离子小球
    for (let i = 0; i < N_ION; i++) {
      const o = i * P.ION_STRIDE;
      const fly = s[o + P.I_PHASE] > 0.5;
      const ball = this.balls[i];
      ball.visible = fly;
      if (fly) {
        ball.position.set(this.s(o + P.I_X, alpha), this.s(o + P.I_Y, alpha), this.zJit[i]);
        ball.material = this.ionMats[s[o + P.I_SPEC]] || this.ionMats[0];
      }
      this.trails[i].update();
    }
    // 接收狭缝游标与 B_a 旋钮
    const dDec = (this.params.rdec / 100) * 2;
    this.cursor.position.set(G.xAna + 0.004, Y - Math.min(G.lDet, Math.max(G.detGap, dDec)), 0);
    const kt = (this.params.Ba - BA_MIN) / (BA_MAX - BA_MIN);
    this.knobBa.rotation.z = -(kt * 2 - 1) * KNOB_SWEEP;
    // 场矢量：长度随场强变化（平方根压缩，便于看清弱场）
    for (const o of this.arrows) {
      o.a.setVisible(this.show.vectors);
      if (o.kind === 'E') _v.copy(o.vec).multiplyScalar(p.selE > 0 ? Math.min(1.1, Math.sqrt(p.selE / 5000)) : 0);
      else {
        const b = o.y === Y ? p.selB : p.anaB;
        _v.copy(o.vec).multiplyScalar(b > 0 ? Math.min(1.15, Math.sqrt(b / 0.14)) : 0);
      }
      o.a.set(_w.set(o.x, o.y, o.z), _v);
    }
    // 探测屏贴图（荧光屏余辉 + 计数直方图），约 8 Hz 刷新
    this._canvasAcc += realDt;
    if (this._canvasAcc >= 0.12) {
      this._canvasAcc = 0;
      const cv = this.screenCanvas;
      if (cv && cv.getContext) {
        this._drawScreen(cv.getContext('2d'), SCREEN_W, SCREEN_H);
        this.screenTex.needsUpdate = true;
      }
    }
  }

  /** 探测屏贴图：刻度 + 计数直方图（发光条）+ 落点闪光 */
  _drawScreen(g, w, h) {
    const s = this.state;
    const L = G.lDet - G.detGap;
    const yOf = (d) => ((d - G.detGap) / L) * h; // 画布 y 向下：落点坐标越大越靠下
    g.clearRect(0, 0, w, h);
    g.fillStyle = '#03090f';
    g.fillRect(0, 0, w, h);
    // 刻度：每 2 cm 一条细线，每 10 cm 一条粗线并标数字
    g.font = '600 15px Bahnschrift, Consolas, sans-serif';
    g.textBaseline = 'middle';
    g.textAlign = 'left';
    for (let cm = 2; cm <= 40; cm += 2) {
      const y = yOf(cm / 100);
      if (y < 0 || y > h) continue;
      const major = cm % 10 === 0;
      g.strokeStyle = major ? 'rgba(111,230,255,0.42)' : 'rgba(111,230,255,0.13)';
      g.lineWidth = major ? 1.5 : 1;
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(major ? 22 : 10, y);
      g.stroke();
      if (major) {
        g.fillStyle = 'rgba(160,228,250,0.72)';
        g.fillText(`${cm}`, 3, y - 11);
      }
    }
    // 直方图：柱从右缘（远离镜头一侧）向左（朝镜头）延伸，长度 ∝ 计数
    const N = P.NBINS;
    let mx = 1;
    for (let i = 0; i < N; i++) mx = Math.max(mx, s[P.G_HIST + i]);
    const lenMax = w - 30;
    const bh = Math.max(1.5, h / N);
    g.fillStyle = '#7fe8ff';
    g.shadowColor = 'rgba(111,230,255,0.9)';
    g.shadowBlur = 8;
    for (let i = 0; i < N; i++) {
      const c = s[P.G_HIST + i];
      if (c <= 0) continue;
      const y = yOf(((i + 0.5) / N) * G.lDet);
      g.fillRect(w - lenMax * Math.pow(c / mx, 0.55), y - bh / 2, lenMax * Math.pow(c / mx, 0.55), bh);
    }
    // 发光曲线：连接各柱端点
    g.strokeStyle = '#e8fbff';
    g.lineWidth = 2;
    g.shadowColor = 'rgba(160,240,255,0.95)';
    g.shadowBlur = 10;
    g.beginPath();
    for (let i = 0; i < N; i++) {
      const c = s[P.G_HIST + i];
      const y = yOf(((i + 0.5) / N) * G.lDet);
      const x = w - (c > 0 ? lenMax * Math.pow(c / mx, 0.55) : 0);
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.stroke();
    g.shadowBlur = 0;
    // 落点闪光（荧光余辉）
    for (const f of this.lands) {
      const age = this.time - f.t;
      if (age < 0 || age > FLASH_T) continue;
      const a = 1 - age / FLASH_T;
      const x = w * (0.5 - f.z / SCREEN_DZ);
      const y = yOf(f.d);
      const r = 6 + 14 * a;
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, `rgba(255,255,255,${a.toFixed(3)})`);
      gr.addColorStop(0.45, `rgba(150,240,255,${(0.55 * a).toFixed(3)})`);
      gr.addColorStop(1, 'rgba(111,230,255,0)');
      g.fillStyle = gr;
      g.fillRect(x - r, y - r, 2 * r, 2 * r);
    }
  }

  // ------------------------------------------------------------------ 图像
  _drawSpectrum(g, w, h) {
    const s = this.state;
    const xr = [0, G.lDet * 100];
    let mx = 1;
    for (let i = 0; i < P.NBINS; i++) mx = Math.max(mx, s[P.G_HIST + i]);
    const { R, X, Y } = axesOf(this.plotSpectrum, g, w, h, xr, [0, mx * 1.18]);
    g.save();
    g.beginPath();
    g.rect(R.x0, R.y0, R.pw, R.ph);
    g.clip();
    // 接收狭缝窗口
    const dDec = this.params.rdec * 2; // cm
    const half = DET_SLIT * 100;
    g.fillStyle = 'rgba(125,255,176,0.18)';
    g.fillRect(X(dDec - half), R.y0, X(dDec + half) - X(dDec - half), R.ph);
    // 理论峰位
    g.setLineDash([4, 4]);
    g.lineWidth = 1.2;
    this.ions.forEach((ion, k) => {
      const d = 2 * ion.r * 100;
      if (d > G.lDet * 100) return;
      g.strokeStyle = ['rgba(111,230,255,0.7)', 'rgba(255,180,84,0.75)', 'rgba(255,111,181,0.75)'][k] || 'rgba(255,255,255,0.6)';
      g.beginPath();
      g.moveTo(X(d), R.y0);
      g.lineTo(X(d), R.y0 + R.ph);
      g.stroke();
    });
    g.setLineDash([]);
    // 计数直方图（阶梯线 + 填充）
    const N = P.NBINS;
    g.beginPath();
    g.moveTo(X(0), Y(0));
    for (let i = 0; i < N; i++) {
      const c = s[P.G_HIST + i];
      const x0 = X((i / N) * G.lDet * 100);
      const x1 = X(((i + 1) / N) * G.lDet * 100);
      g.lineTo(x0, Y(c));
      g.lineTo(x1, Y(c));
    }
    g.lineTo(X(G.lDet * 100), Y(0));
    g.closePath();
    g.fillStyle = 'rgba(111,230,255,0.22)';
    g.fill();
    g.strokeStyle = PALETTE.cyan;
    g.lineWidth = 1.6;
    g.shadowColor = PALETTE.cyan;
    g.shadowBlur = 6;
    g.stroke();
    g.shadowBlur = 0;
    // 峰位标注
    g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'bottom';
    this.ions.forEach((ion, k) => {
      const d = 2 * ion.r * 100;
      if (d > G.lDet * 100) return;
      g.fillStyle = ['#6fe6ff', '#ffb454', '#ff6fb5'][k] || '#fff';
      g.fillText(ion.sym, X(d), R.y0 + R.ph - 3);
    });
    g.restore();
  }

  _drawRadius(g, w, h) {
    const p = this.p;
    const ms = this._measured();
    const mqMax = Math.max(...this.ions.map((i) => i.mq)) * 1.2;
    const rOf = (mq) => (Math.sqrt((2 * mq * P.U_KG * p.U) / QE) / Math.max(1e-6, p.anaB)) * 100; // cm
    const yr = [0, Math.max(1, rOf(mqMax)) * 1.08];
    const { R, X, Y } = axesOf(this.plotRadius, g, w, h, [0, mqMax], yr);
    g.save();
    g.beginPath();
    g.rect(R.x0, R.y0, R.pw, R.ph);
    g.clip();
    // 理论曲线 r = √(2(m/q)U)/B
    g.strokeStyle = PALETTE.white;
    g.lineWidth = 1.7;
    g.shadowColor = PALETTE.white;
    g.shadowBlur = 6;
    g.beginPath();
    for (let i = 0; i <= 120; i++) {
      const x = (mqMax * i) / 120;
      if (i === 0) g.moveTo(X(x), Y(rOf(x)));
      else g.lineTo(X(x), Y(rOf(x)));
    }
    g.stroke();
    g.shadowBlur = 0;
    // 接收狭缝位置
    const rDec = this.params.rdec;
    g.strokeStyle = 'rgba(125,255,176,0.75)';
    g.setLineDash([5, 4]);
    g.lineWidth = 1.2;
    g.beginPath();
    g.moveTo(R.x0, Y(rDec));
    g.lineTo(R.x0 + R.pw, Y(rDec));
    g.stroke();
    g.setLineDash([]);
    // 当前离子（理论值）与屏上实测值
    g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
    g.textAlign = 'left';
    g.textBaseline = 'bottom';
    ms.forEach((m, k) => {
      const col = ['#6fe6ff', '#ffb454', '#ff6fb5'][k] || '#fff';
      const x = X(m.mq);
      const y = Y(m.rTh * 100);
      g.fillStyle = col;
      g.shadowColor = col;
      g.shadowBlur = 10;
      g.beginPath();
      g.arc(x, y, 3.4, 0, Math.PI * 2);
      g.fill();
      g.shadowBlur = 0;
      g.fillStyle = '#fff';
      g.beginPath();
      g.arc(x, y, 1.4, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = col;
      g.fillText(m.sym, x + 6, y - 3);
      if (m.n > 0) {
        g.strokeStyle = PALETTE.green;
        g.lineWidth = 1.5;
        g.beginPath();
        g.arc(x, Y(m.r * 100), 5.2, 0, Math.PI * 2);
        g.stroke();
      }
    });
    g.restore();
  }

  _drawVelocity(g, w, h) {
    const p = this.p;
    const mqMax = Math.max(...this.ions.map((i) => i.mq)) * 1.2;
    const vOf = (mq) => Math.sqrt((2 * p.U * QE) / (Math.max(1e-3, mq) * P.U_KG)) / 1000; // km/s
    const yr = [0, vOf(mqMax / 3) * 1.12];
    const { R, X, Y } = axesOf(this.plotVelocity, g, w, h, [0, mqMax], yr);
    g.save();
    g.beginPath();
    g.rect(R.x0, R.y0, R.pw, R.ph);
    g.clip();
    // 选择器通带
    if (p.selE > 0 && p.selB > 0) {
      const v0 = p.selE / p.selB;
      let sel = this.ions[0];
      let bd = Infinity;
      for (const ion of this.ions) {
        const dd = Math.abs(ion.v - v0);
        if (dd < bd) {
          bd = dd;
          sel = ion;
        }
      }
      const band = P.selectorBand(sel.m, sel.q, p.U, p.selB, p.slitW);
      const lo = (v0 * (1 - band)) / 1000;
      const hi = (v0 * (1 + band)) / 1000;
      g.fillStyle = 'rgba(255,180,84,0.2)';
      g.fillRect(R.x0, Y(hi), R.pw, Y(lo) - Y(hi));
      g.strokeStyle = 'rgba(255,180,84,0.85)';
      g.lineWidth = 1.2;
      g.setLineDash([4, 4]);
      g.beginPath();
      g.moveTo(R.x0, Y(v0 / 1000));
      g.lineTo(R.x0 + R.pw, Y(v0 / 1000));
      g.stroke();
      g.setLineDash([]);
    }
    // 理论曲线 v = √(2qU/m)
    g.strokeStyle = PALETTE.white;
    g.lineWidth = 1.7;
    g.shadowColor = PALETTE.white;
    g.shadowBlur = 6;
    g.beginPath();
    for (let i = 1; i <= 120; i++) {
      const x = (mqMax * i) / 120;
      if (i === 1) g.moveTo(X(x), Y(vOf(x)));
      else g.lineTo(X(x), Y(vOf(x)));
    }
    g.stroke();
    g.shadowBlur = 0;
    g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
    g.textAlign = 'left';
    g.textBaseline = 'bottom';
    this.ions.forEach((ion, k) => {
      const col = ['#6fe6ff', '#ffb454', '#ff6fb5'][k] || '#fff';
      const x = X(ion.mq);
      const y = Y(ion.v / 1000);
      g.fillStyle = col;
      g.shadowColor = col;
      g.shadowBlur = 10;
      g.beginPath();
      g.arc(x, y, 3.4, 0, Math.PI * 2);
      g.fill();
      g.shadowBlur = 0;
      g.fillStyle = '#fff';
      g.beginPath();
      g.arc(x, y, 1.4, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = col;
      g.fillText(ion.sym, x + 6, y - 3);
    });
    g.restore();
  }

  _drawAbundance(g, w, h) {
    const s = this.state;
    const n = this.ions.length;
    const tot = s[P.G_TOTAL];
    const { R } = axesOf(this.plotAbundance, g, w, h, [0, n], [0, 100], null, 4);
    g.save();
    g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
    g.textAlign = 'center';
    const bw = Math.min(26, (R.pw / n) * 0.32);
    this.ions.forEach((ion, k) => {
      const cx = R.x0 + (R.pw * (k + 0.5)) / n;
      const set = this.ab[k] * 100;
      const meas = tot > 0 ? (s[P.G_COUNT + k] / tot) * 100 : 0;
      const cols = [PALETTE.cyan, PALETTE.amber];
      [
        [set, -bw - 2],
        [meas, 2],
      ].forEach(([v, off], j) => {
        const bh = (R.ph * v) / 100;
        const y = R.y0 + R.ph - bh;
        g.fillStyle = cols[j];
        g.globalAlpha = 0.9;
        g.shadowColor = cols[j];
        g.shadowBlur = 8;
        g.fillRect(cx + off, y, bw, Math.max(1, bh));
        g.shadowBlur = 0;
        g.globalAlpha = 1;
        if (bh > 14) {
          g.fillStyle = '#04121c';
          g.textBaseline = 'middle';
          g.fillText(v.toFixed(0), cx + off + bw / 2, y + Math.min(bh / 2, 9));
        }
      });
      g.fillStyle = 'rgba(205,236,255,0.74)';
      g.textBaseline = 'top';
      g.fillText(ion.sym, cx, R.y0 + R.ph + 4);
    });
    g.restore();
  }

  // ------------------------------------------------------------------ 读数
  readouts() {
    const s = this.state;
    const p = this.p;
    const q = this.params;
    const ms = this._measured();
    const out = [];
    ms.forEach((m) => {
      const r = m.n > 0 ? m.r : m.rTh;
      out.push({ label: `${m.sym} 轨道半径 r`, value: isFinite(r) ? (r * 100).toFixed(2) : '—', unit: m.n > 0 ? 'cm（实测）' : 'cm（理论）', tone: m.n > 0 ? 'good' : '' });
    });
    const gaps = this._gaps(ms);
    const minGap = gaps.length ? Math.min(...gaps) : NaN;
    out.push({ label: '最小峰距 Δ(2r)', value: isFinite(minGap) ? (minGap * 100).toFixed(2) : '—', unit: 'cm' });
    // 分辨率：取间距最小的两个峰
    let res = NaN;
    if (ms.filter((m) => m.n > 0).length >= 2) {
      const sorted = ms.filter((m) => m.n > 0).sort((a, b) => a.d - b.d);
      let bi = 0;
      for (let i = 1; i < sorted.length; i++) if (sorted[i].d - sorted[i - 1].d < sorted[bi + 1].d - sorted[bi].d) bi = i - 1;
      res = P.resolutionFromRadii(sorted[bi].r, sorted[bi + 1].r);
    }
    out.push({ label: '分辨率 R = m/Δm', value: isFinite(res) ? res.toFixed(1) : '—', tone: isFinite(res) && res > 40 ? 'good' : '' });
    ms.forEach((m, k) => {
      out.push({ label: `${m.sym} 速度 v`, value: (this.ions[k].v / 1000).toFixed(1), unit: 'km/s', tone: 'a' });
    });
    const rdec = q.rdec / 100;
    const mq = (P.massOverChargeFromRadius(rdec, p.U, p.anaB) * QE) / P.U_KG;
    out.push({ label: '反推质荷比 m/q', value: mq > 0 ? mq.toFixed(3) : '—', unit: 'u/e', tone: 'b' });
    out.push({ label: '加速电压 U', value: q.U.toFixed(2), unit: 'kV' });
    out.push({ label: '分析磁场 B_a', value: q.Ba.toFixed(3), unit: 'T' });
    out.push({ label: '接收狭缝位置 r_dec', value: q.rdec.toFixed(2), unit: 'cm' });
    out.push({ label: '接收狭缝计数', value: String(s[P.G_SLIT]), tone: 'good' });
    out.push({ label: '探测屏总计数', value: String(s[P.G_TOTAL]) });
    const blk = s[P.G_BLOCK] + s[P.G_BLOCK + 1] + s[P.G_BLOCK + 2];
    const all = blk + s[P.G_TOTAL];
    out.push({ label: '被选择器挡掉', value: all > 0 ? `${((blk / all) * 100).toFixed(0)}%` : '—', tone: blk > 0 ? 'warn' : '' });
    const ion0 = this.ions[0];
    const tHalf = p.anaB > 0 ? P.halfTurnTime(ion0.m, ion0.q, p.anaB) * 1e6 : NaN;
    out.push({ label: `${ion0.sym} 半圆飞行时间`, value: isFinite(tHalf) ? tHalf.toFixed(2) : '—', unit: 'μs' });
    return out;
  }

  series() {
    const s = this.state;
    const ms = this._measured();
    const row = {
      total: s[P.G_TOTAL],
      slit: s[P.G_SLIT],
      rdec_cm: this.params.rdec,
      U_kV: this.params.U,
      Ba_T: this.params.Ba,
      rate: this.params.rate,
      emitted: s[P.G_EMIT],
    };
    ms.forEach((m, k) => {
      row[`n${k}`] = m.n;
      row[`r${k}_cm`] = m.n > 0 ? m.r * 100 : NaN;
    });
    return row;
  }
}

export function create(ctx) {
  return new MassSpecExperiment(ctx);
}
