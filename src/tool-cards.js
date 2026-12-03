/**
 * repowiki-cards 工具：跨会话检索仓库的符号索引与知识卡片（只读）。
 *
 * 这是 Phase 1 的"价值兑现"工具：任意会话打开同目录即可查询符号/文件/
 * 依赖，无需重读源码。无索引时给出明确的降级提示（先调 repowiki-index），
 * 不静默返回空。
 */

import {
  resolveAssetRoot, readIndex, searchIndex,
} from './assets.js'
import { DEFAULT_RESULT_LIMIT, SUPPORTED_LOCALES } from './schema.js'
import { listMemory } from './memory.js'
import { resolveContentLocale } from './locale.js'
import {
  readCardDocuments, readWikiDocuments, readWikiManifest,
} from './knowledge.js'
import { rankDocuments } from './search.js'
import { buildReferenceIndex, referencesFor, importsFor, dependentsFor, MAX_IMPORT_DEPTH, MAX_IMPORT_ENTRIES } from './references.js'
import { buildWikiReferenceIndex, wikiReferencesFor } from './wiki-references.js'
import { collectSymbolUsages } from './usages.js'
import { collectCallGraph } from './callgraph.js'
import { rankSymbolsHybrid } from './hybrid-search.js'
import { getLocale } from './spawn.js'
import { cwdOf } from './util.js'

/** 工具描述。 */
const DESCRIPTION = [
  'Query the repository knowledge index built by repowiki-index: find symbols (functions, classes,',
  'methods, types) and the files that define them, plus project tech stack. Read-only. If no index',
  'exists yet, run repowiki-index first. Matches are ranked by name quality (exact > prefix >',
  'substring; exported symbols first within a tier) and files by their best match. Set target=docs/all',
  'to run a zero-dependency BM25 search over card,',
  'wiki and accepted-memory bodies. Set includeMemory=true to also return accepted session memory',
  'entries (repowiki-memory) filtered by the same query substring. Set references=true to add',
  'import-level reverse references: which indexed files import each matched symbol. Set',
  'wikiReferences=true to add wiki citations: which wiki pages/sections cite each matched file. Set',
  'imports=true to list each matched file\'s outgoing import edges (target file, statement line and',
  'named symbols), the complement of reverse references; depth=2..3 expands those edges into',
  'transitive dependencies (bounded, nearest hop wins). Set dependents=true for the reverse view:',
  'which files import each matched file, and with depth=2..3 which files transitively depend on it',
  '(the impact surface of a change). Set usages=true to locate lexical usage sites of matched',
  'symbols inside their direct named importers, the defining file and up to 10 same-library Dart',
  'part files (identifier-boundary matches; import lines, import blocks, whole-line comments and the',
  'definition range are skipped; bounded by 5 symbols, 20 importer files and 100 sites; unreadable',
  'files are reported as unknown, never as unused). Set callGraph=true to add function-level',
  'callers/callees for matched functions and methods: who calls each symbol and which unique local',
  'functions it calls (zero-dep lexical call graph, unique-definition attribution only, bounded to',
  '5 symbols and 20 entries per direction). Unlike references=true (import-level), callGraph resolves',
  'actual call sites by symbol name; ambiguous or external targets are never invented. Default false.',
  'Set hybrid=true to re-rank symbol matches with zero-dependency BM25 over name/kind/parent/path/module',
  'and the file\'s card/wiki/memory body (CJK bigram aware), fused with exact/prefix/substring strength;',
  'only existing matches are re-ranked, never widened. Default false.',
].join(' ')

/**
 * 依赖方向条目的文本行（imports / dependents 共用）。
 * @param {Array<{path:string, line?:number, symbols:string[], depth:number}>} entries - 边条目。
 * @param {string} arrow - 直接边的箭头（正向 →，反向 ←）。
 * @param {string} deepArrow - 传递边的箭头（正向 ⇢，反向 ⇠）。
 * @returns {string} 每行一条的文本。
 */
function formatEdgeEntries(entries, arrow, deepArrow) {
  return entries.slice(0, 10).map((entry) => {
    const symbols = entry.symbols.length > 0 ? entry.symbols.join(', ') : ''
    const detail = entry.depth > 1
      ? (symbols ? `${symbols}, ${entry.depth} hops` : `${entry.depth} hops`)
      : symbols
    return `- ${entry.depth > 1 ? deepArrow : arrow} ${formatReferenceSite(entry)}${detail ? ` (${detail})` : ''}`
  }).join('\n')
}

/**
 * 引用位置格式化：有行号时输出 `path:L12`，旧索引降级为 `path`。
 * @param {{path?:string, line?:number}} site - 引用位置。
 * @returns {string} 可读位置。
 */
function formatReferenceSite(site) {
  const path = typeof site?.path === 'string' ? site.path : ''
  return typeof site?.line === 'number' && site.line > 0 ? `${path}:L${site.line}` : path
}

/**
 * 构造 repowiki-cards 工具定义。
 * @param {PluginContext} ctx - 插件上下文。
 * @returns {object} ToolDefinition。
 */

/**
 * 归一化查询参数：target/limit/offset/depth 的钳制集中一处。
 * @param {object} args - 工具入参（limit=0 钳制为 ≥1，depth 钳制到 1–MAX_IMPORT_DEPTH）。
 * @returns {{target:string, limit:number|undefined, offset:number, depth:number}} 归一化参数。
 */
function resolveCardsArgs(args) {
  const target = ['symbols', 'docs', 'all'].includes(args.target) ? args.target : 'symbols'
  const limit = typeof args.limit === 'number' ? Math.max(1, Math.floor(args.limit)) : undefined
  const offset = typeof args.offset === 'number' && Number.isFinite(args.offset)
    ? Math.max(0, Math.floor(args.offset))
    : 0
  // 出边（正向依赖）与依赖方（反向影响面）共用 depth：1–MAX_IMPORT_DEPTH，
  // 非法或越界值集中钳制一次
  const depth = typeof args.depth === 'number' && Number.isFinite(args.depth)
    ? Math.min(MAX_IMPORT_DEPTH, Math.max(1, Math.floor(args.depth)))
    : 1
  return { target, limit, offset, depth }
}

