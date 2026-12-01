/**
 * 工具执行层单元测试：repowiki-index / repowiki-cards 的 execute 与渲染。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import * as nodefs from 'node:fs'
import * as path from 'node:path'
import * as os from 'node:os'
import { makeFakeFs } from './fake-fs.mjs'
import { repowikiIndexTool } from '../src/tool-index.js'
import { repowikiCardsTool } from '../src/tool-cards.js'
import { repowikiExportTool } from '../src/tool-export.js'
import { repowikiImportTool } from '../src/tool-import.js'
import { repowikiEditTool } from '../src/tool-edit.js'
import { repowikiMemoryTool } from '../src/tool-memory.js'
import { writeMemory } from '../src/memory.js'
import { cardIsFresh, cardIsProtected, countOrphaned } from '../src/tool-extract.js'

/**
 * 构造一个最小插件 ctx（fake fs）。
 * @param {string} rootDir - 介质根。
 * @returns {{fs:object, tools:object, workingDirectory:object}} ctx。
 */
function makeCtx(rootDir) {
  return {
    fs: makeFakeFs(rootDir),
    tools: { register: () => () => {} },
    workingDirectory: { get: () => rootDir },
  }
}

/** 工具 execute 所需的最小 exec。 */
const fakeExec = { signal: new AbortController().signal, agent: undefined }

test('repowiki-index execute：产出索引文件与统计', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-tool-'))
  nodefs.writeFileSync(path.join(dir, 'app.ts'), 'export function main() {}\n')
  const ctx = makeCtx(dir)
  const tool = repowikiIndexTool(ctx)
  const value = await tool.execute({}, fakeExec)

  assert.equal(value.root, dir)
  // indexPath 是平台原生分隔符路径（Windows 为反斜杠），断言前统一为 POSIX
  assert.ok(value.indexPath.replace(/\\/g, '/').endsWith('.dsh-repowiki/index.json'))
  assert.equal(value.files, 1)
  assert.equal(value.symbols, 1)
  assert.equal(value.capped, false)
  assert.equal(value.skipped, 0, '无读取失败/超大文件时 skipped 为 0')
  assert.ok(nodefs.existsSync(path.join(dir, '.dsh-repowiki', 'index.json')))

  const rendered = tool.output.render({}, value)
  assert.match(rendered[0].text, /Indexed 1 files/)

  const view = tool.presentResult?.({}, { value })
  assert.equal(view, undefined, 'index 工具无需 search 卡片，呈现交由 generic/render')
})

test('repowiki-cards execute：无索引时给出降级提示（不静默空）', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-tool-'))
  const ctx = makeCtx(dir)
  const tool = repowikiCardsTool(ctx)
  const value = await tool.execute({}, fakeExec)

  assert.equal(value.indexed, false)
  assert.match(value.hint, /repowiki-index/)
  const rendered = tool.output.render({}, value)
  assert.equal(rendered[0].text, value.hint)
})

test('repowiki-cards execute：有索引时按 query 过滤并给出 search 视图', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-tool-'))
  nodefs.writeFileSync(path.join(dir, 'a.ts'), 'export function parse() {}\nexport class Parser {}\n')
  nodefs.writeFileSync(path.join(dir, 'b.ts'), 'export function other() {}\n')
  const ctx = makeCtx(dir)

  // 先建索引（走真实的 index 工具，链路也就被一并验证）
  await repowikiIndexTool(ctx).execute({}, fakeExec)

  const cards = repowikiCardsTool(ctx)
  const value = await cards.execute({ query: 'parse' }, fakeExec)
  assert.equal(value.indexed, true)
  assert.equal(value.matches.length, 1, '只有 a.ts 命中')
  assert.equal(value.matches[0].symbols.length, 2, 'parse 与 Parser 都含子串')
  assert.equal(value.total, 1)
  assert.equal(value.truncated, false)
  assert.ok(value.technologies.length === 0, '无 package.json 时技术栈为空数组')

  const view = cards.presentResult({}, { value })
  assert.equal(view.card, 'search')
  assert.equal(view.total, 1)

  const kindFiltered = await cards.execute({ query: 'parse', kind: 'class' }, fakeExec)
  assert.equal(kindFiltered.matches[0].symbols.length, 1)
  assert.equal(kindFiltered.matches[0].symbols[0].name, 'Parser')
})

test('repowiki-cards execute：offset 分页与 total/truncated 语义', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-tool-page-'))
  nodefs.writeFileSync(path.join(dir, 'a.ts'), 'export function parseA() {}\n')
  nodefs.writeFileSync(path.join(dir, 'b.ts'), 'export function parseB() {}\n')
  nodefs.writeFileSync(path.join(dir, 'c.ts'), 'export function parseC() {}\n')
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const cards = repowikiCardsTool(ctx)

  const first = await cards.execute({ query: 'parse', limit: 1 }, fakeExec)
  assert.equal(first.matches.length, 1)
  assert.equal(first.total, 3)
  assert.equal(first.truncated, true)
  assert.equal(first.offset, 0)

  const second = await cards.execute({ query: 'parse', limit: 1, offset: 1 }, fakeExec)
  assert.equal(second.matches.length, 1)
  assert.equal(second.total, 3, 'offset 不改变全集计数')
  assert.equal(second.truncated, true, '仍有下一页')
  assert.equal(second.offset, 1)
  assert.notEqual(second.matches[0].path, first.matches[0].path)

  const last = await cards.execute({ query: 'parse', limit: 1, offset: 2 }, fakeExec)
  assert.equal(last.matches.length, 1)
  assert.equal(last.truncated, false)
  assert.match(cards.output.render({}, last)[0].text, /showing 3–3/)
})

test('repowiki-cards execute：lang 与 exportedOnly 过滤生效', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-tool-lang-'))
  nodefs.writeFileSync(path.join(dir, 'a.ts'), 'export function parse() {}\nfunction hiddenParse() {}\n')
  nodefs.writeFileSync(path.join(dir, 'a.py'), 'def parse():\n    pass\n')
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const cards = repowikiCardsTool(ctx)

  const crossLang = await cards.execute({ query: 'parse' }, fakeExec)
  assert.equal(crossLang.total, 2, '无 lang 时跨语言命中')

  const ts = await cards.execute({ query: 'parse', lang: 'typescript' }, fakeExec)
  assert.deepEqual(ts.matches.map(m => m.path), ['a.ts'])
  assert.equal(ts.matches[0].symbols.length, 2, 'TS 内两个含 parse 的符号')

  const exported = await cards.execute({ query: 'parse', lang: 'typescript', exportedOnly: true }, fakeExec)
  assert.deepEqual(exported.matches[0].symbols.map(s => s.name), ['parse'], '非导出符号被过滤')
})

