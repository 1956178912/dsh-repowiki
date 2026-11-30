# 检查点 270：构造调用归因到类符号（v0.294.0）

## 目标

v0.293.0 之后对剩余 `callsUnresolved` 逐名诊断：两个真实仓库的未解析调用
几乎全是 Python，其中一大桶是**仓库内已定义类的构造调用**——`LLMConfig(…)`、
`RepoExecutor(…)`、`Batch(…)`、`Finding(…)` 等。类符号不在函数/方法定义表里，
这些真实调用点全部落入未解析。这不是统计口径问题，而是归因层的真实召回
缺口：本批把构造调用归因到类符号，而不是继续扩外部白名单。

## 交付

- `src/callgraph.js`
  - `buildCallEdges`：调用点没有任何函数/方法候选且无 receiver 时，查
    `classPaths`（含导入别名原名，与 callable 别名展开一致）。类候选
    **本地定义优先**，其次按该文件导入绑定（含 barrel 唯一来源延伸）收窄；
    按（文件，类名）去重后唯一才建边，`toSymbol` 为真实类名。多候选无法
    收窄计入 `callsAmbiguous`（此前误计 unresolved），不猜测。
  - 边语义：`to` 为类定义文件、`toSymbol` 为类名，表示"实例化该类"。
    `computeSymbolImpact` 按符号名匹配，类变更时实例化点自动成为直接
    影响证据；`assessRisk` 的调用点加分同样生效。
  - `collectCallGraph`：展开种类从 function/method 扩到含 class，类卡片
    的 `calledBy` 即实例化点（出边为空，构造发起者仍是函数/方法）。
  - 限定调用 `obj.Foo()`、已有函数/方法候选的解析路径完全不变。
- `src/schema.js` 解析器 v40 → v41（解析规则未变，派生调用边语义变化，
  沿用 v35/v37/v38/v39 先例强制旧缓存重算；schema 仍 v8）。
- 测试 +8：唯一类本文件/跨文件归因、多文件同名类按导入收窄与
  无证据歧义、类别名导入、函数优先回归、限定调用排除、barrel 唯一来源、
  类展开实例化入边、Python/JS `new` 端到端索引；2 例既有断言按新语义更新
  （本地 `class Path` 构造现在建边；collectCallGraph 展开类）。
- 文档：README 中英、CHANGELOG 中英、`docs/compatibility.md`、
  `docs/coverage.md`、本检查点；`scripts/bench-report.mjs` 补 v0.294.0
  里程碑并重新生成 `docs/benchmarks-callgraph.md`。

## 真实仓库量化

skillspector 无截断，是干净的 1:1 对照；AITester 受 20,000 全库边上限
约束，另用全量诊断（逐点分类、不受截断影响）给出诚实口径。

| repo | 口径 | unresolved (v0.293.0) | unresolved (v0.294.0) | calls 变化 |
|---|---|---|---|---|
| skillspector | 报告统计（无截断） | 2,779 | **1,785** | 3,679 → 4,673（+994） |
| AITester | 全量诊断 | 6,097 | **4,029** | +2,060 构造边、8 转歧义 |
| AITester | 报告统计（20k 上限） | 4,783 | 3,051 | 截断点前移，含位移效应 |
| dsh-repowiki | 报告统计 | 1,025 | 1,028 | 本仓库函数式风格，构造归因 0 条；差值来自本批新增测试源码 |

skillspector 的 994 条构造点全部收窄成功（含 29 处多文件同名类经导入
绑定收窄），歧义计数不变。AITester 报告口径的额外下降部分来自构造边更快
消耗 20k 预算、截断点前移——后续文件的外部/歧义/未解析点不再计入，属
既有截断语义，不是新增召回。

## 语义边界

- 只在**零函数/方法候选**时介入：同名函数存在时仍按函数归因（有测试）。
- 只处理裸调用；`obj.Foo()` 等限定调用不是构造表达式，保持保守。
- 类候选唯一（或收窄到唯一）才建边；多候选计歧义，与 callable 歧义同口径。
- `toSymbol` 是类名而非 `__init__`/`constructor`：影响面按类名匹配更直接，
  也避免跨语言构造器命名差异；不猜测哪个方法是构造器。
- interface/type/enum 等非 class 符号不参与（`Foo()` 不是对接口构造）。
- 不改变调用点提取、schema 形状与文件级 edges；PageRank/环/层检查等
  既有消费者不读 calls，不受影响。

## 验证

- 定向：`node --test test/callgraph.test.js` 54/54。
- 全量：`npm test` 911/911（LANG=en 与 zh）；覆盖率 / lint / typecheck /
  verify:host / verify:wiki / verify:arch / scan:secrets 见最终门禁输出。
- `npm run bench:report` 重新生成报告，含 v0.294.0 里程碑与当前真实仓库表。

## 回滚

`git revert <commit>`；解析器 v41 → v40 仅触发缓存重算，无数据迁移。