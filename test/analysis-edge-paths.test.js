/**
 * 分析层与基础设施的边缘路径契约：各导出函数的错误降级、守卫与
 * 排序/匹配兜底分支——impact 路径匹配的 basename 兜底与歧义、knowledge
 * 的目录列举/页面读取降级、memory 列举降级、git 引用未命中、duplicates
 * 的文件上限跳过、sfc 单行 script 块、deps 的 GDScript 三引号字符串。
 *
 * 这些分支位于 catch 或循环兜底中，既有测试的正常夹具从未触发。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import * as nodefs from 'node:fs'
import * as path from 'node:path'
import * as os from 'node:os'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { makeFakeFs } from './fake-fs.mjs'
import { matchChangedPaths, resolveSymbolChanges } from '../src/impact.js'
import { listWikiPages, readWikiDocuments, readExistingCards } from '../src/knowledge.js'
import { listMemory } from '../src/memory.js'
import { readGitInfo } from '../src/git.js'
import { findDuplicates } from '../src/duplicates.js'
import { scriptBlockText, astroBlockText } from '../src/sfc.js'
import { extractImports } from '../src/deps.js'

/** 简单索引：files 路径列表。 */
const indexFiles = paths => ({ files: paths.map(p => ({ path: p })) })

/** 创建临时项目并写入 fixture 文件。 */
function makeProject(files) {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-edges-'))
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel)
    nodefs.mkdirSync(path.dirname(abs), { recursive: true })
    nodefs.writeFileSync(abs, content)
  }
  return dir
}

/** 包装 fake-fs：指定目录的 listDir 抛错（模拟列举失败）。 */
function throwingListFs(dir, failDir) {
  const base = makeFakeFs(dir)
  return {
    ...base,
    async listDir(target) {
      if (target.displayPath === path.join(dir, failDir)) throw new Error('list boom')
      return base.listDir(target)
    },
  }
}

/** 包装 fake-fs：指定文件名的 readText 抛错（模拟读取失败）。 */
function throwingReadFs(dir, failName) {
  const base = makeFakeFs(dir)
  return {
    ...base,
    async readText(target) {
      if (path.basename(target.displayPath) === failName) throw new Error('read boom')
      return base.readText(target)
    },
  }
}

test('impact：根外绝对路径按 basename 兜底，空输入与歧义分别归类', () => {
  const index = indexFiles(['src/lib/b.ts', 'src/x.ts'])
  // 绝对路径不在根下：去前导斜杠后走 basename 匹配（suffix 不命中）
  const outside = matchChangedPaths(index, ['/other/b.ts'], '/repo')
  assert.deepEqual(outside.matched, ['src/lib/b.ts'])
  // 空输入归一为空串 → 未命中列表保留原样
  const blank = matchChangedPaths(index, ['  '])
  assert.deepEqual(blank.unmatched, ['  '])
})

test('impact：basename 多候选归为歧义（路径后缀均不命中）', () => {
  const index = indexFiles(['src/lib/b.ts', 'other/lib/b.ts'])
  const amb = matchChangedPaths(index, ['z/b.ts'])
  assert.deepEqual(amb.ambiguous, [
    { query: 'z/b.ts', candidates: ['other/lib/b.ts', 'src/lib/b.ts'] },
  ])
  assert.deepEqual(amb.matched, [])
})

test('impact：符号输入的 # 限定符后无名字时归为未匹配', () => {
  const index = {
    files: [{ path: 'src/a.ts', symbols: [{ name: 'a1', kind: 'function', line: 1, exported: true }] }],
  }
  const result = resolveSymbolChanges(index, ['src/a.ts'], ['src/a.ts#'])
  assert.deepEqual(result.unmatched, ['src/a.ts#'])
})

test('knowledge：维基页装载、不可读页降级与目录列举失败安静跳过', async () => {
  const dir = makeProject({
    '.dsh-repowiki/wiki/zh/p1.md': '---\n{"title":"一"}\n---\n正文一\n',
    '.dsh-repowiki/wiki/zh/p2.md': '---\n{"title":"二"}\n---\n正文二\n',
  })
  const docs = await readWikiDocuments(makeFakeFs(dir), dir, 'zh')
  assert.deepEqual(docs.map(d => d.title), ['一', '二'])
  assert.ok(docs[0].body.includes('正文一'))

  // 单页不可读：仍以文件名参与列表（不阻断检索）
  const unreadable = await listWikiPages(throwingReadFs(dir, 'p1.md'), dir, 'zh')
  const bySlug = new Map(unreadable.map(p => [p.slug, p]))
  assert.ok(bySlug.has('p1'), '不可读页仍登记')
  assert.equal(bySlug.get('p1').title, 'p1', '标题退化为文件名')

  // locale 目录列举失败：空列表不抛错
  const failed = await listWikiPages(throwingListFs(dir, '.dsh-repowiki/wiki/zh'), dir, 'zh')
  assert.deepEqual(failed, [])
})