test('repowiki-cards execute：方法符号带所属类型（parent）', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-tool-parent-'))
  nodefs.writeFileSync(path.join(dir, 'service.ts'), 'export class Service {\n  run(): void {}\n}\n')
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const cards = repowikiCardsTool(ctx)

  const out = await cards.execute({ query: 'run' }, fakeExec)
  assert.equal(out.matches[0].symbols[0].name, 'run')
  assert.equal(out.matches[0].symbols[0].parent, 'Service', '方法保留所属类型')
  const rendered = cards.output.render({}, out)
  assert.match(rendered[0].text, /run \(method:2, in Service\)/, '渲染带方法归属')
})

test('repowiki-cards execute：references=true 返回符号级反向引用', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-refs-'))
  nodefs.writeFileSync(path.join(dir, 'a.ts'), 'export function parse() {}\nexport function format() {}\n')
  nodefs.writeFileSync(path.join(dir, 'b.ts'), "import { parse } from './a'\n")
  nodefs.writeFileSync(path.join(dir, 'c.ts'), "import { parse, format } from './a'\n")
  nodefs.writeFileSync(path.join(dir, 'styles.css'), 'body {}\n')
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const cards = repowikiCardsTool(ctx)

  const plain = await cards.execute({ query: 'parse' }, fakeExec)
  assert.equal(plain.references, undefined, '默认不计算反向引用')

  const withRefs = await cards.execute({ query: 'parse', references: true }, fakeExec)
  assert.deepEqual(withRefs.references, [
    { path: 'a.ts', symbol: 'parse', referencedBy: [{ path: 'b.ts', line: 1 }, { path: 'c.ts', line: 1 }] },
  ])
  assert.equal(withRefs.referencesTruncated, false)
  const rendered = cards.output.render({}, withRefs)
  assert.match(rendered[0].text, /References:/)
  assert.match(rendered[0].text, /parse in a\.ts ← b\.ts:L1, c\.ts:L1/)

  // 只查 format：引用方只有 c.ts
  const formatRefs = await cards.execute({ query: 'format', references: true }, fakeExec)
  assert.deepEqual(formatRefs.references, [
    { path: 'a.ts', symbol: 'format', referencedBy: [{ path: 'c.ts', line: 1 }] },
  ])

  // target=docs 时没有符号命中，references 为空数组（而不是缺字段）
  const docs = await cards.execute({ query: 'parse', target: 'docs', references: true }, fakeExec)
  assert.deepEqual(docs.references, [])
})

test('repowiki-cards execute：imports=true 返回命中文件的出边', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-imports-'))
  nodefs.writeFileSync(
    path.join(dir, 'a.ts'),
    "import { helper } from './b'\nimport './c'\nexport function parse() { helper() }\n",
  )
  nodefs.writeFileSync(path.join(dir, 'b.ts'), 'export function helper() {}\n')
  nodefs.writeFileSync(path.join(dir, 'c.ts'), "import { deep } from './d'\nexport const seed = 1\n")
  nodefs.writeFileSync(path.join(dir, 'd.ts'), 'export const deep = 2\n')
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const cards = repowikiCardsTool(ctx)

  const plain = await cards.execute({ query: 'parse' }, fakeExec)
  assert.equal(plain.imports, undefined, '默认不计算出边')

  const withImports = await cards.execute({ query: 'parse', imports: true }, fakeExec)
  assert.deepEqual(withImports.imports, [
    { path: 'b.ts', line: 1, symbols: ['helper'], depth: 1 },
    { path: 'c.ts', line: 2, symbols: [], depth: 1 },
  ])
  assert.equal(withImports.importsTruncated, false)
  const rendered = cards.output.render({}, withImports)
  assert.match(rendered[0].text, /Imports:/)
  assert.match(rendered[0].text, /→ b\.ts:L1 \(helper\)/)
  assert.match(rendered[0].text, /→ c\.ts:L2$/, '副作用导入渲染为纯目标路径')

  // depth=2：追加 c.ts → d.ts 的传递依赖，用 ⇢ 与 hops 标注
  const transitive = await cards.execute({ query: 'parse', imports: true, depth: 2 }, fakeExec)
  assert.deepEqual(transitive.imports.map(i => [i.path, i.depth]), [
    ['b.ts', 1],
    ['c.ts', 1],
    ['d.ts', 2],
  ])
  const transitiveText = cards.output.render({}, transitive)[0].text
  assert.match(transitiveText, /⇢ d\.ts:L1 \(deep, 2 hops\)/)
  assert.ok(!transitiveText.includes('⇢ b.ts'), '直接依赖仍用 →')

  // depth 越界与非法值按 1 跳处理
  const clamped = await cards.execute({ query: 'parse', imports: true, depth: 99 }, fakeExec)
  assert.equal(clamped.imports.length, 3, 'depth 上限 3')
  const invalid = await cards.execute({ query: 'parse', imports: true, depth: 'x' }, fakeExec)
  assert.deepEqual(invalid.imports.map(i => i.depth), [1, 1], '非法 depth 回退 1')

  // 命中文件没有出边时返回空数组，而不是缺字段
  const leaf = await cards.execute({ query: 'helper', imports: true }, fakeExec)
  assert.deepEqual(leaf.imports, [])

  // dependents=true：反向影响面；depth=2 展开传递依赖方
  assert.equal(plain.dependents, undefined, '默认不计算依赖方')
  const directDependents = await cards.execute({ query: 'deep', dependents: true }, fakeExec)
  assert.deepEqual(directDependents.dependents, [
    { path: 'c.ts', line: 1, symbols: ['deep'], depth: 1 },
  ])
  assert.equal(directDependents.dependentsTruncated, false)
  const transitiveDependents = await cards.execute({ query: 'deep', dependents: true, depth: 2 }, fakeExec)
  assert.deepEqual(transitiveDependents.dependents.map(d => [d.path, d.depth]), [
    ['c.ts', 1],
    ['a.ts', 2],
  ])
  const dependentText = cards.output.render({}, transitiveDependents)[0].text
  assert.match(dependentText, /Dependents:/)
  assert.match(dependentText, /← c\.ts:L1 \(deep\)/)
  assert.match(dependentText, /⇠ a\.ts:L2 \(2 hops\)/, '更深跳数用 ⇠ 并标注 hops')
  // 命中文件没有依赖方时返回空数组
  const rootDependents = await cards.execute({ query: 'parse', dependents: true }, fakeExec)
  assert.deepEqual(rootDependents.dependents, [])

  // target=docs 没有符号命中，imports 同样为空数组
  const docs = await cards.execute({ query: 'parse', target: 'docs', imports: true }, fakeExec)
  assert.deepEqual(docs.imports, [])
})

