// @ts-check
/**
 * 索引 calls 数组中的一行（字段取自 `src/callgraph.js` 的输出契约）。
 *
 * @typedef {object} CallRow
 * @property {string} from - 调用方文件。
 * @property {string} to - 被调用方文件。
 * @property {string} [fromSymbol] - 调用方符号；空表示模块顶层调用点。
 * @property {string} toSymbol - 被调用符号名。
 */

/**
 * 函数级调用图的确定性洞察（零依赖、有界）：调用中枢与被调用环。
 *
 * 只读取索引里已有的独立 `calls` 数组（符号级调用边），不改变索引结构、
 * 不重算调用图、不调用模型。语义边界与调用图一致：
 * - 只有函数/方法之间的边才参与分析；模块顶层调用（`fromSymbol` 为空）
 *   仍计入调用点总数，但不作为环的成员（模块不是可被调用的符号）。
 * - 环 = 强连通分量（大小 ≥ 2）中的互相可达函数；自环（函数调用自己）
 *   单独表示为"递归函数"，不与环混计。
 * - 每个分量给出一条确定性的代表环路径（分量内字典序最小的函数出发的
 *   最短回路，深度有界），不尝试枚举所有回路。
 * - 结果按规模/调用方数排序后截断，并显式标记 truncated；计数本身精确。
 *
 * @module call-insights
 */

/** 调用中枢（被最多函数调用）的展示上限。 */
export const MAX_CALL_INSIGHT_HUBS = 5

/** 调用环分组的展示上限。 */
export const MAX_CALL_INSIGHT_CYCLES = 5

/** 单个环分组展示的成员上限（总数另行给出）。 */
export const MAX_CALL_INSIGHT_MEMBERS = 5

/** 代表环路径的最大长度（防御异常长回路）。 */
export const MAX_CALL_INSIGHT_PATH = 8

/** 每个中枢展示的调用方样本上限。 */
const MAX_HUB_CALLER_SAMPLES = 3

/**
 * 节点键：文件路径 + 符号名（NUL 分隔，避免拼接歧义）。
 * @param {string} path - 文件路径。
 * @param {string} symbol - 符号名。
 * @returns {string} 节点键。
 */
const nodeKey = (path, symbol) => `${path}\u0000${symbol}`

/**
 * 拆回节点键。
 * @param {string} key - 节点键。
 * @returns {{path:string, symbol:string}} 路径与符号名。
 */
function splitKey(key) {
  const at = key.indexOf('\u0000')
  return { path: key.slice(0, at), symbol: key.slice(at + 1) }
}

/**
 * 从调用边构建函数级有向图（去重同源同目标的重复边，保留调用点计数）。
 * @param {Array<CallRow>} calls - 索引 calls 数组。
 * @returns {{adjacency:Map<string, string[]>, sites:Map<string, number>,
 *   callerSites:Map<string, Map<string, number>>, moduleSites:number,
 *   functions:Set<string>}} 邻接表、调用点计数、每目标每调用方的调用点数。
 */
function buildGraph(calls) {
  /** @type {Map<string, Set<string>>} */
  const edges = new Map()
  /** @type {Map<string, number>} */
  const sites = new Map()
  /** @type {Map<string, Map<string, number>>} */
  const callerSites = new Map()
  /** @type {Set<string>} */
  const functions = new Set()
  let moduleSites = 0
  for (const call of /** @type {Array<CallRow|undefined>} */ (Array.isArray(calls) ? calls : [])) {
    if (!call || typeof call.from !== 'string' || typeof call.to !== 'string') continue
    if (typeof call.toSymbol !== 'string' || !call.toSymbol) continue
    const to = nodeKey(call.to, call.toSymbol)
    functions.add(to)
    sites.set(to, (sites.get(to) ?? 0) + 1)
    const fromSymbol = typeof call.fromSymbol === 'string' ? call.fromSymbol : ''
    if (!fromSymbol) {
      moduleSites += 1
      continue
    }
    const from = nodeKey(call.from, fromSymbol)
    functions.add(from)
    const out = edges.get(from) ?? new Set()
    out.add(to)
    edges.set(from, out)
    const perCaller = callerSites.get(to) ?? new Map()
    perCaller.set(from, (perCaller.get(from) ?? 0) + 1)
    callerSites.set(to, perCaller)
  }
  const adjacency = new Map()
  for (const [from, out] of edges) adjacency.set(from, [...out].sort())
  return { adjacency, sites, callerSites, moduleSites, functions }
}

