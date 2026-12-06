// ============================================================================
// 应用主体：把渲染管线、实验室环境、物理调度、交互与界面装配在一起
// ============================================================================
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RenderPipeline } from './renderer.js';
import { buildEnvironmentMap, createLab } from './environment.js';
import { createMaterials } from './materials.js';
import { SimulationClock, StateHistory } from './simulation.js';
import { LabelLayer, DragManager, Trail } from './interact.js';
import { UI } from './ui.js';
import { LabAudio } from './audio.js';
import { EXPERIMENTS, CATEGORIES } from '../experiments/registry.js';

export class App {
  constructor({ canvas, uiRoot, labelRoot }) {
    this.canvas = canvas;
    this.pipeline = new RenderPipeline(canvas);
    const renderer = this.pipeline.renderer;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(36, 1, 0.05, 80);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.085;
    this.controls.minDistance = 0.6;
    this.controls.maxDistance = 9;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.target.set(0, 1.25, 0);

    this.mats = createMaterials();
    this.scene.environment = buildEnvironmentMap(renderer);
    this.scene.environmentIntensity = 0.62;
    this.lab = createLab(this.scene, this.mats);
    this._govLevel = 0;
    this.pipeline.onChange((e, p) => {
      Trail.pixelScale = e.ratio;
      if (p.level > this._govLevel) {
        this.ui.toast('画面帧率不足：已自动降低渲染分辨率以保持流畅，物理步长与精度不受影响', 'warn', 4200);
      }
      this._govLevel = p.level;
    });

    this.labels = new LabelLayer(labelRoot, this.camera);
    this.drag = new DragManager(canvas, this.camera, this.controls);
    this.audio = new LabAudio();
    this.drag.audio = this.audio;
    this.sim = new SimulationClock();
    this.history = new StateHistory();

    this.registry = EXPERIMENTS;
    this.current = null;
    this.mode = 'forward'; // forward | reverse
    this._series = null;
    this._tween = null;
    this._last = performance.now();
    this._sampleAcc = 0;
    this._histAcc = 0;
    this._seriesAcc = 0;
    this._taskAcc = 0;
    this._frames = 0;

    this.ui = new UI(uiRoot, this);
    this.ui.setExperiments(this.registry, CATEGORIES);
    this._bindEvents();
    this.resize();
    this.load(this.registry[0].id, { instant: true });
    renderer.setAnimationLoop((t) => this._frame(t));
  }

  _ctx() {
    return {
      app: this,
      scene: this.scene,
      camera: this.camera,
      controls: this.controls,
      renderer: this.pipeline.renderer,
      pipeline: this.pipeline,
      mat: this.mats,
      labels: this.labels,
      drag: this.drag,
      audio: this.audio,
      ui: {
        toast: (m, tone, ms) => this.ui.toast(m, tone, ms),
        onParamChanged: (k, v) => this.ui.onParamChanged(k, v),
        refreshParams: () => this.ui.refreshParams(),
        syncTransport: () => this.ui.syncTransport(),
      },
    };
  }

  // ------------------------------------------------------------------------
  load(id, { instant = false } = {}) {
    const def = this.registry.find((e) => e.id === id);
    if (!def) return;
    if (this.current) {
      this.labels.clear();
      this.drag.clear();
      this.audio.stopAll(); // 持续音（哼声、嘶声）不能带到下一个实验
      this.current.dispose();
      this.current = null;
    }
    const exp = def.create(this._ctx());
    try {
      exp.init();
    } catch (err) {
      console.error(`实验 ${id} 初始化失败`, err);
      exp.dispose();
      this.ui.toast(`实验「${def.name}」加载失败：${err?.message || err}`, 'warn', 6000);
      if (!this.current && id !== this.registry[0].id) this.load(this.registry[0].id, { instant: true });
      return;
    }
    this.current = exp;
    this._taskToastAfter = performance.now() + 2500; // 刚载入时不弹任务完成提示
    this._resetRun();
    this.sim.timeScale = 1;
    this.sim.paused = false;
    this.ui.bind(exp);
    this.setView('default', instant);
    this.pipeline.warmUp(2000);
  }

  _resetRun() {
    this.mode = 'forward';
    this.sim.reset(this.current.physicsDt);
    this.history.clear();
    this._series = null;
    this._sampleAcc = 0;
    this._histAcc = 0;
    this._seriesAcc = 0;
  }

  reset() {
    if (!this.current) return;
    this.current.reset();
    this._resetRun();
    this.ui.syncTransport();
  }

