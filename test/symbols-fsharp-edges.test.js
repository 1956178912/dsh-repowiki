/**
 * F# 解析器边界补测：遮蔽状态机（指令/嵌套块注释/三引号/转义字符串）
 * 与符号形态（显式 class…end、单行 interface…end、单行 record、整文件
 * module、override/default 成员）。
 *
 * 既有 F# 测试覆盖 namespace/module/type/member/let 主路径；本文件补齐
 * fsharpScan 状态机与 extractFsharp 的未触达分支，全部经导出函数验证。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { extractSymbols } from '../src/symbols.js'
import { fsharpScan } from '../src/symbols.js'

/** 按行切割源码（与主测试同口径）。 */
const linesOf = code => code.split('\n')

// ---------------------------------------------------------------------------
// fsharpScan：遮蔽状态机
// ---------------------------------------------------------------------------

test('fsharpScan：预处理指令行整体掩码', () => {
  const masked = fsharpScan(linesOf([
    '#light',
    '#if DEBUG',
    'let x = 1',
    '#endif',
  ].join('\n')))
  assert.equal(masked[0], ' '.repeat('#light'.length), '指令行替换为等长空白')
  assert.equal(masked[1], ' '.repeat('#if DEBUG'.length))
  assert.equal(masked[2], 'let x = 1', '普通行原样保留')
  assert.equal(masked[3], ' '.repeat('#endif'.length))
})

test('fsharpScan：块注释可嵌套并跨行，闭合后同行代码保留', () => {
  const masked = fsharpScan(linesOf([
    'let a = (* 外层 (* 内层 *) 外层 *) 1',
    'let b = 2',
  ].join('\n')))
  assert.equal(masked[0].slice(0, 'let a = '.length), 'let a = ')
  // 注释段（含嵌套）全部替换为空白，结尾的 " 1" 保留
  assert.ok(/ +1$/.test(masked[0]), '闭合后的代码保留')
  assert.equal(masked[1], 'let b = 2')
})

test('fsharpScan：未闭合块注释延续到下一行', () => {
  const masked = fsharpScan(linesOf([
    'let a = (* 未闭合',
    '仍然在注释里 *) let b = 2',
  ].join('\n')))
  assert.ok(/^(let a = ) +$/.test(masked[0]), '首行注释段掩码')
  assert.ok(/^ +( let b = 2)$/.test(masked[1]), '次行闭合后代码保留')
})

test('fsharpScan：三引号字符串跨行，内容掩码闭合后代码保留', () => {
  const masked = fsharpScan(linesOf([
    'let s = """开始',
    '正文行',
    '结束""" + "tail"',
  ].join('\n')))
  assert.ok(/^(let s = ) +$/.test(masked[0]), '三引号开启后同行掩码')
  assert.equal(masked[1], ' '.repeat('正文行'.length), '字符串体整行掩码')
  // 闭合后的 ` + ` 代码保留；其后的普通字符串掩码为 `"    "`（闭引号保留）
  assert.match(masked[2], /^ +\+ " *"?$/, '闭合后代码保留、普通字符串掩码为空白')
  assert.ok(!masked[2].includes('tail'), '字符串内容不得进入掩码文本')
})

