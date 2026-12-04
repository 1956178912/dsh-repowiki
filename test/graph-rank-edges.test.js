/**
 * graph-rank 的边缘分支：参数回退矩阵、上限钳制、dangling 均分与
 * 邻接去重（rankOptions 未导出，经 computeFileRank 的行为断言）。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { computeFileRank, MAX_CORE_FILES } from '../src/graph-rank.js'

/** 生成 n 节点的链式图：0 → 1 → … → n-1。 */
function chain(n) {
  const edges = []
  for (let i = 0; i < n - 1; i += 1) edges.push({ from: `f${i}`, to: `f${i + 1}` })
  return edges
}

test('参数回退：非数字 damping/epsilon 与非整数 maxIterations 与默认结果一致', () => {
  const edges = chain(6)
  const base = computeFileRank(edges)
  const degraded = computeFileRank(edges, {
    damping: 'high', epsilon: NaN, maxIterations: 1.5,
  })
  assert.deepEqual(degraded, base, '非法参数全部回退默认')
  // damping 走到钳制路径而非回退（0.99 上限）时结果应不同
  const clamped = computeFileRank(edges, { damping: 5 })
  assert.notDeepEqual(clamped, base)
})

test('参数回退：limit 非正整数回退到 MAX_CORE_FILES', () => {
  const edges = chain(4)
  assert.deepEqual(computeFileRank(edges, { limit: 0 }), computeFileRank(edges))
  assert.deepEqual(computeFileRank(edges, { limit: -2 }), computeFileRank(edges))
  assert.deepEqual(computeFileRank(edges, { limit: 2.5 }), computeFileRank(edges))
  assert.equal(computeFileRank(edges, { limit: 2 }).entries.length, 2)
  assert.equal(MAX_CORE_FILES, 10)
})

test('limit 上限钳制：超过 MAX_CORE_FILES*10 按上限截断', () => {
  const edges = chain(120)
  const capped = computeFileRank(edges, { limit: 500 })
  assert.equal(capped.entries.length, 100, 'limit 钳到 MAX_CORE_FILES*10')
  assert.equal(capped.nodes, 120)
  const exact = computeFileRank(edges, { limit: 100 })
  assert.equal(exact.entries.length, 100)
})

test('maxIterations 上限 1000：不收敛大图迭代被钳制', () => {
  // damping 接近 1 + 长链：谱半径接近 1，传播极慢（200 节点需 >1000 轮）
  const edges = chain(200)
  const huge = computeFileRank(edges, { damping: 0.99, maxIterations: 5000, epsilon: 1e-12 })
  assert.equal(huge.iterations, 1000, '迭代上限钳到 1000')
  assert.equal(huge.converged, false)
  // 有效的小 maxIterations 照常生效
  const small = computeFileRank(edges, { maxIterations: 7 })
  assert.equal(small.iterations, 7)
  assert.equal(small.converged, false)
})

test('dangling 均分：全无边节点立即收敛且分数全等', () => {
  const isolated = computeFileRank([], { files: ['x', 'y', 'z'] })
  assert.equal(isolated.nodes, 3)
  assert.equal(isolated.iterations, 1, '首轮 delta=0 即收敛')
  assert.equal(isolated.converged, true)
  const [first, second, third] = isolated.entries
  assert.equal(first.score, second.score)
  assert.equal(second.score, third.score)
})

test('有效 epsilon 加快收敛：大 epsilon 一轮内停止', () => {
  const edges = chain(5)
  const loose = computeFileRank(edges, { epsilon: 0.5 })
  assert.equal(loose.iterations, 1, 'delta 首轮即小于宽松 epsilon')
  assert.equal(loose.converged, true)
  const strict = computeFileRank(edges, { epsilon: 1e-12, maxIterations: 3 })
  assert.equal(strict.converged, false)
})

test('邻接去重：同一 from 多 to 精确计数，重复边不重复入度', () => {
  const result = computeFileRank([
    { from: 'a', to: 'b' },
    { from: 'a', to: 'b' },
    { from: 'a', to: 'c' },
  ])
  assert.equal(result.nodes, 3)
  const byPath = Object.fromEntries(result.entries.map(e => [e.path, e]))
  assert.equal(byPath.a.outDegree, 2)
  assert.equal(byPath.b.inDegree, 1)
  assert.equal(byPath.c.inDegree, 1)
})

test('files 无效条目与空数组等价', () => {
  const edges = chain(3)
  assert.deepEqual(
    computeFileRank(edges, { files: ['', 42, null, {}, 0] }),
    computeFileRank(edges),
  )
})
