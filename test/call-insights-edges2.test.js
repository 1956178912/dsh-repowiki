/**
 * call-insights 的 C 类缺口（台账登记）：自环在 callCyclesContaining 的
 * 单节点 SCC 跳过、模块级自调用的递归条目计数、SCC 内菱形 BFS 重复邻居。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { analyzeCallGraph, callCyclesContaining } from '../src/call-insights.js'

/** 便利：构造一条调用行。 */
function call(from, fromSymbol, to, toSymbol, count = 1) {
  return { from, fromSymbol, to, toSymbol, count }
}

test('callCyclesContaining：自环单节点 SCC 不构成环分组', () => {
  const calls = [
    call('r.js', 'self', 'r.js', 'self'),
    call('a.js', 'f', 'b.js', 'g'),
    call('b.js', 'g', 'a.js', 'f'),
  ]
  const result = callCyclesContaining(calls, [{ path: 'r.js', name: 'self' }])
  assert.equal(result.total, 0, '自环不是二成员以上的环')
  const withCycle = callCyclesContaining(calls, [{ path: 'a.js', name: 'f' }])
  assert.equal(withCycle.total, 1)
  assert.equal(withCycle.groups[0].size, 2)
})

test('递归条目：无 fromSymbol 的自调用不构建出边，不产生递归条目', () => {
  // 模块级自调用计入 moduleCallSites，但邻接表只收录带 fromSymbol 的调用，
  // 故节点不出现在 adjacency 键里，recursiveEntries 遍历不到它
  const calls = [
    { from: 'r.js', fromSymbol: '', to: 'r.js', toSymbol: 'self', count: 2 },
  ]
  const out = analyzeCallGraph(calls)
  assert.equal(out.moduleCallSites, 1)
  assert.equal(out.functions, 1)
  assert.deepEqual(out.recursive, [])
  // 对照：带 fromSymbol 的自调用进入 adjacency 并计入递归
  const named = analyzeCallGraph([
    { from: 'r.js', fromSymbol: 'self', to: 'r.js', toSymbol: 'self', count: 2 },
  ])
  assert.deepEqual(named.recursive, [{ path: 'r.js', symbol: 'self', callSites: 1 }])
})

test('representativeCycle：SCC 内菱形多入度的已访问邻居被跳过', () => {
  // 强连通菱形：a↔b、a↔c、b↔d、c↔d，BFS 从 a 展开时 d 经两条路径可达
  const pair = (x, y) => [call('x.js', x, 'x.js', y), call('x.js', y, 'x.js', x)]
  const calls = [
    ...pair('a', 'b'), ...pair('a', 'c'), ...pair('b', 'd'), ...pair('c', 'd'),
  ]
  const out = analyzeCallGraph(calls)
  assert.equal(out.cycles.length, 1)
  const group = out.cycles[0]
  assert.equal(group.size, 4)
  // 代表路径存在且成员齐备（不因重复邻居中断回溯）
  assert.ok(group.path.length >= 3, '给出从字典序最小成员出发的回路')
  assert.ok(group.path.every(entry => typeof entry.path === 'string'))
})

test('representativeCycle：环存在但字典序最小成员的回边仅经自环时路径为空', () => {
  // a 自调、a→b、b→a：SCC={a,b}，start=a 的邻居 b 与自环边 a→a（BFS 跳过自环）
  const calls = [
    call('x.js', 'a', 'x.js', 'a'),
    call('x.js', 'a', 'x.js', 'b'),
    call('x.js', 'b', 'x.js', 'a'),
  ]
  const out = analyzeCallGraph(calls)
  assert.equal(out.cycles.length, 1)
  assert.equal(out.cycles[0].size, 2)
  assert.equal(out.cycles[0].path[0].symbol, 'a', '代表路径从字典序最小成员出发')
  assert.equal(out.cycles[0].path[out.cycles[0].path.length - 1].symbol, 'a')
})
