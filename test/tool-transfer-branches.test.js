/**
 * 导出/导入/重建（transfer 链路）工具的渲染分支矩阵与执行边界补测。
 *
 * 既有 tools.test.js 覆盖主链路（索引 → 导出 → 导入 → 校验闭环）；本文件
 * 专门补齐三类未触达分支：
 *   1. output.render 的条件分支组合（无清单 / 已校验 / 校验失败带截断 /
 *      取消 / 失败明细 / 索引不可读等呈现路径）；
 *   2. execute 的防御性边界（非法 JSON 清单、无 ctx.fs 能力、空 root
 *      回退会话目录、手工清单 files 非数组、已取消信号的中止语义）；
 *   3. 索引结果的 git 溯源呈现（分支名与 detached HEAD 两种形态）。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import * as nodefs from 'node:fs'
import * as path from 'node:path'
import * as os from 'node:os'
import { makeFakeFs } from './fake-fs.mjs'
import { repowikiIndexTool } from '../src/tool-index.js'
import { repowikiExportTool } from '../src/tool-export.js'
import { repowikiImportTool } from '../src/tool-import.js'

/** 已取消的 exec（信号先于复制被标记为 aborted）。 */
const abortedExec = () => {
  const ac = new AbortController()
  ac.abort()
  return { signal: ac.signal, agent: undefined }
}

/** 正常的 exec。 */
const fakeExec = { signal: new AbortController().signal, agent: undefined }

/**
 * 构造一个最小插件 ctx（fake fs，介质为真实临时目录）。
 * @param {string} rootDir - 介质根。
 * @returns {{fs:object, workingDirectory:object}} ctx。
 */
function makeCtx(rootDir) {
  return { fs: makeFakeFs(rootDir), workingDirectory: { get: () => rootDir } }
}

/**
 * 在临时目录里建一个“已索引 + 已导出”的项目脚手架。
 * @returns {Promise<{dir:string, ctx:object, snapshotDir:string}>} 脚手架。
 */
async function makeIndexedProject() {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-transfer-br-'))
  nodefs.writeFileSync(path.join(dir, 'app.ts'), 'export function main() {}\n')
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  await repowikiExportTool(ctx).execute({ target: 'snapshot' }, fakeExec)
  return { dir, ctx, snapshotDir: path.join(dir, 'snapshot') }
}

/** 清空资产目录，便于从快照恢复的用例复用。 */
function clearAssets(dir) {
  nodefs.rmSync(path.join(dir, '.dsh-repowiki'), { recursive: true, force: true })
}

// ---------------------------------------------------------------------------
// repowiki-import：render 分支矩阵（纯呈现逻辑，不依赖介质）
// ---------------------------------------------------------------------------

test('repowiki-import render：无清单快照给出 legacy 提示', () => {
  const tool = repowikiImportTool({})
  const text = tool.output.render({}, {
    root: '/p', source: '/p/snap', files: 1, dirs: 1, skipped: 0,
    snapshotManifest: false, snapshotVerified: false, snapshotChecked: 0,
    snapshotProblems: 0, snapshotCapped: false, snapshotUnlisted: 0,
    snapshotUnlistedPaths: [], indexOk: true, durationMs: 3,
  })[0].text
  assert.match(text, /Snapshot: no manifest found; integrity was not verified \(legacy or hand-made snapshot\)\./)
})

test('repowiki-import render：校验通过与校验失败两种呈现', () => {
  const tool = repowikiImportTool({})
  const base = {
    root: '/p', source: '/p/snap', files: 1, dirs: 1, skipped: 0,
    snapshotManifest: true, snapshotUnlisted: 0, snapshotUnlistedPaths: [],
    indexOk: true, durationMs: 3,
  }
  const ok = tool.output.render({}, { ...base, snapshotVerified: true, snapshotChecked: 4, snapshotProblems: 0, snapshotCapped: false })[0].text
  assert.match(ok, /Snapshot: verified 4 file\(s\)\./)
  const bad = tool.output.render({}, { ...base, snapshotVerified: false, snapshotChecked: 4, snapshotProblems: 2, snapshotCapped: false })[0].text
  assert.match(bad, /Warning: snapshot verification found 2 problem\(s\); imported anyway\./)
  const capped = tool.output.render({}, { ...base, snapshotVerified: false, snapshotChecked: 20000, snapshotProblems: 1, snapshotCapped: true })[0].text
  assert.match(capped, /found 1 problem\(s\) \(check capped\); imported anyway\./)
})

