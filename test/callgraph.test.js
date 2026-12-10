/**
 * 函数级调用图测试：词法提取、唯一定义归因、查询、与文件级 edges 的隔离。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import * as nodefs from 'node:fs'
import * as path from 'node:path'
import os from 'node:os'
import { makeFakeFs } from './fake-fs.mjs'
import { buildIndex } from '../src/indexer.js'
import { extractSymbols } from '../src/symbols.js'
import { readIndex } from '../src/assets.js'
import {
  extractCallSites, extractCalls, extractReceiverOrigins, producerIsExternal,
  buildCallEdges, buildImportBindings, callersFor, calleesFor,
  collectCallGraph, extractClassInheritance, MAX_CALL_SITES_PER_FILE, MAX_CALL_EDGES_PER_QUERY,
} from '../src/callgraph.js'
import { resolveReexportOrigins, buildReexportMaps } from '../src/reexports.js'

/** 构造临时项目目录：相对路径 → 文件内容。 */
function makeProject(files) {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-callgraph-'))
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel)
    nodefs.mkdirSync(path.dirname(abs), { recursive: true })
    nodefs.writeFileSync(abs, content)
  }
  return dir
}

test('extractCallSites：函数内调用点按行归属到最近的函数', () => {
  const code = [
    'function alpha() {',
    '  function inner() {',
    '    helper()',
    '  }',
    '  helper()',
    '}',
    'function helper() {}',
  ].join('\n')
  const sites = extractCallSites(code, extractSymbols(code, 'javascript'))
  assert.deepEqual(sites.map(s => [s.name, s.line, s.owner]), [
    ['helper', 3, 'inner'],
    ['helper', 5, 'alpha'],
  ], '嵌套函数归属到内层，外层调用归属到外层')
})

test('extractCallSites：排除注释、字符串与定义行上的签名括号', () => {
  const code = [
    '// helper()',
    'const text = "helper()"',
    'function alpha() {',
    '  /* helper() */ helper()',
    '}',
    'function helper() {}',
  ].join('\n')
  const sites = extractCallSites(code, extractSymbols(code, 'javascript'))
  assert.deepEqual(sites.map(s => [s.name, s.line]), [['helper', 4]], '只剩真实调用点')
})

test('extractCallSites：Python def 行排除、普通调用被捕获', () => {
  const code = [
    'def alpha():',
    '    beta(1)',
    '',
    'def beta(n):',
    '    return n',
  ].join('\n')
  const sites = extractCallSites(code, extractSymbols(code, 'python'))
  assert.deepEqual(sites.map(s => [s.name, s.line, s.owner]), [['beta', 2, 'alpha']])
})

test('extractCallSites：Python 三引号 docstring / 跨行字符串整体遮蔽', () => {
  const code = [
    'def alpha():',
    '    """示例：',
    '    pool.acquire()',
    '    beta("x")',
    '    """',
    "    raw = '''",
    '    beta(1)',
    "    '''",
    '    beta(2)',
    '    """单行 """',
    '    return beta(3)',
    '',
    'def beta(n):',
    '    return n',
  ].join('\n')
  const sites = extractCallSites(code, extractSymbols(code, 'python'))
  assert.deepEqual(sites.map(s => [s.name, s.line]), [['beta', 9], ['beta', 11]], 'docstring/跨行字符串里的示例不是调用点，真实调用保留')
  assert.deepEqual(sites.map(s => s.owner), ['alpha', 'alpha'])
})

test('extractClassInheritance：docstring 里的 class 声明不算继承', () => {
  const code = [
    'class Real(Base):',
    '    """',
    '    class Fake(unittest.TestCase):',
    '    """',
    '    pass',
  ].join('\n')
  const rels = extractClassInheritance(code, 'python')
  assert.deepEqual(rels.map(rel => [rel.name, rel.base]), [['Real', 'Base']])
})

test('extractCallSites：三引号内转义引号不提前闭合（Python）', () => {
  const code = [
    'def alpha():',
    '    """文档里含转义引号 \\""" 后仍是同一字符串"""',
    '    beta()',
    '    return beta(1)',
    '',
    'def beta(n):',
    '    return n',
  ].join('\n')
  const sites = extractCallSites(code, extractSymbols(code, 'python'), 'python')
  assert.deepEqual(sites.map(s => [s.name, s.line, s.owner]), [['beta', 3, 'alpha'], ['beta', 4, 'alpha']], '转义引号后的真实调用保留，不被后续假三引号吞掉')
})

test('extractCallSites：C 风格块注释不嵌套，注释里的斜杠星号不吞真实代码', () => {
  const code = [
    '/* 外层注释里举例 /* 内层 */ realCall();',
    'after();',
    'function realCall() {}',
    'function after() {}',
  ].join('\n')
  const sites = extractCallSites(code, extractSymbols(code, 'javascript'))
  assert.deepEqual(sites.map(s => s.name), ['realCall', 'after'], 'JS/Java/C 等块注释在第一个星号斜杠结束，后续真实调用必须保留')
})

test('extractCallSites：Swift 块注释按规范嵌套', () => {
  const code = [
    '/* 嵌套 /* 内层 */',
    'realCall(); 仍在外层注释里 */',
    'after()',
    'func realCall() {}',
    'func after() {}',
  ].join('\n')
  const sites = extractCallSites(code, extractSymbols(code, 'swift'), 'swift')
  assert.deepEqual(sites.map(s => [s.name, s.line]), [['after', 3]], 'Swift 嵌套块注释需配平才结束，配平前的 realCall 在注释内；after 在注释外保留')
})

test('extractCallSites：C 风格块注释不嵌套时同样代码的对照', () => {
  const js = [
    '/* 嵌套 /* 内层 */',
    'realCall(); 仍在外层注释里 */',
    'function realCall() {}',
  ].join('\n')
  const sites = extractCallSites(js, extractSymbols(js, 'javascript'), 'javascript')
  assert.deepEqual(sites.map(s => s.name), ['realCall'], 'JS 第一个星号斜杠即结束注释，realCall 是真实调用')
})

test('extractCallSites：Python 尾随注释不泄漏假调用点', () => {
  const code = [
    'def compute(x):',
    '    return x',
    '',
    'def main():',
    '    result = compute(1)  # 复算时调用 compute(x) 再取一次',
    '    return result',
  ].join('\n')
  const sites = extractCallSites(code, extractSymbols(code, 'python'), 'python')
  assert.deepEqual(sites.map(s => [s.name, s.line]), [['compute', 5]], '尾随注释里的示例不重复计数；Python 词法里 # 无条件开始注释')
})

test('extractCallSites：非 # 语言的尾随井号不当作注释（JS 私有字段保护）', () => {
  const code = [
    'class Counter {',
    '  #n = 0',
    '  bump() { this.#n += 1; return step(this.#n) }',
    '}',
    'function step(n) { return n }',
  ].join('\n')
  const sites = extractCallSites(code, extractSymbols(code, 'javascript'), 'javascript')
  assert.deepEqual(sites.map(s => [s.name, s.line]), [['step', 3]], 'JS 行首 #n 私有字段、this.#n 成员访问都不当注释；step 调用保留')
})

test('extractClassInheritance：Python 尾随注释里的 class 不算继承', () => {
  const code = [
    'class Real(Base):  # 旧实现 class Legacy(OldBase): 保留备查',
    '    pass',
  ].join('\n')
  const rels = extractClassInheritance(code, 'python')
  assert.deepEqual(rels.map(rel => [rel.name, rel.base]), [['Real', 'Base']], 'extractClassInheritance 传入 lang 后尾随注释同样被遮蔽')
})

test('extractCallSites：控制流关键字与未知名字保留为站点但由解析阶段过滤', () => {
  const code = ['function alpha() {', '  if (ready) {}', '  return value', '}', 'function ready() {}'].join('\n')
  const sites = extractCallSites(code, extractSymbols(code, 'javascript'))
  assert.deepEqual(sites, [], 'if/return 等关键字不作为调用点')
})

test('extractCallSites：单文件调用点有界', () => {
  const lines = ['function alpha() {']
  for (let i = 0; i < MAX_CALL_SITES_PER_FILE + 20; i += 1) lines.push(`  f${i}()`)
  lines.push('}')
  const sites = extractCallSites(lines.join('\n'), extractSymbols(lines.join('\n'), 'javascript'))
  assert.equal(sites.length, MAX_CALL_SITES_PER_FILE)
})

test('buildCallEdges：本地唯一定义优先、跨文件唯一归因、歧义/未找到不建边', () => {
  const fn = (name, line, endLine) => ({ name, kind: 'function', line, endLine, exported: true })
  const files = [
    {
      path: 'a.js',
      symbols: [fn('alpha', 1, 3), fn('beta', 5, 6)],
      callSites: [{ name: 'beta', line: 2, owner: 'alpha' }, { name: 'missing', line: 3, owner: 'alpha' }],
    },
    {
      path: 'b.js',
      symbols: [fn('gamma', 1, 3)],
      callSites: [
        { name: 'alpha', line: 2, owner: 'gamma' },
        { name: 'beta', line: 3, owner: 'gamma' },
      ],
    },
    {
      path: 'c.js',
      symbols: [fn('beta', 1, 2)],
      callSites: [],
    },
  ]
  const { calls, ambiguous, unresolved } = buildCallEdges(files)
  assert.deepEqual(calls, [
    { from: 'a.js', fromSymbol: 'alpha', line: 2, to: 'a.js', toSymbol: 'beta' },
    { from: 'b.js', fromSymbol: 'gamma', line: 2, to: 'a.js', toSymbol: 'alpha' },
  ], 'a.js 本地 beta 优先；b.js 跨文件 alpha 唯一；b.js 的 beta 歧义不建边')
  assert.equal(ambiguous, 1)
  assert.equal(unresolved, 1)
})

test('callersFor / calleesFor：按符号归因、去重、排序且有界', () => {
  const calls = [
    { from: 'b.js', fromSymbol: 'run', line: 2, to: 'a.js', toSymbol: 'alpha' },
    { from: 'b.js', fromSymbol: 'run', line: 2, to: 'a.js', toSymbol: 'alpha' },
    { from: 'c.js', fromSymbol: null, line: 9, to: 'a.js', toSymbol: 'alpha' },
    { from: 'a.js', fromSymbol: 'alpha', line: 3, to: 'a.js', toSymbol: 'beta' },
  ]
  assert.deepEqual(callersFor(calls, 'a.js', 'alpha'), [
    { path: 'b.js', symbol: 'run', line: 2 },
    { path: 'c.js', symbol: '', line: 9 },
  ], '去重后按路径/行排序；模块顶层调用者用空串')
  assert.deepEqual(calleesFor(calls, 'a.js', 'alpha'), [
    { path: 'a.js', symbol: 'beta', line: 3 },
  ])
  assert.deepEqual(calleesFor(calls, 'a.js', 'nope'), [], '未知符号返回空')
})

test('callersFor：超过上限时截断', () => {
  const calls = Array.from({ length: MAX_CALL_EDGES_PER_QUERY + 5 }, (_, i) => ({
    from: `f${i}.js`, fromSymbol: 'caller', line: i + 1, to: 'a.js', toSymbol: 'target',
  }))
  assert.equal(callersFor(calls, 'a.js', 'target').length, MAX_CALL_EDGES_PER_QUERY)
})

test('collectCallGraph：展开函数/方法与类符号并按文件上限跳过', () => {
  const calls = [
    { from: 'b.js', fromSymbol: 'run', line: 2, to: 'a.js', toSymbol: 'alpha' },
    { from: 'a.js', fromSymbol: 'alpha', line: 3, to: 'a.js', toSymbol: 'beta' },
  ]
  const matches = [
    {
      path: 'a.js',
      symbols: [
        { name: 'alpha', kind: 'function', line: 1, endLine: 3, exported: true },
        { name: 'TYPE', kind: 'class', line: 5, endLine: 6, exported: true },
      ],
    },
    { path: 'x.js', symbols: [{ name: 'other', kind: 'function', line: 1, endLine: 2, exported: true }] },
    { path: 'y.js', symbols: [{ name: 'extra', kind: 'function', line: 1, endLine: 2, exported: true }] },
  ]
  const out = collectCallGraph(calls, matches, 2)
  assert.deepEqual(out.callGraph.map(e => [e.path, e.symbol]),
    [['a.js', 'alpha'], ['a.js', 'TYPE'], ['x.js', 'other']], '类符号也展开（无构造边时为空）')
  assert.deepEqual(out.callGraph[0].calledBy, [{ path: 'b.js', symbol: 'run', line: 2 }])
  assert.deepEqual(out.callGraph[0].calls, [{ path: 'a.js', symbol: 'beta', line: 3 }])
  assert.deepEqual(out.callGraph[1].calledBy, [], 'TYPE 无实例化边')
  assert.equal(out.skipped, 1, '超出展开文件上限的符号数被报告')
})

test('端到端：buildIndex 产出独立 calls，且不污染文件级 edges', async () => {
  const dir = makeProject({
    'src/a.js': 'export function alpha() { return beta() }\nexport function beta() { return 1 }\n',
    'src/b.js': "import { alpha } from './a.js'\nexport function run() { return alpha() }\n",
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.ok(doc.calls.some(e => e.from === 'src/b.js' && e.to === 'src/a.js'
    && e.fromSymbol === 'run' && e.toSymbol === 'alpha' && e.line === 2), '跨文件调用被归因')
  assert.ok(doc.calls.some(e => e.from === 'src/a.js' && e.to === 'src/a.js'
    && e.fromSymbol === 'alpha' && e.toSymbol === 'beta'), '同文件调用被归因')
  assert.equal(doc.stats.calls, doc.calls.length)
  assert.ok(doc.files.every(f => Array.isArray(f.callSites)), '每文件存调用点供增量复用')
  assert.ok(!doc.edges.some(e => e.kind === 'calls'), 'calls 不混入 edges')
  assert.ok(doc.edges.every(e => typeof e.from === 'string' && typeof e.to === 'string'), '既有边结构不变')
})

test('端到端：增量复用保留 calls（源码 digest 未变且解析器版本一致）', async () => {
  const dir = makeProject({
    'src/a.js': 'export function alpha() { return beta() }\nexport function beta() {}\n',
  })
  const fs = makeFakeFs(dir)
  const first = await buildIndex(fs, dir)
  const second = await buildIndex(fs, dir, { previous: first })
  assert.equal(second.stats.reused, 1)
  assert.deepEqual(second.calls, first.calls, '复用调用点后调用边保持一致')
})

test('extractCallSites：捕获 this/super/类名限定符与调用方所属类 parent', () => {
  const code = [
    'class A {',
    '  foo() { this.bar(); A.helper() }',
    '  bar() {}',
    '}',
    'class B {',
    '  baz() { super.bar() }',
    '}',
  ].join('\n')
  const sites = extractCallSites(code, extractSymbols(code, 'javascript'))
  const foo = sites.filter(site => site.owner === 'foo')
  assert.ok(foo.some(site => site.name === 'bar' && site.receiver === 'this' && site.ownerParent === 'A'))
  assert.ok(foo.some(site => site.name === 'helper' && site.receiver === 'A'))
  assert.ok(sites.some(site => site.name === 'bar' && site.receiver === 'super' && site.ownerParent === 'B'))
})

test('buildCallEdges：类名限定符把跨文件同名方法收窄到该类', () => {
  const method = (parent, line) => ({ name: 'bar', kind: 'method', line, endLine: line, exported: true, parent })
  const files = [
    {
      path: 'app.js',
      symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 3, exported: true }],
      callSites: [{ name: 'bar', line: 2, owner: 'run', ownerParent: '', receiver: 'Other' }],
    },
    { path: 'base.js', symbols: [method('Base', 1)], callSites: [] },
    { path: 'other.js', symbols: [method('Other', 1)], callSites: [] },
  ]
  const { calls, ambiguous } = buildCallEdges(files)
  assert.deepEqual(calls, [
    { from: 'app.js', fromSymbol: 'run', line: 2, to: 'other.js', toSymbol: 'bar' },
  ], 'receiver=Other 命中 parent=Other 的唯一候选')
  assert.equal(ambiguous, 0)
})

test('buildCallEdges：收窄无果时保持歧义，不误归因', () => {
  const method = (parent, line) => ({ name: 'bar', kind: 'method', line, endLine: line, exported: true, parent })
  const files = [
    {
      path: 'app.js',
      symbols: [{ name: 'foo', kind: 'method', line: 1, endLine: 3, exported: true, parent: 'Unknown' }],
      callSites: [{ name: 'bar', line: 2, owner: 'foo', ownerParent: 'Unknown', receiver: 'this' }],
    },
    { path: 'base.js', symbols: [method('Base', 1)], callSites: [] },
    { path: 'other.js', symbols: [method('Other', 1)], callSites: [] },
  ]
  const { calls, ambiguous } = buildCallEdges(files)
  assert.deepEqual(calls, [], '没有 parent=Unknown 的候选，保持歧义不建边')
  assert.equal(ambiguous, 1)
})

test('旧索引读取：内存补齐空 calls 与 callSites', async () => {
  const dir = makeProject({})
  const asset = path.join(dir, '.dsh-repowiki')
  nodefs.mkdirSync(asset, { recursive: true })
  nodefs.writeFileSync(path.join(asset, 'index.json'), JSON.stringify({
    schemaVersion: 6,
    files: [{ path: 'a.js', lang: 'javascript', symbols: [], imports: [], lines: 1, digest: 'x' }],
    edges: [],
    stats: { files: 1, symbols: 0, edges: 0 },
  }))
  const doc = await readIndex(makeFakeFs(dir), dir)
  assert.ok(doc, 'v6 索引仍可读')
  assert.deepEqual(doc.calls, [])
  assert.deepEqual(doc.files[0].callSites, [])
})

test('extractCallSites：从 new 赋值与类型标注推断 receiver 类型', () => {
  const code = [
    'function run() {',
    '  const svc = new Service()',
    '  let repo: Repository = makeRepo()',
    '  svc.save()',
    '  repo.find()',
    '}',
  ].join('\n')
  const sites = extractCallSites(code, extractSymbols(code, 'javascript'))
  const save = sites.find(site => site.name === 'save')
  assert.ok(save, '捕获 svc.save()')
  assert.equal(save.receiver, 'svc')
  assert.equal(save.receiverType, 'Service', 'new 赋值推断出类型')
  const find = sites.find(site => site.name === 'find')
  assert.equal(find.receiverType, 'Repository', '类型标注推断出类型')
})

test('buildCallEdges：变量名 receiver 经 new 推断类型后收窄跨文件同名方法', () => {
  const method = (parent, line) => ({ name: 'save', kind: 'method', line, endLine: line, exported: true, parent })
  const files = [
    {
      path: 'app.js',
      symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 4, exported: true }],
      callSites: [{ name: 'save', line: 4, owner: 'run', ownerParent: '', receiver: 'svc', receiverType: 'Service' }],
    },
    { path: 'service.js', symbols: [method('Service', 1)], callSites: [] },
    { path: 'repo.js', symbols: [method('Repository', 1)], callSites: [] },
  ]
  const { calls, ambiguous } = buildCallEdges(files)
  assert.deepEqual(calls, [
    { from: 'app.js', fromSymbol: 'run', line: 4, to: 'service.js', toSymbol: 'save' },
  ], 'svc 推断为 Service，收窄到 service.js#save')
  assert.equal(ambiguous, 0)
})

test('buildCallEdges：已知外部 API 与真正的未解析分开计数', () => {
  const files = [{
    path: 'app.js',
    symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 8, exported: true }],
    callSites: [
      { name: 'max', line: 2, owner: 'run', ownerParent: '', receiver: 'Math' },
      { name: 'join', line: 3, owner: 'run', ownerParent: '', receiver: 'path' },
      { name: 'map', line: 4, owner: 'run', ownerParent: '', receiver: 'items' },
      { name: 'Number', line: 5, owner: 'run', ownerParent: '', receiver: '' },
      { name: 'totallyUnknown', line: 6, owner: 'run', ownerParent: '', receiver: '' },
    ],
  }]
  const { calls, external, unresolved, ambiguous } = buildCallEdges(files)
  assert.deepEqual(calls, [])
  assert.equal(external, 4, 'Math/path/内置原型方法/全局构造器分流为外部')
  assert.equal(unresolved, 1, '只有真正未知的名字计入未解析')
  assert.equal(ambiguous, 0)
})

test('buildCallEdges：本仓库同名函数不被外部白名单误标', () => {
  const files = [
    {
      path: 'app.js',
      symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 3, exported: true }],
      callSites: [{ name: 'get', line: 2, owner: 'run', ownerParent: '', receiver: '' }],
    },
    {
      path: 'util.js',
      symbols: [{ name: 'get', kind: 'function', line: 1, endLine: 2, exported: true }],
      callSites: [],
    },
  ]
  const { calls, external } = buildCallEdges(files)
  assert.equal(calls.length, 1, '本仓库 get 正常建边')
  assert.equal(external, 0, '命中仓库定义时不套用外部白名单')
})

test('extractClassInheritance：只取高置信 extends / Python 基类声明', () => {
  const code = [
    'class Dog extends Animal {}',
    'class Cat(Animal):',
    '  pass',
    '// class Fake extends Ghost {}',
    'const note = "class Fake2 extends Ghost2"',
    'interface I extends J {}',
  ].join('\n')
  assert.deepEqual(extractClassInheritance(code), [
    { name: 'Dog', base: 'Animal' },
    { name: 'Cat', base: 'Animal' },
  ], '注释、字符串与 interface 不产生类继承声明')
})

test('extractClassInheritance：Python 带点基类与多基类', () => {
  const code = [
    'class TestApi(unittest.TestCase):',
    '  pass',
    'class Multi(A, pkg.B, metaclass=Meta, **kwargs):',
    '  pass',
    'class Generic(Base[int]):',
    '  pass',
    'class NoBase:',
    '  pass',
  ].join('\n')
  assert.deepEqual(extractClassInheritance(code, 'python'), [
    { name: 'TestApi', base: 'TestCase', module: 'unittest' },
    { name: 'Multi', base: 'A' },
    { name: 'Multi', base: 'B', module: 'pkg' },
    { name: 'Generic', base: 'Base' },
  ], '带点基类保留模块前缀，多基类逐个记录，metaclass 与 kwargs 跳过')
})

test('buildCallEdges：this.method 在本类无定义时沿父类链归因', () => {
  const method = (parent, line, name = 'speak') => ({
    name, kind: 'method', line, endLine: line, exported: true, parent,
  })
  const files = [
    {
      path: 'dog.js',
      symbols: [
        { name: 'Dog', kind: 'class', line: 1, endLine: 3, exported: true },
        { name: 'bark', kind: 'method', line: 2, endLine: 2, exported: true, parent: 'Dog' },
      ],
      callSites: [{ name: 'speak', line: 2, owner: 'bark', ownerParent: 'Dog', receiver: 'this' }],
      classInheritance: [{ name: 'Dog', base: 'Animal' }],
    },
    {
      path: 'animal.js',
      symbols: [{ name: 'Animal', kind: 'class', line: 1, endLine: 2, exported: true }, method('Animal', 2)],
      callSites: [],
    },
    { path: 'other.js', symbols: [method('Other', 1)], callSites: [] },
  ]
  const { calls, ambiguous } = buildCallEdges(files)
  assert.deepEqual(calls, [
    { from: 'dog.js', fromSymbol: 'bark', line: 2, to: 'animal.js', toSymbol: 'speak' },
  ], '沿 Dog → Animal 找到唯一 speak 定义')
  assert.equal(ambiguous, 0)
})

test('buildCallEdges：super.method 跳过自身类从父类开始', () => {
  const speak = (parent, line) => ({ name: 'speak', kind: 'method', line, endLine: line, exported: true, parent })
  const files = [
    {
      path: 'dog.js',
      symbols: [
        { name: 'Dog', kind: 'class', line: 1, endLine: 3, exported: true },
        speak('Dog', 2),
      ],
      callSites: [{ name: 'speak', line: 2, owner: 'speak', ownerParent: 'Dog', receiver: 'super' }],
      classInheritance: [{ name: 'Dog', base: 'Animal' }],
    },
    {
      path: 'animal.js',
      symbols: [{ name: 'Animal', kind: 'class', line: 1, endLine: 3, exported: true }, speak('Animal', 2)],
      callSites: [],
    },
  ]
  const { calls } = buildCallEdges(files)
  assert.ok(calls.some(edge => edge.from === 'dog.js' && edge.to === 'animal.js'),
    'super.speak() 归因到父类而非自身')
})

test('buildCallEdges：继承关系歧义时不沿链猜测', () => {
  const speak = (parent) => ({ name: 'speak', kind: 'method', line: 1, endLine: 1, exported: true, parent })
  const files = [
    {
      path: 'dog.js',
      symbols: [{ name: 'Dog', kind: 'class', line: 1, endLine: 2, exported: true }],
      callSites: [{ name: 'speak', line: 2, owner: null, ownerParent: 'Dog', receiver: 'this' }],
      classInheritance: [{ name: 'Dog', base: 'Animal' }, { name: 'Dog', base: 'Pet' }],
    },
    { path: 'animal.js', symbols: [speak('Animal')], callSites: [] },
    { path: 'pet.js', symbols: [speak('Pet')], callSites: [] },
  ]
  const { calls, ambiguous } = buildCallEdges(files)
  assert.deepEqual(calls, [], '同名类多条继承声明：不猜父类')
  assert.equal(ambiguous, 1)
})

