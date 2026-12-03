/**
 * 记忆条目存储层的边缘路径：非 md/目录条目与坏 frontmatter、
 * 字段缺省的默认值、writeMemory 的 path 元数据、坏条目的状态流转。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import * as nodefs from 'node:fs'
import * as path from 'node:path'
import * as os from 'node:os'
import { makeFakeFs } from './fake-fs.mjs'
import { writeMemory, listMemory, setMemoryStatus, memoryPath } from '../src/memory.js'

/** 建临时项目目录并在 zh 记忆目录下放若干文件。 */
function makeMemoryDir(entries) {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-mem-edge-'))
  const zhDir = path.join(dir, '.dsh-repowiki', 'memory', 'zh')
  nodefs.mkdirSync(zhDir, { recursive: true })
  for (const [name, content] of Object.entries(entries)) {
    const target = path.join(zhDir, name)
    if (content === null) nodefs.mkdirSync(target, { recursive: true })
    else nodefs.writeFileSync(target, content)
  }
  return { dir, zhDir }
}

/** 最小可用 JSON frontmatter 文本（schemaVersion 必须匹配 MEMORY_SCHEMA_VERSION=1）。 */
function md(json, body = '正文') {
  return `---\n${JSON.stringify({ schemaVersion: 1, ...json })}\n---\n\n# 标题\n\n${body}\n`
}

test('listMemory：非 md 条目、子目录与坏 frontmatter 都跳过', async () => {
  const { dir } = makeMemoryDir({
    'sub': null,
    'notes.txt': '纯文本',
    'broken.md': '没有 frontmatter 的正文',
    'good.md': md({ title: 'Good', status: 'accepted' }),
  })
  const entries = await listMemory(makeFakeFs(dir), dir, 'zh')
  assert.deepEqual(entries.map(e => e.slug), ['good'], '只有可解析的 md 条目进入列表')
})

test('listMemory：frontmatter 字段缺省走默认值', async () => {
  const { dir } = makeMemoryDir({
    'bare.md': md({}),
    'partial.md': md({ title: 'Partial', status: 'unknown-state' }, 'b'),
    'rich.md': md({ title: 'Rich', status: 'accepted', path: 'src/a.ts', reviewedAt: '2026-12-01T00:00:00Z' }, 'c'),
  })
  const entries = await listMemory(makeFakeFs(dir), dir, 'zh')
  const bare = entries.find(e => e.slug === 'bare')
  assert.equal(bare.title, 'bare', '缺 title 回退 slug')
  assert.equal(bare.status, 'pending', '缺状态回退 pending')
  assert.deepEqual(bare.tags, [])
  assert.equal(bare.createdAt, '')
  assert.ok(!bare.path && !bare.reviewedAt, '缺省字段不输出键')

  const partial = entries.find(e => e.slug === 'partial')
  assert.equal(partial.status, 'pending', '未知状态归一为 pending')

  const rich = entries.find(e => e.slug === 'rich')
  assert.equal(rich.path, 'src/a.ts')
  assert.equal(rich.reviewedAt, '2026-12-01T00:00:00Z')
})

test('listMemory：status 过滤只列匹配状态', async () => {
  const { dir } = makeMemoryDir({
    'a.md': md({ title: 'A', status: 'accepted' }),
    'b.md': md({ title: 'B', status: 'rejected' }),
  })
  const fs = makeFakeFs(dir)
  assert.deepEqual((await listMemory(fs, dir, 'zh', 'accepted')).map(e => e.slug), ['a'])
  assert.deepEqual((await listMemory(fs, dir, 'zh', 'pending')).map(e => e.slug), [])
  // status 为空串视为不过滤
  assert.equal((await listMemory(fs, dir, 'zh', '')).length, 2)
})

test('writeMemory：带 path 的条目把源路径写进 frontmatter', async () => {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-mem-path-'))
  const fs = makeFakeFs(dir)
  const rel = await writeMemory(fs, dir, {
    slug: 'with-path', locale: 'zh', title: 'With Path', body: 'b', status: 'pending', path: 'src/util.ts',
  })
  assert.equal(rel, memoryPath('with-path', 'zh'))
  const text = nodefs.readFileSync(path.join(dir, rel), 'utf8')
  assert.match(text, /"path": ?"src\/util\.ts"/)
  // 无 path 的条目不带该键
  const rel2 = await writeMemory(fs, dir, { slug: 'no-path', locale: 'zh', title: 'No Path', body: 'b', status: 'pending' })
  const text2 = nodefs.readFileSync(path.join(dir, rel2), 'utf8')
  assert.doesNotMatch(text2, /"path"/)
})

test('setMemoryStatus：条目存在但 frontmatter 坏时返回 null', async () => {
  const { dir } = makeMemoryDir({ 'bad.md': 'no frontmatter here' })
  const fs = makeFakeFs(dir)
  assert.equal(await setMemoryStatus(fs, dir, 'zh', 'bad', 'accepted'), null, '不可解析条目不流转')
  // 文件保持原样（没有写入）
  assert.equal(nodefs.readFileSync(path.join(dir, '.dsh-repowiki/memory/zh/bad.md'), 'utf8'), 'no frontmatter here')
})