test('knowledge：卡片目录列举失败返回空表，单卡不可读跳过不阻断', async () => {
  const dir = makeProject({
    '.dsh-repowiki/knowledge/zh/good.md': '---\n{"schemaVersion":1,"path":"src/a.ts"}\n---\n正文\n',
    '.dsh-repowiki/knowledge/zh/bad.md': '---\n{"schemaVersion":1,"path":"src/b.ts"}\n---\n正文\n',
  })
  // 目录列举失败 → 空 Map
  const empty = await readExistingCards(throwingListFs(dir, '.dsh-repowiki/knowledge/zh'), dir, 'zh')
  assert.deepEqual([...empty.entries()], [])
  // 单卡不可读：其余卡仍登记
  const cards = await readExistingCards(throwingReadFs(dir, 'bad.md'), dir, 'zh')
  assert.ok(cards.has('src/a.ts'), '可读卡仍登记')
  assert.ok(!cards.has('src/b.ts'), '不可读卡跳过')
})

test('memory：记忆目录列举失败时安静降级为空列表', async () => {
  const dir = makeProject({
    '.dsh-repowiki/memory/zh/note.md': '---\n{"title":"笔记","status":"open"}\n---\n正文\n',
  })
  const failed = await listMemory(throwingListFs(dir, '.dsh-repowiki/memory/zh'), dir, 'zh')
  assert.deepEqual(failed, [])
})

test('git：引用未命中（HEAD 指向不存在的分支）安静降级为 null', async () => {
  const SHA = 'a'.repeat(40)
  const dir = makeProject({
    '.git/HEAD': 'ref: refs/heads/main\n',
    // packed-refs 只有 other 分支：main 引用解析失败
    '.git/packed-refs': `${SHA} refs/heads/other\n`,
  })
  assert.equal(await readGitInfo(makeFakeFs(dir), dir), null)
})

test('duplicates：超过 maxFiles 的源文件跳过并计数', () => {
  const sources = [
    { path: 'a.js', text: 'dup\n'.repeat(20) },
    { path: 'b.js', text: 'dup\n'.repeat(20) },
  ]
  const out = findDuplicates(sources, { maxFiles: 1 })
  assert.equal(out.filesScanned, 1, '首个源文件仍扫描')
  assert.equal(out.filesSkipped, 1, '第二个源文件按上限跳过')
})

test('sfc：单行 <script> 块按行号对齐抽取', () => {
  const code = '<template><div/></template>\n<script>console.log(1)</script>\n<style/>\n'
  const out = scriptBlockText(code)
  const lines = out.split('\n')
  assert.equal(lines[1], 'console.log(1)', '第二行的单行 script 内容就位')
  assert.equal(lines[0], '', '块外行为空行')
})

test('sfc：Astro 单行 script（frontmatter 之后）按行号对齐抽取', () => {
  const code = [
    '---',
    'const x = 1',
    '---',
    '<script>console.log(2)</script>',
    '<div/>',
  ].join('\n')
  const out = astroBlockText(code)
  const lines = out.split('\n')
  assert.equal(lines[1], 'const x = 1', 'frontmatter 区域按脚本处理')
  assert.equal(lines[3], 'console.log(2)', 'frontmatter 后的单行 script 按行对齐')
  assert.equal(lines[4], '', '块外行为空行')
})

test('deps：GDScript 三引号字符串里的 # 不按注释截断', () => {
  const code = [
    'var s = """含 # 的三引号串"""',
    'const x = preload("res://real.gd")',
    '# preload("res://commented.gd") 是注释',
  ].join('\n')
  const imports = extractImports(code, 'gdscript')
  assert.deepEqual(imports.map(i => i.specifier), ['res://real.gd'])
})

test('scripts：bench / verify-bench 的直接执行入口（子进程）跑通', () => {
  const scripts = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts')
  const bench = spawnSync(process.execPath, [path.join(scripts, 'bench.mjs')], { encoding: 'utf8' })
  assert.equal(bench.status, 0, 'bench.mjs 直接执行成功退出')
  assert.match(bench.stdout, /(?:cold|files)/, 'bench 输出对照表')
  // 预算经环境变量放宽：本用例验证"直接执行入口 + PASS 输出"的通路，
  // 不断言机器速度。绝对墙钟断言在并行测试套件里必然随负载抖动
  // （单跑 200 文件 cold 64ms / warm 20ms，全量并发时会超 120/60ms）。
  // 真实性能门禁由 npm run verify:bench 独立执行。
  const verify = spawnSync(process.execPath, [path.join(scripts, 'verify-bench.mjs'), '200', '4'], {
    encoding: 'utf8',
    env: {
      ...process.env,
      VERIFY_BENCH_COLD_MS: '600000',
      VERIFY_BENCH_WARM_MS: '600000',
      VERIFY_BENCH_RSS_MIB: '600000',
    },
  })
  assert.equal(verify.status, 0, 'verify-bench.mjs 直接执行成功退出')
  assert.match(verify.stdout, /Result: PASS/, 'verify-bench 输出 PASS')
})
