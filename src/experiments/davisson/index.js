// ============================================================================
// 实验 · 戴维森-革末电子衍射
// 传统教具难以呈现：电子波长随加速电压的变化、衍射峰位置与级次的关系、
// 以及"由衍射峰反推晶面间距"的完整测量链
//   · 物理内核：src/experiments/davisson/physics.js（德布罗意关系 + 布拉格公式）
//   · 画面：电子枪 + 镍单晶靶 + 可拖拽的探测器（真空室已隐藏）
// ============================================================================
import * as THREE from 'three';
import { Experiment, DEG, sci } from '../../core/experiment.js';
import { LinePlot, CustomPlot, PALETTE } from '../../core/plotting.js';
import { LAB } from '../../core/environment.js';
import * as P from './physics.js';

export const meta = {
  id: 'davisson',
  name: '电子衍射',
  en: 'DAVISSON-GERMER',
  tagline: '物质波：λ = h/p，2d·sinθ = nλ',
};

const BASE_T = 0.02;
const Y0 = 0.14;
const R_ARM = 0.23;

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _w = new THREE.Vector3();
const _v = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);

export class DavissonExperiment extends Experiment {
  constructor(ctx) {
    super(ctx);
    Object.assign(this, meta);
    this.camera = { position: [0.1, 1.8, 1.08], target: [0, 1.0, 0.03] };
    this.activePreset = 'classic';
    this._dragPlane = new THREE.Plane();
    this._labels = [];
    this._pts = [];
    this.tips = [
      '电子被加速后打到镍单晶上，探测器在不同角度记录到强弱变化的电子流——这就是电子的衍射。',
      '经典实验条件：加速电压 54 V 时电子波长约 0.167 nm，在 50° 附近出现明显的衍射峰。',
      '拖动探测器改变角度：衍射峰位置满足 2d·sinθ = nλ（θ 为掠射角，探测器角 φ = 2θ）。',
      '改变加速电压：电子波长按 λ ∝ 1/√U 变化，衍射峰随之移动。',
      '点"自动寻峰"把探测器移到最近的衍射峰上，再记录就能反推晶面间距。',
      '这正是德布罗意物质波假说的第一个直接证据。',
    ];
  }

  defineParams() {
    return [
      { key: 'U', label: '加速电压 U', unit: 'V', min: 20, max: 200, step: 1, value: 54, group: '电子枪 · GUN', hint: '经典实验用 54 V' },
      { key: 'd', label: '晶面间距 d', unit: 'nm', min: 0.1, max: 0.35, step: 0.001, value: 0.203, group: '晶体 · CRYSTAL', hint: '镍 (111) 面约 0.203 nm' },
      { key: 'phi', label: '探测器角 φ', unit: '°', min: 0, max: 180, step: 0.1, value: 50, group: '探测 · DETECTOR', hint: '也可直接拖拽探测器' },
      { key: 'sig', label: '峰宽 σ', unit: '°', min: 1, max: 12, step: 0.1, value: 4, group: '探测 · DETECTOR', hint: '入射束发散与探测器张角决定' },
      { key: 'crystal', label: '晶体', type: 'select', value: 'ni', options: [{ value: 'ni', label: '镍 (111) 面，d = 0.203 nm' }, { value: 'al', label: '铝 (111) 面，d = 0.234 nm' }, { value: 'cu', label: '铜 (111) 面，d = 0.209 nm' }], group: '晶体 · CRYSTAL', hint: '切换后晶面间距随之改变', onChange: (v, e) => e.setParam('d', { ni: 0.203, al: 0.234, cu: 0.209 }[v] ?? 0.203) },
      { key: 'rate', label: '时间流速', unit: '×', min: 0.2, max: 2, step: 0.1, value: 1, group: '探测 · DETECTOR', hint: '放慢后可以看清探测器移动' },
    ];
  }

  _set(o) {
    for (const [k, v] of Object.entries(o)) this.params[k] = v;
  }

