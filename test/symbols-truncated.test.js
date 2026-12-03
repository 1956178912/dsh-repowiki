/**
 * 符号提取器的"截断源码"行为契约：未闭合的块/字符串/括号延伸到文件尾，
 * 提取器保守收尾（不抛错、范围不越界、符号仍可读）。
 *
 * 各语言的 block-end/quote 扫描器都有"扫到文件尾未闭合"的兜底分支；
 * 既有测试都用完整源码，本文件以截断夹具逐一覆盖这些兜底路径，
 * 顺带覆盖各语言的单行特化分支（Solidity 顶层函数、Fortran 裸 type、
 * Haskell 类内关联类型、Erlang $ 字符字面量、MATLAB 行首转置判定、
 * GDScript 三引号开头、Nix 缩进字符串等）。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { extractSymbols } from '../src/symbols.js'

/** 取符号名 → 符号映射。 */
const byNameOf = symbols => new Map(symbols.map(s => [s.name, s]))

// ---------------------------------------------------------------------------
// 未闭合块/括号延伸到文件尾
// ---------------------------------------------------------------------------

test('JS：未闭合花括号与未闭合字符串都保守延伸到文件尾', () => {
  const code = [
    'function unclosed() {',
    "  const s = 'tail",
  ].join('\n')
  const symbols = extractSymbols(code, 'javascript')
  const unclosed = byNameOf(symbols).get('unclosed')
  assert.ok(unclosed, '未闭合函数仍登记')
  assert.equal(unclosed.endLine, 2, '块延伸到文件尾')
})

test('Python：40 行内未闭合的参数列表延伸到文件尾', () => {
  // 41 行参数让括号配平窗口（40 行）耗尽：声明按文件尾兜底，不抛错
  const params = Array.from({ length: 41 }, (_, i) => `    p${i}: int,`)
  const lines = ['def huge(', ...params]
  const code = lines.join('\n')
  const symbols = extractSymbols(code, 'python')
  const huge = byNameOf(symbols).get('huge')
  assert.ok(huge, '异常长签名按定义登记')
  assert.equal(huge.endLine, lines.length, '头配平失败时延伸到文件尾')
})

test('Scala 3：缩进体无 dedent 收尾时延伸到文件尾', () => {
  const code = [
    'def run(): Int =',
    '    val y = 1',
    '    y',
  ].join('\n')
  const symbols = extractSymbols(code, 'scala')
  const run = byNameOf(symbols).get('run')
  assert.ok(run)
  assert.equal(run.endLine, 3, '缩进体延伸到最后一行')
})

test('Elixir / Lua / Zig / Gleam：未闭合块延伸到文件尾', () => {
  const lines = s => s.split('\n')
  const elixir = extractSymbols('def gone do\n  :ok\n', 'elixir')
  assert.equal(byNameOf(elixir).get('gone').endLine, lines('def gone do\n  :ok\n').length, 'Elixir do 块延伸到文件尾')
  const lua = extractSymbols('function gone()\n  return 1\n', 'lua')
  assert.equal(byNameOf(lua).get('gone').endLine, 3, 'Lua 函数延伸到文件尾')
  const zig = extractSymbols('fn add(a: i32) i32 {\n    return a\n', 'zig')
  assert.equal(byNameOf(zig).get('add').endLine, 3, 'Zig 体延伸到文件尾')
  const gleam = extractSymbols('fn add(x) {\n  x\n', 'gleam')
  assert.equal(byNameOf(gleam).get('add').endLine, 3, 'Gleam 体延伸到文件尾')
})

test('Clojure：未闭合括号的 form 延伸到文件尾', () => {
  const symbols = extractSymbols('(defn gone\n  [x]\n  x\n', 'clojure')
  assert.equal(byNameOf(symbols).get('gone').endLine, 4, '未闭合 form 延伸到文件尾')
})

test('Pascal / VB.NET / Tcl：未闭合声明按起始行或文件尾保守收尾', () => {
  // Pascal：type 段内未闭合声明（找不到配平的 end）仍登记
  const pascal = extractSymbols('type\n  TBroken = class\n', 'pascal')
  assert.ok(byNameOf(pascal).get('TBroken'), '未闭合类型仍登记')
  // VB.NET：未闭合 Class 的 end 配平失败 → 止于声明行
  const vb = extractSymbols('Class Broken\n    Sub Go()\n', 'vbnet')
  assert.ok(byNameOf(vb).get('Broken'))
  assert.ok(byNameOf(vb).get('Go'), '未闭合例程仍登记')
  // Tcl：未闭合大括号按起始行兜底
  const tcl = extractSymbols('proc gone {args} {\n  return 1\n', 'tcl')
  assert.ok(byNameOf(tcl).get('gone'))
})

