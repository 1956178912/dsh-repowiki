# 解析器 v88：构造结果 receiver 的类型推断（0.414.0）

## 目标

`analyzer = GapFillAnalyzer(...)`（测试 setUp 里的构造赋值）后的
`analyzer.parse_response(...)` 无类型证据——来源记录的 producer 是
构造调用 `GapFillAnalyzer`，而 narrowByParent 只消费**标注**的
receiverType（v57 的 receiverTypes 提取），构造对象上的 receiver
调用落入全仓库同名方法的歧义池（AITester 的 oracle_quality_replay
单一文件即 460 处 add/get 歧义中的一大部分）。

## 根因

1. `extractReceiverTypes`（标注提取）只认 `x: ClassName = …` 形态，
   `x = ClassName(...)` 的构造结果没有类型标注，receiverType 缺失。
2. 来源记录的 producer 链（`GapFillAnalyzer`）恰恰携带着类型证据
   （构造调用的类名），但归因层未消费。

## 决策

- 新增 `inferredReceiverType`：receiver 的来源记录 producer 链命中的
  仓库类名（classPaths 校验）即推断的 receiverType；`siteForNarrowing`
  在 narrowCandidatePool 前准备带推断类型的调用点副本（浅拷贝，避免
  污染站点）。
- 收窄语义与 v57 标注类型一致：receiverType 收窄到该类的同名方法，
  继承链上最近的具体类胜出（Sub 重写 Base 的方法时归因 Sub 的）。
- 保守边界：producer 非仓库类名（`re.compile`、调用结果、外部模块）
  不推断；推断后仍多候选（同名方法多定义）保持歧义。

## 量化（diag:calls，v87 → v88，调用/未解析/歧义/外部）

- AITester：30,645/392/3,511/58,191 → **30,867**/**392**/**3,289**/
  58,191 —— **+222 真边、−222 歧义**（构造 receiver：
  `manager.get_status()`、`analyzer.parse_response()` 等）。
- skillspector：5,217/113/229/8,267 → **5,286**/**113**/**160**/8,267
  —— **+69 真边、−69 歧义**。
- 迭代 campaign 以来单次最大召回增益；抽查新增边均为真实构造
  receiver 形态。

## 验证

- 新增 4 个测试（`test/callgraph.test.js`）：构造 receiver 推断归因
  到类方法；producer 非仓库类名不推断；收窄到继承链最近的具体类；
  端到端 buildIndex。
- 附带架构债务偿还：resolveCallSite 因推断逻辑复杂度 15——推断+
  站点准备抽为 siteForNarrowing helper，复杂度回到 14。
- 门禁：全量串行测试通过（1737/1737，含 4 个新测试）；覆盖率
  99.90/93.08/98.36（阈值 95/85/85）；lint、typecheck、scan:secrets、
  verify:wiki、verify:arch（max complexity 14）、verify:host、
  git diff --check 全通过。
- 发布：`chore(release): v0.414.0`，本地 tag `v0.414.0`（未推送）；
  基准报告 `docs/benchmarks-callgraph.md` 已按 v0.414.0 / 解析器 v88
  重新生成。

## 已知债务（后续轮次候选）

1. `get`(1,000)/`add`(500) 歧义仍是 AITester 最大宗（v79 债务 #1
   延续）：局部容器 receiver（`row.get`/`task.add`）无构造/标注
   证据，需要数据流/返回类型推断——词法分析诚实不可覆盖。
2. 多来源具名再导出的沿链收窄组合歧义（v83 债务 #2 延续）。
3. 实例属性别名的遮蔽（self.handler 同时是类属性与方法内局部绑定）
   按类记录优先——与 bare 口径的局部优先不对称（v78 债务 #5 延续）。
4. 四段及以上链（`pkg.mod.Class.method`）与嵌套类
   （`Class.Inner.method`）：无逐段证据，保持未解析（v87 债务 #4
   延续）。
