/**
 * 多语言遮蔽状态机边界补测：Groovy（跨行 `/*…*\/` 块注释、三引号与
 * 未闭合普通字符串）、HCL（跨行块注释）、Haskell（字符字面量的转义、
 * 闭合与未闭合跨行）、Shell（双引号内的反斜杠转义与未闭合引号延续）。
 *
 * 这些语言共享"块注释/字符串跨行续接"的状态机形态；既有测试覆盖单行
 * 形态，本文件补齐跨行与转义分支（全部经导出的 scan 函数直接验证）。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { extractSymbols, groovyScan, haskellScan, shellScan } from '../src/symbols.js'

// ---------------------------------------------------------------------------
// Groovy：块注释与字符串的跨行续接
// ---------------------------------------------------------------------------

test('groovyScan：跨行块注释续接到闭合，此后代码保留', () => {
  const masked = groovyScan([
    'def a = 1 /* 块注释开始',
    '注释继续 */ def b = 2',
  ])
  assert.match(masked[0], /^def a = 1 +$/, '块注释开启后同行掩码')
  assert.match(masked[1], /^ +def b = 2$/, '次行闭合后代码保留')
})

test('groovyScan：三引号字符串跨行、转义成对跳过', () => {
  const masked = groovyScan([
    'def s = """开始',
    '正文 \\" 转义',
    '结束""" + "tail"',
  ])
  // 三引号在掩码里保留为引号字符，内容替换为空白
  assert.match(masked[0], /^def s = """ +$/)
  assert.match(masked[1], /^ +$/, '字符串体整行掩码')
  // 三引号闭合后 ` + ` 保留，后续普通字符串同样掩码
  assert.match(masked[2], /^ +""" \+ " *"?$/)
})

test('groovyScan：未闭合普通字符串延续到下一行', () => {
  const masked = groovyScan([
    "def t = 'abc",
    "def' after",
  ])
  assert.match(masked[0], /^def t = ' +$/, '开引号后掩码到行尾')
  assert.match(masked[1], /^ +' after$/, '延续行闭引号后代码保留')
})

// ---------------------------------------------------------------------------
// HCL：跨行块注释
// ---------------------------------------------------------------------------

test('HCL：跨行块注释中的资源声明不登记，其后代码正常', () => {
  const code = [
    '/* 旧资源说明',
    'resource "aws_instance" "legacy" {} */',
    'resource "aws_instance" "web" {',
    '  ami = "ami-123"',
    '}',
  ].join('\n')
  const symbols = extractSymbols(code, 'hcl')
  const names = symbols.map(s => s.name)
  assert.ok(!names.includes('aws_instance.legacy'), '块注释内的资源不登记')
  assert.ok(names.includes('aws_instance.web'), '注释后的资源正常登记')
})

// ---------------------------------------------------------------------------
// Haskell：字符字面量的转义、闭合与未闭合跨行
// ---------------------------------------------------------------------------

test('haskellScan：字符字面量的转义与未闭合跨行', () => {
  const masked = haskellScan([
    "tag = 'a'",
    "esc = '\\n'",
    "weird = '\\",
    "x' rest",
  ])
  // 字符字面量的单引号保留在掩码里，内容替换为空白
  assert.match(masked[0], /^tag = ' '$/, "闭合字符字面量 'a' 掩码")
  assert.match(masked[1], /^esc = ' {2}'$/, '转义字符 \\n 成对跳过并掩码')
  // 未闭合字符延续到下一行，闭引号后代码保留
  assert.match(masked[2], /^weird = '  +$/)
  assert.match(masked[3], /^ +' rest$/)
})

// ---------------------------------------------------------------------------
// Shell：双引号内的反斜杠转义与未闭合引号延续
// ---------------------------------------------------------------------------

test('shellScan：双引号内的反斜杠转义成对跳过', () => {
  const out = shellScan(['echo "a\\"b" tail'])
  // 转义引号不当闭引号：字符串在真正的闭引号处结束，tail 保留为代码
  assert.match(out[0].masked, /^echo " +" tail$/, '字符串段掩码、转义与闭引号成对处理')
  assert.match(out[0].code, /echo "a\\"b" tail/)
})

test('shellScan：未闭合双引号延续到下一行', () => {
  const out = shellScan(['x="unclosed', 'rest" cmd'])
  assert.match(out[0].masked, /^x=" +$/, '开引号后掩码到行尾')
  assert.match(out[1].masked, /^ +" cmd$/, '延续行闭引号后代码保留')
})
