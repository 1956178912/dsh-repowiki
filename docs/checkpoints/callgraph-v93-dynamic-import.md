# 解析器 v93：动态导入字面量的模块归因（0.418.0）

## 目标

`tr = importlib.import_module("src.x.y")` 后的 `tr.fn(...)` /
`tr.Class(...)` / `fn = gen.normalize_key` + bare 调用无证据——字符串
字面量参数在源码遮蔽下丢失（遮蔽文本中既无绑定来源也无模块路径）。

## 根因

1. `extractReceiverOrigins` 只消费遮蔽文本——`import_module("src.x.y")`
   的字面量参数被遮成普通绑定（rhs 无调用括号 → producer 空 → 记录
   不可判定被丢弃）。
2. 即使来源记录存在，模块点链（`src.observability.trace`）→ 仓库文件
   的映射也无处可查（导入边按文件路径记录，不含点链形态）。

## 决策

- `extractDynamicModuleBindings` 从**原始文本**提取动态导入字面量绑定
  （正则匹配 `name = importlib.import_module("dotted")` / `__import__(...)`），
  来源记录 producer 记模块点链；`extractCalls` 并入（遮蔽文本之外）。
- `buildModuleDottedMap`：Python 文件路径 → 点链变体映射（含各级包后缀），
  ctx 携带。
- `dynamicModuleCandidates`：receiver 的来源记录 producer 是纯点链且命中
  映射时，候选收窄到模块文件的顶层定义（含模块文件内的类——类符号不
  在可调用定义表）；同一解析接入 `referenceTargetCandidates` 的两段链
  分支（`key = gen.normalize_key` 引用链）。
- 保守边界：点链不命中仓库文件（外部包）保持未解析。

## 量化（diag:calls，v92 → v93，调用/未解析/歧义/外部）

- AITester：30,896/372/3,280/58,191 → **30,912**/**359**/**3,277**/
  58,191 —— **+16 真边、−13 未解析、−3 歧义**（动态导入 receiver：
  `tr.reset_trace_file_locks()`、`gen.normalize_example_key` 引用链等，
  抽查验证）。
- skillspector：5,286/113/160/8,267 → **5,286**/113/160/8,267（不变）。

## 验证

- 新增 3 个测试（`test/callgraph.test.js`）：动态导入 receiver 归因
  （函数 + 模块文件内的类）；引用链经动态导入实例归因；非仓库点链
  保守不猜（回归保险）。
- 附带架构债务偿还：referenceTargetCandidates 与 resolveCallSite
  复杂度 15——两段链分支抽为 `twoSegmentCandidates`、receiver 前置
  裁决抽为 `receiverPreVerdict`，复杂度回到 14。
- 门禁：全量串行测试通过（1745/1745，含 3 个新测试）；覆盖率
  99.91/93.08/98.36（阈值 95/85/85）；lint、typecheck、scan:secrets、
  verify:wiki、verify:arch（重建索引后 max complexity 14）、verify:host、
  git diff --check 全通过。
- 发布：`chore(release): v0.418.0`，本地 tag `v0.418.0`（未推送）；
  基准报告 `docs/benchmarks-callgraph.md` 已按 v0.418.0 / 解析器 v93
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
