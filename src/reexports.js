// @ts-check
/**
 * 再导出链解析（纯函数）。
 *
 * 支持三类能由索引边证明的形态：
 * - ES 模块：`export * from './x'` 与同名 `export { x } from './x'`；
 * - Python 包 barrel：`from .core import parse` 会把 `parse` 绑定进当前
 *   模块的命名空间，因此 `from pkg import parse` 可沿 `__init__.py` 归到
 *   `core.py`；
 * - Dart part：`part 'x.dart'` 把 part 文件并入当前库，主库对外导出
 *   part 内的全部声明（等价于星号再导出，`part` 边本身不声称符号引用）。
 *
 * 别名再导出在 deps 中记录的是原名，无法从边数据恢复导出名，因此不猜测
 * （保守漏报）；barrel 自身导出的同名符号会遮蔽星号来源；多个来源同时
 * 导出同名符号按歧义处理，返回空。
 */

/** 再导出链的最大跳数（防止异常图把查询拖成长链）。 */
export const MAX_BARREL_DEPTH = 4

/**
 * 索引边子集（与 references/usages 共用）。
 * @typedef {{from:string, to:string, kind?:string, line?:number, symbols?:string[],
 *   aliases?:Array<{from:string, to:string}>}} ReexportEdge
 */

/**
 * 从索引文件条目建立"可被再导出解析"的符号集合：
 * - 一般语言要求 `exported !== false`；
 * - Python 没有 export 关键字（提取器统一记 `exported: false`），模块级
 *   函数/类均可被具名导入，因此按“非 method”纳入；
 * 缺符号信息的文件不登记（保守，不猜测）。
 * @param {Array<{path?:string, lang?:string, symbols?:Array<{name?:string, kind?:string, exported?:boolean}>}>} files
 *   索引文件。
 * @returns {Map<string, Set<string>>} 文件 → 可再导出符号名。
 */
export function exportedNamesByFile(files = []) {
  /** @type {Map<string, Set<string>>} */
  const definitions = new Map()
  for (const file of files) {
    if (!file || typeof file.path !== 'string' || !Array.isArray(file.symbols)) continue
    const python = file.lang === 'python'
    const names = new Set()
    for (const symbol of file.symbols) {
      if (!symbol || typeof symbol.name !== 'string' || symbol.name === '') continue
      if (python ? symbol.kind === 'method' : symbol.exported === false) continue
      names.add(symbol.name)
    }
    if (names.size > 0) definitions.set(file.path, names)
  }
  return definitions
}

/**
 * Python 星号导入可见的名字：`__all__` 排除项与下划线开头符号不可见；
 * 其他语言不建表（星号再导出沿用普通导出集合）。
 * @param {Array<{path?:string, lang?:string,
 *   symbols?:Array<{name?:string, kind?:string, starExported?:boolean}>}>} [files]
 *   索引文件。
 * @returns {Map<string, Set<string>>} Python 文件 → 星号可见名。
 */
export function starExportedNamesByFile(files = []) {
  /** @type {Map<string, Set<string>>} */
  const out = new Map()
  for (const file of files) {
    if (!file || typeof file.path !== 'string' || file.lang !== 'python') continue
    const names = new Set()
    for (const symbol of Array.isArray(file.symbols) ? file.symbols : []) {
      if (!symbol || typeof symbol.name !== 'string' || symbol.name === '') continue
      if (symbol.kind === 'method' || symbol.starExported === false || symbol.name.startsWith('_')) continue
      names.add(symbol.name)
    }
    out.set(file.path, names)
  }
  return out
}

/**
 * 通配导入可触达的符号名（模块级导入语义）。
 *
 * - Rust `use a::*` 只导入 `pub` 项；
 * - Go `import . "pkg"` 只导入首字母大写的包级标识符；
 * - Dart 无组合子 import 只导入库的公开顶层声明（类体成员与 `_` 私有
 *   符号不进入导入方作用域）。
 *
 * impl/接收者方法与类体成员不是可导入项，即使标记导出也不进入集合。
 * JS 命名空间导入与 Python `__all__` 规则不同，不在此表登记。
 * @param {Array<{path?:string, lang?:string,
 *   symbols?:Array<{name?:string, kind?:string, exported?:boolean, parent?:string}>}>} [files]
 *   索引文件。
 * @returns {Map<string, Set<string>>} 文件 → 可被通配导入的名字（含空集）。
 */
