// ============================================================================
// 实验 · 回旋加速器
// 传统教具难以呈现：离子在 D 形盒里的螺旋轨道、每次过缝隙的加速"台阶"、
// 失谐与相对论相位滑移，以及"回旋周期与速度无关"这一核心原理
//   · 物理内核：相对论 Boris 积分 + 缝隙场解析平均（见 physics.js）
//   · 画面：C 形铁轭电磁铁（上极靴与上线圈剖切）、玻璃真空室、两个 D 形铜电极、
//           离子源、引出偏转板与引出窗口、射频机箱与励磁电源（旋钮可拖拽）、真空泵
// ============================================================================
import * as THREE from 'three';
import { Experiment, DEG } from '../../core/experiment.js';
import { LinePlot, PhasePlot, PALETTE } from '../../core/plotting.js';
import { VectorArrow, Trail } from '../../core/interact.js';
import { drawnTexture } from '../../core/textures.js';
import { LAB } from '../../core/environment.js';
import { tubeCable } from '../../core/props.js';
import * as P from './physics.js';

export const meta = { id: 'cyclotron', name: '回旋加速器', en: 'CYCLOTRON', tagline: '磁场中的回旋与电场加速' };

const S = P.S;

// —— 器材尺寸（米；root 局部坐标：y = 0 为实验台面）——
const MID_Y = 0.3; // 中平面（离子运动平面）高度
const DEE_R = 0.5; // D 形盒内半径（可视的最大引出半径）
const DEE_Y0 = 0.252; // D 形盒底板下表面
const DEE_H = 0.09; // D 形盒高度
const CH_R = 0.58; // 真空室半径
const CH_Y0 = 0.152; // 真空室底
const CH_Y1 = 0.452; // 真空室顶
const POLE_R = 0.56; // 极靴半径
const COIL_R = 0.66; // 励磁线圈平均半径
const YOKE_W = 1.56; // 铁轭宽
const YOKE_D = 1.38; // 铁轭深
const YOKE_Z = -0.03; // 铁轭中心 z
const R_OUT = 0.72; // 引出后飞出真空室的判定半径
const V_VIS = 0.9; // 引出后飞行的显示速度（米/仿真秒，纯可视化）
const FLY_WAIT = 0.45; // 重新注入前的等待（仿真秒）
const E_COL = 0xffb454; // 缝隙电场箭头颜色
const B_COL = 0x8fa8ff; // 磁场箭头颜色
const ION_COLORS = [0x6fe6ff, 0x3ff0d0, 0xffb454, 0xff6fb5]; // 质子 / 氘核 / α / 电子
const E_X = [-0.4, -0.3, -0.2, -0.1, 0, 0.1, 0.2, 0.3, 0.4]; // 缝隙电场箭头位置
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();

/** 面板贴图：标题 + 副标题 + 大号读数 + 次要读数 */
function drawPanel(g, w, h, o) {
  g.fillStyle = '#03080d';
  g.fillRect(0, 0, w, h);
  g.strokeStyle = 'rgba(111,230,255,0.35)';
  g.lineWidth = 3;
  g.strokeRect(6, 6, w - 12, h - 12);
  g.textBaseline = 'middle';
  g.fillStyle = '#6fe6ff';
  g.font = '600 30px Bahnschrift, "Microsoft YaHei UI", sans-serif';
  g.fillText(o.title, 22, 38);
  g.font = '600 20px Bahnschrift, Consolas, sans-serif';
  g.fillStyle = 'rgba(190,225,245,0.75)';
  g.fillText(o.sub, 22, 70);
  g.fillStyle = o.color || '#7dffb0';
  g.font = '600 46px Bahnschrift, Consolas, sans-serif';
  g.fillText(o.big, 22, 126);
  g.fillStyle = '#ffb454';
  g.font = '600 34px Bahnschrift, Consolas, sans-serif';
  g.fillText(o.mid, 22, 180);
  g.fillStyle = 'rgba(111,230,255,0.6)';
  g.font = '600 18px Bahnschrift, Consolas, sans-serif';
  g.fillText(o.small, 22, 222);
}

/** 旋钮刻度盘贴图：−135° ~ +135° 范围，每 15° 一道刻度 */
function drawDial(g, w, h) {
  const cx = w / 2;
  const cy = h / 2;
  const R = w * 0.46;
  g.clearRect(0, 0, w, h);
  g.strokeStyle = '#9fe8ff';
  g.fillStyle = '#9fe8ff';
  g.lineCap = 'round';
  for (let deg = -135; deg <= 135; deg += 15) {
    const th = (deg * Math.PI) / 180;
    const major = deg % 45 === 0;
    const r0 = R * (major ? 0.76 : 0.84);
    const r1 = R * 0.96;
    g.globalAlpha = major ? 0.95 : 0.55;
    g.lineWidth = major ? 5 : 3;
    g.beginPath();
    g.moveTo(cx + r0 * Math.sin(th), cy - r0 * Math.cos(th));
    g.lineTo(cx + r1 * Math.sin(th), cy - r1 * Math.cos(th));
    g.stroke();
  }
  g.globalAlpha = 0.4;
  g.lineWidth = 3;
  g.beginPath();
  g.arc(cx, cy, R * 0.97, Math.PI * 0.25, Math.PI * 0.75);
  g.stroke();
  g.globalAlpha = 1;
}

/** 半圆盘截面：sign = +1 取 y_s ≥ h（场景 z ≤ −h），sign = −1 取 y_s ≤ −h */
function halfDiscShape(R, h, sign) {
  const a0 = Math.asin(Math.min(0.999, h / R));
  const sh = new THREE.Shape();
  sh.moveTo(R * Math.cos(a0), sign * h);
  sh.absarc(0, 0, R, sign > 0 ? a0 : -a0, sign > 0 ? Math.PI - a0 : -(Math.PI - a0), sign < 0);
  sh.lineTo(R * Math.cos(a0), sign * h);
  return sh;
}

/** 半圆盘柱体：挤出方向朝上，厚度 thickness */
function halfDiscGeo(R, h, sign, thickness) {
  const g = new THREE.ExtrudeGeometry(halfDiscShape(R, h, sign), { depth: thickness, bevelEnabled: false, curveSegments: 56 });
  g.rotateX(-Math.PI / 2); // 形状 y_s → 场景 −z，挤出方向 → +y
  return g;
}

export class CyclotronExperiment extends Experiment {
  constructor(ctx) {
    super(ctx);
    Object.assign(this, meta);
    this.physicsDt = 1 / 4000; // 0.25 ms 固定步长（物理时间 = 步长 × 时间流速）
    this.historyInterval = 1 / 120;
    this.sampleInterval = 1 / 120;
    this.camera = { position: [0.5, 2.65, 2.2], target: [0, 1.22, 0] };
    this.activePreset = 'proton'; // 默认参数即「质子共振」
    this.model = null;
    this._labels = [];
    this._panelSig = '';
    this.tips = [
      '拖拽射频机箱上的大旋钮调节 f_RF，拖拽励磁电源上的旋钮调节 B：旋钮按拖拽角度改变数值。',
      '共振（f_RF = f_c）时相位差保持恒定，离子每圈过缝隙两次，轨道半径逐圈增大直到被引出。',
      '点击"自动调谐到共振"可以一键把 f_RF 设为当前粒子与磁场下的回旋频率。',
      '把"时间流速"调大能更快看到离子被引出，调小则能看清每一圈的加速过程。',
      '打开"相对论修正"：能量升高后回旋频率下降，离子逐渐落后于射频相位，最终停在半路。',
      '再打开"等时性修正"：磁场随半径增大，离子重新保持共振——这就是等时性回旋加速器。',
      '改变射频电压 V₀：轨道半径增长得快慢不同，但回旋周期不变——这正是回旋加速器能连续加速的关键。',
    ];
  }

