// @ts-check
/**
 * 符号级反向引用（import 级，纯函数）。
 *
 * index.json 的 edges 记录了"引用方文件 → 被引用文件 + 具名导入符号"。
 * 本模块把边反转成 `目标文件 → 符号名 → 引用方文件列表`，供
 * `repowiki-cards` 回答"这个符号被哪些文件引用"。
 *
 * 语义边界：这是 import/use/require 级引用，不是调用图或类型使用分析；
 * 未经 import 的同文件使用、反射/动态加载不会出现在结果中（不猜测）。
 * 命名空间导入（`import * as ns`）与 `export * from` 记为 `*` 通配符：
 * 它们可能引用目标文件的任意符号，因此按"潜在引用"合并到每个符号，
 * 但不声称具体使用了哪一个。
 */

import {
  barrelFiles, buildReexportMaps, exportedNamesByFile, reexportTargets, resolveReexportOrigins,
  starExportedNamesByFile, wildcardImportedNamesByFile,
} from './reexports.js'

/** 单次检索返回的反向引用条目上限（与其它有界输出一致）。 */
export const MAX_REFERENCE_ENTRIES = 100

/**
 * 索引边（结构见 src/indexer.js 的 edges 输出；v5 起带 line）。
 * @typedef {{from:string, to:string, kind?:string, line?:number, symbols?:string[],
 *   aliases?:Array<{from:string, to:string}>, hidden?:string[]}} IndexEdge
 */

/**
 * 一处引用位置：引用方文件与（可选）import 行号。
 * @typedef {{path:string, line?:number}} ReferenceSite
 */

/**
 * 单条反向引用结果。
 * @typedef {{path:string, symbol:string, referencedBy:ReferenceSite[]}} ReferenceEntry
 */

/**
 * 引用位置排序：先按路径，再按行号（无行号视为 0）。
 * @param {ReferenceSite} a - 位置 A。
 * @param {ReferenceSite} b - 位置 B。
 * @returns {number} 排序值。
 */
function compareSite(a, b) {
  return a.path.localeCompare(b.path) || (a.line ?? 0) - (b.line ?? 0)
}

/**
 * 构建反向引用索引。
 * @param {IndexEdge[]} [edges] - 索引中的依赖边。
 * @param {Array<{path?:string, lang?:string, symbols?:Array<{name?:string, exported?:boolean}>}>} [files]
 *   索引文件条目；提供时沿 `export * from`/具名再导出链把引用归到真实
 *   定义文件（缺省保持只按直接边记账）。
 * @returns {Map<string, Map<string, ReferenceSite[]>>}
 *   目标文件 → 符号名 → 已排序引用位置（同一文件同一行只记一次）。
 */
/**
 * 导出名表的惰性求值器（Dart `hide` 展开用到目标星号定义）。
 * 只有真正需要时才计算一次 exportedNamesByFile，保持拆分前的惰性语义。
 * @param {Array<object>} files - 索引文件条目。
 * @returns {() => Map<string, Set<string>>} 已缓存的导出名表 getter。
 */
function lazyStarDefinitions(files) {
  let cache = null
  return () => (cache ??= exportedNamesByFile(files))
}

/**
 * 取边的符号名列表（过滤空名；空表示副作用导入，返回 null）。
 * @param {IndexEdge} edge - 索引边。
 * @returns {string[]|null} 符号名列表；无符号级信息为 null。
 */
function edgeSymbolNames(edge) {
  const names = (Array.isArray(edge.symbols) ? edge.symbols : [])
    .filter(name => typeof name === 'string' && name.length > 0)
  return names.length === 0 ? null : names
}

/**
 * Python 星号导入按 __all__/下划线收窄（不把排除名当成潜在引用）。
 * 不适用时原样返回。
 * @param {IndexEdge} edge - 索引边。
 * @param {string[]} names - 当前符号名列表。
 * @param {Set<string>} pythonFiles - Python 文件集合。
 * @param {Map<string, Set<string>>} pythonStarVisibility - 目标 → 星号可见名。
 * @returns {string[]} 收窄后的符号名。
 */
