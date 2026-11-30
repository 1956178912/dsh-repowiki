# 检查点 302–307：遮蔽器跨语言修复与外部分流六批次（v0.302.0–v0.307.0）

## 目标

接手 v0.302.0 收尾遗留（代码/CHANGELOG 已就绪、package.json 未 bump、版本一致性
测试 1 红），随后按用户"全面优化迭代升级"目标，以 `npm run diagnose:calls` 的
真实语料聚合（AITester + skillspector + 本仓库自索引）为驱动，落地六个最小
可验证批次。基线：971 测试、lint/typecheck 全绿、行覆盖 98.14%。

## 落地批次

| 版本 | 主题 | 关键修复 | AITester | skillspector | 自索引 |
|---|---|---|---|---|---|
| 0.303.0 | 遮蔽器三缺陷 | Python 尾随 `#` 注释泄漏假调用点（同行重复计数）；C 风格块注释假嵌套吞真实代码（仅 Swift 按规范嵌套）；三引号内转义引号提前闭合 | 606→600 | 276→261 | — |
| 0.304.0 | 嵌套 heredoc | `"$("${PY}" - args <<'PY'`：引号内识别行尾 heredoc 定界符、进入时挂起保存引号状态、结束行恢复；此前正文被当跨行字符串，每对引号切换状态泄漏内嵌 Python | 600→581（shell 35→16） | 261 不变 | — |
| 0.305.0 | 文档收敛 + 守卫 | 3 处 P0 漂移（README 535 用例→命令引导、runbook v6→指向 compatibility、coverage schema v8→引用常量）；语言数 45→47；路线图 3 行中英不对称；ADR-0007 v6–v9 增补；新增 3 个 docs-consistency 守卫 | — | — | — |
| 0.306.0 | 框架族分流 | pytest MarkGenerator（`mark` receiver，仓库无同名符号时判 external）；pydantic 模型族（receiver 是仓库类 + Base 方法名） | 581→557 | 261→231 | — |
| 0.307.0 | JS/TS 分流 | ES 内置集合/Web API/Node Buffer 补入 EXTERNAL_GLOBALS（bare 构造形态）；buildExternalImports 接受 JS/TS 但只认 `node:` 协议前缀 | 557 不变 | 231→227 | 700→639（两批合计 1,203→639） |

合计 AITester 606→557、skillspector 276→227、自索引 1,203→639；测试
971→985 全绿，lint/typecheck/密钥扫描/覆盖率门禁全绿。

## 设计口径（本批固化）

- **遮蔽器按语言分流**：`maskSources(text, lang)`——Python `#` 无条件、
  其余 `#` 语言前置空白（PHP 排除 `#[` 属性）、JS/TS 仅行首保护私有字段；
  块注释仅 Swift 嵌套；`extractClassInheritance` 同步传 lang。
- **knownNames 全局口径**：框架属性生成器与 pydantic 族都受"仓库同名符号
  始终优先"约束（isExternalCall 的 knownNames 是全仓库集合，非文件级）。
- **node: 协议零歧义**：JS/TS 外部导入证据只接受 `node:` 前缀；npm bare
  specifier（node_modules/路径别名）保持 unresolved 不越界。
- **测试数不写死**：静态统计 `test(` 字面数（1034）≠ 实际运行数（985），
  守卫无法可靠比对；README 改为命令引导 + 守卫禁止写死数字。语言数可
  静态绑定（SYMBOL_LANGUAGES.size 是源码事实），守卫绑定常量。

## 已知债务（本批发现，记录不修）

按 AGENTS.md"技术债单独记录不混入当前改动"，以下方向经量化后收益/成本
比不足或风险过高，留待后续轮次：

1. **JS 对象字面量方法符号缺失**（extractJsLike 只提取 class 内方法）：
   所有工具定义 `const tool = (ctx) => ({ async execute(args) {...} })` 的
   方法不进符号表（repowiki-cards 检索缺入口）；调用图侧 11 个定义行
   假调用点（签名未被 definedHere 排除）+ `tool.execute()` 调用因 receiver
   是函数返回值无法归因。修复需新的对象方法提取分支与归属设计。
2. **多级 receiver 只取末级**：`mock.patch.object(...)`（receiver='patch'）、
   `path.posix.dirname(...)`（receiver='posix'）、`tile.props.onClick()`
   （receiver='props'）。修复涉及 receiver 提取正则、receiverOrigins 与
   归因全链路。
3. **JS namespace 导入名未入索引**：`import * as path from 'node:path'`
   只记 `imported:['*']`，本地名 path 丢失——node: 分流无法覆盖
   `path.x()` receiver 形态（deps.js 改动影响依赖边解析，风险高）。
4. **模块级别名归因**（`_suite_has_effective_pass = suite_has_effective_pass`
   后跨文件调用）：量化仅 AITester 9 站点 / skillspector 0 站点，需
   schema v10 升级，YAGNI 不做。
