# 提案：多段 receiver 的调用归因（parser 待定）

## 背景

调用点提取的正则只捕获**末级**限定符：

```
path.posix.dirname(x)   → receiver='posix', name='dirname'
mock.patch.object(f, k) → receiver='patch', name='object'
tile.props.onClick()    → receiver='props',  name='onClick'
```

归因链上以此为键做的一切（`receiverOrigins` 的来源查询、`isExternalCall`
的模块/框架表、`narrowByParent` 的 this/super/self 匹配）都只看到末级，
于是两类失真并存：

- **误判为召回缺口**：`path.posix.dirname()` 的末级 `posix` 不在外部表，
  但根 `path` 在 `EXTERNAL_RECEIVERS`；`sys.stdout.reconfigure()`、
  `concurrent.futures.ThreadPoolExecutor()` 同理（v0.307 的分流有一部分
  其实是被这个限制挡住的）。
- **来源证据错位**：`receiverOrigins` 按 `posix` 查不到 `path` 的绑定
  （真实绑定在根名上），可证的 receiver 失去证明。

## 量化（v0.308 基线，诊断脚本扫描调用点所在行）

| 语料 | 多段 receiver 未解析站点 | 占 unresolved | 示例 |
|---|---|---|---|
| dsh-repowiki（自） | 68 / 322 | 21% | `window.__ModuleLoader__.load`、`process.hrtime.bigint`、`entry.score.toFixed` |
| AITester | 83 / 557 | 15% | `concurrent.futures.as_completed`、`helpers.logger.addFilter`、`sys.stdout.reconfigure` |
| skillspector | 16 / 227 | 7% | `sys.stdout.write`、`self._condition.wait` |

其中**约半数可解决**（根名命中外部表或可证导入绑定）；另一半根名是
局部变量（`entry`、`self._condition`），属词法归因的固有边界，保持
unresolved 才诚实。

## 选项

- **A. `receiver` 字段改为完整链**（`path.posix`）：语义最直接，但消费方
  全改（receiverOrigins 的 Map 键、`self`/`this` 匹配、框架表的
  `mark`/`patch` 判定、面板展示），且 schema v10 破坏读取兼容（旧索引
  的 `receiver` 是单段），风险高。
- **B. 新增可选 `receiverChain` 字段**（推荐）：`receiver` 保持末级不变
  （schema v9 兼容、`mark`/`self` 语义不变），多段时额外记录完整链
  `path.posix`、`mock.patch`。归因侧在**无末级证据**时降级到链：
  - `receiverOrigins` 查链根（`path`）的绑定；
  - `isExternalCall` 查链根是否命中模块/框架表；
  - `narrowByParent` 不受影响（多段链不可能是 this/super/self）。
  schema 升 v10，读写兼容（旧索引缺字段时按现有语义运行）。

## 影响面（选项 B）

- 提取：`src/callgraph.js` `extractCalls` 的调用点正则与 `receiverTypes`
- schema：`INDEX_SCHEMA_VERSION` 9→10 + `INDEX_COMPATIBLE_VERSIONS` 加 9
- 归因：`buildCallEdges` 的 externalBinding / receiverOrigins 查询、
  `isExternalCall` 的框架/模块判定
- 文档：compatibility.md（schema 行 + 解析器行）、coverage.md、CHANGELOG
- 测试：receiver 相关断言大多不变（字段是可选的），新增多段用例

## 回滚

字段可选 + 版本兼容读取：删除 `receiverChain` 写入与三处降级查询即可
回到 v0.308 行为；已写出的 v10 索引读取方按兼容集处理。

## 状态

已实施（v0.309.0，schema v10 + 解析器 v52）：`path.posix.dirname` 一类形态在 v0.307–v0.308 的
基准里仍计入 unresolved（诚实口径），v0.309 已按选项 B 实施并验证。
