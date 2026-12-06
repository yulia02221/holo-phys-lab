// ============================================================================
// 实验 · 惠斯通电桥（滑线式）
// 传统教具难以呈现：不平衡电流如何随滑片位置连续变化（而不是只有"偏 / 不偏"）、
// 平衡条件 R₁Rₓ = R₂R₃ 的定量验证、以及灵敏度与电源电压、检流计内阻的关系
//   · 物理内核：src/experiments/bridge/physics.js（三节点网络 + 检流计指针二阶响应）
//   · 画面：滑线 + 可拖拽滑片 + 标准电阻 / 待测电阻 + 检流计（指针实时偏转）
// ============================================================================
import * as THREE from 'three';
import { Experiment, sci } from '../../core/experiment.js';
import { LinePlot, CustomPlot, PALETTE } from '../../core/plotting.js';
import { LAB } from '../../core/environment.js';
import { drawnTexture } from '../../core/textures.js';
import * as P from './physics.js';

export const meta = {
  id: 'bridge',
  name: '惠斯通电桥',
  en: 'WHEATSTONE BRIDGE',
  tagline: '平衡法测电阻：R₁Rₓ = R₂R₃',
};

const BASE_T = 0.02;
const Y_WIRE = 0.05; // 滑线高度
const Z_WIRE = 0.14; // 滑线前后位置
const Z_RES = -0.1; // 电阻支路前后位置
const Y_RES = 0.05;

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

export class BridgeExperiment extends Experiment {
  constructor(ctx) {
    super(ctx);
    Object.assign(this, meta);
    this.camera = { position: [0.06, 1.86, 1.3], target: [0, 0.98, 0.02] };
    this.activePreset = 'standard';
    this._dragPlane = new THREE.Plane();
    this._labels = [];
    this._pts = [];
    this._curve = [];
    this._lastPos = -1;
    this._wires = [];
    this.tips = [
      '拖动滑片：检流计指针会连续偏转，指针回到零位时电桥平衡。',
      '平衡时 R₁·Rₓ = R₂·R₃：滑线两段的电阻比就等于标准电阻与待测电阻之比。',
      '平衡位置只取决于电阻之比，与电源电压无关——所以平衡法测电阻不受电源波动影响。',
      '把电源电压调低：指针偏转变小，灵敏度下降，但平衡点位置不变。',
      '换不同的标准电阻 R₃ 再测同一个 Rₓ：平衡点会移动，但测得的 Rₓ 相同。',
      '打开"自动扫描"：滑片自动扫过整条滑线，可以完整看到 I_g 随位置的变化曲线。',
    ];
  }

  // ------------------------------------------------------------------ 参数
  defineParams() {
    const rebuild = (v, e) => e._rebuild();
    return [
      { key: 'Lw', label: '滑线长度 L', unit: 'm', min: 0.4, max: 0.8, step: 0.05, value: 0.8, group: '滑线 · WIRE', hint: '改变后重建滑线与底板', reset: true, onChange: rebuild },
      { key: 'Rw', label: '滑线总电阻 R_w', unit: 'Ω', min: 1, max: 20, step: 0.5, value: 10, group: '滑线 · WIRE', hint: '康铜丝约 10 Ω/m' },
      { key: 'pos', label: '滑片位置 x/L', unit: '', min: 0.02, max: 0.98, step: 0.001, value: 0.5, group: '滑线 · WIRE', hint: '也可直接拖拽滑片' },
      { key: 'R3', label: '标准电阻 R₃', unit: 'Ω', min: 1, max: 100, step: 0.5, value: 10, group: '桥臂 · ARMS', hint: '已知阻值的标准电阻' },
      { key: 'Rx', label: '待测电阻 Rₓ', unit: 'Ω', min: 1, max: 100, step: 0.5, value: 15, group: '桥臂 · ARMS', hint: '实验要测量的电阻' },
      { key: 'E', label: '电源电动势 E', unit: 'V', min: 0.5, max: 6, step: 0.1, value: 3, group: '电源与检流计 · SOURCE', hint: '电压越高灵敏度越高' },
      { key: 'r', label: '电源内阻 r', unit: 'Ω', min: 0, max: 5, step: 0.1, value: 0.5, group: '电源与检流计 · SOURCE', hint: '干电池内阻约 0.5 Ω' },
      { key: 'Rg', label: '检流计内阻 R_g', unit: 'Ω', min: 10, max: 1000, step: 10, value: 100, group: '电源与检流计 · SOURCE', hint: '内阻越小越灵敏' },
      { key: 'sweep', label: '自动扫描', type: 'toggle', value: false, group: '测量 · MEASURE', hint: '滑片自动扫过整条滑线并记录 I_g–x 曲线' },
      { key: 'rate', label: '时间流速', unit: '×', min: 0.2, max: 2, step: 0.1, value: 1, group: '测量 · MEASURE', hint: '放慢后可以看清指针的摆动过程' },
    ];
  }

