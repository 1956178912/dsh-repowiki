/**
 * C++ 解析器边界补测：cppTerminator 的字符串/注释/分号终止判定与
 * cppScanFunctions 的裸调用跳过、类外限定构造器与 60 行窗口上限。
 *
 * 既有 C/C++ 测试覆盖类型/方法/构造/析构/多行签名/static 主路径；
 * 本文件补齐终止符扫描器的状态分支与函数扫描的边界判定。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { extractSymbols } from '../src/symbols.js'

test('C++：签名中字符串里的花括号不终止体配平', () => {
  const code = [
    'class Logger {',
    'public:',
    '    Logger() : msg("born {ok}") {}',
    '};',
  ].join('\n')
  const symbols = extractSymbols(code, 'cpp')
  const ctor = symbols.filter(s => s.name === 'Logger' && s.parent === 'Logger')[0]
  assert.ok(ctor, '类内构造器登记')
  assert.equal(ctor.endLine, 3, '字符串内的 { 不被当作体起点，体止于本行')
})

test('C++：签名行尾随行注释、体在下一行时仍建边', () => {
  const code = [
    'int compute() // primary entry',
    '{',
    '    return 0;',
    '}',
  ].join('\n')
  const symbols = extractSymbols(code, 'cpp')
  const compute = symbols.filter(s => s.name === 'compute')[0]
  assert.ok(compute, '行注释截断签名行后，体从下一行 { 起算')
  assert.equal(compute.kind, 'function')
  assert.equal(compute.endLine, 4)
})

test('C++：分号终止的原型与定义各登记，原型止于声明行', () => {
  const code = [
    'int add(int a, int b);',
    'int add(int a, int b) {',
    '    return a + b;',
    '}',
  ].join('\n')
  const adds = symbols => symbols.filter(s => s.name === 'add')
  const symbols = extractSymbols(code, 'cpp')
  const list = adds(symbols)
  assert.equal(list.length, 2, '原型与定义各登记一次')
  assert.equal(list[0].endLine, 1, '原型按分号终止，止于声明行')
  assert.equal(list[1].endLine, 4, '定义按块配平')
  assert.equal(list[0].kind, 'function')
})

test('C++：类外限定构造器归属类，裸调用不登记', () => {
  const code = [
    'class Outer {',
    'public:',
    '    Outer();',
    '};',
    'Outer::Outer() {',
    '}',
    'invoke();',
  ].join('\n')
  const symbols = extractSymbols(code, 'cpp')
  const outers = symbols.filter(s => s.name === 'Outer')
  assert.equal(outers.length, 3, '类型 + 声明 + 类外定义')
  const qualifiedCtor = outers[2]
  assert.equal(qualifiedCtor.parent, 'Outer', 'Outer::Outer 归属 Outer')
  assert.equal(qualifiedCtor.line, 5)
  assert.equal(qualifiedCtor.endLine, 6)
  assert.ok(!symbols.some(s => s.name === 'invoke'), '无返回类型的裸调用不登记')
})

test('C++：60 行内找不到终止符的签名不登记', () => {
  // 终止符扫描窗口为 60 行：参数列表跨 61 行的极端签名拿不到体起点
  const params = Array.from({ length: 61 }, (_, i) => `    int p${i},`)
  const code = [
    'void many(',
    ...params,
    ') {',
    '}',
  ].join('\n')
  const symbols = extractSymbols(code, 'cpp')
  assert.ok(!symbols.some(s => s.name === 'many'), '超窗口签名不得登记')
})