  // ------------------------------------------------------------------ 参数
  defineParams() {
    return [
      { key: 'species', label: '粒子种类', type: 'select', options: P.SPECIES.map((s, i) => ({ value: i, label: s.name })), value: 0, group: '粒子 · PARTICLES', reset: true, hint: '电荷与质量决定回旋频率' },
      { key: 'B', label: '磁感应强度 B', unit: 'T', min: 0.005, max: 2, value: 1.2, log: true, format: (v) => v.toFixed(3), group: '磁场 · MAGNET', reset: true, hint: '对数滑块：电子需用 0.01 T 量级' },
      { key: 'fRF', label: '射频频率 f_RF', unit: 'MHz', min: 0.5, max: 3000, value: P.resonanceMHz(0, 1.2), log: true, format: (v) => v.toFixed(3), group: '射频 · RF', reset: true, hint: '共振条件 f_RF = f_c' },
      { key: 'V0', label: '射频电压 V₀', unit: 'kV', min: 1, max: 300, value: 150, group: '射频 · RF', hint: '每次过缝隙最多获得 qV₀（不重置仿真）', onChange: () => this._rebuildModel() },
      { key: 'R', label: '引出半径 R', unit: 'm', min: 0.2, max: 0.5, step: 0.01, value: 0.4, group: '器材 · APPARATUS', reset: true, hint: '引出偏转板与引出窗口随之移动' },
      { key: 'rel', label: '相对论修正', type: 'toggle', value: false, group: '修正 · CORRECTIONS', reset: true, hint: 'ω_c = qB/(γm)：高能时相位滑移' },
      { key: 'iso', label: '等时性修正', type: 'toggle', value: false, group: '修正 · CORRECTIONS', reset: true, hint: '磁场随半径增大，保持共振' },
      { key: 'rate', label: '时间流速', unit: 'ns/s', min: 0.5, max: 2000, value: 200, log: true, format: (v) => (v < 10 ? v.toFixed(2) : v.toFixed(0)), group: '时间 · TIME', hint: '每秒仿真时间对应的物理时间' },
    ];
  }

  _set(o) {
    for (const [k, v] of Object.entries(o)) this.params[k] = v;
  }

  definePresets() {
    const res = (sp, B) => P.resonanceMHz(sp, B);
    return [
      { id: 'proton', name: '质子共振', desc: '质子 + B = 1.2 T，f_RF 恰等于回旋频率 18.29 MHz：相位差恒定，离子每圈过缝隙两次、每次获得约 150 keV，约 37 圈后轨道半径达到 0.40 m 被引出（11.2 MeV）。', apply: (e) => e._set({ species: 0, B: 1.2, fRF: res(0, 1.2), V0: 150, R: 0.4, rel: false, iso: false, rate: 200 }) },
      { id: 'detune', name: '失谐 20%', desc: 'f_RF 比回旋频率高 20%：离子每次过缝隙时射频相位都往后错开一点，能量忽增忽减，轨道半径始终到不了引出半径，最终在 D 形盒里打转或撞壁丢失。', apply: (e) => e._set({ species: 0, B: 1.2, fRF: 1.2 * res(0, 1.2), V0: 150, R: 0.4, rel: false, iso: false, rate: 200 }) },
      { id: 'deuteron', name: '氘核', desc: '氘核质量是质子的两倍：回旋频率减半（9.14 MHz），同样引出半径下最大能量也减半（5.5 MeV），而所需圈数基本不变——能量只取决于 q²B²R²/(2m)。', apply: (e) => e._set({ species: 1, B: 1.2, fRF: res(1, 1.2), V0: 150, R: 0.4, rel: false, iso: false, rate: 200 }) },
      { id: 'alpha', name: 'α 粒子', desc: 'α 粒子（4u、2e）的荷质比与氘核相同，因此回旋频率相同（9.14 MHz）；但电荷加倍，每次过缝隙获得双倍能量，圈数减半，引出能量 11.1 MeV。', apply: (e) => e._set({ species: 2, B: 1.2, fRF: res(2, 1.2), V0: 150, R: 0.4, rel: false, iso: false, rate: 200 }) },
      { id: 'electron', name: '电子', desc: '电子质量只有质子的 1/1836：回旋频率高达 280 MHz，一个周期只有 3.6 ns。注意电子带负电，回旋方向与正离子相反，引出窗口在另一侧。', apply: (e) => e._set({ species: 3, B: 0.01, fRF: res(3, 0.01), V0: 5, R: 0.15, rel: false, iso: false, rate: 20 }) },
      { id: 'slip', name: '相对论滑相', desc: '质子 + B = 2 T、打开相对论修正：能量升高后 γ 增大，回旋频率 qB/(γm) 下降，离子每圈都比射频慢一点点，相位差持续漂移；漂到反相后开始减速，轨道停在 0.26 m 左右再也到不了引出半径。', apply: (e) => e._set({ species: 0, B: 2, fRF: res(0, 2), V0: 300, R: 0.45, rel: true, iso: false, rate: 200 }) },
      { id: 'iso', name: '等时性回旋', desc: '在"相对论滑相"基础上打开等时性修正：磁场随半径增大 B(r) = B₀/√(1−(r/r_c)²)，恰好补偿 γ 的增长，回旋频率重新保持恒定，离子一路加速到引出半径（41.6 MeV）。', apply: (e) => e._set({ species: 0, B: 2, fRF: res(0, 2), V0: 300, R: 0.45, rel: true, iso: true, rate: 200 }) },
    ];
  }

  defineActions() {
    return [
      { id: 'tune', label: '自动调谐到共振', primary: true, hint: '把 f_RF 设为当前粒子与磁场下的回旋频率', run: (e) => e.tune() },
      { id: 'reinject', label: '重新注入离子', hint: '从离子源重新开始一轮加速', run: (e) => e.reinject() },
      { id: 'clear', label: '清空轨迹', run: (e) => e.clearTrails() },
    ];
  }

