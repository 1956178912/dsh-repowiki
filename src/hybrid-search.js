// @ts-check
/**
 * 零依赖混合检索：符号名强度 + BM25 正文/路径/模块相关性。
 *
 * 与 src/search.js（卡片/Wiki/记忆 BM25）和 src/assets.js searchIndex
 * （符号精确 > 前缀 > 子串）互补。本模块把"定义在哪"与"文档里怎么讲"
 * 合到一个排序里：符号文档由 名称 + 种类/宿主类 + 路径/模块/语言 +
 * 该文件卡片正文 组成，中文按 bigram 切分（复用 tokenize），因此自然语言
 * 任务描述也能通过卡片正文路由到相关符号。
 *
 * 纪律：只重排 searchIndex 已经命中的候选，不凭 BM25 扩大召回——
 * 避免自然语言查询把语义相近但名字无关的符号误报为命中。零依赖、确定性、
 * 有界（文档正文截断），输出结构与 searchIndex 完全一致。
 */

import { rankDocuments, tokenizeQuery } from './search.js'
import { searchIndex } from './assets.js'

/** 单个符号文档里来自卡片正文的最大字符数（防止大卡片放大 BM25 成本）。 */
const MAX_CARD_BODY_CHARS = 600

/** BM25 分数在融合中的权重（相对符号名强度 40/20/8）。 */
const BM25_WEIGHT = 3

/**
 * 符号级 BM25 文档（rankDocuments 的可消费形状 + 反查字段）。
 * @typedef {{id:string, type:string, path:string, title:string,
 *   summary:string, tags:string[], body:string, file?:object, symbol?:object}} HybridDoc
 */

/**
 * 本模块读取的索引文件条目子集。
 * @typedef {{path:string, lang?:string, module?:string,
 *   symbols?:Array<{name:string, kind?:string, parent?:string, line?:number,
 *     exported?:boolean}>}} HybridIndexFile
 */

/**
 * 为已有候选文件构建符号级 BM25 文档。
 * @param {{files?:HybridIndexFile[]}} index - readIndex 的索引文档。
 * @param {Array<{path?:string, title?:string, body?:string}>} [documents]
 *   知识文档（卡片/Wiki/记忆），按 path 归属到源文件。
 * @param {Set<string>} [allowedPaths] - 只在这些文件里构建（默认全部）。
 * @returns {HybridDoc[]} rankDocuments 可消费的文档（带 file/symbol 反查字段）。
 */
export function buildSymbolDocuments(index, documents = [], allowedPaths = null) {
  /** @type {Map<string, string[]>} */
  const bodyByPath = new Map()
  for (const doc of Array.isArray(documents) ? documents : []) {
    if (!doc || typeof doc.path !== 'string') continue
    const text = `${doc.title ?? ''} ${doc.body ?? ''}`.trim()
    if (!text) continue
    const list = bodyByPath.get(doc.path) ?? []
    list.push(text)
    bodyByPath.set(doc.path, list)
  }
  /** @type {HybridDoc[]} */
  const out = []
  for (const file of Array.isArray(index?.files) ? index.files : []) {
    if (!file || typeof file.path !== 'string') continue
    if (allowedPaths && !allowedPaths.has(file.path)) continue
    const body = (bodyByPath.get(file.path) ?? []).join(' ').slice(0, MAX_CARD_BODY_CHARS)
    for (const sym of Array.isArray(file.symbols) ? file.symbols : []) {
      if (!sym || typeof sym.name !== 'string') continue
      out.push({
        id: `${file.path}\u0000${sym.line ?? 0}\u0000${sym.name}`,
        type: 'symbol',
        path: file.path,
        title: sym.name,
        summary: `${typeof sym.kind === 'string' ? sym.kind : ''} ${typeof sym.parent === 'string' ? sym.parent : ''}`.trim(),
        tags: [
          typeof sym.kind === 'string' ? sym.kind : '',
          typeof file.lang === 'string' ? file.lang : '',
          typeof file.module === 'string' ? file.module : '',
        ].filter(Boolean),
        body: [file.path, typeof file.module === 'string' ? file.module : '', body].filter(Boolean).join(' '),
        // 反查字段（rankDocuments 会原样忽略未知键）
        file,
        symbol: sym,
      })
    }
  }
  return out
}

