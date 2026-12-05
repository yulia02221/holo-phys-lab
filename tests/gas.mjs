// 气体动理论：物理内核校验（纯数值）
import { HardSphereGas, maxwellSpeed, rmsSpeed, mostProbableSpeed, meanSpeed, idealPressure, AMU } from '../src/experiments/gas/physics.js';
import { K_BOLTZMANN } from '../src/physics/em.js';

export function physicsTests() {
  const out = [];
  const m = 28 * AMU;
  const T = 300;

  // 1. 麦克斯韦分布：归一化与二阶矩 ⟨v²⟩ = 3kT/m
  {
    const vmax = 6 * rmsSpeed(m, T);
    const N = 200000;
    let s0 = 0;
    let s2 = 0;
    const dv = vmax / N;
    for (let i = 0; i < N; i++) {
      const v = (i + 0.5) * dv;
      const f = maxwellSpeed(v, m, T);
      s0 += f * dv;
      s2 += f * v * v * dv;
    }
    out.push({ name: '麦克斯韦分布归一化偏差', value: Math.abs(s0 - 1), pass: Math.abs(s0 - 1) < 1e-4 });
    out.push({ name: '⟨v²⟩ 与 3kT/m 相对偏差', value: Math.abs(s2 / ((3 * K_BOLTZMANN * T) / m) - 1), pass: Math.abs(s2 / ((3 * K_BOLTZMANN * T) / m) - 1) < 1e-3 });
    const vp = mostProbableSpeed(m, T);
    const f = (v) => maxwellSpeed(v, m, T);
    out.push({ name: '最概然速率处 f(v) 为极大', value: f(vp) / f(vp * 1.02), pass: f(vp) > f(vp * 0.98) && f(vp) > f(vp * 1.02) });
    out.push({ name: '平均速率 (m/s)', value: meanSpeed(m, T), pass: Math.abs(meanSpeed(m, T) / (Math.sqrt((8 * K_BOLTZMANN * T) / (Math.PI * m))) - 1) < 1e-12 });
  }

  // 2. 单粒子在两壁间往返：器壁压强 = m v²/V（x 方向）
  {
    const gas = new HardSphereGas({ n: 1, mass: m, radius: 0.006, box: [0.36, 0.3, 0.36] });
    gas.init({ T });
    gas.vel.set([500, 0, 0]);
    const dt = 1e-6;
    for (let i = 0; i < 200000; i++) gas.step(dt);
    const [Lx, Ly, Lz] = gas.box;
    const px = gas.impulse[0] / (Ly * Lz * gas.impulseTime);
    // 分子中心在 x 方向的自由程为 Lx − 2r
    const expect = (m * 500 * 500) / ((Lx - 2 * gas.radius) * Ly * Lz);
    out.push({ name: '单粒子器壁压强相对偏差', value: Math.abs(px / expect - 1), pass: Math.abs(px / expect - 1) < 5e-3 });
  }

  // 3. 能量守恒（分子间 + 器壁弹性碰撞）
  {
    const gas = new HardSphereGas({ n: 300, mass: m, radius: 0.006 });
    gas.init({ T });
    const E0 = gas.kineticEnergy();
    const dt = 1e-6;
    let maxDev = 0;
    for (let i = 0; i < 20000; i++) {
      gas.step(dt);
      if (i % 500 === 0) maxDev = Math.max(maxDev, Math.abs(gas.kineticEnergy() / E0 - 1));
    }
    out.push({ name: '总动能相对漂移（20000 步）', value: maxDev, pass: maxDev < 1e-9 });
  }

  // 4. 温度、能量均分、理想气体压强
  {
    const gas = new HardSphereGas({ n: 400, mass: m, radius: 0.006 });
    gas.init({ T });
    const dt = 1e-6;
    let sT = 0;
    const sE = [0, 0, 0];
    let nS = 0;
    for (let i = 0; i < 40000; i++) {
      gas.step(dt);
      if (i >= 10000 && i % 20 === 0) {
        sT += gas.temperature();
        const e = gas.axisEnergies();
        sE[0] += e[0];
        sE[1] += e[1];
        sE[2] += e[2];
        nS++;
      }
    }
    const Tm = sT / nS;
    out.push({ name: '实测温度与设定温度相对偏差', value: Math.abs(Tm / T - 1), pass: Math.abs(Tm / T - 1) < 0.08 });
    const half = 0.5 * K_BOLTZMANN * Tm;
    const dev = Math.max(...sE.map((e) => Math.abs(e / nS / half - 1)));
    out.push({ name: '能量均分：三个方向平均动能与 ½kT 的最大偏差', value: dev, pass: dev < 0.12 });
    const P = gas.pressure();
    const Pid = idealPressure(gas.numberDensity(), Tm);
    out.push({ name: '器壁压强与 n·k·T 相对偏差', value: Math.abs(P / Pid - 1), pass: Math.abs(P / Pid - 1) < 0.08 });
    out.push({ name: '压强滑动平均与时间平均一致', value: Math.abs(gas.pressureEma() / P - 1), pass: Math.abs(gas.pressureEma() / P - 1) < 0.1 });
  }

  // 5. 速率分布直方图收敛到麦克斯韦分布
  {
    const gas = new HardSphereGas({ n: 300, mass: m, radius: 0.006 });
    gas.init({ T });
    const dt = 1e-6;
    const bins = 24;
    const vmax = 3.2 * rmsSpeed(m, T);
    const hist = new Float64Array(bins);
    const sp = new Float64Array(gas.n);
    let total = 0;
    let sT = 0;
    let nT = 0;
    for (let i = 0; i < 60000; i++) {
      gas.step(dt);
      if (i >= 10000 && i % 250 === 0) {
        // 采样间隔取约一个平均自由时间量级，降低样本相关性
        gas.speeds(sp);
        sT += gas.temperature();
        nT++;
        for (let k = 0; k < gas.n; k++) {
          const b = Math.floor((sp[k] / vmax) * bins);
          if (b >= 0 && b < bins) {
            hist[b]++;
            total++;
          }
        }
      }
    }
    const Tavg = sT / nT;
    const dv = vmax / bins;
    let chi2 = 0;
    let nb = 0;
    for (let b = 0; b < bins; b++) {
      const expect = total * maxwellSpeed((b + 0.5) * dv, m, Tavg) * dv;
      if (expect < 50) continue;
      chi2 += ((hist[b] - expect) ** 2) / expect;
      nb++;
    }
    out.push({ name: '速率直方图 χ²/自由度', value: chi2 / Math.max(1, nb - 1), pass: chi2 / Math.max(1, nb - 1) < 5 });
  }

  // 6a. 布朗粒子与分子的二体弹性碰撞：能量、动量守恒
  {
    const M = 400 * m;
    const gas = new HardSphereGas({ n: 1, mass: m, radius: 0.006 });
    gas.init({ T, big: { mass: M, radius: 0.024 } });
    // 让小分子正对大粒子飞来，大粒子静止
    gas.pos.set([gas.big.pos[0] + 0.06, gas.big.pos[1], gas.big.pos[2]]);
    gas.vel.set([-500, 0, 0]);
    gas.big.vel.set([0, 0, 0]);
    const E0 = gas.kineticEnergy();
    const P0 = [m * gas.vel[0], m * gas.vel[1], m * gas.vel[2]];
    const dt = 1e-6;
    for (let i = 0; i < 200; i++) gas.step(dt);
    const E1 = gas.kineticEnergy() + 0.5 * M * (gas.big.vel[0] ** 2 + gas.big.vel[1] ** 2 + gas.big.vel[2] ** 2);
    const P1 = [m * gas.vel[0] + M * gas.big.vel[0], m * gas.vel[1] + M * gas.big.vel[1], m * gas.vel[2] + M * gas.big.vel[2]];
    const dE = Math.abs(E1 / E0 - 1);
    const dP = Math.max(...P0.map((p, i) => Math.abs((P1[i] - p) / (m * 500))));
    out.push({ name: '大粒子–分子碰撞能量相对偏差', value: dE, pass: dE < 1e-12 && gas.big.hits === 1 });
    out.push({ name: '大粒子–分子碰撞动量相对偏差', value: dP, pass: dP < 1e-12 });
    // 大粒子获得的速度应为 2m/(M+m)·v
    out.push({ name: '大粒子反冲速度 (m/s)', value: gas.big.vel[0], pass: Math.abs(gas.big.vel[0] / ((2 * m * 500) / (M + m)) + 1) < 1e-9 });
  }

  // 6b. 布朗运动：均方位移随时间增长（扩散早期）
  {
    const gas = new HardSphereGas({ n: 250, mass: m, radius: 0.006 });
    gas.init({ T, big: { mass: 400 * m, radius: 0.024 } });
    const dt = 1e-6;
    const msd = [];
    for (let i = 0; i < 16000; i++) {
      gas.step(dt);
      if (i === 1999) msd.push(gas.big.msd);
      if (i === 3999) msd.push(gas.big.msd);
      if (i === 7999) msd.push(gas.big.msd);
      if (i === 15999) msd.push(gas.big.msd);
    }
    out.push({ name: '布朗粒子碰撞次数', value: gas.big.hits, pass: gas.big.hits > 50 });
    out.push({ name: '均方位移随时间增长 (m²)', value: msd[3], pass: msd[3] > msd[2] && msd[2] > msd[1] && msd[1] > msd[0] && msd[0] > 0 });
  }

  // 7. 两种气体扩散：混合度随时间上升
  {
    const gas = new HardSphereGas({ n: 300, mass: m, radius: 0.006 });
    gas.init({ T, species: 'half', massB: 32 * AMU });
    const m0 = gas.mixing();
    const dt = 1e-6;
    for (let i = 0; i < 60000; i++) gas.step(dt);
    const m1 = gas.mixing();
    out.push({ name: '扩散后混合度', value: m1, pass: m0 < 0.2 && m1 > 0.7 });
  }

  return out;
}
