# 检查点 260：轻量继承链解析（v0.284.0）

## 目标

闭合上一批登记的"完整 AST / 继承链 this 解析"方向。不引入 AST 解析器，
用高置信的 `extends` / Python 基类声明构建轻量继承图，让 `this.method()` /
`super.method()` 在本类无定义时沿父类链归因，提升调用图召回。

## 交付

- `src/callgraph.js`
  - `extractClassInheritance(text)`：从遮蔽后的源码行提取
    `class B extends A`（JS/TS/Java/PHP/Dart/Scala/GDScript）与
    `class B(A):`（Python）；注释、字符串、`interface … extends` 不产生声明。
  - `buildCallEdges` 现在读取 `files[].classInheritance`，构建类名 → 父类名
    的轻量图（同名类多条声明则整类不入表，不猜）。
  - `narrowByParent` 对 `this`/`super` 沿继承链（最近优先、最多 8 跳）查找
    方法定义；`super` 跳过自身类从父类开始；本地优先规则对 `super` 关闭，
    避免误归因到子类自身的同名覆盖。
- `src/indexer.js`：`indexOneFile` 提取并缓存 `files[].classInheritance`；
  `INDEX_PARSER_VERSION` 32 → 33（缓存调用点重新提取）。
- `scripts/bench.mjs`：新增受控继承对照场景并断言归因数。
- 测试 `test/callgraph.test.js` +4：继承提取（含注释/字符串/interface 排除）、
  `this` 沿链、`super` 父类优先、继承歧义拒绝。
- 文档：README 中英、CHANGELOG 中英、`docs/compatibility.md`、
  `docs/coverage.md`、本检查点。

## 量化收益（`npm run bench -- 1000` 内嵌场景）

200 个子类各自调用继承方法 `speak()`，且仓库里存在两个同名 `speak` 定义
（`Base` 与 `Other`）制造歧义：

| 模式 | calls | ambiguous |
|---|---|---|
| 携带 `classInheritance` | **200** | 0 |
| 清空 `classInheritance` | 0 | **200** |

本仓库自身以 React 函数组件为主、没有类继承声明，因此本仓库的
`callsUnresolved` 不因本批变化（约 1005）；收益在含类继承的真实仓库与
上述受控场景中体现。这一诚实边界如实记录。

## 语义边界

- 不解析完整 AST、不做类型检查：`extends` 提取基于高置信词法模式，
  C#/Kotlin/Swift 的 `:` 语法（易混入接口）暂不处理。
- 继承图同名类歧义时不入表；链上方法多级同名时取最近类（子类覆盖优先）。
- 循环继承由访问集合与深度上限截断，不无限回溯。
- 调用图仍是精度优先：`super` 场景专门关闭本地优先，其余保持既有语义。

## 验证

- 定向：`node --test test/callgraph.test.js` 23/23。
- 全量：`npm test` 877/877（LANG=en）；覆盖率 / lint / typecheck /
  verify:host / verify:wiki / verify:arch / scan:secrets 见最终门禁输出。
- `npm run bench -- 1000`：200/200 继承调用归因断言通过；冷 48ms、
  增量 20ms、RSS 82MiB。

## 回滚

`git revert <commit>`；parser v33 → v32 仅触发调用点与继承声明重新提取，
无数据迁移。
