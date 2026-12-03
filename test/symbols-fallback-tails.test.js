/**
 * 符号提取器的"兜底尾巴"行为契约：各扫描器在搜索目标（配对的 end、
 * 终结分号、闭引号、转置判定前的非空白字符）耗尽搜索窗口或文件尾时的
 * 保守退路。
 *
 * 这些 return 分支位于扫描循环之后，既有测试的完整源码总是在循环内
 * 命中目标，兜底分支从未执行；本文件以最小夹具逐一触发，断言"不抛错、
 * 范围退回起点或文件尾、幸存符号仍登记"三条契约。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { extractSymbols } from '../src/symbols.js'

/** 取符号名 → 符号映射。 */
const byNameOf = symbols => new Map(symbols.map(s => [s.name, s]))

// ---------------------------------------------------------------------------
// 块/声明结束扫描器的窗口耗尽兜底
// ---------------------------------------------------------------------------

test('Nim：type 块的成员缩进延伸到文件尾（nimBlockEnd 循环耗尽）', () => {
  // 最后一个成员之后没有 dedent 行：块结束兜底为文件尾
  const code = [
    'type',
    '  A = int32',
    '  B = int64',
  ].join('\n')
  const symbols = extractSymbols(code, 'nim')
  const byName = byNameOf(symbols)
  assert.ok(byName.get('A'), '缩进成员仍登记')
  assert.ok(byName.get('B'), '末位成员仍登记')
  // 末位成员的结束行兜底为文件尾（其后无任何行）
  assert.equal(byName.get('B').endLine, 3)
})

test('Ada：声明头窗口内无 is/分号时退回起始行', () => {
  // 单行截断声明：headerEnd 兜底为起始行，符号仍按起始行登记
  const symbols = extractSymbols('procedure P', 'ada')
  const p = byNameOf(symbols).get('P')
  assert.ok(p, '截断子程序仍登记')
  assert.equal(p.endLine, 1, '头兜底退回起始行')
})

test('Ada：record 类型找不到 end record; 时退回起始行', () => {
  const code = [
    'type T is record',
    '  a: Integer;',
  ].join('\n')
  const symbols = extractSymbols(code, 'ada')
  const t = byNameOf(symbols).get('T')
  assert.ok(t, 'record 类型仍登记')
  assert.equal(t.endLine, 1, '缺 end record; 时退回起始行')
})

test('Ada：单行 body（声明与 end 同行）不入栈', () => {
  // `procedure P is begin null; end P;` 全在一行：按单行 body 收尾
  const symbols = extractSymbols('procedure P is begin null; end P;', 'ada')
  const p = byNameOf(symbols).get('P')
  assert.ok(p, '单行 body 子程序仍登记')
  assert.equal(p.endLine, 1, '单行 body 按声明行收尾')
  // 单行 body 不入栈：文件内再无其他单元，登记数应为 1
  assert.equal(symbols.length, 1)
})

test('Verilog：声明头无终结分号时退回起始行', () => {
  // 截断的 module 头：终结符搜索耗尽（文件尾），按起始行收尾
  const symbols = extractSymbols('module m', 'verilog')
  const m = byNameOf(symbols).get('m')
  assert.ok(m, '无分号的 module 仍登记')
  assert.equal(m.endLine, 1, '终结符兜底退回起始行')
})

test('Verilog：挂起的 function 被下一个子程序声明关闭', () => {
  // 缺 endfunction 的 f 一直挂起在栈上，直到 function g 出现被关闭
  const code = [
    'module m;',
    'function f;',
    'reg a;',
    'function g;',
    'reg b;',
    'endfunction',
    'endmodule',
  ].join('\n')
  const symbols = extractSymbols(code, 'verilog')
  const byName = byNameOf(symbols)
  assert.ok(byName.get('m'), 'module 仍登记')
  const f = byName.get('f')
  const g = byName.get('g')
  assert.ok(f, '未关闭的 function 仍登记')
  assert.ok(g, '后续 function 仍登记')
  // f 的结束行被后续声明回填为声明头（1-based），不越界、不延伸到 g 之后
  assert.equal(f.endLine, 2, '挂起子程序按声明头收尾')
  assert.equal(g.endLine, 6, 'g 正常按 endfunction 收尾')
})

