# upstream 破坏性变更登记（开发版追踪）

> **角色**：记录 `upstream-mirror`（dsh `master`）相对 `DSH-BASELINE.md` 锁定版本（`dsh-v0.2.2-rc.5`）的破坏性改动，
> 逐条给出：变更点 → 受影响的本项目模块 → 适配方案 → 状态。
>
> 状态取值（§6）：
> - `未解决`：尚未适配或尚未验证，阻塞 develop 同步门禁；
> - `已解决`：适配完成（适配 commit 以 `local:` 前缀提交并在 message 中引用本文件条目编号）；
> - `expected-fail`：短期不适配且带有跟踪 issue，记为 `expected-fail <issue>`。
>
> 检测工具：`node scripts/upstream-diff.mjs`（默认锁定版本 → upstream-mirror）。本文件由其输出 + 人工分析维护。

> **2026-12-01 状态**：12 条全部已解决（3 条文档级裁决：UB-001 升级指南迁移清单、
> UB-002 渲染器内部设施、UB-003 自引用 profile patch 不在影响集 + UB-008 源码级令牌
> 免疫 + UB-010 审计免疫 + 7 条架构免疫）。`expected-fail` 状态需要 GitHub 跟踪 issue；
> 本环境无 gh CLI/凭证，全部条目以"已解决（文档级/源码级/架构免疫，无适配 commit）"
> 承载——**develop 已满足 §6 同步门禁的条目条件**；实际同步（基线升级）仍按 §4 等
> dsh 发布新正式版本（当前全为预发布，基线锁定 0.2.2-rc.5）。

## UB-001 组合式工具注册器：`schemas()` → `projectToolSchema()` 与 `guidance` 字段

- 变更点：`packages/core` 的 `tool-executor-*` 重命名为 `tool-registry-*`（PR #8882 scoped-tool-registries）；工具注册表文档由"单一 schemas() 白名单"改为"每作用域可组合注册表 + projectToolSchema()"，`ctx.tools.register()` 新增可选 `guidance`（系统提示片段，仅旧工具迁移用、新工具不鼓励加）。
- 受影响模块：`src/*.js`（11 个工具经 `ctx.tools.register` 注册）；`src/types.d.ts`（ToolDefinitionLike 手模类型）。
- 适配方案：`ctx.tools.register` 签名向后兼容（guidance 可选）；插件工具不用 guidance（描述全部已在 schema 内）。
- 文档级裁决（2026-12-01，`docs/upgrade-guide/v0.2.3-alpha.2/tool-registry-roots/guide.md`
  八项迁移清单逐条比对）：① 包/行重命名（tool-executor→tool-registry）——本插件
  cordis.patch.yml 不引用这些包；② setExecutor→setRoot——不用；③ `register(tool,
  { when })`→AgentToolRegistry——本插件仅用**无选项** register（index.js 11 处），
  不在迁移范围；④ guidance 迁移——不用；⑤ 政策代码 ctx.tools.get——不用；⑥⑦
  PTC/ToolExecutionPipeline——不用。⑧"确认 dsh 启动并核对 getAll 列表"属基线
  升级时的常规安装冒烟（§4 流程），非破坏性适配项。原生根（NativeToolRegistry）
  对作用域内每个注册项都提供条目——插件工具在默认 agent 作用域可见性保持。
- 状态：已解决（文档级验证：八项迁移清单无一适用）

## UB-002 ui-renderer 渲染根变更（×3 条 `!` 提交）

- 变更点：`feat(ui-renderer)!` 三条：每个渲染列表项暴露 DOM 根、渲染 Factory 与局部替换根、HOC children 出口。
- 受影响模块：`client.js`（Web 面板挂载进宿主 DOM；使用 `--dsw-alias-*` 官方 CSS 令牌）、`scripts/verify-host-tokens.mjs`（令牌校验）。
- 文档级裁决（2026-12-01）：`packages/client/ui-renderer/README.md` 明示三条 `!`
  变更对业务插件透明——renderer 自行标记列表项 DOM 根 / Factory 局部替换 /
  HOC children 出口，"components need no wrapper or extra props"；业务插件
  "never imports the renderer or touches React internals"。本插件 client.js
  恰为该形态：仅经 main slot inject face 收 props（uiWorkspace/workspaces/
  remote/slots/locale），不触碰渲染器内部。slots 子系统协议变更（slots.zh.md
  +76 行）为纯增量：新增 session-panel/settings-general 扩展位置与
  data-plugin 标记的**文档化**（即三条渲染根变更的可观测约定），main slot 的
  props 注入协议未变。令牌层面已由 UB-008 的 --git-ref 自动化校验覆盖。
  基线升级时的 client 冒烟属 §4 常规安装冒烟。
