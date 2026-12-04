# 解析器 v77：多行圆括号 from-import 具名捕获与模块链守卫（0.403.0）

## 目标

v76 全量计数后，歧义 4458（AITester）以 `get`(1425)/`add`(684) 为主
（保守口径，需返回类型推断）。转查精度/召回结构，发现歧义 `fail`(209)
中 204 条集中在三个 e2e_probes 文件——全部 `from scripts.tools.e2e_probe
import (...)` 多行圆括号导入。

## 决策

- `joinParenImportNames`（deps.js）：圆括号形态拼接到闭括号行、剥括号；
  单行 `from x import (a)`、括号内尾随注释、别名均生效；外层循环跳过
  已消费续行。
- 模块链守卫（import-provenance）：bare Python specifier 整条点链命中
  仓库 .py 路径后缀（sys.path 式单段导入）时**不判外部**——具名捕获
  修复会把这些名字写进 externalInfo.names，误判会让真边变外部
  （emse_dsl_extend_recheck 的 3 条边由此恢复）。末段同名巧合
  （langgraph.graph 对 graph.py）不算——skillspector 的 13 个
  langgraph 站点先因此回退为未解析、按整链规则修正后保持外部。
- `str.format` 入 PYTHON_BUILTIN_METHODS（模板常量的占位填充）。

## 量化（diag:calls）

- AITester：29554/493/4458/58234 → **30243**/453/**3854**/58189
  （+689 真边、−604 歧义、−40 未解析）。
- skillspector：4845/145/567/8269 → 4929/142/**483**/8272
  （+84 真边、−84 歧义）。
- 归一化逐边 A/B diff：两语料**零边丢失**；新增边恰为导入目标家族
  （e2e_probe fail×204/ok×70/error×19、workflow _should_debug×49、
  分析器 node×83、build_report×21 等）。
- 自仓库：归因口径不变（format 等外部 +若干），复杂数 max 14 保持
  （圆括号处理抽为独立助手）。
- 全部门禁：test 1669/1669、coverage 99.44/92.33/97.95、
  verify:arch/lint/typecheck/secrets/wiki/bench 通过。

## 验证

- 5 个新测试：deps 多行圆括号提取（名/别名/单行/尾随注释/不重登记），
  callgraph 端到端绑定归因、sys.path 模块链守卫、未命中外部包保持外部、
  format 常量 external。

## 已知债务（后续轮次候选）

1. **引用来源裸调用的方法归因（orig_init 家族）**：`orig_init =
   LLMAnalyzerBase.__init__` 后 `orig_init(...)`——v74 已记成员引用产地，
   缺"产地为 Class.method 纯引用时归因到该方法符号"。skillspector
   22+5 站点、AITester 8 站点、自仓库 4 站点（多为参数根，覆盖有限）。
   实现需区分纯引用与调用结果（origin 记可选 ref 标记）。
2. **AITester get(1425)/add(684) 歧义**：for 循环变量的仓库函数来源
   阻塞快捷判定（保守诚实），返回类型推断可一并治理（含 v74 回潮的
   1 条 symbols.js 假边）。
3. **client.js t(99)/tt(69)/onClick(55)**：本地闭包与 props 调用，
   需数据流/属性流分析或框架习语分流。
4. unittest TestCase 家族（self.fail/assert_*，skillspector ~12 站点）：
   需"所在类基类是 stdlib 家族"的证据。
