# 检查点 255：函数级调用图（v0.279.0）

## 目标

项目此前只有文件级 `import` 依赖边，是行业领先代码智能工具（调用图查询）
相对本项目的唯一核心能力缺口——`repowiki-cards references` 的描述本身就
明确写着 "not call-graph or reflection usage"。`docs/review-sqlite-graph-proposal.md`
亦认可"先在现有 JSON 模型上加函数级 calls 提取、与存储解耦"是正确顺序。
本批把调用图作为**独立数组**落地，并提供符号级查询入口。

## 交付

- 新模块 `src/callgraph.js`：
  - `extractCallSites`：语言无关的词法调用点提取，遮蔽 `//`/块/`#` 注释与
    引号/模板字符串，排除定义行签名，按 `line/endLine` 归属到最近（最内层）
    函数/方法；每文件上限 500 站点。
  - `buildCallEdges`：全局符号表 + "本地唯一优先、跨文件唯一才建边、歧义/
    未找到不建边"的保守归因；产出排序后的 `calls` 与
    `ambiguous`/`unresolved`/`truncated` 计数；全库上限 20,000 边。
  - `callersFor`/`calleesFor`/`collectCallGraph`：有界（20 条/方向、5 符号）
    查询与去重排序；模块顶层调用方以空串表示（避免 nullable schema）。
- `src/indexer.js`：`indexOneFile` 提取并缓存 `files[].callSites`（digest 未
  变且 parserVersion 一致时复用）；`buildIndex` 在全部文件解析后统一解析
  出顶层 `calls`，`stats` 新增 `calls`/`callsAmbiguous`/`callsUnresolved`/
  `callsTruncated`。
- `src/schema.js`：`INDEX_SCHEMA_VERSION` 6 → 7（兼容集含 v2–v7），
  `INDEX_PARSER_VERSION` 29 → 30（新提取规则使旧缓存失效）。
- `src/assets.js`：`readIndex` 对旧索引内存补 `calls: []` 与
  `file.callSites: []`；calls 端点与 edges 同样做不可信路径净化，丢弃计数
  仅在非零时写入 `untrusted.calls`（不改变既有 untrusted 形状）。
- `src/tool-cards.js`：新增 `callGraph=true` 参数、output schema 的
  `callGraph`/`callGraphSkipped`/`callGraphTruncated` 字段、`Call graph:` 渲染
  行与工具描述；与 `references=true`（import 级）明确互补。
- 测试 `test/callgraph.test.js`（12 例）：提取（嵌套归属、注释/字符串、Python
  def、关键字、有界）、归因（本地/跨文件/歧义/未找到）、查询（去重/排序/有界）、
  端到端（跨文件与同文件调用、增量复用、旧索引兼容）与关键不变量
  **`calls` 不混入 `edges`**。
- 文档：README 中英（阶段行、cards 行、路线图）、CHANGELOG 中英、
  `docs/compatibility.md`（资产矩阵）、`docs/coverage.md`（两处版本与描述）。

## 关键设计决策：为什么是独立数组而不是新 kind 的 edge

探索确认至少 20+ 处现有消费者只读 `edges` 的 `from/to` 或 `symbols/line`
且不按 `kind` 过滤：PageRank、环/SCC、imports/dependents、影响面、层违规、
模块耦合、未解析 import 审计、未使用导出审计、Wiki 图指纹。把 `calls` 混入
`edges` 会同时污染这些语义。独立 `calls` 数组使本批**零行为变化**地叠加新
能力，回滚只需删除数组与查询入口。

## 语义边界（诚实披露）

- 词法启发式而非完整 AST/类型推断：只归因到仓库内同名唯一函数/方法；
  方法调用（`obj.method()`）按方法名归因，可能与另一类的同名方法混淆——
  多候选时按歧义不建边。
- 注释与字符串被遮蔽；`#` 行注释仅在行内此前为空时生效（避免误伤 JS 私有
  字段）；反引号模板可跨行。
- 调用目标是类/构造器、外部包、动态派发时不建边（definitions 只含
  function/method）。
- `stats.callsAmbiguous`/`callsUnresolved` 让覆盖率缺口可见，不假装全覆盖。

## 验证

- 定向：`node --test test/callgraph.test.js` 12/12 通过。
- 全量：`npm test` 854/854 通过（LANG=en）。
- 覆盖率：行 98.1% / 分支 87.86% / 函数 95.44%，门禁通过。
- 静态：`npm run lint`、`npm run typecheck`、`npm run verify:host`、
  `npm run verify:arch`、`npm run scan:secrets` 全绿。
- 端到端真实工具调用：临时项目 index → cards(`callGraph=true`) 返回
  `compute ← run:app.js:L2 → normalize`，`edges` 仅含 `import`，indexVersion=7。
- 既有非绿项：`npm run verify:wiki` 因本仓库 `.dsh-repowiki/wiki/zh/_index.json`
  本就缺失而 FAIL（与本次改动无关；资产目录未被 Git 跟踪）。

## 回滚

`git revert <commit>`；schema 版本回退后旧索引仍可读（v7 兼容列表保留），
新索引降级为 v6 时调用图在读取侧补空，无数据迁移。
