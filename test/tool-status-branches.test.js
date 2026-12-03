/**
 * repowiki-status 渲染矩阵与诊断分支补测。
 *
 * status.test.js 覆盖主诊断路径（索引/卡片/Wiki/记忆/基线的正常与常见退化）；
 * 本文件补齐两类未触达分支：
 *   1. output.render 的条件矩阵（locale 回退、Index 行的 parserVersion/
 *      skipped/untrusted/callGraph 组合、调用洞察的中枢/环/递归折叠、
 *      引用摘要四种计数、覆盖率/健康/复杂度/未解析/重复/分层/未用导出
 *      呈现分支与架构基线对照的五种形态）——render 为纯函数，直接喂合成值；
 *   2. execute 的畸形资产防御（lastRun 字段非法、清单 pages 的 slug/path
 *      非字符串、failed 明细非法、sources/sections 非数组、绝对/上跳被引
 *      路径不做探测、index lines 非整数、坏基线 JSON 与缺 edges/files
 *      的旧索引）——经真实临时目录夹具触发。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import * as nodefs from 'node:fs'
import * as path from 'node:path'
import * as os from 'node:os'
import { makeFakeFs } from './fake-fs.mjs'
import { repowikiStatusTool } from '../src/tool-status.js'
import { repowikiIndexTool } from '../src/tool-index.js'
import { ASSET_DIR } from '../src/schema.js'

/** 最小 exec。 */
const fakeExec = { signal: new AbortController().signal, agent: { id: 'owner' } }

/**
 * 构造最小 ctx（fake fs，介质为真实临时目录）。
 * @param {string} dir - 介质根。
 * @returns {{fs:object, workingDirectory:object}} ctx。
 */
function makeCtx(dir) {
  return { fs: makeFakeFs(dir), workingDirectory: { get: () => dir } }
}

/**
 * 渲染合成值基线（全覆盖 render 访问的字段，用例按需覆写）。
 * @returns {object} 结果对象。
 */
function baseValue() {
  return {
    root: '/p', assetDir: '/p/.dsh-repowiki', locale: 'zh', localeSource: 'explicit', localeRequested: 'zh',
    index: {
      exists: true, schemaVersion: 10, compatible: true, parserVersion: 2,
      files: 1, symbols: 2, modules: 1,
      callGraph: { available: true, calls: 3, external: 1, ambiguous: 0, unresolved: 0, truncated: false },
    },
    cards: { count: 1, stale: 0, orphaned: 0 },
    wiki: {
      count: 1, manifest: true, stale: 0, failed: 0, missing: 0, invalid: 0,
      duplicate: 0, orphaned: 0,
    },
    coverage: { documented: 1, eligible: 1, percent: 100, stale: 0, gaps: [] },
    memory: { total: 0, pending: 0, accepted: 0, rejected: 0 },
    plan: { source: 'default', error: undefined },
    lock: { pending: 0 },
    archBaseline: { exists: false },
    moduleDependencies: [], topDependents: [], coreFiles: [], cycles: [],
    warnings: [], durationMs: 1,
  }
}

// ---------------------------------------------------------------------------
// render：locale 回退与 Index 行组合
// ---------------------------------------------------------------------------

test('repowiki-status render：locale 回退标注请求语言', () => {
  const text = repowikiStatusTool({}).output.render({}, {
    ...baseValue(), locale: 'en', localeSource: 'fallback', localeRequested: 'zh',
  })[0].text
  assert.match(text, /Knowledge base: \/p \(en, fallback from zh\)/)
})

