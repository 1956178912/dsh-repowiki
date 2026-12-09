# 解析器 v80：self/this/cls 属性调用的纯引用归因（0.406.0）

## 目标

v78 已知债务 #3：`self.handler = mod.fn` 后的 `self.handler(...)` 直接调用
被引用函数，但引用归因只处理 bare 调用（`site.receiver` 为空），属性调用
回落按变量名匹配——未解析，或被同名仓库函数误认领。v79 检查点债务 #3
延续项。

## 根因

1. 属性绑定记录（`collectScopeBindings` 的 attr 分支）自 v74 起已登记
   `self.x = …` 的来源并带 `ref` 标记（v78），但 `applyReferenceOriginCandidates`
   入口 `if (site.receiver) return` 把 receiver 形态整体排除。
2. 提取管线侧两个断点：① `self.handler(...)` 的 receiver 是 `'self'`
   （末段语义），属性名是 `site.name`，查询键应为调用名；② 来源提取按
   receiver 名限定 wanted 范围，属性名 `'handler'` 不在 receiver 名集合
   中，绑定根本不进索引。

## 决策

- `applyReferenceOriginCandidates` 增加 self/this/cls receiver 分支：
  按 `site.name`（属性名）+ 调用点作用域查 `lookupOrigin`（方法内局部
  绑定 → 所属类属性记录 → 模块顶层），`ref` 标记成立时沿用 v78 的
  `referenceTargetCandidates` 三种目标与多绑定全解析口径，替换候选池。
- `extractCalls` 的 `receiversWithCallees` 范围加入 self/this/cls receiver
  的调用名（属性名），使属性绑定进入来源提取。
- `parseBindings` 的 Python 属性赋值正则从 `self\.` 放宽到 `(?:self|cls)\.`
  （与 `isPureReferenceRhs` 对 cls 根的排除对称），`cls.x = …` 与
  `self.x = …` 同口径登记。
- 保守边界：调用结果（无 ref）、嵌套属性链（`self.a.b.handler` 的
  receiver 是中间段 `b`，非 self/this/cls）一律保持原口径。
- 未采用：`isUntypedReceiverBuiltinCall` 的 ref 豁免（单段 self/this/cls
  receiver 已被 `isImplicitInstanceReceiver` 提前豁免；嵌套链形态下该
  豁免反而把内置判定错误放行，删除）。

## 量化（diag:calls，v79 → v80，调用/未解析/歧义/外部）

- AITester：30,611/428/3,511/58,189 → **30,611**/428/**3,511**/58,189。
- skillspector：5,195/137/229/8,265 → **5,195**/137/**229**/8,265。
- 两个真实语料中 `self.x = 标识符.成员` 形态零样本（grep 全库 0 命中），
  增量为 0 属预期；本仓语料同样零真实增量（+13 边为 bench-real.mjs
  自身行号偏移的伪差异）。召回收益由 8 个新测试覆盖（含走真实
  buildIndex 的端到端用例：`import pkg.mod as mod` → `self.handler =
  mod.target` → `self.handler(...)` 归因到 pkg/mod.py 的 target）。
- 附带修复：`scripts/bench-real.mjs` 的 index/callgraph drift 检测口径
  与 indexer 不一致（裸 buildCallEdges 不传 externalNpmSpecifiers，
  `React.createElement` 等外部 npm 引用多出 3 条假边）——v79 基线同样
  触发（7893 vs 7890），此前报告生成只传真实语料目录故未暴露；三组
  对照统一补上 specifiers 口径。

## 验证

- 新增 8 个测试（`test/callgraph.test.js`）：cls.x 属性赋值记来源；
  self.handler = mod.fn 归因模块函数；self.orig = Class.method 归因类
  方法；调用结果不归因；嵌套属性链不归因；JS this.handler 对齐；
  内置名属性（self.get）按引用归因；端到端 buildIndex。
- 门禁：全量串行测试 1704/1704 通过；覆盖率 99.91/93.01/98.35（阈值
  95/85/85）；lint、typecheck、scan:secrets、git diff --check 全通过。
- 发布：`chore(release): v0.406.0`，本地 tag `v0.406.0`（未推送）；
  基准报告 `docs/benchmarks-callgraph.md` 已按 v0.406.0 / 解析器 v80
  重新生成。

## 已知债务（后续轮次候选）

1. 单段模块别名导入（`import impl as mod`）不登记导入绑定——
   `collectModuleAliasBindings` 只收 dotted 形态（`alias.from` 含 '.'），
   单段模块绑定缺失使 `mod.fn` 归因不可用；放宽需评估 Go 等多语言
   收窄口径的连带影响。
2. `get`(1,426)/`add`(684) 歧义仍是 AITester 最大宗（v79 债务 #1 延续）：
   receiver 是局部容器/循环变量，需要数据流/返回类型推断。
3. 多来源再导出的模块别名（`from pkg import mod` 命中多个文件）保持
   歧义（v79 债务 #4 延续）：需要按导出名解析到真实定义文件。
4. 实例属性别名的遮蔽（`self.handler` 同时是类属性与方法内局部绑定）
   按类记录优先——与 bare 口径的局部优先不对称，待作用域形参表进入
   来源查询后一并治理（v78 债务 #5 延续）。
