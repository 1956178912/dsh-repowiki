# 解析器 v94：形参类型注解的 receiver 收窄（0.419.0）

## 目标

`def check(state: AITesterState)` 后的 `state.get_metrics(...)` 无类型
证据——`extractReceiverTypes` 只认以 `=`/`;` 结尾的赋值/注解形态，裸函数
形参不带 receiverType，注解形参上的 receiver 调用落入全仓库同名函数的
歧义池。

## 根因

1. `extractReceiverTypes` 的注解正则要求 `=`/`;` 结尾（`svc: Service = …`
   形态）——函数签名的形参注解（`def f(agent: ExecutorAgent)`）没有
   `=`/`;`，不匹配。
2. 即使提取到类型，receiver 收窄（narrowByParent 的 receiverType 路径）
   需要站点级 receiverType——形参注解与调用点跨行，无既有通道。

## 决策

- `collectScopeParamTypes`：从函数/方法签名的形参列表提取
  `param: TypeName`，按作用域名分组（同名作用域合并——与
  collectScopeParameters 同口径的已知局限；paramTypes 按作用域名键，
  兄弟函数同名形参不同类型时各自隔离）。
- `extractCalls` 返回 paramTypes；`indexFileEntry` 落盘（此前遗漏——
  初版未加字段，索引条目丢弃）；`buildCallEdges` 建文件 → 作用域 →
  形参类型表。
- `siteForNarrowing`：形参注解类型命中仓库类表时给站点附 receiverType，
  narrowByParent 收窄到该类的同名方法。

## 量化（diag:calls，v93 → v94，调用/未解析/歧义/外部）

- AITester：30,912/359/3,277/58,191 → **30,913**/**359**/**3,276**/
  58,191 —— **+1 真边、−1 歧义**。
- skillspector：5,286/113/160/8,267 → **5,287**/**113**/**159**/8,267
  —— **+1 真边、−1 歧义**。
- 合计 +2 真边、−2 歧义；86 个形参注解函数验证已解析（多数站点此前
  已由其他路径归因，v94 收窄剩余歧义）。

## 验证

- 新增 3 个测试（`test/callgraph.test.js`）：形参注解收窄到类方法；
  兄弟作用域同名形参按各自类型收窄；非仓库形参类型不收窄（回归保险）。
- 门禁：全量串行测试通过（1749/1749，含 3 个新测试）；覆盖率
  99.90/93.06/98.37（阈值 95/85/85）；lint、typecheck、scan:secrets、
  verify:wiki、verify:arch（重建索引后 max complexity 14）、verify:host、
  git diff --check 全通过。
- 发布：`chore(release): v0.419.0`，本地 tag `v0.419.0`（未推送）；
  基准报告 `docs/benchmarks-callgraph.md` 已按 v0.419.0 / 解析器 v94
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
6. 形参注解的多行签名（参数列表跨行）：取起始行到行尾，闭括号后
   的形参遗漏（与 collectScopeParameters 同口径的已知局限）。
