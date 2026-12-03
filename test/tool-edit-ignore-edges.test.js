/**
 * ignore 与 tool-edit 的边缘路径契约：
 * - ignore：`**` 无尾斜杠、`?` 单字通配、空/含斜杠字符类按字面降级、
 *   loadIgnoreRules 的非 ENOENT 错误记录告警。
 * - tool-edit：不可 slug 化路径的守卫、update 时"枚举后读到"失败的
 *   两种并发破坏降级（卡片在枚举与读取之间被并发写损坏）。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import * as nodefs from 'node:fs'
import * as path from 'node:path'
import * as os from 'node:os'
import { makeFakeFs } from './fake-fs.mjs'
import { parseIgnore, isIgnored, loadIgnoreRules } from '../src/ignore.js'
import { repowikiEditTool } from '../src/tool-edit.js'

/** 创建临时项目并写入 fixture 文件。 */
function makeProject(files) {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-edges15-'))
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel)
    nodefs.mkdirSync(path.dirname(abs), { recursive: true })
    nodefs.writeFileSync(abs, content)
  }
  return dir
}

const fakeExec = { signal: new AbortController().signal, agent: { id: 'owner' } }

test('ignore：`**` 无尾斜杠匹配任意剩余路径', () => {
  const rules = parseIgnore('**\n')
  assert.equal(isIgnored('any/deep/path.ts', false, rules), true, '全通配匹配任意路径段')
  assert.equal(isIgnored('a.js', false, rules), true)
})

test('ignore：`?` 匹配单个任意字符', () => {
  const rules = parseIgnore('?.txt\n')
  assert.equal(isIgnored('a.txt', false, rules), true, '单字通配命中')
  assert.equal(isIgnored('ab.txt', false, rules), false, '多字符不命中')
})

test('ignore：空字符类与含斜杠字符类按字面降级', () => {
  const rules = parseIgnore('[]\n[a/b]\n')
  // 字符类体为空或含斜杠时不是合法类：按字面 '[' 处理
  assert.equal(isIgnored('[]', false, rules), true, '空类按字面匹配')
  assert.equal(isIgnored('[a/b]', false, rules), true, '含斜杠类按字面匹配')
  assert.equal(isIgnored('x', false, rules), false, '不误匹配')
})

test('ignore：loadIgnoreRules 对非 ENOENT 错误记录告警', async () => {
  const dir = makeProject({ '.gitignore': 'dist/\n' })
  const base = makeFakeFs(dir)
  const eaccs = new Error('permission denied')
  eaccs.code = 'EACCES'
  const fs = {
    ...base,
    async stat() { throw eaccs },
  }
  const { rules, warnings } = await loadIgnoreRules(fs, dir)
  assert.deepEqual(rules, [], '读取失败时不产规则')
  assert.ok(warnings.some(w => w.includes('.gitignore') && w.includes('permission denied')), '告警记录错误明细')
})

test('tool-edit：纯非 ASCII 路径无法 slug 化时拒绝建卡', async () => {
  const dir = makeProject({ '深色/模块.js': 'export const x = 1\n' })
  const ctx = { fs: makeFakeFs(dir), workingDirectory: { get: () => dir } }
  const out = await repowikiEditTool(ctx).execute({
    action: 'create', path: '深色/模块.js', title: '深色模块', body: '正文', locale: 'zh',
  }, fakeExec)
  assert.equal(out.slug, '')
  assert.match(out.hint, /cannot be slugified/)
})

test('tool-edit：update 时卡片在枚举后变得不可读（并发破坏）按失败披露', async () => {
  const dir = makeProject({ 'src/a.ts': 'export const a = 1\n' })
  const base = makeFakeFs(dir)
  const cardAbs = path.join(dir, '.dsh-repowiki', 'knowledge', 'zh', 'src-a.md')
  // 先用正常 fs 建卡，再换成第一次读返回正常、第二次读抛错的故障 fs
  const validCtx = { fs: base, workingDirectory: { get: () => dir } }
  await repowikiEditTool(validCtx).execute({
    action: 'create', path: 'src/a.ts', title: 'A', body: '正文', locale: 'zh',
  }, fakeExec)
  assert.ok(nodefs.existsSync(cardAbs), '卡片已建立')

  let reads = 0
  const corruptingFs = {
    ...base,
    async readText(target) {
      if (target.displayPath === cardAbs && ++reads > 1) throw new Error('concurrent write corrupted')
      return base.readText(target)
    },
  }
  const ctx = { fs: corruptingFs, workingDirectory: { get: () => dir } }
  const out = await repowikiEditTool(ctx).execute({
    action: 'update', path: 'src/a.ts', title: 'A2', locale: 'zh',
  }, fakeExec)
  assert.match(out.hint, /unreadable/, '枚举成功但读到失败时明确披露')
})

test('tool-edit：update 时卡片在枚举后变成坏 frontmatter（并发破坏）按失败披露', async () => {
  const dir = makeProject({ 'src/b.ts': 'export const b = 1\n' })
  const base = makeFakeFs(dir)
  const cardAbs = path.join(dir, '.dsh-repowiki', 'knowledge', 'zh', 'src-b.md')
  const validCtx = { fs: base, workingDirectory: { get: () => dir } }
  await repowikiEditTool(validCtx).execute({
    action: 'create', path: 'src/b.ts', title: 'B', body: '正文', locale: 'zh',
  }, fakeExec)

  let reads = 0
  const corruptingFs = {
    ...base,
    async readText(target) {
      if (target.displayPath === cardAbs && ++reads > 1) return '这不是卡片内容'
      return base.readText(target)
    },
  }
  const ctx = { fs: corruptingFs, workingDirectory: { get: () => dir } }
  const out = await repowikiEditTool(ctx).execute({
    action: 'update', path: 'src/b.ts', title: 'B2', locale: 'zh',
  }, fakeExec)
  assert.match(out.hint, /unusable frontmatter/, '读到坏 frontmatter 时明确披露')
})
