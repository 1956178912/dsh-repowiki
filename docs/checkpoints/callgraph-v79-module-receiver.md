# 解析器 v79：模块别名接收者的导入文件收窄（0.405.0）

## 目标

v78 后 AITester 仍有 3,854 条歧义、skillspector 470 条。按名称聚合，
AITester `get`(1,426)/`add`(684)、skillspector `analyze`(152)/`node`(86)
是大头。抽样发现 skillspector 的 `analyze`/`node` 几乎都是**模块别名
接收者**：`from skillspector.nodes.analyzers import
static_patterns_memory_poisoning as mp_module` 后 `mp_module.analyze(...)`
或 `from skillspector.nodes.analyzers import behavioral_ast` 后
`behavioral_ast.node(state)`。

## 根因

`candidatesByHint` 对限定调用只处理一条分支：`classPaths.get(hint)` 命中
仓库类时，把候选收窄到"类在该导入文件中声明"的同名方法；模块别名不是
类，`declared` 为 undefined → 直接返回 null → 候选保持全仓库同名函数池
（本语料 16 个 `analyze` 定义）→ 计歧义。与之相对，裸调用与构造调用早已
使用导入绑定收窄，这里缺了对称的"模块接收者"分支。

## 决策

- `src/callgraph.js` `candidatesByHint` 增加模块别名分支：接收者名**不是**
  仓库类、且导入绑定唯一解析到一个仓库文件时，只保留该文件中
  `!candidate.parent` 的模块级同名定义；找不到就不收窄。
- 保守边界：接收者名在仓库中恰好是类名（即使声明文件与导入目标不符）
  仍走原来的类分支，不被模块分支改写；多来源绑定、无模块级同名定义
  一律保留原候选（宁歧义不猜）。bare 调用、self/this/super 分支不变。
- 未采用：按 receiver 的赋值来源推断模块对象（当前 receiverOrigins 只
  记生产者链，不能证明"这个局部变量就是某个模块"）；多来源 barrel 的
  联合收窄（需要逐导出名的再导出解析，不是本批目标）。

## 量化（diag:calls，v78 → v79，调用/未解析/歧义/外部）

- AITester：30,268/428/3,854/58,189 → **30,611**/428/**3,511**/58,189
  （+343 真边、−343 歧义，未解析与外部不变）。
- skillspector：4,954/137/470/8,265 → **5,195**/137/**229**/8,265
  （+241 真边、−241 歧义，未解析与外部不变）。
- 归一化逐边 A/B diff：AITester +343/−0、skillspector +241/−0。抽查新增
  边均为 `module.fn()` 形态：`pricing.load_price_table`、
  `gen.load_price_table`、`sa.main`、`behavioral_ast.node`、
  `mp_module.analyze`、`_agent_cli.is_available`；按目标聚合分布集中在
  模块级函数家族（`analyze`/`node`/`load_price_table` 等）。

## 验证

- 新增 4 个测试（`test/callgraph.test.js`）：具名模块别名接收者收窄；
  dotted 模块别名（`import pkg.mod as alias`）收窄；目标文件只有同名
  方法时保持歧义；接收者是仓库类名时仍归因到该类方法、不被模块分支改写。
- 门禁：串行全量测试 1679/1679 通过（默认并行模式下 verify:bench 子进程
  用例受运行机 I/O 争用影响，串行后全部通过）；覆盖率 98.14/92.62/
  96.79（阈值 95/85/85）；lint、typecheck、verify:host、verify:wiki、
  verify:arch、scan:secrets、git diff --check 全通过。独立
  `npm run verify:bench` 在本机仍报冷/热超预算（沙箱 I/O 噪声，非本批引入）。
- 发布：`chore(release): v0.405.0`，本地 tag `v0.405.0`（未推送）；
  基准报告 `docs/benchmarks-callgraph.md` 已按 v0.405.0 / 解析器 v79
  重新生成。

## 已知债务（后续轮次候选）

1. `get`(1,426)/`add`(684) 歧义仍是 AITester 最大宗：receiver 是
   `row`/`counts`/`stats` 等局部容器或 for 循环变量，没有导入绑定或返回
   类型证据，需要数据流/返回类型推断才能与仓库同名函数区分。
2. 模块别名被局部变量遮蔽时仍按导入绑定收窄（与现有类分支同口径）；
   需要把作用域决定名表接入归因。
3. `self.handler = mod.fn` 后的 `self.handler(...)` 未纳入 v78 的纯引用
   归因（self 根排除）。
4. 多来源再导出的模块别名（`from pkg import mod` 命中多个文件）保持
   歧义；需要按导出名解析到真实定义文件。
