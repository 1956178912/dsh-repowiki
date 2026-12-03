/**
 * 混合检索的表达式级分支边缘：null 索引、文档守卫、parent 宿主、
 * 无行号符号与文件同分的路径字典序兜底。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { buildSymbolDocuments, rankSymbolsHybrid } from '../src/hybrid-search.js'

test('buildSymbolDocuments：null 索引与文档数组的守卫另一侧', () => {
  // 索引本身不可用（files 非/数组缺失）→ 无文档
  assert.deepEqual(buildSymbolDocuments(null, [{ path: 'a.js', title: 't' }]), [])
  assert.deepEqual(buildSymbolDocuments({}, [{ path: 'a.js', title: 't' }]), [])

  // documents 的 null 元素与缺 path 元素既不崩溃也不贡献正文
  const docs = buildSymbolDocuments(
    { files: [{ path: 'a.js', symbols: [{ name: 'x', line: 1 }] }] },
    /** @type {any} */ ([null, { title: 'no path' }, { path: 'a.js', body: '正文' }]),
  )
  assert.equal(docs.length, 1)
  assert.match(docs[0].body, /正文/)
})

test('buildSymbolDocuments：kind 与 parent 组合构成 summary', () => {
  const docs = buildSymbolDocuments({
    files: [{
      path: 'a.js', lang: 'javascript', module: 'mod',
      symbols: [
        { name: 'run', kind: 'method', parent: 'Base', line: 3 },
        { name: 'alone', line: 1 },
      ],
    }],
  })
  const run = docs.find(d => d.title === 'run')
  assert.equal(run.summary, 'method Base', 'kind 与 parent 拼接并去首尾空白')
  assert.deepEqual(run.tags, ['method', 'javascript', 'mod'])
  const alone = docs.find(d => d.title === 'alone')
  assert.equal(alone.summary, '', 'kind/parent 全缺时 summary 为空')
})

test('rankSymbolsHybrid：无行号符号正常参与排序，文件同分按路径字典序', () => {
  const index = {
    files: [
      { path: 'src/late.js', lang: 'javascript', symbols: [{ name: 'parse', exported: true }] },
      { path: 'src/early.js', lang: 'javascript', symbols: [{ name: 'parse', exported: true }] },
    ],
  }
  const ranked = rankSymbolsHybrid(index, 'parse', [], {})
  assert.equal(ranked.hybrid, true)
  // 两个文件各有一个精确命中（同为 40 分）→ 兜底按路径排序
  assert.deepEqual(ranked.matches.map(m => m.path), ['src/early.js', 'src/late.js'])
  // 无 line 的符号在键构造与排序回退中归零，不报错
  assert.equal(ranked.matches[0].symbols.length, 1)
  assert.equal(ranked.matches[0].symbols[0].name, 'parse')
})
