/**
 * 资产层：定位项目资产根、读写 index.json 与知识卡片（全部经 ctx.fs）。
 *
 * 设计依据：
 * - 方案 §9.1：资产文件一律走 ctx.fs（resolve/readText/write），不裸用
 *   node fs，以保持策略一致性与跨后端行为一致。
 * - 方案 §8.2-1：会话 cwd 可变，资产定位先从当前目录向上查找已存在的
 *   .dsh-repowiki/，找不到再以当前目录为根新建（与"资产放仓库根"的
 *   设计语义一致）。
 * - 依赖注入：本模块所有函数接收 fs（ctx.fs）作为参数，纯函数化，
 *   单元测试传入最小 fake fs 即可。
 */

import * as path from 'node:path'
import {
  ASSET_DIR, INDEX_REL_PATH, INDEX_SCHEMA_VERSION, INDEX_COMPATIBLE_VERSIONS, DEFAULT_RESULT_LIMIT,
} from './schema.js'
import { moduleOf, buildModules } from './modules.js'
import { writeTextVerified, projectRelativePath, isMissingError } from './util.js'

/**
 * 定位结果。
 * @typedef {Object} AssetRoot
 * @property {string} root - 资产根目录的绝对路径（.dsh-repowiki 的父目录）。
 * @property {string} assetDir - .dsh-repowiki 的绝对路径。
 * @property {boolean} created - 本次调用前资产目录是否不存在（新建语义）。
 */

/**
 * 判断目录是否存在且为目录。
 * @param {FsService} fs - ctx.fs 服务。
 * @param {string} dirPath - 绝对路径。
 * @returns {Promise<boolean>} 目录存在且为目录。
 */
async function isDirectory(fs, dirPath) {
  try {
    const target = await fs.resolve(dirPath)
    const info = await fs.stat(target)
    return info?.type === 'directory'
  } catch {
    return false
  }
}

/**
 * 解析资产根：从 startDir 向上查找已存在的 .dsh-repowiki/；
 * 找不到则把 startDir 自身作为根（并不立即创建目录——写盘由
 * writeIndex 隐式完成，避免只读调用留下空目录）。
 * @param {FsService} fs - ctx.fs 服务。
 * @param {string} startDir - 起点（一般是会话当前目录）。
 * @returns {Promise<AssetRoot>} 资产根定位结果。
 */
export async function resolveAssetRoot(fs, startDir) {
  // 向上最多走到文件系统根；每层检查 .dsh-repowiki 是否存在
  let current = path.resolve(startDir)
  const visited = new Set()
  while (!visited.has(current)) {
    visited.add(current)
    if (await isDirectory(fs, path.join(current, ASSET_DIR))) {
      return {
        root: current,
        assetDir: path.join(current, ASSET_DIR),
        created: false,
      }
    }
    const parent = path.dirname(current)
    if (parent === current) break
    current = parent
  }
  return {
    root: path.resolve(startDir),
    assetDir: path.join(path.resolve(startDir), ASSET_DIR),
    created: true,
  }
}

/**
 * 清洗索引的不可信文件条目：非对象或越界/绝对路径的文件被丢弃，
 * 返回保留文件（path 已规整为仓库相对路径）与前 5 条原始不安全路径。
 * @param {Array<object>} rawFiles - 索引原始 files 数组。
 * @returns {{files:object[], unsafePaths:string[]}} 保留文件与不安全路径。
 */
function sanitizeIndexFiles(rawFiles) {
  const files = []
  const unsafePaths = []
  for (const file of rawFiles) {
    if (!file || typeof file !== 'object') continue
    const safe = projectRelativePath(file.path)
    if (!safe) {
      if (unsafePaths.length < 5) unsafePaths.push(typeof file.path === 'string' ? file.path : '')
      continue
    }
    file.path = safe
    files.push(file)
  }
  return { files, unsafePaths }
}

/**
 * 从不可信边集合中保留两端都在已知文件集合内的条目（仓库外路径一律丢弃）。
 * @param {Array<object>} raw - 原始边（edges 或 calls）。
 * @param {Set<string>} knownPaths - 保留文件的路径集合。
 * @returns {Array<object>} 过滤后的边。
 */
function knownPathEntries(raw, knownPaths) {
  return raw.filter(edge => edge && typeof edge === 'object'
    && knownPaths.has(edge.from) && knownPaths.has(edge.to))
}

/**
 * 补齐调用点缺省值（旧索引无 callSites 时给空数组，不改变已有字段）。
 * @param {object[]} files - 保留文件。
 * @returns {void} 就地修改。
 */
