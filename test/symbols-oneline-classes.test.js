/**
 * 单行 class 方法的符号提取与假调用点消除（真实缺陷回归，与 v0.377.0/
 * v0.378.0 同族）：`class A { run() { … } }` 的方法此前不进符号表，
 * 且定义行的 `run(` 被当作调用点——若 run 在别处唯一定义，会产生假的
 * 跨文件调用边。多行形态（每方法独占一行）自早起版本正常。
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

test('JS：单行 class 方法进符号表且无假调用点', () => {
  const code = 'export class A { run() { victim(); } }\nexport function victim() { return 1 }\n'
  const syms = extractSymbols(code, 'javascript')
  const run = syms.find(s => s.kind === 'method' && s.name === 'run' && s.parent === 'A')
  assert.ok(run, 'run 应登记为 A 的方法')
  assert.equal(run.line, 1)
  const sites = extractCallSites(code, syms, 'javascript')
  assert.ok(!sites.some(s => s.name === 'run'), 'run( 是定义签名，不是调用点')
  assert.ok(sites.some(s => s.name === 'victim' && s.owner === 'run'), '方法体内 victim 归属 run')
})

test('JS：同一开启行的多个 class 方法全部登记', () => {
  const code = 'export class A { a() { return 1 } b() { return 2 } }\n'
  const syms = extractSymbols(code, 'javascript')
  assert.ok(syms.some(s => s.kind === 'method' && s.name === 'a' && s.parent === 'A'), 'a 应登记')
  assert.ok(syms.some(s => s.kind === 'method' && s.name === 'b' && s.parent === 'A'), 'b 应登记')
})

test('JS：单行 class async 方法与 getter 进符号表', () => {
  const code = 'export class A { async run() { victim(); } }\nexport function victim() { return 1 }\n'
  const syms = extractSymbols(code, 'javascript')
  assert.ok(syms.some(s => s.kind === 'method' && s.name === 'run' && s.parent === 'A'), 'async run 应登记')
  const sites = extractCallSites(code, syms, 'javascript')
  assert.ok(!sites.some(s => s.name === 'run'), 'async run( 是定义签名，不是调用点')

  const code2 = 'export class A { get x() { return 1 } }\nexport function x() { return 2 }\n'
  const syms2 = extractSymbols(code2, 'javascript')
  assert.ok(syms2.some(s => s.kind === 'method' && s.name === 'x' && s.parent === 'A'), 'getter x 应登记')
  const sites2 = extractCallSites(code2, syms2, 'javascript')
  assert.ok(!sites2.some(s => s.name === 'x'), 'getter 的 x( 是定义签名，不是调用点')
})

test('JS：单行 class constructor 与多行形态保持一致登记', () => {
  const oneLine = extractSymbols('export class A { constructor() { victim(); } }\n', 'javascript')
  const multiLine = extractSymbols('export class A {\n  constructor() { victim(); }\n}\n', 'javascript')
  const oneCtor = oneLine.filter(s => s.kind === 'method' && s.name === 'constructor' && s.parent === 'A')
  const multiCtor = multiLine.filter(s => s.kind === 'method' && s.name === 'constructor' && s.parent === 'A')
  assert.equal(oneCtor.length, multiCtor.length, '单行与多行的 constructor 登记数一致')
})

test('JS：多行 class 方法保持登记（守卫，不得回归）', () => {
  const code = 'export class A {\n  async run() { victim(); }\n  get x() { return 1 }\n}\nexport function victim() { return 1 }\n'
  const syms = extractSymbols(code, 'javascript')
  assert.ok(syms.some(s => s.kind === 'method' && s.name === 'run' && s.parent === 'A'), '多行 async run 保持登记')
  assert.ok(syms.some(s => s.kind === 'method' && s.name === 'x' && s.parent === 'A'), '多行 getter x 保持登记')
  const sites = extractCallSites(code, syms, 'javascript')
  assert.ok(!sites.some(s => s.name === 'run'), '多行 async run( 是定义签名，不是调用点')
})

test('索引：单行 class 方法不再产生假的跨文件调用边', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-oneline-class-'))
  nodefs.writeFileSync(path.join(dir, 'a.js'),
    'export class A { run() { victim(); } }\nexport function victim() { return 1 }\n')
  nodefs.writeFileSync(path.join(dir, 'b.js'), 'export function run() { return 1 }\n')
  const doc = await buildIndex(makeFakeFs(dir), dir)
  const calls = doc.calls ?? []
  assert.equal(calls.some(c => c.to === 'b.js' && c.toSymbol === 'run'), false,
    '单行 class 方法定义行不得解析出指向同名函数的假调用边')
  assert.ok(calls.some(c => c.to === 'a.js' && c.toSymbol === 'victim' && c.fromSymbol === 'run'),
    '方法体内的真实调用边保留')
})
