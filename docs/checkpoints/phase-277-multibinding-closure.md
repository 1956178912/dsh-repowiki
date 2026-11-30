# 检查点 277：多绑定合取、闭包捕获与 Python 多行签名范围（v0.301.0）

## 目标

上一轮留下的缺口按顺序是：嵌套闭包捕获、海象赋值、属性/容器元素来源、
跨文件构造器来源。本轮先做前三项里可判定的两个（闭包、海象），并把一处
**结构性缺陷**一起修掉：Python 多行签名把函数体截断到签名末尾。

## 诊断（v0.300.0 基线）

`diagnose:calls` 与分类探针（未解析且带 receiver 的调用点分 A–D 四类）：

| 仓库 | A 有绑定未证明 | B 闭包候选 | C 绑定被丢 | D 无绑定 |
|---|---|---|---|---|
| AITester | 34 | 0 | 63 | 307 |
| skillspector | 9 | 9 | 118 | 113 |

C 类里 `match`（69）与 `m`（25）最大：同一函数内 `for match in
_PATTERN_A.finditer(...)` 与 `for match in _PATTERN_B.finditer(...)` 多次绑定，
此前"生产者必须全部一致才保留"把它们整条丢弃。B 类是 `threading.Barrier/
Event` 在外层测试函数绑定、线程闭包里调用。

进一步抽样发现半数 C 类其实是**作用域识别错误**：Python 多行签名
（`def f(\n ...\n) -> T:`）的 `endLine` 停在 `)` 行，函数体内的调用点被挂到
模块层级，来源记录也只能走"全文件唯一"这一条路。`def _run_bounded(\n proc: ...`
的符号范围是 667–668，816 行的 `proc = subprocess.Popen(...)` 因此被记成模块
绑定，反过来给无关函数里的 `proc.kill()` 发了 external 通行证——这是上一轮
已经存在的**精度漏洞**。

## 实现

### 多绑定合取（`products` 不再要求一致）

`extractReceiverOrigins` 为每个 (作用域, 名字) 收集**全部**生产者：只要有一次
绑定来源不明（字面量、容器、形参），整条记录放弃；全部是调用式时，`producer`
保留首个（兼容字段），另写 `producers` 数组。证明侧新增 `originIsExternal`：
数组里**每一条**都要独立证明为索引外，运行期走哪一支都不可能是仓库定义。
条件表达式（`a if c else b`、`or`/`and`）在 `producerOf` 直接拒绝，因为取值
可能来自不同生产者——上一轮把 `c = Console() if ... else None` 认成
`Console` 正是这类近似。

### 闭包捕获

同名绑定按词法外层函数链搬运：内层作用域没有同名形参、自身也没有任何绑定
（无论是否可判定）时，沿 `enclosingParent` 逐层找第一个绑定；找到即止，
可判定就搬进内层（`owner` 记为内层函数名），不可判定就停。只搬运**该作用域
真正用作 receiver** 的名字（`receiverNamesByScope`），避免把无关绑定写进索引；
内层作用域名在文件内必须唯一，同名函数无法区分作用域。

### 海象赋值

`(m := re.search(...))` 记为所在函数作用域绑定；只取括号内的简单形式。

### Python 多行签名范围

`extractPython` 新增 `headerEnd`：从 `def`/`class` 行起按括号配平（参数列表、
返回注解、多行基类列表），得到定义头最后一行，再用它算缩进块。此前
`blockEnd(def 行)` 会把缩进为 0 的 `) -> T:` 当成下一个同级语句。

### 落盘

schema 8 → 9（`receiverOrigins` 条目可带 `producers`），解析器 44 → 45
（需一次性重建）。索引缓存新增字段不改变复用条件（仍按 digest + parserVersion）。

## 实测

| 仓库 | 指标 | v0.300.0 | 本版 |
|---|---|---|---|
| AITester | unresolved | 988 | **962** |
| AITester | ambiguous | 6,782 | **6,686** |
| AITester | external | 40,778 | **40,955** |
| skillspector | unresolved | 678 | **596** |
| skillspector | ambiguous | 581 | **580** |
| skillspector | external | 7,700 | **7,784** |
| skillspector | calls | 4,634 | **4,633** |
| 本仓库（JS/TS） | calls/unresolved/ambiguous | 3,770 / 1,085 / 805 | 不变 |

- skillspector 净减 82（87 个转可判定、5 个精度回归）：60 个来自多绑定/闭包，
  22 个来自多行签名范围；AITester calls 恒为 20,000（触顶），数字只作参考。
- 精度抽样与回归：skillspector 87 个未解析点转为可判定（`m.group`/`m.start`/`match.start`
  来自 `for m in _X.finditer(...)`、`barrier.wait`/`start.wait` 来自外层 `threading.Barrier/Event`
  绑定），另有 5 个点**回到 unresolved**：`proc.kill`/`proc.wait` ×4（`proc` 是 `_run_bounded`
  的形参，此前因函数范围被截断而把 816 行的 `subprocess.Popen` 记成模块级绑定，误判 external）
  与 `entries.move_to_end`（OrderedDict 属性、无来源证据）。AITester 27 转可判定、1 个
  `logger.addFilter` 同样回到 unresolved。这些是精度修正，不是退化：external 只增不减，
  但不再给只能靠"全文件唯一"巧合成立的调用发通行证。
- 本仓库 JS/TS 语料无多绑定/闭包形态，计数逐条不变，说明改动没有扩散风险。

## 有意不做

- **属性/容器元素来源**：`for r in caplog.records`、`for x in self.items`。
- **跨文件/构造器来源**：`self.conn = connect(...)` 在别的模块，或字段由
  `__init__` 形参注入。
- **`global`/`nonlocal` 声明**：闭包搬运只看词法嵌套，不读这两个关键字。
- **条件表达式拆分支**：本轮整类拒绝，不做"所有分支都外部才算外部"的拆分。

## 验证

- `node --test test/*.test.js`：969 pass（新增 6 例：多生产者保留/非调用式放弃、
  合取证明与混合产地照常归因、闭包捕获/形参阻断/重绑定阻断、海象与条件表达式、
  Python 多行签名与多行基类范围）。
- `npm run lint`、`npm run typecheck` 清；`coverage:check` lines 98.8% /
  branches 89.71% / functions 97.3%；`scan:secrets` clean；`verify:host` OK。
- 解析器 v45 重建本仓库索引（149 文件、schema v9）；`verify:arch` PASS
  （基线刷新：156 个高复杂度函数 / 最大复杂度 1449，来源提取与符号头计算
  的新分支被计入）；`verify:wiki` PASS（3 页 45 条引用、0 drift）。
- `scripts/bench.mjs` 新增第 6 个场景 `closure capture`：200 个闭包内调用，
  带证据 0 unresolved / 206 external，无证据 201 条错误边；
  `bench:report` 已重生成（里程碑新增 v0.301.0 行）。
