/**
 * health 的罚分上限、互斥待办链与排序决胜（覆盖率批次）：
 * citation/hub/layer/duplicate/complexity/warnings/skipped 各档上限、
 * wikiIssues 互斥链、gaps 排序与 5 条截断、畸形输入归一。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { assessHealth, healthGrade, documentationCoverage } from '../src/health.js'

test('documentationCoverage：畸形文件跳过、module 缺省与 gaps 排序决胜', () => {
  const files = [
    { path: 'src/zeta.ts', module: 'm2' },
    { path: 'src/alpha.ts', module: 'm2' },
    { path: 'src/beta.ts', module: 'm1' },
    { path: 'src/gamma.ts', module: 'm1' },
    null,
    { path: 42 },
    'str',
  ]
  const result = documentationCoverage(files, new Map())
  assert.equal(result.eligible, 4, '畸形条目跳过')
  assert.deepEqual(result.gaps.map((g) => g.module), ['m1', 'm2'], '同缺失数 2 按模块字典序')
  const noModule = documentationCoverage([{ path: 'a.ts' }], new Map())
  assert.equal(noModule.gaps[0].module, '.', 'module 缺省归为 "."')
})

test('documentationCoverage：gaps 最多 5 条按缺失数降序', () => {
  const files = []
  for (let i = 0; i < 7; i += 1) {
    for (let j = 0; j <= i; j += 1) files.push({ path: `m${i}/f${j}.ts`, module: `m${i}` })
  }
  const result = documentationCoverage(files, new Map())
  assert.equal(result.gaps.length, 5, '截断到 5 条')
  assert.deepEqual(result.gaps.map((g) => g.eligible - g.documented), [7, 6, 5, 4, 3], '缺失数降序')
})

test('documentationCoverage：卡片 digest 决定 fresh/stale', () => {
  const files = [{ path: 'a.ts', digest: 'd1' }, { path: 'b.ts', digest: 'd2' }]
  const cards = new Map([
    ['a.ts', { meta: { sourceDigest: 'd1' } }],
    ['b.ts', { meta: { sourceDigest: 'old' } }],
  ])
  const result = documentationCoverage(files, cards)
  assert.equal(result.fresh, 1)
  assert.equal(result.stale, 1)
  assert.equal(result.percent, 100)
  const cardNoMeta = documentationCoverage([{ path: 'c.ts', digest: 'd3' }], new Map([['c.ts', {}]]))
  assert.equal(cardNoMeta.stale, 1, '无 meta 的卡片计陈旧')
})

test('citationCounts：非整数与零/负计数按 0 归一', () => {
  const result = assessHealth({
    coverage: { eligible: 1, documented: 1, fresh: 1, stale: 0, percent: 100 },
    wiki: { count: 1, stale: 0, orphaned: 0 },
    citations: { broken: 2.5, outOfRange: 0, drift: -3, untracked: 'x', unchecked: null },
  })
  assert.ok(result.issues.length === 0, '非法计数不产生待办（untracked 非整数被归一）')
})

test('罚分上限：citation 缺失超 4 条与越界/漂移超 4 条封顶', () => {
  const capped = assessHealth({
    coverage: { eligible: 0, documented: 0, fresh: 0, stale: 0, percent: 100 },
    wiki: { count: 10, stale: 0, orphaned: 0 },
    citations: { broken: 9, outOfRange: 9, drift: 9 },
  })
  const wiki = capped.components.find((c) => c.key === 'wiki')
  // 缺失封顶 40、越界与漂移各封顶 20，共 80；不再随 9 条增长
  assert.ok(wiki.score >= 20, '罚分封顶后 Wiki 分量 ≥ 20')
  assert.equal(wiki.score, 20)
})

test('hubPenalty 三档：0 / ≥5 扣 8 / ≥10 扣 15', () => {
  const base = (hubs) => assessHealth({
    coverage: { eligible: 0, documented: 0, fresh: 0, stale: 0, percent: 100 },
    wiki: { count: 0, stale: 0, orphaned: 0 },
    hubs,
  })
  const scores = (hubs) => base(hubs).components.find((c) => c.key === 'architecture').score
  assert.equal(scores([{ dependents: 3 }]), 100, 'fan-in < 5 不扣')
  assert.equal(scores([{ dependents: 7 }]), 92, 'fan-in ≥ 5 扣 8')
  assert.equal(scores([{ dependents: 12 }]), 85, 'fan-in ≥ 10 扣 15')
})

test('架构罚分上限：层违规 30、重复块 20、高复杂度 20、环 60', () => {
  const result = assessHealth({
    coverage: { eligible: 0, documented: 0, fresh: 0, stale: 0, percent: 100 },
    wiki: { count: 0, stale: 0, orphaned: 0 },
    cycles: Array.from({ length: 9 }, () => ({ files: ['a', 'b'], size: 2 })),
    layers: { total: 20 },
    duplicates: { total: 50 },
    complexity: { high: 99 },
  })
  const arch = result.components.find((c) => c.key === 'architecture')
  assert.ok(arch.score >= 0, '各档封顶后不穿底')
  assert.ok(arch.score <= 10, '环 60 + 层 30 封顶后架构分量极低')
})

test('wikiIssues 互斥链：无页面/缺页/写失败/陈旧取首个命中', () => {
  const base = (wiki) => assessHealth({
    coverage: { eligible: 0, documented: 0, fresh: 0, stale: 0, percent: 100 },
    wiki,
  })
  assert.ok(base({ count: 0 }).issues.some((i) => i.includes('no wiki pages')), '无页面优先')
  assert.ok(base({ count: 2, missing: 1 }).issues.some((i) => i.includes('listed in the manifest but missing')), '缺页次之')
  assert.ok(base({ count: 2, failed: 1 }).issues.some((i) => i.includes('failed to write')), '无缺页时写失败')
  assert.ok(base({ count: 2, stale: 1 }).issues.some((i) => i.includes('are stale')), '无缺页/失败时陈旧')
})

test('待办最多取前 4 条', () => {
  const result = assessHealth({
    coverage: { eligible: 5, documented: 0, fresh: 0, stale: 0, percent: 0 },
    wiki: { count: 0, stale: 0, orphaned: 0 },
    cycles: [{ files: ['a', 'b'], size: 2 }],
    layers: { total: 1 },
    duplicates: { total: 1 },
    complexity: { high: 1 },
    warnings: ['w1', 'w2'],
    skipped: 1,
  })
  assert.equal(result.issues.length, 4)
})

test('healthGrade：低于最低档返回 D', () => {
  assert.equal(healthGrade(-5), 'D')
  assert.equal(healthGrade(0), 'D')
})

test('docsScore：eligible 为 0 时分量满分', () => {
  const result = assessHealth({
    coverage: { eligible: 0, documented: 0, fresh: 0, stale: 0, percent: 0 },
    wiki: { count: 0, stale: 0, orphaned: 0 },
  })
  const docs = result.components.find((c) => c.key === 'documentation')
  assert.equal(docs.score, 100, '无资格文件时文档分量满分（percent 0 不采信）')
})
