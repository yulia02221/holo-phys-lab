// ============================================================================
// 实验 · 威尔逊云室
// 传统教具难以呈现：过饱和蒸气中单个带电粒子的径迹——α 粒子粗而短的射程、
// β 粒子在磁场中的弯曲、正负电子的相反偏转，以及宇宙线 μ 子的贯穿径迹
//   · 物理内核：src/experiments/cloudchamber/physics.js
//   · 画面：黑色金属底座 + 玻璃箱体 + 酒精毡环 + 干冰冷却槽 + 侧面照明灯带，
//           上下两只亥姆霍兹线圈提供竖直均匀磁场，可拖拽的放射源托架
//   · 径迹：实例化雾滴（加色混合），沿粒子路径按电离密度产生，随时间扩散变粗并蒸发
// ============================================================================
import * as THREE from 'three';
import { Experiment, sci, DEG } from '../../core/experiment.js';
import { LinePlot, CustomPlot, PALETTE, niceTicks } from '../../core/plotting.js';
import { VectorArrow, Trail } from '../../core/interact.js';
import { drawnTexture } from '../../core/textures.js';
import { LAB } from '../../core/environment.js';
import { tubeCable } from '../../core/props.js';
import * as P from './physics.js';

export const meta = {
  id: 'cloudchamber',
  name: '威尔逊云室',
  en: 'WILSON CLOUD CHAMBER',
  tagline: '过饱和蒸气中的粒子径迹：α 粒子的射程与 β 粒子的磁偏转',
};

// —— 器材尺寸（米；root 局部坐标，y = 0 为实验台面）——
const BASE_T = 0.02; // 底板厚度
const CH_R = 0.125; // 腔体内半径
const CH_H = 0.1; // 腔体高度
const CH_Y0 = 0.165; // 腔体底面（冷板顶面）
const CH_Y1 = CH_Y0 + CH_H; // 腔体顶面（玻璃观察窗）
const SLAB_Y = CH_Y0 + CH_H / 2; // 灵敏层（径迹所在高度）
const COIL_R = 0.275; // 亥姆霍兹线圈半径
const COIL_T = 0.014; // 线圈截面半径
const COIL_YB = SLAB_Y - COIL_R / 2; // 下线圈高度（间距 = 半径，满足亥姆霍兹条件）
const COIL_YT = SLAB_Y + COIL_R / 2; // 上线圈高度
const POST_R = 0.305; // 线圈支架半径
const CAR_X = 0.158; // 源托架滑块所在半径
const PS_X = 0.36; // 励磁电源位置
const PS_Z = 0.2;
const LAMP_X = -0.36; // 照明电源位置
const LAMP_Z = 0.2;
const COOL_X = -0.34; // 干冰冷却槽位置
const COOL_Z = -0.19;

// —— 仿真规模 ——
const MAXP = 14; // 同时在飞的粒子上限
const MAXD = 1500; // 雾滴上限
const V_VIS = 1.2; // 粒子推进的示意速度 (m/s)：真实速度被放慢约 10⁷ 倍以便观察
const DROPLET_R = 2.4e-3; // 雾滴基准半径 (m)
const A_REF = 4; // 雾滴密度不随活度稀释的参考活度 (1/s)
const FIT_EVERY = 2e-3; // 曲率拟合采样间隔 (m)
const MAX_PATH = 1.6; // 单条径迹的路程上限 (m)

// —— 状态量索引（Float64Array）——
const I_ACC = 0; // 发射累加器
const I_SEED = 1; // 随机数种子
const I_COUNT = 2; // 累计径迹数
const I_ALIVE = 3; // 在飞粒子数
const I_DROPS = 4; // 存活雾滴数
const I_RATE = 5; // 径迹计数率（平滑，1/s）
const I_ION = 6; // 累计离子对
const I_IONR = 7; // 电离率（平滑，对/s）
const I_LASTKIND = 8; // 最近完成径迹的粒子种类
const I_LASTW = 9; // 最近完成径迹的宽度 (m)
const I_LASTR = 10; // 最近完成径迹的曲率半径（带符号，m）
const I_LASTP = 11; // 最近完成径迹的实测动量 (kg·m/s)
const I_LASTE0 = 12; // 最近完成径迹的初始能量 (MeV)
const I_LASTE = 13; // 最近完成径迹的剩余能量 (MeV)
const I_LASTS = 14; // 最近完成径迹的射程（路程，m）
const I_DROPIDX = 15; // 雾滴环形缓冲写指针
const I_CN = 16; // 最近完成径迹的曲线采样数
const I_CKIND = 17; // 最近完成径迹的种类
const HDR = 18;
const CBASE = HDR; // 最近完成径迹的 (s, E) 采样
const PBASE = CBASE + P.NCURVE * 2; // 粒子状态区
const DBASE = PBASE + MAXP * P.PSTRIDE; // 雾滴状态区
const N_STATE = DBASE + MAXD * P.DSTRIDE;

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();

// 雾滴颜色：白色 / 淡蓝（β⁺ 用极淡的品红以便与 β⁻ 区分）
const DROP_COL = [new THREE.Color(0xf2f8ff), new THREE.Color(0x9fd8ff), new THREE.Color(0xffc8e4), new THREE.Color(0x8fd0ff)];
const DROP_CSS = ['#f2f8ff', '#9fd8ff', '#ffc8e4', '#8fd0ff'];

/** 线圈绕组贴图：沿环向的铜线 */
function drawCoil(g, w, h) {
  g.fillStyle = '#5a2f18';
  g.fillRect(0, 0, w, h);
  const n = 8;
  for (let i = 0; i < n; i++) {
    const x = (i / n) * w;
    const grd = g.createLinearGradient(x, 0, x + w / n, 0);
    grd.addColorStop(0, '#3d2010');
    grd.addColorStop(0.4, '#e89a6c');
    grd.addColorStop(0.62, '#cf7a48');
    grd.addColorStop(1, '#3d2010');
    g.fillStyle = grd;
    g.fillRect(x, 0, w / n + 1, h);
  }
}

/** 励磁电源面板 */
function drawPanel(g, w, h) {
  g.fillStyle = '#0b1117';
  g.fillRect(0, 0, w, h);
  g.strokeStyle = 'rgba(120,220,255,0.3)';
  g.lineWidth = 3;
  g.strokeRect(5, 5, w - 10, h - 10);
  g.fillStyle = '#04090d';
  g.fillRect(w * 0.06, h * 0.2, w * 0.4, h * 0.5);
  g.strokeStyle = 'rgba(111,230,255,0.55)';
  g.lineWidth = 2;
  g.strokeRect(w * 0.06, h * 0.2, w * 0.4, h * 0.5);
  g.fillStyle = 'rgba(207,230,242,0.72)';
  g.font = `600 ${Math.round(h * 0.14)}px Bahnschrift, "Microsoft YaHei UI", sans-serif`;
  g.textAlign = 'left';
  g.textBaseline = 'alphabetic';
  g.fillText('B / T', w * 0.07, h * 0.9);
  const cx = w * 0.74;
  const cy = h * 0.58;
  const R = h * 0.4;
  g.strokeStyle = '#cfe6f2';
  for (let i = 0; i <= 30; i++) {
    const a = ((-150 + i * 10) * Math.PI) / 180;
    const major = i % 5 === 0;
    g.lineWidth = major ? 3 : 1.5;
    g.beginPath();
    g.moveTo(cx + R * 0.78 * Math.sin(a), cy - R * 0.78 * Math.cos(a));
    g.lineTo(cx + R * (major ? 0.98 : 0.9) * Math.sin(a), cy - R * (major ? 0.98 : 0.9) * Math.cos(a));
    g.stroke();
  }
}

/** 长度格式化：自动选择 cm / m */
function fmtLen(m) {
  if (!isFinite(m) || m <= 0) return { value: '—', unit: 'cm' };
  if (m >= 1) return { value: m.toFixed(2), unit: 'm' };
  if (m >= 1e-2) return { value: (m * 100).toFixed(2), unit: 'cm' };
  return { value: (m * 1e3).toFixed(2), unit: 'mm' };
}

export class CloudChamberExperiment extends Experiment {
  constructor(ctx) {
    super(ctx);
    Object.assign(this, meta);
    this.physicsDt = 1 / 240;
    this.historyInterval = 0.3;
    this.sampleInterval = 1 / 60;
    this.camera = { position: [0.119, 2.276, 1.023], target: [0.011, 1.05, 0] };
    this.activePreset = 'alpha';
    this._th = null;
    this._thKey = '';
    this._esKey = '';
    this._es = null;
    this._log = []; // 自动记录的径迹测量日志
    this._table = []; // 手动记录的数据点
    this._dirTab = P.buildDirectionTable(MAXD);
    this._dir = new Float64Array(3);
    this._env = {
      p: P.P_STD,
      half: CH_R,
      yMin: CH_Y0,
      yMax: CH_Y1,
      sat: 2,
      visScale: 1,
      dens: 1,
      clearV: 0,
      fitEvery: FIT_EVERY,
      s: null,
      dropBase: DBASE,
      dropN: MAXD,
      iDrop: I_DROPIDX,
      iSeed: I_SEED,
    };
    this._labels = [];
    this._arrows = [];
    this._tracks = [];
    this._dragPlane = new THREE.Plane();
    this._wasPaused = false;
    this.tips = [
      '把放射源换成 α 粒子：径迹粗而短，长度就是射程——把能量从 4 MeV 调到 8 MeV，射程按 E^1.5 变长。',
      '把磁场加到 0.1 T 以上再换成 β 粒子：细而弯曲的径迹就是电子在磁场中的圆弧。',
      '把放射源从 β⁻ 换成 β⁺：径迹向相反方向弯曲——这是正电子存在的直接证据。',
      '拖动放射源托架：源沿导轨移动，径迹的起点与方向随之改变；源离腔体中心越远，可用的射程越长。',
      '把气体压强降到 50 kPa：α 粒子的射程加倍——射程与气体密度（压强）成反比。',
      '调高清除电场电压：离子被电场迅速扫走，雾滴变稀、寿命变短，并整体向上漂移。',
      '点击"单发一个粒子"再配合慢放（时间流速 0.2×）：可以看清径迹从生成、变粗到蒸发的全过程。',
    ];
  }

