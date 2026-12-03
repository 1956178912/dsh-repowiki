/**
 * repowiki-cards 的参数钳制与 facet 深度边缘（覆盖率批次）：
 * resolveCardsArgs 的 target/limit/offset/depth 归一化与
 * imports/dependents facet 的 depth>1 传递展开。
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

/** 三级传递依赖链 + 两个独立符号（供分页）：a → b → c，d、e 独立。 */
async function setupTool() {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-cards-args-'))
  nodefs.mkdirSync(path.join(dir, 'src'), { recursive: true })
  nodefs.writeFileSync(path.join(dir, 'src/a.ts'),
    "import { b } from './b';\nexport function fa() { b() }\n")
  nodefs.writeFileSync(path.join(dir, 'src/b.ts'),
    "import { c } from './c';\nexport function b() { c() }\n")
  nodefs.writeFileSync(path.join(dir, 'src/c.ts'), 'export function c() { return 1 }\n')
  nodefs.writeFileSync(path.join(dir, 'src/d.ts'), 'export function d() { return 2 }\n')
  nodefs.writeFileSync(path.join(dir, 'src/e.ts'), 'export function e() { return 3 }\n')
  const ctx = makeCtx(dir)
  await repowikiIndexTool(ctx).execute({}, fakeExec)
  return { tool: repowikiCardsTool(ctx) }
}

test('参数钳制：非法 target 回退 symbols', async () => {
  const { tool } = await setupTool()
  const out = await tool.execute({ target: 'bogus', query: 'fa' }, fakeExec)
  assert.equal(out.target, 'symbols', '非法 target 归一化为 symbols')
  assert.ok(out.total >= 1, '符号检索正常工作')
})

test('参数钳制：limit 非整数向下取整、负数抬到 1', async () => {
  const { tool } = await setupTool()
  const all = await tool.execute({ query: '' }, fakeExec)
  assert.ok(all.total >= 5, '前置：至少 5 个符号供分页')
  const floored = await tool.execute({ query: '', limit: 2.7 }, fakeExec)
  assert.equal(floored.matches.reduce((n, f) => n + f.symbols.length, 0), 2, 'limit 2.7 → 2')
  const negative = await tool.execute({ query: '', limit: -3 }, fakeExec)
  assert.equal(negative.matches.reduce((n, f) => n + f.symbols.length, 0), 1, 'limit -3 → 1')
})

test('参数钳制：offset 非整数取整、负数与非数字归零', async () => {
  const { tool } = await setupTool()
  const zeroth = await tool.execute({ query: '', limit: 10 }, fakeExec)
  const first = await tool.execute({ query: '', limit: 10, offset: 1 }, fakeExec)
  const floored = await tool.execute({ query: '', limit: 10, offset: 1.7 }, fakeExec)
  assert.deepEqual(floored.matches, first.matches, 'offset 1.7 → 1，与 offset 1 同结果')
  const negative = await tool.execute({ query: '', limit: 10, offset: -9 }, fakeExec)
  assert.deepEqual(negative.matches, zeroth.matches, 'offset -9 → 0')
  const nonNumber = await tool.execute({ query: '', limit: 10, offset: 'x' }, fakeExec)
  assert.deepEqual(nonNumber.matches, zeroth.matches, 'offset 非数字 → 0')
})

test('facet 深度：dependents depth 钳制控制传递展开', async () => {
  const { tool } = await setupTool()
  // 命中 c.ts：直接依赖方是 b.ts，传递依赖方是 a.ts
  const direct = await tool.execute({ query: 'c', dependents: true, depth: 0 }, fakeExec)
  const directPaths = direct.dependents.map((e) => e.path)
  assert.ok(directPaths.includes('src/b.ts'), 'depth 0 钳到 1：含直接依赖方 b.ts')
  assert.ok(!directPaths.includes('src/a.ts'), 'depth 1：不含传递依赖方 a.ts')
  const floored = await tool.execute({ query: 'c', dependents: true, depth: 1.7 }, fakeExec)
  assert.deepEqual(floored.dependents.map((e) => e.path).sort(), ['src/b.ts'], 'depth 1.7 取整到 1')
  const deep = await tool.execute({ query: 'c', dependents: true, depth: 99 }, fakeExec)
  const deepPaths = deep.dependents.map((e) => e.path)
  assert.ok(deepPaths.includes('src/a.ts'), 'depth 99 钳到上限：含传递依赖方 a.ts')
})

test('facet 深度：imports depth 展开传递出边', async () => {
  const { tool } = await setupTool()
  const direct = await tool.execute({ query: 'fa', imports: true, depth: 1 }, fakeExec)
  const directPaths = direct.imports.map((e) => e.path)
  assert.ok(directPaths.includes('src/b.ts'), 'depth 1：只含直接出边 b.ts')
  assert.ok(!directPaths.includes('src/c.ts'), 'depth 1：不含传递出边 c.ts')
  const deep = await tool.execute({ query: 'fa', imports: true, depth: 2.7 }, fakeExec)
  const deepPaths = deep.imports.map((e) => e.path)
  assert.ok(deepPaths.includes('src/c.ts'), 'depth 2.7 取整到 2：含传递出边 c.ts')
})

test('facet 深度：传递条目携带 depth 与符号信息', async () => {
  const { tool } = await setupTool()
  const deep = await tool.execute({ query: 'c', dependents: true, depth: 99 }, fakeExec)
  const a = deep.dependents.find((e) => e.path === 'src/a.ts')
  assert.ok(a, '传递依赖方 a.ts 存在')
  assert.ok(a.depth >= 2, '传递条目 depth ≥ 2')
  assert.ok(Array.isArray(a.symbols), '条目带 symbols 数组（可能为空）')
})
