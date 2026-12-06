// ============================================================================
// 声音层：WebAudio 实时合成的实验音效（碰撞"咔哒"、探测器计数、变压器/反应堆哼声、气体嘶声等）
//   · 浏览器要求用户手势后才能发声：首次 pointerdown / keydown 时调用 unlock()
//   · 所有实验通过 ctx.audio 调用；未解锁、被关闭或节点环境（Node 测试）下静默
//   · 持续音（hum / hiss）按 id 管理，切换实验时由 App 统一 stopAll()
// ============================================================================

export class LabAudio {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.enabled = true;
    this.volume = 0.6;
    this._last = new Map(); // 限频：key → 上次触发时刻
    this._loops = new Map(); // 持续音：id → { gain, nodes }
    this._noise = null;
    try {
      const saved = JSON.parse(localStorage.getItem('holo-audio') || '{}');
      if (saved.enabled === false) this.enabled = false;
      if (typeof saved.volume === 'number') this.volume = Math.min(1, Math.max(0, saved.volume));
    } catch {
      /* 忽略：Node 环境或隐私模式下没有 localStorage */
    }
  }

  _ensure() {
    if (this.ctx) return true;
    const AC = typeof window !== 'undefined' ? window.AudioContext || window.webkitAudioContext : null;
    if (!AC) return false;
    try {
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.enabled ? this.volume : 0;
      // 压限器：多个音效叠加时不削波
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -16;
      comp.knee.value = 20;
      comp.ratio.value = 6;
      comp.attack.value = 0.003;
      comp.release.value = 0.2;
      this.master.connect(comp);
      comp.connect(this.ctx.destination);
      return true;
    } catch {
      return false;
    }
  }

  /** 首次用户手势时调用（浏览器自动播放策略要求） */
  unlock() {
    if (!this._ensure()) return;
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
  }

  /** 当前是否可以发声 */
  get ok() {
    return !!(this.enabled && this.ctx && this.ctx.state === 'running');
  }

  setEnabled(v) {
    this.enabled = !!v;
    if (this.master) this.master.gain.value = this.enabled ? this.volume : 0;
    if (!this.enabled) this.stopAll();
    this._save();
  }

  setVolume(v) {
    this.volume = Math.min(1, Math.max(0, Number(v) || 0));
    if (this.master) this.master.gain.value = this.enabled ? this.volume : 0;
    this._save();
  }

  _save() {
    try {
      localStorage.setItem('holo-audio', JSON.stringify({ enabled: this.enabled, volume: this.volume }));
    } catch {
      /* 忽略 */
    }
  }

  /** 限频：同一 key 在 minGap 毫秒内只触发一次 */
  _throttle(key, minGap) {
    const now = performance.now();
    const t = this._last.get(key) || 0;
    if (now - t < minGap) return false;
    this._last.set(key, now);
    return true;
  }

  _noiseBuffer() {
    if (this._noise) return this._noise;
    const n = Math.floor(this.ctx.sampleRate * 1.0);
    const buf = this.ctx.createBuffer(1, n, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    this._noise = buf;
    return buf;
  }

  // ------------------------------------------------------------------ 瞬态音效
  /** 探测器计数"嗒"声（盖革计数器 / 闪烁计数器） */
  click({ gain = 0.35, freq = 3200, key = 'click', gap = 28 } = {}) {
    if (!this.ok || !this._throttle(key, gap)) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this._noiseBuffer();
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = freq * 0.7;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0006, t + 0.012);
    src.connect(hp);
    hp.connect(g);
    g.connect(this.master);
    src.start(t, Math.random() * 0.8, 0.02);
  }

  /** 金属球碰撞"咔哒"声：噪声瞬态 + 三个非谐泛音 */
  impact({ gain = 0.6, freq = 3000, dur = 0.09, key = 'impact', gap = 20 } = {}) {
    if (!this.ok || !this._throttle(key, gap)) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this._noiseBuffer();
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = freq * 1.5;
    bp.Q.value = 1.1;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain * 0.9, t);
    g.gain.exponentialRampToValueAtTime(0.0006, t + 0.022);
    src.connect(bp);
    bp.connect(g);
    g.connect(this.master);
    src.start(t, Math.random() * 0.8, 0.03);
    for (const [mult, amp, dec] of [
      [1, 0.5, dur],
      [2.76, 0.26, dur * 0.6],
      [5.4, 0.12, dur * 0.35],
    ]) {
      const o = this.ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = freq * mult;
      const og = this.ctx.createGain();
      og.gain.setValueAtTime(gain * amp, t);
      og.gain.exponentialRampToValueAtTime(0.0004, t + dec);
      o.connect(og);
      og.connect(this.master);
      o.start(t);
      o.stop(t + dec + 0.01);
    }
  }

  /** 低沉的机械"咚"（活塞换向、飞轮） */
  thump({ gain = 0.4, freq = 90, dur = 0.12, key = 'thump', gap = 40 } = {}) {
    if (!this.ok || !this._throttle(key, gap)) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(freq * 1.8, t);
    o.frequency.exponentialRampToValueAtTime(freq * 0.6, t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
    o.connect(g);
    g.connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.01);
  }

  /** 旋钮 / 开关的"嗒"声（界面交互反馈） */
  tick(key = 'tick', gap = 45) {
    this.click({ gain: 0.16, freq: 5200, key, gap });
  }

  // ------------------------------------------------------------------ 持续音
  /** 电磁哼声（变压器、反应堆、霍尔电流）：基频 + 二次谐波 */
  hum(id, { freq = 50, gain = 0.04, type = 'sine' } = {}) {
    if (!this.ok) return;
    const L = this._loops.get(id);
    if (L) {
      // 实验每个物理步都会调用：限频更新，避免给 AudioParam 塞进过多自动化事件
      if (this._throttle(`hum:${id}`, 60)) this.humUpdate(id, { freq, gain });
      return;
    }
    const t = this.ctx.currentTime;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.2);
    const oscs = [];
    for (const [mult, amp] of [
      [1, 1],
      [2, 0.45],
      [3, 0.18],
    ]) {
      const o = this.ctx.createOscillator();
      o.type = type;
      o.frequency.value = freq * mult;
      const og = this.ctx.createGain();
      og.gain.value = amp;
      o.connect(og);
      og.connect(g);
      o.start(t);
      oscs.push(o);
    }
    g.connect(this.master);
    this._loops.set(id, { g, oscs, mults: [1, 2, 3] });
  }

  humUpdate(id, { freq, gain } = {}) {
    const L = this._loops.get(id);
    if (!L || !this.ok) return;
    const t = this.ctx.currentTime;
    if (freq) L.oscs.forEach((o, i) => o.frequency.setTargetAtTime(freq * L.mults[i], t, 0.06));
    if (gain != null) L.g.gain.setTargetAtTime(gain, t, 0.1);
  }

  /** 气体 / 气流嘶声：带通噪声 */
  hiss(id, { gain = 0.03, freq = 3000, q = 0.7 } = {}) {
    if (!this.ok) return;
    const L = this._loops.get(id);
    if (L) {
      if (this._throttle(`hiss:${id}`, 60)) this.hissUpdate(id, { gain, freq });
      return;
    }
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this._noiseBuffer();
    src.loop = true;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = freq;
    bp.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.25);
    src.connect(bp);
    bp.connect(g);
    g.connect(this.master);
    src.start(t);
    this._loops.set(id, { g, oscs: [src], filter: bp, mults: [1] });
  }

  hissUpdate(id, { gain, freq } = {}) {
    const L = this._loops.get(id);
    if (!L || !this.ok) return;
    const t = this.ctx.currentTime;
    if (gain != null) L.g.gain.setTargetAtTime(gain, t, 0.12);
    if (freq && L.filter) L.filter.frequency.setTargetAtTime(freq, t, 0.12);
  }

  /** 停止一个持续音 */
  stop(id) {
    const L = this._loops.get(id);
    if (!L) return;
    this._loops.delete(id);
    try {
      const t = this.ctx.currentTime;
      L.g.gain.setTargetAtTime(0, t, 0.05);
      for (const o of L.oscs) o.stop(t + 0.3);
    } catch {
      /* 忽略 */
    }
  }

  /** 是否还有持续音在响（暂停 / 倒放 / 切换实验时用来判断要不要停） */
  hasLoops() {
    return this._loops.size > 0;
  }

  stopAll() {
    for (const id of [...this._loops.keys()]) this.stop(id);
  }
}
