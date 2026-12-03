/**
 * unused-exports 的边缘分支（覆盖率批次）：上限回退与截断、
 * 无名入边跳过、default 排除、明细归一与排序。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { unusedExports, MAX_UNUSED_FILES } from '../src/unused-exports.js'

/** 索引：a.ts 导出 foo/bar/default，b.ts 导出 baz；边：c.ts 具名导入 a.ts 的 foo。 */
function index() {
  return {
    files: [
      {
        path: 'src/a.ts',
        symbols: [
          { name: 'foo', kind: 'function', line: 1, exported: true },
          { name: 'bar', kind: 'function', line: 5, exported: true },
          { name: 'default', kind: 'function', line: 9, exported: true },
          { name: 'hidden', kind: 'function', line: 13 },
        ],
      },
      { path: 'src/b.ts', symbols: [{ name: 'baz', kind: 'class', line: 2, exported: true }] },
    ],
    edges: [{ from: 'src/c.ts', to: 'src/a.ts', symbols: ['foo'] }],
  }
}

test('具名导入判定：未被导入的导出符号 Reporting', () => {
  const result = unusedExports(index())
  assert.equal(result.exportedTotal, 2, 'a.ts 两个具名导出（default 与未导出符号不计）')
  assert.equal(result.total, 1, '只有 bar 未被导入')
  assert.deepEqual(result.files, [
    { path: 'src/a.ts', symbols: [{ name: 'bar', kind: 'function', line: 5 }], hidden: 0 },
  ], 'b.ts 有导出但无入边 → skippedFiles')
  assert.equal(result.skippedFiles, 1)
  assert.equal(result.truncated, false)
})

test('上限回退：非法 maxFiles/maxSymbolsPerFile 回退默认', () => {
  const base = unusedExports(index())
  for (const options of [{ maxFiles: 0 }, { maxFiles: -1 }, { maxFiles: 1.5 },
    { maxSymbolsPerFile: 0 }, { maxSymbolsPerFile: -3 }, { maxSymbolsPerFile: 'many' }]) {
    assert.deepEqual(unusedExports(index(), options), base, `opts ${JSON.stringify(options)} 与默认一致`)
  }
})

test('上限生效：符号级 hidden 与文件级截断', () => {
  // 文件有具名入边（keep 被导入），其余 14 个符号未使用
  const manyUnused = {
    files: [{
      path: 'm.ts',
      symbols: Array.from({ length: 15 }, (_, i) => ({ name: i === 0 ? 'keep' : `s${i}`, line: i + 1, exported: true })),
    }],
    edges: [{ from: 'c.ts', to: 'm.ts', symbols: ['keep'] }],
  }
  const result = unusedExports(manyUnused, { maxSymbolsPerFile: 10 })
  assert.equal(result.files[0].symbols.length, 10, '符号明细截断到 10')
  assert.equal(result.files[0].hidden, 4, 'hidden 计数精确')
  assert.equal(result.total, 14, 'total 不受明细上限影响')
  assert.equal(result.truncated, true, '符号级截断标记')

  const manyFiles = {
    files: Array.from({ length: MAX_UNUSED_FILES + 3 }, (_, i) => ({
      path: `f${i}.ts`,
      symbols: Array.from({ length: 5 }, (_, j) => ({ name: `s${j}`, line: j + 1, exported: true })),
    })),
    // 每个文件都有具名入边（除一个外全部符号未使用）
    edges: Array.from({ length: MAX_UNUSED_FILES + 3 }, (_, i) => ({ from: 'x.ts', to: `f${i}.ts`, symbols: ['none'] })),
  }
  const fileCapped = unusedExports(manyFiles)
  assert.equal(fileCapped.files.length, MAX_UNUSED_FILES, '文件明细截断到 10')
  assert.equal(fileCapped.truncated, true, '文件级截断标记')
})

test('无名入边：整文件跳过（无法声称任何具名导出未使用）', () => {
  const withUnnamed = {
    files: [{ path: 'a.ts', symbols: [{ name: 'foo', line: 1, exported: true }] }],
    edges: [{ from: 'c.ts', to: 'a.ts', symbols: [] }],
  }
  const result = unusedExports(withUnnamed)
  assert.equal(result.skippedFiles, 1, '无名入边计跳过')
  assert.equal(result.total, 0)
  assert.equal(result.files.length, 0)

  const named = {
    files: [{ path: 'a.ts', symbols: [{ name: 'foo', line: 1, exported: true }] }],
    edges: [{ from: 'c.ts', to: 'a.ts' }],
  }
  assert.equal(unusedExports(named).skippedFiles, 1, '边无 symbols 字段同样视为无名')
})

test('明细归一：kind/line 缺省与排序', () => {
  const mixed = {
    files: [{
      path: 'a.ts',
      symbols: [
        { name: 'zoo', line: 9, exported: true },
        { name: 'noLine', exported: true },
        { name: 'abc', line: 3, exported: true },
        { name: 'same', line: 3, exported: true },
        { name: 'badLine', line: -2, exported: true },
      ],
    }],
    edges: [{ from: 'c.ts', to: 'a.ts', symbols: ['other'] }],
  }
  const result = unusedExports(mixed)
  const symbols = result.files[0].symbols
  assert.deepEqual(symbols.map((s) => s.name), ['badLine', 'noLine', 'abc', 'same', 'zoo'],
    '按行号排序（line 0 最前），同行按名字典序')
  assert.equal(symbols.find((s) => s.name === 'noLine').kind, '', 'kind 缺省为空串')
  assert.equal(symbols.find((s) => s.name === 'noLine').line, 0, 'line 缺省为 0')
  assert.equal(symbols.find((s) => s.name === 'badLine').line, 0, '负行号归一为 0')
})

test('畸形输入守卫', () => {
  assert.deepEqual(unusedExports(null), { total: 0, exportedTotal: 0, skippedFiles: 0, files: [], truncated: false })
  const badEdges = unusedExports({ files: [], edges: [null, { from: 42 }, { to: 'x' }, { from: 'a', to: 'a' }, 9] })
  assert.equal(badEdges.skippedFiles, 0, '坏边与自环边忽略')
})
