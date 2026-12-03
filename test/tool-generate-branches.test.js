/**
 * repowiki-generate 渲染矩阵与生成防御补测。
 *
 * tool-llm.test.js 覆盖 execute 主路径（卡片→主题页→写盘→清单、增量短路、
 重复 slug、失败隔离与重试）；本文件补齐两类未触达分支：
 *   1. output.render 的条件矩阵（fresh 跳过的三种引用指纹状态、生成行
 *      的 retried/failed/renamed/orphaned/truncated/drift/untracked/
 *      aborted/byLocale 子行与 hint 退化）——render 为纯函数，喂合成值；
 *   2. execute 的生成防御（基线缺失/非法 JSON、源码不可读、卡片
 *      frontmatter 缺 sourceDigest/tags、子代理页面无 sections、子代理
 *      缺 stopReason 或抛无 message 错误、无索引时的空结果、写盘前取消
 *      的部分写入语义、wiki 目标路径不可写时的逐页失败与清单失败、
 *      清单指纹一致但缺架构页时不短路）。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import * as nodefs from 'node:fs'
import * as path from 'node:path'
import * as os from 'node:os'
import { makeFakeFs } from './fake-fs.mjs'
import { repowikiIndexTool } from '../src/tool-index.js'
import { repowikiExtractTool } from '../src/tool-extract.js'
import { repowikiGenerateTool, sanitizeSources } from '../src/tool-generate.js'
import { writeCard } from '../src/knowledge.js'
import { encodeFrontmatter } from '../src/util.js'

/** 假卡片（满足 cardOutputSchema）。 */
const fakeCard = () => ({
  title: '测试卡片', summary: '概要', purpose: '职责',
  keySymbols: [{ name: 'main', kind: 'function', note: '入口' }],
  pitfalls: [], relatedModules: [], tags: ['demo'], skip: false,
})

/**
 * 假 ctx：fs 介质为临时项目目录，subagents 按 label 分派契约级 stub。
 * @param {string} rootDir - 介质根。
 * @param {Record<string, object|Function>} [byLabel] - label → 子代理结果。
 * @returns {{ctx:object, activationSpecs:Array}} ctx 与派发规格记录。
 */
function makeCtx(rootDir, byLabel = {}) {
  const activationSpecs = []
  const ctx = {
    fs: makeFakeFs(rootDir),
    tools: { register: () => () => {} },
    workingDirectory: { get: () => rootDir },
    subagents: {
      async startActivation(spec) {
        activationSpecs.push(spec)
        const entry = byLabel[spec.label]
        const value = typeof entry === 'function' ? entry(spec) : entry
        return {
          result: Promise.resolve(value ?? { structured: undefined, stopReason: 'unhandled-label' }),
          dispose: async () => {},
        }
      },
    },
  }
  return { ctx, activationSpecs }
}

/** 建一个含两个源文件的临时项目目录。 */
function makeProjectDir() {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-gen-br-'))
  nodefs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'demo' }))
  nodefs.writeFileSync(path.join(dir, 'a.ts'),
    'export function parse() {}\nexport function format() {}\nexport class Parser {}\n')
  nodefs.writeFileSync(path.join(dir, 'b.ts'),
    'export function build() {}\nexport class Builder {}\n')
  return dir
}

/** 索引 + ctx 脚手架。 */
async function makeIndexedCtx(byLabel) {
  const dir = makeProjectDir()
  const made = makeCtx(dir, byLabel)
  await repowikiIndexTool(made.ctx).execute({}, { signal: new AbortController().signal, agent: { id: 'owner' } })
  return { ...made, dir }
}

/** extract 路径的假子代理结果。 */
const extractResult = () => ({ structured: fakeCard(), stopReason: 'complete' })

/** generate 路径的假子代理结果。 */
const generateResult = (pages) => ({ structured: { pages }, stopReason: 'complete' })

/** 带 controller 的 exec（取消语义测试用）。 */
const controlledExec = () => {
  const ac = new AbortController()
  return { ac, exec: { signal: ac.signal, agent: { id: 'owner' } } }
}

