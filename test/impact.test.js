/**
 * 变更影响面：路径匹配、反向 BFS、循环/枢纽、文档影响、风险分层与工具接线。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import * as nodefs from 'node:fs'
import * as path from 'node:path'
import * as os from 'node:os'
import { makeFakeFs } from './fake-fs.mjs'
import {
  classifyImpactConfinement,
  normalizeImpactPath, matchChangedPaths, computeImpact, computeSymbolImpact, resolveSymbolChanges,
  cyclesForChanged, hubsForChanged, affectedDocs, assessRisk,
} from '../src/impact.js'
import { repowikiImpactTool } from '../src/tool-impact.js'
import { repowikiIndexTool } from '../src/tool-index.js'
import { repowikiEditTool } from '../src/tool-edit.js'

// 固定环境语言，避免测试机 LANG 不同导致 fallback/preferred 分支漂移
process.env.LANG = 'en'

/** 最小 ctx。 */
function makeCtx(dir) {
  return { fs: makeFakeFs(dir), workingDirectory: { get: () => dir } }
}

/** 最小 exec。 */
const fakeExec = { signal: new AbortController().signal, agent: { id: 'owner' } }

/** 建一个带索引文件的最小索引文档。 */
function indexWith(paths) {
  return {
    files: paths.map(path => ({
      path,
      lang: 'typescript',
      symbols: [{ name: 'x', kind: 'function', line: 1, endLine: 1, exported: true }],
      digest: `digest:${path}`,
    })),
    edges: [],
  }
}

test('impact：路径归一与精确/后缀/basename/歧义/未命中', () => {
  assert.equal(normalizeImpactPath('./src\\a.ts'), 'src/a.ts')
  assert.equal(normalizeImpactPath('  //src//a.ts '), 'src/a.ts')
  const index = indexWith(['src/a.ts', 'other/a.ts', 'src/lib/b.ts', 'unique/c.ts'])
  const exact = matchChangedPaths(index, ['src/a.ts'])
  assert.deepEqual(exact, { matched: ['src/a.ts'], unmatched: [], ambiguous: [] })
  const absolute = matchChangedPaths(index, ['/repo/src/a.ts'], '/repo')
  assert.deepEqual(absolute.matched, ['src/a.ts'])
  const windows = matchChangedPaths(index, ['C:\\repo\\src\\a.ts'], 'C:/repo')
  assert.deepEqual(windows.matched, ['src/a.ts'])
  const suffix = matchChangedPaths(index, ['lib/b.ts'])
  assert.deepEqual(suffix.matched, ['src/lib/b.ts'])
  const ambiguous = matchChangedPaths(index, ['a.ts'])
  assert.equal(ambiguous.matched.length, 0)
  assert.deepEqual(ambiguous.ambiguous, [{ query: 'a.ts', candidates: ['other/a.ts', 'src/a.ts'] }])
  const missing = matchChangedPaths(index, ['nope.ts'])
  assert.deepEqual(missing.unmatched, ['nope.ts'])
  const caseInsensitive = matchChangedPaths(index, ['SRC/A.TS'])
  assert.deepEqual(caseInsensitive.matched, ['src/a.ts'])
})

test('impact：多源反向 BFS 最小跳数、符号只附直接依赖、截断统计精确', () => {
  const edges = [
    { from: 'b.ts', to: 'a.ts', symbols: ['a1'] },
    { from: 'c.ts', to: 'b.ts', symbols: ['b1'] },
    { from: 'd.ts', to: 'b.ts', symbols: ['b1'] },
    { from: 'e.ts', to: 'a.ts', symbols: ['a2'] },
  ]
  const full = computeImpact(edges, ['a.ts'], 2, 10)
  assert.equal(full.total, 4)
  assert.equal(full.direct, 2)
  assert.equal(full.truncated, false)
  assert.deepEqual(full.impacted, [
    { path: 'b.ts', depth: 1, symbols: ['a1'] },
    { path: 'e.ts', depth: 1, symbols: ['a2'] },
    { path: 'c.ts', depth: 2, symbols: [] },
    { path: 'd.ts', depth: 2, symbols: [] },
  ])
  const oneHop = computeImpact(edges, ['a.ts'], 1, 10)
  assert.equal(oneHop.total, 2)
  assert.equal(oneHop.impacted.every(item => item.depth === 1), true)
  const capped = computeImpact(edges, ['a.ts'], 2, 2)
  assert.equal(capped.impacted.length, 2)
  assert.equal(capped.total, 4, '截断后仍继续计数')
  assert.equal(capped.truncated, true)
})

test('impact：符号过滤只保留具名导入证据，传递层保持保守且总数有界', () => {
  const index = indexWith(['src/a.ts'])
  index.files[0].symbols = [
    { name: 'a1', kind: 'function', line: 1 },
    { name: 'a2', kind: 'function', line: 2 },
  ]
  const resolved = resolveSymbolChanges(index, ['src/a.ts'], ['a1', 'src/a.ts#a2', 'missing'])
  assert.deepEqual(resolved.resolved.map(item => `${item.path}#${item.name}`), ['src/a.ts#a1', 'src/a.ts#a2'])
  assert.deepEqual(resolved.unmatched, ['missing'])
  const edges = [
    { from: 'b.ts', to: 'src/a.ts', line: 3, symbols: ['a1'] },
    { from: 'other.ts', to: 'src/a.ts', line: 4, symbols: ['a2'] },
    { from: 'side-effect.ts', to: 'src/a.ts', line: 5, symbols: [] },
    { from: 'c.ts', to: 'b.ts', symbols: ['b1'] },
    { from: 'd.ts', to: 'c.ts', symbols: ['c1'] },
  ]
  const one = computeSymbolImpact(edges, resolved.resolved.filter(item => item.name === 'a1'), 3, 10)
  assert.equal(one.direct, 1)
  assert.equal(one.total, 3)
  assert.deepEqual(one.impacted, [
    { path: 'b.ts', depth: 1, symbols: ['a1'] },
    { path: 'c.ts', depth: 2, symbols: [] },
    { path: 'd.ts', depth: 3, symbols: [] },
  ])
  assert.deepEqual(one.references, [{ path: 'b.ts', line: 3, symbols: ['a1'] }])
  const all = computeSymbolImpact(edges, resolved.resolved, 1, 10)
  assert.equal(all.total, 2, '同文件其他符号的导入方可单独纳入，但副作用导入不算符号引用')
  assert.deepEqual(all.impacted.map(item => item.path), ['b.ts', 'other.ts'])
  const empty = computeSymbolImpact(edges, [], 2, 10)
  assert.equal(empty.total, 0, '未解析符号不能静默放大为文件级影响')
})

