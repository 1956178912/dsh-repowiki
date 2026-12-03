// @ts-check
/**
 * 模块耦合与不稳定性（纯函数）。
 *
 * 在模块级 import 图上计算 Martin 指标：
 * - Ca（afferent）：有多少个其他模块依赖本模块；
 * - Ce（efferent）：本模块依赖多少个其他模块；
 * - instability = Ce / (Ca + Ce)，0 表示稳定（被依赖多、依赖少），
 *   1 表示不稳定（依赖多、被依赖少）。
 *
 * 只统计跨模块边；同模块内部引用、未知模块与自引用不计。指标是静态
 * import 图的描述性统计，不是运行时调用关系，也不评价模块好坏。
 */

/** 返回的模块数上限。 */
export const MAX_COUPLING_MODULES = 10

/**
 * 索引文件条目（本模块只读取 path 与 module）。
 * @typedef {{path:string, module?:string}} CouplingFile
 */

/**
 * 索引边（本模块只读取 from/to）。
 * @typedef {{from:string, to:string}} CouplingEdge
 */

/**
 * 计算模块级 Ca/Ce/不稳定性排行。
 * @param {CouplingFile[]} [files] - 索引文件（需带 module 字段）。
 * @param {CouplingEdge[]} [edges] - 依赖边。
 * @param {{limit?:number, minCoupling?:number}} [options] - 返回上限与最小
 *   Ca+Ce 门槛（默认 1，即排除完全孤立的模块）。
 * @returns {{modules:Array<{module:string, ca:number, ce:number, instability:number}>,
 *   truncated:boolean}} 按不稳定性降序（同分按耦合总量、模块名）。
 */
/**
 * 建造文件路径 → 模块名映射（仅取带有效 module 字段的文件）。
 * @param {CouplingFile[]} files - 索引文件。
 * @returns {Map<string, string>} 路径 → 模块名。
 */
function moduleOfFiles(files) {
  /** @type {Map<string, string>} */
  const moduleOf = new Map()
  for (const file of files) {
    if (!file || typeof file.path !== 'string') continue
    if (typeof file.module === 'string' && file.module) moduleOf.set(file.path, file.module)
  }
  return moduleOf
}

/**
 * 向 Map<string, Set<string>> 追加一对多关系（无键时建 Set）。
 * @param {Map<string, Set<string>>} map - 关系表。
 * @param {string} key - 键。
 * @param {string} value - 值。
 * @returns {void}
 */
function addModuleEdge(map, key, value) {
  let set = map.get(key)
  if (!set) {
    set = new Set()
    map.set(key, set)
  }
  set.add(value)
}

/**
 * 由依赖边累计模块间出/入关系（自引用与同模块边跳过）。
 * @param {CouplingEdge[]} edges - 依赖边。
 * @param {Map<string, string>} moduleOf - 路径 → 模块名。
 * @param {Map<string, Set<string>>} outgoing - 模块 → 依赖的模块集合。
 * @param {Map<string, Set<string>>} incoming - 模块 → 被依赖的模块集合。
 * @returns {void} 就地写入 outgoing/incoming。
 */
function collectModuleEdges(edges, moduleOf, outgoing, incoming) {
  for (const edge of edges) {
    if (!edge || typeof edge.from !== 'string' || typeof edge.to !== 'string') continue
    if (edge.from === edge.to) continue
    const fromModule = moduleOf.get(edge.from)
    const toModule = moduleOf.get(edge.to)
    if (!fromModule || !toModule || fromModule === toModule) continue
    addModuleEdge(outgoing, fromModule, toModule)
    addModuleEdge(incoming, toModule, fromModule)
  }
}

/**
 * 由出/入关系生成模块耦合条目（Ca/Ce/不稳定性），按最小耦合门槛过滤、
 * 不稳定性降序（同分按耦合总量、模块名）排序。
 * @param {Map<string, Set<string>>} outgoing - 模块 → 依赖的模块集合。
 * @param {Map<string, Set<string>>} incoming - 模块 → 被依赖的模块集合。
 * @param {number} minCoupling - 最小 Ca+Ce 门槛。
 * @returns {Array<{module:string, ca:number, ce:number, instability:number, total:number}>}
 *   排序后的条目（含 total 供截断判定）。
 */
function couplingEntries(outgoing, incoming, minCoupling) {
  const modules = new Set([...outgoing.keys(), ...incoming.keys()])
  return [...modules]
    .map(module => {
      const ce = outgoing.get(module)?.size ?? 0
      const ca = incoming.get(module)?.size ?? 0
      const total = ca + ce
      return {
        module,
        ca,
        ce,
        instability: total > 0 ? Math.round((ce / total) * 1000) / 1000 : 0,
        total,
      }
    })
    .filter(entry => entry.total >= minCoupling)
    .sort((a, b) => b.instability - a.instability
      || b.total - a.total
      || a.module.localeCompare(b.module))
}

/**
 * 模块级耦合度（Ca/Ce）与不稳定性度量：文件按 module 字段归入模块，
 * 依赖边累计模块间出/入关系，I = Ce/(Ca+Ce)。
 * @param {CouplingFile[]} [files] - 索引文件（需带 module 字段）。
 * @param {CouplingEdge[]} [edges] - 依赖边。
 * @param {{limit?:number, minCoupling?:number}} [options] - 返回上限与最小
 *   Ca+Ce 门槛（默认 1，即排除完全孤立的模块）。
 * @returns {{modules:Array<{module:string, ca:number, ce:number, instability:number}>,
 *   truncated:boolean}} 按不稳定性降序（同分按耦合总量、模块名）。
 */
export function moduleCoupling(files = [], edges = [], options = {}) {
  const limit = Number.isInteger(options.limit) && options.limit > 0
    ? Math.min(MAX_COUPLING_MODULES * 10, Math.floor(options.limit))
    : MAX_COUPLING_MODULES
  const minCoupling = Number.isInteger(options.minCoupling) && options.minCoupling > 0
    ? Math.floor(options.minCoupling)
    : 1
  const moduleOf = moduleOfFiles(files)
  /** @type {Map<string, Set<string>>} */
  const outgoing = new Map()
  /** @type {Map<string, Set<string>>} */
  const incoming = new Map()
  collectModuleEdges(edges, moduleOf, outgoing, incoming)
  const entries = couplingEntries(outgoing, incoming, minCoupling)
  return {
    modules: entries.slice(0, limit).map(entry => ({
      module: entry.module,
      ca: entry.ca,
      ce: entry.ce,
      instability: entry.instability,
    })),
    truncated: entries.length > limit,
  }
}
