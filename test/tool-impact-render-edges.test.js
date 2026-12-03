/**
 * repowiki-impact 的 render 分支矩阵（覆盖率批次）：用伪造的 execute
 * 结果直接驱动所有格式化分支——符号证据/调用证据/环/爆炸半径/使用点、
 * 受影响文件与测试/环/hub/架构/文档/尾部行，以及早期降级路径。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { repowikiImpactTool } from '../src/tool-impact.js'

process.env.LANG = 'en'

const tool = repowikiImpactTool({ fs: { existsSync: () => false }, workingDirectory: { get: () => '/tmp' } })

/** 全字段非空的 value（所有分支走"有内容"一侧）。 */
function fullValue() {
  return {
    indexed: true,
    root: '/repo',
    scope: 'symbol',
    changed: [{ path: 'src/a.ts', lang: 'typescript', symbols: 3 }],
    symbolChanges: [{ path: 'src/a.ts', name: 'foo', line: 12 }, { path: 'src/b.ts', name: 'bar' }],
    unmatchedSymbols: ['baz'],
    symbolReferences: [{ path: 'src/u.ts', line: 5, symbols: ['foo', 'x'] }, { path: 'src/v.ts', symbols: ['y'] }],
    callImpact: Array.from({ length: 9 }, (_, i) => ({
      path: `p${i}.ts`, line: i + 1, caller: `f${i}`, symbol: `s${i}`, target: `t${i}`,
    })),
    callImpactTruncated: true,
    callCycles: [
      { size: 2, path: [{ symbol: 'foo' }, { symbol: 'bar', path: 'src/b.ts' }], members: [] },
      { size: 5, path: [], members: [{ symbol: 'a' }, { symbol: 'b', path: 'src/p.ts' }] },
    ],
    callCyclesTotal: 5,
    callBlast: { callers: 10, sites: 25, samples: ['f1', 'f2', 'f3', 'f4'], truncated: true },
    callBlastThreshold: 5,
    usages: Array.from({ length: 9 }, (_, i) => ({ path: `u${i}.ts`, line: i + 1, symbol: 'foo', text: 'foo();' })),
    usagesScanned: 9,
    usagesUnreadable: ['src/lost.ts'],
    unmatched: ['nope.ts'],
    ambiguous: [{ query: 'q', candidates: ['c1', 'c2'] }],
    impactedTotal: 12,
    impactedDirect: 5,
    impactedTruncated: true,
    impacted: Array.from({ length: 11 }, (_, i) => ({
      path: `i${i}.ts`, depth: (i % 2) + 1, symbols: i % 3 === 0 ? [] : ['sym'],
    })),
    confinement: { state: 'tests', testFiles: 2, total: 5 },
    conservativeImpactedTotal: 8,
    affectedTests: Array.from({ length: 9 }, (_, i) => ({ path: `t${i}.test.ts`, depth: (i % 2) + 1 })),
    affectedTestsTruncated: true,
    cycles: [{ files: ['a.ts', 'b.ts', 'c.ts', 'd.ts'], size: 4, sample: ['a', 'b', 'c'] }],
    cyclesTruncated: true,
    hubs: [{ path: 'h.ts', dependents: 5 }],
    cards: [{ stale: false }, { stale: true }],
    wiki: [{ path: 'w.md' }],
    wikiTruncated: true,
    risk: { level: 'high', score: 72, factors: ['f1', 'f2'] },
    recommendations: ['r1', 'r2'],
    hint: 'partial data',
    architecture: {
      declaredLayers: [{ name: 'ui', files: 2 }],
      changedLayers: ['ui'],
      impactedLayers: [{ layer: 'core', files: 3 }],
      crossLayerPairs: [{ from: 'ui', to: 'core', count: 2 }],
      hotspots: [{ path: 'src/h.ts', name: 'big', complexity: 99 }],
      hotspotTotal: 1,
    },
    locale: 'en',
    localeRequested: 'en',
    localeSource: 'session',
    durationMs: 5,
  }
}

function render(value) {
  return tool.output.render({}, value)[0].text
}

