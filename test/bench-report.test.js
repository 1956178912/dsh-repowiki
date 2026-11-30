/**
 * 调用图基准报告脚本的纯函数回归：输出块提取与报告结构。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { collectBlocks, buildReport } from '../scripts/bench-report.mjs'

test('collectBlocks：按说明行 + 相邻表格分块，忽略 npm 前缀行', () => {
  const output = [
    '> dsh-repowiki@0.292.0 bench',
    '> node scripts/bench.mjs 1000',
    '',
    'readConcurrency: 8',
    '| files | calls |',
    '|---|---|',
    '| 1000 | 2000 |',
    '',
    'inheritance chain (200 subclasses):',
    '| mode | calls |',
    '|---|---|',
    '| with | 200 |',
  ].join('\n')
  const blocks = collectBlocks(output)
  assert.equal(blocks.length, 2)
  assert.equal(blocks[0].title, 'readConcurrency: 8')
  assert.deepEqual(blocks[0].lines, ['| files | calls |', '|---|---|', '| 1000 | 2000 |'])
  assert.equal(blocks[1].title, 'inheritance chain (200 subclasses):')
  assert.deepEqual(blocks[1].lines, ['| mode | calls |', '|---|---|', '| with | 200 |'])
})

test('buildReport：包含版本、历史里程碑与两组基准，且无时间戳', () => {
  const report = buildReport({
    version: '0.292.0',
    parserVersion: 39,
    repos: ['/tmp/repo'],
    synthetic: 'python external split (200 calls):\n| external | unresolved |\n|---|---|\n| 200 | 0 |\n',
    real: '| repo | unresolved |\n|---|---|\n| repo | 10 |\n',
  })
  assert.match(report, /版本：v0\.292\.0（索引 schema v10，解析器 v39）/)
  assert.match(report, /\| v0\.291\.0 \| 全符号守卫 \+ 标准库类型 \| 7,050 \| 9,996 \|/)
  assert.match(report, /### python external split \(200 calls\):/)
  assert.match(report, /索引目录：`\/tmp\/repo`/)
  assert.match(report, /\| repo \| 10 \|/)
  assert.doesNotMatch(report, /\d{4}-\d{2}-\d{2}T/, '报告不得含时间戳，保证逐字节可复现')
})
