# 检查点 261：多语言继承提取 + 真实仓库端到端基准（v0.285.0）

## 目标

闭合上一批登记的两项未闭合任务：扩展继承提取到 C#/Kotlin/Swift 的 `:` 语法
（带保守接口消歧），并用**真实多语言仓库**（而非仅合成仓库）做端到端基准，
量化 `callsUnresolved` 下降。

## 交付

- `src/callgraph.js`
  - `extractClassInheritance(text, lang)` 按语言处理 `:`：
    - C#：只取第一个基础项，`I`+大写（接口约定）排除；
    - Kotlin：只认带构造括号的基类（接口无括号）；
    - Swift：仅 `class`/`actor` 取第一项，排除 `Protocol`/`Delegate`/
      `DataSource`/`Convertible`/`Representable` 后缀；
  - 继承图只接受**本仓库有 class 定义**的基类（外部接口/第三方基类不入图）；
  - `self`（Python/Ruby）与 `this`/`super` 一同沿链归因。
  - `INDEX_PARSER_VERSION` 33 → 34。
- `scripts/bench-real.mjs`（新增）：对传入的真实目录建索引，报告语言分布、
  调用覆盖率与耗时，并对照清空 `classInheritance` 后的 calls/unresolved。
- 测试 +3：三语言提取与接口/协议排除、本地 class 约束、`self` 沿链。
- 文档：README 中英、CHANGELOG 中英、`docs/compatibility.md`、
  `docs/coverage.md`、本检查点。

## 真实仓库端到端基准（`node scripts/bench-real.mjs …`）

| repo | files | symbols | edges | calls | ext | ambig | unresolved | inherit pairs | cold (ms) | languages |
|---|---|---|---|---|---|---|---|---|---|---|
| AITester | 998 | 21734 | 4283 | 20000 | 5216 | 10140 | 40964 | 90 | 1306 | python:954 shell:44 |
| skillspector | 181 | 3407 | 639 | 3638 | 1143 | 668 | 8283 | 64 | 172 | python:179 shell:1 typescript:1 |
| dsh-repowiki | 142 | 1104 | 388 | 3564 | 9923 | 835 | 1008 | 0 | 145 | javascript:141 typescript:1 |

继承收益对照（同一批调用点，清空继承声明再归因）：

| repo | unresolved (with) | unresolved (without) | 下降 |
|---|---|---|---|
| AITester | 40964 | 40966 | **2** |
| skillspector | 8283 | 8283 | 0 |

**诚实结论**：受控场景中继承链能把 200 条原本歧义的调用全部归因
（见 phase-260），但真实 Python 项目的类方法大多在本类内定义或本身唯一，
跨类解析需求很少，因此真实收益很小（AITester 仅 2 条）。此外 AITester 的
`calls` 触及 20,000 全库上限，`stats.callsTruncated=true`，不能据 calls 数字
判断收益。`dsh-repowiki` 没有类继承声明，收益为 0 属预期。

## 语义边界

- 三语言 `:` 语法只取第一项并做命名约定过滤；多重继承/复杂泛型不处理。
- 继承图只接受本地 class 祖先，外部基类没有本地方法可归因，绝不猜测。
- 真实基准直接索引本机已有项目，不生成占位代码；耗时含该项目的 I/O。
- 仍未做完整 AST、类型检查与向量语义检索（前者需 vendored grammar，
  后者需外部后端，均超出零依赖/Git 共享约束）。

## 验证

- 定向：`node --test test/callgraph.test.js` 26/26。
- 全量：`npm test` 880/880（LANG=en）；覆盖率 / lint / typecheck /
  verify:host / verify:wiki / verify:arch / scan:secrets 见最终门禁输出。
- `node scripts/bench-real.mjs <3 个真实仓库>`：端到端完成，继承对照如上。
- `npm run bench -- 1000`：受控继承场景 200/200 断言仍通过。

## 回滚

`git revert <commit>`；parser v34 → v33 仅触发调用点重新提取，无数据迁移。
