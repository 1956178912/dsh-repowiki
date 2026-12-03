/**
 * repowiki-impact 工具的守卫/入参/渲染边缘路径：
 * 无 fs 抛错、显式 root、歧义降级、显式 locale、includeDocs=false、
 * depth/limit 钳制、模块级调用点、测试跳数、未解析符号、环展示形态。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import * as nodefs from 'node:fs'
import * as path from 'node:path'
import * as os from 'node:os'
import { makeFakeFs } from './fake-fs.mjs'
import { repowikiImpactTool } from '../src/tool-impact.js'
import { repowikiIndexTool } from '../src/tool-index.js'
import { repowikiEditTool } from '../src/tool-edit.js'

// 固定会话语言，避免测试机 LANG 不同影响 locale 分支
process.env.LANG = 'en'

/** 最小 ctx。 */
function makeCtx(dir) {
  return { fs: makeFakeFs(dir), workingDirectory: { get: () => dir } }
}

/** 最小 exec。 */
const fakeExec = { signal: new AbortController().signal, agent: { id: 'owner' } }

/** 建临时项目并写入若干源文件，返回项目目录。 */
function makeProject(files) {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-impact-edge-'))
  for (const [rel, text] of Object.entries(files)) {
    nodefs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
    nodefs.writeFileSync(path.join(dir, rel), text)
  }
  return dir
}

test('repowiki-impact：ctx 无 fs 时 execute 拒绝执行', async () => {
  await assert.rejects(
    () => repowikiImpactTool({}).execute({ paths: ['a.ts'] }, fakeExec),
    /ctx\.fs/,
  )
})

test('repowiki-impact：显式 root 与纯空白 root 都能定位资产根', async () => {
  const dir = makeProject({ 'src/a.ts': 'export function a1() {}\n' })
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const tool = repowikiImpactTool(ctx)

  const explicit = await tool.execute({ paths: ['src/a.ts'], root: dir }, fakeExec)
  assert.equal(explicit.indexed, true)
  assert.deepEqual(explicit.changed.map(item => item.path), ['src/a.ts'])

  // 纯空白字符串视为未提供，回退到会话工作目录
  const blank = await tool.execute({ paths: ['src/a.ts'], root: '   ' }, fakeExec)
  assert.equal(blank.indexed, true)
  assert.deepEqual(blank.changed.map(item => item.path), ['src/a.ts'])
})

test('repowiki-impact：歧义查询的降级提示列出候选路径', async () => {
  const dir = makeProject({
    'src/a.ts': 'export function a1() {}\n',
    'other/a.ts': 'export function a2() {}\n',
  })
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const tool = repowikiImpactTool(ctx)

  const out = await tool.execute({ paths: ['a.ts'] }, fakeExec)
  assert.equal(out.indexed, true)
  assert.equal(out.changed.length, 0)
  assert.match(out.hint, /No unambiguous indexed match/)
  const rendered = tool.output.render({}, out)[0].text
  assert.match(rendered, /Ambiguous: a\.ts → other\/a\.ts \| src\/a\.ts/)
})

test('repowiki-impact：显式 locale 直达（explicit），缺省时才回退', async () => {
  const dir = makeProject({ 'src/a.ts': 'export function a1() {}\n' })
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  await repowikiEditTool(ctx).execute({
    action: 'create', path: 'src/a.ts', title: '入口 A', body: '核心入口。', locale: 'zh',
  }, fakeExec)
  const tool = repowikiImpactTool(ctx)

  const explicit = await tool.execute({ paths: ['src/a.ts'], locale: 'zh' }, fakeExec)
  assert.equal(explicit.locale, 'zh')
  assert.equal(explicit.localeSource, 'explicit')
  assert.equal(explicit.cards.length, 1, '显式 zh 直达已有卡片')

  const fallback = await tool.execute({ paths: ['src/a.ts'] }, fakeExec)
  assert.equal(fallback.locale, 'zh')
  assert.equal(fallback.localeSource, 'fallback')
})

