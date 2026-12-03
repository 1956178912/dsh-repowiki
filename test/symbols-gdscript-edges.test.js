/**
 * GDScript 解析器边界补测：类体内嵌套类、inner class 内的
 * signal/var/const/enum（parent 归属分支）、`_` 前缀私有可见性与
 * 无大括号 enum 的单行范围。
 *
 * 既有 GDScript 测试覆盖 class_name/func/signal/var/const/enum 主路径与
 * 函数体后顶层内部类归属；本文件补齐 `extractGdscript` 的容器嵌套与
 * 可见性判定分支。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { extractSymbols } from '../src/symbols.js'

test('GDScript：类体内的嵌套类与其内成员挂 parent', () => {
  const code = [
    'class Outer:',
    '    class Inner:',
    '        signal opened',
    '        var value: int = 0',
    '        const MAX = 5',
    '        enum Mode { ON, OFF }',
    '        var tail: int = 0',
    '    class _Hidden:',
    '        var x: int = 0',
    '    enum Plain',
    '',
    'func _ready():',
    '    pass',
  ].join('\n')
  const symbols = extractSymbols(code, 'gdscript')
  const byName = new Map(symbols.map(s => [s.name, s]))
  assert.equal(byName.get('Outer').kind, 'class')
  assert.equal(byName.get('Outer').parent, undefined, '顶层类无 parent')
  const inner = byName.get('Inner')
  assert.equal(inner.parent, 'Outer', '类体内嵌套类挂外层类')
  assert.equal(inner.exported, true)
  const hidden = byName.get('_Hidden')
  assert.equal(hidden.parent, 'Outer')
  assert.equal(hidden.exported, false, '`_` 前缀类名不导出')
  assert.equal(byName.get('opened').parent, 'Inner', 'signal 挂 inner class')
  assert.equal(byName.get('opened').kind, 'variable')
  assert.equal(byName.get('value').parent, 'Inner', 'var 挂 inner class')
  assert.equal(byName.get('MAX').parent, 'Inner', 'const 挂 inner class')
  const mode = byName.get('Mode')
  assert.equal(mode.parent, 'Inner', 'enum 挂 inner class')
  assert.equal(mode.kind, 'type')
  const plain = byName.get('Plain')
  assert.equal(plain.parent, 'Outer', '无大括号 enum 挂所在类')
  assert.equal(plain.endLine, 10, '无 `{` 的 enum 止于声明行')
  assert.equal(byName.get('_ready').parent, undefined, '类结束后的顶层 func 无 parent')
})

test('GDScript：顶层 `_` 前缀的 signal/const/enum 不导出', () => {
  const code = [
    'signal _hidden',
    'const _LIMIT = 10',
    'enum _Kind { A, B }',
    'const PUBLIC = 1',
  ].join('\n')
  const symbols = extractSymbols(code, 'gdscript')
  const byName = new Map(symbols.map(s => [s.name, s]))
  assert.equal(byName.get('_hidden').exported, false, '私有 signal 不导出')
  assert.equal(byName.get('_LIMIT').exported, false, '私有 const 不导出')
  assert.equal(byName.get('_Kind').exported, false, '私有 enum 不导出')
  assert.equal(byName.get('PUBLIC').exported, true, '对照：公开 const 导出')
})