/**
 * 渲染合成值基线（覆盖 render 访问的字段，用例按需覆写）。
 * @returns {object} 结果对象。
 */
function baseValue() {
  return {
    root: '/p', wikiDir: '/p/.dsh-repowiki/wiki/zh', locale: 'zh', locales: ['zh'],
    pages: ['overview'], cardsRead: 2, memoriesRead: 0, durationMs: 9,
  }
}

// ---------------------------------------------------------------------------
// render：fresh 跳过的三种引用指纹状态
// ---------------------------------------------------------------------------

test('repowiki-generate render：fresh 跳过时披露引用指纹状态', () => {
  const tool = repowikiGenerateTool({})
  const noDigests = tool.output.render({}, {
    ...baseValue(), skippedFresh: true,
    citationCoverage: { total: 0, tracked: 0, untracked: 0, hasDigests: false, reasons: {} },
  })[0].text
  assert.match(noDigests, /Wiki is up to date: 1 page\(s\) .*no model call was made \(cards and accepted memory unchanged; manifest has no citation digests\)\. Pass force=true to re-synthesize\./)
  const verified = tool.output.render({}, {
    ...baseValue(), skippedFresh: true,
    citationCoverage: { total: 3, tracked: 3, untracked: 0, hasDigests: true, reasons: {} },
  })[0].text
  assert.match(verified, /cited sources verified\)/)
  const partial = tool.output.render({}, {
    ...baseValue(), skippedFresh: true,
    citationCoverage: {
      total: 4, tracked: 1, untracked: 3, hasDigests: true,
      reasons: { unreadable: 1, range: 2, cap: 0, unknown: 0 },
    },
  })[0].text
  assert.match(partial, /1\/4 cited source\(s\) verified; 3 have no content digest \(1 unreadable, 2 invalid range\)/)
  const noCoverage = tool.output.render({}, { ...baseValue(), skippedFresh: true })[0].text
  assert.match(noCoverage, /manifest has no citation digests\)/)
})

// ---------------------------------------------------------------------------
// render：生成行的子行矩阵
// ---------------------------------------------------------------------------

test('repowiki-generate render：生成行含全部子行与多语言汇总', () => {
  const text = repowikiGenerateTool({}).output.render({}, {
    ...baseValue(),
    pages: ['overview', 'architecture'],
    retried: 1,
    failed: [{ slug: 'broken', reason: 'write failed' }],
    renamed: [{ from: 'dup', to: 'dup-2' }],
    orphaned: ['legacy'],
    cardsTruncated: 3,
    citationDrift: 2,
    citationCoverage: {
      total: 5, tracked: 2, untracked: 3, hasDigests: true,
      reasons: { unreadable: 0, range: 1, cap: 2, unknown: 0 },
    },
    aborted: true,
    byLocale: [
      { locale: 'zh', pages: ['overview'], failed: [{ slug: 'x' }], hint: '部分失败' },
      { locale: 'en', pages: [], failed: [] },
    ],
  })[0].text
  assert.match(text, /Generated 2 wiki page\(s\) from 2 card\(s\) and 0 accepted memory entrie\(s\) in 9ms → .*: overview, architecture \(1 retry\(ies\)\)/)
  assert.match(text, /1 page\(s\) failed: broken \(write failed\)/)
  assert.match(text, /Renamed duplicate slugs: dup→dup-2/)
  assert.match(text, /Orphaned pages \(not in this run\): legacy/)
  assert.match(text, /3 card\(s\) were omitted from the prompt \(cap reached\)\./)
  assert.match(text, /2 cited source\(s\) changed since the last wiki; re-synthesized\./)
  assert.match(text, /2\/5 cited source\(s\) have content digests; 3 untracked \(1 invalid range, 2 over read cap\); drift checks skip them\./)
  assert.match(text, /Cancelled: remaining pages were not written\./)
  assert.match(text, /Per locale: zh 1 page\(s\), 1 failed \(部分失败\); en 0 page\(s\)/)

  const minimal = repowikiGenerateTool({}).output.render({}, {
    ...baseValue(), pages: ['overview'],
  })[0].text
  assert.equal(minimal, `Generated 1 wiki page(s) from 2 card(s) and 0 accepted memory entrie(s) in 9ms → /p/.dsh-repowiki/wiki/zh: overview`)
})

