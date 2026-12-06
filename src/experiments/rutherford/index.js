// ============================================================================
// 实验 · 卢瑟福散射
// 传统教具难以呈现：α 粒子在原子核库仑场中的双曲线轨道、1/sin⁴(θ/2) 规律，
// 以及汤姆孙模型与核式模型对大角度散射截然不同的预言
//   · 物理内核：src/experiments/rutherford/physics.js（解析公式 + RK4 数值校验）
//   · 画面：剖开的真空腔（α 源、准直管、靶箔、可转动探测器）+ 计数器
//           + 显微视图面板（原子核附近的放大示意，实时绘制双曲线轨道）
// ============================================================================
import * as THREE from 'three';
import { Experiment, DEG, sci } from '../../core/experiment.js';
import { LinePlot, CustomPlot, PALETTE, niceTicks } from '../../core/plotting.js';
import { drawnTexture } from '../../core/textures.js';
import { LAB } from '../../core/environment.js';
import { tubeCable } from '../../core/props.js';
import * as P from './physics.js';

export const meta = {
  id: 'rutherford',
  name: '卢瑟福散射',
  en: 'RUTHERFORD SCATTERING',
  tagline: 'α 粒子被原子核散射：1/sin⁴(θ/2) 规律与原子核的发现',
};

// —— 器材尺寸（米，root 局部坐标：y = 0 为实验台面）——
const BASE_R = 0.32; // 真空腔底盘半径
const BASE_T = 0.022; // 底盘厚度
const Y0 = 0.15; // 光轴离台面高度
const SRC_X = -0.27; // α 源壳体中心
const COL_X0 = -0.215; // 准直管起点
const COL_X1 = -0.13; // 准直管出口
const DET_R = 0.24; // 探测器到转轴的距离
const DET_APERTURE = 0.004; // 探测器有效半径 (m)
const DET_SOLID = (Math.PI * DET_APERTURE * DET_APERTURE) / (DET_R * DET_R); // 立体角 (sr)
const PANEL_W = 0.42; // 显微视图面板
const PANEL_H = 0.27;
const PANEL_POS = [-0.02, 0.3, -0.43];
const PANEL_ROT = 0.2; // 面板绕竖直轴的转角（朝向相机）
const BOX_POS = [0.4, 0, -0.02]; // 计数器
const SCAN_RATE = 10; // 自动扫描角速度 (°/s)
const NB = 36; // 5° 一格的角度直方图

// —— 状态量索引（Float64Array）——
const S = { CNT: 0, T: 1, TOT: 2, TIME: 3, SCAN: 4, RNG: 5, TH: 6, THREF: 7 };
const BIN_C = 8;
const BIN_T = BIN_C + NB;
const N_STATE = BIN_T + NB;

const _w = new THREE.Vector3();
const _v = new THREE.Vector3();

/** 状态量里的 32 位 xorshift 随机数 */
function rnd(s, i) {
  let x = s[i] | 0;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  s[i] = x;
  return (x >>> 0) / 4294967296;
}

function fmtRate(v) {
  if (!Number.isFinite(v)) return '—';
  if (v === 0) return '0';
  if (v >= 1000) return v.toExponential(2);
  if (v >= 10) return v.toFixed(1);
  return v.toFixed(2);
}

/** 自发光小屏：canvas 贴图，按 key 变化重绘 */
function makeScreen(w, h, width, height, gain = 1.25) {
  const tex = drawnTexture(
    (g, cw, ch) => {
      g.fillStyle = '#02060a';
      g.fillRect(0, 0, cw, ch);
    },
    { w, h }
  );
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(gain, gain, gain) }));
  return { mesh, tex, g: tex.image.getContext('2d'), w, h, key: '' };
}

/** 底盘刻度盘：0° 在画布右侧（入射方向），逆时针为正（对应探测器转臂的转角） */
function drawDial(g, w, h) {
  const cx = w / 2;
  const cy = h / 2;
  const R = w / 2;
  g.clearRect(0, 0, w, h);
  const grad = g.createRadialGradient(cx, cy, R * 0.1, cx, cy, R);
  grad.addColorStop(0, '#0c1118');
  grad.addColorStop(1, '#070a0f');
  g.fillStyle = grad;
  g.beginPath();
  g.arc(cx, cy, R - 1, 0, Math.PI * 2);
  g.fill();
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  for (let deg = 0; deg < 360; deg += 5) {
    const a = (deg * Math.PI) / 180;
    const major = deg % 10 === 0;
    const used = deg <= 180;
    g.strokeStyle = used ? (major ? 'rgba(127,232,255,0.95)' : 'rgba(127,232,255,0.5)') : 'rgba(127,232,255,0.16)';
    g.lineWidth = major ? 3 : 2;
    g.beginPath();
    g.moveTo(cx + R * (major ? 0.855 : 0.9) * Math.cos(a), cy - R * (major ? 0.855 : 0.9) * Math.sin(a));
    g.lineTo(cx + R * 0.955 * Math.cos(a), cy - R * 0.955 * Math.sin(a));
    g.stroke();
    if (major && used) {
      g.fillStyle = 'rgba(200,245,255,0.95)';
      g.font = '600 26px Bahnschrift, Consolas, sans-serif';
      g.fillText(`${deg}°`, cx + R * 0.77 * Math.cos(a), cy - R * 0.77 * Math.sin(a));
    }
  }
  // 入射方向基准线
  g.strokeStyle = 'rgba(255,226,168,0.5)';
  g.lineWidth = 3;
  g.setLineDash([10, 8]);
  g.beginPath();
  g.moveTo(cx - R * 0.95, cy);
  g.lineTo(cx + R * 0.6, cy);
  g.stroke();
  g.setLineDash([]);
}

export class RutherfordExperiment extends Experiment {
  constructor(ctx) {
    super(ctx);
    Object.assign(this, meta);
    this.camera = { position: [0.58, 1.56, 1.36], target: [0, 1.12, -0.1] };
    this.activePreset = 'gold60';
    this._dragPlane = new THREE.Plane();
    this._labels = [];
    this._pts = []; // 记录点：{ theta, rate, theory, counts, time, target, model, E, thick }
    this._flashes = []; // 闪烁点：{ age, u, v }
    this._paths = []; // 显微视图里的轨道
    this._pathKey = '';
    this._scrAcc = 0;
    this._uiAcc = 0;
    this.tips = [
      '把探测器拖到大角度（>90°）：金箔仍能测到 α 粒子——汤姆孙模型完全无法解释。',
      '计数率随角度按 1/sin⁴(θ/2) 变化：20° → 60° 相差约 40 倍，在"计数率–角度"图上验证它。',
      '把靶材从金换成铝（Z 从 79 降到 13），同一角度的计数率会骤降一个数量级以上。',
      '能量越高散射越集中在小角度：特征长度 a ∝ 1/E，试试把能量从 5 MeV 调到 10 MeV。',
      '箔越厚计数越多，但太厚时多次散射会破坏单次散射假设——0.4 μm 是经典值。',
      '显微视图里每一根曲线都是一条双曲线轨道：瞄准距离 b 越小，偏转越大。',
    ];
  }