export function wildcardImportedNamesByFile(files = []) {
  /** @type {Map<string, Set<string>>} */
  const out = new Map()
  for (const file of files) {
    if (!file || typeof file.path !== 'string') continue
    if (file.lang !== 'rust' && file.lang !== 'go' && file.lang !== 'dart') continue
    const names = new Set()
    for (const symbol of Array.isArray(file.symbols) ? file.symbols : []) {
      if (!symbol || typeof symbol.name !== 'string' || symbol.name === '') continue
      if (symbol.exported === false) continue
      // Dart 的类体成员带 parent；Rust/Go 的方法记 kind=method
      if (file.lang === 'dart' ? symbol.parent : symbol.kind === 'method') continue
      names.add(symbol.name)
    }
    out.set(file.path, names)
  }
  return out
}

/**
 * 汇总再导出边：
 * - JS/TS：`export * from`、同名 `export { x } from` 与别名
 *   `export { x as y } from`；
 * - Python：具名 `from .x import y`（y 进入当前模块命名空间，等价于
 *   同名再导出；`as` 别名记为导出名）；
 * - Rust：`pub use`（别名同样记录）；
 * - Dart：`part 'x.dart'`（part 文件声明并入主库，按星号再导出登记）。
 * @param {ReexportEdge[]} edges - 索引边。
 * @param {Array<{path?:string, lang?:string,
 *   symbols?:Array<{name?:string, default?:boolean}>}>} [files] - 索引文件
 *   （用于识别 Python barrel 与具名默认导出；缺省时只处理显式再导出）。
 * @returns {{stars:Map<string, string[]>,
 *   named:Map<string, Map<string, Set<string>>>,
 *   aliases:Map<string, Map<string, Array<{target:string, local:string}>>>,
 *   defaults:Map<string, string>, starDefinitions:Map<string, Set<string>>}}
 *   barrel → 星号目标；barrel → 同名导出 → 目标；barrel → 别名导出 →
 *   {目标文件, 目标原名}；文件 → 具名默认导出符号；Python 文件 →
 *   星号可见名。
 */
/** 文件默认导出名表与 Python 文件集合（Python 包 barrel 判定用）。 */
function reexportDefinitions(files) {
  /** @type {Map<string, string>} */
  const defaults = new Map()
  const pythonFiles = new Set()
  for (const file of files) {
    if (!file || typeof file.path !== 'string') continue
    if (file.lang === 'python') pythonFiles.add(file.path)
    const def = (Array.isArray(file.symbols) ? file.symbols : [])
      .find(symbol => symbol && symbol.default === true && typeof symbol.name === 'string' && symbol.name)
    if (def) defaults.set(file.path, def.name)
  }
  return { defaults, pythonFiles }
}

/**
 * 登记星号再导出目标（按 from 去重追加）。
 * @param {Map<string, string[]>} stars - from → 目标列表（写入侧）。
 * @param {string} from - 再导出方。
 * @param {string} to - 目标文件。
 * @returns {void}
 */
function addStarTarget(stars, from, to) {
  const targets = stars.get(from)
  if (targets) {
    if (!targets.includes(to)) targets.push(to)
  } else stars.set(from, [to])
}

/**
 * 登记具名再导出目标（from → 导出名 → 目标集合）。
 * @param {Map<string, Map<string, Set<string>>>} named - 具名再导出表（写入侧）。
 * @param {string} from - 再导出方。
 * @param {string} name - 导出名。
 * @param {string} target - 目标文件。
 * @returns {void}
 */
function addNamedTarget(named, from, name, target) {
  let byName = named.get(from)
  if (!byName) {
    byName = new Map()
    named.set(from, byName)
  }
  let targets = byName.get(name)
  if (!targets) {
    targets = new Set()
    byName.set(name, targets)
  }
  targets.add(target)
}

