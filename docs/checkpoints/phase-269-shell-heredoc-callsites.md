# 检查点 269：Shell heredoc 调用点屏蔽（v0.293.0）

## 目标

AITester 剩余的未解析调用里约 2,300 条来自 Shell 文件。逐名分析发现它们
并不是 Shell 命令，而是 `python3 - <<'PY' … PY` heredoc 中内嵌的 Python
代码（`append`、`Path`、`print`、`len` 等）。调用点提取的 `maskSources`
只处理引号/注释，不识别 heredoc，因此把整段内嵌代码当成了 Shell 调用。
本批修复提取层，而不是继续给统计加白名单。

## 交付

- `src/callgraph.js`
  - `extractCallSites(text, symbols, lang)` 在 `lang === 'shell'` 时改用
    `shellScan`（来自 `src/symbols.js`，已用于 Shell 符号/依赖提取）的
    `masked` 行：heredoc 内容、引号内容与 `#` 注释整段屏蔽。
  - 非 Shell 语言继续使用原 `maskSources`，无行为变化。
- `src/schema.js` 解析器 v39 → v40（旧 callSites 缓存需重提取；schema 仍 v8）。
- 测试 +1：heredoc 内嵌 Python 不产生调用点、heredoc 外 `helper()` 保留、
  JS 非回归。
- `scripts/bench-report.mjs`：历史里程碑补 v0.292/v0.293 两行；重新生成
  `docs/benchmarks-callgraph.md`。
- 文档：README 中英、CHANGELOG 中英、`docs/compatibility.md`、
  `docs/coverage.md`、本检查点。

## 真实仓库量化（`node scripts/bench-real.mjs …`）

| repo | unresolved (v0.292.0) | unresolved (v0.293.0) | external (v0.292.0) | external (v0.293.0) |
|---|---|---|---|---|
| AITester | 7,050 | **4,783** | 37,341 | 37,425 |
| skillspector | 2,779 | 2,779 | 6,503 | 6,503 |
| dsh-repowiki | 1,023 | 1,025 | 10,075 | 10,106 |

AITester 下降 2,267 条，与"shell 内嵌调用"规模吻合；skillspector 唯一的
Shell 文件没有 heredoc，故不变。calls 仍受 20,000 全库上限约束。

## 语义边界

- 只屏蔽 heredoc **内容**；`<<'EOF'` 声明行本身保留，heredoc 之后的真实
  Shell 调用继续提取。
- 使用与符号提取相同的 `shellScan`，引号跨行、`<<-` 制表符缩进等语义一致。
- 非 Shell 语言完全不受影响；`maskSources` 仍是它们的唯一遮蔽器。
- 不改变调用边建边规则，不改变 schema；仅减少虚假调用点。

## 验证

- 定向：`node --test test/callgraph.test.js` 46/46。
- 全量：`npm test` 903/903（LANG=en 与 zh）；覆盖率 / lint / typecheck /
  verify:host / verify:wiki / verify:arch / scan:secrets 见最终门禁输出。
- `npm run bench:report` 重新生成报告，含 v0.293.0 里程碑与当前真实仓库表。

## 回滚

`git revert <commit>`；解析器 v40 → v39 仅触发调用点重提取，无数据迁移。
