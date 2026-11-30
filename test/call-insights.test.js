/**
 * 调用图洞察测试：调用中枢、互相调用环、递归函数与有界/确定性保证。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  analyzeCallGraph, callCyclesContaining,
  MAX_CALL_INSIGHT_HUBS, MAX_CALL_INSIGHT_CYCLES, MAX_CALL_INSIGHT_MEMBERS,
} from '../src/call-insights.js'

/** 构造一条调用边。 */
function call(from, fromSymbol, to, toSymbol, line = 1) {
  return { from, fromSymbol, to, toSymbol, line }
}

test('analyzeCallGraph：无调用边时返回零值且不报环', () => {
  const out = analyzeCallGraph([])
  assert.equal(out.functions, 0)
  assert.equal(out.callSites, 0)
  assert.deepEqual(out.hubs, [])
  assert.deepEqual(out.cycles, [])
  assert.equal(out.cycleTotal, 0)
  assert.equal(out.recursiveTotal, 0)
  assert.equal(out.hubsTruncated, false)
})

test('analyzeCallGraph：自递归单独统计，不并入环分组', () => {
  const calls = [call('a.js', 'rec', 'a.js', 'rec')]
  const out = analyzeCallGraph(calls)
  assert.deepEqual(out.recursive, [{ path: 'a.js', symbol: 'rec', callSites: 1 }])
  assert.equal(out.recursiveTotal, 1)
  assert.deepEqual(out.cycles, [], '自环不算互相调用环')
  assert.equal(out.cycleTotal, 0)
})

test('analyzeCallGraph：两函数互相调用构成一个环分组并给出代表回路', () => {
  const calls = [
    call('a.js', 'ping', 'b.js', 'pong'),
    call('b.js', 'pong', 'a.js', 'ping'),
  ]
  const out = analyzeCallGraph(calls)
  assert.equal(out.cycleTotal, 1)
  const group = out.cycles[0]
  assert.equal(group.size, 2)
  assert.deepEqual(group.members.map(m => m.symbol).sort(), ['ping', 'pong'])
  assert.equal(group.path.length, 3, '代表回路首尾同节点')
  assert.deepEqual(group.path[0], group.path[group.path.length - 1], '代表回路首尾同节点')
  assert.equal(group.membersTruncated, false)
})

test('analyzeCallGraph：跨 SCC 边不产生环，闭合分量后的指向不走栈分支', () => {
  // a↔b 是先访问并闭合的分量；c 是新 DFS 根，c→a 指向已闭合分量（a 已在
  // index 但不在栈上），c↔d 自成第二个分量。期望恰好两个环分组，
  // c→a 这条跨分量边不造出第三个环
  const calls = [
    call('a.js', 'a', 'a.js', 'b'),
    call('a.js', 'b', 'a.js', 'a'),
    call('a.js', 'c', 'a.js', 'a'),
    call('a.js', 'c', 'a.js', 'd'),
    call('a.js', 'd', 'a.js', 'c'),
  ]
  const out = analyzeCallGraph(calls)
  assert.equal(out.cycleTotal, 2, '两个独立 SCC，跨分量边不计入环')
  const symbols = out.cycles.map(g => g.members.map(m => m.symbol).sort())
  assert.ok(symbols.some(s => s.join() === 'a,b'), '第一个分量 a↔b')
  assert.ok(symbols.some(s => s.join() === 'c,d'), '第二个分量 c↔d')
  for (const group of out.cycles) {
    assert.deepEqual(group.path[0], group.path[group.path.length - 1], '代表回路首尾闭合')
  }
})

test('analyzeCallGraph：三节点环、自递归与普通边混合时只报真正的环', () => {
  const calls = [
    call('m.js', 'a', 'm.js', 'b'),
    call('m.js', 'b', 'n.js', 'c'),
    call('n.js', 'c', 'm.js', 'a'),
    call('m.js', 'a', 'm.js', 'a'),
    call('n.js', 'helper', 'm.js', 'a'),
  ]
  const out = analyzeCallGraph(calls)
  assert.equal(out.cycleTotal, 1)
  assert.equal(out.cycles[0].size, 3)
  assert.equal(out.recursiveTotal, 1, 'a 的自调用单独作为递归')
  assert.equal(out.functions, 4, 'a/b/c/helper 去重计数')
})

test('analyzeCallGraph：调用中枢按调用方函数数排序，只收多调用方目标', () => {
  const calls = [
    call('a.js', 'one', 'core.js', 'shared'),
    call('b.js', 'two', 'core.js', 'shared'),
    call('c.js', 'three', 'core.js', 'shared'),
    call('a.js', 'one', 'core.js', 'onceCalled'),
    call('a.js', 'one', 'core.js', 'shared', 2),
  ]
  const out = analyzeCallGraph(calls)
  assert.equal(out.hubs[0].symbol, 'shared')
  assert.equal(out.hubs[0].callers, 3, '同函数重复调用只算一个调用方')
  assert.equal(out.hubs[0].callSites, 4, '调用点计数如实累计')
  assert.deepEqual(out.hubs[0].sampleCallers, ['a.js#one', 'b.js#two', 'c.js#three'])
  assert.equal(out.hubs.length, 1, 'onceCalled 只有 1 个调用方，不入中枢')
})

