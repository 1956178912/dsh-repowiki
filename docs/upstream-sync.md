# dsh 上游同步与双分支工作流

> 本文件定义本项目（dsh-repowiki，DSH 插件）相对 [deepseek-ai/deepseek-harness](https://github.com/deepseek-ai/deepseek-harness)（下称 dsh）的双分支维护模型。
> 基线事实来源：[DSH-BASELINE.md](../DSH-BASELINE.md)。破坏性登记：[UPSTREAM-BREAKING.md](../UPSTREAM-BREAKING.md)。

## 1. 术语与总览

| 分支 | 基线 | 内容 | CI 要求 |
|---|---|---|---|
| `stable` | DSH-BASELINE.md 锁定的 dsh 版本 + 本项目迭代 | 生产可用 | 全绿；禁止直接 push（走 PR） |
| `develop` | 最近 `release/vX.Y` 快照 + 针对 dsh 破坏性改动的适配层 | 前瞻适配 | 核心构建必须通过；破坏性相关测试允许 `expected-fail`（`test.todo` + 引用 UB 编号） |
| `upstream-mirror` | upstream（dsh `master`）默认分支 | 纯净只读镜像（无本地修改） | 仅验证可构建（结构校验） |
| `release/vX.Y` | 从 stable 切出的冻结快照 | 不可再改 | — |
| `main` | 历史默认分支 | origin 默认分支兼容保留；新生产流以 `stable` 为准 | 与 stable 同 |

版本关系（§5 精确定义）：stable 为 `vX.Y` 时，develop 标记 `vX.(Y+1)-dev`，基线 = `release/vX.Y` 快照 + 针对 dsh 最新开发改动的适配层；
stable 发版 `vX.(Y+1)` 后，develop 滚动为 `vX.(Y+2)-dev` 并把基线切换到新快照，已被 stable 吸收的适配不再保留。

## 2. "dsh 最新文档版本"的操作化定义

锁定的不是 `upstream-mirror` 的 HEAD，而是：

1. dsh 官方 README / CHANGELOG / release 页面标注的最新**正式**版本号（不含 pre-release，除非 DSH-BASELINE.md 显式记录为"预览版锁定"）；
2. 该版本号对应的 tag/commit，写入 DSH-BASELINE.md 作为基线锚点；
3. 基线升级由流程决定，不自动跟随 upstream-mirror 的每次提交；只有当确认 dsh 发布了更新的正式（或改判的预览）版本时，才更新 DSH-BASELINE.md 并发起 stable 基线升级 PR。

**当前状态**：dsh 全部 tag 均为预发布（alpha/rc），故 DSH-BASELINE.md 以"预览版锁定"锁定 `0.2.2-rc.5`——它是本项目实机运行并验证过的宿主版本（`engines.dsh >= 0.2.2-rc.5`）。

## 3. 仓库与远程

- `origin` → 本项目仓库（`1956178912/dsh-repowiki`）
- `upstream` → `https://github.com/deepseek-ai/deepseek-harness.git`
- `upstream-mirror` 分支只做 `git fetch upstream && git branch -f upstream-mirror upstream/master`（或 fast-forward），**绝不**混入本地提交。

## 4. 破坏性检测（§6）

每次同步 upstream-mirror 前运行：

```bash
node scripts/upstream-diff.mjs            # 锁定版本 → upstream-mirror（人类可读）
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
- release/vX.Y 快照分支冻结后不再修改；发版 tag（`vX.Y.Z`）为人工操作。

## 6. 验收 Gate（§7）

```bash
# 稳定版可发版（在 stable 上）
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
1. 三分支存在；
2. DSH-BASELINE.md 可解析（版本/tag/commit）且 stable `engines.dsh` 下限含锁定版本；
3. develop 版本号 = stable 下一小版本 + `-dev`；
4. develop 基线包含最近 `release/vX.Y` 快照；
5. UPSTREAM-BREAKING.md 条目状态合法；
6. 无"已被稳定版吸收的旧适配 commit"（develop 上引用已解决 UB 条目的 `local:` 提交且未入 stable → 告警）。

## 7. 稳定版基线升级流程

1. 确认 dsh 发布新正式（或改判预览）版本，更新 DSH-BASELINE.md（版本号 + tag + commit + 官方链接）；
2. 直接提交基线升级 PR 到 stable（`local:` 前缀），列出对应 UPSTREAM-BREAKING 条目；
3. stable 全量 CI 通过后合入；develop 中相关条目状态改为"已解决"；
4. 下一次 stable 发版时，develop 以新 release 快照为基线重建（§6 吸收规则）。

## 8. 已建立的现状（2026-12-01 初始化）

- 三分支已建：`stable`（含治理文件）、`develop`（0.354.0-dev + UPSTREAM-BREAKING 首次登记）、`upstream-mirror`（dsh master @ dsh-v0.2.3-alpha.3）；
- 基线锁定 `0.2.2-rc.5`（预览版锁定）；
- 首次检测：20 条 `!` 提交、59 个核心包差异、19 条服务图差异、104 个 seam 文档差异 → 12 条 UB 登记；
- 审计进展（2026-12-01）：UB-010 完成人工审计（四个消费 seam——`ctx.fs`/`ctx.tools`/`ctx.subagents`/`ctx.workingDirectory`——契约签名与语义无破坏性变更）→ 8 条已解决（1 审计免疫 + 7 架构免疫），4 条未解决（UB-001/002/003/008，待 dsh 0.2.3 宿主实机验证；`expected-fail` 转换需 GitHub 跟踪 issue，本环境无 gh 凭证，暂以未解决承载）；
- 初始化例外：首个 develop 直接自 stable（含治理文件）切出，因为不存在更早的 release 快照；后续 develop 一律以 `release/vX.Y` + 适配层为准。
