// ============================================================================
// 实验 · 插针法测玻璃折射率
// 传统教具难以呈现：入射角连续变化时 sin i / sin r 始终不变、
// 出射光与入射光平行（侧移随入射角变化）、以及"没对准"会给折射率带来多大误差
//   · 物理内核：src/experiments/refract/physics.js（由四根插针的位置反推光路）
//   · 画面：白纸 + 量角器 + 玻璃砖 + 四根可拖拽的针 + 入射 / 折射 / 出射光线
// ============================================================================
import * as THREE from 'three';
import { Experiment, DEG, sci } from '../../core/experiment.js';
import { LinePlot, CustomPlot, PALETTE } from '../../core/plotting.js';
import { LAB } from '../../core/environment.js';
import { drawnTexture } from '../../core/textures.js';
import * as P from './physics.js';

export const meta = {
  id: 'refract',
  name: '插针法测折射率',
  en: 'REFRACTIVE INDEX BY PINS',
  tagline: '折射定律：n₁ sin i = n₂ sin r',
};

const PAPER_W = 0.5;
const PAPER_D = 0.4;
const Y_RAY = 0.014; // 光线所在高度
const C_LIGHT = 2.99792458e8;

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

/** 波长 → 颜色（近似色表） */
function rayColor(nm) {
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

export class RefractExperiment extends Experiment {
  constructor(ctx) {
    super(ctx);
    Object.assign(this, meta);
    this.camera = { position: [0, 1.72, 0.52], target: [0, 0.9, 0] };
    this.activePreset = 'glass';
    this._dragPlane = new THREE.Plane();
    this._labels = [];
    this._pts = [];
    this._pins = [];
    this._paperKey = '';
    this.tips = [
      '拖动入射针 P₁、P₂ 可以改变入射角；折射角由 A、B 两点（光线与玻璃上下表面的交点）确定。',
      '真实实验要"透过玻璃看 P₁、P₂ 的像"，再插 P₃、P₄ 让它们挡住像——本实验用"对准误差"判断这一步做得好不好。',
      '改变入射角多测几组：sin i / sin r 始终不变，这就是折射定律。',
      '出射光与入射光总是平行的，只是整体平移了一段（侧移）。',
      '如果出射针没对准，测出的折射率会偏——这就是插针法的主要误差来源。',
      '点"自动对准"可以把 P₃、P₄ 摆到理论出射光上。',
    ];
  }

  // ------------------------------------------------------------------ 参数
  defineParams() {
    const rebuild = (v, e) => e._rebuild();
    return [
      { key: 'n', label: '玻璃折射率 n₂', unit: '', min: 1.2, max: 2.2, step: 0.01, value: 1.5, group: '介质 · MEDIA', hint: '普通玻璃约 1.5；重火石玻璃约 1.8' },
      { key: 'n1', label: '周围介质折射率 n₁', unit: '', min: 1.0, max: 1.5, step: 0.01, value: 1.0, group: '介质 · MEDIA', hint: '空气中为 1；水中为 1.33' },
      { key: 'h', label: '玻璃厚度 h', unit: 'cm', min: 1.5, max: 5, step: 0.1, value: 3, group: '玻璃砖 · BLOCK', hint: '改变后重建玻璃砖与纸面刻度', reset: true, onChange: rebuild },
      { key: 'L', label: '玻璃长度 L', unit: 'cm', min: 6, max: 14, step: 0.5, value: 10, group: '玻璃砖 · BLOCK', hint: '改变后重建玻璃砖', reset: true, onChange: rebuild },
      { key: 'lam', label: '光的波长 λ', unit: 'nm', min: 400, max: 700, step: 1, value: 589, group: '光 · LIGHT', hint: '钠黄光 589 nm' },
      { key: 'grid', label: '显示量角器与网格', type: 'toggle', value: true, group: '光 · LIGHT', hint: '纸面上的角度刻度与厘米网格' },
    ];
  }

  _set(o) {
    for (const [k, v] of Object.entries(o)) this.params[k] = v;
  }

  definePresets() {
    const set = (o, ang) => (e) => {
      e._set(o);
      e._ang = ang;
    };
    return [
      { id: 'glass', name: '普通玻璃（n = 1.5）', desc: '入射角 40°：折射角约 25.4°，出射光与入射光平行。', apply: set({ n: 1.5, n1: 1.0, h: 3, L: 10, lam: 589, grid: true }, 40 * DEG) },
      { id: 'water', name: '水（n = 1.33）', desc: '折射率较小：同样的入射角，折射角更大。', apply: set({ n: 1.33, n1: 1.0, h: 3, L: 10, lam: 589, grid: true }, 40 * DEG) },
      { id: 'flint', name: '重火石玻璃（n = 1.8）', desc: '折射率较大：折射角更小，侧移更大。', apply: set({ n: 1.8, n1: 1.0, h: 3, L: 10, lam: 589, grid: true }, 40 * DEG) },
      { id: 'inwater', name: '水中玻璃（相对折射率）', desc: '玻璃放在水中（n₁ = 1.33）：测出的是相对折射率 n₂/n₁ ≈ 1.13。', apply: set({ n: 1.5, n1: 1.33, h: 3, L: 10, lam: 589, grid: true }, 40 * DEG) },
      { id: 'grazing', name: '大入射角（70°）', desc: '入射角 70°：侧移明显变大，折射角仍小于临界角。', apply: set({ n: 1.5, n1: 1.0, h: 3, L: 10, lam: 589, grid: true }, 70 * DEG) },
    ];
  }

  defineActions() {
    return [
      { id: 'record', label: '记录当前测量', primary: true, hint: '把入射角、折射角与测得的折射率记入测量表', run: (e) => e.record() },
      { id: 'align', label: '自动对准', hint: '把出射针 P₃、P₄ 摆到理论出射光上', run: (e) => e.autoAlign() },
      { id: 'clear', label: '清空测量数据', run: (e) => e.clearData() },
    ];
  }

  // ------------------------------------------------------------------ 教学数据
  defineTasks() {
    return [
      {
        id: 'snell',
        title: '验证折射定律',
        prompt: '改变入射角并记录 3 组数据：每组的 sin i / sin r 都应等于 n₂/n₁（偏差小于 2%）。',
        hint: '拖动 P₁、P₂ 改变入射角，再点"自动对准"后记录。',
        explain: '折射定律 n₁ sin i = n₂ sin r 对任意入射角都成立，所以 sin i 与 sin r 成正比。',
        check: (e) => {
          const q = e.params;
          const ref = q.n / q.n1;
          const good = e._pts.filter((r) => Math.abs(r.nm / ref - 1) < 0.02);
          const angles = new Set(good.map((r) => Math.round(r.i / DEG)));
          return {
            done: good.length >= 3 && angles.size >= 3,
            progress: Math.min(0.95, 0.2 + 0.25 * good.length),
            note: `合格数据 ${good.length} 组（不同入射角 ${angles.size} 个）：n₂/n₁ = ${ref.toFixed(3)}`,
          };
        },
      },
      {
        id: 'index',
        title: '测出玻璃的折射率',
        prompt: '在出射针对准（对准误差小于 0.5°）的情况下读出实测折射率：与设定值偏差应小于 1%。',
        hint: '对准误差越接近 0，测得的折射率越接近真值。',
        explain: '插针法把"测角度"变成了"测直线"：只要四根针的位置准，折射率就能算得很准。',
        check: (e) => {
          const s = e.state;
          const q = e.params;
          const ref = q.n / q.n1;
          const dev = Math.abs(s[P.S.NM] / ref - 1);
          const aligned = s[P.S.ALIGN] < 0.5 * DEG;
          return {
            done: aligned && dev < 0.01,
            progress: aligned ? Math.min(0.95, 0.6 + 0.35 * (1 - Math.min(1, dev / 0.05))) : 0.3,
            note: `对准误差 ${(s[P.S.ALIGN] / DEG).toFixed(3)}°：实测 n = ${s[P.S.NM].toFixed(4)}（设定 ${ref.toFixed(3)}，偏差 ${(dev * 100).toFixed(2)}%）`,
          };
        },
      },
      {
        id: 'parallel',
        title: '验证出射光平行于入射光',
        prompt: '对准后读出"出射光与入射光的夹角"：应小于 0.5°。',
        hint: '光在玻璃的上下两个平行表面各折射一次，两次折射的偏折互相抵消。',
        explain: '平行玻璃砖的出射光与入射光平行，只是整体平移了一段距离——这是光路可逆性的直接体现。',
        check: (e) => {
          const s = e.state;
          const ok = s[P.S.ALIGN] < 0.5 * DEG && s[P.S.PAR] < 0.5 * DEG;
          return {
            done: ok,
            progress: ok ? 1 : 0.4,
            note: `出射光与入射光夹角 ${(s[P.S.PAR] / DEG).toFixed(3)}°，对准误差 ${(s[P.S.ALIGN] / DEG).toFixed(3)}°`,
          };
        },
      },
      {
        id: 'shift',
        title: '测量侧移',
        prompt: '入射角不小于 30° 时读出侧移：与理论值 h·sin(i − r)/cos r 的偏差应小于 5%。',
        hint: '侧移随入射角增大而增大，也与玻璃厚度成正比。',
        explain: '侧移 d = h·sin(i − r)/cos r：它同时取决于玻璃厚度、入射角与折射率。',
        check: (e) => {
          const s = e.state;
          const q = e.params;
          const p = e._p();
          const rT = P.snell(p.n1, p.n, s[P.S.I]);
          const ref = Number.isFinite(rT) ? P.lateralShift(p.h, s[P.S.I], rT) : NaN;
          const dev = ref > 0 ? Math.abs(s[P.S.SHIFT] / ref - 1) : 1;
          return {
            done: s[P.S.I] > 30 * DEG && s[P.S.ALIGN] < 0.5 * DEG && dev < 0.05,
            progress: s[P.S.I] > 30 * DEG ? Math.min(0.95, 0.5 + 0.45 * (1 - Math.min(1, dev / 0.2))) : 0.3,
            note: `入射角 ${(s[P.S.I] / DEG).toFixed(1)}°：侧移 ${(s[P.S.SHIFT] * 100).toFixed(3)} cm（理论 ${(ref * 100).toFixed(3)} cm）`,
          };
        },
      },
    ];
  }

  defineKnowledge() {
    return [
      {
        title: '折射定律',
        html: `光从折射率 n₁ 的介质斜射入 n₂ 的介质时：
        <div class="formula">n₁·sin i = n₂·sin r</div>
        折射光线、入射光线与法线在同一平面内，折射光线与入射光线分居法线两侧。`,
      },
      {
        title: '插针法怎么测折射率',
        html: `在玻璃砖一侧插 P₁、P₂ 标出入射光线，透过玻璃观察它们的像，再在另一侧插 P₃、P₄ 使它们与像重合：
        <div class="formula">n = <span class="frac"><span>sin i</span><span>sin r</span></span>，　i、r 由 A、B 两点的位置量出</div>
        用直尺量角度或直接量 sin 值，就得到折射率。`,
      },
      {
        title: '折射率与光速',
        html: `折射率等于光在真空中的速度与在介质中速度之比：
        <div class="formula">n = <span class="frac"><span>c</span><span>v</span></span>　⇒　v = <span class="frac"><span>c</span><span>n</span></span></div>
        n = 1.5 的玻璃中光速约 2×10⁸ m/s。`,
      },
      {
        title: '平行玻璃砖的侧移',
        html: `出射光与入射光平行，但整体平移了一段：
        <div class="formula">d = h·<span class="frac"><span>sin(i − r)</span><span>cos r</span></span></div>
        入射角越大、玻璃越厚，侧移越大。`,
      },
      {
        title: '全反射与临界角',
        html: `光从光密介质射向光疏介质时，折射角大于入射角；当入射角超过临界角就发生全反射：
        <div class="formula">sin C = <span class="frac"><span>n₁</span><span>n₂</span></span></div>
        光纤、棱镜与内窥镜都利用了全反射。`,
      },
    ];
  }

  defineExtensions() {
    return [
      { q: '为什么要插两根针而不是一根？', a: '一根针只能确定一个点，两根针才能确定一条直线（光线的方向）。' },
      { q: '为什么要在玻璃砖两侧各插两根针？', a: '入射侧的两根针确定入射光线，出射侧的两根针确定出射光线；玻璃内的折射光线由 A、B 两点连成。' },
      { q: '插针法的主要误差来源是什么？', a: '出射针没对准（对准误差）与量角度的读数误差；玻璃砖的两个表面不平行也会引入系统误差。' },
      { q: '为什么不直接用量角器量折射角？', a: '折射光线在玻璃内部，看不见也画不出来；插针法通过出射侧的针"反推"出折射光线的位置。' },
      { q: '把玻璃砖换成水怎么测？', a: '把水装在透明容器里（或用一块"水砖"），同样用插针法，只是折射率变成 1.33。' },
      { q: '折射率与波长有关吗？', a: '有关：同一种玻璃对紫光的折射率略大于红光，这就是色散（棱镜分光的原因）。' },
    ];
  }

  defineGraphs() {
    return [
      new CustomPlot({
        title: 'sin i – sin r（斜率 = n₂/n₁）',
        height: 190,
        xLabel: 'sin r',
        yLabel: 'sin i',
        draw: function (g, w, h, e) {
          const q = e.params;
          const ref = q.n / q.n1;
          const R = this._axes(g, w, h, [0, 1], [0, 1], { xTicks: [0, 0.25, 0.5, 0.75, 1], yTicks: [0, 0.25, 0.5, 0.75, 1] });
          const X = (v) => R.x0 + R.pw * v;
          const Y = (v) => R.y0 + R.ph * (1 - v);
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          g.strokeStyle = 'rgba(111,230,255,0.55)';
          g.lineWidth = 1.4;
          g.beginPath();
          g.moveTo(X(0), Y(0));
          g.lineTo(X(Math.min(1, 1 / ref)), Y(Math.min(1, 1)));
          g.stroke();
          g.fillStyle = PALETTE.amber;
          for (const pt of e._pts) {
            g.beginPath();
            g.arc(X(pt.sinr), Y(pt.sini), 3, 0, Math.PI * 2);
            g.fill();
          }
          g.restore();
          g.save();
          g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
          g.fillStyle = 'rgba(205,236,255,0.74)';
          g.textAlign = 'left';
          g.textBaseline = 'top';
          g.fillText(`理论斜率 n₂/n₁ = ${ref.toFixed(3)}，已记录 ${e._pts.length} 组`, R.x0 + 6, R.y0 + 4);
          g.restore();
        },
      }),
      new CustomPlot({
        title: '实测折射率随入射角的变化',
        height: 190,
        xLabel: '入射角 (°)',
        yLabel: 'n 实测',
        draw: function (g, w, h, e) {
          const q = e.params;
          const ref = q.n / q.n1;
          const lo = Math.max(1, ref - 0.15);
          const hi = ref + 0.15;
          const R = this._axes(g, w, h, [0, 90], [lo, hi], { xTicks: [0, 30, 60, 90], yTicks: [lo, ref, hi] });
          const X = (v) => R.x0 + (R.pw * v) / 90;
          const Y = (v) => R.y0 + R.ph * (1 - (v - lo) / (hi - lo));
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          g.strokeStyle = PALETTE.green;
          g.setLineDash([4, 3]);
          g.beginPath();
          g.moveTo(X(0), Y(ref));
          g.lineTo(X(90), Y(ref));
          g.stroke();
          g.setLineDash([]);
          g.fillStyle = PALETTE.cyan;
          for (const pt of e._pts) {
            const x = X(pt.i / DEG);
            const y = Y(Math.max(lo, Math.min(hi, pt.nm)));
            g.beginPath();
            g.arc(x, y, 3, 0, Math.PI * 2);
            g.fill();
          }
          g.restore();
        },
      }),
      new CustomPlot({
        title: '侧移随入射角的变化（理论曲线 + 记录点）',
        height: 190,
        xLabel: '入射角 (°)',
        yLabel: '侧移 (cm)',
        draw: function (g, w, h, e) {
          const p = e._p();
          const maxD = p.h * 1.2 * 100;
          const R = this._axes(g, w, h, [0, 89], [0, maxD], { xTicks: [0, 30, 60, 89], yTicks: null });
          const X = (v) => R.x0 + (R.pw * v) / 89;
          const Y = (v) => R.y0 + R.ph * (1 - v / maxD);
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          g.strokeStyle = 'rgba(179,155,255,0.7)';
          g.lineWidth = 1.5;
          g.beginPath();
          for (let i = 0; i <= 120; i++) {
            const a = (89 * i) / 120;
            const r = P.snell(p.n1, p.n, a * DEG);
            const d = Number.isFinite(r) ? P.lateralShift(p.h, a * DEG, r) * 100 : NaN;
            if (i === 0) g.moveTo(X(a), Y(Math.min(maxD, d)));
            else g.lineTo(X(a), Y(Math.min(maxD, d)));
          }
          g.stroke();
          g.fillStyle = PALETTE.amber;
          for (const pt of e._pts) {
            g.beginPath();
            g.arc(X(pt.i / DEG), Y(Math.min(maxD, pt.shift * 100)), 3, 0, Math.PI * 2);
            g.fill();
          }
          g.restore();
        },
      }),
      new LinePlot({
        title: '对准误差（出射针与理论出射光的夹角）',
        window: 20,
        yLabel: '°',
        xLabel: 't (s)',
        series: [{ label: '对准误差', color: PALETTE.magenta, get: (e) => (Number.isFinite(e.state[P.S.ALIGN]) ? e.state[P.S.ALIGN] / DEG : NaN) }],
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
    this.steel = mat.std({ color: 0xc0c6ce, metalness: 0.7, roughness: 0.3 });
    this.steel.userData.shared = false;
    this.glassMat = new THREE.MeshPhysicalMaterial({ color: 0xbfe6ff, metalness: 0, roughness: 0.03, transparent: true, opacity: 0.34, depthWrite: false });
    this.glassMat.userData.shared = false;
    this.paperMat = mat.std({ map: null, metalness: 0, roughness: 0.85 });
    this.paperMat.userData.shared = false;
    // 纸面
    const paper = new THREE.Mesh(new THREE.PlaneGeometry(PAPER_W, PAPER_D).rotateX(-Math.PI / 2), this.paperMat);
    paper.position.set(0, 0.002, 0);
    paper.receiveShadow = true;
    this.root.add(paper);
    const desk = new THREE.Mesh(new THREE.BoxGeometry(PAPER_W + 0.06, 0.012, PAPER_D + 0.06), this.gun);
    desk.position.set(0, -0.006, 0);
    this.root.add(desk);
    this._rebuild();
    // 空间标签
    const L2 = this.ctx.labels;
    const world = (x, y, z) => _w.set(x, y + LAB.benchY, z);
    this.labI = L2.add({ text: () => `i = ${(this.state[P.S.I] / DEG).toFixed(1)}°`, position: () => world(this.state[P.S.XA] - 0.03, 0.02, 0.06), color: 'amber', offset: [-30, -4] });
    this.labR = L2.add({ text: () => `r = ${(this.state[P.S.R] / DEG).toFixed(1)}°`, position: () => world(0.5 * (this.state[P.S.XA] + this.state[P.S.XB]) + 0.02, 0.02, -0.5 * this.params.h / 100), color: 'cyan', offset: [30, -4] });
    this.labN = L2.add({ text: () => `n 实测 = ${Number.isFinite(this.state[P.S.NM]) ? this.state[P.S.NM].toFixed(3) : '—'}`, position: () => world(0.2, 0.02, 0.16), color: 'green', offset: [0, -4] });
    this.labHit = L2.add({ text: () => '拖拽四根针改变光路', position: () => world(-0.2, 0.02, 0.16), color: 'white', cls: 'plain', offset: [0, -4] });
    this._labels.push(this.labI, this.labR, this.labN, this.labHit);
  }

  /** 重建玻璃砖与插针（厚度、长度变化时调用） */
  _rebuild() {
    const q = this.params;
    const h = q.h / 100;
    const L = q.L / 100;
    if (this._block) {
      this.root.remove(this._block);
      this._block.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
      });
    }
    for (const it of this._pins) this.root.remove(it.mesh);
    this._pins = [];
    this.ctx.drag.clear();
    const g = new THREE.Group();
    const block = new THREE.Mesh(new THREE.BoxGeometry(L, 0.022, h), this.glassMat);
    block.position.set(0, 0.013, -h / 2);
    g.add(block);
    this.root.add(g);
    this._block = g;
    this._geoKey = `${q.h}|${q.L}`;
    // 四根针
    const pinGeo = new THREE.CylinderGeometry(0.0016, 0.0016, 0.05, 10);
    const headGeo = new THREE.SphereGeometry(0.0055, 16, 12);
    const colors = [0xd8392f, 0xd8392f, 0x2b6fe0, 0x2b6fe0];
    for (let i = 0; i < 4; i++) {
      const mesh = new THREE.Group();
      const pin = new THREE.Mesh(pinGeo, this.steel);
      pin.position.y = 0.025;
      pin.castShadow = true;
      mesh.add(pin);
      const head = new THREE.Mesh(headGeo, this.ctx.mat.std({ color: colors[i], metalness: 0.1, roughness: 0.4 }));
      head.position.y = 0.052;
      mesh.add(head);
      this.root.add(mesh);
      const idx = i;
      this._pins.push({ mesh, i: idx });
      this.ctx.drag.add(mesh, {
        plane: () => this._dragPlane.setFromNormalAndCoplanarPoint(_v.set(0, 1, 0), _w.set(0, 0.02 + LAB.benchY, 0)),
        keepOffset: false,
        onStart: (pt) => this._applyPin(idx, pt),
        onDrag: (pt) => this._applyPin(idx, pt),
        onEnd: () => this.armTasks(),
      });
    }
    this._drawPaper();
    this.sync(1, 0);
  }

  _applyPin(i, pt) {
    const s = this.state;
    const h = this.params.h / 100;
    const x = Math.max(-PAPER_W / 2 + 0.02, Math.min(PAPER_W / 2 - 0.02, pt.x));
    let z;
    if (i < 2) z = Math.max(0.02, Math.min(PAPER_D / 2 - 0.02, pt.z));
    else z = Math.max(-h - (PAPER_D / 2 - 0.02), Math.min(-h - 0.02, pt.z));
    s[P.S.X1 + i * 2] = x;
    s[P.S.Z1 + i * 2] = z;
    this.armTasks();
  }

  /** 绘制纸面：厘米网格 + 量角器 + 玻璃砖轮廓 */
  _drawPaper() {
    const q = this.params;
    const key = `${q.h}|${q.L}|${q.grid}`;
    if (this._paperKey === key) return;
    this._paperKey = key;
    const px = 1024;
    const py = Math.round((px * PAPER_D) / PAPER_W);
    const sx = px / PAPER_W; // px per meter
    const tex = drawnTexture(
      (g, w, hh) => {
        g.fillStyle = '#161b22';
        g.fillRect(0, 0, w, hh);
        if (q.grid) {
          g.strokeStyle = 'rgba(120,200,255,0.13)';
          g.lineWidth = 1;
          for (let i = 0; i * 0.01 <= PAPER_W / 2; i++) {
            for (const sgn of [-1, 1]) {
              const x = w / 2 + sgn * i * 0.01 * sx;
              g.beginPath();
              g.moveTo(x, 0);
              g.lineTo(x, hh);
              g.stroke();
              const y = hh / 2 + sgn * i * 0.01 * sx;
              g.beginPath();
              g.moveTo(0, y);
              g.lineTo(w, y);
              g.stroke();
            }
          }
          // 量角器（以入射点为圆心）
          g.strokeStyle = 'rgba(160,220,255,0.5)';
          g.lineWidth = 1.5;
          const rad = 0.16 * sx;
          g.beginPath();
          g.arc(w / 2, hh / 2, rad, Math.PI, 2 * Math.PI);
          g.stroke();
          g.beginPath();
          g.arc(w / 2, hh / 2, rad, 0, Math.PI);
          g.stroke();
          g.fillStyle = 'rgba(190,225,255,0.85)';
          g.font = '15px Bahnschrift, Consolas, sans-serif';
          g.textAlign = 'center';
          g.textBaseline = 'middle';
          for (let a = 0; a < 360; a += 10) {
            const ar = (a * Math.PI) / 180;
            const long = a % 30 === 0;
            g.beginPath();
            g.moveTo(w / 2 + Math.cos(ar) * rad * (long ? 0.9 : 0.95), hh / 2 + Math.sin(ar) * rad * (long ? 0.9 : 0.95));
            g.lineTo(w / 2 + Math.cos(ar) * rad, hh / 2 + Math.sin(ar) * rad);
            g.stroke();
            if (long) g.fillText(String(a > 180 ? 360 - a : a), w / 2 + Math.cos(ar) * rad * 0.8, hh / 2 + Math.sin(ar) * rad * 0.8);
          }
        }
        // 玻璃砖轮廓（上表面 z = 0 在画布中线）
        const hpx = (q.h / 100) * sx;
        const lpx = (q.L / 100) * sx;
        g.strokeStyle = 'rgba(150,225,255,0.9)';
        g.lineWidth = 3;
        g.strokeRect(w / 2 - lpx / 2, hh / 2 - hpx, lpx, hpx);
        g.fillStyle = 'rgba(120,190,230,0.16)';
        g.fillRect(w / 2 - lpx / 2, hh / 2 - hpx, lpx, hpx);
      },
      { w: px, h: py }
    );
    if (this.paperMat.map) this.paperMat.map.dispose();
    this.paperMat.map = tex;
    this.paperMat.needsUpdate = true;
  }

  // ------------------------------------------------------------------ 物理
  _p() {
    const q = this.params;
    return { n: q.n, n1: q.n1, h: q.h / 100, L: q.L / 100 };
  }

  _initState() {
    P.initRefract(this.state, this._p(), this._ang ?? 40 * DEG);
  }

  _afterReset() {
    this._pts = [];
    if (this._geoKey !== `${this.params.h}|${this.params.L}`) this._rebuild();
    this._drawPaper();
  }

  _step(h) {
    P.stepRefract(this.state, this._p(), h);
  }

  autoAlign() {
    const ok = P.alignPins(this.state, this._p());
    if (!ok) {
      this.ctx.ui?.toast?.('当前入射角下发生全反射，无法确定出射光', 'warn', 2600);
      return;
    }
    this.ctx.ui?.toast?.('已把 P₃、P₄ 摆到理论出射光上', 'good', 2200);
  }

  record() {
    const s = this.state;
    const q = this.params;
    if (!(s[P.S.ALIGN] < 2 * DEG)) {
      this.ctx.ui?.toast?.('出射针尚未对准（对准误差大于 2°），请先点"自动对准"或手动调整 P₃、P₄', 'warn', 2800);
      return;
    }
    this._pts.push({ i: s[P.S.I], r: s[P.S.R], sini: Math.sin(s[P.S.I]), sinr: Math.sin(s[P.S.R]), nm: s[P.S.NM], shift: s[P.S.SHIFT], n: q.n, n1: q.n1 });
    if (this._pts.length > 30) this._pts.shift();
    this.ctx.ui?.toast?.(`已记录：i = ${(s[P.S.I] / DEG).toFixed(1)}°，r = ${(s[P.S.R] / DEG).toFixed(1)}°，n = ${s[P.S.NM].toFixed(4)}`, 'good', 2400);
  }

  clearData() {
    this._pts = [];
    this.ctx.ui?.toast?.('测量数据已清空', 'info', 1800);
  }

  // ------------------------------------------------------------------ 画面同步
  sync(alpha = 1) {
    const s = this.state;
    const q = this.params;
    const h = q.h / 100;
    // 插针
    for (const it of this._pins) {
      it.mesh.position.set(s[P.S.X1 + it.i * 2], 0, s[P.S.Z1 + it.i * 2]);
    }
    // 光线：入射（P₂ → A）、折射（A → B）、出射（B → P₄）
    const c = rayColor(q.lam);
    if (!this._rays) {
      this._rays = [];
      for (let i = 0; i < 3; i++) {
        const m = new THREE.MeshBasicMaterial({ color: new THREE.Color(c[0], c[1], c[2]).multiplyScalar(1.6), transparent: true, opacity: 0.75, depthWrite: false, blending: THREE.AdditiveBlending });
        m.userData.shared = false;
        const mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.0016, 0.0016, 1, 8), m);
        this.root.add(mesh);
        this._rays.push(mesh);
      }
      const nm = new THREE.MeshBasicMaterial({ color: 0x6fe6ff, transparent: true, opacity: 0.5, depthWrite: false });
      nm.userData.shared = false;
      this._normal = new THREE.Mesh(new THREE.CylinderGeometry(0.0008, 0.0008, 1, 6), nm);
      this.root.add(this._normal);
    }
    for (const m of this._rays) m.material.color.setRGB(c[0] * 1.6, c[1] * 1.6, c[2] * 1.6);
    setSeg(this._rays[0], s[P.S.X2], Y_RAY, s[P.S.Z2], s[P.S.XA], Y_RAY, 0);
    setSeg(this._rays[1], s[P.S.XA], Y_RAY, 0, s[P.S.XB], Y_RAY, -h);
    setSeg(this._rays[2], s[P.S.XB], Y_RAY, -h, s[P.S.X4], Y_RAY, s[P.S.Z4]);
    setSeg(this._normal, s[P.S.XA], Y_RAY, 0.09, s[P.S.XA], Y_RAY, -h - 0.06);
    const lab = this.show.labels;
    for (const l of this._labels) l.setVisible(lab);
    void alpha;
  }

  onShowChange(key, v) {
    if (key === 'labels') for (const l of this._labels) l.setVisible(v);
  }

  // ------------------------------------------------------------------ 读数
  readouts() {
    const s = this.state;
    const q = this.params;
    const ref = q.n / q.n1;
    const dev = Math.abs(s[P.S.NM] / ref - 1);
    const list = [
      { label: '入射角 i', value: (s[P.S.I] / DEG).toFixed(2), unit: '°', tone: 'a' },
      { label: '折射角 r', value: (s[P.S.R] / DEG).toFixed(2), unit: '°', tone: 'a' },
      { label: 'sin i', value: Math.sin(s[P.S.I]).toFixed(4), unit: '' },
      { label: 'sin r', value: Math.sin(s[P.S.R]).toFixed(4), unit: '' },
      { label: '实测折射率 n', value: Number.isFinite(s[P.S.NM]) ? s[P.S.NM].toFixed(4) : '—', unit: '', tone: 'b' },
      { label: '设定 n₂/n₁', value: ref.toFixed(4), unit: '' },
      { label: '相对偏差', value: `${(dev * 100).toFixed(2)} %`, unit: '', tone: dev < 0.01 ? 'good' : 'warn' },
      { label: '对准误差', value: Number.isFinite(s[P.S.ALIGN]) ? (s[P.S.ALIGN] / DEG).toFixed(3) : '—', unit: '°', tone: s[P.S.ALIGN] < 0.5 * DEG ? 'good' : 'warn' },
      { label: '出射光与入射光夹角', value: (s[P.S.PAR] / DEG).toFixed(3), unit: '°' },
      { label: '侧移', value: (s[P.S.SHIFT] * 100).toFixed(3), unit: 'cm' },
      { label: '玻璃中光速 v = c/n', value: sci(C_LIGHT / q.n, 3), unit: 'm/s' },
      { label: '已记录数据', value: String(this._pts.length), unit: '组' },
    ];
    if (this._pts.length) {
      const r = this._pts[this._pts.length - 1];
      list.push({ label: '最近记录：i / r / n', value: `${(r.i / DEG).toFixed(1)} / ${(r.r / DEG).toFixed(1)} / ${r.nm.toFixed(3)}`, unit: '° · °', tone: 'good' });
    }
    return list;
  }

  series() {
    const s = this.state;
    const q = this.params;
    return {
      i: s[P.S.I],
      r: s[P.S.R],
      n_measured: s[P.S.NM],
      shift: s[P.S.SHIFT],
      align_error: s[P.S.ALIGN],
      parallel_error: s[P.S.PAR],
      n_set: q.n / q.n1,
      lambda: q.lam,
    };
  }
}

export function create(ctx) {
  return new RefractExperiment(ctx);
}
