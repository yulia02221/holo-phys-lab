// ============================================================================
// 实验 · 库仑扭秤
// 传统教具难以展示：电荷间作用力的大小、平方反比律的定量验证、扭丝扭转系数的测量
// ============================================================================
import * as THREE from 'three';
import { Experiment, sci } from '../../core/experiment.js';
import { LinePlot, CustomPlot, PALETTE, niceTicks } from '../../core/plotting.js';
import { VectorArrow } from '../../core/interact.js';
import { drawnTexture } from '../../core/textures.js';
import { LAB } from '../../core/environment.js';
import { tubeCable } from '../../core/props.js';
import { QE } from '../../physics/em.js';
import * as P from './physics.js';

export const meta = {
  id: 'coulomb',
  name: '库仑扭秤',
  en: 'COULOMB TORSION BALANCE',
  tagline: '扭秤测静电力：平方反比律与电荷量的测量',
};

const L = 0.1; // 杆长（悬点到小球，m）
const M_ROD = 0.002; // 细杆质量（kg）
const M_BALL = 0.004; // 小球质量（kg）
const AXIS_Y = 0.24; // 悬线高度
const S = { TH: 0, OM: 1, F: 2, D: 3, SINPHI: 4, TAU: 5 };
const N_STATE = 6;

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();

