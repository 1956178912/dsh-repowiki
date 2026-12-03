/**
 * arch-baseline 的边缘分支（覆盖率批次）：violations 兜底聚合、
 * cycles 成员过滤、unresolved 去重、complexity 计数回退、
 * 防御性输入归一、截断标记与分值比较分支。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { architectureFactsSnapshot, compareArchitecture } from '../src/arch-baseline.js'

/** 最小可快照事实。 */
function facts(overrides = {}) {
  return {
    files: [{ path: 'src/a.ts', symbols: [{ name: 'a' }] }],
    edges: 5,
    layerReport: { pairs: [], total: 2 },
    cycles: [],
    unresolved: { details: [], total: 0 },
    duplicates: { total: 0 },
    complexity: { high: [], highTotal: 0, max: 20, burden: 0 },
    hubs: [],
    config: { duplicateMinLines: 6, complexityThreshold: 20 },
    ...overrides,
  }
}

test('快照：layerReport 无 pairs 时按 violations 聚合层对', () => {
  const snap = architectureFactsSnapshot(facts({
    layerReport: {
      total: 1,
      violations: [
        { fromLayer: 'ui', toLayer: 'core' },
        { fromLayer: 'ui', toLayer: 'core' },
        { fromLayer: 'ui', toLayer: 'db' },
        // 畸形条目跳过
        { fromLayer: null, toLayer: 'core' },
        { fromLayer: 'ui' },
        { fromLayer: 42, toLayer: 7 },
        null,
      ],
    },
  }))
  assert.deepEqual(snap.layerViolations, [
    { from: 'ui', to: 'core', count: 2 },
    { from: 'ui', to: 'db', count: 1 },
  ], '重复违规计数、畸形条目跳过')
})

test('快照：cycles 成员去重过滤非字符串/空名并丢弃不足 2 人的组', () => {
  const snap = architectureFactsSnapshot(facts({
    cycles: [
      { files: ['b.js', 'a.js', '', 123, 'b.js'], size: 5 },
      { files: ['x.js'], size: 1 },
      { files: [null, undefined, 'c.js', 'd.js'] },
    ],
  }))
  assert.deepEqual(snap.cycles, [['a.js', 'b.js'], ['c.js', 'd.js']],
    '去重排序后保留；单成员组丢弃；null/undefined 成员被过滤后仍按剩余合法成员判定')
})

test('快照：unresolved 明细去重并跳过缺字段的条目', () => {
  const snap = architectureFactsSnapshot(facts({
    unresolved: {
      details: [
        { path: 'a.js', specifier: './x' },
        { path: 'a.js', specifier: './x' },
        { path: 'b.js', specifier: './y' },
        { path: 'a.js' },
        { specifier: './z' },
        { path: 1, specifier: 2 },
        null,
      ],
      total: 3,
    },
  }))
  assert.deepEqual(snap.unresolvedImports, [
    { path: 'a.js', specifier: './x' },
    { path: 'b.js', specifier: './y' },
  ], '同 path+specifier 去重、畸形条目跳过')
})

test('快照：highTotal 非整数时回退 high 数组长度', () => {
  const withTotal = architectureFactsSnapshot(facts({
    complexity: { high: [{ name: 'a' }], highTotal: 5, max: 30, burden: 7 },
  }))
  assert.equal(withTotal.ceilings.highComplexity, 5)
  const fallback = architectureFactsSnapshot(facts({
    complexity: { high: [{}, {}, {}], highTotal: 2.5, max: 30, burden: 7 },
  }))
  assert.equal(fallback.ceilings.highComplexity, 3, 'highTotal 非整数 → high.length')
  const noTotal = architectureFactsSnapshot(facts({
    complexity: { high: [{}, {}], max: 30, burden: 7 },
  }))
  assert.equal(noTotal.ceilings.highComplexity, 2, '无 highTotal → high.length')
})

test('快照：防御性输入归一不抛错', () => {
  const snap = architectureFactsSnapshot({
    files: 'not-an-array',
    edges: 'five',
    layerReport: null,
    cycles: null,
    unresolved: 'nope',
    duplicates: null,
    complexity: undefined,
    hubs: 42,
    config: null,
  })
  assert.equal(snap.totals.files, 0)
  assert.equal(snap.totals.edges, 0)
  assert.equal(snap.totals.symbols, 0)
  assert.deepEqual(snap.cycles, [])
  assert.deepEqual(snap.layerViolations, [])
  assert.deepEqual(snap.unresolvedImports, [])
  assert.equal(snap.ceilings.duplicateBlocks, 0)
  assert.equal(snap.ceilings.highComplexity, 0)
  assert.equal(snap.ceilings.maxComplexity, 0)
  assert.equal(snap.ceilings.complexityBurden, 0)
  assert.equal(snap.config.duplicateMinLines, 0)
  assert.equal(snap.config.complexityThreshold, 0)
  // 完全空事实仍有合法分值（0 循环/0 重复/100 健康输入）
  assert.ok(snap.architectureScore >= 0 && snap.architectureScore <= 100)
})

test('快照：symbols 汇总跳过非数组字段', () => {
  const snap = architectureFactsSnapshot(facts({
    files: [
      { path: 'a.ts', symbols: [{}, {}, {}] },
      { path: 'b.ts', symbols: 'bad' },
      { path: 'c.ts' },
    ],
  }))
  assert.equal(snap.totals.symbols, 3)
})

test('快照：truncated 标记透传', () => {
  const snap = architectureFactsSnapshot(facts({ truncated: { cycles: true, unresolvedImports: true } }))
  assert.deepEqual(snap.truncated, { cycles: true, unresolvedImports: true })
  const clean = architectureFactsSnapshot(facts({ truncated: {} }))
  assert.deepEqual(clean.truncated, { cycles: false, unresolvedImports: false })
})

test('比较：分值下降是回归、上升是改善', () => {
  const base = { architectureScore: 80, layerViolations: [], cycles: [], unresolvedImports: [], ceilings: {} }
  const worse = compareArchitecture(base, { ...base, architectureScore: 70 })
  assert.ok(worse.regressions.some((r) => r.kind === 'score'), '分值下降计回归')
  const better = compareArchitecture(base, { ...base, architectureScore: 90 })
  assert.ok(better.improvements.some((r) => r.kind === 'score'), '分值上升计改善')
})

test('比较：非整数分值跳过该项检查', () => {
  const base = { architectureScore: 80, layerViolations: [], cycles: [], unresolvedImports: [], ceilings: {} }
  const result = compareArchitecture(base, { ...base, architectureScore: 'high' })
  assert.ok(!result.regressions.some((r) => r.kind === 'score'), '非整数分值不比较')
  const missing = compareArchitecture({}, base)
  assert.ok(!missing.regressions.some((r) => r.kind === 'score'), '缺分值不比较')
})