test('repowiki-cards execute：wikiReferences=true 反查 Wiki 页面/章节引用', async () => {
  const savedLang = process.env.LANG
  process.env.LANG = 'en'
  try {
    const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-wikiref-'))
    nodefs.writeFileSync(path.join(dir, 'a.ts'), 'export function parse() {}\n')
    const ctx = makeCtx(dir)
    await repowikiIndexTool(ctx).execute({}, fakeExec)
    const manifestPath = path.join(dir, '.dsh-repowiki', 'wiki', 'en', '_index.json')
    nodefs.mkdirSync(path.dirname(manifestPath), { recursive: true })
    nodefs.writeFileSync(manifestPath, JSON.stringify({
      schemaVersion: 2,
      pages: [{
        slug: 'overview',
        path: 'wiki/en/overview.md',
        title: 'Overview',
        sources: ['a.ts'],
        sections: [{ heading: 'Core', sources: ['a.ts#L1-L5'] }],
      }],
    }))
    const cards = repowikiCardsTool(ctx)

    const out = await cards.execute({ query: 'parse', wikiReferences: true }, fakeExec)
    assert.deepEqual(out.wikiReferences, [
      { path: 'a.ts', slug: 'overview', title: 'Overview', sections: ['Core'] },
    ])
    assert.equal(out.wikiReferencesTruncated, false)
    const rendered = cards.output.render({}, out)
    assert.match(rendered[0].text, /Wiki citations:/)
    assert.match(rendered[0].text, /a\.ts ← Overview \(Core\)/)

    // 无清单：显式空数组 + 可读 hint
    nodefs.rmSync(manifestPath)
    const missing = await cards.execute({ query: 'parse', wikiReferences: true }, fakeExec)
    assert.deepEqual(missing.wikiReferences, [])
    assert.match(missing.hint, /No wiki manifest/)
  } finally {
    if (savedLang === undefined) delete process.env.LANG
    else process.env.LANG = savedLang
  }
})

test('repowiki-cards execute：按 module 过滤并返回模块清单', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-tool-'))
  nodefs.mkdirSync(path.join(dir, 'src', 'deep'), { recursive: true })
  nodefs.writeFileSync(path.join(dir, 'top.ts'), 'export const top = 1\n')
  nodefs.writeFileSync(path.join(dir, 'src', 'a.ts'), 'export function a() {}\n')
  nodefs.writeFileSync(path.join(dir, 'src', 'deep', 'b.ts'), 'export function b() {}\n')
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const cards = repowikiCardsTool(ctx)

  const all = await cards.execute({}, fakeExec)
  assert.ok(Array.isArray(all.modules), '结果应带模块清单')
  assert.ok(all.modules.some(m => m.path === 'src' && m.files === 1), 'src 直属文件计数')
  assert.ok(all.modules.some(m => m.path === 'src/deep' && m.parent === 'src'))

  const scoped = await cards.execute({ module: 'src' }, fakeExec)
  assert.deepEqual(scoped.matches.map(m => m.path).sort(), ['src/a.ts', 'src/deep/b.ts'],
    '旧索引也可按路径实时推导模块')

  const deep = await cards.execute({ module: 'src/deep' }, fakeExec)
  assert.deepEqual(deep.matches.map(m => m.path), ['src/deep/b.ts'])
})

test('工具契约：name/description/output 契约完整（注册表最低要求）', () => {
  for (const tool of [
    repowikiIndexTool({}), repowikiCardsTool({}),
    repowikiExportTool({}), repowikiImportTool({}),
    repowikiEditTool({}), repowikiMemoryTool({}),
  ]) {
    assert.equal(typeof tool.name, 'string')
    assert.equal(typeof tool.description, 'string')
    assert.ok(tool.description.length > 20, '描述说明用途')
    assert.ok(tool.output && typeof tool.output.schema === 'object' && typeof tool.output.render === 'function', '输出契约完整')
    assert.equal(typeof tool.execute, 'function')
  }
})

test('repowiki-index execute：增量二次调用复用未变文件', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-inc-'))
  nodefs.writeFileSync(path.join(dir, 'keep.ts'), 'export const a = 1\n')
  nodefs.writeFileSync(path.join(dir, 'move.ts'), 'export const b = 2\n')
  const ctx = makeCtx(dir)
  const tool = repowikiIndexTool(ctx)

  const first = await tool.execute({}, fakeExec)
  assert.equal(first.files, 2)
  assert.equal(first.reused, 0, '无旧索引时全部新算')
  assert.equal(first.added, 2)
  assert.equal(first.changed, 0)

  // 内容未变：二次执行全部复用
  const second = await tool.execute({}, fakeExec)
  assert.equal(second.files, 2)
  assert.equal(second.reused, 2)
  assert.equal(second.added, 0)
  assert.equal(second.changed, 0)

  // 修改一个文件：只有它重算
  nodefs.writeFileSync(path.join(dir, 'move.ts'), 'export const b = 22\n')
  const third = await tool.execute({}, fakeExec)
  assert.equal(third.reused, 1)
  assert.equal(third.changed, 1, '修改文件计入 changed')
  assert.equal(third.added, 0)
  assert.equal(third.removed, 0)
  const rendered = tool.output.render({}, third)
  assert.match(rendered[0].text, /1 reused, 0 added, 1 changed, 0 removed/)

  // incremental=false 强制全量
  const full = await tool.execute({ incremental: false }, fakeExec)
  assert.equal(full.reused, 0, 'incremental=false 时不复用')
})

test('cardIsFresh：digest 匹配判定卡片新鲜度', () => {
  assert.equal(cardIsFresh({ digest: 'abc' }, { meta: { sourceDigest: 'abc' } }), true)
  assert.equal(cardIsFresh({ digest: 'abc' }, { meta: { sourceDigest: 'abd' } }), false)
  assert.equal(cardIsFresh({ digest: 'abc' }, { meta: {} }), false, '老卡无 sourceDigest 需重提取')
  assert.equal(cardIsFresh(undefined, { meta: { sourceDigest: 'abc' } }), false)
  assert.equal(cardIsFresh({ digest: 'abc' }, undefined), false)
  assert.equal(cardIsFresh({ digest: '' }, { meta: { sourceDigest: '' } }), false, '空指纹一律不判鲜')
})

test('cardIsProtected：人工修订保护判定', () => {
  assert.equal(cardIsProtected({ meta: { manuallyEdited: true } }), true)
  assert.equal(cardIsProtected({ meta: { manuallyEdited: false } }), false)
  assert.equal(cardIsProtected({ meta: {} }), false, '字段缺失视为未保护')
  assert.equal(cardIsProtected(undefined), false)
})

test('countOrphaned：源文件已消失的卡片计数（不删除）', () => {
  const existing = new Map([
    ['a.ts', { meta: {}, path: 'knowledge/zh/a.md' }],
    ['b.ts', { meta: {}, path: 'knowledge/zh/b.md' }],
    ['c.ts', { meta: {}, path: 'knowledge/zh/c.md' }],
  ])
  assert.equal(countOrphaned(existing, [{ path: 'a.ts' }, { path: 'b.ts' }]), 1)
  assert.equal(countOrphaned(existing, [{ path: 'a.ts' }, { path: 'b.ts' }, { path: 'c.ts' }]), 0)
  assert.equal(countOrphaned(existing, []), 3)
  assert.equal(countOrphaned(new Map(), []), 0)
})