test('extractClassInheritance：C#/Kotlin/Swift 冒号语法与接口/协议排除', () => {
  const cs = [
    'public class Dog : Animal, IFoo {',
    '  public void Bark() {}',
    '}',
    'public class Cat : IFoo {}',
  ].join('\n')
  assert.deepEqual(extractClassInheritance(cs, 'csharp'), [
    { name: 'Dog', base: 'Animal' },
  ], 'C# 只取第一个非 I 前缀基础项')

  const kotlin = [
    'open class Dog : Animal() {',
    'class Cat : Runnable {',
  ].join('\n')
  assert.deepEqual(extractClassInheritance(kotlin, 'kotlin'), [
    { name: 'Dog', base: 'Animal' },
  ], 'Kotlin 只取带构造括号的基类，接口无括号')

  const swift = [
    'public final class UserService: Repository {',
    'class A: CustomDelegate {}',
    'protocol P: AnyObject {}',
  ].join('\n')
  assert.deepEqual(extractClassInheritance(swift, 'swift'), [
    { name: 'UserService', base: 'Repository' },
  ], 'Swift 只取 class/actor 且排除协议后缀')
})

test('buildCallEdges：基类没有本地 class 定义时不进入继承图', () => {
  const speak = (parent, line) => ({ name: 'speak', kind: 'method', line, endLine: line, exported: true, parent })
  const files = [
    {
      path: 'app.js',
      symbols: [{ name: 'Dog', kind: 'class', line: 1, endLine: 2, exported: true }],
      callSites: [{ name: 'speak', line: 2, owner: null, ownerParent: 'Dog', receiver: 'this' }],
      classInheritance: [{ name: 'Dog', base: 'ExternalBase' }],
    },
    {
      path: 'ext.js',
      symbols: [speak('ExternalBase', 1), speak('Other', 3)],
      callSites: [],
    },
  ]
  const { calls, ambiguous } = buildCallEdges(files)
  assert.deepEqual(calls, [], '外部基类没有本地 class 定义，不据此收窄')
  assert.equal(ambiguous, 1)
})

test('buildCallEdges：Python/Ruby 的 self.method 沿继承链归因', () => {
  const speak = (parent, line) => ({ name: 'speak', kind: 'method', line, endLine: line, exported: false, parent })
  const files = [
    {
      path: 'dog.py',
      symbols: [
        { name: 'Dog', kind: 'class', line: 1, endLine: 3, exported: false },
        { name: 'bark', kind: 'method', line: 2, endLine: 2, exported: false, parent: 'Dog' },
      ],
      callSites: [{ name: 'speak', line: 2, owner: 'bark', ownerParent: 'Dog', receiver: 'self' }],
      classInheritance: [{ name: 'Dog', base: 'Animal' }],
    },
    {
      path: 'animal.py',
      symbols: [{ name: 'Animal', kind: 'class', line: 1, endLine: 3, exported: false }, speak('Animal', 2)],
      callSites: [],
    },
  ]
  const { calls, ambiguous } = buildCallEdges(files)
  assert.ok(calls.some(edge => edge.from === 'dog.py' && edge.to === 'animal.py'),
    'self.speak() 沿 Dog → Animal 归因')
  assert.equal(ambiguous, 0)
})

test('buildImportBindings：具名导入与本地别名登记，再导出/通配不产生本地绑定', () => {
  const bindings = buildImportBindings([
    { from: 'b.js', to: 'a.js', kind: 'import', symbols: ['foo', '*'], aliases: [{ from: 'foo', to: 'bar' }] },
    { from: 'b.js', to: 'barrel.js', kind: 'export-from', symbols: ['foo'], aliases: [{ from: 'foo', to: 'hidden' }] },
    { from: 'c.js', to: 'x.js', kind: 'import', symbols: ['*'] },
  ])
  assert.deepEqual([...bindings.get('b.js').keys()].sort(), ['bar'], '`foo as bar` 只登记本地名 bar，原名 foo 不在作用域内')
  assert.deepEqual([...bindings.get('b.js').get('bar').paths], ['a.js'])
  assert.deepEqual([...bindings.get('b.js').get('bar').names], ['foo'])
  assert.equal(bindings.has('c.js'), false, '通配符导入没有本地绑定名')
})

test('buildImportBindings：未改名的同批导入仍登记原名', () => {
  const bindings = buildImportBindings([
    { from: 'b.js', to: 'a.js', kind: 'import', symbols: ['keep', 'renamed'], aliases: [{ from: 'renamed', to: 'alias' }] },
  ])
  assert.deepEqual([...bindings.get('b.js').keys()].sort(), ['alias', 'keep'], '同一批导入里未改名的名字照常绑定')
  assert.deepEqual([...bindings.get('b.js').get('keep').names], ['keep'])
  assert.deepEqual([...bindings.get('b.js').get('alias').names], ['renamed'])
})

test('buildCallEdges：别名导入只归因本地名，原名调用不借道来源文件', () => {
  const shared = path => ({ name: 'shared', kind: 'function', line: 1, endLine: 2, exported: true, path })
  const files = [
    { path: 'a.js', symbols: [shared('a.js')], callSites: [] },
    { path: 'other.js', symbols: [shared('other.js')], callSites: [] },
    {
      path: 'b.js',
      symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 4, exported: true }],
      callSites: [
        { name: 'bar', line: 2, owner: 'run', receiver: '' },
        { name: 'shared', line: 3, owner: 'run', receiver: '' },
      ],
    },
  ]
  const edges = [
    { from: 'b.js', to: 'a.js', kind: 'import', symbols: ['shared'], aliases: [{ from: 'shared', to: 'bar' }] },
  ]
  const { calls, ambiguous } = buildCallEdges(files, edges)
  assert.deepEqual(calls, [
    { from: 'b.js', fromSymbol: 'run', line: 2, to: 'a.js', toSymbol: 'shared' },
  ], '本地别名 bar() 归因；原名 shared() 在 b.js 不在作用域，不建边')
  assert.equal(ambiguous, 1, 'shared() 两个同名定义，保持歧义')
  const withoutImports = buildCallEdges(files)
  assert.deepEqual(withoutImports.calls, [], '没有导入证据时保持歧义')
  assert.equal(withoutImports.ambiguous, 1, 'shared() 两个同名定义仍歧义')
  assert.equal(withoutImports.unresolved, 1, 'bar() 没有同名定义，计入未解析')
})

test('buildCallEdges：别名导入不把同一个调用凭空判成歧义', () => {
  const shared = path => ({ name: 'shared', kind: 'function', line: 1, endLine: 2, exported: true, path })
  const files = [
    { path: 'core.js', symbols: [shared('core.js')], callSites: [] },
    { path: 'decoy.js', symbols: [shared('decoy.js')], callSites: [] },
    {
      path: 'use.js',
      symbols: [{ name: 'one', kind: 'function', line: 1, endLine: 3, exported: true }],
      callSites: [{ name: 'again', line: 2, owner: 'one', receiver: '' }],
    },
  ]
  const edges = [
    { from: 'use.js', to: 'core.js', kind: 'import', symbols: ['shared'], aliases: [{ from: 'shared', to: 'again' }] },
    { from: 'use.js', to: 'decoy.js', kind: 'import', symbols: ['shared'], aliases: [{ from: 'shared', to: 'decoyAgain' }] },
  ]
  const { calls, ambiguous } = buildCallEdges(files, edges)
  assert.deepEqual(calls, [
    { from: 'use.js', fromSymbol: 'one', line: 2, to: 'core.js', toSymbol: 'shared' },
  ], 'again() 只绑定 core.js，不被第二个别名导入拖成歧义')
  assert.equal(ambiguous, 0)
})

test('buildCallEdges：receiver 类型按导入类定义文件收窄同名方法', () => {
  const method = parent => ({ name: 'configure', kind: 'method', line: 2, endLine: 2, parent, exported: true })
  const service = { name: 'Service', kind: 'class', line: 1, endLine: 4, exported: true }
  const files = [
    { path: 'svcA.ts', symbols: [service, method('Service')], callSites: [] },
    { path: 'svcB.ts', symbols: [service, method('Service')], callSites: [] },
    {
      path: 'app.ts',
      symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 5, exported: true }],
      callSites: [{ name: 'configure', line: 3, owner: 'run', receiver: 'svc', receiverType: 'Service' }],
    },
  ]
  const edges = [{ from: 'app.ts', to: 'svcA.ts', kind: 'import', symbols: ['Service'] }]
  const { calls, ambiguous } = buildCallEdges(files, edges)
  assert.deepEqual(calls, [
    { from: 'app.ts', fromSymbol: 'run', line: 3, to: 'svcA.ts', toSymbol: 'configure' },
  ])
  assert.equal(ambiguous, 0)
  assert.equal(buildCallEdges(files).ambiguous, 1, '无导入证据时两个 Service.configure 仍歧义')
})

test('buildCallEdges：本文件定义优先于同名导入绑定', () => {
  const files = [
    {
      path: 'a.js',
      symbols: [{ name: 'foo', kind: 'function', line: 1, endLine: 2, exported: true }],
      callSites: [],
    },
    {
      path: 'b.js',
      symbols: [
        { name: 'run', kind: 'function', line: 1, endLine: 3, exported: true },
        { name: 'foo', kind: 'function', line: 5, endLine: 6, exported: true },
      ],
      callSites: [{ name: 'foo', line: 2, owner: 'run', receiver: '' }],
    },
  ]
  const { calls } = buildCallEdges(files, [{ from: 'b.js', to: 'a.js', kind: 'import', symbols: ['foo'] }])
  assert.deepEqual(calls, [
    { from: 'b.js', fromSymbol: 'run', line: 2, to: 'b.js', toSymbol: 'foo' },
  ], '局部定义仍优先，导入绑定不覆盖')
})

test('buildCallEdges：再导出别名不作为调用方本地绑定', () => {
  const fn = name => ({ name: name === 'run' ? 'run' : 'shared', kind: 'function', line: 1, endLine: 2, exported: true })
  const files = [
    { path: 'a.js', symbols: [fn('shared')], callSites: [] },
    { path: 'other.js', symbols: [fn('shared')], callSites: [] },
    {
      path: 'barrel.js',
      symbols: [fn('run')],
      callSites: [{ name: 'hidden', line: 2, owner: 'run', receiver: '' }],
    },
  ]
  const edges = [
    { from: 'barrel.js', to: 'a.js', kind: 'export-from', symbols: ['shared'], aliases: [{ from: 'shared', to: 'hidden' }] },
  ]
  const { calls, unresolved } = buildCallEdges(files, edges)
  assert.deepEqual(calls, [])
  assert.equal(unresolved, 1, '再导出的 hidden 不是本文件可见的调用绑定')
})

test('extractCallSites：Python 关键字伪调用被排除，JS 同名函数不受影响', () => {
  const py = [
    'def f(x):',
    '  if x in (1, 2):',
    '  if not (x):',
    '  assert (x)',
    '  print(x)',
  ].join('\n')
  const pySites = extractCallSites(py, extractSymbols(py, 'python'), 'python')
  assert.deepEqual(pySites.map(s => [s.name, s.line]), [['print', 5]])

  const js = [
    'function f() {',
    '  not(x)',
    '  is(x)',
    '}',
    'function not() {}',
    'function is() {}',
  ].join('\n')
  const jsSites = extractCallSites(js, extractSymbols(js, 'javascript'))
  assert.deepEqual(jsSites.map(s => s.name), ['not', 'is'], 'JS 不套用 Python 关键字表')
})

test('buildCallEdges：Python 内置函数按语言分流为 external', () => {
  const files = [{
    path: 'a.py',
    lang: 'python',
    symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 4 }],
    callSites: [
      { name: 'len', line: 2, owner: 'run' },
      { name: 'print', line: 3, owner: 'run' },
      { name: 'custom', line: 4, owner: 'run' },
    ],
  }]
  const { calls, external, unresolved } = buildCallEdges(files)
  assert.deepEqual(calls, [], '外部调用不建边')
  assert.equal(external, 2)
  assert.equal(unresolved, 1, '未知名字仍是真正的召回缺口')
})

test('buildCallEdges：Python 模块 receiver 算外部，局部变量不算', () => {
  const files = [{
    path: 'a.py',
    lang: 'python',
    symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 5 }],
    callSites: [
      { name: 'dumps', line: 2, owner: 'run', receiver: 'json' },
      { name: 'setenv', line: 3, owner: 'run', receiver: 'monkeypatch' },
      { name: 'custom', line: 4, owner: 'run', receiver: 'lines' },
      { name: 'append', line: 5, owner: 'run', receiver: 'lines' },
    ],
  }]
  const { external, unresolved } = buildCallEdges(files)
  assert.equal(external, 3, 'json/monkeypatch 是已知外部，append 是 Python 内置方法')
  assert.equal(unresolved, 1, 'lines 是局部变量，custom 不猜')
})

test('buildCallEdges：仓库定义同名 Python 内置名时不误标 external', () => {
  const files = [
    {
      path: 'b.py',
      lang: 'python',
      symbols: [{ name: 'len', kind: 'function', line: 1, endLine: 3 }],
      callSites: [],
    },
    {
      path: 'a.py',
      lang: 'python',
      symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 3 }],
      callSites: [{ name: 'len', line: 2, owner: 'run' }],
    },
  ]
  const { calls, external } = buildCallEdges(files)
  assert.deepEqual(calls, [
    { from: 'a.py', fromSymbol: 'run', line: 2, to: 'b.py', toSymbol: 'len' },
  ], '本地定义优先于内置名')
  assert.equal(external, 0)
})

test('buildCallEdges：Python 内置异常家族的构造调用分流为 external', () => {
  const files = [{
    path: 'a.py',
    lang: 'python',
    symbols: [{ name: 'load', kind: 'function', line: 1, endLine: 5 }],
    callSites: [
      { name: 'ImportError', line: 2, owner: 'load' },
      { name: 'TimeoutError', line: 3, owner: 'load' },
      { name: 'ZeroDivisionError', line: 4, owner: 'load' },
    ],
  }]
  const { external, unresolved } = buildCallEdges(files)
  assert.equal(external, 3, 'raise ImportError(...) 等构造调用算外部')
  assert.equal(unresolved, 0)
})

test('buildCallEdges：仓库定义同名异常类时不套用内置异常表', () => {
  const files = [
    {
      path: 'b.py',
      lang: 'python',
      symbols: [{ name: 'ImportError', kind: 'class', line: 1, endLine: 3 }],
      callSites: [],
    },
    {
      path: 'a.py',
      lang: 'python',
      symbols: [{ name: 'load', kind: 'function', line: 1, endLine: 3 }],
      callSites: [{ name: 'ImportError', line: 2, owner: 'load' }],
    },
  ]
  const { calls, external } = buildCallEdges(files)
  assert.deepEqual(calls, [
    { from: 'a.py', fromSymbol: 'load', line: 2, to: 'b.py', toSymbol: 'ImportError' },
  ], '本地异常类优先于内置异常表')
  assert.equal(external, 0)
})

test('buildCallEdges：datetime 的 isoformat 分流为 external', () => {
  const files = [{
    path: 'a.py',
    lang: 'python',
    symbols: [{ name: 'fmt', kind: 'function', line: 1, endLine: 3 }],
    callSites: [{ name: 'isoformat', line: 2, owner: 'fmt', receiver: 'created' }],
  }]
  const { external, unresolved } = buildCallEdges(files)
  assert.equal(external, 1, 'created.isoformat() 是 datetime 内置方法')
  assert.equal(unresolved, 0)
})

test('buildCallEdges：JS 中的 len 不套用 Python 内置白名单', () => {
  const files = [{
    path: 'a.js',
    lang: 'javascript',
    symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 3 }],
    callSites: [{ name: 'len', line: 2, owner: 'run' }],
  }]
  const { calls, external, unresolved } = buildCallEdges(files)
  assert.deepEqual(calls, [])
  assert.equal(external, 0)
  assert.equal(unresolved, 1)
})

test('buildImportBindings：barrel 具名再沿唯一来源延伸到真实定义文件', () => {
  const bindings = buildImportBindings([
    { from: 'barrel.js', to: 'impl.js', kind: 'export-from', symbols: ['shared'] },
    { from: 'use.js', to: 'barrel.js', kind: 'import', symbols: ['shared'], aliases: [{ from: 'shared', to: 'local' }] },
  ], [
    { path: 'impl.js', symbols: [{ name: 'shared', kind: 'function', exported: true }] },
  ])
  const entry = bindings.get('use.js')?.get('local')
  assert.deepEqual([...entry.paths], ['impl.js'], '绑定目标从 barrel 延伸到 impl.js')
  assert.deepEqual([...entry.names], ['shared'])
})

test('buildCallEdges：经 barrel 的别名导入仍能归因到唯一定义', () => {
  const shared = path => ({ name: 'shared', kind: 'function', line: 1, endLine: 2, exported: true, path })
  const files = [
    { path: 'impl.js', symbols: [shared('impl.js')], callSites: [] },
    { path: 'decoy.js', symbols: [shared('decoy.js')], callSites: [] },
    { path: 'barrel.js', symbols: [], callSites: [] },
    {
      path: 'use.js',
      symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 3, exported: true }],
      callSites: [{ name: 'local', line: 2, owner: 'run', receiver: '' }],
    },
  ]
  const edges = [
    { from: 'barrel.js', to: 'impl.js', kind: 'export-from', symbols: ['shared'] },
    { from: 'use.js', to: 'barrel.js', kind: 'import', symbols: ['shared'], aliases: [{ from: 'shared', to: 'local' }] },
  ]
  const { calls, unresolved } = buildCallEdges(files, edges)
  assert.deepEqual(calls, [
    { from: 'use.js', fromSymbol: 'run', line: 2, to: 'impl.js', toSymbol: 'shared' },
  ], 'barrel 唯一来源归因到真实定义')
  assert.equal(unresolved, 0)
  const withoutEdges = buildCallEdges(files)
  assert.equal(withoutEdges.unresolved, 1, '无导入证据时 local() 仍是未解析')
})

test('buildCallEdges：barrel 多来源再导出不猜测', () => {
  const shared = path => ({ name: 'shared', kind: 'function', line: 1, endLine: 2, exported: true, path })
  const files = [
    { path: 'impl.js', symbols: [shared('impl.js')], callSites: [] },
    { path: 'decoy.js', symbols: [shared('decoy.js')], callSites: [] },
    { path: 'barrel.js', symbols: [], callSites: [] },
    {
      path: 'use.js',
      symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 3, exported: true }],
      callSites: [{ name: 'shared', line: 2, owner: 'run', receiver: '' }],
    },
  ]
  const edges = [
    { from: 'barrel.js', to: 'impl.js', kind: 'export-from', symbols: ['shared'] },
    { from: 'barrel.js', to: 'decoy.js', kind: 'export-from', symbols: ['shared'] },
    { from: 'use.js', to: 'barrel.js', kind: 'import', symbols: ['shared'] },
  ]
  const { calls, ambiguous } = buildCallEdges(files, edges)
  assert.deepEqual(calls, [], '两个来源同名导出，保持歧义不建边')
  assert.equal(ambiguous, 1)
})

test('buildCallEdges：Python 内置方法按语言归入 external', () => {
  const files = [{
    path: 'task.py',
    lang: 'python',
    symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 5 }],
    callSites: [
      { name: 'append', line: 2, owner: 'run', receiver: 'items' },
      { name: 'write_text', line: 3, owner: 'run', receiver: 'target' },
      { name: 'patch', line: 4, owner: 'run' },
      { name: 'rglob', line: 5, owner: 'run', receiver: 'root' },
    ],
  }]
  const { calls, external, unresolved } = buildCallEdges(files)
  assert.deepEqual(calls, [], '外部方法不建边')
  assert.equal(external, 4)
  assert.equal(unresolved, 0)
})

test('buildCallEdges：无类型证据 receiver 的 Python 内置方法不再被同名定义认领（v71）', () => {
  const files = [
    {
      path: 'helper.py',
      lang: 'python',
      symbols: [{ name: 'append', kind: 'function', line: 1, endLine: 2 }],
      callSites: [],
    },
    {
      path: 'task.py',
      lang: 'python',
      symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 3 }],
      callSites: [{ name: 'append', line: 2, owner: 'run', receiver: 'items' }],
    },
  ]
  // v71 起与 JS 对称：receiver 无导入绑定/赋值来源/本地类/类型标注证据时，
  // 局部列表的 append 计 external，不再建假边到同名自由函数
  // （bare 形态的 append() 调用仍按本地归因，见 isExternalCall 的 knownNames 守卫）
  const { calls, external } = buildCallEdges(files)
  assert.deepEqual(calls, [])
  assert.equal(external, 1, '局部列表操作不是仓库间调用关系')
})

test('buildCallEdges：dict 视图、unittest 断言与 logging 级别归入 external', () => {
  const files = [{
    path: 'audit.py',
    lang: 'python',
    symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 9 }],
    callSites: [
      { name: 'items', line: 2, owner: 'run', receiver: 'rows' },
      { name: 'keys', line: 3, owner: 'run', receiver: 'rows' },
      { name: 'get', line: 4, owner: 'run', receiver: 'rows' },
      { name: 'assertIsNone', line: 5, owner: 'test_x', receiver: 'self' },
      { name: 'assert_called_once_with', line: 6, owner: 'test_x', receiver: 'mock' },
      // logger 变量没有本地类型证据，但 warning 没有同名定义，只能是外部 API
      { name: 'warning', line: 7, owner: 'run', receiver: 'logger' },
      // 已知第三方/标准库模块对象
      { name: 'option', line: 8, owner: 'run', receiver: 'click' },
      { name: 'import_module', line: 9, owner: 'run', receiver: 'importlib' },
    ],
  }]
  const { calls, external, unresolved } = buildCallEdges(files)
  assert.deepEqual(calls, [])
  assert.equal(external, 8)
  assert.equal(unresolved, 0)
})

test('buildCallEdges：无类型证据 receiver 的 Python 内置视图方法不再被同名定义认领（v71）', () => {
  const files = [
    {
      path: 'helper.py',
      lang: 'python',
      symbols: [{ name: 'items', kind: 'function', line: 1, endLine: 2 }],
      callSites: [],
    },
    {
      path: 'task.py',
      lang: 'python',
      symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 3 }],
      callSites: [{ name: 'items', line: 2, owner: 'run', receiver: 'rows' }],
    },
  ]
  // 同上（v71）：rows 是无类型证据的局部变量，dict 视图方法计 external
  const { calls, external } = buildCallEdges(files, [])
  assert.equal(external, 1)
  assert.deepEqual(calls, [])
})

test('buildCallEdges：诊断收集器只记录 unresolved 调用点', () => {
  const files = [{
    path: 'flow.py',
    lang: 'python',
    symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 6 }],
    callSites: [
      { name: 'items', line: 2, owner: 'run', receiver: 'rows' },
      { name: 'unknown_api', line: 3, owner: 'run', receiver: 'client' },
      { name: 'other_api', line: 4, owner: 'run' },
    ],
  }]
  /** @type {Array<object>} */
  const diagnostics = []
  const result = buildCallEdges(files, [], diagnostics)
  assert.equal(result.external, 1)
  assert.equal(result.unresolved, 2)
  assert.deepEqual(diagnostics, [
    { path: 'flow.py', line: 3, name: 'unknown_api', receiver: 'client', lang: 'python' },
    { path: 'flow.py', line: 4, name: 'other_api', receiver: '', lang: 'python' },
  ])
  // 不传收集器时行为不变（索引路径零开销）
  assert.deepEqual(buildCallEdges(files, []), result)
})

test('buildCallEdges：JS 中的 rglob 不套用 Python 方法白名单', () => {
  const files = [{
    path: 'task.js',
    lang: 'javascript',
    symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 3 }],
    callSites: [{ name: 'rglob', line: 2, owner: 'run', receiver: 'root' }],
  }]
  const { calls, external, unresolved } = buildCallEdges(files)
  assert.deepEqual(calls, [])
  assert.equal(external, 0)
  assert.equal(unresolved, 1)
})

test('extractCallSites：Shell heredoc 内的内嵌代码不产生调用点', () => {
  const code = [
    'run() {',
    "  python3 - <<'PY'",
    'print(len(items))',
    'Path(target).write_text("x")',
    'PY',
    '  helper()',
    '}',
    'function helper() {}',
  ].join('\n')
  const sites = extractCallSites(code, extractSymbols(code, 'shell'), 'shell')
  assert.deepEqual(sites.map(s => [s.name, s.line]), [['helper', 6]],
    'heredoc 内的 Python 调用被整段屏蔽，heredoc 外的 Shell 调用保留')

  const js = ['function f() {', '  helper()', '}', 'function helper() {}'].join('\n')
  const jsSites = extractCallSites(js, extractSymbols(js, 'javascript'))
  assert.deepEqual(jsSites.map(s => s.name), ['helper'], '非 Shell 语言不受 heredoc 扫描影响')
})