test('fsharpScan：普通字符串的转义成对跳过，未闭合延续到下一行', () => {
  const masked = fsharpScan(linesOf([
    'let a = "a\\"b" + "c',
    'd" + 1',
  ].join('\n')))
  // "a\"b" 中转义引号不成对跳过，闭引号正确识别；"c 未闭合，延续
  assert.match(masked[0], /^let a = " *" \+ " $/, '两段字符串掩码、+ 保留')
  assert.match(masked[1], /^ +" \+ 1$/, '延续行闭引号后代码保留')
})

test('fsharpScan：行注释截断本行', () => {
  const masked = fsharpScan(linesOf(['let a = 1 // 尾随注释', 'let b = 2'].join('\n')))
  assert.equal(masked[0], 'let a = 1 ', '注释后截断')
  assert.equal(masked[1], 'let b = 2')
})

// ---------------------------------------------------------------------------
// extractFsharp：符号形态边界
// ---------------------------------------------------------------------------

test('extractFsharp：单行 interface…end 与显式 class…end 范围', () => {
  const code = [
    'type IShape = interface abstract member Area : unit -> float end',
    '',
    'type Circle = class',
    '    member this.Radius : float = 0.0',
    'end',
    '',
    'let top = 0',
  ].join('\n')
  const symbols = extractSymbols(code, 'fsharp')
  const byName = new Map(symbols.map(s => [s.name, s]))
  const ishape = byName.get('IShape')
  assert.equal(ishape.kind, 'interface', 'interface 关键字优先于 type')
  assert.equal(ishape.endLine, 1, '单行声明（含 end 关键字）止于本行')
  const circle = byName.get('Circle')
  assert.equal(circle.kind, 'class')
  assert.equal(circle.endLine, 5, '显式 class 体止于独立 end 行')
  assert.equal(byName.get('Radius').parent, 'Circle')
  assert.equal(byName.get('Radius').kind, 'method')
  assert.equal(byName.get('top').kind, 'variable')
})

test('extractFsharp：单行 record 以 `}` 收尾止于本行', () => {
  const code = [
    'type Point = { X: int; Y: int }',
    'let origin = { X = 0; Y = 0 }',
  ].join('\n')
  const symbols = extractSymbols(code, 'fsharp')
  const byName = new Map(symbols.map(s => [s.name, s]))
  const point = byName.get('Point')
  assert.equal(point.kind, 'type', '无 class/interface 关键字记 type')
  assert.equal(point.endLine, 1, '行尾 `}` 即类型体结束')
  assert.equal(byName.get('origin').kind, 'variable', 'let 无参数记 variable')
})

test('extractFsharp：无 `=` 的整文件 module 与嵌套 module 块', () => {
  const code = [
    'module TopLevel',
    '',
    'let shared = 1',
    '',
    'module Nested =',
    '    let inner = 2',
    '',
    'let after = 3',
  ].join('\n')
  const symbols = extractSymbols(code, 'fsharp')
  const byName = new Map(symbols.map(s => [s.name, s]))
  const top = byName.get('TopLevel')
  assert.equal(top.kind, 'class')
  assert.equal(top.endLine, 8, '无 = 的整文件 module 延伸到文件尾')
  assert.equal(byName.get('shared').parent, 'TopLevel')
  const nested = byName.get('Nested')
  assert.equal(nested.parent, 'TopLevel', '嵌套 module 挂父容器')
  assert.equal(nested.endLine, 7, '= 内联 module 按缩进块结束')
  assert.equal(byName.get('inner').parent, 'Nested')
})

test('extractFsharp：override/default 成员按方法归属', () => {
  const code = [
    'type Base =',
    '    abstract member Speak : unit -> unit',
    '    member this.Other() = ()',
    'type Impl =',
    '    override this.Speak() = ()',
    '    default this.Fallback() = ()',
    '    member this.Tail() = ()',
  ].join('\n')
  const symbols = extractSymbols(code, 'fsharp')
  const baseSpeak = symbols.filter(s => s.name === 'Speak' && s.parent === 'Base')[0]
  assert.ok(baseSpeak, 'abstract member Speak 归属声明类')
  assert.equal(baseSpeak.kind, 'method')
  const implSpeak = symbols.filter(s => s.name === 'Speak' && s.parent === 'Impl')[0]
  assert.ok(implSpeak, 'override 形态的 Speak 归属 Impl')
  assert.equal(implSpeak.kind, 'method')
  const fallback = symbols.filter(s => s.name === 'Fallback')[0]
  assert.ok(fallback && fallback.parent === 'Impl', 'default 形态的方法归属 Impl')
  assert.equal(fallback.kind, 'method')
})

test('extractFsharp：块注释与字符串中的符号声明不登记', () => {
  const code = [
    '(* type Fake = { A: int } *)',
    'let real = (* type Inner = *) 1',
    'let s = "type StringType = class"',
  ].join('\n')
  const symbols = extractSymbols(code, 'fsharp')
  const names = symbols.map(s => s.name)
  assert.ok(!names.includes('Fake'), '块注释内的类型不登记')
  assert.ok(!names.includes('Inner'), '行内块注释内的类型不登记')
  assert.ok(!names.includes('StringType'), '字符串内的类型不登记')
  assert.ok(names.includes('real'))
})
