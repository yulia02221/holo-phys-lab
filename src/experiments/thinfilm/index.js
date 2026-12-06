// ============================================================================
// 实验 · 薄膜干涉（劈尖）
// 传统教具难以呈现：等厚条纹的完整光强分布、条纹间距与波长/劈尖角的定量关系、
// 以及反射与透射条纹互补
//   · 物理内核：src/experiments/thinfilm/physics.js（t = x·d/L，I = sin²(2πt/λ)）
//   · 画面：两块玻璃板夹成空气劈尖 + 单色光源 + 条纹屏 + 可拖拽的测微目镜
// ============================================================================
import * as THREE from 'three';
import { Experiment, sci } from '../../core/experiment.js';
import { LinePlot, CustomPlot, PALETTE } from '../../core/plotting.js';
import { LAB } from '../../core/environment.js';
import { drawnTexture } from '../../core/textures.js';
import * as P from './physics.js';

export const meta = {
  id: 'thinfilm',
  name: '薄膜干涉',
  en: 'THIN-FILM INTERFERENCE',
  tagline: '劈尖等厚条纹：Δx = λL / 2d',
};

const BASE_T = 0.02;
const X0 = -0.2; // 劈尖左端（两板相接处）
const X1 = 0.2; // 劈尖右端（夹垫片处）
const VIS_K = 30; // 倾角视觉放大倍数（真实劈尖角只有千分之几）

const _w = new THREE.Vector3();
const _v = new THREE.Vector3();

/** 波长 → 颜色 */
function lightColor(nm) {
  let r = 0;
  let g = 0;
  let b = 0;
  if (nm < 440) {
    r = -(nm - 440) / 60;
    b = 1;
  } else if (nm < 490) {
    g = (nm - 440) / 50;
    b = 1;
  } else if (nm < 510) {
    g = 1;
    b = -(nm - 510) / 20;
  } else if (nm < 580) {
    r = (nm - 510) / 70;
    g = 1;
  } else if (nm < 645) {
    r = 1;
    g = -(nm - 645) / 65;
  } else r = 1;
  return [r, g, b];
}

export class ThinfilmExperiment extends Experiment {
  constructor(ctx) {
    super(ctx);
    Object.assign(this, meta);
    this.camera = { position: [0.06, 1.46, 0.86], target: [0, 1.0, 0] };
    this.activePreset = 'sodium';
    this._dragPlane = new THREE.Plane();
    this._labels = [];
    this._pts = [];
    this._stripKey = '';
    this.tips = [
      '劈尖左端两板相接（膜厚为 0），右端夹着垫片：膜厚沿 x 线性增加。',
      '反射光在膜厚 t = mλ/2 处相消（暗纹），在 t = (m + ½)λ 处相长（亮纹）。',
      '拖动测微目镜：读数在暗纹处为 0、亮纹处为 1；相邻暗纹的间距 Δx = λL/(2d)。',
      '把垫片厚度加倍：条纹间距减半（条纹变密）——这就是测量细丝直径的原理。',
      '把波长换成红光：条纹间距变大；紫光则变小。',
      '切换到"透射光"：条纹与反射光互补（亮暗对调）。',
    ];
  }

