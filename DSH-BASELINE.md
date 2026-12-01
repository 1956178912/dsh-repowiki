# DSH 基线锚点（稳定版锁定的 dsh 版本）

> **角色**：这是"本项目稳定版当前锁定的 dsh 版本"的**唯一事实来源**。
> 稳定版（`stable` 分支）的所有兼容性断言、CI 门禁与发版流程都以本文件为准。
> 修改本文件 = 发起一次稳定版基线升级，须按 [docs/upstream-sync.md](docs/upstream-sync.md) 流程经全量 CI 后合入。
>
> **定义提醒**（§2）：锁定的版本是 **dsh 官方 README / CHANGELOG / release 页面标注的最新正式版本**，
> 不是 `upstream-mirror` 分支的 HEAD。

## 当前锁定

| 字段 | 值 |
|---|---|
| dsh 版本号 | `0.2.2-rc.5` |
| 锁定类型 | **预览版锁定**（dsh 至今未发布无预发布后缀的正式版本；按 §2 规则显式记录） |
| 对应 tag | `dsh-v0.2.2-rc.5`（`9c2670d3bce5275e0d1610272958121af87787bb`） |
| 官方 release 页面 | https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.2.2-rc.5 |
| 该版本 capability-seams 文档 | https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/docs/capability-seams.md |
| 该版本工具子系统文档 | https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/docs/subsystems/tools.zh.md |
| 本项目兼容性约束 | `package.json` → `engines.dsh: ">=0.2.2-rc.5"` |
| 运行实况佐证 | 本机桌面应用 `DeepSeek Harness.app` 版本 `0.2.2-rc.5`（2026-11-18 构建）；插件方案评审（`方案评审与修订版-v1.md`）亦基于该版本核验 |

## 锁定理由

1. dsh 的全部 git tag 均带预发布后缀（alpha/rc），不存在"最新正式版本"；按 §2 的例外规则，本基线以**最新 rc**为锁定对象并显式标注为预览版锁定。
2. `0.2.2-rc.5` 是**本项目实际运行并验证过的宿主版本**（`engines.dsh` 下限 + 本机桌面应用实况），锁定它即为"测试过的最后一个版本"，而非盲目跟随上游。
3. 上游 `master`（`upstream-mirror`）已有 3,498 个新提交并含 20 个 `!` 破坏性提交，这些**不进稳定版**，仅由 `develop` 分支按 [UPSTREAM-BREAKING.md](UPSTREAM-BREAKING.md) 追踪适配。

## 升级判据

只有当以下条件**同时**满足时才更新本文件（§2）：

1. dsh 发布了更新的正式版本（或本文件改判锁定的新 rc），且在 [官方 release 页面](https://github.com/deepseek-ai/deepseek-harness/releases) 可见；
2. 人工确认该版本号与对应 tag/commit；
3. `develop` 已完成该版本的破坏性适配（`UPSTREAM-BREAKING.md` 相关条目状态为"已解决"或"expected-fail 且有跟踪 issue"）。

升级提交使用 `local:` 前缀，并通过 stable 的全量 CI（§7 验收 Gate）。

## 历史记录

| 日期 | 动作 | 版本 | 备注 |
|---|---|---|---|
| 2026-12-01 | 初始锁定 | `0.2.2-rc.5` | 双分支模型建立（docs/upstream-sync.md） |
