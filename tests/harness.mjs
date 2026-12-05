// ============================================================================
// 无头测试工具：在 Node 中模拟最小 DOM 与实验上下文，
// 对实验模块做"全生命周期"冒烟测试（构建 → 预设 → 参数扫描 → 动作 → 任务 → 快照 → 释放）
// 用法：import { smoke, makeCtx, run } from './harness.mjs'
// ============================================================================
import * as THREE from 'three';

function mock2d(w, h) {
  const state = {};
  return new Proxy(state, {
    get(t, p) {
      if (p === 'canvas') return { width: w, height: h };
      if (p === 'createImageData') return (a, b) => ({ data: new Uint8ClampedArray(a * b * 4) });
      if (p === 'getImageData') return (x, y, a, b) => ({ data: new Uint8ClampedArray(a * b * 4) });
      if (p === 'createLinearGradient' || p === 'createRadialGradient') return () => ({ addColorStop() {} });
      if (p === 'measureText') return () => ({ width: 10 });
      if (p in t) return t[p];
      return () => {};
    },
    set(t, p, v) {
      t[p] = v;
      return true;
    },
  });
}

function mockCanvas() {
  const c = { width: 300, height: 150, style: {}, addEventListener() {}, removeEventListener() {} };
  c.getContext = () => mock2d(c.width, c.height);
  return c;
}

if (!globalThis.document) {
  globalThis.document = {
    createElement: (tag) =>
      tag === 'canvas' ? mockCanvas() : { style: {}, append() {}, addEventListener() {}, classList: { add() {}, remove() {}, toggle() {} } },
    createTextNode: (t) => ({ nodeType: 3, textContent: t }),
    addEventListener() {},
  };
  globalThis.window = { devicePixelRatio: 1, innerWidth: 1600, innerHeight: 900, addEventListener() {}, removeEventListener() {} };
}

/** 构造一个最小可用的实验上下文（ctx） */
export function makeCtx() {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(36, 16 / 9, 0.05, 80);
  camera.position.set(0.4, 1.8, 2.6);
  camera.lookAt(0, 1.4, 0);
  camera.updateMatrixWorld();
  const mk = (o) => new THREE.MeshStandardMaterial(o || {});
  const mat = new Proxy(
    {},
    {
      get(t, k) {
        if (k === 'tex') return {};
        if (k === 'glow' || k === 'std' || k === 'phys') return mk;
        if (k in t) return t[k];
        return mk();
      },
    }
  );
  const labels = {
    items: [],
    add(o) {
      const it = { o, visible: true, setVisible(v) { this.visible = v; }, remove() {}, setText() {} };
      this.items.push(it);
      return it;
    },
    clear() {
      this.items.length = 0;
    },
    /** 与真实实现一致：逐帧求值位置与文本函数；抛错即视为缺陷 */
    update() {
      for (const it of this.items) {
        if (!it.visible) continue;
        if (typeof it.o.position === 'function') {
          const p = it.o.position();
          if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.z)) throw new Error('标签位置函数返回了非有限坐标');
        }
        if (typeof it.o.text === 'function') {
          const t = it.o.text();
          if (t == null) throw new Error('标签文本函数返回空值');
        }
      }
    },
    setEnabled() {},
  };
  const drag = { add: () => ({}), clear() {}, update() {} };
  const toasts = [];
  const ui = { toast: (m) => toasts.push(String(m)), onParamChanged() {}, refreshParams() {}, syncTransport() {} };
  const sim = { paused: false, time: 0, timeScale: 1, dt: 1 / 240 };
  let exp = null;
  const app = {
    sim,
    ui,
    reset() {
      exp?.reset();
    },
    setView() {},
  };
  const ctx = {
    scene,
    camera,
    controls: { enabled: true, target: new THREE.Vector3(), update() {} },
    renderer: null,
    pipeline: null,
    mat,
    labels,
    drag,
    ui,
    app,
    toasts,
  };
  ctx._bind = (e) => {
    exp = e;
  };
  return ctx;
}

/** 以固定步长推进实验若干秒，并周期性调用画面同步与图像采样 */
export function run(exp, seconds, { syncEvery = 8, checkFinite = true } = {}) {
  const h = exp.physicsDt;
  const n = Math.max(1, Math.round(seconds / h));
  let t = exp.time;
  for (let i = 0; i < n; i++) {
    exp.capturePrev();
    exp.step(h);
    t += h;
    if (i % syncEvery === 0) {
      exp.sync(1, syncEvery * h);
      for (const g of exp.graphs) g.sample(exp, t);
      exp.ctx.labels.update();
    }
    if (checkFinite && i % 64 === 0) {
      for (const v of exp.state) if (Number.isNaN(v)) throw new Error(`状态量出现 NaN @ t=${t.toFixed(4)}`);
    }
  }
  exp.sync(1, 1 / 60);
}

/** 实验全生命周期冒烟测试；返回 { exp, ctx } */
export function smoke(create, { seconds = 2 } = {}) {
  const ctx = makeCtx();
  const exp = create(ctx);
  ctx._bind(exp);
  exp.init();
  if (!exp.presets.length) throw new Error('缺少预设');
  if (!exp.tasks.length) throw new Error('缺少探究任务');
  if (!exp.knowledge.length) throw new Error('缺少知识卡片');
  if (!exp.extensions.length) throw new Error('缺少举一反三');
  if (!exp.graphs.length) throw new Error('缺少实时图像');
  if (!exp.readouts().length) throw new Error('缺少读数');
  if (!exp.tips.length) throw new Error('缺少探索提示');

  for (const p of exp.presets) {
    if (!exp._applyPreset(p.id)) throw new Error(`预设 ${p.id} 不存在`);
    run(exp, seconds);
  }
  exp._applyPreset(exp.presets[0].id);

  for (const d of exp.paramDefs) {
    if (d.type === 'toggle') {
      exp.setParam(d.key, !exp.params[d.key]);
      run(exp, 0.05);
      exp.setParam(d.key, !exp.params[d.key]);
    } else if (d.type === 'select') {
      for (const o of d.options) {
        exp.setParam(d.key, o.value);
        run(exp, 0.05);
      }
      exp.setParam(d.key, d.value);
    } else {
      for (const v of [d.min, d.max]) {
        exp.setParam(d.key, v, { silent: true });
        exp.reset();
        run(exp, 0.1);
      }
      exp.setParam(d.key, d.value, { silent: true });
      exp.reset();
    }
  }
  for (const a of exp.actions) a.run(exp);
  run(exp, 0.2);
  for (const t of exp.tasks) t.check(exp);
  const snap = exp.snapshot();
  if (!snap) throw new Error('snapshot() 返回空');
  exp.restore(snap);
  exp.sync(1, 1 / 60);
  const r = exp.readouts();
  if (!Array.isArray(r) || !r.length) throw new Error('readouts() 为空');
  exp.series();
  for (const g of exp.graphs) g.clear();
  for (const key of ['vectors', 'trails', 'labels']) {
    exp.setShow(key, false);
    exp.sync(1, 1 / 60);
    exp.setShow(key, true);
  }
  exp.dispose();
  return { exp, ctx };
}