/**
 * 登记别名导出（同目标同原名只保留一项）。
 * @param {Map<string, Map<string, Array<{target:string, local:string}>>>} aliases - 别名表（写入侧）。
 * @param {string} barrel - 再导出方。
 * @param {string} exported - 导出名。
 * @param {string} target - 目标文件。
 * @param {string} local - 目标原名。
 * @returns {void}
 */
function addReexportAlias(aliases, barrel, exported, target, local) {
  let byName = aliases.get(barrel)
  if (!byName) {
    byName = new Map()
    aliases.set(barrel, byName)
  }
  const list = byName.get(exported) ?? []
  if (!list.some(item => item.target === target && item.local === local)) {
    list.push({ target, local })
    byName.set(exported, list)
  }
}

/** 边的别名映射（原名 → 本地导出名；无效条目跳过）。 */
function aliasMapOf(edgeAliases) {
  const aliasByLocal = new Map()
  for (const alias of Array.isArray(edgeAliases) ? edgeAliases : []) {
    if (!alias || typeof alias.from !== 'string' || typeof alias.to !== 'string') continue
    if (!alias.from || !alias.to) continue
    aliasByLocal.set(alias.from, alias.to)
  }
  return aliasByLocal
}

/**
 * 边扫描：Dart `part` 与星号再导出入 stars，具名/别名再导出入 named/aliases。
 * Python 包具名导入（非显式 export-from/reexport）也按 barrel 再导出处理。
 * @param {Array<{from:string, to:string, kind?:string, symbols?:string[],
 *   aliases?:Array<{from:string, to:string}>}>} edges - 索引边。
 * @param {{stars:Map<string, string[]>, named:Map<string, Map<string, Set<string>>>,
 *   aliases:Map<string, Map<string, Array<{target:string, local:string}>>>,
 *   pythonFiles:Set<string>}} maps - 再导出表（写入侧）。
 * @returns {void}
 */
/**
 * 取一条边的再导出符号名（显式再导出或 Python barrel 才有效）。
 * @param {ReexportEdge} edge - 索引边（已排除 part 边）。
 * @param {Set<string>} pythonFiles - Python 文件集合。
 * @returns {string[]|null} 具名/星号符号名；非再导出或无符号为 null。
 */
function reexportEdgeNames(edge, pythonFiles) {
  // 显式再导出：JS `export-from` 与 Rust `pub use`（kind reexport）
  const explicitReexport = edge.kind === 'export-from' || edge.kind === 'reexport'
  const pythonBarrel = !explicitReexport && pythonFiles.has(edge.from)
  if (!explicitReexport && !pythonBarrel) return null
  const names = (Array.isArray(edge.symbols) ? edge.symbols : [])
    .filter(name => typeof name === 'string' && name.length > 0)
  return names.length === 0 ? null : names
}

/**
 * 登记一条再导出边的星号或具名目标（含别名映射）。
 * @param {ReexportEdge} edge - 索引边。
 * @param {string[]} names - 再导出符号名（含 `*` 时整边按星号处理）。
 * @param {{stars:Map<string, string[]>, named:Map<string, Map<string, Set<string>>>,
 *   aliases:Map<string, Map<string, Array<{target:string, local:string}>>>}} maps - 再导出表（写入侧）。
 * @returns {void}
 */
function registerReexportNames(edge, names, { stars, named, aliases }) {
  if (names.includes('*')) {
    addStarTarget(stars, edge.from, edge.to)
    return
  }
  const aliasByLocal = aliasMapOf(edge.aliases)
  for (const name of names) {
    if (name === '*') continue
    const exported = aliasByLocal.get(name)
    if (exported && exported !== name) {
      addReexportAlias(aliases, edge.from, exported, edge.to, name)
      continue
    }
    addNamedTarget(named, edge.from, name, edge.to)
  }
}

/**
 * 扫描全部边登记再导出关系（part 边、显式再导出边、Python barrel）。
 * @param {ReexportEdge[]} edges - 索引边。
 * @param {{stars:Map<string, string[]>, named:Map<string, Map<string, Set<string>>>,
 *   aliases:Map<string, Map<string, Array<{target:string, local:string}>>>, pythonFiles:Set<string>}} ctx
 *   - 再导出表与 Python 文件集合（表为写入侧）。
 * @returns {void}
 */
