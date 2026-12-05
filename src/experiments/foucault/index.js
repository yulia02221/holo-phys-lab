// ============================================================================
// 实验 · 傅科摆
// 传统教具难以呈现：摆动平面的进动、地面上的玫瑰线轨迹、纬度对进动率的影响
// 真实进动极慢（约 11°/h），故提供"自转加速倍率 k"：只放大科里奥利项，
// 摆本身的周期保持真实速度——实测进动率 ÷ k = Ω·sinφ
// ============================================================================
import * as THREE from 'three';
import { Experiment, DEG, sciHtml } from '../../core/experiment.js';
import { LinePlot, PhasePlot, CustomPlot, PALETTE, niceTicks } from '../../core/plotting.js';
import { VectorArrow, Trail } from '../../core/interact.js';
import { drawnTexture } from '../../core/textures.js';
import { LAB } from '../../core/environment.js';
import { tubeCable } from '../../core/props.js';
import * as P from './physics.js';

export const meta = {
  id: 'foucault',
  name: '傅科摆',
  en: 'FOUCAULT PENDULUM',
  tagline: '科里奥利力与摆动平面的进动',
};

// —— 场景尺寸（米；root 局部坐标，y = 0 为台面）——
const TAU = Math.PI * 2;
const S_H = 1.2; // 水平位移显示比例（显示米 / 物理米）
const A_MAX = 0.3; // 振幅参数上限 (m)
const DIAL_R = A_MAX * S_H; // 度盘有效半径 0.36 m（= 30 cm 振幅）
const DIAL_MESH_R = 0.44; // 度盘外缘半径
const DIAL_T = 0.012; // 度盘厚度
const BASE_T = 0.02; // 底板厚度
const DIAL_Y = BASE_T; // 度盘叠放在底板之上（否则会被底板挡住）
const BASE_W = 1.34;
const BASE_D = 0.96;
const POST_X = 0.58; // 龙门架立柱位置
const BOB_R = 0.028; // 摆锤半径
const TIP_H = 0.03; // 锥尖高度
const TIP_LEN = BOB_R + TIP_H; // 摆锤中心到尖端
const BOB_GAP = 0.012; // 尖端与度盘面的间隙
const WIRE_PAD = 0.008; // 摆锤顶部挂环
const BOB_REST_Y = DIAL_Y + DIAL_T + BOB_GAP + TIP_LEN; // 静止时摆锤中心高度
const GLOBE_R = 0.085;
const GLOBE_POS = [0.5, 0.2, 0.3];
const CTRL_POS = [-0.5, 0, 0.3];
const TRAIL_Y = DIAL_Y + DIAL_T + 0.003;
const lVis = (L) => 0.45 + 0.015 * L; // 摆线显示长度（按摆长压缩比例）

const UP = new THREE.Vector3(0, 1, 0);
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _d = new THREE.Vector3();
const _camDir = new THREE.Vector3();

const fmt = (v, digits = 2) => (Number.isFinite(v) ? v.toFixed(digits) : '—');
const degH = (radPerSec) => (radPerSec * 3600) / DEG; // rad/s → °/h
const latText = (lat) => (Math.abs(lat) < 0.05 ? '0.0°' : `${Math.abs(lat).toFixed(1)}°${lat > 0 ? 'N' : 'S'}`);

/** 地面刻度盘：同心圆 = 振幅（cm），外圈 = 罗盘方位（北在上、顺时针） */
function drawDial(g, w, h) {
  const cx = w / 2;
  const cy = h / 2;
  const R = w / 2;
  const px = (m) => (m / DIAL_MESH_R) * R; // 显示米 → 像素
  g.clearRect(0, 0, w, h);
  const grad = g.createRadialGradient(cx, cy, R * 0.08, cx, cy, R);
  grad.addColorStop(0, '#0d151d');
  grad.addColorStop(1, '#070b11');
  g.fillStyle = grad;
  g.beginPath();
  g.arc(cx, cy, R - 1, 0, TAU);
  g.fill();
  // 十字线
  g.strokeStyle = 'rgba(125,225,255,0.14)';
  g.lineWidth = 1.5;
  g.beginPath();
  g.moveTo(cx - px(0.36), cy);
  g.lineTo(cx + px(0.36), cy);
  g.moveTo(cx, cy - px(0.36));
  g.lineTo(cx, cy + px(0.36));
  g.stroke();
  // 振幅环：每 5 cm 一圈
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  for (let cm = 5; cm <= 30; cm += 5) {
    const r = px((cm / 100) * S_H);
    const major = cm % 10 === 0;
    g.strokeStyle = major ? 'rgba(125,225,255,0.5)' : 'rgba(125,225,255,0.2)';
    g.lineWidth = major ? 2.2 : 1.4;
    g.beginPath();
    g.arc(cx, cy, r, 0, TAU);
    g.stroke();
    if (major) {
      g.fillStyle = 'rgba(190,235,255,0.62)';
      g.font = '600 20px Bahnschrift, Consolas, sans-serif';
      g.fillText(`${cm}`, cx + r * 0.7071 - 16, cy - r * 0.7071 - 12);
    }
  }
  g.fillStyle = 'rgba(190,235,255,0.5)';
  g.font = '600 18px Bahnschrift, Consolas, sans-serif';
  g.fillText('cm', cx + px(0.36) * 0.7071 - 46, cy - px(0.36) * 0.7071 - 34);
  // 方位刻度：每 5°，每 30° 标数字
  const rOut = px(0.43);
  for (let deg = 0; deg < 360; deg += 5) {
    const th = deg * DEG;
    const major = deg % 30 === 0;
    const mid = deg % 10 === 0;
    const rIn = px(major ? 0.408 : mid ? 0.418 : 0.424);
    const sx = Math.sin(th);
    const cyy = -Math.cos(th);
    g.strokeStyle = major ? 'rgba(205,240,255,0.95)' : 'rgba(205,240,255,0.5)';
    g.lineWidth = major ? 2.6 : 1.4;
    g.beginPath();
    g.moveTo(cx + rOut * sx, cy + rOut * cyy);
    g.lineTo(cx + rIn * sx, cy + rIn * cyy);
    g.stroke();
    if (major) {
      const rt = px(0.388);
      const card = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' }[deg];
      g.fillStyle = card ? 'rgba(125,225,255,0.95)' : 'rgba(205,240,255,0.7)';
      g.font = `${card ? 700 : 600} ${card ? 28 : 20}px Bahnschrift, Consolas, sans-serif`;
      g.fillText(card || String(deg), cx + rt * sx, cy + rt * cyy);
    }
  }
}

/** 地球仪：经纬网 + 赤道（贴图 v = 1 对应北极） */
function drawGlobe(g, w, h) {
  g.fillStyle = '#0a1826';
  g.fillRect(0, 0, w, h);
  g.strokeStyle = 'rgba(120,215,255,0.22)';
  g.lineWidth = 1.5;
  for (let i = 1; i < 12; i++) {
    const x = (i / 12) * w;
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x, h);
    g.stroke();
  }
  for (let j = 1; j < 6; j++) {
    const y = (j / 6) * h;
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(w, y);
    g.stroke();
  }
  g.strokeStyle = 'rgba(111,230,255,0.85)';
  g.lineWidth = 4;
  g.beginPath();
  g.moveTo(0, h / 2);
  g.lineTo(w, h / 2);
  g.stroke();
  g.fillStyle = 'rgba(111,230,255,0.45)';
  g.fillRect(0, 0, w, 5);
  g.fillRect(0, h - 5, w, 5);
}