test('repowiki-status render：Index 行的 schema 缺省/不兼容/解析器版本与跳过/不可信组合', () => {
  const tool = repowikiStatusTool({})
  const incompatible = tool.output.render({}, {
    ...baseValue(),
    index: {
      exists: true, compatible: false, files: 2, symbols: 4, modules: 1,
      callGraph: { available: false, calls: 0, external: 0, ambiguous: 0, unresolved: 0, truncated: false },
    },
  })[0].text
  assert.match(incompatible, /Index: v\? INCOMPATIBLE, 2 files \/ 4 symbols \/ 1 modules$/m)
  const full = tool.output.render({}, {
    ...baseValue(),
    index: {
      exists: true, schemaVersion: 10, compatible: true, parserVersion: 3, files: 2, symbols: 4, modules: 1,
      skipped: 5,
      untrusted: { files: 2, edges: 7 },
      callGraph: { available: true, calls: 3, external: 1, ambiguous: 0, unresolved: 0, truncated: false },
    },
  })[0].text
  assert.match(full, /\/ parser v3 \/ 5 skipped \/ 2 untrusted path\(s\), 7 edge\(s\) dropped/)
  const noParser = tool.output.render({}, {
    ...baseValue(), index: {
      exists: true, schemaVersion: 10, compatible: true, files: 1, symbols: 1, modules: 1,
      callGraph: { available: false, calls: 0, external: 0, ambiguous: 0, unresolved: 0, truncated: false },
    },
  })[0].text
  assert.doesNotMatch(noParser, /parser v/)
})

// ---------------------------------------------------------------------------
// render：调用图与调用洞察
// ---------------------------------------------------------------------------

test('repowiki-status render：调用图不可用与截断标注', () => {
  const text = repowikiStatusTool({}).output.render({}, {
    ...baseValue(),
    index: {
      exists: true, schemaVersion: 10, compatible: true, files: 1, symbols: 1, modules: 1,
      callGraph: { available: false, calls: 0, external: 0, ambiguous: 0, unresolved: 0, truncated: true },
    },
  })[0].text
  assert.match(text, /Call graph: not available in this index \(rebuild to populate\)/)
})

test('repowiki-status render：调用洞察的中枢/环/递归呈现分支', () => {
  const tool = repowikiStatusTool({})
  const withHubs = tool.output.render({}, {
    ...baseValue(),
    index: {
      exists: true, schemaVersion: 10, compatible: true, files: 1, symbols: 1, modules: 1,
      callGraph: { available: true, calls: 1, external: 0, ambiguous: 0, unresolved: 0, truncated: false },
      callInsights: {
        available: true, hubs: [{ symbol: 'alpha', callers: 3 }], hubsTruncated: true,
        cycleTotal: 1, cyclesTruncated: true, cycles: [
          { size: 2, path: [{ symbol: 'alpha' }, { symbol: 'beta' }], members: [] },
        ],
        recursiveTotal: 2, recursiveTruncated: true,
      },
    },
  })[0].text
  assert.match(withHubs, /Call insights: 1 hub\(s\) — e\.g\. alpha ← 3 caller\(s\) \(more\); 1 call cycle\(s\) \(more\) — e\.g\. alpha → beta; 2 recursive \(more\)/)
  const noHubs = tool.output.render({}, {
    ...baseValue(),
    index: {
      exists: true, schemaVersion: 10, compatible: true, files: 1, symbols: 1, modules: 1,
      callGraph: { available: true, calls: 1, external: 0, ambiguous: 0, unresolved: 0, truncated: false },
      callInsights: {
        available: true, hubs: [], hubsTruncated: false,
        cycleTotal: 0, cyclesTruncated: false, cycles: [],
        recursiveTotal: 0, recursiveTruncated: false,
      },
    },
  })[0].text
  assert.match(noHubs, /Call insights: no multi-caller function; 0 call cycle\(s\); 0 recursive/)
})