function collectReexportEdges(edges, { stars, named, aliases, pythonFiles }) {
  for (const edge of edges) {
    if (!edge || typeof edge.from !== 'string' || typeof edge.to !== 'string') continue
    if (edge.from === edge.to) continue
    // Dart `part 'x.dart'`：主库文件持有 part 文件的全部声明，等价星号
    // 再导出（part 边不声称符号引用，因此不看 symbols）。
    if (edge.kind === 'part') {
      addStarTarget(stars, edge.from, edge.to)
      continue
    }
    const names = reexportEdgeNames(edge, pythonFiles)
    if (names === null) continue
    registerReexportNames(edge, names, { stars, named, aliases })
  }
}

export function buildReexportMaps(edges = [], files = []) {
  /** @type {Map<string, string[]>} */
  const stars = new Map()
  /** @type {Map<string, Map<string, Set<string>>>} */
  const named = new Map()
  /** @type {Map<string, Map<string, Array<{target:string, local:string}>>>} */
  const aliases = new Map()
  const { defaults, pythonFiles } = reexportDefinitions(files)
  collectReexportEdges(edges, { stars, named, aliases, pythonFiles })
  return {
    stars,
    named,
    aliases,
    defaults,
    starDefinitions: starExportedNamesByFile(files),
  }
}

/**
 * 沿再导出链解析符号来源：barrel 自身定义该符号时不返回（本地导出遮蔽
 * 星号再导出，调用方不应把引用记到下游）；具名/别名再导出优先于星号；
 * 多个来源视为歧义，返回空。
 * @param {string} barrel - 起始 barrel 文件。
 * @param {string} name - barrel 导出的符号名。
 * @param {{stars:Map<string, string[]>, named:Map<string, Map<string, Set<string>>>,
 *   aliases:Map<string, Map<string, Array<{target:string, local:string}>>>,
 *   defaults:Map<string, string>, starDefinitions?:Map<string, Set<string>>}} maps
 *   再导出映射。
 * @param {Map<string, Set<string>>} definitions - 文件 → 导出符号。
 * @returns {Array<{path:string, name:string}>} 唯一定义位置（0 或 1 项）。
 */
export function resolveReexportOrigins(barrel, name, maps, definitions) {
  /** @type {Array<{path:string, name:string, depth:number, star:boolean}>} */
  const queue = [{ path: barrel, name, depth: 0, star: false }]
  const visited = new Set([`${barrel}\u0000${name}\u00000`])
  /** @type {Map<string, {path:string, name:string}>} */
  const origins = new Map()
  /**
   * 入队一个待解析位置。
   * @param {string} path - 文件。
   * @param {string} nextName - 该文件中的符号名。
   * @param {number} depth - 当前跳数。
   * @param {boolean} star - 是否经星号导入到达（Python 用 __all__ 收窄）。
   * @returns {void}
   */
  const push = (path, nextName, depth, star) => {
    const key = `${path}\u0000${nextName}\u0000${star ? 1 : 0}`
    if (visited.has(key)) return
    visited.add(key)
    queue.push({ path, name: nextName, depth, star })
  }
  for (let head = 0; head < queue.length; head++) {
    const current = queue[head]
    // `default` 不是符号名：映射到该文件具名默认导出（本地默认导出优先）
    if (current.name === 'default') {
      const localDefault = maps.defaults.get(current.path)
      if (localDefault) {
        origins.set(`${current.path}\u0000${localDefault}`, { path: current.path, name: localDefault })
        continue
      }
    }
    // 经星号到达时按 Python __all__/下划线规则收窄；其它情况用普通导出集
    const starNames = current.star ? maps.starDefinitions?.get(current.path) : null
    const visible = starNames
      ? starNames.has(current.name)
      : definitions.get(current.path)?.has(current.name)
    if (visible) {
      origins.set(`${current.path}\u0000${current.name}`, { path: current.path, name: current.name })
      continue
    }
    if (current.depth >= MAX_BARREL_DEPTH) continue
    for (const target of maps.named.get(current.path)?.get(current.name) ?? []) {
      push(target, current.name, current.depth + 1, false)
    }
    for (const alias of maps.aliases.get(current.path)?.get(current.name) ?? []) {
      push(alias.target, alias.local, current.depth + 1, false)
    }
    // ES 的 `export *` 不转发 default（Python 星号导入也无 default 概念）
    if (current.name !== 'default') {
      for (const target of maps.stars.get(current.path) ?? []) {
        push(target, current.name, current.depth + 1, true)
      }
    }
  }
  return origins.size === 1 ? [...origins.values()] : []
}

