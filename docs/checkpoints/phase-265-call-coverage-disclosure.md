# 检查点 265：调用覆盖统计的状态与面板披露（v0.289.0）

## 目标

前四批把调用图从零做到精度优先、按语言分流与 barrel 感知，但
`repowiki-status` 与 Repo Wiki 面板都没有展示 `callsExternal` /
`callsAmbiguous` / `callsUnresolved` / `callsTruncated`：工程收益对用户不可见。
本批把索引里已有的统计以有界、诚实的方式披露出来，不改索引格式。

## 交付

- `src/tool-status.js`
  - 输出契约新增 `index.callGraph`：`available`、`calls`、`external`、
    `ambiguous`、`unresolved`、`truncated`；旧索引缺 `stats.calls` 时
    `available=false`、计数为 0。
  - 渲染新增 `Call graph:` 行：可用时列出归因/外部/歧义/未解析并标注
    `(truncated)`；不可用时输出 "not available in this index (rebuild to populate)"。
- `client.js`：双语统计行新增 `statCalls` / `statCallsTruncated` /
  `statCallsUnavailable` / `statCallsHint`；单库概览显示同一组计数，tooltip
  解释 external 是"正确不建边"、ambiguous 是"不猜测"、unresolved 是真实缺口。
- 测试 +1（DOM 有统计路径）+ 既有测试新增断言：JSON 契约、文本渲染、
  面板"有统计/不可用"两态。
- 文档：README 中英（含 status 工具行）、CHANGELOG 中英、
  `docs/compatibility.md` 升级检查清单第 6 条、`docs/coverage.md`、本检查点。

## 语义边界

- 只读展示：`calls` 是全库上限内的归因边数，`external`/`ambiguous`/
  `unresolved` 是调用点计数，二者不可直接相加；tooltip 明确各字段含义。
- 旧索引（无 `stats.calls`）显式标记不可用，不把 0 显示成"覆盖完美"。
- 未改变 `index.json` schema（v8）与解析器版本；无需重建索引即可显示已有统计。
- 面板统计行仍是有界文本，未新增网络请求或读取额外资产。

## 验证

- 定向：`node --test test/status.test.js test/client-dom.test.js` 49/49。
- 全量：`npm test` 894/894（LANG=en 与 zh）；覆盖率 / lint / typecheck /
  verify:host / verify:wiki / verify:arch / scan:secrets 见最终门禁输出。
- 面板 DOM 回归覆盖统计可用（注入带 `calls*` 的索引）与不可用（语料旧索引）
  两条路径。

## 回滚

`git revert <commit>`；仅改动输出契约与展示，无索引或数据迁移。下游若依赖
`index.callGraph` 字段，回退后该字段消失，需同步回退消费方。
