# 检查点 258：诚实调用覆盖率 + 规模压测基线（v0.282.0）

## 目标

上一批登记"轻量 AST 归属、语义检索、大规模压测"为后续方向。本批先对真实
数据做归因分析，确认 `unresolved=10735` 的绝大多数其实是**正确的保守行为**
（`assert.equal`/`path.join`/`arr.map`/`Math.max` 等外部 API），而非漏召回——
盲目建边会引入大量误报。据此选择"先让覆盖率指标诚实，再谈提升召回"。

## 交付

- `src/callgraph.js`
  - 新增三张高置信白名单：`EXTERNAL_RECEIVERS`（模块对象/全局对象）、
    `EXTERNAL_GLOBALS`（全局函数/构造器）、`EXTERNAL_METHODS`（内置原型方法）。
  - `isExternalCall`：**仅当本仓库没有该名字的任何定义时**才把调用点归为
    外部；本地定义的 `get`/`has`/`push` 不会误标。
  - `buildCallEdges` 返回值新增 `external`；`unresolved` 现在只代表真正缺口。
- `src/indexer.js`：stats 新增 `callsExternal`。
- `src/schema.js`：`INDEX_SCHEMA_VERSION` 7 → 8（兼容集含 v2–v8）。
- `scripts/bench.mjs`：合成仓库加入跨文件函数调用与 `this.method()` 类内调用；
  输出 calls/external/unresolved/ambiguous + 冷/增量耗时；断言增量调用图
  与首次构建逐位一致。
- 测试 `test/callgraph.test.js` +2：外部/未解析分流、"本地定义优先"守卫。
- 文档：README 中英、CHANGELOG 中英、`docs/compatibility.md`、
  `docs/coverage.md`、本检查点。

## 关键数据（真实本仓库 138 文件）

| 指标 | 改前 | 改后 |
|---|---|---|
| calls | 3491 | 3495 |
| callsExternal | — | 9762 |
| callsUnresolved | 10735 | **991** |
| callsAmbiguous | 821 | 821 |

非归因调用中 90.8% 被证实是已知外部 API，剩下的 991 才是真正的召回缺口。
这一分流让"覆盖率"从误导性的 10735 变成有意义的 991。

## 规模压测（两次可复现）

`npm run bench -- 3000`：

| files | symbols | edges | calls | unresolved | cold (ms) | warm (ms) | RSS (MiB) |
|---|---|---|---|---|---|---|---|
| 3000 | 18000 | 3000 | 6000 | 0 | 114 / 113 | 55 / 56 | 109 |

增量构建复用解析结果与调用点，calls 与首次一致（脚本内断言）。

## 语义边界

- 外部白名单是保守的命名启发式：未命中的未知调用仍计 `unresolved`，不假装
  完备；命中集合之外不建边。
- 没有引入完整 AST 或类型检查器；`this` 语义仍依赖 parent 收窄，继承链
  解析与语义检索层留作后续。
- 压测是合成仓库（零依赖、可复现），用于验证规模与增量确定性，不等同于
  真实多语言仓库的端到端延迟。

## 验证

- 定向：`node --test test/callgraph.test.js` 19/19。
- 全量：`npm test` 867/867（LANG=en）；覆盖率 / lint / typecheck /
  verify:host / verify:wiki / verify:arch / scan:secrets 见最终门禁输出。
- `verify:wiki`：索引 v8 / 3 页 / 40 引用 / drift 0 / orphan 0 → PASS。

## 回滚

`git revert <commit>`；schema v8 → v7 后旧索引仍可读（`callsExternal` 缺失时
视为 0），无数据迁移。
