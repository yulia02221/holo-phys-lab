// ============================================================================
// 实验 06 · 波动与干涉
// 用高可见度的三维水面展示机械波：双源干涉、单缝衍射、多普勒效应、折射聚焦与驻波
// 物理内核见 physics.js（二维波动方程 FDTD，9 点各向同性拉普拉斯算子）
// ============================================================================
import * as THREE from 'three';
import { Experiment } from '../../core/experiment.js';
import { LinePlot, CustomPlot, PALETTE } from '../../core/plotting.js';
import { VectorArrow, Trail } from '../../core/interact.js';
import { drawnTexture } from '../../core/textures.js';
import { holoMaterial } from '../../core/materials.js';
import { LAB } from '../../core/environment.js';
import * as P from './physics.js';

export const meta = {
  id: 'waves',
  name: '波动与干涉',
  en: 'WAVES · INTERFERENCE',
  tagline: '干涉、衍射、多普勒与折射',
};

// —— 网格与几何常量（米 / 格）——
const N = 224; // 每边网格数
const WATER = 1.2; // 水面边长
const DX = WATER / N; // 网格间距
const S_NUM = 0.5; // Courant 数 S = c·dt/dx
const SIG = 1.5; // 源的高斯足迹宽度（格）
const SPONGE = 20; // 吸收层厚度（格）
const SPONGE_SIGMA = 34; // 吸收层贴壁阻尼（1/s）
const Z_SRC = -0.3; // 振源所在 z
const Z_BAR = -0.02; // 挡板所在 z
const LENS = { x: 0, z: 0.08, r: 0.19, n: 1.65 }; // 折射透镜
const SURF_Y = 0.135; // 水面高度（局部坐标）
const BASE_Y = 0.05; // 槽底投影屏高度
const BAR_H = 0.115; // 挡板高度
const MEAN_EVERY = 8; // 每隔多少步扣除一次全场平均值
const STAT_EVERY = 16; // 每隔多少步刷新一次能量与诊断量
const GAIN = 4; // 水面位移显示增益
const CLAMP = 0.008; // 显示位移软钳位（米）

// 格坐标 ↔ 世界坐标（格心在整数格坐标上）
const gx = (x) => (x + WATER / 2) / DX + 0.5;
const wx = (g) => (g - 0.5) * DX - WATER / 2;

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();

/** 水面 / 槽底用的网格几何：顶点落在格心上，uv 对准纹素中心 */
function buildGridGeometry() {
  const size = WATER - DX;
  const pos = new Float32Array(N * N * 3);
  const uv = new Float32Array(N * N * 2);
  const nor = new Float32Array(N * N * 3);
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const k = j * N + i;
      pos[k * 3] = (i / (N - 1) - 0.5) * size;
      pos[k * 3 + 1] = 0;
      pos[k * 3 + 2] = (j / (N - 1) - 0.5) * size;
      uv[k * 2] = (i + 0.5) / N;
      uv[k * 2 + 1] = (j + 0.5) / N;
      nor[k * 3 + 1] = 1;
    }
  }
  const idx = new Uint32Array((N - 1) * (N - 1) * 6);
  let q = 0;
  for (let j = 0; j < N - 1; j++) {
    for (let i = 0; i < N - 1; i++) {
      const a = j * N + i;
      const b = a + N;
      idx[q++] = a;
      idx[q++] = b;
      idx[q++] = a + 1;
      idx[q++] = a + 1;
      idx[q++] = b;
      idx[q++] = b + 1;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  return g;
}

/** 水平四边形（uv 的 v 方向沿 +z，与波场的行方向一致） */
function quadXZ(size, y = 0) {
  const h = size / 2;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-h, y, -h, h, y, -h, -h, y, h, h, y, h], 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 1, 1], 2));
  g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
  g.setIndex([0, 2, 1, 1, 2, 3]);
  return g;
}

/** 横梁刻度尺贴图 */
function drawRuler(g, w, h) {
  g.clearRect(0, 0, w, h);
  g.fillStyle = '#14181d';
  g.fillRect(0, 0, w, h);
  g.strokeStyle = '#c9d6e2';
  g.fillStyle = '#c9d6e2';
  g.lineWidth = 2;
  g.font = '600 22px Bahnschrift, Consolas, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'top';
  const cm = w / 150; // 横梁长 1.5 m
  for (let i = 0; i <= 150; i++) {
    const x = i * cm;
    const long = i % 10 === 0;
    const mid = i % 5 === 0;
    g.globalAlpha = long ? 1 : mid ? 0.75 : 0.45;
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x, long ? h * 0.5 : mid ? h * 0.36 : h * 0.24);
    g.stroke();
    if (long) g.fillText(String(i - 75), x, h * 0.56);
  }
  g.globalAlpha = 1;
}

export class WavesExperiment extends Experiment {
  constructor(ctx) {
    super(ctx);
    Object.assign(this, meta);
    this.physicsDt = (S_NUM * DX) / 0.3;
    this.historyInterval = 0.5; // 波场快照很大，0.5 s 记录一次
    this.sampleInterval = 1 / 60;
    this.camera = { position: [0.42, 2.16, 1.98], target: [0, 1.02, 0.02] };
    this.activePreset = 'two'; // 默认参数即「双源干涉」预设
    this.field = P.createField(N, { dx: DX, c: 0.3, dt: this.physicsDt });
    this.srcA = null;
    this.srcB = null;
    this.srcLine = null;
    this._stepCount = 0;
    this._lapRef = 1e-4;
    this._dragSep = false;
    this.m = { count: 0, spacing: 0, positions: [], profile: null, doppler: 0, dopplerOk: false, shadowRatio: 0 };
    this._labels = [];
    this.tips = [
      '直接点击或拖拽水面，可以在任意位置"戳"出向外扩散的环形波包。',
      '两个振源探针可以沿横梁拖动：源间距 d 改变，条纹间距随之改变。',
      '把"吸收边界"关掉，池壁会全反射，平面波与反射波叠加成驻波。',
      '打开"折射透镜"：圆形区域内波速变慢，平面波经过后被会聚到焦点。',
      '把"声源速度 v/c"调到 0.5 以上，声源前方的波面被压扁，后方被拉长。',
      '槽底的明暗图样是纹影图：波峰像凸透镜一样把光会聚成亮纹。',
      '慢放到 0.01× 可以看清单个波峰如何从振源向外传播。',
    ];
  }

  // ------------------------------------------------------------------ 参数
  defineParams() {
    return [
      { key: 'lambda', label: '波长 λ', unit: 'cm', min: 4, max: 14, step: 0.1, value: 6, group: '波源 · SOURCE', reset: true, hint: '决定频率 f = c/λ；改变后图样需重新建立' },
      { key: 'sep', label: '源间距 d', unit: 'cm', min: 2, max: 60, step: 0.5, value: 30, hint: '可直接拖拽横梁上的振源探针', onChange: () => this._layoutSources() },
      { key: 'amp', label: '源振幅 A', unit: 'mm', min: 0, max: 8, step: 0.1, value: 3, onChange: () => this._calibrate() },
      { key: 'mode', label: '波源类型', type: 'select', value: 2, options: [{ value: 0, label: '无源（自由水池）' }, { value: 1, label: '单点源' }, { value: 2, label: '双点源' }, { value: 3, label: '平面波（线源）' }], reset: true },
      { key: 'mach', label: '声源速度 v/c', unit: '', min: 0, max: 0.8, step: 0.01, value: 0, reset: true, hint: '0 表示静止；>0 时声源沿 +x 匀速运动（多普勒）', onChange: (v) => this._onMach(v) },
      { key: 'c', label: '波速 c', unit: 'm/s', min: 0.2, max: 0.4, step: 0.01, value: 0.3, reset: true, hint: '由水深与表面张力决定；物理步长随之调整' },
      { key: 'slitOn', label: '单缝挡板', type: 'toggle', value: false, group: '障碍与介质 · MEDIUM', reset: true },
      { key: 'slit', label: '缝宽 a', unit: 'cm', min: 1, max: 24, step: 0.1, value: 6, reset: true, hint: 'a ≲ 1.5λ 时衍射明显' },
      { key: 'lens', label: '折射透镜', type: 'toggle', value: false, reset: true, hint: '圆形区域内波速较慢（n = 1.65），相当于凸透镜' },
      { key: 'absorb', label: '吸收边界', type: 'toggle', value: true, reset: true, hint: '关闭后池壁全反射，可形成驻波' },
      { key: 'gamma', label: '阻尼 γ', unit: '1/s', min: 0, max: 3, step: 0.01, value: 0, group: '阻尼与探测 · PROBE', onChange: () => P.refreshDamp(this.field) },
      { key: 'L', label: '屏幕距离 L', unit: 'cm', min: 40, max: 78, step: 0.5, value: 75, hint: '振源到屏幕线的距离（上限受吸收层限制）', onChange: () => this._layoutScreen() },
      { key: 'cut', label: '截面线', type: 'select', value: 'z', options: [{ value: 'z', label: '沿中心线 x = 0' }, { value: 'x', label: '沿振源线 z = 源' }] },
    ];
  }