test('extractCallSites：命令替换嵌套 heredoc 正文不泄漏调用点', () => {
  // 真实形态（AITester run_q_*.sh）：`PRE_OUT="$("${PY}" ... <<'PY'` 的 `<<`
  // 出现在奇数引号之后；此前 shellScan 没识别 heredoc，把正文当跨行字符串，
  // 正文中任何引号对都切换状态，引号之间的 Python 代码泄漏成 Shell 调用点
  const code = [
    'collect() {',
    '  PRE_OUT="$("${PY}" - "${ROOT}" <<\'PY\'',
    'import subprocess',
    'r = subprocess.run([sys.executable, "-c",',
    '  "import experiments; print(experiments.__file__)"],',
    '  cwd=str(root), timeout=120)',
    'PY',
    ')"',
    '  echo "${PRE_RC}"',
    '}',
    'function helper() {}',
  ].join('\n')
  const sites = extractCallSites(code, extractSymbols(code, 'shell'), 'shell')
  assert.deepEqual(sites.map(s => s.name), [], '嵌套 heredoc 内的 Python 调用全部屏蔽，且外层引号状态不污染后续行')
})

test('buildCallEdges：Python 标准库类型构造归入 external', () => {
  const files = [{
    path: 'task.py',
    lang: 'python',
    symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 4 }],
    callSites: [
      { name: 'Path', line: 2, owner: 'run' },
      { name: 'RuntimeError', line: 3, owner: 'run' },
      { name: 'Counter', line: 4, owner: 'run', receiver: 'collections' },
    ],
  }]
  const { calls, external, unresolved } = buildCallEdges(files)
  assert.deepEqual(calls, [])
  assert.equal(external, 3)
  assert.equal(unresolved, 0)
})

test('buildCallEdges：pytest.mark 家族归入 external，仓库同名 mark 符号优先', () => {
  // knownNames 是全仓库口径（与既有"仓库同名符号始终优先"一致）：只要
  // 仓库任何一处定义了 mark 符号，mark.X() 就保持 unresolved 不假装覆盖
  const clean = [{
    path: 'test_a.py',
    lang: 'python',
    symbols: [{ name: 'test_alpha', kind: 'function', line: 2, endLine: 4 }],
    callSites: [
      { name: 'skipif', line: 1, owner: null, receiver: 'mark' },
      { name: 'xfail', line: 2, owner: 'test_alpha', receiver: 'mark' },
    ],
  }]
  const cleanResult = buildCallEdges(clean)
  assert.equal(cleanResult.external, 2, 'mark.skipif/xfail 是 pytest MarkGenerator 的框架 API')
  assert.equal(cleanResult.unresolved, 0)

  const withMark = [...clean, {
    path: 'test_b.py',
    lang: 'python',
    symbols: [
      { name: 'mark', kind: 'function', line: 1, endLine: 2 },
      { name: 'test_beta', kind: 'function', line: 3, endLine: 5 },
    ],
    callSites: [
      { name: 'skipif', line: 4, owner: 'test_beta', receiver: 'mark' },
    ],
  }]
  const withMarkResult = buildCallEdges(withMark)
  assert.equal(withMarkResult.external, 0, '仓库内存在 mark 同名符号时不再判外部')
  assert.equal(withMarkResult.unresolved, 3, '同名符号优先，三者全部保守保留为召回缺口')
})

test('buildCallEdges：pydantic 模型族归入 external，receiver 非仓库类则保守保留', () => {
  const files = [{
    path: 'runner.py',
    lang: 'python',
    symbols: [
      { name: 'GapFillResult', kind: 'class', line: 5, endLine: 12 },
      { name: 'load', kind: 'function', line: 1, endLine: 4 },
    ],
    callSites: [
      { name: 'model_validate', line: 2, owner: 'load', receiver: 'GapFillResult' },
      { name: 'model_dump', line: 3, owner: 'load', receiver: 'GapFillResult' },
      // receiver 不是仓库符号：无法证明是 pydantic 模型，保持 unresolved
      { name: 'model_validate', line: 4, owner: 'load', receiver: 'data' },
    ],
  }]
  const { external, unresolved } = buildCallEdges(files)
  assert.equal(external, 2, '仓库类的 model_validate/model_dump 继承自外部 BaseModel')
  assert.equal(unresolved, 1, 'receiver 非仓库类时不判外部（可能是真实召回缺口）')
})

test('extractCallSites：对象字面量方法的定义行不产生假调用点', () => {
  const code = [
    'export function repowikiIndexTool(ctx) {',
    '  return {',
    '    async execute(args, exec) {',
    '      const fs = ctx.fs',
    '      return { ok: true }',
    '    },',
    '  }',
    '}',
  ].join('\n')
  const sites = extractCallSites(code, extractSymbols(code, 'javascript'), 'javascript')
  // 定义行上的 execute( 不应作为调用点；体内只有 return（关键字被过滤）
  assert.deepEqual(sites, [], '对象方法的定义行签名（async execute(args, exec) {）不产生假调用点')
})

test('extractCallSites：多段限定符记 receiverChain，receiver 保持末段', () => {
  const code = [
    'function alpha() {',
    '  const out = path.posix.dirname(".")',
    '  mock.patch.object(nodes, "ENABLE", true)',
    '  single.helper()',
    '  bare()',
    '}',
    'function helper() {}',
    'function bare() {}',
  ].join('\n')
  const sites = extractCallSites(code, extractSymbols(code, 'javascript'), 'javascript')
  const byName = new Map(sites.map(s => [s.name, s]))
  assert.equal(byName.get('dirname').receiver, 'posix', 'receiver 保持末段（兼容 v9 语义）')
  assert.equal(byName.get('dirname').receiverChain, 'path.posix', '多段限定符记完整链')
  assert.equal(byName.get('object').receiverChain, 'mock.patch')
  assert.equal(byName.get('helper').receiver, 'single', '单段限定符仍是 receiver')
  assert.equal(byName.get('helper').receiverChain, undefined, '单段不记链（字段缺省）')
  assert.equal(byName.get('bare').receiver, '', '裸调用无 receiver')
})

test('buildCallEdges：多段 receiver 链根的外部证据分流（self 链根除外）', () => {
  const files = [{
    path: 'task.py',
    lang: 'python',
    symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 6 }],
    callSites: [
      // 链根 sys 命中 Python 模块表 → external
      { name: 'reconfigure', line: 1, owner: 'run', receiver: 'stdout', receiverChain: 'sys.stdout' },
      // 链根 mock 命中模块表 → external（此前 receiver=patch 无证据而留 unresolved）
      { name: 'object', line: 2, owner: 'run', receiver: 'patch', receiverChain: 'mock.patch' },
      // self 链根绝不判外部：self._condition.wait 是仓库内引用
      { name: 'wait', line: 3, owner: 'run', receiver: '_condition', receiverChain: 'self._condition' },
      // 末级证据仍优先生效（链根降级只是兜底）
      { name: 'exists', line: 4, owner: 'run', receiver: 'os', receiverChain: undefined },
    ],
  }]
  const { external, unresolved } = buildCallEdges(files)
  assert.equal(external, 3, 'sys.stdout.reconfigure / mock.patch.object / os.exists 判 external')
  assert.equal(unresolved, 1, 'self._condition.wait 的链根是 self，保守保留为召回缺口')
})

test('buildCallEdges：`import * as ns` 的 namespace 名作为模块对象证据', () => {
  const files = [{
    path: 'tools.mjs',
    lang: 'javascript',
    symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 4 }],
    imports: [
      { specifier: 'node:fs', line: 1, kind: 'import', relative: false, imported: ['*'], namespace: 'nodefs' },
      { specifier: 'node:path', line: 2, kind: 'import', relative: false, imported: ['*'], namespace: 'path' },
    ],
    callSites: [
      // 单段 receiver：nodefs 模块对象（namespace 绑定）→ external
      { name: 'readFileSync', line: 3, owner: 'run', receiver: 'nodefs' },
      // 多段 receiver：链根 path（namespace 绑定）→ external
      { name: 'join', line: 4, owner: 'run', receiver: 'posix', receiverChain: 'path.posix' },
    ],
  }]
  const { external, unresolved } = buildCallEdges(files)
  assert.equal(external, 2, 'nodefs.readFileSync / path.posix.join 均按模块对象证据判 external')
  assert.equal(unresolved, 0)
})

test('buildCallEdges：本地 class 与内置类型同名时不误标 external，且构造归因到类', () => {
  const files = [
    {
      path: 'model.py',
      lang: 'python',
      symbols: [{ name: 'Path', kind: 'class', line: 1, endLine: 3 }],
      callSites: [],
    },
    {
      path: 'task.py',
      lang: 'python',
      symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 3 }],
      callSites: [{ name: 'Path', line: 2, owner: 'run' }],
    },
  ]
  const { calls, external, unresolved } = buildCallEdges(files)
  assert.deepEqual(calls, [
    { from: 'task.py', fromSymbol: 'run', line: 2, to: 'model.py', toSymbol: 'Path' },
  ], '唯一本地类的构造调用归因到类符号')
  assert.equal(external, 0, '仓库定义了 class Path，不能当外部类型')
  assert.equal(unresolved, 0)
})

test('buildCallEdges：receiver 模块绑定唯一时构造调用归因到该文件的类', () => {
  const files = [
    {
      path: 'tests/t.py',
      lang: 'python',
      symbols: [{ name: 'test_x', kind: 'function', line: 100, endLine: 140 }],
      imports: [
        { specifier: 'src.agents.executor', line: 6, kind: 'import', relative: false,
          imported: ['executor'], aliases: [{ from: 'executor', to: 'ex' }] },
      ],
      callSites: [{ name: 'ExecutorAgent', line: 132, owner: 'test_x', receiver: 'ex' }],
    },
    {
      path: 'src/agents/executor.py',
      lang: 'python',
      symbols: [{ name: 'ExecutorAgent', kind: 'class', line: 30, endLine: 60, exported: true }],
    },
    {
      path: 'src/other.py',
      lang: 'python',
      symbols: [{ name: 'ExecutorAgent', kind: 'class', line: 5, endLine: 9, exported: true }],
    },
  ]
  const edges = [
    { from: 'tests/t.py', to: 'src/agents/executor.py', kind: 'import', line: 6,
      symbols: ['executor'], aliases: [{ from: 'executor', to: 'ex' }] },
  ]
  const { calls, unresolved } = buildCallEdges(files, edges)
  assert.deepEqual(calls, [
    { from: 'tests/t.py', fromSymbol: 'test_x', line: 132, to: 'src/agents/executor.py', toSymbol: 'ExecutorAgent' },
  ], 'ex.ExecutorAgent() 经 import 绑定限定到 executor 模块的类，other.py 的同名类不干扰')
  assert.equal(unresolved, 0)
})

test('buildCallEdges：receiver 无导入绑定时构造调用保持未解析', () => {
  const files = [
    {
      path: 'tests/t.py',
      lang: 'python',
      symbols: [{ name: 'test_x', kind: 'function', line: 100, endLine: 140 }],
      // obj 是局部变量：没有模块限定证据，不凭类名猜目标
      callSites: [{ name: 'ExecutorAgent', line: 132, owner: 'test_x', receiver: 'obj' }],
    },
    {
      path: 'src/agents/executor.py',
      lang: 'python',
      symbols: [{ name: 'ExecutorAgent', kind: 'class', line: 30, endLine: 60, exported: true }],
    },
  ]
  const { calls, unresolved } = buildCallEdges(files)
  assert.deepEqual(calls, [])
  assert.equal(unresolved, 1, '局部变量的 .Foo() 无模块证据，保守保留召回缺口')
})

test('buildCallEdges：receiver 绑定多文件（barrel）时不收窄构造候选', () => {
  const files = [
    {
      path: 'tests/t.py',
      lang: 'python',
      symbols: [{ name: 'test_x', kind: 'function', line: 100, endLine: 140 }],
      imports: [
        { specifier: 'src.mod', line: 6, kind: 'import', relative: false,
          imported: ['*'], namespace: 'mod' },
      ],
      callSites: [{ name: 'Widget', line: 132, owner: 'test_x', receiver: 'mod' }],
    },
    {
      path: 'src/mod/a.py', lang: 'python',
      symbols: [{ name: 'Widget', kind: 'class', line: 1, endLine: 3, exported: true }],
    },
    {
      path: 'src/mod/b.py', lang: 'python',
      symbols: [{ name: 'Widget', kind: 'class', line: 1, endLine: 3, exported: true }],
    },
  ]
  const edges = [
    { from: 'tests/t.py', to: 'src/mod/a.py', kind: 'import', line: 6, symbols: ['*'] },
    { from: 'tests/t.py', to: 'src/mod/b.py', kind: 'import', line: 6, symbols: ['*'] },
  ]
  const { calls, unresolved, ambiguous } = buildCallEdges(files, edges)
  assert.deepEqual(calls, [])
  assert.equal(ambiguous, 0)
  assert.equal(unresolved, 1, 'namespace 绑定两个文件时无唯一模块证据——保守保留召回缺口而非猜测')
})

test('buildImportBindings：import * as ns 的 namespace 建立模块对象绑定（v82）', () => {
  // `import * as ns from './m'`（v53 记录 namespace）的 ns 绑定整个模块
  // 对象——仓库内目标时作为模块别名参与 receiver 收窄（v82）
  const edges = [
    { from: 'main.js', to: 'impl.js', kind: 'import', line: 1,
      symbols: ['*'], namespace: 'ns' },
  ]
  const bindings = buildImportBindings(edges, [])
  assert.deepEqual([...bindings.get('main.js').get('ns').paths], ['impl.js'],
    'namespace 本地名绑定目标文件')
})

test('buildCallEdges：ns.fn() 经命名空间绑定归因到模块级函数（v82）', () => {
  // `import * as ns from './impl'` 后的 `ns.fn(...)`：此前 namespace 只
  // 参与外部证明（node:fs），仓库内目标无绑定可收窄——现在按 v79 模块
  // 分支收窄到 impl.js 的模块级同名定义，同名巧合不掺入
  const files = [
    { path: 'impl.js', lang: 'javascript',
      symbols: [{ name: 'fn', kind: 'function', line: 1, endLine: 2 }], callSites: [] },
    {
      path: 'main.js', lang: 'javascript',
      symbols: [{ name: 'go', kind: 'function', line: 5, endLine: 8 }],
      callSites: [{ name: 'fn', line: 6, owner: 'go', receiver: 'ns' }],
    },
    { path: 'other.js', lang: 'javascript',
      symbols: [{ name: 'fn', kind: 'function', line: 1, endLine: 2 }] },
  ]
  const edges = [
    { from: 'main.js', to: 'impl.js', kind: 'import', line: 1,
      symbols: ['*'], namespace: 'ns' },
  ]
  const { calls, unresolved, ambiguous } = buildCallEdges(files, edges)
  assert.deepEqual(calls, [
    { from: 'main.js', fromSymbol: 'go', line: 6, to: 'impl.js', toSymbol: 'fn' },
  ], 'ns.fn() 归因到 impl.js 的模块级函数')
  assert.equal(unresolved, 0)
  assert.equal(ambiguous, 0)
})

test('buildCallEdges：ns.Foo() 构造调用限定到命名空间绑定文件（v82）', () => {
  // `import * as ns from './impl'` 后的 `ns.Foo()`：receiverScope 把
  // 构造归因限定到 impl.js 的类（多文件同名保持未解析，保守不猜）
  const files = [
    {
      path: 'main.js', lang: 'javascript',
      symbols: [{ name: 'go', kind: 'function', line: 5, endLine: 8 }],
      callSites: [{ name: 'Foo', line: 6, owner: 'go', receiver: 'ns' }],
    },
    { path: 'impl.js', lang: 'javascript', symbols: [{ name: 'Foo', kind: 'class', line: 1 }] },
    { path: 'other.js', lang: 'javascript', symbols: [{ name: 'Foo', kind: 'class', line: 1 }] },
  ]
  const edges = [
    { from: 'main.js', to: 'impl.js', kind: 'import', line: 1,
      symbols: ['*'], namespace: 'ns' },
  ]
  const { calls, unresolved, ambiguous } = buildCallEdges(files, edges)
  assert.deepEqual(calls, [
    { from: 'main.js', fromSymbol: 'go', line: 6, to: 'impl.js', toSymbol: 'Foo' },
  ], 'ns.Foo() 限定到 impl.js 的类')
  assert.equal(unresolved, 0)
  assert.equal(ambiguous, 0)
})

test('buildCallEdges：命名空间绑定多文件（barrel）时保守不猜（v82 回归保险）', () => {
  // namespace 绑定两个文件时 receiverScope 不给证据：构造调用保持未解析
  // （与 import-as 别名多来源同口径）
  const files = [
    {
      path: 'main.js', lang: 'javascript',
      symbols: [{ name: 'go', kind: 'function', line: 5, endLine: 8 }],
      callSites: [{ name: 'Widget', line: 6, owner: 'go', receiver: 'ns' }],
    },
    { path: 'barrel/a.js', lang: 'javascript', symbols: [{ name: 'Widget', kind: 'class', line: 1 }] },
    { path: 'barrel/b.js', lang: 'javascript', symbols: [{ name: 'Widget', kind: 'class', line: 1 }] },
  ]
  const edges = [
    { from: 'main.js', to: 'barrel/a.js', kind: 'import', line: 1, symbols: ['*'], namespace: 'ns' },
    { from: 'main.js', to: 'barrel/b.js', kind: 'import', line: 1, symbols: ['*'], namespace: 'ns' },
  ]
  const { calls, unresolved } = buildCallEdges(files, edges)
  assert.deepEqual(calls, [])
  assert.equal(unresolved, 1, '多文件命名空间绑定保守保留召回缺口')
})

test('buildCallEdges：JS 的 Path 构造不套用 Python 类型白名单', () => {
  const files = [{
    path: 'task.js',
    lang: 'javascript',
    symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 3 }],
    callSites: [{ name: 'Path', line: 2, owner: 'run' }],
  }]
  const { external, unresolved } = buildCallEdges(files)
  assert.equal(external, 0)
  assert.equal(unresolved, 1)
})

test('buildCallEdges：唯一类的裸构造调用归因到类符号（含本文件与跨文件）', () => {
  const files = [
    {
      path: 'model.py',
      lang: 'python',
      symbols: [
        { name: 'Config', kind: 'class', line: 1, endLine: 4 },
        { name: '__init__', kind: 'method', line: 2, endLine: 3, parent: 'Config' },
        { name: 'build', kind: 'function', line: 6, endLine: 8 },
      ],
      callSites: [{ name: 'Config', line: 7, owner: 'build' }],
    },
    {
      path: 'task.py',
      lang: 'python',
      symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 3 }],
      callSites: [{ name: 'Config', line: 2, owner: 'run' }],
    },
  ]
  const { calls, unresolved, ambiguous, external } = buildCallEdges(files)
  assert.deepEqual(calls, [
    { from: 'model.py', fromSymbol: 'build', line: 7, to: 'model.py', toSymbol: 'Config' },
    { from: 'task.py', fromSymbol: 'run', line: 2, to: 'model.py', toSymbol: 'Config' },
  ], '构造边指向类符号本身，本文件与跨文件都归因')
  assert.equal(unresolved, 0)
  assert.equal(ambiguous, 0)
  assert.equal(external, 0)
})

test('buildCallEdges：同名类多文件定义时按导入绑定收窄，无证据则歧义', () => {
  const cls = () => ({ name: 'Batch', kind: 'class', line: 1, endLine: 3 })
  const files = [
    { path: 'a.py', lang: 'python', symbols: [cls()], callSites: [] },
    { path: 'b.py', lang: 'python', symbols: [cls()], callSites: [] },
    {
      path: 'use.py',
      lang: 'python',
      symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 3 }],
      callSites: [{ name: 'Batch', line: 2, owner: 'run' }],
    },
  ]
  const edges = [{ from: 'use.py', to: 'b.py', kind: 'import', symbols: ['Batch'] }]
  const narrowed = buildCallEdges(files, edges)
  assert.deepEqual(narrowed.calls, [
    { from: 'use.py', fromSymbol: 'run', line: 2, to: 'b.py', toSymbol: 'Batch' },
  ], '导入绑定把两个同名类收窄到导入来源')
  const noEvidence = buildCallEdges(files)
  assert.deepEqual(noEvidence.calls, [], '无导入证据不猜测')
  assert.equal(noEvidence.ambiguous, 1, '多个类候选计入歧义而非未解析')
  assert.equal(noEvidence.unresolved, 0)
})

test('buildCallEdges：模块别名接收者按唯一导入文件收窄（v79）', () => {
  // `from pkg import module as mod` 后的 `mod.analyze(...)`：mod 是模块
  // 别名而不是类，此前不收窄、落入全仓库同名 analyze 的歧义池
  const files = [
    { path: 'impl_a.py', lang: 'python',
      symbols: [{ name: 'analyze', kind: 'function', line: 1, endLine: 2, exported: true }], callSites: [] },
    { path: 'impl_b.py', lang: 'python',
      symbols: [{ name: 'analyze', kind: 'function', line: 1, endLine: 2, exported: true }], callSites: [] },
    {
      path: 'use.py', lang: 'python',
      symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 4 }],
      callSites: [{ name: 'analyze', line: 2, owner: 'run', receiver: 'mod' }],
    },
  ]
  const edge = { from: 'use.py', to: 'impl_a.py', kind: 'import',
    symbols: ['module'], aliases: [{ from: 'module', to: 'mod' }] }
  const { calls, ambiguous } = buildCallEdges(files, [edge])
  assert.deepEqual(calls, [
    { from: 'use.py', fromSymbol: 'run', line: 2, to: 'impl_a.py', toSymbol: 'analyze' },
  ], '模块别名限定到导入文件的模块级定义')
  assert.equal(ambiguous, 0)
  assert.equal(buildCallEdges(files).ambiguous, 1, '无导入证据保持歧义')
})

test('buildCallEdges：模块别名导入无模块级定义时保持歧义（v79）', () => {
  // 目标文件只有同类名方法、没有模块级同名函数：不把方法误当模块成员
  const files = [
    { path: 'impl_a.py', lang: 'python', symbols: [
      { name: 'Holder', kind: 'class', line: 1, endLine: 4 },
      { name: 'analyze', kind: 'method', parent: 'Holder', line: 2, endLine: 3 },
    ], callSites: [] },
    { path: 'impl_b.py', lang: 'python',
      symbols: [{ name: 'analyze', kind: 'function', line: 1, endLine: 2, exported: true }], callSites: [] },
    {
      path: 'use.py', lang: 'python',
      symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 4 }],
      callSites: [{ name: 'analyze', line: 2, owner: 'run', receiver: 'mod' }],
    },
  ]
  const edges = [{ from: 'use.py', to: 'impl_a.py', kind: 'import', symbols: ['mod'] }]
  const { calls, ambiguous } = buildCallEdges(files, edges)
  assert.deepEqual(calls, [], '目标文件无模块级同名定义不建边')
  assert.equal(ambiguous, 1)
})

test('buildCallEdges：接收者是仓库类名时不被模块分支改写（v79）', () => {
  // 接收者名恰好是仓库类名，但导入绑定指向另一个文件：类名证据优先，
  // 仍按类上的同名方法归因，不能被模块分支改写到导入文件
  const files = [
    { path: 'cls.py', lang: 'python', symbols: [
      { name: 'Mod', kind: 'class', line: 1, endLine: 4 },
      { name: 'analyze', kind: 'method', parent: 'Mod', line: 2, endLine: 3 },
    ], callSites: [] },
    { path: 'impl.py', lang: 'python',
      symbols: [{ name: 'analyze', kind: 'function', line: 1, endLine: 2, exported: true }], callSites: [] },
    {
      path: 'use.py', lang: 'python',
      symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 4 }],
      callSites: [{ name: 'analyze', line: 2, owner: 'run', receiver: 'Mod' }],
    },
  ]
  const edges = [{ from: 'use.py', to: 'impl.py', kind: 'import', symbols: ['Mod'] }]
  const { calls, ambiguous } = buildCallEdges(files, edges)
  assert.deepEqual(calls, [
    { from: 'use.py', fromSymbol: 'run', line: 2, to: 'cls.py', toSymbol: 'analyze' },
  ], '类名接收者仍归因到该类的同名方法')
  assert.equal(ambiguous, 0)
})

