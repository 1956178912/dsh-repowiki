/**
 * 真实多语言仓库端到端基准（dev-only）：对传入的真实目录逐个建索引，
 * 报告语言分布、调用图覆盖率与耗时，并对照"清空继承声明"量化
 * this/super 沿链归因带来的 callsUnresolved 下降。
 *
 * 用法：node scripts/bench-real.mjs <dir1> <dir2> ...
 * 不传参数时对当前目录建索引。与 bench.mjs 的合成仓库不同，这里读取的是
 * 本机已有的真实项目，不生成任何占位代码。
 */

import * as nodefs from 'node:fs'
import * as path from 'node:path'
import { makeFakeFs } from '../test/fake-fs.mjs'
import { buildIndex } from '../src/indexer.js'
import { buildCallEdges } from '../src/callgraph.js'
import { analyzeCallGraph } from '../src/call-insights.js'

/** 单次基准的目录上限（防御误传整个文件系统根目录）。 */
const MAX_DIRS = 20

const elapsed = (start) => Number(process.hrtime.bigint() - start) / 1e6

/**
 * 对一个真实目录建索引并对照继承归因。
 * @param {string} dir - 真实项目根目录。
 * @returns {Promise<object>} 统计行。
 */
async function benchmark(dir) {
  const abs = path.resolve(dir)
  if (!nodefs.statSync(abs).isDirectory()) throw new Error(`not a directory: ${abs}`)
  const fs = makeFakeFs(abs)
  const started = process.hrtime.bigint()
  const doc = await buildIndex(fs, abs)
  const ms = elapsed(started)
  const inheritancePairs = doc.files.reduce((n, file) => n + (file.classInheritance ?? []).length, 0)
  // 三组对照使用同一批调用点：完整归因 / 清空继承声明 / 不提供导入绑定。
  // 继承与导入两组各自独立，避免把导入收益误记到继承收益上。
  const withInheritance = buildCallEdges(doc.files, doc.edges, null, null, doc.stack?.externalNpmSpecifiers)
  const stripped = buildCallEdges(doc.files.map(file => ({ ...file, classInheritance: [] })), doc.edges, null, null, doc.stack?.externalNpmSpecifiers)
  const noImports = buildCallEdges(doc.files, [], null, null, doc.stack?.externalNpmSpecifiers)
  // 口径必须与索引一致（含 externalNpmSpecifiers——indexer 用该口径裁决，
  // 裸 buildCallEdges 会让 React.createElement 等外部 npm 引用多出假边）
  if (doc.stats.calls !== withInheritance.calls.length) {
    throw new Error(`index/callgraph drift: ${doc.stats.calls} → ${withInheritance.calls.length}`)
  }
  // 洞察按需计算（与 repowiki-status 同一入口），不影响索引与调用图计数
  const insights = analyzeCallGraph(doc.calls)
  const topHub = insights.hubs[0]
  const biggestCycle = insights.cycles.reduce((max, cycle) => (cycle.size > (max?.size ?? 0) ? cycle : max), null)
  const langs = Object.entries(doc.stats.languages ?? {})
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([lang, count]) => `${lang}:${count}`)
    .join(' ')
  return {
    dir: path.basename(abs),
    files: doc.stats.files,
    symbols: doc.stats.symbols,
    edges: doc.stats.edges,
    calls: doc.stats.calls,
    external: doc.stats.callsExternal ?? 0,
    ambiguous: doc.stats.callsAmbiguous,
    unresolved: doc.stats.callsUnresolved,
    strippedUnresolved: stripped.unresolved,
    strippedCalls: stripped.calls.length,
    noImportCalls: noImports.calls.length,
    noImportAmbiguous: noImports.ambiguous,
    noImportUnresolved: noImports.unresolved,
    inheritancePairs,
    cycleTotal: insights.cycleTotal,
    recursiveTotal: insights.recursiveTotal,
    moduleSites: insights.moduleCallSites,
    topHub: topHub ? `${topHub.symbol}(${topHub.callers})` : '',
    biggestCycle: biggestCycle ? `${biggestCycle.size}x${(biggestCycle.path[0] ?? biggestCycle.members[0])?.symbol ?? ''}` : '',
    langs,
    ms,
  }
}

async function main() {
  const dirs = process.argv.slice(2).slice(0, MAX_DIRS)
  const targets = dirs.length > 0 ? dirs : [process.cwd()]
  const rows = []
  for (const dir of targets) rows.push(await benchmark(dir))
  console.log('| repo | files | symbols | edges | calls | ext | ambig | unresolved | inherit pairs | cold (ms) | top languages |')
  console.log('|---|---|---|---|---|---|---|---|---|---|---|')
  for (const row of rows) {
    console.log(`| ${row.dir} | ${row.files} | ${row.symbols} | ${row.edges} | ${row.calls} | ${row.external} | ${row.ambiguous} | ${row.unresolved} | ${row.inheritancePairs} | ${row.ms.toFixed(0)} | ${row.langs} |`)
  }
  console.log('\n| repo | calls (with inheritance) | calls (without) | unresolved (with) | unresolved (without) |')
  console.log('|---|---|---|---|---|')
  for (const row of rows) {
    console.log(`| ${row.dir} | ${row.calls} | ${row.strippedCalls} | ${row.unresolved} | ${row.strippedUnresolved} |`)
  }
  console.log('\n| repo | call cycles | recursive | module-level sites | top hub (callers) | biggest cycle |')
  console.log('|---|---|---|---|---|---|')
  for (const row of rows) {
    console.log(`| ${row.dir} | ${row.cycleTotal} | ${row.recursiveTotal} | ${row.moduleSites} | ${row.topHub} | ${row.biggestCycle} |`)
  }
  console.log('\n| repo | calls (with import bindings) | calls (without) | ambiguous (with) | ambiguous (without) | unresolved (with) | unresolved (without) |')
  console.log('|---|---|---|---|---|---|---|')
  for (const row of rows) {
    console.log(`| ${row.dir} | ${row.calls} | ${row.noImportCalls} | ${row.ambiguous} | ${row.noImportAmbiguous} | ${row.unresolved} | ${row.noImportUnresolved} |`)
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
