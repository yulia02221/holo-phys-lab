// ============================================================================
// 实验 · 康普顿效应
// 传统教具难以呈现：波长移动随散射角的完整曲线、反冲电子的能量与方向、
// 以及"光子能量 + 电子动能 = 入射光子能量"的定量验证
//   · 物理内核：src/experiments/compton/physics.js（λ′ = λ + λ_C(1 − cosθ) + 克莱因-仁科截面）
//   · 画面：X 射线管 + 石墨靶 + 可拖拽的探测器 + 散射光子与反冲电子
// ============================================================================
import * as THREE from 'three';
import { Experiment, DEG, sci } from '../../core/experiment.js';
import { LinePlot, CustomPlot, PALETTE } from '../../core/plotting.js';
import { VectorArrow } from '../../core/interact.js';
import { LAB } from '../../core/environment.js';
import * as P from './physics.js';

export const meta = {
  id: 'compton',
  name: '康普顿效应',
  en: 'COMPTON SCATTERING',
  tagline: '光子也有动量：λ′ = λ + λ_C(1 − cosθ)',
};

const BASE_T = 0.02;
const Y0 = 0.14; // 靶心高度
const R_ARM = 0.23; // 探测器臂长

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _w = new THREE.Vector3();
const _v = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);

/** 常见特征 X 射线 */
const SOURCES = [
  { key: 'mo', label: '钼 Kα（71 pm，17.5 keV）', lam: 71 },
  { key: 'ag', label: '银 Kα（56 pm，22.1 keV）', lam: 56 },
  { key: 'cu', label: '铜 Kα（154 pm，8.0 keV）', lam: 154 },
];

export class ComptonExperiment extends Experiment {
  constructor(ctx) {
    super(ctx);
    Object.assign(this, meta);
    this.camera = { position: [0.1, 1.8, 1.08], target: [0, 1.0, 0.03] };
    this.activePreset = 'mo';
    this._dragPlane = new THREE.Plane();
    this._labels = [];
    this._pts = [];
    this._eT = 0;
    this.tips = [
      'X 射线被石墨中的电子散射后波长变长——这是光具有动量的直接证据。',
      '拖动探测器改变散射角：散射光子的波长随角度增大而变长（Δλ = λ_C(1 − cosθ)）。',
      '反冲电子带走一部分能量：入射光子能量 = 散射光子能量 + 电子动能。',
      '散射角 90° 时 Δλ 恰为电子的康普顿波长 2.43 pm；180° 时最大（4.85 pm）。',
      '散射光强随角度变化（克莱因-仁科公式）：小角度散射更强。',
      '换不同的 X 射线源：波长移动与入射波长无关，只由散射角决定。',
    ];
  }

  // ------------------------------------------------------------------ 参数
  defineParams() {
    return [
      { key: 'lam', label: '入射 X 射线波长 λ', unit: 'pm', min: 10, max: 100, step: 0.5, value: 71, group: '光源 · SOURCE', hint: '钼 Kα 71 pm；银 Kα 56 pm' },
      { key: 'theta', label: '散射角 θ', unit: '°', min: 0, max: 180, step: 0.5, value: 90, group: '探测 · DETECTOR', hint: '也可直接拖拽探测器' },
      { key: 'I0', label: '入射光子强度', unit: '×', min: 0.2, max: 5, step: 0.1, value: 1, group: '光源 · SOURCE', hint: '影响计数率与能谱峰值' },
      { key: 'source', label: 'X 射线管靶材', type: 'select', value: 'mo', options: SOURCES.map((s) => ({ value: s.key, label: s.label })), group: '光源 · SOURCE', hint: '切换后波长随之改变', onChange: (v, e) => e.setParam('lam', (SOURCES.find((s) => s.key === v) || SOURCES[0]).lam) },
      { key: 'det', label: '探测器', type: 'select', value: 'semi', options: [{ value: 'semi', label: '半导体探测器（分辨率高）' }, { value: 'scint', label: '闪烁计数器（分辨率低）' }], group: '探测 · DETECTOR', hint: '分辨率决定能谱峰宽' },
      { key: 'rate', label: '时间流速', unit: '×', min: 0.2, max: 2, step: 0.1, value: 1, group: '探测 · DETECTOR', hint: '放慢后可以看清电子反冲' },
    ];
  }