test('repowiki-status render：调用环回路省略时退回成员摘要', () => {
  const text = repowikiStatusTool({}).output.render({}, {
    ...baseValue(),
    index: {
      exists: true, schemaVersion: 10, compatible: true, files: 1, symbols: 1, modules: 1,
      callGraph: { available: true, calls: 1, external: 0, ambiguous: 0, unresolved: 0, truncated: false },
      callInsights: {
        available: true, hubs: [], hubsTruncated: false,
        cycleTotal: 1, cyclesTruncated: false,
        cycles: [{ size: 5, path: [], members: [{ symbol: 'a' }, { symbol: 'b' }] }],
        recursiveTotal: 0, recursiveTruncated: false,
      },
    },
  })[0].text
  assert.match(text, /e\.g\. 5 function\(s\): a, b, …/)
})

// ---------------------------------------------------------------------------
// render：引用摘要（brokenCitations / ranges / drift / digests）
// ---------------------------------------------------------------------------

test('repowiki-status render：坏引用的总数/分页截断与无示例形态', () => {
  const tool = repowikiStatusTool({})
  const truncated = tool.output.render({}, {
    ...baseValue(),
    brokenCitations: { total: 3, pages: [], truncated: true },
  })[0].text
  assert.match(truncated, /Broken citations: 3 path\(s\) in 0 page\(s\) \(bounded\)/)
  const withExample = tool.output.render({}, {
    ...baseValue(),
    brokenCitations: { total: 1, pages: [{ title: '概览', sources: ['src/a.ts'] }], truncated: false },
  })[0].text
  assert.match(withExample, /1 path\(s\) in 1 page\(s\) — e\.g\. 概览: src\/a\.ts/)
})

