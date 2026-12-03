/**
 * repowiki-impact 的参数钳制、输入归一与 locale 请求（覆盖率批次）：
 * impactDepthLimit 的 depth/limit 全钳制组合、normalizeInputs 形态、
 * impactLocaleRequest 的显式/非法/缺省。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import * as nodefs from 'node:fs'
import * as path from 'node:path'
import * as os from 'node:os'
import { makeFakeFs } from './fake-fs.mjs'
import { repowikiImpactTool } from '../src/tool-impact.js'
import { repowikiIndexTool } from '../src/tool-index.js'

process.env.LANG = 'en'

/** 最小 exec。 */
const fakeExec = { signal: new AbortController().signal, agent: { id: 'owner' } }

/** 四级依赖链：d → c → b → a（a 是最底层）。 */
async function setupTool() {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-impact-args-'))
  nodefs.mkdirSync(path.join(dir, 'src'), { recursive: true })
  nodefs.writeFileSync(path.join(dir, 'src/a.ts'), 'export function a() { return 1 }\n')
  nodefs.writeFileSync(path.join(dir, 'src/b.ts'), "import { a } from './a';\nexport function b() { a() }\n")
  nodefs.writeFileSync(path.join(dir, 'src/c.ts'), "import { b } from './b';\nexport function c() { b() }\n")
  nodefs.writeFileSync(path.join(dir, 'src/d.ts'), "import { c } from './c';\nexport function d() { c() }\n")
  const ctx = { fs: makeFakeFs(dir), workingDirectory: { get: () => dir } }
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  return { tool: repowikiImpactTool(ctx) }
}

test('参数钳制：depth 控制传递层数（0→1、5→3、2.7→2、缺省→2）', async () => {
  const { tool } = await setupTool()
  const one = await tool.execute({ paths: 'src/a.ts', depth: 0 }, fakeExec)
  assert.deepEqual(one.impacted.map((e) => e.path), ['src/b.ts'], 'depth 0 钳到 1：只有直接依赖方')
  const max = await tool.execute({ paths: 'src/a.ts', depth: 5 }, fakeExec)
  assert.deepEqual(max.impacted.map((e) => e.path), ['src/b.ts', 'src/c.ts', 'src/d.ts'], 'depth 5 钳到上限 3')
  const floored = await tool.execute({ paths: 'src/a.ts', depth: 2.7 }, fakeExec)
  assert.deepEqual(floored.impacted.map((e) => e.path), ['src/b.ts', 'src/c.ts'], 'depth 2.7 取整到 2')
  const def = await tool.execute({ paths: 'src/a.ts' }, fakeExec)
  assert.deepEqual(def.impacted.map((e) => e.path), ['src/b.ts', 'src/c.ts'], '缺省 depth=2')
})

test('参数钳制：limit 限制列出条数（0/负钳到最小 1、非数字回退默认）', async () => {
  const { tool } = await setupTool()
  const one = await tool.execute({ paths: 'src/a.ts', limit: 1 }, fakeExec)
  assert.equal(one.impacted.length, 1, 'limit 1 只列一条')
  assert.equal(one.impactedTruncated, true, '不足总量时标记截断')
  const zero = await tool.execute({ paths: 'src/a.ts', limit: 0 }, fakeExec)
  assert.equal(zero.impacted.length, 1, 'limit 0 钳到最小 1')
  const negative = await tool.execute({ paths: 'src/a.ts', limit: -5 }, fakeExec)
  assert.equal(negative.impacted.length, 1, 'limit 负数钳到最小 1')
  const nonNumber = await tool.execute({ paths: 'src/a.ts', limit: 'many' }, fakeExec)
  assert.equal(nonNumber.impacted.length, 2, 'limit 非数字回退默认（默认 depth=2 到 c.ts）')
  const over = await tool.execute({ paths: 'src/a.ts', limit: 500, depth: 3 }, fakeExec)
  assert.deepEqual(over.impacted.map((e) => e.path), ['src/b.ts', 'src/c.ts', 'src/d.ts'], 'limit 超上限钳到 100，配合 depth=3 全列')
})

test('输入归一：paths 字符串按换行/逗号切分并过滤空白项', async () => {
  const { tool } = await setupTool()
  const multi = await tool.execute({ paths: 'src/a.ts\nsrc/d.ts' }, fakeExec)
  assert.equal(multi.changed.length, 2, '换行分隔两个变更文件')
  const csv = await tool.execute({ paths: 'src/a.ts, src/d.ts' }, fakeExec)
  assert.equal(csv.changed.length, 2, '逗号分隔含空白被过滤')
  const blank = await tool.execute({ paths: 'src/a.ts\n  \n,src/d.ts' }, fakeExec)
  assert.equal(blank.changed.length, 2, '空白/空段过滤')
})

test('输入归一：非法 paths 返回无变更的降级结果', async () => {
  const { tool } = await setupTool()
  for (const paths of [42, null, {}, '   ']) {
    const result = await tool.execute({ paths }, fakeExec)
    assert.equal(result.changed.length, 0, `paths ${JSON.stringify(paths)} 无变更`)
    assert.ok(result.indexed, '结果仍标记已索引')
  }
})

test('locale 请求：显式合法 locale、非法回退会话语言', async () => {
  const { tool } = await setupTool()
  const explicit = await tool.execute({ paths: 'src/a.ts', locale: 'zh' }, fakeExec)
  assert.equal(explicit.localeRequested, 'zh', '显式合法 locale 生效')
  const bogus = await tool.execute({ paths: 'src/a.ts', locale: 'bogus' }, fakeExec)
  assert.equal(bogus.localeRequested, 'en', '非法 locale 回退会话语言')
  const def = await tool.execute({ paths: 'src/a.ts' }, fakeExec)
  assert.equal(def.localeRequested, 'en', '缺省用会话语言')
})