/**
 * 收集 barrel 可再导出的全部下游文件（星号/具名/别名），供通配引用使用。
 * @param {string} barrel - 起始 barrel 文件。
 * @param {{stars:Map<string, string[]>, named:Map<string, Map<string, Set<string>>>,
 *   aliases:Map<string, Map<string, Array<{target:string, local:string}>>>}} maps
 *   再导出映射。
 * @returns {string[]} 下游文件（不含自身，去重升序）。
 */
export function reexportTargets(barrel, maps) {
  const out = new Set()
  /** @type {Array<{path:string, depth:number}>} */
  const queue = [{ path: barrel, depth: 0 }]
  const visited = new Set([barrel])
  for (let head = 0; head < queue.length; head++) {
    const current = queue[head]
    if (current.depth >= MAX_BARREL_DEPTH) continue
    const targets = [
      ...(maps.stars.get(current.path) ?? []),
      ...[...(maps.named.get(current.path)?.values() ?? [])].flatMap(set => [...set]),
      ...[...(maps.aliases.get(current.path)?.values() ?? [])].flatMap(list => list.map(item => item.target)),
    ]
    for (const target of targets) {
      if (visited.has(target)) continue
      visited.add(target)
      out.add(target)
      queue.push({ path: target, depth: current.depth + 1 })
    }
  }
  return [...out].sort()
}

/**
 * 列出参与再导出的 barrel 文件。
 * @param {{stars:Map<string, string[]>, named:Map<string, Map<string, Set<string>>>,
 *   aliases:Map<string, Map<string, Array<{target:string, local:string}>>>}} maps
 *   再导出映射。
 * @returns {string[]} barrel 路径（升序）。
 */
export function barrelFiles(maps) {
  return [...new Set([...maps.stars.keys(), ...maps.named.keys(), ...maps.aliases.keys()])].sort()
}

/**
 * Dart 同库文件分组：主库文件与它的 `part` 文件属于同一库，组内文件可以
 * 互相使用对方声明的符号（不需要 import）。从 `kind: 'part'` 边构建无向
 * 连通分量；只返回有同伴的文件。
 * @param {ReexportEdge[]} [edges] - 索引边。
 * @returns {Map<string, string[]>} 文件 → 同库其他文件（排序、去重）。
 */
/**
 * 构造并查集（路径压缩）。
 * @returns {{parent:Map<string, string>, find:(start:string) => string}} 父表与查找函数。
 */
function makeUnionFind() {
  /** @type {Map<string, string>} */
  const parent = new Map()
  /**
   * 查找并压缩并查集路径。
   * @param {string} start - 起始节点。
   * @returns {string} 根节点。
   */
  const find = (start) => {
    let root = start
    while (parent.get(root) !== root) root = parent.get(root)
    let node = start
    while (parent.get(node) !== root) {
      const next = parent.get(node)
      parent.set(node, root)
      node = next
    }
    return root
  }
  return { parent, find }
}

/**
 * 按 Dart `part` 边执行并查集合并（part 文件组归入同一库）。
 * @param {ReexportEdge[]} edges - 索引边。
 * @param {{parent:Map<string, string>, find:(start:string) => string}} uf - 并查集。
 * @returns {void}
 */
function unionPartEdges(edges, uf) {
  for (const edge of edges) {
    if (!edge || edge.kind !== 'part') continue
    if (typeof edge.from !== 'string' || typeof edge.to !== 'string') continue
    if (edge.from === edge.to) continue
    if (!uf.parent.has(edge.from)) uf.parent.set(edge.from, edge.from)
    if (!uf.parent.has(edge.to)) uf.parent.set(edge.to, edge.to)
    const fromRoot = uf.find(edge.from)
    const toRoot = uf.find(edge.to)
    if (fromRoot !== toRoot) uf.parent.set(toRoot, fromRoot)
  }
}

