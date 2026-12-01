// @ts-check
/**
 * 导入来源证明（零依赖、纯函数）：把"调用名来自索引之外"这件事变成证据，
 * 而不是继续算作未解析的召回缺口。
 *
 * 判定链只有一条，且全部可在索引内复核：
 * 1. 该导入是**非相对**导入（相对导入指仓库内文件，失败只能是索引缺口）；
 * 2. 该导入行**没有**产生文件级依赖边（即索引自己的解析器认为它不指向
 *    任何被索引文件）；
 * 3. specifier 的顶层模块名**不是**仓库里的任何顶层包/目录名。
 *
 * 三条同时成立时，"这个名字来自索引之外"是索引自己已经算过的结论，
 * 而不是新增的猜测：`from unittest.mock import patch` 里的 `patch` 不可能
 * 是本仓库符号。任一条不成立（相对导入、解析出了边、顶层名是仓库里的包）
 * 时保持沉默，继续计入 unresolved —— 索引内部布局（如 `src/` 包布局、
 * JS 路径别名）不会被误判成外部。
 *
 * 覆盖范围：
 * - 裸调用（`patch(...)`）：导入的本地名（含 `as` 别名）即外部名。
 * - receiver 调用（`re.findall(...)`）：被导入的模块对象/类名作为 receiver
 *   时，其成员调用不可能是仓库符号。
 * - 继承外部基类的方法调用（`self.assertIn(...)`）：由 `externalBase` 提供，
 *   调用方模块负责沿本地继承链回溯。
 */

/**
 * 外部导入绑定的本地名与可用模块名。
 * @typedef {object} ExternalImportInfo
 * @property {Set<string>} names - 外部导入绑定的本地名（模块名、类名、函数名）。
 * @property {Set<string>} modules - 外部导入的完整 specifier 及其顶层段。
 * @property {Set<string>} boundModules - `import x` 明确绑定为模块对象的本地名；
 *   只有它才能作为 receiver 直接证明成员调用来自索引之外（`from x import y`
 *   并不绑定 `x`，其模块名只能用于基类等间接判断）。
 */

/**
 * 仓库里出现过的顶层模块名（含 `src/`、`lib/` 布局下的第二层）。
 *
 * 这是"这个名字在仓库里存在"的粗粒度证据：只要顶层目录/模块名命中，
 * 就不把该导入当外部，宁可留在 unresolved，也不误标仓库自己的包。
 * @param {Array<{path?:string}>} files - 索引文件。
 * @returns {Set<string>} 顶层模块名集合。
 */
export function repoTopModuleNames(files) {
  const names = new Set()
  for (const file of Array.isArray(files) ? files : []) {
    if (typeof file?.path !== 'string' || !file.path) continue
    const segments = file.path.split('/')
    const strip = (/** @type {string} */ value) => value.replace(/\.(py|pyi)$/, '')
    if (segments[0]) names.add(strip(segments[0]))
    if ((segments[0] === 'src' || segments[0] === 'lib') && segments[1]) {
      names.add(strip(segments[1]))
    }
  }
  return names
}

/**
 * 构造每个文件的"外部导入绑定"表。
 *
 * Python 走完整三重复核（非相对 + 无依赖边 + 顶层名不在仓库）；JS/TS
 * 额外只接受 `node:` 协议前缀的 specifier——Node 内置模块按规范不可能
 * 解析到仓库文件，零歧义；npm bare specifier 的 node_modules/路径别名
 * 语义误判成本更高，不越界。
 * @param {Array<{path?:string, lang?:string, imports?:Array<{specifier?:string,
 *   line?:number, kind?:string, relative?:boolean, imported?:string[],
 *   aliases?:Array<{from?:string, to?:string}>, namespace?:string}>}>} files - 索引文件。
 * @param {Array<{from?:string, line?:number}>} [edges] - 文件级依赖边（导入行也有 line）。
 * @returns {Map<string, ExternalImportInfo>} 文件 → 外部导入绑定。
 */
