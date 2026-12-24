# 检查点：dsh 0.3.0-rc.5 基线升级与 0.4.0-alpha.1 开发版适配

- 日期：2026-12-24
- 分支：`main`（基线升级 `aba54deaf`）+ `develop`（合并基线并适配 `0.4.0-alpha.1`）
- 目标：适配上游两个新版本——稳定版锁定最新 rc `dsh-v0.3.0-rc.5`，开发版前瞻适配最新 tag `dsh-v0.4.0-alpha.1`（`upstream/master` HEAD `e018ed8b99`）。

## 上游差异核查

- `dsh-v0.3.0-rc.4 → dsh-v0.3.0-rc.5`：0 条 `!:` 提交、0 条 seam 契约文档或服务图差异，仅 61 处包版本号升级；`verify-host-tokens --git-ref dsh-v0.3.0-rc.5` PASS。
- `9e7a095561 → dsh-v0.4.0-alpha.1`：11 条 `!:` 提交、65 条包差异（含 `@deepseek-ai/dsh-agent-tool-presentation` 移除、`@deepseek-ai/dsh-auxiliary-model` 新增）、服务图新增 `ctx.worktreeUi`/`ctx.auxiliaryModel`、48 份 seam 文档修订。
- 唯一实质破坏：`399599ae82 refactor(subagent)!` 移除 `SubagentStartRequest.outputSchema`、`SubagentResult.structured` 与 `structured_output` 工具，改由最终助手输出 `output` + `stopReason` + `diagnostic` 交付结果；本插件 `src/spawn.js` 正依赖该协议。官方迁移指南：`docs/upgrade-guide/v0.3.0-rc.4/subagent-results/guide.md`。
- 其余 10 条 `!:` 提交（compaction 策略、agent factory/request-finish、`agentCarrier` 与 `parentAgentOptionsForDelegation` 导出移除等）：插件零构建期 dsh 依赖、不消费相关 seam，架构免疫；主题令牌 `verify-host-tokens --git-ref dsh-v0.4.0-alpha.1` PASS。

## 改动

- `main`（`aba54deaf`）：`DSH-BASELINE.md` 锁定 `0.3.0-rc.5`（`42235f1263a2e7bd2e07617d27f498dcbb77a261`），同步 `docs/upstream-sync.md`、`docs/compatibility.md`。
- `develop`（合并 `main` 后）：
  - `src/spawn.js`：`startActivation` 不再传 `outputSchema`；新增 `parseSubagentJson` 从 `output` 文本块解析 JSON（校验 `stopReason`、剥离可选 ` ```json ` 围栏、拒绝数组/非法 JSON），兼容旧宿主 `structured` 返回。
  - `src/card-schema.js` / `src/prompts.js`：卡片与 Wiki 的 JSON Schema 改由 prompt 序列化下发，作为单一契约来源。
  - `src/tool-extract.js` / `src/tool-generate.js` / `src/render.js` / `src/types.d.ts`：移除 `outputSchema` 实参并同步注释与类型说明。
  - `test/spawn.test.js` / `test/tool-llm.test.js` / `test/prompts.test.js`：更新契约断言并补齐 JSON 解析边界用例。
  - `UPSTREAM-BREAKING.md`：新增 UB-023（代码/测试适配）与 UB-024（架构免疫），24 条全部已解决；同步 `CHANGELOG*`、`README*`、`docs/coverage.md`、`docs/adr/0003-spawn子代理与模型路由.md`。

## 验证

- `main` 全量 Gate：typecheck / test / lint / coverage:check（99.89% 行、92.95% 分支）/ scan:secrets / verify:arch / verify:bench / verify:wiki / verify-host-tokens（rc.5 与本机 asar）/ verify-branches / npm audit --audit-level=high 全部通过（1 条 low 级别提示不阻塞）。
- `develop` 核心 Gate + 一致性：typecheck / lint / test（1766/1766）/ coverage:check（99.89% 行、92.99% 分支）/ scan:secrets / verify-branches --strict（24 条全部 pass）/ verify-host-tokens --git-ref dsh-v0.4.0-alpha.1 / verify:arch / verify:bench / verify:wiki 全部通过。

## 后续

- 本机桌面应用仍为 `0.3.0-rc.2`，`engines.dsh >=0.3.0-rc.2` 下界保持不变；新协议路径未在 `0.4.0-alpha.1` 实机宿主中跑过 extract/generate 冒烟，升级本机应用后应补一次端到端冒烟。
- `develop` 的适配 commit 待 `main` 下一次发版时吸收；当前 `verify-branches` 对 develop 独有适配提交的残留告警属预期。
