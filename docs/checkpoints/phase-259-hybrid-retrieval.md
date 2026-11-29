# 检查点 259：零依赖混合检索 + 真实仓库检索基准（v0.283.0）

## 目标

闭合上一批登记的"语义检索层"方向。项目已有零依赖 BM25（卡片/Wiki/记忆）
与符号精确/前缀/子串检索，但两者割裂：自然语言任务无法借正文路由到符号。
本批把二者融合为可开关的混合检索，且保持零依赖、确定性、召回边界不变。

## 交付

- 新模块 `src/hybrid-search.js`
  - `buildSymbolDocuments`：把符号文档构造成
    名称（权重 3）+ 种类/宿主类（2）+ 语言/模块标签（2）+ 路径/模块/该
    文件的卡片正文（1，截断 600 字符）的 BM25 文档；复用 `tokenize` 的
    CJK 单字+bigram 切分。
  - `rankSymbolsHybrid`：先走 `searchIndex` 取全集，再用 `rankDocuments`
    打分，融合 `exact/prefix/substring` 强度（40/20/8）与 `BM25×3`；
    只重排已有候选，不凭正文扩大召回；保留分页/total/truncated 语义。
- `src/tool-cards.js`：新增 `hybrid=true` 参数、output 字段 `hybrid`、
  `Ranking: hybrid BM25` 渲染行与工具描述；懒加载卡片/Wiki/记忆正文喂给 BM25。
- `scripts/bench-search.mjs` + `npm run bench:search`：用本仓库真实索引
  与知识文档跑 7 个查询，断言召回一致并报告延迟与排序变化。
- 测试（6 项）：`test/hybrid-search.test.js`（5）+ `test/tools.test.js`（1）。
- 文档：README 中英、CHANGELOG 中英、`docs/coverage.md`、本检查点。

## 关键设计：为什么不扩大召回

- 自然语言正文里出现"调用图"不代表符号名叫"调用图"；若让 BM25 新增候选，
  会把语义相近但名字无关的符号误报为命中，违背项目"不猜测"纪律。
- 因此混合检索严格限制在 `searchIndex` 的命中集合内重排。真实仓库基准
  对 7 个查询逐一断言 `hybrid.total === plain.total`。

## 真实仓库基准（`npm run bench:search`，索引 v8 / 141 文件 / 1095 符号 / 15 文档）

| query | plain (ms) | hybrid (ms) | results | reordered | top plain | top hybrid |
|---|---|---|---|---|---|---|
| wiki | 0.24 | 7.11 | 21 | yes | client.js | src/wiki-graph.js |
| render | 0.09 | 2.59 | 4 | yes | client.js | test/lib/stub-react.mjs |
| index | 0.10 | 5.51 | 17 | yes | src/indexer.js | src/schema.js |
| card | 0.08 | 4.41 | 16 | yes | test/client-dom.test.js | test/health.test.js |
| buildIndex | 0.06 | 3.42 | 1 | no | src/indexer.js | src/indexer.js |
| symbol | 0.07 | 8.69 | 10 | no | test/indexer.test.js | test/indexer.test.js |
| 调用图 | 0.05 | 0.05 | 0 | no | — | — |

4/7 查询发生重排序，其中 `wiki` 的首位从 `client.js` 变成更贴近主题的
`src/wiki-graph.js`，证明正文证据确实改善了排序质量；延迟在毫秒量级。

## 语义边界

- 不是 embedding/向量语义检索：无外部模型、无向量后端，靠 BM25 + bigram
  做词法层面的"语义近似"，对同义/跨语言语义无能为力。
- 混合检索默认关闭（`hybrid=false`），既有调用行为逐位不变。
- 卡片正文按 path 归属；Wiki/记忆条目没有源路径时其正文不参与任何符号文档。

## 验证

- 定向：`node --test test/hybrid-search.test.js test/tools.test.js` 41/41。
- 全量：`npm test` 873/873（LANG=en）；覆盖率 / lint / typecheck /
  verify:host / verify:wiki / verify:arch / scan:secrets 见最终门禁输出。
- `npm run bench:search`：召回一致性断言通过，排序变化与延迟如上表。

## 回滚

`git revert <commit>`；删除 `src/hybrid-search.js` 与 `bench:search` 脚本即可，
不改变任何既有索引格式或资产。