  _set(o) {
    for (const [k, v] of Object.entries(o)) this.params[k] = v;
  }

  definePresets() {
    return [
      { id: 'standard', name: '标准（待测 15 Ω）', desc: 'R₃ = 10 Ω、Rₓ = 15 Ω：平衡点在 x/L = 0.4，滑片现在在 0.5，指针偏转。', apply: (e) => e._set({ Lw: 0.8, Rw: 10, pos: 0.5, R3: 10, Rx: 15, E: 3, r: 0.5, Rg: 100, sweep: false }) },
      { id: 'balanced', name: '已平衡', desc: '滑片正好在平衡点：检流计指零，R₁Rₓ = R₂R₃。', apply: (e) => e._set({ Lw: 0.8, Rw: 10, pos: 0.4, R3: 10, Rx: 15, E: 3, r: 0.5, Rg: 100, sweep: false }) },
      { id: 'sensitive', name: '高灵敏度', desc: 'E = 6 V、R_g = 30 Ω：同样的不平衡量引起更大的偏转。', apply: (e) => e._set({ Lw: 0.8, Rw: 10, pos: 0.5, R3: 10, Rx: 15, E: 6, r: 0.5, Rg: 30, sweep: false }) },
      { id: 'lowvolt', name: '低电压（灵敏度低）', desc: 'E = 1 V：指针偏转明显变小，但平衡点位置不变。', apply: (e) => e._set({ Lw: 0.8, Rw: 10, pos: 0.5, R3: 10, Rx: 15, E: 1, r: 0.5, Rg: 100, sweep: false }) },
      { id: 'swap', name: '交换桥臂', desc: 'R₃ = 15 Ω、Rₓ = 10 Ω：平衡点移到 x/L = 0.6——平衡位置只取决于比值。', apply: (e) => e._set({ Lw: 0.8, Rw: 10, pos: 0.5, R3: 15, Rx: 10, E: 3, r: 0.5, Rg: 100, sweep: false }) },
      { id: 'thick', name: '粗滑线（20 Ω）', desc: '滑线总电阻 20 Ω：桥臂电流变大，灵敏度略降。', apply: (e) => e._set({ Lw: 0.8, Rw: 20, pos: 0.5, R3: 10, Rx: 15, E: 3, r: 0.5, Rg: 100, sweep: false }) },
    ];
  }

  defineActions() {
    return [
      { id: 'balance', label: '自动找平衡点', primary: true, hint: '用二分法把滑片移到检流计指零的位置', run: (e) => e.autoBalance() },
      { id: 'record', label: '记录当前测量', hint: '把滑片位置、R₁、R₂ 与测得的 Rₓ 记入测量表', run: (e) => e.record() },
      { id: 'clear', label: '清空测量数据', run: (e) => e.clearData() },
    ];
  }

