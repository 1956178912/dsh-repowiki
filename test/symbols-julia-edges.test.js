/**
 * Julia 解析器边界补测：短函数的点分限定形态（`Foo.bar(x) = …`）。
 *
 * 既有 Julia 测试覆盖 module/struct/函数/短函数/宏与 export 主路径；
 * 本文件补齐 extractJulia 短函数分支的限定名归属（parent、method 种类、
 * 限定方法不导出）。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { extractSymbols } from '../src/symbols.js'

test('Julia：点分限定的短函数按方法归属且不导出', () => {
  const code = [
    'module Tools',
    '    plain(x) = x + 1',
    '    Base.show(io::IO, x) = nothing',
    '    const VERSION = 2',
    'end',
  ].join('\n')
  const symbols = extractSymbols(code, 'julia')
  const byName = new Map(symbols.map(s => [s.name, s]))
  const plain = byName.get('plain')
  assert.equal(plain.kind, 'function', '无点分短函数记 function')
  assert.equal(plain.parent, undefined, '顶层短函数无 parent（module 块不吞没）')
  assert.equal(plain.exported, false, 'module 内未显式 export 的符号不导出')
  const show = symbols.filter(s => s.name === 'show')[0]
  assert.ok(show, '点分限定短函数登记')
  assert.equal(show.parent, 'Base', '点分前段为 parent')
  assert.equal(show.kind, 'method', '限定形态记 method')
  assert.equal(show.exported, false, '限定方法不导出（归属由模块决定）')
  assert.equal(show.endLine, 3, '短函数止于声明行')
  const version = byName.get('VERSION')
  assert.equal(version.kind, 'variable')
})
