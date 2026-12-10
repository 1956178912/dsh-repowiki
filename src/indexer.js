/**
 * 索引编排器：递归遍历项目文件、提取符号与依赖、组装并写回 index.json。
 *
 * 全部确定性、零 LLM（方案 §6.3：index-service 在宿主进程完成，确定性，
 * 不调用模型）。fs 作为参数注入，便于单元测试。
 */

import * as path from 'node:path'
import {
  EXCLUDE_DIRS, EXTENSION_LANGS, MANIFEST_FILES, MAX_FILES_DEFAULT, MAX_FILE_BYTES,
  INDEX_SCHEMA_VERSION, INDEX_PARSER_VERSION, EDGE_KIND_IMPORT, JS_PATH_CANDIDATES, PY_PATH_CANDIDATES,
} from './schema.js'
import { extractSymbols } from './symbols.js'
import { extractImports, JS_DEFAULT_PREFIX } from './deps.js'
import { extractCalls, buildCallEdges, extractClassInheritance, SCOPE_KINDS } from './callgraph.js'
import { buildReexportMaps, exportedNamesByFile, resolveReexportOrigins } from './reexports.js'
import { detectStack } from './stack.js'
import { moduleOf, buildModules } from './modules.js'
import { loadIgnoreRules, isIgnored } from './ignore.js'
import { readGitInfo } from './git.js'
import { digestText, countSourceLines } from './util.js'

export { digestText }

/**
 * 索引构建选项。
 * @typedef {Object} BuildOptions
 * @property {string[]} [extraExclude] - 调用方追加排除的目录名。
 * @property {number} [maxFiles] - 文件数上限（默认 MAX_FILES_DEFAULT）。
 * @property {object} [previous] - 上一版索引文档，用于增量复用（见 buildIndex）。
 * @property {AbortSignal} [signal] - 协作式取消信号；中止时返回部分统计且不写盘。
 * @property {number} [readConcurrency] - 源码读取/解析并发（默认 8，1–16）。
 */

/** 递归遍历时栈深度上限，防御过深目录树。 */
const MAX_DEPTH = 24

/**
 * 单次索引最多读取的 JS/TS 解析配置数（tsconfig/jsconfig 与嵌套
 * package.json）。配置只用于别名与工作区包解析，属于增强信息；
 * 极端仓库（大量 fixture 包）不应让配置读取吃掉主索引预算。
 */
const MAX_JS_CONFIGS = 200

/**
 * 源码文件读取/解析的默认并发上限。宿主 `ctx.fs` 可能是远程工作区，
 * 串行读取会按文件累积 RTT；有界并发在不压垮 I/O 的前提下隐藏延迟，
 * 结果的装配顺序仍与串行一致（按文件在遍历中的位置）。
 */
const INDEX_READ_CONCURRENCY = 8

/** 并发上限的硬顶（防御调用方传入过大值）。 */
const INDEX_READ_CONCURRENCY_MAX = 16

/**
 * 目录列举预取的并发上限。DFS 顺序不变，只把“即将访问的兄弟目录”
 * 的 listDir 提前发出：远程 `ctx.fs` 每个目录一次 RTT，串行等待会按
 * 目录数线性放大；有界预取把等待重叠起来，且不改变预算计数顺序。
 */
const WALK_PREFETCH_LIMIT = 8

/**
 * 清单文件（package.json / tsconfig / go.mod / CMake / composer / mix 等）
 * 的读取并发上限。清单数量通常远小于源码，但远程 `ctx.fs` 下仍是每文件
 * 一次 RTT；先按遍历顺序选定清单，再有界并发读取并顺序装配。
 */
const MANIFEST_READ_CONCURRENCY = 8

/**
 * 单次索引最多读取的嵌套 `CMakeLists.txt` 数（monorepo 子项目）。
 * 根清单不受此上限影响；配置只用于技术栈聚合。
 */
const MAX_CMAKE_MANIFESTS = 50

/**
 * 单次索引最多读取的嵌套 `go.mod` 数（Go 多模块仓库）。
 * 根清单不受此上限影响；嵌套清单用于子模块 import 前缀解析。
 */
const MAX_GO_MODS = 20

/** Go internal 可见性违规写入 warnings 的条数上限（其余折叠为汇总）。 */
const MAX_INTERNAL_WARNINGS = 50

/**
 * Kotlin 符号提取中代表"类型"的 kind 集合（object/enum/annotation 在
 * extractKotlin 内分别归入 class/type）。用于判定 `import a.b.C.*` 的
 * 前缀是类型（成员通配导入）还是包。
 */
const KOTLIN_TYPE_KINDS = new Set(['class', 'interface', 'type'])

/**
 * 单次索引最多读取的嵌套 `composer.json` 数（PHP 多包仓库）。
 * 根清单不受此上限影响；嵌套清单提供各包的 PSR-4 自动加载映射。
 */
const MAX_COMPOSER_MANIFESTS = 50

/**
 * 单次索引最多读取的嵌套 `mix.exs` 数（Elixir umbrella 的各 app）。
 * 根清单不受此上限影响；嵌套清单只用于依赖计数与技术栈聚合。
 */
const MAX_MIX_MANIFESTS = 20

/**
 * 单次索引最多读取的嵌套 `gleam.toml` 数（Gleam monorepo 子包）。
 * 根清单不受此上限影响；嵌套清单提供各包的依赖与技术栈。
 */
const MAX_GLEAM_MANIFESTS = 20

/**
 * 单次索引最多读取的嵌套 `build.zig.zon` 数（Zig monorepo 子包）。
 * 根清单不受此上限影响；嵌套清单只用于依赖计数聚合。
 */
const MAX_ZIG_MANIFESTS = 20

/**
 * 单次索引最多读取的 `.nimble` 清单数（Nim 包清单，文件名可变）。
 * 通常只有一个；上限防御异常仓库。
 */
const MAX_NIMBLE_MANIFESTS = 10

/**
 * 单次索引最多读取的 `*.opam` 清单数（OCaml 多包仓库/monorepo）。
 * 根包清单不受此上限影响；嵌套清单只用于依赖计数与技术栈聚合。
 */
const MAX_OPAM_MANIFESTS = 20

/**
 * 单次索引最多读取的 `*.cabal` 清单数（Haskell 多包仓库）。
 * 根包清单不受此上限影响；嵌套清单只用于依赖计数与技术栈聚合。
 */
const MAX_CABAL_MANIFESTS = 20

/**
 * 单次索引最多读取的嵌套 `Cargo.toml` 数（Rust workspace 成员）。
 * 根清单不受此上限影响；嵌套清单用于 crate 名 → 根目录映射。
 */
const MAX_CARGO_MANIFESTS = 20

/**
 * 单次索引最多读取的嵌套 `pubspec.yaml` 数（Dart/Flutter 多包仓库）。
 * 根清单不受此上限影响；嵌套清单用于 `package:` 名称 → 包根映射。
 */
const MAX_PUBSPEC_MANIFESTS = 30

/**
 * 单次索引最多读取的嵌套 `dune-project` 数（OCaml monorepo 子包）。
 * 根清单不受此上限影响；嵌套清单只用于项目元数据聚合。
 */
const MAX_DUNE_PROJECTS = 20

/**
 * 单次索引最多读取的 `Podfile` 数（iOS 多 target/多工程仓库）。
 * 根清单不受此上限影响；嵌套清单只用于依赖计数与技术栈聚合。
 */
const MAX_PODFILE_MANIFESTS = 20

/**
 * 单次索引最多读取的 `Cartfile`/`Cartfile.private` 数。
 * 根清单不受此上限影响；嵌套清单只用于依赖计数与技术栈聚合。
 */
const MAX_CARTFILE_MANIFESTS = 20

/**
 * 单次索引最多读取的 `*.podspec` 数（CocoaPods 库仓库与多 subspec 工程）。
 * 根清单不受此上限影响；嵌套清单只用于依赖计数与技术栈聚合。
 */
const MAX_PODSPEC_MANIFESTS = 20

/**
 * 判断文件名是否为 JS/TS 解析配置或包清单。
 * @param {string} name - 文件基名。
 * @returns {boolean} 是则为 true。
 */
function isJsConfigName(name) {
  return name === 'package.json' || name === 'jsconfig.json'
    || name === 'tsconfig.json' || /^tsconfig\.[\w.-]+\.json$/.test(name)
}

/**
 * 判断文件名是否为构建/包管理清单（构建系统与语言生态）。
 * @param {string} name - 文件基名。
 * @returns {boolean} 是则为 true。
 */
function isBuildSystemManifest(name) {
  return name === 'CMakeLists.txt' || name === 'go.mod'
    || name === 'pubspec.yaml' || name === 'composer.json' || name === 'mix.exs'
    || name === 'gleam.toml' || name === 'build.zig.zon' || name === 'dune-project'
    || name === 'Cargo.toml'
}

/**
 * 判断文件名是否为 Apple 生态清单（CocoaPods / Carthage）。
 * @param {string} name - 文件基名。
 * @returns {boolean} 是则为 true。
 */
function isAppleManifest(name) {
  return name === 'Podfile' || name === 'Cartfile' || name === 'Cartfile.private'
    || name.endsWith('.podspec') || name.endsWith('.podspec.json')
}

/**
 * 判断文件名是否为 Haskell/OCaml/Erlang 生态清单后缀。
 * @param {string} name - 文件基名。
 * @returns {boolean} 是则为 true。
 */
function isEcosystemManifestSuffix(name) {
  return name.endsWith('.nimble') || name.endsWith('.opam') || name.endsWith('.cabal')
}

/**
 * 判断文件是否参与依赖解析/技术栈识别（含嵌套 CMake、Go module 与
 * composer 清单）。
 * @param {string} rel - 文件相对路径。
 * @param {string} name - 文件基名。
 * @returns {boolean} 是则为 true。
 */
function isConfigManifest(rel, name) {
  return isJsConfigName(name) || isBuildSystemManifest(name)
    || isAppleManifest(name) || isEcosystemManifestSuffix(name)
}

/**
 * 计算相对路径的目录深度（根目录为 0），用于"就近配置优先"排序。
 * @param {string} dir - 相对根目录的 POSIX 路径（根为 ''）。
 * @returns {number} 深度。
 */
function dirDepth(dir) {
  return dir === '' ? 0 : dir.split('/').length
}

/**
 * 把相对某个目录的路径归一为项目根相对路径。
 * @param {string} baseDir - 基准目录（相对根，根为 ''）。
 * @param {string} rel - 相对基准目录的路径。
 * @returns {string} 归一后的根相对路径（根为 ''）。
 */
function normalizeRel(baseDir, rel) {
  const joined = path.posix.normalize(path.posix.join(baseDir || '.', rel))
  return joined === '.' ? '' : joined.replace(/\/$/, '')
}

/**
 * 创建目录列举预取器（有界、只读、结果按消费顺序返回）。
 * - `start(dirPath)`：若在途请求未达上限则提前 resolve+listDir；
 * - `list(dirPath)`：命中预取则等待该 Promise，否则现查；
 * - 预取 Promise 挂一个空 catch，避免预算截断/取消后“预取了但没消费”
 *   产生未处理拒绝；错误仍会通过 `list` 的 await 交给调用方。
 * @param {FsService} fs - ctx.fs 服务。
 * @param {number} limit - 在途列举请求上限。
 * @returns {{start:(dirPath:string)=>void, list:(dirPath:string)=>Promise<Array<object>>}}
 *   预取器。
 */
function createDirPrefetcher(fs, limit) {
  /** @type {Map<string, Promise<Array<object>>>} */
  const pending = new Map()
  let inflight = 0
  const start = (dirPath) => {
    if (pending.has(dirPath) || inflight >= limit) return
    inflight++
    const promise = fs.resolve(dirPath).then(target => fs.listDir(target))
    promise.then(() => { inflight-- }, () => { inflight-- })
    promise.catch(() => undefined)
    pending.set(dirPath, promise)
  }
  const list = async (dirPath) => {
    const cached = pending.get(dirPath)
    if (!cached) {
      const target = await fs.resolve(dirPath)
      return fs.listDir(target)
    }
    pending.delete(dirPath)
    return cached
  }
  return { start, list }
}

/**
 * 按文件名字节序比较（不依赖 ICU/区域设置，跨后端与机器可复现）。
 * @param {{name:string}} a - 目录条目。
 * @param {{name:string}} b - 目录条目。
 * @returns {number} 比较结果。
 */
function compareEntryName(a, b) {
  if (a.name === b.name) return 0
  return a.name < b.name ? -1 : 1
}

/**
 * 按路径字节序比较（索引输出与预算截断的可复现顺序）。
 * @param {{path:string}} a - 文件条目。
 * @param {{path:string}} b - 文件条目。
 * @returns {number} 比较结果。
 */
function comparePath(a, b) {
  if (a.path === b.path) return 0
  return a.path < b.path ? -1 : 1
}

/**
 * 递归遍历项目目录，收集源码文件与清单文件。
 * 目录条目按名称排序后遍历：`listDir` 的返回顺序由后端/文件系统决定，
 * 未排序会让超过 maxFiles 的仓库截断到不同文件、index.json 顺序漂移。
 * @param {FsService} fs - ctx.fs 服务。
 * @param {string} rootAbs - 项目根绝对路径（相对路径换算的唯一锚点）。
 * @param {string} dirPath - 当前遍历目录的绝对路径。
 * @param {Set<string>} exclude - 排除目录名集合。
 * @param {number} maxFiles - 文件上限。
 * @param {number} depth - 当前深度。
 * @param {Array<{abs:string, rel:string}>} sourceFiles - 累积的源码文件。
 * @param {Array<{abs:string, rel:string}>} manifests - 累积的清单文件。
 * @param {Array<object>} ignoreRules - 根目录的 .gitignore/.repowikiignore 规则。
 * @param {{count:number, stopped?:boolean, aborted?:boolean, ignored?:number,
 *   ignoreWarnings?:string[]}} budget - 文件计数预算（引用传递，
 *   超限即停；stopped 置真表示遍历确因预算提前终止；aborted 表示调用方取消）。
 * @param {{start:(dirPath:string)=>void, list:(dirPath:string)=>Promise<Array<object>>}} prefetcher
 *   - 目录列举预取器（有界并发；不改变访问顺序与计数）。
 * @param {AbortSignal} [signal] - 协作式取消信号。
 * @returns {Promise<void>}
 */
async function walk(fs, rootAbs, dirPath, exclude, maxFiles, depth, sourceFiles, manifests, ignoreRules, budget, prefetcher, signal) {
  if (walkEarlyStop(budget, depth, maxFiles)) return
  let entries
  try {
    entries = await prefetcher.list(dirPath)
  } catch {
    return // 不可读目录安静跳过（权限/IO 问题不阻断整体索引）
  }
  // 后端返回顺序不保证稳定：排序后再遍历，预算截断与产物顺序才可复现
  entries = [...entries].sort(compareEntryName)
  // 预取窗口：进入某个子目录前，提前发起它之后 limit 个兄弟目录的
  // listDir（DFS 顺序不变；只是把后续 RTT 重叠起来）。
  const childDirs = walkChildDirs(entries, exclude)
  const childIndex = new Map(childDirs.map((dir, index) => [dir, index]))
  let nextToStart = 0
  // 嵌套忽略：只在该目录确实包含规则文件时读取（不额外 stat），
  // 更深目录的规则后置，天然获得更高优先级。
  const rules = (await walkNestedRules(fs, entries, depth, ignoreRules, dirPath, rootAbs, budget)) ?? ignoreRules
  for (const entry of entries) {
    if (signal?.aborted) { budget.aborted = true; return }
    if (budget.count >= maxFiles) { budget.stopped = true; return }
    const rel = toRelative(entry.target.displayPath, rootAbs)
    if (rel === null) continue
    const isDir = entry.type === 'directory'
    // .gitignore 子集：忽略项不消耗文件预算
    if (isIgnored(rel, isDir, rules)) {
      budget.ignored = (budget.ignored ?? 0) + 1
      continue
    }
    if (isDir) {
      if (exclude.has(entry.name)) continue
      nextToStart = walkPrefetchSiblings(childIndex, childDirs, nextToStart, entry.target.displayPath, prefetcher)
      // 用条目自带的 displayPath 递归（权威路径），不另行 path.join 拼接：
      // Windows 上 path.posix.join 与 listDir 返回的原生反斜杠 displayPath
      // 形态不一致（D:\x/d00 ≠ D:\x\d00），会让 walk 无法命中预取器的
      // pending 表——每行列举都另起一次未受并发上限保护的现查，压过 8 的
      // 在途上限；预取结果也被白白丢弃（Windows 下纯无收益）。
      await walk(fs, rootAbs, entry.target.displayPath, exclude, maxFiles, depth + 1, sourceFiles, manifests, rules, budget, prefetcher, signal)
    } else if (entry.type === 'file') {
      walkFileEntry(entry, rel, budget, sourceFiles, manifests)
    }
  }
}

/**
 * 遍历的三道前置闸门：调用方取消、深度超限、预算用尽（stopped 表示
 * 遍历确因预算提前终止）。
 * @param {{aborted?:boolean, count:number, stopped?:boolean}} budget - 文件计数预算。
 * @param {number} depth - 当前深度。
 * @param {number} maxFiles - 文件上限。
 * @returns {boolean} 需要停止为 true。
 */
function walkEarlyStop(budget, depth, maxFiles) {
  if (budget.aborted) return true
  if (depth > MAX_DEPTH) return true
  if (budget.count >= maxFiles) { budget.stopped = true; return true }
  return false
}

/**
 * 取当前目录需要递归的子目录（按条目顺序，排除被排除的目录名）。
 * @param {Array<{type:string, name:string, target:{displayPath:string}}>} entries
 *   已排序目录条目。
 * @param {Set<string>} exclude - 排除目录名集合。
 * @returns {string[]} 子目录 displayPath 列表。
 */
function walkChildDirs(entries, exclude) {
  return entries
    .filter(entry => entry.type === 'directory' && !exclude.has(entry.name))
    .map(entry => entry.target.displayPath)
}

/**
 * 读取目录内的嵌套忽略规则（.gitignore/.repowikiignore），追加在根规则
 * 之后（更深目录的规则后置，天然获得更高优先级）；无规则文件或无有效
 * 规则时返回 null（沿用上层规则）。
 * @param {FsService} fs - ctx.fs 服务。
 * @param {Array<{type:string, name:string}>} entries - 目录条目。
 * @param {number} depth - 当前深度（0 为根目录，不读嵌套规则）。
 * @param {Array<object>} ignoreRules - 上层忽略规则。
 * @param {string} dirPath - 当前目录绝对路径。
 * @param {string} rootAbs - 项目根绝对路径。
 * @param {{ignoreWarnings?:string[]}} budget - 预算（告警写入侧）。
 * @returns {Promise<Array<object>|null>} 合并后的规则；无变化返回 null。
 */
async function walkNestedRules(fs, entries, depth, ignoreRules, dirPath, rootAbs, budget) {
  if (depth === 0) return null
  const names = new Set(entries.filter(entry => entry.type === 'file').map(entry => entry.name))
  if (!names.has('.gitignore') && !names.has('.repowikiignore')) return null
  const dirRel = toRelative(dirPath, rootAbs)
  if (!dirRel) return null
  const local = await loadIgnoreRules(fs, dirPath, dirRel)
  if (local.warnings.length > 0) budget.ignoreWarnings?.push(...local.warnings.map(w => `${dirRel}/${w}`))
  return local.rules.length > 0 ? [...ignoreRules, ...local.rules] : null
}

/**
 * 对进入的子目录提前发起其兄弟目录的列举预取（不改变 DFS 访问顺序）。
 * @param {Map<string, number>} childIndex - 子目录 displayPath → 顺序位置。
 * @param {string[]} childDirs - 子目录列表。
 * @param {number} nextToStart - 下一个待预取位置。
 * @param {string} displayPath - 当前进入的子目录。
 * @param {{start:(dirPath:string)=>void}} prefetcher - 目录列举预取器。
 * @returns {number} 更新后的下一个待预取位置。
 */
function walkPrefetchSiblings(childIndex, childDirs, nextToStart, displayPath, prefetcher) {
  const position = childIndex.get(displayPath)
  if (position === undefined) return nextToStart
  while (nextToStart < childDirs.length && nextToStart <= position + WALK_PREFETCH_LIMIT) {
    prefetcher.start(childDirs[nextToStart])
    nextToStart++
  }
  return nextToStart
}

/**
 * 处理一个文件条目：计入预算并按清单/源码后缀分流。
 * @param {{name:string, target:{displayPath:string}}} entry - 文件条目。
 * @param {string} rel - 根相对路径。
 * @param {{count:number}} budget - 文件计数预算（计数写入侧）。
 * @param {Array<{abs:string, rel:string}>} sourceFiles - 源码文件（写入侧）。
 * @param {Array<{abs:string, rel:string}>} manifests - 清单文件（写入侧）。
 * @returns {void}
 */
function walkFileEntry(entry, rel, budget, sourceFiles, manifests) {
  budget.count++
  if (MANIFEST_FILES[rel] || isConfigManifest(rel, entry.name)) {
    manifests.push({ abs: entry.target.displayPath, rel })
  } else {
    const ext = rel.slice(rel.lastIndexOf('.') + 1)
    if (EXTENSION_LANGS[ext]) sourceFiles.push({ abs: entry.target.displayPath, rel })
  }
}

/**
 * 把绝对路径换算成相对项目根的 POSIX 路径。
 * 实现上不假设 walk 传入的 dirPath 是项目根，因此用目标 displayPath 与
 * 其所属性质直接截取；失败返回 null（调用方跳过该文件）。
 * @param {string} displayPath - fs 解析出的展示路径。
 * @param {string} rootAbs - 项目根绝对路径。
 * @returns {string|null} 相对路径（正斜杠）。
 */
function toRelative(displayPath, rootAbs) {
  const root = path.resolve(rootAbs)
  const abs = path.resolve(displayPath)
  const rel = path.relative(root, abs)
  if (rel.startsWith('..') || path.isAbsolute(rel)) return null
  return rel.split(path.sep).join('/')
}

/**
 * 在已索引文件集合中按 JS/TS 后缀约定查找一个基准路径（无扩展名亦可）。
 * @param {string} base - 根相对基准路径（已归一，无前导 ./）。
 * @param {Set<string>} indexed - 已索引文件相对路径集合。
 * @returns {string|null} 命中文件；未命中返回 null。
 */
function resolveJsBase(base, indexed) {
  for (const suffix of JS_PATH_CANDIDATES) {
    for (const candidate of [base + suffix, path.posix.join(base, 'index' + (suffix || '.js'))]) {
      if (indexed.has(candidate)) return candidate
    }
  }
  return null
}

/**
 * 尝试把 JS/TS 相对 import specifier 解析为项目内的实际文件。
 * @param {string} fromRel - 引用方文件的相对路径。
 * @param {string} specifier - 相对 specifier（./ 或 ../）。
 * @param {Set<string>} indexed - 已索引文件相对路径集合。
 * @returns {string|null} 命中的相对路径；未命中返回 null。
 */
function resolveJsSpecifier(fromRel, specifier, indexed) {
  const dir = path.posix.dirname(fromRel)
  return resolveJsBase(path.posix.normalize(path.posix.join(dir, specifier)), indexed)
}

/**
 * 去除源码中的行注释与块注释（字符串感知）。
 * JSONC 与 Swift 共用 `//`、`/* *\/` 注释语法；注释替换为换行/空白，
 * 保留行结构，便于后续按位置扫描。
 * @param {string} text - 源码文本。
 * @returns {string} 去注释后的文本。
 */
function removeComments(text) {
  let out = ''
  let inString = false
  let escape = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inString) {
      out += ch
      if (escape) escape = false
      else if (ch === '\\') escape = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') { inString = true; out += ch; continue }
    if (ch === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++
      out += '\n'
      continue
    }
    if (ch === '/' && text[i + 1] === '*') {
      i += 2
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++
      i += 1 // 跳过闭合的 '/'（循环末尾再 +1）
      continue
    }
    out += ch
  }
  return out
}

/**
 * 去除 JSONC 的注释与尾逗号（tsconfig/jsconfig 允许这两种写法）。
 * 逐字符扫描并跟踪字符串状态，避免把字符串内的 `//` 或逗号当语法；
 * 注释替换为等长换行/空白，保留行号语义（便于报错定位）。
 * @param {string} text - JSONC 文本。
 * @returns {string} 可交给 JSON.parse 的文本。
 */
