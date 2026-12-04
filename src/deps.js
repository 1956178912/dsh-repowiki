/**
 * 模块依赖边提取（纯函数）。
 *
 * 从源码提取 import/require/from-import 语句，产出"specifier + 行号 +
 * 具名符号"的引用记录。indexer 再把相对 specifier 解析为实际文件路径，
 * 形成符号级交叉引用边（方案 §5-3：变更传导分两级，符号级引用数据在
 * 索引期用 AST/导入表生成）。
 */

import { astroBlockText, scriptBlockText } from './sfc.js'
import {
  shellScan, juliaScan, nimScan, ocamlScan, haskellScan, erlangScan, solidityScan,
  clojureScan, hclScan, groovyScan, powershellScan, fortranScan, perlScan, pascalScan,
  nixScan, vbnetScan, tclScan, fsharpScan, adaScan, verilogScan, objcScan,
} from './symbols.js'

/**
 * 一条模块引用记录。
 * @typedef {Object} ImportInfo
 * @property {string} specifier - 源码中的原始模块说明符（如 './foo'、'react'、'.pkg.mod'）。
 * @property {number} line - 语句所在行（1-based）。
 * @property {'import'|'export-from'|'require'|'mod'|'mod-path'|'reexport'|'part'|'extends-class'} kind - 引用形态
 *   （`mod` 仅 Rust：`mod foo;` 模块声明；`mod-path` 仅 Rust：`#[path = "…"] mod foo;`
 *   显式文件路径；`reexport` 仅 Rust `pub use`；`part` 仅 Dart：`part 'x.dart';`
 *   把 part 文件并入当前库；`extends-class` 仅 GDScript：`extends Base` 全局类名）。
 * @property {boolean} relative - 是否作为本地文件边的候选（JS/Python 为
 *   相对路径语义；Go/Rust/Java 中表示"需尝试本地解析"，解析失败即忽略）。
 * @property {string[]} imported - 具名导入符号列表（用于符号级引用边）。
 * @property {Array<{from:string, to:string}>} [aliases] - 导入/再导出别名：
 *   `from` 为目标符号原名，`to` 为本地绑定名或 barrel 导出名（JS/Rust/
 *   Python 再导出与导入、C#/Kotlin 导入别名）。
 * @property {string[]} [hidden] - 星号导入的排除名（仅 Dart `hide`）：
 *   这些符号不参与潜在引用归因。
 */

/**
 * 判断 JS/TS specifier 是否为相对路径。
 * @param {string} specifier - 模块说明符。
 * @returns {boolean} 以 ./ 或 ../ 开头即为相对。
 */
function isJsRelative(specifier) {
  return specifier.startsWith('./') || specifier.startsWith('../')
}

/**
 * 从一条 JS/TS import/export 语句提取具名导入符号列表。
 * @param {string} line - 源码语句（可跨行）。
 * @returns {string[]} 去重后的导入符号名（含 as 别名的原名；`* as x` 记为 '*'）。
 */
function jsImportedNames(line) {
  const names = new Set()
  const cleanLine = line.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^\s*\/\/.*$/gm, '')
  // import { a, b as c } from '...' —— 只取 from 之前的花括号段
  const brace = /\{(?<body>[^}]*)\}/.exec(cleanLine)
  if (brace) {
    for (const part of brace.groups.body.split(',')) {
      const trimmed = part.trim()
      if (!trimmed) continue
      // 去掉 type 修饰（TS `import type { T }`）与 as 别名
      const cleaned = trimmed.replace(/^type\s+/, '').replace(/\s+as\s+[\w$]+$/, '')
      if (cleaned) names.add(cleaned)
    }
  } else if (/\*\s+as\s+[\w$]+/.test(cleanLine)) {
    names.add('*')
  }
  return [...names]
}

/**
 * 从 `import { a as b }` / `export { a as b } from` 提取花括号内的
 * 别名映射（原名 → 本地/导出名）。无别名、`*` 与注释内容不产生条目。
 * @param {string} line - 源码语句（可跨行）。
 * @returns {Array<{from:string, to:string}>} 别名映射。
 */
function jsBraceAliases(line) {
  const cleanLine = line.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^\s*\/\/.*$/gm, '')
  const brace = /\{(?<body>[^}]*)\}/.exec(cleanLine)
  if (!brace) return []
  const out = []
  for (const part of brace.groups.body.split(',')) {
    const trimmed = part.trim().replace(/^type\s+/, '')
    if (!trimmed) continue
    const m = /^([\w$]+)\s+as\s+([\w$]+)$/.exec(trimmed)
    if (m && m[1] !== m[2]) out.push({ from: m[1], to: m[2] })
  }
  return out
}

/** 默认导入的临时符号前缀；索引器解析为真实导出名后不会留在索引里。 */
export const JS_DEFAULT_PREFIX = 'default:'

/**
 * 从 import 子句提取默认导入的本地绑定名。
 * 支持 `Foo`、`Foo, { a }`、`Foo, * as ns` 与 `type Foo`；无默认导入返回空串。
 * @param {string} clause - `import` 与 `from` 之间的文本。
 * @returns {string} 本地绑定名；无默认导入时为空串。
 */
function jsDefaultLocalName(clause) {
  const text = String(clause ?? '').trim().replace(/^type\s+/, '')
  if (!text || text.startsWith('{') || text.startsWith('*')) return ''
  const head = text.split(',')[0].trim()
  return /^[A-Za-z_$][\w$]*$/.test(head) ? head : ''
}

/**
 * 拼接格式化的多行具名导入/导出语句：只拼接静态语句头
 * （`import {`、`import x, {`、`import type {`、`export {`、`export type {`），
 * 保留起始行号；`export class/function/const` 等声明头不参与拼接——
 * 否则函数体被并入语句文本，体内的 require/import 会重复登记且
 * 行号错挂到声明头。100 行上限保证畸形文件也有界。
 * @param {string[]} lines - 代码行。
 * @param {number} i - 当前行下标。
 * @returns {{line:string, statementEnd:number}} 拼接后的语句文本与结束行下标。
 */
function jsMultilineStatement(lines, i) {
  let line = lines[i]
  let statementEnd = i
  if (/^\s*(?:import\s+(?:type\s+)?(?:[\w$]+\s*,\s*)?|export\s+(?:type\s+)?)\{\s*$/.test(line)) {
    const end = Math.min(lines.length, i + 100)
    for (let j = i + 1; j < end; j++) {
      line += `\n${lines[j]}`
      statementEnd = j
      if (/\bfrom\s*['"][^'"]+['"]/.test(line) || /;/.test(lines[j])) break
    }
  }
  return { line, statementEnd }
}

/**
 * `import … from 'mod'` 的导入记录：具名/default 前缀、分组别名，
 * 以及 `import * as ns` 的命名空间单独记录。
 * @param {{groups:{mod:string, clause:string}}} im - 已匹配的导入正则结果。
 * @param {string} line - 语句文本（多行拼接形态）。
 * @param {number} lineNo - 起始行号（1-based）。
 * @returns {ImportInfo} 引用记录。
 */
function jsImportFromRecord(im, line, lineNo) {
  const mod = im.groups.mod
  const imported = jsImportedNames(im.groups.clause.startsWith('{') ? line : im.groups.clause)
  const defaultLocal = jsDefaultLocalName(im.groups.clause)
  if (defaultLocal) imported.unshift(`${JS_DEFAULT_PREFIX}${defaultLocal}`)
  const aliases = jsBraceAliases(line)
  // `import * as ns from 'mod'`：ns 绑定整个模块对象，既不是具名导入也
  // 不是 default；单独记录本地名，供外部导入证明把 ns 当模块对象
  const ns = /\*\s+as\s+(?<ns>[A-Za-z_$][\w$]*)/.exec(im.groups.clause)
  return {
    specifier: mod,
    line: lineNo,
    kind: 'import',
    relative: isJsRelative(mod),
    imported,
    ...(aliases.length > 0 ? { aliases } : {}),
    ...(ns ? { namespace: ns.groups.ns } : {}),
  }
}

/**
 * `export … from 'mod'` 的再导出记录：`export * as ns from` 只导出命名空间
 * 不展开目标符号；`export * from` 记通配符；具名再导出记别名。
 * @param {{groups:{mod:string}}} em - 已匹配的再导出正则结果。
 * @param {string} line - 语句文本（多行拼接形态）。
 * @param {number} lineNo - 起始行号（1-based）。
 * @returns {ImportInfo} 引用记录。
 */
function jsExportFromRecord(em, line, lineNo) {
  // `export * from` 再导出目标文件的全部符号；`export * as ns from`
  // 只导出一个命名空间对象（ns 是 barrel 自身的新绑定），不展开目标
  // 符号，因此不记通配符（避免下游具名导入误归到目标文件）。
  const starNamespace = /^\s*export\s+\*\s+as\s+[\w$]+\s+from\b/.test(line)
  const reexportAll = !starNamespace && /^\s*export\s+\*\s*from\b/.test(line)
  const aliases = reexportAll || starNamespace ? [] : jsBraceAliases(line)
  return {
    specifier: em.groups.mod,
    line: lineNo,
    kind: 'export-from',
    relative: isJsRelative(em.groups.mod),
    imported: starNamespace ? [] : (reexportAll ? ['*'] : jsImportedNames(line)),
    ...(aliases.length > 0 ? { aliases } : {}),
  }
}

/** JS 字符串引号字符：单/双/反引号皆可开字符串（遮蔽状态机查表，避免链式比较膨胀分支）。 */
const JS_QUOTE_CHARS = new Set(['"', "'", '`'])

/**
 * JS 代码遮蔽状态机：逐字符跟踪字符串字面量、`//` 行注释与
 * `/* … *\/` 块注释，把这三类区间的内容替换为等长空白（定界符与
 * 引号字符保留，长度与原始行逐字符 1:1 对齐；转义序列按两个字符计）。
 * 跨行的未闭合状态（模板字面量、行尾续行的字符串、块注释）经 state
 * 传入传出，续行也被遮蔽——文档示例与测试夹具里写的 require/import
 * 位于字符串或注释内时不会出现在代码位上。局限：正则字面量与嵌套
 * 模板插值不按 JS 语法解析（本提取器只做关键词定位，不做语法分析）。
 * @param {string} raw - 原始代码行。
 * @param {{quote:string|null, inBlock:boolean}} state - 行首状态（就地
 *   推进到行尾，供下一行继续使用）。
 * @returns {string} 遮蔽后的行。
 */
function maskJsCodeSpans(raw, state) {
  let masked = ''
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]
    if (state.quote) {
      if (ch === '\\') { masked += '  '; i++; continue }
      if (ch === state.quote) { state.quote = null; masked += ch; continue }
      masked += ' '
      continue
    }
    if (state.inBlock) {
      if (ch === '*' && raw[i + 1] === '/') { state.inBlock = false; masked += '*/'; i++; continue }
      masked += ' '
      continue
    }
    if (ch === '/') {
      const next = raw[i + 1]
      if (next === '/') {
        masked += raw.slice(i).replace(/[^\s]/g, ' ')
        break
      }
      if (next === '*') { state.inBlock = true; masked += '/*'; i++; continue }
    }
    if (JS_QUOTE_CHARS.has(ch)) { state.quote = ch; masked += ch; continue }
    masked += ch
  }
  return masked
}

