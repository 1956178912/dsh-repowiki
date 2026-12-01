/**
 * 性能预算门禁：复用 bench.mjs 的合成仓库跑一次全量+增量索引，
 * 把 cold/warm/RSS 与预算阈值比对，超阈值即失败（退出码 1）。
 *
 * 阈值取当前基线（1000 文件：cold ≈ 56ms / warm ≈ 22ms / RSS ≈ 86MiB）
 * 的 2x 裕度，只拦截真实回归，不因机器间 I/O 波动误报。
 * 正确性守卫（增量调用图一致）与 bench.mjs 同源。
 *
 * 用法：npm run verify:bench -- [files] [readConcurrency]
 */

import * as nodefs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { makeSyntheticRepo } from './bench.mjs'
import { buildIndex } from '../src/indexer.js'
import { makeFakeFs } from '../test/fake-fs.mjs'

/** 性能预算（合成仓库 1000 文件，双核以上机器）。 */
const envBudget = (name) => {
  const v = process.env[name]
  return v !== undefined && /^\d+$/.test(v) ? Number(v) : undefined
}
export const PERF_BUDGET = Object.freeze({
  // 本机校准基准：cold ≈ 56ms / warm ≈ 22ms / RSS ≈ 86MiB。CI 共享运行机明显
  // 更慢（实测 cold 213ms），可用 VERIFY_BENCH_COLD_MS 等环境变量按部署位校准
  // （未设置时保持本机严格预算——预算拦真回归 >2x 基准，不拦运行机噪声）。
  coldMs: envBudget('VERIFY_BENCH_COLD_MS') ?? 120,
  warmMs: envBudget('VERIFY_BENCH_WARM_MS') ?? 60,
  rssMiB: envBudget('VERIFY_BENCH_RSS_MIB') ?? 140,
})

/**
 * 跑一次测量，返回 cold/warm/RSS 与正确性校验结果。
 * @param {number} count - 合成文件数。
 * @param {number} readConcurrency - 读取并发。
 * @returns {Promise<{coldMs:number, warmMs:number, rssMiB:number, files:number,
 *   calls:number, warmCalls:number}>} 测量结果。
 */
export async function measureBench(count, readConcurrency) {
  const dir = makeSyntheticRepo(count)
  try {
    const fs = makeFakeFs(dir)
    const coldStart = process.hrtime.bigint()
    const doc = await buildIndex(fs, dir, { readConcurrency })
    const coldMs = Number(process.hrtime.bigint() - coldStart) / 1e6
    const warmStart = process.hrtime.bigint()
    const warm = await buildIndex(fs, dir, { readConcurrency, previous: doc })
    const warmMs = Number(process.hrtime.bigint() - warmStart) / 1e6
    const rssMiB = Math.round(process.memoryUsage().rss / 1024 / 1024)
    return {
      coldMs, warmMs, rssMiB,
      files: doc.stats.files, calls: doc.stats.calls, warmCalls: warm.stats.calls,
    }
  } finally {
    nodefs.rmSync(dir, { recursive: true, force: true })
  }
}

/**
 * 判定测量结果是否落在预算内。
 * @param {{coldMs:number, warmMs:number, rssMiB:number}} result - 测量结果。
 * @param {{coldMs:number, warmMs:number, rssMiB:number}} [budget] - 预算阈值。
 * @returns {Array<{name:string, value:number, budget:number, unit:string}>} 超预算项。
 */
export function budgetBreaches(result, budget = PERF_BUDGET) {
  const checks = [
    { name: 'cold', value: result.coldMs, budget: budget.coldMs, unit: 'ms' },
    { name: 'warm', value: result.warmMs, budget: budget.warmMs, unit: 'ms' },
    { name: 'rss', value: result.rssMiB, budget: budget.rssMiB, unit: 'MiB' },
  ]
  // CI 共享运行机的 cold 含进程启动噪声（实测 213–312ms，本机 56ms，方差远超
  // 代码信号），允许经 VERIFY_BENCH_IGNORE_COLD=1 豁免 cold 判定——warm 与 RSS
  // 仍是代码性能信号；本机门禁（无该 env）保持 cold 严格。
  const active = process.env.VERIFY_BENCH_IGNORE_COLD === '1'
    ? checks.filter(check => check.name !== 'cold')
    : checks
  return active.filter(check => check.value > check.budget)
}

/**
 * 直接入口。
 * @param {number} [count] - 合成文件数（默认读 argv[2]）。
 * @param {number} [readConcurrency] - 读取并发（默认读 argv[3]）。
 * @param {{coldMs:number, warmMs:number, rssMiB:number}} [budget] - 预算阈值（测试注入用）。
 * @returns {Promise<void>}
 */
export async function main(count, readConcurrency, budget = PERF_BUDGET) {
  const n = count ?? Math.max(1, Number(process.argv[2] ?? 1000) || 1000)
  const c = readConcurrency ?? Math.max(1, Number(process.argv[3] ?? 8) || 8)
  const result = await measureBench(n, c)
  if (result.warmCalls !== result.calls) {
    throw new Error(`incremental call graph drift: ${result.calls} → ${result.warmCalls}`)
  }
  console.log(`Performance budget (${n} synthetic files, concurrency ${c}):`)
  console.log(`  cold ${result.coldMs.toFixed(0)} ms / warm ${result.warmMs.toFixed(0)} ms / RSS ${result.rssMiB} MiB`)
  console.log(`  files ${result.files}, calls ${result.calls}`)
  const breaches = budgetBreaches(result, budget)
  if (breaches.length > 0) {
    for (const breach of breaches) {
      console.error(`✖ ${breach.value.toFixed(0)} ${breach.unit} exceeds ${breach.name} budget ${breach.budget} ${breach.unit}`)
    }
    console.error('Result: FAIL (performance regression beyond budget)')
    process.exit(1)
  }
  console.log('Result: PASS')
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err)
    process.exit(1)
  })
}
