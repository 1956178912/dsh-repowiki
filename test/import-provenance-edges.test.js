/**
 * 外部导入来源证明的守卫/边界边缘：路径段、语言与导入形态守卫、
 * 星号与别名、带点模块判定、继承链深度上限与环、继承表守卫。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  repoTopModuleNames, buildExternalImports, externalBase, inheritsExternalBase, inheritanceByFile,
} from '../src/import-provenance.js'

test('repoTopModuleNames：守卫与边界路径段', () => {
  assert.equal(repoTopModuleNames(/** @type {any} */ (null)).size, 0)
  const names = repoTopModuleNames([
    null,
    { noPath: true },
    { path: '' },
    { path: 'top/mod.py' },
    { path: 'src/util.py' },
    { path: 'lib/core.pyi' },
    { path: 'src' },
    { path: 'pkg/sub/leaf.py' },
  ])
  assert.ok(names.has('top'), '第一段进表')
  assert.ok(names.has('util'), 'src 布局取第二段')
  assert.ok(names.has('core'), 'lib 布局取第二段（.pyi 剥后缀）')
  assert.ok(names.has('src'))
  assert.ok(names.has('pkg'))
  assert.ok(!names.has('leaf'), '不深入第三层')
  assert.ok(!names.has(''), '空首段不进表')
})

test('buildExternalImports：守卫、跳过的语言与畸形导入', () => {
  assert.equal(buildExternalImports(/** @type {any} */ (null)).size, 0)
  const out = buildExternalImports([
    { path: 'r.rb', lang: 'ruby', imports: [{ specifier: 'json', line: 1, relative: false }] },
    { noPath: true, lang: 'python', imports: [{ specifier: 'x', line: 1, relative: false }] },
    { path: 'b.py', lang: 'python', imports: 'not-an-array' },
    { path: 'c.py', lang: 'python', imports: [null, { line: 1 }] },
    { path: 'd.py', lang: 'python', imports: [{ specifier: '  os  ', line: 2, relative: false }] },
  ])
  assert.deepEqual([...out.keys()], ['d.py'])
  assert.ok(out.get('d.py').modules.has('os'), 'specifier 经 trim')
})

test('buildExternalImports：相对/点号/星号导入都不算外部', () => {
  const out = buildExternalImports([
    {
      path: 'a.py', lang: 'python',
      imports: [
        { specifier: './local', line: 1, relative: true },
        { specifier: '.hidden', line: 2, relative: false },
        { specifier: '*', line: 3, relative: false },
        { specifier: 'csv', line: 4, relative: false },
      ],
    },
  ])
  const info = out.get('a.py')
  assert.deepEqual([...info.modules], ['csv'])
})

test('buildExternalImports：JS 只认 node: 前缀，副作用导入绑定模块对象', () => {
  const out = buildExternalImports([
    {
      path: 'a.js', lang: 'javascript',
      imports: [
        { specifier: 'lodash', line: 1, relative: false },
        { specifier: 'node:path', line: 2, kind: 'import', relative: false, imported: [] },
      ],
    },
  ])
  const info = out.get('a.js')
  assert.ok(info.modules.has('node:path'))
  assert.ok(!info.modules.has('lodash'), 'JS 的 bare specifier 不越界')
  assert.ok(info.boundModules.has('node:path'), '无具名导入的副作用 import 绑定模块对象')
})

test('buildExternalImports：星号不绑定名，畸形别名守卫', () => {
  const out = buildExternalImports([
    {
      path: 'p.py', lang: 'python',
      imports: [
        {
          specifier: 'mod', line: 1, kind: 'from-import', relative: false,
          imported: ['Useful', '*'], aliases: [null, { to: '' }, { to: 'aliasOk' }],
        },
      ],
    },
  ])
  const info = out.get('p.py')
  assert.ok(info.names.has('Useful'))
  assert.ok(info.names.has('aliasOk'), '有效别名进 names')
  assert.ok(!info.names.has('*'), '星号不绑定具体名')
  assert.ok(!info.names.has('') && !info.names.has(undefined), '空别名不进 names')
})

test('buildExternalImports：已解析边按行排除，畸形边守卫', () => {
  const files = [{
    path: 'a.py', lang: 'python',
    imports: [
      { specifier: 'json', line: 3, relative: false },
      { specifier: 'csv', line: 4, relative: false },
    ],
  }]
  const edges = [
    { from: 'a.py', to: 'other.py', line: 3 },
    null,
    { from: 'a.py', to: 'x.py', line: 'not-an-int' },
    { to: 'y.py' },
  ]
  const info = buildExternalImports(files, edges).get('a.py')
  assert.ok(info.modules.has('csv'))
  assert.ok(!info.modules.has('json'), '该行已解析出仓库内边，不算外部')
})

test('externalBase：带点模块按导入的顶层段判定', () => {
  const info = { names: new Set(['TestCase']), modules: new Set(['unittest']) }
  assert.equal(externalBase('X', info, 'unittest.mock'), true, '未直接导入 unittest.mock 但顶层段已导入')
  assert.equal(externalBase('X', info, 'zzz'), false)
  assert.equal(externalBase('X', undefined, 'unittest'), false)
  assert.equal(externalBase('', info), false)
  assert.equal(externalBase('TestCase', info), true, '裸名按 names 判定')
})

test('inheritsExternalBase：深度上限、环起与未知类不误判', () => {
  const info = { names: new Set(['ExtBase']), modules: new Set(['ext']) }
  const bases = new Map()
  for (let i = 0; i < 9; i += 1) bases.set(`C${i}`, [{ base: `C${i + 1}` }])
  bases.set('C9', [{ base: 'ExtBase', module: 'ext' }])
  // 10 层链超过 8 的回溯上限：外部基类在界外，不误判
  assert.equal(inheritsExternalBase(bases, 'C0', info), false, '超过深度上限不再回溯')
  // 短链在界内：正常判定
  const short = new Map([['D0', [{ base: 'D1' }]], ['D1', [{ base: 'ExtBase', module: 'ext' }]]])
  assert.equal(inheritsExternalBase(short, 'D0', info), true)

  const cyclic = new Map([['A', [{ base: 'B' }]], ['B', [{ base: 'A' }]]])
  assert.equal(inheritsExternalBase(cyclic, 'A', info), false, '环状本地继承不误判为外部')
  assert.equal(inheritsExternalBase(short, 'Ghost', info), false, '未知类不误判')
})

test('inheritanceByFile：守卫与全部无效行的文件', () => {
  assert.equal(inheritanceByFile(/** @type {any} */ (null)).size, 0)
  const table = inheritanceByFile([
    { noPath: true, classInheritance: [{ name: 'A', base: 'B' }] },
    {
      path: 'ok.py',
      classInheritance: [null, { name: '', base: 'B' }, { name: 'A' }, { name: 'A', base: '' }, { name: 'A', base: 'B' }],
    },
    { path: 'empty.py', classInheritance: [null] },
    { path: 'noinh.py' },
  ])
  assert.deepEqual(table.get('ok.py').get('A'), [{ base: 'B' }])
  assert.ok(!table.has('empty.py'), '全部无效行的文件不进表')
  assert.ok(!table.has('noinh.py'), '无继承声明的文件不进表')
})