test('repowiki-export/import execute：快照导出与恢复端到端', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-xfer-tool-'))
  nodefs.writeFileSync(path.join(dir, 'app.ts'), 'export function main() {}\n')
  const ctx = makeCtx(dir)

  // 先建索引，让 .dsh-repowiki/ 有真实资产
  const indexValue = await repowikiIndexTool(ctx).execute({}, fakeExec)
  assert.equal(indexValue.files, 1)

  // 导出到工作区内相对目录
  const exportTool = repowikiExportTool(ctx)
  const exported = await exportTool.execute({ target: 'snapshot' }, fakeExec)
  assert.equal(exported.files, 1, '快照含 index.json')
  assert.ok(nodefs.existsSync(path.join(dir, 'snapshot', 'index.json')))

  const rendered = exportTool.output.render({}, exported)
  assert.match(rendered[0].text, /Exported 1 file\(s\)/)
  assert.match(rendered[0].text, /Snapshot manifest:/)
  assert.ok(nodefs.existsSync(path.join(dir, 'snapshot', '_snapshot.json')), '导出应写快照清单')

  // 目标已存在且非空：默认拒绝
  const refused = await exportTool.execute({ target: 'snapshot' }, fakeExec)
  assert.equal(refused.files, 0)
  assert.match(refused.hint, /overwrite=true/)

  // overwrite=true 合并覆盖
  const merged = await exportTool.execute({ target: 'snapshot', overwrite: true }, fakeExec)
  assert.ok(merged.files >= 1)

  // 缺 target 参数给出可读提示
  const noTarget = await exportTool.execute({}, fakeExec)
  assert.match(noTarget.hint, /target is required/)

  // 清空资产后从快照恢复
  nodefs.rmSync(path.join(dir, '.dsh-repowiki'), { recursive: true, force: true })
  const importTool = repowikiImportTool(ctx)
  const imported = await importTool.execute({ source: 'snapshot' }, fakeExec)
  assert.equal(imported.files, 1)
  assert.equal(imported.indexOk, true, '导入的索引版本可读')
  assert.equal(imported.snapshotManifest, true)
  assert.equal(imported.snapshotVerified, true, '快照清单应与文件指纹一致')
  assert.equal(imported.snapshotChecked, 1)
  assert.ok(nodefs.existsSync(path.join(dir, '.dsh-repowiki', 'index.json')))
  const impRendered = importTool.output.render({}, imported)
  assert.match(impRendered[0].text, /Snapshot: verified 1 file\(s\)/)
  assert.match(impRendered[0].text, /index.json is present and compatible/)

  // 篡改快照文件：默认拒绝，allowCorrupt=true 才导入
  nodefs.rmSync(path.join(dir, '.dsh-repowiki'), { recursive: true, force: true })
  nodefs.writeFileSync(path.join(dir, 'snapshot', 'index.json'), '{"tampered":true}')
  const corrupt = await importTool.execute({ source: 'snapshot' }, fakeExec)
  assert.equal(corrupt.files, 0)
  assert.equal(corrupt.snapshotVerified, false)
  assert.match(corrupt.hint, /Snapshot verification failed/)
  assert.ok(!nodefs.existsSync(path.join(dir, '.dsh-repowiki', 'index.json')), '校验失败不得导入')

  const forced = await importTool.execute({ source: 'snapshot', allowCorrupt: true }, fakeExec)
  assert.equal(forced.files, 1, 'allowCorrupt 允许导入')
  assert.equal(forced.snapshotVerified, false)
  assert.match(forced.hint, /allowCorrupt=true/)

  // 资产已存在且无 overwrite：导入被拒
  const impRefused = await importTool.execute({ source: 'snapshot' }, fakeExec)
  assert.equal(impRefused.files, 0)
  assert.match(impRefused.hint, /overwrite=true/)

  // 源不存在给出可读提示
  const noSource = await importTool.execute({ source: 'nope' }, fakeExec)
  assert.match(noSource.hint, /does not exist or is empty/)
})

test('repowiki-import execute：只导入快照清单登记的文件，未登记文件被跳过', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-unlisted-'))
  nodefs.writeFileSync(path.join(dir, 'app.ts'), 'export function main() {}\n')
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  await repowikiExportTool(ctx).execute({ target: 'snapshot' }, fakeExec)

  // 快照目录里混入未登记文件（模拟手工添加或被注入的内容）
  nodefs.mkdirSync(path.join(dir, 'snapshot', 'wiki', 'zh'), { recursive: true })
  nodefs.writeFileSync(path.join(dir, 'snapshot', 'wiki', 'zh', 'injected.md'), '# injected\n')

  nodefs.rmSync(path.join(dir, '.dsh-repowiki'), { recursive: true, force: true })
  const importTool = repowikiImportTool(ctx)
  const imported = await importTool.execute({ source: 'snapshot' }, fakeExec)
  assert.equal(imported.files, 1, '只复制清单登记的 index.json')
  assert.equal(imported.snapshotVerified, true, '未登记文件不影响已登记文件的校验')
  assert.equal(imported.snapshotUnlisted, 1)
  assert.deepEqual(imported.snapshotUnlistedPaths, ['wiki/zh/injected.md'])
  assert.ok(
    !nodefs.existsSync(path.join(dir, '.dsh-repowiki', 'wiki', 'zh', 'injected.md')),
    '未登记文件不得进入资产目录',
  )
  const rendered = importTool.output.render({}, imported)
  assert.match(rendered[0].text, /Skipped 1 unlisted file\(s\).*wiki\/zh\/injected\.md/)
})

test('repowiki-import execute：未知清单 schema 被拒绝且不写入资产', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-schema-'))
  nodefs.writeFileSync(path.join(dir, 'app.ts'), 'export function main() {}\n')
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  await repowikiExportTool(ctx).execute({ target: 'snapshot' }, fakeExec)

  const manifestPath = path.join(dir, 'snapshot', '_snapshot.json')
  const manifest = JSON.parse(nodefs.readFileSync(manifestPath, 'utf8'))
  manifest.schemaVersion = 2
  nodefs.writeFileSync(manifestPath, JSON.stringify(manifest))

  nodefs.rmSync(path.join(dir, '.dsh-repowiki'), { recursive: true, force: true })
  const imported = await repowikiImportTool(ctx).execute({ source: 'snapshot' }, fakeExec)
  assert.equal(imported.files, 0)
  assert.equal(imported.snapshotManifest, true)
  assert.equal(imported.snapshotVerified, false)
  assert.equal(imported.snapshotProblems, 1)
  assert.match(imported.hint, /Snapshot verification failed/)
  assert.ok(!nodefs.existsSync(path.join(dir, '.dsh-repowiki', 'index.json')), '未知 schema 不得导入')
})

