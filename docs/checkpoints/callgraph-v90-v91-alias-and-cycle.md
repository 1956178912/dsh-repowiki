# 解析器 v90/v91：跨文件别名解析 + 闭包父链防环（0.416.0）

## 目标

1. `_m1_metrics.py` 的 `_suite_has_effective_pass = suite_has_effective_pass`
   （模块顶层别名赋值）+ 调用方 `from m1 import _suite_has_effective_pass`
   + bare 调用无证据——导入绑定止步 m1.py，别名赋值只喂引用归因路径
   （无本地赋值时从不触发）。
2. `closureSourceForName` 的词法父链上溯在 v86 重写时丢失防环防御——
   行号区间互相包含的对象字面量方法（test/util-edges.test.js 的
   writeText/readText）使上溯无限振荡，含此类文件的语料索引构建挂死。

## 根因

1. `bareReferenceCandidates` 只查本文件定义与导入绑定原名，不解析
   绑定文件内的模块顶层别名赋值；`widenCandidatesByBinding` 同样止步。
2. v86 重写 `emitClosureOrigins` 时丢失了 `closureSourceForName` 的
   visited 防御（原实现有 seen 集合，重写遗漏）——互相包含的区间使
   `enclosingParent` 在两个符号间来回返回，循环无终止条件。

## 决策

- `bareReferenceCandidates` 重构为 `resolveViaBinding` + 别名递归：
  绑定文件的模块顶层别名赋值（origin 记录 producer 为裸标识符、
  ref=true）继续解析到 original 的定义；递归时绑定按**目标文件**查
  全局导入绑定表（ctx.fileBindings 只是当前文件的视图——初版按当前
  文件查导致递归失效）；`MAX_ALIAS_DEPTH = 2` 防循环别名。
- `widenCandidatesByBinding` 增加别名回退（bareReferenceCandidates），
  覆盖只导入别名的调用方。
- `closureSourceForName` 加 visited 集合终止振荡；`emitClosureOrigins`
  的重名实例处理抽为 `emitClosureForSameName`（复杂度 16→14，清除
  被挂起掩盖的陈旧索引债务）。

## 量化（diag:calls，v89 → v91，调用/未解析/歧义/外部）

- AITester：30,882/386/3,280/58,191 → **30,896**/**372**/3,280/58,191
  —— **+14 真边**（16 个 _suite_has_effective_pass 站点 →
  pytest_output.py，抽查验证）。
- skillspector：5,286/113/160/8,267 → **5,286**/113/160/8,267（不变）。
- 挂起文件（test/util-edges.test.js）修复后 ~40ms 完成索引（此前
  无限挂起）。

## 验证

- 新增 4 个测试（`test/callgraph.test.js`）：跨文件别名解析（m1 内部
  与调用方归因）；循环别名链深度上限终止；振荡作用域区间终止；单实例
  闭包行为不变（重构保险）。
- 排查方法论：索引挂起经目录/内容二分定位到单文件，再经插桩
  （extractFileParts → extractCalls → extractReceiverOrigins →
  emitClosureOrigins → closureSourceForName）锁定无限振荡根因。
- 门禁：全量串行测试通过（1738/1738，含 4 个新测试）；覆盖率
  99.91/93.11/98.36（阈值 95/85/85）；lint、typecheck、scan:secrets、
  verify:wiki、verify:arch（重建索引后 max complexity 14）、verify:host、
  git diff --check 全通过。
- 发布：`chore(release): v0.416.0`，本地 tag `v0.416.0`（未推送）；
  基准报告 `docs/benchmarks-callgraph.md` 已按 v0.416.0 / 解析器 v91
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
5. `solver` 形态的多绑定 bare 引用（同作用域两次绑定不同函数）：
   归因目标并集为 2 → 歧义（诚实——运行时按分支择一），不可再收窄。
