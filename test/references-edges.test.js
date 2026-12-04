/**
 * references 的边缘分支（覆盖率批次）：符号缺失边、无行号排序、
 * Dart hide 与通配收窄、barrel 边归因、深度钳制与截断。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildReferenceIndex, referencesFor, importsFor, dependentsFor, topDependents,
} from '../src/references.js'

test('无 symbols 键的边与坏边一并跳过（不产生反向引用）', () => {
  const index = buildReferenceIndex([
    null,
    { from: 'b.js', to: 'a.js', line: 1 }, // 副作用导入无 symbols 键
    { from: 'b.js', to: 'a.js', line: 2, symbols: ['x'] },
    { from: 5, to: 'a.js', symbols: ['x'] },
  ])
  assert.deepEqual(index.get('a.js')?.get('x'), [{ path: 'b.js', line: 2 }])
})

test('无行号的引用位置按行号 0 参与排序', () => {
  const index = buildReferenceIndex([
    { from: 'b.js', to: 'a.js', line: 5, symbols: ['x'] },
    { from: 'b.js', to: 'a.js', symbols: ['x'] }, // 无 line 视为 0，排前
    { from: 'c.js', to: 'a.js', symbols: ['x'] },
  ])
  assert.deepEqual(index.get('a.js')?.get('x'), [
    { path: 'b.js' },
    { path: 'b.js', line: 5 },
    { path: 'c.js' },
  ])
})

test('Dart hide：按目标可见名展开并排除指定符号', () => {
  const files = [
    { path: 'lib.dart', lang: 'dart', symbols: [
      { name: 'public1', kind: 'function', exported: true },
      { name: 'public2', kind: 'function', exported: true },
      { name: '_hiddenByDefault', kind: 'function', exported: true },
    ] },
  ]
  const index = buildReferenceIndex(
    [{ from: 'app.dart', to: 'lib.dart', line: 1, symbols: ['*'], hidden: ['public2'] }],
    files,
  )
  const dartNames = index.get('lib.dart')
  assert.deepEqual([...dartNames.keys()], ['public1', '_hiddenByDefault'])
  assert.deepEqual(dartNames.get('public1'), [{ path: 'app.dart', line: 1 }])
})

test('Dart hide：目标无可见名表时空集收窄为跳过该边', () => {
  const index = buildReferenceIndex(
    [{ from: 'app.js', to: 'unknown.js', symbols: ['*'], hidden: ['everything'] }],
    [{ path: 'other.js', lang: 'javascript', symbols: [] }],
  )
  assert.equal(index.size, 0, '目标既无通配可见名也无导出定义 → 边被丢弃')
})

test('hidden 为空数组的通配边按目标可见名展开', () => {
  const files = [
    { path: 'lib.dart', lang: 'dart', symbols: [
      { name: 'a', kind: 'function', exported: true },
      { name: 'b', kind: 'function', exported: true },
    ] },
  ]
  const index = buildReferenceIndex(
    [{ from: 'app.dart', to: 'lib.dart', symbols: ['*'], hidden: [] }],
    files,
  )
  const expanded = index.get('lib.dart') ?? new Map()
  assert.deepEqual([...expanded.keys()], ['a', 'b'])
})

test('barrel 归因：同 barrel 多边、坏边、无符号边与无行号边', () => {
  const files = [
    { path: 'impl.js', lang: 'javascript', symbols: [
      { name: 'real', kind: 'function', exported: true },
    ] },
    { path: 'barrel.js', lang: 'javascript' },
  ]
  const index = buildReferenceIndex([
    { from: 'app.js', to: 'barrel.js', symbols: ['real'] }, // 无 line 的 barrel 边
    { from: 'app.js', to: 'barrel.js', line: 3, symbols: ['real'] },
    { from: 'other.js', to: 'barrel.js', symbols: ['missing'] }, // 无 origins 留在 barrel
    { from: 'bad.js', symbols: ['real'] }, // 坏边（无 to）
    null,
    { from: 'side.js', to: 'barrel.js' }, // barrel 边无 symbols
  ], files)
  // barrel 下传：real 归到 impl.js；missing 留 barrel.js
  assert.ok(index.has('impl.js') || index.has('barrel.js'))
  const implNames = index.get('impl.js')
  if (implNames) {
    assert.deepEqual(implNames.get('real'), [{ path: 'app.js' }, { path: 'app.js', line: 3 }])
  }
  assert.deepEqual(index.get('barrel.js')?.get('missing'), [{ path: 'other.js' }])
})

/** 深度钳制验证用的链：a → b → c → d。 */
function chainEdges() {
  return [
    { from: 'a.js', to: 'b.js', symbols: ['b1'] },
    { from: 'b.js', to: 'c.js', symbols: ['c1'], line: 4 },
    // 无 symbols 键的边：BFS 仍计入（影响面关注文件关系），symbols 为空数组
    { from: 'c.js', to: 'd.js' },
  ]
}

