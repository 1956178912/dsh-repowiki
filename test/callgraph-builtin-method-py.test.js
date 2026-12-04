/**
 * 无类型证据 receiver 的 Python 内置实例方法调用计 external（v71，与
 * v70 的 JS 内置实例方法机制对称）：`row.get()`、`lines.append()` 此前
 * 在仓库内有同名方法定义时计歧义、仅 1 个时建假边；现在 receiver 无导入
 * 绑定/赋值来源/本地类/类型标注证据、也不是 self/cls/super 时判 external。
 * self/cls 的类内方法调用保持由 owner 与继承链收窄的既有裁决。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { buildCallEdges } from '../src/callgraph.js'

test('无类型证据 receiver 的 Python 内置方法：单候选时也不再建假边', () => {
  const files = [
    {
      path: 'a.py', lang: 'python',
      symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 5 }],
      callSites: [{ name: 'get', line: 2, owner: 'run', receiver: 'row' }],
    },
    { path: 's.py', lang: 'python', symbols: [{ name: 'get', kind: 'method', line: 3, parent: 'Store' }] },
  ]
  const { calls, ambiguous, unresolved, external } = buildCallEdges(files, [])
  assert.equal(calls.length, 0, 'row.get 不建边到 Store.get')
  assert.equal(ambiguous, 0)
  assert.equal(unresolved, 0)
  assert.equal(external, 1, '局部字典的内置操作计 external')
})

test('无类型证据 receiver：多候选歧义消化为 external', () => {
  const files = [
    {
      path: 'a.py', lang: 'python',
      symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 5 }],
      callSites: [{ name: 'get', line: 2, owner: 'run', receiver: 'row' }],
    },
    { path: 's.py', lang: 'python', symbols: [{ name: 'get', kind: 'method', line: 3, parent: 'Store' }] },
    { path: 't.py', lang: 'python', symbols: [{ name: 'get', kind: 'method', line: 3, parent: 'Cache' }] },
  ]
  const { calls, ambiguous, external } = buildCallEdges(files, [])
  assert.equal(calls.length, 0)
  assert.equal(ambiguous, 0, '不再以歧义形式报告局部字典操作')
  assert.equal(external, 1)
})

test('self receiver 的类内方法调用保持本地归因', () => {
  const files = [
    {
      path: 'a.py', lang: 'python',
      symbols: [
        { name: 'Store', kind: 'class', line: 1 },
        { name: 'get', kind: 'method', line: 2, parent: 'Store' },
        { name: 'run', kind: 'method', line: 4, parent: 'Store' },
      ],
      callSites: [{ name: 'get', line: 5, owner: 'run', ownerParent: 'Store', receiver: 'self' }],
    },
    { path: 'b.py', lang: 'python', symbols: [{ name: 'get', kind: 'method', line: 9, parent: 'Other' }] },
  ]
  const { calls, external } = buildCallEdges(files, [])
  assert.equal(calls.length, 1, 'self.get 由 owner 收窄解析到本类方法')
  assert.equal(calls[0].to, 'a.py')
  assert.equal(calls[0].toSymbol, 'get')
  assert.equal(external, 0)
})

test('cls receiver 的类内调用保持原裁决', () => {
  const files = [
    {
      path: 'a.py', lang: 'python',
      symbols: [
        { name: 'Store', kind: 'class', line: 1 },
        { name: 'create', kind: 'method', line: 2, parent: 'Store' },
        { name: 'run', kind: 'method', line: 4, parent: 'Store' },
      ],
      callSites: [{ name: 'create', line: 5, owner: 'run', ownerParent: 'Store', receiver: 'cls' }],
    },
  ]
  const { calls, external, ambiguous } = buildCallEdges(files, [])
  assert.equal(external, 0, 'cls 不走内置快捷判定')
  assert.equal(calls.length, 1)
  assert.equal(ambiguous, 0)
})

test('有赋值来源证据的 receiver 保持正常解析', () => {
  const files = [
    {
      path: 'a.py', lang: 'python',
      symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 5 }],
      callSites: [{ name: 'get', line: 3, owner: 'run', receiver: 'store' }],
      receiverOrigins: [{ name: 'store', producer: 'Store', owner: 'run', line: 2 }],
    },
    {
      path: 's.py', lang: 'python',
      symbols: [
        { name: 'Store', kind: 'class', line: 1 },
        { name: 'get', kind: 'method', line: 2, parent: 'Store' },
      ],
    },
  ]
  const { calls, external } = buildCallEdges(files, [])
  assert.equal(calls.length, 1, 'store 是 Store 实例，真实调用边保留')
  assert.equal(external, 0)
})

test('有类型标注证据的 receiver 保持正常解析', () => {
  const files = [
    {
      path: 'a.py', lang: 'python',
      symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 5 }],
      callSites: [{ name: 'get', line: 2, owner: 'run', receiver: 'store', receiverType: 'Store' }],
    },
    {
      path: 's.py', lang: 'python',
      symbols: [
        { name: 'Store', kind: 'class', line: 1 },
        { name: 'get', kind: 'method', line: 3, parent: 'Store' },
      ],
    },
  ]
  const { calls, external } = buildCallEdges(files, [])
  assert.equal(calls.length, 1, 'receiverType 指向仓库类，不走 external 捷径')
  assert.equal(external, 0)
})

test('receiver 是本地类名时保持原裁决', () => {
  const files = [
    {
      path: 'a.py', lang: 'python',
      symbols: [
        { name: 'run', kind: 'function', line: 1, endLine: 5 },
        { name: 'Box', kind: 'class', line: 6 },
      ],
      callSites: [{ name: 'get', line: 2, owner: 'run', receiver: 'Box' }],
    },
    { path: 's.py', lang: 'python', symbols: [{ name: 'get', kind: 'method', line: 3, parent: 'Store' }] },
  ]
  const { calls, external } = buildCallEdges(files, [])
  assert.equal(calls.length, 1, 'Box 是本地类证据，唯一候选正常建边')
  assert.equal(external, 0)
})

test('内置实例方法表覆盖常用 dict/list/set/str/datetime/re/pathlib 成员', () => {
  const files = [{
    path: 'a.py', lang: 'python',
    symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 12 }],
    callSites: [
      { name: 'get', line: 2, owner: 'run', receiver: 'row' },
      { name: 'keys', line: 3, owner: 'run', receiver: 'row' },
      { name: 'append', line: 4, owner: 'run', receiver: 'lines' },
      { name: 'add', line: 5, owner: 'run', receiver: 'seen' },
      { name: 'strip', line: 6, owner: 'run', receiver: 'text' },
      { name: 'join', line: 7, owner: 'run', receiver: 'sep' },
      { name: 'isoformat', line: 8, owner: 'run', receiver: 'ts' },
      { name: 'group', line: 9, owner: 'run', receiver: 'm' },
      { name: 'exists', line: 10, owner: 'run', receiver: 'p' },
      { name: 'hexdigest', line: 11, owner: 'run', receiver: 'h' },
    ],
  }]
  const { external, calls, unresolved } = buildCallEdges(files, [])
  assert.equal(external, 10, '十个内置实例方法调用全部计 external')
  assert.equal(calls.length, 0)
  assert.equal(unresolved, 0)
})

test('仓库自定义同名方法在有类型证据时正常建边', () => {
  const files = [
    {
      path: 'a.py', lang: 'python',
      symbols: [{ name: 'go', kind: 'function', line: 1, endLine: 4 }],
      callSites: [{ name: 'custom', line: 2, owner: 'run', receiver: 'thing' }],
    },
    { path: 'b.py', lang: 'python', symbols: [{ name: 'custom', kind: 'method', line: 5, parent: 'Thing' }] },
  ]
  // 无类型证据 + 方法名不在内置表：保持既有裁决（单候选建边）
  const r1 = buildCallEdges(files, [])
  assert.equal(r1.calls.length, 1, '唯一候选 custom 建边')
  const files2 = files.concat([
    { path: 'c.py', lang: 'python', symbols: [{ name: 'custom', kind: 'method', line: 3, parent: 'Other' }] },
  ])
  const r2 = buildCallEdges(files2, [])
  assert.equal(r2.ambiguous, 1, '同名多定义时无类型证据仍计歧义')
})

test('非 Python 语言不套用 Python 内置表', () => {
  const files = [{
    path: 'a.go', lang: 'go',
    symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 3 }],
    // setdefault 是 Python dict 特有成员，不在语言无关的通用外部表里：
    // Go 无候选时应保持 unresolved，证明 Python 表没有越界生效
    callSites: [{ name: 'setdefault', line: 2, owner: 'run', receiver: 'row' }],
  }]
  const { external, unresolved, ambiguous } = buildCallEdges(files, [])
  assert.equal(external, 0, 'Go 没有 Python 内置实例方法快捷判定')
  assert.equal(unresolved, 1)
  assert.equal(ambiguous, 0)
})
