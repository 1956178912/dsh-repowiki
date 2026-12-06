/**
 * 性能预算门禁：预算判定与合成测量的正确性守卫。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { PERF_BUDGET, measureBench, budgetBreaches, main } from '../scripts/verify-bench.mjs'
test('budgetBreaches：预算内返回空', () => {
  assert.deepEqual(budgetBreaches({ coldMs: 60, warmMs: 25, rssMiB: 90 }), [])
})

test('budgetBreaches：逐项超阈值即列出', () => {
  // 显式预算，避免用例随默认校准值变化而失效（默认值按机器校准滚动）
  const budget = { coldMs: 120, warmMs: 60, rssMiB: 140 }
  const breaches = budgetBreaches({ coldMs: 150, warmMs: 30, rssMiB: 90 }, budget)
  assert.equal(breaches.length, 1)
  assert.equal(breaches[0].name, 'cold')
  const all = budgetBreaches({ coldMs: 200, warmMs: 80, rssMiB: 200 }, budget)
  assert.equal(all.length, 3, '三项全超时全部列出')
  for (const breach of all) {
    assert.ok(breach.value > breach.budget, '只列超阈值的项')
    assert.ok(breach.unit === 'ms' || breach.unit === 'MiB')
  }
})

test('budgetBreaches：自定义预算生效', () => {
  const tight = budgetBreaches({ coldMs: 60, warmMs: 25, rssMiB: 90 },
    { coldMs: 50, warmMs: 20, rssMiB: 80 })
  assert.equal(tight.length, 3, '更紧预算下全部超限')
})

test('budgetBreaches：预算导出是冻结且合理的', () => {
  assert.ok(Object.isFrozen(PERF_BUDGET))
  for (const key of ['coldMs', 'warmMs', 'rssMiB']) {
    assert.ok(Number.isInteger(PERF_BUDGET[key]), `${key} 是整数阈值`)
    assert.ok(PERF_BUDGET[key] > 0)
  }
})

test('measureBench：小规模合成仓库增量调用图一致', async () => {
  const result = await measureBench(40, 4)
  assert.equal(result.files, 40)
  assert.equal(result.warmCalls, result.calls, '增量重建的调用图与全量一致')
  assert.ok(result.coldMs >= 0 && result.warmMs >= 0 && result.rssMiB > 0)
})

test('main：小规模跑通且输出 PASS', async () => {
  const logs = []
  const errors = []
  const origLog = console.log, origErr = console.error
  console.log = (...args) => logs.push(args.join(' '))
  console.error = (...args) => errors.push(args.join(' '))
  try {
    // 注入宽松预算：本用例只验证 PASS 通路与输出格式。用默认预算时，
    // 全量测试并发会把 30 个文件的索引拖过阈值，main 直接 process.exit(1)
    // 杀掉整个测试文件（表现为文件级失败、无子用例明细）。
    await main(30, 4, { coldMs: 600000, warmMs: 600000, rssMiB: 600000 })
  } finally {
    console.log = origLog
    console.error = origErr
  }
  assert.deepEqual(errors, [], '无错误输出')
  assert.ok(logs.some(line => line.includes('Result: PASS')), '主流程以 PASS 收尾')
  assert.ok(logs.some(line => line.includes('30 synthetic files')), '输出携带规模')
})

test('main：超预算时逐项报错并以退出码 1 拦截', async () => {
  const logs = []
  const errors = []
  const exits = []
  const origLog = console.log, origErr = console.error, origExit = process.exit
  console.log = (...args) => logs.push(args.join(' '))
  console.error = (...args) => errors.push(args.join(' '))
  // process.exit 在 node:test 里抛异常即可中断 main，同时记录退出码
  process.exit = (code) => { exits.push(code); throw new Error('exit-stub') }
  try {
    await assert.rejects(() => main(30, 4, { coldMs: 1, warmMs: 1, rssMiB: 1 }), /exit-stub/)
  } finally {
    console.log = origLog
    console.error = origErr
    process.exit = origExit
  }
  assert.deepEqual(exits, [1], '超预算以退出码 1 拦截')
  assert.ok(errors.some(e => e.includes('exceeds cold budget')), '逐项列出超阈值的预算')
  assert.ok(errors.some(e => e.includes('performance regression')), '失败摘要明确')
})

test('bench.mjs main：小规模对照段全部跑通', async () => {
  const { main } = await import('../scripts/bench.mjs')
  const logs = []
  const origLog = console.log
  console.log = (...args) => logs.push(args.join(' '))
  try {
    await main(40, 4)
  } finally {
    console.log = origLog
  }
  assert.ok(logs.some(line => line.includes('40 |')), '合成仓库表格输出')
  assert.ok(logs.some(line => line.includes('with barrel resolution')), '对照段执行')
})
