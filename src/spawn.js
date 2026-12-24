/**
 * spawn 子代理调用封装。
 *
 * 方案 §P1 修复方向（官方机制）：LLM 子任务一律派发本地子代理
 * （provider 'spawn'），它继承父会话的 provider/model/reasoning effort/
 * output-token limit（除非 agentOptions 覆盖，本首版不做——ADR-0003）。
 * 取消走 exec.signal（唯一取消通道）；dsh 0.4.0-alpha.1 移除 outputSchema
 * 与 SubagentResult.structured 后，结构化 JSON 由本插件从最终助手输出解析；
 * delivery:'caller' 让工具消费结果而不是注入父消息。
 */

/** 已知的失败结束原因：输出可能只是部分内容，不解析为契约结果（UB-023）。 */
const FAILED_STOP_REASONS = new Set(['aborted', 'error', 'max-tokens', 'refusal'])

/**
 * 从子代理最终结果解析结构化 JSON 对象。
 * 优先兼容旧宿主/测试 stub 直接提供的 structured；否则从 output 的 text 块
 * 拼接最终文本，剥离可选的 ```json 围栏后 JSON.parse。
 * @param {SubagentResultLike|undefined} result - activation.result。
 * @returns {unknown} 解析成功返回对象或数组，否则 null。
 */
export function parseSubagentJson(result) {
  if (!result || typeof result !== 'object') return null
  if (FAILED_STOP_REASONS.has(result.stopReason)) return null
  if (result.structured != null) return result.structured
  const blocks = Array.isArray(result.output) ? result.output : []
  const text = blocks
    .filter(block => block && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string')
    .map(block => block.text)
    .join('\n')
    .trim()
  if (!text) return null
  // 模型偶发附带 ```json 围栏；剥离首尾围栏后再解析
  const unfenced = text.replace(/^```(?:json)?\s*\n?/i, '').replace(/\n?\s*```\s*$/, '').trim()
  try {
    const parsed = JSON.parse(unfenced)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

/**
 * 派发一个 spawn 子代理并取回结构化结果。
 * @param {PluginContext} ctx - 插件上下文（提供 ctx.subagents）。
 * @param {{prompt:string, agent:object, signal:AbortSignal, label:string, name:string}} opts
 *   - prompt：自包含任务文本（fresh 子代理无父对话历史，内含 JSON Schema 契约）。
 *   - agent：父 Agent（工具执行的 exec.agent）。
 *   - signal：取消信号（exec.signal）。
 *   - label/name：目录标识（name 需 1-32 小写字母数字连字符、字母开头、非 'lead'）。
 * @returns {Promise<SubagentResultLike & {structured?:unknown}>}
 *   子代理终态结果；structured 为本插件从最终输出解析的结构化对象（可能是 null）。
 */
export async function runSubagent(ctx, { prompt, agent, signal, label, name }) {
  if (!ctx.subagents) {
    throw new Error('repowiki requires the ctx.subagents capability to be available in this profile')
  }
  if (!agent) {
    throw new Error('repowiki extract/generate require an owning agent session (tool call without agent context)')
  }
  const activation = await ctx.subagents.startActivation({
    provider: 'spawn',
    label,
    name,
    signal,
    delivery: 'caller',
    prompt: [{ type: 'text', text: prompt }],
    parent: agent,
  })
  try {
    const result = await activation.result
    return { ...result, structured: parseSubagentJson(result) }
  } finally {
    await activation.dispose().catch(() => {
      // teardown 失败不覆盖已捕获的结果（subagent.zh.md 的语义）
    })
  }
}

/**
 * 推断输出语言（方案 §5.2：只生成当前 locale 一份）。
 * Host 工具没有客户端 locale 服务；用环境变量推断，工具参数可显式覆盖。
 * @param {PluginContext} _ctx - 插件上下文（预留）。
 * @returns {string} 'zh' 或 'en'。
 */
export function getLocale(_ctx) {
  const lang = (typeof process.env.LANG === 'string' ? process.env.LANG : '').toLowerCase()
  return lang.startsWith('zh') ? 'zh' : 'en'
}