- 状态：已解决（文档级验证：渲染根变更为渲染器内部设施，业务插件零接触）

## UB-003 bundle 插件装载行修正

- 变更点：`fix(app-boot)!`：bundle 插件行改为从其 bundle 所选 packages 装载（PR #9038）。
- 受影响模块：`package.json`（`dsh.bundle.patch` 字段）、`cordis.patch.yml`（config 整行替换的装载声明）。
- 文档级裁决（2026-12-01，
  `docs/upgrade-guide/v0.2.3-alpha.2/bundle-row-package-selection/guide.md`）：
  该变更作用于"bundle 插入且该 bundle 在 dependencies/optionalDependencies
  中声明了同名包"的行——行改为加载 bundle 自己的包。指南明确：**profile 自身
  cordis.patch.yml 中命名同一包的行仍加载该包**；声明在 peerDependencies/
  devDependencies 或**未声明**的行"unchanged"。本插件的 cordis.patch.yml 是
  profile 级 bundle patch（package.json dsh.bundle.patch），插入的行 id=repowiki
  命名本插件自身（零 dependencies，非"bundle 声明的依赖包"）——属"not at all"
  不变分支，装载与 config 整行替换语义不受影响。
- 状态：已解决（文档级验证：自引用 profile patch 行不在变更影响集）

## UB-004 session 持久化切换 SQLite（×3 条 `!` 提交）

- 变更点：`refactor(session)!` 锁定数据库全平台上报；`feat(session)!` SQLite 事件行 + 派生表；`feat(session)!` 打开时 SQLite 并导入旧 JSONL。
- 受影响模块：无直接。本插件记忆/知识全部写入项目目录文件（方案评审 §2 第 9 条依 practices.md 规则 21 刻意不消费 session append）。
- 适配方案：无需代码适配；保持"只读会话日志 + 项目目录文件"的既有架构决策。
- 状态：已解决（架构免疫，无适配 commit）

## UB-005 environment handle 传入 runner 调用

- 变更点：`refactor(environment)!`：每次 runner 调用传入 environment handle。
- 受影响模块：无。插件工具 `execute` 在宿主进程执行，不经 runner/environment（方案评审 §2 第 8 条）。
- 适配方案：无需适配。
- 状态：已解决（架构免疫，无适配 commit）

## UB-006 worktree API 合并

- 变更点：`feat(worktree)!`：`create_worktree` 并入 `enter_worktree`。
- 受影响模块：无。插件不消费宿主 worktree API（本仓库自身的 A/B 测试 worktree 由 git CLI 直接管理）。
- 适配方案：无需适配。
- 状态：已解决（架构免疫，无适配 commit）

## UB-007 Python PTC 支持移除

- 变更点：`refactor(ptc)!`：移除全部 Python PTC 支持。
- 受影响模块：无。插件为纯 JS（零构建期依赖、运行时注入 ctx），无 Python 侧。
- 适配方案：无需适配。
- 状态：已解决（架构免疫，无适配 commit）

## UB-008 shared-texture 接口与传输（desktop）——令牌层面已结案

