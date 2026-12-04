/**
 * 性能基准（dev-only）：生成合成仓库，测量 buildIndex 耗时与 RSS。
 * 用法：npm run bench -- 2000
 */

import * as nodefs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { makeFakeFs } from '../test/fake-fs.mjs'
import { buildIndex } from '../src/indexer.js'
import { buildCallEdges, extractCalls } from '../src/callgraph.js'
import { extractSymbols } from '../src/symbols.js'

/**
 * 生成合成仓库。
 * @param {number} count - 文件数。
 * @returns {string} 临时目录。
 */
export function makeSyntheticRepo(count) {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-bench-'))
  for (let i = 0; i < count; i++) {
    const sub = `src/mod${i % 20}`
    nodefs.mkdirSync(path.join(dir, sub), { recursive: true })
    const body = [
      `import { fn${(i + 1) % count} } from '../mod${(i + 1) % 20}/f${(i + 1) % count}'`,
      `export function fn${i}(input: number) { return input + ${i} }`,
      `export function use${i}() { return fn${(i + 1) % count}(${i}) }`,
      `export class C${i} {`,
      `  method() { return this.m${i}() }`,
      `  m${i}() { return ${i} }`,
      '}',
      `export const value${i} = ${i}`,
    ].join('\n')
    nodefs.writeFileSync(path.join(dir, sub, `f${i}.ts`), `${body}\n`)
  }
  return dir
}

/**
 * 增量重建基准：cold/warm 两次建索引，校验调用图增量复用无漂移。
 * @param {object} fs - fake fs 句柄。
 * @param {string} dir - 合成仓库根。
 * @param {number} concurrency - 读取并发。
 * @returns {Promise<void>}
 */
async function benchIncrementalIndexing(fs, dir, concurrency) {
  const started = process.hrtime.bigint()
  const doc = await buildIndex(fs, dir, { concurrency })
  const ms = Number(process.hrtime.bigint() - started) / 1e6
  // 增量重建：源码 digest 未变且 parserVersion 一致时复用解析结果，
  // 调用点也随之复用；warm 数字用来验证大规模下的增量路径。
  const warmStart = process.hrtime.bigint()
  const warm = await buildIndex(fs, dir, { concurrency, previous: doc })
  const warmMs = Number(process.hrtime.bigint() - warmStart) / 1e6
  const rss = Math.round(process.memoryUsage().rss / 1024 / 1024)
  console.log(`readConcurrency: ${concurrency}`)
  console.log('| files | symbols | edges | calls | external | unresolved | ambiguous | cold (ms) | warm (ms) | RSS (MiB) |')
  console.log('|---|---|---|---|---|---|---|---|---|---|')
  console.log(`| ${doc.stats.files} | ${doc.stats.symbols} | ${doc.stats.edges} | ${doc.stats.calls} | ${doc.stats.callsExternal ?? 0} | ${doc.stats.callsUnresolved} | ${doc.stats.callsAmbiguous} | ${ms.toFixed(0)} | ${warmMs.toFixed(0)} | ${rss} |`)
  if (warm.stats.calls !== doc.stats.calls) {
    throw new Error(`incremental call graph drift: ${doc.stats.calls} → ${warm.stats.calls}`)
  }
}

/**
 * 继承链归因基准：N 个子类各自调用父类方法 speak()（本类无定义），
 * 只在携带 classInheritance 时才能沿链归因到唯一父类定义。
 * @returns {void}
 */
