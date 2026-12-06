// ============================================================================
// 实验 · 偏振（马吕斯定律与布儒斯特角）
// 传统教具难以呈现：光强随偏振片夹角连续变化的完整曲线、三偏振片"消光复活"、
// 以及反射光偏振度随入射角的变化（布儒斯特角处 p 分量完全消失）
//   · 物理内核：src/experiments/polarize/physics.js（马吕斯定律 + 菲涅耳公式）
//   · 画面：光具座 + 可旋转偏振片（带角度盘，可拖拽）+ 探测器；布儒斯特构型为可旋转玻璃片
// ============================================================================
import * as THREE from 'three';
import { Experiment, DEG, sci } from '../../core/experiment.js';
import { LinePlot, CustomPlot, PALETTE } from '../../core/plotting.js';
import { LAB } from '../../core/environment.js';
import * as P from './physics.js';

export const meta = {
  id: 'polarize',
  name: '偏振',
  en: 'POLARIZATION',
  tagline: '马吕斯定律与布儒斯特角',
};

const BASE_T = 0.02;
const Y0 = 0.13; // 光轴高度
const X_SRC = -0.42;
const X_P1 = -0.22;
const X_P3 = -0.02;
const X_P2 = 0.18;
const X_DET = 0.4;
const DIAL_Y = Y0 + 0.085;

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

export class PolarizeExperiment extends Experiment {
  constructor(ctx) {
    super(ctx);
    Object.assign(this, meta);
    this.camera = { position: [0.1, 1.62, 1.38], target: [0, 1.05, 0] };
    this.activePreset = 'malus';
    this._dragPlane = new THREE.Plane();
    this._labels = [];
    this._pts = [];
    this._poles = [];
    this.tips = [
      '转动检偏器：透射光强按 cos²θ 变化——这就是马吕斯定律。',
      '把起偏器与检偏器调到正交（相差 90°）：光被完全消光。',
      '打开"中间偏振片"并转到 45°：光重新出现——两个正交偏振片之间插入第三片反而能透光。',
      '切换到布儒斯特构型：转动玻璃片，反射光强随入射角变化，在布儒斯特角处 p 偏振分量完全消失。',
      '布儒斯特角满足 tanθ_B = n：此时反射光与折射光互相垂直。',
      '可以直接拖拽偏振片上方的角度盘来旋转它。',
    ];
  }

  // ------------------------------------------------------------------ 参数
  defineParams() {
    const rebuild = (v, e) => e._rebuild();
    return [
      { key: 'mode', label: '实验构型', type: 'select', value: 'malus', options: [{ value: 'malus', label: '马吕斯定律（偏振片）' }, { value: 'brewster', label: '布儒斯特角（玻璃片反射）' }], group: '构型 · SETUP', hint: '切换后重建光路', reset: true, onChange: rebuild },
      { key: 'I0', label: '入射光强 I₀', unit: 'mW', min: 0.5, max: 10, step: 0.1, value: 4, group: '光源 · SOURCE', hint: '自然光（各偏振方向等强）' },
      { key: 'th1', label: '起偏器角度 θ₁', unit: '°', min: -90, max: 90, step: 1, value: 0, group: '偏振片 · POLARIZERS', hint: '也可拖拽角度盘' },
      { key: 'th2', label: '检偏器角度 θ₂', unit: '°', min: -90, max: 90, step: 1, value: 30, group: '偏振片 · POLARIZERS', hint: '与起偏器的夹角决定透射光强' },
      { key: 'third', label: '插入中间偏振片', type: 'toggle', value: false, group: '偏振片 · POLARIZERS', hint: '在起偏器与检偏器之间插入第三片' },
      { key: 'th3', label: '中间片角度 θ₃', unit: '°', min: -90, max: 90, step: 1, value: 45, group: '偏振片 · POLARIZERS', hint: '45° 时消光复活最明显' },
      { key: 'n', label: '玻璃折射率 n', unit: '', min: 1.3, max: 2.0, step: 0.01, value: 1.5, group: '布儒斯特 · BREWSTER', hint: '普通玻璃约 1.5' },
      { key: 'inc', label: '入射角 θᵢ', unit: '°', min: 0, max: 89, step: 0.5, value: 45, group: '布儒斯特 · BREWSTER', hint: '也可拖拽玻璃片' },
      { key: 'pol', label: '入射光偏振', type: 'select', value: 'natural', options: [{ value: 'natural', label: '自然光' }, { value: 's', label: 's 偏振（垂直入射面）' }, { value: 'p', label: 'p 偏振（平行入射面）' }], group: '布儒斯特 · BREWSTER', hint: 'p 偏振在布儒斯特角处反射率为零' },
      { key: 'rate', label: '时间流速', unit: '×', min: 0.2, max: 2, step: 0.1, value: 1, group: '测量 · MEASURE', hint: '放慢后可以看清探测器的响应' },
    ];
  }

  _set(o) {
    for (const [k, v] of Object.entries(o)) this.params[k] = v;
  }

