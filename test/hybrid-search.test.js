/**
 * 零依赖混合检索：符号名强度 + BM25 正文/路径/模块重排。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { buildSymbolDocuments, rankSymbolsHybrid } from '../src/hybrid-search.js'
import { searchIndex } from '../src/assets.js'

/** 构造小索引：两个文件各有同名前缀符号，正文证据不同。 */
function makeIndex() {
  return {
    files: [
      {
        path: 'src/parser.js', lang: 'javascript', module: 'src',
        symbols: [
          { name: 'parseConfig', kind: 'function', line: 1, endLine: 2, exported: true },
          { name: 'parseValue', kind: 'function', line: 4, endLine: 5, exported: false },
        ],
      },
      {
        path: 'src/render.js', lang: 'javascript', module: 'src',
        symbols: [
          { name: 'parseTemplate', kind: 'function', line: 1, endLine: 2, exported: true },
        ],
      },
    ],
  }
}

test('buildSymbolDocuments：符号文档携带名称/种类/宿主/路径/正文', () => {
  const docs = buildSymbolDocuments(
    makeIndex(),
    [{ path: 'src/parser.js', title: '解析器', body: '解析配置与模板' }],
  )
  assert.equal(docs.length, 3)
  const first = docs[0]
  assert.equal(first.id, 'src/parser.js\u00001\u0000parseConfig')
  assert.equal(first.title, 'parseConfig')
  assert.match(first.summary, /function/)
  assert.deepEqual(first.tags, ['function', 'javascript', 'src'])
  assert.match(first.body, /src\/parser\.js/)
  assert.match(first.body, /解析配置/, '卡片正文进入符号文档')
})

test('rankSymbolsHybrid：保留 searchIndex 的召回集合，不因 BM25 扩大', () => {
  const index = makeIndex()
  const docs = [{ path: 'src/render.js', title: '模板', body: 'parse parse parse' }]
  const base = searchIndex(index, { query: 'parse' })
  const hybrid = rankSymbolsHybrid(index, 'parse', docs, {})
  assert.equal(hybrid.hybrid, true)
  assert.equal(hybrid.total, base.total, '混合检索不改变命中文件数')
  assert.deepEqual(
    hybrid.matches.map(m => m.path).sort(),
    base.matches.map(m => m.path).sort(),
  )
  // 中文文档正文不应凭空召出名字不含 parse 的符号
  const cjk = rankSymbolsHybrid(index, '渲染', [{ path: 'src/render.js', title: '渲染', body: '渲染模板' }], {})
  assert.equal(cjk.hybrid, false)
  assert.equal(cjk.total, 0)
})

test('rankSymbolsHybrid：正文证据重排同强度候选，导出优先次之', () => {
  const index = makeIndex()
  // parseTemplate 所在文件正文反复出现 parse；它应在同为前缀命中的符号里靠前
  const docs = Array.from({ length: 12 }, () => ({
    path: 'src/render.js', title: '模板解析', body: 'parse parse parse config template',
  }))
  const plain = rankSymbolsHybrid(index, 'parse', [], {})
  const boosted = rankSymbolsHybrid(index, 'parse', docs, {})
  assert.equal(plain.matches[0].path, 'src/parser.js', '无正文证据时按路径稳定排序')
  assert.equal(boosted.matches[0].path, 'src/render.js', '正文证据提升同强度候选')
  // 文件内符号仍按融合分排序，parseConfig（精确前缀 + 导出）在 parser.js 内优先
  const parser = boosted.matches.find(m => m.path === 'src/parser.js')
  assert.equal(parser.symbols[0].name, 'parseConfig')
})

test('rankSymbolsHybrid：分页与截断计数精确', () => {
  const index = makeIndex()
  const all = rankSymbolsHybrid(index, 'parse', [], {})
  const page = rankSymbolsHybrid(index, 'parse', [], { limit: 1 })
  assert.equal(all.total, 2)
  assert.equal(page.total, 2)
  assert.equal(page.matches.length, 1)
  assert.equal(page.matches[0].path, all.matches[0].path)
  assert.equal(page.truncated, true, '首页之后仍有结果')
})

