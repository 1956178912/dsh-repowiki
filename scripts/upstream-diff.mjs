#!/usr/bin/env node
/**
 * upstream 破坏性检测（§6）：对比两个 dsh ref 之间与本项目相关的 API 契约差异。
 *
 * 检测维度：
 *   1. 核心包（packages/core/*、packages/llm/* 及 --groups 指定的分组）的
 *      嵌套包增删、版本变化与公共导出（export 名）增删；
 *      函数导出的参数文本变化（结构性近似，不做完整类型解析）。
 *   2. seam 契约文档（docs/capability-seams*、docs/subsystems/*）的变动清单。
 *   3. 约定式提交的 breaking 标记（`!:`）提交清单（scope + 描述）。
 *
 * 用法：
 *   node scripts/upstream-diff.mjs                      # 默认：DSH-BASELINE.md 锁定版本 → upstream-mirror
 *   node scripts/upstream-diff.mjs --from dsh-v0.2.1-rc.5 --to upstream/master
 *   node scripts/upstream-diff.mjs --json               # 机器可读（UPSTREAM-BREAKING.md 生成用）
 *
 * 退出码：0 = 有差异（正常输出报告）；1 = 读取 ref/解析失败；2 = 无差异。
 *
 * @example
 *   node scripts/upstream-diff.mjs --json > /tmp/upstream-diff.json
 */

import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'

/** 检测的包分组（packages/<group>/<pkg>）。 */
const DEFAULT_GROUPS = ['core', 'llm', 'sdk', 'bundle', 'host', 'sandbox', 'subagent', 'skill', 'tools']

/** seam 契约文档路径前缀（相对 dsh 仓库根）。 */
const SEAM_DOC_PREFIXES = ['docs/capability-seams', 'docs/subsystems/']

/** 解析 git 输出（git show <ref>:<path>），失败时返回 null（stderr 静默）。 */
function gitShow(ref, file) {
  try {
    return execFileSync('git', ['show', `${ref}:${file}`], {
      encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
    })
  } catch {
    return null
  }
}

/** 运行 git 命令并按行切分（stderr 静默）。 */
function gitLines(...args) {
  const out = execFileSync('git', args, {
    encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
  })
  return out.split('\n').filter(Boolean)
}

