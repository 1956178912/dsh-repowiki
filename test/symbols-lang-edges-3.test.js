/**
 * 语言解析器边界补测（批次三）：TypeScript 带修饰符的构造器、Julia
 * export 逗号续行、Nim 三引号字符串跨行与延续到文件尾的块范围。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { extractSymbols, nimScan } from '../src/symbols.js'

// ---------------------------------------------------------------------------
// Kotlin：带修饰符的构造器（constructor 关键字分支）与多行签名
// ---------------------------------------------------------------------------

test('Kotlin：带修饰符的构造器登记为方法且可见性正确', () => {
  const code = [
    'class Service {',
    '    private constructor(id: Int) {',
    '        this.id = id',
    '    }',
    '    fun make(id: Int): Service {',
    '        return Service(id)',
    '    }',
    '}',
  ].join('\n')
  const symbols = extractSymbols(code, 'kotlin')
  // constructor 登记名取父类名（与类型同名的方法语义）
  const ctor = symbols.filter(s => s.name === 'Service' && s.parent === 'Service' && s.kind === 'method')[0]
  assert.ok(ctor, '类内 constructor 按方法登记（名取父类）')
  assert.equal(ctor.line, 2)
  assert.equal(ctor.endLine, 4, '签名行带 { 时体按块配平并限制在类范围内')
  assert.equal(ctor.exported, false, 'private 构造器不导出')
  const make = symbols.filter(s => s.name === 'make')[0]
  assert.equal(make.exported, true, 'public 方法导出')
})

test('Kotlin：多行签名构造器止于声明行', () => {
  const code = [
    'class Plain {',
    '    constructor(',
    '        a: Int,',
    '    ) {',
    '        this.a = a',
    '    }',
    '}',
  ].join('\n')
  const symbols = extractSymbols(code, 'kotlin')
  const ctor = symbols.filter(s => s.name === 'Plain' && s.parent === 'Plain')[0]
  assert.ok(ctor, '多行签名构造器登记（名取父类）')
  assert.equal(ctor.line, 2)
  assert.equal(ctor.endLine, 2, '声明行无 { 时止于本行，不吞没后续体')
})

// ---------------------------------------------------------------------------
// Julia：export 逗号续行
// ---------------------------------------------------------------------------

test('Julia：export 以逗号结尾的续行收集全部名字', () => {
  const code = [
    'module Tools',
    '    alpha(x) = x',
    '    beta(x) = x',
    '    gamma(x) = x',
    '    export alpha,',
    '        beta,',
    '        gamma',
    'end',
  ].join('\n')
  const symbols = extractSymbols(code, 'julia')
  const byName = new Map(symbols.map(s => [s.name, s]))
  assert.equal(byName.get('alpha').starExported, undefined, '续行 export 列出的名字可见')
  assert.equal(byName.get('beta').starExported, undefined)
  assert.equal(byName.get('gamma').starExported, undefined)
})

// ---------------------------------------------------------------------------
// Nim：三引号字符串跨行与延续到文件尾的块
// ---------------------------------------------------------------------------

test('nimScan：三引号字符串跨行，内容掩码', () => {
  const out = nimScan([
    'let s = """开始',
    '正文行',
    '结束"""',
    'let after = 1',
  ])
  assert.match(out[0].masked, / +$/, '三引号开启后同行掩码')
  assert.equal(out[1].masked.trim(), '', '字符串体整行掩码')
  assert.equal(out[2].masked.trim(), '', '闭合行的三引号同样掩码')
  assert.equal(out[3].masked.trim(), 'let after = 1', '闭合后的代码保留')
})

test('Nim：proc 块延伸到文件尾（无 dedent 收尾）', () => {
  const code = [
    'proc main() =',
    '    echo "start"',
    '    echo "tail"',
  ].join('\n')
  const symbols = extractSymbols(code, 'nim')
  const main = symbols.filter(s => s.name === 'main')[0]
  assert.ok(main, 'proc 登记')
  assert.equal(main.endLine, 3, '块延伸到文件尾')
})
