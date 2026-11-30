# 检查点 271：调用洞察（调用中枢 / 互相调用环 / 递归）与别名绑定修复（v0.295.0）

## 目标

v0.294.0 之后对剩余 `callsUnresolved` 逐名诊断：AITester 4,029、skillspector
1,785，高频名是 `items`、`warning`、`object`、`dict`、`assertIn`、`exec_module`，
高频 receiver 是 `patch`、`logger`、`self`、`st`、`loader`、`click`。这些是
Python 标准库/框架方法与 unittest 断言族，扩外部白名单能压数字，但那是**把
认不出的调用改标成"外部"**，不是提高归因能力。

因此本批不追 unresolved 数字，而是把已有的函数级调用图变成**可操作的结构洞察**：
一个仓库里谁被最多函数依赖（改它风险最大）、哪些函数互相调用成环（改一个会
沿着环传导、也说明职责耦合或设计待拆）、哪些函数在自己的调用栈里递归。

## 交付

- `src/call-insights.js`（新增，`// @ts-check`，纯函数）
  - `buildGraph`：只读索引的独立 `calls` 数组，按 `(path, symbol)` 建邻接表、
    调用点计数与每目标每调用方的调用点计数；`fromSymbol` 为空的模块顶层调用
    只累计 `moduleCallSites`，不作为环成员（模块不是可被调用的符号）。
  - `stronglyConnected`：**迭代式** Tarjan（显式栈，避免大仓库递归爆栈），
    分量按成员键字典序稳定输出。
  - `representativeCycle`：每个分量给一条确定性代表回路——从字典序最小成员
    出发、BFS 求最短回路，展开深度上限 8；最短回路本身超过上限（如 12 元环）
    时返回空路径，只报成员与规模，绝不拼一条读不完的链路。
  - 自环单列为"递归函数"，不混入环分组；环成员展示上限 5、分组展示上限 5，
    计数精确并标记 `truncated`。
  - 调用中枢：按 distinct 调用方函数数排序，只收 ≥2 个调用方的目标（1 个调用方
    不构成"中枢"），同分按符号键稳定排序。
  - 导出 `analyzeCallGraph(calls, {hubs, cycles})`、`callCyclesContaining(calls,
    targets, limit)`、常量 `MAX_CALL_INSIGHT_HUBS/CYCLES/MEMBERS/PATH`。
- `src/tool-status.js`：`index.callGraph` 之后新增 `index.callInsights`（有 calls
  才 available，旧索引 `{available:false}`），schema 完整声明，文本新增
  `Call insights: N hub(s) — e.g. …; N call cycle(s) — e.g. …; N recursive` 行。
- `src/impact.js` / `src/tool-impact.js`：`assessRisk` 新增可选 `callCycle`（每组
  +10，上限 20，因子文案 `N function-level call cycle(s) contain changed symbol(s)`）；
  symbol scope 且 `includeCallGraph` 时输出 `callCycles`（每组含成员、代表回路、
  truncated），文本最多 3 行 `- call cycle (N function(s)): a → b → a`。
- `src/callgraph.js` 修复 `buildImportBindings` 缺陷：`import { foo as bar }` 时
  代码把原名 `foo` 也登记成本地绑定，等于宣称"这个文件里 `foo` 可用"。修复为
  只登记本地名 `bar`（未改名的同批导入照常登记原名）。
- 测试：新增 `test/call-insights.test.js` 12 例、`test/status.test.js` 2 例、
  `test/impact.test.js` 1 例、`test/callgraph.test.js` 2 例（含别名回归）；
  2 例既有断言按新语义更新。

## 别名绑定缺陷为什么是真缺陷

提取层对 `import { shared as bar } from './core'` 记录的是
`imported:['shared'] + aliases:[{from:'shared',to:'bar'}]`（JS 与 Python 同形），
即 `symbols` 是**导出侧原名**、`aliases` 才是"原名 → 本地名"。原名 `shared`
在该文件里并不在作用域内，把它当本地绑定会：
1. 让 `shared()` 这个**根本没导入**的调用被"收窄"到 core（凭空的归因置信）；
2. 当同一文件还对另一个文件做了别名导入时，为同一个本地名造出第二条目标路径，
   把本可唯一归因的调用判成歧义（本轮 `test/status.test.js` 用例就是这样暴露的：
   `shared()` 报 ambiguous 2）。

修复后语义：别名导入只归因本地名；原名调用若仍有多个同名定义，保持歧义。

## 真实仓库量化

洞察成本（insights 单独计时，取 7 次最小值）：AITester 20,000 边 20.2ms，
skillspector 4,673 边 3.1ms；对 status 的可感知延迟可忽略。

| repo | calls | 调用环 | 递归函数 | 模块顶层调用点 | 最大中枢（调用方数） | 最大环 |
|---|---|---|---|---|---|---|
| AITester | 20,000（截断） | 8 | 83 | 3,147 | `group` (141) | 12 个成员，`_judge` 出发 |
| skillspector | 4,673 | 4 | 18 | 1,121 | `run_static_patterns` (93) | 5 个成员，`_ainvoke_batch` 出发 |
| dsh-repowiki（自身） | 3,765 | 0 | 13 | 2,473 | `set` (78) | — |

别名绑定修复在真实仓库上**计数不变**（skillspector `calls` 4,673、`ambiguous`
632；AITester 报告口径 `ambiguous` 8,662，受 20k 边上限影响不可逐项对比）——
说明该缺陷是潜伏性的：它只在"该文件只从一处导入该符号、且原名无同名定义"时才
生效，一旦生效就是错误的置信归因。本轮把它修在源头，代价是 2 例固化旧行为的
断言需要按新语义改写。

## 边界（有意保守）

- 只读索引里已有的 `calls`，不重算调用图、不改索引结构、**不动解析器版本**
  （v41 不变）：洞察是按需计算，新增/删除 insight 不会强制全库重索引。
- 环只在函数/方法之间定义；模块顶层调用点不参与环（模块不可被调用）。
- 代表回路是最短回路而非全部回路；高维强连通分量（如 12 元环）连最短回路都
  超过 8 步时省略路径、只报成员，成员列表按上限截断并标注，不假装完整。
- 自环（`f()` 调用自己）单独计"递归"，不进环分组，避免把单函数自调用说成
  "环"。
- 中枢阈值 ≥2 个 distinct 调用方：单一调用方是普通调用，不是共享热点。
- 风险的环加分有上限（+20），不与调用点加分线性叠加成夸张分数。

## 验证

- 定向：`test/call-insights.test.js` 12/12、`test/callgraph.test.js` 56/56、
  `test/status.test.js` 35/35、`test/impact.test.js` 27/27。
- 全量：928/928（LANG=en 与 zh）。
- 覆盖率 lines 98.8% / branches 89.68% / functions 97.23%；lint、typecheck、
  verify:host、verify:wiki、verify:arch、scan:secrets（476 文件）全过。
- `npm run bench:report -- <dirs>` 重新生成 `docs/benchmarks-callgraph.md`，
  新增 v0.295.0 里程碑与"调用环/中枢"表格（`scripts/bench-real.mjs` 增列）。

## 回滚

`git revert <commit>`；纯新增模块与可选字段，回滚不涉及索引或解析器版本，
旧索引与新索引都能正常读取。
