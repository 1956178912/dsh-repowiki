#!/usr/bin/env node
/**
 * 宿主主题令牌自检（本地开发工具，非运行时依赖）。
 *
 * 动机：client.js 使用 --dsw-alias-* 官方令牌，这些令牌属宿主私有 API，
 * 升级后可能被改名或删除。本脚本直接解析本机 app.asar，提取官方 CSS 中
 * 的令牌定义，核对 client.js 引用的每一个令牌都存在且带深色变体。
 *
 * 用法：
 *   node scripts/verify-host-tokens.mjs            # 人类可读报告
 *   node scripts/verify-host-tokens.mjs --json     # 机器可读（CI 集成用）
 *
 * 退出码：
 *   0 = 全部令牌存在且带深色重定义
 *   1 = 有令牌缺失或无深色变体（需同步 client.js）
 *   3 = 跳过（本机找不到 app.asar，如 CI 环境）
 *
 * 可用 DSH_APP_ASAR=/path/to/app.asar 指定非默认安装位置。
 */

import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const CLIENT = path.join(__dirname, '..', 'client.js')

// 各平台常见的 app.asar 位置（找不到即跳过）
const CANDIDATES = [
  process.env.DSH_APP_ASAR,
  '/Applications/DeepSeek Harness.app/Contents/Resources/app.asar',
  '/Applications/DeepSeek.app/Contents/Resources/app.asar',
  '/opt/deepseek-harness/resources/app.asar',
  '/usr/lib/deepseek-harness/resources/app.asar',
  'C:\\Program Files\\DeepSeek Harness\\resources\\app.asar',
  'C:\\Program Files (x86)\\DeepSeek Harness\\resources\\app.asar',
].filter(Boolean)

/** 读取 asar 头并返回 { base, files: [{path,size,offset}] }；失败抛错。 */
export function readAsarIndex(p) {
  const fd = fs.openSync(p, 'r')
  const sizeBuf = Buffer.alloc(8)
  fs.readSync(fd, sizeBuf, 0, 8, 0)
  const headerSize = sizeBuf.readUInt32LE(4)
  const hb = Buffer.alloc(headerSize)
  fs.readSync(fd, hb, 0, headerSize, 8)
  const s = hb.toString('utf8')
  const header = JSON.parse(s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1))
  const files = []
  const walk = (node, prefix) => {
    for (const [k, v] of Object.entries(node.files || {})) {
      const fp = (prefix ? prefix + '/' : '') + k
      if (v.files) walk(v, fp)
      else files.push({ path: fp, size: v.size, offset: Number(v.offset) })
    }
  }
  walk(header, '')
  return { base: 8 + headerSize, files }
}

/** 提取 asar 内一个文件的内容。 */
export function readAsarFile(p, meta, base) {
  const fd = fs.openSync(p, 'r')
  const buf = Buffer.alloc(meta.size)
  fs.readSync(fd, buf, 0, meta.size, base + Number(meta.offset))
  fs.closeSync(fd)
  return buf.toString('utf8')
}

