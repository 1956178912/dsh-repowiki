/**
 * 覆盖率门禁脚本自身的测试：汇总解析、阈值判定、采集参数与退出路径。
 *
 * 门禁脚本长期缺少测试（行覆盖 66.67%），一旦解析口径或退出码写错，
 * 门禁会静默放行。这里用注入的 run/exit/log 覆盖全部分支，不真正跑测试。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import * as path from 'node:path'
import {
  parseCoverage, checkThresholds, coverageArgs, main, THRESHOLDS, COVERAGE_INCLUDE,
} from '../scripts/check-coverage.mjs'

/** 造一个只含 test/ 目录的临时仓库根。 */
function makeRoot() {
  const root = mkdtempSync(path.join(tmpdir(), 'rw-cov-'))
  mkdirSync(path.join(root, 'test'))
  writeFileSync(path.join(root, 'test', 'a.test.js'), '// stub\n')
  return root
}

/** 构造 main 的注入桩，返回调用记录。 */
function makeHarness(result) {
  const calls = { exits: [], logs: [], errors: [], args: null }
  const run = (_cmd, args) => {
    calls.args = args
    return result
  }
  const harness = {
    calls,
    opts: {
      run,
      exit: (code) => calls.exits.push(code),
      log: (line) => calls.logs.push(line),
      error: (line) => calls.errors.push(line),
    },
  }
  return harness
}

test('parseCoverage：解析 all files 汇总行', () => {
  const summary = parseCoverage('# all files | 99.91 | 93.02 | 98.35 | ')
  assert.deepEqual(summary, { lines: 99.91, branches: 93.02, functions: 98.35 })
})

test('parseCoverage：缺少汇总行返回 null', () => {
  assert.equal(parseCoverage('# tests 1\n# pass 1'), null)
})

test('checkThresholds：全部达标返回空', () => {
  assert.deepEqual(checkThresholds({ lines: 99, branches: 93, functions: 98 }), [])
})

test('checkThresholds：逐项列出未达标项', () => {
  const failures = checkThresholds({ lines: 90, branches: 80, functions: 70 })
  assert.equal(failures.length, 3)
  assert.match(failures[0], /lines 90% < 95%/)
  assert.match(failures[1], /branches 80% < 85%/)
  assert.match(failures[2], /functions 70% < 85%/)
})

test('coverageArgs：限定产品代码范围并附测试文件', () => {
  const args = coverageArgs(['/tmp/a.test.js'])
  for (const pattern of COVERAGE_INCLUDE) {
    assert.ok(args.includes(`--test-coverage-include=${pattern}`), `包含 ${pattern}`)
  }
  assert.equal(args.at(-1), '/tmp/a.test.js')
  assert.ok(args.includes('--experimental-test-coverage'))
})

test('main：达标时输出汇总且不退出', () => {
  const root = makeRoot()
  const h = makeHarness({ status: 0, stdout: '# all files | 99 | 93 | 98 | ', stderr: '' })
  try {
    main({ ...h.opts, root })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
  assert.deepEqual(h.calls.exits, [])
  assert.deepEqual(h.calls.errors, [])
  assert.ok(h.calls.logs.some(line => line.includes('lines 99%')))
  assert.ok(h.calls.args.some(arg => arg.endsWith('a.test.js')), '把 test/ 下的用例交给 node')
})

test('main：阈值不达标以退出码 1 拦截', () => {
  const root = makeRoot()
  const h = makeHarness({ status: 0, stdout: '# all files | 90 | 80 | 70 | ', stderr: '' })
  try {
    main({ ...h.opts, root })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
  assert.deepEqual(h.calls.exits, [1])
  assert.equal(h.calls.errors.filter(line => line.includes('coverage gate failed')).length, 3)
})

test('main：测试非零退出即失败（即使覆盖率达标）', () => {
  const root = makeRoot()
  const h = makeHarness({ status: 1, stdout: '# all files | 99 | 93 | 98 | ', stderr: '' })
  try {
    main({ ...h.opts, root })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
  assert.deepEqual(h.calls.exits, [1])
  assert.ok(h.calls.errors.some(line => line.includes('test run exited non-zero')))
})

test('main：缺少汇总行时报错退出', () => {
  const root = makeRoot()
  const h = makeHarness({ status: 0, stdout: '# tests 1', stderr: '' })
  try {
    main({ ...h.opts, root })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
  assert.deepEqual(h.calls.exits, [1])
  assert.ok(h.calls.errors.some(line => line.includes('could not find')))
})

test('THRESHOLDS：冻结且为正数', () => {
  assert.ok(Object.isFrozen(THRESHOLDS))
  for (const key of ['lines', 'branches', 'functions']) {
    assert.ok(THRESHOLDS[key] > 0)
  }
})