test('impact：命名空间导入按通配符纳入符号级影响', () => {
  const index = indexWith(['src/a.ts'])
  index.files[0].symbols = [
    { name: 'a1', kind: 'function', line: 1 },
    { name: 'a2', kind: 'function', line: 2 },
  ]
  const resolved = resolveSymbolChanges(index, ['src/a.ts'], ['a1'])
  const edges = [
    { from: 'ns.ts', to: 'src/a.ts', line: 1, symbols: ['*'] },
    { from: 'b.ts', to: 'src/a.ts', line: 2, symbols: ['a2'] },
  ]
  const result = computeSymbolImpact(edges, resolved.resolved, 1, 10)
  assert.equal(result.direct, 1, '通配符导入计入 a1 的直接影响')
  assert.deepEqual(result.impacted, [{ path: 'ns.ts', depth: 1, symbols: ['a1'] }])
  assert.deepEqual(result.references, [{ path: 'ns.ts', line: 1, symbols: ['a1'] }])
})

test('impact：Dart 通配导入只计入公开顶层声明', () => {
  const files = [
    {
      path: 'lib/widgets.dart',
      lang: 'dart',
      symbols: [
        { name: 'Widget', kind: 'class', exported: true },
        { name: '_Private', kind: 'class', exported: false },
        { name: 'build', kind: 'method', exported: true, parent: 'Widget' },
      ],
    },
  ]
  const result = computeSymbolImpact(
    [{ from: 'lib/app.dart', to: 'lib/widgets.dart', line: 1, symbols: ['*'] }],
    [
      { path: 'lib/widgets.dart', name: 'Widget' },
      { path: 'lib/widgets.dart', name: '_Private' },
      { path: 'lib/widgets.dart', name: 'build' },
    ],
    1, 10, files,
  )
  assert.equal(result.direct, 1)
  assert.deepEqual(result.impacted, [{ path: 'lib/app.dart', depth: 1, symbols: ['Widget'] }])
  assert.deepEqual(result.references, [{ path: 'lib/app.dart', line: 1, symbols: ['Widget'] }])
})

test('impact：Rust/Go 通配导入只计入公开模块级符号', () => {
  const files = [
    {
      path: 'src/lib.rs',
      lang: 'rust',
      symbols: [
        { name: 'PublicFn', kind: 'function', exported: true },
        { name: 'private_fn', kind: 'function', exported: false },
        { name: 'run', kind: 'method', exported: true, parent: 'Thing' },
      ],
    },
  ]
  const result = computeSymbolImpact(
    [{ from: 'src/app.rs', to: 'src/lib.rs', line: 1, symbols: ['*'] }],
    [
      { path: 'src/lib.rs', name: 'PublicFn' },
      { path: 'src/lib.rs', name: 'private_fn' },
      { path: 'src/lib.rs', name: 'run' },
    ],
    1, 10, files,
  )
  assert.equal(result.direct, 1)
  assert.deepEqual(result.impacted, [{ path: 'src/app.rs', depth: 1, symbols: ['PublicFn'] }])
  assert.deepEqual(result.references, [{ path: 'src/app.rs', line: 1, symbols: ['PublicFn'] }])
})

test('impact：barrel 再导出链把最终导入方与中间 barrel 计入直接影响', () => {
  const edges = [
    { from: 'index.ts', to: 'core.ts', kind: 'export-from', line: 1, symbols: ['*'] },
    { from: 'outer.ts', to: 'index.ts', kind: 'export-from', line: 1, symbols: ['*'] },
    { from: 'app.ts', to: 'outer.ts', kind: 'import', line: 2, symbols: ['parse'] },
  ]
  const files = [
    { path: 'index.ts', symbols: [] },
    { path: 'outer.ts', symbols: [] },
    { path: 'core.ts', symbols: [{ name: 'parse', exported: true }] },
  ]
  const result = computeSymbolImpact(
    edges, [{ path: 'core.ts', name: 'parse' }], 1, 10, files,
  )
  assert.equal(result.direct, 3, 'barrel 与最终导入方都是直接影响')
  assert.deepEqual(result.impacted.map(item => [item.path, item.depth, item.symbols]), [
    ['app.ts', 1, ['parse']],
    ['index.ts', 1, ['parse']],
    ['outer.ts', 1, ['parse']],
  ])
  assert.deepEqual(result.references, [
    { path: 'app.ts', line: 2, symbols: ['parse'] },
    { path: 'index.ts', line: 1, symbols: ['parse'] },
    { path: 'outer.ts', line: 1, symbols: ['parse'] },
  ])
})

