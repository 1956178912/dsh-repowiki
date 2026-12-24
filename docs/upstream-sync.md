# dsh 上游同步与双分支工作流

> 本文件定义本项目（dsh-repowiki，DSH 插件）相对 [deepseek-ai/deepseek-harness](https://github.com/deepseek-ai/deepseek-harness)（下称 dsh）的双分支维护模型。
> 基线事实来源：[DSH-BASELINE.md](../DSH-BASELINE.md)。破坏性登记：[UPSTREAM-BREAKING.md](../UPSTREAM-BREAKING.md)。

## 1. 术语与总览

| 分支 | 基线 | 内容 | CI 要求 |
|---|---|---|---|
| `main` | DSH-BASELINE.md 锁定的 dsh 版本 + 本项目迭代 | 稳定版适配分支（默认分支），生产可用 | 全绿 |
| `develop` | `main` 最新 + 上游破坏性适配层 | 开发版适配分支，前瞻适配 | 核心构建必须通过；破坏性相关测试允许 `expected-fail`（`test.todo` + 引用 UB 编号） |

版本关系（§5 精确定义）：`main` 为 `vX.Y` 时，`develop` 标记 `vX.(Y+1)-dev`，基线 = `main` 最新提交 + 针对 dsh 上游的适配层；
`main` 发版 `vX.(Y+1)` 后，`develop` 滚动为 `vX.(Y+2)-dev` 并基于新 `main` 重建/合并，已被 `main` 吸收的适配不再保留。

仓库只保留这两个分支：不设本地镜像分支与冻结快照分支；上游通过 `upstream` 远程的 tag 与 `upstream/master` 远端跟踪引用读取。

## 2. "dsh 最新文档版本"的操作化定义

锁定的不是 `upstream/master` 的 HEAD，而是：

1. dsh 官方 README / CHANGELOG / release 页面标注的最新**正式**版本号（不含 pre-release，除非 DSH-BASELINE.md 显式记录为"预览版锁定"）；
2. 该版本号对应的 tag/commit，写入 DSH-BASELINE.md 作为基线锚点；
3. 基线升级由流程决定，不自动跟随 `upstream/master` 的每次提交；只有当确认 dsh 发布了更新的正式（或改判的预览）版本时，才更新 DSH-BASELINE.md 并发起 `main` 基线升级。

**当前状态**（2026-12-24）：dsh 全部 tag 均为预发布（alpha/rc），故 DSH-BASELINE.md 以"预览版锁定"锁定上游最新 rc `0.3.0-rc.5`（源码级契约/令牌校验通过）；
更新的 `dsh-v0.4.0-alpha.1`（`upstream/master` HEAD）属 0.4.0 alpha 线且含破坏性改动，由 `develop` 前瞻适配。
本机桌面应用实装 `0.3.0-rc.2`（React 19.3.1），`engines.dsh >=0.3.0-rc.2` 作为实测下界并覆盖锁定版本。

## 3. 仓库与远程

- `origin` → 本项目仓库（`1956178912/dsh-repowiki`），默认分支 `main`；
- `upstream` → `https://github.com/deepseek-ai/deepseek-harness.git`；
- 上游版本经 `git fetch upstream --tags` 与 `git fetch upstream master:refs/remotes/upstream/master` 读取，**不建立**本地镜像分支。

## 4. 破坏性检测（§6）

每次同步上游前运行：

```bash
node scripts/upstream-diff.mjs            # 锁定版本 → upstream/master（人类可读）
node scripts/upstream-diff.mjs --json     # 机器可读（生成 UPSTREAM-BREAKING.md 草稿）
node scripts/upstream-diff.mjs --from dsh-v0.2.1-rc.5 --to upstream/master
```

检测维度：
1. **核心包公共导出差异**：`packages/{core,llm,sdk,bundle,host,sandbox,subagent,skill,tools}/<pkg>` 的嵌套包增删、版本变化、入口 `export` 名增删与函数参数文本变化（`--groups` 可配置）；
2. **seam 服务图差异**：`docs/capability-seams.md` 中 `ctx.*` 服务节点的增删与描述变化（Cordis 插件注册/生命周期等 seam 的契约边界——服务图中的服务增删是 seam 变化的最小可检单元）；
3. **seam 契约文档差异**：`docs/capability-seams*` 与 `docs/subsystems/*` 的文件级变动清单（tools 子系统文档承载 ctx.tools.register 契约，sandbox 承载执行语义）；
4. **breaking 条目**：`from..to` 之间约定式提交的 `!:` 标记清单。

结果按"变更点 → 受影响的本项目模块 → 适配方案 → 状态"登记进 [UPSTREAM-BREAKING.md](../UPSTREAM-BREAKING.md)，条目编号 `UB-NNN` 连续分配、不复用。

> 检测是**契约级近似**：本项目零构建期依赖（`src/types.d.ts` 手模最小 seam），因此检测关注包导出与 seam 文档，而非完整类型图。
> 导出签名比较只覆盖入口文件中函数声明的参数文本（结构性近似），类型级差异需人工审读 seam 文档（见 UB-010 类条目）。

**第三杠杆：`!` 提交的文档级裁决**。上游每个 `!:` 破坏性提交多半配一份
`docs/upgrade-guide/<版本>/<主题>/guide.md`（迁移清单式）；对零依赖插件，先逐条
比对迁移清单与本项目实际 API 用法，常无一项适用即可判"已解决（文档级验证）"，
无需安装新宿主：
- UB-001（tool-registry-roots 指南八项迁移清单 ↔ 本插件仅用无选项 `register`）
- UB-002（ui-renderer README：渲染根为渲染器内部设施，"components need no wrapper
  or extra props"）
- UB-003（bundle-row-package-selection 指南：profile 自身 patch 行 + 未声明依赖
  的行 unchanged）

文档级裁决与源码级（`verify-host-tokens --git-ref`）、架构免疫（零构建依赖）合称
**三重免机验证**——只有三者都不能覆盖的条目才需要宿主实机。

## 5. commit 规范

- 本地修改（适配层、基线升级、治理文件）以独立 commit 提交，统一 **`local:` 前缀**；适配 commit 的 message 引用 UPSTREAM-BREAKING.md 条目编号，例如：
  `local: 适配 UB-001 …`
- 例行迭代（功能/重构/测试）沿用 Conventional Commits（中文描述，无 AI 署名，见根目录 AGENTS.md）。
- 发版 tag（`vX.Y.Z`）为人工操作。

## 6. 验收 Gate（§7）

```bash
# 稳定版可发版（在 main 上）
npm run typecheck && npm test && npm run lint && npm run coverage:check \
  && npm run scan:secrets && npm run verify:arch && npm run verify:bench && npm run verify:wiki \
  && npm audit --audit-level=high && node scripts/verify-host-tokens.mjs

# 开发版可提交同步（在 develop 上）
node scripts/verify-branches.mjs --strict   # UPSTREAM-BREAKING 全部 已解决/expected-fail
npm run typecheck && npm test && npm run lint   # 核心构建（破坏性相关测试 test.todo 引用 UB 编号）

# 双版本一致性检查（发版后）
node scripts/verify-branches.mjs            # 版本关系/基线/残留适配（告警不阻塞）
```

`verify-branches.mjs` 断言：
1. 双分支存在：`main` / `develop`；
2. DSH-BASELINE.md 可解析（版本/tag/commit）且 `main` 的 `engines.dsh` 下界覆盖锁定版本（含预发布比较）；
3. develop 版本号 = main 下一小版本 + `-dev`；
4. develop 包含 main 最新提交（基于 main 重建/合并）；
5. UPSTREAM-BREAKING.md 条目状态合法；
6. 无"已被稳定版吸收的旧适配 commit"（develop 上引用已解决 UB 条目的 `local:` 提交且未入 main → 告警）。

## 7. 稳定版基线升级流程

1. 确认 dsh 发布新正式（或改判预览）版本，更新 DSH-BASELINE.md（版本号 + tag + commit + 官方链接）；
2. 直接提交基线升级到 `main`（`local:` 前缀），列出对应 UPSTREAM-BREAKING 条目；
3. `main` 全量 CI 通过后合入；`develop` 中相关条目状态改为"已解决"；
4. 下一次 `main` 发版时，`develop` 基于新 `main` 重建（§6 吸收规则）。

## 8. 已建立的现状（2026-12-24 基线升级）

- 双分支：`main`（稳定版适配分支，默认分支）+ `develop`（开发版适配分支，`0.432.0-dev`）；
- 已移除多余分支：历史 `main` 线、`release/vX.Y` 冻结快照、`upstream-mirror` 镜像；上游改用 `upstream` 远程的 tag 与 `upstream/master` 远端跟踪引用；
- 基线锁定 `0.3.0-rc.5`（预览版锁定；本机实测 `0.3.0-rc.2` + React 19.3.1）；
- UPSTREAM-BREAKING.md 随 `develop` 维护，追踪至 `dsh-v0.4.0-alpha.1`，条目状态全部已解决。