  _set(o) {
    for (const [k, v] of Object.entries(o)) this.params[k] = v;
  }

  definePresets() {
    return [
      { id: 'mo', name: '钼 Kα，θ = 90°', desc: 'λ = 71 pm：散射波长 73.4 pm，波长移动恰好等于电子的康普顿波长 2.43 pm。', apply: (e) => e._set({ lam: 71, theta: 90, I0: 1, source: 'mo', det: 'semi', rate: 1 }) },
      { id: 'ag', name: '银 Kα（56 pm）', desc: '入射波长更短、能量更高：反冲电子动能更大。', apply: (e) => e._set({ lam: 56, theta: 90, I0: 1, source: 'ag', det: 'semi', rate: 1 }) },
      { id: 'cu', name: '铜 Kα（154 pm）', desc: '入射能量较低（8 keV）：反冲电子动能很小。', apply: (e) => e._set({ lam: 154, theta: 90, I0: 1, source: 'cu', det: 'semi', rate: 1 }) },
      { id: 'small', name: '小角度（30°）', desc: 'θ = 30°：波长移动只有 0.33 pm，散射光强较大。', apply: (e) => e._set({ lam: 71, theta: 30, I0: 1, source: 'mo', det: 'semi', rate: 1 }) },
      { id: 'back', name: '大角度（150°）', desc: 'θ = 150°：波长移动 4.54 pm，接近最大值 4.85 pm。', apply: (e) => e._set({ lam: 71, theta: 150, I0: 1, source: 'mo', det: 'semi', rate: 1 }) },
    ];
  }

  defineActions() {
    return [
      { id: 'record', label: '记录当前测量', primary: true, hint: '把散射角、波长移动与电子动能记入测量表', run: (e) => e.record() },
      { id: 'clear', label: '清空测量数据', run: (e) => e.clearData() },
    ];
  }