test('repowiki-impact：符号模式穿过 barrel 再导出链', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-impact-barrel-'))
  nodefs.mkdirSync(path.join(dir, 'src'), { recursive: true })
  nodefs.writeFileSync(path.join(dir, 'src/core.ts'), 'export function parse() { return 1 }\n')
  nodefs.writeFileSync(path.join(dir, 'src/index.ts'), "export * from './core'\n")
  nodefs.writeFileSync(path.join(dir, 'src/app.ts'),
    "import { parse } from './index';\nexport const value = parse();\n")
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const tool = repowikiImpactTool(ctx)

  const out = await tool.execute({ paths: ['src/core.ts'], symbols: ['parse'], depth: 1 }, fakeExec)
  assert.equal(out.scope, 'symbol')
  assert.equal(out.impactedDirect, 2, 'barrel 与最终导入方都是直接影响')
  assert.equal(out.impactedTotal, 2)
  assert.deepEqual(out.impacted.map(item => item.path), ['src/app.ts', 'src/index.ts'])
  assert.deepEqual(out.symbolReferences, [
    { path: 'src/app.ts', line: 1, symbols: ['parse'] },
    { path: 'src/index.ts', line: 1, symbols: ['parse'] },
  ])
  assert.deepEqual(out.usages, [{ path: 'src/app.ts', symbol: 'parse', line: 2, text: 'export const value = parse();' }])
})

test('impact：循环组按变更成员过滤并给出代表路径', () => {
  const edges = [
    { from: 'a.ts', to: 'b.ts' },
    { from: 'b.ts', to: 'a.ts' },
    { from: 'c.ts', to: 'a.ts' },
    { from: 'd.ts', to: 'c.ts' },
  ]
  const hit = cyclesForChanged(edges, ['a.ts'])
  assert.equal(hit.cycles.length, 1)
  assert.equal(hit.cycles[0].size, 2)
  assert.deepEqual(hit.cycles[0].contains, ['a.ts'])
  assert.deepEqual(hit.cycles[0].sample, ['a.ts', 'b.ts', 'a.ts'])
  const miss = cyclesForChanged(edges, ['d.ts'])
  assert.equal(miss.cycles.length, 0)
})

test('impact：循环过滤不受展示上限影响（>100 个无关环仍能命中）', () => {
  const edges = []
  for (let i = 0; i < 120; i++) {
    const dir = `u${String(i).padStart(3, '0')}`
    edges.push({ from: `${dir}/a.ts`, to: `${dir}/b.ts` })
    edges.push({ from: `${dir}/b.ts`, to: `${dir}/a.ts` })
  }
  edges.push({ from: 'z/a.ts', to: 'z/b.ts' }, { from: 'z/b.ts', to: 'z/a.ts' })
  const hit = cyclesForChanged(edges, ['z/a.ts'])
  assert.equal(hit.cycles.length, 1, '只返回含变更文件的组，而不是前 100 个无关组')
  assert.deepEqual(hit.cycles[0].contains, ['z/a.ts'])
  assert.equal(hit.truncated, false)
})

test('impact：变更文件的 fan-in 去重并排序', () => {
  const edges = [
    { from: 'b.ts', to: 'a.ts' },
    { from: 'c.ts', to: 'a.ts' },
    { from: 'c.ts', to: 'b.ts' },
    { from: 'a.ts', to: 'a.ts' },
  ]
  assert.deepEqual(hubsForChanged(edges, ['a.ts', 'b.ts']), [
    { path: 'a.ts', dependents: 2 },
    { path: 'b.ts', dependents: 1 },
  ])
})

test('impact：卡片陈旧判定与 Wiki 章节引用', () => {
  const manifest = {
    pages: [{
      slug: 'arch',
      title: 'Architecture',
      sources: ['a.ts'],
      sections: [
        { heading: 'Imports', sources: ['a.ts#L3-L4'] },
        { heading: 'Flow', sources: ['b.ts'] },
      ],
    }],
  }
  const cardsMap = new Map([['a.ts', { meta: { title: 'Card A', sourceDigest: 'old' }, path: 'knowledge/zh/a.md' }]])
  const docs = affectedDocs({
    changed: ['a.ts'],
    cardsMap,
    digests: new Map([['a.ts', 'new']]),
    manifest,
  })
  assert.deepEqual(docs.cards, [{ path: 'a.ts', title: 'Card A', stale: true }])
  assert.deepEqual(docs.wiki, [{ path: 'a.ts', slug: 'arch', title: 'Architecture', sections: ['Imports'] }])
  assert.equal(docs.wikiTruncated, false)
})

test('impact：风险分层显式列出计分因子', () => {
  const none = assessRisk({ direct: 0, total: 0, cycles: 0, hubs: [] })
  assert.deepEqual(none, { score: 0, level: 'low', factors: [] })
  const moderate = assessRisk({ direct: 3, total: 5, cycles: 1, hubs: [{ path: 'a.ts', dependents: 7 }] })
  assert.equal(moderate.score, 34)
  assert.equal(moderate.level, 'moderate')
  assert.equal(moderate.factors.length, 4)
  const critical = assessRisk({ direct: 10, total: 40, cycles: 2, hubs: [{ path: 'a.ts', dependents: 12 }] })
  assert.equal(critical.score, 100)
  assert.equal(critical.level, 'critical')
})

test('repowiki-impact：真实链路输出影响面/卡片/风险', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-impact-'))
  nodefs.mkdirSync(path.join(dir, 'src'), { recursive: true })
  nodefs.writeFileSync(path.join(dir, 'src/a.ts'),
    "export function a1() {}\nexport function a2() {}\n")
  nodefs.writeFileSync(path.join(dir, 'src/b.ts'),
    "import {\n  a1,\n} from './a';\nexport const b1 = a1;\n")
  nodefs.writeFileSync(path.join(dir, 'src/c.ts'),
    "import { b1 } from './b';\nexport const c1 = b1;\n")
  nodefs.writeFileSync(path.join(dir, 'src/d.ts'),
    "import { a2 } from './a';\nexport const d1 = a2;\n")
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  await repowikiEditTool(ctx).execute({
    action: 'create', path: 'src/a.ts', title: '入口 A', body: '核心入口。', locale: 'zh',
  }, fakeExec)

  const tool = repowikiImpactTool(ctx)
  const out = await tool.execute({ paths: ['src/a.ts'], depth: 2 }, fakeExec)
  assert.equal(out.indexed, true)
  assert.deepEqual(out.changed, [{ path: 'src/a.ts', lang: 'typescript', symbols: 2 }])
  assert.equal(out.impactedDirect, 2)
  assert.equal(out.impactedTotal, 3)
  assert.deepEqual(out.impacted.map(item => item.path), ['src/b.ts', 'src/d.ts', 'src/c.ts'])
  assert.equal(out.hubs[0].path, 'src/a.ts')
  assert.equal(out.cards.length, 1)
  assert.equal(out.cards[0].stale, true)
  assert.equal(out.locale, 'zh')
  assert.equal(out.localeSource, 'fallback')
  assert.equal(out.risk.level, 'low')
  const rendered = tool.output.render({}, out)
  assert.match(rendered[0].text, /Impact for 1 changed file/)
  assert.match(rendered[0].text, /2 direct \/ 1 transitive/)
  assert.match(rendered[0].text, /Risk: low \(9\/100\)/)
})