test('render：全字段 value 的各分支文本齐备', () => {
  const text = render(fullValue())
  // 头部（symbol scope 标注）
  assert.ok(text.includes('Impact for 1 changed file(s) in /repo [symbol scope]'), '头部含符号作用域标注')
  assert.ok(text.includes('Changed: src/a.ts (typescript, 3 symbols)'), '变更清单')
  // 符号段
  assert.ok(text.includes('Symbols: src/a.ts#foo:12; src/b.ts#bar'), '符号摘要（有行号与无行号）')
  assert.ok(text.includes('Unmatched symbols: baz'), '未匹配符号行')
  assert.ok(text.includes('- import evidence: src/u.ts:5 (foo, x)'), '导入证据（带行号）')
  assert.ok(text.includes('- import evidence: src/v.ts (y)'), '导入证据（无行号）')
  assert.ok(text.includes('- call evidence: p0.ts:1 (f0 → s0 in t0)'), '调用证据（带 caller）')
  assert.ok(text.includes('… 1 more call site(s) omitted'), '调用证据省略计数')
  assert.ok(text.includes('call evidence capped'), '调用证据封顶标记')
  assert.ok(text.includes('- call cycle (2 function(s)): foo → bar (src/b.ts)'), '调用环（路径形态）')
  assert.ok(text.includes('- call cycle (5 function(s)): a, b (src/p.ts) (route omitted: cycle larger than display cap)'), '调用环（成员形态+省略说明）')
  assert.ok(text.includes('… 2 more call cycle(s) containing changed symbol(s)'), '环省略计数')
  assert.ok(text.includes('- call blast radius: ≥10 caller function(s) across ≥25 call site(s) — e.g. f1, f2, f3 (shared contract) (capped per symbol)'), '爆炸半径（≥ 前缀+样本+共享契约+封顶）')
  assert.ok(text.includes('Usage evidence (lexical occurrences, not resolved call sites):'), '使用点段标题')
  assert.ok(text.includes('… 1 more usage site(s) omitted'), '使用点省略计数')
  assert.ok(text.includes('Unreadable for usage scan: src/lost.ts'), '不可读文件行')
})

test('render：受影响文件/测试/环/hub/架构/文档/尾部各分支', () => {
  const text = render(fullValue())
  assert.ok(text.includes('Impacted: 5 direct / 7 transitive (showing 11 of 12)'), '受影响汇总（截断形态）')
  assert.ok(text.includes('- impact confined to test file(s): 2 of 5 affected path(s) are tests'), '测试落点收敛')
  assert.ok(text.includes('File-level upper bound: 8 impacted file(s); transitive symbol impact is conservative.'), '符号作用域上界')
  assert.ok(text.includes('⇠ i1.ts (2 hops) (sym)'), '传递条目（⇠ + 跳数 + 符号）')
  assert.ok(text.includes('← i0.ts'), '直接条目（← 无跳数）')
  assert.ok(text.includes('… 1 more impacted file(s) omitted'), '受影响省略计数')
  assert.ok(text.includes('Affected tests: t0.test.ts; t1.test.ts (2 hops)'), '受影响测试（含跳数）')
  assert.ok(text.includes('+1 (truncated)'), '受影响测试省略与截断')
  assert.ok(text.includes('Cycles: a.ts ↔ b.ts ↔ c.ts (+1) (a → b → c) … more'), '导入环（折叠+代表路径+截断）')
  assert.ok(text.includes('Fan-in: h.ts (5)'), '扇入行')
  assert.ok(text.includes('Architecture: layers ui (2); changed ui; impacted core (3); cross-layer ui → core (2); hotspots 1 — e.g. src/h.ts#big (99)'), '架构段全分支')
  assert.ok(text.includes('Docs: 2 card(s), 1 stale; 1 wiki citation(s) (truncated)'), '文档行（陈旧卡片+wiki 截断）')
  assert.ok(text.includes('Risk: high (72/100) — f1; f2'), '风险行（含因子）')
  assert.ok(text.includes('Next: r1 r2'), '建议行')
  assert.ok(text.endsWith('partial data'), 'hint 尾部')
})

test('render：早期降级——无索引与无匹配变更', () => {
  const noIndex = tool.output.render({}, { indexed: false, hint: 'no index here' })[0].text
  assert.equal(noIndex, 'no index here', '无索引直接输出 hint')
  const noChanged = tool.output.render({}, {
    indexed: true,
    changed: [],
    hint: 'nothing matched',
    ambiguous: [{ query: 'q', candidates: ['c1', 'c2'] }],
    durationMs: 1,
  })[0].text
  assert.ok(noChanged.startsWith('nothing matched'), '无变更行首为 hint')
  assert.ok(noChanged.includes('Ambiguous: q → c1 | c2'), '歧义输入附后')
  const noChangedNoHint = tool.output.render({}, { indexed: true, changed: [], ambiguous: [], durationMs: 1 })[0].text
  assert.ok(noChangedNoHint.includes('No changed file matched the index.'), '无 hint 时用默认文案')
})

