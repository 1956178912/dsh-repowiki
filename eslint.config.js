/**
 * ESLint 扁平配置（dev-only）：Node 侧与浏览器侧分别声明全局。
 * 只启用低争议规则，避免风格噪声掩盖真实问题。
 */

import js from '@eslint/js'

const nodeGlobals = {
  process: 'readonly',
  console: 'readonly',
  Buffer: 'readonly',
  URL: 'readonly',
  URLSearchParams: 'readonly',
  TextEncoder: 'readonly',
  TextDecoder: 'readonly',
  setTimeout: 'readonly',
  clearTimeout: 'readonly',
  setInterval: 'readonly',
  clearInterval: 'readonly',
  queueMicrotask: 'readonly',
  AbortController: 'readonly',
  AbortSignal: 'readonly',
  fetch: 'readonly',
}

const browserGlobals = {
  window: 'readonly',
  document: 'readonly',
  navigator: 'readonly',
  console: 'readonly',
  setTimeout: 'readonly',
  clearTimeout: 'readonly',
  AbortController: 'readonly',
  queueMicrotask: 'readonly',
}

/**
 * 自定义规则：连续两个 JSDoc 块（之间无代码）。
 *
 * 模式来源：重构把函数体替换成助手时，old_string 从函数行开始会留下原 JSDoc，
 * 新函数的 JSDoc 紧随其后——孤儿注释即"JSDoc 后面又是 JSDoc"，是本项目
 * BA48/BA54/BA55/BA75 反复出现的确定性错误特征。合法代码中一个声明只有
 * 一个 JSDoc，连续两块必有残留。
 */
const noDoubleJsdoc = {
  meta: {
    type: 'problem',
    docs: { description: '连续两个 JSDoc 块（孤儿 JSDoc 的确定性特征）' },
    schema: [],
  },
  create(context) {
    return {
      Program(node) {
        const comments = context.sourceCode.getAllComments()
          .filter(comment => comment.type === 'Block' && comment.value.startsWith('*'))
        for (let index = 1; index < comments.length; index++) {
          const previous = comments[index - 1]
          const current = comments[index]
          const between = context.sourceCode.text.slice(previous.range[1], current.range[0])
          if (/\S/.test(between)) continue
          const first = previous.value
          const before = context.sourceCode.text.slice(0, previous.range[0])
          const leading = !/\S/.test(before)
          const typeDecl = /@typedef|@callback/.test(first)
          // 豁免：文件顶部的模块横幅、@typedef/@callback 独立类型声明。
          // 报告：成对 JSDoc 之前已有代码（典型孤儿），或前者带 @param/@returns
          // 函数契约（横幅不带这些标签，文件顶部的孤儿函数注释仍能被抓住）。
          if ((!leading && !typeDecl) || (leading && /@param|@returns|@property/.test(first))) {
            context.report({
              node: current,
              message: 'JSDoc 后紧跟另一个 JSDoc：前者通常是重构残留的孤儿注释（删掉或并入后者）。',
            })
          }
        }
      },
    }
  },
}

export default [
  {
    ignores: [
      'node_modules/**',
      '.dsh-repowiki/**',
      '.trae/**',
      'test/fixtures/**',
    ],
  },
  js.configs.recommended,
  {
    files: ['index.js', 'src/**/*.js', 'scripts/**/*.mjs', 'test/**/*.js', 'test/**/*.mjs'],
    languageOptions: { globals: nodeGlobals },
  },
  {
    files: ['client.js'],
    languageOptions: { globals: browserGlobals },
  },
  {
    // DOM 集成测试直接使用 document/KeyboardEvent 等浏览器全局
    files: ['test/client-*.test.js'],
    languageOptions: { globals: browserGlobals },
  },
  {
    // 自定义本地规则（无 npm 包依赖，直接在配置内定义）
    plugins: { local: { rules: { 'no-double-jsdoc': noDoubleJsdoc } } },
    rules: {
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      eqeqeq: ['warn', 'smart'],
      'local/no-double-jsdoc': 'error',
    },
  },
]
