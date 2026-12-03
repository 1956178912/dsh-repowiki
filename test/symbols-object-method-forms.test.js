/**
 * 对象字面量方法形态补齐回归（async 前缀 / getter/setter / 单行 return 对象）：
 * 这些形态此前不进符号表，且定义行签名被调用点提取当作调用点——
 * 若名字在别处唯一定义则产生假的跨文件调用边（与 v0.377.0 同类缺陷）。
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

test('JS：单行 async 对象方法进符号表且无假调用点', () => {
  const code = 'export const obj = { async run() { victim(); } }\nexport function victim() { return 1 }\n'
  const syms = extractSymbols(code, 'javascript')
  const run = syms.find(s => s.kind === 'method' && s.name === 'run' && s.parent === 'obj')
  assert.ok(run, 'async run 应登记为 obj 的方法')
  const sites = extractCallSites(code, syms, 'javascript')
  assert.ok(!sites.some(s => s.name === 'run'), 'async run( 是定义签名，不是调用点')
  assert.ok(sites.some(s => s.name === 'victim' && s.owner === 'run'), '方法体内 victim 归属 run')
})

test('JS：多行 async 对象方法保持登记（守卫，不得回归）', () => {
  const code = 'export const obj = {\n  async run() { victim(); }\n}\nexport function victim() { return 1 }\n'
  const syms = extractSymbols(code, 'javascript')
  const run = syms.find(s => s.kind === 'method' && s.name === 'run' && s.parent === 'obj')
  assert.ok(run, '多行 async run 应登记为 obj 的方法')
  const sites = extractCallSites(code, syms, 'javascript')
  assert.ok(!sites.some(s => s.name === 'run'), 'async run( 是定义签名，不是调用点')
})

test('JS：对象字面量 getter/setter 进符号表且无假调用点', () => {
  const code = 'export const obj = {\n  get x() { return 1 },\n  set x(v) { v },\n}\n'
  const syms = extractSymbols(code, 'javascript')
  const xs = syms.filter(s => s.kind === 'method' && s.name === 'x' && s.parent === 'obj')
  assert.equal(xs.length, 2, 'getter 与 setter 各登记一个 x 方法')
  const sites = extractCallSites(code, syms, 'javascript')
  assert.ok(!sites.some(s => s.name === 'x'), 'getter/setter 的 x( 是定义签名，不是调用点')
})

test('JS：单行 getter 对象方法进符号表', () => {
  const code = 'export const obj = { get x() { return 1 } }\n'
  const syms = extractSymbols(code, 'javascript')
  assert.ok(syms.some(s => s.kind === 'method' && s.name === 'x' && s.parent === 'obj'),
    '单行 getter x 应登记为 obj 的方法')
})

test('JS：单行 return 对象方法进符号表且无假调用点', () => {
  const code = [
    'export function make() {',
    '  return { run() { victim(); } }',
    '}',
    'export function victim() { return 1 }',
  ].join('\n')
  const syms = extractSymbols(code, 'javascript')
  const run = syms.find(s => s.kind === 'method' && s.name === 'run' && s.parent === 'make')
  assert.ok(run, 'return 对象的 run 应归属 make')
  const sites = extractCallSites(code, syms, 'javascript')
  assert.ok(!sites.some(s => s.name === 'run'), 'return 对象的 run( 是定义签名，不是调用点')
  assert.ok(sites.some(s => s.name === 'victim' && s.owner === 'run'), '方法体内 victim 归属 run')
})

test('JS：纯数据属性仍不提取为方法', () => {
  const code = 'export const obj = { a: 1, b: "text", timeout: 30, nested: { k: 2 } }\n'
  const syms = extractSymbols(code, 'javascript')
  assert.ok(!syms.some(s => s.kind === 'method'), '纯数据属性不得登记为方法')
})

test('索引：async 方法 / return 对象 / getter 不产生假的跨文件调用边', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-obj-forms-'))
  nodefs.writeFileSync(path.join(dir, 'a.js'),
    'export const obj = { async run() { victim(); } }\nexport function victim() { return 1 }\n')
  nodefs.writeFileSync(path.join(dir, 'b.js'), 'export function run() { return 1 }\n')
  nodefs.writeFileSync(path.join(dir, 'c.js'),
    'export function make() {\n  return { run() { victim(); } }\n}\nexport function victim() { return 1 }\n')
  nodefs.writeFileSync(path.join(dir, 'd.js'), 'export const obj = { get x() { return 1 } }\n')
  nodefs.writeFileSync(path.join(dir, 'e.js'), 'export function x() { return 1 }\n')
  const doc = await buildIndex(makeFakeFs(dir), dir)
  const calls = doc.calls ?? []
  assert.equal(calls.some(c => c.to === 'b.js' && c.toSymbol === 'run'), false,
    'async 方法定义行不得解析出指向同名函数的假调用边')
  assert.equal(calls.some(c => c.to === 'e.js' && c.toSymbol === 'x'), false,
    'getter 定义行不得解析出指向同名函数的假调用边')
  // 真实边仍然存在：a.js#run → a.js#victim、c.js#run → c.js#victim
  assert.ok(calls.some(c => c.to === 'a.js' && c.toSymbol === 'victim' && c.fromSymbol === 'run'),
    '方法体内的真实调用边保留')
  assert.ok(calls.some(c => c.to === 'c.js' && c.toSymbol === 'victim' && c.fromSymbol === 'run'),
    'return 对象方法体内的真实调用边保留')
})
