/**
 * 覆盖率门禁：运行 node:test 覆盖率并解析汇总，低于阈值即失败。
 * 零依赖（node:child_process + node:fs）。
 */

import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as path from 'node:path'

/** 覆盖率阈值（行 / 分支 / 函数）。 */
export const THRESHOLDS = Object.freeze({ lines: 95, branches: 85, functions: 85 })

/**
 * 覆盖率统计范围：只统计产品代码。
 *
 * 早期口径取 node 报告里的 "all files" 汇总，而该汇总包含 test/（夹具与
 * 用例普遍接近 100%）和宿主运行时文件（app.asar 里的 shim，50–60%），
 * 两个方向的噪声都会让数字偏离"产品代码覆盖率"的本义。改为在采集阶段
 * 用 --test-coverage-include 限定范围，汇总行才可直接解读。
 */
export const COVERAGE_INCLUDE = Object.freeze(['src/**', 'client.js', 'index.js'])

/**
 * 构造覆盖率采集的 node 参数。
 * @param {string[]} tests - 测试文件路径。
 * @returns {string[]} node 参数（含范围过滤）。
 */
export function coverageArgs(tests) {
  return [
    '--test',
    '--experimental-test-coverage',
    ...COVERAGE_INCLUDE.map(pattern => `--test-coverage-include=${pattern}`),
    ...tests,
  ]
}

/**
 * 解析 node:test 覆盖率汇总行。
 * @param {string} output - 合并后的 stdout/stderr。
 * @returns {{lines:number, branches:number, functions:number}|null} 汇总；未找到返回 null。
 */
export function parseCoverage(output) {
  const match = /all files\s*\|\s*([\d.]+)\s*\|\s*([\d.]+)\s*\|\s*([\d.]+)/.exec(String(output))
  if (!match) return null
  return {
    lines: Number(match[1]),
    branches: Number(match[2]),
    functions: Number(match[3]),
  }
}

/**
 * 判定汇总是否达标。
 * @param {{lines:number, branches:number, functions:number}} summary - 覆盖率。
 * @param {object} [thresholds] - 阈值。
 * @returns {string[]} 未达标项描述（空数组表示通过）。
 */
export function checkThresholds(summary, thresholds = THRESHOLDS) {
  const failures = []
  for (const key of ['lines', 'branches', 'functions']) {
    if (summary[key] < thresholds[key]) {
      failures.push(`${key} ${summary[key]}% < ${thresholds[key]}%`)
    }
  }
  return failures
}

/**
 * 直接入口：运行测试并校验。
 * @param {{run?:Function, root?:string, exit?:Function, log?:Function, error?:Function}} [opts]
 *   - 测试注入点：run 替换 spawnSync、exit 替换 process.exit、root 替换仓库根、
 *   log/error 替换控制台（默认走真实进程行为）。
 * @returns {void}
 */
export function main(opts = {}) {
  const run = opts.run ?? spawnSync
  // 默认值直接引用既有函数（而非包一层箭头），避免把"未测试的默认实现"
  // 计成未覆盖函数；这些默认路径只在真实进程入口执行。
  const exit = opts.exit ?? process.exit
  const log = opts.log ?? console.log
  const error = opts.error ?? console.error
  const here = opts.root ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
  const tests = readdirSync(path.join(here, 'test'))
    .filter(name => name.endsWith('.test.js'))
    .map(name => path.join(here, 'test', name))
  const result = run(process.execPath, coverageArgs(tests), {
    encoding: 'utf8',
    cwd: here,
  })
  const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`
  const failed = result.status !== 0
  const summary = parseCoverage(output)
  if (!summary) {
    error('coverage: could not find the "all files" summary row')
    exit(1)
    return
  }
  log(`coverage: lines ${summary.lines}%, branches ${summary.branches}%, functions ${summary.functions}%`)
  const failures = checkThresholds(summary)
  if (failures.length > 0 || failed) {
    for (const failure of failures) error(`coverage gate failed: ${failure}`)
    if (failed) error('coverage gate failed: test run exited non-zero')
    exit(1)
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main()
}
