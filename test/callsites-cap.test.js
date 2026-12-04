/**
 * 单文件调用点上限与截断披露（解析器 v73）：上限由 500 提到 4000（500 会
 * 静默吞掉真实大文件大部的调用图——本仓库 src/symbols.js、client.js 与
 * AITester 的实验脚本都在 500 处被截），命中上限时 extractCalls 返回
 * callSitesTruncated、索引记 files[].callSitesTruncated 并由 stats.
 * callSitesTruncatedFiles 汇总，status 行与面板逐项披露。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { extractCalls, MAX_CALL_SITES_PER_FILE } from '../src/callgraph.js'
import { extractSymbols } from '../src/symbols.js'

test('单文件调用点上限是 4000（覆盖真实大文件）', () => {
  assert.equal(MAX_CALL_SITES_PER_FILE, 4000, '500 会截掉本仓库核心源文件大部调用图')
})

test('达到上限时 extractCalls 返回截断标记且站点数有界', () => {
  const lines = ['function alpha() {']
  for (let i = 0; i < MAX_CALL_SITES_PER_FILE + 200; i += 1) lines.push(`  f${i}()`)
  lines.push('}')
  const r = extractCalls(lines.join('\n'), [], 'javascript')
  assert.ok(r.callSitesTruncated === true, '命中上限返回 callSitesTruncated')
  assert.ok(r.sites.length >= MAX_CALL_SITES_PER_FILE, '收集到上限站点')
  assert.ok(r.sites.length < MAX_CALL_SITES_PER_FILE + 100, '单行多站点造成的超出有界')
})

test('未达上限时不产生截断标记（索引保持精简）', () => {
  const code = 'function alpha() {\n  beta()\n  gamma()\n}\nfunction beta() {}\nfunction gamma() {}'
  const r = extractCalls(code, extractSymbols(code, 'javascript'), 'javascript')
  assert.ok(!('callSitesTruncated' in r), '小额文件不携带截断字段')
  assert.equal(r.sites.length, 2, '两个真实调用点，签名行被 definedHere 排除')
})

test('截断标记加在 receiverOrigins 之后的返回对象上', () => {
  // 确保 receiverOrigins 仍存在且不受截断标记影响
  const lines = ['function alpha() {']
  for (let i = 0; i < MAX_CALL_SITES_PER_FILE + 50; i += 1) lines.push(`  x${i} = f${i}()`)
  lines.push('}')
  const r = extractCalls(lines.join('\n'), [{ name: 'alpha', kind: 'function', line: 1, endLine: lines.length }], 'javascript')
  assert.ok(r.callSitesTruncated === true)
  assert.ok(Array.isArray(r.receiverOrigins), '来源表照常产出')
})

test('Python 大文件同样适用上限与截断披露', () => {
  const lines = ['def alpha():']
  for (let i = 0; i < MAX_CALL_SITES_PER_FILE + 50; i += 1) lines.push(`    f${i}()`)
  lines.push('d = 1')
  const r = extractCalls(lines.join('\n'), [{ name: 'alpha', kind: 'function', line: 1, endLine: lines.length }], 'python')
  assert.ok(r.callSitesTruncated === true)
  assert.ok(r.sites.length >= MAX_CALL_SITES_PER_FILE)
})