/**
 * 符号检索：target==='docs' 时不算符号命中（空结果），其余按过滤条件检索。
 * @param {object} index - 索引文档。
 * @param {object} args - 工具入参（query/kind/path/module/lang/exportedOnly 透传）。
 * @param {{target:string, limit:number|undefined, offset:number}} opts - 归一化分页参数。
 * @returns {{matches:Array, total:number, truncated:boolean}} 检索结果。
 */
function searchCardsMatches(index, args, { target, limit, offset }) {
  if (target === 'docs') return { matches: [], total: 0, truncated: false }
  return searchIndex(index, {
    query: typeof args.query === 'string' ? args.query : undefined,
    kind: typeof args.kind === 'string' ? args.kind : undefined,
    pathPrefix: typeof args.path === 'string' ? args.path : undefined,
    module: typeof args.module === 'string' ? args.module : undefined,
    lang: typeof args.lang === 'string' ? args.lang : undefined,
    exportedOnly: args.exportedOnly === true,
    // limit=0 会得到 truncated=true 且空结果，钳制为 ≥1
    limit,
    offset,
  })
}

/**
 * 懒加载已采信记忆（docs 检索与 includeMemory 共用一个快照）。
 * @param {FsService} fs - ctx.fs。
 * @param {string} root - 资产根。
 * @param {string} locale - 内容语言。
 * @returns {() => Promise<object[]>} 返回记忆条目（带正文）的读取函数（带缓存）。
 */
function lazyAcceptedMemories(fs, root, locale) {
  let acceptedEntries = null
  return async () => {
    if (!acceptedEntries) acceptedEntries = await listMemory(fs, root, locale, 'accepted', true)
    return acceptedEntries
  }
}

/**
 * 混合检索：用知识正文/路径/模块给已有符号命中做 BM25 重排（不扩大召回）。
 * @param {object} index - 索引文档。
 * @param {object} args - 工具入参（过滤条件透传）。
 * @param {{fs:FsService, root:string, locale:string,
 *   readAccepted:() => Promise<object[]>, query:string,
 *   limit:number|undefined, offset:number}} opts - 检索上下文。
 * @returns {Promise<{matches:Array, total:number, truncated:boolean, hybrid:boolean}>} 重排结果。
 */
async function rankHybridMatches(index, args, { fs, root, locale, readAccepted, query, limit, offset }) {
  const [cardDocs, wikiDocs, memoryEntries] = await Promise.all([
    readCardDocuments(fs, root, locale),
    readWikiDocuments(fs, root, locale),
    readAccepted(),
  ])
  const docs = [
    ...cardDocs.map(doc => ({ path: doc.path, title: doc.title, body: doc.body ?? '' })),
    ...wikiDocs.map(doc => ({ path: doc.path, title: doc.title, body: doc.body ?? '' })),
    ...memoryEntries.map(entry => ({ path: entry.path ?? '', title: entry.title, body: entry.body ?? '' })),
  ]
  return rankSymbolsHybrid(index, query, docs, {
    kind: typeof args.kind === 'string' ? args.kind : undefined,
    pathPrefix: typeof args.path === 'string' ? args.path : undefined,
    module: typeof args.module === 'string' ? args.module : undefined,
    lang: typeof args.lang === 'string' ? args.lang : undefined,
    exportedOnly: args.exportedOnly === true,
    limit,
    offset,
  })
}

/**
 * 正文检索（BM25）：卡片 + Wiki + 已采信记忆；空 query 只给提示不算分。
 * @param {{fs:FsService, root:string, locale:string,
 *   readAccepted:() => Promise<object[]>, query:string,
 *   limit:number|undefined, offset:number}} opts - 检索上下文。
 * @returns {Promise<{knowledge:Array, knowledgeTotal:number,
 *   knowledgeTruncated:boolean, knowledgeHint:string}>} 检索结果与降级提示。
 */
async function rankKnowledgeDocuments({ fs, root, locale, readAccepted, query, limit, offset }) {
  if (!query) {
    return { knowledge: [], knowledgeTotal: 0, knowledgeTruncated: false, knowledgeHint: 'query is required for docs search.' }
  }
  const [cardDocs, wikiDocs, memoryEntries] = await Promise.all([
    readCardDocuments(fs, root, locale),
    readWikiDocuments(fs, root, locale),
    readAccepted(),
  ])
  const docs = [
    ...cardDocs.map(doc => ({ ...doc, type: 'card' })),
    ...wikiDocs.map(doc => ({ ...doc, type: 'wiki' })),
    ...memoryEntries.map(entry => ({
      id: `memory:${entry.slug}`,
      type: 'memory',
      path: entry.path ?? '',
      title: entry.title,
      tags: entry.tags,
      body: entry.body ?? '',
    })),
  ]
  const ranked = rankDocuments(docs, query, { limit: limit ?? DEFAULT_RESULT_LIMIT, offset })
  return {
    knowledge: ranked.results,
    knowledgeTotal: ranked.total,
    knowledgeTruncated: ranked.truncated,
    knowledgeHint: '',
  }
}

/**
 * 反向引用 facet（import 级）：查询命中的符号被哪些文件导入。
 * @param {object} index - 索引文档。
 * @param {Array} matches - 命中的文件列表。
 * @param {boolean} enabled - references=true 时启用。
 * @returns {object|null} 引用结果（未启用时 null）。
 */
function referencesFacet(index, matches, enabled) {
  if (!enabled) return null
  return referencesFor(buildReferenceIndex(index.edges, index.files), matches)
}

/**
 * 出边 facet（正向依赖）：命中文件 import 了哪些文件；depth>1 展开传递依赖。
 * @param {object} index - 索引文档。
 * @param {Array} matches - 命中的文件列表。
 * @param {number} depth - 展开层数（1–MAX_IMPORT_DEPTH）。
 * @param {boolean} enabled - imports=true 时启用。
 * @returns {object|null} 出边结果（未启用时 null）。
 */
