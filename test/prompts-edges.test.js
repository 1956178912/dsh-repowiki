/**
 * prompt 构造的边缘分支：上下文过滤、project 行组合、cycle 缺字段、
 * fenceLang 的非字符串与别名。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { extractPrompt, generatePrompt, fenceLang } from '../src/prompts.js'

const plainFile = { path: 'src/a.ts', lang: 'typescript', source: 'x', symbols: [], truncated: false }

test('extractPrompt：technologies 过滤非字符串与空串', () => {
  const p = extractPrompt(plainFile, 'en', {
    projectName: 'demo',
    technologies: ['React', '', 42, null, 'Go'],
  })
  assert.match(p, /Project: demo \(React, Go\)/)
})

test('extractPrompt：modules 过滤非法条目，全非法时省略 Modules 行', () => {
  const p = extractPrompt(plainFile, 'en', { modules: ['src', '', 42, 'src/tools'] })
  assert.match(p, /Modules: src, src\/tools — use these exact module paths/)
  const none = extractPrompt(plainFile, 'en', { modules: ['', 42, null] })
  assert.doesNotMatch(none, /Modules:/)
})

test('extractPrompt：projectName 无技术栈时项目行不带括号', () => {
  const p = extractPrompt(plainFile, 'en', { projectName: 'solo', technologies: [] })
  assert.match(p, /^Project: solo$/m)
  assert.doesNotMatch(p, /^Project: .*\(/m)
})

test('generatePrompt：cycle 缺 files 键时只给剩余计数', () => {
  const p = generatePrompt([], { technologies: [] }, 'en', [], [], [
    { size: 3 },
  ])
  assert.match(p, /Import cycles detected in the index \(1\):/)
  // files 缺省 → shown 为空、hidden = size
  assert.match(p, /^- {2}\(\+3 more\)$/m)
})

test('generatePrompt：sample 非数组或长度不足 2 时不附 cycle 路径', () => {
  const notArray = generatePrompt([], { technologies: [] }, 'en', [], [], [
    { files: ['a.ts'], size: 1, sample: 'not-an-array' },
  ])
  assert.match(notArray, /- a\.ts$/m)
  assert.doesNotMatch(notArray, /cycle: a\.ts/)

  const tooShort = generatePrompt([], { technologies: [] }, 'en', [], [], [
    { files: ['a.ts'], size: 1, sample: ['a.ts', 'b.ts'] },
  ])
  assert.match(tooShort, /- a\.ts$/m)
  assert.doesNotMatch(tooShort, /cycle: a\.ts/)
})

test('generatePrompt：symbol 的 endLine 为 0、负数或小于 line 时只给单行号', () => {
  const p = generatePrompt(
    [{
      path: 'src/a.js', title: 'A', summary: 's', symbols: [
        { name: 'fZero', kind: 'function', line: 4, endLine: 0 },
        { name: 'fNeg', kind: 'function', line: 4, endLine: -5 },
        { name: 'fLess', kind: 'function', line: 9, endLine: 2 },
      ], tags: [],
    }],
    { technologies: [] },
    'en',
  )
  assert.match(p, /fZero \(function, L4\)/)
  assert.match(p, /fNeg \(function, L4\)/)
  assert.match(p, /fLess \(function, L9\)/)
  assert.doesNotMatch(p, /L\d+-L\d+/)
})

test('fenceLang：非字符串入参与约定别名', () => {
  assert.equal(fenceLang(42), '')
  assert.equal(fenceLang(null), '')
  assert.equal(fenceLang(undefined), '')
  assert.equal(fenceLang('shell'), 'bash')
  assert.equal(fenceLang('objc'), 'objectivec')
  assert.equal(fenceLang('csharp'), 'csharp')
  assert.equal(fenceLang('no-such-lang'), '')
})

test('extractPrompt：symbol 行带 parent 与不带 parent 都正确渲染', () => {
  const withParent = extractPrompt({
    path: 'a.ts', lang: 'typescript', source: 'x', truncated: false,
    symbols: [{ name: 'm', kind: 'method', line: 5, parent: 'Cls' }],
  }, 'zh')
  assert.match(withParent, /- m \(method, line 5, in Cls\)/)
  const noParent = extractPrompt({
    path: 'a.ts', lang: 'typescript', source: 'x', truncated: false,
    symbols: [{ name: 'f', kind: 'function', line: 1 }],
  }, 'zh')
  assert.match(noParent, /\n- f \(function, line 1\)\n/)
})
