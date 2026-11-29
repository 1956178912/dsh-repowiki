# 检查点 256：调用图进入影响面 + parent 收窄 + 架构页引用修复（v0.280.0）

## 目标

上一批落地的函数级调用图仍只是"查询能力"：召回偏低、未进入影响面分析，
且暴露 `verify:wiki` 既有 FAIL。本批把调用图兑现为"改动函数 → 调用方受
影响"的直接风险证据，提升同名方法归因精度，并修复本地 Wiki 门禁的真实
缺陷。

## 交付

- `src/callgraph.js`
  - `extractCallSites` 新增 `receiver`（`this`/`super`/类名/变量名）与
    `ownerParent`（调用方所在类的 parent）；正则改为捕获可选限定符。
  - `buildCallEdges` 在候选多于一个时调用 `narrowByParent`：限定的
    `this`/`super` 按 owner 的 parent 收窄，类名限定按候选 parent 收窄；
    收窄无果保持原候选集合，由唯一性规则决定（歧义不建边，宁漏不错）。
  - `INDEX_PARSER_VERSION` 30 → 31（缓存调用点重新提取）。
- `src/impact.js`
  - `computeSymbolImpact(..., calls)` 新增第 6 参数；独立 `calls` 中命中
    变更符号的调用方文件进入 `direct` 与传递 BFS，调用证据单独汇总为
    `callImpact`（去重、有界 20、排序）与 `callImpactTruncated`。
  - `assessRisk` 新增 `callSites` 因子（每两条 +1，上限 15），风险因素
    显式列出 `N resolved call site(s)`。
  - 不传 `calls` 时行为与上一版逐位一致（向后兼容）。
- `src/tool-impact.js`
  - 新增 `includeCallGraph`（默认 true，false 退回仅 import 证据）；结果
    新增 `callImpact`/`callImpactTruncated`，渲染新增 `call evidence:` 行，
    `symbolReferences` 明确为 import 级证据。
- `src/architecture-page.js`（缺陷修复）
  - 新增 `clampedEndLine`：复杂度热点的符号结束行钳制到索引记录的
    `files[].lines`，杜绝 `#Lx-Ly` 越界；行数未知时保持原值（旧索引降级
    为未检查）。
- 测试：`test/callgraph.test.js` +3（限定符/parent 收窄、类名跨文件收窄、
    收窄无果保持歧义）；`test/impact.test.js` +3（调用方直接影响与去重、
    风险因子、工具开关端到端）；`test/architecture-page.test.js` +1（越界
    钳制）。
- 文档：README 中英、CHANGELOG 中英、`docs/compatibility.md`、
  `docs/coverage.md`。

## 语义边界

- 调用图仍是**词法启发式**：只归因仓库内同名唯一函数/方法；`parent`
  收窄只在已有多个候选时生效，不能凭空造边。
- 调用证据不等于运行时调用：动态派发、反射、`eval` 不出现；与
  `symbolReferences`（import 级）、`usages`（词法出现）三者互补且分开报告。
- `calls` 依旧独立于 `edges`：PageRank、环检测、文件级影响面、层检查、
  Wiki 图指纹语义零变化。

## 验证

- 定向：`node --test test/callgraph.test.js test/impact.test.js
  test/architecture-page.test.js` 48/48 通过。
- 全量：`npm test` 861/861 通过（LANG=en）。
- 覆盖率 / lint / typecheck / host / arch / secret：见最终门禁输出。
- 端到端真实工具调用（本仓库 138 文件）：`buildIndex` 的 `calls=3470`、
  `ambiguous=816`、`unresolved=10663`（诚实披露）；`repowiki-impact`
  对 `src/indexer.js#buildIndex` 给出 `callImpact=20`（截断标记 true）、
  `direct=5`、风险 `high 45`，其中因子含
  `20 resolved call site(s) on changed symbols (+10)`。
- `npm run verify:wiki`：**PASS**（3 页 / 40 引用 / 40 tracked /
  broken 0 / out-of-range 0 / drift 0）。剩余 warning：7 个旧 LLM 生成
  页面文件不在新 manifest（orphan，仅警告，未擅自删除未跟踪资产）。

## 回滚

`git revert <commit>`；parser v31 → v30 仅使调用点缓存重提取，无数据迁移。
架构页钳制是纯展示修正，回滚后旧越界引用会重新出现。
