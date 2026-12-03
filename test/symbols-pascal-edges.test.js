/**
 * Pascal 解析器边界补测：遮蔽状态机（跨行 `{…}` / `(*…*)` 注释与
 * 未闭合字符串、`//` 行注释）与符号形态（嵌套类型 parent、限定名例程、
 * 嵌套类型内的 property）。
 *
 * 既有 Pascal 测试覆盖 unit/class/record/interface 与声明/实现方法主路径；
 * 本文件补齐 pascalScan 状态机跨行模式与 extractPascal 的容器嵌套分支。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { extractSymbols, pascalScan } from '../src/symbols.js'

/** 按行切割源码。 */
const linesOf = code => code.split('\n')

// ---------------------------------------------------------------------------
// pascalScan：跨行注释与字符串
// ---------------------------------------------------------------------------

test('pascalScan：跨行 `{…}` 注释，闭合后同行代码保留', () => {
  const { masked } = pascalScan(linesOf([
    'var a: Integer; { 注释开始',
    '注释继续 } a := 1;',
  ].join('\n')))
  assert.match(masked[0], /^var a: Integer; +$/, '注释开启后截断为空白')
  assert.match(masked[1], /^ +a := 1;$/, '次行闭合后代码保留')
})

test('pascalScan：跨行 `(*…*)` 注释与 `//` 行注释', () => {
  const { masked, code } = pascalScan(linesOf([
    'var b: Integer; (* 注释',
    '继续 *) b := 2; // 行注释',
    'var c: Integer;',
  ].join('\n')))
  assert.match(masked[0], /^var b: Integer; +$/, '括号星注释开启')
  assert.match(masked[1], /^ +b := 2; $/, '闭合后代码保留、行注释截断')
  assert.equal(masked[2], 'var c: Integer;')
  // code 侧保留可索引文本：注释不进入 code，代码进入
  assert.ok(!code[0].includes('注释'))
  assert.match(code[1], /b := 2;/)
})

test('pascalScan：未闭合字符串延续到下一行', () => {
  const { masked } = pascalScan(linesOf([
    "const s = 'abc",
    "def';",
  ].join('\n')))
  assert.match(masked[0], /^const s = ' +$/, '开引号后掩码到行尾')
  assert.match(masked[1], /^ +';$/, '延续行闭引号后保留分号')
})

// ---------------------------------------------------------------------------
// extractPascal：嵌套类型与限定名
// ---------------------------------------------------------------------------

test('extractPascal：嵌套类型带 parent，其内 property 挂嵌套类型', () => {
  const code = [
    'type',
    '  TOuter = class',
    '    type',
    '      TInner = class',
    '        property Inner: Integer;',
    '      end;',
    '    procedure TOuter.DoThing;',
    '  end;',
  ].join('\n')
  const symbols = extractSymbols(code, 'pascal')
  const byName = new Map(symbols.map(s => [s.name, s]))
  const outer = byName.get('TOuter')
  assert.equal(outer.kind, 'class')
  assert.equal(outer.endLine, 8, '外层类型体配平到 end')
  const inner = byName.get('TInner')
  assert.equal(inner.kind, 'class')
  assert.equal(inner.parent, 'TOuter', '嵌套类型挂外层 parent')
  assert.equal(inner.endLine, 6)
  assert.equal(byName.get('Inner').parent, 'TInner', 'property 挂嵌套类型')
  assert.equal(byName.get('Inner').kind, 'variable')
  const doThing = byName.get('DoThing')
  assert.equal(doThing.parent, 'TOuter', '限定名例程的 parent 取点前段')
  assert.equal(doThing.kind, 'method')
})

test('extractPascal：实现段非限定顶层例程记 function（无 parent）', () => {
  const code = [
    'implementation',
    'function GlobalAdd(a, b: Integer): Integer;',
    'begin',
    '  Result := a + b;',
    'end;',
  ].join('\n')
  const symbols = extractSymbols(code, 'pascal')
  const byName = new Map(symbols.map(s => [s.name, s]))
  const globalAdd = byName.get('GlobalAdd')
  assert.equal(globalAdd.kind, 'function', '实现段无类型上下文的顶层例程记 function')
  assert.equal(globalAdd.parent, undefined)
  assert.equal(globalAdd.endLine, 5, '体按 begin/end 配平')
})
