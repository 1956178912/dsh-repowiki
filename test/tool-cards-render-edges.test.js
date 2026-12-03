/**
 * repowiki-cards 的 render 分支矩阵（覆盖率批次）：各 facet 行的
 * 空态/截断/组合分支、formatEdgeEntries 的 depth×symbols 四象限、
 * 未索引回退、locale fallback 与 hint 拼接。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import * as nodefs from 'node:fs'
import * as os from 'node:os'
import { makeFakeFs } from './fake-fs.mjs'
import { repowikiCardsTool } from '../src/tool-cards.js'

process.env.LANG = 'en'

const dir = nodefs.mkdtempSync(`${os.tmpdir()}/repowiki-cards-render-`)
const tool = repowikiCardsTool({ fs: makeFakeFs(dir), workingDirectory: { get: () => dir } })

/** 构造 render 输入（只填渲染路径读取的字段）。 */
function value(overrides = {}) {
  return {
    indexed: true,
    root: dir,
    locale: 'en',
    localeRequested: 'en',
    localeSource: 'session',
    target: 'symbols',
    hybrid: false,
    matches: [],
    total: 0,
    truncated: false,
    offset: 0,
    ...overrides,
  }
}

function render(overrides) {
  return tool.output.render({}, value(overrides))[0].text
}

test('render：未索引时只输出 hint', () => {
  const text = tool.output.render({}, { indexed: false, hint: 'no index yet' })[0].text
  assert.equal(text, 'no index yet')
})

test('render：无命中的空态与 knowledge 分支', () => {
  const empty = render({ knowledge: [] })
  assert.equal(empty, '', '无匹配、无截断时渲染为空串')
  const emptyTailed = render({ knowledge: [], truncated: true })
  assert.ok(emptyTailed.includes('showing none'), '无结果但截断时范围为 none')
  const knowledge = render({
    knowledge: [{ type: 'card', title: 'T', path: 'src/a.ts', score: 1.5, snippet: 'body text' }],
    knowledgeTotal: 1,
    knowledgeTruncated: true,
  })
  assert.ok(knowledge.includes('[card] T — src/a.ts (score 1.5)'), '知识条目格式化')
  assert.ok(knowledge.includes('… 1 knowledge hit(s)'), 'knowledge 截断尾部')
  const noPath = render({ knowledge: [{ type: 'wiki', title: 'W', path: '', score: 0.5, snippet: 's' }] })
  assert.ok(noPath.includes('(no path)'), '空路径降级文本')
})

test('render：符号超过 8 个的省略与分页尾部', () => {
  const syms = Array.from({ length: 9 }, (_, i) => ({ name: `s${i}`, kind: 'function', line: i + 1 }))
  const text = render({ matches: [{ path: 'src/big.ts', symbols: syms }], total: 9, truncated: true })
  assert.ok(text.includes('…'), '第 9 个符号以省略号收尾')
  assert.ok(text.includes('… 9 matching file(s)'), '截断尾部')
  const page = render({
    matches: [{ path: 'src/a.ts', symbols: syms.slice(0, 1) }, { path: 'src/b.ts', symbols: syms.slice(0, 1) }],
    total: 9,
    offset: 2,
  })
  assert.ok(page.includes('3–4'), 'offset=2 且本页 2 个文件时范围为 3–4')
})

test('render：记忆行 path 有/无两种形态', () => {
  assert.ok(render({ memories: [{ title: 'M' }] }).includes('Memory: M'), '无 path 只显示标题')
  assert.ok(render({ memories: [{ title: 'M', path: 'src/a.ts' }] }).includes('Memory: M (src/a.ts)'), '有 path 带括号')
})

test('render：references 与 referencedBy 站点格式', () => {
  const text = render({
    references: [{ symbol: 'foo', path: 'src/a.ts', referencedBy: [{ path: 'src/b.ts', line: 3 }, { path: 'src/c.ts' }] }],
    referencesTruncated: true,
  })
  assert.ok(text.includes('References:\n- foo in src/a.ts ← src/b.ts:L3, src/c.ts'), '有行号无行号混合')
  assert.ok(text.includes('… more reference entries omitted'), '截断标记')
})

