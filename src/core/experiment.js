// ============================================================================
// 实验基类：每个实验只需实现 build / _initState / _step / sync 等少量方法，
// 参数、预设、任务、知识卡片、图像、读数全部以声明式数据交给框架。
// ============================================================================
import * as THREE from 'three';
import { LAB } from './environment.js';

export class Experiment {
  constructor(ctx) {
    this.ctx = ctx;
    this.id = '';
    this.name = '';
    this.en = '';
    this.tagline = '';
    this.tips = []; // 探索提示（界面顶部轮播）
    this.camera = { position: [0.9, 1.75, 2.5], target: [0, 1.25, 0] };
    this.physicsDt = 1 / 240; // 固定物理步长（秒）
    this.historyInterval = 1 / 60; // 状态快照间隔（秒）
    this.sampleInterval = 1 / 120; // 图像采样间隔（仿真秒）

    this.root = new THREE.Group();
    this.root.name = this.id;
    this.root.position.y = LAB.benchY;
    ctx.scene.add(this.root);

    this.paramDefs = [];
    this.params = {};
    this.presets = [];
    this.tasks = [];
    this.knowledge = [];
    this.extensions = [];
    this.graphs = [];
    this.actions = [];

    this.state = new Float64Array(0);
    this.prev = new Float64Array(0);
    this.time = 0;
    this.taskState = new Map();
    this.activePreset = null;
    this.show = { vectors: true, trails: true, labels: true };
  }

  init() {
    this.paramDefs = this.defineParams() || [];
    for (const d of this.paramDefs) this.params[d.key] = d.value;
    this.build();
    this.presets = this.definePresets() || [];
    this.tasks = this.defineTasks() || [];
    this.knowledge = this.defineKnowledge() || [];
    this.extensions = this.defineExtensions() || [];
    this.graphs = this.defineGraphs() || [];
    this.actions = this.defineActions() || [];
    // 构造函数里指定的默认预设真正应用一次，保证界面高亮的预设与实际参数一致
    if (this.activePreset) this._applyPreset(this.activePreset);
    this.reset();
    // 动手之前不判定任务：默认预设（或它的自然演化）已经满足的任务不会一进入实验就弹出"任务达成"
    this._taskArmed = false;
  }

  /** 学生动手（改参数 / 点预设 / 点操作 / 拖拽）之后才开始判定任务 */
  armTasks() {
    this._taskArmed = true;
  }

  // —— 供实验覆盖 ——
  defineParams() {
    return [];
  }
  definePresets() {
    return [];
  }
  defineTasks() {
    return [];
  }
  defineKnowledge() {
    return [];
  }
  defineExtensions() {
    return [];
  }
  defineGraphs() {
    return [];
  }
  defineActions() {
    return [];
  }
  build() {}
  _initState() {}
  _afterReset() {}
  _step() {}
  sync() {}
  readouts() {
    return [];
  }
  series() {
    return {};
  }
  onShowChange() {}

  // —— 参数 ——
  param(key) {
    return this.params[key];
  }

  setParam(key, value, { silent = false } = {}) {
    const d = this.paramDefs.find((p) => p.key === key);
    if (!d) return;
    if (d.type === 'toggle') value = !!value;
    else if (d.type === 'select') {
      // 下拉选项：按选项原始类型取值（可以是字符串或数值），非法选项忽略
      const opt = d.options.find((o) => String(o.value) === String(value));
      if (!opt) return;
      value = opt.value;
    } else {
      value = Number(value);
      if (!isFinite(value)) return;
      value = Math.min(d.max, Math.max(d.min, value));
    }
    const changed = this.params[key] !== value;
    this.params[key] = value;
    if (changed) this.armTasks();
    if (changed && d.onChange) d.onChange(value, this);
    if (changed && d.reset && !silent) {
      // 交由 App 统一重置（同时归零仿真时钟与历史）
      if (this.ctx.app) this.ctx.app.reset();
      else this.reset();
    }
    if (changed) this.ctx.ui?.onParamChanged?.(key, value);
  }