test('repowiki-memory execute：write/list/accept/reject 审核闭环', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-mem-tool-'))
  const ctx = makeCtx(dir)
  const tool = repowikiMemoryTool(ctx)

  // 空目录 list
  const empty = await tool.execute({ action: 'list', locale: 'zh' }, fakeExec)
  assert.equal(empty.total, 0)

  // write（显式 locale，避免依赖测试进程的 LANG）
  const written = await tool.execute({
    action: 'write', locale: 'zh',
    title: 'Prefer Fail-Fast', body: '缺输入早返回。',
    tags: ['convention'], path: 'src/assets.js',
  }, fakeExec)
  assert.equal(written.status, 'pending')
  assert.ok(written.slug, '应生成 slug')
  const rendered = tool.output.render({}, written)
  assert.match(rendered[0].text, /Memory written/)

  // write 缺 title/body 给出可读提示
  const bad = await tool.execute({ action: 'write', locale: 'zh', title: 'x' }, fakeExec)
  assert.equal(bad.status, 'invalid')
  assert.match(bad.hint, /title and body are required/)

  // list 默认 pending
  const pending = await tool.execute({ action: 'list', locale: 'zh' }, fakeExec)
  assert.equal(pending.total, 1)
  assert.equal(pending.entries[0].slug, written.slug)
  assert.equal(pending.entries[0].status, 'pending')

  // accept 后 pending 为空、accepted 出现
  const accepted = await tool.execute({ action: 'accept', locale: 'zh', slug: written.slug }, fakeExec)
  assert.equal(accepted.status, 'accepted')
  assert.equal(accepted.path, '.dsh-repowiki/memory/zh/prefer-fail-fast.md')
  const afterAccept = await tool.execute({ action: 'list', locale: 'zh' }, fakeExec)
  assert.equal(afterAccept.total, 0, 'pending 应为空')
  const acceptedList = await tool.execute({ action: 'list', locale: 'zh', status: 'accepted' }, fakeExec)
  assert.equal(acceptedList.total, 1)

  // reject 路径与不存在条目
  await tool.execute({ action: 'write', locale: 'zh', title: 'Drop Me', body: '否决候选。' }, fakeExec)
  const rejected = await tool.execute({ action: 'reject', locale: 'zh', slug: 'drop-me' }, fakeExec)
  assert.equal(rejected.status, 'rejected')
  const rejectedList = await tool.execute({ action: 'list', locale: 'zh', status: 'rejected' }, fakeExec)
  assert.equal(rejectedList.total, 1)

  const missing = await tool.execute({ action: 'reject', locale: 'zh', slug: 'nope' }, fakeExec)
  assert.match(missing.hint, /not found/)

  // F6 回归：accept 的 slug 走白名单， '../../../../../tmp/x' 不得拼进路径
  const traversal = await tool.execute({ action: 'accept', locale: 'zh', slug: '../../../../../tmp/x' }, fakeExec)
  assert.equal(traversal.status, 'invalid')
  assert.match(traversal.hint, /plain file name/)
})

test('repowiki-edit execute：人工卡 create/update 闭环', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-edit-tool-'))
  const ctx = makeCtx(dir)
  const tool = repowikiEditTool(ctx)

  // create：索引外路径（孤儿人工卡）
  const created = await tool.execute({
    action: 'create', locale: 'zh', path: 'docs/decisions.md',
    title: '为什么不用重量级解析框架',
    body: '# 为什么不用重量级解析框架\n\n## 概要 / Summary\n\nADR-0001 的决策。\n',
    tags: ['decision'],
  }, fakeExec)
  assert.equal(created.slug, 'docs-decisions')
  const cardPath = path.join(dir, '.dsh-repowiki', 'knowledge', 'zh', 'docs-decisions.md')
  assert.ok(nodefs.existsSync(cardPath), '人工卡写入知识目录')
  const cardText = nodefs.readFileSync(cardPath, 'utf8')
  assert.match(cardText, /"manuallyEdited": true/)
  assert.match(cardText, /"path": "docs\/decisions.md"/)
  assert.match(cardText, /"sourceDigest": ""/)
  assert.match(cardText, /# 为什么不用重量级解析框架/)

  // create 缺 title/body 给出可读提示
  const bad = await tool.execute({ action: 'create', locale: 'zh', path: 'x.md' }, fakeExec)
  assert.match(bad.hint, /title and body are required/)

  // update 不存在的卡片 → 提示走 create
  const notFound = await tool.execute({ action: 'update', locale: 'zh', path: 'nope.ts' }, fakeExec)
  assert.match(notFound.hint, /Use action=create/)

  // 造一张自动卡用于 update
  const auto = '---\n' + JSON.stringify({
    schemaVersion: 1, path: 'src/a.ts', lang: 'typescript', locale: 'zh',
    sourceDigest: 'dig-a', title: '旧标题', tags: ['旧'],
    manuallyEdited: false, generatedAt: '2026-01-01T00:00:00.000Z',
  }, null, 2) + '\n---\n# 旧标题\n\n旧正文\n'
  nodefs.mkdirSync(path.join(dir, '.dsh-repowiki', 'knowledge', 'zh'), { recursive: true })
  nodefs.writeFileSync(path.join(dir, '.dsh-repowiki', 'knowledge', 'zh', 'src-a.md'), auto)

  // update 覆盖标题/正文/标签并置 manuallyEdited
  const updated = await tool.execute({
    action: 'update', locale: 'zh', path: 'src/a.ts',
    title: '新标题', tags: ['新'],
    body: '# 新标题\n\n新正文（人工修订）\n',
  }, fakeExec)
  assert.equal(updated.slug, "src-a")
  const updatedText = nodefs.readFileSync(path.join(dir, '.dsh-repowiki', 'knowledge', 'zh', 'src-a.md'), 'utf8')
  assert.match(updatedText, /"manuallyEdited": true/)
  assert.match(updatedText, /"title": "新标题"/)
  assert.match(updatedText, /"path": "src\/a.ts"/, 'frontmatter path 字段保留')
  assert.match(updatedText, /新正文（人工修订）/)

  // update 未给 body 时保留原正文
  await tool.execute({ action: 'update', locale: 'zh', path: 'src/a.ts', tags: ['保留'] }, fakeExec)
  const kept = nodefs.readFileSync(path.join(dir, '.dsh-repowiki', 'knowledge', 'zh', 'src-a.md'), 'utf8')
  assert.match(kept, /新正文（人工修订）/, '未提供 body 时保留原正文')
  assert.match(kept, /"保留"/)
})

