/**
 * call-insights 的路径上限与中枢阈值（覆盖率批次）：
 * 超长环的代表路径省略、hub 调用方阈值与样本上限、环成员截断。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  analyzeCallGraph, callCyclesContaining,
  MAX_CALL_INSIGHT_PATH, MAX_CALL_INSIGHT_MEMBERS,
} from '../src/call-insights.js'

/** 构造一条 a1 → a2 → … → aN → a1 的环（N 个函数互相调用）。 */
function bigRing(size) {
  const calls = []
  for (let i = 1; i <= size; i += 1) {
    const from = i
    const to = i === size ? 1 : i + 1
    calls.push({ from: 'ring.ts', fromSymbol: `a${from}`, to: 'ring.ts', toSymbol: `a${to}`, line: i })
  }
  return calls
}

test('环：成员超过路径上限时代表路径省略但仍给成员', () => {
  const size = MAX_CALL_INSIGHT_PATH + 4
  const result = analyzeCallGraph(bigRing(size))
  assert.equal(result.cycleTotal, 1, '一个大环分量')
  const group = result.cycles[0]
  assert.equal(group.size, size)
  assert.deepEqual(group.path, [], '路径超上限时返回空数组（成员仍在）')
  assert.equal(group.membersTruncated, true, `成员截断到 ${MAX_CALL_INSIGHT_MEMBERS}`)
  assert.equal(group.members.length, MAX_CALL_INSIGHT_MEMBERS)
})

test('环：路径上限内的环给出有序代表路径', () => {
  // a → b → c → a：3 节点环，路径上限内
  const calls = [
    { from: 'x.ts', fromSymbol: 'a', to: 'x.ts', toSymbol: 'b', line: 1 },
    { from: 'x.ts', fromSymbol: 'b', to: 'x.ts', toSymbol: 'c', line: 2 },
    { from: 'x.ts', fromSymbol: 'c', to: 'x.ts', toSymbol: 'a', line: 3 },
  ]
  const result = analyzeCallGraph(calls)
  assert.equal(result.cycles[0].path.map((p) => p.symbol).join(','), 'a,b,c,a', '代表路径从起点回到起点')
})

test('hub：调用方不足 2 个不列，样本上限 3 且按名排序', () => {
  const calls = []
  // victim 有 4 个调用方（超样本上限）；single 只有 1 个调用方（不列）
  for (let i = 1; i <= 4; i += 1) {
    calls.push({ from: `c${i}.ts`, fromSymbol: `caller${i}`, to: 'v.ts', toSymbol: 'victim', line: i })
  }
  calls.push({ from: 'one.ts', fromSymbol: 'only', to: 'v.ts', toSymbol: 'single', line: 9 })
  const result = analyzeCallGraph(calls)
  assert.deepEqual(result.hubs.map((h) => h.symbol), ['victim'], '单调用方函数不列')
  assert.deepEqual(result.hubs[0].sampleCallers, ['c1.ts#caller1', 'c2.ts#caller2', 'c3.ts#caller3'], '样本上限 3 且排序')
  assert.equal(result.hubs[0].callers, 4)
})

test('callCyclesContaining：超长环含目标符号时成员齐备路径省略', () => {
  const size = MAX_CALL_INSIGHT_PATH + 2
  const calls = bigRing(size)
  const result = callCyclesContaining(calls, [{ path: 'ring.ts', name: 'a1' }])
  assert.equal(result.total, 1)
  assert.equal(result.groups[0].size, size)
  assert.deepEqual(result.groups[0].path, [])
})

test('callCyclesContaining：targets 非数组与畸形条目守卫', () => {
  assert.deepEqual(callCyclesContaining([], 'nope'), { groups: [], total: 0, truncated: false })
  assert.deepEqual(callCyclesContaining([], [null, { path: 'x.ts' }, { name: 'y' }, 42]), { groups: [], total: 0, truncated: false })
})
