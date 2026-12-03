/**
 * citation-drift 的边缘分支（覆盖率批次）：选项归一化（非整数/零/负、
 * 并发超上限）、清单字段降级、不安全路径的绝对/盘符形态、
 * 按页归集与排序、页数与条目上限截断。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  checkCitationDrift,
  MAX_CITATION_DRIFT_PAGES,
  MAX_CITATION_DRIFT_ISSUES,
} from '../src/citation-drift.js'
import { citationDigest } from '../src/citation-digest.js'

/** 生成一个变化条目的清单（digest 与源码不符）。 */
function driftingManifest(pages) {
  return { pages }
}

/** 变化条目：digest 固定写错。 */
function changed(source, expected) {
  return { source, expected: expected ?? '0'.repeat(12) }
}

test('选项归一化：非整数、零与负数上限回退默认值', async () => {
  const manifest = driftingManifest([{
    slug: 'p', title: 'P',
    citationDigests: { 'a.ts#L1': 'x'.repeat(12) },
  }])
  const base = await checkCitationDrift(manifest, async () => 'ok\n', {})
  // 非整数/负数/零都不生效，回退默认（500/100/8），小项目不受影响
  for (const options of [{ maxEntries: 2.5 }, { maxEntries: 0 }, { maxEntries: -3 },
    { maxReads: 1.5 }, { maxReads: 0 }, { concurrency: 0 }, { concurrency: -1 },
    { concurrency: 2.5 }, { concurrency: 1000 }]) {
    const result = await checkCitationDrift(manifest, async () => 'ok\n', options)
    assert.deepEqual(result, base, `options ${JSON.stringify(options)} 应与默认一致`)
  }
})

test('选项归一化：maxEntries 与 maxReads 生效截断', async () => {
  const digests = {}
  for (let i = 0; i < 3; i += 1) digests[`f${i}.ts#L1`] = 'y'.repeat(12)
  const manifest = driftingManifest([{ slug: 'p', title: 'P', citationDigests: digests }])
  const readText = async (rel) => 'line1\nline2\n'
  const limited = await checkCitationDrift(manifest, readText, { maxEntries: 2 })
  assert.equal(limited.unchecked, 1, '第三条超出比较上限计 unchecked')
  assert.equal(limited.truncated, true)
  // maxReads=2：f0/f1 唯一路径被预取并比较（指纹不符是 checked 的漂移），
  // f2 不在预取集合内计 unchecked
  const readLimited = await checkCitationDrift(manifest, readText, { maxReads: 2 })
  assert.equal(readLimited.checked, 2, '读取上限内两条正常比较')
  assert.equal(readLimited.unchecked, 1, '第三条无预取计 unchecked')
  assert.equal(readLimited.total, 2, '两条指纹不符计漂移')
})

test('清单字段降级：非对象指纹、空 slug/title、非字符串指纹值', async () => {
  const manifest = {
    pages: [
      // citationDigests 非对象：跳过
      { slug: 'p1', title: 'P1', citationDigests: 'not-an-object' },
      { slug: 'p1', title: 'P1', citationDigests: null },
      // slug 非字符串 → ''，title 空字符串 → 回退 slug
      {
        citationDigests: {
          'a.ts#L1': 'mismatch' + 'x'.repeat(5),
          // 空指纹值与非字符串指纹值：跳过
          '': 'z'.repeat(12),
          123: 456,
        },
      },
    ],
  }
  const result = await checkCitationDrift(manifest, async () => 'line\n')
  assert.ok(result, '至少一条有效指纹（非 null）')
  assert.equal(result.pages.length, 1)
  assert.equal(result.pages[0].slug, '', 'slug 非字符串归一为空串')
  assert.equal(result.pages[0].title, '', 'title 回退 slug（空串）')
  assert.equal(result.pages[0].issues.length, 1, '空指纹值与非字符串值被跳过')
  assert.equal(result.pages[0].issues[0].source, 'a.ts#L1')
})