  // ------------------------------------------------------------------ 教学数据
  defineTasks() {
    return [
      {
        id: 'shift',
        title: '验证康普顿公式',
        prompt: '在 30°、60°、90° 三个散射角各记录一次：波长移动应等于 λ_C(1 − cosθ)（偏差小于 2%）。',
        hint: '拖动探测器到指定角度后点"记录当前测量"。',
        explain: '波长移动只取决于散射角，与入射波长无关——这正是康普顿公式的要点。',
        check: (e) => {
          const want = [30, 60, 90];
          const got = want.filter((a) => e._pts.some((r) => Math.abs(r.theta / DEG - a) < 1 && Math.abs(r.dlam / P.wavelengthShift(r.theta) - 1) < 0.02));
          return {
            done: got.length === 3,
            progress: 0.2 + 0.25 * got.length,
            note: `已验证 ${got.length} / 3 个角度（${got.join('°、') || '无'}）`,
          };
        },
      },
      {
        id: 'compton',
        title: '测量电子的康普顿波长',
        prompt: '记录 3 个以上不同角度后看"Δλ – (1 − cosθ)"图：拟合出的 λ_C 应接近 2.43 pm（偏差小于 2%）。',
        hint: '直线 Δλ = λ_C·(1 − cosθ) 的斜率就是电子的康普顿波长。',
        explain: 'λ_C = h/(m_e c) 把普朗克常量、电子质量与光速联系在一起，是量子力学的标志性常数。',
        check: (e) => {
          const pts = e._pts;
          if (pts.length < 3) return { done: false, progress: 0.2 + 0.15 * pts.length, note: `已记录 ${pts.length} 个角度（需 3 个以上）` };
          const lc = P.fitComptonWavelength(pts);
          const dev = Math.abs(lc / P.LAMBDA_C - 1);
          return {
            done: dev < 0.02,
            progress: Math.min(0.95, 0.6 + 0.35 * (1 - Math.min(1, dev / 0.05))),
            note: `拟合 λ_C = ${(lc * 1e12).toFixed(3)} pm（理论 ${(P.LAMBDA_C * 1e12).toFixed(3)} pm，偏差 ${(dev * 100).toFixed(2)}%）`,
          };
        },
      },
      {
        id: 'energy',
        title: '验证能量守恒',
        prompt: '读出散射光子能量与反冲电子动能：两者之和应等于入射光子能量（偏差小于 1%）。',
        hint: '散射角越大，散射光子能量越低、反冲电子动能越大。',
        explain: '光子把一部分能量交给电子：E = E′ + T_e，这就是康普顿散射中的能量守恒。',
        check: (e) => {
          const s = e.state;
          const q = e.params;
          const E0 = P.photonEnergy(q.lam * 1e-12);
          const sum = s[P.S.E1] + s[P.S.TE];
          const dev = Math.abs(sum / E0 - 1);
          return {
            done: dev < 0.01 && s[P.S.TE] > 0,
            progress: Math.min(0.95, 0.5 + 0.45 * (1 - Math.min(1, dev / 0.05))),
            note: `E = ${(E0 / 1000).toFixed(3)} keV = E′ ${(s[P.S.E1] / 1000).toFixed(3)} keV + T ${(s[P.S.TE] / 1000).toFixed(3)} keV（偏差 ${(dev * 100).toFixed(3)}%）`,
          };
        },
      },
      {
        id: 'momentum',
        title: '验证动量守恒',
        prompt: '读出反冲电子的动量与方向：它应等于入射光子动量与散射光子动量的矢量差（偏差小于 1%）。',
        hint: '矢量图上 p_e = p − p′；反冲电子方向 φ 随散射角变化。',
        explain: '康普顿效应证明光子具有动量 p = h/λ，碰撞过程满足动量守恒。',
        check: (e) => {
          const s = e.state;
          const q = e.params;
          const p = e._p();
          const p1 = P.photonMomentum(p.lam);
          const p2 = P.photonMomentum(s[P.S.WL1]);
          const ref = Math.sqrt(Math.max(0, p1 * p1 + p2 * p2 - 2 * p1 * p2 * Math.cos(s[P.S.TH])));
          const dev = ref > 0 ? Math.abs(s[P.S.PE] / ref - 1) : 0;
          return {
            done: dev < 0.01 && s[P.S.TH] > 20 * DEG,
            progress: Math.min(0.95, 0.5 + 0.45 * (1 - Math.min(1, dev / 0.05))),
            note: `|p_e| = ${s[P.S.PE].toExponential(3)} kg·m/s（矢量合成 ${ref.toExponential(3)}），方向 φ = ${(s[P.S.PHI] / DEG).toFixed(1)}°`,
          };
        },
      },
    ];
  }

  defineKnowledge() {
    return [
      {
        title: '康普顿公式',
        html: `光子被静止电子散射后波长变长：
        <div class="formula">λ′ = λ + λ<sub>C</sub>·(1 − cosθ)，　λ<sub>C</sub> = <span class="frac"><span>h</span><span>m<sub>e</sub>·c</span></span> = 2.43 pm</div>
        波长移动只与散射角有关，与入射波长无关。`,
      },
      {
        title: '能量守恒',
        html: `光子把一部分能量交给反冲电子：
        <div class="formula">E = E′ + T<sub>e</sub>，　E = <span class="frac"><span>h·c</span><span>λ</span></span></div>
        散射角越大，散射光子能量越低，反冲电子动能越大。`,
      },
      {
        title: '动量守恒',
        html: `光子具有动量 p = h/λ，碰撞前后动量守恒：
        <div class="formula"><b>p</b><sub>e</sub> = <b>p</b> − <b>p</b>′，　|p<sub>e</sub>| = √(p² + p′² − 2pp′cosθ)</div>
        反冲电子的方向：tanφ = p′·sinθ/(p − p′·cosθ)。`,
      },
      {
        title: '为什么不能用经典电磁波解释',
        html: `经典电磁波被电子散射时波长不变（只改变传播方向）；康普顿效应中波长变长，
        说明光子与电子之间发生的是"粒子式碰撞"——光具有粒子性。`,
      },
      {
        title: '克莱因-仁科公式',
        html: `散射光强随角度的分布由量子电动力学给出：
        <div class="formula"><span class="frac"><span>dσ</span><span>dΩ</span></span> ∝ (<span class="frac"><span>E′</span><span>E</span></span>)²·(<span class="frac"><span>E</span><span>E′</span></span> + <span class="frac"><span>E′</span><span>E</span></span> − sin²θ)</div>
        小角度散射较强，180° 方向最弱。`,
      },
    ];
  }