test('render：wiki 引用的章节空/非空与截断', () => {
  const withSections = render({
    wikiReferences: [{ path: 'docs/api.md', title: 'API', sections: ['Intro', 'Usage'] }],
    wikiReferencesTruncated: true,
  })
  assert.ok(withSections.includes('Wiki citations:\n- docs/api.md ← API (Intro / Usage)'), '章节拼接')
  assert.ok(withSections.includes('… more wiki citations omitted'), '截断标记')
  const noSections = render({ wikiReferences: [{ path: 'docs/x.md', title: 'X', sections: [] }] })
  assert.ok(noSections.includes('- docs/x.md ← X\n') || noSections.includes('- docs/x.md ← X'), '无章节不带括号')
  assert.ok(!noSections.includes('()'), '无章节不输出空括号')
})

test('render：imports/dependents 的 depth×symbols 四象限', () => {
  const text = render({
    imports: [
      { path: 'src/one.ts', symbols: ['a'], depth: 1 },
      { path: 'src/two.ts', symbols: [], depth: 1 },
      { path: 'src/three.ts', symbols: ['b', 'c'], depth: 2 },
      { path: 'src/four.ts', symbols: [], depth: 2 },
    ],
    importsTruncated: true,
    dependents: [{ path: 'src/user.ts', symbols: ['d'], depth: 2 }],
    dependentsTruncated: true,
  })
  assert.ok(text.includes('- → src/one.ts (a)'), 'depth1+symbols：只显符号')
  assert.ok(text.includes('- → src/two.ts'), 'depth1+无符号：无括号')
  assert.ok(text.includes('- ⇢ src/three.ts (b, c, 2 hops)'), 'depth2+symbols：符号+跳数')
  assert.ok(text.includes('- ⇢ src/four.ts (2 hops)'), 'depth2+无符号：仅跳数')
  assert.ok(text.includes('… more import entries omitted'), '导入截断标记')
  assert.ok(text.includes('- ⇠ src/user.ts (d, 2 hops)'), 'dependents 反向箭头')
  assert.ok(text.includes('… more dependent entries omitted'), '依赖方截断标记')
})

test('render：使用点的无导入方/截断/不可读与跳过计数', () => {
  const text = render({
    symbolUsages: [{
      symbol: 'foo', path: 'src/a.ts', usages: [{ path: 'src/b.ts', line: 5, text: 'foo();' }],
      filesScanned: 2, importers: [], truncated: true, unreadable: ['src/lost.ts'],
    }],
    symbolUsagesTruncated: true,
    symbolUsagesSkipped: 3,
  })
  assert.ok(text.includes('Usages:\n- foo in src/a.ts — 1 site(s) in 2 file(s) (no named importer) [truncated]'), '无导入方+截断标记')
  assert.ok(text.includes('src/b.ts:L5: foo();'), '站点行')
  assert.ok(text.includes('unreadable: src/lost.ts (usage unknown, not absent)'), '不可读文件行')
  assert.ok(text.includes('… more usage sites or importer files omitted'), '使用点截断')
  assert.ok(text.includes('… 3 matched symbol(s) not scanned (cap 5)'), '跳过计数')
})

test('render：调用图的入边空/非空、出边空/非空与计数', () => {
  const text = render({
    callGraph: [
      { symbol: 'a', path: 'src/a.ts', calledBy: [{ symbol: 'b', path: 'src/b.ts', line: 2 }], calls: [] },
      { symbol: 'c', path: 'src/c.ts', calledBy: [], calls: [{ symbol: 'd', path: 'src/d.ts', line: 4 }] },
      { symbol: 'e', path: 'src/e.ts', calledBy: [{ path: 'src/f.ts', line: 6 }], calls: [] },
    ],
    callGraphTruncated: true,
    callGraphSkipped: 2,
  })
  assert.ok(text.includes('Call graph:'), '调用图块开启')
  assert.ok(text.includes('- a in src/a.ts ← b:src/b.ts:L2'), '入边格式（含符号名）')
  assert.ok(text.includes('- c in src/c.ts → d (src/d.ts:L4)'), '出边格式')
  assert.ok(text.includes('- e in src/e.ts ← module:src/f.ts:L6'), '入边无符号名降级 module')
  assert.ok(text.includes('… more call entries omitted'), '调用图截断')
  assert.ok(text.includes('… 2 matched symbol(s) not expanded (cap 5)'), '未展开计数')
})

test('render：hybrid、locale fallback 与 hint 拼接', () => {
  assert.ok(render({ hybrid: true }).includes('Ranking: hybrid BM25'), 'hybrid 标记行')
  const localeText = render({ localeSource: 'fallback', locale: 'zh', localeRequested: 'en' })
  assert.ok(localeText.includes('Locale: zh (requested en has no assets)'), 'locale 回退行')
  const hint = render({ hint: 'partial data' })
  assert.ok(hint.endsWith('\npartial data'), 'hint 追加在末尾')
})