  // ------------------------------------------------------------------ 参数
  defineParams() {
    const rebuild = (v, e) => e._rebuild();
    const onLen = (v, e) => {
      // 目镜位置的上限跟随劈尖长度
      const d = e.paramDefs.find((x) => x.key === 'x');
      if (d) d.max = v;
      e.params.x = Math.min(e.params.x, v);
      e._rebuild();
      e.ctx.ui?.refreshParams?.();
    };
    return [
      { key: 'lam', label: '单色光波长 λ', unit: 'nm', min: 400, max: 700, step: 1, value: 589, group: '光源 · SOURCE', hint: '钠黄光 589 nm；红光 650 nm；绿光 532 nm' },
      { key: 'd', label: '垫片（细丝）直径 d', unit: 'μm', min: 2, max: 100, step: 1, value: 10, group: '劈尖 · WEDGE', hint: '改变后重建劈尖', reset: true, onChange: rebuild },
      { key: 'L', label: '劈尖长度 L', unit: 'cm', min: 2, max: 8, step: 0.5, value: 5, group: '劈尖 · WEDGE', hint: '改变后重建劈尖', reset: true, onChange: onLen },
      { key: 'x', label: '测微目镜位置 x', unit: 'cm', min: 0, max: 5, step: 0.001, value: 1, group: '测量 · MICROSCOPE', hint: '也可直接拖拽目镜' },
      { key: 'mode', label: '观察方式', type: 'select', value: 'reflect', options: [{ value: 'reflect', label: '反射光' }, { value: 'transmit', label: '透射光' }], group: '测量 · MICROSCOPE', hint: '反射与透射条纹互补' },
      { key: 'rate', label: '时间流速', unit: '×', min: 0.2, max: 2, step: 0.1, value: 1, group: '测量 · MICROSCOPE', hint: '放慢后可以看清目镜移动' },
    ];
  }

  _set(o) {
    for (const [k, v] of Object.entries(o)) this.params[k] = v;
  }

  definePresets() {
    return [
      { id: 'sodium', name: '钠黄光（589 nm）', desc: '垫片 10 μm、劈尖长 5 cm：条纹间距约 1.47 mm，共约 34 条。', apply: (e) => e._set({ lam: 589, d: 10, L: 5, x: 1, mode: 'reflect', rate: 1 }) },
      { id: 'red', name: '红光（650 nm）', desc: '波长变长：条纹间距变大（约 1.63 mm）。', apply: (e) => e._set({ lam: 650, d: 10, L: 5, x: 1, mode: 'reflect', rate: 1 }) },
      { id: 'green', name: '绿光（532 nm）', desc: '波长变短：条纹间距变小（约 1.33 mm）。', apply: (e) => e._set({ lam: 532, d: 10, L: 5, x: 1, mode: 'reflect', rate: 1 }) },
      { id: 'thick', name: '垫片加厚（20 μm）', desc: '劈尖角加倍：条纹间距减半，条纹变密。', apply: (e) => e._set({ lam: 589, d: 20, L: 5, x: 1, mode: 'reflect', rate: 1 }) },
      { id: 'transmit', name: '透射光观察', desc: '透射条纹与反射条纹互补：暗纹位置变成亮纹。', apply: (e) => e._set({ lam: 589, d: 10, L: 5, x: 1, mode: 'transmit', rate: 1 }) },
    ];
  }

  defineActions() {
    return [
      { id: 'record', label: '记录当前条纹', primary: true, hint: '记录目镜位置与干涉级次（暗纹处级次为整数）', run: (e) => e.record() },
      { id: 'dark', label: '自动寻暗纹', hint: '把目镜移到离当前位置最近的一条暗纹上', run: (e) => e.findDark() },
      { id: 'clear', label: '清空测量数据', run: (e) => e.clearData() },
    ];
  }