/** 控制盒面板 */
function drawPanel(g, w, h) {
  g.clearRect(0, 0, w, h);
  g.fillStyle = '#0b1117';
  g.fillRect(0, 0, w, h);
  g.strokeStyle = 'rgba(120,220,255,0.3)';
  g.lineWidth = 2;
  g.strokeRect(4, 4, w - 8, h - 8);
  g.fillStyle = 'rgba(207,230,242,0.78)';
  g.font = `600 ${Math.round(h * 0.15)}px Bahnschrift, "Microsoft YaHei UI", sans-serif`;
  g.textAlign = 'left';
  g.textBaseline = 'alphabetic';
  g.fillText('自转加速 k', w * 0.06, h * 0.3);
  g.fillText('纬度 φ', w * 0.06, h * 0.62);
  g.fillStyle = 'rgba(111,230,255,0.6)';
  g.font = `600 ${Math.round(h * 0.13)}px Bahnschrift, Consolas, sans-serif`;
  g.fillText('FOUCAULT', w * 0.06, h * 0.9);
}

export class FoucaultExperiment extends Experiment {
  constructor(ctx) {
    super(ctx);
    Object.assign(this, meta);
    this.physicsDt = 1 / 480;
    this.historyInterval = 1 / 30;
    this.sampleInterval = 1 / 60;
    this.camera = { position: [0, 2.55, 2.35], target: [0, 1.16, 0] };
    this.activePreset = 'beijing';
    this.p = P.makeParams();
    this._pKey = '';
    this._rec = [];
    this._labels = [];
    this._wasPaused = false;
    this._dragPlane = new THREE.Plane();
    this._lat0 = 0;
    this._y0 = 0;
    this.Lv = lVis(10);
    this.Rw = this.Lv + BOB_R + WIRE_PAD;
    this.Rt = this.Rw + TIP_LEN;
    this.H = BOB_REST_Y + this.Rw;
    this.tips = [
      '把"自转加速倍率 k"调到 2000：地球自转被加快 2000 倍，几秒内就能看到摆动平面转过一大角度。',
      '直接拖动黄铜摆锤：改变初始振幅与方向，松手后它从静止开始摆动。',
      '拖动右侧的地球仪改变纬度：北极进动最快，赤道不进动，南半球方向相反。',
      '把"初始椭圆度"调到 0：轨迹退化为一条绕中心旋转的直线，像一把不断展开的折扇。',
      '点击"记录测量点"后换到另一个纬度再记录，"进动率–纬度"图上会出现实测点。',
      '把空气阻尼调到 0：机械能守恒，玫瑰线的花瓣不再向内收缩。',
      '注意读数里的"实测 ÷ k"：模拟中的进动率必须除以 k 才等于真实地球的 Ω·sinφ。',
    ];
  }

  // ------------------------------------------------------------------ 参数
  defineParams() {
    return [
      { key: 'lat', label: '纬度 φ', unit: '°', min: -90, max: 90, step: 0.1, value: 39.9, group: '地点 · LOCATION', hint: '北纬为正；可直接拖拽地球仪', onChange: () => this._onGeo() },
      { key: 'L', label: '摆长 L', unit: 'm', min: 1, max: 20, step: 0.1, value: 10, group: '器材 · APPARATUS', hint: '场景按比例压缩显示', onChange: () => this._onLength() },
      { key: 'amp', label: '初始振幅 A₀', unit: 'cm', min: 2, max: 30, step: 0.5, value: 20, group: '初始条件 · INITIAL', reset: true, hint: '可直接拖拽摆锤' },
      { key: 'dir', label: '初始方位角 θ₀', unit: '°', min: 0, max: 360, step: 1, value: 0, group: '初始条件 · INITIAL', reset: true, hint: '0 = 正北，90 = 正东' },
      { key: 'ellip', label: '初始椭圆度 e', unit: '', min: 0, max: 0.5, step: 0.01, value: 0.12, group: '初始条件 · INITIAL', reset: true, hint: '0 = 直线摆动；越大椭圆越明显' },
      { key: 'k', label: '自转加速倍率 k', unit: '×', min: 1, max: 2000, step: 1, value: 600, log: true, group: '显示 · VIEW', hint: '只放大科里奥利项；实测进动率 ÷ k = Ω·sinφ', onChange: () => this._resetMeasure() },
      { key: 'damp', label: '空气阻尼 γ', unit: '1/s', min: 0, max: 0.2, step: 0.005, value: 0.01, group: '环境 · ENVIRONMENT', hint: '0 = 无阻尼（机械能守恒）' },
      { key: 'rate', label: '时间流速', unit: '×', min: 0.1, max: 4, step: 0.1, value: 1, group: '显示 · VIEW', hint: '模拟时钟倍率（不改变物理结果）' },
    ];
  }

  _set(o) {
    for (const [k, v] of Object.entries(o)) this.params[k] = v;
  }

  definePresets() {
    return [
      { id: 'beijing', name: '北京 39.9°N', desc: '中纬度：摆动平面每小时顺时针转过约 9.65°，约 37.3 小时转一圈。', apply: (e) => e._set({ lat: 39.9, L: 10, amp: 20, dir: 0, ellip: 0.12, k: 600, damp: 0.01, rate: 1 }) },
      { id: 'equator', name: '赤道 0°', desc: '赤道上地球自转轴与地面平行，科里奥利力没有竖直分量：摆动平面不进动。', apply: (e) => e._set({ lat: 0, L: 10, amp: 20, dir: 0, ellip: 0.12, k: 600, damp: 0.01, rate: 1 }) },
      { id: 'pole', name: '北极 90°N', desc: '极点处进动最快：ω_p = Ω，摆动平面每 23.93 小时（一个恒星日）顺时针转一圈。', apply: (e) => e._set({ lat: 90, L: 10, amp: 20, dir: 0, ellip: 0.12, k: 600, damp: 0.01, rate: 1 }) },
      { id: 'sydney', name: '悉尼 33.9°S', desc: '南半球：科里奥利力的竖直分量反向，摆动平面逆时针进动（约 11.0°/h）。', apply: (e) => e._set({ lat: -33.9, L: 10, amp: 20, dir: 0, ellip: 0.12, k: 600, damp: 0.01, rate: 1 }) },
      { id: 'paris', name: '巴黎长摆 20 m', desc: '仿 1851 年傅科在先贤祠的演示：摆线越长周期越长、空气阻力越小，进动越清晰。', apply: (e) => e._set({ lat: 48.85, L: 20, amp: 25, dir: 0, ellip: 0.1, k: 300, damp: 0.004, rate: 1 }) },
      { id: 'fast', name: '快速进动 k=2000', desc: '把地球自转加快 2000 倍：几秒钟就能看到玫瑰线花瓣一朵朵展开。', apply: (e) => e._set({ lat: 39.9, L: 6, amp: 22, dir: 0, ellip: 0.16, k: 2000, damp: 0.006, rate: 1 }) },
    ];
  }

  defineActions() {
    return [
      { id: 'record', label: '记录测量点', primary: true, hint: '把当前纬度的实测进动率记入"进动率–纬度"图', run: (e) => e.recordPoint() },
      { id: 'clear', label: '清除测量数据', run: (e) => e.clearData() },
      { id: 'trail', label: '清空轨迹', run: (e) => e.clearTrail() },
    ];
  }

