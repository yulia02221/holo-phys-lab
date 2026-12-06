// ============================================================================
// 三维交互辅助：空间标签、直接拖拽、矢量箭头、轨迹线
// ============================================================================
import * as THREE from 'three';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';

const _v = new THREE.Vector3();

// ---------------------------------------------------------------------------
// 空间标签：把 HTML 文本锚定到三维坐标（位于 #labels 层，介于场景与面板之间）
// ---------------------------------------------------------------------------
export class LabelLayer {
  constructor(root, camera) {
    this.root = root;
    this.camera = camera;
    this.items = new Set();
    this.enabled = true;
  }

  /**
   * text: 字符串或 () => 字符串
   * position: Vector3 或 () => Vector3（世界坐标）
   */
  add({ text, position, color = 'cyan', cls = '', offset = [0, -10] } = {}) {
    const el = document.createElement('div');
    el.className = `label label-${color} ${cls}`.trim();
    const item = {
      el,
      visible: true,
      _text: null,
      getText: typeof text === 'function' ? text : () => text,
      getPos: typeof position === 'function' ? position : () => position,
      offset,
      setText(t) {
        if (t !== this._text) {
          this._text = t;
          el.textContent = t;
        }
      },
      setVisible(v) {
        this.visible = !!v;
      },
      remove: () => {
        this.items.delete(item);
        el.remove();
      },
    };
    item.setText('');
    this.root.append(el);
    this.items.add(item);
    return item;
  }