test('repowiki-generate render：untracked 原因缺失时标注 reason unknown', () => {
  const text = repowikiGenerateTool({}).output.render({}, {
    ...baseValue(),
    citationCoverage: { total: 2, tracked: 1, untracked: 1, hasDigests: true, reasons: {} },
  })[0].text
  assert.match(text, /1\/2 cited source\(s\) have content digests; 1 untracked \(reason unknown\); drift checks skip them\./)
})

test('repowiki-generate render：无页面且无失败时退化为 hint', () => {
  const tool = repowikiGenerateTool({})
  const withHint = tool.output.render({}, { ...baseValue(), pages: [], hint: 'No cards found.' })[0].text
  assert.equal(withHint, 'No cards found.')
  const noHint = tool.output.render({}, { ...baseValue(), pages: [] })[0].text
  assert.equal(noHint, 'No pages generated.')
  const failedOnly = tool.output.render({}, {
    ...baseValue(), pages: [],
    failed: [{ slug: 'broken', reason: 'write failed' }],
  })[0].text
  assert.match(failedOnly, /Generated 0 wiki page\(s\).*: \(none\)/)
  assert.match(failedOnly, /1 page\(s\) failed: broken \(write failed\)/)
})

// ---------------------------------------------------------------------------
// sanitizeSources：不可信输入的边界（导出函数直接测）
// ---------------------------------------------------------------------------

test('sanitizeSources：非数组输入与非字符串条目被丢弃', () => {
  assert.deepEqual(sanitizeSources('not-an-array', new Set(['a.ts'])), [])
  assert.deepEqual(sanitizeSources([null, 42, {}, '', '   ', 'a.ts'], new Set(['a.ts'])), ['a.ts'])
})

test('sanitizeSources：超长条目、反引号包裹与去重、上限截断', () => {
  const known = new Set(['a.ts', 'b.ts'])
  const overlong = `${'x'.repeat(200)}.ts`
  assert.deepEqual(sanitizeSources([overlong, '`a.ts`', 'a.ts', 'a.ts#L1', 'a.ts#L1'], known),
    ['a.ts', 'a.ts#L1'], '反引号被剥离、重复引用只留一份')
  const capped = sanitizeSources(Array.from({ length: 20 }, (_, i) => `a.ts#L${i + 1}`), known)
  assert.equal(capped.length, 12, '每_section 引用上限 MAX_SOURCES_PER_SECTION=12')
})

test('sanitizeSources：未知路径一律剔除', () => {
  assert.deepEqual(sanitizeSources(['../escape.ts', '/abs.ts', 'a.ts'], new Set(['a.ts'])), ['a.ts'])
})

// ---------------------------------------------------------------------------
// execute：基线与源码读取防御
// ---------------------------------------------------------------------------

test('repowiki-generate execute：基线缺失/非法 JSON 与源码不可读不阻断生成', async () => {
  const { ctx, dir } = await makeIndexedCtx({ 'repowiki-extract': extractResult() })
  const exec = controlledExec().exec
  await repowikiExtractTool(ctx).execute({ locale: 'zh' }, exec)

  // 无基线文件：架构页照常生成
  const fresh = await repowikiGenerateTool(ctx).execute({ locale: 'zh' }, exec)
  assert.ok(fresh.pages.includes('architecture'), '无基线时架构页仍生成')

  // 基线为非法 JSON：生成不崩，架构页仍在
  nodefs.writeFileSync(path.join(dir, '.dsh-repowiki/arch-baseline.json'), '{ broken')
  const again = await repowikiGenerateTool(ctx).execute({ locale: 'zh', force: true }, exec)
  assert.ok(again.pages.includes('architecture'), '坏基线不阻断架构页')

  // 引用源码被删（索引后删除）：生成不崩
  nodefs.rmSync(path.join(dir, 'a.ts'))
  const once = await repowikiGenerateTool(ctx).execute({ locale: 'zh', force: true }, exec)
  assert.ok(once.pages.includes('architecture'), '源码不可读不阻断生成')
})

