/**
 * 卡片工具的搜索路径边缘：docs/all 目标、hybrid 重排、includeMemory
 * 记忆消费、presentResult/presentCall 摘要。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import * as nodefs from 'node:fs'
import * as path from 'node:path'
import * as os from 'node:os'
import { makeFakeFs } from './fake-fs.mjs'
import { repowikiCardsTool } from '../src/tool-cards.js'
import { repowikiIndexTool } from '../src/tool-index.js'
import { repowikiEditTool } from '../src/tool-edit.js'
import { writeMemory, setMemoryStatus } from '../src/memory.js'

// 固定环境语言，避免测试机 LANG 不同导致 locale fallback 分支漂移
process.env.LANG = 'en'

/** 最小 ctx。 */
function makeCtx(dir) {
  return { fs: makeFakeFs(dir), workingDirectory: { get: () => dir } }
}

/** 最小 exec。 */
const fakeExec = { signal: new AbortController().signal, agent: { id: 'owner' } }

/** 建最小双文件项目并索引。 */
async function setupTool() {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-cards-edge-'))
  nodefs.mkdirSync(path.join(dir, 'src'), { recursive: true })
  nodefs.writeFileSync(path.join(dir, 'src/core.ts'), 'export function foo() {}\n')
  nodefs.writeFileSync(path.join(dir, 'src/app.ts'),
    "import { foo } from './core';\nexport function run() { foo(); }\n")
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  return { dir, ctx, tool: repowikiCardsTool(ctx) }
}

test('repowiki-cards：target=docs 走 BM25 正文检索，空查询给出提示', async () => {
  const { dir, ctx, tool } = await setupTool()
  await repowikiEditTool(ctx).execute({
    action: 'create', path: 'src/core.ts', title: 'Foo Core', body: 'foo helper for the parse pipeline', locale: 'en',
  }, fakeExec)

  const hit = await tool.execute({ target: 'docs', query: 'parse pipeline' }, fakeExec)
  assert.equal(hit.target, 'docs')
  assert.ok(hit.knowledge.some(doc => doc.path === 'src/core.ts'), '卡片正文被 BM25 命中')
  assert.ok(hit.knowledgeTotal >= 1)

  const empty = await tool.execute({ target: 'docs' }, fakeExec)
  assert.deepEqual(empty.knowledge, [])
  assert.match(empty.hint, /query is required for docs search/)
})

test('repowiki-cards：target=all 同时给符号与文档命中', async () => {
  const { dir, ctx, tool } = await setupTool()
  await repowikiEditTool(ctx).execute({
    action: 'create', path: 'src/core.ts', title: 'Foo Core', body: 'foo helper for the parse pipeline', locale: 'en',
  }, fakeExec)
  const out = await tool.execute({ target: 'all', query: 'foo' }, fakeExec)
  assert.equal(out.target, 'all')
  assert.ok(out.total >= 1, '符号命中计入 total')
  assert.ok(out.knowledgeTotal >= 1, '文档命中计入 knowledgeTotal')
})

test('repowiki-cards：hybrid=true 用知识正文重排符号命中', async () => {
  const { dir, ctx, tool } = await setupTool()
  await repowikiEditTool(ctx).execute({
    action: 'create', path: 'src/app.ts', title: 'App Notes', body: 'foo foo foo usage story', locale: 'en',
  }, fakeExec)
  const out = await tool.execute({ query: 'foo', hybrid: true }, fakeExec)
  assert.equal(out.indexed, true)
  assert.equal(out.hybrid, true, 'BM25 重排生效')
  // 无查询词时 hybrid 不启用（条件要求 query 非空）
  const noQuery = await tool.execute({ hybrid: true }, fakeExec)
  assert.equal(noQuery.hybrid, false)
})

test('repowiki-cards：includeMemory 附已采信记忆并按查询过滤', async () => {
  const { dir, ctx, tool } = await setupTool()
  const fs = ctx.fs
  // 一条命中查询、一条不命中，都置为 accepted
  await writeMemory(fs, dir, { slug: 'memo-hit', locale: 'en', title: 'Foo Notes', body: 'foo pattern explained', status: 'pending' })
  await writeMemory(fs, dir, { slug: 'memo-miss', locale: 'en', title: 'Bar Notes', body: 'unrelated topic', status: 'pending' })
  await setMemoryStatus(fs, dir, 'en', 'memo-hit', 'accepted')
  await setMemoryStatus(fs, dir, 'en', 'memo-miss', 'accepted')

  const hit = await tool.execute({ query: 'foo', includeMemory: true }, fakeExec)
  assert.ok(hit.memories.some(m => m.slug === 'memo-hit'), '标题/正文命中查询的记忆被附入')
  assert.ok(!hit.memories.some(m => m.slug === 'memo-miss'), '不命中的记忆不附入')
  assert.ok(hit.memories[0].summary.length <= 200, '记忆摘要有界')

  // 空查询返回全部已采信记忆
  const all = await tool.execute({ includeMemory: true }, fakeExec)
  assert.equal(all.memories.length, 2)

  // 未开启时不附带
  const off = await tool.execute({ query: 'foo' }, fakeExec)
  assert.equal(off.memories, undefined)
})

