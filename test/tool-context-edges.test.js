/**
 * repowiki-context 工具的守卫/入参/警告边缘路径：
 * 无 fs 抛错、显式 root、仅路径任务、显式 locale、预算截断、锚点未命中、
 * 无边仓库兜底不可达、字符串入参、歧义锚点警告、使用点扫描上限与截断。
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

/** 最小 ctx。 */
function makeCtx(dir) {
  return { fs: makeFakeFs(dir), workingDirectory: { get: () => dir } }
}

/** 最小 exec。 */
const fakeExec = { signal: new AbortController().signal, agent: { id: 'owner' } }

/** 建临时项目并写入若干源文件，返回项目目录。 */
function makeProject(files) {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-context-edge-'))
  for (const [rel, text] of Object.entries(files)) {
    nodefs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
    nodefs.writeFileSync(path.join(dir, rel), text)
  }
  return dir
}

test('repowiki-context：ctx 无 fs 时 execute 拒绝执行', async () => {
  await assert.rejects(
    () => repowikiContextTool({}).execute({ query: 'parse config' }, fakeExec),
    /ctx\.fs/,
  )
})

test('repowiki-context：显式 root 与纯空白 root 都能定位资产根', async () => {
  const dir = makeProject({ 'src/a.ts': 'export function parseConfig() {}\n' })
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const tool = repowikiContextTool(ctx)

  const explicit = await tool.execute({ query: 'parseConfig', root: dir }, fakeExec)
  assert.equal(explicit.indexed, true)
  assert.ok(explicit.files.some(file => file.path === 'src/a.ts'))

  const blank = await tool.execute({ query: 'parseConfig', root: '   ' }, fakeExec)
  assert.equal(blank.indexed, true)
  assert.ok(blank.files.some(file => file.path === 'src/a.ts'))
})

test('repowiki-context：仅提供 paths 时任务标签取路径清单', async () => {
  const dir = makeProject({ 'src/a.ts': 'export function a1() {}\n' })
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const tool = repowikiContextTool(ctx)

  const out = await tool.execute({ paths: ['src/a.ts'] }, fakeExec)
  assert.equal(out.indexed, true)
  assert.equal(out.query, '')
  assert.ok(out.files.some(file => file.path === 'src/a.ts'))
  assert.match(out.text, /paths: src\/a\.ts/)
})

test('repowiki-context：显式 locale 直达（explicit），缺省时按会话语言', async () => {
  const dir = makeProject({ 'src/a.ts': 'export function parseConfig() {}\n' })
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const tool = repowikiContextTool(ctx)

  const explicit = await tool.execute({ query: 'parseConfig', locale: 'en' }, fakeExec)
  assert.equal(explicit.locale, 'en')
  assert.equal(explicit.localeSource, 'explicit')

  const session = await tool.execute({ query: 'parseConfig' }, fakeExec)
  assert.equal(session.localeRequested, 'en')
})

test('repowiki-context：证据包触及字符预算时如实标注截断', async () => {
  const filler = '  const filler = \'padding token to widen the evidence snippet beyond the budget threshold\';\n'
  const files = {}
  for (let i = 1; i <= 6; i += 1) {
    files[`src/mod${i}.ts`] = `export function worker${i}() {\n${filler.repeat(20)}}\n`
  }
  const dir = makeProject(files)
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const tool = repowikiContextTool(ctx)

  const out = await tool.execute({ query: 'worker1 worker2 worker3 worker4', budget: 2000 }, fakeExec)
  assert.equal(out.budget, 2000)
  assert.equal(out.truncated, true)
  assert.match(out.hint, /character budget/)
  assert.match(tool.output.render({}, out)[0].text, /\(bounded\)/)
})

test('repowiki-context：未命中的路径锚点单独披露，不做兜底猜测', async () => {
  const dir = makeProject({ 'src/a.ts': 'export function a1() {}\n' })
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const tool = repowikiContextTool(ctx)

  const out = await tool.execute({ paths: ['nope.ts'] }, fakeExec)
  assert.deepEqual(out.unmatched, ['nope.ts'])
  assert.equal(out.files.length, 0)
  assert.ok(!out.fallback, '有锚点时不启用 repo-map 兜底')
  assert.match(out.hint, /None of the provided anchors matched the index/)
  assert.match(out.text, /Unmatched anchor paths: nope\.ts/)
})