/**
 * `require('mod')` 与动态 `import('mod')`：字符串/注释感知——
 * 关键字位置在遮蔽行上匹配（位于字符串或注释内部的 require/import
 * 不可见），说明符再从原始行的同偏移区间读取（遮蔽保留长度与引号
 * 字符）。动态 import 的词边界排除 `@`：`@import("x.zig")` 是
 * Zig/CSS 语法，不是 JS 动态导入（`\b` 在 @ 与 i 之间成立，必须显式排除）。
 * @param {string} line - 原始代码行文本（多行语句的拼接形态）。
 * @param {string} masked - 与 line 逐字符对齐的遮蔽文本。
 * @param {number} lineNo - 行号（1-based）。
 * @returns {ImportInfo[]} 引用记录。
 */
function jsRequireRecords(line, masked, lineNo) {
  const records = []
  // `const NAME = require('mod')`：NAME 绑定整个模块对象，与 ESM 默认导入
  // 同构（default 前缀），供外部导入证明作模块对象 receiver 使用；只在
  // require 恰为该行 LHS 赋值目标时记名（同行多条 require 不串名）
  const lhs = /^\s*(?:export\s+)?(?:const|let|var)\s+(?<local>[A-Za-z_$][\w$]*)\s*=\s*(?:await\s+)?require\s*\(/.exec(line)
  const lhsRequireStart = lhs ? lhs.index + lhs[0].lastIndexOf('require') : -1
  for (const re of [/\brequire\s*\(\s*['"](?<mod>[^'"]+)['"]\s*\)/g, /(?<![@\w])import\s*\(\s*['"](?<mod>[^'"]+)['"]\s*\)/g]) {
    let m
    while ((m = re.exec(masked)) !== null) {
      // 说明符在原始行的同一区间（遮蔽保留长度与引号字符）
      const specMatch = /['"](?<mod>[^'"]+)['"]/.exec(line.slice(m.index, m.index + m[0].length))
      if (!specMatch) continue
      records.push({
        specifier: specMatch.groups.mod,
        line: lineNo,
        kind: 'require',
        relative: isJsRelative(specMatch.groups.mod),
        imported: lhs && lhsRequireStart === m.index
          ? [`${JS_DEFAULT_PREFIX}${lhs.groups.local}`]
          : [],
      })
    }
  }
  return records
}

function extractJsImports(lines) {
  const result = []
  // 预扫描：逐行推进字符串/注释遮蔽状态（模板字面量与块注释可跨行）。
  // startedInLiteral 记录行首是否位于字符串或块注释内——此时行首锚定
  // 的 import/export 语句不可信（注释里的示例代码不是真实导入）。
  const maskedLines = []
  const startedInLiteral = []
  const state = { quote: null, inBlock: false }
  for (const raw of lines) {
    startedInLiteral.push(state.quote !== null || state.inBlock)
    maskedLines.push(maskJsCodeSpans(raw, state))
  }
  for (let i = 0; i < lines.length; i++) {
    const { line, statementEnd } = jsMultilineStatement(lines, i)
    const masked = maskedLines.slice(i, statementEnd + 1).join('\n')
    if (!startedInLiteral[i]) {
      // import ... from 'mod' / import 'mod' / import type ... from 'mod'
      const im = /^\s*import\s+(?:type\s+)?(?<clause>[^;]*?)\s*from\s*['"](?<mod>[^'"]+)['"]/.exec(line)
      if (im) {
        result.push(jsImportFromRecord(im, line, i + 1))
        i = statementEnd
        continue
      }
      // 副作用 import：import 'mod'
      const sm = /^\s*import\s*['"](?<mod>[^'"]+)['"]/.exec(line)
      if (sm) {
        result.push({
          specifier: sm.groups.mod,
          line: i + 1,
          kind: 'import',
          relative: isJsRelative(sm.groups.mod),
          imported: [],
        })
        continue
      }
      // export { x } from 'mod' / export * from 'mod' / export * as ns from 'mod'
      const em = /^\s*export\s+(?:(?:type\s+)?\{[^}]*\}|\*)\s*(?:as\s+[\w$]+\s*)?from\s*['"](?<mod>[^'"]+)['"]/.exec(line)
      if (em) {
        result.push(jsExportFromRecord(em, line, i + 1))
        i = statementEnd
        continue
      }
    }
    result.push(...jsRequireRecords(line, masked, i + 1))
  }
  return result
}

/**
 * from-import 的圆括号形态（单行或多行）：拼接到闭括号行、剥圆括号。
 * @param {string} names - 头行 import 后的名称段。
 * @param {string[]} lines - 源码行。
 * @param {number} headLine - 头行索引（0-based）。
 * @returns {[string, number]|null} [拼接并剥括号后的名称串, 最后一行索引]；
 *   非圆括号形态返回 null。
 */
function joinParenImportNames(names, lines, headLine) {
  if (!names.trim().startsWith('(')) return null
  let lastLine = headLine
  if (!names.includes(')')) {
    const parts = [names]
    while (lastLine + 1 < lines.length) {
      lastLine++
      parts.push(lines[lastLine].trim())
      if (lines[lastLine].includes(')')) break
    }
    return [parts.join(' ').replace(/[()]/g, ' '), lastLine]
  }
  return [names.replace(/[()]/g, ' '), headLine]
}

/**
 * 提取 Python 的 import / from-import 引用。
 * @param {string[]} lines - 代码行。
 * @returns {ImportInfo[]} 引用记录。
 */
function extractPythonImports(lines) {
  const result = []
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim()
    // from .pkg.mod import a, b as c（含圆括号多行形态 from x import (\n  a,\n  b,\n)）
    const fm = /^from\s+(?<mod>[.\w]+)\s+import\s+(?<names>.+)$/.exec(trimmed)
    if (fm) {
      const mod = fm.groups.mod
      // 圆括号形态：name 列表跨多行书写是真实代码的常见形态，此前整个列表丢失
      const paren = joinParenImportNames(fm.groups.names, lines, i)
      const names = paren ? paren[0] : fm.groups.names
      const lastLine = paren ? paren[1] : i
      const imported = []
      const aliases = []
      for (const raw of names.split(',')) {
        const part = raw.trim().replace(/\s+#.*$/, '')
        if (!part || part.startsWith('#')) continue
        if (part === '*') {
          imported.push('*')
          continue
        }
        const m = /^([A-Za-z_]\w*)(?:\s+as\s+([A-Za-z_]\w*))?$/.exec(part)
        if (!m) continue
        imported.push(m[1])
        if (m[2] && m[2] !== m[1]) aliases.push({ from: m[1], to: m[2] })
      }
      result.push({
        specifier: mod,
        line: i + 1,
        kind: 'import',
        // 以点开头的相对 import（from . import x / from ..pkg import y）
        relative: mod.startsWith('.'),
        imported,
        ...(aliases.length > 0 ? { aliases } : {}),
      })
      // 跳过圆括号多行形态已消费的续行
      i = lastLine
      continue
    }
    // import a.b.c / import a.b as d：模块对象绑定到本地名，别名写入 aliases
    const im = /^import\s+(?<mod>[\w.]+)(?:\s+as\s+(?<alias>[A-Za-z_]\w*))?/.exec(trimmed)
    if (im) {
      const mod = im.groups.mod
      const alias = im.groups.alias
      result.push({
        specifier: mod,
        line: i + 1,
        kind: 'import',
        relative: false,
        imported: [],
        ...(alias ? { aliases: [{ from: mod, to: alias }] } : {}),
      })
    }
  }
  return result
}

/**
 * 登记一条 Go import：别名/点/空白导入按 Go 语义映射
 * （`_` 无符号引用、`.` 记 `*` 潜在引用、普通别名进 aliases），
 * 不匹配 import 行语法时返回 null。
 * @param {string} text - 去掉首尾空白的 import 行内容。
 * @param {number} line - 行号（1-based）。
 * @returns {ImportInfo|null} 引用记录；不匹配时 null。
 */
function goImportRecord(text, line) {
  const m = /^(?:(?<alias>[\w.]+)\s+)?["`](?<mod>[^"`]+)["`]/.exec(text)
  if (!m) return null
  const mod = m.groups.mod
  const segments = mod.split('/')
  const localName = segments[segments.length - 1] || ''
  const alias = m.groups.alias
  // Go 导入语义：`_` 仅触发包初始化（无符号引用）；`.` 把包内导出符号
  // 带入当前作用域（按 `*` 潜在引用处理）；普通别名记录包名近似原名 →
  // 本地名，供词法使用点扫描。
  let imported = localName ? [localName] : []
  if (alias === '_') imported = []
  else if (alias === '.') imported = ['*']
  const aliases = alias && alias !== '_' && alias !== '.' && localName && alias !== localName
    ? [{ from: localName, to: alias }]
    : []
  return {
    specifier: mod,
    line,
    kind: 'import',
    // 候选本地包；indexer 按 go.mod module 前缀过滤
    relative: true,
    imported,
    ...(aliases.length > 0 ? { aliases } : {}),
  }
}

/**
 * 提取 Go 的 import（单条与括号分组，支持别名/点/空白导入）。
 * Go 的 import 路径是包路径而非文件路径；是否本地由 indexer 按 go.mod
 * 的 module 前缀判定（此处 relative 标记为"候选"）。
 * @param {string[]} lines - 代码行。
 * @returns {ImportInfo[]} 引用记录。
 */
function extractGoImports(lines) {
  const result = []
  let inBlock = false
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim()
    if (trimmed === '' || trimmed.startsWith('//')) continue
    if (!inBlock && /^import\s*\(\s*$/.test(trimmed)) {
      inBlock = true
      continue
    }
    if (inBlock) {
      if (trimmed === ')') { inBlock = false; continue }
      const record = goImportRecord(trimmed, i + 1)
      if (record) result.push(record)
      continue
    }
    if (/^import\s/.test(trimmed)) {
      const record = goImportRecord(trimmed.replace(/^import\s+/, ''), i + 1)
      if (record) result.push(record)
    }
  }
  return result
}

/**
 * 按顶层逗号切分 Rust use 分组体（忽略嵌套花括号中的逗号）。
 * @param {string} body - 花括号内的文本。
 * @returns {string[]} 顶层条目。
 */
function splitRustUseBody(body) {
  const parts = []
  let depth = 0
  let current = ''
  for (const ch of body) {
    if (ch === '{') depth++
    else if (ch === '}') depth--
    if (ch === ',' && depth === 0) {
      if (current.trim()) parts.push(current.trim())
      current = ''
    } else {
      current += ch
    }
  }
  if (current.trim()) parts.push(current.trim())
  return parts
}

/**
 * 展开 Rust use 树为完整路径列表（支持嵌套分组与 as 别名）。
 * @param {string} prefix - 当前路径前缀（如 'crate::lexer'）。
 * @param {string} body - 当前层条目文本（可含嵌套 `{}`）。
 * @returns {{path:string, name:string}[]} 叶子路径与导入名。
 */
function expandRustUse(prefix, body) {
  const out = []
  for (const part of splitRustUseBody(body)) {
    const braceAt = part.indexOf('{')
    if (braceAt === -1) {
      const [rawPath, alias] = part.split(/\s+as\s+/)
      const pathPart = rawPath.trim()
      if (!pathPart) continue
      // `use a::b::{self}` 等价于 `use a::b;`：路径去掉 ::self，
      // 导入名是模块名（与普通模块导入一致，供使用点扫描模块名）
      if (pathPart === 'self') {
        if (!prefix) continue
        const local = (prefix.split('::').pop() ?? '').trim()
        if (!local) continue
        const aliasName = (alias ?? local).trim()
        out.push({
          path: prefix,
          name: /^[A-Za-z_]\w*$/.test(aliasName) ? aliasName : local,
          local,
        })
        continue
      }
      const path = prefix ? `${prefix}::${pathPart}` : pathPart
      const local = (pathPart.split('::').pop() ?? '').trim()
      const leaf = (alias ?? local).trim()
      const empty = leaf === 'self' || leaf === 'super'
      out.push({ path, name: empty ? '' : leaf, local: empty ? '' : local })
      continue
    }
    const head = part.slice(0, braceAt).replace(/::$/, '').trim()
    const inner = part.slice(braceAt + 1, part.lastIndexOf('}'))
    const nextPrefix = head ? (prefix ? `${prefix}::${head}` : head) : prefix
    out.push(...expandRustUse(nextPrefix, inner))
  }
  return out
}

