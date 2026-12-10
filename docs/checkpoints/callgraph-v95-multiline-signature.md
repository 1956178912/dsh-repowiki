# 解析器 v95：多行签名的形参注解提取（0.420.0）

## 目标

`def check(\n    state: AITesterState,\n)` 的参数列表在起始行被截断
（空 `()` 捕获组）——闭括号前后续行的注解与形参名静默丢失。

## 根因

`collectScopeParamTypes`/`collectScopeParameters` 的正则捕获组
`\(([^)]*)\)` 在起始行参数列表未闭合时只取到行尾（空参数列表），
多行签名的后续行形参全部遗漏。v94 的形参类型收窄与遮蔽守卫均依赖
这两张表，多行签名的函数完全无覆盖。

## 决策

- `joinMultilineSignature`：起始行参数列表未闭合（该行无闭括号）时
  拼接后续行到闭括号行，剥括号返回完整参数列表——与
  `joinParenImportNames` 同构。
- `collectScopeParamTypes` 与 `collectScopeParameters` 同口径接入
  （一致性——遮蔽守卫表此前同样遗漏多行签名的形参）。
- 单行签名（含空参数 `def f():`）行为不变（起始行有闭括号即不拼接）。

## 量化（diag:calls，v94 → v95，调用/未解析/歧义/外部）

- AITester：30,913/359/3,276/58,191 → **30,915**/**359**/**3,274**/
  58,191 —— **+2 真边、−2 歧义**（多行签名的注解形参）。
- skillspector：5,287/113/159/8,267 → **5,287**/113/159/8,267（不变）。

## 验证

- 新增 3 个测试（`test/callgraph.test.js`）：多行签名的形参类型
  注解提取；经注解多行形参的收窄；遮蔽守卫表覆盖多行形参名。
- 门禁：全量串行测试通过（1752/1752，含 3 个新测试）；覆盖率
  99.90/93.06/98.37（阈值 95/85/85）；lint、typecheck、scan:secrets、
  verify:wiki、verify:arch（重建索引后 max complexity 14）、verify:host、
  git diff --check 全通过。
- 发布：`chore(release): v0.420.0`，本地 tag `v0.420.0`（未推送）；
  基准报告 `docs/benchmarks-callgraph.md` 已按 v0.420.0 / 解析器 v95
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
6. 签名行之后、闭括号之前的 docstring 行若含 `)` 会提前终止拼接
   （罕见形态——闭括号判定按行扫描，与 joinParenImportNames 同口径）。