  // ------------------------------------------------------------------ 参数
  defineParams() {
    return [
      { key: 'target', label: '靶材', type: 'select', value: 'Au', options: P.TARGETS.map((t) => ({ value: t.key, label: `${t.name}（Z = ${t.Z}）` })), group: '靶箔 · FOIL', hint: '核电荷数 Z 越大散射越强（截面 ∝ Z²）', reset: true },
      { key: 'thick', label: '箔厚 t', unit: 'μm', min: 0.1, max: 3, step: 0.05, value: 0.4, group: '靶箔 · FOIL', hint: '越厚散射计数越多，但过厚时多次散射不可忽略', reset: true },
      { key: 'proj', label: '入射粒子', type: 'select', value: 'alpha', options: P.PROJECTILES.map((p) => ({ value: p.key, label: p.name })), group: '入射束 · BEAM', hint: 'α 粒子（z = 2）或质子（z = 1）', reset: true },
      { key: 'E', label: '入射能量 E', unit: 'MeV', min: 2, max: 10, step: 0.1, value: 5, group: '入射束 · BEAM', hint: '能量越高散射角越小（a ∝ 1/E）', reset: true },
      { key: 'flux', label: '源强 Φ', unit: '10⁸/s', min: 0.2, max: 5, step: 0.1, value: 2.4, group: '入射束 · BEAM', hint: '单位时间射向箔片的粒子数' },
      { key: 'theta', label: '探测器角 θ', unit: '°', min: 5, max: 175, step: 0.5, value: 60, group: '探测 · DETECTOR', hint: '也可直接拖拽探测器转臂' },
      { key: 'model', label: '原子模型', type: 'select', value: 'nuclear', options: [{ value: 'nuclear', label: '核式（点核）' }, { value: 'thomson', label: '汤姆孙（均匀带电球）' }], group: '显示 · VIEW', hint: '对比两种模型对大角度散射的预言', reset: true },
    ];
  }

  _set(o) {
    for (const [k, v] of Object.entries(o)) this.params[k] = v;
  }

  definePresets() {
    return [
      { id: 'gold60', name: '金箔 · 60° 散射', desc: '5 MeV α 粒子打 0.4 μm 金箔，探测器在 60°：计数率约 10/s，是卢瑟福实验的典型状态。', apply: (e) => e._set({ target: 'Au', proj: 'alpha', E: 5, thick: 0.4, theta: 60, flux: 2.4, model: 'nuclear' }) },
      { id: 'gold150', name: '金箔 · 大角度 150°', desc: '把探测器转到 150°：仍能测到 α 粒子（每分钟几十个），这正是汤姆孙模型无法解释的现象。', apply: (e) => e._set({ target: 'Au', proj: 'alpha', E: 5, thick: 0.4, theta: 150, flux: 2.4, model: 'nuclear' }) },
      { id: 'alu60', name: '铝箔对比', desc: '同样的条件下把靶材换成铝（Z = 13）：计数率应降到金箔的约 1/37。', apply: (e) => e._set({ target: 'Al', proj: 'alpha', E: 5, thick: 0.4, theta: 60, flux: 2.4, model: 'nuclear' }) },
      { id: 'thomson', name: '汤姆孙模型', desc: '正电荷均匀分布在整个原子内：α 粒子的最大偏转只有约 0.03°，60° 处应测不到任何粒子。', apply: (e) => e._set({ target: 'Au', proj: 'alpha', E: 5, thick: 0.4, theta: 60, flux: 2.4, model: 'thomson' }) },
      { id: 'proton', name: '质子 · 10 MeV', desc: '10 MeV 质子（z = 1）：特征长度 a 变小，同样的角度下散射明显减弱。', apply: (e) => e._set({ target: 'Au', proj: 'proton', E: 10, thick: 0.4, theta: 30, flux: 2.4, model: 'nuclear' }) },
      { id: 'thick', name: '厚箔 · 强散射', desc: '2 μm 金箔：计数率提高 5 倍，但在小角度处多次散射已不可忽略。', apply: (e) => e._set({ target: 'Au', proj: 'alpha', E: 5, thick: 2, theta: 90, flux: 2.4, model: 'nuclear' }) },
    ];
  }

  defineActions() {
    return [
      { id: 'record', label: '记录当前计数率', primary: true, hint: '把当前角度的实测计数率与理论值记入测量表', run: (e) => e.record() },
      { id: 'scan', label: '自动扫描角度', hint: '探测器从 5° 匀速转到 175°，各 5° 区间的计数率自动记入直方图', run: (e) => e.toggleScan() },
      { id: 'clear', label: '清空测量数据', run: (e) => e.clearData() },
    ];
  }

  // ------------------------------------------------------------------ 教学数据
  defineTasks() {
    return [
      {
        id: 'inverse4',
        title: '验证 1/sin⁴(θ/2) 规律',
        prompt: '在两个相差 30° 以上的散射角各记录一次计数率（每次至少等 3 秒），两者的比值应与理论比值一致（偏差小于 20%）。',
        hint: '小角度计数率极高、大角度极低，建议取 20° 与 60°；用"记录当前计数率"按钮记录。',
        explain: 'dσ/dΩ ∝ 1/sin⁴(θ/2)：散射角从 20° 增大到 60°，截面下降到约 1/40——这正是卢瑟福公式的核心。',
        check: (e) => {
          const pts = e._pts.filter((p) => p.model === 'nuclear' && p.counts >= 5);
          let best = null;
          for (let i = 0; i < pts.length; i++) {
            for (let j = i + 1; j < pts.length; j++) {
              const a = pts[i];
              const b = pts[j];
              if (a.target !== b.target || Math.abs(a.E - b.E) > 1e-6 || Math.abs(a.thick - b.thick) > 1e-9) continue;
              if (Math.abs(a.theta - b.theta) < 30) continue;
              const meas = a.rate / b.rate;
              const th = a.theory / b.theory;
              if (!(th > 0) || !Number.isFinite(meas) || !(meas > 0)) continue;
              const dev = Math.abs(meas / th - 1);
              if (!best || dev < best.dev) best = { dev, meas, th, a, b };
            }
          }
          return {
            done: !!best && best.dev < 0.2,
            progress: best ? Math.min(1, 0.6 + 0.4 * (1 - best.dev / 0.2)) : Math.min(0.5, pts.length * 0.25),
            note: best
              ? `${best.a.theta.toFixed(0)}° 与 ${best.b.theta.toFixed(0)}°：实测比 ${best.meas.toFixed(2)}，理论比 ${best.th.toFixed(2)}，偏差 ${(best.dev * 100).toFixed(1)}%`
              : `已记录 ${pts.length} 个有效点（需要同一靶材、同一能量下相差 30° 以上的两点）`,
          };
        },
      },
      {
        id: 'z2',
        title: '比较金箔与铝箔的散射强度',
        prompt: '在同一散射角（相差不超过 1°）下，分别记录金箔与铝箔的计数率；两者之比应接近 (79/13)² ≈ 37（允许 0.5–2 倍的偏差）。',
        hint: '先在金箔下记录，再把靶材换成铝箔（会清空直方图），等几秒后记录。',
        explain: '散射截面 ∝ Z²：金的核电荷数是铝的 6 倍以上，截面相差近 40 倍——这说明散射来自原子核的正电荷。',
        check: (e) => {
          const gold = e._pts.filter((p) => p.target === 'Au' && p.model === 'nuclear');
          const alu = e._pts.filter((p) => p.target === 'Al' && p.model === 'nuclear');
          let best = null;
          for (const a of gold) {
            for (const b of alu) {
              if (Math.abs(a.theta - b.theta) > 1 || Math.abs(a.E - b.E) > 1e-6 || Math.abs(a.thick - b.thick) > 1e-9) continue;
              if (!(b.rate > 0) || !(a.rate > 0)) continue;
              const ratio = a.rate / b.rate;
              const dev = Math.abs(Math.log(ratio / 36.9));
              if (!best || dev < best.dev) best = { dev, ratio, a, b };
            }
          }
          return {
            done: !!best && best.ratio > 36.9 * 0.5 && best.ratio < 36.9 * 2,
            progress: best ? 0.8 : Math.min(0.6, (gold.length ? 0.3 : 0) + (alu.length ? 0.3 : 0)),
            note: best ? `θ = ${best.a.theta.toFixed(0)}°：金/铝 计数率之比 ${best.ratio.toFixed(1)}（理论 36.9）` : '需要同一角度下金箔与铝箔各一条记录',
          };
        },
      },
      {
        id: 'thomson',
        title: '汤姆孙模型无法解释大角度散射',
        prompt: '把"原子模型"切到汤姆孙，在 θ ≥ 60° 记录一次计数率：应测不到任何粒子（计数率 < 0.05/s）。',
        hint: '汤姆孙模型里正电荷均匀分布在整个原子内，α 粒子穿过时受到的横向冲量极小，最大偏转只有约 0.03°。',
        explain: '汤姆孙模型预言的最大偏转角 θ_max ≈ Z₁Z₂e²/(4πε₀·E·R_a) ≈ 10⁻⁴ rad，比实验观测到的 >90° 散射小 4 个数量级——这直接否定了汤姆孙模型。',
        check: (e) => {
          const pts = e._pts.filter((p) => p.model === 'thomson' && p.theta >= 60);
          const ok = pts.some((p) => p.rate < 0.05);
          const last = pts[pts.length - 1];
          return {
            done: ok,
            progress: pts.length ? (ok ? 1 : 0.5) : 0,
            note: last ? `汤姆孙模型 θ = ${last.theta.toFixed(0)}°：实测计数率 ${last.rate.toFixed(3)} /s` : '请在汤姆孙模型下于 θ ≥ 60° 记录一次',
          };
        },
      },
      {
        id: 'nucleus',
        title: '估算原子核半径的上限',
        prompt: '把探测器转到 θ ≥ 150°，读出"最近距离 r_min"：它必须大于金核半径（约 7 fm），说明原子核的半径小于这个值。',
        hint: 'r_min = (a/2)(1 + √(1 + (2b/a)²))：θ 越大 b 越小、r_min 越小；θ → 180° 时 r_min → a。',
        explain: '5 MeV 的 α 粒子对心碰撞时能逼近到离核中心约 45 fm 处仍未被核力俘获，说明原子核的半径小于 45 fm——比原子半径小 4 个数量级。',
        check: (e) => {
          const th = e.s(S.TH) / DEG;
          const a = e._a();
          const b = P.impactParam(th * DEG, a);
          const rmin = P.closestApproach(b, a);
          const ok = th >= 150 && rmin > 7 && rmin < 60;
          return {
            done: ok,
            progress: th >= 150 ? 0.8 : Math.max(0, (th / 150) * 0.7),
            note: `θ = ${th.toFixed(1)}° · b = ${b.toFixed(1)} fm · r_min = ${rmin.toFixed(1)} fm（金核半径 ≈ 7 fm）`,
          };
        },
      },
    ];
  }

