# 检查点 268：可复现的调用图累计基准报告（v0.292.0）

## 目标

v0.279–v0.291 连续多轮调用图改动把数据留在各自检查点里，`docs/benchmarks.md`
仍停留在 v0.103.0，没有一份可复现的累计对照。本批做工程收敛，不改运行时代码。

## 交付

- 新增 `scripts/bench-report.mjs` 与 `npm run bench:report -- <目录 ...>`：
  - 复用 `bench.mjs 1000` 与 `bench-real.mjs`，提取"说明行 + 表格"块；
  - 汇总 v0.285–v0.291 里程碑趋势（来自检查点，跨机器仅作趋势参考）；
  - 写出 `docs/benchmarks-callgraph.md`，含版本、解析器版本、生成命令、
    历史表、当前合成基准、当前真实仓库基准与语义边界。
  - 报告不含时间戳；耗时明确标注为机器相关、逐次波动，结论看计数。
- 新增 `test/bench-report.test.js`（2 例）：输出块提取、报告结构与无时间戳断言。
- 文档：README 中英、CHANGELOG 中英、`docs/benchmarks.md` 交叉链接、
  `docs/coverage.md`、本检查点。

## 当前报告要点

- AITester `callsUnresolved` 趋势：40,964（v0.285）→ 40,550（v0.286）→
  18,073（v0.287）→ 18,071（v0.288）→ 8,460（v0.290）→ 7,050（v0.291）。
- skillspector：8,283 → 8,279 → 4,824 → 3,034 → 2,779。
- 当前复测的四组合成断言（继承、导入绑定、Python 分流、barrel）全部通过
  （各 200/200），真实仓库三组对照由报告原样保留。
- 报告中的毫秒数只用于发现数量级回归，不作为跨机器比较依据。

## 语义边界

- 纯 dev 脚本与文档：不改索引 schema（v8）、解析器版本（v39）或运行时代码。
- 历史表来自人工记录，跨版本/跨运行时刻，不能当作受控实验；受控对比请用
  同一轮 `bench:report` 输出的"当前复测"部分。
- 报告由脚本覆盖写入，请勿手工编辑。

## 验证

- 定向：`node --test test/bench-report.test.js` 2/2。
- 全量：`npm test` 902/902（LANG=en 与 zh）；覆盖率 / lint / typecheck /
  verify:host / verify:wiki / verify:arch / scan:secrets 见最终门禁输出。
- 实际执行 `npm run bench:report -- <三个真实仓库>`，成功生成
  `docs/benchmarks-callgraph.md`。

## 回滚

`git revert <commit>`；删除脚本、测试、报告与文档链接即可，无索引或数据迁移。