function applyPythonStarNarrowing(edge, names, pythonFiles, pythonStarVisibility) {
  if (names.includes('*') && pythonFiles.has(edge.from) && pythonStarVisibility.has(edge.to)) {
    return [...pythonStarVisibility.get(edge.to)]
  }
  return names
}

/**
 * Dart `hide`：星号导入排除指定名，按目标可导入名展开为具名潜在引用。
 * 不适用时原样返回。
 * @param {IndexEdge} edge - 索引边。
 * @param {string[]} names - 当前符号名列表。
 * @param {Map<string, Set<string>>} wildcardImports - 目标 → 通配可见名。
 * @param {() => Map<string, Set<string>>} starDefinitionsOf - 惰性星号定义表。
 * @returns {string[]} 收窄后的符号名。
 */
function applyDartHiddenNarrowing(edge, names, wildcardImports, starDefinitionsOf) {
  if (names.includes('*') && Array.isArray(edge.hidden) && edge.hidden.length > 0) {
    const visible = wildcardImports.get(edge.to)
      ?? starDefinitionsOf().get(edge.to)
      ?? new Set()
    const hiddenSet = new Set(edge.hidden)
    return [...visible].filter(name => !hiddenSet.has(name))
  }
  return names
}

/**
 * Rust/Go/Dart 通配导入：私有项、方法与类体成员不是可导入符号，按
 * 目标可见名展开；无符号信息或目标是 barrel 时保留 `*`（后者由再导出链处理）。
 * 不适用时原样返回。
 * @param {IndexEdge} edge - 索引边。
 * @param {string[]} names - 当前符号名列表。
 * @param {Map<string, Set<string>>} wildcardImports - 目标 → 通配可见名。
 * @param {Set<string>} barrels - barrel 文件集合。
 * @returns {string[]} 展开后的符号名。
 */
function applyWildcardVisibleNarrowing(edge, names, wildcardImports, barrels) {
  if (names.length === 1 && names[0] === '*' && !barrels.has(edge.to)
    && !(Array.isArray(edge.hidden) && edge.hidden.length > 0)) {
    const visible = wildcardImports.get(edge.to)
    if (visible) return [...visible]
  }
  return names
}

/**
 * 展开一条边的可引用符号名（星号/通配语义的 Language-specific 收窄）。
 * Python 星号导入按 __all__/下划线收窄；Dart `hide` 按目标可见名排除；
 * Rust/Go/Dart 通配导入只触达公开可导入项（私有项/方法/类体成员不是导入项；
 * barrel 目标保留 `*` 由再导出链处理）。
 * @param {IndexEdge} edge - 索引边。
 * @param {{pythonFiles:Set<string>, pythonStarVisibility:Map<string, Set<string>>,
 *   wildcardImports:Map<string, Set<string>>, starDefinitionsOf:() => Map<string, Set<string>>,
 *   barrels:Set<string>}} ctx - 语言特定收窄所需的数据表。
 * @returns {string[]|null} 展开后的符号名；null 表示该边无符号级引用信息。
 */
function expandEdgeSymbolNames(edge, {
  pythonFiles, pythonStarVisibility, wildcardImports, starDefinitionsOf, barrels,
}) {
  let names = edgeSymbolNames(edge)
  if (names === null) return null // 副作用导入没有符号级引用信息
  names = applyPythonStarNarrowing(edge, names, pythonFiles, pythonStarVisibility)
  if (names.length === 0) return null
  names = applyDartHiddenNarrowing(edge, names, wildcardImports, starDefinitionsOf)
  if (names.length === 0) return null
  names = applyWildcardVisibleNarrowing(edge, names, wildcardImports, barrels)
  if (names.length === 0) return null
  return names
}

/**
 * 写入一条引用位置（同文件同行只保留一次）。
 * @param {Map<string, Map<string, Map<string, ReferenceSite>>>} byTarget - 目标 → 符号 → 位置表（写入侧）。
 * @param {string} target - 目标文件。
 * @param {string} name - 符号名（`*` 表示潜在引用）。
 * @param {ReferenceSite} site - 引用位置。
 * @returns {void}
 */
