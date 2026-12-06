/**
 * transfer 的边缘分支：深度上限、条目循环中途取消、stat 失败回退、
 * 损坏清单文本、非 missing 读取错误、校验上限回退与 unreadable 语义。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import * as nodefs from 'node:fs'
import * as path from 'node:path'
import * as os from 'node:os'
import { makeFakeFs } from './fake-fs.mjs'
import {
  copyTree, readSnapshotManifest, verifySnapshot, writeSnapshotManifest, dirHasContent,
  SNAPSHOT_MANIFEST, SNAPSHOT_SCHEMA_VERSION,
} from '../src/transfer.js'
import { digestText } from '../src/util.js'

/** 造一个临时目录并写入给定文件。 */
function makeDir(files) {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-xfer-edge-'))
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel)
    nodefs.mkdirSync(path.dirname(abs), { recursive: true })
    nodefs.writeFileSync(abs, content)
  }
  return dir
}

test('copyTree：目录深度超过 24 计失败并停止下探', async () => {
  const deep = ['d0']
  for (let i = 1; i < 26; i += 1) deep.push(`d${i}`)
  deep.push('leaf.md')
  const dir = makeDir({ ['src/' + deep.join('/')]: 'deep\n' })
  const fs = makeFakeFs(dir)
  const counts = await copyTree(fs, path.join(dir, 'src'), path.join(dir, 'out'))
  assert.ok(counts.skipped >= 1, '超深目录计 skipped')
  assert.ok(counts.failed.some(f => /max depth 24 exceeded/.test(f.reason)))
  assert.equal(counts.files, 0, '叶文件未被复制')
})

test('copyTree：条目循环中收到取消信号立即中止', async () => {
  const dir = makeDir({ 'src/a.md': 'a', 'src/b.md': 'b', 'src/c.md': 'c' })
  const base = makeFakeFs(dir)
  const controller = new AbortController()
  let reads = 0
  const slow = {
    ...base,
    async readText(target) {
      reads += 1
      if (reads === 2) controller.abort()
      return base.readText(target)
    },
  }
  const counts = await copyTree(slow, path.join(dir, 'src'), path.join(dir, 'out'), { signal: controller.signal })
  assert.equal(counts.aborted, true)
  assert.ok(counts.files < 3, '未复制完全部文件')
  assert.ok(counts.files >= 1, '至少完成第一个文件')
})

test('readSnapshotManifest：stat 抛错时退回直接读取', async () => {
  const manifest = { schemaVersion: 1, files: [], count: 0 }
  const dir = makeDir({ ['snap/' + SNAPSHOT_MANIFEST]: JSON.stringify(manifest) })
  const base = makeFakeFs(dir)
  const noStat = { ...base, async stat() { throw new Error('stat not supported') } }
  const result = await readSnapshotManifest(noStat, path.join(dir, 'snap'))
  assert.equal(result.exists, true)
  assert.equal(result.error, '')
  assert.equal(result.value.count, 0)
})

test('readSnapshotManifest：损坏 JSON 文本与非 missing 读取错误分开报告', async () => {
  const dir = makeDir({ ['snap/' + SNAPSHOT_MANIFEST]: 'not-json{' })
  const fs = makeFakeFs(dir)
  const broken = await readSnapshotManifest(fs, path.join(dir, 'snap'))
  assert.equal(broken.exists, true)
  assert.equal(broken.value, null)
  assert.match(broken.error, /JSON/)

  const dir2 = makeDir({ ['snap/' + SNAPSHOT_MANIFEST]: '{"ok":1}' })
  const base2 = makeFakeFs(dir2)
  const failing = {
    ...base2,
    async readText() { const e = new Error('permission denied'); e.code = 'EACCES'; throw e },
  }
  const unreadable = await readSnapshotManifest(failing, path.join(dir2, 'snap'))
  assert.equal(unreadable.exists, true, '非缺失错误仍视为存在')
  assert.equal(unreadable.value, null)
  assert.equal(unreadable.error, 'permission denied')
})

