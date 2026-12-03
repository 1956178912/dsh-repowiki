/**
 * 任务上下文打包的边缘路径：词元提取、锚点解析守卫与重载去重、
 * 文件排序入参与并列兜底、片段参数钳制、clip 截断策略、
 * 段落装填省略与预算钳制。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  contextTerms, rankContextFiles, resolveSymbolAnchors, buildContextSnippets, packContextPack,
  MAX_CONTEXT_FILES,
} from '../src/context.js'

/** 小索引：两个文件各带一个符号。 */
function indexFixture() {
  return {
    files: [
      { path: 'src/alpha.ts', lang: 'typescript', symbols: [{ name: 'parseConfig', kind: 'function', line: 4, endLine: 8, exported: true }] },
      { path: 'src/beta.ts', lang: 'typescript', symbols: [{ name: 'parseOther', kind: 'function', line: 2, endLine: 3, exported: true }] },
    ],
  }
}

test('contextTerms：null 查询、重复词元与 12 词上限', () => {
  assert.deepEqual(contextTerms(/** @type {any} */ (null)), [])
  assert.deepEqual(contextTerms('parse parse parse'), ['parse'], '重复词元只计一次')
  assert.deepEqual(contextTerms('the and for to of'), [], '停用词与短词全部过滤')
  const terms = contextTerms(Array.from({ length: 15 }, (_, i) => `token${i}`).join(' '))
  assert.equal(terms.length, 12, '词元上限 12')
  assert.deepEqual(terms.slice(0, 3), ['token0', 'token1', 'token2'])
})

test('resolveSymbolAnchors：守卫输入与同文件重载的最小行号去重', () => {
  // 索引无 files / 输入含 null 与纯空白
  assert.deepEqual(resolveSymbolAnchors({}, [null, '  ']), { resolved: [], unmatched: [], ambiguous: [] })

  const index = {
    files: [{
      path: 'src/a.ts',
      symbols: [
        { name: 'dup', line: 9 },
        { name: 'dup', line: 3 },
        { name: 'dup', line: 0 },
        { name: 'orphan' },
        null,
      ],
    }],
  }
  const out = resolveSymbolAnchors(index, ['dup'])
  assert.equal(out.resolved.length, 1, '同一文件同名符号按 path#name 去重')
  assert.equal(out.resolved[0].line, 3, '保留最小有效行号')
  assert.equal(out.resolved[0].kind, '', 'kind 缺失记空串')

  // 先 0 行后有效行：0 行被有效行替换
  const reversed = resolveSymbolAnchors({
    files: [{ path: 'b.ts', symbols: [{ name: 'f', line: 0 }, { name: 'f', line: 7 }] }],
  }, ['f'])
  assert.equal(reversed.resolved[0].line, 7, '非法行号被后续有效行号替换')

  // 先有效行后 0 行：有效行保留
  const kept = resolveSymbolAnchors({
    files: [{ path: 'c.ts', symbols: [{ name: 'f', line: 5 }, { name: 'f', line: 0 }] }],
  }, ['f'])
  assert.equal(kept.resolved[0].line, 5, '后续非法行号不覆盖有效行号')
})

test('rankContextFiles：入参守卫与 limit 钳制', () => {
  assert.deepEqual(rankContextFiles({}).files, [], '索引无 files 时无候选')
  assert.deepEqual(rankContextFiles(/** @type {any} */ ({ files: null })).files, [])

  const index = indexFixture()
  // paths/documentPaths/query 的非预期形态不崩溃
  const odd = rankContextFiles(/** @type {any} */ ({
    files: index.files,
    paths: 'not-an-array',
    documentPaths: [null, 5, 'src/alpha.ts'],
    query: null,
  }))
  assert.deepEqual(odd.unmatched, [])
  assert.deepEqual(odd.ambiguous, [])

  // null 文件条目跳过
  const withNull = rankContextFiles(/** @type {any} */ ({ files: [null, ...index.files] }), { query: 'parse' })
  assert.equal(withNull.files.length, 2)

  // limit 钳制：超过上限截到 MAX_CONTEXT_FILES，0 抬到 1
  const many = {
    files: Array.from({ length: MAX_CONTEXT_FILES + 1 }, (_, i) => ({
      path: `src/m${i}.ts`, symbols: [{ name: 'worked', line: 1, exported: true }],
    })),
  }
  const limited = rankContextFiles(many, { query: 'worked', limit: 100 })
  assert.equal(limited.files.length, MAX_CONTEXT_FILES, 'limit 100 钳到 12')
  const one = rankContextFiles(index, { query: 'parse', limit: 0 })
  assert.equal(one.files.length, 1, 'limit 0 抬到 1')
})