test('repowiki-cards execute：includeMemory 附已采信记忆并按 query 过滤', async () => {
  const savedLang = process.env.LANG
  process.env.LANG = 'en'
  try {
    const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-cards-mem-'))
    nodefs.writeFileSync(path.join(dir, 'app.ts'), 'export function main() {}\n')
    const ctx = makeCtx(dir)
    await repowikiIndexTool(ctx).execute({}, fakeExec)
    // 两条 accepted（一条带关联路径）、一条 pending（不应返回）
    await writeMemory(ctx.fs, dir, { slug: 'use-digest', locale: 'en', title: 'Use digest not mtime', body: 'Digest drives incremental reindex.', tags: ['decision'], status: 'accepted', path: 'src/indexer.js' })
    await writeMemory(ctx.fs, dir, { slug: 'fail-fast', locale: 'en', title: 'Fail fast', body: 'Return early.', status: 'accepted' })
    await writeMemory(ctx.fs, dir, { slug: 'pending-one', locale: 'en', title: 'Pending draft', body: 'Not reviewed.', status: 'pending' })

    const cardsTool = repowikiCardsTool(ctx)
    // 默认不带 memories
    const plain = await cardsTool.execute({ query: 'main' }, fakeExec)
    assert.equal(plain.memories, undefined, '默认 includeMemory 关闭')

    // includeMemory + 空 query：两条 accepted
    const all = await cardsTool.execute({ includeMemory: true }, fakeExec)
    assert.equal(all.memories.length, 2)
    assert.ok(all.memories.some(m => m.slug === 'use-digest'))
    assert.ok(!all.memories.some(m => m.slug === 'pending-one'), 'pending 记忆不返回')

    // query 过滤：digest 命中 use-digest
    const filtered = await cardsTool.execute({ query: 'digest', includeMemory: true }, fakeExec)
    assert.equal(filtered.memories.length, 1)
    assert.equal(filtered.memories[0].slug, 'use-digest')
    assert.equal(filtered.memories[0].path, 'src/indexer.js')
    assert.match(filtered.memories[0].summary, /Digest drives/)

    const rendered = cardsTool.output.render({}, filtered)
    assert.match(rendered[0].text, /Memory: Use digest not mtime/)
  } finally {
    process.env.LANG = savedLang
  }
})

test('repowiki-index execute：取消时不覆盖旧索引', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-tool-'))
  nodefs.writeFileSync(path.join(dir, 'app.ts'), 'export function main() {}\n')
  const ctx = makeCtx(dir)
  const tool = repowikiIndexTool(ctx)
  await tool.execute({}, fakeExec)
  const indexPath = path.join(dir, '.dsh-repowiki', 'index.json')
  const before = nodefs.readFileSync(indexPath, 'utf8')

  const ac = new AbortController()
  ac.abort()
  const out = await tool.execute({}, { signal: ac.signal, agent: undefined })
  assert.equal(out.aborted, true)
  assert.equal(out.indexPath, '', '取消时不返回写盘路径')
  assert.match(out.hint, /untouched/)
  assert.equal(nodefs.readFileSync(indexPath, 'utf8'), before, '旧索引保持不变')
})

test('repowiki-cards execute：target=docs/all 走 BM25 正文检索', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-search-'))
  nodefs.writeFileSync(path.join(dir, 'a.ts'), 'export function buildIndex() {}\n')
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  await repowikiEditTool(ctx).execute({
    action: 'create', path: 'a.ts', title: '索引编排', body: '索引器遍历仓库并提取符号。', locale: 'zh',
  }, fakeExec)
  await repowikiMemoryTool(ctx).execute({
    action: 'write', title: '检索约定', body: '知识库检索使用 BM25 排序。', status: 'accepted', locale: 'zh',
  }, fakeExec)

  const cards = repowikiCardsTool(ctx)
  const docs = await cards.execute({ query: '索引', target: 'docs' }, fakeExec)
  assert.equal(docs.target, 'docs')
  assert.deepEqual(docs.matches, [], 'docs 模式不返回符号匹配')
  assert.ok(docs.knowledge.some(k => k.type === 'card' && k.title === '索引编排'))
  assert.ok(docs.knowledgeTotal >= 1)

  const all = await cards.execute({ query: 'BM25', target: 'all' }, fakeExec)
  assert.ok(all.knowledge.some(k => k.type === 'memory' && k.title === '检索约定'))

  const noQuery = await cards.execute({ target: 'docs' }, fakeExec)
  assert.deepEqual(noQuery.knowledge, [])
  assert.match(noQuery.hint, /query is required/)
})

test('repowiki-cards execute：usages=true 返回具名导入方的词法使用点', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-usages-'))
  nodefs.writeFileSync(
    path.join(dir, 'a.ts'),
    'export function parseThing() { return 1 }\nexport const local = parseThing()\n',
  )
  nodefs.writeFileSync(
    path.join(dir, 'b.ts'),
    "import { parseThing } from './a'\n// parseThing appears in a comment\nexport const value = parseThing()\n",
  )
  nodefs.writeFileSync(path.join(dir, 'c.ts'), "import { parseThing } from './a'\nexport const other = 1\n")
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  // 索引建好后再删掉一个导入方：读取失败必须披露为 unknown，而不是未使用
  nodefs.unlinkSync(path.join(dir, 'c.ts'))
  const cards = repowikiCardsTool(ctx)

  const plain = await cards.execute({ query: 'parseThing' }, fakeExec)
  assert.equal(plain.symbolUsages, undefined, '默认不扫使用点')

  const out = await cards.execute({ query: 'parseThing', usages: true }, fakeExec)
  assert.deepEqual(out.symbolUsages, [{
    path: 'a.ts',
    symbol: 'parseThing',
    importers: [{ path: 'b.ts', line: 1 }, { path: 'c.ts', line: 1 }],
    usages: [
      { path: 'a.ts', line: 2, text: 'export const local = parseThing()' },
      { path: 'b.ts', line: 3, text: 'export const value = parseThing()' },
    ],
    filesScanned: 2,
    unreadable: ['c.ts'],
    truncated: false,
  }], '定义行被跳过、同文件局部调用计入；注释/import 行排除，不可读文件单独披露')
  assert.equal(out.symbolUsagesSkipped, 0)
  assert.equal(out.symbolUsagesSkippedFiles, 0)
  assert.equal(out.symbolUsagesTruncated, false)

  const rendered = cards.output.render({}, out)
  assert.match(rendered[0].text, /Usages:/)
  assert.match(rendered[0].text, /parseThing in a\.ts — 2 site\(s\) in 2 file\(s\)/)
  assert.match(rendered[0].text, /unreadable: c\.ts \(usage unknown, not absent\)/)

  const docs = await cards.execute({ query: 'parseThing', target: 'docs', usages: true }, fakeExec)
  assert.deepEqual(docs.symbolUsages, [], 'docs 检索无符号命中时返回空数组')
})

test('repowiki-cards execute：Dart part 同库文件的使用点', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-dart-part-'))
  nodefs.mkdirSync(path.join(dir, 'lib'), { recursive: true })
  nodefs.writeFileSync(path.join(dir, 'pubspec.yaml'), 'name: demo\n')
  nodefs.writeFileSync(path.join(dir, 'lib/widgets.dart'), [
    "part 'widgets.g.dart';",
    'class Widget {',
    '  void build() { helper(); }',
    '}',
  ].join('\n'))
  nodefs.writeFileSync(path.join(dir, 'lib/widgets.g.dart'), [
    "part of 'widgets.dart';",
    'void helper() {}',
  ].join('\n'))
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const cards = repowikiCardsTool(ctx)

  const out = await cards.execute({ query: 'helper', usages: true }, fakeExec)
  assert.deepEqual(out.symbolUsages, [{
    path: 'lib/widgets.g.dart',
    symbol: 'helper',
    importers: [],
    usages: [{ path: 'lib/widgets.dart', line: 3, text: 'void build() { helper(); }' }],
    filesScanned: 2,
    unreadable: [],
    truncated: false,
  }], 'part 文件无导入方，主库同库使用点仍被发现')
})