  applyPreset(id) {
    if (!this.current) return;
    if (!this.current._applyPreset(id)) return;
    this._resetRun();
    this.sim.paused = false;
    this.ui._markPreset(id);
    this.ui.refreshParams();
    this.ui.syncTransport();
  }

  // —— 时间控制 ——
  togglePlay() {
    const s = this.sim;
    if (this.mode === 'reverse') {
      this.mode = 'forward';
      this.history.truncateAfter(s.time);
      s.paused = false;
    } else s.paused = !s.paused;
    this.ui.syncTransport();
  }

  stepOnce() {
    const s = this.sim;
    if (this.mode === 'reverse') this.mode = 'forward';
    s.paused = true;
    s.acc = 0;
    s.stepOnce((h, t) => this._step(h, t));
    this.ui.syncTransport();
  }

  toggleReverse() {
    const s = this.sim;
    if (this.mode === 'reverse') {
      this.mode = 'forward';
      s.paused = true;
    } else {
      if (this.history.length < 2) {
        this.ui.toast('当前实验没有可回溯的历史', 'warn');
        return;
      }
      this.mode = 'reverse';
      s.paused = false;
      this.current.onSeek?.();
    }
    this.ui.syncTransport();
  }

  setTimeScale(v) {
    this.sim.timeScale = Math.min(4, Math.max(0.001, v));
    this.ui.syncTransport();
  }

  seek(t) {
    const found = this.history.find(t);
    if (!found || !this.current) return;
    this.mode = 'forward';
    this.current.restore(found.snap);
    this.sim.time = found.t;
    this.sim.acc = 0;
    this.history.truncateAfter(found.t);
    this.sim.paused = true;
    for (const g of this.current.graphs) g.clear();
    this.current.onSeek?.();
    this.ui.syncTransport();
  }

  // —— 视角 ——
  setView(name, instant = false) {
    const exp = this.current;
    if (!exp) return;
    const c = exp.camera;
    const t = new THREE.Vector3(...c.target);
    const p = new THREE.Vector3(...c.position);
    const dist = p.distanceTo(t);
    if (name === 'front') p.set(t.x, t.y + 0.12, t.z + dist);
    else if (name === 'top') p.set(t.x, t.y + dist, t.z + 0.001);
    else if (name === 'side') p.set(t.x + dist, t.y + 0.12, t.z);
    if (instant) {
      this.camera.position.copy(p);
      this.controls.target.copy(t);
      this.controls.update();
      this._tween = null;
      return;
    }
    this._tween = { p0: this.camera.position.clone(), t0: this.controls.target.clone(), p1: p, t1: t, k: 0, dur: 0.9 };
  }

  _updateTween(dt) {
    const tw = this._tween;
    if (!tw) return;
    tw.k = Math.min(1, tw.k + dt / tw.dur);
    const e = 1 - (1 - tw.k) ** 3;
    this.camera.position.lerpVectors(tw.p0, tw.p1, e);
    this.controls.target.lerpVectors(tw.t0, tw.t1, e);
    if (tw.k >= 1) this._tween = null;
  }

  toggleCinema() {
    const on = this.ui.root.classList.toggle('cinema');
    this.ui.btnCinema.classList.toggle('on', on);
  }

  toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen?.().catch(() => {});
  }

  // —— 数据导出 ——
  _recordSeries(t) {
    const exp = this.current;
    const row = exp.series();
    if (!row) return;
    const keys = Object.keys(row);
    if (!keys.length) return;
    if (!this._series || this._series.cols.join() !== keys.join()) this._series = { cols: keys, t: [], rows: [] };
    if (this._series.t.length >= 400000) return;
    this._series.t.push(t);
    this._series.rows.push(keys.map((k) => row[k]));
  }

  exportCSV() {
    const s = this._series;
    if (!s || !s.t.length) {
      this.ui.toast('暂无实验数据可导出，请先运行实验', 'warn');
      return;
    }
    const esc = (v) => (typeof v === 'number' ? (Number.isFinite(v) ? String(v) : '') : `"${String(v).replace(/"/g, '""')}"`);
    const lines = [['t_s', ...s.cols].join(',')];
    for (let i = 0; i < s.t.length; i++) lines.push([s.t[i].toFixed(6), ...s.rows[i].map(esc)].join(','));
    const blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${this.current.id}_${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.csv`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    this.ui.toast(`已导出 ${s.t.length} 行数据（${s.cols.length} 列）`, 'good');
  }

  // ------------------------------------------------------------------------
  // 主循环：物理优先 → 画面同步 → 界面 → 渲染
  _step(h, t) {
    const exp = this.current;
    exp.capturePrev();
    exp.step(h);
    this._sampleAcc += h;
    if (this._sampleAcc >= exp.sampleInterval) {
      this._sampleAcc = 0;
      for (const g of exp.graphs) g.sample(exp, t + h);
      this._seriesAcc++;
      if (this._seriesAcc % 4 === 0) this._recordSeries(t + h);
    }
    this._histAcc += h;
    if (this._histAcc >= exp.historyInterval) {
      this._histAcc = 0;
      const snap = exp.snapshot();
      if (snap) this.history.push(t + h, snap);
    }
  }

  _advanceReverse(realDt) {
    const exp = this.current;
    const s = this.sim;
    const t = s.time - realDt * s.timeScale;
    const found = this.history.find(t);
    if (!found) {
      this.mode = 'forward';
      s.paused = true;
      this.ui.syncTransport();
      return;
    }
    exp.restore(found.snap);
    s.time = found.t;
    for (const g of exp.graphs) g.sample(exp, found.t);
    if (found.index === 0) {
      this.mode = 'forward';
      s.paused = true;
      this.ui.syncTransport();
      this.ui.toast('已倒放至记录起点');
    }
  }

  _frame(now) {
    const realDt = Math.min(0.1, Math.max(0, (now - this._last) / 1000));
    this._last = now;
    const exp = this.current;
    if (exp) {
      // ① 物理：最先执行，固定步长，优先级最高
      if (this.mode === 'reverse') this._advanceReverse(realDt);
      else this.sim.advance(realDt, (h, t) => this._step(h, t));
      // 暂停或倒放时实验不再推进，持续音（哼声、嘶声）必须停掉
      if ((this.sim.paused || this.mode === 'reverse') && this.audio.hasLoops()) this.audio.stopAll();

      // ② 画面同步（插值）
      exp.sync(this.mode === 'reverse' ? 1 : this.sim.alpha, realDt);
      this.drag.update();

      // ③ 界面
      this._taskAcc += realDt;
      if (this._taskAcc >= 0.25) {
        this._taskAcc = 0;
        const show = performance.now() > (this._taskToastAfter || 0);
        for (const t of exp.checkTasks()) if (show) this.ui.toast(`✔ 任务达成：${t.title}`, 'good', 5200);
      }
      this.ui.frame(realDt);
    }
    this._updateTween(realDt);
    this.controls.update();
    this.camera.updateMatrixWorld();
    this.labels.update(this.pipeline.cssW, this.pipeline.cssH);
    this.lab.update(now / 1000, realDt);

    // ④ 渲染：帧率不足时由管线自行降低分辨率
    this.pipeline.render(this.scene, this.camera, realDt);
    this.pipeline.reportFrame(realDt * 1000);

    if (++this._frames === 3) document.getElementById('boot')?.classList.add('hide');
  }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.pipeline.resize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  _bindEvents() {
    window.addEventListener('resize', () => this.resize());
    this.canvas.addEventListener('pointerdown', () => {
      this._tween = null;
      this.current?.armTasks();
    });
    // 浏览器要求用户手势后才能发声：任何一次点击 / 按键都尝试解锁音频
    window.addEventListener('pointerdown', () => this.audio.unlock(), true);
    this.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.ui.toast('图形上下文丢失，正在恢复…', 'warn', 6000);
    });
    window.addEventListener('keydown', (e) => {
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || e.ctrlKey || e.metaKey || e.altKey) return;
      this.audio.unlock();
      const k = e.key;
      if (k === 'm' || k === 'M') this.audio.setEnabled(!this.audio.enabled), this.ui.syncSound?.();
      else if (k === ' ') {
        e.preventDefault();
        this.togglePlay();
      } else if (k === 'r' || k === 'R') this.reset();
      else if (k === 'ArrowRight') {
        e.preventDefault();
        this.stepOnce();
      } else if (k === 's' || k === 'S') this.setTimeScale(Math.abs(this.sim.timeScale - 1) < 1e-6 ? 0.1 : 1);
      else if (k === 'h' || k === 'H') this.toggleCinema();
      else if (k === 'f' || k === 'F') this.toggleFullscreen();
      else if (k === 'F1' || k === '?') {
        e.preventDefault();
        this.ui.toggleHelp();
      } else if (k === 'e' || k === 'E') this.ui.toggleCatalog();
      else if (k === 'Escape') {
        this.ui.toggleHelp(false);
        this.ui.toggleSettings(false);
        this.ui.toggleCatalog(false);
      } else if (k >= '1' && k <= '9') {
        const def = this.registry[Number(k) - 1];
        if (def) this.load(def.id);
      }
    });
  }
}
