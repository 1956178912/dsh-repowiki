/**
 * 客户端数据层与故障路径契约：RepoWikiIcon 渲染、索引/维基/记忆装载的
 * 各类降级（坏 frontmatter、不可读页面、目录列举抖动、清单缺项、
 * JSON 超页数、crypto摘要失败、workspaceFiles 契约不满足、总览行
 * sessionIds 取值抛错、工作区列表订阅推送、无选中重载），以及视图/排序/
 * 语言筛选失效重置等交互路径。
 *
 * 手法与 client-faults.test.js 一致：真实 React + jsdom 挂载，用自定义
 * fake remote（可注入 read/list 故障与按调用次数抖动）驱动 client.js 的
 * 数据层兜底分支；挂载机制共享自 test/lib/dom-harness.mjs。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { createRoot } from 'react-dom/client'
import { loadClient, mountLoaded, act, React } from './lib/dom-harness.mjs'
import { entriesOf } from './lib/corpus-fixture.mjs'

const { dom, Page, Icon } = await loadClient()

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

/**
 * 构造自定义 fake remote：内容来自 files 映射，可注入 read 故障、
 * 按调用次数的 list 抖动与永不收尾的 read（模拟超页数）。
 * @param {{files?:Record<string,string>, readFail?:string[], listFailAt?:Map<string,number>, neverEof?:string[]}} spec
 * @returns {object} wf 桩（契约同 corpus-fixture makeCorpusWf）。
 */
