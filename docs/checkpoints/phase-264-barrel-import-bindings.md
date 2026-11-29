# 检查点 264：Barrel 感知的导入绑定归因（v0.288.0）

## 目标

phase 262 明确把"barrel 间接再导出"排除在导入绑定归因之外。真实仓库中约
23% 的具名导入指向不定义该符号的 barrel 文件（AITester 898/3,973、
skillspector 146/693、本仓库 157/768）。本批复用项目已有的再导出链解析，
在来源唯一时把绑定延伸到真实定义文件；多来源仍不猜。

## 交付

- `src/callgraph.js`
  - `buildImportBindings(edges, files)` 接入 `buildReexportMaps` /
    `exportedNamesByFile` / `resolveReexportOrigins`（带按 `barrel\0name`
    缓存）。唯一来源时登记来源路径与原名；多来源或解析失败保留边目标。
  - `buildCallEdges(files, edges)` 把 `entries` 传给绑定构建。
  - 裸调用经别名/原名查找候选时，可命中 barrel 下游的真实定义。
- `src/schema.js` 解析器 v36 → v37（派生调用边重算；schema 仍为 v8）。
- `scripts/bench.mjs`：新增 200 次经 barrel 的别名调用场景，断言
  200/200 归因、无导入证据时 0/200。
- 测试 +3：唯一来源延伸、别名经 barrel 归因、多来源歧义拒绝。
- 文档：README 中英、CHANGELOG 中英、`docs/compatibility.md`、
  `docs/coverage.md`、本检查点。

## 真实仓库量化（`node scripts/bench-real.mjs …`）

| repo | ambiguous (v0.287.0) | ambiguous (v0.288.0) | unresolved (v0.287.0) | unresolved (v0.288.0) |
|---|---|---|---|---|
| AITester | 10,003 | 9,996 | 18,073 | 18,071 |
| skillspector | 632 | 632 | 4,824 | 4,824 |
| dsh-repowiki | 795 | 803 | 1,019 | 1,020 |

**诚实结论**：真实收益很小（AITester 歧义仅 −7、未解析 −2），skillspector
无变化；绝大多数 barrel 导入要么本来就是唯一候选，要么来源不唯一而保持
歧义。本仓库数字在版本间不可直接前后对比——本轮修改了它自己的源码，
索引中的符号/边数量也随之变化（1,111 → 1,115 符号、388 → 389 边）。
受控场景仍证明机制正确：200/200 经 barrel 归因，去掉导入证据 0/200。

## 语义边界

- 只沿**唯一**来源收窄；多来源、循环或解析失败时维持原绑定，歧义不猜。
- 再导出链沿用 `MAX_BARREL_DEPTH=4` 与 Python `__all__`/`_` 可见性规则，
  不引入新的推断规则。
- 通配/命名空间导入仍不参与；本文件定义仍优先；`this`/`super`/`self`
  仍交给继承链。
- schema 未变（v8），旧索引仍可读；解析器 v37 只触发派生调用边重算。

## 验证

- 定向：`node --test test/callgraph.test.js` 39/39。
- 全量：`npm test` 893/893（LANG=en 与 zh）；覆盖率 / lint / typecheck /
  verify:host / verify:wiki / verify:arch / scan:secrets 见最终门禁输出。
- `npm run bench -- 1000`：barrel 场景 200/200 断言通过；前几批的继承、
  导入绑定与 Python 分流断言仍通过。

## 回滚

`git revert <commit>`；解析器 v37 → v36 仅触发调用边重算，无数据迁移。