  // ------------------------------------------------------------------ 教学数据
  defineTasks() {
    return [
      {
        id: 'rate',
        title: '验证 ω_p = Ω·sinφ',
        prompt: '在任意纬度（|φ| > 5°）运行到测出 4 个以上极值点，确认"实测进动角速度 ÷ k"与理论值 Ω·sinφ 的偏差小于 3%。',
        hint: '读数里的"实测 ÷ k"就是折算回真实地球的进动率。把时间流速调到 2× 可以更快。',
        explain: '模拟中科里奥利项被放大了 k 倍，所以实测进动率是 k·Ω·sinφ；除以 k 之后应当回到真实地球的 Ω·sinφ。这正是"自转加速"这一显示手段的自洽性检验。',
        check: (e) => {
          const q = e.params;
          const m = e.measured();
          if (Math.abs(q.lat) < 5) return { done: false, progress: 0, note: '请先把纬度调到 |φ| > 5°' };
          if (!(m.n >= 4) || !Number.isFinite(m.rate)) return { done: false, progress: Math.min(0.6, m.n / 4), note: `已测到 ${m.n}/4 个极值点` };
          const th = P.precessionRate(q.lat);
          const rel = Math.abs(m.rate / q.k / th - 1);
          return {
            done: rel < 0.03,
            progress: Math.max(0.6, Math.min(1, 1 - rel / 0.03)),
            note: `实测÷k = ${fmt(degH(m.rate / q.k), 3)} °/h，理论 ${fmt(degH(th), 3)} °/h，偏差 ${(rel * 100).toFixed(2)}%`,
          };
        },
      },
      {
        id: 'direction',
        title: '北顺南逆',
        prompt: '分别在北纬（φ > 5°）和南纬（φ < −5°）各运行一次并测出进动率，确认北半球顺时针（正）、南半球逆时针（负）。',
        hint: '切到"悉尼"预设再运行十几秒即可；两个纬度的测量点会自动记入"进动率–纬度"图。',
        explain: '科里奥利力的竖直分量正比于 Ω·sinφ：北半球指向运动方向的右侧，使摆动平面顺时针旋转；南半球 sinφ < 0，方向相反。',
        check: (e) => {
          const n = e._rec.find((r) => r.lat > 5);
          const s = e._rec.find((r) => r.lat < -5);
          if (!n || !s) return { done: false, progress: (n ? 0.5 : 0) + (s ? 0.5 : 0), note: `已记录：北纬 ${n ? '✔' : '待测'} · 南纬 ${s ? '✔' : '待测'}` };
          const ok = n.rate > 0 && s.rate < 0;
          return { done: ok, progress: 1, note: `北纬 ${fmt(n.rate, 1)} °/h（顺时针）· 南纬 ${fmt(s.rate, 1)} °/h（逆时针）` };
        },
      },
      {
        id: 'equator',
        title: '赤道不进动',
        prompt: '把纬度调到赤道（|φ| ≤ 0.5°），运行到测出 4 个以上极值点，确认实测进动率小于极点进动率的 2%。',
        hint: '切到"赤道"预设；此时地球仪的自转轴变成水平的，纬度圈与地面垂直。',
        explain: '赤道上地球自转轴躺在地平面内，Ω 没有竖直分量，科里奥利力只在水平面内把摆锤往侧面推（对摆动平面不起作用），因此摆动平面保持不动。',
        check: (e) => {
          const q = e.params;
          const m = e.measured();
          if (Math.abs(q.lat) > 0.5) return { done: false, progress: 0, note: '请把纬度调到赤道（|φ| ≤ 0.5°）' };
          if (!(m.n >= 4) || !Number.isFinite(m.rate)) return { done: false, progress: Math.min(0.6, m.n / 4), note: `已测到 ${m.n}/4 个极值点` };
          const lim = 0.02 * q.k * P.OMEGA_EARTH;
          return { done: Math.abs(m.rate) < lim, progress: 1, note: `实测 ${fmt(degH(m.rate), 4)} °/h（应≈0），判据 ${fmt(degH(lim), 1)} °/h` };
        },
      },
      {
        id: 'period',
        title: '测量单摆周期',
        prompt: '测出摆动周期，与 T = 2π√(L/g) 比较，偏差小于 2%。',
        hint: '读数里的"实测周期"由相邻同侧极值点的间隔平均得到；建议把自转加速倍率 k 调小（≤ 500）以减小科里奥利修正。',
        explain: '单摆周期只由摆长和重力加速度决定：T = 2π√(L/g)。科里奥利力垂直于速度、不做功，只让摆动平面转动；它对周期的修正为 ω = √(g/L + Ω_s²)，通常可以忽略。',
        check: (e) => {
          const q = e.params;
          const m = e.measured();
          const T = P.pendulumPeriod(q.L);
          if (!Number.isFinite(m.period)) return { done: false, progress: 0, note: '等待测到两个同侧极值点…' };
          const rel = Math.abs(m.period / T - 1);
          return { done: rel < 0.02, progress: Math.max(0, Math.min(1, 1 - rel / 0.02)), note: `实测 T = ${fmt(m.period, 3)} s，理论 ${fmt(T, 3)} s，偏差 ${(rel * 100).toFixed(2)}%` };
        },
      },
      {
        id: 'ratio',
        title: '进动率之比 = sinφ 之比',
        prompt: '在两个纬度（|sinφ| 相差 0.15 以上）各测一次，确认实测进动率之比等于 sinφ₁/sinφ₂（偏差小于 5%）。',
        hint: '例如"北京"与"悉尼"，或"北极"与"赤道"附近的任两个纬度；每次测到 4 个极值点后会自动记录。',
        explain: '进动率只与 sinφ 有关：ω_p ∝ sinφ。因此两个纬度的进动率之比等于它们正弦之比——这正是傅科摆能"测纬度"的原理。',
        check: (e) => {
          const rec = e._rec;
          for (let i = 0; i < rec.length; i++) {
            for (let j = i + 1; j < rec.length; j++) {
              const a = rec[i];
              const b = rec[j];
              const sa = Math.sin(a.lat * DEG);
              const sb = Math.sin(b.lat * DEG);
              if (Math.abs(Math.abs(sa) - Math.abs(sb)) < 0.15) continue;
              const th = sa / sb;
              const meas = a.real / b.real;
              if (Math.abs(meas / th - 1) < 0.05) {
                return { done: true, progress: 1, note: `φ₁ = ${latText(a.lat)}、φ₂ = ${latText(b.lat)}：实测比 ${meas.toFixed(3)}，sinφ₁/sinφ₂ = ${th.toFixed(3)}` };
              }
            }
          }
          return { done: false, progress: Math.min(0.8, rec.length / 2), note: `已记录 ${rec.length} 个纬度（需要两个 |sinφ| 相差 0.15 以上的纬度）` };
        },
      },
    ];
  }

