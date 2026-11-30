/**
 * 卡片工具：输出参数族（references/imports/dependents/usages/callGraph/wikiReferences）。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import * as nodefs from 'node:fs'
import * as path from 'node:path'
import * as os from 'node:os'
import { makeFakeFs } from './fake-fs.mjs'
import { repowikiCardsTool } from '../src/tool-cards.js'
import { repowikiIndexTool } from '../src/tool-index.js'

// 固定环境语言，避免测试机 LANG 不同导致 locale fallback 分支漂移
process.env.LANG = 'en'

/** 最小 ctx。 */
function makeCtx(dir) {
  return { fs: makeFakeFs(dir), workingDirectory: { get: () => dir } }
}

/** 最小 exec。 */
const fakeExec = { signal: new AbortController().signal, agent: { id: 'owner' } }

/** 建最小双文件项目并索引。 */
async function setupTool() {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-cards-'))
  nodefs.mkdirSync(path.join(dir, 'src'), { recursive: true })
  nodefs.writeFileSync(path.join(dir, 'src/core.ts'), 'export function foo() {}\n')
  nodefs.writeFileSync(path.join(dir, 'src/app.ts'),
    "import { foo } from './core';\nexport function run() { foo(); }\n")
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  return { dir, tool: repowikiCardsTool(ctx) }
}

test('repowiki-cards：references/imports/dependents/usages/callGraph 同时开启', async () => {
  const { tool } = await setupTool()
  const out = await tool.execute({
    target: 'symbols', query: 'foo',
    references: true, imports: true, dependents: true, usages: true, callGraph: true,
  }, fakeExec)
  assert.equal(out.indexed, true)
  assert.equal(out.total, 1)
  assert.ok(out.references?.some(ref => ref.symbol === 'foo'
    && ref.referencedBy.some(site => site.path === 'src/app.ts')), '导入级引用给出 app.ts')
  assert.ok(out.dependents?.some(dep => dep.path === 'src/app.ts'), '依赖方给出 app.ts')
  assert.ok(Array.isArray(out.imports), 'imports 结构存在')
  const usage = out.symbolUsages?.find(entry => entry.symbol === 'foo')
  assert.ok(usage, '使用点扫描落到 foo')
  assert.ok(usage.usages.some(site => site.path === 'src/app.ts' && site.line === 2), 'app.ts 第 2 行的 foo 调用被记录')
  const entry = out.callGraph?.find(item => item.symbol === 'foo')
  assert.ok(entry, '函数级调用图含 foo')
  assert.ok(entry.calledBy.some(site => site.symbol === 'run' && site.path === 'src/app.ts'), 'foo 被 run 调用')
  const text = tool.output.render({}, out)[0].text
  assert.match(text, /Call graph:/)
  assert.match(text, /Usages:/)
})

test('repowiki-cards：wikiReferences 无清单时降级提示', async () => {
  const { tool } = await setupTool()
  const out = await tool.execute({ target: 'symbols', query: 'foo', wikiReferences: true }, fakeExec)
  assert.deepEqual(out.wikiReferences, [])
  assert.match(out.hint, /run repowiki-generate before wikiReferences/, '无清单给出明确降级提示')
})

test('repowiki-cards：wikiReferences 命中页面与章节', async () => {
  const { dir, tool } = await setupTool()
  const wikiDir = path.join(dir, '.dsh-repowiki', 'wiki', 'en')
  nodefs.mkdirSync(wikiDir, { recursive: true })
  nodefs.writeFileSync(path.join(wikiDir, '_index.json'), JSON.stringify({
    pages: [
      {
        slug: 'core', title: 'Core 模块',
        sources: ['src/core.ts'],
        sections: [{ heading: '调用方', sources: ['src/app.ts'] }],
      },
    ],
  }))
  const out = await tool.execute({ target: 'symbols', query: 'foo', wikiReferences: true }, fakeExec)
  // 命中文件只有 core.ts，反查也只反查它；章节级条目属于其他文件时不出现在结果里
  const refs = out.wikiReferences
  assert.equal(refs.length, 1, '只反查命中的 core.ts')
  assert.equal(refs[0].slug, 'core')
  assert.equal(refs[0].title, 'Core 模块')
  assert.deepEqual(refs[0].sections, [], '页面级引用不带章节')
  const text = tool.output.render({}, out)[0].text
  assert.match(text, /Wiki citations:/, '渲染文本列出 wiki 引用')
})