  defineExtensions() {
    return [
      { q: '为什么波长移动与入射波长无关？', a: '康普顿公式中 Δλ 只含 λ_C 与散射角：这是因为碰撞过程中光子的能量-动量关系与电子的静止质量共同决定了结果。' },
      { q: '康普顿波长 2.43 pm 是什么量级？', a: '它等于 h/(m_e c)：与电子的"康普顿半径"对应，比原子尺寸小五个数量级。' },
      { q: '为什么散射角 180° 时波长移动最大？', a: '1 − cosθ 在 θ = 180° 时取最大值 2，所以 Δλ_max = 2λ_C = 4.85 pm（光子被"反弹"回来）。' },
      { q: '反冲电子的能量从哪里来？', a: '来自入射光子：光子损失的能量全部转化为电子的动能（忽略电子的结合能）。' },
      { q: '为什么用石墨做靶？', a: '碳的原子序数小、结合能低（外层电子近似自由），散射信号清晰；重元素的散射会受核外电子束缚的影响。' },
      { q: '康普顿效应有什么应用？', a: '医学 CT 成像、材料的无损检测、天体物理中的 X 射线谱分析都用到康普顿散射。' },
    ];
  }

  defineGraphs() {
    return [
      new CustomPlot({
        title: 'Δλ – (1 − cosθ)：斜率 = 电子康普顿波长',
        height: 190,
        xLabel: '1 − cosθ',
        yLabel: 'Δλ (pm)',
        draw: function (g, w, h, e) {
          const R = this._axes(g, w, h, [0, 2], [0, 5.2], { xTicks: [0, 0.5, 1, 1.5, 2], yTicks: [0, 2.43, 4.85] });
          const X = (v) => R.x0 + (R.pw * v) / 2;
          const Y = (v) => R.y0 + R.ph * (1 - v / 5.2);
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          g.strokeStyle = 'rgba(111,230,255,0.5)';
          g.lineWidth = 1.3;
          g.beginPath();
          g.moveTo(X(0), Y(0));
          g.lineTo(X(2), Y((P.LAMBDA_C * 2 * 1e12)));
          g.stroke();
          if (e._pts.length >= 2) {
            const lc = P.fitComptonWavelength(e._pts) * 1e12;
            g.strokeStyle = PALETTE.amber;
            g.lineWidth = 1.5;
            g.beginPath();
            g.moveTo(X(0), Y(0));
            g.lineTo(X(2), Y(lc * 2));
            g.stroke();
          }
          g.fillStyle = '#fff';
          for (const pt of e._pts) {
            g.beginPath();
            g.arc(X(1 - Math.cos(pt.theta)), Y(pt.dlam * 1e12), 3, 0, Math.PI * 2);
            g.fill();
          }
          g.restore();
          g.save();
          g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
          g.fillStyle = 'rgba(205,236,255,0.74)';
          g.textAlign = 'left';
          g.textBaseline = 'top';
          const lc = e._pts.length ? P.fitComptonWavelength(e._pts) : 0;
          g.fillText(lc ? `拟合 λ_C = ${(lc * 1e12).toFixed(3)} pm（${e._pts.length} 点）` : '记录数据后显示拟合结果', R.x0 + 6, R.y0 + 4);
          g.restore();
        },
      }),
      new CustomPlot({
        title: '散射光子能量 E′ 与反冲电子动能 T',
        height: 190,
        xLabel: 'θ (°)',
        yLabel: 'keV',
        draw: function (g, w, h, e) {
          const p = e._p();
          const E0 = P.photonEnergy(p.lam) / 1000;
          const R = this._axes(g, w, h, [0, 180], [0, E0 * 1.1], { xTicks: [0, 60, 120, 180], yTicks: null });
          const X = (v) => R.x0 + (R.pw * v) / 180;
          const Y = (v) => R.y0 + R.ph * (1 - v / (E0 * 1.1));
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          for (const [fn, col] of [
            [(t) => P.photonEnergy(P.scatteredWavelength(p, t * DEG)) / 1000, PALETTE.cyan],
            [(t) => P.recoilKinetic(p, t * DEG) / 1000, PALETTE.magenta],
          ]) {
            g.strokeStyle = col;
            g.lineWidth = 1.5;
            g.beginPath();
            for (let i = 0; i <= 120; i++) {
              const t = (180 * i) / 120;
              const v = fn(t);
              if (i === 0) g.moveTo(X(t), Y(v));
              else g.lineTo(X(t), Y(v));
            }
            g.stroke();
          }
          g.strokeStyle = '#f2fbff';
          g.lineWidth = 1;
          g.beginPath();
          g.moveTo(X(e.state[P.S.TH] / DEG), R.y0);
          g.lineTo(X(e.state[P.S.TH] / DEG), R.y0 + R.ph);
          g.stroke();
          g.restore();
          g.save();
          g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
          g.fillStyle = PALETTE.cyan;
          g.textAlign = 'left';
          g.textBaseline = 'top';
          g.fillText('E′', R.x0 + 6, R.y0 + 4);
          g.fillStyle = PALETTE.magenta;
          g.fillText('T_e', R.x0 + 26, R.y0 + 4);
          g.restore();
        },
      }),
      new CustomPlot({
        title: '散射强度分布（克莱因-仁科）',
        height: 190,
        xLabel: 'θ (°)',
        yLabel: '相对强度',
        draw: function (g, w, h, e) {
          const p = e._p();
          const top = 1.2;
          const R = this._axes(g, w, h, [0, 180], [0, top], { xTicks: [0, 60, 120, 180], yTicks: [0, 0.5, 1] });
          const X = (v) => R.x0 + (R.pw * v) / 180;
          const Y = (v) => R.y0 + R.ph * (1 - v / top);
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          g.strokeStyle = 'rgba(179,155,255,0.75)';
          g.lineWidth = 1.5;
          g.beginPath();
          for (let i = 0; i <= 120; i++) {
            const t = (180 * i) / 120;
            const v = P.kleinNishina(p, t * DEG);
            if (i === 0) g.moveTo(X(t), Y(Math.min(top, v)));
            else g.lineTo(X(t), Y(Math.min(top, v)));
          }
          g.stroke();
          g.fillStyle = PALETTE.amber;
          g.beginPath();
          g.arc(X(e.state[P.S.TH] / DEG), Y(Math.min(top, e.state[P.S.INT])), 3.5, 0, Math.PI * 2);
          g.fill();
          g.restore();
        },
      }),
      new CustomPlot({
        title: '探测器能谱（入射峰与散射峰）',
        height: 190,
        xLabel: '能量 (keV)',
        yLabel: '计数',
        draw: function (g, w, h, e) {
          const q = e.params;
          const s = e.state;
          const E0 = P.photonEnergy(q.lam * 1e-12) / 1000;
          const E1 = s[P.S.E1] / 1000;
          const sig = (q.det === 'semi' ? 0.035 : 0.12) * E0;
          const top = 1.1 * q.I0;
          const R = this._axes(g, w, h, [0, E0 * 1.25], [0, top], { xTicks: [0, E0 * 0.5, E0], yTicks: null });
          const X = (v) => R.x0 + (R.pw * v) / (E0 * 1.25);
          const Y = (v) => R.y0 + R.ph * (1 - v / top);
          const peak = (E, A) => (x) => A * Math.exp(-((x - E) * (x - E)) / (2 * sig * sig));
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          const fInc = peak(E0, q.I0);
          const fSc = peak(E1, q.I0 * 0.6 * Math.min(1, s[P.S.INT]));
          for (const [f, col] of [
            [fInc, 'rgba(111,230,255,0.6)'],
            [fSc, PALETTE.amber],
          ]) {
            g.strokeStyle = col;
            g.lineWidth = 1.5;
            g.beginPath();
            for (let i = 0; i <= 200; i++) {
              const x = (E0 * 1.25 * i) / 200;
              const v = f(x);
              if (i === 0) g.moveTo(X(x), Y(v));
              else g.lineTo(X(x), Y(v));
            }
            g.stroke();
          }
          g.restore();
          g.save();
          g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
          g.fillStyle = 'rgba(205,236,255,0.74)';
          g.textAlign = 'left';
          g.textBaseline = 'top';
          g.fillText(`入射峰 ${E0.toFixed(2)} keV，散射峰 ${E1.toFixed(2)} keV`, R.x0 + 6, R.y0 + 4);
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
    this.graphite = mat.std({ color: 0x2a2d31, metalness: 0.3, roughness: 0.7 });
    this.graphite.userData.shared = false;
    // 圆形平台
    const table = new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.27, BASE_T, 48), this.gun);
    table.position.set(0, BASE_T / 2, 0);
    table.castShadow = true;
    table.receiveShadow = true;
    this.root.add(table);
    // X 射线管
    const tube = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.07, 0.07), this.gun);
    tube.position.set(-0.3, Y0, 0);
    tube.castShadow = true;
    this.root.add(tube);
    const tubePost = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, Y0 - 0.035 - BASE_T, 12), this.gun);
    tubePost.position.set(-0.3, BASE_T + (Y0 - 0.035 - BASE_T) / 2, 0);
    this.root.add(tubePost);
    // 石墨靶
    const target = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.05, 0.03), this.graphite);
    target.position.set(0, Y0, 0);
    target.castShadow = true;
    this.root.add(target);
    const tPost = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, Y0 - 0.025 - BASE_T, 12), this.steel);
    tPost.position.set(0, BASE_T + (Y0 - 0.025 - BASE_T) / 2, 0);
    this.root.add(tPost);
    // 入射束
    this.beamIn = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 1, 10), new THREE.MeshBasicMaterial({ color: 0x9fe8ff, transparent: true, opacity: 0.35, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.root.add(this.beamIn);
    // 散射束
    this.beamOut = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 1, 10), new THREE.MeshBasicMaterial({ color: 0xffb454, transparent: true, opacity: 0.5, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.root.add(this.beamOut);
    // 探测器臂 + 探测器
    this.arm = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, 1, 12), this.gun);
    this.root.add(this.arm);
    this.det = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.06, 20).rotateZ(Math.PI / 2), this.gun);
    this.det.castShadow = true;
    this.root.add(this.det);
    this.detPost = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 1, 12), this.gun);
    this.root.add(this.detPost);
    // 反冲电子
    this.electron = new THREE.Mesh(new THREE.SphereGeometry(0.006, 16, 12), mat.glowCyan);
    this.root.add(this.electron);
    // 动量矢量
    this.pArrow = new VectorArrow({ color: 0x6fe6ff, radius: 0.003, headLength: 0.022, headRadius: 0.009 });
    this.p1Arrow = new VectorArrow({ color: 0xffb454, radius: 0.003, headLength: 0.022, headRadius: 0.009 });
    this.peArrow = new VectorArrow({ color: 0x7dffb0, radius: 0.003, headLength: 0.022, headRadius: 0.009 });
    this.root.add(this.pArrow.group, this.p1Arrow.group, this.peArrow.group);
    // 拖拽探测器
    this.ctx.drag.add(this.det, {
      plane: () => this._dragPlane.setFromNormalAndCoplanarPoint(_v.set(0, 1, 0), _w.set(0, Y0 + LAB.benchY, 0)),
      keepOffset: false,
      onStart: (pt) => this._applyDet(pt),
      onDrag: (pt) => this._applyDet(pt),
      onEnd: () => this.ctx.ui?.onParamChanged?.('theta', this.params.theta),
    });
    // 空间标签
    const L2 = this.ctx.labels;
    const world = (x, y, z) => _w.set(x, y + LAB.benchY, z);
    this.labTh = L2.add({ text: () => `θ = ${(this.state[P.S.TH] / DEG).toFixed(1)}° · Δλ = ${((this.state[P.S.WL1] - this.params.lam * 1e-12) * 1e12).toFixed(3)} pm`, position: () => world(0, Y0 + 0.09, 0), color: 'amber', offset: [0, -4] });
    this.labE = L2.add({ text: () => `E′ = ${(this.state[P.S.E1] / 1000).toFixed(2)} keV · T_e = ${(this.state[P.S.TE] / 1000).toFixed(2)} keV`, position: () => world(0, 0.03, 0.2), color: 'cyan', offset: [0, -2] });
    this.labHit = L2.add({ text: () => '拖拽探测器改变散射角', position: () => world(-0.22, 0.03, 0.2), color: 'white', cls: 'plain', offset: [0, -2] });
    this._labels.push(this.labTh, this.labE, this.labHit);
    this.sync(1, 0);
  }

  _applyDet(pt) {
    let a = Math.atan2(Math.abs(pt.z), pt.x) / DEG;
    if (pt.x < 0 && pt.z === 0) a = 180;
    a = Math.round(Math.max(0, Math.min(180, a)) * 2) / 2;
    this.params.theta = a;
    this.armTasks();
  }

  // ------------------------------------------------------------------ 物理
  _p() {
    const q = this.params;
    return { lam: q.lam * 1e-12, theta: q.theta * DEG };
  }

  _initState() {
    P.initCompton(this.state, this._p());
    this._eT = 0;
  }

  _afterReset() {
    this._pts = [];
  }

  _step(h) {
    const q = this.params;
    P.stepCompton(this.state, this._p(), h * q.rate);
    this._eT += h * q.rate;
    // 探测器计数：计数率正比于散射强度
    const rate = 14 * q.I0 * Math.max(0.05, this.state[P.S.INT]);
    if (Math.random() < rate * h * q.rate) {
      this.ctx.audio?.click?.({ gain: 0.16, freq: 2600 + Math.random() * 500, key: 'compton', gap: 40 });
    }
  }

  record() {
    const s = this.state;
    const q = this.params;
    const dlam = s[P.S.WL1] - q.lam * 1e-12;
    this._pts.push({ theta: s[P.S.TH], dlam, wl1: s[P.S.WL1], e1: s[P.S.E1], te: s[P.S.TE], lam: q.lam });
    if (this._pts.length > 30) this._pts.shift();
    this.ctx.ui?.toast?.(`已记录：θ = ${(s[P.S.TH] / DEG).toFixed(1)}°，Δλ = ${(dlam * 1e12).toFixed(3)} pm，T_e = ${(s[P.S.TE] / 1000).toFixed(2)} keV`, 'good', 2400);
  }

  clearData() {
    this._pts = [];
    this.ctx.ui?.toast?.('测量数据已清空', 'info', 1800);
  }

  // ------------------------------------------------------------------ 画面同步
  sync(alpha = 1) {
    const s = this.state;
    const q = this.params;
    const th = this.s(P.S.TH, alpha);
    const cx = Math.cos(th);
    const cz = Math.sin(th);
    const ex = cx * R_ARM;
    const ez = cz * R_ARM;
    // 探测器与臂
    this.det.position.set(ex + cx * 0.03, Y0, ez + cz * 0.03);
    this.det.rotation.y = -th;
    const armLen = R_ARM;
    this.arm.scale.set(1, armLen, 1);
    this.arm.position.set(ex / 2, BASE_T + 0.008, ez / 2);
    this.arm.rotation.set(0, -th, Math.PI / 2);
    this.detPost.scale.set(1, Y0 - BASE_T, 1);
    this.detPost.position.set(ex + cx * 0.03, BASE_T + (Y0 - BASE_T) / 2, ez + cz * 0.03);
    // 光束
    const seg = (mesh, ax, az, bx, bz) => {
      _a.set(ax, Y0, az);
      _b.set(bx, Y0, bz);
      mesh.position.copy(_a).add(_b).multiplyScalar(0.5);
      const dx = bx - ax;
      const dz = bz - az;
      const len = Math.hypot(dx, dz);
      mesh.scale.set(1, len, 1);
      mesh.quaternion.setFromUnitVectors(_up, _v.set(dx / len, 0, dz / len));
    };
    seg(this.beamIn, -0.23, 0, 0, 0);
    seg(this.beamOut, 0, 0, ex, ez);
    this.beamOut.material.opacity = 0.2 + 0.5 * Math.min(1, this.s(P.S.INT, alpha));
    // 反冲电子：沿 φ 方向飞出后循环
    const phi = this.s(P.S.PHI, alpha);
    const cyc = (this._eT % 1.4) / 1.4;
    const er = 0.02 + 0.16 * cyc;
    this.electron.position.set(Math.cos(phi) * er, Y0, Math.sin(phi) * er);
    this.electron.visible = this.s(P.S.TE, alpha) > 1e-3 * P.EV;
    // 动量矢量
    const show = this.show.vectors;
    const p0 = P.photonMomentum(q.lam * 1e-12);
    const p1 = P.photonMomentum(s[P.S.WL1]);
    const k = 0.09 / Math.max(1e-30, p0);
    this.pArrow.setVisible(show);
    this.p1Arrow.setVisible(show);
    this.peArrow.setVisible(show);
    if (show) {
      this.pArrow.set(_w.set(-0.1, Y0 + 0.03, 0), _v.set(k * p0, 0, 0));
      this.p1Arrow.set(_w.set(0, Y0 + 0.03, 0), _v.set(k * p1 * cx, 0, k * p1 * cz));
      const pex = k * (p0 - p1 * cx);
      const pez = -k * p1 * cz;
      this.peArrow.set(_w.set(0, Y0 + 0.03, 0), _v.set(pex, 0, pez));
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
    const lam = q.lam * 1e-12;
    const E0 = P.photonEnergy(lam);
    const dlam = s[P.S.WL1] - lam;
    const lc = this._pts.length >= 2 ? P.fitComptonWavelength(this._pts) : 0;
    const list = [
      { label: '散射角 θ', value: (s[P.S.TH] / DEG).toFixed(1), unit: '°', tone: 'a' },
      { label: '入射波长 λ', value: q.lam.toFixed(1), unit: 'pm' },
      { label: '散射波长 λ′', value: (s[P.S.WL1] * 1e12).toFixed(3), unit: 'pm', tone: 'b' },
      { label: '波长移动 Δλ', value: (dlam * 1e12).toFixed(3), unit: 'pm', tone: 'good' },
      { label: '理论 Δλ = λ_C(1 − cosθ)', value: (P.wavelengthShift(s[P.S.TH]) * 1e12).toFixed(3), unit: 'pm' },
      { label: '入射光子能量 E', value: (E0 / 1000).toFixed(3), unit: 'keV' },
      { label: '散射光子能量 E′', value: (s[P.S.E1] / 1000).toFixed(3), unit: 'keV' },
      { label: '反冲电子动能 T_e', value: (s[P.S.TE] / 1000).toFixed(3), unit: 'keV' },
      { label: '反冲电子动量 p_e', value: sci(s[P.S.PE], 3), unit: 'kg·m/s' },
      { label: '反冲电子方向 φ', value: (s[P.S.PHI] / DEG).toFixed(1), unit: '°' },
      { label: '散射相对强度', value: s[P.S.INT].toFixed(3), unit: '' },
      { label: '拟合康普顿波长 λ_C', value: lc ? (lc * 1e12).toFixed(3) : '—', unit: 'pm', tone: 'good' },
      { label: '已记录数据', value: String(this._pts.length), unit: '组' },
    ];
    return list;
  }

  series() {
    const s = this.state;
    const q = this.params;
    return {
      theta: s[P.S.TH],
      lambda_scattered: s[P.S.WL1],
      E_scattered: s[P.S.E1],
      T_electron: s[P.S.TE],
      p_electron: s[P.S.PE],
      phi: s[P.S.PHI],
      intensity: s[P.S.INT],
      lambda_incident: q.lam,
    };
  }
}

export function create(ctx) {
  return new ComptonExperiment(ctx);
}
