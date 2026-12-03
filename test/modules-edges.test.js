/**
 * 模块归组的边缘路径：空路径段与非法输入、父模块回溯、排序兜底、
 * 模块依赖摘要的守卫与并列排序、模块汇总的守卫。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  moduleOf, parentModule, sortModules, summarizeModuleRelations, buildModules, ROOT_MODULE,
} from '../src/modules.js'

test('moduleOf：空路径段与非字符串输入归一', () => {
  assert.equal(moduleOf('//a//b//file.ts'), 'a/b', '空段被过滤')
  assert.equal(moduleOf('a.ts/'), '.', '结尾斜杠的文件仍属根模块')
  assert.equal(moduleOf('/root.ts'), '.', '绝对路径的第一段也过滤')
  assert.equal(moduleOf(/** @type {any} */ (123)), '.', '非字符串经 String 归一后按根模块处理')
  assert.equal(moduleOf('a/b/c/d.ts', 1), 'a', 'maxDepth 1 只取首段')
})

test('parentModule：顶级模块回根，深层模块逐级回溯', () => {
  assert.equal(parentModule('a'), ROOT_MODULE, '一级模块的父是根')
  assert.equal(parentModule('a/b'), 'a')
  assert.equal(parentModule(ROOT_MODULE), '')
})

test('sortModules：根模块最前，其余按字典序', () => {
  const sorted = sortModules([{ path: 'b' }, { path: '.' }, { path: 'a' }, { path: 'a/b' }])
  assert.deepEqual(sorted.map(m => m.path), ['.', 'a', 'a/b', 'b'])
})

test('summarizeModuleRelations：守卫、未索引端点回退与并列排序', () => {
  // files/edges 为 null、条目无 path、边缺端点都不崩溃
  assert.deepEqual(summarizeModuleRelations(null, null), [])
  const guard = summarizeModuleRelations(
    [null, { noPath: true }, { path: '' }, { path: 'src/a.ts' }],
    [null, { from: 'src/a.ts' }, { to: 'src/b.ts' }],
  )
  assert.deepEqual(guard, [], '边缺端点不计入摘要')

  // 边的端点不在 files 里：回退按路径归模块
  const files = [{ path: 'src/a.ts', module: 'src' }]
  const fallback = summarizeModuleRelations(files, [{ from: 'src/a.ts', to: 'lib/b.ts' }])
  assert.deepEqual(fallback, [{ from: 'src', to: 'lib', count: 1 }], '未索引端点按 moduleOf 归属')

  // 文件无 module 字段时按路径归组
  const noModuleField = summarizeModuleRelations([{ path: 'src/a.ts' }], [{ from: 'src/a.ts', to: 'ext/c.ts' }])
  assert.equal(noModuleField[0].from, 'src', '缺省 module 字段按路径计算')

  // 同计数同起点：按终点字典序
  const tied = summarizeModuleRelations(
    [{ path: 'm/a.ts' }, { path: 'n/b.ts' }, { path: 'z/c.ts' }],
    [
      { from: 'm/a.ts', to: 'n/b.ts' },
      { from: 'm/a.ts', to: 'n/b.ts' },
      { from: 'm/a.ts', to: 'z/c.ts' },
      { from: 'm/a.ts', to: 'z/c.ts' },
      { from: 'n/b.ts', to: 'z/c.ts' },
    ],
  )
  assert.equal(tied[0].count, 2)
  assert.equal(tied[0].from, 'm')
  assert.equal(tied[0].to, 'n', '同计数同起点兜底终点字典序')
  assert.equal(tied[1].to, 'z')
  assert.equal(tied[2].count, 1)
})

test('buildModules：无路径条目与无符号文件守卫', () => {
  const modules = buildModules([
    /** @type {any} */ (null),
    { noPath: true },
    { path: '' },
    { path: 'src/a.ts' },
    { path: 'src/b.ts', symbols: 'not-an-array' },
    { path: 'src/deep/c/d.ts', symbols: [{ name: 'x' }, { name: 'y' }] },
  ])
  const byPath = new Map(modules.map(m => [m.path, m]))
  assert.ok(byPath.has(ROOT_MODULE))
  assert.equal(byPath.get('src').files, 2, 'src 直属两个文件')
  assert.equal(byPath.get('src').symbols, 0, '非法 symbols 数组按 0 计')
  assert.equal(byPath.get('src/deep').files, 1)
  assert.equal(byPath.get('src/deep').symbols, 2)
  assert.ok(!byPath.has('src/deep/c'), '超出 maxDepth 的层级不是祖先，不创建占位')
  assert.ok(modules[0].path === ROOT_MODULE, '根模块最前')
})
