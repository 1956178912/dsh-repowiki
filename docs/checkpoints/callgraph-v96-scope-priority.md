# 解析器 v96：调用点作用域优先的根类型推断（0.421.0）

## 目标

`original = transformer.transform`（transformer 在不同测试方法里绑到不同
类——test_a → RemoveNotTransformer、test_b → RaiseTransformer）保持
未解析——v92 的跨作用域扫描要求全部记录推断出同一类，任一兄弟绑定到
其他类即中止整个归因。

## 根因

v92 的 `inferClassFromInstanceRoot` 把所有同名根记录视为同一证据源：
`experiments/mutation_testing.py` 的 transformer 在各测试方法绑到不同
变换器类——调用点在 test_a，但全文件扫描见到 RaiseTransformer 等其他
类记录，保守放弃。调用点所在作用域的绑定才是相关证据。

## 决策

- `inferClassFromInstanceRoot` 增加 owner 参数（调用点/引用作用域）：
  优先扫描该作用域的记录（owner 精确匹配）——命中且解析出类立即收窄；
  该作用域无记录时回退全作用域扫描（v92 口径——引用赋值在外层函数
  的 spy 模式；无关作用域的记录不参与放弃判定）。
- 参数贯通：attributeViaReferenceOrigin → referenceTargetCandidates →
  twoSegmentCandidates（self 分支传 parent——属性记录的 owner 是所属
  类）；bare 分支传 owner。
- `inferOne` 防护 undefined 记录（Map.get 未命中）。

## 量化（diag:calls，v95 → v96，调用/未解析/歧义/外部）

- AITester：30,915/359/3,274/58,191 → **30,916**/**359**/**3,274**/
  58,191 —— **+1 真边**（多类根绑定的调用点作用域收窄）。
- skillspector：5,287/113/159/8,267 → **5,287**/113/159/8,267（不变）。

## 验证

- 新增 1 个测试（`test/callgraph.test.js`）：同根名跨作用域多类时按
  调用点作用域收窄；兄弟作用域闭包诚实未解析。
- 门禁：全量串行测试通过（1751/1751，含 1 个新测试）；覆盖率
  99.89/92.97/98.37（阈值 95/85/85）；lint、typecheck、scan:secrets、
  verify:wiki、verify:arch（重建索引后 max complexity 14）、verify:host、
  git diff --check 全通过。
- 发布：`chore(release): v0.421.0`，本地 tag `v0.421.0`（未推送）；
  基准报告 `docs/benchmarks-callgraph.md` 已按 v0.421.0 / 解析器 v96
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
6. 闭包链跨作用域的多类根（`_spy` 沿闭包到兄弟作用域的绑定）：
   全作用域回退仍见多类——诚实歧义；需沿闭包父链精确定位根绑定
   （v92/v96 的深化方向）。