test('不安全路径：绝对路径与 Windows 盘符计入未检查且不读取', async () => {
  const manifest = driftingManifest([{
    slug: 'p', title: 'P',
    citationDigests: {
      '/etc/passwd#L1': 'x'.repeat(12),
      'C:/secret.ts#L1': 'x'.repeat(12),
      'a.ts#L1': 'x'.repeat(12),
    },
  }])
  const reads = []
  const result = await checkCitationDrift(manifest, async (rel) => { reads.push(rel); return 'ok\n' })
  assert.deepEqual(reads, ['a.ts'], '绝对路径与盘符路径不触发读取')
  assert.equal(result.unchecked, 2)
  assert.equal(result.checked, 1, '安全路径正常比较')
})

test('多 issue 归集到同一页并按来源排序', async () => {
  const manifest = driftingManifest([{
    slug: 'p', title: 'P',
    citationDigests: {
      'b.ts#L1-L1': 'x'.repeat(12),
      'a.ts#L1-L1': 'x'.repeat(12),
      'c.ts#L2-L2': 'x'.repeat(12),
    },
  }])
  const result = await checkCitationDrift(manifest, async () => 'line1\nline2\n')
  assert.equal(result.pages.length, 1, '同一 slug/title 归集到一页')
  assert.deepEqual(result.pages[0].issues.map((i) => i.source), ['a.ts#L1-L1', 'b.ts#L1-L1', 'c.ts#L2-L2'], '页内按来源字典序')
})

test('多页排序：先按 title 后按 slug', async () => {
  const manifest = driftingManifest([
    { slug: 'z', title: 'B', citationDigests: { 'a.ts#L1': 'x'.repeat(12) } },
    { slug: 'y', title: 'A', citationDigests: { 'a.ts#L1': 'x'.repeat(12) } },
    { slug: 'x', title: 'A', citationDigests: { 'a.ts#L1': 'x'.repeat(12) } },
  ])
  const result = await checkCitationDrift(manifest, async () => 'body\n')
  assert.deepEqual(result.pages.map((p) => `${p.title}/${p.slug}`), ['A/x', 'A/y', 'B/z'], 'title 优先、同 title 按 slug')
})

test('页数与每页条目上限触发截断标记', async () => {
  // 超过 MAX_CITATION_DRIFT_PAGES 的页数（每页一个变化条目）
  const pages = []
  for (let i = 0; i < MAX_CITATION_DRIFT_PAGES + 1; i += 1) {
    pages.push({ slug: `p${i}`, title: `P${i}`, citationDigests: { 'a.ts#L1': 'x'.repeat(12) } })
  }
  const many = await checkCitationDrift({ pages }, async () => 'body\n')
  assert.equal(many.pages.length, MAX_CITATION_DRIFT_PAGES, '页数截断')
  assert.equal(many.truncated, true)

  // 单页超过 MAX_CITATION_DRIFT_ISSUES 的条目
  const digests = {}
  for (let i = 0; i < MAX_CITATION_DRIFT_ISSUES + 1; i += 1) digests[`f${i}.ts#L1`] = 'x'.repeat(12)
  const manyIssues = await checkCitationDrift(
    { pages: [{ slug: 'p', title: 'P', citationDigests: digests }] },
    async () => 'body\n',
  )
  assert.equal(manyIssues.pages[0].issues.length, MAX_CITATION_DRIFT_ISSUES, '每页条目截断')
  assert.equal(manyIssues.truncated, true)
})

test('指纹一致不产生 issue 且 checked 计数', async () => {
  const text = 'hello\nworld\n'
  const manifest = driftingManifest([{
    slug: 'p', title: 'P',
    citationDigests: { 'a.ts#L1-L2': citationDigest(text, 1, 2) },
  }])
  const result = await checkCitationDrift(manifest, async () => text)
  assert.equal(result.checked, 1)
  assert.equal(result.total, 0)
  assert.deepEqual(result.pages, [])
  assert.equal(result.truncated, false)
})

test('读取抛错的路径按未检查处理（不传播异常）', async () => {
  const manifest = driftingManifest([{
    slug: 'p', title: 'P',
    citationDigests: { 'boom.ts#L1': 'x'.repeat(12), 'a.ts#L1': 'x'.repeat(12) },
  }])
  const result = await checkCitationDrift(manifest, async (rel) => {
    if (rel === 'boom.ts') throw new Error('read error')
    return 'ok\n'
  })
  assert.equal(result.unchecked, 1, '抛错路径计未检查')
  assert.equal(result.checked, 1, '正常路径仍比较')
  assert.equal(result.total, 1, '正常路径指纹不符计漂移')
})