  defineKnowledge() {
    return [
      {
        title: '卢瑟福散射公式',
        html: `α 粒子以瞄准距离 b 入射，在原子核的库仑排斥场中沿双曲线轨道运动，渐近散射角 θ 满足
        <div class="formula">b = <span class="frac"><span>Z₁Z₂e²</span><span>8πε₀E</span></span>·cot<span class="frac"><span>θ</span><span>2</span></span>　⇒　θ = 2·arctan<span class="frac"><span>a</span><span>2b</span></span>，a = <span class="frac"><span>Z₁Z₂e²</span><span>4πε₀E</span></span></div>
        瞄准距离 b 越小，散射角越大；b → 0 时 θ → 180°（正碰反弹）。`,
      },
      {
        title: '微分截面与 1/sin⁴ 规律',
        html: `单位立体角内的散射概率由微分截面给出：
        <div class="formula"><span class="frac"><span>dσ</span><span>dΩ</span></span> = <span class="frac"><span>(Z₁Z₂e²)²</span><span>(16πε₀E)²</span></span>·<span class="frac"><span>1</span><span>sin⁴(θ/2)</span></span></div>
        散射概率随角度按 1/sin⁴(θ/2) 急剧下降：20° 与 60° 的截面相差约 40 倍，而 150° 处的截面只有 10° 处的约 10⁻⁴。`,
      },
      {
        title: '汤姆孙模型',
        html: `汤姆孙认为原子是一个均匀带正电的球，电子嵌在其中。α 粒子穿过时受到的横向冲量很小，偏转角
        <div class="formula">θ ≈ <span class="frac"><span>Z₁Z₂e²</span><span>4πε₀E</span></span>·<span class="frac"><span>b</span><span>R_a²</span></span>　⇒　θ_max ≈ <span class="frac"><span>a</span><span>R_a</span></span> ≈ 10⁻⁴ rad</div>
        即使正碰，最大偏转也只有约 0.03°，完全无法解释实验中观测到的大角度散射。`,
      },
      {
        title: '原子核的发现',
        html: `盖革与马斯顿测得的金箔散射角分布与 1/sin⁴(θ/2) 定量吻合，说明全部正电荷与几乎全部质量都集中在半径约
        <div class="formula">R = 1.2·A<sup>1/3</sup> fm　（金核 ≈ 7 fm，原子半径 ≈ 10<sup>5</sup> fm）</div>
        的极小区域内——原子核由此被发现，原子结构图像从"葡萄干布丁"变成了"行星模型"。`,
      },
      {
        title: '最近距离与核半径上限',
        html: `α 粒子在库仑场中能逼近核中心的最近距离
        <div class="formula">r_min = <span class="frac"><span>a</span><span>2</span></span>·(1 + √(1 + (2b/a)²))</div>
        5 MeV 的 α 粒子对金核正碰时 r_min = a ≈ 45 fm，远大于核半径 7 fm：在这个距离上仍然只有库仑力作用，核力的作用范围由此被限定。`,
      },
    ];
  }

  defineExtensions() {
    return [
      { q: '为什么必须把散射室抽成真空？', a: 'α 粒子在空气中射程只有几厘米，会被空气分子散射和吸收；抽真空后从源到探测器之间只有靶箔发生作用，散射角分布才是干净的单次散射结果。' },
      { q: '为什么用很薄的金箔而不是厚金块？', a: '厚靶里 α 粒子会发生多次散射，角度分布会被展宽，无法与单次散射的 1/sin⁴(θ/2) 比较；金箔可以做到 0.1–1 μm，且金的 Z 大、延展性好。' },
      { q: '散射角能不能超过 90°？', a: '可以。只要瞄准距离 b 小于 a/2，α 粒子就会被反弹回来（θ > 90°）。卢瑟福正是用"大角度散射"否定了汤姆孙模型——汤姆孙模型的最大偏转只有约 0.03°。' },
      { q: '卢瑟福散射在今天有什么用途？', a: '卢瑟福背散射谱（RBS）用高能离子束测量薄膜的厚度与成分；质子诱发 X 射线荧光（PIXE）则用质子束做元素分析，都是卢瑟福散射的现代延伸。' },
      { q: 'α 粒子的轨道为什么是双曲线？', a: '库仑排斥势 V ∝ 1/r 是平方反比力，轨道方程的解是圆锥曲线：能量 E > 0 时离心率 e > 1，轨道为双曲线。这与行星在太阳引力下的椭圆轨道（E < 0）是同一类问题。' },
      { q: '质子-质子散射会偏离卢瑟福公式吗？', a: '会。当两核靠得足够近（几个 fm）时，强相互作用开始起作用，散射截面会明显偏离库仑公式——这正是研究核力的经典方法。' },
    ];
  }