test('repowiki-cards execute：usages 的目标数与站点数有界', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-usages-cap-'))
  const names = ['fn1', 'fn2', 'fn3', 'fn4', 'fn5', 'fn6']
  nodefs.writeFileSync(
    path.join(dir, 'a.ts'),
    names.map(name => `export function ${name}() { return 1 }`).join('\n') + '\n',
  )
  const body = [
    `import { ${names.join(', ')} } from './a'`,
    ...Array.from({ length: 12 }, (_, i) => `export const v${i} = fn1()`),
  ].join('\n') + '\n'
  nodefs.writeFileSync(path.join(dir, 'b.ts'), body)
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const cards = repowikiCardsTool(ctx)

  const out = await cards.execute({ query: 'fn', usages: true }, fakeExec)
  assert.equal(out.symbolUsages.length, 5, '最多扫描 5 个符号')
  assert.equal(out.symbolUsagesSkipped, 1, '第 6 个符号计入缺口')
  const first = out.symbolUsages.find(entry => entry.symbol === 'fn1')
  assert.equal(first.usages.length, 10, '单符号站点上限 10')
  assert.equal(first.truncated, true)
  assert.equal(out.symbolUsagesTruncated, true)
  const rendered = cards.output.render({}, out)
  assert.match(rendered[0].text, /1 matched symbol\(s\) not scanned \(cap 5\)/)
  assert.match(rendered[0].text, /\[truncated\]/)
})

test('repowiki-cards execute：usages 的导入方文件数有界并标记截断', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-usages-files-'))
  nodefs.writeFileSync(path.join(dir, 'a.ts'), 'export function parse() { return 1 }\n')
  for (let i = 0; i < 21; i++) {
    const name = `c${String(i).padStart(2, '0')}.ts`
    nodefs.writeFileSync(
      path.join(dir, name),
      "import { parse } from './a'\nexport const value = parse()\n",
    )
  }
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const cards = repowikiCardsTool(ctx)

  const out = await cards.execute({ query: 'parse', usages: true }, fakeExec)
  assert.equal(out.symbolUsages[0].filesScanned, 21, '20 个导入方 + 定义文件')
  assert.equal(out.symbolUsages[0].usages.length, 20)
  assert.equal(out.symbolUsagesSkippedFiles, 1, '第 21 个导入方文件计入缺口')
  assert.equal(out.symbolUsages[0].truncated, true)
  assert.equal(out.symbolUsagesTruncated, true)
})

test('repowiki-cards execute：引用与使用点穿过 barrel 再导出链', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-barrel-'))
  nodefs.writeFileSync(path.join(dir, 'core.ts'), 'export function parse() { return 1 }\n')
  nodefs.writeFileSync(path.join(dir, 'index.ts'), "export * from './core'\n")
  nodefs.writeFileSync(path.join(dir, 'app.ts'), "import { parse } from './index'\nexport const value = parse()\n")
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const cards = repowikiCardsTool(ctx)

  const out = await cards.execute({ query: 'parse', references: true, usages: true }, fakeExec)
  assert.deepEqual(out.references, [{
    path: 'core.ts',
    symbol: 'parse',
    referencedBy: [{ path: 'app.ts', line: 1 }, { path: 'index.ts', line: 1 }],
  }], '从 barrel 导入的最终使用方计入引用')
  assert.deepEqual(out.symbolUsages[0].importers, [
    { path: 'app.ts', line: 1 },
    { path: 'index.ts', line: 1 },
  ])
  assert.deepEqual(out.symbolUsages[0].usages, [
    { path: 'app.ts', line: 2, text: 'export const value = parse()' },
  ], 'barrel 的再导出行不产生使用点')
  assert.equal(out.symbolUsages[0].filesScanned, 3)
})

test('repowiki-cards execute：别名再导出链的引用与使用点', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-alias-barrel-'))
  nodefs.writeFileSync(path.join(dir, 'core.ts'), 'export function parse() { return 1 }\n')
  nodefs.writeFileSync(path.join(dir, 'index.ts'), "export { parse as parseValue } from './core'\n")
  nodefs.writeFileSync(path.join(dir, 'app.ts'), "import { parseValue } from './index'\nexport const value = parseValue()\n")
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const cards = repowikiCardsTool(ctx)

  const out = await cards.execute({ query: 'parse', references: true, usages: true }, fakeExec)
  assert.deepEqual(out.references, [{
    path: 'core.ts',
    symbol: 'parse',
    referencedBy: [{ path: 'app.ts', line: 1 }, { path: 'index.ts', line: 1 }],
  }], 'import { parseValue } 经别名再导出归到 core.ts 的 parse')
  assert.deepEqual(out.symbolUsages[0].importers, [
    { path: 'app.ts', line: 1 },
    { path: 'index.ts', line: 1 },
  ])
  assert.deepEqual(out.symbolUsages[0].usages, [
    { path: 'app.ts', line: 2, text: 'export const value = parseValue()' },
  ])
  assert.equal(out.symbolUsages[0].filesScanned, 3)
})

test('repowiki-cards execute：具名导入别名的引用与使用点', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-import-alias-'))
  nodefs.writeFileSync(path.join(dir, 'core.ts'), 'export function parse() { return 1 }\n')
  nodefs.writeFileSync(path.join(dir, 'app.ts'),
    "import { parse as parseValue } from './core'\nexport const value = parseValue()\n")
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const cards = repowikiCardsTool(ctx)

  const out = await cards.execute({ query: 'parse', references: true, usages: true }, fakeExec)
  assert.deepEqual(out.references, [{
    path: 'core.ts',
    symbol: 'parse',
    referencedBy: [{ path: 'app.ts', line: 1 }],
  }])
  assert.deepEqual(out.symbolUsages[0].usages, [
    { path: 'app.ts', line: 2, text: 'export const value = parseValue()' },
  ], '按本地别名 parseValue 定位使用点')
  assert.equal(out.symbolUsages[0].filesScanned, 2)
})

test('repowiki-cards execute：默认导入穿过 barrel 的引用与使用点', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-default-import-'))
  nodefs.writeFileSync(path.join(dir, 'Button.ts'), 'export default function Button() { return 1 }\n')
  nodefs.writeFileSync(path.join(dir, 'index.ts'), "export { default } from './Button'\n")
  nodefs.writeFileSync(path.join(dir, 'app.ts'), "import Btn from './index'\nexport const value = Btn()\n")
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const cards = repowikiCardsTool(ctx)

  const out = await cards.execute({ query: 'Button', references: true, usages: true }, fakeExec)
  assert.deepEqual(out.references, [{
    path: 'Button.ts',
    symbol: 'Button',
    referencedBy: [{ path: 'app.ts', line: 1 }],
  }], 'default 导入经具名 default 再导出归到 Button')
  assert.deepEqual(out.symbolUsages[0].usages, [
    { path: 'app.ts', line: 2, text: 'export const value = Btn()' },
  ], '按本地绑定名 Btn 定位使用点')
  assert.equal(out.symbolUsages[0].filesScanned, 2)
})