  _set(o) {
    for (const [k, v] of Object.entries(o)) this.params[k] = v;
  }

  definePresets() {
    return [
      { id: 'two', name: '双源干涉', desc: '两个同相点源激起圆形波，在屏幕线上叠加出明暗相间的干涉条纹：Δx ≈ λL/d。', apply: (e) => e._set({ lambda: 6, sep: 30, amp: 3, mode: 2, mach: 0, c: 0.3, slitOn: false, slit: 6, lens: false, absorb: true, gamma: 0, L: 75, cut: 'z' }) },
      { id: 'slit', name: '单缝衍射', desc: '平面波穿过窄缝后不再沿直线传播，而是绕进几何阴影区——缝越窄，衍射越显著。', apply: (e) => e._set({ lambda: 6, sep: 30, amp: 3, mode: 3, mach: 0, c: 0.3, slitOn: true, slit: 6, lens: false, absorb: true, gamma: 0, L: 75, cut: 'z' }) },
      { id: 'doppler', name: '多普勒效应', desc: '声源以 0.6c 向右运动：前方波面被压缩（λ′ = λ(1 − v/c)），后方被拉长。', apply: (e) => e._set({ lambda: 12, sep: 30, amp: 3, mode: 1, mach: 0.6, c: 0.3, slitOn: false, slit: 6, lens: false, absorb: true, gamma: 0, L: 75, cut: 'x' }) },
      { id: 'lens', name: '透镜聚焦', desc: '圆形"透镜"区域内波速较慢（n = 1.65），平面波经过后折射并会聚到焦点。', apply: (e) => e._set({ lambda: 6, sep: 30, amp: 3, mode: 3, mach: 0, c: 0.3, slitOn: false, slit: 6, lens: true, absorb: true, gamma: 0, L: 75, cut: 'z' }) },
      { id: 'standing', name: '驻波', desc: '关闭吸收边界：平面波在池壁全反射，与入射波叠加成驻波，波节与波腹交替出现。', apply: (e) => e._set({ lambda: 8, sep: 30, amp: 3, mode: 3, mach: 0, c: 0.3, slitOn: false, slit: 6, lens: false, absorb: false, gamma: 0, L: 75, cut: 'z' }) },
      { id: 'free', name: '自由水池', desc: '没有任何波源：直接点击或拖拽水面，戳出向外扩散的环形波包。', apply: (e) => e._set({ lambda: 6, sep: 30, amp: 3, mode: 0, mach: 0, c: 0.3, slitOn: false, slit: 6, lens: false, absorb: false, gamma: 0, L: 75, cut: 'z' }) },
    ];
  }

  defineActions() {
    return [
      { id: 'poke', label: '随机戳一下水面', primary: true, hint: '在随机位置激起一个环形波包', run: (e) => e.pokeRandom() },
      { id: 'stat', label: '重置强度统计', hint: '清空屏幕线的时间平均，重新测量条纹', run: (e) => e.resetStats() },
      { id: 'clear', label: '清空波场', run: (e) => e.clearWaves() },
    ];
  }

  defineTasks() {
    return [
      {
        id: 'fringes',
        title: '双源干涉',
        prompt: '选择"双源干涉"，调节源间距 d 与波长 λ，使屏幕线上出现至少 5 条明纹。',
        hint: '条纹间距 Δx ≈ λL/d：把 d 调小或把 λ 调大，条纹会变宽；屏幕距离 L 越大，能容纳的条纹越多。',
        explain: '两个同相点源到屏幕上某点的路程差 Δr = mλ 时相长干涉（明纹）。明纹位置近似为 x_m ≈ mλL/d，因此条纹间距 Δx = λL/d——波长越长、源越近、屏幕越远，条纹越宽。',
        check: (e) => {
          const n = e.m.count;
          return { done: e.params.mode === 2 && n >= 5, progress: Math.min(1, n / 5), note: e.params.mode === 2 ? `屏幕线上现有明纹 ${n} 条` : '请先选择"双源干涉"预设' };
        },
      },
      {
        id: 'spacing',
        title: '测量条纹间距',
        prompt: '测量屏幕线上的条纹间距，并与理论值 λL/d 比较（偏差 < 5%）。',
        hint: '远场条件：源间距 d 要明显小于屏幕距离 L，且 d ≳ 6λ（否则高级次条纹会系统性偏宽）。可把 L 调到 80 cm 以上、d 调到 40 cm 左右。',
        explain: '精确的明纹位置是 x_m = mλL/√(d² − m²λ²)，只有 mλ ≪ d 时才近似为 mλL/d。读数里的"间距相对偏差"就是实测值与 λL/d 的差别，它随 mλ/d 增大而增大——这正是远场近似的适用条件。',
        check: (e) => {
          const q = e.params;
          const th = e.theorySpacing();
          const meas = e.m.spacing;
          const far = q.L > 2 * q.sep;
          const dev = th > 0 && meas > 0 ? Math.abs(meas - th) / th : 1;
          return {
            done: q.mode === 2 && e.m.count >= 3 && far && dev < 0.05,
            progress: e.m.count < 3 ? e.m.count / 3 : Math.max(0, 1 - dev / 0.05),
            note: !far ? `远场条件未满足：L = ${q.L} cm 应大于 2d = ${(2 * q.sep).toFixed(0)} cm` : `实测 ${(meas * 100).toFixed(2)} cm，理论 ${(th * 100).toFixed(2)} cm，偏差 ${(dev * 100).toFixed(1)}%`,
          };
        },
      },
      {
        id: 'doppler',
        title: '多普勒效应',
        prompt: '让声源速度 v/c ≥ 0.5，验证声源正前方的波长被压缩：实测 λ′ ≈ λ(1 − v/c)（偏差 < 10%）。',
        hint: '选择"多普勒效应"预设（λ = 12 cm、v/c = 0.6）。波长越长，压缩后的波面分辨得越清楚；声源停住后前方波长会恢复成 λ。',
        explain: '声源每振动一次就发出一个波面。声源以 v 向前运动时，相邻波面的间距缩短为 λ′ = λ − v·T = λ(1 − v/c)，后方则拉长为 λ(1 + v/c)。当 v → c 时前方波面挤成一条线（马赫锥）。',
        check: (e) => {
          const q = e.params;
          const lam = q.lambda / 100;
          const th = lam * (1 - q.mach);
          const meas = e.m.doppler;
          const dev = meas > 0 ? Math.abs(meas - th) / th : 1;
          const moving = !!e.srcA && e.srcA.vx !== 0;
          return {
            done: q.mode === 1 && q.mach >= 0.5 && moving && e.m.dopplerOk && dev < 0.1,
            progress: q.mach < 0.5 ? (q.mach / 0.5) * 0.5 : e.m.dopplerOk ? Math.max(0, 1 - dev / 0.1) : 0.5,
            note: !moving ? '声源已停下，请重置实验' : e.m.dopplerOk ? `实测 λ′ = ${(meas * 100).toFixed(2)} cm，理论 ${(th * 100).toFixed(2)} cm，偏差 ${(dev * 100).toFixed(1)}%` : '等待前方波列建立…',
          };
        },
      },
      {
        id: 'diffract',
        title: '单缝衍射',
        prompt: '打开单缝挡板，把缝宽 a 调到 1.5λ 以下，观察波绕进几何阴影区（阴影区内振幅超过入射振幅的 10%）。',
        hint: '选择"单缝衍射"预设后把缝宽滑块向左拖。探测点位于缝边缘外侧 6 cm、挡板后方 25 cm 处，正好在几何阴影区里。',
        explain: '几何光学认为缝后的"影子"里没有波，但波是相位叠加：缝上每一点都是一个次波源（惠更斯原理），它们向各个方向传播。缝越窄（a ≲ λ），各次波源越接近一个点源，衍射越明显，波能绕到阴影深处。',
        check: (e) => {
          const q = e.params;
          const ratio = e.m.shadowRatio;
          const ok = q.slitOn && q.slit <= 1.5 * q.lambda;
          return {
            done: ok && ratio > 0.1,
            progress: !q.slitOn ? 0 : ok ? Math.min(1, ratio / 0.1) : Math.max(0, 1 - (q.slit / q.lambda - 1.5)),
            note: q.slitOn ? `缝宽 a = ${q.slit.toFixed(1)} cm = ${(q.slit / q.lambda).toFixed(2)}λ，阴影区/入射振幅 = ${(ratio * 100).toFixed(0)}%` : '请先打开"单缝挡板"',
          };
        },
      },
    ];
  }

