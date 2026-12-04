/**
 * 匿名 receiver（遮蔽后无名字的字面量）方法调用（解析器 v72）：`'a'.repeat(40)`、
 * `"".padStart(3)`、`` `${x}`.trim() ``、`/re/.test(s)`、`40..toFixed(2)` 的
 * receiver 是字符串/模板/正则/数字字面量，永远不是仓库符号绑定——遮蔽器把
 * 字面量整体替换为空白后，调用点呈 bare 形态，此前会与同名仓库函数错误
 * 建边或计入假召回缺口。现在提取层记 `receiverAnonymous`，归因层在候选
 * 枚举前裁决：内置实例方法或通用原型方法表命中计 external，表外名称计
 * unresolved。可选链 `x?.run()`、求值结果 `foo().bar()`/`arr[i].run()`、
 * 展开调用 `...f()`、标识符 receiver `x.run()` 一律保持原口径。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { buildCallEdges, extractCalls } from '../src/callgraph.js'

test('字符串字面量 receiver 的内置方法计 external', () => {
  const files = [{
    path: 'a.js', lang: 'javascript',
    symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 5 }],
    callSites: [
      { name: 'repeat', line: 2, owner: 'run', receiver: '', receiverAnonymous: true },
      { name: 'split', line: 3, owner: 'run', receiver: '', receiverAnonymous: true },
      { name: 'toUpperCase', line: 4, owner: 'run', receiver: '', receiverAnonymous: true },
    ],
  }]
  const { calls, external, unresolved } = buildCallEdges(files, [])
  assert.deepEqual(calls, [])
  assert.equal(external, 3, '三个字符串内置方法调用全部计 external')
  assert.equal(unresolved, 0)
})

test('正则字面量的 test/exec 走通用原型方法表计 external', () => {
  const files = [{
    path: 'a.js', lang: 'javascript',
    symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 3 }],
    callSites: [
      { name: 'test', line: 2, owner: 'run', receiver: '', receiverAnonymous: true },
      { name: 'exec', line: 3, owner: 'run', receiver: '', receiverAnonymous: true },
    ],
  }]
  const { external, unresolved } = buildCallEdges(files, [])
  assert.equal(external, 2, 'RegExp 原型方法经 EXTERNAL_METHODS 兜底为 external')
  assert.equal(unresolved, 0)
})

test('表外名称不再被同名仓库函数错误认领', () => {
  const files = [
    {
      path: 'a.js', lang: 'javascript',
      symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 3 }],
      callSites: [{ name: 'custom', line: 2, owner: 'run', receiver: '', receiverAnonymous: true }],
    },
    {
      path: 'b.js', lang: 'javascript',
      symbols: [
        { name: 'other', kind: 'function', line: 1, endLine: 2 },
        { name: 'custom', kind: 'method', line: 4, parent: 'Thing' },
      ],
    },
  ]
  // 此前 bare 形态：唯一候选 custom 会建假边到 Thing.custom
  const { calls, external, unresolved } = buildCallEdges(files, [])
  assert.deepEqual(calls, [], '不建边到同名仓库方法')
  assert.equal(external, 0)
  assert.equal(unresolved, 1, '表外名称计 unresolved（诚实召回缺口）')
})

test('Python 字面量方法计 external（实例表与内置函数表兜底）', () => {
  const files = [{
    path: 'a.py', lang: 'python',
    symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 4 }],
    callSites: [
      { name: 'upper', line: 2, owner: 'run', receiver: '', receiverAnonymous: true },
      { name: 'join', line: 3, owner: 'run', receiver: '', receiverAnonymous: true },
      { name: 'format', line: 4, owner: 'run', receiver: '', receiverAnonymous: true },
    ],
  }]
  const { external, unresolved } = buildCallEdges(files, [])
  assert.equal(external, 3, "upper/join 走实例表，str.format 走 PYTHON_BUILTINS 兜底")
  assert.equal(unresolved, 0)
})

test('可选链 receiver 保持 bare 口径（不走匿名捷径）', () => {
  const files = [
    {
      path: 'a.js', lang: 'javascript',
      symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 3 }],
      callSites: [{ name: 'run', line: 2, owner: 'run', receiver: '', receiverAnonymous: false }],
    },
    {
      path: 'b.js', lang: 'javascript',
      symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 2 }],
    },
  ]
  // x?.run() 的 receiver 是点号前有名的表达式，提取层不应标 anonymous
  const { external, calls } = buildCallEdges(files, [])
  assert.equal(external, 0, '可选链不被匿名捷径吞掉')
  assert.equal(calls.length, 1, 'bare 候选流程照常')
})

test('求值结果与展开调用保持 bare 口径', () => {
  const files = [
    {
      path: 'a.js', lang: 'javascript',
      symbols: [{ name: 'go', kind: 'function', line: 1, endLine: 5 }],
      callSites: [
        { name: 'bar', line: 2, owner: 'go', receiver: '', receiverAnonymous: false },
        { name: 'run', line: 3, owner: 'go', receiver: '', receiverAnonymous: false },
        { name: 'spread', line: 4, owner: 'go', receiver: '', receiverAnonymous: false },
      ],
    },
    {
      path: 'b.js', lang: 'javascript',
      symbols: [
        { name: 'spread', kind: 'function', line: 1, endLine: 2 },
        { name: 'bar', kind: 'method', line: 4, parent: 'Thing' },
      ],
    },
  ]
  const { external, unresolved } = buildCallEdges(files, [])
  assert.equal(external, 0, 'foo().bar()、arr[i].run()、...spread() 都不是匿名 receiver')
  assert.equal(unresolved, 1, "bar 多候选计歧义；run 无候选计 unresolved；spread 建边（各自照旧）")
})

test('extractCalls 在真实源码上标注 receiverAnonymous', () => {
  const code = [
    "const SHA = 'a'.repeat(40)",
    "const s = 'x'.split(',')",
    "const t = `${n}`.trim()",
    "const r = (a || b).exec()",
    "const f = foo().bar(1)",
    "spread(...baseValue())",
    "if (/\\s/.test(ch)) return",
    "const o = obj.repeat(2)",
    "const u = out.hint?.includes('x')",
  ].join('\n')
  const { sites } = extractCalls(code, [], 'javascript')
  const marked = sites.filter(s => s.receiverAnonymous).map(s => s.name)
  assert.deepEqual(marked, ['repeat', 'split', 'trim', 'test'], '只有字面量方法调用被标记')
  assert.ok(!sites.some(s => s.name === 'baseValue' && s.receiverAnonymous), '展开调用不标记')
  assert.ok(!sites.some(s => s.name === 'includes' && s.receiverAnonymous), '可选链不标记')
})

test('非表语言（Go）的匿名 receiver 表外名称计 unresolved', () => {
  const files = [{
    path: 'a.go', lang: 'go',
    symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 3 }],
    callSites: [{ name: 'custom', line: 2, owner: 'run', receiver: '', receiverAnonymous: true }],
  }]
  const { calls, unresolved } = buildCallEdges(files, [])
  assert.deepEqual(calls, [])
  assert.equal(unresolved, 1, 'Go 无内置实例方法表，表外名称计 unresolved')
})

test('旧索引缺少 receiverAnonymous 字段时行为不变', () => {
  const files = [
    {
      path: 'a.js', lang: 'javascript',
      symbols: [{ name: 'run', kind: 'function', line: 1, endLine: 3 }],
      callSites: [{ name: 'custom', line: 2, owner: 'run', receiver: '' }],
    },
    { path: 'b.js', lang: 'javascript', symbols: [{ name: 'custom', kind: 'method', line: 4, parent: 'Thing' }] },
  ]
  // v71 及更早索引的调用点无 receiverAnonymous：bare 单候选照常建边（兼容）
  const { calls } = buildCallEdges(files, [])
  assert.equal(calls.length, 1)
})
