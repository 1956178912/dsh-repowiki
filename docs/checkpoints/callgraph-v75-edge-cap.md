# 解析器 v75：全库边上限提升与触顶计数模式（0.401.0）

## 目标

v74 检查点债务 4：AITester 在全库 20,000 边上限处截断，A/B 边 diff
需按上限漂移校正。深挖发现两重问题：上限丢弃 9,554 条真边（真实
29,554 条），且上限处的提前退出中断整个裁决循环——截断尾部的
unresolved/ambiguous/external 站点从不计数（旧报告 388/3595/48378
均为部分计数）。

## 决策

- 上限 20000→50000（三语料最大 29,554，余量约 70%）。裁决成本以
  调用点总数为界（单文件 4000 上限已兜底），覆盖率优先于提前退出
  的省时。
- 触顶改计数模式：继续裁决其余站点、上限外的边不存但计
  `edgesDropped`——截断语料的诊断数字从此完整。
- `buildCallEdges` 新增可选第 6 参 `{ maxEdges }`（测试/诊断注入）。
- 披露与 v73 对齐：`stats.callsEdgesDropped`（additive，旧索引缺省
  0）+ status 结构化 `callGraph.edgesDropped` + CLI/面板双渲染。

## 量化（diag:calls）

- AITester：20000/388/3595/48378（截断态）→ 29554/493/4458/58234
  （完整），9,554 条真边全回收。
- skillspector 4845/145/567/8269、自仓库 7645/545/1164/23543：未触
  顶，口径不变（自仓库数字随新测试的语料增长微调）。
- 全部门禁：test 1660/1660、coverage 99.43/92.35/97.95、
  verify:arch/lint/typecheck/secrets/wiki/bench 通过。

## 验证

- 新增/更新 3 个测试：弃边计数（500 超限）、小上限注入的触顶后
  裁决（ambiguous/unresolved 照常计数）、status 渲染
  （`(N more edge(s) beyond the global cap)`）。

## 已知债务（后续轮次候选，v74 检查点继承）

1. **解构自仓库函数的假边（v74 回潮 1 条）**：`src/symbols.js` 的
   `symbols.push(...)` 被同文件唯一候选认领；需返回类型推断治本。
2. **`act` 跨文件再导出别名（61 站点）**：client.js 家族，dynamic
   require 的再导出链延伸。
3. **`factory(require)` 调用参数对象字面量 opener** 未登记符号。
4. **`document.createElement` 假边**（dom-harness:112 等）：
   `document`/`window`/`globalThis` 未在 EXTERNAL_GLOBALS。
5. **client.js 的 `t`/`tt`/`onClick` 未解析家族**（99/68/55）：
   本地闭包（`ctx.locale.bind`、`useCallback`）与 props 调用，需
   数据流/属性流分析才能真归因（或按框架习语分流）。
