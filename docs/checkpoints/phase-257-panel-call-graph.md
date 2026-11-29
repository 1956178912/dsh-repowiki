# 检查点 257：面板调用图视图 + receiver 类型推断 + 资产闭合（v0.281.0）

## 目标

闭合上一批登记的三项未完成任务：面板调用图视图（callers/callees 深链）、
receiver 变量名到类型的映射（提升召回）、清理 orphan Wiki 页面并冻结架构
基线。完成后重跑全量门禁。

## 交付

- `src/callgraph.js`
  - 新增 `extractReceiverTypes`：从遮蔽后的源码行提取"变量名 → 类名"的
    高置信映射（仅 `x = new Foo()` 与 `x: Foo` 两种显式模式，不猜工厂返回）。
  - 调用点新增可选 `receiverType`；`narrowByParent` 在接收者为类名或已推断
    类型时按 `parent` 收窄跨文件同名方法候选，收窄无果保持保守歧义。
  - `INDEX_PARSER_VERSION` 31 → 32。
- `client.js`（面板）
  - 新增纯函数 `callersForPath(index, path)` / `calleesForPath(index, path)`，
    直接消费 `index.calls`（独立于 `edges`），按路径/行/符号去重排序。
  - `RepoWikiPage` 新增 `detailCallers`/`detailCallees` useMemo 并传入
    `DetailPane`；详情区新增 `Called by` / `Calls` 两个区段，显示
    `caller → symbol`，文件 chip 复用 `fileLink` 的 `onOpenFile` 深链。
  - `DICTS.zh`/`DICTS.en` 新增 `detailCalledBy`/`detailCalls`/`detailCallsMore`。
- 测试（4 项新增）
  - `test/callgraph.test.js`：类型推断与按推断类型收窄跨文件同名方法。
  - `test/client-smoke.test.js`：stub DOM 区段渲染与 chip 点击跳转。
  - `test/client-dom.test.js`：真实 React + jsdom 下真实 click 深链。
- 资产闭合（本地未跟踪生成物）
  - 删除 7 个不在 manifest 的旧 LLM Wiki 页面（orphan warning 清零）。
  - `npm run verify:arch -- --update` 冻结 `arch-baseline.json`；重新以
    module 粒度生成 Wiki 刷新引用指纹（3 页 / 40 引用全部 tracked）。
- 文档：README 中英、CHANGELOG 中英、`docs/compatibility.md`、
  `docs/coverage.md`、本检查点。

## 语义边界

- 类型推断只覆盖显式 `new`/类型标注；动态绑定、工厂函数、跨文件赋值仍不
  归因，诚实计入 `unresolved`（不假装完备）。
- 面板调用图区段只展示已解析的调用边；与 import 级 References/Imports/
  Dependents 分区呈现，互不混淆。
- 资产清理/基线冻结只作用于未跟踪的本地生成物，不进入 Git 提交；回滚为
  重新生成资产或删除基线文件。

## 验证

- 定向：`node --test test/callgraph.test.js test/client-smoke.test.js
  test/client-dom.test.js` 全绿（callgraph 17/17、smoke 38/38、dom 15/15）。
- 全量：`npm test` 865/865（LANG=en）；覆盖率 / lint / typecheck /
  verify:host / verify:arch / verify:wiki / scan:secrets 见最终门禁输出。
- `verify:wiki`：3 页 / 40 引用 / 40 tracked / broken 0 / out-of-range 0 /
  drift 0 / orphan 0 → **PASS**。
- `verify:arch`：基线 schema v1 已冻结，0 新增循环 / 0 层违规 → **PASS**。

## 回滚

`git revert <commit>`；parser v32 → v31 仅触发调用点重新提取。资产清理的
回滚为重新运行 `repowiki-extract` + `repowiki-generate`，基线回滚为删除
`.dsh-repowiki/arch-baseline.json`。