function importsFacet(index, matches, depth, enabled) {
  if (!enabled) return null
  return importsFor(index.edges, matches, MAX_IMPORT_ENTRIES, depth)
}

/**
 * 依赖方 facet（反向影响面）：谁 import 了命中文件；depth>1 展开传递依赖方。
 * @param {object} index - 索引文档。
 * @param {Array} matches - 命中的文件列表。
 * @param {number} depth - 展开层数（1–MAX_IMPORT_DEPTH）。
 * @param {boolean} enabled - dependents=true 时启用。
 * @returns {object|null} 依赖方结果（未启用时 null）。
 */
function dependentsFacet(index, matches, depth, enabled) {
  if (!enabled) return null
  return dependentsFor(index.edges, matches, MAX_IMPORT_ENTRIES, depth)
}

/**
 * 词法使用点 facet：在直接具名导入方里按标识符边界定位出现行（有界读取）。
 * @param {FsService} fs - ctx.fs。
 * @param {string} root - 资产根。
 * @param {object} index - 索引文档。
 * @param {Array} matches - 命中的文件列表。
 * @param {boolean} enabled - usages=true 时启用。
 * @returns {Promise<object|null>} 使用点结果（未启用时 null）。
 */
async function usagesFacet(fs, root, index, matches, enabled) {
  if (!enabled) return null
  return collectSymbolUsages(fs, root, index.edges ?? [], matches, index.files ?? [])
}

/**
 * 函数级调用图 facet：与 import 级 references 独立，按仓库内唯一定义归因。
 * @param {object} index - 索引文档。
 * @param {Array} matches - 命中的文件列表。
 * @param {boolean} enabled - callGraph=true 时启用。
 * @returns {object|null} 调用图结果（未启用时 null）。
 */
function callGraphFacet(index, matches, enabled) {
  if (!enabled) return null
  return collectCallGraph(index.calls ?? [], matches)
}

/**
 * Wiki 引用反查 facet：命中文件被哪些 Wiki 页面/章节引用。
 * @param {FsService} fs - ctx.fs。
 * @param {string} root - 资产根。
 * @param {string} locale - 内容语言。
 * @param {Array} matches - 命中的文件列表。
 * @param {boolean} enabled - wikiReferences=true 时启用。
 * @returns {Promise<{wikiReferenceResult:object|null, wikiHint:string}>} 反查结果。
 */
async function wikiReferencesFacet(fs, root, locale, matches, enabled) {
  if (!enabled) return { wikiReferenceResult: null, wikiHint: '' }
  const manifest = await readWikiManifest(fs, root, locale)
  if (manifest) {
    return {
      wikiReferenceResult: wikiReferencesFor(
        buildWikiReferenceIndex(manifest),
        matches.map(match => match.path),
      ),
      wikiHint: '',
    }
  }
  return {
    wikiReferenceResult: { wikiReferences: [], truncated: false },
    wikiHint: 'No wiki manifest for this locale; run repowiki-generate before wikiReferences=true.',
  }
}

/**
 * 汇总查询的各 facet（references/imports/dependents/usages/callGraph/wiki）。
 * @param {{fs:FsService, root:string, index:object, args:object, matches:Array,
 *   locale:string, depth:number}} opts - facet 共享上下文。
 * @returns {Promise<{referenceResult:object|null, importResult:object|null,
 *   dependentResult:object|null, usageResult:object|null, callGraphResult:object|null,
 *   wikiReferenceResult:object|null, wikiHint:string}>} facet 结果集合。
 */
async function collectCardsFacets({ fs, root, index, args, matches, locale, depth }) {
  const usageResult = await usagesFacet(fs, root, index, matches, args.usages === true)
  const { wikiReferenceResult, wikiHint } = await wikiReferencesFacet(fs, root, locale, matches, args.wikiReferences === true)
  return {
    referenceResult: referencesFacet(index, matches, args.references === true),
    importResult: importsFacet(index, matches, depth, args.imports === true),
    dependentResult: dependentsFacet(index, matches, depth, args.dependents === true),
    usageResult,
    callGraphResult: callGraphFacet(index, matches, args.callGraph === true),
    wikiReferenceResult,
    wikiHint,
  }
}

/**
 * 记忆消费侧（Phase 4）：includeMemory=true 时附已采信记忆，按 query 过滤。
 * @param {() => Promise<object[]>} readAccepted - 已采信记忆读取函数（带缓存）。
 * @param {string} query - 已 trim 的查询串（空串返回全部）。
 * @returns {Promise<Array<object>>} 记忆摘要列表。
 */
async function summarizeIncludedMemories(readAccepted, query) {
  const entries = await readAccepted()
  const q = query.toLowerCase()
  const filtered = q
    ? entries.filter(m => `${m.title}\n${m.tags.join(' ')}\n${m.body ?? ''}`.toLowerCase().includes(q))
    : entries
  return filtered.map(m => ({
    slug: m.slug,
    title: m.title,
    tags: m.tags,
    summary: (m.body ?? '').split('\n')[0].slice(0, 200),
    ...(typeof m.path === 'string' && m.path ? { path: m.path } : {}),
  }))
}

/**
 * 装配 execute 的输出对象（键序与 output.schema 声明一致）。
 * @param {object} inputs - { root, index, locale, localeInfo, requestedLocale,
 *   target, hybridUsed, matches, total, truncated, offset, docsResult,
 *   facets, memories, knowledgeHint, wikiHint } 各分段结果。
 * @returns {object} 工具结果。
 */
