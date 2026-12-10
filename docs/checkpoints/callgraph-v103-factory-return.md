# 解析器 v103：工厂返回类型的 receiver/根推断（0.428.0）

## 目标

`gen = _mk_generator()`（producer 是裸工厂函数名）后的 `gen.generate(...)`
无类型证据——producer 链命中的是函数而非类，两条推断路径都回退全作用域
扫描（多类文件上中止）。

## 根因

1. `inferredReceiverType` / `inferClassFromInstanceRoot` 的 inferOne 只认
   producer 链命中的仓库类名（`classPaths.has(parsed.chain)`）——工厂
   函数（`agent = _get_agent()`）的 producer 是裸函数名，不命中。
2. 工厂函数体的 `return ClassName(...)` 在源码里，但索引条目无函数体文本，
   推断层无从查询。

## 决策

- `extractFactoryReturns`（indexer）：扫描函数/方法体的
  `return ClassName(...)` / `return new ClassName(...)`，单类工厂记入
  factoryReturns（同函数返回多类——条件分支——不记录，保守）。
- `buildCallEdges` 建 factoryTypes 表（文件 → 工厂名 → 返回类）。
- `factoryTypeFor`（共享 helper）：producer 是裸名时查工厂表——两处
  inferOne 接入（receiver 与引用根同口径）。

## 量化（diag:calls，v102 → v103，调用/未解析/歧义/外部）

- AITester：30,966/356/3,226/58,191 → **31,059**/**356**/**3,133**/
  58,191 —— **+93 真边、−93 歧义**（工厂中介的 receiver 调用：
  `gen.generate(...)`、`agent._call_llm(...)` 经 _mk_generator /
  _get_agent 等，抽查验证）。
- skillspector：5,316/112/131/8,267 → **5,319**/**112**/**128**/8,267
  —— **+3 真边、−3 歧义**。
- 工厂返回表 228 个条目（语料中工厂形态常见）；14 处工厂归因站点验证
  已解析（_generator_pure_logic.py 的 generate 边等）。

## 验证

- 新增 1 个测试（`test/callgraph.test.js`）：工厂的返回类收窄 receiver
  调用到该类的同名方法。
- 门禁：全量串行测试通过（1758/1758，含 1 个新测试）；覆盖率
  99.89/93.03/98.38（阈值 95/85/85）；lint、typecheck、scan:secrets、
  verify:wiki、verify:arch（重建索引后 max complexity 14）、verify:host、
  git diff --check 全通过。
- 发布：`chore(release): v0.428.0`，本地 tag `v0.428.0`（未推送）；
  基准报告 `docs/benchmarks-callgraph.md` 已按 v0.428.0 / 解析器 v103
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