  definePresets() {
    return [
      { id: 'classic', name: '经典条件（54 V）', desc: 'U = 54 V：λ = 0.167 nm，衍射峰在 φ ≈ 48.5°（n = 1）。', apply: (e) => e._set({ U: 54, d: 0.203, phi: 48.5, sig: 4, crystal: 'ni', rate: 1 }) },
      { id: 'high', name: '高电压（100 V）', desc: '波长变短（约 0.123 nm）：衍射峰向小角度移动。', apply: (e) => e._set({ U: 100, d: 0.203, phi: 35, sig: 4, crystal: 'ni', rate: 1 }) },
      { id: 'low', name: '低电压（30 V）', desc: '波长变长（约 0.224 nm）：衍射峰向大角度移动。', apply: (e) => e._set({ U: 30, d: 0.203, phi: 66.8, sig: 4, crystal: 'ni', rate: 1 }) },
      { id: 'al', name: '铝晶体', desc: '晶面间距更大（0.234 nm）：同样的波长，衍射峰更靠小角度。', apply: (e) => e._set({ U: 54, d: 0.234, phi: 41.8, sig: 4, crystal: 'al', rate: 1 }) },
      { id: 'second', name: '二级衍射', desc: 'n = 2 的衍射峰：位置约 110.6°，比一级峰更靠后。', apply: (e) => e._set({ U: 54, d: 0.203, phi: 110.6, sig: 4, crystal: 'ni', rate: 1 }) },
    ];
  }

  defineActions() {
    return [
      { id: 'peak', label: '自动寻峰', primary: true, hint: '把探测器移到最近的衍射峰上', run: (e) => e.findPeak() },
      { id: 'record', label: '记录当前测量', hint: '记录探测器角、电压与电子波长', run: (e) => e.record() },
      { id: 'clear', label: '清空测量数据', run: (e) => e.clearData() },
    ];
  }