test('repowiki-impact：includeDocs=false 跳过卡片与 wiki 装配', async () => {
  const dir = makeProject({ 'src/a.ts': 'export function a1() {}\n' })
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  await repowikiEditTool(ctx).execute({
    action: 'create', path: 'src/a.ts', title: '入口 A', body: '核心入口。', locale: 'zh',
  }, fakeExec)
  const tool = repowikiImpactTool(ctx)

  const skipped = await tool.execute({ paths: ['src/a.ts'], locale: 'zh', includeDocs: false }, fakeExec)
  assert.deepEqual(skipped.cards, [])
  assert.deepEqual(skipped.wiki, [])
  assert.match(tool.output.render({}, skipped)[0].text, /Docs: no cards/)

  const included = await tool.execute({ paths: ['src/a.ts'], locale: 'zh' }, fakeExec)
  assert.equal(included.cards.length, 1)
})

test('repowiki-impact：depth/limit 的非法与越界入参回退默认并钳制', async () => {
  const dir = makeProject({
    'src/a.ts': 'export function a1() {}\n',
    'src/b.ts': "import { a1 } from './a';\nexport const b1 = a1;\n",
    'src/c.ts': "import { b1 } from './b';\nexport const c1 = b1;\n",
  })
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const tool = repowikiImpactTool(ctx)

  const deep = await tool.execute({ paths: ['src/a.ts'] }, fakeExec)
  assert.ok(deep.impacted.some(item => item.path === 'src/c.ts'), '默认 depth=2 覆盖二跳')

  // 非数字 depth 等同缺省（2）
  const junk = await tool.execute({ paths: ['src/a.ts'], depth: 'wide' }, fakeExec)
  assert.deepEqual(junk.impacted.map(item => item.path), deep.impacted.map(item => item.path))

  // depth 钳到下界 1：二跳文件不再列入
  const shallow = await tool.execute({ paths: ['src/a.ts'], depth: 0 }, fakeExec)
  assert.ok(!shallow.impacted.some(item => item.path === 'src/c.ts'), 'depth=0 钳为 1')
  assert.ok(shallow.impacted.some(item => item.path === 'src/b.ts'))

  // limit 钳到下界 1：展示截断并如实披露
  const capped = await tool.execute({ paths: ['src/a.ts'], limit: 0 }, fakeExec)
  assert.equal(capped.impacted.length, 1)
  assert.equal(capped.impactedTotal, deep.impactedTotal)
  assert.equal(capped.impactedTruncated, true)
  assert.match(tool.output.render({}, capped)[0].text, /\(showing 1 of \d+\)/)
})

test('repowiki-impact：模块级调用点的调用证据归属 module', async () => {
  const dir = makeProject({
    'a.ts': 'export function compute() { return 1 }\n',
    // 模块顶层调用：无外层函数，caller 缺省显示 module
    'd.ts': 'import { compute } from "./a"\ncompute()\n',
  })
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const tool = repowikiImpactTool(ctx)
  const out = await tool.execute({ paths: ['a.ts'], symbols: ['compute'], includeUsages: false }, fakeExec)
  assert.ok(out.callImpact.some(site => site.path === 'd.ts'))
  const rendered = tool.output.render({}, out)[0].text
  assert.match(rendered, /call evidence: d\.ts:\d+ \(module → compute in a\.ts\)/)
})

test('repowiki-impact：受影响测试按真实跳数展示（2 hops）', async () => {
  const dir = makeProject({
    'src/a.ts': 'export function a1() {}\n',
    'src/b.ts': "import { a1 } from './a';\nexport const b1 = a1;\n",
    'test/c.test.ts': "import { b1 } from '../src/b';\nexport const t = b1;\n",
  })
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const tool = repowikiImpactTool(ctx)
  const out = await tool.execute({ paths: ['src/a.ts'], depth: 2 }, fakeExec)
  assert.ok(out.affectedTests.some(item => item.path === 'test/c.test.ts' && item.depth === 2))
  assert.match(tool.output.render({}, out)[0].text, /Affected tests: test\/c\.test\.ts \(2 hops\)/)
})