test('buildCallEdges：dotted 模块别名接收者同样收窄（v79）', () => {
  // `import pkg.mod as alias` 的别名绑定（symbols 为空、aliases.from 含点）
  const files = [
    { path: 'pkg/mod.py', lang: 'python',
      symbols: [{ name: 'node', kind: 'function', line: 1, endLine: 2, exported: true }], callSites: [] },
    { path: 'other.py', lang: 'python',
      symbols: [{ name: 'node', kind: 'function', line: 1, endLine: 2, exported: true }], callSites: [] },
    {
      path: 'use.py', lang: 'python',
      symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 4 }],
      callSites: [{ name: 'node', line: 2, owner: 'run', receiver: 'alias' }],
    },
  ]
  const edges = [{ from: 'use.py', to: 'pkg/mod.py', kind: 'import', aliases: [{ from: 'pkg.mod', to: 'alias' }] }]
  const { calls, unresolved } = buildCallEdges(files, edges)
  assert.deepEqual(calls, [
    { from: 'use.py', fromSymbol: 'run', line: 2, to: 'pkg/mod.py', toSymbol: 'node' },
  ])
  assert.equal(unresolved, 0)
})

test('buildCallEdges：类别名导入构造归因到真实类名', () => {
  const files = [
    { path: 'model.py', lang: 'python', symbols: [{ name: 'Config', kind: 'class', line: 1, endLine: 3 }], callSites: [] },
    {
      path: 'use.py',
      lang: 'python',
      symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 3 }],
      callSites: [{ name: 'Cfg', line: 2, owner: 'run' }],
    },
  ]
  const edges = [{ from: 'use.py', to: 'model.py', kind: 'import', symbols: ['Config'], aliases: [{ from: 'Config', to: 'Cfg' }] }]
  const { calls, unresolved } = buildCallEdges(files, edges)
  assert.deepEqual(calls, [
    { from: 'use.py', fromSymbol: 'run', line: 2, to: 'model.py', toSymbol: 'Config' },
  ], '别名 Cfg() 的边指向真实类名 Config')
  assert.equal(unresolved, 0)
})

test('buildCallEdges：同名函数存在时构造分支不介入（函数优先回归）', () => {
  const files = [
    { path: 'model.py', lang: 'python', symbols: [{ name: 'Config', kind: 'class', line: 1, endLine: 3 }], callSites: [] },
    { path: 'factory.py', lang: 'python', symbols: [{ name: 'Config', kind: 'function', line: 1, endLine: 2 }], callSites: [] },
    {
      path: 'use.py',
      lang: 'python',
      symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 3 }],
      callSites: [{ name: 'Config', line: 2, owner: 'run' }],
    },
  ]
  const { calls, ambiguous } = buildCallEdges(files)
  assert.deepEqual(calls, [
    { from: 'use.py', fromSymbol: 'run', line: 2, to: 'factory.py', toSymbol: 'Config' },
  ], '有函数候选时仍按函数归因，不落到类')
  assert.equal(ambiguous, 0)
})

test('buildCallEdges：限定调用 obj.Foo() 不做构造归因', () => {
  const files = [
    { path: 'model.py', lang: 'python', symbols: [{ name: 'Config', kind: 'class', line: 1, endLine: 3 }], callSites: [] },
    {
      path: 'use.py',
      lang: 'python',
      symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 3 }],
      callSites: [{ name: 'Config', line: 2, owner: 'run', receiver: 'factory' }],
    },
  ]
  const { calls, unresolved } = buildCallEdges(files)
  assert.deepEqual(calls, [], '带 receiver 的调用不是构造表达式，保持保守')
  assert.equal(unresolved, 1)
})

test('buildCallEdges：经 barrel 唯一来源的类导入构造归因', () => {
  const files = [
    { path: 'impl.py', lang: 'python', symbols: [{ name: 'Batch', kind: 'class', line: 1, endLine: 3 }], callSites: [] },
    { path: 'decoy.py', lang: 'python', symbols: [{ name: 'Batch', kind: 'class', line: 1, endLine: 3 }], callSites: [] },
    { path: 'barrel.py', lang: 'python', symbols: [], callSites: [] },
    {
      path: 'use.py',
      lang: 'python',
      symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 3 }],
      callSites: [{ name: 'Batch', line: 2, owner: 'run' }],
    },
  ]
  const edges = [
    { from: 'barrel.py', to: 'impl.py', kind: 'export-from', symbols: ['Batch'] },
    { from: 'use.py', to: 'barrel.py', kind: 'import', symbols: ['Batch'] },
  ]
  const { calls } = buildCallEdges(files, edges)
  assert.deepEqual(calls, [
    { from: 'use.py', fromSymbol: 'run', line: 2, to: 'impl.py', toSymbol: 'Batch' },
  ], 'barrel 唯一来源延伸到真实类定义文件')
})

test('collectCallGraph：类符号展开实例化入边', () => {
  const calls = [{ from: 'use.py', fromSymbol: 'run', line: 2, to: 'model.py', toSymbol: 'Config' }]
  const matches = [{
    path: 'model.py',
    symbols: [{ name: 'Config', kind: 'class', line: 1, endLine: 3, exported: true }],
  }]
  const out = collectCallGraph(calls, matches)
  assert.deepEqual(out.callGraph, [{
    path: 'model.py',
    symbol: 'Config',
    calledBy: [{ path: 'use.py', symbol: 'run', line: 2 }],
    calls: [],
  }], '类的 calledBy 即实例化点，出边为空')
})

test('端到端：Python 构造与 JS new 都归因到类符号', async () => {
  const dir = makeProject({
    'model.py': 'class Config:\n    def __init__(self):\n        self.x = 1\n',
    'task.py': 'from model import Config\n\ndef run():\n    return Config()\n',
    'service.js': 'export class Service {\n  constructor() { this.x = 1 }\n}\n',
    'use.js': "import { Service } from './service.js'\nexport function run() { return new Service() }\n",
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.ok(doc.calls.some(e => e.from === 'task.py' && e.to === 'model.py'
    && e.fromSymbol === 'run' && e.toSymbol === 'Config' && e.line === 4), 'Python 构造被归因')
  assert.ok(doc.calls.some(e => e.from === 'use.js' && e.to === 'service.js'
    && e.fromSymbol === 'run' && e.toSymbol === 'Service' && e.line === 2), 'JS new 被归因')
  assert.equal(doc.stats.callsUnresolved, 0, '构造调用不再计入未解析')
})

test('extractReceiverOrigins：作用域内单次调用式赋值，注释与字符串不算', () => {
  const code = [
    '_TOKEN_RE = re.compile("[a-z]+")',
    '# _GHOST = re.compile("x")',
    'NOTE = "open("',
    '',
    'def scan(text):',
    '    match = re.match("x", text)',
    '    total = 0',
    '    return match.group(0)',
  ].join('\n')
  const symbols = extractSymbols(code, 'python')
  const origins = extractReceiverOrigins(
    code.split('\n'), symbols, 'python', new Set(['_TOKEN_RE', 'match', 'total', 'NOTE', '_GHOST']),
  )
  assert.deepEqual(origins.map(o => [o.name, o.producer, o.owner]), [
    ['_TOKEN_RE', 're.compile', ''],
    ['match', 're.match', 'scan'],
  ], '只保留单次赋值且右侧是调用式；字面量与注释/字符串不产生来源')
})

test('extractReceiverOrigins：同作用域多次赋值、同名形参与非 receiver 名一律丢弃', () => {
  const twice = [
    'def f():',
    '    match = re.match("a", "b")',
    '    match = {"x": 1}',
    '    return match.keys()',
  ].join('\n')
  assert.deepEqual(extractReceiverOrigins(twice.split('\n'), extractSymbols(twice, 'python'), 'python'), [],
    '同一作用域多次赋值：来源不唯一，不猜')

  const shadow = [
    '_RE = re.compile("a")',
    '',
    'def scan(_RE):',
    '    return _RE.findall("b")',
  ].join('\n')
  assert.deepEqual(extractReceiverOrigins(shadow.split('\n'), extractSymbols(shadow, 'python'), 'python'), [],
    '同名形参遮蔽模块级来源时放弃判定')

  const unused = 'TOKEN = re.compile("a")\n'
  assert.deepEqual(extractReceiverOrigins(unused.split('\n'), extractSymbols(unused, 'python'), 'python',
    new Set(['other'])), [], '只提取本文件真正用作 receiver 的名字')
})

test('producerIsExternal：仓库符号/动态生产者不判外部', () => {
  const empty = new Set()
  assert.equal(producerIsExternal('re.compile', 'python', empty, empty), true, '已知模块对象')
  assert.equal(producerIsExternal('open', 'python', empty, empty), true, '内置函数')
  assert.equal(producerIsExternal('Path', 'python', empty, empty), true, '标准库类型')
  assert.equal(producerIsExternal('SourceFileLoader', 'python', empty, empty,
    { names: new Set(['SourceFileLoader']), modules: new Set(), boundModules: new Set() }), true,
  '外部导入绑定的构造器')
  assert.equal(producerIsExternal('Repo', 'python', new Set(['Repo']), empty), false, '仓库同名符号')
  assert.equal(producerIsExternal('require', 'javascript', empty, empty), false, '动态加载可能包装仓库代码')
  assert.equal(producerIsExternal('importlib', 'python', empty, empty), false, '动态导入不判外部')
  assert.equal(producerIsExternal('new Service', 'javascript', empty, empty), true, '仓库外构造器')
  assert.equal(producerIsExternal('new Service', 'javascript', empty, new Set(['Service'])), false,
    '仓库内类构造的对象仍按正常归因')
})

test('buildCallEdges：receiver 赋值来源把外部对象成员调用归入 external', () => {
  const files = [{
    path: 'a.py',
    lang: 'python',
    symbols: [{ name: 'scan', kind: 'function', line: 4, endLine: 5 }],
    receiverOrigins: [{ name: '_TOKEN_RE', producer: 're.compile', line: 1, owner: '' }],
    callSites: [
      { name: 'findall', line: 5, owner: 'scan', ownerParent: '', receiver: '_TOKEN_RE' },
    ],
  }]
  const { calls, external, unresolved } = buildCallEdges(files)
  assert.deepEqual(calls, [], '外部对象上的成员调用不建边')
  assert.equal(external, 1)
  assert.equal(unresolved, 0, '不再是召回缺口')
})

test('buildCallEdges：外部来源 receiver 不被仓库同名自由函数认领', () => {
  const files = [
    {
      path: 'a.py',
      lang: 'python',
      symbols: [{ name: 'scan', kind: 'function', line: 3, endLine: 4 }],
      receiverOrigins: [{ name: '_TOKEN_RE', producer: 're.compile', line: 1, owner: '' }],
      callSites: [{ name: 'findall', line: 4, owner: 'scan', ownerParent: '', receiver: '_TOKEN_RE' }],
    },
    {
      path: 'util.py',
      lang: 'python',
      symbols: [{ name: 'findall', kind: 'function', line: 1, endLine: 2 }],
    },
  ]
  const { calls, external } = buildCallEdges(files)
  assert.deepEqual(calls, [], 'receiver 已证明是索引外对象，同名模块级函数不是目标')
  assert.equal(external, 1)
})

test('buildCallEdges：仓库内实例与 require 动态加载仍按正常归因', () => {
  const files = [
    {
      path: 'app.js',
      symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 4 }],
      receiverOrigins: [{ name: 'svc', producer: 'new Service', line: 1, owner: '' }],
      callSites: [{ name: 'save', line: 3, owner: 'run', ownerParent: '', receiver: 'svc' }],
    },
    { path: 'service.js', symbols: [{ name: 'Service', kind: 'class', line: 1, endLine: 3 }, { name: 'save', kind: 'method', parent: 'Service', line: 2, endLine: 3 }] },
  ]
  assert.equal(buildCallEdges(files).external, 0, '仓库内类构造不判外部')
  assert.equal(buildCallEdges(files).calls.length, 1, '仍可正常归因')

  const dynamic = [
    {
      path: 'loader.js',
      symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 3 }],
      receiverOrigins: [{ name: 'svc', producer: 'require', line: 1, owner: '' }],
      callSites: [{ name: 'save', line: 2, owner: 'run', ownerParent: '', receiver: 'svc' }],
    },
    { path: 'service.js', symbols: [{ name: 'Service', kind: 'class', line: 1, endLine: 3 }, { name: 'save', kind: 'method', parent: 'Service', line: 2, endLine: 3 }] },
  ]
  assert.equal(buildCallEdges(dynamic).external, 0, 'require 可能加载仓库内模块，不判外部')
})

test('端到端：receiver 赋值来源落盘并参与外部分类', async () => {
  const dir = makeProject({
    'app.py': [
      'import re',
      '_TOKEN_RE = re.compile("[a-z]+")',
      '',
      'def scan(text):',
      '    return _TOKEN_RE.findall(text)',
      '',
    ].join('\n'),
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  const file = doc.files.find(f => f.path === 'app.py')
  assert.deepEqual(file?.receiverOrigins, [{ name: '_TOKEN_RE', producer: 're.compile', line: 2, owner: '' }],
    '来源记录写入索引文件条目')
  assert.equal(doc.stats.callsUnresolved, 0, '外部对象成员调用不计未解析')
  assert.equal(doc.stats.callsExternal, 2, 're.compile 与 _TOKEN_RE.findall 都归入 external')
})

test('extractReceiverOrigins：for / with / self 属性绑定同样构成来源', () => {
  const code = [
    'class Client:',
    '    def __init__(self):',
    '        self.conn = sqlite3.connect("x.db")',
    '',
    '    def scan(self, text):',
    '        with open("log.txt") as f:',
    '            f.read()',
    '        for match in re.finditer(text):',
    '            self.conn.execute(match.group(0))',
  ].join('\n')
  const origins = extractReceiverOrigins(code.split('\n'), extractSymbols(code, 'python'), 'python')
  assert.deepEqual(origins.map(o => [o.name, o.producer, o.owner]), [
    ['conn', 'sqlite3.connect', 'Client'],
    ['f', 'open', 'scan'],
    ['match', 're.finditer', 'scan'],
  ], 'with/for 绑定与 self 属性绑定都进入来源表')
})

test('buildCallEdges：来源链可沿本地绑定回溯（pattern → re.compile）', () => {
  const files = [{
    path: 'a.py',
    lang: 'python',
    symbols: [{ name: 'scan', kind: 'function', line: 5, endLine: 8 }],
    receiverOrigins: [
      { name: 'pattern', producer: 're.compile', line: 1, owner: '' },
      { name: 'match', producer: 'pattern.finditer', line: 6, owner: 'scan' },
    ],
    callSites: [
      { name: 'group', line: 7, owner: 'scan', ownerParent: '', receiver: 'match' },
    ],
  }]
  const { calls, external, unresolved } = buildCallEdges(files)
  assert.deepEqual(calls, [])
  assert.equal(external, 1, 'pattern 的来源回溯到 re.compile，match 的方法调用判外部')
  assert.equal(unresolved, 0)
})

test('buildCallEdges：回溯不越过仓库内生产者', () => {
  const files = [
    {
      path: 'a.py',
      lang: 'python',
      symbols: [{ name: 'scan', kind: 'function', line: 4, endLine: 6 }],
      receiverOrigins: [
        { name: 'pattern', producer: 'build_pattern', line: 1, owner: '' },
        { name: 'match', producer: 'pattern.finditer', line: 5, owner: 'scan' },
      ],
      callSites: [{ name: 'group', line: 6, owner: 'scan', ownerParent: '', receiver: 'match' }],
    },
    { path: 'util.py', lang: 'python', symbols: [{ name: 'build_pattern', kind: 'function', line: 1, endLine: 2 }] },
  ]
  const result = buildCallEdges(files)
  assert.equal(result.external, 0, 'pattern 由仓库内函数生产，不判外部')
  assert.equal(result.unresolved, 1)
})

test('buildCallEdges：来源不可判定时内置方法表仍生效', () => {
  const files = [{
    path: 'a.py',
    lang: 'python',
    symbols: [{ name: 'check', kind: 'function', line: 3, endLine: 5 }],
    receiverOrigins: [{ name: 'r', producer: 'caplog.records', line: 4, owner: 'check' }],
    callSites: [{ name: 'getMessage', line: 5, owner: 'check', receiver: 'r' }],
  }]
  const { external, unresolved } = buildCallEdges(files)
  assert.equal(external, 1, 'caplog 非仓库符号、无法证明内部，getMessage 走内置方法表')
  assert.equal(unresolved, 0)
})

test('buildCallEdges：线程与正则 Match 的 start 分流为 external', () => {
  const files = [{
    path: 'a.py',
    lang: 'python',
    symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 5 }],
    callSites: [
      { name: 'start', line: 2, owner: 'run', receiver: 't' },
      { name: 'start', line: 3, owner: 'run', receiver: 'match' },
      { name: 'is_alive', line: 4, owner: 'run', receiver: 't' },
    ],
  }]
  const { external, unresolved } = buildCallEdges(files)
  assert.equal(external, 3, 'Thread.start/is_alive 与 Match.start 都不指向仓库')
  assert.equal(unresolved, 0)
})

test('buildCallEdges：argparse 与 Counter 方法族分流为 external', () => {
  const files = [{
    path: 'a.py',
    lang: 'python',
    symbols: [{ name: 'main', kind: 'function', line: 1, endLine: 5 }],
    callSites: [
      { name: 'add_parser', line: 2, owner: 'main', receiver: 'sub' },
      { name: 'most_common', line: 3, owner: 'main', receiver: 'freq' },
      { name: 'finditer', line: 4, owner: 'main', receiver: 'WE_VB' },
    ],
  }]
  const { external, unresolved } = buildCallEdges(files)
  assert.equal(external, 3, 'subparsers.add_parser / Counter.most_common / Pattern.finditer')
  assert.equal(unresolved, 0)
})

test('buildCallEdges：importlib Loader 协议分流为 external', () => {
  const files = [{
    path: 'a.py',
    lang: 'python',
    symbols: [{ name: 'load', kind: 'function', line: 1, endLine: 3 }],
    callSites: [{ name: 'exec_module', line: 2, owner: 'load', receiver: 'loader' }],
  }]
  const { external, unresolved } = buildCallEdges(files)
  assert.equal(external, 1, 'spec.loader.exec_module 是 importlib Loader 协议')
  assert.equal(unresolved, 0)
})

test('buildCallEdges：仓库自定义 Loader 的 exec_module 不判外部', () => {
  const files = [
    {
      path: 'b.py',
      lang: 'python',
      symbols: [{ name: 'exec_module', kind: 'function', line: 1, endLine: 3 }],
      callSites: [],
    },
    {
      path: 'a.py',
      lang: 'python',
      symbols: [{ name: 'load', kind: 'function', line: 1, endLine: 3 }],
      callSites: [{ name: 'exec_module', line: 2, owner: 'load', receiver: 'loader' }],
    },
  ]
  const { calls, external } = buildCallEdges(files)
  assert.deepEqual(calls, [
    { from: 'a.py', fromSymbol: 'load', line: 2, to: 'b.py', toSymbol: 'exec_module' },
  ], '本地 Loader 实现优先于协议方法表')
  assert.equal(external, 0)
})

test('extractCalls：一次遮蔽同时产出调用点与来源绑定', () => {
  const code = [
    'import re',
    'TOKEN = re.compile("x")',
    '',
    'def scan(text):',
    '    return TOKEN.findall(text)',
  ].join('\n')
  const { sites, receiverOrigins } = extractCalls(code, extractSymbols(code, 'python'), 'python')
  assert.deepEqual(sites.filter(s => s.name === 'findall').map(s => s.receiver), ['TOKEN'])
  assert.deepEqual(receiverOrigins, [{ name: 'TOKEN', producer: 're.compile', line: 2, owner: '' }])
})

test('extractReceiverOrigins：同作用域多次绑定记录全部生产者', () => {
  const code = [
    'def scan(manifest):',
    '    for match in _A.finditer(manifest):',
    '        use(match.group(0))',
    '    for match in _B.finditer(manifest):',
    '        use(match.group(1))',
  ].join('\n')
  const symbols = extractSymbols(code, 'python')
  const origins = extractReceiverOrigins(code.split('\n'), symbols, 'python', new Set(['match', '_A', '_B']))
  const match = origins.find(o => o.name === 'match')
  assert.deepEqual(match.producers, ['_A.finditer', '_B.finditer'], '两次绑定都作为证据保留')
  assert.equal(match.producer, '_A.finditer', 'producer 保留首个生产者（兼容字段）')

  const literal = [
    'def scan(manifest):',
    '    match = _A.finditer(manifest)',
    '    match = None',
    '    return match',
  ].join('\n')
  // v74 起裸标识符引用也是可分析的产地（解构源 `{ useState } = React` 的
  // React 需要），None 作为生产者名保留在 producers 里；外部性裁决的
  // 全生产者合取（None 不可证外部）使该记录照样判不出 external——与旧
  // 契约"整条记录放弃"的外部性结果一致，但多绑定信息不再丢失
  const litOrigin = extractReceiverOrigins(literal.split('\n'), extractSymbols(literal, 'python'), 'python',
    new Set(['match'])).find(o => o.name === 'match')
  assert.deepEqual(litOrigin.producers, ['_A.finditer', 'None'], '裸标识符产地保留在多绑定记录里')

  const twoCalls = [
    'def scan(manifest):',
    '    match = _A.finditer(manifest)',
    '    match = build_match(manifest)',
    '    return match',
  ].join('\n')
  const origin = extractReceiverOrigins(twoCalls.split('\n'), extractSymbols(twoCalls, 'python'), 'python',
    new Set(['match'])).find(o => o.name === 'match')
  assert.deepEqual(origin.producers, ['_A.finditer', 'build_match'], '两个调用式产地都记录，是否外部留待证明阶段')
})

test('buildCallEdges：多绑定全部可证外部才判 external，任一为仓库代码则照常归因', () => {
  const sites = [
    { name: 'group', line: 6, owner: 'scan', ownerParent: '', receiver: 'match' },
    { name: 'start', line: 7, owner: 'scan', ownerParent: '', receiver: 'match' },
  ]
  const external = buildCallEdges([
    {
      path: 'a.py',
      lang: 'python',
      symbols: [{ name: 'scan', kind: 'function', line: 5, endLine: 8 }],
      receiverOrigins: [
        { name: '_A', producer: 're.compile', line: 1, owner: '' },
        { name: '_B', producer: 're.compile', line: 2, owner: '' },
        { name: 'match', producer: '_A.finditer', producers: ['_A.finditer', '_B.finditer'], line: 5, owner: 'scan' },
      ],
      callSites: sites,
    },
    { path: 'util.py', lang: 'python', symbols: [{ name: 'group', kind: 'function', line: 1, endLine: 2 }, { name: 'start', kind: 'function', line: 1, endLine: 2 }] },
  ])
  assert.equal(external.external, 2, '两条绑定都是正则迭代器，方法调用归入 external')

  const mixed = buildCallEdges([
    {
      path: 'a.py',
      lang: 'python',
      symbols: [{ name: 'scan', kind: 'function', line: 5, endLine: 8 }],
      receiverOrigins: [{ name: 'match', producer: 'build_match', producers: ['build_match', '_B.finditer'], line: 5, owner: 'scan' }],
      callSites: [sites[0]],
    },
    { path: 'util.py', lang: 'python', symbols: [{ name: 'group', kind: 'function', line: 1, endLine: 2 }, { name: 'build_match', kind: 'function', line: 1, endLine: 2 }] },
  ])
  assert.equal(mixed.external, 0, '其中一次绑定是仓库函数时不判外部')
  assert.equal(mixed.calls.length, 1, '仍按正常归因建边')
})

test('extractReceiverOrigins：闭包捕获外层绑定，形参与内层重绑定阻断', () => {
  const code = [
    'def test_barrier():',
    '    barrier = threading.Barrier(2)',
    '    def worker():',
    '        barrier.wait()',
    '    worker()',
  ].join('\n')
  const origins = extractReceiverOrigins(code.split('\n'), extractSymbols(code, 'python'), 'python',
    new Set(['barrier']))
  assert.deepEqual(origins.filter(o => o.owner === 'worker'),
    [{ name: 'barrier', producer: 'threading.Barrier', line: 2, owner: 'worker' }],
    '内层函数复用外层绑定')

  const shadowed = [
    'def test_barrier():',
    '    barrier = threading.Barrier(2)',
    '    def worker(barrier):',
    '        barrier.wait()',
  ].join('\n')
  assert.deepEqual(extractReceiverOrigins(shadowed.split('\n'), extractSymbols(shadowed, 'python'), 'python',
    new Set(['barrier'])).filter(o => o.owner === 'worker'), [], '内层同名形参阻断捕获')

  const rebound = [
    'def test_barrier():',
    '    barrier = threading.Barrier(2)',
    '    def worker():',
    '        barrier = _make()',
    '        barrier.wait()',
  ].join('\n')
  const reboundOrigins = extractReceiverOrigins(rebound.split('\n'), extractSymbols(rebound, 'python'), 'python',
    new Set(['barrier'])).filter(o => o.owner === 'worker')
  assert.deepEqual(reboundOrigins.map(o => o.producer), ['_make'], '内层自己的绑定阻断捕获，只保留内层产地')
})

