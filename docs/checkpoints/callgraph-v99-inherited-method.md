# 解析器 v99：receiver 收窄的继承链上溯（0.424.0）

## 目标

`agent._extract_python_code(...)`（agent: GeneratorAgent——继承
BaseAgent，方法声明在基类）收窄此前只匹配
`candidate.parent === receiverType`，未命中即返回全候选池，调用落入
歧义。

## 根因

`narrowByParent` 的 receiver 分支（类名限定/推断类型）只直接匹配候选
的 parent——基类方法（声明在 BaseAgent）对子类实例（agent:
GeneratorAgent）不匹配。self/this 分支已有沿继承链上溯（最近优先），
receiver 分支没有。

## 决策

- `inheritanceAncestors`：receiverType 及其全部基类（深度上限防环）。
- `narrowByReceiverClass`（抽取的 receiver 分支 helper）：直接匹配
  （类名限定/推断类型）→ 继承链上溯（基类方法对子类实例有效）。
- 收窄语义与 self 分支一致：基类方法在链上最近的具体类优先。

## 量化（diag:calls，v98 → v99，调用/未解析/歧义/外部）

- AITester：30,952/358/3,238/58,191 → **30,960**/**358**/**3,230**/
  58,191 —— **+8 真边、−8 歧义**（继承方法 receiver：
  `agent._extract_python_code()`、`agent._call_llm()` 等，抽查验证）。
- skillspector：5,316/112/131/8,267 → **5,316**/112/131/8,267（不变）。

## 验证

- 新增 1 个测试（`test/callgraph.test.js`）：receiver 收窄沿继承链归因
  到基类方法（子类类型 receiver）。
- 门禁：全量串行测试通过（1754/1754，含 1 个新测试）；覆盖率
  99.89/93.04/98.38（阈值 95/85/85）；lint、typecheck、scan:secrets、
  verify:wiki、verify:arch（重建索引后 max complexity 14）、verify:host、
  git diff --check 全通过。
- 发布：`chore(release): v0.424.0`，本地 tag `v0.424.0`（未推送）；
  基准报告 `docs/benchmarks-callgraph.md` 已按 v0.424.0 / 解析器 v99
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
