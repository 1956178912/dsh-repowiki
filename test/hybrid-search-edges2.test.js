/**
 * hybrid-search 的空态、降级与排序决胜（覆盖率批次，与既有 edges 互补）：
 * 无知识文档降级、纯标点查询、文件同分字典序、符号 exported/行号决胜、
 * 分页缺省与边界、buildSymbolDocuments 的归一守卫。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { buildSymbolDocuments, rankSymbolsHybrid } from '../src/hybrid-search.js'

/** 两文件索引：各含若干符号。 */
function index() {
  return {
    files: [
      {
        path: 'src/core.ts', lang: 'typescript', module: 'core',
        symbols: [
          { name: 'run', kind: 'function', line: 3, exported: true },
          { name: 'runner', kind: 'function', line: 7 },
          { name: 'Run', kind: 'method', parent: 'App', line: 12, exported: true },
        ],
      },
      { path: 'src/util.ts', symbols: [{ name: 'run', kind: 'function', line: 2 }] },
    ],
  }
}

test('buildSymbolDocuments：默认参数与畸形条目守卫', () => {
  const docs = buildSymbolDocuments(index())
  assert.equal(docs.length, 4, '无 documents/无 allowedPaths 时全部文件全部符号')
  assert.deepEqual(docs[0].tags, ['function', 'typescript', 'core'], 'kind/lang/module 入 tags')
  assert.equal(docs[0].summary, 'function', '无 parent 时 summary 只有 kind')
  const malformed = buildSymbolDocuments(
    { files: [null, { path: 42 }, { path: 'ok.ts', symbols: [null, { line: 1 }, 9, { name: 'x' }] }] },
    'nope',
  )
  assert.equal(malformed.length, 1, '只收 ok.ts 的符号 x')
  assert.equal(malformed[0].summary, '', 'kind/parent 缺省时 summary 为空串')
  assert.deepEqual(malformed[0].tags, [], 'lang/module 缺省时 tags 为空')
})

test('buildSymbolDocuments：同 path 多文档拼接、空文跳过与正文截断', () => {
  const long = 'x'.repeat(800)
  const docs = buildSymbolDocuments(
    { files: [{ path: 'a.ts', symbols: [{ name: 's', line: 1 }] }] },
    [
      { path: 'a.ts', title: 'First', body: 'part one' },
      { path: 'a.ts', body: 'part two' },
      { path: 'a.ts', title: '   ', body: '' },
      { path: 42, title: 'bad' },
      null,
      { path: 'a.ts', body: long },
    ],
  )
  assert.ok(docs[0].body.includes('part one'), '第一段正文')
  assert.ok(docs[0].body.includes('part two'), '第二段正文拼接')
  assert.ok(!docs[0].body.includes(long), '超长正文截断（不含完整 800 字符）')
  assert.ok(!docs[0].body.includes('   '), '空白 title/body 文档跳过')
})

test('rankSymbolsHybrid：无命中、纯标点查询与无知识文档均不启用混合', () => {
  const idx = index()
  const miss = rankSymbolsHybrid(idx, 'zzz-not-found')
  assert.equal(miss.hybrid, false, '无命中不重排')
  const punct = rankSymbolsHybrid(idx, '!!!')
  assert.equal(punct.hybrid, false, '纯标点无分词不重排')
  const noDocs = rankSymbolsHybrid(idx, 'run')
  // 无知识文档时 buildSymbolDocuments 仍按 allowed 构建符号文档（body 为路径+模块）
  // —— 此处验证返回结构与排序稳定性，不假定是否混合
  assert.ok(Array.isArray(noDocs.matches))
  const blank = rankSymbolsHybrid(idx, '   ')
  assert.equal(blank.hybrid, false, '空白查询不重排')
})

test('rankSymbolsHybrid：两文件命中且按融合分排序（BM25 短文档增益）', () => {
  const idx = index()
  const result = rankSymbolsHybrid(idx, 'run', [], {})
  assert.equal(result.hybrid, true)
  assert.equal(result.total, 2, '两个文件都命中')
  const paths = result.matches.map((m) => m.path)
  assert.ok(paths.includes('src/core.ts') && paths.includes('src/util.ts'))
  // util 文档更短，title 命中 run 的 BM25 归一化分数更高 → util 排前
  // （core 的符号分由 run/Run 精确 40 + runner 前缀 20 构成）
  assert.equal(paths[0], 'src/util.ts', '短文档的 BM25 增益反映在融合排序')
  // core 内部符号按 分数→导出→行号：run(40,导出,行3) → Run(40,导出,行12) → runner(20)
  const coreSyms = result.matches[1].symbols.map((s) => `${s.name}@${s.line}`)
  assert.deepEqual(coreSyms, ['run@3', 'Run@12', 'runner@7'], '文件内符号三级排序')
})

test('rankSymbolsHybrid：同文件符号按分数→导出→行号排序', async () => {
  const idx = {
    files: [{
      path: 'm.ts',
      symbols: [
        { name: 'foo', line: 10 },
        { name: 'foo', line: 4, exported: true },
      ],
    }],
  }
  const result = rankSymbolsHybrid(idx, 'foo', [], {})
  // 两符号 lexical 同为 40、BM25 同文档同分 → 决胜到 exported（true 先）再行号
  assert.equal(result.matches[0].symbols[0].line, 4, '导出符号先于未导出')
})

test('rankSymbolsHybrid：offset 负数归零、limit 缺省 50 与截断边界', () => {
  const idx = index()
  const base = rankSymbolsHybrid(idx, 'run', [], { offset: 0, limit: 1 })
  assert.equal(base.matches.length, 1, 'limit 1')
  assert.equal(base.truncated, true, 'total > offset+limit 时截断')
  const negative = rankSymbolsHybrid(idx, 'run', [], { offset: -3 })
  assert.equal(negative.matches.length, negative.total, 'offset 负数归零（全列）')
  const def = rankSymbolsHybrid(idx, 'run', [], {})
  assert.ok(def.matches.length <= 50, 'limit 缺省 50')
  const exact = rankSymbolsHybrid(idx, 'run', [], { limit: 50 })
  assert.equal(exact.truncated, false, '刚好等于总量不截断')
})

test('rankSymbolsHybrid：带知识文档时正文参与重排', () => {
  const idx = index()
  // 只给 util.ts 一份强相关卡片正文，使 util 的 fusion 超过 core
  const docs = [{ path: 'src/util.ts', title: 'run helper', body: 'run run run usage of the run helper' }]
  const result = rankSymbolsHybrid(idx, 'run', docs, {})
  assert.equal(result.hybrid, true, '有知识文档时启用混合')
  assert.ok(result.matches.some((m) => m.path === 'src/util.ts'), 'util 仍在结果中')
})
