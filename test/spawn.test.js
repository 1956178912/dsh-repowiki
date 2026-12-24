/**
 * src/spawn.js 测试：runSubagent 的 activation 契约、JSON 输出解析与 getLocale。
 *
 * 这是方案 §P1 的核心 seam（LLM 子任务一律经 ctx.subagents 派发、
 * delivery:'caller'、取 exec.signal 取消）；dsh 0.4.0-alpha.1 移除
 * outputSchema 与 SubagentResult.structured 后，JSON Schema 改由 prompt
 * 下发、结构化结果由本插件从最终助手输出本地解析（UB-023）。
 * 真实子代理不可用于单测，故对 startActivation 做契约级 stub。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { runSubagent, parseSubagentJson, getLocale } from '../src/spawn.js'

/** 记录调用规格的假 startActivation。 */
function makeFakeActivation({ result, disposeError } = {}) {
  const calls = []
  const activation = {
    result: result instanceof Promise ? result : Promise.resolve(result),
    async dispose() {
      activation.disposed = true
      if (disposeError) throw disposeError
    },
    disposed: false,
  }
  const startActivation = async (spec) => {
    calls.push(spec)
    return activation
  }
  return { startActivation, calls, activation }
}

test('runSubagent：向 startActivation 发出符合契约的 activation 规格（无 outputSchema）', async () => {
  const { startActivation, calls } = makeFakeActivation({
    result: { output: [{ type: 'text', text: '{"x":"1"}' }], stopReason: 'completed' },
  })
  const agent = { id: 'agent-1' }
  const signal = new AbortController().signal
  const ctx = { subagents: { startActivation } }

  const out = await runSubagent(ctx, {
    prompt: 'do something', agent, signal,
    label: 'repowiki-extract', name: 'rw-extract-1',
  })

  assert.strictEqual(calls.length, 1, '应恰好一次 activation')
  const spec = calls[0]
  assert.strictEqual(spec.provider, 'spawn', 'provider 应为 spawn')
  assert.strictEqual(spec.label, 'repowiki-extract')
  assert.strictEqual(spec.name, 'rw-extract-1')
  assert.strictEqual(spec.signal, signal, ' cancellation 应走 exec.signal')
  assert.strictEqual(spec.delivery, 'caller', '结果给工具而非注入父消息')
  assert.strictEqual(spec.parent, agent, 'parent 应为 exec.agent')
  assert.strictEqual('outputSchema' in spec, false, '0.4.0-alpha.1 移除 outputSchema，不得透传')
  assert.deepStrictEqual(spec.prompt, [{ type: 'text', text: 'do something' }], 'prompt 应为 text 块数组')
  assert.deepStrictEqual(out.structured, { x: '1' }, '应从最终助手输出解析 JSON')
})

test('parseSubagentJson：拼接文本块并剥离可选 ```json 围栏', () => {
  const result = {
    stopReason: 'completed',
    output: [
      { type: 'text', text: '```json\n{"title": "核心模块",' },
      { type: 'text', text: '"skip": false}' },
      { type: 'text', text: '```' },
      { type: 'thinking', text: 'ignored' },
    ],
  }
  assert.deepStrictEqual(parseSubagentJson(result), { title: '核心模块', skip: false })
})

test('parseSubagentJson：兼容旧宿主/测试 stub 直接提供的 structured', () => {
  assert.deepStrictEqual(parseSubagentJson({ structured: { pages: [] }, stopReason: 'complete' }), { pages: [] })
})

test('parseSubagentJson：失败结束原因、非对象 JSON 与非法 JSON 均返回 null', () => {
  const good = { output: [{ type: 'text', text: '{"a":1}' }] }
  for (const stopReason of ['aborted', 'error', 'max-tokens', 'refusal']) {
    assert.strictEqual(parseSubagentJson({ ...good, stopReason }), null, `${stopReason} 不应解析部分输出`)
  }
  assert.strictEqual(parseSubagentJson({ ...good, structured: { a: 1 }, stopReason: 'error' }), null)
  assert.strictEqual(parseSubagentJson({ stopReason: 'completed', output: [{ type: 'text', text: '[1,2]' }] }), null)
  assert.strictEqual(parseSubagentJson({ stopReason: 'completed', output: [{ type: 'text', text: 'not json' }] }), null)
  assert.strictEqual(parseSubagentJson({ stopReason: 'completed', output: [] }), null)
  assert.strictEqual(parseSubagentJson(undefined), null)
})

test('runSubagent：结果取回后调用 dispose', async () => {
  const { startActivation, activation } = makeFakeActivation({
    result: { output: [{ type: 'text', text: '{"a":1}' }], stopReason: 'completed' },
  })
  await runSubagent({ subagents: { startActivation } }, {
    prompt: 'p', agent: {}, signal: undefined,
  })
  assert.ok(activation.disposed, 'dispose 应被调用')
})

test('runSubagent：dispose 抛错不覆盖已取回的结果', async () => {
  const { startActivation } = makeFakeActivation({
    result: { structured: 'ok' },
    disposeError: new Error('teardown boom'),
  })
  const out = await runSubagent({ subagents: { startActivation } }, {
    prompt: 'p', agent: {}, signal: undefined,
  })
  assert.deepStrictEqual(out.structured, 'ok', '结果应在 dispose 失败后仍可用')
})

test('runSubagent：activation.result 拒绝时向上传播并仍 dispose', async () => {
  const { startActivation, activation } = makeFakeActivation({
    result: Promise.reject(new Error('subagent failed')),
  })
  await assert.rejects(() => runSubagent({ subagents: { startActivation } }, {
    prompt: 'p', agent: {}, signal: undefined,
  }), /subagent failed/)
  assert.ok(activation.disposed, '失败路径也应 dispose')
})

test('runSubagent：缺 ctx.subagents 或 agent 给出可读错误', async () => {
  await assert.rejects(() => runSubagent({}, { prompt: 'p', agent: {}, signal: undefined }),
    /ctx.subagents capability/)
  await assert.rejects(() => runSubagent({ subagents: { startActivation: async () => ({}) } }, {
    prompt: 'p', agent: undefined, signal: undefined,
  }), /owning agent session/)
})

test('getLocale：按 LANG 环境变量推断（zh* → zh，其余 → en）', () => {
  const saved = process.env.LANG
  try {
    process.env.LANG = 'zh_CN.UTF-8'
    assert.strictEqual(getLocale({}), 'zh')
    process.env.LANG = 'en_US.UTF-8'
    assert.strictEqual(getLocale({}), 'en')
    delete process.env.LANG
    assert.strictEqual(getLocale({}), 'en', '缺失降级 en')
    process.env.LANG = saved
  } finally {
    if (saved !== undefined) process.env.LANG = saved
  }
})
