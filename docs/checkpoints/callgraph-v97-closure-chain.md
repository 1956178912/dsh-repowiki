# 解析器 v97：spy 模式的闭包链根推断（0.422.0）

## 目标

`original_build = analyzer.build_prompt`（引用赋值在外层测试方法
test_kwargs_passed_to_build_prompt、调用点在嵌套 spy 函数 _spy_build）
保持未解析——v96 的作用域优先扫描只查调用点自身作用域，绑定在闭包链
上一层。

## 根因

v96 的 `inferClassFromInstanceRoot` 优先查调用点作用域（owner 精确
匹配）——spy 模式（引用赋值在更外层函数，如 _spy_build →
test_kwargs_passed_to_build_prompt）的绑定作用域是调用点的父作用域，
调用点自身无记录。v96 已回退全作用域扫描，但多类绑定的文件（如
mutation_testing.py 的 transformer）全作用域扫描保守放弃。

## 决策

- `closureChainInference`：沿调用点作用域的词法父链上溯
  （enclosingParent，v91 口径防环）直到找到绑定根名的作用域——命中且
  解析出类即收窄；链未命中回退全作用域扫描（v92 口径）。
- `inferClassFromInstanceRoot` 接入（owner 优先 → 闭包链 → 全作用域
  的三级回退）；`fullScopeInference` 抽取为独立 helper（复杂度 23→14）。
- 作用域链落盘：indexer 的 extractFileParts 输出 scopes（SCOPE_KINDS
  过滤），buildCallEdges 建 scopeChains 表。

## 量化（diag:calls，v96 → v97，调用/未解析/歧义/外部）

- AITester：30,916/358/3,274/58,191 → **30,917**/**358**/**3,274**/
  58,191 —— **+1 真边**（spy 模式引用站点）。
- skillspector：5,288/112/159/8,267 → **5,289**/**112**/**159**/8,267
  —— **+1 真边**（original_build → llm_analyzer_base.py 的 build_prompt，
  抽查验证）。
- 两语料的 spy 站点现已解析。

## 验证

- 新增 1 个测试（`test/callgraph.test.js`）：闭包链上溯归因 spy 模式
  引用到外层作用域的绑定。
- 门禁：全量串行测试通过（1752/1752，含 1 个新测试）；覆盖率
  99.89/93.05/98.37（阈值 95/85/85）；lint、typecheck、scan:secrets、
  verify:wiki、verify:arch（重建索引后 max complexity 14）、verify:host、
  git diff --check 全通过。
- 发布：`chore(release): v0.422.0`，本地 tag `v0.422.0`（未推送）；
  基准报告 `docs/benchmarks-callgraph.md` 已按 v0.422.0 / 解析器 v97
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
   （需沿调用点作用域链精确筛——与 v96 的作用域优先同族的深化方向）。
