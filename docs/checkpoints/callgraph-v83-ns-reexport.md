# 解析器 v83：`export * as ns` 再导出的命名空间解析（0.409.0）

## 目标

v82 已知债务 #4：`export * as ns from './impl'`（barrel 导出 ns
命名空间对象）后，消费者 `import { ns } from './barrel'` + `ns.fn()`
对真实模块无可用证据——再导出边 symbols 为空（`reexportEdgeNames`
返回 null），再导出表完全不登记，消费者绑定止步 barrel，`ns.fn()`
在 barrel 无模块级同名定义（未解析）或落入全仓库同名定义的歧义池。

## 根因

1. `jsExportFromRecord` 对 starNamespace 形态刻意不记 symbols（不
   展开目标符号），但也没有任何字段传达"barrel 以 ns 名导出了 impl
   的模块对象"——再导出链无从解析 ns。
2. `resolveReexportOrigins` 的 BFS 只沿 stars/named/aliases 走符号
   名，命名空间对象（模块对象而非符号）没有登记形态。

## 决策

- `jsExportFromRecord` 记录 namespace 名（正则捕获 ns 标识符）；
  `importEdgeRecord` 已泛化携带 namespace（v82），export-from 边
  自动落盘。
- `buildReexportMaps` 新增 namespaces 表（barrel → ns 名 → 目标
  集合）：export-from + namespace 的边登记；`resolveReexportOrigins`
  的 BFS 在每站先查 namespaces——命中唯一目标时直接产出 origin
  {path: 目标, name: 绑定名}（origin 名保留绑定名，下游 widening
  语义无害）。
- 消费侧零改动：`addImportBinding` 的既有限定来源延伸（唯一来源
  把绑定延伸到真实定义文件）自动把消费者的 ns 绑定带到 impl.js，
  v79 模块分支归因 `ns.fn()` 到该文件的模块级同名定义。
- 保守边界：多来源命名空间再导出（两处 `export * as ns from`）判
  歧义（origin 集合非唯一 → resolveReexportOrigins 返回空，绑定停
  止 barrel，两个同名候选计歧义）。

## 量化（diag:calls，v82 → v83，调用/未解析/歧义/外部）

- AITester：30,611/428/3,511/58,189 → **30,611**/428/**3,511**/58,189。
- skillspector：5,195/137/229/8,265 → **5,195**/137/**229**/8,265。
- 两语料与本仓均无 `export * as ns`（grep 0 命中），增量 0 属预期；
  收益由 4 个新测试覆盖（含真实 buildIndex 端到端：barrel →
  consumer → ns.fn() 归因到 impl.fn）。

## 验证

- 新增 4 个测试（`test/callgraph.test.js`）：resolveReexportOrigins
  解析命名空间再导出与多来源歧义；消费者绑定延伸到真实模块；
  ns.fn() 归因模块函数；多来源保守歧义；端到端 buildIndex。
- 门禁：全量串行测试通过（1718/1718，含 4 个新测试）；覆盖率
  99.90/92.99/98.35（阈值 95/85/85）；lint、typecheck、scan:secrets、
  verify:wiki、verify:arch（重建索引后 max complexity 14）、verify:host、
  git diff --check 全通过。
- 发布：`chore(release): v0.409.0`，本地 tag `v0.409.0`（未推送）；
  基准报告 `docs/benchmarks-callgraph.md` 已按 v0.409.0 / 解析器 v83
  重新生成。

## 已知债务（后续轮次候选）

1. `get`(1,426)/`add`(684) 歧义仍是 AITester 最大宗（v79 债务 #1
   延续）：receiver 是局部容器/循环变量，需要数据流/返回类型推断。
2. 多来源**具名**再导出的同名符号解析（`export {a} from './x'` 与
   `export {a} from './y'` 并存）：named 表多目标已判歧义，但沿链
   收窄（下游 barrel 再导出同一符号名时）的组合歧义未细分。
3. 实例属性别名的遮蔽（self.handler 同时是类属性与方法内局部绑定）
   按类记录优先——与 bare 口径的局部优先不对称（v78 债务 #5 延续）。
4. Python `from mod import * as ns`（3.11+ 语法）与 JS 命名空间
   再导出的跨语言对称形态：Python 侧星号导入的命名空间绑定未登记。