  // ------------------------------------------------------------------ 教学数据
  defineTasks() {
    return [
      {
        id: 'diameter',
        title: '用条纹间距测垫片直径',
        prompt: '在两条相隔 5 条以上的暗纹处各记录一次：算出的垫片直径应与设定值相差不到 5%。',
        hint: '先点"自动寻暗纹"再记录；记录两个暗纹后，用 d = λL/(2Δx) 计算。',
        explain: '劈尖的条纹是等厚条纹：相邻暗纹对应的膜厚差 λ/2，所以条纹间距只由劈尖角决定。',
        check: (e) => {
          const q = e.params;
          const dark = e._pts.filter((r) => Math.abs(r.m - Math.round(r.m)) < 0.05 && Math.abs(r.lam - q.lam) < 0.5 && Math.abs(r.d - q.d) < 0.5 && Math.abs(r.L - q.L) < 0.01);
          if (dark.length < 2) return { done: false, progress: 0.3, note: `已记录 ${dark.length} 条暗纹（需 2 条以上）` };
          const a = dark[0];
          const b = dark[dark.length - 1];
          const n = Math.round(b.m) - Math.round(a.m);
          if (n < 5) return { done: false, progress: 0.5, note: `两条暗纹只相隔 ${n} 条（需 5 条以上）` };
          const dx = (b.x - a.x) / n;
          const dMeas = P.wireDiameter(q.lam * 1e-9, q.L / 100, dx);
          const dev = Math.abs(dMeas / (q.d * 1e-6) - 1);
          return {
            done: dev < 0.05,
            progress: Math.min(0.95, 0.6 + 0.35 * (1 - Math.min(1, dev / 0.1))),
            note: `相隔 ${n} 条暗纹、间距 Δx = ${(dx * 1000).toFixed(3)} mm：测得 d = ${(dMeas * 1e6).toFixed(2)} μm（设定 ${q.d} μm，偏差 ${(dev * 100).toFixed(2)}%）`,
          };
        },
      },
      {
        id: 'wavelength',
        title: '条纹间距与波长成正比',
        prompt: '把波长从 589 nm 换成 650 nm 再测一次条纹间距：两次间距之比应等于波长之比（偏差小于 5%）。',
        hint: '用"自动寻暗纹"记录两条暗纹，读出间距。',
        explain: 'Δx = λL/(2d)：条纹间距与波长成正比，所以红光的条纹比紫光宽。',
        check: (e) => {
          const rec = e._pts.filter((r) => Math.abs(r.m - Math.round(r.m)) < 0.05);
          const byLam = new Map();
          for (const r of rec) {
            const k = Math.round(r.lam);
            if (!byLam.has(k)) byLam.set(k, []);
            byLam.get(k).push(r);
          }
          const sp = (arr) => {
            if (arr.length < 2) return null;
            const a = arr[0];
            const b = arr[arr.length - 1];
            const n = Math.round(b.m) - Math.round(a.m);
            return n >= 3 ? (b.x - a.x) / n : null;
          };
          const s589 = sp(byLam.get(589) || []);
          const s650 = sp(byLam.get(650) || []);
          if (!s589 || !s650) return { done: false, progress: 0.4, note: '需要在 589 nm 与 650 nm 下各记录两条以上暗纹' };
          const dev = Math.abs(s650 / s589 / (650 / 589) - 1);
          return {
            done: dev < 0.05,
            progress: Math.min(0.95, 0.6 + 0.35 * (1 - Math.min(1, dev / 0.1))),
            note: `Δx(650 nm)/Δx(589 nm) = ${(s650 / s589).toFixed(4)}（理论 ${(650 / 589).toFixed(4)}，偏差 ${(dev * 100).toFixed(2)}%）`,
          };
        },
      },
      {
        id: 'angle',
        title: '条纹间距与劈尖角成反比',
        prompt: '把垫片直径从 10 μm 改成 20 μm：条纹间距应减半（偏差小于 5%）。',
        hint: '劈尖角 θ = d/L：d 加倍，θ 加倍，条纹间距减半。',
        explain: 'Δx = λ/(2θ)：条纹间距只由劈尖角与波长决定，与劈尖的具体尺寸无关。',
        check: (e) => {
          const q = e.params;
          const p = e._p();
          const dx = P.fringeSpacing(p);
          const ref = (q.lam * 1e-9 * (q.L / 100)) / (2 * 20e-6);
          const dev = Math.abs(dx / ref - 1);
          return {
            done: Math.abs(q.d - 20) < 0.5 && dev < 0.05,
            progress: Math.abs(q.d - 20) < 0.5 ? Math.min(0.95, 0.6 + 0.35 * (1 - Math.min(1, dev / 0.1))) : 0.3,
            note: `d = ${q.d} μm：Δx = ${(dx * 1000).toFixed(3)} mm（d = 20 μm 时理论 ${(ref * 1000).toFixed(3)} mm）`,
          };
        },
      },
      {
        id: 'complement',
        title: '反射与透射条纹互补',
        prompt: '在同一条暗纹位置分别用反射光和透射光观察：反射光强应为 0，透射光强应为 1。',
        hint: '用"自动寻暗纹"把目镜停在暗纹上，再切换观察方式。',
        explain: '空气膜不吸收光：反射光弱的地方透射光就强，所以两组条纹的亮暗正好对调。',
        check: (e) => {
          const s = e.state;
          const dark = Math.abs(s[P.S.M] - Math.round(s[P.S.M])) < 0.03;
          const ok = dark && s[P.S.I] < 0.02 && s[P.S.IT] > 0.98;
          return {
            done: ok,
            progress: dark ? (ok ? 1 : 0.7) : 0.35,
            note: `级次 m = ${s[P.S.M].toFixed(3)}：反射光强 ${s[P.S.I].toFixed(3)}，透射光强 ${s[P.S.IT].toFixed(3)}`,
          };
        },
      },
    ];
  }

