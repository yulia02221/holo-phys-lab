// 氢原子光谱：物理内核校验（纯数值，不依赖浏览器）+ 实验模块全生命周期冒烟测试
import * as P from '../src/experiments/hydrogen/physics.js';

const DEG = Math.PI / 180;

export function physicsTests() {
  const out = [];
  const add = (name, value, pass) => out.push({ name, value, pass: !!pass });
  const base = { n1: 2, n2: 3, d: 1000e-9, theta: 41 * DEG, order: 1, slit: 0.15, arm: 0.26, Ee: 20 };
  const mk = (o) => {
    const s = new Float64Array(P.S.N);
    P.initHydrogen(s, { ...base, ...o });
    return s;
  };
  const run = (s, p, secs) => {
    const h = 1 / 240;
    const n = Math.round(secs / h);
    let ev = 0;
    for (let i = 0; i < n; i++) if (P.stepHydrogen(s, p, h) === 'photon') ev++;
    return ev;
  };

  // 1. 玻尔能级
  {
    add('基态能量 E₁ = −13.6 eV', P.levelEnergy(1).toFixed(4), Math.abs(P.levelEnergy(1) + 13.605693) < 1e-9);
    add('n = 2 能级 = −3.40 eV', P.levelEnergy(2).toFixed(4), Math.abs(P.levelEnergy(2) + 3.401423) < 1e-5);
    add('激发到 n = 2 需要 10.20 eV', P.excitationEnergy(2).toFixed(4), Math.abs(P.excitationEnergy(2) - 10.2043) < 1e-3);
    add('激发到 n = 3 需要 12.09 eV', P.excitationEnergy(3).toFixed(4), Math.abs(P.excitationEnergy(3) - 12.0935) < 1e-3);
  }

  // 2. 巴尔末线系波长
  {
    const ref = { 3: 656.28, 4: 486.13, 5: 434.05, 6: 410.17 };
    for (const [n2, nm] of Object.entries(ref)) {
      const wl = P.wavelength(2, Number(n2)) * 1e9;
      add(`巴尔末 H${'αβγδ'[Number(n2) - 3]}（${n2}→2）波长（nm）`, wl.toFixed(2), Math.abs(wl / nm - 1) < 2e-3);
    }
  }

  // 3. 其他线系
  {
    add('赖曼 α（2→1）波长（nm）', (P.wavelength(1, 2) * 1e9).toFixed(2), Math.abs((P.wavelength(1, 2) * 1e9) / 121.57 - 1) < 2e-3);
    add('帕邢 3→5 波长（nm）', (P.wavelength(3, 5) * 1e9).toFixed(1), Math.abs((P.wavelength(3, 5) * 1e9) / 1281.4 - 1) < 2e-3);
    add('可见光判断：656 nm 可见 / 121 nm 紫外 / 1281 nm 红外', `${P.isVisible(656e-9)} / ${P.isVisible(121.6e-9)} / ${P.isVisible(1281e-9)}`, P.isVisible(656e-9) && !P.isVisible(121.6e-9) && !P.isVisible(1281e-9));
    const c = P.colorOf(656e-9);
    add('656 nm 的颜色以红为主', `${c.rgb[0].toFixed(2)} / ${c.rgb[1].toFixed(2)} / ${c.rgb[2].toFixed(2)}`, c.rgb[0] > 0.8 && c.rgb[1] < 0.3);
  }

  // 4. 光栅公式
  {
    const p = { ...base, theta: 30 * DEG };
    add('m·λ = d·sinθ：一级衍射 30° 对应波长（nm）', (P.wavelengthAt(p, p.theta) * 1e9).toFixed(2), Math.abs(P.wavelengthAt(p, p.theta) * 1e9 - 500) < 1e-9);
    const p2 = { ...p, order: 2 };
    add('二级衍射同样角度对应波长减半', (P.wavelengthAt(p2, p2.theta) * 1e9).toFixed(2), Math.abs(P.wavelengthAt(p2, p2.theta) * 1e9 - 250) < 1e-9);
  }

  // 5. 谱线强度与轮廓
  {
    const p = { ...base, theta: Math.asin(P.wavelength(2, 3) / base.d) };
    const I = P.intensityAt(p, p.theta);
    add('对准 Hα 时读数 ≈ 1/27（相对强度）', (I * 27).toFixed(4), Math.abs(I * 27 - 1) < 0.02);
    const th2 = p.theta + 3 * DEG;
    const off = P.intensityAt({ ...p, theta: th2 }, th2);
    add('偏离 3° 后读数明显下降', (off * 27).toExponential(2), off < 0.2 * I);
    add('谱线宽度随狭缝变宽而增大', (P.lineSigma({ ...p, slit: 0.3 }, p.theta) / P.lineSigma(p, p.theta)).toFixed(3), Math.abs(P.lineSigma({ ...p, slit: 0.3 }, p.theta) / P.lineSigma(p, p.theta) - 2) < 1e-9);
  }

  // 6. 激发阈值
  {
    const low = { ...base, Ee: 10.5 };
    const lines = P.activeLines(low);
    add('E = 10.5 eV：只能激发 n = 2（谱线只有 2→1）', `${lines.length} 条：${lines.map((l) => `${l.n2}→${l.n1}`).join(',')}`, lines.length === 1 && lines[0].n2 === 2 && lines[0].n1 === 1);
    add('E = 10.5 eV：可见光区没有谱线', String(P.activeLines(low).filter((l) => P.isVisible(l.wl)).length), P.activeLines(low).filter((l) => P.isVisible(l.wl)).length === 0);
    const high = P.activeLines({ ...base, Ee: 20 });
    add('E = 20 eV：全部 20 条谱线都出现', String(high.length), high.length === 20);
  }

  // 7. 里德伯拟合
  {
    const pts = [3, 4, 5, 6].map((n2) => ({ n1: 2, n2, wl: P.wavelength(2, n2) }));
    const R = P.rydbergFit(pts);
    add('由 4 条巴尔末线拟合的里德伯常数（m⁻¹）', R.toExponential(6), Math.abs(R / P.R_INF - 1) < 1e-9);
    const pts2 = [3, 4, 5].map((n2) => ({ n1: 2, n2, wl: P.wavelength(2, n2) * 1.002 }));
    const R2 = P.rydbergFit(pts2);
    add('波长偏大 0.2% 时拟合的 R 偏小约 0.2%', (R2 / P.R_INF).toFixed(5), Math.abs(R2 / P.R_INF - 1 / 1.002) < 1e-6);
  }

  // 8. 光子循环与探测器响应
  {
    const p = { ...base };
    const s = mk({});
    const n = run(s, p, 8);
    add('8 秒内探测到的光子数（周期 1.6 s）', String(n), n === 5);
    add('光子计数写入状态量', String(Math.round(s[P.S.NPH])), Math.round(s[P.S.NPH]) === 5);
    add('探测器读数收敛到理论值', (s[P.S.I] * 27).toFixed(4), Math.abs(s[P.S.I] / P.intensityAt(p, s[P.S.TH]) - 1) < 1e-3);
    add('望远镜角度跟随目标', (s[P.S.TH] / DEG).toFixed(3), Math.abs(s[P.S.TH] / DEG - 41) < 1e-3);
  }

  // 9. 长时间运行稳定
  {
    const p = { ...base, theta: 20 * DEG };
    const s = mk({ theta: 20 * DEG });
    run(s, p, 60);
    let ok = true;
    for (const v of s) if (!Number.isFinite(v)) ok = false;
    add('60 秒长时间运行无 NaN', ok, ok);
  }

  return out;
}