/**
 * 迭代式 Tarjan 求强连通分量（不递归，避免大仓库爆栈）。
 * @param {Map<string, string[]>} adjacency - 邻接表（键已排序）。
 * @param {Set<string>} nodes - 参与分析的节点全集。
 * @returns {string[][]} 每个分量按字典序升序排列的节点数组。
 */
function stronglyConnected(adjacency, nodes) {
  const index = new Map()
  const low = new Map()
  const onStack = new Set()
  /** @type {string[]} */
  const stack = []
  /** @type {string[][]} */
  const groups = []
  let counter = 0
  for (const root of [...nodes].sort()) {
    if (index.has(root)) continue
    /** @type {Array<{node:string, next:number}>} */
    const work = [{ node: root, next: 0 }]
    index.set(root, counter)
    low.set(root, counter)
    counter += 1
    stack.push(root)
    onStack.add(root)
    while (work.length > 0) {
      const frame = work[work.length - 1]
      const neighbours = adjacency.get(frame.node) ?? []
      if (frame.next < neighbours.length) {
        const neighbour = neighbours[frame.next]
        frame.next += 1
        if (index.has(neighbour)) {
          if (onStack.has(neighbour)) low.set(frame.node, Math.min(low.get(frame.node) ?? 0, index.get(neighbour) ?? 0))
          continue
        }
        index.set(neighbour, counter)
        low.set(neighbour, counter)
        counter += 1
        stack.push(neighbour)
        onStack.add(neighbour)
        work.push({ node: neighbour, next: 0 })
        continue
      }
      // 出边耗尽：回溯并更新父节点的 lowlink
      work.pop()
      const parent = work[work.length - 1]
      if (parent) low.set(parent.node, Math.min(low.get(parent.node) ?? 0, low.get(frame.node) ?? 0))
      if ((low.get(frame.node) ?? 0) === (index.get(frame.node) ?? 0)) {
        /** @type {string[]} */
        const group = []
        while (stack.length > 0) {
          const node = stack.pop()
          if (node === undefined) break
          onStack.delete(node)
          group.push(node)
          if (node === frame.node) break
        }
        if (group.length > 0) groups.push(group.slice().sort())
      }
    }
  }
  return groups
}

/**
 * 在分量内找一条确定性的最短代表回路：从字典序最小成员出发 BFS，找到
 * 第一个能回到起点的节点，再用前驱链还原回路。分量本身强连通，回路必然
 * 存在；BFS 展开深度以 MAX_CALL_INSIGHT_PATH 为界，超限时返回空路径（
 * 分组仍报成员与规模），避免为超大分量输出一条读不完的回路。
 * @param {Map<string, string[]>} adjacency - 邻接表。
 * @param {string[]} group - 分量成员（已排序）。
 * @returns {string[]} 回路节点序列（首尾为同一节点）；无法找到时返回 []。
 */
function representativeCycle(adjacency, group) {
  const allowed = new Set(group)
  const start = group[0]
  /** @type {Map<string, string>} */
  const prev = new Map()
  /** @type {Map<string, number>} */
  const dist = new Map([[start, 0]])
  /** @type {string[]} */
  const queue = [start]
  prev.set(start, '')
  let tail = ''
  for (let head = 0; head < queue.length && tail === ''; head += 1) {
    const node = queue[head]
    for (const neighbour of adjacency.get(node) ?? []) {
      if (!allowed.has(neighbour)) continue
      const depth = dist.get(node) ?? 0
      if (neighbour === start) {
        // 自环（node === start）不构成互相调用，由调用方单独统计
        if (node !== start) {
          tail = node
          break
        }
        continue
      }
      if (prev.has(neighbour)) continue
      // 超过路径上限不再展开：宁可只给成员，也不输出一条超长回路
      if (depth + 1 >= MAX_CALL_INSIGHT_PATH) continue
      prev.set(neighbour, node)
      dist.set(neighbour, depth + 1)
      queue.push(neighbour)
    }
  }
  if (!tail) return []
  /** @type {string[]} */
  const path = [tail]
  let cursor = tail
  while (cursor !== start && path.length <= MAX_CALL_INSIGHT_PATH) {
    cursor = prev.get(cursor) ?? ''
    if (!cursor) break
    path.push(cursor)
  }
  path.reverse()
  path.push(start)
  return path
}

