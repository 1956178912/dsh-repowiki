// @ts-check
/**
 * 提取单文件组件的脚本块内容，保持行号对齐。
 * @param {string} code - `.vue` / `.svelte` 源文本。
 * @returns {string} 仅含脚本块内容的文本（块外为空行）。
 */
export function scriptBlockText(code) {
  if (typeof code !== 'string' || code.length === 0) return ''
  const lines = code.replace(/\r\n?/g, '\n').split('\n')
  /** @type {string[]} */
  const out = []
  let inScript = false
  for (const line of lines) {
    if (!inScript) {
      const open = /<script\b[^>]*>/i.exec(line)
      if (!open) {
        out.push('') // 块外（含 template/style）不参与脚本解析
        continue
      }
      inScript = true
      const rest = line.slice(open.index + open[0].length)
      const close = /<\/script>/i.exec(rest)
      if (close) {
        out.push(rest.slice(0, close.index))
        inScript = false
      } else {
        out.push(rest)
      }
      continue
    }
    const close = /<\/script>/i.exec(line)
    if (close) {
      out.push(line.slice(0, close.index))
      inScript = false
    } else {
      out.push(line)
    }
  }
  return out.join('\n')
}

/**
 * 提取 Astro frontmatter 区域并把其内部行复制到输出（保持行号）。
 * 未闭合的 frontmatter 保守延伸到文件尾。
 * @param {string[]} lines - 已规范换行的行数组。
 * @param {string[]} out - 与 lines 等长的输出数组（块外保持空行）。
 * @returns {{frontStart:number, frontEnd:number}} frontmatter 起止行；
 *   无 frontmatter 时均为 -1。
 */
function astroFrontmatter(lines, out) {
  let frontStart = -1
  let frontEnd = -1
  let first = 0
  while (first < lines.length && lines[first].trim() === '') first++
  if (lines[first]?.trim() === '---') {
    frontStart = first
    for (let i = first + 1; i < lines.length; i++) {
      if (lines[i].trim() === '---') {
        frontEnd = i
        break
      }
      out[i] = lines[i]
    }
    if (frontEnd < 0) frontEnd = lines.length // 未闭合：保守延伸到文件尾
  }
  return { frontStart, frontEnd }
}

/**
 * 提取 `<script>` 块到输出（保持行号），跳过 frontmatter 区域。
 * @param {string[]} lines - 已规范换行的行数组。
 * @param {string[]} out - 与 lines 等长的输出数组（块外保持空行）。
 * @param {number} frontStart - frontmatter 起始行（-1 表示无）。
 * @param {number} frontEnd - frontmatter 结束行（-1 表示无）。
 * @returns {void}
 */
function astroScriptBlocks(lines, out, frontStart, frontEnd) {
  let inScript = false
  for (let i = 0; i < lines.length; i++) {
    // frontmatter 区域已经按脚本处理，避免字符串里的 <script> 干扰
    if (i >= frontStart && i <= frontEnd) continue
    if (!inScript) {
      const open = /<script\b[^>]*>/i.exec(lines[i])
      if (!open) continue
      inScript = true
      const rest = lines[i].slice(open.index + open[0].length)
      const close = /<\/script>/i.exec(rest)
      if (close) {
        out[i] = rest.slice(0, close.index)
        inScript = false
      } else {
        out[i] = rest
      }
      continue
    }
    const close = /<\/script>/i.exec(lines[i])
    if (close) {
      out[i] = lines[i].slice(0, close.index)
      inScript = false
    } else {
      out[i] = lines[i]
    }
  }
}

/**
 * 提取 Astro 组件的脚本区（frontmatter 与 `<script>` 块），保持行号对齐。
 *
 * frontmatter 是文件开头首个非空行 `---` 到下一个独立 `---` 之间的
 * TS/JS；未闭合时按到文件尾处理（保守，不会把模板误当脚本）。模板与
 * `<style>` 不产生符号或依赖边。
 * @param {string} code - `.astro` 源文本。
 * @returns {string} 仅含 frontmatter 与 `<script>` 块内容的文本（其余为空行）。
 */
export function astroBlockText(code) {
  if (typeof code !== 'string' || code.length === 0) return ''
  const lines = code.replace(/\r\n?/g, '\n').split('\n')
  /** @type {string[]} */
  const out = lines.map(() => '')
  const { frontStart, frontEnd } = astroFrontmatter(lines, out)
  astroScriptBlocks(lines, out, frontStart, frontEnd)
  return out.join('\n')
}