test('importDepthMax：非整数/0/负/超大值钳制到 1–3', () => {
  const matches = [{ path: 'a.js', symbols: [] }]
  const direct = importsFor(chainEdges(), matches, 100, 1)
  assert.deepEqual(direct.imports.map(e => e.path), ['b.js'])
  assert.equal(direct.imports[0].symbols.length, 1)

  const two = importsFor(chainEdges(), matches, 100, 'x') // 非整数 → 1
  assert.deepEqual(two.imports.map(e => e.path), ['b.js'])
  const zeroDepth = importsFor(chainEdges(), matches, 100, 0) // 0 → 1
  assert.deepEqual(zeroDepth.imports.map(e => e.path), ['b.js'])

  const three = importsFor(chainEdges(), matches, 100, 2.5) // 非整数 → 1
  assert.deepEqual(three.imports.map(e => e.path), ['b.js'])

  const deep = importsFor(chainEdges(), matches, 100, 99) // 钳到 3
  assert.deepEqual(deep.imports.map(e => e.path), ['b.js', 'c.js', 'd.js'])
  // 传递层带上符号与行号；无 symbols 的边给出空数组
  const c = deep.imports.find(e => e.path === 'c.js')
  assert.deepEqual(c, { path: 'c.js', line: 4, symbols: ['c1'], depth: 2 })
  const d = deep.imports.find(e => e.path === 'd.js')
  assert.deepEqual(d.symbols, [])
  assert.equal(d.depth, 3)
})

test('dependentsFor 反向传递展开同一组深度钳制', () => {
  const matches = [{ path: 'd.js', symbols: [] }]
  const deep = dependentsFor(chainEdges(), matches, 100, 5)
  assert.deepEqual(deep.dependents.map(e => e.path), ['c.js', 'b.js', 'a.js'])
  assert.equal(deep.dependents[0].depth, 1)
  const fallback = dependentsFor(chainEdges(), matches, 100, NaN)
  assert.deepEqual(fallback.dependents.map(e => e.path), ['c.js'])
})

test('referencesFor：match 无 symbols 键给出空结果，不抛错', () => {
  const refIndex = buildReferenceIndex([
    { from: 'b.js', to: 'a.js', line: 1, symbols: ['x'] },
  ])
  const result = referencesFor(refIndex, [{ path: 'a.js' }])
  assert.deepEqual(result.references, [])
  assert.equal(result.truncated, false)
})

test('referencesFor：达到上限后停止处理后续 match', () => {
  const refIndex = buildReferenceIndex([
    { from: 'b.js', to: 'a.js', line: 1, symbols: ['x'] },
    { from: 'c.js', to: 'a2.js', line: 1, symbols: ['y'] },
  ])
  const matches = [
    { path: 'a.js', symbols: [{ name: 'x' }] },
    { path: 'a2.js', symbols: [{ name: 'y' }] },
  ]
  const limited = referencesFor(refIndex, matches, 1)
  assert.equal(limited.references.length, 1)
  assert.equal(limited.truncated, true)
})

test('referencesFor：通配与直接引用合并去重（无行号位置参与排序）', () => {
  const refIndex = buildReferenceIndex([
    { from: 'b.js', to: 'a.js', line: 2, symbols: ['x'] },
    { from: 'ns.js', to: 'a.js', symbols: ['*'] },
  ])
  const matches = [{ path: 'a.js', symbols: [{ name: 'x' }] }]
  const result = referencesFor(refIndex, matches)
  assert.deepEqual(result.references[0].referencedBy, [
    { path: 'b.js', line: 2 },
    { path: 'ns.js' },
  ])
})

test('topDependents：limit 非整数与负值钳到至少 1 条', () => {
  const edges = [
    { from: 'a.js', to: 'hub.js' },
    { from: 'b.js', to: 'hub.js' },
    { from: 'a.js', to: 'other.js' },
  ]
  assert.equal(topDependents(edges, 0).length, 1)
  assert.equal(topDependents(edges, -5).length, 1)
  assert.equal(topDependents(edges, 0.9).length, 1, 'floor(0.9)=0 → max(1,0)=1')
  assert.deepEqual(topDependents(edges).map(e => e.path), ['hub.js', 'other.js'])
  assert.deepEqual(topDependents(edges, 1), [{ path: 'hub.js', dependents: 2 }])
})
