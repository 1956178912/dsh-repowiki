# 解析器 v82：`import * as ns` 命名空间绑定的 receiver 收窄（0.408.0）

## 目标

v81 已知债务 #3：`import * as ns from './impl'` 后的 `ns.fn(...)`
对仓库内目标无可用证据——`imports[].namespace`（v53）只参与外部
证明（node: 协议模块），相对命名空间导入不产生绑定，调用落入全仓库
同名定义的歧义池或保持未解析。

## 根因

1. `jsImportFromRecord` 记录了 namespace 本地名（v53，供外部证明把
   ns 当模块对象计入 boundModules），但 `importEdgeRecord` 未把
   namespace 携带到边上——`buildImportBindings` 消费的是边记录，
   仓库内命名空间绑定无从建立。
2. `buildImportBindings` 只登记具名导入/别名的绑定，没有命名空间
   形态——ns 绑定整个模块对象，与 `import m as alias` 的模块别名
   同族但此前缺登记路径。

## 决策

- `importEdgeRecord` 增加可选 `namespace` 字段（imp.namespace 非空
  时随边落盘；缓存复用路径同样经 imp 传递，无需改动）。
- `buildImportBindings` 登记命名空间绑定：ns → 边目标文件，不带
  原始导出名（命名空间没有单一导出名，再导出链延伸不适用）；与
  import-as 别名绑定同构的消费路径——v79 的候选收窄模块分支把
  `ns.fn()` 收窄到绑定文件的模块级同名定义，receiverScope 把
  `ns.Foo()` 构造调用限定到绑定文件。
- 保守边界：多文件命名空间绑定（barrel）不给 receiverScope 证据，
  构造调用保持未解析（与 import-as 多来源同口径）；命名空间绑定不
  参与 bare 调用的 widening（bare 名不是 ns）。

## 量化（diag:calls，v81 → v82，调用/未解析/歧义/外部）

- AITester：30,611/428/3,511/58,189 → **30,611**/428/**3,511**/58,189。
- skillspector：5,195/137/229/8,265 → **5,195**/137/**229**/8,265。
- 两语料与本仓均无相对命名空间导入（grep 0 命中），增量 0 属预期；
  收益由 5 个新测试覆盖（含真实 buildIndex 端到端：`import * as ns
  from './impl.js'` → `ns.fn()` 归因到 impl.fn）。

## 验证

- 新增 5 个测试（`test/callgraph.test.js`）：命名空间绑定；
  ns.fn() 归因模块函数；ns.Foo() 构造限定；多文件命名空间绑定保守
  不猜（回归保险）；端到端 buildIndex。
- 附带架构债务偿还：`applyReferenceOriginCandidates`（v80 的 self
  分支）复杂度 17 超阈值——v80 验证读的是陈旧缓存索引（parser 版本
  不匹配触发全量重解析前），回归未被发现；v82 轮重建索引后暴露。
  共享归因核心抽为 `attributeViaReferenceOrigin`，复杂度回到 14、
  高复杂度函数归零，verify:arch 恢复 PASS（score 65）。
- 门禁：全量串行测试通过（1710/1710，含 5 个新测试）；覆盖率
  99.91/93.05/98.35（阈值 95/85/85）；lint、typecheck、scan:secrets、
  verify:wiki、verify:arch（重建索引后 max complexity 14）、verify:host、
  git diff --check 全通过。
- 发布：`chore(release): v0.408.0`，本地 tag `v0.408.0`（未推送）；
  基准报告 `docs/benchmarks-callgraph.md` 已按 v0.408.0 / 解析器 v82
  重新生成。

## 已知债务（后续轮次候选）

1. `get`(1,426)/`add`(684) 歧义仍是 AITester 最大宗（v79 债务 #1
   延续）：receiver 是局部容器/循环变量，需要数据流/返回类型推断。
2. 多来源再导出的模块别名（`from pkg import mod` 命中多个文件）
   保持歧义（v79 债务 #4 延续）：需要按导出名解析到真实定义文件。
3. 实例属性别名的遮蔽（self.handler 同时是类属性与方法内局部绑定）
   按类记录优先——与 bare 口径的局部优先不对称（v78 债务 #5 延续）。
4. JS `export * as ns from './m'` 再导出的 ns 绑定（导出侧命名
   空间）：与 v82 导入侧同族，当前不参与归因。