function addReferenceSite(byTarget, target, name, site) {
  let byName = byTarget.get(target)
  if (!byName) {
    byName = new Map()
    byTarget.set(target, byName)
  }
  let refs = byName.get(name)
  if (!refs) {
    refs = new Map()
    byName.set(name, refs)
  }
  refs.set(`${site.path}\u0000${site.line ?? 0}`, site)
}

/**
 * 收集指向 barrel 的边（按 barrel 分组）。
 * @param {IndexEdge[]} edges - 索引边。
 * @param {Set<string>} barrels - barrel 文件集合。
 * @returns {Map<string, IndexEdge[]>} barrel → 边列表。
 */
function collectBarrelEdges(edges, barrels) {
  /** @type {Map<string, IndexEdge[]>} */
  const byBarrel = new Map()
  for (const edge of edges) {
    if (!edge || typeof edge.from !== 'string' || typeof edge.to !== 'string') continue
    if (edge.from === edge.to || !barrels.has(edge.to)) continue
    const list = byBarrel.get(edge.to)
    if (list) list.push(edge)
    else byBarrel.set(edge.to, [edge])
  }
  return byBarrel
}

/**
 * barrel 再导出链：把 `import { x } from './barrel'` 的引用归到真实定义文件。
 * 通配导入/再导出记为下游任意符号的潜在引用（`*`）；barrel 自身导出同名
 * 符号时引用属于 barrel 不再下传；歧义来源（多源）不下传。
 * @param {Map<string, Map<string, Map<string, ReferenceSite>>>} byTarget - 引用表（写入侧）。
 * @param {{byBarrel:Map<string, IndexEdge[]>, barrels:Set<string>,
 *   maps:(ReturnType<typeof buildReexportMaps>|null), definitions:Map<string, Set<string>>}} ctx - barrel 归因所需的数据表。
 * @returns {void}
 */
function resolveBarrelReferences(byTarget, { byBarrel, barrels, maps, definitions }) {
  for (const barrel of [...barrels].sort()) {
    for (const edge of byBarrel.get(barrel) ?? []) {
      const names = (Array.isArray(edge.symbols) ? edge.symbols : [])
        .filter(name => typeof name === 'string' && name.length > 0)
      if (names.length === 0) continue
      const line = Number.isInteger(edge.line) && edge.line > 0 ? edge.line : undefined
      /** @type {ReferenceSite} */
      const site = { path: edge.from, ...(line ? { line } : {}) }
      if (names.includes('*')) {
        // 通配导入/再导出：barrel 下游文件的任意符号都可能被使用
        for (const target of reexportTargets(barrel, maps)) addReferenceSite(byTarget, target, '*', site)
        continue
      }
      for (const name of new Set(names)) {
        // barrel 自身导出同名符号时引用属于 barrel，不再下传
        if (definitions.get(barrel)?.has(name)) continue
        const origins = resolveReexportOrigins(barrel, name, maps, definitions)
        if (origins.length !== 1) continue
        addReferenceSite(byTarget, origins[0].path, origins[0].name, site)
      }
    }
  }
}

/**
 * 引用表 Map → 排序数组，保证输出稳定（index.json 的 edges 顺序可能随遍历变化）。
 * @param {Map<string, Map<string, Map<string, ReferenceSite>>>} byTarget - 引用表。
 * @returns {Map<string, Map<string, ReferenceSite[]>>} 目标 → 符号 → 已排序位置。
 */
function sortReferenceIndex(byTarget) {
  /** @type {Map<string, Map<string, ReferenceSite[]>>} */
  const out = new Map()
  for (const [target, byName] of byTarget) {
    const sorted = new Map()
    for (const [name, refs] of byName) sorted.set(name, [...refs.values()].sort(compareSite))
    out.set(target, sorted)
  }
  return out
}