/** 已解析依赖边的行索引（from + 行号），用于排除指向仓库内的导入。 */
function externalImportEdgeLines(edges) {
  /** @type {Set<string>} */
  const edgeLines = new Set()
  for (const edge of Array.isArray(edges) ? edges : []) {
    if (typeof edge?.from !== 'string') continue
    edgeLines.add(`${edge.from}\u0000${Number.isInteger(edge.line) ? edge.line : 0}`)
  }
  return edgeLines
}

/**
 * 判定一条导入是外部导入并提取 specifier：相对导入与星号跳过；JS/TS
 * 只认 node: 内置模块协议（其余 bare specifier 不越界）；已解析出依赖边
 * （指向仓库内文件）的行不算外部；顶层名命中仓库模块的跳过。
 * @param {{relative?:boolean, specifier?:string, line?:number}} imp - 导入记录。
 * @param {{isJs:boolean, topNames:Set<string>, edgeLines:Set<string>, filePath:string}} ctx - 判定上下文。
 * @returns {string|null} 外部 specifier；非外部返回 null。
 */
function externalImportSpecifier(imp, { isJs, topNames, edgeLines, filePath }) {
  if (imp?.relative) return null
  const specifier = typeof imp?.specifier === 'string' ? imp.specifier.trim() : ''
  if (!specifier || specifier.startsWith('.') || specifier.startsWith('*')) return null
  // JS/TS 只认 node: 内置模块协议；其余 bare specifier 不越界
  if (isJs && !specifier.startsWith('node:')) return null
  // 索引自己解析出了依赖边 → 指向仓库内文件，不能算外部
  if (edgeLines.has(`${filePath}\u0000${Number.isInteger(imp.line) ? imp.line : 0}`)) return null
  const top = specifier.split('.')[0]
  if (!top || topNames.has(top)) return null
  return specifier
}

/** 导入的具名符号与别名收集为外部名（`*` 不绑定具体名）。 */
function addExternalImportNames(info, importedNames, aliases) {
  for (const name of importedNames) {
    if (typeof name === 'string' && name && name !== '*') info.names.add(name)
  }
  for (const alias of aliases) {
    if (alias && typeof alias.to === 'string' && alias.to) info.names.add(alias.to)
  }
}

/**
 * `import x` / `import x as y` / `import * as ns` 把模块对象绑定到本地名，
 * 其成员调用可由本表直接证明来自索引之外（`from x import y` 不绑定模块名，
 * 不走这条）。
 * @param {ExternalImportInfo} info - 绑定表（写入侧）。
 * @param {{kind?:string, namespace?:string}} imp - 导入记录。
 * @param {string} specifier - 外部 specifier。
 * @param {string} top - specifier 顶层段。
 * @param {Array} importedNames - 具名导入列表。
 * @param {Array} aliases - 别名列表。
 * @returns {void}
 */
function addExternalBoundModules(info, imp, specifier, top, importedNames, aliases) {
  if (imp.kind === 'import' && importedNames.length === 0) {
    // 无别名时绑定名同模块名，有别名时取别名
    if (aliases.length === 0 && specifier === top) info.boundModules.add(specifier)
    else if (aliases.length === 1 && typeof aliases[0].to === 'string' && aliases[0].to) info.boundModules.add(aliases[0].to)
  }
  // `import * as ns`：ns 同样绑定整个模块对象（如 `import * as path
  // from 'node:path'` 后的 path.join），记入 boundModules
  if (imp.kind === 'import' && typeof imp.namespace === 'string' && imp.namespace) {
    info.boundModules.add(imp.namespace)
  }
}