  defineKnowledge() {
    return [
      {
        title: '运动方程与科里奥利力',
        html: `在随地球转动的参考系里，摆锤除受重力与悬线拉力外，还受<b>科里奥利力</b> F = −2m·Ω×v。小摆角下只保留竖直分量 Ω·sinφ，水平面内的运动方程为
        <div class="formula">x″ = −(g/L)·x + 2Ω·sinφ·y′，　y″ = −(g/L)·y − 2Ω·sinφ·x′</div>
        其中 x 向东、y 向北，Ω = 7.2921×10<sup>−5</sup> rad/s 为地球自转角速度，φ 为纬度。科里奥利力始终垂直于速度，<b>不做功</b>，所以无阻尼时机械能守恒。`,
      },
      {
        title: '摆动平面的进动',
        html: `令 z = x + iy，方程化为 z″ + 2iΩ<sub>s</sub>z′ + ω₀²z = 0（Ω<sub>s</sub> = Ω·sinφ，ω₀² = g/L）。作变换 z = e<sup>−iΩ<sub>s</sub>t</sup>·w 后，w 满足简谐振动方程，于是
        <div class="formula">ω<sub>p</sub> = Ω·sinφ，　T<sub>p</sub> = 2π/ω<sub>p</sub> = 24 h / sinφ</div>
        <b>北半球顺时针、南半球逆时针</b>；赤道处 sinφ = 0，摆动平面不进动；极点处 ω<sub>p</sub> = Ω，摆动平面每 23.93 h（一个恒星日）转一圈。`,
      },
      {
        title: '精确解与玫瑰线',
        html: `无阻尼时方程有精确解（复振幅形式）：
        <div class="formula">z(t) = e<sup>−iΩ<sub>s</sub>t</sup>·(A·e<sup>iωt</sup> + B·e<sup>−iωt</sup>)，　ω = √(ω₀² + Ω<sub>s</sub>²)</div>
        括号内是一个固定椭圆（|A| ≠ |B| 时），整体以角速度 Ω<sub>s</sub> 匀速旋转——摆锤在地面留下的轨迹就是一朵不断展开的<b>玫瑰线</b>。若从静止释放（|A| = |B|），椭圆退化为过中心的直线，轨迹变成一把旋转的折扇。`,
      },
      {
        title: '自转加速倍率 k',
        html: `真实进动极慢（北京约 9.65°/h），直接实时模拟几乎看不出来。本实验把科里奥利项乘以倍率 k，<b>相当于把地球自转加快 k 倍</b>，而摆本身的周期保持真实速度：
        <div class="formula">ω<sub>p,模拟</sub> = k·Ω·sinφ　⇒　ω<sub>p,模拟</sub> ÷ k = Ω·sinφ</div>
        因此读数与任务都要求"实测进动角速度 ÷ k"与理论值比较。k 只改变进动快慢，不改变进动与纬度、摆长的依赖关系。`,
      },
      {
        title: '怎样测量进动角速度',
        html: `摆锤到悬点的水平距离 r 在每个半周期达到极大值，此时它位于椭圆长轴的端点，其<b>方位角</b>就是摆动平面的方位角 ψ（相差 180° 的两端等价）。把 successive 极值点的 (t, ψ) 做最小二乘直线拟合：
        <div class="formula">ψ(t) = ψ₀ + ω<sub>p</sub>·t</div>
        直线斜率即实测进动角速度。本实验用三点抛物线细化极值点时刻与位置，相对偏差可小于 10<sup>−6</sup>。`,
      },
      {
        title: '历史与意义',
        html: `1851 年傅科在巴黎先贤祠用 67 m 长的悬线、28 kg 的摆锤公开演示：摆动平面每小时转过约 11°，在几小时内就能用肉眼看到——这是<b>地球自转的第一个直接、可见的室内证据</b>。在此之前，人们只能靠天文学观测（恒星视运动）推断地球自转。傅科摆至今仍是许多科学馆与大学物理实验室的经典装置。`,
      },
    ];
  }

  defineExtensions() {
    return [
      { q: '为什么赤道上的傅科摆不进动？', a: '科里奥利力 F = −2mΩ×v 只有垂直于地面的分量才影响摆动平面，其大小正比于 Ω·sinφ。赤道上地球自转轴躺在地平面内，sinφ = 0，科里奥利力只在水平面内把摆锤往侧面推，不会使摆动平面转动。' },
      { q: '南半球为什么是逆时针？', a: '南半球 sinφ < 0，科里奥利力的竖直分量反向：它把摆锤推向运动方向的左侧，于是摆动平面逆时针旋转。在悉尼（33.9°S）每小时约 11.0°，与北京（39.9°N）的 9.65°/h 相比，快慢只取决于 |sinφ|。' },
      { q: '傅科摆为什么都要用很长的悬线？', a: '摆长越长周期越长（巴黎 67 m 的周期约 16.4 s），空气阻力造成的振幅衰减越慢，摆动平面在振幅明显减小之前能转过更大的角度；同时长摆的摆角小，线性近似（简谐）更准确。短摆在几秒内就被空气阻力耗尽了。' },
      { q: '摆锤的"椭圆度"从哪里来？', a: '理想释放（烧断系住摆锤的细线）时摆锤完全静止，轨迹是过中心的直线。实际中释放总有微小的横向速度，于是轨迹是椭圆，其长轴与短轴之比由横向速度决定；椭圆进动时在地面留下的就是玫瑰线。' },
      { q: '用傅科摆测纬度需要多长时间？', a: '进动率 ω_p = Ω·sinφ。若要求方位角测量精度 1°，在北纬 40° 只需约 6 分钟；在赤道附近则需要数小时甚至更久——所以傅科摆不适合在低纬度测纬度。' },
      { q: '为什么不能用短摆？', a: '短摆周期短、摆动快，但空气阻力与悬线摩擦使振幅迅速衰减，而且摆角容易偏大（非线性）。周期短意味着每次摆动进动角更小，肉眼更难分辨。傅科当年正是把摆线加长到 67 m 才让效果显现。' },
    ];
  }

