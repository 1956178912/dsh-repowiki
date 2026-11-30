/**
 * 导入来源证明：外部导入绑定、仓库内包守卫与调用边分流的端到端行为。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildExternalImports, repoTopModuleNames, externalBase, inheritsExternalBase, inheritanceByFile,
} from '../src/import-provenance.js'
import { buildCallEdges, extractClassInheritance } from '../src/callgraph.js'

/** Python 索引文件。 */
function pyFile(path, imports, symbols = [], callSites = [], classInheritance = []) {
  return { path, lang: 'python', symbols, imports, callSites, classInheritance }
}

test('repoTopModuleNames：收录顶层目录与 src/lib 布局的第二层', () => {
  const names = repoTopModuleNames([
    { path: 'src/app/main.py' },
    { path: 'tools/cli.py' },
    { path: 'scripts/run.sh' },
  ])
  assert.ok(names.has('src'))
  assert.ok(names.has('app'), 'src 布局下的包名也算仓库内')
  assert.ok(names.has('tools'))
  assert.equal(names.has('unittest'), false)
})

test('buildExternalImports：解析不出边的非相对导入才算外部', () => {
  const files = [
    pyFile('tests/test_api.py', [
      { specifier: 'unittest.mock', line: 2, kind: 'import', relative: false, imported: ['patch'], aliases: [{ from: 'patch', to: 'mock_patch' }] },
      { specifier: 're', line: 3, kind: 'import', relative: false, imported: ['re'] },
    ]),
    // 仓库内有 app/utils.py，且该导入确实产生了依赖边 → 不是外部
    pyFile('src/app/runner.py', [
      { specifier: 'app.utils', line: 4, kind: 'import', relative: false, imported: ['helper'] },
    ]),
    // 相对导入没有解析目标：这是索引缺口/坏链，不能算外部
    pyFile('src/app/broken.py', [
      { specifier: './missing', line: 5, kind: 'import', relative: true, imported: ['gone'] },
    ]),
  ]
  const edges = [{ from: 'src/app/runner.py', to: 'app/utils.py', line: 4, kind: 'import' }]
  const external = buildExternalImports(files, edges)

  assert.deepEqual([...external.get('tests/test_api.py').names].sort(), ['mock_patch', 'patch', 're'])
  assert.ok(external.get('tests/test_api.py').modules.has('unittest.mock'))
  assert.ok(external.get('tests/test_api.py').modules.has('unittest'))
  assert.equal(external.has('src/app/runner.py'), false, '解析出边的导入不是外部')
  assert.equal(external.has('src/app/broken.py'), false, '相对导入不按来源证明判外部')
})

test('buildExternalImports：只处理 Python', () => {
  const files = [{
    path: 'src/a.js',
    lang: 'javascript',
    imports: [{ specifier: 'lodash', line: 1, kind: 'import', relative: false, imported: ['map'] }],
    symbols: [],
    callSites: [],
  }]
  assert.equal(buildExternalImports(files, []).size, 0, 'JS 裸 specifier 的语义不同，不在此判定')
})

test('externalBase / inheritsExternalBase：沿本地继承链判定外部基类', () => {
  const info = { names: new Set(['TestCase']), modules: new Set(['unittest', 'unittest.mock']) }
  assert.equal(externalBase('TestCase', info, 'unittest'), true)
  assert.equal(externalBase('other.Test', info), false, '未导入的裸名不算外部')
  const bases = new Map([
    ['Sub', [{ base: 'Mid' }]],
    ['Mid', [{ base: 'TestCase', module: 'unittest' }]],
  ])
  assert.equal(inheritsExternalBase(bases, 'Sub', info), true, '间接继承外部基类')
  assert.equal(inheritsExternalBase(bases, 'Mid', undefined), false, '无导入证据时不判定')
})

test('inheritanceByFile：按文件整理带 module 的基类声明', () => {
  const files = [
    { path: 'a.py', classInheritance: [{ name: 'A', base: 'Base' }, { name: 'A', base: 'T', module: 'unittest' }] },
    { path: 'b.py', classInheritance: [] },
  ]
  const table = inheritanceByFile(files)
  assert.deepEqual(table.get('a.py').get('A'), [{ base: 'Base' }, { base: 'T', module: 'unittest' }])
  assert.equal(table.has('b.py'), false)
})

test('buildCallEdges：索引外导入的裸调用计为 external，不再算未解析', () => {
  const files = [
    pyFile('tests/test_api.py', [
      { specifier: 'unittest.mock', line: 2, kind: 'import', relative: false, imported: ['patch'] },
    ], [], [{ name: 'patch', line: 9, owner: 'test_x', receiver: '' }]),
    // 仓库别处确实定义了同名的 patch：来源证明优先，这个调用仍是外部绑定
    pyFile('src/app/patches.py', [], [
      { name: 'patch', kind: 'function', line: 1, endLine: 2, exported: true },
    ]),
  ]
  const result = buildCallEdges(files, [])
  assert.equal(result.external, 1)
  assert.equal(result.unresolved, 0)
  assert.deepEqual(result.calls, [], '外部调用不建边')
})

