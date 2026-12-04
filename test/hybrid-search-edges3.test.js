/**
 * hybrid-search 的正整数 offset 跨页（分页钳制的 true 侧）。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { rankSymbolsHybrid } from '../src/hybrid-search.js'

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

test('rankSymbolsHybrid：正整数 offset 跨页，截断计数含偏移', () => {
  const idx = index()
  const all = rankSymbolsHybrid(idx, 'run', [])
  const first = rankSymbolsHybrid(idx, 'run', [], { limit: 1 })
  const second = rankSymbolsHybrid(idx, 'run', [], { offset: 1, limit: 1 })
  assert.equal(first.matches.length, 1)
  assert.equal(second.matches.length, 1, 'offset 1 跳过首页一条')
  assert.notEqual(second.matches[0].path, first.matches[0].path)
  assert.equal(second.total, all.total, 'total 不随 offset 变化')
  assert.equal(second.truncated, all.total > 2, '截断按 total > offset+limit 判定')
  // offset 0 与缺省同义（整数但非正 → 归零）
  const zero = rankSymbolsHybrid(idx, 'run', [], { offset: 0, limit: 1 })
  assert.equal(zero.matches[0].path, first.matches[0].path)
})