  // ------------------------------------------------------------------ 参数
  defineParams() {
    return [
      { key: 'B', label: '磁场 B（亥姆霍兹线圈）', unit: 'T', min: 0, max: 0.5, step: 0.005, value: 0.1, group: '磁场 · FIELD', hint: '竖直方向；可直接拖拽励磁电源的旋钮' },
      {
        key: 'source',
        label: '放射源种类',
        type: 'select',
        value: 'alpha',
        options: P.PARTICLES.map((p) => ({ value: p.id, label: p.label })),
        group: '放射源 · SOURCE',
        onChange: (v, e) => e._syncEnergy(),
      },
      { key: 'energy', label: '源能量 E₀（α / β）', unit: 'MeV', min: 0.1, max: 8, step: 0.05, value: 5, group: '放射源 · SOURCE', hint: 'α：4–8 MeV；β：0.1–2 MeV' },
      { key: 'muonE', label: 'μ 子能量 E_μ', unit: 'GeV', min: 0.5, max: 10, step: 0.1, value: 2, group: '放射源 · SOURCE', hint: '仅在选择"宇宙线 μ 子"时使用' },
      { key: 'activity', label: '源活度（每秒发射数）', unit: 's⁻¹', min: 1, max: 20, step: 0.5, value: 4, group: '放射源 · SOURCE' },
      { key: 'srcR', label: '源位置（距腔体中心）', unit: 'cm', min: 2, max: 10, step: 0.1, value: 8, group: '放射源 · SOURCE', hint: '可直接拖拽放射源托架' },
      { key: 'srcAz', label: '源方位角', unit: '°', min: 0, max: 360, step: 1, value: 155, group: '放射源 · SOURCE', hint: '可直接拖拽放射源托架' },
      { key: 'pressure', label: '气体压强 p', unit: 'kPa', min: 20, max: 120, step: 1, value: 101, group: '云室 · CHAMBER', hint: '射程与压强成反比' },
      { key: 'sat', label: '过饱和度（饱和比）', unit: '', min: 1, max: 4, step: 0.1, value: 2, group: '云室 · CHAMBER', hint: '越大：雾滴越密、越大' },
      { key: 'clearV', label: '清除电场电压 U', unit: 'V', min: 0, max: 300, step: 5, value: 60, group: '云室 · CHAMBER', hint: '离子被电场扫走：雾滴变疏、寿命变短并向上漂移' },
      { key: 'speed', label: '时间流速', unit: '×', min: 0.2, max: 3, step: 0.1, value: 1, group: '显示 · VIEW', hint: '粒子推进与雾滴演化同步放慢或加快' },
    ];
  }

  _set(o) {
    for (const [k, v] of Object.entries(o)) this.params[k] = v;
  }

  /** 切换放射源后，把源能量调回该粒子的有效范围 */
  _syncEnergy() {
    const pt = P.particleOf(this.params.source);
    if (pt.id === 'muon') return;
    const e = this.params.energy;
    if (e < pt.eMin || e > pt.eMax) this.setParam('energy', pt.eDef);
  }

  definePresets() {
    return [
      { id: 'alpha', name: 'α 粒子径迹', desc: '5 MeV 的 α 粒子：径迹粗而短，长度约 3.6 cm，就是它在空气中的射程。', apply: (e) => e._set({ source: 'alpha', energy: 5, muonE: 2, activity: 4, B: 0.1, srcR: 8, srcAz: 155, pressure: 101, sat: 2, clearV: 60, speed: 1 }) },
      { id: 'betaCurve', name: 'β 粒子在磁场中的弯曲', desc: '1 MeV 电子在 0.15 T 磁场中：回旋半径约 3.2 cm，径迹细而弯曲。', apply: (e) => e._set({ source: 'beta-', energy: 1, activity: 4, B: 0.15, srcR: 8, srcAz: 155, pressure: 101, sat: 2.4, clearV: 60, speed: 1 }) },
      { id: 'betaStraight', name: '无磁场时的 β 径迹', desc: '把磁场调到零：1 MeV 电子的径迹几乎是直线（它的射程达数米，远大于腔体）。', apply: (e) => e._set({ source: 'beta-', energy: 1, activity: 4, B: 0, srcR: 8, srcAz: 155, pressure: 101, sat: 3, clearV: 60, speed: 1 }) },
      { id: 'positron', name: '正电子的相反偏转', desc: '同样 1 MeV、同样 0.15 T，但换成 β⁺：径迹向相反方向弯曲。', apply: (e) => e._set({ source: 'beta+', energy: 1, activity: 4, B: 0.15, srcR: 8, srcAz: 155, pressure: 101, sat: 2.4, clearV: 60, speed: 1 }) },
      { id: 'cosmic', name: '宇宙线 μ 子', desc: '高能 μ 子从腔体四周随机入射：穿透性强，径迹近似直线，几乎不损失能量。', apply: (e) => e._set({ source: 'muon', muonE: 2, activity: 3, B: 0.1, pressure: 101, sat: 3.2, clearV: 40, speed: 1 }) },
      { id: 'intense', name: '高活度 · 密集径迹', desc: '活度提高到 20 s⁻¹：腔体内同时出现大量径迹（每个示意雾滴代表更多离子对）。', apply: (e) => e._set({ source: 'alpha', energy: 6, activity: 20, B: 0, srcR: 8, srcAz: 155, pressure: 101, sat: 2.5, clearV: 30, speed: 1 }) },
    ];
  }

  defineActions() {
    return [
      { id: 'single', label: '单发一个粒子', primary: true, hint: '立即发射一个粒子，便于观察与测量单条径迹', run: (e) => e.emitOne() },
      { id: 'record', label: '记录数据点', hint: '把最近一条径迹的测量结果记入表格与图像', run: (e) => e.recordPoint() },
      { id: 'clear', label: '清除测量数据', run: (e) => e.clearData() },
    ];
  }

