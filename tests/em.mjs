// 共享带电粒子内核校验（纯数值）
import { borisStep, uniformField, cyclotronOmega, gyroradius, hallVoltage, exbDrift, coulombForce, QE, ME, MP, K_COULOMB } from '../src/physics/em.js';

export function physicsTests() {
  const out = [];
  const B0 = 0.5;
  const v0 = 2e6;

  // 1. 纯磁场：速率（动能）严格守恒
  {
    const pos = new Float64Array(3);
    const vel = new Float64Array([v0, 0, 0]);
    const B = uniformField([0, 0, B0]);
    const w = cyclotronOmega(QE, ME, B0);
    const dt = (2 * Math.PI) / w / 2000;
    let maxDev = 0;
    for (let i = 0; i < 4000; i++) {
      borisStep(QE, ME, pos, vel, null, B, dt);
      maxDev = Math.max(maxDev, Math.abs(Math.hypot(vel[0], vel[1], vel[2]) / v0 - 1));
    }
    out.push({ name: '纯磁场速率相对偏差', value: maxDev, pass: maxDev < 1e-12 });
  }

  // 2. 回旋半径与周期
  {
    const pos = new Float64Array(3);
    const vel = new Float64Array([v0, 0, 0]);
    const B = uniformField([0, 0, B0]);
    const w = cyclotronOmega(QE, ME, B0);
    const r = gyroradius(ME, v0, QE, B0);
    const dt = (2 * Math.PI) / w / 4000;
    const T = (2 * Math.PI) / w;
    let maxX = -Infinity;
    let minX = Infinity;
    let minY = 0;
    for (let i = 0; i < 4000; i++) {
      borisStep(QE, ME, pos, vel, null, B, dt);
      maxX = Math.max(maxX, pos[0]);
      minX = Math.min(minX, pos[0]);
      minY = Math.min(minY, pos[1]);
    }
    // 圆心在 (0, −r, 0)：x 方向直径 2r，y 方向最低点 −2r
    const rNum = (maxX - minX) / 2;
    out.push({ name: '回旋半径相对偏差', value: Math.abs(rNum / r - 1), pass: Math.abs(rNum / r - 1) < 1e-4 && Math.abs(-minY / 2 / r - 1) < 1e-4 });
    const Tnum = (2 * Math.PI) / w;
    out.push({ name: '回旋周期 2πm/(qB) (ns)', value: Tnum * 1e9, pass: Math.abs(Tnum / T - 1) < 1e-12 && Math.abs(T - 2 * Math.PI * ME / (QE * B0)) < 1e-18 });
    out.push({ name: '一个周期后回到原点偏差 (m)', value: Math.hypot(pos[0], pos[1]), pass: Math.hypot(pos[0], pos[1]) < 1e-3 * r });
  }

  // 3. E×B 漂移：初速为零时导心以 E/B 漂移
  {
    const E0 = 4e4;
    const pos = new Float64Array(3);
    const vel = new Float64Array(3);
    const E = uniformField([0, E0, 0]);
    const B = uniformField([0, 0, B0]);
    const w = cyclotronOmega(QE, ME, B0);
    const dt = (2 * Math.PI) / w / 2000;
    const n = 2000 * 8; // 8 个回旋周期
    for (let i = 0; i < n; i++) borisStep(QE, ME, pos, vel, E, B, dt);
    const vDrift = pos[0] / (n * dt);
    const vExB = exbDrift([0, E0, 0], [0, 0, B0])[0];
    const rel = Math.abs(vDrift / vExB - 1);
    out.push({ name: 'E×B 漂移速度相对偏差', value: rel, pass: rel < 5e-3 });
  }

  // 4. 均匀电场加速：v = qEt/m
  {
    const E0 = 1e3;
    const pos = new Float64Array(3);
    const vel = new Float64Array(3);
    const E = uniformField([E0, 0, 0]);
    const dt = 1e-12;
    const n = 2000;
    for (let i = 0; i < n; i++) borisStep(QE, ME, pos, vel, E, null, dt);
    const rel = Math.abs(vel[0] / ((QE * E0 * n * dt) / ME) - 1);
    out.push({ name: '电场加速末速度相对偏差', value: rel, pass: rel < 1e-9 });
  }

  // 5. 洛伦兹力不做功：能量守恒（含电场时动能变化应等于 qE·Δx）
  {
    const E0 = 2e4;
    const B0b = 0.3;
    const pos = new Float64Array(3);
    const vel = new Float64Array([1e6, 0.5e6, 0]);
    const E = uniformField([0, E0, 0]);
    const B = uniformField([0, 0, B0b]);
    const w = cyclotronOmega(QE, ME, B0b);
    const dt = (2 * Math.PI) / w / 2000;
    const n = 2000 * 3;
    const K0 = 0.5 * ME * (vel[0] ** 2 + vel[1] ** 2 + vel[2] ** 2);
    for (let i = 0; i < n; i++) borisStep(QE, ME, pos, vel, E, B, dt);
    const K1 = 0.5 * ME * (vel[0] ** 2 + vel[1] ** 2 + vel[2] ** 2);
    const work = QE * E0 * pos[1];
    const rel = Math.abs((K1 - K0 - work) / K0);
    out.push({ name: '能量定理相对偏差', value: rel, pass: rel < 1e-3 });
  }

  // 6. 霍尔电压：I=1 A, B=1 T, n=1e22 m⁻³, t=0.5 mm → 约 1.248 V
  {
    const U = hallVoltage(1, 1, 1e22, QE, 5e-4);
    out.push({ name: '霍尔电压 (V)', value: U, pass: Math.abs(U - 1 / (1e22 * QE * 5e-4)) < 1e-12 && U > 1.2 && U < 1.3 });
  }

  // 7. 库仑力：两个基本电荷相距 1 nm
  {
    const F = coulombForce(QE, QE, 1e-9);
    out.push({ name: '库仑力 (nN)', value: F * 1e9, pass: Math.abs(F / ((K_COULOMB * QE * QE) / 1e-18) - 1) < 1e-12 && F > 2.3e-10 && F < 2.4e-10 });
  }

  // 8. 质子与电子的回旋频率之比等于质量之比
  {
    const r = cyclotronOmega(QE, ME, B0) / cyclotronOmega(QE, MP, B0);
    out.push({ name: '电子/质子回旋频率比', value: r, pass: Math.abs(r - MP / ME) < 1e-6 });
  }

  return out;
}