function benchInheritanceAttribution() {
  const subclasses = 200
  const inheritanceFiles = [
    {
      path: 'src/base.ts',
      symbols: [
        { name: 'Base', kind: 'class', line: 1, endLine: 3, exported: true },
        { name: 'speak', kind: 'method', line: 2, endLine: 2, exported: true, parent: 'Base' },
        // 第二个同名方法制造歧义：没有继承链时无法判断 this.speak() 指向谁
        { name: 'Other', kind: 'class', line: 5, endLine: 7, exported: true },
        { name: 'speak', kind: 'method', line: 6, endLine: 6, exported: true, parent: 'Other' },
      ],
      callSites: [],
    },
    ...Array.from({ length: subclasses }, (_, i) => ({
      path: `src/c${i}.ts`,
      symbols: [
        { name: `C${i}`, kind: 'class', line: 1, endLine: 3, exported: true },
        { name: 'own', kind: 'method', line: 2, endLine: 2, exported: true, parent: `C${i}` },
      ],
      callSites: [{ name: 'speak', line: 2, owner: 'own', ownerParent: `C${i}`, receiver: 'this' }],
      classInheritance: [{ name: `C${i}`, base: 'Base' }],
    })),
  ]
  const inherited = buildCallEdges(inheritanceFiles)
  const noInheritance = buildCallEdges(inheritanceFiles.map(file => ({ ...file, classInheritance: [] })))
  console.log(`\ninheritance chain (${subclasses} subclasses calling inherited method):`)
  console.log('| mode | calls | unresolved | ambiguous |')
  console.log('|---|---|---|---|')
  console.log(`| with classInheritance | ${inherited.calls.length} | ${inherited.unresolved} | ${inherited.ambiguous} |`)
  console.log(`| without | ${noInheritance.calls.length} | ${noInheritance.unresolved} | ${noInheritance.ambiguous} |`)
  if (inherited.calls.length !== subclasses) {
    throw new Error(`inheritance attribution failed: ${inherited.calls.length}/${subclasses}`)
  }
}

/**
 * 导入绑定归因基准：本地别名 local() 调用被导入的 shared()，仓库里另有
 * 同名定义制造歧义；只有携带显式 import 证据时才能全部归因。
 * @returns {void}
 */
function benchImportBindingAttribution() {
  const aliasedCalls = 200
  const importFiles = [
    {
      path: 'src/impl.ts',
      symbols: [{ name: 'shared', kind: 'function', line: 1, endLine: 2, exported: true }],
      callSites: [],
    },
    {
      path: 'src/decoy.ts',
      symbols: [{ name: 'shared', kind: 'function', line: 1, endLine: 2, exported: true }],
      callSites: [],
    },
    {
      path: 'src/use.ts',
      symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 220, exported: true }],
      callSites: Array.from({ length: aliasedCalls }, (_, i) => ({ name: 'local', line: i + 2, owner: 'run' })),
    },
  ]
  const importEdges = [{
    from: 'src/use.ts',
    to: 'src/impl.ts',
    kind: 'import',
    symbols: ['shared'],
    aliases: [{ from: 'shared', to: 'local' }],
  }]
  const withImports = buildCallEdges(importFiles, importEdges)
  const noImports = buildCallEdges(importFiles)
  console.log(`\nimport-binding attribution (${aliasedCalls} aliased calls):`)
  console.log('| mode | calls | unresolved | ambiguous |')
  console.log('|---|---|---|---|')
  console.log(`| with import bindings | ${withImports.calls.length} | ${withImports.unresolved} | ${withImports.ambiguous} |`)
  console.log(`| without | ${noImports.calls.length} | ${noImports.unresolved} | ${noImports.ambiguous} |`)
  if (withImports.calls.length !== aliasedCalls) {
    throw new Error(`import attribution failed: ${withImports.calls.length}/${aliasedCalls}`)
  }
}

/**
 * Python 外部调用分流基准：内置函数、标准库 receiver 与内置方法都不应留在 unresolved。
 * @returns {void}
 */
function benchPythonExternalSplit() {
  const pyCalls = 200
  const pyFiles = [{
    path: 'src/task.py',
    lang: 'python',
    symbols: [{ name: 'run', kind: 'function', line: 1, endLine: pyCalls + 2 }],
    callSites: Array.from({ length: pyCalls }, (_, i) => {
      const variants = [
        { name: 'len' },
        { name: 'append', receiver: 'items' },
        { name: 'dumps', receiver: 'json' },
        { name: 'write_text', receiver: 'target' },
        { name: 'Path' },
      ]
      return { ...variants[i % variants.length], line: i + 2, owner: 'run' }
    }),
  }]
  const python = buildCallEdges(pyFiles)
  console.log(`\npython external split (${pyCalls} builtin/module/method/type calls):`)
  console.log('| external | unresolved | ambiguous |')
  console.log('|---|---|---|')
  console.log(`| ${python.external} | ${python.unresolved} | ${python.ambiguous} |`)
  if (python.external !== pyCalls || python.unresolved !== 0) {
    throw new Error(`python external split failed: ${python.external}/${pyCalls}, unresolved ${python.unresolved}`)
  }
}

