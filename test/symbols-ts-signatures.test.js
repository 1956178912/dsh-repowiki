/**
 * TS interface/type 方法签名登记（真实缺陷回归）：
 * `interface Opts { run(): void }` 的方法签名此前不进符号表，且
 * `run(` 被调用点提取当作模块级调用点——run 在别处唯一定义时产生
 * 假的跨文件调用边。Kotlin/Scala/PHP 的 interface 方法本就登记
 * （既有正确行为），TS 与其对齐。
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

test('TS：多行 interface 方法签名登记且无假调用点', () => {
  const code = 'export interface Opts {\n  run(): void\n  other(a: string): number\n}\n'
  const syms = extractSymbols(code, 'typescript')
  assert.ok(syms.some(s => s.kind === 'method' && s.name === 'run' && s.parent === 'Opts'), 'run 应登记为 Opts 方法')
  assert.ok(syms.some(s => s.kind === 'method' && s.name === 'other' && s.parent === 'Opts'), 'other 应登记')
  const sites = extractCallSites(code, syms, 'typescript')
  assert.ok(!sites.some(s => s.name === 'run' || s.name === 'other'), '方法签名不是调用点')
})

test('TS：单行 interface 方法签名登记', () => {
  const code = 'export interface Opts { run(): void; other(): void }\n'
  const syms = extractSymbols(code, 'typescript')
  assert.ok(syms.some(s => s.kind === 'method' && s.name === 'run' && s.parent === 'Opts'), '单行 run 应登记')
  assert.ok(syms.some(s => s.kind === 'method' && s.name === 'other' && s.parent === 'Opts'), '单行 other 应登记')
  const sites = extractCallSites(code, syms, 'typescript')
  assert.ok(!sites.some(s => s.name === 'run' || s.name === 'other'), '单行签名不是调用点')
})

test('TS：interface 可选方法与分号尾随形态登记', () => {
  const code = 'export interface Opts {\n  run?(): void\n  close(): void;\n}\n'
  const syms = extractSymbols(code, 'typescript')
  assert.ok(syms.some(s => s.kind === 'method' && s.name === 'run' && s.parent === 'Opts'), '可选方法 run? 应登记')
  assert.ok(syms.some(s => s.kind === 'method' && s.name === 'close' && s.parent === 'Opts'), 'close 应登记')
  const sites = extractCallSites(code, syms, 'typescript')
  assert.ok(!sites.some(s => s.name === 'run' || s.name === 'close'), '可选方法/尾随分号签名不是调用点')
})

test('TS：type 对象字面量方法签名登记（多行与单行）', () => {
  const multi = 'export type Handler = {\n  run(): void\n}\n'
  const syms = extractSymbols(multi, 'typescript')
  assert.ok(syms.some(s => s.kind === 'method' && s.name === 'run' && s.parent === 'Handler'), '多行 type 方法应登记')
  assert.ok(!extractCallSites(multi, syms, 'typescript').some(s => s.name === 'run'), '多行 type 方法签名不是调用点')
  const oneLine = 'export type Handler = { run(): void }\n'
  const syms2 = extractSymbols(oneLine, 'typescript')
  assert.ok(syms2.some(s => s.kind === 'method' && s.name === 'run' && s.parent === 'Handler'), '单行 type 方法应登记')
  assert.ok(!extractCallSites(oneLine, syms2, 'typescript').some(s => s.name === 'run'), '单行 type 方法签名不是调用点')
})

test('TS：interface 纯属性与 new 签名不误登记', () => {
  const code = 'export interface Opts {\n  name: string\n  readonly size: number\n  new (x: string): Opts\n}\n'
  const syms = extractSymbols(code, 'typescript')
  assert.ok(!syms.some(s => s.kind === 'method' && s.name === 'name'), '纯属性不登记为方法')
  assert.ok(!syms.some(s => s.kind === 'method' && s.name === 'size'), '只读属性不登记为方法')
  // new 是关键字（黑名单），构造签名不登记为方法
  assert.equal(syms.filter(s => s.kind === 'method').length, 0)
})

test('索引：TS interface 方法签名不再产生假的跨文件调用边', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-ts-sig-'))
  nodefs.writeFileSync(path.join(dir, 'a.ts'),
    'export interface Opts { run(): void }\nexport function victim(): number { return 1 }\n')
  nodefs.writeFileSync(path.join(dir, 'b.ts'), 'export function run(): void {}\n')
  const doc = await buildIndex(makeFakeFs(dir), dir)
  const calls = doc.calls ?? []
  assert.equal(calls.some(c => c.to === 'b.ts' && c.toSymbol === 'run'), false,
    'interface 方法签名不得解析出指向同名函数的假调用边')
})
