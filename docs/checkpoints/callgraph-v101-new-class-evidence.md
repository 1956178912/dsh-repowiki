# 解析器 v101：`new Class(...)` 的类型证据（0.426.0）

## 目标

`inferOne` 拒绝带 ctor 标记的生产者链（`x = new Class(...)`）——但剥
`new ` 后即类名，正是所需的类型证据（`collector = new
InferenceUsageCollector(...)` → `collector.snapshot(...)`）。

## 根因

v88 的 `inferredReceiverType` 与 v92 的 `inferClassFromInstanceRoot` 都
拒绝 `parsed.ctor`（调用结果不得误当引用——对引用链路径正确）。但
receiver/链根的类型推断恰恰需要这个证据：`x = new Class(...)` 的类型即
Class。拒绝是过度守卫（两路径共用 inferOne，引用链路径的保守口径污染了
receiver 路径）。

## 决策

- 两处 inferOne 移除 `parsed.ctor` 拒绝：`parseProducerChain` 剥 `new `
  后 chain 即类名，`classPaths.has(parsed.chain)` 已过滤——ctor 标记
  本身无害。
- 引用链路径的保守口径不受影响（ref 标记只标纯引用，调用结果不带
  ref——两路径的证据门槛本就不同）。

## 量化（diag:calls，v100 → v101，调用/未解析/歧义/外部）

- AITester：30,964/358/3,226/58,191 → **30,964**/358/3,226/58,191。
- skillspector：5,316/112/131/8,267 → **5,316**/112/131/8,267。
- 两语料的 `new Class(...)` 绑定均经中间变量中转
  （`new_inference_usage_collector` 等），零增量；能力由单元测试覆盖。

## 验证

- 新增 1 个测试（`test/callgraph.test.js`）：`new ClassName(...)` 生产者
  收窄 receiver 到该类的同名方法。
- 门禁：全量串行测试通过（1756/1756，含 1 个新测试）；覆盖率
  99.89/93.02/98.38（阈值 95/85/85）；lint、typecheck、scan:secrets、
  verify:wiki、verify:arch（重建索引后 max complexity 14）、verify:host、
  git diff --check 全通过。
- 发布：`chore(release): v0.426.0`，本地 tag `v0.426.0`（未推送）；
  基准报告 `docs/benchmarks-callgraph.md` 已按 v0.426.0 / 解析器 v101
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
   （v98 的深化方向——沿调用点作用域链精确筛）。