function assembleCardsResult({
  root, index, locale, localeInfo, requestedLocale, target, hybridUsed,
  matches, total, truncated, offset, docsResult, facets, memories, knowledgeHint, wikiHint,
}) {
  const localeHint = localeInfo.source === 'fallback'
    ? `No ${requestedLocale} cards/wiki/memory were found; using ${locale} instead.`
    : ''
  const hint = [knowledgeHint, wikiHint, localeHint].filter(Boolean).join(' ')
  return {
    indexed: true,
    root,
    indexPath: `${root}/.dsh-repowiki/index.json`,
    indexVersion: index.schemaVersion,
    locale,
    localeRequested: requestedLocale,
    localeSource: localeInfo.source,
    target,
    hybrid: hybridUsed,
    matches,
    total,
    truncated,
    offset,
    technologies: (index.stack?.technologies ?? []).map(t => ({ name: t.name, ecosystem: t.ecosystem })),
    modules: Array.isArray(index.modules) ? index.modules : [],
    ...(docsResult?.knowledge ? {
      knowledge: docsResult.knowledge,
      knowledgeTotal: docsResult.knowledgeTotal,
      knowledgeTruncated: docsResult.knowledgeTruncated,
    } : {}),
    ...(hint ? { hint } : {}),
    ...(memories ? { memories } : {}),
    ...(facets.referenceResult ? {
      references: facets.referenceResult.references,
      referencesTruncated: facets.referenceResult.truncated,
    } : {}),
    ...(facets.importResult ? {
      imports: facets.importResult.imports,
      importsTruncated: facets.importResult.truncated,
    } : {}),
    ...(facets.dependentResult ? {
      dependents: facets.dependentResult.dependents,
      dependentsTruncated: facets.dependentResult.truncated,
    } : {}),
    ...(facets.usageResult ? {
      symbolUsages: facets.usageResult.entries,
      symbolUsagesSkipped: facets.usageResult.skipped,
      symbolUsagesSkippedFiles: facets.usageResult.skippedFiles,
      symbolUsagesTruncated: facets.usageResult.truncated,
    } : {}),
    ...(facets.callGraphResult ? {
      callGraph: facets.callGraphResult.callGraph,
      callGraphSkipped: facets.callGraphResult.skipped,
      callGraphTruncated: facets.callGraphResult.truncated,
    } : {}),
    ...(facets.wikiReferenceResult
      ? {
        wikiReferences: facets.wikiReferenceResult.wikiReferences,
        wikiReferencesTruncated: facets.wikiReferenceResult.truncated,
      } : {}),
  }
}

/**
 * 渲染搜索结果为文本（官方渲染词汇：发现型搜索按文件分组显示匹配）。
 * @param {object} value - execute 的结果。
 * @returns {Array<{type:string, text:string}>} 文本片段。
 */
/**
 * 匹配文件行（前 8 个符号，超出标省略号）。
 * @param {Array<{path:string, symbols:Array<{name:string, kind:string, line:number, parent?:string}>}>} matches
 *   匹配结果。
 * @returns {string[]} 文件行。
 */
function cardMatchLines(matches) {
  return matches.map(f =>
    `${f.path} — ${f.symbols.length} symbol(s): ${f.symbols.slice(0, 8).map(s => `${s.name} (${s.kind}:${s.line}${s.parent ? `, in ${s.parent}` : ''})`).join(', ')}${f.symbols.length > 8 ? ', …' : ''}`)
}

/**
 * 知识命中文本行（type/title/path/score/摘要）。
 * @param {Array<{type:string, title:string, path?:string, score:number, snippet:string}>|undefined} knowledge
 *   知识命中。
 * @returns {string[]} 知识行（无命中为空）。
 */
function cardKnowledgeLines(knowledge) {
  return Array.isArray(knowledge) && knowledge.length > 0
    ? knowledge.map(k => `[${k.type}] ${k.title} — ${k.path || '(no path)'} (score ${k.score})\n  ${k.snippet}`)
    : []
}

/**
 * 分页范围文本（"offset+1–offset+count"，无结果为 'none'）。
 * @param {number} offset - 当前偏移。
 * @param {number} count - 本页条目数。
 * @returns {string} 范围文本。
 */
function cardResultRange(offset, count) {
  return count > 0
    ? `${offset + 1}–${offset + count}`
    : 'none'
}

/**
 * "还有更多"尾部提示（截断或非首页时显示总数与范围）。
 * @param {boolean} truncated - 是否截断。
 * @param {number} offset - 当前偏移。
 * @param {number} total - 总数。
 * @param {string} range - 分页范围文本。
 * @param {string} label - 条目量词（"matching file(s)" / "knowledge hit(s)"）。
 * @returns {string} 尾部文本（无则为空串）。
 */
function cardResultTail(truncated, offset, total, range, label) {
  return truncated || offset > 0
    ? `\n… ${total} ${label} total, showing ${range}`
    : ''
}

/**
 * 采信记忆行。
 * @param {Array<{title:string, path?:string}>|undefined} memories - 记忆条目。
 * @returns {string} 记忆行（无则为空串）。
 */
function cardMemoryLine(memories) {
  return Array.isArray(memories) && memories.length > 0
    ? `\nMemory: ${memories.map(m => `${m.title}${m.path ? ` (${m.path})` : ''}`).join('; ')}`
    : ''
}

/**
 * 符号引用行（前 10 条）。
 * @param {Array<{symbol:string, path:string, referencedBy:Array}>|undefined} references - 引用条目。
 * @param {boolean} truncated - 是否有更多被省略。
 * @returns {string} 引用块（无则为空串）。
 */
function cardReferenceLines(references, truncated) {
  return Array.isArray(references) && references.length > 0
    ? `\nReferences:\n${references.slice(0, 10).map(r => `- ${r.symbol} in ${r.path} ← ${r.referencedBy.map(formatReferenceSite).join(', ')}`).join('\n')}${truncated ? '\n… more reference entries omitted' : ''}`
    : ''
}

/**
 * Wiki 引用行（前 10 条）。
 * @param {Array<{path:string, title:string, sections:string[]}>|undefined} wikiReferences - Wiki 引用。
 * @param {boolean} truncated - 是否有更多被省略。
 * @returns {string} Wiki 引用块（无则为空串）。
 */
