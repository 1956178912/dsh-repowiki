# 检查点 274：调用爆炸半径与测试收敛（v0.298.0）

## 目标

`repowiki-impact` 已经能回答"谁依赖这个文件/符号"和"变更符号落在哪个调用环里"，
但缺两件直接影响决策的事：

1. **爆炸半径有多宽**：改一个符号会同时动到多少个**不同的函数**的契约？
   已有的 `callSites` 只是调用点条数——同一函数调用 6 次会被读成"影响很大"，
   而真正需要评审的是"有 6 个函数依赖它"还是"1 个函数依赖它"。
2. **影响是不是只落在测试里**：如果所有受影响的依赖方都是测试文件，这次改动
   的验证成本和风险都低得多；此前只有 `affectedTests` 列表，没有"全是测试"
   这一结论。

## 口径（都是可复核的结构事实）

### 调用爆炸半径（`callBlast`）

- 只按**不同的调用方函数**计数，键是 `path#symbol`；
- 模块顶层调用（`fromSymbol` 为空）计入 `sites`，不计入 `callers`；
- 同一函数对同一符号调用多次只算一次调用方，但每次调用点都计入 `sites`；
- 每个符号的明细受 `callersFor` 的单查询上限（20）约束；命中上限时
  `truncated:true`，计数与文本都写成 `≥N` 并标注 `(capped per symbol)`，
  不把封顶的列表当成完整列表；
- 样本按去重后的 `path#symbol` 排序取前 5 条，文本只展示前 3 条。

本仓库索引实测：

| 符号 | 调用方函数 | 调用点 |
|---|---|---|
| `src/assets.js#readIndex` | 9 | 17 |
| `src/impact.js#assessRisk` | 1 | 6 |

`assessRisk` 正是"一个函数调用 6 次"的样本：旧口径会把它读成 6 个调用点，
新口径如实说"只有 1 个调用方函数"。

### 测试收敛（`confinement`）

只判定**受影响的依赖方**（`impact.impacted`），不含变更文件本身：

- `none`：没有依赖方；
- `tests`：依赖方全部是测试文件（`isTestPath` 路径启发式）；
- `production`：依赖方里没有测试文件；
- `mixed`：两者都有。

不含变更文件本身是有意的：改一个产品文件、影响面只在测试里，才是"这次改动
很安全"的结论；把变更文件算进去会让该状态永远不可能出现。

### 风险计分

- `callBlast ≥ 5`（`CALL_BLAST_THRESHOLD`）时，每个调用方函数 +1，上限 20；
  因子文案 `N caller function(s) depend on changed symbol(s) (+P)`；
- `confinement === 'tests'` 且影响面非空时 -10，因子
  `impact confined to test file(s) (-10)`；总分仍钳制在 0–100；
- 低于阈值不点名、不加分，避免"任何符号都有一点分"的噪声。

## 交付

- `src/impact.js`：`classifyImpactConfinement`（纯函数）、`assessRisk` 新增
  `callBlast` / `confinement` 入参与常量 `CALL_BLAST_THRESHOLD`；
- `src/tool-impact.js`：符号作用域计算并输出 `callBlast` /
  `callBlastThreshold` / `confinement`，文本新增爆炸半径行与测试收敛行
  （收敛行对所有作用域生效）；schema 补齐三个字段的说明与 required；
- `test/impact.test.js`：新增 4 例（落点分类、风险因子与减免、真实目录上的
  6 调用方爆炸半径与关闭调用图后的回退、全测试收敛与 mixed 对照）；
- 文档：CHANGELOG 中英、README 中英能力条目、`docs/coverage.md` 防线表、
  `docs/compatibility.md` 升级检查清单第 10 条。

## 不做的事

- 不把 `callBlast` 写进架构基线快照：它是查询侧派生事实，不是仓库结构
  退化，写进基线会让存量仓库一夜多出 regression；
- 不按"调用方文件是否测试"去推断运行时调用：仍是静态调用图；
- 不给 `confinement` 增加"文档/配置"等更多类别：现有四态已能回答"是否只
  波及测试"，再加类别只会让判读变复杂。

## 验证

- `LANG=en npm test` / `LANG=zh npm test`：946 例全绿；
- `npm run coverage:check`：lines 98.81%、branches 89.73%、functions 97.27%
  （阈值 95/85/85）；
- `npm run lint`、`npm run typecheck`、`npm run scan:secrets`：通过；
- `npm run verify:host`、`npm run verify:wiki`、`npm run verify:arch`：通过；
- 解析器版本不变（v42），schema 不变（v8），旧索引无需重建。