test('buildCallEdges：外部导入的模块对象作为 receiver 时其成员调用为 external', () => {
  const files = [
    pyFile('src/app/scan.py', [
      { specifier: 're', line: 1, kind: 'import', relative: false, imported: ['re'] },
    ], [], [{ name: 'findall', line: 7, owner: 'scan', receiver: 're' }]),
  ]
  const result = buildCallEdges(files, [])
  assert.equal(result.external, 1)
  assert.equal(result.unresolved, 0)
})

test('buildCallEdges：仓库内导入的调用照常归因，不被来源证明误伤', () => {
  const files = [
    pyFile('src/app/runner.py', [
      { specifier: 'app.utils', line: 3, kind: 'import', relative: false, imported: ['helper'] },
    ], [], [{ name: 'helper', line: 8, owner: 'run', receiver: '' }]),
    pyFile('app/utils.py', [], [
      { name: 'helper', kind: 'function', line: 1, endLine: 2, exported: true },
    ]),
  ]
  const edges = [{ from: 'src/app/runner.py', to: 'app/utils.py', line: 3, kind: 'import' }]
  const result = buildCallEdges(files, edges)
  assert.equal(result.external, 0)
  assert.equal(result.unresolved, 0)
  assert.deepEqual(result.calls, [{
    from: 'src/app/runner.py', fromSymbol: 'run', line: 8, to: 'app/utils.py', toSymbol: 'helper',
  }])
})

test('buildCallEdges：带点基类不进本地继承收窄，避免与同名本地类串线', () => {
  const method = (parent, line) => ({ name: 'render', kind: 'method', line, endLine: line, exported: true, parent })
  const files = [
    pyFile('src/app/view.py', [], [method('Widget', 3)], [{ name: 'render', line: 12, owner: 'paint', receiver: 'self' }],
      extractClassInheritance('class Widget(unittest.Widget):\n  pass\n', 'python')),
    pyFile('src/app/other.py', [], [method('Widget', 4)]),
  ]
  const result = buildCallEdges(files, [])
  // 本地 Widget 未声明可验证的基类：self.render() 归因到本文件的 Widget
  assert.deepEqual(result.calls.map(call => `${call.to}#${call.toSymbol}`), ['src/app/view.py#render'])
})

test('buildExternalImports：import x 绑定模块对象，from x import y 不绑定 x', () => {
  const files = [
    pyFile('src/app/agent.py', [
      { specifier: 'openai', line: 2, kind: 'import', relative: false, imported: [] },
      { specifier: 'z3', line: 3, kind: 'import', relative: false, imported: [] },
      { specifier: 'unittest.mock', line: 4, kind: 'import', relative: false, imported: ['patch'] },
    ]),
  ]
  const entry = buildExternalImports(files, []).get('src/app/agent.py')
  assert.ok(entry.boundModules.has('openai'), 'import openai 绑定 openai')
  assert.ok(entry.boundModules.has('z3'), 'import z3 绑定 z3')
  assert.equal(entry.boundModules.has('unittest'), false, 'from 导入不绑定模块名')
})

test('buildCallEdges：import x 的模块对象 receiver 直接证明外部', () => {
  const files = [
    pyFile('src/app/agent.py', [
      { specifier: 'openai', line: 1, kind: 'import', relative: false, imported: [] },
    ], [{ name: 'run', kind: 'function', line: 3, endLine: 4 }],
    [{ name: 'chat', line: 4, owner: 'run', receiver: 'openai' }]),
  ]
  const result = buildCallEdges(files, [])
  assert.equal(result.external, 1)
  assert.equal(result.unresolved, 0)
  assert.deepEqual(result.calls, [], '外部模块对象上的成员调用不建边')
})

test('buildCallEdges：import x as y 的别名模块对象参与外部证明', () => {
  const files = [
    pyFile('src/app/timer.py', [
      { specifier: 'time', line: 1, kind: 'import', relative: false, imported: [], aliases: [{ from: 'time', to: '_time' }] },
    ], [{ name: 'run', kind: 'function', line: 3, endLine: 4 }],
    [{ name: 'time', line: 4, owner: 'run', receiver: '_time' }]),
  ]
  const result = buildCallEdges(files, [])
  assert.equal(result.external, 1, '别名绑定的模块对象成员调用判外部')
  assert.equal(result.unresolved, 0)
})
