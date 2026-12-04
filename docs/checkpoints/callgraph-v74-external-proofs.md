# 解析器 v74：外部模块绑定与解构来源的调用外部证明（0.400.0）

## 目标

继承 v73 的诊断链，消灭自仓库调用图最后一批系统性的未解析与假边：
`client.js` 的 `h`(273)/hooks(84) 家族、以及镜像方向的假边
（`path.resolve`/`assert.fail`/本地容器被同名助手认领）。

## 决策

- 外部证明从"仅 `node:` 协议"扩展到"package.json 声明的 npm specifier"
  （避免把任意 bare specifier 判外部——workspace 路径别名无法与真包区分）。
- v71 的"存在来源即阻塞内置快捷判定"收紧为"来源链（含沿文件来源表
  回溯）根为仓库符号/类才阻塞"（`originPotentiallyRepo`），与
  `producerProof`/`transitiveRootExternal` 的外部回溯对称。
- 解构自仓库函数的局部保持保守（不判内置外部）——代价见已知债务 1。

## 量化（diag:calls，未解析/歧义/外部；v73→v74）

- AITester 393/3837/47878 → 388/**3595**/48378
- skillspector 169/567/8245 → **145**/567/8269
- 自仓库 910/1192/23043 → **544**/**1162**/23485
- A/B 逐站点边 diff：AITester 消除 120 假边（72 m.group + 46 .count
  + 2 str.find）、因边预算释放收回 132 真边（Synth fixture 方法族此
  前被 2 万全库边上限截断）；自仓库消除 14 假边。
- 复杂度门禁：抽取 `jsObjectDestructuring` 与合并
  `externalByImportOrOriginEvidence` 后 max 复杂度 18→14，架构分保持 65。

## 验证

- `npm test` 1658/1658（发布后）；lint/typecheck/coverage
  （99.45/92.31/97.95）/scan:secrets/verify:arch/verify:bench/
  verify:wiki 全部通过；本地索引重建后 verify:arch PASS。
- 新增 7 个 v74 测试（callgraph×5、deps×1、stack×1）。

## 已知债务（后续轮次候选）

1. **解构自仓库函数的假边（本轮回潮 1 条）**：`src/symbols.js` 的
   `const { symbols } = cppScanTypeDeclarations(lines)` + `symbols.push(...)`
   不走内置快捷判定（保守），被同文件唯一候选 `push` 箭头认领。根因是
   无返回类型推断；做"调用点 receiver 的来源生产者为仓库函数时按其返回
   语句/类型标注收窄候选"可治本（`return{}`/`X.y={}`/`load({` 的符号登记
   是前置依赖）。
2. **`act` 跨文件再导出别名（61 站点）**：test 的 `act` 来自
   stub-react/dynamic require，需要再导出链沿 dynamic 路径延伸。
3. **`factory(require)` 调用参数对象字面量 opener** 未登记符号。
4. **AITester 的 20,000 全库边上限**：两版均触顶，边身份 diff 需按
   上限漂移校正（本轮已按此读数）。可考虑把上限提到 5 万并像单文件
   上限一样披露。
5. **`document.createElement` 假边**（`test/lib/dom-harness.mjs:112` 等）：
   receiver `document`/`window`/`globalThis` 不在 `EXTERNAL_GLOBALS`，
   DOM API 调用被同名仓库候选认领（v73 遗留，非本轮回潮）。
