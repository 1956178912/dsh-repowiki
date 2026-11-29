# 检查点 262：导入绑定感知的调用归因（v0.286.0）

## 目标

闭合上一批真实仓库基准暴露的最大残余缺口：AITester 的 `callsAmbiguous`
仍有 10,140、本仓库 867。已有文件级 `edges` 记录了显式具名导入与本地别名，
调用图却没有使用这份证据；本批用它收窄同名候选，保持"精度优先、不扩大召回"。

## 交付

- `src/callgraph.js`
  - `buildImportBindings(edges)`：把 `edges[].symbols` / `edges[].aliases`
    转成「调用方文件 → 本地名 → {可能目标文件, 原始导出名}」；跳过
    `export-from`/`reexport`（其 aliases 是导出名而非本地绑定）与 `*`。
  - `buildCallEdges(files, edges)`：裸调用可经本地别名找到原符号名的定义候选；
    `foo()`/`bar()`（`import { foo as bar }`）都按导入目标文件收窄。带 receiver
    的调用按 `receiverType` 或类名收窄，且只在类确实声明于导入目标文件时生效。
    `this`/`super`/`self` 仍由继承链处理；收窄失败保留原候选，歧义不建边。
  - 调用边的 `toSymbol` 使用真实定义名（别名调用不再误写本地名）。
- `src/indexer.js`：把 `edges` 传给 `buildCallEdges`；`src/schema.js` 解析器
  v34 → v35（派生调用边语义变化，旧缓存需重算；schema 仍为 v8）。
- `scripts/bench.mjs`：新增受控别名场景（200 次 `local()` 调用、两个同名
  `shared` 定义），断言携带导入证据时 200/200 归因。
- `scripts/bench-real.mjs`：三组独立对照（完整 / 去继承 / 去导入），断言
  `index.stats.calls` 与完整对照逐位一致，防止索引与调用图漂移。
- 测试 +5：绑定提取（含再导出/通配排除）、别名与原名归因、receiver 类型归因、
  本文件定义优先、再导出别名不生效。
- 文档：README 中英、CHANGELOG 中英、`docs/compatibility.md`、
  `docs/coverage.md`、本检查点。

## 真实仓库收益（`node scripts/bench-real.mjs …`）

| repo | calls (with) | calls (without) | ambiguous (with) | ambiguous (without) | unresolved (with) | unresolved (without) |
|---|---|---|---|---|---|---|
| AITester | 20,000 | 20,000 | 9,980 | 10,140 | 40,550 | 40,964 |
| skillspector | 3,678 | 3,638 | 632 | 668 | 8,279 | 8,283 |
| dsh-repowiki | 3,635 | 3,563 | 795 | 867 | 1,015 | 1,015 |

歧义调用分别下降 160 / 36 / 72 条；skillspector 与本仓库新增 40 / 72 条
可归因调用，AITester 触及 20,000 全库上限（`callsTruncated=true`），因此其
calls 数字不能用于判断收益。抽查本仓库新增的 72 条边，均为具名导入符号的
合理调用（如 `readWikiManifest`、`writeIndex`、`normalizeWikiSource`）。

## 语义边界

- 只使用显式具名导入与本地别名；通配/命名空间导入没有可靠的本地绑定名，
  不参与收窄，避免把"可能引用"当成"实际定义"。
- 同一本地名从多个目标导入时保留所有目标，仍是候选收窄而非猜测唯一来源。
- receiver 类型收窄要求该类在导入目标文件中确实有 class 声明；barrel 间接
  再导出不据此建边。
- 本文件定义始终优先；`this`/`super`/`self` 仍交给轻量继承链，不混用导入证据。
- 索引 schema 未变（v8）；解析器 v35 只触发调用点/派生调用边重算，无数据迁移。

## 验证

- 定向：`node --test test/callgraph.test.js` 31/31。
- 全量：`npm test` 885/885（LANG=en）；覆盖率 / lint / typecheck /
  verify:host / verify:wiki / verify:arch / scan:secrets 见最终门禁输出。
- `npm run bench -- 1000`：别名场景 200/200 归因断言通过。
- `node scripts/bench-real.mjs <3 个真实仓库>`：三组对照如上，漂移断言通过。

## 回滚

`git revert <commit>`；解析器 v35 → v34 仅触发调用边重算，既有索引仍可读，
无需数据迁移。