/**
 * 把分量整理为环分组（成员展示有界，规模精确）。
 * @param {Map<string, string[]>} adjacency - 邻接表。
 * @param {string[]} group - 分量成员。
 * @returns {{size:number, members:Array<{path:string, symbol:string}>,
 *   membersTruncated:boolean, path:Array<{path:string, symbol:string}>} | null}
 *   分组；自环分量（大小 1）返回 null。
 */
function cycleGroup(adjacency, group) {
  if (group.length < 2) return null
  const path = representativeCycle(adjacency, group)
  const toPair = (/** @type {string} */ key) => splitKey(key)
  return {
    size: group.length,
    members: group.slice(0, MAX_CALL_INSIGHT_MEMBERS).map(toPair),
    membersTruncated: group.length > MAX_CALL_INSIGHT_MEMBERS,
    path: path.map(toPair),
  }
}

/**
 * 归一化洞察上限（递归列表与环分组共用同一个展示上限，
 * 两者都是"同规模列表"）。
 * @param {{hubs?:number, cycles?:number}} options - 调用方上限覆盖。
 * @returns {{hubLimit:number, cycleLimit:number, listLimit:number}} 生效上限。
 */
function insightLimits(options) {
  const hubLimit = Number.isInteger(options.hubs) && options.hubs > 0 ? options.hubs : MAX_CALL_INSIGHT_HUBS
  const cycleLimit = Number.isInteger(options.cycles) && options.cycles > 0 ? options.cycles : MAX_CALL_INSIGHT_CYCLES
  return { hubLimit, cycleLimit, listLimit: cycleLimit }
}

/**
 * 递归（自环）：函数直接调用自己；单独统计，不并入环分组。
 * @param {Map<string, string[]>} adjacency - 邻接表。
 * @param {Map<string, Map<string, number>>} callerSites - 节点 → 调用方 → 调用点数。
 * @returns {Array<{path:string, symbol:string, callSites:number}>} 递归条目（有序）。
 */
function recursiveEntries(adjacency, callerSites) {
  /** @type {Array<{path:string, symbol:string, callSites:number}>} */
  const recursive = []
  for (const [node, out] of adjacency) {
    if (!out.includes(node)) continue
    recursive.push({ ...splitKey(node), callSites: callerSites.get(node)?.get(node) ?? 0 })
  }
  recursive.sort((a, b) => (a.path === b.path ? 0 : a.path < b.path ? -1 : 1) || (a.symbol < b.symbol ? -1 : a.symbol > b.symbol ? 1 : 0))
  return recursive
}

/**
 * 环分组：去掉自环后剩余的非平凡强连通分量（取展示条目并排序）。
 * @param {Map<string, string[]>} adjacency - 邻接表。
 * @param {Set<string>} functions - 全量函数节点集合。
 * @returns {Array<{size:number, members:Array<{path:string, symbol:string}>,
 *   membersTruncated:boolean, path:Array<{path:string, symbol:string}>}>}
 *   环分组条目（按规模与代表成员排序）。
 */
function cycleGroupEntries(adjacency, functions) {
  const groups = stronglyConnected(adjacency, functions)
  /** @type {Array<NonNullable<ReturnType<typeof cycleGroup>>>} */
  const cycleGroups = []
  for (const group of groups) {
    const entry = cycleGroup(adjacency, group)
    if (entry) cycleGroups.push(entry)
  }
  cycleGroups.sort((a, b) => b.size - a.size
    || (a.members[0]?.path ?? '').localeCompare(b.members[0]?.path ?? '')
    || (a.members[0]?.symbol ?? '').localeCompare(b.members[0]?.symbol ?? ''))
  return cycleGroups
}

/**
 * 调用中枢：调用方数 ≥ 2 的函数，附调用点数与前若干调用方样本。
 * @param {Map<string, Map<string, number>>} callerSites - 节点 → 调用方 → 调用点数。
 * @param {Map<string, number>} sites - 节点 → 调用点总数。
 * @returns {Array<{path:string, symbol:string, callers:number,
 *   callSites:number, sampleCallers:string[]}>} 中枢条目（按调用方数与名称排序）。
 */