/** 从 DSH-BASELINE.md 读取锁定的 dsh 版本号。 */
function baselineVersion() {
  const text = readFileSync(path.join(import.meta.dirname, '..', 'DSH-BASELINE.md'), 'utf8')
  const m = /dsh 版本号\s*\|\s*`([^`]+)`/.exec(text)
  if (!m) throw new Error('DSH-BASELINE.md 中找不到 dsh 版本号')
  return m[1]
}

/** 枚举 ref 上某分组下的嵌套包目录列表（只取 tree，排除 README 等文件）。 */
function groupPackages(ref, group) {
  return gitLines('ls-tree', '--format=%(objecttype) %(path)', ref, `packages/${group}/`)
    .filter(line => line.startsWith('tree '))
    .map(line => line.slice('tree '.length))
}

/** 解析包入口源码：exports["."].types/source → main → src/index.* 逐候选读取，
 *  构建产物 lib/ 不在 git 中时回退源码。 */
function packageEntrySource(ref, pkgDir, manifest) {
  const dot = (manifest.exports && (manifest.exports['.'] || manifest.exports)) || {}
  const declared =
    (typeof dot === 'object' && (dot.types || dot.source || dot.main)) || manifest.main
  const candidates = [declared, 'src/index.ts', 'src/index.js'].filter(Boolean)
  for (const candidate of candidates) {
    const entryFile = String(candidate).replace(/^\.\//, '')
    const text = gitShow(ref, `${pkgDir}/${entryFile}`)
    if (text) return { source: text, entry: entryFile }
  }
  return { source: null, entry: '' }
}

/** 从包入口枚举公开导出：{ name, kind, params? }。 */
function packageExports(ref, pkgDir) {
  const pkg = gitShow(ref, `${pkgDir}/package.json`)
  if (!pkg) return null
  let manifest
  try { manifest = JSON.parse(pkg) } catch { return null }
  const { source, entry } = packageEntrySource(ref, pkgDir, manifest)
  const exports = new Map()
  if (source) {
    // export (async) function NAME(params)
    for (const m of source.matchAll(/export\s+(?:async\s+)?function\s+(\w+)(\s*\([^)]*\))/g)) {
      exports.set(m[1], { name: m[1], kind: 'function', params: m[2].replace(/\s+/g, ' ') })
    }
    // export class / interface / type / enum / const NAME
    for (const m of source.matchAll(/export\s+(?:abstract\s+)?(class|interface|type|enum|const)\s+(\w+)/g)) {
      if (!exports.has(m[2])) exports.set(m[2], { name: m[2], kind: m[1] })
    }
  }
  return { name: manifest.name, version: manifest.version, entry, exports: [...exports.values()] }
}

/** 枚举 ref 的 seam 文档清单（相对路径）。 */
function seamDocs(ref) {
  return gitLines('ls-tree', '-r', '--name-only', ref, 'docs/').filter(f =>
    SEAM_DOC_PREFIXES.some(p => f.startsWith(p)) && (f.endsWith('.md') || f.endsWith('.zh.md')))
}

/** 分组内包级差异：新增/移除的嵌套包（名字取自包清单，读不到时回退目录名）。 */
function groupPackageMembershipDiffs(from, to, group) {
  const diffs = []
  const fromPkgs = new Set(groupPackages(from, group))
  const toPkgs = new Set(groupPackages(to, group))
  for (const dir of [...toPkgs].filter(d => !fromPkgs.has(d))) {
    const info = packageExports(to, dir)
    diffs.push({ group, dir, change: 'package-added', name: info?.name ?? dir })
  }
  for (const dir of [...fromPkgs].filter(d => !toPkgs.has(d))) {
    const info = packageExports(from, dir)
    diffs.push({ group, dir, change: 'package-removed', name: info?.name ?? dir })
  }
  return diffs
}

/** 分组内存续包的导出级差异：版本变化、导出增删与函数签名（参数文本）变化。 */
function groupPackageExportDiffs(from, to, group) {
  const diffs = []
  const fromPkgs = new Set(groupPackages(from, group))
  const toPkgs = new Set(groupPackages(to, group))
  for (const dir of [...fromPkgs].filter(d => toPkgs.has(d))) {
    const a = packageExports(from, dir)
    const b = packageExports(to, dir)
    if (!a || !b) continue
    if (a.version !== b.version) {
      diffs.push({ group, dir, change: 'version', name: a.name, from: a.version, to: b.version })
    }
    const aNames = new Map(a.exports.map(e => [e.name, e]))
    const bNames = new Map(b.exports.map(e => [e.name, e]))
    for (const e of b.exports) if (!aNames.has(e.name)) {
      diffs.push({ group, dir, change: 'export-added', name: a.name, export: e.name, kind: e.kind })
    }
    for (const e of a.exports) if (!bNames.has(e.name)) {
      diffs.push({ group, dir, change: 'export-removed', name: a.name, export: e.name, kind: e.kind })
    }
    for (const e of b.exports) {
      const f = aNames.get(e.name)
      if (f && f.kind === 'function' && e.kind === 'function' && f.params !== e.params) {
        diffs.push({ group, dir, change: 'signature', name: a.name, export: e.name, from: f.params, to: e.params })
      }
    }
  }
  return diffs
}

/** seam 契约文档差异：新增/移除/内容变化（变化给出行数对比）。 */
function seamDocDiffs(from, to) {
  const fromDocs = new Set(seamDocs(from))
  const toDocs = new Set(seamDocs(to))
  const docDiffs = []
  for (const f of [...toDocs].filter(f => !fromDocs.has(f))) docDiffs.push({ file: f, change: 'doc-added' })
  for (const f of [...fromDocs].filter(f => !toDocs.has(f))) docDiffs.push({ file: f, change: 'doc-removed' })
  for (const f of [...fromDocs].filter(f => toDocs.has(f))) {
    const a = gitShow(from, f)
    const b = gitShow(to, f)
    if (a !== b) {
      const aLines = a ? a.split('\n').length : 0
      const bLines = b ? b.split('\n').length : 0
      docDiffs.push({ file: f, change: 'doc-modified', fromLines: aLines, toLines: bLines })
    }
  }
  return docDiffs
}

/** 解析 capability-seams.md 的 ctx.* 服务声明表（服务名 → 描述节点）。 */
function capabilitySeamsServices(ref) {
  const text = gitShow(ref, 'docs/capability-seams.md')
  const map = new Map()
  if (text) {
    for (const m of text.matchAll(/svc_\w+\["(ctx\.[^"]+)"/g)) {
      const node = m[1].replace(/<br\/>/g, ' ')
      const name = /^(ctx\.[A-Za-z.]+)/.exec(node)?.[1] ?? node
      map.set(name, node)
    }
  }
  return map
}

/** capability-seams 的 ctx.* 服务图差异：服务增删与描述变化。 */
function serviceGraphDiffs(from, to) {
  const fromServices = capabilitySeamsServices(from)
  const toServices = capabilitySeamsServices(to)
  const serviceGraph = []
  for (const [name, desc] of toServices) {
    if (!fromServices.has(name)) serviceGraph.push({ service: name, change: 'service-added', desc })
  }
  for (const [name, desc] of fromServices) {
    if (!toServices.has(name)) serviceGraph.push({ service: name, change: 'service-removed', desc })
  }
  for (const [name, desc] of toServices) {
    const old = fromServices.get(name)
    if (old && old !== desc) serviceGraph.push({ service: name, change: 'service-desc-changed', from: old, to: desc })
  }
  return serviceGraph
}

/** breaking（!:）提交清单：hash + 原始 subject（含制表符还原）。 */
function breakingCommits(from, to) {
  return gitLines('log', `${from}..${to}`, '--grep=!:', '--format=%h%x09%s')
    .map(line => {
      const [hash, ...rest] = line.split('\t')
      return { hash, subject: rest.join('\t') }
    })
}

/** 对比两个 ref 的差异，返回结果对象。 */
function diffRefs(from, to, groups) {
  // 1. 包级与导出级差异（按分组逐组输出，保持既有报告顺序）
  const packageDiffs = []
  for (const group of groups) {
    packageDiffs.push(...groupPackageMembershipDiffs(from, to, group))
    packageDiffs.push(...groupPackageExportDiffs(from, to, group))
  }
  // 2. seam 文档差异
  const docDiffs = seamDocDiffs(from, to)
  // 3. capability-seams 的 ctx.* 服务图差异（服务增删与描述变化）
  const serviceGraph = serviceGraphDiffs(from, to)
  // 4. breaking（!:）提交清单
  const breaking = breakingCommits(from, to)
  return { from, to, packageDiffs, docDiffs, serviceGraph, breaking, groups }
}

function humanReport(result) {
  const out = []
  out.push(`# upstream 破坏性检测：${result.from} → ${result.to}`)
  out.push('')
  out.push(`## 破坏性提交（!:）共 ${result.breaking.length} 条`)
  for (const b of result.breaking) out.push(`- ${b.hash} ${b.subject}`)
  out.push('')
  out.push(`## 包差异（${result.groups.join('/')} 分组）共 ${result.packageDiffs.length} 条`)
  for (const d of result.packageDiffs) {
    if (d.change === 'version') out.push(`- [version] ${d.name}: ${d.from} → ${d.to} (${d.dir})`)
    else if (d.change === 'package-added') out.push(`- [package-added] ${d.name} (${d.dir})`)
    else if (d.change === 'package-removed') out.push(`- [package-removed] ${d.name} (${d.dir})`)
    else if (d.change === 'export-added') out.push(`- [export-added] ${d.name} 导出 ${d.export} (${d.kind})`)
    else if (d.change === 'export-removed') out.push(`- [export-removed] ${d.name} 导出 ${d.export} (${d.kind})`)
    else if (d.change === 'signature') out.push(`- [signature] ${d.name}.${d.export}: ${d.from} → ${d.to}`)
  }
  out.push('')
  out.push(`## capability-seams 服务图差异共 ${result.serviceGraph.length} 条`)
  for (const g of result.serviceGraph) {
    if (g.change === 'service-desc-changed') out.push(`- [desc-changed] ${g.service}: "${g.from}" → "${g.to}"`)
    else out.push(`- [${g.change}] ${g.service}`)
  }
  out.push('')
  out.push(`## seam 契约文档差异共 ${result.docDiffs.length} 条`)
  for (const d of result.docDiffs) {
    if (d.change === 'doc-modified') out.push(`- [doc-modified] ${d.file}（${d.fromLines} → ${d.toLines} 行）`)
    else out.push(`- [${d.change}] ${d.file}`)
  }
  return out.join('\n')
}

// ---- CLI ----
const argv = process.argv.slice(2)
const json = argv.includes('--json')
const flag = (name) => {
  const i = argv.indexOf(name)
  return i >= 0 ? argv[i + 1] : undefined
}
const groups = flag('--groups') ? flag('--groups').split(',') : DEFAULT_GROUPS
const from = flag('--from') || `dsh-v${baselineVersion()}`
const to = flag('--to') || 'upstream-mirror'
try {
  const result = diffRefs(from, to, groups)
  if (json) console.log(JSON.stringify(result, null, 1))
  else console.log(humanReport(result))
  if (!result.packageDiffs.length && !result.docDiffs.length && !result.breaking.length) process.exit(2)
} catch (err) {
  console.error(err?.message ?? String(err))
  process.exit(1)
}
