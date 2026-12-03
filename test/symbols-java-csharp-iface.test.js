/**
 * Java/C# interface 方法签名登记（真实缺陷回归，与 v0.380.0 的 TS
 * 修复同族）：`interface Opts { void run(); }` 的签名此前不进符号表，
 * `run(` 被调用点提取当作模块级调用点——run 在别处唯一定义时产生
 * 假的跨文件调用边。Kotlin/Scala/PHP 的 interface 方法本就登记。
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

test('Java：interface 方法签名登记且无假调用点', () => {
  const code = [
    'public interface Opts {',
    '  void run();',
    '  int compute(String a, int b);',
    '}',
  ].join('\n')
  const syms = extractSymbols(code, 'java')
  assert.ok(syms.some(s => s.kind === 'method' && s.name === 'run' && s.parent === 'Opts'), 'run 应登记为 Opts 方法')
  assert.ok(syms.some(s => s.kind === 'method' && s.name === 'compute' && s.parent === 'Opts'), 'compute 应登记')
  const sites = extractCallSites(code, syms, 'java')
  assert.ok(!sites.some(s => s.name === 'run' || s.name === 'compute'), '方法签名不是调用点')
})

test('Java：interface 常量字段不误登记为方法', () => {
  const code = [
    'public interface Opts {',
    '  int MAX_RETRY = 3;',
    '  String NAME = "opts";',
    '}',
  ].join('\n')
  const syms = extractSymbols(code, 'java')
  assert.equal(syms.filter(s => s.kind === 'method').length, 0, '常量字段不得登记为方法')
})

test('Java：abstract class 抽象方法签名登记', () => {
  const code = [
    'public abstract class Base {',
    '  public abstract void run();',
    '}',
  ].join('\n')
  const syms = extractSymbols(code, 'java')
  const run = syms.find(s => s.kind === 'method' && s.name === 'run' && s.parent === 'Base')
  assert.ok(run, '抽象方法 run 应登记')
  assert.equal(run.endLine, 2, '无方法体的签名 endLine 止于本行')
})

test('C#：interface 方法签名登记且无假调用点', () => {
  const code = [
    'public interface Opts {',
    '  void Run();',
    '  int Compute(string a, int b);',
    '}',
  ].join('\n')
  const syms = extractSymbols(code, 'csharp')
  assert.ok(syms.some(s => s.kind === 'method' && s.name === 'Run' && s.parent === 'Opts'), 'Run 应登记为 Opts 方法')
  assert.ok(syms.some(s => s.kind === 'method' && s.name === 'Compute' && s.parent === 'Opts'), 'Compute 应登记')
  const sites = extractCallSites(code, syms, 'csharp')
  assert.ok(!sites.some(s => s.name === 'Run' || s.name === 'Compute'), '方法签名不是调用点')
})

test('C#：interface 属性与默认实现方法不混淆', () => {
  const code = [
    'public interface Opts {',
    '  string Name { get; set; }',
    '  void Close() { return; }',
    '}',
  ].join('\n')
  const syms = extractSymbols(code, 'csharp')
  assert.ok(!syms.some(s => s.kind === 'method' && s.name === 'Name'), '属性不登记为方法')
  // 默认实现（C# 8，带方法体）既有行为本就登记
  assert.ok(syms.some(s => s.kind === 'method' && s.name === 'Close' && s.parent === 'Opts'), '默认实现方法登记')
})

test('索引：Java interface 方法签名不再产生假的跨文件调用边', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-java-iface-'))
  nodefs.writeFileSync(path.join(dir, 'a.java'),
    'public interface Opts {\n  void run();\n}\nclass Caller {\n  void call(Opts o) { o.run(); }\n}\n')
  nodefs.writeFileSync(path.join(dir, 'b.java'), 'class B {\n  void run() {}\n}\n')
  const doc = await buildIndex(makeFakeFs(dir), dir)
  const calls = doc.calls ?? []
  assert.equal(calls.some(c => c.to === 'b.java' && c.toSymbol === 'run' && c.line === 2), false,
    'interface 方法签名（第 2 行）不得解析出指向同类名的假调用边')
})

test('索引：C# interface 方法签名不再产生假的跨文件调用边', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-cs-iface-'))
  nodefs.writeFileSync(path.join(dir, 'a.cs'),
    'public interface Opts {\n  void Run();\n}\nclass Caller {\n  void Call(Opts o) { o.Run(); }\n}\n')
  nodefs.writeFileSync(path.join(dir, 'b.cs'), 'class B {\n  void Run() {}\n}\n')
  const doc = await buildIndex(makeFakeFs(dir), dir)
  const calls = doc.calls ?? []
  assert.equal(calls.some(c => c.to === 'b.cs' && c.toSymbol === 'Run' && c.line === 2), false,
    'interface 方法签名（第 2 行）不得解析出指向同类名的假调用边')
})