  definePresets() {
    return [
      { id: 'malus', name: '马吕斯定律', desc: '起偏器 0°、检偏器 30°：透射光强 = I₀/2·cos²30° ≈ 0.375·I₀。', apply: (e) => e._set({ mode: 'malus', I0: 4, th1: 0, th2: 30, third: false, th3: 45, n: 1.5, inc: 45, pol: 'natural', rate: 1 }) },
      { id: 'crossed', name: '正交消光', desc: '起偏器与检偏器相差 90°：透射光强为零。', apply: (e) => e._set({ mode: 'malus', I0: 4, th1: 0, th2: 90, third: false, th3: 45, n: 1.5, inc: 45, pol: 'natural', rate: 1 }) },
      { id: 'revive', name: '三偏振片消光复活', desc: '正交的两片之间插入 45° 偏振片：光重新出现（I = I₀/8）。', apply: (e) => e._set({ mode: 'malus', I0: 4, th1: 0, th2: 90, third: true, th3: 45, n: 1.5, inc: 45, pol: 'natural', rate: 1 }) },
      { id: 'brewster', name: '布儒斯特角', desc: 'n = 1.5：布儒斯特角约 56.3°，此时 p 偏振反射率为零，反射光为完全线偏振光。', apply: (e) => e._set({ mode: 'brewster', I0: 4, th1: 0, th2: 30, third: false, th3: 45, n: 1.5, inc: 56.3, pol: 'natural', rate: 1 }) },
      { id: 'brewsterP', name: 'p 偏振入射', desc: 'p 偏振光入射：反射光强在布儒斯特角处降到零。', apply: (e) => e._set({ mode: 'brewster', I0: 4, th1: 0, th2: 30, third: false, th3: 45, n: 1.5, inc: 45, pol: 'p', rate: 1 }) },
      { id: 'diamond', name: '高折射率（n = 2.0）', desc: 'n = 2.0：布儒斯特角约 63.4°，反射率整体更高。', apply: (e) => e._set({ mode: 'brewster', I0: 4, th1: 0, th2: 30, third: false, th3: 45, n: 2.0, inc: 45, pol: 'natural', rate: 1 }) },
    ];
  }

  defineActions() {
    return [
      { id: 'record', label: '记录当前测量', primary: true, hint: '把当前的角度与探测器读数记入测量表', run: (e) => e.record() },
      { id: 'special', label: '设为特征角', hint: '马吕斯构型：设为正交消光；布儒斯特构型：设为布儒斯特角', run: (e) => e.setSpecial() },
      { id: 'clear', label: '清空测量数据', run: (e) => e.clearData() },
    ];
  }

  // ------------------------------------------------------------------ 教学数据
  defineTasks() {
    return [
      {
        id: 'malus',
        title: '验证马吕斯定律',
        prompt: '在马吕斯构型下（不插入中间片）转动检偏器：探测器读数应等于 I₀/2·cos²(θ₂ − θ₁)（偏差小于 2%）。',
        hint: '用"马吕斯定律"预设，把检偏器转到 30°、45°、60° 分别读数。',
        explain: '偏振片只允许沿偏振化方向的分量通过：振幅按 cosθ 衰减，光强按 cos²θ 衰减。',
        check: (e) => {
          const s = e.state;
          const q = e.params;
          if (q.mode !== 'malus' || q.third) return { done: false, progress: 0.2, note: '请切换到马吕斯构型并关闭中间偏振片' };
          const ref = (q.I0 / 2) * Math.cos((q.th2 - q.th1) * DEG) ** 2;
          const dev = ref > 1e-9 ? Math.abs(s[P.S.I] / ref - 1) : Math.abs(s[P.S.I]) > 1e-6 ? 1 : 0;
          return {
            done: s[P.S.T] > 0.6 && dev < 0.02,
            progress: s[P.S.T] > 0.6 ? Math.min(0.95, 0.6 + 0.35 * (1 - Math.min(1, dev / 0.1))) : 0.4,
            note: `Δθ = ${(q.th2 - q.th1).toFixed(0)}°：读数 ${(s[P.S.I] * 1e3).toFixed(3)} mW，理论 ${(ref * 1e3).toFixed(3)} mW，偏差 ${(dev * 100).toFixed(2)}%`,
          };
        },
      },
      {
        id: 'revive',
        title: '三偏振片消光复活',
        prompt: '把起偏器与检偏器调到正交（光强为零），再插入 45° 中间偏振片：光强应大于 I₀ 的 10%。',
        hint: '用"正交消光"预设确认消光，再打开"插入中间偏振片"。',
        explain: '中间片把偏振方向转到 45°，使它与检偏器的夹角不再是 90°，于是有分量可以通过。',
        check: (e) => {
          const s = e.state;
          const q = e.params;
          const crossed = Math.abs(Math.abs(q.th2 - q.th1) - 90) < 1;
          const ok = q.mode === 'malus' && crossed && q.third && s[P.S.T] > 0.6 && s[P.S.I] > 0.1 * q.I0 * 1e-3;
          return {
            done: ok,
            progress: q.mode === 'malus' && crossed ? (q.third ? (ok ? 1 : 0.7) : 0.5) : 0.3,
            note: `θ₁ = ${q.th1}°，θ₂ = ${q.th2}°，中间片 ${q.third ? `${q.th3}°` : '未插入'}：I = ${(s[P.S.I] * 1e3).toFixed(3)} mW（I₀ = ${q.I0} mW）`,
          };
        },
      },
      {
        id: 'brewster',
        title: '测量布儒斯特角',
        prompt: '切换到布儒斯特构型，把入射光设为 p 偏振：转动玻璃片找到反射光强最小的入射角，与 arctan(n) 相差不到 1°。',
        hint: '用"p 偏振入射"预设；反射光强曲线在布儒斯特角处触零。',
        explain: 'p 偏振光在布儒斯特角处反射系数为零：反射光与折射光垂直，电偶极子不向该方向辐射。',
        check: (e) => {
          const s = e.state;
          const q = e.params;
          if (q.mode !== 'brewster' || q.pol !== 'p') return { done: false, progress: 0.2, note: '请切换到布儒斯特构型并把入射光设为 p 偏振' };
          const thB = P.brewsterAngle(q.n) / DEG;
          const dev = Math.abs(q.inc - thB);
          return {
            done: dev < 1 && s[P.S.IR] < 1e-4 * q.I0 * 1e-3,
            progress: Math.min(0.95, 0.5 + 0.45 * (1 - Math.min(1, dev / 10))),
            note: `入射角 ${q.inc.toFixed(1)}°，布儒斯特角 ${thB.toFixed(2)}°，反射光强 ${(s[P.S.IR] * 1e3).toExponential(2)} mW`,
          };
        },
      },
      {
        id: 'perp',
        title: '布儒斯特角时反射光与折射光垂直',
        prompt: '在布儒斯特角附近（±1°）读出折射角：入射角与折射角之和应为 90°（偏差小于 0.5°）。',
        hint: '点"设为特征角"可以直接把入射角设为布儒斯特角。',
        explain: 'tanθ_B = n₂/n₁ 与折射定律 n₁sinθ_i = n₂sinθ_t 联立可得 θ_i + θ_t = 90°。',
        check: (e) => {
          const s = e.state;
          const q = e.params;
          if (q.mode !== 'brewster') return { done: false, progress: 0.2, note: '请切换到布儒斯特构型' };
          const thB = P.brewsterAngle(q.n) / DEG;
          const sum = q.inc + s[P.S.THT] / DEG;
          const near = Math.abs(q.inc - thB) < 1;
          return {
            done: near && Math.abs(sum - 90) < 0.5,
            progress: near ? (Math.abs(sum - 90) < 0.5 ? 1 : 0.7) : 0.35,
            note: `θᵢ = ${q.inc.toFixed(1)}°，θ_t = ${(s[P.S.THT] / DEG).toFixed(2)}°，和 ${sum.toFixed(2)}°（布儒斯特角 ${thB.toFixed(2)}°）`,
          };
        },
      },
    ];
  }

