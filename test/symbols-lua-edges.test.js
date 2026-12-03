/**
 * Lua 解析器边界补测：`name = function …` 赋值形式的无点分/local 分支。
 *
 * 既有 Lua 测试覆盖 function 声明、点分方法与 `M.util = function` 形态；
 * 本文件补齐赋值式函数的无点分分支（顶层 function、local 不导出）。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { extractSymbols } from '../src/symbols.js'

test('Lua：无点分赋值式函数记 function，local 前缀不导出', () => {
  const code = [
    'handler = function(opts)',
    '  return opts',
    'end',
    '',
    'local secret = function()',
    '  return 1',
    'end',
  ].join('\n')
  const symbols = extractSymbols(code, 'lua')
  const byName = new Map(symbols.map(s => [s.name, s]))
  const handler = byName.get('handler')
  assert.equal(handler.kind, 'function', '无点分赋值式记 function')
  assert.equal(handler.parent, undefined)
  assert.equal(handler.exported, true, '无 local 前缀导出')
  assert.equal(handler.endLine, 3, '赋值式体按 end 配平')
  const secret = byName.get('secret')
  assert.equal(secret.kind, 'function')
  assert.equal(secret.exported, false, 'local 前缀不导出')
  assert.equal(secret.endLine, 7)
})
