// @ts-check
/**
 * 函数级圈复杂度估算（纯函数）。
 *
 * 在索引给出的符号范围内按行统计分支关键字（行首 `if`/`for`/`while`/
 * `case`/`catch`/`when`/`elif`/`elseif`/`except`/`match` 等）与逻辑运算符
 * （`&&`/`||`）出现次数，复杂度 = 1 + 分支数。它是轻量启发式：注释与
 * 字符串内的关键字未做屏蔽，因此用于"找出值得复核的长分支函数"，而
 * 不是精确的 McCabe 值。
 */

/** 报告的高复杂度函数下限。 */
export const COMPLEXITY_THRESHOLD = 15

/** 高复杂度函数明细上限。 */
export const MAX_COMPLEXITY_ENTRIES = 10

/** 单文件参与统计的函数上限。
 * 校准依据：项目自身最大的文件（symbols.js）约 340 个函数符号；
 * 低于该值的上限会把真实的尾部高复杂度函数切出统计（BA62 时
 * indexer.js 达 208 个函数，200 的旧上限藏住了 resolveDependencyEdges
 * 的 17 级 high），故取 400 留有余量。 */
const MAX_FUNCTIONS_PER_FILE = 400

/** 参与统计的函数总数上限（同理按全量语料校准留余量）。 */
const MAX_FUNCTIONS_TOTAL = 4000

/** 行首分支关键字（大小写不敏感）。 */
const BRANCH_KEYWORD_RE = /^(?:if|for|while|case|catch|when|elif|elseif|except|match|reswitch)\b/i

/**
 * 统计一段源码内的分支数。
 * @param {string[]} lines - 源码行。
 * @param {number} startLine - 起始行（1-based，含）。
 * @param {number} endLine - 结束行（1-based，含）。
 * @returns {number} 分支计数。
 */
function countBranches(lines, startLine, endLine) {
  let branches = 0
  const start = Math.max(0, startLine - 1)
  const end = Math.min(lines.length - 1, endLine - 1)
  for (let index = start; index <= end; index++) {
    const line = lines[index]
    if (line === undefined) continue
    if (BRANCH_KEYWORD_RE.test(line.trim())) branches++
    // 逻辑运算符按出现次数计（同一行的短路组合也增加路径）
    for (let cursor = 0; cursor + 1 < line.length; cursor++) {
      const pair = line.slice(cursor, cursor + 2)
      if (pair === '&&' || pair === '||') branches++
    }
  }
  return branches
}

/**
 * 计算函数级复杂度。
 * @param {Array<{path:string, symbols?:Array}>} files - 索引文件条目。
 * @param {Array<{path:string, text:string}>} sources - 已读取的源码。
 * @param {{threshold?:number, limit?:number}} [opts] - 阈值与明细上限。
 * @returns {{total:number, threshold:number, average:number, max:number, highTotal:number,
 *   burden:number,
 *   high:Array<{path:string, name:string, line:number, endLine:number, complexity:number}>}}
 *   统计结果：`total` 为参与统计的函数数，`highTotal` 为达到阈值的精确函数数，
 *   `burden` 为复杂度负担（各函数超出阈值的部分之和：拆分不增（次可加）、新增复杂
 *   函数按超出量累加——补齐 highTotal 计数在拆分激增时的口径盲区），
 *   `high` 为有界明细。
 */
/**
 * 归一化阈值与明细上限。
 * @param {{threshold?:number, limit?:number}} opts - 调用方覆盖。
 * @returns {{threshold:number, limit:number}} 生效阈值与上限。
 */
function complexityOptions(opts) {
  const threshold = Number.isInteger(opts.threshold) && opts.threshold > 0
    ? opts.threshold
    : COMPLEXITY_THRESHOLD
  const limit = Number.isInteger(opts.limit) && opts.limit > 0
    ? opts.limit
    : MAX_COMPLEXITY_ENTRIES
  return { threshold, limit }
}

/**
 * 源码条目转 路径 → 文本 表（非法条目跳过）。
 * @param {Array<{path?:string, text?:string}>} sources - 已读取的源码。
 * @returns {Map<string, string>} 路径 → 文本。
 */
function sourceTextByPath(sources) {
  const textByPath = new Map()
  for (const source of sources) {
    if (typeof source?.path === 'string' && typeof source?.text === 'string') {
      textByPath.set(source.path, source.text)
    }
  }
  return textByPath
}