export function stripJsonc(text) {
  const out = removeComments(text)
  // 第二遍：去掉字符串外的尾逗号（`,}` / `,]`）
  let clean = ''
  let inString = false
  let escape = false
  for (let i = 0; i < out.length; i++) {
    const ch = out[i]
    if (inString) {
      clean += ch
      if (escape) escape = false
      else if (ch === '\\') escape = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') { inString = true; clean += ch; continue }
    if (ch === ',') {
      let j = i + 1
      while (j < out.length && /\s/.test(out[j])) j++
      if (out[j] === '}' || out[j] === ']') continue
    }
    clean += ch
  }
  return clean
}

/**
 * 容错解析 JSON/JSONC（解析失败返回 null，调用方静默降级）。
 * @param {string} text - 文本。
 * @returns {*|null} 解析结果。
 */
function parseJsonc(text) {
  try {
    return JSON.parse(stripJsonc(text))
  } catch {
    return null
  }
}

/**
 * tsconfig/jsconfig 的路径别名配置。
 * @typedef {Object} JsAliasConfig
 * @property {string} dir - 配置所在目录（相对根，根为 ''）。
 * @property {string} baseDir - 直接 specifier 的解析基准目录（有效 baseUrl 或配置目录）。
 * @property {{key:string, prefix:string, wildcard:boolean, targets:string[],
 *   baseDir?:string}[]} patterns
 *   `paths` 条目（按固定前缀长度降序，越具体越先匹配）；`baseDir` 为该
 *   条目定义处的 baseUrl/配置目录（继承条目保留父配置基准）。
 */

/** tsconfig `extends` 链的最大跳数（防异常/循环配置）。 */
const MAX_JS_CONFIG_EXTENDS = 5

/**
 * 解析单个 tsconfig/jsconfig：只读取 extends、baseUrl 与 paths。
 * @param {string} rel - 配置文件相对路径。
 * @param {string} text - 文件内容（可含注释/尾逗号）。
 * @returns {{rel:string, dir:string, baseUrl?:string, paths?:Record<string, unknown>,
 *   extends:string[]}|null} 无相关字段时返回 null。
 */
function parseAliasConfig(rel, text) {
  const json = parseJsonc(text)
  if (!json || typeof json !== 'object') return null
  const opts = json.compilerOptions && typeof json.compilerOptions === 'object'
    ? json.compilerOptions
    : {}
  const rawExtends = json.extends
  const extendsList = (Array.isArray(rawExtends) ? rawExtends : [rawExtends])
    .filter(value => typeof value === 'string' && value.trim())
    .map(value => value.trim())
  const baseUrl = typeof opts.baseUrl === 'string' && opts.baseUrl.trim()
    ? opts.baseUrl.trim()
    : undefined
  const paths = opts.paths && typeof opts.paths === 'object' ? opts.paths : undefined
  if (!paths && baseUrl === undefined && extendsList.length === 0) return null
  const dir = path.posix.dirname(rel)
  return {
    rel,
    dir: dir === '.' ? '' : dir,
    ...(baseUrl !== undefined ? { baseUrl } : {}),
    ...(paths ? { paths } : {}),
    extends: extendsList,
  }
}

/**
 * 把 `paths` 对象转成匹配模式（目标相对 `baseDir`）。
 * @param {Record<string, unknown>} paths - paths 配置。
 * @param {string} baseDir - 目标基准目录。
 * @returns {Array<{key:string, prefix:string, wildcard:boolean, targets:string[], baseDir:string}>}
 *   排序后的模式。
 */
function aliasPatterns(paths, baseDir) {
  const patterns = []
  for (const [key, targets] of Object.entries(paths)) {
    if (!Array.isArray(targets)) continue
    const list = targets.filter(t => typeof t === 'string' && t.length > 0)
    if (list.length === 0) continue
    const star = key.indexOf('*')
    patterns.push({
      key,
      prefix: star >= 0 ? key.slice(0, star) : key,
      wildcard: star >= 0,
      targets: list,
      baseDir,
    })
  }
  // 固定前缀越长越具体：`@/` 先于 `*`
  patterns.sort((a, b) => b.prefix.length - a.prefix.length || a.key.localeCompare(b.key))
  return patterns
}

/**
 * 递归解析 `extends` 链，得到有效 baseUrl 与 paths 模式。
 * 只跟随同一仓库内的相对路径（包名 extends 不读取，避免依赖 node_modules）；
 * 子配置定义 baseUrl/paths 时覆盖父配置；继承的 patterns 保留各自基准目录。
 * @param {{rel:string, dir:string, baseUrl?:string, paths?:Record<string, unknown>,
 *   extends:string[]}} raw - 当前配置。
 * @param {Map<string, object>} byPath - 全部配置。
 * @param {Set<string>} visiting - 当前递归路径（循环检测）。
 * @param {number} depth - 当前深度。
 * @param {Map<string, {baseUrl:string|null, patterns:Array<object>}>} memo - 结果缓存。
 * @returns {{baseUrl:string|null, patterns:Array<object>}} 有效配置。
 */
function resolveAliasConfig(raw, byPath, visiting, depth, memo) {
  const cached = memo.get(raw.rel)
  if (cached) return cached
  /** @type {{baseUrl:string|null, patterns:Array<object>}} */
  const effective = { baseUrl: null, patterns: [] }
  if (depth <= MAX_JS_CONFIG_EXTENDS) {
    for (const ext of raw.extends) {
      if (!ext.startsWith('.')) continue
      let target = normalizeRel(raw.dir, ext)
      if (!byPath.has(target) && !target.endsWith('.json')) target = `${target}.json`
      const parent = byPath.get(target)
      if (!parent || visiting.has(parent.rel)) continue
      visiting.add(parent.rel)
      const inherited = resolveAliasConfig(parent, byPath, visiting, depth + 1, memo)
      visiting.delete(parent.rel)
      if (inherited.baseUrl) effective.baseUrl = inherited.baseUrl
      if (inherited.patterns.length > 0) effective.patterns = inherited.patterns
    }
  }
  if (raw.baseUrl !== undefined) effective.baseUrl = normalizeRel(raw.dir, raw.baseUrl)
  if (raw.paths) {
    effective.patterns = aliasPatterns(raw.paths, effective.baseUrl ?? raw.dir)
  }
  memo.set(raw.rel, effective)
  return effective
}

/**
 * 从全部 tsconfig/jsconfig 文本构建别名配置（含 extends 继承）。
 * 被其他配置 extends 的基础配置不单独生效（除非本身是 tsconfig.json/
 * jsconfig.json 入口），避免基础配置覆盖子配置。
 * @param {Record<string,string>} manifestTexts - 清单路径 → 文本。
 * @returns {JsAliasConfig[]} 别名配置（按目录深度降序，就近优先）。
 */
function buildJsAliasConfigs(manifestTexts) {
  const rawConfigs = jsAliasRawConfigs(manifestTexts)
  const byPath = new Map(rawConfigs.map(config => [config.rel, config]))
  const extended = extendedAliasTargets(rawConfigs, byPath)
  const configs = resolveJsAliasConfigs(rawConfigs, byPath, extended, new Map())
  return configs.sort((a, b) => dirDepth(b.dir) - dirDepth(a.dir) || a.dir.localeCompare(b.dir))
}

/**
 * 解析全部清单文本中的 tsconfig/jsconfig 原始配置。
 * @param {Record<string,string>} manifestTexts - 清单路径 → 文本。
 * @returns {Array<{rel:string, dir:string, baseUrl?:string, paths?:Record<string, unknown>, extends:string[]}>} 原始配置。
 */
function jsAliasRawConfigs(manifestTexts) {
  /** @type {Array<{rel:string, dir:string, baseUrl?:string, paths?:Record<string, unknown>, extends:string[]}>} */
  const rawConfigs = []
  for (const [rel, text] of Object.entries(manifestTexts)) {
    if (!isJsConfigName(path.posix.basename(rel))) continue
    const parsed = parseAliasConfig(rel, text)
    if (parsed) rawConfigs.push(parsed)
  }
  return rawConfigs
}

/**
 * 收集被其他配置 extends 的相对目标配置（补 `.json` 后缀后命中）。
 * @param {Array<{rel:string, dir:string, extends:string[]}>} rawConfigs - 原始配置。
 * @param {Map<string, {rel:string}>} byPath - 路径 → 原始配置。
 * @returns {Set<string>} 被 extends 的目标配置路径。
 */
function extendedAliasTargets(rawConfigs, byPath) {
  /** @type {Set<string>} */
  const extended = new Set()
  for (const config of rawConfigs) {
    for (const ext of config.extends) {
      if (!ext.startsWith('.')) continue
      let target = normalizeRel(config.dir, ext)
      if (!byPath.has(target) && !target.endsWith('.json')) target = `${target}.json`
      if (byPath.has(target)) extended.add(target)
    }
  }
  return extended
}

/**
 * 判断配置是否为 tsconfig.json/jsconfig.json 入口（被 extends 时仍单独生效）。
 * @param {string} rel - 配置路径。
 * @returns {boolean} 是入口为 true。
 */
function isRootAliasEntry(rel) {
  const baseName = path.posix.basename(rel)
  return baseName === 'tsconfig.json' || baseName === 'jsconfig.json'
}

/**
 * 把原始配置解析为生效别名配置（被 extends 的非入口跳过；无 baseUrl 与
 * 模式者跳过）。
 * @param {Array<{rel:string, dir:string}>} rawConfigs - 原始配置。
 * @param {Map<string, {rel:string}>} byPath - 路径 → 原始配置。
 * @param {Set<string>} extended - 被 extends 的目标配置路径。
 * @param {Map<string, object>} memo - extends 解析记忆表。
 * @returns {JsAliasConfig[]} 生效的别名配置（排序前）。
 */
function resolveJsAliasConfigs(rawConfigs, byPath, extended, memo) {
  const configs = []
  for (const config of rawConfigs) {
    if (extended.has(config.rel) && !isRootAliasEntry(config.rel)) continue
    const effective = resolveAliasConfig(config, byPath, new Set([config.rel]), 0, memo)
    if (!effective.baseUrl && effective.patterns.length === 0) continue
    configs.push({
      dir: config.dir,
      baseDir: effective.baseUrl ?? config.dir,
      patterns: effective.patterns,
    })
  }
  return configs
}

/**
 * 按 tsconfig/jsconfig 的 paths 与 baseUrl 解析非相对 specifier。
 * 只在引用方文件所在目录及其祖先的配置上生效，避免 monorepo 里不同包
 * 的别名互相污染；同一目录的多个配置按路径字典序依次尝试。
 * @param {string} fromRel - 引用方文件相对路径。
 * @param {string} specifier - 非相对 specifier。
 * @param {JsAliasConfig[]} configs - 别名配置（就近优先）。
 * @param {Set<string>} indexed - 已索引文件集合。
 * @returns {string|null} 命中文件；未命中返回 null。
 */
function resolveJsAlias(fromRel, specifier, configs, indexed) {
  for (const cfg of configs) {
    if (cfg.dir !== '' && !fromRel.startsWith(cfg.dir + '/')) continue
    for (const pattern of cfg.patterns) {
      let captured
      if (pattern.wildcard) {
        if (!specifier.startsWith(pattern.prefix)) continue
        captured = specifier.slice(pattern.prefix.length)
      } else {
        if (specifier !== pattern.key) continue
        captured = ''
      }
      for (const target of pattern.targets) {
        const replaced = pattern.wildcard ? target.replace('*', captured) : target
        const hit = resolveJsBase(normalizeRel(pattern.baseDir ?? cfg.baseDir, replaced), indexed)
        if (hit) return hit
      }
    }
    // baseUrl：非相对 import 直接相对 baseUrl（TypeScript 的权威回退）
    const direct = resolveJsBase(normalizeRel(cfg.baseDir, specifier), indexed)
    if (direct) return direct
  }
  return null
}

/**
 * 工作区包索引项。
 * @typedef {Object} WorkspacePackage
 * @property {string} dir - 包目录（相对根，根为 ''）。
 * @property {string[]} entries - package.json 声明的入口（main/module/types）。
 * @property {Map<string,string[]>} exports - exports 子路径（'.'、'./x'）→ 目标列表。
 */

/**
 * 递归收集 exports 值中的字符串目标（兼容条件导出与数组回退）。
 * @param {*} value - exports 字段的一段。
 * @param {string[]} out - 收集结果。
 * @returns {void}
 */
function collectExportTargets(value, out) {
  if (typeof value === 'string') { out.push(value); return }
  if (Array.isArray(value)) {
    for (const item of value) collectExportTargets(item, out)
    return
  }
  if (value && typeof value === 'object') {
    for (const item of Object.values(value)) collectExportTargets(item, out)
  }
}

/**
 * 把 package.json 中的入口/导出字段归一为包内相对路径。
 * @param {string} field - 原始字段值。
 * @returns {string|null} 可解析的包内相对路径；绝对/上跳路径返回 null。
 */
function normalizePackageEntry(field) {
  const cleaned = field.trim().replace(/^\.\//, '')
  if (!cleaned || cleaned.startsWith('/') || cleaned.split('/').includes('..')) return null
  return cleaned
}

/**
 * 从已读取的 package.json 建立工作区包索引（包名 → 目录与入口）。
 * 同名包只保留目录最浅的一个（根包优先），保证跨平台确定性。
 * @param {Record<string,string>} manifestTexts - 相对路径 → 文本。
 * @returns {Map<string, WorkspacePackage>} 包名索引。
 */
function buildWorkspacePackages(manifestTexts) {
  const packages = new Map()
  for (const [rel, text] of Object.entries(manifestTexts)) {
    if (path.posix.basename(rel) !== 'package.json') continue
    const json = parseJsonc(text)
    if (!json || typeof json !== 'object' || typeof json.name !== 'string') continue
    const name = json.name.trim()
    if (!name) continue
    const dir = path.posix.dirname(rel)
    const existing = packages.get(name)
    // 同名包优先目录更浅者；同深度按字典序取小，保证与遍历顺序无关
    if (!preferWorkspacePackage(existing, dir)) continue
    packages.set(name, {
      dir: dir === '.' ? '' : dir,
      entries: packageEntries(json),
      exports: packageExportMap(json),
    })
  }
  return packages
}

/**
 * 取包清单的入口字段候选（main/module/types/typings，归一去空）。
 * @param {{main?:unknown, module?:unknown, types?:unknown, typings?:unknown}} json
 *   解析后的 package.json。
 * @returns {string[]} 入口候选。
 */
function packageEntries(json) {
  const entries = []
  for (const field of [json.main, json.module, json.types, json.typings]) {
    if (typeof field !== 'string') continue
    const cleaned = normalizePackageEntry(field)
    if (cleaned) entries.push(cleaned)
  }
  return entries
}

/**
 * 取一个导出值（string/条件对象）的目标列表（归一去空）。
 * @param {unknown} value - exports 条目值。
 * @returns {string[]} 目标候选。
 */
function packageExportTargets(value) {
  const targets = []
  collectExportTargets(value, targets)
  return targets.map(normalizePackageEntry).filter(Boolean)
}

/**
 * exports 的子路径键形态（'.'/'./x'）：按具名键映射目标。
 * @param {{exports?:Record<string, unknown>}} json - 解析后的 package.json。
 * @returns {Map<string, string[]>} 子路径键 → 目标列表。
 */
function subpathExportMap(json) {
  const exportMap = new Map()
  for (const [key, value] of Object.entries(json.exports)) {
    if (!key.startsWith('.')) continue
    const cleaned = packageExportTargets(value)
    if (cleaned.length > 0) exportMap.set(key, cleaned)
  }
  return exportMap
}

/**
 * exports 的条件导出形态（无子路径键）：整体作为包根入口。
 * @param {{exports?:Record<string, unknown>}} json - 解析后的 package.json。
 * @returns {Map<string, string[]>} `.` → 目标列表。
 */
function conditionalExportMap(json) {
  const exportMap = new Map()
  const cleaned = packageExportTargets(json.exports)
  if (cleaned.length > 0) exportMap.set('.', cleaned)
  return exportMap
}

/**
 * 取包清单的 exports 映射：'.'/子路径键直接映射；无子路径键时是条件导出
 * （仅作包根入口）。
 * @param {{exports?:unknown}} json - 解析后的 package.json。
 * @returns {Map<string, string[]>} 子路径键 → 目标列表。
 */
function packageExportMap(json) {
  if (typeof json.exports === 'string') {
    const cleaned = normalizePackageEntry(json.exports)
    const exportMap = new Map()
    if (cleaned) exportMap.set('.', [cleaned])
    return exportMap
  }
  if (!(json.exports && typeof json.exports === 'object')) return new Map()
  const keys = Object.keys(json.exports)
  return keys.some(k => k.startsWith('.'))
    ? subpathExportMap(json)
    : conditionalExportMap(json)
}

/**
 * 同名包覆盖判定：目录更浅者优先；同深度按字典序取小（与遍历顺序无关）。
 * @param {{dir:string}|undefined} existing - 已登记的同名包信息。
 * @param {string} dir - 新包目录。
 * @returns {boolean} 新包应覆盖为 true。
 */
function preferWorkspacePackage(existing, dir) {
  const existingDir = existing?.dir ?? ''
  return !existing || dirDepth(dir) < dirDepth(existingDir)
    || (dirDepth(dir) === dirDepth(existingDir) && dir < existingDir)
}

/**
 * 从已读取的 pubspec.yaml 建立 Dart 包索引（包名 → 包根目录）。
 * 同名包只保留目录最浅的一个（根包优先），保证跨平台确定性。
 * @param {Record<string,string>} manifestTexts - 相对路径 → 文本。
 * @returns {Map<string, string>} 包名 → 包根相对目录（根包为空串）。
 */
function buildDartPackages(manifestTexts) {
  const packages = new Map()
  for (const [rel, text] of Object.entries(manifestTexts)) {
    if (path.posix.basename(rel) !== 'pubspec.yaml') continue
    const name = /^name:\s*([^\s#]+)/m.exec(text)?.[1]
    if (!name) continue
    const dir = path.posix.dirname(rel)
    const normalized = dir === '.' ? '' : dir
    const existing = packages.get(name)
    if (existing === undefined
      || dirDepth(normalized) < dirDepth(existing)
      || (dirDepth(normalized) === dirDepth(existing) && normalized < existing)) {
      packages.set(name, normalized)
    }
  }
  return packages
}

/**
 * 解析 Dart 的 `package:<name>/<path>.dart`：仅当包名来自仓库内
 * pubspec.yaml 时映射到 `<包根>/lib/<path>`；外部依赖返回 null。
 * @param {string} specifier - import/export URI。
 * @param {Map<string,string>} packages - 包名 → 包根目录。
 * @param {Set<string>} indexed - 已索引文件集合。
 * @returns {string|null} 命中文件；外部/无法解析返回 null。
 */
function resolveDartPackage(specifier, packages, indexed) {
  if (!specifier.startsWith('package:')) return null
  const rest = specifier.slice('package:'.length)
  const slash = rest.indexOf('/')
  if (slash <= 0) return null
  const name = rest.slice(0, slash)
  const sub = rest.slice(slash + 1)
  if (!sub.endsWith('.dart')) return null
  const dir = packages.get(name)
  if (dir === undefined) return null
  const libDir = dir ? `${dir}/lib` : 'lib'
  const candidate = path.posix.normalize(path.posix.join(libDir, sub))
  return indexed.has(candidate) ? candidate : null
}

/**
 * 建立 Elixir 模块名 → 文件索引：使用 defmodule 符号（覆盖一个文件内
 * 多个模块、嵌套命名与 umbrella 布局）；同名模块取字典序最小文件，
 * 保证确定性。
 * @param {Array<{path:string, lang:string, symbols?:Array}>} files - 索引文件条目。
 * @returns {Map<string,string>} 模块名 → 文件相对路径。
 */
function buildElixirModules(files) {
  const modules = new Map()
  for (const file of files) {
    if (file.lang !== 'elixir') continue
    for (const symbol of file.symbols ?? []) {
      if (symbol?.kind !== 'class' || typeof symbol.name !== 'string') continue
      if (!/^[A-Z][\w.]*$/.test(symbol.name)) continue
      const existing = modules.get(symbol.name)
      if (existing === undefined || file.path < existing) modules.set(symbol.name, file.path)
    }
  }
  return modules
}

/**
 * 建立 GDScript 全局类名（`class_name`）→ 文件索引：`extends Base` 只写
 * 类名，需按全局注册名解析；同名类取字典序最小文件，保证确定性。
 * @param {Array<{path:string, lang:string, symbols?:Array<{name?:string, globalName?:boolean}>}>} files
 *   索引文件条目。
 * @returns {Map<string,string>} 全局类名 → 文件相对路径。
 */
function buildGdscriptClasses(files) {
  const classes = new Map()
  for (const file of files) {
    if (file.lang !== 'gdscript') continue
    for (const symbol of file.symbols ?? []) {
      if (symbol?.globalName !== true || typeof symbol.name !== 'string') continue
      const existing = classes.get(symbol.name)
      if (existing === undefined || file.path < existing) classes.set(symbol.name, file.path)
    }
  }
  return classes
}

/**
 * 建立 Fortran 模块名（小写，语言大小写不敏感）→ 文件索引：使用
 * `module` 符号（模块名与文件名无约定），同名模块取字典序最小文件，
 * 保证确定性。
 * @param {Array<{path:string, lang:string, symbols?:Array}>} files - 索引文件条目。
 * @returns {Map<string,string>} 小写模块名 → 文件相对路径。
 */
function buildFortranModules(files) {
  const modules = new Map()
  for (const file of files) {
    if (file.lang !== 'fortran') continue
    for (const symbol of file.symbols ?? []) {
      if (symbol?.kind !== 'class' || typeof symbol.name !== 'string') continue
      const key = symbol.name.toLowerCase()
      const existing = modules.get(key)
      if (existing === undefined || file.path < existing) modules.set(key, file.path)
    }
  }
  return modules
}

/**
 * 解析 Fortran `use`：模块名大小写不敏感；标准库/第三方模块未在索引中
 * 声明，返回 null（不建边）。
 * @param {string} specifier - 模块名。
 * @param {Map<string,string>} modules - 小写模块名 → 文件。
 * @returns {string|null} 命中文件；外部/无法解析返回 null。
 */
function resolveFortranUse(specifier, modules) {
  if (typeof specifier !== 'string') return null
  return modules.get(specifier.toLowerCase()) ?? null
}

/**
 * 建立 F# 模块/命名空间 → 文件索引：登记 namespace/module 符号名，以及
 * 「父命名空间.模块名」组合名，使 `open Demo.Core.Math` 能命中 `module Math`；
 * 同名取字典序最小文件，保证确定性。
 * @param {Array<{path:string, lang:string, symbols?:Array}>} files - 索引文件条目。
 * @returns {Map<string,string>} 模块/命名空间名 → 文件相对路径。
 */
function buildFsharpModules(files) {
  const modules = new Map()
  /**
   * 登记一个模块名（同键取字典序最小文件）。
   * @param {string} name - 模块/命名空间名。
   * @param {string} filePath - 文件相对路径。
   * @returns {void}
   */
  const set = (name, filePath) => {
    if (!name) return
    const existing = modules.get(name)
    if (existing === undefined || filePath < existing) modules.set(name, filePath)
  }
  for (const file of files) {
    if (file.lang !== 'fsharp') continue
    for (const symbol of file.symbols ?? []) {
      if (symbol?.kind !== 'class' || typeof symbol.name !== 'string') continue
      if (!/^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*$/.test(symbol.name)) continue
      set(symbol.name, file.path)
      if (typeof symbol.parent === 'string' && symbol.parent !== '') {
        set(`${symbol.parent}.${symbol.name}`, file.path)
      }
    }
  }
  return modules
}

/**
 * 解析 F# `open`：精确匹配，未命中时逐段去掉末段回退（`open A.B` 可命中
 * 命名空间 `A`）；外部命名空间返回 null。
 * @param {string} specifier - 点分命名空间/模块名。
 * @param {Map<string,string>} modules - 模块名 → 文件。
 * @returns {string|null} 命中文件；外部/无法解析返回 null。
 */
function resolveFsharpModule(specifier, modules) {
  if (typeof specifier !== 'string') return null
  let current = specifier.trim()
  if (!/^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*$/.test(current)) return null
  while (current !== '') {
    const hit = modules.get(current)
    if (hit) return hit
    const cut = current.lastIndexOf('.')
    if (cut < 0) break
    current = current.slice(0, cut)
  }
  return null
}

/**
 * 建立 Perl 模块加载根：任意层级的 `lib/` 目录（含 `blib/lib` 的上一级
 * `lib`），最后回退项目根；按深度、字典序排序保证确定性。
 * @param {Iterable<string>} paths - 已索引文件相对路径。
 * @returns {string[]} 加载根（末项为项目根 ''）。
 */
function buildPerlRoots(paths) {
  const roots = new Set()
  for (const rel of paths) {
    if (!/\.(?:pm|pl|t)$/.test(rel)) continue
    const segments = rel.split('/').slice(0, -1)
    for (let i = 0; i < segments.length; i++) {
      if (segments[i] === 'lib') roots.add(segments.slice(0, i + 1).join('/'))
    }
  }
  return [
    ...[...roots].filter(root => root !== '')
      .sort((a, b) => dirDepth(a) - dirDepth(b) || a.localeCompare(b)),
    '',
  ]
}

/**
 * 解析 Perl 引用：`Foo::Bar` 换算 `Foo/Bar.pm`（再试 `.pl`）在每个
 * `lib/` 根与项目根下查找；`./x.pl` 按引用文件目录解析；`Foo/Bar.pm`
 * 形式按各加载根解析。外部 CPAN 模块不建边。
 * @param {string} fromRel - 引用方文件相对路径。
 * @param {string} specifier - 模块名或路径。
 * @param {string[]} roots - 加载根（末项为 ''）。
 * @param {Set<string>} indexed - 已索引文件集合。
 * @returns {string|null} 命中文件；外部/无法解析返回 null。
 */
function resolvePerlSpecifier(fromRel, specifier, roots, indexed) {
  if (typeof specifier !== 'string') return null
  const raw = specifier.trim()
  if (raw === '') return null
  if (raw.startsWith('.')) {
    // Perl 的 `require "./x.pl"` 相对进程工作目录（通常项目根），
    // 再回退脚本目录，两种布局都能命中
    const scriptDir = path.posix.dirname(fromRel)
    const bases = ['']
    if (scriptDir !== '.') bases.push(scriptDir)
    for (const base of bases) {
      const target = path.posix.normalize(path.posix.join(base, raw))
      if (target === '..' || target.startsWith('../')) continue
      for (const candidate of [target, `${target}.pl`, `${target}.pm`]) {
        if (indexed.has(candidate)) return candidate
      }
    }
    return null
  }
  const modulePath = raw.includes('::')
    ? raw.replace(/::/g, '/')
    : raw
  if (!/^[A-Za-z_][\w/.-]*$/.test(modulePath)) return null
  for (const root of roots) {
    const prefix = root === '' ? '' : `${root}/`
    for (const suffix of ['.pm', '.pl', '']) {
      const candidate = path.posix.normalize(`${prefix}${modulePath}${suffix}`)
      if (indexed.has(candidate)) return candidate
    }
  }
  return null
}

/**
 * 解析 Tcl `source` 路径：先按项目根、再按引用文件目录，尝试原路径与
 * 补 `.tcl`；越出项目与外部路径不建边。
 * @param {string} fromRel - 引用方文件相对路径。
 * @param {string} specifier - source 路径。
 * @param {Set<string>} indexed - 已索引文件集合。
 * @returns {string|null} 命中文件；外部/无法解析返回 null。
 */
function resolveTclSource(fromRel, specifier, indexed) {
  if (typeof specifier !== 'string') return null
  const raw = specifier.trim().replace(/\\/g, '/')
  if (raw === '' || (!raw.startsWith('.') && !/\.tcl$/.test(raw))) return null
  const scriptDir = path.posix.dirname(fromRel)
  const bases = ['']
  if (scriptDir !== '.') bases.push(scriptDir)
  for (const base of bases) {
    const target = path.posix.normalize(path.posix.join(base, raw))
    if (target === '..' || target.startsWith('../')) continue
    for (const candidate of [target, `${target}.tcl`]) {
      if (indexed.has(candidate)) return candidate
    }
  }
  return null
}

/**
 * 解析 Nix 文件引用：相对路径按引用文件目录归一，尝试原路径、补 `.nix`
 * 与目录下的 `default.nix`；绝对路径、`<nixpkgs>` 搜索路径与越出项目的
 * 路径不建边。
 * @param {string} fromRel - 引用方文件相对路径。
 * @param {string} specifier - 路径字面量。
 * @param {Set<string>} indexed - 已索引文件集合。
 * @returns {string|null} 命中文件；外部/无法解析返回 null。
 */
function resolveNixPath(fromRel, specifier, indexed) {
  if (typeof specifier !== 'string') return null
  const raw = specifier.trim()
  if (!raw.startsWith('.')) return null
  const base = path.posix.dirname(fromRel)
  const target = path.posix.normalize(path.posix.join(base, raw))
  if (target === '..' || target.startsWith('../') || target === '.') return null
  for (const candidate of [target, `${target}.nix`, `${target}/default.nix`]) {
    if (indexed.has(candidate)) return candidate
  }
  return null
}

/**
 * 建立 Ada 单元名（小写）→ 文件索引。GNAT 约定文件名用连字符表示子单元
 * （`Parent-Child.ads` ↔ `Parent.Child`），也接受目录形式
 * （`src/parent/child.ads` ↔ `Parent.Child`，源根不限）；同一单元同时存在
 * spec 与 body 时优先 `.ads`。目录形式另存后缀表，只作精确键的兜底，
 * 避免任意源根下的同名单元覆盖真实单元。
 * @param {Array<{path:string, lang:string}>} files - 索引文件条目。
 * @returns {{units:Map<string,{spec?:string, body?:string}>,
 *   suffixes:Map<string,{spec?:string, body?:string}>}} 精确键与后缀键索引。
 */
function buildAdaUnits(files) {
  /** 写入一个单元名槽位（同名取字典序最小的文件，保证确定性）。 */
  const register = (map, key, filePath, isSpec) => {
    if (!key) return
    const entry = map.get(key) ?? {}
    if (isSpec) {
      if (!entry.spec || filePath < entry.spec) entry.spec = filePath
    } else if (!entry.body || filePath < entry.body) {
      entry.body = filePath
    }
    map.set(key, entry)
  }
  const units = new Map()
  const suffixes = new Map()
  for (const file of files) {
    if (file.lang !== 'ada' || typeof file.path !== 'string') continue
    const base = path.posix.basename(file.path)
    const dot = base.lastIndexOf('.')
    const stem = dot > 0 ? base.slice(0, dot) : base
    if (!/^[A-Za-z_][\w.-]*$/.test(stem)) continue
    const isSpec = file.path.toLowerCase().endsWith('.ads')
    // GNAT 连字符文件名 → 点分子单元名（与所在目录无关）
    register(units, stem.toLowerCase().replace(/-/g, '.'), file.path, isSpec)
    // 目录形式（src/parent/child.ads）→ parent.child；去掉前导段后进后缀表
    const parts = file.path.slice(0, file.path.lastIndexOf('.')).split('/')
    if (parts.length < 2) continue
    for (let drop = 0; drop < parts.length; drop++) {
      const key = parts.slice(drop).join('.').toLowerCase()
      register(drop === 0 ? units : suffixes, key, file.path, isSpec)
    }
  }
  return { units, suffixes }
}

/**
 * 解析 Ada `with` 单元名：大小写不敏感，spec 优先于 body；未索引的外部
 * 单元（标准库/第三方 crate）返回 null。
 * @param {string} specifier - `with` 后的单元名（可点分）。
 * @param {{units:Map<string,{spec?:string, body?:string}>,
 *   suffixes:Map<string,{spec?:string, body?:string}>}} adaUnits - 单元索引。
 * @returns {string|null} 命中文件；外部/无法解析返回 null。
 */
function resolveAdaUnit(specifier, adaUnits) {
  if (typeof specifier !== 'string') return null
  const key = specifier.trim().toLowerCase()
  if (!/^[a-z][\w.]*$/.test(key)) return null
  const entry = adaUnits.units.get(key) ?? adaUnits.suffixes.get(key)
  return entry?.spec ?? entry?.body ?? null
}

/**
 * 建立 Object Pascal 单元名（小写，语言大小写不敏感）→ 文件索引：Delphi
 * 要求 unit 名与文件名一致，因此按文件名主干登记（`.pas`/`.pp`/`.lpr`），
 * 同名取字典序最小文件，保证确定性。
 * @param {Array<{path:string, lang:string}>} files - 索引文件条目。
 * @returns {Map<string,string>} 小写单元名 → 文件相对路径。
 */
function buildPascalUnits(files) {
  const units = new Map()
  for (const file of files) {
    if (file.lang !== 'pascal') continue
    const base = path.posix.basename(file.path)
    const dot = base.lastIndexOf('.')
    const stem = dot > 0 ? base.slice(0, dot) : base
    if (!/^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*$/.test(stem)) continue
    const key = stem.toLowerCase()
    const existing = units.get(key)
    if (existing === undefined || file.path < existing) units.set(key, file.path)
  }
  return units
}

/**
 * 解析 Object Pascal `uses`：`Unit in 'path.pas'` 等路径形式先按项目根、
 * 再按引用文件目录解析并补 `.pas`/`.pp`/`.lpr`；纯单元名按小写映射查找。
 * 未索引的外部单元返回 null。
 * @param {string} fromRel - 引用方文件相对路径。
 * @param {string} specifier - 单元名或路径。
 * @param {Map<string,string>} units - 小写单元名 → 文件。
 * @param {Set<string>} indexed - 已索引文件集合。
 * @returns {string|null} 命中文件；外部/无法解析返回 null。
 */
function resolvePascalUnit(fromRel, specifier, units, indexed) {
  if (typeof specifier !== 'string') return null
  const raw = specifier.trim().replace(/\\/g, '/')
  if (raw === '') return null
  if (raw.startsWith('.') || raw.includes('/')) {
    const scriptDir = path.posix.dirname(fromRel)
    const bases = ['']
    if (scriptDir !== '.') bases.push(scriptDir)
    for (const base of bases) {
      const target = path.posix.normalize(path.posix.join(base, raw))
      if (target === '..' || target.startsWith('../')) continue
      for (const candidate of [target, `${target}.pas`, `${target}.pp`, `${target}.lpr`]) {
        if (indexed.has(candidate)) return candidate
      }
    }
    return null
  }
  if (!/^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*$/.test(raw)) return null
  return units.get(raw.toLowerCase()) ?? null
}

/**
 * 建立 Lua `require` 的加载根：任意层级的 `lua/` 目录（Neovim 插件布局），
 * 最后回退项目根；按深度、字典序排序保证确定性。
 * @param {Iterable<string>} paths - 已索引文件相对路径。
 * @returns {string[]} 加载根（末项为项目根 ''）。
 */
function buildLuaRoots(paths) {
  const roots = new Set()
  for (const rel of paths) {
    if (!rel.endsWith('.lua')) continue
    const segments = rel.split('/').slice(0, -1)
    for (let i = 0; i < segments.length; i++) {
      if (segments[i] === 'lua') roots.add(segments.slice(0, i + 1).join('/'))
    }
  }
  return [
    ...[...roots].sort((a, b) => dirDepth(a) - dirDepth(b) || a.localeCompare(b)),
    '',
  ]
}

/**
 * 解析 Lua `require("mod")`：点分模块名按 Lua 语义换算为路径分隔，在
 * `lua/` 根与项目根下尝试 `<mod>.lua` 与 `<mod>/init.lua`；外部模块返回 null。
 * @param {string} specifier - require 的模块名（`my.mod` 或 `my/mod`）。
 * @param {string[]} roots - 加载根（含 ''）。
 * @param {Set<string>} indexed - 已索引文件集合。
 * @returns {string|null} 命中文件；外部/无法解析返回 null。
 */
function resolveLuaSpecifier(specifier, roots, indexed) {
  if (typeof specifier !== 'string') return null
  const raw = specifier.trim()
  if (raw === '' || raw.startsWith('/') || raw.split('/').includes('..')) return null
  const cleaned = raw.replace(/\./g, '/')
  if (!/^[\w\-/]+$/.test(cleaned)) return null
  for (const root of roots) {
    const base = root === '' ? cleaned : `${root}/${cleaned}`
    for (const candidate of [`${base}.lua`, `${base}/init.lua`]) {
      const normalized = path.posix.normalize(candidate)
      if (indexed.has(normalized)) return normalized
    }
  }
  return null
}

/**
 * 解析 Zig `@import("x.zig")`：Zig 的路径导入相对于引用文件所在目录，
 * 归一化后必须落在项目内且命中已索引文件。包名导入（`std`/`builtin`/
 * `root`/构建注入的模块名）不以 `.zig` 结尾，按外部模块处理。
 * @param {string} fromRel - 引用方文件相对路径。
 * @param {string} specifier - `@import` 的字符串参数。
 * @param {Set<string>} indexed - 已索引文件集合。
 * @returns {string|null} 命中文件；外部/无法解析返回 null。
 */
function resolveZigSpecifier(fromRel, specifier, indexed) {
  if (typeof specifier !== 'string') return null
  const raw = specifier.trim()
  if (!raw.endsWith('.zig') || raw.startsWith('/') || raw.includes('\\')) return null
  const base = path.posix.join(path.posix.dirname(fromRel), raw)
  const normalized = path.posix.normalize(base)
  if (normalized.startsWith('../') || normalized === '..') return null
  return indexed.has(normalized) ? normalized : null
}

/**
 * 建立 Gleam 模块的源根：任意层级名为 `src`/`test` 的目录（monorepo
 * 子包亦可），最后回退项目根；按深度、字典序排序保证确定性。
 * @param {Iterable<string>} paths - 已索引文件相对路径。
 * @returns {string[]} 源根（末项为项目根 ''）。
 */
function buildGleamRoots(paths) {
  const roots = new Set()
  for (const rel of paths) {
    if (!rel.endsWith('.gleam')) continue
    const segments = rel.split('/').slice(0, -1)
    for (let i = 0; i < segments.length; i++) {
      if (segments[i] === 'src' || segments[i] === 'test') {
        roots.add(segments.slice(0, i + 1).join('/'))
      }
    }
  }
  return [
    ...[...roots].sort((a, b) => dirDepth(a) - dirDepth(b) || a.localeCompare(b)),
    '',
  ]
}

/**
 * 解析 Gleam `import package/module`：模块路径在 `src/`/`test/` 源根与
 * 项目根下映射为 `<module>.gleam`；外部包（如 `gleam/io`）返回 null。
 * @param {string} specifier - 模块路径（`my_app/user`）。
 * @param {string[]} roots - 源根（含 ''）。
 * @param {Set<string>} indexed - 已索引文件集合。
 * @returns {string|null} 命中文件；外部/无法解析返回 null。
 */
function resolveGleamSpecifier(specifier, roots, indexed) {
  if (typeof specifier !== 'string') return null
  const raw = specifier.trim()
  if (raw === '' || raw.startsWith('/') || raw.includes('..') || raw.includes('\\')) return null
  if (!/^[a-z][\w/]*$/.test(raw)) return null
  for (const root of roots) {
    const base = root === '' ? raw : `${root}/${raw}`
    const candidate = path.posix.normalize(`${base}.gleam`)
    if (indexed.has(candidate)) return candidate
  }
  return null
}

/**
 * 解析 Shell 的 `source path` / `. path`：先按引用脚本所在目录、再按
 * 项目根尝试原路径与 `.sh`/`.bash` 后缀（同目录 source 是脚本最常见写法）。
 * 绝对路径、上跳越界与含反斜杠的路径不建边。
 * @param {string} fromRel - 引用方文件相对路径。
 * @param {string} specifier - source 的参数（已去引号）。
 * @param {Set<string>} indexed - 已索引文件集合。
 * @returns {string|null} 命中文件；外部/无法解析返回 null。
 */
function resolveShellSpecifier(fromRel, specifier, indexed) {
  if (typeof specifier !== 'string') return null
  const raw = specifier.trim()
  if (raw === '' || raw.startsWith('/') || raw.startsWith('-') || raw.includes('\\')) return null
  for (const base of [path.posix.dirname(fromRel), '']) {
    const joined = path.posix.normalize(path.posix.join(base, raw))
    if (joined.startsWith('..') || joined === '..') continue
    for (const candidate of [joined, `${joined}.sh`, `${joined}.bash`]) {
      if (indexed.has(candidate)) return candidate
    }
  }
  return null
}

/**
 * 解析 R 包 NAMESPACE 的导出声明。
 * 支持 `export(a, b)` / `exportClasses(...)` / `exportMethods(...)` /
 * `S3method(generic, class[, method])`；`exportPattern(...)` 是动态导出，
 * 无法静态展开，标记 dynamic 供调用方回退。
 * @param {string} text - NAMESPACE 内容。
 * @returns {{names:Set<string>, dynamic:boolean}} 导出名与动态导出标记。
 */
function parseRNamespace(text) {
  const names = new Set()
  let dynamic = false
  for (const raw of text.split('\n')) {
    const line = raw.replace(/#.*$/, '').trim()
    if (line === '') continue
    const call = /^(export|exportClasses|exportMethods|S3method|exportPattern)\s*\((.*)\)\s*$/.exec(line)
    if (!call) continue
    const kind = call[1]
    const args = call[2].split(',')
      .map(arg => arg.trim().replace(/^["']|["']$/g, ''))
      .filter(Boolean)
    if (kind === 'exportPattern') { dynamic = true; continue }
    if (kind === 'S3method') {
      if (args.length >= 3) names.add(args[2])
      else if (args.length === 2) names.add(`${args[0]}.${args[1]}`)
      continue
    }
    for (const name of args) names.add(name)
  }
  return { names, dynamic }
}

/**
 * 按 NAMESPACE 收紧 R 符号的 exported 标记。
 * 无 NAMESPACE 或存在 `exportPattern`（动态导出）时保持既有约定
 * （`.` 前缀私有），避免把无法静态判定的导出全部标成未导出。
 * @param {object[]} files - 索引文件条目。
 * @param {string|undefined} text - NAMESPACE 内容。
 * @returns {void}
 */
function applyRNamespaceExports(files, text) {
  if (typeof text !== 'string') return
  const { names, dynamic } = parseRNamespace(text)
  if (dynamic) return
  for (const file of files) {
    if (file.lang !== 'r' || !Array.isArray(file.symbols)) continue
    file.symbols = file.symbols.map(symbol => {
      if (typeof symbol?.name !== 'string') return symbol
      // 方法经类/泛型访问，不是包导出；NAMESPACE 也不导出方法本体
      if (symbol.kind === 'method') return { ...symbol, exported: false }
      return { ...symbol, exported: names.has(symbol.name) && !symbol.name.startsWith('.') }
    })
  }
}

/**
 * 解析 R 的 `source("path")`：先按引用文件目录、再按项目根尝试原路径与
 * `.R`/`.r` 后缀；绝对路径与越界路径不建边。
 * @param {string} fromRel - 引用方文件相对路径。
 * @param {string} specifier - source 的参数（已去引号）。
 * @param {Set<string>} indexed - 已索引文件集合。
 * @returns {string|null} 命中文件；外部/无法解析返回 null。
 */
function resolveRSpecifier(fromRel, specifier, indexed) {
  if (typeof specifier !== 'string') return null
  const raw = specifier.trim()
  if (raw === '' || raw.startsWith('/') || raw.includes('\\')) return null
  for (const base of [path.posix.dirname(fromRel), '']) {
    const joined = path.posix.normalize(path.posix.join(base, raw))
    if (joined.startsWith('..') || joined === '..') continue
    for (const candidate of [joined, `${joined}.R`, `${joined}.r`]) {
      if (indexed.has(candidate)) return candidate
    }
  }
  return null
}

/**
 * 解析 Julia 的 `include("path")`：路径恒相对引用文件（Julia 的 include
 * 语义），归一后必须落在项目内；无扩展名时追加 `.jl` 再试。
 * @param {string} fromRel - 引用方文件相对路径。
 * @param {string} specifier - include 的参数（已去引号）。
 * @param {Set<string>} indexed - 已索引文件集合。
 * @returns {string|null} 命中文件；外部/无法解析返回 null。
 */
function resolveJuliaInclude(fromRel, specifier, indexed) {
  if (typeof specifier !== 'string') return null
  const raw = specifier.trim()
  if (raw === '' || raw.startsWith('/') || raw.includes('\\')) return null
  const joined = path.posix.normalize(path.posix.join(path.posix.dirname(fromRel), raw))
  if (joined.startsWith('..') || joined === '..') return null
  for (const candidate of [joined, `${joined}.jl`]) {
    if (indexed.has(candidate)) return candidate
  }
  return null
}

/**
 * 建立 Nim 模块的搜索根：任意层级名为 `src` 的目录（Nim 常见布局），
 * 最后回退项目根；按深度、字典序排序保证确定性。
 * @param {Iterable<string>} paths - 已索引文件相对路径。
 * @returns {string[]} 搜索根（末项为项目根 ''）。
 */
function buildNimRoots(paths) {
  const roots = new Set()
  for (const rel of paths) {
    if (!rel.endsWith('.nim') && !rel.endsWith('.nims')) continue
    const segments = rel.split('/').slice(0, -1)
    for (let i = 0; i < segments.length; i++) {
      if (segments[i] === 'src') roots.add(segments.slice(0, i + 1).join('/'))
    }
  }
  return [
    ...[...roots].sort((a, b) => dirDepth(a) - dirDepth(b) || a.localeCompare(b)),
    '',
  ]
}

/**
 * 解析 Nim 的 `import`/`include` 模块：先按引用文件目录（相对导入），
 * 再经每个 `src/` 根与项目根映射为 `<module>.nim`/`.nims`；`std/` 与
 * 外部包不建边。
 * @param {string} fromRel - 引用方文件相对路径。
 * @param {string} specifier - 模块路径（`utils/helpers` 或 `./local`）。
 * @param {string[]} roots - 搜索根（含 ''）。
 * @param {Set<string>} indexed - 已索引文件集合。
 * @returns {string|null} 命中文件；外部/无法解析返回 null。
 */
function resolveNimSpecifier(fromRel, specifier, roots, indexed) {
  if (typeof specifier !== 'string') return null
  const raw = specifier.trim()
  if (raw === '' || raw.startsWith('/') || raw.includes('\\') || raw.startsWith('std/')) return null
  for (const base of [path.posix.dirname(fromRel), ...roots]) {
    const joined = path.posix.normalize(path.posix.join(base, raw))
    if (joined.startsWith('..') || joined === '..') continue
    for (const candidate of [`${joined}.nim`, `${joined}.nims`]) {
      if (indexed.has(candidate)) return candidate
    }
  }
  return null
}

/**
 * 解析 Elixir 模块引用：alias/import/require/use 的点分模块名精确匹配
 * 仓库内 defmodule 或 `lib/` 布局文件；外部依赖返回 null。
 * @param {string} specifier - 点分模块名（如 MyApp.Repo）。
 * @param {Map<string,string>} modules - 模块名索引。
 * @returns {string|null} 命中文件；外部/无法解析返回 null。
 */
function resolveElixirSpecifier(specifier, modules) {
  if (typeof specifier !== 'string' || !/^[A-Z][\w.]*$/.test(specifier)) return null
  return modules.get(specifier) ?? null
}

/**
 * 建立 OCaml 模块名 → 候选文件索引：OCaml 模块名由文件名决定（首字母
 * 大写），同名实现/接口按 `.ml` 优先、再字典序排序，保证确定性；解析时
 * 再按与引用文件的目录亲缘度选最近者。
 * @param {Array<{path:string, lang:string}>} files - 索引文件条目。
 * @returns {Map<string,string[]>} 模块名 → 候选文件列表。
 */
function buildOcamlModules(files) {
  const modules = new Map()
  for (const file of files) {
    if (file.lang !== 'ocaml') continue
    const base = path.posix.basename(file.path)
    const stem = base.slice(0, base.lastIndexOf('.'))
    if (!/^[A-Za-z_][\w']*$/.test(stem) || stem === '') continue
    const name = stem[0].toUpperCase() + stem.slice(1)
    const list = modules.get(name)
    if (list) list.push(file.path)
    else modules.set(name, [file.path])
  }
  for (const list of modules.values()) {
    list.sort((a, b) => {
      const aMli = a.endsWith('.mli')
      const bMli = b.endsWith('.mli')
      if (aMli !== bMli) return aMli ? 1 : -1
      return a.localeCompare(b)
    })
  }
  return modules
}

/**
 * 计算两个文件共享的目录深度（共同祖先目录层数）。
 * @param {string} a - 文件相对路径。
 * @param {string} b - 文件相对路径。
 * @returns {number} 共享目录层数。
 */
function commonDirDepth(a, b) {
  const as = a.split('/').slice(0, -1)
  const bs = b.split('/').slice(0, -1)
  let depth = 0
  while (depth < as.length && depth < bs.length && as[depth] === bs[depth]) depth++
  return depth
}

/**
 * 解析 OCaml `open`/`include`/模块别名：取点分名的首段模块名，在候选
 * 文件中选与引用文件共享目录最深者（同库优先），并列时保持 `.ml` 优先
 * 与字典序；外部库返回 null。
 * @param {string} specifier - 模块名（如 Foo 或 Foo.Bar）。
 * @param {string} fromRel - 引用方文件相对路径。
 * @param {Map<string,string[]>} modules - 模块名 → 候选文件列表。
 * @returns {string|null} 命中文件；外部/无法解析返回 null。
 */
function resolveOcamlSpecifier(specifier, fromRel, modules) {
  if (typeof specifier !== 'string') return null
  const head = specifier.split('.')[0]
  if (!/^[A-Z][\w']*$/.test(head)) return null
  const candidates = modules.get(head)
  if (!candidates || candidates.length === 0) return null
  let best = candidates[0]
  let bestDepth = commonDirDepth(fromRel, best)
  for (const candidate of candidates.slice(1)) {
    const depth = commonDirDepth(fromRel, candidate)
    if (depth > bestDepth) {
      best = candidate
      bestDepth = depth
    }
  }
  return best
}

/**
 * 从 `*.cabal` 清单提取 `hs-source-dirs` 目录（可逗号分隔与缩进续行），
 * 相对清单所在目录归一；用于自定义源码目录的 Haskell 模块解析。
 * @param {Record<string,string>} manifestTexts - 清单路径 → 内容。
 * @returns {Set<string>} 源码目录集合（项目根为 ''）。
 */
function cabalSourceDirs(manifestTexts) {
  const roots = new Set()
  for (const [rel, text] of Object.entries(manifestTexts)) {
    if (!rel.endsWith('.cabal')) continue
    const base = path.posix.dirname(rel) === '.' ? '' : path.posix.dirname(rel)
    const lines = text.split(/\r?\n/)
    for (let i = 0; i < lines.length; i++) {
      const m = /^\s*hs-source-dirs\s*:\s*(.*)$/.exec(lines[i])
      if (!m) continue
      let value = m[1]
      for (let j = i + 1; j < lines.length; j++) {
        if (/^\s+\S/.test(lines[j]) && !/^\s*[a-z][\w-]*\s*:/.test(lines[j])) {
          value += `, ${lines[j].trim()}`
        } else {
          break
        }
      }
      for (const part of value.split(',')) {
        const dir = part.trim()
        if (!dir) continue
        const joined = path.posix.normalize(path.posix.join(base || '.', dir))
        roots.add(joined === '.' ? '' : joined)
      }
    }
  }
  return roots
}

/**
 * 建立 Haskell 模块搜索根：任意层级的 `src/`/`app/`/`lib/`/`test/` 目录
 * （GHC/cabal 常见的 source-dirs）、cabal `hs-source-dirs` 声明目录，最后
 * 回退项目根；按深度、字典序排序保证确定性。
 * @param {Iterable<string>} paths - 已索引文件相对路径。
 * @param {Iterable<string>} [extraRoots] - 额外搜索根（如 cabal 声明）。
 * @returns {string[]} 搜索根（末项为项目根 ''）。
 */
function buildHaskellRoots(paths, extraRoots = []) {
  const roots = new Set(extraRoots)
  for (const rel of paths) {
    if (!rel.endsWith('.hs') && !rel.endsWith('.lhs')) continue
    const segments = rel.split('/').slice(0, -1)
    for (let i = 0; i < segments.length; i++) {
      if (segments[i] === 'src' || segments[i] === 'app'
        || segments[i] === 'lib' || segments[i] === 'test') {
        roots.add(segments.slice(0, i + 1).join('/'))
      }
    }
  }
  return [
    ...[...roots].filter(root => root !== '')
      .sort((a, b) => dirDepth(a) - dirDepth(b) || a.localeCompare(b)),
    '',
  ]
}

/**
 * 解析 Solidity 相对 import：按引用文件目录尝试原路径与补 `.sol`；
 * 非相对路径（npm/`hardhat/…` 等外部依赖）不建边。
 * @param {string} fromRel - 引用方文件相对路径。
 * @param {string} specifier - import 路径。
 * @param {Set<string>} indexed - 已索引文件集合。
 * @returns {string|null} 命中文件；外部/无法解析返回 null。
 */
function resolveSolidityImport(fromRel, specifier, indexed) {
  if (typeof specifier !== 'string') return null
  const raw = specifier.trim()
  if (!raw.startsWith('.') || raw.includes('\\')) return null
  const base = path.posix.dirname(fromRel)
  for (const candidate of [raw, `${raw}.sol`]) {
    const joined = path.posix.normalize(path.posix.join(base, candidate))
    if (indexed.has(joined)) return joined
  }
  return null
}

/**
 * 解析 PowerShell 的 `using module` / `Import-Module` / dot-source 路径：
 * 反斜杠归一后按引用文件目录解析，尝试原路径、`.ps1`/`.psm1`/`.psd1`
 * 后缀与模块目录形式（`Foo/Foo.psm1`）；纯模块名与外部路径不建边。
 * @param {string} fromRel - 引用方文件相对路径。
 * @param {string} specifier - 脚本/模块路径。
 * @param {Set<string>} indexed - 已索引文件集合。
 * @returns {string|null} 命中文件；外部/无法解析返回 null。
 */
function resolvePowershellModule(fromRel, specifier, indexed) {
  if (typeof specifier !== 'string') return null
  const raw = specifier.trim().replace(/\\/g, '/')
  const bareScript = /\.(?:ps1|psm1|psd1)$/i.test(raw)
  if (raw === '' || (!raw.startsWith('.') && !raw.includes('/') && !bareScript)) return null
  const base = path.posix.dirname(fromRel)
  const target = path.posix.normalize(path.posix.join(base, raw))
  if (target === '..' || target.startsWith('../') || target === '.') return null
  const name = path.posix.basename(target)
  const candidates = [target, `${target}.ps1`, `${target}.psm1`, `${target}.psd1`]
  if (!name.includes('.')) candidates.push(`${target}/${name}.psm1`, `${target}/${name}.psd1`)
  for (const candidate of candidates) {
    if (indexed.has(candidate)) return candidate
  }
  return null
}

/**
 * 解析 Terraform 本地模块：`source = "./modules/x"` 按引用文件目录归一，
 * 优先 `<dir>/main.tf`，否则取该目录字典序最小的 `.tf`；外部（registry/
 * git）与插值路径不建边。
 * @param {string} fromRel - 引用方文件相对路径。
 * @param {string} specifier - module source 路径。
 * @param {Set<string>} indexed - 已索引文件集合。
 * @returns {string|null} 命中文件；外部/无法解析返回 null。
 */
function resolveHclModule(fromRel, specifier, indexed) {
  if (typeof specifier !== 'string') return null
  const raw = specifier.trim()
  if (!raw.startsWith('.') || raw.includes('\\') || raw.includes('${')) return null
  const base = path.posix.dirname(fromRel)
  const target = path.posix.normalize(path.posix.join(base, raw))
  if (target === '..' || target.startsWith('../')) return null
  const main = path.posix.join(target, 'main.tf')
  if (indexed.has(main)) return main
  const matches = []
  for (const rel of indexed) {
    if (rel.endsWith('.tf') && path.posix.dirname(rel) === target) matches.push(rel)
  }
  matches.sort()
  return matches[0] ?? null
}

/**
 * 建立 Clojure 命名空间搜索根：任意层级的 `src/` 与 `test/` 目录，
 * 最后回退项目根；按深度、字典序排序保证确定性。
 * @param {Iterable<string>} paths - 已索引文件相对路径。
 * @returns {string[]} 搜索根（末项为项目根 ''）。
 */
function buildClojureRoots(paths) {
  const roots = new Set()
  for (const rel of paths) {
    if (!/\.(?:clj|cljs|cljc)$/.test(rel)) continue
    const segments = rel.split('/').slice(0, -1)
    for (let i = 0; i < segments.length; i++) {
      if (segments[i] === 'src' || segments[i] === 'test') {
        roots.add(segments.slice(0, i + 1).join('/'))
      }
    }
  }
  return [
    ...[...roots].filter(root => root !== '')
      .sort((a, b) => dirDepth(a) - dirDepth(b) || a.localeCompare(b)),
    '',
  ]
}

/**
 * 解析 Clojure 命名空间引用：点分名换算为目录路径，在每个 `src/`/`test/`
 * 根与项目根下尝试与引用文件同类扩展的 `.clj`/`.cljc`/`.cljs`；外部
 * 命名空间返回 null。
 * @param {string} specifier - 命名空间（如 app.util）。
 * @param {string} fromRel - 引用方文件相对路径。
 * @param {string[]} roots - 搜索根（含 ''）。
 * @param {Set<string>} indexed - 已索引文件集合。
 * @returns {string|null} 命中文件；外部/无法解析返回 null。
 */
function resolveClojureSpecifier(specifier, fromRel, roots, indexed) {
  if (typeof specifier !== 'string' || !/^[a-z][\w.-]*$/.test(specifier)) return null
  const rel = specifier.replace(/\./g, '/')
  const own = path.posix.extname(fromRel)
  const exts = own === '.cljs'
    ? ['.cljs', '.cljc', '.clj']
    : own === '.cljc' ? ['.cljc', '.clj', '.cljs'] : ['.clj', '.cljc', '.cljs']
  for (const base of roots) {
    for (const ext of exts) {
      const candidate = base === '' ? `${rel}${ext}` : `${base}/${rel}${ext}`
      if (indexed.has(candidate)) return candidate
    }
  }
  return null
}

/**
 * 建立 Erlang include 搜索根：任意层级的 `src/` 与 `include/` 目录，
 * 最后回退项目根；按深度、字典序排序保证确定性。
 * @param {Iterable<string>} paths - 已索引文件相对路径。
 * @returns {string[]} 搜索根（末项为项目根 ''）。
 */
function buildErlangRoots(paths) {
  const roots = new Set()
  for (const rel of paths) {
    if (!rel.endsWith('.erl') && !rel.endsWith('.hrl')) continue
    const segments = rel.split('/').slice(0, -1)
    for (let i = 0; i < segments.length; i++) {
      if (segments[i] === 'src' || segments[i] === 'include') {
        roots.add(segments.slice(0, i + 1).join('/'))
      }
    }
  }
  return [
    ...[...roots].filter(root => root !== '')
      .sort((a, b) => dirDepth(a) - dirDepth(b) || a.localeCompare(b)),
    '',
  ]
}

/**
 * 解析 Erlang include：先按引用文件目录，再经每个 `src/`/`include/` 根
 * 与项目根；`-include_lib("app/include/x.hrl")` 额外尝试剥离首段应用名
 * 的路径；原路径与补 `.hrl` 都尝试，外部头文件返回 null。
 * @param {string} fromRel - 引用方文件相对路径。
 * @param {string} specifier - include 路径。
 * @param {string[]} roots - 搜索根（含 ''）。
 * @param {Set<string>} indexed - 已索引文件集合。
 * @returns {string|null} 命中文件；外部/无法解析返回 null。
 */
function resolveErlangInclude(fromRel, specifier, roots, indexed) {
  if (typeof specifier !== 'string') return null
  const raw = specifier.trim()
  if (raw === '' || raw.startsWith('/') || raw.includes('\\')) return null
  const candidates = [raw]
  const parts = raw.split('/')
  if (parts.length > 1) candidates.push(parts.slice(1).join('/'))
  for (const base of [path.posix.dirname(fromRel), ...roots]) {
    for (const candidate of candidates) {
      for (const suffix of ['', '.hrl']) {
        const joined = path.posix.normalize(path.posix.join(base, `${candidate}${suffix}`))
        if (indexed.has(joined)) return joined
      }
    }
  }
  return null
}

/**
 * 解析 Haskell `import`：模块点分名按 GHC 约定换算为目录路径，在每个
 * source-dir 与项目根下尝试 `<Mod>/<Ule>.hs`/`.lhs`；外部包返回 null。
 * @param {string} specifier - 模块名（如 Data.Text 或 Foo.Bar）。
 * @param {string[]} roots - 搜索根（含 ''）。
 * @param {Set<string>} indexed - 已索引文件集合。
 * @returns {string|null} 命中文件；外部/无法解析返回 null。
 */
function resolveHaskellSpecifier(specifier, roots, indexed) {
  if (typeof specifier !== 'string' || !/^[A-Z][\w.']*$/.test(specifier)) return null
  const rel = specifier.replace(/\./g, '/')
  for (const base of roots) {
    for (const ext of ['.hs', '.lhs']) {
      const candidate = base === '' ? `${rel}${ext}` : `${base}/${rel}${ext}`
      if (indexed.has(candidate)) return candidate
    }
  }
  return null
}

/**
 * 解析工作区包 import：按最长包名前缀匹配，子路径优先走 package.json 的
 * exports（含通配），其次按包内相对路径落地；包根按 exports → main 等
 * 入口 → src/index → index 依次尝试。
 * @param {string} specifier - 非相对 specifier（如 `@acme/ui/button`）。
 * @param {Map<string, WorkspacePackage>} packages - 工作区包索引。
 * @param {Set<string>} indexed - 已索引文件集合。
 * @returns {string|null} 命中文件；未命中（外部包）返回 null。
 */
function resolveWorkspaceSpecifier(specifier, packages, indexed) {
  const match = matchWorkspacePackage(specifier, packages)
  if (!match) return null
  const { dir, entries, exports } = match.info
  const sub = specifier.slice(match.name.length).replace(/^\//, '')
  const subKey = sub ? './' + sub : '.'
  const exact = exactExportTarget(exports, subKey, dir, indexed)
  if (exact) return exact
  const wildcard = wildcardExportTarget(exports, subKey, dir, indexed)
  if (wildcard) return wildcard
  // 无 exports 映射时按包内相对路径落地（如 `@acme/ui/src/button`）
  return packageFallbackTarget(sub, entries, dir, indexed)
}

/**
 * 找到 specifier 命中的最长工作区包名（`name` 或 `name/...` 前缀）。
 * @param {string} specifier - 工作区包引用。
 * @param {Map<string, object>} packages - 包名 → 包信息。
 * @returns {{name:string, info:object}|null} 最长命中包；未命中返回 null。
 */
function matchWorkspacePackage(specifier, packages) {
  let match = null
  for (const [name, info] of packages) {
    if (specifier !== name && !specifier.startsWith(name + '/')) continue
    if (!match || name.length > match.name.length) match = { name, info }
  }
  return match
}

/**
 * 在导出目标列表中按候选解析（`*` 以 captured 替换），命中首个返回。
 * @param {string[]} targets - 导出目标列表。
 * @param {string|null} captured - 通配捕获段（null 表示精确替换）。
 * @param {string} dir - 包根相对目录。
 * @param {Set<string>} indexed - 已索引文件集合。
 * @returns {string|null} 命中文件；未命中返回 null。
 */
function tryExportTargets(targets, captured, dir, indexed) {
  for (const target of targets) {
    const replaced = captured === null ? target : target.replace('*', captured)
    const hit = resolveJsBase(normalizeRel(dir, replaced), indexed)
    if (hit) return hit
  }
  return null
}

/**
 * 精确导出入口（subKey 完整命中 exports 键）。
 * @param {Map<string, string[]>} exports - 包导出映射。
 * @param {string} subKey - 子路径键（`.` 或 `./x`）。
 * @param {string} dir - 包根相对目录。
 * @param {Set<string>} indexed - 已索引文件集合。
 * @returns {string|null} 命中文件；未命中返回 null。
 */
function exactExportTarget(exports, subKey, dir, indexed) {
  const exact = exports.get(subKey)
  return exact ? tryExportTargets(exact, null, dir, indexed) : null
}

/**
 * 通配导出手册（如 "./*": "./src/*.ts"）：subKey 前后缀包裹捕获段。
 * @param {Map<string, string[]>} exports - 包导出映射。
 * @param {string} subKey - 子路径键（`.` 或 `./x`）。
 * @param {string} dir - 包根相对目录。
 * @param {Set<string>} indexed - 已索引文件集合。
 * @returns {string|null} 命中文件；未命中返回 null。
 */
function wildcardExportTarget(exports, subKey, dir, indexed) {
  for (const [key, targets] of exports) {
    const star = key.indexOf('*')
    if (star < 0) continue
    const prefix = key.slice(0, star)
    const suffix = key.slice(star + 1)
    if (subKey.length < prefix.length + suffix.length) continue
    if (!subKey.startsWith(prefix) || !subKey.endsWith(suffix)) continue
    const captured = subKey.slice(prefix.length, subKey.length - suffix.length)
    const hit = tryExportTargets(targets, captured, dir, indexed)
    if (hit) return hit
  }
  return null
}

/**
 * 无 exports 映射时的兜底：子路径按包内相对路径落地，包根按条目字段与
 * `src/index`、`index` 约定。
 * @param {string} sub - 去掉包名后的子路径（空串表示包根）。
 * @param {string[]} entries - 包的入口字段候选。
 * @param {string} dir - 包根相对目录。
 * @param {Set<string>} indexed - 已索引文件集合。
 * @returns {string|null} 命中文件；未命中返回 null。
 */
function packageFallbackTarget(sub, entries, dir, indexed) {
  if (sub) return resolveJsBase(normalizeRel(dir, sub), indexed)
  for (const entry of entries) {
    const hit = resolveJsBase(normalizeRel(dir, entry), indexed)
    if (hit) return hit
  }
  for (const fallback of ['src/index', 'index']) {
    const hit = resolveJsBase(normalizeRel(dir, fallback), indexed)
    if (hit) return hit
  }
  return null
}

/**
 * 归一一个候选导入根；绝对路径与包含 `..` 的值返回 null（避免把导入根
 * 指到仓库外）。
 * @param {string} raw - 原始值。
 * @returns {string|null} 归一后的根；非法值为 null。
 */
function cleanPyprojectRoot(raw) {
  const cleaned = String(raw).trim()
    .replace(/^\.\//, '')
    .replace(/\/+$/, '')
  if (!cleaned || cleaned.startsWith('/') || cleaned.split('/').includes('..')) return null
  return cleaned
}

/**
 * 提取 `package-dir` 的两种形式：setuptools 的 `{"" = "backend"}`（只取
 * `key = "value"` 的值，空键会让朴素引号配对错位）与 PDM 的字符串形式。
 * @param {string} text - pyproject.toml 文本。
 * @returns {string[]} 候选导入根。
 */
function pyprojectPackageDirRoots(text) {
  const out = []
  for (const m of text.matchAll(/package-dir\s*=\s*\{([^}]*)\}/g)) {
    for (const s of m[1].matchAll(/=\s*["']([^"']+)["']/g)) out.push(s[1])
  }
  for (const m of text.matchAll(/package-dir\s*=\s*["']([^"']+)["']/g)) out.push(m[1])
  return out
}

/**
 * 提取 `[tool.setuptools.packages.find] where = ["src", "libs"]` 的目录。
 * @param {string} text - pyproject.toml 文本。
 * @returns {string[]} 候选导入根。
 */
function pyprojectWhereRoots(text) {
  const out = []
  for (const m of text.matchAll(/where\s*=\s*\[([^\]]*)\]/g)) {
    for (const s of m[1].matchAll(/["']([^"']+)["']/g)) out.push(s[1])
  }
  return out
}

/**
 * 提取 `[tool.poetry]` 段内 `packages = [{ include = "pkg", from = "python" }]`
 * 的 from 目录。
 * @param {string} text - pyproject.toml 文本。
 * @returns {string[]} 候选导入根。
 */
function pyprojectPoetryFromRoots(text) {
  const out = []
  const poetry = /\[tool\.poetry\][\s\S]*?(?=\n\[|$)/.exec(text)?.[0]
  if (poetry) {
    for (const m of poetry.matchAll(/\bfrom\s*=\s*["']([^"']+)["']/g)) out.push(m[1])
  }
  return out
}

/**
 * 提取 Hatch 段内 `packages = ["src/foo"]` 的父目录（packages 列的是包目录，
 * 导入根是其父目录；单段值等于项目根，忽略）。
 * @param {string} text - pyproject.toml 文本。
 * @returns {string[]} 候选导入根。
 */
function pyprojectHatchRoots(text) {
  const out = []
  // Hatch：packages 列的是包目录，导入根是其父目录；单段值等于项目根，忽略
  for (const m of text.matchAll(/\[tool\.hatch\.build(?:\.targets\.(?:wheel|sdist))?\][\s\S]*?(?=\n\[|$)/g)) {
    const packages = /\bpackages\s*=\s*\[([^\]]*)\]/.exec(m[0])
    if (!packages) continue
    for (const s of packages[1].matchAll(/["']([^"']+)["']/g)) {
      const parts = s[1].replace(/^\.\//, '').replace(/\/+$/, '').split('/').filter(Boolean)
      if (parts.length > 1) out.push(parts.slice(0, -1).join('/'))
    }
  }
  return out
}

/**
 * 从 pyproject.toml 提取自定义源码根（setuptools / PDM / poetry / Hatch）。
 * 只做行级正则提取，不引入 TOML 解析器：
 * - `[tool.setuptools] package-dir = {"" = "backend"}` 的值；
 * - `package-dir = "src"`（PDM 字符串形式）；
 * - `[tool.setuptools.packages.find] where = ["src", "libs"]`；
 * - `[tool.poetry]` 段内 `packages = [{ include = "pkg", from = "python" }]`；
 * - `[tool.hatch.build]` / `[tool.hatch.build.targets.wheel|sdist]` 段内
 *   `packages = ["src/foo"]`：取包目录的父目录作为导入根。
 * 绝对路径与包含 `..` 的值被丢弃，避免把导入根指到仓库外。
 * @param {string|undefined} text - pyproject.toml 文本。
 * @returns {string[]} 候选导入根（根相对，已归一）。
 */
function pyprojectRoots(text) {
  if (typeof text !== 'string' || text.length === 0) return []
  const roots = new Set()
  /**
   * 归一候选根；非法值静默忽略。
   * @param {string} raw - 原始值。
   * @returns {void}
   */
  const add = (raw) => {
    const cleaned = cleanPyprojectRoot(raw)
    if (cleaned !== null) roots.add(cleaned)
  }
  for (const raw of pyprojectPackageDirRoots(text)) add(raw)
  for (const raw of pyprojectWhereRoots(text)) add(raw)
  for (const raw of pyprojectPoetryFromRoots(text)) add(raw)
  for (const raw of pyprojectHatchRoots(text)) add(raw)
  return [...roots]
}

/**
 * 建立 Python 绝对导入的候选导入根：项目根、pyproject 声明的自定义源码
 * 根，以及任意层级的 `src` / `lib` 目录（常见布局）。按深度、字典序
 * 排序，保证同一仓库多次索引得到相同的边。
 * @param {Iterable<string>} paths - 已索引文件相对路径。
 * @param {string[]} [extras] - 额外的候选根（来自 pyproject）。
 * @returns {string[]} 导入根列表（根目录为 ''，其余为 POSIX 目录路径）。
 */
function buildPythonRoots(paths, extras = []) {
  const roots = new Set([''])
  for (const extra of extras) {
    if (typeof extra === 'string' && extra !== '') roots.add(extra)
  }
  for (const rel of paths) {
    if (!rel.endsWith('.py')) continue
    const segments = rel.split('/').slice(0, -1)
    for (let i = 0; i < segments.length; i++) {
      if (segments[i] === 'src' || segments[i] === 'lib') {
        roots.add(segments.slice(0, i + 1).join('/'))
      }
    }
  }
  return [...roots].sort((a, b) => dirDepth(a) - dirDepth(b) || a.localeCompare(b))
}

/**
 * 在已索引文件中按 Python 模块约定查找一个基准路径：
 * `<base>.py` 或 `<base>/__init__.py`。
 * @param {string} base - 模块基准路径（已归一，无前导 ./）。
 * @param {Set<string>} indexed - 已索引文件集合。
 * @returns {string|null} 命中文件；未命中返回 null。
 */
function resolvePyBase(base, indexed) {
  for (const suffix of PY_PATH_CANDIDATES) {
    for (const candidate of [base + suffix, path.posix.join(base, '__init__.py')]) {
      if (indexed.has(candidate)) return candidate
    }
  }
  return null
}

/**
 * 把 `from pkg import name` 中的 name 优先解析为子模块文件。
 * Python 的 from-import 在包内存在同名子模块时导入子模块，因此
 * `from app.services import user` 应命中 services/user.py 而非包入口。
 * @param {string} base - 包/模块基准路径。
 * @param {string[]} names - 导入的符号名。
 * @param {Set<string>} indexed - 已索引文件集合。
 * @returns {string|null} 命中文件；未命中返回 null。
 */
function resolvePyImportNames(base, names, indexed) {
  for (const name of names ?? []) {
    if (!/^[A-Za-z_]\w*$/.test(name)) continue
    const hit = resolvePyBase(path.posix.join(base, name), indexed)
    if (hit) return hit
  }
  return null
}

/**
 * 尝试把 Python import 解析为项目内的实际文件。
 * 相对 import（`.foo` / `..pkg.mod`）按引用方目录回退层级；绝对 import
 * （`a.b.c`）依次在项目根与 `src`/`lib` 导入根下查找。`from pkg import x`
 * 优先解析为子模块 `x.py`（Python 语义），其次才是模块文件或包入口。
 * 外部包（标准库/第三方）不产生边。
 * @param {string} fromRel - 引用方文件的相对路径。
 * @param {string} specifier - 模块 specifier（相对或绝对）。
 * @param {Set<string>} indexed - 已索引文件相对路径集合。
 * @param {string[]} [roots] - 绝对导入的候选根（默认仅项目根）。
 * @param {string[]} [names] - from-import 的符号名（用于优先匹配子模块）。
 * @returns {string|null} 命中的相对路径；未命中返回 null。
 */
function resolvePySpecifier(fromRel, specifier, indexed, roots = [''], names = []) {
  if (specifier.startsWith('.')) {
    // 点数 = 层级；'.'=1（当前目录），'..'=2（父目录）
    const dots = specifier.match(/^\.+/)[0].length
    const rest = specifier.slice(dots)
    let dir = path.posix.dirname(fromRel)
    for (let i = 1; i < dots; i++) dir = path.posix.dirname(dir)
    const base = rest ? path.posix.join(dir, rest) : dir
    return resolvePyImportNames(base, names, indexed) ?? resolvePyBase(base, indexed)
  }
  if (!/^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*$/.test(specifier)) return null
  const modulePath = specifier.split('.').join('/')
  for (const root of roots) {
    const base = root === '' ? modulePath : `${root}/${modulePath}`
    const hit = resolvePyImportNames(base, names, indexed) ?? resolvePyBase(base, indexed)
    if (hit) return hit
  }
  return null
}

/**
 * 建立 Java 包路径索引：'src/main/java/com/acme/Foo.java' →
 * 'src.main.java.com.acme.Foo'（同一个类名可能出现在多个包，全部保留）。
 * 同时按简单类名分组，避免每条 import 都全表扫描（大仓库性能）。
 * @param {Iterable<string>} paths - 已索引文件相对路径。
 * @returns {{byDotted: Map<string,string>, byClass: Map<string,string[]>}}
 *   byDotted：点分路径 → 文件相对路径（同键取字典序最小）；
 *   byClass：简单类名 → 点分路径列表（已排序）。
 */
function buildJavaPaths(paths) {
  const byDotted = new Map()
  for (const rel of paths) {
    if (!rel.endsWith('.java')) continue
    const dotted = rel.slice(0, -'.java'.length).split('/').join('.')
    const existing = byDotted.get(dotted)
    if (!existing || rel < existing) byDotted.set(dotted, rel)
  }
  const byClass = new Map()
  for (const dotted of byDotted.keys()) {
    const className = dotted.slice(dotted.lastIndexOf('.') + 1)
    if (!byClass.has(className)) byClass.set(className, [])
    byClass.get(className).push(dotted)
  }
  for (const list of byClass.values()) list.sort()
  return { byDotted, byClass }
}

/**
 * 解析 Java import：先精确匹配点分路径，再按简单类名做包后缀匹配
 * （源码目录前缀如 src.main.java 不参与 import 书写），
 * static 成员导入逐段回退。
 * @param {string} specifier - `com.acme.Foo` / `com.acme.*` / static 成员。
 * @param {{byDotted: Map<string,string>, byClass: Map<string,string[]>}} javaPaths
 *   点分路径与类名索引。
 * @returns {string|null} 命中的文件相对路径。
 */
function resolveJavaSpecifier(specifier, javaPaths) {
  const { byDotted, byClass } = javaPaths
  if (specifier.endsWith('.*')) {
    const pkg = specifier.slice(0, -2)
    const hits = []
    for (const dotted of byDotted.keys()) {
      if (dotted.startsWith(pkg + '.') || dotted.includes('.' + pkg + '.')) hits.push(dotted)
    }
    hits.sort()
    return hits.length > 0 ? byDotted.get(hits[0]) : null
  }
  if (byDotted.has(specifier)) return byDotted.get(specifier)
  // 只检查同名类的候选（import 的最后一段即类名）
  const suffix = '.' + specifier
  const className = specifier.slice(specifier.lastIndexOf('.') + 1)
  const hit = (byClass.get(className) ?? []).find(dotted => dotted.endsWith(suffix))
  if (hit) return byDotted.get(hit)
  // static 成员导入：com.acme.Foo.method → 回退到类
  const cut = specifier.lastIndexOf('.')
  return cut > 0 ? resolveJavaSpecifier(specifier.slice(0, cut), javaPaths) : null
}

/**
 * 建立点分路径索引（C# / Kotlin / PHP）：去掉扩展名后把 `/` 归一为 `.`。
 * 同键取字典序最小的文件，保证确定性。
 * @param {Iterable<string>} paths - 已索引文件相对路径。
 * @param {string[]} extensions - 参与索引的扩展名（含点）。
 * @param {{lowercase?:boolean}} [opts] - 是否小写归一（PHP 大小写不敏感匹配）。
 * @returns {{byDotted: Map<string,string>, byClass: Map<string,string[]>}}
 *   点分路径与简单名索引。
 */
function buildDottedPaths(paths, extensions, opts = {}) {
  const byDotted = new Map()
  for (const rel of paths) {
    const ext = extensions.find(candidate => rel.endsWith(candidate))
    if (!ext) continue
    let dotted = rel.slice(0, -ext.length).split('/').join('.')
    if (opts.lowercase) dotted = dotted.toLowerCase()
    const existing = byDotted.get(dotted)
    if (!existing || rel < existing) byDotted.set(dotted, rel)
  }
  const byClass = new Map()
  for (const dotted of byDotted.keys()) {
    const className = dotted.slice(dotted.lastIndexOf('.') + 1)
    if (!byClass.has(className)) byClass.set(className, [])
    byClass.get(className).push(dotted)
  }
  for (const list of byClass.values()) list.sort()
  return { byDotted, byClass }
}

/**
 * 解析点分引用（C# using / Kotlin import / PHP use）：
 * 精确匹配 → 简单名后缀 → 命名空间/包前缀 → 逐段回退。
 * @param {string} specifier - 点分路径（可带 `.*`）。
 * @param {{byDotted: Map<string,string>, byClass: Map<string,string[]>}} dottedPaths - 索引。
 * @param {{lowercase?:boolean}} [opts] - 是否小写匹配（PHP）。
 * @returns {string|null} 命中的文件相对路径。
 */
function resolveDottedSpecifier(specifier, dottedPaths, opts = {}) {
  const key = opts.lowercase ? specifier.toLowerCase() : specifier
  const { byDotted, byClass } = dottedPaths
  if (byDotted.has(key)) return byDotted.get(key)

  if (key.endsWith('.*')) {
    const pkg = key.slice(0, -2)
    const hits = []
    for (const dotted of byDotted.keys()) {
      if (dotted.startsWith(pkg + '.') || dotted.includes('.' + pkg + '.')) hits.push(dotted)
    }
    hits.sort()
    return hits.length > 0 ? byDotted.get(hits[0]) : null
  }

  const className = key.slice(key.lastIndexOf('.') + 1)
  const classHit = (byClass.get(className) ?? []).find(dotted => dotted.endsWith('.' + key))
  if (classHit) return byDotted.get(classHit)

  // 命名空间/包导入：解析到该命名空间下的代表文件
  const pkgHits = []
  for (const dotted of byDotted.keys()) {
    if (dotted.startsWith(key + '.') || dotted.includes('.' + key + '.')) pkgHits.push(dotted)
  }
  pkgHits.sort()
  if (pkgHits.length > 0) return byDotted.get(pkgHits[0])

  // static 成员 / 子命名空间：逐段回退
  const cut = key.lastIndexOf('.')
  return cut > 0 ? resolveDottedSpecifier(key.slice(0, cut), dottedPaths, opts) : null
}

/**
 * 归一 composer PSR-4 目录：相对 composer.json 所在目录解析，拒绝绝对
 * 路径、盘符与向上越界；空字符串表示清单所在目录。
 * @param {string} baseDir - composer.json 所在目录（根为 ''）。
 * @param {string} value - `psr-4` 的目录值。
 * @returns {string|null} 归一后的相对目录；非法值返回 null。
 */
function normalizeComposerDir(baseDir, value) {
  const base = baseDir === '.' ? '' : baseDir
  const raw = value.trim().replace(/\\/g, '/')
  if (raw === '') return base
  if (raw.startsWith('/') || /^[A-Za-z]:/.test(raw)) return null
  const joined = path.posix.normalize(path.posix.join(base || '.', raw))
  if (joined.startsWith('..')) return null
  return joined === '.' ? '' : joined.replace(/\/+$/, '')
}

/**
 * 从根与嵌套 composer.json 构建 PSR-4 自动加载前缀映射。
 * `autoload` 与 `autoload-dev` 都参与（测试夹具类同样需要解析）；
 * 最长前缀优先，其次目录更浅、字典序，保证确定性。
 * @param {Record<string, string>} manifestTexts - 相对路径 → 文本。
 * @returns {Array<{prefix:string, dir:string}>} 前缀（小写、点分）与目录。
 */
function buildPhpPsr4(manifestTexts) {
  const mappings = []
  const seen = new Set()
  for (const [rel, text] of Object.entries(manifestTexts)) {
    if (path.posix.basename(rel) !== 'composer.json' || typeof text !== 'string') continue
    mappings.push(...composerManifestPsr4(rel, text, seen))
  }
  return mappings.sort((a, b) =>
    b.prefix.length - a.prefix.length
    || dirDepth(a.dir) - dirDepth(b.dir)
    || a.dir.localeCompare(b.dir))
}

/**
 * 从一个 composer.json 文本解析 PSR-4 映射（JSON 非法时返回空）。
 * @param {string} rel - 清单相对路径。
 * @param {string} text - composer.json 文本。
 * @param {Set<string>} seen - 已登记映射键（去重写入侧）。
 * @returns {Array<{prefix:string, dir:string}>} 本清单的 PSR-4 映射。
 */
function composerManifestPsr4(rel, text, seen) {
  let pkg
  try { pkg = JSON.parse(text) } catch { return [] }
  if (!pkg || typeof pkg !== 'object') return []
  const mappings = []
  composerPsr4Sections(pkg, path.posix.dirname(rel), seen, mappings)
  return mappings
}

/**
 * 取 composer 某个 autoload 段的 psr-4 子表（section 非对象或 psr-4 非对象
 * /数组形态时返回 null）。
 * @param {object} pkg - composer 包对象。
 * @param {'autoload'|'autoload-dev'} sectionName - 段名。
 * @returns {Record<string, unknown>|null} psr-4 表。
 */
function composerPsr4Table(pkg, sectionName) {
  const section = pkg[sectionName]
  const psr4 = section && typeof section === 'object' ? section['psr-4'] : null
  return psr4 && typeof psr4 === 'object' && !Array.isArray(psr4) ? psr4 : null
}

/**
 * 归一 PSR-4 命名空间前缀（去首尾反斜杠、整体转点分、小写）。
 * @param {string} rawPrefix - 原始前缀。
 * @returns {string} 归一前缀。
 */
function composerPsr4Prefix(rawPrefix) {
  return rawPrefix.replace(/^\\+/, '').replace(/\\+$/, '')
    .replace(/\\/g, '.').toLowerCase()
}

/**
 * 把一个 psr-4 表登记为映射（前缀 → 目录，目录有界去重）。
 * @param {{[key:string]: unknown}} psr4 - psr-4 表。
 * @param {string} baseDir - 清单所在目录（根相对）。
 * @param {Set<string>} seen - 已登记映射键（去重写入侧）。
 * @param {Array<{prefix:string, dir:string}>} mappings - 映射（写入侧）。
 * @returns {void}
 */
function composerPsr4Mappings(psr4, baseDir, seen, mappings) {
  for (const [rawPrefix, rawDirs] of Object.entries(psr4)) {
    if (typeof rawPrefix !== 'string') continue
    const prefix = composerPsr4Prefix(rawPrefix)
    for (const rawDir of (Array.isArray(rawDirs) ? rawDirs : [rawDirs])) {
      if (typeof rawDir !== 'string') continue
      const dir = normalizeComposerDir(baseDir, rawDir)
      if (dir === null) continue
      const key = `${prefix}::${dir}`
      if (seen.has(key)) continue
      seen.add(key)
      mappings.push({ prefix, dir })
    }
  }
}

/**
 * 取 composer autoload 与 autoload-dev 两段的 PSR-4 映射。
 * @param {object} pkg - composer 包对象。
 * @param {string} baseDir - 清单所在目录（根相对）。
 * @param {Set<string>} seen - 已登记映射键（去重写入侧）。
 * @param {Array<{prefix:string, dir:string}>} mappings - 映射（写入侧）。
 * @returns {void}
 */
function composerPsr4Sections(pkg, baseDir, seen, mappings) {
  for (const sectionName of ['autoload', 'autoload-dev']) {
    const psr4 = composerPsr4Table(pkg, sectionName)
    if (psr4) composerPsr4Mappings(psr4, baseDir, seen, mappings)
  }
}

/**
 * 建立 PHP 文件的小写路径索引（PHP 类名与命名空间大小写不敏感，
 * 与点分索引一致）。
 * @param {Iterable<string>} paths - 已索引文件相对路径。
 * @returns {Map<string, string>} 小写相对路径 → 实际相对路径。
 */
function buildPhpPaths(paths) {
  const map = new Map()
  for (const rel of paths) {
    if (!rel.endsWith('.php')) continue
    const key = rel.toLowerCase()
    const existing = map.get(key)
    if (!existing || rel < existing) map.set(key, rel)
  }
  return map
}

/**
 * 解析 PHP `use`：先按 composer.json 的 PSR-4 前缀映射（命名空间前缀 →
 * 目录，类名余段 → 子路径.php），未命中返回 null 交给点分后缀匹配兜底。
 * @param {string} specifier - 点分引用（如 App.Models.User）。
 * @param {Array<{prefix:string, dir:string}>} mappings - PSR-4 映射（最长前缀优先）。
 * @param {Map<string, string>} phpPaths - 小写路径索引。
 * @returns {string|null} 命中文件；未命中返回 null。
 */
function resolvePhpSpecifier(specifier, mappings, phpPaths) {
  const key = specifier.toLowerCase()
  for (const { prefix, dir } of mappings) {
    // 命名空间边界：前缀必须整段命中（App 不匹配 Application）
    if (prefix && key !== prefix && !key.startsWith(prefix + '.')) continue
    const remainder = (prefix ? key.slice(prefix.length) : key).replace(/^\.+/, '')
    if (!remainder) continue
    const sub = remainder.replace(/\./g, '/') + '.php'
    const candidate = dir === '' ? sub : `${dir}/${sub}`
    const hit = phpPaths.get(candidate.toLowerCase())
    if (hit) return hit
  }
  return null
}

/**
 * 解析显式相对文件引用（PHP require/include 字面量路径）。
 * @param {string} fromRel - 引用方文件。
 * @param {string} specifier - 以 ./ 或 ../ 开头的路径。
 * @param {Set<string>} indexed - 已索引文件集合。
 * @returns {string|null} 命中的文件相对路径。
 */
function resolveRelativeFile(fromRel, specifier, indexed) {
  if (!specifier.startsWith('.')) return null
  const candidate = path.posix.normalize(path.posix.join(path.posix.dirname(fromRel), specifier))
  return indexed.has(candidate) ? candidate : null
}

/**
 * 解析 GDScript 的 `preload`/`load`/`extends` 路径。
 * `res://` 是项目根相对路径；`user://` 与绝对路径是运行时/外部资源，
 * 不建边；裸相对路径按引用文件目录解析。
 * @param {string} fromRel - 引用方文件相对路径。
 * @param {string} specifier - 资源路径。
 * @param {Set<string>} indexed - 已索引文件集合。
 * @returns {string|null} 命中文件；外部/无法解析返回 null。
 */
function resolveGodotPath(fromRel, specifier, indexed) {
  if (typeof specifier !== 'string' || !specifier.endsWith('.gd')) return null
  const raw = specifier.replace(/\\/g, '/')
  if (raw.startsWith('res://')) {
    const candidate = path.posix.normalize(raw.slice(6))
    if (candidate === '..' || candidate.startsWith('../')) return null
    return indexed.has(candidate) ? candidate : null
  }
  if (raw.startsWith('user://') || path.posix.isAbsolute(raw)) return null
  const candidate = path.posix.normalize(path.posix.join(path.posix.dirname(fromRel), raw))
  if (candidate === '..' || candidate.startsWith('../')) return null
  return indexed.has(candidate) ? candidate : null
}

/**
 * 解析 Dart 的本地 import/export/part（`./x.dart`、`../x.dart` 与同目录 `x.dart`）。
 * @param {string} fromRel - 引用方文件相对路径。
 * @param {string} specifier - Dart URI（已排除 dart:/package:）。
 * @param {Set<string>} indexed - 已索引文件集合。
 * @returns {string|null} 命中文件；外部/无法解析返回 null。
 */
function resolveDartSpecifier(fromRel, specifier, indexed) {
  if (!specifier.endsWith('.dart')) return null
  const candidate = path.posix.normalize(path.posix.join(path.posix.dirname(fromRel), specifier))
  return indexed.has(candidate) ? candidate : null
}

/**
 * 建立 Ruby 裸 `require` 的加载路径根：任意层级的 `lib` 目录（gem 布局
 * 的标准 `$LOAD_PATH`），最后回退项目根。按深度、字典序排序保证确定性。
 * @param {Iterable<string>} paths - 已索引文件相对路径。
 * @returns {string[]} 加载路径根（根目录为 ''）。
 */
function buildRubyRoots(paths) {
  const libs = new Set()
  for (const rel of paths) {
    if (!rel.endsWith('.rb')) continue
    const segments = rel.split('/').slice(0, -1)
    for (let i = 0; i < segments.length; i++) {
      if (segments[i] === 'lib') libs.add(segments.slice(0, i + 1).join('/'))
    }
  }
  return [
    ...[...libs].sort((a, b) => dirDepth(a) - dirDepth(b) || a.localeCompare(b)),
    '',
  ]
}

/**
 * 解析 Ruby require/require_relative。
 * - `require_relative` 与 `./`/`../` 开头：以引用方文件所在目录为基准；
 * - 裸 `require`：按 `$LOAD_PATH` 语义在 `lib/` 等加载路径根下查找，
 *   不再错误地相对引用方文件目录。
 * 候选为 `.rb` 后缀、原路径与目录入口 `index.rb`。
 * @param {string} fromRel - 引用方文件相对路径。
 * @param {string} specifier - require 的字符串（可带 ./ ../ 或裸文件名）。
 * @param {Set<string>} indexed - 已索引文件集合。
 * @param {string[]} [roots] - 裸 require 的加载路径根（默认仅项目根）。
 * @param {boolean} [relative] - 是否 require_relative / 显式相对路径。
 * @returns {string|null} 命中的文件相对路径。
 */
function resolveRubySpecifier(fromRel, specifier, indexed, roots = [''], relative = specifier.startsWith('.')) {
  if (specifier.startsWith('/')) return null
  const candidatesFor = (base) => (base.endsWith('.rb')
    ? [base]
    : [`${base}.rb`, base, path.posix.join(base, 'index.rb')])
  if (!relative) {
    for (const root of roots) {
      const base = root === '' ? specifier : `${root}/${specifier}`
      for (const candidate of candidatesFor(path.posix.normalize(base))) {
        if (indexed.has(candidate)) return candidate
      }
    }
    return null
  }
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(fromRel), specifier))
  for (const candidate of candidatesFor(base)) {
    if (indexed.has(candidate)) return candidate
  }
  return null
}

/**
 * 解析 Package.swift 中带自定义 `path:` 的 target 声明。
 * 逐字符扫描 `.target(` / `.executableTarget(` / `.testTarget(`，按括号
 * 深度与字符串状态找到声明结尾（声明可跨多行，依赖数组里的嵌套
 * `.target(name:)` 引用会被整段跳过）；只登记同时声明了 `path:` 的 target。
 * @param {string|undefined} text - Package.swift 文本。
 * @returns {Map<string,string>} target 名 → 自定义目录（根相对，根为 ''）。
 */
function parseSwiftTargetPaths(text) {
  const result = new Map()
  if (typeof text !== 'string' || text.length === 0) return result
  const source = removeComments(text)
  const re = /\.(?:executableTarget|testTarget|target)\s*\(/g
  let m
  while ((m = re.exec(source)) !== null) {
    const open = m.index + m[0].length - 1
    let depth = 0
    let inString = false
    let escape = false
    let i = open
    for (; i < source.length; i++) {
      const ch = source[i]
      if (inString) {
        if (escape) escape = false
        else if (ch === '\\') escape = true
        else if (ch === '"') inString = false
        continue
      }
      if (ch === '"') { inString = true; continue }
      if (ch === '(') depth++
      else if (ch === ')') {
        depth--
        if (depth === 0) break
      }
    }
    const body = source.slice(open + 1, i)
    const name = /name\s*:\s*"([^"]+)"/.exec(body)?.[1]
    const declaredPath = /path\s*:\s*"([^"]+)"/.exec(body)?.[1]
    if (name && declaredPath) {
      result.set(name, normalizeRel('', declaredPath))
    }
    // 跳过整个声明，避免把依赖数组里的 .target(name:) 引用当成声明
    re.lastIndex = i + 1
  }
  return result
}

/**
 * 在指定目录下挑一个 Swift 代表文件（字典序最小，保证确定性）。
 * @param {Iterable<string>} paths - 已索引文件相对路径。
 * @param {string} dir - 目标目录（根相对，根为 ''）。
 * @returns {string|null} 代表文件；目录下无 Swift 文件返回 null。
 */
function swiftRepresentative(paths, dir) {
  const prefix = dir === '' ? '' : dir + '/'
  let best = null
  for (const rel of paths) {
    if (!rel.endsWith('.swift')) continue
    if (prefix !== '' && !rel.startsWith(prefix)) continue
    if (!best || rel < best) best = rel
  }
  return best
}

/**
 * C/C++/Objective-C 源码扩展名集合（用于识别 include 根所在的项目布局）。
 */
const CPP_SOURCE_EXTS = ['.c', '.h', '.cc', '.cpp', '.cxx', '.hpp', '.hh', '.hxx', '.ipp', '.m', '.mm']

/**
 * 建立 C/C++ 引号 include 的候选根：任意层级 `include` / `src` / `inc`
 * 目录（常见 -I 约定），最后回退项目根。按深度、字典序排序保证确定性。
 * @param {Iterable<string>} paths - 已索引文件相对路径。
 * @returns {string[]} 候选根（根目录为 ''）。
 */
function buildCppRoots(paths) {
  const dirs = new Set()
  for (const rel of paths) {
    if (!CPP_SOURCE_EXTS.some(ext => rel.endsWith(ext))) continue
    const segments = rel.split('/').slice(0, -1)
    for (let i = 0; i < segments.length; i++) {
      if (segments[i] === 'include' || segments[i] === 'src' || segments[i] === 'inc') {
        dirs.add(segments.slice(0, i + 1).join('/'))
      }
    }
  }
  return [
    ...[...dirs].sort((a, b) => dirDepth(a) - dirDepth(b) || a.localeCompare(b)),
    '',
  ]
}

/**
 * 解析 C/C++ 的 `#include`：引号形式先按引用方文件目录（编译器对
 * `"..."` 的第一搜索位），两种形式都再依次尝试 include/src/inc 根与
 * 项目根；尖括号形式不从文件目录起查，系统头与仓库外路径不建边。
 * @param {string} fromRel - 引用方文件相对路径。
 * @param {string} specifier - include 的路径（如 `core/util.h`）。
 * @param {Set<string>} indexed - 已索引文件集合。
 * @param {string[]} [roots] - include 候选根（默认仅项目根）。
 * @param {boolean} [relative] - 是否为引号形式（先查文件目录）。
 * @returns {string|null} 命中的文件相对路径。
 */
function resolveCppInclude(fromRel, specifier, indexed, roots = [''], relative = true) {
  if (specifier.startsWith('/') || specifier === '') return null
  const candidates = []
  if (relative) {
    candidates.push(path.posix.normalize(path.posix.join(path.posix.dirname(fromRel), specifier)))
  }
  for (const root of roots) {
    candidates.push(path.posix.normalize(root === '' ? specifier : `${root}/${specifier}`))
  }
  for (const candidate of candidates) {
    if (indexed.has(candidate)) return candidate
  }
  return null
}

/**
 * Verilog/SystemVerilog 源码扩展名集合（用于识别 include 根）。
 */
const VERILOG_SOURCE_EXTS = ['.v', '.vh', '.sv', '.svh']

/**
 * 建立 Verilog include 的候选根：任意层级 `include` / `inc` / `src` /
 * `rtl` / `hdl` 目录（常见的源码与头文件布局），最后回退项目根。
 * 按深度、字典序排序保证确定性。
 * @param {Iterable<string>} paths - 已索引文件相对路径。
 * @returns {string[]} 候选根（根目录为 ''）。
 */
function buildVerilogRoots(paths) {
  const dirs = new Set()
  for (const rel of paths) {
    if (!VERILOG_SOURCE_EXTS.some(ext => rel.endsWith(ext))) continue
    const segments = rel.split('/').slice(0, -1)
    for (let i = 0; i < segments.length; i++) {
      if (segments[i] === 'include' || segments[i] === 'inc' || segments[i] === 'src'
        || segments[i] === 'rtl' || segments[i] === 'hdl') {
        dirs.add(segments.slice(0, i + 1).join('/'))
      }
    }
  }
  return [
    ...[...dirs].sort((a, b) => dirDepth(a) - dirDepth(b) || a.localeCompare(b)),
    '',
  ]
}

/**
 * 解析 Verilog 的 `` `include ``：引号形式先按引用方文件目录（预处理器的
 * 第一搜索位），两种形式都再依次尝试 include/src/rtl/hdl 根与项目根；
 * 尖括号形式不从文件目录起查，系统/外部头文件不建边。
 * @param {string} fromRel - 引用方文件相对路径。
 * @param {string} specifier - include 的路径（如 `defs.svh`）。
 * @param {Set<string>} indexed - 已索引文件集合。
 * @param {string[]} [roots] - include 候选根（默认仅项目根）。
 * @param {boolean} [relative] - 是否为引号形式（先查文件目录）。
 * @returns {string|null} 命中的文件相对路径。
 */
function resolveVerilogInclude(fromRel, specifier, indexed, roots = [''], relative = true) {
  if (specifier.startsWith('/') || specifier === '') return null
  const candidates = []
  if (relative) {
    candidates.push(path.posix.normalize(path.posix.join(path.posix.dirname(fromRel), specifier)))
  }
  for (const root of roots) {
    candidates.push(path.posix.normalize(root === '' ? specifier : `${root}/${specifier}`))
  }
  for (const candidate of candidates) {
    if (indexed.has(candidate)) return candidate
  }
  return null
}

/**
 * 建立 Verilog/SystemVerilog 容器名（package/module/interface/class）→
 * 文件索引：`import pkg::*` 只引用 package，但容器名共用一张表即可覆盖
 * （模块名不会被 import 语法引用，同名冲突取字典序最小文件，保证确定性）。
 * @param {Array<{path:string, lang:string, symbols?:Array}>} files - 索引文件条目。
 * @returns {Map<string,string>} 容器名 → 文件相对路径。
 */
function buildVerilogUnits(files) {
  const units = new Map()
  for (const file of files) {
    if (file.lang !== 'verilog' && file.lang !== 'systemverilog') continue
    for (const symbol of file.symbols ?? []) {
      if (symbol?.kind !== 'class' && symbol?.kind !== 'interface') continue
      if (typeof symbol.name !== 'string' || !/^[A-Za-z_]\w*$/.test(symbol.name)) continue
      const existing = units.get(symbol.name)
      if (existing === undefined || file.path < existing) units.set(symbol.name, file.path)
    }
  }
  return units
}

/**
 * 解析 SystemVerilog 的 `import pkg::*`：包名大小写敏感，未在索引中声明
 * 的外部包（厂商库/DPI 包）返回 null，不建边。
 * @param {string} specifier - 包名。
 * @param {Map<string,string>} units - 容器名 → 文件。
 * @returns {string|null} 命中文件；外部/无法解析返回 null。
 */
function resolveVerilogUnit(specifier, units) {
  if (typeof specifier !== 'string') return null
  return units.get(specifier) ?? null
}

/**
 * Coq 声明行（`.v` 与 Coq 共用扩展名，按内容识别，避免把证明脚本当
 * Verilog 索引）。
 */
const COQ_MARKERS = /^\s*(?:Require\s+(?:Import|Export)\b|From\s+\S+\s+Require\b|(?:Theorem|Lemma|Definition|Inductive|Coinductive|Fixpoint|CoFixpoint|Axiom|Hypothesis|Proof|Qed)\b)/m

/** Verilog/SystemVerilog 的结构性标记（出现即按 HDL 处理）。 */
const HDL_MARKERS = /^\s*(?:`(?:timescale|include|define|ifdef|ifndef|module)\b|(?:module|macromodule|interface|package|program)\s+[A-Za-z_]\w*|end(?:module|interface|package|class|function|task|program)\b)/m

/**
 * 判断 `.v` 文件是否为 Coq 源码：有 Coq 声明且无 HDL 结构标记。
 * 纯 `define` 头文件按 HDL 处理；无法判断时保持 Verilog（扩展名主语义）。
 * @param {string} text - 源码文本。
 * @returns {boolean} 是否按 Coq 归类。
 */
function isCoqSource(text) {
  if (typeof text !== 'string' || text === '') return false
  return COQ_MARKERS.test(text) && !HDL_MARKERS.test(text)
}

/** Objective-C 的结构性标记（行首 `@` 声明；`@end` 单独出现不足以判型）。 */
const OBJC_MARKERS = /^\s*@(?:interface|implementation|protocol|class|property)\b/m

/** MATLAB 的结构性标记（`.m` 与 Objective-C/MATLAB 共用扩展名）。 */
const MATLAB_MARKERS = /^\s*(?:function\b|classdef\b)|^\s*%[^\s%{]/m

/**
 * 判断源码是否为 Objective-C（用于 `.h`/`.m` 的内容识别）。
 * 要求行首 `@interface`/`@implementation`/`@protocol`/`@class`/`@property`；
 * 普通的 C `#import`（GCC 扩展）不足以改判。
 * @param {string} text - 源码文本。
 * @returns {boolean} 是否按 Objective-C 归类。
 */
function isObjCSource(text) {
  if (typeof text !== 'string' || text === '') return false
  return OBJC_MARKERS.test(text)
}

/**
 * 判断 `.m` 文件是否为 MATLAB：`function`/`classdef` 或行首 `%` 注释。
 * 无 Objective-C 与 MATLAB 标记时保持扩展名主语义（Objective-C）。
 * @param {string} text - 源码文本。
 * @returns {boolean} 是否按 MATLAB 归类。
 */
function isMatlabSource(text) {
  if (typeof text !== 'string' || text === '') return false
  return MATLAB_MARKERS.test(text)
}

/**
 * 建立 SwiftPM 目标索引：优先使用 Package.swift 声明的自定义 `path:`，
 * 其余 target 按 `Sources/<Target>/…` 与旧版 `Source/<Target>/…` 约定
 * 解析；声明了 path 但目录内无 Swift 文件的目标不建边（不猜测）。
 * @param {Iterable<string>} paths - 已索引文件相对路径。
 * @param {Map<string,string>} [declaredPaths] - target 名 → 自定义目录。
 * @returns {Map<string, string>} 目标名 → 文件相对路径。
 */
function buildSwiftTargets(paths, declaredPaths = new Map()) {
  const map = new Map()
  for (const [name, dir] of declaredPaths) {
    const rep = swiftRepresentative(paths, dir)
    if (rep) map.set(name, rep)
  }
  for (const rel of paths) {
    if (!rel.endsWith('.swift')) continue
    const m = /^(?:Sources|Source)\/([^/]+)\/.+\.swift$/.exec(rel)
    if (!m) continue
    const target = m[1]
    // 显式 path 声明优先于目录约定（含"声明了但目录为空"的情形）
    if (declaredPaths.has(target)) continue
    const existing = map.get(target)
    if (!existing || rel < existing) map.set(target, rel)
  }
  return map
}

/**
 * 解析 Swift `import`：按首段模块名匹配本地 SwiftPM 目标。
 * 子模块导入（`import Core.Models`）归到 `Core`。
 * @param {string} specifier - import 的模块路径。
 * @param {Map<string, string>} swiftTargets - 目标名 → 代表文件。
 * @returns {string|null} 命中的文件相对路径；外部模块返回 null。
 */
function resolveSwiftSpecifier(specifier, swiftTargets) {
  const moduleName = specifier.split('.')[0]
  return swiftTargets.get(moduleName) ?? null
}

/**
 * 收集 go.mod 声明的 module 路径（支持 Go 多模块仓库）。
 * 根模块与任意嵌套模块都参与 import 前缀匹配；目录深度大的优先，
 * 保证子模块的 module 路径先于父模块被尝试。
 * @param {Record<string, string>} manifests - 相对路径 → 清单文本。
 * @returns {Array<{dir:string, module:string}>} 模块根目录（'.' 为仓库根）与 module 路径。
 */
function goModules(manifests) {
  const modules = []
  for (const [rel, text] of Object.entries(manifests)) {
    const baseName = path.posix.basename(rel)
    if (baseName !== 'go.mod' || typeof text !== 'string') continue
    const m = /^\s*module\s+(?<mod>\S+)/m.exec(text)
    if (!m?.groups?.mod) continue
    modules.push({ dir: path.posix.dirname(rel), module: m.groups.mod })
  }
  return modules.sort((a, b) =>
    dirDepth(b.dir) - dirDepth(a.dir) || b.module.length - a.module.length || a.dir.localeCompare(b.dir))
}

/**
 * 建立 Go 包目录 → 代表文件索引（同包多文件时取字典序最小，保证确定性）。
 * @param {Iterable<string>} paths - 已索引文件相对路径。
 * @returns {Map<string, string>} 包目录 → 文件相对路径。
 */
function buildGoDirs(paths) {
  const map = new Map()
  for (const rel of paths) {
    if (!rel.endsWith('.go')) continue
    const dir = path.posix.dirname(rel)
    const existing = map.get(dir)
    if (!existing || rel < existing) map.set(dir, rel)
  }
  return map
}

/**
 * 解析 Go import：命中任一 go.mod module 前缀的包视为本地包，解析到该
 * 包目录下的代表文件（文件级边的粗粒度近似）。多模块仓库按"目录更深、
 * module 更长"的顺序尝试，避免父模块误吞子模块路径。
 * @param {string} specifier - import 包路径。
 * @param {Array<{dir:string, module:string}>} modules - go.mod 模块列表。
 * @param {Map<string, string>} goDirs - 包目录索引。
 * @returns {string|null} 命中的文件相对路径。
 */
function resolveGoSpecifier(specifier, modules, goDirs) {
  for (const { dir, module: modulePath } of modules) {
    let remainder
    if (specifier === modulePath) remainder = ''
    else if (specifier.startsWith(`${modulePath}/`)) remainder = specifier.slice(modulePath.length + 1)
    else continue
    const pkgDir = dir === '.'
      ? (remainder || '.')
      : (remainder ? `${dir}/${remainder}` : dir)
    const hit = goDirs.get(pkgDir)
    if (hit) return hit
  }
  return null
}

/**
 * Go internal 包可见性检查（Go 工具链规则）：目标路径中出现 `/internal/`
 * 时，导入方必须位于该 internal 的父目录树内；根目录 `internal/` 对
 * 仓库内所有包可见。多个 internal 段取最内层（最后一个）作为边界。
 * @param {string} from - 导入方文件相对路径。
 * @param {string} to - 被导入文件相对路径。
 * @returns {string|null} 违规说明；允许时 null。
 */
function goInternalViolation(from, to) {
  const marker = '/internal/'
  const idx = to.lastIndexOf(marker)
  if (idx < 0) return null // 根 internal（internal/...）或路径中无 internal
  const prefix = to.slice(0, idx)
  if (from.startsWith(`${prefix}/`)) return null
  return `${from} imports ${to}, but internal packages under ${prefix}/internal are only importable within ${prefix}/`
}

/**
 * 建立 Rust crate 源码根目录集合（含 `src/lib.rs` / `src/main.rs` 的目录）。
 * @param {Iterable<string>} paths - 已索引文件相对路径。
 * @returns {string[]} 源码根目录（长的优先，供最近祖先匹配）。
 */
function buildRustCrateRoots(paths) {
  const roots = new Set()
  for (const rel of paths) {
    if (rel === 'lib.rs' || rel === 'main.rs') {
      roots.add('.')
    } else if (rel.endsWith('/lib.rs') || rel.endsWith('/main.rs')) {
      roots.add(path.posix.dirname(rel))
    }
  }
  // 长路径优先：嵌套 crate 优先于外层根
  return [...roots].sort((a, b) => b.length - a.length || a.localeCompare(b))
}

/**
 * Rust 文件对应的模块目录：`src/a.rs` 的子模块在 `src/a/`，
 * `src/a/mod.rs`（以及 lib.rs/main.rs）的子模块在其所在目录。
 * @param {string} rel - Rust 文件相对路径。
 * @returns {string} 模块目录相对路径。
 */
function rustModuleDir(rel) {
  const dir = path.posix.dirname(rel)
  const stem = path.posix.basename(rel, '.rs')
  return stem === 'mod' || stem === 'lib' || stem === 'main' ? dir : path.posix.join(dir, stem)
}

/**
 * 在模块目录下按 Rust 模块约定查找 `name.rs` / `name/mod.rs`。
 * @param {string} dir - 模块目录。
 * @param {string} name - 模块名。
 * @param {Set<string>} indexed - 已索引文件集合。
 * @returns {string|null} 命中文件。
 */
function resolveRustMod(dir, name, indexed) {
  for (const candidate of [`${dir}/${name}.rs`, path.posix.join(dir, name, 'mod.rs')]) {
    const normalized = path.posix.normalize(candidate)
    if (indexed.has(normalized)) return normalized
  }
  return null
}

/**
 * 解析 Rust 的显式相对文件路径：`#[path = "…"] mod foo;` 与
 * `include!("…")` 都相对引用方文件目录，越出项目根的路径不建边
 * （`../` 允许，只要归一后仍在项目内）。
 * @param {string} fromRel - 引用方文件相对路径。
 * @param {string} specifier - 属性或宏参数中的字面量路径。
 * @param {Set<string>} indexed - 已索引文件集合。
 * @returns {string|null} 命中文件；越界或未索引返回 null。
 */
function resolveRustModPath(fromRel, specifier, indexed) {
  const normalizedSpec = String(specifier).replace(/\\/g, '/')
  if (path.posix.isAbsolute(normalizedSpec)) return null
  const candidate = path.posix.normalize(path.posix.join(path.posix.dirname(fromRel), normalizedSpec))
  if (candidate === '..' || candidate.startsWith('../')) return null
  return indexed.has(candidate) ? candidate : null
}

/**
 * 从某个基准目录按 use 路径逐段回退，尝试 `a/b.rs` 与 `a/b/mod.rs`。
 * @param {string} baseDir - 基准目录。
 * @param {string[]} segments - use 路径段（不含 crate/self/super）。
 * @param {Set<string>} indexed - 已索引文件集合。
 * @returns {string|null} 命中文件。
 */
function tryRustPath(baseDir, segments, indexed) {
  const base = baseDir === '.' ? '' : baseDir + '/'
  for (let n = segments.length; n >= 1; n--) {
    const sub = segments.slice(0, n).join('/')
    for (const candidate of [`${base}${sub}.rs`, `${base}${sub}/mod.rs`]) {
      const normalized = path.posix.normalize(candidate)
      if (indexed.has(normalized)) return normalized
    }
  }
  // 末段可能是模块文件内的条目（如 `super::hello`，hello 定义在父模块文件里）
  for (const candidate of [`${baseDir}.rs`, path.posix.join(baseDir, 'mod.rs')]) {
    const normalized = path.posix.normalize(candidate)
    if (indexed.has(normalized)) return normalized
  }
  return null
}

/**
 * 从 Cargo.toml 的 `[package]` 段读取包名（`name = "…"`）。
 * @param {string} text - 清单内容。
 * @returns {string|undefined} 包名。
 */
function cargoPackageName(text) {
  let section = ''
  for (const line of text.split(/\r?\n/)) {
    const header = /^\s*\[([^\]]+)\]\s*$/.exec(line)
    if (header) { section = header[1].trim(); continue }
    if (section !== 'package') continue
    const m = /^\s*name\s*=\s*"([^"]+)"/.exec(line)
    if (m) return m[1]
  }
  return undefined
}

/**
 * 提取 Cargo.toml 中的路径依赖（`dep = { path = "../dep" }`）。
 * @param {string} text - 清单内容。
 * @returns {Array<{name:string, path:string}>} 路径依赖。
 */
function cargoPathDependencies(text) {
  const deps = []
  for (const m of text.matchAll(/^\s*([A-Za-z0-9_-]+)\s*=\s*\{([^}]*)\}\s*$/gm)) {
    const pathValue = /path\s*=\s*"([^"]+)"/.exec(m[2])
    if (pathValue) deps.push({ name: m[1], path: pathValue[1] })
  }
  return deps
}

/**
 * 建立 Rust crate 名 → crate 根目录索引：Cargo 包名的 `-` 在代码中写作
 * `_`；路径依赖补全未在清单声明 name 的成员（workspace 成员各自有
 * Cargo.toml，嵌套读取后自动入表）。
 * @param {Record<string,string>} manifestTexts - 清单路径 → 内容。
 * @returns {Map<string,string>} crate 名 → 根目录（根 crate 为 ''）。
 */
function buildRustCrates(manifestTexts) {
  const crates = new Map()
  /**
   * 归一 crate 名（Cargo 允许 `-`，Rust 代码使用 `_`）。
   * @param {string} name - Cargo 包名。
   * @returns {string} 归一后的 crate 名。
   */
  const normalize = name => name.replace(/-/g, '_')
  for (const [rel, text] of Object.entries(manifestTexts)) {
    if (path.posix.basename(rel) !== 'Cargo.toml') continue
    const dir = path.posix.dirname(rel) === '.' ? '' : path.posix.dirname(rel)
    const name = cargoPackageName(text)
    if (name) crates.set(normalize(name), dir)
  }
  for (const [rel, text] of Object.entries(manifestTexts)) {
    if (path.posix.basename(rel) !== 'Cargo.toml') continue
    const baseDir = path.posix.dirname(rel) === '.' ? '' : path.posix.dirname(rel)
    for (const dep of cargoPathDependencies(text)) {
      const target = path.posix.normalize(path.posix.join(baseDir || '.', dep.path))
      const key = normalize(dep.name)
      if (!crates.has(key)) crates.set(key, target === '.' ? '' : target)
    }
  }
  return crates
}

/**
 * Rust crate 的入口文件（`src/lib.rs` 优先，其次 `src/main.rs`）。
 * @param {string} dir - crate 根目录（根 crate 为 ''）。
 * @param {Set<string>} indexed - 已索引文件集合。
 * @returns {string|null} 入口文件；不存在返回 null。
 */
function rustCrateEntry(dir, indexed) {
  const prefix = dir === '' ? '' : `${dir}/`
  for (const candidate of [`${prefix}src/lib.rs`, `${prefix}src/main.rs`, `${prefix}lib.rs`, `${prefix}main.rs`]) {
    const normalized = path.posix.normalize(candidate)
    if (indexed.has(normalized)) return normalized
  }
  return null
}

/**
 * 在给定源码根目录下找 crate 入口 `lib.rs`/`main.rs`。
 * @param {string} root - crate 源码根目录（如 `src` 或 `.`）。
 * @param {Set<string>} indexed - 已索引文件集合。
 * @returns {string|null} 入口文件。
 */
function rustRootEntry(root, indexed) {
  const prefix = root === '.' ? '' : `${root}/`
  for (const candidate of [`${prefix}lib.rs`, `${prefix}main.rs`]) {
    const normalized = path.posix.normalize(candidate)
    if (indexed.has(normalized)) return normalized
  }
  return null
}

/**
 * 取一个 crate 根文件（lib.rs / main.rs）的顶层导出符号名（非显式
 * `exported === false` 的符号均计）。
 * @param {Array<{name?:string, exported?:boolean}>} symbols - 索引符号。
 * @returns {Set<string>} 导出符号名。
 */
function rustRootExportNames(symbols) {
  const names = new Set()
  for (const symbol of symbols ?? []) {
    if (!symbol || typeof symbol.name !== 'string' || symbol.name === '') continue
    if (symbol.exported === false) continue
    names.add(symbol.name)
  }
  return names
}

/**
 * 取一个 crate 根文件的再导出（reexport kind 的 import）：具名累积，
 * 通配 `*` 置 star 标记。
 * @param {Array<{kind?:string, imported?:Array<string>}>} imports - 索引 import 记录。
 * @returns {{names:Set<string>, star:boolean}} 再导出名与通配标记。
 */
function rustRootReexports(imports) {
  const names = new Set()
  let star = false
  for (const imp of imports ?? []) {
    if (imp?.kind !== 'reexport') continue
    for (const name of imp.imported ?? []) {
      if (name === '*') star = true
      else if (typeof name === 'string' && name) names.add(name)
    }
  }
  return { names, star }
}

/**
 * 从 lib.rs / main.rs 收集 crate 入口的可导入符号（供 `use crate::Foo`
 * 的精确入口回退）。
 * @param {Array<{path?:string, symbols?:Array, imports?:Array}>} files - 索引文件。
 * @returns {Map<string, {names:Set<string>, star:boolean}>} 文件 → 导出信息。
 */
function buildRustRootExports(files) {
  const out = new Map()
  for (const file of files) {
    if (!file || typeof file.path !== 'string') continue
    if (!/(?:^|\/)(?:lib|main)\.rs$/.test(file.path)) continue
    const names = rustRootExportNames(file.symbols)
    const reexports = rustRootReexports(file.imports)
    for (const name of reexports.names) names.add(name)
    out.set(file.path, { names, star: reexports.star })
  }
  return out
}

/**
 * 解析 Rust use：crate 从源码根目录、self/super 从当前模块目录；
 * 其它前缀若命中 workspace crate 名，从该 crate 的 `src/` 解析子模块并
 * 回退到 crate 入口；否则按 2015 风格从 crate 根尝试（失败即忽略，
 * 外部 crate 不计边）。
 * @param {string} fromRel - 引用方文件。
 * @param {string} specifier - use 路径（如 crate::a::B）。
 * @param {Set<string>} indexed - 已索引文件集合。
 * @param {string[]} crateRoots - crate 源码根目录（长优先）。
 * @param {Map<string,string>} crates - crate 名 → crate 根目录。
 * @param {Map<string, {names:Set<string>, star:boolean}>} [rootExports] - crate
 *   入口导出名，用于 `use crate::Foo` 的精确入口回退。
 * @returns {string|null} 命中文件。
 */
function resolveRustUse(fromRel, specifier, indexed, crateRoots, crates, rootExports = new Map()) {
  let segments = specifier.split('::').filter(Boolean)
  if (segments.length === 0) return null
  if (segments[0] === 'crate') {
    return resolveCrateUse(segments, fromRel, indexed, crateRoots, rootExports)
  }
  if (segments[0] === 'self' || segments[0] === 'super') {
    return resolveSelfSuperUse(segments, fromRel, indexed)
  }
  const crateDir = crates.get(segments[0])
  if (crateDir !== undefined) {
    return resolveWorkspaceCrateUse(segments, indexed, crateDir)
  }
  return resolveRustFallbackUse(fromRel, segments, indexed, crateRoots)
}

/**
 * `use crate::...`：从所属 crate 根解析子路径；未落到文件时回退到入口
 * 再导出（入口已导出该叶名才命中）。
 * @param {string[]} segments - 全部分段（首个为 `crate`）。
 * @param {string} fromRel - 引用方文件。
 * @param {Set<string>} indexed - 已索引文件集合。
 * @param {string[]} crateRoots - crate 源码根目录（长优先）。
 * @param {Map<string, {names:Set<string>, star:boolean}>} rootExports - crate 入口导出名。
 * @returns {string|null} 命中文件。
 */
function resolveCrateUse(segments, fromRel, indexed, crateRoots, rootExports) {
  const root = crateRoots.find(r => r === '.' || fromRel.startsWith(r + '/'))
  if (!root) return null
  const found = tryRustPath(root, segments.slice(1), indexed)
  if (found) return found
  // 路径未落到文件：可能是入口再导出（use crate::Foo / crate::prelude::Foo）
  const entry = rustRootEntry(root, indexed)
  if (!entry) return null
  const exported = rootExports.get(entry)
  const leaf = segments[segments.length - 1]
  return exported && (exported.star || exported.names.has(leaf)) ? entry : null
}

/**
 * `use self::...` / `use super::...`：从当前模块目录出发（super 逐级
 * 上移），去掉前缀后按子路径解析。
 * @param {string[]} segments - 全部分段（首个为 `self`/`super`）。
 * @param {string} fromRel - 引用方文件。
 * @param {Set<string>} indexed - 已索引文件集合。
 * @returns {string|null} 命中文件。
 */
function resolveSelfSuperUse(segments, fromRel, indexed) {
  let dir = rustModuleDir(fromRel)
  while (segments[0] === 'self' || segments[0] === 'super') {
    if (segments[0] === 'super') dir = path.posix.dirname(dir)
    segments = segments.slice(1)
  }
  return segments.length > 0 ? tryRustPath(dir, segments, indexed) : null
}

/**
 * 命中工作区 crate 名的 `use`：子路径从该 crate 的 `src/` 解析，回退到
 * crate 入口。
 * @param {string[]} segments - 全部分段（首个为 crate 名）。
 * @param {Set<string>} indexed - 已索引文件集合。
 * @param {string} crateDir - crate 根目录（根 crate 为空串）。
 * @returns {string|null} 命中文件。
 */
function resolveWorkspaceCrateUse(segments, indexed, crateDir) {
  const sub = segments.slice(1)
  if (sub.length === 0) return rustCrateEntry(crateDir, indexed)
  const srcDir = crateDir === '' ? 'src' : `${crateDir}/src`
  return tryRustPath(srcDir, sub, indexed) ?? rustCrateEntry(crateDir, indexed)
}

/**
 * 无前缀的 2015 风格 `use`：从所属 crate 根（根目录兜底）解析。
 * @param {string} fromRel - 引用方文件。
 * @param {string[]} segments - 全部分段。
 * @param {Set<string>} indexed - 已索引文件集合。
 * @param {string[]} crateRoots - crate 源码根目录（长优先）。
 * @returns {string|null} 命中文件。
 */
function resolveRustFallbackUse(fromRel, segments, indexed, crateRoots) {
  const root = crateRoots.find(r => r === '.' || fromRel.startsWith(r + '/')) ?? '.'
  return tryRustPath(root, segments, indexed)
}

/**
 * 语言 → 导入解析器表（v0.337 自 resolveImportEdge 的 if 链抽出；每语言至多
 * 一条，c/cpp 与 verilog/systemverilog 共用解析器；未登记语言走 JS/TS 分支）。
 * @typedef {(fromRel:string, imp:import('./deps.js').ImportInfo, ctx:object) => string|null} ImportResolver
 */
const IMPORT_RESOLVERS = {
  python: (fromRel, imp, ctx) => resolvePySpecifier(fromRel, imp.specifier, ctx.indexed, ctx.pythonRoots, imp.imported),
  java: (_fromRel, imp, ctx) => resolveJavaSpecifier(imp.specifier, ctx.javaPaths),
  go: (_fromRel, imp, ctx) => resolveGoSpecifier(imp.specifier, ctx.goModules, ctx.goDirs),
  rust: resolveRustImport,
  csharp: (_fromRel, imp, ctx) => resolveDottedSpecifier(imp.specifier, ctx.dottedPaths.csharp),
  kotlin: (_fromRel, imp, ctx) => resolveDottedSpecifier(imp.specifier, ctx.dottedPaths.kotlin),
  php: resolvePhpImport,
  ruby: (fromRel, imp, ctx) => resolveRubySpecifier(fromRel, imp.specifier, ctx.indexed, ctx.rubyRoots, imp.relative),
  scala: (_fromRel, imp, ctx) => resolveDottedSpecifier(imp.specifier, ctx.dottedPaths.scala),
  swift: (_fromRel, imp, ctx) => resolveSwiftSpecifier(imp.specifier, ctx.swiftTargets),
  dart: resolveDartImport,
  gdscript: resolveGdscriptImport,
  elixir: (_fromRel, imp, ctx) => resolveElixirSpecifier(imp.specifier, ctx.elixirModules),
  ocaml: (fromRel, imp, ctx) => resolveOcamlSpecifier(imp.specifier, fromRel, ctx.ocamlModules),
  fortran: (_fromRel, imp, ctx) => resolveFortranUse(imp.specifier, ctx.fortranModules),
  perl: (fromRel, imp, ctx) => resolvePerlSpecifier(fromRel, imp.specifier, ctx.perlRoots, ctx.indexed),
  pascal: (fromRel, imp, ctx) => resolvePascalUnit(fromRel, imp.specifier, ctx.pascalUnits, ctx.indexed),
  ada: (_fromRel, imp, ctx) => resolveAdaUnit(imp.specifier, ctx.adaUnits),
  verilog: resolveVerilogImport,
  systemverilog: resolveVerilogImport,
  // Objective-C 的 #import 与 C/C++ 的 #include 同语义：#import "…" 先查
  // 引用方目录，两种形式再经 include/src/inc 根；框架头自然不命中
  objc: (fromRel, imp, ctx) => resolveCppInclude(fromRel, imp.specifier, ctx.indexed, ctx.cppRoots, imp.relative),
  c: (fromRel, imp, ctx) => resolveCppInclude(fromRel, imp.specifier, ctx.indexed, ctx.cppRoots, imp.relative),
  cpp: (fromRel, imp, ctx) => resolveCppInclude(fromRel, imp.specifier, ctx.indexed, ctx.cppRoots, imp.relative),
  nix: (fromRel, imp, ctx) => resolveNixPath(fromRel, imp.specifier, ctx.indexed),
  vbnet: (_fromRel, imp, ctx) => resolveDottedSpecifier(imp.specifier, ctx.dottedPaths.vbnet),
  tcl: (fromRel, imp, ctx) => resolveTclSource(fromRel, imp.specifier, ctx.indexed),
  fsharp: (_fromRel, imp, ctx) => resolveFsharpModule(imp.specifier, ctx.fsharpModules),
  haskell: (_fromRel, imp, ctx) => resolveHaskellSpecifier(imp.specifier, ctx.haskellRoots, ctx.indexed),
  erlang: (fromRel, imp, ctx) => resolveErlangInclude(fromRel, imp.specifier, ctx.erlangRoots, ctx.indexed),
  solidity: (fromRel, imp, ctx) => resolveSolidityImport(fromRel, imp.specifier, ctx.indexed),
  clojure: (fromRel, imp, ctx) => resolveClojureSpecifier(imp.specifier, fromRel, ctx.clojureRoots, ctx.indexed),
  hcl: (fromRel, imp, ctx) => resolveHclModule(fromRel, imp.specifier, ctx.indexed),
  groovy: (_fromRel, imp, ctx) => resolveDottedSpecifier(imp.specifier, ctx.dottedPaths.groovy),
  powershell: (fromRel, imp, ctx) => resolvePowershellModule(fromRel, imp.specifier, ctx.indexed),
  lua: (_fromRel, imp, ctx) => resolveLuaSpecifier(imp.specifier, ctx.luaRoots, ctx.indexed),
  zig: (fromRel, imp, ctx) => resolveZigSpecifier(fromRel, imp.specifier, ctx.indexed),
  gleam: (_fromRel, imp, ctx) => resolveGleamSpecifier(imp.specifier, ctx.gleamRoots, ctx.indexed),
  shell: (fromRel, imp, ctx) => resolveShellSpecifier(fromRel, imp.specifier, ctx.indexed),
  r: (fromRel, imp, ctx) => resolveRSpecifier(fromRel, imp.specifier, ctx.indexed),
  julia: (fromRel, imp, ctx) => resolveJuliaInclude(fromRel, imp.specifier, ctx.indexed),
  nim: (fromRel, imp, ctx) => resolveNimSpecifier(fromRel, imp.specifier, ctx.nimRoots, ctx.indexed),
}

/**
 * Rust 导入解析：`mod` 声明按 `mod.rs`/同名目录约定，`mod-path`/`require`
 * 按路径解析，其余相对 `use` 走 crate 内模块根与入口公开导出。
 * @param {string} fromRel - 引用方文件相对路径。
 * @param {import('./deps.js').ImportInfo} imp - 引用记录。
 * @param {object} ctx - 解析上下文。
 * @returns {string|null} 命中的目标文件。
 */
function resolveRustImport(fromRel, imp, ctx) {
  if (imp.kind === 'mod') return resolveRustMod(rustModuleDir(fromRel), imp.specifier, ctx.indexed)
  if (imp.kind === 'mod-path') return resolveRustModPath(fromRel, imp.specifier, ctx.indexed)
  if (imp.kind === 'require') return resolveRustModPath(fromRel, imp.specifier, ctx.indexed)
  return imp.relative ? resolveRustUse(fromRel, imp.specifier, ctx.indexed, ctx.rustRoots, ctx.rustCrates, ctx.rustRootExports) : null
}

/**
 * PHP 导入解析：`require` 走相对文件，其余 composer PSR-4 映射优先
 * （支持任意目录布局），点分后缀匹配兜底。
 * @param {string} fromRel - 引用方文件相对路径。
 * @param {import('./deps.js').ImportInfo} imp - 引用记录。
 * @param {object} ctx - 解析上下文。
 * @returns {string|null} 命中的目标文件。
 */
function resolvePhpImport(fromRel, imp, ctx) {
  if (imp.kind === 'require') return resolveRelativeFile(fromRel, imp.specifier, ctx.indexed)
  return resolvePhpSpecifier(imp.specifier, ctx.phpPsr4, ctx.phpPaths)
    ?? resolveDottedSpecifier(imp.specifier, ctx.dottedPaths.php, { lowercase: true })
}

/**
 * Dart 导入解析：`package:` 协议按包名映射，相对 import 走路径约定。
 * @param {string} fromRel - 引用方文件相对路径。
 * @param {import('./deps.js').ImportInfo} imp - 引用记录。
 * @param {object} ctx - 解析上下文。
 * @returns {string|null} 命中的目标文件。
 */
function resolveDartImport(fromRel, imp, ctx) {
  if (imp.specifier.startsWith('package:')) {
    return resolveDartPackage(imp.specifier, ctx.dartPackages, ctx.indexed)
  }
  return imp.relative ? resolveDartSpecifier(fromRel, imp.specifier, ctx.indexed) : null
}

/**
 * GDScript 导入解析：`extends Base` 按全局 class_name 映射，
 * `preload`/`load`/字符串 extends 走路径。
 * @param {string} fromRel - 引用方文件相对路径。
 * @param {import('./deps.js').ImportInfo} imp - 引用记录。
 * @param {object} ctx - 解析上下文。
 * @returns {string|null} 命中的目标文件。
 */
function resolveGdscriptImport(fromRel, imp, ctx) {
  if (imp.kind === 'extends-class') return ctx.gdscriptClasses.get(imp.specifier) ?? null
  return resolveGodotPath(fromRel, imp.specifier, ctx.indexed)
}

/**
 * Verilog/SystemVerilog 导入解析：`` `include`` 记为 require（文件包含），
 * `` `import pkg::*`` 记为 import（包引用）。
 * @param {string} fromRel - 引用方文件相对路径。
 * @param {import('./deps.js').ImportInfo} imp - 引用记录。
 * @param {object} ctx - 解析上下文。
 * @returns {string|null} 命中的目标文件。
 */
function resolveVerilogImport(fromRel, imp, ctx) {
  if (imp.kind === 'require') {
    return resolveVerilogInclude(fromRel, imp.specifier, ctx.indexed, ctx.verilogRoots, imp.relative)
  }
  return resolveVerilogUnit(imp.specifier, ctx.verilogUnits)
}

/**
 * JS/TS 导入解析：相对 import 走文件路径约定；裸 specifier 先试
 * tsconfig/jsconfig 的 paths/baseUrl 别名，再试 monorepo 工作区包名，外部包不建边。
 * @param {string} fromRel - 引用方文件相对路径。
 * @param {import('./deps.js').ImportInfo} imp - 引用记录。
 * @param {object} ctx - 解析上下文。
 * @returns {string|null} 命中的目标文件。
 */
function resolveJsImport(fromRel, imp, ctx) {
  if (imp.relative) return resolveJsSpecifier(fromRel, imp.specifier, ctx.indexed)
  return resolveJsAlias(fromRel, imp.specifier, ctx.jsAliases, ctx.indexed)
    ?? resolveWorkspaceSpecifier(imp.specifier, ctx.workspacePackages, ctx.indexed)
}

/**
 * 按语言解析单条 import 到本地文件。
 * @param {string} lang - 语言标识。
 * @param {string} fromRel - 引用方文件相对路径。
 * @param {import('./deps.js').ImportInfo} imp - 引用记录。
 * @param {object} ctx - 解析上下文（结构见 IMPORT_RESOLVERS 各解析器）。
 * @returns {string|null} 命中的目标文件；外部或无法解析返回 null。
 */
function resolveImportEdge(lang, fromRel, imp, ctx) {
  const resolver = IMPORT_RESOLVERS[lang] ?? resolveJsImport
  return resolver(fromRel, imp, ctx)
}

/**
 * 解析 JS/TS 默认导入的临时符号标记（`default:Local`）。
 *
 * 目标文件存在**同名导出**时沿用原名；否则沿具名默认导出/再导出链解析到
 * 真实符号（经 barrel 时保留导出名 `default` 供归因），并把本地绑定名写入
 * `aliases` 供词法使用点扫描。解析不到（匿名默认、`export *` 不转发
 * default、笔误）则丢弃标记（文件级边保留）。
 * @param {Array<{to:string, symbols?:string[], aliases?:Array<{from:string,to:string}>}>} edges
 *   依赖边（就地修改）。
 * @param {Array<{path:string, symbols?:Array<{name:string, exported?:boolean, default?:boolean}>}>} files
 *   索引文件。
 * @returns {void}
 */
function resolveDefaultImportSymbols(edges, files) {
  if (!hasDefaultImportMarker(edges)) return
  const byPath = new Map(files.map(file => [file.path, file]))
  const definitions = exportedNamesByFile(files)
  const maps = buildReexportMaps(edges, files)
  for (const edge of edges) {
    if (!Array.isArray(edge.symbols)) continue
    const target = byPath.get(edge.to)
    const exported = (target?.symbols ?? []).filter(symbol =>
      typeof symbol?.name === 'string' && symbol.exported !== false)
    const aliases = defaultImportEdgeAliases(edge)
    const addAlias = aliasAppender(aliases)
    const resolved = []
    for (const name of edge.symbols) {
      const out = resolveOneDefaultName(name, edge, exported, definitions, maps, addAlias)
      if (out !== undefined) resolved.push(out)
    }
    edge.symbols = [...new Set(resolved)]
    if (aliases.length > 0) edge.aliases = aliases
    else delete edge.aliases
  }
}

/**
 * 边表是否存在默认导入标记（`default:` 前缀符号）。
 * @param {Array<{symbols?:Array}>} edges - 依赖边。
 * @returns {boolean} 存在标记为 true。
 */
function hasDefaultImportMarker(edges) {
  return edges.some(edge => Array.isArray(edge.symbols)
    && edge.symbols.some(name => typeof name === 'string' && name.startsWith(JS_DEFAULT_PREFIX)))
}

/**
 * 取一条边的别名列表快照（仅保留 from/to 均为字符串的条目）。
 * @param {{aliases?:Array}} edge - 依赖边。
 * @returns {Array<{from:string, to:string}>} 别名列表。
 */
function defaultImportEdgeAliases(edge) {
  /** @type {Array<{from:string, to:string}>} */
  return Array.isArray(edge.aliases)
    ? edge.aliases.filter(alias => alias && typeof alias.from === 'string' && typeof alias.to === 'string')
    : []
}

/**
 * 构造别名追加工厂（from/to 非空且不同、且未重复时追加）。
 * @param {Array<{from:string, to:string}>} aliases - 别名列表（写入侧）。
 * @returns {(from:string, to:string) => void} 追加函数。
 */
function aliasAppender(aliases) {
  return (from, to) => {
    if (!from || !to || from === to) return
    if (!aliases.some(alias => alias.from === from && alias.to === to)) aliases.push({ from, to })
  }
}

/**
 * 解析一个默认导入符号名的最终引用名（返回 undefined 表示丢弃）。
 * - 非 `default:` 前缀：原样保留；
 * - 目标文件同名导出：沿用既有保守规则，用本地名；
 * - 否则解析具名默认导出（含经 barrel 的再导出）：解析不到则丢弃；
 * - 经 barrel 时保留 barrel 的导出名 `default` 供引用/site 归因，本地
 *   绑定名进入 aliases 供词法扫描。
 * @param {unknown} name - 边的引用符号名。
 * @param {{to:string}} edge - 依赖边。
 * @param {Array<{name:string}>} exported - 目标文件的导出符号。
 * @param {Map<string, Set<string>>} definitions - 文件 → 导出符号名。
 * @param {object} maps - 再导出表。
 * @param {(from:string, to:string) => void} addAlias - 别名追加函数。
 * @returns {string|undefined} 最终引用名；undefined 表示丢弃。
 */
function resolveOneDefaultName(name, edge, exported, definitions, maps, addAlias) {
  if (typeof name !== 'string') return undefined
  if (!name.startsWith(JS_DEFAULT_PREFIX)) return name
  const local = name.slice(JS_DEFAULT_PREFIX.length)
  if (exported.some(symbol => symbol.name === local)) return local
  const origins = resolveReexportOrigins(edge.to, 'default', maps, definitions)
  if (origins.length !== 1) return undefined
  const origin = origins[0]
  if (origin.path === edge.to) {
    addAlias(origin.name, local)
    return origin.name
  }
  addAlias('default', local)
  return 'default'
}

/**
 * 读取并解析单个源码文件（并行 worker 的最小工作单元）。
 * 读取失败或超过单文件上限时返回 skipped，不阻断整体索引。
 * @param {FsService} fs - ctx.fs 服务。
 * @param {{abs:string, rel:string}} entry - 遍历得到的文件条目。
 * @param {Map<string, object>} previousFiles - 旧索引条目表（增量复用与新增/变更归类）。
 * @param {boolean} allowReuse - 解析规则版本是否允许复用旧结果。
 * @returns {Promise<{file: object|null, kind: 'reused'|'added'|'changed'|'skipped', reason?: 'unreadable'|'too-large'}>}
 *   索引条目与增量归类（skipped 时 file 为 null，reason 说明原因）。
 */
async function indexOneFile(fs, entry, previousFiles, allowReuse) {
  const { rel } = entry
  const ext = rel.slice(rel.lastIndexOf('.') + 1)
  const baseLang = EXTENSION_LANGS[ext]
  const text = await readIndexSource(fs, entry)
  if (text === null) return { file: null, kind: 'skipped', reason: 'unreadable' }
  if (text.length > MAX_FILE_BYTES) return { file: null, kind: 'skipped', reason: 'too-large' }
  const lang = detectFileLang(ext, baseLang, text)
  const digest = digestText(text)
  const cached = previousFiles.get(rel)
  let parts
  let kind
  if (allowReuse && cacheEntryReusable(cached, digest, lang)) {
    // 内容未变：复用旧条目的解析结果（提取是 CPU 大头；读盘省不了）
    parts = {
      symbols: cached.symbols,
      imports: cached.imports,
      callSites: cached.callSites,
      classInheritance: cached.classInheritance,
      receiverOrigins: cached.receiverOrigins,
      paramTypes: cached.paramTypes,
      scopes: cached.scopes,
      factoryReturns: cached.factoryReturns,
      ...(cached.callSitesTruncated ? { callSitesTruncated: true } : {}),
    }
    kind = 'reused'
  } else {
    kind = cached ? 'changed' : 'added'
    parts = extractFileParts(text, lang)
  }
  return {
    file: indexFileEntry(rel, lang, text, digest, parts),
    kind,
  }
}

/**
 * 读取一个索引文件的文本（不可读返回 null：权限/IO 问题不阻断整体索引）。
 * @param {FsService} fs - ctx.fs 服务。
 * @param {{abs:string}} entry - 文件条目。
 * @returns {Promise<string|null>} 文本；不可读为 null。
 */
async function readIndexSource(fs, entry) {
  try {
    const target = await fs.resolve(entry.abs)
    return await fs.readText(target)
  } catch {
    return null
  }
}

/**
 * 按内容修正扩展名歧义的语言判定：
 * - `.v` 与 Coq 共用扩展名，避免把证明脚本标成 Verilog；
 * - `.h` 里的 Objective-C 声明（@interface/@protocol）改判为 objc
 *   （提取器仍合并 C/C++ 符号，不丢失结构体/函数）；
 * - `.m` 同时被 MATLAB 使用：无 Objective-C 标记而有 MATLAB 标记时改判。
 * @param {string} ext - 扩展名（无前导点）。
 * @param {string|undefined} lang - 扩展名映射的基准语言。
 * @param {string} text - 文件文本。
 * @returns {string|undefined} 最终语言。
 */
function detectFileLang(ext, lang, text) {
  if (ext === 'v' && lang === 'verilog' && isCoqSource(text)) return 'coq'
  if (ext === 'h' && lang === 'c' && isObjCSource(text)) return 'objc'
  if (ext === 'm' && lang === 'objc' && !isObjCSource(text) && isMatlabSource(text)) return 'matlab'
  return lang
}

/**
 * 判断旧索引条目可复用（摘要一致、语言一致、五个数组字段齐全）。
 * @param {{digest?:string, lang?:string, symbols?:Array, imports?:Array,
 *   callSites?:Array, classInheritance?:Array, receiverOrigins?:Array}|undefined} cached
 *   旧索引条目。
 * @param {string} digest - 当前文件摘要。
 * @param {string|undefined} lang - 当前语言判定。
 * @returns {boolean} 可复用为 true。
 */
function cacheEntryReusable(cached, digest, lang) {
  return !!(cached && cached.digest === digest && cached.lang === lang
    && Array.isArray(cached.symbols) && Array.isArray(cached.imports)
    && Array.isArray(cached.callSites) && Array.isArray(cached.classInheritance)
    && Array.isArray(cached.receiverOrigins))
}

/**
 * 工厂返回类型（v103/v105）：扫描函数/方法体的 `return ClassName(...)` /
 * `return new ClassName(...)` 与签名的返回注解（`-> ClassName` / `-> ClassName
 * | None`）——receiver/链根推断的 producer 是工厂函数名时按返回类收窄
 * （`agent = _get_agent()` 后的 `agent._call_llm(...)`；`bus = get_event_bus()`
 * 返回模块级单例——body 构造扫描够不到，注解是词法证据）。同一函数 body
 * 与注解不一致（条件分支）时不记录（保守）。
 * @param {string} text - 源码全文。
 * @param {object[]} symbols - 文件符号（函数/方法的行区间）。
 * @returns {Map<string, string>|null} 工厂名 → 返回类名（单类工厂）。
 */
function extractFactoryReturns(text, symbols) {
  const lines = text.split('\n')
  /** @type {Map<string, Set<string>>} */
  const returns = new Map()
  for (const sym of symbols) {
    if (!sym || (sym.kind !== 'function' && sym.kind !== 'method')) continue
    if (!Number.isInteger(sym.line) || !Number.isInteger(sym.endLine)) continue
    // 签名注解（v105）：`def f(...) -> ClassName` / `-> ClassName | None`
    const sig = lines[sym.line - 1] ?? ''
    const ann = /->\s*([A-Z_][\w]*)/.exec(sig)
    if (ann) addReturn(returns, sym.name, ann[1])
    // 函数体 return 构造
    for (let i = sym.line; i < sym.endLine && i < lines.length; i += 1) {
      const m = /^\s*return\s+(?:new\s+)?([A-Z_][\w]*)\s*\(/.exec(lines[i])
      if (!m) continue
      addReturn(returns, sym.name, m[1])
    }
  }
  const out = new Map()
  for (const [name, classes] of returns) {
    if (classes.size === 1) out.set(name, [...classes][0])
  }
  return out.size > 0 ? out : null
}

/** 登记一个返回类（同一函数多来源合并；不一致即保守放弃）。 */
function addReturn(returns, name, cls) {
  if (!returns.has(name)) returns.set(name, new Set())
  returns.get(name).add(cls)
}

function extractFileParts(text, lang) {
  const symbols = extractSymbols(text, lang)
  const imports = extractImports(text, lang)
  const extracted = extractCalls(text, symbols, lang)
  // 轻量继承声明（extends / Python 基类），用于 this/super 沿链归因
  return {
    symbols,
    imports,
    callSites: extracted.sites,
    receiverOrigins: extracted.receiverOrigins,
    paramTypes: extracted.paramTypes,
    // 作用域链（v97）：闭包父链追踪所需的 scopes
    scopes: symbols.filter(sym => sym && SCOPE_KINDS.has(sym.kind)),
    // 工厂返回类型（v103）：函数体 `return ClassName(...)` 的返回类——
    // receiver/链根推断的 producer 是工厂函数名时按返回类收窄
    factoryReturns: extractFactoryReturns(text, symbols),
    classInheritance: extractClassInheritance(text, lang),
    ...(extracted.callSitesTruncated ? { callSitesTruncated: true } : {}),
  }
}

/**
 * 组装单文件索引条目。
 * @param {string} rel - 根相对路径。
 * @param {string|undefined} lang - 语言。
 * @param {string} text - 文件文本。
 * @param {string} digest - 摘要。
 * @param {{symbols:Array, imports:Array, callSites:Array,
 *   classInheritance:Array, receiverOrigins:Array}} parts - 提取结果。
 * @returns {object} 索引条目（字段名为历史约定：sizeBytes 值是 readText
 *   解码后的字符数，UTF-8 字节数约为其 1–3 倍，见 schema.js）。
 */
function indexFileEntry(rel, lang, text, digest, parts) {
  return {
    path: rel,
    // 模块归属（目录层级，见 modules.js）：供清单、检索过滤与面板分组
    module: moduleOf(rel),
    lang,
    sizeBytes: text.length,
    lines: countSourceLines(text),
    digest,
    symbols: parts.symbols,
    imports: parts.imports,
    callSites: parts.callSites,
    ...(parts.callSitesTruncated ? { callSitesTruncated: true } : {}),
    classInheritance: parts.classInheritance,
    receiverOrigins: parts.receiverOrigins,
    paramTypes: parts.paramTypes,
    scopes: parts.scopes,
    factoryReturns: parts.factoryReturns,
  }
}

/**
 * 嵌套清单的类别上限规则（根清单由 MANIFEST_FILES 全收，不受上限约束）。
 * 一份文件可能同时命中多条规则（各计数器独立递增；任一规则到上限即跳过）。
 * @type {Array<{kind:string, match:(baseName:string)=>boolean, max:number}>}
 */
const NESTED_MANIFEST_RULES = [
  { kind: 'jsConfig', match: isJsConfigName, max: MAX_JS_CONFIGS },
  { kind: 'cmake', match: baseName => baseName === 'CMakeLists.txt', max: MAX_CMAKE_MANIFESTS },
  { kind: 'goMod', match: baseName => baseName === 'go.mod', max: MAX_GO_MODS },
  { kind: 'composer', match: baseName => baseName === 'composer.json', max: MAX_COMPOSER_MANIFESTS },
  { kind: 'mix', match: baseName => baseName === 'mix.exs', max: MAX_MIX_MANIFESTS },
  { kind: 'gleam', match: baseName => baseName === 'gleam.toml', max: MAX_GLEAM_MANIFESTS },
  { kind: 'zig', match: baseName => baseName === 'build.zig.zon', max: MAX_ZIG_MANIFESTS },
  { kind: 'nimble', match: baseName => baseName.endsWith('.nimble'), max: MAX_NIMBLE_MANIFESTS },
  { kind: 'opam', match: baseName => baseName.endsWith('.opam'), max: MAX_OPAM_MANIFESTS },
  { kind: 'cabal', match: baseName => baseName.endsWith('.cabal'), max: MAX_CABAL_MANIFESTS },
  { kind: 'cargo', match: baseName => baseName === 'Cargo.toml', max: MAX_CARGO_MANIFESTS },
  { kind: 'pubspec', match: baseName => baseName === 'pubspec.yaml', max: MAX_PUBSPEC_MANIFESTS },
  { kind: 'dune', match: baseName => baseName === 'dune-project', max: MAX_DUNE_PROJECTS },
  { kind: 'podfile', match: baseName => baseName === 'Podfile', max: MAX_PODFILE_MANIFESTS },
  {
    kind: 'cartfile',
    match: baseName => baseName === 'Cartfile' || baseName === 'Cartfile.private',
    max: MAX_CARTFILE_MANIFESTS,
  },
  {
    kind: 'podspec',
    match: baseName => baseName.endsWith('.podspec') || baseName.endsWith('.podspec.json'),
    max: MAX_PODSPEC_MANIFESTS,
  },
]

/**
 * 从遍历收集的候选里选择要读取的清单文件：根清单全收；嵌套清单按类别上限
 * （同一文件命中多条规则时各计数器独立递增，任一到上限即整份跳过——与
 * 拆分前的逐条 if 语义逐位一致）。
 * @param {Array<{abs:string, rel:string}>} manifests - walk 收集的清单候选。
 * @returns {Array<{abs:string, rel:string}>} 选中的清单（遍历顺序）。
 */
function selectManifests(manifests) {
  /** @type {Record<string, number>} 各类别已读取计数 */
  const read = {}
  /** @type {Array<{abs:string, rel:string}>} */
  const selected = []
  for (const { abs, rel } of manifests) {
    // 命中任一上限即整份跳过（与拆分前逐条 if 的 continue 逐位一致）
    let capped = false
    if (!MANIFEST_FILES[rel]) {
      const baseName = path.posix.basename(rel)
      for (const rule of NESTED_MANIFEST_RULES) {
        if (!rule.match(baseName)) continue
        const count = read[rule.kind] ?? 0
        if (count >= rule.max) { capped = true; break }
        read[rule.kind] = count + 1
      }
    }
    if (capped) continue
    selected.push({ abs, rel })
  }
  return selected
}

/**
 * 有界并发读取清单文本（远程 fs 每文件一次 RTT）：按选择顺序写回
 * manifestTexts，键顺序与结果完全可复现；读取失败的清单置 null，
 * 只影响技术栈段落，不阻断索引。
 * @param {FsService} fs - ctx.fs 服务。
 * @param {Array<{abs:string, rel:string}>} selectedManifests - 选中的清单。
 * @returns {Promise<Record<string, string>>} 相对路径 → 清单文本。
 */
async function readManifestTexts(fs, selectedManifests) {
  const manifestTextsByIndex = new Array(selectedManifests.length)
  let manifestCursor = 0
  const manifestWorkers = Math.min(MANIFEST_READ_CONCURRENCY, selectedManifests.length)
  await Promise.all(Array.from({ length: manifestWorkers }, async () => {
    while (true) {
      const index = manifestCursor++
      if (index >= selectedManifests.length) return
      try {
        const target = await fs.resolve(selectedManifests[index].abs)
        manifestTextsByIndex[index] = await fs.readText(target)
      } catch {
        manifestTextsByIndex[index] = null
      }
    }
  }))
  /** @type {Record<string, string>} */
  const manifestTexts = {}
  for (let index = 0; index < selectedManifests.length; index++) {
    const text = manifestTextsByIndex[index]
    if (typeof text === 'string') manifestTexts[selectedManifests[index].rel] = text
  }
  return manifestTexts
}

/**
 * 汇总并行解析结果：files 与 reused/added/changed/skipped/skippedTooLarge 计数。
 * 取消后未派发的位置（null）不计入跳过。
 * @param {({file:object|null, kind:string}|null)[]} results - 固定位置的解析结果。
 * @returns {{files:object[], reused:number, added:number, changed:number,
 *   skipped:number, skippedTooLarge:number}} 汇总。
 */
function tallyIndexResults(results) {
  const files = []
  let reused = 0
  let added = 0
  let changed = 0
  let skipped = 0
  let skippedTooLarge = 0
  for (const result of results) {
    if (!result) continue
    if (!result.file) {
      if (result.kind === 'skipped') {
        skipped++
        if (result.reason === 'too-large') skippedTooLarge++
      }
      continue
    }
    files.push(result.file)
    if (result.kind === 'reused') reused++
    else if (result.kind === 'changed') changed++
    else if (result.kind === 'added') added++
  }
  return { files, reused, added, changed, skipped, skippedTooLarge }
}

/**
 * Kotlin 类型通配导入判定用的类型名表：extractKotlin 把 object/enum/annotation
 * 归入 class/type，这里同口径收集每文件的类型名集合。
 * @param {object[]} files - 已解析文件条目。
 * @returns {Map<string, Set<string>>} 文件路径 → 类型名集合。
 */
function collectKotlinTypeNames(files) {
  const kotlinTypeNames = new Map()
  for (const file of files) {
    if (file.lang !== 'kotlin') continue
    const names = new Set()
    for (const symbol of file.symbols ?? []) {
      if (symbol && typeof symbol.name === 'string' && KOTLIN_TYPE_KINDS.has(symbol.kind)) names.add(symbol.name)
    }
    if (names.size > 0) kotlinTypeNames.set(file.path, names)
  }
  return kotlinTypeNames
}

/**
 * 解析全部文件级依赖边（第二遍：需要完整文件集合与清单）。Kotlin
 * `import a.b.C.*` 的前缀可能是类型而非包：类型通配导入该类成员，用
 * 已提取的符号表判定（包通配保持代表文件级，不臆造符号）；自引用边
 * （如目标代表文件 import 自身所在目标）不产生依赖信息；Go internal
 * 跨边界导入收集为告警。
 * @param {object[]} files - 已排序的文件条目。
 * @param {object} resolveCtx - buildIndex 构造的解析上下文。
 * @param {Map<string, Set<string>>} kotlinTypeNames - Kotlin 类型名表。
 * @returns {{edges:Array<object>, internalViolations:Set<string>}} 依赖边与违规集。
 */
function resolveDependencyEdges(files, resolveCtx, kotlinTypeNames) {
  const edges = []
  /** @type {Set<string>} Go internal 可见性违规（去重后进入 warnings）。 */
  const internalViolations = new Set()
  for (const file of files) {
    for (const imp of file.imports ?? []) {
      let resolved = resolveImportEdge(file.lang, file.path, imp, resolveCtx)
      let symbols = imp.imported
      // 类型通配：精确命中前缀对应文件且该文件声明同名类型时，边指向该
      // 类型文件并按 `*` 潜在引用（resolveImportEdge 对包通配只给代表文件）
      const wildcard = kotlinWildcardEdge(file, imp, resolveCtx, kotlinTypeNames)
      if (wildcard) {
        resolved = wildcard.resolved
        symbols = wildcard.symbols
      }
      if (resolved && resolved !== file.path) {
        edges.push(importEdgeRecord(file, imp, resolved, symbols))
        // Go internal 规则：跨边界导入在真实构建中会编译失败，索引阶段告警
        if (file.lang === 'go') {
          const violation = goInternalViolation(file.path, resolved)
          if (violation) internalViolations.add(violation)
        }
      }
    }
  }
  return { edges, internalViolations }
}

/**
 * Kotlin 类型通配导入（`foo.Bar.*`）的边改写：精确命中前缀对应文件且该
 * 文件声明同名类型时，边指向该类型文件并按 `*` 潜在引用。
 * @param {{lang?:string, path:string}} file - 引用方文件。
 * @param {{specifier?:string, imported?:Array}} imp - 导入记录。
 * @param {object} resolveCtx - 解析上下文（dottedPaths 等）。
 * @param {Map<string, Set<string>>} kotlinTypeNames - 文件 → Kotlin 类型名集合。
 * @returns {{resolved:string, symbols:string[]}|null} 改写结果；不适用为 null。
 */
function kotlinWildcardEdge(file, imp, resolveCtx, kotlinTypeNames) {
  if (file.lang !== 'kotlin' || typeof imp.specifier !== 'string' || !imp.specifier.endsWith('.*')
    || !Array.isArray(imp.imported) || imp.imported.length !== 0) return null
  const prefix = imp.specifier.slice(0, -2)
  const typeName = prefix.slice(prefix.lastIndexOf('.') + 1)
  const target = resolveDottedSpecifier(prefix, resolveCtx.dottedPaths.kotlin)
  if (!target || !kotlinTypeNames.get(target)?.has(typeName)) return null
  return { resolved: target, symbols: ['*'] }
}

/**
 * 纯模块导入的本地绑定名（v102）：`import config`（Python）/ `import config
 * from './m'`（JS default）——本地名绑定整个模块对象，receiver 构造调用
 * （`config.LLMConfig(...)`）按模块文件的类收窄。具名导入（`from x
 * import y`）与别名导入（`import x as a`）已有各自登记路径，不重复。
 * dotted 纯导入（`import pkg.mod`）绑定顶层包、receiver 形态够不到，不登记。
 * @param {object|undefined} imp - 导入记录。
 * @returns {string} 本地绑定名（空串=非纯模块导入）。
 */
function pureModuleLocalName(imp) {
  if (!imp || typeof imp.specifier !== 'string' || !imp.specifier) return ''
  const imported = Array.isArray(imp.imported) ? imp.imported : []
  const aliases = Array.isArray(imp.aliases) ? imp.aliases : []
  const hasNamed = imported.some(n => typeof n === 'string' && n && n !== '*' && !n.startsWith('default:'))
  if (hasNamed || aliases.length > 0 || typeof imp.namespace === 'string') return ''
  // JS default 导入（`import config from './m'`）：本地名在 imported 的
  // default: 前缀段；Python `import config`（单段 specifier）：本地名即 specifier
  const defaultName = imported.find(n => typeof n === 'string' && n.startsWith('default:'))
  if (defaultName) return defaultName.slice('default:'.length)
  return imp.specifier.includes('.') ? '' : imp.specifier
}

/**
 * 构造一条依赖边记录（保留引用形态以区分 barrel 的 `export * from` 与
 * 普通命名空间导入；附行号与别名/排除信息）。
 * @param {{path:string}} file - 引用方文件。
 * @param {{kind?:string, line?:number, aliases?:Array, hidden?:Array,
 *   namespace?:string}} imp - 导入记录。
 * @param {string} resolved - 命中目标文件。
 * @param {string[]} symbols - 引用符号列表。
 * @returns {{from:string, to:string, kind:string, line?:number, symbols:string[],
 *   aliases?:Array, hidden?:Array, namespace?:string, moduleLocal?:string}} 边记录。
 */
function importEdgeRecord(file, imp, resolved, symbols) {
  const moduleLocal = pureModuleLocalName(imp)
  return {
    from: file.path,
    to: resolved,
    // 保留引用形态（import/export-from/require/mod）：再导出链解析
    // 需要区分 barrel 的 `export * from` 与普通命名空间导入
    kind: typeof imp.kind === 'string' && imp.kind ? imp.kind : EDGE_KIND_IMPORT,
    // import/use/require 所在行：反向引用可定位到具体语句（v5）
    line: imp.line,
    symbols,
    ...(Array.isArray(imp.aliases) && imp.aliases.length > 0 ? { aliases: imp.aliases } : {}),
    ...(Array.isArray(imp.hidden) && imp.hidden.length > 0 ? { hidden: imp.hidden } : {}),
    // `import * as ns from './m'`（v53 记录 namespace）：ns 绑定整个
    // 模块对象——仓库内目标时作为模块别名参与 receiver 收窄（v82）
    ...(typeof imp.namespace === 'string' && imp.namespace ? { namespace: imp.namespace } : {}),
    ...(moduleLocal ? { moduleLocal } : {}),
  }
}

/**
 * 语言分布（面板与状态工具用；键排序保证 Git diff 稳定）。
 * @param {object[]} files - 文件条目。
 * @returns {Record<string, number>} 语言 → 文件数。
 */
function countLanguagesByFile(files) {
  const languageCounts = {}
  for (const file of files) languageCounts[file.lang] = (languageCounts[file.lang] ?? 0) + 1
  return Object.fromEntries(Object.keys(languageCounts).sort().map(k => [k, languageCounts[k]]))
}

/**
 * Go internal 违规列表上限：极端仓库可能产生大量跨边界导入，
 * 防止 index.json 膨胀。
 * @param {string[]} violations - 去重后的违规列表。
 * @returns {string[]} 有界列表（超限时以省略提示收尾）。
 */
function capInternalWarnings(violations) {
  if (violations.length <= MAX_INTERNAL_WARNINGS) return violations
  return [
    ...violations.slice(0, MAX_INTERNAL_WARNINGS),
    `… ${violations.length - MAX_INTERNAL_WARNINGS} more Go internal visibility violation(s) omitted (capped at ${MAX_INTERNAL_WARNINGS}).`,
  ]
}

/**
 * 构建完整索引文档并写盘。
 * @param {FsService} fs - ctx.fs 服务。
 * @param {string} rootAbs - 项目根绝对路径。
 * @param {BuildOptions} [opts] - 构建选项（opts.previous 为上一版索引，用于增量复用）。
 * @returns {Promise<object>} 索引文档（调用方转成工具结果）。
 */
export async function buildIndex(fs, rootAbs, opts = {}) {
  const startedAt = Date.now()
  const exclude = new Set([...EXCLUDE_DIRS, ...(opts.extraExclude ?? [])])
  const maxFiles = opts.maxFiles ?? MAX_FILES_DEFAULT

  const sourceFiles = []
  const manifests = []
  const budget = { count: 0, stopped: false, aborted: false, ignored: 0, ignoreWarnings: [] }
  const ignore = await loadIgnoreRules(fs, rootAbs)
  await walk(fs, rootAbs, rootAbs, exclude, maxFiles, 0, sourceFiles, manifests, ignore.rules, budget, createDirPrefetcher(fs, WALK_PREFETCH_LIMIT), opts.signal)

  // 第一遍只登记路径（依赖边解析需要全集）
  const indexed = new Set(sourceFiles.map(f => f.rel))
  // 旧索引条目按路径建表，供增量复用判定
  const previousFiles = new Map((opts.previous?.files ?? []).map(f => [f.path, f]))
  // 解析规则升级后，即使源码 digest 没变，也不能复用旧 symbols/imports；
  // 仍保留 previousFiles 以正确报告 changed/removed，而非把全库误报为新增。
  const allowReuse = opts.previous?.parserVersion === INDEX_PARSER_VERSION

  // 函数级调用图独立于文件级 edges：既有 PageRank/环/影响面/层检查等
  // 消费者只读 edges，不会因新增调用边而改变文件级语义。
  // 有界并行读取/解析：worker 从共享游标领取文件，结果写回固定位置，
  // 装配顺序与遍历顺序一致（保证 index.json 可复现、Git diff 稳定）
  const readConcurrency = Number.isInteger(opts.readConcurrency)
    ? Math.min(INDEX_READ_CONCURRENCY_MAX, Math.max(1, opts.readConcurrency))
    : INDEX_READ_CONCURRENCY
  /** @type {({file:object|null, kind:string}|null)[]} */
  const results = new Array(sourceFiles.length).fill(null)
  let cursor = 0
  let aborted = false
  const worker = async () => {
    while (true) {
      // 协作式取消：调用方超时/取消后不再派发新的读盘与解析
      if (aborted || opts.signal?.aborted) { aborted = true; return }
      const position = cursor++
      if (position >= sourceFiles.length) return
      results[position] = await indexOneFile(fs, sourceFiles[position], previousFiles, allowReuse)
    }
  }
  const workerCount = Math.min(readConcurrency, sourceFiles.length)
  await Promise.all(Array.from({ length: workerCount }, () => worker()))
  if (aborted) budget.aborted = true
  const { files, reused, added, changed, skipped, skippedTooLarge } = tallyIndexResults(results)

  // 产物按路径排序：与遍历/后端顺序解耦，index.json 的 Git diff 稳定
  files.sort(comparePath)

  // 清单文件读取与技术栈识别（根清单全收，嵌套清单按类别上限）
  const selectedManifests = selectManifests(manifests)
  const manifestTexts = await readManifestTexts(fs, selectedManifests)
  const stack = detectStack(manifestTexts)
  // R 包的导出以根 NAMESPACE 为权威证据；在卡片/检索使用符号前收紧标记
  applyRNamespaceExports(files, manifestTexts['NAMESPACE'])
  const modules = buildModules(files)

  const jsAliases = buildJsAliasConfigs(manifestTexts)
  const resolveCtx = {
    indexed,
    javaPaths: buildJavaPaths(indexed),
    goDirs: buildGoDirs(indexed),
    goModules: goModules(manifestTexts),
    rustRoots: buildRustCrateRoots(indexed),
    rustCrates: buildRustCrates(manifestTexts),
    rustRootExports: buildRustRootExports(files),
    swiftTargets: buildSwiftTargets(indexed, parseSwiftTargetPaths(manifestTexts['Package.swift'])),
    jsAliases,
    workspacePackages: buildWorkspacePackages(manifestTexts),
    dartPackages: buildDartPackages(manifestTexts),
    elixirModules: buildElixirModules(files),
    gdscriptClasses: buildGdscriptClasses(files),
    ocamlModules: buildOcamlModules(files),
    fortranModules: buildFortranModules(files),
    perlRoots: buildPerlRoots(indexed),
    pascalUnits: buildPascalUnits(files),
    adaUnits: buildAdaUnits(files),
    fsharpModules: buildFsharpModules(files),
    verilogRoots: buildVerilogRoots(indexed),
    verilogUnits: buildVerilogUnits(files),
    haskellRoots: buildHaskellRoots(indexed, cabalSourceDirs(manifestTexts)),
    erlangRoots: buildErlangRoots(indexed),
    clojureRoots: buildClojureRoots(indexed),
    luaRoots: buildLuaRoots(indexed),
    gleamRoots: buildGleamRoots(indexed),
    nimRoots: buildNimRoots(indexed),
    phpPsr4: buildPhpPsr4(manifestTexts),
    phpPaths: buildPhpPaths(indexed),
    pythonRoots: buildPythonRoots(indexed, pyprojectRoots(manifestTexts['pyproject.toml'])),
    rubyRoots: buildRubyRoots(indexed),
    cppRoots: buildCppRoots(indexed),
    dottedPaths: {
      csharp: buildDottedPaths(indexed, ['.cs']),
      kotlin: buildDottedPaths(indexed, ['.kt']),
      php: buildDottedPaths(indexed, ['.php'], { lowercase: true }),
      scala: buildDottedPaths(indexed, ['.scala']),
      groovy: buildDottedPaths(indexed, ['.groovy', '.java']),
      vbnet: buildDottedPaths(indexed, ['.vb']),
    },
  }
  // 依赖边第二遍：需要完整文件集合与清单（go.mod 的 module 前缀、
  // Rust crate 根、Java 包路径），因此放在第一遍解析之后统一解析。
  // JS/TS 额外建立别名配置（就近优先）与工作区包索引。
  const { edges, internalViolations } = resolveDependencyEdges(files, resolveCtx, collectKotlinTypeNames(files))

  // 边按 from/行号/to 排序：同一文件内保持源码顺序，跨文件可复现
  edges.sort((a, b) => (a.from === b.from ? 0 : a.from < b.from ? -1 : 1)
    || (a.line ?? 0) - (b.line ?? 0)
    || (a.to === b.to ? 0 : a.to < b.to ? -1 : 1))
  // JS 默认导入的临时标记需要目标文件符号表，统一在边排序后解析
  resolveDefaultImportSymbols(edges, files)

  // 调用图在所有文件解析完成后统一解析（需要全局符号表做唯一定义归因）
  const {
    calls,
    truncated: callsTruncated,
    edgesDropped: callsEdgesDropped,
    ambiguous: callsAmbiguous,
    unresolved: callsUnresolved,
    external: callsExternal,
  } = buildCallEdges(files, edges, null, null, stack?.externalNpmSpecifiers)

  const languages = countLanguagesByFile(files)

  // Git 溯源（只读 .git/HEAD，不执行命令；非 Git 仓库为 null）
  const git = await readGitInfo(fs, rootAbs)

  const internalWarnings = capInternalWarnings([...internalViolations])

  const doc = {
    schemaVersion: INDEX_SCHEMA_VERSION,
    parserVersion: INDEX_PARSER_VERSION,
    generatedAt: new Date().toISOString(),
    root: '.',
    stats: {
      files: files.length,
      symbols: files.reduce((n, f) => n + f.symbols.length, 0),
      edges: edges.length,
      // 函数级调用图：calls 为唯一定义归因后的边；ambiguous/unresolved 是
      // 因歧义/未找到而未建边的调用点（诚实披露，不假装全覆盖）
      calls: calls.length,
      callsTruncated,
      // 全库边上限外另弃的边数（触顶后继续裁决、不再存边；与 callsTruncated
      // 一起披露截断规模，旧索引缺省视为 0）
      callsEdgesDropped,
      // 命中单文件调用点上限的文件数（files[].callSitesTruncated 的汇总；
      // 这些文件尾部调用点未提取，与全库边截断分开披露）
      callSitesTruncatedFiles: files.reduce((n, f) => n + (f.callSitesTruncated ? 1 : 0), 0),
      callsAmbiguous,
      callsUnresolved,
      // 已知外部 API 调用：正确不建边，与真正的召回缺口分开披露
      callsExternal,
      modules: modules.length,
      languages,
      durationMs: Date.now() - startedAt,
      // capped 的真值：遍历确实因预算提前终止（而非"恰好收集到 maxFiles 个
      // 源码文件"——预算对全部路过文件计数，非源码文件同样消耗它）
      capped: budget.stopped,
      // 调用方取消：docs 为部分结果，调用方不得写盘覆盖旧索引
      aborted: budget.aborted,
      ignored: budget.ignored,
      // 读取失败或超过单文件上限而未索引的源码文件（不静默丢文件）
      skipped,
      skippedTooLarge,
      reused,
      added,
      changed,
      // 删除只在完整遍历时可信：预算截断/取消时未扫到的旧文件不是"删除"
      removed: !budget.stopped && !budget.aborted
        ? [...previousFiles.keys()].filter(rel => !indexed.has(rel)).length
        : 0,
    },
    stack,
    modules,
    files,
    edges,
    calls,
    ...(git ? { git } : {}),
    ...(ignore.warnings.length > 0 || budget.ignoreWarnings.length > 0 || skipped > 0 || internalWarnings.length > 0
      ? {
        warnings: [
          ...ignore.warnings,
          ...budget.ignoreWarnings,
          ...(skipped > 0
            ? [`${skipped} source file(s) skipped (unreadable or above the per-file size limit); they are absent from the index.`]
            : []),
          ...internalWarnings,
        ],
      }
      : {}),
  }
  return doc
}
