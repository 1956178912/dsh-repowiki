/**
 * 调用图查询接口与建边引擎的输入边界补测。
 *
 * callgraph.test.js 覆盖词法提取与归因主路径；本文件专测导出查询/建边
 * 函数对非法与边界输入的容错（与"不可信索引"加固同口径）：
 *   - callersFor / calleesFor / collectCallGraph：非数组输入、缺省字段
 *     （fromSymbol/line/to/toSymbol）、模块顶层调用（symbol null）、
 *     有界截断与超限 truncated 标记、非可展开符号种类与 skipped 计数；
 *   - buildCallEdges：非数组 files、空/坏路径文件条目、调用边总数上限
 *     截断（防异常旧索引放大内存）、诊断收集器的缺省 lang；
 *   - buildImportBindings：非数组 edges 与缺省 from/to 边跳过。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildCallEdges, buildImportBindings, callersFor, calleesFor,
  collectCallGraph, MAX_CALL_EDGES_TOTAL, MAX_CALL_EDGES_PER_QUERY,
} from '../src/callgraph.js'

// ---------------------------------------------------------------------------
// callersFor / calleesFor：缺省字段与非法输入
// ---------------------------------------------------------------------------

test('callersFor / calleesFor：非数组 calls 返回空', () => {
  assert.deepEqual(callersFor(null, 'a.js', 'alpha'), [])
  assert.deepEqual(calleesFor('not-an-array', 'a.js', 'alpha'), [])
  assert.deepEqual(calleesFor(undefined, 'a.js', null), [])
})

test('callersFor：缺省 fromSymbol 与非整数 line 按默认值兜底', () => {
  const calls = [
    { from: 'b.js', line: 'seven', to: 'a.js', toSymbol: 'alpha' },
    { from: 'c.js', fromSymbol: 42, line: 3.5, to: 'a.js', toSymbol: 'alpha' },
  ]
  assert.deepEqual(callersFor(calls, 'a.js', 'alpha'), [
    { path: 'b.js', symbol: '', line: 0 },
    { path: 'c.js', symbol: '', line: 0 },
  ], '非字符串 fromSymbol 归一为空串（模块顶层），非整数 line 归一为 0')
})

test('calleesFor：模块顶层出边（symbol null）与非字符串 to/toSymbol 被跳过', () => {
  const calls = [
    { from: 'a.js', fromSymbol: null, line: 1, to: 'b.js', toSymbol: 'top' },
    { from: 'a.js', fromSymbol: null, line: 2, to: 42, toSymbol: 'bad-to' },
    { from: 'a.js', fromSymbol: null, line: 3, to: 'b.js', toSymbol: 42 },
    { from: 'a.js', fromSymbol: 'alpha', line: 4, to: 'b.js', toSymbol: 'named' },
  ]
  assert.deepEqual(calleesFor(calls, 'a.js', null), [
    { path: 'b.js', symbol: 'top', line: 1 },
  ], '只保留 to/toSymbol 均为字符串的模块顶层出边')
  assert.deepEqual(calleesFor(calls, 'a.js', 'alpha'), [
    { path: 'b.js', symbol: 'named', line: 4 },
  ])
  assert.deepEqual(calleesFor(calls, 'a.js', 'top'), [])
})

test('callersFor / calleesFor：路径序与行序排序', () => {
  const calls = [
    { from: 'z.js', fromSymbol: 'run', line: 5, to: 'a.js', toSymbol: 'alpha' },
    { from: 'b.js', fromSymbol: 'run', line: 9, to: 'a.js', toSymbol: 'alpha' },
    { from: 'b.js', fromSymbol: 'run', line: 2, to: 'a.js', toSymbol: 'alpha' },
    { from: 'b.js', fromSymbol: 'run', line: 2, to: 'm.js', toSymbol: 'alpha' },
  ]
  assert.deepEqual(callersFor(calls, 'a.js', 'alpha').map(c => [c.path, c.line]),
    [['b.js', 2], ['b.js', 9], ['z.js', 5]], '先按路径字典序、再按行号')
  assert.deepEqual(calleesFor(calls, 'b.js', 'run').map(c => [c.path, c.line]),
    [['a.js', 2], ['a.js', 9], ['m.js', 2]], '同 from 下按 to 路径序、再按行号')
})

test('calleesFor：超过上限时截断（与 callersFor 同口径）', () => {
  const calls = Array.from({ length: MAX_CALL_EDGES_PER_QUERY + 5 }, (_, i) => ({
    from: 'a.js', fromSymbol: 'alpha', line: i + 1, to: `t${i}.js`, toSymbol: 'target',
  }))
  assert.equal(calleesFor(calls, 'a.js', 'alpha').length, MAX_CALL_EDGES_PER_QUERY)
})

// ---------------------------------------------------------------------------
// collectCallGraph：匹配输入与上限
// ---------------------------------------------------------------------------

test('collectCallGraph：非数组 matches 与非整数 limit 都按默认兜底', () => {
  assert.deepEqual(collectCallGraph([], null), { callGraph: [], skipped: 0, truncated: false })
  assert.deepEqual(collectCallGraph([], 'nope'), { callGraph: [], skipped: 0, truncated: false })
  const matches = [
    { path: 'a.js', symbols: [{ name: 'alpha', kind: 'function', line: 1, endLine: 2 }] },
    { path: 'b.js', symbols: [{ name: 'beta', kind: 'function', line: 1, endLine: 2 }] },
    { path: 'c.js', symbols: [{ name: 'gamma', kind: 'function', line: 1, endLine: 2 }] },
  ]
  // limit 非正整数 → 默认 MAX_QUERY_SYMBOLS=5，三个匹配全部展开
  assert.equal(collectCallGraph([], matches, 0).callGraph.length, 3)
  assert.equal(collectCallGraph([], matches, -1).callGraph.length, 3)
})

test('collectCallGraph：非可展开种类与非数组 symbols 不产出条目', () => {
  const matches = [
    { path: 'a.js', symbols: [
      { name: 'VALUE', kind: 'variable', line: 1, endLine: 1 },
      { name: 'alpha', kind: 'function', line: 2, endLine: 3 },
    ] },
    { path: 'b.js', symbols: 'not-an-array' },
    { path: 'c.js', symbols: [{ name: 'iface', kind: 'interface', line: 1, endLine: 1 }] },
  ]
  const out = collectCallGraph([], matches, 5)
  assert.deepEqual(out.callGraph.map(e => e.symbol), ['alpha'], '只有 function/method/class 种类展开')
  assert.equal(out.skipped, 0)
})

test('collectCallGraph：单符号入边/出边达查询上限时置 truncated', () => {
  const calls = Array.from({ length: MAX_CALL_EDGES_PER_QUERY + 1 }, (_, i) => ({
    from: `f${i}.js`, fromSymbol: 'caller', line: i + 1, to: 'a.js', toSymbol: 'alpha',
  }))
  const matches = [{ path: 'a.js', symbols: [{ name: 'alpha', kind: 'function', line: 1, endLine: 2 }] }]
  const out = collectCallGraph(calls, matches, 5)
  assert.equal(out.callGraph[0].calledBy.length, MAX_CALL_EDGES_PER_QUERY)
  assert.equal(out.truncated, true, '入边达上限须置 truncated（面板展示折叠依据）')
})

test('collectCallGraph：超出文件上限的 skipped 计数容忍非数组 symbols', () => {
  const matches = [
    { path: 'a.js', symbols: [{ name: 'alpha', kind: 'function', line: 1, endLine: 2 }] },
    { path: 'b.js', symbols: 'not-an-array' },
    { path: 'c.js', symbols: [{ name: 'gamma', kind: 'function', line: 1, endLine: 2 }] },
  ]
  const out = collectCallGraph([], matches, 1)
  assert.equal(out.skipped, 1, '非数组 symbols 计 0，只数合法符号')
})

// ---------------------------------------------------------------------------
// buildCallEdges：不可信索引的健壮性
// ---------------------------------------------------------------------------

test('buildCallEdges：非数组 files 与空/坏路径文件条目被跳过', () => {
  const bad = buildCallEdges('not-an-array')
  assert.deepEqual(bad.calls, [])
  assert.equal(bad.truncated, false)
  const withJunk = buildCallEdges([
    null,
    { path: 42, symbols: [], callSites: [] },
    { symbols: [], callSites: [] },
    { path: 'ok.js', symbols: [], callSites: [] },
  ])
  assert.deepEqual(withJunk.calls, [], '只有路径合法的条目参与建边（此处无调用点）')
  assert.equal(withJunk.unresolved, 0)
})

test('buildCallEdges：调用边总数超限时截断并计数弃边', () => {
  // 不可信/陈旧索引可能携带超出单文件上限的 callSites；建边引擎必须在
  // 全局上限处停止存边（不无限吃内存），但继续裁决其余站点以完整披露
  // ambiguous/unresolved/external 与上限外另弃的边数。本地唯一定义让
  // 每个站点都成边。
  const sites = Array.from({ length: MAX_CALL_EDGES_TOTAL + 500 }, (_, i) => ({
    name: 'local', line: i + 1, owner: 'top',
  }))
  const files = [{
    path: 'big.js',
    symbols: [{ name: 'local', kind: 'function', line: 1, endLine: 2, exported: true }],
    callSites: sites,
  }]
  const out = buildCallEdges(files)
  assert.equal(out.calls.length, MAX_CALL_EDGES_TOTAL, '恰在上限处停止存边')
  assert.equal(out.truncated, true, '截断必须如实标记')
  assert.equal(out.edgesDropped, 500, '上限外另弃的边数被披露')
  assert.ok(out.calls.every(c => c.toSymbol === 'local'))
})

test('buildCallEdges：触顶后其余站点照常裁决（小上限注入）', () => {
  // 计数模式不是只数 call：触顶之后的 ambiguous/unresolved/external
  // 站点也要完整计数（否则截断语料的诊断数字会系统性偏低）
  const files = [
    {
      path: 'a.js',
      symbols: [{ name: 'local', kind: 'function', line: 1, endLine: 2, exported: true }],
      callSites: [
        { name: 'local', line: 3, owner: 'top' },
        { name: 'local', line: 4, owner: 'top' },
        { name: 'local', line: 5, owner: 'top' },
      ],
    },
    {
      path: 'b.js',
      symbols: [],
      callSites: [{ name: 'missing', line: 2, owner: 'top' }],
    },
  ]
  const out = buildCallEdges(files, [], null, null, null, { maxEdges: 2 })
  assert.equal(out.calls.length, 2, '上限内只存 2 条')
  assert.equal(out.edgesDropped, 1, '第三条 call 边未存但计数')
  assert.equal(out.unresolved, 1, '触顶后 b.js 的未解析站点照常裁决')
  assert.equal(out.truncated, true)
})

test('buildCallEdges：诊断收集器对缺省 lang 的文件条目补空串', () => {
  const diagnostics = []
  const files = [{
    path: 'nolang.js',
    symbols: [],
    callSites: [{ name: 'missing', line: 3, owner: 'top' }],
  }]
  const out = buildCallEdges(files, [], diagnostics)
  assert.equal(out.unresolved, 1)
  assert.deepEqual(diagnostics, [{ path: 'nolang.js', line: 3, name: 'missing', receiver: '', lang: '' }])
})

// ---------------------------------------------------------------------------
// buildImportBindings：坏边跳过
// ---------------------------------------------------------------------------

test('buildImportBindings：非数组 edges 与缺省 from/to 的边被跳过', () => {
  assert.deepEqual(buildImportBindings('not-an-array'), new Map())
  const out = buildImportBindings([
    null,
    { from: 42, to: 'b.js', kind: 'import', symbols: ['x'] },
    { from: 'a.js', kind: 'import', symbols: ['y'] },
    { from: 'a.js', to: 'b.js', kind: 'import', symbols: ['z'] },
  ])
  assert.deepEqual([...out.keys()], ['a.js'], '只有 from/to 均为字符串的边进入绑定表')
  assert.deepEqual([...out.get('a.js').keys()], ['z'])
})
