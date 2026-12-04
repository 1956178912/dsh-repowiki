/**
 * 正则字面量遮蔽（真实缺陷修复，解析器 v68）：`/…/` 字面量内容此前
 * 未被遮蔽，`\b(?:enum)` 的 `b(` 被调用点提取当作 `b()` 调用点——
 * 本仓库 symbols.js 自身一度有 12+ 处此类噪声（unresolved −42%）。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { extractCalls } from '../src/callgraph.js'

const bareSyms = [{ name: 'f', kind: 'function', line: 1, endLine: 3 }]

test('正则字面量内的 \\b(?: 不再产生 b() 调用点', () => {
  const src = 'const re = /\\b(?:enum|annotation|value)\\b/.test(tm.groups.mods)'
  const { sites } = extractCalls(src, [], 'javascript')
  assert.deepEqual(sites.map(s => s.name), ['test'], '只保留真实的 .test 调用')
})

test('正则转义与字符类内的斜杠正确闭合', () => {
  for (const src of [
    'const re = /a\\/b\\//.test(s)',
    'const re = /[a/b]/.test(s)',
    'const re = /^\\d+$/gm.test(n)',
  ]) {
    const { sites } = extractCalls(src, [], 'javascript')
    assert.deepEqual(sites.map(s => s.name), ['test'], JSON.stringify(src))
  }
})

test('除法不被误当正则遮蔽', () => {
  const src = ['function f() {', '  const x = a / b / c', '  const y = (a + b) / 2', '  const z = arr[0] / 2', '}'].join('\n')
  const { sites } = extractCalls(src, bareSyms, 'javascript')
  assert.equal(sites.length, 0, '除法两侧的操作数不产生调用点')
})

test('return 与表达式起点的正则被遮蔽', () => {
  const src = 'function f() { return /re/.test(s) }'
  const { sites } = extractCalls(src, bareSyms, 'javascript')
  assert.deepEqual(sites.map(s => s.name), ['test'])
  const ternary = 'const k = ok ? /a/ : /b/'
  assert.equal(extractCalls(ternary, [], 'javascript').sites.length, 0, '三元两支正则都被遮蔽')
  const obj = 'const o = { key: /value/ }'
  assert.equal(extractCalls(obj, [], 'javascript').sites.length, 0, '对象字面量值位置的正则被遮蔽')
})

test('正则后的真实方法调用保留', () => {
  const src = 'const t = /re/gi.test(s)'
  const { sites } = extractCalls(src, [], 'javascript')
  assert.deepEqual(sites.map(s => s.name), ['test'], '标志位字母不产生假调用')
})

test('行首正则与多正则同行', () => {
  const src = '/^\\d+$/.test(n) || /\\w+/.test(m)'
  const { sites } = extractCalls(src, [], 'javascript')
  assert.deepEqual(sites.map(s => s.name).sort(), ['test', 'test'], '两处 .test 都是真实调用')
})

test('真实 b() 调用不受影响', () => {
  const src = ['function f() {', '  b()', '}', 'function b() {}'].join('\n')
  const syms = [
    { name: 'f', kind: 'function', line: 1, endLine: 3 },
    { name: 'b', kind: 'function', line: 4, endLine: 4 },
  ]
  const { sites } = extractCalls(src, syms, 'javascript')
  assert.deepEqual(sites.map(s => s.name), ['b'], '真实 b() 调用保留')
})

test('非 JS 语言的除法不受影响', () => {
  const src = 'x = a / b / c'
  assert.equal(extractCalls(src, [], 'python').sites.length, 0)
  assert.equal(extractCalls(src, [], 'go').sites.length, 0)
  assert.equal(extractCalls(src, [], 'csharp').sites.length, 0)
})

test('字符串与模板里的正则形态仍是字符串内容', () => {
  const src = 'const s = "/\\\\b(?:x)/.test(y)"'
  const { sites } = extractCalls(src, [], 'javascript')
  assert.equal(sites.length, 0, '字符串内的正则文本被引号遮蔽覆盖')
})