  defineKnowledge() {
    return [
      {
        title: '偏振与马吕斯定律',
        html: `自然光通过偏振片后成为线偏振光（光强减半）；线偏振光再通过第二片偏振片时：
        <div class="formula">I = I₁·cos²θ，　θ 为两片偏振化方向的夹角</div>
        θ = 0° 时全部通过，θ = 90° 时完全消光。`,
      },
      {
        title: '三偏振片消光复活',
        html: `两个正交偏振片之间插入 45° 偏振片：
        <div class="formula">I = <span class="frac"><span>I₀</span><span>2</span></span>·cos²45°·cos²45° = <span class="frac"><span>I₀</span><span>8</span></span></div>
        插入的偏振片"重新安排"了偏振方向，使原本正交的两片之间出现了可以透过的分量。`,
      },
      {
        title: '菲涅耳公式',
        html: `反射光强由 s、p 两个分量的反射率决定：
        <div class="formula">r<sub>s</sub> = <span class="frac"><span>n₁cosθᵢ − n₂cosθ_t</span><span>n₁cosθᵢ + n₂cosθ_t</span></span>，　r<sub>p</sub> = <span class="frac"><span>n₂cosθᵢ − n₁cosθ_t</span><span>n₂cosθᵢ + n₁cosθ_t</span></span></div>
        R = r²。垂直入射时两者相等：R = ((n₂ − n₁)/(n₂ + n₁))²。`,
      },
      {
        title: '布儒斯特角',
        html: `p 偏振光的反射率在某个特殊角度降为零：
        <div class="formula">tanθ<sub>B</sub> = <span class="frac"><span>n₂</span><span>n₁</span></span>，　θ<sub>B</sub> + θ<sub>t</sub> = 90°</div>
        此时反射光与折射光垂直，反射光为完全的 s 偏振光——偏振太阳镜与激光器窗口都利用了这一效应。`,
      },
      {
        title: '反射光的偏振度',
        html: `自然光反射后，s 与 p 分量的反射率不同：
        <div class="formula">P = <span class="frac"><span>R<sub>s</sub> − R<sub>p</sub></span><span>R<sub>s</sub> + R<sub>p</sub></span></span></div>
        布儒斯特角处 R_p = 0，偏振度 P = 1（完全线偏振）；掠入射时偏振度趋于 0。`,
      },
    ];
  }

  defineExtensions() {
    return [
      { q: '为什么偏振片会让光强减半？', a: '自然光在各个偏振方向上等强，偏振片只允许其中一个方向通过，所以平均透过率是 1/2。' },
      { q: '为什么插入偏振片反而让光变亮？', a: '正交的两片本来互相消光；中间片把偏振方向转到 45°，与前后两片都成 45°，于是每个 45° 透过 cos²45° = 1/2。' },
      { q: '布儒斯特角为什么是 arctan(n)？', a: 'p 偏振光在介质表面激发出的电偶极子沿反射方向不辐射的条件是反射光与折射光垂直，由此得到 tanθ_B = n₂/n₁。' },
      { q: '为什么反射光在布儒斯特角是完全偏振的？', a: '此时 p 分量的反射系数为零，反射光只剩 s 分量，所以是完全线偏振光。' },
      { q: '偏振有什么应用？', a: '偏振太阳镜（滤掉水面与路面的 s 偏振反射光）、液晶显示、偏振片摄影、应力双折射检测、光纤通信等。' },
      { q: '为什么掠入射时反射率接近 1？', a: '入射角趋近 90° 时，s 与 p 分量的反射率都趋于 1，光几乎全部被反射——这也是光纤全反射的基础。' },
    ];
  }