  /** 应用预设（由 App.applyPreset 调用，以同时重置时钟与历史） */
  _applyPreset(id) {
    const p = this.presets.find((x) => x.id === id);
    if (!p) return false;
    this.activePreset = id;
    p.apply(this);
    this.reset();
    this.armTasks();
    return true;
  }

  // —— 任务 ——
  checkTasks() {
    const newly = [];
    for (const t of this.tasks) {
      const st = this.taskState.get(t.id) || { done: false, progress: 0, note: '' };
      if (st.done) continue;
      let r = {};
      try {
        r = t.check(this) || {};
      } catch {
        r = {};
      }
      st.progress = r.progress ?? (r.done ? 1 : 0);
      st.note = r.note || '';
      if (r.done && this._taskArmed) {
        st.done = true;
        st.progress = 1;
        newly.push(t);
      } else if (!this._taskArmed) st.progress = Math.min(st.progress, 0.95);
      this.taskState.set(t.id, st);
    }
    return newly;
  }

  get taskDoneCount() {
    let n = 0;
    for (const t of this.tasks) if (this.taskState.get(t.id)?.done) n++;
    return n;
  }

  // —— 状态与历史 ——
  allocState(n) {
    this.state = new Float64Array(n);
    this.prev = new Float64Array(n);
  }

  capturePrev() {
    this.prev.set(this.state);
  }

  /** 插值读取状态量（渲染插值用，保证慢放也丝滑） */
  s(i, alpha = 1) {
    return this.prev[i] + (this.state[i] - this.prev[i]) * alpha;
  }

  step(h) {
    this.time += h;
    this._step(h);
  }

  reset() {
    this.time = 0;
    this._initState();
    this.prev.set(this.state);
    for (const g of this.graphs) g.clear();
    this._afterReset();
  }

  /** 默认快照：第 0 项为实验时间，其后为全部状态量 */
  snapshot() {
    const out = new Float64Array(this.state.length + 1);
    out[0] = this.time;
    out.set(this.state, 1);
    return out;
  }

  restore(snap) {
    this.time = snap[0];
    this.state.set(snap.subarray(1));
    this.prev.set(this.state);
    this._afterRestore();
  }

  _afterRestore() {}

  /** 时间轴跳转或开始倒放时调用（实验可在此清空轨迹等） */
  onSeek() {}

  // —— 显示开关 ——
  setShow(key, value) {
    this.show[key] = !!value;
    this.onShowChange(key, this.show[key]);
  }

  // —— 资源释放 ——
  dispose() {
    this.root.traverse((o) => {
      if (o.geometry && !o.geometry.userData.shared) o.geometry.dispose();
      const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
      for (const m of mats) {
        if (m.userData.shared) continue;
        for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'alphaMap']) {
          const t = m[k];
          if (t && !t.userData.shared) t.dispose();
        }
        m.dispose();
      }
    });
    this.ctx.scene.remove(this.root);
  }
}

/** 把角度规范到 (-π, π] */
export function wrapPi(a) {
  a = (a + Math.PI) % (2 * Math.PI);
  if (a <= 0) a += 2 * Math.PI;
  return a - Math.PI;
}

/** 科学计数法显示 */
export function sci(v, digits = 2) {
  if (!isFinite(v)) return '—';
  if (v === 0) return '0';
  const a = Math.abs(v);
  if (a >= 1e4 || a < 1e-2) {
    const e = Math.floor(Math.log10(a));
    const m = v / 10 ** e;
    return `${m.toFixed(digits)}×10^${e}`;
  }
  return v.toFixed(digits);
}

/** 科学计数法显示（HTML，上标指数） */
export function sciHtml(v, digits = 2) {
  if (!isFinite(v)) return '—';
  if (v === 0) return '0';
  const a = Math.abs(v);
  if (a >= 1e4 || a < 1e-2) {
    const e = Math.floor(Math.log10(a));
    const m = v / 10 ** e;
    return `${m.toFixed(digits)}×10<sup>${e < 0 ? '−' : '+'}${Math.abs(e)}</sup>`;
  }
  return v.toFixed(digits);
}

export const DEG = Math.PI / 180;
