# DSH 基线锚点（稳定版锁定的 dsh 版本）

> **角色**：这是"本项目稳定版当前锁定的 dsh 版本"的**唯一事实来源**。
> 稳定版适配分支（`main`，默认分支）的所有兼容性断言、CI 门禁与发版流程都以本文件为准。
> 修改本文件 = 发起一次稳定版基线升级，须按 [docs/upstream-sync.md](docs/upstream-sync.md) 流程经全量 CI 后合入。
>
> **定义提醒**（§2）：锁定的版本是 **dsh 官方 README / CHANGELOG / release 页面标注的最新正式版本**，
> 不是 `upstream/master` 的 HEAD。

## 当前锁定

| 字段 | 值 |
|---|---|
| dsh 版本号 | `0.3.0-rc.5` |
| 锁定类型 | **预览版锁定**（dsh 至今未发布无预发布后缀的正式版本；按 §2 规则显式记录） |
| 对应 tag | `dsh-v0.3.0-rc.5`（`42235f1263a2e7bd2e07617d27f498dcbb77a261`） |
| 官方 release 页面 | https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.3.0-rc.5 |
| 该版本 capability-seams 文档 | https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.5/docs/capability-seams.md |
| 该版本工具子系统文档 | https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.5/docs/subsystems/tools.zh.md |
| 本项目兼容性约束 | `package.json` → `engines.dsh: ">=0.3.0-rc.2"`（下界为本机实测版本，覆盖锁定 rc.5） |
| 运行实况佐证 | 本机桌面应用 `DeepSeek Harness.app` 版本 `0.3.0-rc.2`（React 19.3.1，由 `dsh-client-ui-react` 提供）；上游 `0.3.0-rc.5` 经源码级契约/令牌校验通过 |

## 锁定理由

1. dsh 的全部 git tag 均带预发布后缀（alpha/rc），不存在"最新正式版本"；按 §2 的例外规则，本基线以**最新 rc**为锁定对象并显式标注为预览版锁定。更新的 `dsh-v0.4.0-alpha.1`（`e018ed8b99eca2bef24dcd5299146e4e9ab002c4`）属 0.4.0 alpha 线且含破坏性改动，由 `develop` 分支前瞻适配，不进稳定版基线。
2. `0.3.0-rc.5` 是上游 release 页面最新 rc（对应 tag/commit 已核对）；相对 `0.3.0-rc.4` 零 `!:` 提交、零 seam 契约文档与服务图差异（仅 61 处包版本号升级），主题令牌已通过源码级校验（`verify-host-tokens --git-ref dsh-v0.3.0-rc.5`、`upstream-diff` 契约审查）。
3. 本机桌面应用为同线 `0.3.0-rc.2`（React 19.3.1）；`engines.dsh >=0.3.0-rc.2` 作为实际运行验证过的下界，同时覆盖本机 rc.2 与上游 rc.4。
4. 上游 `master` 的破坏性改动**不进稳定版**，由开发版适配分支（`develop`）按 [UPSTREAM-BREAKING.md](UPSTREAM-BREAKING.md) 追踪适配（两分支模型见 docs/upstream-sync.md）。

## 升级判据

只有当以下条件**同时**满足时才更新本文件（§2）：

1. dsh 发布了更新的正式版本（或本文件改判锁定的新 rc），且在 [官方 release 页面](https://github.com/deepseek-ai/deepseek-harness/releases) 可见；
2. 人工确认该版本号与对应 tag/commit；
3. `develop` 已完成该版本的破坏性适配（`UPSTREAM-BREAKING.md` 相关条目状态为"已解决"或"expected-fail 且有跟踪 issue"）。

升级提交使用 `local:` 前缀，并通过 `main` 的全量 CI（§7 验收 Gate）。

## 历史记录

| 日期 | 动作 | 版本 | 备注 |
|---|---|---|---|
| 2026-12-01 | 初始锁定 | `0.2.2-rc.5` | 双分支模型建立（docs/upstream-sync.md） |
| 2026-12-18 | 基线升级 | `0.3.0-rc.4` | 适配 React 19.3.1 / `dsh-client-ui-react`；两分支收敛为 `main` + `develop` |
| 2026-12-24 | 基线升级 | `0.3.0-rc.5` | 相对 rc.4 零破坏性变更；源码级契约/令牌复检通过；`0.4.0-alpha.1` 由 `develop` 前瞻适配 |
