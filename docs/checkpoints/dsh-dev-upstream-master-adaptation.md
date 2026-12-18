# 检查点：develop 对齐开发版 dsh upstream/master（0.432.0-dev）

- 日期：2026-12-18
- 分支：`develop`（开发版适配分支，v0.432.0-dev）
- 目标：在 `main` 锁定稳定版基线 `dsh-v0.3.0-rc.4` 的基础上，核对开发版 dsh
  `upstream/master` HEAD（`9e7a095561`，2026-12-17，rc.4 之后提交）并完成开发版适配登记。

## 上游差异（rc.4 → upstream/master）

- 破坏性提交：`424d1ab3a9 feat(im)!`（Thread-as-Chat、统一 `im/resolve-chat`、
  `im/send-markdown` + `im/publish` 出站流水线）——插件不消费 im 子系统，免疫。
- 服务图：新增 `ctx.execHostPolicy`；移除 `ctx.toolExecHosts`、`ctx.workflowEngine`；
  `ctx.execHostOption` 描述改为执行宿主文件夹工作区——插件不消费，免疫。
- 消费接缝复核：
  - `ctx.workingDirectory`：新增 `setHost` 与 `set(..., host?)`，`get(session)` 不变；
    插件仅经 `cwdOf` 调用 `get()`。
  - `ctx.tools`：`register(tool)` 与 `assertToolDefinition` 不变；工具参数关键字
    `type`/`enum`/`items`/`description` 均在支持子集内。
  - `ctx.subagents`：`startActivation` 字段不变（仅 `cwd` 文档补充执行宿主语义）。
  - `ctx.fs`：零变更。
  - 客户端：`ctx.slots.register/inject`、`ctx.locale`、`ctx.uiWorkspace.startSession`、
    `ctx.workspaces.list`（`WorkspaceView` 字段不变）、`ctx.remote.workspaceFiles.read/list`
    均不变；`sidebar.panellist` 与 `main` 槽位声明/props 不变；`dsh.client` 解析迁移到
    `protocol.ts` 但校验语义不变；React 仍由 `dsh-client-ui-react` 提供 19.3.1。
  - 主题令牌：`verify-host-tokens --git-ref upstream/master` PASS。

## 改动

- `UPSTREAM-BREAKING.md`：新增 UB-018～UB-022（im Thread-as-Chat、exec-host 服务图、
  workingDirectory host 扩展、tools 注释重构、客户端模块解析迁移与 UI 增量），
  22 条全部已解决。
- `CHANGELOG.md` / `CHANGELOG.zh-CN.md`：更新 `0.432.0-dev` 条目，记录
  `upstream/master` HEAD 复核结果。
- 无运行时代码改动（所有消费接缝保持兼容）。

## 验证

- `npm test`（1763/1763）、`npm run lint`、`npm run typecheck`、`npm run coverage:check`、
  `npm run scan:secrets`、`npm run verify:arch`、`npm run verify:bench`、
  `npm run verify:wiki`、`npm run verify:host`、`node scripts/verify-branches.mjs --strict`、
  `node scripts/verify-host-tokens.mjs --git-ref upstream/master`。

## 后续

- 持续在 `develop` 上跟踪 `upstream/master`；出现新的 `!:` 提交或消费接缝变化时，
  追加 UB 条目并按需提交适配 commit（`local:` 前缀）。
- `main` 保持锁定稳定版 `dsh-v0.3.0-rc.4`；待上游发布新正式版本或新 rc 后再发起
  基线升级。