/**
 * 把并查集划分为同根成员组。
 * @param {{parent:Map<string, string>, find:(start:string) => string}} uf - 并查集。
 * @returns {Map<string, Set<string>>} 根 → 成员集合。
 */
function unionGroups(uf) {
  /** @type {Map<string, Set<string>>} */
  const groups = new Map()
  for (const node of uf.parent.keys()) {
    const root = uf.find(node)
    let members = groups.get(root)
    if (!members) {
      members = new Set()
      groups.set(root, members)
    }
    members.add(node)
  }
  return groups
}

/**
 * 同根且成员 ≥ 2 的组转为"每个节点的兄弟文件清单"映射。
 * @param {Map<string, Set<string>>} groups - 根 → 成员集合。
 * @returns {Map<string, string[]>} 节点 → 排序后的兄弟文件列表。
 */
function siblingMaps(groups) {
  /** @type {Map<string, string[]>} */
  const siblings = new Map()
  for (const members of groups.values()) {
    if (members.size < 2) continue
    const sorted = [...members].sort()
    for (const node of sorted) siblings.set(node, sorted.filter(other => other !== node))
  }
  return siblings
}

/**
 * Dart `part` 文件的同库兄弟：同一 part 组的文件互为兄弟（主库与
 * part 文件共享全部声明）。同一文件多处 part 关系只计一次，并列时
 * 按路径排序保证输出稳定。
 * @param {ReexportEdge[]} [edges] - 索引边。
 * @returns {Map<string, string[]>} 文件 → 同组其他文件（排序后）。
 */
export function dartLibrarySiblings(edges = []) {
  const uf = makeUnionFind()
  unionPartEdges(edges, uf)
  return siblingMaps(unionGroups(uf))
}

/**
 * 找出经由 barrel 再导出 `targetPath#name` 的导入边。默认跳过再导出边
 * 本身（它只说明符号继续下传，不构成使用证据）；影响面分析可开启
 * `includeReexports` 把中间 barrel 也视为直接受影响文件。
 * @param {ReexportEdge[]} edges - 索引边。
 * @param {Array<{path?:string, symbols?:Array<{name?:string, exported?:boolean}>}>} files - 索引文件。
 * @param {string} targetPath - 符号定义文件。
 * @param {string} name - 符号名。
 * @param {{includeReexports?:boolean}} [options] - 是否包含再导出边。
 * @returns {Array<{path:string, line?:number, names?:string[]}>} 导入方位置
 *   （别名导入时带导入方实际使用的名字；按路径、行号排序）。
 */
/**
 * 取一个 barrel 在本查询中的候选导出名（定义名本身 + 该 barrel 的
 * 具名/别名列出键）。
 * @param {{named:Map<string, Map<string, unknown>>, aliases:Map<string, Map<string, unknown>>}} maps
 *   再导出表。
 * @param {string} barrel - barrel 文件。
 * @param {string} name - 符号定义名。
 * @returns {Set<string>} 候选导出名。
 */
function barrelCandidates(maps, barrel, name) {
  const candidates = new Set([name])
  for (const exported of maps.named.get(barrel)?.keys() ?? []) candidates.add(exported)
  for (const exported of maps.aliases.get(barrel)?.keys() ?? []) candidates.add(exported)
  return candidates
}

/**
 * 判定一条导入边是否引用了目标导出名，并把使用的本地名记入 site.names
 * （通配导入方按定义名扫描；别名导入方优先用它实际绑定的本地名）。
 * @param {ReexportEdge} edge - 导入边。
 * @param {string} exported - 使用的导出名。
 * @param {string} name - 符号定义名。
 * @param {{names:Set<string>}} site - 导入位置（写入侧）。
 * @returns {boolean} 该边引用了 exported 或通配为 true。
 */