/** 从 client.js 收集实际引用的 --dsw-* 令牌名（自维护，无需手工清单）。 */
function collectClientTokens() {
  const src = fs.readFileSync(CLIENT, 'utf8')
  const names = new Set()
  // 令牌须以逗号/括号/空白收尾，避免把文档注释里的 var(--dsw-alias-*) 通配写法误当令牌
  // 覆盖两类：--dsw-*（主题/语义）与 --dsh-*（布局，如 --dsh-frame-top-clearance）
  for (const m of src.matchAll(/var\(\s*(--ds[hw]-[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)(?=[,)\s])/g)) names.add(m[1])
  return [...names].sort()
}

/** 从一段 CSS 文本收集令牌定义计数（就地累加进 allDefs）。 */
function tokenDefsFromCss(text, allDefs) {
  for (const m of text.matchAll(/(--ds[hw]-[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)\s*:/g)) {
    allDefs.set(m[1], (allDefs.get(m[1]) || 0) + 1)
  }
}

/**
 * 从本地 git 仓库的 dsh 上游引用收集令牌定义（--git-ref 模式）。
 *
 * 用途：不安装新宿主即可对任意 dsh 版本做令牌校验（UB-008 类条目的
 * 源码级验证 / 每次 upstream 同步的自动化复检）。读取
 * packages/client/ui-theme/src/styles/*.css 与 ui-layout 的 AppFrame.module.css。
 * @param {string} ref - git 引用（upstream-mirror / dsh-vX.Y.Z tag）。
 * @returns {{cssFiles:number, allDefs:Map<string, number>, darkSeen:boolean}|null}
 *   令牌定义集合；ref 不存在（如 CI 未带 upstream refs）时返回 null。
 */
export function collectGitTokenDefs(ref) {
  const run = (args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 128 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] })
  let listing
  try {
    listing = run(['ls-tree', '-r', '--name-only', ref, 'packages/client/ui-theme/src/styles/', 'packages/client/ui-layout/src/client/']).split('\n').filter(Boolean)
  } catch {
    return null
  }
  const cssFiles = listing.filter((f) => f.endsWith('.css')
    && (f.startsWith('packages/client/ui-theme/src/styles/')
      || f === 'packages/client/ui-layout/src/client/AppFrame.module.css'))
  const allDefs = new Map()
  const darkSelector = 'body[data-ds-dark-theme]'
  let darkSeen = false
  for (const f of cssFiles) {
    let text
    try { text = run(['show', `${ref}:${f}`]) } catch { continue }
    tokenDefsFromCss(text, allDefs)
    if (text.includes(darkSelector)) darkSeen = true
  }
  return { cssFiles: cssFiles.length, allDefs, darkSeen }
}

/** 定位本机 app.asar（找不到返回 null，供测试复用）。 */
export function findAsarPath() {
  return CANDIDATES.find((p) => { try { return fs.statSync(p).isFile() } catch { return false } }) || null
}

/**
 * 从本机 app.asar 提取主题/布局 CSS 的令牌定义与深色选择器出现情况。
 * @param {string} asarPath - app.asar 路径。
 * @param {string} darkSelector - 深色主题选择器文本。
 * @returns {{cssFiles:number, allDefs:Map<string, number>, darkSeen:boolean}} 定义集合。
 */
function asarTokenDefs(asarPath, darkSelector) {
  const { base, files } = readAsarIndex(asarPath)
  // 官方令牌定义源：主题包 src/styles（design-platform.css 的 264 个 alias
  // 令牌 + base.css 的 radius 等尺寸令牌），以及布局包 AppFrame.module.css
  // （--dsh-frame-top-clearance 等布局令牌）
  const themeCss = files.filter((f) =>
    /dsh-client-ui-theme\/src\/styles\/.*\.css$/.test(f.path)
    || /dsh-client-ui-layout\/src\/client\/AppFrame\.module\.css$/.test(f.path))
  const allDefs = new Map()
  let darkSeen = false
  for (const f of themeCss) {
    const text = readAsarFile(asarPath, f, base)
    tokenDefsFromCss(text, allDefs)
    if (text.includes(darkSelector)) darkSeen = true
  }
  return { cssFiles: themeCss.length, allDefs, darkSeen }
}

/**
 * 令牌核对结果：缺失、无深色变体（alias 颜色/语义类需 ≥2 处定义）与
 * 主题无关尺寸类分组。--dsw-alias-* 为颜色/语义令牌，需 ≥2 处定义
 * （浅色 + 深色重定义）；其余 --dsw-*（如 --dsw-radius-*）存在即可。
 * @param {string[]} tokens - client.js 引用的令牌名。
 * @param {Map<string, number>} allDefs - 定义计数集合。
 * @returns {{missing:string[], noDark:string[], flatTokens:string[], isAlias:(t:string)=>boolean}} 核对结果。
 */
function tokenCheckResult(tokens, allDefs) {
  const missing = tokens.filter((t) => !allDefs.has(t))
  const isAlias = (t) => t.startsWith('--dsw-alias-')
  const noDark = tokens.filter((t) => isAlias(t) && (allDefs.get(t) || 0) < 2)
  const flatTokens = tokens.filter((t) => !isAlias(t))
  return { missing, noDark, flatTokens, isAlias }
}