test('extractReceiverOrigins：海象赋值可作来源，条件表达式不可', () => {
  const walrus = [
    'def scan(text):',
    '    if (match := _RE.search(text)) is not None:',
    '        return match.group(0)',
  ].join('\n')
  const origins = extractReceiverOrigins(walrus.split('\n'), extractSymbols(walrus, 'python'), 'python',
    new Set(['match']))
  assert.deepEqual(origins, [{ name: 'match', producer: '_RE.search', line: 2, owner: 'scan' }],
    '海象赋值绑定到所在函数作用域')

  const conditional = [
    'def scan(flag):',
    '    match = _RE.search("a") if flag else _EXEC.search("b")',
    '    return match.group(0)',
  ].join('\n')
  assert.deepEqual(extractReceiverOrigins(conditional.split('\n'), extractSymbols(conditional, 'python'),
    'python', new Set(['match'])), [], '条件表达式取值可能不同，不当作来源证据')
})

test('extractCalls：JS 对象解构与纯引用赋值记来源（v74）', () => {
  // `const { useState } = React` 与 `const h = React.createElement` 是
  // React 项目的标准形态：按解构源/成员链记录后，bare 调用的外部证明
  // 才有证据可用（无调用括号的纯引用此前产地丢失）
  const code = [
    "import React from 'react'",
    'export function render() {',
    '  const { useState, useMemo: memo } = React',
    '  const h = React.createElement',
    '  return h(useState(), memo())',
    '}',
  ].join('\n')
  const { receiverOrigins } = extractCalls(code, extractSymbols(code, 'javascript'), 'javascript')
  const origin = name => receiverOrigins.find(o => o.name === name)
  assert.equal(origin('useState')?.producer, 'React', '解构的每个本地名都按解构源记来源')
  assert.equal(origin('memo')?.producer, 'React', '重命名的解构段同样记录')
  assert.equal(origin('h')?.producer, 'React.createElement', '无调用括号的纯成员引用按成员链记录')
})

test('buildCallEdges：React 默认导入家族的 bare 调用经 npm 声明判 external（v74）', () => {
  // `const React = require('react')` / `import React from 'react'` 后，
  // `h = React.createElement` 的 h(...) 与 `{ useState } = React` 的
  // useState(...) 都是外部 API 调用；前提是 react 在 package.json 声明——
  // 未声明时回到候选枚举口径，不凭包名猜外部
  const files = [{
    path: 'app.js',
    lang: 'javascript',
    symbols: [{ name: 'render', kind: 'function', line: 2, endLine: 6 }],
    imports: [{ specifier: 'react', line: 1, kind: 'import', relative: false, imported: ['default:React'] }],
    receiverOrigins: [
      { name: 'h', producer: 'React.createElement', line: 4, owner: 'render' },
      { name: 'useState', producer: 'React', line: 3, owner: 'render' },
    ],
    callSites: [
      { name: 'h', line: 5, owner: 'render', ownerParent: '', receiver: '' },
      { name: 'useState', line: 5, owner: 'render', ownerParent: '', receiver: '' },
    ],
  }]
  const proven = buildCallEdges(files, [], null, null, ['react'])
  assert.deepEqual(proven.calls, [])
  assert.equal(proven.external, 2, 'bare 调用来源链根为已声明外部模块绑定 → external')
  const undeclared = buildCallEdges(files, [], null, null, [])
  assert.equal(undeclared.external, 0, '包未声明时不越界，回到候选枚举口径')
})

test('buildCallEdges：循环变量的裸本地来源不阻塞内置快捷判定（v74）', () => {
  // `for doc in docs` 的产地是裸本地名 docs：链根无仓库符号/类、无模块
  // 绑定、无可回溯来源，不构成仓库证据；doc.get() 仍走内置实例方法表
  // 判外部（否则唯一同名候选 get 会建假边、多候选翻成歧义）
  const files = [
    {
      path: 'a.py',
      lang: 'python',
      symbols: [{ name: 'scan', kind: 'function', line: 1, endLine: 4 }],
      receiverOrigins: [{ name: 'doc', producer: 'docs', line: 2, owner: 'scan' }],
      callSites: [{ name: 'get', line: 3, owner: 'scan', ownerParent: '', receiver: 'doc' }],
    },
    { path: 'b.py', lang: 'python', symbols: [{ name: 'get', kind: 'function', line: 1, endLine: 2 }] },
  ]
  const { external, ambiguous, calls } = buildCallEdges(files)
  assert.equal(external, 1)
  assert.equal(ambiguous, 0)
  assert.deepEqual(calls, [], '不被同名仓库函数错误认领')
})

test('buildCallEdges：解构自仓库函数的局部保持保守裁决（v74）', () => {
  // `const { all } = extract(...)` 的 all：链根是仓库内函数，返回值可能
  // 是仓库对象（没有返回类型推断前不猜），内置快捷判定让位于候选流程
  const files = [{
    path: 'a.js',
    lang: 'javascript',
    symbols: [
      { name: 'extract', kind: 'function', line: 1, endLine: 4 },
      { name: 'push', kind: 'function', line: 5, endLine: 6 },
    ],
    receiverOrigins: [{ name: 'all', producer: 'extract', line: 2, owner: 'extract' }],
    callSites: [{ name: 'push', line: 3, owner: 'extract', ownerParent: '', receiver: 'all' }],
  }]
  assert.equal(buildCallEdges(files).external, 0, '仓库函数产地的 receiver 不判内置外部')
})

test('producerIsExternal：外部模块绑定的成员链与裸名都判外部（v74）', () => {
  const info = { names: new Set(), modules: new Set(), boundModules: new Set(['React']) }
  assert.equal(producerIsExternal('React.createElement', 'javascript', new Set(), new Set(), info), true)
  assert.equal(producerIsExternal('React', 'javascript', new Set(), new Set(), info), true,
    '解构源 `{ x } = React` 的裸模块名同样可证')
  assert.equal(producerIsExternal('React.createElement', 'javascript', new Set(['React']), new Set(), info), false,
    '仓库存在同名符号时优先按仓库可能处理')
})

test('buildCallEdges：跨文件再导出的外部成员 bare 调用判 external（v76）', () => {
  // `import { act } from './harness'` 而 harness 内 `act = React.act`
  // （react 是 package.json 声明的外部包）：bare 调用按定义文件的来源
  // 证外部，不再留在 unresolved
  const files = [
    {
      path: 'harness.js', lang: 'javascript',
      imports: [{ specifier: 'react', line: 1, kind: 'import', relative: false, imported: ['default:React'] }],
      receiverOrigins: [{ name: 'act', producer: 'React.act', line: 2, owner: '' }],
      symbols: [], callSites: [],
    },
    {
      path: 'app.js', lang: 'javascript',
      symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 3, exported: true }],
      callSites: [{ name: 'act', line: 2, owner: 'run', ownerParent: '', receiver: '' }],
    },
  ]
  const edges = [{ from: 'app.js', to: 'harness.js', kind: 'import', symbols: ['act'] }]
  const proven = buildCallEdges(files, edges, null, null, ['react'])
  assert.deepEqual(proven.calls, [])
  assert.equal(proven.external, 1, '定义文件侧可证外部 → external')
  assert.equal(proven.unresolved, 0, '不再滞留未解析')
  const undeclared = buildCallEdges(files, edges, null, null, [])
  assert.equal(undeclared.external, 0, '包未声明时定义文件侧证不出外部')
  assert.equal(undeclared.unresolved, 1)
})

test('buildCallEdges：跨文件再导出的外部模块对象成员调用不建假边（v76）', () => {
  // `import { React } from './harness'` 而 harness 内 React 是 npm 声明
  // 的外部模块（import React from 'react' 后再导出）：React.createElement(...)
  // 判 external，不再被同名仓库候选（桩 React 的 createElement）认领
  const files = [
    {
      path: 'harness.js', lang: 'javascript',
      imports: [{ specifier: 'react', line: 1, kind: 'import', relative: false, imported: ['default:React'] }],
      symbols: [], callSites: [],
    },
    { path: 'stub.js', lang: 'javascript', symbols: [{ name: 'createElement', kind: 'function', line: 1, endLine: 2, exported: true }], callSites: [] },
    {
      path: 'app.js', lang: 'javascript',
      symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 3, exported: true }],
      callSites: [{ name: 'createElement', line: 2, owner: 'run', ownerParent: '', receiver: 'React' }],
    },
  ]
  const edges = [{ from: 'app.js', to: 'harness.js', kind: 'import', symbols: ['React'] }]
  const proven = buildCallEdges(files, edges, null, null, ['react'])
  assert.deepEqual(proven.calls, [], '不再建边到 stub.js:createElement')
  assert.equal(proven.external, 1)
  // 未声明 react 时回到候选枚举口径（React 无外部证据 → 唯一同名候选建边）
  const undeclared = buildCallEdges(files, edges, null, null, [])
  assert.equal(undeclared.calls.length, 1)
  assert.equal(undeclared.external, 0)
})

test('buildCallEdges：跨文件再导出的仓库定义仍是真边（v76）', () => {
  // 定义文件里 render 是真实仓库函数（不是外部成员）时，import { render }
  // 的调用照常归因——跨文件证明只认外部证据，不吞仓库定义
  const files = [
    { path: 'impl.js', lang: 'javascript', symbols: [{ name: 'render', kind: 'function', line: 1, endLine: 2, exported: true }], callSites: [] },
    {
      path: 'app.js', lang: 'javascript',
      symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 3, exported: true }],
      callSites: [{ name: 'render', line: 2, owner: 'run', ownerParent: '', receiver: '' }],
    },
  ]
  const edges = [{ from: 'app.js', to: 'impl.js', kind: 'import', symbols: ['render'] }]
  const out = buildCallEdges(files, edges)
  assert.deepEqual(out.calls, [{ from: 'app.js', fromSymbol: 'run', line: 2, to: 'impl.js', toSymbol: 'render' }])
  assert.equal(out.external, 0)
})

test('buildCallEdges：DOM 全局 receiver 方法不建假边（v76）', () => {
  // `document.createElement('div')`：document 无类型证据且为 DOM 全局
  // 根时按 DOM API 判 external——此前同名仓库候选（桩 React 的
  // createElement）会错误认领；仓库类名 receiver 的证据门仍优先
  const files = [
    { path: 'stub.js', lang: 'javascript', symbols: [{ name: 'createElement', kind: 'function', line: 1, endLine: 2, exported: true }], callSites: [] },
    {
      path: 'app.js', lang: 'javascript',
      symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 3, exported: true }],
      callSites: [{ name: 'createElement', line: 2, owner: 'run', ownerParent: '', receiver: 'document' }],
    },
  ]
  const { calls, external } = buildCallEdges(files)
  assert.deepEqual(calls, [], 'document.createElement 不被同名仓库候选认领')
  assert.equal(external, 1)

  const withRepoClass = [
    { path: 'dom.js', lang: 'javascript', symbols: [
      { name: 'document', kind: 'class', line: 1, endLine: 3 },
      { name: 'createElement', kind: 'method', parent: 'document', line: 2, endLine: 3 },
    ], callSites: [] },
    {
      path: 'app2.js', lang: 'javascript', symbols: [],
      callSites: [{ name: 'createElement', line: 1, owner: '', ownerParent: '', receiver: 'document' }],
    },
  ]
  const guarded = buildCallEdges(withRepoClass)
  assert.equal(guarded.external, 0, 'receiver 是仓库类名时证据门优先生效')
  assert.equal(guarded.calls.length, 1, '照常归因到仓库类方法')
})

