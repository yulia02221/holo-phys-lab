// 示波器与交流电：物理内核校验（纯数值，不依赖浏览器）+ 实验模块全生命周期冒烟测试
import * as P from '../src/experiments/oscilloscope/physics.js';

const DEG = Math.PI / 180;

export function physicsTests() {
  const out = [];
  const add = (name, value, pass) => out.push({ name, value, pass: !!pass });

  const L = 10e-3;
  const C = 1e-6;
  const R = 20;
  const U = 5;
  const f0 = P.resonantFreq(L, C);
  const Q = P.qualityFactor(L, C, R);

  // 1. 谐振频率、品质因数与带宽
  add('谐振频率 f₀ = 1/(2π√(LC))（L = 10 mH，C = 1 μF）', f0.toFixed(3), Math.abs(f0 - 1591.549) < 1e-2);
  add('品质因数 Q = √(L/C)/R', Q.toFixed(6), Math.abs(Q - 5) < 1e-12);
  add('带宽 Δf = R/(2πL) = f₀/Q', P.bandwidth(L, R).toFixed(4), Math.abs(P.bandwidth(L, R) - f0 / Q) < 1e-9);
  const hp = P.halfPowerFreqs(L, C, R);
  add('半功率频率之差 f₂ − f₁ = Δf', (hp.f2 - hp.f1).toFixed(4), Math.abs(hp.f2 - hp.f1 - P.bandwidth(L, R)) < 1e-6);
  add('半功率频率的几何平均 ≈ f₀', Math.sqrt(hp.f1 * hp.f2).toFixed(3), Math.abs(Math.sqrt(hp.f1 * hp.f2) / f0 - 1) < 2e-3);

  // 2. 幅频 / 相频特性的解析式
  add('谐振点 |u_C/u₁| = Q', P.transferMag(R, L, C, f0).toFixed(6), Math.abs(P.transferMag(R, L, C, f0) - Q) < 1e-9);
  add('谐振点相位差 = −90°', (P.transferPhase(R, L, C, f0) / DEG).toFixed(4), Math.abs(P.transferPhase(R, L, C, f0) / DEG + 90) < 1e-6);
  {
    let worst = 0;
    for (const m of [0.1, 0.3, 0.7, 1.4, 2.5, 10]) {
      const f = f0 * m;
      const ref = 1 / Math.hypot(1 - m * m, m / Q);
      worst = Math.max(worst, Math.abs(P.transferMag(R, L, C, f) / ref - 1));
    }
    add('幅频特性与 1/|1 − (f/f₀)² + j(f/f₀)/Q| 的最大相对偏差', worst.toExponential(2), worst < 1e-12);
  }
  add('低频（0.1 f₀）时 |u_C/u₁| ≈ 1', P.transferMag(R, L, C, 0.1 * f0).toFixed(4), Math.abs(P.transferMag(R, L, C, 0.1 * f0) - 1) < 0.02);
  add('高频（10 f₀）时 |u_C/u₁| ≈ 1/100', P.transferMag(R, L, C, 10 * f0).toFixed(5), Math.abs(P.transferMag(R, L, C, 10 * f0) / 0.01 - 1) < 0.02);

  // 3. 数值积分的稳态：整数周期相量测量与解析解一致
  {
    const s = new Float64Array(P.N_STATE);
    const p = { R, L, C, U, f: f0, wave: 0, src: 1, ch2: 0, ratio: 1, refPhase: 0, xref: 0, span: 3 / f0 };
    P.initCircuit(s, p);
    P.settleCircuit(s, p);
    for (let i = 0; i < 3000; i++) P.stepCircuit(s, p, 1e-6);
    const m = P.measureCircuit(s, f0, {}, 4);
    add('稳态实测振幅比与 Q 的相对偏差', Math.abs(m.ratio / Q - 1).toExponential(2), Math.abs(m.ratio / Q - 1) < 1e-3);
    add('稳态实测相位差与 −90° 的偏差（°）', Math.abs(m.phi / DEG + 90).toExponential(2), Math.abs(m.phi / DEG + 90) < 0.1);
    add('稳态实测功率因数 ≈ 1', m.cosPhi.toFixed(6), Math.abs(m.cosPhi - 1) < 1e-3);
    add('稳态实测有功功率与 U²/(2R) 的相对偏差', Math.abs(m.P / ((U * U) / (2 * R)) - 1).toExponential(2), Math.abs(m.P / ((U * U) / (2 * R)) - 1) < 2e-3);
    add('稳态实测电流有效值与 U/(√2·R) 的相对偏差', Math.abs(m.irms / (U / Math.SQRT2 / R) - 1).toExponential(2), Math.abs(m.irms / (U / Math.SQRT2 / R) - 1) < 1e-3);
  }

  // 4. 暂态：正弦源在 t = 0 接入，数值解与解析解（稳态 + 暂态）一致
  {
    const s = new Float64Array(P.N_STATE);
    const f = 1200;
    const p = { R, L, C, U, f, wave: 0, src: 1, ch2: 0, ratio: 1, refPhase: 0, xref: 0, span: 3 / f };
    P.initCircuit(s, p);
    const ref = {};
    let worst = 0;
    for (let i = 0; i < 4000; i++) {
      P.stepCircuit(s, p, 2e-7);
      P.sineResponse(0, 0, U, f, L, C, R, s[P.S.TAU], ref);
      worst = Math.max(worst, Math.abs(s[P.S.I] - ref.i) / (U / R), Math.abs(s[P.S.UC] - ref.uC) / (U * Q));
    }
    add('暂态：数值解与 sineResponse 解析解的最大偏差（相对幅值）', worst.toExponential(2), worst < 2e-3);
  }

  // 5. 自由振荡：衰减系数与解析解
  {
    const s = new Float64Array(P.N_STATE);
    const p = { R, L, C, U, f: f0, wave: 0, src: 0, ch2: 0, ratio: 1, refPhase: 0, xref: 0, span: 6 / f0 };
    P.initCircuit(s, p);
    const ref = {};
    let worst = 0;
    for (let i = 0; i < 6000; i++) {
      P.stepCircuit(s, p, 5e-7);
      P.freeResponse(0, P.U_PRE, L, C, R, s[P.S.TAU], ref);
      worst = Math.max(worst, Math.abs(s[P.S.UC] - ref.uC) / P.U_PRE);
    }
    add('自由振荡：数值解与 freeResponse 解析解的最大偏差', worst.toExponential(2), worst < 2e-3);
    const al = s[P.S.ALPHA];
    const th = P.dampingAlpha(L, R);
    add('自由振荡：实测衰减系数 α 与 R/(2L) 的相对偏差', Math.abs(al / th - 1).toExponential(2), Math.abs(al / th - 1) < 2e-2);
    add('自由振荡：电容预充电电压 U_PRE（V）', P.U_PRE, Math.abs(P.U_PRE - 5) < 1e-12 && s[P.S.PK_CNT] >= 2);
  }

  // 6. 扫频数据 → −3 dB 带宽
  {
    const s = new Float64Array(P.N_STATE);
    for (let k = 0; k < P.NP_SWEEP; k++) {
      const f = f0 * P.sweepRatio(k);
      s[P.PTS0 + k * P.PTS_STRIDE] = f;
      s[P.PTS0 + k * P.PTS_STRIDE + 1] = P.transferMag(R, L, C, f);
      s[P.PTS0 + k * P.PTS_STRIDE + 2] = P.transferPhase(R, L, C, f);
    }
    s[P.S.SW_N] = P.NP_SWEEP;
    const bw = P.bandwidthFromSweep(s);
    const th = P.bandwidth(L, R);
    add('扫频插值得到的 −3 dB 带宽与 R/(2πL) 的相对偏差', bw ? Math.abs(bw.df / th - 1).toExponential(2) : 'null', !!bw && Math.abs(bw.df / th - 1) < 0.05);
  }

  // 7. 触发：CH1 上升沿穿过 0 的时刻
  {
    const s = new Float64Array(P.N_STATE);
    const p = { R, L, C, U, f: f0, wave: 0, src: 1, ch2: 0, ratio: 1, refPhase: 0, xref: 0, span: 3 / f0 };
    P.initCircuit(s, p);
    P.settleCircuit(s, p);
    for (let i = 0; i < 1500; i++) P.stepCircuit(s, p, 1e-6);
    const head = s[P.S.BUF_H];
    const tNew = s[P.BUF0 + ((head - 1 + P.N_BUF) % P.N_BUF) * P.BUF_STRIDE];
    const t0 = P.findTrigger(s, 0, 1, tNew);
    let ok = false;
    if (t0 != null) {
      for (let k = 0; k < s[P.S.BUF_N] - 1; k++) {
        const i1 = (head - 1 - k + P.N_BUF * 2) % P.N_BUF;
        const i0 = (head - 2 - k + P.N_BUF * 2) % P.N_BUF;
        const ta = s[P.BUF0 + i0 * P.BUF_STRIDE];
        const tb = s[P.BUF0 + i1 * P.BUF_STRIDE];
        if (ta <= t0 && tb >= t0) {
          ok = s[P.BUF0 + i0 * P.BUF_STRIDE + 1] < 0 && s[P.BUF0 + i1 * P.BUF_STRIDE + 1] >= 0;
          break;
        }
      }
    }
    add('触发：上升沿过零时刻两侧的样本符号相反', ok, ok);
  }

  // 8. 示波管：电子速度与偏转灵敏度
  {
    const G = P.TUBE;
    const v = P.electronSpeed(400);
    add('电子经 400 V 加速后的速度（m/s）', v.toExponential(4), Math.abs(v / 1.186e7 - 1) < 5e-3);
    const S = P.tubeSensitivity(400, G.zY1 - G.zY0, G.zScreen - G.zY1, G.dY);
    const bp = P.beamPoint(400, 5, 0, G.zScreen, {});
    add('荧光屏上的偏转量 = S·U_y（5 V）', bp.y.toExponential(4), Math.abs(bp.y / (S * 5) - 1) < 1e-6);
    const bp0 = P.beamPoint(400, 0, 0, G.zScreen, {});
    add('无偏转电压时电子束沿轴线', Math.abs(bp0.x) + Math.abs(bp0.y), Math.abs(bp0.x) + Math.abs(bp0.y) < 1e-12);
  }

  // 9. 波形：方波与三角波的有效值 / 基波幅值
  add('方波有效值 / 幅值 = 1', P.waveRms(1), Math.abs(P.waveRms(1) - 1) < 1e-12);
  add('三角波有效值 / 幅值 = 1/√3', P.waveRms(2).toFixed(6), Math.abs(P.waveRms(2) - Math.sqrt(1 / 3)) < 1e-12);
  add('方波基波幅值 = 4/π·幅值', P.waveFundamental(1).toFixed(6), Math.abs(P.waveFundamental(1) - 4 / Math.PI) < 1e-12);

  return out;
}