test('buildSymbolDocuments：异常输入与允许路径过滤', () => {
  const docs = buildSymbolDocuments(
    {
      files: [
        { path: 'a.js', lang: 'javascript', symbols: [{ name: 'x', line: 1 }] },
        { path: 'b.js', symbols: [{ line: 2 }] },
        null,
        { noPath: true },
        { path: 'c.js', symbols: 'not-an-array' },
        { path: 'd.js', symbols: [null, { name: 'y' }] },
      ],
    },
    /** @type {any} */ (null),
  )
  assert.equal(docs.length, 2, '仅 a.js 的 x 与 d.js 的 y 生成文档；缺 name/非数组/无 path 一律跳过')
  const y = docs.find(d => d.title === 'y')
  assert.deepEqual(y.tags, [], 'lang/module/kind 缺失时 tags 为空')
  assert.equal(y.summary, '', 'kind/parent 缺失时 summary 为空')

  // documents 非数组、元素无 path、正文为空均不贡献正文
  const out = buildSymbolDocuments(
    { files: [{ path: 'a.js', symbols: [{ name: 'x', line: 1 }] }] },
    /** @type {any} */ ('nope'),
  )
  assert.equal(out.length, 1)
  assert.doesNotMatch(out[0].body, /卡片/)

  // 空白 title/body 与重复文档累加、allowedPaths 过滤
  const filtered = buildSymbolDocuments(
    { files: [{ path: 'a.js', symbols: [{ name: 'x', line: 1 }] }, { path: 'b.js', symbols: [{ name: 'y', line: 1 }] }] },
    [{ path: 'b.js' }, { path: 'a.js', title: '', body: '' }, { path: 'a.js', body: '正文一' }, { path: 'a.js', body: '正文二' }],
    new Set(['a.js']),
  )
  assert.equal(filtered.length, 1, 'allowedPaths 只留 a.js 的符号')
  assert.match(filtered[0].body, /正文一\s+正文二/, '同一文件的多个文档正文累加')
})

test('rankSymbolsHybrid：降级路径与分页边界', () => {
  const index = makeIndex()
  // 纯标点查询分词为空 → 降级
  const punct = rankSymbolsHybrid(index, '???', [], {})
  assert.equal(punct.hybrid, false, '无有效分词不启用 BM25 重排')
  // offset/limit 边界：负数与非整数 offset 归零、小数 limit 取整、0 抬到 1
  const second = rankSymbolsHybrid(index, 'parse', [], { offset: 1, limit: 0.9 })
  assert.equal(second.matches.length, 1, 'limit 0.9 取整为 1')
  assert.notEqual(second.matches[0].path, undefined)
  const badOffset = rankSymbolsHybrid(index, 'parse', [], { offset: -3 })
  const intOffset = rankSymbolsHybrid(index, 'parse', [], { offset: 1.5 })
  assert.equal(badOffset.matches.length, 2, '负 offset 归零取全集')
  assert.equal(intOffset.matches.length, 2, '非整数 offset 同样归零取全集')
})

test('rankSymbolsHybrid：名称强度三档与同分排序规则', () => {
  const index = {
    files: [
      {
        path: 'm.js', lang: 'javascript',
        symbols: [
          { name: 'parse', line: 5, exported: false },
          { name: 'parseArgs', line: 3, exported: false },
          { name: 'fastparse', line: 9, exported: false },
        ],
      },
    ],
  }
  const ranked = rankSymbolsHybrid(index, 'parse', [], {})
  assert.equal(ranked.hybrid, true)
  const names = ranked.matches[0].symbols.map(s => s.name)
  assert.deepEqual(names, ['parse', 'parseArgs', 'fastparse'], '精确 40 > 前缀 20 > 子串 8')

  // 同分时导出优先、再按行号
  const tie = {
    files: [
      {
        path: 't.js', lang: 'javascript',
        symbols: [
          { name: 'parseSecond', line: 7, exported: false },
          { name: 'parseLine', line: 3, exported: false },
          { name: 'parseFirst', line: 9, exported: true },
        ],
      },
    ],
  }
  const tieRanked = rankSymbolsHybrid(tie, 'parse', [], {})
  assert.deepEqual(tieRanked.matches[0].symbols.map(s => s.name), ['parseFirst', 'parseLine', 'parseSecond'], '导出优先、行号次之')
})

test('rankSymbolsHybrid：空查询/无候选时降级为原检索', () => {
  const index = makeIndex()
  const empty = rankSymbolsHybrid(index, '', [], {})
  assert.equal(empty.hybrid, false, '空查询不启用 BM25 重排')
  assert.equal(empty.total, 2, '退化为 searchIndex 的无条件列举')
  const noHit = rankSymbolsHybrid(index, 'zzzznotfound', [], {})
  assert.equal(noHit.hybrid, false)
  assert.equal(noHit.total, 0)
})
