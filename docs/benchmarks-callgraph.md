# 调用图基准报告

- 版本：v0.299.0（索引 schema v8，解析器 v43）
- 生成命令：`node scripts/bench-report.mjs /Users/wangchenyu/Workspace/AITester /Users/wangchenyu/Workspace/skillspector /Users/wangchenyu/Workspace/dsh-repowiki`（或 `npm run bench:report -- <目录 ...>`）
- 本文件由脚本生成，请勿手工编辑；不含时间戳。耗时与本机 I/O 相关，逐次运行会波动，结论看计数而非毫秒数。

## 历史里程碑（趋势参考）

下表数字来自各阶段检查点，跨越不同版本与运行时刻，仅用于观察趋势；
严格对比请使用下方"当前复测"的同一轮输出。

| 版本 | 变更 | AITester unresolved | AITester ambiguous | skillspector unresolved | skillspector ambiguous |
|---|---|---|---|---|---|
| v0.285.0 | 多语言继承 + 真实仓库基准 | 40,964 | 10,140 | 8,283 | 668 |
| v0.286.0 | 导入绑定感知归因 | 40,550 | 9,980 | 8,279 | 632 |
| v0.287.0 | Python 内置/模块分流 | 18,073 | 10,003 | 4,824 | 632 |
| v0.288.0 | barrel 唯一来源归因 | 18,071 | 9,996 | 4,824 | 632 |
| v0.289.0 | 状态与面板披露 | 18,071 | 9,996 | 4,824 | 632 |
| v0.290.0 | Python 内置方法分流 | 8,460 | 9,996 | 3,034 | 632 |
| v0.291.0 | 全符号守卫 + 标准库类型 | 7,050 | 9,996 | 2,779 | 632 |
| v0.292.0 | 累计基准报告（无运行时变更） | 7,050 | 9,996 | 2,779 | 632 |
| v0.293.0 | Shell heredoc 调用点屏蔽 | 4,783 | 8,975 | 2,779 | 632 |
| v0.294.0 | 构造调用归因到类符号 | 3,051 | 8,662 | 1,785 | 632 |
| v0.295.0 | 调用洞察（环/中枢）+ 别名绑定修复 | 3,051 | 8,662 | 1,785 | 632 |
| v0.296.0 | 架构页调用结构（无解析器变更） | 3,051 | 8,662 | 1,785 | 632 |
| v0.297.0 | 导入来源证明 + 带点基类 | 2,658 | 8,628 | 1,500 | 632 |
| v0.298.0 | 影响面爆炸半径 + 测试收敛（无解析器变更） | 2,658 | 8,628 | 1,500 | 632 |
| v0.299.0 | 未解析诊断 + Python 外部扩面 | 1,464 | 8,628 | 980 | 632 |

## 当前合成基准

由 `node scripts/bench.mjs 1000` 生成：前四个场景分别验证继承链、
导入绑定、Python 外部分流与 barrel 再导出归因。

### readConcurrency: 8

| files | symbols | edges | calls | external | unresolved | ambiguous | cold (ms) | warm (ms) | RSS (MiB) |
|---|---|---|---|---|---|---|---|---|---|
| 1000 | 6000 | 1000 | 2000 | 0 | 0 | 0 | 57 | 25 | 80 |

### inheritance chain (200 subclasses calling inherited method):

| mode | calls | unresolved | ambiguous |
|---|---|---|---|
| with classInheritance | 200 | 0 | 0 |
| without | 0 | 0 | 200 |

### import-binding attribution (200 aliased calls):

| mode | calls | unresolved | ambiguous |
|---|---|---|---|
| with import bindings | 200 | 0 | 0 |
| without | 0 | 200 | 0 |

### python external split (200 builtin/module/method/type calls):

| external | unresolved | ambiguous |
|---|---|---|
| 200 | 0 | 0 |

### barrel attribution (200 aliased calls through a re-export):

| mode | calls | unresolved | ambiguous |
|---|---|---|---|
| with barrel resolution | 200 | 0 | 0 |
| without | 0 | 200 | 0 |

## 当前真实仓库基准

索引目录：`/Users/wangchenyu/Workspace/AITester`、`/Users/wangchenyu/Workspace/skillspector`、`/Users/wangchenyu/Workspace/dsh-repowiki`。
三组对照分别为完整归因、清空继承声明与不提供导入绑定；
calls 受全库 20,000 上限约束，不能据此判断收益。

| repo | files | symbols | edges | calls | ext | ambig | unresolved | inherit pairs | cold (ms) | top languages |
|---|---|---|---|---|---|---|---|---|---|---|
| AITester | 998 | 21734 | 4283 | 20000 | 37601 | 8628 | 1464 | 142 | 1471 | python:954 shell:44 |
| skillspector | 181 | 3407 | 639 | 4673 | 7308 | 632 | 980 | 129 | 189 | python:179 shell:1 typescript:1 |
| dsh-repowiki | 149 | 1154 | 404 | 3854 | 10503 | 865 | 1063 | 0 | 175 | javascript:148 typescript:1 |

| repo | calls (with inheritance) | calls (without) | unresolved (with) | unresolved (without) |
|---|---|---|---|---|
| AITester | 20000 | 20000 | 1464 | 1464 |
| skillspector | 4673 | 4673 | 980 | 980 |
| dsh-repowiki | 3854 | 3854 | 1063 | 1063 |

| repo | call cycles | recursive | module-level sites | top hub (callers) | biggest cycle |
|---|---|---|---|---|---|
| AITester | 8 | 82 | 3141 | group(141) | 12x_judge |
| skillspector | 4 | 18 | 1121 | run_static_patterns(93) | 5x_ainvoke_batch |
| dsh-repowiki | 0 | 13 | 2530 | set(81) |  |

| repo | calls (with import bindings) | calls (without) | ambiguous (with) | ambiguous (without) | unresolved (with) | unresolved (without) |
|---|---|---|---|---|---|---|
| AITester | 20000 | 20000 | 8628 | 8785 | 1464 | 1549 |
| skillspector | 4673 | 4633 | 632 | 668 | 980 | 984 |
| dsh-repowiki | 3854 | 3782 | 865 | 937 | 1063 | 1063 |

## 语义边界

- 调用图是精度优先的词法归因，不是完整 AST/类型分析；多候选不建边。
- external 只表示已知外部 API，不代表"已确认无调用"；unresolved 才是真实召回缺口。
- 真实仓库索引耗时包含本机 I/O，跨机器数字不可直接比较。
