# upstream 破坏性变更登记（开发版追踪）

> **角色**：记录 dsh `upstream/master` 相对 `DSH-BASELINE.md` 锁定版本（`dsh-v0.3.0-rc.5`）的破坏性改动，
> 逐条给出：变更点 → 受影响的本项目模块 → 适配方案 → 状态。
>
> 状态取值（§6）：
> - `未解决`：尚未适配或尚未验证，阻塞 develop 同步门禁；
> - `已解决`：适配完成（适配 commit 以 `local:` 前缀提交并在 message 中引用本文件条目编号）；
> - `expected-fail`：短期不适配且带有跟踪 issue，记为 `expected-fail <issue>`。
>
> 检测工具：`node scripts/upstream-diff.mjs`（默认锁定版本 → upstream/master）。本文件由其输出 + 人工分析维护。

> **2026-12-24 状态**：24 条全部已解决。稳定版基线锁定 `dsh-v0.3.0-rc.5`（本机实装
> `0.3.0-rc.2` 实测）；开发版对齐 `dsh-v0.4.0-alpha.1` / `upstream/master` HEAD
> `e018ed8b99`（2026-12-24，rc.5 之后提交）。本次新增 UB-023（移除 subagent
> structured output protocol，代码/测试适配：`startActivation` 不再传 `outputSchema`，
> JSON Schema 改由 prompt 下发、最终助手输出本地解析）与 UB-024（其余 10 条 `!:`
> 提交、包与服务图增量：compaction 策略、agent factory/事件、`agentCarrier` 与
> `parentAgentOptionsForDelegation` 导出移除等，均为架构免疫）。
> **develop 满足 §6 同步门禁的条目条件**。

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
  在上游源码中**全部存在且带深色重定义**。
  `node scripts/verify-host-tokens.mjs --git-ref upstream/master` PASS（0.3.0-rc.4 复检：
  `--git-ref dsh-v0.3.0-rc.4` 与本机 0.3.0-rc.2 asar 双路 PASS）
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

## UB-013 React 19 客户端运行时（v0.2.3-alpha.2 `react-19-client-runtime`）

- 变更点：Web/Desktop 外壳由 React 18.3 改为 React 19.3（`@types/react` 19.3），
  不再支持 React 18；0.3.0 起宿主把 React/React DOM 拆到 `immediately` row
  `dsh-client-ui-react`（`lib/client.react*.js`），不再内嵌在 `dsh-web-frontend` bundle。
- 受影响模块：`client.js`（`require('react')` 来自浏览器模块表）、`package.json`
  devDependencies、`test/react-parity.test.js`、`docs/compatibility.md`。
- 适配方案（commit `638df088d`）：devDeps `react`/`react-dom` 升至 `^19.3.1`；
  `test/react-parity.test.js` 优先从 `dsh-client-ui-react/lib/client.react*.js`
  提取 `exports.version`（旧宿主回退原 web-frontend bundle 扫描）；复核 client.js
  仅使用 `createElement` 与 hooks，无 `ReactDOM.render`/`findDOMNode`/`defaultProps`/
  `propTypes`/字符串 ref/旧 context 等 React 19 移除 API。
- 状态：已解决（代码/测试适配）

## UB-014 subagent continuable provider API 重构（v0.2.3-alpha.4）

- 变更点：`refactor(subagent)!` 声明 continuable providers 并集中 fork 创建；
  `SubagentProvider` 以 `continuable` 标记替代 `prepareContinuable`，provider
  不再接触子 Agent 生命周期。
- 受影响模块：`src/spawn.js`（`ctx.subagents.startActivation({ provider:'spawn',
  label, name, signal, delivery:'caller', prompt, parent, outputSchema })`）。
- 验证：0.3.0-rc.4 的 `SubagentActivationSpec` 字段（provider/label/name/childId/
  signal/delivery 与继承自 `SubagentStartRequest` 的 prompt/parent/cwd/outputSchema/
  agentOptions/agentPreset）与 `SubagentActivation.result`/`dispose()` 均保持；
  插件只使用内置 `spawn` provider + `caller` delivery。
- 状态：已解决（源码级验证，无适配 commit）

## UB-015 session panel activities API 重命名（v0.2.3-alpha.4）

- 变更点：`ctx.sessionActivities`（`registerSource`）重命名为
  `ctx.sessionPanelActivities`（`register`），并移除会话面板内部组件类型重导出。
- 受影响模块：无。插件客户端只注册 `sidebar.panellist` 与 `main` 插槽，
  不消费 session panel activities 或已移除的组件类型。
- 适配方案：无需适配。
- 状态：已解决（架构免疫，无适配 commit）

## UB-016 声明式 agent / client-ui-rewind / cua 等移除与默认变更

- 变更点：`refactor(agent-loop)!` 移除 declarative agents config；
  `refactor(experimental)!` 移除 `@deepseek-ai/dsh-client-ui-rewind`；
  `refactor(cua)!` / `feat(cua)!` 调整 cua 包与默认工具；`fix(app-boot)!` /
  `refactor(exec-host)!` 等启动与执行宿主变更（旧条目 UB-003/UB-005 已覆盖）。