test('render：空态与无内容分支', () => {
  const value = fullValue()
  value.unmatchedSymbols = []
  value.usages = []
  value.usagesScanned = 3
  value.usagesUnreadable = []
  value.unmatched = []
  value.ambiguous = []
  value.confinement = null
  value.impactedTruncated = false
  value.impactedTotal = value.impacted.length
  value.impactedDirect = value.impacted.length
  value.affectedTests = []
  value.affectedTestsTruncated = false
  value.cycles = []
  value.cyclesTruncated = false
  value.hubs = []
  value.cards = []
  value.wiki = []
  value.wikiTruncated = false
  value.risk = { level: 'low', score: 10, factors: [] }
  value.recommendations = []
  value.hint = undefined
  value.architecture = undefined
  value.callBlast = undefined
  const text = render(value)
  assert.ok(text.includes('Usage evidence: no lexical occurrence in the scanned importer files.'), '已扫描但无命中的提示')
  assert.ok(!text.includes('Unmatched:'), '空未匹配不输出')
  assert.ok(!text.includes('Unreadable'), '空不可读不输出')
  assert.ok(text.includes('Impacted: 11 direct / 0 transitive'), '无截断形态')
  assert.ok(!text.includes('impact confined'), '无收敛')
  assert.ok(!text.includes('Affected tests:'), '空测试不输出')
  assert.ok(!text.includes('Cycles:'), '空环不输出')
  assert.ok(!text.includes('Fan-in:'), '空 hub 不输出')
  assert.ok(!text.includes('Architecture:'), '无架构段')
  assert.ok(text.includes('Docs: no cards; 0 wiki citation(s)'), '无卡片形态')
  assert.ok(text.includes('Risk: low (10/100)'), '无因子风险行')
  assert.ok(!text.includes('Next:'), '空建议不输出')
  assert.ok(!text.includes('call blast radius'), '无爆炸半径不输出')
})

test('render：文件作用域跳过符号段', () => {
  const value = fullValue()
  value.scope = 'file'
  const text = render(value)
  assert.ok(!text.includes('[symbol scope]'), '文件作用域头部无标注')
  assert.ok(!text.includes('Symbols:'), '无符号段')
  assert.ok(!text.includes('Usage evidence'), '无使用点段')
})

test('render：调用证据 caller 缺省归 module、爆炸半径无调用方为空', () => {
  const value = fullValue()
  value.callImpact = [{ path: 'p.ts', line: 1, symbol: 's', target: 't' }]
  value.callImpactTruncated = false
  value.callCycles = []
  value.callCyclesTotal = 0
  value.callBlast = { callers: 0, sites: 0, samples: [], truncated: false }
  const text = render(value)
  assert.ok(text.includes('- call evidence: p.ts:1 (module → s in t)'), 'caller 缺省归 module')
  assert.ok(!text.includes('call blast radius'), '无调用方不输出半径行')
})

test('render：爆炸半径低计数不标共享契约、无样本与未封顶形态', () => {
  const value = fullValue()
  value.callBlast = { callers: 3, sites: 4, samples: [], truncated: false }
  const text = render(value)
  assert.ok(text.includes('- call blast radius: 3 caller function(s) across 4 call site(s)'), '无 ≥ 前缀、无样本')
  assert.ok(!text.includes('shared contract'), '未达阈值不标共享契约')
  assert.ok(!text.includes('capped per symbol'), '未封顶无标记')
})

test('render：热点无示例、locale 回退与环 sample 超界不展示路径', () => {
  const value = fullValue()
  value.architecture = {
    declaredLayers: [], changedLayers: [], impactedLayers: [],
    crossLayerPairs: [], hotspots: [], hotspotTotal: 2,
  }
  value.localeSource = 'fallback'
  value.locale = 'zh'
  value.localeRequested = 'en'
  value.cycles = [{
    files: ['a.ts', 'b.ts'], size: 2,
    sample: ['a', 'b', 'c', 'd', 'e'],
  }]
  value.cyclesTruncated = false
  const text = render(value)
  assert.ok(text.includes('hotspots 2'), '热点总数无示例时不带 e.g.')
  assert.ok(!text.includes('hotspots 2 — e.g.'), '无示例热点不拼接 e.g.')
  assert.ok(text.includes('(docs locale zh, fallback from en)'), 'locale 回退标注')
  assert.ok(text.includes('Cycles: a.ts ↔ b.ts'), '环无折叠')
  assert.ok(!text.includes('(a →'), 'sample 超长（5 段）不展示代表路径')
})
