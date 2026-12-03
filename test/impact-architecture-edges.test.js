/**
 * impact-architecture 的防御与分支补齐（覆盖率批次）：
 * 坏边守卫、同层/未命中层的跨层对过滤、改动端在 from 侧的对与重复计数、
 * 输入归一化（非数组字段、非整数阈值）、层并列排序与上限、
 * 无索引改动文件的热点短路。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { architectureImpact, MAX_IMPACT_LAYERS } from '../src/impact-architecture.js'

/** 两层 plan。 */
const LAYERS = [
  { name: 'ui', paths: ['src/ui'], mayDependOn: ['core'] },
  { name: 'core', paths: ['src/core'], mayDependOn: [] },
]

test('输入归一化：无参与非数组字段输出空结构不抛错', () => {
  const empty = architectureImpact()
  assert.deepEqual(empty.declaredLayers, [])
  assert.deepEqual(empty.changedLayers, [])
  assert.deepEqual(empty.crossLayerPairs, [])
  assert.equal(empty.hotspotTotal, 0)
  const nonArrays = architectureImpact({
    files: 'not-an-array',
    edges: null,
    layers: 42,
    changed: {},
    impacted: undefined,
    sources: true,
  })
  assert.deepEqual(nonArrays.declaredLayers, [])
  assert.deepEqual(nonArrays.impactedLayers, [])
})

test('阈值归一化：非整数阈值回退默认值', () => {
  // complexity 7 的函数（threshold 5 命中）；传 5.5 应回退默认 20 → 不命中
  const lines = ['export function b() {']
  for (let i = 0; i < 6; i += 1) lines.push('  if (x) { return 1 }')
  lines.push('}')
  const result = architectureImpact({
    files: [{ path: 'src/core/b.ts', symbols: [{ name: 'b', kind: 'function', line: 1, endLine: 9 }] }],
    layers: LAYERS,
    changed: ['src/core/b.ts'],
    sources: [{ path: 'src/core/b.ts', text: lines.join('\n') }],
    threshold: 5.5,
  })
  assert.equal(result.hotspotTotal, 0, '非整数阈值不生效，按默认阈值判定')
})

test('跨层对：from 侧是改动文件且重复对计数', () => {
  const result = architectureImpact({
    files: [],
    edges: [
      { from: 'src/core/b.ts', to: 'src/ui/a.ts' },
      { from: 'src/core/b.ts', to: 'src/ui/a.ts' },
      { from: 'src/core/b.ts', to: 'src/ui/widgets/w.ts' },
    ],
    layers: LAYERS,
    changed: ['src/core/b.ts'],
    impacted: ['src/ui/a.ts', 'src/ui/widgets/w.ts'],
    sources: [],
  })
  assert.deepEqual(result.crossLayerPairs, [
    { from: 'core', to: 'ui', count: 3 },
  ], 'core→ui 三条合并计数（ui/widgets 属同层 ui 不另立对）')
})

test('跨层对：两端同为改动文件、同层、未命中层端点一律不计', () => {
  const result = architectureImpact({
    files: [],
    edges: [
      // 两端都是改动文件（fromChanged === toChanged）
      { from: 'src/core/b.ts', to: 'src/ui/a.ts' },
      // 端点不命中任何层
      { from: 'lib/x.ts', to: 'src/core/b.ts' },
      { from: 'src/core/b.ts', to: 'lib/y.ts' },
      // 同层（改动 core → 受影响 core）
      { from: 'src/core/b.ts', to: 'src/core/c.ts' },
    ],
    layers: LAYERS,
    changed: ['src/core/b.ts', 'src/ui/a.ts'],
    impacted: ['src/core/c.ts', 'lib/x.ts', 'lib/y.ts'],
    sources: [],
  })
  assert.deepEqual(result.crossLayerPairs, [])
})

test('跨层对：另一端不在受影响集合内不计', () => {
  const result = architectureImpact({
    files: [],
    edges: [{ from: 'src/core/b.ts', to: 'src/ui/a.ts' }],
    layers: LAYERS,
    changed: ['src/core/b.ts'],
    impacted: ['src/ui/widgets/w.ts'],
    sources: [],
  })
  assert.deepEqual(result.crossLayerPairs, [], '边终点未列入受影响集合')
})

test('跨层对：坏边（null/缺字段/非字符串端点）跳过不抛错', () => {
  const result = architectureImpact({
    files: [],
    edges: [
      null,
      { from: 123, to: 'src/ui/a.ts' },
      { from: 'src/core/b.ts' },
      { to: 'src/ui/a.ts' },
      { from: 'src/core/b.ts', to: 456 },
    ],
    layers: LAYERS,
    changed: ['src/core/b.ts'],
    impacted: ['src/ui/a.ts'],
    sources: [],
  })
  assert.deepEqual(result.crossLayerPairs, [])
})

test('改动层：未命中层的路径过滤且同层去重', () => {
  const result = architectureImpact({
    files: [],
    layers: LAYERS,
    changed: ['src/ui/a.ts', 'src/ui/widgets/w.ts', 'README.md', 'docs/guide.md'],
    impacted: [],
    sources: [],
  })
  assert.deepEqual(result.changedLayers, ['ui'], '两个 ui 文件去重、未命中层文件不计')
})

test('受影响层：同计数按层名字典序排列', () => {
  const result = architectureImpact({
    files: [],
    layers: LAYERS,
    changed: [],
    impacted: ['src/ui/a.ts', 'src/core/b.ts'],
    sources: [],
  })
  assert.deepEqual(result.impactedLayers, [
    { layer: 'core', files: 1 },
    { layer: 'ui', files: 1 },
  ], '并列 1 时 core 字典序先于 ui')
})

test('层上限：声明层与受影响层均截断到 MAX_IMPACT_LAYERS', () => {
  const layers = []
  for (let i = 0; i < MAX_IMPACT_LAYERS + 5; i += 1) {
    layers.push({ name: `layer-${String(i).padStart(3, '0')}`, paths: [`d${i}`], mayDependOn: [] })
  }
  // 三个文件都落在首个层，验证受影响层的文件计数（不截断、按层聚合）
  const files = ['a.ts', 'b.ts', 'c.ts'].map((name) => ({ path: `d0/${name}`, symbols: [] }))
  const result = architectureImpact({
    files,
    layers,
    changed: [],
    impacted: files.map((f) => f.path),
    sources: [],
  })
  assert.equal(result.declaredLayers.length, MAX_IMPACT_LAYERS)
  assert.deepEqual(result.impactedLayers, [{ layer: 'layer-000', files: 3 }])
})

test('热点短路：有源码但改动文件不在索引时输出空', () => {
  const result = architectureImpact({
    files: [{ path: 'src/core/b.ts', symbols: [] }],
    layers: LAYERS,
    changed: ['src/unindexed/new.ts'],
    impacted: [],
    sources: [{ path: 'src/unindexed/new.ts', text: 'export function f() { if (x) { return 1 } }' }],
  })
  assert.deepEqual(result.hotspots, [])
  assert.equal(result.hotspotTotal, 0)
})