  defineKnowledge() {
    return [
      {
        title: '薄膜干涉的光程差',
        html: `光在薄膜上下表面各反射一次，两束反射光的光程差为：
        <div class="formula">Δ = 2·n·t·cosθ + <span class="frac"><span>λ</span><span>2</span></span></div>
        垂直入射时 Δ = 2nt + λ/2（半波损失来自下表面的反射）。`,
      },
      {
        title: '劈尖与等厚条纹',
        html: `劈尖的膜厚沿 x 线性增加：t = x·d/L。同一级条纹对应相同的膜厚：
        <div class="formula">暗纹：2t = mλ　⇒　x<sub>m</sub> = <span class="frac"><span>m·λ·L</span><span>2d</span></span></div>
        所以条纹是等间距的平行直条纹。`,
      },
      {
        title: '条纹间距',
        html: `相邻暗纹的间距：
        <div class="formula">Δx = <span class="frac"><span>λ·L</span><span>2·d</span></span> = <span class="frac"><span>λ</span><span>2·θ</span></span></div>
        波长越长、劈尖角越小，条纹越宽。`,
      },
      {
        title: '测量细丝直径',
        html: `测出条纹间距就能反推细丝（垫片）直径：
        <div class="formula">d = <span class="frac"><span>λ·L</span><span>2·Δx</span></span></div>
        这是一种"用光波长当尺子"的测量方法，精度可达微米量级。`,
      },
      {
        title: '增透膜与增反膜',
        html: `在透镜表面镀一层厚度为 λ/4 的介质膜，可以使两束反射光相消：
        <div class="formula">增透膜：2·n·d = <span class="frac"><span>λ</span><span>2</span></span>　⇒　d = <span class="frac"><span>λ</span><span>4n</span></span></div>
        眼镜、相机镜头的紫红色反光就是增透膜的干涉色。`,
      },
    ];
  }

  defineExtensions() {
    return [
      { q: '为什么左端（膜厚为零）是暗纹？', a: '膜厚为零时两束反射光的光程差只有半波损失带来的 λ/2，正好相消，所以接触处是暗纹。' },
      { q: '为什么反射与透射条纹互补？', a: '空气膜不吸收光：反射光相消的地方能量全部透射，所以透射条纹的亮暗与反射条纹相反。' },
      { q: '用白光会看到什么？', a: '各种波长的条纹间距不同，叠加后只在膜厚很小处能看到彩色条纹，随后变成一片模糊——这就是肥皂泡的颜色。' },
      { q: '劈尖角为什么必须很小？', a: '劈尖角太大时条纹间距小于目镜的分辨能力，而且膜厚变化太快，等厚条件不再成立。' },
      { q: '牛顿环与劈尖有什么区别？', a: '牛顿环的膜厚随半径按 r² 变化，所以条纹是同心圆且间距越来越密；劈尖的膜厚线性变化，条纹是等间距的直条纹。' },
      { q: '为什么要用单色光？', a: '白光里各种波长的条纹位置不同，会互相重叠而模糊；单色光才能得到清晰的等间距条纹，便于测量。' },
    ];
  }