/**
 * 混合检索符号：保留 searchIndex 的匹配集合与返回结构，用 BM25 重排。
 * @param {{files?:HybridIndexFile[]}} index - 索引文档。
 * @param {string} query - 查询（标识符或自然语言）。
 * @param {Array<{path?:string, title?:string, body?:string}>} [documents] - 知识文档。
 * @param {{offset?:number, limit?:number, kind?:string, pathPrefix?:string,
 *   module?:string, lang?:string, exportedOnly?:boolean}} [opts] - 过滤/分页选项。
 * @returns {{matches:Array, total:number, truncated:boolean, hybrid:boolean}}
 */
export function rankSymbolsHybrid(index, query, documents = [], opts = {}) {
  // 先按原有规则取全集（不分页），保证召回边界与旧行为一致
  const base = searchIndex(index, { ...opts, query, offset: 0, limit: Number.MAX_SAFE_INTEGER })
  const q = String(query ?? '').trim()
  if (!q || base.matches.length === 0) {
    return { ...base, hybrid: false }
  }
  const tokens = [...new Set(tokenizeQuery(q))]
  if (tokens.length === 0) return { ...base, hybrid: false }

  const allowed = new Set(base.matches.map(match => match.path))
  const docs = buildSymbolDocuments(index, documents, allowed)
  if (docs.length === 0) return { ...base, hybrid: false }
  const ranked = rankDocuments(docs, q, { limit: docs.length })
  /** @type {Map<string, number>} */
  const bm25ByKey = new Map()
  for (const result of ranked.results) {
    const scored = /** @type {{id:string, score:number}} */ (result)
    bm25ByKey.set(scored.id, scored.score)
  }

  // 每个文件的融合分 = 其候选符号的最大（名称强度 + BM25×权重）
  /** @type {Map<string, number>} */
  const fileScore = new Map()
  /** @type {Map<string, Map<string, number>>} */
  const symbolScoreByPath = new Map()
  for (const match of base.matches) {
    let best = 0
    const bySymbol = new Map()
    for (const sym of match.symbols) {
      const key = `${match.path}\u0000${sym.line ?? 0}\u0000${sym.name}`
      const lexical = lexicalStrength(sym.name, q)
      const fused = lexical + (bm25ByKey.get(key) ?? 0) * BM25_WEIGHT
      bySymbol.set(key, fused)
      if (fused > best) best = fused
    }
    fileScore.set(match.path, best)
    symbolScoreByPath.set(match.path, bySymbol)
  }
  const matches = base.matches
    .map(match => ({
      path: match.path,
      lang: match.lang,
      symbols: [...match.symbols].sort((a, b) => {
        const ka = `${match.path}\u0000${a.line ?? 0}\u0000${a.name}`
        const kb = `${match.path}\u0000${b.line ?? 0}\u0000${b.name}`
        return (symbolScoreByPath.get(match.path)?.get(kb) ?? 0) - (symbolScoreByPath.get(match.path)?.get(ka) ?? 0)
          || (Number(b.exported === true) - Number(a.exported === true))
          || ((a.line ?? 0) - (b.line ?? 0))
      }),
    }))
    .sort((a, b) => (fileScore.get(b.path) ?? 0) - (fileScore.get(a.path) ?? 0) || a.path.localeCompare(b.path))

  const total = matches.length
  const offset = Number.isInteger(opts.offset) && opts.offset > 0 ? opts.offset : 0
  const limit = Math.max(1, Math.floor(opts.limit ?? 50))
  return {
    matches: matches.slice(offset, offset + limit),
    total,
    truncated: total > offset + limit,
    hybrid: true,
  }
}

/**
 * 符号名强度：与 assets.js symbolMatchScore 同口径（精确 40 / 前缀 20 / 子串 8）。
 * 单独复制而非导出私有函数，避免把内部实现变成公开 API。
 * @param {string} name - 符号名。
 * @param {string} query - 已 trim 的查询。
 * @returns {number} 强度分。
 */
function lexicalStrength(name, query) {
  const lower = String(name ?? '').toLowerCase()
  const q = query.toLowerCase()
  if (lower === q) return 40
  if (lower.startsWith(q)) return 20
  return lower.includes(q) ? 8 : 0
}
