/**
 * 引用内容指纹的边缘输入：null 文本与非整数行号。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { citationLineSlice, citationDigest } from '../src/citation-digest.js'
import { digestText } from '../src/util.js'

test('citationLineSlice：null 文本与非整数行号都判非法', () => {
  const text = 'a\nb\nc\n'
  assert.equal(citationLineSlice(/** @type {any} */ (null), 1), null, 'null 文本判非法')
  assert.equal(citationLineSlice(text, /** @type {any} */ ('2'), 2), null, '字符串行号判非法')
  assert.equal(citationLineSlice(text, 1.5), null, '小数起始行判非法')
  assert.equal(citationLineSlice(text, 2, 2.5), 'b', '小数结束行回退为起始行')
  assert.equal(citationLineSlice(text, 2, undefined), 'b', '缺省结束行取起始行')
})

test('citationDigest：null 文本与非法起始行', () => {
  const text = 'a\nb\n'
  assert.equal(citationDigest(/** @type {any} */ (null)), digestText(''), 'null 文本按空串取全文指纹')
  assert.equal(citationDigest(text, /** @type {any} */ ('x')), digestText(text), '非整数起始行回退为全文指纹')
})