function ensureCallSites(files) {
  for (const file of files) {
    if (!Array.isArray(file.callSites)) file.callSites = []
  }
}

/**
 * 汇总被丢弃的条目计数（任意一类丢弃即生成 untrusted 报告）。
 * @param {number} droppedFiles - 丢弃的文件数。
 * @param {number} droppedEdges - 丢弃的边数。
 * @param {number} droppedCalls - 丢弃的调用边数。
 * @param {string[]} unsafePaths - 原始不安全路径（前 5 条）。
 * @returns {object|undefined} untrusted 报告；无丢弃时 undefined。
 */
function untrustedCounts(droppedFiles, droppedEdges, droppedCalls, unsafePaths) {
  if (droppedFiles > 0 || droppedEdges > 0 || droppedCalls > 0) {
    return {
      files: droppedFiles,
      edges: droppedEdges,
      ...(droppedCalls > 0 ? { calls: droppedCalls } : {}),
      paths: unsafePaths,
    }
  }
  return undefined
}

/**
 * 旧版本 → v4 的内存兼容层：只补派生字段（模块归属/模块表），不改变磁盘内容。
 * @param {object} doc - 索引文档。
 * @param {object[]} files - 保留文件。
 * @returns {void} 就地修改。
 */
function compatModuleLayer(doc, files) {
  if (doc.schemaVersion !== INDEX_SCHEMA_VERSION) {
    for (const file of files) {
      if (typeof file.module !== 'string' || !file.module) file.module = moduleOf(file.path)
    }
    doc.modules = buildModules(files)
    if (doc.stats && typeof doc.stats === 'object') doc.stats.modules = doc.modules.length
  } else if (!Array.isArray(doc.modules)) {
    doc.modules = buildModules(files)
  }
}

/**
 * 统计语言分布写入 stats.languages（缺失时补，旧索引兼容）。
 * @param {object} doc - 索引文档。
 * @param {object[]} files - 保留文件。
 * @returns {void} 就地修改。
 */
function compatLanguagesStat(doc, files) {
  if (doc.stats && typeof doc.stats === 'object' && !doc.stats.languages) {
    const counts = {}
    for (const file of files) {
      if (typeof file.lang === 'string') counts[file.lang] = (counts[file.lang] ?? 0) + 1
    }
    doc.stats.languages = Object.fromEntries(Object.keys(counts).sort().map(k => [k, counts[k]]))
  }
}

/**
 * 读取索引并做版本校验与路径净化，返回失败原因（诊断用）。
 *
 * reason 取值：
 * - ok：读取并净化成功；
 * - missing：文件不存在（正常初始状态，不告警）；
 * - unreadable：文件存在但后端读失败（权限/网络/后端异常）；
 * - corrupt：JSON 非法或结构异常；
 * - incompatible：schemaVersion 缺失或不在兼容集合内。
 *
 * 早期实现把所有异常折叠为 null，权限错误与"尚未生成索引"无法区分，
 * 工具层只能统一提示"请重建"，丢掉了真正的诊断线索。
 *
 * 索引随 Git 传播，`files[].path` 与 `edges[]` 属于不可信输入：越界/
 * 绝对路径的文件被丢弃，指向被丢弃文件的边一并丢弃，并在 `untrusted`
 * 中记录计数（files/edges）与前 5 条原始路径，避免读取仓库外文件。
 * @param {FsService} fs - ctx.fs 服务。
 * @param {string} root - 资产根目录绝对路径（.dsh-repowiki 的父目录）。
 * @returns {Promise<{doc:object|null, reason:'ok'|'missing'|'unreadable'|'corrupt'|'incompatible',
 *   error:string}>} 索引文档与读取结论。
 */
