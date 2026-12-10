# 解析器 v92：实例属性链的根类型推断（0.417.0）

## 目标

`original_build = analyzer.build_prompt`（`analyzer = LLMAnalyzerBase(...)`
构造实例，spy 包装模式：引用赋值与调用在不同作用域）无归因——两段链的
链根 `analyzer` 是实例而非类，classMethodCandidates 未命中、
moduleMemberCandidates 落空。

## 根因

1. v78 的两段链归因只认 `Class.method`（链根是仓库类）与
   `mod.fn`（链根经导入绑定解析到模块文件）——实例属性
   （`analyzer.build_prompt`）的链根是局部实例名，无类型证据。
2. v88 的类型推断只覆盖 receiver 调用（`analyzer.build_prompt(...)`），
   引用链（`original_build = analyzer.build_prompt` 后 bare 调用）
   不消费。

## 决策

- `referenceTargetCandidates` 两段链分支：链根非仓库类名时，
  `inferClassFromInstanceRoot` 跨作用域扫描根名的全部来源记录——
  producer 链命中的仓库类名（构造调用的类）即实例的类型；仅当全部
  可解析记录推断出同一类时采用（多类绑定保守放弃）。
- 归因到推断类的同名方法（classMethodCandidates）；无证据时回退
  模块成员口径（v78 行为不变）。

## 量化（diag:calls，v91 → v92，调用/未解析/歧义/外部）

- AITester：30,896/372/3,280/58,191 → **30,896**/372/3,280/58,191。
- skillspector：5,286/113/160/8,267 → **5,286**/113/160/8,267。
- 两语料的 spy 模式根名均多类绑定（LLMAnalyzerBase/_RawTextAnalyzer/
  LLMMetaAnalyzer）——严格规则保守放弃，增量 0；能力由单类实例文件的
  单元测试覆盖（真实仓库中单类绑定文件常见）。

## 验证

- 新增 2 个测试（`test/callgraph.test.js`）：实例属性链归因到推断
  类方法（单类绑定）；根名多类绑定保守不猜（回归保险）。
- 门禁：全量串行测试通过（1742/1742，含 2 个新测试）；覆盖率
  99.91/93.05/98.36（阈值 95/85/85）；lint、typecheck、scan:secrets、
  verify:wiki、verify:arch（重建索引后 max complexity 14）、verify:host、
  git diff --check 全通过。
- 发布：`chore(release): v0.417.0`，本地 tag `v0.417.0`（未推送）；
  基准报告 `docs/benchmarks-callgraph.md` 已按 v0.417.0 / 解析器 v92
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
5. spy 模式的多类绑定根名：跨作用域扫描无法唯一确定实例类型——
   需要沿闭包来源的父作用域链精确定位根绑定（与 v90 别名解析同族的
   深化方向）。
