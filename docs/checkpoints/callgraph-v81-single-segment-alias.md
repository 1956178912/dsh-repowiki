# 解析器 v81：单段模块别名的导入绑定（0.407.0）

## 目标

v80 已知债务 #1：`import impl as mod` 后的 `mod.fn(...)` 无可用证据——
`collectModuleAliasBindings` 只收 dotted 形态（`alias.from` 含 '.'），
单段模块别名不产生绑定，调用落入全仓库同名定义的歧义池或保持未解析。
Dart `import 'm.dart' as p`、Rust `use m as p` 同缺口。

## 根因

`alias.from.includes('.')` 把"模块对象别名"与"具名符号别名"的判别建立
在形态上，而真正的判据是边是否携带 symbols：模块导入（`import impl as
mod`）的 `imported` 为空、具名导入（`from x import y as z`、Kotlin
`import Foo as Bar`、Go `import f "pkg"`）的 `imported` 非空。dotted
要求与 symbols 守卫对具名别名的排除冗余，单段形态被形态判据误杀。

## 决策

- `collectModuleAliasBindings` 放宽为：symbols 为空的 import-as 边一律
  登记模块别名绑定（单段/dotted 同判），保留 symbols 守卫排除具名符号
  别名（它们经 collectEdgeSymbols 的具名路径登记，不进模块收窄）。
- 绑定建立后，v79 的候选收窄模块分支（receiver 调用限定绑定文件的
  模块级同名定义）与 receiverScope（构造调用限定绑定文件）自动对称
  生效——无需归因层改动。
- 影响面评估（多语言）：Python 单段模块导入（目标）；Dart `as` 导入
  （symbols 空，同判）；Rust `use m as p`（symbols 空，同判）；Go
  `import f "pkg"`（imported 非空 → symbols 守卫排除，不变）；Kotlin
  `import Foo as Bar`（imported 非空 → 排除，不变）；PHP `use User as
  U`（symbols 非空 → 排除，不变）；Ruby require 别名（symbols 空 → 同判，
  收窄守卫保证只收窄到模块级定义）。

## 量化（diag:calls，v80 → v81，调用/未解析/歧义/外部）

- AITester：30,611/428/3,511/58,189 → **30,611**/428/**3,511**/58,189。
- skillspector：5,195/137/229/8,265 → **5,195**/137/**229**/8,265。
- 两语料的 4,902 处单段 import-as（`import numpy as np` 等）均为外部
  包——外部导入不产生仓库边、无绑定，增量 0 属预期；仓库内单段模块别名
  的召回收益由 5 个新测试覆盖（含真实 buildIndex 端到端：`import impl as
  mod` → `mod.fn()` 归因到 impl.fn、`mod.Foo()` 构造限定）。

## 验证

- 新增 5 个测试（`test/callgraph-import-module-alias.test.js`）：单段
  别名绑定；mod.fn() 归因模块函数；mod.Foo() 构造限定；具名符号别名
  回归保险（symbols 非空走具名路径）；端到端 buildIndex。
- 门禁：全量串行测试通过（1709/1709，含 5 个新测试）；覆盖率
  99.91/93.06/98.35（阈值 95/85/85）；lint、typecheck、scan:secrets、
  verify:wiki、verify:arch、verify:host、git diff --check 全通过。
- 发布：`chore(release): v0.407.0`，本地 tag `v0.407.0`（未推送）；
  基准报告 `docs/benchmarks-callgraph.md` 已按 v0.407.0 / 解析器 v81
  重新生成。

## 已知债务（后续轮次候选）

1. `get`(1,426)/`add`(684) 歧义仍是 AITester 最大宗（v79 债务 #1
   延续）：receiver 是局部容器/循环变量，需要数据流/返回类型推断。
2. 多来源再导出的模块别名（`from pkg import mod` 命中多个文件）保持
   歧义（v79 债务 #4 延续）：需要按导出名解析到真实定义文件。
3. JS `import * as ns from './m'` 的仓库内命名空间绑定缺失——namespace
   字段（v53）只参与外部证明，receiver `ns.fn()` 无绑定可收窄（与
   v81 单段模块别名同族的缺口）。
4. 实例属性别名的遮蔽（self.handler 同时是类属性与方法内局部绑定）
   按类记录优先——与 bare 口径的局部优先不对称（v78 债务 #5 延续）。
