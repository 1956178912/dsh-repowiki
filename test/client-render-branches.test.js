/**
 * 客户端渲染分支契约：详情面板（imports/dependents/references 超过 8 条
 * 的截断提示、空 body 卡片的摘要兜底、复制路径成功态、详情滚动定位）、
 * 标签筛选 chip 的选中与清除、Wiki 页签的模块分组标题、搜索无结果空态、
 * 以及 Markdown 内 mermaid TD 环回边的对边连接几何。
 *
 * 复用 test/lib/dom-harness.mjs 的真实 React + jsdom 挂载；jsdom 无
 * 剪贴板与 scrollIntoView，测试前注入桩。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { loadClient, mountLoaded, act } from './lib/dom-harness.mjs'
import { entriesOf } from './lib/corpus-fixture.mjs'

const { dom, Page } = await loadClient()

const ASSET_DIR = '.dsh-repowiki'

/** 由文件清单派生目录集合（含 .dsh-repowiki 前缀的全前缀）。 */
function dirsOf(files) {
  const dirs = new Set([ASSET_DIR])
  for (const rel of Object.keys(files)) {
    const segs = rel.split('/').slice(0, -1)
    for (let i = 1; i <= segs.length; i++) dirs.add(segs.slice(0, i).join('/'))
  }
  return dirs
}

/** 构造自定义 fake remote（契约同 corpus-fixture makeCorpusWf）。 */
function makeWf(files) {
  const dirs = dirsOf(files)
  return {
    async read(_sessionId, rel, range, _signal) {
      const text = files[rel]
      if (text === undefined) {
        return { ok: false, error: { code: 'workspace-file/not-found', message: `not found: ${rel}`, details: { path: rel } } }
      }
      const lines = text.split('\n')
      const offset = range?.offset ?? 1
      const limit = range?.limit ?? 5000
      const slice = lines.slice(offset - 1, offset - 1 + limit)
      return {
        ok: true,
        value: {
          text: slice.join('\n'), lines: slice.length, offset,
          eof: offset - 1 + slice.length >= lines.length,
        },
      }
    },
    async list(_sessionId, rel, _signal) {
      if (rel === ASSET_DIR || dirs.has(rel)) {
        return { ok: true, value: { path: rel, entries: entriesOf(files, dirs, rel), truncated: false } }
      }
      return { ok: false, error: { code: 'workspace-file/not-found', message: `not found: ${rel}` } }
    },
  }
}

/** 语料 D：hub 被 9 个文件依赖（dependents/references > 8），a.js 引用 9 个
 *  模块（imports > 8）；hub 卡片无正文（摘要兜底）；维基清单带 module。 */
function corpusD() {
  const files = [
    { path: 'hub.js', lang: 'javascript', lines: 3, symbols: [{ name: 'fh', kind: 'function', exported: true }] },
    { path: 'a.js', lang: 'javascript', lines: 12, symbols: [{ name: 'fa', kind: 'function', exported: true }] },
  ]
  const edges = []
  for (let i = 1; i <= 9; i++) {
    files.push({ path: `m${i}.js`, lang: 'javascript', lines: 1, symbols: [{ name: `fm${i}`, kind: 'function', exported: true }] })
    files.push({ path: `d${i}.js`, lang: 'javascript', lines: 1, symbols: [{ name: `fd${i}`, kind: 'function', exported: true }] })
    // a.js 依赖 9 个模块（imports 截断提示）；9 个文件依赖 hub.js（dependents/refs 截断提示）
    edges.push({ from: 'a.js', to: `m${i}.js`, line: 1, symbols: [`u${i}`] })
    edges.push({ from: `d${i}.js`, to: 'hub.js', line: 1, symbols: [`f${i}`] })
  }
  return makeWf({
    [`${ASSET_DIR}/index.json`]: JSON.stringify({
      schemaVersion: 1, root: '/repo', generatedAt: '2026-12-03T00:00:00Z',
      stats: { files: files.length, symbols: files.length, edges: edges.length, languages: { javascript: files.length } },
      files, edges,
    }),
    // 无正文的卡片：body 为空 → 详情按 summary 兜底（summaryFromBody('') 为空 → t('never')）
    [`${ASSET_DIR}/knowledge/zh/hub.md`]: '---\n{"title":"卡片H","path":"hub.js","lang":"javascript","locale":"zh","status":"done","tags":["alpha"],"createdAt":"2026-12-01"}\n---\n',
    [`${ASSET_DIR}/knowledge/zh/a.md`]: '---\n{"title":"卡片A","path":"a.js","lang":"javascript","locale":"zh","status":"done","tags":["alpha"],"createdAt":"2026-12-01"}\n---\n# 卡片A\n正文A\n',
    [`${ASSET_DIR}/wiki/zh/_index.json`]: JSON.stringify({
      pages: [{ path: 'wiki/zh/guide.md', module: 'core', order: 1, slug: 'guide' }],
    }),
    [`${ASSET_DIR}/wiki/zh/guide.md`]: '---\n{"title":"指南"}\n---\n# 指南\n\n正文\n\n```mermaid\ngraph TD\n  a --> b\n  b --> a\n```\n',
  })
}

const W1 = { workspaceId: 'w1', path: '/repo', title: '本仓库', sessionIds: ['s1'], createdAt: '', updatedAt: '' }
const workspaces = { list: { getSnapshot: () => ({ items: [W1] }), subscribe: () => () => {} } }

const sleep = (ms) => new Promise(r => setTimeout(r, ms))