export async function readIndexDetailed(fs, root) {
  let text
  try {
    const target = await fs.resolve(INDEX_REL_PATH, { cwd: root })
    text = await fs.readText(target)
  } catch (err) {
    const missing = isMissingError(err)
    return {
      doc: null,
      reason: missing ? 'missing' : 'unreadable',
      error: missing ? '' : (err?.message ?? String(err)),
    }
  }
  let doc
  try {
    doc = JSON.parse(text)
  } catch (err) {
    return { doc: null, reason: 'corrupt', error: err?.message ?? 'invalid JSON' }
  }
  // 版本校验：缺失/未知版本即视为不可用（方案 §10.3-4）
  if (typeof doc?.schemaVersion !== 'number' || !INDEX_COMPATIBLE_VERSIONS.has(doc.schemaVersion)) {
    return {
      doc: null,
      reason: 'incompatible',
      error: `schemaVersion ${String(doc?.schemaVersion ?? 'missing')}`,
    }
  }
  try {
    const rawFiles = Array.isArray(doc.files) ? doc.files : []
    const { files, unsafePaths } = sanitizeIndexFiles(rawFiles)
    const rawEdges = Array.isArray(doc.edges) ? doc.edges : []
    const knownPaths = new Set(files.map(file => file.path))
    // 调用图与文件级 edges 同属不可信输入：越界端点一并丢弃，防止仓库外
    // 路径借调用边进入工具结果（旧索引无 calls，补空数组兼容）
    const edges = knownPathEntries(rawEdges, knownPaths)
    const rawCalls = Array.isArray(doc.calls) ? doc.calls : []
    const calls = knownPathEntries(rawCalls, knownPaths)
    doc.files = files
    doc.edges = edges
    doc.calls = calls
    ensureCallSites(files)
    const dropped = untrustedCounts(
      rawFiles.length - files.length,
      rawEdges.length - edges.length,
      rawCalls.length - calls.length,
      unsafePaths,
    )
    if (dropped) doc.untrusted = dropped
    compatModuleLayer(doc, files)
    compatLanguagesStat(doc, files)
    return { doc, reason: 'ok', error: '' }
  } catch (err) {
    return { doc: null, reason: 'corrupt', error: err?.message ?? 'normalization failed' }
  }
}

/**
 * 读取索引（兼容包装）：任何失败一律返回 null。
 *
 * 需要区分"缺失/不可读/损坏/版本不兼容"时改用 readIndexDetailed。
 * @param {FsService} fs - ctx.fs 服务。
 * @param {string} root - 资产根目录绝对路径（.dsh-repowiki 的父目录）。
 * @returns {Promise<object|null>} 索引文档；不存在/不可用返回 null。
 */
export async function readIndex(fs, root) {
  return (await readIndexDetailed(fs, root)).doc
}

/**
 * 写入索引（JSON、LF、2 空格缩进，便于 diff 与 Git 共享）。
 * @param {FsService} fs - ctx.fs 服务。
 * @param {string} root - 资产根目录绝对路径。
 * @param {object} doc - 索引文档。
 * @returns {Promise<string>} 写入文件的 displayPath。
 */
export async function writeIndex(fs, root, doc) {
  const target = await fs.resolve(INDEX_REL_PATH, { cwd: root })
  await writeTextVerified(fs, target, JSON.stringify(doc, null, 2) + '\n')
  return target.displayPath
}

/**
 * 符号名与查询的匹配强度：精确 3 > 前缀 2 > 子串 1 > 不匹配 0。
 * @param {string} name - 符号名。
 * @param {string} query - 已小写化的查询。
 * @returns {number} 匹配强度。
 */
function symbolMatchScore(name, query) {
  const lower = name.toLowerCase()
  if (lower === query) return 3
  if (lower.startsWith(query)) return 2
  return lower.includes(query) ? 1 : 0
}

/**
 * 归一化检索参数（offset 仅正整数生效，其余按原值规整）。
 * @param {object} opts - 原始检索参数：
 *   - query：符号名子串（大小写不敏感）；为空则不做名称过滤。
 *   - kind：符号种类过滤（function/class/method/variable/interface/type）。
 *   - pathPrefix：文件路径子串过滤。
 *   - module：模块路径精确过滤（旧索引无 module 字段时按路径实时推导，
 *     含子模块前缀匹配）。
 *   - lang：语言标识过滤（如 typescript / python / go）。
 *   - exportedOnly：仅返回公开/导出符号。
 *   - limit：结果上限（默认 DEFAULT_RESULT_LIMIT）。
 *   - offset：跳过前 N 个匹配（分页，默认 0）。
 * @returns {{limit:number, offset:number, query?:string, kind?:string,
 *   prefix?:string, wantedModule?:string, wantedLang?:string,
 *   exportedOnly:boolean}} 规整后的检索请求。
 */
function searchRequest(opts) {
  return {
    limit: opts.limit ?? DEFAULT_RESULT_LIMIT,
    offset: Number.isInteger(opts.offset) && opts.offset > 0 ? opts.offset : 0,
    query: opts.query?.trim().toLowerCase(),
    kind: opts.kind,
    prefix: opts.pathPrefix?.trim(),
    wantedModule: opts.module?.trim(),
    wantedLang: opts.lang?.trim(),
    exportedOnly: opts.exportedOnly === true,
  }
}