  // ------------------------------------------------------------------ 教学数据
  defineTasks() {
    return [
      {
        id: 'balance',
        title: '调平衡并测出待测电阻',
        prompt: '拖动滑片（或点"自动找平衡点"）使检流计指零：测得的 Rₓ 与设定值偏差应小于 2%。',
        hint: '平衡时 Rₓ = R₃·R₂/R₁ = R₃·(1 − x/L)/(x/L)。',
        explain: '平衡法把"测电阻"变成了"测长度"：滑线两段电阻之比等于它们的长度之比，而长度可以用毫米刻度精确读出。',
        check: (e) => {
          const s = e.state;
          const q = e.params;
          if (Math.abs(s[P.S.IG]) > 1e-6) return { done: false, progress: 0.35, note: `检流计电流 ${sci(s[P.S.IG], 3)} A（需小于 1 μA）` };
          const dev = Math.abs(s[P.S.RXM] / q.Rx - 1);
          return {
            done: dev < 0.02,
            progress: Math.min(0.95, 0.6 + 0.35 * (1 - Math.min(1, dev / 0.05))),
            note: `平衡：测得 Rₓ = ${s[P.S.RXM].toFixed(2)} Ω（设定 ${q.Rx} Ω，偏差 ${(dev * 100).toFixed(2)}%）`,
          };
        },
      },
      {
        id: 'condition',
        title: '验证平衡条件',
        prompt: '在平衡状态下读出 R₁·Rₓ 与 R₂·R₃：两者应相等（偏差小于 1%）。',
        hint: '不平衡度 (R₁Rₓ − R₂R₃)/(R₁Rₓ) 在平衡时为 0。',
        explain: '平衡条件的本质是：两个中间节点电位相等，检流计中没有电流，两个桥臂各自成为独立的分压器。',
        check: (e) => {
          const s = e.state;
          const q = e.params;
          const dev = Math.abs(s[P.S.UNBAL]);
          return {
            done: dev < 0.01 && Math.abs(s[P.S.IG]) < 1e-6,
            progress: Math.min(0.95, 0.4 + 0.5 * (1 - Math.min(1, dev / 0.1))),
            note: `R₁·Rₓ = ${(s[P.S.R1] * q.Rx).toFixed(3)}，R₂·R₃ = ${(s[P.S.R2] * q.R3).toFixed(3)}，不平衡度 ${(dev * 100).toFixed(3)}%`,
          };
        },
      },
      {
        id: 'sensitivity',
        title: '灵敏度与电源电压',
        prompt: '把电源电压降到 1 V，再把滑片偏离平衡点 2%：此时的检流计电流应小于高电压（3 V 以上）时的一半。',
        hint: '平衡点位置与电压无关，但不平衡电流与电压成正比。',
        explain: '提高灵敏度可以减小"读数误差"对测量结果的影响：灵敏度越高，平衡点定位越准。',
        check: (e) => {
          const q = e.params;
          const p = e._p();
          const b = P.balancePos(p);
          const off = P.solve({ ...p, pos: Math.min(0.98, b + 0.02) }).IG;
          const ref = P.solve({ ...p, pos: Math.min(0.98, b + 0.02), E: 3 }).IG;
          const ok = q.E <= 1.05 && Math.abs(off) < 0.5 * Math.abs(ref);
          return {
            done: ok,
            progress: q.E <= 1.05 ? (ok ? 1 : 0.6) : 0.3,
            note: `E = ${q.E} V：偏离平衡点 2% 时 I_g = ${sci(off, 3)} A（E = 3 V 时为 ${sci(ref, 3)} A）`,
          };
        },
      },
      {
        id: 'repeat',
        title: '换标准电阻复测',
        prompt: '用 R₃ = 10 Ω 和 R₃ = 20 Ω 各调一次平衡并记录：两次测得的 Rₓ 都应与设定值相差不到 2%。',
        hint: '换标准电阻后平衡点会移动，但测得的 Rₓ 不变——这正是平衡法的优点。',
        explain: '平衡条件只含电阻之比，所以更换标准电阻只是把平衡点挪到滑线的另一位置，测量结果不变。',
        check: (e) => {
          const q = e.params;
          const ok3 = e._pts.filter((r) => Math.abs(r.R3 - 10) < 1e-6 && Math.abs(r.Rxm / q.Rx - 1) < 0.02).length > 0;
          const ok20 = e._pts.filter((r) => Math.abs(r.R3 - 20) < 1e-6 && Math.abs(r.Rxm / q.Rx - 1) < 0.02).length > 0;
          return {
            done: ok3 && ok20,
            progress: 0.3 + (ok3 ? 0.35 : 0) + (ok20 ? 0.35 : 0),
            note: `已记录 ${e._pts.length} 次：R₃ = 10 Ω ${ok3 ? '✔' : '✘'}，R₃ = 20 Ω ${ok20 ? '✔' : '✘'}`,
          };
        },
      },
    ];
  }

  defineKnowledge() {
    return [
      {
        title: '电桥平衡条件',
        html: `四个桥臂满足"对臂乘积相等"时，两个中间节点电位相等，检流计电流为零：
        <div class="formula">I<sub>g</sub> = 0　⇔　R₁·Rₓ = R₂·R₃</div>
        此时两个桥臂各自成为独立的分压器：V_C = E·R₂/(R₁+R₂)，V_D = E·Rₓ/(R₃+Rₓ)。`,
      },
      {
        title: '平衡法测电阻',
        html: `由平衡条件解出待测电阻：
        <div class="formula">Rₓ = R₃·<span class="frac"><span>R₂</span><span>R₁</span></span> = R₃·<span class="frac"><span>L − x</span><span>x</span></span></div>
        滑线电桥把电阻比换成长度比，长度可以用毫米刻度读出，因此测量精度很高。`,
      },
      {
        title: '为什么用平衡法',
        html: `平衡时检流计电流为零，测量结果与电源电压、检流计内阻都无关：
        <div class="formula">Rₓ 只取决于 R₃ 与长度比</div>
        所以电源电压的波动、检流计的灵敏度都不会引入系统误差——这是平衡法优于伏安法的地方。`,
      },
      {
        title: '灵敏度',
        html: `灵敏度描述"不平衡量 → 检流计电流"的放大能力：
        <div class="formula">S = <span class="frac"><span>dI<sub>g</sub></span><span>dx</span></span> ≈ <span class="frac"><span>E</span><span>R_g + R_并</span></span>·<span class="frac"><span>1</span><span>L</span></span>·f(R)</div>
        提高电源电压、减小检流计内阻、增长滑线都能提高灵敏度；平衡点附近灵敏度最高。`,
      },
      {
        title: '不平衡时的电流',
        html: `不平衡时检流计电流由两个中间节点的电位差决定：
        <div class="formula">I<sub>g</sub> = <span class="frac"><span>V_C − V_D</span><span>R_g</span></span></div>
        它随滑片位置连续变化：滑片越过平衡点时电流反向——这就是"指针过零"的由来。`,
      },
    ];
  }

