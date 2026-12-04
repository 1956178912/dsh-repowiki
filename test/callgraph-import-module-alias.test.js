/**
 * `import a.b.c as alias` 模块别名的调用归因（构造调用经 receiverScope
 * 限定到别名绑定的文件——与 `from pkg import mod as alias` 的既有机制
 * 对称，此前 symbols 为空的 dotted import 边不建立绑定，alias.Foo()
 * 保持 unresolved）。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { buildCallEdges, buildImportBindings } from '../src/callgraph.js'
import { buildIndex } from '../src/indexer.js'
import * as nodefs from 'node:fs'
import * as path from 'node:path'
import * as os from 'node:os'
import { makeFakeFs } from './fake-fs.mjs'

test('buildImportBindings：import a.b as alias 为本地名建立目标文件绑定', () => {
  const edges = [
    { from: 'main.py', to: 'pkg/mod.py', kind: 'import', line: 1,
      aliases: [{ from: 'pkg.mod', to: 'pm' }] },
  ]
  const bindings = buildImportBindings(edges, [])
  assert.deepEqual([...bindings.get('main.py').get('pm').paths], ['pkg/mod.py'])
})

test('buildCallEdges：alias.Foo() 经模块别名限定到目标文件的类', () => {
  const files = [
    {
      path: 'tests/t.py', lang: 'python',
      symbols: [{ name: 'test_x', kind: 'function', line: 100, endLine: 140 }],
      callSites: [{ name: 'Result', line: 110, owner: 'test_x', receiver: 'pm' }],
    },
    { path: 'src/mod.py', lang: 'python', symbols: [{ name: 'Result', kind: 'class', line: 5 }] },
    { path: 'src/other.py', lang: 'python', symbols: [{ name: 'Result', kind: 'class', line: 9 }] },
  ]
  const edges = [
    { from: 'tests/t.py', to: 'src/mod.py', kind: 'import', line: 1, aliases: [{ from: 'src.mod', to: 'pm' }] },
  ]
  const { calls, unresolved, ambiguous } = buildCallEdges(files, edges)
  assert.deepEqual(calls, [
    { from: 'tests/t.py', fromSymbol: 'test_x', line: 110, to: 'src/mod.py', toSymbol: 'Result' },
  ], 'pm.Result() 限定到 src/mod.py 的类，other.py 的同名类不干扰')
  assert.equal(unresolved, 0)
  assert.equal(ambiguous, 0)
})

test('buildCallEdges：from-import 模块别名保持既有解析（回归保险）', () => {
  const files = [
    {
      path: 'tests/t.py', lang: 'python',
      symbols: [{ name: 'test_x', kind: 'function', line: 100, endLine: 140 }],
      callSites: [{ name: 'Result', line: 110, owner: 'test_x', receiver: 'ex' }],
    },
    { path: 'src/mod.py', lang: 'python', symbols: [{ name: 'Result', kind: 'class', line: 5 }] },
    { path: 'src/other.py', lang: 'python', symbols: [{ name: 'Result', kind: 'class', line: 9 }] },
  ]
  const edges = [
    { from: 'tests/t.py', to: 'src/mod.py', kind: 'import', line: 1,
      symbols: ['mod'], aliases: [{ from: 'mod', to: 'ex' }] },
  ]
  const { calls, unresolved } = buildCallEdges(files, edges)
  assert.deepEqual(calls, [
    { from: 'tests/t.py', fromSymbol: 'test_x', line: 110, to: 'src/mod.py', toSymbol: 'Result' },
  ], 'from src import mod as ex 同样限定')
  assert.equal(unresolved, 0)
})

test('端到端：import pkg.mod as pm 的构造调用建边', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-modalias-e2e-'))
  for (const [rel, content] of Object.entries({
    'pkg/mod.py': 'class Foo:\n    pass\n',
    'main.py': [
      'import pkg.mod as pm',
      '',
      'def go():',
      '    pm.Foo()',
      '',
    ].join('\n'),
  })) {
    const abs = path.join(dir, rel)
    nodefs.mkdirSync(path.dirname(abs), { recursive: true })
    nodefs.writeFileSync(abs, content)
  }
  const doc = await buildIndex(makeFakeFs(dir), dir)
  const main = doc.files.find(f => f.path === 'main.py')
  assert.deepEqual(main.callSites.map(s => [s.name, s.receiver]), [['Foo', 'pm']])
  assert.deepEqual(doc.calls.filter(c => c.from === 'main.py'), [
    { from: 'main.py', fromSymbol: 'go', line: 4, to: 'pkg/mod.py', toSymbol: 'Foo' },
  ])
  assert.equal(doc.stats.callsUnresolved, 0)
})

test('模块别名的方法调用（非构造）同样收窄候选', () => {
  const files = [
    {
      path: 'tests/t.py', lang: 'python',
      symbols: [{ name: 'test_x', kind: 'function', line: 100, endLine: 140 }],
      callSites: [{ name: 'run', line: 110, owner: 'test_x', receiver: 'pm' }],
    },
    { path: 'src/mod.py', lang: 'python', symbols: [{ name: 'run', kind: 'method', line: 5, parent: 'Svc' }] },
    { path: 'src/other.py', lang: 'python', symbols: [{ name: 'run', kind: 'function', line: 9 }] },
  ]
  const edges = [
    { from: 'tests/t.py', to: 'src/mod.py', kind: 'import', line: 1, aliases: [{ from: 'src.mod', to: 'pm' }] },
  ]
  const { calls, unresolved, ambiguous } = buildCallEdges(files, edges)
  // pm.run() 的 receiver 是模块对象而非本地类：方法候选的导入收窄只支持
  // 类限定（classPaths），模块对象 receiver 经 binding 收窄的是构造路径；
  // 此处断言当前诚实行为——不凭模块猜方法归属，计歧义
  assert.equal(ambiguous, 1, 'run 有两个定义候选（method/function），模块限定不猜唯一')
  assert.equal(calls.length, 0)
  assert.equal(unresolved, 0)
})

test('无别名的 dotted import 不产生本地名绑定（仅 import a.b.c 绑定顶层名）', () => {
  const edges = [
    { from: 'main.py', to: 'pkg/mod.py', kind: 'import', line: 1 },
  ]
  const bindings = buildImportBindings(edges, [])
  assert.equal(bindings.size, 0, '无 alias 的边不建绑定（Python 只绑定顶层包名，保守不猜）')
})
