# 检查点 272：调用结构进入确定性架构页（v0.296.0）

## 目标

v0.295.0 把调用洞察（中枢/环/递归）接进了 `repowiki-status` 与
`repowiki-impact`，但结论只出现在 JSON 与一行短文本里：面板和 Wiki 的读者
看不到"这个仓库最容易被依赖的函数是谁、哪几个函数互相调用成环"。架构总览页
是唯一确定性生成、带引用校验的人类可读页面，本批把调用结构写进这一页。

## 交付

- `src/architecture-page.js`
  - 新增「调用结构 / Call structure」节，紧跟「关键入口」之后（两者都是
    "谁在最中心"的事实）。内容来自索引既有的 `calls` 数组，用
    `analyzeCallGraph` 按需计算，**不改索引结构、不动解析器版本**。
  - 首行汇总：`N(+) 个调用中枢（≥2 个调用方） · M 个互相调用环 · K 个递归函数
    · J 个模块顶层调用点`，中枢被截断时显示 `N+`，计数本身精确。
  - 中枢条目：`- \`set\` in \`src/indexer.js#L903-L907\` — 73 个调用方函数,
    138 处调用点`；引用行号取自索引符号，并用 `clampedEndLine` 钳制到文件行数
    （与复杂度热点同一口径），因此 `verify:wiki` 的越界检查对新增引用同样有效。
  - 环条目：`- 2 个函数: ping (src/loop.ts) → pong (src/loop.ts) → ping`；
    最短回路超过 8 步时省略路径、只列成员并标注"回路已省略"，绝不拼一条读不完
    的链路。
  - 无 `calls` 的旧索引**不输出该节**（而不是输出"0 个环"），与 status 的
    `available:false` 口径一致。
  - 章节引用上限沿用 `MAX_SECTION_SOURCES`，整页引用上限 `MAX_PAGE_SOURCES`。
- `test/architecture-page.test.js` +4：英/中两语文案、符号行号引用与引用去重、
  无 `calls` 时整节省略、超大环省略回路。
- Wiki 资产按生成侧同一套函数刷新（`readIndex` + `readPlan` +
  `buildArchitecturePage` + `renderWikiMarkdown`），清单 v3 的
  `sources/sections/citationDigests` 一并重算；`verify:wiki` 45 条引用全
  tracked、0 drift。

## 真实效果（本仓库架构页）

```
## 调用结构

- 5+ 个调用中枢（≥2 个调用方） · 0 个互相调用环 · 14 个递归函数 · 2321 个模块顶层调用点

**调用中枢**

- `set` in `src/indexer.js#L903-L907` — 73 个调用方函数, 138 处调用点
- `resolve` in `test/fake-fs.mjs#L18-L22` — 50 个调用方函数, 78 处调用点
- `find` in `src/reexports.js#L356-L366` — 16 个调用方函数, 141 处调用点
- `push` in `src/symbols.js#L4301-L4308` — 15 个调用方函数, 63 处调用点
- `makeFakeFs` in `test/fake-fs.mjs#L17-L61` — 15 个调用方函数, 117 处调用点
```

`set` 是 `src/indexer.js` 里的 Map/Set 包装（73 个调用方函数共享它），这与
"indexer 是本仓库最被依赖的模块"一致；`makeFakeFs` 出现在中枢榜说明**测试
夹具也是共享热点**——改动 `test/fake-fs.mjs` 会牵动大量测试，这一点此前只
存在于调用图里，现在页面上看得见。

## 边界（有意保守）

- 只读 `calls`，不重算调用图，不改 schema/解析器；页面因此可以在不重索引的
  情况下随增量生成刷新。
- 调用结构**不写入架构基线快照**：环与中枢是"结构事实"而非"退化判定"，
  进快照会让存量仓库一夜之间多出一堆 `regression`。基线继续只管分层违规、
  导入环、重复块、复杂度、坏导入这些既有种类。
- 中枢阈值仍是 ≥2 个调用方；单调用方是普通调用，不进榜。
- 行号引用只来自索引符号；符号缺失时退回纯路径，不猜行号。

## 验证

- 定向：`test/architecture-page.test.js` 15/15。
- 全量：932/932（LANG=en 与 zh）；覆盖率 lines 98.79% / branches 89.72% /
  functions 97.25%；lint、typecheck、verify:host、verify:wiki、verify:arch、
  scan:secrets 全过。
- Wiki：`wiki/zh/architecture.md` 章节变为 总览 → 关键入口 → 调用结构 →
  重复代码候选 → 复杂度热点 → 未解析的相对导入 → 架构基线。

## 回滚

`git revert <commit>`；纯页面生成逻辑与可选章节，回滚后旧索引仍能正常生成
（该节自动消失）。