export function buildReferenceIndex(edges = [], files = []) {
  const pythonFiles = new Set(
    files.filter(file => file && file.path && file.lang === 'python').map(file => file.path),
  )
  const pythonStarVisibility = starExportedNamesByFile(files)
  // Rust/Go/Dart 通配导入只触达公开可导入项（私有项/方法/类体成员不是导入项）
  const wildcardImports = wildcardImportedNamesByFile(files)
  // barrel 目标不能按目标自身符号表展开：它还要转发下游再导出符号
  const maps = files.length > 0 ? buildReexportMaps(edges, files) : null
  const barrels = maps ? new Set(barrelFiles(maps)) : new Set()
  const starDefinitionsOf = lazyStarDefinitions(files)
  /** @type {Map<string, Map<string, Map<string, ReferenceSite>>>} */
  const byTarget = new Map()
  for (const edge of edges) {
    if (!edge || typeof edge.from !== 'string' || typeof edge.to !== 'string') continue
    if (edge.from === edge.to) continue // 自引用不产生反向引用
    const names = expandEdgeSymbolNames(edge, {
      pythonFiles, pythonStarVisibility, wildcardImports, starDefinitionsOf, barrels,
    })
    if (!names) continue
    const line = Number.isInteger(edge.line) && edge.line > 0 ? edge.line : undefined
    /** @type {ReferenceSite} */
    const site = { path: edge.from, ...(line ? { line } : {}) }
    for (const name of names) addReferenceSite(byTarget, edge.to, name, site)
  }
  // barrel 再导出链：把 `import { x } from './barrel'` 的引用归到真实定义文件
  if (files.length > 0) {
    const definitions = exportedNamesByFile(files)
    if (maps && barrels.size > 0) {
      resolveBarrelReferences(byTarget, {
        byBarrel: collectBarrelEdges(edges, barrels), barrels, maps, definitions,
      })
    }
  }
  return sortReferenceIndex(byTarget)
}

/** 单次检索返回的出边条目上限（与反向引用一致）。 */
export const MAX_IMPORT_ENTRIES = 100

/** 出边展开的最大跳数（传递依赖上限）。 */
export const MAX_IMPORT_DEPTH = 3

/**
 * 一处出边：被引用文件、语句行号、具名符号与跳数（1 = 直接依赖）。
 * @typedef {{path:string, line?:number, symbols:string[], depth:number}} ImportEntry
 */

/**
 * 归一化 BFS 展开跳数（1–MAX_IMPORT_DEPTH）。
 * @param {number} depth - 调用方传入的跳数。
 * @returns {number} 生效跳数。
 */
function importDepthMax(depth) {
  return Number.isInteger(depth)
    ? Math.min(MAX_IMPORT_DEPTH, Math.max(1, depth))
    : 1
}

/**
 * 依赖边按 `from` 或 `to` 一侧分组（自引用忽略）。
 * @param {IndexEdge[]} edges - 索引边。
 * @param {'from'|'to'} key - 分组所用的一侧。
 * @returns {Map<string, IndexEdge[]>} 键文件 → 边列表（保持原顺序）。
 */
function edgesGroupedBy(edges, key) {
  /** @type {Map<string, IndexEdge[]>} */
  const grouped = new Map()
  for (const edge of edges) {
    if (!edge || typeof edge.from !== 'string' || typeof edge.to !== 'string') continue
    if (edge.from === edge.to) continue
    const list = grouped.get(edge[key])
    if (list) list.push(edge)
    else grouped.set(edge[key], [edge])
  }
  return grouped
}

/**
 * 沿一个方向做有界 BFS 展开（importsFor 与 dependentsFor 的共享实现）：
 * 同一文件只保留首次到达（最小跳数），命中文件本身不作为结果返回，
 * 结果按 limit 有界并标记截断；无具名符号的副作用导入同样计入
 * （影响面关注文件之间的关系）。
 * @param {Map<string, IndexEdge[]>} grouped - 按起点侧分组的边表。
 * @param {Array<{path:string}>} matches - 检索命中的文件。
 * @param {number} limit - 返回条目上限。
 * @param {number} maxDepth - 展开跳数上限。
 * @param {'from'|'to'} expand - 展开到的另一侧。
 * @returns {{entries:ImportEntry[], truncated:boolean}} 条目与截断标记。
 */