/**
 * 取行内 `#[path = "…"]` 属性声明的路径（无则 null）。
 * @param {string} trimmed - 去空白的代码行。
 * @returns {string|null} 显式模块路径。
 */
function rustPathAttrOf(trimmed) {
  return /#\[\s*path\s*=\s*"(?<path>[^"]+)"\s*\]/.exec(trimmed)?.groups?.path ?? null
}

/**
 * 判定该行是否仅由属性前缀组成（`#[path = "x.rs"]` 单独成行）。
 * @param {string} trimmed - 去空白的代码行。
 * @returns {boolean} 纯属性行为 true。
 */
function isStandaloneAttrLine(trimmed) {
  return /^(?:#\[[^\]]*\]\s*)+$/.test(trimmed)
}

/**
 * Rust `mod` 声明记录：有 `#[path]` 显式路径（同行属性或待用上一行属性）
 * 记 mod-path，否则按模块名记 mod；不匹配返回 null。
 * @param {string} code - 去除属性前缀的代码行。
 * @param {number} line - 行号（1-based）。
 * @param {string} pendingModPath - 上一行待用的 #[path] 路径。
 * @param {string|null} pathAttr - 同行属性中的 #[path] 路径。
 * @returns {ImportInfo|null} 引用记录；非 mod 声明时 null。
 */
function rustModRecord(code, line, pendingModPath, pathAttr) {
  const mm = /^(?:pub(?:\([^)]*\))?\s+)?mod\s+(?<name>[A-Za-z_]\w*)\s*;/.exec(code)
  if (!mm) return null
  const declaredPath = pathAttr ?? pendingModPath
  return declaredPath
    ? {
        specifier: declaredPath,
        line,
        kind: 'mod-path',
        relative: true,
        imported: [],
      }
    : {
        specifier: mm.groups.name,
        line,
        kind: 'mod',
        relative: true,
        imported: [],
      }
}

/**
 * `include!("path.rs")` 记录：文本包含本地文件；concat!/env! 等动态
 * 路径不建边（不匹配时返回 null）。
 * @param {string} code - 去除属性前缀的代码行。
 * @param {number} line - 行号（1-based）。
 * @returns {ImportInfo|null} 引用记录；不匹配时 null。
 */
function rustIncludeRecord(code, line) {
  const im = /^include!\s*\(\s*"(?<path>[^"]+)"\s*\)/.exec(code)
  if (!im) return null
  return {
    specifier: im.groups.path,
    line,
    kind: 'require',
    relative: true,
    imported: [],
  }
}

/**
 * 无分组的花括号 `use` 单条记录：`as` 别名与通配符按原名记录、本地名
 * 进 aliases（引用归到原名，使用点按本地名扫描）。
 * @param {string} raw - use 路径原文（去尾分号）。
 * @param {number} line - 行号（1-based）。
 * @param {'import'|'reexport'} kind - `pub use` 记 reexport。
 * @returns {ImportInfo[]} 记录列表（空表示不可解析）。
 */
function rustUseSingleRecord(raw, line, kind) {
  const [rawPath, alias] = raw.split(/\s+as\s+/)
  let specifier = rawPath.trim()
  if (!specifier) return []
  // `pub use crate::core::*;`：通配符不进入路径，符号记为 `*`
  const star = specifier.endsWith('::*')
  if (star) specifier = specifier.slice(0, -3)
  const local = (specifier.split('::').pop() ?? '').trim()
  const leaf = (alias ?? local).trim()
  const valid = /^[A-Za-z_]\w*$/.test(leaf) && leaf !== 'self' && leaf !== 'super'
  const validLocal = /^[A-Za-z_]\w*$/.test(local) && local !== 'self' && local !== 'super'
  // 统一记录目标原名；`as` 本地名进入 aliases（引用归到原图名，使用点按本地名扫描）
  const imported = star ? ['*'] : (validLocal ? [local] : [])
  const aliases = valid && validLocal && local !== leaf ? [{ from: local, to: leaf }] : []
  return [{
    specifier,
    line,
    kind,
    relative: true,
    imported,
    ...(aliases.length > 0 ? { aliases } : {}),
  }]
}

/**
 * 分组 `use` 记录（`use a::{b, c}`）：逐叶子展开登记，通配符去掉尾部
 * `::*` 但符号记 `*`。
 * @param {string} prefix - 分组路径前缀（已去尾 `::`）。
 * @param {string} body - 花括号内的分组体。
 * @param {number} line - 行号（1-based）。
 * @param {'import'|'reexport'} kind - `pub use` 记 reexport。
 * @returns {ImportInfo[]} 记录列表。
 */
function rustUseGroupRecords(prefix, body, line, kind) {
  const records = []
  for (const leaf of expandRustUse(prefix, body)) {
    const star = leaf.name === '*'
    const valid = /^[A-Za-z_]\w*$/.test(leaf.name)
    const validLocal = /^[A-Za-z_]\w*$/.test(leaf.local)
    const imported = star ? ['*'] : (validLocal ? [leaf.local] : [])
    const aliases = valid && validLocal && leaf.local !== leaf.name
      ? [{ from: leaf.local, to: leaf.name }]
      : []
    records.push({
      specifier: star ? leaf.path.replace(/::\*$/, '') : leaf.path,
      line,
      kind,
      relative: true,
      imported,
      ...(aliases.length > 0 ? { aliases } : {}),
    })
  }
  return records
}

/**
 * `use` 声明记录：`pub use` 是显式再导出记 reexport；单条与花括号分组
 * 分别走 rustUseSingleRecord / rustUseGroupRecords。
 * @param {string} code - 去除属性前缀的代码行。
 * @param {number} line - 行号（1-based）。
 * @returns {ImportInfo[]} 记录列表（非 use 声明时为空）。
 */
function rustUseRecords(code, line) {
  const um = /^(?<pub>pub(?:\([^)]*\))?\s+)?use\s+(?<path>[^;]+);/.exec(code)
  if (!um) return []
  // `pub use` 是显式再导出（引用/使用点/影响面可沿链归到定义文件）
  const kind = um.groups.pub ? 'reexport' : 'import'
  const raw = um.groups.path.trim()
  const braceAt = raw.indexOf('{')
  if (braceAt === -1) return rustUseSingleRecord(raw, line, kind)
  const prefix = raw.slice(0, braceAt).replace(/::$/, '').trim()
  const body = raw.slice(braceAt + 1, raw.lastIndexOf('}'))
  return rustUseGroupRecords(prefix, body, line, kind)
}

/**
 * 提取 Rust 的 use/mod/include 依赖（含 `#[path]` 属性与 `pub use` 再导出）。
 * @param {string[]} lines - 代码行。
 * @returns {ImportInfo[]} 引用记录。
 */
function extractRustImports(lines) {
  const result = []
  // `#[path = "…"]` 只作用于紧随其后的 `mod`；其他代码行出现即过期
  let pendingModPath = ''
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim()
    if (trimmed === '' || trimmed.startsWith('//')) continue
    // 属性前缀：`#[path = "x.rs"]` 可单独成行，也可与 `mod` 同行
    const pathAttr = rustPathAttrOf(trimmed)
    if (pathAttr && isStandaloneAttrLine(trimmed)) {
      pendingModPath = pathAttr
      continue
    }
    const code = trimmed.replace(/#\[[^\]]*\]\s*/g, '')
    if (code === '') continue // 其他纯属性行（cfg/allow/…）
    const lineNo = i + 1
    // mod foo; / pub mod foo;（含 `#[path]` 显式路径形态）
    const modRecord = rustModRecord(code, lineNo, pendingModPath, pathAttr)
    if (modRecord) {
      result.push(modRecord)
      pendingModPath = ''
      continue
    }
    pendingModPath = ''
    // include!("path.rs")：文本包含本地文件；concat!/env! 等动态路径不建边
    const includeRecord = rustIncludeRecord(code, lineNo)
    if (includeRecord) {
      result.push(includeRecord)
      continue
    }
    // use path::to::Item; / pub use path::{A, B};
    result.push(...rustUseRecords(code, lineNo))
  }
  return result
}

/**
 * 提取 Java 的 import（含 static 与通配符）。
 * Java 的包路径是全局命名，是否本地由 indexer 用已索引文件的包路径后缀匹配。
 * @param {string[]} lines - 代码行。
 * @returns {ImportInfo[]} 引用记录。
 */
function extractJavaImports(lines) {
  const result = []
  for (let i = 0; i < lines.length; i++) {
    const m = /^\s*import\s+(?<static>static\s+)?(?<spec>[\w$.*]+)\s*;/.exec(lines[i])
    if (!m) continue
    const spec = m.groups.spec
    const segments = spec.split('.')
    const last = segments[segments.length - 1] || ''
    let specifier = spec
    let imported = []
    if (m.groups.static) {
      // `import static a.b.C.member;`：依赖边指向类文件，符号归到成员名
      // （方法/字段），比归到类名更精确；`import static a.b.C.*;` 把类的
      // 全部静态成员带入作用域，按潜在通配引用处理。
      specifier = segments.slice(0, -1).join('.')
      if (last === '*') imported = ['*']
      else if (/^[A-Za-z_$][\w$]*$/.test(last)) imported = [last]
    } else if (last !== '*') {
      // 普通导入：取最后一个大写段作为类型名（通配导入保持空符号）
      const typeName = [...segments].reverse().find(s => /^[A-Z][\w$]*$/.test(s))
      if (typeName) imported = [typeName]
    }
    result.push({
      specifier,
      line: i + 1,
      kind: 'import',
      relative: true,
      imported,
    })
  }
  return result
}

/**
 * 提取 C# 的 using 指令（含 global / static / 别名）。
 *
 * 语义约定：
 * - `using static System.Math;` 把 Math 的全部静态成员带入作用域，
 *   与 Java/Groovy 的静态通配一致，按 `*` 潜在引用记账（不臆造成员名）；
 *   依赖边仍指向 Math 的类文件。
 * - `using Alias = App.Models.User;` 引用归到原名，别名进入 aliases，
 *   词法使用点按本地名扫描（与 JS/Rust 导入别名同一约定）。
 * - `global::` 限定符只影响名称解析，提取前剥离，避免整条指令丢失。
 * - `using (var x = …)` / `using var x = …` 是资源语句而非指令，不匹配。
 * @param {string[]} lines - 代码行。
 * @returns {ImportInfo[]} 引用记录。
 */
function extractCSharpImports(lines) {
  const result = []
  for (let i = 0; i < lines.length; i++) {
    // `global::System.Math` 与 `System.Math` 指向同一实体，剥离限定符后统一解析
    const code = lines[i].replace(/\bglobal\s*::\s*/g, '')
    const m = /^\s*(?:global\s+)?using\s+(?:(?<static>static)\s+)?(?:(?<alias>[A-Za-z_]\w*)\s*=\s*)?(?<path>[\w.]+)\s*;/.exec(code)
    if (!m) continue
    const specifier = m.groups.path
    const segments = specifier.split('.')
    const original = segments[segments.length - 1]
    const alias = m.groups.alias
    const aliases = alias && original && alias !== original
      ? [{ from: original, to: alias }]
      : []
    // 静态导入是成员导入：符号级证据只能是"该类型的静态成员之一"
    const imported = m.groups.static ? ['*'] : (original ? [original] : [])
    result.push({
      specifier,
      line: i + 1,
      kind: 'import',
      relative: true,
      imported,
      ...(aliases.length > 0 ? { aliases } : {}),
    })
  }
  return result
}