/**
 * Barrel 再导出归因基准：别名调用经唯一 barrel 来源归因，两个同名定义制造歧义。
 * @returns {void}
 */
function benchBarrelAttribution() {
  const barrelCalls = 200
  const shared = path => ({ name: 'shared', kind: 'function', line: 1, endLine: 2, exported: true, path })
  const barrelFiles = [
    { path: 'src/impl.ts', symbols: [shared('impl')], callSites: [] },
    { path: 'src/decoy.ts', symbols: [shared('decoy')], callSites: [] },
    { path: 'src/barrel.ts', symbols: [], callSites: [] },
    {
      path: 'src/use.ts',
      symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 220, exported: true }],
      callSites: Array.from({ length: barrelCalls }, (_, i) => ({ name: 'local', line: i + 2, owner: 'run' })),
    },
  ]
  const barrelEdges = [
    { from: 'src/barrel.ts', to: 'src/impl.ts', kind: 'export-from', symbols: ['shared'] },
    { from: 'src/use.ts', to: 'src/barrel.ts', kind: 'import', symbols: ['shared'], aliases: [{ from: 'shared', to: 'local' }] },
  ]
  const withBarrel = buildCallEdges(barrelFiles, barrelEdges)
  const noBarrel = buildCallEdges(barrelFiles)
  console.log(`\nbarrel attribution (${barrelCalls} aliased calls through a re-export):`)
  console.log('| mode | calls | unresolved | ambiguous |')
  console.log('|---|---|---|---|')
  console.log(`| with barrel resolution | ${withBarrel.calls.length} | ${withBarrel.unresolved} | ${withBarrel.ambiguous} |`)
  console.log(`| without | ${noBarrel.calls.length} | ${noBarrel.unresolved} | ${noBarrel.ambiguous} |`)
  if (withBarrel.calls.length !== barrelCalls) {
    throw new Error(`barrel attribution failed: ${withBarrel.calls.length}/${barrelCalls}`)
  }
}

/**
 * receiver 来源证明基准：外部生产者绑定的对象，其方法调用既不该建边，
 * 也不该留 unresolved。仓库里同时存在同名自由函数 parse_pattern，未证明
 * 来源时会被错误认领（对照行）。对照名刻意选**非**内置方法名：v71 起无
 * 类型证据 receiver 的内置实例方法已被 external 快捷判定拦截，不再产生
 * 假认领，只有普通名字才保留这条对照信号。
 * @returns {void}
 */
function benchReceiverProvenance() {
  const originCalls = 200
  const originSites = Array.from({ length: originCalls }, (_, i) =>
    ({ name: 'parse_pattern', line: i + 3, owner: 'run', ownerParent: '', receiver: 'TOKEN' }))
  const originFiles = [
    {
      path: 'src/regex.py',
      lang: 'python',
      symbols: [{ name: 'run', kind: 'function', line: 3, endLine: originCalls + 3 }],
      receiverOrigins: [{ name: 'TOKEN', producer: 're.compile', line: 1, owner: '' }],
      callSites: originSites,
    },
    { path: 'src/utils.py', lang: 'python', symbols: [{ name: 'parse_pattern', kind: 'function', line: 1, endLine: 2 }] },
  ]
  const withOrigins = buildCallEdges(originFiles)
  const noOrigins = buildCallEdges([{ ...originFiles[0], receiverOrigins: [] }, originFiles[1]])
  console.log(`\nreceiver provenance (${originCalls} method calls on an externally-bound receiver):`)
  console.log('| mode | calls | external | unresolved |')
  console.log('|---|---|---|---|')
  console.log(`| with receiver origins | ${withOrigins.calls.length} | ${withOrigins.external} | ${withOrigins.unresolved} |`)
  console.log(`| without | ${noOrigins.calls.length} | ${noOrigins.external} | ${noOrigins.unresolved} |`)
  if (withOrigins.calls.length !== 0 || withOrigins.external !== originCalls || noOrigins.calls.length !== originCalls) {
    throw new Error(`receiver provenance failed: calls ${withOrigins.calls.length}, external ${withOrigins.external}, baseline calls ${noOrigins.calls.length}`)
  }
}

