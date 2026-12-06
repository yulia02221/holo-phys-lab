// ============================================================================
// 实验 · 阴极射线管（示波管）
// 传统教具难以展示：电子束在偏转板中的抛体轨迹、偏转灵敏度与加速电压的关系、李萨如图形
// ============================================================================
import * as THREE from 'three';
import { Experiment, sci } from '../../core/experiment.js';
import { LinePlot, PhasePlot, CustomPlot, PALETTE, niceTicks } from '../../core/plotting.js';
import { Trail } from '../../core/interact.js';
import { drawnTexture } from '../../core/textures.js';
import { LAB } from '../../core/environment.js';
import { tubeCable } from '../../core/props.js';
import { QE } from '../../physics/em.js';
import * as P from './physics.js';

export const meta = {
  id: 'crt',
  name: '阴极射线管',
  en: 'CATHODE RAY TUBE',
  tagline: '电子枪、静电偏转与荧光屏：李萨如图形与偏转灵敏度',
};

const G = P.GEOM;
const TUBE_X = -0.3; // 管组原点（阴极）x
const TUBE_Y = 0.175; // 管轴高度
const TUBE_Z = 0.03; // 管组原点 z
const BASE_T = 0.016;
const SCREEN_R = 0.058; // 屏在场景中的半径
const N_E = 14; // 沿束流运动的示意电子数
const S = { UX: 0, UY: 1, SPX: 2, SPY: 3, FLAG: 4, SIGT: 5 };
const N_STATE = 6;

const _m4 = new THREE.Matrix4();
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _p = { x: 0, y: 0 };

function drawPanel(g, w, h, title) {
  g.clearRect(0, 0, w, h);
  g.fillStyle = '#0b1117';
  g.fillRect(0, 0, w, h);
  g.strokeStyle = 'rgba(120,220,255,0.3)';
  g.lineWidth = 2;
  g.strokeRect(4, 4, w - 8, h - 8);
  g.fillStyle = '#04090d';
  g.fillRect(w * 0.06, h * 0.2, w * 0.4, h * 0.46);
  g.strokeStyle = 'rgba(111,230,255,0.55)';
  g.strokeRect(w * 0.06, h * 0.2, w * 0.4, h * 0.46);
  g.fillStyle = 'rgba(207,230,242,0.78)';
  g.font = `600 ${Math.round(h * 0.14)}px Bahnschrift, "Microsoft YaHei UI", sans-serif`;
  g.textAlign = 'left';
  g.textBaseline = 'alphabetic';
  g.fillText(title, w * 0.07, h * 0.88);
  // 旋钮刻度
  const cx = w * 0.73;
  const cy = h * 0.56;
  const R = h * 0.4;
  g.strokeStyle = '#cfe6f2';
  for (let i = 0; i <= 24; i++) {
    const a = ((-140 + i * 11.67) * Math.PI) / 180;
    const major = i % 4 === 0;
    g.lineWidth = major ? 2.5 : 1.2;
    g.beginPath();
    g.moveTo(cx + R * 0.78 * Math.sin(a), cy - R * 0.78 * Math.cos(a));
    g.lineTo(cx + R * (major ? 0.98 : 0.9) * Math.sin(a), cy - R * (major ? 0.98 : 0.9) * Math.cos(a));
    g.stroke();
  }
}

export class CrtExperiment extends Experiment {
  constructor(ctx) {
    super(ctx);
    Object.assign(this, meta);
    this.physicsDt = 1 / 240;
    this.historyInterval = 0.25;
    this.sampleInterval = 1 / 600;
    this.camera = { position: [0.62, 1.6, 0.8], target: [0, 1.08, -0.02] };
    this.activePreset = 'dc';
    this._pts = []; // 记录的 (U_y, y, U_a) 数据点
    this._fit = null;
    this._sweep = null;
    this._lastDrawT = 0;
    this._labels = [];
    this.tips = [
      '直接拖拽荧光屏：光点会跟着指针移动——这相当于调节两对偏转板的直流电压。',
      '把加速电压 U_a 从 1 kV 调到 2 kV：同样的板压下偏转减半，因为电子飞得更快、在板间停留的时间更短。',
      '点击"自动扫描 U_y"：仪器自动改变竖直偏转板电压并记录光点位置，用直线拟合出偏转灵敏度。',
      '让 X、Y 信号同频同幅、相位差 90°：屏上出现圆；频率比 2:1 时出现"8 字"李萨如图形。',
      '把偏转电压调得过大：电子束会打到偏转板上，屏上光点消失——这就是偏转板的"截止"。',
      '右侧"电子束轨迹"图实时显示电子在两对偏转板之间的抛物线与出射后的直线。',
    ];
  }

  // ------------------------------------------------------------------ 参数
  defineParams() {
    return [
      { key: 'Ua', label: '加速电压 U_a', unit: 'kV', min: 0.5, max: 3, step: 0.05, value: 1, group: '电子枪 · GUN', hint: '决定电子速度 v = √(2eU_a/m)' },
      { key: 'beam', label: '束流强度', unit: '', min: 0.1, max: 1, step: 0.05, value: 0.8, group: '电子枪 · GUN', hint: '只影响光点亮度' },
      { key: 'ux', label: '水平偏转 U_x（直流）', unit: 'V', min: -60, max: 60, step: 1, value: 0, group: '偏转板 · PLATES' },
      { key: 'uy', label: '竖直偏转 U_y（直流）', unit: 'V', min: -60, max: 60, step: 1, value: 20, group: '偏转板 · PLATES', hint: '可直接拖拽荧光屏' },
      { key: 'ax', label: 'X 信号幅度', unit: 'V', min: 0, max: 60, step: 1, value: 0, group: '信号源 · SIGNAL' },
      { key: 'ay', label: 'Y 信号幅度', unit: 'V', min: 0, max: 60, step: 1, value: 0, group: '信号源 · SIGNAL' },
      { key: 'fx', label: 'X 信号频率 f_x', unit: 'Hz', min: 1, max: 200, step: 1, value: 50, group: '信号源 · SIGNAL' },
      { key: 'fy', label: 'Y 信号频率 f_y', unit: 'Hz', min: 1, max: 200, step: 1, value: 50, group: '信号源 · SIGNAL' },
      { key: 'phase', label: 'Y 信号相位 φ', unit: '°', min: 0, max: 360, step: 5, value: 90, group: '信号源 · SIGNAL' },
      { key: 'rate', label: '时间流速', unit: '×', min: 0.05, max: 2, step: 0.05, value: 1, group: '显示 · VIEW', hint: '调小可看清光点的运动' },
    ];
  }

  _set(o) {
    for (const [k, v] of Object.entries(o)) this.params[k] = v;
  }