  defineGraphs() {
    return [
      new CustomPlot({
        title: '反射光强随位置（等厚条纹）',
        height: 190,
        xLabel: 'x (cm)',
        yLabel: '相对强度',
        draw: function (g, w, h, e) {
          const p = e._p();
          const L = p.L;
          const R = this._axes(g, w, h, [0, L * 100], [0, 1.05], { xTicks: null, yTicks: [0, 0.5, 1] });
          const X = (v) => R.x0 + (R.pw * v) / (L * 100);
          const Y = (v) => R.y0 + R.ph * (1 - v / 1.05);
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          g.strokeStyle = 'rgba(111,230,255,0.65)';
          g.lineWidth = 1.2;
          g.beginPath();
          const n = Math.min(1400, Math.max(200, Math.round(L / P.fringeSpacing(p)) * 16));
          for (let i = 0; i <= n; i++) {
            const x = (L * i) / n;
            const v = P.intensity(p, x);
            if (i === 0) g.moveTo(X(x * 100), Y(v));
            else g.lineTo(X(x * 100), Y(v));
          }
          g.stroke();
          g.fillStyle = PALETTE.amber;
          for (const pt of e._pts) {
            g.beginPath();
            g.arc(X(pt.x * 100), Y(pt.i), 2.6, 0, Math.PI * 2);
            g.fill();
          }
          g.strokeStyle = '#f2fbff';
          g.lineWidth = 1;
          g.beginPath();
          g.moveTo(X(e.state[P.S.X] * 100), R.y0);
          g.lineTo(X(e.state[P.S.X] * 100), R.y0 + R.ph);
          g.stroke();
          g.restore();
        },
      }),
      new LinePlot({
        title: '目镜处的光强（随目镜移动）',
        window: 20,
        yLabel: '相对强度',
        xLabel: 't (s)',
        series: [{ label: '反射', color: PALETTE.cyan, get: (e) => e.state[P.S.I] }],
      }),
      new CustomPlot({
        title: '条纹间距随波长的变化',
        height: 190,
        xLabel: 'λ (nm)',
        yLabel: 'Δx (mm)',
        draw: function (g, w, h, e) {
          const p = e._p();
          const top = ((700e-9 * p.L) / (2 * p.d)) * 1000 * 1.15;
          const R = this._axes(g, w, h, [400, 700], [0, top], { xTicks: [400, 500, 600, 700], yTicks: null });
          const X = (v) => R.x0 + (R.pw * (v - 400)) / 300;
          const Y = (v) => R.y0 + R.ph * (1 - v / top);
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          g.strokeStyle = 'rgba(179,155,255,0.7)';
          g.lineWidth = 1.5;
          g.beginPath();
          g.moveTo(X(400), Y(((400e-9 * p.L) / (2 * p.d)) * 1000));
          g.lineTo(X(700), Y(((700e-9 * p.L) / (2 * p.d)) * 1000));
          g.stroke();
          const c = lightColor(e.params.lam);
          g.fillStyle = `rgb(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)})`;
          g.beginPath();
          g.arc(X(e.params.lam), Y(P.fringeSpacing(p) * 1000), 4, 0, Math.PI * 2);
          g.fill();
          g.restore();
        },
      }),
      new CustomPlot({
        title: '光强随空气膜厚度的变化（t = mλ/2 处为暗纹）',
        height: 190,
        xLabel: '膜厚 t (nm)',
        yLabel: '相对强度',
        draw: function (g, w, h, e) {
          const p = e._p();
          const tmax = 4 * p.lam;
          const R = this._axes(g, w, h, [0, tmax * 1e9], [0, 1.05], { xTicks: [0, p.lam * 1e9, 2 * p.lam * 1e9, 3 * p.lam * 1e9, 4 * p.lam * 1e9], yTicks: [0, 0.5, 1] });
          const X = (v) => R.x0 + (R.pw * v) / (tmax * 1e9);
          const Y = (v) => R.y0 + R.ph * (1 - v / 1.05);
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          g.strokeStyle = 'rgba(125,255,176,0.7)';
          g.lineWidth = 1.5;
          g.beginPath();
          for (let i = 0; i <= 160; i++) {
            const t = (tmax * i) / 160;
            const v = Math.sin((2 * Math.PI * t) / p.lam) ** 2;
            if (i === 0) g.moveTo(X(t * 1e9), Y(v));
            else g.lineTo(X(t * 1e9), Y(v));
          }
          g.stroke();
          g.strokeStyle = '#f2fbff';
          g.lineWidth = 1;
          g.beginPath();
          g.moveTo(X(e.state[P.S.TH] * 1e9), R.y0);
          g.lineTo(X(e.state[P.S.TH] * 1e9), R.y0 + R.ph);
          g.stroke();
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
    this.glassMat = new THREE.MeshPhysicalMaterial({ color: 0xc4ebff, metalness: 0, roughness: 0.03, transparent: true, opacity: 0.3, depthWrite: false });
    this.glassMat.userData.shared = false;
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.52, BASE_T, 0.16), this.gun);
    base.position.set(0, BASE_T / 2, 0);
    base.castShadow = true;
    base.receiveShadow = true;
    this.root.add(base);
    // 下玻璃板
    const bottom = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.008, 0.09), this.glassMat);
    bottom.position.set(0, BASE_T + 0.012, 0);
    this.root.add(bottom);
    // 上玻璃板（绕左端倾斜，倾角按 VIS_K 放大显示）
    this.topGroup = new THREE.Group();
    this.topGroup.position.set(X0, BASE_T + 0.016, 0);
    const top = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.008, 0.09), this.glassMat);
    top.position.set(0.2, 0.004, 0);
    this.topGroup.add(top);
    this.root.add(this.topGroup);
    // 垫片（细丝）
    this.wire = new THREE.Mesh(new THREE.CylinderGeometry(0.001, 0.001, 0.09, 10).rotateX(Math.PI / 2), this.steel);
    this.root.add(this.wire);
    // 光源
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.06, 0.08), this.gun);
    lamp.position.set(0, 0.3, -0.02);
    lamp.castShadow = true;
    this.root.add(lamp);
    this.lampGlow = new THREE.Mesh(new THREE.PlaneGeometry(0.36, 0.06).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.16, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.lampGlow.position.set(0, 0.2, -0.02);
    this.root.add(this.lampGlow);
    this.lampPost = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.28, 12), this.gun);
    this.lampPost.position.set(-0.2, 0.16, -0.06);
    this.root.add(this.lampPost);
    this.lampArm = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, 0.2, 12).rotateZ(Math.PI / 2), this.gun);
    this.lampArm.position.set(-0.1, 0.3, -0.04);
    this.root.add(this.lampArm);
    // 条纹屏
    this.stripMat = new THREE.MeshBasicMaterial({ map: null, transparent: true });
    this.stripMat.userData.shared = false;
    this.strip = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 0.05), this.stripMat);
    this.strip.position.set(0, 0.1, 0.06);
    this.strip.rotation.x = -0.35;
    this.root.add(this.strip);
    // 测微目镜
    this.scope = new THREE.Group();
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.07, 20), this.gun);
    tube.position.y = 0.035;
    tube.castShadow = true;
    this.scope.add(tube);
    const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.008, 20), this.steel);
    lens.position.y = 0.074;
    this.scope.add(lens);
    const marker = new THREE.Mesh(new THREE.BoxGeometry(0.002, 0.05, 0.002), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    marker.position.set(0, 0.0, 0.012);
    this.scope.add(marker);
    this.scope.position.set(0, 0.13, 0.06);
    this.root.add(this.scope);
    this.ctx.drag.add(this.scope, {
      plane: () => this._dragPlane.setFromNormalAndCoplanarPoint(_v.set(0, 0, 1), _w.set(0, 0.13 + LAB.benchY, 0.06)),
      keepOffset: false,
      onStart: (pt) => this._applyScope(pt),
      onDrag: (pt) => this._applyScope(pt),
      onEnd: () => this.ctx.ui?.onParamChanged?.('x', this.params.x),
    });
    this._rebuild();
    // 空间标签
    const L2 = this.ctx.labels;
    const world = (x, y, z) => _w.set(x, y + LAB.benchY, z);
    this.labX = L2.add({ text: () => `x = ${(this.state[P.S.X] * 100).toFixed(3)} cm · t = ${(this.state[P.S.TH] * 1e9).toFixed(0)} nm`, position: () => world(this.state[P.S.X] > 0 ? X0 + (this.state[P.S.X] / (this.params.L / 100)) * 0.4 : X0, 0.15, 0.06), color: 'cyan', offset: [0, -6] });
    this.labI = L2.add({ text: () => `光强 ${this.state[P.S.I].toFixed(3)} · 级次 m = ${this.state[P.S.M].toFixed(2)}`, position: () => world(0, 0.035, 0.09), color: 'amber', offset: [0, 4] });
    this.labHit = L2.add({ text: () => '拖拽目镜测量条纹位置', position: () => world(0, 0.21, 0.06), color: 'white', cls: 'plain', offset: [0, -4] });
    this._labels.push(this.labX, this.labI, this.labHit);
  }

  /** 按垫片直径与劈尖长度重建倾角（示意图：倾角放大 VIS_K 倍） */
  _rebuild() {
    const q = this.params;
    const d = q.d * 1e-6;
    const L = q.L / 100;
    const theta = Math.atan(d / L) * VIS_K;
    this.topGroup.rotation.z = theta;
    this.wire.position.set(X1, BASE_T + 0.016 + 0.2 * Math.tan(theta) * 0.5 + 0.001, 0);
    this.wire.scale.set(Math.max(1, d * 400), 1, Math.max(1, d * 400));
    this._geoKey = `${q.d}|${q.L}`;
    this._drawStrip();
    this.sync(1, 0);
  }

  /** 绘制条纹屏：把光强分布画成明暗相间的条纹 */
  _drawStrip() {
    const q = this.params;
    const key = `${q.lam}|${q.d}|${q.L}|${q.mode}`;
    if (this._stripKey === key) return;
    this._stripKey = key;
    const p = this._p();
    const c = lightColor(q.lam);
    const tex = drawnTexture(
      (g, w, h) => {
        g.fillStyle = '#05070a';
        g.fillRect(0, 0, w, h);
        const n = 1024;
        for (let i = 0; i < n; i++) {
          const x = (p.L * (i + 0.5)) / n;
          const v = q.mode === 'reflect' ? P.intensity(p, x) : P.transmitted(p, x);
          const k = 0.06 + 0.94 * v;
          g.fillStyle = `rgb(${Math.round(c[0] * 255 * k)},${Math.round(c[1] * 255 * k)},${Math.round(c[2] * 255 * k)})`;
          g.fillRect((i * w) / n, 0, Math.ceil(w / n) + 1, h);
        }
      },
      { w: 1024, h: 64 }
    );
    if (this.stripMat.map) this.stripMat.map.dispose();
    this.stripMat.map = tex;
    this.stripMat.needsUpdate = true;
    const c2 = lightColor(q.lam);
    this.lampGlow.material.color.setRGB(c2[0], c2[1], c2[2]);
  }

  _applyScope(pt) {
    const L = this.params.L / 100;
    const x = Math.max(0, Math.min(L, ((pt.x - X0) / 0.4) * L));
    this.params.x = Math.round(x * 100 * 1000) / 1000; // 精确到 0.001 cm
    this.armTasks();
  }

  // ------------------------------------------------------------------ 物理
  _p() {
    const q = this.params;
    return { lam: q.lam * 1e-9, d: q.d * 1e-6, L: q.L / 100, x: q.x / 100 };
  }

  _initState() {
    P.initThinfilm(this.state, this._p());
  }

  _afterReset() {
    this._pts = [];
    if (this._geoKey !== `${this.params.d}|${this.params.L}`) this._rebuild();
    this._drawStrip();
  }

  _step(h) {
    const q = this.params;
    if (q.mode !== this._modeKey) {
      this._modeKey = q.mode;
      this._drawStrip();
    }
    P.stepThinfilm(this.state, this._p(), h * q.rate);
  }

  /** 把目镜移到最近的暗纹（级次为整数的位置） */
  findDark() {
    const p = this._p();
    const m = P.orderAt(p, p.x);
    const mNear = Math.max(0, Math.round(m));
    const x = (mNear * p.lam * p.L) / (2 * p.d);
    const xc = Math.max(0, Math.min(p.L, x));
    this.setParam('x', Math.round(xc * 100 * 1000) / 1000);
    this.ctx.ui?.toast?.(`已对准第 ${mNear} 级暗纹：x = ${(xc * 100).toFixed(3)} cm`, 'good', 2200);
  }

  record() {
    const s = this.state;
    const q = this.params;
    if (Math.abs(s[P.S.M] - Math.round(s[P.S.M])) > 0.06) {
      this.ctx.ui?.toast?.('目镜不在暗纹上（级次不是整数），请先点"自动寻暗纹"', 'warn', 2600);
      return;
    }
    this._pts.push({ x: s[P.S.X], m: s[P.S.M], i: s[P.S.I], lam: q.lam, d: q.d, L: q.L });
    if (this._pts.length > 40) this._pts.shift();
    this.ctx.ui?.toast?.(`已记录：第 ${Math.round(s[P.S.M])} 级暗纹，x = ${(s[P.S.X] * 100).toFixed(3)} cm`, 'good', 2400);
  }

  clearData() {
    this._pts = [];
    this.ctx.ui?.toast?.('测量数据已清空', 'info', 1800);
  }

  // ------------------------------------------------------------------ 画面同步
  sync(alpha = 1) {
    const s = this.state;
    const q = this.params;
    const L = q.L / 100;
    const x = this.s(P.S.X, alpha);
    const u = L > 0 ? Math.min(1, x / L) : 0;
    if (this.scope) this.scope.position.set(X0 + 0.4 * u, 0.13, 0.06);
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
    const dx = P.fringeSpacing(p);
    const list = [
      { label: '目镜位置 x', value: (s[P.S.X] * 100).toFixed(3), unit: 'cm', tone: 'a' },
      { label: '该处膜厚 t', value: (s[P.S.TH] * 1e9).toFixed(1), unit: 'nm' },
      { label: '干涉级次 m = 2t/λ', value: s[P.S.M].toFixed(3), unit: '' },
      { label: '反射光强', value: s[P.S.I].toFixed(3), unit: '' },
      { label: '透射光强', value: s[P.S.IT].toFixed(3), unit: '' },
      { label: '条纹间距 Δx', value: (dx * 1000).toFixed(3), unit: 'mm', tone: 'b' },
      { label: '劈尖角 θ = d/L', value: sci((p.d / p.L) * 1e3, 3), unit: 'mrad' },
      { label: '劈尖内条纹总数', value: (p.L / dx).toFixed(1), unit: '条' },
      { label: '波长 λ', value: q.lam.toFixed(0), unit: 'nm' },
      { label: '垫片直径 d', value: q.d.toFixed(1), unit: 'μm' },
      { label: '已记录暗纹', value: String(this._pts.length), unit: '条' },
    ];
    const mine = this._pts.filter((r) => Math.abs(r.lam - q.lam) < 0.5 && Math.abs(r.d - q.d) < 0.5 && Math.abs(r.L - q.L) < 0.01);
    if (mine.length >= 2) {
      const a = mine[0];
      const b = mine[mine.length - 1];
      const n = Math.round(b.m) - Math.round(a.m);
      if (n > 0) {
        const dxm = (b.x - a.x) / n;
        list.push({ label: `由 ${n} 条条纹测得 d`, value: (P.wireDiameter(p.lam, p.L, dxm) * 1e6).toFixed(2), unit: 'μm', tone: 'good' });
      }
    }
    return list;
  }

  series() {
    const s = this.state;
    const q = this.params;
    const p = this._p();
    return {
      x: s[P.S.X],
      I_reflect: s[P.S.I],
      I_transmit: s[P.S.IT],
      thickness: s[P.S.TH],
      order: s[P.S.M],
      fringe_spacing: P.fringeSpacing(p),
      lambda: q.lam,
      d: q.d,
      L: q.L,
    };
  }
}

export function create(ctx) {
  return new ThinfilmExperiment(ctx);
}
