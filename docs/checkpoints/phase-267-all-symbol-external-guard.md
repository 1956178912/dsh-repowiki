# 检查点 267：全符号外部守卫与 Python 标准库类型（v0.291.0）

## 目标

阶段 266 后 AITester 仍有 8,460 条未解析调用，其中约 1,600 条是 Python 标准库
类型构造（`Path` 1,048、`RuntimeError` 221、`Counter` 173、`SystemExit` 160、
`ValueError` 92、`SimpleNamespace` 74 等）。同时发现正确性隐患：外部调用守卫
只查 function/method 定义，若仓库本地定义了 `class Path`，`Path()` 会被误标为
外部 API。本批先修守卫，再分流类型。

## 交付

- `src/callgraph.js`
  - `buildCallEdges` 构建 `knownNames`（所有符号名，含 class/interface/type/
    enum/variable），`isExternalCall(site, lang, knownNames)` 命中即返回 false。
  - 新增 `PYTHON_STDLIB_TYPES`（pathlib 路径类、collections 容器、常见异常、
    datetime/decimal/uuid 等），仅在 Python 且守卫通过后归入 external。
- `src/schema.js` 解析器 v38 → v39（派生调用统计重算；schema 仍为 v8）。
- 测试 +3：标准库类型分流、本地 class 同名守卫、JS 非回归。
- `scripts/bench.mjs`：Python 场景混合内置函数/接收者/方法/类型，断言
  200/200 external、0 unresolved。
- 文档：README 中英、CHANGELOG 中英、`docs/compatibility.md`、
  `docs/coverage.md`、本检查点。

## 真实仓库量化（`node scripts/bench-real.mjs …`）

| repo | unresolved (v0.290.0) | unresolved (v0.291.0) | external (v0.290.0) | external (v0.291.0) |
|---|---|---|---|---|
| AITester | 8,460 | **7,050** | 35,931 | 37,341 |
| skillspector | 3,034 | **2,779** | 6,248 | 6,503 |
| dsh-repowiki | 1,021 | 1,023 | 10,062 | 10,075 |

本仓库为 JavaScript，仅因自身源码变化产生 2 个站点漂移，语义不变。
AITester 的 calls 仍受 20,000 全库上限约束；下降全部体现在
unresolved → external 的诚实分流。

## 语义边界

- 守卫覆盖所有已索引符号名：本地 `class Path` 时 `Path()` 保持未解析，
  不会被误标为外部，也不会错误建边（class 不是 callable 索引目标）。
- 标准库类型只对 `lang='python'` 生效；JS 的 `Path()` 仍是未解析。
- Shell 脚本内嵌的 Python 片段仍按 shell 处理，未跨语言借用白名单。
- schema 未变（v8），解析器 v39 只触发派生调用边统计重算，无数据迁移。

## 验证

- 定向：`node --test test/callgraph.test.js` 45/45。
- 全量：`npm test` 900/900（LANG=en 与 zh）；覆盖率 / lint / typecheck /
  verify:host / verify:wiki / verify:arch / scan:secrets 见最终门禁输出。
- `npm run bench -- 1000`：混合 Python 场景 200/200 external；前几批的
  继承、导入绑定、barrel、方法分流断言仍通过。

## 回滚

`git revert <commit>`；解析器 v39 → v38 仅触发调用边统计重算，无数据迁移。