function drawScale(g, w, h) {
  g.clearRect(0, 0, w, h);
  g.fillStyle = '#0a1016';
  g.fillRect(0, 0, w, h);
  g.strokeStyle = '#cfe6f2';
  g.fillStyle = '#cfe6f2';
  g.font = `600 ${Math.round(h * 0.3)}px Bahnschrift, Consolas, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'top';
  for (let i = -20; i <= 20; i++) {
    const x = w / 2 + (i * (w / 2 - 8)) / 20;
    const major = i % 5 === 0;
    g.lineWidth = major ? 3 : 1.5;
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x, major ? h * 0.5 : h * 0.3);
    g.stroke();
    if (major) g.fillText(String(Math.abs(i)), x, h * 0.56);
  }
}

export class CoulombExperiment extends Experiment {
  constructor(ctx) {
    super(ctx);
    Object.assign(this, meta);
    this.physicsDt = 1 / 480;
    this.historyInterval = 0.2;
    this.sampleInterval = 1 / 60;
    this.camera = { position: [0.5, 1.72, 1.3], target: [0, 1.16, 0.02] };
    this.activePreset = 'standard';
    this._pts = [];
    this._fitN = null;
    this._fitK = null;
    this._period = 0;
    this._cross = [];
    this._labels = [];
    this._dragPlane = new THREE.Plane();
    this._wasPaused = false;
    this.tips = [
      '拖拽探针球改变它与小球的距离 r；扭秤稳定后，扭转角 θ 反映静电力的大小。',
      '点击"记录数据点"：由平衡角 θ 与扭丝扭转系数 κ 反推静电力 F = κθ/(L·sinφ)。',
      '在 4 个不同距离下记录数据，再对 (r, F) 做幂律拟合：指数应为 −2（平方反比律）。',
      '把两个电荷都调为 0 后点击"拨动一下"：细杆自由振荡，由周期 T 可测出扭转系数 κ = 4π²I/T²。',
      '改变电荷量：力与 q₁·q₂ 成正比；把一个电荷调成负值，作用力变为吸引。',
      '右侧"力–距离"图用对数坐标，平方反比律表现为斜率 −2 的直线。',
    ];
  }

  // ------------------------------------------------------------------ 参数
  defineParams() {
    return [
      { key: 'q1', label: '小球电荷 q₁', unit: 'nC', min: -30, max: 30, step: 1, value: 20, group: '电荷 · CHARGE' },
      { key: 'q2', label: '探针电荷 q₂', unit: 'nC', min: -30, max: 30, step: 1, value: 20, group: '电荷 · CHARGE', hint: '负值表示异号（吸引）' },
      { key: 'r0', label: '探针距离 r', unit: 'cm', min: 3, max: 12, step: 0.1, value: 5, group: '装置 · SETUP', hint: '可直接拖拽探针球' },
      { key: 'kappa', label: '扭转系数 κ', unit: '10⁻⁴ N·m/rad', min: 2, max: 10, step: 0.5, value: 5, group: '装置 · SETUP' },
      { key: 'damp', label: '阻尼 b', unit: '10⁻⁵ N·m·s', min: 0.5, max: 6, step: 0.5, value: 2, group: '装置 · SETUP', hint: '越小稳定越慢' },
      { key: 'rate', label: '时间流速', unit: '×', min: 0.25, max: 4, step: 0.25, value: 1, group: '显示 · VIEW' },
    ];
  }

  _set(o) {
    for (const [k, v] of Object.entries(o)) this.params[k] = v;
  }

  definePresets() {
    return [
      { id: 'standard', name: '标准测量', desc: 'q₁ = q₂ = 20 nC、r = 5 cm：同号相斥，扭秤稳定后读出扭转角。', apply: (e) => e._set({ q1: 20, q2: 20, r0: 5, kappa: 5, damp: 2, rate: 1 }) },
      { id: 'far', name: '远距离', desc: 'r = 10 cm：距离加倍，静电力减为 1/4。', apply: (e) => e._set({ q1: 20, q2: 20, r0: 10, kappa: 5, damp: 2, rate: 1 }) },
      { id: 'attract', name: '异号相吸', desc: 'q₂ = −20 nC：作用力变为吸引，扭转角反向。', apply: (e) => e._set({ q1: 20, q2: -20, r0: 5, kappa: 5, damp: 2, rate: 1 }) },
      { id: 'free', name: '自由振荡', desc: '两个电荷都为零：点击"拨动一下"后细杆自由振荡，用于测量扭转系数。', apply: (e) => e._set({ q1: 0, q2: 0, r0: 5, kappa: 5, damp: 0.5, rate: 1 }) },
      { id: 'big', name: '大电荷', desc: 'q₁ = q₂ = 30 nC、r = 3 cm：静电力很大，扭转角显著。', apply: (e) => e._set({ q1: 30, q2: 30, r0: 3, kappa: 5, damp: 2, rate: 1 }) },
    ];
  }

  defineActions() {
    return [
      { id: 'record', label: '记录数据点', primary: true, hint: '由当前平衡角反推静电力并记录 (r, F)', run: (e) => e.recordPoint() },
      { id: 'kick', label: '拨动一下', hint: '给细杆一个初始角速度，观察自由振荡', run: (e) => e.kick() },
      { id: 'clear', label: '清除测量数据', run: (e) => e.clearData() },
    ];
  }

  // ------------------------------------------------------------------ 教学数据
  _I() {
    return P.momentOfInertia(M_ROD, M_BALL, L) + M_BALL * L * L; // 杆 + 小球 + 配重
  }

  _kappa() {
    return this.params.kappa * 1e-4;
  }

  defineTasks() {
    return [
      {
        id: 'inverse',
        title: '验证平方反比律',
        prompt: '保持电荷不变，在 4 个不同距离下记录数据点（每次等扭秤稳定后记录），对 (r, F) 做幂律拟合，指数应为 −2（偏差小于 5%）。',
        hint: '把探针距离依次调到 4、6、8、10 cm，各记录一次。',
        explain: '库仑定律 F = k·q₁q₂/r²：力与距离的平方成反比。扭秤把微小的静电力转换为可测的扭转角，这正是库仑当年用的方法。',
        check: (e) => {
          const f = e._fitN;
          const rel = f ? Math.abs(f.n + 2) / 2 : 1;
          return { done: !!f && f.count >= 4 && rel < 0.05, progress: f ? Math.min(1, 1 - rel / 0.05) * Math.min(1, f.count / 4) : Math.min(0.5, e._pts.length / 4), note: f ? `拟合指数 n = ${f.n.toFixed(3)}（应为 −2），${f.count} 个点` : `已记录 ${e._pts.length} 个点` };
        },
      },
      {
        id: 'prop',
        title: '验证力与电荷乘积成正比',
        prompt: '保持距离不变，改变电荷量并记录 3 个以上数据点，确认力与 q₁·q₂ 成正比（线性拟合 R² > 0.99）。',
        hint: '把 q₁ 分别调到 10、20、30 nC（q₂ 保持 20 nC），各记录一次。',
        explain: '库仑力与两个电荷的电荷量乘积成正比：F = k·q₁q₂/r²。',
        check: (e) => {
          const f = e._fitK;
          return { done: !!f && f.count >= 3 && f.r2 > 0.99, progress: f ? Math.min(1, f.count / 3) * 0.5 + 0.5 * f.r2 : Math.min(0.4, e._pts.length / 3), note: f ? `${f.count} 个点，R² = ${f.r2.toFixed(4)}` : `已记录 ${e._pts.length} 个点` };
        },
      },
      {
        id: 'kappa',
        title: '测量扭丝扭转系数',
        prompt: '把两个电荷都调为 0，点击"拨动一下"让细杆自由振荡；由周期 T 计算 κ = 4π²I/T²，与设定值比较（偏差小于 3%）。',
        hint: '周期可从右侧"扭转角随时间"图上读出（相邻两次过零的时间间隔）。',
        explain: '扭丝的扭转系数 κ 很小（10⁻⁴ N·m/rad 量级），因此微小的静电力也能产生可测的扭转角。测量 κ 是扭秤实验的第一步。',
        check: (e) => {
          const T = e._period;
          if (!(T > 0)) return { done: false, progress: 0, note: '请先让细杆自由振荡（电荷为 0 并拨动）' };
          const k = P.torsionCoeff(e._I(), T);
          const rel = Math.abs(k / e._kappa() - 1);
          return { done: rel < 0.03, progress: Math.min(1, 1 - rel / 0.03), note: `T = ${T.toFixed(3)} s → κ = ${(k * 1e4).toFixed(2)}×10⁻⁴ N·m/rad（设定 ${e.params.kappa}）` };
        },
      },
      {
        id: 'charge',
        title: '测量未知电荷',
        prompt: '在已知 q₁ 与距离 r 的情况下，记录数据点并由 F = k·q₁q₂/r² 反推探针电荷 q₂，与设定值比较（偏差小于 5%）。',
        hint: '记录一个点即可：读数面板会给出由力反推的 q₂。',
        explain: '只要测出静电力和距离，就能由库仑定律反推电荷量——这也是密立根油滴实验的思路来源。',
        check: (e) => {
          for (const p of e._pts) {
            if (Math.abs(p.q1) < 1) continue;
            const q2 = (p.F * p.r * p.r) / (P.K_COULOMB * p.q1);
            const rel = Math.abs(q2 / (p.q2 * 1e-9) - 1);
            if (rel < 0.05) return { done: true, progress: 1, note: `由 F 反推 q₂ = ${(q2 * 1e9).toFixed(2)} nC（设定 ${p.q2} nC）` };
          }
          return { done: false, progress: Math.min(0.5, e._pts.length / 1), note: `已记录 ${e._pts.length} 个点` };
        },
      },
    ];
  }

  defineKnowledge() {
    return [
      {
        title: '库仑定律',
        html: `两个点电荷之间的作用力与电荷量的乘积成正比，与距离的平方成反比：
        <div class="formula">F = k·<span class="frac"><span>q₁·q₂</span><span>r²</span></span>，　k = 8.99×10⁹ N·m²/C²</div>
        同号相斥、异号相吸，作用力沿两电荷连线。`,
      },
      {
        title: '扭秤原理',
        html: `细杆悬挂在细金属丝上，静电力 F 作用在杆端小球上，对悬线产生力矩
        <div class="formula">τ = F·L·sinφ</div>
        悬丝被扭转 θ 角后产生回复力矩 κ·θ。平衡时 κ·θ = τ，于是
        <div class="formula">F = <span class="frac"><span>κ·θ</span><span>L·sinφ</span></span></div>
        扭丝的 κ 很小（10⁻⁴ N·m/rad），所以微小的力也能产生可测的角度。`,
      },
      {
        title: '扭转系数的测量',
        html: `让细杆自由扭转振荡，周期只由转动惯量 I 和扭转系数 κ 决定：
        <div class="formula">T = 2π·√(I/κ)　⇒　κ = 4π²·I/T²</div>
        测出周期 T 就能得到 κ。这是扭秤实验必须先做的标定。`,
      },
      {
        title: '平方反比律的验证',
        html: `在若干距离下测出力，作 log F – log r 图，应得到斜率为 −2 的直线：
        <div class="formula">log F = log(k·q₁q₂) − 2·log r</div>
        库仑正是用扭秤在 1785 年验证了平方反比律，其精度后来被卡文迪许等人的实验不断提高。`,
      },
      {
        title: '电量的单位',
        html: `1 库仑的电量极大：两个 1 C 的电荷相距 1 m 时作用力约 9×10⁹ N。实验中常用纳库（nC）、皮库（pC）。
        元电荷 e = 1.602×10⁻¹⁹ C，1 nC ≈ 6.2×10⁹ 个电子。`,
      },
    ];
  }

  defineExtensions() {
    return [
      { q: '为什么扭秤要用细金属丝悬挂？', a: '细金属丝的扭转系数很小，微小的力矩就能产生明显的扭转角；同时金属丝没有摩擦，扭转角可以精确读出（配合小镜反射光束）。' },
      { q: '为什么要等扭秤稳定后再读数？', a: '扭摆是有阻尼的振荡系统，需要等振幅衰减到可忽略，扭转角才等于平衡角。阻尼太小稳定慢，太大又会影响灵敏度。' },
      { q: '如果小球带正电、探针带负电，扭转角会怎样？', a: '作用力变为吸引，小球向探针方向偏转，扭转角符号相反，但大小规律相同（仍满足平方反比）。' },
      { q: '实验中为什么要用小镜和光束（光杠杆）？', a: '扭转角通常只有几度甚至更小。用小镜把光束反射到远处的刻度尺上，光点的位移是镜面转角的 2 倍乘以光程，可以把微小角度放大几十倍。' },
      { q: '库仑扭秤为什么能测出这么小的力？', a: '因为扭丝的 κ 极小（10⁻⁴ N·m/rad），1 μN 的力作用在 10 cm 的杆上就能产生 10⁻⁶ rad 的扭转角，配合光杠杆可分辨。' },
      { q: '空气中的扭秤为什么要放在玻璃罩里？', a: '玻璃罩可以减小空气流动和温度变化对细丝的影响，同时保持干燥，避免静电泄漏。' },
    ];
  }

  defineGraphs() {
    return [
      new LinePlot({
        title: '扭转角 θ 随时间（稳定后即为平衡角）',
        window: 30,
        yLabel: 'mrad',
        xLabel: 't (s)',
        series: [{ label: 'θ', color: PALETTE.cyan, get: (e) => e.state[S.TH] * 1000 }],
      }),
      new CustomPlot({
        title: '静电力 F – 距离 r（对数坐标，斜率应为 −2）',
        height: 200,
        xLabel: 'r (cm)',
        yLabel: 'F (μN)',
        draw: function (g, w, h, e) {
          const pts = e._pts;
          const xs = pts.map((p) => Math.log10(p.r * 100));
          const ys = pts.map((p) => Math.log10(Math.max(1e-6, p.F * 1e6)));
          let xlo = 0.4;
          let xhi = 1.15;
          let ylo = -1;
          let yhi = 3.5;
          if (pts.length) {
            xlo = Math.min(...xs) - 0.08;
            xhi = Math.max(...xs) + 0.08;
            ylo = Math.min(...ys) - 0.3;
            yhi = Math.max(...ys) + 0.3;
          }
          const R = this._axes(g, w, h, [xlo, xhi], [ylo, yhi], { xTicks: null, yTicks: null });
          const X = (x) => R.x0 + (R.pw * (x - xlo)) / (xhi - xlo);
          const Y = (y) => R.y0 + R.ph * (1 - (y - ylo)) / (yhi - ylo);
          g.save();
          g.font = '10px Bahnschrift, Consolas, sans-serif';
          g.fillStyle = 'rgba(190,220,245,0.55)';
          g.textAlign = 'center';
          g.textBaseline = 'top';
          for (let v = Math.ceil(xlo * 10) / 10; v <= xhi; v += 0.1) {
            if (Math.abs(v * 10 - Math.round(v * 10)) > 1e-6) continue;
            g.fillText((10 ** v).toFixed(v < 1 ? 1 : 0), X(v), R.y0 + R.ph + 4);
          }
          g.textAlign = 'right';
          g.textBaseline = 'middle';
          for (let v = Math.ceil(ylo); v <= yhi; v++) g.fillText(String(10 ** v), R.x0 - 5, Y(v));
          g.restore();
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          // 理论线（斜率 −2）
          const kq = P.K_COULOMB * Math.max(1e-18, Math.abs(e.params.q1 * e.params.q2) * 1e-18);
          g.strokeStyle = PALETTE.cyan;
          g.lineWidth = 1.8;
          g.setLineDash([4, 3]);
          g.beginPath();
          const r1 = 10 ** xlo;
          const r2 = 10 ** xhi;
          g.moveTo(X(xlo), Y(Math.log10((kq / (r1 * r1)) * 1e6)));
          g.lineTo(X(xhi), Y(Math.log10((kq / (r2 * r2)) * 1e6)));
          g.stroke();
          g.setLineDash([]);
          // 拟合线
          const f = e._fitN;
          if (f) {
            g.strokeStyle = PALETTE.green;
            g.lineWidth = 1.8;
            g.beginPath();
            g.moveTo(X(xlo), Y(Math.log10(f.A * 1e6) + f.n * xlo));
            g.lineTo(X(xhi), Y(Math.log10(f.A * 1e6) + f.n * xhi));
            g.stroke();
          }
          g.fillStyle = PALETTE.amber;
          for (const p of pts) {
            g.beginPath();
            g.arc(X(Math.log10(p.r * 100)), Y(Math.log10(Math.max(1e-6, p.F * 1e6))), 3, 0, Math.PI * 2);
            g.fill();
          }
          g.restore();
        },
      }),
      new CustomPlot({
        title: '静电力 F – 电荷乘积 q₁q₂（应为过原点的直线）',
        height: 190,
        xLabel: 'q₁q₂ (nC²)',
        yLabel: 'F (μN)',
        draw: function (g, w, h, e) {
          const pts = e._pts.map((p) => ({ x: p.q1 * p.q2, y: p.F * 1e6 }));
          const xhi = Math.max(100, ...pts.map((p) => Math.abs(p.x))) * 1.15;
          const yhi = Math.max(1, ...pts.map((p) => Math.abs(p.y))) * 1.15;
          const R = this._axes(g, w, h, [-xhi, xhi], [-yhi, yhi], { xTicks: niceTicks(-xhi, xhi, 5), yTicks: niceTicks(-yhi, yhi, 4) });
          const X = (x) => R.x0 + (R.pw * (x + xhi)) / (2 * xhi);
          const Y = (y) => R.y0 + R.ph * (1 - (y + yhi) / (2 * yhi));
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          const f = e._fitK;
          if (f) {
            g.strokeStyle = PALETTE.green;
            g.lineWidth = 1.8;
            g.setLineDash([4, 3]);
            g.beginPath();
            g.moveTo(X(-xhi), Y(-f.k * xhi));
            g.lineTo(X(xhi), Y(f.k * xhi));
            g.stroke();
            g.setLineDash([]);
          }
          g.fillStyle = PALETTE.amber;
          for (const p of pts) {
            g.beginPath();
            g.arc(X(p.x), Y(p.y), 3, 0, Math.PI * 2);
            g.fill();
          }
          g.restore();
        },
      }),
      new LinePlot({
        title: '自由振荡周期测量（相邻过零点）',
        window: 30,
        yLabel: 'mrad',
        xLabel: 't (s)',
        series: [{ label: 'θ', color: PALETTE.magenta, get: (e) => (Math.abs(e.params.q1 * e.params.q2) < 1e-9 ? e.state[S.TH] * 1000 : NaN) }],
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

    // —— 底座与玻璃罩 ——
    const base = add(new THREE.BoxGeometry(0.62, 0.03, 0.62), mat.blackAnodized);
    base.position.set(0, 0.015, 0);
    const glass = mat.glass.clone();
    glass.userData.shared = false;
    glass.opacity = 0.06;
    glass.envMapIntensity = 0.5;
    glass.side = THREE.FrontSide;
    const jar = add(new THREE.CylinderGeometry(0.2, 0.2, 0.3, 48, 1, true), glass, false, false);
    jar.position.set(0, 0.03 + 0.15, 0);
    const lid = add(new THREE.CylinderGeometry(0.21, 0.21, 0.016, 48), mat.darkMetal);
    lid.position.set(0, 0.338, 0);
    const knob = add(new THREE.CylinderGeometry(0.018, 0.018, 0.03, 24), mat.steel);
    knob.position.set(0, 0.36, 0);

    // —— 悬线与细杆 ——
    const wireLen = 0.33 - AXIS_Y;
    const wire = add(new THREE.CylinderGeometry(0.0008, 0.0008, wireLen, 8), mat.steel, false, false);
    wire.position.set(0, AXIS_Y + wireLen / 2, 0);
    this.rodGroup = new THREE.Group();
    this.rodGroup.position.set(0, AXIS_Y, 0);
    this.root.add(this.rodGroup);
    add(new THREE.CylinderGeometry(0.003, 0.003, 2 * L, 12).rotateZ(Math.PI / 2), mat.aluminum, true, true, this.rodGroup);
    this.ballMat = new THREE.MeshStandardMaterial({ color: 0xd9b25a, metalness: 1, roughness: 0.3, emissive: 0x3a2a08, emissiveIntensity: 0.5 });
    this.ballMat.userData.shared = false;
    this.ball = add(new THREE.SphereGeometry(0.014, 24, 16), this.ballMat, true, true, this.rodGroup);
    this.ball.position.set(L, 0, 0);
    const cw = add(new THREE.SphereGeometry(0.011, 20, 14), mat.darkMetal, true, true, this.rodGroup);
    cw.position.set(-L, 0, 0);
    // 小镜（光杠杆）
    const mirror = add(new THREE.BoxGeometry(0.002, 0.016, 0.012), mat.chrome, false, false, this.rodGroup);
    mirror.position.set(0, 0.004, 0);

    // —— 探针球（可拖拽）——
    this.probeGroup = new THREE.Group();
    this.root.add(this.probeGroup);
    this.probeMat = new THREE.MeshStandardMaterial({ color: 0xd9b25a, metalness: 1, roughness: 0.3, emissive: 0x3a2a08, emissiveIntensity: 0.5 });
    this.probeMat.userData.shared = false;
    this.probe = add(new THREE.SphereGeometry(0.012, 24, 16), this.probeMat, true, true, this.probeGroup);
    const handle = add(new THREE.CylinderGeometry(0.004, 0.004, 0.2, 14), mat.ceramic ? mat.std({ color: 0x8c897f, metalness: 0, roughness: 0.55 }) : mat.plasticWhite, true, true, this.probeGroup);
    handle.position.set(0, -0.1, 0);
    const foot = add(new THREE.BoxGeometry(0.05, 0.012, 0.05), mat.darkMetal, true, true, this.probeGroup);
    foot.position.set(0, -0.2, 0);

    // —— 刻度盘（底部）——
    const scaleTex = drawnTexture(drawScale, { w: 1024, h: 96 });
    const scaleMat = new THREE.MeshStandardMaterial({ map: scaleTex, roughness: 0.5, metalness: 0.2, emissive: 0xffffff, emissiveMap: scaleTex, emissiveIntensity: 0.25 });
    scaleMat.userData.shared = false;
    const scale = add(new THREE.PlaneGeometry(0.3, 0.028).rotateX(-Math.PI / 2), scaleMat, false, false);
    scale.position.set(0, 0.0305, 0.19);
    // 指针
    this.pointer = add(new THREE.BoxGeometry(0.002, 0.002, 0.06), mat.glowAmber, false, false);
    this.pointer.position.set(0, 0.034, 0.16);

    // —— 光杠杆：激光器 + 反射光束 + 刻度尺 ——
    const laser = add(new THREE.BoxGeometry(0.05, 0.04, 0.09), mat.darkMetal);
    laser.position.set(-0.26, AXIS_Y + 0.004, 0);
    this.beamMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff3a2a).multiplyScalar(1.4), transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false });
    this.beamMat.userData.shared = false;
    this.beamIn = add(new THREE.CylinderGeometry(0.0012, 0.0012, 1, 8).rotateZ(Math.PI / 2), this.beamMat, false, false);
    this.beamOut = add(new THREE.CylinderGeometry(0.0012, 0.0012, 1, 8).rotateZ(Math.PI / 2), this.beamMat, false, false);
    const ruler = add(new THREE.BoxGeometry(0.02, 0.03, 0.4), mat.darkMetal);
    ruler.position.set(0.27, AXIS_Y + 0.004, 0);

    // —— 力矢量 ——
    this.fArrow = new VectorArrow({ color: 0xff6fb5, radius: 0.0022, headLength: 0.02, headRadius: 0.006 });
    this.root.add(this.fArrow.group);

    // —— 空间标签 ——
    const L2 = this.ctx.labels;
    const world = (x, y, z) => _w.set(x, y + LAB.benchY, z);
    this.labBall = L2.add({ text: () => `小球 q₁ = ${this.params.q1} nC`, position: () => world(L * Math.cos(this.state[S.TH]) - 0.05, AXIS_Y + 0.035, -L * Math.sin(this.state[S.TH])), color: 'amber', offset: [0, -4] });
    this.labProbe = L2.add({ text: () => `探针 q₂ = ${this.params.q2} nC · r = ${this.params.r0.toFixed(1)} cm`, position: () => world(L + 0.07, AXIS_Y + 0.035, -this.params.r0 * 0.01), color: 'green', offset: [0, -4] });
    this.labTheta = L2.add({ text: () => `θ = ${(this.state[S.TH] * 1000).toFixed(2)} mrad`, position: () => world(0, 0.05, 0.2), color: 'cyan', offset: [0, -2] });
    this.labF = L2.add({ text: () => `F = ${(this.state[S.F] * 1e6).toFixed(2)} μN`, position: () => world(L + 0.05, AXIS_Y - 0.03, this.params.r0 * 0.005), color: 'magenta', offset: [0, -2] });
    this.labK = L2.add({ text: () => `κ = ${this.params.kappa}×10⁻⁴ N·m/rad`, position: () => world(-0.12, 0.42, 0), color: 'white', cls: 'plain', offset: [0, -2] });
    this._labels.push(this.labBall, this.labProbe, this.labTheta, this.labF, this.labK);

    // —— 拖拽探针改变距离 ——
    this.ctx.drag.add(this.probeGroup, {
      plane: () => this._dragPlane.setFromNormalAndCoplanarPoint(_v.set(0, 0, 1), _w.set(L, AXIS_Y + LAB.benchY, 0)),
      onStart: () => {
        this._wasPaused = this.ctx.app.sim.paused;
        this.ctx.app.sim.paused = true;
      },
      onDrag: (pt) => {
        const r = -pt.z * 100;
        this.setParam('r0', Math.min(12, Math.max(3, Math.round(r * 10) / 10)));
      },
      onEnd: () => {
        this.ctx.app.sim.paused = this._wasPaused;
        this.ctx.app.ui.syncTransport();
      },
    });
  }

  // ------------------------------------------------------------------ 物理
  _initState() {
    this.allocState(N_STATE);
    this._cross = [];
    this._period = 0;
  }

  _afterReset() {
    this._cross = [];
    this._period = 0;
  }

  _afterRestore() {
    this._cross = [];
    this._period = 0;
  }

  _step(h) {
    const q = this.params;
    const s = this.state;
    const r0 = q.r0 * 0.01;
    const q1 = q.q1 * 1e-9;
    const q2 = q.q2 * 1e-9;
    const k = this._kappa();
    const b = q.damp * 1e-5;
    const I = this._I();
    const dt = h * q.rate;
    // 细分的固定步长积分（保证扭摆稳定）
    const n = Math.max(1, Math.round(dt / (1 / 960)));
    const hh = dt / n;
    let g = null;
    for (let i = 0; i < n; i++) {
      g = P.probeGeometry(L, s[S.TH], r0, q1, q2);
      P.stepTorsion(s, S.TH, hh, I, k, b, g.tau);
    }
    s[S.TAU] = g ? g.tau : 0;
    s[S.D] = g ? g.d : 0;
    // 由平衡角反推力（几何修正：sinφ = |r × d̂|/L）
    const th = s[S.TH];
    const sx = L * Math.cos(th);
    const sy = L * Math.sin(th);
    const dx = L - sx;
    const dy = r0 - sy;
    const d = Math.hypot(dx, dy) || 1;
    const sinPhi = Math.abs((sx * dy - sy * dx) / (L * d));
    s[S.SINPHI] = sinPhi;
    s[S.F] = sinPhi > 1e-4 ? (k * Math.abs(th)) / (L * sinPhi) : 0;
    // 自由振荡周期（电荷为零时）
    if (Math.abs(q1 * q2) < 1e-20) {
      const prev = this._prevTh ?? th;
      if (prev > 0 && th <= 0) {
        this._cross.push(this.time);
        if (this._cross.length > 6) this._cross.shift();
        if (this._cross.length >= 3) this._period = this._cross[this._cross.length - 1] - this._cross[this._cross.length - 2];
      }
      this._prevTh = th;
    } else {
      this._cross = [];
      this._period = 0;
    }
  }

  // —— 测量 ——
  recordPoint() {
    const q = this.params;
    const s = this.state;
    if (Math.abs(s[S.OM]) > 2e-3) {
      this.ctx.ui.toast('扭秤还在振荡，请等它稳定后再记录', 'warn', 3000);
      return;
    }
    if (Math.abs(q.q1 * q.q2) < 1e-9) {
      this.ctx.ui.toast('电荷为零，没有静电力可测', 'warn', 3000);
      return;
    }
    const F = s[S.F];
    this._pts.push({ r: s[S.D], F, q1: q.q1, q2: q.q2, theta: s[S.TH], r0: q.r0 });
    if (this._pts.length > 300) this._pts.shift();
    this._fitN = P.fitPowerLaw(this._pts);
    this._fitK = P.fitProportional(this._pts.map((p) => ({ x: p.q1 * p.q2, y: p.F })));
    this.ctx.ui.toast(`已记录：r = ${(s[S.D] * 100).toFixed(2)} cm，F = ${(F * 1e6).toFixed(2)} μN`, 'info', 2600);
  }

  kick() {
    this.state[S.OM] = 0.25;
    this._cross = [];
    this._period = 0;
    this.ctx.ui.toast('已拨动细杆：观察自由振荡并测量周期', 'info', 2600);
  }

  clearData() {
    this._pts = [];
    this._fitN = null;
    this._fitK = null;
    this.ctx.ui.toast('已清除测量数据', 'info', 2000);
  }

  // ------------------------------------------------------------------ 画面同步
  sync() {
    const q = this.params;
    const s = this.state;
    const th = s[S.TH];
    this.rodGroup.rotation.y = -th;
    const r0 = q.r0 * 0.01;
    // 物理平面 (x, y) 映射到场景 (x, AXIS_Y, −y)：探针放在远侧，小球被推近相机一侧
    this.probeGroup.position.set(L, AXIS_Y, -r0);
    this.rodGroup.rotation.y = th;
    // 指针
    this.pointer.position.set(Math.sin(th) * 0.19, 0.034, 0.19);
    // 电荷发光（同号偏红、异号偏蓝）
    const col = q.q1 >= 0 ? 0xff6a5a : 0x5aa8ff;
    this.ballMat.emissive.set(col).multiplyScalar(Math.min(1, Math.abs(q.q1) / 15) * 1.1);
    this.probeMat.emissive.set(q.q2 >= 0 ? 0xff6a5a : 0x5aa8ff).multiplyScalar(Math.min(1, Math.abs(q.q2) / 15) * 1.1);
    // 力矢量（作用在小球上，沿两球连线）
    const sx = L * Math.cos(th);
    const sy = L * Math.sin(th);
    const dx = L - sx;
    const dy = r0 - sy;
    const d = Math.hypot(dx, dy) || 1;
    const sgn = q.q1 * q.q2 >= 0 ? -1 : 1;
    const F = s[S.F];
    const len = Math.min(0.09, Math.sqrt(F * 1e6) * 0.02);
    if (F > 1e-9 && this.show.vectors) {
      this.fArrow.set(_v.set(sx, AXIS_Y, -sy), _w.set((dx / d) * len * sgn, 0, (-dy / d) * len * sgn));
    } else this.fArrow.group.visible = false;
    // 光杠杆
    const bx = 0;
    const by = AXIS_Y + 0.004;
    const setBeam = (mesh, ax, az, bx2, bz2) => {
      const len = Math.hypot(bx2 - ax, bz2 - az);
      mesh.scale.y = len;
      mesh.position.set((ax + bx2) / 2, by, (az + bz2) / 2);
      mesh.rotation.y = Math.atan2(-(bz2 - az), bx2 - ax);
    };
    setBeam(this.beamIn, -0.235, 0, 0, 0);
    // 反射光束：入射沿 +x，反射方向与入射成 2θ
    const refl = 2 * th;
    const outX = 0.27;
    const outZ = outX * Math.tan(refl);
    setBeam(this.beamOut, 0, 0, outX, outZ);
    void bx;
    void sci;
  }

  onShowChange(key, v) {
    if (key === 'vectors') this.fArrow.setVisible(v);
    else if (key === 'labels') for (const l of this._labels) l.setVisible(v);
  }

  // ------------------------------------------------------------------ 读数
  readouts() {
    const q = this.params;
    const s = this.state;
    const k = this._kappa();
    const I = this._I();
    const T = 2 * Math.PI * Math.sqrt(I / k);
    const list = [
      { label: '扭转角 θ', value: (s[S.TH] * 1000).toFixed(3), unit: 'mrad', tone: 'a' },
      { label: '角速度 ω', value: (s[S.OM] * 1000).toFixed(3), unit: 'mrad/s' },
      { label: '静电力 F（由 θ 反推）', value: (s[S.F] * 1e6).toFixed(3), unit: 'μN', tone: 'b' },
      { label: '两球距离 d', value: (s[S.D] * 100).toFixed(2), unit: 'cm' },
      { label: '小球电荷 q₁', value: q.q1.toFixed(0), unit: 'nC' },
      { label: '探针电荷 q₂', value: q.q2.toFixed(0), unit: 'nC' },
      { label: '扭转系数 κ', value: (k * 1e4).toFixed(2), unit: '10⁻⁴ N·m/rad' },
      { label: '转动惯量 I', value: sci(I, 2), unit: 'kg·m²' },
      { label: '理论周期 T', value: T.toFixed(3), unit: 's' },
      { label: '实测周期 T', value: this._period > 0 ? this._period.toFixed(3) : '—', unit: 's', tone: 'good' },
      { label: '力臂 sinφ', value: s[S.SINPHI].toFixed(4), unit: '' },
    ];
    if (this._fitN) list.push({ label: '幂律拟合指数 n', value: this._fitN.n.toFixed(3), unit: '', tone: 'good' });
    if (this._pts.length) {
      const p = this._pts[this._pts.length - 1];
      if (Math.abs(p.q1) > 0.5) {
        const q2 = (p.F * p.r * p.r) / (P.K_COULOMB * p.q1 * 1e-9);
        list.push({ label: '由 F 反推的 q₂', value: (q2 * 1e9).toFixed(2), unit: 'nC', tone: 'good' });
      }
    }
    return list;
  }

  series() {
    const q = this.params;
    const s = this.state;
    return {
      theta_mrad: s[S.TH] * 1000,
      omega_mrad_s: s[S.OM] * 1000,
      F_uN: s[S.F] * 1e6,
      d_cm: s[S.D] * 100,
      q1_nC: q.q1,
      q2_nC: q.q2,
      kappa: this._kappa(),
      period_s: this._period,
    };
  }
}

export function create(ctx) {
  return new CoulombExperiment(ctx);
}