  definePresets() {
    return [
      { id: 'dc', name: '直流偏转', desc: '只加竖直偏转电压 20 V：光点向上偏转，偏转量 y = S·U_y。', apply: (e) => e._set({ Ua: 1, beam: 0.8, ux: 0, uy: 20, ax: 0, ay: 0, fx: 50, fy: 50, phase: 90, rate: 1 }) },
      { id: 'circle', name: '圆形李萨如图形', desc: 'X、Y 同频（50 Hz）同幅、相位差 90°：光点做匀速圆周运动。', apply: (e) => e._set({ Ua: 1, beam: 0.8, ux: 0, uy: 0, ax: 35, ay: 35, fx: 50, fy: 50, phase: 90, rate: 1 }) },
      { id: 'eight', name: '8 字形（2:1）', desc: 'f_x = 100 Hz、f_y = 50 Hz：频率比 2:1 的李萨如图形。', apply: (e) => e._set({ Ua: 1, beam: 0.8, ux: 0, uy: 0, ax: 35, ay: 35, fx: 100, fy: 50, phase: 0, rate: 1 }) },
      { id: 'sine', name: '正弦波形', desc: 'X 方向慢扫描（2 Hz）、Y 方向 50 Hz 正弦：屏上显示正弦曲线。', apply: (e) => e._set({ Ua: 1, beam: 0.8, ux: 0, uy: 0, ax: 45, ay: 35, fx: 2, fy: 50, phase: 0, rate: 1 }) },
      { id: 'fast', name: '高加速电压', desc: 'U_a = 2.5 kV：电子速度增大，同样的板压下偏转明显减小。', apply: (e) => e._set({ Ua: 2.5, beam: 0.8, ux: 0, uy: 20, ax: 0, ay: 0, fx: 50, fy: 50, phase: 90, rate: 1 }) },
      { id: 'block', name: '打到偏转板', desc: '偏转电压 400 V 过大：电子束在偏转板内就打到极板，屏上没有光点。', apply: (e) => e._set({ Ua: 1, beam: 0.8, ux: 0, uy: 400, ax: 0, ay: 0, fx: 50, fy: 50, phase: 90, rate: 1 }) },
    ];
  }

  defineActions() {
    return [
      { id: 'sweep', label: '自动扫描 U_y', primary: true, hint: '自动改变竖直偏转电压并记录光点位置，拟合偏转灵敏度', run: (e) => e.startSweep() },
      { id: 'record', label: '记录数据点', hint: '记录当前的 (U_y, y, U_a)', run: (e) => e.recordPoint() },
      { id: 'clear', label: '清除测量数据', run: (e) => e.clearData() },
    ];
  }

  // ------------------------------------------------------------------ 教学数据
  _theoryS(Ua) {
    return P.sensitivity(Ua * 1000, G.zY1 - G.zY0, G.zScreen - G.zY1, G.dY);
  }

  defineTasks() {
    return [
      {
        id: 'sens',
        title: '测量偏转灵敏度',
        prompt: '在 X、Y 信号幅度均为 0 时，记录至少两个不同 U_y 下的光点位置（点击"记录数据点"或"自动扫描 U_y"），拟合出的灵敏度与理论值 S = l(l/2+D)/(2U_a d) 相差小于 5%。',
        hint: '把 U_y 调到 10 V 记录一次，再调到 30 V 记录一次；也可以直接用"自动扫描 U_y"。',
        explain: '偏转灵敏度 S = y/U_d 只由管子的几何尺寸（偏转板长度 l、板间距 d、板到屏的距离 D）和加速电压决定，与偏转电压无关。',
        check: (e) => {
          const f = e._fit;
          const S = e._theoryS(e.params.Ua);
          const rel = f ? Math.abs(f.k / S - 1) : 1;
          const okUa = f ? e._pts.every((p) => Math.abs(p.Ua - e.params.Ua) < 1e-6) : false;
          return { done: !!f && okUa && rel < 0.05 && f.n >= 2, progress: f ? Math.min(1, 1 - rel / 0.05) : Math.min(0.6, e._pts.length / 2), note: f ? `实测 S = ${(f.k * 1000).toFixed(3)} mm/V，理论 ${(S * 1000).toFixed(3)} mm/V（偏差 ${(rel * 100).toFixed(2)}%）` : `已记录 ${e._pts.length} 个点` };
        },
      },
      {
        id: 'ua',
        title: '偏转与加速电压成反比',
        prompt: '在同样的 U_y 下，用两个不同的加速电压各记录一个点，确认偏转量之比等于加速电压之比的倒数（偏差小于 5%）。',
        hint: 'U_y 保持 20 V：U_a = 1 kV 记录一次，U_a = 2 kV 再记录一次。',
        explain: '电子速度 v = √(2eU_a/m)，在偏转板中停留的时间 t = l/v，偏转量 y ∝ a·t² ∝ U_y/U_a。所以加速电压越高，电子越"硬"，越难偏转。',
        check: (e) => {
          const pts = e._pts.filter((p) => Math.abs(p.U) > 1);
          for (let i = 0; i < pts.length; i++) {
            for (let j = i + 1; j < pts.length; j++) {
              const a = pts[i];
              const b = pts[j];
              if (Math.abs(a.U - b.U) > 0.5 || Math.abs(a.Ua / b.Ua - 1) < 0.3) continue;
              const rel = Math.abs(a.y / b.y - b.Ua / a.Ua) / (b.Ua / a.Ua);
              if (rel < 0.05) return { done: true, progress: 1, note: `U_a ${a.Ua}→${b.Ua} kV 时偏转 ${(a.y * 1000).toFixed(1)}→${(b.y * 1000).toFixed(1)} mm` };
            }
          }
          return { done: false, progress: Math.min(0.8, pts.length / 2), note: `已记录 ${pts.length} 个点（需相同 U_y、不同 U_a）` };
        },
      },
      {
        id: 'circle',
        title: '调出圆形李萨如图形',
        prompt: '让 X、Y 信号同频（相差 <1%）、同幅（相差 <5%）、相位差 90°（±5°），且幅度大于 5 V。',
        hint: 'f_x = f_y = 50 Hz，X、Y 幅度都调到 35 V，相位 90°。',
        explain: '两个互相垂直的同频简谐振动合成：相位差 90° 且振幅相等时，轨迹是圆；相位差 0° 或 180° 时退化为一条直线。',
        check: (e) => {
          const q = e.params;
          const ok = Math.abs(q.fx / q.fy - 1) < 0.01 && q.ax > 5 && q.ay > 5 && Math.abs(q.ax / q.ay - 1) < 0.05 && Math.abs(((q.phase % 180) + 180) % 180 - 90) < 5;
          return { done: ok, progress: ok ? 1 : 0.4, note: `f_x:f_y = ${q.fx}:${q.fy}，幅度 ${q.ax}:${q.ay} V，相位 ${q.phase}°` };
        },
      },
      {
        id: 'eight',
        title: '调出 8 字形李萨如图形',
        prompt: '让频率比为 2:1（或 1:2），两路幅度都大于 5 V。',
        hint: 'f_x = 100 Hz、f_y = 50 Hz（或反过来）。',
        explain: '李萨如图形的形状由频率比决定：屏幕上水平方向往复 2 次的同时竖直方向往复 1 次，就画出"8 字"。',
        check: (e) => {
          const q = e.params;
          const r = q.fx / q.fy;
          const ok = (Math.abs(r - 2) < 0.02 || Math.abs(r - 0.5) < 0.01) && q.ax > 5 && q.ay > 5;
          return { done: ok, progress: ok ? 1 : 0.4, note: `f_x:f_y = ${q.fx}:${q.fy}` };
        },
      },
      {
        id: 'block',
        title: '让电子束打到偏转板',
        prompt: '把偏转电压调大，直到电子束在偏转板内就被挡住（屏上光点消失）。',
        hint: '把 U_y 调到 300 V 以上；注意偏转板间距只有 12 mm。',
        explain: '电子在偏转板内的偏转量超过板间距的一半就会撞上极板。板压过大时电子束被"截止"，这也是示波管偏转范围的限制。',
        check: (e) => ({ done: e.state[S.FLAG] % 2 >= 1, progress: e.state[S.FLAG] % 2 >= 1 ? 1 : Math.min(0.8, Math.abs(e.params.uy) / 300), note: `U_y = ${e.params.uy} V` }),
      },
      {
        id: 'linear',
        title: '验证偏转与板压成正比',
        prompt: '在同一加速电压下记录 3 个以上不同 U_y 的点，确认偏转量与板压成正比（线性拟合 R² > 0.995）。',
        hint: 'U_y 分别取 10、20、30 V，各记录一次。',
        explain: '在偏转板间电子受到恒定的电场力，做匀变速运动：偏转量与板压成正比，这就是示波管能用来测量电压的原因。',
        check: (e) => {
          const f = e._fit;
          return { done: !!f && f.n >= 3 && f.r2 > 0.995, progress: f ? Math.min(1, f.n / 3) * 0.5 + 0.5 * f.r2 : Math.min(0.4, e._pts.length / 3), note: f ? `${f.n} 个点，R² = ${f.r2.toFixed(4)}` : `已记录 ${e._pts.length} 个点` };
        },
      },
    ];
  }