function directionEntries(grouped, matches, limit, maxDepth, expand) {
  /** @type {ImportEntry[]} */
  const entries = []
  /** 已记录/已作为起点的文件：避免把命中文件自身列为结果，并保证去重。 */
  const seen = new Set(matches.map(match => match.path))
  /** @type {Array<{path:string, depth:number}>} */
  const queue = matches.map(match => ({ path: match.path, depth: 0 }))
  let truncated = false
  let head = 0
  while (head < queue.length && !truncated) {
    const { path: current, depth: currentDepth } = queue[head++]
    if (currentDepth >= maxDepth) continue
    for (const edge of grouped.get(current) ?? []) {
      const next = expand === 'to' ? edge.to : edge.from
      if (seen.has(next)) continue
      if (entries.length >= limit) {
        truncated = true
        break
      }
      seen.add(next)
      entries.push({
        path: next,
        ...(Number.isInteger(edge.line) && edge.line > 0 ? { line: edge.line } : {}),
        symbols: (Array.isArray(edge.symbols) ? edge.symbols : [])
          .filter(name => typeof name === 'string' && name.length > 0),
        depth: currentDepth + 1,
      })
      queue.push({ path: next, depth: currentDepth + 1 })
    }
  }
  return { entries, truncated }
}

/**
 * 为检索命中的文件收集依赖（"我依赖谁"）。
 * `depth > 1` 时按正向 BFS 展开传递依赖（上限 MAX_IMPORT_DEPTH 跳）：
 * 同一文件只保留首次到达（最小跳数），命中文件本身不作为依赖返回。
 * @param {IndexEdge[]} [edges] - 索引中的依赖边。
 * @param {Array<{path:string}>} [matches] - searchIndex 的命中文件。
 * @param {number} [limit] - 返回条目上限（默认 MAX_IMPORT_ENTRIES）。
 * @param {number} [depth] - 展开跳数（1–MAX_IMPORT_DEPTH，默认 1）。
 * @returns {{imports:ImportEntry[], truncated:boolean}} 依赖与截断标记。
 */
export function importsFor(edges = [], matches = [], limit = MAX_IMPORT_ENTRIES, depth = 1) {
  const { entries, truncated } = directionEntries(
    edgesGroupedBy(edges, 'from'), matches, limit, importDepthMax(depth), 'to',
  )
  return { imports: entries, truncated }
}

/**
 * 为检索命中的文件收集依赖方（"谁依赖我"）。
 * `depth > 1` 时按反向 BFS 展开传递影响面（上限 MAX_IMPORT_DEPTH 跳）：
 * 同一文件只保留首次到达（最小跳数），命中文件本身不作为依赖方返回。
 * 与 `importsFor` 方向相反、去重与有界策略一致；无具名符号的副作用导入
 * 同样计入，因为影响面关注"文件之间的关系"。
 * @param {IndexEdge[]} [edges] - 索引中的依赖边。
 * @param {Array<{path:string}>} [matches] - searchIndex 的命中文件。
 * @param {number} [limit] - 返回条目上限（默认 MAX_IMPORT_ENTRIES）。
 * @param {number} [depth] - 展开跳数（1–MAX_IMPORT_DEPTH，默认 1）。
 * @returns {{dependents:ImportEntry[], truncated:boolean}} 依赖方与截断标记。
 */
export function dependentsFor(edges = [], matches = [], limit = MAX_IMPORT_ENTRIES, depth = 1) {
  const { entries, truncated } = directionEntries(
    edgesGroupedBy(edges, 'to'), matches, limit, importDepthMax(depth), 'from',
  )
  return { dependents: entries, truncated }
}

/**
 * 状态工具展示的文件级 hub 数量上限。
 */