/**
 * 取一个文件参与统计的函数符号（function/method，行号合法，有界）。
 * @param {{symbols?:Array}} file - 索引文件条目。
 * @returns {Array} 参与统计的符号（前 MAX_FUNCTIONS_PER_FILE 个）。
 */
function complexityFunctions(file) {
  return (Array.isArray(file.symbols) ? file.symbols : [])
    .filter(symbol => symbol
      && (symbol.kind === 'function' || symbol.kind === 'method')
      && Number.isInteger(symbol.line) && Number.isInteger(symbol.endLine)
      && symbol.endLine >= symbol.line)
    .slice(0, MAX_FUNCTIONS_PER_FILE)
}

/**
 * 达阈值的函数构造明细条目（未达阈返回 null）。
 * @param {{path:string}} file - 索引文件条目。
 * @param {{name?:string, line:number, endLine:number}} symbol - 函数符号。
 * @param {number} complexity - 已计算的复杂度。
 * @param {number} threshold - 阈值。
 * @returns {{path:string, name:string, line:number, endLine:number, complexity:number}|null} 明细条目。
 */
function highComplexityEntry(file, symbol, complexity, threshold) {
  if (complexity < threshold) return null
  return {
    path: file.path,
    name: String(symbol.name ?? ''),
    line: symbol.line,
    endLine: symbol.endLine,
    complexity,
  }
}

/**
 * 高复杂度明细排序（复杂度降序，路径与行号升序）。
 * @param {Array<{path:string, name:string, line:number, endLine:number, complexity:number}>} high
 *   高复杂度条目。
 * @returns {Array<{path:string, name:string, line:number, endLine:number,
 *   complexity:number}>} 排序后的明细（新数组，不改变入参顺序）。
 */
function sortedHighEntries(high) {
  return [...high].sort((a, b) => b.complexity - a.complexity
    || a.path.localeCompare(b.path)
    || a.line - b.line)
}

/**
 * 计算函数级复杂度。
 * @param {Array<{path:string, symbols?:Array}>} files - 索引文件条目。
 * @param {Array<{path:string, text:string}>} sources - 已读取的源码。
 * @param {{threshold?:number, limit?:number}} [opts] - 阈值与明细上限。
 * @returns {{total:number, threshold:number, average:number, max:number, highTotal:number,
 *   burden:number,
 *   high:Array<{path:string, name:string, line:number, endLine:number, complexity:number}>}}
 *   统计结果：`total` 为参与统计的函数数，`highTotal` 为达到阈值的精确函数数，
 *   `burden` 为复杂度负担（各函数超出阈值的部分之和：拆分不增（次可加）、新增复杂
 *   函数按超出量累加——补齐 highTotal 计数在拆分激增时的口径盲区），
 *   `high` 为有界明细。
 */
export function computeComplexity(files, sources, opts = {}) {
  const { threshold, limit } = complexityOptions(opts)
  const textByPath = sourceTextByPath(sources)
  /** @type {Array<{path:string, name:string, line:number, endLine:number, complexity:number}>} */
  const high = []
  let total = 0
  let sum = 0
  let max = 0
  /** 复杂度负担：Σ max(0, complexity − threshold)。 */
  let burden = 0
  for (const file of files) {
    if (typeof file?.path !== 'string') continue
    const text = textByPath.get(file.path)
    if (text === undefined) continue
    const lines = text.replace(/\r\n?/g, '\n').split('\n')
    for (const symbol of complexityFunctions(file)) {
      if (total >= MAX_FUNCTIONS_TOTAL) break
      const complexity = 1 + countBranches(lines, symbol.line, symbol.endLine)
      total++
      sum += complexity
      if (complexity > max) max = complexity
      if (complexity >= threshold) burden += complexity - threshold
      const entry = highComplexityEntry(file, symbol, complexity, threshold)
      if (entry) high.push(entry)
    }
    if (total >= MAX_FUNCTIONS_TOTAL) break
  }
  const sorted = sortedHighEntries(high)
  return {
    total,
    threshold,
    average: total > 0 ? Math.round((sum / total) * 100) / 100 : 0,
    max,
    burden,
    // 明细有界，但调用方（健康分、架构基线）需要精确计数
    highTotal: sorted.length,
    high: sorted.slice(0, limit),
  }
}