  defineTasks() {
    return [
      {
        id: 'tune',
        title: '调谐共振',
        prompt: '调节射频频率 f_RF，使它与回旋频率 f_c 的偏差小于 1%，并把离子加速到引出半径（引出动能 > 90% E_max）。',
        hint: '拖拽射频机箱上的大旋钮，或点击"自动调谐到共振"。共振时"相位差"读数保持不变。',
        explain: '回旋加速器要求射频周期等于离子的回旋周期：f_RF = f_c = qB/(2πm)。只有这样，离子每次回到缝隙时电场恰好反向，才能每次都被加速。偏差 1% 时每圈相位漂移 3.6°，几十圈后就会失谐。',
        check: (e) => {
          const det = Math.abs(e.detune());
          const tuned = det < 0.01;
          const hit = e.state[S.NEX] > 0 && e.state[S.EEXT] > 0.9 * e.model.Emax;
          return {
            done: tuned && hit,
            progress: (tuned ? 0.5 : 0.5 * Math.max(0, 1 - det / 0.2)) + (hit ? 0.5 : 0),
            note: tuned ? `已调谐（偏差 ${(det * 100).toFixed(2)}%）${hit ? ' · 已引出' : ' · 等待离子被引出'}` : `当前 f_RF 与 f_c 偏差 ${(det * 100).toFixed(2)}%`,
          };
        },
      },
      {
        id: 'emax',
        title: '验证最大能量',
        prompt: '在共振条件下把离子加速到引出半径，确认引出动能与 q²B²R²/(2m) 的偏差小于 3%。',
        hint: '关闭相对论修正与等时性修正（经典情形），用质子、氘核或 α 粒子；可改变 B 或 R 再试一次。',
        explain: '轨道半径 r = mv/(qB)，在引出半径 R 处有 v = qBR/m，于是 E_max = ½mv² = q²B²R²/(2m)。它只由 B、R 与粒子的荷质比决定，与射频电压无关——提高电压只能减少圈数，不能提高最终能量。',
        check: (e) => {
          const classical = !e.params.rel && !e.params.iso;
          const hit = e.state[S.NEX] > 0;
          const dev = hit ? Math.abs(e.state[S.EEXT] / e.model.Emax - 1) : 1;
          return {
            done: classical && hit && dev < 0.03,
            progress: (classical ? 0.3 : 0) + (hit ? 0.4 : 0) + (hit && dev < 0.03 ? 0.3 : 0),
            note: !classical ? '请先关闭相对论修正与等时性修正' : hit ? `引出能量 ${(e.state[S.EEXT] / P.E_CHARGE_MEV).toFixed(3)} MeV，与 E_max 偏差 ${(dev * 100).toFixed(2)}%` : '等待离子被引出',
          };
        },
      },
      {
        id: 'period',
        title: '周期与速度无关',
        prompt: '在共振条件下先让离子转几圈，再把射频电压 V₀ 改变 12% 以上（保持共振），确认回旋周期不变（偏差 < 1%）。',
        hint: '改变 V₀ 不会重置仿真：离子继续加速，轨道半径增长变快，但"回旋周期 T"读数不变。T 由离子两次同向进入同一 D 形盒之间的回旋相位测得。',
        explain: '回旋周期 T = 2πm/(qB) 与离子速度无关：速度快时轨道半径大、路程长，但周期不变。这正是回旋加速器能用固定频率的交变电场反复加速离子的原因。',
        check: (e) => {
          const s = e.state;
          const ok = s[S.V0A] > 0 && s[S.V0B] > 0;
          const dev = ok ? Math.abs(s[S.TA] / s[S.TB] - 1) : 1;
          return {
            done: ok && dev < 0.01,
            progress: ok ? (dev < 0.01 ? 1 : 0.6) : s[S.V0A] > 0 ? 0.3 : 0,
            note: ok ? `V₀ = ${(s[S.V0A] / 1e3).toFixed(0)} kV 时 T = ${(s[S.TA] * 1e9).toFixed(3)} ns；V₀ = ${(s[S.V0B] / 1e3).toFixed(0)} kV 时 T = ${(s[S.TB] * 1e9).toFixed(3)} ns（偏差 ${(dev * 100).toFixed(3)}%）` : s[S.V0A] > 0 ? '已测得一个周期，请改变射频电压 V₀ 后再测一次' : '等待测得第一个回旋周期',
          };
        },
      },
      {
        id: 'detune',
        title: '失谐',
        prompt: '让 f_RF 偏离回旋频率约 20%（15%–25%），确认离子无论转多少圈都到不了引出半径。',
        hint: '把 f_RF 调成 f_c 的 1.2 倍或 0.8 倍（"失谐 20%"预设即 1.2 倍），观察"轨道半径"图与"相位差"图。',
        explain: '失谐时离子每转一圈，射频相位就相对离子漂移 0.2×360° = 72°。几圈之后离子到达缝隙时电场已经变成减速方向，能量在 0 与几倍 qV₀ 之间来回振荡，轨道半径被限制在很小的范围内。',
        check: (e) => {
          const det = Math.abs(e.detune());
          const detuned = det > 0.15 && det < 0.25;
          const s = e.state;
          const stuck = s[S.NEX] === 0 && s[S.CROSS_ALL] >= 12 && s[S.RMAX] < e.params.R;
          return {
            done: detuned && stuck,
            progress: (detuned ? 0.5 : 0) + (s[S.NEX] === 0 ? 0.2 : 0) + (s[S.CROSS_ALL] >= 12 ? 0.3 : 0),
            note: !detuned ? `当前失谐 ${(det * 100).toFixed(1)}%，请调到 15%–25%` : s[S.NEX] > 0 ? '离子已被引出，请重置后再试' : `已过缝隙 ${s[S.CROSS_ALL]} 次，最大轨道半径 ${s[S.RMAX].toFixed(3)} m < R = ${e.params.R} m`,
          };
        },
      },
      {
        id: 'slip',
        title: '相对论滑相',
        prompt: '打开"相对论修正"（不要开等时性修正），让相位差漂移超过 90°，并观察离子再也到不了引出半径。',
        hint: '用"相对论滑相"预设，或把 B 调到 2 T、R 调到 0.45 m 后打开相对论修正。',
        explain: '相对论质量 m·γ 随能量增大，回旋频率 qB/(γm) 随之下降，离子每圈都比射频电场慢一点，相位差持续累积。漂移超过 90° 后离子开始被减速，能量不再增长——这就是经典回旋加速器无法把粒子加速到很高能量的原因。',
        check: (e) => {
          const q = e.params;
          const s = e.state;
          const on = q.rel && !q.iso;
          const drift = Math.abs(s[S.DPHI]) > 90 * DEG;
          return {
            done: on && drift && s[S.NEX] === 0 && s[S.CROSS_ALL] >= 12,
            progress: (on ? 0.4 : 0) + (drift ? 0.4 : 0) + (s[S.NEX] === 0 && s[S.CROSS_ALL] >= 12 ? 0.2 : 0),
            note: !on ? '请打开相对论修正并关闭等时性修正' : `当前相位差 ${(s[S.DPHI] / DEG).toFixed(0)}°，最大轨道半径 ${s[S.RMAX].toFixed(3)} m / R = ${q.R} m`,
          };
        },
      },
    ];
  }

  defineKnowledge() {
    return [
      {
        title: '回旋运动：周期与速度无关',
        html: `离子在匀强磁场中受洛伦兹力做匀速圆周运动：
        <div class="formula">qvB = mv²/r　→　r = mv/(qB)</div>
        <div class="formula">T = 2πr/v = 2πm/(qB)，f_c = qB/(2πm)</div>
        <b>回旋周期与离子速度无关</b>——速度大时轨道半径大、路程长，恰好同时到达。劳伦斯正是利用这一点，用固定频率的交变电场反复加速离子。`,
      },
      {
        title: '共振条件与每次加速',
        html: `两个 D 形盒之间的缝隙上加交变电压 <b>V(t) = V₀cos(2πf_RF·t)</b>。离子在 D 形盒内只受磁力（盒内电场为零，静电屏蔽），每转半圈回到缝隙一次，此时电场必须恰好反向：
        <div class="formula">共振条件：f_RF = f_c = qB/(2πm)</div>
        <div class="formula">每次过缝隙：ΔE = qV₀·cosΔφ；每圈加速两次</div>
        共振时相位差 Δφ 保持恒定，离子每次都获得接近 qV₀ 的能量，动能随时间呈<b>阶梯式上升</b>。`,
      },
      {
        title: '最大能量与加速圈数',
        html: `轨道半径逐圈增大，到引出半径 R 时被引出：
        <div class="formula">E_max = q²B²R²/(2m)</div>
        <div class="formula">圈数 N ≈ E_max/(2qV₀)</div>
        注意 <b>E_max 与射频电压 V₀ 无关</b>：提高电压只能减少圈数（缩短加速时间），不能提高最终能量。要提高能量只能加大 B 或 R——这就是回旋加速器越造越大的原因。`,
      },
      {
        title: '相位滑移与等时性回旋加速器',
        html: `速度接近光速时质量增大，回旋频率下降：
        <div class="formula">ω_c = qB/(γm)，γ = 1/√(1 − v²/c²)</div>
        离子每圈都比射频慢一点，<b>相位差持续漂移</b>；漂到反相后离子开始被减速，能量不再增长。解决办法是让磁场随半径增大：
        <div class="formula">等时性修正：B(r) = B₀/√(1 − (r/r_c)²)，r_c = mc/(qB₀)</div>
        此时 ω_c = qB(r)/(γm) ≈ qB₀/m 保持恒定，离子始终共振——这就是<b>等时性回旋加速器</b>。`,
      },
      {
        title: '为什么用 D 形盒',
        html: `D 形盒是<b>中空的铜质半圆盒</b>，两盒之间留一条窄缝。金属盒内部电场为零（静电屏蔽），离子在盒内只受洛伦兹力做圆周运动，不会被电场干扰；只有穿过缝隙时才被加速。缝隙沿径向，离子每转半圈就穿过一次，因此射频频率只需等于回旋频率。`,
      },
      {
        title: '数值方法',
        html: `本实验用 <b>Boris 算法</b>（带电粒子模拟的工业标准）做固定步长积分：纯磁场下它对速度做严格旋转，速率守恒到舍入误差。相对论情形把 γm 作为等效质量传入同一格式。缝隙内的电场在一个子步内按离子走过的区间取<b>解析平均</b>，保证每次过缝隙的能量增益精确等于 qV(t)，与步长无关；每个回旋周期不少于 600 个子步。`,
      },
    ];
  }