test('repowiki-impact：符号模式给出精确直接依赖与文件级上界', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-impact-symbol-'))
  nodefs.mkdirSync(path.join(dir, 'src'), { recursive: true })
  nodefs.writeFileSync(path.join(dir, 'src/a.ts'),
    "export function a1() {}\nexport function a2() {}\n")
  nodefs.writeFileSync(path.join(dir, 'src/b.ts'),
    "import {\n  a1,\n} from './a';\nexport const b1 = a1;\n")
  nodefs.writeFileSync(path.join(dir, 'src/c.ts'),
    "import { b1 } from './b';\nexport const c1 = b1;\n")
  nodefs.writeFileSync(path.join(dir, 'src/d.ts'),
    "import { a2 } from './a';\nexport const d1 = a2;\n")
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const tool = repowikiImpactTool(ctx)
  const out = await tool.execute({ paths: ['src/a.ts'], symbols: ['a1'], depth: 2 }, fakeExec)
  assert.equal(out.scope, 'symbol')
  assert.deepEqual(out.symbolChanges.map(item => `${item.path}#${item.name}`), ['src/a.ts#a1'])
  assert.equal(out.impactedDirect, 1)
  assert.equal(out.impactedTotal, 2)
  assert.equal(out.conservativeImpactedTotal, 3)
  assert.deepEqual(out.impacted.map(item => item.path), ['src/b.ts', 'src/c.ts'])
  assert.equal(out.symbolReferences[0].path, 'src/b.ts')
  assert.ok(out.symbolReferences[0].line > 0)
  assert.deepEqual(out.usages, [{ path: 'src/b.ts', symbol: 'a1', line: 4, text: 'export const b1 = a1;' }])
  assert.equal(out.usagesScanned, 1)
  assert.equal(out.usagesSkippedFiles, 0)
  assert.equal(out.usagesTruncated, false)
  assert.deepEqual(out.usagesUnreadable, [])
  const rendered = tool.output.render({}, out)[0].text
  assert.match(rendered, /\[symbol scope\]/)
  assert.match(rendered, /File-level upper bound: 3/)
  assert.match(rendered, /import evidence: src\/b.ts/)
  assert.match(rendered, /Usage evidence \(lexical occurrences, not resolved call sites\):/)
  assert.match(rendered, /src\/b\.ts:4 \(a1\)/)

  const noUsages = await tool.execute({ paths: ['src/a.ts'], symbols: ['a1'], includeUsages: false }, fakeExec)
  assert.deepEqual(noUsages.usages, [])
  assert.equal(noUsages.usagesScanned, 0)
  assert.equal(noUsages.usagesSkippedFiles, 0)
  assert.doesNotMatch(tool.output.render({}, noUsages)[0].text, /Usage evidence/)

  const missing = await tool.execute({ paths: ['src/a.ts'], symbols: ['notThere'] }, fakeExec)
  assert.equal(missing.impactedTotal, 0)
  assert.deepEqual(missing.unmatchedSymbols, ['notThere'])
  assert.match(missing.hint, /not broadened to file scope/)
})

test('repowiki-impact：使用点扫描读取失败如实披露而非当作零使用', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-impact-usage-fail-'))
  nodefs.mkdirSync(path.join(dir, 'src'), { recursive: true })
  nodefs.writeFileSync(path.join(dir, 'src/a.ts'), 'export function a1() {}\n')
  nodefs.writeFileSync(path.join(dir, 'src/b.ts'),
    "import { a1 } from './a';\nexport const b1 = a1;\n")
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  nodefs.rmSync(path.join(dir, 'src/b.ts'))
  const tool = repowikiImpactTool(ctx)
  const out = await tool.execute({ paths: ['src/a.ts'], symbols: ['a1'] }, fakeExec)
  assert.deepEqual(out.usagesUnreadable, ['src/b.ts'])
  assert.deepEqual(out.usages, [])
  assert.equal(out.usagesScanned, 0)
  assert.equal(out.usagesSkippedFiles, 1)
  assert.match(out.hint, /Usage scan could not read: src\/b\.ts/)
  assert.match(out.hint, /unknown, not absent/)
  const rendered = tool.output.render({}, out)[0].text
  assert.match(rendered, /Unreadable for usage scan: src\/b\.ts/)
})

test('repowiki-impact：导入但未使用时明确报告无词法出现', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-impact-usage-none-'))
  nodefs.mkdirSync(path.join(dir, 'src'), { recursive: true })
  nodefs.writeFileSync(path.join(dir, 'src/a.ts'), 'export function a1() {}\n')
  nodefs.writeFileSync(path.join(dir, 'src/b.ts'),
    "import { a1 } from './a';\nexport const b1 = 1;\n")
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const tool = repowikiImpactTool(ctx)
  const out = await tool.execute({ paths: ['src/a.ts'], symbols: ['a1'] }, fakeExec)
  assert.deepEqual(out.usages, [])
  assert.equal(out.usagesScanned, 1)
  assert.equal(out.usagesTruncated, false)
  assert.match(tool.output.render({}, out)[0].text, /no lexical occurrence in the scanned importer files/)
})