/**
 * 提取 Kotlin 的 import（含通配符与 as 别名）。
 * @param {string[]} lines - 代码行。
 * @returns {ImportInfo[]} 引用记录。
 */
function extractKotlinImports(lines) {
  const result = []
  for (let i = 0; i < lines.length; i++) {
    const m = /^\s*import\s+(?<path>[\w.]+(?:\.\*)?)\s*(?:as\s+(?<alias>[A-Za-z_]\w*))?\s*$/.exec(lines[i])
    if (!m) continue
    const specifier = m.groups.path
    const last = specifier.split('.').pop()
    const named = Boolean(last && last !== '*')
    // `import a.b.C as D`：引用归到 C，本地名 D 进入 aliases 供使用点扫描
    const alias = m.groups.alias
    const aliases = named && alias && alias !== last ? [{ from: last, to: alias }] : []
    result.push({
      specifier,
      line: i + 1,
      kind: 'import',
      relative: true,
      imported: named ? [last] : [],
      ...(aliases.length > 0 ? { aliases } : {}),
    })
  }
  return result
}

/**
 * 登记一条 PHP 导入：引用归到原名，`as` 本地别名写入 aliases。
 * @param {string} specifier - 点分说明符。
 * @param {string} original - 原名（叶子标识符）。
 * @param {string|undefined} alias - `as` 后的本地名。
 * @param {number} line - 行号（1-based）。
 * @returns {ImportInfo|null} 引用记录；无原名时 null。
 */
function phpImportRecord(specifier, original, alias, line) {
  if (!original) return null
  const aliases = alias && alias !== original ? [{ from: original, to: alias }] : []
  return {
    specifier,
    line,
    kind: 'import',
    relative: true,
    imported: [original],
    ...(aliases.length > 0 ? { aliases } : {}),
  }
}

/**
 * 登记一条 use 叶子：分组内可混写 `function f` / `const C`
 * （修饰词不是名字的一部分），名字去前导反斜杠后按点分说明符登记。
 * @param {string} prefix - 命名空间前缀（点分，可为空）。
 * @param {string} leaf - 叶子名（可含 `as` 别名）。
 * @param {number} line - 行号（1-based）。
 * @returns {ImportInfo|null} 引用记录；不可解析时 null。
 */
function phpUseLeafRecord(prefix, leaf, line) {
  const trimmed = leaf.trim().replace(/^(?:function|const)\s+/i, '')
  const m = /^(?<name>[\\\w]+)\s*(?:as\s+(?<alias>\w+))?$/.exec(trimmed)
  if (!m) return null
  const original = m.groups.name.replace(/^\\+/, '')
  if (!original) return null
  const specifier = (prefix ? `${prefix}.` : '') + original.replace(/\\/g, '.')
  return phpImportRecord(specifier, original.split('\\').pop(), m.groups.alias, line)
}

/**
 * 提取 PHP 的 use/require/include 引用（支持分组、别名、`__DIR__` 相对拼接）。
 * @param {string[]} lines - 代码行。
 * @returns {ImportInfo[]} 引用记录。
 */
function extractPhpImports(lines) {
  const result = []
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim()
    if (trimmed === '' || trimmed.startsWith('//') || trimmed.startsWith('#')) continue
    // 字面量 require/include（支持 __DIR__ . '/path' 与 ./../ 相对路径）
    const rm = /^(?:require|require_once|include|include_once)\s*\(?\s*(?<dir>__DIR__\s*\.\s*)?['"](?<path>[^'"]+)['"]/.exec(trimmed)
    if (rm) {
      let specifier = rm.groups.path
      const hasDir = Boolean(rm.groups.dir)
      if (hasDir) specifier = specifier.startsWith('/') ? `.${specifier}` : `./${specifier}`
      const relative = hasDir || specifier.startsWith('.')
      result.push({
        specifier,
        line: i + 1,
        kind: 'require',
        relative,
        imported: [],
      })
      continue
    }
    const um = /^use\s+(?:(?:function|const)\s+)?(?<path>[\\\w.]+)(?<group>\\?\{[^}]*\})?\s*(?:as\s+(?<alias>\w+))?\s*;/.exec(trimmed)
    if (!um) continue
    const rawPath = um.groups.path.replace(/^\\+/, '')
    if (um.groups.group) {
      const prefix = rawPath.replace(/\\+$/, '').replace(/\\/g, '.')
      for (const leaf of um.groups.group.replace(/^\\?\{|\}$/g, '').split(',')) {
        const record = phpUseLeafRecord(prefix, leaf, i + 1)
        if (record) result.push(record)
      }
    } else {
      const dotted = rawPath.replace(/\\/g, '.')
      const record = phpImportRecord(dotted, dotted.split('.').pop(), um.groups.alias, i + 1)
      if (record) result.push(record)
    }
  }
  return result
}

/**
 * 提取 Ruby 的 require / require_relative / load。
 * require_relative 与 `./`/`../` 前缀按本地文件解析；其余 require 视为 gem/加载路径。
 * @param {string[]} lines - 代码行。
 * @returns {ImportInfo[]} 引用记录。
 */
function extractRubyImports(lines) {
  const result = []
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim()
    if (trimmed === '' || trimmed.startsWith('#')) continue
    const m = /^(?<kind>require_relative|require|load)\s*\(?\s*['"](?<mod>[^'"]+)['"]/.exec(trimmed)
    if (!m) continue
    const mod = m.groups.mod
    result.push({
      specifier: mod,
      line: i + 1,
      kind: 'require',
      relative: m.groups.kind === 'require_relative' || mod.startsWith('.'),
      imported: [],
    })
  }
  return result
}

/**
 * 提取 Swift 的 import（含 @testable 与子模块导入）。
 * Swift 的 import 是模块级语义，这里标记为"本地候选"：indexer 按
 * `Sources/<Target>/` 约定把首段模块名解析到目标代表文件；
 * 外部模块（Foundation 等）解析失败即不计边。
 * @param {string[]} lines - 代码行。
 * @returns {ImportInfo[]} 引用记录。
 */