  // ------------------------------------------------------------------ 教学数据
  defineTasks() {
    return [
      {
        id: 'alphaRange',
        title: '测量 α 粒子的射程并验证射程–能量关系',
        prompt: '把放射源设为 α 粒子，在两个不同的能量（相差 1 MeV 以上）下各观察一条径迹：实测射程应满足 R = 0.32·E^1.5 cm（偏差小于 8%）。',
        hint: '保持压强 101 kPa、源位置 8 cm 左右；点击"单发一个粒子"可以得到干净的径迹。',
        explain: 'α 粒子在空气中的射程–能量关系 R = a·E^n（n ≈ 1.5）是 Bethe–Bloch 公式的积分结果。能量越大射程越长，且径迹末端因速度降低而电离更密（布拉格峰）。',
        check: (e) => {
          const pts = e._log.filter((p) => p.kind === 'alpha' && p.stopped);
          if (!pts.length) return { done: false, progress: 0, note: '尚未观察到 α 径迹' };
          let worst = 0;
          for (const p of pts) worst = Math.max(worst, Math.abs(p.R / p.Rth - 1));
          const Es = [...new Set(pts.map((p) => Math.round(p.E0 * 2) / 2))].sort((a, b) => a - b);
          const span = Es.length > 1 ? Es[Es.length - 1] - Es[0] : 0;
          const ok = Es.length >= 2 && span >= 0.8 && worst < 0.08;
          return {
            done: ok,
            progress: Math.min(0.95, (Math.min(Es.length, 2) / 2) * 0.5 + Math.max(0, 1 - worst / 0.08) * 0.5),
            note: `已测 ${Es.length} 个能量（${Es.join(' / ')} MeV），最大偏差 ${(worst * 100).toFixed(1)}%`,
          };
        },
      },
      {
        id: 'betaMomentum',
        title: '由 β 径迹的曲率半径反推动量',
        prompt: '把磁场调到 0.05 T 以上并换成 β 粒子：由径迹的曲率半径 r 反推动量 p = e·B·r，应与相对论动量 √(E(E+2mc²))/c 相差不到 8%。',
        hint: '能量取 0.5–2 MeV、B 取 0.1–0.2 T 时曲率最明显；径迹会因能量损失而缓慢收紧。',
        explain: '在均匀磁场中，带电粒子做圆周运动，洛伦兹力提供向心力：q·v·B = p·v/r，故 r = p/(qB)。测出 r 即可反推粒子的动量——这正是云室与气泡室测量粒子动量的方法。',
        check: (e) => {
          const pts = e._log.filter((p) => (p.kind === 'beta-' || p.kind === 'beta+') && p.B > 0.02 && p.r > 0);
          if (!pts.length) return { done: false, progress: 0, note: '请把磁场调到 0.05 T 以上并观察 β 径迹' };
          const last = pts[pts.length - 1];
          const dev = Math.abs(last.pMeas / last.pTrue - 1);
          return {
            done: dev < 0.08,
            progress: Math.max(0, Math.min(0.95, 1 - dev / 0.08)),
            note: `实测 p = ${((last.pMeas * 299792458) / 1.602176634e-13).toFixed(3)} MeV/c，理论 ${((last.pTrue * 299792458) / 1.602176634e-13).toFixed(3)} MeV/c（偏差 ${(dev * 100).toFixed(1)}%）`,
          };
        },
      },
      {
        id: 'opposite',
        title: '验证正负电子的偏转方向相反',
        prompt: '在 B > 0.05 T 下先后观察 β⁻ 与 β⁺ 的径迹：二者应向相反方向弯曲。',
        hint: '先选 β⁻ 观察一条径迹，再切换到 β⁺；也可以直接点击"正电子的相反偏转"预设。',
        explain: '洛伦兹力 F = q·v × B 与电荷符号有关：电子（q = −e）与正电子（q = +e）在同一磁场中向相反方向偏转，这是 1932 年安德森发现正电子的关键判据。',
        check: (e) => {
          const pts = e._log.filter((p) => p.B > 0.01 && p.sgn !== 0 && (p.kind === 'beta-' || p.kind === 'beta+'));
          const m = pts.filter((p) => p.kind === 'beta-').pop();
          const pl = pts.filter((p) => p.kind === 'beta+').pop();
          const ok = !!m && !!pl && m.sgn === -pl.sgn;
          return {
            done: ok,
            progress: (m ? 0.5 : 0) + (pl ? 0.5 : 0),
            note: !m ? '尚未测到 β⁻ 径迹的偏转方向' : !pl ? '已测到 β⁻，请再观察 β⁺ 径迹' : `β⁻ 偏转 ${m.sgn > 0 ? '逆时针' : '顺时针'}，β⁺ 偏转 ${pl.sgn > 0 ? '逆时针' : '顺时针'}`,
          };
        },
      },
      {
        id: 'thickThin',
        title: '比较 α 与 β 径迹的粗细与长度',
        prompt: '分别观察一条 α 径迹和一条 β 径迹：α 径迹应明显更粗（宽度大于 β 的 1.5 倍）而更短。',
        hint: 'α 径迹的雾滴密而粗（δ 电子射程大），β 径迹则是稀疏的细丝；把过饱和度调高更容易看清。',
        explain: '径迹的粗细取决于电离密度：α 粒子的 −dE/dx 比电子大两个数量级，产生的 δ 电子能量更高、射程更远，因此径迹粗而短；β 粒子电离稀疏，径迹细而长。',
        check: (e) => {
          const a = e._log.filter((p) => p.kind === 'alpha').pop();
          const b = e._log.filter((p) => p.kind === 'beta-' || p.kind === 'beta+').pop();
          const ok = !!a && !!b && a.w > 1.5 * b.w && a.len < b.len;
          return {
            done: ok,
            progress: Math.min(0.95, (a ? 0.4 : 0) + (b ? 0.4 : 0) + (ok ? 0.15 : 0)),
            note: a && b ? `宽度 α ${(a.w * 1e3).toFixed(2)} mm / β ${(b.w * 1e3).toFixed(2)} mm；长度 α ${(a.len * 100).toFixed(1)} cm / β ${(b.len * 100).toFixed(1)} cm` : '需要各观察一条 α 与 β 径迹',
          };
        },
      },
      {
        id: 'pressure',
        title: '验证射程与气体压强成反比',
        prompt: '保持 α 粒子能量不变，把气体压强调到相差 1.3 倍以上的两个值：两次测得的射程之比应等于压强之反比（偏差小于 8%）。',
        hint: '例如 101 kPa 与 60 kPa；压强越低射程越长，注意源位置要留出足够空间。',
        explain: '单位体积内的气体分子数与压强成正比，因此单位长度上的能量损失也与压强成正比，射程 R ∝ 1/p。',
        check: (e) => {
          const pts = e._log.filter((p) => p.kind === 'alpha' && p.stopped);
          for (let i = 0; i < pts.length; i++) {
            for (let j = i + 1; j < pts.length; j++) {
              const a = pts[i];
              const b = pts[j];
              if (Math.abs(a.E0 - b.E0) > 0.2) continue;
              const hi = a.p > b.p ? a : b;
              const lo = a.p > b.p ? b : a;
              if (hi.p / lo.p < 1.3) continue;
              const dev = Math.abs(lo.R / hi.R / (hi.p / lo.p) - 1);
              if (dev < 0.08) return { done: true, progress: 1, note: `p = ${(lo.p / 1000).toFixed(0)} / ${(hi.p / 1000).toFixed(0)} kPa，射程 ${(lo.R * 100).toFixed(2)} / ${(hi.R * 100).toFixed(2)} cm` };
            }
          }
          return { done: false, progress: Math.min(0.9, pts.length / 2), note: `已有 ${pts.length} 条 α 径迹（需要两个相差 1.3 倍以上的压强）` };
        },
      },
    ];
  }

  defineKnowledge() {
    return [
      {
        title: '云室怎样"看见"粒子',
        html: `云室内充有饱和的酒精（或水）蒸气。冷板把腔体底部冷却到远低于饱和温度，使靠近冷板的薄层蒸气处于<b>过饱和</b>状态。带电粒子穿过时把气体分子电离，产生的离子成为<b>凝结核</b>，蒸气在核上凝结成大量微小雾滴——于是粒子的路径就成了一条可见的白色径迹。
        <div class="formula">过饱和度 S = p / p<sub>sat</sub>(T) &gt; 1</div>
        1911 年威尔逊发明云室，1927 年因此获得诺贝尔物理学奖。`,
      },
      {
        title: '径迹的电离与阻止本领',
        html: `带电粒子在气体中每走单位长度就损失能量并产生离子对。单位长度上的能量损失（阻止本领）由 Bethe–Bloch 公式给出，其简化形式为
        <div class="formula">−dE/dx = K·(Z/A)·(z²/β²)·ln(1 + 2m<sub>e</sub>c²β²γ²/I)·ρ</div>
        它与电荷平方 z² 成正比、与速度平方 v² 成反比：粒子越慢、电荷越多，电离越密。径迹上雾滴的疏密正是 −dE/dx 的直接体现；粒子临近停止时电离最密（布拉格峰）。`,
      },
      {
        title: 'α 粒子的射程–能量关系',
        html: `α 粒子（⁴He²⁺，z = 2）在空气中的射程与能量的 1.5 次方成正比：
        <div class="formula">R = 0.32·E<sup>1.5</sup> cm　（E 以 MeV 计）</div>
        5 MeV 的 α 粒子射程约 3.6 cm。对射程律求导即可得到 α 粒子的阻止本领 S = 1/(dR/dE) = 1/(0.48·√E) MeV/cm。射程还与气体密度成反比，因此与压强成反比：R ∝ 1/p。`,
      },
      {
        title: 'β 粒子在磁场中的偏转',
        html: `电子在均匀磁场中做圆周运动，洛伦兹力提供向心力：
        <div class="formula">r = p / (|q|·B)，　p = γ·m·v = √(E(E + 2mc²))/c</div>
        1 MeV 电子的动量约 1.42 MeV/c，在 0.15 T 磁场中回旋半径约 3.2 cm。能量越高、B 越弱，半径越大；由于电子不断损失能量，径迹会缓慢收紧成螺旋线。`,
      },
      {
        title: '正负电子的鉴别',
        html: `洛伦兹力 F = q·v × B 与电荷符号有关，因此同一磁场中电子与正电子向<b>相反</b>方向偏转：
        <div class="formula">F = q·v × B　⇒　q &lt; 0 与 q &gt; 0 偏转方向相反</div>
        1932 年安德森正是利用云室中"与电子偏转方向相反、且质量与电子相同"的径迹发现了正电子。`,
      },
      {
        title: '宇宙线 μ 子',
        html: `μ 子（m = 105.7 MeV/c²）是宇宙线与大气原子核碰撞产生的次级粒子，能量常达 GeV 量级。它们的速度接近光速、能量损失很小（接近最小电离），因此
        <div class="formula">−dE/dx ≈ 0.27 MeV/m　（2 GeV μ 子在空气中）</div>
        在云室中留下贯穿整个腔体的近似直线径迹。`,
      },
      {
        title: '清除电场与雾滴的寿命',
        html: `若没有清除电场，离子会在腔体内长时间滞留并不断成核，整个腔体很快被雾气淹没。在腔体上下电极间加上电压后，离子被电场扫走：
        <div class="formula">v<sub>漂移</sub> = μ·E = μ·U/d</div>
        电压越高，离子被扫得越快，雾滴越稀疏、寿命越短（1–2 s），同时雾滴整体向电极方向漂移。`,
      },
    ];
  }