test('repowiki-status render：越界/漂移摘要的空态、示例与未检查计数', () => {
  const tool = repowikiStatusTool({})
  const ranges = tool.output.render({}, {
    ...baseValue(),
    citationRangeIssues: { total: 0, unchecked: 4, truncated: false, pages: [] },
  })[0].text
  assert.match(ranges, /Citation ranges: \(none\); 4 unchecked/)
  const rangesHit = tool.output.render({}, {
    ...baseValue(),
    citationRangeIssues: {
      total: 2, unchecked: 0, truncated: true,
      pages: [{ title: '概览', issues: [{ path: 'src/a.ts', start: 5, end: 9, lines: 4 }] }],
    },
  })[0].text
  assert.match(rangesHit, /Citation ranges: 2 out-of-range — e\.g\. 概览: src\/a\.ts#L5-L9 \(file has 4 lines\) \(bounded\)/)
  const driftClean = tool.output.render({}, {
    ...baseValue(),
    citationDrift: { total: 0, checked: 5, unchecked: 0, truncated: false, pages: [] },
  })[0].text
  assert.match(driftClean, /Citation drift: \(none; 5 verified\)/)
  const driftHit = tool.output.render({}, {
    ...baseValue(),
    citationDrift: {
      total: 1, checked: 2, unchecked: 3, truncated: false,
      pages: [{ title: '概览', issues: [{ source: 'src/a.ts' }] }],
    },
  })[0].text
  assert.match(driftHit, /Citation drift: 1 changed — e\.g\. 概览: src\/a\.ts; 3 unchecked/)
})

test('repowiki-status render：指纹覆盖率的原因/无指纹/页面示例组合', () => {
  const tool = repowikiStatusTool({})
  const noDigests = tool.output.render({}, {
    ...baseValue(),
    citationCoverage: { total: 4, tracked: 4, untracked: 0, hasDigests: false, reasons: {} },
  })[0].text
  assert.match(noDigests, /Citation digests: 4\/4 tracked \(manifest has no digests\)/)
  const withReasons = tool.output.render({}, {
    ...baseValue(),
    citationCoverage: {
      total: 6, tracked: 2, untracked: 4, hasDigests: true,
      reasons: { unreadable: 1, range: 2, cap: 3, unknown: 4 },
    },
    citationCoveragePages: { pages: [{ title: '概览', untracked: 2, reasons: { range: 2 } }] },
  })[0].text
  assert.match(withReasons, /Citation digests: 2\/6 tracked, 4 untracked \(1 unreadable, 2 invalid range, 3 over read cap, 4 unknown\) — e\.g\. 概览: 2 untracked \(2 invalid range\)/)
})

// ---------------------------------------------------------------------------
// render：覆盖/健康/计划/Git/依赖/循环/中枢/PageRank/复杂度
// ---------------------------------------------------------------------------

test('repowiki-status render：覆盖率陈旧与最大缺口、健康问题、计划错误', () => {
  const tool = repowikiStatusTool({})
  const text = tool.output.render({}, {
    ...baseValue(),
    coverage: { documented: 1, eligible: 3, percent: 33, stale: 2, gaps: [{ module: 'src/core', eligible: 2, documented: 0 }] },
    health: { score: 72, grade: 'C', issues: ['a', 'b', 'c', 'd'] },
    plan: { source: 'file', error: 'invalid JSON' },
  })[0].text
  assert.match(text, /Docs coverage: 1\/3 eligible file\(s\) \(33%\), 2 stale; largest gap: src\/core \(2\)/)
  assert.match(text, /Health: 72\/100 \(C\) — a; b; c/)
  assert.match(text, /Plan: file \(invalid JSON\)/)
})

test('repowiki-status render：Git 非仓库/detached 与模块依赖/耦合空态', () => {
  const tool = repowikiStatusTool({})
  const noGit = tool.output.render({}, { ...baseValue(), git: undefined })[0].text
  assert.match(noGit, /Git: \(not a repository\)/)
  const detached = tool.output.render({}, {
    ...baseValue(), git: { branch: '', commit: 'c'.repeat(40), shortCommit: 'ccccccc' },
  })[0].text
  assert.match(detached, /Git: \(detached\)@ccccccc/)
  const deps = tool.output.render({}, {
    ...baseValue(),
    git: { branch: 'main', commit: 'c'.repeat(40), shortCommit: 'ccccccc' },
    moduleDependencies: [{ from: 'a', to: 'b', count: 2 }],
    moduleCoupling: { modules: [] },
  })[0].text
  assert.match(deps, /Git: main@ccccccc/)
  assert.match(deps, /Module dependencies: a → b \(2\)/)
  assert.match(deps, /Module instability: \(none\)/)
})

test('repowiki-status render：循环组的折叠/短环示例与依赖中枢/PageRank 空态', () => {
  const tool = repowikiStatusTool({})
  const folded = tool.output.render({}, {
    ...baseValue(),
    cycles: [{ files: ['a.ts', 'b.ts'], size: 5, sample: ['a.ts', 'b.ts', 'a.ts'] }],
  })[0].text
  assert.match(folded, /Import cycles: a\.ts ↔ b\.ts \(\+3\) \(e\.g\. a\.ts → b\.ts → a\.ts\)/)
  const crowded = tool.output.render({}, {
    ...baseValue(),
    cycles: [{ files: ['a.ts', 'b.ts'], size: 2, sample: ['a.ts'] }],
  })[0].text
  assert.match(crowded, /Import cycles: a\.ts ↔ b\.ts$/m)
  const hubs = tool.output.render({}, {
    ...baseValue(),
    topDependents: [{ path: 'src/hub.ts', dependents: 4 }],
    coreFiles: [{ path: 'src/core.ts', score: 0.5 }],
  })[0].text
  assert.match(hubs, /Fan-in hubs: src\/hub\.ts \(4\)/)
  assert.match(hubs, /Core files \(PageRank\): src\/core\.ts \(0\.5000\)/)
})

test('repowiki-status render：复杂度高负担、未解析/重复/分层的空态与示例', () => {
  const tool = repowikiStatusTool({})
  const complexity = tool.output.render({}, {
    ...baseValue(),
    complexity: {
      total: 9, average: 3.2, max: 22, threshold: 20, highTotal: 1, burden: 22,
      high: [{ path: 'src/big.ts', name: 'mega', complexity: 22 }],
    },
  })[0].text
  assert.match(complexity, /Complexity: 9 function\(s\), avg 3\.2, max 22 — 1 ≥ 20 \(burden 22, e\.g\. src\/big\.ts#mega 22\)/)
  const empty = tool.output.render({}, {
    ...baseValue(),
    complexity: { total: 5, average: 2, max: 8, threshold: 20, highTotal: 0, high: [] },
    unresolved: { total: 0, checked: 6, details: [] },
    duplicates: { total: 0, filesScanned: 6, windowLines: 6, groups: [] },
    layers: { total: 0, checkedEdges: 3, truncated: false, violations: [] },
  })[0].text
  assert.match(empty, /Unresolved imports: \(none, 6 relative import\(s\) checked\)/)
  assert.match(empty, /Duplicates: \(none, 6 file\(s\) scanned\)/)
  assert.match(empty, /Layers: \(none, 3 cross-layer edge\(s\) checked\)/)
  const hit = tool.output.render({}, {
    ...baseValue(),
    unresolved: { total: 2, checked: 6, details: [{ path: 'src/a.ts', line: 3, specifier: './b' }] },
    duplicates: {
      total: 1, filesScanned: 6, windowLines: 6,
      groups: [{ occurrences: [{ path: 'src/a.ts', start: 1, end: 6 }, { path: 'src/b.ts', start: 5, end: 10 }] }],
    },
    layers: {
      total: 1, checkedEdges: 3, truncated: true,
      violations: [{ fromLayer: 'ui', toLayer: 'core', from: 'src/a.ts', to: 'src/b.ts' }],
    },
  })[0].text
  assert.match(hit, /Unresolved imports: 2 of 6 relative import\(s\) — e\.g\. src\/a\.ts:3 \.\/b/)
  assert.match(hit, /Duplicates: 1 block\(s\) of ≥6 lines — e\.g\. src\/a\.ts:1-6 ↔ src\/b\.ts:5-10/)
  assert.match(hit, /Layers: 1 violation\(s\) \(bounded\) — e\.g\. ui → core: src\/a\.ts → src\/b\.ts/)
})

test('repowiki-status render：未用导出与最近抽取/警告折叠', () => {
  const tool = repowikiStatusTool({})
  const unused = tool.output.render({}, {
    ...baseValue(),
    unusedExports: {
      total: 2, truncated: true, skippedFiles: 1,
      files: [{ path: 'src/a.ts', symbols: [{ name: 'unused1' }] }],
    },
  })[0].text
  assert.match(unused, /Unused export candidates: 2 symbol\(s\) in 1 file\(s\) \(bounded\) — e\.g\. src\/a\.ts#unused1; 1 file\(s\) not assessed/)
  const lastExtract = tool.output.render({}, {
    ...baseValue(),
    lastExtract: {
      extracted: 1, skippedExisting: 0, skippedManual: 0, skippedSimple: 0,
      failed: 0, retried: 0, concurrency: 1, attempts: 1, durationMs: 5,
    },
  })[0].text
  assert.match(lastExtract, /Last extract: 1 new \/ 0 unchanged \/ 0 manual \/ 0 trivial, 0 failed, 0 retried, concurrency 1, 5ms$/m)
  const warned = tool.output.render({}, { ...baseValue(), warnings: ['w1', 'w2', 'w3', 'w4', 'w5'] })[0].text
  assert.match(warned, /Warning: w1\nWarning: w2\nWarning: w3\nWarning: … \+2 more \(see the structured warnings array\)/)
})

// ---------------------------------------------------------------------------
// render：架构基线对照的五种形态
// ---------------------------------------------------------------------------

test('repowiki-status render：架构基线 missing/unusable/OK/改进/回归', () => {
  const tool = repowikiStatusTool({})
  const baseline = info => tool.output.render({}, { ...baseValue(), archBaseline: info })[0].text
  assert.match(baseline({ exists: false }), /Arch baseline: missing \(run verify:arch --update to freeze current findings\)/)
  assert.match(baseline({ exists: true, error: 'invalid JSON' }), /Arch baseline: unusable \(invalid JSON\)/)
  assert.match(baseline({ exists: true }), /Arch baseline: unusable/)
  assert.match(baseline({ exists: true, ok: true, improvements: 0 }), /Arch baseline: OK \(no new regressions\)/)
  assert.match(baseline({ exists: true, ok: true, improvements: 2 }), /Arch baseline: OK — 2 fixed finding\(s\); run verify:arch --update to tighten/)
  assert.match(baseline({
    exists: true, ok: false, regressionTotal: 1, improvements: 0, regressions: [{ message: 'cycle a↔b' }],
  }), /Arch baseline: 1 new regression\(s\) — e\.g\. cycle a↔b/)
})

// ---------------------------------------------------------------------------
// execute：畸形资产防御
// ---------------------------------------------------------------------------

test('repowiki-status execute：lastRun 字段非法时按默认值整形', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-status-badrun-'))
  nodefs.writeFileSync(path.join(dir, 'a.ts'), 'export function main() {}\n')
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const knowledgeDir = path.join(dir, '.dsh-repowiki/knowledge/zh')
  nodefs.mkdirSync(knowledgeDir, { recursive: true })
  nodefs.writeFileSync(path.join(knowledgeDir, '_index.json'), JSON.stringify({
    schemaVersion: 2, locale: 'zh', modules: [],
    lastRun: {
      generatedAt: 12345, extracted: 'x', skippedExisting: null, skippedManual: {},
      skippedSimple: 1.5, orphaned: '0', failed: NaN, retried: true,
      capped: true, concurrency: '2', attempts: null, durationMs: 'fast',
    },
  }))
  const out = await repowikiStatusTool(ctx).execute({ locale: 'zh' }, fakeExec)
  assert.deepEqual(out.lastExtract, {
    generatedAt: '', extracted: 0, skippedExisting: 0, skippedManual: 0,
    skippedSimple: 0, orphaned: 0, failed: 0, retried: 0,
    capped: true, concurrency: 1, attempts: 1, durationMs: 0,
  }, '非法字段一律按默认值，capped 仍严格判定 true')
  const text = repowikiStatusTool(ctx).output.render({}, out)[0].text
  assert.match(text, /Last extract: 0 new \/ 0 unchanged \/ 0 manual \/ 0 trivial, 0 failed, 0 retried, concurrency 1, 0ms$/m)
})

test('repowiki-status execute：清单 pages 字段非法时不阻断诊断', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-status-badman-'))
  nodefs.writeFileSync(path.join(dir, 'a.ts'), 'export function main() {}\n')
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const manifestPath = path.join(dir, '.dsh-repowiki/wiki/zh/_index.json')
  nodefs.mkdirSync(path.dirname(manifestPath), { recursive: true })
  nodefs.writeFileSync(manifestPath, JSON.stringify({
    schemaVersion: 3, locale: 'zh',
    pages: [
      { slug: 123, path: null, sources: 'not-an-array', sections: 'nope' },
      { slug: 'dup', path: 'wiki/zh/dup.md' },
      { slug: 'dup', path: 'wiki/zh/dup.md' },
      { slug: 'ok', path: 'not-wiki-prefix.txt' },
    ],
    failed: [{ slug: 9 }, { slug: 'bad-write' }],
  }))
  const out = await repowikiStatusTool(ctx).execute({ locale: 'zh' }, fakeExec)
  // 清单 pages 的非法 slug/path 被整形为空串：duplicateSlugs 只来自清单可判
  // 重复与磁盘侧，invalid 计入路径不合规条目，failed 明细剔除非法 slug
  assert.equal(out.wiki.duplicate, 2, '清单 dup 重复登记 1 条 slug + 1 条路径')
  assert.equal(out.wiki.invalid, 1, "ok 条目的路径前缀/后缀不合规；非法 slug/path 条目整条跳过")
  assert.equal(out.wiki.failed, 2, 'failed 数组长度兜底（failedTotal 缺失）')
  assert.deepEqual(out.wiki.failedPages, ['bad-write'])
  const text = repowikiStatusTool(ctx).output.render({}, out)[0].text
  assert.match(text, /Wiki: 0 page\(s\), manifest present/)
})

test('repowiki-status execute：绝对路径与上跳被引路径不探测，按缺失报告', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-status-cite-'))
  nodefs.writeFileSync(path.join(dir, 'a.ts'), 'export function main() {}\n')
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const manifestPath = path.join(dir, '.dsh-repowiki/wiki/zh/_index.json')
  nodefs.mkdirSync(path.dirname(manifestPath), { recursive: true })
  nodefs.writeFileSync(manifestPath, JSON.stringify({
    schemaVersion: 3, locale: 'zh',
    pages: [{ slug: 'overview', path: 'wiki/zh/overview.md', sources: ['/etc/passwd', '../escape.md', 'a.ts'] }],
  }))
  const out = await repowikiStatusTool(ctx).execute({ locale: 'zh' }, fakeExec)
  assert.equal(out.brokenCitations.total, 2, '绝对路径与上跳路径不探测，直接按缺失报告')
  const text = repowikiStatusTool(ctx).output.render({}, out)[0].text
  assert.match(text, /Broken citations: 2 path\(s\) in 1 page\(s\)/)
})

test('repowiki-status execute：索引文件行数非法时不参与越界判定', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-status-lines-'))
  nodefs.writeFileSync(path.join(dir, 'a.ts'), 'export function main() {}\n')
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const indexPath = path.join(dir, '.dsh-repowiki/index.json')
  const index = JSON.parse(nodefs.readFileSync(indexPath, 'utf8'))
  index.files[0].lines = 'many'
  nodefs.writeFileSync(indexPath, JSON.stringify(index))
  const manifestPath = path.join(dir, '.dsh-repowiki/wiki/zh/_index.json')
  nodefs.mkdirSync(path.dirname(manifestPath), { recursive: true })
  nodefs.writeFileSync(manifestPath, JSON.stringify({
    schemaVersion: 3, locale: 'zh',
    pages: [{ slug: 'overview', path: 'wiki/zh/overview.md', sources: ['a.ts#L5-L9'] }],
  }))
  const out = await repowikiStatusTool(ctx).execute({ locale: 'zh' }, fakeExec)
  assert.equal(out.citationRangeIssues.unchecked, 1, '行数不可判定的引用计入 unchecked 而非越界')
  assert.equal(out.citationRangeIssues.total, 0)
})