  defineKnowledge() {
    return [
      {
        title: '示波管的结构',
        html: `示波管由三部分组成：<b>电子枪</b>（灯丝加热阴极发射电子，加速阳极把电子加速到速度 v）、<b>偏转板</b>（两对互相垂直的金属板，加上电压后使电子束偏转）、<b>荧光屏</b>（电子打上去发光，形成光点）。
        <div class="formula">v = √(2eU<sub>a</sub>/m)</div>
        1 kV 加速电压下电子速度约 1.88×10⁷ m/s（约为光速的 6%）。`,
      },
      {
        title: '静电偏转',
        html: `电子以速度 v 沿轴线进入长度为 l、板间距为 d 的偏转板，板间电场 E = U<sub>d</sub>/d 使电子获得横向加速度 a = eU<sub>d</sub>/(m·d)。在板内做抛体运动：
        <div class="formula">y₁ = ½·a·t²，　t = l/v</div>
        离开偏转板后沿切线匀速飞到荧光屏，总偏转量为
        <div class="formula">y = <span class="frac"><span>l·(l/2 + D)</span><span>2·U<sub>a</sub>·d</span></span>·U<sub>d</sub> = S·U<sub>d</sub></div>
        其中 D 是偏转板出口到屏的距离，S 称为<b>偏转灵敏度</b>。`,
      },
      {
        title: '偏转灵敏度与加速电压',
        html: `偏转灵敏度只由几何尺寸与加速电压决定：
        <div class="formula">S = l·(l/2 + D)/(2·U<sub>a</sub>·d)</div>
        加速电压越高，电子飞得越快，在偏转板中停留的时间越短，偏转越小——所以 y ∝ 1/U<sub>a</sub>。`,
      },
      {
        title: '李萨如图形',
        html: `在 X、Y 偏转板上分别加正弦电压，光点同时参与两个互相垂直的简谐振动：
        <div class="formula">x = A<sub>x</sub>·sin(2πf<sub>x</sub>t)，　y = A<sub>y</sub>·sin(2πf<sub>y</sub>t + φ)</div>
        轨迹形状由频率比 f<sub>x</sub>:f<sub>y</sub> 与相位差 φ 决定：同频同幅、φ = 90° 时为圆，φ = 0° 时为直线；频率比 2:1 时为"8 字"。示波器正是用它来比较两个信号的频率。`,
      },
      {
        title: '荧光屏与余辉',
        html: `荧光粉被电子轰击后发光，并在一段时间内逐渐熄灭（<b>余辉</b>）。电子束每时每刻只打出一个光点，我们看到的连续曲线是光点快速运动与余辉共同作用的结果。`,
      },
    ];
  }

  defineExtensions() {
    return [
      { q: '为什么两对偏转板互不影响？', a: '因为偏转板的电场都垂直于电子的前进方向，只改变横向速度，不改变轴向速度。先经过的竖直偏转板不会改变电子到达水平偏转板时的速度，所以两对板的偏转可以独立计算、直接叠加。' },
      { q: '为什么示波管的偏转板要做成"喇叭口"？', a: '为了在同样的板压下得到更大的偏转：加大板长 l、减小板间距 d、加大板到屏的距离 D 都能提高灵敏度。实际管子里偏转板常做成向外张开的形状。' },
      { q: '磁偏转和静电偏转有什么区别？', a: '磁偏转的偏转量与电子速度成反比（洛伦兹力提供向心力），而静电偏转与速度的平方成反比。因此磁偏转更适合高能电子（显像管），静电偏转适合低能电子（示波管）。' },
      { q: '为什么光点会"拖"出一条曲线？', a: '荧光粉有余辉：电子打上去后亮度按指数衰减。示波器正是利用这一点，把快速变化的光点轨迹"保留"下来形成波形。' },
      { q: '如果只加水平偏转电压会怎样？', a: '光点只沿水平方向移动，轨迹是一条水平线段。示波器扫描时给 X 偏转板加锯齿波电压，使光点匀速扫过屏幕。' },
      { q: '偏转电压为什么不能无限大？', a: '电子在偏转板内的横向位移超过板间距的一半就会撞到极板，电子束被截止。所以偏转范围由板间距和加速电压共同决定。' },
    ];
  }

