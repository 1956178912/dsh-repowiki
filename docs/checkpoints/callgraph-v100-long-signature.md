# 解析器 v100：长多行签名的方法区间修复（0.425.0）

## 目标

`pythonHeaderEnd` 的括号配平扫描上限 40 行——参数行内注释密集的签名
（真实 generator.py 的 generate 跨 80+ 行）在上限内未闭合，header 扫描
返回 def 行自身，pythonBlockEnd 把签名闭括号行（缩进=def 缩进）当块
结束，截断方法体（实测：generate 251-329 应为 251-450）。

## 根因

1. `pythonHeaderEnd` 的 `j < startIdx + 40` 上限：签名跨 40+ 行时循环
   提前退出返回 startIdx（未闭合）。
2. `pythonBlockEnd` 从 headerEnd+1 起找缩进 ≤ def 缩进的行——签名闭括号
   行（`    ) -> str:`，缩进=def 缩进）命中，方法体被截断。
3. 截断尾部内的调用点全部 `owner: null`——self receiver 收窄与闭包链
   推断静默漏过（generator.py 的 11 条继承方法边仅 4 条解析）。

## 决策

- `pythonHeaderEnd` 扫描上限 40 → 200 行（参数行内注释密集的签名可跨数十行）。
- 单行签名行为不变（depth 配平在起始行即闭合）；class 签名同口径受益。

## 量化（diag:calls，v99 → v100，调用/未解析/歧义/外部）

- AITester：30,960/358/3,230/58,191 → **30,964**/**358**/**3,226**/58,191
  —— **+4 真边、−4 歧义**（generator.py 的 11 条继承方法边现已解析，此前
  4 条：`agent._call_llm_with_cache()`、`agent._extract_python_code()` 等）。
- skillspector：5,316/112/131/8,267 → **5,316**/112/131/8,267（不变）。

## 验证

- 新增 1 个测试（`test/symbols.test.js`）：45 行注释签名的方法区间跨
  签名闭括号（此前 endLine 止于闭括号行）。
- 门禁：全量串行测试通过（1755/1755，含 1 个新测试）；覆盖率
  99.90/93.02/98.38（阈值 95/85/85）；lint、typecheck、scan:secrets、
  verify:wiki、verify:arch（重建索引后 max complexity 14）、verify:host、
  git diff --check 全通过。
- 发布：`chore(release): v0.425.0`，本地 tag `v0.425.0`（未推送）；
  基准报告 `docs/benchmarks-callgraph.md` 已按 v0.425.0 / 解析器 v100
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