  defineGraphs() {
    return [
      new PhasePlot({
        title: '摆锤轨迹（俯视：东–北，玫瑰线）',
        xLabel: 'x 东 (m)',
        yLabel: 'y 北 (m)',
        trail: 6000,
        height: 200,
        xRange: [-0.3, 0.3],
        yRange: [-0.3, 0.3],
        series: [{ label: '轨迹', color: PALETTE.amber, x: (e) => e.s(P.I_X), y: (e) => e.s(P.I_Y) }],
      }),
      new LinePlot({
        title: '摆动平面方位角 ψ（斜率 = 进动率）',
        window: 120,
        height: 150,
        yLabel: '°',
        xLabel: 't (s)',
        series: [{ label: 'ψ（展开）', color: PALETTE.cyan, get: (e) => e.state[P.I_PSI] / DEG }],
      }),
      new CustomPlot({
        title: '进动角速度–纬度（曲线 Ω·sinφ · 圆点 实测）',
        height: 190,
        xLabel: '纬度 φ (°)',
        yLabel: 'ω_p (°/h)',
        draw: function (g, w, h, e) {
          const ymax = 16.5;
          const R = this._axes(g, w, h, [-90, 90], [-ymax, ymax], { xTicks: [-90, -60, -30, 0, 30, 60, 90], yTicks: niceTicks(-ymax, ymax, 4) });
          const X = (lat) => R.x0 + (R.pw * (lat + 90)) / 180;
          const Y = (v) => R.y0 + R.ph * (1 - (v + ymax) / (2 * ymax));
          const cl = (v) => Math.max(-ymax, Math.min(ymax, v));
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          g.strokeStyle = 'rgba(150,232,255,0.22)';
          g.lineWidth = 1;
          g.beginPath();
          g.moveTo(X(-90), Y(0));
          g.lineTo(X(90), Y(0));
          g.moveTo(X(0), R.y0);
          g.lineTo(X(0), R.y0 + R.ph);
          g.stroke();
          // 理论正弦曲线
          g.strokeStyle = PALETTE.cyan;
          g.lineWidth = 2;
          g.shadowColor = PALETTE.cyan;
          g.shadowBlur = 6;
          g.beginPath();
          for (let i = 0; i <= 180; i++) {
            const lat = -90 + i;
            const v = degH(P.precessionRate(lat));
            if (i === 0) g.moveTo(X(lat), Y(v));
            else g.lineTo(X(lat), Y(v));
          }
          g.stroke();
          g.shadowBlur = 0;
          // 实测点（已除以 k）
          g.fillStyle = PALETTE.amber;
          for (const r of e._rec) {
            g.beginPath();
            g.arc(X(r.lat), Y(cl(r.real)), 2.6, 0, TAU);
            g.fill();
          }
          g.restore();
          // 当前纬度与当前实测
          const lat = e.params.lat;
          g.save();
          g.strokeStyle = 'rgba(242,251,255,0.35)';
          g.lineWidth = 1;
          g.beginPath();
          g.moveTo(X(lat), R.y0);
          g.lineTo(X(lat), R.y0 + R.ph);
          g.stroke();
          const m = e.measured();
          if (Number.isFinite(m.rate)) {
            g.fillStyle = '#fff';
            g.shadowColor = PALETTE.white;
            g.shadowBlur = 8;
            g.beginPath();
            g.arc(X(lat), Y(cl(degH(m.rate / e.params.k))), 3, 0, TAU);
            g.fill();
          }
          g.restore();
        },
      }),
      new LinePlot({
        title: '摆锤东向位移 x',
        window: 30,
        height: 150,
        yLabel: 'm',
        xLabel: 't (s)',
        series: [{ label: 'x 东', color: PALETTE.amber, get: (e) => e.state[P.I_X] }],
      }),
      new LinePlot({
        title: '机械能（单位质量）',
        window: 60,
        height: 150,
        yLabel: 'J/kg',
        xLabel: 't (s)',
        series: [{ label: 'E', color: PALETTE.green, get: (e) => P.energy(e.state, 0, e.p) }],
      }),
    ];
  }