// ---------------------------------------------------------------------------
// 终结符/方法范围扫描器的窗口耗尽兜底
// ---------------------------------------------------------------------------

test('ObjC：@property 无终结分号时退回起始行', () => {
  const code = [
    '@interface A : NSObject',
    '@property NSString *name',
    '@end',
  ].join('\n')
  const symbols = extractSymbols(code, 'objc')
  const byName = byNameOf(symbols)
  assert.ok(byName.get('A'), '@interface 仍登记')
  // 属性名提取跨行拼接声明头：20 行窗口内无分号 → 退回属性行
  const name = byName.get('name')
  assert.ok(name, '无分号的 @property 仍登记')
  assert.equal(name.endLine, 2, '属性范围退回属性行')
})

test('ObjC：方法无分号无方法体时退回方法行', () => {
  const code = [
    '@implementation View',
    '- (void)draw',
  ].join('\n')
  const symbols = extractSymbols(code, 'objc')
  const byName = byNameOf(symbols)
  assert.ok(byName.get('View'), '未闭合实现仍登记')
  const draw = byName.get('draw')
  assert.ok(draw, '无体方法仍登记')
  assert.equal(draw.endLine, 2, '方法范围退回方法行')
})

// ---------------------------------------------------------------------------
// 字符串段扫描器的未闭合兜底（closed:false）
// ---------------------------------------------------------------------------

test('OCaml / Haskell / Nix：未闭合普通字符串兜底不崩', () => {
  const ocaml = extractSymbols('let s = "tail', 'ocaml')
  assert.ok(byNameOf(ocaml).get('s'), 'OCaml 未闭合字符串不崩，绑定仍登记')
  const haskell = extractSymbols('s = "tail', 'haskell')
  assert.ok(byNameOf(haskell).get('s'), 'Haskell 未闭合字符串不崩，定义仍登记')
  // Nix 绑定本身不登记：契约是不抛错、返回数组
  const nix = extractSymbols('let x = "tail', 'nix')
  assert.ok(Array.isArray(nix), 'Nix 未闭合字符串不崩')
})

// ---------------------------------------------------------------------------
// Haskell 值级声明的防御分支
// ---------------------------------------------------------------------------

test('Haskell：保留字开头的值定义不登记，无法识别的顶层行安全跳过', () => {
  // `type role = Int`：类型级正则不匹配（role 被组消费后需大写名），
  // 值级命中但名称是定义保留字 → 返回空数组
  const defKeyword = extractSymbols('type role = Int', 'haskell')
  assert.deepEqual(defKeyword, [], '保留字开头的定义不登记任何符号')
  // standalone deriving：无 = 的顶层行，值级返回 null
  const deriving = extractSymbols('deriving instance Eq A', 'haskell')
  assert.deepEqual(deriving, [], '无法识别的顶层行不登记')
})

// ---------------------------------------------------------------------------
// MATLAB 转置判定与字符串兜底
// ---------------------------------------------------------------------------

test('MATLAB：缩进行首单引号前全是空白时按字符串处理', () => {
  // 引号前只有空格：转置判定循环耗尽返回 false → 开字符串；
  // 未闭合字符串延伸到行尾/文件尾，函数登记不受影响
  const code = [
    'function r = f()',
    "    'leading unterminated",
  ].join('\n')
  const symbols = extractSymbols(code, 'matlab')
  const f = byNameOf(symbols).get('f')
  assert.ok(f, '引号前全空白的行按字符串开头，函数仍登记')
  assert.equal(f.endLine, 1, '未闭合字符串不影响函数范围')
})