  defineTasks() {
    return [
      {
        id: 'debroglie',
        title: '验证德布罗意关系',
        prompt: '在 54 V 与 100 V 下各记录一次衍射峰：两次的电子波长之比应等于 √(100/54)（偏差小于 3%）。',
        hint: '先寻峰再记录；波长由 λ = h/√(2meU) 算出。',
        explain: '电子波长与动量成反比：加速电压越高，动量越大，波长越短。',
        check: (e) => {
          const a = e._pts.find((r) => Math.abs(r.U - 54) < 0.5);
          const b = e._pts.find((r) => Math.abs(r.U - 100) < 0.5);
          if (!a || !b) return { done: false, progress: 0.3, note: '需要在 54 V 与 100 V 下各记录一次衍射峰' };
          const dev = Math.abs(a.lam / b.lam / Math.sqrt(100 / 54) - 1);
          return {
            done: dev < 0.03,
            progress: Math.min(0.95, 0.6 + 0.35 * (1 - Math.min(1, dev / 0.1))),
            note: `λ(54 V)/λ(100 V) = ${(a.lam / b.lam).toFixed(4)}（理论 √(100/54) = ${Math.sqrt(100 / 54).toFixed(4)}，偏差 ${(dev * 100).toFixed(2)}%）`,
          };
        },
      },
      {
        id: 'lattice',
        title: '测量晶面间距',
        prompt: '在衍射峰上记录一次：由 d = nλ/(2·sin(φ/2)) 反推晶面间距，与设定值偏差应小于 2%。',
        hint: '用"自动寻峰"把探测器移到 n = 1 的峰上再记录。',
        explain: '已知电子波长与衍射角，就能算出晶面间距——这正是 X 射线与电子衍射分析晶体结构的方法。',
        check: (e) => {
          const q = e.params;
          const p = e._p();
          const hit = e._pts.filter((r) => r.n === 1 && Math.abs(r.d - q.d) < 1e-6);
          if (!hit.length) return { done: false, progress: 0.35, note: '尚未记录 n = 1 的衍射峰' };
          const r = hit[hit.length - 1];
          const dm = P.latticeFromPeak(p, r.phi, 1);
          const dev = Math.abs(dm / (q.d * 1e-9) - 1);
          return {
            done: dev < 0.02,
            progress: Math.min(0.95, 0.6 + 0.35 * (1 - Math.min(1, dev / 0.05))),
            note: `φ = ${(r.phi / DEG).toFixed(2)}°，λ = ${(r.lam * 1e9).toFixed(4)} nm：测得 d = ${(dm * 1e9).toFixed(4)} nm（设定 ${q.d} nm，偏差 ${(dev * 100).toFixed(2)}%）`,
          };
        },
      },
      {
        id: 'bragg',
        title: '验证布拉格公式',
        prompt: '读出 n = 1 与 n = 2 衍射峰的位置：两者都应满足 2d·sinθ = nλ（偏差小于 2%）。',
        hint: '把探测器分别移到一级与二级峰上。',
        explain: '各级衍射峰对应不同的光程差整数倍，峰位置由布拉格公式唯一确定。',
        check: (e) => {
          const s = e.state;
          const p = e._p();
          const n = s[P.S.NPK];
          if (!n) return { done: false, progress: 0.3, note: '当前角度附近没有衍射峰' };
          const th = s[P.S.PHI] / 2;
          const lhs = 2 * p.d * Math.sin(th);
          const rhs = n * p.lam;
          const dev = Math.abs(lhs / rhs - 1);
          return {
            done: dev < 0.02,
            progress: Math.min(0.95, 0.5 + 0.45 * (1 - Math.min(1, dev / 0.05))),
            note: `第 ${n} 级：2d·sinθ = ${(lhs * 1e9).toFixed(4)} nm，nλ = ${(rhs * 1e9).toFixed(4)} nm，偏差 ${(dev * 100).toFixed(2)}%`,
          };
        },
      },
      {
        id: 'wavelength',
        title: '计算电子波长',
        prompt: '在任意电压下读出电子波长：它应等于 h/√(2·m_e·e·U)（偏差小于 1%）。',
        hint: '非相对论公式在 200 V 以下足够精确；本实验已含相对论修正。',
        explain: '德布罗意波长 λ = h/p：电子的波动性由它的动量决定，与它是否带电无关。',
        check: (e) => {
          const q = e.params;
          const lam = P.deBroglie(q.U);
          const ref = P.H_PLANCK / Math.sqrt(2 * P.M_E * P.EV * q.U);
          const dev = Math.abs(lam / ref - 1);
          return {
            done: dev < 0.01,
            progress: Math.min(0.95, 0.6 + 0.35 * (1 - Math.min(1, dev / 0.05))),
            note: `U = ${q.U} V：λ = ${(lam * 1e9).toFixed(4)} nm（非相对论 ${(ref * 1e9).toFixed(4)} nm，偏差 ${(dev * 100).toFixed(3)}%）`,
          };
        },
      },
    ];
  }

  defineKnowledge() {
    return [
      {
        title: '德布罗意关系',
        html: `任何实物粒子都具有波动性：
        <div class="formula">λ = <span class="frac"><span>h</span><span>p</span></span>，　p = √(2·m<sub>e</sub>·e·U)</div>
        电子经电压 U 加速后，波长 λ ≈ 1.227 nm/√U（U 以伏特为单位）。`,
      },
      {
        title: '布拉格公式',
        html: `电子波被晶面反射时，相邻晶面的光程差为 2d·sinθ：
        <div class="formula">2·d·sinθ = n·λ</div>
        θ 是电子束与晶面的夹角（掠射角），探测器角 φ = 2θ。`,
      },
      {
        title: '戴维森-革末实验',
        html: `1927 年戴维森与革末用 54 eV 的电子束轰击镍单晶，在 φ = 50° 处观察到明显的衍射峰：
        <div class="formula">λ = 0.167 nm，　d = 0.215 nm　⇒　2d·sin25° ≈ λ</div>
        这是物质波假说的第一个直接实验证据。`,
      },
      {
        title: '电子波长随电压变化',
        html: `加速电压越高，电子动量越大、波长越短：
        <div class="formula">λ ∝ <span class="frac"><span>1</span><span>√U</span></span></div>
        所以高电压下衍射峰向小角度移动。`,
      },
      {
        title: '为什么电子衍射适合研究表面',
        html: `电子与物质的相互作用比 X 射线强得多，穿透深度只有几纳米：
        <div class="formula">电子衍射 → 表面结构；X 射线衍射 → 体结构</div>
        这就是低能电子衍射（LEED）被广泛用于表面分析的原因。`,
      },
    ];
  }