export function buildExternalImports(files, edges = []) {
  const list = Array.isArray(files) ? files : []
  const topNames = repoTopModuleNames(list)
  const edgeLines = externalImportEdgeLines(edges)
  /** @type {Map<string, ExternalImportInfo>} */
  const out = new Map()
  for (const file of list) {
    const isJs = file?.lang === 'javascript' || file?.lang === 'typescript'
    if ((file?.lang !== 'python' && !isJs) || typeof file.path !== 'string') continue
    /** @type {ExternalImportInfo} */
    const info = { names: new Set(), modules: new Set(), boundModules: new Set() }
    for (const imp of Array.isArray(file.imports) ? file.imports : []) {
      const specifier = externalImportSpecifier(imp, { isJs, topNames, edgeLines, filePath: file.path })
      if (!specifier) continue
      const top = specifier.split('.')[0]
      info.modules.add(specifier)
      info.modules.add(top)
      const importedNames = Array.isArray(imp.imported) ? imp.imported : []
      const aliases = Array.isArray(imp.aliases) ? imp.aliases : []
      addExternalImportNames(info, importedNames, aliases)
      addExternalBoundModules(info, imp, specifier, top, importedNames, aliases)
    }
    if (info.names.size > 0 || info.modules.size > 0) out.set(file.path, info)
  }
  return out
}

/**
 * 判断一个基类是否是索引外的类型。
 *
 * 带点基类（`unittest.TestCase`）按导入的模块名判定；裸基类（`TestCase`）
 * 按该文件的导入绑定名判定。两者都要求相应导入本身已被 `buildExternalImports`
 * 判为外部，因此本地同名类不会因为名字常见被误判。
 * @param {string} base - 基类名（已归一为最后一段）。
 * @param {ExternalImportInfo|undefined} info - 该文件的外部导入绑定。
 * @param {string} [module] - 基类的模块前缀（如 `unittest`）。
 * @returns {boolean} 是否为外部基类。
 */
export function externalBase(base, info, module = '') {
  if (!info || typeof base !== 'string' || !base) return false
  if (typeof module === 'string' && module) {
    if (info.modules.has(module)) return true
    return info.modules.has(module.split('.')[0])
  }
  return info.names.has(base)
}

/**
 * 沿本地继承链判断某个类（含间接）是否继承自外部基类。
 *
 * 只沿**同文件**的类声明回溯：跨文件的本地基类由各自文件的导入绑定单独判定，
 * 不在本函数里猜测。回溯深度上限 8，避免异常继承链。
 * @param {Map<string, Array<{base:string, module?:string}>>} basesByClass - 本文件的
 *   `类名 → 基类列表`。
 * @param {string} className - 起始类名。
 * @param {ExternalImportInfo|undefined} info - 该文件的外部导入绑定。
 * @returns {boolean} 是否继承自索引外基类。
 */
export function inheritsExternalBase(basesByClass, className, info) {
  if (!info || typeof className !== 'string' || !className) return false
  /** @type {Set<string>} */
  const seen = new Set()
  /** @type {string[]} */
  const queue = [className]
  while (queue.length > 0 && seen.size <= 8) {
    const current = queue.shift()
    if (current === undefined || seen.has(current)) continue
    seen.add(current)
    for (const row of basesByClass.get(current) ?? []) {
      if (externalBase(row.base, info, row.module)) return true
      if (basesByClass.has(row.base)) queue.push(row.base)
    }
  }
  return false
}

/**
 * 把索引里的继承声明整理成 `文件 → 类名 → 基类列表`。
 * @param {Array<{path?:string, classInheritance?:Array<{name?:string,
 *   base?:string, module?:string}>}>} files - 索引文件。
 * @returns {Map<string, Map<string, Array<{base:string, module?:string}>>>} 继承表。
 */
export function inheritanceByFile(files) {
  /** @type {Map<string, Map<string, Array<{base:string, module?:string}>>>} */
  const out = new Map()
  for (const file of Array.isArray(files) ? files : []) {
    if (typeof file?.path !== 'string' || !Array.isArray(file.classInheritance)) continue
    /** @type {Map<string, Array<{base:string, module?:string}>>} */
    const byClass = new Map()
    for (const row of file.classInheritance) {
      if (typeof row?.name !== 'string' || typeof row?.base !== 'string' || !row.name || !row.base) continue
      const list = byClass.get(row.name) ?? []
      list.push(typeof row.module === 'string' && row.module ? { base: row.base, module: row.module } : { base: row.base })
      byClass.set(row.name, list)
    }
    if (byClass.size > 0) out.set(file.path, byClass)
  }
  return out
}
