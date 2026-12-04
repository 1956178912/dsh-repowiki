/**
 * 单文件组件脚本提取的边缘分支：scriptBlockText 的开闭合同行/跨行、
 * CRLF 归一与非法入参；astroBlockText 的 frontmatter 闭合/未闭合、
 * 全空白首部、跳过区域与 script 块交互。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { scriptBlockText, astroBlockText } from '../src/sfc.js'

test('scriptBlockText：非法入参与空串返回空串', () => {
  assert.equal(scriptBlockText(''), '')
  assert.equal(scriptBlockText(/** @type {any} */ (42)), '')
  assert.equal(scriptBlockText(null), '')
})

test('scriptBlockText：开闭合同行保持行号对齐', () => {
  const text = [
    '<template><p>hi</p></template>',
    '<script>const x = 1</script>',
    '<style>p { color: red }</style>',
  ].join('\n')
  assert.deepEqual(scriptBlockText(text).split('\n'), ['', 'const x = 1', ''])
})

test('scriptBlockText：跨行 script 块按行保留', () => {
  const text = [
    'a',
    '<script>',
    'const x = 1',
    'const y = 2',
    '</script>',
    'b',
  ].join('\n')
  assert.deepEqual(scriptBlockText(text).split('\n'), ['', '', 'const x = 1', 'const y = 2', '', ''])
})

test('scriptBlockText：同行开标签带属性且部分内容同行', () => {
  const text = '<script setup lang="ts">const a = 1\nconst b = 2\n</script>\ntail'
  assert.deepEqual(scriptBlockText(text).split('\n'), ['const a = 1', 'const b = 2', '', ''])
})

test('scriptBlockText：CRLF 与 CR 换行归一为 LF 且行数不变', () => {
  const text = '<template>tpl</template>\r\n<script>let v = 1</script>\r\n<style>s</style>\rafter'
  // 块外行（含 style 与末尾文本）一律为空行，行数与源文件一致
  assert.deepEqual(scriptBlockText(text).split('\n'), ['', 'let v = 1', '', ''])
})

test('scriptBlockText：大写标签与未闭合块延伸到文件尾', () => {
  const upper = '<SCRIPT>const big = 1</SCRIPT>\ntail'
  assert.deepEqual(scriptBlockText(upper).split('\n'), ['const big = 1', ''])
  const unclosed = 'x\n<script>\nconst z = 3'
  assert.deepEqual(scriptBlockText(unclosed).split('\n'), ['', '', 'const z = 3'])
})

test('astroBlockText：frontmatter 正常闭合，模板与样式不提取', () => {
  const code = [
    '---',
    'const greeting = "hi"',
    '---',
    '<div>{greeting}</div>',
    '<style>div { }</style>',
  ].join('\n')
  assert.deepEqual(astroBlockText(code).split('\n'), ['', 'const greeting = "hi"', '', '', ''])
})

test('astroBlockText：frontmatter 未闭合保守延伸到文件尾', () => {
  const code = '---\nconst a = 1\nconst b = 2'
  assert.deepEqual(astroBlockText(code).split('\n'), ['', 'const a = 1', 'const b = 2'])
})

test('astroBlockText：无 frontmatter 时仅提取 script 块', () => {
  const code = [
    '<div>template</div>',
    '<script>const s = 1</script>',
    'plain text',
  ].join('\n')
  assert.deepEqual(astroBlockText(code).split('\n'), ['', 'const s = 1', ''])
})

test('astroBlockText：首行空白不视为 frontmatter 起点', () => {
  const code = '\n\n<p>not frontmatter</p>\n<script>const t = 1</script>'
  assert.deepEqual(astroBlockText(code).split('\n'), ['', '', '', 'const t = 1'])
})

test('astroBlockText：全空白文件不误判 frontmatter', () => {
  assert.equal(astroBlockText('   \n\t\n  '), '\n\n')
  assert.equal(astroBlockText(''), '')
  assert.equal(astroBlockText(/** @type {any} */ ({})), '')
})

test('astroBlockText：frontmatter 内的字符串不会被 script 块误处理', () => {
  // frontmatter 区域整体跳过 astroScriptBlocks，字符串里的标签不当作边界
  const code = [
    '---',
    "const s = '</script>'",
    '---',
    '<div>ok</div>',
  ].join('\n')
  assert.deepEqual(astroBlockText(code).split('\n'), ['', "const s = '</script>'", '', ''])
})

test('astroBlockText：frontmatter 之后的多行 script 块', () => {
  const code = [
    '---',
    'export const front = 1',
    '---',
    '<script>',
    'const inner = 2',
    '</script>',
  ].join('\n')
  assert.deepEqual(astroBlockText(code).split('\n'), ['', 'export const front = 1', '', '', 'const inner = 2', ''])
})