test('repowiki-status execute：缺 edges/files 的旧索引分层与基线对照降级', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-status-oldidx-'))
  nodefs.writeFileSync(path.join(dir, 'a.ts'), 'export function main() {}\n')
  nodefs.mkdirSync(path.join(dir, ASSET_DIR), { recursive: true })
  // 旧索引：无 edges（分层与依赖图按空集降级）；无 calls（调用图不可用）
  nodefs.writeFileSync(path.join(dir, ASSET_DIR, 'index.json'), JSON.stringify({
    schemaVersion: 10, files: [{ path: 'a.ts', lang: 'typescript', symbols: [], lines: 1 }],
    stats: { files: 1, symbols: 0, edges: 0 },
  }))
  nodefs.writeFileSync(path.join(dir, ASSET_DIR, 'arch-baseline.json'), '{ broken json')
  const ctx = makeCtx(dir)
  const out = await repowikiStatusTool(ctx).execute({ locale: 'zh' }, fakeExec)
  assert.equal(out.index.callGraph.available, false, '无 calls 数组时调用图标记不可用')
  assert.equal(out.layers, undefined, '未声明 layers 时不输出分层区块')
  assert.equal(out.archBaseline.ok, false)
  assert.match(out.archBaseline.error, /invalid JSON/)
  assert.ok(out.warnings.some(w => /not valid JSON/.test(w)), '坏基线产出可读告警')
})

