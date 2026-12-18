# 检查点：dsh 0.3.0-rc.4 适配与两分支收敛（v0.431.0）

- 日期：2026-12-18
- 版本：v0.431.0
- 目标：项目适配最新 DeepSeek Harness（上游最新 tag `dsh-v0.3.0-rc.4`，本机桌面应用 `0.3.0-rc.2`），同时把分支模型收敛为 `main`（稳定版适配，默认）+ `develop`（开发版适配）。

## 契约核查结论（0.2.2-rc.5 → 0.3.0-rc.4）

- 主题令牌：`verify-host-tokens` 在本机 app.asar（0.3.0-rc.2）与
  `--git-ref dsh-v0.3.0-rc.4` 均通过（16 个引用令牌全部存在，alias 令牌带深色重定义）。
- 宿主 API：`ctx.tools.register(tool)` 签名不变（选项对象已移除，本插件本就只传 tool）；
  `ctx.subagents.startActivation` 的 provider/label/name/signal/delivery/prompt/parent/outputSchema
  字段全部保留；`ctx.fs` 方法签名不变；`ctx.workingDirectory.get(session)` 语义不变；
  客户端 `ctx.slots.register/inject`、`ctx.locale.register/bind`、`ctx.remote.workspaceFiles.read/list`、
  `ctx.uiWorkspace.startSession`、`ctx.workspaces.list` 均无破坏性变化；`dsh.client` / `dsh.bundle`
  清单字段不变。
- 唯一实测失配：宿主 0.3.0 改用 React 19.3.1，并由 `immediately` row
  `dsh-client-ui-react` 的 `lib/client.react*.js` 提供（不再内嵌在 `dsh-web-frontend`）；
  项目 devDeps 仍为 React 18.3.1，`react-parity` 测试失败。

## 改动

- `package.json` / `package-lock.json`：版本 `0.431.0`；`engines.dsh >=0.3.0-rc.2`；
  `react` / `react-dom` devDeps `^19.3.1`。
- `test/react-parity.test.js`：优先从 `dsh-client-ui-react/lib/client.react*.js` 提取
  `exports.version`，旧宿主回退 `dsh-web-frontend` bundle 扫描。
- `DSH-BASELINE.md`：锁定 `0.3.0-rc.4`（tag `dsh-v0.3.0-rc.4`，commit
  `22a53e17f6b4c38096bfa655da76c46f2f9887b3`）；记录本机 0.3.0-rc.2 实测。
- `docs/upstream-sync.md`：改为两分支模型（`main` 稳定版适配 / `develop` 开发版适配），
  移除 `upstream-mirror` 与 `release/vX.Y` 快照说明；上游改用 `upstream` tag 与
  `upstream/master` 远端跟踪引用。
- `scripts/verify-branches.mjs`：检查 `main` / `develop` 双分支；`engines.dsh` 下界覆盖
  锁定版本改用预发布感知的版本键比较；移除 release 快照分支检查；新增
  `develop` 包含 `main` 最新提交检查。
- `scripts/upstream-diff.mjs`：默认 `--to` 改为 `upstream/master`。
- `.github/workflows/tests.yml`：触发分支改为 `[main, develop]`；移除 `mirror-build` job
  与 `upstream-mirror` 条件；dual-branch job 改抓 `upstream/master` 远端跟踪引用。
- `test/dual-branch.test.js` / `test/verify-host-tokens.test.js`：显式使用历史 ref
  `dsh-v0.2.2-rc.5 → upstream/master` 与锁定 tag `dsh-v0.3.0-rc.4`。
- 文档：`docs/compatibility.md`、`docs/coverage.md`、`README*.md`、中英文 `CHANGELOG`。

## 分支整理

- `main`：稳定版适配分支（默认分支），承载本次 v0.431.0 适配；
- `develop`：开发版适配分支，基于 `main` 重建，版本 `0.432.0-dev`，保留并更新
  `UPSTREAM-BREAKING.md`；
- 删除本地与 `origin` 的 `stable`、`release/v0.353`、`release/v0.354`、`upstream-mirror`。

## 验证

- 见本批最终门禁输出：`npm test`、`npm run lint`、`npm run typecheck`、
  `npm run coverage:check`、`npm run scan:secrets`、`npm run verify:arch`、
  `npm run verify:bench`、`npm run verify:wiki`、`npm audit --audit-level=high`、
  `npm run verify:host`、`node scripts/verify-branches.mjs`。

## 风险与后续

- 本机桌面应用为 0.3.0-rc.2，上游最新为 0.3.0-rc.4；rc.4 为源码级校验，待本机应用
  升级到 rc.4 后再补一次 asar 实测（`npm run verify:host` + 会话冒烟）。
- `develop` 重建丢弃旧 0.355.0-dev 分叉历史（旧提交可通过 reflog 找回）；
  `UPSTREAM-BREAKING.md` 内容已迁移并按 0.3.0-rc.4 基线更新。
