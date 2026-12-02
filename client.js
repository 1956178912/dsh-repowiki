/**
 * dsh-repowiki 客户端模块（切片 1 + 切片 3：Repo Wiki 面板）。
 *
 * 形态遵循官方 UI 插件约定（dsh-doc ui-plugin.md + practices.md）：
 * - window.__ModuleLoader__.load 注册懒工厂，id 等于包名；
 * - React 来自浏览器模块表（require('react')），无重复安装；
 * - inject 声明客户端服务（slots/locale/uiWorkspace/workspaces/remote）；
 * - 注册随 ctx.effect 生命周期回收（generator effect 形态）；
 * - 主题一律用官方 --dsw-* 令牌（--dsw-alias-* 颜色/语义：label-primary/
 *   secondary 文字、label-on-color 反色、bg-layer-1/2 背景、border-l2 边框、
 *   state-business/done/error 状态色；--dsw-radius-sm/md/xs 圆角）并带字面量
 *   回退。令牌名已经静态实证：dsh-client-ui-theme 的 design-platform.css
 *   定义全部 264 个 alias 令牌（含深色 body[data-ds-dark-theme] 重定义），
 *   base.css 定义 radius 尺寸令牌，主前端壳 CSS 使用 var(--dsw-*) 348+ 处
 *   （v0.13.1 修正：此前 color-* 令牌名不存在，深色模式失效；v0.21.0 补
 *   实证并将状态点蓝色改为 state-done-primary 紫色，与灰色未生成点拉开
 *   色相；v0.28.0 圆角改用 --dsw-radius-* 令牌，与官方管理页行模式对齐）；
 * - 控件自绘（不 require dsh-client-ui-primitives，该包不保证稳定）。
 *
 * 注入点（官方已分配空间的 seat，见 docs/adr/0004）：
 * - sidebar.panellist：侧栏"自动化任务"同级的 Repo Wiki 入口图标；
 * - main（key=repowiki）：与任务页并列的独立页面。
 *
 * 数据通道（ui-plan 切片 1）：
 * - 选中工作区经 WorkspaceView.sessionIds 取任一会话 id（冷会话亦可授权），
 *   再经 ctx.remote.workspaceFiles.read/list 读取该工作区 .dsh-repowiki/：
 *   index.json（统计与候选文件）、knowledge/<locale>/*.md（卡片）、
 *   wiki/<locale>/*.md（文档计数）。
 * - read 按页返回（默认上限 5000 行/页），调用方负责翻页拼接至 eof。
 * - 错误为 RemoteError（如 workspace-file/not-found），面板区分"尚未生成"
 *   与"读取失败"，不向前端抛堆栈。
 *
 * 更新检测（ui-plan 切片 3）：卡片 frontmatter 的 sourceDigest 与索引
 * digest 不一致 → staleSet，驱动统计行的"待更新"提示与筛选页签。
 * Wiki 页签（切片 3）：列出 wiki/<locale>/ 页面并以**排版文字**呈现
 * （零依赖 Markdown 渲染器见下方 renderMarkdown：标题/列表/代码围栏/
 * 引用/加粗/行内代码/链接；frontmatter 跳过）。**
 * 生成动作用 v0.3.0 已验证的 startSession(workspaceId, ...)（见
 * docs/checkpoints/phase-ui2.md 对 ui-plan startSession(undefined) 提案的
 * 取舍）：面板选择哪个工作区，生成就落在哪个工作区的新会话。
 */

/** 客户端文案命名空间（与 bundle 的 locale/*.json 的 meta 无关）。 */
const NS = 'repowiki.ui'

/** 侧栏面板键（main slot 的 key，框架据此把侧栏点击导航到页面）。 */
const PANEL_KEY = 'repowiki'

/** 工作区内的资产目录（相对工作区根）。 */
const ASSET_DIR = '.dsh-repowiki'

/** 单页行数上限（Host 配置 maxLines 的默认值，超过会被拒）。 */
const READ_PAGE_LINES = 5000

/** 单文件最多读取页数（Markdown 等：超出按截断处理）。 */
const READ_MAX_PAGES = 12

/**
 * JSON 资产（index/清单）的页数上限。索引随仓库规模增长，5000 文件上限下
 * index.json 可达数十万行；12 页（6 万行）会在大型仓库上截断成坏 JSON。
 */
const READ_MAX_PAGES_JSON = 120

/** 并发读取卡片的最大请求数（避免一次性打出大量 Remote 调用）。 */
const CARD_CONCURRENCY = 6

/** 总览模式并发统计的工作区数（每工作区 3 次 Remote 调用，限流）。 */
const OVERVIEW_CONCURRENCY = 3

/** 客户端文案（中英）。 */
const DICTS = {
  zh: {
    panel: 'Repo Wiki',
    title: 'Repo Wiki',
    subtitle: '为工作区生成符号索引、知识卡片与 Wiki',
    workspace: '工作区',
    pickHint: '选择要生成知识库的工作区',
    modeOverview: '总览',
    modeSingle: '单库',
    empty: '暂无工作区。请先在侧栏添加工作区。',
    actionIndex: '生成索引',
    actionExtract: '生成知识卡片',
    actionGenerate: '生成 Wiki',
    actionAll: '一键生成全部',
    note: '生成在所选工作区的新会话中执行（模型调用 repowiki-* 工具）；产物写入该工作区目录的 .dsh-repowiki/，随 Git 共享。',
    needWorkspace: '请先选择工作区。',
    failed: '发起失败，请重试。',
    actionFailed: '操作失败',
    busy: '已在新会话中开始，可在会话中查看进度。',
    reload: '刷新',
    loading: '正在读取工作区知识库 …',
    noSession: '该工作区暂无会话。请先在该工作区打开一次会话（或生成一次），面板才能读取其文件。',
    noAsset: '该工作区尚未生成知识库。用上方按钮生成索引与卡片。',
    loadFailed: '读取失败：{code}',
    retry: '重试',
    filterAll: '全部',
    filterGenerated: '已生成',
    filterPending: '未生成',
    searchPlaceholder: '搜索标题 / 路径 / 标签 / 符号 / 正文 …',
    viewGrid: '网格视图',
    viewList: '列表视图',
    groupBy: '按模块分组',
    groupRoot: '根目录',
    statFiles: '文件 {n}',
    statSymbols: '符号 {n}',
    statCards: '卡片 {n}',
    statDocs: '文档 {n}',
    statCalls: '调用 {calls} · 外部 {external} · 歧义 {ambiguous} · 未解析 {unresolved}{truncated}',
    statCallsTruncated: '（已截断）',
    statCallsUnavailable: '调用统计不可用（需重建索引）',
    statCallsHint: '调用图为精度优先的词法归因：外部=已知外部 API（正确不建边），歧义=同名候选不猜测，未解析=真实召回缺口；截断表示触及全库上限。',
    statLangs: '语言 {n}',
    statSkipped: '跳过文件 {n}',
    statSkippedHint: '索引时跳过的源文件（不可读或超过单文件上限）',
    statWarnings: '索引告警 {n}',
    statWarningsHint: '索引阶段发现的告警（如 Go internal 越界导入、跳过文件）',
    warningsDetails: '索引告警明细',
    warningsToggleHint: '点击展开全部告警',
    hubLabel: '高风险入口',
    hubHint: '被最多文件依赖（改动影响面最大）',
    coreLabel: '核心文件',
    coreHint: '按静态 import 图 PageRank 排名（计入间接重要性，与 fan-in 互补）',
    baselineLabel: '架构基线',
    baselineHint: '来自 .dsh-repowiki/arch-baseline.json（npm run verify:arch -- --update 生成）；新增循环与当前索引的强连通分量对比',
    baselineNewCycles: '新增循环 {n}',
    baselineNoNewCycles: '无新增循环',
    baselineResolved: '已修复 {n}',
    baselineScore: '架构分 {score}',
    baselineCeilings: '重复块 {duplicates} · 高复杂度 {high} · 最大复杂度 {max}',
    baselineSample: '新增循环示例：{routes}',
    cycleBadgeHint: '参与 {n} 个文件的循环依赖',
    cycleBadgeRoute: '（如 {route}）',
    openFile: '打开 {path}',
    filterLang: '语言筛选',
    allLangs: '全部语言',
    langDistribution: '语言分布',
    langsMore: '另有 {n} 种',
    gitBranch: '分支 {name}',
    lastExtract: '上次抽取 {n} 张 · 失败 {failed} · 重试 {retried}',
    updated: '最近更新：{when}',
    never: '尚未生成卡片',
    pending: '未生成',
    pendingHint: '该文件尚未生成知识卡片。',
    emptySearch: '没有匹配“{q}”的结果。',
    emptyCards: '暂无知识卡片，用上方按钮生成。',
    emptyGenerated: '还没有已生成的卡片。',
    emptyDone: '所有索引文件都已生成卡片。',
    emptyStale: '没有需要更新的卡片。',
    staleFilter: '待更新',
    staleHint: '{n} 张卡片待更新（源文件已变化）',
    sortBy: '排序',
    sortPath: '按路径',
    sortTitle: '按标题',
    sortUpdated: '按更新时间',
    tagsLabel: '标签',
    clearTag: '清除标签',
    loadMore: '加载更多（剩余 {n}）',
    showing: '已显示 {shown} / {total}',
    wikiSearch: '搜索 Wiki 页面 …',
    wikiGeneral: '页面',
    wikiOrphan: '未入清单',
    wikiRangeBadge: '越界 {n}',
    wikiRangeHint: '{n} 处引用超出索引记录的文件行数',
    wikiIssueSummary: '引用问题：{outOfRange} 处行号越界 · {unchecked} 处未检查',
    wikiCoverageBadge: '未覆盖 {n}',
    wikiCoverageHint: '{n} 处引用没有内容指纹（{reasons}），无法做漂移检查',
    wikiCoverageSummary: '引用指纹：{tracked}/{total} 已记录 · {untracked} 未覆盖（{reasons}）',
    wikiCoverageLegacy: '引用指纹：清单无指纹记录（{total} 处引用）',
    wikiFailedSummary: '上次生成失败 {n} 页',
    wikiFailedHint: '失败页：{pages}',
    wikiMissingSummary: '清单中 {n} 页在磁盘缺失',
    wikiMissingHint: '缺失页：{pages}',
    wikiStaleCards: 'Wiki 落后于当前输入：生成后卡片或依赖图已变化，请重新生成',
    wikiStaleMemory: 'Wiki 落后于已采信记忆：生成后记忆已变化，请重新生成',
    wikiInvalidSummary: '清单中 {n} 页路径非法或与文件位置不符',
    wikiInvalidHint: '非法页：{pages}',
    wikiDuplicateSummary: '{n} 处重复页面 slug 或清单路径',
    wikiDuplicateHint: '重复项：{pages}',
    wikiOnlyUntracked: '仅看未覆盖（{n}）',
    wikiNoMatches: '没有符合条件的页面。',
    wikiReasonUnreadable: '不可读 {n}',
    wikiReasonRange: '行号非法 {n}',
    wikiReasonCap: '读取上限 {n}',
    wikiReasonUnknown: '原因未知 {n}',
    copyPath: '复制路径',
    copied: '已复制',
    copyFailed: '复制失败（剪贴板不可用）',
    viewCards: '卡片',
    viewWiki: 'Wiki',
    viewMemory: '记忆',
    wikiBack: '返回 Wiki 列表',
    wikiEmpty: '尚未生成 Wiki 页面。',
    memoryEmpty: '尚无会话记忆。用 repowiki-memory 工具沉淀本会话知识。',
    detailClose: '关闭详情',
    detailSymbols: '符号数 {n}',
    detailGeneratedAt: '生成于 {when}',
    detailSummary: '摘要',
    detailReferences: '被引用（import 级）',
    detailImports: '依赖文件（import 级）',
    detailDependents: '依赖本文件（import 级）',
    detailImportsMore: '另有 {n} 个',
    importDepthLabel: '依赖展开深度',
    importDepthOption: '{n} 跳',
    detailWikiCitations: '被 Wiki 引用',
    detailRefsMore: '另有 {n} 条',
    detailCalledBy: '调用本文件（函数级）',
    detailCalls: '本文件调用（函数级）',
    detailCallsMore: '另有 {n} 条',
    detailTags: '标签',
  },
  en: {
    panel: 'Repo wiki',
    title: 'Repo wiki',
    subtitle: 'Generate a symbol index, knowledge cards, and a wiki for a workspace',
    workspace: 'Workspace',
    pickHint: 'Choose the workspace to build the knowledge base for',
    modeOverview: 'Overview',
    modeSingle: 'Workspace',
    empty: 'No workspaces yet. Add one from the sidebar first.',
    actionIndex: 'Build index',
    actionExtract: 'Extract cards',
    actionGenerate: 'Generate wiki',
    actionAll: 'Generate everything',
    note: 'Generation runs in a new session of the chosen workspace (the model calls the repowiki-* tools); artifacts land in that workspace .dsh-repowiki/ directory and travel with Git.',
    needWorkspace: 'Pick a workspace first.',
    failed: 'Failed to start, please retry.',
    actionFailed: 'Action failed',
    busy: 'Started in a new session; follow progress there.',
    reload: 'Reload',
    loading: 'Reading the workspace knowledge base …',
    noSession: 'This workspace has no session yet. Open one in this workspace first (or run a generation) so the panel can read its files.',
    noAsset: 'No knowledge base generated for this workspace yet. Use the buttons above to build the index and cards.',
    loadFailed: 'Read failed: {code}',
    retry: 'Retry',
    filterAll: 'All',
    filterGenerated: 'Generated',
    filterPending: 'Pending',
    searchPlaceholder: 'Search title / path / tags / symbols / content …',
    viewGrid: 'Grid view',
    viewList: 'List view',
    groupBy: 'Group by module',
    groupRoot: 'Root',
    statFiles: 'Files {n}',
    statSymbols: 'Symbols {n}',
    statCards: 'Cards {n}',
    statDocs: 'Docs {n}',
    statCalls: 'Calls {calls} · external {external} · ambiguous {ambiguous} · unresolved {unresolved}{truncated}',
    statCallsTruncated: ' (truncated)',
    statCallsUnavailable: 'Call stats unavailable (rebuild the index)',
    statCallsHint: 'The call graph is precision-first and lexical: external = known API (correctly no edge), ambiguous = same-name candidates not guessed, unresolved = genuine recall gap; truncated means the global edge budget was reached.',
    statLangs: 'Languages {n}',
    statSkipped: 'Skipped {n}',
    statSkippedHint: 'Source files skipped during indexing (unreadable or above the per-file size limit).',
    statWarnings: 'Index warnings {n}',
    statWarningsHint: 'Warnings raised while indexing (e.g. Go internal visibility violations, skipped files)',
    warningsDetails: 'Index warnings',
    warningsToggleHint: 'Click to expand all warnings',
    hubLabel: 'High-fan-in files',
    hubHint: 'Most imported files (largest change impact)',
    coreLabel: 'Core files',
    coreHint: 'Ranked by PageRank over static imports (weights indirect importance, complementing fan-in)',
    baselineLabel: 'Architecture baseline',
    baselineHint: 'From .dsh-repowiki/arch-baseline.json (written by npm run verify:arch -- --update); new cycles compare the current strongly connected components with the baseline',
    baselineNewCycles: 'new cycle(s) {n}',
    baselineNoNewCycles: 'no new cycles',
    baselineResolved: 'resolved {n}',
    baselineScore: 'architecture score {score}',
    baselineCeilings: 'duplicate blocks {duplicates} · high complexity {high} · max complexity {max}',
    baselineSample: 'new cycle examples: {routes}',
    cycleBadgeHint: 'Part of a {n}-file import cycle',
    cycleBadgeRoute: ' (e.g. {route})',
    openFile: 'Open {path}',
    filterLang: 'Filter by language',
    allLangs: 'All languages',
    langDistribution: 'Languages',
    langsMore: '+{n} more',
    gitBranch: 'Branch {name}',
    lastExtract: 'Last extract: {n} card(s) · {failed} failed · {retried} retried',
    updated: 'Last updated: {when}',
    never: 'No cards generated yet',
    pending: 'Pending',
    pendingHint: 'No knowledge card generated for this file yet.',
    emptySearch: 'No results matching "{q}".',
    emptyCards: 'No knowledge cards yet — generate them with the buttons above.',
    emptyGenerated: 'No generated cards yet.',
    emptyDone: 'Every indexed file has a card.',
    emptyStale: 'No cards need updating.',
    staleFilter: 'Stale',
    staleHint: '{n} card(s) need an update (source changed)',
    sortBy: 'Sort',
    sortPath: 'By path',
    sortTitle: 'By title',
    sortUpdated: 'By update time',
    tagsLabel: 'Tags',
    clearTag: 'Clear tag',
    loadMore: 'Load more ({n} left)',
    showing: 'Showing {shown} / {total}',
    wikiSearch: 'Search wiki pages …',
    wikiGeneral: 'Pages',
    wikiOrphan: 'Not in manifest',
    wikiRangeBadge: 'Out of range {n}',
    wikiRangeHint: '{n} citation(s) exceed the indexed line count',
    wikiIssueSummary: 'Citation issues: {outOfRange} out-of-range · {unchecked} unchecked',
    wikiCoverageBadge: 'Untracked {n}',
    wikiCoverageHint: '{n} citation(s) have no content digest ({reasons}); drift checks cannot cover them',
    wikiCoverageSummary: 'Citation digests: {tracked}/{total} tracked · {untracked} untracked ({reasons})',
    wikiCoverageLegacy: 'Citation digests: manifest has no digests ({total} citations)',
    wikiFailedSummary: '{n} page(s) failed in the last generation',
    wikiFailedHint: 'Failed pages: {pages}',
    wikiMissingSummary: '{n} manifest page(s) missing from disk',
    wikiMissingHint: 'Missing pages: {pages}',
    wikiStaleCards: 'Wiki is behind the current inputs: cards or the dependency graph changed after generation, run repowiki-generate',
    wikiStaleMemory: 'Wiki is behind the accepted memory: memory changed after generation, run repowiki-generate',
    wikiInvalidSummary: '{n} manifest page path(s) are invalid or do not match their file',
    wikiInvalidHint: 'Invalid pages: {pages}',
    wikiDuplicateSummary: '{n} duplicate page slug(s) or manifest path(s)',
    wikiDuplicateHint: 'Duplicates: {pages}',
    wikiOnlyUntracked: 'Only untracked ({n})',
    wikiNoMatches: 'No matching pages.',
    wikiReasonUnreadable: 'unreadable {n}',
    wikiReasonRange: 'invalid range {n}',
    wikiReasonCap: 'read cap {n}',
    wikiReasonUnknown: 'unknown {n}',
    copyPath: 'Copy path',
    copied: 'Copied',
    copyFailed: 'Copy failed (clipboard unavailable)',
    viewCards: 'Cards',
    viewWiki: 'Wiki',
    viewMemory: 'Memory',
    wikiBack: 'Back to the wiki list',
    wikiEmpty: 'No wiki pages generated yet.',
    memoryEmpty: 'No session memory yet. Use the repowiki-memory tool to persist knowledge from this session.',
    detailClose: 'Close details',
    detailSymbols: 'Symbols {n}',
    detailGeneratedAt: 'Generated {when}',
    detailSummary: 'Summary',
    detailReferences: 'Referenced by (import-level)',
    detailImports: 'Imports (import-level)',
    detailDependents: 'Dependents (import-level)',
    detailImportsMore: '+{n} more',
    importDepthLabel: 'Import depth',
    importDepthOption: '{n} hop(s)',
    detailWikiCitations: 'Cited by wiki',
    detailRefsMore: '+{n} more',
    detailCalledBy: 'Called by (function-level)',
    detailCalls: 'Calls (function-level)',
    detailCallsMore: '+{n} more',
    detailTags: 'Tags',
  },
}

/** 索引语言 id → 面板展示名（id 保持英文小写用于筛选值）。 */
const LANGUAGE_LABELS = {
  javascript: 'JavaScript',
  typescript: 'TypeScript',
  vue: 'Vue',
  svelte: 'Svelte',
  astro: 'Astro',
  gdscript: 'GDScript',
  python: 'Python',
  go: 'Go',
  rust: 'Rust',
  java: 'Java',
  csharp: 'C#',
  kotlin: 'Kotlin',
  php: 'PHP',
  ruby: 'Ruby',
  swift: 'Swift',
  scala: 'Scala',
  dart: 'Dart',
  elixir: 'Elixir',
  lua: 'Lua',
  zig: 'Zig',
  gleam: 'Gleam',
  shell: 'Shell',
  r: 'R',
  julia: 'Julia',
  nim: 'Nim',
  ocaml: 'OCaml',
  haskell: 'Haskell',
  erlang: 'Erlang',
  solidity: 'Solidity',
  clojure: 'Clojure',
  hcl: 'HCL',
  groovy: 'Groovy',
  powershell: 'PowerShell',
  fortran: 'Fortran',
  perl: 'Perl',
  pascal: 'Pascal',
  nix: 'Nix',
  vbnet: 'Visual Basic .NET',
  tcl: 'Tcl',
  fsharp: 'F#',
  ada: 'Ada',
  verilog: 'Verilog',
  systemverilog: 'SystemVerilog',
  objc: 'Objective-C',
  coq: 'Coq',
  matlab: 'MATLAB',
  c: 'C',
  cpp: 'C++',
}

/**
 * 取语言的展示名；未知语言原样返回（不隐藏新语言）。
 * @param {string} lang - 索引语言 id。
 * @returns {string} 展示名。
 */
function languageLabel(lang) {
  return LANGUAGE_LABELS[lang] ?? lang
}

