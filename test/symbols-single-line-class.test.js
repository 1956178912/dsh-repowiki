/**
 * Java/C# 单行 class/interface 的成员登记（真实缺口修复，解析器 v67）：
 * `class D { void run() { … } }` 与 `interface Opts { void run(); }` 的
 * 单行形态此前只提类型不提成员，签名/方法头被调用提取当作模块级
 * 调用点产生假边（多行形态自 v66 正常）。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { extractSymbols } from '../src/symbols.js'
import { extractCallSites } from '../src/callgraph.js'

test('Java：单行 class 方法登记且无假调用点', () => {
  const src = 'class D { void run() { return 1 } }'
  const syms = extractSymbols(src, 'java')
  assert.deepEqual(syms.map(s => [s.kind, s.name, s.line, s.endLine, s.parent]), [
    ['class', 'D', 1, 1, undefined],
    ['method', 'run', 1, 1, 'D'],
  ])
  const sites = extractCallSites(src, syms, 'java')
  assert.ok(!sites.some(s => s.name === 'run'), '已登记的方法头不再是调用点')
})

test('Java：单行 interface 的多个方法签名序列登记', () => {
  const syms = extractSymbols('interface Opts { void run(); int compute(String a, int b); }', 'java')
  assert.deepEqual(syms.map(s => [s.kind, s.name, s.endLine, s.parent]), [
    ['interface', 'Opts', 1, undefined],
    ['method', 'run', 1, 'Opts'],
    ['method', 'compute', 1, 'Opts'],
  ])
})

test('Java：单行 class 的抽象方法签名（分号切分）与 public 标记', () => {
  const syms = extractSymbols('class D { public void run(); protected void go(); }', 'java')
  const byName = Object.fromEntries(syms.filter(s => s.kind === 'method').map(s => [s.name, s]))
  assert.deepEqual(byName.run, { name: 'run', kind: 'method', line: 1, endLine: 1, exported: true, parent: 'D' })
  assert.equal(byName.go.exported, false, 'protected 不标记导出')
})

test('Java：字段与非成员形态不误登记', () => {
  assert.deepEqual(
    extractSymbols('class D { int MAX = 3; }', 'java').map(s => s.name),
    ['D'],
  )
  assert.deepEqual(
    extractSymbols('class D {}', 'java').map(s => s.name),
    ['D'],
  )
})

test('Java：开启行单行方法 + 后续行方法共存', () => {
  const syms = extractSymbols('class D { void run() { return 1 }\n  void go() {}\n}', 'java')
  assert.deepEqual(syms.filter(s => s.kind === 'method').map(s => [s.name, s.line]), [
    ['go', 2],
    ['run', 1],
  ])
})

test('C#：单行 class 方法与构造器登记', () => {
  const src = 'class E { public E() { } public int Go() { return 1 } }'
  const syms = extractSymbols(src, 'csharp')
  assert.deepEqual(syms.map(s => [s.kind, s.name, s.parent]), [
    ['class', 'E', undefined],
    ['method', 'E', 'E'],
    ['method', 'Go', 'E'],
  ])
  const sites = extractCallSites(src, syms, 'csharp')
  assert.ok(!sites.some(s => s.name === 'Go'), '已登记的方法头不再是调用点')
})

test('C#：单行 interface 方法签名序列登记', () => {
  const syms = extractSymbols('interface Opts { void Run(); int Compute(string a, int b); }', 'csharp')
  assert.deepEqual(syms.map(s => [s.kind, s.name, s.parent]), [
    ['interface', 'Opts', undefined],
    ['method', 'Run', 'Opts'],
    ['method', 'Compute', 'Opts'],
  ])
})

test('Java/C#：多行形态保持既有行为（v66 回归保险）', () => {
  assert.deepEqual(
    extractSymbols('class D {\n  void run() {}\n}', 'java').map(s => [s.name, s.line, s.endLine]),
    [['D', 1, 3], ['run', 2, 2]],
  )
  assert.deepEqual(
    extractSymbols('interface Opts {\n  void run();\n}', 'java').map(s => s.name),
    ['Opts', 'run'],
  )
  assert.deepEqual(
    extractSymbols('class E {\n  void Run() {}\n}', 'csharp').map(s => s.name),
    ['E', 'Run'],
  )
})
