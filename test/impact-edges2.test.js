/**
 * impact 纯函数的计分上限与分支补缺（覆盖率批次）：
 * assessRisk 各档封顶与等级边界、recommendationsFor 五条建议分支、
 * classifyImpactConfinement 四态、affectedDocs 归一、computeImpact 钳制。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  assessRisk, recommendationsFor, classifyImpactConfinement, affectedDocs,
  computeImpact,
} from '../src/impact.js'

test('assessRisk：各计分因子的封顶', () => {
  const capped = assessRisk({ direct: 99, total: 99, cycles: 9, callCycle: 9, callSites: 99, callBlast: 99, hubs: [{ path: 'h', dependents: 99 }] })
  // 直接 40 + 调用点 15 + 传递 20 + 环 30 + 函数环 20 + 爆炸 20 + fan-in 10 = 155 → 钳 100
  assert.equal(capped.score, 100, '总分钳到 100')
  assert.equal(capped.level, 'critical')
  assert.ok(capped.factors.length >= 6, '所有触发因子显式列出')

  const directCapped = assessRisk({ direct: 20, total: 20 })
  assert.ok(directCapped.factors[0].includes('(+40)'), '直接依赖封顶 40')
  const sitesCapped = assessRisk({ callSites: 40 })
  assert.ok(sitesCapped.factors[0].includes('(+15)'), '调用点封顶 15')
  const transCapped = assessRisk({ direct: 1, total: 100 })
  assert.ok(transCapped.factors.some((f) => f.includes('(+20)'), ), '传递依赖封顶 20')
  const cycleCapped = assessRisk({ cycles: 4 })
  assert.ok(cycleCapped.factors[0].includes('(+30)'), '循环组封顶 30（3 组即满）')
  const callCycleCapped = assessRisk({ callCycle: 3 })
  assert.ok(callCycleCapped.factors[0].includes('(+20)'), '函数级环封顶 20（2 组即满）')
})

test('assessRisk：阈值与不触发边界', () => {
  const noBlast = assessRisk({ callBlast: 4 })
  assert.equal(noBlast.score, 0, '爆炸半径未达阈值不计分')
  const blastAt = assessRisk({ callBlast: 5 })
  assert.ok(blastAt.factors.some((f) => f.includes('(+5)')), '达到阈值按调用方数计分')
  const hub4 = assessRisk({ hubs: [{ path: 'h', dependents: 4 }] })
  assert.equal(hub4.score, 0, 'fan-in < 5 不计分')
  const hub5 = assessRisk({ hubs: [{ path: 'h', dependents: 5 }] })
  assert.ok(hub5.factors.some((f) => f.includes('(+5)')), 'fan-in ≥5 计 5')
  const hub10 = assessRisk({ hubs: [{ path: 'h', dependents: 10 }] })
  assert.ok(hub10.factors.some((f) => f.includes('(+10)')), 'fan-in ≥10 计 10')
  const hub99 = assessRisk({ hubs: [{ path: 'h', dependents: 99 }] })
  assert.ok(hub99.factors.some((f) => f.includes('(+10)')), 'fan-in 超阈值仍计 10')
})

test('assessRisk：测试收拢减分与等级边界', () => {
  const relieved = assessRisk({ direct: 2, total: 2, confinement: 'tests' })
  assert.ok(relieved.factors.some((f) => f.includes('(-10)')), '测试收拢减 10')
  const noReliefWithoutTotal = assessRisk({ direct: 1, total: 0, confinement: 'tests' })
  assert.ok(!noReliefWithoutTotal.factors.some((f) => f.includes('test file')), 'total 为 0 不减分')
  assert.equal(assessRisk({ direct: 10, cycles: 2 }).level, 'critical', '40+30=70 为 critical')
  assert.equal(assessRisk({ direct: 10, cycles: 1 }).level, 'high', '40+15=55 为 high')
  assert.equal(assessRisk({ direct: 10, total: 10 }).level, 'high', '直接依赖分 40 为 high')
  assert.equal(assessRisk({ direct: 9, total: 12 }).level, 'moderate', '36+3=39 为 moderate（临界 high）')
  assert.equal(assessRisk({ direct: 4, total: 4 }).level, 'moderate', '16 为 moderate')
  assert.equal(assessRisk({ direct: 1, total: 1 }).level, 'low', '4 为 low')
})

test('recommendationsFor：五条建议与截断', () => {
  const many = recommendationsFor({
    impact: { direct: 3, total: 5 },
    cycles: { cycles: [{ sample: ['a.ts', 'b.ts', 'c.ts'] }] },
    hubs: [{ path: 'hub.ts', dependents: 7 }],
    docs: { cards: [{ path: 'c.md' }], wiki: [] },
    tests: Array.from({ length: 7 }, (_, i) => ({ path: `t${i}.test.ts`, depth: 1 })),
  })
  assert.ok(many.length <= 4, '最多 4 条')
  assert.ok(many[0].includes('7 affected test file(s)'), '测试建议')
  assert.ok(many[0].includes('…'), '测试超 5 条带省略')
  assert.ok(many.some((r) => r.includes('Break the import cycle')), '环建议')
  assert.ok(many.some((r) => r.includes('(a.ts → b.ts → c.ts)')), '环附代表路径')
  assert.ok(many.some((r) => r.includes('3 direct dependent(s)')), '直接依赖建议')
  assert.ok(many.some((r) => r.includes('Review all callers of hub.ts')), 'fan-in 建议')

  const docsOnly = recommendationsFor({
    impact: { direct: 0, total: 0 },
    cycles: { cycles: [] },
    hubs: [],
    docs: { cards: [], wiki: [{ path: 'w.md' }] },
  })
  assert.ok(docsOnly[0].includes('refresh knowledge'), '文档建议（wiki 非空）')

  const empty = recommendationsFor({
    impact: { direct: 0, total: 0 },
    cycles: { cycles: [] },
    hubs: [],
    docs: { cards: [], wiki: [] },
  })
  assert.deepEqual(empty, ['No indexed file imports the change; run the file\'s own tests and add dependents if this is an entry point.'], '空事实给兜底建议')

  const shortCycle = recommendationsFor({
    impact: { direct: 1, total: 1 },
    cycles: { cycles: [{ sample: ['a.ts'] }] },
    hubs: [], docs: { cards: [], wiki: [] },
  })
  assert.ok(shortCycle.some((r) => r.includes('Break the import cycle touching the change before editing.')), '短 sample 不附路径')
})

test('classifyImpactConfinement：四态与去重/畸形守卫', () => {
  assert.deepEqual(classifyImpactConfinement([]), { state: 'none', testFiles: 0, total: 0 })
  assert.deepEqual(classifyImpactConfinement('nope'), { state: 'none', testFiles: 0, total: 0 })
  assert.equal(classifyImpactConfinement(['a.test.ts', 'b.test.ts']).state, 'tests')
  assert.equal(classifyImpactConfinement(['src/a.ts', 'src/b.ts']).state, 'production')
  assert.equal(classifyImpactConfinement(['a.test.ts', 'src/a.ts', 'a.test.ts']).state, 'mixed', '重复路径去重')
  assert.equal(classifyImpactConfinement(['a.test.ts', 'src/a.ts']).testFiles, 1)
  assert.equal(classifyImpactConfinement([{ path: 'a.test.ts' }, { path: 42 }, null, '']).total, 1, '对象/畸形/空路径归一')
})

test('affectedDocs：卡片归一、陈旧判定与 wiki 截断', () => {
  const cardsMap = new Map([
    ['a.ts', { meta: { title: 'A Card', sourceDigest: 'd1' } }],
    ['b.ts', { meta: {} }],
  ])
  const digests = new Map([['a.ts', 'd1'], ['b.ts', 'changed']])
  const docs = affectedDocs({ changed: ['a.ts', 'b.ts', 'unindexed.ts'], cardsMap, digests })
  assert.deepEqual(docs.cards, [
    { path: 'a.ts', title: 'A Card', stale: false },
    { path: 'b.ts', title: 'b.ts', stale: true },
  ], '无 meta 的卡片 title 回退路径、digest 不匹配计陈旧')
  assert.deepEqual(docs.wiki, [], '无 manifest 时 wiki 引用为空')

  const manifest = {
    pages: Array.from({ length: 3 }, (_, i) => ({
      path: `p${i}.md`, title: `P${i}`, sections: [{ slug: 's', sources: ['a.ts'] }],
    })),
  }
  const limited = affectedDocs({ changed: ['a.ts'], manifest, limit: 2 })
  assert.equal(limited.wiki.length, 2, 'wiki 引用按 limit 截断')
  assert.equal(limited.wikiTruncated, true)
})

test('computeImpact：depth/limit 钳制与坏边守卫', () => {
  const edges = [
    { from: 'b.ts', to: 'a.ts' },
    { from: 'c.ts', to: 'b.ts' },
    { from: 'd.ts', to: 'c.ts' },
    null,
    { from: 'x.ts' },
    { to: 'y.ts' },
    { from: 'z.ts', to: 'z.ts' },
    9,
  ]
  const deep = computeImpact(edges, ['a.ts'], 99, 100)
  assert.deepEqual(deep.impacted.map((e) => e.path), ['b.ts', 'c.ts', 'd.ts'], 'depth 99 钳到 3，三层全达')
  const shallow = computeImpact(edges, ['a.ts'], 0, 100)
  assert.deepEqual(shallow.impacted.map((e) => e.path), ['b.ts'], 'depth 0 钳到 1')
  const frac = computeImpact(edges, ['a.ts'], 2.7, 100)
  assert.deepEqual(frac.impacted.map((e) => e.path), ['b.ts', 'c.ts'], 'depth 2.7 非整数回退默认 2')
  const badDepth = computeImpact(edges, ['a.ts'], 'deep', 100)
  assert.deepEqual(badDepth.impacted.map((e) => e.path), ['b.ts', 'c.ts'], '非整数 depth 回退 2')
  const tiny = computeImpact(edges, ['a.ts'], 3, 0)
  assert.equal(tiny.impacted.length, 1, 'limit 0 钳到 1')
  assert.equal(tiny.total, 3, 'total 不受 limit 影响（截断只影响明细）')
  assert.equal(tiny.truncated, true)
  const badLimit = computeImpact(edges, ['a.ts'], 3, 'many')
  assert.equal(badLimit.impacted.length, 3, '非整数 limit 回退 MAX_IMPACT_DOCS（50）')
})