test('readSnapshotManifest：maxBytes 仅正整数生效，边界值精确', async () => {
  const text = '{"schemaVersion":1,"files":[]}'
  const dir = makeDir({ ['snap/' + SNAPSHOT_MANIFEST]: text })
  const fs = makeFakeFs(dir)
  // 非整数/零/负回退默认 8MiB；恰好等于与超过 maxBytes 的边界
  for (const opts of [{ maxBytes: 'big' }, { maxBytes: 0 }, { maxBytes: -1 }]) {
    const fallback = await readSnapshotManifest(fs, path.join(dir, 'snap'), opts)
    assert.equal(fallback.value.schemaVersion, 1, `${JSON.stringify(opts)} 回退默认`)
  }
  const exact = await readSnapshotManifest(fs, path.join(dir, 'snap'), { maxBytes: text.length })
  assert.equal(exact.value.schemaVersion, 1, '恰好等于上限仍允许（仅 size > maxBytes 才拒绝）')
  assert.equal(exact.error, '')
  const over = await readSnapshotManifest(fs, path.join(dir, 'snap'), { maxBytes: text.length - 1 })
  assert.equal(over.value, null)
  assert.match(over.error, /exceeds/)
})

test('writeSnapshotManifest：partial 标记写入清单', async () => {
  const dir = makeDir({})
  const fs = makeFakeFs(dir)
  const manifest = await writeSnapshotManifest(
    fs, path.join(dir, 'snap'),
    [{ path: 'a.md', digest: digestText('a\n', 16) }],
    { partial: true },
  )
  assert.equal(manifest.partial, true)
  assert.equal(manifest.schemaVersion, SNAPSHOT_SCHEMA_VERSION)
  const read = await readSnapshotManifest(fs, path.join(dir, 'snap'))
  assert.equal(read.value.partial, true)
})

test('verifySnapshot：非整数 limit 回退默认上限', async () => {
  const dir = makeDir({ 'snap/a.md': 'a\n' })
  const fs = makeFakeFs(dir)
  const manifest = {
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    count: 1,
    files: [{ path: 'a.md', digest: digestText('a\n', 16) }],
  }
  for (const opts of [{ limit: 'x' }, { limit: 0 }, { limit: 2.5 }]) {
    const result = await verifySnapshot(fs, path.join(dir, 'snap'), manifest, opts)
    assert.equal(result.checked, 1, `${JSON.stringify(opts)} 回退默认仍校验`)
    assert.equal(result.verified, true)
  }
})

test('verifySnapshot：not found 语义判 missing，其他读取错误判 unreadable', async () => {
  const dir = makeDir({ 'snap/a.md': 'a\n' })
  const base = makeFakeFs(dir)
  const manifest = {
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    count: 2,
    files: [
      { path: 'a.md', digest: digestText('a\n', 16) },
      { path: 'gone.md', digest: digestText('g\n', 16) },
    ],
  }
  const missing = await verifySnapshot(base, path.join(dir, 'snap'), manifest)
  assert.equal(missing.missing, 1)
  assert.deepEqual(missing.missingPaths, ['gone.md'])
  assert.equal(missing.verified, false)

  const failing = {
    ...base,
    async readText(target) {
      if (target.displayPath.endsWith('gone.md')) throw new Error('path not found in store')
      return base.readText(target)
    },
  }
  const asMissing = await verifySnapshot(failing, path.join(dir, 'snap'), manifest)
  assert.equal(asMissing.missing, 1, '消息含 not found 判缺失')

  const failing2 = {
    ...base,
    async readText(target) {
      if (target.displayPath.endsWith('gone.md')) throw new Error('storage offline')
      return base.readText(target)
    },
  }
  const unreadable = await verifySnapshot(failing2, path.join(dir, 'snap'), manifest)
  assert.equal(unreadable.unreadable, 1)
  assert.equal(unreadable.missing, 0)
  assert.equal(unreadable.verified, false)
})

