# 解析器 v85：类名 receiver 的跨文件类属性归因（0.411.0）

## 目标

`ExecutorAgent._extract_x(...)`（tests 从另一文件调用类的 staticmethod
绑定属性）无可用证据——v84 把类属性来源记录
（`ExecutorAgent._extract_x = staticmethod(fn)`）登记在**声明文件**
的来源表里，引用归因只查**调用文件**的来源表，调用保持未解析。

## 根因

1. v84 的类属性记录 owner 为被赋值的类名，但 `applyReferenceOrigin-
   Candidates` 的 self/this/cls 分支只查调用文件自己的来源表——类名
   receiver（末段 receiver 是类名）没有分支。
2. 类属性绑定是定义性记录（被引用的 fn 在模块级可见），但来源提取
   按调用点范围（wanted 集）限定——无调用点的文件整个跳过，声明文件
   若无调用点则记录丢失。

## 决策

- `applyReferenceOriginCandidates` 增加仓库类名 receiver 分支：按调用方
  对 receiver 的导入绑定定位声明文件（多文件声明不给证据），跨文件查
  类属性记录，归因上下文用声明文件的来源表与导入绑定（引用在声明文件
  作用域内可见）。
- `collectScopeBindings` 的 wanted 过滤豁免类属性绑定（root 非空）：
  无调用点的文件同样登记——定义性记录不受调用点范围限制。
- 保守边界：类声明多文件时导入绑定多来源，不给跨文件证据；构造调用
  （`W(...)`）不受引用归因影响（回落构造归因）。

## 量化（diag:calls，v84 → v85，调用/未解析/歧义/外部）

- AITester：30,613/426/3,511/58,189 → **30,643**/**396**/3,511/58,189
  —— **+30 真边**（tests → executor_imports/executor_output/
  executor_runtime 的 staticmethod 目标、executor_modes 内部），五个
  解析器迭代以来最大的语料增量；抽查均为真实
  `ExecutorAgent._extract_x(...)` → 目标函数形态。
- skillspector：5,195/137/229/8,265 → **5,195**/137/229/8,265（不变）。

## 验证

- 新增 4 个测试（`test/callgraph.test.js`）：类名 receiver 跨文件归因；
  类声明多文件保守不猜；构造调用不受影响；端到端 buildIndex。
- 附带架构债务偿还（×2）：v85 的类名分支把
  `applyReferenceOriginCandidates` 推到复杂度 15、wanted 豁免把
  `collectScopeBindings` 推到 15——两支抽为 `classReceiverReferenceOrigin`
  / `wantedAllows` helper，复杂度回到 14、高复杂度函数归零，
  verify:arch 恢复 PASS（score 65）。
- 门禁：全量串行测试通过（1727/1727，含 4 个新测试）；覆盖率
  99.91/93.08/98.36（阈值 95/85/85）；lint、typecheck、scan:secrets、
  verify:wiki、verify:arch（重建索引后 max complexity 14）、verify:host、
  git diff --check 全通过。
- 发布：`chore(release): v0.411.0`，本地 tag `v0.411.0`（未推送）；
  基准报告 `docs/benchmarks-callgraph.md` 已按 v0.411.0 / 解析器 v85
  重新生成。

## 已知债务（后续轮次候选）

1. `get`(1,426)/`add`(684) 歧义仍是 AITester 最大宗（v79 债务 #1
   延续）：receiver 是局部容器/循环变量，需要数据流/返回类型推断。
2. 多来源具名再导出的沿链收窄组合歧义（v83 债务 #2 延续）。
3. 实例属性别名的遮蔽（self.handler 同时是类属性与方法内局部绑定）
   按类记录优先——与 bare 口径的局部优先不对称（v78 债务 #5 延续）。
4. oracle_quality_replay.py 的 460 处 add/get 歧义（局部 DataFrame
   容器操作）——数据流问题，与 #1 同源。
