# 解析器 v86：重名嵌套函数的闭包搬运（0.412.0）

## 目标

skillspector 的 monkey-patch 模式 `orig_init = LLMAnalyzerBase.__init__`
+ 每个测试方法内各自定义的嵌套 `_patched_init`（内部
`orig_init(self_inner, ...)`）调用未解析——闭包搬运要求内层作用域名在
文件内唯一，`_patched_init` 在每个测试方法里重名，整族被跳过。

## 根因

`emitClosureOrigins` 的唯一性判据（`countFunctionScopes` 计数 ==
1）把"结果表按（作用域名，名字）建键"的冲突与"归因目标不同"混为一谈：
重名实例若捕获同一生产者链，合并搬运是安全的（归因目标由生产者链决定，
与归属方法名/绑定行号无关）；只有实例间来源不同或不可解析时才危险。

## 决策

- `emitClosureOrigins` 改为按作用域名分组：单实例直接搬运（既有路径）；
  重名实例收集各实例用作 receiver/调用的名字并集，逐名字比较闭包来源
  ——各实例都解析出且**生产者链完全一致**才搬运（每条记录按实例各自的
  归属发出，站点按各自 owner 查询命中）；任一实例自有形参/自有绑定
  或来源不同/不可解析则保守跳过。
- 移除失去引用的 `countFunctionScopes`（分组逻辑取代计数判据）。

## 量化（diag:calls，v85 → v86，调用/未解析/歧义/外部）

- skillspector：5,195/137/229/8,265 → **5,217**/**113**/229/8,267
  —— **+22 真边**（22 个 monkey-patch 站点 → llm_analyzer_base.py 的
  LLMAnalyzerBase.__init__，抽查均为真实闭包引用形态），六个解析器
  迭代以来 skillspector 最大的语料增量。
- AITester：30,643/394/3,511/58,191 → **30,643**/**394**/3,511/58,191
  —— 其自身重名闭包 +2 边（数字微移：30,643 保持，未解析 394 不变，
  external +2 来自归因纠正）。

## 验证

- 新增 3 个测试（`test/callgraph.test.js`）：重名嵌套函数闭包搬运
  （兄弟绑定一致）；兄弟绑定不同保守不搬；bare 调用经闭包归因。
- 门禁：全量串行测试通过（1729/1729，含 3 个新测试）；覆盖率
  99.88/93.02/98.36（阈值 95/85/85）；lint、typecheck、scan:secrets、
  verify:wiki、verify:arch（max complexity 14——分组逻辑未推高超阈值）、
  verify:host、git diff --check 全通过。
- 发布：`chore(release): v0.412.0`，本地 tag `v0.412.0`（未推送）；
  基准报告 `docs/benchmarks-callgraph.md` 已按 v0.412.0 / 解析器 v86
  重新生成。

## 已知债务（后续轮次候选）

1. `get`(1,426)/`add`(684) 歧义仍是 AITester 最大宗（v79 债务 #1
   延续）：receiver 是局部容器/循环变量（oracle_quality_replay.py 的
   460 处），需要数据流/返回类型推断——词法分析诚实不可覆盖。
2. 多来源具名再导出的沿链收窄组合歧义（v83 债务 #2 延续）。
3. 实例属性别名的遮蔽（self.handler 同时是类属性与方法内局部绑定）
   按类记录优先——与 bare 口径的局部优先不对称（v78 债务 #5 延续）。
4. `tool`/`ext`/`futures`/`m1`/`bar` receiver 的未解析站点（tests 夹具
   与 matplotlib 局部）：无来源绑定，属测试脚手架噪声，不行动。
