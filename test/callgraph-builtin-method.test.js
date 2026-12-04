/**
 * 无类型证据 receiver 的 JS 内置实例方法调用计 external（消除局部
 * 集合操作产生的假边与歧义噪声）：`lines.push()`、`items.map()` 此前
 * 在仓库内有 2+ 个同名方法定义时计 ambiguous、仅 1 个时建假边；现在
 * receiver 无导入绑定/赋值来源/本地类证据时判 external。有任何类型
 * 证据（如 `queue = new MyQueue()` 的生产者）保持原裁决。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { buildCallEdges } from '../src/callgraph.js'

test('无类型证据 receiver 的内置方法：单候选时也不再建假边', () => {
  const files = [
    {
      path: 'a.js', lang: 'javascript',
      symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 5 }],
      callSites: [{ name: 'push', line: 2, owner: 'run', receiver: 'lines' }],
    },
    { path: 'q.js', lang: 'javascript', symbols: [{ name: 'push', kind: 'method', line: 3, parent: 'MyQueue' }] },
  ]
  const { calls, ambiguous, unresolved, external } = buildCallEdges(files, [])
  assert.equal(calls.length, 0, 'lines.push 不建边到 MyQueue.push')
  assert.equal(ambiguous, 0)
  assert.equal(unresolved, 0)
  assert.equal(external, 1, '局部数组的内置操作计 external')
})

test('无类型证据 receiver：多候选歧义消化为 external', () => {
  const files = [
    {
      path: 'a.js', lang: 'javascript',
      symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 5 }],
      callSites: [{ name: 'push', line: 2, owner: 'run', receiver: 'lines' }],
    },
    { path: 'q.js', lang: 'javascript', symbols: [{ name: 'push', kind: 'method', line: 3, parent: 'MyQueue' }] },
    { path: 'r.js', lang: 'javascript', symbols: [{ name: 'push', kind: 'method', line: 3, parent: 'TheirQueue' }] },
  ]
  const { calls, ambiguous, external } = buildCallEdges(files, [])
  assert.equal(calls.length, 0)
  assert.equal(ambiguous, 0, '不再以歧义形式报告局部集合操作')
  assert.equal(external, 1)
})

test('有赋值来源证据的 receiver 保持正常解析', () => {
  const files = [
    {
      path: 'a.js', lang: 'javascript',
      symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 5 }],
      callSites: [{ name: 'push', line: 3, owner: 'run', receiver: 'queue' }],
      receiverOrigins: [{ name: 'queue', producer: 'MyQueue', owner: 'run', line: 2 }],
    },
    {
      path: 'q.js', lang: 'javascript',
      symbols: [{ name: 'MyQueue', kind: 'class', line: 1 }, { name: 'push', kind: 'method', line: 3, parent: 'MyQueue' }],
    },
  ]
  const { calls, external } = buildCallEdges(files, [])
  assert.equal(calls.length, 1, 'queue 是 MyQueue 实例，真实调用边保留')
  assert.equal(external, 0)
})

test('receiver 是本地类名时保持原裁决', () => {
  const files = [
    {
      path: 'a.js', lang: 'javascript',
      symbols: [
        { name: 'run', kind: 'function', line: 1, endLine: 5 },
        { name: 'Box', kind: 'class', line: 6 },
      ],
      callSites: [{ name: 'push', line: 2, owner: 'run', receiver: 'Box' }],
    },
    { path: 'q.js', lang: 'javascript', symbols: [{ name: 'push', kind: 'method', line: 3, parent: 'MyQueue' }] },
  ]
  const { calls, external } = buildCallEdges(files, [])
  assert.equal(calls.length, 1, 'Box 是本地类证据，唯一候选正常建边而非 external 捷径')
  assert.equal(external, 0)
})

test('this/super receiver 调本类同名方法保持建边（v71 回归守卫）', () => {
  const files = [
    {
      path: 'a.js', lang: 'javascript',
      symbols: [
        { name: 'Stack', kind: 'class', line: 1 },
        { name: 'push', kind: 'method', line: 2, parent: 'Stack' },
        { name: 'run', kind: 'method', line: 4, parent: 'Stack' },
      ],
      callSites: [
        { name: 'push', line: 5, owner: 'run', ownerParent: 'Stack', receiver: 'this' },
        { name: 'push', line: 6, owner: 'run', ownerParent: 'Stack', receiver: 'super' },
      ],
    },
  ]
  const { calls, external } = buildCallEdges(files, [])
  // v70 引入的快捷判定曾漏掉 this/super：类内自引用调用被误判 external，
  // v71 起自引用 receiver 一律走 owner/继承链收窄的原裁决
  assert.equal(calls.length, 2, 'this.push 与 super.push 都建边到本类方法')
  assert.equal(external, 0)
})

test('有类型标注证据的 receiver 保持正常解析', () => {
  const files = [
    {
      path: 'a.ts', lang: 'typescript',
      symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 5 }],
      callSites: [{ name: 'get', line: 2, owner: 'run', receiver: 'store', receiverType: 'Store' }],
    },
    {
      path: 's.ts', lang: 'typescript',
      symbols: [
        { name: 'Store', kind: 'class', line: 1 },
        { name: 'get', kind: 'method', line: 3, parent: 'Store' },
      ],
    },
  ]
  const { calls, external } = buildCallEdges(files, [])
  // receiverType 是明确的类型证据（`store: Store = …`），不走 external 捷径
  assert.equal(calls.length, 1)
  assert.equal(external, 0)
})

test('receiverType 是内置类型时不阻断快捷判定', () => {
  const files = [
    {
      path: 'a.ts', lang: 'typescript',
      symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 5 }],
      // `const seen = new Map()` 推断出的 receiverType 是内置类型 Map：
      // 不是仓库类，`.set()` 仍按内置实例方法计 external，否则唯一同名
      // 候选（如模块内的 `const set = …`）会被误建边
      callSites: [{ name: 'set', line: 2, owner: 'run', receiver: 'seen', receiverType: 'Map' }],
    },
    {
      path: 'b.ts', lang: 'typescript',
      symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 3 }],
      callSites: [],
    },
  ]
  const files2 = files.concat([
    { path: 'c.ts', lang: 'typescript', symbols: [{ name: 'set', kind: 'function', line: 1, endLine: 2 }] },
  ])
  const { external, calls } = buildCallEdges(files2, [])
  assert.equal(external, 1, '局部 Map 的 set 计 external')
  assert.equal(calls.length, 0, '不建假边到同名自由函数 set')
})

test('内置方法表覆盖常用 Array/Map/String/Promise 成员', () => {
  const files = [{
    path: 'a.js', lang: 'javascript',
    symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 9 }],
    callSites: [
      { name: 'map', line: 2, owner: 'run', receiver: 'items' },
      { name: 'filter', line: 3, owner: 'run', receiver: 'items' },
      { name: 'forEach', line: 4, owner: 'run', receiver: 'items' },
      { name: 'includes', line: 5, owner: 'run', receiver: 'names' },
      { name: 'get', line: 6, owner: 'run', receiver: 'cache' },
      { name: 'replace', line: 7, owner: 'run', receiver: 'text' },
      { name: 'then', line: 8, owner: 'run', receiver: 'promise' },
    ],
  }]
  const { external, calls, unresolved } = buildCallEdges(files, [])
  assert.equal(external, 7, '七个内置实例方法调用全部计 external')
  assert.equal(calls.length, 0)
  assert.equal(unresolved, 0)
})

test('非 JS 语言的接收者方法不套用内置表', () => {
  const files = [{
    path: 'a.py', lang: 'python',
    symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 3 }],
    callSites: [{ name: 'push', line: 2, owner: 'run', receiver: 'items' }],
  }]
  const { external, unresolved } = buildCallEdges(files, [])
  // 注意：push 本就在通用的 EXTERNAL_METHODS 表里（无候选时既有路径即判
  // external），本断言确认的是内置实例方法表不把带 receiver 的 Python
  // 调用额外改成别的裁决——unresolved 不发生即可
  assert.equal(unresolved, 0)
  assert.equal(external, 1, '通用外部表路径（非本机制的 JS 内置表）')
})

test('仓库自定义同名方法在有类型证据时正常建边', () => {
  const files = [
    {
      path: 'a.js', lang: 'javascript',
      symbols: [{ name: 'go', kind: 'function', line: 1, endLine: 4 }],
      callSites: [{ name: 'custom', line: 2, owner: 'go', receiver: 'thing' }],
    },
    { path: 'b.js', lang: 'javascript', symbols: [{ name: 'custom', kind: 'method', line: 5, parent: 'Thing' }] },
  ]
  // 无类型证据 + 方法名不在内置表：保持 ambiguous（单候选时建边）
  const r1 = buildCallEdges(files, [])
  assert.equal(r1.calls.length, 1, '唯一候选 custom 建边')
  // 同名多定义时无类型证据 → ambiguous（非内置表方法不走 external 捷径）
  const files2 = files.concat([
    { path: 'c.js', lang: 'javascript', symbols: [{ name: 'custom', kind: 'method', line: 3, parent: 'Other' }] },
  ])
  const r2 = buildCallEdges(files2, [])
  assert.equal(r2.ambiguous, 1)
})