function cardWikiLines(wikiReferences, truncated) {
  return Array.isArray(wikiReferences) && wikiReferences.length > 0
    ? `\nWiki citations:\n${wikiReferences.slice(0, 10).map(r => `- ${r.path} ← ${r.title}${r.sections.length > 0 ? ` (${r.sections.join(' / ')})` : ''}`).join('\n')}${truncated ? '\n… more wiki citations omitted' : ''}`
    : ''
}

/**
 * 导入方行（依赖边表格式化）。
 * @param {Array|undefined} imports - 导入条目。
 * @param {boolean} truncated - 是否有更多被省略。
 * @returns {string} 导入块（无则为空串）。
 */
function cardImportLines(imports, truncated) {
  return Array.isArray(imports) && imports.length > 0
    ? `\nImports:\n${formatEdgeEntries(imports, '→', '⇢')}${truncated ? '\n… more import entries omitted' : ''}`
    : ''
}

/**
 * 依赖方行（反向依赖边表格式化）。
 * @param {Array|undefined} dependents - 依赖方条目。
 * @param {boolean} truncated - 是否有更多被省略。
 * @returns {string} 依赖方块（无则为空串）。
 */
function cardDependentLines(dependents, truncated) {
  return Array.isArray(dependents) && dependents.length > 0
    ? `\nDependents:\n${formatEdgeEntries(dependents, '←', '⇠')}${truncated ? '\n… more dependent entries omitted' : ''}`
    : ''
}

/**
 * 调用图行（前 10 条，每条前 5 个入边/出边，超过上限的匹配符号计数标记）。
 * @param {Array<{symbol:string, path:string, calledBy:Array, calls:Array}>|undefined} callGraph
 *   调用图条目。
 * @param {boolean} truncated - 是否有更多被省略。
 * @param {number} skipped - 未展开的匹配符号数。
 * @returns {string} 调用图块（无则为空串）。
 */
function cardCallGraphLines(callGraph, truncated, skipped) {
  return Array.isArray(callGraph) && callGraph.length > 0
    ? `\nCall graph:\n${callGraph.slice(0, 10).map((entry) => {
      const incoming = entry.calledBy.length > 0
        ? ` ← ${entry.calledBy.slice(0, 5).map(site => `${site.symbol || 'module'}:${site.path}:L${site.line}`).join(', ')}`
        : ''
      const outgoing = entry.calls.length > 0
        ? ` → ${entry.calls.slice(0, 5).map(site => `${site.symbol} (${site.path}:L${site.line})`).join(', ')}`
        : ''
      return `- ${entry.symbol} in ${entry.path}${incoming}${outgoing}`
    }).join('\n')}${truncated ? '\n… more call entries omitted' : ''}${skipped > 0 ? `\n… ${skipped} matched symbol(s) not expanded (cap 5)` : ''}`
    : ''
}

/**
 * 使用点行（每符号前 5 个站点，不可读文件单列，超上限的符号计数标记）。
 * @param {Array<{symbol:string, path:string, usages:Array, filesScanned:number,
 *   importers:Array, truncated:boolean, unreadable:Array}>|undefined} symbolUsages
 *   使用点条目。
 * @param {boolean} truncated - 是否有更多被省略。
 * @param {number} skipped - 未扫描的匹配符号数。
 * @returns {string} 使用点块（无则为空串）。
 */
function cardUsageLines(symbolUsages, truncated, skipped) {
  return Array.isArray(symbolUsages) && symbolUsages.length > 0
    ? `\nUsages:\n${symbolUsages.map((entry) => {
      const head = `- ${entry.symbol} in ${entry.path} — ${entry.usages.length} site(s) in ${entry.filesScanned} file(s)${entry.importers.length === 0 ? ' (no named importer)' : ''}${entry.truncated ? ' [truncated]' : ''}`
      const sites = entry.usages.slice(0, 5).map(site => `  ${site.path}:L${site.line}: ${site.text}`)
      const unreadable = entry.unreadable.length > 0
        ? [`  unreadable: ${entry.unreadable.join(', ')} (usage unknown, not absent)`]
        : []
      return [head, ...sites, ...unreadable].join('\n')
    }).join('\n')}${truncated ? '\n… more usage sites or importer files omitted' : ''}${skipped > 0 ? `\n… ${skipped} matched symbol(s) not scanned (cap 5)` : ''}`
    : ''
}

function renderCardsResult(value) {
  if (!value.indexed) {
    return [{ type: 'text', text: value.hint }]
  }
  const lines = cardMatchLines(value.matches)
  const knowledgeLines = cardKnowledgeLines(value.knowledge)
  const fileRange = cardResultRange(value.offset, value.matches.length)
  const knowledgeRange = cardResultRange(value.offset, knowledgeLines.length)
  const tail = cardResultTail(value.truncated, value.offset, value.total, fileRange, 'matching file(s)')
  const knowledgeTail = cardResultTail(value.knowledgeTruncated, value.offset, value.knowledgeTotal, knowledgeRange, 'knowledge hit(s)')
  const memoryLine = cardMemoryLine(value.memories)
  const hybridLine = value.hybrid ? '\nRanking: hybrid BM25' : ''
  const localeLine = value.localeSource === 'fallback'
    ? `\nLocale: ${value.locale} (requested ${value.localeRequested} has no assets)`
    : ''
  const referenceLines = cardReferenceLines(value.references, value.referencesTruncated)
  const wikiLines = cardWikiLines(value.wikiReferences, value.wikiReferencesTruncated)
  const importLines = cardImportLines(value.imports, value.importsTruncated)
  const dependentLines = cardDependentLines(value.dependents, value.dependentsTruncated)
  const usageLines = cardUsageLines(value.symbolUsages, value.symbolUsagesTruncated, value.symbolUsagesSkipped)
  const callGraphLines = cardCallGraphLines(value.callGraph, value.callGraphTruncated, value.callGraphSkipped)
  return [{ type: 'text', text: [...lines, ...knowledgeLines].join('\n') + tail + knowledgeTail + memoryLine + hybridLine + localeLine + referenceLines + wikiLines + importLines + dependentLines + usageLines + callGraphLines + (value.hint ? `\n${value.hint}` : '') }]
}