  defineExtensions() {
    return [
      { q: '为什么提高射频电压 V₀ 不能提高离子的最终能量？', a: '最终能量由引出半径决定：E_max = q²B²R²/(2m)。提高 V₀ 只是让每次过缝隙获得更多能量，圈数 N ≈ E_max/(2qV₀) 相应减少，离子更快到达引出半径。可以在"射频电压"里把 V₀ 从 150 kV 调到 300 kV：圈数减半，引出能量不变。' },
      { q: '把磁场 B 加倍，离子会怎样？', a: '回旋频率加倍（f_c ∝ B），轨道半径减半（r ∝ 1/B），最大能量变为 4 倍（E_max ∝ B²），而圈数 N ∝ B² 也会增加。注意必须同时把 f_RF 调到新的 f_c，否则立即失谐。' },
      { q: '为什么电子不适合用回旋加速器加速？', a: '电子质量极小，回旋频率比质子高 1836 倍，一个周期只有纳秒量级；而且电子很容易达到相对论速度（0.5 MeV 时 γ 已达 2），相位滑移非常严重。实际中电子用直线加速器或同步加速器。可以在"电子"预设里打开相对论修正观察滑相。' },
      { q: '失谐时离子会怎样？', a: '离子每次到达缝隙时射频相位都错开一点，能量忽增忽减，轨道半径在很小的范围内振荡，轨道中心还会慢慢漂移，最终撞到 D 形盒壁丢失。真实加速器里这些离子会打在真空室壁上产生中子，这就是"束流损失"。' },
      { q: '等时性修正为什么能让离子保持共振？', a: '共振要求 ω_c = qB/(γm) 恒定。让磁场随半径按 B(r) = B₀γ(r) 增大，γ 的增长恰好被 B 的增长抵消。代价是磁场不再均匀，磁铁必须做成扇形或螺旋形（Thomas 场），造价更高。' },
      { q: '离子源为什么要偏离机器中心？', a: '离子从缝隙中心出发时第一圈半径为 r₁ = √(2mV₀/|q|)/B，轨道圆心会偏离机器轴线 r₁。把离子源放在 x = −r₁ 处，所有轨道的圆心就都落在轴线上，螺旋才是"同心"的——真实加速器同样要调离子源位置做轨道对中。本实验的离子源位置随参数自动微调。' },
    ];
  }

