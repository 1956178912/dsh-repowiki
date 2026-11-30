/**
 * 性能预算门禁：预算判定与合成测量的正确性守卫。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { PERF_BUDGET, measureBench, budgetBreaches } from '../scripts/verify-bench.mjs'

test('budgetBreaches：预算内返回空', () => {
  assert.deepEqual(budgetBreaches({ coldMs: 60, warmMs: 25, rssMiB: 90 }), [])
})

test('budgetBreaches：逐项超阈值即列出', () => {
  const breaches = budgetBreaches({ coldMs: 150, warmMs: 30, rssMiB: 90 })
  assert.equal(breaches.length, 1)
  assert.equal(breaches[0].name, 'cold')
  const all = budgetBreaches({ coldMs: 200, warmMs: 80, rssMiB: 200 })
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