- 受影响模块：无。插件不消费这些包/配置/UI 扩展点；`cordis.patch.yml` 仍为
  profile 级自引用 patch 行，装载语义不受影响。
- 适配方案：无需适配。
- 状态：已解决（架构免疫，无适配 commit）

## UB-017 exec-host 重命名与工具定义扩展字段（v0.3.0）

- 变更点：`refactor(exec-host)!` 把工具执行环境重命名为 exec-host；
  `ToolDefinition` 新增可选 `guidance`/`host`/`origin`/`resolveHost` 字段，
  `ctx.tools.register(tool)` 签名不变（选项对象已移除，本插件本就只传 tool）。
- 受影响模块：`src/tool-*.js`（11 个手写 ToolDefinition）、`index.js`（注册）。
- 验证：11 个工具定义均带必需 `output` 声明，未使用已移除的注册选项；
  新字段全部可选，默认按本地 host 执行；`ctx.tools.register` 调用形态不变。
- 状态：已解决（源码级验证，无适配 commit）

## UB-018 im Thread-as-Chat 与出站流水线（v0.3.0-rc.4 之后 `feat(im)!` #10437/#10438）

- 变更点：`feat(im)!` 把 threads 提升为 child chats、统一 `im/resolve-chat`、
  新增 `im/send-markdown` 与 `im/publish` 出站流水线，并移除 element tree 的
  `<markdown>`；`docs/subsystems/im.zh.md` 大幅改写（543 → 613 行）。
- 受影响模块：无。插件不消费 im 子系统、im-bundle 或 im 工具；客户端
  `inject` 不含 `ctx.im` / `ctx.imConnector`。
- 适配方案：无需适配。
- 状态：已解决（架构免疫，无适配 commit）

## UB-019 exec-host 服务图调整与 workflowEngine 移除（v0.3.0-rc.4 之后）

- 变更点：capability-seams 服务图新增 `ctx.execHostPolicy`（Tool call host selection），
  移除 `ctx.toolExecHosts` 与 `ctx.workflowEngine`；`ctx.execHostOption` 描述由
  "Execution host a Session's tool calls run on" 改为 "Workspaces of folders on
  execution hosts"；`docs/subsystems/workflow*` 文档移除。
- 受影响模块：无。插件 Host `inject` 仅 `['fs','tools','subagents']`，客户端
  `inject` 为 `slots/locale/uiWorkspace/workspaces/remote`；不消费 exec-host 或
  workflow 服务，工具 `execute` 在本地宿主进程执行。
- 适配方案：无需适配。
- 状态：已解决（架构免疫，无适配 commit）

## UB-020 `ctx.workingDirectory` 增加 setHost 与 set(..., host?)（v0.3.0-rc.4 之后）

- 变更点：`workingDirectory.set(agent, path, signal?, host?)` 增加可选 host 参数，
  新增 `setHost(agent, host, signal?)`；`ensure` 恢复时保留所选执行主机；
  `working-directory/access` 事件请求增加可选 `host`；`get(session)` 签名与语义不变。
- 受影响模块：`src/util.js` `cwdOf`（可选 `ctx.workingDirectory.get()`，缺失/抛错
  降级 `process.cwd()`）。
- 适配方案：无需改动；插件只调用 `get()` 读取当前目录，新增字段均可选。
- 状态：已解决（源码级验证，无适配 commit）

## UB-021 tools 子系统注释/文档重构（v0.3.0-rc.4 之后）

- 变更点：`packages/core/tools/src/batch.ts`、`json-schema.ts`、`contracts.ts` 等
  以模块摘要/注释重构为主；`ctx.tools.register(tool)` 签名与 `assertToolDefinition`
  校验（必需 `output.render`、正数 `timeoutMs`、保留名 `run_code`）不变；工具定义
  可选 `guidance`/`host`/`origin`/`resolveHost` 已在 UB-017 覆盖。
- 受影响模块：`index.js`（11 处 `register(tool)`）、`src/tool-*.js`（11 个手写
  ToolDefinition；参数关键字仅 `type`/`enum`/`items`/`description`，输出声明完整）。
- 适配方案：无需改动。
- 状态：已解决（源码级验证，无适配 commit）

## UB-022 客户端模块 manifest 解析迁移与界面增量（v0.3.0-rc.4 之后）

- 变更点：`packages/client/modules/src/client/manifest.ts` 的解析函数迁至
  `src/protocol.ts` 并 re-export（`dsh.client.platform` 字符串、`immediately` 布尔、
  `inject`/`external` 字符串数组的校验语义不变）；ui-workspace 新增
  `sidebar.workspaces.header.action` 槽位，ui-layout 右侧栏增加 `instant` 参数，
  ui-sidebar 增加滚动交接；`main` 与 `sidebar.panellist` 槽位声明/owner props、
  `ctx.remote.workspaceFiles.read/list`、`ctx.uiWorkspace.startSession`、
  `ctx.workspaces.list`（`WorkspaceView.workspaceId/path/title/sessionIds`）与
  `ctx.slots.register/inject` 均保持兼容；React 仍由 `dsh-client-ui-react` 提供 19.3.1。