  defineGraphs() {
    return [
      new CustomPlot({
        title: '屏上光点轨迹（李萨如图形，解析曲线）',
        height: 200,
        xLabel: 'x (mm)',
        yLabel: 'y (mm)',
        draw: function (g, w, h, e) {
          const q = e.params;
          const Ua = q.Ua * 1000;
          const R = this._axes(g, w, h, [-55, 55], [-55, 55], { xTicks: niceTicks(-55, 55, 5), yTicks: niceTicks(-55, 55, 5) });
          const X = (x) => R.x0 + (R.pw * (x + 55)) / 110;
          const Y = (y) => R.y0 + R.ph * (1 - (y + 55)) / 110;
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          // 解析曲线：画出最近两个"慢周期"的轨迹（与采样率无关，高频也不混叠）
          const ph = (q.phase * Math.PI) / 180;
          const T = 2 / Math.max(0.5, Math.min(q.fx, q.fy));
          const t0 = e.state[S.SIGT];
          const N = 480;
          g.strokeStyle = PALETTE.green;
          g.lineWidth = 1.8;
          g.shadowColor = PALETTE.green;
          g.shadowBlur = 6;
          g.beginPath();
          let pen = false;
          for (let i = 0; i <= N; i++) {
            const t = t0 - T + (T * i) / N;
            const sp = P.spot(Ua, P.signal(q.uy, q.ay, q.fy, t, ph), P.signal(q.ux, q.ax, q.fx, t, 0));
            if (sp.blocked || !sp.onScreen) {
              pen = false;
              continue;
            }
            const px = X(sp.x * 1000);
            const py = Y(sp.y * 1000);
            if (!pen) {
              g.moveTo(px, py);
              pen = true;
            } else g.lineTo(px, py);
          }
          g.stroke();
          g.shadowBlur = 0;
          g.restore();
          // 当前光点
          const cx = X(Math.max(-55, Math.min(55, e.state[S.SPX] * 1000)));
          const cy = Y(Math.max(-55, Math.min(55, e.state[S.SPY] * 1000)));
          g.fillStyle = '#fff';
          g.shadowColor = PALETTE.white;
          g.shadowBlur = 8;
          g.beginPath();
          g.arc(cx, cy, 3, 0, Math.PI * 2);
          g.fill();
          g.shadowBlur = 0;
        },
      }),
      new LinePlot({
        title: '光点位置随时间',
        window: 0.12,
        yLabel: 'mm',
        xLabel: 't (s)',
        series: [
          { label: 'x', color: PALETTE.cyan, get: (e) => e.state[S.SPX] * 1000 },
          { label: 'y', color: PALETTE.amber, get: (e) => e.state[S.SPY] * 1000 },
        ],
      }),
      new CustomPlot({
        title: '偏转量 y – 竖直偏转电压 U_y（实测点与理论直线）',
        height: 190,
        xLabel: 'U_y (V)',
        yLabel: 'y (mm)',
        draw: function (g, w, h, e) {
          const Ua = e.params.Ua * 1000;
          const Sens = e._theoryS(e.params.Ua);
          const xlo = -60;
          const xhi = 60;
          const ymax = Math.max(5, Sens * 60 * 1000 * 1.15);
          const R = this._axes(g, w, h, [xlo, xhi], [-ymax, ymax], { xTicks: niceTicks(xlo, xhi, 6), yTicks: niceTicks(-ymax, ymax, 4) });
          const X = (u) => R.x0 + (R.pw * (u - xlo)) / (xhi - xlo);
          const Y = (y) => R.y0 + R.ph * (1 - (y + ymax) / (2 * ymax));
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          // 理论直线
          g.strokeStyle = PALETTE.cyan;
          g.lineWidth = 2;
          g.shadowColor = PALETTE.cyan;
          g.shadowBlur = 6;
          g.beginPath();
          g.moveTo(X(xlo), Y(Sens * xlo * 1000));
          g.lineTo(X(xhi), Y(Sens * xhi * 1000));
          g.stroke();
          g.shadowBlur = 0;
          // 实测点
          g.fillStyle = PALETTE.amber;
          for (const p of e._pts) {
            if (Math.abs(p.Ua - e.params.Ua) > 1e-6) continue;
            g.beginPath();
            g.arc(X(p.U), Y(p.y * 1000), 3, 0, Math.PI * 2);
            g.fill();
          }
          g.restore();
          // 当前工作点
          const cy = Y(Math.max(-ymax, Math.min(ymax, e.state[S.SPY] * 1000)));
          g.fillStyle = '#fff';
          g.shadowColor = PALETTE.white;
          g.shadowBlur = 8;
          g.beginPath();
          g.arc(X(e.state[S.UY]), cy, 3.2, 0, Math.PI * 2);
          g.fill();
          g.shadowBlur = 0;
          void Ua;
        },
      }),
      new CustomPlot({
        title: '偏转灵敏度 S – 1/U_a（应为过原点的直线）',
        height: 190,
        xLabel: '1/U_a (kV⁻¹)',
        yLabel: 'S (mm/V)',
        draw: function (g, w, h, e) {
          const xlo = 0.3;
          const xhi = 2.1;
          const k = ((G.zY1 - G.zY0) * ((G.zY1 - G.zY0) / 2 + (G.zScreen - G.zY1))) / (2 * G.dY); // mm/V · kV
          const ymax = Math.max(0.5, k * xhi * 1.15);
          const R = this._axes(g, w, h, [xlo, xhi], [0, ymax], { xTicks: niceTicks(xlo, xhi, 5), yTicks: niceTicks(0, ymax, 4) });
          const X = (u) => R.x0 + (R.pw * (u - xlo)) / (xhi - xlo);
          const Y = (s) => R.y0 + R.ph * (1 - s / ymax);
          g.save();
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          g.strokeStyle = PALETTE.violet;
          g.lineWidth = 2;
          g.shadowColor = PALETTE.violet;
          g.shadowBlur = 6;
          g.beginPath();
          g.moveTo(X(xlo), Y(k * xlo));
          g.lineTo(X(xhi), Y(k * xhi));
          g.stroke();
          g.shadowBlur = 0;
          g.fillStyle = PALETTE.amber;
          for (const p of e._pts) {
            if (Math.abs(p.U) < 1) continue;
            g.beginPath();
            g.arc(X(1 / p.Ua), Y((p.y / p.U) * 1000), 3, 0, Math.PI * 2);
            g.fill();
          }
          g.restore();
        },
      }),
      new CustomPlot({
        title: '电子束轨迹（竖直偏转 y 随轴向位置 z）',
        height: 190,
        xLabel: 'z (mm)',
        yLabel: 'y (mm)',
        draw: function (g, w, h, e) {
          const Ua = e.params.Ua * 1000;
          const Uy = e.state[S.UY];
          const Ux = e.state[S.UX];
          const ymax = 30;
          const R = this._axes(g, w, h, [0, G.zScreen * 1000], [-ymax, ymax], { xTicks: niceTicks(0, G.zScreen * 1000, 5), yTicks: niceTicks(-ymax, ymax, 4) });
          const X = (z) => R.x0 + (R.pw * z) / (G.zScreen * 1000);
          const Y = (y) => R.y0 + R.ph * (1 - (y + ymax) / (2 * ymax));
          // 偏转板位置
          g.save();
          g.fillStyle = 'rgba(255,180,84,0.12)';
          g.fillRect(X(G.zY0 * 1000), R.y0, X(G.zY1 * 1000) - X(G.zY0 * 1000), R.ph);
          g.fillStyle = 'rgba(111,230,255,0.1)';
          g.fillRect(X(G.zX0 * 1000), R.y0, X(G.zX1 * 1000) - X(G.zX0 * 1000), R.ph);
          g.beginPath();
          g.rect(R.x0, R.y0, R.pw, R.ph);
          g.clip();
          const sp = P.spot(Ua, Uy, Ux);
          g.strokeStyle = PALETTE.green;
          g.lineWidth = 2;
          g.shadowColor = PALETTE.green;
          g.shadowBlur = 6;
          g.beginPath();
          const N = 60;
          const zEnd = sp.blockedY ? G.zY1 : sp.blockedX ? G.zX1 : G.zScreen;
          for (let i = 0; i <= N; i++) {
            const z = (zEnd * i) / N;
            P.beamPoint(Ua, Uy, Ux, z, _p);
            if (i === 0) g.moveTo(X(z * 1000), Y(_p.y * 1000));
            else g.lineTo(X(z * 1000), Y(_p.y * 1000));
          }
          g.stroke();
          g.restore();
          g.save();
          g.font = '10px Bahnschrift, "Microsoft YaHei UI", sans-serif';
          g.fillStyle = PALETTE.amber;
          g.textAlign = 'center';
          g.textBaseline = 'top';
          g.fillText('Y 板', X(((G.zY0 + G.zY1) / 2) * 1000), R.y0 + 2);
          g.fillStyle = PALETTE.cyan;
          g.fillText('X 板', X(((G.zX0 + G.zX1) / 2) * 1000), R.y0 + 2);
          g.restore();
        },
      }),
    ];
  }