function makeWf(spec = {}) {
  const files = spec.files ?? {}
  const dirs = dirsOf(files)
  const listCounts = new Map()
  return {
    async read(_sessionId, rel, range, _signal) {
      if ((spec.readFail ?? []).includes(rel)) throw new Error('read boom')
      const text = files[rel]
      if (text === undefined) {
        return { ok: false, error: { code: 'workspace-file/not-found', message: `not found: ${rel}`, details: { path: rel } } }
      }
      if ((spec.neverEof ?? []).includes(rel)) {
        return { ok: true, value: { text: 'x', lines: 1, offset: 1, eof: false } }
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
      const n = (listCounts.get(rel) ?? 0) + 1
      listCounts.set(rel, n)
      const failAt = spec.listFailAt?.get(rel)
      if (failAt !== undefined && n >= failAt) throw new Error('list boom')
      if (rel === ASSET_DIR || dirs.has(rel)) {
        return { ok: true, value: { path: rel, entries: entriesOf(files, dirs, rel), truncated: false } }
      }
      return { ok: false, error: { code: 'workspace-file/not-found', message: `not found: ${rel}` } }
    },
  }
}

/** 带环索引：a.js 同时在 a→b→a 与 a→c→a 两条等长环上（触发并列 tie-break）。 */
const CYCLE_INDEX = JSON.stringify({
  schemaVersion: 1,
  root: '/repo',
  generatedAt: '2026-12-03T00:00:00Z',
  stats: { files: 3, symbols: 3, edges: 4, languages: { javascript: 2, rust: 1 } },
  files: [
    { path: 'a.js', lang: 'javascript', lines: 1, symbols: [{ name: 'fa', kind: 'function', exported: true }] },
    { path: 'b.js', lang: 'javascript', lines: 1, symbols: [{ name: 'fb', kind: 'function', exported: true }] },
    { path: 'c.rs', lang: 'rust', lines: 1, symbols: [{ name: 'fc', kind: 'function', exported: true }] },
  ],
  edges: [
    { from: 'a.js', to: 'b.js', line: 1, symbols: [] },
    { from: 'b.js', to: 'a.js', line: 1, symbols: [] },
    { from: 'a.js', to: 'c.rs', line: 1, symbols: [] },
    { from: 'c.rs', to: 'a.js', line: 1, symbols: [] },
  ],
})

/** 语料 A：维基子目录递归 + 坏 frontmatter + 不可读页 + 记忆坏卡/不可读卡。 */
function corpusA() {
  return makeWf({
    files: {
      [`${ASSET_DIR}/index.json`]: CYCLE_INDEX,
      [`${ASSET_DIR}/knowledge/zh/card.md`]: '---\n{"title":"卡片A","path":"a.js","lang":"javascript","locale":"zh","status":"done","tags":["t1"],"createdAt":"2026-12-01","summary":"概述A"}\n---\n# 卡片A\n正文\n',
      [`${ASSET_DIR}/wiki/zh/sub/inner.md`]: '---\n{"title":"内部页"}\n---\n内部正文\n',
      [`${ASSET_DIR}/wiki/zh/sub/badfm.md`]: '---\n{这不是JSON}\n---\n坏前沿页\n',
      [`${ASSET_DIR}/wiki/zh/sub/unreadable.md`]: '# 占位\n',
      [`${ASSET_DIR}/memory/zh/card.md`]: '---\n{"title":"记忆A","status":"done","tags":["m"]}\n---\n# 记忆A\n正文\n',
      [`${ASSET_DIR}/memory/zh/badcard.md`]: '---\n{坏JSON}\n---\n坏卡正文\n',
      [`${ASSET_DIR}/memory/zh/readfail.md`]: '# 占位\n',
      // 存在但无 cycles 数组的基线：按 null 降级（不阻断、不误判漂移）
      [`${ASSET_DIR}/arch-baseline.json`]: '{}\n',
    },
    readFail: [
      `${ASSET_DIR}/wiki/zh/sub/unreadable.md`,
      `${ASSET_DIR}/memory/zh/readfail.md`,
    ],
  })
}

/** 单工作区列表（可扩展多工作区）。 */
function workspacesWith(items) {
  return {
    list: {
      getSnapshot: () => ({ items }),
      subscribe: () => () => {},
    },
  }
}

const W1 = { workspaceId: 'w1', path: '/repo', title: '本仓库', sessionIds: ['s1'], createdAt: '', updatedAt: '' }

test('侧栏入口图标渲染 currentColor SVG 且无背景 tile', () => {
  const container = globalThis.document.createElement('div')
  globalThis.document.body.appendChild(container)
  const root = createRoot(container)
  act(() => {
    root.render(React.createElement(Icon, { size: 20 }))
  })
  const svg = container.querySelector('svg')
  assert.ok(svg, '渲染 SVG')
  assert.equal(svg.getAttribute('aria-hidden'), 'true', '装饰性图标隐藏于读屏器')
  assert.equal(svg.getAttribute('stroke'), 'currentColor', '描边随侧栏文字色')
  assert.equal(svg.getAttribute('fill'), 'none', '无背景 tile')
  assert.equal(svg.getAttribute('width'), '20', 'size 透传到边长')
  assert.ok(svg.querySelectorAll('path').length >= 3, '书本+书脊+符号行三组路径')
})

test('语料 A：维基子目录递归、坏 frontmatter 与不可读页都不阻断装载', async () => {
  const { container } = await mountLoaded({ Page, wf: corpusA(), workspaces: workspacesWith([W1]) })
  const text = container.textContent
  assert.ok(text.includes('卡片A'), '知识卡仍登记')
  assert.ok(text.includes('statFiles'), '统计行渲染')
  // 坏 frontmatter 的维基页按文件名兜底（badfm 标题退化为文件名）
  assert.ok(!text.includes('这不是JSON'), '坏 frontmatter 不泄漏到界面')
})

test('语料 A：等长双环触发并列 tie-break，列表视图渲染环徽章', async () => {
  const { container } = await mountLoaded({ Page, wf: corpusA(), workspaces: workspacesWith([W1]) })
  // 切到列表视图（渲染环徽章的另一处站点）
  const listBtn = container.querySelector('button[aria-label="viewList"]')
  assert.ok(listBtn)
  await act(async () => { listBtn.click() })
  const badge = container.querySelector('span[role="img"]')
  assert.ok(badge, '环徽章以 role=img 渲染')
  assert.ok(badge.textContent.includes('⟲'), '徽章为 ⟲ 字符')
})

test('语料 A：卡片排序按标题与更新时间路径', async () => {
  const { container } = await mountLoaded({ Page, wf: corpusA(), workspaces: workspacesWith([W1]) })
  const sortSel = container.querySelector('select[aria-label="sortBy"]')
  assert.ok(sortSel)
  await act(async () => {
    sortSel.value = 'title'
    sortSel.dispatchEvent(new dom.window.Event('change', { bubbles: true }))
  })
  await act(async () => {
    sortSel.value = 'updated'
    sortSel.dispatchEvent(new dom.window.Event('change', { bubbles: true }))
  })
  assert.ok(container.textContent.includes('卡片A'), '切换排序键后卡片仍渲染')
})

test('维基 locale 目录列举抖动（第二次失败）时维基降级为空不崩', async () => {
  const wf = makeWf({
    files: {
      [`${ASSET_DIR}/index.json`]: CYCLE_INDEX,
      [`${ASSET_DIR}/wiki/zh/sub/inner.md`]: '---\n{"title":"内部页"}\n---\n内部正文\n',
    },
    // 总览统计先消费一次 wiki/zh 列举（计 docs），chooseAssetLocale 再消费一次
    // （抖动失败 → 回退取首个 locale），collect 的第三次列举同样失败 → 返回空数组
    listFailAt: new Map([[`${ASSET_DIR}/wiki/zh`, 2]]),
  })
  const { container } = await mountLoaded({ Page, wf, workspaces: workspacesWith([W1]) })
  assert.ok(container.textContent.includes('statFiles'), '维基为空时索引统计仍装载')
  assert.ok(!container.textContent.includes('内部页'), '维基列表降级为空')
})

test('记忆 locale 目录列举抖动（第二次失败）时记忆降级为空不崩', async () => {
  const wf = makeWf({
    files: {
      [`${ASSET_DIR}/index.json`]: CYCLE_INDEX,
      [`${ASSET_DIR}/memory/zh/card.md`]: '---\n{"title":"记忆A","status":"done","tags":["m"]}\n---\n# 记忆A\n正文\n',
    },
    listFailAt: new Map([[`${ASSET_DIR}/memory/zh`, 2]]),
  })
  const { container } = await mountLoaded({ Page, wf, workspaces: workspacesWith([W1]) })
  assert.ok(container.textContent.includes('statFiles'), '记忆为空时其余装载不受影响')
})

/** 带占位符的文案函数：让内部 tt 的 {code} 插值可见。 */
const tWithCode = (key) => (key === 'loadFailed' ? 'loadFailed {code}' : key)

test('workspaceFiles 契约不满足时整体降级为错误状态', async () => {
  const { container } = await mountLoaded({ Page, wf: {}, workspaces: workspacesWith([W1]), t: tWithCode })
  assert.ok(container.querySelector('div[role="alert"]'), '错误状态以 role=alert 上屏')
  assert.ok(container.textContent.includes('workspace-file/unavailable'), '契约错误码上屏')
})

test('总览行 sessionIds 取值抛错时总览降级为 error 不崩', async () => {
  const broken = {
    workspaceId: 'w2', path: '/broken', title: '坏库', createdAt: '', updatedAt: '',
    get sessionIds() { throw new Error('session boom') },
  }
  const { container } = await mountLoaded({
    Page,
    wf: corpusA(),
    workspaces: workspacesWith([broken, W1]),
    select: false,
  })
  assert.ok(container.textContent.length > 0, '总览 error 状态下页面不崩')
})

test('index.json 永不收尾时按超页数报错降级', async () => {
  const wf = makeWf({
    files: { [`${ASSET_DIR}/index.json`]: CYCLE_INDEX },
    neverEof: [`${ASSET_DIR}/index.json`],
  })
  const { container } = await mountLoaded({ Page, wf, workspaces: workspacesWith([W1]), t: tWithCode })
  assert.ok(container.querySelector('div[role="alert"]'), '错误状态以 role=alert 上屏')
  assert.ok(container.textContent.includes('too-large'), '超页数错误码上屏')
})

test('crypto 摘要失败时维基签名退化为空串不阻断装载', async () => {
  const realCrypto = globalThis.crypto
  Object.defineProperty(globalThis, 'crypto', {
    value: { subtle: { digest: async () => { throw new Error('digest boom') } } },
    writable: true, configurable: true,
  })
  try {
    const { container } = await mountLoaded({ Page, wf: corpusA(), workspaces: workspacesWith([W1]) })
    assert.ok(container.textContent.includes('statFiles'), '摘要失败不阻断装载')
  } finally {
    Object.defineProperty(globalThis, 'crypto', { value: realCrypto, writable: true, configurable: true })
  }
})

test('工作区列表订阅推送后下拉出现新工作区', async () => {
  let added = false
  const workspaces = {
    list: {
      getSnapshot: () => ({ items: added ? [W1, { ...W1, workspaceId: 'w2', title: '新库' }] : [W1] }),
      subscribe: (cb) => { setTimeout(() => { added = true; cb() }, 20); return () => {} },
    },
  }
  const { container } = await mountLoaded({ Page, wf: corpusA(), workspaces, waitMs: 260 })
  const select = container.querySelector('#repowiki-workspace')
  assert.ok(select, '工作区下拉存在')
  assert.ok([...select.options].some(o => o.textContent.includes('新库')), '订阅推送后新工作区选项出现')
})

test('无选中工作区时点重载清空总览行并回到 idle', async () => {
  const { container } = await mountLoaded({ Page, wf: corpusA(), workspaces: workspacesWith([W1]), select: false })
  const reloadBtn = container.querySelector('button[aria-label="reload"]')
  assert.ok(reloadBtn, '重载按钮存在')
  await act(async () => { reloadBtn.click() })
  assert.ok(container.textContent.length > 0, '重载后页面不崩')
})

test('语言筛选在切换工作区后失效时自动重置', async () => {
  const w1 = W1
  const w2 = { ...W1, workspaceId: 'w2', path: '/repo2', title: '二库', sessionIds: ['s2'] }
  const wf = corpusA()
  const baseRead = wf.read.bind(wf)
  // 二库会话返回无 rust 的索引：rust 筛选在二库上失效
  wf.read = async (sessionId, rel, range, signal) => {
    const res = await baseRead(sessionId, rel, range, signal)
    if (res.ok && rel === `${ASSET_DIR}/index.json` && sessionId === 's2') {
      const doc = JSON.parse(res.value.text)
      doc.stats = { ...doc.stats, languages: { javascript: 2 } }
      doc.files = doc.files.filter(f => f.lang !== 'rust')
      return { ...res, value: { ...res.value, text: JSON.stringify(doc) } }
    }
    return res
  }
  const { container } = await mountLoaded({ Page, wf, workspaces: workspacesWith([w1, w2]) })
  // 先在 w1 上选 rust 语言筛选
  const langSel = container.querySelector('select[aria-label="filterLang"]')
  assert.ok(langSel, '多语言索引应渲染语言筛选')
  await act(async () => {
    langSel.value = 'rust'
    langSel.dispatchEvent(new dom.window.Event('change', { bubbles: true }))
  })
  // 再切换到二库：rust 不在二库语言集合里 → 筛选被自动重置为空
  const select = container.querySelector('#repowiki-workspace')
  await act(async () => {
    select.value = 'w2'
    select.dispatchEvent(new dom.window.Event('change', { bubbles: true }))
  })
  await act(async () => { await new Promise(r => setTimeout(r, 200)) })
  // 切回一库：筛选已重置 → javascript 与 rust 文件都应出现
  await act(async () => {
    select.value = 'w1'
    select.dispatchEvent(new dom.window.Event('change', { bubbles: true }))
  })
  await act(async () => { await new Promise(r => setTimeout(r, 200)) })
  const text = container.textContent
  assert.ok(text.includes('a.js'), '重置后 javascript 文件可见')
  assert.ok(text.includes('c.rs'), '重置后 rust 文件同样可见（筛选未残留）')
})
