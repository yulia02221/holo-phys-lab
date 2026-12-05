// ============================================================================
// 测试入口：node tests/run.mjs [id1,id2,...]
//   · 物理内核校验（tests/<id>.mjs 导出的 physicsTests()）
//   · 实验模块全生命周期冒烟测试（tests/harness.mjs）
// 不带参数时测试注册表中的全部实验 + 共享物理内核（em）
// ============================================================================
import { smoke } from './harness.mjs';

let ids = process.argv[2] ? process.argv[2].split(',').filter(Boolean) : null;
if (!ids) {
  const { EXPERIMENTS } = await import('../src/experiments/registry.js');
  ids = ['em', ...EXPERIMENTS.map((e) => e.id)];
}
let failed = 0;

for (const id of ids) {
  console.log(`\n── ${id} ─────────────────────────────`);
  try {
    const t = await import(`./${id}.mjs`);
    if (typeof t.physicsTests === 'function') {
      for (const r of t.physicsTests()) {
        const ok = !!r.pass;
        if (!ok) failed++;
        const v = typeof r.value === 'number' ? (Math.abs(r.value) < 1e-3 || Math.abs(r.value) >= 1e5 ? r.value.toExponential(3) : r.value.toPrecision(6)) : String(r.value);
        console.log(`  ${ok ? '✔' : '✘'} ${r.name}: ${v}`);
      }
    }
  } catch (e) {
    if (e.code !== 'ERR_MODULE_NOT_FOUND') {
      failed++;
      console.error(`  ✘ 物理测试异常: ${e.stack || e}`);
    } else console.log('  (无物理测试)');
  }
  try {
    const mod = await import(`../src/experiments/${id}/index.js`);
    const { exp } = smoke(mod.create, { seconds: 2 });
    console.log(`  ✔ 冒烟测试通过：${exp.presets.length} 预设 / ${exp.tasks.length} 任务 / ${exp.graphs.length} 图像 / ${exp.paramDefs.length} 参数 / 状态量 ${exp.state.length}`);
  } catch (e) {
    if (e.code === 'ERR_MODULE_NOT_FOUND' && !e.message.includes(`/experiments/${id}/`)) {
      console.log('  (共享内核，无实验模块)');
      continue;
    }
    failed++;
    console.error(`  ✘ 冒烟测试失败: ${e.stack || e}`);
  }
}

console.log(failed ? `\n共 ${failed} 项失败` : '\n全部通过');
process.exit(failed ? 1 : 0);