  defineKnowledge() {
    return [
      {
        title: '波动方程',
        html: `水面的微小振动满足二维波动方程：
        <div class="formula">u<sub>tt</sub> = ∇·( c²(x,y) ∇u ) − γ u<sub>t</sub> + s(x,y,t)</div>
        其中 u 是水面高度，c 是波速，γ 是阻尼，s 是振源。本实验在 ${N}×${N} 网格上用<b>蛙跳格式</b>做显式差分：时间二阶导用三点差分，空间用 <b>9 点各向同性拉普拉斯算子</b>（边权 2/3、对角权 1/6、中心 −10/3），其各向同性误差只出现在 k⁴ 阶，因此点源的波前始终保持圆形。`,
      },
      {
        title: '双源干涉',
        html: `两个同相点源到屏幕上某点的路程差为 Δr。当 Δr = mλ 时两列波相长干涉，出现<b>明纹</b>：
        <div class="formula">x<sub>m</sub> ≈ m·λL/d ， Δx = λL/d</div>
        精确解为 x<sub>m</sub> = mλL/√(d² − m²λ²)，只有在 <b>mλ ≪ d</b>（远场近似）时才退化为上式。实验中把 d 调大、λ 调小，就能看到高级次条纹系统性地变宽——这正是偏离远场近似的信号。`,
      },
      {
        title: '衍射与惠更斯原理',
        html: `缝后"几何阴影区"里没有波吗？惠更斯原理说：<b>波前上的每一点都是一个次波源</b>。缝上各点发出的次波向各个方向传播，叠加后在阴影区形成非零的波场。
        <div class="formula">a ≲ λ 时衍射显著；a ≫ λ 时波几乎沿直线传播</div>
        缝越窄，缝上各点越接近同一个点源，衍射图样越接近点源的圆形波。`,
      },
      {
        title: '多普勒效应',
        html: `声源每振动一次就向外发出一个波面。若声源以速度 v 向前运动，相邻两个波面的间距缩短：
        <div class="formula">λ′<sub>前</sub> = λ(1 − v/c) ， λ′<sub>后</sub> = λ(1 + v/c)</div>
        v → c 时前方波面被压缩成一条线，形成<b>马赫锥</b>；v > c 时波源"超音速"，波面只能落在锥面之后。`,
      },
      {
        title: '折射与透镜',
        html: `波速由介质决定。圆形区域内波速较慢（相当于折射率 n = c₀/c > 1），平面波进入后波长变短、波面发生弯曲，整体效果与光学中的<b>凸透镜</b>相同：
        <div class="formula">f ≈ nR / (2(n − 1))</div>
        本实验的透镜 n = 1.65、R = 19 cm，焦点约在透镜中心前方 24 cm 处。槽底投影屏上的明暗图样（纹影图）正是波面会聚光线的结果：波峰像凸透镜一样把光会聚成亮纹。`,
      },
      {
        title: '驻波与能量',
        html: `关闭吸收边界后，池壁把波完全反射。反射波与入射波叠加形成<b>驻波</b>：某些位置始终不动（波节），某些位置振幅最大（波腹），相邻波节间距为 λ/2。
        <div class="formula">E = ∫ ( ½u<sub>t</sub>² + ½c²|∇u|² ) dA</div>
        "波场能量"读数给出动能与势能之和。无源无阻尼时它应当守恒；打开阻尼或吸收边界后能量单调下降。`,
      },
    ];
  }

  defineExtensions() {
    return [
      { q: '为什么缝越窄衍射越明显，而不是越宽？', a: '缝越宽，缝上各点发出的次波在偏离轴线的方向上相互抵消（只有轴线附近相位一致），波就沿直线传播；缝越窄，各点相位差越小，次波几乎同相地朝各个方向传播，于是波绕进阴影区。这与"障碍物尺寸与波长相当"时衍射最显著是同一回事。' },
      { q: '把波速 c 调大，条纹会变宽还是变窄？', a: '不变。条纹间距 Δx = λL/d 只取决于波长、源间距与屏幕距离。波速变大而波长不变时，频率 f = c/λ 升高，图样建立得更快，但条纹位置不变。可以验证：把 c 从 0.3 调到 0.4，条纹间距读数基本不变。' },
      { q: '为什么关掉吸收边界后水面会"晃"起来？', a: '池壁对波是全反射的（Neumann 边界条件，u 的法向导数为零）。反射波在池内来回叠加，形成驻波并可能与某些本征频率共振，振幅越晃越大。真实的波动槽会在池壁铺上吸波材料，正是为了避免这种反射。' },
      { q: '多普勒效应中，声源超过波速会怎样？', a: '本实验把 v/c 限制在 0.8 以内。若 v > c，前方波面会挤成一个锥面（马赫锥），锥角满足 sin θ = c/v，锥内没有波——这正是超音速飞行器"音爆"的来源。' },
      { q: '纹影图为什么是明暗相间的？', a: '槽底的白屏接收从上方射下的光。波峰处水面下凹、光线被会聚（亮），波谷处光线被发散（暗），亮度大致正比于 −∇²u。这就是真实波动槽里看到的"波纹投影"。' },
    ];
  }