export const MAX_HUB_ENTRIES = 10

/**
 * 文件级 fan-in 排名：被最多文件 import 的目标文件（架构 hub）。
 * 同一文件多处 import 同一目标只计一次，自引用忽略；并列时按路径升序，
 * 保证输出稳定。这是"改哪个文件最危险"的静态信号，不含调用图信息。
 * @param {IndexEdge[]} [edges] - 索引中的依赖边。
 * @param {number} [limit] - 返回条目上限（默认 MAX_HUB_ENTRIES）。
 * @returns {Array<{path:string, dependents:number}>} 按依赖方数量降序排序。
 */
/**
 * 聚合文件级 fan-in：每个目标文件收集不同依赖方（from 文件）集合，
 * 自引用忽略。共享实现：topDependents（全局）与 module-doc 的
 * moduleHubs（模块内过滤）复用同一聚合口径。
 * @param {Array<{from?:string, to?:string}>} [edges] - 索引中的依赖边。
 * @param {(to:string)=>boolean} [targetFilter] - 目标文件过滤（如仅模块内）。
 * @returns {Map<string, Set<string>>} to → 依赖方集合。
 */
export function aggregateFanIn(edges = [], targetFilter) {
  /** @type {Map<string, Set<string>>} */
  const byTo = new Map()
  for (const edge of edges) {
    if (!edge || typeof edge.from !== 'string' || typeof edge.to !== 'string') continue
    if (edge.from === edge.to) continue
    if (targetFilter && !targetFilter(edge.to)) continue
    let set = byTo.get(edge.to)
    if (!set) {
      set = new Set()
      byTo.set(edge.to, set)
    }
    set.add(edge.from)
  }
  return byTo
}

export function topDependents(edges = [], limit = MAX_HUB_ENTRIES) {
  return [...aggregateFanIn(edges).entries()]
    .map(([path, froms]) => ({ path, dependents: froms.size }))
    .sort((a, b) => b.dependents - a.dependents || a.path.localeCompare(b.path))
    .slice(0, Math.max(1, Math.floor(limit)))
}

/**
 * 为检索命中的符号收集反向引用。
 * @param {Map<string, Map<string, ReferenceSite[]>>} referenceIndex - buildReferenceIndex 的结果。
 * @param {Array<{path:string, symbols?:Array<{name:string}>}>} matches - searchIndex 的命中文件。
 * @param {number} [limit] - 返回条目上限（默认 MAX_REFERENCE_ENTRIES）。
 * @returns {{references: ReferenceEntry[], truncated: boolean}} 反向引用与截断标记。
 */
export function referencesFor(referenceIndex, matches = [], limit = MAX_REFERENCE_ENTRIES) {
  /** @type {ReferenceEntry[]} */
  const references = []
  let truncated = false
  for (const match of matches) {
    if (truncated) break
    const byName = referenceIndex.get(match.path)
    if (!byName) continue
    // `*` 边代表命名空间导入/`export *`：目标文件里的任意符号都可能被使用，
    // 按潜在引用合并；具体使用点由 repowiki-cards usages=true 的词法扫描确认。
    const wildcard = byName.get('*')
    for (const symbol of match.symbols ?? []) {
      if (typeof symbol?.name !== 'string') continue
      const direct = byName.get(symbol.name)
      if ((!direct || direct.length === 0) && (!wildcard || wildcard.length === 0)) continue
      /** @type {Map<string, ReferenceSite>} */
      const sites = new Map()
      for (const site of [...(direct ?? []), ...(wildcard ?? [])]) {
        sites.set(`${site.path}\u0000${site.line ?? 0}`, site)
      }
      const referencedBy = [...sites.values()]
        .sort((a, b) => a.path.localeCompare(b.path) || (a.line ?? 0) - (b.line ?? 0))
      if (references.length >= limit) {
        truncated = true
        break
      }
      references.push({ path: match.path, symbol: symbol.name, referencedBy })
    }
  }
  return { references, truncated }
}