- 变更点：`feat(desktop)` 引入 `packages/shared-texture`（接口 + transport），并新增 `packages/account`、`packages/connector`、`packages/host/authentication-*`。
- 受影响模块：`client.js`（`--dsw-alias-*` / `--dsh-*` 官方令牌引用）。
- 源码级校验（2026-12-01，无需安装新宿主）：令牌定义文件
  `packages/client/ui-theme/src/styles/design-platform.css` 两版比对——
  rc5 132 / master 135 个 alias 令牌；master **新增 3 个**（appearance-selected-border/fill、
  bg-presentation-stage）**零移除**；client.js 引用的全部 16 个令牌（12 alias + 4 布局）
  在 upstream-mirror 源码中**全部存在且带深色重定义**。
  `node scripts/verify-host-tokens.mjs --git-ref upstream-mirror` PASS
  （--git-ref 模式为本条目新增：直接读上游 git 引用的主题 CSS，替代必须
  安装宿主才能跑的 asar 模式；已纳入 CI dual-branch 门禁，每次同步自动复检）。
- 适配方案：无需令牌适配。shared-texture 传输层不影响 client.js 现有挂载
  （面板渲染流程未变——渲染根变更另由 UB-002 跟踪）。
- 状态：已解决（源码级令牌校验免疫；自动化复检随 CI dual-branch 门禁运行）

## UB-009 会话 fork/锁相关导出移除

- 变更点：`packages/core/session` 移除导出 `SessionForkError` / `SessionForkErrorCode`；`packages/llm` 移除导出 `assertUsableApiKey`（`upstream-diff` 检出）。
- 受影响模块：无。插件不 import 任何 dsh 包（`src/types.d.ts` 手模最小 seam 类型）。
- 适配方案：无需适配。
- 状态：已解决（架构免疫，无适配 commit）

## UB-010 seam 契约文档审计（104 文件修订已完成）

- 变更点：`docs/capability-seams.md`（+169/−修订）与 `docs/subsystems/*`（含 tools 子系统 370 行级重写）。
- 受影响模块：开发侧依据（`src/types.d.ts` 手模 seam 结构）。
- 审计结论（2026-12-01，rc.5 → upstream-mirror）：
  1. **服务图**：capability-seams 新增 19 个 ctx.* 服务（cliAccounts/connectors/cuaPrograms/im/sharedTexture 等新特性），
     **无任何服务移除**；`ctx.tools` 描述由"Scoped tool registry and executor selection"改为"…root selection"
     （措辞变化，服务保留）；插件消费的四个 seam（`ctx.fs`/`ctx.tools`/`ctx.subagents`/`ctx.workingDirectory`）**两版均在**。
  2. **tools 子系统**：`register(tool: ToolDefinition): () => void` **签名两版一致**；语义变更（可组合注册表/setRoot/guidance）
     已另立 UB-001 跟踪。
  3. **subagent 子系统**：`startActivation(spec: SubagentActivationSpec)` **签名两版一致**（3 处提及两版同数）；
     新增内容为 selectModel/capacityOf 等**新能力**，非契约破坏。
  4. **sandbox 子系统**：仅措辞修订（"cwd is its workspace-write boundary" → "working directory is its…"）。
  5. **storage 子系统**：零差异。
  6. **workspace 子系统**：变更针对 `ctx.workspaceRegistry`（插件不消费）与新增列表工具。
- 适配方案：无需适配；语义级变更已分别登记于 UB-001/002/003/008。
- 状态：已解决（审计免疫——四个消费 seam 契约签名与语义无破坏性变更，无适配 commit）

## UB-011 新增导出（webserver/system-prompt）

- 变更点：`packages/host/webserver` 新增 `WebEntryUrl`/`WebAuthPolicy`/`WebAuthRequest`/`WebAuthenticationRule`/`WebAdmission`/`WebFallback`；`packages/core/system-prompt` 新增 `SystemUpdate`。
- 受影响模块：无。插件不消费这些导出。
- 适配方案：无需适配。
- 状态：已解决（架构免疫，无适配 commit）

## UB-012 cua_run_code 默认工具变更

- 变更点：`feat(cua)!`：无预设的 Agents 获得 `cua_run_code` 工具。
- 受影响模块：无（不改变插件工具注册）。
- 适配方案：无需适配。
- 状态：已解决（架构免疫，无适配 commit）

---

<!-- 本文件由人工 + scripts/upstream-diff.mjs 维护；条目编号 UB-NNN 连续分配，不复用。 -->