  defineExtensions() {
    return [
      { q: '为什么用镍单晶？', a: '镍的晶格常数已知且表面容易处理；单晶的衍射峰尖锐，多晶则形成德拜环。' },
      { q: '为什么 54 V 是"经典条件"？', a: '54 eV 电子的波长恰好与镍 (111) 面的间距匹配，在 50° 附近出现强衍射峰，便于观察。' },
      { q: '电子波长为什么这么短？', a: '电子质量很小，相同能量下动量很大：54 eV 电子的波长 0.167 nm，比可见光短三个数量级。' },
      { q: '可以用中子衍射吗？', a: '可以。中子不带电、穿透力强，波长与原子间距相当，适合研究磁性材料与轻元素。' },
      { q: '电子衍射与 X 射线衍射有什么区别？', a: '电子与物质作用强，衍射强度大、穿透浅；X 射线穿透深，适合体结构分析。' },
      { q: '为什么需要真空？', a: '电子在空气中会被散射和吸收，达不到靶面；所以电子衍射必须在真空中进行。' },
    ];
  }

  defineGraphs() {
    return [
      new CustomPlot({
        title: '衍射强度随探测器角（各级布拉格峰）',
        height: 190,
        xLabel: 'φ (°)',
        yLabel: '相对强度',
        draw: function (g, w, h, e) {
          const p = e._p();
          const R = this._axes(g, w, h, [0, 180], [0, 1.08], { xTicks: [0, 60, 120, 180], yTicks: [0, 0.5, 1] });
          const X = (v) => R.x0 + (R.pw * v) / 180;
          const Y = (v) => R.y0 + R.ph * (1 - v / 1.08);
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          g.strokeStyle = 'rgba(111,230,255,0.7)';
          g.lineWidth = 1.4;
          g.beginPath();
          for (let i = 0; i <= 240; i++) {
            const a = (180 * i) / 240;
            const v = P.intensity(p, a * DEG);
            if (i === 0) g.moveTo(X(a), Y(Math.min(1.08, v)));
            else g.lineTo(X(a), Y(Math.min(1.08, v)));
          }
          g.stroke();
          g.fillStyle = PALETTE.amber;
          for (const pt of e._pts) {
            g.beginPath();
            g.arc(X(pt.phi / DEG), Y(Math.min(1.08, pt.i)), 3, 0, Math.PI * 2);
            g.fill();
          }
          g.strokeStyle = '#f2fbff';
          g.lineWidth = 1;
          g.beginPath();
          g.moveTo(X(e.state[P.S.PHI] / DEG), R.y0);
          g.lineTo(X(e.state[P.S.PHI] / DEG), R.y0 + R.ph);
          g.stroke();
          g.restore();
        },
      }),
      new LinePlot({
        title: '探测器读数（随探测器移动）',
        window: 20,
        yLabel: '相对强度',
        xLabel: 't (s)',
        series: [{ label: 'I', color: PALETTE.cyan, get: (e) => e.state[P.S.I] }],
      }),
      new CustomPlot({
        title: '电子波长随加速电压的变化（λ ∝ 1/√U）',
        height: 190,
        xLabel: 'U (V)',
        yLabel: 'λ (nm)',
        draw: function (g, w, h, e) {
          const top = P.deBroglie(20) * 1e9 * 1.1;
          const R = this._axes(g, w, h, [20, 200], [0, top], { xTicks: [20, 60, 100, 150, 200], yTicks: null });
          const X = (v) => R.x0 + (R.pw * (v - 20)) / 180;
          const Y = (v) => R.y0 + R.ph * (1 - v / top);
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          g.strokeStyle = 'rgba(179,155,255,0.7)';
          g.lineWidth = 1.5;
          g.beginPath();
          for (let i = 0; i <= 120; i++) {
            const U = 20 + (180 * i) / 120;
            const v = P.deBroglie(U) * 1e9;
            if (i === 0) g.moveTo(X(U), Y(v));
            else g.lineTo(X(U), Y(v));
          }
          g.stroke();
          g.fillStyle = PALETTE.amber;
          for (const pt of e._pts) {
            g.beginPath();
            g.arc(X(pt.U), Y(pt.lam * 1e9), 3, 0, Math.PI * 2);
            g.fill();
          }
          g.fillStyle = '#fff';
          g.beginPath();
          g.arc(X(e.params.U), Y(P.deBroglie(e.params.U) * 1e9), 3.5, 0, Math.PI * 2);
          g.fill();
          g.restore();
        },
      }),
      new CustomPlot({
        title: '衍射峰位置随级次（φ_n = 2·arcsin(nλ/2d)）',
        height: 190,
        xLabel: '级次 n',
        yLabel: 'φ_n (°)',
        draw: function (g, w, h, e) {
          const p = e._p();
          const R = this._axes(g, w, h, [0, 3.2], [0, 180], { xTicks: [1, 2, 3], yTicks: [0, 60, 120, 180] });
          const X = (v) => R.x0 + (R.pw * v) / 3.2;
          const Y = (v) => R.y0 + R.ph * (1 - v / 180);
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          g.strokeStyle = 'rgba(125,255,176,0.65)';
          g.lineWidth = 1.4;
          g.beginPath();
          for (let n = 0; n <= 3.2; n += 0.02) {
            const s = (n * p.lam) / (2 * p.d);
            if (s > 1) break;
            const v = (2 * Math.asin(s)) / DEG;
            if (n === 0) g.moveTo(X(n), Y(0));
            else g.lineTo(X(n), Y(v));
          }
          g.stroke();
          g.fillStyle = PALETTE.amber;
          for (const pt of e._pts) {
            if (pt.n < 1 || pt.n > 3) continue;
            g.beginPath();
            g.arc(X(pt.n), Y(pt.phi / DEG), 3, 0, Math.PI * 2);
            g.fill();
          }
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
    const table = new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.27, BASE_T, 48), this.gun);
    table.position.set(0, BASE_T / 2, 0);
    table.castShadow = true;
    table.receiveShadow = true;
    this.root.add(table);
    // 电子枪
    const gun = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.14, 20).rotateZ(Math.PI / 2), this.gun);
    gun.position.set(-0.28, Y0, 0);
    gun.castShadow = true;
    this.root.add(gun);
    const gunPost = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, Y0 - 0.022 - BASE_T, 12), this.gun);
    gunPost.position.set(-0.28, BASE_T + (Y0 - 0.022 - BASE_T) / 2, 0);
    this.root.add(gunPost);
    // 晶体靶
    const crystal = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.04, 0.04), this.steel);
    crystal.position.set(0, Y0, 0);
    crystal.rotation.z = 0;
    crystal.castShadow = true;
    this.root.add(crystal);
    const cPost = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, Y0 - 0.02 - BASE_T, 12), this.steel);
    cPost.position.set(0, BASE_T + (Y0 - 0.02 - BASE_T) / 2, 0);
    this.root.add(cPost);
    // 电子束
    this.beamIn = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 1, 10), new THREE.MeshBasicMaterial({ color: 0x6fe6ff, transparent: true, opacity: 0.4, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.root.add(this.beamIn);
    this.beamOut = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 1, 10), new THREE.MeshBasicMaterial({ color: 0x6fe6ff, transparent: true, opacity: 0.5, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.root.add(this.beamOut);
    // 探测器
    this.arm = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, 1, 12), this.gun);
    this.root.add(this.arm);
    this.det = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.06, 20).rotateZ(Math.PI / 2), this.gun);
    this.det.castShadow = true;
    this.root.add(this.det);
    this.detPost = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 1, 12), this.gun);
    this.root.add(this.detPost);
    this.ctx.drag.add(this.det, {
      plane: () => this._dragPlane.setFromNormalAndCoplanarPoint(_v.set(0, 1, 0), _w.set(0, Y0 + LAB.benchY, 0)),
      keepOffset: false,
      onStart: (pt) => this._applyDet(pt),
      onDrag: (pt) => this._applyDet(pt),
      onEnd: () => this.ctx.ui?.onParamChanged?.('phi', this.params.phi),
    });
    const L2 = this.ctx.labels;
    const world = (x, y, z) => _w.set(x, y + LAB.benchY, z);
    this.labPhi = L2.add({ text: () => `φ = ${(this.state[P.S.PHI] / DEG).toFixed(1)}° · I = ${this.state[P.S.I].toFixed(3)}`, position: () => world(0, Y0 + 0.09, 0), color: 'cyan', offset: [0, -4] });
    this.labLam = L2.add({ text: () => `λ = ${(P.deBroglie(this.params.U) * 1e9).toFixed(4)} nm · d = ${this.params.d} nm`, position: () => world(0, 0.03, 0.2), color: 'amber', offset: [0, -2] });
    this.labHit = L2.add({ text: () => '拖拽探测器改变衍射角', position: () => world(0, 0.03, -0.2), color: 'white', cls: 'plain', offset: [0, -2] });
    this._labels.push(this.labPhi, this.labLam, this.labHit);
    this.sync(1, 0);
  }

  _applyDet(pt) {
    let a = Math.atan2(Math.abs(pt.z), pt.x) / DEG;
    if (pt.x < 0 && pt.z === 0) a = 180;
    a = Math.round(Math.max(0, Math.min(180, a)) * 10) / 10;
    this.params.phi = a;
    this.armTasks();
  }

  _p() {
    const q = this.params;
    return { U: q.U, d: q.d * 1e-9, phi: q.phi * DEG, sig: q.sig * DEG, lam: P.deBroglie(q.U) };
  }

  _initState() {
    P.initDavisson(this.state, this._p());
  }

  _afterReset() {
    this._pts = [];
  }

  _step(h) {
    const q = this.params;
    P.stepDavisson(this.state, this._p(), h * q.rate);
    // 探测器计数：计数率正比于衍射强度
    const rate = 16 * Math.max(0.03, this.state[P.S.I]);
    if (Math.random() < rate * h * q.rate) this.ctx.audio?.click?.({ gain: 0.16, freq: 2800 + Math.random() * 500, key: 'davisson', gap: 40 });
  }

  findPeak() {
    const p = this._p();
    const pk = P.peaks(p);
    if (!pk.length) {
      this.ctx.ui?.toast?.('当前参数下没有衍射峰（波长太长或晶面间距太小）', 'warn', 2800);
      return;
    }
    let best = pk[0];
    for (const q of pk) if (Math.abs(q.phi - p.phi) < Math.abs(best.phi - p.phi)) best = q;
    this.setParam('phi', Math.round((best.phi / DEG) * 10) / 10);
    this.ctx.ui?.toast?.(`已对准第 ${best.n} 级衍射峰：φ = ${(best.phi / DEG).toFixed(1)}°`, 'good', 2200);
  }

  record() {
    const s = this.state;
    const q = this.params;
    const n = s[P.S.NPK];
    if (!n || Math.abs(s[P.S.DPK]) > 3 * q.sig * DEG) {
      this.ctx.ui?.toast?.('探测器不在衍射峰上，请先点"自动寻峰"', 'warn', 2600);
      return;
    }
    const p = this._p();
    this._pts.push({ phi: s[P.S.PHI], n, lam: p.lam, U: q.U, d: q.d, i: s[P.S.I] });
    if (this._pts.length > 30) this._pts.shift();
    this.ctx.ui?.toast?.(`已记录：第 ${n} 级峰，φ = ${(s[P.S.PHI] / DEG).toFixed(1)}°，λ = ${(p.lam * 1e9).toFixed(4)} nm`, 'good', 2400);
  }

  clearData() {
    this._pts = [];
    this.ctx.ui?.toast?.('测量数据已清空', 'info', 1800);
  }

  sync(alpha = 1) {
    const s = this.state;
    const th = this.s(P.S.PHI, alpha);
    const cx = Math.cos(th);
    const cz = Math.sin(th);
    const ex = cx * R_ARM;
    const ez = cz * R_ARM;
    this.det.position.set(ex + cx * 0.03, Y0, ez + cz * 0.03);
    this.det.rotation.y = -th;
    this.arm.scale.set(1, R_ARM, 1);
    this.arm.position.set(ex / 2, BASE_T + 0.008, ez / 2);
    this.arm.rotation.set(0, -th, Math.PI / 2);
    this.detPost.scale.set(1, Y0 - BASE_T, 1);
    this.detPost.position.set(ex + cx * 0.03, BASE_T + (Y0 - BASE_T) / 2, ez + cz * 0.03);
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
    seg(this.beamIn, -0.21, 0, 0, 0);
    seg(this.beamOut, 0, 0, ex, ez);
    this.beamOut.material.opacity = 0.12 + 0.6 * Math.min(1, this.s(P.S.I, alpha));
    const lab = this.show.labels;
    for (const l of this._labels) l.setVisible(lab);
  }

  onShowChange(key, v) {
    if (key === 'labels') for (const l of this._labels) l.setVisible(v);
  }

  readouts() {
    const s = this.state;
    const q = this.params;
    const p = this._p();
    const list = [
      { label: '探测器角 φ', value: (s[P.S.PHI] / DEG).toFixed(1), unit: '°', tone: 'a' },
      { label: '相对强度 I', value: s[P.S.I].toFixed(3), unit: '', tone: 'b' },
      { label: '电子波长 λ', value: (p.lam * 1e9).toFixed(4), unit: 'nm' },
      { label: '加速电压 U', value: q.U.toFixed(0), unit: 'V' },
      { label: '晶面间距 d', value: q.d.toFixed(3), unit: 'nm' },
      { label: '最近衍射峰级次', value: s[P.S.NPK] ? `n = ${s[P.S.NPK]}` : '—', unit: '' },
      { label: '与峰位置偏差', value: Number.isFinite(s[P.S.DPK]) ? (s[P.S.DPK] / DEG).toFixed(2) : '—', unit: '°' },
      { label: '一级峰位置 φ₁', value: Number.isFinite(P.peakAngle(p, 1)) ? (P.peakAngle(p, 1) / DEG).toFixed(2) : '—', unit: '°', tone: 'good' },
      { label: '二级峰位置 φ₂', value: Number.isFinite(P.peakAngle(p, 2)) ? (P.peakAngle(p, 2) / DEG).toFixed(2) : '—', unit: '°' },
      { label: '掠射角 θ = φ/2', value: (s[P.S.PHI] / 2 / DEG).toFixed(2), unit: '°' },
      { label: '已记录数据', value: String(this._pts.length), unit: '组' },
    ];
    if (this._pts.length) {
      const r = this._pts[this._pts.length - 1];
      list.push({ label: '最近记录：n / φ / λ', value: `${r.n} / ${(r.phi / DEG).toFixed(1)} / ${(r.lam * 1e9).toFixed(3)}`, unit: '° · nm', tone: 'good' });
    }
    return list;
  }

  series() {
    const s = this.state;
    const q = this.params;
    return {
      phi: s[P.S.PHI],
      I: s[P.S.I],
      lambda: s[P.S.LAM],
      U: q.U,
      d: q.d,
      n_peak: s[P.S.NPK],
    };
  }
}

export function create(ctx) {
  return new DavissonExperiment(ctx);
}