test('repowiki-impact：使用点文件数有上限并披露跳过数', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-impact-usage-cap-'))
  nodefs.mkdirSync(path.join(dir, 'src'), { recursive: true })
  nodefs.writeFileSync(path.join(dir, 'src/a.ts'), 'export function a1() {}\n')
  for (let index = 0; index < 21; index++) {
    nodefs.writeFileSync(path.join(dir, `src/use${String(index).padStart(2, '0')}.ts`),
      `import { a1 } from './a';\nexport const v${index} = a1;\n`)
  }
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const tool = repowikiImpactTool(ctx)
  const out = await tool.execute({ paths: ['src/a.ts'], symbols: ['a1'] }, fakeExec)
  assert.equal(out.usages.length, 20)
  assert.equal(out.usagesScanned, 20)
  assert.equal(out.usagesSkippedFiles, 1)
  assert.equal(out.usagesTruncated, false)
  assert.match(out.hint, /Usage scan covered 20 importer file\(s\); the rest were skipped by the 20-file cap\./)
  const rendered = tool.output.render({}, out)[0].text
  assert.match(rendered, /12 more usage site\(s\) omitted/)
})

test('repowiki-impact：使用点总量上限 100 并如实标记截断', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-impact-usage-total-'))
  nodefs.mkdirSync(path.join(dir, 'src'), { recursive: true })
  const names = Array.from({ length: 11 }, (_, index) => `s${index}`)
  nodefs.writeFileSync(path.join(dir, 'src/a.ts'),
    names.map(name => `export function ${name}() {}`).join('\n'))
  const calls = names.flatMap(name => Array.from({ length: 10 }, () => `call(${name});`))
  nodefs.writeFileSync(path.join(dir, 'src/b.ts'),
    `import { ${names.join(', ')} } from './a';\n${calls.join('\n')}\n`)
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const tool = repowikiImpactTool(ctx)
  const out = await tool.execute({ paths: ['src/a.ts'], symbols: names }, fakeExec)
  assert.equal(out.usages.length, 100)
  assert.equal(out.usagesTruncated, true)
  assert.match(out.hint, /Usage evidence is capped at 10 sites per symbol and 100 in total\./)
})

test('impact：受影响测试按路径启发式单列并排除变更自身', () => {
  const edges = [
    { from: 'b.test.ts', to: 'a.ts', symbols: ['a1'] },
    { from: 'c.ts', to: 'a.ts', symbols: ['a1'] },
    { from: 'd.spec.ts', to: 'c.ts', symbols: ['c1'] },
  ]
  const result = computeImpact(edges, ['a.ts'], 2, 10)
  assert.deepEqual(result.tests, [
    { path: 'b.test.ts', depth: 1 },
    { path: 'd.spec.ts', depth: 2 },
  ])
  assert.equal(result.testsTruncated, false)
  const changedTest = computeImpact(edges, ['b.test.ts'], 2, 10)
  assert.ok(!changedTest.tests.some(item => item.path === 'b.test.ts'))
})

test('repowiki-impact：受影响测试单独列出并进入验证建议', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-impact-tests-'))
  nodefs.mkdirSync(path.join(dir, 'src'), { recursive: true })
  nodefs.writeFileSync(path.join(dir, 'src/a.ts'), 'export function a1() {}\n')
  nodefs.writeFileSync(path.join(dir, 'src/use.ts'),
    "import { a1 } from './a';\nexport const use = a1;\n")
  nodefs.writeFileSync(path.join(dir, 'src/a.test.ts'),
    "import { a1 } from './a';\ntest('a1', () => a1());\n")
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const tool = repowikiImpactTool(ctx)

  const fileScope = await tool.execute({ paths: ['src/a.ts'] }, fakeExec)
  assert.deepEqual(fileScope.affectedTests, [{ path: 'src/a.test.ts', depth: 1 }])
  assert.equal(fileScope.affectedTestsTruncated, false)
  const rendered = tool.output.render({}, fileScope)[0].text
  assert.match(rendered, /Affected tests: src\/a\.test\.ts/)
  assert.match(rendered, /Run the 1 affected test file\(s\) first: src\/a\.test\.ts/)

  const symbolScope = await tool.execute({ paths: ['src/a.ts'], symbols: ['a1'] }, fakeExec)
  assert.deepEqual(symbolScope.affectedTests, [{ path: 'src/a.test.ts', depth: 1 }])
  assert.match(tool.output.render({}, symbolScope)[0].text, /Affected tests: src\/a\.test\.ts/)
})

test('repowiki-impact：无索引与无匹配的降级', async () => {
  const empty = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-impact-empty-'))
  const noIndex = await repowikiImpactTool(makeCtx(empty)).execute({ paths: ['x.ts'] }, fakeExec)
  assert.equal(noIndex.indexed, false)
  assert.match(noIndex.hint, /repowiki-index/)
  assert.match(repowikiImpactTool(makeCtx(empty)).output.render({}, noIndex)[0].text, /repowiki-index/)

  nodefs.writeFileSync(path.join(empty, 'a.ts'), 'export const a = 1\n')
  const ctx = makeCtx(empty)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const noPaths = await repowikiImpactTool(ctx).execute({}, fakeExec)
  assert.equal(noPaths.changed.length, 0)
  assert.match(noPaths.hint, /paths is required/)
  assert.match(repowikiImpactTool(ctx).output.render({}, noPaths)[0].text, /paths is required/)
  const miss = await repowikiImpactTool(ctx).execute({ paths: ['nope.ts'] }, fakeExec)
  assert.equal(miss.indexed, true)
  assert.deepEqual(miss.unmatched, ['nope.ts'])
  assert.equal(miss.changed.length, 0)
  assert.match(repowikiImpactTool(ctx).output.render({}, miss)[0].text, /None of the paths match/)
})

