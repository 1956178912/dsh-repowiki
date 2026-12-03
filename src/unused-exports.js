// @ts-check
/**
 * 未被内部引用的导出（保守检测，纯函数）。
 *
 * 只回答"导出符号没有任何具名 import 证据"，不宣称死代码：公共 API、
 * 入口文件、默认导出、动态导入与测试专用导出都可能是合法的。为了不把
 * "无法判断"当成"未使用"，只审计满足以下条件的文件：
 * - 至少有一条入边；
 * - 所有入边都带具名符号（默认导入、副作用导入、C/Go 等无符号级导入
 *   信息的引用会让该文件整体跳过）。
 * 无入边的文件（可能是入口或被外部消费）同样跳过，并计入 skippedFiles。
 */

/** 返回的文件数上限。 */
export const MAX_UNUSED_FILES = 10

/** 每个文件返回的符号数上限。 */
export const MAX_UNUSED_SYMBOLS_PER_FILE = 10

/**
 * 索引文件条目（本模块只读取 path 与 symbols）。
 * @typedef {{path:string, symbols?:Array<{name?:string, kind?:string, line?:number, exported?:boolean}>}} UnusedIndexFile
 */

/**
 * 索引边（本模块只读取 from/to/symbols）。
 * @typedef {{from:string, to:string, symbols?:string[]}} UnusedIndexEdge
 */

/**
 * 归一化未使用导出检测的两级明细上限。
 * @param {{maxFiles?:number, maxSymbolsPerFile?:number}} options - 调用方上限覆盖。
 * @returns {{maxFiles:number, maxSymbols:number}} 生效上限。
 */
function unusedExportLimits(options) {
  const maxFiles = Number.isInteger(options.maxFiles) && options.maxFiles > 0
    ? Math.floor(options.maxFiles)
    : MAX_UNUSED_FILES
  const maxSymbols = Number.isInteger(options.maxSymbolsPerFile) && options.maxSymbolsPerFile > 0
    ? Math.floor(options.maxSymbolsPerFile)
    : MAX_UNUSED_SYMBOLS_PER_FILE
  return { maxFiles, maxSymbols }
}

/**
 * 由索引边汇总每个目标文件的具名入导入集合与"存在无名入边"标记。
 * @param {Array<UnusedIndexEdge>} edges - 索引边。
 * @returns {Map<string, {named:Set<string>, unnamed:boolean}>} 目标文件 → 入导入信息。
 */
function inboundNamedImports(edges) {
  /** @type {Map<string, {named:Set<string>, unnamed:boolean}>} */
  const inbound = new Map()
  for (const edge of Array.isArray(edges) ? edges : []) {
    if (!edge || typeof edge.from !== 'string' || typeof edge.to !== 'string') continue
    if (edge.from === edge.to) continue
    let entry = inbound.get(edge.to)
    if (!entry) {
      entry = { named: new Set(), unnamed: false }
      inbound.set(edge.to, entry)
    }
    const names = (Array.isArray(edge.symbols) ? edge.symbols : [])
      .filter(name => typeof name === 'string' && name.length > 0)
    if (names.length === 0) entry.unnamed = true
    for (const name of names) entry.named.add(name)
  }
  return inbound
}

/**
 * 取一个文件中可审计的具名导出符号（排除 default；无导出的文件不算数）。
 * @param {UnusedIndexFile} file - 索引文件条目。
 * @returns {Array<{name:string, kind?:string, line?:number}>} 具名导出符号。
 */
function exportedSymbols(file) {
  const out = []
  for (const symbol of file.symbols ?? []) {
    if (symbol && symbol.exported === true
      && typeof symbol.name === 'string'
      && symbol.name.length > 0
      && symbol.name !== 'default') {
      out.push({ ...symbol, name: symbol.name })
    }
  }
  return out
}

/**
 * 把导出符号规范化为明细条目（kind/line 缺省值与历史上一致）。
 * @param {{name:string, kind?:string, line?:number}} symbol - 导出符号。
 * @returns {{name:string, kind:string, line:number}} 规范化条目。
 */
function unusedSymbolEntry(symbol) {
  return {
    name: symbol.name,
    kind: typeof symbol.kind === 'string' ? symbol.kind : '',
    line: Number.isInteger(symbol.line) && symbol.line > 0 ? symbol.line : 0,
  }
}

/**
 * 判定明细是否被任一上限截断（文件级或符号级）。
 * @param {Array<{hidden:number}>} files - 已收集的文件明细。
 * @param {number} maxFiles - 文件级上限。
 * @returns {boolean} 存在截断为 true。
 */
function unusedExportsTruncated(files, maxFiles) {
  return files.length > maxFiles || files.some(file => file.hidden > 0)
}

/**
 * 计算未被内部具名导入的导出符号。
 * @param {{files?:UnusedIndexFile[], edges?:UnusedIndexEdge[]}} index - 索引文档。
 * @param {{maxFiles?:number, maxSymbolsPerFile?:number}} [options] - 明细上限。
 * @returns {{total:number, exportedTotal:number, skippedFiles:number,
 *   files:Array<{path:string, symbols:Array<{name:string, kind:string, line:number}>}>,
 *   truncated:boolean}} 统计与有界明细。
 */
export function unusedExports(index, options = {}) {
  const { maxFiles, maxSymbols } = unusedExportLimits(options)
  const inbound = inboundNamedImports(index?.edges)
  let total = 0
  let exportedTotal = 0
  let skippedFiles = 0
  /** @type {Array<{path:string, symbols:Array<{name:string, kind:string, line:number}>, hidden:number}>} */
  const files = []
  const sortedFiles = [...(Array.isArray(index?.files) ? index.files : [])]
    .filter(file => file && typeof file.path === 'string')
    .sort((a, b) => a.path.localeCompare(b.path))
  for (const file of sortedFiles) {
    const exported = exportedSymbols(file)
    if (exported.length === 0) continue
    const entry = inbound.get(file.path)
    if (!entry || entry.unnamed) {
      skippedFiles++
      continue
    }
    exportedTotal += exported.length
    const unused = exported
      .filter(symbol => !entry.named.has(symbol.name))
      .map(unusedSymbolEntry)
      .sort((a, b) => a.line - b.line || a.name.localeCompare(b.name))
    if (unused.length === 0) continue
    total += unused.length
    files.push({
      path: file.path,
      symbols: unused.slice(0, maxSymbols),
      hidden: Math.max(0, unused.length - maxSymbols),
    })
  }
  return {
    total,
    exportedTotal,
    skippedFiles,
    files: files.slice(0, maxFiles),
    truncated: unusedExportsTruncated(files, maxFiles),
  }
}