  defineGraphs() {
    const mev = (e) => e.state[S.KIN] / P.E_CHARGE_MEV;
    return [
      new LinePlot({
        title: '离子动能（每次过缝隙阶梯上升）',
        window: 14,
        yLabel: 'MeV',
        xLabel: 't (s)',
        height: 150,
        series: [
          { label: '动能', color: PALETTE.cyan, get: mev },
          { label: '理论 E_max', color: PALETTE.amber, get: (e) => e.model.Emax / P.E_CHARGE_MEV },
        ],
      }),
      new LinePlot({
        title: '轨道半径（逐圈增大）',
        window: 14,
        yLabel: 'm',
        xLabel: 't (s)',
        height: 150,
        series: [
          { label: '轨道半径 r', color: PALETTE.teal, get: (e) => e.state[S.RAD] },
          { label: '引出半径 R', color: PALETTE.amber, get: (e) => e.params.R },
        ],
      }),
      new LinePlot({
        title: '相位差 Δφ（共振时恒定，滑相时漂移）',
        window: 14,
        yLabel: 'rad',
        xLabel: 't (s)',
        height: 150,
        series: [{ label: 'Δφ = θ − ω_RF·t', color: PALETTE.magenta, get: (e) => e.state[S.DPHI] }],
      }),
      new PhasePlot({
        title: '动能随圈数',
        xLabel: '圈数',
        yLabel: 'MeV',
        trail: 1600,
        height: 168,
        series: [{ label: '动能', color: PALETTE.green, x: (e) => e.state[S.CROSS] / 2, y: mev }],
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

  /** 一组铜绕组（若干层圆环叠成的线圈）；half = true 时只保留后半圈并补上端面 */
  _coil(yc, half) {
    const { mat } = this.ctx;
    // 绕组用较粗糙的铜，避免大面积高光过曝
    const coilMat = mat.std({ color: 0x9c6240, metalness: 1, roughness: 0.58 });
    const rows = [-0.038, 0, 0.038];
    const cols = [-0.026, 0.026];
    for (const dy of rows) {
      for (const dr of cols) {
        const geo = half ? new THREE.TorusGeometry(COIL_R + dr, 0.02, 12, 56, Math.PI).rotateX(-Math.PI / 2) : new THREE.TorusGeometry(COIL_R + dr, 0.02, 12, 72).rotateX(Math.PI / 2);
        const t = this._mesh(geo, coilMat);
        t.position.y = yc + dy;
        if (half) {
          for (const sx of [-1, 1]) {
            const cap = this._mesh(new THREE.CircleGeometry(0.02, 20), coilMat, false, false);
            cap.position.set(sx * (COIL_R + dr), yc + dy, 0);
          }
        }
      }
    }
    // 线圈骨架（上下两道绝缘环）
    for (const dy of [-0.066, 0.066]) {
      const geo = half ? new THREE.TorusGeometry(COIL_R, 0.008, 10, 56, Math.PI).rotateX(-Math.PI / 2) : new THREE.TorusGeometry(COIL_R, 0.008, 10, 72).rotateX(Math.PI / 2);
      const b = this._mesh(geo, mat.plasticBlack);
      b.position.y = yc + dy;
    }
  }

  build() {
    const { mat } = this.ctx;
    this.allocState(S.N_STATE);

    // —— C 形铁轭：底板 + 后立板 + 上半板（上半部分剖切，便于观察真空室）——
    const yoke = this._mesh(new THREE.BoxGeometry(YOKE_W, 0.09, YOKE_D), mat.blackAnodized);
    yoke.position.set(0, 0.045, YOKE_Z);
    const back = this._mesh(new THREE.BoxGeometry(YOKE_W, 0.57, 0.05), mat.blackAnodized);
    back.position.set(0, 0.375, YOKE_Z - YOKE_D / 2 + 0.025);
    const top = this._mesh(new THREE.BoxGeometry(YOKE_W, 0.09, 0.69), mat.blackAnodized);
    top.position.set(0, 0.615, YOKE_Z - YOKE_D / 2 + 0.345);
    const boltGeo = new THREE.CylinderGeometry(0.012, 0.012, 0.012, 6);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const b = this._mesh(boltGeo, mat.chrome);
      b.position.set(sx * (YOKE_W / 2 - 0.05), 0.096, YOKE_Z + sz * (YOKE_D / 2 - 0.05));
    }

    // —— 下极靴、下线圈 ——
    const pole = this._mesh(new THREE.CylinderGeometry(POLE_R, POLE_R, 0.05, 72), mat.darkMetal);
    pole.position.y = 0.115;
    this._coil(0.215, false);

    // —— 真空室：玻璃圆筒 + 顶盖 + 上下法兰 ——
    const floor = this._mesh(new THREE.CylinderGeometry(CH_R, CH_R, 0.012, 72), mat.darkMetal);
    floor.position.y = CH_Y0 - 0.006;
    const glassMat = mat.glass.clone();
    glassMat.userData.shared = false;
    glassMat.opacity = 0.075;
    glassMat.envMapIntensity = 0.6;
    glassMat.side = THREE.FrontSide;
    const glass = this._mesh(new THREE.CylinderGeometry(CH_R, CH_R, CH_Y1 - CH_Y0, 80, 1, true), glassMat, false, false);
    glass.position.y = (CH_Y0 + CH_Y1) / 2;
    glass.renderOrder = 5;
    const lid = this._mesh(new THREE.CircleGeometry(CH_R, 80).rotateX(-Math.PI / 2), glassMat, false, false);
    lid.position.y = CH_Y1;
    lid.renderOrder = 5;
    for (const y of [CH_Y0, CH_Y1]) {
      const fl = this._mesh(new THREE.TorusGeometry(CH_R, 0.011, 12, 96).rotateX(Math.PI / 2), mat.steel);
      fl.position.y = y;
      for (let k = 0; k < 16; k++) {
        const a = (k / 16) * Math.PI * 2 + Math.PI / 16;
        const b = this._mesh(boltGeo, mat.chrome);
        b.position.set((CH_R + 0.016) * Math.cos(a), y, (CH_R + 0.016) * Math.sin(a));
      }
    }

    // —— 两个 D 形铜电极（敞口盒：底板 + 弧形外壁 + 缝隙直边 + 上沿）——
    // 直边在中心留出缺口，供离子源穿过
    const deeMat = mat.std({ color: 0xb0683a, metalness: 1, roughness: 0.48 });
    deeMat.userData.shared = false;
    const wallProfile = [new THREE.Vector2(DEE_R - 0.008, 0), new THREE.Vector2(DEE_R, 0), new THREE.Vector2(DEE_R, DEE_H), new THREE.Vector2(DEE_R - 0.008, DEE_H), new THREE.Vector2(DEE_R - 0.008, 0)];
    const chord = 2 * Math.sqrt(DEE_R * DEE_R - 0.006 * 0.006);
    const NOTCH = 0.04; // 中心缺口半宽
    const segLen = chord / 2 - NOTCH;
    for (const sign of [1, -1]) {
      // sign = +1：场景 z ≤ −0.006（后盒）；sign = −1：场景 z ≥ +0.006（前盒）
      const bottom = this._mesh(halfDiscGeo(DEE_R, 0.006, sign, 0.008), deeMat);
      bottom.position.y = DEE_Y0;
      const phi0 = sign > 0 ? Math.PI / 2 : -Math.PI / 2;
      const wall = this._mesh(new THREE.LatheGeometry(wallProfile, 56, phi0, Math.PI), mat.copper);
      wall.position.y = DEE_Y0;
      for (const sx of [-1, 1]) {
        const edge = this._mesh(new THREE.BoxGeometry(segLen, DEE_H, 0.005), mat.copper);
        edge.position.set(sx * (NOTCH + segLen / 2), DEE_Y0 + DEE_H / 2, -sign * 0.0055);
        const rimEdge = this._mesh(new THREE.BoxGeometry(segLen, 0.008, 0.009), mat.copper);
        rimEdge.position.set(sx * (NOTCH + segLen / 2), DEE_Y0 + DEE_H, -sign * 0.0055);
      }
      const rimGeo = new THREE.TorusGeometry(DEE_R, 0.005, 10, 64, Math.PI).rotateX(sign > 0 ? -Math.PI / 2 : Math.PI / 2);
      const rim = this._mesh(rimGeo, mat.copper);
      rim.position.y = DEE_Y0 + DEE_H;
    }

    // —— 中心离子源（悬在 D 形盒上方，探针穿过缝隙；位置随参数微调使轨道圆心落在轴线上）——
    this.source = new THREE.Group();
    this.root.add(this.source);
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.085, 20), mat.ceramic);
    tube.position.y = DEE_Y0 + DEE_H + 0.0475;
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.019, 0.012, 20), mat.brass);
    collar.position.y = DEE_Y0 + DEE_H + 0.092;
    const needle = new THREE.Mesh(new THREE.CylinderGeometry(0.0024, 0.0024, DEE_H - 0.04, 10), mat.steel);
    needle.position.y = MID_Y + (DEE_H - 0.04) / 2 + 0.004;
    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.0075, 16, 12), mat.glow(0xfff0d8, 1.8));
    tip.position.y = MID_Y;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.021, 0.0022, 8, 32).rotateX(Math.PI / 2), mat.glow(0x58dcff, 1.4));
    ring.position.y = MID_Y;
    this.source.add(tube, collar, needle, tip, ring);
    for (const o of this.source.children) o.castShadow = o !== tip && o !== ring;

    // —— 引出偏转板（位置随引出半径 R 移动）——
    this.defl = new THREE.Group();
    this.root.add(this.defl);
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.005, 0.07, 0.15), mat.copper);
    plate.position.set(0.014, MID_Y, 0);
    const stay = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.022, 0.024), mat.brass);
    stay.position.set(0.03, DEE_Y0 + 0.011, 0);
    this.defl.add(plate, stay);
    for (const o of this.defl.children) o.castShadow = true;

    // —— 引出窗口（正、负离子各一个）：束流沿切线飞出，窗口轴线即束流方向 ——
    // ports[0]：正离子用（场景 +z 一侧）；ports[1]：负离子用（场景 −z 一侧）
    this.ports = [-1, 1].map((sign) => {
      const g = new THREE.Group();
      const tubeM = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.034, 0.09, 24).rotateZ(Math.PI / 2), mat.steel);
      tubeM.position.set(0.02, 0, 0);
      const flange = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.052, 0.012, 28).rotateZ(Math.PI / 2), mat.darkMetal);
      flange.position.set(0.068, 0, 0);
      const win = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.004, 24).rotateZ(Math.PI / 2), mat.std({ color: 0x05080c, metalness: 0.3, roughness: 0.25 }));
      win.position.set(0.076, 0, 0);
      for (const o of [tubeM, flange, win]) {
        o.castShadow = true;
        g.add(o);
      }
      g.userData.sign = sign;
      this.root.add(g);
      return g;
    });

    // —— 上极靴与上线圈（剖切，只保留后半圈）——
    const upPole = this._mesh(halfDiscGeo(POLE_R, 0, 1, 0.11), mat.darkMetal);
    upPole.position.y = 0.46;
    this._coil(0.5, true);

    // —— 射频振荡器机箱 ——
    const RF_X = -0.98;
    const RF_Z = 0.28;
    const rfBody = this._mesh(new THREE.BoxGeometry(0.36, 0.2, 0.26), mat.plasticBlack);
    rfBody.position.set(RF_X, 0.1, RF_Z);
    const rfTop = this._mesh(new THREE.BoxGeometry(0.33, 0.008, 0.23), mat.aluminum);
    rfTop.position.set(RF_X, 0.204, RF_Z);
    this.rfTex = drawnTexture((g, w, h) => drawPanel(g, w, h, { title: '射频振荡器', sub: 'RF OSCILLATOR', big: '', mid: '', small: '' }), { w: 512, h: 256 });
    const rfPanel = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.1), new THREE.MeshBasicMaterial({ map: this.rfTex, color: new THREE.Color(1.4, 1.4, 1.4) }));
    rfPanel.position.set(RF_X - 0.06, 0.125, RF_Z + 0.1305);
    this.root.add(rfPanel);
    this.knobRf = this._knob(RF_X + 0.105, 0.115, RF_Z + 0.13, 0.032);
    for (const dx of [0.03, 0.105]) {
      const k = this._mesh(new THREE.CylinderGeometry(0.012, 0.014, 0.014, 18).rotateX(Math.PI / 2), mat.steel);
      k.position.set(RF_X + dx, 0.04, RF_Z + 0.137);
    }
    const bnc = this._mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.022, 12).rotateX(Math.PI / 2), mat.brass);
    bnc.position.set(RF_X - 0.13, 0.04, RF_Z + 0.14);

    // —— 励磁电源机箱 ——
    const PSU_X = 0.98;
    const PSU_Z = 0.28;
    const psuBody = this._mesh(new THREE.BoxGeometry(0.36, 0.22, 0.26), mat.plasticBlack);
    psuBody.position.set(PSU_X, 0.11, PSU_Z);
    const psuTop = this._mesh(new THREE.BoxGeometry(0.33, 0.008, 0.23), mat.aluminum);
    psuTop.position.set(PSU_X, 0.224, PSU_Z);
    this.psuTex = drawnTexture((g, w, h) => drawPanel(g, w, h, { title: '励磁电源', sub: 'MAGNET PSU', big: '', mid: '', small: '' }), { w: 512, h: 256 });
    const psuPanel = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.1), new THREE.MeshBasicMaterial({ map: this.psuTex, color: new THREE.Color(1.4, 1.4, 1.4) }));
    psuPanel.position.set(PSU_X + 0.06, 0.135, PSU_Z + 0.1305);
    this.root.add(psuPanel);
    this.knobB = this._knob(PSU_X - 0.105, 0.125, PSU_Z + 0.13, 0.032);
    for (const dx of [-0.105, -0.03]) {
      const k = this._mesh(new THREE.CylinderGeometry(0.012, 0.014, 0.014, 18).rotateX(Math.PI / 2), mat.steel);
      k.position.set(PSU_X + dx, 0.045, PSU_Z + 0.137);
    }
    const led = this._mesh(new THREE.SphereGeometry(0.006, 12, 8), mat.glow(0x7dffb0, 1.5), false, false);
    led.position.set(PSU_X + 0.14, 0.19, PSU_Z + 0.132);

    // —— 真空泵与抽气管 ——
    const PX = -0.98;
    const PZ = -0.42;
    const pump = this._mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.14, 36), mat.darkMetal);
    pump.position.set(PX, 0.07, PZ);
    const pumpHead = this._mesh(new THREE.CylinderGeometry(0.045, 0.07, 0.04, 36), mat.steel);
    pumpHead.position.set(PX, 0.16, PZ);
    const pumpFlange = this._mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.03, 24), mat.chrome);
    pumpFlange.position.set(PX, 0.195, PZ);
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2;
      const fin = this._mesh(new THREE.BoxGeometry(0.012, 0.11, 0.03), mat.aluminum);
      fin.position.set(PX + 0.078 * Math.cos(a), 0.07, PZ + 0.078 * Math.sin(a));
      fin.rotation.y = -a + Math.PI / 2;
    }
    this.root.add(
      tubeCable(
        [
          [PX, 0.21, PZ],
          [PX + 0.03, 0.29, PZ + 0.03],
          [-0.76, 0.31, -0.3],
          [-0.62, 0.3, -0.2],
          [-0.555, 0.3, -0.165],
        ],
        0.013,
        mat.steel,
        { segments: 48, radial: 12 }
      )
    );
    const port = this._mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.03, 20).rotateZ(Math.PI / 2), mat.chrome);
    port.position.set(-0.575, 0.3, -0.17);
    port.rotation.y = -0.29;

    // —— 线缆：射频 → 两个 D 形盒；励磁电源 → 线圈 ——
    const feed = [
      [-0.5, 0.34, 0.295],
      [-0.34, 0.34, 0.47],
    ];
    const rfCables = [
      [
        [RF_X - 0.13, 0.04, RF_Z + 0.15],
        [-1.06, 0.02, 0.5],
        [-0.86, 0.02, 0.56],
        [-0.64, 0.2, 0.42],
        feed[0],
      ],
      [
        [RF_X - 0.1, 0.04, RF_Z + 0.15],
        [-1.0, 0.02, 0.56],
        [-0.76, 0.02, 0.62],
        [-0.46, 0.2, 0.56],
        feed[1],
      ],
    ];
    for (const pts of rfCables) {
      this.root.add(tubeCable(pts, 0.006, mat.rubber, { segments: 48, radial: 8 }));
      const f = this._mesh(new THREE.BoxGeometry(0.026, 0.026, 0.026), mat.brass);
      const p = pts[pts.length - 1];
      f.position.set(p[0] * 1.02, p[1], p[2] * 1.02);
    }
    const psuCables = [
      [
        [PSU_X - 0.08, 0.06, PSU_Z - 0.13],
        [0.92, 0.02, 0.02],
        [0.86, 0.02, -0.2],
        [0.75, 0.14, -0.26],
        [0.665, 0.215, -0.22],
      ],
      [
        [PSU_X - 0.02, 0.06, PSU_Z - 0.13],
        [1.0, 0.02, -0.04],
        [0.9, 0.02, -0.34],
        [0.71, 0.14, -0.42],
        [0.6, 0.215, -0.36],
      ],
    ];
    for (const pts of psuCables) {
      this.root.add(tubeCable(pts, 0.009, mat.rubber, { segments: 48, radial: 10 }));
      const p = pts[pts.length - 1];
      const lug = this._mesh(new THREE.BoxGeometry(0.03, 0.022, 0.03), mat.brass);
      lug.position.set(p[0], p[1], p[2]);
    }

    // —— 离子：发光小球 + 光晕 ——
    this.ionCore = new THREE.Mesh(new THREE.SphereGeometry(0.0115, 24, 16), mat.glow(0x6fe6ff, 3.2));
    this.ionCore.material.userData.shared = false;
    this.ionHalo = new THREE.Mesh(
      new THREE.SphereGeometry(0.026, 20, 14),
      new THREE.MeshBasicMaterial({ color: 0x6fe6ff, transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false })
    );
    this.ion = new THREE.Group();
    this.ion.add(this.ionCore, this.ionHalo);
    this.root.add(this.ion);

    // —— 矢量箭头：缝隙电场（一排）、磁场（竖直）、离子速度 ——
    this.eArrows = E_X.map(() => new VectorArrow({ color: E_COL, radius: 0.0032, headLength: 0.016, headRadius: 0.0085, intensity: 1.6 }));
    this.bArrows = [];
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2 + Math.PI / 8;
      const arr = new VectorArrow({ color: B_COL, radius: 0.0036, headLength: 0.02, headRadius: 0.0095, intensity: 1.2 });
      arr.userData = { x: 0.545 * Math.cos(a), z: 0.545 * Math.sin(a) };
      this.bArrows.push(arr);
    }
    this.velArrow = new VectorArrow({ color: 0xffffff, radius: 0.0028, headLength: 0.022, headRadius: 0.0075, intensity: 1.4 });
    for (const a of this.eArrows) this.root.add(a.group);
    for (const a of this.bArrows) this.root.add(a.group);
    this.root.add(this.velArrow.group);

    // —— 轨迹：当前离子 + 上一轮离子的"残影" ——
    this.trail = new Trail({ max: 6000, color: ION_COLORS[0], width: 2.2, fade: true, minStep: 0.008 });
    this.ghost = new Trail({ max: 6000, color: ION_COLORS[0], width: 1.5, fade: true, minStep: 0, opacity: 0.5 });
    this.root.add(this.trail.line, this.ghost.line);

    // —— 空间标签（世界坐标）——
    const L = this.ctx.labels;
    const world = (x, y, z) => _w.set(x, y + LAB.benchY, z);
    this.labIon = L.add({ text: () => `E = ${(this.state[S.KIN] / P.E_CHARGE_MEV).toFixed(2)} MeV · r = ${this.state[S.RAD].toFixed(3)} m`, position: () => world(this.ion.position.x, MID_Y + 0.075, this.ion.position.z), color: 'cyan', cls: 'plain', offset: [0, -6] });
    this.labDee = L.add({ text: () => `D 形盒 · 引出半径 R = ${this.params.R.toFixed(2)} m`, position: () => world(0, 0.72, -0.2), color: 'white', cls: 'plain', offset: [0, -4] });
    this.labSource = L.add({ text: () => `离子源 · ${this.model.sp.name}`, position: () => world(this.model.srcX, 0.475, 0), color: 'amber', cls: 'plain', offset: [0, -4] });
    this.labRf = L.add({ text: () => `f_RF = ${this.params.fRF.toFixed(3)} MHz`, position: () => world(RF_X, 0.26, RF_Z), color: 'green', cls: 'plain', offset: [0, -4] });
    this.labPsu = L.add({ text: () => `B = ${this.params.B.toFixed(3)} T`, position: () => world(PSU_X, 0.28, PSU_Z), color: 'green', cls: 'plain', offset: [0, -4] });
    this.labPump = L.add({ text: '涡轮分子泵', position: () => world(PX, 0.27, PZ), color: 'white', cls: 'plain', offset: [0, -4] });
    this.labExt = L.add({
      text: () => (this.state[S.NEX] > 0 ? `已引出 ${(this.state[S.EEXT] / P.E_CHARGE_MEV).toFixed(2)} MeV` : '引出窗口'),
      position: () => {
        const p = this.ports[this.model.q > 0 ? 0 : 1];
        return world(p.position.x, MID_Y + 0.11, p.position.z - p.userData.sign * 0.1);
      },
      color: 'amber',
      offset: [0, -6],
    });
    this._labels.push(this.labIon, this.labDee, this.labSource, this.labRf, this.labPsu, this.labPump, this.labExt);

    // —— 拖拽旋钮：以旋钮中心为圆心、按拖拽角度改变数值 ——
    const faceZ = RF_Z + 0.13 + 0.02; // 旋钮端面所在的平面（世界坐标 z）
    const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -faceZ);
    this._bindKnob(this.knobRf, 'fRF', plane);
    this._bindKnob(this.knobB, 'B', plane);
  }

  /** 旋钮：圆柱 + 指示线 + 刻度盘；返回 group（绕 z 轴旋转表示数值） */
  _knob(x, y, z, r) {
    const { mat } = this.ctx;
    const g = new THREE.Group();
    g.position.set(x, y, z);
    const body = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.92, r, 0.024, 32).rotateX(Math.PI / 2), mat.steel);
    body.position.z = 0.012;
    body.castShadow = true;
    const skirt = new THREE.Mesh(new THREE.CylinderGeometry(r * 1.12, r * 1.12, 0.006, 32).rotateX(Math.PI / 2), mat.darkMetal);
    skirt.position.z = 0.003;
    const mark = new THREE.Mesh(new THREE.BoxGeometry(0.0045, r * 0.62, 0.004), mat.glow(0xffd9a0, 1.2));
    mark.position.set(0, r * 0.42, 0.025);
    // 刻度盘（面板上的环形刻度）
    if (!this.dialTex) this.dialTex = drawnTexture(drawDial, { w: 256, h: 256 });
    const dial = new THREE.Mesh(new THREE.RingGeometry(r * 1.22, r * 1.86, 48), new THREE.MeshBasicMaterial({ map: this.dialTex, transparent: true, opacity: 0.7, depthWrite: false }));
    dial.position.z = 0.0015;
    g.add(body, skirt, mark, dial);
    g.userData = { r, mark, hit: null };
    // 不可见的拾取体（比旋钮略大，便于拖拽）
    const hit = new THREE.Mesh(new THREE.CylinderGeometry(r * 1.35, r * 1.35, 0.04, 20).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ visible: false }));
    hit.position.z = 0.016;
    g.add(hit);
    g.userData.hit = hit;
    this.root.add(g);
    return g;
  }

  _bindKnob(knob, key, plane) {
    const def = this.paramDefs.find((d) => d.key === key);
    const cx = knob.position.x;
    const cy = knob.position.y + LAB.benchY;
    this.ctx.drag.add(knob.userData.hit, {
      plane,
      keepOffset: false,
      onStart: () => {
        this._wasPaused = this.ctx.app.sim.paused;
        this.ctx.app.sim.paused = true;
      },
      onDrag: (pt) => {
        // 指针相对旋钮中心的角度：正上方为 0，向右为正；扫过 −135° ~ +135°
        const th = Math.atan2(pt.x - cx, pt.y - cy);
        const lim = 135 * DEG;
        const a = Math.max(-lim, Math.min(lim, th));
        const frac = (a + lim) / (2 * lim);
        const v = def.log ? def.min * (def.max / def.min) ** frac : def.min + (def.max - def.min) * frac;
        this.setParam(key, v);
        this._syncKnob(knob, key);
      },
      onEnd: () => {
        this.ctx.app.sim.paused = this._wasPaused;
        this.ctx.app.ui.syncTransport();
      },
      onHover: (on) => knob.userData.mark.material.color.set(0xffd9a0).multiplyScalar(on ? 2.4 : 1.2),
    });
  }

  /** 让旋钮的指示线指向当前数值对应的角度 */
  _syncKnob(knob, key) {
    const def = this.paramDefs.find((d) => d.key === key);
    const v = this.params[key];
    const frac = def.log ? Math.log(v / def.min) / Math.log(def.max / def.min) : (v - def.min) / (def.max - def.min);
    knob.rotation.z = 135 * DEG - 2 * 135 * DEG * frac; // 指示线从左下（最小）顺时针扫到右下（最大）
  }

  /** 依据参数重排器材：离子源位置、引出偏转板、引出窗口、离子颜色 */
  _layout() {
    const q = this.params;
    const m = this.model;
    this.source.position.x = m.srcX;
    this.defl.position.x = q.R;
    // 引出窗口：离子从 (R, 0) 沿切线（∓y）飞出，与真空室壁的交点即窗口位置
    const hz = Math.sqrt(Math.max(0, CH_R * CH_R - q.R * q.R));
    for (const p of this.ports) {
      const sg = p.userData.sign; // −1 → 场景 +z（正离子）；+1 → 场景 −z（负离子）
      p.position.set(q.R, MID_Y, -sg * hz);
      p.rotation.y = (sg * Math.PI) / 2;
    }
    const col = ION_COLORS[q.species] || ION_COLORS[0];
    this.ionCore.material.color.set(col).multiplyScalar(3.2);
    this.ionHalo.material.color.set(col);
    this.trail.baseColor.set(col);
    this.trail._dirty = true;
    this.ghost.baseColor.set(col).multiplyScalar(0.55);
    this.ghost._dirty = true;
    this._syncKnob(this.knobRf, 'fRF');
    this._syncKnob(this.knobB, 'B');
  }

  // ------------------------------------------------------------------ 物理
  /** 由当前参数重建模型（不改变状态：用于不需要重置仿真的参数，如射频电压） */
  _rebuildModel() {
    const q = this.params;
    this.model = P.makeModel({ species: q.species, B: q.B, V0: q.V0 * 1e3, fRF: q.fRF * 1e6, R: q.R, rel: q.rel, iso: q.iso });
    this._panelSig = '';
    this._layout();
  }

  _initState() {
    const q = this.params;
    this.model = P.makeModel({ species: q.species, B: q.B, V0: q.V0 * 1e3, fRF: q.fRF * 1e6, R: q.R, rel: q.rel, iso: q.iso });
    this.state.fill(0);
    P.inject(this.model, this.state);
    this._panelSig = '';
    this._layout();
  }

  _afterReset() {
    this.trail?.reset();
    this.ghost?.reset();
  }

  _afterRestore() {
    this.trail?.reset();
    this.ghost?.reset();
  }

  onSeek() {
    this.trail?.reset();
    this.ghost?.reset();
  }

  /** 把当前螺旋轨迹转存为"上一轮残影"，并清空当前轨迹 */
  _swapTrails() {
    const a = this.trail;
    const b = this.ghost;
    b.reset();
    const n = a.n;
    const start = (a.head - n + a.max) % a.max;
    const keep = b.minStep;
    b.minStep = 0;
    for (let k = 0; k < n; k++) {
      const i = ((start + k) % a.max) * 3;
      b._push(a.pts[i], a.pts[i + 1], a.pts[i + 2]);
    }
    b.minStep = keep;
    a.reset();
  }

  _reinject() {
    P.inject(this.model, this.state);
    this.prev.set(this.state); // 避免插值把离子画在"飞出位置"与"离子源"之间
    this._swapTrails();
  }

  _step(h) {
    const s = this.state;
    const dtPhys = h * this.params.rate * 1e-9; // 仿真秒 → 物理秒
    const st = s[S.STATUS];
    const st0 = st;
    if (st < 0.5) {
      P.advance(this.model, s, dtPhys);
      if (s[S.STATUS] > 1.5) s[S.REINJ] = FLY_WAIT; // 离子丢失：稍后重新注入
    } else if (st < 1.5) {
      // 引出后沿切线匀速飞出真空室（纯可视化：按仿真时间匀速，便于看清）
      const sp = Math.hypot(s[S.VX], s[S.VY]) || 1;
      const k = (V_VIS * h) / sp;
      s[S.X] += s[S.VX] * k;
      s[S.Y] += s[S.VY] * k;
      s[S.FLY_T] += h;
      if (Math.hypot(s[S.X], s[S.Y]) > R_OUT || s[S.FLY_T] > 2.5) {
        s[S.STATUS] = 2;
        s[S.REINJ] = FLY_WAIT;
      }
    } else {
      s[S.REINJ] -= h;
      if (s[S.REINJ] <= 0) this._reinject();
    }
    // 轨迹按物理步采样（离子每帧可走过十几厘米，只在渲染帧采样会把圆画成多边形）
    if (s[S.STATUS] < 1.5) this.trail._push(s[S.X], MID_Y, -s[S.Y]);
    const a = this.ctx.audio;
    if (a) {
      if (st0 < 1.5 && s[S.STATUS] > 1.5) a.thump?.({ gain: 0.28, freq: 110, dur: 0.1, key: 'cyclotron', gap: 80 }); // 引出打到靶上
      // 高频电源的嗡鸣：离子在加速时更明显
      a.hum?.('cyclotron', { freq: 100, gain: s[S.STATUS] < 0.5 ? 0.02 : 0.008 });
    }
  }

  /** 失谐量 (f_RF − f_c)/f_c */
  detune() {
    return (this.params.fRF * 1e6) / this.model.fc - 1;
  }

  tune() {
    const v = P.resonanceMHz(this.params.species, this.params.B);
    this.setParam('fRF', v);
    this.ctx.ui.toast(`已调谐：f_RF = ${v.toFixed(3)} MHz = f_c`, 'good', 2600);
  }

  reinject() {
    this._reinject();
    this.ctx.ui.toast('已从离子源重新注入', 'info', 1800);
  }

  clearTrails() {
    this.trail.reset();
    this.ghost.reset();
  }

  // ------------------------------------------------------------------ 显示
  onShowChange(key, v) {
    if (key === 'vectors') {
      for (const a of this.eArrows) a.setVisible(v);
      for (const a of this.bArrows) a.setVisible(v);
      this.velArrow.setVisible(v);
    } else if (key === 'trails') {
      this.trail.setVisible(v);
      this.ghost.setVisible(v);
    } else if (key === 'labels') {
      for (const l of this._labels) l.setVisible(v);
    }
  }

  _drawPanels() {
    const q = this.params;
    const m = this.model;
    const sig = `${q.species}|${q.B}|${q.fRF}|${q.V0}|${q.rel}|${q.iso}`;
    if (sig === this._panelSig) return;
    this._panelSig = sig;
    drawPanel(this.rfTex.image.getContext('2d'), 512, 256, {
      title: '射频振荡器',
      sub: 'RF OSCILLATOR',
      big: `f  ${q.fRF.toFixed(2)} MHz`,
      mid: `V₀ ${q.V0.toFixed(0)} kV`,
      small: `f_c ${(m.fc / 1e6).toFixed(2)} MHz · ${Math.abs(this.detune()) < 0.01 ? '共振' : '失谐'}`,
    });
    this.rfTex.needsUpdate = true;
    drawPanel(this.psuTex.image.getContext('2d'), 512, 256, {
      title: '励磁电源',
      sub: 'MAGNET PSU',
      big: `B  ${q.B.toFixed(3)} T`,
      mid: `R  ${q.R.toFixed(2)} m`,
      small: `E_max ${(m.Emax / P.E_CHARGE_MEV).toFixed(2)} MeV · ${m.sp.name}`,
    });
    this.psuTex.needsUpdate = true;
  }

  // ------------------------------------------------------------------ 画面同步
  sync(alpha, realDt = 1 / 60) {
    const s = this.state;
    const m = this.model;
    if (!m) return;
    const st = s[S.STATUS];
    const x = this.s(S.X, alpha);
    const y = this.s(S.Y, alpha);
    const sx = x;
    const sz = -y; // 物理平面 (x, y) → 场景 (x, ·, −y)

    // 离子
    const vis = st < 1.5;
    this.ion.visible = vis;
    if (vis) {
      this.ion.position.set(sx, MID_Y, sz);
      const pulse = 1 + 0.12 * Math.sin(this.time * 9);
      this.ionHalo.scale.setScalar(pulse);
    }
    this.trail.update();
    this.ghost.update();

    // 速度矢量（长度随速度增大，方向为切向）
    if (vis && this.show.vectors) {
      const v = Math.hypot(s[S.VX], s[S.VY]);
      const len = 0.03 + 0.11 * Math.min(1, v / 6e7);
      if (v > 1) _v.set(s[S.VX], 0, -s[S.VY]).multiplyScalar(len / v);
      else _v.set(0, 0, 0);
      this.velArrow.set(_w.set(sx, MID_Y + 0.014, sz), _v);
    } else this.velArrow.set(_w.set(0, 0, 0), _v.set(0, 0, 0));

    // 缝隙电场箭头：长度与亮度随 |V(t)| 变化，方向随相位翻转
    const ph = Math.cos(m.wRF * s[S.T]);
    const len = 0.012 + 0.05 * Math.abs(ph);
    const dir = ph >= 0 ? -1 : 1; // E_y > 0 → 场景 −z
    for (let i = 0; i < this.eArrows.length; i++) {
      const a = this.eArrows[i];
      a.set(_w.set(E_X[i], MID_Y, (-dir * len) / 2), _v.set(0, 0, dir * len));
      a.setColor(E_COL, 0.45 + 1.25 * Math.abs(ph));
    }

    // 磁场箭头（竖直向上，长度随 B 变化）
    const bl = 0.05 + 0.11 * Math.min(1, this.params.B / 2);
    for (const a of this.bArrows) {
      a.set(_w.set(a.userData.x, 0.17, a.userData.z), _v.set(0, bl, 0));
    }

    // 标签
    const lab = this.show.labels;
    this.labIon.setVisible(lab && vis);
    this.labExt.setVisible(lab);
    this._drawPanels();
  }

  // ------------------------------------------------------------------ 读数
  readouts() {
    const s = this.state;
    const m = this.model;
    const q = this.params;
    const v = Math.hypot(s[S.VX], s[S.VY]);
    const det = this.detune();
    const adet = Math.abs(det);
    const st = s[S.STATUS];
    // 当前参数下每个回旋周期的积分子步数（低于 600 时数值精度下降）
    const dtPhys = this.physicsDt * q.rate * 1e-9;
    const spt = m.T0 / (dtPhys / P.substeps(m, dtPhys));
    return [
      { label: '回旋频率 f_c', value: (m.fc / 1e6).toFixed(3), unit: 'MHz' },
      { label: '射频频率 f_RF', value: q.fRF.toFixed(3), unit: 'MHz', tone: adet < 0.01 ? 'good' : adet < 0.1 ? 'warn' : 'bad' },
      { label: '失谐 (f_RF−f_c)/f_c', value: (det * 100).toFixed(2), unit: '%', tone: adet < 0.01 ? 'good' : adet < 0.1 ? 'warn' : 'bad' },
      { label: '离子动能', value: (s[S.KIN] / P.E_CHARGE_MEV).toFixed(3), unit: 'MeV', tone: 'a' },
      { label: '轨道半径 r', value: s[S.RAD].toFixed(4), unit: 'm' },
      { label: '速度 v/c', value: (v / P.C_LIGHT).toFixed(4), unit: 'c' },
      { label: '洛伦兹因子 γ', value: P.gammaOf(v).toFixed(4) },
      { label: '圈数', value: (s[S.CROSS] / 2).toFixed(1), unit: '圈' },
      { label: '过缝隙次数', value: String(s[S.CROSS]), unit: '次' },
      { label: '相位差 Δφ', value: (s[S.DPHI] / DEG).toFixed(1), unit: '°', tone: Math.abs(s[S.DPHI]) > 1 ? 'warn' : '' },
      { label: '单次过缝隙增益', value: (s[S.GAIN] / (P.E_CHARGE_MEV * 1e3)).toFixed(1), unit: 'keV' },
      { label: '回旋周期 T', value: s[S.TURN_T] > 0 ? (s[S.TURN_T] * 1e9).toFixed(3) : '—', unit: 'ns' },
      { label: '理论引出能量 E_max', value: (m.Emax / P.E_CHARGE_MEV).toFixed(3), unit: 'MeV' },
      { label: '最近引出能量', value: s[S.NEX] > 0 ? (s[S.EEXT] / P.E_CHARGE_MEV).toFixed(3) : '—', unit: 'MeV', tone: 'good' },
      { label: '引出次数', value: String(s[S.NEX]), unit: '次' },
      { label: '物理时间', value: (s[S.T] * 1e9).toFixed(1), unit: 'ns' },
      { label: '每圈积分子步数', value: String(Math.round(spt)), unit: '步', tone: spt < P.MIN_STEPS_PER_TURN ? 'warn' : '' },
      { label: '离子状态', value: st < 0.5 ? '加速中' : st < 1.5 ? '已引出' : '已离开 · 等待注入', tone: st > 1.5 ? 'warn' : '' },
    ];
  }

  series() {
    const s = this.state;
    const m = this.model;
    const v = Math.hypot(s[S.VX], s[S.VY]);
    return {
      x: s[S.X],
      y: s[S.Y],
      vx: s[S.VX],
      vy: s[S.VY],
      tPhys: s[S.T],
      E_MeV: s[S.KIN] / P.E_CHARGE_MEV,
      r: s[S.RAD],
      beta: v / P.C_LIGHT,
      gamma: P.gammaOf(v),
      turns: s[S.CROSS] / 2,
      crossings: s[S.CROSS],
      dphi: s[S.DPHI],
      gain_keV: s[S.GAIN] / (P.E_CHARGE_MEV * 1e3),
      T_ns: s[S.TURN_T] * 1e9,
      status: s[S.STATUS],
      Eext_MeV: s[S.EEXT] / P.E_CHARGE_MEV,
      nextractions: s[S.NEX],
      fc_MHz: m.fc / 1e6,
      fRF_MHz: this.params.fRF,
      detune: this.detune(),
      Emax_MeV: m.Emax / P.E_CHARGE_MEV,
    };
  }
}

export function create(ctx) {
  return new CyclotronExperiment(ctx);
}