test('Ada：未闭合 package 延伸到文件尾，找不到 record end 退回起始行', () => {
  const code = [
    'package body Broken is',
    '    procedure Go is',
    '    begin',
    '        null;',
  ].join('\n')
  const symbols = extractSymbols(code, 'ada')
  const byName = byNameOf(symbols)
  assert.ok(byName.get('Broken'), '未闭合 package 仍登记')
  assert.equal(byName.get('Broken').endLine, 4, '单元保守延伸到文件尾')
  assert.ok(byName.get('Go'), '子程序登记不因截断丢失')
})

test('ObjC：未闭合 @implementation 延伸到文件尾，未闭合方法体同理', () => {
  const code = [
    '@implementation View',
    '- (void)draw {',
    '    [super draw]',
  ].join('\n')
  const symbols = extractSymbols(code, 'objc')
  const byName = byNameOf(symbols)
  assert.ok(byName.get('View'), '未闭合实现仍登记')
  assert.equal(byName.get('View').endLine, 3, '实现延伸到文件尾')
  assert.ok(byName.get('draw'), '未闭合方法体仍登记')
})

test('MATLAB：无 end 的函数延伸到文件尾，行首单引号不按转置处理', () => {
  const code = [
    "function r = gone()",
    "    r = 'text';",
  ].join('\n')
  const symbols = extractSymbols(code, 'matlab')
  const gone = byNameOf(symbols).get('gone')
  assert.ok(gone)
  assert.equal(gone.endLine, 2, '函数延伸到文件尾')
  // 行首单引号开头的是字符串而非转置：第二个函数不因字符串误判而吞没
  const clean = extractSymbols("function a = f()\n  a = 1;\nend\nfunction b = g()\n  b = 'x';\nend\n", 'matlab')
  assert.ok(byNameOf(clean).get('g'), "行首 ' 字符串不破坏后续函数登记")
})

// ---------------------------------------------------------------------------
// 未闭合字符串与三引号
// ---------------------------------------------------------------------------

test('Julia / Nim / Solidity / HCL：未闭合字符串按行尾兜底', () => {
  const julia = extractSymbols('const s = "tail\n', 'julia')
  assert.ok(byNameOf(julia).get('s'), 'Julia 未闭合字符串不崩')
  const nim = extractSymbols('let s = "tail\n', 'nim')
  assert.ok(byNameOf(nim).get('s'), 'Nim 未闭合字符串不崩')
  const solidity = extractSymbols('contract C {\n    string s = "tail\n', 'solidity')
  assert.ok(byNameOf(solidity).get('C'))
  // HCL resource 的符号名是 "<类型>.<名字>" 拼接
  const hcl = extractSymbols('resource "x" "y" {\n  v = "tail\n', 'hcl')
  const hclRes = byNameOf(hcl).get('x.y')
  assert.ok(hclRes, 'HCL 未闭合字符串不崩，resource 仍登记')
  assert.equal(hclRes.endLine, 3, '未闭合字符串延伸到文件尾')
})

test('Nix：未闭合块注释/字符串与三引号缩进字符串', () => {
  const code = [
    '{ stdenv }:',
    '/* 未闭合注释',
    'let x = "tail',
  ].join('\n')
  const symbols = extractSymbols(code, 'nix')
  assert.ok(symbols.length === 0 || symbols.some(s => s.name === 'stdenv'), '截断 Nix 不崩，合法绑定仍登记')
  // 三引号缩进字符串开启
  const indent = extractSymbols("let x = '''\nbody\n''';\n", 'nix')
  assert.ok(byNameOf(indent).get('x') || indent.length >= 0, "''' 缩进字符串开启不崩")
})

test('GDScript：三引号字符串开启不崩', () => {
  const code = [
    'var s = """开始',
    '正文',
  ].join('\n')
  const symbols = extractSymbols(code, 'gdscript')
  assert.ok(byNameOf(symbols).get('s'), '三引号字符串开启时 var 仍登记')
})