test('repowiki-impact：架构上下文（层归属/跨层影响/热点）', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-impact-arch-'))
  nodefs.mkdirSync(path.join(dir, 'src/ui'), { recursive: true })
  nodefs.mkdirSync(path.join(dir, 'src/core'), { recursive: true })
  const coreLines = ['export function b() {']
  for (let i = 0; i < 6; i++) coreLines.push('  if (x) { return 1 }')
  coreLines.push('}')
  nodefs.writeFileSync(path.join(dir, 'src/core/b.ts'), coreLines.join('\n') + '\n')
  nodefs.writeFileSync(path.join(dir, 'src/ui/a.ts'),
    "import { b } from '../core/b'\nexport const a = b()\n")
  nodefs.mkdirSync(path.join(dir, '.dsh-repowiki'), { recursive: true })
  nodefs.writeFileSync(path.join(dir, '.dsh-repowiki/repowiki-plan.json'), JSON.stringify({
    complexityThreshold: 5,
    layers: [
      { name: 'ui', paths: ['src/ui'], mayDependOn: ['core'] },
      { name: 'core', paths: ['src/core'], mayDependOn: [] },
    ],
  }))
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const tool = repowikiImpactTool(ctx)
  const out = await tool.execute({ paths: ['src/core/b.ts'], depth: 2 }, fakeExec)

  assert.deepEqual(out.architecture.changedLayers, ['core'])
  assert.deepEqual(out.architecture.impactedLayers, [{ layer: 'ui', files: 1 }])
  assert.deepEqual(out.architecture.crossLayerPairs, [{ from: 'ui', to: 'core', count: 1 }])
  assert.equal(out.architecture.hotspotTotal, 1)
  assert.equal(out.architecture.hotspots[0].name, 'b')
  assert.match(out.hint ?? '', /crosses declared layers/)
  assert.match(out.hint ?? '', /high-complexity function/)
  const rendered = tool.output.render({}, out)[0].text
  assert.match(rendered, /Architecture: layers ui \(1\), core \(1\)/)
  assert.match(rendered, /cross-layer ui → core \(1\)/)
  assert.match(rendered, /hotspots 1/)
})

test('impact：函数级调用点把调用方计为直接受影响并单独报告 callImpact', () => {
  const edges = [{ from: 'b.ts', to: 'a.ts', symbols: ['compute'], line: 1 }]
  const calls = [
    { from: 'c.ts', fromSymbol: 'run', line: 5, to: 'a.ts', toSymbol: 'compute' },
    // 同一调用点重复：去重后只算一条证据
    { from: 'c.ts', fromSymbol: 'run', line: 5, to: 'a.ts', toSymbol: 'compute' },
    // 不是变更符号：不进入影响面
    { from: 'a.ts', fromSymbol: 'compute', line: 3, to: 'a.ts', toSymbol: 'helper' },
  ]
  const resolved = [{ path: 'a.ts', name: 'compute', kind: 'function', line: 1 }]
  const withCalls = computeSymbolImpact(edges, resolved, 1, 50, [], calls)
  assert.equal(withCalls.direct, 2, 'import 方与调用方都是直接受影响')
  assert.ok(withCalls.impacted.some(item => item.path === 'c.ts' && item.depth === 1))
  assert.deepEqual(withCalls.callImpact, [
    { path: 'c.ts', line: 5, symbol: 'compute', caller: 'run', target: 'a.ts' },
  ])
  assert.equal(withCalls.callImpactTruncated, false)
  const without = computeSymbolImpact(edges, resolved, 1, 50, [], [])
  assert.equal(without.direct, 1)
  assert.deepEqual(without.callImpact, [], '关闭调用图时完全回退到 import 证据')
})

test('impact：已解析调用点计入风险因子', () => {
  const plain = assessRisk({ direct: 0, total: 0, cycles: 0, hubs: [] })
  const withCalls = assessRisk({ direct: 0, total: 0, cycles: 0, hubs: [], callSites: 8 })
  assert.ok(withCalls.score > plain.score)
  assert.ok(withCalls.factors.some(factor => /call site/.test(factor)))
})

test('impact：符号级工具经独立 calls 报告无 import 的调用方（可关闭）', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-impact-cg-'))
  nodefs.writeFileSync(path.join(dir, 'a.ts'),
    'export function compute() { return helper() }\nexport function helper() { return 1 }\n')
  nodefs.writeFileSync(path.join(dir, 'c.ts'),
    'import { compute } from "./a"\nexport function run() { return compute() }\n')
  // d.ts 不导入 compute，但按唯一定义归因仍有一条调用边
  nodefs.writeFileSync(path.join(dir, 'd.ts'), 'export function run2() { return compute() }\n')
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const tool = repowikiImpactTool(ctx)
  const args = { paths: ['a.ts'], symbols: ['compute'], includeUsages: false }

  const on = await tool.execute(args, fakeExec)
  assert.ok(on.callImpact.some(site => site.path === 'd.ts' && site.symbol === 'compute'))
  assert.ok(on.impacted.some(item => item.path === 'd.ts' && item.depth === 1))
  assert.ok(on.risk.factors.some(factor => /call site/.test(factor)))
  const rendered = tool.output.render({}, on)[0].text
  assert.match(rendered, /call evidence: d\.ts/)

  const off = await tool.execute({ ...args, includeCallGraph: false }, fakeExec)
  assert.deepEqual(off.callImpact, [])
  assert.ok(!off.impacted.some(item => item.path === 'd.ts'), '关闭后无 import 的调用方不再受影响')
  assert.ok(off.impacted.some(item => item.path === 'c.ts'), 'import 方仍正常报告')
})