test('端到端：多行圆括号 from-import 的具名导入建立调用归因（v77）', async () => {
  // 真实代码里 `from x import (a, b)` 跨多行书写极常见；具名列表此前
  // 整体丢失，bare 调用失去导入绑定而变歧义/未解析
  const dir = makeProject({
    'probe.py': 'def fail(msg):\n    raise AssertionError(msg)\n\n\ndef ok(msg):\n    return msg\n',
    'use.py': [
      'from probe import (',
      '    fail,',
      '    ok,',
      ')',
      '',
      'def run():',
      '    fail("boom")',
    ].join('\n'),
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  const edge = doc.edges.find(e => e.from === 'use.py' && e.to === 'probe.py')
  assert.deepEqual(edge?.symbols ?? [], ['fail', 'ok'], '多行圆括号的具名列表完整进入导入边')
  assert.ok(doc.calls.some(e => e.from === 'use.js' ? false : e.from === 'use.py'
    && e.to === 'probe.py' && e.toSymbol === 'fail'), 'bare 调用经绑定归因到 probe.fail')
})

test('端到端：sys.path 式 bare import 命中仓库模块链时不误标外部（v77）', async () => {
  // `sys.path.insert(0, 'pkgs')` 后 `from mod import load`：specifier 是单段
  // 名而仓库有 pkgs/mod.py——按模块链（路径后缀）命中即不判外部，bare
  // 调用回到候选枚举归因到仓库定义
  const dir = makeProject({
    'pkgs/mod.py': 'def load():\n    return 1\n',
    'use.py': 'from mod import load\n\n\ndef run():\n    return load()\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.deepEqual(doc.calls.map(c => [c.to, c.toSymbol]), [['pkgs/mod.py', 'load']],
    '未误标外部，归因到仓库模块')
  assert.equal(doc.stats.callsUnresolved, 0)
})

test('端到端：未命中仓库模块链的外部包导入仍计 external（v77）', async () => {
  // `langgraph.graph` 的末段虽与仓库文件 graph.py 同名，但整条点链不映射
  // 仓库路径后缀——保持外部判定（守卫只认整链命中）
  const dir = makeProject({
    'graph.py': 'def build():\n    return 1\n',
    'use.py': 'from langgraph.graph import StateGraph\n\n\ndef run():\n    return StateGraph(dict)\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.equal(doc.calls.length, 0, '不建边')
  assert.equal(doc.stats.callsExternal, 1, 'StateGraph 经外部包导入证为外部')
})

test('buildCallEdges：字符串模板常量的 format 计 external（v77）', () => {
  // str.format 是高频内置字符串方法（模板常量的占位填充），此前缺在
  // Python 内置方法表里，无候选 receiver 站点误计召回缺口
  const files = [{
    path: 'a.py',
    lang: 'python',
    symbols: [{ name: 'build', kind: 'function', line: 3, endLine: 5 }],
    callSites: [{ name: 'format', line: 4, owner: 'build', ownerParent: '', receiver: 'TEMPLATE' }],
  }]
  const { external, unresolved } = buildCallEdges(files)
  assert.equal(external, 1)
  assert.equal(unresolved, 0, 'str.format 不计召回缺口')
})

test('extractReceiverOrigins：纯引用绑定带 ref 标记（v78）', () => {
  // `orig = Class.method`（无调用括号）是纯引用：orig(...) 直接调用该
  // 方法；`result = Class.method()`（调用结果）与字面量/self 根都不是
  const code = [
    'class Base:',
    '    def run(self):',
    '        pass',
    '',
    'def patch():',
    '    orig = Base.run',
    '    result = Base.run()',
    '    other = 42',
    '    inner = self.helper',
    '    return orig()',
  ].join('\n')
  const origins = extractReceiverOrigins(code.split('\n'), extractSymbols(code, 'python'), 'python',
    new Set(['orig', 'result', 'other', 'inner']))
  const byName = new Map(origins.map(o => [o.name, o]))
  assert.equal(byName.get('orig')?.ref, true, '纯成员引用带 ref')
  assert.equal(byName.get('orig')?.producer, 'Base.run')
  assert.equal(byName.get('result')?.ref, undefined, '调用结果不带 ref')
  assert.equal(byName.get('result')?.producer, 'Base.run')
  assert.equal(byName.get('other'), undefined, '字面量绑定不产生来源')
  assert.equal(byName.get('inner')?.producer, 'self.helper', 'self 根引用仍记来源')
  assert.equal(byName.get('inner')?.ref, undefined, 'self 根引用不是纯引用（实例属性语义不同）')
})

test('buildCallEdges：纯类方法引用的 bare 调用归因到该方法（v78）', () => {
  // `orig_init = Base.__init__` 后 orig_init(...) 直接调用 Base.__init__：
  // 建真边到该方法符号，同名仓库候选（巧合的自由函数）不掺入
  const files = [
    {
      path: 'a.py',
      lang: 'python',
      symbols: [
        { name: 'patch', kind: 'function', line: 1, endLine: 4 },
        { name: 'Base', kind: 'class', line: 6, endLine: 9 },
        { name: '__init__', kind: 'method', parent: 'Base', line: 7, endLine: 8 },
      ],
      receiverOrigins: [{ name: 'orig_init', producer: 'Base.__init__', line: 2, owner: 'patch', ref: true }],
      callSites: [{ name: 'orig_init', line: 3, owner: 'patch', ownerParent: '', receiver: '' }],
    },
    { path: 'b.py', lang: 'python', symbols: [{ name: 'orig_init', kind: 'function', line: 1, endLine: 2 }] },
  ]
  const { calls, unresolved, ambiguous } = buildCallEdges(files)
  assert.deepEqual(calls, [{ from: 'a.py', fromSymbol: 'patch', line: 3, to: 'a.py', toSymbol: '__init__' }],
    '归因到 Base.__init__ 而非同名的自由函数')
  assert.equal(unresolved, 0)
  assert.equal(ambiguous, 0)
})

test('buildCallEdges：模块函数引用与裸标识符引用的归因（v78）', () => {
  // `real = cbd._h2_structure_drift`（cbd 经导入绑定唯一解析到仓库模块）
  // 与 `cb = handler`（裸标识符引用仓库函数）两种形态
  const files = [
    { path: 'impl.py', lang: 'python', symbols: [
      { name: '_h2', kind: 'function', line: 1, endLine: 2, exported: true },
      { name: 'handler', kind: 'function', line: 4, endLine: 5, exported: true },
    ], callSites: [] },
    {
      path: 'app.py',
      lang: 'python',
      symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 6 }],
      receiverOrigins: [
        { name: 'real', producer: 'mod._h2', line: 2, owner: 'run', ref: true },
        { name: 'cb', producer: 'handler', line: 3, owner: 'run', ref: true },
      ],
      callSites: [
        { name: 'real', line: 4, owner: 'run', ownerParent: '', receiver: '' },
        { name: 'cb', line: 5, owner: 'run', ownerParent: '', receiver: '' },
      ],
    },
  ]
  const edges = [
    { from: 'app.py', to: 'impl.py', kind: 'import', symbols: ['_h2', 'handler'] },
    // 导入绑定按本地名登记（mod 为模块绑定）
    { from: 'app.py', to: 'impl.py', kind: 'mod', symbols: ['mod'] },
  ]
  const { calls, unresolved } = buildCallEdges(files, edges)
  assert.deepEqual(calls.map(c => [c.toSymbol, c.to]), [
    ['_h2', 'impl.py'],
    ['handler', 'impl.py'],
  ])
  assert.equal(unresolved, 0)
})

test('buildCallEdges：调用结果引用不归因、引用证据替换同名巧合（v78）', () => {
  // `result = Base.run()` 的 result(...) 调的是返回值，不带 ref 标记，
  // 不归因到 Base.run；`real = mod.target` 找到目标时替换同名仓库候选
  const files = [
    { path: 'impl.py', lang: 'python',
      symbols: [{ name: 'target', kind: 'function', line: 1, endLine: 2, exported: true }], callSites: [] },
    {
      path: 'a.py', lang: 'python',
      symbols: [
        { name: 'run', kind: 'function', line: 1, endLine: 10 },
        { name: 'Base', kind: 'class', line: 12, endLine: 17 },
        { name: 'produce', kind: 'method', parent: 'Base', line: 13, endLine: 14 },
      ],
      receiverOrigins: [
        { name: 'result', producer: 'Base.run', line: 2, owner: 'run' },
        { name: 'real', producer: 'mod.target', line: 4, owner: 'run', ref: true },
      ],
      callSites: [
        { name: 'result', line: 3, owner: 'run', ownerParent: '', receiver: '' },
        { name: 'real', line: 5, owner: 'run', ownerParent: '', receiver: '' },
      ],
    },
    { path: 'b.py', lang: 'python', symbols: [{ name: 'real', kind: 'function', line: 1, endLine: 2 }] },
  ]
  const edges = [
    { from: 'a.py', to: 'impl.py', kind: 'import', symbols: ['target'] },
    { from: 'a.py', to: 'impl.py', kind: 'mod', symbols: ['mod'] },
  ]
  const { calls, unresolved } = buildCallEdges(files, edges)
  // result 无 ref 标记：不按引用来源归因，也没有同名定义 → 未解析
  assert.ok(!calls.some(c => c.toSymbol === 'run'), '调用结果不归因到被调用方法')
  assert.equal(unresolved, 1, '调用结果保持原口径（无候选即未解析）')
  // real 的引用目标替换同名巧合：归因到 impl.target 而非 b.py:real
  assert.ok(calls.some(c => c.toSymbol === 'target' && c.to === 'impl.py'), '引用证据优先于同名巧合')
  assert.ok(!calls.some(c => c.to === 'b.py'), '同名巧合候选被替换')
})

test('buildCallEdges：分支绑定的纯引用目标不同时判歧义（v78）', () => {
  // if/else 两个分支各绑定 A.m / B.m：任一条都可能被执行，且两条都
  // 解析到仓库方法 → 歧义（不能只取第一条生产者建假边）
  const files = [
    {
      path: 'a.py', lang: 'python',
      symbols: [
        { name: 'patch', kind: 'function', line: 1, endLine: 10 },
        { name: 'A', kind: 'class', line: 12, endLine: 15 },
        { name: 'm', kind: 'method', parent: 'A', line: 13, endLine: 14 },
        { name: 'B', kind: 'class', line: 17, endLine: 20 },
        { name: 'm', kind: 'method', parent: 'B', line: 18, endLine: 19 },
      ],
      receiverOrigins: [
        { name: 'orig', producer: 'A.m', producers: ['A.m', 'B.m'], line: 2, owner: 'patch', ref: true },
      ],
      callSites: [{ name: 'orig', line: 5, owner: 'patch', ownerParent: '', receiver: '' }],
    },
  ]
  const { calls, ambiguous, unresolved } = buildCallEdges(files)
  assert.equal(calls.length, 0, '多分支不同目标不建边')
  assert.equal(ambiguous, 1)
  assert.equal(unresolved, 0)
})

test('buildCallEdges：裸标识符引用只在作用域可见时归因（v78）', () => {
  // `cb = handler` 的 handler 若只是形参/局部变量，跨文件同名函数不可见：
  // 无本文件定义、无导入绑定时不猜（宁未解析，不建假边）
  const files = [
    { path: 'impl.py', lang: 'python',
      symbols: [{ name: 'handler', kind: 'function', line: 1, endLine: 2, exported: true }], callSites: [] },
    {
      path: 'app.py', lang: 'python',
      symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 6 }],
      receiverOrigins: [{ name: 'cb', producer: 'handler', line: 2, owner: 'run', ref: true }],
      callSites: [{ name: 'cb', line: 3, owner: 'run', ownerParent: '', receiver: '' }],
    },
  ]
  const { calls, unresolved } = buildCallEdges(files)
  assert.equal(calls.length, 0, '不可见的同名定义不建边')
  assert.equal(unresolved, 1)
})

test('extractReceiverOrigins：cls.x 属性赋值记录来源（v80）', () => {
  // cls.x = … 与 self.x 对称：归属到所属类，供 cls.x(...) 的引用归因
  const code = [
    'class Base:',
    '    def setup(cls):',
    '        cls.handler = static_fn',
    '        return cls',
    '',
    'def static_fn():',
    '    pass',
  ].join('\n')
  const origins = extractReceiverOrigins(code.split('\n'), extractSymbols(code, 'python'), 'python',
    new Set(['handler']))
  assert.equal(origins.length, 1)
  assert.equal(origins[0].name, 'handler')
  assert.equal(origins[0].owner, 'Base', 'cls 属性归属到所属类')
  assert.equal(origins[0].producer, 'static_fn')
  assert.equal(origins[0].ref, true, '纯引用带 ref 标记')
})

test('buildCallEdges：self.handler = mod.fn 后 self.handler(...) 归因到模块函数（v80）', () => {
  // `self.handler = mod.fn`（纯引用赋值，属性记录归属所属类）后的
  // self.handler(...) 直接调用 mod.fn 本体：归因到 impl.py 的模块级函数，
  // 同名仓库候选（巧合）被替换
  const files = [
    { path: 'impl.py', lang: 'python',
      symbols: [{ name: 'target', kind: 'function', line: 1, endLine: 2, exported: true }], callSites: [] },
    {
      path: 'app.py', lang: 'python',
      symbols: [
        { name: 'Svc', kind: 'class', line: 1, endLine: 8 },
        { name: '__init__', kind: 'method', parent: 'Svc', line: 2, endLine: 3 },
        { name: 'go', kind: 'method', parent: 'Svc', line: 5, endLine: 6 },
        { name: 'handler', kind: 'function', line: 10, endLine: 11 }, // 同名巧合
      ],
      receiverOrigins: [
        { name: 'handler', producer: 'mod.target', line: 3, owner: 'Svc', ref: true },
      ],
      callSites: [
        { name: 'handler', line: 6, owner: 'go', ownerParent: 'Svc', receiver: 'self' },
      ],
    },
  ]
  const edges = [{ from: 'app.py', to: 'impl.py', kind: 'mod', symbols: ['mod'] }]
  const { calls, unresolved, ambiguous, external } = buildCallEdges(files, edges)
  assert.deepEqual(calls, [{ from: 'app.py', fromSymbol: 'go', line: 6, to: 'impl.py', toSymbol: 'target' }],
    '归因到 impl.py 的模块级函数 target')
  assert.equal(unresolved, 0)
  assert.equal(ambiguous, 0)
  assert.equal(external, 0)
})

test('buildCallEdges：self.orig = Class.method 后 self.orig(...) 归因到类方法（v80）', () => {
  // 属性别名指向仓库类方法：`self.orig = Base.run` 后的 self.orig(...)
  // 直接调用 Base.run，同名自由函数（巧合）不掺入
  const files = [
    {
      path: 'a.py', lang: 'python',
      symbols: [
        { name: 'Base', kind: 'class', line: 1, endLine: 4 },
        { name: 'run', kind: 'method', parent: 'Base', line: 2, endLine: 3 },
        { name: 'W', kind: 'class', line: 6, endLine: 12 },
        { name: '__init__', kind: 'method', parent: 'W', line: 7, endLine: 8 },
        { name: 'go', kind: 'method', parent: 'W', line: 10, endLine: 11 },
        { name: 'orig', kind: 'function', line: 14, endLine: 15 }, // 同名巧合
      ],
      receiverOrigins: [
        { name: 'orig', producer: 'Base.run', line: 8, owner: 'W', ref: true },
      ],
      callSites: [
        { name: 'orig', line: 11, owner: 'go', ownerParent: 'W', receiver: 'self' },
      ],
    },
  ]
  const { calls, unresolved, ambiguous } = buildCallEdges(files)
  assert.deepEqual(calls, [{ from: 'a.py', fromSymbol: 'go', line: 11, to: 'a.py', toSymbol: 'run' }],
    '归因到 Base.run 而非同名的自由函数')
  assert.equal(unresolved, 0)
  assert.equal(ambiguous, 0)
})

test('buildCallEdges：self.orig = Class.method()（调用结果）不归因（v80）', () => {
  // 调用结果的属性赋值不带 ref：self.orig(...) 调的是返回值，不归因到
  // Base.run，也没有同名定义 → 未解析
  const files = [
    {
      path: 'a.py', lang: 'python',
      symbols: [
        { name: 'Base', kind: 'class', line: 1, endLine: 4 },
        { name: 'run', kind: 'method', parent: 'Base', line: 2, endLine: 3 },
        { name: 'W', kind: 'class', line: 6, endLine: 11 },
        { name: '__init__', kind: 'method', parent: 'W', line: 7, endLine: 8 },
        { name: 'go', kind: 'method', parent: 'W', line: 10, endLine: 11 },
      ],
      receiverOrigins: [
        { name: 'orig', producer: 'Base.run', line: 8, owner: 'W' }, // 无 ref 标记
      ],
      callSites: [
        { name: 'orig', line: 11, owner: 'go', ownerParent: 'W', receiver: 'self' },
      ],
    },
  ]
  const { calls, unresolved } = buildCallEdges(files)
  assert.equal(calls.length, 0, '调用结果不归因到被调用方法')
  assert.equal(unresolved, 1)
})

test('buildCallEdges：self.a.b.handler（嵌套属性链）不归因（v80）', () => {
  // 三段属性链的 receiver 是中间段（b）：无逐段证据，
  // self.a.b.handler = mod.fn 形态保持原口径
  const files = [
    {
      path: 'a.py', lang: 'python',
      symbols: [
        { name: 'W', kind: 'class', line: 1, endLine: 10 },
        { name: 'go', kind: 'method', parent: 'W', line: 8, endLine: 9 },
      ],
      receiverOrigins: [
        { name: 'handler', producer: 'mod.fn', line: 3, owner: 'W', ref: true },
      ],
      callSites: [
        { name: 'handler', line: 9, owner: 'go', ownerParent: 'W', receiver: 'b', receiverChain: 'self.a.b' },
      ],
    },
  ]
  const { calls, unresolved } = buildCallEdges(files)
  assert.equal(calls.length, 0, '嵌套属性链不归因')
  assert.equal(unresolved, 1)
})

test('buildCallEdges：JS this.handler = mod.fn 后 this.handler(...) 归因（v80）', () => {
  // JS 家族同口径：this.handler = mod.fn（纯引用）后的 this.handler(...)
  // 归因到 impl.js 的模块级函数
  const files = [
    { path: 'impl.js', lang: 'javascript',
      symbols: [{ name: 'target', kind: 'function', line: 1, endLine: 2 }], callSites: [] },
    {
      path: 'app.js', lang: 'javascript',
      symbols: [
        { name: 'Svc', kind: 'class', line: 1, endLine: 8 },
        { name: 'constructor', kind: 'method', parent: 'Svc', line: 2, endLine: 3 },
        { name: 'go', kind: 'method', parent: 'Svc', line: 5, endLine: 6 },
      ],
      receiverOrigins: [
        { name: 'handler', producer: 'mod.target', line: 3, owner: 'Svc', ref: true },
      ],
      callSites: [
        { name: 'handler', line: 6, owner: 'go', ownerParent: 'Svc', receiver: 'this' },
      ],
    },
  ]
  const edges = [{ from: 'app.js', to: 'impl.js', kind: 'require', symbols: ['mod'] }]
  const { calls, unresolved, ambiguous, external } = buildCallEdges(files, edges)
  assert.deepEqual(calls, [{ from: 'app.js', fromSymbol: 'go', line: 6, to: 'impl.js', toSymbol: 'target' }])
  assert.equal(unresolved, 0)
  assert.equal(ambiguous, 0)
  assert.equal(external, 0)
})

test('buildCallEdges：self.get = mod.fn 内置名属性按引用归因（v80）', () => {
  // 属性名恰为内置实例方法名（get）：纯引用证据优先于内置快捷判定，
  // 归因到仓库模块函数而非 external
  const files = [
    { path: 'impl.py', lang: 'python',
      symbols: [{ name: 'pick', kind: 'function', line: 1, endLine: 2, exported: true }], callSites: [] },
    {
      path: 'app.py', lang: 'python',
      symbols: [
        { name: 'Svc', kind: 'class', line: 1, endLine: 8 },
        { name: '__init__', kind: 'method', parent: 'Svc', line: 2, endLine: 3 },
        { name: 'go', kind: 'method', parent: 'Svc', line: 5, endLine: 6 },
      ],
      receiverOrigins: [
        { name: 'get', producer: 'mod.pick', line: 3, owner: 'Svc', ref: true },
      ],
      callSites: [
        { name: 'get', line: 6, owner: 'go', ownerParent: 'Svc', receiver: 'self' },
      ],
    },
  ]
  const edges = [{ from: 'app.py', to: 'impl.py', kind: 'mod', symbols: ['mod'] }]
  const { calls, unresolved, ambiguous, external } = buildCallEdges(files, edges)
  assert.deepEqual(calls, [{ from: 'app.py', fromSymbol: 'go', line: 6, to: 'impl.py', toSymbol: 'pick' }])
  assert.equal(external, 0, '内置名属性不误判 external')
  assert.equal(unresolved, 0)
  assert.equal(ambiguous, 0)
})

test('端到端：self.handler = mod.fn 的属性引用归因（v80）', async () => {
  // 真实管线：`import pkg.mod as mod`（dotted 模块别名登记绑定）→
  // `self.handler = mod.target`（纯引用属性赋值，来源记录归属所属类）→
  // `self.handler(...)` 归因到 pkg/mod.py 的模块级函数
  const dir = makeProject({
    'pkg/__init__.py': '',
    'pkg/mod.py': 'def target():\n    return 1\n',
    'app.py': [
      'import pkg.mod as mod',
      '',
      'class Svc:',
      '    def __init__(self):',
      '        self.handler = mod.target',
      '',
      '    def go(self):',
      '        return self.handler()',
    ].join('\n'),
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.deepEqual(doc.calls.map(c => [c.to, c.toSymbol]), [['pkg/mod.py', 'target']],
    '属性引用归因到 pkg/mod.py 的 target')
  assert.equal(doc.stats.callsUnresolved, 0)
})

test('端到端：import * as ns 的命名空间调用归因（v82）', async () => {
  // 真实管线：`import * as ns from './impl.js'` → `ns.fn()` 归因到
  // impl.js 的模块级函数（namespace 边绑定建立后 v79 模块分支生效）
  const dir = makeProject({
    'impl.js': 'export function fn() {\n  return 1\n}\n',
    'main.js': [
      "import * as ns from './impl.js'",
      '',
      'export function go() {',
      '  return ns.fn()',
      '}',
    ].join('\n'),
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.deepEqual(doc.calls.filter(c => c.from === 'main.js'), [
    { from: 'main.js', fromSymbol: 'go', line: 4, to: 'impl.js', toSymbol: 'fn' },
  ], 'ns.fn() 经命名空间绑定归因到 impl.fn')
  assert.equal(doc.stats.callsUnresolved, 0)
})

test('resolveReexportOrigins：export * as ns 再导出解析到真实模块（v83）', () => {
  // barrel `export * as ns from './impl.js'`：ns 的来源是 impl.js 的模块
  // 对象（origin 名保留绑定名）；多来源返回空（歧义）
  const edges = [
    { from: 'barrel.js', to: 'impl.js', kind: 'export-from', line: 1, namespace: 'ns' },
  ]
  const maps = buildReexportMaps(edges, [])
  assert.deepEqual(resolveReexportOrigins('barrel.js', 'ns', maps, new Map()), [
    { path: 'impl.js', name: 'ns' },
  ], '命名空间再导出解析到 impl.js')
  const edges2 = [
    { from: 'barrel.js', to: 'impl-a.js', kind: 'export-from', line: 1, namespace: 'ns' },
    { from: 'barrel.js', to: 'impl-b.js', kind: 'export-from', line: 2, namespace: 'ns' },
  ]
  const maps2 = buildReexportMaps(edges2, [])
  assert.deepEqual(resolveReexportOrigins('barrel.js', 'ns', maps2, new Map()), [],
    '多来源命名空间再导出判歧义')
})

test('buildCallEdges：export * as ns 再导出的 ns.fn() 归因到真实模块（v83）', () => {
  // barrel.js `export * as ns from './impl.js'`：barrel 以 ns 名导出 impl
  // 的模块对象；consumer 的具名导入 ns 经再导出表解析到 impl.js——
  // ns.fn() 归因到 impl.js 的模块级函数（此前绑定止步 barrel，无同名
  // 定义则未解析）
  const files = [
    { path: 'impl.js', lang: 'javascript',
      symbols: [{ name: 'fn', kind: 'function', line: 1, endLine: 2 }], callSites: [] },
    { path: 'barrel.js', lang: 'javascript', symbols: [], callSites: [] },
    {
      path: 'consumer.js', lang: 'javascript',
      symbols: [{ name: 'go', kind: 'function', line: 5, endLine: 8 }],
      callSites: [{ name: 'fn', line: 6, owner: 'go', receiver: 'ns' }],
    },
  ]
  const edges = [
    { from: 'barrel.js', to: 'impl.js', kind: 'export-from', line: 1, namespace: 'ns' },
    { from: 'consumer.js', to: 'barrel.js', kind: 'import', line: 1, symbols: ['ns'] },
  ]
  const { calls, unresolved, ambiguous } = buildCallEdges(files, edges)
  assert.deepEqual(calls, [
    { from: 'consumer.js', fromSymbol: 'go', line: 6, to: 'impl.js', toSymbol: 'fn' },
  ], 'ns.fn() 经命名空间再导出归因到 impl.fn')
  assert.equal(unresolved, 0)
  assert.equal(ambiguous, 0)
})

test('buildCallEdges：命名空间再导出多来源时保守不猜（v83 回归保险）', () => {
  // barrel 两处 `export * as ns from` 不同模块：ns 的绑定歧义——
  // 不解析，保持未解析（与多来源具名再导出同口径）
  const files = [
    { path: 'impl-a.js', lang: 'javascript',
      symbols: [{ name: 'fn', kind: 'function', line: 1, endLine: 2 }], callSites: [] },
    { path: 'impl-b.js', lang: 'javascript',
      symbols: [{ name: 'fn', kind: 'function', line: 1, endLine: 2 }], callSites: [] },
    { path: 'barrel.js', lang: 'javascript', symbols: [], callSites: [] },
    {
      path: 'consumer.js', lang: 'javascript',
      symbols: [{ name: 'go', kind: 'function', line: 5, endLine: 8 }],
      callSites: [{ name: 'fn', line: 6, owner: 'go', receiver: 'ns' }],
    },
  ]
  const edges = [
    { from: 'barrel.js', to: 'impl-a.js', kind: 'export-from', line: 1, namespace: 'ns' },
    { from: 'barrel.js', to: 'impl-b.js', kind: 'export-from', line: 2, namespace: 'ns' },
    { from: 'consumer.js', to: 'barrel.js', kind: 'import', line: 1, symbols: ['ns'] },
  ]
  const { calls, unresolved, ambiguous } = buildCallEdges(files, edges)
  assert.deepEqual(calls, [], '多来源命名空间再导出不建边')
  assert.equal(unresolved, 0)
  assert.equal(ambiguous, 1, '两个同名候选、绑定止步 barrel——歧义而非猜测')
})

test('端到端：export * as ns 再导出的命名空间调用归因（v83）', async () => {
  // 真实管线：barrel `export * as ns from './impl.js'` → consumer
  // `import { ns } from './barrel.js'` → ns.fn() 归因到 impl.fn
  const dir = makeProject({
    'impl.js': 'export function fn() {\n  return 1\n}\n',
    'barrel.js': "export * as ns from './impl.js'\n",
    'consumer.js': [
      "import { ns } from './barrel.js'",
      '',
      'export function go() {',
      '  return ns.fn()',
      '}',
    ].join('\n'),
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.deepEqual(doc.calls.filter(c => c.from === 'consumer.js'), [
    { from: 'consumer.js', fromSymbol: 'go', line: 4, to: 'impl.js', toSymbol: 'fn' },
  ], 'ns.fn() 经命名空间再导出归因到 impl.fn')
  assert.equal(doc.stats.callsUnresolved, 0)
})

test('extractReceiverOrigins：模块级类属性绑定记来源（v84）', () => {
  // `ExecutorAgent._execute_docker = execute_docker`（模块底部类属性
  // 运行期绑定）：owner 记为被赋值的类名，self._execute_docker(...) 的
  // 类层来源查询命中；staticmethod 包装解包取参数本体
  const code = [
    'class ExecutorAgent:',
    '    def run(self):',
    '        return self._execute_docker("x")',
    '',
    'def execute_docker(code):',
    '    return code',
    '',
    'ExecutorAgent._execute_docker = execute_docker',
    'ExecutorAgent._wrapped = staticmethod(execute_docker)',
  ].join('\n')
  const origins = extractReceiverOrigins(code.split('\n'), extractSymbols(code, 'python'), 'python',
    new Set(['_execute_docker', '_wrapped']))
  const byName = new Map(origins.map(o => [o.name, o]))
  assert.equal(byName.get('_execute_docker')?.owner, 'ExecutorAgent', '类属性绑定归属被赋值的类')
  assert.equal(byName.get('_execute_docker')?.producer, 'execute_docker')
  assert.equal(byName.get('_execute_docker')?.ref, true, '纯引用带 ref')
  assert.equal(byName.get('_wrapped')?.producer, 'execute_docker', 'staticmethod 包装解包取参数本体')
  assert.equal(byName.get('_wrapped')?.ref, true)
})

test('buildCallEdges：类属性绑定的 self.attr(...) 归因到跨文件函数（v84）', () => {
  // `ExecutorAgent._execute_docker = execute_docker`（execute_docker 经
  // 导入绑定唯一解析到 impl.py）后的 self._execute_docker(...) 归因到
  // impl.py 的模块级函数
  const files = [
    { path: 'impl.py', lang: 'python',
      symbols: [{ name: 'execute_docker', kind: 'function', line: 1, endLine: 2, exported: true }], callSites: [] },
    {
      path: 'agent.py', lang: 'python',
      symbols: [
        { name: 'ExecutorAgent', kind: 'class', line: 1, endLine: 8 },
        { name: 'run', kind: 'method', parent: 'ExecutorAgent', line: 5, endLine: 7 },
      ],
      receiverOrigins: [
        { name: '_execute_docker', producer: 'execute_docker', line: 10, owner: 'ExecutorAgent', ref: true },
      ],
      callSites: [
        { name: '_execute_docker', line: 6, owner: 'run', ownerParent: 'ExecutorAgent', receiver: 'self' },
      ],
    },
  ]
  const edges = [{ from: 'agent.py', to: 'impl.py', kind: 'mod', symbols: ['execute_docker'] }]
  const { calls, unresolved, ambiguous } = buildCallEdges(files, edges)
  assert.deepEqual(calls, [
    { from: 'agent.py', fromSymbol: 'run', line: 6, to: 'impl.py', toSymbol: 'execute_docker' },
  ], 'self._execute_docker(...) 归因到 impl.execute_docker')
  assert.equal(unresolved, 0)
  assert.equal(ambiguous, 0)
})

test('buildCallEdges：staticmethod 包装的目标在文件内不可见时保守不猜（v84）', () => {
  // `X.attr = staticmethod(fn)` 解包后 fn 无本文件定义/导入绑定——
  // 不跨文件猜（与裸标识符引用同口径）
  const files = [
    {
      path: 'agent.py', lang: 'python',
      symbols: [
        { name: 'W', kind: 'class', line: 1, endLine: 8 },
        { name: 'run', kind: 'method', parent: 'W', line: 5, endLine: 7 },
      ],
      receiverOrigins: [
        { name: '_wrapped', producer: 'fn', line: 10, owner: 'W', ref: true },
      ],
      callSites: [
        { name: '_wrapped', line: 6, owner: 'run', ownerParent: 'W', receiver: 'self' },
      ],
    },
    { path: 'impl.py', lang: 'python',
      symbols: [{ name: 'fn', kind: 'function', line: 1, endLine: 2 }], callSites: [] },
  ]
  const { calls, unresolved } = buildCallEdges(files)
  assert.equal(calls.length, 0, '不可见的包装目标不建边')
  assert.equal(unresolved, 1)
})

test('extractReceiverOrigins：带类型注解的 self 属性赋值记来源（v84）', () => {
  // `self._clock: Callable = clock or time.perf_counter`：注解形态此前
  // 不匹配属性赋值正则（冒号隔断），rhs 含条件时保守不记——注解本身
  // 不阻断纯引用登记
  const code = [
    'class StageTimer:',
    '    def __init__(self, clock):',
    '        self._clock: Callable = clock',
    '',
    '    def start(self):',
    '        return self._clock()',
  ].join('\n')
  const origins = extractReceiverOrigins(code.split('\n'), extractSymbols(code, 'python'), 'python',
    new Set(['_clock']))
  const origin = origins.find(o => o.name === '_clock')
  assert.equal(origin?.owner, 'StageTimer', '注解属性赋值归属所属类')
  assert.equal(origin?.producer, 'clock')
  assert.equal(origin?.ref, true, '纯引用带 ref')
})

test('端到端：类属性运行期绑定的 self.attr(...) 归因（v84）', async () => {
  // 真实管线（executor.py 形态）：agent.py 底部
  // `ExecutorAgent._execute_docker = execute_docker`，execute_docker 经
  // `from modes import execute_docker` 绑定唯一解析到 impl.py——
  // self._execute_docker(...) 归因到 impl.execute_docker
  const dir = makeProject({
    'impl.py': 'def execute_docker(code):\n    return code\n',
    'modes.py': 'from impl import execute_docker\n',
    'agent.py': [
      'from modes import execute_docker',
      '',
      'class ExecutorAgent:',
      '    def run(self, code):',
      '        return self._execute_docker(code)',
      '',
      'ExecutorAgent._execute_docker = execute_docker',
    ].join('\n'),
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.deepEqual(doc.calls.filter(c => c.from === 'agent.py'), [
    { from: 'agent.py', fromSymbol: 'run', line: 5, to: 'impl.py', toSymbol: 'execute_docker' },
  ], 'self._execute_docker(...) 归因到 impl.execute_docker')
  assert.equal(doc.stats.callsUnresolved, 0)
})

test('buildCallEdges：类名 receiver 的跨文件类属性归因（v85）', () => {
  // `ExecutorAgent._extract_x = staticmethod(fn)`（executor.py 底部，
  // v84 登记类属性来源）后的 `ExecutorAgent._extract_x(...)`（tests/
  // test_executor.py 调用）：按调用方对 receiver 的导入绑定定位声明文件，
  // 跨文件查类属性记录，fn 经声明文件的导入绑定归因到 impl.py
  const files = [
    { path: 'impl.py', lang: 'python',
      symbols: [{ name: 'fn', kind: 'function', line: 1, endLine: 2, exported: true }], callSites: [] },
    {
      path: 'agent.py', lang: 'python',
      symbols: [{ name: 'ExecutorAgent', kind: 'class', line: 1, endLine: 4 }],
      receiverOrigins: [
        { name: '_extract_x', producer: 'fn', line: 6, owner: 'ExecutorAgent', ref: true },
      ],
    },
    {
      path: 'tests/test_agent.py', lang: 'python',
      symbols: [{ name: 'test_x', kind: 'function', line: 1, endLine: 5 }],
      callSites: [{ name: '_extract_x', line: 3, owner: 'test_x', receiver: 'ExecutorAgent' }],
    },
  ]
  const edges = [
    { from: 'agent.py', to: 'impl.py', kind: 'mod', symbols: ['fn'] },
    { from: 'tests/test_agent.py', to: 'agent.py', kind: 'import', symbols: ['ExecutorAgent'] },
  ]
  const { calls, unresolved, ambiguous } = buildCallEdges(files, edges)
  assert.deepEqual(calls, [
    { from: 'tests/test_agent.py', fromSymbol: 'test_x', line: 3, to: 'impl.py', toSymbol: 'fn' },
  ], '类名 receiver 的类属性归因到 impl.fn')
  assert.equal(unresolved, 0)
  assert.equal(ambiguous, 0)
})

test('buildCallEdges：类声明多文件时保守不猜（v85 回归保险）', () => {
  // receiver 的导入绑定多来源（类在多个文件声明）：不给跨文件证据
  const files = [
    { path: 'impl.py', lang: 'python',
      symbols: [{ name: 'fn', kind: 'function', line: 1, endLine: 2 }], callSites: [] },
    { path: 'agent-a.py', lang: 'python',
      symbols: [{ name: 'W', kind: 'class', line: 1 }],
      receiverOrigins: [{ name: '_x', producer: 'fn', line: 3, owner: 'W', ref: true }] },
    { path: 'agent-b.py', lang: 'python',
      symbols: [{ name: 'W', kind: 'class', line: 1 }] },
    {
      path: 'tests/t.py', lang: 'python',
      symbols: [{ name: 'test_x', kind: 'function', line: 1, endLine: 5 }],
      callSites: [{ name: '_x', line: 3, owner: 'test_x', receiver: 'W' }],
    },
  ]
  const edges = [
    { from: 'tests/t.py', to: 'agent-a.py', kind: 'import', symbols: ['W'] },
    { from: 'tests/t.py', to: 'agent-b.py', kind: 'import', symbols: ['W'] },
    { from: 'agent-a.py', to: 'impl.py', kind: 'mod', symbols: ['fn'] },
  ]
  const { calls, unresolved } = buildCallEdges(files, edges)
  assert.equal(calls.length, 0, '多文件类声明不跨文件猜')
  assert.equal(unresolved, 1)
})

test('buildCallEdges：类名 receiver 的构造调用不受引用归因影响（v85）', () => {
  // `W(...)` 构造调用：类属性记录按属性名登记（_x），W 本身无记录——
  // 回落构造归因（唯一类符号），不误判
  const files = [
    { path: 'impl.py', lang: 'python',
      symbols: [{ name: 'fn', kind: 'function', line: 1, endLine: 2 }], callSites: [] },
    {
      path: 'agent.py', lang: 'python',
      symbols: [{ name: 'W', kind: 'class', line: 1 }],
      receiverOrigins: [{ name: '_x', producer: 'fn', line: 3, owner: 'W', ref: true }],
    },
    {
      path: 'tests/t.py', lang: 'python',
      symbols: [{ name: 'test_x', kind: 'function', line: 1, endLine: 5 }],
      callSites: [{ name: 'W', line: 3, owner: 'test_x', receiver: 'W' }],
    },
  ]
  const edges = [
    { from: 'agent.py', to: 'impl.py', kind: 'mod', symbols: ['fn'] },
    { from: 'tests/t.py', to: 'agent.py', kind: 'import', symbols: ['W'] },
  ]
  const { calls, unresolved } = buildCallEdges(files, edges)
  assert.deepEqual(calls, [
    { from: 'tests/t.py', fromSymbol: 'test_x', line: 3, to: 'agent.py', toSymbol: 'W' },
  ], 'W(...) 构造归因到类符号')
  assert.equal(unresolved, 0)
})

test('端到端：类属性静态方法的跨文件调用归因（v85）', async () => {
  // 真实管线（executor.py 形态）：agent.py 底部
  // `ExecutorAgent._extract_x = staticmethod(fn)`，fn 经 agent.py 的
  // 导入绑定解析到 impl.py——tests/test_agent.py 的
  // `ExecutorAgent._extract_x(...)` 归因到 impl.fn
  const dir = makeProject({
    'impl.py': 'def fn():\n    return 1\n',
    'agent.py': [
      'from impl import fn',
      '',
      'class ExecutorAgent:',
      '    pass',
      '',
      'ExecutorAgent._extract_x = staticmethod(fn)',
    ].join('\n'),
    'tests/test_agent.py': [
      'from agent import ExecutorAgent',
      '',
      'def test_x():',
      '    return ExecutorAgent._extract_x()',
    ].join('\n'),
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.deepEqual(doc.calls.filter(c => c.from === 'tests/test_agent.py'), [
    { from: 'tests/test_agent.py', fromSymbol: 'test_x', line: 4, to: 'impl.py', toSymbol: 'fn' },
  ], 'ExecutorAgent._extract_x(...) 归因到 impl.fn')
  assert.equal(doc.stats.callsUnresolved, 0)
})

test('extractReceiverOrigins：重名嵌套函数的闭包搬运（兄弟绑定一致，v86）', () => {
  // 各测试方法里各自定义同名嵌套函数 _patched_init，内部调用
  // orig_init(...)——闭包搬运此前要求作用域名唯一，重名被整体跳过；
  // 现在兄弟实例的生产者链一致才搬运
  const code = [
    'class TestCase:',
    '    def test_a(self):',
    '        orig = Target.__init__',
    '        def _patched(self_inner, *args):',
    '            return orig(self_inner, *args)',
    '        return _patched',
    '',
    '    def test_b(self):',
    '        orig = Target.__init__',
    '        def _patched(self_inner, *args):',
    '            return orig(self_inner, *args)',
    '        return _patched',
  ].join('\n')
  const origins = extractReceiverOrigins(code.split('\n'), extractSymbols(code, 'python'), 'python',
    new Set(['orig']), new Map([['_patched', new Set(['orig'])]]))
  const closure = origins.filter(o => o.owner === '_patched')
  assert.equal(closure.length, 2, '两个重名实例各搬运一条闭包来源')
  assert.ok(closure.every(o => o.producer === 'Target.__init__' && o.ref === true))
})

test('extractReceiverOrigins：重名嵌套函数兄弟绑定不同时保守不搬（v86）', () => {
  // 兄弟实例绑定的生产者链不同：合并记录会错误归因——保守跳过
  const code = [
    'class TestCase:',
    '    def test_a(self):',
    '        orig = Target.__init__',
    '        def _patched(self_inner, *args):',
    '            return orig(self_inner, *args)',
    '',
    '    def test_b(self):',
    '        orig = Other.fn',
    '        def _patched(self_inner, *args):',
    '            return orig(self_inner, *args)',
  ].join('\n')
  const origins = extractReceiverOrigins(code.split('\n'), extractSymbols(code, 'python'), 'python',
    new Set(['orig']), new Map([['_patched', new Set(['orig'])]]))
  assert.equal(origins.filter(o => o.owner === '_patched').length, 0, '兄弟绑定不同不搬运')
})

test('buildCallEdges：重名闭包搬运的 bare 调用归因（v86）', () => {
  // 真实归因链：_patched_init 内的 orig_init(...)（bare）按闭包搬运的
  // 纯引用来源归因到 Target.__init__ 方法
  const files = [
    {
      path: 'tests/t.py', lang: 'python',
      symbols: [
        { name: 'TestCase', kind: 'class', line: 1, endLine: 16 },
        { name: 'test_a', kind: 'method', parent: 'TestCase', line: 2, endLine: 7 },
        { name: 'test_b', kind: 'method', parent: 'TestCase', line: 9, endLine: 14 },
        { name: '_patched', kind: 'method', parent: 'TestCase', line: 4, endLine: 6 },
        { name: '_patched', kind: 'method', parent: 'TestCase', line: 11, endLine: 13 },
        { name: 'go', kind: 'function', line: 18, endLine: 20 },
      ],
      receiverOrigins: [
        { name: 'orig', producer: 'Target.__init__', line: 3, owner: 'test_a', ref: true },
        { name: 'orig', producer: 'Target.__init__', line: 10, owner: 'test_b', ref: true },
        { name: 'orig', producer: 'Target.__init__', line: 4, owner: '_patched', ref: true },
        { name: 'orig', producer: 'Target.__init__', line: 11, owner: '_patched', ref: true },
      ],
      callSites: [
        { name: 'orig', line: 5, owner: '_patched', ownerParent: 'TestCase', receiver: '' },
        { name: 'orig', line: 12, owner: '_patched', ownerParent: 'TestCase', receiver: '' },
      ],
    },
    {
      path: 'target.py', lang: 'python',
      symbols: [
        { name: 'Target', kind: 'class', line: 1, endLine: 4 },
        { name: '__init__', kind: 'method', parent: 'Target', line: 2, endLine: 3 },
      ],
    },
  ]
  const { calls, unresolved, ambiguous } = buildCallEdges(files)
  assert.equal(calls.length, 2, '两个重名闭包站点都归因')
  assert.ok(calls.every(c => c.to === 'target.py' && c.toSymbol === '__init__'))
  assert.equal(unresolved, 0)
  assert.equal(ambiguous, 0)
})

test('referenceTargetCandidates：mod.Class.method 三段链归因（v87）', () => {
  // `import executor as exec_mod` 后的 `exec_mod.ExecutorAgent.execute`
  // （纯引用三段链）：链根经唯一导入绑定解析到 executor.py，中段是
  // 该文件声明的类——归因该类在绑定文件中的同名方法
  const files = [
    {
      path: 'executor.py', lang: 'python',
      symbols: [
        { name: 'ExecutorAgent', kind: 'class', line: 1, endLine: 4 },
        { name: 'execute', kind: 'method', parent: 'ExecutorAgent', line: 2, endLine: 3 },
      ],
    },
    {
      path: 'run.py', lang: 'python',
      symbols: [{ name: 'go', kind: 'function', line: 10, endLine: 12 }],
      receiverOrigins: [
        { name: 'original_execute', producer: 'exec_mod.ExecutorAgent.execute', line: 5, owner: 'go', ref: true },
      ],
      callSites: [{ name: 'original_execute', line: 11, owner: 'go', receiver: '' }],
    },
  ]
  const edges = [
    { from: 'run.py', to: 'executor.py', kind: 'mod', symbols: ['exec_mod'] },
  ]
  const { calls, unresolved, ambiguous } = buildCallEdges(files, edges)
  assert.deepEqual(calls, [
    { from: 'run.py', fromSymbol: 'go', line: 11, to: 'executor.py', toSymbol: 'execute' },
  ], 'original_execute(...) 归因到 executor.py 的 ExecutorAgent.execute')
  assert.equal(unresolved, 0)
  assert.equal(ambiguous, 0)
})

test('referenceTargetCandidates：三类段链保守边界（v87 回归保险）', () => {
  // ① 绑定多来源（mod 解析多文件）：不归因；② 类不在绑定文件（包代表
  // 文件与定义文件分离）：不归因；③ 无同名方法：不归因
  const files = [
    { path: 'executor.py', lang: 'python',
      symbols: [{ name: 'ExecutorAgent', kind: 'class', line: 1 }] },
    { path: 'other.py', lang: 'python',
      symbols: [{ name: 'ExecutorAgent', kind: 'class', line: 1 }] },
    {
      path: 'run.py', lang: 'python',
      symbols: [{ name: 'go', kind: 'function', line: 10, endLine: 12 }],
      receiverOrigins: [
        { name: 'x', producer: 'mod.ExecutorAgent.execute', line: 5, owner: 'go', ref: true },
        { name: 'y', producer: 'mod.Widget.run', line: 6, owner: 'go', ref: true },
        { name: 'z', producer: 'mod.ExecutorAgent.missing', line: 7, owner: 'go', ref: true },
      ],
      callSites: [
        { name: 'x', line: 11, owner: 'go', receiver: '' },
        { name: 'y', line: 12, owner: 'go', receiver: '' },
        { name: 'z', line: 13, owner: 'go', receiver: '' },
      ],
    },
  ]
  const edges = [
    { from: 'run.py', to: 'executor.py', kind: 'mod', symbols: ['mod'] },
    { from: 'run.py', to: 'other.py', kind: 'mod', symbols: ['mod'] },
  ]
  const { calls, unresolved } = buildCallEdges(files, edges)
  assert.equal(calls.length, 0, '多来源绑定/类不在绑定文件/无同名方法均不建边')
  assert.equal(unresolved, 3)
})

test('端到端：exec_mod.ExecutorAgent.execute 的三段链归因（v87）', async () => {
  // 真实管线（run_b8_injection.py 形态）：
  // `import src.agents.executor as exec_mod` →
  // `original_execute = exec_mod.ExecutorAgent.execute`（同作用域纯引用）→
  // `original_execute(agent_self, ...)` 归因到 executor.py 的 execute 方法
  const dir = makeProject({
    'executor.py': [
      'class ExecutorAgent:',
      '    def execute(self, code):',
      '        return code',
    ].join('\n'),
    'run.py': [
      'import executor as exec_mod',
      '',
      'def install():',
      '    original_execute = exec_mod.ExecutorAgent.execute',
      '    return original_execute(agent_self=None, code="x")',
    ].join('\n'),
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.deepEqual(doc.calls.filter(c => c.from === 'run.py' && c.toSymbol === 'execute'), [
    { from: 'run.py', fromSymbol: 'install', line: 5, to: 'executor.py', toSymbol: 'execute' },
  ], 'original_execute(...) 归因到 executor.py 的 ExecutorAgent.execute')
  assert.equal(doc.stats.callsUnresolved, 0)
})

test('buildCallEdges：构造结果 receiver 的类型推断归因（v88）', () => {
  // `analyzer = GapFillAnalyzer(...)`（producer 是仓库类名）后的
  // analyzer.parse_response(...)：收窄到 GapFillAnalyzer 的同名方法
  const files = [
    {
      path: 'analyzer.py', lang: 'python',
      symbols: [
        { name: 'GapFillAnalyzer', kind: 'class', line: 1, endLine: 4 },
        { name: 'parse_response', kind: 'method', parent: 'GapFillAnalyzer', line: 2, endLine: 3 },
        { name: 'parse_response', kind: 'function', line: 10, endLine: 11 }, // 同名巧合
      ],
    },
    {
      path: 'tests/t.py', lang: 'python',
      symbols: [{ name: 'test_x', kind: 'function', line: 1, endLine: 5 }],
      receiverOrigins: [
        { name: 'analyzer', producer: 'GapFillAnalyzer', line: 2, owner: 'test_x' },
      ],
      callSites: [{ name: 'parse_response', line: 3, owner: 'test_x', receiver: 'analyzer' }],
    },
  ]
  const { calls, unresolved, ambiguous } = buildCallEdges(files)
  assert.deepEqual(calls, [
    { from: 'tests/t.py', fromSymbol: 'test_x', line: 3, to: 'analyzer.py', toSymbol: 'parse_response' },
  ], 'analyzer.parse_response(...) 归因到 GapFillAnalyzer 的方法')
  assert.equal(unresolved, 0)
  assert.equal(ambiguous, 0)
})

test('buildCallEdges：producer 非仓库类名时不推断（v88 回归保险）', () => {
  // `x = re.compile(...)`（外部 producer）的 x.group(...)：producer 不是
  // 仓库类名——不推断 receiverType，保持原口径（外部判定或歧义）
  const files = [
    {
      path: 'tests/t.py', lang: 'python',
      symbols: [{ name: 'test_x', kind: 'function', line: 1, endLine: 5 }],
      receiverOrigins: [
        { name: 'pattern', producer: 're.compile', line: 2, owner: 'test_x' },
      ],
      callSites: [{ name: 'group', line: 3, owner: 'test_x', receiver: 'pattern' }],
    },
  ]
  const { calls, external } = buildCallEdges(files)
  assert.equal(calls.length, 0, '外部 producer 不推断类型')
  assert.equal(external, 1, 're.compile 的 group 计外部')
})

test('buildCallEdges：推断 receiverType 收窄到最具体类（v88）', () => {
  // `analyzer = Sub(...)`（producer 是 Sub）后的 analyzer.parse_response(...)：
  // receiverType=Sub 收窄到 Sub 的同名方法（继承链上最近的具体类）
  const files = [
    {
      path: 'analyzer.py', lang: 'python',
      symbols: [
        { name: 'Base', kind: 'class', line: 1, endLine: 2 },
        { name: 'parse_response', kind: 'method', parent: 'Base', line: 2, endLine: 3 },
        { name: 'Sub', kind: 'class', line: 5, endLine: 8 },
        { name: 'parse_response', kind: 'method', parent: 'Sub', line: 6, endLine: 7 },
      ],
      classInheritance: [{ name: 'Sub', base: 'Base' }],
    },
    {
      path: 'tests/t.py', lang: 'python',
      symbols: [{ name: 'test_x', kind: 'function', line: 1, endLine: 5 }],
      receiverOrigins: [
        { name: 'analyzer', producer: 'Sub', line: 2, owner: 'test_x' },
      ],
      callSites: [{ name: 'parse_response', line: 3, owner: 'test_x', receiver: 'analyzer' }],
    },
  ]
  const { calls, unresolved, ambiguous } = buildCallEdges(files)
  assert.deepEqual(calls, [
    { from: 'tests/t.py', fromSymbol: 'test_x', line: 3, to: 'analyzer.py', toSymbol: 'parse_response' },
  ], '收窄到 Sub 的同名方法（继承链最近的具体类）')
  assert.equal(unresolved, 0)
  assert.equal(ambiguous, 0)
})

test('端到端：构造结果 receiver 的类型推断归因（v88）', async () => {
  // 真实管线（test_gap_fill.py 形态）：
  // `analyzer = GapFillAnalyzer(language="zh")` 后的
  // `analyzer.parse_response(...)` 归因到 analyzer.py 的同名方法
  const dir = makeProject({
    'analyzer.py': [
      'class GapFillAnalyzer:',
      '    def parse_response(self, text):',
      '        return text',
    ].join('\n'),
    'tests/t.py': [
      'from analyzer import GapFillAnalyzer',
      '',
      'def test_x():',
      '    analyzer = GapFillAnalyzer(language="zh")',
      '    return analyzer.parse_response("x")',
    ].join('\n'),
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.deepEqual(doc.calls.filter(c => c.toSymbol === 'parse_response'), [
    { from: 'tests/t.py', fromSymbol: 'test_x', line: 5, to: 'analyzer.py', toSymbol: 'parse_response' },
  ], 'analyzer.parse_response(...) 归因到 GapFillAnalyzer 的方法')
  assert.equal(doc.stats.callsAmbiguous, 0)
})

test('buildCallEdges：跨文件模块顶层别名解析（v90）', () => {
  // `_m1_metrics.py` 的 `_suite_has_effective_pass = suite_has_effective_pass`
  // （模块顶层别名赋值）+ 调用方 `from m1 import _suite_has_effective_pass`：
  // bare 调用归因到真实定义（pytest_output.py）——此前绑定止步 m1.py
  const files = [
    { path: 'pytest_output.py', lang: 'python',
      symbols: [{ name: 'suite_has_effective_pass', kind: 'function', line: 1, endLine: 2 }], callSites: [] },
    { path: 'm1.py', lang: 'python',
      symbols: [{ name: 'use', kind: 'function', line: 10, endLine: 12 }],
      receiverOrigins: [
        { name: '_suite_has_effective_pass', producer: 'suite_has_effective_pass', line: 5, owner: '', ref: true },
      ],
      callSites: [{ name: '_suite_has_effective_pass', line: 6, owner: 'use', receiver: '' }] },
    { path: 'caller.py', lang: 'python',
      symbols: [{ name: 'go', kind: 'function', line: 20, endLine: 22 }],
      callSites: [{ name: '_suite_has_effective_pass', line: 21, owner: 'go', receiver: '' }] },
  ]
  const edges = [
    { from: 'm1.py', to: 'pytest_output.py', kind: 'import', line: 1, symbols: ['suite_has_effective_pass'] },
    { from: 'caller.py', to: 'm1.py', kind: 'import', line: 1, symbols: ['_suite_has_effective_pass'] },
  ]
  const { calls, unresolved, ambiguous } = buildCallEdges(files, edges)
  assert.deepEqual(calls, [
    { from: 'caller.py', fromSymbol: 'go', line: 21, to: 'pytest_output.py', toSymbol: 'suite_has_effective_pass' },
    { from: 'm1.py', fromSymbol: 'use', line: 6, to: 'pytest_output.py', toSymbol: 'suite_has_effective_pass' },
  ], '别名链归因到真实定义（m1 内部与调用方都归因）')
  assert.equal(unresolved, 0)
  assert.equal(ambiguous, 0)
})

test('buildCallEdges：别名循环链深度上限终止（v90 回归保险）', () => {
  // a.py `x = y`（模块顶层 origin）与 b.py `y = x` 互相别名 +
  // a.py imports x from b.py / b.py imports y from a.py——循环链，
  // 深度上限内终止、无定义可归因（保守未解析）
  const files = [
    { path: 'a.py', lang: 'python',
      symbols: [{ name: 'go', kind: 'function', line: 20, endLine: 22 }],
      receiverOrigins: [
        { name: 'x', producer: 'y', line: 2, owner: '', ref: true },
      ],
      callSites: [{ name: 'x', line: 21, owner: 'go', receiver: '' }] },
    { path: 'b.py', lang: 'python',
      receiverOrigins: [
        { name: 'y', producer: 'x', line: 2, owner: '', ref: true },
      ] },
  ]
  const edges = [
    { from: 'a.py', to: 'b.py', kind: 'import', line: 1, symbols: ['x'] },
    { from: 'b.py', to: 'a.py', kind: 'import', line: 1, symbols: ['y'] },
  ]
  const { calls, unresolved } = buildCallEdges(files, edges)
  assert.equal(calls.length, 0, '循环别名链无定义可归因')
  assert.equal(unresolved, 1)
})

test('extractReceiverOrigins：互相包含的作用域区间不无限振荡（v91）', () => {
  // 对象字面量方法（writeText/readText 互含行号区间）：父链上溯此前
  // 在互相包含的区间间无限振荡（v86 重写丢失防环防御）——visited
  // 集合保证终止
  const code = [
    'const fsOk = {',
    '  writeText: async () => {},',
    '  readText: async () => {',
    '    return assert.equal(1, 1)',
    '  },',
    '}',
  ].join('\n')
  const origins = extractReceiverOrigins(code.split('\n'), extractSymbols(code, 'javascript'), 'javascript',
    new Set(['assert']), new Map([['readText', new Set(['assert'])]]))
  // 振荡修复后正常返回（本例无外层绑定——来源不可解析，不搬运）
  assert.ok(Array.isArray(origins))
})

test('extractReceiverOrigins：重名闭包搬运与单实例口径一致（v91 重构保险）', () => {
  // v91 把重名实例处理抽为 emitClosureForSameName——单实例路径不变
  const code = [
    'def outer():',
    '    start = Target.run',
    '    def inner():',
    '        return start()',
    '    return inner',
  ].join('\n')
  const origins = extractReceiverOrigins(code.split('\n'), extractSymbols(code, 'python'), 'python',
    new Set(['start']), new Map([['inner', new Set(['start'])]]))
  const closure = origins.filter(o => o.owner === 'inner')
  assert.equal(closure.length, 1, '单实例闭包搬运不变')
  assert.equal(closure[0]?.producer, 'Target.run')
})

test('buildCallEdges：实例属性引用的根类型推断（v92，单类绑定）', () => {
  // `analyzer = LLMAnalyzerBase(...)`（构造实例）后的
  // `original_build = analyzer.build_prompt` + bare 调用：链根 analyzer
  // 经来源记录推断类型类，归因到该类的同名方法
  const files = [
    {
      path: 'analyzer.py', lang: 'python',
      symbols: [
        { name: 'LLMAnalyzerBase', kind: 'class', line: 1, endLine: 4 },
        { name: 'build_prompt', kind: 'method', parent: 'LLMAnalyzerBase', line: 2, endLine: 3 },
        { name: 'build_prompt', kind: 'function', line: 10, endLine: 11 }, // 同名巧合
      ],
    },
    {
      path: 'tests/t.py', lang: 'python',
      symbols: [
        { name: 'TestX', kind: 'class', line: 1, endLine: 12 },
        { name: 'test_x', kind: 'method', parent: 'TestX', line: 2, endLine: 11 },
        { name: '_spy', kind: 'method', parent: 'TestX', line: 8, endLine: 10 },
      ],
      receiverOrigins: [
        { name: 'analyzer', producer: 'LLMAnalyzerBase', line: 3, owner: 'test_x' },
        { name: 'original_build', producer: 'analyzer.build_prompt', line: 5, owner: 'test_x', ref: true },
        { name: 'original_build', producer: 'analyzer.build_prompt', line: 9, owner: '_spy', ref: true },
      ],
      callSites: [{ name: 'original_build', line: 10, owner: '_spy', ownerParent: 'TestX', receiver: '' }],
    },
  ]
  const { calls, unresolved, ambiguous } = buildCallEdges(files)
  assert.deepEqual(calls, [
    { from: 'tests/t.py', fromSymbol: '_spy', line: 10, to: 'analyzer.py', toSymbol: 'build_prompt' },
  ], 'original_build(...) 归因到 LLMAnalyzerBase.build_prompt（根类型推断）')
  assert.equal(unresolved, 0)
  assert.equal(ambiguous, 0)
})

test('buildCallEdges：根名多类绑定时保守不猜（v92 回归保险）', () => {
  // 不同作用域把 analyzer 绑定到不同类（LLMAnalyzerBase / Other）：
  // 跨作用域扫描推断不唯一——保守放弃
  const files = [
    {
      path: 'analyzer.py', lang: 'python',
      symbols: [
        { name: 'LLMAnalyzerBase', kind: 'class', line: 1 },
        { name: 'build_prompt', kind: 'method', parent: 'LLMAnalyzerBase', line: 2 },
        { name: 'Other', kind: 'class', line: 5 },
        { name: 'build_prompt', kind: 'method', parent: 'Other', line: 6 },
      ],
    },
    {
      path: 'tests/t.py', lang: 'python',
      symbols: [
        { name: 'TestX', kind: 'class', line: 1, endLine: 14 },
        { name: 'test_a', kind: 'method', parent: 'TestX', line: 2, endLine: 6 },
        { name: 'test_b', kind: 'method', parent: 'TestX', line: 8, endLine: 12 },
        { name: '_spy', kind: 'method', parent: 'TestX', line: 10, endLine: 12 },
      ],
      receiverOrigins: [
        { name: 'analyzer', producer: 'LLMAnalyzerBase', line: 3, owner: 'test_a' },
        { name: 'analyzer', producer: 'Other', line: 9, owner: 'test_b' },
        { name: 'original_build', producer: 'analyzer.build_prompt', line: 11, owner: '_spy', ref: true },
      ],
      callSites: [{ name: 'original_build', line: 12, owner: '_spy', ownerParent: 'TestX', receiver: '' }],
    },
  ]
  const { calls, unresolved } = buildCallEdges(files)
  assert.equal(calls.length, 0, '多类绑定保守不猜')
  assert.equal(unresolved, 1)
})

test('buildCallEdges：动态导入字面量 receiver 的模块归因（v93）', () => {
  // `tr = importlib.import_module("trace")` 后的 tr.reset(...)：
  // receiver 按模块文件的顶层定义归因（字面量在遮蔽后丢失——原始文本提取）
  const files = [
    { path: 'trace.py', lang: 'python',
      symbols: [
        { name: 'reset', kind: 'function', line: 1, endLine: 2 },
        { name: 'TraceSession', kind: 'class', line: 4 },
      ], callSites: [] },
    {
      path: 'tests/t.py', lang: 'python',
      symbols: [{ name: 'test_x', kind: 'function', line: 1, endLine: 6 }],
      receiverOrigins: [
        { name: 'tr', producer: 'trace', line: 2, owner: 'test_x' },
      ],
      callSites: [
        { name: 'reset', line: 3, owner: 'test_x', receiver: 'tr' },
        { name: 'TraceSession', line: 4, owner: 'test_x', receiver: 'tr' },
      ],
    },
  ]
  const { calls, unresolved, ambiguous } = buildCallEdges(files)
  assert.deepEqual(calls, [
    { from: 'tests/t.py', fromSymbol: 'test_x', line: 3, to: 'trace.py', toSymbol: 'reset' },
    { from: 'tests/t.py', fromSymbol: 'test_x', line: 4, to: 'trace.py', toSymbol: 'TraceSession' },
  ], 'tr.reset()/tr.TraceSession(...) 按模块归因')
  assert.equal(unresolved, 0)
  assert.equal(ambiguous, 0)
})

test('buildCallEdges：动态导入实例的引用链归因（v93）', () => {
  // `key = gen.normalize_key`（gen 是 import_module 实例）+ bare 调用：
  // 引用链两段分支按模块文件的顶层定义归因
  const files = [
    { path: 'gen.py', lang: 'python',
      symbols: [{ name: 'normalize_key', kind: 'function', line: 1, endLine: 2 }], callSites: [] },
    {
      path: 'tests/t.py', lang: 'python',
      symbols: [{ name: 'test_x', kind: 'function', line: 1, endLine: 6 }],
      receiverOrigins: [
        { name: 'gen', producer: 'gen', line: 2, owner: 'test_x' },
        { name: 'key', producer: 'gen.normalize_key', line: 3, owner: 'test_x', ref: true },
      ],
      callSites: [{ name: 'key', line: 4, owner: 'test_x', receiver: '' }],
    },
  ]
  const { calls, unresolved } = buildCallEdges(files)
  assert.deepEqual(calls, [
    { from: 'tests/t.py', fromSymbol: 'test_x', line: 4, to: 'gen.py', toSymbol: 'normalize_key' },
  ], 'key(...) 经动态导入实例归因到 gen.normalize_key')
  assert.equal(unresolved, 0)
})

test('buildCallEdges：动态导入点链不命中仓库时保守不猜（v93 回归保险）', () => {
  // import_module("external.pkg")——点链不在仓库文件映射中：不归因
  const files = [
    { path: 'tests/t.py', lang: 'python',
      symbols: [{ name: 'test_x', kind: 'function', line: 1, endLine: 5 }],
      receiverOrigins: [
        { name: 'tr', producer: 'external.pkg', line: 2, owner: 'test_x' },
      ],
      callSites: [{ name: 'fn', line: 3, owner: 'test_x', receiver: 'tr' }],
    },
  ]
  const { calls, unresolved } = buildCallEdges(files)
  assert.equal(calls.length, 0, '外部点链不归因')
  assert.equal(unresolved, 1)
})

test('buildCallEdges：形参类型注解的 receiver 收窄（v94）', () => {
  // `def check(state: AITesterState)` 的 state.xxx(...)：形参注解推断
  // receiverType，收窄到该类的同名方法
  const files = [
    {
      path: 'state.py', lang: 'python',
      symbols: [
        { name: 'AITesterState', kind: 'class', line: 1, endLine: 4 },
        { name: 'get_metrics', kind: 'method', parent: 'AITesterState', line: 2, endLine: 3 },
        { name: 'get_metrics', kind: 'function', line: 10, endLine: 11 }, // 同名巧合
      ],
    },
    {
      path: 'tests/t.py', lang: 'python',
      symbols: [
        { name: 'AITesterState', kind: 'class', line: 1 },
        { name: 'check', kind: 'function', line: 5, endLine: 7 },
        { name: 'other', kind: 'function', line: 9, endLine: 11 },
      ],
      paramTypes: new Map([['check', new Map([['state', 'AITesterState']])]]),
      callSites: [
        { name: 'get_metrics', line: 6, owner: 'check', receiver: 'state' },
      ],
    },
  ]
  const { calls, unresolved, ambiguous } = buildCallEdges(files)
  assert.deepEqual(calls, [
    { from: 'tests/t.py', fromSymbol: 'check', line: 6, to: 'state.py', toSymbol: 'get_metrics' },
  ], 'state.get_metrics(...) 按形参注解归因到 AITesterState 的方法')
  assert.equal(unresolved, 0)
  assert.equal(ambiguous, 0)
})

test('buildCallEdges：跨作用域同名形参按各自类型收窄（v94）', () => {
  // check(state: TypeA) 与 other(state: TypeB)：同名形参不同类型——
  // 按作用域隔离，各自收窄到自己的类（同名作用域合并为一组的口径不适用：
  // paramTypes 按作用域名键）
  const files = [
    {
      path: 'types.py', lang: 'python',
      symbols: [
        { name: 'TypeA', kind: 'class', line: 1 },
        { name: 'method', kind: 'method', parent: 'TypeA', line: 2 },
        { name: 'TypeB', kind: 'class', line: 5 },
        { name: 'method', kind: 'method', parent: 'TypeB', line: 6 },
      ],
    },
    {
      path: 'tests/t.py', lang: 'python',
      symbols: [
        { name: 'check', kind: 'function', line: 10, endLine: 12 },
        { name: 'other', kind: 'function', line: 14, endLine: 16 },
      ],
      paramTypes: new Map([
        ['check', new Map([['state', 'TypeA']])],
        ['other', new Map([['state', 'TypeB']])],
      ]),
      callSites: [
        { name: 'method', line: 11, owner: 'check', receiver: 'state' },
        { name: 'method', line: 15, owner: 'other', receiver: 'state' },
      ],
    },
  ]
  const { calls, unresolved, ambiguous } = buildCallEdges(files)
  assert.deepEqual(calls, [
    { from: 'tests/t.py', fromSymbol: 'check', line: 11, to: 'types.py', toSymbol: 'method' },
    { from: 'tests/t.py', fromSymbol: 'other', line: 15, to: 'types.py', toSymbol: 'method' },
  ], '各自收窄到自己的类（作用域隔离）')
  assert.equal(unresolved, 0)
  assert.equal(ambiguous, 0)
})

test('buildCallEdges：非类形参类型不收窄（v94 回归保险）', () => {
  // `def f(x: SomeExternalClass)`——类型不在仓库类表：不收窄
  const files = [
    {
      path: 'tests/t.py', lang: 'python',
      symbols: [
        { name: 'f', kind: 'function', line: 1, endLine: 3 },
        { name: 'g', kind: 'function', line: 5, endLine: 6 },
      ],
      paramTypes: new Map([['f', new Map([['x', 'ExternalBase']])]]),
      callSites: [{ name: 'method', line: 2, owner: 'f', receiver: 'x' }],
    },
  ]
  const { calls, unresolved } = buildCallEdges(files)
  assert.equal(calls.length, 0, '非仓库类形参类型不收窄')
  assert.equal(unresolved, 1)
})

test('extractCalls：多行签名的形参类型注解（v95）', () => {
  // `def f(\n    state: AITesterState,\n)` 的多行签名——形参注解在闭括号
  // 前的后续行，此前只取起始行（空参数列表）遗漏
  const code = [
    'def check(',
    '    state: AITesterState,',
    '    other: str,',
    ') -> None:',
    '    return state.get_metrics()',
  ].join('\n')
  const { paramTypes } = extractCalls(code, extractSymbols(code, 'python'), 'python')
  const types = paramTypes?.get('check')
  assert.ok(types, '多行签名的形参注解的 paramTypes 被提取')
  assert.equal(types?.get('state'), 'AITesterState', 'state → AITesterState')
})

test('buildCallEdges：多行签名的形参注解收窄（v95）', () => {
  const files = [
    {
      path: 'state.py', lang: 'python',
      symbols: [
        { name: 'AITesterState', kind: 'class', line: 1 },
        { name: 'get_metrics', kind: 'method', parent: 'AITesterState', line: 2 },
      ],
    },
    {
      path: 'tests/t.py', lang: 'python',
      symbols: [{ name: 'check', kind: 'function', line: 1, endLine: 6 }],
      paramTypes: new Map([['check', new Map([['state', 'AITesterState']])]]),
      callSites: [{ name: 'get_metrics', line: 5, owner: 'check', receiver: 'state' }],
    },
  ]
  const { calls, unresolved, ambiguous } = buildCallEdges(files)
  assert.deepEqual(calls, [
    { from: 'tests/t.py', fromSymbol: 'check', line: 5, to: 'state.py', toSymbol: 'get_metrics' },
  ], '多行签名的形参注解收窄到类方法')
  assert.equal(unresolved, 0)
  assert.equal(ambiguous, 0)
})

test('extractReceiverOrigins：多行签名的形参名提取（v95）', () => {
  // collectScopeParameters 同口径——`def f(\n    state,\n)` 的形参名
  // 进入遮蔽表（同名形参阻断外层赋值的来源判定）
  const code = [
    '_RE = re.compile("a")',
    '',
    'def scan(',
    '    _RE,',
    '    x,',
    '):',
    '    return _RE.findall("b")',
  ].join('\n')
  const origins = extractReceiverOrigins(code.split('\n'), extractSymbols(code, 'python'), 'python')
  assert.deepEqual(origins, [], '多行签名的形参 _RE 阻断模块级来源')
})

test('buildCallEdges：同根名跨作用域多类时按调用点作用域收窄（v96）', () => {
  // test_a 里 transformer = RemoveNotTransformer(...) 与 test_b 里
  // transformer = RaiseTransformer(...)：调用点在 test_a——按调用点
  // 作用域的绑定收窄到 RemoveNotTransformer（v92 的跨作用域全查会保守放弃）
  const files = [
    {
      path: 'transformers.py', lang: 'python',
      symbols: [
        { name: 'RemoveNotTransformer', kind: 'class', line: 1 },
        { name: 'transform', kind: 'method', parent: 'RemoveNotTransformer', line: 2 },
        { name: 'RaiseTransformer', kind: 'class', line: 5 },
        { name: 'transform', kind: 'method', parent: 'RaiseTransformer', line: 6 },
      ],
    },
    {
      path: 'tests/t.py', lang: 'python',
      symbols: [
        { name: 'TestX', kind: 'class', line: 1, endLine: 14 },
        { name: 'test_a', kind: 'method', parent: 'TestX', line: 2, endLine: 6 },
        { name: 'test_b', kind: 'method', parent: 'TestX', line: 8, endLine: 12 },
        { name: '_spy', kind: 'method', parent: 'TestX', line: 10, endLine: 12 },
      ],
      receiverOrigins: [
        { name: 'transformer', producer: 'RemoveNotTransformer', line: 3, owner: 'test_a' },
        { name: 'transformer', producer: 'RaiseTransformer', line: 9, owner: 'test_b' },
        { name: 'original', producer: 'transformer.transform', line: 4, owner: 'test_a', ref: true },
        { name: 'original', producer: 'transformer.transform', line: 11, owner: '_spy', ref: true },
      ],
      callSites: [
        { name: 'original', line: 5, owner: 'test_a', receiver: '' },
        { name: 'original', line: 12, owner: '_spy', receiver: '' },
      ],
    },
  ]
  const { calls, unresolved, ambiguous } = buildCallEdges(files)
  assert.deepEqual(calls, [
    { from: 'tests/t.py', fromSymbol: 'test_a', line: 5, to: 'transformers.py', toSymbol: 'transform' },
  ], 'test_a 作用域的站点按其绑定收窄到 RemoveNotTransformer（_spy 的闭包链跨作用域——诚实歧义）')
  assert.equal(unresolved, 1, '_spy 站点无候选（闭包链跨作用域）——unresolved')
  assert.equal(ambiguous, 0)
})

test('buildCallEdges：闭包链上溯的根类型推断（v97）', () => {
  // spy 模式：引用赋值在更外层函数（test_kwargs_passed_to_build_prompt），
  // 调用点在嵌套 spy 函数（_spy_build）——闭包链沿父链找到绑定作用域
  const files = [
    {
      path: 'analyzer.py', lang: 'python',
      symbols: [
        { name: 'LLMAnalyzerBase', kind: 'class', line: 1 },
        { name: 'build_prompt', kind: 'method', parent: 'LLMAnalyzerBase', line: 2 },
      ],
    },
    {
      path: 'tests/t.py', lang: 'python',
      symbols: [
        { name: 'TestX', kind: 'class', line: 1, endLine: 14 },
        { name: 'test_kwargs_passed_to_build_prompt', kind: 'method', parent: 'TestX', line: 2, endLine: 8 },
        { name: '_spy_build', kind: 'method', parent: 'TestX', line: 6, endLine: 8 },
      ],
      scopes: [
        { name: 'TestX', kind: 'class', line: 1, endLine: 14 },
        { name: 'test_kwargs_passed_to_build_prompt', kind: 'method', line: 2, endLine: 8 },
        { name: '_spy_build', kind: 'method', line: 6, endLine: 8 },
      ],
      receiverOrigins: [
        { name: 'analyzer', producer: 'LLMAnalyzerBase', line: 3, owner: 'test_kwargs_passed_to_build_prompt' },
        { name: 'original_build', producer: 'analyzer.build_prompt', line: 4, owner: 'test_kwargs_passed_to_build_prompt', ref: true },
        { name: 'original_build', producer: 'analyzer.build_prompt', line: 7, owner: '_spy_build', ref: true },
      ],
      callSites: [{ name: 'original_build', line: 7, owner: '_spy_build', ownerParent: 'test_kwargs_passed_to_build_prompt', receiver: '' }],
    },
  ]
  const { calls, unresolved, ambiguous } = buildCallEdges(files)
  assert.deepEqual(calls, [
    { from: 'tests/t.py', fromSymbol: '_spy_build', line: 7, to: 'analyzer.py', toSymbol: 'build_prompt' },
  ], '闭包链上溯到绑定作用域的根类型推断')
  assert.equal(unresolved, 0)
  assert.equal(ambiguous, 0)
})

test('buildCallEdges：receiver 路径的闭包链与全作用域回退（v98）', () => {
  // `agent._call_llm(...)`（agent 是形参、绑定在外层函数 run_task）——
  // receiver 路径此前只有 receiverOriginFor 的三层作用域查找，缺闭包链与
  // 全作用域回退（引用链路径 v97 已有）
  const files = [
    {
      path: 'base_agent.py', lang: 'python',
      symbols: [
        { name: 'BaseAgent', kind: 'class', line: 1 },
        { name: '_call_llm', kind: 'method', parent: 'BaseAgent', line: 2 },
      ],
    },
    {
      path: 'tests/t.py', lang: 'python',
      symbols: [
        { name: 'run_task', kind: 'function', line: 10, endLine: 14 },
        { name: '_generate_tests', kind: 'function', line: 4, endLine: 8 },
      ],
      scopes: [
        { name: 'run_task', kind: 'function', line: 10, endLine: 14 },
        { name: '_generate_tests', kind: 'function', line: 4, endLine: 8 },
      ],
      receiverOrigins: [
        { name: 'agent', producer: 'BaseAgent', line: 11, owner: 'run_task' },
      ],
      callSites: [{ name: '_call_llm', line: 5, owner: '_generate_tests', receiver: 'agent' }],
    },
  ]
  const { calls, unresolved, ambiguous } = buildCallEdges(files)
  assert.deepEqual(calls, [
    { from: 'tests/t.py', fromSymbol: '_generate_tests', line: 5, to: 'base_agent.py', toSymbol: '_call_llm' },
  ], 'agent._call_llm(...) 经闭包链归因到 BaseAgent._call_llm')
  assert.equal(unresolved, 0)
  assert.equal(ambiguous, 0)
})

test('buildCallEdges：继承链上溯的基类方法收窄（v99）', () => {
  // `agent._extract_python_code(...)`（agent: GeneratorAgent——继承 BaseAgent，
  // 方法声明在基类）：收窄沿 receiverType 的继承链上溯到基类方法
  const files = [
    {
      path: 'agents.py', lang: 'python',
      symbols: [
        { name: 'BaseAgent', kind: 'class', line: 1 },
        { name: '_extract_python_code', kind: 'method', parent: 'BaseAgent', line: 2 },
        { name: 'GeneratorAgent', kind: 'class', line: 5 },
        { name: '_extract_python_code', kind: 'method', parent: 'OtherClass', line: 6 }, // 同名巧合
      ],
      classInheritance: [{ name: 'GeneratorAgent', base: 'BaseAgent' }],
    },
    {
      path: 'tests/t.py', lang: 'python',
      symbols: [
        { name: 'run', kind: 'function', line: 10, endLine: 14 },
        { name: 'inner', kind: 'function', line: 4, endLine: 8 },
      ],
      scopes: [
        { name: 'run', kind: 'function', line: 10, endLine: 14 },
        { name: 'inner', kind: 'function', line: 4, endLine: 8 },
      ],
      receiverOrigins: [
        { name: 'agent', producer: 'GeneratorAgent', line: 11, owner: 'run' },
      ],
      callSites: [{ name: '_extract_python_code', line: 5, owner: 'inner', receiver: 'agent' }],
    },
  ]
  const { calls, unresolved, ambiguous } = buildCallEdges(files)
  assert.deepEqual(calls, [
    { from: 'tests/t.py', fromSymbol: 'inner', line: 5, to: 'agents.py', toSymbol: '_extract_python_code' },
  ], 'agent._extract_python_code(...) 沿继承链归因到基类 BaseAgent 的方法')
  assert.equal(unresolved, 0)
  assert.equal(ambiguous, 0)
})

test('buildCallEdges：`new ClassName(...)` 作 receiver 类型证据（v101）', () => {
  // `collector = new InferenceUsageCollector(...)` 的 producer 是
  // `new InferenceUsageCollector`——剥 new 后 chain 即类名，是有效的类型证据
  const files = [
    {
      path: 'collector.py', lang: 'python',
      symbols: [
        { name: 'InferenceUsageCollector', kind: 'class', line: 1 },
        { name: 'snapshot', kind: 'method', parent: 'InferenceUsageCollector', line: 2 },
      ],
    },
    {
      path: 'tests/t.py', lang: 'python',
      symbols: [{ name: 'test_x', kind: 'function', line: 1, endLine: 5 }],
      receiverOrigins: [
        { name: 'collector', producer: 'new InferenceUsageCollector', line: 2, owner: 'test_x' },
      ],
      callSites: [{ name: 'snapshot', line: 3, owner: 'test_x', receiver: 'collector' }],
    },
  ]
  const { calls, unresolved, ambiguous } = buildCallEdges(files)
  assert.deepEqual(calls, [
    { from: 'tests/t.py', fromSymbol: 'test_x', line: 3, to: 'collector.py', toSymbol: 'snapshot' },
  ], 'new Class(...) 的 receiver 按类收窄')
  assert.equal(unresolved, 0)
  assert.equal(ambiguous, 0)
})

test('buildImportBindings：纯模块导入 import config 的模块对象绑定（v102）', () => {
  // `import config`（Python 纯模块导入，无 as 别名、imported 为空）的本地名
  // config 绑定整个模块对象——`config.LLMConfig(...)` receiver 构造调用按
  // 模块文件的类收窄（此前无绑定登记，receiverScope 为 null 保持未解析）
  const files = [
    { path: 'config.py', lang: 'python',
      symbols: [{ name: 'LLMConfig', kind: 'class', line: 1 }] },
    {
      path: 'tests/t.py', lang: 'python',
      symbols: [{ name: 'test_x', kind: 'function', line: 1, endLine: 5 }],
      imports: [
        { specifier: 'config', line: 1, kind: 'import', relative: false, imported: [] },
      ],
      callSites: [{ name: 'LLMConfig', line: 3, owner: 'test_x', receiver: 'config' }],
    },
  ]
  const edges = [
    { from: 'tests/t.py', to: 'config.py', kind: 'import', line: 1, symbols: [], moduleLocal: 'config' },
  ]
  const { calls, unresolved, ambiguous } = buildCallEdges(files, edges)
  assert.deepEqual(calls, [
    { from: 'tests/t.py', fromSymbol: 'test_x', line: 3, to: 'config.py', toSymbol: 'LLMConfig' },
  ], 'config.LLMConfig(...) 按模块绑定归因到 config.py 的类')
  assert.equal(unresolved, 0)
  assert.equal(ambiguous, 0)
})

test('buildCallEdges：工厂返回类型的 receiver 收窄（v103）', () => {
  // `gen = _mk_generator()`（producer 是裸函数名——工厂函数）的
  // `gen.generate(...)`：查函数体 `return GeneratorAgent(...)` 的返回类收窄
  const files = [
    {
      path: 'agents.py', lang: 'python',
      symbols: [
        { name: 'GeneratorAgent', kind: 'class', line: 1 },
        { name: 'generate', kind: 'method', parent: 'GeneratorAgent', line: 2 },
      ],
    },
    {
      path: 'tests/t.py', lang: 'python',
      symbols: [
        { name: '_mk_generator', kind: 'function', line: 10, endLine: 12 },
        { name: '_build', kind: 'function', line: 14, endLine: 20 },
      ],
      scopes: [
        { name: '_mk_generator', kind: 'function', line: 10, endLine: 12 },
        { name: '_build', kind: 'function', line: 14, endLine: 20 },
      ],
      factoryReturns: new Map([['_mk_generator', 'GeneratorAgent']]),
      receiverOrigins: [
        { name: 'gen', producer: '_mk_generator', line: 11, owner: '_mk_generator' },
        { name: 'gen', producer: 'GeneratorAgent', line: 16, owner: '_build' },
        { name: 'gen', producer: '_mk_generator', line: 15, owner: '_build', ref: true },
      ],
      callSites: [
        { name: 'generate', line: 11, owner: '_mk_generator', receiver: 'gen' },
        { name: 'generate', line: 16, owner: '_build', receiver: 'gen' },
      ],
    },
  ]
  const { calls, unresolved, ambiguous } = buildCallEdges(files)
  assert.deepEqual(calls, [
    { from: 'tests/t.py', fromSymbol: '_mk_generator', line: 11, to: 'agents.py', toSymbol: 'generate' },
    { from: 'tests/t.py', fromSymbol: '_build', line: 16, to: 'agents.py', toSymbol: 'generate' },
  ], 'gen.generate(...) 按工厂返回类归因到 GeneratorAgent.generate')
  assert.equal(unresolved, 0)
  assert.equal(ambiguous, 0)
})

test('buildCallEdges：精确记录不可解析时回退全作用域（v104）', () => {
  // 站点作用域内的记录 producer 是未登记的工厂（`_real_gen`——函数体无
  // return Class(...)）——不保守放弃，回退全作用域（其他作用域记录
  // producer 是裸类名，可解析）
  const files = [
    {
      path: 'agents.py', lang: 'python',
      symbols: [
        { name: 'GeneratorAgent', kind: 'class', line: 1 },
        { name: 'generate', kind: 'method', parent: 'GeneratorAgent', line: 2 },
      ],
    },
    {
      path: 'tests/t.py', lang: 'python',
      symbols: [
        { name: 'TestX', kind: 'class', line: 1, endLine: 12 },
        { name: 'test_a', kind: 'method', parent: 'TestX', line: 2, endLine: 5 },
        { name: 'test_b', kind: 'method', parent: 'TestX', line: 7, endLine: 10 },
      ],
      scopes: [
        { name: 'TestX', kind: 'class', line: 1, endLine: 12 },
        { name: 'test_a', kind: 'method', line: 2, endLine: 5 },
        { name: 'test_b', kind: 'method', line: 7, endLine: 10 },
      ],
      receiverOrigins: [
        { name: 'gen', producer: '_real_gen', line: 3, owner: 'test_a' }, // 不可解析
        { name: 'gen', producer: 'GeneratorAgent', line: 8, owner: 'test_b' }, // 裸类名可解析
      ],
      callSites: [{ name: 'generate', line: 9, owner: 'test_b', receiver: 'gen' }],
    },
  ]
  const { calls, unresolved, ambiguous } = buildCallEdges(files)
  assert.deepEqual(calls, [
    { from: 'tests/t.py', fromSymbol: 'test_b', line: 9, to: 'agents.py', toSymbol: 'generate' },
  ], 'test_b 作用域的记录可解析——归因到 GeneratorAgent.generate')
  assert.equal(unresolved, 0)
  assert.equal(ambiguous, 0)
})

test('buildCallEdges：跨文件工厂 + 返回注解的 receiver 收窄（v105）', () => {
  // `bus = get_event_bus()`（工厂在 event_bus.py、站点在另一文件——跨文件
  // 工厂表）+ `-> EventBus` 注解（body 构造扫描够不到的单例形态）
  const files = [
    {
      path: 'event_bus.py', lang: 'python',
      symbols: [
        { name: 'EventBus', kind: 'class', line: 1 },
        { name: 'clear', kind: 'method', parent: 'EventBus', line: 2 },
        { name: 'get_event_bus', kind: 'function', line: 5, endLine: 6 },
      ],
      factoryReturns: new Map([['get_event_bus', 'EventBus']]),
    },
    {
      path: 'scripts/t.py', lang: 'python',
      symbols: [{ name: 'probe_bus', kind: 'function', line: 1, endLine: 4 }],
      scopes: [{ name: 'probe_bus', kind: 'function', line: 1, endLine: 4 }],
      receiverOrigins: [
        { name: 'bus', producer: 'get_event_bus', line: 2, owner: 'probe_bus' },
      ],
      callSites: [{ name: 'clear', line: 3, owner: 'probe_bus', receiver: 'bus' }],
    },
  ]
  const { calls, unresolved, ambiguous } = buildCallEdges(files)
  assert.deepEqual(calls, [
    { from: 'scripts/t.py', fromSymbol: 'probe_bus', line: 3, to: 'event_bus.py', toSymbol: 'clear' },
  ], '跨文件工厂的 bus.clear(...) 归因到 EventBus.clear')
  assert.equal(unresolved, 0)
  assert.equal(ambiguous, 0)
})