  defineGraphs() {
    return [
      new LinePlot({
        title: '探测器光强（随偏振片 / 入射角变化）',
        window: 20,
        yLabel: 'mW',
        xLabel: 't (s)',
        series: [{ label: 'I', color: PALETTE.cyan, get: (e) => e.state[P.S.I] * 1e3 }],
      }),
      new CustomPlot({
        title: '马吕斯曲线 I(Δθ) / 布儒斯特曲线 R(θᵢ)',
        height: 190,
        xLabel: '',
        yLabel: '',
        draw: function (g, w, h, e) {
          const p = e._p();
          const q = e.params;
          if (p.mode === 'malus') {
            const R = this._axes(g, w, h, [-90, 90], [0, 1], { xTicks: [-90, -45, 0, 45, 90], yTicks: [0, 0.25, 0.5, 0.75, 1] });
            const X = (v) => R.x0 + (R.pw * (v + 90)) / 180;
            const Y = (v) => R.y0 + R.ph * (1 - v);
            g.save();
            g.beginPath();
            g.rect(R.x0, R.y0, R.pw, R.ph);
            g.clip();
            g.strokeStyle = 'rgba(111,230,255,0.6)';
            g.lineWidth = 1.5;
            g.beginPath();
            for (let i = 0; i <= 120; i++) {
              const d = -90 + (180 * i) / 120;
              const v = Math.cos((d * DEG)) ** 2;
              if (i === 0) g.moveTo(X(d), Y(v));
              else g.lineTo(X(d), Y(v));
            }
            g.stroke();
            const d2 = q.th2 - q.th1;
            g.strokeStyle = PALETTE.amber;
            g.lineWidth = 1;
            g.beginPath();
            g.moveTo(X(Math.max(-90, Math.min(90, d2))), R.y0);
            g.lineTo(X(Math.max(-90, Math.min(90, d2))), R.y0 + R.ph);
            g.stroke();
            g.fillStyle = PALETTE.amber;
            g.beginPath();
            g.arc(X(Math.max(-90, Math.min(90, d2))), Y(Math.cos(d2 * DEG) ** 2), 3, 0, Math.PI * 2);
            g.fill();
            g.restore();
            g.save();
            g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
            g.fillStyle = 'rgba(205,236,255,0.74)';
            g.textAlign = 'right';
            g.fillText('Δθ (°)', w - 10, h - 1);
            g.textAlign = 'left';
            g.fillText('I / I₁', 4, 1);
            g.restore();
          } else {
            const R = this._axes(g, w, h, [0, 90], [0, 1], { xTicks: [0, 30, 60, 90], yTicks: [0, 0.25, 0.5, 0.75, 1] });
            const X = (v) => R.x0 + (R.pw * v) / 90;
            const Y = (v) => R.y0 + R.ph * (1 - v);
            g.save();
            g.beginPath();
            g.rect(R.x0, R.y0, R.pw, R.ph);
            g.clip();
            for (const [key, col] of [
              ['Rs', PALETTE.magenta],
              ['Rp', PALETTE.green],
            ]) {
              g.strokeStyle = col;
              g.lineWidth = 1.5;
              g.beginPath();
              for (let i = 0; i <= 140; i++) {
                const a = (89.5 * i) / 140;
                const f = P.fresnel(1, p.n, a * DEG);
                const v = key === 'Rs' ? f.Rs : f.Rp;
                if (i === 0) g.moveTo(X(a), Y(v));
                else g.lineTo(X(a), Y(v));
              }
              g.stroke();
            }
            const thB = P.brewsterAngle(p.n) / DEG;
            g.strokeStyle = PALETTE.amber;
            g.setLineDash([4, 3]);
            g.beginPath();
            g.moveTo(X(thB), R.y0);
            g.lineTo(X(thB), R.y0 + R.ph);
            g.stroke();
            g.setLineDash([]);
            g.strokeStyle = '#f2fbff';
            g.beginPath();
            g.moveTo(X(q.inc), R.y0);
            g.lineTo(X(q.inc), R.y0 + R.ph);
            g.stroke();
            g.restore();
            g.save();
            g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
            g.fillStyle = 'rgba(205,236,255,0.74)';
            g.textAlign = 'right';
            g.fillText('θᵢ (°)', w - 10, h - 1);
            g.textAlign = 'left';
            g.fillText('R', 4, 1);
            g.fillStyle = PALETTE.magenta;
            g.fillText('R_s', R.x0 + 6, R.y0 + 12);
            g.fillStyle = PALETTE.green;
            g.fillText('R_p', R.x0 + 34, R.y0 + 12);
            g.restore();
          }
        },
      }),
      new CustomPlot({
        title: '反射光的偏振度 P(θᵢ) / 三偏振片光强',
        height: 190,
        xLabel: '',
        yLabel: '',
        draw: function (g, w, h, e) {
          const p = e._p();
          const q = e.params;
          if (p.mode === 'malus') {
            const R = this._axes(g, w, h, [-90, 90], [0, 1], { xTicks: [-90, -45, 0, 45, 90], yTicks: [0, 0.5, 1] });
            const X = (v) => R.x0 + (R.pw * (v + 90)) / 180;
            const Y = (v) => R.y0 + R.ph * (1 - v);
            g.save();
            g.beginPath();
            g.rect(R.x0, R.y0, R.pw, R.ph);
            g.clip();
            g.strokeStyle = 'rgba(179,155,255,0.7)';
            g.lineWidth = 1.5;
            g.beginPath();
            for (let i = 0; i <= 120; i++) {
              const d = -90 + (180 * i) / 120;
              const v = Math.cos(d * DEG) ** 2 * Math.cos((q.th2 - q.th1 - d) * DEG) ** 2;
              if (i === 0) g.moveTo(X(d), Y(v));
              else g.lineTo(X(d), Y(v));
            }
            g.stroke();
            g.restore();
            g.save();
            g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
            g.fillStyle = 'rgba(205,236,255,0.74)';
            g.textAlign = 'right';
            g.fillText('θ₃ (°)', w - 10, h - 1);
            g.textAlign = 'left';
            g.fillText('I / I₁', 4, 1);
            g.restore();
          } else {
            const R = this._axes(g, w, h, [0, 90], [0, 1], { xTicks: [0, 30, 60, 90], yTicks: [0, 0.5, 1] });
            const X = (v) => R.x0 + (R.pw * v) / 90;
            const Y = (v) => R.y0 + R.ph * (1 - v);
            g.save();
            g.beginPath();
            g.rect(R.x0, R.y0, R.pw, R.ph);
            g.clip();
            g.strokeStyle = 'rgba(179,155,255,0.7)';
            g.lineWidth = 1.5;
            g.beginPath();
            for (let i = 0; i <= 140; i++) {
              const a = (89.5 * i) / 140;
              const f = P.fresnel(1, p.n, a * DEG);
              const v = f.Rs + f.Rp > 1e-12 ? (f.Rs - f.Rp) / (f.Rs + f.Rp) : 0;
              if (i === 0) g.moveTo(X(a), Y(Math.max(0, v)));
              else g.lineTo(X(a), Y(Math.max(0, v)));
            }
            g.stroke();
            const thB = P.brewsterAngle(p.n) / DEG;
            g.strokeStyle = PALETTE.amber;
            g.setLineDash([4, 3]);
            g.beginPath();
            g.moveTo(X(thB), R.y0);
            g.lineTo(X(thB), R.y0 + R.ph);
            g.stroke();
            g.setLineDash([]);
            g.restore();
            g.save();
            g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
            g.fillStyle = 'rgba(205,236,255,0.74)';
            g.textAlign = 'right';
            g.fillText('θᵢ (°)', w - 10, h - 1);
            g.textAlign = 'left';
            g.fillText('偏振度 P', 4, 1);
            g.restore();
          }
        },
      }),
      new CustomPlot({
        title: '当前光强分配',
        height: 190,
        xLabel: '',
        yLabel: 'mW',
        draw: function (g, w, h, e) {
          const s = e.state;
          const q = e.params;
          const vals = [
            { label: '入射 I₀', v: q.I0, c: PALETTE.white },
            q.mode === 'brewster' ? { label: '反射', v: s[P.S.IR] * 1e3, c: PALETTE.cyan } : { label: '透过检偏器', v: s[P.S.I] * 1e3, c: PALETTE.cyan },
            q.mode === 'brewster' ? { label: '折射', v: s[P.S.IT] * 1e3, c: PALETTE.green } : { label: '被吸收', v: (q.I0 * 0.5 - s[P.S.I]) * 1e3, c: PALETTE.red },
          ];
          const top = Math.max(0.1, ...vals.map((v) => Math.max(0, v.v))) * 1.2;
          const R = this._axes(g, w, h, [0, vals.length], [0, top], { xTicks: null, yTicks: null });
          g.save();
          vals.forEach((it, i) => {
            const cx = R.x0 + (R.pw * (i + 0.5)) / vals.length;
            const bh = Math.min(R.ph, (R.ph * Math.max(0, it.v)) / top);
            const y = R.y0 + R.ph - bh;
            g.fillStyle = it.c;
            g.shadowColor = it.c;
            g.shadowBlur = 8;
            g.fillRect(cx - 30, y, 60, Math.max(1, bh));
            g.shadowBlur = 0;
            g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
            g.fillStyle = 'rgba(210,235,250,0.85)';
            g.textAlign = 'center';
            g.textBaseline = 'top';
            g.fillText(it.label, cx, R.y0 + R.ph + 4);
            g.textBaseline = 'bottom';
            g.fillText(it.v.toFixed(2), cx, y - 2);
          });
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
    this.polarMat = new THREE.MeshStandardMaterial({ color: 0x3a4250, metalness: 0.1, roughness: 0.35, transparent: true, opacity: 0.5, depthWrite: false });
    this.polarMat.userData.shared = false;
    this.ringMat = mat.std({ color: 0xb8bec6, metalness: 0.55, roughness: 0.4 });
    this.ringMat.userData.shared = false;
    this.dialMat = mat.std({ color: 0xe6e9ec, metalness: 0, roughness: 0.5 });
    this.dialMat.userData.shared = false;
    this.markMat = mat.std({ color: 0x14181d, metalness: 0.2, roughness: 0.5 });
    this.markMat.userData.shared = false;
    this.glassMat = new THREE.MeshPhysicalMaterial({ color: 0xbfe6ff, metalness: 0, roughness: 0.03, transparent: true, opacity: 0.22, depthWrite: false });
    this.glassMat.userData.shared = false;
    this._beamMats = [];
    // 光具座
    const rail = new THREE.Mesh(new THREE.BoxGeometry(1.04, BASE_T, 0.14), this.boardMat);
    rail.position.set(0, BASE_T / 2, 0);
    rail.castShadow = true;
    rail.receiveShadow = true;
    this.root.add(rail);
    // 光源
    const src = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.09), this.gun);
    src.position.set(X_SRC, BASE_T + 0.05, 0);
    src.castShadow = true;
    this.root.add(src);
    const emit = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.02, 16).rotateZ(Math.PI / 2), this.steel);
    emit.position.set(X_SRC + 0.06, Y0, 0);
    this.root.add(emit);
    this._rebuild();
    // 空间标签
    const L2 = this.ctx.labels;
    const world = (x, y, z) => _w.set(x, y + LAB.benchY, z);
    this.labI = L2.add({ text: () => `I = ${(this.state[P.S.I] * 1e3).toFixed(3)} mW`, position: () => world(X_DET, Y0 + 0.1, 0), color: 'cyan', offset: [0, -4] });
    this.labA = L2.add({
      text: () => (this.params.mode === 'malus' ? `Δθ = ${(this.params.th2 - this.params.th1).toFixed(0)}°` : `θᵢ = ${this.params.inc.toFixed(1)}° · θ_t = ${(this.state[P.S.THT] / DEG).toFixed(1)}°`),
      position: () => world(0, Y0 + 0.2, 0),
      color: 'amber',
      offset: [0, -4],
    });
    this.labHit = L2.add({ text: () => (this.params.mode === 'malus' ? '拖拽偏振片上方的角度盘可旋转偏振片' : '拖拽玻璃片可改变入射角'), position: () => world(0, 0.03, 0.1), color: 'white', cls: 'plain', offset: [0, -2] });
    this._labels.push(this.labI, this.labA, this.labHit);
  }