function extractSwiftImports(lines) {
  const result = []
  for (let i = 0; i < lines.length; i++) {
    // 属性前缀：@testable 只影响可见性；@_exported 会把模块 API 再导出
    const m = /^\s*(?<attrs>(?:@(?:testable|_exported)\s+)*)import\s+(?:(?:typealias|struct|class|enum|protocol|func|var|let|operator)\s+)?(?<path>[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)/.exec(lines[i])
    if (!m) continue
    result.push({
      specifier: m.groups.path,
      line: i + 1,
      // `@_exported import` 让聚合模块转发被导入模块的 API，记为再导出形态，
      // 影响面/依赖图可沿聚合模块传递（Swift import 不携带具名符号）
      kind: /@_exported\b/.test(m.groups.attrs) ? 'reexport' : 'import',
      relative: true,
      imported: [],
    })
  }
  return result
}

/**
 * 展开一条 Scala import 声明为叶子路径（支持分组、重命名与 `._`/`.*` 通配）。
 * 重命名（Scala 2 `C => D`、Scala 3 `C as D`）保留原名 `name`，本地名在
 * `alias`；`=> _`/`as _` 表示隐藏该名，不登记。
 * @param {string} raw - import 后的文本（已去分号与注释）。
 * @returns {{path:string, name:string, alias?:string}[]} 叶子路径、导入名
 *   （通配为空串）与可选本地别名。
 */
function expandScalaImport(raw) {
  const asMatch = /^(?<path>[\w.$]+)\s+as\s+(?<alias>\w+)$/.exec(raw)
  if (asMatch) {
    const name = asMatch.groups.path.split('.').pop() ?? ''
    return [{
      path: asMatch.groups.path,
      name: /^[A-Za-z_$][\w$]*$/.test(name) ? name : '',
      alias: asMatch.groups.alias,
    }]
  }

  const braceAt = raw.indexOf('{')
  if (braceAt === -1) {
    if (raw.endsWith('._') || raw.endsWith('.*')) {
      const pkg = raw.slice(0, -2)
      return pkg ? [{ path: pkg, name: '' }] : []
    }
    const name = raw.split('.').pop() ?? ''
    return [{ path: raw, name: /^[A-Za-z_$][\w$]*$/.test(name) ? name : '' }]
  }

  const prefix = raw.slice(0, braceAt).replace(/\.$/, '').trim()
  const body = raw.slice(braceAt + 1, raw.lastIndexOf('}'))
  const out = []
  for (const part of body.split(',')) {
    const trimmed = part.trim()
    if (!trimmed) continue
    const rename = /^(?<orig>[\w$]+)\s*(?:=>|\bas\b)\s*(?<alias>[\w$]+)$/.exec(trimmed)
    if (rename) {
      if (rename.groups.alias === '_') continue // `C => _` 隐藏该名
      out.push({
        path: `${prefix}.${rename.groups.orig}`,
        name: rename.groups.orig,
        alias: rename.groups.alias,
      })
      continue
    }
    if (trimmed === '_' || trimmed === '*') {
      out.push({ path: prefix, name: '' })
      continue
    }
    out.push({ path: `${prefix}.${trimmed}`, name: trimmed.split('.').pop() || '' })
  }
  return out
}

/**
 * 提取 Scala 的 import（含分组、重命名与通配）。
 * 路径为全局命名空间，是否本地由 indexer 的点分索引后缀匹配决定。
 * @param {string[]} lines - 代码行。
 * @returns {ImportInfo[]} 引用记录。
 */
function extractScalaImports(lines) {
  const result = []
  for (let i = 0; i < lines.length; i++) {
    const m = /^\s*import\s+(?<spec>[^\s;].*?)\s*;?\s*$/.exec(lines[i])
    if (!m) continue
    const raw = m.groups.spec.replace(/\/\/.*$/, '').trim()
    if (!raw) continue
    for (const leaf of expandScalaImport(raw)) {
      const aliases = leaf.alias && leaf.name && leaf.alias !== leaf.name
        ? [{ from: leaf.name, to: leaf.alias }]
        : []
      result.push({
        specifier: leaf.path,
        line: i + 1,
        kind: 'import',
        relative: true,
        imported: leaf.name ? [leaf.name] : [],
        ...(aliases.length > 0 ? { aliases } : {}),
      })
    }
  }
  return result
}

/**
 * 提取 C/C++ 的 `#include`：引号形式标记为相对（先查文件目录），
 * 尖括号形式标记为非相对（只经 include 根查找，系统头自然不命中）。
 * @param {string[]} lines - 代码行。
 * @returns {ImportInfo[]} 引用记录。
 */
function extractCppImports(lines) {
  const result = []
  for (let i = 0; i < lines.length; i++) {
    const m = /^\s*#\s*include\s*(?:<(?<angle>[^>]+)>|"(?<quote>[^"]+)")/.exec(lines[i])
    if (!m) continue
    const specifier = m.groups.quote ?? m.groups.angle
    result.push({
      specifier,
      line: i + 1,
      kind: 'import',
      relative: m.groups.quote !== undefined,
      imported: [],
    })
  }
  return result
}

/**
 * 去除 Lua 注释（`--` 行注释与 `--[[ ... ]]` 块注释），保留行数。
 * 只服务 import 提取：短字符串内的 `--` 可能被误截断，属已知轻量限制。
 * @param {string[]} lines - 源码行。
 * @returns {string[]} 去注释后的行。
 */
function stripLuaComments(lines) {
  const out = []
  /** 当前长括号块注释的等号串；null 表示不在块注释内。 */
  let blockEq = null
  for (const raw of lines) {
    let line = ''
    let index = 0
    while (index < raw.length) {
      if (blockEq !== null) {
        const close = raw.indexOf(`]${blockEq}]`, index)
        if (close < 0) break
        index = close + 3 + blockEq.length
        blockEq = null
        continue
      }
      if (raw.startsWith('--', index)) {
        // `--[[ … ]]` 与 `--[=*[ … ]=*]` 块注释（等号数必须配对）
        const long = /^--\[(=*)\[/.exec(raw.slice(index))
        if (long) {
          blockEq = long[1]
          index += long[0].length
          continue
        }
        break
      }
      line += raw[index]
      index++
    }
    out.push(line)
  }
  return out
}

/**
 * 提取 Lua 的 `require("mod")` / `require 'mod'` 引用。
 * specifier 保持原样（点分模块名由解析层换算为路径）；外部模块不建边
 * 由解析层决定。
 * @param {string[]} lines - 代码行。
 * @returns {ImportInfo[]} 引用记录。
 */
function extractLuaImports(lines) {
  const result = []
  const text = stripLuaComments(lines).join('\n')
  // 行首偏移表：整文件扫描后按匹配位置回算行号（匹配按顺序出现）
  const lineStarts = [0]
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\n') lineStarts.push(i + 1)
  }
  let cursor = 0
  // 引号字符串（不跨行）与长括号字符串（可跨行，如 require([[\n a.b \n]])）
  const re = /require\s*\(?\s*(?:(['"])([^'"\n]+)\1|\[(=*)\[([\s\S]*?)\]\3\])/g
  let match
  while ((match = re.exec(text)) !== null) {
    const specifier = (match[2] ?? match[4] ?? '').trim()
    // 长括号内部仍有换行的内容不是合法模块名（格式化换行已由 trim 去掉）
    if (!specifier || specifier.includes('\n')) continue
    while (cursor + 1 < lineStarts.length && lineStarts[cursor + 1] <= match.index) cursor++
    result.push({
      specifier,
      line: cursor + 1,
      kind: 'import',
      relative: false,
      imported: [],
    })
  }
  return result
}

/**
 * 掩码一行 Zig 代码：注释截断、多行字符串截断，字符串/字符字面量内容
 * 替换为空格（保留引号与列位置），用于在代码区定位 `@import`。
 * @param {string} raw - 源码行。
 * @returns {{masked:string, original:string}} 掩码行与原行。
 */
function maskZigLine(raw) {
  let masked = ''
  let quote = null
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]
    if (quote) {
      if (ch === '\\') { masked += '  '; i++; continue }
      if (ch === quote) { quote = null; masked += ch; continue }
      masked += ' '
      continue
    }
    if (ch === '/' && raw[i + 1] === '/') break
    if (ch === '\\' && raw[i + 1] === '\\') break
    if (ch === '"' || ch === "'") { quote = ch; masked += ch; continue }
    masked += ch
  }
  return { masked, original: raw }
}

/**
 * 提取 Zig 的 `@import("x.zig")` 引用。
 * `@cImport`/`@cInclude` 是 C 头文件桥接，不指向索引内文件，不提取。
 * specifier 保持原样（相对当前文件的路径由解析层换算）。
 * @param {string[]} lines - 代码行。
 * @returns {ImportInfo[]} 引用记录。
 */
function extractZigImports(lines) {
  const result = []
  for (let i = 0; i < lines.length; i++) {
    const { masked, original } = maskZigLine(lines[i])
    const re = /@import\s*\(\s*/g
    let match
    while ((match = re.exec(masked)) !== null) {
      const lit = /^"((?:[^"\\]|\\.)*)"/.exec(original.slice(match.index + match[0].length))
      if (!lit) continue
      const specifier = lit[1].replace(/\\(["\\])/g, '$1')
      result.push({
        specifier,
        line: i + 1,
        kind: 'import',
        relative: specifier.endsWith('.zig'),
        imported: [],
      })
    }
  }
  return result
}

/**
 * 去除 Gleam 行注释（`//`；字符串内的 `//` 不截断）。
 * @param {string} line - 源码行。
 * @returns {string} 去注释后的行。
 */
function stripGleamComment(line) {
  let inString = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (inString) {
      if (ch === '\\') { i++; continue }
      if (ch === '"') inString = false
      continue
    }
    if (ch === '"') { inString = true; continue }
    if (ch === '/' && line[i + 1] === '/') return line.slice(0, i)
  }
  return line
}

/**
 * 提取 Gleam 的 `import package/module` 引用。
 * 支持 `as` 别名与 `.{type Foo, Bar as B}` 未限定导入；模块路径原样
 * 保留，由解析层按 `src/`/`test/` 源根换算为 `.gleam` 文件。
 * @param {string[]} lines - 代码行。
 * @returns {ImportInfo[]} 引用记录。
 */
function extractGleamImports(lines) {
  const result = []
  const re = /^\s*import\s+([a-z][\w]*(?:\/[\w]+)*)(?:\s+as\s+[\w]+)?(?:\s*\.\{([^}]*)\})?/
  for (let i = 0; i < lines.length; i++) {
    let code = stripGleamComment(lines[i])
    if (!/^\s*import\b/.test(code)) continue
    // 未限定导入列表常被格式化到多行：拼接到闭合 `}`（上限 50 行），
    // 起始行号保持不变；后续行不以 import 开头，不会被重复匹配。
    if (code.includes('.{') && !code.includes('}')) {
      const end = Math.min(lines.length, i + 50)
      for (let j = i + 1; j < end; j++) {
        code += ` ${stripGleamComment(lines[j])}`
        if (code.includes('}')) break
      }
    }
    const m = re.exec(code)
    if (!m) continue
    const imported = new Set()
    if (m[2]) {
      for (const part of m[2].split(',')) {
        const name = part.trim().replace(/^type\s+/, '').replace(/\s+as\s+[\w]+$/, '')
        if (name) imported.add(name)
      }
    }
    result.push({
      specifier: m[1],
      line: i + 1,
      kind: 'import',
      relative: true,
      imported: [...imported],
    })
  }
  return result
}

/**
 * 提取 Shell 的 `source` / `.` 引用。
 * 只接受可静态确定的路径：含变量、命令替换、通配符或花括号展开的参数
 * 无法在索引期求值，直接跳过（不猜测）；heredoc/字符串内的伪命令由
 * `shellScan` 屏蔽。
 * @param {string[]} lines - 代码行。
 * @returns {ImportInfo[]} 引用记录。
 */
function extractShellImports(lines) {
  const result = []
  const rows = shellScan(lines)
  const re = /(?:^|[;&|]\s*|\b(?:then|do)\s+)(?:source|\.)\s+/g
  for (let i = 0; i < rows.length; i++) {
    const { code, masked } = rows[i]
    re.lastIndex = 0
    let m
    while ((m = re.exec(masked)) !== null) {
      const rest = code.slice(m.index + m[0].length)
      const arg = /^(?:"([^"]*)"|'([^']*)'|([^\s;|&)]+))/.exec(rest)
      if (!arg) continue
      const specifier = arg[1] ?? arg[2] ?? arg[3] ?? ''
      if (specifier === '' || specifier.startsWith('-')) continue
      if (/[$`*?[\]{}]/.test(specifier)) continue
      result.push({
        specifier,
        line: i + 1,
        kind: 'import',
        relative: true,
        imported: [],
      })
    }
  }
  return result
}

/**
 * 扫描一行 R 代码：返回保留字符串内容的 `code` 与字符串内容替换为空格的
 * `masked`（两者列位置对齐），`#` 注释截断。
 * @param {string} raw - 源码行。
 * @returns {{code:string, masked:string}} 代码行与掩码行。
 */
function rScan(raw) {
  let code = ''
  let masked = ''
  let quote = null
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]
    if (quote) {
      code += ch
      if (ch === '\\' && i + 1 < raw.length) {
        code += raw[i + 1]
        masked += '  '
        i++
        continue
      }
      if (ch === quote) { quote = null; masked += ch; continue }
      masked += ' '
      continue
    }
    if (ch === '#') break
    if (ch === '"' || ch === "'") { quote = ch; code += ch; masked += ch; continue }
    code += ch
    masked += ch
  }
  return { code, masked }
}

/**
 * 提取 R 的 `source("path")` / `sys.source("path")` 引用。
 * 路径必须能静态确定（含变量/反引号的参数跳过）；`library()`/`require()`
 * 指向已安装包，不产生本地文件边。
 * @param {string[]} lines - 代码行。
 * @returns {ImportInfo[]} 引用记录。
 */
function extractRImports(lines) {
  const result = []
  for (let i = 0; i < lines.length; i++) {
    const { code, masked } = rScan(lines[i])
    const re = /\b(?:source|sys\.source)\s*\(\s*(?:file\s*=\s*)?/g
    let m
    while ((m = re.exec(masked)) !== null) {
      const arg = /^(["'])([^"']+)\1/.exec(code.slice(m.index + m[0].length))
      if (!arg) continue
      const specifier = arg[2]
      if (/\$|`/.test(specifier)) continue
      result.push({
        specifier,
        line: i + 1,
        kind: 'import',
        relative: true,
        imported: [],
      })
    }
  }
  return result
}

/**
 * 提取 Julia 的 `include("path")` 引用。
 * 路径必须能静态确定（含 `$` 插值/`joinpath` 的动态调用跳过）；字符串、
 * 行注释与 `#= =#` 块注释内的伪 include 由 `juliaScan` 屏蔽。
 * @param {string[]} lines - 代码行。
 * @returns {ImportInfo[]} 引用记录。
 */
function extractJuliaImports(lines) {
  const result = []
  const rows = juliaScan(lines)
  const re = /\binclude\s*\(\s*/g
  for (let i = 0; i < rows.length; i++) {
    const { code, masked } = rows[i]
    re.lastIndex = 0
    let m
    while ((m = re.exec(masked)) !== null) {
      const arg = /^(["'])([^"']+)\1/.exec(code.slice(m.index + m[0].length))
      if (!arg) continue
      const specifier = arg[2]
      if (/\$|`/.test(specifier)) continue
      result.push({
        specifier,
        line: i + 1,
        kind: 'import',
        relative: true,
        imported: [],
      })
    }
  }
  return result
}

/**
 * 提取 Nim 的 `import` / `from … import` / `include` / `export` 引用。
 * 支持逗号分隔的多模块与引号路径（`include "x.nim"`）；`except`/`as`
 * 子句不影响模块名。字符串/块注释内的伪 import 由 `nimScan` 屏蔽。
 * @param {string[]} lines - 代码行。
 * @returns {ImportInfo[]} 引用记录。
 */
function extractNimImports(lines) {
  const result = []
  const rows = nimScan(lines)
  const re = /^\s*(import|from|include|export)\s+(.*)$/
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]
    const m = re.exec(row.masked)
    if (!m) continue
    const offset = m.index + m[0].length - m[2].length
    let rest = row.code.slice(offset).trim()
    const from = /^([A-Za-z_.][\w./]*)\s+import\b/.exec(rest)
    if (from) {
      rest = from[1]
    } else {
      rest = rest.replace(/\b(?:except|as)\b.*$/, '')
    }
    for (const part of rest.split(',')) {
      let specifier = part.trim()
      if (specifier === '') continue
      if ((specifier.startsWith('"') && specifier.endsWith('"'))
        || (specifier.startsWith("'") && specifier.endsWith("'"))) {
        specifier = specifier.slice(1, -1)
      }
      if (!/^[A-Za-z_.][\w./]*$/.test(specifier)) continue
      result.push({
        specifier,
        line: i + 1,
        kind: 'import',
        relative: specifier.startsWith('.'),
        imported: [],
      })
    }
  }
  return result
}

/**
 * 去除 Elixir 行注释（`#`；`?#` 字符字面量与字符串内的 `#` 不算）。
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
 * 提取 OCaml 的 `open` / `include` 与模块别名（`module M = Foo`）引用。
 * `open! Foo` 与点分子模块（`open Foo.Bar`）取首段模块名；注释/字符串内
 * 的伪引用由 `ocamlScan` 屏蔽；`module M = struct` 不是引用。
 * @param {string[]} lines - 代码行。
 * @returns {ImportInfo[]} 引用记录。
 */
function extractOcamlImports(lines) {
  const result = []
  const masked = ocamlScan(lines)
  /**
   * 登记一条模块引用。
   * @param {string} specifier - 首段模块名（大写开头）。
   * @param {number} line - 行号（1-based）。
   * @returns {void}
   */
  const push = (specifier, line) => {
    result.push({ specifier, line, kind: 'import', relative: false, imported: [specifier] })
  }
  for (let i = 0; i < masked.length; i++) {
    const code = masked[i].trim()
    if (code === '') continue
    const open = /^(?:open|include)!?\s+([A-Z][\w']*)/.exec(code)
    if (open) {
      push(open[1], i + 1)
      continue
    }
    // module M = Foo / module M = Foo.Bar（右侧首段模块名）
    const alias = /^module\s+[A-Z][\w']*\s*=\s*([A-Z][\w']*)(?:\.(?:[A-Z][\w']*))*\s*$/.exec(code)
    if (alias) push(alias[1], i + 1)
  }
  return result
}

/**
 * 提取 Haskell 的 `import` 引用：`import [qualified] [safe] Module`
 * （含 package import `import "pkg" Module`、`as` 别名与 `hiding` 子句）；
 * 注释/pragma 与字符串内的伪 import 由 `haskellScan` 屏蔽。
 * @param {string[]} lines - 代码行。
 * @returns {ImportInfo[]} 引用记录。
 */
function extractHaskellImports(lines) {
  const result = []
  const masked = haskellScan(lines)
  const re = /^import\s+(?:qualified\s+)?(?:safe\s+)?(?:"[^"]+"\s+)?([A-Z][\w.']*)/
  for (let i = 0; i < masked.length; i++) {
    const code = masked[i].trim()
    const m = re.exec(code)
    if (!m) continue
    result.push({
      specifier: m[1],
      line: i + 1,
      kind: 'import',
      relative: false,
      imported: [],
    })
  }
  return result
}

/**
 * 提取 Erlang 的 `-include("…")` 与 `-include_lib("…")` 引用。
 * 路径字符串保留在 code 视图（掩码视图用于屏蔽注释），`include_lib`
 * 的首段应用名由 indexer 在解析时剥离。
 * @param {string[]} lines - 代码行。
 * @returns {ImportInfo[]} 引用记录。
 */
function extractErlangImports(lines) {
  const result = []
  const rows = erlangScan(lines)
  for (let i = 0; i < rows.length; i++) {
    const code = rows[i].code.trim()
    const inc = /^-include\s*\(\s*"([^"]+)"\s*\)/.exec(code)
    if (inc) {
      result.push({ specifier: inc[1], line: i + 1, kind: 'import', relative: true, imported: [] })
      continue
    }
    const lib = /^-include_lib\s*\(\s*"([^"]+)"\s*\)/.exec(code)
    if (lib) {
      result.push({ specifier: lib[1], line: i + 1, kind: 'import', relative: false, imported: [] })
    }
  }
  return result
}

/**
 * 提取 Solidity 的 `import` 引用：`import "./X.sol";`、
 * `import {A} from "./X.sol";`、`import * as X from "…";`；
 * 注释内的伪 import 由 `solidityScan` 截断。
 * @param {string[]} lines - 代码行。
 * @returns {ImportInfo[]} 引用记录。
 */
function extractSolidityImports(lines) {
  const result = []
  const rows = solidityScan(lines)
  for (let i = 0; i < rows.length; i++) {
    const code = rows[i].code.trim()
    if (code === '') continue
    const m = /^import\s+(?:[^'"]*?\sfrom\s+)?['"]([^'"]+)['"]/.exec(code)
    if (!m) continue
    const specifier = m[1]
    result.push({
      specifier,
      line: i + 1,
      kind: 'import',
      relative: specifier.startsWith('.'),
      imported: [],
    })
  }
  return result
}

/**
 * 提取 Clojure `ns` 的 `(:require …)` / `(:use …)` 命名空间引用。
 * 从 `:require` 起按括号深度跟踪到闭合，提取 `[ns.name …]` 与裸
 * `ns.name` 形式；字符串/注释内的伪引用由 `clojureScan` 屏蔽。
 * @param {string[]} lines - 代码行。
 * @returns {ImportInfo[]} 引用记录。
 */
function extractClojureImports(lines) {
  const result = []
  const masked = clojureScan(lines)
  let inRequire = false
  let depth = 0
  for (let i = 0; i < masked.length; i++) {
    let line = masked[i]
    if (!inRequire) {
      const idx = line.search(/:(?:require|use)\b/)
      if (idx < 0) continue
      inRequire = true
      depth = 1
      line = line.slice(idx)
    }
    for (const m of line.matchAll(/\[([a-z][\w.-]*)/g)) {
      result.push({
        specifier: m[1],
        line: i + 1,
        kind: 'import',
        relative: false,
        imported: [],
      })
    }
    for (const ch of line) {
      if (ch === '(' || ch === '[' || ch === '{') depth++
      else if (ch === ')' || ch === ']' || ch === '}') depth--
    }
    if (depth <= 0) {
      inRequire = false
      depth = 0
    }
  }
  return result
}

/**
 * 提取 HCL/Terraform 的 `source = "…"` 引用（module 块的本地模块路径
 * 为主要用途）；相对路径由 indexer 解析到模块目录的代表文件。
 * @param {string[]} lines - 代码行。
 * @returns {ImportInfo[]} 引用记录。
 */
function extractHclImports(lines) {
  const result = []
  const rows = hclScan(lines)
  for (let i = 0; i < rows.length; i++) {
    const code = rows[i].code.trim()
    const m = /^source\s*=\s*"([^"]+)"/.exec(code)
    if (!m) continue
    result.push({
      specifier: m[1],
      line: i + 1,
      kind: 'import',
      relative: m[1].startsWith('.'),
      imported: [],
    })
  }
  return result
}

/**
 * 提取 Groovy 的 `import` / `import static` 引用：静态导入去掉末段成员
 * 名，保留类路径；注释/字符串内的伪 import 由 `groovyScan` 屏蔽。
 * @param {string[]} lines - 代码行。
 * @returns {ImportInfo[]} 引用记录。
 */
function extractGroovyImports(lines) {
  const result = []
  const masked = groovyScan(lines)
  /**
   * 登记一条导入。
   * @param {string} specifier - 点分路径。
   * @param {number} line - 行号。
   * @param {string[]} imported - 导入符号（通配为 `*`，包级通配为空）。
   * @param {Array<{from:string, to:string}>} [aliases] - `as` 别名。
   * @returns {void}
   */
  const push = (specifier, line, imported, aliases = []) => {
    if (!specifier) return
    result.push({
      specifier,
      line,
      kind: 'import',
      relative: false,
      imported,
      ...(aliases.length > 0 ? { aliases } : {}),
    })
  }
  for (let i = 0; i < masked.length; i++) {
    const code = masked[i].trim()
    // import static X.Y.*：类的全部静态成员进入作用域 → 潜在通配引用
    const staticStar = /^import\s+static\s+([\w$]+(?:\.[\w$]+)*)\.\*\s*;?$/.exec(code)
    if (staticStar) {
      push(staticStar[1], i + 1, ['*'])
      continue
    }
    const staticImport = /^import\s+static\s+([\w$]+(?:\.[\w$]+)+)/.exec(code)
    if (staticImport) {
      const parts = staticImport[1].split('.')
      push(parts.slice(0, -1).join('.'), i + 1, [parts[parts.length - 1]])
      continue
    }
    // import a.b.*：包级通配不声称具体类型（保持文件级证据）
    const starImport = /^import\s+([\w$]+(?:\.[\w$]+)*)\.\*\s*;?$/.exec(code)
    if (starImport) {
      push(starImport[1], i + 1, [])
      continue
    }
    const m = /^import\s+(?<path>[\w$]+(?:\.[\w$]+)+)\s*(?:as\s+(?<alias>\w+))?/.exec(code)
    if (!m) continue
    const path = m.groups.path
    const original = path.split('.').pop()
    const alias = m.groups.alias
    const aliases = alias && original && alias !== original ? [{ from: original, to: alias }] : []
    push(path, i + 1, original ? [original] : [], aliases)
  }
  return result
}

/**
 * 提取 PowerShell 的 `using module`、`Import-Module` 与 dot-source
 * （`. ./x.ps1`）路径引用：只登记文件/相对路径形式，纯模块名
 * （如 `Pester`）不建边；注释/字符串内的伪语句由 `powershellScan` 屏蔽。
 * @param {string[]} lines - 代码行。
 * @returns {ImportInfo[]} 引用记录。
 */
function extractPowershellImports(lines) {
  const result = []
  const { code } = powershellScan(lines)
  /**
   * 从语句剩余部分取第一个路径 token（去引号）。
   * @param {string} rest - 路径起始的剩余文本。
   * @returns {string} 路径文本。
   */
  const firstToken = (rest) => {
    const quoted = /^(["'])(.+?)\1/.exec(rest.trim())
    if (quoted) return quoted[2]
    return rest.trim().split(/\s+/)[0] ?? ''
  }
  for (let i = 0; i < code.length; i++) {
    const line = code[i].trim()
    /** @type {string|null} */
    let rawPath = null
    const usingModule = /^using\s+module\s+(.+)$/i.exec(line)
    if (usingModule) rawPath = firstToken(usingModule[1])
    if (rawPath === null) {
      const importModule = /^Import-Module\s+(?:-Name\s+)?(.+)$/i.exec(line)
      if (importModule) rawPath = firstToken(importModule[1])
    }
    if (rawPath === null) {
      const dotSource = /^\.\s+(.+)$/.exec(line)
      if (dotSource) rawPath = firstToken(dotSource[1])
    }
    if (rawPath === null) continue
    // 纯模块名（无路径分隔符、无脚本后缀）指向已安装模块，不建边
    if (!rawPath.startsWith('.') && !rawPath.includes('/') && !rawPath.includes('\\')
      && !/\.(?:ps1|psm1|psd1)$/i.test(rawPath)) continue
    result.push({ specifier: rawPath, line: i + 1, kind: 'import', relative: true, imported: [] })
  }
  return result
}

/**
 * 提取 Fortran 的 `use <module>` 引用：支持 `use :: name`、
 * `use name, only: …` 与 `use, non_intrinsic :: name`；
 * `use, intrinsic :: …`（标准库内建模块）不建边。
 * @param {string[]} lines - 代码行。
 * @returns {ImportInfo[]} 引用记录。
 */
function extractFortranImports(lines) {
  const result = []
  const masked = fortranScan(lines)
  for (let i = 0; i < masked.length; i++) {
    const code = masked[i].trim()
    const m = /^use\s*(?:,\s*([A-Za-z_]\w*)\s*)?(?:::)?\s*([A-Za-z_]\w*)/i.exec(code)
    if (!m) continue
    if ((m[1] ?? '').toLowerCase() === 'intrinsic') continue
    result.push({ specifier: m[2], line: i + 1, kind: 'import', relative: false, imported: [] })
  }
  return result
}

/** Perl 编译指示（pragma）与标准库开关——不作为模块依赖记录。 */
const PERL_PRAGMAS = new Set([
  'strict', 'warnings', 'utf8', 'vars', 'lib', 'feature', 'experimental',
  'bytes', 'integer', 'less', 'locale', 'overload', 'overloading', 're',
  'sigtrap', 'subs', 'open', 'bigint', 'bignum', 'bigrat', 'blib',
  'diagnostics', 'constant', 'parent', 'base', 'mro', 'sort', 'autodie',
  'fields', 'if', 'threads', 'attributes', 'charnames', 'version', 'vars',
])

/**
 * 解析 `use parent`/`use base` 参数里的父类名（引号列表与 qw// 两种形态）。
 * @param {string} text - 参数原文（正则第 1 组）。
 * @returns {Set<string>} 父类名集合。
 */
function perlParentBaseNames(text) {
  const names = new Set()
  for (const m of text.matchAll(/['"]([A-Za-z_]\w*(?:::\w+)*)['"]/g)) names.add(m[1])
  const qw = /\bqw\s*[({[]([^)}\]]*)[)}\]]/.exec(text)
  if (qw) {
    for (const token of qw[1].split(/\s+/)) {
      if (/^[A-Za-z_]\w*(?:::\w+)*$/.test(token)) names.add(token)
    }
  }
  return names
}

/**
 * Perl 普通行：相对 require（`. 前缀或含 /`）记 require，
 * `use/require Module` 记 import（跳过版本号与 pragma），其余返回 null。
 * @param {string} line - 屏蔽后的代码行。
 * @param {string} codeLine - 原始代码行（未屏蔽，用于取字符串字面量）。
 * @param {number} lineNo - 行号（1-based）。
 * @returns {ImportInfo|null} 引用记录；不匹配时 null。
 */
function perlModuleRecord(line, codeLine, lineNo) {
  const relRequire = /^require\s+(['"])(.+?)\1/.exec(codeLine)
  if (relRequire && (relRequire[2].startsWith('.') || relRequire[2].includes('/'))) {
    return { specifier: relRequire[2], line: lineNo, kind: 'require', relative: true, imported: [] }
  }
  const moduleRef = /^(?:use|require)\s+([A-Za-z_]\w*(?:::\w+)*)/.exec(line)
  if (!moduleRef) return null
  const name = moduleRef[1]
  if (/^v\d/i.test(name) || PERL_PRAGMAS.has(name)) return null
  return { specifier: name, line: lineNo, kind: 'import', relative: false, imported: [] }
}

/**
 * 提取 Perl 的 use/require：`use parent|base` 的父类列表、相对 require
 * 与模块名引用（版本号与 pragma 跳过）。
 * @param {string[]} lines - 代码行。
 * @returns {ImportInfo[]} 引用记录。
 */
function extractPerlImports(lines) {
  const result = []
  const { code, masked } = perlScan(lines)
  for (let i = 0; i < masked.length; i++) {
    const line = masked[i].trim()
    if (line === '') continue
    const parentUse = /^(?:use|require)\s+(?:parent|base)\b(.*)$/.exec(line)
    if (parentUse) {
      const args = /^(?:use|require)\s+(?:parent|base)\b(.*)$/.exec(code[i].trim())
      const text = args ? args[1] : ''
      for (const name of perlParentBaseNames(text)) {
        result.push({ specifier: name, line: i + 1, kind: 'import', relative: false, imported: [] })
      }
      continue
    }
    const record = perlModuleRecord(line, code[i].trim(), i + 1)
    if (record) result.push(record)
  }
  return result
}

/**
 * 提取 Object Pascal 的 `uses` 单元引用：支持跨行列表与
 * `Unit in 'path.pas'` 显式路径（路径形式优先交给 indexer 解析）；
 * 注释/字符串内的伪 uses 由 `pascalScan` 屏蔽。
 * @param {string[]} lines - 代码行。
 * @returns {ImportInfo[]} 引用记录。
 */
function extractPascalImports(lines) {
  const result = []
  const { code, masked } = pascalScan(lines)
  for (let i = 0; i < masked.length; i++) {
    if (!/^uses\b/i.test(masked[i].trim())) continue
    const parts = []
    let j = i
    let terminated = false
    while (j < masked.length) {
      parts.push(code[j])
      if (masked[j].includes(';')) { terminated = true; break }
      j++
    }
    if (!terminated) continue
    const text = parts.join(' ').replace(/^uses\b/i, '')
    const itemRe = /([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)(?:\s+in\s+(['"])([^'"]*)\2)?/g
    let m
    while ((m = itemRe.exec(text)) !== null) {
      if (m[3]) {
        result.push({ specifier: m[3], line: i + 1, kind: 'import', relative: true, imported: [m[1]] })
      } else if (m[1] && !/^in$/i.test(m[1])) {
        result.push({ specifier: m[1], line: i + 1, kind: 'import', relative: false, imported: [] })
      }
    }
    i = j
  }
  return result
}

/**
 * 提取 Nix 的文件引用：`import ./x.nix`、`callPackage ./pkg.nix` 与
 * `builtins.readFile|readDir|path ./x`；只登记相对路径，`<nixpkgs>`
 * 等搜索路径不建边。
 * @param {string[]} lines - 代码行。
 * @returns {ImportInfo[]} 引用记录。
 */
function extractNixImports(lines) {
  const result = []
  const masked = nixScan(lines)
  const patterns = [
    /\bimport\s+(\.\.?\/[^\s;()]+)/g,
    /\bcallPackage\s+(\.\.?\/[^\s;()]+)/g,
    /\bbuiltins\.(?:readFile|readDir|path)\s+(\.\.?\/[^\s;()]+)/g,
  ]
  for (let i = 0; i < masked.length; i++) {
    const seen = new Set()
    for (const re of patterns) {
      re.lastIndex = 0
      let m
      while ((m = re.exec(masked[i])) !== null) {
        const specifier = m[1].replace(/[),;]+$/, '')
        if (!specifier || seen.has(specifier)) continue
        seen.add(specifier)
        result.push({ specifier, line: i + 1, kind: 'import', relative: true, imported: [] })
      }
    }
  }
  return result
}

/**
 * 提取 Visual Basic .NET 的 `Imports`（含别名）与 `Inherits`/`Implements`
 * 点分引用；注释与字符串内的伪语句由 `vbnetScan` 屏蔽。
 * @param {string[]} lines - 代码行。
 * @returns {ImportInfo[]} 引用记录。
 */
function extractVbnetImports(lines) {
  const result = []
  const masked = vbnetScan(lines)
  for (let i = 0; i < masked.length; i++) {
    const line = masked[i].trim()
    const imports = /^Imports\s+(?:([A-Za-z_]\w*)\s*=\s*)?([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)/i.exec(line)
    if (imports) {
      result.push({
        specifier: imports[2],
        line: i + 1,
        kind: 'import',
        relative: false,
        imported: [imports[2].split('.').pop()],
      })
      continue
    }
    const inherits = /^(?:Inherits|Implements)\s+([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)/i.exec(line)
    if (inherits) {
      result.push({
        specifier: inherits[1],
        line: i + 1,
        kind: 'import',
        relative: false,
        imported: [inherits[1].split('.').pop()],
      })
    }
  }
  return result
}

/**
 * 提取 Tcl 的 `source` 脚本引用：只登记相对路径或 `.tcl` 文件；
 * `source [file join …]` 等动态形式与注释/字符串内的伪语句跳过。
 * @param {string[]} lines - 代码行。
 * @returns {ImportInfo[]} 引用记录。
 */
function extractTclImports(lines) {
  const result = []
  const masked = tclScan(lines)
  for (let i = 0; i < masked.length; i++) {
    const m = /^source\s+((?:\.\.?\/)?[^\s;]+\.tcl|\.\.?\/[^\s;]+)/.exec(masked[i].trim())
    if (!m) continue
    const specifier = m[1].replace(/[;]+$/, '')
    result.push({ specifier, line: i + 1, kind: 'require', relative: true, imported: [] })
  }
  return result
}

/**
 * 提取 F# 的 `open` 引用：支持 `open Foo.Bar` 与 `open type Foo.Bar`；
 * 注释与字符串内的伪语句由 `fsharpScan` 屏蔽。
 * @param {string[]} lines - 代码行。
 * @returns {ImportInfo[]} 引用记录。
 */
function extractFsharpImports(lines) {
  const result = []
  const masked = fsharpScan(lines)
  for (let i = 0; i < masked.length; i++) {
    const m = /^open\s+(?:type\s+)?([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)/.exec(masked[i].trim())
    if (!m) continue
    result.push({
      specifier: m[1],
      line: i + 1,
      kind: 'import',
      relative: false,
      imported: [m[1].split('.').pop()],
    })
  }
  return result
}

/**
 * 提取 Elixir 的 alias/import/require/use 引用。
 * - `alias MyApp.{Repo, Mailer}` 展开为多条；
 * - `alias Foo, as: Bar` 仍指向 Foo；
 * - `__MODULE__` 前缀、`:atom` 与 `unquote(...)` 等无法静态定位的形式跳过。
 * @param {string[]} lines - 代码行。
 * @returns {ImportInfo[]} 引用记录。
 */
function extractElixirImports(lines) {
  const result = []
  /**
   * 登记一条模块引用。
   * @param {string} specifier - 点分模块名（如 MyApp.Repo）。
   * @param {number} line - 行号。
   * @returns {void}
   */
  const push = (specifier, line) => {
    if (!/^[A-Z][\w.]*$/.test(specifier)) return
    result.push({
      specifier,
      line,
      kind: 'import',
      relative: false,
      imported: [specifier.split('.').pop()],
    })
  }
  for (let i = 0; i < lines.length; i++) {
    const code = stripElixirComment(lines[i]).trim()
    const grouped = /^(alias|import|require|use)\s+([A-Z][\w.]*)\.\{([^}]*)\}/.exec(code)
    if (grouped) {
      for (const part of grouped[3].split(',')) {
        const name = part.trim().replace(/\s+as:\s+\w+$/, '')
        if (name) push(`${grouped[2]}.${name}`, i + 1)
      }
      continue
    }
    const m = /^(alias|import|require|use)\s+([A-Z][\w.]*)/.exec(code)
    if (m) push(m[2], i + 1)
  }
  return result
}

/**
 * 提取 Dart 的 import/export/part 引用。
 *
 * `part 'x.dart';` 不是导入而是"并入当前库"：part 文件内的声明属于主库
 * 命名空间，主库对外导入时可见。这里记为独立形态 `kind: 'part'` 且不
 * 声称符号引用；再导出解析把主库文件视作星号 barrel（见 reexports.js）。
 * `part of 'x.dart';` 是 part 文件内的反向声明，不产生引用边（避免同一
 * 库的主文件/part 文件互指形成伪循环）。
 * @param {string[]} lines - 代码行。
 * @returns {ImportInfo[]} 引用记录。
 */
function extractDartImports(lines) {
  const result = []
  const re = /^\s*(import|export|part)\s+['"]([^'"]+)['"](?<tail>[^;]*)/
  for (let i = 0; i < lines.length; i++) {
    const m = re.exec(lines[i])
    if (!m) continue
    const specifier = m[2]
    // dart:/package: 是外部或 SDK 引用；相对/裸 .dart 才尝试本地解析
    const relative = !/^[a-z][a-z0-9+.-]*:/i.test(specifier) && specifier.endsWith('.dart')
    const tail = m.groups?.tail ?? ''
    /**
     * 解析逗号分隔的 show/hide 名单。
     * @param {string} keyword - `show` 或 `hide`。
     * @returns {string[]} 名单。
     */
    const combinator = (keyword) => {
      const found = new RegExp(`\\b${keyword}\\s+([^;]+)`).exec(tail)
      if (!found) return []
      return found[1].split(',').map(part => part.trim().replace(/\s+.*$/, '')).filter(Boolean)
    }
    const showNames = combinator('show')
    const hideNames = combinator('hide')
    let imported = []
    let hidden
    if (m[1] === 'part') {
      imported = [] // part 是同一编译单元，不是导入
    } else if (showNames.length > 0) {
      const hiddenSet = new Set(hideNames)
      imported = showNames.filter(name => !hiddenSet.has(name))
    } else if (hideNames.length > 0) {
      if (m[1] === 'import') {
        // `hide` 不改变"可能引用任意符号"的性质，排除名交给引用/使用点侧过滤
        imported = ['*']
        hidden = hideNames
      }
      // export + hide：再导出链不支持排除名，保守不声称（imported 为空）
    } else {
      // 无组合子：整个库进入当前作用域（export 时即星号再导出）
      imported = ['*']
    }
    result.push({
      specifier,
      line: i + 1,
      kind: m[1] === 'part' ? 'part' : (m[1] === 'export' ? 'export-from' : 'import'),
      relative,
      imported,
      ...(hidden && hidden.length > 0 ? { hidden } : {}),
    })
  }
  return result
}

/**
 * 提取 Ada 依赖：`with A, B.C;`、`limited with`、`private with`。
 *
 * `use` 是可见性指令而非导入（合法代码必先 `with`），不建边；generic
 * 形式参数（`with procedure P;`、`with function F ...;`）不是单元依赖，
 * 按首关键字排除。单元名保持原始大小写，解析时统一小写。
 * @param {string[]} lines - 代码行。
 * @returns {ImportInfo[]} 引用记录。
 */
function extractAdaImports(lines) {
  const result = []
  const { masked } = adaScan(lines)
  for (let i = 0; i < masked.length; i++) {
    const m = /^\s*(?:limited\s+|private\s+)?with\s+([^;]+)/i.exec(masked[i])
    if (!m) continue
    for (const part of m[1].split(',')) {
      const name = part.trim()
      if (!name) continue
      if (/^(procedure|function|package|type)\b/i.test(name)) continue
      if (!/^[A-Za-z][\w.]*$/.test(name)) continue
      result.push({ specifier: name, line: i + 1, kind: 'import', relative: false, imported: [] })
    }
  }
  return result
}

/**
 * 提取 Verilog/SystemVerilog 依赖：`` `include "…" ``/`` `include <…> ``
 * 与 SystemVerilog 的 `import pkg::*;` / `import pkg::sym;`。
 *
 * 注释与字符串按 `verilogScan` 屏蔽：注释里的伪 include/import 不产生
 * 引用，而 include 的路径字符串保留在 `code` 视图里。`` `include `` 记为
 * `require`（文件包含；引号形式标记为相对，先查引用方目录，尖括号形式
 * 只经 include 根查找）；`import` 的 specifier 是包名，由索引器按
 * 包/容器名映射解析。
 * @param {string[]} lines - 代码行。
 * @returns {ImportInfo[]} 引用记录。
 */
function extractVerilogImports(lines) {
  const { code } = verilogScan(lines)
  const result = []
  for (let i = 0; i < code.length; i++) {
    const include = /^\s*`include\s*(?:<(?<angle>[^>]+)>|"(?<quote>[^"]+)")/.exec(code[i])
    if (include) {
      result.push({
        specifier: include.groups.quote ?? include.groups.angle,
        line: i + 1,
        kind: 'require',
        relative: include.groups.quote !== undefined,
        imported: [],
      })
      continue
    }
    const imports = /^\s*import\s+(?<body>[^;]+);/.exec(code[i])
    if (!imports) continue
    for (const part of imports.groups.body.split(',')) {
      const m = /^\s*([A-Za-z_]\w*)\s*::\s*(?:\*|([A-Za-z_]\w*))/.exec(part)
      if (!m) continue
      result.push({
        specifier: m[1],
        line: i + 1,
        kind: 'import',
        relative: false,
        imported: m[2] ? [m[2]] : [],
      })
    }
  }
  return result
}

/**
 * 提取 Objective-C 的 `#import` / `#include`：引号形式标记为相对
 * （先查引用文件目录），尖括号形式只经 include 根查找。`@import Module;`
 * 是模块导入而非文件路径，不建边。
 * @param {string[]} lines - 代码行。
 * @returns {ImportInfo[]} 引用记录。
 */
function extractObjcImports(lines) {
  const { code } = objcScan(lines)
  const result = []
  for (let i = 0; i < code.length; i++) {
    const m = /^\s*#\s*(?:import|include)\s*(?:<(?<angle>[^>]+)>|"(?<quote>[^"]+)")/.exec(code[i])
    if (!m) continue
    result.push({
      specifier: m.groups.quote ?? m.groups.angle,
      line: i + 1,
      kind: 'import',
      relative: m.groups.quote !== undefined,
      imported: [],
    })
  }
  return result
}

/**
 * 去除 GDScript 行注释（字符串感知，含三引号），保留字符串内容。
 * @param {string[]} lines - 源码行。
 * @returns {string[]} 去注释后的行。
 */
function stripGdscriptComments(lines) {
  const out = []
  /** @type {string|null} 当前字符串定界符。 */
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
          line += raw.slice(i, i + 2)
          i += 2
          continue
        }
        line += raw[i]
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
 * 提取 GDScript 的 `preload("…")` / `load("…")` 与 `extends "…"` 路径引用。
 * `res://` 由索引器解析为项目根相对路径；`user://` 与绝对路径不建边。
 * @param {string[]} lines - 代码行。
 * @returns {ImportInfo[]} 引用记录。
 */
function extractGdscriptImports(lines) {
  const result = []
  const codeLines = stripGdscriptComments(lines)
  for (let i = 0; i < codeLines.length; i++) {
    const re = /\b(?:preload|load)\s*\(\s*(['"])(?<path>[^'"]+)\1\s*\)/g
    let match
    while ((match = re.exec(codeLines[i])) !== null) {
      result.push({
        specifier: match.groups.path,
        line: i + 1,
        kind: 'import',
        relative: true,
        imported: [],
      })
    }
    const ext = /\bextends\s+(['"])(?<path>[^'"]+)\1/.exec(codeLines[i])
    if (ext) {
      result.push({
        specifier: ext.groups.path,
        line: i + 1,
        kind: 'import',
        relative: true,
        imported: [],
      })
    } else {
      // `extends Base`：全局类名引用，由索引器按 `class_name` 映射解析；
      // 内置类型（Node2D 等）解析失败自然不建边
      const extClass = /\bextends\s+(?<name>[A-Za-z_]\w*)\b/.exec(codeLines[i])
      if (extClass) {
        result.push({
          specifier: extClass.groups.name,
          line: i + 1,
          kind: 'extends-class',
          relative: false,
          imported: [extClass.groups.name],
        })
      }
    }
  }
  return result
}

/** 把源码按 CRLF/CR 归一后切成行（各语言导入提取器共用）。 */
const importLinesOf = (code) => code.replace(/\r\n?/g, '\n').split('\n')

/**
 * 语言 → 导入提取器表（v0.339 自 extractImports 的 if 链抽出；每语言至多一条，
 * vue/svelte、verilog/systemverilog、c/cpp 共用提取器；未登记语言返回空）。
 * @typedef {(code:string) => Array<object>} ImportExtractor
 */
const IMPORT_EXTRACTORS = {
  vue: (code) => extractJsImports(importLinesOf(scriptBlockText(code))),
  svelte: (code) => extractJsImports(importLinesOf(scriptBlockText(code))),
  astro: (code) => extractJsImports(importLinesOf(astroBlockText(code))),
  python: (code) => extractPythonImports(importLinesOf(code)),
  javascript: (code) => extractJsImports(importLinesOf(code)),
  typescript: (code) => extractJsImports(importLinesOf(code)),
  go: (code) => extractGoImports(importLinesOf(code)),
  rust: (code) => extractRustImports(importLinesOf(code)),
  java: (code) => extractJavaImports(importLinesOf(code)),
  csharp: (code) => extractCSharpImports(importLinesOf(code)),
  kotlin: (code) => extractKotlinImports(importLinesOf(code)),
  php: (code) => extractPhpImports(importLinesOf(code)),
  ruby: (code) => extractRubyImports(importLinesOf(code)),
  swift: (code) => extractSwiftImports(importLinesOf(code)),
  scala: (code) => extractScalaImports(importLinesOf(code)),
  dart: (code) => extractDartImports(importLinesOf(code)),
  gdscript: (code) => extractGdscriptImports(importLinesOf(code)),
  elixir: (code) => extractElixirImports(importLinesOf(code)),
  lua: (code) => extractLuaImports(importLinesOf(code)),
  zig: (code) => extractZigImports(importLinesOf(code)),
  gleam: (code) => extractGleamImports(importLinesOf(code)),
  shell: (code) => extractShellImports(importLinesOf(code)),
  r: (code) => extractRImports(importLinesOf(code)),
  julia: (code) => extractJuliaImports(importLinesOf(code)),
  nim: (code) => extractNimImports(importLinesOf(code)),
  ocaml: (code) => extractOcamlImports(importLinesOf(code)),
  haskell: (code) => extractHaskellImports(importLinesOf(code)),
  erlang: (code) => extractErlangImports(importLinesOf(code)),
  solidity: (code) => extractSolidityImports(importLinesOf(code)),
  clojure: (code) => extractClojureImports(importLinesOf(code)),
  hcl: (code) => extractHclImports(importLinesOf(code)),
  groovy: (code) => extractGroovyImports(importLinesOf(code)),
  powershell: (code) => extractPowershellImports(importLinesOf(code)),
  fortran: (code) => extractFortranImports(importLinesOf(code)),
  perl: (code) => extractPerlImports(importLinesOf(code)),
  pascal: (code) => extractPascalImports(importLinesOf(code)),
  nix: (code) => extractNixImports(importLinesOf(code)),
  vbnet: (code) => extractVbnetImports(importLinesOf(code)),
  tcl: (code) => extractTclImports(importLinesOf(code)),
  fsharp: (code) => extractFsharpImports(importLinesOf(code)),
  ada: (code) => extractAdaImports(importLinesOf(code)),
  verilog: (code) => extractVerilogImports(importLinesOf(code)),
  systemverilog: (code) => extractVerilogImports(importLinesOf(code)),
  objc: (code) => extractObjcImports(importLinesOf(code)),
  c: (code) => extractCppImports(importLinesOf(code)),
  cpp: (code) => extractCppImports(importLinesOf(code)),
}

/**
 * 按语言提取源码的 import 清单（副作用导入与具名导入符号）。
 * @param {string} code - 源码文本。
 * @param {string} lang - 语言标识。
 * @returns {Array<object>} 导入记录数组；未知语言或空文本返回空数组。
 */
export function extractImports(code, lang) {
  if (typeof code !== 'string' || code.length === 0) return []
  const extractor = IMPORT_EXTRACTORS[lang]
  return extractor ? extractor(code) : []
}
