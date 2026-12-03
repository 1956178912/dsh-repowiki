/**
 * Scala 解析器边界补测：多行声明头中的字符串（转义与花括号内容）、
 * 尾随行注释与括号深度跟踪。
 *
 * 既有 Scala 测试覆盖单行声明、多行参数子句与表达式体；本文件补齐
 * scalaScanTerminatorLine 的字符串/注释状态分支。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { extractSymbols } from '../src/symbols.js'

test('Scala：多行声明头中的字符串转义、串内花括号与行注释不误判结束符', () => {
  const code = [
    'class Parser(',
    '    name: String = "a\\"b",',
    '    grammar: String = "template {"',
    ') { // 主构造器',
    '  def parse(input: String): Int = 0',
    '}',
  ].join('\n')
  const symbols = extractSymbols(code, 'scala')
  const parser = symbols.filter(s => s.name === 'Parser')[0]
  assert.ok(parser, '多行声明头解析成功')
  assert.equal(parser.kind, 'class')
  assert.equal(parser.endLine, 6, '块止于闭合花括号行')
  const parse = symbols.filter(s => s.name === 'parse')[0]
  assert.equal(parse.parent, 'Parser')
  assert.equal(parse.endLine, 5)
})

test('Scala：声明头续行中的行注释不截断参数列表', () => {
  const code = [
    'class Service( // 主构造器注释',
    '    x: Int,',
    '    y: Int',
    ') {',
    '  def run(): Int = x + y',
    '}',
  ].join('\n')
  const symbols = extractSymbols(code, 'scala')
  const service = symbols.filter(s => s.name === 'Service')[0]
  assert.ok(service, '行注文释不阻断声明头续接')
  assert.equal(service.endLine, 6)
})
