/**
 * 工具输出 schema 的共享片段。
 *
 * 这些片段此前在多个工具的 output.schema 里逐字重复（export/import/extract
 * 的 failed 路径项、generate 的 failed 页面项）。输出契约变更必须同步改
 * N 处，漏改会让某个工具的渲染与实际返回结构静默漂移；集中后只改一处。
 */

/**
 * 失败项列表（路径 + 原因）。
 * @param {string} [description] - 可选的字段说明（省略时不写 description）。
 * @returns {object} JSON Schema 片段。
 */
export function failedPathItems(description) {
  return {
    type: 'array',
    items: {
      type: 'object',
      additionalProperties: false,
      properties: {
        path: { type: 'string' },
        reason: { type: 'string' },
      },
      required: ['path', 'reason'],
    },
    ...(description ? { description } : {}),
  }
}

/**
 * 失败项列表（页面 slug + 原因）。
 * @param {string} [description] - 可选的字段说明（省略时不写 description）。
 * @returns {object} JSON Schema 片段。
 */
export function failedSlugItems(description) {
  return {
    type: 'array',
    items: {
      type: 'object',
      additionalProperties: false,
      properties: {
        slug: { type: 'string' },
        reason: { type: 'string' },
      },
      required: ['slug', 'reason'],
    },
    ...(description ? { description } : {}),
  }
}