  defineGraphs() {
    return [
      new CustomPlot({
        title: '计数率随散射角（对数坐标，斜率应为 1/sin⁴）',
        height: 210,
        xLabel: 'θ (°)',
        yLabel: 'N (1/s)',
        draw: function (g, w, h, e) {
          const xr = [0, 180];
          const yr = [-2, 5];
          const yTicks = [];
          for (let v = yr[0]; v <= yr[1]; v++) yTicks.push(v);
          const R = this._axes(g, w, h, xr, yr, { xTicks: niceTicks(0, 180, 6), yTicks, logY: true });
          const X = (v) => R.x0 + (R.pw * v) / 180;
          const Y = (v) => R.y0 + R.ph * (1 - (v - yr[0]) / (yr[1] - yr[0]));
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          g.strokeStyle = PALETTE.cyan;
          g.lineWidth = 1.8;
          g.shadowColor = PALETTE.cyan;
          g.shadowBlur = 6;
          g.beginPath();
          for (let d = 5; d <= 175; d += 2) {
            const y = Y(Math.log10(Math.max(1e-3, e.rateTheory(d * DEG))));
            if (d === 5) g.moveTo(X(d), y);
            else g.lineTo(X(d), y);
          }
          g.stroke();
          g.shadowBlur = 0;
          const th = e.s(S.TH) / DEG;
          g.strokeStyle = 'rgba(255,180,84,0.7)';
          g.lineWidth = 1.2;
          g.setLineDash([4, 3]);
          g.beginPath();
          g.moveTo(X(th), R.y0);
          g.lineTo(X(th), R.y0 + R.ph);
          g.stroke();
          g.setLineDash([]);
          g.fillStyle = PALETTE.amber;
          for (const p of e._pts) {
            const y = Y(Math.log10(Math.max(1e-3, p.rate)));
            g.beginPath();
            g.arc(X(p.theta), y, 3.2, 0, Math.PI * 2);
            g.fill();
          }
          g.restore();
        },
      }),
      new CustomPlot({
        title: '散射角 θ 随瞄准距离 b（双曲线轨道）',
        height: 190,
        xLabel: 'b (fm)',
        yLabel: 'θ (°)',
        draw: function (g, w, h, e) {
          const a = e._a();
          const bmax = 6 * a;
          const R = this._axes(g, w, h, [0, bmax], [0, 180], { xTicks: niceTicks(0, bmax, 5), yTicks: niceTicks(0, 180, 4) });
          const X = (v) => R.x0 + (R.pw * v) / bmax;
          const Y = (v) => R.y0 + R.ph * (1 - v / 180);
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          g.strokeStyle = PALETTE.violet;
          g.lineWidth = 1.8;
          g.shadowColor = PALETTE.violet;
          g.shadowBlur = 6;
          g.beginPath();
          for (let i = 0; i <= 120; i++) {
            const b = Math.max(1e-6, (bmax * i) / 120);
            const y = Y(P.scatterAngle(b, a) / DEG);
            if (i === 0) g.moveTo(X((bmax * i) / 120), y);
            else g.lineTo(X((bmax * i) / 120), y);
          }
          g.stroke();
          g.shadowBlur = 0;
          g.strokeStyle = 'rgba(125,255,176,0.6)';
          g.lineWidth = 1.2;
          g.setLineDash([3, 3]);
          g.beginPath();
          g.moveTo(X(a), R.y0);
          g.lineTo(X(a), R.y0 + R.ph);
          g.stroke();
          g.setLineDash([]);
          const th = e.s(S.TH);
          const b = P.impactParam(th, a);
          if (Number.isFinite(b) && b <= bmax) {
            g.fillStyle = PALETTE.amber;
            g.beginPath();
            g.arc(X(b), Y(th / DEG), 3.6, 0, Math.PI * 2);
            g.fill();
          }
          g.restore();
          g.save();
          g.font = '10px Bahnschrift, Consolas, sans-serif';
          g.fillStyle = 'rgba(125,255,176,0.85)';
          g.textAlign = 'left';
          g.textBaseline = 'top';
          g.fillText('a', X(a) + 3, R.y0 + 3);
          g.restore();
        },
      }),
      new LinePlot({
        title: '累计计数（当前靶材与能量）',
        window: 60,
        yLabel: '次',
        xLabel: 't (s)',
        series: [{ label: '累计', color: PALETTE.green, get: (e) => e.state[S.TOT] }],
      }),
      new CustomPlot({
        title: '各 5° 区间的实测计数率（线性坐标）',
        height: 190,
        xLabel: 'θ (°)',
        yLabel: 'N (1/s)',
        draw: function (g, w, h, e) {
          const s = e.state;
          const vals = [];
          let top = 0;
          for (let i = 0; i < NB; i++) {
            const t = s[BIN_T + i];
            const v = t > 0.2 ? s[BIN_C + i] / t : NaN;
            vals.push(v);
            if (Number.isFinite(v) && v > top) top = v;
          }
          top = Math.max(1e-3, top) * 1.15;
          const R = this._axes(g, w, h, [0, 180], [0, top], { xTicks: niceTicks(0, 180, 6), yTicks: niceTicks(0, top, 3) });
          const X = (v) => R.x0 + (R.pw * v) / 180;
          const Y = (v) => R.y0 + R.ph * (1 - v / top);
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          g.fillStyle = 'rgba(111,230,255,0.55)';
          for (let i = 0; i < NB; i++) {
            const v = vals[i];
            if (!Number.isFinite(v)) continue;
            const x0 = X(i * 5);
            const x1 = X(i * 5 + 5);
            g.fillRect(x0 + 0.5, Y(v), x1 - x0 - 1, R.y0 + R.ph - Y(v));
          }
          g.strokeStyle = PALETTE.amber;
          g.lineWidth = 1.4;
          g.beginPath();
          for (let d = 5; d <= 175; d += 2.5) {
            const y = Y(Math.min(top, e.rateTheory(d * DEG)));
            if (d === 5) g.moveTo(X(d), y);
            else g.lineTo(X(d), y);
          }
          g.stroke();
          g.restore();
        },
      }),
    ];
  }