  // ------------------------------------------------------------------ 场景
  build() {
    const { mat } = this.ctx;
    this.allocState(P.N_STATE);
    const add = (geo, material, cast = true, receive = true, parent = this.root) => {
      const m = new THREE.Mesh(geo, material);
      m.castShadow = cast;
      m.receiveShadow = receive;
      parent.add(m);
      return m;
    };

    // —— 底板 ——
    const base = add(new THREE.BoxGeometry(BASE_W, BASE_T, BASE_D), mat.darkMetal);
    base.position.set(0, BASE_T / 2, 0);
    const boltGeo = new THREE.CylinderGeometry(0.011, 0.011, 0.008, 6);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const b = add(boltGeo, mat.chrome);
        b.position.set(sx * (BASE_W / 2 - 0.05), BASE_T + 0.004, sz * (BASE_D / 2 - 0.05));
      }
    }

    // —— 地面刻度盘 ——
    const disc = add(new THREE.CylinderGeometry(DIAL_MESH_R, DIAL_MESH_R + 0.006, DIAL_T, 96), mat.blackAnodized);
    disc.position.set(0, DIAL_Y + DIAL_T / 2, 0);
    const dialTex = drawnTexture(drawDial, { w: 1024, h: 1024 });
    const dialMat = new THREE.MeshStandardMaterial({ map: dialTex, roughness: 0.72, metalness: 0.05, emissive: 0xffffff, emissiveMap: dialTex, emissiveIntensity: 0.28 });
    dialMat.userData.shared = false;
    const dialTop = add(new THREE.CircleGeometry(DIAL_MESH_R, 96).rotateX(-Math.PI / 2), dialMat, false, true);
    dialTop.position.set(0, DIAL_Y + DIAL_T + 0.0006, 0);
    // 摆动平面指示线
    this.planeLine = add(new THREE.BoxGeometry(DIAL_R * 2, 0.0012, 0.0045), mat.glow(0x6fe6ff, 1.2), false, false);
    this.planeLine.position.set(0, DIAL_Y + DIAL_T + 0.0018, 0);

    // —— 龙门架 ——
    const postGeo = new THREE.CylinderGeometry(0.016, 0.016, 1, 28);
    this.postL = add(postGeo, mat.steel);
    this.postR = add(postGeo, mat.steel);
    const flangeGeo = new THREE.CylinderGeometry(0.042, 0.046, 0.012, 32);
    for (const sx of [-1, 1]) {
      const f = add(flangeGeo, mat.darkMetal);
      f.position.set(sx * POST_X, BASE_T + 0.006, 0);
    }
    this.beam = add(new THREE.BoxGeometry(POST_X * 2 + 0.09, 0.05, 0.06), mat.darkMetal);
    this.pivotBlock = add(new THREE.BoxGeometry(0.06, 0.045, 0.07), mat.blackAnodized);
    this.hook = add(new THREE.TorusGeometry(0.008, 0.0022, 10, 28), mat.chrome, true, false);
    const braceGeo = new THREE.CylinderGeometry(0.008, 0.008, 1, 16).translate(0, 0.5, 0);
    this.braceL = add(braceGeo, mat.steel);
    this.braceR = add(braceGeo, mat.steel);
    // 悬线
    this.wire = add(new THREE.CylinderGeometry(0.0011, 0.0011, 1, 8).translate(0, 0.5, 0), mat.chrome, true, false);

    // —— 摆锤（黄铜球 + 锥形尖端）——
    this.bobMat = mat.brass.clone();
    this.bobMat.userData.shared = false;
    this.bob = new THREE.Group();
    this.root.add(this.bob);
    add(new THREE.SphereGeometry(BOB_R, 48, 32), this.bobMat, true, true, this.bob);
    add(new THREE.ConeGeometry(0.0085, TIP_H, 24).rotateX(Math.PI).translate(0, -(BOB_R + TIP_H / 2), 0), this.bobMat, true, true, this.bob);
    add(new THREE.CylinderGeometry(0.006, 0.007, WIRE_PAD, 20).translate(0, BOB_R + WIRE_PAD / 2, 0), mat.steel, true, false, this.bob);
    const hit = new THREE.Mesh(new THREE.SphereGeometry(0.075, 12, 8), new THREE.MeshBasicMaterial({ visible: false }));
    this.bob.add(hit);

    // —— 地球仪（标示当前纬度）——
    const globe = new THREE.Group();
    globe.position.set(GLOBE_POS[0], 0, GLOBE_POS[2]);
    this.root.add(globe);
    const gStand = add(new THREE.CylinderGeometry(0.05, 0.058, 0.014, 36), mat.darkMetal, true, true, globe);
    gStand.position.y = BASE_T + 0.007;
    const gPostH = GLOBE_POS[1] - GLOBE_R - BASE_T - 0.014 + 0.012;
    const gPost = add(new THREE.CylinderGeometry(0.006, 0.006, gPostH, 16), mat.steel, true, false, globe);
    gPost.position.y = BASE_T + 0.014 + gPostH / 2;
    this.globeTilt = new THREE.Group();
    this.globeTilt.position.y = GLOBE_POS[1];
    globe.add(this.globeTilt);
    const globeTex = drawnTexture(drawGlobe, { w: 512, h: 256 });
    const globeMat = new THREE.MeshStandardMaterial({ map: globeTex, roughness: 0.62, metalness: 0.05, emissive: 0xffffff, emissiveMap: globeTex, emissiveIntensity: 0.18 });
    globeMat.userData.shared = false;
    add(new THREE.SphereGeometry(GLOBE_R, 48, 32), globeMat, true, true, this.globeTilt);
    add(new THREE.CylinderGeometry(0.0028, 0.0028, GLOBE_R * 2.5, 12), mat.steel, true, false, this.globeTilt);
    add(new THREE.TorusGeometry(GLOBE_R + 0.011, 0.0035, 10, 48, Math.PI).rotateZ(-Math.PI / 2), mat.steel, true, false, this.globeTilt);
    // 自转方向弧（从北极上方看为逆时针：自西向东）
    this.spinArc = new THREE.Group();
    this.globeTilt.add(this.spinArc);
    add(new THREE.TorusGeometry(GLOBE_R * 1.28, 0.0026, 8, 40, Math.PI * 0.9).rotateX(-Math.PI / 2), mat.glow(0x58dcff, 1.3), false, false, this.spinArc);
    const ah = Math.PI * 0.9;
    const head = add(new THREE.ConeGeometry(0.008, 0.02, 16), mat.glow(0x58dcff, 1.3), false, false, this.spinArc);
    head.position.set(Math.cos(ah) * GLOBE_R * 1.28, 0, -Math.sin(ah) * GLOBE_R * 1.28);
    head.quaternion.setFromUnitVectors(UP, _v.set(-Math.sin(ah), 0, -Math.cos(ah)));
    // 纬度圈（随纬度上下移动，始终过观测点）
    this.latRing = add(new THREE.TorusGeometry(GLOBE_R * 0.7, 0.0026, 8, 64).rotateX(Math.PI / 2), mat.glow(0xffb454, 1.5), false, false, this.globeTilt);
    // 观测点（当地竖直方向 = 地球仪顶部）
    const dot = add(new THREE.SphereGeometry(0.0075, 16, 12), mat.glow(0xffb454, 1.6), false, false, globe);
    dot.position.y = GLOBE_POS[1] + GLOBE_R;
    const ghit = new THREE.Mesh(new THREE.SphereGeometry(GLOBE_R * 1.5, 12, 8), new THREE.MeshBasicMaterial({ visible: false }));
    ghit.position.y = GLOBE_POS[1];
    globe.add(ghit);

    // —— 控制盒 ——
    const ctrl = add(new THREE.BoxGeometry(0.15, 0.07, 0.11), mat.plasticBlack);
    ctrl.position.set(CTRL_POS[0], BASE_T + 0.035, CTRL_POS[2]);
    const panelTex = drawnTexture(drawPanel, { w: 512, h: 256 });
    const panelMat = new THREE.MeshStandardMaterial({ map: panelTex, roughness: 0.5, metalness: 0.15, emissive: 0xffffff, emissiveMap: panelTex, emissiveIntensity: 0.22 });
    panelMat.userData.shared = false;
    const panel = add(new THREE.PlaneGeometry(0.14, 0.062), panelMat, false, false);
    panel.position.set(CTRL_POS[0], BASE_T + 0.04, CTRL_POS[2] + 0.0555);
    this.knob = new THREE.Group();
    this.knob.position.set(CTRL_POS[0] + 0.035, BASE_T + 0.04, CTRL_POS[2] + 0.062);
    this.root.add(this.knob);
    add(new THREE.CylinderGeometry(0.017, 0.019, 0.014, 36).rotateX(Math.PI / 2), mat.steel, true, true, this.knob);
    const km = add(new THREE.BoxGeometry(0.003, 0.011, 0.002), mat.glow(0x58dcff, 1.3), false, false, this.knob);
    km.position.set(0, 0.009, 0.0075);
    const led = add(new THREE.SphereGeometry(0.0045, 12, 8), mat.glow(0x7dffb0, 1.4), false, false);
    led.position.set(CTRL_POS[0] - 0.055, BASE_T + 0.071, CTRL_POS[2] + 0.03);

    // —— 线缆 ——
    this.root.add(
      tubeCable(
        [
          [CTRL_POS[0] + 0.075, BASE_T + 0.02, CTRL_POS[2] - 0.02],
          [-0.42, BASE_T + 0.008, 0.2],
          [-0.52, BASE_T + 0.008, 0.08],
          [-POST_X + 0.035, BASE_T + 0.012, 0.0],
        ],
        0.0035,
        mat.rubber
      )
    );
    this.root.add(
      tubeCable(
        [
          [CTRL_POS[0] - 0.075, BASE_T + 0.02, CTRL_POS[2] - 0.03],
          [-0.4, BASE_T + 0.008, 0.42],
          [-0.15, BASE_T + 0.008, 0.465],
          [0.2, BASE_T + 0.008, 0.465],
          [0.42, BASE_T + 0.008, 0.42],
          [GLOBE_POS[0] - 0.04, BASE_T + 0.012, GLOBE_POS[2] + 0.03],
        ],
        0.0035,
        mat.plasticRed
      )
    );

    // —— 玫瑰线轨迹与矢量 ——
    this.trail = new Trail({ max: 9000, color: 0xffb454, width: 2.0, intensity: 1.2, fade: true, minStep: 0.003 });
    this.root.add(this.trail.line);
    this.velArrow = new VectorArrow({ color: 0x6fe6ff, radius: 0.003, headLength: 0.03, headRadius: 0.009 });
    this.corArrow = new VectorArrow({ color: 0xff6fb5, radius: 0.003, headLength: 0.03, headRadius: 0.009 });
    this.root.add(this.velArrow.group, this.corArrow.group);

    // —— 空间标签（世界坐标）——
    const L = this.ctx.labels;
    const world = (x, y, z) => _w.set(x, y + LAB.benchY, z);
    this.labBob = L.add({
      text: () => `A = ${fmt(this.measured().amp * 100, 1)} cm · ψ = ${fmt((((this.state[P.I_PSI] / DEG) % 180) + 180) % 180, 1)}°`,
      position: () => world(this.bob.position.x, this.bob.position.y + 0.075, this.bob.position.z),
      color: 'amber',
      cls: 'plain',
      offset: [0, -4],
    });
    this.labTop = L.add({
      text: () => `L = ${this.params.L.toFixed(1)} m · T = ${P.pendulumPeriod(this.params.L).toFixed(2)} s`,
      position: () => world(0, this.H + 0.14, 0),
      color: 'cyan',
      offset: [0, -4],
    });
    this.labGlobe = L.add({
      text: () => `φ = ${latText(this.params.lat)} · ω_p = ${fmt(degH(P.precessionRate(this.params.lat)), 2)}°/h`,
      position: () => world(GLOBE_POS[0], GLOBE_POS[1] + GLOBE_R + 0.07, GLOBE_POS[2]),
      color: 'green',
      offset: [0, -4],
    });
    this.labCtrl = L.add({
      text: () => {
        const m = this.measured();
        return `k = ${this.params.k}× · 实测 ${Number.isFinite(m.rate) ? fmt(degH(m.rate), 0) : '—'}°/h`;
      },
      position: () => world(CTRL_POS[0], BASE_T + 0.11, CTRL_POS[2]),
      color: 'white',
      cls: 'plain',
      offset: [0, -2],
    });
    this.labDial = L.add({
      text: () => {
        const tp = P.precessionPeriod(this.params.lat) / 3600;
        return `进动周期 T_p = ${Number.isFinite(tp) ? tp.toFixed(1) : '∞'} h`;
      },
      position: () => world(0, BASE_T + 0.03, DIAL_MESH_R + 0.05),
      color: 'cyan',
      cls: 'plain',
      offset: [0, -2],
    });
    this._labels.push(this.labBob, this.labTop, this.labGlobe, this.labCtrl, this.labDial);

    // —— 拖拽摆锤：改变初始振幅与方向 ——
    this.ctx.drag.add(hit, {
      plane: () => this._dragPlane.setFromNormalAndCoplanarPoint(UP, _w.set(0, BOB_REST_Y + LAB.benchY, 0)),
      keepOffset: false,
      onStart: () => {
        this._wasPaused = this.ctx.app.sim.paused;
        this.ctx.app.sim.paused = true;
      },
      onDrag: (pt) => this._dragBob(pt),
      onEnd: () => {
        this.ctx.app.reset();
        this.ctx.app.sim.paused = this._wasPaused;
        this.ctx.app.ui.syncTransport();
      },
      onHover: (on) => {
        this.bobMat.emissive.setScalar(on ? 0.16 : 0);
      },
    });

    // —— 拖拽地球仪：改变纬度 ——
    this.ctx.drag.add(ghit, {
      plane: () => {
        this.ctx.camera.getWorldDirection(_camDir);
        return this._dragPlane.setFromNormalAndCoplanarPoint(_camDir, _w.set(GLOBE_POS[0], GLOBE_POS[1] + LAB.benchY, GLOBE_POS[2]));
      },
      keepOffset: false,
      onStart: (pt) => {
        this._wasPaused = this.ctx.app.sim.paused;
        this.ctx.app.sim.paused = true;
        this._lat0 = this.params.lat;
        this._y0 = pt.y;
      },
      onDrag: (pt) => {
        this.setParam('lat', Math.round((this._lat0 + (pt.y - this._y0) * 320) * 10) / 10);
      },
      onEnd: () => {
        this.ctx.app.sim.paused = this._wasPaused;
        this.ctx.app.ui.syncTransport();
      },
    });

    this.layout();
    this._onGeo();
  }

  /** 依据摆长重排龙门架与悬线 */
  layout() {
    if (!this.postL) return;
    const L = this.params.L;
    this.Lv = lVis(L);
    this.Rw = this.Lv + BOB_R + WIRE_PAD;
    this.Rt = this.Rw + TIP_LEN;
    const H = (this.H = BOB_REST_Y + this.Rw);
    const ph = H + 0.04 - BASE_T;
    this.postL.scale.y = ph;
    this.postR.scale.y = ph;
    this.postL.position.set(-POST_X, BASE_T + ph / 2, 0);
    this.postR.position.set(POST_X, BASE_T + ph / 2, 0);
    this.beam.position.set(0, H + 0.065, 0);
    this.pivotBlock.position.set(0, H + 0.03, 0);
    this.hook.position.set(0, H + 0.006, 0);
    this._rod(this.braceL, -POST_X, H - 0.13, 0, -POST_X + 0.13, H + 0.04, 0);
    this._rod(this.braceR, POST_X, H - 0.13, 0, POST_X - 0.13, H + 0.04, 0);
  }

  _rod(mesh, ax, ay, az, bx, by, bz) {
    _d.set(bx - ax, by - ay, bz - az);
    const len = _d.length();
    if (!(len > 1e-6)) return;
    mesh.position.set(ax, ay, az);
    mesh.quaternion.setFromUnitVectors(UP, _d.multiplyScalar(1 / len));
    mesh.scale.set(1, len, 1);
  }

  /** 纬度变化：更新地球仪姿态与纬度圈，并清空测量累加器 */
  _onGeo() {
    if (!this.globeTilt) return;
    const lat = this.params.lat * DEG;
    const R = GLOBE_R * 1.012;
    const rc = Math.max(0.004, R * Math.cos(lat));
    this.latRing.geometry.dispose();
    this.latRing.geometry = new THREE.TorusGeometry(rc, 0.0026, 8, 64).rotateX(Math.PI / 2);
    this.latRing.position.y = R * Math.sin(lat);
    this.globeTilt.rotation.x = lat - Math.PI / 2;
    this._resetMeasure();
  }

  _onLength() {
    this.layout();
    this._resetMeasure();
  }

  _resetMeasure() {
    if (!this.state.length) return;
    P.resetMeasure(this.state, 0);
  }

  _syncP() {
    const q = this.params;
    const key = `${q.L}|${q.lat}|${q.k}|${q.damp}`;
    if (key !== this._pKey) {
      this._pKey = key;
      this.p = P.makeParams({ L: q.L, lat: q.lat, k: q.k, damp: q.damp });
    }
  }

  _dragBob(pt) {
    const x = pt.x / S_H;
    const y = -pt.z / S_H;
    const r = Math.hypot(x, y);
    const amp = Math.min(30, Math.max(2, r * 100));
    const dir = (((Math.atan2(x, y) / DEG) % 360) + 360) % 360;
    this.setParam('amp', Math.round(amp * 2) / 2, { silent: true });
    this.setParam('dir', Math.round(dir), { silent: true });
    this._syncP();
    const A = amp / 100;
    const az = dir * DEG;
    const s = this.state;
    P.initPendulum(s, 0, A * Math.sin(az), A * Math.cos(az), 0, 0, this.p);
    this.prev.set(s);
    this.trail?.reset();
  }

  // ------------------------------------------------------------------ 物理
  _initState() {
    this.allocState(P.N_STATE);
    this._syncP();
    const q = this.params;
    const A = q.amp / 100;
    const az = q.dir * DEG;
    const x0 = A * Math.sin(az);
    const y0 = A * Math.cos(az);
    // 横向初速度沿方位角 +90° 方向，使轨迹成为椭圆（e = 0 时退化为直线）
    const v = q.ellip * A * this.p.w0;
    P.initPendulum(this.state, 0, x0, y0, v * Math.cos(az), -v * Math.sin(az), this.p);
    this.layout();
    this._onGeo();
  }

  _afterReset() {
    this.trail?.reset();
  }

  _afterRestore() {
    this.trail?.reset();
  }

  onSeek() {
    this.trail?.reset();
  }

  _step(h) {
    this._syncP();
    P.stepPendulum(this.state, 0, h * this.params.rate, this.p);
  }

  measured() {
    return P.measurePrecession(this.state, 0);
  }

  /** 把当前纬度的实测进动率（已除以 k）记入"进动率–纬度"图 */
  autoRecord(force = false) {
    const m = this.measured();
    if (!force && (!(m.n >= 4) || !Number.isFinite(m.rate))) return null;
    const q = this.params;
    const key = q.lat.toFixed(1);
    const rate = Number.isFinite(m.rate) ? degH(m.rate) : NaN;
    const rec = { key, lat: q.lat, k: q.k, rate, real: rate / q.k, n: m.n };
    const i = this._rec.findIndex((r) => r.key === key);
    if (i >= 0) this._rec[i] = rec;
    else {
      this._rec.push(rec);
      if (this._rec.length > 40) this._rec.shift();
    }
    return rec;
  }

  recordPoint() {
    const m = this.measured();
    if (!(m.n >= 2) || !Number.isFinite(m.rate)) {
      this.ctx.ui.toast('极值点不足两个，暂时无法给出进动率', 'warn', 2600);
      return;
    }
    const r = this.autoRecord(true);
    this.ctx.ui.toast(`已记录：φ = ${latText(r.lat)}，实测 ${fmt(r.rate, 1)} °/h（÷k = ${fmt(r.real, 3)} °/h）`, 'info', 2800);
  }

  clearData() {
    this._rec = [];
    this.ctx.ui.toast('已清除测量数据', 'info', 2000);
  }

  clearTrail() {
    this.trail?.reset();
  }

  onShowChange(key, v) {
    if (key === 'vectors') {
      this.velArrow.setVisible(v);
      this.corArrow.setVisible(v);
    } else if (key === 'trails') this.trail?.setVisible(v);
    else if (key === 'labels') for (const l of this._labels) l.setVisible(v);
  }

  // ------------------------------------------------------------------ 画面同步
  sync(alpha, realDt = 1 / 60) {
    this._syncP();
    const H = this.H;
    const Rw = this.Rw;
    const Rt = this.Rt;
    const x = this.s(P.I_X, alpha);
    const y = this.s(P.I_Y, alpha);
    const vx = this.s(P.I_VX, alpha);
    const vy = this.s(P.I_VY, alpha);
    const rp = Math.hypot(x, y);
    const rTip = Math.min(rp * S_H, Rt * 0.96);
    const sn = rTip / Rt;
    const cs = Math.sqrt(1 - sn * sn);
    const dx = rp > 1e-9 ? x / rp : 0;
    const dz = rp > 1e-9 ? -y / rp : 0; // 北 = −z
    const ux = dx * sn;
    const uz = dz * sn;
    // 摆锤与悬线（摆锤始终在以悬点为球心的球面上）
    this.bob.position.set(ux * Rw, H - cs * Rw, uz * Rw);
    _d.set(ux, -cs, uz);
    this.bob.quaternion.setFromUnitVectors(UP, _w.copy(_d).negate());
    this.wire.position.set(0, H, 0);
    this.wire.quaternion.setFromUnitVectors(UP, _d);
    this.wire.scale.set(1, this.Lv, 1);
    // 尖端在度盘上的投影 → 玫瑰线轨迹
    this.trail._push(ux * Rt, TRAIL_Y, uz * Rt);
    this.trail.update();
    // 摆动平面指示线
    const m = this.measured();
    this.planeLine.rotation.y = Math.PI / 2 - m.psi;
    // 速度与科里奥利力矢量
    if (this.show.vectors) {
      const ox = this.bob.position.x;
      const oy = this.bob.position.y + BOB_R + 0.03;
      const oz = this.bob.position.z;
      _v.set(vx, 0, -vy).multiplyScalar(0.35);
      let len = _v.length();
      if (len > 0.16) _v.multiplyScalar(0.16 / len);
      this.velArrow.set(_w.set(ox, oy, oz), _v);
      const c = 2 * this.p.om;
      _v.set(c * vy, 0, c * vx).multiplyScalar(6);
      len = _v.length();
      if (len > 0.16) _v.multiplyScalar(0.16 / len);
      this.corArrow.set(_w.set(ox, oy, oz), _v);
    }
    // 地球仪自转弧缓慢转动
    this.spinArc.rotation.y = (this.spinArc.rotation.y + realDt * 0.5) % TAU;
    // 旋钮指示倍率
    this.knob.rotation.z = -((Math.log(this.params.k) / Math.log(2000)) * 2.4 - 1.2);
    this.autoRecord();
  }

  // ------------------------------------------------------------------ 读数
  readouts() {
    const q = this.params;
    const m = this.measured();
    const th = degH(P.precessionRate(q.lat)); // 理论（真实地球）
    const meas = Number.isFinite(m.rate) ? degH(m.rate) : NaN; // 模拟中的实测（含 k）
    const real = Number.isFinite(meas) ? meas / q.k : NaN;
    const T = P.pendulumPeriod(q.L);
    const tp = P.precessionPeriod(q.lat) / 3600;
    const E = P.energy(this.state, 0, this.p);
    const E0 = this.state[P.I_E0];
    const err = E0 > 0 ? Math.abs((E - E0) / E0) : 0;
    const rel = Number.isFinite(real) && Math.abs(th) > 1e-9 ? Math.abs(real / th - 1) : NaN;
    const psi = ((((m.psi / DEG) % 180) + 180) % 180).toFixed(1);
    return [
      { label: '纬度 φ', value: latText(q.lat), unit: '', tone: 'a' },
      { label: '摆长 L', value: q.L.toFixed(1), unit: 'm' },
      { label: '单摆周期 T（理论）', value: T.toFixed(3), unit: 's' },
      { label: '实测周期 T', value: fmt(m.period, 3), unit: 's', tone: Number.isFinite(m.period) && Math.abs(m.period / T - 1) < 0.02 ? 'good' : 'b' },
      { label: '进动角速度（理论 Ω·sinφ）', value: fmt(th, 2), unit: '°/h', tone: 'a' },
      { label: '实测进动角速度（模拟）', value: fmt(meas, 1), unit: '°/h', tone: 'b' },
      { label: '实测 ÷ k（应等于 Ω·sinφ）', value: fmt(real, 3), unit: '°/h', tone: Number.isFinite(rel) ? (rel < 0.03 ? 'good' : 'warn') : '' },
      { label: '摆动平面方位角 ψ', value: psi, unit: '°' },
      { label: '当前振幅 A', value: fmt(m.amp * 100, 1), unit: 'cm' },
      { label: '自转加速倍率 k', value: String(q.k), unit: '×' },
      { label: '进动周期 T_p（真实）', value: Number.isFinite(tp) ? tp.toFixed(1) : '∞', unit: 'h' },
      { label: '进动周期 T_p ÷ k（模拟）', value: Number.isFinite(tp) ? ((tp * 3600) / q.k).toFixed(1) : '∞', unit: 's' },
      { label: q.damp > 0 ? '机械能衰减 |ΔE/E₀|' : '能量相对误差 |ΔE/E₀|', value: sciHtml(err, 1), html: true, tone: q.damp > 0 ? 'warn' : err < 1e-6 ? 'good' : 'warn' },
      { label: '初始摆角 A₀/L', value: (q.amp / 100 / q.L).toFixed(3), unit: 'rad', tone: q.amp / 100 / q.L > 0.2 ? 'warn' : '' },
    ];
  }

  series() {
    const s = this.state;
    const m = this.measured();
    return {
      lat_deg: this.params.lat,
      L_m: this.params.L,
      k: this.params.k,
      x_m: s[P.I_X],
      y_m: s[P.I_Y],
      vx: s[P.I_VX],
      vy: s[P.I_VY],
      psi_deg: m.psi / DEG,
      amp_m: m.amp,
      rate_deg_h: Number.isFinite(m.rate) ? degH(m.rate) : NaN,
      rate_over_k_deg_h: Number.isFinite(m.rate) ? degH(m.rate) / this.params.k : NaN,
      period_s: m.period,
      E: P.energy(s, 0, this.p),
    };
  }
}

export function create(ctx) {
  return new FoucaultExperiment(ctx);
}
