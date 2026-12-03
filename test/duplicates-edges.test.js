/**
 * duplicates 的边缘分支（覆盖率批次）：参数归一回退、全空白窗口跳过、
 * 畸形源与超限文件跳过、出现次数与组上限、多组合并与排序。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { findDuplicates, normalizeDuplicateLine } from '../src/duplicates.js'

/** 两个文件共享一段 12 行代码（默认窗口 8 行可滑动合并）。 */
function sharedPair() {
  const block = [
    'export function shared() {',
    '  const x = compute(a)',
    '  const y = transform(b)',
    '  const z = combine(x, y)',
    '  const w = adjust(z)',
    '  const v = finalize(w)',
    '  return v + 1',
    '}',
    '',
    '',
    '// tail comment',
    '// more tail',
  ].join('\n') + '\n'
  return [
    { path: 'a.ts', text: '// header\n' + block + 'other();\n' },
    { path: 'b.ts', text: block + 'unused();\n' },
  ]
}

test('normalizeDuplicateLine：空白归一与 null 守卫', () => {
  assert.equal(normalizeDuplicateLine('  a\t b  '), 'a b')
  assert.equal(normalizeDuplicateLine(null), '')
  assert.equal(normalizeDuplicateLine(undefined), '')
  assert.equal(normalizeDuplicateLine(42), '42', '非字符串经 String 转换')
})

test('参数回退：非法上限一律回退默认', () => {
  const base = findDuplicates(sharedPair())
  for (const opts of [
    { windowLines: 0 }, { windowLines: -1 }, { windowLines: 2.5 },
    { maxGroups: 0 }, { maxGroups: 'many' },
    { maxOccurrences: 0 }, { maxOccurrences: -3 },
    { maxFiles: 0 }, { maxFiles: 1.5 },
    { maxLinesPerFile: 0 }, { maxLinesPerFile: -1 },
  ]) {
    const result = findDuplicates(sharedPair(), opts)
    assert.deepEqual(
      { total: result.total, windowLines: result.windowLines, filesScanned: result.filesScanned, groups: result.groups.length },
      { total: base.total, windowLines: base.windowLines, filesScanned: base.filesScanned, groups: base.groups.length },
      `opts ${JSON.stringify(opts)} 与默认一致`,
    )
  }
})

test('参数生效：windowLines/maxOccurrences/maxGroups', () => {
  const small = findDuplicates(sharedPair(), { windowLines: 2 })
  assert.equal(small.windowLines, 2)
  assert.ok(small.total >= base1(), '小窗口至少同样多重复')
  function base1() { return findDuplicates(sharedPair()).total }
  const oneOcc = findDuplicates(sharedPair(), { maxOccurrences: 1 })
  assert.ok(oneOcc.groups.every((g) => g.occurrences.length <= 1), '出现次数上限 1')
  const oneGroup = findDuplicates(sharedPair(), { maxGroups: 1 })
  assert.ok(oneGroup.groups.length <= 1, '组上限 1')
  assert.ok(oneGroup.total >= 1, 'total 精确不受组上限影响')
})

test('文件守卫：畸形源、超 maxFiles 与超 maxLinesPerFile 跳过', () => {
  const malformed = findDuplicates([
    null,
    { path: 42, text: 'x' },
    { path: 'a.ts' },
    { text: 'x' },
    'str',
    { path: 'a.ts', text: 'export function f() { return 1 }\n' },
    { path: 'b.ts', text: 'export function f() { return 1 }\n' },
  ], { windowLines: 1 })
  assert.equal(malformed.filesScanned, 2, '只有两条合法源被扫')
  assert.equal(malformed.groups.length, 1, '两文件相同 1 行在 1 行窗口下成一组')

  const capped = findDuplicates(sharedPair().concat([{ path: 'c.ts', text: 'x' }]), { maxFiles: 2 })
  assert.equal(capped.filesScanned, 2)
  assert.equal(capped.filesSkipped, 1, '超文件上限计跳过')

  const huge = { path: 'big.ts', text: 'x\n'.repeat(1000) }
  const sizeCapped = findDuplicates(sharedPair().concat([huge]), { maxLinesPerFile: 30 })
  assert.equal(sizeCapped.filesScanned, 2)
  assert.equal(sizeCapped.filesSkipped, 1, '超单文件行数上限计跳过')
})

test('全空白窗口不参与检测', () => {
  const blanks = findDuplicates([
    { path: 'a.ts', text: '\n\n\n\n\n\n' },
    { path: 'b.ts', text: '\n\n\n\n\n\n' },
  ])
  assert.equal(blanks.total, 0, '两文件全是空白行不构成重复')
})

test('短文件不足一扇窗口跳过但仍计入已扫', () => {
  const short = findDuplicates([
    { path: 'a.ts', text: 'one line\n' },
    { path: 'b.ts', text: 'one line\n' },
  ])
  assert.equal(short.filesScanned, 2, '两个短文件都已扫描')
  assert.equal(short.total, 0, '默认窗口 6 行，单行文件无窗口')
})