test('analyzeCallGraph：模块顶层调用计入调用点但不作为环成员', () => {
  const calls = [call('entry.js', null, 'a.js', 'init'), call('entry.js', '', 'a.js', 'init', 2)]
  const out = analyzeCallGraph(calls)
  assert.equal(out.moduleCallSites, 2)
  assert.equal(out.callSites, 2)
  assert.deepEqual(out.cycles, [], '模块不是可被调用的符号')
  assert.deepEqual(out.hubs, [])
})

test('analyzeCallGraph：输出按规模/调用方数截断并标记 truncated', () => {
  const calls = []
  for (let i = 0; i < MAX_CALL_INSIGHT_CYCLES + 2; i += 1) {
    calls.push(call('x.js', `a${i}`, 'x.js', `b${i}`), call('x.js', `b${i}`, 'x.js', `a${i}`))
  }
  for (let i = 0; i < MAX_CALL_INSIGHT_HUBS + 2; i += 1) {
    for (let caller = 0; caller < 2; caller += 1) {
      calls.push(call(`c${caller}.js`, `f${caller}`, 'hub.js', `target${i}`))
    }
  }
  const out = analyzeCallGraph(calls)
  assert.equal(out.cycles.length, MAX_CALL_INSIGHT_CYCLES)
  assert.equal(out.cyclesTruncated, true)
  assert.equal(out.hubs.length, MAX_CALL_INSIGHT_HUBS)
  assert.equal(out.hubsTruncated, true)
})

test('analyzeCallGraph：大分量成员展示有界但规模精确', () => {
  const size = MAX_CALL_INSIGHT_MEMBERS + 2
  const calls = []
  for (let i = 0; i < size; i += 1) {
    calls.push(call('big.js', `s${i}`, 'big.js', `s${(i + 1) % size}`))
  }
  const out = analyzeCallGraph(calls)
  assert.equal(out.cycles[0].size, size)
  assert.equal(out.cycles[0].members.length, MAX_CALL_INSIGHT_MEMBERS)
  assert.equal(out.cycles[0].membersTruncated, true)
})

test('analyzeCallGraph：结果确定性（同样输入两次输出相同）', () => {
  const calls = [
    call('b.js', 'y', 'a.js', 'x'),
    call('a.js', 'x', 'b.js', 'y'),
    call('c.js', 'w', 'a.js', 'x'),
  ]
  assert.deepEqual(analyzeCallGraph(calls), analyzeCallGraph(calls))
})

test('callCyclesContaining：只返回包含变更符号的环', () => {
  const calls = [
    call('a.js', 'ping', 'b.js', 'pong'),
    call('b.js', 'pong', 'a.js', 'ping'),
    call('x.js', 'left', 'y.js', 'right'),
    call('y.js', 'right', 'x.js', 'left'),
    call('solo.js', 'lone', 'z.js', 'other'),
  ]
  const hit = callCyclesContaining(calls, [{ path: 'a.js', name: 'ping' }])
  assert.equal(hit.total, 1)
  assert.equal(hit.groups[0].size, 2)
  const miss = callCyclesContaining(calls, [{ path: 'solo.js', name: 'lone' }])
  assert.equal(miss.total, 0)
  const none = callCyclesContaining(calls, [])
  assert.deepEqual(none, { groups: [], total: 0, truncated: false })
})

test('callCyclesContaining：分组超过上限时标记 truncated', () => {
  const calls = []
  for (let i = 0; i < MAX_CALL_INSIGHT_CYCLES + 2; i += 1) {
    calls.push(call('x.js', `a${i}`, 'x.js', `b${i}`), call('x.js', `b${i}`, 'x.js', `a${i}`))
  }
  const targets = []
  for (let i = 0; i < MAX_CALL_INSIGHT_CYCLES + 2; i += 1) targets.push({ path: 'x.js', name: `a${i}` })
  const out = callCyclesContaining(calls, targets)
  assert.equal(out.total, MAX_CALL_INSIGHT_CYCLES + 2)
  assert.equal(out.groups.length, MAX_CALL_INSIGHT_CYCLES)
  assert.equal(out.truncated, true)
})
test('analyzeCallGraph：最短回路超过路径上限时只报成员，不拼超长回路', () => {
  // 12 个函数首尾相接成一个大环：最短回路就是 12 条边，超过 MAX_CALL_INSIGHT_PATH
  const names = ['n00', 'n01', 'n02', 'n03', 'n04', 'n05', 'n06', 'n07', 'n08', 'n09', 'n10', 'n11']
  const calls = names.map((name, i) => call('big.js', name, 'big.js', names[(i + 1) % names.length]))
  const out = analyzeCallGraph(calls)
  assert.equal(out.cycleTotal, 1, '首尾相接的 12 个函数是一个环')
  const group = out.cycles[0]
  assert.equal(group.size, 12, '规模精确')
  assert.deepEqual(group.path, [], '超长回路不给路径，避免输出读不完的链路')
  assert.equal(group.members.length, MAX_CALL_INSIGHT_MEMBERS)
  assert.equal(group.membersTruncated, true)
})
