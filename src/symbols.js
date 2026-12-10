/**
 * 零依赖符号提取器（ADR-0001）。
 *
 * 设计目标：为 JS/TS/Python/Go/Rust/Java 提取"符号表"级信息（名称、
 * 种类、行范围、是否导出），供 index.json 建立符号级检索与交叉引用。
 * 不做完整 AST：采用"行级关键字匹配 + 括号/缩进块匹配"的轻量解析，
 * 覆盖语言主流定义形态；无法 parse 的边缘语法安静跳过，绝不产出错误符号。
 * 多行签名、宏展开等边缘形态按已知限制跳过（见 docs/compatibility.md）。
 *
 * 纯函数：输入代码字符串与语言，输出符号数组，无任何副作用，便于
 * 直接做单元测试。
 */

import { astroBlockText, scriptBlockText } from './sfc.js'

/**
 * 单个提取出的符号。
 * @typedef {Object} SymbolInfo
 * @property {string} name - 符号名称。
 * @property {'function'|'class'|'method'|'variable'|'interface'|'type'} kind - 符号种类。
 * @property {number} line - 定义起始行（1-based）。
 * @property {number} endLine - 定义块结束行（1-based，保守取下一个同级定义前一行的最小值）。
 * @property {boolean} exported - 是否被 export（用于检索优先级与生成摘要）。
 * @property {string} [parent] - 所属类名（仅 method）。
 * @property {boolean} [default] - 是否为 `export default` 声明的符号
 *   （用于默认导出的再导出解析；匿名默认导出无法具名，不登记）。
 * @property {boolean} [starExported] - Python 星号导入是否可见（false 表示
 *   被 `__all__` 排除或以下划线开头；缺省视为可见）。
 * @property {boolean} [globalName] - GDScript `class_name` 注册的全局类名
 *   （供 `extends Base` 的跨文件解析；内部类不带该字段）。
 */

/** Dart 顶层/成员声明关键字（禁止被误识别为函数名）。 */
const DART_KEYWORDS = new Set([
  'if', 'for', 'while', 'switch', 'catch', 'return', 'new', 'assert', 'throw',
  'await', 'yield', 'super', 'this', 'import', 'export', 'library', 'part',
  'class', 'mixin', 'enum', 'extension', 'typedef', 'const', 'final', 'var',
  'late', 'static', 'external', 'factory', 'operator', 'get', 'set',
])

/**
 * 块注释跳过：从位置 i 找块注释的闭合序列。
 * @param {string} line - 源码行。
 * @param {number} i - 起始下标。
 * @returns {number} 块注释闭合后的位置；未闭合返回 -1。
 */
function stripBlockComment(line, i) {
  const end = line.indexOf('*/', i)
  return end < 0 ? -1 : end + 2
}

/**
 * 模板字符串扫描：跳过转义，行内未闭合则延续到行尾。
 * @param {string} line - 源码行。
 * @param {number} i - 起始下标（模板体内）。
 * @returns {{i:number, closed:boolean}} 结束位置与是否在本行闭合。
 */
function stripTemplateLiteral(line, i) {
  let escape = false
  while (i < line.length) {
    const ch = line[i]
    if (escape) escape = false
    else if (ch === '\\') escape = true
    else if (ch === '`') return { i: i + 1, closed: true }
    i++
  }
  return { i, closed: false }
}

/**
 * 引号字符串扫描：跳过转义，行内未闭合则吃到行尾（跨行的引号不续接）。
 * @param {string} line - 源码行。
 * @param {number} i - 起始下标（开引号位置）。
 * @param {string} quote - 引号字符。
 * @returns {number} 结束位置（闭引号后或行尾）。
 */
function stripQuoted(line, i, quote) {
  let escape = false
  i++
  while (i < line.length) {
    const ch = line[i]
    if (escape) escape = false
    else if (ch === '\\') escape = true
    else if (ch === quote) return i + 1
    i++
  }
  return i
}

/**
 * 正则字面量跳过：前一非空白字符是单词字符或 `)`/`]` 时为除法（返回 -1）；
 * 否则按正则体扫描（字符类与转义感知），并吞掉尾部标志。
 * @param {string} line - 源码行。
 * @param {number} i - `/` 的下标。
 * @param {string} out - 已累积的代码文本（用于前看判定）。
 * @returns {number} 跳过后位置；除法返回 -1。
 */
function skipRegexLiteral(line, i, out) {
  let j = out.length
  while (j > 0 && /\s/.test(out[j - 1])) j--
  const prev = j > 0 ? out[j - 1] : ''
  const isDivision = prev === ')' || prev === ']' || /[A-Za-z0-9_$]/.test(prev)
  if (isDivision) return -1
  i++
  let charClass = false
  while (i < line.length) {
    const rc = line[i]
    if (rc === '\\') { i += 2; continue }
    if (rc === '[') charClass = true
    else if (rc === ']') charClass = false
    else if (rc === '/' && !charClass) { i++; break }
    i++
  }
  while (i < line.length && /[A-Za-z]/.test(line[i])) i++
  return i
}

/**
 * 行注释/块注释头判定与跳过。
 * @param {string} line - 源码行。
 * @param {number} i - `/` 的下标。
 * @returns {{done?:boolean, blockContinues?:boolean, i?:number}|null}
 *   `done`：行注释覆盖到行尾；`blockContinues`：块注释未闭合；
 *   `i`：块注释闭合后的位置；null：不是注释头（除法或正则）。
 */
function stripLineComment(line, i) {
  if (line[i + 1] === '/') return { done: true }
  if (line[i + 1] === '*') {
    const close = line.indexOf('*/', i + 2)
    if (close < 0) return { blockContinues: true }
    return { i: close + 2 }
  }
  return null
}

/**
 * 代码模式的转义字符跳过：`\x` 成对跳过（成对才不破坏后续解析）。
 * @param {string} line - 源码行。
 * @param {number} i - 当前后标。
 * @param {string} ch - 当前字符。
 * @returns {number} 成对跳过后的位置；非转义返回 -1。
 */
function codeCharAdvance(line, i, ch) {
  return ch === '\\' && i + 1 < line.length ? i + 2 : -1
}

/**
 * 从位置 i 起按当前模式扫描到行尾，模式切换（块注释结束回代码、
 * 模板闭合回代码、模板开启进入模板模式）时递归续接。
 * @param {string} line - 源码行。
 * @param {number} i - 起始下标。
 * @param {string} out - 已累积的代码文本。
 * @param {'code'|'block'|'template'} mode - 进入该行时的模式。
 * @returns {{text:string, blockComment:boolean, template:boolean}} 剩余
 *   代码与行末是否仍处于块注释/模板字符串中。
 */
function scanLineMode(line, i, out, mode) {
  if (mode === 'block') {
    const end = stripBlockComment(line, i)
    return end < 0 ? { text: out, blockComment: true, template: false }
      : scanLineMode(line, end, out, 'code')
  }
  if (mode === 'template') {
    const next = stripTemplateLiteral(line, i)
    return next.closed ? scanLineMode(line, next.i, out, 'code')
      : { text: out, blockComment: false, template: true }
  }
  while (i < line.length) {
    const ch = line[i]
    if (ch === '"' || ch === "'") { i = stripQuoted(line, i, ch); continue }
    if (ch === '/') {
      const comment = stripLineComment(line, i)
      if (comment?.done) return { text: out, blockComment: false, template: false }
      if (comment?.blockContinues) return { text: out, blockComment: true, template: false }
      if (comment?.i !== undefined) { i = comment.i; continue }
      const regex = skipRegexLiteral(line, i, out)
      if (regex >= 0) { i = regex; continue }
    }
    if (ch === '`') return scanLineMode(line, i + 1, out, 'template')
    const escaped = codeCharAdvance(line, i, ch)
    if (escaped >= 0) { i = escaped; continue }
    out += ch
    i++
  }
  return { text: out, blockComment: false, template: false }
}

export function stripCommentsAndStrings(line, state = {}) {
  const mode = state.blockComment ? 'block' : state.template ? 'template' : 'code'
  return scanLineMode(line, 0, '', mode)
}

/**
 * 计算一行 Dart 的花括号增量（字符串/行注释感知；多行块注释不展开）。
 * @param {string} line - 源码行。
 * @returns {number} `{` 为正、`}` 为负的净值。
 */
function dartBraceDelta(line) {
  let depth = 0
  for (const ch of stripCommentsAndStrings(line).text) {
    if (ch === '{') depth++
    else if (ch === '}') depth--
  }
  return depth
}

/**
 * 判断一行 Dart 是否是可调用的声明（函数/方法/构造器），排除字段初始化。
 * @param {string} line - 源码行。
 * @param {RegExp} re - 声明正则（第 1 个分组为名称）。
 * @returns {RegExpExecArray|null} 匹配结果。
 */
function matchDartCallable(line, re) {
  const paren = line.indexOf('(')
  if (paren < 0) return null
  const prefix = line.slice(0, paren)
  // 字段初始化 `final x = foo(` 不是声明；箭头函数/表达式体也在此排除
  if (prefix.includes('=')) return null
  const match = re.exec(line)
  if (!match) return null
  return DART_KEYWORDS.has(match[1]) ? null : match
}

/**
/**
 * Dart 类体成员扫描：构造器（`Name(` / `Name.named(`）与带返回类型的
 * 成员方法/getter。只看直接位于类型体内的一层（方法体内部不扫描：
 * memberDepth 跟踪），`memberDepth < 0` 表示已越过类体结束。
 * @param {string[]} lines - 全部代码行。
 * @param {number} startIdx - 类声明行索引（0-based）。
 * @param {number} endLine - 类块结束行（1-based）。
 * @param {string} typeName - 类名（构造器匹配与 parent 归属）。
 * @param {object[]} symbols - 符号数组（引用传递）。
 * @returns {void}
 */
function dartScanMembers(lines, startIdx, endLine, typeName, symbols) {
  // 成员必须有返回类型（构造器另行匹配），避免把枚举常量调用 red(1) 误判为方法
  const memberRe = /^(?:(?:static|external|abstract|covariant)\s+)*(?:[A-Za-z_$][\w$<>?,[\].]*\s+)+(?:get\s+|set\s+)?([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\s*\(/
  const memberGetterRe = /^(?:(?:static|external|abstract|covariant)\s+)*(?:[A-Za-z_$][\w$<>?,[\].]*\s+)+get\s+([A-Za-z_$][\w$]*)\b/
  let memberDepth = 0
  for (let j = startIdx + 1; j < Math.min(endLine, lines.length); j++) {
    const memberLine = lines[j].trim()
    if (memberDepth === 0 && memberLine && !memberLine.startsWith('//')
      && !memberLine.startsWith('*')) {
      const ctorRe = new RegExp(`^(?:const\\s+|factory\\s+)*(${typeName})(?:\\.([A-Za-z_$][\\w$]*))?\\s*\\(`)
      const ctor = matchDartCallable(memberLine, ctorRe)
      if (ctor) {
        const ctorName = ctor[2] ? `${typeName}.${ctor[2]}` : typeName
        symbols.push({
          name: ctorName,
          kind: 'method',
          line: j + 1,
          endLine: memberLine.includes('{') ? findBlockEnd(lines, j) : j + 1,
          exported: !ctorName.includes('._'),
          parent: typeName,
        })
      } else {
        const method = matchDartCallable(memberLine, memberRe)
        const getter = method ? null : memberGetterRe.exec(memberLine)
        if (method || getter) {
          const name = method ? method[1] : getter[1]
          symbols.push({
            name,
            kind: 'method',
            line: j + 1,
            endLine: memberLine.includes('{') ? findBlockEnd(lines, j) : j + 1,
            exported: !name.startsWith('_'),
            parent: typeName,
          })
        }
      }
    }
    memberDepth += dartBraceDelta(lines[j])
    if (memberDepth < 0) break
  }
}

/**
 * 按序执行正则链，取首个命中（等价 `??` 短链）。
 * @param {RegExp[]} resList - 正则列表（顺序即优先级）。
 * @param {string} line - 当前行（已 trim）。
 * @returns {RegExpExecArray|null} 首个命中或 null。
 */
function dartExecFirst(resList, line) {
  for (const re of resList) {
    const m = re.exec(line)
    if (m) return m
  }
  return null
}

/** Dart 类型声明头正则（class 系 / mixin / enum / extension 系）。 */
const DART_TYPE_RES = [
  /^(?:(?:abstract|base|final|sealed|interface|mixin|augment)\s+)*class\s+([A-Za-z_$][\w$]*)/,
  /^(?:(?:base|abstract)\s+)?mixin\s+(?!class\b)([A-Za-z_$][\w$]*)/,
  /^(?:(?:base|final|interface)\s+)?enum\s+([A-Za-z_$][\w$]*)/,
  /^extension\s+(?!type\b|on\b)([A-Za-z_$][\w$]*)/,
  /^extension\s+type\s+([A-Za-z_$][\w$]*)/,
]
/** Dart typedef 声明头正则。 */
const DART_TYPEDEF_RE = /^typedef\s+([A-Za-z_$][\w$]*)/
/** Dart 顶层函数头正则（允许省略返回类型——Dart 允许 main() {}）。 */
const DART_TOPFN_RE = /^(?:(?:external|static)\s+)*(?:[A-Za-z_$][\w$<>?,[\].]*\s+)?([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\s*\(/
/** Dart 顶层 getter 头正则。 */
const DART_TOPGETTER_RE = /^(?:external\s+)?(?:[A-Za-z_$][\w$<>?,[\].]*\s+)+get\s+([A-Za-z_$][\w$]*)\b/
/** Dart 顶层变量声明头正则（final/const/var 与显式类型两形态）。 */
const DART_VAR_RES = [
  /^(?:late\s+)?(?:final|const|var)\s+(?:[A-Za-z_$][\w$<>?,[\].]*\s+)?([A-Za-z_$][\w$]*)\s*(?:=|;)/,
  /^(?:[A-Za-z_$][\w$<>?,[\].]*\s+)+([A-Za-z_$][\w$]*)\s*(?:=|;)/,
]

/**
 * 提取 Dart 符号（class/mixin/enum/extension/typedef、顶层函数/变量、成员方法）。
 * @param {string[]} lines - 代码行。
 * @returns {SymbolInfo[]} 符号列表（按行序）。
 */
function extractDart(lines) {
  const symbols = []
  let depth = 0
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]
    const line = raw.trim()
    if (!line || line.startsWith('//') || line.startsWith('/*') || line.startsWith('*')) {
      depth += dartBraceDelta(raw)
      continue
    }
    const atTop = depth === 0
    if (atTop) {
      const typeMatch = dartExecFirst(DART_TYPE_RES, line)
      if (typeMatch) {
        const name = typeMatch[1]
        const endLine = findBlockEnd(lines, i)
        symbols.push({
          name,
          kind: 'class',
          line: i + 1,
          endLine,
          exported: !name.startsWith('_'),
        })
        dartScanMembers(lines, i, endLine, name, symbols)
        depth += dartBraceDelta(raw)
        continue
      }
      const typeDef = DART_TYPEDEF_RE.exec(line)
      if (typeDef) {
        symbols.push({
          name: typeDef[1],
          kind: 'type',
          line: i + 1,
          endLine: i + 1,
          exported: !typeDef[1].startsWith('_'),
        })
        depth += dartBraceDelta(raw)
        continue
      }
      const fn = matchDartCallable(line, DART_TOPFN_RE)
      if (fn) {
        symbols.push({
          name: fn[1],
          kind: 'function',
          line: i + 1,
          endLine: line.includes('{') ? findBlockEnd(lines, i) : i + 1,
          exported: !fn[1].startsWith('_'),
        })
        depth += dartBraceDelta(raw)
        continue
      }
      const getter = DART_TOPGETTER_RE.exec(line)
      if (getter) {
        symbols.push({
          name: getter[1],
          kind: 'function',
          line: i + 1,
          endLine: line.includes('{') ? findBlockEnd(lines, i) : i + 1,
          exported: !getter[1].startsWith('_'),
        })
        depth += dartBraceDelta(raw)
        continue
      }
      const variable = dartExecFirst(DART_VAR_RES, line)
      if (variable && !DART_KEYWORDS.has(variable[1])) {
        symbols.push({
          name: variable[1],
          kind: 'variable',
          line: i + 1,
          endLine: i + 1,
          exported: !variable[1].startsWith('_'),
        })
        depth += dartBraceDelta(raw)
        continue
      }
    }
    depth += dartBraceDelta(raw)
  }
  return symbols
}

/** JS/TS 中的保留/控制流关键字——禁止被误识别为方法名。 */
const JS_METHOD_BLACKLIST = new Set([
  'if', 'for', 'while', 'switch', 'catch', 'return', 'do', 'else', 'try',
  'throw', 'new', 'delete', 'typeof', 'instanceof', 'in', 'of', 'await',
  'yield', 'spread', 'super', 'this', 'function', 'class', 'get', 'set',
  'static', 'async', 'export', 'import', 'default', 'extends', 'implements',
])

/** JS/TS 声明修饰符（可出现在方法名之前）。 */
const JS_METHOD_PREFIXES = /^(?:(?:static|async|get|set|public|private|protected|readonly|override|abstract|declare|generator)\s+)+/

/** 代码行统一为 LF 并按行切分（块匹配的基准）。 */
function toLines(code) {
  return code.replace(/\r\n?/g, '\n').split('\n')
}

/**
 * 计算 JS/TS 花括号块的结束行：从 startLine 的 `{` 开始计数，
 * 直到括号配平。配不齐（字符串/模板字面量里的括号误差）时退化为
 * 文件尾，保证总能给出一个保守可用的 endLine。
 * @param {string[]} lines - 全部代码行。
 * @param {number} startIdx - 块起始行索引（0-based，含 `{`）。
 * @returns {number} 块结束行（1-based）。
 */
export function findBlockEnd(lines, startIdx) {
  let depth = 0
  let started = false
  let state = {}
  for (let i = startIdx; i < lines.length; i++) {
    // 跨行块注释与模板字符串状态经 state 续接
    const cleaned = stripCommentsAndStrings(lines[i], state)
    state = { blockComment: cleaned.blockComment, template: cleaned.template }
    for (const ch of cleaned.text) {
      if (ch === '{') { depth++; started = true }
      else if (ch === '}') { depth-- }
    }
    if (started && depth <= 0) return i + 1
  }
  return lines.length
}

/**
 * 从一行中提取"简单标识符"，用于 export 名称收集。
 * @param {string} line - 源码行。
 * @returns {RegExpExecArray|null} 匹配结果。
 */
function matchDeclare(line) {
  return /^(?<indent>\s*)(?<modifiers>(?:(?:export|default|declare|abstract|async|static|readonly|public|private|protected|override)\s+)*)(?<rest>.*)$/.exec(line)
}

/**
 * 匹配对象字面量的方法形态：`name(args) {`、`name(args): T {`、
 * `name: (args) =>`、`name = (args) =>`、`name: function(args) {`。
 * 前缀允许 `async`/`get`/`set`（`async run() {`、`get x() {`）。
 * 纯数据属性（`name: 'x'`、`timeout: 30`、`name: { … }`）不匹配。
 * @param {string} rest - 去除修饰符后的行内容。
 * @returns {string|null} 方法名；不是方法形态返回 null。
 */
function matchObjectMethod(rest) {
  // 形态一：name(...) { 或 name(...): T {
  // 前缀允许 async / get / set（对象字面量的存取器与异步方法；
  // class 路径的同类前缀由 JS_METHOD_PREFIXES 剥离）
  let m = /^(?:(?:get|set|async)\s+)?(?<name>[A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\s*\([^)]*\)\s*(?::[^={]*)?\{/.exec(rest)
  if (m) return m.groups.name
  // 形态二：name = (args) => / name: (args) =>（箭头属性）
  m = /^(?<name>[A-Za-z_$][\w$]*)\s*[:=]\s*(?:async\s+)?(?:\([^)]*\)|[\w$]+)\s*=>/.exec(rest)
  if (m) return m.groups.name
  // 形态三：name: function (args) {
  m = /^(?<name>[A-Za-z_$][\w$]*)\s*:\s*(?:async\s+)?function\s*\*?\s*\(/.exec(rest)
  if (m) return m.groups.name
  return null
}

/**
 * 对象字面量上下文开启检测：`const NAME = {`、`const NAME = (args) => ({`、
 * `const NAME = async (args) => ({`（工具工厂典型形态）或 `return {`
 * （含单行 `return { a() { … } }`，归属最近外层函数）。
 * @param {string} raw - 当前行原文。
 * @param {string[]} lines - 代码行（findBlockEnd 用）。
 * @param {number} i - 当前行下标（0-based）。
 * @param {{name:string, end:number}|null} lastFunc - 最近外层函数声明。
 * @returns {{name:string, end:number}|null} 新的对象上下文（未开启返回 null）。
 */
function jsOpenObjectContext(raw, lines, i, lastFunc) {
  const om = /^\s*(?:export\s+)?(?:const|let|var)\s+(?<oname>[A-Za-z_$][\w$]*)\s*(?::\s*[^=]+)?=\s*(?:async\s*)?(?:\([^)]*\)|[\w$]+)\s*=>\s*\(\s*\{\s*$/.exec(raw)
    || /^\s*(?:export\s+)?(?:const|let|var)\s+(?<oname>[A-Za-z_$][\w$]*)\s*(?::\s*[^=]+)?=\s*(?:async\s*)?\{/.exec(raw)
  if (om) return { name: om.groups.oname, end: findBlockEnd(lines, i) - 1 }
  // 单行 return 形态（`return { a() { … } }`）也开启：开启行扫描负责登记方法
  if (/^\s*return\s*\{/.test(raw) && lastFunc) {
    return { name: lastFunc.name, end: findBlockEnd(lines, i) - 1 }
  }
  return null
}

/**
 * 对象字面量内的方法：归属开启行的变量名（工具定义的 execute 入口）。
 * @param {object[]} symbols - 符号数组（引用传递）。
 * @param {string[]} lines - 代码行。
 * @param {number} i - 当前行下标（0-based）。
 * @param {string} rest - 声明后的剩余片段（matchDeclare 的 rest 组）。
 * @param {{name:string, end:number}} objCtx - 对象字面量上下文。
 * @returns {number} 命中返回新游标（不小于 i），未命中返回 -1。
 */
function pushJsObjectMethod(symbols, lines, i, rest, objCtx) {
  const methName = matchObjectMethod(rest)
  if (!methName || JS_METHOD_BLACKLIST.has(methName)) return -1
  const blockEnd = findBlockEnd(lines, i)
  symbols.push({
    name: methName,
    kind: 'method',
    line: i + 1,
    endLine: Math.min(blockEnd, objCtx.end + 1),
    exported: false,
    parent: objCtx.name,
  })
  // 跳过方法体，避免体内局部对象字面量的方法被误归属到外层名；
  // 仅块体（行内有 {）才跳——表达式体（=> x）无块时 findBlockEnd
  // 走到文件末尾，会误吞后续行
  return rest.includes('{') && blockEnd - 1 > i ? blockEnd - 1 : i
}

/**
 * function 声明（含 async/生成器）。
 * @param {object[]} symbols - 符号数组（引用传递）。
 * @param {string[]} lines - 代码行。
 * @param {number} i - 当前行下标（0-based）。
 * @param {string} rest - 声明后的剩余片段。
 * @param {boolean} exported - 是否导出。
 * @param {boolean} isDefault - 是否 default 导出。
 * @returns {{name:string, end:number}|null} 最近外层函数记录（未命中返回 null）。
 */
function pushJsFunctionDecl(symbols, lines, i, rest, exported, isDefault) {
  const fm = /^(?:async\s+)?function\s*\*?\s*(?<name>[A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\s*\(/.exec(rest)
  if (!fm) return null
  const endLine = findBlockEnd(lines, i)
  symbols.push({
    name: fm.groups.name,
    kind: 'function',
    line: i + 1,
    endLine,
    exported,
    ...(isDefault ? { default: true } : {}),
  })
  return { name: fm.groups.name, end: endLine }
}

/**
 * 匹配类方法头：先剥离方法修饰符（static/async/get/set 等），再匹配
 * 三种方法形态（`name(...) {`、`name = (args) =>`、生成器 `*name(...)`）。
 * @param {string} rest - 声明后的剩余片段。
 * @returns {string|null} 方法名；不是方法形态返回 null。
 */
function matchClassMethodHead(rest) {
  const methodRest = rest.replace(JS_METHOD_PREFIXES, '')
  // 形态一：name(...) { 或 name(...): T {
  let meth = /^(?<name>[A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\s*\([^)]*\)\s*(?::[^={]*)?\{/.exec(methodRest)
  if (!meth) {
    // 形态二：name = (args) => {  /  name = async (args) => {
    meth = /^(?<name>[A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?(?:\([^)]*\)|[\w$]+)\s*=>/.exec(methodRest)
  }
  if (!meth) {
    // 形态三：生成器 *name(...) {
    meth = /^\*(?<name>[A-Za-z_$][\w$]*)\s*\(/.exec(methodRest)
  }
  return meth ? meth.groups.name : null
}

/**
 * 类方法符号推送：块体（行内有 `{`）按括号配平封顶到类块结尾，
 * 表达式体止于本行。
 * @param {object[]} symbols - 符号数组（引用传递）。
 * @param {string[]} lines - 代码行。
 * @param {number} j - 方法所在行下标（0-based）。
 * @param {string} methodRest - 方法声明的剩余片段（判断块体用）。
 * @param {string} methName - 方法名。
 * @param {string} className - 所属类名。
 * @param {number} classEnd - 类块结束行（1-based）。
 * @returns {void}
 */
function pushJsClassMethod(symbols, lines, j, methodRest, methName, className, classEnd) {
  const hasBlock = methodRest.includes('{')
  symbols.push({
    name: methName,
    kind: 'method',
    line: j + 1,
    endLine: hasBlock ? Math.min(findBlockEnd(lines, j), classEnd) : j + 1,
    exported: false,
    parent: className,
  })
}

/**
 * 单行 class 开启行上的方法序列：`class A { a() { … } b() { … } }`。
 *
 * 多行形态由类块内逐行扫描，但开启行首个 `{` 之后若还有内容，此前
 * 完全不扫描（单行类的 findBlockEnd 在同行配平，块内循环为空）——
 * 方法漏登符号表，且定义行的 `name(` 会被调用点提取当作调用点：
 * 若 name 在别处唯一定义，解析出假的跨文件调用边。逐个提取
 * （花括号配平跳过已处理方法的方法体，上限 20 个，异常输入有界）。
 * @param {object[]} symbols - 符号数组（引用传递）。
 * @param {string[]} lines - 代码行。
 * @param {number} i - 当前行下标（0-based）。
 * @param {string} rest - 声明后的剩余片段。
 * @param {string} className - 所属类名。
 * @param {number} classEnd - 类块结束行（1-based）。
 * @returns {void}
 */
function pushJsClassMethodsOnOpener(symbols, lines, i, rest, className, classEnd) {
  const braceAt = rest.indexOf('{')
  if (braceAt < 0) return
  let tail = rest.slice(braceAt + 1).replace(/^\s+/, '')
  for (let guard = 0; guard < 20 && tail.trim(); guard += 1) {
    const methName = matchClassMethodHead(tail)
    if (!methName || JS_METHOD_BLACKLIST.has(methName)) return
    pushJsClassMethod(symbols, lines, i, tail, methName, className, classEnd)
    // 表达式体（箭头属性）没有可定位的块边界，停止同行扫描
    const open = tail.indexOf('{')
    if (open < 0) return
    let depth = 1
    let cursor = open + 1
    for (; cursor < tail.length && depth > 0; cursor += 1) {
      if (tail[cursor] === '{') depth += 1
      else if (tail[cursor] === '}') depth -= 1
    }
    // 类方法的分隔符是分号或可省略，与对象字面量的逗号不同
    tail = tail.slice(cursor).replace(/^\s*[;,]?\s*/, '')
  }
}

/**
 * class 声明及其块内方法（三种方法形态 + 修饰符剥离）。
 * @param {object[]} symbols - 符号数组（引用传递）。
 * @param {string[]} lines - 代码行。
 * @param {number} i - 当前行下标（0-based）。
 * @param {string} rest - 声明后的剩余片段。
 * @param {boolean} exported - 是否导出。
 * @param {boolean} isDefault - 是否 default 导出。
 * @returns {boolean} 命中 class 声明返回 true。
 */
function pushJsClassDecl(symbols, lines, i, rest, exported, isDefault) {
  const cm = /^(?:abstract\s+)?class\s+(?<name>[A-Za-z_$][\w$]*)/.exec(rest)
  // class 表达式：`(const|let|var )NAME = class [Inner] [{]`（具名优先，
  // 匿名用绑定名——与 JS 的 Function.prototype.name 语义一致）。
  // `class extends Base` 的匿名继承同样支持；`classify(` 等非 class
  // 标识符由 `class` 后必须接 `{` 或具名/extends 的前瞻挡住。
  const expr = /^(?:(?:const|let|var)\s+)?(?<binding>[A-Za-z_$][\w$]*)\s*=\s*class(?:\s+(?<named>(?!extends\b|implements\b)[A-Za-z_$][\w$]*))?(?:\s+extends\s+[A-Za-z_$][\w$.]*)?(?=\s*\{)/.exec(rest)
  if (!cm && !expr) return false
  const name = cm ? cm.groups.name : (expr.groups.named ?? expr.groups.binding)
  const sym = {
    name,
    kind: 'class',
    line: i + 1,
    endLine: findBlockEnd(lines, i),
    exported,
    ...(isDefault ? { default: true } : {}),
    parent: undefined,
  }
  symbols.push(sym)
  // 类方法：在该类块内扫描方法声明形态；单行类的开启行另由 opener 扫描
  const classEnd = sym.endLine
  for (let j = i + 1; j < classEnd; j++) {
    const mm = matchDeclare(lines[j])
    if (!mm) continue
    const methName = matchClassMethodHead(mm.groups.rest)
    if (methName && !JS_METHOD_BLACKLIST.has(methName)) {
      pushJsClassMethod(symbols, lines, j, mm.groups.rest, methName, sym.name, classEnd)
    }
  }
  // 单行 class：开启行 `{` 之后还有方法定义，立即登记并消除假调用点
  pushJsClassMethodsOnOpener(symbols, lines, i, rest, sym.name, classEnd)
  return true
}

/**
 * 匹配 TS interface/type 体内的方法签名：`run(): void`、`run?(): T`、
 * `run(a: string): number`。签名无方法体，后跟 `;`/`,`/`}` 或行尾。
 * 纯属性（`name: string`）、索引签名（`[key: string]: T`）、参数含
 * 括号的函数类型不匹配（保守漏登，不误报）。
 * @param {string} rest - 声明后的剩余片段。
 * @returns {string|null} 方法名；不是签名形态返回 null。
 */
function matchTsSignatureName(rest) {
  const m = /^(?:readonly\s+)?(?<name>[A-Za-z_$][\w$]*)\??\s*(?:<[^>]*>)?\s*\([^()]*\)\s*(?::[^={;(]+)?(?=\s*[;,}]|\s*$)/.exec(rest)
  return m ? m.groups.name : null
}

/**
 * TS interface/type 体内方法签名的登记：`run(): void` 这类签名无函数体，
 * 不登记时其 `run(` 会被调用点提取当作模块级调用点——名字在别处唯一定
 * 义时产生假的跨文件调用边；登记为 method 符号后定义行集合自动排除
 * 签名（与 Kotlin/Scala/PHP 的 interface 方法登记一致）。块内逐行
 * 扫描 + 开启行 `{` 之后扫描（单行形态），上限 20 个。
 * @param {object[]} symbols - 符号数组（引用传递）。
 * @param {string[]} lines - 代码行。
 * @param {number} i - 当前行下标（0-based）。
 * @param {string} rest - 声明后的剩余片段。
 * @param {string} ownerName - interface/type 名。
 * @param {number} bodyEnd - 声明体结束行（1-based）。
 * @returns {void}
 */
function pushTsSignatureMethods(symbols, lines, i, rest, ownerName, bodyEnd) {
  const push = (j, methName) => symbols.push({
    name: methName,
    kind: 'method',
    line: j + 1,
    endLine: j + 1,
    exported: false,
    parent: ownerName,
  })
  for (let j = i + 1; j < bodyEnd; j += 1) {
    const mm = matchDeclare(lines[j])
    if (!mm) continue
    const methName = matchTsSignatureName(mm.groups.rest)
    if (methName && !JS_METHOD_BLACKLIST.has(methName)) push(j, methName)
  }
  // 单行 interface/type：开启行 `{` 之后的签名序列
  const braceAt = rest.indexOf('{')
  if (braceAt < 0) return
  let tail = rest.slice(braceAt + 1).replace(/^\s+/, '')
  for (let guard = 0; guard < 20 && tail.trim(); guard += 1) {
    const m = /^(?:readonly\s+)?(?<name>[A-Za-z_$][\w$]*)\??\s*(?:<[^>]*>)?\s*\([^()]*\)\s*(?::[^={;(]+)?(?=\s*[;,}]|\s*$)/.exec(tail)
    if (!m || JS_METHOD_BLACKLIST.has(m.groups.name)) return
    push(i, m.groups.name)
    tail = tail.slice(m[0].length).replace(/^\s*[;,]\s*/, '').replace(/^\s+/, '')
  }
}

/**
 * TypeScript interface 与 type 声明。
 * @param {object[]} symbols - 符号数组（引用传递）。
 * @param {string[]} lines - 代码行。
 * @param {number} i - 当前行下标（0-based）。
 * @param {string} rest - 声明后的剩余片段。
 * @param {boolean} exported - 是否导出。
 * @param {boolean} isDefault - 是否 default 导出。
 * @returns {boolean} 命中任一声明返回 true。
 */
function pushJsTypeDecls(symbols, lines, i, rest, exported, isDefault) {
  const im = /^(?:interface\s+(?<name>[A-Za-z_$][\w$]*))/.exec(rest)
  if (im) {
    symbols.push({
      name: im.groups.name,
      kind: 'interface',
      line: i + 1,
      endLine: findBlockEnd(lines, i),
      exported,
      ...(isDefault ? { default: true } : {}),
    })
    // 方法签名登记：消除签名的假调用点（与 Kotlin/Scala/PHP 对齐）
    pushTsSignatureMethods(symbols, lines, i, rest, im.groups.name, findBlockEnd(lines, i))
    return true
  }
  const tm = /^type\s+(?<name>[A-Za-z_$][\w$]*)\s*[<=]/.exec(rest)
  if (tm) {
    symbols.push({
      name: tm.groups.name,
      kind: 'type',
      line: i + 1,
      // type 别名可能是单行联合类型，没块则取到行尾（保守取下一行）
      endLine: rest.trim().endsWith('}') ? findBlockEnd(lines, i) : i + 1,
      exported,
    })
    // 对象字面量形态（`type T = { run(): void }`）的方法签名同样登记
    if (rest.includes('{')) {
      pushTsSignatureMethods(symbols, lines, i, rest, tm.groups.name, findBlockEnd(lines, i))
    }
    return true
  }
  return false
}

/**
 * 变量声明：仅当右侧是箭头函数或 function 表达式时才视为可索引符号；
 * 普通导出常量（`export const X = 值`）记为 variable，便于检索入口点。
 * @param {object[]} symbols - 符号数组（引用传递）。
 * @param {string[]} lines - 代码行。
 * @param {number} i - 当前行下标（0-based）。
 * @param {string} rest - 声明后的剩余片段。
 * @param {boolean} exported - 是否导出。
 * @returns {{name:string, end:number}|null} 箭头/function 符号的最近外层函数记录。
 */
function pushJsVariableDecl(symbols, lines, i, rest, exported) {
  const vm = /^(?:const|let|var)\s+(?<name>[A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s+)?(?:function\s*\*?|\([^)]*\)\s*=>|[\w$]+\s*=>)/.exec(rest)
  if (vm) {
    const endLine = rest.includes('=>') && !rest.includes('function')
      ? (rest.trim().endsWith('{') ? findBlockEnd(lines, i) : i + 1)
      : findBlockEnd(lines, i)
    symbols.push({
      name: vm.groups.name,
      kind: 'function',
      line: i + 1,
      endLine,
      exported,
    })
    return { name: vm.groups.name, end: endLine }
  }
  // 普通导出常量（export const X = 值）：记为 variable，便于检索入口点
  if (exported) {
    const em = /^(?:const|let|var)\s+(?<name>[A-Za-z_$][\w$]*)\s*(?::[^=]+)?=/.exec(rest)
    if (em) {
      symbols.push({
        name: em.groups.name,
        kind: 'variable',
        line: i + 1,
        endLine: i + 1,
        exported,
      })
    }
  }
  return null
}

/**
 * JS/TS 声明的导出判定：修饰符组含 export 或行首 export 前缀。
 * @param {object} m - matchDeclare 的匹配结果（含 groups.modifiers）。
 * @param {string} raw - 当前行原文。
 * @returns {boolean} 是否导出。
 */
function jsIsExported(m, raw) {
  return /\bexport\b/.test(m.groups.modifiers) || /^export\s/.test(raw)
}

/**
 * 单行对象字面量开启行上的方法序列：`const NAME = { a() { … }, b() { … } }`。
 *
 * 多行形态从下一行起逐行匹配方法，但开启行首个 `{` 之后若还有内容，
 * 此前完全不扫描——方法漏登符号表，且定义行的 `name(` 会被调用点
 * 提取当作调用点：若 name 在别处唯一定义，解析出假的跨文件调用边。
 * 这里逐个提取（花括号配平跳过已处理方法的方法体，上限 20 个，
 * 异常输入有界）。
 * @param {object[]} symbols - 符号数组（引用传递）。
 * @param {string[]} lines - 代码行。
 * @param {number} i - 当前行下标（0-based）。
 * @param {string} raw - 当前行原文。
 * @param {{name:string, end:number}} objCtx - 对象字面量上下文。
 * @returns {void}
 */
function pushJsObjectMethodsOnOpener(symbols, lines, i, raw, objCtx) {
  const braceAt = raw.indexOf('{')
  if (braceAt < 0) return
  let tail = raw.slice(braceAt + 1).replace(/^\s+/, '')
  for (let guard = 0; guard < 20 && tail.trim(); guard += 1) {
    const methName = matchObjectMethod(tail)
    if (!methName || JS_METHOD_BLACKLIST.has(methName)) return
    pushJsObjectMethod(symbols, lines, i, tail, objCtx)
    // 表达式体（箭头属性）没有可定位的块边界，停止同行扫描
    const open = tail.indexOf('{')
    if (open < 0) return
    let depth = 1
    let cursor = open + 1
    for (; cursor < tail.length && depth > 0; cursor += 1) {
      if (tail[cursor] === '{') depth += 1
      else if (tail[cursor] === '}') depth -= 1
    }
    tail = tail.slice(cursor).replace(/^\s*,\s*/, '').replace(/^\s+/, '')
  }
}

/**
 * 提取 JS/TS 符号。
 * @param {string[]} lines - 代码行。
 * @returns {SymbolInfo[]} 符号列表（按行序）。
 */
function extractJsLike(lines) {
  const symbols = []
  /** 对象字面量上下文：`const NAME = {`、`const NAME = (args) => ({`
   * 或 `return {` 开启，name 记外层变量名/函数名作为方法归属。 */
  let objCtx = null
  /** 最近的外层函数声明：`return {` 对象字面量的归属依据 */
  let lastFunc = null
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]
    const m = matchDeclare(raw)
    if (!m) continue
    const rest = m.groups.rest
    const exported = jsIsExported(m, raw)
    const isDefault = /\bdefault\b/.test(m.groups.modifiers)

    if (lastFunc && i >= lastFunc.end) lastFunc = null
    const opened = jsOpenObjectContext(raw, lines, i, lastFunc)
    if (opened) {
      objCtx = opened
      // 单行对象字面量：开启行 `{` 之后还有方法定义，立即登记并消除假调用点
      pushJsObjectMethodsOnOpener(symbols, lines, i, raw, objCtx)
    }
    // 对象字面量内的方法：归属开启行的变量名（工具定义的 execute 入口）
    if (objCtx && i <= objCtx.end) {
      const adv = pushJsObjectMethod(symbols, lines, i, rest, objCtx)
      if (adv >= 0) { i = Math.max(adv, i); continue }
    } else if (objCtx) objCtx = null

    const fn = pushJsFunctionDecl(symbols, lines, i, rest, exported, isDefault)
    if (fn) { lastFunc = fn; continue }
    if (pushJsClassDecl(symbols, lines, i, rest, exported, isDefault)) continue
    if (pushJsTypeDecls(symbols, lines, i, rest, exported, isDefault)) continue
    const varFunc = pushJsVariableDecl(symbols, lines, i, rest, exported)
    if (varFunc) lastFunc = varFunc
  }
  return symbols
}

/**
 * 收集 Python 模块 `__all__` 的名字：支持 `=`/`+=` 的列表/元组字面量
 * （可跨行）以及 `append`/`extend` 调用。只识别模块级（行首）声明；
 * 无声明返回 null。
 * @param {string[]} lines - 源码行。
 * @returns {Set<string>|null} 名字集合或 null。
 */
function pythonAllNames(lines) {
  const names = new Set()
  let found = false
  /**
   * 从一段文本中收集引号字符串（去掉行尾注释）。
   * @param {string} text - 声明文本。
   * @returns {void}
   */
  const collect = (text) => {
    for (const m of text.replace(/#.*$/gm, '').matchAll(/['"]([A-Za-z_]\w*)['"]/g)) names.add(m[1])
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!/^__all__\s*(?:\+?=|\.(?:append|extend)\s*\()/.test(line)) continue
    found = true
    let text = line
    // 跨行列表/元组：按括号配平拼接（上限 20 行，避免异常文件拖慢索引）
    const opens = (s) => (s.match(/[[(]/g) ?? []).length
    const closes = (s) => (s.match(/[\])]/g) ?? []).length
    let depth = opens(line) - closes(line)
    for (let j = i + 1; j < lines.length && depth > 0 && j < i + 20; j++) {
      text += `\n${lines[j]}`
      depth += opens(lines[j]) - closes(lines[j])
    }
    collect(text)
  }
  return found ? names : null
}

/**
 * 计算第 idx 行的缩进宽度。
 * @param {string[]} lines - 代码行。
 * @param {number} idx - 行索引。
 * @returns {number} 缩进字符数（前导空格数，Tab 按 4 计）。
 */
function pythonIndentOf(lines, idx) {
  const l = lines[idx]
  let n = 0
  for (const ch of l) {
    if (ch === ' ') n++
    else if (ch === '\t') n += 4
    else break
  }
  return n
}

/**
 * 计算"块结束行"：下一个缩进 <= 起始缩进的可执行行之前；否则文件尾。
 * @param {string[]} lines - 代码行。
 * @param {number} startIdx - 块声明的行索引（header 结束行）。
 * @param {number} indent - 声明行的缩进。
 * @returns {number} 块结束行（1-based）。
 */
function pythonBlockEnd(lines, startIdx, indent) {
  for (let j = startIdx + 1; j < lines.length; j++) {
    const t = lines[j].trim()
    if (t === '' || t.startsWith('#')) continue
    if (pythonIndentOf(lines, j) <= indent) return j // 下一个同级或更浅的语句之前
  }
  return lines.length
}

/**
 * 计算"定义头"结束行索引：跨行参数列表 / 基类列表 / 返回注解由括号配平决定。
 * 单行签名时返回定义行本身（与旧行为一致）；异常未闭合时最多看 200 行
 * （参数行内注释密集的签名可跨数十行——v100：40 行上限会把长签名的
 * 闭括号行漏给 pythonBlockEnd，当作块结束截断方法体）。
 * @param {string[]} lines - 代码行。
 * @param {number} startIdx - 定义声明的行索引。
 * @returns {number} 定义头最后一行的索引（0-based）。
 */
function pythonHeaderEnd(lines, startIdx) {
  let depth = 0
  for (let j = startIdx; j < lines.length && j < startIdx + 200; j++) {
    const text = lines[j]
    for (const ch of text) {
      if (ch === '(' || ch === '[' || ch === '{') depth += 1
      else if (ch === ')' || ch === ']' || ch === '}') depth -= 1
    }
    if (depth <= 0) return j
  }
  return startIdx
}

/**
 * 星号导入可见性：有 `__all__` 时以声明为准，否则排除下划线开头的名字。
 * 方法（类成员）不参与星号导出判定。
 * @param {object[]} symbols - 符号数组（引用传递）。
 * @param {Set<string>|null} allNames - `__all__` 名字集合（无声明为 null）。
 * @returns {void}
 */
function pythonApplyStarExported(symbols, allNames) {
  for (const symbol of symbols) {
    if (symbol.kind === 'method' || typeof symbol.name !== 'string' || !symbol.name) continue
    const starExported = allNames === null
      ? !symbol.name.startsWith('_')
      : allNames.has(symbol.name)
    if (!starExported) symbol.starExported = false
  }
}

/**
 * 提取 Python 符号（def / async def / class，含装饰器归属与缩进块范围）。
 * @param {string[]} lines - 代码行。
 * @returns {SymbolInfo[]} 符号列表。
 */
function extractPython(lines) {
  const symbols = []
  /** @type {{name:string, line:number, endLine:number, indent:number}|null} */
  let currentClass = null
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const trimmed = line.trim()
    if (trimmed === '' || trimmed.startsWith('#')) continue

    const indent = pythonIndentOf(lines, i)

    // class Name(Base): 或 class Name:
    const cm = /^class\s+(?<name>[A-Za-z_][\w]*)/.exec(trimmed)
    if (cm) {
      const endLine = pythonBlockEnd(lines, pythonHeaderEnd(lines, i), indent)
      currentClass = { name: cm.groups.name, line: i + 1, endLine, indent }
      symbols.push({
        name: cm.groups.name,
        kind: 'class',
        line: i + 1,
        endLine,
        exported: false,
      })
      continue
    }

    // (async )def name(:
    const dm = /^(?:async\s+)?def\s+(?<name>[A-Za-z_][\w]*)\s*\(/.exec(trimmed)
    if (dm) {
      // Python 无 export 语义，exported 恒为 false（装饰器不改变模块可见性）
      const inClass = currentClass && indent > currentClass.indent && i + 1 <= currentClass.endLine
      symbols.push({
        name: dm.groups.name,
        kind: inClass ? 'method' : 'function',
        line: i + 1,
        endLine: pythonBlockEnd(lines, pythonHeaderEnd(lines, i), indent),
        exported: false,
        parent: inClass ? currentClass.name : undefined,
      })
      continue
    }
  }
  pythonApplyStarExported(symbols, pythonAllNames(lines))
  return symbols
}

/**
 * Go 接收者名称：`(s *Server)` → `Server`，`(Server)` → `Server`。
 * @param {string} receiver - 括号内的接收者声明。
 * @returns {string|undefined} 类型名；无法识别返回 undefined。
 */
function goReceiverName(receiver) {
  const names = [...receiver.matchAll(/[A-Za-z_]\w*/g)].map(m => m[0])
  if (names.length === 0) return undefined
  // 形如 `s *pkg.Server` 时最后一个标识符是类型名
  return names[names.length - 1]
}

/**
 * 登记 Go func：有接收者（`(r *T)`）记为 method 并带 parent，
 * 否则记为 function；导出按首字母大写判定。
 * @param {SymbolInfo[]} symbols - 符号输出数组。
 * @param {string[]} lines - 代码行。
 * @param {number} i - 声明行索引（0-based）。
 * @param {RegExpExecArray} fm - 方法签名匹配结果。
 */
function goPushFunc(symbols, lines, i, fm) {
  const parent = fm.groups.recv ? goReceiverName(fm.groups.recv) : undefined
  symbols.push({
    name: fm.groups.name,
    kind: parent ? 'method' : 'function',
    line: i + 1,
    endLine: findBlockEnd(lines, i),
    exported: /^[A-Z]/.test(fm.groups.name),
    ...(parent ? { parent } : {}),
  })
}

/**
 * 登记 Go type：struct 记为 class、interface 记为 interface、其余
 * （别名/函数类型）记为 type；struct/interface 走花括号配平，其余单行。
 * @param {SymbolInfo[]} symbols - 符号输出数组。
 * @param {string[]} lines - 代码行。
 * @param {number} i - 声明行索引（0-based）。
 * @param {RegExpExecArray} tm - 类型声明匹配结果。
 */
function goPushType(symbols, lines, i, tm) {
  const what = tm.groups.what
  const kind = what === 'struct' ? 'class' : what === 'interface' ? 'interface' : 'type'
  symbols.push({
    name: tm.groups.name,
    kind,
    line: i + 1,
    // 别名/函数类型通常单行；struct/interface 走花括号配平
    endLine: what === 'struct' || what === 'interface' ? findBlockEnd(lines, i) : i + 1,
    exported: /^[A-Z]/.test(tm.groups.name),
  })
}

/**
 * 登记 Go 分组 const/var（`const ( … )`）：逐个导出名登记，
 * 闭合 `)` 为止。返回是否命中分组语法。
 * @param {SymbolInfo[]} symbols - 符号输出数组。
 * @param {string[]} lines - 代码行。
 * @param {number} i - 分组起始行索引（0-based）。
 * @param {string} trimmed - 当前行去除首尾空白。
 * @returns {boolean} 命中分组 const/var 语法返回 true。
 */
function goPushGroupedVars(symbols, lines, i, trimmed) {
  if (!/^(?:const|var)\s*\(\s*$/.test(trimmed)) return false
  for (let j = i + 1; j < lines.length; j++) {
    const inner = lines[j].trim()
    if (inner === ')') break
    const gm = /^(?<name>[A-Za-z_]\w*)\b/.exec(inner)
    if (gm && /^[A-Z]/.test(gm.groups.name)) {
      symbols.push({
        name: gm.groups.name,
        kind: 'variable',
        line: j + 1,
        endLine: j + 1,
        exported: true,
      })
    }
  }
  return true
}

function extractGo(lines) {
  const symbols = []
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim()
    if (trimmed === '' || trimmed.startsWith('//') || trimmed.startsWith('*')) continue

    // func Name(  /  func (r *Receiver) Name(
    const fm = /^func\s+(?:\((?<recv>[^)]*)\)\s*)?(?<name>[A-Za-z_]\w*)\s*(?:\[[^\]]*\])?\s*\(/.exec(trimmed)
    if (fm) {
      goPushFunc(symbols, lines, i, fm)
      continue
    }

    // type Name struct / interface / 别名 / 函数类型
    const tm = /^type\s+(?<name>[A-Za-z_]\w*)\s+(?<what>struct|interface|=|func|[A-Za-z_]\w*)/.exec(trimmed)
    if (tm) {
      goPushType(symbols, lines, i, tm)
      continue
    }

    // 单条 const / var：仅登记导出名（Go 无 export 关键字）
    const vm = /^(?:const|var)\s+(?<name>[A-Za-z_]\w*)\b/.exec(trimmed)
    if (vm && /^[A-Z]/.test(vm.groups.name)) {
      symbols.push({
        name: vm.groups.name,
        kind: 'variable',
        line: i + 1,
        endLine: i + 1,
        exported: true,
      })
      continue
    }

    // 分组 const ( ... ) / var ( ... )：逐个导出名登记
    goPushGroupedVars(symbols, lines, i, trimmed)
  }
  return symbols
}

/**
 * 判断一行 Rust 代码是否带 `pub` 可见性（含 `pub(crate)`）。
 * @param {string} line - 源码行。
 * @returns {boolean} 是否公开。
 */
function rustIsPublic(line) {
  return /(?:^|\s)pub(?:\s|\()/.test(line)
}

/**
 * Rust 方法签名行（impl/trait 块内）。
 * @param {string} line - 源码行。
 * @returns {RegExpExecArray|null} 匹配结果。
 */
function rustFnMatch(line) {
  return /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:unsafe\s+)?(?:const\s+)?fn\s+(?<name>[A-Za-z_]\w*)/.exec(line)
}

/**
 * 登记 impl 块内的方法（parent=类型名）：逐行扫描方法签名，
 * 结束行取方法块与 impl 块的较小者（impl 截断时方法也截断）。
 * @param {SymbolInfo[]} symbols - 符号输出数组。
 * @param {string[]} lines - 代码行。
 * @param {number} i - impl 声明行索引（0-based）。
 * @param {number} end - impl 块结束行（1-based）。
 * @param {string} parent - 归属类型名。
 */
function rustPushImplMethods(symbols, lines, i, end, parent) {
  for (let j = i + 1; j < end; j++) {
    const fm = rustFnMatch(lines[j])
    if (!fm) continue
    symbols.push({
      name: fm.groups.name,
      kind: 'method',
      line: j + 1,
      endLine: Math.min(findBlockEnd(lines, j), end),
      exported: rustIsPublic(lines[j]),
      parent,
    })
  }
}

/**
 * 登记 trait：interface 符号 + 块内默认方法（parent=trait 名）。
 * trait 方法可以只有声明（以 `;` 结尾、无方法体），此时止于本行。
 * @param {SymbolInfo[]} symbols - 符号输出数组。
 * @param {string[]} lines - 代码行。
 * @param {number} i - trait 声明行索引（0-based）。
 * @param {number} end - trait 块结束行（1-based）。
 * @param {string} trimmed - 声明行去除首尾空白。
 * @param {string} name - trait 名。
 */
function rustPushTrait(symbols, lines, i, end, trimmed, name) {
  symbols.push({
    name,
    kind: 'interface',
    line: i + 1,
    endLine: end,
    exported: rustIsPublic(trimmed),
  })
  for (let j = i + 1; j < end; j++) {
    const fm = rustFnMatch(lines[j])
    if (!fm) continue
    symbols.push({
      name: fm.groups.name,
      kind: 'method',
      line: j + 1,
      endLine: lines[j].includes('{') ? Math.min(findBlockEnd(lines, j), end) : j + 1,
      exported: rustIsPublic(lines[j]),
      parent: name,
    })
  }
}

/**
 * 提取 Rust 符号：fn / struct / enum / trait / type / const / static，
 * 以及 impl/trait 块内的方法（含 `pub` 可见性）。
 * @param {string[]} lines - 代码行。
 * @returns {SymbolInfo[]} 符号列表。
 */
function extractRust(lines) {
  const symbols = []
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim()
    if (trimmed === '' || trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) continue

    // impl [<...>] [Trait for] Type：块内 fn 记为 method（parent=Type）
    const im = /^(?:pub\s+)?(?:unsafe\s+)?impl(?:\s*<[^>]*>)?\s+(?:[\w:]+(?:\s*<[^>]*>)?\s+for\s+)?(?<type>[A-Za-z_]\w*)/.exec(trimmed)
    if (im) {
      const end = findBlockEnd(lines, i)
      rustPushImplMethods(symbols, lines, i, end, im.groups.type)
      i = end - 1
      continue
    }

    // trait Name：interface，并登记默认方法（parent=trait）
    const trm = /^(?:pub\s+)?(?:unsafe\s+)?trait\s+(?<name>[A-Za-z_]\w*)/.exec(trimmed)
    if (trm) {
      const end = findBlockEnd(lines, i)
      rustPushTrait(symbols, lines, i, end, trimmed, trm.groups.name)
      i = end - 1
      continue
    }

    // 顶层 fn
    const fm = rustFnMatch(trimmed)
    if (fm) {
      symbols.push({
        name: fm.groups.name,
        kind: 'function',
        line: i + 1,
        endLine: findBlockEnd(lines, i),
        exported: rustIsPublic(trimmed),
      })
      continue
    }

    // struct / enum / type
    const sm = /^(?:pub(?:\([^)]*\))?\s+)?(?<what>struct|enum|union|type)\s+(?<name>[A-Za-z_]\w*)/.exec(trimmed)
    if (sm) {
      const what = sm.groups.what
      symbols.push({
        name: sm.groups.name,
        kind: what === 'struct' ? 'class' : 'type',
        line: i + 1,
        // 单元结构体/别名可无块（`struct Foo;` / `type A = B;`），止于本行
        endLine: what === 'type' || !trimmed.includes('{') ? i + 1 : findBlockEnd(lines, i),
        exported: rustIsPublic(trimmed),
      })
      continue
    }

    // const / static
    const cm = /^(?:pub(?:\([^)]*\))?\s+)?(?:const|static)\s+(?<name>[A-Za-z_]\w*)/.exec(trimmed)
    if (cm) {
      symbols.push({
        name: cm.groups.name,
        kind: 'variable',
        line: i + 1,
        endLine: i + 1,
        exported: rustIsPublic(trimmed),
      })
    }
  }
  return symbols
}

/** Java 方法名黑名单（避免把控制流/声明关键字当作方法）。 */
const JAVA_MEMBER_BLACKLIST = new Set([
  'if', 'for', 'while', 'switch', 'catch', 'return', 'new', 'throw', 'else',
  'case', 'class', 'interface', 'enum', 'record', 'synchronized', 'try', 'do',
])

/**
 * 统计一行代码中的花括号净值（忽略行注释）。
 * @param {string} line - 源码行。
 * @returns {number} `{` 数减去 `}` 数。
 */
function braceDelta(line) {
  const cleaned = line.replace(/\/\/.*$/, '')
  let delta = 0
  for (const ch of cleaned) {
    if (ch === '{') delta++
    else if (ch === '}') delta--
  }
  return delta
}

/**
 * 识别 Java 类/接口块内的一行成员（方法或构造器）。
 * @param {string} line - 源码行。
 * @param {string} className - 所属类型名（构造器识别用）。
 * @returns {{name:string}|null} 成员名；非成员返回 null。
 */
function javaMemberName(line, className) {
  const trimmed = line.trim()
  if (trimmed === '' || trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('@')) return null
  // 嵌套类型声明不是方法（其成员由外层循环在自身块内处理）
  if (/^(?:(?:public|protected|private|static|final|abstract|sealed|non-sealed|strictfp)\s+)*(?:class|interface|enum|record|@interface)\b/.test(trimmed)) return null
  // 构造器：Name(...) {，可带可见性修饰符
  const ctor = new RegExp(`^(?:(?:public|protected|private)\\s+)?${className.replace(/[$]/g, '\\$&')}\\s*\\([^;]*\\)\\s*(?:throws\\s+[\\w$.,\\s]+)?\\{`)
  if (ctor.test(trimmed)) return { name: className }
  // 方法：修饰符 + 可选泛型 + 返回类型 + 名称 + 参数 + { 或 ;
  // （接口方法与抽象方法只有签名、无方法体，以分号结尾）
  const mm = /^(?:(?:public|protected|private|static|final|abstract|synchronized|native|default|strictfp)\s+)*(?:<[^>]+>\s*)?(?:[\w$.[\]<>?, ]+?)\s+(?<name>[A-Za-z_$][\w$]*)\s*\([^;]*\)\s*(?:throws\s+[\w$.,\s]+)?(?:\{|;)/.exec(trimmed)
  if (mm && !JAVA_MEMBER_BLACKLIST.has(mm.groups.name)) return { name: mm.groups.name }
  return null
}

/**
 * 单行类/接口：开启行 `{` 之后的成员序列登记（与 JS 单行 class 的
 * opener 扫描同构）。方法体在开启行内闭合才登记（跨行方法体仍由
 * 逐行主循环处理，保持既有行为）；签名（无方法体）按分号切分。
 * @param {object[]} symbols - 符号数组（引用传递）。
 * @param {string[]} lines - 源码行。
 * @param {number} lineIdx - 类型声明行下标（0-based）。
 * @param {(line:string, className:string) => (string|{name:string}|null)} memberFn
 *   - 成员识别函数（javaMemberName / csharpMemberName）。
 * @param {string} ownerName - 所属类型名（parent）。
 * @param {number} classEnd - 所属类型体的结束行（1-based，方法体上限）。
 * @returns {void}
 */
function pushJvmLikeOpenerMethods(symbols, lines, lineIdx, memberFn, ownerName, classEnd) {
  const braceAt = lines[lineIdx].indexOf('{')
  if (braceAt < 0) return
  let tail = lines[lineIdx].slice(braceAt + 1).trim()
  for (let guard = 0; guard < 20 && tail; guard += 1) {
    const member = memberFn(tail, ownerName)
    if (!member) return
    const name = typeof member === 'string' ? member : member.name
    symbols.push({
      name,
      kind: 'method',
      line: lineIdx + 1,
      // 有方法体时按括号配平取尾（跨行方法体受限类体内）；签名止本行
      endLine: tail.includes('{')
        ? Math.min(findBlockEnd(lines, lineIdx), classEnd)
        : lineIdx + 1,
      exported: /(?:^|\s)public\s/.test(tail),
      parent: ownerName,
    })
    // 跳过方法体（括号配平，未闭合则交给逐行主循环）或签名（到分号）
    const open = tail.indexOf('{')
    let cursor
    if (open < 0) {
      const semi = tail.indexOf(';')
      if (semi < 0) return
      cursor = semi + 1
    } else {
      let depth = 1
      cursor = open + 1
      for (; cursor < tail.length && depth > 0; cursor += 1) {
        if (tail[cursor] === '{') depth += 1
        else if (tail[cursor] === '}') depth -= 1
      }
      if (depth > 0) return
    }
    tail = tail.slice(cursor).replace(/^[;,]\s*/, '')
  }
}

/**
 * 提取 Java 符号：class / interface / enum / record 与方法（含构造器）。
 * 仅扫描类体第一层成员（嵌套类型的成员由其自身声明行独立扫描），
 * 避免把内部类方法错挂到外层类。
 * @param {string[]} lines - 代码行。
 * @returns {SymbolInfo[]} 符号列表。
 */
function extractJava(lines) {
  const symbols = []
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim()
    if (trimmed === '' || trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*')) continue

    const tm = /^(?:(?:public|protected|private|static|final|abstract|sealed|non-sealed|strictfp)\s+)*(?<kind>class|interface|enum|record|@interface)\s+(?<name>[A-Za-z_$][\w$]*)/.exec(trimmed)
    if (!tm) continue
    const kind = tm.groups.kind === 'interface' || tm.groups.kind === '@interface'
      ? 'interface'
      : tm.groups.kind === 'enum' ? 'type' : 'class'
    const name = tm.groups.name
    const end = findBlockEnd(lines, i)
    symbols.push({
      name,
      kind,
      line: i + 1,
      endLine: end,
      exported: /(?:^|\s)public\s/.test(trimmed),
    })
    // 成员：仅类体第一层（depth==1）；先处理当前行之上的深度变化
    let depth = braceDelta(lines[i])
    for (let j = i + 1; j < end; j++) {
      if (depth === 1) {
        const member = javaMemberName(lines[j], name)
        if (member) {
          symbols.push({
            name: member.name,
            kind: 'method',
            // 无方法体的签名（接口/抽象方法）止于本行
            line: j + 1,
            endLine: lines[j].includes('{') ? Math.min(findBlockEnd(lines, j), end) : j + 1,
            exported: /(?:^|\s)public\s/.test(lines[j]),
            parent: name,
          })
        }
      }
      depth += braceDelta(lines[j])
    }
    // 单行类/接口：开启行 `{` 之后的成员序列（含 interface 方法签名）
    pushJvmLikeOpenerMethods(symbols, lines, i, javaMemberName, name, end)
  }
  return symbols
}

/** C# 方法名黑名单（避免把控制流/声明关键字当作方法）。 */
const CS_MEMBER_BLACKLIST = new Set([
  'if', 'for', 'foreach', 'while', 'switch', 'catch', 'return', 'throw', 'new',
  'class', 'interface', 'struct', 'record', 'enum', 'using', 'lock', 'fixed',
])

/**
 * 提取 C# 符号：class/interface/struct/record/enum 与第一层成员方法/构造器。
 * @param {string[]} lines - 代码行。
 * @returns {SymbolInfo[]} 符号列表。
 */
function extractCSharp(lines) {
  const symbols = []
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim()
    if (trimmed === '' || trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*') || trimmed.startsWith('#')) continue

    // 类型声明（record class / record struct 也是合法形态）
    const tm = /^(?<mods>(?:(?:public|internal|private|protected|static|sealed|abstract|partial|readonly|unsafe|file|new)\s+)*)(?<kind>class|interface|struct|record|enum)\b(?:\s+(?:class|struct))?\s+(?<name>[A-Za-z_]\w*)/.exec(trimmed)
    if (!tm) continue
    const rawKind = tm.groups.kind
    const kind = rawKind === 'interface' ? 'interface' : rawKind === 'enum' ? 'type' : 'class'
    const name = tm.groups.name
    const end = trimmed.includes('{') ? findBlockEnd(lines, i) : i + 1
    symbols.push({
      name,
      kind,
      line: i + 1,
      endLine: end,
      exported: /(?:^|\s)public\s/.test(trimmed),
    })

    // 第一层成员：方法 / 构造器（嵌套类型的成员由其自身声明行独立处理）
    let depth = braceDelta(lines[i])
    for (let j = i + 1; j < end; j++) {
      if (depth === 1) {
        const member = csharpMemberName(lines[j], name)
        if (member) {
          symbols.push({
            name: member,
            kind: 'method',
            line: j + 1,
            endLine: lines[j].includes('{') ? Math.min(findBlockEnd(lines, j), end) : j + 1,
            exported: /(?:^|\s)public\s/.test(lines[j]),
            parent: name,
          })
        }
      }
      depth += braceDelta(lines[j])
    }
    // 单行类/接口：开启行 `{` 之后的成员序列（含 interface 方法签名）
    pushJvmLikeOpenerMethods(symbols, lines, i, csharpMemberName, name, end)
  }
  return symbols
}

/**
 * 识别 C# 类体内一行成员（方法或构造器）。
 * @param {string} line - 源码行。
 * @param {string} className - 所属类型名（构造器识别用）。
 * @returns {string|null} 成员名；非成员返回 null。
 */
function csharpMemberName(line, className) {
  const trimmed = line.trim()
  if (trimmed === '' || trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('[') || trimmed.startsWith('#')) return null
  const ctor = new RegExp(`^(?:(?:public|private|protected|internal|static)\\s+)*${className}\\s*\\([^;]*\\)\\s*(?::\\s*(?:base|this)\\s*\\([^)]*\\)\\s*)?(?:\\{|=>)`)
  if (ctor.test(trimmed)) return className
  const mm = /^(?:(?:public|private|protected|internal|static|virtual|override|abstract|sealed|async|extern|unsafe|new|partial|readonly|required)\s+)*(?:<[^>]+>\s*)?(?:[\w$.[\]<>?,]+)\s+(?<name>[A-Za-z_]\w*)\s*(?:<[^>]*>)?\s*\([^;]*\)\s*(?:where\s+[^{;]+)?(?:\{|=>|;)/.exec(trimmed)
  if (mm && !CS_MEMBER_BLACKLIST.has(mm.groups.name)) return mm.groups.name
  return null
}

/**
 * Kotlin 函数/方法签名行。
 * @param {string} line - 源码行。
 * @returns {RegExpExecArray|null} 匹配结果。
 */
function kotlinFunMatch(line) {
  return /^(?:(?:public|private|protected|internal|open|abstract|final|override|suspend|inline|operator|infix|tailrec|external|expect|actual)\s+)*fun\s+(?:<[^>]+>\s*)?(?:[\w$.<>?]+\.)?(?<name>[A-Za-z_]\w*)\s*\(/.exec(line)
}

/**
 * 提取 Kotlin 符号：class/interface/object/enum class 与 fun/构造器。
 * 方法归属最近的类/对象范围（支持嵌套类型）。
 * @param {string[]} lines - 代码行。
 * @returns {SymbolInfo[]} 符号列表。
 */
function extractKotlin(lines) {
  const symbols = []
  /** @type {Array<{name:string, end:number}>} */
  const ranges = []
  for (let i = 0; i < lines.length; i++) {
    while (ranges.length > 0 && ranges[ranges.length - 1].end <= i) ranges.pop()
    const trimmed = lines[i].trim()
    if (trimmed === '' || trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*') || trimmed.startsWith('@')) continue

    const tm = /^(?<mods>(?:(?:public|private|protected|internal|open|abstract|sealed|data|enum|annotation|value|inline|fun|companion|expect|actual|external|lateinit|const|override|suspend|operator|infix|tailrec)\s+)*)(?<kind>class|interface|object)\s+(?<name>[A-Za-z_]\w*)/.exec(trimmed)
    if (tm) {
      const kind = tm.groups.kind === 'interface'
        ? 'interface'
        : /\b(?:enum|annotation|value)\b/.test(tm.groups.mods) ? 'type' : 'class'
      const end = trimmed.includes('{') ? findBlockEnd(lines, i) : i + 1
      symbols.push({
        name: tm.groups.name,
        kind,
        line: i + 1,
        endLine: end,
        exported: !/\b(?:private|protected|internal)\b/.test(tm.groups.mods),
      })
      if (trimmed.includes('{')) ranges.push({ name: tm.groups.name, end })
      continue
    }

    const parent = ranges.length > 0 ? ranges[ranges.length - 1].name : undefined
    const fm = kotlinFunMatch(trimmed)
    if (fm) {
      symbols.push({
        name: fm.groups.name,
        kind: parent ? 'method' : 'function',
        line: i + 1,
        endLine: trimmed.includes('{') ? findBlockEnd(lines, i) : i + 1,
        exported: !/\b(?:private|protected|internal)\b/.test(trimmed),
        ...(parent ? { parent } : {}),
      })
      continue
    }
    if (parent && /^(?:(?:public|private|protected|internal)\s+)?constructor\s*\(/.test(trimmed)) {
      symbols.push({
        name: parent,
        kind: 'method',
        line: i + 1,
        endLine: trimmed.includes('{') ? Math.min(findBlockEnd(lines, i), ranges[ranges.length - 1].end) : i + 1,
        exported: !/\b(?:private|protected|internal)\b/.test(trimmed),
        parent,
      })
    }
  }
  return symbols
}

/**
 * 识别 PHP 类体内一行方法声明。
 * @param {string} line - 源码行。
 * @returns {{name:string, exported:boolean}|null} 方法信息。
 */
function phpMethod(line) {
  const trimmed = line.trim()
  const m = /^(?:(?:public|protected|private|static|abstract|final)\s+)*function\s+&?\s*(?<name>[A-Za-z_]\w*)\s*\(/.exec(trimmed)
  if (!m) return null
  return {
    name: m.groups.name,
    exported: !/\b(?:private|protected)\b/.test(trimmed),
  }
}

/**
 * 登记 PHP 类型声明（class/interface/trait/enum）：interface 记为
 * interface、enum 记为 type、其余记为 class；花括号体推入 ranges
 * 供成员归属。
 * @param {SymbolInfo[]} symbols - 符号输出数组。
 * @param {Array<{name:string, end:number}>} ranges - 当前归属范围栈。
 * @param {string[]} lines - 代码行。
 * @param {number} i - 声明行索引（0-based）。
 * @param {string} trimmed - 当前行去除首尾空白。
 * @param {RegExpExecArray} tm - 类型声明匹配结果。
 */
function phpPushClass(symbols, ranges, lines, i, trimmed, tm) {
  const kind = tm.groups.kind === 'interface' ? 'interface' : tm.groups.kind === 'enum' ? 'type' : 'class'
  const end = trimmed.includes('{') ? findBlockEnd(lines, i) : i + 1
  symbols.push({
    name: tm.groups.name,
    kind,
    line: i + 1,
    endLine: end,
    // PHP 无 export 关键字；类默认对自动加载可见
    exported: true,
  })
  if (trimmed.includes('{')) ranges.push({ name: tm.groups.name, end })
}

/**
 * 登记 PHP 方法或文件级函数：类体内的 `phpMethod` 匹配记为 method
 * （endLine 钳制在类范围内），其余 `function name(` 记为 function。
 * @param {SymbolInfo[]} symbols - 符号输出数组。
 * @param {Array<{name:string, end:number}>} ranges - 当前归属范围栈。
 * @param {string[]} lines - 代码行。
 * @param {number} i - 声明行索引（0-based）。
 * @param {string} trimmed - 当前行去除首尾空白。
 * @returns {boolean} 命中方法或函数登记返回 true。
 */
function phpPushDeclaration(symbols, ranges, lines, i, trimmed) {
  const parent = ranges.length > 0 ? ranges[ranges.length - 1].name : undefined
  if (parent) {
    const member = phpMethod(trimmed)
    if (member) {
      symbols.push({
        name: member.name,
        kind: 'method',
        line: i + 1,
        endLine: trimmed.includes('{') ? Math.min(findBlockEnd(lines, i), ranges[ranges.length - 1].end) : i + 1,
        exported: member.exported,
        parent,
      })
      return true
    }
  }
  const fm = /^(?:(?:public|protected|private|static|abstract|final)\s+)*function\s+&?\s*(?<name>[A-Za-z_]\w*)\s*\(/.exec(trimmed)
  if (fm) {
    symbols.push({
      name: fm.groups.name,
      kind: 'function',
      line: i + 1,
      endLine: trimmed.includes('{') ? findBlockEnd(lines, i) : i + 1,
      exported: !/\b(?:private|protected)\b/.test(trimmed),
    })
  }
  return false
}

function extractPhp(lines) {
  const symbols = []
  /** @type {Array<{name:string, end:number}>} */
  const ranges = []
  for (let i = 0; i < lines.length; i++) {
    while (ranges.length > 0 && ranges[ranges.length - 1].end <= i) ranges.pop()
    const trimmed = lines[i].trim()
    if (trimmed === '' || trimmed === '<?php' || trimmed.startsWith('//') || trimmed.startsWith('#') || trimmed.startsWith('/*') || trimmed.startsWith('*')) continue

    const tm = /^(?:(?:abstract|final|readonly|public|private|protected|static)\s+)*(?<kind>class|interface|trait|enum)\s+(?<name>[A-Za-z_]\w*)/.exec(trimmed)
    if (tm) {
      phpPushClass(symbols, ranges, lines, i, trimmed, tm)
      continue
    }

    phpPushDeclaration(symbols, ranges, lines, i, trimmed)
  }
  return symbols
}

/**
 * 去掉 Ruby 行内注释（尊重单/双引号字符串）。
 * 不做完整词法：heredoc 内含 `#` 的少数场景会误裁，属已知限制。
 * @param {string} line - 源码行。
 * @returns {string} 去掉注释后的代码。
 */
function stripRubyComment(line) {
  let quote = ''
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (quote) {
      if (ch === '\\') i++
      else if (ch === quote) quote = ''
      continue
    }
    if (ch === '"' || ch === "'") { quote = ch; continue }
    if (ch === '#') return line.slice(0, i)
  }
  return line
}

/** Ruby 行首出现即开块的关关键字（if/unless/while 等行尾修饰形态不算）。 */
const RUBY_BLOCK_STARTERS = /^(?:def|class|module|case|begin|for|if|unless|while|until)\b/

/**
 * 判断一行 Ruby `def` 是否为表达式体（`def foo = expr`，无 end）。
 * @param {string} line - 源码行。
 * @returns {boolean} 是否表达式体定义。
 */
function isRubyEndlessDef(line) {
  // `=` 前必须有空白：`def foo = 1` 是表达式体，`def foo=(v)` 是 setter
  return /^def\s+(?:(?:self|[A-Z]\w*(?:::[A-Z]\w*)*)\.)?\w+[?!=]?(?:\s*\([^)]*\))?\s+=\s*\S/.test(stripRubyComment(line).trim())
}

/**
 * 标记 Ruby 不参与块配平与符号提取的行：heredoc 内容与 `=begin/=end` 块注释。
 * heredoc 仅识别每行首个起始（一行多个 heredoc 的极少数写法不展开，
 * 见兼容矩阵的已知限制）；起始要求前置 `=`/`(`/`[`/`,` 或行首，避免把
 * `list << ITEM` 这类追加操作误判为 heredoc。
 * @param {string[]} lines - 代码行。
 * @returns {boolean[]} 逐行标记（true = 内容行，跳过）。
 */
function rubyInertLines(lines) {
  const inert = new Array(lines.length).fill(false)
  /** @type {string|null} 当前 heredoc 终止符。 */
  let heredoc = null
  let blockComment = false
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]
    if (heredoc !== null) {
      inert[i] = true
      if (raw.trim() === heredoc) heredoc = null
      continue
    }
    if (blockComment) {
      inert[i] = true
      if (/^=end\b/.test(raw.trim())) blockComment = false
      continue
    }
    const trimmed = raw.trim()
    if (/^=begin\b/.test(trimmed)) {
      inert[i] = true
      blockComment = true
      continue
    }
    const open = /(?:^|[=([,])\s*<<[-~]?(['"]?)([A-Za-z_]\w*)\1/.exec(stripRubyComment(raw))
    if (open) heredoc = open[2]
  }
  return inert
}

/**
 * 计算一行 Ruby 代码的块深度增量（`end` 为负，开块关键字为正）。
 * `obj.end` / `::end` 这类方法调用不计；`while ... do` 只计一次；
 * 表达式体 def（无 end）不计开块；heredoc/块注释内容行按 0 计。
 * @param {string} line - 源码行。
 * @param {boolean} [inert] - 该行是否属于 heredoc/块注释内容。
 * @returns {number} 深度增量。
 */
function rubyBlockDelta(line, inert = false) {
  if (inert) return 0
  const code = stripRubyComment(line).trim()
  if (!code) return 0
  let delta = 0
  const ends = code.match(/(?<![.\w:@$])end\b/g)
  if (ends) delta -= ends.length
  if (RUBY_BLOCK_STARTERS.test(code) && !isRubyEndlessDef(code)) delta++
  if (/(?<![.\w:@$])do\b/.test(code) && !/^(?:while|until|for)\b/.test(code)) delta++
  return delta
}

/**
 * 计算 Ruby 块的结束行（以声明行自身的深度增量为起点）。
 * @param {string[]} lines - 代码行。
 * @param {number} startIdx - 声明行索引（0-based）。
 * @param {boolean[]} inert - rubyInertLines 的逐行标记。
 * @returns {number} 块结束行（1-based）。
 */
function rubyBlockEnd(lines, startIdx, inert) {
  let depth = rubyBlockDelta(lines[startIdx], inert[startIdx])
  if (depth <= 0) return startIdx + 1
  for (let i = startIdx + 1; i < lines.length; i++) {
    depth += rubyBlockDelta(lines[i], inert[i])
    if (depth <= 0) return i + 1
  }
  return lines.length
}

/**
 * 登记 Ruby class/module：module 记为 type（命名空间容器）以区别于
 * class；块跨多行时推入范围栈供成员归属。
 * @param {SymbolInfo[]} symbols - 符号输出数组。
 * @param {Array<{name:string, end:number}>} ranges - 当前归属范围栈。
 * @param {string[]} lines - 代码行。
 * @param {number} i - 声明行索引（0-based）。
 * @param {boolean[]} inert - heredoc/=begin 块注释的惰性行标记。
 * @param {string} kind - 声明种类（class/module）。
 * @param {string} name - 符号名。
 */
function rubyPushContainer(symbols, ranges, lines, i, inert, kind, name) {
  const end = rubyBlockEnd(lines, i, inert)
  symbols.push({
    name,
    // module 更像命名空间容器，记为 type 以区别于 class
    kind: kind === 'module' ? 'type' : 'class',
    line: i + 1,
    endLine: end,
    exported: true,
  })
  if (end > i + 1) ranges.push({ name, end })
}

/**
 * 登记 Ruby attr_ 访问器的每个符号名（`attr_reader :a, :b`）。
 * @param {SymbolInfo[]} symbols - 符号输出数组。
 * @param {number} i - 声明行索引（0-based）。
 * @param {string} names - 逗号分隔的名字列表原文。
 */
function rubyPushAttrs(symbols, i, names) {
  for (const part of names.split(',')) {
    const nm = /:([A-Za-z_]\w*[?!=]?)/.exec(part)
    if (nm) {
      symbols.push({
        name: nm[1], kind: 'variable', line: i + 1, endLine: i + 1, exported: true,
      })
    }
  }
}

/**
 * 登记 Ruby def：在 class/module 范围内记为 method 并带 parent；
 * endless def（`def foo = expr`）止于本行，其余按块结束推导。
 * @param {SymbolInfo[]} symbols - 符号输出数组。
 * @param {Array<{name:string, end:number}>} ranges - 当前归属范围栈。
 * @param {string[]} lines - 代码行。
 * @param {number} i - 声明行索引（0-based）。
 * @param {boolean[]} inert - heredoc/=begin 块注释的惰性行标记。
 * @param {string} name - 方法名。
 */
function rubyPushDef(symbols, ranges, lines, i, inert, name) {
  const parent = ranges.length > 0 ? ranges[ranges.length - 1].name : undefined
  const endLine = isRubyEndlessDef(lines[i]) ? i + 1 : rubyBlockEnd(lines, i, inert)
  symbols.push({
    name,
    kind: parent ? 'method' : 'function',
    line: i + 1,
    endLine,
    exported: true,
    ...(parent ? { parent } : {}),
  })
}

/**
 * 登记 Ruby 常量（`FOO =` / `FOO ||=`）：记为 variable，便于检索入口配置。
 * @param {SymbolInfo[]} symbols - 符号输出数组。
 * @param {number} i - 声明行索引（0-based）。
 * @param {string} trimmed - 当前行去除首尾空白。
 */
function rubyPushConst(symbols, i, trimmed) {
  const cm = /^(?<name>[A-Z][A-Z0-9_]*)\s*(?:\|\||&&)?=/.exec(trimmed)
  if (cm) {
    symbols.push({
      name: cm.groups.name, kind: 'variable', line: i + 1, endLine: i + 1, exported: true,
    })
  }
}

function extractRuby(lines) {
  const symbols = []
  const inert = rubyInertLines(lines)
  /** @type {Array<{name:string, end:number}>} */
  const ranges = []
  for (let i = 0; i < lines.length; i++) {
    while (ranges.length > 0 && ranges[ranges.length - 1].end <= i) ranges.pop()
    // heredoc 内容与 =begin/=end 块注释不产出符号
    if (inert[i]) continue
    const trimmed = stripRubyComment(lines[i]).trim()
    if (trimmed === '' || trimmed === '__END__') continue

    // class Foo / class Foo < Bar / module A::B / class << self（后者不匹配）
    const tm = /^(?<kind>class|module)\s+(?<name>[A-Z]\w*(?:::[A-Z]\w*)*)/.exec(trimmed)
    if (tm) {
      rubyPushContainer(symbols, ranges, lines, i, inert, tm.groups.kind, tm.groups.name)
      continue
    }

    // attr_reader :a, :b / attr_accessor :x
    const am = /^attr_(?:reader|writer|accessor)\s+(?<names>.+)$/.exec(trimmed)
    if (am) {
      rubyPushAttrs(symbols, i, am.groups.names)
      continue
    }

    // def foo / def self.foo / def foo? / def foo=(v)
    const dm = /^def\s+(?:(?:self|[A-Z]\w*(?:::[A-Z]\w*)*)\.)?(?<name>[A-Za-z_]\w*[?!=]?)/.exec(trimmed)
    if (dm) {
      rubyPushDef(symbols, ranges, lines, i, inert, dm.groups.name)
      continue
    }

    // 常量（FOO = / FOO ||=）：记为 variable，便于检索入口配置
    rubyPushConst(symbols, i, trimmed)
  }
  return symbols
}

/** Swift 声明修饰符（含属性包装器与可见性）。 */
const SWIFT_MODIFIERS = '(?:(?:@\\w+(?:\\([^)]*\\))?|public|private|fileprivate|internal|open|final|static|class|override|mutating|nonmutating|required|convenience|indirect|dynamic|lazy|weak|unowned|nonisolated|async|throws|rethrows)\\s+)*'

/**
 * 登记 Swift 类型声明（class/struct/enum/protocol/actor）：protocol
 * 记为 interface、enum 记为 type、其余记为 class；extension 只作为
 * 方法归属范围推入 ranges，不产出类型符号。
 * @param {SymbolInfo[]} symbols - 符号输出数组。
 * @param {Array<{name:string, end:number}>} ranges - 当前归属范围栈。
 * @param {string[]} lines - 代码行。
 * @param {number} i - 声明行索引（0-based）。
 * @param {string} trimmed - 当前行去除首尾空白。
 * @param {string} kind - 声明种类。
 * @param {string} name - 类型名。
 */
function swiftPushType(symbols, ranges, lines, i, trimmed, kind, name) {
  const end = trimmed.includes('{') ? findBlockEnd(lines, i) : i + 1
  if (kind !== 'extension') {
    symbols.push({
      name,
      kind: kind === 'protocol' ? 'interface' : kind === 'enum' ? 'type' : 'class',
      line: i + 1,
      endLine: end,
      exported: !/\b(?:private|fileprivate)\b/.test(trimmed),
    })
  }
  if (end > i + 1) ranges.push({ name, end })
}

/**
 * 登记 Swift func：在类型/extension 范围内记为 method 并带 parent，
 * 否则记为 function。
 * @param {SymbolInfo[]} symbols - 符号输出数组。
 * @param {Array<{name:string, end:number}>} ranges - 当前归属范围栈。
 * @param {string[]} lines - 代码行。
 * @param {number} i - 声明行索引（0-based）。
 * @param {string} trimmed - 当前行去除首尾空白。
 * @param {string} name - 方法名。
 */
function swiftPushFunc(symbols, ranges, lines, i, trimmed, name) {
  const parent = ranges.length > 0 ? ranges[ranges.length - 1].name : undefined
  symbols.push({
    name,
    kind: parent ? 'method' : 'function',
    line: i + 1,
    endLine: trimmed.includes('{') ? findBlockEnd(lines, i) : i + 1,
    exported: !/\b(?:private|fileprivate)\b/.test(trimmed),
    ...(parent ? { parent } : {}),
  })
}

/**
 * 登记 Swift 初始化器（init / init? / init!）：构造器记为 method，
 * endLine 钳制在所属类型范围内；无归属范围时不登记。
 * @param {SymbolInfo[]} symbols - 符号输出数组。
 * @param {Array<{name:string, end:number}>} ranges - 当前归属范围栈。
 * @param {string[]} lines - 代码行。
 * @param {number} i - 声明行索引（0-based）。
 * @param {string} trimmed - 当前行去除首尾空白。
 */
function swiftPushInit(symbols, ranges, lines, i, trimmed) {
  const parent = ranges.length > 0 ? ranges[ranges.length - 1].name : undefined
  if (!parent) return
  symbols.push({
    name: 'init',
    kind: 'method',
    line: i + 1,
    endLine: trimmed.includes('{') ? Math.min(findBlockEnd(lines, i), ranges[ranges.length - 1].end) : i + 1,
    exported: !/\b(?:private|fileprivate)\b/.test(trimmed),
    parent,
  })
}

function extractSwift(lines) {
  const symbols = []
  /** @type {Array<{name:string, end:number}>} */
  const ranges = []
  for (let i = 0; i < lines.length; i++) {
    while (ranges.length > 0 && ranges[ranges.length - 1].end <= i) ranges.pop()
    const trimmed = lines[i].trim()
    if (trimmed === '' || trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) continue

    const tm = new RegExp(`^${SWIFT_MODIFIERS}(?<kind>class|struct|enum|protocol|extension|actor)\\s+(?!(?:func|var|let|subscript|init|typealias)\\b)(?<name>[A-Za-z_]\\w*)`).exec(trimmed)
    if (tm) {
      swiftPushType(symbols, ranges, lines, i, trimmed, tm.groups.kind, tm.groups.name)
      continue
    }

    const am = new RegExp(`^${SWIFT_MODIFIERS}typealias\\s+(?<name>[A-Za-z_]\\w*)`).exec(trimmed)
    if (am) {
      symbols.push({
        name: am.groups.name, kind: 'type', line: i + 1, endLine: i + 1,
        exported: !/\b(?:private|fileprivate)\b/.test(trimmed),
      })
      continue
    }

    const fm = new RegExp(`^${SWIFT_MODIFIERS}func\\s+(?<name>[A-Za-z_]\\w*)`).exec(trimmed)
    if (fm) {
      swiftPushFunc(symbols, ranges, lines, i, trimmed, fm.groups.name)
      continue
    }

    // 初始化器：init / init? / init!（构造器记为 method，与 Java/Kotlin 一致）
    const im = new RegExp(`^${SWIFT_MODIFIERS}init[?!]?\\s*(?:<[^>]*>)?\\s*\\(`).exec(trimmed)
    if (im) swiftPushInit(symbols, ranges, lines, i, trimmed)
  }
  return symbols
}

/** Scala 声明修饰符（含 `case class` 的 case 与可见性作用域）。 */
const SCALA_MODIFIERS = '(?:(?:private(?:\\[[^\\]]*\\])?|protected(?:\\[[^\\]]*\\])?|override|final|sealed|abstract|implicit|lazy|inline|opaque|open|case|transparent|infix|erased)\\s+)*'

/**
 * 计算一行 Scala 代码的缩进宽度（Tab 按 4 计）。
 * @param {string} line - 源码行。
 * @returns {number} 缩进字符数。
 */
function scalaIndentOf(line) {
  let n = 0
  for (const ch of line) {
    if (ch === ' ') n++
    else if (ch === '\t') n += 4
    else break
  }
  return n
}

/**
 * 计算 Scala 3 缩进体（无花括号）的结束行：下一个缩进不深于声明行的
 * 可执行行之前；跳过空行与注释。
 * @param {string[]} lines - 代码行。
 * @param {number} startIdx - 声明行索引（0-based）。
 * @returns {number} 块结束行（1-based；无缩进体时返回声明行）。
 */
function scalaIndentBlockEnd(lines, startIdx) {
  const startIndent = scalaIndentOf(lines[startIdx])
  let lastBody = startIdx + 1
  for (let j = startIdx + 1; j < lines.length; j++) {
    const trimmed = lines[j].trim()
    if (trimmed === '' || trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) continue
    if (scalaIndentOf(lines[j]) <= startIndent) return j
    lastBody = j + 1
  }
  return lastBody
}

/**
 * 从 Scala `extension (s: String)` 的接收者列表提取被扩展类型（首参数类型名）。
 * @param {string} recv - 括号内文本。
 * @returns {string} 类型名；无法识别返回 'extension'。
 */
function scalaExtensionType(recv) {
  const m = /:\s*([A-Za-z_][\w.]*)/.exec(recv)
  if (!m) return 'extension'
  const parts = m[1].split('.')
  return parts[parts.length - 1]
}

/**
 * 判定 `=` 是否为赋值式方法体的等号：排除 `==` / `!=` / `<=` / `>=` / `=>`。
 * @param {string} line - 当前行。
 * @param {number} k - 等号位置。
 * @returns {boolean} 独立赋值等号返回 true。
 */
function scalaIsAssignSign(line, k) {
  const prev = line[k - 1]
  const next = line[k + 1]
  return prev !== '=' && prev !== '!' && prev !== '<' && prev !== '>'
    && next !== '=' && next !== '>'
}

/**
 * 单行扫描：跟踪字符串状态与括号深度，返回首个顶层结束符位置
 * （花括号块 / 赋值等号 / 冒号），状态对象（st）跨行续接。
 * 只有顶层（参数列表之外）的符号才算结束符。
 * @param {string} line - 当前行。
 * @param {{depth:number, inString:boolean, escape:boolean}} st - 扫描状态（引用传递）。
 * @returns {{brace:number, assign:number, colon:number}} 结束符位置（-1=未命中）。
 */
function scalaScanTerminatorLine(line, st) {
  let brace = -1
  let assign = -1
  let colon = -1
  for (let k = 0; k < line.length; k++) {
    const ch = line[k]
    if (st.inString) {
      if (st.escape) st.escape = false
      else if (ch === '\\') st.escape = true
      else if (ch === '"') st.inString = false
      continue
    }
    if (ch === '"') { st.inString = true; continue }
    if (ch === '/' && line[k + 1] === '/') break
    if (ch === '(' || ch === '[') st.depth++
    else if (ch === ')' || ch === ']') st.depth = Math.max(0, st.depth - 1)
    else if (st.depth === 0) {
      if (ch === '{') { brace = k; break }
      if (ch === '=' && scalaIsAssignSign(line, k)) assign = k
      else if (ch === ':') colon = k
    }
  }
  return { brace, assign, colon }
}

/**
 * 声明头续行判定：括号未闭合，或行尾仍是声明延续符号
 * （`(`/`,`/`:`/`=` 或 `extends`/`with`/`implements`）。
 * @param {string} line - 当前行。
 * @param {number} depth - 当前括号深度。
 * @returns {boolean} 视为续行返回 true。
 */
function scalaHeaderContinues(line, depth) {
  if (depth > 0) return true
  const trimmed = line.trim()
  if (trimmed === '') return false
  return /[（(,:=]$/.test(trimmed) || /\b(?:extends|with|implements)$/.test(trimmed)
}

/**
 * 在 Scala 声明头中寻找跨行结束符：花括号块 `{`、表达式体 `=` 或
 * Scala 3 冒号模板 `:`。跟踪括号深度与字符串状态；只有顶层（参数列表
 * 之外）的符号才算结束符，默认参数里的 `=` 与类型里的 `:` 不会误判。
 * @param {string[]} lines - 代码行。
 * @param {number} startIdx - 声明行索引（0-based）。
 * @returns {{kind:'brace'|'assign'|'colon', index:number, rest?:string}|null}
 *   结束符位置；声明头在 40 行内未闭合返回 null。
 */
function scalaHeaderTerminator(lines, startIdx) {
  const st = { depth: 0, inString: false, escape: false }
  for (let j = startIdx; j < Math.min(lines.length, startIdx + 40); j++) {
    const line = lines[j]
    const found = scalaScanTerminatorLine(line, st)
    if (found.brace >= 0) return { kind: 'brace', index: j }
    if (found.assign >= 0) return { kind: 'assign', index: j, rest: line.slice(found.assign + 1) }
    if (found.colon >= 0 && /:\s*$/.test(line)) return { kind: 'colon', index: j }
    if (scalaHeaderContinues(line, st.depth)) continue
    break
  }
  return null
}

/**
 * 登记 Scala class/trait/object/enum 声明：解析可跨行的声明头，
 * 按花括号块或 Scala 3 冒号缩进体计算块结束行并推入 ranges。
 * @param {SymbolInfo[]} symbols - 符号输出数组。
 * @param {Array<{name:string, end:number}>} ranges - 当前归属范围栈。
 * @param {string[]} lines - 代码行。
 * @param {number} i - 声明行索引（0-based）。
 * @param {string} trimmed - 当前行去除首尾空白。
 * @param {string} kind - 声明种类（class/trait/object/enum）。
 * @param {string} name - 声明名。
 */
function scalaPushTypeDecl(symbols, ranges, lines, i, trimmed, kind, name) {
  const header = scalaHeaderTerminator(lines, i)
  const blockEnd = header?.kind === 'brace'
    ? findBlockEnd(lines, header.index)
    : header?.kind === 'colon' ? scalaIndentBlockEnd(lines, header.index) : i + 1
  symbols.push({
    name,
    kind: kind === 'trait' ? 'interface' : kind === 'enum' ? 'type' : 'class',
    line: i + 1,
    endLine: blockEnd,
    exported: !/\b(?:private|protected)\b/.test(trimmed),
  })
  if (blockEnd > i + 1) ranges.push({ name, end: blockEnd })
}

/**
 * 登记 Scala 3 extension 块的归属范围：不产出符号，仅把接收者类型名
 * 作为后续 def 的 parent 推入 ranges。
 * @param {Array<{name:string, end:number}>} ranges - 当前归属范围栈。
 * @param {string[]} lines - 代码行。
 * @param {number} i - extension 行索引（0-based）。
 * @param {string} trimmed - 当前行去除首尾空白。
 * @param {string} recv - 接收者参数文本。
 */
function scalaPushExtension(ranges, lines, i, trimmed, recv) {
  const blockEnd = trimmed.includes('{') ? findBlockEnd(lines, i) : scalaIndentBlockEnd(lines, i)
  if (blockEnd > i + 1) ranges.push({ name: scalaExtensionType(recv), end: blockEnd })
}

/**
 * 登记 Scala 3 given 实例：花括号体 / `with`-`=` 缩进体 / 单行赋值，
 * 匿名实例用类型名登记。
 * @param {SymbolInfo[]} symbols - 符号输出数组。
 * @param {Array<{name:string, end:number}>} ranges - 当前归属范围栈。
 * @param {string[]} lines - 代码行。
 * @param {number} i - given 行索引（0-based）。
 * @param {string} trimmed - 当前行去除首尾空白。
 * @param {string} givenName - 登记名（显式名或类型名末段）。
 */
function scalaPushGiven(symbols, ranges, lines, i, trimmed, givenName) {
  const blockEnd = trimmed.includes('{')
    ? findBlockEnd(lines, i)
    : /(?:with|=)\s*$/.test(trimmed) ? scalaIndentBlockEnd(lines, i) : i + 1
  symbols.push({
    name: givenName,
    kind: 'variable',
    line: i + 1,
    endLine: blockEnd,
    exported: !/\b(?:private|protected)\b/.test(trimmed),
  })
  if (blockEnd > i + 1) ranges.push({ name: givenName, end: blockEnd })
}

/**
 * 登记 Scala def：按声明头种类计算结束行（花括号体 / 表达式体 /
 * Scala 3 缩进体），在类或 given 范围内记为 method 并带 parent。
 * @param {SymbolInfo[]} symbols - 符号输出数组。
 * @param {Array<{name:string, end:number}>} ranges - 当前归属范围栈。
 * @param {string[]} lines - 代码行。
 * @param {number} i - def 行索引（0-based）。
 * @param {string} trimmed - 当前行去除首尾空白。
 * @param {string} name - 方法名。
 */
function scalaPushDef(symbols, ranges, lines, i, trimmed, name) {
  const parent = ranges.length > 0 ? ranges[ranges.length - 1].name : undefined
  // 花括号体 / 表达式体 / Scala 3 缩进体；声明头可跨行
  const header = scalaHeaderTerminator(lines, i)
  let endLine
  if (header?.kind === 'brace') endLine = findBlockEnd(lines, header.index)
  else if (header?.kind === 'assign') {
    endLine = String(header.rest ?? '').trim() === ''
      ? scalaIndentBlockEnd(lines, header.index)
      : header.index + 1
  } else {
    endLine = i + 1
  }
  symbols.push({
    name,
    kind: parent ? 'method' : 'function',
    line: i + 1,
    endLine,
    exported: !/\b(?:private|protected)\b/.test(trimmed),
    ...(parent ? { parent } : {}),
  })
}

/**
 * 提取 Scala 符号：class / case class / trait / object / enum / given 与 def。
 * object 记为 class（单例容器），trait 记为 interface，enum 记为 type，
 * given 实例记为 variable。支持 Scala 3 缩进语法：类型声明以 `:` 结尾、
 * def 以 `=` 结尾、extension/given 以缩进体书写时，按缩进推导块范围，
 * 使成员归属不再丢失。
 * @param {string[]} lines - 代码行。
 * @returns {SymbolInfo[]} 符号列表。
 */
function extractScala(lines) {
  const symbols = []
  /** @type {Array<{name:string, end:number}>} */
  const ranges = []
  for (let i = 0; i < lines.length; i++) {
    while (ranges.length > 0 && ranges[ranges.length - 1].end <= i) ranges.pop()
    const trimmed = lines[i].trim()
    if (trimmed === '' || trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) continue

    const tm = new RegExp(`^${SCALA_MODIFIERS}(?<kind>class|trait|object|enum)\\s+(?<name>[A-Za-z_]\\w*)`).exec(trimmed)
    if (tm) {
      // 花括号块 / Scala 3 冒号模板；声明头可跨行（参数逐行书写）
      scalaPushTypeDecl(symbols, ranges, lines, i, trimmed, tm.groups.kind, tm.groups.name)
      continue
    }

    // Scala 3 extension (s: String)：不产出符号，只作为方法归属范围
    const em = new RegExp(`^${SCALA_MODIFIERS}extension\\s*\\((?<recv>[^)]*)\\)`).exec(trimmed)
    if (em) {
      scalaPushExtension(ranges, lines, i, trimmed, em.groups.recv)
      continue
    }

    // Scala 3 given [Name]: Type with / 单行赋值：匿名实例用类型名登记
    const gm = new RegExp(`^${SCALA_MODIFIERS}given\\s+(?:(?<name>[A-Za-z_]\\w*)\\s*:\\s*)?(?<type>[A-Za-z_][\\w.]*)`).exec(trimmed)
    if (gm) {
      scalaPushGiven(symbols, ranges, lines, i, trimmed, gm.groups.name || gm.groups.type.split('.').pop())
      continue
    }

    const fm = new RegExp(`^${SCALA_MODIFIERS}def\\s+(?<name>[A-Za-z_$][\\w$]*)`).exec(trimmed)
    if (fm && fm.groups.name !== 'this') scalaPushDef(symbols, ranges, lines, i, trimmed, fm.groups.name)
  }
  return symbols
}

/** C/C++ 语句与运算符关键字：这些名字出现在 `(` 前时不是函数声明。 */
const CPP_KEYWORDS = new Set([
  'if', 'for', 'while', 'switch', 'catch', 'return', 'sizeof', 'new', 'delete',
  'throw', 'else', 'do', 'case', 'goto', 'co_await', 'co_return', 'co_yield',
  'static_assert', 'assert', 'defined', 'typedef', 'using', 'namespace',
  'template', 'operator', 'decltype', 'alignof', 'noexcept',
])

/** C/C++ 函数/方法名（可带函数限定 `Foo::bar`、析构 `~Foo`）。 */
const CPP_NAME = '(?:~?[A-Za-z_]\\w*)(?:::(?:~?[A-Za-z_]\\w*))*'

/**
 * 找出 C/C++ 声明头之后的第一个顶层 `{` 或 `;`。
 * 跟踪括号深度与字符串状态：默认参数里的 `{...}` 不算函数体起点；
 * 跨行参数列表（每行一个参数）也能正确跳到 `)` 之后的函数体。
 * @param {string[]} lines - 代码行。
 * @param {number} startIdx - 声明行索引（0-based）。
 * @returns {{kind:'brace'|'semi', index:number}|null} 终止符位置；
 *   60 行内未找到返回 null（视为无法解析，跳过）。
 */
function cppTerminator(lines, startIdx) {
  let depth = 0
  let inString = false
  let escape = false
  for (let j = startIdx; j < Math.min(lines.length, startIdx + 60); j++) {
    const line = lines[j]
    for (let k = 0; k < line.length; k++) {
      const ch = line[k]
      if (inString) {
        if (escape) escape = false
        else if (ch === '\\') escape = true
        else if (ch === '"') inString = false
        continue
      }
      if (ch === '"') { inString = true; continue }
      if (ch === '/' && line[k + 1] === '/') break
      if (ch === '(') depth++
      else if (ch === ')') depth = Math.max(0, depth - 1)
      else if (depth === 0 && ch === '{') return { kind: 'brace', index: j }
      else if (depth === 0 && ch === ';') return { kind: 'semi', index: j }
    }
    // 行末重置字符串状态：未闭合引号不应吞掉后续行
    inString = false
    escape = false
  }
  return null
}

/**
 * 去除 Elixir 行注释（`#`，但 `?#` 字符字面量与字符串内的 `#` 不算）。
 * 只做行级处理：多行 heredoc 内的 `#` 可能被误删，但只影响符号/块检测，
 * 不影响源码内容。
 * @param {string} line - 源码行。
 * @returns {string} 去注释后的行。
 */
function stripElixirComment(line) {
  let quote = ''
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (quote) {
      if (ch === '\\') { i++; continue }
      if (ch === quote) quote = ''
      continue
    }
    if (ch === '"' || ch === "'") { quote = ch; continue }
    if (ch === '#' && line[i - 1] !== '?') return line.slice(0, i)
  }
  return line
}

/**
 * 计算一行 Elixir 的 do/end 深度增量。
 * 块起始：`do`（排除 `do:` 关键字形式）与 `fn`；块结束：`end`。
 * 单行 `fn -> ... end` 与 `if x, do: y` 的增量为 0。
 * @param {string} line - 源码行。
 * @returns {number} 深度增量。
 */
function elixirBlockDelta(line) {
  const code = stripElixirComment(line)
  if (code.trim() === '') return 0
  const count = (re) => (code.match(re) ?? []).length
  return count(/(?<![\w.:@])fn\b/g)
    + count(/(?<![\w.:@])do\b(?!:)/g)
    - count(/(?<![\w.:@])end\b/g)
}

/**
 * 计算 Elixir 块（defmodule/def…do 或 fn）的结束行（1-based）。
 * 多行函数签名先向后找到 `do` 所在行作为块起点（最多 20 行）；
 * 单行 `do:` 形式直接返回声明行；`scan=false` 用于 defguard/defdelegate
 * 这类永不开启 do 块的声明（否则会把后续模块的 `do` 误当自己的块）。
 * @param {string[]} lines - 代码行。
 * @param {number} startIdx - 声明行索引（0-based）。
 * @param {boolean} [scan] - 是否向后寻找 `do`（默认 true）。
 * @returns {number} 结束行（1-based，含 `end`）。
 */
function elixirBlockEnd(lines, startIdx, scan = true) {
  if (!scan || /\bdo:/.test(stripElixirComment(lines[startIdx]))) return startIdx + 1
  let head = startIdx
  const limit = Math.min(lines.length - 1, startIdx + 20)
  while (head <= limit && !/(?<![\w.:@])do\b(?!:)/.test(stripElixirComment(lines[head]))) head++
  if (head > limit) return startIdx + 1
  let depth = 0
  for (let i = head; i < lines.length; i++) {
    depth += elixirBlockDelta(lines[i])
    if (depth <= 0) return i + 1
  }
  return lines.length
}

/**
 * 提取 Elixir 符号：defmodule（模块/结构体）、def/defp、defmacro(p)、
 * defguard(p)、defdelegate。
 * - 模块内函数记为 method 并带 parent（模块全名）；
 * - `defp` 等私有形式 exported=false；
 * - 多行签名按 `do` 所在行起算块范围；`do:` 单行形式只占一行。
 * @param {string[]} lines - 代码行。
 * @returns {SymbolInfo[]} 符号列表。
 */
function extractElixir(lines) {
  const symbols = []
  /** @type {Array<{name:string, end:number}>} */
  const ranges = []
  for (let i = 0; i < lines.length; i++) {
    while (ranges.length > 0 && ranges[ranges.length - 1].end <= i) ranges.pop()
    const code = stripElixirComment(lines[i]).trim()
    if (code === '') continue

    // defmodule MyApp.Accounts.User do
    const mm = /^defmodule\s+([A-Z][\w.]*)\s+do\b/.exec(code)
    if (mm) {
      // 嵌套 `defmodule Inner` 的真实模块名是 `Outer.Inner`（Elixir 语义）
      const outer = ranges.length > 0 ? ranges[ranges.length - 1].name : ''
      const name = outer && !mm[1].startsWith(`${outer}.`) ? `${outer}.${mm[1]}` : mm[1]
      const end = elixirBlockEnd(lines, i)
      symbols.push({
        name, kind: 'class', line: i + 1, endLine: end, exported: true,
      })
      if (end > i + 1) ranges.push({ name, end })
      continue
    }

    // def/defp/defmacro/defmacrop/defguard/defguardp/defdelegate name
    const fm = /^(defp?|defmacro(?:p)?|defguard(?:p)?|defdelegate)\s+([a-z_][\w!?]*)/.exec(code)
    if (fm) {
      const parent = ranges.length > 0 ? ranges[ranges.length - 1].name : undefined
      symbols.push({
        name: fm[2],
        kind: parent ? 'method' : 'function',
        line: i + 1,
        endLine: elixirBlockEnd(lines, i, fm[1] !== 'defguard' && fm[1] !== 'defguardp'
          && fm[1] !== 'defdelegate'),
        exported: fm[1] === 'def' || fm[1] === 'defmacro' || fm[1] === 'defguard'
          || fm[1] === 'defdelegate',
        ...(parent ? { parent } : {}),
      })
    }
  }
  return symbols
}

/**
 * 提取 Lua 的可解析代码行：去掉行注释 `--`，并把 `--[[ ... ]]` 块注释与
 * `[[ ... ]]` 长字符串替换为空（保留行数），避免其中的 `function`/`end`
 * 干扰块配平与符号识别。短字符串内的 `--` 不截断。
 * @param {string[]} lines - 源码行。
 * @returns {string[]} 等长的可解析代码行。
 */
function luaCodeLines(lines) {
  const out = []
  let longForm = 0 // 1 = 块注释，2 = 长字符串
  for (const raw of lines) {
    let code = ''
    let index = 0
    while (index < raw.length) {
      if (longForm !== 0) {
        const close = raw.indexOf(']]', index)
        if (close < 0) break
        longForm = 0
        index = close + 2
        continue
      }
      if (raw.startsWith('--[[', index)) { longForm = 1; index += 4; continue }
      if (raw.startsWith('--', index)) break
      if (raw.startsWith('[[', index)) { longForm = 2; index += 2; continue }
      const ch = raw[index]
      if (ch === '"' || ch === "'") {
        code += ch
        index++
        while (index < raw.length) {
          code += raw[index]
          if (raw[index] === '\\' && index + 1 < raw.length) {
            code += raw[index + 1]
            index += 2
            continue
          }
          if (raw[index] === ch) { index++; break }
          index++
        }
        continue
      }
      code += ch
      index++
    }
    out.push(code)
  }
  return out
}

/**
 * 计算一行 Lua 的块深度增量（function/if/for/while/do/repeat … end/until）。
 * `for`/`while` 自带的 `do` 不重复计数；`elseif` 不开启新块。
 * @param {string} code - 已去注释的代码行。
 * @returns {number} 深度增量。
 */
function luaBlockDelta(code) {
  if (!code.trim()) return 0
  const count = re => (code.match(re) ?? []).length
  const loops = count(/\b(for|while)\b/g)
  const dos = count(/\bdo\b/g)
  return count(/\bfunction\b/g) + count(/\bif\b/g) + loops
    + count(/\brepeat\b/g) + Math.max(0, dos - loops)
    - count(/\buntil\b/g) - count(/\bend\b/g)
}

/**
 * 计算 Lua 函数块的结束行（1-based，含 `end`）。
 * @param {string[]} codeLines - 已去注释的代码行。
 * @param {number} startIdx - 声明行索引（0-based）。
 * @returns {number} 结束行。
 */
function luaBlockEnd(codeLines, startIdx) {
  let depth = luaBlockDelta(codeLines[startIdx])
  if (depth <= 0) return startIdx + 1
  for (let i = startIdx + 1; i < codeLines.length; i++) {
    depth += luaBlockDelta(codeLines[i])
    if (depth <= 0) return i + 1
  }
  return codeLines.length
}

/**
 * 提取 Lua 符号：`function name` / `local function name`、`M.foo = function`
 * 以及模块级变量（`local M = {}`）。`M.foo` / `M:foo` 记为 method 并带
 * parent `M`；`local` 形式标记非导出；函数体内的局部变量不产出符号。
 * @param {string[]} lines - 代码行。
 * @returns {SymbolInfo[]} 符号列表。
 */
function extractLua(lines) {
  const codeLines = luaCodeLines(lines)
  const symbols = []
  /** @type {Array<{name:string, end:number}>} */
  const functionRanges = []
  for (let i = 0; i < codeLines.length; i++) {
    while (functionRanges.length > 0 && functionRanges[functionRanges.length - 1].end <= i) {
      functionRanges.pop()
    }
    const code = codeLines[i].trim()
    if (code === '') continue

    const fm = /^(local\s+)?function\s+([A-Za-z_]\w*(?:[.:][A-Za-z_]\w*)*)\s*\(/.exec(code)
    if (fm) {
      const raw = fm[2].replace(/:/g, '.')
      const dot = raw.lastIndexOf('.')
      const parent = dot > 0 ? raw.slice(0, dot) : undefined
      const end = luaBlockEnd(codeLines, i)
      symbols.push({
        name: dot > 0 ? raw.slice(dot + 1) : raw,
        kind: parent ? 'method' : 'function',
        line: i + 1,
        endLine: end,
        exported: !fm[1],
        ...(parent ? { parent } : {}),
      })
      if (end > i + 1) functionRanges.push({ name: raw, end })
      continue
    }

    const am = /^(local\s+)?([A-Za-z_]\w*(?:[.:][A-Za-z_]\w*)*)\s*=\s*function\b/.exec(code)
    if (am) {
      const raw = am[2].replace(/:/g, '.')
      const dot = raw.lastIndexOf('.')
      const parent = dot > 0 ? raw.slice(0, dot) : undefined
      const end = luaBlockEnd(codeLines, i)
      symbols.push({
        name: dot > 0 ? raw.slice(dot + 1) : raw,
        kind: parent ? 'method' : 'function',
        line: i + 1,
        endLine: end,
        exported: !am[1],
        ...(parent ? { parent } : {}),
      })
      if (end > i + 1) functionRanges.push({ name: raw, end })
      continue
    }

    // 函数体内的局部量不登记，避免每个临时变量都成为符号
    if (functionRanges.length > 0) continue
    const vm = /^(local\s+)?([A-Za-z_]\w*)\s*=(?!=)/.exec(code)
    if (vm) {
      symbols.push({
        name: vm[2], kind: 'variable', line: i + 1, endLine: i + 1, exported: !vm[1],
      })
    }
  }
  return symbols
}

/** Zig 关键字与内建值：禁止被误识别为声明名。 */
const ZIG_KEYWORDS = new Set([
  'if', 'for', 'while', 'switch', 'catch', 'return', 'break', 'continue',
  'defer', 'errdefer', 'try', 'orelse', 'and', 'or', 'not', 'null', 'true',
  'false', 'undefined', 'unreachable', 'fn', 'struct', 'enum', 'union',
  'opaque', 'test', 'comptime', 'inline', 'noinline', 'export', 'extern',
  'threadlocal', 'usingnamespace', 'const', 'var', 'pub', 'async', 'await',
  'suspend', 'resume', 'nosuspend', 'align', 'allowzero', 'volatile', 'packed',
])

/**
 * 提取 Zig 的可解析代码行：去掉 `//`（含 `///`、`//!`）注释，并把
 * 多行字符串行（`\\` 起始）的剩余内容清空。Zig 没有块注释，逐行即可；
 * 字符串/字符字面量内的 `//` 不截断。
 * @param {string[]} lines - 源码行。
 * @returns {string[]} 等长的可解析代码行。
 */
function zigCodeLines(lines) {
  const out = []
  for (const raw of lines) {
    let code = ''
    let quote = null
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i]
      if (quote) {
        code += ch
        if (ch === '\\' && i + 1 < raw.length) { code += raw[i + 1]; i++; continue }
        if (ch === quote) quote = null
        continue
      }
      if (ch === '/' && raw[i + 1] === '/') break
      // 多行字符串：`\\` 之后到行尾都是内容（不含引号语义）
      if (ch === '\\' && raw[i + 1] === '\\') break
      if (ch === '"' || ch === "'") { quote = ch; code += ch; continue }
      code += ch
    }
    out.push(code)
  }
  return out
}

/**
 * 计算一行 Zig 代码的花括号增量（字符串/字符字面量感知）。
 * @param {string} code - 已去注释的代码行。
 * @returns {number} `{` 为正、`}` 为负的净值。
 */
function zigBraceDelta(code) {
  let delta = 0
  let quote = null
  for (let i = 0; i < code.length; i++) {
    const ch = code[i]
    if (quote) {
      if (ch === '\\') { i++; continue }
      if (ch === quote) quote = null
      continue
    }
    if (ch === '"' || ch === "'") { quote = ch; continue }
    if (ch === '{') delta++
    else if (ch === '}') delta--
  }
  return delta
}

/**
 * 计算 Zig 声明的结束行：块体按花括号配平；在块开始前遇到 `;`
 * （`extern fn` 原型、单行常量）时返回该行。
 * @param {string[]} codeLines - 已去注释的代码行。
 * @param {number} startIdx - 声明行索引（0-based）。
 * @returns {number} 结束行（1-based）。
 */
function zigBlockEnd(codeLines, startIdx) {
  let depth = 0
  let opened = false
  for (let i = startIdx; i < codeLines.length; i++) {
    const line = codeLines[i]
    if (!opened) {
      const semi = line.indexOf(';')
      const brace = line.indexOf('{')
      if (semi >= 0 && (brace < 0 || semi < brace)) return i + 1
    }
    depth += zigBraceDelta(line)
    if (depth > 0) opened = true
    // 单行闭合块（`fn f() void {}` / `const T = struct {};`）
    if (!opened && line.includes('{')) return i + 1
    if (opened && depth <= 0) return i + 1
  }
  return codeLines.length
}

/**
 * Zig 变量/常量登记判定：私有模块别名（`const std = @import("std")`）
 * 不是业务符号；`pub const x = @import("x.zig")` 的再导出需要保留；
 * 关键字名排除。
 * @param {string} line - 当前行（已 trim）。
 * @param {RegExpExecArray} variable - varRe 的捕获组。
 * @param {boolean} exported - 是否 pub/export。
 * @returns {string|null} 可登记的符号名或 null。
 */
function zigVarEntry(line, variable, exported) {
  if (!variable) return null
  const isBinding = /=\s*@(?:import|cImport|This)\b/.test(line)
  const reexport = isBinding && exported && /=\s*@import\b/.test(line)
  if (isBinding && !reexport) return null
  if (ZIG_KEYWORDS.has(variable[1])) return null
  return variable[1]
}

/**
 * 弹出已离开函数体的容器帧：深度回到容器 bodyDepth 之上时逐帧出栈。
 * @param {Array<{name:string, bodyDepth:number}>} containers - 容器栈（引用传递）。
 * @param {number} depth - 当前行花括号深度。
 * @returns {void}
 */
function zigPopContainers(containers, depth) {
  while (containers.length > 0 && depth < containers[containers.length - 1].bodyDepth) {
    containers.pop()
  }
}

/**
 * 提取 Zig 符号。
 * - 顶层：`const Foo = struct/enum/union/opaque`（含 `extern`/`packed`/
 *   `union(enum)`）、`fn name`、`test "desc"`、`const/var name`；
 * - 容器内（struct/enum/union 体的一层）：成员 `fn` 记 method 并归属容器，
 *   嵌套类型与常量同样登记；函数体与 comptime 块内的局部量不登记；
 * - `pub` 决定导出；`export fn`（C ABI）视为导出；
 * - `@import`/`@cImport`/`@This` 绑定是模块别名而非业务符号，跳过。
 * @param {string[]} lines - 代码行。
 * @returns {SymbolInfo[]} 符号列表。
 */
function extractZig(lines) {
  const codeLines = zigCodeLines(lines)
  const symbols = []
  /** @type {Array<{name:string, bodyDepth:number}>} */
  const containers = []
  let depth = 0
  const typeRe = /^(?:pub\s+)?(?:const|var)\s+([A-Za-z_]\w*)\s*(?::[^=]+)?=\s*(?:extern\s+|packed\s+)*(struct|enum|union|opaque)\b/
  const fnRe = /^(?:pub\s+)?(?:(?:export|inline|noinline|threadlocal)\s+|extern\s+(?:"[^"]*"\s+)?)*fn\s+([A-Za-z_]\w*)\s*\(/
  const testRe = /^test\s+"([^"]*)"\s*\{/
  const varRe = /^(?:pub\s+)?(?:threadlocal\s+)?(?:const|var)\s+([A-Za-z_]\w*)\b/
  for (let i = 0; i < codeLines.length; i++) {
    zigPopContainers(containers, depth)
    const line = codeLines[i].trim()
    const container = containers[containers.length - 1]
    const atMember = container !== undefined && depth === container.bodyDepth
    if (line !== '' && (depth === 0 || atMember)) {
      const exported = /^pub\s+/.test(line) || /^export\s+fn\b/.test(line)
      const typeMatch = typeRe.exec(line)
      if (typeMatch) {
        const name = typeMatch[1]
        symbols.push({
          name,
          kind: 'class',
          line: i + 1,
          endLine: zigBlockEnd(codeLines, i),
          exported,
          ...(atMember ? { parent: container.name } : {}),
        })
        containers.push({ name, bodyDepth: depth + 1 })
        depth += zigBraceDelta(codeLines[i])
        continue
      }
      const test = depth === 0 ? testRe.exec(line) : null
      if (test) {
        const name = test[1].trim()
        if (name !== '') {
          symbols.push({
            name,
            kind: 'function',
            line: i + 1,
            endLine: zigBlockEnd(codeLines, i),
            exported: false,
          })
        }
        depth += zigBraceDelta(codeLines[i])
        continue
      }
      const fn = fnRe.exec(line)
      if (fn && !ZIG_KEYWORDS.has(fn[1])) {
        symbols.push({
          name: fn[1],
          kind: atMember ? 'method' : 'function',
          line: i + 1,
          endLine: zigBlockEnd(codeLines, i),
          exported,
          ...(atMember ? { parent: container.name } : {}),
        })
        depth += zigBraceDelta(codeLines[i])
        continue
      }
      // 私有模块别名不是业务符号（每个文件都有 const std = @import("std")）；
      // `pub const x = @import("x.zig")` 是对外再导出，检索/影响面需要看到它
      const variable = varRe.exec(line)
      const varName = zigVarEntry(line, variable, exported)
      if (variable && varName !== null) {
        symbols.push({
          name: varName,
          kind: 'variable',
          line: i + 1,
          endLine: i + 1,
          exported,
          ...(atMember ? { parent: container.name } : {}),
        })
        depth += zigBraceDelta(codeLines[i])
        continue
      }
    }
    depth += zigBraceDelta(codeLines[i])
  }
  return symbols
}

/**
 * 提取 Gleam 的可解析代码行：去掉 `//`（含 `////` 文档）注释，并把字符串
 * 字面量内容替换为空格（跨行字符串状态延续到下一行），避免其中的
 * `//`/`{`/`}` 干扰块配平。Gleam 没有块注释。
 * @param {string[]} lines - 源码行。
 * @returns {string[]} 等长的可解析代码行。
 */
function gleamCodeLines(lines) {
  const out = []
  let inString = false
  for (const raw of lines) {
    let code = ''
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i]
      if (inString) {
        if (ch === '\\') { i++; code += '  '; continue }
        if (ch === '"') { inString = false; code += '"'; continue }
        code += ' '
        continue
      }
      if (ch === '/' && raw[i + 1] === '/') break
      if (ch === '"') { inString = true; code += '"'; continue }
      code += ch
    }
    out.push(code)
  }
  return out
}

/**
 * 计算一行 Gleam 代码的花括号增量（字符串内容已清空）。
 * @param {string} code - 已去注释的代码行。
 * @returns {number} `{` 为正、`}` 为负的净值。
 */
function gleamBraceDelta(code) {
  let delta = 0
  for (const ch of code) {
    if (ch === '{') delta++
    else if (ch === '}') delta--
  }
  return delta
}

/**
 * 计算 Gleam 声明的结束行。函数体/类型体按花括号配平；无块体的类型别名
 * 与 `external` 声明由调用方标记为单行；单行闭合块返回声明行。
 * @param {string[]} codeLines - 已去注释的代码行。
 * @param {number} startIdx - 声明行索引（0-based）。
 * @param {boolean} singleLine - 是否无块体（类型别名 / external）。
 * @returns {number} 结束行（1-based）。
 */
function gleamBlockEnd(codeLines, startIdx, singleLine) {
  if (singleLine) return startIdx + 1
  let depth = 0
  let opened = false
  for (let i = startIdx; i < codeLines.length; i++) {
    depth += gleamBraceDelta(codeLines[i])
    if (depth > 0) opened = true
    if (!opened && codeLines[i].includes('{')) return i + 1
    if (opened && depth <= 0) return i + 1
  }
  return codeLines.length
}

/**
 * 提取 Gleam 符号：`type` / `opaque type` / `external type`（类型体）、
 * `type Name = ...`（别名，kind type）、`fn` / `external fn`、顶层 `const`。
 * Gleam 的类型体不能定义函数，因此只在花括号深度 0 识别顶层声明；
 * 函数体与 `case` 块内的 `let`/`fn` 不登记。
 * @param {string[]} lines - 代码行。
 * @returns {SymbolInfo[]} 符号列表。
 */
function extractGleam(lines) {
  const codeLines = gleamCodeLines(lines)
  const symbols = []
  const externalTypeRe = /^(?:pub\s+)?external\s+type\s+([A-Z][\w]*)\b/
  const typeRe = /^(?:pub\s+)?(?:opaque\s+)?type\s+([A-Z][\w]*)\b/
  const externalFnRe = /^(?:pub\s+)?external\s+fn\s+([a-z_][\w]*)\s*\(/
  const fnRe = /^(?:pub\s+)?fn\s+([a-z_][\w]*)\s*\(/
  const constRe = /^(?:pub\s+)?const\s+([a-z_][\w]*)\b/
  let depth = 0
  for (let i = 0; i < codeLines.length; i++) {
    const line = codeLines[i].trim()
    if (depth === 0 && line !== '') {
      const exported = /^pub\s+/.test(line)
      const externalType = externalTypeRe.exec(line)
      if (externalType) {
        symbols.push({
          name: externalType[1],
          kind: 'class',
          line: i + 1,
          endLine: i + 1,
          exported,
        })
        depth += gleamBraceDelta(codeLines[i])
        continue
      }
      const type = typeRe.exec(line)
      if (type) {
        const alias = !line.includes('{')
        symbols.push({
          name: type[1],
          kind: alias ? 'type' : 'class',
          line: i + 1,
          endLine: gleamBlockEnd(codeLines, i, alias),
          exported,
        })
        depth += gleamBraceDelta(codeLines[i])
        continue
      }
      const externalFn = externalFnRe.exec(line)
      if (externalFn) {
        symbols.push({
          name: externalFn[1],
          kind: 'function',
          line: i + 1,
          endLine: i + 1,
          exported,
        })
        depth += gleamBraceDelta(codeLines[i])
        continue
      }
      const fn = fnRe.exec(line)
      if (fn) {
        symbols.push({
          name: fn[1],
          kind: 'function',
          line: i + 1,
          endLine: gleamBlockEnd(codeLines, i, false),
          exported,
        })
        depth += gleamBraceDelta(codeLines[i])
        continue
      }
      const constant = constRe.exec(line)
      if (constant) {
        symbols.push({
          name: constant[1],
          kind: 'variable',
          line: i + 1,
          endLine: i + 1,
          exported,
        })
      }
    }
    depth += gleamBraceDelta(codeLines[i])
  }
  return symbols
}

/**
/**
 * 判定该行是否为 heredoc 结束行（`<<-` 规则允许前导制表符）。
 * @param {string} raw - 当前行。
 * @param {{delim:string, stripTabs:boolean}} heredoc - heredoc 上下文。
 * @returns {boolean} 结束行返回 true。
 */
function shellHeredocEnded(raw, heredoc) {
  const candidate = heredoc.stripTabs ? raw.replace(/^\t+/, '') : raw
  return candidate.trimEnd() === heredoc.delim
}

/**
 * 识别行内 heredoc 重定向 `<<DELIM` / `<<-DELIM`（可带引号修饰）。
 * @param {string} raw - 当前行。
 * @param {number} i - 首个 `<` 的位置。
 * @param {boolean} atLineEnd - 引号上下文：要求重定向后直至行尾
 *   （避免把字符串中段的 `<<` 文本误判为重定向）。
 * @returns {{delim:string, stripTabs:boolean, matched:string}|null}
 *   heredoc 上下文片段（含匹配文本）；未命中返回 null。
 */
function shellHeredocStart(raw, i, atLineEnd) {
  const tail = atLineEnd ? '[ \\t]*$' : ''
  const m = new RegExp(`^<<(-)?\\s*(['"]?)([\\w.-]+)\\2${tail}`).exec(raw.slice(i))
  if (!m) return null
  return { delim: m[3], stripTabs: Boolean(m[1]), matched: m[0] }
}

/**
 * 引号上下文的行段扫描：保留字符串内容到 code，掩码行以空格替换。
 * 转义仅双引号内生效（行尾 `\\` 续接由跨行 quote 状态承担）；识别
 * 行尾 heredoc 重定向——命令替换嵌套形态 `"$("${PY}" … <<'PY'` 的
 * `<<` 出现在奇数引号之后，若不识别会把整段 heredoc 正文当成跨行
 * 字符串，正文中任何引号对都会切换状态、把引号之间的代码泄漏成
 * Shell 调用点。heredoc 起始时挂起引号状态（结束行恢复）。
 * @param {string} raw - 当前行。
 * @param {number} start - 段起始位置。
 * @param {string} quote - 当前引号字符。
 * @returns {{code:string, masked:string, nextI:number, quote:string|null,
 *   heredoc:object|null}} 段结果与行内状态。
 */
function shellScanQuoted(raw, start, quote) {
  let code = ''
  let masked = ''
  let i = start
  let heredoc = null
  while (i < raw.length) {
    const ch = raw[i]
    code += ch
    if (ch === '\\' && quote === '"' && i + 1 < raw.length) {
      code += raw[i + 1]
      masked += '  '
      i += 2
      continue
    }
    if (ch === '<' && raw[i + 1] === '<' && raw[i + 2] !== '<') {
      const hd = shellHeredocStart(raw, i, true)
      if (hd) {
        heredoc = { delim: hd.delim, stripTabs: hd.stripTabs, quote }
        code += hd.matched.slice(1)
        masked += hd.matched
        i += hd.matched.length - 1
        return { code, masked, nextI: i + 1, quote: null, heredoc }
      }
    }
    if (ch === quote) {
      masked += ch
      return { code, masked, nextI: i + 1, quote: null, heredoc }
    }
    masked += ' '
    i++
  }
  return { code, masked, nextI: i, quote, heredoc }
}

/**
 * 代码上下文的行段扫描：`#` 注释（仅行首或空白/分隔符之后——
 * `${x#p}` 与 `foo#bar` 不是）、引号开启、heredoc 重定向起始
 * （`<<DELIM` 后行尾残余仍按代码续扫）、普通字符累积。
 * @param {string} raw - 当前行。
 * @param {number} start - 段起始位置。
 * @returns {{code:string, masked:string, nextI:number, quote:string|null,
 *   heredoc:object|null}} 段结果与行内状态。
 */
function shellScanCodeMode(raw, start) {
  let code = ''
  let masked = ''
  let i = start
  let quote = null
  let heredoc = null
  while (i < raw.length) {
    const ch = raw[i]
    // `#` 仅在行首或空白/分隔符之后才是注释（`${x#p}` 与 `foo#bar` 不是）
    if (ch === '#' && (i === 0 || /\s|;|&|\||\(/.test(raw[i - 1]))) {
      return { code, masked, nextI: raw.length, quote, heredoc }
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      code += ch
      masked += ch
      return { code, masked, nextI: i + 1, quote, heredoc }
    }
    if (ch === '<' && raw[i + 1] === '<' && raw[i + 2] !== '<') {
      const hd = shellHeredocStart(raw, i, false)
      if (hd) {
        heredoc = { delim: hd.delim, stripTabs: hd.stripTabs, quote }
        code += hd.matched
        masked += hd.matched
        i += hd.matched.length
        continue
      }
    }
    code += ch
    masked += ch
    i++
  }
  return { code, masked, nextI: raw.length, quote, heredoc }
}

/**
 * 扫描 Shell 源码行：去除 `#` 注释，屏蔽 heredoc 内容，并分别返回
 * "保留字符串内容的代码行"（依赖提取读取路径）与"字符串内容替换为空格的
 * 掩码行"（符号匹配与花括号配平）。引号状态跨行延续（Shell 字符串可跨行）。
 * heredoc 结束行按 `<<-` 规则允许前导制表符。命令替换嵌套形态
 * （`out="$("${PY}" - args <<'PY' … PY\n)"`）里 `<<` 出现在奇数引号之后：
 * heredoc 起始时保存并挂起引号状态，结束行恢复，使外层双引号正确跨越
 * heredoc 而正文被整体屏蔽。
 * @param {string[]} lines - 源码行。
 * @returns {Array<{code:string, masked:string}>} 等长的代码行/掩码行。
 */
export function shellScan(lines) {
  const out = []
  let quote = null
  let heredoc = null
  for (const raw of lines) {
    if (heredoc) {
      // 恢复合并前的引号状态：`"$("${PY}" … <<'PY' … PY\n)"` 里外层双引号
      // 跨越 heredoc，闭合发生在 heredoc 之后的 `)"` 上
      if (shellHeredocEnded(raw, heredoc)) { quote = heredoc.quote; heredoc = null }
      out.push({ code: '', masked: '' })
      continue
    }
    let code = ''
    let masked = ''
    let i = 0
    while (i < raw.length) {
      if (quote) {
        const seg = shellScanQuoted(raw, i, quote)
        code += seg.code
        masked += seg.masked
        quote = seg.quote
        if (seg.heredoc) { heredoc = seg.heredoc; break }
        i = seg.nextI
      } else {
        const seg = shellScanCodeMode(raw, i)
        code += seg.code
        masked += seg.masked
        // 同行可能同时开启引号与 heredoc（`$PY - <<'EOF' || fail "…"`）：
        // 两个状态都要携带——heredoc 存活后下一行即进入整体屏蔽，
        // 结束行再以 heredoc.quote 恢复引号状态
        if (seg.quote) { quote = seg.quote; if (seg.heredoc) heredoc = seg.heredoc; i = seg.nextI; continue }
        if (seg.heredoc) { heredoc = seg.heredoc; break }
        i = seg.nextI
      }
    }
    out.push({ code, masked })
  }
  return out
}

/**
 * 计算一行 Shell 代码的花括号增量：`${...}` 参数扩展整体跳过，
 * 不参与块配平（否则单个 `${x}` 会让块提前结束）。
 * @param {string} masked - 已屏蔽字符串/注释的代码行。
 * @returns {number} `{` 为正、`}` 为负的净值。
 */
function shellBraceDelta(masked) {
  let delta = 0
  for (let i = 0; i < masked.length; i++) {
    if (masked[i] === '$' && masked[i + 1] === '{') {
      let depth = 0
      for (; i < masked.length; i++) {
        if (masked[i] === '{') depth++
        else if (masked[i] === '}') {
          depth--
          if (depth === 0) break
        }
      }
      continue
    }
    if (masked[i] === '{') delta++
    else if (masked[i] === '}') delta--
  }
  return delta
}

/**
 * 计算 Shell 函数块的结束行：按花括号配平；声明行无 `{` 时继续向后
 * 查找（`function foo` 换行写 `{`）。找不到块体时返回声明行。
 * @param {string[]} maskedLines - 掩码代码行。
 * @param {number} startIdx - 声明行索引（0-based）。
 * @returns {number} 结束行（1-based）。
 */
function shellBlockEnd(maskedLines, startIdx) {
  let depth = 0
  let opened = false
  for (let i = startIdx; i < maskedLines.length; i++) {
    depth += shellBraceDelta(maskedLines[i])
    if (depth > 0) opened = true
    if (opened && depth <= 0) return i + 1
  }
  return opened ? maskedLines.length : startIdx + 1
}

/**
 * 提取 Shell 符号：函数定义（`function foo`、`function foo()`、`foo() {`）
 * 与显式公开变量（`export` / `readonly` / `declare` / `typeset` 带赋值）。
 * 只在函数体外的顶层识别；普通赋值与 `local` 不登记，避免脚本临时变量
 * 淹没符号表。Shell 没有可见性关键字，函数与显式声明统一视为导出。
 * @param {string[]} lines - 代码行。
 * @returns {SymbolInfo[]} 符号列表。
 */
function extractShell(lines) {
  const rows = shellScan(lines)
  const maskedLines = rows.map(row => row.masked)
  const symbols = []
  const fnRe = /^(?:function\s+)?([A-Za-z_][\w-]*)\s*(?:\(\s*\))?\s*\{/
  const bareFnRe = /^function\s+([A-Za-z_][\w-]*)\s*(?:\(\s*\))?\s*$/
  const exportRe = /^(?:export|readonly)\s+([A-Za-z_]\w*)=/
  const declareRe = /^(?:declare|typeset)\s+(?:-[A-Za-z]+\s+)*([A-Za-z_]\w*)=/
  let depth = 0
  for (let i = 0; i < maskedLines.length; i++) {
    const line = maskedLines[i].trim()
    if (depth === 0 && line !== '') {
      const fn = fnRe.exec(line)
      const bare = fn ? null : bareFnRe.exec(line)
      if (fn || bare) {
        symbols.push({
          name: (fn ?? bare)[1],
          kind: 'function',
          line: i + 1,
          endLine: shellBlockEnd(maskedLines, i),
          exported: true,
        })
        depth += shellBraceDelta(maskedLines[i])
        continue
      }
      const variable = exportRe.exec(line) ?? declareRe.exec(line)
      if (variable) {
        symbols.push({
          name: variable[1],
          kind: 'variable',
          line: i + 1,
          endLine: i + 1,
          exported: true,
        })
      }
    }
    depth += shellBraceDelta(maskedLines[i])
  }
  return symbols
}

/**
 * 提取 R 的可解析代码行：去掉 `#` 注释（字符串内的 `#` 不截断），并把
 * 字符串内容替换为空格。R 字符串不允许跨行（未闭合即语法错误），逐行即可。
 * @param {string[]} lines - 源码行。
 * @returns {string[]} 等长的可解析代码行。
 */
function rCodeLines(lines) {
  const out = []
  for (const raw of lines) {
    let code = ''
    let quote = null
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i]
      if (quote) {
        if (ch === '\\' && i + 1 < raw.length) { code += '  '; i++; continue }
        if (ch === quote) { quote = null; code += ch; continue }
        code += ' '
        continue
      }
      if (ch === '#') break
      if (ch === '"' || ch === "'") { quote = ch; code += ch; continue }
      code += ch
    }
    out.push(code)
  }
  return out
}

/**
 * 计算一行 R 代码的花括号增量（字符串内容已清空）。
 * @param {string} code - 已去注释的代码行。
 * @returns {number} `{` 为正、`}` 为负的净值。
 */
function rBraceDelta(code) {
  let delta = 0
  for (const ch of code) {
    if (ch === '{') delta++
    else if (ch === '}') delta--
  }
  return delta
}

/**
 * 计算 R 花括号块的结束行（函数体/控制流块）。
 * @param {string[]} codeLines - 已去注释的代码行。
 * @param {number} startIdx - 起始行索引（0-based）。
 * @returns {number} 结束行（1-based）。
 */
function rBlockEnd(codeLines, startIdx) {
  let depth = 0
  let opened = false
  for (let i = startIdx; i < codeLines.length; i++) {
    depth += rBraceDelta(codeLines[i])
    if (depth > 0) opened = true
    if (!opened && codeLines[i].includes('{')) return i + 1
    if (opened && depth <= 0) return i + 1
  }
  return opened ? codeLines.length : startIdx + 1
}

/**
 * 计算 R 函数声明的结束行：先定位参数列表的闭合 `)`，再看其后（或下一
 * 非空行）是否有块体 `{`；没有块体时按单行表达式体返回 `)` 所在行。
 * @param {string[]} codeLines - 已去注释的代码行。
 * @param {number} startIdx - 声明行索引（0-based）。
 * @returns {number} 结束行（1-based）。
 */
function rFunctionEnd(codeLines, startIdx) {
  if (codeLines[startIdx].includes('{')) return rBlockEnd(codeLines, startIdx)
  let depth = 0
  let opened = false
  let closeLine = startIdx
  const limit = Math.min(codeLines.length, startIdx + 50)
  for (let i = startIdx; i < limit; i++) {
    for (const ch of codeLines[i]) {
      if (ch === '(') { depth++; opened = true }
      else if (ch === ')') depth--
    }
    closeLine = i
    if (opened && depth <= 0) break
  }
  if (codeLines[closeLine].includes('{')) return rBlockEnd(codeLines, closeLine)
  let next = closeLine + 1
  while (next < codeLines.length && codeLines[next].trim() === '') next++
  if (next < codeLines.length && codeLines[next].trim().startsWith('{')) {
    return rBlockEnd(codeLines, next)
  }
  return closeLine + 1
}

/**
 * 计算 R 调用（`R6Class(...)` / `setClass(...)`）的圆括号结束行。
 * @param {string[]} codeLines - 已去注释的代码行。
 * @param {number} startIdx - 声明行索引（0-based）。
 * @returns {number} 结束行（1-based）。
 */
function rParenEnd(codeLines, startIdx) {
  let depth = 0
  let opened = false
  for (let i = startIdx; i < codeLines.length; i++) {
    for (const ch of codeLines[i]) {
      if (ch === '(') { depth++; opened = true }
      else if (ch === ')') depth--
    }
    if (opened && depth <= 0) return i + 1
  }
  return opened ? codeLines.length : startIdx + 1
}

/** R 顶层函数赋值：`name <- function(` / `name <<- function(` / `name = function(` */
const R_FN_ASSIGN_RE = /^([A-Za-z_.][\w.]*)\s*(?:<<-|<-|=)\s*function\s*\(/
/** R S4 / R6 类声明：setClass("Name" / setRefClass( / R6Class("Name" */
const R_CLASS_DECL_RE = /(?:setClass|setRefClass|R6Class)\s*\(\s*["']([A-Za-z_.][\w.]*)["']/
/** R S4 泛型声明：setGeneric("Name" */
const R_GENERIC_RE = /setGeneric\s*\(\s*["']([A-Za-z_.][\w.]*)["']/
/** R S4 方法：setMethod("name", "Class" / signature("Class" / c("Class" */
const R_S4_METHOD_RE = /setMethod\s*\(\s*["']([A-Za-z_.][\w.]*)["']\s*,\s*(?:signature\s*\(\s*|c\s*\(\s*)?["']([A-Za-z_.][\w.]*)["']/
/** R6/S4 类调用体内的方法赋值：`initialize = function(` */
const R_CLASS_METHOD_RE = /^([A-Za-z_.][\w.]*)\s*=\s*function\s*\(/

/**
 * 登记 R6/S4 类调用体内的方法（`initialize = function(...)`）：归属类名，
 * 不当作顶层函数。命中时写入 symbols 与 methodEnds（方法体结束行），
 * 让主循环跳过方法体内部的赋值。
 * @param {SymbolInfo[]} symbols - 符号输出数组。
 * @param {string[]} codeLines - 已去注释与字符串内容的代码行。
 * @param {number} i - 当前行索引（0-based）。
 * @param {Array<{name:string, end:number}>} classRanges - 当前类范围栈。
 * @param {number[]} methodEnds - 已登记方法的结束行栈。
 * @returns {boolean} 命中类内方法赋值返回 true。
 */
function rPushClassMethod(symbols, codeLines, i, classRanges, methodEnds) {
  if (classRanges.length === 0 || methodEnds.length !== 0) return false
  const method = R_CLASS_METHOD_RE.exec(codeLines[i].trim())
  if (!method) return false
  const end = rFunctionEnd(codeLines, i)
  symbols.push({
    name: method[1],
    kind: 'method',
    line: i + 1,
    endLine: end,
    exported: false,
    parent: classRanges[classRanges.length - 1].name,
  })
  if (end > i + 1) methodEnds.push(end)
  return true
}

/**
 * 登记 R 顶层声明：函数赋值、S4/R6 类（同时推入 classRanges）、
 * S4 泛型与 S4 方法。类名在字符串字面量里，故 classRe/genericRe/
 * s4MethodRe 读原始行（注释行 codeLines 为空，已被前置空行检查排除）。
 * @param {SymbolInfo[]} symbols - 符号输出数组。
 * @param {string[]} codeLines - 已去注释与字符串内容的代码行。
 * @param {string[]} lines - 原始代码行。
 * @param {number} i - 当前行索引（0-based）。
 * @param {Array<{name:string, end:number}>} classRanges - 当前类范围栈。
 * @param {number} depth - 当前顶层花括号深度。
 * @returns {boolean} 命中任一顶层声明返回 true。
 */
function rPushTopLevelDecl(symbols, codeLines, lines, i, classRanges, depth) {
  if (classRanges.length !== 0 || depth !== 0) return false
  const line = codeLines[i].trim()
  if (line === '') return false
  const fn = R_FN_ASSIGN_RE.exec(line)
  if (fn) {
    symbols.push({
      name: fn[1],
      kind: 'function',
      line: i + 1,
      endLine: rFunctionEnd(codeLines, i),
      exported: !fn[1].startsWith('.'),
    })
    return true
  }
  const cls = R_CLASS_DECL_RE.exec(lines[i])
  if (cls) {
    const end = rParenEnd(codeLines, i)
    symbols.push({
      name: cls[1],
      kind: 'class',
      line: i + 1,
      endLine: end,
      exported: !cls[1].startsWith('.'),
    })
    classRanges.push({ name: cls[1], end })
    return true
  }
  const generic = R_GENERIC_RE.exec(lines[i])
  if (generic) {
    symbols.push({
      name: generic[1],
      kind: 'function',
      line: i + 1,
      endLine: rParenEnd(codeLines, i),
      exported: !generic[1].startsWith('.'),
    })
    return true
  }
  const s4Method = R_S4_METHOD_RE.exec(lines[i])
  if (s4Method) {
    symbols.push({
      name: s4Method[1],
      kind: 'method',
      line: i + 1,
      endLine: rParenEnd(codeLines, i),
      exported: false,
      parent: s4Method[2],
    })
    return true
  }
  return false
}

/**
 * 提取 R 符号：`name <- function(...)` / `name = function(...)`（含
 * `<<-`）与 `setClass("Name", ...)` / `R6Class("Name", ...)` 类声明。
 * 函数体与类调用内部的嵌套函数不登记；普通赋值不登记（R 脚本顶层
 * 常量数量大，登记会淹没符号表）；`.` 前缀按 R 约定标记非导出。
 * @param {string[]} lines - 代码行。
 * @returns {SymbolInfo[]} 符号列表。
 */
function extractR(lines) {
  const codeLines = rCodeLines(lines)
  const symbols = []
  /** @type {Array<{name:string, end:number}>} 类调用范围 */
  const classRanges = []
  /** @type {number[]} 已登记方法的结束行（跳过方法体内部的赋值） */
  const methodEnds = []
  let depth = 0
  for (let i = 0; i < codeLines.length; i++) {
    while (classRanges.length > 0 && classRanges[classRanges.length - 1].end <= i + 1) {
      classRanges.pop()
    }
    while (methodEnds.length > 0 && methodEnds[methodEnds.length - 1] <= i + 1) {
      methodEnds.pop()
    }
    const inClass = classRanges.length > 0
    if (inClass && rPushClassMethod(symbols, codeLines, i, classRanges, methodEnds)) {
      depth += rBraceDelta(codeLines[i])
      continue
    }
    if (!inClass && rPushTopLevelDecl(symbols, codeLines, lines, i, classRanges, depth)) {
      depth += rBraceDelta(codeLines[i])
      continue
    }
    depth += rBraceDelta(codeLines[i])
  }
  return symbols
}

/**
 * 可嵌套块注释段掩码（Julia `#= … =#` / Nim `#[ … ]#` 通用）：开符计深、
 * 闭符计浅，深度归零即交还调用方续扫代码模式。块注释内容只累加 masked
 * （code 视图不收——依赖提取不读块注释，两语言原实现即如此）。
 * @param {string} raw - 当前行。
 * @param {number} i - 段起始下标。
 * @param {number} blockDepth - 进入段时的块注释深度（> 0）。
 * @param {string} open - 块注释开符（2 字符）。
 * @param {string} close - 块注释闭符（2 字符）。
 * @returns {{nextI:number, masked:string, blockDepth:number}} 段结果与剩余深度。
 */
function maskNestedBlock(raw, i, blockDepth, open, close) {
  let masked = ''
  while (i < raw.length && blockDepth > 0) {
    if (raw.startsWith(open, i)) { blockDepth++; i += open.length; masked += '  '; continue }
    if (raw.startsWith(close, i)) { blockDepth--; i += close.length; masked += '  '; continue }
    masked += ' '
    i++
  }
  return { nextI: i, masked, blockDepth }
}

/**
 * 三引号字符串段扫描（Julia/Nim 通用）：内容保留原文于 code、masked 置空，
 * 直到闭合的 `"""`。
 * @param {string} raw - 当前行。
 * @param {number} i - 段起始下标。
 * @returns {{nextI:number, code:string, masked:string, closed:boolean}} 段结果。
 */
function maskTripleQuote(raw, i) {
  let code = ''
  let masked = ''
  while (i < raw.length) {
    if (raw.startsWith('"""', i)) return { nextI: i + 3, code: code + '"""', masked: masked + '   ', closed: true }
    code += raw[i]
    masked += ' '
    i++
  }
  return { nextI: i, code, masked, closed: false }
}

/**
 * 普通字符串段扫描（Julia/Nim 通用）：反斜杠转义成对跳过（code 保留原文、
 * masked 置空），未转义闭引号结束（闭引号字符保留进 masked，与两语言
 * 原实现的配平口径一致）。
 * @param {string} raw - 当前行。
 * @param {number} i - 开引号后一位置。
 * @param {string} quote - 引号字符（`"` 或 `'`）。
 * @returns {{nextI:number, code:string, masked:string, closed:boolean}} 段结果。
 */
function maskQuote(raw, i, quote) {
  let code = ''
  let masked = ''
  while (i < raw.length) {
    const ch = raw[i]
    code += ch
    if (ch === '\\' && i + 1 < raw.length) {
      code += raw[i + 1]
      masked += '  '
      i += 2
      continue
    }
    if (ch === quote) return { nextI: i + 1, code, masked: masked + ch, closed: true }
    masked += ' '
    i++
  }
  return { nextI: i, code, masked, closed: false }
}

/**
 * 代码模式段扫描（Julia/Nim 通用）：blockOpen 开块注释、`#` 行注释截断、
 * `"""`/`"`/`'` 开字符串；返回段双视图与切换目标模式。
 * @param {string} raw - 当前行。
 * @param {number} i - 段起始下标。
 * @param {string} blockOpen - 块注释开符（2 字符，`#=` 或 `#[`）。
 * @returns {{nextI:number, code:string, masked:string,
 *   mode:'code'|'comment'|'block'|'triple'|'quote', quoteChar?:string}} 段结果。
 */
function maskCodeMode(raw, i, blockOpen) {
  let code = ''
  let masked = ''
  while (i < raw.length) {
    const ch = raw[i]
    if (raw.startsWith(blockOpen, i)) return { nextI: i + 2, code, masked: masked + '  ', mode: 'block' }
    if (ch === '#') return { nextI: raw.length, code, masked, mode: 'comment' }
    if (raw.startsWith('"""', i)) return { nextI: i + 3, code: code + '"""', masked: masked + '   ', mode: 'triple' }
    if (ch === '"' || ch === "'") return { nextI: i + 1, code: code + ch, masked: masked + ch, mode: 'quote', quoteChar: ch }
    code += ch
    masked += ch
    i++
  }
  return { nextI: i, code, masked, mode: 'code' }
}

/**
 * 扫描 Julia 源码行：去除 `#` 行注释与可嵌套的 `#= … =#` 块注释，
 * 并把字符串内容（含跨行 `"` 与三引号 `"""`）替换为空格。返回保留字符串
 * 内容的 `code` 与掩码行 `masked`（列位置对齐），依赖提取读路径用前者。
 * @param {string[]} lines - 源码行。
 * @returns {Array<{code:string, masked:string}>} 代码行/掩码行。
 */
export function juliaScan(lines) {
  const out = []
  let blockDepth = 0
  /** @type {string|null} */
  let quote = null
  for (const raw of lines) {
    let code = ''
    let masked = ''
    let i = 0
    while (i < raw.length) {
      if (blockDepth > 0) {
        const seg = maskNestedBlock(raw, i, blockDepth, '#=', '=#')
        masked += seg.masked
        blockDepth = seg.blockDepth
        i = seg.nextI
      } else if (quote === '"""') {
        const seg = maskTripleQuote(raw, i)
        code += seg.code
        masked += seg.masked
        quote = seg.closed ? null : quote
        i = seg.nextI
      } else if (quote) {
        const seg = maskQuote(raw, i, quote)
        code += seg.code
        masked += seg.masked
        quote = seg.closed ? null : quote
        i = seg.nextI
      } else {
        const seg = maskCodeMode(raw, i, '#=')
        code += seg.code
        masked += seg.masked
        i = seg.nextI
        if (seg.mode === 'block') blockDepth = 1
        else if (seg.mode === 'triple') quote = '"""'
        else if (seg.mode === 'quote') quote = seg.quoteChar
      }
    }
    out.push({ code, masked })
  }
  return out
}

/**
 * 计算一行 Julia 代码的块深度增量。
 * - `function`/`begin`/`let`/`try`/`quote` 与 `do`（行内）都开块；
 * - `struct`/`mutable struct`/`module`/`baremodule`/`macro`/`if`/`for`/
 *   `while` 只在行首开块（`[... for ...]` 推导式不开块）；
 * - `abstract type … end` / `primitive type … end` 为单行，整行不计；
 * - `end` 仅在行首/空白/分号之后计数，`a[end]` 与 `x.end` 不计。
 * @param {string} masked - 已屏蔽字符串/注释的代码行。
 * @returns {number} 深度增量。
 */
function juliaBlockDelta(masked) {
  const trimmed = masked.trim()
  if (trimmed === '') return 0
  if (/^(?:abstract|primitive)\s+type\b/.test(trimmed)) return 0
  let delta = (masked.match(/\b(?:function|begin|let|try|quote)\b/g) ?? []).length
  if (/^(?:\w+(?:\.\w+)*\.)?@\w+\s+(?:(?:mutable\s+)?struct|module|baremodule|if|for|while|macro)\b/.test(trimmed)
    || /^(?:struct|mutable\s+struct|module|baremodule|if|for|while|macro)\b/.test(trimmed)) {
    delta++
  }
  delta += (masked.match(/\bdo\b/g) ?? []).length
  delta -= (masked.match(/(?:^|[\s;])end\b(?!\s*\])/g) ?? []).length
  return delta
}

/**
 * 计算 Julia 块声明的结束行（`function`/`struct`/`module`/`macro`）。
 * @param {string[]} maskedLines - 掩码代码行。
 * @param {number} startIdx - 声明行索引（0-based）。
 * @returns {number} 结束行（1-based）。
 */
function juliaBlockEnd(maskedLines, startIdx) {
  let depth = 0
  let opened = false
  for (let i = startIdx; i < maskedLines.length; i++) {
    depth += juliaBlockDelta(maskedLines[i])
    if (depth > 0) opened = true
    if (opened && depth <= 0) return i + 1
  }
  return opened ? maskedLines.length : startIdx + 1
}

/**
 * 收集 Julia 文件的 `export` 名称与是否含 `module`。
 * `export` 支持逗号分隔与以逗号结尾的续行（上限 20 行）。
 * @param {string[]} maskedLines - 掩码代码行。
 * @returns {{names:Set<string>, hasModule:boolean}} 导出名与模块标记。
 */
function juliaExports(maskedLines) {
  const names = new Set()
  let hasModule = false
  for (let i = 0; i < maskedLines.length; i++) {
    const line = maskedLines[i].trim()
    if (/^(?:module|baremodule)\b/.test(line)) hasModule = true
    const m = /^export\s+(.*)$/.exec(line)
    if (!m) continue
    let rest = m[1]
    let j = i
    const limit = Math.min(maskedLines.length, i + 20)
    while (rest.trimEnd().endsWith(',') && j + 1 < limit) {
      j++
      rest += ` ${maskedLines[j].trim()}`
    }
    for (const part of rest.split(',')) {
      const name = part.trim()
      if (name) names.add(name)
    }
  }
  return { names, hasModule }
}

/**
 * 提取 Julia 符号：`module`/`baremodule`、`struct`/`mutable struct`、
 * `abstract type`/`primitive type`、`function name(...)`（含
 * `Type.method` → method + parent）、短函数 `name(args) = expr`、`macro`
 * 与顶层 `const`。函数/结构体/宏体内部不扫描，嵌套函数不登记；
 * 含 `module` 的文件按 `export` 名称标记导出，无 `module` 的脚本默认可见。
 * @param {string[]} lines - 代码行。
 * @returns {SymbolInfo[]} 符号列表。
 */
function extractJulia(lines) {
  const maskedLines = juliaScan(lines).map(row => row.masked)
  const { names: exportedNames, hasModule } = juliaExports(maskedLines)
  const symbols = []
  const fnRe = /^function\s+([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)?)\s*\(/
  const macroRe = /^macro\s+([A-Za-z_]\w*)\s*\(/
  const structRe = /^(?:\w+(?:\.\w+)*\.)?@\w+\s+(?:mutable\s+)?struct\s+([A-Za-z_]\w*)|^(?:mutable\s+)?struct\s+([A-Za-z_]\w*)/
  const moduleRe = /^(?:baremodule|module)\s+([A-Za-z_]\w*)/
  const abstractRe = /^(?:abstract|primitive)\s+type\s+([A-Za-z_]\w*)/
  const enumRe = /^(?:\w+(?:\.\w+)*\.)?@enum\s+([A-Za-z_]\w*)(?:::[A-Za-z_]\w*)?\s*(.*)$/
  const shortFnRe = /^([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)?)\s*\([^)]*\)\s*=(?!=)/
  const constRe = /^const\s+([A-Za-z_]\w*)\s*=/
  const isExported = name => (hasModule ? exportedNames.has(name) : true)
  let skipUntil = 0
  for (let i = 0; i < maskedLines.length; i++) {
    if (i < skipUntil) continue
    const line = maskedLines[i].trim()
    if (line === '') continue
    const module = moduleRe.exec(line)
    if (module) {
      symbols.push({
        name: module[1],
        kind: 'class',
        line: i + 1,
        endLine: juliaBlockEnd(maskedLines, i),
        exported: isExported(module[1]),
      })
      continue // module 内部继续扫描
    }
    const fn = fnRe.exec(line)
    if (fn) {
      const raw = fn[1]
      const dot = raw.lastIndexOf('.')
      const parent = dot > 0 ? raw.slice(0, dot) : undefined
      const end = juliaBlockEnd(maskedLines, i)
      symbols.push({
        name: dot > 0 ? raw.slice(dot + 1) : raw,
        kind: parent ? 'method' : 'function',
        line: i + 1,
        endLine: end,
        exported: parent ? false : isExported(raw),
        ...(parent ? { parent } : {}),
      })
      skipUntil = end
      continue
    }
    const macro = macroRe.exec(line)
    if (macro) {
      const end = juliaBlockEnd(maskedLines, i)
      symbols.push({
        name: macro[1],
        kind: 'function',
        line: i + 1,
        endLine: end,
        exported: isExported(macro[1]),
      })
      skipUntil = end
      continue
    }
    const struct = structRe.exec(line)
    if (struct) {
      const name = struct[1] ?? struct[2]
      const end = juliaBlockEnd(maskedLines, i)
      symbols.push({
        name,
        kind: 'class',
        line: i + 1,
        endLine: end,
        exported: isExported(name),
      })
      skipUntil = end
      continue
    }
    const enumDecl = enumRe.exec(line)
    if (enumDecl) {
      const name = enumDecl[1]
      symbols.push({
        name,
        kind: 'class',
        line: i + 1,
        endLine: i + 1,
        exported: isExported(name),
      })
      // 枚举值是类型的成员，按类访问，不作为独立导出
      for (const part of enumDecl[2].trim().split(/\s+/)) {
        const value = /^([A-Za-z_]\w*)/.exec(part)?.[1]
        if (value) {
          symbols.push({
            name: value,
            kind: 'variable',
            line: i + 1,
            endLine: i + 1,
            exported: false,
          })
        }
      }
      continue
    }
    const abstract = abstractRe.exec(line)
    if (abstract) {
      symbols.push({
        name: abstract[1],
        kind: 'class',
        line: i + 1,
        endLine: i + 1,
        exported: isExported(abstract[1]),
      })
      continue
    }
    const shortFn = shortFnRe.exec(line)
    if (shortFn) {
      const raw = shortFn[1]
      const dot = raw.lastIndexOf('.')
      const parent = dot > 0 ? raw.slice(0, dot) : undefined
      symbols.push({
        name: dot > 0 ? raw.slice(dot + 1) : raw,
        kind: parent ? 'method' : 'function',
        line: i + 1,
        endLine: i + 1,
        exported: parent ? false : isExported(raw),
        ...(parent ? { parent } : {}),
      })
      continue
    }
    const constant = constRe.exec(line)
    if (constant) {
      symbols.push({
        name: constant[1],
        kind: 'variable',
        line: i + 1,
        endLine: i + 1,
        exported: isExported(constant[1]),
      })
    }
  }
  return symbols
}

/**
 * 扫描 Nim 源码行：去除 `#` 行注释与可嵌套的 `#[ … ]#` 块注释，并把
 * 字符串内容（`"`、跨行 `"""`）替换为空格。返回 code/masked 双视图。
 * @param {string[]} lines - 源码行。
 * @returns {Array<{code:string, masked:string}>} 代码行/掩码行。
 */
export function nimScan(lines) {
  const out = []
  let blockDepth = 0
  /** @type {string|null} */
  let quote = null
  for (const raw of lines) {
    let code = ''
    let masked = ''
    let i = 0
    while (i < raw.length) {
      if (blockDepth > 0) {
        const seg = maskNestedBlock(raw, i, blockDepth, '#[', ']#')
        masked += seg.masked
        blockDepth = seg.blockDepth
        i = seg.nextI
      } else if (quote === '"""') {
        const seg = maskTripleQuote(raw, i)
        code += seg.code
        masked += seg.masked
        quote = seg.closed ? null : quote
        i = seg.nextI
      } else if (quote) {
        const seg = maskQuote(raw, i, quote)
        code += seg.code
        masked += seg.masked
        quote = seg.closed ? null : quote
        i = seg.nextI
      } else {
        const seg = maskCodeMode(raw, i, '#[')
        code += seg.code
        masked += seg.masked
        i = seg.nextI
        if (seg.mode === 'block') blockDepth = 1
        else if (seg.mode === 'triple') quote = '"""'
        else if (seg.mode === 'quote') quote = seg.quoteChar
      }
    }
    out.push({ code, masked })
  }
  return out
}

/**
 * 计算一行 Nim 代码的缩进宽度（Tab 按 4 计）。
 * @param {string} line - 源码行。
 * @returns {number} 缩进宽度。
 */
function nimIndentOf(line) {
  let width = 0
  for (const ch of line) {
    if (ch === ' ') width++
    else if (ch === '\t') width += 4
    else break
  }
  return width
}

/**
 * 计算 Nim 缩进块的结束行（类型体等）：下一个缩进不大于声明缩进的行之前。
 * @param {string[]} maskedLines - 掩码代码行。
 * @param {number} startIdx - 声明行索引（0-based）。
 * @param {number} indent - 声明行缩进。
 * @returns {number} 结束行（1-based）。
 */
function nimBlockEnd(maskedLines, startIdx, indent) {
  for (let j = startIdx + 1; j < maskedLines.length; j++) {
    if (maskedLines[j].trim() === '') continue
    if (nimIndentOf(maskedLines[j]) <= indent) return j
  }
  return maskedLines.length
}

/**
 * 计算 Nim 例程（proc/func/…）的结束行：先按括号找签名闭合行，再从
 * 签名后按缩进找体结束（多行签名中的参数行不会提前截断）。
 * @param {string[]} maskedLines - 掩码代码行。
 * @param {number} startIdx - 声明行索引（0-based）。
 * @param {number} indent - 声明行缩进。
 * @returns {number} 结束行（1-based）。
 */
function nimProcEnd(maskedLines, startIdx, indent) {
  let depth = 0
  let opened = false
  let sigEnd = startIdx
  const limit = Math.min(maskedLines.length, startIdx + 100)
  for (let j = startIdx; j < limit; j++) {
    for (const ch of maskedLines[j]) {
      if (ch === '(' || ch === '[') { depth++; opened = true }
      else if (ch === ')' || ch === ']') depth--
    }
    sigEnd = j
    if (!opened || depth <= 0) break
  }
  for (let j = sigEnd + 1; j < maskedLines.length; j++) {
    if (maskedLines[j].trim() === '') continue
    if (nimIndentOf(maskedLines[j]) <= indent) return j
  }
  return maskedLines.length
}

/**
 * 提取 Nim 符号：`proc`/`func`/`method`/`iterator`/`template`/`macro`/
 * `converter`、`type Name = …`、顶层 `const`/`let`/`var`。`*` 后缀表示
 * 从模块导出；缩进体（函数体/类型体）内部不扫描，嵌套例程不登记。
 * 只识别缩进 0 的声明（Nim 文件即模块）。
 * @param {string[]} lines - 代码行。
 * @returns {SymbolInfo[]} 符号列表。
 */
function extractNim(lines) {
  const maskedLines = nimScan(lines).map(row => row.masked)
  const symbols = []
  const declRe = /^(?:proc|func|method|iterator|template|macro|converter)\s+([A-Za-z_]\w*)(\*?)(?=\s|\(|\[|$)/
  const typeRe = /^type\s+([A-Za-z_]\w*)(\*?)\s*(?:\[[^\]]*\])?\s*=/
  const typeBlockRe = /^type\s*$/
  const typeMemberRe = /^\s+([A-Za-z_]\w*)(\*?)\s*(?:\[[^\]]*\])?\s*=/
  const valueRe = /^(?:const|let|var)\s+([A-Za-z_]\w*)(\*?)\s*=/
  let skipUntil = 0
  for (let i = 0; i < maskedLines.length; i++) {
    if (i < skipUntil) continue
    const rawLine = maskedLines[i]
    const line = rawLine.trim()
    if (line === '') continue
    const indent = nimIndentOf(rawLine)
    if (indent !== 0) continue
    const decl = declRe.exec(line)
    if (decl) {
      const end = nimProcEnd(maskedLines, i, indent)
      symbols.push({
        name: decl[1],
        kind: 'function',
        line: i + 1,
        endLine: end,
        exported: decl[2] === '*',
      })
      skipUntil = end
      continue
    }
    // `type` 单独一行 + 缩进成员：逐成员登记（字段/枚举值不含 `=`，不误判）
    if (typeBlockRe.test(line)) {
      const end = nimBlockEnd(maskedLines, i, indent)
      for (let j = i + 1; j < end; j++) {
        const memberRaw = maskedLines[j]
        if (memberRaw.trim() === '') continue
        const memberIndent = nimIndentOf(memberRaw)
        if (memberIndent <= indent) continue
        const member = typeMemberRe.exec(memberRaw)
        if (!member) continue
        symbols.push({
          name: member[1],
          kind: 'class',
          line: j + 1,
          endLine: nimBlockEnd(maskedLines, j, memberIndent),
          exported: member[2] === '*',
        })
      }
      skipUntil = end
      continue
    }
    const type = typeRe.exec(line)
    if (type) {
      const end = nimBlockEnd(maskedLines, i, indent)
      symbols.push({
        name: type[1],
        kind: 'class',
        line: i + 1,
        endLine: end,
        exported: type[2] === '*',
      })
      skipUntil = end
      continue
    }
    const value = valueRe.exec(line)
    if (value) {
      symbols.push({
        name: value[1],
        kind: 'variable',
        line: i + 1,
        endLine: i + 1,
        exported: value[2] === '*',
      })
    }
  }
  return symbols
}

/**
 * OCaml 原始字符串段掩码（`{id| … |id}`）：内容置空，直到闭合的
 * `|id}`（终止符连同定界符保留进 masked，与原实现配平口径一致）。
 * @param {string} raw - 当前行。
 * @param {number} i - 段起始下标。
 * @param {string} rawId - 原始字符串标识符（开符 `{id|` 的 id 部分）。
 * @returns {{nextI:number, masked:string, closed:boolean}} 段结果。
 */
function ocamlMaskRawId(raw, i, rawId) {
  let masked = ''
  const token = `|${rawId}}`
  while (i < raw.length) {
    if (raw.startsWith(token, i)) return { nextI: i + token.length, masked: masked + token, closed: true }
    masked += ' '
    i++
  }
  return { nextI: i, masked, closed: false }
}

/**
 * OCaml 字符串段掩码：反斜杠转义成对跳过，直到未转义 `"`（闭引号
 * 保留进 masked）。
 * @param {string} raw - 当前行。
 * @param {number} i - 开引号后一位置。
 * @returns {{nextI:number, masked:string, closed:boolean}} 段结果。
 */
function ocamlMaskString(raw, i) {
  let masked = ''
  while (i < raw.length) {
    const ch = raw[i]
    if (ch === '\\') { i += 2; masked += '  '; continue }
    if (ch === '"') return { nextI: i + 1, masked: masked + '"', closed: true }
    masked += ' '
    i++
  }
  return { nextI: i, masked, closed: false }
}

/**
 * OCaml 代码模式段扫描：`(*` 开块注释、`{id|` 开原始字符串（标识符为
 * 小写/下划线，可为空）、`"` 开字符串（开引号保留进 masked）；返回段
 * 掩码与切换目标模式。
 * @param {string} raw - 当前行。
 * @param {number} i - 段起始下标。
 * @returns {{nextI:number, masked:string,
 *   mode:'code'|'comment'|'rawId'|'string', rawId?:string}} 段结果。
 */
function ocamlScanCodeMode(raw, i) {
  let masked = ''
  while (i < raw.length) {
    const ch = raw[i]
    const next = raw[i + 1]
    if (ch === '(' && next === '*') return { nextI: i + 2, masked: masked + '  ', mode: 'comment' }
    if (ch === '{') {
      const open = /^\{([a-z_]*)\|/.exec(raw.slice(i))
      if (open) return { nextI: i + open[0].length, masked: masked + open[0], mode: 'rawId', rawId: open[1] }
    }
    if (ch === '"') return { nextI: i + 1, masked: masked + '"', mode: 'string' }
    masked += ch
    i++
  }
  return { nextI: i, masked, mode: 'code' }
}

export function ocamlScan(lines) {
  const out = []
  let commentDepth = 0
  let inString = false
  /** @type {string|null} */
  let rawId = null
  for (const raw of lines) {
    let masked = ''
    let i = 0
    while (i < raw.length) {
      if (rawId !== null) {
        const seg = ocamlMaskRawId(raw, i, rawId)
        masked += seg.masked
        rawId = seg.closed ? null : rawId
        i = seg.nextI
      } else if (commentDepth > 0) {
        const seg = maskNestedBlock(raw, i, commentDepth, '(*', '*)')
        masked += seg.masked
        commentDepth = seg.blockDepth
        i = seg.nextI
      } else if (inString) {
        const seg = ocamlMaskString(raw, i)
        masked += seg.masked
        inString = !seg.closed
        i = seg.nextI
      } else {
        const seg = ocamlScanCodeMode(raw, i)
        masked += seg.masked
        i = seg.nextI
        if (seg.mode === 'comment') commentDepth = 1
        else if (seg.mode === 'rawId') rawId = seg.rawId
        else if (seg.mode === 'string') inString = true
      }
    }
    out.push(masked)
  }
  return out
}

/**
 * 计算 OCaml `struct`/`sig`/`object`/`begin` 块的结束行（`end` 配平）。
 * @param {string[]} masked - 掩码代码行。
 * @param {number} startIdx - 声明行索引（0-based）。
 * @returns {number|null} 结束行（1-based）；未打开块或配平失败返回 null。
 */
function ocamlEndLine(masked, startIdx) {
  let depth = 0
  let opened = false
  for (let i = startIdx; i < masked.length; i++) {
    const words = masked[i].match(/\b(?:struct|sig|object|begin|end)\b/g)
    if (!words) continue
    for (const word of words) {
      if (word === 'end') depth--
      else { depth++; opened = true }
    }
    if (opened && depth <= 0) return i + 1
  }
  return null
}

/**
 * OCaml `let` 声明（含 `let%ppx`、属性、`let rec`）：黑名单名字
 * （_/module/open/exception/include/class/external）不登记。
 * @param {string} line - 掩码行（已 trim）。
 * @returns {{name:string, kind:string, opensBlock:boolean}|null} 声明或 null。
 */
function ocamlLetDecl(line) {
  const letMatch = /^let(?:\[@[^\]]*\])?(?:%[a-z_]\w*)?(?:\s+rec)?\s+([a-z_][\w']*)\b/.exec(line)
  if (!letMatch) return null
  const name = letMatch[1]
  if (name === '_' || name === 'module' || name === 'open' || name === 'exception'
    || name === 'include' || name === 'class' || name === 'external') return null
  return { name, kind: 'function', opensBlock: false }
}

/**
 * `type [params] name =` 头部：取 `=` 左侧最后一个标识符（跳过类型变量/参数）。
 * @param {string} line - 掩码行（已 trim）。
 * @returns {string|null} 类型名（小写开头）或 null。
 */
function ocamlTypeHead(line) {
  const eq = line.indexOf('=')
  if (eq <= 0) return null
  const head = line.slice(0, eq).replace(/\+$/, '').trim()
  const tokens = head.split(/\s+/)
  const name = tokens[tokens.length - 1]
  return /^[a-z_][\w']*$/.test(name) ? name : null
}

/**
 * `and` 续接定义：`let rec f … and g …`（函数）或 `type a = … and b = …`（类型）。
 * @param {string} line - 掩码行（已 trim）。
 * @param {'let'|'type'|null} lastDeclKind - 上一个声明族。
 * @returns {{name:string, kind:string, opensBlock:boolean}|null} 声明或 null。
 */
function ocamlAndDecl(line, lastDeclKind) {
  if (lastDeclKind === 'let') {
    const andFn = /^and\s+([a-z_][\w']*)\b/.exec(line)
    if (andFn) return { name: andFn[1], kind: 'function', opensBlock: false }
  }
  if (lastDeclKind === 'type' && line.startsWith('and ')) {
    const head = ocamlTypeHead(line)
    if (head) return { name: head, kind: 'class', opensBlock: false }
  }
  return null
}

/**
 * module/class/exception/val/external 关键字声明。
 * @param {string} line - 掩码行（已 trim）。
 * @returns {{name:string, kind:string, opensBlock:boolean}|null} 声明或 null。
 */
function ocamlKeywordDecl(line) {
  const moduleMatch = /^module(?:\s+type)?\s+([A-Z][\w']*)\b/.exec(line)
  if (moduleMatch) return { name: moduleMatch[1], kind: 'class', opensBlock: true }
  const classMatch = /^class(?:\s+type)?\s+(?:virtual\s+)?(?:\[[^\]]*\]\s*)?([a-z_][\w']*)\b/.exec(line)
  if (classMatch) return { name: classMatch[1], kind: 'class', opensBlock: true }
  const exceptionMatch = /^exception\s+([A-Z][\w']*)\b/.exec(line)
  if (exceptionMatch) return { name: exceptionMatch[1], kind: 'type', opensBlock: false }
  const valMatch = /^(?:val|external)\s+(?:\([^)]*\)\s*)?([a-z_][\w']*)\s*:/.exec(line)
  if (valMatch) return { name: valMatch[1], kind: 'function', opensBlock: false }
  return null
}

/**
 * 单行声明分派：按 let → and 续接 → 关键字 → type 头的顺序匹配，
 * 返回声明与下一个声明族（`and` 续接链的状态机）。
 * @param {string} line - 掩码行（已 trim）。
 * @param {'let'|'type'|null} lastDeclKind - 上一个声明族。
 * @returns {{decl:{name:string, kind:string, opensBlock:boolean}|null,
 *   nextKind:'let'|'type'|null}} 声明与续接族。
 */
function ocamlLineDecl(line, lastDeclKind) {
  const letDecl = ocamlLetDecl(line)
  if (letDecl) return { decl: letDecl, nextKind: 'let' }
  const andDecl = ocamlAndDecl(line, lastDeclKind)
  if (andDecl) return { decl: andDecl, nextKind: lastDeclKind }
  const keywordDecl = ocamlKeywordDecl(line)
  if (keywordDecl) return { decl: keywordDecl, nextKind: null }
  if (line.startsWith('type ')) {
    const head = ocamlTypeHead(line)
    if (head) return { decl: { name: head, kind: 'class', opensBlock: false }, nextKind: 'type' }
  }
  return { decl: null, nextKind: null }
}

/**
 * OCaml 声明的结束行：下一个声明前一非空行；`module`/`class` 等
 * 块声明优先取括号配平的闭合行（若更靠前）。
 * @param {string[]} masked - 掩码行。
 * @param {{index:number, opensBlock:boolean}} decl - 声明条目。
 * @param {number} nextIndex - 下一个声明的行下标（文件尾兜底）。
 * @returns {number} 结束行（1-based）。
 */
function ocamlDeclEndLine(masked, decl, nextIndex) {
  let last = nextIndex - 1
  while (last > decl.index && masked[last].trim() === '') last--
  let endLine = last + 1
  const balanced = decl.opensBlock ? ocamlEndLine(masked, decl.index) : null
  if (balanced !== null && balanced < endLine) endLine = balanced
  return endLine
}

/**
 * 提取 OCaml 符号：顶层 `let`/`let rec`（含 `let%ppx`、属性）、`type`、
 * `module`/`module type`、`class`/`class type`、`exception`、
 * `val`/`external`。只识别缩进 0 的声明，函数/模块/类体内部的嵌套定义
 * 不登记；`_` 前缀视为私有，其余均视为模块可访问（`.mli` 的精确可见性
 * 不跨文件判定）。
 * @param {string[]} lines - 代码行。
 * @returns {SymbolInfo[]} 符号列表。
 */
function extractOcaml(lines) {
  const masked = ocamlScan(lines)
  /** @type {Array<{name:string, kind:string, index:number, opensBlock:boolean}>} */
  const decls = []
  /** 上一个声明族（let/type），用于 `and` 续接定义（否则为 null）。 */
  let lastDeclKind = null
  for (let i = 0; i < masked.length; i++) {
    const rawLine = masked[i]
    const line = rawLine.trim()
    if (line === '') continue
    if (rawLine !== rawLine.trimStart()) continue // 只识别缩进 0 的顶层声明
    const found = ocamlLineDecl(line, lastDeclKind)
    if (found.decl) decls.push({ ...found.decl, index: i })
    lastDeclKind = found.nextKind
  }
  const symbols = []
  for (let k = 0; k < decls.length; k++) {
    const decl = decls[k]
    const nextIndex = decls[k + 1]?.index ?? masked.length
    symbols.push({
      name: decl.name,
      kind: decl.kind,
      line: decl.index + 1,
      endLine: ocamlDeclEndLine(masked, decl, nextIndex),
      exported: !decl.name.startsWith('_'),
    })
  }
  return symbols
}

/**
 * Haskell 块注释段掩码（可嵌套 `{- … -}`，含 `{-# … #-}` pragma）：
 * 深度参数带入带出，归零即交还调用方续扫代码模式。
 * @param {string} raw - 当前行。
 * @param {number} i - 段起始下标。
 * @param {number} blockDepth - 进入段时的块注释深度（> 0）。
 * @returns {{nextI:number, masked:string, blockDepth:number}} 段结果与剩余深度。
 */
function haskellMaskBlock(raw, i, blockDepth) {
  let masked = ''
  while (i < raw.length && blockDepth > 0) {
    if (raw[i] === '{' && raw[i + 1] === '-') { blockDepth++; i += 2; masked += '  '; continue }
    if (raw[i] === '-' && raw[i + 1] === '}') { blockDepth--; i += 2; masked += '  '; continue }
    masked += ' '
    i++
  }
  return { nextI: i, masked, blockDepth }
}

/**
 * Haskell 双引号字符串段掩码：反斜杠转义成对跳过，直到未转义 `"`。
 * @param {string} raw - 当前行。
 * @param {number} i - 段起始下标。
 * @returns {{nextI:number, masked:string, closed:boolean}} 段结果。
 */
function haskellMaskString(raw, i) {
  let masked = ''
  while (i < raw.length) {
    const ch = raw[i]
    if (ch === '\\') { i += 2; masked += '  '; continue }
    if (ch === '"') return { nextI: i + 1, masked: masked + '"', closed: true }
    masked += ' '
    i++
  }
  return { nextI: i, masked, closed: false }
}

/**
 * Haskell 字符字面量段掩码：直到未转义 `'`。
 * @param {string} raw - 当前行。
 * @param {number} i - 段起始下标。
 * @returns {{nextI:number, masked:string, closed:boolean}} 段结果。
 */
function haskellMaskChar(raw, i) {
  let masked = ''
  while (i < raw.length) {
    const ch = raw[i]
    if (ch === '\\') { i += 2; masked += '  '; continue }
    if (ch === "'") return { nextI: i + 1, masked: masked + "'", closed: true }
    masked += ' '
    i++
  }
  return { nextI: i, masked, closed: false }
}

/**
 * Haskell 代码模式段扫描：`{-` 开块注释、`--` 行注释截断（含其自身）、
 * `"` 开字符串、`'` 开字符字面量（须后随转义或闭合单引号——类型变量
 * `'a` 与 Template Haskell 引号不进入字符状态）；返回段掩码与切换模式。
 * @param {string} raw - 当前行。
 * @param {number} i - 段起始下标。
 * @returns {{nextI:number, masked:string, mode:'code'|'comment'|'block'|'string'|'char'}} 段结果。
 */
function haskellMaskCodeMode(raw, i) {
  let masked = ''
  while (i < raw.length) {
    const ch = raw[i]
    const next = raw[i + 1]
    if (ch === '{' && next === '-') return { nextI: i + 2, masked: masked + '  ', mode: 'block' }
    if (ch === '-' && next === '-') return { nextI: raw.length, masked: masked + ' '.repeat(raw.length - i), mode: 'comment' }
    if (ch === '"') return { nextI: i + 1, masked: masked + '"', mode: 'string' }
    if (ch === "'" && (raw[i + 1] === '\\' || raw[i + 2] === "'")) return { nextI: i + 1, masked: masked + "'", mode: 'char' }
    masked += ch
    i++
  }
  return { nextI: i, masked, mode: 'code' }
}

/**
 * 扫描 Haskell 源码行：`--` 行注释、可嵌套 `{- … -}` 块注释（含
 * `{-# … #-}` pragma）与字符串/字符字面量替换为空格，保留行数与列位。
 * 类型变量（`'a`）与 Template Haskell 引号不进入字符状态。
 * @param {string[]} lines - 源码行。
 * @returns {string[]} 等长掩码行。
 */
export function haskellScan(lines) {
  const out = []
  let blockDepth = 0
  let inString = false
  let inChar = false
  for (const raw of lines) {
    let masked = ''
    let i = 0
    while (i < raw.length) {
      if (blockDepth > 0) {
        const seg = haskellMaskBlock(raw, i, blockDepth)
        masked += seg.masked
        blockDepth = seg.blockDepth
        i = seg.nextI
      } else if (inString) {
        const seg = haskellMaskString(raw, i)
        masked += seg.masked
        inString = !seg.closed
        i = seg.nextI
      } else if (inChar) {
        const seg = haskellMaskChar(raw, i)
        masked += seg.masked
        inChar = !seg.closed
        i = seg.nextI
      } else {
        const seg = haskellMaskCodeMode(raw, i)
        masked += seg.masked
        if (seg.mode === 'block') { blockDepth = 1; i = seg.nextI; continue }
        if (seg.mode === 'string') { inString = true; i = seg.nextI; continue }
        if (seg.mode === 'char') { inChar = true; i = seg.nextI; continue }
        if (seg.mode === 'comment') break
        i = seg.nextI
      }
    }
    out.push(masked)
  }
  return out
}

/**
 * 计算一行 Haskell 代码的缩进宽度（Tab 按 4 计）。
 * @param {string} line - 源码行。
 * @returns {number} 缩进宽度。
 */
function haskellIndentOf(line) {
  let width = 0
  for (const ch of line) {
    if (ch === ' ') width++
    else if (ch === '\t') width += 4
    else break
  }
  return width
}

/**
 * 查找下一个非空行索引。
 * @param {string[]} masked - 掩码代码行。
 * @param {number} start - 起始索引（0-based，不含）。
 * @returns {number} 非空行索引；不存在返回 -1。
 */
function nextNonEmptyLine(masked, start) {
  for (let i = start; i < masked.length; i++) {
    if (masked[i].trim() !== '') return i
  }
  return -1
}

/**
 * 计算 Haskell 缩进块的结束索引：下一个缩进不大于声明缩进的非空行。
 * @param {string[]} masked - 掩码代码行。
 * @param {number} startIdx - 声明行索引（0-based）。
 * @param {number} indent - 声明行缩进。
 * @returns {number} 块结束索引（0-based；无则文件长度）。
 */
function haskellBlockEnd(masked, startIdx, indent) {
  for (let j = startIdx + 1; j < masked.length; j++) {
    if (masked[j].trim() === '') continue
    if (haskellIndentOf(masked[j]) <= indent) return j
  }
  return masked.length
}

/**
 * 解析 Haskell 模块导出列表（`module M (a, B(..), (<+>)) where`），
 * 返回第一层导出的值/类型名；`module X` 重导出忽略，无导出列表返回 null
 * （表示全部公开）。
 * @param {string} masked - 模块声明行起的掩码文本（`where` 前）。
 * @returns {Set<string>|null} 导出名集合；无列表返回 null。
 */
function haskellExportNames(masked) {
  const open = masked.indexOf('(')
  const close = masked.lastIndexOf(')')
  if (open < 0 || close <= open) return null
  const names = new Set()
  /**
   * 登记一个导出项。
   * @param {string} part - 逗号分隔的单项。
   * @returns {void}
   */
  const add = (part) => {
    const text = part.trim()
    if (!text || text.startsWith('module ')) return
    const typeMatch = /^([A-Z][\w']*)\s*(?:\(|$)/.exec(text)
    if (typeMatch) { names.add(typeMatch[1]); return }
    const opMatch = /^\((.*)\)/.exec(text)
    if (opMatch) { names.add(opMatch[1].trim()); return }
    const valMatch = /^([a-z_][\w']*)/.exec(text)
    if (valMatch) names.add(valMatch[1])
  }
  let depth = 0
  let current = ''
  for (const ch of masked.slice(open + 1, close)) {
    if (ch === '(') { depth++; current += ch; continue }
    if (ch === ')') { depth--; current += ch; continue }
    if (ch === ',' && depth === 0) { add(current); current = ''; continue }
    current += ch
  }
  add(current)
  return names
}

/**
 * 读取文件的模块导出列表（模块声明可跨行，最多向后拼接 50 行）。
 * @param {string[]} masked - 掩码代码行。
 * @returns {{name:string|null, exported:Set<string>|null}} 模块名与导出集合。
 */
function haskellModuleHeader(masked) {
  for (let i = 0; i < masked.length; i++) {
    const line = masked[i].trim()
    if (!line.startsWith('module ')) continue
    const name = /^module\s+([A-Z][\w.']*)/.exec(line)?.[1] ?? null
    let block = ''
    const limit = Math.min(masked.length, i + 50)
    for (let j = i; j < limit; j++) {
      block += ` ${masked[j].trim()}`
      if (/\bwhere\b/.test(masked[j])) break
    }
    return { name, exported: name ? haskellExportNames(block) : null }
  }
  return { name: null, exported: null }
}

/** Haskell 定义排除关键字：`type`/`data` 等保留字后跟 `=` 不算函数定义。 */
const HASKELL_DEF_KEYWORDS = new Set([
  'type', 'data', 'newtype', 'class', 'module', 'import', 'instance', 'deriving',
])

/**
 * 类方法签名：class 缩进块内、与方法体同层（第一层缩进）的签名行
 * （含多行签名：名称单独一行、下一非空行以 `::` 开头）。
 * @param {Array<string>} masked - 屏蔽视图。
 * @param {number} classStart - class 声明行下标。
 * @param {string} className - 类名（方法的 parent）。
 * @returns {Array<{name:string, kind:string, index:number, parent:string}>} 方法声明。
 */
function haskellClassMembers(masked, classStart, className) {
  const blockEnd = haskellBlockEnd(masked, classStart, 0)
  let memberIndent = null
  const members = []
  for (let j = classStart + 1; j < blockEnd; j++) {
    if (masked[j].trim() === '') continue
    if (memberIndent === null) memberIndent = haskellIndentOf(masked[j])
    if (haskellIndentOf(masked[j]) !== memberIndent) continue
    const memberCode = masked[j].trim()
    const sig = /^([a-z_][\w']*)\s*::/.exec(memberCode)
    const opSig = /^\(([!#$%&*+./<=>?@\\^|~:-]+)\)\s*::/.exec(memberCode)
    if (sig || opSig) {
      members.push({ name: sig ? sig[1] : opSig[1], kind: 'method', index: j, parent: className })
      continue
    }
    // 多行签名：名称单独一行，下一非空行以 `::` 开头
    const bare = /^([a-z_][\w']*)$/.exec(memberCode)
    if (bare) {
      const next = nextNonEmptyLine(masked, j + 1)
      if (next >= 0 && next < blockEnd && /^\s*::/.test(masked[next])) {
        members.push({ name: bare[1], kind: 'method', index: j, parent: className })
      }
    }
  }
  return members
}

/**
 * 类型级声明：module / data / newtype / type family / pattern / class
 * （class 附带类方法签名扫描）。
 * @param {string} line - 当前行（已 trim）。
 * @param {Array<string>} masked - 屏蔽视图。
 * @param {number} i - 当前行下标。
 * @returns {Array<object>|null} 声明数组（class 为类+方法）；未命中返回 null。
 */
function haskellTypeLevelDecls(line, masked, i) {
  const moduleMatch = /^module\s+([A-Z][\w.']*)/.exec(line)
  if (moduleMatch) return [{ name: moduleMatch[1], kind: 'class', index: i, moduleDecl: true }]
  // data/newtype（含 GADT 与 data family；instance 是具体实例，跳过）
  const dataMatch = /^(?:data|newtype)\s+(?:\([^)]*\)\s*=>\s*)?(?:(family)\s+)?(?:(instance)\s+)?([A-Z][\w']*)/.exec(line)
  if (dataMatch && !dataMatch[2]) return [{ name: dataMatch[3], kind: 'class', index: i }]
  // type family / type role / type instance
  const typeMatch = /^type\s+(?:(family|role|instance)\s+)?([A-Z][\w']*)/.exec(line)
  if (typeMatch && typeMatch[1] !== 'role' && typeMatch[1] !== 'instance') {
    return [{ name: typeMatch[2], kind: 'class', index: i }]
  }
  const classMatch = /^class\s+(?:\([^)]*\)\s*=>\s*)?([A-Z][\w']*)/.exec(line)
  if (classMatch) {
    return [{ name: classMatch[1], kind: 'class', index: i },
      ...haskellClassMembers(masked, i, classMatch[1])]
  }
  const patternMatch = /^pattern\s+([A-Z][\w']*)\s*(?:::|[^=]*=)/.exec(line)
  if (patternMatch) return [{ name: patternMatch[1], kind: 'type', index: i }]
  return null
}

/**
 * 值级声明：操作符签名/定义、值签名、多行签名、函数定义
 * （`a <+> b = …` 登记操作符名；保留字后跟 `=` 排除）。
 * @param {string} line - 当前行（已 trim）。
 * @param {Array<string>} masked - 屏蔽视图。
 * @param {number} i - 当前行下标。
 * @returns {Array<object>|null} 声明数组（可含 0 项表示命中但无登记）；未命中返回 null。
 */
function haskellValueLevelDecls(line, masked, i) {
  // 操作符签名/定义：(<+>) :: … 或 (<+>) a b = …
  const opMatch = /^\(([!#$%&*+./<=>?@\\^|~:-]+)\)\s*(?:::|[^=]*=(?!=))/.exec(line)
  if (opMatch) return [{ name: opMatch[1], kind: 'function', index: i }]
  // 值签名优先于定义（类型里的 `=>` 不能被误判为定义）
  const sigMatch = /^([a-z_][\w']*)\s*::/.exec(line)
  if (sigMatch) return [{ name: sigMatch[1], kind: 'function', index: i }]
  // 多行签名：`foo` 单独一行，下一非空行以 `::` 开头（裸名命中后不再尝试定义）
  const bareMatch = /^([a-z_][\w']*)$/.exec(line)
  if (bareMatch) {
    const next = nextNonEmptyLine(masked, i + 1)
    if (next >= 0 && /^\s*::/.test(masked[next])) {
      return [{ name: bareMatch[1], kind: 'function', index: i }]
    }
    return []
  }
  const defMatch = /^([a-z_][\w']*)\s*([^=]*)=(?!=)/.exec(line)
  if (defMatch) {
    const name = defMatch[1]
    // `a <+> b = …` 是中缀操作符定义：登记操作符名，而不是首操作数
    const op = /^\(?([!#$%&*+./<=>?@\\^|~:-]+)\)?\s/.exec(defMatch[2].trim())
    if (op) return [{ name: op[1], kind: 'function', index: i }]
    if (!HASKELL_DEF_KEYWORDS.has(name)) return [{ name, kind: 'function', index: i }]
    return []
  }
  return null
}

/**
 * 声明合并：签名 + 定义按作用域+名称合并、范围取并集；导出判定按
 * 模块导出清单（无清单时按首下划线私有规则）。
 * @param {Array<object>} decls - 声明数组。
 * @param {Array<string>} masked - 屏蔽视图。
 * @param {object} header - haskellModuleHeader 结果。
 * @returns {Array<object>} 合并后的符号数组。
 */
function mergeHaskellDecls(decls, masked, header) {
  // 先按声明计算范围，再按作用域+名称合并（签名 + 定义，范围取并集）
  const lastNonEmpty = masked.length === 0 ? 0 : masked.reduce((last, row, index) => (
    row.trim() === '' ? last : index), 0)
  const byKey = new Map()
  for (let k = 0; k < decls.length; k++) {
    const decl = decls[k]
    const nextIndex = decls[k + 1]?.index ?? masked.length
    let last = nextIndex - 1
    while (last > decl.index && masked[last].trim() === '') last--
    const endLine = decl.moduleDecl ? lastNonEmpty + 1 : last + 1
    const key = decl.parent ? `${decl.parent}:${decl.name}` : decl.name
    const existing = byKey.get(key)
    if (existing) {
      existing.endLine = Math.max(existing.endLine, endLine)
    } else {
      const exported = decl.moduleDecl
        ? true
        : header.exported === null
          ? !decl.name.startsWith('_')
          : decl.parent
            ? header.exported.has(decl.parent)
            : header.exported.has(decl.name)
      byKey.set(key, {
        name: decl.name,
        kind: decl.kind,
        line: decl.index + 1,
        endLine,
        exported,
        ...(decl.parent ? { parent: decl.parent } : {}),
      })
    }
  }
  return [...byKey.values()]
}

function extractHaskell(lines) {
  const masked = haskellScan(lines)
  const header = haskellModuleHeader(masked)
  /** @type {Array<{name:string, kind:string, index:number, moduleDecl?:boolean, parent?:string}>} */
  const decls = []
  for (let i = 0; i < masked.length; i++) {
    const rawLine = masked[i]
    const line = rawLine.trim()
    if (line === '') continue
    if (rawLine !== rawLine.trimStart()) continue
    const found = haskellTypeLevelDecls(line, masked, i)
      ?? haskellValueLevelDecls(line, masked, i)
    if (found) for (const decl of found) decls.push(decl)
  }
  return mergeHaskellDecls(decls, masked, header)
}

/**
 * 扫描 Erlang 源码行：`%` 行注释截断，字符串 `"…"` 与引号原子 `'…'`
 * 内容在掩码视图替换为空格（`$x` 字符字面量跳过）；同时返回保留字符串
 * 原文的 code 视图，供 `-include("…")` 等提取使用。
 * @param {string[]} lines - 源码行。
 * @returns {Array<{code:string, masked:string}>} 双视图行。
 */
export function erlangScan(lines) {
  const out = []
  let quote = null
  for (const raw of lines) {
    let code = ''
    let masked = ''
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i]
      if (quote) {
        code += ch
        if (ch === '\\') {
          if (i + 1 < raw.length) { code += raw[i + 1]; masked += '  '; i++ }
          else masked += ' '
          continue
        }
        if (ch === quote) { quote = null; masked += ch; continue }
        masked += ' '
        continue
      }
      if (ch === '%') break
      if (ch === '$' && i + 1 < raw.length) {
        code += ch + raw[i + 1]
        masked += ch + raw[i + 1]
        i++
        continue
      }
      if (ch === '"' || ch === "'") { quote = ch; code += ch; masked += ch; continue }
      code += ch
      masked += ch
    }
    out.push({ code, masked })
  }
  return out
}

/**
 * 去掉 Erlang 引号原子的引号。
 * @param {string} atom - 原子文本（可带单引号）。
 * @returns {string} 裸名称。
 */
function erlangAtom(atom) {
  return atom.startsWith("'") && atom.endsWith("'") ? atom.slice(1, -1) : atom
}

/**
 * 计算 Erlang 声明/函数子句的结束行：首个以 `.` 结尾的行（字符串与
 * 注释已屏蔽）；未找到时返回起始行。
 * @param {string[]} masked - 掩码代码行。
 * @param {number} startIdx - 起始行索引（0-based）。
 * @returns {number} 结束行索引（0-based）。
 */
function erlangClauseEnd(masked, startIdx) {
  for (let i = startIdx; i < masked.length; i++) {
    if (masked[i].trim().endsWith('.')) return i
  }
  return startIdx
}

/**
 * 收集 Erlang `-export([f/1, …])` 导出名字（同名不同 arity 合并）。
 * @param {string} text - 掩码后的全文。
 * @returns {Set<string>} 导出原子名集合。
 */
function erlangCollectExports(text) {
  const exportedNames = new Set()
  for (const m of text.matchAll(/-export\s*\(\s*\[([\s\S]*?)\]\s*\)/g)) {
    for (const item of m[1].matchAll(/([a-z][\w@]*|'[^']*')\s*\/\s*\d+/g)) {
      exportedNames.add(erlangAtom(item[1]))
    }
  }
  return exportedNames
}

/**
 * 扫描 Erlang 顶层声明（缩进 0）：`-module`/`-record`/`-type`/`-opaque`
 * /`-define`/函数头（须后随 `->`，允许下一行续）。
 * @param {string[]} masked - 掩码行。
 * @returns {Array<{name:string, kind:string, index:number, endIndex:number, moduleDecl?:boolean}>} 声明列表。
 */
function erlangScanDecls(masked) {
  /** @type {Array<{name:string, kind:string, index:number, endIndex:number, moduleDecl?:boolean}>} */
  const decls = []
  for (let i = 0; i < masked.length; i++) {
    const rawLine = masked[i]
    const line = rawLine.trim()
    if (line === '') continue
    if (rawLine !== rawLine.trimStart()) continue
    const moduleMatch = /^-module\s*\(\s*([a-z][\w@]*|'[^']*')\s*\)/.exec(line)
    if (moduleMatch) {
      decls.push({ name: erlangAtom(moduleMatch[1]), kind: 'class', index: i, endIndex: erlangClauseEnd(masked, i), moduleDecl: true })
      continue
    }
    const recordMatch = /^-record\s*\(\s*([a-z][\w@]*|'[^']*')\s*,/.exec(line)
    if (recordMatch) {
      decls.push({ name: erlangAtom(recordMatch[1]), kind: 'class', index: i, endIndex: erlangClauseEnd(masked, i) })
      continue
    }
    const typeMatch = /^-(?:type|opaque)\s+([a-z][\w@]*)\s*\(/.exec(line)
    if (typeMatch) {
      decls.push({ name: typeMatch[1], kind: 'type', index: i, endIndex: erlangClauseEnd(masked, i) })
      continue
    }
    const defineMatch = /^-define\s*\(\s*([A-Z_][\w@]*)/.exec(line)
    if (defineMatch) {
      decls.push({ name: defineMatch[1], kind: 'variable', index: i, endIndex: erlangClauseEnd(masked, i) })
      continue
    }
    const fnMatch = /^([a-z][\w@]*|'[^']*')\s*\(/.exec(line)
    if (!fnMatch) continue
    const next = nextNonEmptyLine(masked, i + 1)
    const hasArrow = /->/.test(line) || (next >= 0 && masked[next].trim().startsWith('->'))
    if (!hasArrow) continue
    decls.push({
      name: erlangAtom(fnMatch[1]),
      kind: 'function',
      index: i,
      endIndex: erlangClauseEnd(masked, i),
    })
  }
  return decls
}

/**
 * 按名字合并 Erlang 声明：同名不同 arity 的多子句取最大结束行，
 * exported 取并集（`-module` 声明与 `-export` 名字判公开）。
 * @param {Array<{name:string, kind:string, index:number, endIndex:number, moduleDecl?:boolean}>} decls - 声明列表。
 * @param {Set<string>} exportedNames - 导出名字集合。
 * @returns {SymbolInfo[]} 合并后的符号列表。
 */
function erlangMergeDecls(decls, exportedNames) {
  const byName = new Map()
  for (const decl of decls) {
    const endLine = decl.endIndex + 1
    const existing = byName.get(decl.name)
    if (existing) {
      existing.endLine = Math.max(existing.endLine, endLine)
      existing.exported = existing.exported || decl.moduleDecl === true || exportedNames.has(decl.name)
    } else {
      byName.set(decl.name, {
        name: decl.name,
        kind: decl.kind,
        line: decl.index + 1,
        endLine,
        exported: decl.moduleDecl === true || exportedNames.has(decl.name),
      })
    }
  }
  return [...byName.values()]
}

/**
 * 提取 Erlang 符号：`-module`、`-record`、`-type`/`-opaque`、`-define`
 * 宏与顶层函数（含多子句）。只识别缩进 0 的行；函数体内部与匿名函数
 * 不登记。`exported` 由 `-export([f/1, …])` 决定（Erlang 默认私有），
 * `-module` 自身视为公开；同名不同 arity 合并为一个符号。
 * @param {string[]} lines - 代码行。
 * @returns {SymbolInfo[]} 符号列表。
 */
function extractErlang(lines) {
  const rows = erlangScan(lines)
  const masked = rows.map(row => row.masked)
  const exportedNames = erlangCollectExports(masked.join('\n'))
  return erlangMergeDecls(erlangScanDecls(masked), exportedNames)
}

/**
 * C 风格代码模式段扫描（Solidity/HCL 通用）：行注释起始串（Solidity
 * 仅 `//`；HCL 额外 `#`）截断行、`/*` 开块注释、参数化引号字符
 * （Solidity `"`/`'`；HCL 仅 `"`）开字符串；返回段双视图与切换目标模式。
 * @param {string} raw - 当前行。
 * @param {number} i - 段起始下标。
 * @param {string[]} lineCommentStarts - 行注释起始串列表。
 * @param {string} quoteChars - 可开字符串的引号字符集合。
 * @returns {{nextI:number, code:string, masked:string,
 *   mode:'code'|'comment'|'block'|'quote', quoteChar?:string}} 段结果。
 */
function maskCCodeMode(raw, i, lineCommentStarts, quoteChars) {
  let code = ''
  let masked = ''
  while (i < raw.length) {
    const ch = raw[i]
    const next = raw[i + 1]
    if (lineCommentStarts.some((s) => raw.startsWith(s, i))) return { nextI: raw.length, code, masked, mode: 'comment' }
    if (ch === '/' && next === '*') return { nextI: i + 2, code, masked: masked + '  ', mode: 'block' }
    if (quoteChars.includes(ch)) return { nextI: i + 1, code: code + ch, masked: masked + ch, mode: 'quote', quoteChar: ch }
    code += ch
    masked += ch
    i++
  }
  return { nextI: i, code, masked, mode: 'code' }
}

export function solidityScan(lines) {
  const out = []
  let inBlock = false
  /** @type {string|null} */
  let quote = null
  for (const raw of lines) {
    let code = ''
    let masked = ''
    let i = 0
    while (i < raw.length) {
      if (inBlock) {
        const seg = maskStarBlock(raw, i)
        masked += seg.masked
        inBlock = !seg.closed
        i = seg.nextI
      } else if (quote) {
        const seg = maskQuote(raw, i, quote)
        code += seg.code
        masked += seg.masked
        quote = seg.closed ? null : quote
        i = seg.nextI
      } else {
        const seg = maskCCodeMode(raw, i, ['//'], '"\'')
        code += seg.code
        masked += seg.masked
        i = seg.nextI
        if (seg.mode === 'block') inBlock = true
        else if (seg.mode === 'quote') quote = seg.quoteChar
      }
    }
    out.push({ code, masked })
  }
  return out
}

/**
 * 统计一行的花括号净增量（入参应已屏蔽注释与字符串）。
 * @param {string} line - 掩码行。
 * @returns {number} `{` 为正、`}` 为负的净值。
 */
function braceDeltaOf(line) {
  let delta = 0
  for (const ch of line) {
    if (ch === '{') delta++
    else if (ch === '}') delta--
  }
  return delta
}

/**
 * 计算 Solidity 函数/成员的结束行：有函数体时按花括号配平，接口/抽象
 * 声明（以 `;` 结尾）记为单行。
 * @param {string[]} masked - 掩码代码行。
 * @param {number} startIdx - 声明行索引（0-based）。
 * @param {string} line - 已 trim 的声明行。
 * @returns {number} 结束行（1-based）。
 */
function solidityMemberEnd(masked, startIdx, line) {
  if (!line.includes('{') && line.endsWith(';')) return startIdx + 1
  return findBlockEnd(masked, startIdx)
}

/**
 * 登记 Solidity 成员符号（统一形状）。
 * @param {SymbolInfo[]} symbols - 符号输出数组。
 * @param {number} i - 声明行索引（0-based）。
 * @param {string} name - 成员名。
 * @param {string} kind - 符号种类。
 * @param {number} endLine - 结束行（1-based）。
 * @param {boolean} exported - 是否导出。
 * @param {string} parent - 归属合约名。
 */
function solidityPushMember(symbols, i, name, kind, endLine, exported, parent) {
  symbols.push({ name, kind, line: i + 1, endLine, exported, parent })
}

/**
 * Solidity 合约体成员分派（depth===1 时调用）：function（method）、
 * constructor/receive/fallback（method）、modifier（method）、
 * event/error（type）、struct/enum（class）、`type X is …` 用户定义
 * 值类型（type）；命中任一登记返回 true。
 * @param {SymbolInfo[]} symbols - 符号输出数组。
 * @param {string[]} masked - 掩码行数组。
 * @param {number} i - 声明行索引（0-based）。
 * @param {string} line - 当前行（已 trim 的掩码行）。
 * @param {boolean} exported - 按行 private/internal 判定的导出性。
 * @param {string} parent - 归属合约名。
 * @returns {boolean} 命中任一成员登记返回 true。
 */
function solidityPushContractMember(symbols, masked, i, line, exported, parent) {
  const fn = /^function\s+([A-Za-z_$][\w$]*)\s*\(/.exec(line)
  if (fn) {
    solidityPushMember(symbols, i, fn[1], 'method', solidityMemberEnd(masked, i, line), exported, parent)
    return true
  }
  const special = /^(constructor|receive|fallback)\s*\(/.exec(line)
  if (special) {
    solidityPushMember(symbols, i, special[1], 'method', solidityMemberEnd(masked, i, line), exported, parent)
    return true
  }
  const modifier = /^modifier\s+([A-Za-z_$][\w$]*)/.exec(line)
  if (modifier) {
    solidityPushMember(symbols, i, modifier[1], 'method', solidityMemberEnd(masked, i, line), exported, parent)
    return true
  }
  const event = /^(?:event|error)\s+([A-Za-z_$][\w$]*)/.exec(line)
  if (event) {
    solidityPushMember(symbols, i, event[1], 'type', solidityMemberEnd(masked, i, line), exported, parent)
    return true
  }
  const struct = /^(?:struct|enum)\s+([A-Za-z_$][\w$]*)/.exec(line)
  if (struct) {
    solidityPushMember(symbols, i, struct[1], 'class', solidityMemberEnd(masked, i, line), exported, parent)
    return true
  }
  const udvt = /^type\s+([A-Za-z_$][\w$]*)\s+is\s+/.exec(line)
  if (udvt) {
    solidityPushMember(symbols, i, udvt[1], 'type', i + 1, exported, parent)
    return true
  }
  return false
}

function extractSolidity(lines) {
  const masked = solidityScan(lines).map(row => row.masked)
  const symbols = []
  /** @type {Array<{name:string, end:number}>} */
  const contracts = []
  let depth = 0
  for (let i = 0; i < masked.length; i++) {
    while (contracts.length > 0 && contracts[contracts.length - 1].end <= i + 1) contracts.pop()
    const rawLine = masked[i]
    const line = rawLine.trim()
    if (line === '') { depth += braceDeltaOf(rawLine); continue }
    const parent = contracts.length > 0 ? contracts[contracts.length - 1].name : undefined
    const exported = !/\b(?:private|internal)\b/.test(line)

    if (depth === 0) {
      const typeMatch = /^(?:abstract\s+)?(contract|library|interface)\s+([A-Za-z_$][\w$]*)/.exec(line)
      if (typeMatch) {
        const end = findBlockEnd(masked, i)
        symbols.push({ name: typeMatch[2], kind: 'class', line: i + 1, endLine: end, exported: true })
        contracts.push({ name: typeMatch[2], end })
        depth += braceDeltaOf(rawLine)
        continue
      }
      const fn = /^function\s+([A-Za-z_$][\w$]*)\s*\(/.exec(line)
      if (fn) {
        symbols.push({
          name: fn[1], kind: 'function', line: i + 1,
          endLine: solidityMemberEnd(masked, i, line), exported,
        })
        depth += braceDeltaOf(rawLine)
        continue
      }
    } else if (depth === 1 && parent) {
      if (solidityPushContractMember(symbols, masked, i, line, exported, parent)) {
        depth += braceDeltaOf(rawLine)
        continue
      }
    }
    depth += braceDeltaOf(rawLine)
  }
  return symbols
}

/**
 * 扫描 Clojure 源码行：`;` 行注释截断，字符串内容替换为空格（保留
 * 引号，避免影响括号配平）。
 * @param {string[]} lines - 源码行。
 * @returns {string[]} 等长掩码行。
 */
export function clojureScan(lines) {
  const out = []
  let inString = false
  for (const raw of lines) {
    let masked = ''
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i]
      if (inString) {
        if (ch === '\\') { i++; masked += '  ' }
        else if (ch === '"') { inString = false; masked += '"' }
        else masked += ' '
        continue
      }
      if (ch === ';') break
      if (ch === '"') { inString = true; masked += '"'; continue }
      masked += ch
    }
    out.push(masked)
  }
  return out
}

/**
 * 计算 Clojure 顶层形式的结束行：从起始行的括号开始配平（圆/方/花括号
 * 统一计数），字符串与注释已屏蔽。
 * @param {string[]} masked - 掩码代码行。
 * @param {number} startIdx - 起始行索引（0-based）。
 * @returns {number} 结束行索引（0-based）。
 */
function clojureFormEnd(masked, startIdx) {
  let depth = 0
  let opened = false
  for (let i = startIdx; i < masked.length; i++) {
    for (const ch of masked[i]) {
      if (ch === '(' || ch === '[' || ch === '{') { depth++; opened = true }
      else if (ch === ')' || ch === ']' || ch === '}') depth--
    }
    if (opened && depth <= 0) return i
  }
  return masked.length - 1
}

/**
 * 提取 Clojure 符号：`ns`（class）、`defn`/`defn-`/`defmacro`/`defmulti`/
 * `defmethod`（function）、`def`/`defonce`（variable）、`defrecord`/
 * `deftype`/`defprotocol`/`definterface`（class）。只识别行首 `(` 的
 * 顶层形式；`(comment …)` 整体跳过；`defn-` 与 `^:private` 标记非导出；
 * 形式范围按括号配平。
 * @param {string[]} lines - 代码行。
 * @returns {SymbolInfo[]} 符号列表。
 */
function extractClojure(lines) {
  const masked = clojureScan(lines)
  const symbols = []
  const metaPrefix = '(?:\\^(?:\\{[^}]*\\}|[^\\s()\\[\\]{}"]+)\\s+)*'
  const namePattern = `(${metaPrefix}[^\\s()\\[\\]{}"]+)`
  for (let i = 0; i < masked.length; i++) {
    const line = masked[i].trim()
    if (!line.startsWith('(')) continue
    if (/^\(comment\b/.test(line)) {
      i = clojureFormEnd(masked, i)
      continue
    }
    const endLine = clojureFormEnd(masked, i) + 1
    const exported = !/^\((?:defn-|defmacro-)\s/.test(line) && !line.includes('^:private')
    const ns = /^\(ns\s+([A-Za-z][\w.-]*)/.exec(line)
    if (ns) {
      symbols.push({ name: ns[1], kind: 'class', line: i + 1, endLine, exported: true })
      continue
    }
    const fn = new RegExp(`^\\((defn|defn-|defmacro|defmacro-|defmulti|defmethod)\\s+${namePattern}`).exec(line)
    if (fn) {
      symbols.push({ name: fn[2], kind: 'function', line: i + 1, endLine, exported })
      continue
    }
    const value = new RegExp(`^\\((def|defonce)\\s+${namePattern}`).exec(line)
    if (value) {
      symbols.push({ name: value[2], kind: 'variable', line: i + 1, endLine, exported })
      continue
    }
    const type = new RegExp(`^\\((defrecord|deftype|defprotocol|definterface)\\s+(${metaPrefix}[A-Za-z][\\w.-]*)`).exec(line)
    if (type) {
      symbols.push({ name: type[2], kind: 'class', line: i + 1, endLine, exported })
    }
  }
  return symbols
}

/**
 * 扫描 HCL 源码行：`#`/`//` 行注释截断、`/* … *\/` 块注释与字符串内容
 * 在掩码视图替换为空格；code 视图保留字符串原文（供 module source 提取）。
 * @param {string[]} lines - 源码行。
 * @returns {Array<{code:string, masked:string}>} 双视图行。
 */
export function hclScan(lines) {
  const out = []
  let inBlock = false
  /** @type {string|null} */
  let quote = null
  for (const raw of lines) {
    let code = ''
    let masked = ''
    let i = 0
    while (i < raw.length) {
      if (inBlock) {
        const seg = maskStarBlock(raw, i)
        masked += seg.masked
        inBlock = !seg.closed
        i = seg.nextI
      } else if (quote) {
        const seg = maskQuote(raw, i, quote)
        code += seg.code
        masked += seg.masked
        quote = seg.closed ? null : quote
        i = seg.nextI
      } else {
        const seg = maskCCodeMode(raw, i, ['#', '//'], '"')
        code += seg.code
        masked += seg.masked
        i = seg.nextI
        if (seg.mode === 'block') inBlock = true
        else if (seg.mode === 'quote') quote = seg.quoteChar
      }
    }
    out.push({ code, masked })
  }
  return out
}

/**
 * 提取 HCL/Terraform 符号：`resource`/`data`（`type.name`）、`module`、
 * `provider`、`terraform` 块与 `variable`/`output`/`locals`；块范围按
 * 花括号配平，嵌套块（`lifecycle`、`dynamic` 等）不登记。
 * @param {string[]} lines - 代码行。
 * @returns {SymbolInfo[]} 符号列表。
 */
function extractHcl(lines) {
  const rows = hclScan(lines)
  const masked = rows.map(row => row.masked)
  const codeLines = rows.map(row => row.code)
  const symbols = []
  for (let i = 0; i < masked.length; i++) {
    const maskedLine = masked[i].trim()
    if (!maskedLine || !maskedLine.includes('{')) continue
    // 块标签（resource "type" "name"）位于字符串内：用 code 视图提取，
    // 范围仍用掩码视图配平，避免字符串中的花括号干扰
    const line = codeLines[i].trim()
    const block = /^([A-Za-z_]\w*)(?:\s+"([^"]*)")?(?:\s+"([^"]*)")?\s*\{/.exec(line)
    if (!block) continue
    const keyword = block[1]
    const first = block[2]
    const second = block[3]
    let name = null
    let kind = 'class'
    if ((keyword === 'resource' || keyword === 'data') && first && second) {
      name = `${first}.${second}`
    } else if (keyword === 'module' && first) {
      name = first
    } else if (keyword === 'provider' && first) {
      name = first
    } else if (keyword === 'variable' && first) {
      name = first
      kind = 'variable'
    } else if (keyword === 'output' && first) {
      name = first
      kind = 'variable'
    } else if (keyword === 'locals') {
      name = 'locals'
      kind = 'variable'
    } else if (keyword === 'terraform') {
      name = 'terraform'
    }
    if (!name) continue
    symbols.push({
      name,
      kind,
      line: i + 1,
      endLine: findBlockEnd(masked, i),
      exported: true,
    })
  }
  return symbols
}

/**
 * C 风格块注释段掩码（Groovy/Solidity/HCL 通用，不可嵌套）：内容置空，
 * 直到闭合的 `*\/`。
 * @param {string} raw - 当前行。
 * @param {number} i - 段起始下标。
 * @returns {{nextI:number, masked:string, closed:boolean}} 段结果。
 */
function maskStarBlock(raw, i) {
  let masked = ''
  while (i < raw.length) {
    if (raw[i] === '*' && raw[i + 1] === '/') return { nextI: i + 2, masked: masked + '  ', closed: true }
    masked += ' '
    i++
  }
  return { nextI: i, masked, closed: false }
}

/**
 * Groovy 字符串段掩码：三引号串直到闭合三引号（masked 保留引号字符）；
 * 普通串反斜杠转义成对跳过、未转义闭引号结束（闭引号保留进 masked）。
 * @param {string} raw - 当前行。
 * @param {number} i - 开引号后一位置。
 * @param {string} quote - 引号字符或三引号字符串（`"`、`'`、`"""`、`'''`）。
 * @returns {{nextI:number, masked:string, closed:boolean}} 段结果。
 */
function groovyMaskQuote(raw, i, quote) {
  let masked = ''
  while (i < raw.length) {
    const ch = raw[i]
    if (quote.length === 3) {
      if (raw.startsWith(quote, i)) return { nextI: i + 3, masked: masked + quote, closed: true }
      masked += ' '
      i++
      continue
    }
    if (ch === '\\') { i += 2; masked += '  '; continue }
    if (ch === quote) return { nextI: i + 1, masked: masked + ch, closed: true }
    masked += ' '
    i++
  }
  return { nextI: i, masked, closed: false }
}

/**
 * Groovy 代码模式段扫描：`//` 行注释截断、`/*` 开块注释、`"`/`'` 开
 * 字符串（同行三引号优先）；返回段掩码与切换目标模式。
 * @param {string} raw - 当前行。
 * @param {number} i - 段起始下标。
 * @returns {{nextI:number, masked:string,
 *   mode:'code'|'comment'|'block'|'quote', quoteChar?:string}} 段结果。
 */
function groovyScanCodeMode(raw, i) {
  let masked = ''
  while (i < raw.length) {
    const ch = raw[i]
    const next = raw[i + 1]
    if (ch === '/' && next === '/') return { nextI: raw.length, masked, mode: 'comment' }
    if (ch === '/' && next === '*') return { nextI: i + 2, masked: masked + '  ', mode: 'block' }
    if (ch === '"' || ch === "'") {
      const triple = ch.repeat(3)
      if (raw.startsWith(triple, i)) return { nextI: i + 3, masked: masked + triple, mode: 'quote', quoteChar: triple }
      return { nextI: i + 1, masked: masked + ch, mode: 'quote', quoteChar: ch }
    }
    masked += ch
    i++
  }
  return { nextI: i, masked, mode: 'code' }
}

/**
 * 扫描 Groovy 源码行：`//` 行注释截断、`/* … *\/` 块注释与单/双引号
 * 字符串（含三引号）内容替换为空格。
 * @param {string[]} lines - 源码行。
 * @returns {string[]} 等长掩码行。
 */
export function groovyScan(lines) {
  const out = []
  let inBlock = false
  /** @type {string|null} */
  let quote = null
  for (const raw of lines) {
    let masked = ''
    let i = 0
    while (i < raw.length) {
      if (inBlock) {
        const seg = maskStarBlock(raw, i)
        masked += seg.masked
        inBlock = !seg.closed
        i = seg.nextI
      } else if (quote) {
        const seg = groovyMaskQuote(raw, i, quote)
        masked += seg.masked
        quote = seg.closed ? null : quote
        i = seg.nextI
      } else {
        const seg = groovyScanCodeMode(raw, i)
        masked += seg.masked
        i = seg.nextI
        if (seg.mode === 'block') inBlock = true
        else if (seg.mode === 'quote') quote = seg.quoteChar
      }
    }
    out.push(masked)
  }
  return out
}

/** Groovy 控制流/调用关键字——禁止被误识别为方法名。 */
const GROOVY_KEYWORDS = new Set([
  'if', 'else', 'for', 'while', 'switch', 'case', 'catch', 'finally', 'try',
  'return', 'new', 'throw', 'assert', 'println', 'print', 'do', 'def', 'in',
  'synchronized', 'super', 'this',
])

/**
 * 提取 Groovy 符号：`class`/`interface`/`trait`/`enum`（class）与顶层
 * 脚本方法/类内方法（function/method）。只识别顶层类与第一层方法；
 * 方法体内部、闭包赋值与关键字调用不登记；`private`/`protected` 非导出。
 * @param {string[]} lines - 代码行。
 * @returns {SymbolInfo[]} 符号列表。
 */
function extractGroovy(lines) {
  const masked = groovyScan(lines)
  const symbols = []
  /** @type {Array<{name:string, end:number}>} */
  const classes = []
  let depth = 0
  for (let i = 0; i < masked.length; i++) {
    while (classes.length > 0 && classes[classes.length - 1].end <= i + 1) classes.pop()
    const line = masked[i].trim()
    if (line === '') { depth += braceDeltaOf(masked[i]); continue }
    const parent = classes.length > 0 ? classes[classes.length - 1].name : undefined
    const exported = !/\b(?:private|protected)\b/.test(line)

    if (depth === 0) {
      const typeMatch = /^(?:(?:public|private|protected|abstract|final|static)\s+)*(?:class|interface|trait|enum)\s+([A-Za-z_$][\w$]*)/.exec(line)
      if (typeMatch) {
        const end = findBlockEnd(masked, i)
        symbols.push({ name: typeMatch[1], kind: 'class', line: i + 1, endLine: end, exported })
        classes.push({ name: typeMatch[1], end })
        depth += braceDeltaOf(masked[i])
        continue
      }
      // 顶层脚本方法（Jenkinsfile/Gradle 风格的 `def name(...)`）
      const scriptFn = /^def\s+([A-Za-z_$][\w$]*)\s*\(/.exec(line)
      if (scriptFn) {
        symbols.push({
          name: scriptFn[1], kind: 'function', line: i + 1,
          endLine: findBlockEnd(masked, i), exported,
        })
        depth += braceDeltaOf(masked[i])
        continue
      }
    } else if (depth === 1 && parent) {
      const fn = /^(?:(?:public|private|protected|static|final|abstract|synchronized|native|def)\s+)*(?:[A-Za-z_$][\w$<>[\],.?]*\s+)?([A-Za-z_$][\w$]*)\s*\(/.exec(line)
      if (fn && !GROOVY_KEYWORDS.has(fn[1])) {
        symbols.push({
          name: fn[1], kind: 'method', line: i + 1,
          endLine: findBlockEnd(masked, i), exported, parent,
        })
        depth += braceDeltaOf(masked[i])
        continue
      }
    }
    depth += braceDeltaOf(masked[i])
  }
  return symbols
}

/**
/**
 * PowerShell here-string 结束行判定：结束标记须在行首（前导空白允许），
 * 且其后只允许空白。
 * @param {string} raw - 当前行。
 * @param {string} here - 结束标记（`'@` 或 `"@`）。
 * @returns {boolean} 结束行返回 true。
 */
function powershellHereEnded(raw, here) {
  const trimmed = raw.trimStart()
  return trimmed.startsWith(here) && trimmed.slice(here.length).trim() === ''
}

/**
 * PowerShell here-string 起始判定：`@'` 或 `@"` 且其后至行尾全为空白。
 * @param {string} raw - 当前行。
 * @param {number} i - `@` 的位置。
 * @returns {string|null} 结束标记（`'@` / `"@`）或 null。
 */
function powershellHereStart(raw, i) {
  const next = raw[i + 1]
  if ((next === "'" || next === '"') && raw.slice(i + 2).trim() === '') return `${next}@`
  return null
}

/**
 * PowerShell 块注释段掩码：直到 `#>` 闭合（未闭合吃到行尾）。
 * @param {string} raw - 当前行。
 * @param {number} i - 段起始下标。
 * @returns {{nextI:number, code:string, masked:string, closed:boolean}} 段结果。
 */
function powershellMaskBlock(raw, i) {
  let code = ''
  let masked = ''
  while (i < raw.length) {
    if (raw[i] === '#' && raw[i + 1] === '>') return { nextI: i + 2, code: code + '  ', masked: masked + '  ', closed: true }
    code += ' '
    masked += ' '
    i++
  }
  return { nextI: i, code, masked, closed: false }
}

/**
 * PowerShell 引号字符串段扫描：反引号转义仅双引号内、单引号串的 `''`
 * 是转义引号（保留原文到 code、掩码成空格）；返回段结果与闭合状态。
 * @param {string} raw - 当前行。
 * @param {number} i - 开引号位置。
 * @param {string} quote - 引号字符。
 * @returns {{nextI:number, code:string, masked:string, closed:boolean}} 段结果。
 */
function powershellScanQuote(raw, i, quote) {
  let code = ''
  let masked = ''
  while (i < raw.length) {
    const ch = raw[i]
    if (ch === '`' && quote === '"') { i += 2; code += raw.slice(i - 2, i); masked += '  '; continue }
    if (ch === quote) {
      // PowerShell 单引号字符串用 `''` 表示一个引号
      if (raw[i + 1] === quote) { i += 2; code += raw.slice(i - 2, i); masked += '  '; continue }
      return { nextI: i + 1, code: code + ch, masked: masked + ch, closed: true }
    }
    code += ch
    masked += ' '
    i++
  }
  return { nextI: i, code, masked, closed: false }
}

/**
 * 扫描 PowerShell 源码行：`#` 行注释、`<# … #>` 块注释、单/双引号
 * 字符串与 here-string（`@'…'@` / `@"…"@`，起始标记须在行尾、结束标记
 * 须在行首）内容替换为空格。
 *
 * 返回双视图：`masked` 供符号提取配平（字符串/注释全屏蔽）；`code`
 * 保留字符串原文、仅屏蔽注释，供依赖提取读取 `using module` /
 * `Import-Module` / dot-source 的路径。
 * @param {string[]} lines - 源码行。
 * @returns {{code:string[], masked:string[]}} 双视图（行注释后截断）。
 */
export function powershellScan(lines) {
  const codeOut = []
  const maskedOut = []
  let inBlock = false
  let quote = null
  /** @type {string|null} here-string 结束标记（`'@` 或 `"@`）。 */
  let here = null
  for (const raw of lines) {
    if (here) {
      if (powershellHereEnded(raw, here)) here = null
      codeOut.push(' '.repeat(raw.length))
      maskedOut.push(' '.repeat(raw.length))
      continue
    }
    let code = ''
    let masked = ''
    let i = 0
    while (i < raw.length) {
      if (inBlock) {
        const seg = powershellMaskBlock(raw, i)
        code += seg.code
        masked += seg.masked
        inBlock = !seg.closed
        i = seg.nextI
      } else if (quote) {
        const seg = powershellScanQuote(raw, i, quote)
        code += seg.code
        masked += seg.masked
        quote = seg.closed ? null : quote
        i = seg.nextI
      } else {
        const ch = raw[i]
        const next = raw[i + 1]
        const hereEnd = powershellHereStart(raw, i)
        if (hereEnd) {
          here = hereEnd
          code += ' '.repeat(raw.length - i)
          masked += ' '.repeat(raw.length - i)
          break
        }
        if (ch === '<' && next === '#') { inBlock = true; i += 2; code += '  '; masked += '  '; continue }
        if (ch === '#') break
        if (ch === "'" || ch === '"') { quote = ch; i++; code += ch; masked += ch; continue }
        code += ch
        masked += ch
        i++
      }
    }
    codeOut.push(code)
    maskedOut.push(masked)
  }
  return { code: codeOut, masked: maskedOut }
}

/** PowerShell 控制流/结构性关键字——禁止被误识别为方法名。 */
const POWERSHELL_KEYWORDS = new Set([
  'if', 'elseif', 'else', 'foreach', 'for', 'while', 'do', 'switch', 'try',
  'catch', 'finally', 'function', 'filter', 'class', 'enum', 'return',
  'throw', 'param', 'trap', 'begin', 'process', 'end', 'using', 'workflow',
  'configuration', 'data', 'in', 'and', 'or', 'not',
])

/**
 * 提取 PowerShell 符号：`function`/`filter`/`workflow`/`configuration`
 * 定义（函数名可含 `-`，支持 `global:`/`script:`/`local:`/`private:`
 * 作用域前缀）与顶层 `class`/`enum`；类内第一层方法（含构造器）带
 * `parent`，`hidden` 成员标记非导出。方法体内、属性与调用表达式不登记。
 * @param {string[]} lines - 代码行。
 * @returns {SymbolInfo[]} 符号列表。
 */
function extractPowershell(lines) {
  const { masked } = powershellScan(lines)
  const symbols = []
  /** @type {Array<{name:string, end:number}>} */
  const containers = []
  let depth = 0
  for (let i = 0; i < masked.length; i++) {
    while (containers.length > 0 && containers[containers.length - 1].end <= i + 1) containers.pop()
    const line = masked[i].trim()
    if (line === '') { depth += braceDeltaOf(masked[i]); continue }
    const parent = containers.length > 0 ? containers[containers.length - 1].name : undefined

    if (depth === 0) {
      const typeMatch = /^(?:class|enum)\s+([A-Za-z_]\w*)/.exec(line)
      if (typeMatch) {
        const end = findBlockEnd(masked, i)
        symbols.push({
          name: typeMatch[1], kind: 'class', line: i + 1, endLine: end, exported: true,
        })
        containers.push({ name: typeMatch[1], end })
        depth += braceDeltaOf(masked[i])
        continue
      }
      const fn = /^(?:function|filter|workflow|configuration)\s+(?:(global|script|local|private):)?([A-Za-z_][\w-]*)/i.exec(line)
      if (fn) {
        symbols.push({
          name: fn[2], kind: 'function', line: i + 1,
          endLine: findBlockEnd(masked, i),
          exported: (fn[1] ?? '').toLowerCase() !== 'private',
        })
        depth += braceDeltaOf(masked[i])
        continue
      }
    } else if (depth === 1 && parent) {
      const hidden = /^hidden\s+/i.test(line)
      const member = /^(?:hidden\s+)?(?:(?:static|public|protected)\s+)*(?:\[[^\]]*\]\s*)*([A-Za-z_][\w-]*)\s*\(/i.exec(line)
      if (member && !POWERSHELL_KEYWORDS.has(member[1].toLowerCase())) {
        symbols.push({
          name: member[1], kind: 'method', line: i + 1,
          endLine: findBlockEnd(masked, i), exported: !hidden, parent,
        })
        depth += braceDeltaOf(masked[i])
        continue
      }
    }
    depth += braceDeltaOf(masked[i])
  }
  return symbols
}

/**
 * 扫描 Fortran 源码行：`!` 行注释截断、单/双引号字符串（`''`/`""`
 * 双写转义）内容替换为空格。固定格式（`.f`/`.f77`）的列首 `C`/`*`
 * 注释不特殊处理，避免把自由格式的 `C = 1` 赋值误当注释。
 * @param {string[]} lines - 源码行。
 * @returns {string[]} 等长掩码行（行注释后截断）。
 */
export function fortranScan(lines) {
  const out = []
  for (const raw of lines) {
    let masked = ''
    let quote = null
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i]
      if (quote) {
        if (ch === quote) {
          if (raw[i + 1] === quote) { i++; masked += '  ' }
          else { quote = null; masked += ch }
        } else masked += ' '
        continue
      }
      if (ch === '!') break
      if (ch === "'" || ch === '"') { quote = ch; masked += ch; continue }
      masked += ch
    }
    out.push(masked)
  }
  return out
}

/** Fortran `end` 语句中不关闭程序单元的构造名（`end do`/`end if` 等）。 */
const FORTRAN_NON_UNIT_ENDS = new Set([
  'do', 'if', 'select', 'where', 'forall', 'associate', 'block', 'critical',
  'team', 'enum', 'file',
])

/**
 * Fortran `end`/`end <unit>` 行配平：向栈底找第一个匹配的单元帧收尾
 * （空 `end` 配对栈底）；`end do`/`end if` 等非单元 end 不动栈。
 * @param {Array<{kind:string, name:string, symbol:object}>} stack - 单元栈（引用传递）。
 * @param {string} line - 当前行（已 trim，掩码后）。
 * @param {number} i - 当前行索引（0-based）。
 * @returns {boolean} 属于 end 行返回 true（调用方 continue）。
 */
function fortranCloseLine(stack, line, i) {
  const endMatch = /^end\s*([A-Za-z]+)?\b/i.exec(line)
  if (!endMatch) return false
  const word = (endMatch[1] ?? '').toLowerCase()
  if (word !== '' && FORTRAN_NON_UNIT_ENDS.has(word)) return true
  for (let k = stack.length - 1; k >= 0; k--) {
    if (word === '' || stack[k].kind === word) {
      stack[k].symbol.endLine = i + 1
      stack.length = k
      break
    }
  }
  return true
}

/**
 * 登记一个 Fortran 单元符号并按需入栈（名字须为标识符）。
 * @param {object[]} symbols - 符号数组（引用传递）。
 * @param {Array<{kind:string, name:string, symbol:object}>} stack - 单元栈（引用传递）。
 * @param {string} name - 符号名。
 * @param {string} kind - 符号种类。
 * @param {string} unit - `end` 配对使用的单元关键字。
 * @param {number} i - 声明行索引（0-based）。
 * @param {string|undefined} parent - 父单元名（无父为 undefined）。
 * @returns {void}
 */
function fortranPushUnit(symbols, stack, name, kind, unit, i, parent) {
  if (!/^[A-Za-z_]\w*$/.test(name)) return
  /** @type {object} */
  const symbol = { name, kind, line: i + 1, endLine: i + 1, exported: true }
  if (parent) symbol.parent = parent
  symbols.push(symbol)
  stack.push({ kind: unit, name, symbol })
}

/**
 * 提取 Fortran 符号：`module`/`program`/`subroutine`/`function`（含类型
 * 前缀与 `pure`/`recursive`/`module` 修饰）、派生类型 `type [::] name`
 * 与具名 `interface`。范围按 `end`/`end <unit>` 配平，模块内子程序带
 * `parent` 归属；`use`、声明语句与 `end do`/`end if` 等构造不登记。
 * @param {string[]} lines - 代码行。
 * @returns {SymbolInfo[]} 符号列表。
 */
function extractFortran(lines) {
  const masked = fortranScan(lines)
  const symbols = []
  /** @type {Array<{kind:string, name:string, symbol:object}>} */
  const stack = []
  for (let i = 0; i < masked.length; i++) {
    const line = masked[i].trim()
    if (line === '') continue
    if (fortranCloseLine(stack, line, i)) continue

    const parent = stack.length > 0 ? stack[stack.length - 1].name : undefined

    const moduleMatch = /^module\s+([A-Za-z_]\w*)/i.exec(line)
    if (moduleMatch && !/^module\s+(?:procedure|function|subroutine)\b/i.test(line)) {
      fortranPushUnit(symbols, stack, moduleMatch[1], 'class', 'module', i, parent)
      continue
    }
    const programMatch = /^program\s+([A-Za-z_]\w*)/i.exec(line)
    if (programMatch) {
      fortranPushUnit(symbols, stack, programMatch[1], 'function', 'program', i, parent)
      continue
    }
    const subroutineMatch = /\bsubroutine\s+([A-Za-z_]\w*)/i.exec(line)
    if (subroutineMatch) {
      fortranPushUnit(symbols, stack, subroutineMatch[1], 'function', 'subroutine', i, parent)
      continue
    }
    const functionMatch = /\bfunction\s+([A-Za-z_]\w*)/i.exec(line)
    if (functionMatch) {
      fortranPushUnit(symbols, stack, functionMatch[1], 'function', 'function', i, parent)
      continue
    }
    const typeWithColons = /^type\s*(?:,[^:]*)?::\s*([A-Za-z_]\w*)/i.exec(line)
    if (typeWithColons) {
      fortranPushUnit(symbols, stack, typeWithColons[1], 'type', 'type', i, parent)
      continue
    }
    const typeBare = /^type\s+(?!is\b)([A-Za-z_]\w*)\s*(?:\(|$)/i.exec(line)
    if (typeBare) {
      fortranPushUnit(symbols, stack, typeBare[1], 'type', 'type', i, parent)
      continue
    }
    const interfaceMatch = /^interface\s+([A-Za-z_]\w*)/i.exec(line)
    if (interfaceMatch && !/^interface\s+(?:operator|assignment)\b/i.test(line)) {
      fortranPushUnit(symbols, stack, interfaceMatch[1], 'interface', 'interface', i, parent)
    }
  }
  return symbols
}

/**
 * Perl 引号字符串段扫描：反斜杠转义成对跳过（code 保留原文、masked
 * 置空），直到未转义闭引号。
 * @param {string} raw - 当前行。
 * @param {number} i - 开引号位置。
 * @param {string} quote - 引号字符。
 * @returns {{nextI:number, code:string, masked:string, closed:boolean}} 段结果。
 */
function perlScanQuote(raw, i, quote) {
  let code = ''
  let masked = ''
  while (i < raw.length) {
    const ch = raw[i]
    if (ch === '\\') { i += 2; code += raw.slice(i - 2, i); masked += '  '; continue }
    if (ch === quote) return { nextI: i + 1, code: code + ch, masked: masked + ch, closed: true }
    code += ch
    masked += ' '
    i++
  }
  return { nextI: i, code, masked, closed: false }
}

/**
 * Perl 代码模式段扫描：`#` 行注释截断（`$#array` 除外）、`<<EOF`/
 * `<<~EOF`/`<<'EOF'` heredoc 起始（其同行尾巴保留原文后截断）、引号开启；
 * 返回段双视图与切换模式（heredoc 时带结束标识符）。
 * @param {string} raw - 当前行。
 * @param {number} i - 段起始下标。
 * @returns {{nextI:number, code:string, masked:string, heredocTag:string|null,
 *   mode:'code'|'comment'|'heredoc'|'quote', quoteChar?:string}} 段结果。
 */
function perlScanCodeMode(raw, i) {
  let code = ''
  let masked = ''
  /** @type {string|null} */
  let heredocTag = null
  while (i < raw.length) {
    const ch = raw[i]
    const next = raw[i + 1]
    if (ch === '#' && raw[i - 1] !== '$') return { nextI: raw.length, code, masked, heredocTag, mode: 'comment' }
    if (ch === '<' && next === '<' && !heredocTag) {
      const m = /^<<~?\s*(['"]?)([A-Za-z_]\w*)\1/.exec(raw.slice(i))
      if (m) {
        heredocTag = m[2]
        code += raw.slice(i)
        masked += raw.slice(i)
        return { nextI: raw.length, code, masked, heredocTag, mode: 'heredoc' }
      }
    }
    if (ch === "'" || ch === '"') return { nextI: i + 1, code: code + ch, masked: masked + ch, heredocTag, mode: 'quote', quoteChar: ch }
    code += ch
    masked += ch
    i++
  }
  return { nextI: i, code, masked, heredocTag, mode: 'code' }
}

/**
 * 扫描 Perl 源码行：`#` 行注释（`$#array` 除外）、行首 `=pod`…`=cut`
 * POD 块、`<<'EOF'`/`<<"EOF"`/`<<EOF`/`<<~EOF` heredoc 内容与单/双引号
 * 字符串（反斜杠转义）替换为空格。
 *
 * 返回双视图：`masked` 供符号提取配平；`code` 保留字符串原文、仅屏蔽
 * 注释/POD/heredoc，供依赖提取读取 `use parent 'Foo'` 等引号参数。
 * @param {string[]} lines - 源码行。
 * @returns {{code:string[], masked:string[]}} 双视图（行注释后截断）。
 */
export function perlScan(lines) {
  const codeOut = []
  const maskedOut = []
  let inPod = false
  let quote = null
  /** @type {string|null} heredoc 结束标识符。 */
  let heredoc = null
  for (const raw of lines) {
    if (inPod) {
      codeOut.push(' '.repeat(raw.length))
      maskedOut.push(' '.repeat(raw.length))
      if (/^=cut\b/.test(raw)) inPod = false
      continue
    }
    if (heredoc) {
      const done = raw.trim() === heredoc
      codeOut.push(' '.repeat(raw.length))
      maskedOut.push(' '.repeat(raw.length))
      if (done) heredoc = null
      continue
    }
    if (/^=[A-Za-z]/.test(raw)) {
      inPod = true
      codeOut.push(' '.repeat(raw.length))
      maskedOut.push(' '.repeat(raw.length))
      continue
    }
    let code = ''
    let masked = ''
    let i = 0
    let heredocTag = null
    while (i < raw.length) {
      if (quote) {
        const seg = perlScanQuote(raw, i, quote)
        code += seg.code
        masked += seg.masked
        quote = seg.closed ? null : quote
        i = seg.nextI
      } else {
        const seg = perlScanCodeMode(raw, i)
        code += seg.code
        masked += seg.masked
        heredocTag = seg.heredocTag
        if (seg.mode === 'comment') break
        if (seg.mode === 'heredoc') break
        if (seg.mode === 'quote') { quote = seg.quoteChar; i = seg.nextI; continue }
        i = seg.nextI
      }
    }
    if (heredocTag) heredoc = heredocTag
    codeOut.push(code)
    maskedOut.push(masked)
  }
  return { code: codeOut, masked: maskedOut }
}

/**
 * 提取 Perl 符号：`package Foo::Bar;`（无块，作用于后续声明直到下一个
 * package）与 `package Foo { … }`（块作用域）登记为 class；`sub name`
 * 登记为 function，包内 sub 为 method 并带 `parent`；`_` 前缀按惯例
 * 标记非导出。注释、POD、heredoc 与引号内容不登记。
 * @param {string[]} lines - 代码行。
 * @returns {SymbolInfo[]} 符号列表。
 */
function extractPerl(lines) {
  const { masked } = perlScan(lines)
  const symbols = []
  /** @type {Array<{name:string, end:number}>} */
  const blocks = []
  /** @type {object|null} 当前无块 package 的符号（endLine 后续回填）。 */
  let currentPackage = null
  for (let i = 0; i < masked.length; i++) {
    while (blocks.length > 0 && blocks[blocks.length - 1].end <= i + 1) blocks.pop()
    const line = masked[i].trim()
    if (line === '') continue

    const packageMatch = /^package\s+([A-Za-z_]\w*(?:::\w+)*)\s*(\{)?/.exec(line)
    if (packageMatch) {
      const name = packageMatch[1]
      if (packageMatch[2]) {
        const end = findBlockEnd(masked, i)
        symbols.push({ name, kind: 'class', line: i + 1, endLine: end, exported: true })
        blocks.push({ name, end })
        continue
      }
      if (currentPackage) currentPackage.endLine = i
      const symbol = { name, kind: 'class', line: i + 1, endLine: masked.length, exported: true }
      symbols.push(symbol)
      currentPackage = symbol
      continue
    }

    const subMatch = /^sub\s+([A-Za-z_]\w*)/.exec(line)
    if (subMatch) {
      const name = subMatch[1]
      const parent = blocks.length > 0
        ? blocks[blocks.length - 1].name
        : currentPackage?.name
      /** @type {object} */
      const symbol = {
        name,
        kind: parent ? 'method' : 'function',
        line: i + 1,
        endLine: line.includes('{') ? findBlockEnd(masked, i) : i + 1,
        exported: !name.startsWith('_'),
      }
      if (parent) symbol.parent = parent
      symbols.push(symbol)
    }
  }
  return symbols
}

/**
 * Pascal 花括号注释段掩码（不可嵌套）：`{ … }` 内容双视图各置空，
 * 遇 `}` 交还调用方续扫代码模式。
 * @param {string} raw - 当前行。
 * @param {number} i - 段起始下标。
 * @returns {{nextI:number, code:string, masked:string, closed:boolean}} 段结果。
 */
function pascalMaskBrace(raw, i) {
  let code = ''
  let masked = ''
  while (i < raw.length) {
    code += ' '
    masked += ' '
    if (raw[i] === '}') return { nextI: i + 1, code, masked, closed: true }
    i++
  }
  return { nextI: i, code, masked, closed: false }
}

/**
 * Pascal 圆括号星块注释段掩码（不可嵌套）：`(* … *)` 内容双视图各置空，
 * 遇 `*)` 交还调用方续扫代码模式。
 * @param {string} raw - 当前行。
 * @param {number} i - 段起始下标。
 * @returns {{nextI:number, code:string, masked:string, closed:boolean}} 段结果。
 */
function pascalMaskParen(raw, i) {
  let code = ''
  let masked = ''
  while (i < raw.length) {
    if (raw[i] === '*' && raw[i + 1] === ')') return { nextI: i + 2, code: code + '  ', masked: masked + '  ', closed: true }
    code += ' '
    masked += ' '
    i++
  }
  return { nextI: i, code, masked, closed: false }
}

/**
 * Pascal 单引号字符串段扫描：`''` 为转义引号成对跳过（code 保留原文、
 * masked 置 2 空格），未转义 `'` 闭合（闭引号字符保留进 masked 的原
 * 配平口径——符号提取的花括号配平不因闭引号错位）。
 * @param {string} raw - 当前行。
 * @param {number} i - 开引号后一位置。
 * @returns {{nextI:number, code:string, masked:string, closed:boolean}} 段结果。
 */
function pascalMaskQuote(raw, i) {
  let code = ''
  let masked = ''
  while (i < raw.length) {
    const ch = raw[i]
    if (ch === "'") {
      if (raw[i + 1] === "'") { code += "''"; masked += '  '; i += 2; continue }
      return { nextI: i + 1, code: code + ch, masked: masked + ch, closed: true }
    }
    code += ch
    masked += ' '
    i++
  }
  return { nextI: i, code, masked, closed: false }
}

/**
 * Pascal 代码模式段扫描：`//` 行注释截断、`{` 开花括号注释、`(*` 开
 * 圆括号块注释、`'` 开字符串；返回段双视图与切换目标模式。
 * @param {string} raw - 当前行。
 * @param {number} i - 段起始下标。
 * @returns {{nextI:number, code:string, masked:string,
 *   mode:'code'|'comment'|'brace'|'paren'|'quote'}} 段结果。
 */
function pascalScanCodeMode(raw, i) {
  let code = ''
  let masked = ''
  while (i < raw.length) {
    const ch = raw[i]
    const next = raw[i + 1]
    if (ch === '/' && next === '/') return { nextI: raw.length, code, masked, mode: 'comment' }
    if (ch === '{') return { nextI: i + 1, code: code + ' ', masked: masked + ' ', mode: 'brace' }
    if (ch === '(' && next === '*') return { nextI: i + 2, code: code + '  ', masked: masked + '  ', mode: 'paren' }
    if (ch === "'") return { nextI: i + 1, code: code + ch, masked: masked + ch, mode: 'quote' }
    code += ch
    masked += ch
    i++
  }
  return { nextI: i, code, masked, mode: 'code' }
}

export function pascalScan(lines) {
  const codeOut = []
  const maskedOut = []
  let inBrace = false
  let inParen = false
  /** @type {string|null} */
  let quote = null
  for (const raw of lines) {
    let code = ''
    let masked = ''
    let i = 0
    while (i < raw.length) {
      if (inBrace) {
        const seg = pascalMaskBrace(raw, i)
        code += seg.code
        masked += seg.masked
        inBrace = !seg.closed
        i = seg.nextI
      } else if (inParen) {
        const seg = pascalMaskParen(raw, i)
        code += seg.code
        masked += seg.masked
        inParen = !seg.closed
        i = seg.nextI
      } else if (quote) {
        const seg = pascalMaskQuote(raw, i)
        code += seg.code
        masked += seg.masked
        quote = seg.closed ? null : quote
        i = seg.nextI
      } else {
        const seg = pascalScanCodeMode(raw, i)
        code += seg.code
        masked += seg.masked
        i = seg.nextI
        if (seg.mode === 'brace') inBrace = true
        else if (seg.mode === 'paren') inParen = true
        else if (seg.mode === 'quote') quote = "'"
      }
    }
    codeOut.push(code)
    maskedOut.push(masked)
  }
  return { code: codeOut, masked: maskedOut }
}

/**
 * 计算 Pascal 类型声明（class/record/interface）的结束行：按
 * `class`/`record`/`object`/`interface`/`dispinterface` 与 `end` 配平，
 * `class function`/`class procedure`/`class var`/`class property` 与
 * `class of` 不算新块。
 * @param {string[]} lines - 掩码行。
 * @param {number} startIdx - 类型声明起始行（0-based）。
 * @returns {number} 结束行（1-based）。
 */
function pascalTypeEnd(lines, startIdx) {
  let depth = 0
  for (let i = startIdx; i < lines.length; i++) {
    const normalized = lines[i].replace(
      /\bclass\s+(?:function|procedure|var|property|operator|constructor|destructor)\b|\bclass\s+of\b/gi, ' ',
    )
    const tokens = normalized.match(/\b(?:class|record|object|interface|dispinterface|end)\b/gi) ?? []
    for (const token of tokens) {
      if (token.toLowerCase() === 'end') depth--
      else depth++
    }
    if (depth <= 0) return i + 1
  }
  return startIdx + 1
}

/**
 * 计算 Pascal 例程体（`begin … end`）的结束行：从声明行起找到首个
 * `begin`，再按 `begin`/`case`/`try`/`asm` 与 `end` 配平；声明后直接
 * 遇到下一个声明（无 body，interface 段）时止于声明行。
 * @param {string[]} lines - 掩码行。
 * @param {number} startIdx - 声明起始行（0-based）。
 * @returns {number} 结束行（1-based）。
 */
function pascalRoutineEnd(lines, startIdx) {
  let depth = 0
  let started = false
  for (let i = startIdx; i < lines.length; i++) {
    const line = lines[i]
    if (!started) {
      if (/\bbegin\b/i.test(line)) started = true
      else if (i > startIdx && /^(?:procedure|function|constructor|destructor|property|type|uses|implementation|interface|end\.)\b/i.test(line.trim())) {
        return startIdx + 1
      } else continue
    }
    const tokens = line.match(/\b(?:begin|case|try|asm|end)\b/gi) ?? []
    for (const token of tokens) {
      if (token.toLowerCase() === 'end') depth--
      else depth++
    }
    if (depth <= 0) return i + 1
  }
  return startIdx + 1
}

/**
 * 提取 Object Pascal 符号：`unit`/`program`/`library`（class）、
 * `type X = class/interface/record`（class/interface/type）与
 * `procedure`/`function`/`constructor`/`destructor`（function；类内或
 * `TFoo.Bar` 形式为 method + `parent`）、`property`（variable）。
 * 注释、字符串与条件编译指令不登记。
 * @param {string[]} lines - 代码行。
 * @returns {SymbolInfo[]} 符号列表。
 */
function extractPascal(lines) {
  const { masked } = pascalScan(lines)
  const symbols = []
  /** @type {Array<{name:string, end:number}>} */
  const types = []
  for (let i = 0; i < masked.length; i++) {
    while (types.length > 0 && types[types.length - 1].end <= i + 1) types.pop()
    const line = masked[i].trim()
    if (line === '') continue

    const unitMatch = /^(?:unit|program|library)\s+([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)/i.exec(line)
    if (unitMatch) {
      symbols.push({
        name: unitMatch[1], kind: 'class', line: i + 1, endLine: masked.length, exported: true,
      })
      continue
    }

    const typeMatch = /^([A-Za-z_]\w*)\s*=\s*(class|interface|record|object|dispinterface)\b/i.exec(line)
    if (typeMatch) {
      const keyword = typeMatch[2].toLowerCase()
      const kind = keyword === 'interface' ? 'interface' : keyword === 'record' ? 'type' : 'class'
      const end = pascalTypeEnd(masked, i)
      const parent = types.length > 0 ? types[types.length - 1].name : undefined
      /** @type {object} */
      const symbol = { name: typeMatch[1], kind, line: i + 1, endLine: end, exported: true }
      if (parent) symbol.parent = parent
      symbols.push(symbol)
      types.push({ name: typeMatch[1], end })
      continue
    }

    const routineMatch = /^(?:class\s+)?(procedure|function|constructor|destructor)\s+(?:[\w.]+\.)?([A-Za-z_]\w*)/i.exec(line)
    if (routineMatch) {
      const qualified = /^(?:class\s+)?(?:procedure|function|constructor|destructor)\s+([\w.]+)/i.exec(line)
      const parts = (qualified?.[1] ?? routineMatch[2]).split('.')
      const parent = parts.length > 1
        ? parts[parts.length - 2]
        : (types.length > 0 ? types[types.length - 1].name : undefined)
      /** @type {object} */
      const symbol = {
        name: routineMatch[2],
        kind: parent ? 'method' : 'function',
        line: i + 1,
        endLine: pascalRoutineEnd(masked, i),
        exported: true,
      }
      if (parent) symbol.parent = parent
      symbols.push(symbol)
      continue
    }

    const propertyMatch = /^property\s+([A-Za-z_]\w*)/i.exec(line)
    if (propertyMatch) {
      const parent = types.length > 0 ? types[types.length - 1].name : undefined
      /** @type {object} */
      const symbol = {
        name: propertyMatch[1], kind: 'variable', line: i + 1, endLine: i + 1, exported: true,
      }
      if (parent) symbol.parent = parent
      symbols.push(symbol)
    }
  }
  return symbols
}

/**
 * Nix 块注释段掩码：直到块注释闭合序列（未闭合吃到行尾）。
 * @param {string} raw - 当前行。
 * @param {number} i - 段起始下标。
 * @returns {{nextI:number, masked:string, closed:boolean}} 段结果。
 */
function nixMaskBlock(raw, i) {
  let masked = ''
  while (i < raw.length) {
    if (raw[i] === '*' && raw[i + 1] === '/') return { nextI: i + 2, masked: masked + '  ', closed: true }
    masked += ' '
    i++
  }
  return { nextI: i, masked, closed: false }
}

/**
 * Nix 双引号字符串段掩码：反斜杠转义成对跳过，直到未转义 `"`。
 * @param {string} raw - 当前行。
 * @param {number} i - 段起始下标（开引号位置）。
 * @returns {{nextI:number, masked:string, closed:boolean}} 段结果。
 */
function nixMaskQuote(raw, i) {
  let masked = ''
  while (i < raw.length) {
    const ch = raw[i]
    if (ch === '\\') { i += 2; masked += '  '; continue }
    if (ch === '"') return { nextI: i + 1, masked: masked + ch, closed: true }
    masked += ' '
    i++
  }
  return { nextI: i, masked, closed: false }
}

/**
 * Nix 缩进字符串段掩码：`'''`、`''${`、`''\` 转义成组跳过，
 * 直到闭合的 `''`。
 * @param {string} raw - 当前行。
 * @param {number} i - 段起始下标。
 * @returns {{nextI:number, masked:string, closed:boolean}} 段结果。
 */
function nixMaskIndent(raw, i) {
  let masked = ''
  while (i < raw.length) {
    const ch = raw[i]
    if (ch === "'") {
      if (raw.startsWith("'''", i)) { i += 3; masked += '   '; continue }
      if (raw.startsWith("''${", i)) { i += 4; masked += '    '; continue }
      if (raw[i + 1] === "'" && raw[i + 2] === '\\') { i += 3; masked += '   '; continue }
      if (raw[i + 1] === "'") return { nextI: i + 2, masked: masked + "''", closed: true }
      masked += ' '
      i++
      continue
    }
    masked += ' '
    i++
  }
  return { nextI: i, masked, closed: false }
}

/**
 * 扫描 Nix 源码行：`#` 行注释、`/* … *\/` 块注释、双引号字符串
 * （反斜杠转义）与缩进字符串 `''…''`（`'''`、`''${`、`''\` 转义）
 * 内容替换为空格；路径字面量（`./x`、`<nixpkgs>`）保留。
 * @param {string[]} lines - 源码行。
 * @returns {string[]} 等长掩码行（行注释后截断）。
 */
export function nixScan(lines) {
  const out = []
  let inBlock = false
  let quote = null
  let indent = false
  for (const raw of lines) {
    let masked = ''
    let i = 0
    while (i < raw.length) {
      if (inBlock) {
        const seg = nixMaskBlock(raw, i)
        masked += seg.masked
        inBlock = !seg.closed
        i = seg.nextI
      } else if (quote) {
        const seg = nixMaskQuote(raw, i)
        masked += seg.masked
        quote = seg.closed ? null : quote
        i = seg.nextI
      } else if (indent) {
        const seg = nixMaskIndent(raw, i)
        masked += seg.masked
        indent = seg.closed
        i = seg.nextI
      } else {
        const ch = raw[i]
        const next = raw[i + 1]
        if (ch === '#') break
        if (ch === '/' && next === '*') { inBlock = true; i += 2; masked += '  '; continue }
        if (ch === '"') { quote = ch; i++; masked += ch; continue }
        if (ch === "'" && next === "'") { indent = true; i += 2; masked += "''"; continue }
        masked += ch
        i++
      }
    }
    out.push(masked)
  }
  return out
}

/** Nix 语言关键字——禁止被误识别为绑定名。 */
const NIX_KEYWORDS = new Set([
  'if', 'then', 'else', 'assert', 'with', 'let', 'in', 'inherit', 'rec',
  'or', 'null', 'true', 'false',
])

/**
 * 提取 Nix 绑定符号：属性集/let 内的 `name = value;`、属性路径
 * `a.b.c = value;`；值为属性集（`{`/`rec {`）登记 class 并配平范围，
 * lambda（`x: …` / `{ … }: …`）登记 function，其余登记 variable。
 * 嵌套属性集内的绑定带 `parent`；注释与字符串内文本不登记。
 * @param {string[]} lines - 代码行。
 * @returns {SymbolInfo[]} 符号列表。
 */
function extractNix(lines) {
  const masked = nixScan(lines)
  const symbols = []
  /** @type {Array<{name:string, end:number}>} */
  const containers = []
  for (let i = 0; i < masked.length; i++) {
    while (containers.length > 0 && containers[containers.length - 1].end <= i + 1) containers.pop()
    const line = masked[i].trim()
    if (line === '') continue
    const m = /^([A-Za-z_][\w'-]*(?:\.[A-Za-z_][\w'-]*)*)\s*=(?!=)\s*(.*)$/.exec(line)
    if (!m) continue
    const name = m[1]
    if (NIX_KEYWORDS.has(name)) continue
    const value = m[2].trim()
    const parent = containers.length > 0 ? containers[containers.length - 1].name : undefined
    /** @type {string} */
    let kind = 'variable'
    let endLine = i + 1
    const lambda = /^[A-Za-z_][\w'-]*\s*:/.test(value) || /^\{[^}]*\}\s*:/.test(value)
    if (lambda) {
      kind = 'function'
    } else if (/^rec\s*\{/.test(value) || value.startsWith('{')) {
      kind = 'class'
      endLine = findBlockEnd(masked, i)
      containers.push({ name, end: endLine })
    }
    /** @type {object} */
    const symbol = { name, kind, line: i + 1, endLine, exported: true }
    if (parent) symbol.parent = parent
    symbols.push(symbol)
  }
  return symbols
}

/**
 * 扫描 Visual Basic .NET 源码行：`'` 行注释、`REM` 注释行与双引号
 * 字符串（`""` 双写转义）内容替换为空格。
 * @param {string[]} lines - 源码行。
 * @returns {string[]} 等长掩码行（行注释后截断）。
 */
export function vbnetScan(lines) {
  const out = []
  let quote = null
  for (const raw of lines) {
    if (/^\s*REM\b/i.test(raw)) { out.push(' '.repeat(raw.length)); continue }
    let masked = ''
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i]
      if (quote) {
        if (ch === '"') {
          if (raw[i + 1] === '"') { i++; masked += '  ' }
          else { quote = null; masked += ch }
        } else masked += ' '
        continue
      }
      if (ch === "'") break
      if (ch === '"') { quote = ch; masked += ch; continue }
      masked += ch
    }
    out.push(masked)
  }
  return out
}

/** VB.NET 修饰符前缀（类型与例程声明共用，可叠加）。 */
const VB_MODIFIERS = '(?:Public|Private|Protected|Friend|Partial|MustInherit|NotInheritable|Shared|ReadOnly|WriteOnly|Default|Overloads|Shadows|Custom|Async|Iterator|Overrides|Overridable|MustOverride|NotOverridable)'

/** 是否标记为非导出（Private/Friend/Protected 任一出现）。 */
function vbnetNonExported(line) {
  return /\b(?:Private|Friend|Protected)\b/i.test(line)
}

/**
 * 计算 VB.NET 类型声明（Class/Module/Structure/Interface/Enum/Namespace）
 * 的结束行：统计类型声明与 `End <type>` 配平。
 * @param {string[]} lines - 掩码行。
 * @param {number} startIdx - 声明起始行（0-based）。
 * @returns {number} 结束行（1-based）。
 */
function vbnetTypeEnd(lines, startIdx) {
  const openRe = new RegExp(`^(?:${VB_MODIFIERS}\\s+)*(?:Class|Module|Structure|Interface|Enum|Namespace)\\b`, 'i')
  const closeRe = /^End\s+(?:Class|Module|Structure|Interface|Enum|Namespace)\b/i
  let depth = 0
  for (let i = startIdx; i < lines.length; i++) {
    const line = lines[i].trim()
    if (openRe.test(line)) depth++
    if (closeRe.test(line)) depth--
    if (depth <= 0) return i + 1
  }
  return startIdx + 1
}

/**
 * 计算 VB.NET 例程（Sub/Function/Property/Event）的结束行：命中
 * `End <keyword>` 为止；若先遇到下一个声明（接口声明/MustOverride 等
 * 无 body 形式）则止于声明行。
 * @param {string[]} lines - 掩码行。
 * @param {number} startIdx - 声明起始行（0-based）。
 * @param {string} keyword - 声明关键字（原样，用于匹配 End）。
 * @returns {number} 结束行（1-based）。
 */
function vbnetRoutineEnd(lines, startIdx, keyword) {
  const endRe = new RegExp(`^End\\s+${keyword}\\b`, 'i')
  const declRe = new RegExp(`^(?:${VB_MODIFIERS}\\s+)*(?:Sub|Function|Property|Event|Operator|Class|Module|Structure|Interface|Enum|Namespace)\\b`, 'i')
  for (let i = startIdx; i < lines.length; i++) {
    const line = lines[i].trim()
    if (i > startIdx && declRe.test(line)) return startIdx + 1
    if (endRe.test(line)) return i + 1
  }
  return startIdx + 1
}

/**
 * 提取 Visual Basic .NET 符号：`Namespace`/`Class`/`Module`/`Structure`/
 * `Interface`/`Enum`（class/interface/type）与 `Sub`/`Function`/
 * `Property`/`Event`（function/variable；类内为 method 并带 `parent`）。
 * `Private`/`Friend`/`Protected` 标记非导出；注释与字符串不登记。
 * @param {string[]} lines - 代码行。
 * @returns {SymbolInfo[]} 符号列表。
 */
function extractVbnet(lines) {
  const masked = vbnetScan(lines)
  const symbols = []
  /** @type {Array<{name:string, end:number}>} */
  const types = []
  const typeRe = new RegExp(`^(?:${VB_MODIFIERS}\\s+)*(Class|Module|Structure|Interface|Enum|Namespace)\\s+([A-Za-z_]\\w*(?:\\.[A-Za-z_]\\w*)*)`, 'i')
  const routineRe = new RegExp(`^(?:${VB_MODIFIERS}\\s+)*(Sub|Function|Property|Event|Operator)\\s+([A-Za-z_]\\w*)`, 'i')
  for (let i = 0; i < masked.length; i++) {
    while (types.length > 0 && types[types.length - 1].end <= i + 1) types.pop()
    const line = masked[i].trim()
    if (line === '') continue

    const typeMatch = typeRe.exec(line)
    if (typeMatch) {
      const keyword = typeMatch[1].toLowerCase()
      const kind = keyword === 'interface' ? 'interface' : keyword === 'enum' ? 'type' : 'class'
      const end = vbnetTypeEnd(masked, i)
      const parent = types.length > 0 ? types[types.length - 1].name : undefined
      /** @type {object} */
      const symbol = {
        name: typeMatch[2], kind, line: i + 1, endLine: end, exported: !vbnetNonExported(line),
      }
      if (parent) symbol.parent = parent
      symbols.push(symbol)
      types.push({ name: typeMatch[2], end })
      continue
    }

    const routineMatch = routineRe.exec(line)
    if (!routineMatch) continue
    const keyword = routineMatch[1].toLowerCase()
    const parent = types.length > 0 ? types[types.length - 1].name : undefined
    const kind = keyword === 'property' || keyword === 'event'
      ? 'variable'
      : parent ? 'method' : 'function'
    /** @type {object} */
    const symbol = {
      name: routineMatch[2],
      kind,
      line: i + 1,
      endLine: vbnetRoutineEnd(masked, i, routineMatch[1]),
      exported: !vbnetNonExported(line),
    }
    if (parent) symbol.parent = parent
    symbols.push(symbol)
  }
  return symbols
}

/**
 * 扫描 Tcl 源码行：行首 `#` 注释整行屏蔽、命令分隔符 `;` 后的 `#`
 * 注释截断、双引号字符串（反斜杠转义）内容替换为空格；`{…}` 字面量块
 * 保留（Tcl 的 proc/类体本身就在花括号内，需要参与配平）。
 * @param {string[]} lines - 源码行。
 * @returns {string[]} 等长掩码行（行注释后截断）。
 */
export function tclScan(lines) {
  const out = []
  for (const raw of lines) {
    if (/^\s*#/.test(raw)) { out.push(' '.repeat(raw.length)); continue }
    let masked = ''
    let quote = null
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i]
      if (quote) {
        if (ch === '\\') { i++; masked += '  ' }
        else if (ch === '"') { quote = null; masked += ch }
        else masked += ' '
        continue
      }
      if (ch === '#' && /;\s*$/.test(raw.slice(0, i))) break
      if (ch === '"') { quote = ch; masked += ch; continue }
      masked += ch
    }
    out.push(masked)
  }
  return out
}

/**
 * 计算 Tcl 块（proc/namespace/类体）的结束行：按整行花括号净值配平，
 * 声明行可同时包含参数列表与 body。
 * @param {string[]} lines - 掩码行。
 * @param {number} startIdx - 声明起始行（0-based）。
 * @returns {number} 结束行（1-based）。
 */
function tclBlockEnd(lines, startIdx) {
  let depth = 0
  let started = false
  for (let i = startIdx; i < lines.length; i++) {
    for (const ch of lines[i]) {
      if (ch === '{') depth++
      else if (ch === '}') depth--
    }
    if (depth > 0) started = true
    if ((started && depth <= 0) || (!started && i === startIdx && depth === 0)) return i + 1
  }
  return startIdx + 1
}

/**
 * 提取 Tcl 符号：`proc name {args} {…}`（function；命名空间内为 method
 * 并带 `parent`）、`namespace eval Foo {…}` 与 TclOO
 * `oo::class create Foo {…}`（class），以及类体内 `method`/`constructor`/
 * `destructor`（method + `parent`）。注释与字符串内的伪定义不登记。
 * @param {string[]} lines - 代码行。
 * @returns {SymbolInfo[]} 符号列表。
 */
function extractTcl(lines) {
  const masked = tclScan(lines)
  const symbols = []
  /** @type {Array<{name:string, end:number}>} */
  const containers = []
  for (let i = 0; i < masked.length; i++) {
    while (containers.length > 0 && containers[containers.length - 1].end <= i + 1) containers.pop()
    const line = masked[i].trim()
    if (line === '') continue
    const parent = containers.length > 0 ? containers[containers.length - 1].name : undefined

    const nsMatch = /^namespace\s+eval\s+(?:::)?([A-Za-z_][\w:]*)\s*\{/.exec(line)
    if (nsMatch) {
      const end = tclBlockEnd(masked, i)
      symbols.push({ name: nsMatch[1], kind: 'class', line: i + 1, endLine: end, exported: true })
      containers.push({ name: nsMatch[1], end })
      continue
    }
    const ooMatch = /^oo::class\s+create\s+([A-Za-z_]\w*)\s*\{/.exec(line)
    if (ooMatch) {
      const end = tclBlockEnd(masked, i)
      /** @type {object} */
      const symbol = { name: ooMatch[1], kind: 'class', line: i + 1, endLine: end, exported: true }
      if (parent) symbol.parent = parent
      symbols.push(symbol)
      containers.push({ name: ooMatch[1], end })
      continue
    }
    const procMatch = /^proc\s+(?:::)?([A-Za-z_][\w:]*)\s*\{/.exec(line)
    if (procMatch) {
      const parts = procMatch[1].split('::')
      const name = parts[parts.length - 1]
      const nsParent = parts.length > 1 ? parts.slice(0, -1).join('::') : parent
      /** @type {object} */
      const symbol = {
        name, kind: nsParent ? 'method' : 'function', line: i + 1,
        endLine: tclBlockEnd(masked, i), exported: true,
      }
      if (nsParent) symbol.parent = nsParent
      symbols.push(symbol)
      continue
    }
    const methodMatch = /^(method|constructor|destructor)\s*(?:([A-Za-z_]\w*)\s*)?\{/.exec(line)
    if (methodMatch && parent && line.startsWith(methodMatch[1])) {
      symbols.push({
        name: methodMatch[2] ?? methodMatch[1],
        kind: 'method',
        line: i + 1,
        endLine: tclBlockEnd(masked, i),
        exported: true,
        parent,
      })
    }
  }
  return symbols
}

/**
 * F# 预处理指令行判定（`#if`/`#else`/`#load` 等整行跳过）。
 * @param {string} raw - 当前行原文。
 * @returns {boolean} 属于需跳过的指令行返回 true。
 */
function fsharpIsDirective(raw) {
  return /^\s*#(?:if|else|elif|endif|light|nowarn|load|r|time)\b/i.test(raw)
}

/**
 * F# 块注释段掩码（可嵌套，深度由参数带入带出）：`(*` 计深、`*)` 计浅，
 * 深度归零即交还调用方续扫代码模式。
 * @param {string} raw - 当前行。
 * @param {number} i - 段起始下标。
 * @param {number} blockDepth - 进入段时的块注释深度（> 0）。
 * @returns {{nextI:number, masked:string, blockDepth:number}} 段结果与剩余深度。
 */
function fsharpMaskBlock(raw, i, blockDepth) {
  let masked = ''
  while (i < raw.length && blockDepth > 0) {
    if (raw[i] === '(' && raw[i + 1] === '*') { blockDepth++; i += 2; masked += '  '; continue }
    if (raw[i] === '*' && raw[i + 1] === ')') { blockDepth--; i += 2; masked += '  '; continue }
    masked += ' '
    i++
  }
  return { nextI: i, masked, blockDepth }
}

/**
 * F# 三引号字符串段掩码：直到闭合的 `"""`。
 * @param {string} raw - 当前行。
 * @param {number} i - 段起始下标。
 * @returns {{nextI:number, masked:string, closed:boolean}} 段结果。
 */
function fsharpMaskTripleQuote(raw, i) {
  let masked = ''
  while (i < raw.length) {
    if (raw.startsWith('"""', i)) return { nextI: i + 3, masked: masked + '   ', closed: true }
    masked += ' '
    i++
  }
  return { nextI: i, masked, closed: false }
}

/**
 * F# 普通字符串段掩码：反斜杠转义成对跳过，直到未转义 `"`。
 * @param {string} raw - 当前行。
 * @param {number} i - 段起始下标。
 * @returns {{nextI:number, masked:string, closed:boolean}} 段结果。
 */
function fsharpMaskQuote(raw, i) {
  let masked = ''
  while (i < raw.length) {
    const ch = raw[i]
    if (ch === '\\') { i += 2; masked += '  '; continue }
    if (ch === '"') return { nextI: i + 1, masked: masked + ch, closed: true }
    masked += ' '
    i++
  }
  return { nextI: i, masked, closed: false }
}

/**
 * F# 代码模式段扫描：`//` 行注释截断、`(*` 开块注释、`"""`/`"` 开字符串；
 * 返回段掩码与切换目标模式。
 * @param {string} raw - 当前行。
 * @param {number} i - 段起始下标。
 * @returns {{nextI:number, masked:string, mode:'code'|'comment'|'block'|'triple'|'quote'}} 段结果。
 */
function fsharpMaskCodeMode(raw, i) {
  let masked = ''
  while (i < raw.length) {
    const ch = raw[i]
    const next = raw[i + 1]
    if (ch === '/' && next === '/') return { nextI: raw.length, masked, mode: 'comment' }
    if (ch === '(' && next === '*') return { nextI: i + 2, masked: masked + '  ', mode: 'block' }
    if (raw.startsWith('"""', i)) return { nextI: i + 3, masked: masked + '   ', mode: 'triple' }
    if (ch === '"') return { nextI: i + 1, masked: masked + ch, mode: 'quote' }
    masked += ch
    i++
  }
  return { nextI: i, masked, mode: 'code' }
}

/**
 * 扫描 F# 源码行：`//` 行注释、可嵌套 `(* … *)` 块注释、三引号与普通
 * 字符串（反斜杠转义）内容替换为空格；`#if`/`#load` 等预处理指令行忽略。
 * @param {string[]} lines - 源码行。
 * @returns {string[]} 等长掩码行（行注释后截断）。
 */
export function fsharpScan(lines) {
  const out = []
  let blockDepth = 0
  /** @type {string|null} */
  let quote = null
  for (const raw of lines) {
    if (blockDepth === 0 && quote === null && fsharpIsDirective(raw)) {
      out.push(' '.repeat(raw.length))
      continue
    }
    let masked = ''
    let i = 0
    while (i < raw.length) {
      if (blockDepth > 0) {
        const seg = fsharpMaskBlock(raw, i, blockDepth)
        masked += seg.masked
        blockDepth = seg.blockDepth
        i = seg.nextI
      } else if (quote === '"""') {
        const seg = fsharpMaskTripleQuote(raw, i)
        masked += seg.masked
        quote = seg.closed ? null : quote
        i = seg.nextI
      } else if (quote === '"') {
        const seg = fsharpMaskQuote(raw, i)
        masked += seg.masked
        quote = seg.closed ? null : quote
        i = seg.nextI
      } else {
        const seg = fsharpMaskCodeMode(raw, i)
        masked += seg.masked
        if (seg.mode === 'block') { blockDepth = 1; i = seg.nextI; continue }
        if (seg.mode === 'triple') { quote = '"""'; i = seg.nextI; continue }
        if (seg.mode === 'quote') { quote = '"'; i = seg.nextI; continue }
        if (seg.mode === 'comment') break
        i = seg.nextI
      }
    }
    out.push(masked)
  }
  return out
}

/**
 * 计算 F# 类型声明的结束行：`class`/`interface` 找配对 `end`，同行闭合
 * 或 record/union 单行止于本行，其余按缩进块。
 * @param {string[]} masked - 掩码行。
 * @param {number} startIdx - 声明起始行（0-based）。
 * @param {number} indent - 声明行缩进。
 * @returns {number} 结束行（1-based）。
 */
function fsharpTypeEnd(masked, startIdx, indent) {
  const line = masked[startIdx]
  if (/\bend\b/.test(line)) return startIdx + 1
  if (/\b(?:class|interface)\b/.test(line)) {
    for (let j = startIdx + 1; j < masked.length; j++) {
      if (/^\s*end\b/.test(masked[j])) return j + 1
    }
  }
  if (/\}\s*$/.test(line)) return startIdx + 1
  const blockEnd = haskellBlockEnd(masked, startIdx, indent)
  return blockEnd > startIdx + 1 ? blockEnd : startIdx + 1
}

/**
 * 登记 F# 符号；在容器（namespace/module/type）内时附带 parent。
 * @param {SymbolInfo[]} symbols - 符号输出数组。
 * @param {string} name - 符号名。
 * @param {string} kind - 符号种类。
 * @param {number} line - 起始行（1-based）。
 * @param {number} endLine - 结束行（1-based）。
 * @param {string|undefined} parent - 归属容器名（无则 undefined）。
 */
function fsharpPushSymbol(symbols, name, kind, line, endLine, parent) {
  /** @type {object} */
  const symbol = { name, kind, line, endLine, exported: true }
  if (parent) symbol.parent = parent
  symbols.push(symbol)
}

/**
 * 登记 F# module：顶层（缩进 0）且非 `=` 内联形式时清空容器栈
 * （`module X = …` 为内联体、`module X` 为整文件作用域）；`=` 内联或
 * 缩进体按块结束推导 end，否则延伸到文件尾。
 * @param {SymbolInfo[]} symbols - 符号输出数组。
 * @param {Array<{name:string, end:number}>} containers - 容器范围栈。
 * @param {string[]} masked - 掩码行数组。
 * @param {number} i - 声明行索引（0-based）。
 * @param {number} indent - 当前行缩进。
 * @param {string|undefined} parent - 归属容器名。
 * @param {string} name - module 名。
 * @param {string|undefined} hasEquals - `=` 捕获组（有值表示内联形式）。
 */
function fsharpPushModule(symbols, containers, masked, i, indent, parent, name, hasEquals) {
  if (indent === 0 && !hasEquals) containers.length = 0
  const end = hasEquals || indent > 0
    ? haskellBlockEnd(masked, i, indent)
    : masked.length
  fsharpPushSymbol(symbols, name, 'class', i + 1, end, parent)
  containers.push({ name, end })
}

/**
 * F# 类型声明的符号种类：行含 interface 关键字记 interface；含 class
 * 关键字或老式 `type X(...)` 构造器形态记 class；其余记 type。
 * @param {string} line - 当前行。
 * @returns {'interface'|'class'|'type'} 符号种类。
 */
function fsharpTypeKeyword(line) {
  if (/\binterface\b/.test(line)) return 'interface'
  if (/\bclass\b/.test(line) || /^type\s+(?:private\s+|internal\s+)?[A-Za-z_]\w*\s*\(/.test(line)) return 'class'
  return 'type'
}

function extractFsharp(lines) {
  const masked = fsharpScan(lines)
  const symbols = []
  /** @type {Array<{name:string, end:number}>} */
  const containers = []
  for (let i = 0; i < masked.length; i++) {
    while (containers.length > 0 && containers[containers.length - 1].end <= i + 1) containers.pop()
    const rawLine = masked[i]
    const line = rawLine.trim()
    if (line === '') continue
    const indent = haskellIndentOf(rawLine)
    const parent = containers.length > 0 ? containers[containers.length - 1].name : undefined

    const nsMatch = /^namespace\s+([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)/.exec(line)
    if (nsMatch) {
      if (indent === 0) containers.length = 0
      // namespace 是绝对路径，不挂 parent（与 module/type/member/let 不同）
      fsharpPushSymbol(symbols, nsMatch[1], 'class', i + 1, masked.length, undefined)
      containers.push({ name: nsMatch[1], end: masked.length })
      continue
    }

    const moduleMatch = /^module\s+(?:private\s+|internal\s+)?([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)\s*(=)?/.exec(line)
    if (moduleMatch) {
      fsharpPushModule(symbols, containers, masked, i, indent, parent, moduleMatch[1], moduleMatch[2])
      continue
    }

    const typeMatch = /^type\s+(?:private\s+|internal\s+)?([A-Za-z_]\w*)(?:<[^>]*>)?\s*(?:\([^)]*\))?\s*=/.exec(line)
    if (typeMatch) {
      const end = fsharpTypeEnd(masked, i, indent)
      fsharpPushSymbol(symbols, typeMatch[1], fsharpTypeKeyword(line), i + 1, end, parent)
      containers.push({ name: typeMatch[1], end })
      continue
    }

    const memberMatch = /^(?:abstract\s+member|member)\s+(?:(?:private|internal|public|static|override|default|inline)\s+)*(?:[A-Za-z_]\w*\.)?([A-Za-z_]\w*)/.exec(line)
    const overrideMatch = /^(?:override|default)\s+(?:[A-Za-z_]\w*\.)?([A-Za-z_]\w*)\s*\(/.exec(line)
    const memberName = memberMatch?.[1] ?? overrideMatch?.[1]
    if (memberName) {
      const end = haskellBlockEnd(masked, i, indent)
      fsharpPushSymbol(symbols, memberName, parent ? 'method' : 'function', i + 1, end > i + 1 ? end : i + 1, parent)
      continue
    }

    const letMatch = /^let\s+(?:(?:rec|inline|mutable|private|internal)\s+)*([A-Za-z_]\w*)/.exec(line)
    if (letMatch) {
      const rest = line.slice(line.indexOf(letMatch[1]) + letMatch[1].length)
      const beforeEquals = (rest.split('=')[0] ?? '').replace(/:\s*[^=]*$/, '').trim()
      const end = haskellBlockEnd(masked, i, indent)
      fsharpPushSymbol(symbols, letMatch[1], beforeEquals !== '' ? 'function' : 'variable', i + 1, end > i + 1 ? end : i + 1, parent)
    }
  }
  return symbols
}

/**
 * 匿名 typedef（`typedef struct { ... } Name;`）：别名在闭合 `}` 之后。
 * @param {string[]} lines - 代码行。
 * @param {string} trimmed - 当前行（已 trim）。
 * @param {number} startIdx - 当前行下标（0-based）。
 * @returns {{symbol:object, range:object}|null} 符号与类型范围；未命中或闭合后无别名返回 null。
 */
function cppAnonymousTypedef(lines, trimmed, startIdx) {
  if (!/^typedef\s+(?:struct|union|enum)\s*\{/.test(trimmed)) return null
  const term = cppTerminator(lines, startIdx)
  if (!term || term.kind !== 'brace') return null
  const endLine = findBlockEnd(lines, term.index)
  for (let j = endLine - 1; j < Math.min(lines.length, endLine + 2); j++) {
    const alias = /\}\s*(?<alias>[A-Za-z_]\w*)\s*;/.exec(lines[j])
    if (alias) {
      return {
        symbol: {
          name: alias.groups.alias,
          kind: trimmed.startsWith('typedef enum') ? 'type' : 'class',
          line: startIdx + 1,
          endLine,
          exported: true,
        },
        range: { name: alias.groups.alias, start: startIdx + 1, end: endLine },
      }
    }
  }
  return null
}

/**
 * 具名类型声明（`class/struct/union/enum class Name`）：登记符号并给出
 * 块范围（函数归属用）。
 * 名称后必须是块/继承/前向声明/结束，`struct Foo x;` 这类变量声明跳过。
 * @param {string[]} lines - 代码行。
 * @param {string} trimmed - 当前行（已 trim）。
 * @param {number} startIdx - 当前行下标（0-based）。
 * @returns {{symbol:object, range:object}|null} 符号与类型范围；未命中返回 null。
 */
function cppTaggedTypeDecl(lines, trimmed, startIdx) {
  const tm = /^(?:template\s*<[^>]*>\s*)?(?:(?:typedef|export)\s+)?(?<kind>class|struct|union|enum(?:\s+class)?)\s+(?<name>[A-Za-z_]\w*)\b/.exec(trimmed)
  if (!tm) return null
  const rest = trimmed.slice(tm[0].length)
  if (!/^\s*(?:final\s*)?[:{;,)]/.test(rest) && !/^\s*$/.test(rest)) return null
  const term = cppTerminator(lines, startIdx)
  if (!term || term.kind !== 'brace') return null
  const endLine = findBlockEnd(lines, term.index)
  return {
    symbol: {
      name: tm.groups.name,
      kind: tm.groups.kind.startsWith('enum') ? 'type' : 'class',
      line: startIdx + 1,
      endLine,
      exported: true,
    },
    range: { name: tm.groups.name, start: startIdx + 1, end: endLine },
  }
}

/**
 * 当前行是否为可解析代码（排除空行、注释与预处理指令）。
 * @param {string} trimmed - 当前行（已 trim）。
 * @returns {boolean} 可解析返回 true。
 */
function cppIsCodeLine(trimmed) {
  return trimmed !== '' && !trimmed.startsWith('//') && !trimmed.startsWith('*')
    && !trimmed.startsWith('/*') && !trimmed.startsWith('#')
}

/**
 * 第一遍扫描：类型声明（函数归属需要先知道类范围）。
 * @param {string[]} lines - 代码行。
 * @returns {{symbols:object[], typeRanges:Array<{name:string, start:number, end:number}>}} 符号与类型范围。
 */
function cppScanTypeDeclarations(lines) {
  const symbols = []
  const typeRanges = []
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim()
    if (!cppIsCodeLine(trimmed)) continue
    const anonymous = cppAnonymousTypedef(lines, trimmed, i)
    if (anonymous) {
      symbols.push(anonymous.symbol)
      typeRanges.push(anonymous.range)
      continue
    }
    const tagged = cppTaggedTypeDecl(lines, trimmed, i)
    if (tagged) {
      symbols.push(tagged.symbol)
      typeRanges.push(tagged.range)
    }
  }
  return { symbols, typeRanges }
}

/**
 * 函数头匹配：剥离模板前缀与 `[[attribute]]` 后解析 `返回类型 + 名称(`。
 * 返回类型/修饰符需以空白或指针符收尾，避免把标识符拆成 pre+name。
 * @param {string} trimmed - 当前行（已 trim）。
 * @returns {{name:string, pre:string}|null} 函数名与返回类型前缀；未命中返回 null。
 */
function cppFunctionHead(trimmed) {
  const head = trimmed
    .replace(/^template\s*<[^>]*>\s*/, '')
    .replace(/^(?:\[\[[^\]]*\]\]\s*)+/, '')
  const fm = new RegExp(`^(?<pre>[A-Za-z_][\\w:<>,*&\\s]*?[\\s*&]+)?(?<name>${CPP_NAME})\\s*\\(`).exec(head)
  if (!fm) return null
  return { name: fm.groups.name, pre: (fm.groups.pre ?? '').trim() }
}

/**
 * 定位当前行所属的最近类型范围（嵌套时最内层优先）。
 * @param {Array<{name:string, start:number, end:number}>} typeRanges - 第一遍的类型范围（按声明序）。
 * @param {number} line - 当前行号（1-based）。
 * @returns {object|null} 类型范围或 null。
 */
function cppEnclosingType(typeRanges, line) {
  return [...typeRanges].reverse().find(r => r.start < line && r.end >= line)
}

/**
 * 第二遍扫描：函数/方法与类内构造/析构。
 * 无返回类型时只接受类内构造/析构与类外限定定义（`Foo::Foo` / `Foo::~Foo`）；
 * 类外定义的限定名给出归属（`Foo::bar` → Foo）。
 * @param {string[]} lines - 代码行。
 * @param {Array<{name:string, start:number, end:number}>} typeRanges - 第一遍的类型范围。
 * @returns {object[]} 函数/方法符号。
 */
function cppScanFunctions(lines, typeRanges) {
  const symbols = []
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim()
    if (!cppIsCodeLine(trimmed)) continue
    const head = cppFunctionHead(trimmed)
    if (!head) continue
    const { name, pre } = head
    const lastSegment = name.split('::').pop()
    const bareName = lastSegment.replace(/^~/, '')
    const parentRange = cppEnclosingType(typeRanges, i + 1)
    if (CPP_KEYWORDS.has(name) || CPP_KEYWORDS.has(pre.split(/\s+/)[0])) continue
    if (pre === '') {
      const inClassCtor = parentRange && bareName === parentRange.name
      const qualifiedCtor = name.includes('::') && bareName === name.split('::')[0]
      if (!inClassCtor && !qualifiedCtor) continue
    }
    const term = cppTerminator(lines, i)
    if (!term) continue
    const endLine = term.kind === 'brace' ? findBlockEnd(lines, term.index) : term.index + 1
    const parent = name.includes('::')
      ? name.split('::').slice(0, -1).join('::')
      : parentRange?.name
    symbols.push({
      name: lastSegment,
      kind: parent ? 'method' : 'function',
      line: i + 1,
      endLine,
      // C 没有 export 概念；static 函数视为文件内私有
      exported: !/\bstatic\b/.test(pre),
      ...(parent ? { parent } : {}),
    })
  }
  return symbols
}

/**
 * 提取 C/C++ 符号：class / struct / union / enum / typedef 与函数、方法、
 * 构造/析构函数。轻量行级解析（两遍扫描：先类型后函数，函数归属依赖类范围）：
 * - 类型声明要求名称后紧跟 `{`/`:`/`;`/`final`，避免把 `struct Foo x;` 变量误判；
 * - 函数要求有返回类型，或位于类体内且与类同名（构造/析构），避免把宏调用
 *   与普通调用表达式当成定义；
 * - 声明头可跨多行（参数逐行书写），块范围从函数体 `{` 起算；
 * - 原型（`;` 结尾）记为单行符号，类内函数带 `parent`。
 * @param {string[]} lines - 代码行。
 * @returns {SymbolInfo[]} 符号列表。
 */
function extractCpp(lines) {
  const { symbols, typeRanges } = cppScanTypeDeclarations(lines)
  symbols.push(...cppScanFunctions(lines, typeRanges))
  return symbols
}

/**
 * Ada 的注释/字符串屏蔽（双视图）：`--` 到行尾为注释，双引号字符串
 * （`""` 表示转义引号）置空；字符字面量 `'a'` 不屏蔽，避免破坏
 * `X'Length` 这类属性引用。
 * @param {string[]} lines - 代码行。
 * @returns {{code:string[], masked:string[]}} 原行与等长掩码行。
 */
export function adaScan(lines) {
  const code = []
  const masked = []
  for (const line of lines) {
    let out = ''
    let inString = false
    for (let i = 0; i < line.length; i++) {
      const ch = line[i]
      if (inString) {
        if (ch === '"') {
          if (line[i + 1] === '"') { out += '  '; i++; continue }
          inString = false
        }
        out += ' '
        continue
      }
      if (ch === '"') { inString = true; out += ' '; continue }
      if (ch === '-' && line[i + 1] === '-') break
      out += ch
    }
    code.push(line)
    masked.push(out.padEnd(line.length, ' '))
  }
  return { code, masked }
}

/** Ada 保留字（禁止被识别为对象/类型名）。 */
const ADA_KEYWORDS = new Set([
  'abort', 'abs', 'abstract', 'accept', 'access', 'aliased', 'all', 'and', 'array',
  'at', 'begin', 'body', 'case', 'constant', 'declare', 'delay', 'delta', 'digits',
  'do', 'else', 'elsif', 'end', 'entry', 'exception', 'exit', 'for', 'function',
  'generic', 'goto', 'if', 'in', 'interface', 'is', 'limited', 'loop', 'mod', 'new',
  'not', 'null', 'of', 'or', 'others', 'out', 'overriding', 'package', 'pragma',
  'private', 'procedure', 'protected', 'raise', 'range', 'record', 'rem', 'renames',
  'requeue', 'return', 'reverse', 'select', 'separate', 'some', 'subtype', 'synchronized',
  'tagged', 'task', 'terminate', 'then', 'type', 'until', 'use', 'when', 'while', 'with',
])

/**
 * 定位 Ada 声明头的结束行：参数/返回类型可跨行，直到出现 `is` 或 `;`。
 * @param {string[]} masked - 掩码行。
 * @param {number} startIdx - 声明起始行索引（0-based）。
 * @returns {number} 出现 `is`/`;` 的行索引；扫描上限 20 行。
 */
function adaHeaderEnd(masked, startIdx) {
  const limit = Math.min(masked.length, startIdx + 20)
  for (let i = startIdx; i < limit; i++) {
    if (/\bis\b/i.test(masked[i]) || masked[i].includes(';')) return i
  }
  return startIdx
}

/**
 * 定位 `type X is record … end record;` 的结束行。
 * @param {string[]} masked - 掩码行。
 * @param {number} startIdx - 声明起始行索引（0-based）。
 * @returns {number} 含 `end record;` 的行索引（找不到时退回起始行）。
 */
function adaRecordEnd(masked, startIdx) {
  for (let i = startIdx; i < masked.length; i++) {
    if (/^\s*end\s+record\s*;/i.test(masked[i])) return i
  }
  return startIdx
}

/**
 * 最近的包/子程序单元名（用于符号 `parent`）。
 * @param {Array<{kind:string, name?:string}>} stack - 当前块栈。
 * @returns {string|null} 单元名；无单元时 null。
 */
function adaEnclosingUnit(stack) {
  for (let i = stack.length - 1; i >= 0; i--) {
    const frame = stack[i]
    if (frame.kind === 'unit' && typeof frame.name === 'string') return frame.name
  }
  return null
}

/** 包级符号的导出判定：未落入 private 单元帧即公开。 */
function adaExported(stack) {
  return !stack.some(frame => frame.kind === 'unit' && frame.private === true)
}

/**
 * 标记 `private` 段：最近的单元帧转私有（其后的声明不是公开接口）。
 * @param {Array<object>} stack - 单元/declare 栈（写入侧）。
 * @returns {void}
 */
function adaMarkPrivate(stack) {
  for (let j = stack.length - 1; j >= 0; j--) {
    if (stack[j].kind === 'unit') { stack[j].private = true; break }
  }
}

/**
 * 处理 `end` 行：record/if/loop/case/select/block 只调记录深度不关闭单元；
 * 裸 `end;` 关闭最近的匿名 declare 块；命名 end 关闭单元并回填 endLine。
 * @param {string} line - 屏蔽后的当前行（已 trim）。
 * @param {number} i - 当前行下标（0-based）。
 * @param {Array<object>} stack - 单元/declare 栈（写入侧）。
 * @param {Array<object>} symbols - 符号数组（endLine 回填补丁）。
 * @param {number} recordDepth - 当前 record 嵌套深度。
 * @returns {number} 更新后的 recordDepth。
 */
function adaCloseUnit(line, i, stack, symbols, recordDepth) {
  if (/^end\s+record\b/i.test(line)) recordDepth = Math.max(0, recordDepth - 1)
  if (/^end\s+(if|loop|case|record|select|block)\b/i.test(line)) return recordDepth
  // 裸 `end;` 关闭的是最近的匿名 declare 块（若有），不关闭外层单元
  const named = /^end\s+[A-Za-z]/i.test(line)
  const top = stack[stack.length - 1]
  if (!named && top && top.kind === 'declare') {
    stack.pop()
    return recordDepth
  }
  // 命名 end 属于单元；防御性清掉其上方残留的 declare
  while (stack.length > 0 && stack[stack.length - 1].kind === 'declare') stack.pop()
  const frame = stack.pop()
  if (frame && frame.kind === 'unit' && typeof frame.symbolIndex === 'number') {
    symbols[frame.symbolIndex].endLine = i + 1
  }
  return recordDepth
}

/**
 * 登记 `package` 单元（包体与重命名不登记；包规格作为 class 符号入栈）。
 * @param {string} line - 当前行（已 trim）。
 * @param {Array<string>} masked - 屏蔽视图。
 * @param {number} i - 当前行下标。
 * @param {Array<object>} stack - 单元栈（写入侧）。
 * @param {Array<object>} symbols - 符号数组（写入侧）。
 * @returns {boolean} 命中 package 声明返回 true。
 */
function adaPushPackage(line, masked, i, stack, symbols) {
  const pkg = /^package\s+(body\s+)?([A-Za-z][\w.]*)\b/i.exec(line)
  if (!pkg) return false
  const headerEnd = adaHeaderEnd(masked, i)
  const header = masked.slice(i, headerEnd + 1).join(' ')
  const isBody = Boolean(pkg[1]) || /\bis\b/i.test(header)
  if (!isBody || /\brenames\b/i.test(header)) return true
  const parent = adaEnclosingUnit(stack)
  symbols.push({
    name: pkg[2],
    kind: 'class',
    line: i + 1,
    endLine: headerEnd + 1,
    exported: adaExported(stack),
    ...(parent ? { parent } : {}),
  })
  stack.push({ kind: 'unit', unitType: 'package', name: pkg[2], symbolIndex: symbols.length - 1 })
  return true
}

/**
 * 登记子程序（procedure/function）：表达式函数 `is (…)`、独立体
 * `is separate` 与 `renames` 无 end 不入栈；单行 body 声明与 end 同行。
 * @param {string} line - 当前行（已 trim）。
 * @param {Array<string>} masked - 屏蔽视图。
 * @param {number} i - 当前行下标。
 * @param {Array<object>} stack - 单元栈（写入侧）。
 * @param {Array<object>} symbols - 符号数组（写入侧）。
 * @returns {boolean} 命中子程序声明返回 true。
 */
function adaPushSubprogram(line, masked, i, stack, symbols) {
  const sub = /^(?:overriding\s+|not\s+overriding\s+)?(procedure|function)\s+([A-Za-z]\w*)\b/i.exec(line)
  if (!sub) return false
  const headerEnd = adaHeaderEnd(masked, i)
  const headLine = masked[headerEnd]
  const header = masked.slice(i, headerEnd + 1).join(' ')
  const parent = adaEnclosingUnit(stack)
  const exported = adaExported(stack)
  // 表达式函数 `is (…)`、独立体 `is separate` 与 `renames` 没有 end
  const bodyLike = /\bis\b/i.test(headLine)
    && !/\bis\s*(\(|separate\b)/i.test(headLine)
    && !/\brenames\b/i.test(header)
  if (bodyLike && /\bend\b/i.test(headLine)) {
    // 单行 body：声明与 end 同一行，无需入栈
    symbols.push({
      name: sub[2], kind: 'function', line: i + 1, endLine: headerEnd + 1,
      exported, ...(parent ? { parent } : {}),
    })
    return true
  }
  symbols.push({
    name: sub[2],
    kind: 'function',
    line: i + 1,
    endLine: headerEnd + 1,
    exported,
    ...(parent ? { parent } : {}),
  })
  if (bodyLike) {
    stack.push({ kind: 'unit', unitType: 'subprogram', name: sub[2], symbolIndex: symbols.length - 1 })
  }
  return true
}

/**
 * 登记 type/subtype（record 类型按 adaRecordEnd 延伸到 `end record`）。
 * @param {string} line - 当前行（已 trim）。
 * @param {Array<string>} masked - 屏蔽视图。
 * @param {number} i - 当前行下标。
 * @param {Array<object>} stack - 单元栈。
 * @param {Array<object>} symbols - 符号数组（写入侧）。
 * @returns {boolean} 命中类型声明返回 true。
 */
function adaPushType(line, masked, i, stack, symbols) {
  const typeMatch = /^(?:task|protected)\s+type\s+([A-Za-z]\w*)\b/i.exec(line)
    ?? /^type\s+([A-Za-z]\w*)\b/i.exec(line)
    ?? /^subtype\s+([A-Za-z]\w*)\b/i.exec(line)
  if (!typeMatch) return false
  const headerEnd = adaHeaderEnd(masked, i)
  const header = masked.slice(i, headerEnd + 1).join(' ')
  const isRecord = /\brecord\b/i.test(header) && !/\bnull\s+record\b/i.test(header)
  const endIdx = isRecord ? adaRecordEnd(masked, headerEnd) : headerEnd
  symbols.push({
    name: typeMatch[1],
    kind: 'type',
    line: i + 1,
    endLine: endIdx + 1,
    exported: adaExported(stack),
  })
  return true
}

/**
 * 登记包级对象声明（常量/变量）；子程序体与 declare 块内的局部对象、
 * record 组件与 Ada 关键字不登记。
 * @param {string} line - 当前行（已 trim）。
 * @param {number} i - 当前行下标。
 * @param {Array<object>} stack - 单元栈。
 * @param {Array<object>} symbols - 符号数组（写入侧）。
 * @param {number} recordDepth - record 嵌套深度（>0 时禁用对象检测）。
 * @returns {void}
 */
function adaPushObject(line, i, stack, symbols, recordDepth) {
  const innermost = stack[stack.length - 1]
  const packageLevel = !innermost
    || (innermost.kind === 'unit' && innermost.unitType === 'package')
  if (!packageLevel || recordDepth !== 0) return
  const object = /^([A-Za-z]\w*)\s*:\s*(?:aliased\s+)?(?:constant\s+)?[A-Za-z]/.exec(line)
  if (!object || ADA_KEYWORDS.has(object[1].toLowerCase())) return
  symbols.push({
    name: object[1],
    kind: 'variable',
    line: i + 1,
    endLine: i + 1,
    exported: adaExported(stack),
  })
}

/**
 * Ada 声明行分派：按序尝试包 → 子程序 →（generic 挂起时跳过类型/对象
 * 声明）→ 类型 → 包级对象。返回最新的 genericPending 状态（包/子程序
 * 登记后清零——generic 参数在此落地）。
 * @param {string} line - 当前行（已去注释与字符串内容的掩码行）。
 * @param {string[]} masked - 掩码行数组。
 * @param {number} i - 当前行索引（0-based）。
 * @param {Array} stack - 单元栈帧。
 * @param {SymbolInfo[]} symbols - 符号输出数组。
 * @param {boolean} genericPending - generic 参数挂起中。
 * @param {number} recordDepth - record 组件嵌套深度。
 * @returns {boolean} 最新的 genericPending 状态。
 */
function adaPushDeclaration(line, masked, i, stack, symbols, genericPending, recordDepth) {
  if (adaPushPackage(line, masked, i, stack, symbols)) return false
  if (adaPushSubprogram(line, masked, i, stack, symbols)) return false
  if (genericPending) return genericPending
  if (adaPushType(line, masked, i, stack, symbols)) return genericPending
  // 包级对象声明（常量/变量）；子程序体与 declare 块内的局部对象不登记
  adaPushObject(line, i, stack, symbols, recordDepth)
  return genericPending
}

/**
 * 未闭合单元（截断/异常语法）保守延伸到文件尾。
 * @param {Array} stack - 残留的单元栈帧。
 * @param {SymbolInfo[]} symbols - 符号输出数组。
 * @param {number} lineCount - 源码总行数。
 */
function adaCloseUnclosed(stack, symbols, lineCount) {
  for (const frame of stack) {
    if (frame.kind === 'unit' && typeof frame.symbolIndex === 'number') {
      symbols[frame.symbolIndex].endLine = lineCount
    }
  }
}

function extractAda(lines) {
  const { masked } = adaScan(lines)
  const symbols = []
  /** @type {Array<{kind:'unit'|'declare', unitType?:'package'|'subprogram', name?:string, symbolIndex?:number, private?:boolean}>} */
  const stack = []
  let genericPending = false
  // record 组件不是包级对象；`type T is record … end record;` 期间禁用对象检测
  let recordDepth = 0
  for (let i = 0; i < masked.length; i++) {
    const line = masked[i].trim()
    if (!line) continue
    if (/^declare\b/i.test(line)) {
      stack.push({ kind: 'declare' })
      continue
    }
    if (/^private$/i.test(line)) {
      // 包私有部分：其后的声明仍可见于本单元，但不是公开接口
      adaMarkPrivate(stack)
      continue
    }
    if (/^end\b/i.test(line)) {
      recordDepth = adaCloseUnit(line, i, stack, symbols, recordDepth)
      continue
    }
    if (/^generic\b/i.test(line)) {
      genericPending = true
      continue
    }
    if (/\brecord\b/i.test(line) && !/\bnull\s+record\b/i.test(line)) recordDepth++
    genericPending = adaPushDeclaration(line, masked, i, stack, symbols, genericPending, recordDepth)
  }
  // 未闭合单元（截断/异常语法）保守延伸到文件尾
  adaCloseUnclosed(stack, symbols, lines.length)
  return symbols
}

/**
 * Verilog/SystemVerilog 的注释/字符串屏蔽（双视图）。
 *
 * `//` 行注释与 `/* … *\/` 块注释在两个视图里都置空；字符串只在 `masked`
 * 视图中置空（保留引号位置），`code` 视图保留字符串内容，供 `` `include ``
 * 提取路径使用。Verilog 的字符串不支持跨行（未闭合的引号按行尾结束），
 * 因此不需要跨行状态。
 * @param {string[]} lines - 代码行。
 * @returns {{code:string[], masked:string[]}} 去注释原行与等长掩码行。
 */
export function verilogScan(lines) {
  const code = []
  const masked = []
  let inBlock = false
  for (const raw of lines) {
    let visible = ''
    let blank = ''
    let inString = false
    let escaped = false
    let i = 0
    while (i < raw.length) {
      const ch = raw[i]
      const next = raw[i + 1]
      if (inBlock) {
        if (ch === '*' && next === '/') {
          visible += '  '
          blank += '  '
          inBlock = false
          i += 2
        } else {
          visible += ' '
          blank += ' '
          i++
        }
        continue
      }
      if (inString) {
        if (escaped) {
          visible += ch
          blank += ' '
          escaped = false
        } else if (ch === '\\') {
          visible += ' '
          blank += ' '
          escaped = true
        } else if (ch === '"') {
          visible += '"'
          blank += '"'
          inString = false
        } else {
          visible += ch
          blank += ' '
        }
        i++
        continue
      }
      if (ch === '/' && next === '/') {
        const padding = raw.length - i
        visible += ' '.repeat(padding)
        blank += ' '.repeat(padding)
        break
      }
      if (ch === '/' && next === '*') {
        visible += '  '
        blank += '  '
        inBlock = true
        i += 2
        continue
      }
      if (ch === '"') {
        inString = true
        visible += '"'
        blank += '"'
        i++
        continue
      }
      visible += ch
      blank += ch
      i++
    }
    code.push(visible)
    masked.push(blank)
  }
  return { code, masked }
}

/** Verilog/SystemVerilog 关键字（禁止被误识别为声明名）。 */
const VERILOG_KEYWORDS = new Set([
  'module', 'endmodule', 'macromodule', 'interface', 'endinterface',
  'package', 'endpackage', 'class', 'endclass', 'program', 'endprogram',
  'function', 'endfunction', 'task', 'endtask', 'typedef', 'parameter',
  'localparam', 'import', 'export', 'input', 'output', 'inout', 'ref',
  'logic', 'bit', 'byte', 'int', 'integer', 'shortint', 'longint', 'real',
  'realtime', 'time', 'string', 'void', 'automatic', 'static', 'virtual',
  'pure', 'extern', 'local', 'protected', 'begin', 'end', 'generate',
  'endgenerate', 'genvar', 'if', 'else', 'for', 'foreach', 'while', 'case',
  'endcase', 'return', 'assign', 'always', 'always_comb', 'always_ff',
  'always_latch', 'initial', 'final',
])

/** 函数/任务声明前的修饰符（可叠加，顺序不限）。 */
const VERILOG_SUB_QUALIFIERS = /^(?:(?:static|automatic|virtual|extern|pure|local|protected)\s+)*/

/** 可承载符号的容器块类型（函数/任务不算容器）。 */
const VERILOG_CONTAINERS = new Set(['module', 'interface', 'package', 'class', 'program'])

/**
 * 定位 Verilog 声明头的结束行：`;` 且圆/方/花括号均已配平。
 * 参数列表、typedef 的 enum/struct 体都可跨行，成员体内的 `;` 不计终结。
 * @param {string[]} masked - 掩码行。
 * @param {number} startIdx - 声明起始行索引（0-based）。
 * @param {number} [maxScan] - 最大扫描行数（默认 60）。
 * @returns {number} 终结行索引；未找到时退回起始行。
 */
function verilogTerminator(masked, startIdx, maxScan = 60) {
  let paren = 0
  let brace = 0
  let bracket = 0
  const limit = Math.min(masked.length, startIdx + maxScan)
  for (let i = startIdx; i < limit; i++) {
    for (const ch of masked[i]) {
      if (ch === '(') paren++
      else if (ch === ')') paren = Math.max(0, paren - 1)
      else if (ch === '{') brace++
      else if (ch === '}') brace = Math.max(0, brace - 1)
      else if (ch === '[') bracket++
      else if (ch === ']') bracket = Math.max(0, bracket - 1)
      else if (ch === ';' && paren === 0 && brace === 0 && bracket === 0) return i
    }
  }
  return startIdx
}

/**
 * 拼接声明头并压缩空白（跨行声明的名称/类型解析基准）。
 * @param {string[]} masked - 掩码行。
 * @param {number} startIdx - 起始行索引。
 * @param {number} endIdx - 终结行索引。
 * @returns {string} 单行声明头。
 */
function verilogHeader(masked, startIdx, endIdx) {
  return masked.slice(startIdx, endIdx + 1).join(' ').replace(/\s+/g, ' ').trim()
}

/** 各类块对应的结束关键字（单行块识别用）。 */
const VERILOG_END_WORDS = {
  module: 'endmodule',
  interface: 'endinterface',
  package: 'endpackage',
  class: 'endclass',
  program: 'endprogram',
  function: 'endfunction',
  task: 'endtask',
}

/**
 * 判断声明头结束行的 `;` 之后是否已在同一行收尾（`module m; endmodule`、
 * `function int f; return 1; endfunction` 这类单行块）。
 * @param {string[]} masked - 掩码行。
 * @param {number} endIdx - 声明头终结行索引。
 * @param {string} type - 块类型。
 * @returns {boolean} 同一行是否出现对应 `end*` 关键字。
 */
function verilogClosesInline(masked, endIdx, type) {
  const line = masked[endIdx] ?? ''
  const semicolon = line.indexOf(';')
  if (semicolon < 0) return false
  const endWord = VERILOG_END_WORDS[type]
  if (!endWord) return false
  return new RegExp(`\\b${endWord}\\b`).test(line.slice(semicolon + 1))
}

/**
 * 从 `function`/`task` 关键字之后的文本解析名称与限定作用域。
 *
 * 支持返回类型（`function automatic int unsigned f(...)`）、无参数形式
 * （`function int f;`）与类外定义（`function void C::f(...)` → name `f`,
 * scope `C`）；构造器 `function new(...)` 保持原名。
 * @param {string} text - 关键字之后的声明头文本（可含结尾 `;`）。
 * @returns {{name:string, scope:string}|null} 解析结果；无法识别时为 null。
 */
function verilogSubName(text) {
  const rest = text.replace(/^\s*(?:(?:automatic|static)\s+)+/, '')
  const paren = rest.indexOf('(')
  const semicolon = rest.indexOf(';')
  let head = rest
  if (paren >= 0 && (semicolon < 0 || paren < semicolon)) head = rest.slice(0, paren)
  else if (semicolon >= 0) head = rest.slice(0, semicolon)
  const m = /([A-Za-z_]\w*(?:\s*::\s*[A-Za-z_]\w*)*)\s*$/.exec(head.trim())
  if (!m) return null
  const parts = m[1].split('::').map(part => part.trim())
  const name = parts[parts.length - 1]
  if (!name || VERILOG_KEYWORDS.has(name)) return null
  return { name, scope: parts.slice(0, -1).join('::') }
}

/**
 * 登记一个 Verilog 容器/子程序符号。
 * @param {Array} symbols - 符号累积数组（引用传递）。
 * @param {string} type - 块类型（module/interface/package/class/program/function/task）。
 * @param {string} name - 符号名。
 * @param {number} startLine - 起始行（1-based）。
 * @param {number} headerEnd - 声明头结束行（1-based）。
 * @param {string} [parent] - 所属容器名。
 * @param {string} [kind] - 符号种类（默认 class）。
 * @param {boolean} [exported] - 是否导出（默认 true）。
 * @returns {number} 符号在数组中的下标。
 */
function pushVerilogDecl(symbols, type, name, startLine, headerEnd, parent = '', kind = 'class', exported = true) {
  const symbol = { name, kind, line: startLine, endLine: headerEnd, exported }
  if (parent) symbol.parent = parent
  symbols.push(symbol)
  return symbols.length - 1
}

/**
 * 关闭栈顶尚未收尾的 function/task 原型（按声明头结束）。
 * @param {Array} stack - 块栈（引用传递）。
 * @param {Array} symbols - 符号数组（引用传递）。
 * @returns {void}
 */
function closeVerilogPendingSub(stack, symbols) {
  const top = stack[stack.length - 1]
  if (!top || (top.type !== 'function' && top.type !== 'task')) return
  symbols[top.symbolIndex].endLine = Math.max(symbols[top.symbolIndex].line, top.headerEnd)
  stack.pop()
}

/**
 * 最近容器块的帧（class/interface/module/package/program）。
 * @param {Array} stack - 块栈。
 * @returns {object|null} 帧或 null（栈无容器）。
 */
function enclosingVerilogContainer(stack) {
  for (let i = stack.length - 1; i >= 0; i--) {
    if (VERILOG_CONTAINERS.has(stack[i].type)) return stack[i]
  }
  return null
}

/**
 * 处理 `end(module|interface|package|class|function|task|program)` 收尾：
 * 自栈顶向下找第一个类型匹配的未闭合帧收尾。
 * @param {string} line - 当前行（已 trim）。
 * @param {Array} stack - 块栈（引用传递）。
 * @param {Array} symbols - 符号数组（引用传递）。
 * @param {number} startIdx - 当前行下标（0-based）。
 * @returns {number|null} 命中返回当前行下标（不推进解析），否则 null。
 */
function verilogEndBlock(line, stack, symbols, startIdx) {
  const endMatch = /^end(module|interface|package|class|function|task|program)\b/.exec(line)
  if (!endMatch) return null
  const want = endMatch[1]
  const sub = want === 'function' || want === 'task'
  for (let j = stack.length - 1; j >= 0; j--) {
    const frame = stack[j]
    const matched = sub ? frame.type === 'function' || frame.type === 'task' : frame.type === want
    if (!matched) continue
    symbols[frame.symbolIndex].endLine = Math.max(symbols[frame.symbolIndex].line, startIdx + 1)
    stack.length = j
    break
  }
  return startIdx
}

/**
 * 处理容器声明（module/macromodule/class/interface/package/program）：
 * 登记符号并按声明头终止行跳过头部。interface class 归 class 分支
 * （interfaceMatch 的 negative lookahead 排除）。
 * @param {string} line - 当前行（已 trim）。
 * @param {Array<string>} masked - 屏蔽视图行数组。
 * @param {number} startIdx - 当前行下标（0-based）。
 * @param {Array} stack - 块栈（引用传递）。
 * @param {Array} symbols - 符号数组（引用传递）。
 * @returns {number|null} 命中返回声明头终止行下标（调用方跳过），否则 null。
 */
function verilogContainerDecl(line, masked, startIdx, stack, symbols) {
  const moduleMatch = /^(?:macromodule|module)\s+(?:automatic\s+|static\s+)?([A-Za-z_]\w*)\b/.exec(line)
  const classMatch = /^(?:(?:virtual|interface)\s+)?class\s+(?:automatic\s+|static\s+)?([A-Za-z_]\w*)\b/.exec(line)
  const interfaceMatch = /^interface\s+(?!class\b)(?:automatic\s+|static\s+)?([A-Za-z_]\w*)\b/.exec(line)
  const packageMatch = /^package\s+(?:automatic\s+|static\s+)?([A-Za-z_]\w*)\b/.exec(line)
  const programMatch = /^program\s+(?:automatic\s+|static\s+)?([A-Za-z_]\w*)\b/.exec(line)
  const container = moduleMatch ?? classMatch ?? interfaceMatch ?? packageMatch ?? programMatch
  if (!container) return null
  closeVerilogPendingSub(stack, symbols)
  const type = moduleMatch ? 'module'
    : classMatch ? 'class'
      : interfaceMatch ? 'interface'
        : packageMatch ? 'package' : 'program'
  const endIdx = verilogTerminator(masked, startIdx)
  const headerEnd = endIdx + 1
  const parentFrame = enclosingVerilogContainer(stack)
  const outerParent = parentFrame ? parentFrame.name : ''
  const index = pushVerilogDecl(
    symbols,
    type,
    container[1],
    startIdx + 1,
    headerEnd,
    outerParent,
    type === 'interface' ? 'interface' : 'class',
  )
  if (!verilogClosesInline(masked, endIdx, type)) {
    stack.push({ type, name: container[1], symbolIndex: index, headerEnd })
  }
  return endIdx
}

/**
 * 处理 function/task 声明：qualifier 前缀（local/protected/extern/pure
 * virtual 等）剥离后解析子程序名与作用域；原型（extern、pure virtual）
 * 不入栈等实现。解析失败时按原行为不推进解析。
 * @param {string} line - 当前行（已 trim）。
 * @param {Array<string>} masked - 屏蔽视图行数组。
 * @param {number} startIdx - 当前行下标（0-based）。
 * @param {Array} stack - 块栈（引用传递）。
 * @param {Array} symbols - 符号数组（引用传递）。
 * @returns {number|null} 命中返回应跳至的行下标（解析失败返回 startIdx），否则 null。
 */
function verilogSubDecl(line, masked, startIdx, stack, symbols) {
  const qualifierPrefix = VERILOG_SUB_QUALIFIERS.exec(line)?.[0] ?? ''
  const subLine = line.slice(qualifierPrefix.length)
  const subMatch = /^(function|task)\b/.exec(subLine)
  if (!subMatch) return null
  closeVerilogPendingSub(stack, symbols)
  const keyword = subMatch[1]
  const endIdx = verilogTerminator(masked, startIdx)
  const header = verilogHeader(masked, startIdx, endIdx)
  const headerNoQual = header.replace(VERILOG_SUB_QUALIFIERS, '')
  const parsed = verilogSubName(headerNoQual.slice(keyword.length))
  if (!parsed) return startIdx
  const parentFrame = enclosingVerilogContainer(stack)
  const parent = parsed.scope || (parentFrame ? parentFrame.name : '')
  const isMethod = Boolean(parsed.scope)
    || parentFrame?.type === 'class' || parentFrame?.type === 'interface'
  const exported = !/\b(?:local|protected)\b/.test(qualifierPrefix)
  const prototype = /\bextern\b/.test(qualifierPrefix)
    || (/\bpure\b/.test(qualifierPrefix) && /\bvirtual\b/.test(qualifierPrefix))
  const index = pushVerilogDecl(
    symbols,
    keyword,
    parsed.name,
    startIdx + 1,
    endIdx + 1,
    parent,
    isMethod ? 'method' : 'function',
    exported,
  )
  if (!prototype && !verilogClosesInline(masked, endIdx, keyword)) {
    stack.push({ type: keyword, name: parsed.name, symbolIndex: index, headerEnd: endIdx + 1 })
  }
  return endIdx
}

/**
 * 处理 typedef 声明：头部去尾分号后取最后一个标识符为类型名
 * （关键字名不登记）。解析失败时按原行为不推进解析。
 * @param {string} line - 当前行（已 trim）。
 * @param {Array<string>} masked - 屏蔽视图行数组。
 * @param {number} startIdx - 当前行下标（0-based）。
 * @param {Array} stack - 块栈。
 * @param {Array} symbols - 符号数组（引用传递）。
 * @returns {number|null} 命中返回应跳至的行下标（名字非法返回 startIdx），否则 null。
 */
function verilogTypedefDecl(line, masked, startIdx, stack, symbols) {
  if (!/^typedef\b/.test(line)) return null
  const endIdx = verilogTerminator(masked, startIdx)
  const header = verilogHeader(masked, startIdx, endIdx).replace(/;\s*$/, '')
  const nameMatch = /([A-Za-z_]\w*)\s*$/.exec(header)
  if (!nameMatch || VERILOG_KEYWORDS.has(nameMatch[1])) return startIdx
  const parentFrame = enclosingVerilogContainer(stack)
  pushVerilogDecl(symbols, 'typedef', nameMatch[1], startIdx + 1, endIdx + 1, parentFrame ? parentFrame.name : '', 'type')
  return endIdx
}

/**
 * 处理 localparam/parameter 声明：参数列表中每个 `NAME =` 登记一条
 * （parameter 导出、localparam 私有；type 参数首个记 type 种类）。
 * @param {string} line - 当前行（已 trim）。
 * @param {Array<string>} masked - 屏蔽视图行数组。
 * @param {number} startIdx - 当前行下标（0-based）。
 * @param {Array} stack - 块栈。
 * @param {Array} symbols - 符号数组（引用传递）。
 * @returns {number|null} 命中返回声明头终止行下标，否则 null。
 */
function verilogParamDecl(line, masked, startIdx, stack, symbols) {
  const paramMatch = /^(localparam|parameter)\b/.exec(line)
  if (!paramMatch) return null
  const endIdx = verilogTerminator(masked, startIdx)
  const rest = verilogHeader(masked, startIdx, endIdx).replace(/^(?:localparam|parameter)\b/, '')
  const isTypeParam = /^\s*type\b/.test(rest)
  const parentFrame = enclosingVerilogContainer(stack)
  const parent = parentFrame ? parentFrame.name : ''
  const exported = paramMatch[1] === 'parameter'
  const names = /([A-Za-z_]\w*)\s*=(?!=)/g
  let first = true
  let match
  while ((match = names.exec(rest)) !== null) {
    if (VERILOG_KEYWORDS.has(match[1])) continue
    pushVerilogDecl(symbols, 'parameter', match[1], startIdx + 1, endIdx + 1, parent, isTypeParam && first ? 'type' : 'variable', exported)
    first = false
  }
  return endIdx
}

/**
 * Verilog/SystemVerilog 符号提取：容器（module/interface/package/class/
 * program）+ 子程序（function/task）+ typedef + 参数 + `define。
 * 声明头内部（`#(...)`、端口列表、`function ...;` 首行）不参与后续解析。
 * v0.355 按关键字分支重组：六个分支各自拆为模块作用域 handler
 * （verilogEndBlock/verilogContainerDecl/verilogSubDecl/
 * verilogTypedefDecl/verilogParamDecl），本函数保留遍历、宏续行
 * 与未闭合兜底语义（行为逐字保持）。
 * @param {string[]} lines - 源码行。
 * @returns {Array<{name:string,kind:string,line:number,endLine:number,exported:boolean}>} 符号。
 */
function extractVerilog(lines) {
  const { masked } = verilogScan(lines)
  const symbols = []
  /** @type {Array<{type:string, name:string, symbolIndex:number, headerEnd:number}>} */
  const stack = []
  // `define 的续行（反斜杠结尾）不参与解析，避免宏体里的关键字产生假符号
  let macroContinuation = false

  for (let i = 0; i < masked.length; i++) {
    const rawLine = masked[i]
    const line = rawLine.trim()
    if (line === '') continue
    if (macroContinuation) {
      macroContinuation = rawLine.trimEnd().endsWith('\\')
      continue
    }

    // 各 handler 返回 null（未命中，试下一分支）或应跳至的行下标
    // （== startIdx 表示已处理但不推进——对应原 continue 分支）
    let adv = verilogEndBlock(line, stack, symbols, i)
    if (adv !== null) { i = adv; continue }
    adv = verilogContainerDecl(line, masked, i, stack, symbols)
    if (adv !== null) { i = adv; continue }
    adv = verilogSubDecl(line, masked, i, stack, symbols)
    if (adv !== null) { i = adv; continue }
    adv = verilogTypedefDecl(line, masked, i, stack, symbols)
    if (adv !== null) { i = adv; continue }
    adv = verilogParamDecl(line, masked, i, stack, symbols)
    if (adv !== null) { i = adv; continue }
    const defineMatch = /^`define\s+([A-Za-z_]\w*)/.exec(line)
    if (defineMatch) {
      pushVerilogDecl(symbols, 'define', defineMatch[1], i + 1, i + 1, '', 'variable')
      macroContinuation = rawLine.trimEnd().endsWith('\\')
      continue
    }
  }

  // 未闭合容器/子程序（截断/异常语法）保守延伸到文件尾
  for (const frame of stack) {
    const symbol = symbols[frame.symbolIndex]
    symbol.endLine = Math.max(symbol.endLine, lines.length)
  }
  return symbols
}

/**
 * Objective-C 的注释/字符串屏蔽（双视图）。
 *
 * `//` 行注释与 `/* … *\/` 块注释在两个视图里都置空；`"` 字符串与 `'`
 * 字符字面量只在 `masked` 视图中置空（保留引号位置），`code` 视图保留
 * 字符串内容，供 `#import "…"` 提取路径使用。Objective-C 字符串不跨行，
 * 因此按行重置引号状态。
 * @param {string[]} lines - 代码行。
 * @returns {{code:string[], masked:string[]}} 去注释原行与等长掩码行。
 */
export function objcScan(lines) {
  const code = []
  const masked = []
  let inBlock = false
  for (const raw of lines) {
    let visible = ''
    let blank = ''
    let quote = ''
    let escaped = false
    let i = 0
    while (i < raw.length) {
      const ch = raw[i]
      const next = raw[i + 1]
      if (inBlock) {
        if (ch === '*' && next === '/') {
          visible += '  '
          blank += '  '
          inBlock = false
          i += 2
        } else {
          visible += ' '
          blank += ' '
          i++
        }
        continue
      }
      if (quote) {
        if (escaped) {
          visible += ch
          blank += ' '
          escaped = false
        } else if (ch === '\\') {
          visible += ' '
          blank += ' '
          escaped = true
        } else if (ch === quote) {
          visible += quote
          blank += quote
          quote = ''
        } else {
          visible += ch
          blank += ' '
        }
        i++
        continue
      }
      if (ch === '/' && next === '/') {
        const padding = raw.length - i
        visible += ' '.repeat(padding)
        blank += ' '.repeat(padding)
        break
      }
      if (ch === '/' && next === '*') {
        visible += '  '
        blank += '  '
        inBlock = true
        i += 2
        continue
      }
      if (ch === '"' || ch === "'") {
        quote = ch
        visible += ch
        blank += ch
        i++
        continue
      }
      visible += ch
      blank += ch
      i++
    }
    code.push(visible)
    masked.push(blank)
  }
  return { code, masked }
}

/** Objective-C 类型/关键字（禁止被误识别为属性名）。 */
const OBJC_KEYWORDS = new Set([
  'id', 'void', 'int', 'char', 'short', 'long', 'float', 'double', 'signed',
  'unsigned', 'BOOL', 'instancetype', 'self', 'super', 'nil', 'Nil', 'YES',
  'NO', 'const', 'static', 'extern', 'inline', 'struct', 'enum', 'union',
  'typedef', 'return', 'if', 'else', 'for', 'while', 'do', 'switch', 'case',
  'default', 'break', 'continue', 'goto', 'sizeof', 'class', 'protocol',
])

/**
 * 定位 Objective-C 声明（`@property`）的 `;` 终结行：圆/方括号配平，
 * 属性参数与泛型列表里的分号不计。
 * @param {string[]} masked - 掩码行。
 * @param {number} startIdx - 起始行索引。
 * @param {number} [maxScan] - 最大扫描行数（默认 20）。
 * @returns {number} 终结行索引；未找到时退回起始行。
 */
function objcDeclarationEnd(masked, startIdx, maxScan = 20) {
  let paren = 0
  let bracket = 0
  const limit = Math.min(masked.length, startIdx + maxScan)
  for (let i = startIdx; i < limit; i++) {
    for (const ch of masked[i]) {
      if (ch === '(') paren++
      else if (ch === ')') paren = Math.max(0, paren - 1)
      else if (ch === '[') bracket++
      else if (ch === ']') bracket = Math.max(0, bracket - 1)
      else if (ch === ';' && paren === 0 && bracket === 0) return i
    }
  }
  return startIdx
}

/**
 * 定位方法实现的结束行：首个 `;` 视为原型，首个 `{` 视为方法体并配平
 * 花括号。参数里的 block 类型不含花括号，因此首个 `{` 一定是方法体。
 * @param {string[]} masked - 掩码行。
 * @param {number} startIdx - 方法起始行索引。
 * @returns {{endLine:number, body:boolean}} 结束行（1-based）与是否有方法体。
 */
function objcMethodRange(masked, startIdx) {
  const limit = Math.min(masked.length, startIdx + 200)
  for (let i = startIdx; i < limit; i++) {
    const line = masked[i]
    for (let c = 0; c < line.length; c++) {
      if (line[c] === ';') return { endLine: i + 1, body: false }
      if (line[c] !== '{') continue
      let depth = 0
      for (let j = i; j < masked.length; j++) {
        const start = j === i ? c : 0
        for (let k = start; k < masked[j].length; k++) {
          if (masked[j][k] === '{') depth++
          else if (masked[j][k] === '}') depth--
        }
        if (depth <= 0) return { endLine: j + 1, body: true }
      }
      return { endLine: i + 1, body: true }
    }
  }
  return { endLine: startIdx + 1, body: false }
}

/**
 * 解析 Objective-C 方法选择器：`insert:at:` / `shared`。
 * @param {string} text - 返回类型 `)` 之后的声明文本。
 * @returns {string} 选择器；无法识别时为空串。
 */
function objcSelector(text) {
  const parts = []
  const keyword = /([A-Za-z_]\w*)\s*:/g
  let match
  while ((match = keyword.exec(text)) !== null) parts.push(match[1])
  if (parts.length > 0) return `${parts.join(':')}:`
  const bare = /^\s*([A-Za-z_]\w*)/.exec(text)
  if (!bare || OBJC_KEYWORDS.has(bare[1])) return ''
  return bare[1]
}

/**
 * 从 `@property` 声明中取属性名：优先 block 形式 `(^name)`，否则去掉
 * 结尾的 `(…)`/`[…]` 后取最后一个标识符。
 * @param {string} header - 压缩空白后的声明头（含结尾 `;`）。
 * @returns {string} 属性名；无法识别时为空串。
 */
function objcPropertyName(header) {
  const text = header.replace(/;\s*$/, '').trim()
  const block = /\(\s*\^\s*([A-Za-z_]\w*)\s*\)/.exec(text)
  if (block) return block[1]
  const cleaned = text
    .replace(/(?:\([^()]*\)\s*)+$/, '')
    .replace(/(?:\[[^\]]*\]\s*)+$/, '')
  const name = /([A-Za-z_]\w*)\s*$/.exec(cleaned)
  if (!name || OBJC_KEYWORDS.has(name[1])) return ''
  return name[1]
}

/**
 * 登记 Objective-C 容器（@interface/@implementation/@protocol）并推入
 * 范围栈：容器本身恒为导出（类扩展只是补充声明，类本身仍公开），
 * 类扩展（`()`)的成员段标记私有。
 * @param {SymbolInfo[]} symbols - 符号输出数组。
 * @param {Array} stack - 容器范围栈。
 * @param {string} name - 容器名。
 * @param {string} kind - 符号种类（class/interface）。
 * @param {boolean} isPrivate - 是否类扩展（成员非导出）。
 * @param {number} i - 声明行索引（0-based）。
 */
function objcPushContainer(symbols, stack, name, kind, isPrivate, i) {
  symbols.push({ name, kind, line: i + 1, endLine: i + 1, exported: true })
  stack.push({ name, symbolIndex: symbols.length - 1, private: isPrivate })
}

/**
 * 处理 Objective-C 方法行：归一化选择器、跨行配平范围并登记。
 * @param {SymbolInfo[]} symbols - 符号输出数组。
 * @param {string[]} masked - 掩码行数组。
 * @param {number} i - 方法行索引（0-based）。
 * @param {boolean} privateMember - 处于类扩展等私有成员段。
 * @param {{name:string}} frame - 当前容器范围帧。
 * @returns {{handled:boolean, endLine?:number}} handled=false 表示不是
 *   方法行（调用方继续属性检查）；handled=true 时 endLine 为方法结束行
 *   （无论是否登记成功，方法行都不再走属性检查——与原实现一致）。
 */
function objcPushMethod(symbols, masked, i, privateMember, frame) {
  const method = /^[-+]\s*\([^)]*\)\s*(.*)$/.exec(masked[i].trim())
  if (!method) return { handled: false }
  const selector = objcSelector(method[1])
  if (!selector) return { handled: true }
  const range = objcMethodRange(masked, i)
  symbols.push({
    name: selector,
    kind: 'method',
    line: i + 1,
    endLine: range.endLine,
    exported: !privateMember,
    parent: frame.name,
  })
  return { handled: true, endLine: range.endLine }
}

/**
 * 处理 Objective-C @property 行：跨行拼接声明头并提取属性名登记。
 * @param {SymbolInfo[]} symbols - 符号输出数组。
 * @param {string[]} masked - 掩码行数组。
 * @param {number} i - 属性行索引（0-based）。
 * @param {boolean} privateMember - 处于类扩展等私有成员段。
 * @param {{name:string}} frame - 当前容器范围帧。
 * @returns {number} 属性声明结束行索引；非 @property 行返回 -1（调用方
 *   继续后续分支）。
 */
function objcPushProperty(symbols, masked, i, privateMember, frame) {
  if (!/^@property\b/.test(masked[i].trim())) return -1
  const endIdx = objcDeclarationEnd(masked, i)
  const header = masked.slice(i, endIdx + 1).join(' ').replace(/\s+/g, ' ').trim()
  const name = objcPropertyName(header)
  if (name) {
    symbols.push({
      name,
      kind: 'variable',
      line: i + 1,
      endLine: endIdx + 1,
      exported: !privateMember,
      parent: frame.name,
    })
  }
  return endIdx
}

/**
 * Objective-C 容器声明分派：@interface（类扩展 `()` 判定私有成员段）、
 * @implementation、@protocol（同行 `;` 结尾的是前向声明，不建范围）。
 * @param {SymbolInfo[]} symbols - 符号输出数组。
 * @param {Array} stack - 容器范围栈。
 * @param {string} line - 当前行（掩码行）。
 * @param {number} i - 声明行索引（0-based）。
 * @returns {boolean} 命中任一容器声明返回 true。
 */
function objcPushContainerLine(symbols, stack, line, i) {
  const iface = /^@interface\s+([A-Za-z_]\w*)\s*(\([^)]*\))?/.exec(line)
  if (iface) {
    const isExtension = typeof iface[2] === 'string' && /^\(\s*\)$/.test(iface[2])
    objcPushContainer(symbols, stack, iface[1], 'class', isExtension, i)
    return true
  }
  const impl = /^@implementation\s+([A-Za-z_]\w*)/.exec(line)
  if (impl) {
    objcPushContainer(symbols, stack, impl[1], 'class', false, i)
    return true
  }
  const proto = /^@protocol\s+([A-Za-z_]\w*)/.exec(line)
  if (proto && !/;\s*$/.test(line)) {
    objcPushContainer(symbols, stack, proto[1], 'interface', false, i)
    return true
  }
  return false
}

function extractObjcDecls(lines) {
  const { masked } = objcScan(lines)
  const symbols = []
  /** @type {Array<{name:string, symbolIndex:number, private:boolean}>} */
  const stack = []
  for (let i = 0; i < masked.length; i++) {
    const line = masked[i].trim()
    if (line === '') continue

    if (/^@end\b/.test(line)) {
      const frame = stack.pop()
      if (frame) symbols[frame.symbolIndex].endLine = Math.max(symbols[frame.symbolIndex].line, i + 1)
      continue
    }

    if (objcPushContainerLine(symbols, stack, line, i)) continue

    const frame = stack[stack.length - 1]
    if (!frame) continue
    const privateMember = stack.some(entry => entry.private)

    const method = objcPushMethod(symbols, masked, i, privateMember, frame)
    if (method.handled) {
      if (typeof method.endLine === 'number') i = method.endLine - 1
      continue
    }

    const propEnd = objcPushProperty(symbols, masked, i, privateMember, frame)
    if (propEnd >= 0) i = propEnd
  }
  // 未闭合容器（截断/异常语法）保守延伸到文件尾
  for (const frame of stack) {
    symbols[frame.symbolIndex].endLine = Math.max(symbols[frame.symbolIndex].endLine, lines.length)
  }
  return symbols
}

/**
 * 提取 Objective-C 符号：C/C++ 声明（结构体/枚举/函数/方法）与
 * Objective-C 声明合并，按行序去重。`.h`/`.m`/`.mm` 共用同一入口，
 * 因此按内容识别为 Objective-C 的头文件不会丢失原有 C 符号。
 * @param {string[]} lines - 代码行。
 * @returns {SymbolInfo[]} 符号列表（按行序）。
 */
function extractObjc(lines) {
  const merged = [...extractCpp(lines), ...extractObjcDecls(lines)]
  merged.sort((a, b) => (a.line - b.line) || a.name.localeCompare(b.name))
  const seen = new Set()
  return merged.filter((symbol) => {
    const key = `${symbol.name}\u0000${symbol.line}\u0000${symbol.kind}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** MATLAB 以 `end` 收尾的块关键字（`else`/`elseif`/`catch` 不单独开块）。 */
const MATLAB_BLOCK_KEYWORDS = /^(?:classdef|properties|methods|events|enumeration|function|if|for|parfor|while|switch|try|spmd|arguments)\b/

/**
 * MATLAB 单引号转置运算符判定：单引号既可能是字符串起始也可能是转置
 * 运算符，按前一非空白字符判定——标识符、数字、`)`/`]`/`}`/`.` 之后
 * 视为转置（`a'`、`x(1)'`），其余视为字符串起始。
 * @param {string} raw - 当前行。
 * @param {number} i - 单引号位置。
 * @returns {boolean} 视为转置运算符返回 true。
 */
function matlabIsTranspose(raw, i) {
  for (let j = i - 1; j >= 0; j--) {
    const c = raw[j]
    if (c !== ' ' && c !== '\t') return /[A-Za-z0-9_)\]}.]/.test(c)
  }
  return false
}

/**
 * MATLAB 字符串段掩码：双写引号（`''`/`""`）为转义引号成对跳过，
 * 未转义同引号闭合（闭合置 1 空格）。
 * @param {string} raw - 当前行。
 * @param {number} i - 开引号后一位置。
 * @param {string} quote - 引号字符（`'` 或 `"`）。
 * @returns {{nextI:number, masked:string, closed:boolean}} 段结果。
 */
function matlabMaskQuote(raw, i, quote) {
  let masked = ''
  while (i < raw.length) {
    const ch = raw[i]
    if (ch === quote) {
      if (raw[i + 1] === quote) { masked += '  '; i += 2; continue }
      return { nextI: i + 1, masked: masked + ' ', closed: true }
    }
    masked += ' '
    i++
  }
  return { nextI: i, masked, closed: false }
}

/**
 * MATLAB 代码模式段扫描：`%` 行注释截断、`'`/`"` 开字符串（单引号先
 * 判转置——转置字符保留进 masked、开引号置 1 空格）；返回段掩码与
 * 切换目标模式。
 * @param {string} raw - 当前行。
 * @param {number} i - 段起始下标。
 * @returns {{nextI:number, masked:string, mode:'code'|'comment'|'quote', quoteChar?:string}} 段结果。
 */
function matlabScanCodeMode(raw, i) {
  let masked = ''
  while (i < raw.length) {
    const ch = raw[i]
    if (ch === '%') return { nextI: raw.length, masked, mode: 'comment' }
    if (ch === "'" || ch === '"') {
      if (ch === "'" && matlabIsTranspose(raw, i)) { masked += ch; i++; continue }
      return { nextI: i + 1, masked: masked + ' ', mode: 'quote', quoteChar: ch }
    }
    masked += ch
    i++
  }
  return { nextI: i, masked, mode: 'code' }
}

export function matlabScan(lines) {
  const out = []
  let blockComment = false
  for (const raw of lines) {
    const trimmed = raw.trim()
    if (blockComment) {
      if (trimmed.startsWith('%}')) blockComment = false
      out.push(' '.repeat(raw.length))
      continue
    }
    if (trimmed.startsWith('%{')) {
      blockComment = true
      out.push(' '.repeat(raw.length))
      continue
    }
    let masked = ''
    /** @type {string|null} */
    let quote = null
    let i = 0
    while (i < raw.length) {
      if (quote) {
        const seg = matlabMaskQuote(raw, i, quote)
        masked += seg.masked
        quote = seg.closed ? null : quote
        i = seg.nextI
      } else {
        const seg = matlabScanCodeMode(raw, i)
        masked += seg.masked
        i = seg.nextI
        if (seg.mode === 'quote') quote = seg.quoteChar
      }
    }
    out.push(masked)
  }
  return out
}

/**
 * 计算一行 MATLAB 的块深度增量：行首块关键字 +1、行首 `end` -1，并处理
 * 同一行的紧凑写法（`if x, y; end`）。索引里的 `end`（如 `a(end)`）不计。
 * @param {string} line - 已掩码的行（去首尾空白）。
 * @returns {number} 深度增量。
 */
function matlabBlockDelta(line) {
  let delta = 0
  const opener = MATLAB_BLOCK_KEYWORDS.exec(line)
  if (opener) delta += 1
  if (/^end\b/.test(line)) delta -= 1
  if (/^end\b/.test(line)) return delta
  const rest = opener ? line.slice(opener[0].length) : line
  for (const _ of rest.matchAll(/(?:^|[;,])\s*end(?=\s*(?:[;,]|$))/g)) delta -= 1
  return delta
}

/**
 * 计算 MATLAB 单元的结束行：按块关键字配平，第一个把深度降到 -1 的 `end`
 * 收尾；文件末尾仍未闭合时取最后一个非空行。无 `end` 风格的函数在下一个
 * 同级 `function` 前收尾（缩进更深的是嵌套函数，交由块配平处理）。
 * @param {string[]} masked - 掩码行。
 * @param {number} startIdx - 单元起始行索引（0-based）。
 * @returns {number} 结束行（1-based）。
 */
function matlabUnitEnd(masked, startIdx) {
  const baseIndent = masked[startIdx].length - masked[startIdx].trimStart().length
  let depth = 0
  let last = startIdx
  for (let i = startIdx + 1; i < masked.length; i++) {
    const line = masked[i].trim()
    if (line === '') continue
    const indent = masked[i].length - masked[i].trimStart().length
    if (depth === 0 && /^function\b/.test(line) && indent <= baseIndent) return last + 1
    last = i
    depth += matlabBlockDelta(line)
    if (depth < 0) return i + 1
  }
  return last + 1
}

/**
 * 找到包住某行的最内层 classdef 范围。
 * @param {Array<{name:string, start:number, end:number}>} classes - classdef 范围栈。
 * @param {number} idx - 行索引（0-based）。
 * @returns {{name:string, start:number, end:number}|null} 命中或 null。
 */
function matlabClassAt(classes, idx) {
  for (let k = classes.length - 1; k >= 0; k--) {
    if (idx > classes[k].start && idx < classes[k].end) return classes[k]
  }
  return null
}

/**
 * 登记 classdef properties 块的成员（属性）：逐行扫描跳过空行、end
 * 与块关键字，取行首标识符为属性名；未闭合块不回退索引（防原地循环）。
 * @param {SymbolInfo[]} symbols - 符号输出数组。
 * @param {string[]} masked - 掩码行数组。
 * @param {number} i - properties 行索引（0-based）。
 * @param {number} endLine - 块结束行（1-based）。
 * @param {boolean} blockPrivate - 块是否 Access=private。
 * @param {{name:string}} classFrame - 所属 classdef 范围。
 * @returns {number} 主循环回退索引（i 与 endLine - 2 的较大者）。
 */
function matlabPushProperties(symbols, masked, i, endLine, blockPrivate, classFrame) {
  for (let j = i + 1; j < endLine - 1; j++) {
    const member = masked[j].trim()
    if (member === '' || /^end\b/.test(member)) continue
    if (MATLAB_BLOCK_KEYWORDS.test(member)) continue
    const name = /^([A-Za-z_]\w*)\s*(?:[=(]|[A-Za-z_]\w*\s|$)/.exec(member)
    if (!name) continue
    symbols.push({
      name: name[1],
      kind: 'variable',
      line: j + 1,
      endLine: j + 1,
      exported: !blockPrivate,
      parent: classFrame.name,
    })
  }
  // 未闭合、且没有成员行的属性块不能回退索引（否则原地循环）
  return Math.max(i, endLine - 2)
}

/**
 * 登记函数并推入函数范围栈：按是否位于 classdef（且不在嵌套函数内）
 * 判定 method/function；method 在 Access=private 的 methods 块内时
 * 非导出；嵌套函数只在文件/类内部可见。
 * @param {SymbolInfo[]} symbols - 符号输出数组。
 * @param {string} name - 函数名。
 * @param {number} i - 函数声明行索引（0-based）。
 * @param {number} endLine - 函数结束行（1-based）。
 * @param {{name:string, start:number, end:number}|null} classFrame - 包住本行的 classdef 范围。
 * @param {Array<{name:string, start:number, end:number}>} functions - 函数范围栈。
 * @param {Array<{start:number, end:number}>} privateMethods - 私有 methods 块范围。
 */
function matlabPushFunction(symbols, name, i, endLine, classFrame, functions, privateMethods) {
  /** @type {{name:string, start:number, end:number}|null} */
  let enclosing = null
  for (let k = functions.length - 1; k >= 0; k--) {
    if (i > functions[k].start && i < functions[k].end) { enclosing = functions[k]; break }
  }
  const isMethod = Boolean(classFrame) && !enclosing
  const privateMember = isMethod
    && privateMethods.some(range => i > range.start && i < range.end)
  /** @type {SymbolInfo} */
  const symbol = {
    name,
    kind: isMethod ? 'method' : 'function',
    line: i + 1,
    endLine,
    // 嵌套函数只在文件/类内部可见；顶层函数与类方法按可调用处理
    exported: isMethod ? !privateMember : !enclosing,
  }
  const parent = isMethod ? classFrame.name : enclosing?.name
  if (parent) symbol.parent = parent
  symbols.push(symbol)
  functions.push({ name, start: i, end: endLine - 1 })
}

function extractMatlab(lines) {
  const masked = matlabScan(lines)
  const symbols = []
  /** @type {Array<{name:string, start:number, end:number}>} classdef 范围（end 为闭合 end 的 0-based 索引） */
  const classes = []
  /** @type {Array<{name:string, start:number, end:number}>} 函数范围，用于嵌套归属 */
  const functions = []
  /** @type {Array<{start:number, end:number}>} 私有 methods 块范围（end 为闭合 end 的 0-based 索引） */
  const privateMethods = []

  for (let i = 0; i < masked.length; i++) {
    const line = masked[i].trim()
    if (line === '') continue

    const classMatch = /^classdef\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)/.exec(line)
    if (classMatch) {
      const endLine = matlabUnitEnd(masked, i)
      symbols.push({
        name: classMatch[1], kind: 'class', line: i + 1, endLine, exported: true,
      })
      classes.push({ name: classMatch[1], start: i, end: endLine - 1 })
      continue
    }

    const classFrame = matlabClassAt(classes, i)

    const methodsMatch = /^methods\b/.exec(line)
    if (methodsMatch && classFrame) {
      const endLine = matlabUnitEnd(masked, i)
      if (/Access\s*=\s*private/i.test(line)) {
        privateMethods.push({ start: i, end: endLine - 1 })
      }
      continue
    }

    const propsMatch = /^properties\b/.exec(line)
    if (propsMatch) {
      if (!classFrame) continue
      const endLine = matlabUnitEnd(masked, i)
      const blockPrivate = /Access\s*=\s*private/i.test(line)
      i = matlabPushProperties(symbols, masked, i, endLine, blockPrivate, classFrame)
      continue
    }

    const fn = /^function\s+(?:\[[^\]]*\]\s*=\s*|(?:[A-Za-z_]\w*)\s*=\s*)?([A-Za-z_]\w*)\s*(?:\(|$)/.exec(line)
    if (!fn) continue
    matlabPushFunction(symbols, fn[1], i, matlabUnitEnd(masked, i), classFrame, functions, privateMethods)
  }
  return symbols
}

/**
 * 屏蔽 GDScript 注释与字符串内容（保留行结构与引号位置）。
 *
 * `#` 行注释从注释符起截断；单/双引号与三引号字符串内容替换为空格，
 * 字符串内的 `func`/`var` 文本不会参与声明匹配。
 * @param {string[]} lines - 源码行。
 * @returns {string[]} 屏蔽后的行。
 */
function gdscriptScan(lines) {
  return gdscriptMask(lines, { blankStrings: true })
}

/**
 * GDScript 字符串/注释状态机的共用实现（符号扫描与导入提取同源）。
 *
 * 两种用途只差字符串内容的处理：符号扫描把内容替换为空格（避免字符串里的
 * `func`/`var` 文本参与声明匹配），导入提取保留原文（`preload("res://x.gd")`
 * 的路径必须可读）。此前两处各写一份同构状态机，修一处漏一处会造成符号与
 * 导入口径静默漂移。
 * @param {string[]} lines - 源码行。
 * @param {{blankStrings?:boolean}} [opts] - true（默认）把字符串内容替换为空格；false 保留原文。
 * @returns {string[]} 处理后的行。
 */
export function gdscriptMask(lines, opts = {}) {
  const blank = opts.blankStrings !== false
  const out = []
  /** @type {string|null} 当前字符串定界符（`"`/`'`/`"""`/`'''`）。 */
  let quote = null
  for (const raw of lines) {
    let line = ''
    let i = 0
    while (i < raw.length) {
      if (quote) {
        if (raw.startsWith(quote, i)) {
          line += quote
          i += quote.length
          quote = null
          continue
        }
        if (quote.length === 1 && raw[i] === '\\') {
          line += blank ? '  ' : raw.slice(i, i + 2)
          i += 2
          continue
        }
        line += blank ? ' ' : raw[i]
        i++
        continue
      }
      if (raw.startsWith('"""', i) || raw.startsWith("'''", i)) {
        quote = raw.slice(i, i + 3)
        line += quote
        i += 3
        continue
      }
      const ch = raw[i]
      if (ch === '#') break
      if (ch === '"' || ch === "'") {
        quote = ch
        line += ch
        i++
        continue
      }
      line += ch
      i++
    }
    out.push(line)
  }
  return out
}

/**
 * 计算 GDScript 行的缩进宽度（Tab 按 4 计）。
 * @param {string} raw - 源码行。
 * @returns {number} 缩进宽度。
 */
function gdscriptIndent(raw) {
  let n = 0
  for (const ch of raw) {
    if (ch === ' ') n++
    else if (ch === '\t') n += 4
    else break
  }
  return n
}

/**
 * 由缩进推导块结束行（1-based）。
 * @param {string[]} lines - 屏蔽后的行。
 * @param {number} startIndex - 块声明行索引。
 * @param {number} indent - 声明行缩进。
 * @returns {number} 结束行（下一个同级或更浅语句之前；否则文件尾）。
 */
function gdscriptBlockEnd(lines, startIndex, indent) {
  for (let i = startIndex + 1; i < lines.length; i++) {
    if (lines[i].trim() === '') continue
    if (gdscriptIndent(lines[i]) <= indent) return i
  }
  return lines.length
}

/** GDScript 声明前的注解前缀（`@export`、`@export_range(0, 100)`、`@onready` 等）。 */
const GDSCRIPT_ANNOTATIONS = /^(?:@[A-Za-z_]\w*(?:\([^)]*\))?\s*)*/

/**
 * 提取 GDScript 符号：class_name / class（内部类）/ func / signal /
 * var（含 `@export` 等注解）/ const / enum。
 *
 * Godot 脚本成员与 `class_name` 同级（缩进 0），内部类成员再缩进一层；
 * 用缩进推导归属与范围（与 Python 同口径）。函数体内的局部 `var`/`const`
 * 不登记。`_` 前缀按 Godot 惯例视为非导出（引擎回调/内部实现）。
 * @param {string[]} lines - 代码行。
 * @returns {SymbolInfo[]} 符号列表。
 */
function extractGdscript(lines) {
  const masked = gdscriptScan(lines)
  const symbols = []
  /** @type {Array<{name:string, indent:number, end:number}>} */
  const classes = []
  /** 当前函数体结束行（1-based）：局部声明不登记。 */
  let funcEnd = 0
  for (let i = 0; i < masked.length; i++) {
    const line = masked[i].trim()
    if (line === '' || i + 1 <= funcEnd) continue
    const indent = gdscriptIndent(masked[i])
    while (classes.length > 0 && classes[classes.length - 1].end <= i + 1) classes.pop()
    const parent = classes.length > 0 ? classes[classes.length - 1].name : undefined

    // class_name Foo：注册到全局类名，范围取声明行自身
    const classNamed = /^class_name\s+(?<name>[A-Za-z_]\w*)/.exec(line)
    if (classNamed && indent === 0) {
      symbols.push({
        name: classNamed.groups.name,
        kind: 'class',
        line: i + 1,
        endLine: i + 1,
        exported: true,
        globalName: true,
      })
      continue
    }

    // class Inner: / class Inner extends Base:
    const inner = /^class\s+(?<name>[A-Za-z_]\w*)\s*(?:extends\s+[A-Za-z_][\w.]*\s*)?:/.exec(line)
    if (inner) {
      const name = inner.groups.name
      const end = gdscriptBlockEnd(masked, i, indent)
      symbols.push({
        name,
        kind: 'class',
        line: i + 1,
        endLine: end,
        exported: !name.startsWith('_'),
        ...(parent ? { parent } : {}),
      })
      classes.push({ name, indent, end })
      continue
    }

    // func name(args)
    const fn = /^(?:static\s+)?func\s+(?<name>[A-Za-z_]\w*)\s*\(/.exec(line)
    if (fn) {
      const name = fn.groups.name
      const end = gdscriptBlockEnd(masked, i, indent)
      symbols.push({
        name,
        kind: parent ? 'method' : 'function',
        line: i + 1,
        endLine: end,
        exported: !name.startsWith('_'),
        ...(parent ? { parent } : {}),
      })
      funcEnd = end
      continue
    }

    // signal name(args)
    const sig = /^signal\s+(?<name>[A-Za-z_]\w*)/.exec(line)
    if (sig) {
      symbols.push({
        name: sig.groups.name,
        kind: 'variable',
        line: i + 1,
        endLine: i + 1,
        exported: !sig.groups.name.startsWith('_'),
        ...(parent ? { parent } : {}),
      })
      continue
    }

    // @export var / @onready var / static var / var
    const rest = line.replace(GDSCRIPT_ANNOTATIONS, '')
    const variable = /^(?:static\s+)?var\s+(?<name>[A-Za-z_]\w*)/.exec(rest)
    if (variable) {
      symbols.push({
        name: variable.groups.name,
        kind: 'variable',
        line: i + 1,
        endLine: i + 1,
        exported: !variable.groups.name.startsWith('_'),
        ...(parent ? { parent } : {}),
      })
      continue
    }

    // const NAME
    const constant = /^const\s+(?<name>[A-Za-z_]\w*)/.exec(rest)
    if (constant) {
      symbols.push({
        name: constant.groups.name,
        kind: 'variable',
        line: i + 1,
        endLine: i + 1,
        exported: !constant.groups.name.startsWith('_'),
        ...(parent ? { parent } : {}),
      })
      continue
    }

    // enum Name { … }
    const enumeration = /^enum\s+(?<name>[A-Za-z_]\w*)/.exec(line)
    if (enumeration) {
      const name = enumeration.groups.name
      const end = line.includes('{') ? gdscriptBlockEnd(masked, i, indent) : i + 1
      symbols.push({
        name,
        kind: 'type',
        line: i + 1,
        endLine: end,
        exported: !name.startsWith('_'),
        ...(parent ? { parent } : {}),
      })
    }
  }
  return symbols
}

/**
 * 语言 → 符号提取器表（v0.338 自 extractSymbols 的 if 链抽出；每语言至多一条，
 * vue/svelte、verilog/systemverilog、c/cpp 共用提取器；未登记语言返回空）。
 * @typedef {(code:string) => Array<object>} SymbolExtractor
 */
const SYMBOL_EXTRACTORS = {
  vue: (code) => extractJsLike(toLines(scriptBlockText(code))),
  svelte: (code) => extractJsLike(toLines(scriptBlockText(code))),
  astro: (code) => extractJsLike(toLines(astroBlockText(code))),
  gdscript: (code) => extractGdscript(toLines(code)),
  python: (code) => extractPython(toLines(code)),
  javascript: (code) => extractJsLike(toLines(code)),
  typescript: (code) => extractJsLike(toLines(code)),
  go: (code) => extractGo(toLines(code)),
  rust: (code) => extractRust(toLines(code)),
  java: (code) => extractJava(toLines(code)),
  csharp: (code) => extractCSharp(toLines(code)),
  kotlin: (code) => extractKotlin(toLines(code)),
  php: (code) => extractPhp(toLines(code)),
  ruby: (code) => extractRuby(toLines(code)),
  swift: (code) => extractSwift(toLines(code)),
  scala: (code) => extractScala(toLines(code)),
  dart: (code) => extractDart(toLines(code)),
  elixir: (code) => extractElixir(toLines(code)),
  lua: (code) => extractLua(toLines(code)),
  zig: (code) => extractZig(toLines(code)),
  gleam: (code) => extractGleam(toLines(code)),
  shell: (code) => extractShell(toLines(code)),
  r: (code) => extractR(toLines(code)),
  julia: (code) => extractJulia(toLines(code)),
  nim: (code) => extractNim(toLines(code)),
  ocaml: (code) => extractOcaml(toLines(code)),
  haskell: (code) => extractHaskell(toLines(code)),
  erlang: (code) => extractErlang(toLines(code)),
  solidity: (code) => extractSolidity(toLines(code)),
  clojure: (code) => extractClojure(toLines(code)),
  hcl: (code) => extractHcl(toLines(code)),
  groovy: (code) => extractGroovy(toLines(code)),
  powershell: (code) => extractPowershell(toLines(code)),
  fortran: (code) => extractFortran(toLines(code)),
  perl: (code) => extractPerl(toLines(code)),
  pascal: (code) => extractPascal(toLines(code)),
  nix: (code) => extractNix(toLines(code)),
  vbnet: (code) => extractVbnet(toLines(code)),
  tcl: (code) => extractTcl(toLines(code)),
  fsharp: (code) => extractFsharp(toLines(code)),
  ada: (code) => extractAda(toLines(code)),
  verilog: (code) => extractVerilog(toLines(code)),
  systemverilog: (code) => extractVerilog(toLines(code)),
  objc: (code) => extractObjc(toLines(code)),
  matlab: (code) => extractMatlab(toLines(code)),
  c: (code) => extractCpp(toLines(code)),
  cpp: (code) => extractCpp(toLines(code)),
}

/**
 * 按语言提取源码的符号清单。
 * @param {string} code - 源码文本。
 * @param {string} lang - 语言标识。
 * @returns {Array<object>} 符号数组；未知语言或空文本返回空数组。
 */
export function extractSymbols(code, lang) {
  if (typeof code !== 'string' || code.length === 0) return []
  const extractor = SYMBOL_EXTRACTORS[lang]
  return extractor ? extractor(code) : []
}
