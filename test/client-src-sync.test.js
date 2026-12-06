/**
 * 客户端/服务端共享实现的漂移守卫。
 *
 * 背景：client.js 是浏览器侧独立模块，运行时无法 import src/ 的 ESM 模块
 * （宿主只提供 react 等浏览器模块表），因此 Tarjan 强连通分量、BFS 环路径、
 * 章节锚点、CJK 分词、引用漂移统计这些算法在两侧各存一份。复制本身是
 * 架构约束下的取舍，真正的风险是**单边修改**：修了 src 忘了 client，
 * 面板展示与工具结果就会静默不一致。
 *
 * 守卫方式：用仓库自带的重复检测器测量「src 某模块 ↔ client.js」的共享块
 * 数量与行数。两侧同步修改时数量不变，测试自然通过（零维护）；单边修改会
 * 让共享块消失或缩短，测试失败并指出是哪一对。
 *
 * 维护：若确实消除了重复（抽成共享模块）或有意让两侧分歧，请同步下调/
 * 移除本表的期望值，并在提交信息里说明理由。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { findDuplicates } from '../src/duplicates.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/**
 * 已知共享实现清单（当前实测值）。
 * @type {Array<{src:string, blocks:number, minLines:number}>}
 */
const SHARED_LOGIC = [
  { src: 'src/graph-rank.js', blocks: 1, minLines: 11 },
  { src: 'src/cycles.js', blocks: 2, minLines: 56 },
  { src: 'src/render.js', blocks: 1, minLines: 18 },
  { src: 'src/search.js', blocks: 1, minLines: 15 },
  { src: 'src/citation-drift.js', blocks: 4, minLines: 37 },
]

const clientText = readFileSync(path.join(ROOT, 'client.js'), 'utf8')

for (const entry of SHARED_LOGIC) {
  test(`共享实现未单边漂移：${entry.src} ↔ client.js`, () => {
    const result = findDuplicates(
      [
        { path: entry.src, text: readFileSync(path.join(ROOT, entry.src), 'utf8') },
        { path: 'client.js', text: clientText },
      ],
      // client.js 与 src 大文件都超过默认 400 行上限，必须放开才能检测
      { windowLines: 8, maxFiles: 10, maxLinesPerFile: 20_000 },
    )
    const totalLines = result.groups.reduce((sum, group) => sum + group.lines, 0)
    assert.equal(
      result.total,
      entry.blocks,
      `${entry.src} 与 client.js 的共享块数量由 ${entry.blocks} 变为 ${result.total}：`
      + '若只改了其中一侧，请同步另一侧；若已消除重复或有意分歧，请更新本测试的期望值。',
    )
    assert.ok(
      totalLines >= entry.minLines,
      `${entry.src} 与 client.js 的共享实现缩短（${totalLines} < ${entry.minLines} 行）：`
      + '疑似单边修改，请同步两侧。',
    )
  })
}

test('守卫自检：单边改动共享实现后共享块缩短（证明守卫有效）', () => {
  const srcText = readFileSync(path.join(ROOT, 'src/search.js'), 'utf8')
  const options = { windowLines: 8, maxFiles: 10, maxLinesPerFile: 20_000 }
  const before = findDuplicates(
    [{ path: 'src/search.js', text: srcText }, { path: 'client.js', text: clientText }],
    options,
  )
  // 模拟"只改了客户端"：把共享块里的一行改掉
  const mutated = clientText.replace(
    /out\.push\(piece\)\n(\s*)continue/,
    "out.push(piece.toUpperCase())\n$1continue",
  )
  assert.notEqual(mutated, clientText, '变异点必须命中，否则自检无意义')
  const after = findDuplicates(
    [{ path: 'src/search.js', text: srcText }, { path: 'client.js', text: mutated }],
    options,
  )
  const linesOf = result => result.groups.reduce((sum, group) => sum + group.lines, 0)
  assert.ok(linesOf(before) > linesOf(after), '单边修改后共享实现必须缩短，守卫才会失败')
})
