/**
 * layers 的边缘分支补缺（覆盖率批次）：normalizeLayers 归一守卫、
 * evaluateLayers 的违规计数/明细截断/层对计数、层文件统计与未知引用。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeLayers, assignLayer, evaluateLayers } from '../src/layers.js'

/** ui → core 允许、core 不允许 ui 的两层配置。 */
const LAYERS = [
  { name: 'ui', paths: ['src/ui'], mayDependOn: ['core'] },
  { name: 'core', paths: ['src/core'], mayDependOn: [] },
]

test('normalizeLayers：畸形配置归一（非数组/非对象/空名/重名/空路径）', () => {
  assert.deepEqual(normalizeLayers('nope'), [])
  assert.deepEqual(normalizeLayers([null, 42, 'str', {}]), [], '非对象与无有效路径条目跳过')
  const norm = normalizeLayers([
    { name: '  ui  ', paths: ['.\\src\\ui\\'], mayDependOn: ['  core  ', '', 42] },
    { name: 'ui', paths: ['dup'] }, // 重名跳过
    { name: 'hidden', paths: [] }, // 空路径跳过
    { name: 'core', paths: ['src/core/'] },
  ])
  assert.deepEqual(norm, [
    { name: 'ui', paths: ['src/ui'], mayDependOn: ['core'] },
    { name: 'core', paths: ['src/core'], mayDependOn: [] },
  ], '反斜杠归一、尾斜杠去除、mayDependOn trim 去空、重名与空路径跳过')
})

test('assignLayer：空配置与非字符串路径守卫', () => {
  assert.equal(assignLayer([], 'src/a.ts'), null)
  assert.equal(assignLayer(LAYERS, ''), null)
  assert.equal(assignLayer(LAYERS, 42), null)
  assert.equal(assignLayer(LAYERS, 'lib/x.ts'), null, '未命中返回 null')
  assert.deepEqual(assignLayer(LAYERS, 'src/ui/a.ts'), { layer: 'ui', prefix: 'src/ui' })
})

test('evaluateLayers：违规计数、白名单允许与同层跳过', () => {
  const edges = [
    { from: 'src/ui/a.ts', to: 'src/core/b.ts' }, // 允许（ui mayDependOn core）
    { from: 'src/core/b.ts', to: 'src/ui/a.ts' }, // 违规
    { from: 'src/ui/a.ts', to: 'src/ui/c.ts' }, // 同层不检查
    { from: 'src/ui/a.ts', to: 'lib/x.ts' }, // 端点无层跳过
    { from: 'src/core/b.ts', to: 'src/core/c.ts', line: -5 }, // 同层 + 非正行号
    { from: 'src/core/b.ts', to: 'src/ui/d.ts', line: 0 }, // 违规、行号 0
    null,
    { from: 42, to: 'src/core/b.ts' },
    { from: 'src/core/b.ts' },
  ]
  const result = evaluateLayers(LAYERS, edges)
  assert.equal(result.total, 2, 'core→ui 两条违规')
  assert.equal(result.checkedEdges, 5, '两端都有层的 5 条（允许 1 + 违规 2 + 同层 2）')
  assert.deepEqual(result.violations.map((v) => [v.fromLayer, v.toLayer, v.line]), [
    ['core', 'ui', 0], ['core', 'ui', 0],
  ], '非正行号归一为 0')
  assert.deepEqual(result.pairs, [{ from: 'core', to: 'ui', count: 2 }], '层对精确计数')
  assert.equal(result.truncated, false)
})

test('evaluateLayers：违规明细上限截断但计数精确', () => {
  const edges = Array.from({ length: 5 }, (_, i) => ({ from: `src/core/b${i}.ts`, to: 'src/ui/a.ts' }))
  const result = evaluateLayers(LAYERS, edges, [], { limit: 2 })
  assert.equal(result.violations.length, 2, '明细截断到 2')
  assert.equal(result.total, 5, '总数精确 5')
  assert.equal(result.truncated, true)
  const defaultLimit = evaluateLayers(LAYERS, edges)
  assert.equal(defaultLimit.violations.length, 5, '默认上限足够大')
  const badLimit = evaluateLayers(LAYERS, edges, [], { limit: 0 })
  assert.equal(badLimit.violations.length, 5, 'limit 0/非法回退默认')
})

test('evaluateLayers：层文件统计覆盖全部索引文件', () => {
  const files = [
    'src/ui/a.ts',
    { path: 'src/ui/b.ts' },
    { path: 'src/core/c.ts' },
    { path: 'lib/d.ts' }, // 无层归属
    { path: 42 },
    null,
    { noPath: true },
    '',
  ]
  const result = evaluateLayers(LAYERS, [], files)
  const counts = Object.fromEntries(result.layers.map((l) => [l.name, l.files]))
  assert.equal(counts.ui, 2, 'ui 层 2 个文件')
  assert.equal(counts.core, 1, 'core 层 1 个文件')
  assert.ok(result.layers.every((l) => Array.isArray(l.paths) && Array.isArray(l.mayDependOn)), '层条目含快照数组')
})

test('evaluateLayers：mayDependOn 引用未定义层名入 unknownRefs', () => {
  const layers = [{ name: 'ui', paths: ['src/ui'], mayDependOn: ['core', 'missing', 'core'] }]
  const result = evaluateLayers(layers, [])
  assert.deepEqual(result.unknownRefs, ['core', 'missing'], '未知引用去重保序（core 也未定义）')
  assert.equal(result.total, 0)
  assert.deepEqual(result.violations, [])
  assert.equal(result.checkedEdges, 0)
})