test('dirHasContent：不可读按 fail-closed 判 true，仅缺失判 false', async () => {
  const dir = makeDir({ 'src/a.md': 'a' })
  const base = makeFakeFs(dir)
  const resolveFails = { ...base, async resolve() { throw new Error('no root') } }
  assert.equal(await dirHasContent(resolveFails, path.join(dir, 'src')), true, '解析失败视为有内容')
  const statFails = { ...base, async stat() { throw new Error('no stat') } }
  assert.equal(await dirHasContent(statFails, path.join(dir, 'src')), true, 'stat 失败视为有内容')
  const listFails = { ...base, async listDir() { throw new Error('no list') } }
  assert.equal(await dirHasContent(listFails, path.join(dir, 'src')), true, '列目录失败视为有内容')
  const missing = {
    ...base,
    async stat() {
      const err = new Error('not found')
      err.code = 'ENOENT'
      throw err
    },
  }
  assert.equal(await dirHasContent(missing, path.join(dir, 'src')), false, 'ENOENT 判为空')
})

test('verifySnapshot：条目超过上限时截断并标 capped', async () => {
  const dir = makeDir({})
  const fs = makeFakeFs(dir)
  const files = []
  for (let i = 0; i < 3; i += 1) files.push({ path: `f${i}.md`, digest: digestText('x\n', 16) })
  const manifest = { schemaVersion: SNAPSHOT_SCHEMA_VERSION, count: 3, files }
  const result = await verifySnapshot(fs, path.join(dir, 'snap'), manifest, { limit: 2 })
  assert.equal(result.capped, true)
  assert.equal(result.checked, 0, '截断后只比对前 2 条（均缺失）')
  assert.equal(result.missing, 2)
  assert.equal(result.verified, false)
})

test('verifySnapshot：清单条目的绝对路径/.. 穿越/重复路径计 invalid', async () => {
  const dir = makeDir({ 'snap/ok.md': 'ok\n' })
  const fs = makeFakeFs(dir)
  const manifest = {
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    count: 5,
    files: [
      { path: 'ok.md', digest: digestText('ok\n', 16) },
      { path: '/abs.md', digest: 'x' }, // 绝对路径
      { path: 'a/../escape.md', digest: 'x' }, // .. 穿越
      { path: 'ok.md', digest: 'x' }, // 重复路径
      { path: 'windows\\style.md', digest: digestText('ok\n', 16) }, // 反斜杠归一为合法路径
    ],
  }
  const result = await verifySnapshot(fs, path.join(dir, 'snap'), manifest)
  assert.equal(result.invalid, 3, '绝对路径/穿越/重复各计非法')
  assert.equal(result.checked, 1, 'ok.md 比对一致')
  assert.equal(result.missing, 1, '反斜杠归一条目参与比对但文件不存在')
  assert.equal(result.verified, false)
})

test('copyTree：失败明细最多收集 20 条，之后只累计 skipped', async () => {
  const files = {}
  for (let i = 0; i < 21; i += 1) files[`src/f${i}.md`] = `x${i}`
  const dir = makeDir(files)
  const base = makeFakeFs(dir)
  const allFail = {
    ...base,
    async readText() { throw new Error('read denied') },
  }
  const counts = await copyTree(allFail, path.join(dir, 'src'), path.join(dir, 'out'))
  assert.equal(counts.skipped, 21)
  assert.equal(counts.failed.length, 20, '明细封顶 20 条')
  assert.equal(counts.files, 0)
})

test('verifySnapshot：条目字段类型非法（null/非字符串）计 invalid', async () => {
  const dir = makeDir({})
  const fs = makeFakeFs(dir)
  const manifest = {
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    count: 3,
    files: [
      null, // 条目本身非法
      { path: 42, digest: 'x' }, // path 非字符串
      { path: 'a.md', digest: 7 }, // digest 非字符串
    ],
  }
  const result = await verifySnapshot(fs, path.join(dir, 'snap'), manifest)
  assert.equal(result.invalid, 3)
  assert.equal(result.checked, 0)
  assert.equal(result.verified, false)
})