  defineGraphs() {
    const cut = new CustomPlot({
      title: '截面波形 u',
      height: 150,
      xLabel: '位置 (cm)',
      yLabel: 'mm',
      draw: (g, w, h, exp) => exp._drawCut(g, w, h, cut),
    });
    const inten = new CustomPlot({
      title: '屏幕线时间平均强度 ⟨u²⟩ 与明纹',
      height: 158,
      xLabel: 'x (cm)',
      yLabel: 'mm²',
      draw: (g, w, h, exp) => exp._drawIntensity(g, w, h, inten),
    });
    return [
      cut,
      inten,
      new LinePlot({
        title: '探测点位移',
        window: 8,
        yLabel: 'mm',
        xLabel: 't (s)',
        height: 150,
        series: [{ label: '探测点 u', color: PALETTE.teal, get: (e) => e.state[4] * 1000 }],
      }),
      new LinePlot({
        title: '波场能量',
        window: 30,
        yLabel: 'a.u.',
        xLabel: 't (s)',
        height: 150,
        sampleEvery: 0.14,
        series: [
          { label: '动能', color: PALETTE.cyan, get: (e) => e.state[9] * 1e6 },
          { label: '势能', color: PALETTE.amber, get: (e) => e.state[10] * 1e6 },
          { label: '总能', color: PALETTE.white, get: (e) => e.state[8] * 1e6 },
        ],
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

  build() {
    const { mat } = this.ctx;
    const f = this.field;
    this.allocState(12);

    // —— 波场贴图：当前时刻 / 上一时刻（顶点位移）——
    const linear = !!this.ctx.renderer?.extensions?.has?.('OES_texture_float_linear');
    const filt = linear ? THREE.LinearFilter : THREE.NearestFilter;
    const mkTex = () => {
      const t = new THREE.DataTexture(new Float32Array(N * N), N, N, THREE.RedFormat, THREE.FloatType);
      t.minFilter = t.magFilter = filt;
      t.needsUpdate = true;
      return t;
    };
    this.texCur = mkTex();
    this.texPrev = mkTex();
    this._mix = new Float32Array(f.n);
    this._lap = new Float32Array(N * N);
    // 槽底纹影图（∇²u → 明暗）
    this.causticTex = new THREE.DataTexture(new Uint8Array(N * N * 4), N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
    this.causticTex.colorSpace = THREE.SRGBColorSpace;
    this.causticTex.minFilter = this.causticTex.magFilter = THREE.LinearFilter;
    this._causticPx = new Uint32Array(this.causticTex.image.data.buffer);

    // —— 水面 ——
    this.waterU = {
      tCur: { value: this.texCur },
      tPrev: { value: this.texPrev },
      uAlpha: { value: 1 },
      uGain: { value: GAIN },
      uClamp: { value: CLAMP },
      uTexel: { value: 1 / N },
      uSize: { value: WATER },
    };
    const waterMat = new THREE.MeshPhysicalMaterial({
      color: 0x0b2c40,
      roughness: 0.16,
      metalness: 0,
      clearcoat: 0.25,
      clearcoatRoughness: 0.1,
      transparent: true,
      opacity: 0.8,
      envMapIntensity: 0.32,
      ior: 1.33,
    });
    waterMat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.waterU);
      const head = /* glsl */ `
        uniform sampler2D tCur;
        uniform sampler2D tPrev;
        uniform float uAlpha;
        uniform float uGain;
        uniform float uClamp;
        varying vec2 vWUv;
        varying float vWH;
        float waveH(vec2 uv) {
          float h = mix(texture2D(tPrev, uv).r, texture2D(tCur, uv).r, uAlpha);
          return uGain * uClamp * tanh(h / uClamp);
        }`;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${head}`)
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vWUv = uv;
          vWH = waveH(uv);
          transformed.y += vWH;`
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          ${head}
          uniform float uTexel;
          uniform float uSize;`
        )
        .replace(
          '#include <normal_fragment_begin>',
          `float faceDirection = gl_FrontFacing ? 1.0 : -1.0;
          float hL = waveH(vWUv - vec2(uTexel, 0.0));
          float hR = waveH(vWUv + vec2(uTexel, 0.0));
          float hD = waveH(vWUv - vec2(0.0, uTexel));
          float hU = waveH(vWUv + vec2(0.0, uTexel));
          vec2 wGrad = vec2(hR - hL, hU - hD) / (2.0 * uTexel * uSize);
          vec3 normal = normalize(mat3(viewMatrix) * normalize(vec3(-wGrad.x, 1.0, -wGrad.y)));
          vec3 nonPerturbedNormal = normal;`
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          diffuseColor.rgb *= 1.0 + vWH * 16.0;`
        );
    };
    waterMat.customProgramCacheKey = () => 'waves-water';
    this.water = this._mesh(buildGridGeometry(), waterMat, false, true);
    this.water.position.y = SURF_Y;
    this.water.renderOrder = 3;
    // 水面拾取面（两三角形，避免对 10 万面的水面做射线检测）
    this.waterHit = new THREE.Mesh(quadXZ(WATER), new THREE.MeshBasicMaterial({ visible: false }));
    this.waterHit.position.y = SURF_Y;
    this.root.add(this.waterHit);

    // —— 槽底白色投影屏（纹影图）——
    const screenMat = new THREE.MeshStandardMaterial({
      map: this.causticTex,
      emissive: 0xffffff,
      emissiveMap: this.causticTex,
      emissiveIntensity: 0.62,
      roughness: 0.9,
      metalness: 0,
    });
    this.bottom = this._mesh(quadXZ(WATER - 0.004), screenMat, false, true);
    this.bottom.position.y = BASE_Y + 0.004;

    // —— 玻璃水槽与金属框架 ——
    const half = WATER / 2;
    const wallH = 0.135;
    const glassGeo = new THREE.BoxGeometry(WATER + 0.012, wallH, 0.008);
    for (const s of [-1, 1]) {
      const w1 = this._mesh(glassGeo, mat.glass, false, false);
      w1.position.set(0, BASE_Y + wallH / 2, s * (half + 0.006));
      const w2 = this._mesh(glassGeo, mat.glass, false, false);
      w2.rotation.y = Math.PI / 2;
      w2.position.set(s * (half + 0.006), BASE_Y + wallH / 2, 0);
    }
    const postGeo = new THREE.BoxGeometry(0.03, wallH + 0.03, 0.03);
    const railGeo = new THREE.BoxGeometry(WATER + 0.06, 0.014, 0.03);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const p = this._mesh(postGeo, mat.aluminum);
        p.position.set(sx * (half + 0.02), BASE_Y + wallH / 2, sz * (half + 0.02));
      }
    }
    for (const y of [BASE_Y + 0.007, BASE_Y + wallH + 0.007]) {
      for (const s of [-1, 1]) {
        const r1 = this._mesh(railGeo, mat.aluminum);
        r1.position.set(0, y, s * (half + 0.02));
        const r2 = this._mesh(railGeo, mat.aluminum);
        r2.rotation.y = Math.PI / 2;
        r2.position.set(s * (half + 0.02), y, 0);
      }
    }
    const plate = this._mesh(new THREE.BoxGeometry(WATER + 0.07, 0.012, WATER + 0.07), mat.darkMetal);
    plate.position.y = BASE_Y - 0.006;
    const footGeo = new THREE.CylinderGeometry(0.022, 0.026, BASE_Y - 0.012, 20);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const ft = this._mesh(footGeo, mat.rubber);
        ft.position.set(sx * (half - 0.04), (BASE_Y - 0.012) / 2, sz * (half - 0.04));
      }
    }
    // 排水阀与线缆
    const valve = this._mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.05, 16).rotateZ(Math.PI / 2), mat.brass);
    valve.position.set(half + 0.045, BASE_Y + 0.02, half - 0.12);
    const knob = this._mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.012, 18), mat.plasticRed);
    knob.position.set(half + 0.075, BASE_Y + 0.02, half - 0.12);

    // —— 龙门架（横梁沿 x，悬挂振源探针）——
    const beamY = 0.45;
    const postH = beamY;
    const gPostGeo = new THREE.CylinderGeometry(0.013, 0.013, postH, 24);
    for (const s of [-1, 1]) {
      const p = this._mesh(gPostGeo, mat.steel);
      p.position.set(s * 0.75, postH / 2, Z_SRC);
      const b = this._mesh(new THREE.BoxGeometry(0.11, 0.028, 0.11), mat.blackAnodized);
      b.position.set(s * 0.75, 0.014, Z_SRC);
      const cap = this._mesh(new THREE.BoxGeometry(0.05, 0.05, 0.05), mat.blackAnodized);
      cap.position.set(s * 0.75, beamY, Z_SRC);
    }
    this.beam = this._mesh(new THREE.BoxGeometry(1.54, 0.032, 0.036), mat.aluminum);
    this.beam.position.set(0, beamY, Z_SRC);
    const ruler = new THREE.Mesh(
      new THREE.PlaneGeometry(1.5, 0.028),
      new THREE.MeshStandardMaterial({ map: drawnTexture(drawRuler, { w: 2048, h: 40 }), roughness: 0.5, metalness: 0.2 })
    );
    ruler.position.set(0, beamY, Z_SRC + 0.0185);
    this.root.add(ruler);

    // 顶灯：灯臂 + 灯头 + 聚光
    const arm = this._mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.34, 14).rotateX(Math.PI / 2), mat.steel);
    arm.position.set(0, beamY + 0.06, Z_SRC + 0.17);
    const stem = this._mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.08, 14), mat.steel);
    stem.position.set(0, beamY + 0.03, Z_SRC);
    const lamp = this._mesh(new THREE.CylinderGeometry(0.05, 0.075, 0.06, 32), mat.blackAnodized);
    lamp.position.set(0, beamY + 0.05, Z_SRC + 0.34);
    const lampGlow = this._mesh(new THREE.CylinderGeometry(0.066, 0.066, 0.004, 32), mat.glowWarm, false, false);
    lampGlow.position.set(0, beamY + 0.018, Z_SRC + 0.34);
    const spot = new THREE.SpotLight(0xfff2dc, 5, 2.2, 0.72, 0.6, 1.6);
    spot.position.set(0, beamY + 0.02, Z_SRC + 0.34);
    spot.target.position.set(0, SURF_Y, Z_SRC + 0.34);
    this.root.add(spot, spot.target);

    // 振源探针（细杆 + 小球）
    const rodGeo = new THREE.CylinderGeometry(0.0022, 0.0022, 1, 12).translate(0, 0.5, 0);
    const ballGeo = new THREE.SphereGeometry(0.0085, 24, 16);
    const carGeo = new THREE.BoxGeometry(0.042, 0.03, 0.05);
    const hitGeo = new THREE.SphereGeometry(0.035, 12, 8);
    const hitMat = new THREE.MeshBasicMaterial({ visible: false });
    this.ballMat = mat.brass.clone();
    this.ballMat.userData.shared = false;
    const mkProbe = () => {
      const car = this._mesh(carGeo, mat.blackAnodized);
      const rod = this._mesh(rodGeo, mat.carbon);
      const ball = this._mesh(ballGeo, this.ballMat);
      const hit = new THREE.Mesh(hitGeo, hitMat);
      this.root.add(hit);
      return { car, rod, ball, hit };
    };
    this.probeA = mkProbe();
    this.probeB = mkProbe();
    this.lineBar = this._mesh(new THREE.BoxGeometry(WATER - 0.02, 0.006, 0.006), mat.glowCyan, false, false);
    this.lineBar.position.set(0, SURF_Y + 0.02, Z_SRC);

    // —— 单缝挡板 ——
    const barGeo = new THREE.BoxGeometry(1, BAR_H, 0.008);
    this.barL = this._mesh(barGeo, mat.blackAnodized);
    this.barR = this._mesh(barGeo, mat.blackAnodized);

    // —— 折射透镜 ——
    const lensGeo = new THREE.CylinderGeometry(LENS.r, LENS.r, 0.012, 64);
    this.lensMesh = this._mesh(lensGeo, mat.glass, false, false);
    this.lensMesh.position.set(LENS.x, SURF_Y - 0.004, LENS.z);
    this.lensRim = this._mesh(new THREE.TorusGeometry(LENS.r, 0.003, 10, 96).rotateX(Math.PI / 2), mat.brass);
    this.lensRim.position.set(LENS.x, SURF_Y + 0.002, LENS.z);

    // —— 屏幕线（全息）——
    this.screenLine = new THREE.Mesh(new THREE.BoxGeometry(WATER - 0.04, 0.002, 0.003), mat.glowCyan);
    this.root.add(this.screenLine);
    this.screenHolo = new THREE.Mesh(new THREE.PlaneGeometry(WATER - 0.04, 0.09), holoMaterial({ color: 0x6fe6ff, opacity: 0.32, rim: 1.2, scan: 0.35 }));
    this.root.add(this.screenHolo);

    // —— 探测点（测振探头）——
    this.probeStand = this._mesh(new THREE.BoxGeometry(0.05, 0.03, 0.05), mat.blackAnodized);
    this.probeArm = this._mesh(new THREE.CylinderGeometry(0.004, 0.004, 1, 12).rotateX(Math.PI / 2), mat.steel);
    this.probeRod = this._mesh(rodGeo, mat.carbon);
    this.probeBall = this._mesh(new THREE.SphereGeometry(0.006, 20, 14), mat.glowTeal, false, false);
    this.probeRing = new THREE.Mesh(new THREE.RingGeometry(0.014, 0.017, 40).rotateX(-Math.PI / 2), mat.glowTeal);
    this.root.add(this.probeRing);

    // —— 矢量与轨迹 ——
    this.velArrow = new VectorArrow({ color: 0xffb454, radius: 0.004, headLength: 0.04, headRadius: 0.012 });
    this.rayA = new VectorArrow({ color: 0x6fe6ff, radius: 0.0028, headLength: 0.03, headRadius: 0.009, opacity: 0.85 });
    this.rayB = new VectorArrow({ color: 0x6fe6ff, radius: 0.0028, headLength: 0.03, headRadius: 0.009, opacity: 0.85 });
    this.root.add(this.velArrow.group, this.rayA.group, this.rayB.group);
    this.srcTrail = new Trail({ max: 600, color: 0xffb454, width: 2.2, fade: true, minStep: 0.004 });
    this.root.add(this.srcTrail.line);

    // —— 空间标签 ——
    const L = this.ctx.labels;
    const world = (x, y, z) => _w.set(x, y + LAB.benchY, z);
    this.labLam = L.add({ text: () => `λ = ${this.params.lambda.toFixed(1)} cm`, position: () => world(-0.52, beamY + 0.07, Z_SRC), color: 'cyan', cls: 'plain', offset: [0, -4] });
    this.labSep = L.add({ text: () => `d = ${this.params.sep.toFixed(1)} cm`, position: () => world(0, beamY + 0.03, Z_SRC), color: 'amber', offset: [0, -8] });
    this.labSlit = L.add({ text: () => `a = ${this.params.slit.toFixed(1)} cm`, position: () => world(this.params.slit / 200 + 0.05, SURF_Y + 0.1, Z_BAR), color: 'magenta', cls: 'plain', offset: [0, -4] });
    this.labLen = L.add({ text: () => `L = ${this.params.L.toFixed(0)} cm`, position: () => world(-0.5, SURF_Y + 0.07, this._screenZ()), color: 'cyan', cls: 'plain', offset: [0, -4] });
    this.labFringe = L.add({ text: () => (this.m.spacing > 0 ? `Δx = ${(this.m.spacing * 100).toFixed(1)} cm` : 'Δx = —'), position: () => world(0.42, SURF_Y + 0.07, this._screenZ()), color: 'green', offset: [0, -6] });
    this.labProbe = L.add({ text: () => `u = ${(this.state[4] * 1000).toFixed(2)} mm`, position: () => world(0.05, SURF_Y + 0.06, this._screenZ()), color: 'teal', cls: 'plain', offset: [0, -4] });
    this._labels.push(this.labLam, this.labSep, this.labSlit, this.labLen, this.labFringe, this.labProbe);

    // —— 拖拽：水面"戳"波包 ——
    const waterPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -(LAB.benchY + SURF_Y));
    this.ctx.drag.add(this.waterHit, {
      plane: waterPlane,
      keepOffset: false,
      cursor: 'crosshair',
      onStart: (pt) => {
        this._wasPaused = this.ctx.app.sim.paused;
        this.ctx.app.sim.paused = true;
        this._pokeAt(pt);
      },
      onDrag: (pt) => this._pokeAt(pt),
      onEnd: () => {
        this.ctx.app.sim.paused = this._wasPaused;
        this.ctx.app.ui.syncTransport();
      },
      onHover: () => {},
    });
    // —— 拖拽：振源探针 ——
    for (const [pr, which] of [
      [this.probeA, 'A'],
      [this.probeB, 'B'],
    ]) {
      this.ctx.drag.add(pr.hit, {
        plane: waterPlane,
        keepOffset: false,
        onStart: () => {
          this._wasPaused = this.ctx.app.sim.paused;
          this.ctx.app.sim.paused = true;
        },
        onDrag: (pt) => this._dragSource(which, pt),
        onEnd: () => {
          this.ctx.app.sim.paused = this._wasPaused;
          this.ctx.app.ui.syncTransport();
        },
        onHover: (on) => this.ballMat.emissive.setScalar(on ? 0.22 : 0),
      });
    }

    this._layoutSources();
    this._layoutBarrier();
    this._layoutScreen();
    this._layoutLens();
  }

  _screenZ() {
    return Z_SRC + this.params.L / 100;
  }

  /** 源间距滑块变化：把两个点源对称排开（仅双点源模式） */
  _layoutSources() {
    if (!this.probeA || this._dragSep || this.params.mode !== 2) return;
    const q = this.params;
    const d = q.sep / 100;
    const y = gx(Z_SRC);
    const lim = WATER / 2 - SPONGE * DX - 0.03;
    const xa = Math.max(-lim, Math.min(lim, -d / 2));
    const xb = Math.max(-lim, Math.min(lim, d / 2));
    if (this.srcA) {
      this.srcA.x = gx(xa);
      this.srcA.y = y;
      this.state[0] = this.srcA.x;
      this.state[1] = y;
    }
    if (this.srcB) {
      this.srcB.x = gx(xb);
      this.srcB.y = y;
      this.state[2] = this.srcB.x;
      this.state[3] = y;
    }
  }

  _calibrate() {
    const f = this.field;
    for (const s of f.sources) {
      s.amp = this.params.amp / 1000;
      P.calibrateSource(f, s);
    }
  }

  _onMach(v) {
    if (v > 0 && this.params.mode !== 1) {
      this.params.mode = 1;
      this.ctx.ui?.onParamChanged?.('mode', 1);
    }
  }

  _layoutBarrier() {
    if (!this.barL) return;
    const on = this.params.slitOn;
    this.barL.visible = on;
    this.barR.visible = on;
    this.labSlit?.setVisible(on && this.show.labels);
    if (!on) return;
    const a = this.params.slit / 100;
    const half = WATER / 2;
    const len = Math.max(0.01, half - a / 2);
    this.barL.scale.set(len, BAR_H, 1);
    this.barL.position.set(-(a / 2 + len / 2), BASE_Y + BAR_H / 2, Z_BAR);
    this.barR.scale.set(len, BAR_H, 1);
    this.barR.position.set(a / 2 + len / 2, BASE_Y + BAR_H / 2, Z_BAR);
  }

  _layoutLens() {
    if (!this.lensMesh) return;
    const on = this.params.lens;
    this.lensMesh.visible = on;
    this.lensRim.visible = on;
  }

  _layoutScreen() {
    if (!this.screenLine) return;
    const f = this.field;
    const z = this._screenZ();
    const y = gx(z);
    const m = SPONGE + 2;
    if (!this.screen) {
      this.screen = P.createScreen(f, 1 + m, y, N - m, y, 240, 1.2);
      f.screens.length = 0;
      f.screens.push(this.screen);
    } else {
      const sc = this.screen;
      sc.x0 = 1 + m;
      sc.x1 = N - m;
      sc.y0 = sc.y1 = y;
      sc.len = Math.hypot(sc.x1 - sc.x0, 0);
      for (let i = 0; i < sc.n; i++) {
        const s = i / (sc.n - 1);
        sc.xs[i] = sc.x0 + (sc.x1 - sc.x0) * s;
        sc.ys[i] = y;
      }
      P.clearScreen(sc);
    }
    this.screenLine.position.set(0, SURF_Y + 0.002, z);
    this.screenHolo.position.set(0, SURF_Y + 0.045, z);
    // 探测点：立柱在槽前沿，横臂伸到屏幕线
    const armY = SURF_Y + 0.072;
    this.probeStand.position.set(0, armY, WATER / 2 + 0.035);
    this.probeBall.position.set(0, SURF_Y + 0.012, z);
    this.probeRing.position.set(0, SURF_Y + 0.003, z);
    this.probeRod.position.set(0, SURF_Y + 0.012, z);
    this.probeRod.scale.set(1, armY - SURF_Y - 0.012, 1);
    const armLen = WATER / 2 + 0.035 - z;
    this.probeArm.scale.set(1, 1, armLen);
    this.probeArm.position.set(0, armY, z + armLen / 2);
    this._resetProbes();
  }

  _resetProbes() {
    const q = this.params;
    this.probeGx = gx(0);
    this.probeGy = gx(this._screenZ());
    this.incGx = gx(0);
    this.incGy = gx(Z_BAR) - 0.1 / DX;
    this.shadowGx = gx(q.slit / 200 + 0.06);
    this.shadowGy = gx(Z_BAR) + 0.25 / DX;
  }

  // ------------------------------------------------------------------ 物理
  _initState() {
    const q = this.params;
    const f = this.field;
    const c = q.c;
    this.physicsDt = (S_NUM * DX) / c;
    f.dt = this.physicsDt;
    f.t = 0;
    f.gamma = q.gamma;
    P.clearField(f);
    P.setWaveSpeed(f, c);
    P.setSponge(f, q.absorb ? SPONGE : 0, SPONGE_SIGMA);
    P.clearSolids(f);
    if (q.slitOn) P.setBarrier(f, gx(Z_BAR), q.slit / 200 / DX, 2);
    if (q.lens) P.setLens(f, gx(LENS.x), gx(LENS.z), LENS.r / DX, LENS.r / DX, LENS.n);
    P.rebuildLinks(f);

    // 源
    f.sources.length = 0;
    this.srcA = null;
    this.srcB = null;
    this.srcLine = null;
    const lam = q.lambda / 100;
    const freq = c / lam;
    const tau = (4 * lam) / c;
    const amp = q.amp / 1000;
    const ys = gx(Z_SRC);
    const vx = q.mach > 0 ? (q.mach * c) / DX : 0;
    this._srcVx = vx;
    this._srcX0 = q.mach > 0 ? gx(-0.5) : gx(0);
    if (q.mode === 1) {
      this.srcA = P.addSource(f, { x: q.mach > 0 ? gx(-0.5) : gx(0), y: ys, amp, freq, sigma: SIG, tau, vx, x1: gx(0.25) });
    } else if (q.mode === 2) {
      const d = q.sep / 100;
      this.srcA = P.addSource(f, { x: gx(-d / 2), y: ys, amp, freq, sigma: SIG, tau });
      this.srcB = P.addSource(f, { x: gx(d / 2), y: ys, amp, freq, sigma: SIG, tau });
    } else if (q.mode === 3) {
      this.srcLine = P.addSource(f, { type: 'line', x: gx(0), y: ys, amp, freq, sigma: SIG, tau });
    }

    // 屏幕线与探测点
    this._layoutScreen();
    this._resetStats();

    // 状态量
    const s = this.state;
    s[0] = this.srcA ? this.srcA.x : 0;
    s[1] = this.srcA ? this.srcA.y : 0;
    s[2] = this.srcB ? this.srcB.x : 0;
    s[3] = this.srcB ? this.srcB.y : 0;
    for (let i = 4; i < s.length; i++) s[i] = 0;
    this._stepCount = 0;
    this.m.count = 0;
    this.m.spacing = 0;
    this.m.positions = [];
    this.m.doppler = 0;
    this.m.dopplerOk = false;
    this.m.shadowRatio = 0;
    this._layoutSources();
    this._layoutBarrier();
    this._layoutLens();
    this._updateVisuals(1);
  }

  _resetStats() {
    if (this.screen) P.clearScreen(this.screen);
    const s = this.state;
    s[5] = 0;
    s[6] = 0;
    s[7] = 0;
    this.m.count = 0;
    this.m.spacing = 0;
    this.m.positions = [];
    this.m.profile = null;
  }

  _afterReset() {
    this.srcTrail?.reset();
    this._lapRef = 1e-4;
  }

  _step(h) {
    const f = this.field;
    const s = this.state;
    P.step(f);
    // 振源电机的嗡鸣：有波源且振幅不为零时才响，振幅越大越响
    const amp = this.params.mode > 0 ? this.params.amp : 0;
    this.ctx.audio?.hum?.('waves', { freq: 50, gain: amp > 0 ? 0.006 + 0.014 * Math.min(1, amp / 8) : 0 });
    this._stepCount++;
    if (this._stepCount % MEAN_EVERY === 0) P.removeMean(f);
    if (this.srcA) {
      s[0] = this.srcA.x;
      s[1] = this.srcA.y;
    }
    if (this.srcB) {
      s[2] = this.srcB.x;
      s[3] = this.srcB.y;
    }
    // 探测点：瞬时位移与振幅包络（⟨u²⟩ 的滑动平均）
    const up = P.sample(f, this.probeGx, this.probeGy);
    s[4] = up;
    const k = 1 - Math.exp(-h / 0.6);
    s[5] += (up * up - s[5]) * k;
    s[6] += (P.sample(f, this.incGx, this.incGy) ** 2 - s[6]) * k;
    s[7] += (P.sample(f, this.shadowGx, this.shadowGy) ** 2 - s[7]) * k;
    if (this._stepCount % STAT_EVERY === 0) {
      const e = P.energy(f);
      s[8] = e.total;
      s[9] = e.kinetic;
      s[10] = e.potential;
      s[11] = P.maxAbs(f);
      this._measure();
    }
  }

  /** 刷新诊断量：明纹分析与多普勒波长 */
  _measure() {
    const f = this.field;
    const m = this.m;
    const r = P.analyzeFringes(f, this.screen);
    m.count = r.count;
    m.spacing = r.spacing * DX;
    m.positions = r.positions.map((p) => wx(1 + SPONGE + 2) + p * DX);
    m.profile = r.profile;
    m.shadowRatio = this.state[6] > 0 ? Math.sqrt(this.state[7] / this.state[6]) : 0;
    const sA = this.srcA;
    if (sA && sA.vx !== 0) {
      const lam = this.params.lambda / 100;
      const lamC = lam / DX;
      const mach = this.params.mach;
      const front = this._srcX0 + (f.c / DX) * f.t - 3; // 最早的波前位置
      const x0 = sA.x + 1.5 * lamC * (1 - mach) + 2;
      const x1 = Math.min(sA.x + 9 * lamC, N - SPONGE - 2, front);
      if (x1 - x0 > 2.5 * lamC * (1 - mach)) {
        const w = P.wavelengthAlong(f, x0, sA.y, x1, sA.y, 400);
        m.doppler = w.lambda * DX;
        m.dopplerOk = w.count >= 2;
      } else {
        m.doppler = 0;
        m.dopplerOk = false;
      }
    } else {
      m.doppler = 0;
      m.dopplerOk = false;
    }
  }

  theorySpacing() {
    const q = this.params;
    return ((q.lambda / 100) * (q.L / 100)) / (q.sep / 100);
  }

  // ------------------------------------------------------------------ 交互
  _pokeAt(pt) {
    const f = this.field;
    const x = gx(pt.x);
    const y = gx(pt.z);
    if (x < 2 || x > N - 1 || y < 2 || y > N - 1) return;
    P.poke(f, x, y, (this.params.amp / 1000) * 1.2, 3.2);
  }

  pokeRandom() {
    const f = this.field;
    const m = SPONGE + 6;
    const x = m + Math.random() * (N - 2 * m);
    const y = m + Math.random() * (N - 2 * m);
    P.poke(f, x, y, (this.params.amp / 1000) * 1.6, 3.6);
    this.ctx.ui.toast(`已在水面 (${(wx(x) * 100).toFixed(0)}, ${(wx(y) * 100).toFixed(0)}) cm 处戳出波包`, 'info');
  }

  clearWaves() {
    P.clearField(this.field);
    this._resetStats();
    this.ctx.ui.toast('波场已清空', 'info');
  }

  resetStats() {
    this._resetStats();
    this.ctx.ui.toast('屏幕线强度统计已重置', 'info');
  }

  _dragSource(which, pt) {
    const lim = WATER / 2 - SPONGE * DX - 0.03;
    const x = Math.max(-lim, Math.min(lim, pt.x));
    const g = gx(x);
    const src = which === 'A' ? this.srcA : this.srcB;
    if (!src) return;
    src.x = g;
    src.vx = 0;
    this._srcVx = 0;
    if (which === 'A') this.state[0] = g;
    else this.state[2] = g;
    if (this.srcA && this.srcB) {
      this._dragSep = true;
      this.setParam('sep', Math.abs(this.srcB.x - this.srcA.x) * DX * 100);
      this._dragSep = false;
    } else if (this.srcA && this.params.mach > 0) {
      this.setParam('mach', 0);
    }
  }

  onShowChange(key, v) {
    if (key === 'vectors') {
      this.velArrow.setVisible(v);
      this.rayA.setVisible(v);
      this.rayB.setVisible(v);
    } else if (key === 'trails') {
      this.srcTrail.setVisible(v);
    } else if (key === 'labels') {
      for (const l of this._labels) l.setVisible(v);
      this.labSlit.setVisible(v && this.params.slitOn);
    }
  }

  // ------------------------------------------------------------------ 画面同步
  _fillTex(arr, u) {
    const { W } = this.field;
    for (let j = 0; j < N; j++) arr.set(u.subarray((j + 1) * W + 1, (j + 1) * W + 1 + N), j * N);
  }

  _updateCaustic(alpha) {
    const f = this.field;
    P.mixField(f, this._mix, alpha);
    P.laplacian(f, this._lap, this._mix);
    const lap = this._lap;
    const n = lap.length;
    let sum = 0;
    for (let i = 0; i < n; i++) sum += lap[i] * lap[i];
    const rms = Math.sqrt(sum / n);
    this._lapRef += (Math.max(rms, 1e-9) - this._lapRef) * 0.1;
    const k = 1.25 / this._lapRef;
    const px = this._causticPx;
    for (let i = 0; i < n; i++) {
      const x = -lap[i] * k; // 波峰（∇²u < 0）会聚光线 → 亮
      const b = 0.5 + (0.5 * x) / (1 + Math.abs(x));
      const v = b <= 0 ? 0 : b >= 1 ? 255 : (b * 255) | 0;
      px[i] = 0xff000000 | (v << 16) | (v << 8) | v;
    }
    this.causticTex.needsUpdate = true;
  }

  _updateVisuals(alpha) {
    const q = this.params;
    const f = this.field;
    const t = f.t - (1 - alpha) * f.dt; // 与水面插值同步的时间
    const lam = q.lambda / 100;
    const omega = (2 * Math.PI * q.c) / lam;
    const bob = (q.amp / 1000) * GAIN * 0.9;
    const beamY = 0.45;
    const place = (pr, src) => {
      const on = !!src;
      pr.car.visible = pr.rod.visible = pr.ball.visible = pr.hit.visible = on;
      if (!on) return;
      const x = wx(src.x);
      pr.car.position.set(x, beamY - 0.012, Z_SRC);
      const tip = SURF_Y + 0.004 + bob * Math.sin(omega * t + src.phase);
      pr.rod.position.set(x, tip, Z_SRC);
      pr.rod.scale.set(1, beamY - 0.012 - tip, 1);
      pr.ball.position.set(x, tip, Z_SRC);
      pr.hit.position.set(x, SURF_Y + 0.03, Z_SRC);
    };
    place(this.probeA, this.srcA);
    place(this.probeB, this.srcB);
    this.lineBar.visible = !!this.srcLine;

    // 探测点
    const up = Math.max(-0.02, Math.min(0.02, this.state[4] * GAIN));
    this.probeBall.position.y = SURF_Y + 0.012 + up;
    this.probeRing.position.y = SURF_Y + 0.003 + up;

    // 矢量：声源速度 + 传播方向
    const sA = this.srcA;
    const two = q.mode === 2 && this.srcA && this.srcB;
    this.velArrow.setVisible(this.show.vectors && !!sA && sA.vx !== 0);
    if (sA && sA.vx !== 0) {
      _v.set(0.16 * q.mach + 0.02, 0, 0);
      this.velArrow.set(_w.set(wx(sA.x), SURF_Y + 0.03, wx(sA.y)), _v);
    }
    this.rayA.setVisible(this.show.vectors && two);
    this.rayB.setVisible(this.show.vectors && two);
    if (two) {
      const z = this._screenZ();
      for (const [arr, src] of [
        [this.rayA, this.srcA],
        [this.rayB, this.srcB],
      ]) {
        const x = wx(src.x);
        _v.set(0 - x, 0, z - wx(src.y)).multiplyScalar(0.32);
        arr.set(_w.set(x, SURF_Y + 0.012, wx(src.y)), _v);
      }
    }
    // 轨迹：运动声源的路径
    if (sA && this.show.trails) {
      this.srcTrail._push(wx(sA.x), SURF_Y + 0.006, wx(sA.y));
      this.srcTrail.update();
    }
  }

  sync(alpha) {
    const f = this.field;
    this.waterU.uAlpha.value = alpha;
    this._fillTex(this.texCur.image.data, f.u);
    this._fillTex(this.texPrev.image.data, f.uOld);
    this.texCur.needsUpdate = true;
    this.texPrev.needsUpdate = true;
    this._updateCaustic(alpha);
    this._updateVisuals(alpha);
  }

  // ------------------------------------------------------------------ 图像
  _drawCut(g, w, h, plot) {
    const f = this.field;
    const q = this.params;
    const m = SPONGE + 2;
    const n = 220;
    const along = q.cut === 'x';
    const prof = this._cutBuf && this._cutBuf.length === n ? this._cutBuf : (this._cutBuf = new Float32Array(n));
    if (along) {
      const y = gx(Z_SRC);
      P.profileAlong(f, 1 + m, y, N - m, y, n, prof);
    } else {
      const x = gx(0);
      P.profileAlong(f, x, 1 + m, x, N - m, n, prof);
    }
    const span = (N - 2 * m - 1) * DX * 100; // cm
    const half = span / 2;
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < n; i++) {
      const v = prof[i] * 1000;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    const pad = Math.max(0.4, (hi - lo) * 0.15);
    const xr = [-half, half];
    const yr = [lo - pad, hi + pad];
    const R = plot._axes(g, w, h, xr, yr, { xTicks: [-40, -20, 0, 20, 40], yTicks: null });
    g.save();
    g.beginPath();
    g.rect(R.x0, R.y0, R.pw, R.ph);
    g.clip();
    g.strokeStyle = PALETTE.cyan;
    g.lineWidth = 1.6;
    g.shadowColor = PALETTE.cyan;
    g.shadowBlur = 6;
    g.beginPath();
    for (let i = 0; i < n; i++) {
      const x = R.x0 + (R.pw * i) / (n - 1);
      const y = R.y0 + R.ph * (1 - (prof[i] * 1000 - yr[0]) / (yr[1] - yr[0]));
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.stroke();
    g.shadowBlur = 0;
    g.restore();
  }

  _drawIntensity(g, w, h, plot) {
    const sc = this.screen;
    if (!sc) return;
    const n = sc.n;
    const x0 = wx(sc.x0);
    const x1 = wx(sc.x1);
    const prof = this.m.profile || sc.acc;
    let hi = 0;
    for (let i = 0; i < n; i++) if (prof[i] > hi) hi = prof[i];
    const yr = [0, Math.max(hi * 1.15, 1e-9)];
    const xr = [x0 * 100, x1 * 100];
    const R = plot._axes(g, w, h, xr, yr, { xTicks: [-40, -20, 0, 20, 40], yTicks: null });
    g.save();
    g.beginPath();
    g.rect(R.x0, R.y0, R.pw, R.ph);
    g.clip();
    // 强度曲线
    g.beginPath();
    g.moveTo(R.x0, R.y0 + R.ph);
    for (let i = 0; i < n; i++) {
      const x = R.x0 + (R.pw * i) / (n - 1);
      const y = R.y0 + R.ph * (1 - prof[i] / yr[1]);
      g.lineTo(x, y);
    }
    g.lineTo(R.x0 + R.pw, R.y0 + R.ph);
    g.closePath();
    const grad = g.createLinearGradient(0, R.y0, 0, R.y0 + R.ph);
    grad.addColorStop(0, 'rgba(111, 230, 255, 0.34)');
    grad.addColorStop(1, 'rgba(111, 230, 255, 0.02)');
    g.fillStyle = grad;
    g.fill();
    g.strokeStyle = PALETTE.cyan;
    g.lineWidth = 1.6;
    g.shadowColor = PALETTE.cyan;
    g.shadowBlur = 6;
    g.beginPath();
    for (let i = 0; i < n; i++) {
      const x = R.x0 + (R.pw * i) / (n - 1);
      const y = R.y0 + R.ph * (1 - prof[i] / yr[1]);
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.stroke();
    g.shadowBlur = 0;
    // 明纹标记
    const xs = this.m.positions;
    g.strokeStyle = PALETTE.amber;
    g.fillStyle = PALETTE.amber;
    g.lineWidth = 1.2;
    g.font = '10px Bahnschrift, Consolas, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'bottom';
    for (let k = 0; k < xs.length; k++) {
      const x = R.x0 + (R.pw * (xs[k] * 100 - xr[0])) / (xr[1] - xr[0]);
      if (x < R.x0 || x > R.x0 + R.pw) continue;
      g.globalAlpha = 0.75;
      g.beginPath();
      g.moveTo(x, R.y0 + R.ph);
      g.lineTo(x, R.y0 + R.ph - 9);
      g.stroke();
      g.globalAlpha = 1;
      g.beginPath();
      g.arc(x, R.y0 + R.ph - 11, 2, 0, Math.PI * 2);
      g.fill();
    }
    g.restore();
  }

  // ------------------------------------------------------------------ 读数
  readouts() {
    const q = this.params;
    const s = this.state;
    const m = this.m;
    const lam = q.lambda / 100;
    const th = this.theorySpacing();
    const dev = th > 0 && m.spacing > 0 ? (m.spacing - th) / th : null;
    return [
      { label: '波长 λ', value: q.lambda.toFixed(1), unit: 'cm' },
      { label: '频率 f', value: (q.c / lam).toFixed(2), unit: 'Hz' },
      { label: '源间距 d', value: q.sep.toFixed(1), unit: 'cm' },
      { label: '屏幕距离 L', value: q.L.toFixed(1), unit: 'cm' },
      { label: '明纹条数', value: String(m.count), unit: '条', tone: m.count >= 5 ? 'good' : '' },
      { label: '实测条纹间距', value: m.spacing > 0 ? (m.spacing * 100).toFixed(2) : '—', unit: 'cm' },
      { label: '理论条纹间距 λL/d', value: th > 0 ? (th * 100).toFixed(2) : '—', unit: 'cm' },
      { label: '间距相对偏差', value: dev == null ? '—' : `${(dev * 100).toFixed(1)}%`, tone: dev == null ? '' : Math.abs(dev) < 0.05 ? 'good' : 'warn' },
      { label: '探测点振幅', value: (Math.sqrt(2 * s[5]) * 1000).toFixed(2), unit: 'mm' },
      { label: '波场能量 E', value: (s[8] * 1e6).toFixed(2), unit: 'a.u.' },
      { label: '多普勒实测 λ′', value: m.doppler > 0 ? (m.doppler * 100).toFixed(2) : '—', unit: 'cm' },
      { label: '多普勒理论 λ(1−v/c)', value: q.mach > 0 ? (lam * (1 - q.mach) * 100).toFixed(2) : '—', unit: 'cm' },
      { label: '仿真时间', value: this.time.toFixed(2), unit: 's' },
    ];
  }

  series() {
    const s = this.state;
    return {
      uProbe: s[4],
      ampProbe: Math.sqrt(2 * s[5]),
      E: s[8],
      Ek: s[9],
      Ep: s[10],
      fringe: this.m.spacing,
      fringes: this.m.count,
      doppler: this.m.doppler,
      shadow: this.m.shadowRatio,
    };
  }

  // ------------------------------------------------------------------ 快照
  /** 第 0 项为时间，其后依次为标量状态、当前场、上一时刻场、屏幕线强度统计 */
  snapshot() {
    const f = this.field;
    const S = this.state.length;
    const sc = this.screen ? this.screen.n : 0;
    const out = new Float32Array(1 + S + 2 * N * N + sc);
    out[0] = this.time;
    out.set(this.state, 1);
    let q = 1 + S;
    const { W } = f;
    for (let j = 0; j < N; j++) {
      out.set(f.u.subarray((j + 1) * W + 1, (j + 1) * W + 1 + N), q);
      q += N;
    }
    for (let j = 0; j < N; j++) {
      out.set(f.uOld.subarray((j + 1) * W + 1, (j + 1) * W + 1 + N), q);
      q += N;
    }
    if (sc) out.set(this.screen.acc, q);
    return out;
  }

  restore(snap) {
    const f = this.field;
    const S = this.state.length;
    this.time = snap[0];
    f.t = snap[0];
    this.state.set(snap.subarray(1, 1 + S));
    this.prev.set(this.state);
    let q = 1 + S;
    const { W } = f;
    for (let j = 0; j < N; j++) {
      f.u.set(snap.subarray(q, q + N), (j + 1) * W + 1);
      q += N;
    }
    for (let j = 0; j < N; j++) {
      f.uOld.set(snap.subarray(q, q + N), (j + 1) * W + 1);
      q += N;
    }
    f.uNew.fill(0);
    if (this.screen) this.screen.acc.set(snap.subarray(q, q + this.screen.n));
    if (this.srcA) {
      this.srcA.x = this.state[0];
      this.srcA.y = this.state[1];
      if (this.srcA.x1 != null) this.srcA.vx = this.srcA.x >= this.srcA.x1 ? 0 : this._srcVx;
    }
    if (this.srcB) {
      this.srcB.x = this.state[2];
      this.srcB.y = this.state[3];
    }
    this._afterRestore();
  }

  _afterRestore() {
    this._measure();
    this.srcTrail?.reset();
  }

  dispose() {
    this.texCur?.dispose();
    this.texPrev?.dispose();
    this.causticTex?.dispose();
    this.srcTrail?.dispose();
    super.dispose();
  }
}

export function create(ctx) {
  return new WavesExperiment(ctx);
}
