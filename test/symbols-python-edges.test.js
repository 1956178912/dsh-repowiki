/**
 * Python 解析器边界补测：多行 `__all__` 列表的续接拼接与单行双引号形态。
 *
 * 既有 Python 测试覆盖单行 `__all__` 与 `.append` 形态；本文件补齐
 * pythonAllNames 的跨行括号配平续接（含 20 行上限）。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { extractSymbols } from '../src/symbols.js'

test('Python：跨行 __all__ 续接拼接后星号可见性正确', () => {
  const code = [
    '__all__ = [',
    "    'alpha',",
    "    'beta',",
    ']',
    'def alpha(): ...',
    'def beta(): ...',
    'def gamma(): ...',
  ].join('\n')
  const symbols = extractSymbols(code, 'python')
  const byName = new Map(symbols.map(s => [s.name, s]))
  assert.equal(byName.get('alpha').starExported, undefined, '跨行 __all__ 列出的名字可见')
  assert.equal(byName.get('beta').starExported, undefined)
  assert.equal(byName.get('gamma').starExported, false, '未列出的名字不可见')
})

test('Python：__all__ 超过 20 行续接上限时仍登记已解析名字', () => {
  const names = Array.from({ length: 25 }, (_, i) => `    'n${i}',`)
  const code = [
    '__all__ = [',
    ...names,
    ']',
    'def n0(): ...',
    'def n24(): ...',
  ].join('\n')
  const symbols = extractSymbols(code, 'python')
  const byName = new Map(symbols.map(s => [s.name, s]))
  // 续接上限 20 行（含起始行）：窗口内的名字正常收集，窗口外的不收集——
  // 这是有界保护语义，避免异常文件拖慢索引（n0 在窗口内，n24 在窗口外）
  assert.equal(byName.get('n0').starExported, undefined, '窗口内名字正常收集')
  assert.equal(byName.get('n24').starExported, false, '窗口外名字不收集（有界保护）')
})