test('repowiki-impact：未解析符号进入 unmatchedSymbols 且摘要显示 none resolved', async () => {
  const dir = makeProject({ 'src/a.ts': 'export function a1() {}\n' })
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const tool = repowikiImpactTool(ctx)
  const out = await tool.execute({ paths: ['src/a.ts'], symbols: ['ghost'], includeUsages: false }, fakeExec)
  assert.deepEqual(out.unmatchedSymbols, ['ghost'])
  const rendered = tool.output.render({}, out)[0].text
  assert.match(rendered, /Symbols: \(none resolved\)/)
  assert.match(rendered, /Unmatched symbols: ghost/)
})

test('repowiki-impact：环展示——2 成员环给代表路径，4 成员环给出 (+1)', async () => {
  const dir = makeProject({
    'src/a.ts': "import { b1 } from './b';\nexport const a1 = b1;\n",
    'src/b.ts': "import { a1 } from './a';\nexport const b1 = a1;\n",
    'ring/w.ts': "import { x1 } from './x';\nexport const w1 = x1;\n",
    'ring/x.ts': "import { y1 } from './y';\nexport const x1 = y1;\n",
    'ring/y.ts': "import { z1 } from './z';\nexport const y1 = z1;\n",
    'ring/z.ts': "import { w1 } from './w';\nexport const z1 = w1;\n",
  })
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const tool = repowikiImpactTool(ctx)
  const out = await tool.execute({ paths: ['src/a.ts', 'ring/w.ts'] }, fakeExec)
  assert.equal(out.cycles.length, 2, '两个不相交的环各含一个变更文件')
  const rendered = tool.output.render({}, out)[0].text
  // 2 成员环：代表路径 3 段可读，完整展示
  assert.match(rendered, /src\/a\.ts ↔ src\/b\.ts \(src\/a\.ts → src\/b\.ts → src\/a\.ts\)/)
  // 4 成员环：只列前 3 个成员并给出隐藏数；代表路径 5 段超出可读范围
  assert.match(rendered, /ring\/w\.ts ↔ ring\/x\.ts ↔ ring\/y\.ts \(\+1\)/)
})

test('repowiki-impact：字符串形态的 paths 与 presentCall 原样保留', async () => {
  const dir = makeProject({
    'iso.ts': 'export function lonely() {}\n',
    'other.ts': 'export function twin() {}\n',
  })
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const tool = repowikiImpactTool(ctx)

  // 字符串 paths 按换行/逗号拆分后照样匹配
  const str = await tool.execute({ paths: 'iso.ts\nother.ts' }, fakeExec)
  assert.deepEqual(str.changed.map(item => item.path).sort(), ['iso.ts', 'other.ts'])
  const csv = await tool.execute({ paths: 'iso.ts, other.ts' }, fakeExec)
  assert.deepEqual(csv.changed.map(item => item.path).sort(), ['iso.ts', 'other.ts'])

  // presentCall 的字符串入参不做拆分，原样进入 rawInput
  const presented = tool.presentCall({ paths: 'iso.ts, other.ts', symbols: 'lonely' })
  assert.equal(presented.rawInput.paths, 'iso.ts, other.ts')
  assert.equal(presented.rawInput.symbols, 'lonely')
  assert.equal(presented.rawInput.depth, 2)
})

test('repowiki-impact：无影响变更的风险行不带计分因子', async () => {
  const dir = makeProject({ 'iso.ts': 'export function lonely() {}\n' })
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const tool = repowikiImpactTool(ctx)
  const out = await tool.execute({ paths: ['iso.ts'] }, fakeExec)
  assert.deepEqual(out.risk.factors, [])
  const rendered = tool.output.render({}, out)[0].text
  assert.match(rendered, /Risk: low \(0\/100\)(?! —)/)
})

test('repowiki-impact：符号无调用方时不渲染调用爆炸半径', async () => {
  const dir = makeProject({ 'iso.ts': 'export function lonely() {}\n' })
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const tool = repowikiImpactTool(ctx)
  const out = await tool.execute({ paths: ['iso.ts'], symbols: ['lonely'], includeUsages: false }, fakeExec)
  assert.equal(out.callBlast.callers, 0)
  const rendered = tool.output.render({}, out)[0].text
  assert.ok(!/call blast radius/.test(rendered))
})
