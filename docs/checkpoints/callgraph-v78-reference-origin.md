# 解析器 v78：纯引用来源的 bare 调用归因（0.404.0）

## 目标

v77 已知债务 #1：`orig_init = LLMAnalyzerBase.__init__` 之后调用
`orig_init(...)` 直接执行被引用的方法，但归因层只按变量名找候选——未解析、
被同名自由函数误认领，或因变量名恰为 `strip`/`wait` 等被当成语言内置方法
计外部。v74 已记录成员引用的产地（`receiverOrigins`），缺的是"产地是纯
引用时归因到被引用符号本体"。实现前提是区分纯引用与调用结果：
`orig = Class.method` 与 `orig = Class.method()` 语义不同，后者调用的是
返回值。

真实语料中的形态：skillspector 的 `_original_*` 猴补丁家族
（`_original_base_init`/`_original_base_parse`/`_original_base_build_prompt`）、
AITester 的 `_REAL_RUN_PROBE_MATRIX = cli_app._doctor_run_probe_matrix`、
测试里的 `real = cbd._h2_structure_drift`、`strip = static_runner.
_strip_markdown_structure`、`node = mcp_tool_poisoning.node` 等。

## 决策

- `src/callgraph.js`：`isPureReferenceRhs` 判定绑定右侧——无调用括号、
  非 `new`、非字面量；Python 的 `self.`/`cls.` 与 JS 的 `this.` 根不算
  （实例属性语义不同）。`collectScopeBindings` 对同一记录的全部绑定取
  合取，`pushOriginEntry` 在成立时写可选 `ref: true`，索引表透传。
- `referenceTargetCandidates` 三种归因，均要求**强证据**：
  ① `Class.method`：链根是仓库类 → 只取该类**声明文件**中的同名方法
  （同名类多文件声明时全部保留、由上层判歧义）；
  ② `mod.fn`：链根经导入绑定**唯一**解析到仓库文件 → 只取该文件的
  模块级同名定义（别名导入不改变成员名）；
  ③ 裸标识符 `cb = handler`：本文件定义优先，其次导入绑定（按原名）
  指向的定义；两者都无命中则不猜——形参/局部变量与跨文件函数同名
  时，作用域内并不可见。
- 两段以上的链（`pkg.mod.fn`）不归因：没有逐段证据，按末段猜会在同名
  文件里建假边。调用结果不带 `ref`，仍走原口径。
- 多分支绑定：**每条**生产者都必须解析出目标，全部目标的并集替换候选
  池；任一条解析不到即放弃归因，目标不同则自然落为歧义——不拿半条
  证据建边。
- 未采用：全局同名兜底（形参同名风险）、按变量名回退（现有行为，保留
  给无 `ref` 的绑定）。

## 量化（diag:calls，v77 → v78，调用/未解析/歧义/外部）

- AITester：30,243/453/3,854/58,189 → **30,268**/**428**/3,854/58,189
  （+25 真边、−25 未解析，歧义与外部不变）。
- skillspector：4,929/142/483/8,272 → **4,954**/**137**/**470**/**8,265**
  （+25 真边、−5 未解析、−13 歧义、−7 外部——`strip` 等内置名假外部
  随归因纠正）。
- 归一化逐边 A/B diff：AITester +26/−1、skillspector +25/−0。唯一丢失边
  是 `tests/test_bilingual_skeleton_es.py:78` 的 `real(zh, en)`——绑定为
  `real = cbd._h2_structure_drift`，旧边却指向另一测试文件的同名函数
  `real`，属应消除的同名巧合假边。抽查新增边（类方法 `__init__`/
  `parse_response`/`build_prompt`、模块函数 `_doctor_run_probe_matrix`/
  `get_first_valid_model_name`/`_h2_structure_drift`/`node`、同文件别名
  `_suite_has_effective_pass`）均为真实 `alias = target` 引用。

## 验证

- 新增 6 个测试（`test/callgraph.test.js`）：`ref` 只标记纯引用（调用
  结果/字面量/self 根排除）；类方法引用替换同名自由函数；模块函数与
  裸标识符归因；调用结果不归因；多分支目标不同判歧义；跨文件同名但
  作用域不可见时不猜。
- 门禁：`node --test --test-concurrency=1 test/*.test.js` 1675/1675
  通过（并行默认模式下 verify:bench 子进程用例受运行机 I/O 争用影响：
  冷/热 275/201 ms 超预算，HEAD 基线同样 248/207 ms，串行后全部通过）；
  覆盖率 98.19/92.73/96.86（阈值 95/85/85）；lint、typecheck、
  verify:host、verify:wiki、verify:arch（重建索引后 max complexity 14）、
  scan:secrets、git diff --check 全通过。独立 `npm run verify:bench`
  在本机仍报冷/热超预算（沙箱 I/O 噪声，非本批引入）。
- 发布：`chore(release): v0.404.0`，本地 tag `v0.404.0`（未推送）。
  基准报告 `docs/benchmarks-callgraph.md` 已按 v0.404.0 / 解析器 v78
  重新生成。

## 已知债务（后续轮次候选）

1. **三段及以上链**（`pkg.mod.fn`、`Class.Inner.method`）：无逐段证据，
   当前不归因；需要模块路径绑定或嵌套类表。
2. **调用结果的返回值来源**（`x = Class.method()` 后 `x(...)`）：需要
   返回类型/工厂函数推断，与 AITester `get(1426)/add(684)` 歧义同源。
3. **实例属性别名**（`self.handler = mod.fn` 后 `self.handler(...)`）：
   当前 `self.` 根一律排除，未纳入 `ref`。
4. **多段链的模块别名**（`import a.b as ab` 后 `ab.fn(...)`）：单段
   成员可归因，`ab.sub.fn` 仍留未解析。
5. **形参遮蔽**：`handler` 既是模块级别名又是内层函数形参时，
   `lookupOrigin` 的模块级兜底可能把调用归因到模块级别名；与
   bare 来源外部证明同口径，待作用域形参表进入来源查询后一并治理。
