// ============================================================================
// 物理调度：固定步长积分器，与渲染帧率完全解耦
//   · 每个渲染帧先执行物理（优先级最高），再执行画面同步与渲染
//   · 物理步长恒定 → 结果可复现；慢放/快放只改变每帧步数，不改变步长
//   · 渲染跟不上时由 RenderPipeline 降低分辨率，绝不牺牲物理精度
// ============================================================================
export class SimulationClock {
  constructor(dt = 1 / 240) {
    this.dt = dt;
    this.time = 0; // 仿真时间（秒）
    this.acc = 0; // 未消耗的仿真时间
    this.timeScale = 1;
    this.paused = false;
    this.maxSteps = 6000; // 单帧步数上限（防止极端卡顿后的死亡螺旋）
    this.totalSteps = 0;
    this.stepsPerSec = 0;
    this.physicsMs = 0;
    this._wSteps = 0;
    this._wTime = 0;
    this._wCost = 0;
  }

  reset(dt) {
    if (dt) this.dt = dt;
    this.time = 0;
    this.acc = 0;
    this.totalSteps = 0;
  }

  /**
   * 推进物理。stepFn(h, t) 每个固定步调用一次。
   * 返回本帧执行的步数。
   */
  advance(realDt, stepFn) {
    if (this.paused) return 0;
    const scale = this.timeScale;
    if (scale === 0) return 0;
    this.acc += Math.min(realDt, 0.1) * scale;
    const t0 = performance.now();
    let n = 0;
    while (this.acc >= this.dt && n < this.maxSteps) {
      stepFn(this.dt, this.time);
      this.time += this.dt;
      this.acc -= this.dt;
      n++;
    }
    if (this.acc >= this.dt) this.acc %= this.dt; // 仅在物理本身已超载时丢弃积压
    const cost = performance.now() - t0;
    this.totalSteps += n;
    this._wSteps += n;
    this._wTime += realDt;
    this._wCost += cost;
    if (this._wTime >= 0.5) {
      this.stepsPerSec = this._wSteps / this._wTime;
      this.physicsMs = this._wCost / this._wTime;
      this._wSteps = 0;
      this._wTime = 0;
      this._wCost = 0;
    }
    return n;
  }

  /** 插值系数：当前渲染时刻位于上一物理步与当前物理步之间的比例 */
  get alpha() {
    return Math.min(1, Math.max(0, this.acc / this.dt));
  }

  stepOnce(stepFn) {
    stepFn(this.dt, this.time);
    this.time += this.dt;
    this.totalSteps++;
  }
}

/** 状态历史：用于时间轴回溯与"倒放" */
export class StateHistory {
  constructor({ maxBytes = 96 * 1024 * 1024 } = {}) {
    this.maxBytes = maxBytes;
    this.times = [];
    this.snaps = [];
    this.bytes = 0;
  }

  clear() {
    this.times.length = 0;
    this.snaps.length = 0;
    this.bytes = 0;
  }

  get length() {
    return this.times.length;
  }
  get start() {
    return this.times.length ? this.times[0] : 0;
  }
  get end() {
    return this.times.length ? this.times[this.times.length - 1] : 0;
  }

  push(t, snap) {
    if (!snap) return;
    const n = this.times.length;
    if (n && t <= this.times[n - 1] + 1e-9) return;
    this.times.push(t);
    this.snaps.push(snap);
    this.bytes += snap.byteLength + 16;
    while (this.bytes > this.maxBytes && this.snaps.length > 2) {
      const s = this.snaps.shift();
      this.times.shift();
      this.bytes -= s.byteLength + 16;
    }
  }

  /** 返回时间 ≤ t 的最近快照（找不到则返回最早的一个） */
  find(t) {
    const n = this.times.length;
    if (!n) return null;
    let lo = 0;
    let hi = n - 1;
    if (t <= this.times[0]) return { t: this.times[0], snap: this.snaps[0], index: 0 };
    if (t >= this.times[hi]) return { t: this.times[hi], snap: this.snaps[hi], index: hi };
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (this.times[mid] <= t) lo = mid;
      else hi = mid;
    }
    return { t: this.times[lo], snap: this.snaps[lo], index: lo };
  }

  truncateAfter(t) {
    while (this.times.length && this.times[this.times.length - 1] > t + 1e-9) {
      const s = this.snaps.pop();
      this.times.pop();
      this.bytes -= s.byteLength + 16;
    }
  }
}