/**
 * presentResult 摘要：发现型搜索按 target 统计命中数与截断标记。
 * @param {{value:object}} result - execute 的结果包装。
 * @returns {object|undefined} 搜索卡片摘要（未索引时回退到 render 的 hint 文本）。
 */
function summarizeCardsResult(result) {
  // 官方渲染词汇：发现型搜索用 card:'search'，按文件分组显示匹配
  const value = result.value
  if (!value?.indexed) return undefined // 回退到 render 的 hint 文本
  const total = value.target === 'docs'
    ? value.knowledgeTotal
    : value.target === 'all'
      ? value.total + (value.knowledgeTotal ?? 0)
      : value.total
  const truncated = value.target === 'docs' ? value.knowledgeTruncated : value.truncated
  return {
    card: 'search',
    shape: 'matches',
    title: total > 0 ? `${total} result(s) match` : 'No matches',
    total,
    truncated,
  }
}
export function repowikiCardsTool(ctx) {
  return {
    name: 'repowiki-cards',
    description: DESCRIPTION,
    parameters: {
      query: {
        type: 'string',
        description: 'Substring of a symbol name to find (case-insensitive), e.g. "parse" or "IndexService". Empty matches all symbols.',
      },
      kind: {
        type: 'string',
        enum: ['function', 'class', 'method', 'variable', 'interface', 'type'],
        description: 'Restrict matches to one symbol kind.',
      },
      path: {
        type: 'string',
        description: 'Substring of a file path to restrict the search scope, e.g. "src/" or "tools".',
      },
      module: {
        type: 'string',
        description: 'Exact module path (directory grouping from the index, e.g. "src" or "src/graph") to restrict the search scope. Use the modules list in the result to discover valid values.',
      },
      lang: {
        type: 'string',
        description: 'Restrict matches to one indexed language id, e.g. "typescript", "python", "go", "ruby", "swift", "scala".',
      },
      exportedOnly: {
        type: 'boolean',
        description: 'Only return public/exported symbols. Languages without an export keyword record visibility (e.g. private methods are excluded). Default false.',
      },
      limit: {
        type: 'integer',
        description: `Max number of matching files returned; extra matches are reported as truncated. Defaults to ${DEFAULT_RESULT_LIMIT}.`,
      },
      offset: {
        type: 'integer',
        description: 'Skip the first N matching files/knowledge hits for pagination (default 0). total always reports the full count.',
      },
      includeMemory: {
        type: 'boolean',
        description: 'Also return accepted session memory entries (repowiki-memory) whose title, tags, or body contain the query substring; an empty query returns all of them. Default false.',
      },
      target: {
        type: 'string',
        enum: ['symbols', 'docs', 'all'],
        description: 'What to search: symbols (default), docs (BM25 over cards/wiki/accepted memory), or all.',
      },
      references: {
        type: 'boolean',
        description: 'Also return import-level reverse references for matched symbols (which indexed files import them). Covers static import/use/require edges, not call-graph or reflection usage. Default false.',
      },
      wikiReferences: {
        type: 'boolean',
        description: 'Also return wiki citations for matched files (which wiki pages and sections reference them), read from wiki/<locale>/_index.json. Requires repowiki-generate to have run. Default false.',
      },
      imports: {
        type: 'boolean',
        description: 'Also return each matched file\'s outgoing import edges (target file, statement line and named symbols). This is the complement of references=true. Bounded to 100 entries. Default false.',
      },
      dependents: {
        type: 'boolean',
        description: 'Also return the files that import each matched file (reverse import edges, the impact surface of a change). depth expands them into transitive dependents. Bounded to 100 entries. Default false.',
      },
      depth: {
        type: 'integer',
        description: 'With imports=true or dependents=true, expand transitive dependencies/dependents up to N hops (1-3, default 1). Nearest hop wins when a file is reachable at several depths.',
      },
      usages: {
        type: 'boolean',
        description: 'Also locate lexical usage sites of matched symbols inside their direct named importers, the defining file, and up to 10 same-library Dart part files (the definition range is excluded). Evidence is lexical (same-name entities and trailing comments cannot be distinguished), covers only languages whose import edges carry named symbols, and is bounded to 5 symbols / 20 importer files / 100 sites. Default false.',
      },
      callGraph: {
        type: 'boolean',
        description: 'Also return function-level callers and callees for matched functions/methods, resolved from the index calls array by unique local definition. Complements references=true (import-level). Bounded to 5 symbols and 20 entries per direction. Default false.',
      },
      hybrid: {
        type: 'boolean',
        description: 'Re-rank symbol matches with zero-dependency BM25 over symbol name, kind, parent, file path/module and that file\'s card/wiki/memory body (CJK bigram aware), fused with the exact > prefix > substring score. Only existing matches are re-ranked, never widened. Default false.',
      },
      locale: {
        type: 'string',
        enum: ['zh', 'en'],
        description: 'Locale used for docs/memory/wiki citations. Omit to use the session language, falling back to the other locale when it is the only one with assets. Pass a value to read that locale strictly.',
      },
    },
    output: {
      // JsonSchemaNode 子集：required 为顶层数组（见 ADR-0002 的运行时校验约束）。
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          indexed: { type: 'boolean' },
          root: { type: 'string' },
          indexPath: { type: 'string' },
          indexVersion: { type: 'integer', description: 'schemaVersion of the loaded index (v2 is upgraded in memory; the next repowiki-index writes v3).' },
          locale: { type: 'string', description: 'Locale actually used for docs/memory/wiki citations.' },
          localeRequested: { type: 'string', description: 'Locale requested by the caller or inferred from the session.' },
          localeSource: { type: 'string', enum: ['explicit', 'preferred', 'fallback', 'default'], description: 'How the locale was chosen; fallback means the requested locale has no assets.' },
          matches: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                path: { type: 'string' },
                lang: { type: 'string' },
                symbols: {
                  type: 'array',
                  items: {
                    type: 'object',
                    additionalProperties: false,
                    properties: {
                      name: { type: 'string' },
                      kind: { type: 'string' },
                      line: { type: 'integer' },
                      endLine: { type: 'integer' },
                      exported: { type: 'boolean' },
                      parent: { type: 'string', description: 'Owning type for methods (class/struct/etc.).' },
                    },
                    required: ['name', 'kind', 'line', 'endLine', 'exported'],
                  },
                },
              },
              required: ['path', 'lang', 'symbols'],
            },
          },
          total: { type: 'integer' },
          truncated: { type: 'boolean' },
          offset: { type: 'integer', description: 'Number of matches skipped before this page.' },
          technologies: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                name: { type: 'string' },
                ecosystem: { type: 'string' },
              },
              required: ['name', 'ecosystem'],
            },
          },
          hint: { type: 'string' },
          modules: {
            type: 'array',
            description: 'Module tree of the indexed repository (directory grouping, direct file counts).',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                path: { type: 'string' },
                parent: { type: 'string' },
                files: { type: 'integer' },
                symbols: { type: 'integer' },
              },
              required: ['path', 'parent', 'files', 'symbols'],
            },
          },
          knowledge: {
            type: 'array',
            description: 'BM25-ranked knowledge documents (cards/wiki/accepted memory) when target=docs/all.',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                type: { type: 'string', enum: ['card', 'wiki', 'memory'] },
                path: { type: 'string' },
                title: { type: 'string' },
                score: { type: 'number' },
                snippet: { type: 'string' },
              },
              required: ['type', 'path', 'title', 'score', 'snippet'],
            },
          },
          knowledgeTotal: { type: 'integer' },
          knowledgeTruncated: { type: 'boolean' },
          target: { type: 'string', enum: ['symbols', 'docs', 'all'] },
          hybrid: { type: 'boolean', description: 'True when hybrid=true actually re-ranked symbol matches with BM25 evidence.' },
          memories: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                slug: { type: 'string' },
                title: { type: 'string' },
                tags: { type: 'array', items: { type: 'string' } },
                summary: { type: 'string' },
                path: { type: 'string' },
              },
              required: ['slug', 'title', 'tags', 'summary'],
            },
          },
          references: {
            type: 'array',
            description: 'Import-level reverse references for matched symbols when references=true.',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                path: { type: 'string', description: 'File that defines/owns the symbol.' },
                symbol: { type: 'string' },
                referencedBy: {
                  type: 'array',
                  description: 'Import sites that reference this symbol, sorted by path then line. Indexes before schema v5 only carry the path.',
                  items: {
                    type: 'object',
                    additionalProperties: false,
                    properties: {
                      path: { type: 'string' },
                      line: { type: 'integer', description: '1-based line of the import/use/require statement.' },
                    },
                    required: ['path'],
                  },
                },
              },
              required: ['path', 'symbol', 'referencedBy'],
            },
          },
          referencesTruncated: { type: 'boolean', description: 'True when more reference entries exist than were returned.' },
          wikiReferences: {
            type: 'array',
            description: 'Wiki pages/sections that cite matched files when wikiReferences=true.',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                path: { type: 'string', description: 'Source file that the wiki page cites.' },
                slug: { type: 'string' },
                title: { type: 'string' },
                sections: { type: 'array', items: { type: 'string' }, description: 'Section headings that cite the file; empty for page-level-only citations.' },
              },
              required: ['path', 'slug', 'title', 'sections'],
            },
          },
          wikiReferencesTruncated: { type: 'boolean', description: 'True when more wiki citation entries exist than were returned.' },
          imports: {
            type: 'array',
            description: 'Outgoing import edges for matched files when imports=true (transitive up to depth).',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                path: { type: 'string', description: 'Imported file (a transitive target when depth > 1).' },
                line: { type: 'integer', description: '1-based line of the import/use/require/include statement.' },
                symbols: { type: 'array', items: { type: 'string' }, description: 'Named symbols imported from the target; empty for side-effect imports.' },
                depth: { type: 'integer', description: 'Hops from the matched file (1 = direct dependency).' },
              },
              required: ['path', 'symbols', 'depth'],
            },
          },
          importsTruncated: { type: 'boolean', description: 'True when more outgoing edges exist than were returned.' },
          dependents: {
            type: 'array',
            description: 'Files that depend on the matched files (reverse import edges) when dependents=true.',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                path: { type: 'string', description: 'Depending file (a transitive dependent when depth > 1).' },
                line: { type: 'integer', description: '1-based line of the import/use/require/include statement in the depending file.' },
                symbols: { type: 'array', items: { type: 'string' }, description: 'Named symbols the depending file takes from its target; empty for side-effect imports.' },
                depth: { type: 'integer', description: 'Hops to the matched file (1 = direct dependent).' },
              },
              required: ['path', 'symbols', 'depth'],
            },
          },
          dependentsTruncated: { type: 'boolean', description: 'True when more dependents exist than were returned.' },
          symbolUsages: {
            type: 'array',
            description: 'Lexical usage evidence for matched symbols when usages=true (direct named importers only).',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                path: { type: 'string', description: 'File that defines/owns the symbol.' },
                symbol: { type: 'string' },
                importers: {
                  type: 'array',
                  description: 'Direct named importers whose sources were considered, sorted by path then line.',
                  items: {
                    type: 'object',
                    additionalProperties: false,
                    properties: {
                      path: { type: 'string' },
                      line: { type: 'integer', description: '1-based line of the import statement.' },
                    },
                    required: ['path'],
                  },
                },
                usages: {
                  type: 'array',
                  description: 'Identifier-boundary matches inside importer sources; import lines and whole-line comments are excluded.',
                  items: {
                    type: 'object',
                    additionalProperties: false,
                    properties: {
                      path: { type: 'string' },
                      line: { type: 'integer' },
                      text: { type: 'string', description: 'Trimmed source line, truncated to 200 characters.' },
                    },
                    required: ['path', 'line', 'text'],
                  },
                },
                filesScanned: { type: 'integer', description: 'Importer files successfully read for this symbol.' },
                unreadable: { type: 'array', items: { type: 'string' }, description: 'Importer paths that could not be read; their usage sites are unknown, not absent.' },
                truncated: { type: 'boolean', description: 'True when this symbol hit the per-symbol/total site cap or had an importer skipped by the file cap.' },
              },
              required: ['path', 'symbol', 'importers', 'usages', 'filesScanned', 'unreadable', 'truncated'],
            },
          },
          symbolUsagesSkipped: { type: 'integer', description: 'Matched symbols not scanned because of the 5-symbol cap.' },
          symbolUsagesSkippedFiles: { type: 'integer', description: 'Importer files not read because of the 20-file cap.' },
          symbolUsagesTruncated: { type: 'boolean', description: 'True when usage sites or importer files hit their caps.' },
          callGraph: {
            type: 'array',
            description: 'Function-level callers/callees for matched functions when callGraph=true.',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                path: { type: 'string', description: 'File that defines the symbol.' },
                symbol: { type: 'string' },
                calledBy: {
                  type: 'array',
                  description: 'Call sites targeting this symbol (empty symbol means a module-level caller).',
                  items: {
                    type: 'object',
                    additionalProperties: false,
                    properties: {
                      path: { type: 'string' },
                      symbol: { type: 'string' },
                      line: { type: 'integer' },
                    },
                    required: ['path', 'symbol', 'line'],
                  },
                },
                calls: {
                  type: 'array',
                  description: 'Unique local functions this symbol calls.',
                  items: {
                    type: 'object',
                    additionalProperties: false,
                    properties: {
                      path: { type: 'string' },
                      symbol: { type: 'string' },
                      line: { type: 'integer' },
                    },
                    required: ['path', 'symbol', 'line'],
                  },
                },
              },
              required: ['path', 'symbol', 'calledBy', 'calls'],
            },
          },
          callGraphSkipped: { type: 'integer', description: 'Matched symbols not expanded because of the 5-symbol cap.' },
          callGraphTruncated: { type: 'boolean', description: 'True when a direction hit the 20-entry call cap.' },
        },
        required: ['indexed', 'matches', 'total', 'truncated', 'offset'],
      },
      render: (_args, value) => renderCardsResult(value),
    },
    async execute(args, _exec) {
      const fs = ctx.fs
      if (!fs) {
        throw new Error('repowiki-cards requires the ctx.fs capability to be available in this profile')
      }
      const startDir = cwdOf(ctx)
      const { root } = await resolveAssetRoot(fs, startDir)
      const index = await readIndex(fs, root)
      if (!index) {
        return {
          indexed: false,
          matches: [],
          total: 0,
          truncated: false,
          offset: 0,
          hint: 'No usable index found for this project. Run the repowiki-index tool first to build .dsh-repowiki/index.json.',
        }
      }
      const { target, limit, offset, depth } = resolveCardsArgs(args)
      let { matches, total, truncated } = searchCardsMatches(index, args, { target, limit, offset })

      const requestedLocale = typeof args.locale === 'string' && SUPPORTED_LOCALES.includes(args.locale)
        ? args.locale
        : getLocale(ctx)
      const localeInfo = await resolveContentLocale(
        fs, root, requestedLocale, typeof args.locale === 'string' && SUPPORTED_LOCALES.includes(args.locale),
      )
      const locale = localeInfo.locale
      const query = typeof args.query === 'string' ? args.query.trim() : ''
      const readAccepted = lazyAcceptedMemories(fs, root, locale)

      // 混合检索：用知识正文/路径/模块给已有符号命中做 BM25 重排（不扩大召回）
      let hybridUsed = false
      if (args.hybrid === true && target !== 'docs' && query) {
        const ranked = await rankHybridMatches(index, args, {
          fs, root, locale, readAccepted, query, limit, offset,
        })
        matches = ranked.matches
        total = ranked.total
        truncated = ranked.truncated
        hybridUsed = ranked.hybrid
      }

      // 正文检索（BM25）：卡片 + Wiki + 已采信记忆
      const docsResult = target !== 'symbols'
        ? await rankKnowledgeDocuments({ fs, root, locale, readAccepted, query, limit, offset })
        : null

      // 各查询 facet：references/imports/dependents/usages/callGraph/wikiReferences
      const facets = await collectCardsFacets({ fs, root, index, args, matches, locale, depth })

      // 记忆消费侧（Phase 4）：includeMemory=true 时附已采信记忆，按 query 过滤
      const memories = args.includeMemory === true
        ? await summarizeIncludedMemories(readAccepted, query)
        : undefined

      return assembleCardsResult({
        root, index, locale, localeInfo, requestedLocale, target, hybridUsed,
        matches, total, truncated, offset, docsResult, facets, memories,
        knowledgeHint: docsResult?.knowledgeHint ?? '',
        wikiHint: facets.wikiHint,
      })
    },
    presentCall: (args) => ({
      card: 'generic',
      title: 'Search repository knowledge',
      kind: 'search',
      rawInput: { query: args.query ?? '', kind: args.kind ?? '', path: args.path ?? '', module: args.module ?? '', lang: args.lang ?? '', exportedOnly: args.exportedOnly ?? false, target: args.target ?? 'symbols', includeMemory: args.includeMemory ?? false, references: args.references ?? false, wikiReferences: args.wikiReferences ?? false, imports: args.imports ?? false, dependents: args.dependents ?? false, usages: args.usages ?? false, callGraph: args.callGraph ?? false, hybrid: args.hybrid ?? false, depth: args.depth ?? 1, locale: args.locale ?? 'auto' },
    }),
    presentResult: (_args, result) => summarizeCardsResult(result),
  }
}