test('repowiki-status execute：plan 引用未知层名时单独告警', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-status-unknown-'))
  nodefs.mkdirSync(path.join(dir, 'src/ui'), { recursive: true })
  nodefs.writeFileSync(path.join(dir, 'src/ui/a.ts'), 'export const a = 1\n')
  nodefs.mkdirSync(path.join(dir, '.dsh-repowiki'), { recursive: true })
  nodefs.writeFileSync(path.join(dir, '.dsh-repowiki/repowiki-plan.json'), JSON.stringify({
    layers: [
      { name: 'ui', paths: ['src/ui'], mayDependOn: ['ghost'] },
    ],
  }))
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const out = await repowikiStatusTool(ctx).execute({ locale: 'zh' }, fakeExec)
  assert.deepEqual(out.layers.unknownRefs, ['ghost'], 'mayDependOn 引用的层不存在')
  assert.ok(out.warnings.some(w => /unknown layer reference\(s\): ghost/.test(w)), '未知层引用产出独立告警')
})

test('repowiki-status execute：被引路径超探测上限时停止探测并提示未验证', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-status-cap-'))
  nodefs.writeFileSync(path.join(dir, 'a.ts'), 'export function main() {}\n')
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  // 201 个均不存在且合法的相对被引路径：前 200 个耗尽探测预算，第 201 个
  // 不再探测；capped 后全部被引标记为 known，不得冒充缺失
  const sources = Array.from({ length: 201 }, (_, i) => `src/f${String(i).padStart(3, '0')}.ts`)
  const manifestPath = path.join(dir, '.dsh-repowiki/wiki/zh/_index.json')
  nodefs.mkdirSync(path.dirname(manifestPath), { recursive: true })
  nodefs.writeFileSync(manifestPath, JSON.stringify({
    schemaVersion: 3, locale: 'zh',
    pageDigests: {}, citationDigests: {},
    pages: [{ slug: 'overview', path: 'wiki/zh/overview.md', sources }],
  }))
  const out = await repowikiStatusTool(ctx).execute({ locale: 'zh' }, fakeExec)
  assert.equal(out.brokenCitations.total, 0, '触及探测上限时未验证引用不报缺失')
  assert.ok(out.warnings.some(w => /stopped after 200 filesystem probes/.test(w)), '探子上限产出可读告警')
  const text = repowikiStatusTool(ctx).output.render({}, out)[0].text
  assert.match(text, /Broken citations: \(none\)/, '未验证不报缺失，渲染为 none')
})

test('repowiki-status execute：index.lines 缺省时引用越界判定仍按 unchecked 计', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-status-nolines-'))
  nodefs.writeFileSync(path.join(dir, 'a.ts'), 'export function main() {}\n')
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  const indexPath = path.join(dir, '.dsh-repowiki/index.json')
  const index = JSON.parse(nodefs.readFileSync(indexPath, 'utf8'))
  delete index.files[0].lines
  nodefs.writeFileSync(indexPath, JSON.stringify(index))
  const manifestPath = path.join(dir, '.dsh-repowiki/wiki/zh/_index.json')
  nodefs.mkdirSync(path.dirname(manifestPath), { recursive: true })
  nodefs.writeFileSync(manifestPath, JSON.stringify({
    schemaVersion: 3, locale: 'zh',
    pages: [{ slug: 'overview', path: 'wiki/zh/overview.md', sources: ['a.ts#L1-L2'] }],
  }))
  const out = await repowikiStatusTool(ctx).execute({ locale: 'zh' }, fakeExec)
  assert.equal(out.citationRangeIssues.unchecked, 1)
  assert.equal(out.citationRangeIssues.total, 0)
})