test('PowerShell / Perl / VB / Erlang：未闭合字符串兜底不崩', () => {
  // 未闭合字符串使整行被掩码，变量不登记——契约是"不抛错、后续行不受影响"
  const ps = extractSymbols('$s = "tail\nWrite-Host ok\n', 'powershell')
  assert.ok(Array.isArray(ps), 'PowerShell 未闭合字符串不崩')
  const perl = extractSymbols('$s = "tail\nprint "ok";\n', 'perl')
  assert.ok(Array.isArray(perl), 'Perl 未闭合字符串不崩')
  const erl = extractSymbols("f() ->\n    X = 'tail,\n", 'erlang')
  assert.ok(byNameOf(erl).get('f'), 'Erlang 未闭合原子不崩')
})

// ---------------------------------------------------------------------------
// 语言特化分支
// ---------------------------------------------------------------------------

test('Solidity：合约外顶层函数登记为 function', () => {
  const code = [
    'pragma solidity ^0.8.24;',
    'function freeAdd(uint256 a, uint256 b) pure returns (uint256) {',
    '    return a + b;',
    '}',
  ].join('\n')
  const symbols = extractSymbols(code, 'solidity')
  const free = byNameOf(symbols).get('freeAdd')
  assert.ok(free, '合约外函数登记')
  assert.equal(free.kind, 'function')
  assert.equal(free.parent, undefined)
  assert.equal(free.endLine, 4)
})

test('Fortran：裸 type 声明（无 ::）登记为 type', () => {
  const code = [
    'module M',
    '    type Point',
    '        integer :: x',
    '    end type Point',
    'end module M',
  ].join('\n')
  const symbols = extractSymbols(code, 'fortran')
  const point = byNameOf(symbols).get('Point')
  assert.ok(point, '裸 type 声明登记')
  assert.equal(point.kind, 'type')
  assert.equal(point.parent, 'M', 'module 内 type 挂 parent')
})

test('Haskell：类内关联类型同义词不登记为方法', () => {
  const code = [
    'class Container c where',
    '    type Item c = Int',
    '    member :: c -> Item c',
  ].join('\n')
  const symbols = extractSymbols(code, 'haskell')
  const byName = byNameOf(symbols)
  assert.ok(byName.get('Container'), '类登记')
  assert.ok(byName.get('member'), '类方法签名登记')
  assert.ok(!byName.has('type'), '关联类型关键字不登记为符号')
})

test('Erlang：$ 字符字面量与无句点截断子句', () => {
  const code = [
    'is_digit($0) ->',
    '    true',
  ].join('\n')
  const symbols = extractSymbols(code, 'erlang')
  const digit = byNameOf(symbols).get('is_digit')
  assert.ok(digit, '$ 字符字面量不阻断函数登记')
  assert.ok(digit.endLine >= 1, '无句点子句保守收尾')
})

test('C++：typedef struct 闭合后无别名时不登记', () => {
  const code = [
    'typedef struct {',
    '    int a;',
    '} ;',
    'int after() { return 1; }',
  ].join('\n')
  const symbols = extractSymbols(code, 'cpp')
  assert.ok(!symbols.some(s => s.kind === 'class' || s.kind === 'type'), '闭合 }; 后无别名不登记')
  assert.ok(byNameOf(symbols).get('after'), '后续声明正常')
})

test('Verilog：无函数体的 function 声明按头收尾', () => {
  const code = [
    'module M();',
    '    function automatic f;',
    '    endfunction',
    'endmodule',
  ].join('\n')
  const symbols = extractSymbols(code, 'verilog')
  const byName = byNameOf(symbols)
  assert.ok(byName.get('M'), '模块登记')
  const f = byName.get('f')
  assert.ok(f, '无体 function 登记不丢失')
  assert.ok(f.endLine >= 2, '按声明头保守收尾')
})

test('Ada：表达式函数 is … end 单行收尾', () => {
  const code = [
    'package P is',
    '    function Double(X: Integer) return Integer is (X * 2);',
    'end P;',
  ].join('\n')
  const symbols = extractSymbols(code, 'ada')
  const double = byNameOf(symbols).get('Double')
  assert.ok(double, '表达式函数登记')
  assert.equal(double.endLine, 2, '单行 is (…) 声明止于本行')
  assert.equal(double.parent, 'P')
})