/** 逐令牌的人类可读明细行（缺失/无深色变体/通过三态标记）。 */
function tokenReportLines(tokens, allDefs, isAlias) {
  const lines = []
  for (const t of tokens) {
    const n = allDefs.get(t) || 0
    const mark = n === 0 ? '✖ 缺失'
      : (isAlias(t) && n < 2) ? '△ 无深色变体' : '✓'
    lines.push(`  ${mark}  ${t}（${n} 处定义）`)
  }
  return lines
}

/** 输出跳过报告（json/人类两种形态）并返回退出码 3。 */
function skipReport(reason, asJson, humanHint) {
  if (asJson) console.log(JSON.stringify({ status: 'skip', reason }))
  else console.log(humanHint ?? reason)
  return 3
}

function main() {
  const asJson = process.argv.includes('--json')
  const refIdx = process.argv.indexOf('--git-ref')
  const gitRef = refIdx >= 0 ? process.argv[refIdx + 1] : undefined
  const asarPath = findAsarPath()
  const darkSelector = 'body[data-ds-dark-theme]'
  // 令牌定义来源：--git-ref <ref>（上游 git 引用，无需安装宿主）或本机 app.asar
  let allDefs
  let darkSeen
  let source
  let cssFiles
  if (gitRef) {
    const got = collectGitTokenDefs(gitRef)
    if (!got) return skipReport(`git 引用不存在: ${gitRef}`, asJson, `跳过：git 引用 ${gitRef} 不存在（CI 未带 upstream refs 时属正常）`)
    allDefs = got.allDefs
    darkSeen = got.darkSeen
    cssFiles = got.cssFiles
    source = `git:${gitRef}（${got.cssFiles} 个主题/布局 CSS）`
  } else if (asarPath) {
    const got = asarTokenDefs(asarPath, darkSelector)
    allDefs = got.allDefs
    darkSeen = got.darkSeen
    cssFiles = got.cssFiles
    source = asarPath
  } else {
    return skipReport('本机未找到 app.asar', asJson, '跳过：本机未找到 app.asar（CI 环境属正常；本机自检请确认 DSH 安装路径或设 DSH_APP_ASAR，或用 --git-ref <ref> 对上游版本校验）')
  }
  const tokens = collectClientTokens()
  const { missing, noDark, flatTokens, isAlias } = tokenCheckResult(tokens, allDefs)
  const ok = missing.length === 0 && noDark.length === 0

  if (asJson) {
    console.log(JSON.stringify({
      status: ok ? 'pass' : 'fail',
      source, cssFiles, clientTokens: tokens,
      missing, noDark, darkSelectorSeen: darkSeen,
    }, null, 1))
  } else {
    console.log(`宿主：${source}`)
    console.log('主题 CSS：（dsh-client-ui-theme/src/styles + ui-layout AppFrame）')
    console.log(`深色选择器 ${darkSelector}：${darkSeen ? '存在' : '未发现'}`)
    console.log(`client.js 引用令牌 ${tokens.length} 个（alias 颜色类 ${tokens.filter(isAlias).length} + 尺寸类 ${flatTokens.length}）`)
    for (const line of tokenReportLines(tokens, allDefs, isAlias)) console.log(line)
    if (missing.length) console.log(`\n缺失令牌：${missing.join(', ')}`)
    if (noDark.length) console.log(`无深色变体：${noDark.join(', ')}`)
    if (!darkSeen) console.log('\n警告：未发现深色选择器，深色适配前提存疑')
    console.log(ok
      ? '\n结论：全部令牌存在；alias 令牌带深色重定义 ✓'
      : '\n结论：存在令牌漂移，需同步 client.js ✗')
  }
  return ok ? 0 : 1
}

// 仅作为脚本直接运行时执行（被测试 import 时不副作用退出——否则会在
// 测试进程里 process.exit，本地假通过、CI 整文件失败）
const isEntry = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isEntry) {
  try {
    process.exit(main())
  } catch (e) {
    console.error(`verify-host-tokens 失败：${e && e.message}`)
    process.exit(1)
  }
}
