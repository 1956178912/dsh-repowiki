# 解析器 v98：receiver 路径的闭包链与全作用域回退（0.423.0）

## 目标

`agent._call_llm(...)`（agent 是形参、绑定在外层函数 run_task、调用点在
_generate_tests）无类型证据——receiver 路径的 inferredReceiverType 只用了
receiverOriginFor 的三层作用域查找（精确/父/模块），而引用链路径（v92/v97）
已有作用域优先 → 闭包链 → 全作用域回退。

## 根因

receiver 调用（`x.method(...)`）与引用链（`ref = x.method` + bare 调用）
是两条独立的推断路径：v88 的类型推断只接 receiverOriginFor（三层），
v92/v97 的三级回退只接 inferClassFromInstanceRoot（引用链专用）——
receiver 路径从未接入闭包链与全作用域回退。

## 决策

- `originRecordForDynamicName`：动态名（receiver/链根）的来源记录查找——
  精确作用域 → 闭包父链上溯（v97 口径，防环），receiver 与引用链共用。
- `inferredReceiverType` 接入：originRecordForDynamicName（精确+闭包链）
  → fullScopeInference（全作用域，v92 口径）。
- receiverOriginFor 保留（外部证明路径 receiverOriginFor 仍用——
  receiver 赋值来源的外部判定）。

## 量化（diag:calls，v97 → v98，调用/未解析/歧义/外部）

- AITester：30,917/358/3,274/58,191 → **30,952**/**358**/**3,238**/
  58,191 —— **+35 真边、−36 歧义**（经外层作用域绑定的形参 receiver 调用：
  `agent._call_llm(...)`、`generator.generate(...)` 等）。
- skillspector：5,289/112/159/8,267 → **5,316**/**112**/**131**/8,267
  —— **+27 真边、−28 歧义**。
- 九个解析器迭代以来单次最大召回增益；抽查均为真实形参绑定形态。

## 验证

- 新增 1 个测试（`test/callgraph.test.js`）：receiver 路径的闭包链归因
  （形参 receiver 绑定在外层函数）。
- 门禁：全量串行测试通过（1753/1753，含 1 个新测试）；覆盖率
  99.88/93.01/98.38（阈值 95/85/85）；lint、typecheck、scan:secrets、
  verify:wiki、verify:arch（重建索引后 max complexity 14）、verify:host、
  git diff --check 全通过。
- 发布：`chore(release): v0.423.0`，本地 tag `v0.423.0`（未推送）；
  基准报告 `docs/benchmarks-callgraph.md` 已按 v0.423.0 / 解析器 v98
  重新生成。

## 已知债务（后续轮次候选）

1. `get`(1,000)/`add`(500) 歧义仍是 AITester 最大宗（v79 债务 #1
   延续）：局部容器 receiver（`row.get`/`task.add`）无构造/标注
   证据，需要数据流/返回类型推断——词法分析诚实不可覆盖。
2. 多来源具名再导出的沿链收窄组合歧义（v83 债务 #2 延续）。
3. 实例属性别名的遮蔽（self.handler 同时是类属性与方法内局部绑定）
   按类记录优先——与 bare 口径的局部优先不对称（v78 债务 #5 延续）。
4. 四段及以上链（`pkg.mod.Class.method`）与嵌套类
   （`Class.Inner.method`）：无逐段证据，保持未解析（v87 债务 #4 延续）。
5. 动态导入的非常量参数（`import_module(module_var)`）：运行期才知
   模块，保持未解析（诚实）。
6. 闭包链上溯的绑定作用域有多类记录（沿链见到多个类）：诚实未解析
   （需沿调用点作用域链精确筛——v98 的深化方向）。