  defineExtensions() {
    return [
      { q: '为什么平衡点与电源电压无关？', a: '平衡条件 R₁Rₓ = R₂R₃ 中不含 E：电压只改变不平衡时的电流大小，不改变电流为零的位置。' },
      { q: '滑线越长越好吗？', a: '滑线越长，同样电阻比对应的长度差越大，读数越精确；但滑线总电阻也变大，桥臂电流减小，灵敏度下降。要折中。' },
      { q: '检流计内阻为什么越小越灵敏？', a: '不平衡电流 I_g = (V_C − V_D)/(R_g + R_并)：R_g 越小，同样电位差产生的电流越大，指针偏转越明显。' },
      { q: '为什么不能用"指针偏转最大"来测电阻？', a: '偏转最大对应的是不平衡最大的位置，与电阻比没有简单关系；平衡法利用的是"电流为零"这个唯一、可精确判断的状态。' },
      { q: '惠斯通电桥能测很小的电阻吗？', a: '不能。测小电阻时引线电阻与接触电阻不可忽略，要改用开尔文双电桥（四端法）。' },
      { q: '交流电桥能测什么？', a: '把电源换成交流、桥臂换成电容或电感，就可以在交流下测电容、电感与损耗——这就是交流电桥。' },
    ];
  }

  defineGraphs() {
    return [
      new LinePlot({
        title: '检流计电流 I_g（随滑片位置变化）',
        window: 20,
        yLabel: 'A',
        xLabel: 't (s)',
        series: [{ label: 'I_g', color: PALETTE.cyan, get: (e) => e.state[P.S.IG] }],
      }),
      new LinePlot({
        title: '各桥臂电流 I₁ / I₂ / I₃ / Iₓ',
        window: 20,
        yLabel: 'A',
        xLabel: 't (s)',
        series: [
          { label: 'I₁', color: PALETTE.amber, get: (e) => e.state[P.S.I1] },
          { label: 'I₂', color: PALETTE.violet, get: (e) => e.state[P.S.I2] },
          { label: 'I₃', color: PALETTE.green, get: (e) => e.state[P.S.I3] },
          { label: 'Iₓ', color: PALETTE.magenta, get: (e) => e.state[P.S.IX] },
        ],
      }),
      new CustomPlot({
        title: 'I_g – 滑片位置曲线（实测点 + 理论曲线）',
        height: 190,
        xLabel: 'x / L',
        yLabel: 'I_g (mA)',
        draw: function (g, w, h, e) {
          const p = e._p();
          const R = this._axes(g, w, h, [0, 1], [-5, 5], { xTicks: [0, 0.25, 0.5, 0.75, 1], yTicks: [-4, -2, 0, 2, 4] });
          const X = (v) => R.x0 + R.pw * v;
          const Y = (v) => R.y0 + R.ph * (1 - (v + 5) / 10);
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          // 理论曲线
          g.strokeStyle = 'rgba(111,230,255,0.55)';
          g.lineWidth = 1.4;
          g.beginPath();
          for (let i = 0; i <= 120; i++) {
            const pos = 0.02 + (0.96 * i) / 120;
            const ig = P.solve({ ...p, pos }).IG * 1e3;
            const x = X(pos);
            const y = Y(Math.max(-5, Math.min(5, ig)));
            if (i === 0) g.moveTo(x, y);
            else g.lineTo(x, y);
          }
          g.stroke();
          // 实测点
          g.fillStyle = PALETTE.amber;
          for (const pt of e._curve) {
            const x = X(pt.pos);
            const y = Y(Math.max(-5, Math.min(5, pt.ig * 1e3)));
            g.beginPath();
            g.arc(x, y, 2, 0, Math.PI * 2);
            g.fill();
          }
          // 平衡点
          const b = P.balancePos(p);
          g.strokeStyle = PALETTE.green;
          g.setLineDash([4, 3]);
          g.beginPath();
          g.moveTo(X(b), R.y0);
          g.lineTo(X(b), R.y0 + R.ph);
          g.stroke();
          g.setLineDash([]);
          // 当前位置
          g.strokeStyle = '#f2fbff';
          g.lineWidth = 1;
          g.beginPath();
          g.moveTo(X(p.pos), R.y0);
          g.lineTo(X(p.pos), R.y0 + R.ph);
          g.stroke();
          g.restore();
        },
      }),
      new CustomPlot({
        title: '平衡检验：R₁·Rₓ 与 R₂·R₃',
        height: 190,
        xLabel: '',
        yLabel: 'Ω²',
        draw: function (g, w, h, e) {
          const s = e.state;
          const q = e.params;
          const a = s[P.S.R1] * q.Rx;
          const b = s[P.S.R2] * q.R3;
          const top = Math.max(1e-6, a, b) * 1.25;
          const R = this._axes(g, w, h, [0, 2], [0, top], { xTicks: null, yTicks: null });
          const items = [
            { x: R.x0 + R.pw * 0.25, v: a, c: PALETTE.cyan, t: 'R₁·Rₓ' },
            { x: R.x0 + R.pw * 0.75, v: b, c: PALETTE.magenta, t: 'R₂·R₃' },
          ];
          g.save();
          for (const it of items) {
            const bh = Math.min(R.ph, (R.ph * it.v) / top);
            const y = R.y0 + R.ph - bh;
            g.fillStyle = it.c;
            g.shadowColor = it.c;
            g.shadowBlur = 8;
            g.fillRect(it.x - 34, y, 68, Math.max(1, bh));
            g.shadowBlur = 0;
            g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
            g.fillStyle = 'rgba(210,235,250,0.85)';
            g.textAlign = 'center';
            g.textBaseline = 'top';
            g.fillText(it.t, it.x, R.y0 + R.ph + 4);
            g.textBaseline = 'bottom';
            g.fillText(it.v.toFixed(2), it.x, y - 2);
          }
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
    this.copper = mat.copper.clone();
    this.copper.userData.shared = false;
    this.steel = mat.std({ color: 0x9aa0a8, metalness: 1, roughness: 0.25 });
    this.steel.userData.shared = false;
    this.resMat = mat.std({ color: 0xcfc7b4, metalness: 0, roughness: 0.55 });
    this.resMat.userData.shared = false;
    this.resXMat = mat.std({ color: 0x6f8fa8, metalness: 0.1, roughness: 0.5 });
    this.resXMat.userData.shared = false;
    this.leadMat = mat.std({ color: 0x2a2e33, metalness: 0.4, roughness: 0.55 });
    this.leadMat.userData.shared = false;
    // 检流计表盘
    const dialTex = drawnTexture(
      (g, w, h) => {
        g.fillStyle = '#e9eef2';
        g.fillRect(0, 0, w, h);
        g.strokeStyle = '#1b2430';
        g.fillStyle = '#1b2430';
        const cx = w / 2;
        const cy = h * 0.92;
        const rad = h * 0.78;
        g.lineWidth = 3;
        for (let i = -10; i <= 10; i++) {
          const a = -Math.PI / 2 + (i / 10) * P.TH_MAX;
          const r0 = rad * (i % 5 === 0 ? 0.86 : 0.93);
          g.beginPath();
          g.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
          g.lineTo(cx + Math.cos(a) * rad, cy + Math.sin(a) * rad);
          g.stroke();
        }
        g.font = `${Math.round(h * 0.13)}px Bahnschrift, Consolas, sans-serif`;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText('−', cx - rad * 0.62, cy - rad * 0.62);
        g.fillText('0', cx, cy - rad * 1.12);
        g.fillText('+', cx + rad * 0.62, cy - rad * 0.62);
        g.font = `${Math.round(h * 0.1)}px Bahnschrift, "Microsoft YaHei UI", sans-serif`;
        g.fillText('G', cx, cy - rad * 0.45);
      },
      { w: 512, h: 256 }
    );
    const dialMat = mat.std({ map: dialTex, metalness: 0, roughness: 0.45 });
    dialMat.userData.shared = false;
    this._dialMat = dialMat;
    // 电阻色环
    this._bandMats = [0xd8392f, 0x2b6fe0, 0xf0a030, 0x1c1f24].map((c) => {
      const m = mat.std({ color: c, metalness: 0.1, roughness: 0.5 });
      m.userData.shared = false;
      return m;
    });
    this._rebuild();
    // 空间标签
    const L2 = this.ctx.labels;
    const world = (x, y, z) => _w.set(x, y + LAB.benchY, z);
    const Lw = () => this.params.Lw;
    this.labPos = L2.add({ text: () => `x = ${(this.params.pos * this.params.Lw).toFixed(3)} m`, position: () => world((this.params.pos - 0.5) * Lw(), Y_WIRE + 0.03, Z_WIRE), color: 'cyan', offset: [0, -6] });
    this.labG = L2.add({ text: () => `I_g = ${sci(this.state[P.S.IG] * 1e3, 3)} mA`, position: () => world(0, 0.15, 0.07), color: 'amber', offset: [0, -4] });
    this.labR = L2.add({ text: () => `R₁ = ${this.state[P.S.R1].toFixed(2)} Ω · R₂ = ${this.state[P.S.R2].toFixed(2)} Ω`, position: () => world(0, Y_WIRE + 0.012, Z_WIRE + 0.07), color: 'white', cls: 'plain', offset: [0, 4] });
    this.labX = L2.add({ text: () => `Rₓ 测得 ${this.state[P.S.RXM].toFixed(2)} Ω`, position: () => world(0.22, Y_RES + 0.05, Z_RES), color: 'green', offset: [0, -4] });
    this.labHit = L2.add({ text: () => '拖拽滑片调节平衡', position: () => world(-0.3, 0.02, 0.2), color: 'white', cls: 'plain', offset: [0, -2] });
    this._labels.push(this.labPos, this.labG, this.labR, this.labX, this.labHit);
  }

  /** 重建底板、滑线与连线（滑线长度变化时调用） */
  _rebuild() {
    const q = this.params;
    const Lw = q.Lw;
    if (this._scene) {
      this.root.remove(this._scene);
      this._scene.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
      });
    }
    this.ctx.drag.clear();
    const g = new THREE.Group();
    this.root.add(g);
    this._scene = g;
    const board = new THREE.Mesh(new THREE.BoxGeometry(Lw + 0.16, BASE_T, 0.44), this.boardMat);
    board.position.set(0, BASE_T / 2, 0.02);
    board.receiveShadow = true;
    g.add(board);
    // 滑线 + 两端接线柱
    const wire = new THREE.Mesh(new THREE.CylinderGeometry(0.0028, 0.0028, Lw, 12).rotateZ(Math.PI / 2), this.copper);
    wire.position.set(0, Y_WIRE, Z_WIRE);
    g.add(wire);
    for (const sx of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.009, Y_WIRE - BASE_T + 0.012, 16), this.brass);
      post.position.set((sx * Lw) / 2, BASE_T + (Y_WIRE - BASE_T + 0.012) / 2, Z_WIRE);
      post.castShadow = true;
      g.add(post);
    }
    // 滑片（可拖拽）
    const slider = new THREE.Group();
    const sBody = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.024, 0.036), this.gun);
    sBody.castShadow = true;
    slider.add(sBody);
    const sKnob = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.007, 0.02, 16), this.brass);
    sKnob.position.set(0, 0.02, 0);
    slider.add(sKnob);
    slider.position.set(0, Y_WIRE + 0.004, Z_WIRE);
    g.add(slider);
    this._slider = slider;
    // 标准电阻 R₃ 与待测电阻 Rₓ
    const resGeo = new THREE.CylinderGeometry(0.012, 0.012, 0.13, 20).rotateZ(Math.PI / 2);
    const bandGeo = new THREE.CylinderGeometry(0.0128, 0.0128, 0.008, 20).rotateZ(Math.PI / 2);
    const mkRes = (x, m, bands) => {
      const r = new THREE.Mesh(resGeo, m);
      r.position.set(x, Y_RES, Z_RES);
      r.castShadow = true;
      g.add(r);
      bands.forEach((bi, i) => {
        const b = new THREE.Mesh(bandGeo, this._bandMats[bi]);
        b.position.set(x - 0.04 + i * 0.022, Y_RES, Z_RES);
        g.add(b);
      });
    };
    mkRes(-0.22, this.resMat, [0, 1, 2]);
    mkRes(0.22, this.resXMat, [3, 2, 1]);
    // 检流计
    const gm = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.11, 0.1), this.gun);
    gm.position.set(0, BASE_T + 0.055, 0.02);
    gm.castShadow = true;
    g.add(gm);
    const dial = new THREE.Mesh(new THREE.PlaneGeometry(0.17, 0.085), this._dialMat);
    dial.position.set(0, BASE_T + 0.058, 0.0705);
    g.add(dial);
    const needle = new THREE.Mesh(new THREE.BoxGeometry(0.0022, 0.062, 0.0015), this.leadMat);
    needle.geometry.translate(0, 0.031, 0);
    needle.position.set(0, BASE_T + 0.02, 0.072);
    g.add(needle);
    this._needle = needle;
    // 电源
    const batt = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.085, 0.075), this.boardMat);
    batt.position.set(-Lw / 2 + 0.06, BASE_T + 0.0425, 0.0);
    batt.castShadow = true;
    g.add(batt);
    const termGeo = new THREE.CylinderGeometry(0.006, 0.006, 0.016, 14);
    for (const [dx, m] of [
      [0.03, this._bandMats[0]],
      [-0.03, this._bandMats[3]],
    ]) {
      const t = new THREE.Mesh(termGeo, m);
      t.position.set(-Lw / 2 + 0.06 + dx, BASE_T + 0.093, 0.0);
      g.add(t);
    }
    // 连线
    const lead = (ax, ay, az, bx, by, bz) => {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(0.0016, 0.0016, 1, 8), this.leadMat);
      setSeg(m, ax, ay, az, bx, by, bz);
      g.add(m);
      return m;
    };
    const yW = Y_WIRE;
    const xl = -Lw / 2;
    const xr = Lw / 2;
    const bx = -Lw / 2 + 0.06;
    lead(bx + 0.03, BASE_T + 0.1, 0.0, bx + 0.03, yW, Z_WIRE * 0.4); // 电源正极引线
    lead(bx + 0.03, yW, Z_WIRE * 0.4, xl, yW, Z_WIRE); // → 滑线左端（节点 A）
    lead(xl, yW, Z_WIRE, -0.285, Y_RES, Z_RES); // A → R₃ 外端
    lead(bx - 0.03, BASE_T + 0.1, 0.0, xr, yW, Z_WIRE); // 电源负极 → 滑线右端（节点 B）
    lead(xr, yW, Z_WIRE, 0.285, Y_RES, Z_RES); // B → Rₓ 外端
    lead(-0.155, Y_RES, Z_RES, 0.155, Y_RES, Z_RES); // R₃ 内端 → Rₓ 内端（节点 D）
    lead(0, Y_RES, Z_RES, 0, BASE_T + 0.11, -0.03); // D → 检流计负接线柱
    lead(0, BASE_T + 0.11, -0.03, 0, BASE_T + 0.11, 0.07);
    this._sliderLead = lead(0, yW, Z_WIRE, 0, BASE_T + 0.11, 0.07); // 滑片 → 检流计正接线柱
    this._geoKey = String(this.params.Lw);
    // 拖拽滑片
    this.ctx.drag.add(slider, {
      plane: () => this._dragPlane.setFromNormalAndCoplanarPoint(_v.set(0, 1, 0), _w.set(0, Y_WIRE + LAB.benchY, Z_WIRE)),
      keepOffset: false,
      onStart: (pt) => this._applyGrab(pt),
      onDrag: (pt) => this._applyGrab(pt),
      onEnd: () => this.ctx.ui?.onParamChanged?.('pos', this.params.pos),
    });
    this.sync(1, 0);
  }

  _applyGrab(pt) {
    const Lw = this.params.Lw;
    const pos = Math.max(0.02, Math.min(0.98, (pt.x + Lw / 2) / Lw));
    this.params.pos = pos;
    this.armTasks();
  }

  // ------------------------------------------------------------------ 物理
  _p() {
    const q = this.params;
    return { Lw: q.Lw, Rw: q.Rw, pos: q.pos, R3: q.R3, Rx: q.Rx, E: q.E, r: q.r, Rg: q.Rg };
  }

  _initState() {
    P.initBridge(this.state, this._p());
  }

  _afterReset() {
    this._pts = [];
    this._curve = [];
    this._lastPos = -1;
    if (this._geoKey !== String(this.params.Lw)) this._rebuild();
  }

  _step(h) {
    const q = this.params;
    // 自动扫描：滑片匀速扫过整条滑线
    if (q.sweep) {
      let pos = q.pos + 0.09 * h * this.params.rate;
      if (pos > 0.98) pos = 0.02;
      q.pos = pos;
      this.ctx.ui?.onParamChanged?.('pos', pos);
    }
    const p = this._p();
    P.stepBridge(this.state, p, h * this.params.rate);
    // 记录 I_g–x 曲线上的点（滑片移动时）
    if (this._lastPos < 0 || Math.abs(q.pos - this._lastPos) > 0.002) {
      this._lastPos = q.pos;
      this._curve.push({ pos: q.pos, ig: this.state[P.S.IG] });
      if (this._curve.length > 400) this._curve.shift();
    }
  }

  /** 二分法找平衡点 */
  autoBalance() {
    const p = this._p();
    let lo = 0.02;
    let hi = 0.98;
    const f = (pos) => P.solve({ ...p, pos }).IG;
    const flo = f(lo);
    const fhi = f(hi);
    if (flo * fhi > 0) {
      this.ctx.ui?.toast?.('当前参数下滑线范围内没有平衡点（两桥臂阻值相差过大）', 'warn', 2800);
      return;
    }
    for (let i = 0; i < 40; i++) {
      const mid = 0.5 * (lo + hi);
      if (f(mid) * flo > 0) lo = mid;
      else hi = mid;
    }
    const pos = Math.round((0.5 * (lo + hi)) / 0.001) * 0.001;
    this.setParam('pos', pos);
    this.ctx.ui?.toast?.(`已找到平衡点：x/L = ${pos.toFixed(3)}，Rₓ 测得 ${P.rxFromPos({ ...p, pos }).toFixed(2)} Ω`, 'good', 2800);
  }

  record() {
    const s = this.state;
    const q = this.params;
    if (Math.abs(s[P.S.IG]) > 1e-5) {
      this.ctx.ui?.toast?.('检流计尚未指零（电流大于 10 μA），请先调平衡再记录', 'warn', 2600);
      return;
    }
    this._pts.push({ pos: q.pos, x: q.pos * q.Lw, R3: q.R3, Rxm: s[P.S.RXM], ig: s[P.S.IG] });
    if (this._pts.length > 20) this._pts.shift();
    this.ctx.ui?.toast?.(`已记录：R₃ = ${q.R3} Ω，x/L = ${q.pos.toFixed(3)}，测得 Rₓ = ${s[P.S.RXM].toFixed(2)} Ω`, 'good', 2600);
  }

  clearData() {
    this._pts = [];
    this._curve = [];
    this.ctx.ui?.toast?.('测量数据已清空', 'info', 1800);
  }

  // ------------------------------------------------------------------ 画面同步
  sync(alpha = 1) {
    const s = this.state;
    const q = this.params;
    const Lw = q.Lw;
    const x = (q.pos - 0.5) * Lw;
    if (this._slider) this._slider.position.set(x, Y_WIRE + 0.004, Z_WIRE);
    if (this._sliderLead) setSeg(this._sliderLead, x, Y_WIRE, Z_WIRE, 0, BASE_T + 0.11, 0.07);
    if (this._needle) this._needle.rotation.z = -this.s(P.S.NEEDLE, alpha);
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
    const b = P.balancePos(p);
    const dev = Math.abs(s[P.S.RXM] / q.Rx - 1);
    const list = [
      { label: '检流计电流 I_g', value: sci(s[P.S.IG], 3), unit: 'A', tone: Math.abs(s[P.S.IG]) < 1e-6 ? 'good' : 'a' },
      { label: '指针偏转', value: ((s[P.S.NEEDLE] / P.TH_MAX) * 100).toFixed(1), unit: '% 满偏' },
      { label: '节点电位 V_C', value: s[P.S.VC].toFixed(4), unit: 'V' },
      { label: '节点电位 V_D', value: s[P.S.VD].toFixed(4), unit: 'V' },
      { label: '滑片位置 x', value: (q.pos * q.Lw).toFixed(3), unit: 'm', tone: 'a' },
      { label: 'R₁（滑线左段）', value: s[P.S.R1].toFixed(3), unit: 'Ω' },
      { label: 'R₂（滑线右段）', value: s[P.S.R2].toFixed(3), unit: 'Ω' },
      { label: '由位置算出的 Rₓ', value: s[P.S.RXM].toFixed(2), unit: 'Ω', tone: 'b' },
      { label: '与设定 Rₓ 的偏差', value: `${(dev * 100).toFixed(2)} %`, unit: '', tone: dev < 0.02 ? 'good' : 'warn' },
      { label: '不平衡度', value: sci(s[P.S.UNBAL], 3), unit: '' },
      { label: '理论平衡位置 x/L', value: b.toFixed(3), unit: '' },
      { label: '灵敏度 dI_g/dx', value: sci(s[P.S.SENS], 3), unit: 'A/m' },
      { label: '电源输出电流', value: sci(s[P.S.ISRC], 3), unit: 'A' },
      { label: '桥臂电流 I₁ / I₂', value: `${sci(s[P.S.I1], 3)} / ${sci(s[P.S.I2], 3)}`, unit: 'A' },
      { label: '桥臂电流 I₃ / Iₓ', value: `${sci(s[P.S.I3], 3)} / ${sci(s[P.S.IX], 3)}`, unit: 'A' },
    ];
    if (this._pts.length) {
      const r = this._pts[this._pts.length - 1];
      list.push({ label: '最近记录：R₃ / x/L / Rₓ', value: `${r.R3} / ${r.pos.toFixed(3)} / ${r.Rxm.toFixed(2)}`, unit: 'Ω', tone: 'good' });
    }
    return list;
  }

  series() {
    const s = this.state;
    const q = this.params;
    return {
      Ig: s[P.S.IG],
      needle: s[P.S.NEEDLE],
      VC: s[P.S.VC],
      VD: s[P.S.VD],
      R1: s[P.S.R1],
      R2: s[P.S.R2],
      Rx_measured: s[P.S.RXM],
      unbalance: s[P.S.UNBAL],
      sensitivity: s[P.S.SENS],
      pos: q.pos,
      E: q.E,
    };
  }
}

export function create(ctx) {
  return new BridgeExperiment(ctx);
}