5. **`module.Class()` 构造归因**（`fl.FaultLocalizerAgent()`）：量化仅
   AITester 7 站点 / skillspector 0，同上。
6. **遮蔽逻辑 4+ 处重复**（maskSources / shellScan / 各语言 scan）规则
   分叉，属重构批次，需单独设计。
7. **剩余 unresolved 的固有边界**：receiver 是函数返回值/局部不可证对象
  （`tool.execute()`、`r.getMessage()`、`thread.is_alive()`）需要类型/数据
   流分析，超出"精度优先的词法归因"定位（README 已声明该边界）。

## 验证

- `npm test` 985/985；`npm run lint`、`npm run typecheck` 绿
- `npm run coverage:check`：lines 98.14% / branches 87.75% / functions 95.26%
  （阈值 95/85/85）
- `npm run scan:secrets`：488 跟踪文件干净
- `npm run verify:arch`：PASS（自仓库复杂度 156→145、max 1449→1430，
  遮蔽修复去掉假符号的佐证；提示 `--update` 收紧基线，未执行以保持
  基线快照的 Git 可评审性）
- `npm run diagnose:calls -- ../AITester ../skillspector .`：三语料聚合
  见上表；`print`/`skipif`/`xfail` 从未解析榜单消失
- 基准报告 `docs/benchmarks-callgraph.md` 每批重新生成（脚本化、无时间戳）

---

## 续轮（v0.308.0 + 质量补强）

- **v0.308.0 对象字面量方法符号**：extractJsLike 新增三种开启形态（`const NAME = {` /
  `const NAME = (args) => ({` / `return {`）的方法提取，归属外层变量名/函数名；
  实现踩坑已修：表达式体方法（`=> x`）无块时 findBlockEnd 返回文件末尾，
  跳过逻辑误吞后续行——改为仅块体跳过。
  自索引 unresolved 606→**322**：execute 291 站点从未解析榜单消失（11 个定义行
  假调用点排除 + 约 280 个 tool.execute() 转歧义口径）；execute 符号 0→11、
  99 个方法获 parent 归属。真实语料不受影响（Python 主导）。
- **context.js 质量补强**：三个功能分支补测（锚点空名防御 / 无符号降级取文件头 /
  关系行逐条 omit），行覆盖→100%、分支 77.27→81.01。全仓
  lines 98.18 / branches 87.85 / functions 95.32。测试 985→990。
- **多段 receiver 提案归档**：三语料 167 站点（自仓库 68/322、AITester 83/557、
  skillspector 16/227），约半数可经链根的外部表/绑定证据解决。设计提案
  `docs/multi-segment-receiver-proposal.md`（选项 B：可选 receiverChain 字段 +
  schema v10），未实施，待下一轮。
- 累计总账（v0.302 接手 → v0.308）：AITester unresolved 606→557、
  skillspector 276→227、自索引 1,203→322；测试 971→990。

---

## 第三轮（v0.309.0 + v0.310.0）

- **v0.309.0 多段 receiver 链根归因**（提案 `docs/multi-segment-receiver-proposal.md` 选项 B 落地）：
  callSites 保持 receiver=末段，新增可选 receiverChain（`path.posix`/`mock.patch`）；归因层三处
  降级（externalBinding 导入绑定、receiverOriginFor 来源、isExternalCall 外部表），self/this/super
  链根绝不判外部。schema v9→v10（读取兼容），parser v52。AITester unresolved 557→532、
  skillspector 227→224、自索引 322→285。**A/B 隔离验证教训**：初跑站点 +44 与全文件正则对比
  零差异矛盾，做同 parser、仅换正则的隔离实验发现真实净效应仅 +17 站点、-38 unresolved→external、
  歧义不变；其余 27 是 .dsh-repowiki 磁盘缓存的跨 parser 增量窗口混合。教训固化：**改提取/归因
  代码必须立即 bump parser 再度量**。
- **v0.310.0 namespace 导入本地名**：`import * as ns` 此前只记 `imported:['*']`、本地名丢失；
  imports[] 新增可选 namespace 字段，import-provenance 计入 boundModules。自索引歧义
  1,296→1,282、**建边 -22（移除建到仓库同名定义的错边）**、external +38。parser v53。
- **质量补强**：call-insights Tarjan 深层分支补测（跨 SCC 边与闭合分量后指向，分支
  79.59→80.81）。
- **遮蔽去重评估归档**（`docs/masking-duplication-assessment.md`）：22 个语言 scan 保持现状，
  理由是语义特例已固化、回归风险高于 DRY 收益；新增语言走复用/同构实现。
- 累计总账（v0.302 接手 → v0.310）：AITester unresolved 606→**532**、
  skillspector 276→**224**、自索引 1,203→**285**；测试 971→**995**。