test('repowiki-generate execute：卡片 frontmatter 缺 sourceDigest/tags 仍可生成', async () => {
  const { ctx, dir } = await makeIndexedCtx({
    'repowiki-generate': generateResult([{ title: '概览', slug: 'overview', overview: 'x', sections: [], mermaid: '' }]),
  })
  // 手写卡片：无 sourceDigest、无 tags 字段（旧卡片/手工卡片形态）
  await writeCard(ctx.fs, dir, 'a.ts', 'zh', `${encodeFrontmatter({
    schemaVersion: 1, path: 'a.ts', lang: 'typescript', locale: 'zh',
    title: '解析器', manuallyEdited: false, generatedAt: 'now',
  })}\n# 解析器\n`)
  const out = await repowikiGenerateTool(ctx).execute({
    locale: 'zh',
  }, { signal: new AbortController().signal, agent: { id: 'owner' } })
  assert.ok(out.pages.includes('architecture'))
  assert.equal(out.hint, undefined, '空指纹卡片不影响生成结果')
})

// ---------------------------------------------------------------------------
// execute：子代理输出的防御
// ---------------------------------------------------------------------------

test('repowiki-generate execute：子代理页面无 sections 时不崩', async () => {
  const { ctx } = await makeIndexedCtx({
    'repowiki-extract': extractResult(),
    'repowiki-generate': generateResult([{ title: '无章节', slug: 'plain', overview: '只有概览。', mermaid: '' }]),
  })
  await repowikiExtractTool(ctx).execute({ locale: 'zh' }, { signal: new AbortController().signal, agent: { id: 'owner' } })
  const out = await repowikiGenerateTool(ctx).execute({ locale: 'zh' }, { signal: new AbortController().signal, agent: { id: 'owner' } })
  assert.ok(out.pages.includes('plain'), '无 sections 的页面正常写入')
})

test('repowiki-generate execute：子代理缺 stopReason 时按 unknown 记 hint', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-gen-noidx-'))
  nodefs.mkdirSync(path.join(dir, '.dsh-repowiki/knowledge/zh'), { recursive: true })
  await writeCard(makeFakeFs(dir), dir, 'a.ts', 'zh', `${encodeFrontmatter({
    schemaVersion: 1, path: 'a.ts', lang: 'typescript', locale: 'zh',
    sourceDigest: 'x', title: '解析器', tags: [], manuallyEdited: false, generatedAt: 'now',
  })}\n# 解析器\n`)
  // 无索引：架构页不追加，主题页为空 → 空结果路径
  const { ctx } = makeCtx(dir, { 'repowiki-generate': {} })
  const out = await repowikiGenerateTool(ctx).execute({ locale: 'zh' }, { signal: new AbortController().signal, agent: { id: 'owner' } })
  assert.deepEqual(out.pages, [])
  assert.match(out.hint, /Wiki synthesis ended \(unknown\) without pages\./)
  const text = repowikiGenerateTool(ctx).output.render({}, out)[0].text
  assert.match(text, /Wiki synthesis ended \(unknown\) without pages\./)
})

test('repowiki-generate execute：子代理抛无 message 错误时记 unknown error', async () => {
  const { ctx } = await makeIndexedCtx({ 'repowiki-extract': extractResult() })
  const exec = { signal: new AbortController().signal, agent: { id: 'owner' } }
  await repowikiExtractTool(ctx).execute({ locale: 'zh' }, exec)
  // 先用正常 stub 完成抽取，再覆写为抛无 message 异常的形态
  ctx.subagents.startActivation = async () => { throw {} }
  // 捕获 err.message 为 undefined 的异常形态：主题合成失败但确定性架构页仍生成
  const out = await repowikiGenerateTool(ctx).execute({ locale: 'zh', attempts: 1 }, exec)
  assert.ok(out.pages.includes('architecture'), '主题失败不阻断架构页')
  assert.match(out.hint, /Wiki synthesis failed: unknown error/)
})

