/**
 * 未解析调用点诊断（dev-only）：对给定真实仓库建索引，收集
 * `callsUnresolved` 的明细并按名称/接收者/语言聚合，用于判断下一处
 * 系统性缺口，而不是靠猜。
 *
 * 用法：node scripts/diagnose-calls.mjs <dir1> <dir2> ...
 */

import * as nodefs from 'node:fs'
import * as path from 'node:path'
import { makeFakeFs } from '../test/fake-fs.mjs'
import { buildIndex } from '../src/indexer.js'
import { buildCallEdges } from '../src/callgraph.js'

const TOP = 30

/**
 * 对一个目录聚合未解析调用点。
 * @param {string} dir - 项目根目录。
 * @returns {Promise<object>} 聚合结果。
 */
async function diagnose(dir) {
  const abs = path.resolve(dir)
  const doc = await buildIndex(makeFakeFs(abs), abs)
  /** @type {Array<{path:string,line:number,name:string,receiver:string,lang:string}>} */
  const diagnostics = []
  /** @type {Array<{path:string,line:number,name:string,receiver:string,lang:string}>} */
  const ambiguousSites = []
  const { unresolved, ambiguous, external, calls } = buildCallEdges(doc.files, doc.edges, diagnostics, ambiguousSites, doc.stack?.externalNpmSpecifiers)
  if (doc.stats.callsUnresolved !== unresolved) throw new Error(`unresolved drift: ${doc.stats.callsUnresolved} → ${unresolved}`)
  if (doc.stats.callsAmbiguous !== ambiguous) throw new Error(`ambiguous drift: ${doc.stats.callsAmbiguous} → ${ambiguous}`)
  const tally = (items) => (key) => {
    const map = new Map()
    for (const item of items) map.set(item[key], (map.get(item[key]) ?? 0) + 1)
    return [...map.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, TOP)
  }
  const tallyDiag = tally(diagnostics)
  const tallyAmb = tally(ambiguousSites)
  return {
    dir: path.basename(abs),
    files: doc.stats.files,
    calls: calls.length,
    ambiguous,
    external,
    unresolved,
    byName: tallyDiag('name'),
    byReceiver: tallyDiag('receiver'),
    byLang: tallyDiag('lang'),
    byFile: tallyDiag('path'),
    ambiguousByName: tallyAmb('name'),
    ambiguousByReceiver: tallyAmb('receiver'),
    ambiguousByFile: tallyAmb('path'),
  }
}

const dirs = process.argv.slice(2)
if (dirs.length === 0) {
  console.error('usage: node scripts/diagnose-calls.mjs <dir1> <dir2> ...')
  process.exit(1)
}
for (const dir of dirs) {
  if (!nodefs.statSync(path.resolve(dir)).isDirectory()) throw new Error(`not a directory: ${dir}`)
  const result = await diagnose(dir)
  console.log(`\n## ${result.dir}: ${result.files} files, ${result.calls} calls, ${result.unresolved} unresolved, ${result.ambiguous} ambiguous, ${result.external} external`)
  console.log('by name:', result.byName.map(([k, n]) => `${k}(${n})`).join(', '))
  console.log('by receiver:', result.byReceiver.map(([k, n]) => `${k || '(bare)'}(${n})`).join(', '))
  console.log('by lang:', result.byLang.map(([k, n]) => `${k || '(unknown)'}(${n})`).join(', '))
  console.log('by file:', result.byFile.slice(0, 10).map(([k, n]) => `${k}(${n})`).join(', '))
  if (result.ambiguous > 0) {
    console.log(`ambiguous (${result.ambiguous}) by name:`, result.ambiguousByName.map(([k, n]) => `${k}(${n})`).join(', '))
    console.log('ambiguous by receiver:', result.ambiguousByReceiver.map(([k, n]) => `${k || '(bare)'}(${n})`).join(', '))
    console.log('ambiguous by file:', result.ambiguousByFile.slice(0, 10).map(([k, n]) => `${k}(${n})`).join(', '))
  }
}
