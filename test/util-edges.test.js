/**
 * util 公共函数的分支补缺（覆盖率批次）：路径归一守卫、locale 归一、
 * cwdOf 降级、writeTextVerified 两种失败、delayWithSignal 取消语义、
 * parseFrontmatter 边界。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  digestText, projectRelativePath, countSourceLines, cwdOf, resolveLocales,
  toAbsPath, encodeFrontmatter, writeTextVerified, delayWithSignal, parseFrontmatter,
} from '../src/util.js'

test('digestText：非字符串与自定义位数', () => {
  assert.equal(digestText(42).length, 12, '非字符串经 String 转换')
  assert.equal(digestText('abc', 6).length, 6, '自定义位数')
  assert.equal(digestText('abc', 6), digestText('abc', 6), '确定性')
})

test('projectRelativePath：非法形态守卫与归一', () => {
  assert.equal(projectRelativePath(null), null)
  assert.equal(projectRelativePath(42), null)
  assert.equal(projectRelativePath('  '), null)
  assert.equal(projectRelativePath('/abs/x.ts'), null, '绝对路径拒绝')
  assert.equal(projectRelativePath('C:/x.ts'), null, '盘符拒绝')
  assert.equal(projectRelativePath('..'), null, '上跳拒绝')
  assert.equal(projectRelativePath('../x.ts'), null, '上跳前缀拒绝')
  assert.equal(projectRelativePath('.'), null, '纯点拒绝')
  assert.equal(projectRelativePath('a/./b//c.ts'), 'a/b/c.ts', '点段与双斜杠归一')
  assert.equal(projectRelativePath('a\\b\\c.ts'), 'a/b/c.ts', '反斜杠归一')
  assert.equal(projectRelativePath('  a.ts  '), 'a.ts', '首尾空白去除')
})

test('countSourceLines：空、无尾换行与 CRLF', () => {
  assert.equal(countSourceLines(null), 0)
  assert.equal(countSourceLines(''), 0)
  assert.equal(countSourceLines('one'), 1, '无换行 1 行')
  assert.equal(countSourceLines('one\ntwo\n'), 2, '尾换行不额外计行')
  assert.equal(countSourceLines('one\ntwo'), 2, '无尾换行 2 行')
  assert.equal(countSourceLines('a\r\nb\r\n'), 2, 'CRLF 只计 \\n')
})

test('cwdOf：服务缺失与 get 抛错的降级', () => {
  assert.equal(cwdOf({ workingDirectory: { get: () => '/w' } }), '/w')
  assert.equal(cwdOf({}), process.cwd(), '无 workingDirectory 退回 process.cwd')
  assert.equal(cwdOf({ workingDirectory: {} }), process.cwd(), 'workingDirectory 无 get 退回')
  assert.equal(cwdOf({ workingDirectory: { get: () => { throw new Error('boom') } } }), process.cwd(), 'get 抛错降级')
})

test('resolveLocales：过滤、去重、大小写与回退', () => {
  assert.deepEqual(resolveLocales('nope', 'en'), ['en'], '非数组回退 fallback')
  assert.deepEqual(resolveLocales(['en', 'zh', 'en'], 'en'), ['en', 'zh'], '去重保序')
  assert.deepEqual(resolveLocales(['ZH', ' En ', 'fr'], 'en'), ['zh', 'en'], '大小写归一、不支持值过滤')
  assert.deepEqual(resolveLocales([42, null, {}], 'zh'), ['zh'], '非字符串元素过滤')
  assert.deepEqual(resolveLocales([], 'bogus'), ['zh'], 'fallback 不支持时回退首个支持 locale（zh）')
  assert.deepEqual(resolveLocales(['zh'], 'en'), ['zh'], '显式值优先于 fallback')
})

test('toAbsPath：绝对/相对与空白', () => {
  assert.equal(toAbsPath('/abs/x.ts', '/w'), '/abs/x.ts', '绝对路径直传')
  assert.equal(toAbsPath('  src/a.ts  ', '/w'), '/w/src/a.ts', '相对路径 join 且 trim')
})

test('encodeFrontmatter/parseFrontmatter：互逆与边界', () => {
  const meta = { schemaVersion: 1, title: 'T' }
  const text = encodeFrontmatter(meta)
  assert.deepEqual(parseFrontmatter(text), { meta, body: '' }, '互逆（空正文）')
  assert.deepEqual(parseFrontmatter(text + 'body'), { meta, body: 'body' }, '正文分离')
  assert.equal(parseFrontmatter('no frontmatter'), null)
  assert.equal(parseFrontmatter('---\n{invalid json}\n---\n'), null, '非 JSON 返回 null')
  assert.equal(parseFrontmatter('---\n123\n---\n'), null, 'meta 非对象返回 null')
  assert.equal(parseFrontmatter(text, 2), null, 'schemaVersion 不符返回 null')
  assert.deepEqual(parseFrontmatter(text, 1), { meta, body: '' }, '版本一致正常解析')
  assert.deepEqual(parseFrontmatter(text), { meta, body: '' }, '不传 schemaVersion 跳过校验')
})

test('writeTextVerified：回读抛错与内容不匹配', async () => {
  const ok = { displayPath: 'a.md' }
  const fsOk = { writeText: async () => {}, readText: async () => 'same' }
  assert.equal(await writeTextVerified(fsOk, ok, 'same'), ok, '一致时原样返回句柄')
  const fsBoom = {
    writeText: async () => {},
    readText: async () => { throw new Error('disk gone') },
  }
  await assert.rejects(() => writeTextVerified(fsBoom, ok, 'x'), /write verification failed: a\.md \(disk gone\)/)
  const fsDiff = { writeText: async () => {}, readText: async () => 'different' }
  await assert.rejects(() => writeTextVerified(fsDiff, ok, 'x'), /content mismatch/)
  const noLabel = {}
  const fsNoLabel = { writeText: async () => {}, readText: async () => 'different' }
  await assert.rejects(() => writeTextVerified(fsNoLabel, noLabel, 'x'), /\(unknown\)/, '无 displayPath 时标签降级')
})

test('delayWithSignal：无信号、已中止与中途取消', async () => {
  const started = Date.now()
  await delayWithSignal(5)
  assert.ok(Date.now() - started >= 5, '无信号完整延时')
  const aborted = new AbortController()
  aborted.abort()
  const t0 = Date.now()
  await delayWithSignal(5, aborted.signal)
  assert.ok(Date.now() - t0 < 5, '已中止立即 resolve')
  const controller = new AbortController()
  const t1 = Date.now()
  setTimeout(() => controller.abort(), 2)
  await delayWithSignal(10_000, controller.signal)
  assert.ok(Date.now() - t1 < 1000, '中途 abort 立即结束（不等满延时）')
})