/**
 * 文件级过滤：模块（旧索引无 module 字段时按路径实时推导，含子模块前缀
 * 匹配）、路径子串、语言标识。
 * @param {{path:string, module?:string, lang?:string}} file - 索引文件条目。
 * @param {{prefix?:string, wantedLang?:string, wantedModule?:string}} filters
 *   文件级过滤参数。
 * @returns {boolean} 通过为 true。
 */
function fileMatches(file, { prefix, wantedLang, wantedModule }) {
  if (wantedModule) {
    const actual = file.module ?? moduleOf(file.path)
    if (actual !== wantedModule && !actual.startsWith(`${wantedModule}/`)) return false
  }
  if (prefix && !file.path.includes(prefix)) return false
  if (wantedLang && file.lang !== wantedLang) return false
  return true
}

/**
 * 单文件的符号命中：按种类/导出过滤并评分（无查询词时全部计 0 分入选）。
 * @param {{symbols?:object[]}} file - 索引文件条目。
 * @param {{query?:string, kind?:string, exportedOnly:boolean}} filters
 *   符号级过滤参数。
 * @returns {Array<{sym:object, score:number}>} 命中符号与得分。
 */
function fileSymbolHits(file, { query, kind, exportedOnly }) {
  /** @type {{sym:object, score:number}[]} */
  const hits = []
  for (const sym of file.symbols ?? []) {
    if (kind && sym.kind !== kind) continue
    if (exportedOnly && sym.exported !== true) continue
    const score = query ? symbolMatchScore(sym.name, query) : 0
    if (query && score === 0) continue
    hits.push({ sym, score })
  }
  return hits
}

/**
 * 命中符号排序：命中强度降序；同强度内导出符号优先，再按定义行号
 * 保持阅读顺序。
 * @param {Array<{sym:object, score:number}>} hits - 命中符号。
 * @returns {void} 原地排序。
 */
function sortSymbolHitsByQuery(hits) {
  hits.sort((a, b) => (b.score - a.score)
    || (Number(b.sym.exported === true) - Number(a.sym.exported === true))
    || ((a.sym.line ?? 0) - (b.sym.line ?? 0)))
}

/**
 * 是否为"列举全部"模式（无任何过滤条件；注意不含模块过滤——
 * 模块浏览时模块内零命中文件仍需列出）。
 * @param {{query?:string, kind?:string, prefix?:string, wantedLang?:string,
 *   exportedOnly:boolean}} filters - 符号级与文件级过滤参数。
 * @returns {boolean} 列举全部模式为 true。
 */
function listAllSearch({ query, kind, prefix, wantedLang, exportedOnly }) {
  return !query && !kind && !prefix && !wantedLang && !exportedOnly
}

/**
 * 索引符号检索：按符号名子串（大小写不敏感）、种类、路径前缀、模块、
 * 语言与导出标志过滤，返回分页结果（文件按最佳命中排序，保证输出稳定）。
 * @param {object} index - readIndex 返回的索引。
 * @param {object} [opts] - 检索参数（见 searchRequest）。
 * @returns {{matches:Array, total:number, truncated:boolean}} 检索结果。
 */
export function searchIndex(index, opts = {}) {
  const req = searchRequest(opts)
  const { limit, offset, query } = req
  const fileFilters = { prefix: req.prefix, wantedLang: req.wantedLang, wantedModule: req.wantedModule }
  const symbolFilters = { query, kind: req.kind, exportedOnly: req.exportedOnly }
  const matches = []
  for (const file of index.files ?? []) {
    if (!fileMatches(file, fileFilters)) continue
    const hits = fileSymbolHits(file, symbolFilters)
    // 模块过滤不进入列举全部判定：模块浏览需要列出模块内的空命中文件
    if (hits.length === 0 && !listAllSearch(symbolFilters)) continue
    if (query) sortSymbolHitsByQuery(hits)
    const best = query ? hits.reduce((n, hit) => Math.max(n, hit.score), 0) : 0
    matches.push({ path: file.path, lang: file.lang, symbols: hits.map(hit => hit.sym), best })
  }
  // 文件按最佳命中排序；分数相同按路径，保证输出稳定
  if (query) matches.sort((a, b) => (b.best - a.best) || a.path.localeCompare(b.path))
  const total = matches.length
  const truncated = total > offset + limit
  const page = matches.slice(offset, offset + limit)
  return {
    matches: page.map(({ path, lang, symbols }) => ({ path, lang, symbols })),
    total,
    truncated,
  }
}