test('repowiki-cards execute：默认导出经别名再导出的引用与使用点', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-default-barrel-'))
  nodefs.writeFileSync(path.join(dir, 'Button.ts'), 'export default function Button() { return 1 }\n')
  nodefs.writeFileSync(path.join(dir, 'index.ts'), "export { default as Button } from './Button'\n")
  nodefs.writeFileSync(path.join(dir, 'app.ts'), "import { Button } from './index'\nexport const value = Button()\n")
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const cards = repowikiCardsTool(ctx)

  const out = await cards.execute({ query: 'Button', references: true, usages: true }, fakeExec)
  assert.deepEqual(out.references, [{
    path: 'Button.ts',
    symbol: 'Button',
    referencedBy: [{ path: 'app.ts', line: 1 }],
  }], 'default as Button 归到具名默认导出')
  assert.deepEqual(out.symbolUsages[0].usages, [
    { path: 'app.ts', line: 2, text: 'export const value = Button()' },
  ])
  assert.equal(out.symbolUsages[0].filesScanned, 2)
})

test('repowiki-cards execute：Python 包 __init__ barrel 的引用与使用点', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-py-barrel-'))
  nodefs.mkdirSync(path.join(dir, 'pkg'), { recursive: true })
  nodefs.writeFileSync(path.join(dir, 'pkg/__init__.py'), 'from .core import *\n')
  nodefs.writeFileSync(path.join(dir, 'pkg/core.py'),
    "__all__ = ['parse']\ndef parse():\n    return 1\ndef hidden():\n    return 2\n")
  nodefs.writeFileSync(path.join(dir, 'pkg/app.py'), 'from pkg import parse\nvalue = parse()\n')
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const cards = repowikiCardsTool(ctx)

  const out = await cards.execute({ query: 'parse', references: true, usages: true }, fakeExec)
  assert.deepEqual(out.references, [{
    path: 'pkg/core.py',
    symbol: 'parse',
    referencedBy: [{ path: 'pkg/__init__.py', line: 1 }, { path: 'pkg/app.py', line: 1 }],
  }], 'from pkg import parse 沿 __init__ 归到 core.py')
  assert.deepEqual(out.symbolUsages[0].usages, [
    { path: 'pkg/app.py', line: 2, text: 'value = parse()' },
  ])
  assert.equal(out.symbolUsages[0].filesScanned, 3)

  const hidden = await cards.execute({ query: 'hidden', references: true, usages: true }, fakeExec)
  assert.deepEqual(hidden.references, [], '__all__ 排除名不能被星号再导出')
  assert.deepEqual(hidden.symbolUsages[0].usages, [])
})

test('repowiki-cards execute：Rust pub use 再导出链的引用与使用点', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-rs-barrel-'))
  nodefs.mkdirSync(path.join(dir, 'src'), { recursive: true })
  nodefs.writeFileSync(path.join(dir, 'Cargo.toml'), '[package]\nname = "demo"\nversion = "0.1.0"\n')
  nodefs.writeFileSync(path.join(dir, 'src/lib.rs'), 'pub mod core;\npub use crate::core::Foo;\n')
  nodefs.writeFileSync(path.join(dir, 'src/core.rs'), 'pub struct Foo;\n')
  nodefs.writeFileSync(path.join(dir, 'src/app.rs'), 'use crate::Foo;\nfn make() -> Foo { Foo }\n')
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const cards = repowikiCardsTool(ctx)

  const out = await cards.execute({ query: 'Foo', references: true, usages: true }, fakeExec)
  assert.deepEqual(out.references, [{
    path: 'src/core.rs',
    symbol: 'Foo',
    referencedBy: [{ path: 'src/app.rs', line: 1 }, { path: 'src/lib.rs', line: 2 }],
  }], 'use crate::Foo 沿 lib.rs 的 pub use 归到 core.rs')
  assert.deepEqual(out.symbolUsages[0].usages, [
    { path: 'src/app.rs', line: 2, text: 'fn make() -> Foo { Foo }' },
  ])
  assert.equal(out.symbolUsages[0].filesScanned, 3)
})

test('repowiki-cards execute：命名空间导入作为潜在引用与使用点', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-ns-'))
  nodefs.writeFileSync(path.join(dir, 'a.ts'), 'export function parse() { return 1 }\n')
  nodefs.writeFileSync(path.join(dir, 'ns.ts'), "import * as a from './a'\nexport const value = a.parse()\n")
  nodefs.writeFileSync(path.join(dir, 'barrel.ts'), "export * from './a'\n")
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const cards = repowikiCardsTool(ctx)

  const out = await cards.execute({ query: 'parse', references: true, usages: true }, fakeExec)
  assert.deepEqual(out.references, [{
    path: 'a.ts',
    symbol: 'parse',
    referencedBy: [{ path: 'barrel.ts', line: 1 }, { path: 'ns.ts', line: 1 }],
  }], '命名空间导入与 export * 都作为潜在引用')
  assert.deepEqual(out.symbolUsages[0].importers, [
    { path: 'barrel.ts', line: 1 },
    { path: 'ns.ts', line: 1 },
  ])
  assert.deepEqual(out.symbolUsages[0].usages, [
    { path: 'ns.ts', line: 2, text: 'export const value = a.parse()' },
  ], '通配符导入方仍要经词法扫描确认实际使用')
  assert.equal(out.symbolUsages[0].filesScanned, 3, '定义文件 + 两个通配符导入方')
})

test('repowiki-cards execute：hybrid=true 用 BM25 重排且保持召回边界', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-tool-hybrid-'))
  nodefs.writeFileSync(path.join(dir, 'a.ts'), 'export function parseConfig() {}\n')
  nodefs.writeFileSync(path.join(dir, 'b.ts'), 'export function parseTemplate() {}\n')
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const cards = repowikiCardsTool(ctx)

  const plain = await cards.execute({ query: 'parse' }, fakeExec)
  assert.equal(plain.hybrid, false, '默认关闭混合检索')
  assert.equal(plain.total, 2)

  const hybrid = await cards.execute({ query: 'parse', hybrid: true }, fakeExec)
  assert.equal(hybrid.indexed, true)
  assert.equal(hybrid.hybrid, true)
  assert.equal(hybrid.total, 2, '混合检索不扩大召回')
  assert.deepEqual(
    hybrid.matches.map(match => match.path).sort(),
    plain.matches.map(match => match.path).sort(),
  )
  const rendered = cards.output.render({}, hybrid)[0].text
  assert.match(rendered, /Ranking: hybrid BM25/, '渲染披露使用的排序方式')

  // 无符号命中时混合检索不凭正文造出结果
  const noHit = await cards.execute({ query: 'zzzznotfound', hybrid: true }, fakeExec)
  assert.equal(noHit.hybrid, false)
  assert.equal(noHit.total, 0)
})