  // ------------------------------------------------------------------ 场景
  build() {
    const { mat } = this.ctx;
    let curParent = this.root;
    const add = (geo, material, cast = true, receive = true, parent = curParent) => {
      const m = new THREE.Mesh(geo, material);
      m.castShadow = cast;
      m.receiveShadow = receive;
      parent.add(m);
      return m;
    };
    // 示波管整体放在一个可旋转的组里：组内局部 +z 为电子束方向
    this.tube = new THREE.Group();
    this.tube.position.set(TUBE_X, 0, TUBE_Z);
    this.tube.rotation.y = Math.PI / 2; // 电子束沿世界 +x，荧光屏朝 +x
    this.root.add(this.tube);
    this.tube.updateMatrixWorld(true);
    curParent = this.tube;
    const X0 = 0;
    const Y0 = TUBE_Y;
    const Z0 = 0;

    // —— 底板 ——
    curParent = this.root;
    const base = add(new THREE.BoxGeometry(0.96, BASE_T, 0.56), mat.blackAnodized);
    base.position.set(-0.02, BASE_T / 2, -0.03);
    curParent = this.tube;

    // —— 玻璃管：颈 + 锥体 ——
    const glass = mat.glass.clone();
    glass.userData.shared = false;
    glass.opacity = 0.06;
    glass.envMapIntensity = 0.5;
    glass.side = THREE.FrontSide;
    const neck = add(new THREE.CylinderGeometry(0.026, 0.026, 0.2, 40, 1, true).rotateX(Math.PI / 2), glass, false, false);
    neck.position.set(X0, Y0, Z0 + 0.1);
    const funnel = add(new THREE.CylinderGeometry(SCREEN_R, 0.026, G.zScreen - 0.2, 48, 1, true).rotateX(Math.PI / 2), glass, false, false);
    funnel.position.set(X0, Y0, Z0 + (0.2 + G.zScreen) / 2);

    // —— 荧光屏（动态贴图）——
    this.screenCanvas = document.createElement('canvas');
    this.screenCanvas.width = 256;
    this.screenCanvas.height = 256;
    this.sctx = this.screenCanvas.getContext('2d');
    this.sctx.fillStyle = '#030a0c';
    this.sctx.fillRect(0, 0, 256, 256);
    this.screenTex = new THREE.CanvasTexture(this.screenCanvas);
    this.screenTex.colorSpace = THREE.SRGBColorSpace;
    this.screenMat = new THREE.MeshBasicMaterial({ map: this.screenTex });
    this.screenMat.userData.shared = false;
    this.screenMesh = add(new THREE.CircleGeometry(SCREEN_R, 56), this.screenMat, false, false);
    this.screenMesh.position.set(X0, Y0, Z0 + G.zScreen);
    const rim = add(new THREE.TorusGeometry(SCREEN_R, 0.004, 12, 64), mat.darkMetal);
    rim.position.set(X0, Y0, Z0 + G.zScreen);

    // —— 电子枪 ——
    const cathode = add(new THREE.CylinderGeometry(0.008, 0.008, 0.014, 24).rotateX(Math.PI / 2), mat.darkMetal);
    cathode.position.set(X0, Y0, Z0 + 0.007);
    this.heaterMat = new THREE.MeshBasicMaterial({ color: 0xff7a2a });
    this.heaterMat.userData.shared = false;
    const heater = add(new THREE.SphereGeometry(0.0045, 12, 8), this.heaterMat, false, false);
    heater.position.set(X0, Y0, Z0 - 0.003);
    const anode = add(new THREE.TorusGeometry(0.011, 0.003, 12, 40), mat.steel);
    anode.position.set(X0, Y0, Z0 + G.zAnode);
    const focus = add(new THREE.CylinderGeometry(0.012, 0.012, 0.028, 28, 1, true).rotateX(Math.PI / 2), mat.steel);
    focus.position.set(X0, Y0, Z0 + 0.028);

    // —— 偏转板 ——
    const lY = G.zY1 - G.zY0;
    const lX = G.zX1 - G.zX0;
    const plateT = 0.0016;
    this.plateY = [];
    this.plateX = [];
    for (const sy of [-1, 1]) {
      const p = add(new THREE.BoxGeometry(0.022, plateT, lY), mat.brass);
      p.position.set(X0, Y0 + sy * (G.dY / 2 + plateT / 2), Z0 + (G.zY0 + G.zY1) / 2);
      this.plateY.push(p);
    }
    for (const sx of [-1, 1]) {
      const p = add(new THREE.BoxGeometry(plateT, 0.022, lX), mat.brass);
      p.position.set(X0 + sx * (G.dX / 2 + plateT / 2), Y0, Z0 + (G.zX0 + G.zX1) / 2);
      this.plateX.push(p);
    }
    // 极板引线
    const leadGeo = new THREE.CylinderGeometry(0.0014, 0.0014, 1, 10);
    const lead = (x, yTop, z) => {
      const m = add(leadGeo, mat.steel);
      const len = yTop - (BASE_T + 0.03);
      m.scale.y = len;
      m.position.set(x, BASE_T + 0.03 + len / 2, z);
    };
    for (const sx of [-1, 1]) lead(X0 + sx * 0.016, Y0 - G.dY / 2, Z0 + (G.zY0 + G.zY1) / 2);
    for (const sx of [-1, 1]) lead(X0 + sx * (G.dX / 2), Y0 - 0.011, Z0 + (G.zX0 + G.zX1) / 2);

    // —— 管座与鞍座 ——
    const socket = add(new THREE.BoxGeometry(0.075, 0.05, 0.06), mat.plasticBlack);
    socket.position.set(X0, BASE_T + 0.025, Z0 - 0.005);
    const saddleH = Y0 - 0.026 - BASE_T;
    for (const z of [Z0 + 0.07, Z0 + 0.185]) {
      const s = add(new THREE.TorusGeometry(0.03, 0.004, 12, 40, Math.PI).rotateZ(Math.PI), mat.darkMetal);
      s.position.set(X0, Y0, z);
      const p = add(new THREE.CylinderGeometry(0.006, 0.006, saddleH, 16), mat.darkMetal);
      p.position.set(X0, BASE_T + saddleH / 2, z);
    }
    const rimH = Y0 - SCREEN_R - BASE_T;
    const rimPost = add(new THREE.CylinderGeometry(0.007, 0.007, rimH, 16), mat.darkMetal);
    rimPost.position.set(X0, BASE_T + rimH / 2, Z0 + G.zScreen - 0.012);

    // —— 加速电压源 ——
    curParent = this.root;
    const VS_X = 0.26;
    const VS_Z = -0.19;
    const hv = add(new THREE.BoxGeometry(0.2, 0.1, 0.15), mat.plasticBlack);
    hv.position.set(VS_X, BASE_T + 0.05, VS_Z);
    const hvTex = drawnTexture((g, w, h) => drawPanel(g, w, h, 'U_a / kV'), { w: 512, h: 200 });
    const hvMat = new THREE.MeshStandardMaterial({ map: hvTex, roughness: 0.5, metalness: 0.2, emissive: 0xffffff, emissiveMap: hvTex, emissiveIntensity: 0.22 });
    hvMat.userData.shared = false;
    const hvPanel = add(new THREE.PlaneGeometry(0.18, 0.075), hvMat, false, false);
    hvPanel.position.set(VS_X, BASE_T + 0.05, VS_Z + 0.0755);
    this.knobA = new THREE.Group();
    this.knobA.position.set(VS_X + 0.041, BASE_T + 0.046, VS_Z + 0.0835);
    this.root.add(this.knobA);
    add(new THREE.CylinderGeometry(0.019, 0.021, 0.016, 36).rotateX(Math.PI / 2), mat.steel, true, true, this.knobA);
    const ka = add(new THREE.BoxGeometry(0.003, 0.013, 0.002), mat.glowCyan, false, false, this.knobA);
    ka.position.set(0, 0.01, 0.0085);

    // —— X/Y 信号源 ——
    const SG_X = -0.14;
    const SG_Z = -0.2;
    const sg = add(new THREE.BoxGeometry(0.22, 0.1, 0.15), mat.darkMetal);
    sg.position.set(SG_X, BASE_T + 0.05, SG_Z);
    const sgTex = drawnTexture((g, w, h) => drawPanel(g, w, h, 'U_x / U_y'), { w: 512, h: 200 });
    const sgMat = new THREE.MeshStandardMaterial({ map: sgTex, roughness: 0.5, metalness: 0.2, emissive: 0xffffff, emissiveMap: sgTex, emissiveIntensity: 0.22 });
    sgMat.userData.shared = false;
    const sgPanel = add(new THREE.PlaneGeometry(0.2, 0.075), sgMat, false, false);
    sgPanel.position.set(SG_X, BASE_T + 0.05, SG_Z + 0.0755);
    const mkKnob = (x, mat2) => {
      const k = new THREE.Group();
      k.position.set(x, BASE_T + 0.046, SG_Z + 0.0835);
      this.root.add(k);
      add(new THREE.CylinderGeometry(0.016, 0.018, 0.014, 32).rotateX(Math.PI / 2), mat2, true, true, k);
      const m = add(new THREE.BoxGeometry(0.003, 0.011, 0.002), mat.glowAmber, false, false, k);
      m.position.set(0, 0.008, 0.0075);
      return k;
    };
    this.knobX = mkKnob(SG_X + 0.05, mat.steel);
    this.knobY = mkKnob(SG_X + 0.085, mat.steel);

    // —— 线缆（从管座引到两台仪器）——
    const sock = (lx, lz) => {
      const p = this.tube.localToWorld(new THREE.Vector3(lx, BASE_T + 0.02, lz));
      return [p.x, p.y - LAB.benchY, p.z];
    };
    this.root.add(tubeCable([sock(0.03, -0.005), [-0.2, 0.02, -0.12], [-0.02, 0.016, -0.14], [VS_X - 0.08, BASE_T + 0.02, VS_Z + 0.08]], 0.0032, mat.plasticRed));
    this.root.add(tubeCable([sock(0.03, 0.01), [-0.24, 0.02, -0.1], [-0.2, 0.016, -0.15], [SG_X + 0.02, BASE_T + 0.02, SG_Z + 0.08]], 0.0032, mat.rubber));
    this.root.add(tubeCable([sock(0.03, 0.02), [-0.22, 0.02, -0.06], [-0.16, 0.016, -0.12], [SG_X + 0.06, BASE_T + 0.02, SG_Z + 0.082]], 0.0032, mat.rubber));

    // —— 电子束（粗线）与示意电子 ——
    this.beam = new Trail({ max: 48, color: 0x7dffe0, width: 2.6, fade: false, minStep: 0 });
    this.tube.add(this.beam.line);
    const eMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0x9dffe8).multiplyScalar(1.8) });
    eMat.userData.shared = false;
    this.electrons = new THREE.InstancedMesh(new THREE.SphereGeometry(0.0022, 10, 8), eMat, N_E);
    this.electrons.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.electrons.frustumCulled = false;
    this.tube.add(this.electrons);

    // —— 空间标签（管内标签用组的局部坐标换算到世界）——
    const L = this.ctx.labels;
    const lw = (x, y, z) => this.tube.localToWorld(_w.set(x, y, z));
    const world = (x, y, z) => _w.set(x, y + LAB.benchY, z);
    this.labGun = L.add({ text: () => `电子枪 · U_a = ${this.params.Ua.toFixed(2)} kV`, position: () => lw(0, Y0 + 0.05, 0.02), color: 'cyan', offset: [0, -4] });
    this.labPY = L.add({ text: () => `竖直偏转板 U_y = ${this.state[S.UY].toFixed(0)} V`, position: () => lw(0, Y0 + 0.05, (G.zY0 + G.zY1) / 2), color: 'amber', offset: [0, -4] });
    this.labPX = L.add({ text: () => `水平偏转板 U_x = ${this.state[S.UX].toFixed(0)} V`, position: () => lw(0, Y0 + 0.082, (G.zX0 + G.zX1) / 2), color: 'green', offset: [0, -4] });
    this.labScreen = L.add({ text: () => `荧光屏 · 光点 (${(this.state[S.SPX] * 1000).toFixed(1)}, ${(this.state[S.SPY] * 1000).toFixed(1)}) mm`, position: () => lw(0, Y0 + SCREEN_R + 0.02, G.zScreen), color: 'white', cls: 'plain', offset: [0, -4] });
    this.labV = L.add({ text: () => `v = ${sci(P.electronSpeed(this.params.Ua * 1000), 2)} m/s`, position: () => lw(0, Y0 - 0.045, 0.06), color: 'white', cls: 'plain', offset: [0, -2] });
    this.labState = L.add({ text: () => (this.state[S.FLAG] % 2 >= 1 ? '电子束被偏转板挡住' : this.state[S.FLAG] >= 2 ? '' : '电子束打到管壁（屏外）'), position: () => lw(0, Y0 - SCREEN_R - 0.03, G.zScreen), color: 'red', offset: [0, -2] });
    this.labS = L.add({ text: () => `灵敏度 S = ${(this._theoryS(this.params.Ua) * 1000).toFixed(3)} mm/V`, position: () => world(VS_X, BASE_T + 0.11, VS_Z), color: 'cyan', offset: [0, -4] });
    this._labels.push(this.labGun, this.labPY, this.labPX, this.labScreen, this.labV, this.labState, this.labS);

    // —— 拖拽荧光屏：光点跟随指针 ——
    this._dragPlane = new THREE.Plane();
    this.ctx.drag.add(this.screenMesh, {
      plane: () => {
        const n = _v.set(0, 0, 1).applyQuaternion(this.tube.quaternion);
        const c = this.tube.localToWorld(_w.set(0, Y0, G.zScreen));
        return this._dragPlane.setFromNormalAndCoplanarPoint(n, c);
      },
      keepOffset: false,
      onStart: () => {
        this._wasPaused = this.ctx.app.sim.paused;
        this.ctx.app.sim.paused = true;
      },
      onDrag: (pt) => {
        const loc = this.tube.worldToLocal(_v.copy(pt));
        const Ua = this.params.Ua * 1000;
        const Sy = P.sensitivity(Ua, G.zY1 - G.zY0, G.zScreen - G.zY1, G.dY);
        const Sx = P.sensitivity(Ua, G.zX1 - G.zX0, G.zScreen - G.zX1, G.dX);
        this.setParam('ux', Math.round(Math.max(-60, Math.min(60, loc.x / Sx))));
        this.setParam('uy', Math.round(Math.max(-60, Math.min(60, (loc.y - Y0) / Sy))));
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
    this._lastDrawT = 0;
    this._applySignals(0);
  }

  _afterReset() {
    this._lastDrawT = 0;
    this.sctx?.fillRect(0, 0, 256, 256);
    this.sctx && (this.sctx.fillStyle = '#030a0c') && this.sctx.fillRect(0, 0, 256, 256);
  }

  _afterRestore() {
    this._lastDrawT = this.state[S.SIGT];
    this._sweep = null;
  }

  onSeek() {
    this._lastDrawT = this.state[S.SIGT];
    this._sweep = null;
  }

  _applySignals(t) {
    const q = this.params;
    const s = this.state;
    s[S.UX] = P.signal(q.ux, q.ax, q.fx, t, 0);
    s[S.UY] = P.signal(q.uy, q.ay, q.fy, t, (q.phase * Math.PI) / 180);
    const sp = P.spot(q.Ua * 1000, s[S.UY], s[S.UX]);
    s[S.SPX] = sp.x;
    s[S.SPY] = sp.y;
    s[S.FLAG] = (sp.blocked ? 1 : 0) + (sp.onScreen ? 2 : 0);
    s[S.SIGT] = t;
  }

  _step(h) {
    const s = this.state;
    this._applySignals(s[S.SIGT] + h * this.params.rate);
    // 高压电源与偏转系统的嗡鸣：阳极电压越高越响
    this.ctx.audio?.hum?.('crt', { freq: 50, gain: 0.006 + 0.016 * Math.min(1, Math.abs(this.params.Ua) / 3) });
    if (this._sweep) this._advanceSweep(h);
  }

  // —— 测量 ——
  recordPoint() {
    const q = this.params;
    if (q.ax > 0 || q.ay > 0) {
      this.ctx.ui.toast('请先把 X、Y 信号幅度调为 0，再记录数据点', 'warn', 3200);
      return;
    }
    const y = this.state[S.SPY];
    this._pts.push({ U: q.uy, y, Ua: q.Ua });
    if (this._pts.length > 400) this._pts.shift();
    this._refit();
    this.ctx.ui.toast(`已记录：U_y = ${q.uy} V，y = ${(y * 1000).toFixed(2)} mm，U_a = ${q.Ua} kV`, 'info', 2600);
  }

  _refit() {
    const Ua = this.params.Ua;
    this._fit = P.fitSensitivity(this._pts.filter((p) => Math.abs(p.Ua - Ua) < 1e-6));
  }

  clearData() {
    this._pts = [];
    this._fit = null;
    this._sweep = null;
    this.ctx.ui.toast('已清除测量数据', 'info', 2000);
  }

  startSweep() {
    const us = [];
    for (let u = -60; u <= 60; u += 10) us.push(u);
    this._sweep = { us, i: 0, t: 0, hold: 0.35, restore: this.params.uy };
    this.setParam('ax', 0);
    this.setParam('ay', 0);
    this.setParam('uy', us[0]);
    this.ctx.ui.toast('开始自动扫描 U_y…', 'info', 2600);
  }

  _advanceSweep(h) {
    const sw = this._sweep;
    sw.t += h;
    if (sw.t < sw.hold) return;
    sw.t = 0;
    this._pts.push({ U: this.params.uy, y: this.state[S.SPY], Ua: this.params.Ua });
    sw.i++;
    if (sw.i < sw.us.length) {
      this.setParam('uy', sw.us[sw.i]);
      return;
    }
    this._sweep = null;
    this._refit();
    this.setParam('uy', sw.restore);
    const f = this._fit;
    if (f) this.ctx.ui.toast(`扫描完成：实测灵敏度 ${(f.k * 1000).toFixed(3)} mm/V（理论 ${(this._theoryS(this.params.Ua) * 1000).toFixed(3)} mm/V）`, 'good', 4800);
  }

  // ------------------------------------------------------------------ 画面同步
  _drawScreen() {
    const g = this.sctx;
    const q = this.params;
    const Ua = q.Ua * 1000;
    const dt = this.state[S.SIGT] - this._lastDrawT;
    this._lastDrawT = this.state[S.SIGT];
    if (!(dt > 0)) return;
    const half = 128;
    const k = (half - 5) / G.rScreen;
    // 荧光粉余辉
    const fade = Math.min(1, Math.max(0.05, 1 - Math.exp(-dt / 0.35)));
    g.globalCompositeOperation = 'source-over';
    g.fillStyle = `rgba(3,10,12,${fade})`;
    g.fillRect(0, 0, 256, 256);
    // 本帧新增的轨迹段（按信号时间回溯采样，高频信号也连续）
    g.globalCompositeOperation = 'lighter';
    g.lineWidth = 2.6;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.strokeStyle = `rgba(120,255,214,${(0.3 + 0.7 * q.beam).toFixed(3)})`;
    g.beginPath();
    const N = 96;
    const ph = (q.phase * Math.PI) / 180;
    let pen = false;
    for (let i = 0; i <= N; i++) {
      const t = this.state[S.SIGT] - dt * (1 - i / N);
      const ux = P.signal(q.ux, q.ax, q.fx, t, 0);
      const uy = P.signal(q.uy, q.ay, q.fy, t, ph);
      const sp = P.spot(Ua, uy, ux);
      if (sp.blocked || !sp.onScreen) {
        pen = false;
        continue;
      }
      const px = half + sp.x * k;
      const py = half - sp.y * k;
      if (!pen) {
        g.moveTo(px, py);
        pen = true;
      } else g.lineTo(px, py);
    }
    g.stroke();
    // 当前光点（加亮，便于在斜视角下看清）
    const sp = P.spot(Ua, this.state[S.UY], this.state[S.UX]);
    if (!sp.blocked && sp.onScreen) {
      const px = half + sp.x * k;
      const py = half - sp.y * k;
      const gr = g.createRadialGradient(px, py, 0, px, py, 13);
      gr.addColorStop(0, `rgba(230,255,244,${(0.95 * q.beam).toFixed(3)})`);
      gr.addColorStop(0.3, `rgba(120,255,214,${(0.55 * q.beam).toFixed(3)})`);
      gr.addColorStop(1, 'rgba(120,255,214,0)');
      g.fillStyle = gr;
      g.beginPath();
      g.arc(px, py, 13, 0, Math.PI * 2);
      g.fill();
    }
    // 刻度网格
    g.globalCompositeOperation = 'source-over';
    g.strokeStyle = 'rgba(120,220,255,0.16)';
    g.lineWidth = 1;
    g.beginPath();
    for (let i = 1; i < 8; i++) {
      const p = (256 * i) / 8;
      g.moveTo(p, 0);
      g.lineTo(p, 256);
      g.moveTo(0, p);
      g.lineTo(256, p);
    }
    g.stroke();
    this.screenTex.needsUpdate = true;
  }

  sync(alpha, realDt = 1 / 60) {
    const q = this.params;
    const s = this.state;
    const Ua = q.Ua * 1000;
    const sp = P.spot(Ua, s[S.UY], s[S.UX]);
    const X0 = 0; // 管组局部坐标
    const Y0 = TUBE_Y;
    const Z0 = 0;

    // 电子束
    const zEnd = sp.blockedY ? G.zY1 : sp.blockedX ? G.zX1 : G.zScreen;
    this.beam.reset();
    const N = 44;
    for (let i = 0; i <= N; i++) {
      const z = (zEnd * i) / N;
      P.beamPoint(Ua, s[S.UY], s[S.UX], z, _p);
      this.beam._push(X0 + _p.x, Y0 + _p.y, Z0 + z);
    }
    this.beam.setVisible(true);
    this.beam.update();

    // 示意电子沿束流运动
    const speed = 0.9;
    for (let i = 0; i < N_E; i++) {
      const u = (s[S.SIGT] * speed + i / N_E) % 1;
      const z = u * zEnd;
      P.beamPoint(Ua, s[S.UY], s[S.UX], z, _p);
      _m4.makeTranslation(X0 + _p.x, Y0 + _p.y, Z0 + z);
      this.electrons.setMatrixAt(i, _m4);
    }
    this.electrons.count = N_E;
    this.electrons.instanceMatrix.needsUpdate = true;

    // 灯丝与偏转板发光
    this.heaterMat.color.set(0xff7a2a).multiplyScalar(0.6 + 1.2 * q.beam);
    this._drawScreen();

    // 旋钮
    this.knobA.rotation.z = -((-140 + 280 * ((q.Ua - 0.5) / 2.5)) * Math.PI) / 180;
    this.knobX.rotation.z = -((-140 + 280 * ((q.ux + 60) / 120)) * Math.PI) / 180;
    this.knobY.rotation.z = -((-140 + 280 * ((q.uy + 60) / 120)) * Math.PI) / 180;
    void alpha;
    void realDt;
    void _v;
  }

  onShowChange(key, v) {
    if (key === 'labels') for (const l of this._labels) l.setVisible(v);
    else if (key === 'trails') this.beam.setVisible(v);
  }

  // ------------------------------------------------------------------ 读数
  readouts() {
    const q = this.params;
    const s = this.state;
    const Ua = q.Ua * 1000;
    const Sens = this._theoryS(q.Ua);
    const v = P.electronSpeed(Ua);
    const flag = s[S.FLAG];
    const list = [
      { label: '加速电压 U_a', value: q.Ua.toFixed(2), unit: 'kV' },
      { label: '电子速度 v', value: sci(v, 2), unit: 'm/s' },
      { label: '电子动能 E_k', value: (Ua / 1000).toFixed(2), unit: 'keV', tone: 'a' },
      { label: '水平偏转 U_x', value: s[S.UX].toFixed(1), unit: 'V' },
      { label: '竖直偏转 U_y', value: s[S.UY].toFixed(1), unit: 'V' },
      { label: '光点位置 x', value: (s[S.SPX] * 1000).toFixed(2), unit: 'mm', tone: 'b' },
      { label: '光点位置 y', value: (s[S.SPY] * 1000).toFixed(2), unit: 'mm', tone: 'b' },
      { label: '偏转灵敏度 S（理论）', value: (Sens * 1000).toFixed(3), unit: 'mm/V', tone: 'good' },
      { label: '理论偏转 y = S·U_y', value: (Sens * s[S.UY] * 1000).toFixed(2), unit: 'mm' },
      { label: '频率比 f_x : f_y', value: `${q.fx} : ${q.fy}`, unit: '' },
      { label: '电子飞行时间', value: sci(G.zScreen / v, 2), unit: 's' },
      { label: '电子束状态', value: flag % 2 >= 1 ? '被偏转板挡住' : flag >= 2 ? '正常' : '打到管壁', unit: '', tone: flag % 2 >= 1 || flag < 2 ? 'warn' : 'good' },
    ];
    if (this._fit) list.push({ label: '实测灵敏度（拟合）', value: (this._fit.k * 1000).toFixed(3), unit: 'mm/V', tone: 'good' });
    return list;
  }

  series() {
    const q = this.params;
    const s = this.state;
    return {
      Ua_kV: q.Ua,
      Ux_V: s[S.UX],
      Uy_V: s[S.UY],
      x_mm: s[S.SPX] * 1000,
      y_mm: s[S.SPY] * 1000,
      S_mm_per_V: this._theoryS(q.Ua) * 1000,
    };
  }
}

export function create(ctx) {
  return new CrtExperiment(ctx);
}