function importSiteNames(edge, exported, name, site) {
  const names = Array.isArray(edge.symbols) ? edge.symbols : []
  if (!names.includes(exported) && !names.includes('*')) return false
  if (!names.includes('*')) {
    const localAliases = (Array.isArray(edge.aliases) ? edge.aliases : [])
      .filter(alias => alias && alias.from === exported && typeof alias.to === 'string')
      .map(alias => alias.to)
    if (localAliases.length > 0) {
      for (const local of localAliases) site.names.add(local)
    } else if (exported !== name) {
      site.names.add(exported)
    }
  }
  return true
}

/**
 * 收集一个 barrel 的一处导出对应的导入边位置（默认跳过再导出边本身；
 * 影响面分析可开启 includeReexports 把中间 barrel 也视为直接受影响）。
 * @param {ReexportEdge[]} edges - 索引边。
 * @param {string} barrel - barrel 文件。
 * @param {string} exported - 命中的导出名。
 * @param {string} name - 符号定义名。
 * @param {string} targetPath - 符号定义文件。
 * @param {{includeReexports?:boolean}} options - 是否包含再导出边。
 * @param {Map<string, {path:string, line?:number, names:Set<string>}>} sites
 *   导入位置表（写入侧，`from\u0000line` 键去重）。
 * @returns {void}
 */
function collectImportSites(edges, barrel, exported, name, targetPath, options, sites) {
  for (const edge of edges) {
    if (!edge || edge.to !== barrel || edge.from === targetPath) continue
    if (!options.includeReexports && (edge.kind === 'export-from' || edge.kind === 'reexport')) continue
    const line = Number.isInteger(edge.line) && edge.line > 0 ? edge.line : undefined
    const key = `${edge.from}\u0000${line ?? 0}`
    const site = sites.get(key) ?? { path: edge.from, ...(line ? { line } : {}), names: new Set() }
    if (importSiteNames(edge, exported, name, site)) sites.set(key, site)
  }
}

/**
 * 导入位置表转排序明细（按路径、行号）。
 * @param {Map<string, {path:string, line?:number, names:Set<string>}>} sites
 *   导入位置表。
 * @returns {Array<{path:string, line?:number, names?:string[]}>} 排序明细。
 */
function sortedImportSites(sites) {
  return [...sites.values()]
    .map(site => ({
      path: site.path,
      ...(site.line ? { line: site.line } : {}),
      ...(site.names.size > 0 ? { names: [...site.names].sort() } : {}),
    }))
    .sort((a, b) => a.path.localeCompare(b.path) || (a.line ?? 0) - (b.line ?? 0))
}

/**
 * 找出经由 barrel 再导出 `targetPath#name` 的导入边。默认跳过再导出边
 * 本身（它只说明符号继续下传，不构成使用证据）；影响面分析可开启
 * `includeReexports` 把中间 barrel 也视为直接受影响文件。
 * @param {ReexportEdge[]} edges - 索引边。
 * @param {Array<{path?:string, symbols?:Array<{name?:string, exported?:boolean}>}>} files - 索引文件。
 * @param {string} targetPath - 符号定义文件。
 * @param {string} name - 符号名。
 * @param {{includeReexports?:boolean}} [options] - 是否包含再导出边。
 * @returns {Array<{path:string, line?:number, names?:string[]}>} 导入方位置
 *   （别名导入时带导入方实际使用的名字；按路径、行号排序）。
 */
export function reexportImportSites(edges, files, targetPath, name, options = {}) {
  const maps = buildReexportMaps(edges, files)
  const definitions = exportedNamesByFile(files)
  /** @type {Map<string, {path:string, line?:number, names:Set<string>}>} */
  const sites = new Map()
  for (const barrel of barrelFiles(maps)) {
    if (barrel === targetPath) continue
    for (const exported of barrelCandidates(maps, barrel, name)) {
      const origins = resolveReexportOrigins(barrel, exported, maps, definitions)
      if (origins.length !== 1) continue
      const origin = origins[0]
      if (origin.path !== targetPath || origin.name !== name) continue
      collectImportSites(edges, barrel, exported, name, targetPath, options, sites)
    }
  }
  return sortedImportSites(sites)
}
