/**
 * reexports 的边缘分支（覆盖率批次）：Dart part 并查集的路径压缩
 * （深度 ≥ 2 的链）、坏边守卫与单成员组跳过。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  dartLibrarySiblings, barrelFiles, exportedNamesByFile,
  starExportedNamesByFile, wildcardImportedNamesByFile,
} from '../src/reexports.js'

test('Dart part：三文件传递链触发并查集路径压缩后同组', () => {
  // b 是 a 的主库，d 又把 b 收为 part：find(a) 需要沿 a→b→d 两层
  // 压缩到根 d（覆盖路径压缩循环）
  const siblings = dartLibrarySiblings([
    { kind: 'part', from: 'lib/b.dart', to: 'lib/a.dart' },
    { kind: 'part', from: 'lib/d.dart', to: 'lib/b.dart' },
  ])
  assert.deepEqual(siblings.get('lib/a.dart'), ['lib/b.dart', 'lib/d.dart'])
  assert.deepEqual(siblings.get('lib/b.dart'), ['lib/a.dart', 'lib/d.dart'])
  assert.deepEqual(siblings.get('lib/d.dart'), ['lib/a.dart', 'lib/b.dart'])
})

test('Dart part：坏边、自引用与非 part 边不污染分组', () => {
  const siblings = dartLibrarySiblings([
    null,
    { kind: 'import', from: 'x.dart', to: 'y.dart' },
    { kind: 'part', from: 'x.dart' },
    { kind: 'part', to: 'y.dart' },
    { kind: 'part', from: 42, to: 'z.dart' },
    { kind: 'part', from: 'z.dart', to: 42 },
    { kind: 'part', from: 'self.dart', to: 'self.dart' },
    'edge',
  ])
  assert.equal(siblings.size, 0, '无有效分组')
})

test('Dart part：单成员组不产生兄弟条目', () => {
  const siblings = dartLibrarySiblings([
    { kind: 'part', from: 'm.dart', to: 'p.dart' },
  ])
  assert.deepEqual(siblings.get('m.dart'), ['p.dart'])
  assert.deepEqual(siblings.get('p.dart'), ['m.dart'])
})

test('barrelFiles：三个映射的并集去重排序', () => {
  const stars = new Map([['b1.js', ['x']]])
  const named = new Map([['b2.js', new Map([['x', new Set(['t'])]])]])
  const aliases = new Map([['b1.js', new Map([['x', [{ target: 't', local: 'l' }]]])], ['b3.js', new Map()]])
  assert.deepEqual(barrelFiles({ stars, named, aliases }), ['b1.js', 'b2.js', 'b3.js'])
  assert.deepEqual(barrelFiles({ stars: new Map(), named: new Map(), aliases: new Map() }), [])
})

test('exportedNamesByFile：Python 排除方法、JS 排除非导出与畸形条目', () => {
  const py = exportedNamesByFile([
    { path: 'm.py', lang: 'python', symbols: [
      { name: 'Foo', kind: 'class' },
      { name: 'meth', kind: 'method' },
      { name: '', kind: 'function' },
      42,
      { name: 'bar', kind: 'function' },
    ] },
    { path: 'x.py', lang: 'python', symbols: [{ name: 'onlyMethod', kind: 'method' }] },
    null,
    { path: 42 },
    { noPath: true, symbols: [] },
  ])
  assert.deepEqual([...py.get('m.py')], ['Foo', 'bar'], 'Python 收类/函数，方法与空名/畸形跳过')
  assert.ok(!py.has('x.py'), '只有方法时不登记')

  const js = exportedNamesByFile([
    { path: 'm.js', lang: 'javascript', symbols: [
      { name: 'pub' },
      { name: 'priv', exported: false },
      { name: 'pubToo', exported: true },
    ] },
  ])
  assert.deepEqual([...js.get('m.js')], ['pub', 'pubToo'], 'JS 仅收导出符号')
})

test('starExportedNamesByFile：仅 Python 建表并排除下划线/方法/星号排除', () => {
  const table = starExportedNamesByFile([
    { path: 'm.py', lang: 'python', symbols: [
      { name: 'Visible' },
      { name: '_hidden' },
      { name: 'meth', kind: 'method' },
      { name: 'excluded', starExported: false },
      { name: 'ok', starExported: true },
    ] },
    { path: 'm.js', lang: 'javascript', symbols: [{ name: 'ignored' }] },
    null,
    { path: 42 },
    { path: 'noLang.py', symbols: [{ name: 'alsoIgnored' }] },
  ])
  assert.deepEqual([...table.get('m.py')], ['Visible', 'ok'], '下划线/方法/星号排除跳过')
  assert.ok(!table.has('m.js'), '非 Python 不建表')
  assert.equal(table.size, 1)
})

test('wildcardImportedNamesByFile：Rust/Go/Dart 的可导入语义', () => {
  const table = wildcardImportedNamesByFile([
    { path: 'a.rs', lang: 'rust', symbols: [
      { name: 'Pub' },
      { name: 'secret', exported: false },
      { name: 'method', kind: 'method' },
      { name: '', kind: 'function' },
      9,
    ] },
    { path: 'b.go', lang: 'go', symbols: [
      { name: 'Exported' },
      { name: 'lower', exported: false },
      { name: 'method', kind: 'method' },
    ] },
    { path: 'c.dart', lang: 'dart', symbols: [
      { name: 'Top' },
      { name: 'member', parent: 'Top' },
      { name: 'private_', exported: true },
    ] },
    { path: 'd.js', lang: 'javascript', symbols: [{ name: 'ignored' }] },
    null,
    { path: 42 },
    { path: 'e.rs', symbols: [{ name: 'noLang' }] },
  ])
  assert.deepEqual([...table.get('a.rs')], ['Pub'], 'Rust：导出且非方法')
  assert.deepEqual([...table.get('b.go')], ['Exported'], 'Go：导出符号（大小写区分在提取器层，此处按导出标记）')
  assert.deepEqual([...table.get('c.dart')].sort(), ['Top', 'private_'], 'Dart：无 parent 的顶层（带 parent 的成员跳过）')
  assert.ok(!table.has('d.js'), 'JS 不建表')
})