  update(w, h) {
    for (const it of this.items) {
      let show = it.visible && this.enabled;
      let x = 0;
      let y = 0;
      if (show) {
        try {
          const p = it.getPos();
          _v.copy(p).project(this.camera);
          if (_v.z > 1 || _v.z < -1 || Math.abs(_v.x) > 1.15 || Math.abs(_v.y) > 1.15) show = false;
          else {
            x = (_v.x * 0.5 + 0.5) * w + it.offset[0];
            y = (-_v.y * 0.5 + 0.5) * h + it.offset[1];
          }
        } catch (err) {
          show = false;
          if (!it._warned) {
            it._warned = true;
            console.warn('标签位置计算失败', err);
          }
        }
      }
      const disp = show ? '' : 'none';
      if (it.el.style.display !== disp) it.el.style.display = disp;
      if (show) {
        it.el.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) translate(-50%,-100%)`;
        try {
          it.setText(it.getText());
        } catch (err) {
          it.el.style.display = 'none';
          if (!it._warned) {
            it._warned = true;
            console.warn('标签文本计算失败', err);
          }
        }
      }
    }
  }

  setEnabled(v) {
    this.enabled = !!v;
    this.root.style.display = v ? '' : 'none';
  }

  clear() {
    for (const it of [...this.items]) it.remove();
  }
}

// ---------------------------------------------------------------------------
// 直接拖拽：指针按下时拾取已注册物体，拖动时与一个平面求交
// ---------------------------------------------------------------------------
const _ray = new THREE.Raycaster();
const _ndc = new THREE.Vector2();
const _plane = new THREE.Plane();
const _hit = new THREE.Vector3();
const _camDir = new THREE.Vector3();
const _wpos = new THREE.Vector3();

export class DragManager {
  constructor(dom, camera, controls) {
    this.dom = dom;
    this.camera = camera;
    this.controls = controls;
    this.items = [];
    this.active = null;
    this.hover = null;
    this.enabled = true;
    this._ptr = { clientX: 0, clientY: 0, dirty: false };
    this._offset = new THREE.Vector3();
    // 捕获阶段优先于 OrbitControls 响应
    window.addEventListener('pointerdown', (e) => this._down(e), true);
    window.addEventListener('pointermove', (e) => this._move(e));
    window.addEventListener('pointerup', (e) => this._up(e));
    window.addEventListener('pointercancel', (e) => this._up(e));
  }

  /**
   * opts.plane: THREE.Plane 或 () => Plane（世界坐标）；缺省为过物体且朝向相机的平面
   * opts.onDrag(point, event)、onStart(point, event)、onEnd(event)、onHover(flag)
   */
  add(object, opts = {}) {
    const item = {
      object,
      plane: opts.plane || null,
      onStart: opts.onStart,
      onDrag: opts.onDrag,
      onEnd: opts.onEnd,
      onHover: opts.onHover,
      enabled: opts.enabled !== false,
      cursor: opts.cursor || 'grab',
      keepOffset: opts.keepOffset !== false,
    };
    this.items.push(item);
    return item;
  }

  clear() {
    this.items.length = 0;
    this.active = null;
    if (this.hover) this.hover.onHover?.(false);
    this.hover = null;
    this.dom.style.cursor = '';
  }

  _setRay(e) {
    const r = this.dom.getBoundingClientRect();
    _ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    _ray.setFromCamera(_ndc, this.camera);
  }

  _pick(e) {
    this._setRay(e);
    let best = null;
    let bestD = Infinity;
    for (const it of this.items) {
      if (!it.enabled) continue;
      let obj = it.object;
      let vis = true;
      while (obj) {
        if (!obj.visible) {
          vis = false;
          break;
        }
        obj = obj.parent;
      }
      if (!vis) continue;
      const hits = _ray.intersectObject(it.object, true);
      if (hits.length && hits[0].distance < bestD) {
        best = it;
        bestD = hits[0].distance;
        this._lastHit = hits[0]; // 含 instanceId（实例化网格）
      }
    }
    return best;
  }

  _planeFor(item) {
    if (typeof item.plane === 'function') return item.plane();
    if (item.plane) return item.plane;
    item.object.getWorldPosition(_wpos);
    this.camera.getWorldDirection(_camDir);
    return _plane.setFromNormalAndCoplanarPoint(_camDir, _wpos);
  }

  _down(e) {
    if (!this.enabled || e.target !== this.dom) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const it = this._pick(e);
    if (!it) return;
    e.stopPropagation();
    e.preventDefault();
    this.active = it;
    this.controls.enabled = false;
    try {
      this.dom.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    this._setRay(e);
    this.audio?.tick?.('grab', 60); // 抓起可拖拽部件时的一声"嗒"
    const plane = this._planeFor(it);
    if (_ray.ray.intersectPlane(plane, _hit)) {
      if (it.keepOffset) this._offset.copy(it.object.getWorldPosition(_wpos)).sub(_hit);
      else this._offset.set(0, 0, 0);
      _hit.add(this._offset);
      it.onStart?.(_hit.clone(), e, this._lastHit);
    } else it.onStart?.(it.object.getWorldPosition(new THREE.Vector3()), e, this._lastHit);
    this.dom.style.cursor = 'grabbing';
  }

  _move(e) {
    if (this.active) {
      this._setRay(e);
      const plane = this._planeFor(this.active);
      if (_ray.ray.intersectPlane(plane, _hit)) {
        _hit.add(this._offset);
        this.active.onDrag?.(_hit, e);
      }
      return;
    }
    if (e.target === this.dom) {
      this._ptr.clientX = e.clientX;
      this._ptr.clientY = e.clientY;
      this._ptr.dirty = true;
    }
  }

  _up() {
    const it = this.active;
    if (!it) return;
    this.active = null;
    this.controls.enabled = true;
    this.dom.style.cursor = '';
    it.onEnd?.();
  }

  /** 每帧调用一次：处理悬停检测 */
  update() {
    if (!this._ptr.dirty || this.active) return;
    this._ptr.dirty = false;
    if (!this.enabled) return;
    const it = this._pick(this._ptr);
    if (it === this.hover) return;
    if (this.hover) this.hover.onHover?.(false);
    this.hover = it;
    if (it) {
      it.onHover?.(true);
      this.dom.style.cursor = it.cursor;
    } else this.dom.style.cursor = '';
  }
}

// ---------------------------------------------------------------------------
// 矢量箭头：实体网格（圆柱 + 圆锥），带 HDR 自发光
// ---------------------------------------------------------------------------
const UP = new THREE.Vector3(0, 1, 0);
const _dir = new THREE.Vector3();
const _shaftGeo = new THREE.CylinderGeometry(1, 1, 1, 20, 1, false).translate(0, 0.5, 0);
const _headGeo = new THREE.ConeGeometry(1, 1, 28).translate(0, 0.5, 0);
_shaftGeo.userData.shared = true;
_headGeo.userData.shared = true;

export class VectorArrow {
  constructor({ color = 0x6fe6ff, intensity = 1.7, radius = 0.006, headLength = 0.06, headRadius = 0.018, opacity = 1 } = {}) {
    this.radius = radius;
    this.headLength = headLength;
    this.headRadius = headRadius;
    this.material = new THREE.MeshBasicMaterial({
      color: new THREE.Color(color).multiplyScalar(intensity),
      transparent: opacity < 1,
      opacity,
      depthWrite: opacity >= 1,
    });
    this.group = new THREE.Group();
    this.shaft = new THREE.Mesh(_shaftGeo, this.material);
    this.head = new THREE.Mesh(_headGeo, this.material);
    this.group.add(this.shaft, this.head);
    this._visible = true;
    this.set(new THREE.Vector3(), new THREE.Vector3());
  }

  /** origin: 起点；vec: 矢量（长度即显示长度，世界单位） */
  set(origin, vec) {
    const len = vec.length();
    if (!(len > 1e-7) || !this._visible) {
      this.group.visible = false;
      return;
    }
    this.group.visible = true;
    this.group.position.copy(origin);
    _dir.copy(vec).multiplyScalar(1 / len);
    this.group.quaternion.setFromUnitVectors(UP, _dir);
    const hl = Math.min(this.headLength, len * 0.45);
    const sl = Math.max(1e-6, len - hl);
    this.shaft.scale.set(this.radius, sl, this.radius);
    this.head.position.set(0, sl, 0);
    this.head.scale.set(this.headRadius, hl, this.headRadius);
  }

  setColor(color, intensity = 1.7) {
    this.material.color.set(color).multiplyScalar(intensity);
  }

  setVisible(v) {
    this._visible = !!v;
    this.group.visible = this._visible;
  }

  dispose() {
    this.material.dispose();
  }
}

// ---------------------------------------------------------------------------
// 轨迹线：屏幕空间等宽粗线（Line2），环形缓冲，可选渐隐
// ---------------------------------------------------------------------------
export class Trail {
  /** 渲染倍率（超采样时线宽按设备像素缩放，保持视觉粗细一致） */
  static pixelScale = 1;

  constructor({ max = 1200, color = 0x6fe6ff, width = 2.2, opacity = 0.95, intensity = 1, fade = false, minStep = 1e-4 } = {}) {
    this.max = max;
    this.width = width;
    this.minStep = minStep;
    this.fade = fade;
    this.pts = new Float32Array(max * 3);
    this.n = 0;
    this.head = 0;
    this._dirty = true;
    this._visible = true;

    this.geometry = new LineGeometry();
    this.geometry.setPositions(new Float32Array(max * 3));
    if (fade) this.geometry.setColors(new Float32Array(max * 3));
    this.geometry.instanceCount = 0;
    this.posBuffer = this.geometry.attributes.instanceStart.data;
    this.colBuffer = fade ? this.geometry.attributes.instanceColorStart.data : null;
    this.baseColor = new THREE.Color(color).multiplyScalar(intensity);

    this.material = new LineMaterial({
      color: fade ? 0xffffff : this.baseColor,
      vertexColors: fade,
      linewidth: width,
      transparent: true,
      opacity,
      depthWrite: false,
      blending: fade ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.line = new Line2(this.geometry, this.material);
    this.line.frustumCulled = false;
    this.line.renderOrder = 2;
  }

  push(p) {
    this._push(p.x, p.y, p.z);
  }

  _push(x, y, z) {
    if (this.n > 0) {
      const i = ((this.head - 1 + this.max) % this.max) * 3;
      const dx = x - this.pts[i];
      const dy = y - this.pts[i + 1];
      const dz = z - this.pts[i + 2];
      if (dx * dx + dy * dy + dz * dz < this.minStep * this.minStep) return;
    }
    const j = this.head * 3;
    this.pts[j] = x;
    this.pts[j + 1] = y;
    this.pts[j + 2] = z;
    this.head = (this.head + 1) % this.max;
    if (this.n < this.max) this.n++;
    this._dirty = true;
  }

  reset() {
    this.n = 0;
    this.head = 0;
    this._dirty = true;
  }

  setVisible(v) {
    this._visible = !!v;
    this.line.visible = this._visible;
  }

  /** 把环形缓冲写入 GPU（在每帧同步时调用） */
  update() {
    const lw = this.width * Trail.pixelScale;
    if (this.material.linewidth !== lw) this.material.linewidth = lw;
    if (!this._dirty || !this._visible) return;
    this._dirty = false;
    const n = this.n;
    const segs = Math.max(0, n - 1);
    const a = this.posBuffer.array;
    const start = (this.head - n + this.max) % this.max;
    for (let s = 0; s < segs; s++) {
      const i0 = ((start + s) % this.max) * 3;
      const i1 = ((start + s + 1) % this.max) * 3;
      const o = s * 6;
      a[o] = this.pts[i0];
      a[o + 1] = this.pts[i0 + 1];
      a[o + 2] = this.pts[i0 + 2];
      a[o + 3] = this.pts[i1];
      a[o + 4] = this.pts[i1 + 1];
      a[o + 5] = this.pts[i1 + 2];
    }
    this.posBuffer.clearUpdateRanges();
    this.posBuffer.addUpdateRange(0, Math.max(6, segs * 6));
    this.posBuffer.needsUpdate = true;
    if (this.colBuffer) {
      const c = this.colBuffer.array;
      const r = this.baseColor.r;
      const g = this.baseColor.g;
      const b = this.baseColor.b;
      for (let s = 0; s < segs; s++) {
        const k0 = (s / segs) ** 1.5;
        const k1 = ((s + 1) / segs) ** 1.5;
        const o = s * 6;
        c[o] = r * k0;
        c[o + 1] = g * k0;
        c[o + 2] = b * k0;
        c[o + 3] = r * k1;
        c[o + 4] = g * k1;
        c[o + 5] = b * k1;
      }
      this.colBuffer.clearUpdateRanges();
      this.colBuffer.addUpdateRange(0, Math.max(6, segs * 6));
      this.colBuffer.needsUpdate = true;
    }
    this.geometry.instanceCount = segs;
  }

  dispose() {
    this.geometry.dispose();
    this.material.dispose();
  }
}