  /** 重建光路（构型变化时调用） */
  _rebuild() {
    const q = this.params;
    if (this._scene) {
      this.root.remove(this._scene);
      this._scene.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
      });
    }
    for (const m of this._beamMats) m.dispose();
    this._beamMats = [];
    this.ctx.drag.clear();
    const g = new THREE.Group();
    this.root.add(g);
    this._scene = g;
    const beam = (color = 0x9fe8ff) => {
      const m = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.3, depthWrite: false, blending: THREE.AdditiveBlending });
      m.userData.shared = false;
      this._beamMats.push(m);
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.0035, 0.0035, 1, 12), m);
      g.add(mesh);
      return mesh;
    };
    this._poles = [];
    if (q.mode === 'malus') {
      // 三片偏振片（中间片可选）+ 探测器
      const mkPolar = (x, key, label) => {
        const grp = new THREE.Group();
        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.046, 0.005, 12, 48).rotateY(Math.PI / 2), this.ringMat);
        ring.position.set(x, Y0, 0);
        ring.castShadow = true;
        grp.add(ring);
        const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.044, 0.003, 40).rotateZ(Math.PI / 2), this.polarMat);
        disc.position.set(x, Y0, 0);
        grp.add(disc);
        // 偏振化方向标记（随角度旋转）
        const axis = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.086, 0.004), this.markMat);
        axis.position.set(x, Y0, 0);
        grp.add(axis);
        const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, Y0 - 0.046 - BASE_T, 12), this.ringMat);
        stem.position.set(x, BASE_T + (Y0 - 0.046 - BASE_T) / 2, 0);
        grp.add(stem);
        // 角度盘（朝向相机，可拖拽）
        const dial = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.004, 32).rotateX(Math.PI / 2), this.dialMat);
        dial.position.set(x, DIAL_Y, 0);
        grp.add(dial);
        const line = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.004, 0.006), this.markMat);
        line.position.set(x, DIAL_Y, 0.003);
        grp.add(line);
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, DIAL_Y - Y0 - 0.046, 10), this.ringMat);
        post.position.set(x, (DIAL_Y + Y0 + 0.046) / 2, 0);
        grp.add(post);
        g.add(grp);
        const it = { key, grp, axis, line, dial, x };
        this._poles.push(it);
        this.ctx.drag.add(dial, {
          plane: () => this._dragPlane.setFromNormalAndCoplanarPoint(_v.set(0, 0, 1), _w.set(x, DIAL_Y + LAB.benchY, 0)),
          keepOffset: false,
          onStart: (pt) => this._applyDial(it, pt),
          onDrag: (pt) => this._applyDial(it, pt),
          onEnd: () => this.ctx.ui?.onParamChanged?.(it.key, this.params[it.key]),
        });
        void label;
      };
      mkPolar(X_P1, 'th1', '起偏器');
      mkPolar(X_P3, 'th3', '中间片');
      mkPolar(X_P2, 'th2', '检偏器');
      const det = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.1, 0.09), this.gun);
      det.position.set(X_DET, BASE_T + 0.05, 0);
      det.castShadow = true;
      g.add(det);
      const win = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.006, 20).rotateZ(Math.PI / 2), this.steel);
      win.position.set(X_DET - 0.048, Y0, 0);
      g.add(win);
      this._meter = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.06, 0.004), new THREE.MeshBasicMaterial({ color: 0x6fe6ff }));
      this._meter.position.set(X_DET + 0.02, BASE_T + 0.05, 0.046);
      g.add(this._meter);
      this._beam = beam();
      this._beamR = null;
      this._beamT = null;
    } else {
      // 布儒斯特构型：可旋转玻璃片 + 反射 / 折射光束
      const stage = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.055, 0.02, 32), this.gun);
      stage.position.set(0, BASE_T + 0.01, 0);
      g.add(stage);
      const plate = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.11, 0.12), this.glassMat);
      plate.position.set(0, Y0, 0);
      g.add(plate);
      const holder = new THREE.Mesh(new THREE.BoxGeometry(0.03, Y0 - 0.055 - BASE_T - 0.02, 0.03), this.gun);
      holder.position.set(0, BASE_T + 0.02 + (Y0 - 0.055 - BASE_T - 0.02) / 2, 0);
      g.add(holder);
      this._plate = plate;
      this._beam = beam();
      this._beamR = beam(0xffd9a0);
      this._beamT = beam(0x9fffc0);
      // 探测器（沿反射方向）
      const det = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.08, 0.08), this.gun);
      det.castShadow = true;
      g.add(det);
      this._detB = det;
      this._meter = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.05, 0.004), new THREE.MeshBasicMaterial({ color: 0x6fe6ff }));
      g.add(this._meter);
      this.ctx.drag.add(plate, {
        plane: () => this._dragPlane.setFromNormalAndCoplanarPoint(_v.set(0, 1, 0), _w.set(0, Y0 + LAB.benchY, 0)),
        keepOffset: false,
        onStart: (pt) => this._applyPlate(pt),
        onDrag: (pt) => this._applyPlate(pt),
        onEnd: () => this.ctx.ui?.onParamChanged?.('inc', this.params.inc),
      });
    }
    this._geoKey = q.mode;
    this.sync(1, 0);
  }

  _applyDial(it, pt) {
    const dx = pt.x - it.x;
    const dy = pt.y - (DIAL_Y + LAB.benchY);
    if (Math.hypot(dx, dy) < 1e-5) return;
    let a = Math.atan2(dy, dx) / DEG;
    a = Math.round(Math.max(-90, Math.min(90, a)));
    this.params[it.key] = a;
    this.armTasks();
  }

  _applyPlate(pt) {
    const dx = pt.x;
    const dz = pt.z;
    if (Math.hypot(dx, dz) < 1e-5) return;
    let a = Math.atan2(Math.abs(dz), -dx) / DEG;
    if (dx > 0) a = 180 - a;
    a = Math.round(Math.max(0, Math.min(89, a)) * 2) / 2;
    this.params.inc = a;
    this.armTasks();
  }

  // ------------------------------------------------------------------ 物理
  _p() {
    const q = this.params;
    return {
      mode: q.mode,
      I0: q.I0 * 1e-3,
      th1: q.th1 * DEG,
      th2: q.th2 * DEG,
      third: !!q.third,
      th3: q.th3 * DEG,
      n: q.n,
      inc: q.inc * DEG,
      pol: q.pol,
    };
  }

  _initState() {
    P.initPolarize(this.state, this._p());
  }

  _afterReset() {
    this._pts = [];
    if (this._geoKey !== this.params.mode) this._rebuild();
  }

  _step(h) {
    P.stepPolarize(this.state, this._p(), h * this.params.rate);
  }

  setSpecial() {
    const q = this.params;
    if (q.mode === 'malus') {
      this.setParam('th1', 0);
      this.setParam('th2', 90);
      this.ctx.ui?.toast?.('已设为正交消光：起偏器 0°、检偏器 90°', 'good', 2400);
    } else {
      const thB = P.brewsterAngle(q.n) / DEG;
      this.setParam('inc', Math.round(thB * 2) / 2);
      this.ctx.ui?.toast?.(`已把入射角设为布儒斯特角 ${thB.toFixed(2)}°`, 'good', 2400);
    }
  }

  record() {
    const s = this.state;
    const q = this.params;
    this._pts.push({ mode: q.mode, th1: q.th1, th2: q.th2, th3: q.th3, third: q.third, inc: q.inc, I: s[P.S.I] * 1e3, n: q.n });
    if (this._pts.length > 30) this._pts.shift();
    const what = q.mode === 'malus' ? `Δθ = ${(q.th2 - q.th1).toFixed(0)}°` : `θᵢ = ${q.inc.toFixed(1)}°`;
    this.ctx.ui?.toast?.(`已记录：${what}，I = ${(s[P.S.I] * 1e3).toFixed(3)} mW`, 'good', 2400);
  }

  clearData() {
    this._pts = [];
    this.ctx.ui?.toast?.('测量数据已清空', 'info', 1800);
  }

  // ------------------------------------------------------------------ 画面同步
  sync(alpha = 1) {
    const s = this.state;
    const q = this.params;
    const I0 = Math.max(1e-9, q.I0 * 1e-3);
    if (q.mode === 'malus') {
      for (const it of this._poles) {
        const a = q[it.key] * DEG;
        it.axis.rotation.x = a;
        it.line.rotation.z = a;
        it.grp.visible = it.key !== 'th3' || q.third;
      }
      if (this._beam) {
        setSeg(this._beam, X_SRC + 0.06, Y0, 0, X_DET - 0.05, Y0, 0);
        this._beam.material.opacity = 0.04 + 0.34 * Math.min(1, this.s(P.S.I, alpha) / I0);
      }
      if (this._meter) this._meter.scale.y = Math.max(0.02, Math.min(1, this.s(P.S.I, alpha) / I0));
    } else {
      const thi = q.inc * DEG;
      const tht = s[P.S.THT];
      if (this._plate) this._plate.rotation.y = thi;
      if (this._beam) {
        setSeg(this._beam, X_SRC + 0.06, Y0, 0, 0, Y0, 0);
        this._beam.material.opacity = 0.05 + 0.45 * Math.min(1, I0 / I0);
      }
      // 反射方向 r = (−cos2θ, 0, sin2θ)，折射方向 t = (cos(θᵢ−θ_t), 0, −sin(θᵢ−θ_t))
      const rx = -Math.cos(2 * thi);
      const rz = Math.sin(2 * thi);
      const L = 0.3;
      if (this._beamR) {
        setSeg(this._beamR, 0, Y0, 0, rx * L, Y0, rz * L);
        this._beamR.material.opacity = 0.04 + 0.6 * Math.min(1, s[P.S.IR] / I0);
      }
      if (this._beamT) {
        const tx = Math.cos(thi - tht);
        const tz = -Math.sin(thi - tht);
        setSeg(this._beamT, 0, Y0, 0, tx * 0.14, Y0, tz * 0.14);
        this._beamT.material.opacity = 0.04 + 0.5 * Math.min(1, s[P.S.IT] / I0);
      }
      if (this._detB) {
        this._detB.position.set(rx * (L + 0.035), BASE_T + 0.04, rz * (L + 0.035));
        this._detB.rotation.y = -Math.atan2(rz, rx);
        this._meter.position.set(rx * (L + 0.035) + 0.01, BASE_T + 0.085, rz * (L + 0.035));
        this._meter.scale.y = Math.max(0.02, Math.min(1, s[P.S.IR] / I0));
      }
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
    const list = [{ label: '探测器光强 I', value: (s[P.S.I] * 1e3).toFixed(3), unit: 'mW', tone: 'a' }];
    if (q.mode === 'malus') {
      const d = q.th2 - q.th1;
      const ref = q.I0 * 0.5 * Math.cos(d * DEG) ** 2 * (q.third ? Math.cos((q.th3 - q.th1) * DEG) ** 2 : 1);
      list.push(
        { label: '起偏器 θ₁', value: q.th1.toFixed(0), unit: '°' },
        { label: '检偏器 θ₂', value: q.th2.toFixed(0), unit: '°' },
        { label: '夹角 Δθ', value: d.toFixed(0), unit: '°', tone: 'b' },
        { label: 'cos²Δθ', value: Math.cos(d * DEG) ** 2 > 1e-12 ? (Math.cos(d * DEG) ** 2).toFixed(4) : '0', unit: '' },
        { label: '理论光强', value: ref.toFixed(3), unit: 'mW' },
        { label: 'I / I₀', value: (s[P.S.I] / (q.I0 * 1e-3)).toFixed(4), unit: '' },
        { label: '中间偏振片', value: q.third ? `${q.th3}°` : '未插入', unit: '' }
      );
    } else {
      const thB = P.brewsterAngle(q.n) / DEG;
      const f = P.fresnel(1, q.n, q.inc * DEG);
      const pol = f.Rs + f.Rp > 1e-12 ? (f.Rs - f.Rp) / (f.Rs + f.Rp) : 0;
      list.push(
        { label: '入射角 θᵢ', value: q.inc.toFixed(1), unit: '°', tone: 'a' },
        { label: '折射角 θ_t', value: (s[P.S.THT] / DEG).toFixed(2), unit: '°' },
        { label: '布儒斯特角 θ_B', value: thB.toFixed(2), unit: '°', tone: 'good' },
        { label: 's 分量反射率 R_s', value: (s[P.S.RS] * 100).toFixed(2), unit: '%' },
        { label: 'p 分量反射率 R_p', value: (s[P.S.RP] * 100).toFixed(3), unit: '%', tone: s[P.S.RP] < 1e-4 ? 'good' : '' },
        { label: '反射光强', value: (s[P.S.IR] * 1e3).toFixed(3), unit: 'mW' },
        { label: '折射光强', value: (s[P.S.IT] * 1e3).toFixed(3), unit: 'mW' },
        { label: '反射光偏振度 P', value: pol.toFixed(3), unit: '', tone: pol > 0.99 ? 'good' : '' }
      );
    }
    if (this._pts.length) {
      const r = this._pts[this._pts.length - 1];
      list.push({ label: '最近记录', value: r.mode === 'malus' ? `Δθ = ${(r.th2 - r.th1).toFixed(0)}°` : `θᵢ = ${r.inc.toFixed(1)}°`, unit: `I = ${r.I.toFixed(3)} mW`, tone: 'good' });
    }
    return list;
  }

  series() {
    const s = this.state;
    const q = this.params;
    return {
      I: s[P.S.I],
      I_ideal: s[P.S.IDEAL],
      Rs: s[P.S.RS],
      Rp: s[P.S.RP],
      theta_t: s[P.S.THT],
      I_reflected: s[P.S.IR],
      I_transmitted: s[P.S.IT],
      mode: q.mode,
      th1: q.th1,
      th2: q.th2,
      inc: q.inc,
    };
  }
}

export function create(ctx) {
  return new PolarizeExperiment(ctx);
}