test('repowiki-cards：presentResult 摘要与未索引回退', async () => {
  const { tool } = await setupTool()
  const out = await tool.execute({ query: 'foo' }, fakeExec)
  const summary = tool.presentResult({}, { value: out })
  assert.equal(summary.card, 'search')
  assert.match(summary.title, /result\(s\) match/)
  assert.equal(summary.truncated, false)

  const docs = await tool.execute({ target: 'docs', query: 'nothing-matchable' }, fakeExec)
  const docsSummary = tool.presentResult({}, { value: docs })
  assert.equal(docsSummary.title, 'No matches', 'docs 零命中摘要')
  assert.equal(docsSummary.total, docs.knowledgeTotal)

  assert.equal(tool.presentResult({}, { value: { indexed: false } }), undefined, '未索引回退 render 文本')
})

test('repowiki-cards：presentCall rawInput 缺省值', () => {
  const tool = repowikiCardsTool({ fs: null })
  const presented = tool.presentCall({})
  assert.equal(presented.rawInput.target, 'symbols')
  assert.equal(presented.rawInput.depth, 1)
  assert.equal(presented.rawInput.locale, 'auto')
  assert.equal(presented.rawInput.exportedOnly, false)
  assert.equal(presented.rawInput.hybrid, false)
})

test('repowiki-cards：hybrid 透传 kind/lang/module 过滤参数', async () => {
  const { tool } = await setupTool()
  const out = await tool.execute({ query: 'foo', hybrid: true, kind: 'function', lang: 'typescript', module: 'src' }, fakeExec)
  assert.equal(out.indexed, true)
  assert.equal(out.hybrid, true)
  // 过滤后仍能命中 src/core.ts 的函数符号
  assert.ok(out.matches.some(m => m.path === 'src/core.ts'))
})

test('repowiki-cards：docs 检索的 limit/offset 分页', async () => {
  const { ctx, tool } = await setupTool()
  await repowikiEditTool(ctx).execute({
    action: 'create', path: 'src/core.ts', title: 'Foo Core', body: 'foo helper one', locale: 'en',
  }, fakeExec)
  await repowikiEditTool(ctx).execute({
    action: 'create', path: 'src/app.ts', title: 'App Core', body: 'foo helper two', locale: 'en',
  }, fakeExec)
  const page = await tool.execute({ target: 'docs', query: 'foo', limit: 1, offset: 1 }, fakeExec)
  assert.equal(page.knowledge.length, 1, 'limit 1 分页')
  assert.ok(page.knowledgeTotal >= 2, 'total 报全量')
  const first = await tool.execute({ target: 'docs', query: 'foo', limit: 1 }, fakeExec)
  assert.notEqual(first.knowledge[0].path, page.knowledge[0].path, 'offset 跳过首条')
})

test('repowiki-cards：记忆摘要携带源路径字段', async () => {
  const { dir, ctx, tool } = await setupTool()
  await writeMemory(ctx.fs, dir, { slug: 'with-path', locale: 'en', title: 'Foo Notes', body: 'story', status: 'pending', path: 'src/core.ts' })
  await setMemoryStatus(ctx.fs, dir, 'en', 'with-path', 'accepted')
  const out = await tool.execute({ query: 'foo', includeMemory: true }, fakeExec)
  const memo = out.memories.find(m => m.slug === 'with-path')
  assert.equal(memo.path, 'src/core.ts', '记忆的 path 字段透传')
})

test('repowiki-cards：会话 locale 无资产时回退并提示', async () => {
  const { ctx, tool } = await setupTool()
  // 只有 zh 卡片：会话语言 en 命中回退
  await repowikiEditTool(ctx).execute({
    action: 'create', path: 'src/core.ts', title: '核心', body: 'foo 说明', locale: 'zh',
  }, fakeExec)
  const out = await tool.execute({ query: 'foo' }, fakeExec)
  assert.equal(out.locale, 'zh')
  assert.match(out.hint, /No en cards\/wiki\/memory were found; using zh instead/)
})