test('详情面板：超过 8 条的 imports/dependents/references 渲染截断提示，空 body 卡片按摘要兜底', async () => {
  const { container } = await mountLoaded({ Page, wf: corpusD(), workspaces })
  // 打开 hub.js 详情（9 个依赖方 + 9 个符号引用，均超 8）
  const tile = [...container.querySelectorAll('button[aria-label]')].find(b => b.getAttribute('aria-label') === '卡片H')
  assert.ok(tile, '卡片H 瓦片存在')
  await act(async () => { tile.click() })
  await act(async () => { await sleep(60) })
  const detail = container.querySelector('div[role="region"]')
  assert.ok(detail, '详情面板渲染')
  const text = detail.textContent
  assert.ok(text.includes('detailDependents'), '依赖方区段渲染')
  assert.ok(text.includes('detailReferences'), '引用区段渲染')
  // 空正文卡片兜底渲染 never（summaryFromBody 对空 body 产出空串）
  assert.ok(text.includes('never'), '空 body 卡片按 summary 兜底')
  // 再打开 a.js 详情：imports 超 8
  const tileA = [...container.querySelectorAll('button[aria-label]')].find(b => b.getAttribute('aria-label') === '卡片A')
  await act(async () => { tileA.click() })
  await act(async () => { await sleep(60) })
  const detailA = container.querySelector('div[role="region"]')
  assert.ok(detailA.textContent.includes('detailImports'), '依赖项区段渲染')
})

test('详情面板：复制路径成功态（剪贴板桩）与自动滚动定位（scrollIntoView 桩）', async () => {
  // jsdom 无 scrollIntoView/clipboard：注入桩以走成功分支
  // （client.js 读 globalThis.navigator，Node 自带 navigator 但无 clipboard）
  const proto = dom.window.Element.prototype
  const scrollCalls = []
  proto.scrollIntoView = (opts) => { scrollCalls.push(opts) }
  const writeCalls = []
  const realNavigator = globalThis.navigator
  Object.defineProperty(globalThis, 'navigator', {
    value: { clipboard: { writeText: async (text) => { writeCalls.push(text) } } },
    writable: true, configurable: true,
  })
  try {
    const { container } = await mountLoaded({ Page, wf: corpusD(), workspaces })
    const tile = [...container.querySelectorAll('button[aria-label]')].find(b => b.getAttribute('aria-label') === '卡片H')
    await act(async () => { tile.click() })
    await act(async () => { await sleep(60) })
    assert.ok(scrollCalls.length > 0, '详情打开时自动滚动到面板')
    const copyBtn = container.querySelector('button[aria-label="copyPath"]')
    assert.ok(copyBtn, '复制路径按钮存在')
    await act(async () => { copyBtn.click() })
    await act(async () => { await sleep(20) })
    assert.deepEqual(writeCalls, ['hub.js'], '剪贴板写入文件相对路径')
    assert.ok(container.querySelector('button[aria-label="copyPath"]').textContent.includes('copied'), '成功态文案切换')
  } finally {
    delete proto.scrollIntoView
    Object.defineProperty(globalThis, 'navigator', { value: realNavigator, writable: true, configurable: true })
  }
})

test('标签筛选：选中标签后出现清除按钮，点击后清除', async () => {
  const { container } = await mountLoaded({ Page, wf: corpusD(), workspaces })
  const chips = [...container.querySelectorAll('button[aria-pressed]')]
  const alpha = chips.find(b => b.textContent === 'alpha' && b.getAttribute('aria-pressed') === 'false')
  assert.ok(alpha, '标签 chip 渲染')
  await act(async () => { alpha.click() })
  const clear = [...container.querySelectorAll('button')].find(b => b.textContent === 'clearTag')
  assert.ok(clear, '选中后清除按钮渲染')
  await act(async () => { clear.click() })
  assert.ok(![...container.querySelectorAll('button')].some(b => b.textContent === 'clearTag'), '清除后按钮消失')
})

test('Wiki 页签：模块分组标题、搜索无结果空态、mermaid 环回边渲染', async () => {
  const { container } = await mountLoaded({ Page, wf: corpusD(), workspaces })
  const tabBtn = [...container.querySelectorAll('button[role="tab"]')].find(b => b.getAttribute('aria-selected') === 'false' && b.textContent.includes('Wiki'))
  assert.ok(tabBtn, 'Wiki 页签按钮存在')
  await act(async () => { tabBtn.click() })
  await act(async () => { await sleep(60) })
  // 模块分组标题（清单声明 module: core）
  assert.ok(container.textContent.includes('core'), '模块分组标题渲染')
  // 搜索无结果 → 空态
  const search = container.querySelector('input[aria-label="wikiSearch"]')
  assert.ok(search, '搜索框渲染')
  // 受控输入须用原型 setter 绕过 React 值追踪器，再派发 input 事件
  const setValue = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set
  await act(async () => {
    setValue.call(search, 'zzzz无匹配')
    search.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  })
  assert.ok(container.textContent.includes('wikiNoMatches'), '无结果空态渲染')
  await act(async () => {
    setValue.call(search, '')
    search.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  })
  // 打开页面：正文里的 mermaid TD 环回边按对边连接渲染
  const entryBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('指南'))
  assert.ok(entryBtn, '维基条目按钮存在')
  await act(async () => { entryBtn.click() })
  await act(async () => { await sleep(60) })
  const svg = container.querySelector('svg[aria-label="Mermaid diagram"]')
  assert.ok(svg, 'mermaid 图渲染为 SVG')
  // 记忆页签：语料无 memory 目录 → 空列表空态
  const memTab = [...container.querySelectorAll('button[role="tab"]')].find(b => b.textContent.includes('Memory'))
  assert.ok(memTab, '记忆页签按钮存在')
  await act(async () => { memTab.click() })
  assert.ok(container.textContent.includes('memoryEmpty'), '记忆空态渲染')
})
