/**
 * 调用图洞察的守卫/排序/入参边缘：非数组与畸形调用行、上限覆盖、
 * 自递归与环共存、同规模/同路径的排序兜底、callCyclesContaining 的
 * 畸形目标与显式上限。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  analyzeCallGraph, callCyclesContaining, MAX_CALL_INSIGHT_HUBS,
} from '../src/call-insights.js'

/** 构造一条调用边。 */
function call(from, fromSymbol, to, toSymbol, line = 1) {
  return { from, fromSymbol, to, toSymbol, line }
}

test('analyzeCallGraph：非数组与畸形调用行一律跳过', () => {
  const out = analyzeCallGraph(/** @type {any} */ (null))
  assert.equal(out.functions, 0)
  assert.equal(out.callSites, 0)

  const junk = analyzeCallGraph([
    null,
    { from: 'a.js' },
    { from: 'a.js', fromSymbol: 'f', to: 'b.js' },
    { from: 'a.js', fromSymbol: 'f', to: 'b.js', toSymbol: '' },
    'not-a-row',
  ])
  assert.equal(junk.functions, 0, '没有任何行同时具备 from/fromSymbol/to/toSymbol')

  const one = analyzeCallGraph([
    { from: 'a.js', fromSymbol: 'f', to: 'b.js', toSymbol: 'real' },
  ])
  assert.equal(one.functions, 2)
  assert.equal(one.callSites, 1)
})

test('analyzeCallGraph：显式上限生效，非法上限回退默认', () => {
  const calls = []
  for (const s of ['p1', 'p2']) {
    calls.push(call('a.js', s, 'b.js', `to_${s}`), call('b.js', `to_${s}`, 'a.js', s))
  }
  for (const t of ['t1', 't2']) {
    calls.push(call('c1.js', 'f', 'hub.js', t), call('c2.js', 'g', 'hub.js', t))
  }

  const capped = analyzeCallGraph(calls, { hubs: 1, cycles: 1 })
  assert.equal(capped.hubs.length, 1)
  assert.equal(capped.hubsTruncated, true)
  assert.equal(capped.cycles.length, 1)
  assert.equal(capped.cyclesTruncated, true)

  // 非正整数/非整数上限视为未提供，回退模块默认（5）
  const invalid = analyzeCallGraph(calls, { hubs: 0, cycles: -1 })
  assert.equal(invalid.hubs.length, 2, '2 个 hub 未超过默认上限 5')
  assert.equal(invalid.hubsTruncated, false)
  assert.equal(invalid.cycles.length, 2)
})

test('analyzeCallGraph：自递归节点同时落在二成员环里仍分别披露', () => {
  // a.js#self 自调用，又与 b.js#other 互调：环分量的字典序最小成员自带自环
  const calls = [
    call('a.js', 'self', 'a.js', 'self'),
    call('a.js', 'self', 'b.js', 'other'),
    call('b.js', 'other', 'a.js', 'self'),
  ]
  const out = analyzeCallGraph(calls)
  assert.equal(out.cycleTotal, 1)
  assert.equal(out.cycles[0].size, 2)
  assert.ok(out.cycles[0].path.length > 0, '二成员环给出可读回路')
  assert.ok(out.recursive.some(item => item.path === 'a.js' && item.symbol === 'self'))
})

test('analyzeCallGraph：同规模环与同调用方数 hub 按路径再按符号排序', () => {
  const calls = []
  // 两个不相交的二成员环，members[0] 同路径不同符号
  for (const s of ['p1', 'p2']) {
    calls.push(call('a.js', s, 'b.js', `to_${s}`), call('b.js', `to_${s}`, 'a.js', s))
  }
  // 同文件两个 hub，调用方数相同
  for (const t of ['t1', 't2']) {
    calls.push(call('c1.js', 'f', 'hub.js', t), call('c2.js', 'g', 'hub.js', t))
  }
  const out = analyzeCallGraph(calls)
  assert.equal(out.cycles.length, 2)
  assert.equal(out.cycles[0].members[0].symbol, 'p1', '同规模同路径兜底符号字典序')
  assert.equal(out.cycles[1].members[0].symbol, 'p2')
  assert.equal(out.hubs.length, 2)
  assert.equal(out.hubs[0].symbol, 't1', '同调用方数同路径兜底符号字典序')
  assert.equal(out.hubs[1].symbol, 't2')
})

test('analyzeCallGraph：同文件多个自递归函数的排序兜底', () => {
  const calls = [
    call('r.js', 'beta', 'r.js', 'beta'),
    call('r.js', 'alpha', 'r.js', 'alpha'),
  ]
  const out = analyzeCallGraph(calls)
  assert.deepEqual(out.recursive.map(item => item.symbol), ['alpha', 'beta'])
})

test('callCyclesContaining：畸形目标守卫与显式分组上限', () => {
  const calls = [
    call('a.js', 'ping', 'b.js', 'pong'),
    call('b.js', 'pong', 'a.js', 'ping'),
  ]

  const nonArray = callCyclesContaining(calls, /** @type {any} */ (null))
  assert.deepEqual(nonArray, { groups: [], total: 0, truncated: false })

  const junk = callCyclesContaining(calls, /** @type {any} */ ([null, { path: 'a.js' }, { name: 'ping' }, 'str']))
  assert.equal(junk.total, 0, '没有一条目标同时具备 path 与 name')

  const mixed = callCyclesContaining(calls, /** @type {any} */ ([null, { path: 'a.js', name: 'ping' }]))
  assert.equal(mixed.total, 1, '畸形条目不影响有效目标的匹配')

  const capped = callCyclesContaining(calls, [{ path: 'a.js', name: 'ping' }], 0)
  assert.equal(capped.total, 1)
  assert.equal(capped.groups.length, 0, 'limit 0 抬到 1 后仅取首组')
})
