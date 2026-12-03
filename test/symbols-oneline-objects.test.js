/**
 * 单行对象字面量方法的符号提取与假调用点消除（真实缺陷回归）：
 * `const obj = { run() { … } }` 的方法此前不进符号表，且定义行的
 * `run(` 被当作调用点——若 run 在别处唯一定义，会产生假的跨文件调用边。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import * as nodefs from 'node:fs'
import * as path from 'node:path'
import * as os from 'node:os'
import { makeFakeFs } from './fake-fs.mjs'
import { buildIndex } from '../src/indexer.js'
import { extractSymbols } from '../src/symbols.js'
import { extractCallSites } from '../src/callgraph.js'

test('JS：单行 const obj = { method() { … } } 的方法进符号表', () => {
  const code = [
    'export const obj = { run() { victim(); } }',
    'export function victim() { return 1 }',
  ].join('\n')
  const syms = extractSymbols(code, 'javascript')
  const byName = new Map(syms.map(s => [s.name, s]))
  const run = byName.get('run')
  assert.equal(run?.kind, 'method')
  assert.equal(run.parent, 'obj')
  assert.equal(run.line, 1)
})

test('JS：同一开启行带多个对象方法全部登记', () => {
  const code = "export const obj = { a() { return 1 }, b() { return 2 } }\n"
  const names = extractSymbols(code, 'javascript').map(s => s.name)
  assert.ok(names.includes('a'))
  assert.ok(names.includes('b'))
})

test('JS：单行对象方法的定义行不产生假调用点', () => {
  const code = [
    'export const obj = { run() { victim(); } }',
    'export function victim() { return 1 }',
  ].join('\n')
  const symbols = extractSymbols(code, 'javascript')
  const sites = extractCallSites(code, symbols, 'javascript')
  // 只剩真正的 victim() 调用（owner 为 obj.run）；run( 定义行签名不算
  assert.ok(sites.some(s => s.name === 'victim' && s.owner === 'run'), 'run 方法体内的 victim 调用归属 run')
  assert.ok(!sites.some(s => s.name === 'run'), 'run( 是定义行签名，不是调用点')
})

test('索引：单行对象字面量方法不再产生假的跨文件调用边', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-oneline-obj-'))
  // a.js 的 run 是对象方法；b.js 另有同名函数 run
  nodefs.writeFileSync(path.join(dir, 'a.js'), 'export const obj = { run() { victim(); } }\n')
  nodefs.writeFileSync(path.join(dir, 'b.js'), 'export function run() { return 1 }\n')
  const doc = await buildIndex(makeFakeFs(dir), dir)
  // 唯一调用边应是 a.js#run → a.js#victim，而不是 a.js(模块) → b.js#run
  const falseEdge = (doc.calls ?? []).some(c => c.to === 'b.js' && c.toSymbol === 'run')
  assert.equal(falseEdge, false, '对象方法的定义行不得解析出指向同名函数的假调用边')
})