  // ------------------------------------------------------------------ 场景
  build() {
    const { mat } = this.ctx;
    this.allocState(N_STATE);
    const add = (geo, material, cast = true, receive = true, parent = this.root) => {
      const m = new THREE.Mesh(geo, material);
      m.castShadow = cast;
      m.receiveShadow = receive;
      parent.add(m);
      return m;
    };
    // 枪灰色金属：比黑阳极氧化亮一档，能从深色台面上分离出来，又不至于被主光打成纯白
    const gun = mat.darkMetal.clone();
    gun.color.setHex(0x343940);
    gun.roughness = 0.62;
    gun.userData.shared = false;
    const glass = mat.glass.clone();
    glass.userData.shared = false;
    glass.opacity = 0.06;
    glass.envMapIntensity = 0.5;
    glass.side = THREE.FrontSide;

    // —— 底盘 + 刻度盘 ——
    add(new THREE.CylinderGeometry(BASE_R, BASE_R * 1.03, BASE_T, 72), mat.darkMetal).position.set(0, BASE_T / 2, 0);
    const dialTex = drawnTexture(drawDial, { w: 1024, h: 1024 });
    const dialMat = new THREE.MeshStandardMaterial({ map: dialTex, roughness: 0.62, metalness: 0.15, emissive: 0xffffff, emissiveMap: dialTex, emissiveIntensity: 0.3 });
    dialMat.userData.shared = false;
    add(new THREE.CircleGeometry(BASE_R - 0.004, 72).rotateX(-Math.PI / 2), dialMat, false, true).position.set(0, BASE_T + 0.0006, 0);

    // —— 剖开的玻璃罩（只保留背侧，露出内部）——
    const wall = add(new THREE.CylinderGeometry(BASE_R + 0.014, BASE_R + 0.014, 0.2, 56, 1, true, 150 * DEG, 180 * DEG), glass, false, false);
    wall.position.set(0, BASE_T + 0.1, 0);
    for (const yy of [BASE_T + 0.005, BASE_T + 0.2]) {
      const band = add(new THREE.CylinderGeometry(BASE_R + 0.016, BASE_R + 0.016, 0.008, 56, 1, true, 150 * DEG, 180 * DEG), mat.darkMetal, false, false);
      band.position.set(0, yy, 0);
    }

    // —— α 源 + 准直管 ——
    add(new THREE.BoxGeometry(0.07, 0.06, 0.06), gun).position.set(SRC_X, Y0, 0);
    add(new THREE.CylinderGeometry(0.013, 0.013, 0.03, 20).rotateZ(Math.PI / 2), mat.brass).position.set(SRC_X + 0.045, Y0, 0);
    add(new THREE.CylinderGeometry(0.008, 0.008, COL_X1 - COL_X0, 20).rotateZ(Math.PI / 2), gun).position.set((COL_X0 + COL_X1) / 2, Y0, 0);
    add(new THREE.CylinderGeometry(0.013, 0.013, 0.006, 20).rotateZ(Math.PI / 2), mat.brass).position.set(COL_X1 - 0.003, Y0, 0);
    add(new THREE.CylinderGeometry(0.007, 0.007, Y0 - 0.03 - BASE_T, 16), mat.steel).position.set(SRC_X, BASE_T + (Y0 - 0.03 - BASE_T) / 2, 0);
    // 入射束
    this.beamMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffe2a8).multiplyScalar(1.2), transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false });
    this.beamMat.userData.shared = false;
    this.beam = add(new THREE.CylinderGeometry(0.0022, 0.0022, -COL_X1 - 0.004, 10).rotateZ(Math.PI / 2), this.beamMat, false, false);
    this.beam.position.set((COL_X1 - 0.004) / 2, Y0, 0);

    // —— 靶箔 ——
    add(new THREE.TorusGeometry(0.024, 0.0022, 10, 36).rotateY(Math.PI / 2), mat.brass).position.set(0, Y0, 0);
    this.foilMat = new THREE.MeshStandardMaterial({ color: 0xffd47c, metalness: 1, roughness: 0.32, emissive: 0x4a3208, emissiveIntensity: 0.6, side: THREE.DoubleSide });
    this.foilMat.userData.shared = false;
    add(new THREE.CircleGeometry(0.0235, 32).rotateY(Math.PI / 2), this.foilMat, false, false).position.set(0, Y0, 0);
    add(new THREE.CylinderGeometry(0.004, 0.004, Y0 - 0.026 - BASE_T, 12), mat.steel).position.set(0, BASE_T + (Y0 - 0.026 - BASE_T) / 2, 0);

    // —— 探测器转臂 ——
    this.arm = new THREE.Group();
    this.root.add(this.arm);
    const armLen = DET_R - 0.05;
    add(new THREE.BoxGeometry(armLen, 0.008, 0.014), mat.steel, true, true, this.arm).position.set(0.03 + armLen / 2, Y0 - 0.045, 0);
    add(new THREE.CylinderGeometry(0.006, 0.006, Y0 - 0.045 - BASE_T, 16), mat.steel, true, true, this.arm).position.set(DET_R - 0.01, BASE_T + (Y0 - 0.045 - BASE_T) / 2, 0);
    add(new THREE.BoxGeometry(0.05, 0.044, 0.044), gun, true, true, this.arm).position.set(DET_R + 0.012, Y0, 0);
    this.screenMat = new THREE.MeshStandardMaterial({ color: 0x0a1a14, roughness: 0.6, metalness: 0.1, emissive: 0x35ff9c, emissiveIntensity: 0.4 });
    this.screenMat.userData.shared = false;
    add(new THREE.CircleGeometry(0.017, 28).rotateY(-Math.PI / 2), this.screenMat, false, false, this.arm).position.set(DET_R - 0.0135, Y0, 0);
    add(new THREE.CylinderGeometry(0.009, 0.011, 0.07, 20).rotateZ(Math.PI / 2), gun, true, true, this.arm).position.set(DET_R + 0.07, Y0, 0);
    // 散射束（箔 → 探测器），亮度随计数率变化
    this.pathMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffc46a).multiplyScalar(1.2), transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false });
    this.pathMat.userData.shared = false;
    const pathLen = DET_R - 0.016;
    this.path = add(new THREE.CylinderGeometry(0.0016, 0.0016, pathLen, 10).rotateZ(Math.PI / 2), this.pathMat, false, false, this.arm);
    this.path.position.set(pathLen / 2 + 0.002, Y0, 0);
    // 指针
    add(new THREE.BoxGeometry(0.06, 0.003, 0.004), mat.glowAmber, false, false, this.arm).position.set(BASE_R - 0.055, BASE_T + 0.004, 0);
    // 闪烁点
    this.flashMeshes = [];
    for (let i = 0; i < 6; i++) {
      const m = new THREE.MeshBasicMaterial({ color: new THREE.Color(0x9dffc0).multiplyScalar(1.4), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
      m.userData.shared = false;
      const f = add(new THREE.CircleGeometry(0.0045, 12).rotateY(-Math.PI / 2), m, false, false, this.arm);
      f.position.set(DET_R - 0.0145, Y0, 0);
      f.visible = false;
      this.flashMeshes.push(f);
    }

    // —— 显微视图面板 ——
    const pg = new THREE.Group();
    pg.position.set(PANEL_POS[0], PANEL_POS[1], PANEL_POS[2]);
    pg.rotation.set(-0.06, PANEL_ROT, 0);
    this.root.add(pg);
    add(new THREE.BoxGeometry(PANEL_W + 0.024, PANEL_H + 0.024, 0.01), mat.darkMetal, true, true, pg);
    this.scrMicro = makeScreen(640, 416, PANEL_W, PANEL_H, 1.25);
    this.scrMicro.mesh.position.set(0, 0, 0.0055);
    pg.add(this.scrMicro.mesh);
    const postH = PANEL_POS[1] - PANEL_H / 2 - 0.012;
    for (const sx of [-1, 1]) {
      const lx = sx * (PANEL_W / 2 - 0.03);
      const px = PANEL_POS[0] + lx * Math.cos(PANEL_ROT);
      const pz = PANEL_POS[2] - lx * Math.sin(PANEL_ROT) - 0.008;
      add(new THREE.CylinderGeometry(0.006, 0.006, postH, 14), mat.steel).position.set(px, postH / 2, pz);
      add(new THREE.CylinderGeometry(0.022, 0.026, 0.008, 20), mat.darkMetal).position.set(px, 0.004, pz);
    }

    // —— 计数器 ——
    const bx = BOX_POS[0];
    const bz = BOX_POS[2];
    add(new THREE.BoxGeometry(0.12, 0.065, 0.085), mat.darkMetal).position.set(bx, 0.0325, bz);
    const face = new THREE.Group();
    face.position.set(bx, 0.04, bz + 0.043);
    face.rotation.x = -0.22;
    this.root.add(face);
    this.scrBox = makeScreen(320, 144, 0.1, 0.045, 1.25);
    face.add(this.scrBox.mesh);
    this.root.add(
      tubeCable(
        [
          [0.3, BASE_T, 0.1],
          [0.35, 0.012, 0.06],
          [bx - 0.05, 0.02, bz],
        ],
        0.0035,
        mat.rubber,
        { segments: 48, radial: 8 }
      )
    );

    // —— 空间标签 ——
    const L2 = this.ctx.labels;
    const world = (x, y, z) => _w.set(x, y + LAB.benchY, z);
    this.labSrc = L2.add({ text: () => `α 源 · Φ = ${this.params.flux.toFixed(1)}×10⁸/s`, position: () => world(SRC_X, Y0 + 0.075, 0), color: 'amber', offset: [0, -4] });
    this.labFoil = L2.add({
      text: () => {
        const t = this._target();
        return `${t.name}箔 Z = ${t.Z} · t = ${this.params.thick.toFixed(2)} μm`;
      },
      position: () => world(0, Y0 + 0.062, 0),
      color: 'cyan',
      offset: [0, -4],
    });
    this.labDet = L2.add({
      text: () => `探测器 θ = ${(this.s(S.TH) / DEG).toFixed(1)}°`,
      position: () => {
        const th = this.s(S.TH);
        return world(Math.cos(th) * (DET_R + 0.03), Y0 + 0.06, -Math.sin(th) * (DET_R + 0.03));
      },
      color: 'green',
      offset: [0, -4],
    });
    this.labMicro = L2.add({ text: () => '显微视图 · 原子核附近', position: () => world(PANEL_POS[0], PANEL_POS[1] + PANEL_H / 2 + 0.03, PANEL_POS[2]), color: 'white', cls: 'plain', offset: [0, -2] });
    this._labels.push(this.labSrc, this.labFoil, this.labDet, this.labMicro);

    // —— 拖拽探测器转臂改变散射角 ——
    this.ctx.drag.add(this.arm, {
      plane: () => this._dragPlane.setFromNormalAndCoplanarPoint(_v.set(0, 1, 0), _w.set(0, Y0 + LAB.benchY, 0)),
      onStart: () => {
        this._wasPaused = this.ctx.app.sim.paused;
        this.ctx.app.sim.paused = true;
      },
      onDrag: (pt) => {
        let th = Math.atan2(-pt.z, pt.x) / DEG;
        if (th < 0) th += 360;
        th = Math.min(175, Math.max(5, th));
        this.setParam('theta', Math.round(th * 2) / 2);
      },
      onEnd: () => {
        this.ctx.app.sim.paused = this._wasPaused;
        this.ctx.app.ui.syncTransport();
      },
    });
  }

  // ------------------------------------------------------------------ 物理
  _target() {
    return P.TARGETS.find((t) => t.key === this.params.target) || P.TARGETS[0];
  }

  _proj() {
    return P.PROJECTILES.find((p) => p.key === this.params.proj) || P.PROJECTILES[0];
  }

  /** 特征长度 a（fm） */
  _a() {
    return P.charLength(this._proj().z, this._target().Z, this.params.E);
  }

  /** 理论计数率（1/s）：Φ·n·t·(dσ/dΩ)·ΔΩ */
  rateTheory(th) {
    const q = this.params;
    const a = this._a();
    if (q.model === 'thomson') {
      // 汤姆孙模型：最大偏转角 θ_max ≈ a/Ra，探测器角超过它就测不到粒子
      const thMax = P.thomsonMaxAngle(a) * 2;
      if (th > thMax) return 0;
    }
    const ds = P.dsigma(th, a) * 1e-30; // fm² → m²
    const n = P.numberDensity(this._target());
    return q.flux * 1e8 * n * (q.thick * 1e-6) * ds * DET_SOLID;
  }

  measuredRate() {
    const s = this.state;
    return s[S.T] > 0.3 ? s[S.CNT] / s[S.T] : NaN;
  }

  _initState() {
    const s = this.state;
    s.fill(0);
    s[S.RNG] = 0x2f6e2b1;
    s[S.TH] = this.params.theta * DEG;
    s[S.THREF] = s[S.TH];
  }

  _afterReset() {
    this._pts = [];
    this._flashes = [];
    this._pathKey = '';
  }

  _afterRestore() {
    this._flashes = [];
  }

  onSeek() {
    this._flashes = [];
  }

  _step(h) {
    const s = this.state;
    // 自动扫描：直接改参数（UI 滑块在 sync 里同步）
    if (s[S.SCAN] === 1) {
      const th = this.params.theta + SCAN_RATE * h;
      if (th >= 175) {
        this.params.theta = 175;
        s[S.SCAN] = 0;
        this.ctx.ui?.onParamChanged?.('theta', 175);
        this.ctx.ui?.toast?.('扫描完成：各 5° 区间的计数率已记入直方图', 'good', 2600);
      } else this.params.theta = th;
    }
    // 探测器转臂一阶跟随
    const thT = this.params.theta * DEG;
    s[S.TH] += (thT - s[S.TH]) * (1 - Math.exp(-h / 0.1));
    // 转角变化超过 0.05° 就重新开始当前角度的计数
    if (Math.abs(s[S.TH] - s[S.THREF]) > 0.05 * DEG) {
      s[S.THREF] = s[S.TH];
      s[S.CNT] = 0;
      s[S.T] = 0;
    }
    // 泊松计数
    const lam = this.rateTheory(s[S.TH]) * h;
    let n = Math.floor(lam);
    if (rnd(s, S.RNG) < lam - n) n++;
    s[S.CNT] += n;
    s[S.TOT] += n;
    s[S.T] += h;
    s[S.TIME] += h;
    if (n > 0) {
      // 探测器（闪烁计数器）每记录一个 α 粒子"嗒"一声；计数率高时限频并降低音量
      const rate = this.rateTheory(s[S.TH]);
      this.ctx.audio?.click?.({ gain: rate > 80 ? 0.1 : rate > 25 ? 0.2 : 0.32, freq: 3200 + Math.random() * 600, key: 'rutherford', gap: rate > 80 ? 110 : rate > 25 ? 60 : 30 });
    }
    const b = Math.min(NB - 1, Math.max(0, Math.floor(s[S.TH] / DEG / 5)));
    s[BIN_C + b] += n;
    s[BIN_T + b] += h;
    // 闪烁点（计数率高时只保留少量，避免刷屏）
    if (n > 0 && this._flashes.length < 6 && this.rateTheory(s[S.TH]) < 40 && rnd(s, S.RNG) < 0.6) {
      const r = 0.012 * Math.sqrt(rnd(s, S.RNG));
      const a = rnd(s, S.RNG) * Math.PI * 2;
      this._flashes.push({ age: 0, u: r * Math.cos(a), v: r * Math.sin(a) });
    }
  }

  record() {
    const s = this.state;
    if (s[S.T] < 1) {
      this.ctx.ui?.toast?.('计数时间不足 1 秒，请稍候再记录', 'info', 2200);
      return;
    }
    const th = s[S.THREF] / DEG;
    const rate = s[S.CNT] / s[S.T];
    const theory = this.rateTheory(s[S.THREF]);
    this._pts.push({ theta: th, rate, theory, counts: s[S.CNT], time: s[S.T], target: this.params.target, model: this.params.model, E: this.params.E, thick: this.params.thick });
    if (this._pts.length > 60) this._pts.shift();
    this.ctx.ui?.toast?.(`已记录 θ = ${th.toFixed(1)}°：实测 ${fmtRate(rate)} /s，理论 ${fmtRate(theory)} /s`, 'good', 2600);
  }

  toggleScan() {
    const s = this.state;
    if (s[S.SCAN] === 1) {
      s[S.SCAN] = 0;
      this.ctx.ui?.toast?.('扫描已停止', 'info', 1800);
      return;
    }
    for (let i = 0; i < NB; i++) {
      s[BIN_C + i] = 0;
      s[BIN_T + i] = 0;
    }
    this.params.theta = 5;
    s[S.SCAN] = 1;
    this.ctx.ui?.onParamChanged?.('theta', 5);
    this.ctx.ui?.toast?.('开始扫描：探测器从 5° 匀速转到 175°', 'info', 2400);
  }

  clearData() {
    const s = this.state;
    this._pts = [];
    for (let i = 0; i < NB; i++) {
      s[BIN_C + i] = 0;
      s[BIN_T + i] = 0;
    }
    s[S.TOT] = 0;
    s[S.CNT] = 0;
    s[S.T] = 0;
    this.ctx.ui?.toast?.('测量数据已清空', 'info', 1800);
  }

  // ------------------------------------------------------------------ 画面同步
  sync(alpha = 1, realDt = 1 / 60) {
    const s = this.state;
    const th = this.s(S.TH, alpha);
    const rate = this.rateTheory(th);
    this.arm.rotation.y = th;
    this.foilMat.color.setHex(this._target().color);
    // 散射束亮度随计数率（对数）变化
    this.pathMat.opacity = Math.min(0.62, 0.07 + 0.1 * Math.log10(1 + rate));
    this.path.visible = this.show.vectors;
    this.beam.visible = this.show.vectors;
    this.screenMat.emissiveIntensity = 0.35 + 1.1 * (1 - Math.exp(-rate / 25));
    // 闪烁点
    for (let i = this._flashes.length - 1; i >= 0; i--) {
      this._flashes[i].age += realDt;
      if (this._flashes[i].age > 0.4) this._flashes.splice(i, 1);
    }
    for (let i = 0; i < this.flashMeshes.length; i++) {
      const m = this.flashMeshes[i];
      const f = this._flashes[i];
      if (f && this.show.trails) {
        m.visible = true;
        m.position.set(DET_R - 0.0145, Y0 + f.v, f.u);
        m.material.opacity = Math.max(0, 1 - f.age / 0.4);
      } else m.visible = false;
    }
    // 面板重绘（限频）
    this._scrAcc += realDt;
    if (this._scrAcc > 1 / 30) {
      this._scrAcc = 0;
      this._paintMicro(this.scrMicro.g, this.scrMicro.w, this.scrMicro.h, this.time, th);
      this.scrMicro.tex.needsUpdate = true;
      this._paintCounter(this.scrBox.g, this.scrBox.w, this.scrBox.h);
      this.scrBox.tex.needsUpdate = true;
    }
    // 扫描时同步参数滑块
    if (s[S.SCAN] === 1) {
      this._uiAcc += realDt;
      if (this._uiAcc > 0.1) {
        this._uiAcc = 0;
        this.ctx.ui?.onParamChanged?.('theta', this.params.theta);
      }
    }
    const lab = this.show.labels;
    for (const l of this._labels) l.setVisible(lab);
  }

  onShowChange(key, v) {
    if (key === 'labels') for (const l of this._labels) l.setVisible(v);
  }

  /** 显微视图里的轨道（按当前模型缓存） */
  _buildPaths(w) {
    const q = this.params;
    const tgt = this._target();
    const prj = this._proj();
    const key = `${q.model}|${prj.z}|${tgt.Z}|${q.E}|${w}`;
    if (key === this._pathKey) return;
    this._pathKey = key;
    const a = P.charLength(prj.z, tgt.Z, q.E);
    const paths = [];
    if (q.model === 'thomson') {
      const Ra = P.R_ATOM_FM;
      const scale = (w * 0.36) / Ra; // 原子半径占画布宽度的 36%
      const R = w / 2 / scale;
      const N = 48;
      for (const f of [-0.92, -0.74, -0.56, -0.38, -0.2, 0.2, 0.38, 0.56, 0.74, 0.92]) {
        const b = f * Ra;
        const th = P.thomsonAngle(b, a, Ra) * (f >= 0 ? 1 : -1);
        const pts = [];
        for (let i = 0; i < N; i++) {
          const u = i / (N - 1);
          if (u < 0.5) pts.push(-R + 2 * R * u, b);
          else {
            const d = (u - 0.5) * 2 * R;
            pts.push(d * Math.cos(th), b + d * Math.sin(th));
          }
        }
        paths.push({ pts, scale, theta: Math.abs(th) });
      }
    } else {
      const scale = 30 / a; // a → 30 px
      const R = w / 2 / scale;
      const M = 160;
      const N = 64;
      for (const f of [0.25, 0.5, 0.8, 1.2, 1.8, 2.6, 3.6, 5.0]) {
        for (const sg of [1, -1]) {
          const o = P.orbitSetup(f * a * sg, a);
          const uMax = P.orbitU(R, o);
          const raw = [];
          for (let i = 0; i <= M; i++) {
            const u = -uMax + (2 * uMax * i) / M;
            const r = P.orbitR(Math.abs(u), o);
            const psi = o.psiP + o.sgn * u;
            raw.push(r * Math.cos(psi), r * Math.sin(psi));
          }
          // 按弧长重采样，使粒子在画布上匀速运动
          const cum = [0];
          for (let i = 1; i <= M; i++) cum.push(cum[i - 1] + Math.hypot(raw[i * 2] - raw[i * 2 - 2], raw[i * 2 + 1] - raw[i * 2 - 1]));
          const total = cum[M];
          const pts = [];
          let j = 0;
          for (let i = 0; i < N; i++) {
            const d = (total * i) / (N - 1);
            while (j < M - 1 && cum[j + 1] < d) j++;
            const k = cum[j + 1] > cum[j] ? (d - cum[j]) / (cum[j + 1] - cum[j]) : 0;
            pts.push(raw[j * 2] + (raw[j * 2 + 2] - raw[j * 2]) * k, raw[j * 2 + 1] + (raw[j * 2 + 3] - raw[j * 2 + 1]) * k);
          }
          paths.push({ pts, scale, theta: o.theta });
        }
      }
    }
    this._paths = paths;
  }

  _paintMicro(g, w, h, t, th) {
    const q = this.params;
    const nuclear = q.model === 'nuclear';
    const cx = w / 2;
    const cy = h / 2;
    const Rpx = w / 2;
    this._buildPaths(w);
    g.fillStyle = '#02060a';
    g.fillRect(0, 0, w, h);
    g.save();
    // 入射方向
    g.strokeStyle = 'rgba(242,251,255,0.35)';
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(14, cy);
    g.lineTo(64, cy);
    g.stroke();
    g.fillStyle = 'rgba(242,251,255,0.5)';
    g.beginPath();
    g.moveTo(66, cy);
    g.lineTo(56, cy - 4.5);
    g.lineTo(56, cy + 4.5);
    g.closePath();
    g.fill();
    g.font = '600 15px Bahnschrift, "Microsoft YaHei UI", sans-serif';
    g.fillStyle = 'rgba(205,236,255,0.75)';
    g.textAlign = 'left';
    g.textBaseline = 'bottom';
    g.fillText('入射 α', 14, cy - 6);
    // 轨迹
    for (const p of this._paths) {
      const hue = 200 - Math.min(180, p.theta / DEG) * 1.1;
      g.strokeStyle = `hsla(${hue},90%,65%,0.5)`;
      g.lineWidth = 1.3;
      g.beginPath();
      for (let k = 0; k < p.pts.length; k += 2) {
        const x = cx + p.pts[k] * p.scale;
        const y = cy - p.pts[k + 1] * p.scale;
        if (k === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.stroke();
    }
    // 运动中的粒子
    for (let i = 0; i < this._paths.length; i++) {
      const p = this._paths[i];
      const n = p.pts.length / 2;
      const ph = (t * 0.22 + i * 0.173) % 1;
      const k = Math.min(n - 1, Math.floor(ph * n));
      const hue = 200 - Math.min(180, p.theta / DEG) * 1.1;
      g.fillStyle = '#fff';
      g.shadowColor = `hsl(${hue},90%,65%)`;
      g.shadowBlur = 8;
      g.beginPath();
      g.arc(cx + p.pts[k * 2] * p.scale, cy - p.pts[k * 2 + 1] * p.scale, 2.6, 0, Math.PI * 2);
      g.fill();
      g.shadowBlur = 0;
    }
    // 原子核 / 汤姆孙原子
    if (nuclear) {
      const grd = g.createRadialGradient(cx, cy, 0, cx, cy, 16);
      grd.addColorStop(0, 'rgba(255,212,124,0.95)');
      grd.addColorStop(0.35, 'rgba(255,212,124,0.35)');
      grd.addColorStop(1, 'rgba(255,212,124,0)');
      g.fillStyle = grd;
      g.beginPath();
      g.arc(cx, cy, 16, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#ffe9b0';
      g.beginPath();
      g.arc(cx, cy, 3.2, 0, Math.PI * 2);
      g.fill();
    } else if (this._paths.length) {
      const Ra = this._paths[0].scale * P.R_ATOM_FM;
      g.fillStyle = 'rgba(255,180,84,0.06)';
      g.strokeStyle = 'rgba(255,180,84,0.5)';
      g.lineWidth = 1.5;
      g.beginPath();
      g.arc(cx, cy, Ra, 0, Math.PI * 2);
      g.fill();
      g.stroke();
      g.fillStyle = 'rgba(255,180,84,0.32)';
      for (let i = -3; i <= 3; i++) {
        for (let j = -3; j <= 3; j++) {
          const x = i * Ra * 0.28;
          const y = j * Ra * 0.28;
          if (x * x + y * y > Ra * Ra * 0.92) continue;
          g.fillRect(cx + x - 1.5, cy + y - 1.5, 3, 3);
        }
      }
      g.fillStyle = 'rgba(255,220,170,0.85)';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText('+', cx, cy);
    }
    // 探测器方向（张角放大示意）
    const half = 3 * DEG;
    g.fillStyle = nuclear ? 'rgba(255,180,84,0.16)' : 'rgba(255,180,84,0.05)';
    g.beginPath();
    g.moveTo(cx, cy);
    g.arc(cx, cy, Rpx * 1.05, -(th + half), -(th - half), false);
    g.closePath();
    g.fill();
    g.strokeStyle = nuclear ? 'rgba(255,180,84,0.8)' : 'rgba(255,180,84,0.3)';
    g.lineWidth = 1.4;
    for (const sg of [-1, 1]) {
      const a = th + sg * half;
      g.beginPath();
      g.moveTo(cx, cy);
      g.lineTo(cx + Math.cos(a) * Rpx * 1.05, cy - Math.sin(a) * Rpx * 1.05);
      g.stroke();
    }
    g.fillStyle = 'rgba(255,196,110,0.95)';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(nuclear ? '探测器' : '无粒子到达', cx + Math.cos(th) * (Rpx - 40), cy - Math.sin(th) * (Rpx - 40));
    // 角标
    g.textAlign = 'left';
    g.textBaseline = 'top';
    g.fillStyle = 'rgba(205,236,255,0.7)';
    g.fillText(nuclear ? '原子核附近（示意放大）' : '汤姆孙模型：正电荷均匀分布于整个原子', 12, 10);
    g.textAlign = 'right';
    g.textBaseline = 'bottom';
    g.fillText(nuclear ? `a = ${this._a().toFixed(1)} fm` : `最大偏转 ≈ ${(P.thomsonMaxAngle(this._a()) / DEG).toFixed(3)}°`, w - 12, h - 10);
    g.restore();
  }

  _paintCounter(g, w, h) {
    g.fillStyle = '#02060a';
    g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(111,230,255,0.3)';
    g.lineWidth = 2;
    g.strokeRect(3, 3, w - 6, h - 6);
    g.textBaseline = 'top';
    g.textAlign = 'left';
    g.font = '600 15px Bahnschrift, "Microsoft YaHei UI", sans-serif';
    g.fillStyle = 'rgba(190,225,245,0.8)';
    g.fillText('计数率', 12, 12);
    g.fillText('累计', 12, 74);
    g.textAlign = 'right';
    g.font = '700 28px Bahnschrift, Consolas, sans-serif';
    g.fillStyle = '#7dffb0';
    g.fillText(`${fmtRate(this.measuredRate())} /s`, w - 12, 26);
    g.fillStyle = '#6fe6ff';
    g.fillText(String(Math.round(this.state[S.TOT])), w - 12, 88);
  }

  // ------------------------------------------------------------------ 读数
  readouts() {
    const s = this.state;
    const tgt = this._target();
    const a = this._a();
    const th = this.s(S.TH);
    const b = P.impactParam(th, a);
    const list = [
      { label: '散射角 θ', value: (th / DEG).toFixed(1), unit: '°', tone: 'a' },
      { label: '瞄准距离 b', value: Number.isFinite(b) ? b.toFixed(1) : '—', unit: 'fm' },
      { label: '特征长度 a', value: a.toFixed(1), unit: 'fm', tone: 'b' },
      { label: '最近距离 r_min', value: P.closestApproach(b, a).toFixed(1), unit: 'fm' },
      { label: '微分截面 dσ/dΩ', value: sci(P.dsigma(th, a) * 1e-30, 2), unit: 'm²/sr' },
      { label: '理论计数率', value: fmtRate(this.rateTheory(th)), unit: '1/s' },
      { label: '实测计数率', value: fmtRate(this.measuredRate()), unit: '1/s', tone: 'good' },
      { label: '当前计数 / 计数时间', value: `${Math.round(s[S.CNT])} 次 / ${s[S.T].toFixed(1)} s`, unit: '' },
      { label: '累计计数', value: String(Math.round(s[S.TOT])), unit: '次' },
      { label: '靶核 Z / 质量数', value: `${tgt.Z} / ${tgt.A.toFixed(0)}`, unit: '' },
      { label: '探测器立体角 ΔΩ', value: sci(DET_SOLID, 2), unit: 'sr' },
      { label: '汤姆孙最大偏转角', value: (P.thomsonMaxAngle(a) / DEG).toExponential(2), unit: '°' },
    ];
    if (this._pts.length) {
      const p = this._pts[this._pts.length - 1];
      list.push({ label: `最近记录 θ = ${p.theta.toFixed(0)}°`, value: fmtRate(p.rate), unit: '1/s', tone: 'good' });
    }
    return list;
  }

  series() {
    const s = this.state;
    return {
      theta_deg: s[S.TH] / DEG,
      rate_theory: this.rateTheory(s[S.TH]),
      rate_measured: this.measuredRate(),
      counts: s[S.CNT],
      total: s[S.TOT],
      a_fm: this._a(),
    };
  }
}

export function create(ctx) {
  return new RutherfordExperiment(ctx);
}
