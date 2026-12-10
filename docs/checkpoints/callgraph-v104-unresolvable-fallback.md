# 解析器 v104：精确记录不可解析的回退（0.429.0）

## 目标

调用点自身作用域内的 gen 记录 producer 是未登记的工厂
（`_real_gen_with_mocked_llm`——函数体无 `return Class(...)`）时，
inferredReceiverType 保守放弃而非咨询其他作用域的记录——per-test
setUp 里的 `gen.generate(...)` 保持歧义（兄弟方法绑定了
`gen = GeneratorAgent(...)`）。

## 根因

`inferredReceiverType` 的精确/闭包记录（originRecordForDynamicName）
命中后 inferOne 返回 null（producer 不可解析）→ 直接 `return ''`
保守放弃。但其他作用域的记录（producer 是裸类名 GeneratorAgent）可
解析——全作用域扫描（fullScopeInference，有 owner 时跳过不可解析记录）
本可收窄。

## 决策

- 精确/闭包记录只是首次尝试：不可解析时不保守放弃，落穿到全作用域
  扫描（v92 口径）。
- inferClassFromInstanceRoot 已是此口径（闭包链未命中直接回退全作用域），
  receiver 路径对齐。

## 量化（diag:calls，v103 → v104，调用/未解析/歧义/外部）

- AITester：31,059/356/3,133/58,191 → **31,086**/**356**/**3,106**/
  58,191 —— **+27 真边、−27 歧义**（per-test-setup 的 receiver 调用：
  test_generator_pure_logic.py 的 gen.generate(...)——10 条边现已解析，
  440/454/466/479/498/503 等）。
- skillspector：5,319/112/128/8,267 → **5,320**/**112**/**127**/8,267
  —— **+1 真边、−1 歧义**。

## 验证

- 新增 1 个测试（`test/callgraph.test.js`）：精确记录不可解析时回退到
  其他作用域的可解析记录。
- 门禁：全量串行测试通过（1759/1759，含 1 个新测试；覆盖率首轮失败为
  套件内计时抖动，复跑干净）；覆盖率 99.90/93.04/98.38（阈值 95/85/85）；
  lint、typecheck、scan:secrets、verify:wiki、verify:arch（重建索引后
  max complexity 14）、verify:host、git diff --check 全通过。
- 发布：`chore(release): v0.429.0`，本地 tag `v0.429.0`（未推送）；
  基准报告 `docs/benchmarks-callgraph.md` 已按 v0.429.0 / 解析器 v104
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
