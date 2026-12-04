# 解析器 v76：跨文件再导出的外部证明与 DOM 全局 receiver（0.402.0）

## 目标

v75 检查点债务 2（`act` 跨文件再导出别名 61 站点）与债务 4
（`document.createElement` 假边）。深挖发现两者同属"外部性只看本文件"
的缺口，且假边方向更严重：`import { React } from './dom-harness'`
（再导出真实 npm react）让 `React.createElement(...)` 建假边到桩 React。

## 决策

- `externalByCrossFileBinding`：调用名/receiver 链根经**唯一导入绑定**
  解析到定义文件 F 时，按 F 的模块级来源（`act = React.act`，经 F 的
  npm 声明 boundModules 证外部）与 F 的外部绑定（再导出的 React）
  裁决 external。多来源/非唯一绑定不猜；仓库真定义的再导出仍是真边
  （`import { render } from './impl.js'`）。
- `DOM_METHODS`（约 30 名）+ `DOM_GLOBAL_RECEIVERS`：receiver/链根为
  document/window/globalThis 等且无类型证据时按 DOM API 判 external。
  放在 `isUntypedReceiverBuiltinCall` 的既有证据门之后——仓库类名
  receiver（如本地 class document）仍优先。
- 复杂度：max 14 保持（新逻辑均为独立小函数）。

## 量化（diag:calls，v75→v76）

- 自仓库：未解析 545→**484**（61 个 `act` 翻转外部）；消除 **4 条假边**
  （client-faults:35、client-fault-paths:136 的 React.createElement，
  dom-harness:112、client-fault-paths:132 的 document.createElement）。
- AITester（29554/493/4458/58234）与 skillspector
  （4845/145/567/8269）：归一化逐边 diff **完全不变**，除新代码自身
  自调用外无新增边（无过度外推）。
- 全部门禁：test 1664/1664（发布后）、coverage 99.44/92.34/97.95、
  verify:arch（max 复杂度 14、架构分 65）/lint/typecheck/secrets/
  wiki/bench 通过。

## 验证

- 4 个新测试：bare 调用跨文件证明（+未声明包不越界）、receiver 跨文件
  证明（+未声明回落候选枚举）、仓库真定义再导出仍是真边、DOM 表
  （+仓库类名证据门）。

## 已知债务（后续轮次候选，v75 检查点继承）

1. **解构自仓库函数的假边（v74 回潮 1 条）**：`src/symbols.js` 的
   `symbols.push(...)` 被同文件唯一候选认领；需返回类型推断治本。
2. **`factory(require)` 调用参数对象字面量 opener** 未登记符号。
3. **client.js 的 `t`/`tt`/`onClick` 未解析家族**（99/68/55）：本地闭包
   （`ctx.locale.bind`、`useCallback`）与 props 调用，需数据流/属性流
   分析或框架习语分流。
4. **AITester 的 `get`(1425)/`add`(684) 歧义**：for 循环变量的仓库函数
   来源阻塞内置快捷判定（保守诚实）。若引入返回类型推断，可一并治理
   本项与债务 1。