test('repowiki-context：无边仓库且查询无命中时给出无匹配提示而非空包', async () => {
  // 单文件仓库没有 import 边：repo-map 兜底不可达，直接报告无匹配
  const dir = makeProject({ 'iso.ts': 'export function lonely() {}\n' })
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const tool = repowikiContextTool(ctx)

  const out = await tool.execute({ query: 'zzznothing' }, fakeExec)
  assert.equal(out.indexed, true)
  assert.equal(out.files.length, 0)
  assert.ok(!out.fallback)
  assert.match(out.hint, /No source file matched/)
})

test('repowiki-context：字符串形态的 paths/symbols 按分隔符拆分', async () => {
  const dir = makeProject({
    'src/a.ts': 'export function a1() {}\n',
    'src/b.ts': 'export function b1() {}\n',
  })
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const tool = repowikiContextTool(ctx)

  const out = await tool.execute({ paths: 'src/a.ts\nsrc/b.ts' }, fakeExec)
  assert.ok(out.files.some(file => file.path === 'src/a.ts'))
  assert.ok(out.files.some(file => file.path === 'src/b.ts'))
})

test('repowiki-context：presentCall 对缺省与字符串入参给出稳定 rawInput', () => {
  const tool = repowikiContextTool(makeCtx(process.cwd()))
  const empty = tool.presentCall({})
  assert.equal(empty.rawInput.query, '')
  assert.equal(empty.rawInput.paths, '')
  assert.equal(empty.rawInput.symbols, '')
  assert.equal(empty.rawInput.usages, false)
  assert.equal(empty.rawInput.budget, 12000)

  const strings = tool.presentCall({ query: 'parse', paths: 'src/a.ts', symbols: 'parseConfig' })
  assert.equal(strings.rawInput.paths, '')
  assert.equal(strings.rawInput.symbols, '')
  assert.equal(strings.rawInput.query, 'parse')
})

test('repowiki-context：歧义路径锚点进入警告与歧义清单', async () => {
  const dir = makeProject({
    'src/a.ts': 'export function a1() {}\n',
    'other/a.ts': 'export function a2() {}\n',
  })
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const tool = repowikiContextTool(ctx)

  const out = await tool.execute({ paths: ['a.ts'] }, fakeExec)
  assert.ok(out.ambiguous.length === 1)
  assert.equal(out.ambiguous[0].query, 'a.ts')
  assert.deepEqual(out.ambiguous[0].candidates, ['other/a.ts', 'src/a.ts'])
  assert.match(out.text, /Ambiguous anchor a\.ts: other\/a\.ts \| src\/a\.ts/)
})

test('repowiki-context：使用点扫描的符号上限披露被跳过数', async () => {
  const symbols = Array.from({ length: 6 }, (_, i) => `worker${i + 1}`)
  const dir = makeProject({
    // 每个符号单独一行（单行多函数只被索引首个符号）
    'src/hub.ts': symbols.map(name => `export function ${name}() {}\n`).join(''),
    'src/caller.ts': `import { ${symbols.join(', ')} } from './hub';\nexport function run() { return worker1() }\n`,
  })
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const tool = repowikiContextTool(ctx)

  const out = await tool.execute({
    paths: ['src/hub.ts'], symbols, usages: true,
  }, fakeExec)
  assert.ok(out.usagesSkipped >= 1, '6 个符号锚点超过 5 个的上限')
  assert.match(out.text, /skipped by the cap/)
})

test('repowiki-context：使用点超过单符号上限时披露截断而非少报', async () => {
  const dir = makeProject({
    'src/one.ts': 'export function single() {}\n',
    'src/many.ts': "import { single } from './one';\n" + 'single();\n'.repeat(12),
  })
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const tool = repowikiContextTool(ctx)

  const out = await tool.execute({ paths: ['src/one.ts'], symbols: ['single'], usages: true }, fakeExec)
  const entry = out.usages.find(item => item.symbol === 'single')
  assert.ok(entry, '解析到符号锚点')
  assert.equal(out.usagesTruncated, true, '12 处使用超过单符号上限')
  assert.equal(entry.usages.length, 10, '使用点按上限截断')
  assert.match(out.text, /capped at 10 sites per symbol/)
})