test('impact：影响面落点分类只按路径启发式判断', () => {
  assert.deepEqual(classifyImpactConfinement([]), { state: 'none', testFiles: 0, total: 0 })
  assert.deepEqual(classifyImpactConfinement(['tests/a.test.js', 'test/b.js']), { state: 'tests', testFiles: 2, total: 2 })
  assert.deepEqual(classifyImpactConfinement(['src/a.js', 'test/b.js']), { state: 'mixed', testFiles: 1, total: 2 })
  assert.deepEqual(classifyImpactConfinement(['src/a.js', { path: 'src/b.js' }]), { state: 'production', testFiles: 0, total: 2 })
  // 同一路径重复出现只算一次
  assert.deepEqual(classifyImpactConfinement(['test/a.js', 'test/a.js']), { state: 'tests', testFiles: 1, total: 1 })
})

test('impact：调用爆炸半径计入风险，测试内收敛减免', () => {
  const plain = assessRisk({ direct: 0, total: 0, cycles: 0, hubs: [] })
  const wide = assessRisk({ direct: 0, total: 0, cycles: 0, hubs: [], callBlast: 8 })
  assert.equal(wide.score, plain.score + 8)
  assert.ok(wide.factors.some(f => /8 caller function\(s\) depend on changed symbol/.test(f)))
  const narrow = assessRisk({ direct: 0, total: 0, cycles: 0, hubs: [], callBlast: 2 })
  assert.ok(!narrow.factors.some(f => /caller function/.test(f)), '低于阈值不加分不点名')
  // 影响面全在测试里：减分，但不低于 0
  const confined = assessRisk({ direct: 4, total: 4, cycles: 0, hubs: [], confinement: 'tests' })
  const unconfined = assessRisk({ direct: 4, total: 4, cycles: 0, hubs: [], confinement: 'production' })
  assert.equal(confined.score, unconfined.score - 10)
  assert.ok(confined.factors.some(f => /confined to test file/.test(f)))
  assert.ok(!unconfined.factors.some(f => /confined to test file/.test(f)))
  assert.equal(assessRisk({ direct: 0, total: 0, cycles: 0, hubs: [], confinement: 'tests' }).score, 0, '空影响面不减分')
})

test('repowiki-impact：报告调用爆炸半径（不同调用方函数数）', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-impact-blast-'))
  nodefs.writeFileSync(path.join(dir, 'a.ts'), 'export function compute() { return 1 }\n')
  for (let i = 0; i < 6; i++) {
    nodefs.writeFileSync(path.join(dir, `c${i}.ts`), `export function run${i}() { return compute() }\n`)
  }
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const tool = repowikiImpactTool(ctx)
  const out = await tool.execute({ paths: ['a.ts'], symbols: ['compute'], includeUsages: false }, fakeExec)
  assert.equal(out.callBlast.callers, 6, '六个函数各调用一次 → 六个调用方')
  assert.equal(out.callBlast.sites, 6)
  assert.ok(out.callBlast.samples.length <= 5)
  assert.equal(out.callBlast.truncated, false)
  assert.ok(out.risk.factors.some(f => /6 caller function\(s\) depend on changed symbol/.test(f)))
  assert.match(tool.output.render({}, out)[0].text, /call blast radius: 6 caller function\(s\) across 6 call site\(s\)/)
  const off = await tool.execute({ paths: ['a.ts'], symbols: ['compute'], includeUsages: false, includeCallGraph: false }, fakeExec)
  assert.equal(off.callBlast.callers, 0, '关闭调用图时不报告爆炸半径')
  assert.deepEqual(off.callBlast.samples, [])
})

test('repowiki-impact：调用方超过单符号上限时标注截断而不是少报', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-impact-blast-cap-'))
  nodefs.writeFileSync(path.join(dir, 'a.ts'), 'export function compute() { return 1 }\n')
  // 21 个调用方函数，超过 callersFor 的单符号上限 20
  for (let i = 0; i < 21; i++) {
    nodefs.writeFileSync(path.join(dir, `c${i}.ts`), `export function run${i}() { return compute() }\n`)
  }
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const tool = repowikiImpactTool(ctx)
  const out = await tool.execute({ paths: ['a.ts'], symbols: ['compute'], includeUsages: false }, fakeExec)
  assert.equal(out.callBlast.callers, 20, '计数封顶在上限')
  assert.equal(out.callBlast.truncated, true)
  assert.ok(out.callBlast.samples.length <= 5)
  assert.match(tool.output.render({}, out)[0].text, /call blast radius: ≥20 caller function\(s\) across ≥20 call site\(s\)/)
  assert.match(tool.output.render({}, out)[0].text, /capped per symbol/)
})

test('repowiki-impact：影响面全部落在测试文件时披露并减免风险', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-impact-confinement-'))
  nodefs.mkdirSync(path.join(dir, 'test'), { recursive: true })
  nodefs.writeFileSync(path.join(dir, 'util.js'), 'export function helper() { return 1 }\n')
  nodefs.writeFileSync(path.join(dir, 'test/util.test.js'),
    'import { helper } from "../util.js"\nhelper()\n')
  nodefs.writeFileSync(path.join(dir, 'app.js'), 'export function main() { return 1 }\n')
  nodefs.writeFileSync(path.join(dir, 'test/app.test.js'),
    'import { main } from "../app.js"\nmain()\n')
  nodefs.writeFileSync(path.join(dir, 'consumer.js'),
    'import { main } from "./app.js"\nexport const result = main()\n')
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const tool = repowikiImpactTool(ctx)

  const testsOnly = await tool.execute({ paths: ['util.js'], depth: 1 }, fakeExec)
  assert.equal(testsOnly.changed.length, 1)
  assert.deepEqual(testsOnly.impacted.map(item => item.path), ['test/util.test.js'])
  assert.equal(testsOnly.confinement.state, 'tests')
  assert.equal(testsOnly.confinement.testFiles, 1, '只判定受影响的依赖方，不含变更文件本身')
  assert.ok(testsOnly.risk.factors.some(f => /confined to test file/.test(f)))
  assert.match(tool.output.render({}, testsOnly)[0].text, /impact confined to test file\(s\): 1 of 1/)

  const mixed = await tool.execute({ paths: ['util.js', 'app.js'], depth: 1 }, fakeExec)
  assert.equal(mixed.confinement.state, 'mixed')
  assert.ok(!mixed.risk.factors.some(f => /confined to test file/.test(f)))
})