function hubEntries(callerSites, sites) {
  const hubs = []
  for (const [node, perCaller] of callerSites) {
    const callers = perCaller.size
    if (callers < 2) continue
    hubs.push({
      ...splitKey(node),
      callers,
      callSites: sites.get(node) ?? 0,
      sampleCallers: [...perCaller.keys()].sort().slice(0, MAX_HUB_CALLER_SAMPLES).map(key => {
        const pair = splitKey(key)
        return `${pair.path}#${pair.symbol}`
      }),
    })
  }
  hubs.sort((a, b) => b.callers - a.callers
    || (a.path === b.path ? 0 : a.path < b.path ? -1 : 1)
    || (a.symbol < b.symbol ? -1 : a.symbol > b.symbol ? 1 : 0))
  return hubs
}

/**
 * 统计全部节点的调用点总数。
 * @param {Map<string, number>} sites - 节点 → 调用点数。
 * @returns {number} 总数。
 */
function callSiteTotal(sites) {
  let totalSites = 0
  for (const count of sites.values()) totalSites += count
  return totalSites
}

/**
 * 分析函数级调用图：调用中枢、互相调用环与递归函数。
 * @param {Array<CallRow>} calls - 索引 calls 数组（独立于文件级 edges）。
 * @param {{hubs?:number, cycles?:number}} [options] - 展示上限（默认模块常量）。
 * @returns {{functions:number, callSites:number, moduleCallSites:number,
 *   hubs:Array<{path:string, symbol:string, callers:number, callSites:number,
 *     sampleCallers:string[]}>, hubsTruncated:boolean,
 *   cycles:Array<{size:number, members:Array<{path:string, symbol:string}>,
 *     membersTruncated:boolean, path:Array<{path:string, symbol:string}>}>,
 *   cyclesTruncated:boolean, cycleTotal:number,
 *   recursive:Array<{path:string, symbol:string, callSites:number}>,
 *   recursiveTotal:number, recursiveTruncated:boolean}} 有界洞察。
 */
export function analyzeCallGraph(calls, options = {}) {
  const { hubLimit, cycleLimit, listLimit } = insightLimits(options)
  const { adjacency, sites, callerSites, moduleSites, functions } = buildGraph(calls)
  const recursive = recursiveEntries(adjacency, callerSites)
  const cycleGroups = cycleGroupEntries(adjacency, functions)
  const hubs = hubEntries(callerSites, sites)
  return {
    functions: functions.size,
    callSites: callSiteTotal(sites),
    moduleCallSites: moduleSites,
    hubs: hubs.slice(0, hubLimit),
    hubsTruncated: hubs.length > hubLimit,
    cycles: cycleGroups.slice(0, cycleLimit),
    cyclesTruncated: cycleGroups.length > cycleLimit,
    cycleTotal: cycleGroups.length,
    recursive: recursive.slice(0, listLimit),
    recursiveTotal: recursive.length,
    recursiveTruncated: recursive.length > listLimit,
  }
}

/**
 * 只挑出包含给定符号的调用环分组（用于影响面风险判定；结果与展示上限
 * 无关，属于精确成员判定，但输出仍有界）。
 * @param {Array<CallRow>} calls - 索引 calls 数组。
 * @param {Array<{path:string, name:string}>} targets - 变更符号。
 * @param {number} [limit] - 分组展示上限（默认 MAX_CALL_INSIGHT_CYCLES）。
 * @returns {{groups:Array<{size:number, members:Array<{path:string,
 *   symbol:string}>, membersTruncated:boolean,
 *   path:Array<{path:string, symbol:string}>}>, total:number, truncated:boolean}}
 *   含变更符号的环分组。
 */
export function callCyclesContaining(calls, targets, limit = MAX_CALL_INSIGHT_CYCLES) {
  const wanted = new Set()
  for (const target of Array.isArray(targets) ? targets : []) {
    if (!target || typeof target.path !== 'string' || typeof target.name !== 'string') continue
    wanted.add(nodeKey(target.path, target.name))
  }
  if (wanted.size === 0) return { groups: [], total: 0, truncated: false }
  const { adjacency, functions } = buildGraph(calls)
  const matched = []
  for (const group of stronglyConnected(adjacency, functions)) {
    if (group.length < 2) continue
    if (!group.some(node => wanted.has(node))) continue
    const entry = cycleGroup(adjacency, group)
    if (entry) matched.push(entry)
  }
  matched.sort((a, b) => b.size - a.size
    || (a.members[0]?.path ?? '').localeCompare(b.members[0]?.path ?? '')
    || (a.members[0]?.symbol ?? '').localeCompare(b.members[0]?.symbol ?? ''))
  return {
    groups: matched.slice(0, limit),
    total: matched.length,
    truncated: matched.length > limit,
  }
}