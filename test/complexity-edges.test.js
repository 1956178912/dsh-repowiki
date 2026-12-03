/**
 * complexity 的边缘分支（覆盖率批次）：阈值/上限回退、函数数截断、
 * 分支关键字与逻辑运算符计数、burden 与排序决胜、畸形守卫。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { computeComplexity, COMPLEXITY_THRESHOLD, MAX_COMPLEXITY_ENTRIES } from '../src/complexity.js'

test('阈值/上限回退：非法值回退默认', () => {
  const files = [{ path: 'a.ts', symbols: [{ name: 'f', kind: 'function', line: 1, endLine: 1 }] }]
  const sources = [{ path: 'a.ts', text: 'x\n' }]
  const base = computeComplexity(files, sources)
  for (const opts of [{ threshold: 0 }, { threshold: -1 }, { threshold: 2.5 },
    { limit: 0 }, { limit: -3 }, { limit: 'many' }]) {
    assert.deepEqual(computeComplexity(files, sources, opts), base, `opts ${JSON.stringify(opts)} 与默认一致`)
  }
  assert.equal(base.threshold, COMPLEXITY_THRESHOLD)
  assert.equal(base.high.length <= MAX_COMPLEXITY_ENTRIES, true)
})

test('分支计数：关键字与逻辑运算符', () => {
  const text = [
    'function f() {',
    '  if (a) { return 1 }',
    '  for (const x of y) { }',
    '  while (b) { }',
    '  case 1: break;',
    '  catch (e) { }',
    '  return a && b || c',
    '}',
  ].join('\n')
  const files = [{ path: 'a.ts', symbols: [{ name: 'f', kind: 'function', line: 1, endLine: 8 }] }]
  const result = computeComplexity(files, [{ path: 'a.ts', text }])
  // 关键字 5（if/for/while/case/catch）+ && 1 + || 1 = 7 分支 + 1 基数 = 8
  assert.equal(result.max, 8)
})

test('函数符号过滤：非函数/方法、行号非法与倒置不计', () => {
  const files = [{
    path: 'a.ts',
    symbols: [
      { name: 'ok', kind: 'function', line: 1, endLine: 2 },
      { name: 'cls', kind: 'class', line: 1, endLine: 2 },
      { name: 'noline', kind: 'function', line: 1 },
      { name: 'badend', kind: 'method', line: 5, endLine: 2 },
      { name: 'frac', kind: 'function', line: 1.5, endLine: 2 },
      null,
    ],
  }]
  const result = computeComplexity(files, [{ path: 'a.ts', text: 'x\ny\n' }])
  assert.equal(result.total, 1, '只一个合法函数符号')
  assert.equal(result.average, 1)
})

test('burden：超出阈值部分累加、未达阈不计', () => {
  const text = 'if (a) { }\nif (b) { }\n' // 2 分支
  const files = [{
    path: 'a.ts',
    symbols: [
      { name: 'small', kind: 'function', line: 1, endLine: 3 }, // 复杂度 3
      { name: 'big', kind: 'function', line: 1, endLine: 3 }, // 复杂度 3
    ],
  }]
  const result = computeComplexity(files, [{ path: 'a.ts', text }], { threshold: 2 })
  // 两个函数都复杂度 3，各超 1 → burden 2
  assert.equal(result.burden, 2)
  assert.equal(result.highTotal, 2)
  // 无函数时负担为 0
  const empty = computeComplexity([{ path: 'b.ts', symbols: [] }], [{ path: 'b.ts', text: '' }])
  assert.equal(empty.total, 0)
  assert.equal(empty.average, 0)
  assert.equal(empty.burden, 0)
})

test('排序决胜：复杂度降序、路径与行号升序', () => {
  const mk = (line, complexity) => ({
    text: Array.from({ length: complexity - 1 }, () => 'if (a) { }\n').join(''),
    symbol: { name: 'x', kind: 'function', line, endLine: line + complexity - 1 },
  })
  const files = [
    {
      path: 'b.ts',
      symbols: [{ ...mk(1, 3).symbol, name: 'second' }],
    },
    {
      path: 'a.ts',
      symbols: [
        { ...mk(10, 3).symbol, name: 'first' },
        { ...mk(5, 3).symbol, name: 'third' },
      ],
    },
  ]
  const sources = [
    { path: 'b.ts', text: 'if (a) { }\n'.repeat(3) },
    { path: 'a.ts', text: 'if (a) { }\n'.repeat(12) },
  ]
  const result = computeComplexity(files, sources, { threshold: 2 })
  assert.deepEqual(result.high.map((h) => `${h.path}:${h.name}`), ['a.ts:third', 'a.ts:first', 'b.ts:second'],
    '同复杂度按路径再行号')
})

test('函数数截断：单文件 400 上限与总量 4000 上限', () => {
  // 单文件 401 个函数符号 → 只统计前 400
  const manySymbols = Array.from({ length: 401 }, (_, i) => ({
    name: `f${i}`, kind: 'function', line: i + 1, endLine: i + 1,
  }))
  const oneFile = computeComplexity(
    [{ path: 'a.ts', symbols: manySymbols }],
    [{ path: 'a.ts', text: '\n'.repeat(401) }],
  )
  assert.equal(oneFile.total, 400, '单文件函数上限 400')

  // 11 个文件 × 401 函数 → 总量上限 4000
  const files = Array.from({ length: 11 }, (_, fi) => ({
    path: `f${fi}.ts`,
    symbols: manySymbols,
  }))
  const sources = files.map((f) => ({ path: f.path, text: '\n'.repeat(401) }))
  const capped = computeComplexity(files, sources)
  assert.equal(capped.total, 4000, '总量上限 4000')
})

test('畸形守卫：无路径文件与非法源跳过', () => {
  const result = computeComplexity(
    [null, { path: 42 }, { path: 'a.ts', symbols: [] }, { noPath: true }],
    [null, { path: 42 }, { path: 'a.ts', text: 9 }, 'str', { path: 'b.ts', text: 'x\n' }],
  )
  assert.equal(result.total, 0, '无有效（文件+源码）对参与统计')
  assert.equal(result.max, 0)
})
