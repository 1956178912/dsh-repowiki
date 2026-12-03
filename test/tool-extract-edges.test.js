/**
 * repowiki-extract 的边缘分支（覆盖率批次）：render 矩阵、卡片防护纯函数、
 * 重试语义（坏输出重试成功/skip 不重试）、源码截断提示与 bad-slug 守卫。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import * as nodefs from 'node:fs'
import * as path from 'node:path'
import * as os from 'node:os'
import { makeFakeFs } from './fake-fs.mjs'
import { repowikiExtractTool, cardIsFresh, cardIsProtected, countOrphaned } from '../src/tool-extract.js'
import { repowikiIndexTool } from '../src/tool-index.js'

process.env.LANG = 'en'

const fakeExec = { signal: new AbortController().signal, agent: { id: 'owner' } }
const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-extract-edge-'))
const tool = repowikiExtractTool({ fs: makeFakeFs(dir), workingDirectory: { get: () => dir } })

/** 建最小项目（符号数过阈值）并索引。 */
async function setupProject(customDir) {
  const root = customDir ?? nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-extract-edge-run-'))
  nodefs.writeFileSync(path.join(root, 'a.ts'),
    'export function parse() {}\nexport function format() {}\nexport class Parser {}\nexport class Lexer {}\n')
  await repowikiIndexTool({ fs: makeFakeFs(root), workingDirectory: { get: () => root } }).execute({}, fakeExec)
  return root
}

/** 假子代理 ctx（byLabel 支持函数形式按次数返回不同结果）。 */
function makeCtx(rootDir, byLabel) {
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
        return { result: Promise.resolve(value ?? { structured: undefined, stopReason: 'unhandled-label' }), dispose: async () => {} }
      },
    },
  }
  return { ctx, activationSpecs }
}

/** 可用结构化卡片（满足 isUsableCard 的全部必填字段）。 */
function goodCard(overrides = {}) {
  return {
    path: 'a.ts', title: 'Parse Module', summary: 'parsing helpers',
    purpose: '提供解析与格式化能力', keySymbols: [], pitfalls: [], relatedModules: [], tags: [],
    skip: false,
    ...overrides,
  }
}

test('cardIsFresh/cardIsProtected/countOrphaned：防护纯函数边界', () => {
  assert.equal(cardIsFresh({ digest: 'd1' }, { meta: { sourceDigest: 'd1' } }), true, 'digest 一致为新鲜')
  assert.equal(cardIsFresh({ digest: 'd1' }, { meta: { sourceDigest: 'd2' } }), false, 'digest 变化不新鲜')
  assert.equal(cardIsFresh({ digest: 'd1' }, undefined), false, '无旧卡片不新鲜')
  assert.equal(cardIsFresh(undefined, { meta: { sourceDigest: 'd1' } }), false, '无 digest 不新鲜')
  assert.equal(cardIsProtected({ meta: { manuallyEdited: true } }), true)
  assert.equal(cardIsProtected({ meta: { manuallyEdited: false } }), false)
  assert.equal(cardIsProtected(undefined), false)
  const existing = new Map([['a.ts', { meta: {}, path: 'a.ts' }], ['gone.ts', { meta: {}, path: 'gone.ts' }]])
  assert.equal(countOrphaned(existing, [{ path: 'a.ts' }]), 1, '源文件消失的卡片为孤儿')
  assert.equal(countOrphaned(existing, [{ path: 'a.ts' }, { path: 'gone.ts' }]), 0)
})

test('render：计数与提示分支矩阵', () => {
  const text = (value) => tool.output.render({}, value)[0].text
  const base = {
    root: '/r', cardsDir: '.dsh-repowiki/cards/en', locale: 'en', concurrency: 1, attempts: 1,
    extracted: 1, skippedExisting: 2, skippedManual: 3, skippedSimple: 4, orphaned: 0,
    failed: [], retried: 0, capped: false, durationMs: 10,
  }
  const simple = text(base)
  assert.ok(simple.includes('Extracted 1 card(s)'), '抽取计数')
  assert.ok(simple.includes('Skipped: 2 unchanged, 3 manually edited, 4 trivial.'), '跳过行')
  assert.ok(simple.includes('No failures.'), '无失败行')
  assert.ok(!simple.includes('concurrency'), '并发 1 不标注')
  assert.ok(!simple.includes('retry'), '无重试不标注')
  assert.ok(!simple.includes('Orphaned'), '无孤儿不标注')
  assert.ok(!simple.includes('Capped'), '未封顶不标注')

  const rich = text({
    ...base, concurrency: 4, retried: 2, orphaned: 5, capped: true,
    failed: [{ path: 'b.ts', reason: 'source unreadable' }],
    byLocale: [
      { locale: 'en', extracted: 1, skippedExisting: 1, skippedManual: 1, skippedSimple: 1, orphaned: 0, failed: [] },
      { locale: 'zh', extracted: 2, skippedExisting: 0, skippedManual: 0, skippedSimple: 0, orphaned: 0, failed: [{ path: 'c.ts', reason: 'bad' }] },
    ],
  })
  assert.ok(rich.includes('with concurrency 4'), '并发标注')
  assert.ok(rich.includes('2 retry attempt(s)'), '重试标注')
  assert.ok(rich.includes('Orphaned cards (source file gone): 5.'), '孤儿标注')
  assert.ok(rich.includes('Failed: b.ts (source unreadable)'), '失败明细')
  assert.ok(rich.includes('Capped: more files remain for later runs.'), '封顶标注')
  assert.ok(rich.includes('Per locale: en 1 extracted / 1 unchanged / 1 manual / 1 trivial; zh 2 extracted / 0 unchanged / 0 manual / 0 trivial / 1 failed'), '多 locale 明细')

  const singleLocale = text({ ...base, byLocale: [{ locale: 'en', extracted: 1, skippedExisting: 0, skippedManual: 0, skippedSimple: 0, orphaned: 0, failed: [] }] })
  assert.ok(!singleLocale.includes('Per locale:'), '单 locale 不输出明细')
})