// ---------------------------------------------------------------------------
// execute：写盘防御
// ---------------------------------------------------------------------------

test('repowiki-generate execute：写盘前取消只留空盘与可读 hint', async () => {
  const { ac, exec } = controlledExec()
  const { ctx, dir } = await makeIndexedCtx({
    'repowiki-extract': extractResult(),
    'repowiki-generate': (spec) => {
      if (spec.label === 'repowiki-generate') {
        ac.abort()
        return generateResult([{ title: '概览', slug: 'overview', overview: 'x', sections: [], mermaid: '' }])
      }
      return extractResult()
    },
  })
  await repowikiExtractTool(ctx).execute({ locale: 'zh' }, exec)
  const out = await repowikiGenerateTool(ctx).execute({ locale: 'zh' }, exec)
  assert.equal(out.aborted, true)
  assert.deepEqual(out.pages, [], '取消时一页都未写')
  assert.deepEqual(out.orphaned, [], '取消时不推断孤儿页')
  assert.match(out.hint, /Cancelled during zh: \d+ page\(s\) not written\./)
  const text = repowikiGenerateTool(ctx).output.render({}, out)[0].text
  assert.match(text, /Cancelled during zh: \d+ page\(s\) not written\./)
  assert.ok(!nodefs.existsSync(path.join(dir, '.dsh-repowiki/wiki/zh/overview.md')))
})

test('repowiki-generate execute：wiki 目录不可写时逐页失败并记清单失败', async () => {
  const { ctx, dir } = await makeIndexedCtx({
    'repowiki-extract': extractResult(),
    'repowiki-generate': generateResult([{ title: '概览', slug: 'overview', overview: 'x', sections: [], mermaid: '' }]),
  })
  await repowikiExtractTool(ctx).execute({ locale: 'zh' }, { signal: new AbortController().signal, agent: { id: 'owner' } })
  // wiki/zh 是文件而非目录：写页面与写清单都会失败，逐页隔离不崩
  nodefs.mkdirSync(path.join(dir, '.dsh-repowiki/wiki'), { recursive: true })
  nodefs.writeFileSync(path.join(dir, '.dsh-repowiki/wiki/zh'), 'not a directory')
  const out = await repowikiGenerateTool(ctx).execute({ locale: 'zh' }, { signal: new AbortController().signal, agent: { id: 'owner' } })
  assert.ok(out.failed.some(f => f.slug === '_index.json'), '清单写失败单独记一条')
  assert.ok(out.failed.length > 1, '页面写失败逐页记录')
})

// ---------------------------------------------------------------------------
// execute：增量短路的缺页缺口
// ---------------------------------------------------------------------------

test('repowiki-generate execute：清单指纹一致但缺架构页时不短路', async () => {
  const { ctx } = await makeIndexedCtx({ 'repowiki-extract': extractResult() })
  const exec = { signal: new AbortController().signal, agent: { id: 'owner' } }
  await repowikiExtractTool(ctx).execute({ locale: 'zh' }, exec)
  const generate = repowikiGenerateTool(ctx)
  await generate.execute({ locale: 'zh' }, exec)

  // 指纹全部一致，仅把架构页从清单里抹掉：升级补页语义要求重新生成
  const manifestPath = path.join(ctx.workingDirectory.get(), '.dsh-repowiki/wiki/zh/_index.json')
  const manifest = JSON.parse(nodefs.readFileSync(manifestPath, 'utf8'))
  manifest.pages = manifest.pages.filter(p => p.slug !== 'architecture')
  nodefs.writeFileSync(manifestPath, JSON.stringify(manifest))

  const again = await generate.execute({ locale: 'zh' }, exec)
  assert.equal(again.skippedFresh, undefined, '缺架构页不得短路')
  assert.ok(again.pages.includes('architecture'), '架构页被补回')
})
