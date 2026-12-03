/**
 * repowiki-context 的补缺分支（覆盖率批次第二批）：repo-map 兜底、
 * budget/limit 钳制、警告分支、render 降级与 usages 未解析守卫。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import * as nodefs from 'node:fs'
import * as path from 'node:path'
import * as os from 'node:os'
import { makeFakeFs } from './fake-fs.mjs'
import { repowikiContextTool } from '../src/tool-context.js'
import { repowikiIndexTool } from '../src/tool-index.js'

process.env.LANG = 'en'

const fakeExec = { signal: new AbortController().signal, agent: { id: 'owner' } }

/** 建含循环（a↔b）与独立文件的索引项目。 */
async function setupTool() {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-ctx-x-'))
  nodefs.mkdirSync(path.join(dir, 'src'), { recursive: true })
  nodefs.writeFileSync(path.join(dir, 'src/a.ts'),
    "import { b } from './b';\nexport function a() { b() }\n")
  nodefs.writeFileSync(path.join(dir, 'src/b.ts'),
    "import { a } from './a';\nexport function b() { a() }\n")
  nodefs.writeFileSync(path.join(dir, 'src/c.ts'), 'export function c() { return 1 }\n')
  const ctx = { fs: makeFakeFs(dir), workingDirectory: { get: () => dir } }
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  return { dir, tool: repowikiContextTool(ctx) }
}

test('repo-map 兜底：无锚点且查询无命中时按静态 import 图给起点', async () => {
  const { tool } = await setupTool()
  const out = await tool.execute({ query: 'zzz-no-such-concept-anywhere' }, fakeExec)
  assert.ok(out.indexed)
  assert.equal(out.fallback, 'repo-map', '回退标记')
  assert.ok(out.hint?.includes('No indexed file matched'), '回退说明进入 hint')
  assert.ok(out.text.includes('Repo-map fallback'), '兜底警告渲染进文本包')
  assert.ok(out.files.length > 0, '仍有选中文件')
  assert.ok(out.files.every((f) => f.score === 0), '兜底文件 score 为 0')
})

test('repo-map 不兜底：给了符号锚点（即使全部未命中）', async () => {
  const { tool } = await setupTool()
  const out = await tool.execute({
    query: 'zzz-no-such-concept-anywhere',
    symbols: 'noSuchSymbol',
  }, fakeExec)
  assert.equal(out.fallback, undefined, '有锚点时不兜底（无 fallback 键）')
  assert.ok(out.unmatchedSymbols.includes('noSuchSymbol'), '未匹配符号锚点披露')
})

test('budget 钳制：超上下限与非整数回退', async () => {
  const { tool } = await setupTool()
  const tiny = await tool.execute({ query: 'import cycle', budget: 1 }, fakeExec)
  assert.equal(tiny.budget, 2000, 'budget 1 抬到下限 2000')
  const huge = await tool.execute({ query: 'import cycle', budget: 999999 }, fakeExec)
  assert.equal(huge.budget, 40000, 'budget 超上限压到 40000')
  const floored = await tool.execute({ query: 'import cycle', budget: 5500.9 }, fakeExec)
  assert.equal(floored.budget, 5500, '非整数向下取整')
  const bad = await tool.execute({ query: 'import cycle', budget: 'big' }, fakeExec)
  assert.equal(bad.budget, 12000, '非数字回退默认 12000')
})

test('limit 钳制：上限 12、下限 1、非整数取整', async () => {
  const { tool } = await setupTool()
  const over = await tool.execute({ query: 'import', limit: 99 }, fakeExec)
  assert.ok(over.files.length <= 12, 'limit 99 钳到 12')
  const tiny = await tool.execute({ query: 'import', limit: 0 }, fakeExec)
  assert.ok(tiny.files.length >= 1, 'limit 0 抬到 1')
  const floored = await tool.execute({ query: 'import', limit: 2.9 }, fakeExec)
  assert.ok(floored.files.length <= 2, 'limit 2.9 取整到 2')
})

test('循环组进入关系渲染（sample 或 files 形态）', async () => {
  const { tool } = await setupTool()
  const out = await tool.execute({ paths: 'src/a.ts' }, fakeExec)
  assert.ok(out.relations, '静态关系段存在')
  const cycleLine = (out.renderLines ?? []).find((line) => line.startsWith('cycle ('))
  // 关系渲染经 renderLines 或 execute 的文本段；assert 文本输出含 cycle
  const text = tool.output.render({}, out)[0].text
  assert.ok(/cycle \(\d+ files\)/.test(text) || cycleLine, '循环组进入渲染文本')
})

test('源码索引后被删：索引证据保留并披露不可读', async () => {
  const { dir, tool } = await setupTool()
  nodefs.unlinkSync(path.join(dir, 'src', 'c.ts'))
  const out = await tool.execute({ paths: 'src/c.ts' }, fakeExec)
  assert.equal(out.indexed, true)
  // 索引仍登记 c.ts（文件条目未随删除重建），读取源码失败显式披露
  assert.ok(out.text.includes('Source unreadable: src/c.ts'), '不可读源码的文件单列警告')
})

test('usages=true 但符号锚点未解析时不产出使用点', async () => {
  const { tool } = await setupTool()
  const out = await tool.execute({ symbols: 'nopeSymbol', usages: true }, fakeExec)
  assert.equal('usages' in out, false, '无解析锚点时不输出 usages 段')
  assert.equal('usagesSkipped' in out, false)
})

test('render：降级与截断标注', () => {
  const tool = repowikiContextTool({ fs: { existsSync: () => false }, workingDirectory: { get: () => '/tmp' } })
  const hint = tool.output.render({}, { indexed: false, hint: 'no index' })[0].text
  assert.equal(hint, 'no index', '未索引输出 hint')
  const noText = tool.output.render({}, { indexed: true })[0].text
  assert.ok(noText.includes('No usable index'), '缺 text 时用降级文案')
  const pack = tool.output.render({}, {
    indexed: true, text: 'evidence', usedChars: 100, budget: 2000,
    files: [{}], snippets: [], documents: [], truncated: true, hint: 'partial',
  })[0].text
  assert.ok(pack.includes('Context pack: 100/2000 chars'), '包统计行')
  assert.ok(pack.includes('(bounded)'), '截断标注')
  assert.ok(pack.endsWith('partial'), 'hint 追加')
})
