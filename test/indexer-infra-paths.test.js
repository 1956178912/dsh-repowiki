/**
 * 索引器基础设施路径契约 C 批：JS 包 exports 映射（条件导出/字符串
 * exports/导出目标缺失回退）、tsconfig 别名的 patterns 循环耗尽与
 * baseUrl 回退、pyproject 的 `where` 导入根、以及两类故障注入
 * （目录列举失败 / 清单读取失败安静降级，不阻断索引）。
 *
 * 这些分支位于循环之后或 try/catch 之中，正常夹具永远不会触发；
 * 本文件用包装 fake-fs 的故障注入与边界清单逐一覆盖。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import * as nodefs from 'node:fs'
import * as path from 'node:path'
import * as os from 'node:os'
import { makeFakeFs } from './fake-fs.mjs'
import { buildIndex } from '../src/indexer.js'

/**
 * 创建临时项目并写入 fixture 文件。
 * @param {Record<string,string>} files - 相对路径 → 内容。
 * @returns {string} 项目根绝对路径。
 */
function makeProject(files) {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-infra-'))
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel)
    nodefs.mkdirSync(path.dirname(abs), { recursive: true })
    nodefs.writeFileSync(abs, content)
  }
  return dir
}

/** 收集 doc 的依赖边为 "from -> to" 字符串集合。 */
const edgeSet = doc => new Set(doc.edges.map(e => `${e.from} -> ${e.to}`))

/** 包装 fake-fs：指定子目录的 listDir 抛错（模拟权限/IO 故障）。 */
function failingListFs(dir, failDir) {
  const base = makeFakeFs(dir)
  return {
    ...base,
    async listDir(target) {
      if (target.displayPath === path.join(dir, failDir)) throw new Error('list boom')
      return base.listDir(target)
    },
  }
}

/** 包装 fake-fs：指定文件名的 readText 抛错（模拟清单读取失败）。 */
function failingReadFs(dir, failName) {
  const base = makeFakeFs(dir)
  return {
    ...base,
    async readText(target) {
      if (path.basename(target.displayPath) === failName) throw new Error('read boom')
      return base.readText(target)
    },
  }
}

test('exports 条件导出（无点号子路径键）按条件目标解析', async () => {
  const dir = makeProject({
    'pkg/package.json': JSON.stringify({
      name: 'condpkg',
      version: '1.0.0',
      exports: { require: './cjs.js', import: './esm.js' },
    }),
    'pkg/cjs.js': 'exports.x = 1\n',
    'pkg/esm.js': 'export const x = 1\n',
    'app.js': "import { x } from 'condpkg'\n",
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  // 无子路径键的 exports 整体作为包根入口：首个可解析条件（require → cjs.js）命中
  assert.ok(edgeSet(doc).has('app.js -> pkg/cjs.js'))
})

test('exports 字符串形式直接作为包根入口', async () => {
  const dir = makeProject({
    'sp/package.json': JSON.stringify({ name: 'strpkg', exports: './entry.js' }),
    'sp/entry.js': 'export const y = 1\n',
    'app.js': "import { y } from 'strpkg'\n",
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.ok(edgeSet(doc).has('app.js -> sp/entry.js'))
})

test('exports 目标与入口字段全部缺失时按约定回退仍不建边', async () => {
  const dir = makeProject({
    'package.json': JSON.stringify({
      name: 'misspkg',
      main: './gone-main.js',
      exports: { '.': './gone.js' },
    }),
    'app.js': "import { z } from 'misspkg'\n",
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  // exports 精确键的目标、main 入口、src/index 与 index 约定全部未命中 → 无边
  assert.deepEqual(doc.edges, [])
  // 清单本身正常读取：包名仍进入技术栈
  assert.equal(doc.stack.projectName, 'misspkg')
})

test('工作区包命中 exports 精确键', async () => {
  const dir = makeProject({
    'package.json': JSON.stringify({ name: 'okpkg', exports: { '.': './ok.js' } }),
    'ok.js': 'export const a = 1\n',
    'app.js': "import { a } from 'okpkg'\n",
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.ok(edgeSet(doc).has('app.js -> ok.js'))
})

test('tsconfig 别名：无模式命中时回退 baseUrl 解析', async () => {
  const dir = makeProject({
    'tsconfig.json': JSON.stringify({
      compilerOptions: {
        baseUrl: 'src',
        paths: { '@/*': ['mapped/*'], '@util': ['util/index.js'] },
      },
    }),
    'src/app.js': "import { f } from 'gone/thing'\nimport { g } from '@/gone/thing'\nimport { h } from '@util'\n",
    'src/gone/thing.js': 'export const f = 1\nexport const g = 2\n',
    'src/util/index.js': 'export const h = 3\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  // 'gone/thing' 不匹配任何 paths 模式（patterns 循环耗尽）→ 按 baseUrl 直接相对 src/ 解析；
  // '@/gone/thing' 匹配 '@/*' 但映射目标 src/mapped/gone/thing 不存在 → 同样回退 baseUrl；
  // '@util' 是无通配精确键：直接映射到 src/util/index.js
  assert.deepEqual([...edgeSet(doc)].sort(), [
    'src/app.js -> src/gone/thing.js',
    'src/app.js -> src/util/index.js',
  ])
})

test('pyproject：setuptools `where` 根参与 Python import 解析', async () => {
  const dir = makeProject({
    'pyproject.toml': '[tool.setuptools.packages.find]\nwhere = ["libs"]\n',
    'libs/pkg/mod.py': 'def hello():\n    return 1\n',
    'app.py': 'from pkg.mod import hello\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  // 根不含 pkg，导入经 pyproject 声明的 libs/ 根命中
  assert.deepEqual([...edgeSet(doc)], ['app.py -> libs/pkg/mod.py'])
})

test('目录列举失败时安静跳过该目录，其余文件正常索引', async () => {
  const dir = makeProject({
    'app.js': 'export const b = 1\n',
    'broken/inner.js': 'export const c = 1\n',
  })
  const doc = await buildIndex(failingListFs(dir, 'broken'), dir)
  // broken/ 的列举抛错：walk 捕获后跳过，app.js 仍被索引、不抛错
  assert.deepEqual(doc.files.map(f => f.path), ['app.js'])
})

test('清单读取失败时置 null 降级，不阻断索引', async () => {
  const dir = makeProject({
    'package.json': '{ "name": "readfail", "version": "1.0.0" }\n',
    'app.js': 'export const d = 1\n',
  })
  const doc = await buildIndex(failingReadFs(dir, 'package.json'), dir)
  // package.json 读取失败：无技术栈 projectName，但源码索引不受影响
  assert.deepEqual(doc.files.map(f => f.path), ['app.js'])
  assert.notEqual(doc.stack.projectName, 'readfail')
})