  defineExtensions() {
    return [
      { q: '为什么 α 径迹比 β 径迹粗得多？', a: '径迹的粗细由电离密度决定。α 粒子的 −dE/dx 比同能量电子大两个数量级，产生的 δ 电子能量更高、射程更远，把径迹"撑"成几毫米宽的粗线；电子的电离稀疏，径迹只是细丝。' },
      { q: '为什么 β 径迹在磁场中会慢慢收紧？', a: '电子在气体中不断损失能量，动量 p 减小，而 r = p/(qB)，所以回旋半径越来越小，径迹呈螺旋状。α 粒子因为质量大、偏转极小，通常看不出弯曲。' },
      { q: '云室里看到的雾滴是粒子本身吗？', a: '不是。粒子本身太小、飞得太快（接近 10⁷ m/s），肉眼看不到。看到的雾滴是蒸气在粒子留下的离子上凝结而成的——径迹是离子分布的"显影"。' },
      { q: '把气体压强抽低会怎样？', a: '单位体积内的分子数减少，α 粒子的射程按 1/p 变长，同时电离密度下降、雾滴变稀疏。压强过低时过饱和度也难以维持，径迹会变得很淡。' },
      { q: '怎样用云室测量粒子的动量？', a: '在已知磁场 B 中测出径迹的曲率半径 r，由 p = q·B·r 得到动量；再结合径迹的粗细（电离密度）判断粒子种类。这就是云室与气泡室分析粒子的基本方法。' },
      { q: '为什么宇宙线径迹是直线？', a: 'μ 子的能量高达 GeV 量级，动量极大，回旋半径 r = p/(qB) 可达十几米，远大于腔体尺寸；同时它的能量损失很小，所以径迹近似为直线并贯穿整个腔体。' },
    ];
  }