test('repowiki-import render：未登记文件带/不带路径两种措辞', () => {
  const tool = repowikiImportTool({})
  const base = {
    root: '/p', source: '/p/snap', files: 0, dirs: 0, skipped: 0,
    snapshotManifest: false, snapshotVerified: false, snapshotChecked: 0,
    snapshotProblems: 0, snapshotCapped: false,
    indexOk: true, durationMs: 1,
  }
  const withPaths = tool.output.render({}, { ...base, snapshotUnlisted: 2, snapshotUnlistedPaths: ['wiki/a.md', 'wiki/b.md'] })[0].text
  assert.match(withPaths, /Skipped 2 unlisted file\(s\) not present in the manifest: wiki\/a\.md, wiki\/b\.md\./)
  const withoutPaths = tool.output.render({}, { ...base, snapshotUnlisted: 2, snapshotUnlistedPaths: [] })[0].text
  assert.match(withoutPaths, /Skipped 2 unlisted file\(s\) not present in the manifest\./)
  assert.doesNotMatch(withoutPaths, /manifest: \//)
})

test('repowiki-import render：取消、复制失败明细与索引不可读提示', () => {
  const tool = repowikiImportTool({})
  const text = tool.output.render({}, {
    root: '/p', source: '/p/snap', files: 2, dirs: 1, skipped: 1,
    failed: [{ path: 'wiki/x.md', reason: 'unreadable' }],
    aborted: true,
    snapshotManifest: true, snapshotVerified: true, snapshotChecked: 2,
    snapshotProblems: 0, snapshotCapped: false, snapshotUnlisted: 0,
    snapshotUnlistedPaths: [], indexOk: false, durationMs: 9,
  })[0].text
  assert.match(text, /Cancelled: the import may be partial\./)
  assert.match(text, /Failed items \(first 1\):\n- wiki\/x\.md: unreadable/)
  assert.match(text, /Warning: index\.json is missing or its schema version is incompatible — run repowiki-index\./)
})

// ---------------------------------------------------------------------------
// repowiki-import：execute 边界路径
// ---------------------------------------------------------------------------

test('repowiki-import execute：清单为非法 JSON 时拒绝，allowCorrupt=true 放行', async () => {
  const { dir, ctx, snapshotDir } = await makeIndexedProject()
  clearAssets(dir)
  // 清单存在但不是合法 JSON：与“可解析但 schema 未知”是两条不同路径
  nodefs.writeFileSync(path.join(snapshotDir, '_snapshot.json'), '{ not valid json')
  const tool = repowikiImportTool(ctx)

  const refused = await tool.execute({ source: 'snapshot' }, fakeExec)
  assert.equal(refused.files, 0)
  assert.equal(refused.snapshotManifest, true)
  assert.equal(refused.snapshotVerified, false)
  assert.equal(refused.snapshotProblems, 1, '无校验结果时按清单存在计 1 个问题')
  assert.match(refused.hint, /Snapshot verification failed \(.*JSON at position/)
  assert.ok(!nodefs.existsSync(path.join(dir, '.dsh-repowiki', 'index.json')), '非法清单不得导入')

  const forced = await tool.execute({ source: 'snapshot', allowCorrupt: true }, fakeExec)
  assert.equal(forced.files, 1, 'allowCorrupt 越过清单校验')
  assert.match(forced.hint, /Snapshot manifest is invalid \(.*JSON at position.*\); imported because allowCorrupt=true\./)
  assert.ok(nodefs.existsSync(path.join(dir, '.dsh-repowiki', 'index.json')))
})

test('repowiki-import execute：无清单的手工快照按 legacy 语义全量复制', async () => {
  const { dir, ctx, snapshotDir } = await makeIndexedProject()
  clearAssets(dir)
  nodefs.rmSync(path.join(snapshotDir, '_snapshot.json'))
  const imported = await repowikiImportTool(ctx).execute({ source: 'snapshot' }, fakeExec)
  assert.equal(imported.files, 1)
  assert.equal(imported.snapshotManifest, false, '无清单时不做完整性校验')
  assert.equal(imported.snapshotVerified, false)
  assert.equal(imported.snapshotProblems, 0, '清单不存在不计问题')
  const text = repowikiImportTool(ctx).output.render({}, imported)[0].text
  assert.match(text, /Snapshot: no manifest found/)
})

test('repowiki-import execute：清单 files 非数组时退化为全量复制', async () => {
  const { dir, ctx, snapshotDir } = await makeIndexedProject()
  clearAssets(dir)
  // schemaVersion 正确但 files 不是数组：校验按空集通过，only 集合退化为 null，
  // 快照内未登记文件也会被复制（与“只复制清单登记文件”的限定制表语义并列）
  nodefs.writeFileSync(
    path.join(snapshotDir, '_snapshot.json'),
    JSON.stringify({ schemaVersion: 1, generatedAt: '2026-12-03T00:00:00Z', count: 0, partial: false, files: 'not-an-array' }),
  )
  nodefs.writeFileSync(path.join(snapshotDir, 'stray.md'), 'hand-made\n')
  const imported = await repowikiImportTool(ctx).execute({ source: 'snapshot' }, fakeExec)
  assert.equal(imported.files, 2, 'index.json 与 stray.md 均被复制')
  assert.equal(imported.snapshotUnlisted, 0, 'only=null 时不统计未登记文件')
  assert.ok(nodefs.existsSync(path.join(dir, '.dsh-repowiki', 'stray.md')))
})

test('repowiki-import execute：已取消的信号中止复制并给出部分导入提示', async () => {
  const { dir, ctx } = await makeIndexedProject()
  clearAssets(dir)
  const imported = await repowikiImportTool(ctx).execute({ source: 'snapshot' }, abortedExec())
  assert.equal(imported.aborted, true)
  assert.equal(imported.files, 0)
  assert.match(imported.hint, /Cancelled: the import may be partial\. Re-run repowiki-import to complete it\./)
  const text = repowikiImportTool(ctx).output.render({}, imported)[0].text
  assert.match(text, /Cancelled: the import may be partial\./)
})

test('repowiki-import execute：缺 ctx.fs 能力、空 root 与缺失 source 的前置拒绝', async () => {
  await assert.rejects(
    () => repowikiImportTool({}).execute({ source: 'snapshot' }, fakeExec),
    /requires the ctx\.fs capability/,
  )
  const { dir, ctx } = await makeIndexedProject()
  clearAssets(dir)
  // root 为空白字符串时回退到会话目录（与不传 root 等价）
  const byCwd = await repowikiImportTool(ctx).execute({ root: '   ', source: 'snapshot' }, fakeExec)
  assert.equal(byCwd.root, dir)
  assert.equal(byCwd.files, 1)
  // source 缺失给出可读拒绝（root 字段保留为空串）
  const noSource = await repowikiImportTool(ctx).execute({ root: dir, source: '' }, fakeExec)
  assert.equal(noSource.files, 0)
  assert.equal(noSource.source, '')
  assert.match(noSource.hint, /source is required/)
})

// ---------------------------------------------------------------------------
// repowiki-export：render 分支矩阵 + execute 边界
// ---------------------------------------------------------------------------

test('repowiki-export render：无清单、清单写入失败与失败明细的呈现', () => {
  const tool = repowikiExportTool({})
  const base = {
    root: '/p', assetDir: '/p/.dsh-repowiki', target: '/p/snap',
    files: 1, dirs: 1, skipped: 0, snapshotFiles: 1, durationMs: 2,
  }
  const noManifest = tool.output.render({}, { ...base, snapshot: '' })[0].text
  assert.doesNotMatch(noManifest, /Snapshot manifest:/)
  const writeFailed = tool.output.render({}, { ...base, snapshot: '', snapshotError: 'disk full' })[0].text
  assert.match(writeFailed, /Warning: snapshot manifest not written: disk full/)
  const failed = tool.output.render({}, {
    ...base, snapshot: '/p/snap/_snapshot.json',
    failed: [{ path: 'wiki/y.md', reason: 'unreadable' }],
  })[0].text
  assert.match(failed, /Failed items \(first 1\):\n- wiki\/y\.md: unreadable/)
})

test('repowiki-export execute：取消信号产生部分快照提示，无 fs/空 root 边界正常', async () => {
  const { dir, ctx } = await makeIndexedProject()
  const target = path.join(dir, 'snap-aborted')
  const exported = await repowikiExportTool(ctx).execute({ target }, abortedExec())
  assert.equal(exported.aborted, true)
  assert.match(exported.hint, /Cancelled: the snapshot may be partial\. Re-run repowiki-export to complete it\./)
  const text = repowikiExportTool(ctx).output.render({}, exported)[0].text
  assert.match(text, /Cancelled: the snapshot may be partial\./)

  // root 为空白字符串回退会话目录：导出到与 cwd 相对解析的 target
  const byCwd = await repowikiExportTool(ctx).execute({ root: '   ', target: 'snap-cwd' }, fakeExec)
  assert.equal(byCwd.root, dir)
  assert.ok(nodefs.existsSync(path.join(dir, 'snap-cwd', 'index.json')))

  await assert.rejects(
    () => repowikiExportTool({}).execute({ target: 'x' }, fakeExec),
    /requires the ctx\.fs capability/,
  )
})

// ---------------------------------------------------------------------------
// repowiki-index：render 分支矩阵 + execute 边界
// ---------------------------------------------------------------------------

test('repowiki-index render：取消、上限与 ignored/skipped/git 呈现分支', () => {
  const tool = repowikiIndexTool({})
  const base = { root: '/p', indexPath: '/p/.dsh-repowiki/index.json', reused: 0, added: 1, changed: 0, removed: 0 }
  const aborted = tool.output.render({}, { ...base, files: 3, symbols: 10, edges: 2, durationMs: 5, capped: false, aborted: true, hint: 'Cancelled: the existing index was left untouched.' })[0].text
  assert.match(aborted, /Cancelled after 3 files; the existing index was left untouched\. Cancelled: the existing index was left untouched\./)
  const plain = tool.output.render({}, { ...base, files: 3, symbols: 10, edges: 2, durationMs: 5 })[0].text
  assert.doesNotMatch(plain, /capped|ignored|skipped| on /)
  const full = tool.output.render({}, {
    ...base, files: 3, symbols: 10, edges: 2, durationMs: 5, capped: true, ignored: 4, skipped: 2,
    git: { branch: 'main', commit: 'c0ffee1234567890abcdef1234567890abcdef12', shortCommit: 'c0ffee1' },
  })[0].text
  assert.match(full, /\(capped: file limit reached\)/)
  assert.match(full, /\(4 ignored\)/)
  assert.match(full, /\(2 skipped\)/)
  assert.match(full, / on main@c0ffee1$/)
  const detached = tool.output.render({}, {
    ...base, files: 3, symbols: 10, edges: 2, durationMs: 5,
    git: { branch: '', commit: 'c0ffee1234567890abcdef1234567890abcdef12', shortCommit: 'c0ffee1' },
  })[0].text
  assert.match(detached, / on \(detached\)@c0ffee1$/)
})

/** 40 位十六进制提交哈希（readGitInfo 的 HASH_PATTERN 下界）。 */
const FULL_HASH = 'c0ffee1234567890abcdef1234567890abcdef12'

test('repowiki-index execute：读取 .git/HEAD 溯源（分支与 detached HEAD）', async () => {
  const withBranch = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-git-br-'))
  nodefs.writeFileSync(path.join(withBranch, 'app.ts'), 'export function main() {}\n')
  nodefs.mkdirSync(path.join(withBranch, '.git', 'refs', 'heads'), { recursive: true })
  nodefs.writeFileSync(path.join(withBranch, '.git', 'HEAD'), 'ref: refs/heads/main\n')
  nodefs.writeFileSync(path.join(withBranch, '.git', 'refs', 'heads', 'main'), `${FULL_HASH}\n`)
  const ctxBranch = makeCtx(withBranch)
  const indexed = await repowikiIndexTool(ctxBranch).execute({}, fakeExec)
  assert.deepEqual(indexed.git, { branch: 'main', commit: FULL_HASH, shortCommit: 'c0ffee1' })
  assert.match(repowikiIndexTool(ctxBranch).output.render({}, indexed)[0].text, / on main@c0ffee1$/)

  const detached = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-git-det-'))
  nodefs.writeFileSync(path.join(detached, 'app.ts'), 'export function main() {}\n')
  nodefs.mkdirSync(path.join(detached, '.git'), { recursive: true })
  nodefs.writeFileSync(path.join(detached, '.git', 'HEAD'), `${FULL_HASH}\n`)
  const ctxDetached = makeCtx(detached)
  const indexedDetached = await repowikiIndexTool(ctxDetached).execute({}, fakeExec)
  assert.equal(indexedDetached.git.branch, '', 'detached HEAD 无分支名')
  assert.match(repowikiIndexTool(ctxDetached).output.render({}, indexedDetached)[0].text, / on \(detached\)@c0ffee1$/)
})

test('repowiki-index execute：缺 ctx.fs、空 root 与非数组 exclude 的容错', async () => {
  await assert.rejects(
    () => repowikiIndexTool({}).execute({}, fakeExec),
    /requires the ctx\.fs capability/,
  )
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-index-br-'))
  nodefs.writeFileSync(path.join(dir, 'app.ts'), 'export function main() {}\n')
  const ctx = makeCtx(dir)
  // root 为空白字符串回退会话目录；exclude 非数组时不作为排除清单传入
  const indexed = await repowikiIndexTool(ctx).execute({ root: '  ', exclude: 'not-an-array' }, fakeExec)
  assert.equal(indexed.root, dir)
  assert.equal(indexed.files, 1)
})