/**
 * 多绑定合取 + 闭包捕获基准：外层函数里同一名字被两个外部来源反复绑定，
 * 内层闭包调用其方法；仓库另有一个同名自由函数 parse_match 制造误认领
 * 对照（对照名刻意选**非**内置方法名：v71 起无类型证据 receiver 的内置
 * 实例方法已被 external 快捷判定拦截，不再产生假认领）。
 * @returns {void}
 */
function benchClosureCapture() {
  const closureCalls = 200
  const closureCode = [
    'PATTERN_A = re.compile("a")',
    'PATTERN_B = re.compile("b")',
    'def scan(manifest, picks):',
    '    for match in PATTERN_A.finditer(manifest):',
    '        picks.append(match)',
    '    for match in PATTERN_B.finditer(manifest):',
    '        picks.append(match)',
    '    def inner(i):',
    ...Array.from({ length: closureCalls }, (_, i) => `        match.parse_match(${i})`),
    '    return inner(0)',
  ].join('\n')
  const closureSymbols = extractSymbols(closureCode, 'python')
  const closureExtract = extractCalls(closureCode, closureSymbols, 'python')
  const closureFile = {
    path: 'src/scan.py',
    lang: 'python',
    symbols: closureSymbols,
    callSites: closureExtract.sites,
    receiverOrigins: closureExtract.receiverOrigins,
  }
  const decoy = {
    path: 'src/utils.py',
    lang: 'python',
    symbols: [{ name: 'parse_match', kind: 'function', line: 1, endLine: 2 }],
  }
  const withClosure = buildCallEdges([closureFile, decoy])
  const withoutClosure = buildCallEdges([{ ...closureFile, receiverOrigins: [] }, decoy])
  console.log(`\nclosure capture (${closureCalls} method calls on a receiver bound in the outer function twice):`)
  console.log('| mode | calls | external | unresolved |')
  console.log('|---|---|---|---|')
  console.log(`| with multi-binding + closure | ${withClosure.calls.length} | ${withClosure.external} | ${withClosure.unresolved} |`)
  console.log(`| without | ${withoutClosure.calls.length} | ${withoutClosure.external} | ${withoutClosure.unresolved} |`)
  if (withClosure.calls.length !== 1 || withClosure.unresolved !== 0
    || withClosure.external < closureCalls || withoutClosure.calls.length < closureCalls) {
    throw new Error(`closure capture failed: calls ${withClosure.calls.length}, external ${withClosure.external}, baseline calls ${withoutClosure.calls.length}`)
  }
}

/**
 * 直接入口（参数化，便于测试复用；argv 缺省值与 CLI 一致）。
 * @param {number} [count] - 合成文件数（默认读 argv[2]，再缺省 1000）。
 * @param {number} [readConcurrency] - 读取并发（默认读 argv[3]，再缺省 8）。
 * @returns {Promise<void>}
 */
export async function main(count, readConcurrency) {
  const fileCount = count ?? Math.max(1, Number(process.argv[2] ?? 1000) || 1000)
  const concurrency = readConcurrency ?? Math.max(1, Number(process.argv[3] ?? 8) || 8)
  const dir = makeSyntheticRepo(fileCount)
  try {
    const fs = makeFakeFs(dir)
    await benchIncrementalIndexing(fs, dir, concurrency)
    benchInheritanceAttribution()
    benchImportBindingAttribution()
    benchPythonExternalSplit()
    benchBarrelAttribution()
    benchReceiverProvenance()
    benchClosureCapture()
  } finally {
    nodefs.rmSync(dir, { recursive: true, force: true })
  }
}

// 直接执行时才跑主流程；被 verify-bench.mjs 复用时只取 makeSyntheticRepo
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err)
    process.exit(1)
  })
}