- 受影响模块：`client.js`（`sidebar.panellist` / `main` 注册与工作区数据读取）、
  `package.json`（`dsh.bundle.patch` / `dsh.client`）。
- 适配方案：无需改动；主题令牌 `verify-host-tokens --git-ref upstream/master` 通过。
- 状态：已解决（源码级验证，无适配 commit）

## UB-023 移除 subagent structured output protocol（v0.4.0-alpha.1 `399599ae82` #10690）

- 变更点：`refactor(subagent)!` 移除 `SubagentStartRequest.outputSchema`、
  `SubagentCapabilities.outputSchema`、`SubagentResult.structured` 与
  `STRUCTURED_OUTPUT_TOOL` 导出；子代理不再获得 `structured_output` 工具，
  改为返回最终助手输出（`SubagentResult.output`：`ContentBlock[]`）、
  `stopReason` 与可选 `diagnostic`。官方迁移指南
  `docs/upgrade-guide/v0.3.0-rc.4/subagent-results/guide.md` 要求调用方移除
  `outputSchema`、先检查 `stopReason` 再读 `output`，并自行校验产物。
- 受影响模块：`src/spawn.js`（`runSubagent` 向 `startActivation` 传 `outputSchema`
  并消费 `result.structured`）、`src/card-schema.js`（schema 来源）、
  `src/prompts.js`（输出契约说明）、`src/tool-extract.js` / `src/tool-generate.js`
  （派发实参）、`src/render.js` / `src/types.d.ts`（注释与类型）、
  `test/spawn.test.js` / `test/tool-llm.test.js` / `test/prompts.test.js`（契约断言）。
- 适配方案（commit 引用 UB-023）：
  1. `runSubagent` 不再接收/透传 `outputSchema`；`startActivation` 规格仅保留
     `provider/label/name/signal/delivery/prompt/parent`。
  2. `cardOutputSchema()` / `wikiOutputSchema()` 由 `prompts.js` 序列化注入
     `extractPrompt` / `generatePrompt`，成为模型输出 JSON 的单一契约来源。
  3. 新增 `parseSubagentJson(result)`：对 `stopReason ∈ {aborted, error,
     max-tokens, refusal}` 直接返回 `null`；优先兼容旧宿主/测试 stub 的
     `structured`，否则拼接 `output` 中 `text` 块、剥离可选 ` ```json ` 围栏后
     `JSON.parse`，仅接受对象（拒绝数组与非法 JSON）。`runSubagent` 返回
     `{ ...result, structured: parseSubagentJson(result) }`，调用方零改动且
     同时兼容 `0.3.0-rc.5` 与 `0.4.0-alpha.1`。
  4. 测试同步：断言不传 `outputSchema`、prompt 含 JSON Schema，并覆盖围栏、
     多文本块、失败结束原因、非法 JSON 等边界。
- 状态：已解决（代码/测试适配）

## UB-024 0.4.0-alpha.1 其余破坏性提交、包与服务图增量

- 变更点（`9e7a095561..dsh-v0.4.0-alpha.1`，除 UB-023 外共 10 条 `!:` 提交）：
  - `dea01d01aa` `refactor(subagent)!` 移除 `parentAgentOptionsForDelegation` 导出；
  - `d916a73f4d` `refactor(agent)!` 移除 `agentCarrier` 导出；
  - `2dace9a666` `refactor(agent)` 统一 `AgentFactory.start`、历史数据移出 `agents.create`；
  - `3f03f5f5c2` / `8db22cfbdf` / `582899bf95` compaction 摘要输出余量、检查点形式与
    `retainRatio`/`retainTokens`/`compactionRetries` 策略调整；
  - `182a8615aa` `refactor(agent-loop)!` 用 `agent/request-finish` 取代 `agent/request-error`；
  - 包差异：`@deepseek-ai/dsh-agent-tool-presentation` 移除、`@deepseek-ai/dsh-auxiliary-model`
    新增、`@deepseek-ai/dsh-agent` 移除 `CreateAgentFromDataOptions`、61 个包版本升至 `0.4.0-alpha.1`；
  - 服务图新增 `ctx.worktreeUi`、`ctx.auxiliaryModel`（无服务移除）；48 份 seam 契约文档修订。
- 受影响模块：无。本插件零构建期 dsh 依赖（`src/types.d.ts` 手模最小 seam），
  Host `inject` 仅 `['fs','tools','subagents']`，客户端 `inject` 为
  `slots/locale/uiWorkspace/workspaces/remote`；不 import dsh 包、不配置 compaction
  策略、不监听 agent-loop 事件、不消费新增服务，工具 `execute` 在本地宿主进程执行。
- 验证：`verify-host-tokens --git-ref dsh-v0.4.0-alpha.1` PASS（16 个引用令牌全部存在，
  alias 令牌带深色重定义）；`verify-branches --strict` 与核心 Gate 通过。
- 状态：已解决（架构免疫，无适配 commit）

---

<!-- 本文件由人工 + scripts/upstream-diff.mjs 维护；条目编号 UB-NNN 连续分配，不复用。 -->
