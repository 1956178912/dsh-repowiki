# 调用图基准报告

- 版本：v0.405.0（索引 schema v10，解析器 v79）
- 生成命令：`node scripts/bench-report.mjs /Users/wangchenyu/Workspace/AITester /Users/wangchenyu/Workspace/skillspector`（或 `npm run bench:report -- <目录 ...>`）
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
| v0.300.0 | receiver 来源证明（绑定/别名/传递） | 988 | 6,782 | 678 | 581 |
| v0.301.0 | 多绑定合取 + 闭包捕获 + 多行签名范围 | 962 | 6,686 | 596 | 580 |
| v0.302.0 | docstring 三引号遮蔽 + 转义行号修正 | 606 | 6,655 | 276 | 557 |
| v0.303.0 | 遮蔽器按语言分流（# 尾随注释 / 非嵌套块注释 / 三引号转义） | 600 | 6,658 | 261 | 556 |
| v0.304.0 | 命令替换嵌套 heredoc 屏蔽 | 581 | 6,656 | 261 | 556 |
| v0.306.0 | pytest mark 与 pydantic 模型族外部分流 | 557 | 6,656 | 231 | 556 |
| v0.307.0 | JS/TS ES 内置构造与 node: 导入外部分流 | 557 | 6,656 | 227 | 556 |
| v0.309.0 | 多段 receiver 链根证据（receiverChain，schema v10） | 532 | 6,523 | 224 | 556 |
| v0.311.0 | Python 内置异常家族与 isoformat 分流 | 504 | 6,523 | 208 | 556 |
| v0.312.0 | re.Match/Pattern 与框架方法族分流 | 441 | 6,523 | 182 | 556 |
| v0.313.0 | importlib Loader 协议族分流 | 403 | 6,523 | 182 | 556 |
| v0.320.0 | receiver 模块限定的构造归因 | 386 | 6,508 | 182 | 556 |
| v0.324.0 | findBlockEnd 块闭合精度修复（max 复杂度 1469→176） | 386 | 6,508 | 182 | 556 |
| v0.399.0 | 单文件调用点上限 500→4000 并披露截断（解析器 v73） | 393 | 3,837 | 169 | 567 |
| v0.400.0 | JS/TS 模块对象与解构绑定的外部证明、仓库根来源门控（解析器 v74） | 388 | 3,595 | 145 | 567 |
| v0.401.0 | 全库边上限 2 万→5 万、触顶计数模式与弃边披露（解析器 v75；AITester 从此完整计数） | 493 | 4,458 | 145 | 567 |
| v0.402.0 | 跨文件再导出外部证明、DOM 全局 receiver 方法表（解析器 v76） | 493 | 4,458 | 145 | 567 |
| v0.403.0 | 多行圆括号 from-import 具名捕获、bare specifier 模块链守卫、str.format 入表（解析器 v77） | 453 | 3,854 | 142 | 483 |
| v0.404.0 | 纯引用来源的 bare 调用归因（解析器 v78） | 428 | 3,854 | 137 | 470 |
| v0.405.0 | 模块别名接收者按唯一导入文件收窄（解析器 v79） | 428 | 3,511 | 137 | 229 |

## 当前合成基准

由 `node scripts/bench.mjs 1000` 生成：五个场景分别验证继承链、
导入绑定、Python 外部分流、barrel 再导出归因与 receiver 来源证明。

### readConcurrency: 8

| files | symbols | edges | calls | external | unresolved | ambiguous | cold (ms) | warm (ms) | RSS (MiB) |
|---|---|---|---|---|---|---|---|---|---|
| 1000 | 6000 | 1000 | 2000 | 0 | 0 | 0 | 175 | 138 | 80 |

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

### receiver provenance (200 method calls on an externally-bound receiver):

| mode | calls | external | unresolved |
|---|---|---|---|
| with receiver origins | 0 | 200 | 0 |
| without | 200 | 0 | 0 |

### closure capture (200 method calls on a receiver bound in the outer function twice):

| mode | calls | external | unresolved |
|---|---|---|---|
| with multi-binding + closure | 1 | 206 | 0 |
| without | 201 | 6 | 0 |

## 当前真实仓库基准

索引目录：`/Users/wangchenyu/Workspace/AITester`、`/Users/wangchenyu/Workspace/skillspector`。
三组对照分别为完整归因、清空继承声明与不提供导入绑定；
触顶语料的 calls 受全库边上限约束（解析器 v75 起 50,000，旧 20,000 曾静默丢弃最大语料约三分之一真边且诊断计数不完整——计数模式后另弃
边数随 stats.callsEdgesDropped 披露），不能据此判断收益。

| repo | files | symbols | edges | calls | ext | ambig | unresolved | inherit pairs | cold (ms) | top languages |
|---|---|---|---|---|---|---|---|---|---|---|
| AITester | 1000 | 21741 | 4284 | 30611 | 58189 | 3511 | 428 | 140 | 1886 | python:956 shell:44 |
| skillspector | 181 | 3407 | 639 | 5195 | 8265 | 229 | 137 | 129 | 294 | python:179 shell:1 typescript:1 |

| repo | calls (with inheritance) | calls (without) | unresolved (with) | unresolved (without) |
|---|---|---|---|---|
| AITester | 30611 | 30600 | 428 | 428 |
| skillspector | 5195 | 5195 | 137 | 153 |

| repo | call cycles | recursive | module-level sites | top hub (callers) | biggest cycle |
|---|---|---|---|---|---|
| AITester | 1 | 75 | 894 | env_flag(118) | 2x_walk |
| skillspector | 4 | 18 | 337 | Batch(95) | 3x_download_file |

| repo | calls (with import bindings) | calls (without) | ambiguous (with) | ambiguous (without) | unresolved (with) | unresolved (without) |
|---|---|---|---|---|---|---|
| AITester | 30611 | 29190 | 3511 | 4662 | 428 | 685 |
| skillspector | 5195 | 4808 | 229 | 605 | 137 | 157 |

## 语义边界

- 调用图是精度优先的词法归因，不是完整 AST/类型分析；多候选不建边。
- external 只表示已知外部 API，不代表"已确认无调用"；unresolved 才是真实召回缺口。
- 真实仓库索引耗时包含本机 I/O，跨机器数字不可直接比较。