test('重试语义：首次坏输出、第二次成功（retried 计数）', async () => {
  const root = await setupProject()
  let call = 0
  const { ctx, activationSpecs } = makeCtx(root, {
    'repowiki-extract': () => {
      call += 1
      return call === 1 ? { structured: undefined, stopReason: 'bad-output' } : { structured: goodCard(), stopReason: 'done' }
    },
  })
  const result = await repowikiExtractTool(ctx).execute({ attempts: 3 }, fakeExec)
  assert.equal(result.extracted, 1, '第二次成功抽取')
  assert.equal(result.retried, 1, '重试一次')
  assert.equal(activationSpecs.length, 2, '派发两次')
  assert.equal(call, 2)
})

test('重试语义：subagent 明确 skip 不重试', async () => {
  const root = await setupProject()
  let call = 0
  const { ctx, activationSpecs } = makeCtx(root, {
    'repowiki-extract': () => {
      call += 1
      return { structured: { skip: true, reason: 'too simple' }, stopReason: 'done' }
    },
  })
  const result = await repowikiExtractTool(ctx).execute({ attempts: 3 }, fakeExec)
  assert.equal(result.extracted, 0, 'skip 不产出卡片')
  assert.equal(result.retried, 0, 'skip 不重试')
  assert.equal(activationSpecs.length, 1, '只派发一次')
  assert.ok(result.failed.length >= 1, 'skip 计入 failed')
  assert.match(result.failed[0].reason, /skip|usable/i, 'skip 的失败原因可读')
})

test('源码截断：超大源文件 prompt 带截断提示', async () => {
  const root = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-extract-trunc-'))
  nodefs.writeFileSync(path.join(root, 'big.ts'),
    'export function one() {}\nexport function two() {}\nexport class Three {}\nexport class Four {}\n'
      + '// filler\n'.repeat(5000))
  await repowikiIndexTool({ fs: makeFakeFs(root), workingDirectory: { get: () => root } }).execute({}, fakeExec)
  const { ctx, activationSpecs } = makeCtx(root, {
    'repowiki-extract': () => ({ structured: goodCard({ path: 'big.ts' }), stopReason: 'done' }),
  })
  const result = await repowikiExtractTool(ctx).execute({}, fakeExec)
  assert.equal(result.extracted, 1)
  const promptText = activationSpecs[0].prompt[0]?.text ?? ''
  assert.ok(promptText.includes('source is truncated'), '派发 prompt 含截断标记')
})

test('bad-slug：纯非 ASCII 文件名无法生成稳定卡片名', async () => {
  const root = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-extract-slug-'))
  // 纯非 ASCII 基名：cardSlug 去掉扩展名与连字符后为空串
  // （符号名保持 ASCII——提取器按 ASCII 标识符提取，符号数仍过阈值）
  nodefs.writeFileSync(path.join(root, '测试.ts'),
    'export function parse() {}\nexport function format() {}\nexport class Parser {}\nexport class Lexer {}\n')
  await repowikiIndexTool({ fs: makeFakeFs(root), workingDirectory: { get: () => root } }).execute({}, fakeExec)
  const { ctx } = makeCtx(root, {
    'repowiki-extract': () => ({ structured: goodCard({ path: '测试.ts' }), stopReason: 'done' }),
  })
  const result = await repowikiExtractTool(ctx).execute({}, fakeExec)
  assert.ok(result.failed.some((f) => f.path === '测试.ts' && /slug/.test(f.reason)), 'bad-slug 计入 failed 且原因含 slug')
})