window.__ModuleLoader__.load({
  id: 'dsh-repowiki',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useMemo, useCallback, useRef, useDeferredValue } = React

    /**
     * 侧栏入口图标（装饰性占据者：点击导航由框架按 PANEL_KEY 关联）。
     * @param {object} props - 侧栏图标份额（size 等）。
     * @returns {object} SVG 元素。
     */
    function RepoWikiIcon({ size }) {
      const edge = typeof size === 'number' ? size : 18
      // 与官方产品图标集同款处理：currentColor 描边、无背景 tile，
      // 颜色随侧栏按钮文字色在明暗主题自适应（见 docs/checkpoints/phase-13-icons.md）
      return h('svg', {
        viewBox: '0 0 24 24', width: edge, height: edge, fill: 'none',
        stroke: 'currentColor', 'stroke-width': 1.7,
        'stroke-linecap': 'round', 'stroke-linejoin': 'round',
        'aria-hidden': true,
        style: { display: 'block', pointerEvents: 'none' },
      },
        // 打开的书本：两页 + 书脊
        h('path', {
          d: 'M4 6.8C6.6 5.2 9.4 5.2 12 6.8c2.6-1.6 5.4-1.6 8 0V18c-2.6-1.6-5.4-1.6-8 0-2.6-1.6-5.4-1.6-8 0z',
        }),
        h('path', { d: 'M12 6.8V18' }),
        // 页面上的符号行：符号级检索
        h('path', { d: 'M6.6 10.2h3.2M14.2 10.2h3.2M6.6 13.4h3.2M14.2 13.4h3.2' }),
      )
    }

    /* ── 数据层：workspaceFiles 远程读取（全部相对工作区根） ── */

    /**
     * 解包 RemoteResult：成功取出 .value；失败（ok:false）按 error.code
     * 抛错，由调用方 catch 后转为面板错误码。
     * @param {{ok:boolean, value?:*, error?:{code:string, message?:string}}|null} result - 远程调用结果。
     * @param {string} fallback - 结构异常时的兜底错误码。
     * @returns {*} 业务值。
     */
    function unwrapRemote(result, fallback) {
      if (result && result.ok === true) return result.value
      if (result && result.ok === false && result.error) {
        const code = typeof result.error.code === 'string' ? result.error.code : fallback
        throw { code, message: result.error.message ?? code }
      }
      throw { code: fallback, message: fallback }
    }

    /**
     * 读取一个文本文件，翻页拼接至 eof（或达页数上限）。
     * @param {object} wf - remote.workspaceFiles 命名空间。
     * @param {string} sessionId - 授权会话 id（工作区成员会话）。
     * @param {string} rel - 相对工作区根的路径。
     * @param {AbortSignal} signal - 取消信号。
     * @param {{maxPages?:number, failOnTruncate?:boolean}} [opts] - 页数上限与
     *   截断处理（JSON 资产要求完整，截断即报 too-large 而非产出坏 JSON）。
     * @returns {Promise<string>} 文件文本。
     */
    async function readFileText(wf, sessionId, rel, signal, opts = {}) {
      const maxPages = opts.maxPages ?? READ_MAX_PAGES
      const parts = []
      let offset = 1
      let eof = false
      for (let page = 0; page < maxPages; page++) {
        const res = unwrapRemote(await wf.read(sessionId, rel, { offset, limit: READ_PAGE_LINES }, signal), 'workspace-file/bad-read')
        if (!res || typeof res.text !== 'string') throw { code: 'workspace-file/bad-read', message: 'bad read result' }
        parts.push(res.text)
        if (res.eof || !res.lines) { eof = true; break }
        offset += res.lines
      }
      if (!eof && opts.failOnTruncate) {
        throw { code: 'workspace-file/too-large', message: `file exceeds ${maxPages} pages` }
      }
      return parts.join('\n')
    }

    /**
     * 读取并解析 JSON 文件（使用更大的页数预算；截断时明确报 too-large）。
     * @param {object} wf - remote.workspaceFiles 命名空间。
     * @param {string} sessionId - 授权会话 id。
     * @param {string} rel - 相对路径。
     * @param {AbortSignal} signal - 取消信号。
     * @returns {Promise<object>} 解析后的对象。
     */
    async function readJson(wf, sessionId, rel, signal) {
      const text = await readFileText(wf, sessionId, rel, signal, {
        maxPages: READ_MAX_PAGES_JSON,
        failOnTruncate: true,
      })
      return JSON.parse(text)
    }

    /**
     * 列出目录的直接子项。
     * @param {object} wf - remote.workspaceFiles 命名空间。
     * @param {string} sessionId - 授权会话 id。
     * @param {string} rel - 相对路径（空串表示工作区根）。
     * @param {AbortSignal} signal - 取消信号。
     * @returns {Promise<object[]>} WorkspaceDirectoryEntry 数组（name/type/size?）。
     */
    async function listChildren(wf, sessionId, rel, signal) {
      const res = unwrapRemote(await wf.list(sessionId, rel, signal), 'workspace-file/bad-list')
      if (!res || !Array.isArray(res.entries)) throw { code: 'workspace-file/bad-list', message: 'bad list result' }
      return res.entries
    }

    /**
     * 计资产目录某子目录（knowledge/wiki）在首个 locale 子目录下的
     * Markdown 文件数；目录缺失或不可读返回 0（总览统计不阻断于坏目录）。
     * @param {object} wf - remote.workspaceFiles 命名空间。
     * @param {string} sessionId - 授权会话 id。
     * @param {string} dir - 相对工作区根的目录（如 .dsh-repowiki/knowledge）。
     * @param {AbortSignal} signal - 取消信号。
     * @returns {Promise<number>} Markdown 文件数。
     */
    async function countDirMd(wf, sessionId, dir, signal) {
      try {
        const subs = await listChildren(wf, sessionId, dir, signal)
        const localeDir = subs.find(e => e.type === 'directory')?.name
        if (!localeDir) return 0
        const files = await listChildren(wf, sessionId, `${dir}/${localeDir}`, signal)
        return files.filter(e => e.type === 'file' && e.name.endsWith('.md')).length
      } catch {
        return 0
      }
    }

    /**
     * 装载单个工作区的知识库统计（总览模式每行一调）。
     * @param {object} wf - remote.workspaceFiles 命名空间。
     * @param {string} sessionId - 该工作区的授权会话 id（sessionIds[0]）。
     * @param {AbortSignal} signal - 取消信号。
     * @returns {Promise<{status:string, files:number, symbols:number, cards:number, docs:number, updatedAt:string}>}
     *   status 为 'ready'（有索引）/ 'no-asset'（无索引）。
     */
    async function loadWorkspaceStats(wf, sessionId, signal) {
      let idx = null
      try {
        idx = await readJson(wf, sessionId, `${ASSET_DIR}/index.json`, signal)
      } catch (err) {
        // 索引缺失按"尚未生成"呈现，不当作失败
        const code = remoteErrorCode(err)
        if (code !== 'workspace-file/not-found') throw err
      }
      if (!idx || !Array.isArray(idx.files)) {
        return { status: 'no-asset', files: 0, symbols: 0, cards: 0, docs: 0, languages: 0, branch: '', updatedAt: '' }
      }
      const [cards, docs] = await Promise.all([
        countDirMd(wf, sessionId, `${ASSET_DIR}/knowledge`, signal),
        countDirMd(wf, sessionId, `${ASSET_DIR}/wiki`, signal),
      ])
      const languageCount = idx.stats?.languages && typeof idx.stats.languages === 'object'
        ? Object.keys(idx.stats.languages).length
        : new Set(idx.files.map(f => f.lang).filter(Boolean)).size
      return {
        status: 'ready',
        files: idx.stats?.files ?? idx.files.length,
        symbols: idx.stats?.symbols ?? idx.files.reduce((a, f) => a + (Array.isArray(f.symbols) ? f.symbols.length : 0), 0),
        cards,
        docs,
        languages: languageCount,
        branch: typeof idx.git?.branch === 'string' ? idx.git.branch : '',
        updatedAt: typeof idx.generatedAt === 'string' ? idx.generatedAt : '',
      }
    }

    /**
     * 解析卡片的 JSON frontmatter 与正文（与 src/knowledge.js parseCard 同构）。
     * @param {string} text - 卡片文件内容。
     * @returns {{meta:object, body:string}|null} 失败返回 null。
     */
    function parseCardText(text) {
      // 统一 LF：CRLF 文本（Windows 检出/手写编辑器）会让 `^---\n` 边界失效，
      // frontmatter 解析失败 → 整张卡片被丢弃（瓦片退化为 pending）。
      const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(String(text ?? '').replace(/\r\n?/g, '\n'))
      if (!m) return null
      try {
        const meta = JSON.parse(m[1])
        if (typeof meta !== 'object' || meta === null) return null
        return { meta, body: m[2] }
      } catch {
        return null
      }
    }

    /**
     * 从文件路径推导模块路径（与 src/modules.js moduleOf 同构，深度上限 2）。
     * 旧索引（无 module 字段）与测试语料也据此分组。
     * @param {string} relPath - 相对仓库根的路径。
     * @returns {string} 模块路径（根目录文件为 '.'）。
     */
    function moduleFromPath(relPath) {
      const dirs = String(relPath).split('/').slice(0, -1).filter(Boolean).slice(0, 2)
      return dirs.length > 0 ? dirs.join('/') : '.'
    }

    /**
     * 为详情行收集 import 级反向引用（目标文件 → 符号 → 引用方）。
     * 与 src/references.js 同语义：跳过自引用与无符号的副作用导入。
     * @param {object|null} index - 工作区 index.json。
     * @param {string} path - 当前文件的相对路径。
     * @returns {Array<{symbol:string, froms:Array<{path:string, line?:number}>}>}
     *   按符号名排序的引用列表（v5 索引带 import 行号）。
     */
    function referencesForPath(index, path) {
      const bySymbol = new Map()
      for (const edge of index?.edges ?? []) {
        if (!edge || edge.to !== path || edge.from === path) continue
        const line = Number.isInteger(edge.line) && edge.line > 0 ? edge.line : undefined
        const siteKey = `${edge.from}\u0000${line ?? 0}`
        for (const name of Array.isArray(edge.symbols) ? edge.symbols : []) {
          if (typeof name !== 'string' || name.length === 0) continue
          if (!bySymbol.has(name)) bySymbol.set(name, new Map())
          bySymbol.get(name).set(siteKey, { path: edge.from, ...(line ? { line } : {}) })
        }
      }
      return [...bySymbol.entries()]
        .map(([symbol, sites]) => ({
          symbol,
          froms: [...sites.values()].sort((a, b) => a.path.localeCompare(b.path) || (a.line ?? 0) - (b.line ?? 0)),
        }))
        .sort((a, b) => a.symbol.localeCompare(b.symbol))
    }

    /**
     * 引用位置格式化：`path:L12`，旧索引只有路径。
     * @param {{path:string, line?:number}} site - 引用位置。
     * @returns {string} 可读位置。
     */
    function formatReferenceSite(site) {
      return typeof site?.line === 'number' && site.line > 0 ? `${site.path}:L${site.line}` : site?.path ?? ''
    }

    /**
     * 函数级调用图入边：哪些函数调用了本文件定义的符号。
     * calls 是独立于 edges 的数组，故这里不会与 import 级引用混淆。
     * @param {object|null} index - 工作区 index.json。
     * @param {string} path - 当前文件相对路径。
     * @returns {Array<{path:string, line:number, symbol:string, caller:string}>}
     *   去重后按路径/行/符号排序的调用方。
     */
    function callersForPath(index, path) {
      const seen = new Set()
      const out = []
      for (const edge of Array.isArray(index?.calls) ? index.calls : []) {
        if (!edge || edge.to !== path || typeof edge.from !== 'string') continue
        const line = Number.isInteger(edge.line) && edge.line > 0 ? edge.line : 0
        const symbol = typeof edge.toSymbol === 'string' ? edge.toSymbol : ''
        const caller = typeof edge.fromSymbol === 'string' ? edge.fromSymbol : ''
        const key = `${edge.from}\u0000${line}\u0000${symbol}\u0000${caller}`
        if (seen.has(key)) continue
        seen.add(key)
        out.push({ path: edge.from, line, symbol, caller })
      }
      return out.sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line || a.symbol.localeCompare(b.symbol))
    }

    /**
     * 函数级调用图出边：本文件的函数调用了哪些文件里的符号。
     * @param {object|null} index - 工作区 index.json。
     * @param {string} path - 当前文件相对路径。
     * @returns {Array<{path:string, line:number, symbol:string, caller:string}>}
     *   去重后按路径/行/符号排序的被调方。
     */
    function calleesForPath(index, path) {
      const seen = new Set()
      const out = []
      for (const edge of Array.isArray(index?.calls) ? index.calls : []) {
        if (!edge || edge.from !== path || typeof edge.to !== 'string') continue
        const line = Number.isInteger(edge.line) && edge.line > 0 ? edge.line : 0
        const symbol = typeof edge.toSymbol === 'string' ? edge.toSymbol : ''
        const caller = typeof edge.fromSymbol === 'string' ? edge.fromSymbol : ''
        const key = `${edge.to}\u0000${line}\u0000${symbol}\u0000${caller}`
        if (seen.has(key)) continue
        seen.add(key)
        out.push({ path: edge.to, line, symbol, caller })
      }
      return out.sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line || a.symbol.localeCompare(b.symbol))
    }

    /**
     * 为详情行收集 import 级出边（本文件依赖谁），支持传递深度。
     * 与 src/references.js 的 importsFor 同语义：跳过自引用，副作用导入
     * 保留（符号为空）；depth 2-3 按 BFS 展开，最小跳数优先、去重、
     * 起点不作为自身依赖。`mutual` 标记目标文件也直接引用本文件。
     * @param {object|null} index - 工作区 index.json。
     * @param {string} path - 当前文件的相对路径。
     * @param {number} [depth] - 展开跳数（1-3，默认 1）。
     * @returns {Array<{path:string, line?:number, symbols:string[], depth:number, mutual:boolean}>}
     *   按 BFS 到达顺序排列的出边列表（旧索引无 edges 时为空）。
     */
    function importsForPath(index, path, depth = 1) {
      const maxDepth = Math.min(3, Math.max(1, Number.isFinite(depth) ? Math.floor(depth) : 1))
      const edges = Array.isArray(index?.edges) ? index.edges : []
      const reverse = new Set()
      /** @type {Map<string, object[]>} */
      const byFrom = new Map()
      for (const edge of edges) {
        if (!edge || typeof edge.from !== 'string' || typeof edge.to !== 'string') continue
        if (edge.from === edge.to) continue // 自引用不是依赖
        if (edge.to === path) reverse.add(edge.from)
        const list = byFrom.get(edge.from)
        if (list) list.push(edge)
        else byFrom.set(edge.from, [edge])
      }
      const out = []
      const seen = new Set([path])
      const queue = [{ path, depth: 0 }]
      let head = 0
      while (head < queue.length) {
        const { path: current, depth: currentDepth } = queue[head++]
        if (currentDepth >= maxDepth) continue
        for (const edge of byFrom.get(current) ?? []) {
          if (seen.has(edge.to)) continue
          seen.add(edge.to)
          const line = Number.isInteger(edge.line) && edge.line > 0 ? edge.line : undefined
          out.push({
            path: edge.to,
            ...(line ? { line } : {}),
            symbols: (Array.isArray(edge.symbols) ? edge.symbols : [])
              .filter(name => typeof name === 'string' && name.length > 0),
            depth: currentDepth + 1,
            mutual: reverse.has(edge.to),
          })
          queue.push({ path: edge.to, depth: currentDepth + 1 })
        }
      }
      return out
    }

    /**
     * 为详情行收集 import 级依赖方（谁依赖本文件），支持传递深度。
     * 与 src/references.js 的 dependentsFor 同语义：跳过自引用，副作用
     * 导入保留；depth 2-3 按反向 BFS 展开，最小跳数优先、去重、起点不
     * 作为自身依赖方。`mutual` 标记该依赖方也被本文件直接依赖。
     * @param {object|null} index - 工作区 index.json。
     * @param {string} path - 当前文件的相对路径。
     * @param {number} [depth] - 展开跳数（1-3，默认 1）。
     * @returns {Array<{path:string, line?:number, symbols:string[], depth:number, mutual:boolean}>}
     *   按 BFS 到达顺序排列的依赖方列表（旧索引无 edges 时为空）。
     */
    function dependentsForPath(index, path, depth = 1) {
      const maxDepth = Math.min(3, Math.max(1, Number.isFinite(depth) ? Math.floor(depth) : 1))
      const edges = Array.isArray(index?.edges) ? index.edges : []
      const forward = new Set()
      /** @type {Map<string, object[]>} */
      const byTo = new Map()
      for (const edge of edges) {
        if (!edge || typeof edge.from !== 'string' || typeof edge.to !== 'string') continue
        if (edge.from === edge.to) continue // 自引用不是依赖
        if (edge.from === path) forward.add(edge.to)
        const list = byTo.get(edge.to)
        if (list) list.push(edge)
        else byTo.set(edge.to, [edge])
      }
      const out = []
      const seen = new Set([path])
      const queue = [{ path, depth: 0 }]
      let head = 0
      while (head < queue.length) {
        const { path: current, depth: currentDepth } = queue[head++]
        if (currentDepth >= maxDepth) continue
        for (const edge of byTo.get(current) ?? []) {
          if (seen.has(edge.from)) continue
          seen.add(edge.from)
          const line = Number.isInteger(edge.line) && edge.line > 0 ? edge.line : undefined
          out.push({
            path: edge.from,
            ...(line ? { line } : {}),
            symbols: (Array.isArray(edge.symbols) ? edge.symbols : [])
              .filter(name => typeof name === 'string' && name.length > 0),
            depth: currentDepth + 1,
            mutual: forward.has(edge.from),
          })
          queue.push({ path: edge.from, depth: currentDepth + 1 })
        }
      }
      return out
    }

    /**
     * 单库视图的高风险入口：被最多不同文件 import 的目标（fan-in 前三）。
     * 与 src/references.js 的 topDependents 同口径：同一文件重复 import
     * 只计一次，自引用忽略，并列按路径升序。
     * @param {object|null} index - 工作区 index.json。
     * @param {number} [limit] - 返回条目上限（默认 3）。
     * @returns {Array<{path:string, dependents:number}>} 按依赖方数量降序。
     */
    function topDependentsFor(index, limit = 3) {
      /** @type {Map<string, Set<string>>} */
      const byTo = new Map()
      for (const edge of Array.isArray(index?.edges) ? index.edges : []) {
        if (!edge || typeof edge.from !== 'string' || typeof edge.to !== 'string') continue
        if (edge.from === edge.to) continue
        let set = byTo.get(edge.to)
        if (!set) {
          set = new Set()
          byTo.set(edge.to, set)
        }
        set.add(edge.from)
      }
      return [...byTo.entries()]
        .map(([path, froms]) => ({ path, dependents: froms.size }))
        .sort((a, b) => b.dependents - a.dependents || a.path.localeCompare(b.path))
        .slice(0, Math.max(1, Math.floor(limit)))
    }

    /**
     * 收集静态 import 图的邻接表与节点集合（坏边与自引用一律忽略）。
     * 只统计出现在依赖边里的文件，与 src/graph-rank.js 的入口口径一致。
     * @param {object|null} index - 工作区 index.json。
     * @returns {{out:Map<string, Set<string>>, nodes:Set<string>}} 邻接表与节点集合。
     */
    function collectImportEdges(index) {
      /** @type {Map<string, Set<string>>} */
      const out = new Map()
      const nodes = new Set()
      for (const edge of Array.isArray(index?.edges) ? index.edges : []) {
        if (!edge || typeof edge.from !== 'string' || typeof edge.to !== 'string') continue
        if (edge.from === edge.to) continue
        nodes.add(edge.from)
        nodes.add(edge.to)
        let targets = out.get(edge.from)
        if (!targets) {
          targets = new Set()
          out.set(edge.from, targets)
        }
        targets.add(edge.to)
      }
      return { out, nodes }
    }

    /**
     * 静态 import 图的 PageRank 迭代（阻尼 0.85、收敛阈值 1e-6、迭代上限
     * 50、dangling 权重均分、边已去重）。与 src/graph-rank.js 同参数。
     * @param {string[]} paths - 参与排序的节点（确定顺序）。
     * @param {Map<string, Set<string>>} out - 邻接表。
     * @returns {Map<string, number>} 节点 → 最终权重。
     */
    function pageRankIterations(paths, out) {
      const total = paths.length
      const damping = 0.85
      /** @type {Map<string, number>} */
      let rank = new Map(paths.map(path => [path, 1 / total]))
      for (let iteration = 0; iteration < 50; iteration++) {
        let dangling = 0
        for (const path of paths) {
          if (!(out.get(path)?.size)) dangling += rank.get(path) ?? 0
        }
        const base = (1 - damping) / total + (damping * dangling) / total
        /** @type {Map<string, number>} */
        const next = new Map(paths.map(path => [path, base]))
        for (const [from, targets] of out) {
          const weight = (rank.get(from) ?? 0) / targets.size
          for (const to of targets) next.set(to, (next.get(to) ?? 0) + damping * weight)
        }
        let delta = 0
        for (const path of paths) delta += Math.abs((next.get(path) ?? 0) - (rank.get(path) ?? 0))
        rank = next
        if (delta < 1e-6) break
      }
      return rank
    }

    /**
     * 核心文件排序：分数降序，并列按路径升序（保证渲染稳定）。
     * @param {{path:string, score:number}} a - 条目。
     * @param {{path:string, score:number}} b - 条目。
     * @returns {number} 排序比较值。
     */
    function rankByScoreThenPath(a, b) {
      return b.score - a.score || a.path.localeCompare(b.path)
    }

    /**
     * 单库视图的核心文件：静态 import 图上的 PageRank（前三）。
     * 与 src/graph-rank.js 同参数（阻尼 0.85、收敛阈值 1e-6、迭代上限 50、
     * 边去重、忽略自引用、dangling 权重均分），只统计出现在依赖边里的文件；
     * 同分按路径升序，保证渲染稳定。
     * @param {object|null} index - 工作区 index.json。
     * @param {number} [limit] - 返回条目上限（默认 3）。
     * @returns {Array<{path:string, score:number}>} 按分数降序。
     */
    function coreFilesFor(index, limit = 3) {
      const { out, nodes } = collectImportEdges(index)
      const paths = [...nodes].sort()
      if (paths.length === 0) return []
      const rank = pageRankIterations(paths, out)
      return paths
        .map(path => ({ path, score: Math.round((rank.get(path) ?? 0) * 1e6) / 1e6 }))
        .sort(rankByScoreThenPath)
        .slice(0, Math.max(1, Math.floor(limit)))
    }

    /**
     * 分量内从 start 做 BFS，记录每个首次到达节点的父节点。
     * 仅在分量成员内传播（跨分量节点不可达，不计入）。
     * @param {string} start - 起点（组内字典序最小的文件）。
     * @param {Map<string, string[]>} graph - 全图邻接表。
     * @param {Set<string>} members - 当前分量成员。
     * @returns {Map<string, string|null>} 节点 → 父节点（start 映射为 null）。
     */
    function bfsParents(start, graph, members) {
      /** @type {Map<string, string|null>} */
      const parent = new Map([[start, null]])
      const queue = [start]
      for (let head = 0; head < queue.length; head++) {
        const current = queue[head]
        for (const next of graph.get(current) ?? []) {
          if (next === start || !members.has(next) || parent.has(next)) continue
          parent.set(next, current)
          queue.push(next)
        }
      }
      return parent
    }

    /**
     * 沿父节点链回溯出 start → member 的路径（含两端）。
     * @param {string} member - 终点（分量成员）。
     * @param {Map<string, string|null>} parent - BFS 父节点表。
     * @returns {string[]} 路径（首为 start、尾为 member）。
     */
    function parentChainPath(member, parent) {
      const path = []
      let cursor = member
      while (cursor !== null) {
        path.push(cursor)
        cursor = parent.get(cursor) ?? null
      }
      return path.reverse()
    }

    /**
     * 候选环是否优先于当前最优（更短；并列按路径字典序）。
     * @param {string[]|null} best - 当前最优（null 表示尚无候选）。
     * @param {string[]} candidate - 候选路径（首尾均为 start）。
     * @returns {boolean} 应采用候选为 true。
     */
    function preferCycleCandidate(best, candidate) {
      if (!best || candidate.length < best.length) return true
      return candidate.length === best.length && candidate.join('\u0000') < best.join('\u0000')
    }

    /**
     * 在强连通分量内找一条从 start 出发回到 start 的最短环（与
     * src/cycles.js 同语义：BFS 后枚举回边、取最短、并列按路径字典序）。
     * 环长超过 12 个节点时返回空数组（徽章 tooltip 保持简洁）。
     * @param {string} start - 组内字典序最小的文件。
     * @param {Map<string, string[]>} graph - 全图邻接表。
     * @param {Set<string>} members - 当前分量成员。
     * @returns {string[]} 环路径（首尾均为 start）；无短环时为空。
     */
    function shortestCycleFrom(start, graph, members) {
      const parent = bfsParents(start, graph, members)
      /** @type {string[]|null} */
      let best = null
      for (const member of members) {
        if (member === start || !parent.has(member)) continue
        if (!(graph.get(member) ?? []).includes(start)) continue
        const candidate = [...parentChainPath(member, parent), start]
        if (preferCycleCandidate(best, candidate)) best = candidate
      }
      if (!best || best.length > 13) return []
      return best
    }

    /**
     * 循环分析缓存：徽章与架构基线对照共用同一份 SCC 结果，
     * 避免同一 index 在两次渲染中重复 O(V+E) 计算。
     */
    const CYCLE_ANALYSIS_CACHE = new WeakMap()

    /**
     * 文件级循环依赖分析（与 src/cycles.js 同口径的强连通分量）。
     * 前端无法 import src 模块（浏览器 bundle 自包含），故本地实现：
     * 返回文件 → 循环组大小/代表性路径，以及排序后的循环组成员（size ≥ 2）。
     * @param {object|null} index - 工作区 index.json。
     * @returns {{infos:Map<string, {size:number, sample:string[]}>, groups:string[][]}}
     *   文件级信息与循环组列表。
     */
    /**
     * 从索引边构建有向图（邻接表，目标排序保证遍历确定性）。
     * 防御性守卫：坏边（非对象/缺 from/to）、自引用边跳过；目标节点
     * 无出边时也登记为键（空数组），保证 SCC 遍历覆盖孤立节点。
     * @param {object|null} index - 工作区 index.json。
     * @returns {Map<string, string[]>} 节点 → 目标列表（按字典序）。
     */
    function buildDirectedGraph(index) {
      /** @type {Map<string, Set<string>>} */
      const edgesByFrom = new Map()
      for (const edge of Array.isArray(index?.edges) ? index.edges : []) {
        if (!edge || typeof edge.from !== 'string' || typeof edge.to !== 'string') continue
        if (edge.from === edge.to) continue // 自引用不是跨文件循环
        if (!edgesByFrom.has(edge.from)) edgesByFrom.set(edge.from, new Set())
        if (!edgesByFrom.has(edge.to)) edgesByFrom.set(edge.to, new Set())
        edgesByFrom.get(edge.from).add(edge.to)
      }
      /** @type {Map<string, string[]>} */
      const graph = new Map()
      for (const [node, targets] of edgesByFrom) graph.set(node, [...targets].sort())
      return graph
    }

    /**
     * 从栈顶弹出一个 SCC 分组（直到回到帧节点；防御性对空栈退出）。
     * @param {string[]} stack - Tarjan 运行栈。
     * @param {Set<string>} onStack - 在栈标记集合（随弹出移除）。
     * @param {string} frameNode - 分组根节点。
     * @returns {string[]} 分组成员（弹出序，未排序）。
     */
    function popCycleGroup(stack, onStack, frameNode) {
      const group = []
      for (;;) {
        const member = stack.pop()
        if (member === undefined) break // 防御性退出
        onStack.delete(member)
        group.push(member)
        if (member === frameNode) break
      }
      return group
    }

    function cycleAnalysisFor(index) {
      if (!index || typeof index !== 'object') return { infos: new Map(), groups: [] }
      const cached = CYCLE_ANALYSIS_CACHE.get(index)
      if (cached) return cached
      const graph = buildDirectedGraph(index)

      const discovery = new Map()
      const lowLink = new Map()
      const onStack = new Set()
      const stack = []
      const infos = new Map()
      /** @type {string[][]} */
      const groups = []
      let nextDiscovery = 0
      for (const start of [...graph.keys()].sort()) {
        if (discovery.has(start)) continue
        discovery.set(start, nextDiscovery)
        lowLink.set(start, nextDiscovery)
        nextDiscovery++
        stack.push(start)
        onStack.add(start)
        const frames = [{ node: start, index: 0 }]
        while (frames.length > 0) {
          const frame = frames[frames.length - 1]
          const children = graph.get(frame.node) ?? []
          if (frame.index < children.length) {
            const child = children[frame.index++]
            if (!discovery.has(child)) {
              discovery.set(child, nextDiscovery)
              lowLink.set(child, nextDiscovery)
              nextDiscovery++
              stack.push(child)
              onStack.add(child)
              frames.push({ node: child, index: 0 })
            } else if (onStack.has(child)) {
              lowLink.set(frame.node, Math.min(lowLink.get(frame.node) ?? 0, discovery.get(child) ?? 0))
            }
            continue
          }
          frames.pop()
          if (frames.length > 0) {
            const parent = frames[frames.length - 1].node
            lowLink.set(parent, Math.min(lowLink.get(parent) ?? 0, lowLink.get(frame.node) ?? 0))
          }
          if (lowLink.get(frame.node) === discovery.get(frame.node)) {
            const group = popCycleGroup(stack, onStack, frame.node)
            if (group.length > 1) {
              group.sort()
              groups.push(group)
              const sample = shortestCycleFrom(group[0], graph, new Set(group))
              for (const member of group) infos.set(member, { size: group.length, sample })
            }
          }
        }
      }
      const result = {
        infos,
        groups: groups.sort((a, b) => a.join('\u0000').localeCompare(b.join('\u0000'))),
      }
      CYCLE_ANALYSIS_CACHE.set(index, result)
      return result
    }

    /**
     * 文件 → 循环组信息（徽章用）。
     * @param {object|null} index - 工作区 index.json。
     * @returns {Map<string, {size:number, sample:string[]}>} 文件级循环信息。
     */
    function cycleInfoFor(index) {
      return cycleAnalysisFor(index).infos
    }

    /**
     * 循环组成员列表（架构基线对照用，成员已排序）。
     * @param {object|null} index - 工作区 index.json。
     * @returns {string[][]} 排序后的循环组。
     */
    function cycleGroupsFor(index) {
      return cycleAnalysisFor(index).groups
    }

    /**
     * 描述循环成员徽章（可访问名与悬停提示）。
     * 短环（≤3 个文件）附具体路径，便于定位断链位置；长环只给组大小。
     * @param {number} size - 所在循环组大小。
     * @param {string[]} [sample] - 代表性最短环路径（首尾同文件）。
     * @param {Function} tt - 插值文案函数。
     * @returns {string} 文案。
     */
    function cycleBadgeHint(size, sample, tt) {
      const base = tt('cycleBadgeHint', { n: size })
      return Array.isArray(sample) && sample.length > 2 && sample.length <= 4
        ? `${base}${tt('cycleBadgeRoute', { route: sample.join(' → ') })}`
        : base
    }

    /**
     * 归一 Wiki 引用值（剥离 `#Lx-Ly` 片段）。
     * @param {unknown} source - 清单中的引用值。
     * @returns {string} 源文件相对路径。
     */
    function normalizeWikiSource(source) {
      return typeof source === 'string' ? source.trim().split('#')[0].trim() : ''
    }

    /**
     * 查某源文件被哪些 Wiki 页面/章节引用。
     * @param {object[]} entries - 已应用清单的 Wiki 页面。
     * @param {string} path - 当前源文件相对路径。
     * @returns {Array<{slug:string,title:string,sections:string[]}>} 页面与引用章节。
     */
    function wikiCitationsForPath(entries, path) {
      const out = []
      for (const wiki of entries ?? []) {
        const sections = []
        for (const section of Array.isArray(wiki.sections) ? wiki.sections : []) {
          const cited = (Array.isArray(section?.sources) ? section.sources : [])
            .some(source => normalizeWikiSource(source) === path)
          if (cited && typeof section.heading === 'string' && section.heading) sections.push(section.heading)
        }
        const pageLevel = (Array.isArray(wiki.sources) ? wiki.sources : [])
          .some(source => normalizeWikiSource(source) === path)
        if (pageLevel || sections.length > 0) {
          out.push({
            slug: typeof wiki.slug === 'string' ? wiki.slug : '',
            title: wiki.title,
            sections: [...new Set(sections)].sort(),
          })
        }
      }
      return out.sort((a, b) => a.title.localeCompare(b.title) || a.slug.localeCompare(b.slug))
    }

    /**
     * 章节锚点（与 src/render.js anchorOf 同构，供目录链接跳转）。
     * @param {string} heading - 章节标题。
     * @param {Map<string, number>} seen - 已用锚点计数。
     * @returns {string} 锚点。
     */
    function anchorOf(heading, seen) {
      const base = String(heading)
        .trim()
        .toLowerCase()
        .replace(/[`*_~[\]()#]/g, '')
        .replace(/[^\p{L}\p{N}\s-]/gu, '')
        .replace(/\s+/g, '-')
        .replace(/^-+|-+$/g, '') || 'section'
      const count = seen.get(base) ?? 0
      seen.set(base, count + 1)
      return count === 0 ? base : `${base}-${count}`
    }

    /**
     * 客户端检索切词（与 src/search.js tokenize 同规则：拉丁词 + CJK 单字/二元组）。
     * @param {string} text - 文本。
     * @returns {string[]} token。
     */
    /**
     * 查询侧分词（与 src/search.js tokenizeQuery 同构）：CJK 连续段长度
     * ≥2 时只取双字组，避免单字误召回；单字段仍保留单字。
     * @param {string} text - 查询文本。
     * @returns {string[]} token 列表。
     */
    function tokenizeClient(text) {
      const out = []
      const re = /[a-z0-9_]+|[\u3400-\u9fff]+/g
      let match
      while ((match = re.exec(String(text ?? '').toLowerCase())) !== null) {
        const piece = match[0]
        if (/^[a-z0-9_]+$/.test(piece)) {
          out.push(piece)
          continue
        }
        if (piece.length === 1) {
          out.push(piece)
          continue
        }
        for (let i = 0; i + 1 < piece.length; i++) out.push(piece.slice(i, i + 2))
      }
      return out
    }

    /**
     * 卡片行相关性打分（标题 3 / 符号名 2 / 标签 2 / 摘要 1 / 正文 1 / 路径 1）。
     * 符号名来自索引，未生成卡片的文件也能被符号检索命中；正文覆盖"职责/
     * 关键符号/陷阱"等卡片详细内容。
     * @param {object} row - 卡片行。
     * @param {string[]} tokens - 查询 token。
     * @returns {number} 分数（0 表示不匹配）。
     */
    function scoreCard(row, tokens) {
      // 短字段在构建时统一小写；symbolText/bodyText 已在 rows 中预算小写
      const fields = [
        [String(row.card?.title ?? '').toLowerCase(), 3],
        [row.symbolText ?? '', 2],
        [String((row.card?.tags ?? []).join(' ')).toLowerCase(), 2],
        [String(row.card?.summary ?? '').toLowerCase(), 1],
        [row.bodyText ?? '', 1],
        [String(row.path ?? '').toLowerCase(), 1],
      ]
      let score = 0
      for (const token of tokens) {
        for (const [text, weight] of fields) {
          if (text.includes(token)) score += weight
        }
      }
      return score
    }

    /**
     * 从卡片正文取"概要 / Summary"节首段（与 knowledge.js cardSummaryFromBody 同构）。
     * @param {string} body - frontmatter 之后的正文。
     * @returns {string} 概要文本（缺失返回空串）。
     */
    function summaryFromBody(body) {
      const m = /## 概要 \/ Summary\n\n([\s\S]*?)(?=\n## )/.exec(body)
      return m ? m[1].trim().split('\n')[0] : ''
    }

    /**
     * 受限并发映射（避免对卡片目录一次性打出过多 Remote 调用）。
     * @param {Array} items - 待处理项。
     * @param {number} limit - 并发上限。
     * @param {(item:*, index:number)=>Promise<*>} fn - 映射函数。
     * @returns {Promise<Array>} 结果数组（保持原顺序）。
     */
    async function mapLimit(items, limit, fn) {
      const out = new Array(items.length)
      let cursor = 0
      const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
        while (cursor < items.length) {
          const index = cursor++
          out[index] = await fn(items[index], index)
        }
      })
      await Promise.all(workers)
      return out
    }

    /**
     * 判断资产目录内是否存在 Markdown（可含有限深度子目录）。
     * 面板选 locale 时以"有内容"为准：空 `knowledge/en/` 不应压过有卡片的
     * `knowledge/zh/`，否则面板会显示空集。
     * @param {object} wf - remote.workspaceFiles 命名空间。
     * @param {string} sessionId - 授权会话 id。
     * @param {string} rel - 资产目录。
     * @param {number} depth - 当前深度。
     * @param {number} maxDepth - 允许的子目录深度。
     * @param {AbortSignal} signal - 取消信号。
     * @returns {Promise<boolean>} 是否至少有一个 .md。
     */
    async function hasMarkdownAsset(wf, sessionId, rel, depth, maxDepth, signal) {
      let entries
      try {
        entries = await listChildren(wf, sessionId, rel, signal)
      } catch {
        return false
      }
      for (const entry of entries) {
        if (entry.type === 'file' && entry.name.endsWith('.md')) return true
        if (entry.type === 'directory' && depth < maxDepth
          && await hasMarkdownAsset(wf, sessionId, `${rel}/${entry.name}`, depth + 1, maxDepth, signal)) {
          return true
        }
      }
      return false
    }

    /**
     * 在候选 locale 中选实际有资产的一个：优先 UI locale，其次按名称排序；
     * 全为空时退回首选（渲染层据此显示空态而非错误）。
     * @param {object} wf - remote.workspaceFiles 命名空间。
     * @param {string} sessionId - 授权会话 id。
     * @param {string} baseDir - 资产根（knowledge/wiki/memory）。
     * @param {string[]} locales - 已排序的候选子目录。
     * @param {string} locale - 面板 locale。
     * @param {number} maxDepth - 允许的子目录深度（Wiki 的 modules/ 为 1）。
     * @param {AbortSignal} signal - 取消信号。
     * @returns {Promise<string>} 选中的 locale（无候选时为空串）。
     */
    async function chooseAssetLocale(wf, sessionId, baseDir, locales, locale, maxDepth, signal) {
      if (!locales.length) return ''
      const ordered = locales.includes(locale)
        ? [locale, ...locales.filter((name) => name !== locale)]
        : locales
      for (const candidate of ordered) {
        if (await hasMarkdownAsset(wf, sessionId, `${baseDir}/${candidate}`, 0, maxDepth, signal)) {
          return candidate
        }
      }
      return ordered[0]
    }

    /**
     * 装载某 locale 的卡片清单（优先匹配 UI locale，否则取第一个子目录）。
     * @param {object} wf - remote.workspaceFiles 命名空间。
     * @param {string} sessionId - 授权会话 id。
     * @param {string} locale - 面板 locale（zh/en）。
     * @param {AbortSignal} signal - 取消信号。
     * @returns {Promise<{locale:string, cards:object[]}>} 卡片数组。
     */
    async function loadCards(wf, sessionId, locale, signal) {
      const knowledgeDir = `${ASSET_DIR}/knowledge`
      let subs
      try {
        subs = await listChildren(wf, sessionId, knowledgeDir, signal)
      } catch {
        // 只生成了索引（还没有 knowledge/）属于正常空集，不是读取失败
        return { locale: '', cards: [] }
      }
      const locales = subs.filter(e => e.type === 'directory').map(e => e.name).sort()
      const chosen = await chooseAssetLocale(wf, sessionId, knowledgeDir, locales, locale, 0, signal)
      if (!chosen) return { locale: '', cards: [] }
      let entries
      try {
        entries = await listChildren(wf, sessionId, `${knowledgeDir}/${chosen}`, signal)
      } catch {
        // 目录在两次调用之间被删除/移走：按空集呈现，避免整页失败
        return { locale: '', cards: [] }
      }
      const cardFiles = entries.filter(e => e.type === 'file' && e.name.endsWith('.md'))
      const cards = await mapLimit(cardFiles, CARD_CONCURRENCY, async (entry) => {
        try {
          const text = await readFileText(wf, sessionId, `${knowledgeDir}/${chosen}/${entry.name}`, signal)
          const parsed = parseCardText(text)
          if (!parsed || typeof parsed.meta.path !== 'string') return null
          return {
            file: `knowledge/${chosen}/${entry.name}`,
            path: parsed.meta.path,
            title: typeof parsed.meta.title === 'string' ? parsed.meta.title : entry.name,
            tags: Array.isArray(parsed.meta.tags) ? parsed.meta.tags.slice(0, 4) : [],
            generatedAt: typeof parsed.meta.generatedAt === 'string' ? parsed.meta.generatedAt : '',
            sourceDigest: typeof parsed.meta.sourceDigest === 'string' ? parsed.meta.sourceDigest : '',
            summary: summaryFromBody(parsed.body),
            body: parsed.body,
          }
        } catch {
          // 单张坏卡不阻断整批枚举
          return null
        }
      })
      return { locale: chosen, cards: cards.filter(Boolean) }
    }

    /**
     * 装载某 locale 的 Wiki 页面清单（切片 3：面板内浏览；正文一并读取，
     * 面板直接以原文呈现，Markdown 渲染留待后续）。
     * @param {object} wf - remote.workspaceFiles 命名空间。
     * @param {string} sessionId - 授权会话 id。
     * @param {string} locale - 面板 locale。
     * @param {AbortSignal} signal - 取消信号。
     * @returns {Promise<{locale:string, entries:object[]}>} 选定 locale 与页面对象
     *   （file/title/generatedAt/text；嵌套 modules/ 目录也会递归枚举）。
     */
    async function loadWikiEntries(wf, sessionId, locale, signal) {
      const wikiDir = `${ASSET_DIR}/wiki`
      let subs
      try {
        subs = await listChildren(wf, sessionId, wikiDir, signal)
      } catch {
        return { locale: '', entries: [] }
      }
      const locales = subs.filter(e => e.type === 'directory').map(e => e.name).sort()
      const chosen = await chooseAssetLocale(wf, sessionId, wikiDir, locales, locale, 1, signal)
      if (!chosen) return { locale: '', entries: [] }

      /**
       * 递归枚举某目录下的 Markdown 页面（深度上限 3，支持 modules/）。
       * @param {string} rel - 相对工作区的目录。
       * @param {number} depth - 当前深度。
       * @returns {Promise<object[]>} 页面对象。
       */
      const collect = async (rel, depth) => {
        if (depth > 3) return []
        let entries
        try {
          entries = await listChildren(wf, sessionId, rel, signal)
        } catch {
          return []
        }
        const out = []
        for (const entry of entries) {
          const childRel = `${rel}/${entry.name}`
          if (entry.type === 'directory') {
            out.push(...await collect(childRel, depth + 1))
            continue
          }
          if (!entry.name.endsWith('.md')) continue
          try {
            const text = await readFileText(wf, sessionId, childRel, signal)
            let title = entry.name.replace(/\.md$/, '')
            let generatedAt = ''
            // frontmatter 解析在归一化 LF 的副本上进行：CRLF 检出下原始文本的
            // `---\n` 边界不成立，标题/时间戳会误退化为文件名。
            const m = /^---\n([\s\S]*?)\n---\n/.exec(text.replace(/\r\n?/g, '\n'))
            if (m) {
              try {
                const meta = JSON.parse(m[1])
                if (typeof meta.title === 'string') title = meta.title
                if (typeof meta.generatedAt === 'string') generatedAt = meta.generatedAt
              } catch {
                // 坏 frontmatter 时退化为文件名作标题
              }
            }
            out.push({ file: childRel.replace(`${ASSET_DIR}/`, ''), title, generatedAt, text })
          } catch {
            // 单页不可读不阻断整批
          }
        }
        return out
      }

      const list = await collect(`${wikiDir}/${chosen}`, 0)
      return { locale: chosen, entries: list }
    }

    /**
     * 读取 Wiki 清单（缺失/损坏返回 null，面板降级为文件枚举）。
     * @param {object} wf - remote.workspaceFiles 命名空间。
     * @param {string} sessionId - 授权会话 id。
     * @param {string} locale - 选定 locale。
     * @param {AbortSignal} signal - 取消信号。
     * @returns {Promise<object|null>} 清单文档。
     */
    async function readWikiManifest(wf, sessionId, locale, signal) {
      if (!locale) return null
      try {
        return await readJson(wf, sessionId, `${ASSET_DIR}/wiki/${locale}/_index.json`, signal)
      } catch {
        return null
      }
    }

    /**
     * 读取知识清单（`knowledge/<locale>/_index.json`），取最近一次抽取快照。
     * @param {object} wf - remote.workspaceFiles 命名空间。
     * @param {string} sessionId - 授权会话 id。
     * @param {string} locale - 选定 locale。
     * @param {AbortSignal} signal - 取消信号。
     * @returns {Promise<object|null>} 清单文档。
     */
    async function readKnowledgeManifest(wf, sessionId, locale, signal) {
      if (!locale) return null
      try {
        return await readJson(wf, sessionId, `${ASSET_DIR}/knowledge/${locale}/_index.json`, signal)
      } catch {
        return null
      }
    }

    /**
     * 解析 Wiki 引用里的文件与可选行号范围（与 src/wiki-references.js 同形）。
     * @param {unknown} value - 引用值。
     * @returns {{path:string, start?:number, end?:number}|null} 解析结果。
     */
    function parseCitation(value) {
      if (typeof value !== 'string') return null
      const raw = value.trim()
      if (!raw) return null
      const hash = raw.indexOf('#')
      const path = (hash >= 0 ? raw.slice(0, hash) : raw).trim()
      if (!path) return null
      if (hash < 0) return { path }
      const match = /^L(\d+)(?:\s*-\s*L?(\d+))?$/i.exec(raw.slice(hash + 1).trim())
      if (!match) return { path }
      const start = Number(match[1])
      const end = match[2] ? Number(match[2]) : start
      return { path, start, end }
    }

    /**
     * 收集清单页的去重引用源：页面级 sources 与章节级 sources 的并集。
     * 清单 v1 只有页面级 sources；v2 起带章节级 sections——越界/未检查/
     * 指纹覆盖率计数必须按此并集去重，否则同一来源会被重复计数。
     * @param {object|null} meta - 清单页面条目。
     * @returns {Set<string>} 去重后的引用源字符串集合。
     */
    function manifestSources(meta) {
      const sources = new Set()
      for (const source of Array.isArray(meta?.sources) ? meta.sources : []) {
        if (typeof source === 'string' && source) sources.add(source)
      }
      for (const section of Array.isArray(meta?.sections) ? meta.sections : []) {
        for (const source of Array.isArray(section?.sources) ? section.sources : []) {
          if (typeof source === 'string' && source) sources.add(source)
        }
      }
      return sources
    }

    /**
     * 判定带行号范围的引用是否越界（起点小于 1、区间倒置或超出文件行数）。
     * @param {{path:string, start:number, end?:number}} parsed - 解析后的引用。
     * @param {number} lines - 索引记录的文件行数。
     * @returns {boolean} 越界为 true。
     */
    function citationOutOfRange(parsed, lines) {
      const end = Number.isInteger(parsed.end) ? parsed.end : parsed.start
      return parsed.start < 1 || end < parsed.start || parsed.start > lines || end > lines
    }

    /**
     * 统计页面清单里的引用问题：索引有行数时可判越界，否则计入未检查。
     * 面板不做文件系统存在性检查（缺失文件由 repowiki-status 负责）。
     * @param {object|null} meta - 清单页面条目。
     * @param {Map<string, number>} lineCounts - 索引内相对路径 → 行数。
     * @returns {{outOfRange:number, unchecked:number}} 计数。
     */
    function citationIssuesFor(meta, lineCounts) {
      const sources = manifestSources(meta)
      let outOfRange = 0
      let unchecked = 0
      for (const source of sources) {
        const parsed = parseCitation(source)
        if (!parsed || !Number.isInteger(parsed.start)) continue
        const lines = lineCounts.get(parsed.path)
        if (!Number.isInteger(lines)) {
          unchecked++
          continue
        }
        if (citationOutOfRange(parsed, lines)) outOfRange++
      }
      return { outOfRange, unchecked }
    }

    /**
     * 取清单页的引用指纹表（字段缺失或非对象时返回 null，即旧清单）。
     * @param {object|null} meta - 清单页面条目。
     * @returns {object|null} 引用源 → 指纹字符串。
     */
    function manifestCitationDigests(meta) {
      return meta?.citationDigests && typeof meta.citationDigests === 'object'
        ? meta.citationDigests
        : null
    }

    /**
     * 取清单页的未命中原因表（字段缺失或非对象时返回 null）。
     * @param {object|null} meta - 清单页面条目。
     * @returns {object|null} 引用源 → 原因字符串。
     */
    function manifestCitationMisses(meta) {
      return meta?.citationMisses && typeof meta.citationMisses === 'object'
        ? meta.citationMisses
        : null
    }

    /**
     * 判定单个引用是否已被指纹跟踪（原因表里有非空字符串指纹）。
     * @param {string} source - 引用源字符串。
     * @param {object|null} digests - 指纹表。
     * @returns {boolean} 已跟踪为 true。
     */
    function citationDigestTracked(source, digests) {
      return Boolean(digests && typeof digests[source] === 'string' && digests[source])
    }

    /**
     * 取单个引用的未命中原因（无原因表或表内无对应项时 'unknown'）。
     * @param {string} source - 引用源字符串。
     * @param {object|null} misses - 未命中原因表。
     * @returns {string} 原因（unreadable/range/cap/unknown）。
     */
    function citationMissReason(source, misses) {
      return misses && typeof misses[source] === 'string' ? misses[source] : 'unknown'
    }

    /**
     * 把未命中原因归入计数桶（三类已知原因之外的取值统一计 unknown）。
     * @param {{unreadable:number, range:number, cap:number, unknown:number}} reasons
     *   原因计数桶。
     * @param {string} reason - 单条引用的未命中原因。
     * @returns {void}
     */
    function tallyCitationMiss(reasons, reason) {
      if (reason === 'unreadable' || reason === 'range' || reason === 'cap') reasons[reason]++
      else reasons.unknown++
    }

    /**
     * 指纹表是否含至少一个有效字符串值（无表或全空 → false）。
     * @param {object|null} digests - 指纹表。
     * @returns {boolean} 存在有效指纹为 true。
     */
    function digestMapHasEntries(digests) {
      return Boolean(digests
        && Object.values(digests).some(value => typeof value === 'string' && value))
    }

    /**
     * 汇总页面清单里的引用指纹覆盖率（按页去重）。
     * @param {object|null} meta - 清单页面条目。
     * @returns {{total:number, tracked:number, untracked:number, hasDigests:boolean,
     *   reasons:{unreadable:number, range:number, cap:number, unknown:number}}}
     *   覆盖率；旧清单无指纹时 tracked 为 0。
     */
    function citationCoverageFor(meta) {
      const sources = manifestSources(meta)
      const digests = manifestCitationDigests(meta)
      const misses = manifestCitationMisses(meta)
      const reasons = { unreadable: 0, range: 0, cap: 0, unknown: 0 }
      let tracked = 0
      for (const source of sources) {
        if (citationDigestTracked(source, digests)) {
          tracked++
          continue
        }
        tallyCitationMiss(reasons, citationMissReason(source, misses))
      }
      return {
        total: sources.size,
        tracked,
        untracked: sources.size - tracked,
        hasDigests: digestMapHasEntries(digests),
        reasons,
      }
    }

    /**
     * 渲染未覆盖引用原因（本地化）。
     * @param {{unreadable?:number, range?:number, cap?:number, unknown?:number}|undefined} reasons
     *   原因计数。
     * @param {(key:string, params?:object)=>string} tt - 文案函数。
     * @returns {string} 例如 `不可读 1, 行号非法 2`；无计数时为空。
     */
    function formatCoverageReasons(reasons, tt) {
      if (!reasons) return ''
      const parts = []
      if (reasons.unreadable > 0) parts.push(tt('wikiReasonUnreadable', { n: reasons.unreadable }))
      if (reasons.range > 0) parts.push(tt('wikiReasonRange', { n: reasons.range }))
      if (reasons.cap > 0) parts.push(tt('wikiReasonCap', { n: reasons.cap }))
      if (reasons.unknown > 0) parts.push(tt('wikiReasonUnknown', { n: reasons.unknown }))
      return parts.join(', ')
    }

    /**
     * 读取 Wiki 清单并把 order/module/引用问题附加到页面对象；缺失时按标题排序。
     * @param {object[]} entries - loadWikiEntries 的页面。
     * @param {object|null} manifest - wiki/<locale>/_index.json。
     * @param {object|null} [index] - 工作区 index.json（v6 起文件带 lines）。
     * @returns {object[]} 排序后的页面。
     */
    function applyWikiManifest(entries, manifest, index = null) {
      const byPath = new Map((manifest?.pages ?? []).map(page => [page.path, page]))
      /** @type {Map<string, number>} */
      const lineCounts = new Map()
      for (const file of Array.isArray(index?.files) ? index.files : []) {
        if (file && typeof file.path === 'string'
          && Number.isInteger(file.lines) && file.lines >= 0) {
          lineCounts.set(file.path, file.lines)
        }
      }
      return entries
        .map((entry) => {
          const meta = byPath.get(entry.file)
          if (!meta) {
            return {
              ...entry, order: Number.MAX_SAFE_INTEGER, module: '', sources: [], sections: [],
              orphan: Boolean(manifest), outOfRange: 0, unchecked: 0,
              citationCoverage: { total: 0, tracked: 0, untracked: 0, hasDigests: false },
            }
          }
          const issues = citationIssuesFor(meta, lineCounts)
          return {
            ...entry,
            order: typeof meta.order === 'number' ? meta.order : Number.MAX_SAFE_INTEGER,
            module: typeof meta.module === 'string' ? meta.module : '',
            slug: typeof meta.slug === 'string' ? meta.slug : '',
            // 清单 v1 只有页面级 sources；v2 起带章节级 sections（反查用）
            sources: Array.isArray(meta.sources) ? meta.sources : [],
            sections: Array.isArray(meta.sections) ? meta.sections : [],
            orphan: false,
            ...issues,
            citationCoverage: citationCoverageFor(meta),
          }
        })
        .sort((a, b) => (a.order - b.order) || a.title.localeCompare(b.title))
    }

    /**
     * 计算 sha256 前缀（浏览器/Node 的 Web Crypto；不可用时返回空串）。
     * @param {string} text - 输入文本。
     * @param {number} [chars=16] - 截取位数。
     * @returns {Promise<string>} 十六进制前缀；不可用或失败时为空串。
     */
    async function digestHex(text, chars = 16) {
      const subtle = globalThis.crypto?.subtle
      const Encoder = globalThis.TextEncoder
      if (!subtle || typeof Encoder === 'undefined') return ''
      try {
        const data = new Encoder().encode(String(text))
        const buffer = await subtle.digest('SHA-256', data)
        return [...new Uint8Array(buffer)]
          .map(byte => byte.toString(16).padStart(2, '0'))
          .join('')
          .slice(0, chars)
      } catch {
        return ''
      }
    }

    /**
     * Wiki 结构签名（与 src/wiki-graph.js 逐字节同构）：索引文件集合 +
     * 依赖边。面板不读源码，但能读 index.json，因此配置清单驱动的边变化
     * 也能判定 Wiki 落后。
     * @param {object|null} index - 索引文档。
     * @returns {string} 规范化文本。
     */
    function wikiGraphTextClient(index) {
      const files = (Array.isArray(index?.files) ? index.files : [])
        .map(file => (typeof file?.path === 'string' ? file.path : ''))
        .filter(Boolean)
        .sort()
      const edges = (Array.isArray(index?.edges) ? index.edges : [])
        .filter(edge => typeof edge?.from === 'string' && typeof edge?.to === 'string')
        .map(edge => `${edge.from}>${edge.to}`)
        .sort()
      return `files:\n${files.join('\n')}\nedges:\n${edges.join('\n')}`
    }

    /**
     * 计算卡片集合的输入指纹（与 repowiki-generate 的 inputDigest 同口径）。
     * @param {object[]} cards - 面板已加载的卡片（path/sourceDigest）。
     * @returns {Promise<string>} sha256-16；Web Crypto 不可用时为空串。
     */
    async function cardsInputDigest(cards) {
      const byPath = new Map()
      for (const card of cards) {
        if (typeof card?.path === 'string' && card.path) byPath.set(card.path, card)
      }
      return digestHex(
        [...byPath.entries()]
          .map(([cardPath, card]) => `${cardPath}:${card.sourceDigest ?? ''}`)
          .sort()
          .join('\n'),
      )
    }

    /**
     * Wiki 输入是否落后：卡片指纹或结构指纹任一不匹配即落后；
     * 两者都无法核对时返回 null（不展示提示）。
     * @param {object|null} manifest - Wiki 清单。
     * @param {string} cardDigest - 当前卡片指纹（空串表示不可用）。
     * @param {string} graphDigest - 当前结构指纹（空串表示不可用）。
     * @returns {boolean|null} 落后/不落后/无法判定。
     */
    function wikiInputsStale(manifest, cardDigest, graphDigest) {
      if (!manifest || typeof manifest !== 'object') return null
      let checked = false
      if (typeof manifest.inputDigest === 'string' && manifest.inputDigest && cardDigest) {
        checked = true
        if (cardDigest !== manifest.inputDigest) return true
      }
      if (typeof manifest.graphDigest === 'string' && manifest.graphDigest && graphDigest) {
        checked = true
        if (graphDigest !== manifest.graphDigest) return true
      }
      return checked ? false : null
    }

    /**
     * 计算已采信记忆集合的指纹（与 repowiki-generate 的 memoryDigest 同口径）。
     * @param {object[]} memories - 面板已加载记忆（slug/status/body）。
     * @returns {Promise<string>} sha256-16；Web Crypto 不可用时为空串。
     */
    async function memoriesInputDigest(memories) {
      const entries = memories
        .filter(memory => memory?.status === 'accepted')
        .map(memory => `${memory.slug ?? ''}:${memory.body ?? ''}`)
        .sort()
      return digestHex(entries.join('\n'))
    }

    /**
     * 汇总清单级诊断：上次生成失败页与磁盘缺失页（面板不读源码）。
     * @param {object[]} entries - 已加载的页面（file 为相对资产根路径，含 slug）。
     * @param {object|null} manifest - wiki/<locale>/_index.json。
     * @param {string} locale - 当前 locale。
     * @returns {{failedTotal:number, failedPages:string[], missingTotal:number,
     *   missingPages:string[], invalidTotal:number, invalidPages:string[]}}
     *   失败页/缺失页/非法路径的总数与示例（各 ≤5）。
     */
    function wikiDiagnostics(entries, manifest, locale) {
      const failedPages = (Array.isArray(manifest?.failed) ? manifest.failed : [])
        .map(item => (typeof item?.slug === 'string' ? item.slug : ''))
        .filter(Boolean)
      const failedTotal = Number.isInteger(manifest?.failedTotal)
        ? manifest.failedTotal
        : failedPages.length
      const present = new Set(entries.map(entry => entry.file))
      const diskBySlug = new Map(entries.map(entry => [entry.slug, entry]))
      const invalidPages = []
      const invalidRels = new Set()
      for (const page of Array.isArray(manifest?.pages) ? manifest.pages : []) {
        const slug = typeof page?.slug === 'string' ? page.slug : ''
        const rel = typeof page?.path === 'string' ? page.path.replace(/\\/g, '/') : ''
        if (!slug || !rel) continue
        if (rel.startsWith('/') || rel.split('/').includes('..')
          || !locale || !rel.startsWith(`wiki/${locale}/`) || !rel.endsWith('.md')) {
          invalidPages.push(slug)
          invalidRels.add(rel)
          continue
        }
        const disk = diskBySlug.get(slug)
        if (disk && disk.file !== rel) {
          invalidPages.push(slug)
          invalidRels.add(rel)
        }
      }
      const missingPages = (Array.isArray(manifest?.pages) ? manifest.pages : [])
        .map(page => (typeof page?.path === 'string' ? page.path : ''))
        .filter(path => path && !present.has(path) && !invalidRels.has(path))
      // 重复页：磁盘两个文件同 slug，或清单重复 slug/路径。与门禁同口径，
      // 但只使用已加载的文件列表，不读源码。
      const rawManifestSlugs = (Array.isArray(manifest?.pages) ? manifest.pages : [])
        .map(page => (typeof page?.slug === 'string' ? page.slug : ''))
        .filter(Boolean)
      const duplicateManifestSlugs = [...new Set(
        rawManifestSlugs.filter((slug, index) => rawManifestSlugs.indexOf(slug) !== index),
      )]
      const rawManifestPaths = (Array.isArray(manifest?.pages) ? manifest.pages : [])
        .map(page => (typeof page?.path === 'string' ? page.path.replace(/\\/g, '/') : ''))
        .filter(Boolean)
      const duplicateManifestPaths = [...new Set(
        rawManifestPaths.filter(rel => rawManifestPaths.indexOf(rel) !== rawManifestPaths.lastIndexOf(rel)),
      )]
      const diskSlugCounts = new Map()
      for (const entry of entries) {
        diskSlugCounts.set(entry.slug, (diskSlugCounts.get(entry.slug) ?? 0) + 1)
      }
      const duplicateDiskSlugs = [...diskSlugCounts.entries()]
        .filter(([, count]) => count > 1)
        .map(([slug]) => slug)
      const duplicateSlugs = [...new Set([...duplicateDiskSlugs, ...duplicateManifestSlugs])].sort()
      return {
        failedTotal,
        failedPages: failedPages.slice(0, 5),
        missingTotal: missingPages.length,
        missingPages: missingPages.slice(0, 5),
        invalidTotal: invalidPages.length,
        invalidPages: invalidPages.slice(0, 5),
        duplicateTotal: duplicateSlugs.length + duplicateManifestPaths.length,
        duplicateSlugs: duplicateSlugs.slice(0, 5),
        duplicatePaths: duplicateManifestPaths.slice(0, 5),
      }
    }

    /**
     * 装载某 locale 的会话记忆条目（Phase 4 面板视图：第三页签）。
     * @param {object} wf - remote.workspaceFiles 命名空间。
     * @param {string} sessionId - 授权会话 id。
     * @param {string} locale - 面板 locale。
     * @param {AbortSignal} signal - 取消信号。
     * @returns {Promise<object[]>} 条目（file/slug/title/status/tags/createdAt/text）。
     */
    async function loadMemoryEntries(wf, sessionId, locale, signal) {
      const memoryDir = `${ASSET_DIR}/memory`
      let subs
      try {
        subs = await listChildren(wf, sessionId, memoryDir, signal)
      } catch {
        return []
      }
      const locales = subs.filter(e => e.type === 'directory').map(e => e.name).sort()
      const chosen = await chooseAssetLocale(wf, sessionId, memoryDir, locales, locale, 0, signal)
      if (!chosen) return []
      let entries
      try {
        entries = await listChildren(wf, sessionId, `${memoryDir}/${chosen}`, signal)
      } catch {
        return []
      }
      const files = entries.filter(e => e.type === 'file' && e.name.endsWith('.md'))
      const list = await mapLimit(files, CARD_CONCURRENCY, async (entry) => {
        try {
          const text = await readFileText(wf, sessionId, `${memoryDir}/${chosen}/${entry.name}`, signal)
          const parsed = parseCardText(text)
          if (!parsed) return null
          return {
            file: `memory/${chosen}/${entry.name}`,
            slug: entry.name.replace(/\.md$/, ''),
            title: typeof parsed.meta.title === 'string' ? parsed.meta.title : entry.name,
            status: typeof parsed.meta.status === 'string' ? parsed.meta.status : 'pending',
            tags: Array.isArray(parsed.meta.tags) ? parsed.meta.tags : [],
            createdAt: typeof parsed.meta.createdAt === 'string' ? parsed.meta.createdAt : '',
            // generate 的记忆指纹口径：去掉一级标题后 trim
            body: parsed.body.replace(/^\s*#[^\n]*\n+/, '').trim(),
            text,
          }
        } catch {
          return null
        }
      })
      return list.filter(Boolean)
    }

    /* ── 页面：共享样式与自定义 hook（v0.326 自 RepoWikiPage 拆出） ── */

    /** 次级按钮样式（主题令牌 + 字面量回退）。 */
    const buttonStyle = {
      padding: '8px 14px', borderRadius: 'var(--dsw-radius-sm, 8px)', cursor: 'pointer',
      border: '1px solid var(--dsw-alias-border-l2, #d1d5db)',
      background: 'var(--dsw-alias-bg-layer-1, #ffffff)',
      color: 'var(--dsw-alias-label-primary, #111827)',
      fontSize: 14,
    }
    /** 主按钮样式（叠加 buttonStyle，边框/文字色与官方"彩色底上文字"令牌）。 */
    const primaryStyle = {
      ...buttonStyle,
      background: 'var(--dsw-alias-state-business-primary, #2563eb)',
      // 与 buttonStyle 的 border 同为简写形态（避免 shorthand/longhand 混用导致重渲染时的样式警告）
      border: '1px solid transparent',
      // 官方"彩色底上的文字"令牌（深色模式按钮底变浅时亦有对应重定义，保证对比度）
      color: 'var(--dsw-alias-label-on-color, #ffffff)',
    }
    /** 输入控件样式（主题令牌 + 字面量回退）。 */
    const inputStyle = {
      flex: 1, padding: '8px 10px', borderRadius: 'var(--dsw-radius-sm, 8px)', fontSize: 14,
      border: '1px solid var(--dsw-alias-border-l2, #d1d5db)',
      background: 'var(--dsw-alias-bg-layer-1, #ffffff)',
      color: 'var(--dsw-alias-label-primary, #111827)',
    }
    /** 次级文字样式（标题/计数行等）。 */
    const muted = { color: 'var(--dsw-alias-label-secondary, #6b7280)' }

    /**
     * 断言工作区文件命名空间具备 read/list 契约。
     * @param {object} wf - remote.workspaceFiles 命名空间。
     * @throws {Error} 'workspace-file/unavailable'——契约不满足时抛出，
     *   交由调用方的 catch 转为 error 状态。
     * @returns {void}
     */
    function assertWorkspaceFiles(wf) {
      if (!wf || typeof wf.read !== 'function' || typeof wf.list !== 'function') {
        throw new Error('workspace-file/unavailable')
      }
    }

    /**
     * 读取架构基线（可选的附加信号）：缺失、损坏或形状不符都返回 null，
     * 绝不阻断面板装载。
     * @param {object} wf - remote.workspaceFiles 命名空间。
     * @param {string} sessionId - 授权会话 id。
     * @param {AbortSignal} signal - 取消信号。
     * @returns {Promise<object|null>} 基线 JSON（含 cycles 数组）或 null。
     */
    async function readArchBaseline(wf, sessionId, signal) {
      try {
        const candidate = await readJson(wf, sessionId, `${ASSET_DIR}/arch-baseline.json`, signal)
        if (candidate && typeof candidate === 'object' && Array.isArray(candidate.cycles)) {
          return candidate
        }
        return null
      } catch {
        return null
      }
    }

    /**
     * 判定异步装载结果是否已过期（被取消或被更新的请求取代）。
     * @param {AbortSignal} signal - 取消信号。
     * @param {number} requestId - 发起时的请求序号。
     * @param {{current:number}} latestRequest - 共享的请求序号 ref。
     * @returns {boolean} 过期为 true。
     */
    function requestSuperseded(signal, requestId, latestRequest) {
      return signal.aborted || requestId !== latestRequest.current
    }

    /**
     * 重置面板的全部装载态（无会话/无资产/回到总览各路径统一调用）。
     * @param {object} setters - 各分量的 setter 集合。
     * @returns {void}
     */
    function resetWikiPanelState({
      setIndex, setCards, setDocs, setWikis, setWikiMeta, setMemories,
      setLastExtract, setArchBaseline,
    }) {
      setIndex(null)
      setCards([])
      setDocs(0)
      setWikis([])
      setWikiMeta(null)
      setMemories([])
      setLastExtract(null)
      setArchBaseline(null)
    }

    /**
     * 从知识清单取上次运行记录（无清单或无 lastRun 字段时返回 null）。
     * @param {object|null} manifest - 知识清单 JSON。
     * @returns {object|null} lastRun 记录。
     */
    function lastRunFromKnowledgeManifest(manifest) {
      return manifest?.lastRun && typeof manifest.lastRun === 'object'
        ? manifest.lastRun
        : null
    }

    /**
     * 汇总 Wiki 元信息：页面诊断 + 卡片/结构/记忆新旧指纹比对。
     * 旧清单无 graphDigest/memoryDigest 时回退到只看各自兼容信号
     * （与拆分前的判定语义逐字一致）。
     * @param {object} opts - { wikiPages, manifest, wikiLocale, index, cards, memories }。
     * @returns {Promise<object>} 写入 wikiMeta 的对象。
     */
    async function wikiMetaFromResult({ wikiPages, manifest, wikiLocale, index, cards, memories }) {
      const [cardDigest, graphDigest, memoryDigest] = await Promise.all([
        cardsInputDigest(cards),
        digestHex(wikiGraphTextClient(index)),
        memoriesInputDigest(memories),
      ])
      return {
        ...wikiDiagnostics(wikiPages, manifest, wikiLocale),
        // 卡片或结构（文件集合/依赖边）任一变化都提示落后；旧清单
        // 无 graphDigest 时只看卡片指纹（保持兼容）。
        cardsStale: wikiInputsStale(manifest, cardDigest, graphDigest),
        memoryStale: manifest && typeof manifest.memoryDigest === 'string' && memoryDigest
          ? memoryDigest !== manifest.memoryDigest
          : null,
      }
    }

    /**
     * 单库数据装载 hook：选中工作区的 index/卡片/Wiki/记忆装载，
     * 以及无会话/无资产/取消/失败各路径的卸载态清理。
     * latestRequest 为装载与总览共享的请求序号 ref（跨 hook 竞态互斥），
     * 由页面持有并传入，保持与拆分前完全一致的失效语义。
     * @param {object} opts - { files, items, selected, current, t, latestRequest }。
     * @returns {object} { status, errorCode, index, cards, docs, wikis, wikiMeta,
     *   memories, lastExtract, archBaseline, load }。
     */
    function useRepoWikiData({ files, items, selected, current, t, latestRequest }) {
      const [status, setStatus] = useState('idle')
      const [errorCode, setErrorCode] = useState('')
      const [index, setIndex] = useState(null)
      const [cards, setCards] = useState([])
      const [docs, setDocs] = useState(0)
      const [wikis, setWikis] = useState([])
      const [wikiMeta, setWikiMeta] = useState(null)
      const [memories, setMemories] = useState([])
      const [lastExtract, setLastExtract] = useState(null)
      /** 架构基线（arch-baseline.json）：仅用于面板的附加漂移提示。 */
      const [archBaseline, setArchBaseline] = useState(null)

      /**
       * 装载所选工作区的知识库数据（index + 卡片 + 文档计数）。
       * @param {AbortSignal} signal - 取消信号。
       * @returns {Promise<void>}
       */
      const load = useCallback(async (signal) => {
        const workspace = items.find(w => w.workspaceId === selected)
        const sessionId = workspace?.sessionIds?.[0]
        if (!sessionId) {
          setStatus('no-session')
          resetWikiPanelState({ setIndex, setCards, setDocs, setWikis, setWikiMeta, setMemories, setLastExtract, setArchBaseline })
          return
        }
        const requestId = ++latestRequest.current
        setStatus('loading')
        setErrorCode('')
        try {
          const wf = files
          assertWorkspaceFiles(wf)
          let parsedIndex = null
          try {
            parsedIndex = await readJson(wf, sessionId, `${ASSET_DIR}/index.json`, signal)
          } catch (err) {
            // 索引缺失按"尚未生成"呈现，不当作失败
            if (remoteErrorCode(err) !== 'workspace-file/not-found') throw err
          }
          if (requestSuperseded(signal, requestId, latestRequest)) return
          if (!parsedIndex || !Array.isArray(parsedIndex.files)) {
            setStatus('no-asset')
            resetWikiPanelState({ setIndex, setCards, setDocs, setWikis, setWikiMeta, setMemories, setLastExtract, setArchBaseline })
            return
          }
          // 架构基线是可选的附加信号：缺失、损坏或超过读取预算都不阻断面板
          const parsedBaseline = await readArchBaseline(wf, sessionId, signal)
          if (requestSuperseded(signal, requestId, latestRequest)) return
          const { cards: loaded, locale: cardLocale } = await loadCards(wf, sessionId, localeName(t), signal)
          const wikiResult = await loadWikiEntries(wf, sessionId, localeName(t), signal)
          const manifest = await readWikiManifest(wf, sessionId, wikiResult.locale, signal)
          const wikiPages = applyWikiManifest(wikiResult.entries, manifest, parsedIndex)
          // 知识清单与卡片同目录：用卡片实际落地的 locale 读，避免面板 locale
          // 与产物 locale 不一致时漏读快照
          const knowledgeManifest = await readKnowledgeManifest(wf, sessionId, cardLocale, signal)
          if (requestSuperseded(signal, requestId, latestRequest)) return
          setIndex(parsedIndex)
          setArchBaseline(parsedBaseline)
          setCards(loaded)
          setDocs(wikiPages.length)
          setWikis(wikiPages)
          setLastExtract(lastRunFromKnowledgeManifest(knowledgeManifest))
          const memoryEntries = await loadMemoryEntries(wf, sessionId, localeName(t), signal)
          if (requestSuperseded(signal, requestId, latestRequest)) return
          setWikiMeta(await wikiMetaFromResult({
            wikiPages, manifest, wikiLocale: wikiResult.locale,
            index: parsedIndex, cards: loaded, memories: memoryEntries,
          }))
          setMemories(memoryEntries)
          setStatus('ready')
        } catch (err) {
          if (requestSuperseded(signal, requestId, latestRequest)) return
          setErrorCode(remoteErrorCode(err))
          setStatus('error')
        }
      }, [files, items, selected, t])

      // 选中工作区变化时装载（可取消）；注意此分支不做 archBaseline 清理
      // （无选中时基线提示一并隐藏，且 load 的各失败路径已覆盖重置）
      useEffect(() => {
        if (!current) {
          setStatus('idle')
          setIndex(null)
          setCards([])
          setDocs(0)
          setWikis([])
          setWikiMeta(null)
          setMemories([])
          setLastExtract(null)
          return
        }
        const ac = new AbortController()
        load(ac.signal)
        return () => ac.abort()
      }, [load, current])

      return { status, errorCode, index, cards, docs, wikis, wikiMeta, memories, lastExtract, archBaseline, load }
    }

    /**
     * 总览模式 hook：并发统计各工作区（切片 2——每行一个工作区，点击下钻单库）。
     * tick 由页面持有（页面重新可见时 +1），驱动本 hook 重取各工作区统计。
     * @param {object} opts - { files, items, overview, tick, latestRequest }。
     * @returns {object} { overviewRows, overviewStatus, setOverviewRows, setOverviewStatus }。
     */
    function useOverviewData({ files, items, overview, tick, latestRequest }) {
      const [overviewRows, setOverviewRows] = useState([])
      const [overviewStatus, setOverviewStatus] = useState('idle')
      useEffect(() => {
        if (!overview || items.length === 0) {
          setOverviewRows([])
          setOverviewStatus('idle')
          return
        }
        const ac = new AbortController()
        const requestId = ++latestRequest.current
        setOverviewStatus('loading')
        ;(async () => {
          try {
            const rows = await mapLimit(items, OVERVIEW_CONCURRENCY, async (ws) => {
              const sessionId = ws.sessionIds?.[0]
              const base = {
                workspaceId: ws.workspaceId, title: ws.title || ws.path, path: ws.path,
                files: 0, symbols: 0, cards: 0, docs: 0, updatedAt: '',
              }
              if (!sessionId) return { ...base, status: 'no-session' }
              try {
                return { ...base, ...await loadWorkspaceStats(files, sessionId, ac.signal) }
              } catch (err) {
                return { ...base, status: 'error', errorCode: remoteErrorCode(err) }
              }
            })
            if (ac.signal.aborted || requestId !== latestRequest.current) return
            setOverviewRows(rows)
            setOverviewStatus('ready')
          } catch {
            if (!ac.signal.aborted && requestId === latestRequest.current) {
              setOverviewStatus('error')
            }
          }
        })()
        return () => ac.abort()
      }, [overview, items, files, tick])
      return { overviewRows, overviewStatus, setOverviewRows, setOverviewStatus }
    }

    /* ── 派生视图数据纯函数（v0.335 自 useRepoWikiDerived 的 memo 体拆出） ── */

    /**
     * 卡片行：每个索引文件一行，携带模块归属、符号数与可检索文本
     * （符号名拼接 + 卡片正文小写副本）、循环成员信息与卡片本身。
     * @param {object|null} index - 索引（旧索引无 module 字段时按路径推导）。
     * @param {Map<string, object>} cardByPath - path → 卡片。
     * @returns {Array<object>} 卡片行数组。
     */
    function buildCardRows(index, cardByPath) {
      // 文件级循环成员（SCC）：卡片行显示 ⟲ 徽章，点开详情可看双向边
      const cycleInfos = cycleInfoFor(index)
      return (index?.files ?? []).map((f) => ({
        path: f.path,
        // 模块归属：新索引带 module 字段，旧索引按路径推导（深度 2）
        module: typeof f.module === 'string' && f.module ? f.module : moduleFromPath(f.path),
        lang: f.lang,
        symbols: Array.isArray(f.symbols) ? f.symbols.length : 0,
        // 符号名拼成可检索文本：面板可按符号名定位文件（无需先有卡片）
        symbolText: (Array.isArray(f.symbols) ? f.symbols : [])
          .map(s => (typeof s?.name === 'string' ? s.name : ''))
          .filter(Boolean)
          .join(' ')
          .toLowerCase(),
        // 卡片正文预算小写副本：全文检索不重复 toLowerCase（正文可达数 KB）
        bodyText: String(cardByPath.get(f.path)?.body ?? '').toLowerCase(),
        cycleSize: cycleInfos.get(f.path)?.size ?? 0,
        cycleSample: cycleInfos.get(f.path)?.sample ?? [],
        card: cardByPath.get(f.path) || null,
      }))
    }

    /**
     * 待更新卡片：卡片记录的 sourceDigest 与索引 digest 不一致（切片 3 更新检测）。
     * @param {object|null} index - 索引（提供 digest）。
     * @param {Array<object>} cards - 卡片列表。
     * @returns {Set<string>} 待更新卡片 path 集合。
     */
    function staleCardSet(index, cards) {
      const digestByPath = new Map((index?.files ?? []).map(f => [f.path, f.digest]))
      const stale = new Set()
      for (const card of cards) {
        const digest = digestByPath.get(card.path)
        if (digest !== undefined && digest !== card.sourceDigest) stale.add(card.path)
      }
      return stale
    }

    /**
     * 卡片行的生成状态匹配（all/generated/pending/stale 四态）。
     * generated 留有卡片的行、pending 留无卡片的行、stale 留已生成且
     * 摘要已陈旧的行（staleSet 为 digest 比对结果）。
     * @param {object} row - 卡片行。
     * @param {string} filter - 生成状态筛选值。
     * @param {Set<string>} staleSet - 陈旧卡片路径集合。
     * @returns {boolean} 通过为 true。
     */
    function cardStatusMatches(row, filter, staleSet) {
      if (filter === 'generated' && !row.card) return false
      if (filter === 'pending' && row.card) return false
      if (filter === 'stale' && !(row.card && staleSet.has(row.path))) return false
      return true
    }

    /**
     * 卡片行的语言与标签匹配（未启用对应筛选时恒通过）。
     * @param {object} row - 卡片行。
     * @param {string} langFilter - 语言筛选值（空串为未启用）。
     * @param {string} tagFilter - 标签筛选值（空串为未启用）。
     * @returns {boolean} 通过为 true。
     */
    function cardMetaMatches(row, langFilter, tagFilter) {
      if (langFilter && row.lang !== langFilter) return false
      if (tagFilter && !(row.card?.tags ?? []).includes(tagFilter)) return false
      return true
    }

    /**
     * 过滤卡片行：按生成状态/语言/标签筛 + 词元评分命中，未启用词元时计 0 分。
     * @param {Array<object>} rows - 卡片行（buildCardRows 输出）。
     * @param {object} opts - { deferredQuery, filter, tagFilter, langFilter, staleSet, sortBy }。
     * @returns {Array<object>} 过滤并排序后的卡片行数组。
     */
    function filterCardRows(rows, { deferredQuery, filter, tagFilter, langFilter, staleSet, sortBy }) {
      const q = deferredQuery.trim()
      const tokens = tokenizeClient(q)
      const matched = []
      for (const row of rows) {
        if (!cardStatusMatches(row, filter, staleSet)) continue
        if (!cardMetaMatches(row, langFilter, tagFilter)) continue
        if (tokens.length > 0) {
          const score = scoreCard(row, tokens)
          if (score <= 0) continue
          matched.push([row, score])
        } else {
          matched.push([row, 0])
        }
      }
      return sortCardRows(matched, { tokens, sortBy })
    }

    /**
     * 排序过滤结果：词元命中优先按分数降序，其次按标题/更新时间/路径。
     * @param {Array<Array>} matched - [row, score] 配对列表（原地排序）。
     * @param {object} opts - { tokens, sortBy }。
     * @returns {Array<object>} 排序后的卡片行数组。
     */
    function sortCardRows(matched, { tokens, sortBy }) {
      matched.sort((a, b) => {
        if (tokens.length > 0 && b[1] !== a[1]) return b[1] - a[1]
        if (sortBy === 'title') {
          return (a[0].card?.title ?? a[0].path).localeCompare(b[0].card?.title ?? b[0].path)
        }
        if (sortBy === 'updated') {
          return (b[0].card?.generatedAt ?? '').localeCompare(a[0].card?.generatedAt ?? '')
        }
        return a[0].path.localeCompare(b[0].path)
      })
      return matched.map(([row]) => row)
    }

    /**
     * 热门标签（按卡片数降序、字典序打破平局，取前 12）。
     * @param {Array<object>} cards - 卡片列表。
     * @returns {Array<string>} 标签数组。
     */
    function topTagsFrom(cards) {
      const counts = new Map()
      for (const card of cards) {
        for (const tag of card.tags ?? []) counts.set(tag, (counts.get(tag) ?? 0) + 1)
      }
      return [...counts.entries()]
        .sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0]))
        .slice(0, 12)
        .map(([tag]) => tag)
    }

    /**
     * 按模块分组的过滤结果（分组开关开启时使用；根目录最前）。
     * @param {Array<object>} visible - 当前可见的卡片行。
     * @returns {Array<Array>} [module, rows] 配对数组。
     */
    function groupRowsByModule(visible) {
      const byModule = new Map()
      for (const row of visible) {
        const key = row.module || '.'
        if (!byModule.has(key)) byModule.set(key, [])
        byModule.get(key).push(row)
      }
      return [...byModule.entries()].sort((a, b) => {
        if (a[0] === '.') return -1
        if (b[0] === '.') return 1
        return a[0].localeCompare(b[0])
      })
    }

    /**
     * 语言分布（按文件数降序）：优先索引 stats.languages，旧索引回退到文件行推导。
     * @param {object|null} index - 索引。
     * @param {Array<object>} rows - 卡片行（回退口径的数据源）。
     * @returns {Array<Array>} [lang, count] 配对数组。
     */
    function languageDistributionFrom(index, rows) {
      const counts = index?.stats?.languages
      let entries
      if (counts && typeof counts === 'object') {
        entries = Object.entries(counts).filter(([, n]) => typeof n === 'number' && n > 0)
      } else {
        const fallback = new Map()
        for (const row of rows) {
          if (typeof row.lang !== 'string' || row.lang === '') continue
          fallback.set(row.lang, (fallback.get(row.lang) ?? 0) + 1)
        }
        entries = [...fallback.entries()]
      }
      return entries.sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0]))
    }

    /**
     * 架构基线漂移：当前 SCC 循环组与 arch-baseline.json 的循环签名对比。
     * 基线只记录循环组身份、上限与架构分；面板不重算重复块/复杂度。
     * @param {object|null} archBaseline - 基线 JSON（无则返回 null）。
     * @param {object|null} index - 索引。
     * @returns {object|null} 漂移摘要（新增/解决循环组、样本、架构分、上限）。
     */
    function baselineDriftFor(archBaseline, index) {
      if (!archBaseline || !Array.isArray(archBaseline.cycles)) return null
      const current = cycleGroupsFor(index)
      const currentKeys = new Set(current.map(group => group.join('\u0000')))
      const baselineGroups = archBaseline.cycles
        .filter(group => Array.isArray(group) && group.length > 1)
        .map(group => [...group].sort())
      const baselineKeys = new Set(baselineGroups.map(group => group.join('\u0000')))
      const added = current.filter(group => !baselineKeys.has(group.join('\u0000')))
      const resolved = baselineGroups.filter(group => !currentKeys.has(group.join('\u0000')))
      const ceilings = archBaseline.ceilings
        && Number.isFinite(archBaseline.ceilings.duplicateBlocks)
        && Number.isFinite(archBaseline.ceilings.highComplexity)
        && Number.isFinite(archBaseline.ceilings.maxComplexity)
        ? archBaseline.ceilings
        : null
      return {
        newCycles: added.length,
        resolvedCycles: resolved.length,
        sample: added.slice(0, 2).map(group =>
          group.slice(0, 3).join(' ↔ ') + (group.length > 3 ? ` (+${group.length - 3})` : '')),
        score: Number.isFinite(archBaseline.architectureScore) ? archBaseline.architectureScore : null,
        ceilings,
      }
    }

    /**
     * 派生视图数据 hook：由 index/cards/wikis 与 UI 筛选/排序/分组状态派生
     * 卡片行、过滤结果、标签/语言选项、高低风险入口、基线漂移与详情反查。
     * 纯派生（无副作用），便于页面聚焦渲染。memo 体（v0.335）拆为工厂作用域
     * 纯函数：buildCardRows / staleCardSet / filterCardRows / topTagsFrom /
     * groupRowsByModule / languageDistributionFrom / baselineDriftFor。
     * @param {object} opts - 派生输入（index、cards、wikis、deferredQuery、filter、
     *   tagFilter、langFilter、sortBy、group、visibleCount、archBaseline、detail、importDepth）。
     * @returns {object} 派生结果集（rows/staleSet/filtered/visible/grouped/topTags/
     *   langOptions/pendingCount/latestUpdate/languageCount/languageDistribution/rowByPath/
     *   hubs/coreFiles/baselineDrift/indexWarnings/gitBranch/detailReferences/detailImports/
     *   detailDependents/detailWikiCitations/detailCallers/detailCallees）。
     */
    function useRepoWikiDerived({
      index, cards, wikis, deferredQuery, filter, tagFilter, langFilter, sortBy, group,
      visibleCount, archBaseline, detail, importDepth,
    }) {
      /* 派生视图数据 */
      const cardByPath = useMemo(() => new Map(cards.map(c => [c.path, c])), [cards])
      const rows = useMemo(() => buildCardRows(index, cardByPath), [index, cardByPath])
      /** 待更新卡片：卡片记录的 sourceDigest 与索引 digest 不一致（切片 3 更新检测） */
      const staleSet = useMemo(() => staleCardSet(index, cards), [index, cards])
      const filtered = useMemo(
        () => filterCardRows(rows, { deferredQuery, filter, tagFilter, langFilter, staleSet, sortBy }),
        [rows, filter, deferredQuery, tagFilter, langFilter, sortBy, staleSet],
      )
      const visible = useMemo(() => filtered.slice(0, visibleCount), [filtered, visibleCount])
      const topTags = useMemo(() => topTagsFrom(cards), [cards])
      /** 索引中出现过的语言（按文件数降序），驱动语言筛选下拉。 */
      const langOptions = useMemo(() => {
        const counts = new Map()
        for (const row of rows) {
          if (typeof row.lang !== 'string' || row.lang === '') continue
          counts.set(row.lang, (counts.get(row.lang) ?? 0) + 1)
        }
        return [...counts.entries()].sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0]))
      }, [rows])
      const pendingCount = useMemo(() => rows.filter(r => !r.card).length, [rows])
      /** 按模块分组的过滤结果（分组开关开启时使用；根目录最前）。 */
      const grouped = useMemo(() => (group ? groupRowsByModule(visible) : null), [visible, group])
      const latestUpdate = useMemo(() => cards
        .map(c => c.generatedAt)
        .filter(Boolean)
        .sort()
        .pop() || '', [cards])
      /** 语言数：优先索引的语言分布，旧索引回退到文件行推导。 */
      const languageCount = useMemo(() => {
        const counts = index?.stats?.languages
        if (counts && typeof counts === 'object') return Object.keys(counts).length
        return new Set(rows.map(r => r.lang).filter(Boolean)).size
      }, [index, rows])
      /** 语言分布（按文件数降序）：优先索引 stats，旧索引回退到文件行。 */
      const languageDistribution = useMemo(
        () => languageDistributionFrom(index, rows), [index, rows],
      )
      /** 行索引：hub chip 点击时定位到对应卡片行（rows 每文件唯一）。 */
      const rowByPath = useMemo(() => new Map(rows.map(r => [r.path, r])), [rows])
      /** 单库视图的高风险入口（fan-in 前三，与状态工具同口径）。 */
      const hubs = useMemo(() => topDependentsFor(index, 3), [index])
      /** 单库视图的核心文件（PageRank 前三，与 src/graph-rank.js 同口径）。 */
      const coreFiles = useMemo(() => coreFilesFor(index, 3), [index])
      /**
       * 架构基线漂移：当前 SCC 循环组与 arch-baseline.json 的循环签名对比。
       * 基线只记录循环组身份、上限与架构分；面板不重算重复块/复杂度。
       */
      const baselineDrift = useMemo(() => baselineDriftFor(archBaseline, index), [archBaseline, index])
      /** 索引期告警（Go internal 越界、跳过文件等），统计行计数 + 悬停明细。 */
      const indexWarnings = useMemo(
        () => (Array.isArray(index?.warnings) ? index.warnings.filter(w => typeof w === 'string' && w) : []),
        [index],
      )
      /** Git 分支标识（detached 或非仓库为空；旧索引无 git 字段）。 */
      const gitBranch = typeof index?.git?.branch === 'string' ? index.git.branch : ''
      /** 详情行的 import 级反向引用（旧索引无 edges 时为空）。 */
      const detailReferences = useMemo(
        () => (detail ? referencesForPath(index, detail.path) : []),
        [detail, index],
      )
      /** 详情行的 import 级出边（本文件依赖谁；depth 可展开传递依赖）。 */
      const detailImports = useMemo(
        () => (detail ? importsForPath(index, detail.path, importDepth) : []),
        [detail, index, importDepth],
      )
      /** 详情行的依赖方（文件级，反向影响面），与出边共用同一展开深度。 */
      const detailDependents = useMemo(
        () => (detail ? dependentsForPath(index, detail.path, importDepth) : []),
        [detail, index, importDepth],
      )
      /** 详情行的 Wiki 引用反查（清单 v1 页面级 / v2 章节级）。 */
      const detailWikiCitations = useMemo(
        () => (detail ? wikiCitationsForPath(wikis, detail.path) : []),
        [detail, wikis],
      )
      // 函数级调用图：calls 与 edges 隔离，详情区独立展示并可点击深链
      const detailCallers = useMemo(
        () => (detail ? callersForPath(index, detail.path) : []), [detail, index],
      )
      const detailCallees = useMemo(
        () => (detail ? calleesForPath(index, detail.path) : []), [detail, index],
      )
      return {
        rows, staleSet, filtered, visible, grouped, topTags, langOptions, pendingCount,
        latestUpdate, languageCount, languageDistribution, rowByPath, hubs, coreFiles,
        baselineDrift, indexWarnings, gitBranch, detailReferences, detailImports,
        detailDependents, detailWikiCitations, detailCallers, detailCallees,
      }
    }

    /**
     * 单库视图的事实栏（统计行 + 索引告警明细 + 语言分布 + 高风险入口 +
     * 架构基线漂移 + 核心文件）。仅在数据就绪时由页面渲染，各 bar 的显隐
     * 条件与拆分前一致（由页面统一 !overview && status==='ready' && index 门控）。
     * @param {object} props - 见各字段的源注释；onToggleWarnings/onOpenHub/
     *   onOpenCore 为页面经 guard 包装的回调。
     * @returns {object} 元素（display:contents 包裹，不影响流式布局）。
     */
    function RepoWikiFacts({
      index, rows, cards, docs, languageCount, languageDistribution,
      indexWarnings, warningsOpen, onToggleWarnings, gitBranch, lastExtract,
      latestUpdate, staleSet, hubs, onOpenHub, coreFiles, onOpenCore,
      baselineDrift, t, tt,
    }) {
      return h('div', { style: { display: 'contents' } },
        // 统计行（仅在单库模式、数据就绪时渲染）
        h('div', {
          style: { display: 'flex', flexWrap: 'wrap', gap: 16, marginBottom: 12, fontSize: 13, ...muted },
        },
          h('span', null, tt('statFiles', { n: index.stats?.files ?? rows.length })),
          h('span', null, tt('statSymbols', { n: index.stats?.symbols ?? rows.reduce((a, r) => a + r.symbols, 0) })),
          h('span', null, tt('statCards', { n: cards.length })),
          h('span', null, tt('statDocs', { n: docs })),
          h('span', { title: t('statCallsHint') }, Number.isInteger(index.stats?.calls)
            ? tt('statCalls', {
              calls: index.stats.calls,
              external: index.stats.callsExternal ?? 0,
              ambiguous: index.stats.callsAmbiguous ?? 0,
              unresolved: index.stats.callsUnresolved ?? 0,
              truncated: index.stats.callsTruncated ? tt('statCallsTruncated') : '',
            })
            : t('statCallsUnavailable')),
          languageCount > 0 ? h('span', null, tt('statLangs', { n: languageCount })) : null,
          (index.stats?.skipped ?? 0) > 0
            ? h('span', {
                title: t('statSkippedHint'),
              }, tt('statSkipped', { n: index.stats.skipped }))
            : null,
          indexWarnings.length > 0
            ? h('button', {
                type: 'button',
                'aria-expanded': warningsOpen,
                'aria-controls': 'repowiki-index-warnings',
                title: `${indexWarnings.slice(0, 3).join('\n')}${indexWarnings.length > 3 ? `\n… +${indexWarnings.length - 3}` : ''}\n${t('warningsToggleHint')}`,
                onClick: onToggleWarnings,
                style: {
                  background: 'transparent', border: 'none', padding: 0, margin: 0,
                  font: 'inherit', color: 'inherit', cursor: 'pointer',
                  textDecoration: 'underline', textUnderlineOffset: 2,
                },
              }, tt('statWarnings', { n: indexWarnings.length }))
            : null,
          gitBranch ? h('span', null, tt('gitBranch', { name: gitBranch })) : null,
          // 最近一次抽取快照（knowledge/<locale>/_index.json 的 lastRun）：
          // 失败数 > 0 用错误色提示，便于不打开会话就发现问题
          lastExtract && h('span', {
            title: typeof lastExtract.generatedAt === 'string' ? lastExtract.generatedAt : undefined,
            role: lastExtract.failed > 0 ? 'status' : undefined,
            style: lastExtract.failed > 0
              ? { color: 'var(--dsw-alias-state-error-primary, #dc2626)' }
              : undefined,
          }, tt('lastExtract', {
            n: lastExtract.extracted ?? 0,
            failed: lastExtract.failed ?? 0,
            retried: lastExtract.retried ?? 0,
          })),
          h('span', null, latestUpdate
            ? tt('updated', { when: latestUpdate.slice(0, 10) })
            : t('never')),
          staleSet.size > 0 && h('span', {
            style: { color: 'var(--dsw-alias-state-error-primary, #dc2626)' },
            role: 'status',
          }, tt('staleHint', { n: staleSet.size })),
        ),

        // 索引告警明细：点击计数展开全部（tooltip 只列前三条）
        warningsOpen && indexWarnings.length > 0 && h('ul', {
          id: 'repowiki-index-warnings',
          'aria-label': t('warningsDetails'),
          style: { margin: '0 0 12px', paddingLeft: 20, fontSize: 12, lineHeight: 1.7, ...muted },
        },
          ...indexWarnings.map((warning, idx) => h('li', { key: `${idx}-${warning}` }, warning))),

        // 语言分布：多语言时按文件数展示（可读语言名，最多 8 个 + 溢出计数）
        languageDistribution.length > 1 && h('div', {
          'aria-label': t('langDistribution'),
          style: { display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', marginBottom: 12 },
        },
          h('span', { style: { fontSize: 12, ...muted } }, t('langDistribution')),
          ...languageDistribution.slice(0, 8).map(([lang, count]) => h('span', {
            key: lang,
            style: {
              fontSize: 11.5, lineHeight: '18px', padding: '1px 8px',
              borderRadius: 'var(--dsw-radius-sm, 6px)',
              border: '1px solid var(--dsw-alias-border-l2, #e5e7eb)',
              color: 'var(--dsw-alias-label-secondary, #6b7280)',
            },
          }, `${languageLabel(lang)} ${count}`)),
          languageDistribution.length > 8 && h('span', { style: { fontSize: 11.5, ...muted } },
            tt('langsMore', { n: languageDistribution.length - 8 })),
        ),

        // 高风险入口：被最多文件依赖的文件（改动影响面最大，与状态工具同口径）
        hubs.length > 0 && h('div', {
          'aria-label': t('hubLabel'),
          title: t('hubHint'),
          style: { display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', marginBottom: 12 },
        },
          h('span', { style: { fontSize: 12, ...muted } }, t('hubLabel')),
          ...hubs.map(hub => h('button', {
            key: hub.path,
            type: 'button',
            onClick: onOpenHub(hub.path),
            'aria-label': `${hub.path} (${hub.dependents})`,
            title: hub.path,
            style: {
              fontSize: 11.5, lineHeight: '18px', padding: '1px 8px',
              borderRadius: 'var(--dsw-radius-sm, 6px)',
              border: '1px solid var(--dsw-alias-border-l2, #e5e7eb)',
              background: 'transparent', fontFamily: 'inherit', cursor: 'pointer',
              color: 'var(--dsw-alias-label-secondary, #6b7280)',
            },
          }, `${hub.path} (${hub.dependents})`)),
        ),

        // 架构基线：循环组身份漂移 + 基线记录的上限/架构分（只读提示）
        baselineDrift && h('div', {
          'aria-label': t('baselineLabel'),
          title: [
            t('baselineHint'),
            baselineDrift.sample.length > 0
              ? tt('baselineSample', { routes: baselineDrift.sample.join('; ') })
              : '',
          ].filter(Boolean).join(' · '),
          style: { display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', marginBottom: 12 },
        },
          h('span', { style: { fontSize: 12, ...muted } }, t('baselineLabel')),
          h('span', {
            style: {
              fontSize: 11.5, lineHeight: '18px', padding: '1px 8px',
              borderRadius: 'var(--dsw-radius-sm, 6px)',
              border: '1px solid var(--dsw-alias-border-l2, #e5e7eb)',
              color: baselineDrift.newCycles > 0
                ? 'var(--dsw-alias-state-error-primary, #dc2626)'
                : 'var(--dsw-alias-label-secondary, #6b7280)',
            },
          }, baselineDrift.newCycles > 0
            ? tt('baselineNewCycles', { n: baselineDrift.newCycles })
            : t('baselineNoNewCycles')),
          baselineDrift.resolvedCycles > 0 && h('span', {
            style: {
              fontSize: 11.5, lineHeight: '18px', padding: '1px 8px',
              borderRadius: 'var(--dsw-radius-sm, 6px)',
              border: '1px solid var(--dsw-alias-border-l2, #e5e7eb)',
              color: 'var(--dsw-alias-state-success-primary, #16a34a)',
            },
          }, tt('baselineResolved', { n: baselineDrift.resolvedCycles })),
          baselineDrift.score !== null && h('span', {
            style: {
              fontSize: 11.5, lineHeight: '18px', padding: '1px 8px',
              borderRadius: 'var(--dsw-radius-sm, 6px)',
              border: '1px solid var(--dsw-alias-border-l2, #e5e7eb)',
              color: 'var(--dsw-alias-label-secondary, #6b7280)',
            },
          }, tt('baselineScore', { score: baselineDrift.score })),
          baselineDrift.ceilings && h('span', {
            style: {
              fontSize: 11.5, lineHeight: '18px', padding: '1px 8px',
              borderRadius: 'var(--dsw-radius-sm, 6px)',
              border: '1px solid var(--dsw-alias-border-l2, #e5e7eb)',
              color: 'var(--dsw-alias-label-secondary, #6b7280)',
            },
          }, tt('baselineCeilings', {
            duplicates: baselineDrift.ceilings.duplicateBlocks,
            high: baselineDrift.ceilings.highComplexity,
            max: baselineDrift.ceilings.maxComplexity,
          })),
        ),

        // 核心文件：静态 import 图 PageRank 前三（计入间接重要性，与 fan-in 互补）
        coreFiles.length > 0 && h('div', {
          'aria-label': t('coreLabel'),
          title: t('coreHint'),
          style: { display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', marginBottom: 12 },
        },
          h('span', { style: { fontSize: 12, ...muted } }, t('coreLabel')),
          ...coreFiles.map((entry) => {
            const label = `${entry.path} (${entry.score.toFixed(3)})`
            return h('button', {
              key: entry.path,
              type: 'button',
              onClick: onOpenCore(entry.path),
              'aria-label': label,
              title: `${entry.path} — PageRank ${entry.score.toFixed(3)}`,
              style: {
                fontSize: 11.5, lineHeight: '18px', padding: '1px 8px',
                borderRadius: 'var(--dsw-radius-sm, 6px)',
                border: '1px solid var(--dsw-alias-border-l2, #e5e7eb)',
                background: 'transparent', fontFamily: 'inherit', cursor: 'pointer',
                color: 'var(--dsw-alias-label-secondary, #6b7280)',
              },
            }, label)
          }),
        ),
      )
    }

    /* ── 页面拼装单元（v0.334 自 RepoWikiPage 拆出） ── */

    /**
     * 页面重新可见时重载一次：切回会话看生成结果，总览模式同样刷新。
     * 依赖数组与拆分前逐一对应（[load, current, overview]）。
     * @param {object} deps - { current, overview, load, setOverviewTick }。
     * @returns {void}
     */
    function useVisibilityReload({ current, overview, load, setOverviewTick }) {
      useEffect(() => {
        const onVisibility = () => {
          if (document.hidden) return
          if (current) {
            const ac = new AbortController()
            load(ac.signal)
          }
          if (overview) setOverviewTick((n) => n + 1)
        }
        document.addEventListener('visibilitychange', onVisibility)
        return () => document.removeEventListener('visibilitychange', onVisibility)
      }, [load, current, overview])
    }

    /**
     * Escape 键处理器：卡片详情与记忆详情任一打开时关闭（共用一通道）。
     * @param {object} deps - { detail, memorySelected, closeDetail, closeMemory }。
     * @returns {(e:object)=>void} keydown 处理器。
     */
    function makeEscapeHandler({ detail, memorySelected, closeDetail, closeMemory }) {
      return (e) => {
        if (e.key !== 'Escape') return
        if (detail) closeDetail()
        if (memorySelected) closeMemory()
      }
    }

    /**
     * `/` 键处理器：卡片页签下聚焦搜索框（修饰键不触发，输入控件内不拦截）。
     * @param {object} deps - { tab, searchRef }。
     * @returns {(e:object)=>void} keydown 处理器。
     */
    function makeSearchShortcutHandler({ tab, searchRef }) {
      return (e) => {
        if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return
        if (tab !== 'cards') return
        const tag = String(e.target?.tagName ?? '').toLowerCase()
        if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable) return
        e.preventDefault()
        searchRef.current?.focus?.()
      }
    }

    /**
     * 键盘快捷键：Escape 关闭详情（卡片/记忆共用），卡片页按 `/` 聚焦搜索框。
     * 两个 effect 的依赖数组（[detail, memorySelected] / [tab]）与拆分前一致，
     * 成员函数沿用调用方传入的闭包（保持原有的陈旧闭包语义）。
     * @param {object} deps - { tab, detail, memorySelected, searchRef, closeDetail, closeMemory }。
     * @returns {void}
     */
    function useRepoWikiKeys({ tab, detail, memorySelected, searchRef, closeDetail, closeMemory }) {
      // Escape 关闭详情（卡片详情与记忆详情共用）
      useEffect(() => {
        if (!detail && !memorySelected) return
        const onKey = makeEscapeHandler({ detail, memorySelected, closeDetail, closeMemory })
        document.addEventListener('keydown', onKey)
        return () => document.removeEventListener('keydown', onKey)
      }, [detail, memorySelected])

      // `/` 聚焦搜索框（输入控件内不拦截）
      useEffect(() => {
        const onKey = makeSearchShortcutHandler({ tab, searchRef })
        document.addEventListener('keydown', onKey)
        return () => document.removeEventListener('keydown', onKey)
      }, [tab])
    }

    /**
     * 卡片页签的展示状态簇：筛选/搜索/视图/分组/排序/标签/语言/分页门槛。
     * v0.355 自 RepoWikiPage 拆出——这九个状态强相关（共同决定列表渲染），
     * 集中到一个 hook 后页面只消费解构结果；页签切换重置分页的 effect
     * 依赖项与拆分前逐字一致（含 tab）。
     * @param {object} opts - { tab: string }（页签状态来自页面）。
     * @returns {object} 状态与 setter 集合。
     */
    function useRepoWikiFilters({ tab }) {
      const [filter, setFilter] = useState('all')
      const [query, setQuery] = useState('')
      const deferredQuery = useDeferredValue(query)
      const [view, setView] = useState('grid')
      const [group, setGroup] = useState(false)
      const [sortBy, setSortBy] = useState('path')
      const [tagFilter, setTagFilter] = useState('')
      const [langFilter, setLangFilter] = useState('')
      const [visibleCount, setVisibleCount] = useState(120)
      // 筛选/排序/搜索/页签变化时回到第一页，避免“加载更多”状态错位
      useEffect(() => {
        setVisibleCount(120)
      }, [filter, deferredQuery, tagFilter, langFilter, sortBy, group, tab])
      return {
        filter, setFilter, query, setQuery, deferredQuery, view, setView,
        group, setGroup, sortBy, setSortBy, tagFilter, setTagFilter,
        langFilter, setLangFilter, visibleCount, setVisibleCount,
      }
    }

    /**
     * 焦点归还通道（无障碍）：打开详情类视图前记录当前焦点，关闭时归还；
     * 节点失联回退到传入的页签按钮 ref。v0.355 自 RepoWikiPage 拆出。
     * @returns {{openWithFocus:(setter)=>(value)=>void, closeWithFocus:(setter,ref?)=>()=>void}}
     */
    function useFocusReturn() {
      const prevFocusRef = useRef(null)
      const openWithFocus = (setter) => (value) => {
        // 鸭子类型判断（不依赖全局 HTMLElement，测试环境可能未导出该类）
        const active = typeof document !== 'undefined' ? document.activeElement : null
        if (active && typeof active.focus === 'function') prevFocusRef.current = active
        setter(value)
      }
      const closeWithFocus = (setter, fallbackRef) => () => {
        setter(null)
        const prev = prevFocusRef.current
        prevFocusRef.current = null
        if (prev?.isConnected) prev.focus?.()
        else fallbackRef?.current?.focus?.()
      }
      return { openWithFocus, closeWithFocus }
    }

    /**
     * 页面级事件层：生成动作（run）、事件处理器兜底（guard）、详情→Wiki 反查跳转。
     * guard 把同步抛错与异步拒绝统一转成可读消息行（role=status）——React
     * 错误边界不捕获事件处理器异常（用户端表现为“点击无反应”）。
     * v0.355 自 RepoWikiPage 拆出，message 状态随 hook 返回。
     * @param {{items:Array, current:string, t:(k)=>string, wikis:Array,
     *   setTab:(t)=>void, openWikiEntry:(entry:string,section?:string)=>void}} deps
     * @returns {{run:(kind)=>void, guard:(label,fn)=>(e)=>*, openWikiCitation:(c)=>void,
     *   message:string, setMessage:(m)=>void}}
     */
    function useRepoWikiActions({ items, current, t, wikis, setTab, openWikiEntry, startSession }) {
      const [message, setMessage] = useState('')
      /**
       * 在所选工作区开新会话发起生成任务。
       * @param {'index'|'extract'|'generate'|'all'} kind - 动作种类。
       */
      const run = (kind) => {
        if (!current) {
          setMessage(t('needWorkspace'))
          return
        }
        const workspace = items.find(w => w.workspaceId === current)
        const prompt = buildPrompt(kind, workspace)
        try {
          startSession(current, { prompt, whenDraftExists: 'append' })
          setMessage(t('busy'))
        } catch (err) {
          setMessage(`${t('failed')} (${err?.message ?? 'start error'})`)
        }
      }
      /**
       * 事件处理器兜底包装。
       * @param {string} label - 诊断用的处理器标识（写入消息正文）。
       * @param {Function} fn - 原处理器。
       * @returns {Function} 包装后的处理器。
       */
      const guard = (label, fn) => (e) => {
        try {
          const result = fn(e)
          if (result && typeof result.catch === 'function') {
            result.catch((err) => setMessage(`${t('actionFailed')} (${label}): ${err?.message ?? err}`))
          }
          return result
        } catch (err) {
          setMessage(`${t('actionFailed')} (${label}): ${err?.message ?? err}`)
        }
      }
      /**
       * 从详情跳转到被引用的 Wiki 页面：按 slug/标题匹配当前工作区的页面。
       * @param {{slug?:string, title:string}} citation - 反查结果。
       * @returns {void}
       */
      const openWikiCitation = (citation) => {
        const entry = wikis.find(w => (citation.slug && w.slug === citation.slug) || w.title === citation.title)
        if (!entry) return
        setTab('wiki')
        openWikiEntry(entry, citation.sections?.[0] ?? '')
      }
      return { run, guard, openWikiCitation, message, setMessage }
    }

    /**
     * 页签条：卡片/Wiki/记忆三个 tab（role=tablist，选中态样式与计数）。
     * v0.355 自 RepoWikiPage 拆出；按钮 props（含 ref 挂点）逐字保持。
     * @param {object} props - { t, tab, wikiCount, memoryCount, wikiTabRef,
     *   memoryTabRef, onTab, guard }。
     * @returns {object} tablist 元素。
     */
    function CardsTabBar({ t, tab, wikiCount, memoryCount, wikiTabRef, memoryTabRef, onTab, guard }) {
      return h('div', { role: 'tablist', 'aria-label': t('title'), style: { display: 'flex', gap: 8, marginBottom: 12 } },
        h('button', {
          type: 'button', role: 'tab', 'aria-selected': tab === 'cards', 'aria-pressed': tab === 'cards',
          style: tab === 'cards' ? primaryStyle : buttonStyle,
          onClick: guard('tab-cards', () => onTab('cards')),
        }, t('viewCards')),
        h('button', {
          ref: wikiTabRef,
          type: 'button', role: 'tab', 'aria-selected': tab === 'wiki', 'aria-pressed': tab === 'wiki',
          style: tab === 'wiki' ? primaryStyle : buttonStyle,
          onClick: guard('tab-wiki', () => onTab('wiki')),
        }, `${t('viewWiki')} ${wikiCount}`),
        h('button', {
          ref: memoryTabRef,
          type: 'button', role: 'tab', 'aria-selected': tab === 'memory', 'aria-pressed': tab === 'memory',
          style: tab === 'memory' ? primaryStyle : buttonStyle,
          onClick: guard('tab-memory', () => onTab('memory')),
        }, `${t('viewMemory')} ${memoryCount}`),
      )
    }

    /**
     * 卡片页签工具条：筛选按钮 ×4 + 搜索框 + 网格/列表/分组 + 排序 + 语言筛选。
     * v0.355 自 RepoWikiPage 拆出（筛选按钮 helper 一并入此）。
     * @param {object} props - { t, filters, rows, pendingCount, staleSet, searchRef,
     *   langOptions, guard }。
     * @returns {object} 工具条元素。
     */
    function CardsToolbar({ t, filters, rows, pendingCount, staleSet, searchRef, langOptions, guard }) {
      const { filter, setFilter, query, setQuery, view, setView, group, setGroup,
        sortBy, setSortBy, langFilter, setLangFilter } = filters
      /** 筛选切换按钮（带计数与 aria-pressed）。 */
      const filterButton = (value, label, count) => h('button', {
        type: 'button',
        'aria-pressed': filter === value,
        onClick: guard('filter', () => setFilter(value)),
        style: filter === value ? primaryStyle : buttonStyle,
      }, `${label}${count > 0 ? ` ${count}` : ''}`)
      return h('div', {
        style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 },
      },
        filterButton('all', t('filterAll'), rows.length),
        filterButton('generated', t('filterGenerated'), rows.length - pendingCount),
        filterButton('pending', t('filterPending'), pendingCount),
        filterButton('stale', t('staleFilter'), staleSet.size),
        h('input', {
          ref: searchRef,
          type: 'search', style: { ...inputStyle, maxWidth: 280 },
          placeholder: t('searchPlaceholder'),
          value: query,
          onChange: (e) => setQuery(e.target.value),
          'aria-label': t('searchPlaceholder'),
        }),
        h('button', {
          type: 'button', style: view === 'grid' ? primaryStyle : buttonStyle,
          onClick: guard('view-grid', () => setView('grid')), 'aria-pressed': view === 'grid',
          'aria-label': t('viewGrid'),
        }, t('viewGrid')),
        h('button', {
          type: 'button', style: view === 'list' ? primaryStyle : buttonStyle,
          onClick: guard('view-list', () => setView('list')), 'aria-pressed': view === 'list',
          'aria-label': t('viewList'),
        }, t('viewList')),
        h('button', {
          type: 'button', style: group ? primaryStyle : buttonStyle,
          onClick: guard('group-cards', () => setGroup(v => !v)), 'aria-pressed': group,
        }, t('groupBy')),
        h('select', {
          value: sortBy,
          onChange: guard('sort-cards', (e) => setSortBy(e.target.value)),
          style: { ...inputStyle, maxWidth: 170 },
          'aria-label': t('sortBy'),
        },
          h('option', { value: 'path' }, t('sortPath')),
          h('option', { value: 'title' }, t('sortTitle')),
          h('option', { value: 'updated' }, t('sortUpdated')),
        ),
        // 语言筛选：索引里只有一种语言时不占位
        langOptions.length > 1 && h('select', {
          value: langFilter,
          onChange: guard('filter-lang', (e) => setLangFilter(e.target.value)),
          style: { ...inputStyle, maxWidth: 170 },
          'aria-label': t('filterLang'),
        },
          h('option', { value: '' }, t('allLangs')),
          ...langOptions.map(([lang, count]) => h('option', { key: lang, value: lang }, `${languageLabel(lang)} (${count})`)),
        ),
      )
    }

    /**
     * 标签筛选行：出现过的标签 chips + 清除按钮。
     * v0.355 自 RepoWikiPage 拆出。
     * @param {object} props - { t, topTags, filters, guard }。
     * @returns {object|false} 标签行元素（无标签时由调用方门控）。
     */
    function CardsTagsRow({ t, topTags, filters, guard }) {
      const { tagFilter, setTagFilter } = filters
      return h('div', {
        style: { display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 },
      },
        h('span', { style: { fontSize: 12, ...muted } }, t('tagsLabel')),
        ...topTags.map(tag => h('button', {
          key: tag,
          type: 'button',
          'aria-pressed': tagFilter === tag,
          onClick: guard('filter-tag', () => setTagFilter(tagFilter === tag ? '' : tag)),
          style: tagChipStyle(tagFilter === tag),
        }, tag)),
        tagFilter && h('button', {
          type: 'button',
          onClick: guard('clear-tag', () => setTagFilter('')),
          style: tagChipStyle(false),
        }, t('clearTag')),
      )
    }

    /**
     * 卡片列表区：空态/分组区段/平面列表（网格/列表两种视图由 renderCards 承载）。
     * v0.355 自 RepoWikiPage 拆出（renderCards helper 一并入此）。
     * @param {object} props - { t, tt, filters, filtered, visible, grouped,
     *   grouped: Array, guard, openDetail }。
     * @returns {object} 列表元素。
     */
    function CardsList({ t, tt, filters, filtered, visible, grouped, guard, openDetail }) {
      const { query, filter, view } = filters
      /** 卡片列表（网格/列表两种视图；分组与非分组共用）。 */
      const renderCards = (list) => (view === 'grid'
        ? h('div', {
            style: {
              display: 'grid', gap: 12,
              gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))',
            },
          },
          ...list.map(r => h(CardTile, {
            key: r.path, row: r, t, tt, onOpen: guard('open-card', () => openDetail(r)),
          })),
        )
        : h('div', null,
          ...list.map(r => h(CardRow, {
            key: r.path, row: r, t, tt, onOpen: guard('open-card', () => openDetail(r)),
          })),
        ))
      return filtered.length === 0
        ? h('p', { style: { ...muted }, role: 'status' },
            query
              ? tt('emptySearch', { q: query })
              : t({
                  all: 'emptyCards',
                  generated: 'emptyGenerated',
                  pending: 'emptyDone',
                  stale: 'emptyStale',
                }[filter]))
        : (grouped
            ? h('div', null,
              ...grouped.map(([modulePath, list]) => h('section', {
                key: modulePath, style: { marginBottom: 16 },
              },
                h('h3', {
                  style: {
                    margin: '0 0 8px', fontSize: 14, fontWeight: 600,
                    color: 'var(--dsw-alias-label-primary, #111827)',
                  },
                }, modulePath === '.' ? t('groupRoot') : modulePath),
                renderCards(list))))
            : renderCards(visible))
    }

    /**
     * 单库模式头部行：工作区下拉 + 总览/单库模式切换 + 刷新按钮。
     * 空工作区列表降级为提示 span（原内联三元保持不变）。
     * @param {object} props - { items, current, overview, t, onPick, onOverview, onSingle, onReload }。
     * @returns {object} 头部行元素。
     */
    function RepoWikiHeader({ items, current, overview, t, onPick, onOverview, onSingle, onReload }) {
      return h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', marginBottom: 16 } },
        h('label', { htmlFor: 'repowiki-workspace', style: { fontSize: 14 } }, t('workspace')),
        items.length === 0
          ? h('span', { style: { ...inputStyle, display: 'inline-flex', alignItems: 'center', ...muted } }, t('empty'))
          : h('select', {
              id: 'repowiki-workspace', value: current, inputMode: 'none',
              style: inputStyle,
              onChange: onPick,
              'aria-label': t('pickHint'),
            },
            h('option', { value: '' }, t('pickHint')),
            ...items.map(w => h('option', { key: w.workspaceId, value: w.workspaceId },
              `${w.title || w.path} — ${w.path}`)),
          ),
        h('button', {
          type: 'button', 'aria-pressed': overview,
          style: overview ? primaryStyle : buttonStyle,
          onClick: onOverview,
        }, t('modeOverview')),
        h('button', {
          type: 'button', 'aria-pressed': !overview,
          style: !overview ? primaryStyle : buttonStyle,
          onClick: onSingle,
        }, t('modeSingle')),
        h('button', {
          type: 'button', style: buttonStyle, onClick: onReload,
          'aria-label': t('reload'),
        }, t('reload')),
      )
    }

    /**
     * 单库模式状态分支：idle / no-session / no-asset / loading / error
     * （error 附重试按钮，重试沿用原无 guard 包装的处理器）。ready 与未知
     * 状态渲染 null——ready 的事实栏与主区由调用方自行门控。
     * @param {object} props - { status, errorCode, current, load, t, tt }。
     * @returns {object|null} 状态提示元素。
     */
    function RepoWikiStatus({ status, errorCode, current, load, t, tt }) {
      if (status === 'idle') return h('p', { role: 'status', style: { ...muted } }, t('pickHint'))
      if (status === 'no-session') return h('p', { role: 'status', style: { ...muted } }, t('noSession'))
      if (status === 'no-asset') return h('p', { role: 'status', style: { ...muted } }, t('noAsset'))
      if (status === 'loading') return h('p', { role: 'status', style: { ...muted } }, t('loading'))
      if (status === 'error') return h('div', { role: 'alert' },
        h('p', { style: { margin: '0 0 8px', color: 'var(--dsw-alias-state-error-primary, #dc2626)' } },
          tt('loadFailed', { code: errorCode })),
        h('button', {
          type: 'button', style: buttonStyle,
          onClick: () => {
            if (!current) return
            const ac = new AbortController()
            load(ac.signal)
          },
        }, t('retry')),
      )
      return null
    }

    /* ── 页面 ── */

    /**
     * 事实栏区块：单库就绪且有索引时渲染统计/告警/语言分布/高风险入口/
     * 基线漂移/核心文件（v0.326 拆为 RepoWikiFacts 展示组件，显隐门控不变）。
     * hub/core 入口的行查找闭包随本区块内聚（v0.356 自 RepoWikiContent 拆出）。
     * @param {object} opts - { t, tt, overview, status, index, guard, rowByPath,
     *   onOpenDetail, rows, cards, docs, languageCount, languageDistribution,
     *   indexWarnings, warningsOpen, onToggleWarnings, gitBranch, lastExtract,
     *   latestUpdate, staleSet, hubs, coreFiles, baselineDrift }。
     * @returns {object|boolean} 元素或 false。
     */
    function repoFactsSection({
      t, tt, overview, status, index, guard, rowByPath, onOpenDetail,
      rows, cards, docs, languageCount, languageDistribution, indexWarnings,
      warningsOpen, onToggleWarnings, gitBranch, lastExtract, latestUpdate,
      staleSet, hubs, coreFiles, baselineDrift,
    }) {
      return !overview && status === 'ready' && index && h(RepoWikiFacts, {
        index, rows, cards, docs, languageCount, languageDistribution,
        indexWarnings, warningsOpen,
        onToggleWarnings,
        gitBranch, lastExtract, latestUpdate, staleSet,
        hubs,
        onOpenHub: (path) => guard('open-hub', () => {
          const row = rowByPath.get(path)
          if (row) onOpenDetail(row)
        }),
        coreFiles,
        onOpenCore: (path) => guard('open-core', () => {
          const row = rowByPath.get(path)
          if (row) onOpenDetail(row)
        }),
        baselineDrift, t, tt,
      })
    }

    /**
     * 卡片页签主体：工具栏 + 标签行 + 列表 + 分页统计行 + 内联详情列
     * （切片 1 不开新页面，Escape 或按钮关闭）。v0.356 自 RepoWikiContent 拆出，
     * DOM 结构与拆分前逐字一致（children 保持平铺，不引入包裹节点）。
     * @param {object} opts - { t, tt, tab, rows, filters, filtered, visible,
     *   grouped, topTags, pendingCount, staleSet, searchRef, langOptions, guard,
     *   onOpenDetail, detail, detailReferences, detailImports, detailDependents,
     *   detailCallers, detailCallees, detailWikiCitations, importDepth,
     *   onImportDepth, onOpenWikiCitation, onOpenFile, onCloseDetail }。
     * @returns {object|boolean} 元素或 false。
     */
    function repoCardsTab({
      t, tt, tab, rows, filters, filtered, visible, grouped, topTags,
      pendingCount, staleSet, searchRef, langOptions, guard, onOpenDetail,
      detail, detailReferences, detailImports, detailDependents,
      detailCallers, detailCallees, detailWikiCitations, importDepth,
      onImportDepth, onOpenWikiCitation, onOpenFile, onCloseDetail,
    }) {
      return tab === 'cards' && h('div', null,
        h(CardsToolbar, { t, filters, rows, pendingCount, staleSet, searchRef, langOptions, guard }),
        topTags.length > 0 && h(CardsTagsRow, { t, topTags, filters, guard }),
        h(CardsList, { t, tt, filters, filtered, visible, grouped, guard, openDetail: onOpenDetail }),
        filtered.length > 0 && h('div', {
          style: { display: 'flex', alignItems: 'center', gap: 12, marginTop: 12, fontSize: 12, ...muted },
        },
          h('span', null, tt('showing', { shown: visible.length, total: filtered.length })),
          filtered.length > visible.length && h('button', {
            type: 'button', style: buttonStyle,
            onClick: guard('load-more', () => filters.setVisibleCount(n => n + 120)),
          }, tt('loadMore', { n: filtered.length - visible.length })),
        ),
        // 内联详情列（切片 1 不开新页面；Escape 或按钮关闭）
        detail && h(DetailPane, {
          row: detail, references: detailReferences, imports: detailImports,
          dependents: detailDependents,
          importDepth, onImportDepth,
          callers: detailCallers, callees: detailCallees,
          wikiCitations: detailWikiCitations,
          onOpenWiki: guard('open-wiki-citation', onOpenWikiCitation),
          onOpenFile: onOpenFile,
          t, tt, onClose: guard('close-detail', () => onCloseDetail()),
        }),
      )
    }

    /**
     * 页面内容列：标题/副标题 + 头部行 + 单库内容（动作/事实/状态/主区）
     * + 总览面板 + 消息行 + notice。v0.355 自 RepoWikiPage 拆出——页面只
     * 保留状态装配与 hook 布线，所有条件渲染集中到本组件；DOM 结构
     * （外层滚动器 → 内容列 → 各子块）与拆分前逐字一致。
     * @param {object} props - { t, tt, items, current, overview, onPick,
     *   onOverview, onSingle, onReload, onRun, guard, status, errorCode, load,
     *   index, rows, cards, docs, languageCount, languageDistribution,
     *   indexWarnings, warningsOpen, onToggleWarnings, gitBranch, lastExtract,
     *   latestUpdate, staleSet, hubs, rowByPath, coreFiles, baselineDrift,
     *   onOpenDetail, tab, onTab, wikiTabRef, memoryTabRef, wikis, memories,
     *   filters, filtered, visible, grouped, topTags, langOptions, pendingCount,
     *   searchRef, detail*, importDepth, onImportDepth, onOpenWikiCitation,
     *   onOpenFile, onCloseDetail, wikiMeta, wikiSelected, wikiQuery,
     *   onWikiQuery, wikiTargetSection, onOpenWikiEntry, onCloseWiki,
     *   memorySelected, onOpenMemory, onCloseMemory, overviewRows,
     *   overviewStatus, onOpenWorkspace, message, notice }。
     * @returns {object} 内容列元素。
     */
    function RepoWikiContent({
      t, tt, items, current, overview, onPick, onOverview, onSingle, onReload,
      guard, status, errorCode, load, index, rows, cards, docs, languageCount,
      languageDistribution, indexWarnings, warningsOpen, onToggleWarnings,
      gitBranch, lastExtract, latestUpdate, staleSet, hubs, rowByPath,
      coreFiles, baselineDrift, onRun,
      tab, onTab, wikiTabRef, memoryTabRef, wikis, memories,
      filters, filtered, visible, grouped, topTags, langOptions, pendingCount,
      searchRef, onOpenDetail,
      detail, detailReferences, detailImports, detailDependents,
      detailCallers, detailCallees, detailWikiCitations, importDepth,
      onImportDepth, onOpenWikiCitation, onOpenFile, onCloseDetail,
      wikiMeta, wikiSelected, wikiQuery, onWikiQuery, wikiTargetSection,
      onOpenWikiEntry, onCloseWiki, onWikiTargetSection,
      memorySelected, onOpenMemory, onCloseMemory,
      overviewRows, overviewStatus, onOpenWorkspace, message, notice,
    }) {
      return h('div', {
        // 内层（960 内容列）：顶部留白 = 28px + macOS 窗口条高度令牌；
        // 内边距响应式 clamp 与官方参照页一致（窄屏自然收窄）
        style: {
          maxWidth: 960, margin: '0 auto',
          paddingTop: 'calc(28px + var(--dsh-frame-top-clearance, 0px))',
          paddingRight: 'clamp(24px, 4vw, 48px)',
          paddingBottom: '48px',
          paddingLeft: 'clamp(24px, 4vw, 48px)',
        },
      },
        h('h1', { style: { margin: '0 0 4px', fontSize: 22 } }, t('title')),
        h('p', { style: { margin: '0 0 20px', ...muted } }, t('subtitle')),

        // 头部行：工作区下拉 + 模式切换 + 刷新（v0.334 拆为 RepoWikiHeader）
        h(RepoWikiHeader, {
          items, current, overview, t,
          onPick, onOverview, onSingle, onReload,
        }),

        // 生成动作（单库模式才需要选定工作区）
        !overview && h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 } },
          h('button', { type: 'button', style: primaryStyle, onClick: guard('generate-all', () => onRun('all')) }, t('actionAll')),
          h('button', { type: 'button', style: buttonStyle, onClick: guard('generate-index', () => onRun('index')) }, t('actionIndex')),
          h('button', { type: 'button', style: buttonStyle, onClick: guard('generate-extract', () => onRun('extract')) }, t('actionExtract')),
          h('button', { type: 'button', style: buttonStyle, onClick: guard('generate-wiki', () => onRun('generate')) }, t('actionGenerate')),
        ),
        !overview && h('p', { style: { margin: '0 0 16px', fontSize: 13, ...muted } }, t('note')),

        // 事实栏（统计行/告警明细/语言分布/高风险入口/基线漂移/核心文件；
        // v0.326 拆为 RepoWikiFacts 展示组件，显隐门控不变；
        // v0.356 区块装配拆为 repoFactsSection）
        repoFactsSection({
          t, tt, overview, status, index, guard, rowByPath, onOpenDetail,
          rows, cards, docs, languageCount, languageDistribution,
          indexWarnings, warningsOpen, onToggleWarnings,
          gitBranch, lastExtract, latestUpdate, staleSet, hubs, coreFiles,
          baselineDrift,
        }),

        // 状态分支（单库模式；v0.334 拆为 RepoWikiStatus，ready/未知状态渲染 null）
        !overview && h(RepoWikiStatus, { status, errorCode, current, load, t, tt }),

        // 主区：卡片/Wiki/记忆页签 + 筛选 + 搜索 + 视图切换 + 列表（单库模式）
        !overview && status === 'ready' && h('div', null,
          h(CardsTabBar, { t, tab, wikiCount: wikis.length, memoryCount: memories.length,
            wikiTabRef, memoryTabRef, onTab, guard }),
          // 卡片页签主体（v0.356 拆为 repoCardsTab，children 保持平铺）
          repoCardsTab({
            t, tt, tab, rows, filters, filtered, visible, grouped, topTags,
            pendingCount, staleSet, searchRef, langOptions, guard, onOpenDetail,
            detail, detailReferences, detailImports, detailDependents,
            detailCallers, detailCallees, detailWikiCitations, importDepth,
            onImportDepth, onOpenWikiCitation, onOpenFile, onCloseDetail,
          }),
          // Wiki 页签：页面列表与单页原文浏览（切片 3）
          tab === 'wiki' && h(WikiPanel, {
            entries: wikis,
            meta: wikiMeta,
            selected: wikiSelected,
            query: wikiQuery,
            targetSection: wikiTargetSection,
            onQuery: onWikiQuery,
            onSelect: guard('open-wiki', (entry) => onOpenWikiEntry(entry)),
            onClose: guard('close-wiki', () => { onWikiTargetSection(''); onCloseWiki() }),            t, tt,
          }),
          // 记忆页签：条目列表（状态徽章）与单条原文浏览（Phase 4）
          tab === 'memory' && h(MemoryPanel, {
            entries: memories,
            selected: memorySelected,
            onSelect: guard('open-memory', (entry) => onOpenMemory(entry)),
            onClose: guard('close-memory', () => onCloseMemory()),
            t, tt,
          }),
        ),
        // 总览模式：每行一个工作区的生成状态（切片 2）
        overview && h(OverviewPanel, {
          rows: overviewRows, status: overviewStatus, t, tt,
          onOpen: onOpenWorkspace,
        }),

        message && h('p', {
          role: 'status', 'aria-live': 'polite',
          style: { margin: '12px 0 0', fontSize: 14, color: 'var(--dsw-alias-label-primary, #111827)' },
        }, message),
        notice,
      )
    }

    /**
     * Repo Wiki 主页面（切片 1：单工作区面板）。
     * props 由 main slot 的 inject face 提供：t（文案）、workspaces
     * （{items, subscribe}）、startSession、files（remote.workspaceFiles）、notice。
     * @param {object} props - 页面注入。
     * @returns {object} 页面元素。
     */
    function RepoWikiPage(props) {
      const { t, workspaces, startSession, files, notice } = props
      const [items, setItems] = useState(() => workspaces.list.getSnapshot().items)
      const [selected, setSelected] = useState('')
      const [tab, setTab] = useState('cards')
      const [wikiSelected, setWikiSelected] = useState(null)
      // 深链目标章节（来自详情引用）；空串表示页面顶部
      const [wikiTargetSection, setWikiTargetSection] = useState('')
      const [memorySelected, setMemorySelected] = useState(null)
      const [wikiQuery, setWikiQuery] = useState('')
      const [overview, setOverview] = useState(true)
      // 总览刷新节拍：页面重新可见时 +1，驱动总览 hook 重取各工作区统计
      const [overviewTick, setOverviewTick] = useState(0)
      const [detail, setDetail] = useState(null)
      // 详情"依赖文件"区块的展开深度（1 = 直接依赖；2-3 = 传递依赖）
      const [importDepth, setImportDepth] = useState(1)
      /** 索引告警明细是否展开（统计行计数按钮切换）。 */
      const [warningsOpen, setWarningsOpen] = useState(false)
      const searchRef = useRef(null)
      // 焦点管理（详情类视图通用，无障碍）：打开前记录当前焦点，关闭时归还。
      // 注意：卡片详情为内联面板（列表不卸载，直接归还触发瓦片）；记忆/Wiki
      // 详情是整面板切换（触发条目被卸载），归还前须检查节点是否仍挂载，
      // 失联回退到对应页签按钮，避免 focus() 打在分离节点上。
      const memoryTabRef = useRef(null)
      const wikiTabRef = useRef(null)
      const { openWithFocus, closeWithFocus } = useFocusReturn()
      // 卡片详情 / 记忆详情 / Wiki 页面详情共用同一焦点归还通道
      const openDetail = (value) => {
        setImportDepth(1) // 新详情从直接依赖开始，避免沿用上一条的深度
        openWithFocus(setDetail)(value)
      }
      const closeDetail = closeWithFocus(setDetail)
      const openMemory = openWithFocus(setMemorySelected)
      const closeMemory = closeWithFocus(setMemorySelected, memoryTabRef)
      const openWiki = openWithFocus(setWikiSelected)
      /**
       * 打开 Wiki 页面并可携带目标章节（空串=页面顶部）。
       * @param {object} entry - Wiki 页面。
       * @param {string} [section] - 目标章节标题。
       * @returns {void}
       */
      const openWikiEntry = (entry, section = '') => {
        setWikiTargetSection(section)
        openWiki(entry)
      }
      const closeWiki = closeWithFocus(setWikiSelected, wikiTabRef)
      // 装载与总览共享的请求序号：两类异步互斥（与拆分前语义一致）
      const latestRequest = useRef(0)

      // 订阅工作区列表变更（增删/重命名时下拉同步）
      useEffect(() => workspaces.list.subscribe(() => {
        setItems(workspaces.list.getSnapshot().items)
      }), [workspaces])

      /** 当前选中的 workspaceId（列表变化时清掉失效选择）。 */
      const current = items.some(w => w.workspaceId === selected) ? selected : ''

      // 单库数据装载与总览统计两个自定义 hook（v0.326 自本组件拆出）：
      // 共享 latestRequest ref，保持拆分前的跨装载竞态互斥语义
      const {
        status, errorCode, index, cards, docs, wikis, wikiMeta, memories,
        lastExtract, archBaseline, load,
      } = useRepoWikiData({ files, items, selected, current, t, latestRequest })
      const {
        overviewRows, overviewStatus, setOverviewRows, setOverviewStatus,
      } = useOverviewData({ files, items, overview, tick: overviewTick, latestRequest })

      /** 带插值兜底的文案函数（替换 {key} 占位）。 */
      const tt = useCallback((key, params) => {
        const text = t(key)
        if (!params) return text
        return text.replace(/\{(\w+)\}/g, (_, k) => (params[k] ?? ''))
      }, [t])

      // 回到页面时刷新一次（会话里生成完成后切回可见结果）；总览模式同样刷新
      useVisibilityReload({ current, overview, load, setOverviewTick })

      // 快捷键：Escape 关闭详情（卡片详情/记忆详情）与卡片页 `/` 聚焦搜索框
      useRepoWikiKeys({ tab, detail, memorySelected, searchRef, closeDetail, closeMemory })

      // 卡片页签展示状态簇（v0.355 自本组件拆出）
      const filters = useRepoWikiFilters({ tab })

      // 派生视图数据（v0.326 自本组件拆出的纯派生 hook）
      const {
        rows, staleSet, filtered, visible, grouped, topTags, langOptions,
        pendingCount, latestUpdate, languageCount, languageDistribution,
        rowByPath, hubs, coreFiles, baselineDrift, indexWarnings, gitBranch,
        detailReferences, detailImports, detailDependents, detailWikiCitations,
        detailCallers, detailCallees,
      } = useRepoWikiDerived({
        index, cards, wikis, deferredQuery: filters.deferredQuery, filter: filters.filter,
        tagFilter: filters.tagFilter, langFilter: filters.langFilter,
        sortBy: filters.sortBy, group: filters.group, visibleCount: filters.visibleCount,
        archBaseline, detail, importDepth,
      })
      // 切换工作区后语言可能不存在：清掉失效筛选，避免列表空转
      useEffect(() => {
        if (filters.langFilter && !langOptions.some(([lang]) => lang === filters.langFilter)) {
          filters.setLangFilter('')
        }
      }, [langOptions, filters.langFilter, filters.setLangFilter])

      // 事件层：生成动作 + guard 兜底 + 详情→Wiki 反查（v0.355 自本组件拆出）
      const { run, guard, openWikiCitation, message } = useRepoWikiActions({
        items, current, t, wikis, setTab, openWikiEntry, startSession,
      })

      return h(ErrorBoundary, null, h('div', {
        // 外层（滚动器）：宿主 mainPanel 为 overflow:hidden 的 flex 列——
        // 页面须自管滚动。参照 TaskManagerPage 的两层结构：滚动器全宽
        // （滚动条贴视口边，scrollbar-gutter 防出现时布局抖动），内容列
        // 居中在内部。页面自绘底色与基础排版（官方参照页同款）。
        // 渲染树拆为 RepoWikiContent（v0.355）：DOM 结构与拆分前逐字一致。
        style: {
          height: '100%', width: '100%', minWidth: 0, minHeight: 0,
          boxSizing: 'border-box',
          overflowY: 'auto', overflowX: 'hidden',
          scrollbarGutter: 'stable',
          background: 'var(--dsw-alias-bg-base, transparent)',
          fontSize: 14, lineHeight: 1.6,
          color: 'var(--dsw-alias-label-primary, inherit)',
        },
        'aria-label': t('title'),
      },
        h(RepoWikiContent, {
          t, tt, items, current, overview, notice, message,
          onPick: guard('pick-workspace', (e) => {
            setSelected(e.target.value)
            setOverview(false)
          }),
          onOverview: guard('mode-overview', () => setOverview(true)),
          onSingle: guard('mode-single', () => setOverview(false)),
          onReload: guard('reload', () => {
            if (current) {
              const ac = new AbortController()
              load(ac.signal)
            } else {
              setOverviewRows([])
              setOverviewStatus('idle')
            }
          }),
          guard, status, errorCode, load,
          index, rows, cards, docs, languageCount, languageDistribution,
          indexWarnings, warningsOpen,
          onToggleWarnings: guard('toggle-warnings', () => setWarningsOpen(v => !v)),
          gitBranch, lastExtract, latestUpdate, staleSet,
          hubs, rowByPath, coreFiles, baselineDrift,
          onRun: run, tab, onTab: setTab, wikiTabRef, memoryTabRef, wikis, memories,
          filters, filtered, visible, grouped, topTags, langOptions, pendingCount,
          searchRef, onOpenDetail: openDetail,
          detail, detailReferences, detailImports, detailDependents,
          detailCallers, detailCallees, detailWikiCitations, importDepth,
          onImportDepth: setImportDepth, onOpenWikiCitation: openWikiCitation,
          onOpenFile: guard('open-file', (path) => {
            const row = rowByPath.get(path)
            if (row) openDetail(row)
          }),
          onCloseDetail: closeDetail,
          wikiMeta, wikiSelected, wikiQuery, onWikiQuery: setWikiQuery,
          wikiTargetSection, onWikiTargetSection: setWikiTargetSection,
          onOpenWikiEntry: openWikiEntry, onCloseWiki: closeWiki,
          memorySelected, onOpenMemory: openMemory, onCloseMemory: closeMemory,
          overviewRows, overviewStatus,
          onOpenWorkspace: guard('open-workspace', (workspaceId) => {
            setSelected(workspaceId)
            setOverview(false)
          }),
        }),
      ),
      )
    }

    /**
     * 工作区总览面板（切片 2）：列出各工作区的知识库状态，
     * 点击行下钻到单库视图。每行统计来自该工作区自己的会话 scope
     * （sessionIds[0]），与单库视图同一数据通道。
     * @param {object} props - { rows, status, t, tt, onOpen }。
     * @returns {object} 面板元素。
     */
    function OverviewPanel({ rows, status, t, tt, onOpen }) {
      if (status === 'loading' || status === 'idle') {
        return h('p', { role: 'status', style: { padding: '48px 20px', textAlign: 'center', color: 'var(--dsw-alias-label-tertiary, #6b7280)', fontSize: '14px', lineHeight: '1.6' } }, t('loading'))
      }
      if (rows.length === 0) {
        return h('p', { role: 'status', style: { padding: '48px 20px', textAlign: 'center', color: 'var(--dsw-alias-label-tertiary, #6b7280)', fontSize: '14px', lineHeight: '1.6' } }, t('empty'))
      }
      /** 行内状态文案（对齐单库视图的状态词汇）。 */
      const statusText = (row) => {
        if (row.status === 'ready') return null
        if (row.status === 'no-session') return t('noSession')
        if (row.status === 'no-asset') return t('noAsset')
        return tt('loadFailed', { code: row.errorCode ?? 'unknown' })
      }
      return h('div', null,
        ...rows.map((row, i) => h('button', {
          key: row.workspaceId,
          type: 'button',
          onClick: () => onOpen(row.workspaceId),
          // 官方管理列表行模式（PluginManagerPage .row，practices.md 指定的
          // 参照）：无卡片边框、0.5px 发丝分隔（末行无）、padding 12px 2px、
          // 标题 13.5px/500、次行等宽字体
          style: {
            display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap',
            width: '100%', padding: '12px 2px', textAlign: 'left',
            background: 'transparent', border: 'none', borderRadius: 0, cursor: 'pointer',
            ...(i < rows.length - 1
              ? { borderBottom: '0.5px solid var(--dsw-alias-border-l2, #d1d5db)' }
              : {}),
          },
          'aria-label': `${t('modeSingle')}: ${row.title}`,
        },
          statusDot(row.status === 'ready'),
          h('span', {
            style: { flex: 1, minWidth: 120, fontSize: 13.5, fontWeight: 500,
              overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
              color: 'var(--dsw-alias-label-primary, #111827)' },
          }, row.title),
          h('span', {
            style: {
              fontSize: 11.5, lineHeight: '16px', flex: 'none',
              overflow: 'hidden', maxWidth: 260, textOverflow: 'ellipsis', whiteSpace: 'nowrap',
              // 官方 rowModule 同款：等宽字体 + tertiary（--dsw-font-mono 无
              // CSS 定义，官方页亦只靠其回退链，故直接用回退链）
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
              color: 'var(--dsw-alias-label-tertiary, #6b7280)',
            },
          }, row.path),
          row.status === 'ready'
            ? h('span', {
                style: { display: 'flex', gap: 16, flex: 'none', flexWrap: 'wrap',
                  fontSize: 11.5, lineHeight: '16px', color: 'var(--dsw-alias-label-tertiary, #6b7280)' },
              },
              h('span', null, tt('statFiles', { n: row.files })),
              h('span', null, tt('statSymbols', { n: row.symbols })),
              h('span', null, tt('statCards', { n: row.cards })),
              h('span', null, tt('statDocs', { n: row.docs })),
              row.languages > 0 ? h('span', null, tt('statLangs', { n: row.languages })) : null,
              row.branch ? h('span', null, tt('gitBranch', { name: row.branch })) : null,
              row.updatedAt
                ? h('span', null, tt('updated', { when: row.updatedAt.slice(0, 10) }))
                : h('span', null, t('never')),
            )
            : h('span', {
                style: { fontSize: 11.5, lineHeight: 16, flex: 'none', color: 'var(--dsw-alias-label-tertiary, #6b7280)' },
              }, statusText(row)),
        )),
      )
    }

    /**
     * 页面级错误边界：子树渲染抛错时展示可读错误文案而非空白 slot
     * （ui-plugin.md："a throwing component blanks your slot entry"）。
     * 不吞错——componentDidCatch 往 console 打印，便于现场诊断。
     */
    class ErrorBoundary extends React.Component {
      /**
       * @param {object} props - 子元素。
       */
      constructor(props) {
        super(props)
        this.state = { error: '' }
      }

      /**
       * 渲染期错误转为状态（class field 形态兼容宿主 React 版本）。
       * @param {Error} error - 捕获的错误。
       * @returns {{error:string}} 新状态。
       */
      static getDerivedStateFromError(error) {
        return { error: error?.message ?? String(error) }
      }

      /**
       * 错误同时打到 console（slot entry crash 的诊断位置）。
       * @param {Error} error - 捕获的错误。
       */
      componentDidCatch(error) {
        console.error('repowiki: RepoWikiPanel error:', error)
      }

      render() {
        if (this.state.error) {
          return h('p', {
            role: 'alert',
            style: {
              padding: 16, fontSize: 13, margin: 16,
              color: 'var(--dsw-alias-state-error-primary, #dc2626)',
            },
          }, `Repo wiki panel error: ${this.state.error}`)
        }
        return this.props.children
      }
    }

    /** 状态点：已生成（done 紫）/未生成（灰）。取官方语义令牌而非蓝色的
     *  business-primary——灰蓝两色在 8px 尺寸下难以区分（用户反馈），紫色
     *  与灰色色相差距大，明暗模式各有对应定义。 */
    function statusDot(filled) {
      return h('span', {
        'aria-hidden': true,
        style: {
          display: 'inline-block', width: 8, height: 8, borderRadius: '50%',
          marginRight: 6, flex: 'none',
          background: filled
            ? 'var(--dsw-alias-state-done-primary, #7c3aed)'
            : 'var(--dsw-alias-border-l2, #d1d5db)',
        },
      })
    }

    /** 卡片瓦片（网格视图）。 */
    function CardTile({ row, t, tt, onOpen }) {
      const { card } = row
      return h('button', {
        type: 'button', onClick: onOpen,
        style: { ...cardChipStyle(), textAlign: 'left' },
        'aria-label': card ? card.title : `${row.path} (${t('pending')})`,
      },
        h('div', {
          style: { display: 'flex', alignItems: 'center', gap: 2, marginBottom: 6 },
        },
          statusDot(Boolean(card)),
          h('span', {
            style: { fontSize: 14, fontWeight: 600, flex: 1, overflow: 'hidden',
              textOverflow: 'ellipsis', whiteSpace: 'nowrap',
              color: 'var(--dsw-alias-label-primary, #111827)' },
          }, card ? card.title : row.path),
          row.cycleSize > 0 && h('span', {
            role: 'img',
            'aria-label': cycleBadgeHint(row.cycleSize, row.cycleSample, tt),
            title: cycleBadgeHint(row.cycleSize, row.cycleSample, tt),
            style: { flex: 'none', fontSize: 12, lineHeight: '16px',
              color: 'var(--dsw-alias-state-error-primary, #dc2626)' },
          }, '⟲'),
        ),
        h('div', {
          style: { fontSize: 12, marginBottom: 8, overflow: 'hidden',
            textOverflow: 'ellipsis', whiteSpace: 'nowrap',
            color: 'var(--dsw-alias-label-secondary, #6b7280)' },
        },
          card ? card.summary || card.path : tt('pendingHint')),
        h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 4 } },
          card && card.tags.length > 0
            ? card.tags.map((tag) => h('span', { key: tag, style: tagStyle() }, tag))
            : h('span', { style: { fontSize: 12, color: 'var(--dsw-alias-label-secondary, #6b7280)' } },
                `${languageLabel(row.lang || '')} · ${tt('detailSymbols', { n: row.symbols })}`),
        ),
      )
    }

    /** 卡片行（列表视图）。优化后移除卡片风格，采用紧凑列表样式。 */
    function CardRow({ row, t, tt, onOpen }) {
      const { card } = row
      return h('button', {
        type: 'button', onClick: onOpen,
        style: {
          display: 'flex', alignItems: 'center', gap: 12, width: '100%',
          padding: '8px 12px', textAlign: 'left',
          background: 'transparent', border: 'none', borderRadius: 0, cursor: 'pointer',
          borderBottom: '0.5px solid var(--dsw-alias-border-l2, #f3f4f6)',
          transition: 'background 150ms ease',
        },
        'aria-label': card ? card.title : `${row.path} (${t('pending')})`,
      },
        statusDot(Boolean(card)),
        h('span', {
          style: { flex: 1, fontSize: 13.5, fontWeight: 500, overflow: 'hidden',
            textOverflow: 'ellipsis', whiteSpace: 'nowrap',
            color: 'var(--dsw-alias-label-primary, #111827)' },
        }, card ? `${card.title} · ${row.path}` : row.path),
        row.cycleSize > 0 && h('span', {
          role: 'img',
          'aria-label': cycleBadgeHint(row.cycleSize, row.cycleSample, tt),
          title: cycleBadgeHint(row.cycleSize, row.cycleSample, tt),
          style: { flex: 'none', fontSize: 12, lineHeight: '16px',
            color: 'var(--dsw-alias-state-error-primary, #dc2626)' },
        }, '⟲'),
        h('span', { style: { fontSize: 11.5, lineHeight: 16, flex: 'none', color: 'var(--dsw-alias-label-tertiary, #6b7280)' } },
          tt('detailSymbols', { n: row.symbols })),
        h('span', {
          style: { fontSize: 11.5, lineHeight: 16, flex: 'none', color: 'var(--dsw-alias-label-tertiary, #6b7280)' },
        }, card ? card.generatedAt.slice(0, 10) : t('pending')),
      )
    }

    /** 依赖方向条目的文件链接（点击打开该文件详情）。 */
    function detailFileLink(onOpenFile, tt, entry) {
      return h('button', {
        type: 'button',
        onClick: () => onOpenFile?.(entry.path),
        'aria-label': tt('openFile', { path: entry.path }),
        style: {
          background: 'transparent', border: 'none', padding: 0, margin: 0,
          font: 'inherit', color: 'inherit', cursor: 'pointer', textAlign: 'left',
        },
      }, h('code', {
        style: { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
          color: 'var(--dsw-alias-label-primary, #111827)' },
      }, formatReferenceSite(entry)))
    }

    /**
     * 依赖方向条目的后缀（符号与跳数）：直接边只列符号，传递边标注 hops。
     * @param {{symbols:string[], depth:number}} entry - 出边/依赖方条目。
     * @returns {string} 形如 ` (sym, 2 hops)`，无信息时为空串。
     */
    function detailEdgeDetail(entry) {
      return entry.depth > 1
        ? ` (${entry.symbols.length > 0 ? `${entry.symbols.join(', ')}, ` : ''}${entry.depth} hops)`
        : (entry.symbols.length > 0 ? ` (${entry.symbols.join(', ')})` : '')
    }

    /**
     * 详情面板的循环依赖摘要：组大小 + 代表性环路径（短环）；其他文件可点击跳转。
     * @param {object} row - 当前行（cycleSize/cycleSample/path）。
     * @param {Function} tt - 插值文案函数。
     * @param {Function} onOpenFile - 打开文件详情回调。
     * @returns {object|null} 环无覆盖时为 false/null。
     */
    function detailCycleSection(row, tt, onOpenFile) {
      return row.cycleSize > 0 && h('div', {
        style: { marginTop: 12, fontSize: 12.5, lineHeight: 1.7,
          color: 'var(--dsw-alias-state-error-primary, #dc2626)' },
      },
        `⟲ ${tt('cycleBadgeHint', { n: row.cycleSize })}`,
        ...(Array.isArray(row.cycleSample) && row.cycleSample.length > 2 && row.cycleSample.length <= 4
          ? [
            h('span', { key: 'cycle-sep' }, ' · '),
            ...row.cycleSample.flatMap((member, index) => {
              const nodes = []
              if (index > 0) nodes.push(h('span', { key: `arrow${index}` }, ' → '))
              nodes.push(member === row.path
                ? h('span', { key: `self${index}` }, member)
                : h('button', {
                  key: `member${index}`,
                  type: 'button',
                  onClick: () => onOpenFile?.(member),
                  'aria-label': tt('openFile', { path: member }),
                  style: {
                    background: 'transparent', border: 'none', padding: 0, margin: 0,
                    font: 'inherit', color: 'inherit', cursor: 'pointer',
                    textDecoration: 'underline', textUnderlineOffset: 2,
                  },
                }, member))
              return nodes
            }),
          ]
          : []))
    }

    /**
     * 依赖方向深度控制：同时控制出边（依赖谁）与依赖方（谁依赖我）的展开。
     * @param {Array} imports - 出边列表。
     * @param {Array} dependents - 依赖方列表。
     * @param {number} importDepth - 当前展开深度。
     * @param {Function} onImportDepth - 深度切换回调。
     * @param {Function} t - 文案函数。
     * @param {Function} tt - 插值文案函数。
     * @returns {object|null} 两列表皆空时为 false/null。
     */
    function detailImportDepthControl(imports, dependents, importDepth, onImportDepth, t, tt) {
      return (imports.length > 0 || dependents.length > 0) && h('div', {
        style: { display: 'flex', alignItems: 'center', gap: 8, marginTop: 14 },
      },
        h('div', {
          style: { fontSize: 12.5, color: 'var(--dsw-alias-label-secondary, #6b7280)' },
        }, t('importDepthLabel')),
        h('div', {
          role: 'group',
          'aria-label': t('importDepthLabel'),
          style: { display: 'flex', gap: 4 },
        },
          ...[1, 2, 3].map(level => h('button', {
            key: level,
            type: 'button',
            'aria-pressed': importDepth === level,
            'aria-label': tt('importDepthOption', { n: level }),
            onClick: () => onImportDepth?.(level),
            style: {
              ...chipButtonStyle(), padding: '0 7px', fontSize: 11,
              ...(importDepth === level
                ? {
                  borderColor: 'var(--dsw-alias-state-business-primary, #2563eb)',
                  color: 'var(--dsw-alias-state-business-primary, #2563eb)',
                }
                : {}),
            },
          }, String(level)))),
      )
    }

    /**
     * 详情面板的出边区段（本文件依赖谁；depth 可展开传递依赖）。
     * @param {Array} imports - 出边列表（含 depth/mutual/symbols）。
     * @param {Function} t - 文案函数。
     * @param {Function} tt - 插值文案函数。
     * @param {Function} onOpenFile - 打开文件详情回调。
     * @returns {object|boolean} 列表为空时为 false。
     */
    function detailImportsSection(imports, t, tt, onOpenFile) {
      return imports.length > 0 && h('div', { style: { marginTop: 10 } },
        h('div', {
          style: { fontSize: 13, fontWeight: 600, marginBottom: 6,
            color: 'var(--dsw-alias-label-primary, #111827)' },
        }, t('detailImports')),
        ...imports.slice(0, 8).map((entry, i) => h('div', {
          key: `${entry.path}\u0000${entry.line ?? 0}\u0000${i}`,
          style: { fontSize: 12.5, lineHeight: 1.7, color: 'var(--dsw-alias-label-secondary, #6b7280)' },
        },
          `${entry.depth > 1 ? '⇢' : (entry.mutual ? '↔' : '→')} `,
          detailFileLink(onOpenFile, tt, entry),
          detailEdgeDetail(entry),
        )),
        imports.length > 8 && h('div', {
          style: { fontSize: 12, color: 'var(--dsw-alias-label-tertiary, #6b7280)' },
        }, tt('detailImportsMore', { n: imports.length - 8 })),
      )
    }

    /**
     * 详情面板的依赖方区段（文件级反向影响面：谁 import 了本文件，
     * 可展开间接依赖方）。
     * @param {Array} dependents - 依赖方列表（含 depth/mutual/symbols）。
     * @param {Function} t - 文案函数。
     * @param {Function} tt - 插值文案函数。
     * @param {Function} onOpenFile - 打开文件详情回调。
     * @returns {object|boolean} 列表为空时为 false。
     */
    function detailDependentsSection(dependents, t, tt, onOpenFile) {
      return dependents.length > 0 && h('div', { style: { marginTop: 14 } },
        h('div', {
          style: { fontSize: 13, fontWeight: 600, marginBottom: 6,
            color: 'var(--dsw-alias-label-primary, #111827)' },
        }, t('detailDependents')),
        ...dependents.slice(0, 8).map((entry, i) => h('div', {
          key: `${entry.path}\u0000${entry.line ?? 0}\u0000${i}`,
          style: { fontSize: 12.5, lineHeight: 1.7, color: 'var(--dsw-alias-label-secondary, #6b7280)' },
        },
          `${entry.depth > 1 ? '⇠' : (entry.mutual ? '↔' : '←')} `,
          detailFileLink(onOpenFile, tt, entry),
          detailEdgeDetail(entry),
        )),
        dependents.length > 8 && h('div', {
          style: { fontSize: 12, color: 'var(--dsw-alias-label-tertiary, #6b7280)' },
        }, tt('detailImportsMore', { n: dependents.length - 8 })),
      )
    }

    /**
     * 详情面板的调用方区段（函数级：谁调用了本文件的导出符号）；
     * 独立于 import 级 edges，符号调用以等宽代码标注。
     * @param {Array} callers - 调用方列表。
     * @param {Function} t - 文案函数。
     * @param {Function} tt - 插值文案函数。
     * @param {Function} onOpenFile - 打开文件详情回调。
     * @returns {object|boolean} 列表为空时为 false。
     */
    function detailCallersSection(callers, t, tt, onOpenFile) {
      return callers.length > 0 && h('div', { style: { marginTop: 14 } },
        h('div', {
          style: { fontSize: 13, fontWeight: 600, marginBottom: 6,
            color: 'var(--dsw-alias-label-primary, #111827)' },
        }, t('detailCalledBy')),
        ...callers.slice(0, 8).map((entry, i) => h('div', {
          key: `caller\u0000${entry.path}\u0000${entry.line}\u0000${entry.symbol}\u0000${i}`,
          style: { fontSize: 12.5, lineHeight: 1.7, color: 'var(--dsw-alias-label-secondary, #6b7280)' },
        },
          '↰ ',
          detailFileLink(onOpenFile, tt, entry),
          h('code', {
            style: { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' },
          }, `${entry.caller || 'module'} → ${entry.symbol}`),
        )),
        callers.length > 8 && h('div', {
          style: { fontSize: 12, color: 'var(--dsw-alias-label-tertiary, #6b7280)' },
        }, tt('detailCallsMore', { n: callers.length - 8 })),
      )
    }

    /**
     * 详情面板的被调用方区段（函数级：本文件调用了哪些外部符号）。
     * @param {Array} callees - 被调用方列表。
     * @param {Function} t - 文案函数。
     * @param {Function} tt - 插值文案函数。
     * @param {Function} onOpenFile - 打开文件详情回调。
     * @returns {object|boolean} 列表为空时为 false。
     */
    function detailCalleesSection(callees, t, tt, onOpenFile) {
      return callees.length > 0 && h('div', { style: { marginTop: 14 } },
        h('div', {
          style: { fontSize: 13, fontWeight: 600, marginBottom: 6,
            color: 'var(--dsw-alias-label-primary, #111827)' },
        }, t('detailCalls')),
        ...callees.slice(0, 8).map((entry, i) => h('div', {
          key: `callee\u0000${entry.path}\u0000${entry.line}\u0000${entry.symbol}\u0000${i}`,
          style: { fontSize: 12.5, lineHeight: 1.7, color: 'var(--dsw-alias-label-secondary, #6b7280)' },
        },
          '↳ ',
          detailFileLink(onOpenFile, tt, entry),
          h('code', {
            style: { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' },
          }, `${entry.caller || 'module'} → ${entry.symbol}`),
        )),
        callees.length > 8 && h('div', {
          style: { fontSize: 12, color: 'var(--dsw-alias-label-tertiary, #6b7280)' },
        }, tt('detailCallsMore', { n: callees.length - 8 })),
      )
    }

    /**
     * 详情面板的反向引用区段（符号级：哪里用到了本文件的导出符号）。
     * @param {Array} references - 反向引用列表（symbol + froms）。
     * @param {Function} t - 文案函数。
     * @param {Function} tt - 插值文案函数。
     * @returns {object|boolean} 列表为空时为 false。
     */
    function detailReferencesSection(references, t, tt) {
      return references.length > 0 && h('div', { style: { marginTop: 14 } },
        h('div', {
          style: { fontSize: 13, fontWeight: 600, marginBottom: 6,
            color: 'var(--dsw-alias-label-primary, #111827)' },
        }, t('detailReferences')),
        ...references.slice(0, 8).map(ref => h('div', {
          key: ref.symbol,
          style: { fontSize: 12.5, lineHeight: 1.7, color: 'var(--dsw-alias-label-secondary, #6b7280)' },
        },
          h('code', {
            style: { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
              color: 'var(--dsw-alias-label-primary, #111827)' },
          }, ref.symbol),
          ` ← ${ref.froms.map(formatReferenceSite).join(', ')}`,
        )),
        references.length > 8 && h('div', {
          style: { fontSize: 12, color: 'var(--dsw-alias-label-tertiary, #6b7280)' },
        }, tt('detailRefsMore', { n: references.length - 8 })),
      )
    }

    /**
     * 详情面板的 Wiki 引用反查区段：页面标题按钮跳转、章节 chips 逐节跳转。
     * @param {Array} wikiCitations - 引用反查列表（slug/title/sections）。
     * @param {Function} onOpenWiki - 打开 Wiki 页面回调。
     * @param {Function} t - 文案函数。
     * @param {Function} tt - 插值文案函数。
     * @returns {object|boolean} 列表为空时为 false。
     */
    function detailWikiCitationsSection(wikiCitations, onOpenWiki, t, tt) {
      return wikiCitations.length > 0 && h('div', { style: { marginTop: 14 } },
        h('div', {
          style: { fontSize: 13, fontWeight: 600, marginBottom: 6,
            color: 'var(--dsw-alias-label-primary, #111827)' },
        }, t('detailWikiCitations')),
        ...wikiCitations.slice(0, 6).map(citation => h('div', {
          key: `${citation.slug}\u0000${citation.title}`,
          style: {
            display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: 6,
            fontSize: 12.5, lineHeight: 1.7,
          },
        },
          h('button', {
            type: 'button',
            onClick: () => onOpenWiki?.(citation),
            'aria-label': citation.title,
            style: {
              background: 'transparent', border: 'none', padding: 0, font: 'inherit',
              cursor: 'pointer', textAlign: 'left', textDecoration: 'underline',
              color: 'var(--dsw-alias-state-business-primary, #2563eb)',
            },
          }, citation.title),
          // 章节 chips：多章节引用可逐节跳转（页面标题按钮仍跳到首节）
          ...citation.sections.slice(0, 4).map(section => h('button', {
            key: section,
            type: 'button',
            title: section,
            onClick: () => onOpenWiki?.({ ...citation, sections: [section] }),
            'aria-label': `${citation.title} · ${section}`,
            style: {
              font: 'inherit', fontSize: 12, padding: '1px 8px', borderRadius: 999,
              border: '1px solid var(--dsw-alias-border-l2, #d1d5db)',
              background: 'var(--dsw-alias-bg-layer-1, #ffffff)',
              color: 'var(--dsw-alias-label-secondary, #6b7280)', cursor: 'pointer',
            },
          }, section)),
          citation.sections.length > 4 && h('span', {
            style: { fontSize: 12, color: 'var(--dsw-alias-label-tertiary, #6b7280)' },
          }, tt('detailRefsMore', { n: citation.sections.length - 4 })),
        )),
        wikiCitations.length > 6 && h('div', {
          style: { fontSize: 12, color: 'var(--dsw-alias-label-tertiary, #6b7280)' },
        }, tt('detailRefsMore', { n: wikiCitations.length - 6 })),
      )
    }


    /** 详情列（选中条目的元数据、摘要、出边与反向引用）。打开时聚焦关闭按钮，便于键盘用户直接操作。 */
    function DetailPane({ row, references = [], imports = [], dependents = [], callers = [], callees = [], importDepth = 1, onImportDepth, wikiCitations = [], onOpenWiki, onOpenFile, t, tt, onClose }) {
      const { card } = row
      const closeRef = useRef(null)
      const detailRef = useRef(null)
      const [copyState, setCopyState] = useState('')
      useEffect(() => { closeRef.current?.focus?.() }, [])
      /**
       * 复制源文件相对路径；剪贴板不可用时显示可读失败行。
       */
      const copyPath = async () => {
        try {
          if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
            throw new Error('clipboard unavailable')
          }
          await navigator.clipboard.writeText(row.path)
          setCopyState('copied')
        } catch {
          setCopyState('failed')
        }
      }
      // 当新卡片打开时，自动滚动到详情面板，让用户能看到完整内容
      useEffect(() => {
        const el = detailRef.current
        if (el && typeof el.scrollIntoView === 'function') {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' })
        }
      }, [row])
      return h('div', {
        ref: detailRef,
        role: 'region', 'aria-label': card ? card.title : row.path,
        style: {
          marginTop: 12, padding: 16, borderRadius: 'var(--dsw-radius-md, 12px)',
          border: '1px solid var(--dsw-alias-border-l2, #d1d5db)',
          background: 'var(--dsw-alias-bg-layer-1, #ffffff)',
        },
      },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 } },
          h('div', { style: { flex: 1, minWidth: 0 } },
            h('div', {
              style: { fontSize: 15, fontWeight: 600,
                color: 'var(--dsw-alias-label-primary, #111827)' },
            }, card ? card.title : row.path),
            h('div', {
              style: { fontSize: 12, color: 'var(--dsw-alias-label-secondary, #6b7280)' },
            }, row.path),
          ),
          h('button', {
            type: 'button', onClick: copyPath,
            style: { ...chipButtonStyle(), width: 'auto', padding: '0 10px', fontSize: 12 },
            'aria-label': t('copyPath'),
          }, copyState === 'copied' ? t('copied') : t('copyPath')),
          h('button', {
            ref: closeRef,
            type: 'button', onClick: onClose, style: chipButtonStyle(),
            'aria-label': t('detailClose'),
          }, '×'),
        ),
        copyState === 'failed' && h('p', {
          role: 'status', style: { fontSize: 12, margin: '0 0 8px', ...mutedStyle() },
        }, t('copyFailed')),
        card
          ? h('div', null,
              h('div', {
                style: { display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 },
              },
                ...card.tags.map((tag) => h('span', { key: tag, style: tagStyle() }, tag)),
                h('span', {
                  style: { fontSize: 12, color: 'var(--dsw-alias-label-secondary, #6b7280)' },
                }, tt('detailGeneratedAt', { when: card.generatedAt.slice(0, 10) || '—' })),
                h('span', {
                  style: { fontSize: 12, color: 'var(--dsw-alias-label-secondary, #6b7280)' },
                }, tt('detailSymbols', { n: row.symbols })),
              ),
              h('div', {
                style: { fontSize: 13, fontWeight: 600, marginBottom: 6,
                  color: 'var(--dsw-alias-label-primary, #111827)' },
              }, t('detailSummary')),
              ...(card.body
                ? renderMarkdown(card.body.replace(/^\s*#[^\n]*\n+/, ''))
                : [h('p', {
                    style: { margin: 0, fontSize: 13, lineHeight: 1.6,
                      whiteSpace: 'pre-wrap', color: 'var(--dsw-alias-label-primary, #111827)' },
                  }, card.summary || t('never'))]),
            )
          : h('p', { style: { fontSize: 13, ...mutedStyle() } }, t('pendingHint')),
        // 循环依赖摘要：组大小 + 代表性环路径（短环）；其他文件可点击跳转
        detailCycleSection(row, tt, onOpenFile),
        // 依赖方向深度：同时控制出边（依赖谁）与依赖方（谁依赖我）的展开
        detailImportDepthControl(imports, dependents, importDepth, onImportDepth, t, tt),
        detailImportsSection(imports, t, tt, onOpenFile),
        detailDependentsSection(dependents, t, tt, onOpenFile),
        detailCallersSection(callers, t, tt, onOpenFile),
        detailCalleesSection(callees, t, tt, onOpenFile),
        detailReferencesSection(references, t, tt),
        detailWikiCitationsSection(wikiCitations, onOpenWiki, t, tt),
      )
    }

    /** Wiki 面板：页面列表与单页原文浏览；打开页面时聚焦返回按钮。 */
    /** 已选中 Wiki 页面的原文视图（返回按钮 + 标题 + Markdown 渲染）。 */
    function wikiSelectedView({ selected, backRef, onClose, t }) {
      return h('div', null,
        h('div', {
          style: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 },
        },
          h('button', {
            ref: backRef,
            type: 'button', style: chipButtonStyle(), onClick: onClose,
            'aria-label': t('wikiBack'),
          }, '←'),
          h('h2', {
            style: { margin: 0, fontSize: 16, color: 'var(--dsw-alias-label-primary, #111827)' },
          }, selected.title),
        ),
        // 原文 Markdown 渲染为排版文字（frontmatter 由渲染器跳过）
        h('div', { style: { maxHeight: 560, overflow: 'auto' } }, ...renderMarkdown(selected.text)),
      )
    }

    /** 清单级诊断：上次生成失败页与磁盘缺失页（数据只来自清单与目录列表）。 */
    function wikiManifestWarnings(meta, t, tt) {
      return h('div', null,
        meta && meta.cardsStale === true && h('p', {
          role: 'status',
          style: { ...mutedStyle(), fontSize: 12, margin: '0 0 12px', color: 'var(--dsw-alias-state-error-primary, #dc2626)' },
        }, t('wikiStaleCards')),
        meta && meta.memoryStale === true && h('p', {
          role: 'status',
          style: { ...mutedStyle(), fontSize: 12, margin: '0 0 12px', color: 'var(--dsw-alias-state-error-primary, #dc2626)' },
        }, t('wikiStaleMemory')),
        meta && meta.failedTotal > 0 && h('p', {
          role: 'status',
          title: meta.failedPages.length > 0
            ? tt('wikiFailedHint', { pages: meta.failedPages.join(', ') })
            : undefined,
          style: { ...mutedStyle(), fontSize: 12, margin: '0 0 12px', color: 'var(--dsw-alias-state-error-primary, #dc2626)' },
        }, tt('wikiFailedSummary', { n: meta.failedTotal })),
        meta && meta.missingTotal > 0 && h('p', {
          role: 'status',
          title: meta.missingPages.length > 0
            ? tt('wikiMissingHint', { pages: meta.missingPages.join(', ') })
            : undefined,
          style: { ...mutedStyle(), fontSize: 12, margin: '0 0 12px', color: 'var(--dsw-alias-state-error-primary, #dc2626)' },
        }, tt('wikiMissingSummary', { n: meta.missingTotal })),
        meta && meta.invalidTotal > 0 && h('p', {
          role: 'status',
          title: meta.invalidPages.length > 0
            ? tt('wikiInvalidHint', { pages: meta.invalidPages.join(', ') })
            : undefined,
          style: { ...mutedStyle(), fontSize: 12, margin: '0 0 12px', color: 'var(--dsw-alias-state-error-primary, #dc2626)' },
        }, tt('wikiInvalidSummary', { n: meta.invalidTotal })),
        meta && meta.duplicateTotal > 0 && h('p', {
          role: 'status',
          title: [...meta.duplicateSlugs, ...meta.duplicatePaths].length > 0
            ? tt('wikiDuplicateHint', { pages: [...meta.duplicateSlugs, ...meta.duplicatePaths].join(', ') })
            : undefined,
          style: { ...mutedStyle(), fontSize: 12, margin: '0 0 12px', color: 'var(--dsw-alias-state-error-primary, #dc2626)' },
        }, tt('wikiDuplicateSummary', { n: meta.duplicateTotal })),
      )
    }

    /** 按搜索词与“仅未覆盖”开关过滤条目。 */
    function filterWikiList(entries, { q, onlyUntracked }) {
      return entries.filter(entry => {
        if (onlyUntracked && (entry.citationCoverage?.untracked ?? 0) <= 0) return false
        if (!q) return true
        return `${entry.title}\n${entry.file}`.toLowerCase().includes(q)
      })
    }

    /** 过滤结果按模块分组（无模块条目归入 fallbackKey）。 */
    function groupWikiList(filtered, fallbackKey) {
      const groups = new Map()
      for (const entry of filtered) {
        const key = entry.module || fallbackKey
        if (!groups.has(key)) groups.set(key, [])
        groups.get(key).push(entry)
      }
      return groups
    }

    /** 指纹覆盖率汇总：数据只来自清单；旧清单无指纹时给出降级说明，不逐页打扰。 */
    function collectWikiCoverageSummary(entries) {
      return entries.reduce((acc, entry) => {
        const item = entry.citationCoverage
        if (!item) return acc
        acc.total += item.total
        acc.tracked += item.tracked
        acc.untracked += item.untracked
        acc.hasDigests = acc.hasDigests || item.hasDigests
        for (const key of ['unreadable', 'range', 'cap', 'unknown']) {
          acc.reasons[key] += item.reasons?.[key] ?? 0
        }
        return acc
      }, {
        total: 0,
        tracked: 0,
        untracked: 0,
        hasDigests: false,
        reasons: { unreadable: 0, range: 0, cap: 0, unknown: 0 },
      })
    }

    /** 引用完整性摘要（越界/未检查）与指纹覆盖率摘要（有缺口时各一段）。 */
    function wikiCoverageNoteLines({ outOfRange, unchecked, coverage, t, tt }) {
      const notes = []
      if (outOfRange > 0 || unchecked > 0) notes.push(h('p', {
        role: 'status',
        style: { ...mutedStyle(), fontSize: 12, margin: '0 0 12px' },
      }, tt('wikiIssueSummary', { outOfRange, unchecked })))
      if (coverage.total > 0 && (!coverage.hasDigests || coverage.untracked > 0)) notes.push(h('p', {
        role: 'status',
        style: { ...mutedStyle(), fontSize: 12, margin: '0 0 12px' },
      }, coverage.hasDigests
        ? tt('wikiCoverageSummary', { ...coverage, reasons: formatCoverageReasons(coverage.reasons, tt) })
        : tt('wikiCoverageLegacy', { total: coverage.total })))
      return notes
    }

    /** 条目按钮：标题 + 覆盖率/越界/孤儿徽章 + 生成日期。 */
    function wikiListEntryButton(entry, { coverage, onSelect, t, tt }) {
      return h('button', {
        key: entry.file,
        type: 'button',
        onClick: () => onSelect(entry),
        style: {
          ...cardChipStyle(),
          display: 'flex', alignItems: 'center', gap: 10, width: '100%',
          marginBottom: 8, padding: '8px 14px', textAlign: 'left',
        },
        'aria-label': entry.title,
      },
        h('span', {
          style: { flex: 1, fontSize: 13, overflow: 'hidden',
            textOverflow: 'ellipsis', whiteSpace: 'nowrap',
            color: 'var(--dsw-alias-label-primary, #111827)' },
        }, entry.title),
        coverage.hasDigests && entry.citationCoverage?.untracked > 0 && h('span', {
          style: { fontSize: 11, flex: 'none', color: 'var(--dsw-alias-label-tertiary, #6b7280)' },
          title: tt('wikiCoverageBadge', { n: entry.citationCoverage.untracked }),
          'aria-label': tt('wikiCoverageHint', {
            n: entry.citationCoverage.untracked,
            reasons: formatCoverageReasons(entry.citationCoverage.reasons, tt),
          }),
        }, `◌ ${entry.citationCoverage.untracked}`),
        entry.outOfRange > 0 && h('span', {
          style: { fontSize: 11, flex: 'none', color: 'var(--dsw-alias-state-error-primary, #dc2626)' },
          title: tt('wikiRangeHint', { n: entry.outOfRange }),
          'aria-label': tt('wikiRangeHint', { n: entry.outOfRange }),
        }, `⚠ ${entry.outOfRange}`),
        entry.orphan && h('span', {
          style: { fontSize: 11, flex: 'none', color: 'var(--dsw-alias-state-error-primary, #dc2626)' },
        }, t('wikiOrphan')),
        h('span', {
          style: { fontSize: 12, flex: 'none', color: 'var(--dsw-alias-label-secondary, #6b7280)' },
        }, entry.generatedAt.slice(0, 10) || '—'),
      )
    }

    function WikiPanel({ entries, meta, selected, query, targetSection = '', onQuery, onSelect, onClose, t, tt }) {
      const [onlyUntracked, setOnlyUntracked] = useState(false)
      const backRef = useRef(null)
      useEffect(() => { if (selected) backRef.current?.focus?.() }, [selected])
      // 深链：页面渲染后滚动到目标章节（锚点 id 与 renderMarkdown 的标题锚一致）
      useEffect(() => {
        if (!selected || !targetSection) return
        const id = anchorOf(targetSection, new Map())
        const el = typeof document !== 'undefined' ? document.getElementById?.(id) : null
        if (el && typeof el.scrollIntoView === 'function') {
          el.scrollIntoView({ behavior: 'smooth', block: 'start' })
        }
      }, [selected, targetSection])
      if (selected) {
        return wikiSelectedView({ selected, backRef, onClose, t })
      }
      const diagnostics = wikiManifestWarnings(meta, t, tt)
      if (entries.length === 0) {
        return h('div', null,
          diagnostics,
          h('p', { style: { padding: '48px 20px', textAlign: 'center', color: 'var(--dsw-alias-label-tertiary, #6b7280)', fontSize: '14px', lineHeight: '1.6' } }, t('wikiEmpty')),
        )
      }
      const q = query.trim().toLowerCase()
      const untrackedPages = entries.filter(entry => (entry.citationCoverage?.untracked ?? 0) > 0)
      const filtered = filterWikiList(entries, { q, onlyUntracked })
      const groups = groupWikiList(filtered, t('wikiGeneral'))
      const showModule = entries.some(entry => entry.module)
      const outOfRange = entries.reduce((sum, entry) => sum + (entry.outOfRange ?? 0), 0)
      const unchecked = entries.reduce((sum, entry) => sum + (entry.unchecked ?? 0), 0)
      const coverage = collectWikiCoverageSummary(entries)
      return h('div', null,
        h('div', {
          style: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 },
        },
          h('input', {
            type: 'search',
            value: query,
            onChange: (e) => onQuery(e.target.value),
            placeholder: t('wikiSearch'),
            'aria-label': t('wikiSearch'),
            style: {
              flex: 1, minWidth: 0, boxSizing: 'border-box', padding: '8px 10px',
              borderRadius: 'var(--dsw-radius-sm, 8px)', fontSize: 13,
              border: '1px solid var(--dsw-alias-border-l2, #d1d5db)',
              background: 'var(--dsw-alias-bg-layer-1, #ffffff)',
              color: 'var(--dsw-alias-label-primary, #111827)',
            },
          }),
          untrackedPages.length > 0 && h('button', {
            type: 'button',
            'aria-pressed': onlyUntracked,
            'aria-label': tt('wikiOnlyUntracked', { n: untrackedPages.length }),
            onClick: () => setOnlyUntracked(value => !value),
            style: {
              ...chipButtonStyle(), width: 'auto', padding: '0 10px', fontSize: 12,
              whiteSpace: 'nowrap',
              ...(onlyUntracked
                ? {
                  borderColor: 'var(--dsw-alias-state-business-primary, #2563eb)',
                  color: 'var(--dsw-alias-state-business-primary, #2563eb)',
                }
                : {}),
            },
          }, tt('wikiOnlyUntracked', { n: untrackedPages.length })),
        ),
        diagnostics,
        ...wikiCoverageNoteLines({ outOfRange, unchecked, coverage, t, tt }),
        filtered.length === 0
          ? h('p', { style: { ...mutedStyle(), fontSize: 13 }, role: 'status' }, t('wikiNoMatches'))
          : [...groups.entries()].map(([module, list]) => h('div', { key: module, style: { marginBottom: 12 } },
            showModule && h('h3', {
              style: {
                margin: '0 0 8px', fontSize: 13, fontWeight: 600,
                color: 'var(--dsw-alias-label-secondary, #6b7280)',
              },
            }, module),
            ...list.map(entry => wikiListEntryButton(entry, { coverage, onSelect, t, tt })),
          )),
      )
    }

    /** 记忆面板：条目列表（状态徽章）与单条原文浏览；打开条目时聚焦返回按钮。 */
    function MemoryPanel({ entries, selected, onSelect, onClose, t }) {
      const backRef = useRef(null)
      useEffect(() => { if (selected) backRef.current?.focus?.() }, [selected])
      if (selected) {
        return h('div', null,
          h('div', {
            style: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 },
          },
            h('button', {
              ref: backRef,
              type: 'button', style: chipButtonStyle(), onClick: onClose,
              'aria-label': t('wikiBack'),
            }, '←'),
            h('h2', {
              style: { margin: 0, fontSize: 16, color: 'var(--dsw-alias-label-primary, #111827)' },
            }, selected.title),
            h('span', {
              style: { ...statusPillStyle(selected.status), flex: 'none' },
            }, selected.status),
          ),
          // 原文 Markdown 渲染为排版文字（frontmatter 由渲染器跳过）
          h('div', { style: { maxHeight: 560, overflow: 'auto' } }, ...renderMarkdown(selected.text)),
        )
      }
      if (entries.length === 0) {
        return h('p', { style: { padding: '48px 20px', textAlign: 'center', color: 'var(--dsw-alias-label-tertiary, #6b7280)', fontSize: '14px', lineHeight: '1.6' } }, t('memoryEmpty'))
      }
      return h('div', null,
        ...entries.map((entry) => h('button', {
          key: entry.file,
          type: 'button',
          onClick: () => onSelect(entry),
          style: {
            ...cardChipStyle(),
            display: 'flex', alignItems: 'center', gap: 10, width: '100%',
            marginBottom: 8, padding: '8px 14px', textAlign: 'left',
          },
          'aria-label': entry.title,
        },
          h('span', {
            style: { ...statusPillStyle(entry.status), flex: 'none' },
          }, entry.status),
          h('span', {
            style: { flex: 1, fontSize: 13, overflow: 'hidden',
              textOverflow: 'ellipsis', whiteSpace: 'nowrap',
              color: 'var(--dsw-alias-label-primary, #111827)' },
          }, entry.title),
          h('span', {
            style: { fontSize: 12, flex: 'none', color: 'var(--dsw-alias-label-secondary, #6b7280)' },
          }, entry.createdAt.slice(0, 10) || '—'),
        )),
      )
    }

    /** 记忆状态徽章样式（按 accepted/pending/rejected 取色）。 */
    function statusPillStyle(status) {
      const color = status === 'accepted'
        ? 'var(--dsw-alias-state-business-primary, #2563eb)'
        : status === 'rejected'
          ? 'var(--dsw-alias-state-error-primary, #dc2626)'
          : 'var(--dsw-alias-label-secondary, #6b7280)'
      return {
        fontSize: 11, padding: '2px 8px', borderRadius: 999,
        border: `1px solid ${color}`, color,
      }
    }

    /**
     * 解析一个 mermaid 节点引用（id + 可选形状/标签）。
     * @param {string} raw - 原文片段。
     * @returns {{id:string, label:string, shape:string}|null} 节点；无法识别时 null。
     */
    function parseMermaidNode(raw) {
      const text = String(raw ?? '').trim()
      const m = /^([A-Za-z0-9_]+)\s*(.*)$/.exec(text)
      if (!m) return null
      const id = m[1]
      const rest = (m[2] ?? '').trim()
      let shape = 'rect'
      let label = id
      /**
       * 尝试剥离一层形状括号。
       * @param {string} open - 起始标记。
       * @param {string} close - 结束标记。
       * @param {string} name - 形状名。
       * @returns {boolean} 是否匹配。
       */
      const wrap = (open, close, name) => {
        if (!rest.startsWith(open) || !rest.endsWith(close) || rest.length <= open.length + close.length - 1) return false
        shape = name
        label = rest.slice(open.length, rest.length - close.length).trim()
        return true
      }
      wrap('((', '))', 'circle') || wrap('[(', ')]', 'round') || wrap('[[', ']]', 'rect')
        || wrap('{{', '}}', 'diamond') || wrap('[', ']', 'rect')
        || wrap('(', ')', 'round') || wrap('{', '}', 'diamond')
      label = label.replace(/^["']+|["']+$/g, '')
      return { id, label: label || id, shape }
    }

    /**
     * 解析 mermaid flowchart 源码为节点/边/分组（纯字符串处理，无渲染依赖）。
     * `%%` 注释与 classDef/style 等指令行跳过；非 flowchart/graph 或无节点时 null。
     * @param {string} source - mermaid 源码。
     * @returns {{nodes:Map<string, {label:string, shape:string}>,
     *   edges:Array<{from:string, to:string, label:string}>,
     *   groups:Map<string, string[]>, ids:string[], dir:string}|null} 解析结果。
     */
    /**
     * 把节点登记进当前 subgraph（已在组内不重复加入；无当前组时无操作）。
     * @param {Map<string, string[]>} groups - subgraph 组名 → 成员节点。
     * @param {string|null} currentGroup - 当前 subgraph 名。
     * @param {string} id - 节点 id。
     */
    function joinMermaidGroup(groups, currentGroup, id) {
      if (!currentGroup) return
      const members = groups.get(currentGroup)
      if (members && !members.includes(id)) members.push(id)
    }

    /**
     * 登记无箭头行解析出的节点（仅新节点写表，保留其 label/shape）。
     * @param {Map} nodes - 节点表。
     * @param {object} node - 解析出的节点（id/label/shape）。
     * @param {Map<string, string[]>} groups - subgraph 组。
     * @param {string|null} currentGroup - 当前 subgraph 名。
     */
    function registerMermaidStandalone(nodes, node, groups, currentGroup) {
      const known = nodes.has(node.id)
      if (!known) nodes.set(node.id, { label: node.label, shape: node.shape })
      if (!known) joinMermaidGroup(groups, currentGroup, node.id)
    }

    /**
     * 登记边的端点节点：后出现的显式标签覆盖默认 id 标签；纯引用
     * （label === id）不覆盖已有形状。
     * @param {Map} nodes - 节点表。
     * @param {object} node - 解析出的端点节点（id/label/shape）。
     * @param {Map<string, string[]>} groups - subgraph 组。
     * @param {string|null} currentGroup - 当前 subgraph 名。
     */
    function registerMermaidEdgeNode(nodes, node, groups, currentGroup) {
      const known = nodes.get(node.id)
      if (!known || node.label !== node.id) nodes.set(node.id, { label: node.label, shape: node.shape })
      if (!known) joinMermaidGroup(groups, currentGroup, node.id)
    }

    /**
     * 找最早的箭头（多字符箭头优先于其前缀 `---`）。
     * @param {string} line - 单行图源。
     * @returns {{at:number, arrow:string}} 位置与箭头文本（无箭头时 at 为 -1）。
     */
    function findMermaidArrow(line) {
      let arrowAt = -1
      let arrow = ''
      for (const candidate of ['-.->', '==>', '-->', '---']) {
        const at = line.indexOf(candidate)
        if (at >= 0 && (arrowAt < 0 || at < arrowAt)) {
          arrowAt = at
          arrow = candidate
        }
      }
      return { at: arrowAt, arrow }
    }

    /**
     * 从边右侧文本提取 `|label|` 边标签。
     * @param {string} rightText - 箭头之后的文本（已 trim）。
     * @returns {{label:string, rest:string}} 边标签与剩余节点文本。
     */
    function mermaidEdgeParts(rightText) {
      let rest = rightText
      let label = ''
      if (rest.startsWith('|')) {
        const close = rest.indexOf('|', 1)
        if (close > 0) {
          label = rest.slice(1, close).trim()
          rest = rest.slice(close + 1).trim()
        }
      }
      return { label, rest }
    }

    /**
     * 解析 subgraph 头：方括号名优先，去首尾引号，空名兜底 `group`。
     * @param {string} raw - `subgraph` 之后的原始文本。
     * @returns {string} 组名。
     */
    function mermaidSubgraphName(raw) {
      const bracket = /\[(.*)\]$/.exec(raw)
      return (bracket ? bracket[1] : raw).replace(/^["']+|["']+$/g, '').trim() || 'group'
    }

    function parseMermaidGraph(source) {
      const lines = String(source ?? '').split('\n').map(line => line.trim())
        .filter(line => line.length > 0 && !line.startsWith('%%'))
      const header = lines.length > 0 ? /^(?:flowchart|graph)\s+(TD|TB|BT|LR|RL)?/i.exec(lines[0]) : null
      if (!header) return null
      const dir = /^(?:LR|RL)$/i.test(header[1] ?? '') ? 'LR' : 'TD'
      const DIRECTIVE = /^(?:subgraph|end\b|classDef\b|class\s|style\s|linkStyle\b|click\s|direction\s)/
      /** @type {Map<string, {label:string, shape:string}>} */
      const nodes = new Map()
      /** @type {Array<{from:string, to:string, label:string}>} */
      const edges = []
      /** @type {Map<string, string[]>} subgraph 组名 → 成员节点（按出现顺序）。 */
      const groups = new Map()
      let currentGroup = null
      for (const line of lines.slice(1)) {
        const sub = /^subgraph\s+(.+)$/i.exec(line)
        if (sub) {
          currentGroup = mermaidSubgraphName(sub[1].trim())
          if (!groups.has(currentGroup)) groups.set(currentGroup, [])
          continue
        }
        if (/^end$/i.test(line)) {
          currentGroup = null
          continue
        }
        if (DIRECTIVE.test(line)) continue
        // 找最早的箭头（多字符箭头优先于其前缀 ---）
        const { at: arrowAt, arrow } = findMermaidArrow(line)
        if (arrowAt < 0) {
          const node = parseMermaidNode(line)
          if (node) registerMermaidStandalone(nodes, node, groups, currentGroup)
          continue
        }
        const left = parseMermaidNode(line.slice(0, arrowAt))
        const { label: edgeLabel, rest: rightText } = mermaidEdgeParts(line.slice(arrowAt + arrow.length).trim())
        const right = parseMermaidNode(rightText)
        if (!left || !right) continue
        for (const node of [left, right]) registerMermaidEdgeNode(nodes, node, groups, currentGroup)
        edges.push({ from: left.id, to: right.id, label: edgeLabel })
      }
      if (nodes.size === 0) return null
      return { nodes, edges, groups, ids: [...nodes.keys()], dir }
    }

    /**
     * 确定性分层布局：迭代松弛求最长路径（环在 12 次内收敛/截断），
     * TD 按层横向排布、LR 交换轴（列内纵向）。
     * @param {{nodes:Map<string, {label:string}>, edges:Array, dir:string}} graph -
     *   parseMermaidGraph 结果。
     * @returns {{positions:Map<string, {x:number, y:number, w:number, h:number}>,
     *   width:number, height:number}} 坐标与画布尺寸。
     */
    function layoutMermaidNodes({ nodes, edges, dir }) {
      const NODE_H = 30
      const ids = [...nodes.keys()]
      const layer = new Map(ids.map(id => [id, 0]))
      const maxIter = Math.min(ids.length + 1, 12)
      for (let iter = 0; iter < maxIter; iter++) {
        let changed = false
        for (const edge of edges) {
          const want = (layer.get(edge.from) ?? 0) + 1
          if (want > (layer.get(edge.to) ?? 0)) {
            layer.set(edge.to, want)
            changed = true
          }
        }
        if (!changed) break
      }
      /**
       * 估算节点宽度（中文按 12px、其余按 7px 计）。
       * @param {string} label - 节点标签。
       * @returns {number} 像素宽度（58–240）。
       */
      const measure = (label) => Math.min(240, Math.max(58, Math.round(24
        + [...label].reduce((sum, ch) => sum + (/[\u3000-\u9fff\uff00-\uffef]/.test(ch) ? 12 : 7), 0))))
      /** @type {Map<string, {x:number, y:number, w:number, h:number}>} */
      const positions = new Map()
      /** @type {Map<number, string[]>} */
      const layers = new Map()
      for (const id of ids) {
        const level = layer.get(id) ?? 0
        if (!layers.has(level)) layers.set(level, [])
        layers.get(level).push(id)
      }
      const ordered = [...layers.entries()].sort((a, b) => a[0] - b[0])
      let width = 40
      let height = 40
      if (dir === 'TD') {
        let y = 32
        for (const [, members] of ordered) {
          let x = 18
          for (const id of members) {
            const w = measure(nodes.get(id).label)
            positions.set(id, { x, y, w, h: NODE_H })
            x += w + 26
          }
          width = Math.max(width, x - 26 + 18)
          y += NODE_H + 44
        }
        height = Math.max(height, y - 44 + 18)
      } else {
        let x = 32
        for (const [, members] of ordered) {
          const colW = Math.max(...members.map(id => measure(nodes.get(id).label)))
          let y = 18
          for (const id of members) {
            positions.set(id, { x, y, w: colW, h: NODE_H })
            y += NODE_H + 18
          }
          width = Math.max(width, x + colW + 18)
          height = Math.max(height, y - 18 + 18)
          x += colW + 56
        }
      }
      return { positions, width, height }
    }

    /**
     * 极简 mermaid flowchart 渲染（零依赖，纯 SVG）。
     * 只支持生成 prompt 约定出的常见子集：`flowchart|graph TD|TB|LR`、
     * 节点 `id[label]` / `id(label)` / `id{label}` / `id((label))`（含
     * `[[..]]`、`{{..}}`）、边 `-->` / `---` / `==>` / `-.->`（可带
     * `|label|`），以及 `subgraph 名称` … `end` 分组（渲染为虚线框 +
     * 组名）。`%%` 注释与 classDef/style 等指令行跳过；其他图类型
     * （sequenceDiagram 等）返回 null，由调用方降级为代码块。
     * 布局为确定性分层：TD 按最长路径分层、层内按出现顺序排列；LR 交换
     * 轴。环回边反向连接，环不会无限展开（迭代上限 12 层）。
     * @param {string} source - mermaid 源码（围栏内文本）。
     * @param {number} key - React key。
     * @returns {object|null} SVG 元素；无法识别时 null。
     */
    /** mermaid 渲染配色（主题令牌 + 字面量回退）。 */
    const MERMAID_COLORS = {
      edge: 'var(--dsw-alias-border-l2, #9ca3af)',
      text: 'var(--dsw-alias-label-primary, #111827)',
      muted: 'var(--dsw-alias-label-secondary, #6b7280)',
      border: 'var(--dsw-alias-border-l2, #d1d5db)',
      bg: 'var(--dsw-alias-bg-layer-1, #ffffff)',
      bg2: 'var(--dsw-alias-bg-layer-2, #f9fafb)',
    }

    /**
     * mermaid 边的端点几何：TD 走纵向、LR 走横向；目标在源上游（环回）时
     * 改连对边，避免线穿过节点。v0.355 自 renderMermaidDiagram 拆出。
     * @param {{x:number,y:number,w:number,h:number}} from - 源节点位置。
     * @param {{x:number,y:number,w:number,h:number}} to - 目标节点位置。
     * @param {'TD'|'LR'} dir - 布局方向。
     * @returns {{x1:number,y1:number,x2:number,y2:number}} 端点坐标。
     */
    function mermaidEdgeGeometry(from, to, dir) {
      let x1
      let y1
      let x2
      let y2
      if (dir === 'TD') {
        x1 = from.x + from.w / 2
        y1 = from.y + from.h
        x2 = to.x + to.w / 2
        y2 = to.y
        // 目标在源上方（环回）：改从顶边连到底边，避免线穿过节点
        if (y2 < y1) {
          y1 = from.y
          y2 = to.y + to.h
        }
      } else {
        x1 = from.x + from.w
        y1 = from.y + from.h / 2
        x2 = to.x
        y2 = to.y + to.h / 2
        if (x2 < x1) {
          x1 = from.x
          x2 = to.x + to.w
        }
      }
      return { x1, y1, x2, y2 }
    }

    /**
     * mermaid 分组框（subgraph）元素：包围组内节点（虚线底框 + 组名），
     * 先于边/节点绘制。v0.355 自 renderMermaidDiagram 拆出。
     * @param {Map<string, string[]>} groups - 组名 → 成员节点。
     * @param {Map<string, object>} positions - 布局位置。
     * @returns {Array} g 元素数组。
     */
    function mermaidGroupElements(groups, positions) {
      return [...groups.entries()]
        .filter(([, members]) => members.some(id => positions.has(id)))
        .map(([name, members], index) => {
          const rects = members.map(id => positions.get(id)).filter(Boolean)
          const minX = Math.min(...rects.map(r => r.x)) - 12
          const minY = Math.min(...rects.map(r => r.y)) - 24
          const maxX = Math.max(...rects.map(r => r.x + r.w)) + 12
          const maxY = Math.max(...rects.map(r => r.y + r.h)) + 12
          return h('g', { key: `g${index}` },
            h('rect', {
              x: minX, y: minY, width: maxX - minX, height: maxY - minY,
              rx: 8, fill: MERMAID_COLORS.bg2, stroke: MERMAID_COLORS.border, strokeWidth: 1, strokeDasharray: '4 3',
            }),
            h('text', {
              x: minX + 8, y: minY + 14, fontSize: 10, fill: MERMAID_COLORS.muted,
            }, name))
        })
    }

    /**
     * mermaid 边元素：线（箭头经 defs marker）+ 可选标签。v0.355 自
     * renderMermaidDiagram 拆出。
     * @param {Array<{from:string,to:string,label:string}>} edges - 边。
     * @param {Map<string, object>} positions - 布局位置。
     * @param {'TD'|'LR'} dir - 布局方向。
     * @returns {Array} g 元素数组（位置缺失的边被滤除）。
     */
    function mermaidEdgeElements(edges, positions, dir) {
      return edges.map((edge, index) => {
        const from = positions.get(edge.from)
        const to = positions.get(edge.to)
        if (!from || !to) return null
        const { x1, y1, x2, y2 } = mermaidEdgeGeometry(from, to, dir)
        const children = [h('line', {
          key: 'l', x1, y1, x2, y2,
          stroke: MERMAID_COLORS.edge, strokeWidth: 1.2,
          markerEnd: 'url(#repowiki-mermaid-arrow)',
        })]
        if (edge.label) {
          children.push(h('text', {
            key: 't',
            x: (x1 + x2) / 2 + 4, y: (y1 + y2) / 2 - 4,
            fontSize: 10, fill: MERMAID_COLORS.muted, textAnchor: 'middle',
          }, edge.label))
        }
        return h('g', { key: `e${index}` }, ...children)
      }).filter(Boolean)
    }

    /**
     * mermaid 节点元素：按 shape 分发（菱形 polygon / 圆形 ellipse /
     * 矩形 rect，round 为胶囊圆角）+ 居中文字。v0.355 自
     * renderMermaidDiagram 拆出。
     * @param {string[]} ids - 节点 id 序。
     * @param {Map<string, object>} positions - 布局位置。
     * @param {Map<string, {label:string,shape:string}>} nodes - 节点声明。
     * @returns {Array} g 元素数组。
     */
    function mermaidNodeElements(ids, positions, nodes) {
      return ids.map((id) => {
        const pos = positions.get(id)
        const node = nodes.get(id)
        const cx = pos.x + pos.w / 2
        const cy = pos.y + pos.h / 2
        let shape
        if (node.shape === 'diamond') {
          shape = h('polygon', {
            points: `${cx},${pos.y} ${pos.x + pos.w},${cy} ${cx},${pos.y + pos.h} ${pos.x},${cy}`,
            fill: MERMAID_COLORS.bg, stroke: MERMAID_COLORS.border, strokeWidth: 1.2,
          })
        } else if (node.shape === 'circle') {
          shape = h('ellipse', {
            cx, cy, rx: pos.w / 2, ry: pos.h / 2,
            fill: MERMAID_COLORS.bg, stroke: MERMAID_COLORS.border, strokeWidth: 1.2,
          })
        } else {
          shape = h('rect', {
            x: pos.x, y: pos.y, width: pos.w, height: pos.h,
            rx: node.shape === 'round' ? pos.h / 2 : 6,
            fill: MERMAID_COLORS.bg, stroke: MERMAID_COLORS.border, strokeWidth: 1.2,
          })
        }
        return h('g', { key: `n${id}` }, shape, h('text', {
          x: cx, y: cy + 4, fontSize: 12, fill: MERMAID_COLORS.text, textAnchor: 'middle',
        }, node.label))
      })
    }

    /**
     * 极简 mermaid flowchart SVG 渲染（零依赖，纯字符串解析）。
     * 编排 parseMermaidGraph → layoutMermaidNodes → 三组元素装配；
     * 各元素构建器 v0.355 拆出为同名单元。
     * @param {string} source - 围栏内文本。
     * @param {number} key - React key。
     * @returns {object|null} SVG 元素；无法识别时 null。
     */
    function renderMermaidDiagram(source, key) {
      const graph = parseMermaidGraph(source)
      if (!graph) return null
      const { nodes, edges, groups, ids, dir } = graph
      const { positions, width, height } = layoutMermaidNodes({ nodes, edges, dir })
      return h('svg', {
        key,
        viewBox: `0 0 ${Math.round(width)} ${Math.round(height)}`,
        width: '100%',
        role: 'img',
        'aria-label': 'Mermaid diagram',
        style: { display: 'block', maxWidth: '100%', height: 'auto', margin: '0 0 10px' },
      },
        h('defs', { key: 'defs' }, h('marker', {
          id: 'repowiki-mermaid-arrow',
          viewBox: '0 0 10 10', refX: 9, refY: 5,
          markerWidth: 6, markerHeight: 6, orient: 'auto-start-reverse',
        }, h('path', { d: 'M 0 0 L 10 5 L 0 10 z', fill: MERMAID_COLORS.edge }))),
        ...mermaidGroupElements(groups, positions),
        ...mermaidEdgeElements(edges, positions, dir),
        ...mermaidNodeElements(ids, positions, nodes),
      )
    }

    /**
     * 判断一行是否为 GFM 表格分隔行（`| --- | :--: |`）。
     * @param {string} line - 行文本。
     * @returns {boolean} 是则为 true。
     */
    function isTableDelimiter(line) {
      return /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(line)
    }

    /**
     * 拆分表格行：支持 `\|` 转义与首尾竖线。
     * @param {string} row - 行文本。
     * @returns {string[]} 单元格文本。
     */
    function splitTableRow(row) {
      const trimmed = row.trim()
      const cells = []
      let current = ''
      for (let index = 0; index < trimmed.length; index++) {
        const char = trimmed[index]
        if (char === '\\' && trimmed[index + 1] === '|') { current += '|'; index++; continue }
        if (char === '|') { cells.push(current.trim()); current = ''; continue }
        current += char
      }
      cells.push(current.trim())
      if (trimmed.startsWith('|') && cells[0] === '') cells.shift()
      if (trimmed.endsWith('|') && cells[cells.length - 1] === '') cells.pop()
      return cells
    }

    /**
     * 表格单元格对齐方式。
     * @param {string} cell - 分隔行单元格。
     * @returns {'left'|'center'|'right'} 对齐方式。
     */
    function tableAlignment(cell) {
      const left = cell.startsWith(':')
      const right = cell.endsWith(':')
      if (left && right) return 'center'
      return right ? 'right' : 'left'
    }

    /**
     * 解析连续的（可缩进）列表行并构建嵌套树。
     * 支持 `-`/`*` 与 `N.`；缩进按两个空格为一层（制表符按两空格计）。
     * @param {string[]} lines - 全文行。
     * @param {number} start - 起始行索引。
     * @returns {{items:Array<{ordered:boolean, text:string, children:Array}>, next:number}}
     *   顶层条目树与下一行索引。
     */
    function parseListTree(lines, start) {
      const entries = []
      let next = start
      while (next < lines.length) {
        const match = /^(\s*)([-*]|\d+\.)\s+(.*)$/.exec(lines[next])
        if (!match) break
        entries.push({
          indent: match[1].replace(/\t/g, '  ').length,
          ordered: /^\d/.test(match[2]),
          text: match[3],
        })
        next++
      }
      const items = []
      const baseIndent = entries.length > 0 ? entries[0].indent : 0
      const stack = [{ indent: baseIndent - 1, children: items }]
      for (const entry of entries) {
        while (stack.length > 1 && entry.indent <= stack[stack.length - 1].indent) stack.pop()
        const node = { ordered: entry.ordered, text: entry.text, children: [] }
        stack[stack.length - 1].children.push(node)
        stack.push(node)
      }
      return { items, next }
    }

    /**
     * 渲染嵌套列表树；相邻同类型条目合并为一个 ul/ol。
     * @param {Array<{ordered:boolean, text:string, children:Array}>} items - 条目。
     * @param {number} depth - 嵌套深度（0 为顶层）。
     * @param {() => number} nextKey - React key 生成器。
     * @returns {Array} React 元素数组。
     */
    function renderListTree(items, depth, nextKey) {
      const groups = []
      for (const item of items) {
        const kind = item.ordered ? 'ol' : 'ul'
        const last = groups[groups.length - 1]
        if (last && last.kind === kind) last.items.push(item)
        else groups.push({ kind, items: [item] })
      }
      return groups.map(group => h(group.kind, {
        key: nextKey(),
        style: {
          margin: depth === 0 ? '0 0 10px' : '4px 0 0',
          paddingLeft: 20,
          fontSize: 13,
          lineHeight: 1.6,
        },
      }, ...group.items.map((item) => {
        const children = [...inlineText(item.text)]
        if (item.children.length > 0) children.push(...renderListTree(item.children, depth + 1, nextKey))
        return h('li', { key: nextKey() }, ...children)
      })))
    }

    /**
     * 极简 Markdown 渲染器（零依赖：practices 禁止引入第三方前端包，
     * 手写解析器复用宿主 React）。支持：frontmatter 跳过、#~/##~/### 标题、
     * 代码围栏、无序/有序列表（含两级以上缩进嵌套）、引用、分隔线、GFM
     * 表格（含对齐与 `\|` 转义）、加粗、行内代码、链接。
     * 不支持图片与 HTML 内嵌（资产文本不含这些形态）。
     * @param {string} md - Markdown 文本。
     * @returns {Array} React 元素数组。
     */
    /**
     * 收集代码围栏内容行（遇到闭合 ``` 为止）。
     * @param {string[]} lines - 归一化 LF 后的行。
     * @param {number} i - 围栏开头行索引（0-based）。
     * @returns {{codeLines:string[], nextI:number}} 内容行与下一行索引。
     */
    function collectCodeFenceLines(lines, i) {
      const codeLines = []
      let at = i + 1
      while (at < lines.length && !lines[at].startsWith('```')) {
        codeLines.push(lines[at]); at++
      }
      return { codeLines, nextI: at + 1 } // 越过闭合围栏
    }

    /**
     * 判断一行是否与下一行构成 GFM 表格起始（含分隔行判定）。
     * @param {string} line - 当前行。
     * @param {string|undefined} nextLine - 下一行。
     * @returns {boolean} 表格起始返回 true。
     */
    function isMarkdownTableStart(line, nextLine) {
      return line.includes('|') && nextLine !== undefined && isTableDelimiter(nextLine)
    }

    /**
     * 收集表格正文行（到空行、块级起始或无 `|` 为止）。
     * @param {string[]} lines - 归一化 LF 后的行。
     * @param {number} i - 首个数据行索引（0-based）。
     * @returns {{rows:string[][], nextI:number}} 单元格行与下一行索引。
     */
    function collectTableRowLines(lines, i) {
      const rows = []
      let at = i
      while (at < lines.length && lines[at].trim() !== '' && lines[at].includes('|')
        && !/^(#{1,6}\s|```|>\s|\s*([-*]|\d+\.)\s)/.test(lines[at])) {
        rows.push(splitTableRow(lines[at]))
        at++
      }
      return { rows, nextI: at }
    }

    /**
     * 收集引用块行（`> ` 前缀的连续行，已剥前缀）。
     * @param {string[]} lines - 归一化 LF 后的行。
     * @param {number} i - 引用首行索引（0-based）。
     * @returns {{quoteLines:string[], nextI:number}} 引用文本与下一行索引。
     */
    function collectQuoteLines(lines, i) {
      const quoteLines = []
      let at = i
      while (at < lines.length && lines[at].startsWith('> ')) {
        quoteLines.push(lines[at].slice(2)); at++
      }
      return { quoteLines, nextI: at }
    }

    /**
     * 收集段落行（到空行或任一块级起始为止）。返回空数组时调用方须
     * 自行推进行号——否则外层 while 会重访同一行造成死循环。
     * @param {string[]} lines - 归一化 LF 后的行。
     * @param {number} i - 段落首行索引（0-based）。
     * @returns {{paraLines:string[], nextI:number}} 段落文本与下一行索引。
     */
    function collectParagraphLines(lines, i) {
      const paraLines = []
      let at = i
      while (at < lines.length && lines[at].trim() !== ''
        && !/^(#{1,6}\s|```|-{3,}$|>\s|[-*]\s|\d+\.\s|\s*([-*]|\d+\.)\s)/.test(lines[at])) {
        paraLines.push(lines[at]); at++
      }
      return { paraLines, nextI: at }
    }

    /**
     * 渲染代码围栏原文块（mermaid 不可识别 / 非 mermaid 语言的兜底）。
     * @param {string} codeText - 围栏内容（已 join）。
     * @param {number} key - 元素 key。
     * @returns {object} pre 元素。
     */
    function renderCodeFenceBlock(codeText, key) {
      return h('pre', {
        key,
        style: {
          padding: 12, borderRadius: 'var(--dsw-radius-sm, 8px)', fontSize: 12, lineHeight: 1.5,
          overflow: 'auto', margin: '0 0 10px',
          background: 'var(--dsw-alias-bg-layer-2, #f3f4f6)',
          border: '1px solid var(--dsw-alias-border-l2, #d1d5db)',
        },
      }, codeText)
    }

    /**
     * 渲染 GFM 表格（表头与对齐来自分隔行，单元格参与行内格式）。
     * @param {string[]} headers - 表头单元格。
     * @param {string[]} aligns - 每列对齐（left/center/right）。
     * @param {string[][]} rows - 数据行。
     * @param {number} key - 元素 key。
     * @returns {object} 表格容器元素。
     */
    function renderMarkdownTable(headers, aligns, rows, key) {
      const cellStyle = align => ({
        border: '1px solid var(--dsw-alias-border-l2, #d1d5db)',
        padding: '4px 8px',
        textAlign: align,
      })
      return h('div', {
        key, style: { overflowX: 'auto', margin: '0 0 10px' },
      }, h('table', {
        style: { borderCollapse: 'collapse', fontSize: 12, lineHeight: 1.5 },
      },
      h('thead', null, h('tr', null, ...headers.map((text, column) => h('th', {
        key: column,
        scope: 'col',
        style: {
          ...cellStyle(aligns[column]),
          background: 'var(--dsw-alias-bg-layer-2, #f3f4f6)',
          fontWeight: 600,
        },
      }, ...inlineText(text))))),
      rows.length > 0 ? h('tbody', null, ...rows.map((cells, row) => h('tr', { key: row },
        ...headers.map((_, column) => h('td', {
          key: column, style: cellStyle(aligns[column]),
        }, ...inlineText(cells[column] ?? '')))))) : null))
    }

    /**
     * 返回 frontmatter（首行 `---` 到下一个 `---`）结束之后的起始行索引；
     * 无 frontmatter 或无闭合 `---` 时返回 0（首行将按普通块解析）。
     * @param {string[]} lines - 归一化 LF 后的行。
     * @returns {number} 解析起始索引（0-based）。
     */
    function skipMarkdownFrontmatter(lines) {
      if (lines[0] !== '---') return 0
      const end = lines.indexOf('---', 1)
      return end > 0 ? end + 1 : 0
    }

    function renderMarkdown(md) {
      // 统一换行为 LF：Windows 检出（autocrlf）会把语料 .md 变成 CRLF，
      // 此时 `.` 不匹配 \r、无 /m 时 `$` 不在 \r 前断言，导致 `# 标题\r`
      // 之类行无法被任何块级分支识别而跌进空段落兜底——该兜底不推进行号，
      // 会死循环耗尽内存。入口处归一化后各行解析逻辑无需逐处兼容 \r。
      const lines = String(md ?? '').replace(/\r\n?/g, '\n').split('\n')
      const blocks = []
      // 标题锚点计数：与目录链接（#锚点）一致，重名标题追加序号
      const headingAnchors = new Map()
      // frontmatter（首行 --- 到下一个 ---）跳过不渲染：i 恒从 0 起始，
      // 一次性判定与在循环内按 i === 0 检查等价
      let i = skipMarkdownFrontmatter(lines)
      let key = 0
      const headingStyle = (level) => ({
        margin: level === 1 ? '0 0 10px' : '14px 0 6px',
        fontSize: level === 1 ? 18 : level === 2 ? 15 : level === 3 ? 14 : 13,
        fontWeight: 600,
        color: 'var(--dsw-alias-label-primary, #111827)',
      })
      const paragraphStyle = { margin: '0 0 10px', fontSize: 13, lineHeight: 1.6 }
      while (i < lines.length) {
        const line = lines[i]
        // 代码围栏：mermaid 尝试画成 SVG，其余（或无法识别）保持原文
        if (line.startsWith('```')) {
          const fenceLang = line.slice(3).trim().toLowerCase()
          const fence = collectCodeFenceLines(lines, i)
          i = fence.nextI
          if (fenceLang === 'mermaid') {
            const diagram = renderMermaidDiagram(fence.codeLines.join('\n'), key)
            if (diagram) {
              key++
              blocks.push(diagram)
              continue
            }
          }
          blocks.push(renderCodeFenceBlock(fence.codeLines.join('\n'), key++))
          continue
        }
        // 标题（# ~ ######）：带锚点 id，供自动目录链接页内跳转
        const heading = /^(#{1,6})\s+(.*)$/.exec(line)
        if (heading) {
          const level = heading[1].length
          const id = anchorOf(heading[2], headingAnchors)
          // 页面 h1 由外层容器承担：Markdown 的 # 映射为 h2，最深到 h6
          blocks.push(h(`h${Math.min(level + 1, 6)}`, { key: key++, id, style: headingStyle(level) },
            ...inlineText(heading[2])))
          i++
          continue
        }
        // 分隔线（独占一行的 ---）
        if (/^-{3,}$/.test(line)) {
          blocks.push(h('hr', {
            key: key++,
            style: { border: 0, margin: '12px 0', borderTop: '1px solid var(--dsw-alias-border-l2, #d1d5db)' },
          }))
          i++
          continue
        }
        // 引用
        if (line.startsWith('> ')) {
          const quote = collectQuoteLines(lines, i)
          i = quote.nextI
          blocks.push(h('blockquote', {
            key: key++,
            style: {
              margin: '0 0 10px', padding: '6px 12px',
              borderLeft: `3px solid var(--dsw-alias-border-l2, #d1d5db)`,
              color: 'var(--dsw-alias-label-secondary, #6b7280)', fontSize: 13,
            },
          }, ...quote.quoteLines.map((t, k) => h('div', { key: k }, ...inlineText(t)))))
          continue
        }
        // 无序/有序列表（可缩进嵌套）：按缩进构建树后递归渲染
        if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
          const parsed = parseListTree(lines, i)
          blocks.push(...renderListTree(parsed.items, 0, () => key++))
          i = parsed.next
          continue
        }
        // GFM 表格：表头行 + 分隔行（| --- | :--: |），单元格参与行内格式
        if (isMarkdownTableStart(line, i + 1 < lines.length ? lines[i + 1] : undefined)) {
          const headers = splitTableRow(line)
          const aligns = splitTableRow(lines[i + 1]).map(tableAlignment)
          if (headers.length > 0 && headers.length === aligns.length) {
            i += 2
            const tableRows = collectTableRowLines(lines, i)
            i = tableRows.nextI
            blocks.push(renderMarkdownTable(headers, aligns, tableRows.rows, key++))
            continue
          }
        }
        // 空行
        if (line.trim() === '') { i++; continue }
        // 段落：连继行直到空行或块级起始
        const para = collectParagraphLines(lines, i)
        i = para.nextI
        // 兜底必须推进行号：只要本行既非空又没被段落收集器吃掉（例如
        // 段落终止正则命中但无块级分支认领），说明该行形态超出解析器覆盖面；
        // 不推进会让外层 while 永远重访同一行——死循环、内存无界增长。
        if (para.paraLines.length === 0) i++
        blocks.push(h('p', { key: key++, style: paragraphStyle },
          ...inlineText(para.paraLines.join(' '))))
      }
      return blocks
    }

    /**
     * 安全链接白名单（防 Markdown 链接协议注入）。
     * 仅允许页内锚点、http(s) 与 mailto；javascript:/data:/vbscript:/file:
     * 与协议相对 URL 一律拒绝（渲染为普通文本）。
     * @param {string} raw - 原始 href。
     * @returns {string|null} 可安全渲染的 href；危险返回 null。
     */
    function safeHref(raw) {
      const href = String(raw).trim()
      // 控制字符检测是安全白名单的一部分（URL 走私/换行注入）
      // eslint-disable-next-line no-control-regex
      if (!href || /[\u0000-\u001f\u007f]/.test(href)) return null
      if (href.startsWith('#')) return href
      if (/^https?:\/\//i.test(href)) return href
      if (/^mailto:/i.test(href)) return href
      return null
    }

    /**
     * 行内 Markdown：**加粗**、`代码`、[文本](链接) → h 数组。
     * @param {string} text - 行内文本。
     * @returns {Array} 字符串与元素混合数组。
     */
    function inlineText(text) {
      const tokens = []
      let rest = text
      let key = 0
      while (rest.length > 0) {
        const link = /\[([^\]]+)\]\(([^)\s]+)\)/.exec(rest)
        const bold = /\*\*([^*]+)\*\*/.exec(rest)
        const code = /`([^`]+)`/.exec(rest)
        const href = link ? safeHref(link[2]) : null
        const candidates = [
          link && href ? {
            index: link.index, end: link.index + link[0].length,
            node: h('a', {
              key: key++, href,
              // 页内目录锚点不开新标签；外部链接保持 noopener
              ...(href.startsWith('#') ? {} : { target: '_blank', rel: 'noreferrer noopener' }),
              style: { color: 'var(--dsw-alias-state-business-primary, #2563eb)' },
            }, link[1]),
          } : null,
          bold ? {
            index: bold.index, end: bold.index + bold[0].length,
            node: h('strong', { key: key++ }, bold[1]),
          } : null,
          code ? {
            index: code.index, end: code.index + code[0].length,
            node: h('code', {
              key: key++,
              style: {
                fontSize: 12, padding: '1px 4px', borderRadius: 'var(--dsw-radius-xs, 4px)',
                background: 'var(--dsw-alias-bg-layer-2, #f3f4f6)',
              },
            }, code[1]),
          } : null,
        ].filter(Boolean).sort((a, b) => a.index - b.index)
        if (candidates.length === 0) {
          tokens.push(rest)
          break
        }
        const next = candidates[0]
        if (next.index > 0) tokens.push(rest.slice(0, next.index))
        tokens.push(next.node)
        rest = rest.slice(next.end)
      }
      return tokens
    }

    /** 卡片瓦片/行共用外框样式。 */
    function cardChipStyle() {
      return {
        border: '1px solid var(--dsw-alias-border-l2, #d1d5db)',
        borderRadius: 'var(--dsw-radius-md, 12px)',
        background: 'var(--dsw-alias-bg-layer-1, #ffffff)',
        cursor: 'pointer',
      }
    }

    /** 标签徽章样式。 */
    function tagStyle() {
      return {
        fontSize: 11, padding: '2px 8px', borderRadius: 999, flex: 'none',
        border: '1px solid var(--dsw-alias-border-l2, #d1d5db)',
        color: 'var(--dsw-alias-label-secondary, #6b7280)',
      }
    }

    /**
     * 可点击标签筛选 chip 样式。
     * @param {boolean} active - 是否选中。
     * @returns {object} 样式。
     */
    function tagChipStyle(active) {
      return {
        fontSize: 12, padding: '2px 10px', borderRadius: 999, cursor: 'pointer',
        border: '1px solid var(--dsw-alias-border-l2, #d1d5db)',
        background: active
          ? 'var(--dsw-alias-state-business-primary, #2563eb)'
          : 'var(--dsw-alias-bg-layer-1, #ffffff)',
        color: active
          ? 'var(--dsw-alias-label-on-color, #ffffff)'
          : 'var(--dsw-alias-label-secondary, #6b7280)',
      }
    }

    /** 小号按钮样式（详情关闭等）。 */
    function chipButtonStyle() {
      return {
        width: 28, height: 28, borderRadius: 'var(--dsw-radius-sm, 8px)', flex: 'none', cursor: 'pointer',
        border: '1px solid var(--dsw-alias-border-l2, #d1d5db)',
        background: 'var(--dsw-alias-bg-layer-1, #ffffff)',
        color: 'var(--dsw-alias-label-primary, #111827)', fontSize: 16, lineHeight: 1,
      }
    }

    /** 次要文字样式（工具函数处复用）。 */
    function mutedStyle() {
      return { color: 'var(--dsw-alias-label-secondary, #6b7280)' }
    }

    return {
      inject: ['slots', 'locale', 'uiWorkspace', 'workspaces', 'remote', 'remote.workspaceFiles'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, DICTS), 'repowiki: dictionaries')
        const t = ctx.locale.bind(NS)
        ctx.effect(function* () {
          yield ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
            name: 'sidebar.panellist',
            id: PANEL_KEY,
            order: 20,
            locale: NS,
            label: () => t('panel'),
          }, RepoWikiIcon))
          yield ctx.slots.inject('main', () => ctx.slots.register({
            name: 'main',
            key: PANEL_KEY,
            locale: NS,
            inject: () => ({
              t,
              workspaces: ctx.workspaces,
              startSession: (workspaceId, opts) => ctx.uiWorkspace.startSession(workspaceId, opts),
              files: ctx.remote?.workspaceFiles,
            }),
          }, RepoWikiPage))
        })
      },
    }
  },
})

/**
 * 从 RemoteError（或普通错误）提取错误码。
 * @param {Error} err - 捕获的错误。
 * @returns {string} 错误码（缺失返回 unknown）。
 */
function remoteErrorCode(err) {
  return err?.code || err?.details?.code || (err?.message?.startsWith('workspace-file/') ? err.message : 'unknown')
}

/**
 * 从绑定的文案函数推断 UI locale（复用 t('never') 的语言兜底不可行时，
 * 回退 zh——卡片资产以中英两种子目录存在时优先匹配）。
 * @param {(key:string)=>string} t - 绑定的文案函数。
 * @returns {'zh'|'en'} locale 名。
 */
function localeName(t) {
  return t('reload') === '刷新' ? 'zh' : 'en'
}

/**
 * 构造发给新会话的执行 prompt。
 * 会话 cwd 即所选工作区目录，工具默认锚定它（不显式传 root）。
 * @param {'index'|'extract'|'generate'|'all'} kind - 动作种类。
 * @param {{path:string, title:string}} workspace - 所选工作区。
 * @returns {string} prompt 文本。
 */
function buildPrompt(kind, workspace) {
  const steps = {
    index: ['调用 repowiki-index 工具重建符号索引'],
    extract: ['先调用 repowiki-index 建索引（若索引已存在可直接跳过）', '再调用 repowiki-extract 生成知识卡片'],
    generate: ['调用 repowiki-generate 工具，把已有知识卡片凝练为 Wiki 页面'],
    all: ['调用 repowiki-index 重建符号索引', '调用 repowiki-extract 生成知识卡片', '调用 repowiki-generate 把卡片凝练为 Wiki 页面'],
  }[kind]
  return [
    `请对当前工作区项目（${workspace.title || workspace.path}）执行仓库知识库生成，步骤：`,
    ...steps.map((s, i) => `${i + 1}. ${s}（工具默认作用于当前会话目录；上一步完成后再进行下一步）`),
    `完成后向我报告每一步的结果（文件数/符号数/卡片数/页面数）。`,
  ].join('\n')
}