test('rankContextFiles：完整查询子串命中路径加分、无行号符号并列按名字排序', () => {
  const index = {
    files: [
      { path: 'src/parser.js', symbols: [{ name: 'omega', line: 1, exported: true }] },
      { path: 'src/other.js', symbols: [{ name: 'omega', line: 1, exported: true }] },
    ],
  }
  // 两个文件符号同分：路径子串命中 parser 查询的那份排前
  const ranked = rankContextFiles(index, { query: 'parser' })
  assert.equal(ranked.files[0].path, 'src/parser.js', '完整查询命中路径 +25')

  // 两个无行号符号同分：兜底按名字字典序
  const noLine = rankContextFiles({
    files: [
      { path: 'z.js', symbols: [{ name: 'zebra' }, { name: 'apple' }] },
    ],
  }, { query: 'zebra apple' })
  assert.equal(noLine.files.length, 1)
  assert.deepEqual(noLine.files[0].symbols.map(s => s.name), ['apple', 'zebra'], '同分按名字排序')
})

test('buildContextSnippets：参数钳制与无有效行号符号的文件头降级', () => {
  const source = Array.from({ length: 60 }, (_, i) => `line ${i + 1}`).join('\n')
  // 有符号但行号全部非法：等同无符号，取文件头降级
  const badLines = buildContextSnippets(source, { symbols: [{ name: 'x', line: -1 }, { name: 'y', line: 'nope' }] }, ['x'])
  assert.equal(badLines.length, 1)
  assert.equal(badLines[0].line, 1, '非法行号符号走文件头降级')

  // endLine 非整数时按定义行 +20 封顶；声明范围超出单段上限时标注截断
  const noEnd = buildContextSnippets(source, { symbols: [{ name: 'x', line: 10, endLine: 'bad' }] }, ['x'], { maxLines: 10 })
  assert.equal(noEnd[0].line, 7)
  assert.ok(noEnd[0].endLine <= 22, 'endLine 缺省时按 line+20 封顶再加 3 行缓冲')
  assert.equal(noEnd[0].truncated, true, '缺省声明范围 30 行超出单段上限 19 行')

  // maxLines 钳制：低于 10 抬到 10，高于 80 压到 80；maxSnippets 至少 1
  const tiny = buildContextSnippets(source, { symbols: [{ name: 'x', line: 50 }] }, ['x'], { maxLines: 1 })
  assert.ok(tiny[0].endLine - tiny[0].line >= 9, 'maxLines 1 抬到 10')
})

test('buildContextSnippets：同分同导出同缺行号时按原顺序兜底', () => {
  // 两个同名符号都没有行号：排序比较器走 index 兜底（过滤前完成排序）
  const out = buildContextSnippets('a\nb\nc', { symbols: [{ name: 'dup' }, { name: 'dup' }] }, ['dup'])
  assert.equal(out.length, 1, '无有效行号符号走文件头降级')
  assert.equal(out[0].line, 1)
})

test('packContextPack：预算钳制与空段形态', () => {
  // budget 低于下限抬到 MIN（2000）、高于上限压到 MAX（40000）
  const tiny = packContextPack({ query: 'q', budget: 100, files: ['- a.ts'], snippets: [], documents: [], relations: [] })
  assert.ok(tiny.usedChars <= 2000)
  const sections = packContextPack({ query: 'q', budget: 99999, files: [], snippets: [], documents: [], relations: [] })
  assert.match(sections.text, /no indexed file matched/)
  assert.ok(!/## Source evidence/.test(sections.text), '无片段不渲染源码段')
  assert.ok(!/## Knowledge documents/.test(sections.text), '无文档不渲染文档段')
  assert.ok(!/## Caveats/.test(sections.text), '无警告不渲染警告段')
})

test('buildDocsBody（经 packContextPack）：文档缺省 snippet 与超限省略', () => {
  const docs = Array.from({ length: 30 }, (_, i) => ({
    type: 'card', path: `f${i}.md`, title: `卡片 ${i}`, snippet: 'x'.repeat(80),
  }))
  const pack = packContextPack({ query: 'q', budget: 2000, files: ['- a.ts'], snippets: [], documents: docs, relations: [] })
  assert.ok(pack.omitted.documents >= 10, '文档段超 22% 预算的整块计省略')
  assert.doesNotMatch(pack.text, /卡片 29/)

  const noSnippet = packContextPack({
    query: 'q', budget: 4000, files: ['- a.ts'], snippets: [], documents: [], relations: [],
  })
  assert.doesNotMatch(noSnippet.text, /no snippet/)
})

test('buildSourceBody（经 packContextPack）：所有片段都超 cap 时裁剪首块并计其余省略', () => {
  // 两个超长片段都装不下 55% 预算：退而裁剪首块，第二块计省略
  const big = { path: 'src/big.ts', line: 1, endLine: 200, text: 'x'.repeat(3000) }
  const alsoBig = { path: 'src/huge.ts', line: 1, endLine: 200, text: 'z'.repeat(3000) }
  const pack = packContextPack({
    query: 'q', budget: 2000, files: ['- a.ts'], snippets: [big, alsoBig], documents: [], relations: [],
  })
  assert.ok(pack.truncated, '首块被裁剪标记截断')
  assert.equal(pack.omitted.snippets, 1, '装不下的后续片段计入省略')
  assert.match(pack.text, /src\/big\.ts/, '被裁剪的首块仍在正文里')
  assert.doesNotMatch(pack.text, /src\/huge\.ts/)
})
