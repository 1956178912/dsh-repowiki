/**
 * JS/TS class 表达式的符号提取（真实缺口修复，解析器 v67）：
 * `const A = class {…}` / `const B = class Inner {…}` /
 * `const C = class extends Base {…}` 此前整体不进符号表，
 * 方法体的调用提取把它当模块级调用点产生假边。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { extractSymbols } from '../src/symbols.js'
import { extractCallSites } from '../src/callgraph.js'

test('匿名 class 表达式：名取绑定名，方法进符号表', () => {
  const syms = extractSymbols([
    'const A = class {',
    '  run() { return 1 }',
    '}',
  ].join('\n'), 'javascript')
  assert.deepEqual(syms.map(s => [s.kind, s.name, s.line, s.endLine]), [
    ['class', 'A', 1, 3],
    ['method', 'run', 2, 2],
  ])
})

test('匿名 class 表达式单行形态：开启行方法登记且无假调用点', () => {
  const src = 'const A = class { run() { return 1 } };'
  const syms = extractSymbols(src, 'javascript')
  assert.deepEqual(syms.map(s => [s.kind, s.name, s.line]), [['class', 'A', 1], ['method', 'run', 1]])
  const sites = extractCallSites(src, syms, 'javascript')
  assert.ok(!sites.some(s => s.name === 'run'), '已登记的方法头不再是调用点')
})

test('具名 class 表达式：名取 class 后的名字而非绑定名', () => {
  const syms = extractSymbols('const B = class Inner { go() {} };', 'typescript')
  assert.deepEqual(syms.map(s => [s.kind, s.name]), [['class', 'Inner'], ['method', 'go']])
})

test('匿名继承：class extends Base 的名取绑定名', () => {
  const syms = extractSymbols('const C = class extends Base { go() {} };', 'javascript')
  assert.deepEqual(syms.map(s => [s.kind, s.name]), [['class', 'C'], ['method', 'go']])
})

test('let/var 绑定与裸赋值（无声明关键字）均支持', () => {
  assert.deepEqual(
    extractSymbols('let D = class { go() {} };', 'javascript').map(s => s.name),
    ['D', 'go'],
  )
  assert.deepEqual(
    extractSymbols('handler = class { go() {} };', 'javascript').map(s => s.name),
    ['handler', 'go'],
  )
})

test('反例：classify/classical 等非 class 标识符不误登记', () => {
  for (const src of [
    'const x = classify(a);',
    'const y = classical();',
    'const z = something;',
    'const w = classed;',
  ]) {
    const syms = extractSymbols(src, 'javascript')
    assert.equal(syms.filter(s => s.kind === 'class').length, 0, JSON.stringify(src))
  }
})

test('既有 class 语句与导出语义保持不变', () => {
  assert.deepEqual(
    extractSymbols('class E { run() {} }', 'javascript').map(s => [s.name, s.kind]),
    [['E', 'class'], ['run', 'method']],
  )
  const exported = extractSymbols('export const F = class { go() {} };', 'javascript')
  assert.equal(exported[0].name, 'F')
  assert.equal(exported[0].exported, true, 'export const 的 class 表达式标记导出')
  const plain = extractSymbols('const G = class { go() {} };', 'javascript')
  assert.equal(plain[0].exported, false)
})