  defineGraphs() {
    return [
      new CustomPlot({
        title: '径迹俯视投影（腔体水平截面，实时）',
        height: 236,
        xLabel: 'x (cm)',
        yLabel: 'z (cm)',
        legend: [
          { label: 'α', color: DROP_CSS[0] },
          { label: 'β⁻', color: DROP_CSS[1] },
          { label: 'β⁺', color: DROP_CSS[2] },
          { label: 'μ', color: DROP_CSS[3] },
        ],
        draw: function (g, w, h, e) {
          const a = 13.5;
          const pw = Math.max(10, w - 56);
          const ph = Math.max(10, h - 32);
          const zr = (a * ph) / pw;
          const R = this._axes(g, w, h, [-a, a], [-zr, zr], { xTicks: niceTicks(-a, a, 5), yTicks: niceTicks(-zr, zr, 5) });
          const X = (v) => R.x0 + (R.pw * (v + a)) / (2 * a);
          const Y = (v) => R.y0 + R.ph * (1 - (v + zr) / (2 * zr));
          const s = e.state;
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          // 腔体壁
          g.strokeStyle = 'rgba(150,232,255,0.4)';
          g.lineWidth = 1.3;
          g.beginPath();
          g.arc(X(0), Y(0), (CH_R * 100 * R.pw) / (2 * a), 0, Math.PI * 2);
          g.stroke();
          // 雾滴
          for (let i = 0; i < MAXD; i++) {
            const o = DBASE + i * P.DSTRIDE;
            const life = s[o + 4];
            if (!(life > 0)) continue;
            const u = s[o + 3] / life;
            const kind = Math.max(0, Math.min(3, s[o + 6] | 0));
            const rr = 1.0 + 1.5 * Math.min(1, s[o + 5] / 1.5e-3);
            g.fillStyle = DROP_CSS[kind];
            g.globalAlpha = Math.max(0.1, 1 - u * u);
            g.fillRect(X(s[o] * 100) - rr, Y(s[o + 2] * 100) - rr, rr * 2, rr * 2);
          }
          g.globalAlpha = 1;
          // 在飞粒子
          g.fillStyle = '#ffffff';
          for (let i = 0; i < MAXP; i++) {
            const o = PBASE + i * P.PSTRIDE;
            if (s[o + P.OFF_ALIVE] < 0.5) continue;
            g.beginPath();
            g.arc(X(s[o + P.OFF_X] * 100), Y(s[o + P.OFF_Z] * 100), 2.6, 0, Math.PI * 2);
            g.fill();
          }
          // 放射源
          const q = e.params;
          if (q.source !== 'muon') {
            const az = q.srcAz * DEG;
            const r = q.srcR;
            const sx = X(r * Math.cos(az));
            const sy = Y(r * Math.sin(az));
            g.strokeStyle = PALETTE.amber;
            g.lineWidth = 1.6;
            g.beginPath();
            g.arc(sx, sy, 4, 0, Math.PI * 2);
            g.stroke();
            g.beginPath();
            g.moveTo(sx, sy);
            g.lineTo(X(r * Math.cos(az + Math.PI)), Y(r * Math.sin(az + Math.PI)));
            g.stroke();
          }
          g.restore();
        },
      }),
      new CustomPlot({
        title: '粒子能量随路程的衰减（曲线：理论 · 圆点：最近径迹实测）',
        height: 196,
        xLabel: '路程 s (cm)',
        yLabel: 'E (MeV)',
        draw: function (g, w, h, e) {
          const th = e._th;
          const s = e.state;
          const sMax = Math.min(0.6, Math.max(0.02, th.range * 1.06, (s[I_LASTS] || 0) * 1.05));
          const R = this._axes(g, w, h, [0, sMax * 100], [0, th.E0 * 1.08], { xTicks: niceTicks(0, sMax * 100, 5), yTicks: niceTicks(0, th.E0 * 1.08, 4) });
          const X = (v) => R.x0 + (R.pw * v) / (sMax * 100);
          const Y = (v) => R.y0 + R.ph * (1 - v / (th.E0 * 1.08));
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          const curve = e.esCurve(sMax);
          g.strokeStyle = PALETTE.cyan;
          g.lineWidth = 2;
          g.shadowColor = PALETTE.cyan;
          g.shadowBlur = 6;
          g.beginPath();
          for (let i = 0; i < curve.length; i += 2) {
            if (i === 0) g.moveTo(X(curve[i] * 100), Y(curve[i + 1]));
            else g.lineTo(X(curve[i] * 100), Y(curve[i + 1]));
          }
          g.stroke();
          g.shadowBlur = 0;
          // 最近径迹的实测采样
          const n = Math.min(P.NCURVE, s[I_CN] | 0);
          g.fillStyle = PALETTE.amber;
          for (let i = 0; i < n; i++) {
            const sv = s[CBASE + i * 2];
            const ev = s[CBASE + i * 2 + 1];
            if (!(sv >= 0) || !(ev >= 0)) continue;
            g.beginPath();
            g.arc(X(sv * 100), Y(Math.min(th.E0 * 1.08, ev)), 2.4, 0, Math.PI * 2);
            g.fill();
          }
          g.restore();
        },
      }),
      new CustomPlot({
        title: 'β 回旋半径 r = p/(qB)（曲线：不同 B · 圆点：记录的数据点）',
        height: 196,
        xLabel: '动量 p (MeV/c)',
        yLabel: 'r (cm)',
        draw: function (g, w, h, e) {
          const xhi = 3;
          const yhi = 40;
          const R = this._axes(g, w, h, [0, xhi], [0, yhi], { xTicks: niceTicks(0, xhi, 5), yTicks: niceTicks(0, yhi, 4) });
          const X = (v) => R.x0 + (R.pw * v) / xhi;
          const Y = (v) => R.y0 + R.ph * (1 - v / yhi);
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
          g.textBaseline = 'bottom';
          for (const [B, col] of [
            [0.5, 'rgba(120,220,255,0.28)'],
            [0.2, 'rgba(120,220,255,0.28)'],
            [0.1, 'rgba(120,220,255,0.28)'],
            [0.05, 'rgba(120,220,255,0.28)'],
          ]) {
            g.strokeStyle = col;
            g.lineWidth = 1.2;
            g.beginPath();
            g.moveTo(X(0), Y(0));
            g.lineTo(X(xhi), Y((xhi / (299.792458 * B)) * 100));
            g.stroke();
            g.fillStyle = 'rgba(190,220,245,0.5)';
            g.fillText(`${B} T`, X(xhi) - 26, Y(Math.min(yhi, (xhi / (299.792458 * B)) * 100)) - 2);
          }
          const B = e.params.B;
          if (B > 1e-4) {
            g.strokeStyle = PALETTE.cyan;
            g.lineWidth = 2;
            g.shadowColor = PALETTE.cyan;
            g.shadowBlur = 6;
            g.beginPath();
            g.moveTo(X(0), Y(0));
            g.lineTo(X(xhi), Y(Math.min(yhi, (xhi / (299.792458 * B)) * 100)));
            g.stroke();
            g.shadowBlur = 0;
          }
          g.fillStyle = PALETTE.amber;
          for (const p of e._table) {
            if (!(p.pMeV > 0) || !(p.r > 0)) continue;
            g.beginPath();
            g.arc(X(Math.min(xhi, p.pMeV)), Y(Math.min(yhi, p.r * 100)), 3, 0, Math.PI * 2);
            g.fill();
          }
          g.restore();
        },
      }),
      new LinePlot({
        title: '径迹计数率与雾滴数（每秒）',
        window: 20,
        yLabel: '1/s',
        xLabel: 't (s)',
        series: [
          { label: '径迹计数率', color: PALETTE.cyan, get: (e) => e.state[I_RATE] },
          { label: '雾滴数 / 100', color: PALETTE.amber, get: (e) => e.state[I_DROPS] / 100 },
        ],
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

    // —— 底板 ——
    const base = add(new THREE.BoxGeometry(0.92, BASE_T, 0.6), mat.blackAnodized);
    base.position.set(0, BASE_T / 2, 0);

    // —— 云室主体 ——
    const ch = new THREE.Group();
    this.root.add(ch);
    // 干冰槽（外圈）
    const trough = add(new THREE.CylinderGeometry(0.15, 0.156, 0.032, 72), mat.blackAnodized, true, true, ch);
    trough.position.set(0, 0.13, 0);
    // 槽内的干冰块
    const iceMat = mat.std({ color: 0xdfe8ee, metalness: 0, roughness: 0.88 });
    const iceGeo = new THREE.BoxGeometry(0.022, 0.012, 0.016);
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2 + 0.11;
      const ice = add(iceGeo, iceMat, true, true, ch);
      ice.position.set(Math.cos(a) * 0.142, 0.15, Math.sin(a) * 0.142);
      ice.rotation.y = -a + ((i * 37) % 10) * 0.06;
    }
    // 冷板（腔体底）
    const cold = add(new THREE.CylinderGeometry(0.134, 0.134, 0.02, 72), mat.darkMetal, true, true, ch);
    cold.position.set(0, CH_Y0 - 0.01, 0);
    // 玻璃筒壁与顶盖（观察窗）
    const glass = mat.glass.clone();
    glass.userData.shared = false;
    glass.opacity = 0.07;
    glass.envMapIntensity = 0.5;
    glass.side = THREE.FrontSide;
    const wall = add(new THREE.CylinderGeometry(CH_R, CH_R, CH_H, 72, 1, true), glass, false, false, ch);
    wall.position.set(0, SLAB_Y, 0);
    const lid = add(new THREE.CylinderGeometry(CH_R, CH_R, 0.004, 72), glass, false, false, ch);
    lid.position.set(0, CH_Y1, 0);
    // 金属边框
    for (const y of [CH_Y0 + 0.004, CH_Y1 - 0.002]) {
      const ring = add(new THREE.TorusGeometry(CH_R + 0.004, 0.005, 12, 72).rotateX(Math.PI / 2), mat.darkMetal, true, true, ch);
      ring.position.set(0, y, 0);
    }
    // 酒精毡环（腔体内顶部）
    const felt = add(new THREE.TorusGeometry(CH_R - 0.013, 0.008, 10, 64).rotateX(Math.PI / 2), mat.rubber, true, true, ch);
    felt.position.set(0, CH_Y1 - 0.018, 0);
    // 清除电极：上电极环 + 下电极环
    const elecGeo = new THREE.TorusGeometry(CH_R - 0.03, 0.0022, 8, 64).rotateX(Math.PI / 2);
    const elecT = add(elecGeo, mat.brass, true, true, ch);
    elecT.position.set(0, CH_Y1 - 0.03, 0);
    const elecB = add(elecGeo, mat.brass, true, true, ch);
    elecB.position.set(0, CH_Y0 + 0.004, 0);
    // 侧面照明灯带（沿腔体后侧的弧形 LED 灯带）
    const lampArc = add(new THREE.TorusGeometry(CH_R + 0.012, 0.004, 8, 48, 2.4).rotateX(Math.PI / 2), mat.glow(0xbfe8ff, 1.3), false, false, ch);
    lampArc.rotation.y = 2.771;
    lampArc.position.set(0, SLAB_Y + 0.022, 0);

    // —— 放射源托架（可拖拽）——
    this.srcGroup = new THREE.Group();
    this.root.add(this.srcGroup);
    const car = add(new THREE.BoxGeometry(0.034, 0.024, 0.03), mat.darkMetal, true, true, this.srcGroup);
    car.position.set(CAR_X, SLAB_Y, 0);
    const grip = add(new THREE.CylinderGeometry(0.007, 0.007, 0.03, 20), mat.brass, true, true, this.srcGroup);
    grip.position.set(CAR_X, SLAB_Y + 0.026, 0);
    const rail = add(new THREE.TorusGeometry(CAR_X, 0.003, 8, 96).rotateX(Math.PI / 2), mat.steel, true, true);
    rail.position.set(0, SLAB_Y - 0.017, 0);
    this.srcRod = add(new THREE.CylinderGeometry(0.0022, 0.0022, 1, 12).rotateZ(Math.PI / 2), mat.steel, true, true, this.srcGroup);
    this.srcTip = add(new THREE.CylinderGeometry(0.007, 0.007, 0.005, 24).rotateZ(Math.PI / 2), mat.brass, true, true, this.srcGroup);
    this.srcGlow = add(new THREE.SphereGeometry(0.0045, 12, 8), mat.glow(0xffb454, 1.2), false, false, this.srcGroup);
    // 拖拽代理：几何体向 +x 偏移，使其原点落在源头上（拖拽时按源的位置计算）
    this.srcHandle = add(new THREE.BoxGeometry(0.15, 0.05, 0.05).translate(0.075, 0, 0), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }), false, false, this.srcGroup);

    // —— 亥姆霍兹线圈 ——
    const coilTex = drawnTexture(drawCoil, { w: 256, h: 64, wrap: true });
    coilTex.repeat.set(36, 1);
    const coilMat = mat.std({ color: 0xffffff, map: coilTex, metalness: 0.85, roughness: 0.4 });
    const coilGeo = new THREE.TorusGeometry(COIL_R, COIL_T, 16, 96).rotateX(Math.PI / 2);
    for (const y of [COIL_YB, COIL_YT]) {
      const coil = add(coilGeo, coilMat);
      coil.position.set(0, y, 0);
      const ring = add(new THREE.TorusGeometry(POST_R, 0.004, 8, 96).rotateX(Math.PI / 2), mat.blackAnodized);
      ring.position.set(0, y, 0);
    }
    // 线圈支架
    const postH = COIL_YT + 0.012 - BASE_T;
    const postGeo = new THREE.CylinderGeometry(0.006, 0.006, postH, 16);
    for (let i = 0; i < 4; i++) {
      const a = Math.PI / 4 + (i * Math.PI) / 2;
      const post = add(postGeo, mat.steel);
      post.position.set(Math.cos(a) * POST_R, BASE_T + postH / 2, Math.sin(a) * POST_R);
      for (const y of [COIL_YB, COIL_YT]) {
        const arm = add(new THREE.BoxGeometry(POST_R - COIL_R - COIL_T, 0.006, 0.008), mat.blackAnodized);
        arm.position.set(Math.cos(a) * (COIL_R + COIL_T + (POST_R - COIL_R - COIL_T) / 2), y, Math.sin(a) * (COIL_R + COIL_T + (POST_R - COIL_R - COIL_T) / 2));
        arm.rotation.y = -a;
      }
    }

    // —— 励磁电源（可拖拽旋钮）——
    const psBox = add(new THREE.BoxGeometry(0.17, 0.085, 0.12), mat.plasticBlack);
    psBox.position.set(PS_X, BASE_T + 0.0425, PS_Z);
    const panelTex = drawnTexture(drawPanel, { w: 512, h: 256 });
    const panelMat = mat.std({ map: panelTex, roughness: 0.5, metalness: 0.2, emissive: 0xffffff, emissiveMap: panelTex, emissiveIntensity: 0.22 });
    const panel = add(new THREE.PlaneGeometry(0.16, 0.075), panelMat, false, false);
    panel.position.set(PS_X, BASE_T + 0.0425, PS_Z + 0.0605);
    this.knob = new THREE.Group();
    this.knob.position.set(PS_X + 0.04, BASE_T + 0.04, PS_Z + 0.068);
    this.root.add(this.knob);
    add(new THREE.CylinderGeometry(0.017, 0.019, 0.014, 36).rotateX(Math.PI / 2), mat.steel, true, true, this.knob);
    add(new THREE.BoxGeometry(0.003, 0.012, 0.002), mat.glowCyan, false, false, this.knob).position.set(0, 0.01, 0.0078);
    const termGeo = new THREE.CylinderGeometry(0.006, 0.006, 0.016, 18).rotateX(Math.PI / 2);
    const t1 = add(termGeo, mat.brass);
    t1.position.set(PS_X - 0.06, BASE_T + 0.016, PS_Z + 0.066);
    const t2 = add(termGeo, mat.brass);
    t2.position.set(PS_X - 0.03, BASE_T + 0.016, PS_Z + 0.066);

    // —— 照明电源 ——
    const lampBox = add(new THREE.BoxGeometry(0.11, 0.07, 0.11), mat.darkMetal);
    lampBox.position.set(LAMP_X, BASE_T + 0.035, LAMP_Z);
    const lampLed = add(new THREE.SphereGeometry(0.005, 12, 8), mat.glow(0x7dffb0, 1.2), false, false);
    lampLed.position.set(LAMP_X + 0.035, BASE_T + 0.04, LAMP_Z + 0.056);
    const lampTerm = add(termGeo, mat.brass);
    lampTerm.position.set(LAMP_X + 0.03, BASE_T + 0.016, LAMP_Z + 0.061);

    // —— 干冰冷却槽 ——
    const cooler = add(new THREE.BoxGeometry(0.16, 0.1, 0.13), mat.plasticWhite);
    cooler.position.set(COOL_X, BASE_T + 0.05, COOL_Z);
    const coolerLid = add(new THREE.BoxGeometry(0.166, 0.012, 0.136), mat.plasticBlue);
    coolerLid.position.set(COOL_X, BASE_T + 0.106, COOL_Z);

    // —— 线缆 ——
    this.root.add(tubeCable([[PS_X - 0.06, BASE_T + 0.016, PS_Z + 0.072], [PS_X - 0.09, 0.024, PS_Z + 0.1], [0.26, 0.024, 0.26], [0.2, 0.04, 0.22], [0.195, COIL_YB, 0.195]], 0.0032, mat.plasticRed));
    this.root.add(tubeCable([[PS_X - 0.03, BASE_T + 0.016, PS_Z + 0.072], [PS_X - 0.05, 0.026, PS_Z + 0.11], [0.3, 0.026, 0.27], [0.24, 0.06, 0.24], [0.215, 0.2, 0.215], [0.195, COIL_YT, 0.195]], 0.0032, mat.rubber));
    this.root.add(tubeCable([[LAMP_X + 0.03, BASE_T + 0.016, LAMP_Z + 0.067], [LAMP_X + 0.06, 0.024, LAMP_Z + 0.09], [-0.27, 0.024, 0.1], [-0.26, 0.024, -0.08], [-0.2, 0.04, -0.16], [-0.136, 0.2, -0.1]], 0.0032, mat.plasticBlue));
    this.root.add(tubeCable([[COOL_X + 0.08, BASE_T + 0.06, COOL_Z + 0.02], [-0.22, 0.06, -0.14], [-0.17, 0.09, -0.09], [-0.15, 0.125, -0.05]], 0.005, mat.rubber));

    // —— 雾滴（实例化小球，加色混合）——
    const dMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    dMat.userData.shared = false;
    this.dropMesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), dMat, MAXD);
    this.dropMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.dropMesh.setColorAt(0, new THREE.Color(1, 1, 1));
    this.dropMesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.dropMesh.frustumCulled = false;
    this.dropMesh.count = 0;
    this.dropMesh.renderOrder = 3;
    this.root.add(this.dropMesh);

    // —— 运动轨迹 ——
    for (let i = 0; i < MAXP; i++) {
      const t = new Trail({ max: 240, color: 0xdff2ff, width: 1.3, opacity: 0.75, fade: true, minStep: 0.0012 });
      this.root.add(t.line);
      this._tracks.push({ busy: false, linger: 0, trail: t });
    }

    // —— 场矢量 ——
    const bArrow = new VectorArrow({ color: 0xffb454, radius: 0.0022, headLength: 0.022, headRadius: 0.007 });
    const eArrow = new VectorArrow({ color: 0x6fe6ff, radius: 0.0018, headLength: 0.016, headRadius: 0.0055 });
    this.root.add(bArrow.group, eArrow.group);
    this._arrows.push(bArrow, eArrow);

    // —— 空间标签 ——
    const L = this.ctx.labels;
    const world = (x, y, z) => _w.set(x, y + LAB.benchY, z);
    this.labSrc = L.add({
      text: () => {
        const pt = P.particleOf(this.params.source);
        if (pt.id === 'muon') return `宇宙线 μ 子 · E ≈ ${this.params.muonE.toFixed(1)} GeV`;
        return `放射源 · ${pt.short} · E₀ = ${this._th.E0.toFixed(2)} MeV`;
      },
      position: () => {
        if (this.params.source === 'muon') return world(0, CH_Y1 + 0.05, 0);
        const az = this.params.srcAz * DEG;
        const r = this.params.srcR * 0.01;
        return world(r * Math.cos(az), SLAB_Y + 0.04, r * Math.sin(az));
      },
      color: 'amber',
      offset: [0, -4],
    });
    this.labB = L.add({ text: () => `亥姆霍兹线圈 · B = ${this.params.B.toFixed(3)} T`, position: () => world(0, COIL_YT + 0.03, -0.2), color: 'cyan', offset: [0, -4] });
    this.labClear = L.add({ text: () => `清除电场 U = ${this.params.clearV.toFixed(0)} V`, position: () => world(0.1, CH_Y1 + 0.012, -0.06), color: 'white', cls: 'plain', offset: [0, -2] });
    this.labTrack = L.add({
      text: () => {
        const s = this.state;
        const pt = P.particleOf(s[I_LASTKIND]);
        const l = fmtLen(s[I_LASTS]);
        return `最近径迹：${pt.short} · 射程 ${l.value} ${l.unit}`;
      },
      position: () => world(0, CH_Y0 - 0.012, 0.14),
      color: 'green',
      offset: [0, -4],
    });
    this.labDrops = L.add({ text: () => `雾滴 ${Math.round(this.state[I_DROPS])} · 径迹率 ${this.state[I_RATE].toFixed(1)} /s`, position: () => world(0, 0.03, 0.29), color: 'white', cls: 'plain', offset: [0, -2] });
    this.labPS = L.add({ text: () => `励磁电源 · B = ${this.params.B.toFixed(3)} T`, position: () => world(PS_X, BASE_T + 0.1, PS_Z), color: 'cyan', offset: [0, -4] });
    this.labLamp = L.add({ text: () => '侧面照明灯带', position: () => world(LAMP_X, BASE_T + 0.085, LAMP_Z), color: 'white', cls: 'plain', offset: [0, -2] });
    this.labCool = L.add({ text: () => '干冰冷却 −78 °C', position: () => world(COOL_X, BASE_T + 0.125, COOL_Z), color: 'white', cls: 'plain', offset: [0, -2] });
    this._labels.push(this.labSrc, this.labB, this.labClear, this.labTrack, this.labDrops, this.labPS, this.labLamp, this.labCool);

    // —— 拖拽放射源托架：改变源的位置与方位 ——
    this.ctx.drag.add(this.srcHandle, {
      plane: () => this._dragPlane.setFromNormalAndCoplanarPoint(_v.set(0, 1, 0), _w.set(0, SLAB_Y + LAB.benchY, 0)),
      onStart: () => {
        this._wasPaused = this.ctx.app.sim.paused;
        this.ctx.app.sim.paused = true;
      },
      onDrag: (pt) => {
        const r = Math.hypot(pt.x, pt.z);
        const az = (Math.atan2(pt.z, pt.x) * 180) / Math.PI;
        this.setParam('srcR', Math.round(Math.min(10, Math.max(2, r * 100)) * 10) / 10);
        this.setParam('srcAz', Math.round(((az % 360) + 360) % 360));
      },
      onEnd: () => {
        this.ctx.app.sim.paused = this._wasPaused;
        this.ctx.app.ui.syncTransport();
      },
    });

    // —— 拖拽励磁电源旋钮：改变磁场 B ——
    this.ctx.drag.add(this.knob, {
      plane: () => this._dragPlane.setFromNormalAndCoplanarPoint(_v.set(0, 0, 1), _w.set(this.knob.position.x, this.knob.position.y + LAB.benchY, this.knob.position.z)),
      onStart: () => {
        this._wasPaused = this.ctx.app.sim.paused;
        this.ctx.app.sim.paused = true;
      },
      onDrag: (pt) => {
        const dx = pt.x - this.knob.position.x;
        const dy = pt.y - (this.knob.position.y + LAB.benchY);
        const ang = (Math.atan2(dx, dy) * 180) / Math.PI; // 0 = 正上方，顺时针为正
        const k = Math.min(1, Math.max(0, (ang + 150) / 300));
        this.setParam('B', Math.round(k * 100) * 0.005);
      },
      onEnd: () => {
        this.ctx.app.sim.paused = this._wasPaused;
        this.ctx.app.ui.syncTransport();
      },
    });
  }

  // ------------------------------------------------------------------ 物理
  _ensureTheory() {
    const q = this.params;
    const key = `${q.source}|${q.energy}|${q.muonE}|${q.pressure}|${q.B}`;
    if (key === this._thKey && this._th) return;
    this._thKey = key;
    const pt = P.particleOf(q.source);
    const p = q.pressure * 1000;
    let E0 = pt.id === 'muon' ? q.muonE * 1000 : q.energy;
    const clamped = E0 < pt.eMin || E0 > pt.eMax;
    E0 = Math.min(pt.eMax, Math.max(pt.eMin, E0));
    const pMom = P.relativisticMomentum(E0, pt.m);
    this._th = {
      pt,
      E0,
      clamped,
      p,
      dEdx: P.energyLossRate(pt, E0, p),
      range: pt.id === 'alpha' ? P.alphaRange(E0, p) : P.csdaRange(pt, E0, p),
      pMom,
      pMeV: P.momentumMeV(E0, pt.m),
      r: P.cyclotronRadius(pMom, pt.q, q.B),
      width: P.trackWidth(pt, E0, p),
      pairs: P.ionPairsPerMeter(pt, E0, p),
    };
    this._esKey = '';
  }

  /** 理论 E(s) 曲线 [s₀, E₀, s₁, E₁, …]（m, MeV） */
  esCurve(sMax, n = 160) {
    const th = this._th;
    const key = `${this._thKey}|${sMax.toFixed(4)}|${n}`;
    if (key === this._esKey && this._es) return this._es;
    const out = new Float64Array((n + 1) * 2);
    let E = th.E0;
    const ds = sMax / n;
    for (let i = 0; i <= n; i++) {
      out[i * 2] = i * ds;
      out[i * 2 + 1] = E;
      const S1 = P.totalLossRate(th.pt, Math.max(E, 1e-6), th.p);
      const E1 = Math.max(1e-6, E - S1 * ds);
      const S2 = P.totalLossRate(th.pt, E1, th.p);
      E = Math.max(0, E - 0.5 * (S1 + S2) * ds);
    }
    this._esKey = key;
    this._es = out;
    return out;
  }

  _initState() {
    this.allocState(N_STATE);
    const s = this.state;
    s[I_SEED] = 0x9e3779b9;
    this._env.s = s;
    this._ensureTheory();
    this._clearTrails();
  }

  _afterReset() {
    this._clearTrails();
    this._esKey = '';
  }

  _afterRestore() {
    this._clearTrails();
    this._esKey = '';
  }

  onSeek() {
    this._clearTrails();
  }

  _clearTrails() {
    for (const tr of this._tracks) {
      tr.busy = false;
      tr.linger = 0;
      tr.trail.reset();
    }
  }

  /** 发射一个粒子；返回槽位号（-1 表示没有空闲槽位） */
  _emit(s) {
    let slot = -1;
    for (let i = 0; i < MAXP; i++) {
      if (s[PBASE + i * P.PSTRIDE + P.OFF_ALIVE] < 0.5) {
        slot = i;
        break;
      }
    }
    if (slot < 0) return -1;
    const o = PBASE + slot * P.PSTRIDE;
    const q = this.params;
    const th = this._th;
    const pt = th.pt;
    const dir = this._dir;
    let x;
    let y;
    let z;
    if (pt.id === 'muon') {
      // 宇宙线：从腔体侧壁随机位置入射，近似水平并略带倾角
      const a = 2 * Math.PI * P.rnd(s, I_SEED);
      x = (CH_R - 0.004) * Math.cos(a);
      z = (CH_R - 0.004) * Math.sin(a);
      y = SLAB_Y + (P.rnd(s, I_SEED) - 0.5) * 0.03;
      const base = a + Math.PI + (P.rnd(s, I_SEED) - 0.5) * 0.7;
      const vt = (P.rnd(s, I_SEED) - 0.5) * 0.16;
      const cv = Math.cos(vt);
      dir[0] = Math.cos(base) * cv;
      dir[1] = Math.sin(vt);
      dir[2] = Math.sin(base) * cv;
    } else {
      const az = q.srcAz * DEG;
      const R = q.srcR * 0.01;
      x = R * Math.cos(az);
      z = R * Math.sin(az);
      y = SLAB_Y;
      P.sourceDirection(az, 0, pt.spread, P.rnd(s, I_SEED), P.rnd(s, I_SEED), dir);
    }
    const E0 = th.E0 * (1 + (P.rnd(s, I_SEED) - 0.5) * 0.02);
    for (let k = 0; k < P.PSTRIDE; k++) s[o + k] = 0;
    s[o + P.OFF_X] = x;
    s[o + P.OFF_Y] = y;
    s[o + P.OFF_Z] = z;
    s[o + P.OFF_DX] = dir[0];
    s[o + P.OFF_DY] = dir[1];
    s[o + P.OFF_DZ] = dir[2];
    s[o + P.OFF_E] = E0;
    s[o + P.OFF_E0] = E0;
    s[o + P.OFF_ALIVE] = 1;
    s[o + P.OFF_KIND] = pt.index;
    s[o + P.OFF_CURVE_EVERY] = P.expectedPath(pt, E0, th.p) / P.NCURVE;
    const tr = this._tracks[slot];
    tr.trail.reset();
    tr.busy = true;
    tr.linger = 0.6;
    return slot;
  }

  /** 径迹结束（停止或飞出腔体）后的测量与记录 */
  _finishTrack(s, o, code) {
    const q = this.params;
    const pt = P.particleOf(s[o + P.OFF_KIND]);
    const E0 = s[o + P.OFF_E0];
    const len = s[o + P.OFF_S];
    const w = P.measuredWidth(s, o);
    const npts = s[o + P.OFF_NPTS] | 0;
    let r = 0;
    let sgn = 0;
    if (npts >= 4 && Math.abs(q.B) > 1e-6) {
      const fit = P.fitCircle(s, npts, o + P.OFF_PTS);
      if (fit) {
        r = fit.r;
        sgn = fit.sgn;
      }
    }
    const pTrue = P.relativisticMomentum(E0, pt.m);
    const pMeas = P.momentumFromRadius(r, pt.q, q.B);
    s[I_LASTKIND] = pt.index;
    s[I_LASTW] = w;
    s[I_LASTR] = r * (sgn || 1);
    s[I_LASTP] = pMeas;
    s[I_LASTE0] = E0;
    s[I_LASTE] = s[o + P.OFF_E];
    s[I_LASTS] = len;
    const nc = Math.min(P.NCURVE, s[o + P.OFF_NCURVE] | 0);
    for (let i = 0; i < nc; i++) {
      s[CBASE + i * 2] = s[o + P.OFF_CURVE + i * 2];
      s[CBASE + i * 2 + 1] = s[o + P.OFF_CURVE + i * 2 + 1];
    }
    s[I_CN] = nc;
    s[I_CKIND] = pt.index;
    const p = this._th.p;
    this._log.push({
      t: this.time,
      kind: pt.id,
      E0,
      R: len,
      Rth: pt.id === 'alpha' ? P.alphaRange(E0, p) : P.csdaRange(pt, E0, p),
      len,
      w,
      r,
      sgn,
      pMeas,
      pTrue,
      pMeV: P.momentumMeV(E0, pt.m),
      B: q.B,
      p,
      stopped: code === 1,
    });
    if (this._log.length > 300) this._log.shift();
  }

  _step(h) {
    const q = this.params;
    this._ensureTheory();
    const s = this.state;
    const dt = h * q.speed;
    const env = this._env;
    env.p = q.pressure * 1000;
    env.sat = q.sat;
    env.clearV = q.clearV;
    env.dens = P.densityFactor(q.clearV);
    env.visScale = Math.min(1, Math.pow(A_REF / Math.max(1, q.activity), 0.85));

    // 发射
    s[I_ACC] += q.activity * dt;
    let emit = 0;
    while (s[I_ACC] >= 1) {
      s[I_ACC] -= 1;
      if (this._emit(s) >= 0) emit++;
    }

    // 推进在飞的粒子
    const ds = V_VIS * dt;
    let alive = 0;
    let ionStep = 0;
    for (let i = 0; i < MAXP; i++) {
      const o = PBASE + i * P.PSTRIDE;
      if (s[o + P.OFF_ALIVE] < 0.5) continue;
      const before = s[o + P.OFF_ION];
      let code = P.stepParticle(s, o, ds, q.B, env);
      ionStep += s[o + P.OFF_ION] - before;
      if (code === 0 && s[o + P.OFF_S] > MAX_PATH) code = 2;
      this._tracks[i].trail._push(s[o + P.OFF_X], s[o + P.OFF_Y], s[o + P.OFF_Z]);
      if (code !== 0) {
        this._finishTrack(s, o, code);
        s[o + P.OFF_ALIVE] = 0;
      } else alive++;
    }
    s[I_ALIVE] = alive;
    s[I_COUNT] += emit;
    s[I_ION] += ionStep;
    if (emit > 0) {
      // 放射源每放出一个粒子：一声很轻的"嗒"（活度高时由限频自动压低密度）
      this.ctx.audio?.click?.({ gain: 0.15, freq: 4300 + Math.random() * 400, key: 'cloudchamber', gap: 50 });
    }
    const k = Math.min(1, dt / 0.5);
    s[I_RATE] += (emit / dt - s[I_RATE]) * k;
    s[I_IONR] += (ionStep / dt - s[I_IONR]) * k;
    s[I_DROPS] = P.stepDroplets(s, DBASE, MAXD, dt, P.driftSpeed(q.clearV), CH_Y1);
  }

  // —— 操作 ——
  emitOne() {
    this._ensureTheory();
    const slot = this._emit(this.state);
    if (slot < 0) this.ctx.ui.toast('腔体内同时在飞的粒子已达上限，请稍候或降低活度', 'warn', 2600);
    else this.ctx.ui.toast(`已发射一个 ${this._th.pt.short} 粒子（E₀ = ${this._th.E0.toFixed(2)} MeV）`, 'info', 2200);
  }

  recordPoint() {
    const s = this.state;
    const pt = P.particleOf(s[I_LASTKIND]);
    if (!(s[I_COUNT] >= 1)) {
      this.ctx.ui.toast('还没有径迹可供记录，请先运行实验', 'warn', 2400);
      return;
    }
    const pMeV = P.momentumMeV(s[I_LASTE0], pt.m);
    const r = Math.abs(s[I_LASTR]);
    this._table.push({ kind: pt.id, E0: s[I_LASTE0], len: s[I_LASTS], w: s[I_LASTW], r, pMeV, B: this.params.B, pMeas: s[I_LASTP] });
    if (this._table.length > 200) this._table.shift();
    const l = fmtLen(s[I_LASTS]);
    this.ctx.ui.toast(`已记录：${pt.short} · E₀ = ${s[I_LASTE0].toFixed(2)} MeV · 射程 ${l.value} ${l.unit}`, 'info', 2600);
  }

  clearData() {
    this._table = [];
    this._log = [];
    this.ctx.ui.toast('已清除测量数据', 'info', 2000);
  }

  // ------------------------------------------------------------------ 画面同步
  sync(alpha, realDt = 1 / 60) {
    const s = this.state;
    const q = this.params;
    const drift = P.driftSpeed(q.clearV);
    const tab = this._dirTab;

    // 放射源托架
    const R = q.srcR * 0.01;
    const az = q.srcAz * DEG;
    this.srcGroup.rotation.y = -az;
    const rodLen = Math.max(0.02, CAR_X - R);
    this.srcRod.scale.set(rodLen, 1, 1);
    this.srcRod.position.set(R + rodLen / 2, SLAB_Y, 0);
    this.srcTip.position.set(R, SLAB_Y, 0);
    this.srcGlow.position.set(R, SLAB_Y, 0);
    this.srcHandle.position.set(R, SLAB_Y, 0);
    const isMuon = q.source === 'muon';
    this.srcRod.visible = !isMuon;
    this.srcTip.visible = !isMuon;
    this.srcGlow.visible = !isMuon;

    // 励磁电源旋钮
    this.knob.rotation.z = -((-150 + 300 * (q.B / 0.5)) * Math.PI) / 180;

    // 雾滴
    const arr = this.dropMesh.instanceMatrix.array;
    const col = this.dropMesh.instanceColor.array;
    const satK = 0.85 + 0.15 * Math.min(2, q.sat / 2);
    let k = 0;
    for (let i = 0; i < MAXD; i++) {
      const o = DBASE + i * P.DSTRIDE;
      const life = s[o + 4];
      if (!(life > 0)) continue;
      const age = this.s(o + 3, alpha);
      if (!(age >= 0) || age >= life) continue;
      const u = age / life;
      const sig = s[o + 5];
      const sp = P.trackSpread(sig, age);
      const x = s[o] + tab.dx[i] * sp;
      const y = s[o + 1] + tab.dy[i] * sp + drift * age;
      const z = s[o + 2] + tab.dz[i] * sp;
      const grow = Math.min(1, age / 0.1);
      const rr = DROPLET_R * satK * (0.7 + 0.6 * Math.min(1, sig / 1.5e-3)) * (0.55 + 0.6 * grow) * (1 - 0.5 * u * u);
      const m = k * 16;
      arr[m] = rr;
      arr[m + 1] = 0;
      arr[m + 2] = 0;
      arr[m + 3] = 0;
      arr[m + 4] = 0;
      arr[m + 5] = rr;
      arr[m + 6] = 0;
      arr[m + 7] = 0;
      arr[m + 8] = 0;
      arr[m + 9] = 0;
      arr[m + 10] = rr;
      arr[m + 11] = 0;
      arr[m + 12] = x;
      arr[m + 13] = y;
      arr[m + 14] = z;
      arr[m + 15] = 1;
      const kind = Math.max(0, Math.min(3, s[o + 6] | 0));
      const inten = (0.4 + 0.9 * grow) * (1 - u * u) * 1.45;
      const c3 = k * 3;
      col[c3] = DROP_COL[kind].r * inten;
      col[c3 + 1] = DROP_COL[kind].g * inten;
      col[c3 + 2] = DROP_COL[kind].b * inten;
      k++;
    }
    this.dropMesh.count = k;
    this.dropMesh.instanceMatrix.needsUpdate = true;
    this.dropMesh.instanceColor.needsUpdate = true;

    // 轨迹
    for (const tr of this._tracks) {
      if (!tr.busy) continue;
      tr.linger -= realDt;
      if (tr.linger <= 0) {
        tr.trail.reset();
        tr.busy = false;
      }
      tr.trail.update();
    }

    // 场矢量：磁场（竖直向上）与清除电场（竖直向下）
    const bArrow = this._arrows[0];
    if (q.B > 1e-4) bArrow.set(_v.set(0, CH_Y0 + 0.012, 0), _w.set(0, 0.03 + 0.17 * (q.B / 0.5), 0));
    else bArrow.set(_v, _w.set(0, 0, 0));
    const eArrow = this._arrows[1];
    if (q.clearV > 1) eArrow.set(_v.set(0.085, CH_Y1 - 0.014, 0.05), _w.set(0, -(0.02 + 0.07 * (q.clearV / 300)), 0));
    else eArrow.set(_v, _w.set(0, 0, 0));
  }

  onShowChange(key, v) {
    if (key === 'vectors') for (const a of this._arrows) a.setVisible(v);
    else if (key === 'trails') for (const t of this._tracks) t.trail.setVisible(v);
    else if (key === 'labels') for (const l of this._labels) l.setVisible(v);
  }

  // ------------------------------------------------------------------ 读数
  readouts() {
    const q = this.params;
    const th = this._th;
    const s = this.state;
    const pt = th.pt;
    const lastPt = P.particleOf(s[I_LASTKIND]);
    const range = fmtLen(th.range);
    const lastLen = fmtLen(s[I_LASTS]);
    const r = fmtLen(th.r);
    const list = [
      { label: '当前粒子种类', value: pt.label },
      { label: '源能量 E₀', value: th.E0 >= 1000 ? (th.E0 / 1000).toFixed(2) : th.E0.toFixed(2), unit: th.E0 >= 1000 ? 'GeV' : 'MeV', tone: th.clamped ? 'warn' : '' },
      { label: '理论射程 R', value: range.value, unit: range.unit },
      { label: '最近径迹：实测射程', value: lastLen.value, unit: lastLen.unit, tone: 'a' },
      { label: '最近径迹：剩余能量', value: s[I_LASTE] >= 1000 ? (s[I_LASTE] / 1000).toFixed(2) : s[I_LASTE].toFixed(3), unit: s[I_LASTE] >= 1000 ? 'GeV' : 'MeV' },
      { label: '最近径迹：种类', value: lastPt.short },
      { label: '阻止本领 −dE/dx', value: (th.dEdx / 100).toFixed(3), unit: 'MeV/cm' },
      { label: '电离密度', value: sci(th.pairs / 100, 2), unit: '对/cm' },
      { label: '相对论动量 p', value: th.pMeV >= 1000 ? (th.pMeV / 1000).toFixed(2) : th.pMeV.toFixed(3), unit: th.pMeV >= 1000 ? 'GeV/c' : 'MeV/c' },
      { label: '回旋半径 r = p/(qB)', value: isFinite(th.r) ? r.value : '∞', unit: isFinite(th.r) ? r.unit : '', tone: 'b' },
      { label: '由曲率反推的动量', value: s[I_LASTP] > 0 ? ((s[I_LASTP] * 299792458) / 1.602176634e-13).toFixed(3) : '—', unit: 'MeV/c', tone: 'good' },
      { label: '径迹宽度 σ', value: (th.width * 1e3).toFixed(2), unit: 'mm' },
      { label: '速度 v = βc', value: P.speedOf(th.E0, pt.m).toExponential(3), unit: 'm/s' },
      { label: '磁场 B', value: q.B.toFixed(3), unit: 'T' },
      { label: '清除电场 E = U/d', value: P.clearingField(q.clearV).toFixed(0), unit: 'V/m' },
      { label: '过饱和度', value: q.sat.toFixed(1), unit: '' },
      { label: '气体压强 p', value: q.pressure.toFixed(0), unit: 'kPa' },
      { label: '径迹计数率', value: s[I_RATE].toFixed(2), unit: 's⁻¹', tone: 'a' },
      { label: '存活雾滴数', value: String(Math.round(s[I_DROPS])), unit: '' },
      { label: '累计径迹数', value: String(Math.round(s[I_COUNT])), unit: '' },
      { label: '电离率', value: sci(s[I_IONR], 2), unit: '对/s' },
    ];
    return list;
  }

  series() {
    const q = this.params;
    const th = this._th;
    const s = this.state;
    return {
      B_T: q.B,
      source: q.source,
      E0_MeV: th.E0,
      activity_per_s: q.activity,
      pressure_kPa: q.pressure,
      saturation: q.sat,
      clearV_V: q.clearV,
      dEdx_MeV_per_cm: th.dEdx / 100,
      R_theory_cm: th.range * 100,
      p_MeV_per_c: th.pMeV,
      r_cm: isFinite(th.r) ? th.r * 100 : NaN,
      tracks: s[I_COUNT],
      rate_per_s: s[I_RATE],
      droplets: s[I_DROPS],
      last_len_cm: s[I_LASTS] * 100,
      last_r_cm: Math.abs(s[I_LASTR]) * 100,
      last_width_mm: s[I_LASTW] * 1e3,
      ion_rate_per_s: s[I_IONR],
    };
  }
}

export function create(ctx) {
  return new CloudChamberExperiment(ctx);
}