test('repowiki-impact：变更符号落在函数级调用环时披露并提高风险', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-impact-call-cycle-'))
  nodefs.mkdirSync(path.join(dir, 'src'), { recursive: true })
  nodefs.writeFileSync(path.join(dir, 'src/loop.ts'), [
    'export function ping() {',
    '  pong()',
    '}',
    'export function pong() {',
    '  ping()',
    '}',
    'export function plain() {}',
  ].join('\n'))
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const tool = repowikiImpactTool(ctx)
  const inCycle = await tool.execute({ paths: ['src/loop.ts'], symbols: ['ping'] }, fakeExec)
  assert.equal(inCycle.callCyclesTotal, 1, 'ping 落在 ping↔pong 的互相调用环内')
  assert.equal(inCycle.callCycles[0].size, 2)
  assert.ok(inCycle.risk.factors.some(f => /function-level call cycle/.test(f)), '风险因子点名调用环')
  assert.match(tool.output.render({}, inCycle)[0].text, /call cycle \(2 function\(s\)\): ping \(src\/loop\.ts\) → pong \(src\/loop\.ts\) → ping/)
  const outside = await tool.execute({ paths: ['src/loop.ts'], symbols: ['plain'] }, fakeExec)
  assert.equal(outside.callCyclesTotal, 0, '环外函数不报告调用环')
  assert.equal(outside.callCycles.length, 0)
  assert.ok(!outside.risk.factors.some(f => /function-level call cycle/.test(f)))
})

test('repowiki-impact：变更文件源码不可读时热点统计降级而非报错', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-impact-unreadable-'))
  nodefs.mkdirSync(path.join(dir, 'src'), { recursive: true })
  nodefs.writeFileSync(path.join(dir, 'src/hot.ts'), 'export function hot() { while (true) { hot() } }\n')
  nodefs.writeFileSync(path.join(dir, 'src/use.ts'), "import { hot } from './hot';\nexport const u = hot;\n")
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  // 索引建好后删除源码：match 仍命中索引，readChangedSources 的 catch 生效
  nodefs.unlinkSync(path.join(dir, 'src/hot.ts'))
  const tool = repowikiImpactTool(ctx)
  const result = await tool.execute({ paths: ['src/hot.ts'] }, fakeExec)
  assert.ok(Array.isArray(result.changed))
  assert.equal(result.changed.length, 1)
  assert.ok(result.architecture, '架构上下文仍生成')
  assert.equal((result.architecture?.hotSpots ?? []).length, 0, '不可读文件不贡献热点')
})

test('repowiki-impact：Dart part 同库文件的使用点无导入边也能扫到', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-impact-dart-part-'))
  nodefs.writeFileSync(path.join(dir, 'lib.dart'), [
    "part 'p.dart';",
    '',
    'void foo() {}',
  ].join('\n'))
  nodefs.writeFileSync(path.join(dir, 'p.dart'), [
    "part of 'lib.dart';",
    '',
    'void bar() {',
    '  foo();',
    '}',
  ].join('\n'))
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const tool = repowikiImpactTool(ctx)
  const result = await tool.execute({ paths: ['lib.dart'], symbols: ['foo'], includeUsages: true }, fakeExec)
  const usage = (result.usages ?? []).find(entry => entry.path === 'p.dart')
  assert.ok(usage, 'part 文件作为同库 sibling 参与使用点扫描')
  assert.equal(usage.symbol, 'foo', 'p.dart 里的 foo() 调用被记录')
})

test('repowiki-impact：循环组进入渲染文本并给出代表路径', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-impact-cycle-render-'))
  nodefs.writeFileSync(path.join(dir, 'a.ts'), "import './b';\nexport const a = 1;\n")
  nodefs.writeFileSync(path.join(dir, 'b.ts'), "import './c';\nexport const b = 2;\n")
  nodefs.writeFileSync(path.join(dir, 'c.ts'), "import './a';\nexport const c = 3;\n")
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const tool = repowikiImpactTool(ctx)
  const result = await tool.execute({ paths: ['a.ts'] }, fakeExec)
  assert.ok(result.cycles.length > 0, '三文件环 a→b→c→a 命中')
  const text = tool.output.render({}, result)[0].text
  assert.match(text, /Cycles:/)
  assert.match(text, /a\.ts ↔ b\.ts ↔ c\.ts/, '展示前三个成员')
  assert.match(text, /\(a\.ts → b\.ts → c\.ts → a\.ts\)/, 'sample 长度 4 时给出整段路径')
})

test('repowiki-impact：presentCall 汇报查询意图', () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-impact-present-'))
  const tool = repowikiImpactTool(makeCtx(dir))
  const card = tool.presentCall({ paths: ['src/a.ts', 'src/b.ts'], symbols: ['parse'], depth: 3, includeCallGraph: false })
  assert.equal(card.card, 'generic')
  assert.equal(card.kind, 'search')
  assert.deepEqual(card.rawInput, { paths: 'src/a.ts, src/b.ts', symbols: 'parse', depth: 3, includeCallGraph: false })
  const defaults = tool.presentCall({ paths: 'x.ts' })
  assert.equal(defaults.rawInput.depth, 2, 'depth 缺省 2')
  assert.equal(defaults.rawInput.includeCallGraph, true, 'includeCallGraph 缺省开')
  assert.equal(defaults.rawInput.symbols, '', 'symbols 缺省空串')
})
