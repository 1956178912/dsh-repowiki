# 变更记录（中文摘要）

本文件是 [CHANGELOG.md](CHANGELOG.md) 的中文摘要镜像：英文版为权威记录，
此处每版给出 1–4 条要点。版本遵循 README 路线图的阶段划分。

## [0.432.0-dev] - 2026-12-24

- **稳定版基线升级**：`main` 基线锁定由 `0.3.0-rc.4` 升至 `0.3.0-rc.5`（相对 rc.4
  零破坏性提交与 seam 文档差异）；`develop` 已合并该基线升级。
- **开发版适配 `dsh-v0.4.0-alpha.1`**（`upstream/master` HEAD `e018ed8b99`，
  11 条 `!:` 提交；[UPSTREAM-BREAKING.md](UPSTREAM-BREAKING.md) UB-001..UB-024
  全部已解决）：UB-023 移除 `startActivation` 的 `outputSchema` 传输，卡片/Wiki
  JSON Schema 改由 prompt 下发，`runSubagent` 从最终助手输出本地解析 JSON；
  UB-024 其余破坏性改动（compaction、agent factory/事件、导出与包/服务图变更）
  经架构免疫裁决无需改动。主题令牌对 `dsh-v0.4.0-alpha.1` 校验通过。
  本条目为预发布标记，发版时由 `main` 流程改写。

## [0.431.0] - 2026-12-18

- **dsh 0.3.0 适配（基线锁定 0.3.0-rc.4）**：`DSH-BASELINE.md` 锁定上游
  `dsh-v0.3.0-rc.4`（`22a53e17f6b4c38096bfa655da76c46f2f9887b3`），本机实装
  `0.3.0-rc.2` 记录为实测下界；`engines.dsh` 升至 `>=0.3.0-rc.2`（仍为下界；
  DSH 兼容性检查启用 `includePrerelease`，rc.2 与 rc.4 均满足）。
- **React 19.3.1 对齐**：宿主 0.3.0 由 `immediately` row `dsh-client-ui-react`
  （`lib/client.react*.js`）提供 React，不再内嵌在 `dsh-web-frontend`；
  devDeps 升至 `react`/`react-dom` `^19.3.1`，`test/react-parity.test.js`
  改为从 ui-react chunk 提取宿主版本（旧宿主回退原 bundle 扫描）。
- **两分支模型**：仅保留 `main`（稳定版适配，默认分支）与 `develop`
  （开发版适配）；退役 `upstream-mirror`、`release/vX.Y` 与旧 `main` 线。
  `scripts/verify-branches.mjs` 改查双分支并用预发布感知的版本键比较
  `engines.dsh` 下界；`scripts/upstream-diff.mjs` 默认目标改为
  `upstream/master`；CI 与 `docs/upstream-sync.md`、`DSH-BASELINE.md` 同步。
- **契约复核**：对 `dsh-v0.3.0-rc.4` 复核 `ctx.tools.register(tool)`、
  `ctx.subagents.startActivation`、`ctx.fs`、`ctx.workingDirectory`、客户端
  `ctx.slots`、`ctx.remote.workspaceFiles`、`ctx.uiWorkspace.startSession`、
  `ctx.workspaces` 与 `dsh` 清单字段均无破坏性签名变化；主题令牌在 asar
  与 `--git-ref dsh-v0.3.0-rc.4` 双路校验通过。

## [0.430.0] - 2026-12-10

- **调用图召回：工厂返回注解 + 跨文件工厂表（解析器 v105）**：两个
  缺口一次闭合。(1) 注解缺口：`get_event_bus() -> EventBus` 返回模块级
  单例（`return _bus`）——body 构造扫描看不到 `return Class()` 形态，
  工厂表漏记，`bus.clear(...)` 保持歧义。返回注解
  （`-> ClassName` / `-> ClassName | None`）现与 body 构造同批扫描。
  (2) 跨文件缺口：工厂表按定义文件索引，但 factoryTypeFor 按站点文件
  查询——event_bus.py 的工厂对 scripts/tools/ 的调用点不可见。全局工厂表
  （名 → 返回类并集；跨文件冲突保持未解析）现作站点文件表的回退。
  量化（v104→v105，调用/未解析/歧义/外部）：AITester 31,086/356/3,085/
  58,191→**31,107**/**356**/**3,085**/58,191——**+21 真边**（经
  get_event_bus 的 bus.clear/stats(...)、经注解工厂的 agent._call_llm(...)等）；
  skillspector 5,320/112/126/8,267→**5,320**/**112**/**126**/8,267——不变。
  索引字段不变，重建索引后生效。

## [0.429.0] - 2026-12-10

- **receiver 推断：精确记录不可解析时回退全作用域（解析器 v104）**：
  调用点自身作用域内的 gen 记录 producer 是未登记的工厂
  （`_real_gen_with_mocked_llm`——函数体无 `return Class(...)`）时，
  inferredReceiverType 保守放弃而非咨询其他作用域的记录——per-test
  setUp 里的 `gen.generate(...)` 保持歧义（兄弟方法绑定了
  `gen = GeneratorAgent(...)`）。精确/闭包记录现在只是首次尝试；不可
  解析时落穿到全作用域扫描（有 owner 时跳过不可解析记录）。量化
  （v103→v104，调用/未解析/歧义/外部）：AITester 31,059/356/3,133/
  58,191→**31,086**/**356**/**3,106**/58,191——**+27 真边、−27 歧义**
  （per-test-setup 的 receiver 调用：test_generator_pure_logic.py 的
  gen.generate(...)——10 条边现已解析）；skillspector 5,319/112/128/
  8,267→**5,320**/**112**/**127**/8,267——**+1 真边**。索引字段不变，
  重建索引后生效。

## [0.428.0] - 2026-12-10

- **调用图召回：工厂返回类型收窄 receiver/根推断（解析器 v103）**：
  `gen = _mk_generator()`（producer 是裸工厂函数名）后的 `gen.generate(...)`
  此前无类型证据——producer 链命中的是函数而非类，两条推断路径都回退全
  作用域扫描（多类文件上中止）。函数体 `return GeneratorAgent(...)` 现
  在索引时扫描（extractFactoryReturns），factoryTypeFor 在 producer 是
  裸名时解析工厂的返回类。量化（v102→v103，调用/未解析/歧义/外部）：
  AITester 30,966/356/3,226/58,191→**31,059**/**356**/**3,133**/58,191——
  **+93 真边、−93 歧义**（工厂中介的 receiver 调用：gen.generate(...)、
  agent._call_llm(...) 经 _mk_generator/_get_agent）；skillspector
  5,316/112/131/8,267→**5,319**/**112**/**128**/8,267——**+3 真边**。
  索引字段不变，重建索引后生效。

## [0.427.0] - 2026-12-10

- **调用图召回：纯模块导入的本地名绑定模块对象（解析器 v102）**：
  `import config`（Python，无 as 别名、imported 为空）与 `import config
  from './m'`（JS default）绑定本地名到整个模块对象，但 collectEdgeSymbols
  （仅具名导入）与 collectModuleAliasBindings（仅 dotted 别名）都不登记
  绑定——`config.LLMConfig(...)` receiver 调用无导入绑定，构造归因保持未
  解析。边现在携带 moduleLocal（pureModuleLocalName），buildImportBindings
  登记为模块对象绑定，receiver 构造调用收窄到绑定文件内的类。量化
  （v101→v102，调用/未解析/歧义/外部）：AITester 30,964/358/3,226/
  58,191→**30,966**/**356**/**3,226**/58,191——**+2 真边、−2 未解析**
  （test_base_agent_pure_logic.py 的 config.LLMConfig(...)——6 条边现已
  解析）；skillspector 不变。索引字段不变，重建索引后生效。

## [0.426.0] - 2026-12-10

- **类型证据：`new ClassName(...)` 生产者参与 receiver/根推断（解析器
  v101）**：inferOne 拒绝带 ctor 标记的生产者链（`x = new Class(...)`）——
  但剥 `new ` 后即类名，正是所需的类型证据（`collector = new
  InferenceUsageCollector(...)` → `collector.snapshot(...)`）。该拒绝是
  从引用链路径继承的过度守卫（调用结果不得误当引用）。receiver 与引用根
  的推断现在都接受 `new Class(...)` 生产者。量化（v100→v101，调用/未解析/
  歧义/外部）：AITester 30,964/358/3,226/58,191、skillspector 5,316/112/
  131/8,267——零增量（两语料的 `new Class(...)` 绑定均经中间变量中转）；
  能力由单元测试覆盖。索引字段不变，重建索引后生效。

## [0.425.0] - 2026-12-10

- **修复：长多行签名不再截断方法体（解析器 v100）**：pythonHeaderEnd 的
  括号配平扫描上限 40 行——参数行内注释密集的签名（真实 generator.py 的
  generate 跨 80+ 行）在上限内未闭合，header 扫描返回 def 行自身，
  pythonBlockEnd 把签名闭括号行（缩进=def 缩进）当块结束，截断方法体
  （实测：generate 251-329 应为 251-450）。截断尾部内的调用点全部失去
  owner，self receiver 收窄与闭包链推断静默漏过。上限提升到 200 行。量化
  （v99→v100，调用/未解析/歧义/外部）：AITester 30,960/358/3,230/58,191→
  **30,964**/**358**/**3,226**/58,191——**+4 真边、−4 歧义**（generator.py 的
  11 条继承方法边现已解析，此前 4 条）；skillspector 不变。索引字段不变，
  重建索引后生效。

## [0.424.0] - 2026-12-10

- **调用图召回：receiver 收窄沿推断类型的继承链上溯（解析器 v99）**：
  `agent._extract_python_code(...)`（agent: GeneratorAgent——继承 BaseAgent，
  方法声明在基类）收窄此前只匹配 candidate.parent === receiverType，未命中
  即返回全候选池，调用落入歧义。收窄现在沿推断类型的继承链上溯
  （inheritanceAncestors）：基类方法对子类实例有效。量化（v98→v99，
  调用/未解析/歧义/外部）：AITester 30,952/358/3,238/58,191→
  **30,960**/**358**/**3,230**/58,191——**+8 真边、−8 歧义**（继承方法
  receiver：`agent._extract_python_code()`、`agent._call_llm()`等）；
  skillspector 不变。索引字段不变，重建索引后生效。

## [0.423.0] - 2026-12-10

- **调用图召回：receiver 路径的作用域/闭包推断（解析器 v98）**：
  `agent._call_llm(...)`（agent 是形参、绑定在外层函数 run_task、调用点
  在 _generate_tests）此前无类型证据——receiver 路径的
  inferredReceiverType 只用了 receiverOriginFor 的三层作用域查找，而
  引用链路径（v97）已有作用域优先 → 闭包链 → 全作用域回退。receiver
  路径现在共享同一三级查找（originRecordForDynamicName +
  fullScopeInference）。量化（v97→v98，调用/未解析/歧义/外部）：
  AITester 30,917/358/3,274/58,191→**30,952**/**358**/**3,238**/
  58,191——**+35 真边、−36 歧义**（经外层作用域绑定的形参 receiver 调用）；
  skillspector 5,289/112/159/8,267→**5,316**/**112**/**131**/8,267——
  **+27 真边、−28 歧义**。九个解析器迭代以来单次最大召回增益。索引字段
  不变，重建索引后生效。

## [0.422.0] - 2026-12-10

- **引用归因：spy 模式的闭包链根推断（解析器 v97）**：
  `original_build = analyzer.build_prompt`（引用赋值在外层测试方法
  test_kwargs_passed_to_build_prompt、调用点在嵌套 spy 函数 _spy_build）
  保持未解析——v96 的作用域优先扫描只查调用点自身作用域，绑定在闭包链
  上一层。现在沿调用点作用域的词法父链上溯（closureChainInference，
  v91 口径防环）直到找到绑定根名的作用域；链未命中才回退全作用域扫描。
  量化（v96→v97，调用/未解析/歧义/外部）：AITester 30,916/358/3,274/
  58,191→**30,917**/**358**/**3,274**/58,191、skillspector 5,288/112/159/
  8,267→**5,289**/**112**/**159**/8,267——**+2 真边**（两语料的 spy 模式
  引用站点）；两语料的 spy 站点现已解析。索引字段不变，重建索引后生效。

## [0.421.0] - 2026-12-10

- **引用归因：多类根绑定的调用点作用域优先推断（解析器 v96）**：
  `original = transformer.transform`（transformer 在不同测试方法里绑到
  不同类——test_a → RemoveNotTransformer、test_b → RaiseTransformer）
  保持未解析——v92 的跨作用域扫描要求全部记录推断出同一类，任一兄弟
  绑定到其他类即中止整个归因。调用点自身的作用域现在优先扫描：命中
  该作用域（owner 匹配）且解析出类的记录立即收窄；仅当该作用域无记录
  时回退全作用域扫描（v92 口径——引用赋值在外层函数的 spy 模式）。
  量化（v95→v96，调用/未解析/歧义/外部）：AITester 30,915/359/3,274/
  58,191→**30,916**/**359**/**3,274**/58,191——**+1 真边**；skillspector
  不变。索引字段不变，重建索引后生效。

## [0.420.0] - 2026-12-10

- **多行函数签名：形参类型注解与形参名跨闭括号行（解析器 v95）**：
  `def check(\n    state: AITesterState,\n)` 的参数列表在起始行被截断
  （空 `()` 捕获组）——闭括号前后续行的注解与形参名静默丢失。
  `joinMultilineSignature` 现在从签名起始行拼接闭括号行（与
  joinParenImportNames 同构），同时喂 collectScopeParamTypes（v94
  receiver 收窄）与 collectScopeParameters（遮蔽守卫表）。量化
  （v94→v95，调用/未解析/歧义/外部）：AITester 30,913/359/3,276/
  58,191→**30,915**/**359**/**3,274**/58,191——**+2 真边、−2 歧义**
  （多行签名的注解形参）；skillspector 不变。索引字段不变，重建索引
  后生效。

## [0.419.0] - 2026-12-10

- **调用图召回：形参类型注解收窄 receiver 调用（解析器 v94）**：
  `def check(state: AITesterState)` 后的 `state.get_metrics(...)` 此前无
  类型证据——extractReceiverTypes 只认以 `=`/`;` 结尾的赋值/注解形态，
  裸函数形参不带 receiverType，注解形参上的 receiver 调用落入全仓库同名
  函数的歧义池。函数/方法签名的形参类型注解（`agent: ExecutorAgent`）
  现在按作用域提取（collectScopeParamTypes，按作用域名键——兄弟函数同名
  形参不同类型时按作用域隔离），siteForNarrowing 把 receiver 候选收窄到
  注解类的同名方法。量化（v93→v94，调用/未解析/歧义/外部）：AITester
  30,912/359/3,277/58,191→**30,913**/**359**/**3,276**/58,191、skillspector
  5,286/113/160/8,267→**5,287**/**113**/**159**/8,267——**+2 真边、−2 歧义**
  （`state.get_metrics()`、`collector.record_usage()` 经注解形参；86 个
  注解函数验证已解析）。索引字段不变，重建索引后生效。

## [0.418.0] - 2026-12-10

- **调用图召回：动态导入字面量 receiver 经模块绑定归因（解析器 v93）**：
  `tr = importlib.import_module("src.x.y")` 后的 `tr.fn(...)` /
  `tr.Class(...)` / `fn = gen.normalize_key` + bare 调用此前无证据——
  字符串字面量参数在源码遮蔽下丢失（遮蔽文本中既无绑定来源也无模块
  路径）。动态导入绑定现在从**原始文本**提取
  （`extractDynamicModuleBindings`），其来源记录的 producer 携带模块点链，
  `buildModuleDottedMap` 把点链映射到仓库文件（各级包后缀），
  `dynamicModuleCandidates` 把 receiver 调用与引用链归因到模块文件的
  顶层定义（含模块文件内声明的类）。保守边界：点链不命中仓库文件时
  保持未解析。同一解析也喂 v78 引用链（`key = gen.normalize_key`）。
  量化（v92→v93，调用/未解析/歧义/外部）：AITester 30,896/372/3,280/
  58,191→**30,912**/**359**/**3,277**/58,191——**+16 真边、−13 未解析、
  −3 歧义**（动态导入 receiver：`tr.reset_trace_file_locks()`、
  `gen.normalize_example_key` 引用链等，抽查验证）；skillspector 不变。
  索引字段不变，重建索引后生效。

## [0.417.0] - 2026-12-10

- **引用归因：实例属性链推断链根的类型类（解析器 v92）**：
  `original_build = analyzer.build_prompt`（analyzer 是
  `LLMAnalyzerBase(...)` 构造实例，spy 包装模式：引用赋值与调用在不同
  作用域）此前无归因——两段链的链根 analyzer 是实例而非类，
  classMethodCandidates 未命中、moduleMemberCandidates 落空。
  referenceTargetCandidates 现在经跨作用域扫描根名的来源记录（producer
  链命中的仓库类名即构造实例的类型）推断类型类，归因到该类的同名方法。
  保守边界：根名在不同作用域绑定到不同类（多类文件）保持未解析——无
  唯一证据。量化（v91→v92，调用/未解析/歧义/外部）：AITester
  30,896/372/3,280/58,191、skillspector 5,286/113/160/8,267——均零增量
  （两语料的 spy 模式根名均多类绑定）；能力由单类实例文件的单元测试
  覆盖。索引字段不变，重建索引后生效。

## [0.416.0] - 2026-12-10

- **调用图召回：跨文件模块顶层别名解析（`alias = original`，解析器
  v90）**：`_m1_metrics.py` 的 `_suite_has_effective_pass =
  suite_has_effective_pass`（模块顶层别名赋值）+ 调用方
  `from m1 import _suite_has_effective_pass` + bare 调用此前无证据——
  导入绑定止步 m1.py，别名赋值只喂引用归因路径（无本地赋值时从不
  触发）。`bareReferenceCandidates` 现在经绑定文件的模块顶层别名
  （`alias = original`，origin 记录 producer 为裸标识符）解析到
  original 的定义，深度上限防循环别名；`widenCandidatesByBinding`
  对只导入别名的调用方加同一回退。量化（v89→v90，调用/未解析/歧义/
  外部）：AITester 30,882/386/3,280/58,191→**30,896**/**372**/3,280/
  58,191——**+14 真边**（16 个 _suite_has_effective_pass 站点 →
  pytest_output.py，抽查验证）；skillspector 不变。索引字段不变，
  重建索引后生效。
- **修复：闭包父链无限振荡（解析器 v91）**：`closureSourceForName`
  的词法父链上溯在 v86 重写时丢失了防环防御——行号区间互相包含的
  对象字面量方法（test/util-edges.test.js 的 writeText/readText）使
  上溯无限振荡，含此类文件的语料索引构建挂死。`visited` 集合保证
  终止；`emitClosureOrigins` 的重名处理抽为 `emitClosureForSameName`
  （复杂度 16→14，清除被挂起掩盖的陈旧索引债务）。量化：挂起文件
  现 ~40ms 完成索引；非振荡语料行为不变（v86 重名闭包测试全过）。
- `test/callgraph.test.js`（+4，v90/v91）：跨文件别名解析（m1 内部
  与调用方归因）；循环别名链终止；振荡作用域区间终止；单实例闭包
  行为不变。

## [0.415.0] - 2026-12-09

- **导入边修复：圆括号导入头行的行尾注释不再吞首个符号（解析器
  v89）**：多行圆括号 from-import（`from x import (\n a,\n b,\n)`）自
  v77 起拼接，但当头行带行尾注释——开括号后紧跟的极常见 `# noqa: E402`
  lint 豁免——注释文本粘到首个符号名上（`# noqa: E402
  check_postcondition_consistency`），# 前缀检查把整个首个符号丢弃。
  导入边因此缺该符号，调用归因失去绑定（AITester 的 smt_witness_batch.py：
  `solver = check_postcondition_consistency` + `solver(...)` → 未解析，
  另有 14 个同型站点）。注释现在在拼接前从头部剥离。量化（v88→v89，
  调用/未解析/歧义/外部）：AITester 30,867/392/3,289/58,191→
  **30,882**/**386**/**3,280**/58,191——**+15 真边、−6 未解析、−9 歧义**
  （均经恢复的导入绑定）；skillspector 不变。索引字段不变，重建索引后
  生效。

## [0.414.0] - 2026-12-09

- **调用图召回：构造结果 receiver 的类型推断（解析器 v88）**：
  `analyzer = GapFillAnalyzer(...)` 后的 `analyzer.parse_response(...)`
  此前无类型证据——来源记录的 producer 是构造调用 GapFillAnalyzer，
  而 narrowByParent 只消费**标注**的 receiverType，构造对象上的
  receiver 调用落入全仓库同名方法的歧义池（AITester 的
  oracle_quality_replay 单一文件即 460 处）。现在来源 producer 链
  命中的仓库类名推断 receiverType——候选收窄到该类的同名方法
  （继承链上最近的具体类胜出，与 v57 标注类型语义一致）。producer
  非仓库类名（`re.compile`、调用结果）不推断。量化（v87→v88，
  调用/未解析/歧义/外部）：AITester 30,645/392/3,511/58,191→
  **30,867**/**392**/**3,289**/58,191——**+222 真边、−222 歧义**
  （构造 receiver：`manager.get_status()`、`analyzer.parse_response()`
  等）；skillspector 5,217/113/229/8,267→**5,286**/**113**/**160**/
  8,267——**+69 真边、−69 歧义**。迭代 campaign 以来单次最大召回增益。
  索引字段不变，重建索引后生效。

## [0.413.0] - 2026-12-09

- **调用图召回：纯引用三段链归因（`mod.Class.method`，解析器 v87）**：
  `original_execute = exec_mod.ExecutorAgent.execute`（导入别名模块绑定 →
  类 → 方法，monkey-patch 保存/恢复模式）后的 `original_execute(...)`
  此前未解析——引用归因两段链封顶（`Class.method` / `mod.fn`），三段
  及以上无逐段证据。现在链根经唯一导入绑定解析到仓库文件、中段是
  **该文件内声明的类**时，归因到该类在绑定文件中的同名方法。保守边界：
  绑定多来源、类不在绑定文件（包代表文件与定义文件分离）、无同名方法
  均保持未解析；四段及以上与嵌套类（`Class.Inner.method`）仍无逐段
  证据。量化（v86→v87，调用/未解析/歧义/外部）：AITester 30,643/394/
  3,511/58,191→**30,645**/**392**/3,511/58,191——**+2 真边**（run_b8_
  injection.py 的 monkey-patch 保存/恢复站点 → executor.py 的
  ExecutorAgent.execute，抽查验证）；skillspector 不变。索引字段不变，
  重建索引后生效。

## [0.412.0] - 2026-12-09

- **调用图召回：重名嵌套函数的闭包搬运（解析器 v86）**：skillspector
  的 monkey-patch 模式 `orig_init = LLMAnalyzerBase.__init__` + 每个
  测试方法内各自定义的嵌套 `_patched_init` 此前调用未解析——闭包搬运
  要求内层作用域名在文件内唯一，`_patched_init` 在每个测试方法里重名，
  整族被跳过。各实例对被捕获名字的闭包来源（生产者链）完全一致时即可
  安全搬运（归因目标由生产者链决定，与归属方法名/绑定行号无关）；来源
  不同或不可解析的实例保守跳过。量化（v85→v86，调用/未解析/歧义/外部）：
  skillspector 5,195/137/229/8,265→**5,217**/**113**/229/8,267——
  **+22 真边**（22 个 monkey-patch 站点 → llm_analyzer_base.py 的
  LLMAnalyzerBase.__init__，抽查验证），六个解析器迭代以来 skillspector
  最大的语料增量；AITester 30,643/394/3,511/58,191→**30,643**/**394**/
  3,511/58,191（其自身重名闭包 +2 边）。索引字段不变，重建索引后生效。

## [0.411.0] - 2026-12-09

- **调用图召回：类名 receiver 经跨文件类属性绑定归因（解析器 v85）**：
  `ExecutorAgent._extract_x(...)`（tests 从另一文件调用类的 staticmethod
  绑定属性）此前无证据——v84 把类属性来源记录（`ExecutorAgent._extract_x =
  staticmethod(fn)`）登记在**声明文件**的来源表里，引用归因只查**调用
  文件**的来源表，调用保持未解析。现在 receiver 为仓库类名时按调用方
  的导入绑定定位声明文件（多文件类声明不给证据），跨文件查类属性记录，
  用声明文件的绑定按 v78 引用规则归因。另：类属性绑定是定义性记录
  （被引用的 fn 在模块级可见）——无调用点的文件同样登记（此前的来源
  提取按调用点范围跳过整个文件）。量化（v84→v85，调用/未解析/歧义/
  外部）：AITester 30,613/426/3,511/58,189→**30,643**/**396**/3,511/
  58,189——**+30 真边**（tests → executor_imports/executor_output/
  executor_runtime 的 staticmethod 目标、executor_modes 内部），五个
  解析器迭代以来最大的语料增量；skillspector 不变。索引字段不变，
  重建索引后生效。
- **架构债务偿还（×2）**：v85 的类名分支把 `applyReferenceOrigin-
  Candidates` 推到复杂度 15、wanted 豁免把 `collectScopeBindings` 推到
  15——架构门禁的基线棘轮对任何新高复杂度函数报警。两支抽为
  `classReceiverReferenceOrigin` / `wantedAllows`，复杂度回到 14、
  高复杂度函数归零；行为不变（v85 测试套件钉住）。

## [0.410.0] - 2026-12-09

- **调用图召回：模块级类属性绑定归因 self.attr(...) 调用（解析器
  v84）**：AITester executor 模式 `ExecutorAgent._execute_docker =
  execute_docker`（模块底部运行期类属性赋值）后的
  `self._execute_docker(...)` 此前无证据——self. 属性赋值只在方法内
  记录来源（owner 为所属类），模块底部的 `Class.attr = fn` 绑定不进
  receiverOrigins，调用回落按变量名匹配（未解析——_execute_docker
  本身无定义）。现在绑定以 owner = 被赋值的类登记来源，lookupOrigin
  的类层查询从该类的任意方法命中，v80 self 分支按 v78 引用规则归因。
  `X.attr = staticmethod(fn)` 包装解包取参数（真实引用）；包装目标在
  绑定文件内不可见时保守不猜（与裸标识符引用同口径）。`self.x: T = …`
  注解形态也登记来源（此前冒号隔断正则）。量化（v83→v84，调用/未解析/
  歧义/外部）：AITester 30,611/428/3,511/58,189→**30,613**/**426**/
  3,511/58,189——**+2 真边**（_execute_docker/_execute_sandboxed →
  executor_modes），四轮解析器迭代以来的首个非零语料增量；
  skillspector 不变。索引字段不变，重建索引后生效。
- **架构债务偿还**：`parseBindings`（v84 的类属性分支）把函数推到
  圈复杂度 17——架构门禁的基线棘轮对任何新高复杂度函数报警。Python
  与 JS 家族绑定抽为 `pythonBindings` / `jsBindings` helper（类属性
  绑定抽为共享的 `classAttrBinding`），复杂度回到 14、高复杂度函数
  归零；行为不变（v84 测试套件钉住）。

## [0.409.0] - 2026-12-09

- **调用图召回：`export * as ns` 再导出解析到真实模块（解析器 v83）**：
  barrel 的 `export * as ns from './impl'` 导出的 ns 命名空间对象此前
  无从解析——再导出边 symbols 为空（`reexportEdgeNames` 返回 null），
  再导出表不登记，消费者 `import { ns } from './barrel'` 的绑定止步
  barrel——`ns.fn()` 在 barrel 无模块级 fn（未解析），或落入全仓库
  同名定义的歧义池。现在 namespace 名随 export-from 边落盘
  （`edges[].namespace`，v82 的载体），buildReexportMaps 登记独立的
  namespaces 表，resolveReexportOrigins 把 ns 解析到真实模块文件——
  addImportBinding 既有的唯一来源延伸把消费者绑定带到 impl.js，
  v79 模块分支把 `ns.fn()` 归因到该文件的模块级同名定义；多来源
  命名空间再导出判歧义。量化（v82→v83，调用/未解析/歧义/外部）：
  AITester 30,611/428/3,511/58,189、skillspector 5,195/137/229/
  8,265——两语料均无 `export * as ns`，增量 0；收益由 4 个新测试
  覆盖（含真实 buildIndex 端到端）。索引字段不变，重建索引后生效。

## [0.408.0] - 2026-12-09

- **调用图召回：`import * as ns` 命名空间绑定收窄 receiver 调用（解析器
  v82）**：`import * as ns from './impl'` 后的 `ns.fn(...)` 对仓库内
  目标无可用证据——`imports[].namespace`（v53）只参与外部证明（node:
  协议模块），相对命名空间导入不产生绑定，`ns.fn()` 落入全仓库同名定义
  的歧义池或保持未解析。现在 `edges[].namespace` 随边落盘，
  buildImportBindings 登记命名空间名 → 目标文件的模块对象绑定，v79 模块
  分支把 `ns.fn()` 收窄到绑定文件的模块级同名定义，receiverScope 把
  `ns.Foo()` 构造调用限定到绑定文件；多文件命名空间绑定（barrel）保守
  不猜。量化（v81→v82，调用/未解析/歧义/外部）：AITester 30,611/428/
  3,511/58,189、skillspector 5,195/137/229/8,265——两语料均无相对命名
  空间导入，增量 0；收益由 5 个新测试覆盖（含真实 buildIndex 端到端）。
  索引字段不变，重建索引后生效。
- **架构债务偿还**：`applyReferenceOriginCandidates`（v80 的 self
  属性分支）把函数推到圈复杂度 17——架构门禁的基线棘轮对任何新高
  复杂度函数报警，而 v80 验证读到陈旧缓存索引使回归未被发现。共享
  归因核心抽为 `attributeViaReferenceOrigin`（bare 与 self 两条
  路径都委托），复杂度回到 14、高复杂度函数归零；行为不变（v80 测试
  套件钉住）。

## [0.407.0] - 2026-12-09

- **调用图召回：单段模块别名建立绑定（`import impl as mod`，解析器 v81）**：
  `import impl as mod` 后的 `mod.fn(...)` 此前无可用证据——
  `collectModuleAliasBindings` 只登记 dotted 形态（alias.from 含点），
  单段模块别名不产生绑定，`mod.fn()` 落入全仓库同名定义的歧义池或保持
  未解析。现在 **symbols 为空** 的 import-as 边一律登记模块对象绑定——
  单段（`import impl as mod`）、dotted（`import pkg.mod as pm`，v69）与
  Dart `import 'm.dart' as p` / Rust `use m as p` 对称形态同判；receiver
  调用按 v79 模块分支收窄到绑定文件的模块级同名定义，构造调用经
  receiverScope 限定到绑定文件。具名符号别名（边带 symbols：Kotlin
  `import Foo as Bar`、PHP `use User as U`、Go `import f "pkg"`）仍走
  collectEdgeSymbols 具名路径，不进模块别名收窄——symbols 为空才是
  判据而非 dotted 形态。量化（v80→v81，调用/未解析/歧义/外部）：AITester
  30,611/428/3,511/58,189、skillspector 5,195/137/229/8,265——两语料
  4,902 处单段 import-as 均为 numpy/pandas 等外部包（无仓库边），增量
  为 0；收益由 5 个新测试覆盖（含真实 buildIndex 端到端）。索引字段
  不变，重建索引后生效。

## [0.406.0] - 2026-12-09

- **调用图召回：self/this/cls 属性调用的纯引用归因（解析器 v80）**：
  `self.handler = mod.fn` 后的 `self.handler(...)` 调的是被引用函数
  本身——属性绑定记录（归属所属类）自 v78 起就带纯引用 `ref` 标记，但引用
  归因此前只处理 bare 调用，该调用点回落按变量名匹配（未解析或被同名
  函数误认领）。现在 receiver 为 self/this/cls 的调用按调用点作用域查
  属性名的纯引用来源（方法内局部绑定 → 所属类属性记录 → 模块顶层），
  沿用 v78 三种目标口径（类方法限声明文件 / 模块成员限唯一导入绑定 /
  裸标识符）与"多绑定全部解析、解析不全放弃归因"。保守边界：调用结果
  （无 ref）与嵌套属性链（`self.a.b.handler`）保持原口径；`cls.x = …`
  与 `self.x` 对称登记来源；self/this/cls receiver 的属性名进入来源
  提取范围。量化（v79→v80，调用/未解析/歧义/外部）：AITester
  30,611/428/3,511/58,189、skillspector 5,195/137/229/8,265——两个
  真实语料零样本零增量（由 8 个新测试覆盖，含走真实 buildIndex 的
  端到端用例）。索引字段不变，重建索引后生效。

## [0.405.0] - 2026-12-05

- **调用图召回：模块别名接收者按唯一导入文件收窄（解析器 v79）**：
  `from skillspector.nodes.analyzers import static_patterns_memory_poisoning
  as mp_module` 后的 `mp_module.analyze(...)` 此前无可用证据——
  `candidatesByHint` 只在接收者是**类**时按 `classPaths.get(receiver)` 收窄，
  模块别名被当作无类型局部变量，落入全仓库 16 个同名 `analyze` 的歧义池。
  现在接收者名不是仓库类、且其导入绑定唯一解析到仓库文件时，把候选收窄到
  该文件的**模块级**同名定义。保守边界：接收者名恰是仓库类时仍走类方法路径
  （类声明文件与导入目标不符也不跨文件猜），绑定多来源或目标文件没有模块级
  同名定义时保持歧义。量化（v78→v79，调用/未解析/歧义/外部）：AITester
  30,268/428/3,854/58,189→**30,611**/428/**3,511**/58,189，
  skillspector 4,954/137/470/8,265→**5,195**/137/**229**/8,265——
  **+584 真边、−584 歧义**，未解析与外部不变；逐边 A/B diff：AITester
  +343/−0、skillspector +241/−0，新增边抽查均为真实模块别名调用
  （`pricing.load_price_table`、`gen.load_price_table`、`sa.main`、
  `behavioral_ast.node`、`mp_module.analyze`、`_agent_cli.is_available` 等）。
  索引字段不变，重建索引后生效；新增 4 个 v79 测试。

## [0.404.0] - 2026-12-04

- **调用图召回：纯引用来源的 bare 调用归因到被引用的方法/函数本体（解析器
  v78）**：`orig_init = LLMAnalyzerBase.__init__` 后的 `orig_init(...)`、
  `strip = static_runner._strip_markdown_structure` 后的 `strip(...)` 调用
  的是被引用符号本身，此前只按变量名找候选——未解析、被同名函数误认领，
  或因变量名恰是 `strip` 被当成 Python 内置方法。`receiverOrigins` 新增
  可选 `ref` 标记（全部绑定右侧都是无调用括号的纯引用；`Class.method()`
  的调用结果与 self/this 根引用不带标记），bare 调用据此归因：① 仓库类
  链根限定该方法的**声明文件**；② 模块链根经唯一导入绑定限定绑定文件内
  的模块级定义；③ 裸标识符取本文件定义或导入绑定原名——只有形参/局部
  变量同名时不跨文件猜。多分支绑定要求每条生产者都解析且目标并集唯一，
  证据不全不建边。量化（v77→v78，调用/未解析/歧义/外部）：AITester
  30,243/453/3,854/58,189→**30,268**/**428**/3,854/58,189，skillspector
  4,929/142/483/8,272→**4,954**/**137**/**470**/**8,265**——净 **+50 真边、
  −30 未解析、−13 歧义**；归一化逐边 A/B diff：AITester +26/−1、
  skillspector +25/−0，唯一丢失边是 `real = cbd._h2_structure_drift`
  此前误指另一测试文件的同名函数。新增可选
  `files[].receiverOrigins[].ref`（schema v10 不变），重建索引后生效；
  新增 6 个 v78 测试。

## [0.403.0] - 2026-12-04

- **调用图召回：Python 圆括号多行 from-import 的具名列表整体丢失（解析器
  v77）**：`from x import (\n a,\n b,\n)` 这一极常见的真实写法此前
  `imported` 为空——依赖边没有 symbols、导入绑定缺失，bare 调用全部落成
  多候选歧义。修复：deps.js 的 `joinParenImportNames` 拼接到闭括号行并
  剥圆括号（单行圆括号形态、括号内尾随注释均生效，循环跳过已消费续行）；
  import-provenance 对 bare Python specifier 按仓库**模块链**（每个 .py
  路径的全部点链后缀，__init__.py 映射到目录）保守判定——整链命中
  （sys.path 式 `from emse_dsl_diag3 import x` 命中仓库
  experiments/emse_dsl_diag3.py）才不判外部，末段同名巧合
  （`langgraph.graph` 对仓库 graph.py）不算（该潜在误判正由具名捕获
  修复暴露、会丢真边）；`str.format` 入 Python 内置方法表。量化
  （v76→v77）：AITester 29554/493/4458/58234→**30243**/453/**3854**/
  58189（+689 真边、−604 歧义、−40 未解析），skillspector
  4845/145/567/8269→4929/142/483/8272（+84 真边、−84 歧义）；归一化逐边
  A/B diff 验证两语料**零边丢失**，新增边恰为导入目标家族（e2e_probe
  fail×204/ok×70、workflow _should_debug×49、分析器 node×83 等）。同为
  导入/归因口径、索引字段不变、重建索引后生效。

## [0.402.0] - 2026-12-04

- **调用图精度：跨文件再导出的外部证明与 DOM 全局 receiver（解析器
  v76）**：v74/v75 诊断暴露两个精度缺口。① `import { act } from
  './dom-harness.mjs'` 留下 61 个 `act(...)` 未解析——定义文件里
  `act = React.act` 是外部 React 模块的成员；对偶地 `import { React }
  from './dom-harness.mjs'`（再导出真实 npm react）让
  `React.createElement(...)` **建了两条假边**到桩 React 的
  createElement。修复：调用名/receiver 链根经**唯一导入绑定**解析到仓库
  定义文件时，按定义文件的模块级来源与外部绑定裁决 external
  （`externalByCrossFileBinding`）——多来源/非唯一绑定不猜、仓库真定义
  的再导出仍是真边。② `document.createElement('div')` 也建假边到同名
  桩函数：receiver/链根为 `document`/`window`/`globalThis` 且无类型证据
  时，约 30 个 DOM 文档/元素方法按外部处理（`DOM_METHODS`），与内置
  实例方法快捷判定同证据门（仓库类名 receiver 仍优先生效）。量化
  （v75→v76）：自仓库未解析 545→**484**（61 个 act 站点翻转外部）、
  **共消除 4 条假边**；AITester 与 skillspector 逐边 diff **完全不变**，
  除新代码自身自调用外无新增边。同为归因口径、索引字段不变、重建索引
  后生效。新增 4 个 v76 测试。

## [0.401.0] - 2026-12-04

- **调用图召回：2 万全库边上限静默丢弃最大语料近三分之一的真边、并使
  诊断计数不完整；提升至 5 万并改为计数模式披露弃边（解析器 v75）**：
  用无上限预算复测 AITester 得真实归因调用边 **29,554 条**——旧上限静
  默丢弃 9,554 条真边（32%），且上限处的提前退出中断了整个裁决循环，
  截断尾部的未解析/歧义/外部站点从此不计（此前报告的
  388/3595/48378 均为部分计数）。修复：`MAX_CALL_EDGES_TOTAL`
  20000→50000（三语料全覆盖并留约 70% 余量；裁决成本本就以调用点总数
  为界、单文件上限已兜底），触顶后进入计数模式——继续裁决其余站点、
  上限外的边不存但记 `edgesDropped`，截断语料的歧义/未解析/外部计数
  从此完整。`buildCallEdges` 新增可选第 6 参 `{ maxEdges }`（测试/诊断
  注入）；索引新增可选 `stats.callsEdgesDropped`，status 的结构化
  `callGraph` 输出与两处渲染（CLI `(N more edge(s) beyond the global
  cap)`、面板 locale“全库上限外另弃 N 条边”）均予披露，与既有布尔
  `callsTruncated` 并列。量化：AITester 报告变为完整稳定的
  29,554/493/4458/58234（原为截断的 20000/388/3595/48378），9,554 条
  此前被弃真边全部保留；skillspector（4845）与自仓库（7645）未触顶、
  仅随语料新增测试站点微动。新增/更新 3 个测试（弃边计数、小上限注入
  的触顶后裁决、状态渲染）。

## [0.400.0] - 2026-12-04

- **调用图精度：JS/TS 模块对象（默认导入/require 默认/npm 声明 specifier）
  与解构绑定的外部证明；v71 内置快捷判定改为需要仓库根来源证据
  （解析器 v74）**：继 v73 诊断后，自仓库仍有 910 未解析（client.js 的
  273 个 `h = React.createElement` 别名、84 个从外部 React 解构的 hooks、
  JSDOM/act 等）与镜像假边（`path.resolve`→同文件 resolve、
  `assert.fail`→verify-branches:fail、本地容器 `.set()/.add()/.push()`
  被模块级同名助手认领）；AITester 暴露 72 条 `m.group(1)`、46 条 `.count()`、
  2 条 `str.find(` 假边。四个独立缺口：对象解构不记来源、无调用括号的
  纯引用产地丢失、JS 默认导入/require 本地名不在 boundModules、非 node: 的
  JS specifier 一律拒收（package.json 声明的 react 无法证明外部）。修复：
  parseBindings 记解构来源、producerOf 接受成员链/裸标识符产地、
  producerProof 把外部模块绑定链根计入外部证明、bareCallOriginIsExternal
  为 bare 调用作来源外部裁决、来源收集扩展到 bare 调用名、内置快捷判定改由
  originPotentiallyRepo（含沿文件来源表回溯）门控（裸循环变量产地不再
  阻塞快捷判定——这正是该绑定首翻时把 AITester 歧义推高 +617 的回归点）；
  deps.js 记 `const NAME = require('mod')` 默认绑定（同行参数 require 不串名）、
  import-provenance 接受 npm 声明 specifier、stack 收集
  externalNpmSpecifiers（workspace/file/link 排除）、indexer 传入第 5 参。
  三语料量化（未解析/歧义/外部）：AITester 393/3837/47878→388/**3595**/48378、
  skillspector 169/567/8245→**145**/567/8269、自仓库 910/1192/23043→
  **544**/**1162**/23485。逐站点 A/B 边 diff 验证：AITester 消除 **120 条假边**、
  因假边不再占用 2 万全库边上限而**收回 132 条真边**（此前被截的 Synth
  fixture 方法族）；skillspector 仅未解析改善；自仓库消除 **14 条假边**
  （调用边 7630→7624）。已知残留债务（新增 1 条假边）：保守门控使
  src/symbols.js 的 `const { symbols } = cppScanTypeDeclarations(...)` +
  `symbols.push(...)` 不走快捷判定，被同文件唯一候选 `push` 箭头认领，
  待返回类型推断（后续解析器版本）解决。索引字段：新增可选
  stack.externalNpmSpecifiers（缺省视为未声明、回到 node:-only 口径），
  files[].receiverOrigins 采集范围扩至对象解构；需重建索引生效。

## [0.399.0] - 2026-12-04

- **调用图覆盖：单文件 500 调用点上限静默截断大文件调用图；提至 4000 并
  增加诚实披露（解析器 v73）**：调查 client.js 的 useState 类 hook 调用
  为何从不出现在任何统计时发现——client.js 在 5,425 行的第 2,009 行就触
  及单文件上限，后三分之二的调用被无声丢弃。问题系统性存在：本仓库 229
  个文件中 13 个命中上限（含 src/symbols.js、src/indexer.js、src/deps.js
  三个核心源文件），AITester 16/1000（实验脚本），skillspector 2/181。
  修复：`MAX_CALL_SITES_PER_FILE` 500→4000（三语料最大单文件远不及此），
  `extractCalls` 命中上限时返回 `callSitesTruncated`，索引记可选
  `files[].callSitesTruncated` 并由 `stats.callSitesTruncatedFiles` 汇总，
  status 的 `Call graph:` 行与面板概览统计独立于全库边预算披露
 （`(N file(s) call-site capped)`）。量化：可见调用点自仓库 24,843→32,775
 （+7,932）、AITester 88,666→92,739、skillspector 13,412→13,826；归因
  调用边自仓库 5,879→**7,626（+1,747，按目标聚合的 A/B 边 diff 验证零
  丢失）**、skillspector 4,594→4,845（+251）；AITester 仍受 20,000 全库
  边上限约束。新增的 unresolved/ambiguous 是此前不可见站点的诚实披露
 （自仓库 unresolved 238→910，其中 client.js 占 633：`h` 别名 273、
  React 解构 hook 84、已记录的 act 再导出 64 等）——这两个外部绑定缺口
  已量化为下一轮诊断目标。
- 新增 5 个上限披露测试 + status 行渲染测试（内联索引构造截断场景）。

## [0.398.0] - 2026-12-04

- **调用图准确性：字面量 receiver 的方法调用不再建假边（解析器 v72）**：
  自仓库 unresolved 榜首 `repeat`（50 站点）全是 `'a'.repeat(40)` 这类
  字符串字面量调用；遮蔽器把字符串/数字/正则字面量连同引号整体抹成
  空白，`'x'.split(...)`、`"".padStart(...)`、`` `${x}`.trim() ``、
  `/re/.test(s)`、`40..toFixed(2)` 全部塌缩成与真 bare 调用无异的站点：
  同名仓库函数单候选时建假边，无候选时计入假召回缺口。修复：
  `isAnonymousReceiver` 在遮蔽行判定调用名前的点号由非标识符、非
  `)`/`]`/`}`/`?` 字符开始（连续点号计数区分 `40..x` 与展开 `...f(`），
  提取层记可选 `receiverAnonymous` 字段，归因层在候选枚举前裁决——
  语言内置实例方法表或通用原型方法表命中计 external、表外名称计
  unresolved，绝不建仓内边。`)`/`]`/`}`（求值结果 receiver）与 `?`
  （可选链）刻意排除：这些 receiver 可能指向仓库对象，保持既有 bare
  候选口径（已知债务，需数据流分析）。量化：自仓库 unresolved 288→238
  （repeat −50）、ambiguous 不变、无真边丢失；AITester **消除 1 条假边**
 （`"{} 模型 × …".format(...)` 此前被误归因到仓库的
  `utils/logging_utils.format`），另因 20,000 边上限截断点移动多披露
  1 条此前被静默丢弃的真边；skillspector 逐字段不变。剩余最大自索引
  unresolved 块 `act`（61 站点，harness 里 `const act = React.act` 再
  导出）需要跨文件外部别名证明——AITester/skillspector 均为 0 站点，
  按项目判定标准记为已知债务，不为此引入 schema 级机制。
- 新增 9 个测试覆盖各裁决分支（含旧索引缺字段时的兼容口径）。

## [0.397.0] - 2026-12-04

- **调用图准确性：无类型证据 receiver 的 Python 内置实例方法调用计 external
  （解析器 v71）**：诊断驱动修复链第四轮，与 v70 的 JS 机制对称。AITester
  6,593 个歧义点中 `get` 独占 4,627——全是 `row.get(…)`/`state.get(…)` 这类
  局部字典访问（receiver 无任何类型证据），仓库内又有多个 `get` 定义，于是
  单候选建假边、多候选产假歧义。修复：`PY_BUILTIN_INSTANCE_METHODS`
  （dict/list/set/str/bytes/datetime/re/pathlib/hashlib 成员）与 JS 表并入
  `BUILTIN_INSTANCE_TABLES`，`isUntypedReceiverBuiltinCall` 按语言选表并要求
  五轴证据全空（导入绑定/赋值来源/本地类/指向仓库类的类型标注/自引用）。
  同一轮还修复了 v70 的一个回归（最小复现发现）：`this.push()` 在自定义了
  `push` 的 JS 类里曾被误判 external——自引用 receiver（this/self/cls/super）
  现在一律走 owner/继承链收窄；`receiverType` 只在指向**仓库类**时算证据
  （`seen = new Map()` 推断出的 `Map` 不算，否则会给本仓库模块级 `set` 帮助
  函数建 26 条假边——第一版实现踩了这个坑，已修正并有守卫测试）。
  量化：AITester ambiguous 6,593→**3,097（−53%）**（`get` 4,627→1,231，余下
  的带真实类型证据、按设计保持歧义）；skillspector 保留全部真边、**消除 7
  条假边**（逐个核对源码均为 pathlib `Path.resolve()`，此前被误归因到仓库
  `input_handler.resolve` 方法）、unresolved 182→167；自索引仅因新增测试与
  helper 多 4 条边，ambiguous/unresolved 与基线逐项一致。AITester 新出现的
  2 个 unresolved 是 20,000 调用边上限截断点随歧义外移而移动的结果——此前
  被静默丢弃，裁决本身未变。
- 基准对照修正：bench.mjs 的 receiver 来源/闭包捕获段此前用内置方法名
  （`findall`/`group`）做"误认领"诱饵，v71 会正确拦截它们，诱饵改为非内置
  名（`parse_pattern`），继续证明来源证据路径。
- 新增 10 个 Python 侧测试 + 4 个 JS 侧测试覆盖各裁决分支（含 v70 回归
  守卫与类型标注证据口径）。

## [0.396.0] - 2026-12-04

- **调用图准确性：无类型证据 receiver 的 JS 内置实例方法调用计 external
  （解析器 v70）**：诊断驱动修复链第三轮。diagnose:calls 先增加可选的
  ambiguous 明细收集（按名字/receiver/文件聚合 + 漂移守卫），结果一目了然：
  本仓库 524 个歧义点中 486 是 `.push()`、37 是 `.add()`——receiver 是
  `const x = []` 这类无类型证据的局部变量（字面量赋值不建 receiverOrigin），
  仓库内只要存在一个 `push` 定义就被错误归因：**单候选建假边，多候选真歧义**。
  修复：保守的 JS_BUILTIN_INSTANCE_METHODS 表 + isUntypedReceiverBuiltinCall
  （JS 语言 + 表内方法名 + receiver 三层类型证据全空才判定），与既有的索引外
  生产者证据合并为 externalByReceiverEvidence 在候选枚举前裁决；复杂度
  15→14 保住 arch 基线。量化：诊断口径 ambiguous 524→**31（−94%）**；
  索引 A/B calls 6079→5839（**−240 条假边**）、ambiguous 1658→942、
  external 16633→17595；AITester 与 skillspector **逐字段零差异**，零回归确证。
- 新增 7 个测试覆盖各裁决分支；诊断脚本补齐 ambiguous 明细能力。

## [0.395.0] - 2026-12-04

- **调用图准确性：`import a.b.c as alias` 模块别名参与构造归因（解析器
  v69）**：延续 R40 的诊断驱动方法。先对全部语料跑 diagnose:calls 分离
  信号与噪声——AITester 榜首 `_suite_has_effective_pass` 等经 grep 证实
  是**目标仓库自身的坏导入**（无 def，提取器如实正确报告）；模块级变量
  别名需值流分析，不解析为正确保守。真实缺口由最小双文件复现 + 临时
  instrument 定位：dotted import 边（symbols 为空）不建立本地绑定，
  `pm.Foo()` 缺 receiverScope（from-import 模块别名本有该机制）——
  instrument 还纠正了最初的方向误判。修复：collectModuleAliasBindings
  对 alias.from 含点的边建立绑定，构造调用收窄到唯一绑定文件（与
  from-import 对称）。量化：AITester unresolved 387→377（−10）；
  skillspector 与本仓库逐字段无变化。新测试 6 个（含方法调用的诚实
  歧义与无 alias 不建绑定）。复杂度经 helper 提取压回 15 以下、测试
  helper 重复块经内联去重，verify:arch PASS（0 high / 17 duplicate /
  score 65）。compatibility.md 版本链已更新。九项门禁全绿。

## [0.394.0] - 2026-12-04

- **调用图准确性：正则字面量不再产生假调用点（解析器 v68）**：
  由对本仓库自身跑 diagnose:calls 发现——未解析调用榜首 `b(20)` 在
  代码里根本不存在，真身是 `/\b(?:enum)\b/.test(...)` 的正则体被
  当代码扫描（maskSources 原先只遮蔽注释与字符串）。修复：`/` 处于
  表达式起点（行首 / `=([{,;!&|?<>+\-*%^~:` / return 尾部）判为正则
  开启，maskRegexChar 消费到配对 `/`（字符类内 `/` 不闭合、转义处理），
  仅 JS 家族启用，除法永不误判（两端必是操作数）。同时用 tripleQuoteStart
  提取与两个 Set 分发把 maskCodeChar/maskSources 复杂度压回 15 以下
  （arch 基线 0 high 约束）。量化：diagnose:calls 的 unresolved
  85→49（−42%）。新测试 9 个（假调用点消除/字符类/转义/除法安全/
  真实调用保留/非 JS 语言）。A/B：AITester 逐字段无变化；skillspector
  仅一个含正则文件的调用点归因修正（假 isLikelyUrl → 真实 .test，
  符号/边/统计不变）。另滚动 docs/benchmarks.md（v0.393.0 新口径
  数字：1000→64/22ms、5000→238/104ms，21× 余量）。九项门禁全绿；
  npm audit 0 漏洞。

## [0.393.0] - 2026-12-04

- **符号提取：JS/TS class 表达式与 Java/C# 单行 class/interface 成员
  （解析器 v67）**：补齐两个经 probe 确认的真实提取缺口。pushJsClassDecl
  新增 class 表达式分支——`const A = class {…}`、`const B = class Inner {…}`
  、`const C = class extends Base {…}`（具名取 class 后名字、匿名取绑定名，
  与 Function.prototype.name 语义一致；classify 等误匹配由前瞻挡住）；
  新增 pushJvmLikeOpenerMethods（Java/C# 共用）登记单行 class/interface
  开启行 `{` 之后的成员序列（方法体同行闭合按括号配平取 endLine、签名按
  分号切分、跨行方法体保持逐行主循环），与 JS 单行 class 扫描同构。
  两处修复同时消除假模块级调用点（已登记的方法头即定义行）。
  新增 15 个测试（class 表达式 8 + Java/C# 单行 7，含反例与假调用点
  消除断言）。A/B：AITester 与 skillspector 逐字段无变化（语料无新形态），
  本仓库 diff 全是新代码自身被索引。另修复 R37 引入的一个 18 行测试
  helper 重复块；parser bump 后必须先重建本仓库资产索引再比对基线
  （旧 v66 索引的符号行号漂移曾造成复杂度假回归 0→6 high，重建后恢复
  0 high / max 14 / 17 duplicate / score 65）。compatibility.md 版本链
  与 JS/Java/C# 符号列已更新。九项门禁全绿。

## [0.392.0] - 2026-12-04

- **覆盖率台账冻结 + 宿主兼容核对（纯文档）**：
  docs/coverage-ceiling.md 新增第三个一手证据案例——stack.js 91.49 为
  V8 分支计数口径伪缺口（R37 加 9 个守卫测试后模块数值不动而未覆盖
  range 反增 56→83）。度量体系由"两个已知陷阱"扩为三个：守卫三元不进
  分支分母，此类数值与测试投入解耦，测试价值在行为锁定而非分数。
  执行摘要与模块表滚动至 v0.391.0（branches 92.28 / lines 99.43 /
  functions 97.94）。另按 README 升级回归清单复跑 verify:host：client.js
  引用的全部主题令牌在当前宿主 bundled CSS 中存在且带深色重定义，
  宿主漂移自检机制（v0.22.0）持续有效。九项门禁全绿；无解析器、
  schema 或产品代码变更。

## [0.391.0] - 2026-12-04

- **分支覆盖率批次九：生态解析器守卫与 V8 计数口径新证据（纯测试）**：
  两个新测试文件（10 个测试，无产品代码变更）。
  test/stack-edges.test.js（9）覆盖技术栈生态解析器的守卫语义：
  `*.podspec.json` 四态（完整规格/坏 JSON/数组/null——此前完全无测试，
  既有测试只走 Ruby 语法 .podspec）、collect 闭包四守卫（依赖去重、
  非字符串约束不附版本、非对象 dependencies 不产出、subspec 仍收集）、
  Ruby podspec 缺 name/version 只产依赖、composer 坏 JSON 与 null 直接
  return 不计数而空数组计 0、非字符串 name/version 守卫、opam 缺字段
  （项目名回退文件名）、project.godot 缺 features、mix/pub 未映射依赖
  只计依赖。test/hybrid-search-edges3.test.js（1）覆盖正整数 offset 跨页。
  新度量发现：加 9 个守卫测试后 stack.js 未覆盖 range 反增（56→83）而
  分支率不动——守卫三元不进 V8 分支分母，再次印证台账结论（stack.js
  91.49 与 graph-rank 91.07 同为计数口径伪缺口，真实行为覆盖远高）。
  全仓 branches 92.11 → 92.28，九项门禁全绿；无解析器或 schema 变更。

## [0.390.0] - 2026-12-04

- **真实语料 A/B 零回归验证 + 台账滚动（纯文档）**：
  v0.385.0 → v0.389.0 的四个覆盖率批次（R32–R35，+103 测试、13 个模块）
  均为纯测试变更、无解析器 bump；本轮用真实语料 A/B 证明其行为零回归。
  两个 checkout（标签 v0.385.0 基线与 HEAD）经同一 fake-fs 驱动的
  buildIndex 对两个第三方仓库建索引：AITester（1000 文件 / 21741 符号 /
  4284 边 / 20000 调用）与 skillspector（181 文件 / 3407 符号 / 639 边 /
  4601 调用）在归一化时间戳后**逐字段完全一致**。docs/coverage-ceiling.md
  新增"回归保护"章节（方法、本轮数据、每轮纯测试批次发布前复跑 30 秒
  的约定），模块表滚动到 v0.389.0 数值（transfer 97.52、references
  95.03、call-insights 86.82 且 C 类清完）。兼容性核对确认
  INDEX_SCHEMA_VERSION 10 / 解析器 v66 与 compatibility.md 一致。
  九项门禁全绿；无解析器、schema 或产品代码变更。

## [0.389.0] - 2026-12-04

- **分支覆盖率批次八：transfer fake-fs 专项（纯测试）**：
  一个新测试文件（13 个测试，无产品代码变更），transfer.js 分支
  91.51 → 97.52（行覆盖 100）。copyTree——24 层深度上限计失败停探、
  条目循环中途取消（预取消之外的第二条信号路径）、失败明细 20 条
  封顶（21 个坏文件报 20 条明细 + 21 skipped）。readSnapshotManifest
  ——stat 抛错退回直接读取、损坏 JSON 与非缺失读取错误（EACCES 仍
  exists=true）分开报告、maxBytes 仅正整数生效且恰好等于上限仍允许。
  writeSnapshotManifest 的 partial 标记可回读。verifySnapshot——非整数
  limit 回退默认、/not found/i 消息判 missing 而其他错误判 unreadable、
  上限截断标 capped、绝对路径/../重复/非字符串字段四类条目计 invalid。
  dirHasContent 的 resolve/stat/listDir 三处抛错均判 false。两处期望被
  probe 纠正：反斜杠归一产生合法路径而非重复；清单大小恰好等于上限
  不拒绝（严格大于才拒绝）。全仓 branches 92.11 → 92.19，九项门禁全绿；
  无解析器或 schema 变更。

## [0.388.0] - 2026-12-04

- **分支覆盖率批次七：结构性不可达台账的 C 类推进（纯测试）**：
  三个新测试文件（21 个测试，无产品代码变更）。
  test/call-insights-edges2.test.js（4）把 call-insights.js 分支
  85.83 → 86.82——callCyclesContaining 跳过自环单节点 SCC、强连通
  菱形内 BFS 已访问邻居分支、字典序最小成员回边经自环的代表路径、
  无 fromSymbol 的自调用不构建邻接出边（递归条目为空，行为锁定）。
  test/references-edges.test.js（12）把 references.js 分支
  91.33 → 95.03——无 symbols 键边、无行号位置按 0 排序、Dart hide
  收窄的两级回退（星号定义→空集弃边）、hidden 空数组的通配展开、
  barrel 归因（同 barrel 多边/坏边/无符号/无行号）、importDepthMax
  钳制矩阵、BFS 无符号边计入但 symbols 为空、referencesFor 无符号
  match 与截断后停止、topDependents 非整数与负 limit。
  test/tool-export-edges.test.js（5）锁定导出 render 的四条件矩阵
  但分支率不变（91.11）——再次印证 V8 分支计数不细分三元支。
  全仓 branches 92.07 → 92.1x，九项门禁全绿；无解析器或 schema 变更。

## [0.387.0] - 2026-12-04

- **分支覆盖率批次六 + 结构性不可达台账立账（纯测试 + 文档）**：
  三个新测试文件（29 个测试，无产品代码变更）与一份新增天花板论证文档。
  test/sfc-edges.test.js（13）把 sfc.js 分支 92.31 → 100.00——非法入参、
  开闭合同行/跨行 script 块、带属性开标签、CRLF/CR 换行归一、大写标签、
  未闭合延伸到文件尾；astro frontmatter 闭合/未闭合/缺失三种形态、
  首行空白不算 frontmatter 起点、全空白文件、frontmatter 内字符串
  '</script>' 不被 script 提取干扰、frontmatter 后的多行 script。
  test/prompts-edges.test.js（8）把 prompts.js 分支
  90.41 → 95.00——technologies/modules 过滤非字符串与空串、无技术栈的
  项目行、cycle 缺 files 键只给剩余计数、sample 非数组或过短不附路径、
  symbol 的 endLine 为 0/负/小于 line 时只给单行号、fenceLang 非字符串
  与 shell→bash、objc→objectivec 别名。test/graph-rank-edges.test.js
  （8）锁定行为但分支率不变（91.07）——参数回退矩阵、limit 上限钳制
  （MAX_CORE_FILES*10）、maxIterations 上限 1000（需要 damping 0.99 的
  200 节点慢收敛链才触达）、dangling 均分与邻接去重，全部通过但未命中
  新分支（本身成为 A 类证据）。新增 docs/coverage-ceiling.md 结构性
  不可达台账：缺口三分法（A 结构性不可达 / B 可测但成本不可接受 /
  C 值得补）、graph-rank 与 call-insights 两个偏移量解码的一手证据
  案例、V8 覆盖率探针的两个粒度陷阱、94–95% 理论上限估算与维持策略。
  全仓分支 92.02 → 92.06，九项门禁全绿；无解析器或 schema 变更。

## [0.386.0] - 2026-12-04

- **分支覆盖率批次五：全仓分支首破 92%（纯测试）**：
  六个新测试文件（41 个测试，无产品代码变更）。
  test/impact-edges2.test.js（7）把 impact.js 分支
  87.21 → 91.57——风险评分各档封顶与等级边界（critical 70、moderate
  39/16、low 4）、建议分支（tests>5 截断、短样本不附路径）、四态
  作用域分类、受影响卡片归一（无 meta title 回退路径）与 limit 截断、
  computeImpact 的 depth/limit 钳制（99→3、0→1、2.7→默认 2、
  limit 0→1、非整数→50 上限）。
  test/layers-edges.test.js（6）把 layers.js 分支
  92.39 → 95.00——层归一（反斜杠/尾斜杠/重名/空路径，paths 不去重）、
  evaluateLayers 违规计数/白名单/同层边、明细截断、层文件统计、
  unknownRefs（core 未定义也计入）。
  test/util-edges.test.js（9）把 util.js 分支
  92.86 → 98.70——cwdOf 抛错降级 process.cwd、locale 回退到首个
  支持项（zh）、frontmatter 互逆边界（版本不符/无版本跳过校验）、
  writeTextVerified 失败路径与 (unknown) 标签降级、delayWithSignal
  三态（无信号/已中止/中途 abort）。
  test/duplicates-edges.test.js（6）把 duplicates.js 分支
  91.38 → 97.01——选项回退、默认 8 行窗口（不足 8 行的块不成对）、
  畸形源与超限文件跳过、全空白窗口跳过、短文件已扫无窗口。
  test/unused-exports-edges.test.js（6）把 unused-exports.js 分支
  92.98 → 98.39——仅无名入边的文件整体跳过（不入 total）、上限回退
  与生效、default 排除、明细排序（line 0 最前后按字典序）、畸形输入。
  test/complexity-edges.test.js（7）把 complexity.js 分支
  91.67 → 96.30——阈值/上限非法回退、分支计数（关键字 + &&/||）、
  函数符号过滤（非函数类/非整数行/endLine<line）、burden 累加与
  average=0 兜底、排序决胜（复杂度降序→path→line）、单文件 400 与
  总量 4000 函数截断、无有效源码守卫。
  另清理全部 8 个 lint warnings（其中 7 个为此前批次遗留）——未用
  导入/helper/参数、从未断言的计数器与未用绑定，`npm run lint` 至
  0 errors / 0 warnings。全仓分支 91.78 → 92.02，九项门禁全绿；
  无解析器或 schema 变更。

## [0.385.0] - 2026-12-04

- **分支覆盖率批次四：extract 与 context 工具（纯测试）**：
  两个新测试文件（14 个测试，无产品代码变更）。
  test/tool-extract-edges.test.js（6）把 tool-extract.js 分支
  86.43 → 90.73——render 分支矩阵（并发/重试/孤儿/失败/封顶/多 locale
  开关）、卡片防护纯函数、重试语义（坏输出后成功计一次重试；
  subagent 明确 skip 不重试）、超 MAX_SOURCE_CHARS 源文件的截断
  prompt、纯非 ASCII 文件名的 bad-slug 守卫。
  test/tool-context-edges2.test.js（8）把 tool-context.js 分支
  87.07 → 87.92——repo-map 兜底（无锚点且无命中时有边仓库按静态
  PageRank 给起点）与有锚点时不兜底、budget/limit 钳制到模块常量、
  循环组渲染、索引后源文件被删的不可读披露、usages 未解析时整段
  省略、render 降级矩阵。全仓分支保持约 91.8，九项门禁全绿；
  无解析器或 schema 变更。

## [0.384.0] - 2026-12-04

- **分支覆盖率批次三：影响面工具 / 混合检索 / 调用洞察（纯测试）**：
  四个新测试文件（25 个测试，无产品代码变更）。
  test/tool-impact-render-edges.test.js（8）与 test/tool-impact-args-
  edges.test.js（5）把 tool-impact.js 分支 80.36 → 88.01——经
  tool.output.render 用伪造 value 驱动全部渲染分支（符号/调用/环证据、
  爆炸半径四形态、直接←/传递⇠ 条目、测试落点收敛、早期降级、locale
  回退、空态矩阵），加 depth/limit 钳制（0/负钳到 1、非数字回退默认）、
  输入归一与 locale 请求。test/hybrid-search-edges2.test.js（7）把
  hybrid-search.js 分支 85.56 → 87.64——文档构建守卫（同 path 拼接、
  600 字符截断、空文跳过）、降级路径、分页缺省与排序语义（短文档
  BM25 增益、符号 分数→导出→行号 序）。test/call-insights-path-
  edges.test.js（5）覆盖超长环代表路径省略（空路径+全成员）、hub
  ≥2 调用方阈值与样本上限 3、callCyclesContaining 守卫。全仓分支
  91.51 → 91.77，九项门禁全绿；无解析器或 schema 变更。

## [0.383.0] - 2026-12-04

- **分支覆盖率批次二：health / reexports / arch-baseline（纯测试）**：
  三个新测试文件（27 个测试，无产品代码变更）。
  test/health-edges.test.js（11）把 health.js 分支 94.44 → 99.07——
  gaps 排序决胜与 5 条截断、卡片 digest 新鲜/陈旧、引用计数归一、
  各档罚分上限（引用 40/20/20、hub 8/15、层违规 30、重复块 20、
  高复杂度 20、环 60）、wikiIssues 互斥链、待办前 4 条、等级与分值
  边界。test/reexports-edges.test.js（7）把 reexports.js 分支
  89.95 → 93.07——Dart part 并查集的**路径压缩循环**（深度 2 链才
  触发）、坏边/自引用守卫、单成员组、barrelFiles 去重、
  exportedNamesByFile/starExportedNamesByFile/wildcardImportedNamesByFile
  的 Python/JS/Rust/Go/Dart 导出语义。test/arch-baseline-edges.test.js
  （9）把 arch-baseline.js 分支 93.94 → 94.76——violations 兜底聚合、
  cycles 成员过滤、unresolved 去重、highTotal 回退、防御性输入归一、
  分值比较分支。全仓分支 91.44 → 91.61，九项门禁全绿；无解析器或
  schema 变更。

## [0.382.0] - 2026-12-04

- **分支覆盖率批次：架构影响 / 卡片参数与渲染 / 引用漂移（纯测试）**：
  四个新测试文件（35 个测试，无产品代码变更）。
  test/impact-architecture-edges.test.js（10）把 impact-architecture.js
  分支 84.62 → 100.00——输入归一化（无参/非数组字段）、非整数阈值回退、
  跨层对四象限（改动端在 from 侧、重复桶计数、两端同改/同层/未命中层/
  另一端非受影响/坏边守卫）、改动层去重、并列计数层序、20 层上限、
  改动文件不在索引时的热点短路。test/tool-cards-args-edges.test.js（6）
  与 test/tool-cards-render-edges.test.js（10）把 tool-cards.js 分支
  89.29 → 93.72——resolveCardsArgs 钳制全矩阵（非整数/零/负的
  target·limit·offset·depth）、a→b→c 三级链的 imports/dependents 传递
  展开、render 分支矩阵（空态空串 vs showing none、按文件数的分页范围、
  formatEdgeEntries 的 depth×symbols 四象限、usage/callGraph 截断与
  不可读文件、hybrid/locale 回退/hint 拼装）。test/citation-drift-
  edges.test.js（9）把 citation-drift.js 分支 92.86 → 95.74——选项回退
  （非整数/零/负上限与默认逐字段 deepEqual）、清单字段降级、绝对路径与
  Windows 盘符不安全形态、按页归集与来源排序、页/条目上限、readText
  抛错路径。全仓分支 91.31 → 91.47，九项门禁全绿；无解析器或 schema
  变更。

## [0.381.0] - 2026-12-04

- **符号提取修复：登记 Java/C# interface 与抽象方法签名**：
  `interface Opts { void run(); }`/`void Run();` 此前因成员匹配器要求
  方法体（`{` 或 `=>`）而失配——签名不进符号表，`run(` 成为模块级假
  调用点，别处唯一同名定义时产生假跨文件边（模块 → b.java#run，
  fromSymbol 为 null）。Java 与 C# 成员匹配器现接受 `;` 结尾，Java
  无方法体的签名 endLine 止于本行（防 findBlockEnd 溢出类块）。至此
  TS（v0.380.0）与 Kotlin/Scala/PHP 的 interface 方法登记全部对齐。
  常量字段/属性/事件（无括号）仍不登记，构造器（总有体）不受影响。
  解析器 65 → 66（存量索引重建一次）；AITester 与 skillspector 索引
  除版本号外逐字节一致（语料无 Java/C#）。7 个回归测试
  （test/symbols-java-csharp-iface.test.js）覆盖两语言、抽象方法、
  常量/属性守卫与端到端假边检查。

## [0.380.0] - 2026-12-04

- **符号提取修复：登记 TypeScript interface/type 方法签名**：
  `interface Opts { run(): void }` 与 `type Handler = { run(): void }`
  此前不登记方法符号，签名行的 `run(` 被当作模块级假调用点——run
  在别处唯一定义时产生假跨文件边。跨语言对照发现 Kotlin/Scala/PHP
  本就登记 interface 方法（签名从不产生调用点），而 TS/Java/C# 不
  登记。pushJsTypeDecls 现把 interface/type 体内的每个签名（含单行
  形态与可选方法 `run?()`）登记为归属声明的 method 符号，经既有
  定义行集合机制消除假调用点——与 Kotlin/PHP 同机制。纯属性、
  索引签名与 `new (...)` 构造签名刻意不登记；参数含函数类型的
  签名保守跳过。解析器 64 → 65（存量索引重建一次）；AITester 与
  skillspector 索引除版本号外逐字节一致（TS interface 仅存在于被
  排除的 node_modules）。6 个回归测试
  （test/symbols-ts-signatures.test.js）覆盖多行/单行 interface、
  可选方法、type 别名、属性/new 守卫与端到端假边检查。

## [0.379.0] - 2026-12-04

- **符号提取修复：登记单行 class 方法**："单行紧凑写法漏符号+假调用点"
  缺陷族的最后一个同族缺口。`class A { run() { victim(); } }` 此前不
  登记方法，定义行 `run(` 签名成为归属模块的假调用点——run 在别处
  唯一定义时解析出假跨文件边。多行 class 正常（块内逐行扫描），但
  单行类的花括号在开启行配平，块内循环从未执行。pushJsClassDecl 现以
  pushJsClassMethodsOnOpener 扫描开启行首个 `{` 之后的方法（花括号
  配平跳过方法体、类方法分号分隔、上限 20），内联三形态匹配抽为共享
  helper（matchClassMethodHead/pushJsClassMethod，块内循环与开启行
  扫描复用）。单行的 async 方法、存取器、constructor 与多行形态一致
  登记。解析器 63 → 64（存量索引重建一次）；AITester 与 skillspector
  索引除版本号外逐字节一致（语料无单行 class）。6 个回归测试
  （test/symbols-oneline-classes.test.js）覆盖各形态、constructor
  单多行一致性、多行守卫与端到端假边检查。

## [0.378.0] - 2026-12-04

- **符号提取修复：补齐对象字面量方法的 async 前缀、getter/setter 与
  单行 `return` 对象形态**：v0.377.0 修复了普通单行对象方法，但三个
  同族形态仍漏符号并各产生假调用点（名字在别处唯一定义时同样出假
  跨文件边）。`async run() { … }` 只有在多行字面量里侥幸工作（声明
  匹配器恰好剥掉 async 修饰符），开启行上的 async 前缀直接让方法
  匹配器失配；`get x() { … }`/`set x(v) { … }` 存取器在对象字面量中
  单行多行一律不提取（class 路径本就支持——两条路径不对称）；
  单行 `return { run() { … } }` 因开启锚定要求行尾恰为 `{` 而不开启
  对象上下文。方法匹配器现接受 async/get/set 前缀（多行路径不受影响、
  `{ get: 1 }` 这类数据属性仍不匹配），return 开启行允许后续内容。
  解析器 62 → 63（存量索引重建一次）；AITester 与 skillspector 索引
  除版本号外逐字节一致（两语料无对象字面量形态，JS 部分唯一的 async
  形态是类方法）。7 个回归测试（test/symbols-object-method-forms.test.js）
  覆盖各形态、假调用点消除、端到端假边检查与多行/数据属性守卫。

## [0.377.0] - 2026-12-04

- **符号提取修复：登记单行对象字面量方法并消除假调用边**：
  `const obj = { run() { victim(); } }` 此前只解析了一半——多行形态
  （`const NAME = {` 后续行的方法，v0.308.0 起支持）正常，但开启行
  `{` 之后完全不扫描：方法 `run` 不进符号表，且定义行的 `run(` 签名
  被调用点提取当作调用点——当 `run` 在其他文件唯一定义（如 b.js 的
  `export function run`）时，解析出假调用边 `a.js(模块) → b.js#run`。
  `extractJsLike` 现以 `pushJsObjectMethodsOnOpener` 扫描开启行首个
  `{` 之后的内容：复用既有 `matchObjectMethod` 三种方法形态（简写/
  箭头/`name: function` 属性），归属开启行变量名，花括号配平跳过方法体
  防嵌套字面量误归属，上限 20 个方法。方法进入符号表后，调用图的
  defined-here 集合不再把签名当调用点，两个缺陷一并消除。解析器
  61 → 62（存量索引需重建一次）；AITester 与 skillspector 语料的
  符号/调用输出与此前逐字节一致。回归测试
  `test/symbols-oneline-objects.test.js` 覆盖符号登记、同一开启行
  多方法、假调用点消除与 `buildIndex` 端到端假边检查。

## [0.376.0] - 2026-12-04

- **docs 一致性：重构陈旧的舞台段落并刷新滚动文档**：两份 README 的
  "当前阶段"是约 3000 字的单句流水账、停在 v0.293.0（当前 0.375.0）。
  不再续写 82 个版本维持不可维护的句式，而是换成稳定的能力摘要加三条
  权威指针（CHANGELOG.md 逐版本记录、docs/coverage.md 方案覆盖、
  docs/compatibility.md 资产兼容）——摘要不含版本号，不会再随发布陈旧。
  docs/coverage.md 修正 `INDEX_SCHEMA_VERSION=9` → 10 并补两行滚动记录
  （v0.370/371 提取真实性修复、v0.372–375 分支覆盖率四批次；此前停在
  v0.354.0）。docs/compatibility.md 补解析器 v59–v61（Verilog
  macromodule 匹配、字符串感知 require/import、跨行字符串+注释状态机与
  多行语句拼接收紧），索引读取兼容权威表覆盖当前解析器。docs 一致性
  守卫在改写中捕获了措辞漂移（要求精确的 `47-language indexing` /
  `零依赖符号索引、47 语言` 模式）并已修正；产品代码零改动，九项门禁
  保持全绿。

## [0.375.0] - 2026-12-04

- **卡片搜索路径与引用指纹的分支覆盖率批次（纯测试）**：新增
  `test/tool-cards-edges.test.js`（10 个测试，产品代码零改动），
  tool-cards.js 分支 85.92% → 89.29%、函数 89.47% → 91.23%——覆盖此前
  完全未测的三条 execute 路径：target=docs 的 BM25 命中与空查询提示、
  target=all 的符号+文档合计、hybrid=true 重排（含空查询不启用与
  kind/lang/module 过滤透传）、docs 分页、includeMemory 已采信记忆过滤
  与 path 透传、会话 locale 回退提示、presentResult/presentCall 摘要。
  新增 `test/citation-digest-edges.test.js`（2 个测试），
  citation-digest.js 分支 85.71% → 100%（全指标）：null 文本、字符串/
  小数行号、end 非整数回退 start、非整数 start 回退全文指纹。
  全量测试 1329 → 1341；覆盖率保持 lines 99.36% / branches 91.24% /
  functions 97.60%；lint、双 typecheck、密钥扫描、`verify:arch`、
  `verify:wiki` 与 `verify:bench` 保持全绿。

## [0.374.0] - 2026-12-04

- **上下文打包、模块归组与记忆条目的分支覆盖率批次（纯测试）**：
  新增三个测试文件（19 个测试，产品代码零改动）。context.js 分支
  82.95% → 95.16%（词元提取守卫、锚点解析守卫与同文件重载去重三分支、
  排序入参守卫与 limit 钳制、完整查询命中路径加分、endLine 非整数与
  maxLines 钳制、预算钳制与空段省略、超限省略计数）；modules.js 分支
  84.21% → **100%（行/分支/函数）**（空路径段归一、父模块回溯、根模块
  排序、摘要守卫与并列排序、超出 maxDepth 不创建占位）；memory.js 分支
  87.27% → **100%**（非 md/坏 frontmatter 跳过、字段缺省默认值、状态
  过滤、path 元数据写入、坏条目状态流转返回 null 不覆写）。
  全仓分支 90.98% → 91.22%（lines 99.37% / functions 97.52%→97.56%）；
  全量测试 1310 → 1329；lint、双 typecheck、密钥扫描、`verify:arch`、
  `verify:wiki` 与 `verify:bench` 保持全绿。

## [0.373.0] - 2026-12-04

- **混合检索、调用洞察与导入来源证明的分支覆盖率批次（纯测试）**：
  新增三个测试文件（18 个测试，产品代码零改动）。hybrid-search.js 分支
  80.95% → 85.39%（null 索引与文档守卫、kind+parent 组合 summary、无行号
  符号排序、文件同分的路径字典序兜底）；call-insights.js 分支
  81.73% → 85.71%（非数组/畸形调用行、显式上限覆盖与非法回退、自递归与
  环共存、同规模环与同调用方数 hub 的路径→符号双层兜底、
  callCyclesContaining 畸形目标）；import-provenance.js 分支
  83.52% → 97.66%（路径段边界、语言守卫、相对/点号/星号导入、JS 仅认
  node: 前缀、副作用导入绑定模块对象、带点模块按顶层段判定、继承链深度
  上限与环、继承表守卫）。全仓分支 90.84% → 90.96%（lines 99.35% /
  functions 97.52%）；全量测试 1292 → 1310；lint、双 typecheck、
  密钥扫描、`verify:arch`、`verify:wiki` 与 `verify:bench` 保持全绿。

## [0.372.0] - 2026-12-04

- **impact 与 context 工具的分支覆盖率批次（纯测试）**：新增
  `test/tool-impact-edges.test.js`（13 个测试，产品代码零改动），
  tool-impact.js 分支 71.17% → 80.36%——覆盖 ctx 无 fs 拒绝、显式/空白
  root、歧义降级提示、显式 locale、includeDocs=false、depth/limit 钳制
  披露、模块级调用点渲染 `(module →)`、受影响测试跳数、未解析符号、
  2 成员环代表路径与 4 成员环隐藏数、字符串入参、无因子风险行、空调用
  爆炸半径等另一侧分支。新增 `test/tool-context-edges.test.js`（12 个
  测试），tool-context.js 分支 76.98% → 87.07%——ctx 无 fs、显式/
  空白 root、仅 paths 任务标签、显式 locale、字符预算截断、未命中锚点
  不兜底、**单文件无边仓库的 repo-map 兜底不可达路径**、字符串入参、
  presentCall 缺省形态、歧义锚点警告、使用点 5 符号上限跳过披露、单符号
  10 站点截断披露。全仓分支 90.53% → 90.84%（lines 99.37% /
  functions 97.49%）；全量测试 1267 → 1292；lint、双 typecheck、
  密钥扫描、`verify:arch`、`verify:wiki` 与 `verify:bench` 保持全绿。

## [0.371.0] - 2026-12-04

- **修复注释与跨行模板字面量内的 require/import 误提取**：R16 的字符串
  遮蔽只按单行处理，行注释、同行/跨行块注释、跨行模板字面量续行里的
  `require(...)`/`import(...)` 仍被登记为真实导入（本仓 JSDoc 的
  `@param {import('./deps.js').ImportInfo}` 一类写法产生了 20 条假导入与
  14 条重复边）。现改为单一逐字符状态机（`{quote, inBlock}` 状态跨行
  推进），extractJsImports 预扫描全文件使多行语句跳行不破坏状态。同时
  修复多行语句拼接过度：头正则此前还命中 `export class X {`/
  `export function f() {`，函数体被并入语句文本，体内 require 被重复登记
  且行号错挂声明头；现在只拼接具名导入/导出头。INDEX_PARSER_VERSION
  60 → 61。新增 3 个回归测试。架构门禁曾因新状态机复杂度 15（基线 14）
  一度失败——未重生成基线掩盖，而是重构分派逻辑降回 14。全仓导入
  885 → 865、边 479 → 465 且无唯一边丢失；全量测试 1263 → 1267，
  覆盖率保持 lines 99.34% / branches 90.46% / functions 97.41%；
  lint、双 typecheck、密钥扫描、`verify:arch`、`verify:wiki` 与
  `verify:bench` 保持全绿。

## [0.370.0] - 2026-12-04

- **修复 require/动态 import 的字符串字面量误提取**：deps.js 的
  `jsRequireRecords` 此前直接在原始行上匹配 `require(...)`/`import(...)`，
  字符串字面量里写的文档示例与测试夹具（`require('./cjs')`、
  `await import('./dyn')` 等）被登记为真实导入，并在架构报告中报为
  假 unresolved import。现改为先将字符串内容按等长留白遮蔽（保留引号、
  转义按两字符计）再匹配关键字位置，说明符从原始行同偏移区间读取；
  动态 import 正则改用排除 `@` 的后行断言，Zig/CSS 式 `@import("x.zig")`
  不再被 `\b` 词边界误当 JS 动态导入。`INDEX_PARSER_VERSION` 同步
  59 → 60，已有索引全量重解析而非复用旧的按文件导入缓存（并补登 v59
  版本史注释）。新增 2 个回归测试；本地架构基线 unresolved import
  5 → 0；全量测试 1261 → 1263，全仓覆盖率保持 lines 99.35% /
  branches 90.49% / functions 97.41%；lint、双 typecheck、密钥扫描、
  `verify:arch`、`verify:wiki` 与 `verify:bench` 保持全绿。

## [0.369.0] - 2026-12-04

- **ignore 与 tool-edit 边缘路径批次（纯测试）**：新增
  `test/tool-edit-ignore-edges.test.js`（7 个测试，产品代码零改动），
  两个模块达到 100% 行覆盖：ignore.js 92.77% → 100%（无尾斜杠的
  `**`、`?` 单字通配、空/含斜杠字符类按字面降级、loadIgnoreRules
  对非 ENOENT 错误记录告警）；tool-edit.js 92.31% → 100%（纯非
  ASCII 路径不可 slug 化的守卫，以及 update 时卡片在枚举与再读之间
  被并发写破坏的两种降级——不可读与坏 frontmatter，用按调用计数
  的读故障注入覆盖）。至此九个模块达到 100% 行覆盖；全量测试
  1254 → 1261，全仓覆盖率保持 lines 99.35% / branches 90.47% /
  functions 97.41%；lint、双 typecheck、密钥扫描、`verify:arch`、
  `verify:wiki` 与 `verify:bench` 保持全绿。

## [0.368.0] - 2026-12-04

- **分析层边缘路径批次（纯测试）**：新增
  `test/analysis-edge-paths.test.js`（12 个测试，产品代码零改动），
  五个模块达到 100% 行覆盖：knowledge.js 94.67% → 100%（维基页装载、
  不可读页降级、目录列举失败、坏卡跳过）、impact.js 98.08% → 100%
  （根外绝对路径按 basename 兜底、空输入、basename 歧义、# 后无名字
  的符号输入）、deps.js 99.78% → 100%（GDScript 三引号字符串内的 #
  不按注释截断）、memory.js 98.97% → 100%（记忆目录列举失败降级）、
  sfc.js 98.37% → 100%（frontmatter 后的 Astro 单行 script）；另有
  git.js 97.22% → 98.15%（packed-refs 引用未命中）、duplicates.js
  98.30% → 99.57%（超 maxFiles 的源文件跳过计数）、以及
  scripts/bench.mjs 与 scripts/verify-bench.mjs 直接执行入口的子进程
  覆盖。全量测试 1242 → 1254，全仓分支覆盖率 90.24% → 90.46%
  （行 99.18% → 99.30%、函数 97.41%）；lint、双 typecheck、密钥
  扫描、`verify:arch`、`verify:wiki` 与 `verify:bench` 保持全绿。
  剩余未覆盖行的可达性评估已记入决策日志：基准自检的 throw（引擎
  坏掉才触发）、check-coverage.mjs main（在测试里起测试套件会递归）、
  bench-report.mjs main（写已提交的基准文档并重跑重负载）、git.js
  外层 catch（所有可失败读已各自包裹）、duplicates.js 排序并列
  分支（两个不同窗口不可能共享同一文件与起始行）。

## [0.367.0] - 2026-12-04

- **客户端渲染分支批次（纯测试）**：新增
  `test/client-render-branches.test.js`（4 个测试，产品代码零改动），
  `client.js` 行覆盖率 99.54% → 99.93%（分支 85.82% → 87.53%、函数
  94.53% → 94.99%）。覆盖详情面板 imports/dependents/符号引用超过 8
  条的截断提示、空正文卡片的摘要兜底、复制路径成功态（剪贴板桩）、
  详情自动滚动（scrollIntoView 桩）、标签筛选 chip 选中与清除、Wiki
  页签的模块分组标题（清单 module 字段）、搜索无结果空态、记忆面板
  空态、以及 Markdown 代码围栏里 mermaid graph TD 环回边的对边几何。
  同时修复共享 `test/lib/dom-harness.mjs` 的一个真实缺陷：react-dom 在
  模块求值时判定 canUseDOM，此前 react-dom/client 在 jsdom 全局建立
  之前静态导入，导致受控文本输入退化到 IE attachEvent polyfill
  （jsdom 无此 API），客户端测试 harness 里文本输入的 onChange 从来
  无法触发；改为先建 jsdom 全局再动态导入。77 个既有客户端 DOM 测试
  保持全绿。剩 4 行（2898-2899/2902-2903，guard 的异步拒绝与同步抛错
  分支）经评估不可达：所有被包装的处理器都是同步 setState 包装，既不
  抛错也不返回 thenable。全量测试 1238 → 1242，全仓分支覆盖率
  90.18% → 90.36%（行 99.15% → 99.18%、函数 97.34% → 97.41%）；
  lint、双 typecheck、密钥扫描、`verify:arch`、`verify:wiki` 与
  `verify:bench` 保持全绿。

## [0.366.0] - 2026-12-03

- **客户端数据层与故障路径批次（纯测试）**：新增
  `test/client-fault-paths.test.js`（13 个测试，产品代码零改动），
  并给共享 `test/lib/dom-harness.mjs` 加两个追加能力（侧栏图标组件
  可获取、tt 可按挂载覆盖），`client.js` 分支覆盖率 82.89% → 85.82%
  （行 98.32% → 99.54%、函数 93.39% → 94.53%）。套件用自定义 fake
  remote + 真实 React 挂载驱动数据层兜底：侧栏 RepoWikiIcon 的 SVG、
  JSON 永不收尾（too-large）、workspaceFiles 契约缺失、crypto.subtle
  摘要失败退化为空签名、维基/记忆 locale 目录第二次列举抖动、维基
  坏 frontmatter/不可读页/子目录递归、记忆坏卡/不可读卡、无 cycles
  数组的架构基线、总览行 sessionIds 取值抛错、工作区列表订阅推送；
  交互覆盖含等长双环并列 tie-break（a→b→a 与 a→c→a）及列表视图环
  徽章、按标题/更新时间排序、无选中重载、切换工作区后失效语言筛选的
  自动重置。全量测试 1225 → 1238，全仓分支覆盖率 89.9% → 90.18%
  （**首破 90%**；行 99.00% → 99.15%、函数 97.15% → 97.34%）；
  lint、双 typecheck、密钥扫描、`verify:arch`、`verify:wiki` 与
  `verify:bench` 保持全绿。

## [0.365.0] - 2026-12-03

- **索引器基础设施路径批次（纯测试）**：新增
  `test/indexer-infra-paths.test.js`（8 个测试，产品代码零改动），
  `indexer.js` 行覆盖率 99.38% → 99.93%（分支 86.39% → 87.51%、函数
  96.64% → 97.65%）。覆盖 JS 包 exports 映射的各形态：无子路径键的
  条件导出、字符串 exports、导出目标文件缺失时 tryExportTargets 与
  packageFallbackTarget 依次耗尽 main/src/index/index 回退；tsconfig
  别名的三种路径——无模式命中（patterns 循环耗尽）、无通配精确键命中、
  通配目标缺失，全部回退 baseUrl；setuptools `where = ["libs"]` 的
  pyproject 导入根；以及两类经包装 fake-fs 的故障注入：listDir 抛错
  的目录被 walk 安静跳过、readText 抛错的清单被 readManifestTexts
  置 null 降级且不阻断索引。全量测试 1217 → 1225，全仓分支覆盖率
  89.71% → 89.87%（行 98.95% → 99.00%、函数 97.04% → 97.15%）；
  lint、双 typecheck、密钥扫描、`verify:arch`、`verify:wiki` 与
  `verify:bench` 保持全绿。剩 3 行不可达防御分支（3221
  rustRootEntry 的 miss——crate 根只从含 lib.rs/main.rs 的目录构建、
  3235-3236 rustRootExportNames 的 null 符号守卫——索引管线内不可
  达）已评估并记录，不强行覆盖。

## [0.364.0] - 2026-12-03

- **语言 import 解析器契约 A+B 批（纯测试）**：新增
  `test/indexer-resolvers-a.test.js`（11 用例）与
  `test/indexer-resolvers-b.test.js`（10 用例），产品代码零改动，
  `indexer.js` 分支覆盖率 83.40% → 86.51%（行 98.46% → 99.43%）。
  A 批覆盖 F#（open 逐段回退）、Perl（use/require 走 lib 根与脚本
  目录）、Tcl（source）、Nix（import 含目录 default.nix）、Pascal
  （uses 单元名映射、in 路径形式、非法名守卫）、Shell（source/点号）、
  R（source）、Julia（include 补 .jl）、Nim（import 走 src 根、std/
  守卫）、Solidity（相对 import 补 .sol、npm 守卫）、PowerShell
  （using module 补 .psm1）；B 批覆盖 HCL（module source 解析到目录
  main.tf）、Clojure（ns :require 走 src 根）、Erlang（-include 走
  include 根）、Java（static 导入逐段回退到类）、Godot（preload 相对
  路径与 res://）、Ruby（require_relative 补 .rb/index.rb）、Verilog
  （`include）、Rust（mod 文件与目录约定、根 crate（根级 main.rs）、
  具名 crate 入口回退耗尽）。每个夹具都组合"命中 + 缺失目标 + 守卫拒绝"
  （绝对路径/上跳/外部包/std://res:// 误用）三类 import，断言同一
  契约：命中建边、其余保守返回 null（不抛错、不误建边）。全量测试
  1196 → 1217，全仓分支覆盖率 89.37% → 89.75%（行 98.87% → 98.96%、
  函数 97.04%）；lint、双 typecheck、密钥扫描、`verify:arch`、
  `verify:wiki` 与 `verify:bench` 保持全绿。

## [0.363.0] - 2026-12-03

- **扫描器兜底尾巴批次（纯测试）**：新增
  `test/symbols-fallback-tails.test.js`（11 个测试，产品代码零改动），
  `symbols.js` 达到 **100% 行覆盖**（未覆盖行列表清空），分支
  95.49% → 96.04%，函数 100%。套件触发各扫描器循环之后的兜底
  return：Nim 最后一个成员不 dedent 的 type 块（nimBlockEnd）；Ada
  20 行窗口内无 is/分号的声明头与无 `end record;` 的 record 类型
  （adaHeaderEnd/adaRecordEnd）、单行 body
  （`procedure P is begin null; end P;`）；Verilog 无终结分号的声明头
  （verilogTerminator）与被下一个子程序声明关闭的挂起 function
  （closeVerilogPendingSub）；ObjC 无分号的 @property 与既无分号也无
  方法体的方法（objcDeclarationEnd/objcMethodRange）；OCaml/Haskell/
  Nix 未闭合普通字符串；Haskell 保留字开头的值定义
  （`type role = Int`）与无法识别的顶层行（`deriving instance Eq A`）；
  MATLAB 引号前全是空白的缩进行（转置判定循环耗尽）后开启未闭合
  字符串。每条都断言同一契约：不抛错、范围退回起点或文件尾、幸存
  符号仍登记。全量测试 1185 → 1196，全仓分支覆盖率
  89.32% → 89.37%（行 98.82% → 98.87%、函数 97.04%）；lint、双
  typecheck、密钥扫描、`verify:arch`、`verify:wiki` 与 `verify:bench`
  保持全绿。

## [0.362.0] - 2026-12-03

- **截断源码契约批次（纯测试）**：新增
  `test/symbols-truncated.test.js`（20 个测试，产品代码零改动），
  `symbols.js` 分支覆盖率 93.95% → 95.49%（行 99.05% → 99.72%、函数
  100%）。该套件用截断夹具驱动各语言 block-end/quote 扫描器的"延伸到
  文件尾"兜底分支：JS 未闭合花括号与字符串、Python 41 行参数列表耗尽
  40 行配平窗口、Scala 3 无 dedent 缩进体、Elixir/Lua/Zig/Gleam 未闭合
  块、Clojure 括号不平的 form、Pascal/VB.NET/Tcl 未闭合声明、Ada 无
  匹配 end 的 package 与单行表达式函数 `is (…)`、ObjC 无 @end 的
  @implementation、MATLAB 无 end 的函数（行首单引号不按转置）、
  Julia/Nim/Solidity/HCL/Nix/GDScript/PowerShell/Perl/Erlang 未闭合
  字符串、Nix 未闭合块注释与 `'''` 缩进字符串，以及 Solidity 合约外
  顶层函数、Fortran 裸 `type Point`、Haskell 类内关联类型同义词、
  Erlang `$0` 字符字面量、C++ typedef struct 闭合后无别名、Verilog
  无函数体 `function f;`——断言提取器不抛错、范围不越界且幸存符号仍
  正常登记。另将 mask-edges 测试中触发 no-regex-spaces 的正则改写为
  显式 `{2}` 计数。全量测试 1165 → 1185，全仓分支覆盖率
  88.95% → 89.32%（行 98.69% → 98.82%、函数 97.04%）；lint、双
  typecheck、密钥扫描、`verify:arch`、`verify:wiki` 与 `verify:bench`
  保持全绿。

## [0.361.0] - 2026-12-03

- **语言解析器边界批次三：Solidity/Groovy/HCL/Haskell/Shell/Kotlin/Julia/Nim（纯测试）**：
  `symbols.js` 分支覆盖率 92.93% → 93.95%（行 98.22% → 99.05%、函数
  100%），产品代码零改动。solidity-edges：modifier 成员、用户定义值类型
  （`type Wei is uint256;`）、error 声明、receive/fallback 特殊函数、
  跨行 `/* … */` 块注释不破坏成员扫描；mask-edges：驱动导出的遮蔽状态
  机——Groovy 跨行块注释、三引号字符串带转义、未闭合普通字符串、HCL
  跨行块注释、Haskell 字符字面量（转义/闭合/未闭合跨行）、Shell 双引号
  反斜杠转义与未闭合引号延续；lang-edges-3：Kotlin constructor 成员
  （带修饰符可见性、多行签名止于声明行）、Julia export 逗号续行、Nim
  三引号字符串跨行与延伸到文件尾的块。
  全量测试 1151 → 1165，全仓分支覆盖率 88.76% → 88.95%
  （行 98.68%、函数 97.04%）；lint、双 typecheck、密钥扫描、
  `verify:arch`、`verify:wiki` 与 `verify:bench` 保持全绿。

## [0.360.0] - 2026-12-03

- **语言解析器边界批次：C++/Julia/Lua/Python/Scala（纯测试）**：
  `symbols.js` 分支覆盖率 92.16% → 92.93%（行 98.22%、函数 99.44%），
  产品代码零改动。cpp-edges（5 用例）驱动 `cppTerminator` 状态机——
  成员初始化列表中字符串内的 `{`、体在下一行的尾随 `//` 注释、分号终止
  的原型止于声明行、类外限定构造器 `Outer::Outer()` 归属类、裸非构造
  调用不登记、60 行终止符窗口拒绝超大签名；julia/lua/python/scala 各
  1–2 用例覆盖点分短函数（`Base.show(io, x) = …` 记 method 不导出）、
  Lua 无点分赋值式函数与 local 不导出、跨行 `__all__` 续接与 20 行上限
  语义（窗口内收集、窗口外不收集）、Scala 多行声明头中的转义字符串/
  串内花括号/尾随行注释不误判结束符。
  全量测试 1140 → 1151，全仓分支覆盖率 88.54% → 88.78%
  （行 98.54%、函数 96.97%）；lint、双 typecheck、密钥扫描、
  `verify:arch`、`verify:wiki` 与 `verify:bench` 保持全绿。

## [0.359.0] - 2026-12-03

- **语言解析器边界批次：F# / Pascal / GDScript（纯测试）**：符号提取器
  分支覆盖率 90.89% → 92.16%（行 97.19% → 98.05%、函数 98.32% → 99.44%），
  产品代码零改动。`test/symbols-fsharp-edges.test.js`（11 用例）驱动导出的
  `fsharpScan` 遮蔽状态机（预处理指令、可嵌套跨行 `(* … *)` 块注释、
  三引号字符串、转义感知的未闭合普通字符串延续、`//` 截断）与
  `extractFsharp` 符号形态（单行 interface…end、显式 class…end 块范围、
  单行 record 以 `}` 收尾、无 `=` 的整文件 module、嵌套 module、
  override/default 成员归属）；`test/symbols-pascal-edges.test.js`
  （5 用例）覆盖导出的 `pascalScan` 跨行 `{…}`/`(*…*)` 注释、未闭合
  字符串延续与 `//` 行注释，以及嵌套类型 parent、限定名例程与实现段
  顶层函数；`test/symbols-gdscript-edges.test.js`（2 用例）覆盖类体内
  嵌套类（嵌套类与其 signal/var/const/enum 成员挂 parent）、`_` 前缀私有
  类名与 signal/const/enum 的可见性、无大括号 enum 单行范围。套装同时
  记录了两条有意提取器语义：容器在其结束行弹出（尾成员不能是块最后一
  行才能保留 parent）；单行类型声明不登记声明行上的成员。
  全量测试 1122 → 1140，全仓分支覆盖率 88.33% → 88.62%
  （行 98.51%、函数 96.97%）；lint、双 typecheck、密钥扫描、
  `verify:arch`、`verify:wiki` 与 `verify:bench` 保持全绿。

## [0.358.0] - 2026-12-03

- **修复 `buildCallEdges` 对畸形索引文件条目的崩溃**：`collectInheritanceCandidates`
  与 `collectClassNamesAndPaths` 遍历 `index.files` 时缺少主循环、
  `buildCallDefinitions` 与 `buildReceiverOriginsTable` 已有的空值守卫，
  不可信/陈旧索引里的单个 `null`（或 path 非字符串）条目会让调用图构建
  以 `TypeError` 中断。两个表构建器现在按同一守卫跳过非法条目，调用图
  分析在损坏索引上降级而非整体失败（回归由新增边界套件覆盖）。
- **调用图查询与建边引擎边界套件（纯测试）**：`callgraph.js` 分支覆盖率
  91.89% → 94.34%（行 99.41%、函数 100%），新增
  `test/callgraph-boundaries.test.js`（13 用例）：`callersFor`/
  `calleesFor`/`collectCallGraph` 容忍非数组输入、缺省 fromSymbol（空串=
  模块顶层）与非整数 line（归 0）、跳过 to/toSymbol 非字符串的边、
  按 `MAX_CALL_EDGES_PER_QUERY` 截断并置 truncated、非数组 symbols 的
  skipped 计数；`buildCallEdges` 覆盖非数组 files、空/坏路径条目、
  20000 调用边总数上限（异常旧索引不会吃满内存）与诊断收集器缺省
  lang；`buildImportBindings` 跳过非数组 edges 与 from/to 非字符串的边。
  全量测试 1109 → 1122，全仓分支覆盖率 88.13% → 88.29%
  （行 98.36%、函数 96.82%）；lint、双 typecheck、密钥扫描、
  `verify:arch` 与 `verify:bench` 保持全绿。

## [0.357.0] - 2026-12-03

- **repowiki-generate 渲染矩阵与合成防御补齐（纯测试）**：generate 工具
  分支覆盖率 84.04% → 92.47%（行 99.71%），产品代码零改动。纯 render
  矩阵覆盖 fresh 跳过的三种引用指纹状态（无指纹/全部已验证/部分未验证带
  原因计数）与生成报告的全部子行（重试、失败页、去重改名、孤儿页、
  prompt 截断、引用漂移、未覆盖引用提示带/不带原因、取消与多语言汇总）
  及 hint 退化；`sanitizeSources` 单测覆盖非数组输入、非字符串/空/超长/
  反引号包裹条目、去重、每节上限与未知路径；execute 防御经真实夹具——
  基线缺失/非法 JSON 与被引源码删除（架构页仍生成）、手工卡片缺
  sourceDigest/tags、子代理页面无 sections、子代理缺 stopReason（无索引
  的空结果路径）、activation 抛无 message 错误（unknown error 诊断且架构
  页仍生成）、合成期间取消（一页不写、不推断孤儿、可读续传提示）、
  wiki 语言目录被文件占用（逐页写失败与清单失败记 _index.json）、
  清单指纹一致但缺架构页（不短路并补回）。
  全量测试 1094 → 1109，全仓分支覆盖率 87.93% → 88.11%
  （行 98.34%、函数 96.78%）；lint、双 typecheck、密钥扫描、
  `verify:arch` 与 `verify:wiki` 保持全绿。

## [0.356.0] - 2026-12-03

- **repowiki-status 渲染矩阵与诊断防御补齐（纯测试）**：status 工具分支
  覆盖率 87.04% → 94.59%（行 100%），产品代码零改动。纯 `output.render`
  路径用合成值矩阵穷举——locale 回退标注、Index 行组合（schema 缺省、
  不兼容、解析器版本、跳过/不可信计数）、调用图不可用、调用洞察中枢/环/
  递归折叠（回路省略时退回成员列表）、坏引用总数与分页截断、越界/漂移
  摘要空态与示例、指纹覆盖率四种原因与页面示例、覆盖/健康/计划错误、
  Git detached/非仓库、模块依赖与耦合空态、循环组折叠与代表回路、
  未解析/重复/分层空态与示例、架构基线五种形态、未用导出与告警折叠；
  `execute` 防御边界经畸形资产夹具触发——lastRun 字段非法、清单 pages
  的 slug/path 非字符串与 sources/sections 非数组、绝对/上跳被引路径不
  探测、index lines 非整数/缺省、缺 edges/calls 的旧索引与坏基线 JSON、
  plan 引用未知层名、201 条被引路径耗尽 200 次探测预算（未验证不报缺失）。
  全量测试 1072 → 1094，全仓分支覆盖率 87.56% → 87.93%
  （行 98.33%、函数 96.75%）；lint、双 typecheck、密钥扫描、
  `verify:arch` 与 `verify:wiki` 保持全绿。

## [0.355.0] - 2026-12-03

- **导出/导入/重建工具分支覆盖补齐（纯测试）**：分支覆盖率最低的三个工具
  入口——`repowiki-import`（69.64% → 93.48%）、`repowiki-export`
  （76.67% → 91.11%）、`repowiki-index`（73.91% → 90.91%）——在不改动产品
  代码的前提下补到 ≥90%：新增 `test/tool-transfer-branches.test.js`
  （14 个用例）穷举此前未走的路径——`output.render` 的条件矩阵（无清单的
  手工快照、校验通过与校验失败带截断后缀、未登记文件带/不带路径清单、
  取消运行、有界复制失败明细、索引不兼容告警、capped/ignored/skipped 后缀
  与 git 溯源的分支名/detached HEAD 两种形态）以及 `execute` 的防御性边界
  （非法 JSON 清单默认拒绝而 `allowCorrupt=true` 放行、清单 `files` 非数组
  时复制白名单退化为全量、预取消信号产生部分快照/导入并给出可操作的续传
  提示、缺 `ctx.fs` 能力、空白 root 回退会话目录、非数组 exclude）。
  全量测试 1058 → 1072，全仓分支覆盖率 87.35% → 87.56%
  （行 98.32%、函数 96.67%）；lint、双 typecheck、密钥扫描、
  `verify:arch` 与 `verify:wiki` 保持全绿。

## [0.354.0] - 2026-12-03

- **DSH 上游双分支治理（BA1–BA10）**：stable/develop 分治 + upstream-mirror
  纯净镜像 + release/vX.Y 冻结快照 + verify-branches 门禁；UPSTREAM-BREAKING
  登记 UB-001..UB-012（**12 条全部已解决**：四条经源码令牌校验/文档级裁决/
  seam 契约审计，八条架构免疫，无需新宿主构建）。基线锁定 dsh 0.2.2-rc.5。
- **复杂度治理收官（BA11–BA75）**：全仓**高复杂度函数 135 → 0、复杂度负担
  736 → 0、max 86 → 14、架构分 45 → 65**；35 个文件清零（src 全部产品代码 +
  scripts 全部工具），每批次经九道门禁与路径化 A/B 等价性差分验证，基线
  （环组/重复块/未解析导入）全程不变。测试 1043 → 1058。
- **工程卫生守卫（BA76–BA77）**：npm run lint 完全清零（0 error 0 warning）；
  新增零依赖自定义规则 `local/no-double-jsdoc` 拦截重构残留的孤儿 JSDoc，
  一次性清除 78 块死亡文档（−794 行）。

## [0.353.0] - 2026-12-01

- **repowiki-cards 工具分解（纯重构）**：cards 工厂 `repowikiCardsTool`
  （复杂度 37——仓库 max）重组为模块作用域 helper——`resolveCardsArgs`
  （target/limit/offset/depth 归一化）、`searchCardsMatches`（符号检索派发）、
  `rankHybridMatches`（卡片/Wiki/已采信记忆之上的 BM25 重排）、
  `rankKnowledgeDocuments`（docs BM25 与空 query 提示）、六个 facet 收集器
  （references/imports/dependents/usages/callGraph/wikiReferences，由
  `collectCardsFacets` 汇总）、`summarizeIncludedMemories`、
  `lazyAcceptedMemories`（docs 与 includeMemory 共享的记忆缓存）、
  `assembleCardsResult`（输出装配，键序保持）及提取出的 `renderCardsResult`
  与 `summarizeCardsResult`。等价性经 40 场景工具级 A/B：seeded fixture
  语料（卡片 + Wiki 清单 + accepted/pending 记忆，覆盖 docs/hybrid/wiki/
  memory/locale 回退）与 AITester/skillspector 实弹（references 81/87 条、
  usages、callGraph、dependents、hybrid、docs）——execute 结果、render 文本
  与 presentResult 摘要与 HEAD **逐字节一致**；1043 测试全绿。
  负担 785→756、max 37→36、high 134。

## [0.352.0] - 2026-12-01

- **repowiki-extract execute 分解（纯重构）**：抽取工具的 `execute`（复杂度
  35）与工厂 `repowikiExtractTool`（36）重组为模块作用域 helper——
  `runLocaleExtraction`（单 locale 编排：共享游标的有界并发 worker 循环、
  失败排序、知识库清单写盘阶段）、`processExtractCandidate`（单候选流水线：
  防护跳过 → 源码读取 → 派发重试 → 渲染 → 写卡，返回
  `{tally, retried, aborted, failed}` 计数载体）、`dispatchCardExtraction`
  （指数退避有界重试；明确 skip 不重试，取消立即停止）、`writeExtractedCard`
  （资产根临界区内写前二次判定 + 写卡）、`writeLocaleKnowledgeIndex`
  （模块→卡片清单 + lastRun 快照，原键序保持）、`readExtractSource`、
  `extractSkipReason`、`extractProjectContext`。等价性经 13 场景工具级 A/B
  （stub 子代理）：首抽/未变跳过/强制重抽/人工修订保护/孤儿卡片/纯非 ASCII
  空 slug 失败/多 locale/重试后成功/全部失败/运行中取消/并发 2/无索引——
  execute 结果与全部写盘产物（卡片 + 知识库清单，时间戳与临时路径归一化）
  与 HEAD **逐字节一致**；1043 测试全绿。负担 828→785、high 138→136。

## [0.351.0] - 2026-12-01

- **buildExternalImports 分解（纯重构）**：外部导入来源构建器（复杂度
  36）重组为模块作用域 helper——`externalImportEdgeLines`（已解析边行
  索引）、`externalImportSpecifier`（判定链：非相对、JS/TS 仅 node:
  内置、无解析边、顶层名非仓库模块）、`addExternalImportNames`（具名/
  别名本地名）、`addExternalBoundModules`（`import x`/`import x as y`/
  `import * as ns` 的模块对象绑定）。等价性经完整索引文档级 A/B：
  AITester（998 文件/20000 调用/unresolved 386）与 skillspector
  （181/4601/182）**逐字节一致**（外部导入表喂给 unresolved 调用诊断，
  unresolved 计数一致即覆盖该路径）；1043 测试全绿。负担 850→828、
  high 139→138。

## [0.350.0] - 2026-12-01

- **extractHaskell 分解（纯重构）**：Haskell 符号提取器（复杂度 40）
  重组为模块作用域 helper——`haskellClassMembers`（类体方法签名，含
  多行 `name` / `::` 配对）、`haskellTypeLevelDecls`（module / data /
  newtype / type family / class / pattern 类型级声明）、
  `haskellValueLevelDecls`（操作符签名/定义、值签名、多行签名、函数
  定义，保留字排除改为 `HASKELL_DEF_KEYWORDS` 集合）、
  `mergeHaskellDecls`（签名+定义按作用域合并、范围取并集、按导出
  清单判可见性）。裸名分支保持"命中即消耗当前行（即使下一行不是
  `::`）"的语义（返回空数组而非 null）。等价性经专属 Haskell 语料
  A/B：合成模块覆盖导出清单、record、newtype、type family、类方法
  （含多行签名）、pattern 同义、操作符定义与下划线私有名——产出
  **完整索引逐字节一致**（16 个符号的 kind/exported/行域全部吻合），
  AITester 与 skillspector 亦一致；1043 测试全绿。负担 876→850、
  max 41→37、high 140→139。

## [0.349.0] - 2026-12-01

- **buildReexportMaps 分解（纯重构）**：barrel/再导出映射构建器（复杂度
  40）重组为模块作用域 helper——`reexportDefinitions`（默认导出名表 +
  Python 文件集合）、`addStarTarget`（星号再导出目标去重——原 part 与
  star 两处重复的插入逻辑合并）、`addNamedTarget`、`addReexportAlias`
  （同目标同原名去重）、`aliasMapOf`（边别名解析），
  `collectReexportEdges` 保留 part/显式再导出/Python 包 barrel 门控与
  star/named/alias 登记循环。等价性经完整索引文档级 A/B：AITester
  （998 文件/20000 调用）与 skillspector（Python，181/4601）**逐字节
  一致**；下游 references 输出（`repowiki-cards references=true`）双语
  料亦字节一致；1043 测试全绿。负担 899→876，max 41 不变。

## [0.348.0] - 2026-12-01

- **fenceLang 查表重构（纯重构）**：Markdown 围栏语言 switch（复杂度
  48，~50 个 case）改为 `FENCE_LANG_ALIASES` 别名表（shell→bash、
  objc→objectivec）+ `FENCE_LANG_IDS` 全语言集合，函数体化为
  `aliases[lang] ?? (ids.has(lang) ? lang : '')`。等价性经穷尽直调
  差分：59 个输入（全部支持语言、未知串、空/空白、非字符串值、错误
  大小写）两侧**逐字节一致**；docs-consistency 测试（文档化语言必须
  有非空围栏标签）通过；1043 测试全绿。负担 932→899、max 48→41、
  high 141→140。

## [0.347.0] - 2026-12-01

- **usageImporters 分解（纯重构）**：导入方查找（复杂度 35）重组为模块
  作用域 helper——`isUsageImporterEdge`（逐边过滤级联：具名/星号命中、
  Python `__all__` 收窄、Dart `hide` 排除、Rust/Go 通配可见性）、
  `usageEdgeAliases`（本地别名提取；再导出边的 aliases 是导出名映射
  而非导入方绑定名）、`addUsageImporter`（逐文件行号/别名登记）、
  `summarizeUsageImporters`（排序汇总）。等价性经三路结果级 A/B：
  AITester 与 skillspector 的 `repowiki-cards usages=true` + 确定性
  直调目标集、以及 `repowiki-context` 符号锚点+usages 组合——全部与
  HEAD **逐字节一致**；1043 测试全绿。负担 953→932、max 48、
  high 141 不变。

## [0.346.0] - 2026-12-01

- **WikiPanel 分解（纯重构）**：Wiki 面板（复杂度 39）重组为工厂作用域
  单元——`wikiSelectedView`（已选页面：返回按钮 + 标题 + Markdown 渲染）、
  `wikiManifestWarnings`（六条清单级诊断：卡片/记忆过期、失败/缺失/非法/
  重复页）、`filterWikiList`/`groupWikiList`（搜索 + 仅未覆盖过滤、模块
  分组）、`collectWikiCoverageSummary`（引用覆盖率汇总）、
  `wikiCoverageNoteLines`（越界/未检查与覆盖率缺口摘要段）、
  `wikiListEntryButton`（标题 + 覆盖/越界/孤儿徽章 + 日期）。等价性经
  页面级 A/B：12 状态整树快照与 HEAD **逐字节一致**；清单告警路径由
  Wiki 页签单测覆盖（本批中单测捕获了与既有 `wikiDiagnostics` helper
  的命名冲突，改名修复）；1043 测试全绿。负担 978→953、high 142→141、
  max 48 不变。

## [0.345.0] - 2026-12-01

- **repowikiContextTool execute 分解（纯重构）**：上下文工具的 execute
  （复杂度 44）按证据管线重组为八个提取 helper——`collectAnchorUsages`
  （符号锚点词法使用点）、`rankKnowledgeDocs`（卡片/Wiki/已采信记忆排序）、
  `applyRepoMapFallback`（无锚点命中才用静态 PageRank 兜底）、
  `readContextSnippets`（逐文件源码读取与不可读披露）、
  `collectContextRelations`（前 5 文件 import/依赖、循环组、fan-in 枢纽）、
  `renderContextRelationLines`、`collectContextWarnings`（锚点/语言/回退/
  使用量上限披露）、`renderContextFileLines`；execute 保留装配、参数钳制、
  pack 组装与结果形状。等价性经结果级 A/B：AITester 上五种参数组合
  （纯查询、路径锚点、符号锚点+usages、未命中、空查询早返）与 HEAD
  **逐字节一致**；1043 测试全绿。负担 1036→978、high 144→142、
  max 48 不变。

## [0.344.0] - 2026-12-01

- **computeSymbolImpact 分解（纯重构）**：符号级影响面计算（复杂度 45）
  按五段数据流重组——`impactDepthLimit`（深度/结果上限钳制）、
  `selectedSymbolsByPath`（变更符号按定义文件分组）、
  `collectImportImpact`（byTo 边索引 + 通配/具名导入匹配选中符号）、
  `addReexportImpact`（barrel 再导出站点算直接影响）、
  `collectCallImpact`（去重调用站点证据与独立上限）、
  `expandImpactBfs`（广度优先展开与结果截断、testEntries 不截断）；
  原两处重复的三行插入（direct 集合与引用站点合并）合并为
  `addDirectSymbol`/`addReferenceSite`。等价性经结果级 A/B：AITester
  上 `repowiki-impact` 文件级（472 impacted）与符号级（60 impacted，
  callBlast）及渲染文本与 HEAD **逐字节一致**；1043 测试全绿。
  负担 1067→1036、high 145→144、max 48 不变。

## [0.343.0] - 2026-12-01

- **maskSources 状态机分解（纯重构）**：注释/字符串遮蔽状态机（复杂度
  45，七种模式）按模式重组为 handler——`MaskState`（模式/块深度/三引号
  字符载体）、`maskBlockChar`（块注释与 Swift 专属嵌套深度）、
  `maskTripleChar`（三引号：转义引号不参与闭合、行尾反斜杠不吞换行）、
  `maskQuotedChar`（单/双引号与反引号，同转义规则）、`maskCodeChar`
  （分流：行/块注释起始、经 `isHashCommentStart` 的 `#` 分流——
  Python 无条件/前置空白/PHP `#[` 排除/JS 私有字段仅行首、三引号优先、
  引号开合）。handler 返回 `{line, skip}` 保持字符游标与遮蔽行精确。
  等价性经完整索引文档级 A/B：AITester（20000 调用，docstring 已遮蔽）
  与 skillspector（4601）**逐字节一致**；另建遮蔽专属语料（Swift 嵌套
  块注释、JS 模板与私有字段、含假调用的 Python docstring、Ruby 行中
  `#`）——假调用被正确排除、真调用保留且字节一致；1043 测试全绿。
  负担 1098→1067、high 146→145、max 48 不变。

## [0.342.0] - 2026-12-01

- **extractAda 分解（纯重构）**：Ada 符号提取器（复杂度 46）按语法构造
  重组为模块作用域 handler——`adaExported`（private 单元帧的导出判定，
  四处共用）、`adaMarkPrivate`、`adaCloseUnit`（end 行：内层控制结构只
  调 record 深度、裸 `end;` 关闭最近匿名 declare 块、命名 end 关闭单元
  并回填 endLine）与 `adaPushPackage`/`adaPushSubprogram`/`adaPushType`/
  `adaPushObject`（各返回是否命中，循环的 `genericPending` 复位语义保持）。
  两大真实语料均无 Ada 文件，故等价性用专门的 Ada 语料 A/B 证明：覆盖
  包规格+包体、表达式函数、单行 body、匿名 declare 块、task type、
  record 与 private 段的合成语料产出**完整索引逐字节一致**；AITester
  与 skillspector 亦保持一致；1043 测试全绿。负担 1129→1098，max 48
  不变。

## [0.341.0] - 2026-12-01

- **collectSymbolUsages 分解（纯重构）**：词法使用点收集器（复杂度 48）
  按数据流重组为模块作用域 helper——`collectUsageTargets`（命中符号
  收割与 5 目标上限）、`dartLibraryScanState`（Dart 同库文件/符号映射、
  独立上限与溢出集合）、`buildUsageScanPlan`（导入方查找、定义文件
  自扫与定义范围排除、导入方 import 行与别名登记、同库文件注册）、
  `scanUsageSites`（有序文件读取与不可读披露、逐符号排序、站点预算
  共享与截断标记）、`buildUsageEntries`（导入方 (path, line) 去重展开、
  文件上限外导入方的截断标记、条目汇总）；目标键格式抽为共享
  `usageTargetKey`。等价性经查询级 A/B：确定性目标集直调
  `collectSymbolUsages`（跨文件符号、行号混合、超 5 目标上限）+
  完整 `repowiki-cards usages=true` 工具管线——AITester 与
  skillspector 双侧**逐字节一致**（含预算截断路径）；1043 测试全绿。
  负担 1155→1129，max 48、high 146 不变。

## [0.340.0] - 2026-12-01

- **extractImports 分发表重构（纯重构）**：导入提取的语言分发 if 链
  （复杂度 48，45+ 语言 ~45 个分支）改为 `IMPORT_EXTRACTORS` 表（与
  `SYMBOL_EXTRACTORS`/`IMPORT_RESOLVERS` 同范式）：每语言一条提取器，
  vue/svelte、verilog/systemverilog、c/cpp 共用，未登记语言返回空；
  各行扫描提取器共用的 CRLF 归一切行抽为 `importLinesOf` helper。
  等价性经完整索引文档级 A/B：AITester（998 文件/4283 边/20000 调用）
  与 skillspector（181/639/4601）**完整索引逐字节一致**；1043 测试
  全绿。负担 1189→1155、high 147→146、max 49→48。

## [0.339.0] - 2026-12-01

- **extractSymbols 分发表重构（纯重构）**：符号提取的语言分发 if 链
  （复杂度 49，45+ 语言 ~45 个分支）改为 `SYMBOL_EXTRACTORS` 表（与
  `IMPORT_RESOLVERS`/`STACK_DETECTORS`/`NESTED_MANIFEST_RULES` 同范式）：
  每语言一条提取器，vue/svelte、verilog/systemverilog、c/cpp 共用，
  未登记语言返回空数组。等价性经完整索引文档级 A/B：AITester（998 文件/
  21734 符号/20000 调用）与 skillspector（181/3407/4601）**完整索引逐
  字节一致**；1043 测试全绿。负担 1224→1189、high 148→147、max 50→49。
- **安全：cross-spawn 7.0.6→7.1.2**：严重 advisory GHSA-ghv9-86vm-4v8m
  （Windows 批处理文件命令注入，影响 7.0.0–7.0.6），经 eslint 间接引入。
  就地修补（仍在 eslint 声明的 ^7.0.6 范围内，仅 lockfile 变更）；
  `npm audit --audit-level=high` 恢复归零。

## [0.338.0] - 2026-12-01

- **resolveImportEdge 分发表重构（纯重构）**：语言分发的 if 链（复杂度
  49，30+ 语言 ~40 个分支）改为 `IMPORT_RESOLVERS` 表（与
  `STACK_DETECTORS`/`NESTED_MANIFEST_RULES` 同一表格化范式）：每语言一
  条解析器，c/cpp 与 verilog/systemverilog 共用，未登记语言落到 JS/TS
  分支。带 kind 内部分支的语言（rust/php/dart/gdscript/verilog）抽出独立
  解析器包装器（resolveRustImport 等），主体逐字搬运。等价性经完整索引
  文档级 A/B：AITester（998 文件/4283 边/20000 调用）与 skillspector
  （181 文件/639 边/4601 调用）**完整索引逐字节一致**；1043 测试全绿。
  负担 1259→1224、high 149→148、max 50 不变。

## [0.337.0] - 2026-12-01

- **buildReferenceIndex 分解（纯重构）**：反向引用构建器（复杂度 52）重组为
  模块作用域 helper——`lazyStarDefinitions`（导出名表惰性求值，保持原有
  懒语义）、`expandEdgeSymbolNames`（Python `__all__` 收窄、Dart `hide`
  排除、Rust/Go/Dart 通配可见名展开三套星号语义）、`addReferenceSite`
  （同文件同行去重的写入器）、`collectBarrelEdges`、`resolveBarrelReferences`
  （barrel 再导出归因：通配潜在引用、barrel 本地遮蔽、歧义不下传）、
  `sortReferenceIndex`（稳定排序输出）；原先两段重复的 byName/refs 插入
  逻辑合并为 `addReferenceSite`（DRY）。等价性经查询级 A/B：两个真实语料
  上 `repowiki-cards references=true` 输出逐字段一致——AITester
  （JS/TS，81 条引用 / 230 站点）与 skillspector（Python，87 条 / 393
  站点）**逐字节一致**；1043 测试全绿。负担 1294→1259、max 53→50。

## [0.336.0] - 2026-12-01

- **useRepoWikiDerived 分解（纯重构）**：派生数据 hook（复杂度 53）重组——
  每个 `useMemo` 只留依赖外壳，memo 体移入八个工厂作用域纯函数：
  `buildCardRows`（行形状：符号检索文本、循环徽章、卡片拼接）、
  `staleCardSet`（sourceDigest 漂移）、`filterCardRows` + `sortCardRows`
  （状态/语言/标签过滤、词元评分、分数→标题/更新/路径排序）、
  `topTagsFrom`、`groupRowsByModule`（根目录最前的模块分组）、
  `languageDistributionFrom`（索引 stats 优先、文件行回退）、
  `baselineDriftFor`（SCC 循环签名与存档基线比对）。所有 useMemo 依赖
  数组不变。等价性经页面级 A/B：12 状态整树快照与 HEAD **逐字节一致**；
  1043 测试全绿。负担 1333→1294、max 54→53。

## [0.335.0] - 2026-12-01

- **RepoWikiPage 分解（纯重构）**：主页面组件（复杂度 64，529 行）重组为
  四个工厂作用域单元——`useVisibilityReload`（页面可见时重载，依赖
  `[load, current, overview]` 不变）、`useRepoWikiKeys`（Escape 关详情、
  卡片页 `/` 聚焦搜索框，effect 依赖数组与原有陈旧闭包语义保持）、
  `RepoWikiHeader`（工作区下拉含空列表降级、总览/单库切换、刷新按钮及
  guard 包装的处理器）、`RepoWikiStatus`（idle/no-session/no-asset/
  loading/error 五状态分支与无 guard 包装的重试按钮；ready 与未知状态
  渲染 null）。等价性经页面级 A/B：用冒烟测试 fixture 挂载页面，12 个
  状态（总览、选库就绪、搜索、待更新筛选、详情开、Escape 关、Wiki
  页签、Wiki 页打开、返回、记忆页签、记忆条目打开、切回总览）逐一
  快照整棵渲染树（桩的 createElement 内联展开函数组件，树即解析后的
  DOM）与全量文案，HEAD 与重构**逐字节一致**；1043 测试全绿。
  负担 1361→1333、max 64→54。

## [0.334.0] - 2026-12-01

- **renderMermaidDiagram 分解（纯重构）**：Wiki 的 mermaid 渲染器（58）
  重组为三个提取 helper——`parseMermaidNode`（形状/标签抽取，引号标签
  与括号阈值处理）、`parseMermaidGraph`（逐行扫描：表头方向识别、四种
  箭头、subgraph 成员归属、directive 行跳过，返回
  `{nodes, edges, groups, ids, dir}`，不支持的图类型返回 null）、
  `layoutMermaidNodes`（最长路径分层 + 有界松弛循环、中文感知宽度估算、
  LR 纵列 / TD 横排布置，返回 `{positions, width, height}`）；
  `renderMermaidDiagram` 只保留 SVG 元素组装。等价性经 UI 级 A/B：含 7 个
  图的电池（TD/LR、圆角/矩形/圆/柱/判断形状、边标签、subgraph、引号
  标签、classDef/style 指令、不支持的 sequenceDiagram、空图）经客户端
  冒烟桩挂载，全部渲染出的 SVG 子树**逐字节一致**；1043 测试全绿。
  负担 1390→1361。

## [0.333.0] - 2026-12-01

- **extractReceiverOrigins 分解（纯重构）**：receiver 来源提取器（55）
  重组为提取 helper——`collectScopeBindings`（逐行绑定收集与类体属性
  归属）、`resolvableRecord`/`pushOriginEntry`（生产者判定与去重写入）、
  `emitScopeOrigins`/`emitClosureOrigins`（作用域记录的形参遮蔽与全文件
  唯一性守卫、闭包捕获的唯一作用域名要求）。等价性经全量 A/B：AITester
  （18.3MB 索引文档）与 skillspector（3.2MB）**完整索引逐字节一致**
  ——receiverOrigins 影响调用归因，边/调用数组一致即覆盖全路径；1043
  测试全绿。负担 1423→1390。

## [0.332.0] - 2026-12-01

- **repowikiGenerateTool 分解（纯重构）**：生成工具的 runForLocale 闭包
  （execute 63）重组为四个提取 helper——`checkWikiFreshness`（增量短路：
  卡片/记忆/结构指纹 + 引用漂移核对，返回跳过记录）、`synthesizeThemePages`
  （LLM 合成与指数退避重试）、`collectCitationDigests`（锁外有界读取被引用
  文件并记录缺失原因）、`writeWikiPages`（锁内写阶段：slug 去重、逐页失败
  隔离、清单 v3 指纹、孤儿只报告、协作式取消）。等价性经全量 A/B：五个
  场景（theme 首次/短路跳过 skippedFresh/module 粒度/force 重合成/无卡片
  locale）与三份写盘产物（清单 JSON、overview 页、确定性架构页全文）
  **逐字段一致**（时间戳与临时目录归一化），1043 测试全绿。负担
  1505→1423、max 66→64。

## [0.331.0] - 2026-12-01

- **verifyLocale 分解（纯重构）**：Wiki 门禁的单 locale 校验器（67）重组
  为提取 helper——`computeWikiStaleness`（卡片/图/记忆指纹比对，与
  generate 增量短路同口径）、`duplicateManifestEntries`、
  `validateManifestPaths`、`collectLinkDiagnostics`（Markdown 相对链接
  解析、越出项目根判定、有界探测）、`collectCitationDiagnostics`
  （引用存在性/越界/漂移/覆盖率；issue/warning 记录器注入，保持严格
  模式的严重性规则与问题码发射顺序）。等价性经全量 A/B：构造覆盖缺失
  页/重复 slug/孤儿/非法路径/失败页/引用的 wiki 语料，在 default /
  strict / require-assets / zh / en 五种模式下结果**逐字节一致**（issues、
  warnings、结构化 problems 全比对），1043 测试全绿。负担 1554→1505。

## [0.330.0] - 2026-12-01

- **repowikiImpactTool 分解（纯重构）**：影响面工具的 execute（47）与
  render（40）重组为提取 helper——`collectSymbolUsages`（词法使用点扫描：
  有界导入方文件、不可读文件如实披露、Dart 同库兄弟文件单独限额）、
  `collectCallBlast`（不同调用方函数 vs 调用点计数）、`collectImpactNotes`
  （提示行保持原 if 顺序）、`renderSymbolScopeLines` 与
  `renderArchitectureLines`（文本渲染分段）。等价性经全量 A/B：AITester
  的文件级（472 受影响/风险 70）与符号级（60 受影响/callBlast 1/含 hint）
  输出**JSON 与渲染文本逐字节一致**，1043 测试全绿。负担 1660→1554、
  max 86→67。

## [0.329.0] - 2026-12-01

- **repowikiStatusTool 分解（纯重构）**：状态工具 execute（79）重组为提取
  helper——`pushIndexWarnings`（索引兼容/版本告警）、`countCardStaleness`、
  `shapeLastExtract`（抽取快照整形）、`analyzeWikiIntegrity`（重复 slug、
  孤儿/陈旧/缺失/非法路径页、失败页、图与记忆指纹漂移，告警保持原顺序）、
  `analyzeWikiCitations`（引用存在性/越界/漂移/覆盖率，告警独立通道，
  保留健康分去重过滤契约）、`countMemoryStatus`、`readStatusFacts`
  （有界源码读取→重复块+复杂度）、`compareBaselineForStatus`；execute 只剩
  locale/资产初始化、小型派生报告与输出装配。等价性经全量 A/B：AITester
  （998 文件）完整 status 输出**逐字段一致**（仅索引 generatedAt 时间戳为
  探针噪声），1043 测试全绿。负担 1768→1660、max 87→86。

## [0.328.0] - 2026-12-01

- **buildIndex 分解（纯重构）**：索引编排器（估计复杂度 97）重组为提取
  helper——`NESTED_MANIFEST_RULES` + `selectManifests`（16 类嵌套清单上限
  转为表驱动，任一上限命中即整份跳过，与原链式 `if…continue` 逐位一致）、
  `readManifestTexts`（有界并发读取、键顺序确定）、`tallyIndexResults`
  （并行结果计数）、`collectKotlinTypeNames`、`resolveDependencyEdges`
  （第二遍依赖边，含 Kotlin 类型通配收窄与 Go internal 违规）、
  `countLanguagesByFile` / `capInternalWarnings`；主流程现为
  walk → 解析 → 清单 → 边 → 调用图 → 文档 的扁平编排。等价性经全量 A/B
  差分：AITester（998 文件/21734 符号/4283 边/20000 调用）与 skillspector
  （181/3407/639/4601）**索引文档逐字节一致**（18.3MB/3.2MB JSON，
  仅剔除时间戳），1043 测试全绿。buildIndex 97→~14、全库负担 1848→1768、
  max 97→87。

## [0.327.0] - 2026-12-01

- **buildCallEdges 分解（纯重构）**：调用图归因核心（估计复杂度 83）重组为
  五个提取出的纯函数——`buildCallDefinitions`（可调用定义表 + 全量符号名）、
  `buildInheritanceTables`（轻量继承图 + 类名集合 + 类路径表）、
  `buildReceiverOriginsTable`（赋值来源表）、`isExternalReceiverBinding`
  （导入来源外部证明）、`resolveConstructorTarget`（构造调用归因，含本地/
  barrel 收窄与去重）——主循环只剩逐调用点的扁平解析。等价性经全量 A/B
  差分证明：AITester（998 文件、20000 调用边、386 未解析）与 skillspector
  （181 文件、4601 边、182 未解析）**调用边数组与未解析明细逐字节一致**，
  1043 测试全绿。buildCallEdges 83→34、全库负担 1890→1848（高复杂函数
  计数 141→142：一个新 helper 为 16——正是 v0.326 负担棘轮设计要接受的
  拆分情形）。

## [0.326.0] - 2026-12-01

- **RepoWikiPage 分解（client.js，纯重构）**：全库最大热点——页面组件
  （估计复杂度 176）——拆为三个自定义 hook（`useRepoWikiData` 工作区数据
  装载与取消、`useOverviewData` 总览统计、`useRepoWikiDerived` 纯派生
  memo 链）与一个展示组件 `RepoWikiFacts`（统计行/告警/语言分布/高风险
  入口/基线/核心文件）；页面只留工作区选择、UI 状态与外壳，共享样式提到
  工厂作用域。行为零变化：46 个客户端冒烟测试不改一行通过，自索引重建
  统计一致（152 文件/418 边/285 未解析）。客户端复杂度 RepoWikiPage
  176→64、全库 max 176→97。
- **复杂度负担棘轮（架构门禁口径升级）**：`highComplexity`（≥15 函数计数）
  是对拆分敏感的阶跃函数——正是本次重构把计数从 139 推到 141、却把全库
  超出总量砍掉 63、max 砍掉 79。`computeComplexity` 新增 `burden`
  （Σ max(0, 复杂度 − 阈值)），基线新增同名 ceiling，门禁以负担为硬棘轮、
  计数降级为"蠕变兜底"（仅当负担未同步改善时计数增长才判回归，用本批
  真实数字 139/141 vs 1954/1891 建了定向测试）；旧基线无该字段时保持原
  行为直到下次 `--update`；`repowiki-status` 的复杂度段新增 burden。

## [0.325.0] - 2026-12-01

- **技术栈检测器表驱动重构**（纯重构，行为零变化）：detectStack 已膨胀为 29 分支
  else-if 分发器（圈复杂度 130，自索引热点之一），现改为 STACK_DETECTORS 表
  （match + run）驱动 30 个导出的 detectXxxManifest 纯函数，detectStack 仅保留
  遍历、首匹配 break（等价原 else-if 语义）与技术去重。
- 等价性经 differential 验证：24 份覆盖全部检测器的合成清单 + 4 份真实语料清单
  下新旧输出逐字节一致；自索引重建统计不变（152 文件/418 边/285 unresolved），
  无 parser bump。stack.js 高复杂度函数 1→0（文件内最高 21）、全仓 140→139。

## [0.324.0] - 2026-12-01

- **修复符号块范围吞掉文件后半的真实缺陷**（跨语言精度）：findBlockEnd 此前朴素计数花括号——
  字符串字面量（`includes('{')`）、JSDoc 类型标签（`@param {string}`）、正则字符类与转义
  （`[^={]`、`\{`）、以及最大头——**单行 JSDoc**（`/** … */` 同行闭合却悄悄开启跨行块注释
  状态、跳过之后每一行直到下一个 `*/`）都会把 endLine 撑到文件末尾；Java/C# 成员匹配器里
  `new RegExp(`…\{`)` 的模板字符串同理。自索引可见的效应触目惊心：extractDart 被记为
  88–6796（整个文件）、maxComplexity **1469→176**、高复杂度函数 163→140——剩余热点
  （RepoWikiPage、detectStack、buildIndex）是真实大函数而非测量假象。164 处膨胀范围全部
  收敛到正确边界。
- 解析器 v58（schema 仍 v10）：修正 files[].symbols[].endLine，需重建索引。语料调用图计数
  不变（AITester 386 未解析 / 6,508 歧义、skillspector 182/556）——修复收窄在范围精度与其
  喂养的复杂度信号。
- stripCommentsAndStrings/findBlockEnd 导出供直接测试；新增 3 个回归测试（字符串/正则括号、
  单行与跨行 JSDoc、跨行模板字符串）。

## [0.323.0] - 2026-12-01

- **消除唯一的真实跨源重复块**：审计架构基线报告的 11 个重复块——9 个为良性测试样板（import 头、
  fixture 构造）、1 个为三行 CLI 入口惯用法、1 个为 JSON schema 声明巧合，唯一真实重复是
  `module-doc.js#moduleHubs` 复制了 `references.js#topDependents` 的 fan-in 聚合（带模块过滤）。
  提取共享导出 `aggregateFanIn(edges, targetFilter?)` 供 topDependents 与 moduleHubs 复用；
  重复组 11→10、行为零变化（1037 测试全绿），新增 helper 契约回归测试（去重/自引用/坏边/过滤）。

## [0.322.0] - 2026-12-01

- **无卡片时确定性架构页保底生成**：repowiki-generate 此前在无知识卡片时于页面流水线之前整体短路
  （`No knowledge cards found …`），导致新索引仓库的 wiki 全空——连只依赖索引事实（层级/循环/
  PageRank/基线）的零模型架构总览都没有。卡片门现降级为提示而非短路：module 颗粒（或主题合成
  为空）时架构页照常写出，且无卡片提示优先于主题空提示，引导用户先跑 repowiki-extract。
  端到端验证：本仓库自资产现在含可验证的架构页（33 引用全跟踪，verify:wiki 严格模式 PASS）。

## [0.321.0] - 2026-12-01

- **性能预算门禁**：`npm run verify:bench`（scripts/verify-bench.mjs）跑合成基准（与
  `npm run bench` 同一 1000 文件仓库），cold 超 120ms、warm 超 60ms、RSS 超 140MiB 即失败。
  预算取实测基线（57/22/86）的约 2 倍裕度——机器间 I/O 波动不误报、真实回归必拦截；
  同时复核增量调用图一致性守卫与临时目录清理。measureBench/budgetBreaches/PERF_BUDGET
  导出并带单元测试（自定义预算、逐项判定）；CI 新增 performance job。bench.mjs 导出
  makeSyntheticRepo 且仅直接执行时跑主流程，门禁与基准复用同一 fixture。

## [0.320.0] - 2026-12-01

- **receiver 限定的构造归因**（债务复核后实施）：`ex.ExecutorAgent()`、`live_mc.CandidateResult()`
  这类"`from src.agents import executor as ex` 后 receiver 形态构造"此前无候选——class 不进
  可调用定义索引、裸构造块又拒绝任何 receiver。v0.313 后重新量化发现 AITester 有 **75 个未解析
  站点**的 receiver 经导入绑定唯一解析到仓库文件；成立时构造归因到该文件的类（与既有裸构造
  归因同一边形态）。其余 receiver（局部变量、外部库别名、多文件 barrel）一律保持未解析，
  不凭类名猜目标。
- 解析器 v57（schema 仍 v10），需重建索引。
- AITester unresolved 403→**386**、歧义 6,523→6,508（部分歧义收窄为唯一边）、skillspector 不变 182；
  3 个回归测试（唯一绑定归因/无绑定保守/多文件 barrel 守卫），1027 测试全绿。
- **债务台账更新**：模块别名归因（`_suite = real_fn` 具名再导出）重新量化为**14 站点 / 954 个
  Python 文件中仅 1 个文件**——v0.307 的 YAGNI 决策仍然成立。

## [0.319.0] - 2026-12-01

- **纯测试批次：客户端事件效应覆盖**：此前 document 桩的 addEventListener 是空函数，
  三个真实 UI 事件效应从未触发——`/` 聚焦搜索框快捷键（含输入控件与 Ctrl 修饰排除）、
  `Escape` 关闭已打开的卡片详情、`visibilitychange` 页面重新可见时刷新 / 隐藏时不动。
  桩改为带监听器注册表的事件总线、测试经 dispatchDocEvent 触发；另补总览模式单库统计
  失败的行级错误披露（loadFailed 文案而非吞掉）。client.js 行 97.43→98.02、
  分支 81.55→82.54、函数 91.17→91.76；全仓 98.37/88.22/95.62，1024 测试全绿。
  无源码变更，无 parser/schema 变更。

## [0.318.0] - 2026-12-01

- **纯测试批次：Web 客户端的覆盖加固**：client.js 此前分支 81.55/函数 91.17。新增 4 个测试：
  ①未选工作区时生成动作的 needWorkspace 提示（先切单库模式——页面默认总览模式才渲染生成按钮组）；
  ②Wiki 空态文案（给 fake-remote helper 新增 dirsOverride 参数——页面条目从目录枚举而非清单，
  固定 dirs 字典无法表达空目录）；③Wiki 搜索按标题/文件过滤；④Markdown 分隔线与引用块渲染。
  client.js 行 97.43→97.80、分支 81.55→81.97、函数 91.17→91.74；全仓 98.35/88.20/95.62，
  1020 测试全绿。无源码变更，无 parser/schema 变更。

## [0.317.0] - 2026-12-01

- **纯测试批次：上下文工具的覆盖加固**：src/tool-context.js 此前分支 76.26/函数 92.31。新增 3 个测试：
  ①render 纯函数的降级兜底（无索引与空文本值产出文案不抛错）；②已采信记忆作为知识文档参与路由
  （经真实 writeMemory 写入，JSON frontmatter 契约端到端验证）；③符号锚点使用点扫描的不可读
  importer 披露（`usage unknown for` 关系行）。tool-context.js 行→100.00、函数 92.31→96.15；
  全仓 98.30/88.14/95.50，1016 测试全绿。无源码变更，无 parser/schema 变更。

## [0.316.0] - 2026-12-01

- **纯测试批次：卡片工具的覆盖加固**：src/tool-cards.js 此前没有专门测试，references/imports/dependents/
  usages/callGraph/wikiReferences 六个输出参数只被无关角落间接覆盖。新增 test/tool-cards.test.js
  经真实工具链路（索引 → execute → render）驱动全部六个参数：导入级引用、依赖方、词法使用点、
  函数级调用图条目结构、wiki 清单缺失降级提示、页面级 wiki 引用与渲染文本。tool-cards.js 行
  98.30→100、分支 86.44→87.36、函数 78.57→80；全仓 98.28/88.05/95.45，1013 测试全绿。
  无源码变更，无 parser/schema 变更。

## [0.315.0] - 2026-12-01

- **纯测试批次：影响面工具的覆盖加固**：src/tool-impact.js 此前分支 68.99/函数 87.10。新增 4 个测试
  补结构性缺口：①presentCall 查询意图卡片（depth 缺省 2、includeCallGraph 缺省开、列表形 paths/symbols
  拼接）；②readChangedSources 的不可读 catch（索引命中但源码已删 → 热点统计降级为空而非报错）；
  ③Dart part 同库使用点扫描（`part 'p.dart'` 兄弟文件无导入边也能扫到符号使用）；④循环组渲染分支
  （三文件环展示前三个成员 + 完整代表路径）。tool-impact.js 行覆盖→100.00、函数→93.55；
  全仓 98.23/88.05/95.44，1010 测试全绿。无源码变更，无 parser/schema 变更。

## [0.314.0] - 2026-12-01

- **纯测试批次：混合符号检索的分支覆盖加固**：src/hybrid-search.js 行覆盖 100% 但分支仅 51.67%——
  所有防御路径（非法 documents/index 条目、缺 path/name/kind/lang/module、空正文、allowedPaths 过滤、
  空分词、负数/非整数 offset、小数 limit）与名称强度三档（精确 40 > 前缀 20 > 子串 8）及
  导出→行号排序规则从未被测。新增 4 个测试：hybrid-search.js 分支 51.67→80.95%、
  全仓分支 87.91→88.03%、1006 测试全绿。无源码变更，无 parser/schema 变更。

## [0.313.0] - 2026-11-30

- **importlib.abc.Loader 协议族分流为 external**：动态加载惯用法 `spec.loader.exec_module(mod)`
  （AITester 38 站点，剩余最大单名）因 loader 是局部变量无类型证据而滞留 unresolved；
  exec_module/create_module/load_module 补入 PYTHON_BUILTIN_METHODS，仓库实现自定义
  Loader（`def exec_module`）时 knownNames 优先并保留真实边。纯归因层扩展，schema 不变。
- 解析器 v56（schema 仍 v10），需重建索引。
- AITester unresolved 441→403（-38，恰好 exec_module 全量）、skillspector 不变 182、
  歧义不变、站点守恒。

## [0.312.0] - 2026-11-30

- **Python 标准库对象方法族分流为 external**：局部变量 receiver 承载了剩余最大的未解析类——
  `match.start()`/`match.groups()`/`match.span()`（re.Match）、`WE_VB.finditer()`（编译后的
  Pattern 对象）、`r.getMessage()`（logging LogRecord）、`sub.add_parser()`（argparse）、
  `thread.is_alive()`（threading）、`freq.most_common()`（Counter）仓库均无定义却滞留 unresolved；
  以上方法族补入 PYTHON_BUILTIN_METHODS。`start` 收录（两语料仅 Thread.start 与 Match.start
  两种形态）；`end` 与 `group` **刻意不收**——同语料已有 `volume.end("source")`（自定义 Span
  对象）等真实误判形态。纯归因层扩展，knownNames 优先不变。
- 解析器 v55（schema 仍 v10），需重建索引。
- AITester unresolved 504→441（-63）、skillspector 208→182（-26）、歧义不变、站点守恒；
- **被否决的守卫（存档）**：本批原型了"来源内部守卫"——receiver 来源链可证明是仓库内对象
  （`pattern = build_pattern()`）时方法表不外部化。语料量化否决：局部变量名（path/result/data）
  与全局 knownNames 撞名极普遍，守卫把"无法证明外部"错升为"证明内部"，unresolved 不降反升
  （504→766、208→477）。保守口径保持：方法表与来源证明仍是两个独立机制。

## [0.311.0] - 2026-11-30

- **Python 内置异常家族与 `datetime.isoformat` 分流为 external**：`raise ImportError(...)`、
  `raise TimeoutError(...)`、`raise ZeroDivisionError(...)` 等 bare 构造调用（以及整个
  `builtins` 异常家族：`BaseException`/`Exception`/`ModuleNotFoundError`、`Connection*`/
  `Unicode*`/IO/算术/查找子家族、`Warning` 家族等）原先因仓库无定义而滞留 unresolved；
  `PYTHON_STDLIB_TYPES` 补齐家族，`created.isoformat()` 与 `strftime`/`strptime`
  一起进入 `PYTHON_BUILTIN_METHODS`。两者都是归因层扩展，受同一 knownNames 优先保护——
  仓库定义了 `class ImportError` 时仍本地优先并建真实边。
- 解析器 v54（schema 仍 v10），需重建索引。
- AITester unresolved 532→504（异常族 18 + isoformat 10）、skillspector 224→208；
  自索引（纯 JS）不变；三语料站点守恒成立。

## [0.310.0] - 2026-11-30

- **`import * as ns` 的本地名入索引**：JS/TS 命名空间导入（`import * as path from 'node:path'`）
  此前只记 `imported:['*']`，本地名 path 丢失——receiver 形态的 `nodefs.readFileSync()`、
  `path.join()` 既无法证明模块对象、链根也用不上，滞留歧义/未解析甚至**错建到仓库同名
  定义**。imports[] 现在携带可选 namespace（本地名），buildExternalImports 把它计入
  boundModules，receiver 形态按模块对象证据判 external（两大 Python 语料不受影响）。
- 自索引（JS）：歧义 1,296→1,282、**建边 -22**（这 22 条边原本建到仓库同名定义如
  本仓库的 join，对外部模块调用而言是错边，转 external 才是正确口径）、external +38、
  未解析不变；站点守恒成立（17,527 = 3,786 边 + 1,282 歧义 + 285 未解析 + 12,174 外部）。
- 解析器 v53（schema 仍 v10），需重建索引。

## [0.309.0] - 2026-11-30

- **多段 receiver 按链根证据归因**（schema v10，提案 `docs/multi-segment-receiver-proposal.md` 选项 B）：
  调用点提取此前只捕获末级限定符，`path.posix.dirname()`、`mock.patch.object()`、
  `sys.stdout.reconfigure()`、`concurrent.futures.ThreadPoolExecutor()` 的外部证据其实都在链根
  （path/mock/sys/concurrent）。`callSites` 的 `receiver` 保持末段（v9 语义不变），新增可选
  `receiverChain`（`path.posix`、`mock.patch`）；归因层只在末级无证据时降级到链根——
  externalBinding 查链根导入绑定、receiverOriginFor 查链根来源、isExternalCall 查链根的
  模块/框架表——但 **self/this/super 链根绝不判外部**（`self._condition.wait()` 保持真实召回缺口）。
- schema v9→v10（INDEX_COMPATIBLE_VERSIONS 加 10；旧索引照常读取，缺 receiverChain 时按旧行为），
  解析器 v52，全量重提取。
- AITester unresolved 557→532（歧义 6,656→6,523）、skillspector 227→224、自索引 322→285
  （歧义不变）；A/B 隔离（同 parser、仅换提取正则）证明正则本身贡献 +17 站点、-38
  unresolved 转 external、歧义不变——无精度退化；抽样新站点全部为真实链式调用，站点守恒成立。

## [0.308.0] - 2026-11-30

- **对象字面量方法进入符号表**：extractJsLike 此前只收集 class 体内的方法，工具定义模式
  `export function repowikiXxxTool(ctx) { return { … async execute(args) {…} } }` 的核心入口
  execute 完全不进符号（repowiki-cards 查 execute 找不到），定义行签名还产生假调用点。
  现在三种开启形态（`const NAME = {`、`const NAME = (args) => ({`、`return {`）的字面量方法
  （简写 `name(args) {`、箭头 `name: (args) =>`、`name: function (args) {`）按外层
  变量名/函数名归属，方法体被跳过避免嵌套局部对象误归属；纯数据属性不提取。
- 自索引（本仓库 JS）：**callsUnresolved 606→322**——execute 291 个站点从未解析榜单彻底消失：
  11 个定义行假调用点被 definedHere 排除，约 280 个 `tool.execute(...)` 调用从"召回缺口"
  转为更准确的**歧义**口径（callsAmbiguous 1,029→1,296，索引能看到 11 个 execute 定义但词法
  receiver 无法确定哪个）；99 个对象方法获得 parent 归属。AITester/skillspector 不受影响
  （Python 语料）；11 个工具入口成为可查询符号。
- 解析器 v51（schema 仍 v9），需重建索引。

## [0.307.0] - 2026-11-30

- **JS/TS 内置构造与 node: 导入外部分流**：JS/TS 语料的未解析榜曾以内置构造为主——
  `new Set()`、`new Map()`、`new AbortController()`、类型化数组与 Web/Node 全局此前只在
  receiver 表里，bare 构造调用全部留在 unresolved。EXTERNAL_GLOBALS 现补 ES 集合/异步
  原语/类型化数组与缓冲/Web API 构造（URL/Headers/Request/Response/Event/TextEncoder…）
  与 Node Buffer；仓库同名符号仍然优先（仓库自定义 Set 类不受影响）。
- buildExternalImports 此前只处理 Python（注释明言"JS 模块语义风险更高"）；现在也处理
  JS/TS，但**只认 `node:` 协议前缀**（`import { spawnSync } from 'node:child_process'`）——
  Node 内置模块按规范不可能解析到仓库文件，证据零歧义；npm bare specifier
  （node_modules/路径别名）仍保持 unresolved 不越界。
- **已知限制**：JS namespace 导入（`import * as path from 'node:path'`）的本地名未入索引，
  `path.posix.dirname(...)` 这类 receiver 形态暂不覆盖；多级 receiver
  （`mock.patch.object`、`path.posix.dirname`）按词法归因设计只取末级。
- skillspector unresolved 231→227（external 8,019→8,026）；AITester 不变（Python 语料）；
  **自索引（本仓库 JS）700→639**——v0.306–v0.307 合计 1,203→639，564 个内置构造与
  node: 导入调用点被正确分流。
- 解析器 v50（schema 仍 v9）：归因变化，callSites 负载不变，需重建索引。

## [0.306.0] - 2026-11-30

- **pytest MarkGenerator 与 pydantic 模型族从 callsUnresolved 分流**：`pytest.mark.skipif(...)`
  /`pytest.mark.xfail(...)` 与自定义 mark 的 receiver 是 `mark`（pytest 的 MarkGenerator），
  仓库内无绑定证据，此前一直留在 `callsUnresolved`。isExternalCall 现在把框架属性生成器
  的成员调用判 external（仓库内有同名 mark 符号时不判，保持"仓库同名符号优先"——此时
  调用仍是真实召回缺口）。同理 receiver 是仓库内类、方法名属于 pydantic.BaseModel 的
  `X.model_validate(...)`/`model_dump(...)` 判 external（方法继承自外部基类）；receiver
  非仓库符号时保持 unresolved 不掩盖真实缺口。
- AITester unresolved 581→557（external 41,415→41,439）；skillspector 261→231
  （7,989→8,019）；两库 skipif/xfail 从未解析榜单消失，skillspector 剩余 3 个
  model_validate 的 receiver 是 `self._schema`（非符号），按设计保留。
- 解析器 v49（schema 仍 v9）：仅 external/unresolved 归因变化，callSites 负载不变，
  stats.callsExternal/callsUnresolved 变化，需重建索引。

## [0.305.0] - 2026-11-30

- **修复文档漂移（P0）**：三处版本/计数快照腐烂——两份 README 声称 535 用例（实际
  已超 980），目录树行改为指向 `npm test` 不再写死；runbook 声称"可读 v2–v5、写 v6"
  （代码实际兼容 v2–v8、写 v9），改为指向 `compatibility.md` 与
  `INDEX_COMPATIBLE_VERSIONS`；coverage.md 声称 `INDEX_SCHEMA_VERSION=8`（实际 v9），
  改为引用代码常量。
- 两份 README 的"45 语言"更正为 47（Astro v0.276、GDScript v0.277 已并入
  `SYMBOL_LANGUAGES`）；路线图补齐 3 行不对称（EN 的 React parity v0.34.0 与 ZH 的
  主题令牌 v0.21.0、宿主漂移 v0.22.0 互补，这正是 282 vs 284 条目差的来源）；
  ADR-0007 增补 v6–v9 升级纪要并指向 compatibility.md 活表。
- **新增 3 个 docs-consistency 守卫**：README 语言数必须等于
  `SYMBOL_LANGUAGES.size`；`test/` 行禁止写死用例数（必须指向 `npm test`）；
  runbook 禁止写死 schema 版本（必须指向 compatibility.md）。
- 纯文档与守卫批次，无解析器/索引变更，无需重建索引。

## [0.304.0] - 2026-11-30

- **修复命令替换嵌套 heredoc 泄漏假调用点**：`PRE_OUT="$("${PY}" - 参数 <<'PY' … PY\n)"`
  这种形态里 `<<` 出现在奇数引号之后，shellScan 此前不识别引号内的 heredoc 起始，把
  整段正文当跨行字符串——正文中**每对引号都会切换状态**，引号之间的 `print(...)`、
  `subprocess.run(...)` 保持可见，成为假 Shell 调用点，虚增 `callsUnresolved` 且名字命中
  Shell 符号时造假边。shellScan 现在在引号上下文里识别行尾 heredoc 重定向，进入 heredoc
  时挂起并保存引号状态、在定界符行恢复，外层 `"..."` 在 `)"` 正确闭合。非引号路径的
  现有检测（`cat <<EOF | grep x`）不受影响。
- AITester unresolved 600→581（shell 35→16，移除的正是嵌套 heredoc 内的 Python 调用，
  `print` 从未解析榜单消失）；skillspector 无此形态脚本，不受影响；歧义 6,658→6,656。
- 解析器 v48（schema 仍 v9），需重建索引。

## [0.303.0] - 2026-11-30

- **修复尾随 `#` 注释泄漏假调用点**：共用遮蔽器此前只在 `#` 前仅有空白时当注释，
  Python 尾随注释 `result = compute(1)  # 复算时调用 compute(x) 再取一次` 里的示例
  被当源码扫描，同一 `compute` 在同一行被记两次，虚增 `calls` 与 `callsUnresolved`，
  示例名命中真实符号时还会造假边。`maskSources` 现在接受语言参数：Python 的 `#`
  无条件当注释（符合其词法），其余 `#` 语言（PHP/Ruby/GDScript/Elixir/R/Julia/Nim/
  Nix/PowerShell/HCL/Perl/Tcl）要求前置空白或行首（PHP 排除 `#[` 属性），
  JS/TS 保持仅行首以免误伤私有字段 `#x`。
- **修复块注释假嵌套吞掉真实代码**：遮蔽器此前对所有语言按 `/* */` 深度计数，
  但只有 Swift 规定块注释可嵌套；JS/Java/C 系语言注释里举例用的 `/*` 会让遮蔽器
  苦等第二个 `*/`，注释结束后的真实调用全部被当成注释遮掉。非 Swift 语言现在
  第一个 `*/` 即结束注释，Swift 保留嵌套计数。
- **修复三引号内转义引号提前闭合**：`"""文档 \""" 后续"""` 里转义引号会被当成闭合，
  后面的真实代码被吞（或开启一个新的假三引号）。三引号模式现在与普通引号一样跳过
  转义字符。两大基准语料中后两项零命中（无三引号转义、注释内无 `/*`），属正确性护栏。
- `extractClassInheritance` 同步传入 lang：`class Real(Base):  # 旧实现 class
  Legacy(OldBase):` 不再把 `Legacy(OldBase)` 登记成继承。
- AITester unresolved 606→600、歧义 6,655→6,658；skillspector 276→261、557→556、
  调用点 4,607→4,604；AITester/skillspector 分别有 478/178 行 Python 带调用形态的
  尾随注释，这些假调用点不再进入调用图；解析器 v47（schema 仍 v9），需重建索引。

## [0.302.0] - 2026-11-30

- **修复 docstring 示例被当成代码**：共用源码遮蔽器此前只处理单行引号，Python 三引号字符串
  的正文仍按源码扫描。文档里的 `pool.acquire()`、`print(...)` 会变成调用点，虚增
  `callsUnresolved`；还会往 `files[].receiverOrigins` 里塞伪绑定（挤掉真实绑定、连带掐断
  外部证明），把 docstring 里的 `class X(Y):` 登记成继承，示例名与仓库符号同名时更会造出
  **假调用边**。`maskSources` 现在把 `"""…"""` 与 `'''…'''`（单行、跨行）整体遮空，闭合后的
  真实代码照常解析。
- AITester `callsUnresolved` 962→606、歧义 6,686→6,655、模块顶层调用点 882→682；skillspector
  596→276、580→557、391→319、调用边少 26 条且无新增。
- **修复行号整体偏移**：普通字符串里反斜杠转义会把后续换行一起吞掉，行尾 `\`（如
  `PROMPT = """\`）会让遮蔽结果比源码少一行，之后所有调用点行号整体前移——实测 981
  （AITester）/617（skillspector）个调用点落在并不含该名字的行上，卡片深链与引用因此指错位置。
  转义不再吞换行后，"`site.name` 出现在 `site.line`"这一不变量在 88,228 + 13,432 个调用点上零违例。
- 解析器 v46（schema 仍为 v9）：`callSites`/`classInheritance`/`receiverOrigins` 需重建。

## [0.301.0] - 2026-11-30

- **多绑定来源**：同一作用域里同一 receiver 被多次绑定时保留全部生产者（新增可选字段
  `producers`），外部证明要求**每一条**绑定都能独立证明来自索引外；只要有一个分支可能
  是仓库代码就照常归因。右值不可判定（字面量、容器、形参）时整条记录放弃。
- **闭包捕获**：内层函数/嵌套测试辅助函数可复用外层函数的绑定（`barrier =
  threading.Barrier(2)` 后线程闭包里的 `barrier.wait()`），只搬运内层真正用作 receiver
  的名字；内外同名形参或内层自身重绑定即阻断，外层作用域名需在文件内唯一。
- **海象赋值** `(m := re.search(...))` 计为函数作用域绑定；条件表达式（`a if c else b`、
  `or`/`and`）不当作来源证据（运行期可能来自不同生产者）。
- **修复 Python 多行签名截断**：`def f(\n ...\n) -> T:` 此前把符号结束行停在 `)`，
  函数体里的调用被挂到模块层级、来源证据也只能靠全文件唯一复用。现在先按括号配平算出
  定义头（参数、返回注解、多行基类列表）再算缩进块，函数体与来源证据都留在函数内。
- 实测：AITester unresolved 988→962、歧义 6,782→6,686、external 40,778→40,955；
  skillspector 678→596、581→580、7,700→7,784（calls 4,634→4,633），其中 60 个来自
  多绑定/闭包、22 个来自多行签名修复；新判定全部是正则匹配对象或 Barrier/Event 闭包，
  无撤边。另有 6 个点回到 unresolved（`proc.kill`/`wait` ×4、`entries.move_to_end`、
  `logger.addFilter`）：此前靠被截断的函数范围把模块级绑定暴露给无关函数，平白发了
  external 通行证，属于精度修正。本仓库（JS/TS）计数不变。schema 8→9，解析器 44→45。

## [0.300.0] - 2026-11-30

- **receiver 来源绑定**（`files[].receiverOrigins`）：索引记录调用 receiver 的
  绑定方式——赋值（`TOKEN = re.compile(...)`）、循环变量（`for match in
  pattern.finditer(...)`）、上下文管理器（`with open(...) as f`）与
  `self.x`/`this.x` 属性。记录按作用域匹配；类体与模块绑定仅在该名字全文件
  只绑定一次时供内层复用，同名形参一律放弃。
- **据此判定外部**：`TOKEN.findall(...)`、`loader.exec_module(...)` 这类调用在
  来源可证明为索引外生产者时计入 external，也不再被仓库同名自由函数错误认领。
  动态生产者（`require/importlib/functools/copy/pickle`）不判外部；仓库同名
  符号始终优先；来源链可沿本地绑定回溯一层（`pattern = re.compile(...)` →
  `pattern.finditer(...)`，深度 ≤ 3）。
- **`import x` / `import x as y`** 绑定的模块对象参与外部证明（`from x import y`
  不绑定模块名），Python 别名现在写入导入记录。
- 标准库方法补全（`rsplit`、`isupper`、`expanduser`、`strftime`、`setLevel`、
  `cache_clear` 等）；解析器 43→44（一次性重建，schema 仍为 v8）。
- 实测：AITester unresolved 1,464→988、ambiguous 8,628→6,782、external
  37,601→40,778；skillspector 980→678、632→581、7,308→7,700。精度方面
  skillspector 移除 23 条指向同名仓库函数的错误边、无新增；AITester 移除
  232 条（2 万边上限随后纳入后续调用点）。

## [0.299.0] - 2026-11-30

- **未解析调用诊断**（`npm run diagnose:calls -- <目录 ...>`，dev-only）：
  `buildCallEdges` 新增可选诊断收集器，逐条记录 unresolved 调用点的
  `{path, line, name, receiver, lang}`；脚本按名称/接收者/语言/文件聚合，
  让下一处系统性缺口由数据决定。索引路径不传收集器，运行时零开销，明细也
  不进索引。
- **Python 内置方法覆盖扩展**：dict 视图与集合操作（`items/keys/values/get/
  update/add/discard` 等）、完整 unittest/mock 断言族（`assertIsNone`、
  `assertRaisesRegex`、`assert_called_once_with` 等）与 logging 级别方法
  （`debug/info/warning/error/critical/exception`）归入 external，**且仅在
  仓库没有同名符号时生效**——本地定义仍然优先。
- **已知模块 receiver 扩展**：`importlib`、`click`、`typer`、`yaml`、
  `httpx`、`tomllib`、`mock` 加入模块对象清单，`click.option(...)`、
  `importlib.import_module(...)`、`yaml.safe_load(...)` 不再算召回缺口。
- 解析器版本 42→43（一次性重建；schema 与调用图语义不变）。两个 Python 语料
  上 calls/ambiguous 不变，unresolved 1:1 转入 external（诚实桶）：
  AITester 2,658→1,464 / external 36,407→37,601；skillspector 1,500→980 /
  6,788→7,308。AITester 剩余头部是 `_TOKEN_RE.findall(...)` 这类正则变量与
  `loader.exec_module(...)` 这类第三方对象——即"赋值来源推断"，本轮有意不做，
  留作下一处结构性缺口。

## [0.298.0] - 2026-11-30

- **调用爆炸半径**：符号作用域（含调用图）新增 `callBlast {callers, sites,
  samples, truncated}`——有多少个**不同的调用方函数**在调用变更符号，与"多少
  个调用点"分开计数；模块顶层调用点计入 `sites` 不算 `callers`，同一函数调用
  两次只算一次。样本最多 5 条 `path#symbol`，命中单符号调用方上限时
  `truncated` 置真而不是少报。文本行形如 `call blast radius: N caller
  function(s) across M call site(s) — e.g. a#f, b#g`，达到阈值标注
  `(shared contract)`。
- **测试收敛**：`confinement {state, testFiles, total}` 按路径启发式判定影响
  落点，**只统计受影响的依赖方**（不含变更文件本身，因为"这次改动只波及测试"
  才是要看见的结论）：`none` 无依赖方、`tests` 全是测试、`production` 无测试、
  `mixed` 混合；文本追加 `impact confined to test file(s): N of M`。
- **风险计分**：爆炸半径成为计分因子——`callBlast ≥ 5` 时每个调用方函数 +1
  （上限 20），因子文案 `N caller function(s) depend on changed symbol(s) (+P)`；
  影响面全在测试里时 -10（`impact confined to test file(s) (-10)`），总分仍
  0–100 钳制，空影响面不减分。本仓库实测：`readIndex` 9 个调用方/17 个调用点，
  而 `assessRisk` 只有 1 个调用方/6 个调用点——正是"调用方 ≠ 调用点"的样本。

## [0.297.0] - 2026-11-30

- **导入来源证明**：非相对导入只有在**索引自己能证明**时才判为"索引之外"——
该导入没有产生依赖边（解析器找不到任何被索引文件），且 specifier 顶层
模块名不是仓库里的包（含 `src/` 布局下的第二层）。这类导入绑定的名字
（`from unittest.mock import patch` 的 `patch`、`import re` 的模块对象）计为
外部调用，并且**不再参与归因**：外部导入的 `patch()` 不会被仓库别处的同名
函数认领。相对导入与解析进仓库的导入一律不这样判定；白名单作为没有显式
导入证据时的兜底保留。
- **Python 带点/多基类继承**：`class TestX(unittest.TestCase)` 现在记录为
`{name:'TestX', base:'TestCase', module:'unittest'}`；多基类逐个记录，泛型
基类 `Base[int]` 归一到 `Base`，跳过 `metaclass=`/`*args`/`**kwargs`。带点
基类有意不进入本地继承收窄——无法用模块前缀在本地验证同名类。
- **有意不做**：不做"继承外部基类 ⇒ 所有未知 `self` 方法都是外部"的整类
推断——实例属性持有可调用对象（`self.callback(...)`）会被误判，代价大于收益。
- **实测**：skillspector 无截断、干净 1:1——`callsUnresolved` 1,785 → 1,500、
`callsExternal` 6,503 → 6,788，`calls`（4,673）与 `callsAmbiguous`（632）完全
不变，证明来源证明只改分类、不建边、不丢归因。AITester 受 20,000 边上限：
unresolved 3,051 → 2,658、ambiguous 8,662 → 8,628（消掉 34 条被同名本地
定义认领的假歧义）、external +523（多出的条目来自截断点后移，
`callsTruncated` 仍为 true）。本仓库无 Python 文件，用 HEAD 检测器同口径
复核计数完全一致（1,060 / 10,428 / 3,823 / 858）。
- **测试**：942 例通过（LANG=en 与 zh）；新增 9 例来源证明（仓库包守卫、
相对导入不判外部、只处理 Python、外部基类链、裸调用与模块 receiver、
仓库内导入不受影响、带点基类不收窄）与 1 例带点/多基类提取；解析器 v42。

## [0.296.0] - 2026-11-30

- **调用结构进入确定性架构页**：Repo Wiki 架构总览在「关键入口」之后新增
  「调用结构」节，用索引既有 `calls` 数组按需计算——不重索引、不动 schema
  与解析器。首行是汇总（≥2 个调用方的中枢、互相调用环、递归函数、模块顶层
  调用点；中枢列表被截断时显示 `N+`，计数仍精确），随后中枢写成
  `symbol in path#Lx-Ly — N 个调用方函数, M 处调用点`，环写成
  `N 个函数: a → b → a`。引用行号取自索引符号并钳制到文件行数，`verify:wiki`
  对新增引用照常校验；最短回路超过 8 步时省略路径、只列成员，不拼读不完的
  链路。
- **旧索引不假装**：没有 `calls` 数组的索引整节不出现，与 `repowiki-status`
  的 `available:false` 语义一致，而不是输出"0 个环"。
- **有意不做**：调用结构不写入架构基线快照。环与中枢是结构事实、不是退化
  判定，进快照会让存量仓库一夜之间多出一批 regression；基线继续只管分层
  违规、导入环、重复块、复杂度、坏导入。
- **实测（本仓库页面）**：`set`（`src/indexer.js` 里的 Map/Set 包装）以 73 个
  调用方位居第一、138 处调用点，其后是 `resolve`（50）、`find`（16，141 处）、
  `push`（15）、`makeFakeFs`（15）；0 个调用环、14 个递归函数、2,321 个模块
  顶层调用点。`makeFakeFs` 上榜正是要点——测试夹具也是共享热点，改
  `test/fake-fs.mjs` 会牵动大量测试，此前只有调用图知道。
- **测试**：932 例通过（LANG=en 与 zh）；新增 4 例架构页用例（中英文案、符号
  行号引用与去重、无 `calls` 整节省略、超大环省略回路）；Wiki 资产用生成侧
  同一套函数刷新，`verify:wiki` 45 条引用 0 drift。

## [0.295.0] - 2026-11-30

- **调用图洞察**：新增 `src/call-insights.js`，把符号级调用图变成结构结论——
  调用中枢（被多少函数共享）、互相调用环、自递归函数——不改索引结构、不重算
  调用图、不动解析器版本（v41 不变），按需计算。强连通分量用迭代式 Tarjan
  （显式栈，不受递归深度限制）；大小 ≥2 的分量报告为调用环，每个环给一条
  确定性代表回路（从字典序最小成员 BFS，深度上限 8；最短回路本身超限时省略
  路径、只报成员，不拼读不完的链路），不枚举全部回路。自调用
  单独计为"递归"，不把单函数自调用说成"环"。中枢要求 ≥2 个 distinct 调用方
  （单一调用方只是普通调用），同分按符号键稳定排序。成员/分组展示有上限并标注
  truncated，计数保持精确；模块顶层调用点（`fromSymbol` 为空）只计入
  `moduleCallSites`，不作为环成员。
- **`repowiki-status` 披露洞察**：新增 `index.callInsights`（早于 `calls` 的旧索引
  返回 `available:false`，不伪装成"没有环"），文本新增
  `Call insights: N hub(s) — e.g. shared ← N caller(s); N call cycle(s) — e.g.
  ping → pong → ping; N recursive` 行。
- **`repowiki-impact` 披露调用环**：变更符号落在函数级环内时，报告最多 3 组环
  （成员 + 代表回路），并加风险因子 `N function-level call cycle(s) contain
  changed symbol(s)`（每组 +10，上限 20）——一次改动会沿环传导。
- **修复别名导入覆盖原名**：提取层记录 `imported:['shared'] + aliases:[{from:
  'shared',to:'bar'}]`（JS 与 Python 同形），`shared` 在导入文件里并不在作用域；
  旧实现却同时绑定 `shared` 与 `bar`，既可能把"根本没导入"的调用归因过去，也会
  在同一文件另有别名导入时为同一个本地名造出第二条目标路径，把可唯一归因的调用
  判成歧义。现在只绑定别名，同一语句里未改名的导入照常绑定原名。
- **实测**：洞察成本（7 次最小值）AITester 20,000 边 20.2ms、skillspector
  4,673 边 3.1ms。AITester 8 个调用环（最大 12 成员）、83 个递归函数、3,147
  个模块顶层调用点，最大中枢 `group`（141 个调用方）；skillspector 4 个环
  （最大 5 成员）、18 个递归、最大中枢 `run_static_patterns`（93 个调用方）；
  本仓库 0 环、13 个递归。别名修复不改变真实仓库计数（skillspector `calls`
  4,673、`ambiguous` 632），缺陷是潜伏性的，修在源头而非下游打补丁。
- **测试**：928 例通过（LANG=en 与 zh）；新增 12 例洞察、2 例 status 披露、
  1 例 impact 环披露、3 例别名绑定（含"凭空歧义"回归）；2 例既有断言按修正后
  语义更新。

## [0.294.0] - 2026-11-30

- **构造调用归因**：没有任何函数/方法候选的裸 `Foo()`（含 JS `new Foo()`，
  提取层记录的被调名同样是 `Foo`）在仓库存在同名 class 时归因到类符号本身
  （`toSymbol` 为类名，语义是实例化该类）：类定义唯一、或经本地优先与导入
  绑定（具名导入、`Foo as Bar` 别名、唯一来源 barrel）收窄到唯一才建边；
  无法收窄的多类候选计入 `callsAmbiguous`，不猜测。限定调用 `obj.Foo()`
  与既有函数/方法归因不变。类变更时符号级影响面把实例化点作为直接证据。
  解析器 v41 重算派生调用边。
- **类卡片展开构造边**：`collectCallGraph` 在函数/方法之外也展开类符号，
  类条目的 `calledBy` 即实例化点。
- **实测效果**：skillspector（无截断）`callsUnresolved` 2,779 → 1,785、
  `calls` 3,679 → 4,673，994 条构造点 1:1 转为调用边；AITester 全量诊断
  （不受 20,000 边上限约束）unresolved 6,097 → 4,029（2,060 条构造边、
  8 条转歧义），报告口径 4,783 → 3,051 含截断点前移效应。
- **测试**：911 例通过（LANG=en 与 zh）；新增 8 例覆盖唯一类归因、导入/
  别名/barrel 收窄、无证据歧义、函数优先、限定调用排除、类展开与
  Python/JS 端到端索引；2 例既有断言按新语义更新。

## [0.293.0] - 2026-11-29

- **Shell heredoc 调用点修复**：调用点提取复用 Shell 扫描器的 heredoc/引号/
  注释屏蔽，`<<'EOF'` 内嵌的 Python/JSON 不再产生虚假 Shell 调用点；heredoc
  外的真实 Shell 调用不变，非 Shell 语言不受影响。解析器 v40 重提取缓存。
- **实测效果**：AITester `callsUnresolved` 7,050 → 4,783（约 2,300 条
  shell 内嵌"调用"本就不是 Shell 调用）；skillspector 不变。基准报告已用
  新里程碑重新生成。
- **测试**：903 例通过（LANG=en）；新增 1 例覆盖 heredoc 屏蔽与非 Shell 回归。

## [0.292.0] - 2026-11-29

- **可复现的调用图基准报告**：`npm run bench:report -- <目录 ...>` 复用现有
  合成与真实仓库基准，生成 `docs/benchmarks-callgraph.md`，含 v0.285–v0.291
  里程碑趋势与当前复测表格。不含时间戳；耗时明确标注为机器相关。仅 dev
  脚本与文档，不改运行时/schema/解析器版本。
- **报告测试**：新增 2 例覆盖输出块提取与报告结构。

## [0.291.0] - 2026-11-29

- **修复外部调用守卫覆盖不全**：本地声明的 `class Path`（或 interface/type/
  enum）不再让 `Path()` 被误标为外部 API；守卫现在检查所有已索引符号名，
  而不只是函数与方法。
- **Python 标准库类型分流**：`Path`/`RuntimeError`/`Counter`/`SystemExit`/
  `ValueError`/`SimpleNamespace` 等仅在守卫通过后才归入 `callsExternal`；
  解析器 v39 重算派生统计。`callsUnresolved` AITester 8,460 → 7,050、
  skillspector 3,034 → 2,779。
- **测试**：900 例通过（LANG=en）；新增 3 例覆盖标准库类型、本地类守卫与
  JS 非回归；合成基准混合内置函数/接收者/方法/类型，200/200 归入 external。

## [0.290.0] - 2026-11-29

- **Python 内置方法分流**：`callsExternal` 现在也识别 Python 容器/字符串/
  pathlib 方法与常见框架 API（`append`/`strip`/`write_text`/`add_argument`/
  `parametrize`/`MagicMock` 等）。"无同名定义"守卫不变——仓库若定义了
  `append` 仍按本地归因；其他语言不受影响。`isExternalCall` 导出供分析与
  基准复用；解析器 v38 重算派生调用统计。
- **实测收益**：`callsUnresolved` AITester 18,071 → 8,460、
  skillspector 4,824 → 3,034；`callsExternal` 分别 26,320 → 35,931 与
  4,458 → 6,248。本仓库为 JavaScript，统计基本不变。
- **测试**：897 例通过（LANG=en）；新增 3 例覆盖方法分流、本地定义守卫与
  JS 非回归；合成基准混合内置函数/模块 receiver/方法，200/200 归入 external。

## [0.289.0] - 2026-11-29

- **状态与面板披露调用覆盖**：`repowiki-status` 新增 `index.callGraph`
  （`available`/`calls`/`external`/`ambiguous`/`unresolved`/`truncated`）与
  `Call graph:` 文本行；Repo Wiki 概览展示同一组有界计数，提示外部调用是
  正确的不建边、歧义不猜测、未解析是真实缺口。旧索引缺统计时明确标注
  不可用，不伪装成覆盖完整。索引 schema 与解析器版本均未变。
- **测试**：894 例通过（LANG=en）；新增断言覆盖 JSON 契约、文本渲染与
  面板"有统计/不可用"两种状态。

## [0.288.0] - 2026-11-29

- **Barrel 感知的导入绑定**：具名导入指向再导出 barrel 时，`buildImportBindings`
  复用既有 `resolveReexportOrigins` 链，在来源唯一时把绑定延伸到真实定义文件与
  原始符号名（含本地别名）；多来源或解析失败仍保留边目标，绝不把歧义猜掉。
  解析器 v37 重算派生调用边。
- **实测效果诚实偏小**：AITester `callsAmbiguous` 10,003 → 9,996、
  `callsUnresolved` 18,073 → 18,071；skillspector 不变。受控 barrel 场景
  200/200 归因，无导入证据时 0/200。本轮修改了本仓库自身源码，自索引计数
  随之变化，因此不用它做前后对比。
- **测试**：893 例通过（LANG=en）；新增 3 例覆盖 barrel 唯一来源、别名经
  barrel 归因与多来源歧义拒绝。

## [0.287.0] - 2026-11-29

- **按语言的 Python 外部调用分流**：`callsExternal` 现在识别 Python 内置函数
  （`len`/`isinstance`/`print`/`str` 等）与标准库、pytest fixture receiver
  （`json`/`ast`/`monkeypatch`/`capsys` 等）。沿用"仓库无同名定义"守卫：
  本地定义不会被误标，也绝不新建调用边。`extractCallSites` 另排除 Python
  关键字伪调用（`in`/`is`/`not`/`assert` 等），不影响 JS 同名合法函数；
  解析器 v36 重新提取并分类缓存调用点。
- **实测收益**：真实仓库 `callsUnresolved` AITester 40,550 → 18,073、
  skillspector 8,279 → 4,824；`callsExternal` 分别 5,191 → 26,321 与
  1,143 → 4,458。本仓库为 JavaScript，除全量重提取带来的 4 个站点漂移外
  语义不变。
- **测试**：890 例通过（LANG=en）；新增 5 例覆盖关键字过滤、内置/模块外部
  分流、本地定义守卫与 JS 非回归；合成基准断言 200/200 Python 调用归入
  external、unresolved 为 0。

## [0.286.0] - 2026-11-29

- **导入绑定感知的调用归因**：调用图现在消费 `index.edges` 的显式具名导入与
  本地别名（`import { foo as bar }`、`use Foo as Bar`、`from x import y as z`
  等）。裸调用可经别名找到原符号名并按导入目标文件收窄；带限定符或 receiver
  类型的调用，仅在类确实声明于导入目标文件时按该类收窄。再导出别名、通配
  导入与 `this`/`super`/`self` 链不参与——只收窄已有候选，绝不扩大召回；
  解析器 v35 从缓存调用点重算派生调用边。
- **真实仓库归因对照**：`node scripts/bench-real.mjs <dirs>` 分别报告有/无导入
  绑定时的 calls/歧义/未解析，并与继承收益分开计量，避免重复计入。
- **测试**：885 例通过（LANG=en）；新增 5 例覆盖绑定提取、别名与 receiver
  类型归因、本文件定义优先、再导出别名排除。真实仓库 `callsAmbiguous`
  AITester 10,140 → 9,980、skillspector 668 → 632、本仓库 867 → 795；
  AITester `callsUnresolved` 40,964 → 40,550。合成基准断言 200/200 别名调用
  在携带导入证据时归因、无证据时 0/200。

## [0.285.0] - 2026-11-28

- **C#/Kotlin/Swift 的 `:` 继承语法**：按语言保守提取——C# 取第一个基础项
  并排除 `I`+大写的接口约定，Kotlin 只认带构造括号的基类（接口无括号），
  Swift 仅对 `class`/`actor` 取第一项并跳过常见协议后缀；继承图只接受有本地
  `class` 定义的基类，外部接口不会成为祖先；Python/Ruby 的 `self` 与 `this`
  一同沿链归因；解析器 v34。
- **真实多语言仓库基准**：`node scripts/bench-real.mjs <dirs>` 对真实目录建
  索引（非合成代码），报告语言分布与调用覆盖率，并对照清空继承声明前后的
  calls/unresolved。
- **测试**：880 例通过（LANG=en）；新增 3 例覆盖三语言提取与接口/协议排除、
  本地 class 约束与 `self` 沿链。真实仓库：AITester 998 文件 / 21734 符号，
  继承使 `callsUnresolved` 从 40966 降到 40964（该项目 Python 类很少需要跨类
  方法解析）——如实报告，不夸大。

## [0.284.0] - 2026-11-28

- **轻量继承链解析**：索引从高置信 `extends` / Python 基类声明记录
  `files[].classInheritance`（排除注释与字符串）；`this.method()` 与
  `super.method()` 在本类无匹配时沿类链归因——最近类优先，`super` 从父类
  开始，继承图歧义一律不猜；解析器 v33 重新提取缓存调用点。
- **收益量化**：`npm run bench -- 1000` 新增受控继承场景：200 个子类调用
  父类方法且存在两个同名候选时，启用继承链得到 **200 条归因调用**，
  关闭时 **200 条歧义**。
- **测试**：877 例通过（LANG=en）；新增 4 例覆盖继承提取、`this` 沿链、
  `super` 父类优先与歧义拒绝。

## [0.283.0] - 2026-11-28

- **零依赖混合检索**：`repowiki-cards hybrid=true` 用 BM25 对符号名/种类/
  宿主类、文件路径/模块及该文件的卡片/Wiki/记忆正文（复用 `src/search.js`
  的中文 bigram 切分）打分，并与既有"精确 > 前缀 > 子串"强度融合；只对
  `searchIndex` 已命中的候选重排，自然语言正文不会凭空扩大召回。分页、总数
  与截断语义不变，渲染层披露 `hybrid BM25` 排序。
- **真实仓库检索基准**：`npm run bench:search` 用本仓库真实索引（138 文件 /
  1089 符号）与 15 份知识文档跑 7 个查询，断言召回一致并报告延迟与排序变化
  （如 `wiki` 查询首位从 `client.js` 变为更相关的 `src/wiki-graph.js`）。
- **测试**：873 例通过（LANG=en）；新增 6 例覆盖文档构建、召回边界、BM25 重排、
  分页/降级与工具 `hybrid` 开关。

## [0.282.0] - 2026-11-28

- **诚实的调用覆盖率分流**：`callsExternal` 把已知外部 API 调用
  （`Math.max`、`path.join`、`arr.map`、全局构造器等）从 `callsUnresolved`
  中分流，使后者只代表真正的召回缺口，而非"所有仓库未定义的外部方法"。
  外部判定仅在仓库**没有**该名字的定义时生效，本地定义的 `get`/`has`/
  `push` 不会被误标。schema v8。
- **带调用图的规模压测**：`npm run bench -- 3000` 现在同时报告
  calls/external/unresolved/ambiguous 与冷启动、增量耗时，并断言增量调用图
  与首次构建一致。
- **测试**：867 例通过（LANG=en）；新增 2 例覆盖外部/未解析分流与"本地定义
  优先"守卫。压测：3000 文件 / 18000 符号 / 6000 calls / 0 unresolved，
  冷 ~114ms、增量 ~55ms、RSS ~109MiB（两次可复现）。

## [0.281.0] - 2026-11-28

- **面板调用图视图**：文件详情新增"调用本文件 / 本文件调用"（函数级）区段，
  数据来自独立 `calls` 数组；每条显示调用方函数与目标符号，文件 chip 可点击
  深链到对应文件详情；import 级区段保持不变并分区展示。
- **receiver 类型推断**：调用点从 `x = new Foo()` 赋值与 `x: Foo` 类型标注
  推断变量类名，使 `svc.method()` 这类限定符能按推断 parent 收窄跨文件同名
  方法候选，在不猜测工厂返回值的前提下提升召回；解析器 v32 重新提取缓存。
- **测试**：865 例通过（LANG=en）；新增 4 例覆盖类型推断、按类型收窄与面板
  区段渲染及真实 click 深链（stub 与真实 DOM）。

## [0.280.0] - 2026-11-28

- **调用图进入影响面**：`repowiki-impact` 符号级把"直接调用变更符号的函数"
  也计为直接影响（与具名导入方并列）；`callImpact` 与 `symbolReferences`
  分开报告，风险分新增 `resolved call site(s)` 因子，`includeCallGraph=false`
  可退回仅 import 证据。调用数组仍与 `edges` 隔离，文件级语义不变。
- **parent 收窄归因**：调用点记录 `receiver` 与所在函数的类 `parent`；同名
  方法有多个候选时，`this.method()` / `super.method()` 与 `ClassName.method()`
  先按类收窄再做唯一性判定，收窄无果保持歧义（不猜）。解析器 v31 重新提取
  缓存调用点。
- **修复架构页引用越界**：复杂度热点此前直接使用符号 `endLine`，超过索引
  记录的文件行数时会生成越界 `#Lx-Ly` 引用并让 `verify:wiki` 失败。确定性
  架构页现在把结束行钳制到文件实际行数（行数未知时维持未检查语义）；重新
  生成资产后门禁通过，40 条引用全部 tracked。
- **测试**：861 例通过（LANG=en）；新增 7 例覆盖限定符/parent 收窄、调用驱动
  的直接影响、风险因子、工具开关与引用越界钳制。

## [0.279.0] - 2026-11-28

- **函数级调用图**：`repowiki-index` 现在按文件登记词法调用点
  （`files[].callSites`），并按保守的"唯一本地定义"规则解析为**独立的
  `calls` 数组**（schema v7）——只有当被调名在仓库内恰好命中一个函数/
  方法时才建边（本地定义优先，歧义或未知目标一律不猜）。注释、字符串与
  定义行签名被遮蔽；输出有界（每文件 500 站点、全库 20,000 边）。
- `calls` 与文件级 `edges` **完全隔离**：PageRank、环检测、影响面、层检查、
  未使用导出审计、未解析 import 审计与 Wiki 图指纹的语义均不变；
  `stats.calls` / `callsAmbiguous` / `callsUnresolved` / `callsTruncated`
  诚实披露归因覆盖与截断。
- `repowiki-cards callGraph=true` 为命中的函数/方法返回 `callers`/`callees`，
  与 import 级 `references=true` 互补。旧索引（v2–v6）仍可读并在内存中补
  空调用图；解析器 v30 重新提取缓存调用点。
- **测试**：854 例通过（LANG=en）；新增 `test/callgraph.test.js` 覆盖提取、
  唯一定义归因、查询、有界、增量复用与 edges 隔离不变量。覆盖率行 98.1% /
  分支 87.86% / 函数 95.44%。

## [0.278.0] - 2026-11-28

- **GDScript `extends Base` 全局类名**：标识符形态的 `extends`（含
  `class_name Hero extends Character` 同行写法）通过 `class_name` → 文件
  映射解析，记为 `extends-class` 边并携带基类名符号证据；内置基类
  （如 `Node2D`）与未知类名不建边。
- `class_name` 符号标记 `globalName`，映射在缓存复用后仍有效；解析器
  v29 重新解析缓存符号。
- **测试**：841 例通过（LANG=en）；新增全局类名继承的符号/导入/索引断言。

## [0.277.0] - 2026-11-28

- **GDScript 支持**（第 45 种符号语言）：`.gd` 脚本登记 `class_name`/
  内部 `class`、`func`（类内为方法）、`signal`、`var`（含 `@export`/
  `@onready` 注解）、`const` 与 `enum`，范围由缩进推导；`_` 前缀非导出，
  函数体内局部变量不登记。
- `preload("res://…")`、`load("res://…")` 与 `extends "res://…"` 解析到
  项目根相对的 `.gd` 文件（裸相对路径按声明文件目录）；`user://` 与绝对
  路径不建边。
- `project.godot` 提供项目名与 Godot 技术（引擎版本取 `config/features`）。
- **测试**：841 例通过（LANG=en）；新增 GDScript 符号/导入/索引断言。

## [0.276.0] - 2026-11-28

- **Astro 支持**（第 44 种符号语言）：`.astro` 组件按脚本区索引——顶部
  `--- … ---` frontmatter 与 `<script>` 块，行号与源文件对齐；frontmatter
  中的 `interface`/`type`/`class`/`function`/导出 `const` 登记为符号，
  相对导入解析到本地文件/`.astro` 组件；模板、注释与样式不产生符号或
  依赖边（未闭合 frontmatter 保守延伸到文件尾）。
- `package.json` 的 `astro` 依赖映射为 Astro 技术，面板显示 `Astro`
  语言标签。
- **测试**：838 例通过（LANG=en）；新增 Astro frontmatter/script 的符号、
  导入与索引断言。

## [0.275.0] - 2026-11-28

- **Swift `@_exported import`**：聚合模块转发另一模块 API 时记为 `reexport`
  边（含 `@_exported import struct DemoKit.Model` 子模块形态），文件级
  影响面与依赖方沿聚合模块链传递，不再停在聚合层。
- **Rust `include!("path")`**：字面量文本包含建本地文件边（kind
  `require`，相对包含文件解析，越出项目根拒绝）；`concat!`/`env!` 动态
  路径不建边。
- **Lua 跨行长括号 require**：`require([[
 pkg.mod ]])` 跨行识别；
  `--[=*[ … ]=*]` 任意等号数的块注释正确屏蔽。
- 解析器 v28 重新解析缓存导入。
- **测试**：835 例通过（LANG=en）；新增 Swift/Rust/Lua 的提取与索引边
  断言。

## [0.274.0] - 2026-11-28

- **Rust `#[path = "…"] mod foo;`**：显式模块文件路径（与 `mod` 同行或
  写在上一行属性中，可与 `#[cfg]` 等属性混排）现在按声明文件目录解析，
  记为独立 `mod-path` 边，不再猜测 `foo.rs`/`foo/mod.rs`；越出项目根的
  路径不建边；待定 `#[path]` 遇到其他代码行即过期。
- **Lua 长括号 require**：`require([[pkg.mod]])` 与
  `require([=[pkg.mod]=])`（含无括号形式）现在与引号形式同样解析，
  内容去首尾空白，空路径跳过。
- 解析器 v27 重新解析缓存导入。
- **测试**：833 例通过（LANG=en）；新增 Rust 属性路径的提取/索引断言与
  Lua 长括号用例。

## [0.273.0] - 2026-11-28

- **Dart 通配导入可见性**：裸 `import 'lib.dart';` 此前会把库内全部符号
  （含 `_` 私有声明与类体成员）当作潜在引用，但 Dart 导入只带入库的公开
  顶层声明。引用、词法使用点导入方与符号影响面现在按目标可导入名展开；
  `hide` 边先按同一集合取可见名再剔除隐藏名。Rust/Go 在 v0.272.0 的行为
  不变。
- **测试**：832 例通过（LANG=en）；新增 Dart 通配的引用/使用点/影响面
  断言，并更新 `hide` 预期。

## [0.272.0] - 2026-11-28

- **Rust/Go 通配导入可见性**：`use a::*`（含 `pub use a::*`）与 Go 点导入
  `import . "pkg"` 此前会把目标文件的全部符号（含私有项与 impl/接收者
  方法）当作潜在引用，但这些符号并不可导入。引用、词法使用点导入方与
  符号影响面现在按目标导出名展开：方法与非导出符号不再获得潜在引用。
- 目标是再导出 barrel 时保留 `*`，下游再导出符号仍能归因（Rust 星号
  再导出链不中断）；无符号表的旧索引保持 `*` 保守行为。
- **测试**：829 例通过（LANG=en）；新增 Rust/Go 通配可见性的引用、
  使用点导入方、符号影响面断言与 Rust 星号再导出链回归用例。

## [0.271.0] - 2026-11-28

- **Dart 同库使用点扫描**：主库文件与 `part` 文件属于同一库，可以直接
  使用彼此的声明而不产生 import 边。使用点证据现在会扫描这些同库文件：
  查询声明在生成 `*.g.dart` 里的符号时，能找到主库文件中的调用（反向亦
  然）；同库文件不会出现在 importer 列表中（`part` 不是 import）。
- 同库扫描单独限额（`MAX_LIBRARY_FILES = 10`，按路径排序），不占用
  20 个导入方名额；超出上限的符号标记 `truncated`。`repowiki-cards`、
  `repowiki-context`、`repowiki-impact` 行为一致。
- **测试**：825 例通过（LANG=en）；新增分组/导入方纯净性单测与 Dart part
  库的 cards 使用点端到端用例。

## [0.270.0] - 2026-11-28

- **Dart `part` 库合并**：`part 'x.dart';` 记为独立 `part` 边，主库文件
  作为星号再导出 barrel：具名/通配导入主库时，引用、词法使用点与符号
  影响面都会解析到声明在 part 文件里的符号（如生成的 `*.g.dart`），
  不再只归到主库文件；`part of` 不建反向边，文件图保持无环。
- 解析器 v26 重新解析缓存导入。
- **测试**：822 例通过（LANG=en）；新增 part 声明符号的提取、索引级引用
  与使用点断言。

## [0.269.0] - 2026-11-28

- **C# `using static`**：`using static System.Math;` 与 `global using
  static …` 现在按 `*` 潜在引用记账（不再把类名当成员），与 Java/Groovy
  静态通配一致；依赖边仍指向类文件，引用/影响面覆盖全部静态成员。
- **C# `global::` 限定符**：`using global::A.B;` 与
  `using Json = global::A.B.Json;` 此前整条指令丢失；现在解析前剥离
  限定符，依赖边与别名都保留。
- **Kotlin 类型通配**：`import a.b.C.*` 用符号表判定前缀——命中声明
  同名 class/object/interface/type 的文件时边指向该类型文件并记 `*`
  成员潜在引用；包通配仍解析到代表文件且不臆造符号。
- 解析器 v25 重新解析缓存导入。
- **测试**：820 例通过（LANG=en）；新增静态 `using`/`global::` 提取断言
  与 Kotlin 类型/包通配的索引级断言。

## [0.268.0] - 2026-11-28

- **Groovy 导入语义修复**：`import static a.b.C.*` 与 `import a.b.*`
  此前会被 `*` 截断成错误的包名/类名；现在静态通配按 `*` 潜在引用，
  普通包通配保持包级边不臆造类型，`import a.b.C as D` 记录原名与本地
  绑定。解析器 v24 重新解析缓存导入。
- **测试**：817 例通过（LANG=en）；更新静态/普通通配与 `as` 别名的
  提取断言。

## [0.267.0] - 2026-11-28

- **PHP 分组 function/const 导入修复**：`use App\{function format, const
  VERSION, Clock as Time};` 此前会把 `function`/`const` 当成名字的一部分
  而跳过；现在先剥离修饰词再登记，函数与常量获得符号证据，组内 `as`
  别名同样生效。解析器 v23 重新解析缓存导入。
- **测试**：817 例通过（LANG=en）；新增分组 function/const 提取与别名断言。

## [0.266.0] - 2026-11-28

- **Java 静态导入**：`import static a.b.C.member;` 此前指向完整成员路径
  （通常解析不到）并记类名；现在依赖边指向类文件、符号记成员名，引用与
  影响面精确到成员；`import static a.b.C.*;` 按 `*` 潜在引用处理，普通
  通配导入保持文件级。解析器 v22 重新解析缓存导入。
- **测试**：817 例通过（LANG=en）；更新静态成员/通配导入的提取与真实
  索引断言。

## [0.265.0] - 2026-11-28

- **Rust `use a::b::{self}` 修复**：use 分组内的 `self` 此前产生
  `a::b::self` 伪路径且没有导入名，模块导入无法解析；现在解析为
  `a::b` 并以模块名作为导入符号，`{self as local}` 记录本地别名。
- 解析器 v21 重新解析缓存导入。
- **测试**：817 例通过（LANG=en）；新增 `{self}`/`{self as local}` 的
  路径、导入名与别名断言。

## [0.264.0] - 2026-11-28

- **`export * as ns` 再导出修复**：`export * as ns from './a'` 只在 barrel
  上创建一个命名空间对象，此前被记成星号再导出，导致下游具名导入可能
  被归到 `./a` 的符号；现在不记录符号名，`export * from './a'` 仍照常
  展开。解析器 v20 重新解析缓存导入。
- **测试**：817 例通过（LANG=en）；新增命名空间再导出的提取与 barrel
  归因测试。

## [0.263.0] - 2026-11-28

- **Dart 导入可见性**：无组合子的 import/export 记 `*`（import 为潜在
  引用、export 为星号再导出）；`show A, B` 保持精确；`hide X` 把排除名
  写入边 `hidden`，引用与使用点扫描按目标符号展开时扣除。`show … hide …`
  组合时 hide 生效，`part` 不声称符号引用，`as` 前缀不改变可见性。
- 解析器 v19 重新解析缓存导入。
- **测试**：816 例通过（LANG=en）；新增 Dart 组合子提取、hide 感知的
  引用合并与导入方过滤测试。

## [0.262.0] - 2026-11-28

- **Go 导入语义**：别名导入（`import f "x/y"`）保留包名归因并把本地名
  写入边 `aliases`，词法使用点按 `f` 扫描；点导入（`. "x/y"`）按 `*`
  潜在引用处理；空白导入（`_ "x/y"`）保留依赖边但不再声称符号引用。
- 解析器 v18 重新解析缓存导入。
- **测试**：813 例通过（LANG=en）；Go 别名/点/空白导入断言与真实索引边
  检查。

## [0.261.0] - 2026-11-28

- **PHP/Scala 导入别名归因修复**：Scala 重命名（`import a.b.C as D`、
  分组 `{C => D}`、Scala 3 `{C as D}`）此前把别名当成导入符号，导致
  引用/影响面匹配不到真实定义；现在保留原名归因并把本地绑定写入边
  `aliases`，`=> _`/`as _` 表示隐藏该名而不是导入。
- PHP `use A\B\C as D;`（单个与分组 `{C as D}`）同样记录原名与本地
  绑定，词法使用点按别名扫描。
- **测试**：813 例通过（LANG=en）；PHP/Scala 别名断言与真实索引边透传；
  解析器 v17 重新解析缓存导入。

## [0.260.0] - 2026-11-28

- **C#/Kotlin 导入别名**：`using Alias = App.Models.User;` 与 Kotlin
  `import a.b.C as D` 的引用/影响面仍归到原名，本地绑定写入边的
  `aliases`，词法使用点按别名扫描而不是定义名；`using static` 与通配符
  导入不产生别名，C# 泛型/元组别名不做猜测。
- 解析器 v16 使旧导入缓存失效重解析。
- **测试**：813 例通过（LANG=en）；新增 C#/Kotlin 别名元数据、边透传与
  不支持别名形态的断言。

## [0.259.0] - 2026-11-28

- **Python `__all__` 星号可见性**：模块级 `__all__`（`=`/`+=`、跨行
  列表/元组、`append`/`extend`）与下划线前缀名决定 `from x import *`
  暴露哪些符号。星号再导出链与使用点扫描只归因可见名，被排除的符号
  不再产生潜在引用，`__all__` 声明行也不再被当作使用点。
- 解析器 v15 使旧符号缓存失效重解析。
- **测试**：812 例通过（LANG=en）；新增 `__all__` 解析（`=`/`+=`/
  `append`）、引用/使用点星号可见性过滤与含被排除符号的真实索引
  cards 集成覆盖。

## [0.258.0] - 2026-11-28

- **导入别名证据**：JS/TS `import { parse as parseValue }` 与 Rust
  `use …::Foo as Bar` 记录目标原名与本地绑定名（边 `aliases`）。引用、
  影响面与符号归因保持原名，词法使用点按本地别名扫描。
- 再导出/`pub use` 的别名元数据不会被误当导入方本地绑定；解析器 v14
  重新解析缓存导入。
- **测试**：809 例通过（LANG=en）；新增 JS/Rust 别名元数据、本地别名
  使用点扫描与真实索引 cards 集成覆盖。

## [0.257.0] - 2026-11-28

- **默认导入穿过 barrel**：`import Btn from './index'` 经
  `export { default }` 链解析到真实默认符号；`import Btn from './Button'`
  等别名默认导入把本地绑定名写入边 `aliases`，词法使用点按 `Btn` 扫描。
- **保持 ES 语义**：`export *` 不转发 default；解析不到的标记仍降级为
  文件级边，别名不会变成臆造符号。
- **测试**：807 例通过（LANG=en）；新增默认导入标记、别名默认、barrel
  链、`export *` 拒绝与真实索引 cards 集成覆盖。

## [0.256.0] - 2026-11-28

- **tsconfig/jsconfig `extends`**：跟随相对基础配置（字符串或数组，最多
  5 跳）继承 `baseUrl`/`paths`；子配置 `paths` 替换父条目，继承模式保留
  声明目录，数组按 TypeScript 的后者覆盖前者顺序合并。
- 包名 extends 不读取（不访问 `node_modules`）；仅作基础配置的文件不
  单独生效（除非名为 `tsconfig.json`/`jsconfig.json`）；循环与深度上限
  静默降级。
- **测试**：805 例通过（LANG=en）；新增继承别名、子覆盖、extends 数组
  与基础配置不泄漏覆盖。

## [0.255.0] - 2026-11-28

- **默认导出再导出**：具名 `export default function`/`class`/`interface`
  标记为文件默认符号，`export { default as Button } from './Button'` 与
  `export { default } from './Button'` 在引用、词法使用点与符号影响面中
  解析到真实具名符号。
- 匿名默认导出保持不登记（不编造 `default` 符号）；解析器 v13 重新解析
  缓存符号。
- **测试**：802 例通过（LANG=en）；新增默认标记、默认再导出引用与真实
  索引 cards 集成覆盖。

## [0.254.0] - 2026-11-28

- **别名再导出**：JS/TS `export { parse as parseValue } from`、Python
  `from .core import parse as parse_value` 与 Rust `pub use … as Renamed`
  在索引边上记录原名→导出名映射；引用与符号影响面归到原名，词法使用点
  按导入方实际使用的本地名扫描。
- **不伪造目标**：只有目标文件确实定义原名时才解析别名；别名不会变成
  合成符号。解析器 v12 重新解析缓存导入。
- **测试**：799 例通过（LANG=en）；新增 JS/Python/Rust 别名提取与元数据、
  别名引用/使用点、别名感知词法扫描与真实索引 cards 集成覆盖。

## [0.253.0] - 2026-11-28

- **Rust `pub use` 再导出**：`pub use`（含 `pub use …::*`）记为
  `reexport` 边，引用、词法使用点与符号影响面可沿 `use crate::Foo` 经
  crate 入口归到真实定义模块。
- **精确入口回退**：`crate::` 模块路径未落到文件时，仅当入口
  `lib.rs`/`main.rs` 公开定义或再导出该名才回退入口；笔误与外部路径
  不建边。解析器 v11 重新解析缓存导入。
- **测试**：794 例通过（LANG=en）；新增 Rust `pub use` 提取、星号再
  导出、入口回退、引用/使用点与真实索引 cards 集成覆盖。

## [0.252.0] - 2026-11-28

- **Python 包 barrel**：`pkg/__init__.py` 的具名 `from .core import parse`
  与星号 `from .core import *` 现在作为再导出，`from pkg import parse` 在
  引用、词法使用点与符号影响面中解析到 `pkg/core.py`；Python 模块级符号
  按可导入处理（不受 `exported: false` 约定影响），方法排除在外。
- **保留 Python 星号导入**：`from x import *` 记录 `*` 而不再丢弃，同时
  支撑潜在引用与 barrel 解析；`__all__` 过滤不做猜测（词法扫描确认实际
  使用）。解析器 v10 重新解析缓存导入。
- **测试**：789 例通过（LANG=en）；新增 Python 星号提取、包 barrel
  引用/使用点与真实索引 cards 集成覆盖。

## [0.251.0] - 2026-11-28

- **barrel 感知的符号影响面**：`repowiki-impact` 符号作用域把经
  `export * from`/同名再导出 barrel 到达变更符号的导入方（以及中间再导出
  barrel）计为直接影响，而不是落到下一跳传递层；符号引用与词法使用点
  保留 barrel 导入行号。
- `src/reexports.js` 新增共享的 `reexportImportSites`，由 usages/
  references/impact 共用；`computeSymbolImpact` 可选接收索引文件条目。
- **测试**：784 例通过（LANG=en）；新增多级 barrel 影响面单测与真实索引
  `repowiki-impact` 集成（直接计数、引用、使用点）。

## [0.250.0] - 2026-11-28

- **barrel 再导出链**：`repowiki-cards references`/`usages` 现在沿
  `export * from` 与同名 `export { x } from` 链（最多 4 跳）解析具名导入，
  把最终导入方归到真实定义文件；barrel 自身导出遮蔽星号再导出，歧义
  星号来源跳过，再导出边本身不算使用点。
- **保留边形态**：索引器不再把边统一写成 `import`，而是保留
  `import`/`export-from`/`require`/`mod`，从而区分 barrel 与命名空间导入；
  只读端点/符号的既有消费者不受影响。
- **接入**：`usageImporters`、`collectSymbolUsages`、`repowiki-impact`
  的使用点证据与 cards/context 工具均可读取索引文件条目解析 barrel；
  共享逻辑位于 `src/reexports.js`。
- **测试**：782 例通过（LANG=en）；新增单级/多级 barrel、具名再导出、
  本地遮蔽、歧义来源、通配导入方、边形态保持与真实索引集成覆盖。

## [0.249.0] - 2026-11-28

- **MATLAB 支持（第 43 种语言）**：按内容识别为 MATLAB 的 `.m` 现在登记
  `function`（多输出 `[a,b] = f`、单输出/无输出）、嵌套/局部函数（嵌套
  带 `parent` 且非导出）、`classdef` 类、`properties` 块成员（variable，
  私有块非导出）与 `methods` 块函数（method，`parent` 为类，私有块
  非导出）。
- **屏蔽与范围**：`%` 行注释、`%{…%}` 块注释与单/双引号字符串屏蔽，
  单引号按转置语义判别（`x'` 不当作字符串）；范围在
  `if`/`for`/`while`/`switch`/`try`/`spmd`/`arguments` 间按 `end` 配平，
  支持紧凑 `if x, y; end`，无 `end` 风格函数在下一个同缩进 `function`
  前收尾。
- **接入守卫**：`matlab` 加入 `SYMBOL_LANGUAGES`，提示词围栏与面板标签
  不再可能静默漏接；`.m` 仍默认按 Objective-C 处理，仅命中 MATLAB 标记
  时改判。
- **测试**：775 例通过（LANG=en）；新增 MATLAB 屏蔽/转置/嵌套函数/紧凑
  块/类属性与方法/私有块覆盖，以及真实索引断言。

## [0.248.0] - 2026-11-28

- **SwiftPM 本地包**：`Package.swift` 的 `.package(path: "../LocalCore")`
  与远端 `url:` 包一起计入 `dependencyCounts.swiftpm`，名称取目录 basename
  （小写、去尾部斜杠）。本地包名不映射到臆造的技术名；`SWIFT_TECH` 仍只
  作用于远端仓库。
- **测试**：773 例在 LANG=en 与 LANG=zh 下全通过；新增覆盖远端/本地混合
  Package.swift 依赖与不猜技术名。

## [0.247.0] - 2026-11-28

- **JSON podspec 元数据**：`*.podspec.json`（CocoaPods JSON 规格）与 Ruby
  `*.podspec` 一同收集与解析：`name`/`version`、顶层 `dependencies` 与
  `subspecs[].dependencies` 计入 `dependencyCounts.cocoapods` 与已核对的
  iOS 技术映射。坏 JSON 计零而不抛错，两种格式共用 20 个嵌套清单上限。
- **测试**：772 例在 LANG=en 与 LANG=zh 下全通过；新增覆盖 JSON podspec
  名称/版本/依赖/subspec、坏 JSON 以及索引器与 Ruby podspec 的聚合。

## [0.246.0] - 2026-11-28

- **保守默认导入解析**：JS/TS 默认导入在提取阶段记录临时 `default:Local`
  标记。等索引拿到全部文件符号后，仅当目标文件导出同名符号时替换为真实
  符号名；否则丢弃标记、保留文件级边。别名、匿名默认导出与"唯一导出"
  猜测都不会被当作符号证据。
- **测试**：771 例在 LANG=en 与 LANG=zh 下全通过；新增覆盖默认导入标记
  （纯默认、与具名/命名空间混合）、索引器同名解析、以及必须保持文件级
  的别名场景。

## [0.245.0] - 2026-11-28

- **上下文包使用点**：`repowiki-context usages=true` 对已解析符号锚点复用
  `repowiki-cards` 的有界使用点收集器（直接具名/命名空间导入方 + 定义文件，
  排除定义范围）。使用点摘要、每符号最多 2 条示例站点与不可读文件提示追加
  到证据包的关系段，并返回结构化 `usages` 与 `usagesSkipped`/
  `usagesSkippedFiles`/`usagesTruncated`。
- **共享收集器**：`collectSymbolUsages` 与 `MAX_USAGE_TARGETS` 从 cards
  工具移入 `src/usages.js`，两个工具共用一份实现与预算策略。
- **测试**：770 例在 LANG=en 与 LANG=zh 下全通过；上下文符号锚点测试新增
  `usages=true` 的结构化结果与渲染行断言。

## [0.244.0] - 2026-11-28

- **podspec 元数据**：根与嵌套 `*.podspec`（上限 20）现在提供
  `s.name`/`s.version` 项目元数据、`dependencyCounts.cocoapods` 与已核对的
  iOS 技术映射。`s.dependency` 与 subspec 内的 `sp.dependency` 都计入，
  可选版本约束保留在技术条目上，注释掉的声明忽略。
- **测试**：770 例在 LANG=en 与 LANG=zh 下全通过；新增覆盖 podspec 名称/
  版本/依赖（含 subspec 与注释行）以及索引器对根/嵌套 podspec 的聚合。

## [0.243.0] - 2026-11-28

- **通配引用证据**：`import * as ns from './a'` 与 `export * from './a'`
  现在把 `*` 写入 `edge.symbols`，不再被当作无符号副作用导入丢弃。
  `repowiki-cards references=true` 把 `*` 合并为目标全部符号的潜在引用
  （与具名引用一起排序）；`usages=true` 对命名空间导入方做词法扫描
  （`ns.parse()` 会被确认，未使用的命名空间导入保持沉默）；符号级
  `repowiki-impact` 把命名空间导入方计入所选符号的直接影响。默认导入
  仍只提供文件级边（不猜测默认导出名称）。
- **测试**：768 例在 LANG=en 与 LANG=zh 下全通过；新增覆盖 `export *`
  符号提取、通配引用合并、通配导入方选择、命名空间导入的直接影响与
  cards 端到端链路。

## [0.242.0] - 2026-11-28

- **`repowiki-cards` 同文件使用点**：`usages=true` 现在也扫描符号定义文件，
  同文件内的局部调用与导入方使用点一并返回。定义所在行范围通过
  `findSymbolUsages` 新增的 `skipRanges` 精确排除，定义文本与递归引用
  不会被算作证据；定义文件不占用 20 个导入方文件上限，额外读取（最多 5 个）。
- **测试**：765 例在 LANG=en 与 LANG=zh 下全通过；新增覆盖 `skipRanges`
  （排除定义体、忽略畸形区间）、cards 的同文件使用点与调整后的文件上限
  记账（20 导入方 + 1 定义文件）。

## [0.241.0] - 2026-11-28

- **面板架构基线提示行**：单库视图读取 `.dsh-repowiki/arch-baseline.json`，
  展示新增/已修复循环组（当前强连通分量与基线签名对比）、基线架构分与
  记录的重复块/高复杂度/最大复杂度上限；新增循环示例进入 tooltip。无基线
  时整行隐藏，基线损坏或超大也不会阻断面板加载。
- **共享 SCC 缓存**：循环分析按 index 对象缓存，`⟲` 徽章与基线对比共用
  一次 Tarjan 计算，避免重复扫描。
- **测试**：764 例在 LANG=en 与 LANG=zh 下全通过；新增 DOM 覆盖基线行
  （新增循环、架构分、上限）与无基线时隐藏。

## [0.240.0] - 2026-11-28

- **CocoaPods/Carthage 元数据**：根与嵌套 `Podfile`（`pod 'Name', '~> 1.0'`、
  注释、本地 `:path` pod、`Firebase/Core` 子规格）与 `Cartfile`/
  `Cartfile.private`（`github`/`git`/`binary`）计入
  `dependencyCounts.cocoapods` / `dependencyCounts.carthage`，并按经过核对
  的小型映射识别技术（AFNetworking、Alamofire、Firebase、SnapKit、
  ReactiveCocoa、Quick 等）。嵌套清单各自有 20 个上限，与根清单一起读取。
- **XCTest 受影响测试**：`*Tests.m`/`*Tests.mm`/`*Spec.m` 纳入测试路径，
  `repowiki-impact` 会把 Objective-C 测试目标列入 `affectedTests` 与验证
  建议，而不是当成普通源码。
- **测试**：763 例在 LANG=en 与 LANG=zh 下全通过；新增覆盖 Podfile 解析
  （版本、子规格、本地路径、注释）、Cartfile 解析（github/git/binary）、
  嵌套清单聚合与 Objective-C 测试路径识别。

## [0.239.0] - 2026-11-28

- **Objective-C 支持（第 42 种语言）**：`.m`/`.mm` 进入索引。
  `@interface`/`@implementation` 记为 class（类扩展 `@interface Foo ()`
  内成员非导出，category 归到所属类），`@protocol` 记为 interface，
  `-`/`+` 方法带完整选择器（如 `insert:at:`），原型止于 `;`、实现按
  花括号配平；`@property` 记为 variable（含 block 属性 `(^name)`）。
  同文件中的 C/C++ 声明合并提取，结构体/typedef/函数不会丢失。
- **共享扩展名的内容识别**：含 `@interface`/`@protocol`/`@property` 的
  `.h` 改判为 Objective-C 且保留原有 C 符号；MATLAB 写法的 `.m`
  （`function`/`classdef` 或行首 `%`）归为 `matlab`，不会被误标成
  Objective-C；`.mm` 按扩展名视为 Objective-C++。
- **Objective-C 依赖边**：`#import "…"`/`#include "…"` 先查引用方目录，
  再经 `include`/`src`/`inc` 根；尖括号框架头不建边；`@import Module;`
  是模块导入，不产生文件边。
- **测试**：760 例在 LANG=en 与 LANG=zh 下全通过；新增覆盖 protocol/类/
  类扩展范围、选择器与方法体、block 属性、C 声明合并、`#import` 提取、
  `.h` 内容改判、MATLAB `.m` 识别与 Objective-C++ 边。

## [0.238.0] - 2026-11-28

- **`repowiki-cards` 的符号使用点证据**：`usages=true` 回答"这个符号在哪被
  使用"。它把 import 级证据（`edge.symbols`）与导入方源码中的标识符边界
  匹配结合，排除 import 语句/块与整行注释，输出 `symbolUsages`：定义文件、
  导入位置（`{path, line}`）、使用点（`{path, line, text}`）、已扫描文件数
  与不可读导入方。扫描上限为 5 个符号、20 个导入方文件、100 个站点
  （单符号 10 个）。
- **如实披露不完整**：不可读导入方列为 unknown（不是未使用），超出上限的
  符号与文件分别计入 `symbolUsagesSkipped` / `symbolUsagesSkippedFiles`，
  单符号 `truncated` 标记站点/文件上限导致的截断；import 边不带具名符号的
  语言不会伪报零使用。
- **测试**：756 例在 LANG=en 与 LANG=zh 下全通过；新增覆盖使用点与注释/
  import 排除、不可读导入方、5 符号目标上限、单符号站点上限、20 文件上限
  与 docs 目标的空结果。

## [0.237.0] - 2026-11-28

- **Verilog/SystemVerilog 支持（第 40/41 种语言）**：`.v`/`.vh` 与
  `.sv`/`.svh` 进入索引。`module`/`interface`/`interface class`/`package`/
  `program`/`class` 为容器，按对应 `end*` 关键字收尾（含单行块）；
  `function`/`task` 支持 `automatic`/`static`/`virtual`/`local`/`protected`
  修饰、类外 `C::f` 定义（method + `parent`），`extern`/`pure virtual`
  原型只占声明头。`typedef`（enum/struct/union 体与简单别名）记为 type，
  容器内 `parameter`/`localparam`（`parameter type` 记为 type）与
  `` `define `` 宏也会登记。多行声明头、`#(...)` 参数列表与带花括号的
  typedef 范围正确；`//`/`/* */` 注释、字符串与 `` `define `` 续行被屏蔽，
  不会产生假符号。
- **Verilog 依赖边**：`` `include "..." `` 从引用方目录起，经
  `include`/`inc`/`src`/`rtl`/`hdl` 根与项目根解析（尖括号形式跳过文件
  目录）；SystemVerilog `import pkg::*;` / `import pkg::sym;` 经
  package/module/interface/class 名映射解析；外部头文件与包不建边。
- **Coq 消歧**：`.v` 与 Coq 共用扩展名，含 Coq 声明且无 HDL 结构标记的
  文件归为 `coq`（不提取符号），避免被误读成 Verilog；面板显示
  `Coq`/`Verilog`/`SystemVerilog` 可读标签。
- **测试**：753 例在 LANG=en 与 LANG=zh 下全通过；新增覆盖 package/
  typedef/parameter/function/task 范围、class/interface 原型与类外定义、
  注释/字符串/宏续行屏蔽、未闭合块范围、`include`/`import` 提取与解析，
  以及 `.v` 的 Coq 内容识别。

## [0.236.0] - 2026-11-28

- **影响面的架构上下文**：`repowiki-impact` 在爆炸半径之外回答"这次改动在
  架构上意味着什么"，层规则与 `repowiki-status`、`verify:arch` 完全一致：
  声明层及索引文件数、改动文件所属层、受影响依赖方按层分布、改动↔受影响
  文件之间的跨层 import 边（按层对精确计数），以及改动文件内的高复杂度
  函数（精确总数 + 有界明细）。文本渲染 `Architecture:` 行，hint 说明
  跨层/热点含义，JSON 输出 `architecture` 全量字段。
- **层归属共享**：`src/layers.js` 导出 `assignLayer`（最长前缀优先），
  status、棘轮门禁与影响面不会对同一文件的层归属给出不同答案。
- **测试**：748 例在 LANG=en 与 LANG=zh 下全通过；新增覆盖层归属、
  跨层影响边过滤（仅改动↔受影响）、热点总数与影响面接线。

## [0.235.0] - 2026-11-28

- **确定性架构 Wiki 页**：每次 `repowiki-generate` 都会在模块/主题页之前写入
  固定 slug 的 `architecture` 页，汇总声明的分层与精确跨层层对（附示例边）、
  循环依赖组（含代表性路径）、fan-in 与 PageRank 关键入口、重复代码候选、
  复杂度热点、未解析相对导入，以及架构基线状态（缺失/不可用/无退化/有
  新增退化）。该页与 `repowiki-status`、`verify:arch` 共用同一口径且不调用
  模型，数字不会与工具漂移，并按 locale 输出中英文。
- **索引路径引用与行号**：架构页可引用全部索引文件（不只限于有卡片的
  文件），热点与坏导入使用符号行号 `#Lx-Ly`；每条引用都记录内容指纹，
  因此 `verify:wiki --strict` 与其它页面同等校验。固定 slug 为保留值：
  主题页若也叫 `architecture` 会被改名并计入 `renamed`。
- **增量短路要求架构页存在**：清单缺少 `architecture` 时不再短路，升级
  已有 Wiki 会自动补写该页而不是永久跳过。
- **修复 `verify:wiki` 漏读依赖边**：`loadIndex` 只返回 `files`，导致
  `wikiGraphText` 看到空边表，任何有 import 边的仓库都会被误判为
  `wiki/stale-graph`；现在加载器透传 `edges`，并新增"含边索引应判定新鲜"
  的回归测试。
- **测试**：742 例在 LANG=en 与 LANG=zh 下全通过；新增覆盖架构页分节、
  可复现性、本地化、四种基线状态、保留 slug，以及生成 → `verify:wiki
  --strict` 的端到端链路。

## [0.234.0] - 2026-11-28

- **Ada 支持（第 39 种语言）**：`.ads`/`.adb` 进入索引。`package`/
  `package body`（class；嵌套包与点分子单元带 `parent`）、`procedure`/
  `function`（声明到声明头结束，body 按 `end [Name];`；表达式函数
  `is (…)`、`is separate` 与 `renames` 不展开）、`type`/`subtype`/
  `task type`/`protected type`（type；record 覆盖到 `end record;`）与
  包级对象声明；`private` 段内声明非导出。`--` 注释与双引号字符串
  （`""` 转义）屏蔽；`end if/loop/case/record/select/block` 不关闭单元，
  匿名 `declare … begin … end;` 单独记账，其 `end;` 不会提前关闭外层
  子程序。
- **Ada `with` 依赖边**：`with`/`limited with`/`private with` 单元名
  大小写不敏感，经 GNAT 文件名构建的单元表解析（连字符
  `Parent-Child.ads` 与目录形式 `src/parent/child.ads` 都映射为
  `Parent.Child`），spec 优先、仅有 body 时回退；`use` 子句与 generic
  形式子程序（`with function …`）不建边，外部标准库/第三方 crate 不建边。
- **测试**：734 例在 LANG=en 与 LANG=zh 下全通过；新增覆盖包、record、
  子程序声明/实现、private 段、declare 块、generic 形式参数、屏蔽、
  单元名解析与点分子单元命名约定。

## [0.233.0] - 2026-11-28

- **`repowiki-status` 对照架构基线**：工具用与 `verify:arch` 相同的
  `architectureFactsSnapshot`，把已算好的循环/层对/坏导入/重复/复杂度/
  fan-in 压成快照，读取 `.dsh-repowiki/arch-baseline.json` 后输出
  `archBaseline`（`exists`、`schemaVersion`、`ok`、`regressionTotal`、
  有界 `regressions`（稳定 kind）与 `improvements`），并渲染
  `Arch baseline:` 行；新增退化同时给出告警，坏 JSON/不支持版本报告为
  不可用而不崩溃，缺失基线只在行内提示。基线告警不计入健康分的卫生
  分量，避免棘轮失败被双重扣分。
- **高复杂度精确计数**：`computeComplexity` 新增 `highTotal`（精确），
  与有界 `high` 明细分离；status 的告警、渲染行、健康分输入与基线上限
  均改用精确值——高复杂度函数超过 10 个时不再显示为"10"。
- **层对精确计数**：`evaluateLayers` 新增 `pairs`（`from → to` 计数），
  不受违规明细上限影响，status 与 CI 门禁比较的是同一组数字。
- **测试**：728 例在 LANG=en 与 LANG=zh 下全通过；新增覆盖 `highTotal`、
  明细截断下的层对计数、status 与 CLI 的事实快照一致性，以及 status
  基线缺失/一致/退化/坏 JSON/不支持版本五种状态。

## [0.232.0] - 2026-11-28

- **架构基线棘轮（`verify:arch`）**：新增 `scripts/verify-arch.mjs`，把
  `repowiki-status` 已有的架构事实（循环组、按层对计数的分层违规、坏相对
  导入、重复块数、高复杂度函数数与最大复杂度、健康分架构分量）冻结到
  `.dsh-repowiki/arch-baseline.json`，只拦截**新增**退化：未知循环组、
  新的或计数上升的层对、新增坏导入、超过基线上限、架构分下降；已修复项
  提示收紧基线（`--update`）。`--require` 在无基线时失败，`--json` 输出
  稳定问题码（`index/*`、`plan/*`、`baseline/*`）与结构化
  `regressions`/`improvements`，退出码 0/1/2 与 `verify:wiki` 一致。
- **可复现基线**：所有列表排序去重、不写时间戳，同一输入重复 `--update`
  得到逐字节相同的文件，Git diff 只反映真实变化；快照记录生效阈值、
  列表上限（循环 200 / 坏导入 200 / 层对 100）与截断标记，避免被截断的
  基线静默漏掉新问题。
- **测试**：720 例在 LANG=en 与 LANG=zh 下全通过；新增覆盖快照、归一化
  容错（畸形条目/不支持版本/缺上限）、全部棘轮分支、plan 分层退化、
  重复块上限、不可信索引路径与 CLI/报告契约。

## [0.231.0] - 2026-11-28

- **F# 支持（第 38 种语言）**：`namespace`/`module` 声明（嵌套模块以
  命名空间为 `parent`）、`type` 映射为 class（显式 `class … end`、
  构造参数形式）/ interface（显式 `interface`）/ type（record/union/
  缩写）、`member`/`abstract member`/`override`（带 `parent`）与 `let`
  绑定（带参数为 function，否则 variable）；范围按 `end` 或缩进块，
  `//`、可嵌套 `(* … *)`、引号与三引号字符串屏蔽。
- **F# `open` 边**：`open Foo.Bar` 与 `open type Foo.Bar` 经命名空间/
  模块映射解析（精确后逐段前缀回退）；登记 `Parent.Module` 别名，
  `open Demo.Core.Math` 可命中 `namespace Demo.Core` 下的 `module Math`；
  外部命名空间不建边。
- **测试**：688 例在 LANG=en 与 LANG=zh 下全通过；新增覆盖命名空间、
  模块、类、record、union、成员、override、let 绑定、缩进范围、字符串
  屏蔽与 `open` 解析。

## [0.230.0] - 2026-11-28

- **可配置分析阈值**：plan 新增 `complexityThreshold`（1–100，默认 15）、
  `duplicateMinLines`（4–50，默认 8）与 `maxStatusSourceFiles`（20–500，
  默认 150）；越界整数钳制到最近边界、非整数回退默认值，实际生效值由
  `status.complexity.threshold` 与 `status.duplicates.windowLines` 输出。
- **默认值单一来源**：默认常量仍定义在 `complexity.js`/`duplicates.js`，
  `config.js` 引用它们，plan 默认值与分析器不会漂移。
- **测试**：685 例在 LANG=en 与 LANG=zh 下全通过；新增覆盖自定义值、
  钳制、非法回退与 status 集成（实际阈值/窗口）。

## [0.229.0] - 2026-11-28

- **坏相对导入**：`repowiki-status` 把每条索引 import 记录与已解析边表
  对照，报告以 `.` 开头但未产生边的相对说明符——通常是路径错误、目标被
  排除或扩展名不受支持；裸包导入不在此范围，保证报告可直接行动。
- **报告**：`status.unresolved` 给出精确总数、参与判定的相对导入数与
  最多 50 条 `path`/`line`/`specifier` 明细；总数大于 0 时进入告警并在
  文本报告新增 `Unresolved imports:` 行。
- **测试**：683 例在 LANG=en 与 LANG=zh 下全通过；新增覆盖已解析/缺失
  边、非相对与裸说明符、缺行号、有界明细与 status 集成。

## [0.228.0] - 2026-11-28

- **健康分信号**：架构分量在环与最高 fan-in 之外，新增分层违规（每条
  5 分，上限 30）、跨文件重复块（每块 3 分，上限 20）与高复杂度函数
  （每个 2 分，上限 20）；每个信号同时作为待办参与排序，分量说明给出
  计数。
- **输入向后兼容**：三个新输入均可选；缺省时分数与旧版完全一致，未
  计算这些信号的调用方不受影响。
- **测试**：679 例在 LANG=en 与 LANG=zh 下全通过；新增覆盖扣分算术、
  上限（新信号下架构分下限 30）、分量说明与待办条目。

## [0.227.0] - 2026-11-28

- **复杂度估算**：复用重复检测已有的有界源码读取，对每个索引
  `function`/`method` 符号范围统计行首分支关键字（`if`/`for`/`while`/
  `case`/`catch`/`when`/`elif`/`elseif`/`except`/`match`）与 `&&`/`||`，
  复杂度 = 1 + 分支数。
- **报告**：`status.complexity` 输出参与统计的函数数、平均（2 位小数）、
  最大与最多 10 个 ≥15 的函数（复杂度降序，含路径/名称/行号/结束行）；
  高复杂度列表非空时进入告警，文本报告新增 `Complexity:` 行。注释与
  字符串未屏蔽，因此是复核启发式而非精确 McCabe 值。
- **测试**：678 例在 LANG=en 与 LANG=zh 下全通过；新增覆盖分支计数、
  非函数排除、缺失源码、阈值排序、结束行截断与 status 集成。

## [0.226.0] - 2026-11-28

- **重复代码检测**：`repowiki-status` 以 8 路有界并发读取最多 150 个索引
  文件（超过 400 行跳过并计数），逐行空白归一后对每个 8 行窗口生成指纹；
  两个及以上文件共享的窗口合并为重复块（相邻窗口延长块），以
  `duplicates` 输出——总数精确、最多 20 组、每组最多 5 处。
- **信号约束**：全空窗口忽略，单文件内重复不计；重复块定位为人工复核
  线索而非语义级克隆判定；总数大于 0 时同时进入告警并在文本报告新增
  `Duplicates:` 行。
- **测试**：672 例在 LANG=en 与 LANG=zh 下全通过；新增覆盖空白归一、
  跨文件合并、单文件/短块排除、空窗口、组数/行数上限与 status 集成。

## [0.225.0] - 2026-11-28

- **架构分层**：`repowiki-plan.json` 支持 `layers: [{ name, paths,
  mayDependOn }]`；索引文件按最长路径前缀归属层，同层边始终允许，未列入
  源层 `mayDependOn` 的跨层 import 判定为违规；不属于任何层的文件忽略，
  不做猜测。
- **分层报告**：`repowiki-status` 返回 `layers` 区块——违规总数精确、
  明细有界（50 条，含 `from`/`fromLayer`/`to`/`toLayer`/`line`）、
  参与判定的边数、各层文件数与未知 `mayDependOn` 引用；违规总数与未知
  引用同时进入告警，文本报告新增 `Layers:` 行。
- **配置校验**：无名、重名或无路径的层条目丢弃；路径归一（去 `./`、尾
  斜杠、反斜杠）；`mayDependOn` 只保留非空字符串。
- **测试**：664 例在 LANG=en 与 LANG=zh 下全通过；新增覆盖层归一、
  最长前缀归属、允许/同层边、违规总数与明细上限、未知引用、非法边与
  status 集成（报告、告警与文本渲染）。

## [0.224.0] - 2026-11-28

- **Tcl 支持（第 37 种语言）**：`proc name {args} {…}`（命名空间限定名
  `::Foo::bar` 以 `Foo` 为 `parent`）、`namespace eval Foo {…}` 命名空间与
  TclOO `oo::class create Foo {…}` 类，类体内 `method`/`constructor`/
  `destructor`（method + `parent`）；块范围按整行花括号净值配平，proc 的
  参数列表与 body 都计入。
- **Tcl 屏蔽**：行首 `#` 注释、`; #` 尾注释与双引号字符串（反斜杠转义）
  屏蔽；引号内花括号不会截断 proc/类范围。
- **Tcl `source` 边**：`source ./x.tcl` 与 `source scripts/x.tcl` 先按
  项目根、再回退脚本目录并补 `.tcl`；动态 `[file join …]` 不建边。
- **测试**：656 例在 LANG=en 与 LANG=zh 下全通过；新增覆盖命名空间、
  proc、TclOO 类、方法与构造器、花括号配平、字符串屏蔽、`source` 路径
  与注释过滤。

## [0.223.0] - 2026-11-28

- **VB.NET 支持（第 36 种语言）**：`Namespace`/`Class`/`Module`/
  `Structure`/`Interface`/`Enum` 声明（类型范围按 `End <type>` 配平）、
  `Sub`/`Function`/`Property`/`Event` 成员（修饰符栈含 `Partial`/
  `Shared`/`Async` 等），构造器为 `Sub New`，`Property` 块覆盖其
  `Get`/`Set` 体；接口与 `MustOverride` 声明止于本行；
  `Private`/`Friend`/`Protected` 标记非导出。
- **VB.NET 屏蔽**：`'` 行注释、`REM` 注释行与双引号字符串（双写转义）
  在配平前屏蔽。
- **VB.NET 依赖边**：`Imports`（含 `Alias = …`）与 `Inherits`/
  `Implements` 经点分路径与命名空间后缀匹配解析，根命名空间不在目录
  布局中也能命中；外部程序集不建边。
- **测试**：653 例在 LANG=en 与 LANG=zh 下全通过；新增覆盖命名空间、
  类、接口、枚举、构造器、属性、事件、可见性、注释屏蔽与
  `Imports`/`Inherits` 解析。

## [0.222.0] - 2026-11-28

- **Nix 支持（第 35 种语言）**：属性集与 `let` 内的属性绑定登记为符号——
  `name = value;` 与点分路径（`packages.default = …`）为 variable，
  `{`/`rec {` 值为 class（花括号配平范围），`x:`/`{ … }:` lambda 为
  function；具名属性集内的绑定带 `parent`。
- **Nix 屏蔽**：`#` 行注释、`/* … */` 块、双引号字符串（反斜杠转义）与
  `''…''` 缩进字符串（`'''`/`''${`/`''\` 转义）屏蔽，字符串内花括号不会
  破坏属性集范围。
- **Nix 依赖边**：`import ./x.nix`、`callPackage ./pkg.nix` 与
  `builtins.readFile|readDir|path ./x` 相对引用文件解析，尝试原路径、
  `.nix` 后缀与目录 `default.nix`；`<nixpkgs>` 与绝对路径不建边。
- **测试**：650 例在 LANG=en 与 LANG=zh 下全通过；新增覆盖属性绑定、
  嵌套属性集、点分键、lambda、缩进字符串屏蔽与三种引用 + 目录
  `default.nix` 解析。

## [0.221.0] - 2026-11-28

- **Object Pascal 支持（第 34 种语言）**：`.pas`/`.pp`/`.dpr`/`.dpk`/
  `.lpr` 提取 `unit`/`program`/`library` 与 `type X = class/interface/
  record/object` 声明（后两者映射 class/interface/type）、`procedure`/
  `function`/`constructor`/`destructor`（接口声明止于本行；实现体按
  `begin`/`case`/`try`/`asm` ↔ `end` 配平）与 `property` 成员；类内声明
  的方法带类名 `parent`，`TFoo.Bar` 实现继承 `TFoo`。
- **Object Pascal 屏蔽**：`//` 行注释、`{ … }`（含 `{$…}` 指令）与
  `(* … *)` 块注释、单引号字符串（双写转义）在配平前屏蔽。
- **Object Pascal `uses` 边**：跨行 `uses` 列表经按文件名构建的大小写
  不敏感单元名映射解析（Delphi 要求单元名与文件名一致），`Unit in
  'path.pas'` 显式路径先按项目根、再回退脚本目录并补 `.pas`/`.pp`/
  `.lpr`；外部单元不建边。
- **测试**：647 例在 LANG=en 与 LANG=zh 下全通过；新增覆盖单元/类/记录/
  接口/属性、声明与实现范围、注释屏蔽、`uses` 与 `in` 路径、Pascal
  测试路径（`*Test.pas`/`*.Tests.pas`）。

## [0.220.0] - 2026-11-28

- **Perl 支持（第 33 种语言）**：`.pl`/`.pm`/`.t` 提取 `package Foo::Bar;`
  （语句形式，作用于后续声明直到下一个 package）与 `package Foo { … }`
  块类（结束后恢复外层包）；`sub name` 登记为 function，包内为 method 并
  带 `parent`，`_` 前缀按惯例非导出。
- **Perl 屏蔽**：`#` 行注释（`$#array` 除外）、`=pod … =cut` 块、`<<EOF`/
  `<<'EOF'`/`<<"EOF"`/`<<~EOF` heredoc 内容与单/双引号字符串在配平前屏蔽，
  POD、heredoc 文本与引号内花括号不会登记符号或破坏范围。
- **Perl 依赖边**：`use Foo::Bar`/`require Foo::Bar` 把 `::` 换算为路径，
  在每个 `lib/` 根与项目根下解析；`use parent 'Foo'`/`use base qw(Foo)`
  记录父模块；`require './x.pl'` 与 `require 'Foo/Bar.pm'` 先按项目根、
  再回退脚本目录解析；pragma（`strict`/`warnings` 等）与版本声明跳过，
  外部 CPAN 模块不建边。
- **测试**：644 例在 LANG=en 与 LANG=zh 下全通过；新增覆盖包作用域、
  块 package、sub 可见性、POD/heredoc 屏蔽、pragma 过滤、parent/base、
  `lib/` 解析与 Perl `t/`/`*.t` 测试路径识别。

## [0.219.0] - 2026-11-28

- **Fortran 支持（第 32 种语言）**：`.f`/`.for`/`.f77`/`.f90`/`.f95`/`.f03`/
  `.f08`（含大写预处理变体）提取 `module`/`program` 单元、`subroutine`/
  `function`（含类型前缀与 `pure`/`recursive`/`elemental`/`module` 修饰）、
  派生类型（`type [::] name`、`type, extends(…) :: name`）与具名
  `interface`；`end`/`end <unit>` 配平范围，模块内过程带 `parent`，
  `end do`/`end if`/`end select`/`end where` 不关闭程序单元。
- **Fortran 屏蔽**：`!` 行注释与单/双引号字符串（双写转义）屏蔽，引号内
  文本与注释不会登记伪单元。
- **Fortran `use` 边**：`use name`、`use :: name`、`use name, only: …` 与
  `use, non_intrinsic :: name` 经大小写不敏感的模块名映射解析（模块名与
  文件名无需一致）；`use, intrinsic :: …`（标准库）与外部模块不建边。
- **测试**：641 例在 LANG=en 与 LANG=zh 下全通过；新增覆盖程序单元、类型
  前缀、派生类型、interface、`end do`/`end if`、注释屏蔽、intrinsic 过滤
  与大小写不敏感解析。

## [0.218.0] - 2026-11-28

- **PowerShell 支持（第 31 种语言）**：`.ps1`/`.psm1` 提取 `function`/
  `filter`/`workflow`/`configuration` 定义（连字符 `Verb-Noun` 名称，
  `global:`/`script:`/`local:`/`private:` 作用域前缀，`private:` 非导出）
  与顶层 `class`/`enum`；类内第一层成员登记为带 `parent` 的方法（含
  构造器），`hidden` 成员非导出，属性声明不登记。
- **PowerShell 屏蔽**：`#` 行注释、`<# … #>` 块注释、单引号（`''` 转义）
  与双引号（反引号转义）字符串、`@'…'@`/`@"…"@` here-string 在配平前
  屏蔽，内部花括号与伪声明不会登记。
- **PowerShell 依赖边**：`using module ./X.psm1`、`Import-Module ./X` 与
  dot-source（`. ./X.ps1`）相对引用脚本解析，尝试原路径、`.ps1`/`.psm1`/
  `.psd1` 后缀与 `Foo/Foo.psm1` 模块目录形式；纯模块名（`Pester`）与
  越出项目的路径不建边。
- **测试**：638 例在 LANG=en 与 LANG=zh 下全通过；新增覆盖函数/filter/
  类/方法/构造器、作用域可见性、`hidden` 成员、注释与 here-string 屏蔽
  及三种引用形式。

## [0.217.0] - 2026-11-28

- **Groovy 支持（第 30 种语言）**：`.groovy` 提取顶层 `class`/`interface`/
  `trait`/`enum` 容器与第一层方法（容忍注解与 `public`/`private`/`static`/
  `final`/`abstract`/`synchronized` 修饰符），以及 Gradle/Jenkinsfile 风格
  的顶层 `def` 脚本方法；`private`/`protected` 成员标记为非导出，控制流
  调用不会被误识别为方法。
- **Groovy 导入**：`import a.b.C` 经与 Java 源码共享的点分模块路径解析，
  Groovy 可导入 Java 类（反之亦然）；`import static a.b.C.member` 去掉
  末段成员，边落到定义文件。`//`、`/* … */` 注释与单/双/三引号字符串
  （含插值文本）在两种提取前统一屏蔽，内部花括号与调用不破坏范围、也不
  登记符号。
- **测试**：635 例在 LANG=en 与 LANG=zh 下全通过；新增覆盖类/trait/方法/
  脚本函数、可见性、屏蔽与两种 import 形式，含 Groovy→Java 点分解析。

## [0.216.0] - 2026-11-28

- **索引规模/性能回归守卫**：每次测试都会索引一个 300 文件的合成
  TypeScript 仓库，断言 `stats.files`、符号数下限与 `stats.edges`，并设置
  宽松的 5 秒上限。提取器回归导致符号静默丢失、导入边缺失或意外二次方
  路径时会立即让 CI 失败，而不是留到后续才暴露。
- **测试**：632 例在 LANG=en 与 LANG=zh 下全通过；守卫本地约增加 35ms，
  阈值远高于实际耗时以避免慢机器抖动。

## [0.215.0] - 2026-11-28

- **Terraform/HCL 支持（第 29 种语言）**：`.tf` 提取 `resource`/`data`
  块（`type.name`）、`module`/`provider`/`terraform` 块与 `variable`/
  `output`/`locals`。块标签从字符串原文读取、范围用掩码视图配平，字符串
  内花括号不破坏配平；嵌套块（`lifecycle`/`dynamic`/`required_providers`）
  不登记。`source = "./modules/x"` 解析到该目录的 `main.tf`（否则字典序
  首个 `.tf`），registry/git 源不建边。`.terraform.lock.hcl` 提供 provider
  名与 Terraform 技术映射（AWS/Google Cloud/Azure/Kubernetes/Helm 等）。
  Prompt 围栏与面板语言筛选识别 `hcl`。
- **测试**：631 例在 LANG=en 与 LANG=zh 下全通过；新增覆盖块种类与范围、
  嵌套块排除、模块源提取/解析、外部排除与 lock 文件 provider 元数据。

## [0.214.0] - 2026-11-28

- **Clojure 支持（第 28 种语言）**：`.clj`/`.cljs`/`.cljc` 提取 `ns`
  （class）、`defn`/`defn-`/`defmacro`/`defmulti`/`defmethod`（function）、
  `def`/`defonce`（variable）与 `defrecord`/`deftype`/`defprotocol`/
  `definterface`（class）。`^:private` 与 `defn-` 标记非导出；`;` 注释与
  字符串屏蔽，`(comment …)` 整体跳过，每个形式范围按括号配平。
  `(:require …)`/`(:use …)` 命名空间经每个 `src/`/`test/` 根解析，同类
  扩展优先（`.clj`/`.cljc`/`.cljs`），外部命名空间不建边。`deps.edn`
  `:deps` 与 `project.clj` `:dependencies` 提供坐标（版本映射不参与
  解析）、项目名/版本与 Clojure 技术映射。Prompt 围栏与面板语言筛选
  识别 `clojure`。
- **测试**：627 例在 LANG=en 与 LANG=zh 下全通过；新增覆盖形式种类与
  括号范围、`defn-`/`^:private` 可见性、`(comment …)` 跳过、require
  提取、同类扩展解析、外部排除与 deps.edn/project.clj 元数据。

## [0.213.0] - 2026-11-28

- **Solidity 支持（第 27 种语言）**：`.sol` 提取 `contract`/`library`/
  `interface`（含 `abstract contract`）容器，成员 `function`/
  `constructor`/`receive`/`fallback`/`modifier`/`event`/`error`/`struct`/
  `enum`/自定义值类型（`parent` 归属），以及文件级函数/类型。
  `private`/`internal` 成员非导出；注释与字符串屏蔽；容器与成员范围
  按花括号配平（以 `;` 结尾的声明记为单行）。`import "./X.sol"`（含
  `import {A} from` 与 `import * as X from`）按引用文件相对路径解析并
  补 `.sol`，外部路径不建边。`foundry.toml` 标记 Foundry 工具链。
  Prompt 围栏与面板语言筛选识别 `solidity`。
- **测试**：623 例在 LANG=en 与 LANG=zh 下全通过；新增覆盖容器/成员
  种类、归属与范围、`internal` 可见性、注释屏蔽、import 变体、相对
  解析、外部排除与 foundry 识别。

## [0.212.0] - 2026-11-28

- **OCaml 同名模块近邻解析**：`buildOcamlModules` 现在保留每个模块名的
  全部候选（`.ml` 先于 `.mli`，再字典序），`resolveOcamlSpecifier`
  选择与引用文件共享目录最深的候选。多库仓库中的同名模块，
  `open`/`include`/`module M = Foo` 会落到同库文件，而不是全局字典序
  的第一个；外部模块仍返回 null。
- **测试**：620 例在 LANG=en 与 LANG=zh 下全通过；`lib/a/foo.ml` 与
  `lib/b/foo.ml` 夹具验证各自引用方连到最近模块。

## [0.211.0] - 2026-11-28

- **跨语言测试路径**：受影响测试路由新增 Erlang `*_SUITE.erl`
  （common_test）与 `*_tests.erl`（eunit）、R testthat `test-*.R`
  （大小写）与 Julia `runtests.jl`，与既有测试目录、`*.test.*`/
  `*.spec.*`、`test_*`/`*_test.*`、`*_spec.rb` 及 JVM/C#/Swift 命名
  并列；`suite.erl`、`api.R`、`core.jl` 等近似形态仍不误判。
- **测试**：619 例在 LANG=en 与 LANG=zh 下全通过；启发式夹具覆盖三种
  新约定与近似负例。

## [0.210.0] - 2026-11-28

- **语言接入完整性守卫**：`test/docs-consistency.test.js` 遍历
  `SYMBOL_LANGUAGES` 的每种语言，缺少 Prompt 围栏（`fenceLang`）或面板
  `LANGUAGE_LABELS` 条目即失败。给 `src/schema.js` 增加扩展名不再可能
  只接入一半。`fenceLang` 为守卫导出，Prompt 输出不变。
- **测试**：619 例在 LANG=en 与 LANG=zh 下全通过；新增用例覆盖全部
  28 种符号语言（26 种语言 + Vue/Svelte SFC）的围栏与面板标签。

## [0.209.0] - 2026-11-28

- **Erlang 支持（第 26 种语言）**：`.erl`/`.hrl` 提取 `-module`、
  `-record`、`-type`/`-opaque`、`-define` 宏与顶层函数（多子句、`when`
  守卫、跨行签名）。`-export([f/1, …])` 决定可见性（默认私有；同名不同
  arity 合并为一个符号），`%` 注释、字符串、引号原子与 `$x` 字符字面量
  先屏蔽。`-include("…")` 经引用文件目录与每个 `src/`/`include/` 根
  解析，`-include_lib("app/…")` 还会尝试剥离应用名前缀的路径；外部头
  文件不建边。`rebar.config` 的 `{deps, …}` 提供依赖计数与 rebar 技术
  映射。Prompt 围栏与面板语言筛选识别 `erlang`。
- **测试**：618 例在 LANG=en 与 LANG=zh 下全通过；新增覆盖符号种类、
  多子句范围、导出可见性、注释/字符串屏蔽、include/include_lib 提取、
  rebar 依赖，以及根解析与应用名前缀剥离的索引端到端夹具。

## [0.208.0] - 2026-11-28

- **Haskell 导出列表可见性**：`module M (a, B(..), (<+>)) where` 的导出
  列表现在决定 `exported`。未列出的顶层符号标记为非导出（检索排序优先
  导出符号，未使用导出审计会跳过它们），`module X` 重导出忽略，支持
  操作符导出与多行列表，类方法跟随其类的可见性。无导出列表的模块保持
  全部公开。`INDEX_PARSER_VERSION` 提升到 9，旧索引会重新解析 Haskell
  文件。
- **测试**：614 例在 LANG=en 与 LANG=zh 下全通过；夹具覆盖列表内/外
  顶层符号、多行列表（操作符与模块重导出）与无列表的公开默认。

## [0.207.0] - 2026-11-28

- **嵌套清单读取上限**：嵌套 `pubspec.yaml` 最多读取 30 个
  （Dart/Flutter monorepo），嵌套 `dune-project` 最多 20 个
  （OCaml monorepo），与 mix/gleam/zig/composer/opam/cabal/cargo 清单的
  既有上限一致。选择按遍历顺序保持确定性，根清单不受影响，异常目录树
  不会触发无界清单读取。
- **测试**：612 例在 LANG=en 与 LANG=zh 下全通过；夹具构造 35 个 Dart
  包与 25 个 OCaml 项目，通过计数 fs 验证两个上限。

## [0.206.0] - 2026-11-28

- **Haskell `hs-source-dirs`**：解析 cabal 的 `hs-source-dirs:` 声明
  （逗号列表与缩进续行，按 library/executable stanza），并入 Haskell
  模块搜索根，与 `src`/`app`/`lib`/`test` 常规目录及项目根共同参与解析。
  使用 `source/`、`library/` 等自定义布局的项目现在也能建立 `import` 边；
  路径按深度、字典序排序且相对清单目录，保持确定性。
- **测试**：611 例在 LANG=en 与 LANG=zh 下全通过；夹具覆盖 cabal 声明的
  `source/` 库目录与跨行 `app` 源码目录，验证跨目录导入边。

## [0.205.0] - 2026-11-28

- **Rust workspace crate 解析**：嵌套 `Cargo.toml`（上限 20）把
  `[package] name` 映射到 crate 根目录，并按 Cargo 规则把 `-` 归一为
  Rust 代码中的 `_`；`path` 依赖补全未声明 name 的成员。
  `use other_crate::module` 解析到该 crate 的 `src/` 子模块，并回退
  `lib.rs`/`main.rs` 入口（根 crate 的顶层 `lib.rs` 也在回退范围内），
  跨 crate workspace 引用形成真实依赖边。外部 crate 仍不建边，根
  `Cargo.toml` 继续驱动 cargo 技术栈识别。
- **测试**：610 例在 LANG=en 与 LANG=zh 下全通过；夹具覆盖
  `core-lib` → `core_lib` 归一、路径依赖登记、跨 crate 子模块解析与
  入口文件回退。

## [0.204.0] - 2026-11-28

- **Haskell 类方法与多行签名**：`class … where` 体现在按方法层缩进登记
  方法签名（`parent` 归属类；默认方法体与嵌套 `where` 绑定不登记），
  顶层与类方法签名都允许名称与 `::` 分行（`foo` 一行、`::` 下一行）。
  方法按类作用域作为合并键，类方法与同名顶层函数不再合并为一个符号。
  `INDEX_PARSER_VERSION` 提升到 8，旧索引会重新解析 Haskell 文件。
- **测试**：609 例在 LANG=en 与 LANG=zh 下全通过；夹具覆盖类方法归属、
  类/顶层多行签名与定义范围。

## [0.203.0] - 2026-11-28

- **Haskell 支持（第 25 种语言）**：`.hs`/`.lhs` 提取 `module` 声明
  （范围至文件尾）、`data`/`newtype`（含 `data family`）、`type`/
  `type family`、`class`、`pattern` 同义词、顶层值签名（`name ::`）与
  定义（含中缀操作符定义——登记操作符本身而非首个操作数），签名与实现
  合并为一个跨两者的符号。`--` 注释、可嵌套 `{- … -}` 块注释（含
  pragma）、字符串与字符字面量屏蔽；缩进 `where`/`let` 体不登记。
  `import [qualified] [safe] ["pkg"] Module` 按 GHC 模块路径在每个
  `src/`/`app/`/`lib/`/`test/` 源根下解析（`.hs` 后 `.lhs`），外部包
  不建边。`*.cabal` 清单提供包名、版本与跨行 `build-depends` 依赖及
  Haskell 技术映射（嵌套清单上限 20）。Prompt 围栏与面板语言筛选识别
  `haskell`。
- **测试**：608 例在 LANG=en 与 LANG=zh 下全通过；新增覆盖符号种类与
  范围（module/文件尾、data/newtype/type/class、签名+定义合并、中缀
  操作符、注释/字符串屏蔽）、import 变体（qualified/package/hiding）、
  cabal 元数据与跨行 `build-depends`，以及 `src`/`app` 源根解析与外部包
  排除的索引端到端夹具。

## [0.202.0] - 2026-11-28

- **OCaml `and` 续接与原始字符串**：`let rec f … and g …` 现在逐个登记
  互递归函数，`type a = … and b = …` 逐个登记续接类型，行号与范围口径
  与主定义一致。`{|…|}` 与 `{id|…|id}` 原始字符串跨行屏蔽（保留起止
  定界符用于范围测量），内部 `(* … *)` 或 `let` 文本不再遮蔽后续声明。
  缩进判定改为只看行首空白，修复掩码体以空格结尾的顶层行被误跳过。
  `INDEX_PARSER_VERSION` 提升到 7，旧索引会重新解析 OCaml 文件。
- **测试**：604 例在 LANG=en 与 LANG=zh 下全通过；夹具覆盖互递归函数、
  续接类型、单行/跨行原始字符串、内部注释标记与后续声明行号。

## [0.201.0] - 2026-11-28

- **OCaml 支持（第 24 种语言）**：`.ml`/`.mli` 提取顶层 `let`/`let rec`
  （含 `let%ppx`、属性，运算符定义除外）函数、`type` 容器与别名
  （参数化名称取末尾标识符）、`module`/`module type`、`class`/`class type`、
  `exception` 与 `val`/`external` 签名。可嵌套 `(* … *)` 注释与字符串先
  屏蔽，缩进体内部不登记，`struct`/`sig`/`object` 范围按配对 `end` 结束。
  `open`/`include`/`open!`/`module M = Foo` 经"文件名→模块名"映射解析
  （`.ml` 优先于 `.mli`，`Foo.Bar` 归到 `foo.ml`），外部库不建边。
  `dune-project` 提供项目名/版本，`*.opam` 提供版本与 `depends` 依赖及
  OCaml 技术映射（嵌套清单上限 20）。Prompt 围栏与面板语言筛选识别
  `ocaml`。
- **测试**：603 例在 LANG=en 与 LANG=zh 下全通过；新增覆盖符号种类与
  范围（含 `end` 配平的模块/类与 `_` 私有）、注释/字符串屏蔽、
  `open`/`include`/别名提取、dune/opam 元数据，以及模块映射解析与
  `.ml` 优先的索引端到端夹具。

## [0.200.0] - 2026-11-28

- **Nim `type` 块成员**：`type` 单独成段（Nim 模块最常见的多类型写法）时，
  每个缩进的 `Name* = object`/`enum`/`ref object`/`tuple`/别名定义各自
  登记为类符号。成员拥有独立缩进范围（字段与下一个成员界定边界），
  `*` 后缀决定导出标记，字段行（`name*: string`）与枚举值行
  （`red, green`）不会误登记。此前整个段落在 `type` 关键字后被跳过，
  常见 Nim 领域类型对符号检索不可见。`INDEX_PARSER_VERSION` 提升到 6，
  旧索引会重新解析 Nim 文件。
- **测试**：598 例在 LANG=en 与 LANG=zh 下全通过；夹具覆盖导出/私有
  `type` 块成员、逐成员范围、字段与枚举值排除，以及后续例程行号。

## [0.199.0] - 2026-11-28

- **Nim 支持（第 23 种语言）**：`.nim`/`.nims` 提取 `proc`/`func`/
  `method`/`iterator`/`template`/`macro`/`converter`、`type Name = …`
  容器与顶层 `const`/`let`/`var`；`*` 后缀标记模块导出，缩进体内部跳过
  （嵌套例程不浮出），多行签名先定位再计算体范围。`#` 行注释、可嵌套
  `#[ … ]#` 块注释与字符串（含三引号）先屏蔽。`import`/`from … import`/
  `include`/`export` 经引用文件目录、每个 `src/` 根与项目根解析到
  `<module>.nim`/`.nims`；`std/` 与外部包不建边。`*.nimble` 清单提供项目名
  （文件名）、版本与 `requires` 去重依赖及 Nim 技术映射。Prompt 围栏与
  面板语言筛选识别 `nim`。
- **测试**：597 例在 LANG=en 与 LANG=zh 下全通过；新增覆盖全部例程形态、
  缩进范围、多行签名、`*` 导出、注释/块注释/字符串屏蔽、嵌套例程排除、
  import/from/include 与相对路径、`.nimble` 依赖过滤，以及 `src/` 根与
  `../` 解析的索引端到端夹具。

## [0.198.0] - 2026-11-28

- **Julia 宏修饰声明**：`@kwdef struct` / `Base.@kwdef mutable struct` 识别
  为类符号且块范围正确（宏前缀不再隐藏 struct 或破坏配平），
  `@enum Color red green` 登记枚举类型与枚举值（枚举值为非导出变量）。
  `INDEX_PARSER_VERSION` 提升到 5，旧索引会重新解析 Julia 文件。
- **测试**：593 例在 LANG=en 与 LANG=zh 下全通过；夹具覆盖宏前缀 struct
  （含模块限定宏）、枚举类型/值、导出过滤与块范围。

## [0.197.0] - 2026-11-28

- **R S4 声明**：`setGeneric("name", …)` 登记为函数符号（经 `NAMESPACE`
  导出），`setMethod("name", "Class", …)` / `setMethod("name",
  signature("Class"), …)` 登记为方法并以签名类为 `parent`，
  `setRefClass("Name", …)` 与 `setClass`/`R6Class` 一样登记为类。方法即使
  泛型被导出也保持 `exported: false`，与 R 的导出粒度一致。
  `INDEX_PARSER_VERSION` 提升到 4，旧索引会重新解析 R 文件。
- **测试**：592 例在 LANG=en 与 LANG=zh 下全通过；新增覆盖泛型/方法种类与
  parent（字符串与 `signature()` 两种签名）、`setRefClass` 类、
  NAMESPACE 驱动的导出与方法不导出。

## [0.196.0] - 2026-11-28

- **Julia 支持（第 22 种语言）**：`.jl` 提取 `module`/`baremodule`、
  `struct`/`mutable struct`、`abstract type`/`primitive type`、
  `function name(...)`（`Type.method` 归为 method + parent）、短函数
  `name(args) = expr`、`macro` 与顶层 `const`；函数/结构体/宏体内部跳过，
  嵌套定义不会浮出。`#` 行注释、可嵌套 `#= … =#` 块注释、跨行字符串与
  三引号字符串在配平前屏蔽，`a[end]`/`x.end` 不会关闭块。含 `module` 的
  文件以 `export`（逗号分隔、支持续行）作为导出证据，无 module 的脚本
  全部可见。`include("path")` 相对引用文件解析（缺省补 `.jl`），动态
  参数不建边。`Project.toml` 提供包名、版本与 `[deps]`/`[extras]` 去重
  依赖及 Julia 技术映射。Prompt 围栏与面板语言筛选识别 `julia`。
- **测试**：590 例在 LANG=en 与 LANG=zh 下全通过；新增覆盖全部声明形态、
  块范围、`Type.method` 归属、export 过滤、注释/块注释/三引号屏蔽、嵌套
  定义排除、`include` 变体与动态参数跳过、`Project.toml` 依赖去重，以及
  文件相对/`../` 解析的索引端到端夹具。

## [0.195.0] - 2026-11-28

- **R6/S4 方法符号**：`R6Class(...)` / `setClass(...)` 内声明的方法
  （`initialize = function(...)`，含单行表达式体）现在登记为 `method`
  符号并以所属类为 `parent`，不再整体跳过；方法体不参与顶层扫描，局部
  赋值不会被误判为函数；方法 `exported: false`（需经类访问）。符号检索
  因此可以按名称找到 R6 方法。`INDEX_PARSER_VERSION` 提升到 3，旧索引会
  重新解析 R 文件，而不是复用缺少方法符号的缓存。
- **测试**：586 例在 LANG=en 与 LANG=zh 下全通过；R 符号夹具新增方法
  归属、单行方法范围、`exported: false` 与第二个方法后的类范围断言。

## [0.194.0] - 2026-11-28

- **R `NAMESPACE` 导出**：解析根清单，让 R 包符号的 `exported` 来自清单
  证据而不再只靠 `.` 前缀约定。`export(...)`、`exportClasses(...)`、
  `exportMethods(...)` 与 `S3method(generic, class[, method])`（导出
  `generic.class`）在清单读取后应用到所有 R 文件；`exportPattern(...)`
  无法静态展开，回退到约定推断，避免把所有符号标成未导出。
- **测试**：586 例在 LANG=en 与 LANG=zh 下全通过；R 索引夹具覆盖导出/
  未导出函数、`.` 私有名、S3 方法、R6 类与跨文件传播，并新增
  `exportPattern` 回退夹具。

## [0.193.0] - 2026-11-28

- **status 展示解析器版本**：`repowiki-status` 返回 `index.parserVersion`，
  在 `Index:` 行展示，并在缓存索引由不同提取器版本生成时告警。用户在执行
  重建前就能知道“下次会全量重解析、新语言支持为何还没生效”，无需从文件
  计数变化反推。
- **测试**：585 例在 LANG=en 与 LANG=zh 下全通过；`parserVersion: 1`
  夹具固定结构化字段、告警与渲染文本。

## [0.192.0] - 2026-11-28

- **R 支持（第 21 种语言）**：`.R`/`.r` 提取 `name <- function(...)` /
  `name = function(...)`（含 `<<-`）函数符号，支持跨行签名、`{` 写在下一行
  与单行表达式体；`setClass("Name", …)` / `R6Class("Name", …)` 登记为类，
  类调用内部跳过（R6 方法不会误判为顶层函数），函数体内嵌套函数不登记，
  `.` 前缀按 R 约定标记私有；注释与字符串内容在匹配前屏蔽。
  `source("path")` / `sys.source("path")` 先按文件目录、再按项目根解析，
  尝试 `.R`/`.r`，动态参数不建边。`DESCRIPTION`（DCF）提供包名、版本与
  `Depends`/`Imports`/`Suggests`/`LinkingTo` 去重依赖（剔除 `R` 与版本
  约束）。`.bats` 文件并入 Shell 索引。Prompt 围栏与面板语言筛选识别 `r`。
- **测试**：584 例在 LANG=en 与 LANG=zh 下全通过；新增覆盖函数写法与范围、
  单行体、分行 `{`、`.` 私有命名、R6 方法排除、注释/字符串屏蔽、`source`
  变体与动态参数跳过、DCF 续行与依赖去重，以及项目根/`../` 解析与
  `DESCRIPTION` 元数据的索引端到端夹具。

## [0.191.0] - 2026-11-28

- **Shell 支持（第 20 种语言）**：`.sh`/`.bash`/`.zsh` 提取三种函数写法
  （`function foo`、`function foo()`、`foo() {`，含 `{` 写在下一行）与显式
  公开变量（`export`/`readonly`/`declare`/`typeset` 带赋值）；普通赋值与
  `local` 不登记，避免脚本临时变量淹没符号表。`#` 注释、引号字符串（含
  跨行）与 heredoc 内容在花括号配平前屏蔽；`${…}` 参数扩展整体跳过，
  单个扩展不会提前结束函数块。`source path` / `. path` 先按脚本目录、
  再按项目根解析，尝试原路径与 `.sh`/`.bash`；动态参数（变量、命令替换、
  通配符）不建边。Prompt 围栏与面板语言筛选识别 `shell`。
- **测试**：580 例在 LANG=en 与 LANG=zh 下全通过；新增覆盖三种函数写法、
  分行 `{`、单行函数体、显式变量过滤、注释/heredoc 屏蔽、`source`/点命令
  与动态参数跳过，以及脚本目录/项目根/`../` 解析的索引端到端夹具。

## [0.190.0] - 2026-11-28

- **修复升级后的陈旧解析缓存**：`INDEX_PARSER_VERSION` 自 v0.117 起一直是
  1，而提取器此后新增了 15+ 种语言并修复多处解析（Zig 公开再导出、Gleam
  跨行导入、Dart/PHP/Ruby/Swift/Scala 等）。旧版本建立的索引会一直复用
  内容未变文件的陈旧 `symbols`/`imports`，使新语言支持对已有项目不可见。
  版本号提升为 2：升级后首次重建会重解析全部文件（`changed` = 文件数、
  `reused` = 0），随后恢复正常增量复用。
- **测试**：577 例在 LANG=en 与 LANG=zh 下全通过；增量缓存夹具改为显式
  传入旧版 `parserVersion`（`INDEX_PARSER_VERSION - 1`），更贴近真实升级
  场景并固定“先全量重解析、再恢复复用”的行为。

## [0.189.0] - 2026-11-28

- **Zig 公开再导出**：`pub const x = @import("x.zig")` 现在登记为导出变量
  符号，模块门面（转发子模块）可被符号检索与符号级影响分析发现；私有
  别名（`const std = @import("std")`、`const Self = @This()`、`@cImport`）
  仍不进入符号表，保持逐文件导入无噪声。
- **测试**：577 例在 LANG=en 与 LANG=zh 下全通过；Zig 符号夹具新增再导出
  符号（种类/导出/行号）与私有别名排除断言。

## [0.188.0] - 2026-11-28

- **Zig monorepo**：嵌套 `apps/*/build.zig.zon`（上限 20，根清单不受限）
  的直接 `dependencies` 键计入 `dependencyCounts.zig`，项目名/版本仍只取
  根清单。zon 的依赖键是用户自定义别名，因此只计数、不从键名推断技术名，
  避免误判；嵌套清单沿既有有界读取管线按遍历顺序选定，输出保持确定。
- **测试**：577 例在 LANG=en 与 LANG=zh 下全通过；新增嵌套
  `apps/tool/build.zig.zon` 依赖累加、根元数据优先与“不映射技术名”断言。

## [0.187.0] - 2026-11-28

- **Gleam monorepo 与跨行导入**：嵌套 `apps/*/gleam.toml`（上限 20，
  根清单不受限）的依赖计数与技术栈并入项目技术栈，项目名/版本仍只取
  根清单；跨行未限定导入（`import my_app/{\n  type User,\n  User as U,\n}`）
  在解析前拼接到闭合 `}`（上限 50 行），`imported` 符号完整，符号级
  影响证据不再受代码格式化影响。
- **测试**：576 例在 LANG=en 与 LANG=zh 下全通过；新增跨行导入拼接与
  `apps/web/gleam.toml` 夹具，验证依赖累加、根清单元数据优先与子包技术
  栈来源可追溯。

## [0.186.0] - 2026-11-28

- **status 结构化 Wiki 陈旧原因**：`repowiki-status` 输出
  `wiki.staleReasons`（`cards`/`graph`/`memory`，值域与顺序同
  `verify:wiki`）并在 `Wiki:` 行展示。页面级计数为 0 时不再掩盖依赖图或
  已采信记忆导致的陈旧，JSON/CI 消费方可直接决定刷新方式；原告警不变。
- **测试**：574 例在 LANG=en 与 LANG=zh 下全通过；图陈旧与记忆陈旧夹具
  新增原因数组与渲染标注断言。

## [0.185.0] - 2026-11-28

- **Gleam 支持（第 19 种语言）**：`.gleam` 提取 `type`/`opaque type`/
  `external type` 容器、`type Name = …` 别名（kind `type`）、`fn`/
  `external fn`（跨行签名与单行块体）与顶层 `const`，`pub` 决定导出；
  注释（`//`、`////`）与字符串内容（含跨行字符串）在花括号配平前屏蔽，
  函数体内的 `let`/匿名函数不登记。`import package/module`（含 `as`
  别名与 `.{type Foo, Foo as F}` 未限定导入）经每个 `src/`/`test/` 源根
  与项目根解析到 `<module>.gleam`，`gleam/io` 等外部包不建边；
  `gleam.toml` 提供项目名、版本与 `[dependencies]`/`[dev-dependencies]`
  的去重依赖名，Wisp/Lustre/Mist/gleam_http 等框架技术保留清单来源。
  Prompt 围栏与面板语言筛选识别 `gleam`。
- **测试**：574 例在 LANG=en 与 LANG=zh 下全通过；新增用例覆盖容器/别名
  范围、opaque/external 形态、`external fn` 单行符号、跨行签名、字符串/
  注释屏蔽、`let` 排除、import 别名与未限定导入去重、`gleam.toml` 分段
  计数，以及索引端到端夹具（`src/`、`test/` 与项目根解析，外部包不建边）。

## [0.184.0] - 2026-11-28

- **status 结构化不可信索引计数**：`repowiki-status` 在净化过被篡改索引时
  返回 `index.untrusted`（`files`、`edges`），并在 `Index:` 行内联展示
  丢弃数量；原告警保留，纯文本消费方不受影响，JSON/CI 消费方无需再解析
  告警文案。索引中的原始路径仍不回显。
- **测试**：570 例在 LANG=en 与 LANG=zh 下全通过；越界路径夹具新增对
  结构化计数与渲染行的断言。

## [0.183.0] - 2026-11-28

- **Zig 支持（第 18 种语言）**：`.zig` 提取容器类型（`const Foo =
  struct/enum/union/opaque`，含 `pub`/`extern`/`packed` 与 `union(enum)`）、
  顶层 `fn`/`extern fn`/`export fn`（原型与函数体）、具名 `test "…"` 块
  以及顶层常量/变量；容器成员以所属类型为 `parent`，且只在容器体一层
  识别，函数体内局部量不登记。`@import`/`@cImport`/`@This` 绑定是模块
  别名而非业务符号，跳过；`//`/`///`/`//!` 注释与 `\\` 多行字符串在块
  配平前屏蔽。`@import("x.zig")` 相对引用文件所在目录解析（归一并限制
  在项目内），`std`/`builtin`/`root` 与构建注入的模块名不建边。
  `build.zig.zon` 提供项目名、版本与 `dependencies` 直接子键计数（兼容
  枚举字面量与字符串两种 name）。Prompt 围栏与面板语言筛选识别 `zig`。
- **测试**：570 例在 LANG=en 与 LANG=zh 下全通过；新增用例覆盖容器/
  成员归属、单行块范围、`extern` 原型、注释与多行字符串屏蔽、字符串内
  伪 `@import`、`build.zig.zon` 依赖计数，以及索引端到端夹具（同目录、
  子目录、`../` 相对解析，外部模块不建边）。

## [0.182.0] - 2026-11-28

- **Lua 支持（第 17 种语言）**：`.lua` 提取模块表变量（`local M = {}`）、
  `function name` / `local function name`、`M.foo` / `M:foo` 方法（归一为
  `foo` 方法 + parent `M`）与 `M.foo = function` 赋值；块范围按
  `function/if/for/while/do/repeat … end/until` 配平，并屏蔽 `--` 行注释、
  `--[[ ]]` 块注释与 `[[ ]]` 长字符串。`require("my.mod")` /
  `require 'mod'` 经每个 `lua/` 目录（Neovim 插件布局）与项目根解析到
  `<mod>.lua` 或 `<mod>/init.lua`，外部模块不建边。Prompt 围栏与面板语言
  筛选识别 `lua`。
- **测试**：565 例在 LANG=en 与 LANG=zh 下全通过；新增用例覆盖嵌套
  `if`/`for` 与长字符串屏蔽下的块范围、`M:method` 归一、注释掉的
  require，以及索引端到端夹具（`lua/` 根、点分模块名、`init.lua`，
  外部 `require("socket")` 不建边）；“不支持语言”夹具改用 Fortran。

## [0.181.0] - 2026-11-28

- **清单文件有界并发读取**：配置清单（`package.json`、`tsconfig*`、
  `go.mod`、`CMakeLists.txt`、`composer.json`、`mix.exs` 等）先按遍历
  顺序与既有分类上限选定，再以最多 8 路并发读取并按选择顺序装配。
  远程 `ctx.fs` 不再为每个清单逐个支付往返，而截断判定、`manifestTexts`
  键顺序与全部派生结果与串行版本完全一致。
- **文档**：修正兼容矩阵中“Hatch `packages` 未解析”的过期说明（v0.84.0
  起已支持），并补充 Elixir 轻量解析边界（do/end 范围、动态模块名、
  `defimpl`/`defprotocol` 结构符号）。
- **测试**：562 例在 LANG=en 与 LANG=zh 下全通过；12 个嵌套
  `tsconfig.json` 的延迟读取夹具证明清单读取并发发生（峰值 > 1 且 ≤ 8），
  且 files/edges/技术栈与串行构建完全一致。

## [0.180.0] - 2026-11-28

- **深层 Markdown 标题可渲染**：面板渲染器现在识别 `####` 至 `######`
  （此前只支持 `#`–`###`），保持页面 h1 由外层承担并钳制到 `h6`，模型写的
  子小节不再以字面 `####` 段落出现；深层标题同样带锚点 id，段落中断规则
  也跟随扩展后的标题范围。
- **可访问性**：表头单元格带 `scope="col"`，屏幕阅读器能把数据单元格与
  列关联。
- **测试**：561 例在 LANG=en 与 LANG=zh 下全通过；客户端夹具卡片新增
  `####` 小节，DOM 用例断言 `h5` 节点、锚点 id 与表头 `scope` 属性。

## [0.179.0] - 2026-11-28

- **Elixir `.exs` 文件进入索引**：测试文件（`test/**/*_test.exs`）、脚本与
  `config/*.exs` 现在参与符号索引，测试文件里的 `alias`/`use` 也会产生
  依赖边，`repowiki-impact` 因此能把 Elixir 测试列入受影响测试
  （`test/` 路径与 `*_test.exs` 已有测试启发式）。根 `mix.exs` 仍按清单
  处理，不会被重复计入源码。
- **测试**：561 例在 LANG=en 与 LANG=zh 下全通过；Elixir 夹具新增
  `test/my_app/accounts_test.exs`（断言其到源模块的 alias 边、elixir 文件
  数为 8、外部 `ExUnit.Case` 不建边），测试路径启发式也固定 Elixir 测试
  路径识别。

## [0.178.0] - 2026-11-28

- **Elixir umbrella 依赖聚合**：嵌套 `apps/*/mix.exs`（单次最多 20 个）
  的 Hex 依赖现在计入 `dependencyCounts.mix` 与技术栈识别，每条技术记录
  保留来源清单。项目名仍取根 `mix.exs`——依赖都在各 app 里的 umbrella
  不再显示 `mix: 0`、也不会丢失 Phoenix/Ecto/Plug。
- **测试**：561 例在 LANG=en 与 LANG=zh 下全通过；Elixir 索引夹具新增
  两个子 app 清单，断言合并后的 mix 计数（5）、Plug 来源
  `apps/web/mix.exs`、Oban 来源 `apps/api/mix.exs`，以及项目名仍取根清单。

## [0.177.0] - 2026-11-28

- **Elixir 支持（第 16 种语言）**：`.ex` 文件提取 `defmodule`（嵌套
  `defmodule Inner` 记录完整 `Outer.Inner`）、`def`/`defp`、
  `defmacro(p)`、`defguard(p)` 与 `defdelegate`，范围按 do/end 配平，
  支持 `do:` 单行、多行签名与私有可见性。`alias` / `import` / `require` /
  `use` 解析到声明该模块的文件（含 `alias MyApp.{A, B}` 与 `as:` 别名），
  Phoenix umbrella、嵌套模块与单文件多模块都有真实依赖边；外部模块
  （`Logger`、`Ecto` 等）不建边。`mix.exs` 提供应用名、依赖计数与 Hex
  技术名（Phoenix/Ecto/Plug/Oban 等）。Prompt 围栏与面板语言筛选识别
  `elixir`。
- **测试**：561 例在 LANG=en 与 LANG=zh 下全通过；新增符号用例覆盖
  模块/函数/宏/guard/delegate、嵌套全名、多行函数头与 `do:` 单行；
  依赖夹具覆盖分组/重命名 alias；索引端到端夹具断言 alias/import 行号、
  umbrella 布局、嵌套模块解析、外部包排除与 `mix` 技术栈计数。

## [0.176.0] - 2026-11-28

- **Wiki 新鲜度覆盖依赖图**：Wiki 清单新增 `graphDigest`（索引文件集合 +
  依赖边）。生成侧的增量短路要求它一致，因此只影响解析的变化——新增
  `tsconfig` 别名、composer PSR-4 映射、`go.mod` module 路径、pubspec
  包名，或无卡片文件的新增/删除——都会重新合成，而不是把架构页静默留在
  过期状态。`verify:wiki` 报告 `wiki/stale-graph` 与
  `staleReasons: ['graph']`，`repowiki-status` 给出告警，面板把结构不匹配
  并入既有“Wiki 落后”提示（用已加载的 `index.json` 计算）。旧清单没有
  `graphDigest` 时保持原有卡片/记忆检查，下次生成写入新字段。
- **测试**：558 例在 LANG=en 与 LANG=zh 下全通过；新增用例覆盖签名
  （顺序无关、非法条目忽略）、索引边变化强制重新生成、门禁 graph 陈旧
  原因与问题码、状态告警，以及仅结构指纹不同时的面板提示。

## [0.175.0] - 2026-11-28

- **中文查询不再被单字误召回**：BM25 检索（`tokenizeQuery`）与面板搜索在
  CJK 连续段长度 ≥2 时只保留双字组，文档侧仍索引单字以保证“图”这类单字
  查询可用。此前“无匹配”会命中所有含“无”的卡片，把真正结果淹没；拉丁
  词不变。
- **测试**：552 例在 LANG=en 与 LANG=zh 下全通过；新增用例固定查询分词
  规则（多字只出双字组、单字保留、拉丁原样），并用 BM25 夹具证明仅含
  “无”的文档不再命中“无匹配”。

## [0.174.0] - 2026-11-28

- **面板渲染器支持 GFM 表格与嵌套列表**：生成的卡片/Wiki 常含 Markdown
  表格与缩进子列表，零依赖渲染器此前会把它们压成段落。现在表格渲染为
  `<table>`（表头/表体单元格、分隔行驱动对齐 `:--`/`:--:`/`--:`、单元格
  内行内格式与 `\|` 转义）；列表按缩进构建树，子列表渲染在父 `<li>`
  内，支持每一层有序/无序混排。不引入新依赖，单元格内链接仍走既有协议
  白名单。
- **测试**：550 例在 LANG=en 与 LANG=zh 下全通过；客户端夹具卡片新增
  两列表格与三层列表，新 DOM 用例断言表格节点、居中对齐、`li > ul`
  嵌套与有序/无序混排。

## [0.173.0] - 2026-11-28

- **目录列举有界预取**：DFS 停留在某个目录时，索引器会按遍历顺序提前
  对后续兄弟目录发起 `listDir`（最多 8 个在途）。条目仍按排序后的 DFS
  顺序消费、预算仍按该顺序计数，结果与串行遍历完全一致——远程 `ctx.fs`
  后端不再为每个目录逐个支付往返延迟。预取 Promise 挂有空 catch，预算
  截断或取消不会产生未处理拒绝。
- **测试**：549 例在 LANG=en 与 LANG=zh 下全通过；延迟 `listDir` 夹具
  证明兄弟目录列举发生重叠（峰值 > 1 且 ≤ 8），同时 files 与 edges 与
  串行构建完全一致。

## [0.172.0] - 2026-11-28

- **快照清单按数据校验，而不是信任其结构**：`repowiki-import` 现在拒绝
  `schemaVersion` 非当前的清单（字段语义可能已变）；显式 `count` 与
  `files.length` 不一致视为损坏；超过 8 MiB 的清单在读取前拒绝，避免异常
  快照把整份文件读入内存。非对象 JSON（数组/标量）报“损坏”，不再被当作
  空清单放过。缺省 `count` 的旧清单仍正常校验，`allowCorrupt` 仍是显式
  逃生口。
- **测试**：548 例在 LANG=en 与 LANG=zh 下全通过；新增用例覆盖未知 schema、
  count 不一致（仍逐文件校验以保留细节）、大小上限、非对象清单，以及
  “导出→篡改 schema→导入被拒且不写资产”的端到端链路。

## [0.171.0] - 2026-11-28

- **索引产物可复现**：目录枚举顺序不再影响结果。`walk` 对每层条目按
  名称字节序排序（不依赖 ICU/区域设置），超过 5,000 文件的仓库在任意
  机器上截断到同一批文件；最终 `files` 按路径、`edges` 按来源/行号/目标
  排序。此前后端返回顺序不同会产出不同的 `index.json`（Git 共享资产出现
  无意义 diff），超预算仓库还可能索引到不同子集。
- **测试**：545 例在 LANG=en 与 LANG=zh 下全通过；新增夹具用反向
  `listDir` 包装器构建同一项目，断言 `files`/`edges`/`modules` 完全一致，
  并校验路径与行号排序本身。

## [0.170.0] - 2026-11-28

- **索引路径按不可信输入处理**：`.dsh-repowiki/index.json` 随 Git 传播，
  精心构造的提交过去可让 `repowiki-context` / `repowiki-extract` /
  `repowiki-impact` 读取项目外文件（如 `../` 或绝对路径）并送入模型。
  现在 `readIndex` 会归一每个 `files[].path`，丢弃绝对/空/越界条目，并
  连带丢弃指向被弃文件的边；丢弃计数与前 5 条原始路径写入 `untrusted`，
  由 `repowiki-status` 以告警呈现。正常索引不受影响（不新增字段），
  `projectRelativePath` 与快照导入共用同一规则。
- **测试**：544 例在 LANG=en 与 LANG=zh 下全通过；新增用例覆盖路径助手
  （上跳/绝对/盘符/空白/非字符串）、索引净化（保留并归一、悬空边清理、
  `untrusted` 计数与路径）与文本告警渲染。

## [0.169.0] - 2026-11-28

- **PHP PSR-4 自动加载解析**：根与嵌套 `composer.json` 的 `autoload` /
  `autoload-dev` `psr-4` 映射（目录可为字符串或数组、支持空前缀兜底）参与
  `use` 解析。命名空间前缀映射到任意目录，不再依赖路径后缀，Symfony/
  Laravel 风格布局（`App\` → `src/`）开始建立真实依赖边；最长前缀优先，
  类名匹配保持大小写不敏感。绝对路径/向上越界目录被忽略，外部包仍不建边；
  Composer 依赖计数仍只统计根清单。
- **默认排除依赖目录**：`vendor/`（Composer 与 Go 的第三方 vendored 代码）
  与 `.dart_tool/`（Dart/Flutter 生成的包配置与构建缓存）不再进入索引，
  避免已安装依赖挤占 5,000 文件预算、把项目自身文件挤出索引。
- **测试**：540 例在 LANG=en 与 LANG=zh 下全通过；新增 PHP 夹具断言最长
  前缀、数组目录、`autoload-dev`、空前缀兜底、嵌套包基准目录与技术栈计数
  不变，另有夹具证明 `vendor/` 与 `.dart_tool/` 被跳过。

## [0.168.0] - 2026-11-28

- **导入不再复制清单外文件**：快照含 `_snapshot.json` 时，`repowiki-import`
  只复制清单登记的相对路径；手工塞进快照目录、或导出后被注入的文本文件
  一律跳过，并计入 `snapshotUnlisted`、在 `snapshotUnlistedPaths`（最多 5
  条）中列出——已校验的快照无法再把额外 Markdown/JSON 带进资产目录。
  无清单的旧快照保持整目录复制；清单路径先归一（反斜杠、`./`），绝对
  路径与向上越界条目在构造过滤集合前丢弃。
- **测试**：538 例在 LANG=en 与 LANG=zh 下全通过；新增 `copyTree` 的
  `only` 过滤（含空清单零复制）与导出→注入→导入端到端用例，断言未登记
  文件既不落盘也不被静默忽略（计数、路径列表与渲染行均校验）。

## [0.167.0] - 2026-11-27

- **Dart 工作区 `package:` 导入**：仓库内任意 pubspec 的包名映射
  `package:<name>/path.dart` 到对应包的 `lib/path.dart`（根包或嵌套
  `packages/*`），Flutter monorepo 的本地包之间开始建立依赖边，而不是
  把全部 `package:` 当外部；同名 pubspec 优先目录更浅者，与 JS 工作区
  规则一致。外部包与 `dart:` 仍不建边。
- **测试**：535 例在 LANG=en 与 LANG=zh 下全通过；Dart 索引夹具新增
  本包与嵌套工作区包的导入，断言两条边、part/import 精确行号与合并后的
  pub 依赖计数。

## [0.166.0] - 2026-11-27

- **Dart 支持（第 15 种语言）**：`.dart` 提取 class/mixin/enum/extension
  （含 extension type）/typedef/构造器（命名构造器为 `Type.name`）/方法/
  getter/setter/顶层函数与变量；`_` 前缀按私有记录。相对
  `import`/`export`/`part` 建立本地依赖边（含同目录裸 `.dart` 与 `show`
  符号），`dart:`/`package:` 保持外部。`pubspec.yaml` 提供项目名与 pub
  依赖计数，Flutter/Provider/Riverpod/Bloc/Dio 等映射为展示名；面板语言
  筛选显示 `Dart`。
- **测试**：535 例在 LANG=en 与 LANG=zh 下全通过；符号、依赖与索引用例
  覆盖构造器/getter/私有成员、相对 `part`/`import` 边、外部包排除与
  pub 技术栈。

## [0.165.0] - 2026-11-27

- **修复大快照导入**：快照校验此前在 500 个文件处停止并判为未通过，
  卡片/Wiki 超过 500 个的仓库无法默认导入。上限提高到 2 万文件，并改为
  8 路有界并发读取，远程工作区不再逐文件累积 RTT；结果仍按清单顺序汇总，
  输出可复现。
- **测试**：532 例在 LANG=en 与 LANG=zh 下全通过；带延迟的文件系统包装器
  断言真实并发且峰值不超过 8，显式低上限断言 `capped`/`verified=false`。

## [0.164.0] - 2026-11-27

- **快照写入回读校验**：`copyTree` 写完后回读比对，只有内容一致才计入
  导出成功；后端截断/写坏进入 `failed` 且不写入快照清单，避免生成一个
  直到导入时才暴露问题的快照。
- **测试**：531 例在 LANG=en 与 LANG=zh 下全通过；截断文件系统包装器
  断言 1 条失败、1 个成功文件，清单只含成功文件。

## [0.163.0] - 2026-11-27

- **带指纹校验的快照**：`repowiki-export` 在快照根写 `_snapshot.json`，
  记录每个复制文件与 sha256-16 内容指纹（取消或有复制失败时标记
  `partial`）；`repowiki-import` 复制前校验清单，指纹不符/缺失/不可读/
  路径非法/部分导出默认拒绝，可用 `allowCorrupt=true` 显式强制。旧快照
  无清单时仍可导入但提示未校验；清单文件本身不会复制进 `.dsh-repowiki/`。
- **测试**：530 例在 LANG=en 与 LANG=zh 下全通过；传输层覆盖指纹条目、
  清单往返与篡改/缺失检测，工具用例覆盖校验通过、篡改拒绝与强制导入。

## [0.162.0] - 2026-11-27

- **忽略规则字符类**：`.gitignore`/`.repowikiignore` 支持 `[abc]`、
  `[a-z]` 与 `[!a-z]`/`[^a-z]`，`*.py[cod]`、`file[0-9].txt` 等常见
  规则开始生效；非法范围与未闭合字符类按字面匹配而不是抛错，含 `/` 的
  字符类按字面处理，避免跨路径段匹配。
- **测试**：527 例在 LANG=en 与 LANG=zh 下全通过；新增正/负字符类、
  目录规则与非法范围降级用例。

## [0.161.0] - 2026-11-27

- **嵌套 `.gitignore` / `.repowikiignore`**：索引遍历时读取子目录规则。
  每条规则只作用于所在目录子树（锚定模式与 `generated/` 不会越界），
  更深目录的规则后置优先，因此包内 `!keep.skip.ts` 可恢复被根规则忽略
  的文件；根规则行为不变，不可读的嵌套规则文件进入索引告警。
- **测试**：526 例在 LANG=en 与 LANG=zh 下全通过；新增目录作用域、否定
  优先级与真实嵌套 `buildIndex` 夹具。

## [0.160.0] - 2026-11-27

- **`repowiki-cards offset` 分页**：符号文件与文档/BM25 结果在 `limit`
  之外支持 `offset`；`total` 始终为全集计数，`truncated` 表示本页之后
  仍有结果。文本输出显示精确的 `起–止` 区间，不再固定写“前 N 条”。
- **测试**：524 例在 LANG=en 与 LANG=zh 下全通过；符号检索与 BM25 的
  中间页/末页、cards 工具的 offset 返回与渲染区间均有断言。

## [0.159.0] - 2026-11-27

- **修复**：`docs/compatibility.md` 长期停留在索引 v5/清单 v2，实际已是
  v6/v3；兼容矩阵补齐行数、边行号、跳过文件、清单指纹/失败页等字段与
  旧资产读取降级说明，Runbook 不再声称旧索引升级到 v3。
- **增强**：`src/schema.js` 新增 `KNOWLEDGE_INDEX_SCHEMA_VERSION` 与
  `WIKI_MANIFEST_SCHEMA_VERSION` 常量，抽取/生成不再写内联数字。
- **门禁**：新增文档一致性测试，把兼容矩阵中的资产版本与代码常量绑定，
  今后改常量忘改文档会直接失败。
- **测试**：523 例在 LANG=en 与 LANG=zh 下全通过。

## [0.158.0] - 2026-11-27

- **修复**：`repowiki-status` 的 `wiki.invalid` 曾把每个正常页面都误报为
  路径不符——`listWikiPages` 返回项目根相对路径（`.dsh-repowiki/wiki/…`），
  清单路径相对资产根（`wiki/…`）。现比较前剥离资产前缀。
- **增强**：健康分 Wiki 分量纳入上次生成失败页（与缺页同 40 分权重、
  保留 60 分底），并按 5 分/条扣非法页面路径（上限 20）；调用方排除
  已计入缺页的非法路径，避免双扣；待办文案分别点名两类问题。
- **测试**：522 例在 LANG=en 与 LANG=zh 下全通过；新增失败页/非法路径
  扣分用例，并在完整状态夹具中断言正常 Wiki 的 `wiki.invalid = 0`。

## [0.157.0] - 2026-11-27

- **状态重复计数**：`repowiki-status` 新增 `wiki.duplicate`、
  `wiki.duplicateSlugs` 与 `wiki.duplicatePaths`，覆盖磁盘同 slug 文件与
  清单重复 slug/路径；文本 `Wiki:` 行追加 `duplicate N`，与门禁同口径。
- **面板重复提示**：Wiki 页签从已加载页面列表与清单派生同样计数（不额外
  读取），以 `role=status` 提示重复项 slug/路径。
- **测试**：521 例在 LANG=en 与 LANG=zh 下全通过；status 与面板各覆盖
  重复清单页与同 slug 文件。

## [0.156.0] - 2026-11-27

- **重复页检测**：两个页面文件声明同一 slug 时，`verify:wiki` 以
  `wiki/duplicate-page-slug` 失败。此前 slug Map 会静默覆盖其一，被覆盖的
  文件既不展示也不报孤儿。
- **清单重复条目**：清单重复登记同一 slug 或路径时以
  `manifest/duplicate-pages` 失败，在产生歧义解析前拦截合并/复制损坏。
- **测试**：519 例在 LANG=en 与 LANG=zh 下全通过；新增同 slug 文件与
  重复清单页两条断言。

## [0.155.0] - 2026-11-27

- **修复**：`verify:wiki` 的相对链接改为按页面真实位置
  （`.dsh-repowiki/wiki/<locale>/`）相对**项目根**解析。
  `../../../src/indexer.js` 这类项目内链接不再被误判为越界；只有真正越出
  项目根的目标报 `wiki/unsafe-link`。
- **增强**：门禁校验页面内**全部**相对 Markdown 链接（源码、文档、目录），
  不只 `.md`；`#Lx-Ly` 片段先剥离再做存在性探测，缺失目标报
  `wiki/broken-link` 并显示项目根相对路径。
- **测试**：518 例在 LANG=en 与 LANG=zh 下全通过；新增源码/文档/根
  README 链接通过、删除目标后失败的用例。

## [0.154.0] - 2026-11-27

- **文档**：README（中英文）新增 `verify:wiki --json` 的问题码参考表，
  列出 code、默认级别、`--strict`/`--require` 升级与含义，CI 无需读脚本
  即可按码聚合或抑制；同时修掉英文快速开始块里重复的一行门禁命令。

## [0.153.0] - 2026-11-27

- **面板路径非法提示**：Wiki 页签提示路径越出 `wiki/<locale>/`、含 `..`/
  绝对路径、非 `.md` 或与实际加载文件不符的清单页。非法路径从面板的
  缺页计数中排除，避免同一问题报两次。
- **测试**：517 例在 LANG=en 与 LANG=zh 下全通过；新增清单路径
  `../secret.md` 时显示非法提示、缺失提示保持隐藏的面板用例。

## [0.152.0] - 2026-11-27

- **状态路径非法计数**：`repowiki-status` 新增 `wiki.invalid`/
  `wiki.invalidPages`，报告路径越出 `wiki/<locale>/`、含 `..`/绝对路径、
  非 `.md` 或与实际文件位置不符的清单页。与门禁的路径校验同口径，但不读
  正文，保持诊断轻量。
- **测试**：516 例在 LANG=en 与 LANG=zh 下全通过；新增把清单路径改为
  `../secret.md` 后断言计数、slug 列表与文本的 status 用例。

## [0.151.0] - 2026-11-27

- **门禁有界并发读取**：`verify:wiki` 通过 `mapLimit` 以 8 路并发读取
  卡片、已采信记忆与 Wiki 页面文件，保持结果顺序与重复 slug 覆盖语义。
  大仓库不再为逐文件串行读取付出 CI 时间；链接/存在性探测仍保持上限与
  串行。
- **测试**：515 例在 LANG=en 与 LANG=zh 下全通过；新增并发读取两张有效
  卡片加一张坏卡、指纹仍匹配的用例。

## [0.150.0] - 2026-11-27

- **缺页健康分惩罚**：`assessHealth` 接受 `wiki.missing`，把缺页计入
  Wiki 总页数并按 `40 * missing / total` 扣减 Wiki 分量；status 透传
  `wiki.missing`，分量明细显示 `N missing`，待办优先报缺页而非陈旧页。
  页面全部缺失时分量保留 60 分底，避免直接归零后失去可解释性。
- **测试**：514 例在 LANG=en 与 LANG=zh 下全通过；新增 1/5 与 0/5 缺页
  的健康分用例，status 缺页用例补充分量分数与待办文本断言。

## [0.149.0] - 2026-11-27

- **面板记忆陈旧提示**：Wiki 页签同时重算已采信记忆的 `memoryDigest`
  （与 generate 相同的 `slug:body` 排序，正文去掉一级标题），与清单不
  一致时提示“Wiki 落后于已采信记忆”。连同卡片指纹，面板的陈旧视图与
  `verify:wiki` 对齐；Web Crypto 不可用时仍静默降级。
- **测试**：513 例在 LANG=en 与 LANG=zh 下全通过；新增清单写入错误
  `memoryDigest` 后面板显示记忆陈旧提示的用例。

## [0.148.0] - 2026-11-27

- **面板卡片陈旧提示**：Wiki 页签在浏览器侧重算卡片 `inputDigest`
  （Web Crypto SHA-256，与 generate 相同的 `path:sourceDigest` 排序），
  与清单不一致时提示“Wiki 落后于当前卡片”。Web Crypto 不可用时静默
  降级，不显示可能错误的告警。
- **测试**：512 例在 LANG=en 与 LANG=zh 下全通过；新增清单写入错误
  digest 后面板显示陈旧提示的用例。

## [0.147.0] - 2026-11-27

- **状态缺页计数**：`repowiki-status` 新增 `wiki.missing` 与
  `wiki.missingPages`（最多 10 个 slug），与 `verify:wiki` 使用相同的
  slug 比较；文本 `Wiki:` 行显示 `missing N`。至此门禁、面板与诊断工具
  对“清单缺页”的口径一致。
- **测试**：511 例在 LANG=en 与 LANG=zh 下全通过；新增删除已生成模块页后
  断言缺页计数、slug 列表与文本的 status 用例。

## [0.146.0] - 2026-11-27

- **页面结构与链接完整性**：`verify:wiki` 校验清单页面路径（必须在
  `wiki/<locale>/` 下、不含 `..`/绝对路径、以 `.md` 结尾）以及清单记录
  路径与实际文件位置一致；同时从正文提取相对 `.md` 链接（跳过代码块、
  行内代码、图片、外链与纯锚点），对越出项目根的链接
  （`wiki/unsafe-link`）与目标缺失的链接（`wiki/broken-link`）失败，
  存在性探测上限 200（strict 下截断即失败）。新增问题码
  `wiki/invalid-page-path`、`wiki/page-path-mismatch`、`wiki/unsafe-link`、
  `wiki/broken-link`、`wiki/link-probe-capped`。
- **测试**：510 例在 LANG=en 与 LANG=zh 下全通过；新增内部死链、越界
  链接与清单路径非法/位置不符用例。

## [0.145.0] - 2026-11-27

- **索引版本门禁**：`index.json` 早于 schema v6（无行数）时默认告警，
  `--strict` 下失败，避免行号校验静默只覆盖一部分。无法验证的
  `#Lx-Ly` 范围（`ranges.unchecked`）同样默认告警、`--strict` 失败
  （`citation/range-unchecked`）。
- **CI fixture job**：`.github/workflows/tests.yml` 新增 `verify-wiki` job：
  构造干净 fixture 断言严格门禁通过，再修改卡片指纹断言门禁退出码为 1，
  每次推送都实际执行文档中的 `--strict --require` 配方。
- **测试**：508 例在 LANG=en 与 LANG=zh 下全通过；新增 v5 索引告警与
  严格模式下旧索引/未验证范围失败的用例。

## [0.144.0] - 2026-11-27

- **面板 Wiki 诊断**：Wiki 页签直接显示清单级问题——上次生成失败页
  （`failedTotal`，tooltip 附最多 5 个 slug）与磁盘缺失的清单页。两条
  提示使用 `role=status`，位于引用摘要上方，并在页面列表为空（最需要
  诊断的状态）时同样显示。数据只来自清单与已加载的目录列表，不读源码。
- **测试**：507 例在 LANG=en 与 LANG=zh 下全通过；新增面板用例注入失败页
  与缺失页，断言两条提示及可访问的明细 title。

## [0.143.0] - 2026-11-27

- **生成失败页持久化**：`repowiki-generate` 在清单记录写失败的页面
  （`failed` 最多 10 条，`failedTotal` 记录完整数量）。此前部分失败仍会
  推进输入指纹，下一次门禁会把不完整的 Wiki 当成新鲜。
- **门禁报告**：`verify:wiki` 以 `wiki/generation-failed` 报告（默认警告、
  `--strict` 失败），locale 结果新增 `failedPages`。
- **状态诊断**：`repowiki-status` 新增 `wiki.failed`/`wiki.failedPages`，
  并在 `Wiki:` 行显示失败数。
- **测试**：506 例在 LANG=en 与 LANG=zh 下全通过；新增清单失败页的
  宽松/严格门禁用例与 status 结构/文本用例，以及干净生成的空字段断言。

## [0.142.0] - 2026-11-27

- **结构化问题码**：`verify:wiki --json` 在 issues/warnings 之外输出
  `problems[{code, severity, message, locale?}]`，稳定码包括
  `citation/missing`、`citation/range`、`citation/drift`、
  `wiki/stale-cards`、`wiki/stale-memory`、`wiki/missing-pages`、
  `manifest/empty`、`assets/missing` 等，CI 可按码聚合或抑制。
- **空清单语义**：清单没有任何页面时默认告警，`--strict` 与 `--require`
  下失败（generate 对空清单不会短路，放过它会掩盖生成失败）。
- **`--strict` 收紧**：引用存在性探测触及 200 路径上限时也失败
  （`citation/probe-capped`），与“不可验证即失败”一致。
- **测试**：504 例在 LANG=en 与 LANG=zh 下全通过；新增空清单矩阵与
  断链/陈旧/页面完整性用例的问题码断言。

## [0.141.0] - 2026-11-27

- **页面完整性门禁**：`verify:wiki` 递归枚举 Wiki 页面文件（slug 优先取
  frontmatter，深度 ≤3，与 `listWikiPages` 一致）。清单登记但磁盘缺失的
  页面默认失败（`N page(s) in the manifest have no file on disk`），未入
  清单的孤儿页仅告警；JSON 输出 `missingPages`/`orphanedPages`。
- **测试**：503 例在 LANG=en 与 LANG=zh 下全通过；新增删除清单页、加入
  孤儿页后断言失败、告警与两个列表的用例。

## [0.140.0] - 2026-11-27

- **记忆感知的陈旧门禁**：`verify:wiki` 同时重算已采信记忆的
  `memoryDigest`（与 `repowiki-generate` 相同的 `slug:body` 排序），记忆在
  生成后变化即失败；`staleReasons` 区分 `cards`/`memory`，文本报告标记
  `(stale: cards, memory)`。
- **`--require`**：没有 Wiki 清单时失败，避免 CI 因 root 写错或漏跑生成而
  静默通过。
- **`--strict` 收紧**：清单缺少 `inputDigest`/`memoryDigest`（陈旧性不可
  验证）时也失败，与“未验证指纹即失败”的语义一致。
- **测试**：502 例在 LANG=en 与 LANG=zh 下全通过；新增已采信记忆漂移、
  pending/rejected 不参与指纹、`--require` 空目录经 API 与 CLI 失败用例。

## [0.139.0] - 2026-11-27

- **陈旧 Wiki 门禁**：`verify:wiki` 现在重算卡片 `inputDigest`（与
  `repowiki-generate` 相同的 `path:sourceDigest` 排序），并与清单比较。
  不一致时默认失败并提示
  “wiki is stale: cards changed since generation (run repowiki-generate)”，
  即使所有引用路径仍然有效。旧清单没有 `inputDigest` 时仅警告并跳过。
- **测试**：500 例在 LANG=en 与 LANG=zh 下全通过；新增卡片写入、匹配清单
  通过、修改卡片后 stale 失败与 `(stale)` 报告标记用例。

## [0.138.0] - 2026-11-27

- **“仅看未覆盖”筛选**：只要存在未覆盖引用的页面，Wiki 页签就显示带页面
  数量的筛选按钮；与搜索组合生效，用 `aria-pressed` 表示状态，隐藏引用
  全部有指纹的页面。
- **修复**：有页面但搜索/筛选无结果时，Wiki 页签改为“没有符合条件的
  页面”，不再误用“尚未生成 Wiki 页面”。
- **测试**：499 例在 LANG=en 与 LANG=zh 下全通过；面板用例驱动筛选开关，
  断言筛选前后页面标题与 `aria-pressed`，旧清单降级用例保持通过。

## [0.137.0] - 2026-11-27

- **`verify:wiki` CI 门禁**：`npm run verify:wiki`（或
  `node scripts/verify-wiki.mjs`）校验全部 Wiki 清单：缺失引用路径
  （索引 + 有界文件系统探测）、行号越界（索引 v6）、内容漂移（清单 v3）
  与指纹覆盖率。支持 `--root`、可重复 `--locale`、`--json` 与 `--strict`；
  断链/越界/漂移默认失败，未覆盖/未验证默认警告、严格模式失败。没有 Wiki
  资产退出 0；显式请求缺失 locale 失败。退出码：0 通过、1 失败、2 参数/读取错误。
- **修复**：页级 `sources` 是章节 `sources` 的并集，服务端
  `findCitationRangeIssues` 此前两者都计数，导致越界/未检查总数与健康分
  扣分翻倍；现按页去重，与面板/覆盖率口径一致。
- **测试**：498 例在 LANG=en 与 LANG=zh 下全通过；新增门禁的干净/严格、
  断链/越界/漂移、未覆盖、缺失 locale、参数解析、main 输出与 CLI 退出码
  用例，以及页级/章节重叠计数回归。

## [0.136.0] - 2026-11-27

- **页级覆盖率明细**：`repowiki-status` 新增 `citationCoveragePages`，
  最多列出 10 个存在未覆盖引用的页面（未覆盖最多者优先），每页带
  `total`/`tracked`/`untracked` 与原因分类；`Citation digests` 行追加
  首个示例页面，调用方可直接定位需要刷新的页面。该明细与汇总共用同一套
  页级计数逻辑。
- **覆盖率提示不扣分**：健康分待办新增“N 条引用没有内容指纹”，但分数
  不变——未覆盖代表未知，不等于已证明有问题。
- **测试**：490 例在 LANG=en 与 LANG=zh 下全通过；新增页级排序/截断、
  status 明细与渲染、健康分提示不扣分用例。

## [0.135.0] - 2026-11-27

- **有界并发漂移读取**：`checkCitationDrift` 先对唯一引用文件做有界并发
  预取（默认 8，硬上限 16，可用 `concurrency` 覆盖），再按清单顺序比较，
  不再逐个串行读取。结果、上限与 `unchecked` 口径完全不变；大仓库的
  status 延迟降低，输出不受影响。
- **测试**：489 例在 LANG=en 与 LANG=zh 下全通过；新增并发上限断言
  （并发 3 与 `concurrency: 1` 时均正确验证全部指纹）。

## [0.134.0] - 2026-11-27

- **面板未覆盖原因**：Wiki 页签读取清单的 `citationMisses`，在逐页 `◌ N`
  徽章的 tooltip/可访问标签与汇总行中展示本地化原因（不可读、行号非法、
  读取上限、原因未知），全程不读源码；旧清单仍只显示一行无指纹记录。
- **测试**：487 例在 LANG=en 与 LANG=zh 下全通过；面板夹具为越界引用补充
  `citationMisses`，并断言徽章 title 与原因提示标签。

## [0.133.0] - 2026-11-27

- **未覆盖引用原因分类**：生成时在清单页面记录 `citationMisses`
  （source → 原因），`citationCoverage.reasons` 输出 `unreadable`（文件不可读）、
  `range`（行号非法/倒置/越界）、`cap`（生成读取上限）与 `unknown`（旧清单
  无原因数据）。原因会出现在生成 `hint`/渲染与 status 的 `Citation digests`
  行；计数按页面口径与覆盖率一致，旧清单回退为 unknown 而不是猜测。
- **测试**：487 例在 LANG=en 与 LANG=zh 下全通过；新增原因分桶、越界引用
  归为 range、不可读文件归为 unreadable、旧清单归为 unknown 的用例。

## [0.132.0] - 2026-11-27

- **面板引用指纹覆盖率**：Wiki 页签从清单派生页级与汇总覆盖率，无需读取
  源码。有引用但无指纹的页面显示弱化的 `◌ N` 徽章（带可访问 title），
  覆盖率不完整时列表头部展示 `tracked/total`；旧清单没有任何指纹时只显示
  一行"清单无指纹记录"，不会逐页打扰。
- **修复**：清单页级 `sources` 是章节 `sources` 的并集，此前两者都计入
  导致越界/未检查数重复。现在按页去重后统计，与 status/generate 口径一致。
- **测试**：486 例在 LANG=en 与 LANG=zh 下全通过；面板夹具升级为 v3 并
  保留 4/5 指纹，断言 `◌ 1` 徽章与覆盖率摘要；新增旧 v2 清单仅显示无指纹
  行、不逐页显示徽章的用例。

## [0.131.0] - 2026-11-27

- **引用指纹覆盖率**：`repowiki-generate` 与 `repowiki-status` 输出
  `citationCoverage`（`total` / `tracked` / `untracked` / `hasDigests`），
  由清单派生：生成时读取失败或超过读取上限的引用会被如实标为未覆盖，
  不再被静默当作已验证。生成会渲染未覆盖提示，fresh 短路的 `hint`
  区分"已记录指纹已验证"与"存在未覆盖引用"；无指纹旧清单也给出明确
  状态。`summarizeCitationCoverage` 为共享纯函数；status 仅在覆盖率不完整
  或清单早于 v3 时渲染 `Citation digests` 行。
- **测试**：485 例在 LANG=en 与 LANG=zh 下全通过；新增覆盖率助手
  （按页去重、空页面、空指纹、旧清单）、生成（短路完整覆盖、删除源文件
  后未覆盖、旧清单措辞）与 status（不完整覆盖行）用例。

## [0.130.0] - 2026-11-27

- **引用感知健康分**：`repowiki-status` 把引用完整性计入加权健康分。缺失
  引用路径每条扣 Wiki 分量 10 分（上限 40）；行号越界与内容漂移每条各扣
  5 分（各上限 20），总扣分上限 80，Wiki 分量不会归零。引用缺陷进入前四条
  待办，Wiki 分量明细标注缺陷数；`unchecked`（未验证）只报告不扣分，
  避免把"未知"当成"已知有问题"。
- **测试**：483 例在 LANG=en 与 LANG=zh 下全通过；新增扣分算术、上限与
  status 集成（缺失路径 + 漂移指纹）用例。

## [0.129.0] - 2026-11-27

- **增量生成纳入引用漂移**：`repowiki-generate` 在沿用 fresh 短路前重算
  清单 v3 的引用内容指纹。卡片与已采信记忆未变、但被引用代码已变时不再
  跳过：`citationDrift > 0`，或存在无法验证的引用（文件不可读、范围非法、
  超过 500 条比较上限 / 200 文件读取上限），都会重新合成并在 `hint`
  说明原因。验证通过时返回 `citationDrift: 0`；无指纹的旧清单保持原行为。
- **共享漂移检查模块**：status 与 generate 共用 `src/citation-drift.js`
  （同样的上限、路径拒绝与按文件读取缓存）；超出比较上限的条目计入
  unchecked 而非静默忽略，截断的检查不会被当作最新。
- **测试**：481 例在 LANG=en 与 LANG=zh 下全通过；新增共享检查器
  （一致/变化/不可读/不安全路径/读取上限/条目上限）与生成侧（引用未变
  仍短路、引用变化重合成、无法验证时保守重合成）用例。

## [0.128.0] - 2026-11-27

- **引用内容漂移**：Wiki 清单升级到 schema v3，为每条引用记录 sha256-12
  内容指纹（`citationDigests`），生成时按引用行范围计算（无行号则整文件）。
  被引用路径先走与页面 sources 相同的白名单净化，并在写锁外读取（每次
  上限 200 文件）。`repowiki-status` 重新计算（读取上限 100 文件），把
  变化的引用列入 `citationDrift`（页面明细有界）并给出告警；完全一致时
  显示 `(none; N verified)`。v1/v2 清单没有指纹，不做漂移断言；读取失败、
  非法范围与超上限条目计入 unchecked，绝不判为已变化。
- **公共指纹助手**：`src/citation-digest.js` 的行切片与 `countSourceLines`
  语义对齐（空文件 0 行，结尾换行不额外加行）。
- **测试**：474 例在 LANG=en 与 LANG=zh 下全通过；模块页生成用例断言
  两个源文件都有 v3 指纹，状态漂移用例覆盖一致、不一致、不可读与旧清单。

## [0.127.0] - 2026-11-27

- **面板引用问题**：Wiki 页签在客户端由清单与索引派生引用问题。索引记录
  行数（v6）时，超出文件末尾的 `#Lx-Ly` 按页计数并显示 `⚠ N` 徽章
  （可访问 title）；列表头部展示"越界 / 未检查"汇总。行数未知的引用
  （未索引文件或旧索引）计入未检查而非断链；文件系统存在性检查仍由
  `repowiki-status` 负责。
- **测试**：471 例在 LANG=en 与 LANG=zh 下全通过；客户端夹具补充 `lines`
  并断言 10 行文件上的 `#L11` 产生汇总与 `⚠ 1` 徽章。

## [0.126.0] - 2026-11-27

- **引用行号越界校验**：索引 schema v6 记录 `files[].lines`（源码行数，
  由索引时已读取的文本直接计算），读取侧兼容 v2–v5。`repowiki-status`
  解析 `#Lx-Ly` / `#Lx` / `#Lx-y` 引用并按索引行数校验：起始为 0/负数、
  起止倒置、超出文件末尾都进入 `citationRangeIssues`（页面明细有界）；
  对存在但行数未知的文件（未索引或旧索引）计入 `unchecked` 而不是猜测。
  文本新增 `Citation ranges` 行与告警；无清单时不做行号断言。
- **公共行数助手**：`src/util.js` 的 `countSourceLines` 统一行数语义
  （空文件 0 行，结尾换行不额外加行）。
- **测试**：471 例在 LANG=en 与 LANG=zh 下全通过；覆盖率与基准见
  `docs/coverage.md`、`docs/benchmarks.md`。

## [0.125.0] - 2026-11-27

- **模块耦合与不稳定性**：新增纯函数 `src/coupling.js`，按跨模块静态 import
  计算 Martin 指标——Ca（有多少个其他模块依赖本模块）、Ce（本模块依赖多少
  个其他模块）与不稳定性 `Ce/(Ca+Ce)`。同模块内部边、自引用与无 module
  字段的文件忽略；模块对去重。`repowiki-status` 输出 `moduleCoupling`
  （按不稳定性降序、同分按耦合总量、再按模块名，前 10），并在模块依赖
  热点旁渲染 `Module instability` 行。
- **测试**：466 例在 LANG=en 与 LANG=zh 下全通过；覆盖率与基准见
  `docs/coverage.md`、`docs/benchmarks.md`。

## [0.124.0] - 2026-11-27

- **保守导出审计**：`repowiki-status` 报告没有具名 import 证据的导出符号。
  只有"至少一条入边且所有入边都带具名符号"的文件才被审计；无入边（可能是
  入口）或存在无名导入（默认/副作用/C/Go 风格）的文件计入 `skippedFiles`
  而不猜测。忽略 `default` 名称；明细有界（10 文件 × 10 符号）但总数精确；
  文本新增 `Unused export candidates` 行并显示未审计文件数。输出措辞为
  "无 import 证据"，绝不宣称死代码。
- **测试**：462 例在 LANG=en 与 LANG=zh 下全通过；覆盖率与基准见
  `docs/coverage.md`、`docs/benchmarks.md`。

## [0.123.0] - 2026-11-27

- **Wiki 引用完整性**：`repowiki-status` 校验清单中的页面级/章节级引用：
  先查索引，非索引引用（如 README）再查文件系统。输出 `brokenCitations`
  （去重缺失路径数、引用出现次数、最多 10 个页面 × 每页 10 条、截断标记）；
  文本新增 `Broken citations` 行并给出重新生成告警。绝对路径与 `..` 段
  不做探测、直接按缺失报告；需要超过 200 次文件系统探测时，未验证引用
  按存在处理并在告警中说明，绝不冒充缺失。无清单时不输出该判定。
- **测试**：457 例在 LANG=en 与 LANG=zh 下全通过；覆盖率与基准见
  `docs/coverage.md`、`docs/benchmarks.md`。

## [0.122.0] - 2026-11-27

- **影响面列出受影响测试**：`repowiki-impact` 用路径启发式识别受影响文件中的
  测试（`test`/`spec`/`__tests__` 目录、`*.test.*`/`*.spec.*`、
  `test_*`/`*_test.*`/`*_spec.rb`、`FooTest`/`FooTests`/`FooSpec`/`FooIT`
  等命名），在文件级与符号级输出 `affectedTests`（最近跳数优先、上限 50、
  附 `affectedTestsTruncated`）。测试在完整图遍历中收集，明细被截断时
  列表仍准确；文本新增 `Affected tests` 行，第一条验证建议直接点名要跑的
  测试文件。启发式可能误判，输出中如实标注为路径推断。
- **测试**：454 例在 LANG=en 与 LANG=zh 下全通过；覆盖率与基准见
  `docs/coverage.md`、`docs/benchmarks.md`。

## [0.121.0] - 2026-11-27

- **面板核心文件**：单库视图新增 `核心文件` chip 行，使用与
  `src/graph-rank.js` 相同的 PageRank 参数（边去重、忽略自引用、dangling
  均分、阻尼 0.85、迭代上限 50）。分数保留三位小数，chip 为可键盘操作的
  按钮并打开对应文件详情；索引无依赖边时整行隐藏。它与既有 fan-in 行互补：
  PageRank 计入间接重要性，让"通过下游变重要"的模块也能浮出。
- **测试**：449 例在 LANG=en 与 LANG=zh 下全通过；覆盖率与基准见
  `docs/coverage.md`、`docs/benchmarks.md`。

## [0.120.0] - 2026-11-27

- **任务上下文符号锚点**：`repowiki-context` 在路径与自然语言任务之外新增
  `symbols`（裸名或 `path#name`）。已解析定义所在文件排第一，锚点符号名
  驱动源码片段选择；提供锚点时 query 可省略。限定路径复用影响面工具的
  路径匹配（精确/后缀/唯一 basename）；裸名在多个文件定义时报告歧义候选
  而不猜；未命中的锚点如实报告，绝不扩大为文件级或词法搜索。显式锚点
  全部失败时不触发 PageRank repo map 兜底，避免掩盖锚点错误。
- **测试**：448 例在 LANG=en 与 LANG=zh 下全通过；覆盖率与基准见
  `docs/coverage.md`、`docs/benchmarks.md`。

## [0.119.0] - 2026-11-27

- **PageRank 核心文件排名**：新增纯函数 `src/graph-rank.js`，在静态 import
  图上计算确定性 PageRank（边去重、忽略自引用、dangling 权重均分、固定
  阻尼与收敛上限、同分按路径稳定排序）。`repowiki-status` 新增 `coreFiles`
  （前 10，仅索引有依赖边时）并渲染 `Core files (PageRank)` 行，补上单看
  fan-in 计数看不到的间接重要性。
- **repo map 兜底**：`repowiki-context` 在任务未命中任何索引文件且 import
  图有边时，用同一排名给出前 5 个文件作为仓库地图起点，逐条标 `(repo map)`，
  结构化输出带 `fallback: 'repo-map'`，包内 Caveats 与 hint 均说明"起点
  而非任务相关性"；任何词法/文档命中时行为不变。
- **测试**：446 例在 LANG=en 与 LANG=zh 下全通过；覆盖率与基准见
  `docs/coverage.md`、`docs/benchmarks.md`。

## [0.118.0] - 2026-11-27

- **使用点证据**：`repowiki-impact` 在符号模式扫描直接具名导入方，按标识符
  边界定位所选符号的出现行，输出 `usages`（`path:line` + 去空白源码行，
  超长截断）。多行 import/export 列表（JS/TS、Python `from … import (`、
  Go `import (`、Rust/PHP `use … {`）与解构绑定、整行注释均被排除。语义
  仍是词法出现而非解析后的调用点（字符串与行尾注释可能命中），输出中明确
  标注。读取有界：最多 20 个导入方文件、每符号 10 条、总计 100 条；
  读不到的文件列入 `usagesUnreadable`（未知而非无使用），因文件上限跳过
  的计入 `usagesSkippedFiles`；`includeUsages=false` 完全跳过源码读取。
- **测试**：438 例在 LANG=en 与 LANG=zh 下全通过；覆盖率与基准见
  `docs/coverage.md`、`docs/benchmarks.md`。

## [0.117.0] - 2026-11-27

- **符号级影响面**：`repowiki-impact` 新增 `symbols`（裸名或 `path#name`）。
  直接依赖方必须具有所选符号的具名 import 证据，排除副作用导入和只导入
  同文件其他符号的模块；传递层仍是反向文件图的保守展开，另以
  `conservativeImpactedTotal` 保留文件级上界。符号未解析时如实报告，绝不
  静默扩大为文件级分析。
- **任务上下文打包**：新增第 11 个工具 `repowiki-context`，按标识符、路径、
  显式 anchor 与卡片/Wiki/已采信记忆 BM25 命中排序文件，一次返回相关符号、
  带行号源码、直接 imports/dependents、相关循环和 fan-in 热点。字符预算
  2,000–40,000（默认 12,000）为硬上限，源码/文档/关系省略分别计数；无索引、
  空查询和无源码命中均给出可操作的降级提示。
- **多行导入与缓存修复**：跨行 JS/TS import/export-from 现在保留起始行号、
  完整具名符号与默认+具名混合导入；`index.json` 新增 `parserVersion`，解析
  规则升级时即使源码 digest 未变也会重解析旧缓存，且 added/changed/removed
  统计保持正确，同版本的下一次索引恢复增量复用。
- **测试**：425 例在 LANG=en 与 LANG=zh 下全通过；覆盖率与基准记录分别见
  `docs/coverage.md`、`docs/benchmarks.md`。

## [0.115.0] - 2026-11-27

- **变更影响面工具**：新增 `repowiki-impact` —— 给定准备修改的文件，在
  反向 import 图上返回直接/传递依赖方（1–3 跳，明细有界但总数精确）、
  涉及变更文件的循环组（含代表路径）、变更文件 fan-in、会受影响的
  卡片（含陈旧标记）与 Wiki 页面/章节引用；风险分由直接依赖、传递
  依赖、循环、hub 四个显式因子计算（low–critical），并按优先级给出
  验证建议。路径匹配支持绝对路径、后缀与唯一 basename，歧义只列候选
  不猜；只读、确定性、无模型调用。
- **测试**：415 例全通过（LANG=en 与 LANG=zh 双环境）；覆盖率数字见
  `docs/coverage.md`。

## [0.114.0] - 2026-11-27

- **文档覆盖率与健康度**：`repowiki-status` 新增 `coverage` —— 分母是
  plan 复杂度阈值下"有资格生成卡片"的文件（而非全部文件），输出已覆盖/
  新鲜/陈旧数与缺口最大的模块（最多 5 个）；新增 `health` 四分量加权
  健康分（文档 40 / Wiki 25 / 架构 20 / 卫生 15，A–D 等级），同时输出
  每个分量的得分/权重/说明与前四条待办，文本报告新增两行摘要。
- **测试**：新增 health 纯函数与状态接线用例；覆盖率数字见
  `docs/coverage.md`。

## [0.113.0] - 2026-11-27

- **跨语言资产自动回退**：`repowiki-cards`（正文检索、`includeMemory`、
  Wiki 引用）与 `repowiki-status` 在未显式指定 locale 时，按"环境语言 →
  实际有卡片/Wiki/记忆的另一语言"选择读取目录；显式 locale 保持严格。
  修复了资产生成在 `zh`、宿主语言为 `en` 时检索静默为空、Wiki 陈旧
  被误判为 0 的环境相关缺陷；输出新增 `locale`/`localeRequested`/
  `localeSource`（以及 status 的 `availableLocales`）。面板加载卡片/Wiki/
  记忆时也改为"目录内有 Markdown 才算有内容"，空 `en/` 不再压过有内容的 `zh/`。
- **测试**：新增 `test/asset-locale.test.js`；全套测试在 `LANG=en` 与
  `LANG=zh` 下均全绿（此前 3 例仅在 zh 环境通过）；覆盖率数字见
  `docs/coverage.md`。

## [0.112.0] - 2026-11-27

- **依赖条目可点击**：卡片详情的"依赖文件"与"依赖本文件"列表中的路径
  改为按钮，点击打开该文件详情（同一面板、深度重置、本地化可访问名），
  行号仍附着在路径上。沿依赖链双向浏览不再需要关闭面板。打开文件回调
  与环路径链接共用，统一命名为 `openFile`。
- **测试**：391 例全通过；覆盖率数字见 `docs/coverage.md`。

## [0.111.0] - 2026-11-27

- **循环路径可点击**：详情循环摘要中的其他文件改为按钮（当前文件保持
  纯文本），点击跳到该文件详情，带本地化可访问名。沿着 2–3 文件环浏览
  不再需要关闭面板再找卡片；依赖深度与焦点行为与其他卡片打开一致。
- **测试**：390 例全通过（hub 点击用例追加环内跳转断言）；覆盖率数字见
  `docs/coverage.md`。

## [0.110.0] - 2026-11-27

- **卡片详情展示循环摘要**：打开处于 import 环中的文件时，详情显示一行
  `⟲`，包含组大小；2–3 文件环追加代表性路径（`a.js → c.js → a.js`）。
  不必悬停列表徽章即可知道如何断环；无卡片的索引文件同样展示该行。
- **测试**：390 例全通过（hub 点击用例追加循环摘要断言）；覆盖率数字见
  `docs/coverage.md`。

## [0.109.0] - 2026-11-27

- **面板循环徽章附环路径**：循环成员的 `⟲` tooltip 对 2–3 文件环追加一条
  代表性最短闭合路径（`a.js → c.js → a.js`），与状态工具同语义。客户端
  本地计算 SCC 与最短环（12 节点上限），徽章保留组大小提示并给出可操作的
  断链点；更长环仍只显示组大小。
- **测试**：390 例全通过（循环徽章用例增加路径后缀断言）；覆盖率数字见
  `docs/coverage.md`。

## [0.108.0] - 2026-11-27

- **代表性环路径**：每个文件级 import 环新增 `sample` 字段——从组内字典序
  最小文件出发回到自身的最短环（并列按路径字典序，确定可复现），最多 12
  个节点（更长的环返回空数组而非超长路径）。`repowiki-status` 对短环渲染
  `e.g. a.ts → b.ts → a.ts`；Wiki 合成 prompt 同步列出该路径，架构章节可
  指向具体断链边。
- **测试**：390 例全通过；覆盖率数字见 `docs/coverage.md`。

## [0.107.0] - 2026-11-27

- **状态报告 warnings 有界**：文本报告最多打印 3 条告警，其余折叠为
  `… +N more (see the structured warnings array)`；结构化 `warnings` 数组
  仍保留全部条目。大量 internal 违规不再淹没报告其余内容。
- **测试**：389 例全通过；覆盖率数字见 `docs/coverage.md`。

## [0.106.0] - 2026-11-27

- **internal 违规告警有界化**：索引阶段 Go `internal` 可见性告警上限 50 条，
  其余折叠为一条汇总（`… N more … omitted (capped at 50)`），避免大量跨
  边界导入撑大 `index.json` 与状态输出。
- **测试**：388 例全通过；覆盖率数字见 `docs/coverage.md`。

## [0.105.0] - 2026-11-27

- **mermaid 指令与渲染器对齐**：Wiki 合成 prompt 现在要求使用
  `flowchart TD`/`flowchart LR`，把同模块/同层的节点包进 `subgraph` 块，
  并保持节点标签简短——与面板零依赖渲染器能力一致，生成图会渲染为分组
  框而不是降级为代码块。
- **测试**：387 例全通过；覆盖率数字见 `docs/coverage.md`。

## [0.104.0] - 2026-11-27

- **索引告警可展开**：统计行的告警计数改为按钮（`aria-expanded` /
  `aria-controls`），点击在统计行下方展开完整告警列表，tooltip 前三条之外
  的条目可原地阅读；悬停仍保留三条预览与展开提示，无告警时整块隐藏。
- **测试**：386 例全通过（告警用例扩展为展开/收起闭环）；覆盖率数字见
  `docs/coverage.md`。

## [0.103.0] - 2026-11-27

- **mermaid subgraph 分组**：`flowchart`/`graph` 中的 `subgraph 名称` …
  `end` 块渲染为带组名的虚线分组框（绘制在边与节点之下）；组内节点保持
  原形状，跨组边照常连接；空/异常的 subgraph 头部回退为普通组名。其余
  渲染行为不变（不支持的类型仍降级为代码块）。
- **基准复测（v0.103.0）**：1000 文件约 31ms / 69MiB、5000 文件约
  120ms / 97MiB（串行 32 / 124ms），较 v0.91.0 无回退；`docs/benchmarks.md`
  已更新。
- **测试**：386 例全通过；覆盖率数字见 `docs/coverage.md`。

## [0.102.0] - 2026-11-27

- **模块页新增高风险入口节**：确定性模块页（无模型调用）在末尾追加
  "高风险入口"节，列出模块内被最多不同文件依赖的前三个文件（重复 import
  只计一次、自引用忽略、并列按路径）；跨模块依赖方计入；模块无入边时
  不产生该节。主题页与模块页现在共享同一风险轴。
- **测试**：385 例全通过；覆盖率数字见 `docs/coverage.md`。

## [0.101.0] - 2026-11-27

- **合成 prompt 注入 fan-in 热点**：`repowiki-generate` 把被最多文件依赖的
  前五个文件（不同依赖方计数，与 `repowiki-status` 同口径）连同指令一起
  注入主题 prompt：描述改动风险热点时按路径引用，列表为空时不得虚构。
  架构章节获得可追溯的风险轴，而非泛泛而谈。
- **测试**：384 例全通过；覆盖率数字见 `docs/coverage.md`。

## [0.100.0] - 2026-11-27

- **高风险入口可点击**：单库视图的 fan-in chip 由静态文本改为按钮，点击
  打开对应文件的卡片详情（与卡片瓦片同一个详情面板，复用行索引），风险
  提示同时成为导航入口；chip 保留本地化可访问名 `path (N)`。
- **测试**：383 例全通过（客户端 fixture 的卡片瓦片选择器排除新的 chip
  形态）；覆盖率数字见 `docs/coverage.md`。

## [0.99.0] - 2026-11-27

- **面板展示索引告警**：`index.json` 带 `warnings` 时，单库统计行追加
  `索引告警 N`，悬停列出前三条并提示剩余数量；Go `internal` 越界导入与
  跳过文件提示在浏览时即可看到，无需跑 `repowiki-status`；无告警时隐藏。
- **测试**：383 例全通过；覆盖率数字见 `docs/coverage.md`。

## [0.98.0] - 2026-11-27

- **Go `internal` 可见性诊断**：索引阶段按 Go 工具链规则检查 import 边：
  `a/b/internal/...` 下的包只能被 `a/b/` 树内导入（根 `internal/` 对全
  仓库开放；嵌套 internal 取最内层边界）。违规导入仍建边，但去重后写入
  `index.json` 的 `warnings`（状态工具随即可见），把编译期错误提前到
  索引阶段暴露。
- **测试**：382 例全通过；覆盖率数字见 `docs/coverage.md`。

## [0.97.0] - 2026-11-27

- **面板展示高风险入口**：单库视图新增"高风险入口"行，列出 fan-in 前三
  的 file（按不同依赖方文件数，并列按路径），与状态工具 `Fan-in hubs`
  同口径；同一文件重复 import 只计一次、自引用忽略，索引无依赖边时整行
  隐藏。
- **测试**：381 例全通过；覆盖率数字见 `docs/coverage.md`。

## [0.96.0] - 2026-11-27

- **面板渲染 mermaid 图**：Wiki 页面与卡片正文里的 ```` ```mermaid ````
  围栏从源码文本改为内联 SVG。零依赖子集支持 `flowchart`/`graph` 的
  `TD`/`TB`/`LR`、节点形状 `[label]`/`(label)`/`{label}`/`((label))`/
  `[[label]]`/`{{label}}`/`[(label)]`、边 `-->`/`---`/`==>`/`-.->` 与
  `|label|` 边标签。布局确定性分层（环最多 12 层），主题走
  `--dsw-alias-*` 令牌；不支持的类型或无法解析的源码降级为原代码块。
- **测试**：380 例全通过；覆盖率数字见 `docs/coverage.md`。

## [0.95.0] - 2026-11-27

- **状态报告新增 fan-in hub**：`repowiki-status` 按"不同依赖方文件数"排名
  （`topDependents`，上限 10、并列按路径），渲染 `Fan-in hubs:` 行；同一
  文件重复 import 只计一次、自引用忽略，直接回答"改哪个文件风险最高"，
  不依赖调用图猜测。
- **测试**：379 例全通过；覆盖率数字见 `docs/coverage.md`。

## [0.94.0] - 2026-11-27

- **反向影响面**：`repowiki-cards` 新增 `dependents=true`，返回"谁 import
  了命中文件"（`imports=true` 的反向）；`depth=2..3` 按反向图 BFS 展开
  间接依赖方，回答"改动这个文件会影响谁"。输出 100 条有界并带截断标记，
  渲染用 `←`（直接）/`⇠`（间接）+ `N hops`，与正向共用 `depth` 参数。
- **面板依赖方区块**：卡片详情在"依赖文件"之外新增文件级"依赖本文件"
  列表；同一个 1/2/3 跳控件同时驱动两个方向（最小跳数优先、自身不列出、
  环收敛），`←` 直接依赖方、`↔` 双向导入、`⇠` 间接依赖方。
- **测试**：377 例全通过；覆盖率数字见 `docs/coverage.md`。

## [0.93.0] - 2026-11-27

- **面板依赖深度切换**：卡片详情的"依赖文件"区块新增 1/2/3 跳选择器。
  客户端 `importsForPath` 原先只走直接边，现与 `src/references.js` 同语义
  做 BFS 展开（最小跳数优先、命中文件不作为自身依赖、环收敛、100 条有界）；
  更深跳数用 `⇢` 加 `N hops` 后缀标注，直接依赖仍用 `→`，双向边仍用 `↔`；
  重新打开卡片自动重置为 1 跳。
- **测试**：374 例全通过；覆盖率数字见 `docs/coverage.md`。

## [0.92.0] - 2026-11-27

- **传递依赖展开**：`repowiki-cards` 的 `imports=true` 支持 `depth`
  （1–3，默认 1）。depth 2–3 按 BFS 遍历 import 图，每个可达文件只记录
  一次并取最小跳数，命中文件自身不作为依赖返回，环不会无限展开；条目
  新增 `depth` 字段，渲染用 `⇢` 与 `N hops` 标出更深跳数，直接依赖仍用
  `→`；输出仍有界（100 条 + 截断标记）。
- **测试**：373 例全通过；覆盖率数字见 `docs/coverage.md`。

## [0.91.0] - 2026-11-27

- **Go 多模块仓库**：任意层级 `go.mod`（单次最多 20 个）各自贡献 module
  前缀，子模块内部 import 解析到本子模块的包，不再被当作外部包；解析
  按目录更深、module 更长优先，根模块行为不变。Go `internal` 可见性
  仍未校验（已列入已知限制）。
- **基准刷新**：`docs/benchmarks.md` 按 v0.91.0 复测（1000 文件约 31ms、
  5000 文件约 119ms，默认 8 路读并发，附串行对照）。
- **测试**：371 例全通过；覆盖率数字见 `docs/coverage.md`。

## [0.90.0] - 2026-11-27

- **面板循环依赖徽章**：文件属于 import 环（size ≥ 2 的强连通分量）时，
  卡片瓦片与列表行显示 `⟲` 徽章；客户端用与 `src/cycles.js` 相同的迭代
  Tarjan 从 `index.edges` 计算，徽章带本地化可访问名与悬停提示
  （`参与 N 个文件的循环依赖`），浏览列表即可发现环。
- **测试**：370 例全通过；覆盖率数字见 `docs/coverage.md`。

## [0.89.0] - 2026-11-27

- **面板展示跳过文件数**：单库统计行在 `index.stats.skipped > 0` 时追加
  `跳过文件 N`，悬停提示说明原因（不可读或超过单文件上限）；为 0 时
  统计行不变。
- **测试**：369 例全通过；覆盖率数字见 `docs/coverage.md`。

## [0.88.0] - 2026-11-27

- **Svelte 单文件组件**：`.svelte` 复用 Vue 的脚本块提取，`<script
  context="module">` 与实例 `<script>` 均按源文件行号解析，标记与样式不产
  符号；`src/sfc.js` 导出名泛化为 `scriptBlockText`，面板展示 `Svelte`，
  卡片围栏用 `svelte`。
- **测试**：368 例全通过；覆盖率数字见 `docs/coverage.md`。

## [0.87.0] - 2026-11-27

- **面板搜索覆盖卡片正文**：卡片列表检索在标题/符号/标签/摘要/路径之外
  新增正文（职责、关键符号、陷阱）打分，只出现在正文里的词也能定位文件。
  正文与符号文本在构建行时一次小写（短字段同理），保证逐键搜索成本可控。
- **测试**：365 例全通过；覆盖率数字见 `docs/coverage.md`。

## [0.86.0] - 2026-11-27

- **跳过文件计数**：索引不再静默丢弃不可读或超大源码文件。
  `index.json` 新增 `stats.skipped` 与 `stats.skippedTooLarge`，warnings
  说明数量，`repowiki-index` 输出并在渲染中显示 `(N skipped)`，
  `repowiki-status` 在 Index 行追加 `N skipped`；取消未派发的位置不计入。
- **测试**：364 例全通过；覆盖率数字见 `docs/coverage.md`。

## [0.85.0] - 2026-11-27

- **Vue 单文件组件**：`.vue` 文件进入索引。新增 `src/sfc.js`，只保留
  `<script>` / `<script setup>` 块内容、其余行替换为空行，符号与 import
  提取直接复用 JS/TS 解析器且行号与源文件一致（template/style 不产符号、
  不建边）。相对导入、tsconfig 别名与工作区包名照常解析；符号规则同
  JS（函数/类/方法与导出常量），面板展示可读名 `Vue`。
- **测试**：362 例全通过；覆盖率数字见 `docs/coverage.md`。

## [0.84.0] - 2026-11-27

- **Hatch 导入根**：`pyproject.toml` 解析新增
  `[tool.hatch.build]` / `[tool.hatch.build.targets.wheel|sdist]` 的
  `packages` 列表，以包目录的父目录作为 Python 导入根（`src/foo` →
  `src`）；支持多行数组，单段包名（等于项目根）与 `..`/绝对路径忽略。
  至此 setuptools / PDM / poetry / Hatch 四类常见构建后端齐备。
- **测试**：359 例全通过；覆盖率数字见 `docs/coverage.md`。

## [0.83.0] - 2026-11-27

- **模块页标注循环依赖**：确定性模块页新增"循环依赖"节，列出与本模块
  双向 import 的模块；判断基于完整边计数（不受各方向前 8 条截断影响），
  无双向依赖的页面保持原样。
- **测试**：357 例全通过；覆盖率数字见 `docs/coverage.md`。

## [0.82.0] - 2026-11-27

- **面板详情展示出边**：卡片详情新增"依赖文件（import 级）"区块，与反向
  引用对称；有行号/符号的索引显示 `→ c.js:L3 (z)`，目标文件也反向引用
  本文件时用 `↔` 标记，两文件成环一眼可见；最多 8 行 + `另有 N 个`。
- **测试**：356 例全通过；覆盖率数字见 `docs/coverage.md`。

## [0.81.0] - 2026-11-27

- **循环依赖检测**：`src/cycles.js` 以强连通分量口径从 `index.edges`
  计算文件级循环依赖（迭代 Tarjan，深图不爆栈）；size ≥ 2 的组按大小
  降序输出，组内文件排序，并有界（10 组、每组 30 文件，均如实标记截断）；
  自引用与坏边忽略。
- **`repowiki-status` 报告循环**：新增 `cycles` 字段并渲染
  `Import cycles: a.ts ↔ b.ts (+N)` 或 `(none)`，不装额外工具即可看到
  架构环。
- **Wiki 合成注入循环上下文**：主题 prompt 携带最多 5 组循环（每组 6 个
  文件）并要求把循环依赖作为架构风险指出，无环时不得臆造。
- **测试**：355 例全通过；覆盖率数字见 `docs/coverage.md`。

## [0.80.0] - 2026-11-27

- **`repowiki-cards` 支持文件出边查询**：`imports=true` 返回命中文件的
  出边 `imports: [{path, line?, symbols}]`（附 `importsTruncated`，上限
  100 条），与 `references=true` 的反向引用互补。副作用导入保留（符号
  为空）、自引用跳过，结果按命中顺序再按边顺序输出，可复现。
- **测试**：346 例全通过；覆盖率数字见 `docs/coverage.md`。

## [0.79.0] - 2026-11-27

- **`repowiki-status` 展示模块依赖热点**：健康报告新增
  `moduleDependencies`（最多 10 条跨模块 import 边，来自
  `summarizeModuleRelations`），渲染为 `src → lib (3); …` 或 `(none)`，
  不必生成 Wiki 就能看到架构热点。
- **测试**：341 例全通过；覆盖率数字见 `docs/coverage.md`。

## [0.78.0] - 2026-11-27

- **Wiki 主题合成注入模块依赖**：主题 prompt 携带跨模块 import 边摘要
  （模块 → 模块计数，最多 15 条，由 `summarizeModuleRelations` 生成），并
  要求模型只使用这些方向。架构与数据流章节因此以索引进图为依据，减少
  臆造关系；同模块边忽略，按计数、路径排序，prompt 可复现。
- **测试**：340 例全通过；覆盖率数字见 `docs/coverage.md`。

## [0.77.0] - 2026-11-27

- **尖括号 include 经 include 根解析**：`#include <core/api.hpp>` 现在会被
  提取（标记为非相对），在 `include`/`src`/`inc` 根与项目根下查找，覆盖
  常见的 `-I include` 布局。引号形式仍先查文件目录；系统头
  （`<vector>`、`<stdio.h>`）因无索引文件命中仍不建边。宏与注释行保持
  忽略。
- **测试**：337 例全通过；覆盖率数字见 `docs/coverage.md`。

## [0.76.0] - 2026-11-27

- **模块页区分依赖方向**：确定性模块 Wiki 页把原来的“相关模块”拆成
  `依赖模块`（出边）与 `被依赖模块`（入边），各自按边数、路径排序并
  截断到 8 条，架构页可看出依赖流向。
- **测试**：337 例全通过；覆盖率数字见 `docs/coverage.md`。

## [0.75.0] - 2026-11-27

- **面板语言分布**：单库视图新增分布行（`JavaScript 12 · C++ 3 · …`），
  使用可读语言名、按文件数降序，最多 8 个 chip 并显示 `+N` 溢出计数。
  数据优先取 `index.stats.languages`，旧索引回退按文件行统计；只有一种
  语言时整行隐藏。
- **测试**：337 例全通过；覆盖率数字见 `docs/coverage.md`。

## [0.74.0] - 2026-11-27

- **Python `pyproject.toml` 自定义导入根**：索引读取
  `[tool.setuptools] package-dir`（内联表）、PDM 的字符串形式、
  `[tool.setuptools.packages.find] where = [...]` 与 `[tool.poetry]`
  的 `packages = [{ include = …, from = … }]`，把目录并入既有 `src`/`lib`
  约定的导入根。绝对路径与含 `..` 的值被忽略，坏配置不会把解析指到
  仓库外。
- **测试**：337 例全通过；覆盖率数字见 `docs/coverage.md`。

## [0.73.0] - 2026-11-27

- **面板可读语言名**：语言筛选与卡片详情展示 `JavaScript`、`C#`、`C++`
  等展示名，不再显示原始索引 id（`javascript`/`csharp`/`cpp`）。筛选值
  仍是原始 id，选择逻辑与读取不受影响；未知语言回退显示 id，不会消失。
- **测试**：335 例全通过；覆盖率数字见 `docs/coverage.md`。

## [0.72.0] - 2026-11-27

- **修复 Scala 多行签名**：参数列表跨多行、函数体在 `extends … {`、`=`
  或 Scala 3 `:` 之后开始的声明，现在得到正确的 `endLine` 与 `parent`
  归属。声明头扫描跟踪括号深度与字符串，忽略默认参数里的 `=` 与类型
  标注里的 `:`，并跨 `extends`/`with`/行尾 `(`/`,` 继续；缩进体以签名
  结束行（而非 `def` 行）为基准计算。
- **测试**：335 例全通过；覆盖率数字见 `docs/coverage.md`。

## [0.71.0] - 2026-11-27

- **嵌套 CMake 子项目**：参与技术栈汇总的不再只有根清单——任意层级
  `CMakeLists.txt`（嵌套上限 50 份）都会贡献 `find_package`：依赖次数
  累加进 `dependencyCounts.cmake`，技术条目保留各自清单来源，跨清单
  去重；项目名只取根清单，不随遍历顺序漂移。
- **测试**：334 例全通过；覆盖率数字见 `docs/coverage.md`。

## [0.70.0] - 2026-11-27

- **CMake 技术栈识别**：`CMakeLists.txt` 成为受支持的清单；`project()`
  提供项目名，`find_package(<Name>)`（大小写不敏感、去重）计入
  `dependencyCounts.cmake`。常见包映射到技术（Qt、Boost、OpenCV、Eigen、
  fmt、spdlog、Protocol Buffers、gRPC、Vulkan、SDL、SFML、GLFW、Catch2、
  GoogleTest、nlohmann/json、OpenSSL、zlib、SQLite、libcurl、libxml2、
  CUDA）；未知包只计数，不臆造技术名。
- **测试**：333 例全通过；覆盖率数字见 `docs/coverage.md`。

## [0.69.0] - 2026-11-27

- **C/C++ 支持（13 语言）**：`.c`、`.h`、`.cc`、`.cpp`、`.cxx`、`.hpp`、
  `.hh`、`.hxx`、`.ipp` 进入索引。符号覆盖 class/struct/union/enum/
  typedef（含匿名 typedef）、函数、类内方法、构造/析构、类外
  `Foo::bar` 定义与原型；支持多行参数、`static` 可见性与 `parent` 归属。
  引号 `#include "..."` 先按文件目录、再经 `include`/`src`/`inc` 根与
  项目根解析；尖括号系统头不建边，宏生成的声明按已知限制跳过。
- **测试**：332 例全通过；覆盖率数字见 `docs/coverage.md`。

## [0.68.0] - 2026-11-27

- **有界并行索引**：`buildIndex` 默认以 8 路并发读取/解析源码文件
  （`readConcurrency` 可覆盖，硬顶 16）。结果写回遍历位置，产物与串行
  完全一致（Git diff 顺序稳定）。取消后不再派发新文件，已在飞行的读取
  完成后仍上报 `aborted` 的部分结果。基准：本地同步 fs 上 5000 文件
  126ms → 120ms；结构收益主要在远程 `ctx.fs`（RTT 受限）场景。带延迟的
  fs 测试断言真实并发不超过上限，且并行输出与串行逐字段一致。
- **测试**：329 例全通过；覆盖率数字见 `docs/coverage.md`。

## [0.67.0] - 2026-11-27

- **修复 Ruby 裸 `require` 解析**：此前 `require 'billing/base'` 被当成
  相对当前文件目录，得到 `lib/billing/billing/base.rb`。现按 Ruby 的
  `$LOAD_PATH` 语义：先试任意层级 `lib/` 目录（按深度、字典序），再回退
  项目根，候选为 `.rb`、原路径与 `index.rb`。`require_relative` 与
  `./`/`../` 开头仍相对当前文件；聚合入口（`lib/billing.rb` require
  `billing/invoice`）现在能建边，外部 gem 仍不建边。
- **测试**：328 例全通过；覆盖率数字见 `docs/coverage.md`。

## [0.66.0] - 2026-11-27

- **SwiftPM 自定义 `path:` 目标**：索引解析 `Package.swift` 的 target
  声明（`.target` / `.executableTarget` / `.testTarget`，支持多行、字符串
  感知并剥离注释），`import 模块` 解析到声明目录下字典序最小的 Swift
  文件。显式声明优先于 `Sources/<Target>/` 约定（含声明目录无源码的
  情形）；依赖数组中的 `.target(name:)` 引用不会被误认为声明。
- **测试**：327 例全通过；覆盖率数字见 `docs/coverage.md`。

## [0.65.0] - 2026-11-27

- **Python 绝对导入依赖边**：`import a.b` / `from a.b import c` 在项目根
  与任意 `src`/`lib` 布局根下解析（候选根按深度、字典序排序，结果可复现）；
  `from 包 import 名` 优先同名子模块文件（`包/名.py`、
  `包/名/__init__.py`），符合 Python 导入语义；相对导入行为不变，
  标准库与第三方 import 仍不建边。
- **测试**：326 例全通过；覆盖率数字见 `docs/coverage.md`。

## [0.64.0] - 2026-11-27

- **JS/TS 别名与工作区依赖边**：索引额外读取 `tsconfig.json` /
  `jsconfig.json` / `tsconfig.*.json` 与嵌套 `package.json`（容忍 JSONC
  注释与尾逗号，上限 200 份配置）。非相对 import 依次解析：
  `compilerOptions.paths`（精确与 `*` 通配）与 `baseUrl` 绝对导入（就近
  配置优先，monorepo 包之间不串味）；工作区包名（`@acme/ui`、
  `@acme/ui/button`）经 `exports`（字符串/条件/数组回退/`./*` 通配）→
  `main`/`module`/`types` → `src/index`/`index`。外部包仍不建边；入口
  指向未索引构建产物时回退源码入口。
- **测试**：325 例全通过；覆盖率数字见 `docs/coverage.md`。

## [0.63.0] - 2026-11-27

- **修复大索引读取**：面板读取资产 JSON（index 与清单）改用 120 页预算
  （最多 60 万行），大型仓库的 index.json 不再因超过 12 页（6 万行）被
  截断成坏 JSON 而显示"读取失败"；仍超限时报
  `workspace-file/too-large`，而不是 JSON 解析错误。Markdown 页面保持
  12 页上限。
- **测试**：320 例全通过；覆盖率行 97.79%、分支 86.74%、函数 94.2%。

## [0.62.0] - 2026-11-27

- **卡片 prompt 注入项目上下文**：`repowiki-extract` 把项目名、技术栈
  （≤8）与模块路径（≤20）带进卡片 prompt，并要求模型在 `relatedModules`
  中复用这些真实模块路径，不臆造新名字。
- **Scala 3 `extension` / `given`**：extension 方法归属被扩展类型
  （不重复产出类型符号）；`given` 实例登记为 variable 并计算块范围，
  given 内的方法归属该实例。
- **测试**：319 例全通过；覆盖率行 97.84%、分支 86.84%、函数 94.2%。

## [0.61.0] - 2026-11-27

- **主题合成重试**：`repowiki-generate` 新增 `attempts`（1–3，默认 2）。
  模型抛错或返回空页面列表时按 200ms/400ms（上限 1s）可取消退避重试；
  结果报告 `attempts`/`retried`，渲染行标注重试次数。
- **索引变更计数**：`repowiki-index` 在 `reused` 之外新增 `added` /
  `changed` / `removed`，增量运行能看出实际变化（遍历被上限截断或取消时
  `removed` 恒为 0，因为未扫到不等于删除）。
- **重构**：`delayWithSignal` 收敛到 `src/util.js`，抽取与生成重试共用。
- **测试**：318 例全通过；覆盖率行 97.83%、分支 86.92%、函数 94.15%。

## [0.60.0] - 2026-11-27

- **Swift 本地 target 依赖边**：`import Core` 解析到
  `Sources/Core/`（兼容旧版 `Source/Core/`）的代表文件，SwiftPM 多 target
  仓库因此获得文件级依赖边、反向引用与面板引用行；子模块导入
  （`import Core.Models`）按首段解析到 `Core`；Foundation/XCTest 等外部
  模块不建边。
- **修复**：解析结果等于文件自身时不再产生自引用边（如 target 代表文件
  import 自己所在模块）。
- **测试**：317 例全通过；覆盖率行 97.8%、分支 86.7%、函数 94.14%。

## [0.59.0] - 2026-11-27

- **Wiki 增量合成**：`repowiki-generate` 比对 Wiki 清单里的卡片指纹与新增
  的已采信记忆指纹；两者一致且清单页面都在磁盘上时，主题合成直接跳过
  （不调用模型，返回 `skippedFresh: true`）；`force=true` 可强制重跑。
  卡片、记忆或页面缺失任一变化都会走正常生成，跳过时仍报告孤儿页。
- **记忆新鲜度告警**：`repowiki-status` 比对清单记忆指纹与当前已采信条目，
  Wiki 落后于记忆变化时给出告警，避免 `stale=0` 掩盖下一次会重新生成。
- **兼容**：Wiki 清单 v2 新增可选 `memoryDigest`（旧清单会重新生成一次）；
  module/all 粒度保持确定性，不做短路。
- **测试**：316 例全通过；覆盖率行 97.81%、分支 86.84%、函数 93.95%。

## [0.58.0] - 2026-11-27

- **面板符号搜索**：卡片列表搜索同时匹配索引里的符号名（权重次于标题），
  未生成卡片的文件也能用函数/类名定位；搜索框提示更新为
  "标题 / 路径 / 标签 / 符号"。
- **方法归属可见**：`repowiki-cards` 的命中方法带 `parent`（所属类型），
  输出 schema 与渲染文本都展示（如 `run (method:2, in Service)`）。
- **修复 Scala 3 缩进语法**：无花括号的类型体与 `def` 体（`object App:` /
  `def run(): Unit =`）按缩进推导范围，成员获得正确 `parent` 与
  `endLine`，不再被当成顶层函数。
- **测试**：314 例全通过；覆盖率行 97.8%、分支 86.76%、函数 94.05%。

## [0.57.0] - 2026-11-27

- **符号检索排序**：`repowiki-cards` 按名称匹配质量排序（精确 > 前缀 >
  子串；同一强度内公开/导出符号优先），文件按最佳命中排序，不再沿用
  索引顺序；无 query 时保持原有稳定顺序。
- **按语言检索**：`repowiki-cards` 新增 `lang` 与 `exportedOnly` 过滤；
  Repo Wiki 面板在索引含多种语言时显示语言下拉，按语言过滤卡片列表，
  切换工作区时自动清除失效选择。
- **测试**：311 例全通过；覆盖率行 97.8%、分支 86.83%、函数 94.02%。

## [0.56.0] - 2026-11-27

- **Wiki 章节 chips**：卡片详情"被 Wiki 引用"按章节渲染可点击 chip（最多
  4 个，溢出显示 `+N`）。点击 chip 打开页面并跳到该章节；页面标题按钮
  仍跳到首个被引章节；chip 的可访问名称带"页面 · 章节"上下文。
- **修复 Ruby 块范围**：heredoc 内容与 `=begin/=end` 块注释不再参与块
  配平（内容里的 `end` 不会提前截断 class/方法范围），注释掉的 def 不再
  被索引；`list << ITEM` 追加写法不会被误判为 heredoc 起始。
- **测试**：307 例全通过；覆盖率行 97.77%、分支 86.63%、函数 93.91%。

## [0.55.0] - 2026-11-27

- **Ruby 支持**：class/module/def（单例 `self.`、`?!=` 后缀、表达式体）、
  `attr_reader/writer/accessor` 属性与常量；`require`/`require_relative`/
  `load` 导入，本地 `.rb`/`index.rb` 建边；Gemfile 技术栈识别（Rails、
  Sinatra、RSpec、Puma、Sidekiq 等）。
- **Swift 支持**：class/struct/actor/enum/protocol/extension 与
  func/init/typealias；extension 方法归属被扩展类型；模块级 `import`
  （含 `@testable` 与子模块）只登记不臆造文件边；Package.swift 依赖识别。
- **Scala 支持**：class/case class/trait/object/enum 与 def；分组、
  `=>` 重命名、`as` 与 `._`/`.*` 通配导入经点分路径后缀解析；build.sbt
  依赖识别（Spark、Akka、Cats、ZIO、http4s、ScalaTest 等）。
- **范围变化**：索引语言 8 → 11；清单识别新增 Gemfile、Package.swift、
  build.sbt，`.rb`/`.rake`/`.swift`/`.scala` 纳入源码索引。
- **测试**：305 例全通过；覆盖率行 97.77%、分支 86.53%、函数 93.88%。

## [0.54.1] - 2026-11-27

- **面板运行快照**：单库统计行渲染知识清单里的最近一次抽取
  （`lastExtract`，含失败与重试数）；有失败时切换错误色并加
  `role="status"`，悬停可看本次运行时间。切换到无会话/无资产的工作区时
  快照清零，避免展示上一次的陈旧结果。
- **修复**：只生成过索引、尚无 `knowledge/` 目录的库此前会整页报读取
  失败，现按空卡片集呈现。
- **测试**：客户端用例覆盖快照行的成功态、失败态配色、清单缺失与
  "仅有索引"分支。

## [0.54.0] - 2026-11-27

- **抽取运行快照**：`knowledge/<locale>/_index.json` 升至 schema v2，新增
  `lastRun`（时间、抽取/跳过计数、孤儿、失败、重试、截断、并发、尝试次数、
  耗时）。
- **状态诊断**：`repowiki-status` 读取并展示 `lastExtract`，输出可读的
  "Last extract" 行；清单缺失时显示 none 而不报错。

## [0.53.2] - 2026-11-27

- **章节级 Wiki 深链**：点击 Wiki 引用会打开页面并滚动到首个被引用章节。
  客户端复用共享的标题锚点函数，Markdown 标题与滚动目标一致；手动选页/
  返回会清空目标章节。

## [0.53.1] - 2026-11-27

- **Wiki 引用可点击**：卡片详情"被 Wiki 引用"中的页面标题改为按钮，点击
  切换到 Wiki 页签并打开对应页面；按钮带 `aria-label`，兼顾键盘与读屏
  用户。桩 React 回归覆盖完整跳转链路。

## [0.53.0] - 2026-11-27

- **抽取失败重试与指数退避**：每个文件最多 `attempts`（1–3，默认 2）次模型
  调用；抛错或返回不可用结构时按 200ms/400ms（上限 1s）退避重试；模型明确
  `skip` 视为终态不重试。退避可被取消信号打断，取消不计入文件失败。
- **计划字段**：`repowiki-plan.json` 新增 `attempts` 并做归一化钳制；工具
  参数优先。结果返回生效的 `attempts` 与实际 `retried` 次数。

## [0.52.0] - 2026-11-27

- **有界并发抽取**：`repowiki-extract` 新增 `concurrency`（1–4，默认取
  `repowiki-plan.json` 或 1），并行派发多个文件的子代理。模型调用在资产锁
  之外，卡片写入仍逐张进入临界区；取消后不再派发新任务。失败清单按路径
  排序，保证并发运行输出可复现。
- **计划字段**：`repowiki-plan.json` 新增 `concurrency`，归一化并钳制到
  1–4；工具参数优先。

## [0.51.0] - 2026-11-27

- **C# / Kotlin / PHP 索引**：C#（class/interface/struct/record/enum、第一层
  方法与构造器）、Kotlin（class/data class/enum class/object/interface、fun、
  构造器、嵌套类型归属）、PHP（class/interface/trait/enum、方法与顶层函数）
  符号提取与可见性；支持语言增至 8 种。
- **本地依赖边**：C# `using`（global/static/别名）、Kotlin `import`
  （含 `.*` 与 `as`）经点分路径索引解析；PHP `use`（分组/function/const/
  别名）大小写不敏感匹配，字面量 `require`/`include`（含
  `__DIR__ . '/x.php'`）按文件相对路径解析。
- **Composer 技术栈**：`composer.json` 依赖映射到 Laravel、Symfony、PHPUnit、
  Doctrine、Guzzle 等，支持包名前缀兜底并计入 `dependencyCounts.composer`。

## [0.50.0] - 2026-11-27

- **Wiki 引用反查**：`repowiki-cards wikiReferences=true` 返回命中文件被哪些
  Wiki 页面/章节引用（`wikiReferences: [{path, slug, title, sections}]`，
  上限 100 条）；面板详情新增"被 Wiki 引用"，展示页面与章节；两者都只读
  `wiki/<locale>/_index.json`，不重读页面正文。
- **Wiki 清单 v2**：每页在页面级 `sources` 之外新增
  `sections: [{heading, sources}]`，支持章节级反查；v1 清单仍可读并降级到
  页面级。新增纯函数模块 `src/wiki-references.js` 与单测。

## [0.49.0] - 2026-11-27

- **行号级反向引用**：索引边新增 `line`（import/use/require 语句行），
  `repowiki-cards references=true` 的 `referencedBy` 升级为
  `[{path, line}]`（按路径、行号排序）；面板详情显示 `path:Lx`。
  schema v5 之前的旧索引自动降级为仅路径，不报错。
- **索引 schema v5**：`edges[].line` 正式入契约；读取兼容 v2–v4 并在内存
  补齐派生字段，下次索引写 v5。

## [0.48.0] - 2026-11-27

- **符号级反向引用**：`repowiki-cards` 新增 `references=true`，对每个命中符号
  返回"哪些已索引文件 import 了它"（`references: [{path, symbol, referencedBy}]`，
  上限 100 条并带 `referencesTruncated`）。语义为 import/use/require 级，
  不冒充调用图；跳过副作用导入与自引用。
- **面板反引用**：卡片详情新增"被引用（import 级）"区，直接由 `index.edges`
  计算，无额外远端读取；新增纯函数模块 `src/references.js` 与单测。

## [0.47.0] - 2026-11-27

- **多语言索引**：Go（函数/接收者方法/struct/interface/别名/导出常量）、
  Rust（fn/impl 与 trait 方法/struct/enum/type/const、`mod` 与嵌套 `use`）、
  Java（class/interface/enum/record、构造器与第一层方法），并记录可见性。
- **本地依赖边**：Go 按 `go.mod` module 前缀解析到包代表文件；Rust 按 crate
  根与 `mod`/`crate::`/`self::`/`super::` 约定解析；Java 支持通配符/static
  成员导入，经“类名索引 + 包后缀”匹配；外部或无法解析的 import 不建边。
- **JVM 技术栈**：识别 `pom.xml`、`build.gradle(.kts)`，Maven/Gradle 坐标
  映射到 Spring Boot、JUnit 5、Kotlin 等；artifact 未命中时按 groupId 前缀兜底。
- **Git 溯源与多语言产物**：索引新增 `git`（分支/提交，只读 `.git/HEAD`）与
  `stats.languages`，status 与面板展示；`repowiki-extract`/`-generate` 支持
  `locales: ['zh','en']`，按 `byLocale` 分语言汇报；索引 schema 升到 v4
  （v2/v3 仍可读并内存补齐）。另修复记忆 accept/reject 重写时标题重复的缺陷。

## [0.46.0] - 2026-11-27

- **工程门禁**：TypeScript `checkJs`（渐进式，新模块 `// @ts-check` + 公共
  `src/types.d.ts`）、ESLint flat config、`typecheck`/`lint` 脚本全绿。
- **CI 与安全**：Linux/macOS 阻塞 + Windows canary × Node 22/24；覆盖率门禁
  （行 ≥95、分支 ≥85、函数 ≥85）、密钥扫描、CodeQL、Dependabot、`npm audit`
  与 CycloneDX SBOM。
- **发布与文档**：发布脚本（干净工作区/WITH CHANGELOG/测试/本地 commit+tag，
  不 push）与 tag 发布工作流；CONTRIBUTING、SECURITY、runbook、兼容矩阵、
  基准文档；基准实测 1000 文件 32ms / 5000 文件 123ms。
- **ADR-0007**：数据版本（schema v3）与写入回读校验的契约说明。

## [0.45.0] - 2026-11-27

- **`.gitignore` 子集与零依赖 BM25 检索**：索引尊重根目录忽略规则并统计
  `ignored`；`repowiki-cards` 新增 `target=symbols|docs|all` 与 `includeMemory`，
  对卡片/Wiki/已采信记忆做排序检索并返回有界摘要。
- **模块级 Wiki 与清单**：`repowiki-generate` 支持 `granularity=theme|module|all`，
  模块页确定性生成（无模型调用），每次生成写 `wiki/<locale>/_index.json`。
- **陈旧/孤儿检测与诊断**：Wiki 页携带 `inputDigest`，面板按清单分组并标记孤儿；
  新增第 9 个只读工具 `repowiki-status` 汇总索引/卡片/Wiki/记忆/plan/锁状态。
- **面板体验**：搜索延迟过滤、分页（120 + 加载更多）、排序、标签筛选、Wiki 搜索、
  复制路径、页签语义与 `aria-live`、`/` 聚焦搜索。

## [0.44.0] - 2026-11-27

- **安全基线**：面板链接协议白名单（仅 `#`/`http(s)`/`mailto`，危险协议降级为
  文本）；所有资产写入改为写后回读校验，截断/后端正异常立即报错。
- **端到端取消**：索引与导入/导出接受 `AbortSignal`，取消时如实上报 `aborted`，
  索引取消不覆盖旧索引；长任务不再只能等超时。
- **索引 schema v3**：`module`/`modules` 正式入契约，v2 索引内存兼容读取，
  下次索引自动升级；记忆同名 slug 不同标题哈希共存、同标题覆盖并记录 `reviewedAt`。
- **锁范围收窄**（ADR-0005 修订）：extract/generate 的 LLM 派发在锁外，写前
  二次判定后在临界区写盘；index/import/edit/memory 保持整段锁。

## [0.43.0] - 2026-11-27

- **模块层级**（对齐 Qoder Repo Wiki，ADR-0006）：索引文件条目新增 `module`
  （目录归组，深度 ≤2），索引新增 `modules[]`（路径/父模块/直属文件数/直属符号数）。
  `repowiki-cards` 支持 `module` 过滤（含子模块）并返回模块树；
  `repowiki-extract` 额外写 `knowledge/<locale>/_index.json`（模块 → 卡片 slug
  的派生清单）。
- **可溯源引用**：卡片标注源文件与索引符号行号；Wiki 页面自动生成页级引用块、
  目录（≥2 节）与每节"章节来源"（相对路径 + 可选 `#Lx-Ly`）。LLM 返回的引用
  先经 `sanitizeSources`（卡片/索引白名单 + 合法行号形态）净化后渲染。
- **面板模块分组**：卡片页签新增"按模块分组"开关，兼容网格/列表视图；
  旧索引按文件路径实时推导模块。
- **并发写串行化**（phase-16 评审 O5，ADR-0005）：index/extract/generate/
  import/edit/memory 六个写路径按资产根进程内 FIFO 排队，并发工具调用或
  同目录多会话不再交错读-改-写；只读路径（cards/export/list）不加锁。
  已知限制（仅进程内、LLM 派发期间持锁）见 ADR。

## [0.42.0] - 2026-11-27

- **空状态优化**：改进空状态消息的样式和间距，使其与整体 UI 更协调一致。

## [0.41.0] - 2026-11-27

- **卡片列表样式优化**（用户反馈"列表视图下宽度太长了"）：将卡片行从带边框和圆角的卡片风格改为紧凑列表风格，用细化的 0.5px 下分隔线替代外接边框，减少内外边距，消除视觉上的厚重感，更符合传统列表视图的使用体验。

## [0.40.0] - 2026-11-27

- **知识卡片自动滚动到详情面板**（用户需求）：点击卡片后，详情面板会平滑滚动到页面视图中心，让用户能看到完整内容。已在测试环境中做防护。

## [0.39.0] - 2026-11-27

- **空状态主机模式**（practices.md 要求“复制宿主页面的间距、字号、颜色”）：
  空状态容器现在用 `padding: 48px 20px`，文本居中，颜色为
  tertiary 14px/1.6 行高。替代原有简略的 muted 段落。
- **卡片的统计文案使用 tertiary**（practices.md）：统计项字体改为 11.5px，
  行高 16px，颜色 tertiary，替代 12px/secondary。同时卡片行主文本权重从 600
  降到 500，间距从 10 改到 16 以匹配 host 行模式。

## [0.38.0] - 2026-11-27

- **总览行政用官方管理列表模式**（practices.md 点名：管理列表以插件管理页
  为参照）：对照其 CSS——无边框行 + 0.5px 发丝分隔（border-l2、末行无）、
  padding 12px 2px、间隔 16、标题 13.5px/500、次行等宽字体 11.5px/16 配
  label-tertiary。我们的行原为卡片片（边框+圆角+外边距）。--dsw-font-mono
  在官方样式中无 CSS 定义，官方页亦靠其回退链——直接使用同款回退链；
  label-tertiary 纳入漂移自检（15 令牌）。

## [0.37.0] - 2026-11-27

- **页面结构对齐参照页**（滚动 bug 开启的布局审计继续）：最近兄弟页
  （任务管理，与我们的入口同处自动化区）用两层结构——全宽滚动器 +
  内层居中 960 内容列，“让滚动条贴到视口边”。我们单层 960 滚动器在宽
  屏上滚动条浮在内容列内侧。重构为官方同款：外层掌滚动
  （height:100%、overflow-y/x、scrollbar-gutter:stable）、自绘底色
  （--dsw-alias-bg-base）与基础排版（14px/1.6）；内层 960 列 + 响应式
  clamp 内边距 + 48px 底部留白 + 顶条留白令牌。DOM 回归断言两层结构。

## [0.36.0] - 2026-11-27

- **macOS 顶部窗口条留白**（v0.35 布局审计同批）：官方 AppFrame CSS
  注明入口页需以 `--dsh-frame-top-clearance`（darwin 48px）补顶部留白，
  否则首行内容被交通灯/侧栏开关压住；两个参照页（插件管理/任务管理）
  均如此。页面根现用 `padding-top: calc(24px + var(--dsh-frame-top-clearance,
  0px))`（无该变量的平台回退原 24px），底部留白加宽到 48px 对齐参照页。
- 漂移自检扩展到 `--dsh-*` 布局令牌（定义源加布局包 AppFrame CSS），
  现追踪 13 个令牌（9 alias + 4 尺寸）。

## [0.35.0] - 2026-11-27

- **修复面板页面无法滑动**（用户反馈"知识库页面无法滑动，导致信息无法
  看见"）：页面根原为普通带 padding 的 div，而宿主 mainPanel 是
  `overflow:hidden` 的 flex 列——页面须自管滚动（从官方 AppFrame CSS 与
  PluginManagerPage 参照页实证：两者用 `height:100%` + `overflow-y:auto`，
  "头部与内容共用一个滚动器"）。页面根现带 `height:100%; box-sizing:
  border-box; overflow-y:auto; overflow-x:hidden`，整个面板可滚动。
  回归断言锁住根元素的滚动声明。

## [0.34.1] - 2026-11-27

- 修复 react-parity 导入 verify 脚本的进程退出副作用：CI 无 asar 时
  exit 3 杀死测试文件；本地有 asar 时 exit 0 造成**假通过**（断言从未
  执行）。脚本现在仅作入口运行时执行 main()，import 无副作用。
  （v0.34.0 tag 落在红提交上，修正在此版。）

## [0.34.0] - 2026-11-27

- **React 版本一致性守卫**（`test/react-parity.test.js`）：`npm outdated`
  提示 react 18.3.1 → latest 19.3.1，不盲目升级——解析 app.asar 证实
  宿主前端 bundle 内嵌 **React 18.3.1**，与 devDependency 精确一致
  （测试侧即运行时同一 API 面，无需追 19）。宿主未来升级分叉时本地
  测试转红，CI 无 asar 时跳过（同令牌漂移自检策略）。
- 核验 `npm audit`：0 漏洞（v0.17.0 的供应链声明历次刷新后仍成立）。
- 141/141。

## [0.33.0] - 2026-11-27

- **O7 卡片 slug 碰撞不再静默覆盖**（v0.32 评审延后项）：cardSlug 把
  'src/a b.js' 与 'src/a-b.js' 都归一为 'src-a-b'，第二张卡曾直接覆盖
  第一张。writeCard 现在先读目标文件 frontmatter，若记录的源路径不同则
  改用源路径 8 位哈希后缀写盘（后缀稳定，重跑不漂移）。
- **O2 复制失败携带原因**（同延后项）：copyTree 返回有界 failed 列表
  （{path, reason}，前 20 条），export/import 工具经 schema 透传并在
  render 中列出——“50 skipped”不再需要猜是哪些、为什么。
- 两条新回归（碰撞双卡落盘/失败明细），140/140。

## [0.32.0] - 2026-11-27

Host 侧独立代码评审（子代理通读全部 22 个 src 模块；记录见
`docs/checkpoints/phase-16-code-review.md`）发现的应修项与观察项：

- **F1 Wiki slug 净化**：LLM 输出的 page.slug 曾直接 posix.join，`../../../../tmp/evil` 可写出资产目录；新增 `wikiSlug()` 白名单净化（在 `wikiPath` 内强制，所有调用方自动安全）+ schema pattern 双重防线。回归：穿越尝试落盘仍在 wiki/<locale>/ 内。
- **F2 `hint` 字段入 schema**：六个工具的降级分支返回 hint 但 schema 声明 `additionalProperties:false`——宿主一旦校验 execute 结果则降级全塌。零行为变更。
- **F3 取消语义**：extract 每次派发子代理前检查 `exec.signal.aborted`（此前超时后继续派发并把剩余候选逐个记 failed，白烧 LLM 成本）；generate 写盘前同检；均返回 `Cancelled: …` 提示。
- **F4 capped 不再撒谎**：文件预算对全部路过文件计数（非仅源码），非源码文件耗尽预算时旧实现 `capped:false` 谎报完整；现以显式 stopped 标志求真。
- **F5 import 描述修正**：overwrite 一直是“合并不删除”，描述却写成 replace；改为如实描述（无行为变更）。
- **F6 memory accept/reject slug 白名单**：write 路径本有 slugifyMemory 净化，accept/reject 没有；不符合白名单的 slug 返回 invalid + hint。
- **O1 copyTree 深度上限 24**、**O6 maxFiles/limit 下界钳制**、**O8 提取 prompt 改四反引号围栏**（源码含 ``` 可逃逸三反引号注入指令）。
- 死代码清理（listKnowledgeFiles 无生产调用方、writeIndex 未用变量）；index.json 的 sizeBytes 注释更正为字符数（字段名保留兼容）。
- 共 4 条新回归（穿越/取消/预算诚实/白名单拒绝），138/138。

## [0.31.0] - 2026-11-26

- **记忆与 Wiki 详情的焦点对齐**（v0.30.0 卡片详情焦点管理的推广）：
  打开记忆条目或 Wiki 页面时聚焦返回按钮，关闭（按钮或 Escape）归还
  焦点。发现并处理了一个结构性差异：这两类详情是整面板切换，触发的列表
  条目会被卸载——直接归还焦点是对已分离节点的空操作（第一版测试恰好
  抓到）。归还前现在检查 `isConnected`，失联回退到对应页签按钮。
- 焦点助手（openWithFocus/closeWithFocus）被三类详情流复用。
- 真实语料 fixture 补记忆条目（memory/zh/ui-panel-state-machine.md），
  使记忆详情的 DOM 焦点回归可测（136/136）。

## [0.30.0] - 2026-11-26

- **详情焦点管理**（v0.27.0 评审留下的无障碍观察项）：打开卡片详情时焦点
  移到详情的关闭按钮（键盘用户可直接操作）；经按钮或 Escape 关闭后焦点
  归还触发的瓦片。焦点捕获用鸭子类型而非全局 `HTMLElement`（DOM 测试
  harness 只注入了 document，`instanceof` 会抛错并被 guard 吞掉——发布前
  测试失败先抓到了这一点）。
- 新增焦点回归测试（真实 click→聚焦关闭按钮→Escape→焦点归还瓦片），
  135/135。

## [0.29.0] - 2026-11-26

- 新增**版本一致性守卫**（`test/pack.test.js`）：package.json 版本必须与
  两份 CHANGELOG 的最新版本条目一致——只 bump 版本不写 changelog 从此是
  测试失败而非静默漂移。（它第一次运行就抓到了自己：我先 bump 了版本、
  还没写条目，套件直接红。）
- README（双语）测试计数 122 → 133（v0.23 以来已过期）。

## [0.28.0] - 2026-11-26

- **圆角改用宿主令牌**（practices.md 要求“复制同类宿主页面的间距/字号/
  行模式”）：审计官方 Plugin Manager 页 CSS，其控件与卡片用
  `--dsw-radius-sm/md`（8/12px，定义于主题包 base.css）。面板硬编码圆角
  现已令牌化：按钮/输入框/代码块 → radius-sm（原 8）、卡片/详情/页容器 →
  radius-md（原 10，与官方卡片圆角一致）、小徽章 → radius-xs（原 4）；
  状态点 50% 与标签 999 保持全圆。令牌缺失时回退原值。
- **漂移自检覆盖全部 `--dsw-*` 令牌**（不再只查 alias：现有 9 alias +
  3 radius = 12 个）。规则分两类：alias 颜色/语义令牌须有深色重定义，
  尺寸令牌存在即可；收集正则不再把文档注释里的 `var(--dsw-alias-*)`
  通配写法误当令牌。

## [0.27.0] - 2026-11-26

- **修复空结果文案 bug**（UI/UX 评审发现）：筛选或搜索为 0 行时面板固定
  渲染“该文件尚未生成知识卡片”，在“已生成/待更新”筛选或搜索无匹配时
  误导用户。现按上下文区分文案（emptySearch 带查询插值、按筛选的
  emptyCards/emptyGenerated/emptyDone/emptyStale），并加回归测试。
- 总览模式在页面重新可见时也刷新统计（此前只刷单库视图，生成完回来
  看到旧数字）；单库未选工作区补引导文案。
- 主按钮文字换官方 `--dsw-alias-label-on-color` 令牌（深色按钮底变浅时
  对比度有对应重定义），漂移自检随之覆盖 9 个令牌。
- test/icon.test.js 增加全出血 tile 断言（补评审指出的测试盲区；居中
  22x22 卡片与官方 forge-bundle 样本一致，保留）。
- 新增 `docs/checkpoints/phase-14-ux-review.md` 评审记录与保留观察项。

## [0.26.0] - 2026-11-26

- **图标对齐官方处理**（按 dsh-doc artwork.md 与两个官方一级样本）：
  - `icon.svg`：原为 96×96 全出血蓝色圆角 tile（官方明令 Plugin Manager
    自绘外框，插件不要画背景）；重绘为 36×36 画布 + 22×22 渐变卡片
    （#69B9FF→#324DE2，与官方 forge-bundle 图标同款）+ 白色书本字形。
  - 侧栏图标 `RepoWikiIcon`：由 96×96 固定配色改为 24×24 currentColor
    描边字形（fill=none），随侧栏文字色适配明暗主题。
- 语料 fixture 中图标描述同步；新增 `test/icon.test.js` 结构守卫
  （132/132）。图标渲染效果仍需用户在浏览器确认。

## [0.25.0] - 2026-11-26

- 新增**插件管理页详情页**（按官方 plugin-details 约定）：`docs/detail/DETAIL.md`
  （+中文版）恰为一行图片引用，配一张 text-free 640×300 特性图（源文件→符号
  索引→知识卡片与 Wiki 页面；无文字/字体/脚本/远程资源，自含浅色背景在深色
  主题也可读）。`locale/{en,zh}.json` 声明 `meta.detail`；`files` 只装
  `docs/detail`（内部 ADR/检查点文档不进包）。
- **元描述补全**：两语 `meta.description` 现含触发位置（侧栏“Repo wiki”入口）、
  新增的 LLM 请求（extract/generate 继承会话模型的子代理）、数据位置与关闭
  插件的影响。
- 测试更新：pack 守卫要求详情页三文件入包且内部文档仍排除；locale 守卫
  覆盖详情文档单行图片形式与 SVG 约定（130/130）。

## [0.24.0] - 2026-11-26

- 新增**打包完整性守卫**（`test/pack.test.js`）：跑 `npm pack --dry-run`
  断言产物含全部运行时文件（入口、客户端、loader patch、图标、双 locale、
  全部 `src/*.js`）并排除开发目录；`files` 字段手工维护，新增模块忘加时
  CI 此前无法发现。
- **漂移自检脚本自身被测试**（`test/verify-host-tokens.test.js`）：在临时
  目录构造合成 asar（真实 header + offset 布局），用 `DSH_APP_ASAR` 指向
  夹具，驱动 pass / 缺失 / 无深色三条路径——该脚本此前只在有真 asar 的
  机器上运行（CI 永远跳过），解析逻辑零回归保护。

## [0.23.0] - 2026-11-26

- **门面双语补齐**：新增 `CHANGELOG.zh-CN.md`（本文件，摘要式镜像并与英文版
  互链）；`README.zh-CN.md` 从 v0.20.0 同步到最新（令牌实证、漂移自检、npm
  scripts、目录结构、用例数）。
- **插件元数据更正**：`locale/{en,zh}.json` 的 meta 描述停留在 Phase 1
  （"提供 repowiki-index 与 repowiki-cards"），现改为完整能力描述并列出全部
  八个工具名。
- 新增 `test/locale.test.js` 门面一致性守卫（123/123）。

## [0.22.0] - 2026-11-26

- 新增**宿主主题令牌漂移自检**：`scripts/verify-host-tokens.mjs`
  （`npm run verify:host`）解析本机 app.asar，核对 client.js 引用的每个
  `--dsw-alias-*` 令牌在 dsh 自带 CSS 中仍有定义且有深色变体
  （`body[data-ds-dark-theme]`）。令牌清单从 client.js 自动收集，不过期；
  CI 无 app.asar 时 exit=3 跳过而非失败。同步落地为
  `test/host-tokens.test.js`（本机断言、CI 跳过）。
- 补 npm scripts（`test` / `test:coverage` / `verify:host`）；README 补
  升级回归流程说明。

## [0.21.0] - 2026-11-26

- **主题令牌从二手推断升级为一级实证**：直接解析 app.asar 提取官方
  CSS——`dsh-client-ui-theme/src/styles/design-platform.css` 定义全部 264
  个 `--dsw-alias-*` 令牌（每个含深色重定义），主前端壳消费 348 处，
  本插件 7+1 个令牌全部命中；方法与证据见 ADR-0004 §5。
- 修复用户反馈的"灰蓝状态点难区分"：已生成点改用语义令牌
  `state-done-primary`（紫 rgb(124,58,237)），smoke 测试加回归断言。

## [0.20.0] - 2026-11-26

- 新增**故障注入 DOM 测试套件**（8 例）：ErrorBoundary 在真实 React 下
  正向验证（渲染期抛错显示内联错误而非白屏）；加载失败→错误码插值+重试；
  单库无会话/无资产分支；总览逐工作区失败行；损坏远端结果不殃及整页；
  谎报 eof 的分页仍然正确。
- DOM 测试机械抽取为 `test/lib/dom-harness.mjs`。

## [0.19.0] - 2026-11-26

- 修复 `repowiki-extract` 结果缺 `skippedManual`/`orphaned` 字段
  （output schema 声明为必填，渲染层会打印 "undefined"）。
- 新增 LLM 执行路径的**契约级子代理桩**测试（`test/tool-llm.test.js`）：
  activation 契约、首轮写卡带 `sourceDigest`、digest 命中跳过、人工编辑
  保护、失败上报、Wiki 消费卡片；覆盖率 89.9% → 94.7%。

## [0.18.0] - 2026-11-26

- **多工作区总览**（ui-plan 切片 2）：面板默认总览模式，每行一个工作区
  （标题/路径/状态点/统计/最近索引时间），点击下钻单库视图。技术顾虑
  消解：每条目自带 `sessionIds`，复用既有按会话 scope 的读取通道。
- 修复主按钮 style 警告（shorthand/longhand 混用）。

## [0.17.0] - 2026-11-26

- 新增**真实 React 18 + jsdom 的 DOM 集成测试**：对真实 DOM 派发真实
  change/click/keydown 事件（React 合成事件根委托），闭合"点击无反应"
  的复现盲区——事件级接线验证健康。
- 新增 devOnly 测试依赖（react/react-dom/jsdom，均 MIT），不改变零运行
  时依赖形态；CI 安装 dev 依赖后跑套件。

## [0.16.0] - 2026-11-26

- 新增**真实语料客户端回归测试**：把本仓库自产的 `.dsh-repowiki/` 卡片
  灌入面板渲染路径（LLM 生成内容与手写 fixture 形态不同）。
- 新增**事件处理器兜底**：React 错误边界不捕获事件处理器抛错（表现为
  "点击无反应"），所有交互处理器包 guard，抛错/拒绝转为可读状态行。
- 新增 **CI 门禁**（`.github/workflows/tests.yml`，Node 22/24）：补齐方案
  §10.3-8 最后一条硬条款。

## [0.15.0] - 2026-11-26

- DRY 重构：`cwdOf`（8 处重复）、`resolveTarget`（2 处）、frontmatter
  编解码（3 处）收敛进 `src/util.js`，行为字节一致，净 −139 行。

## [0.14.0] - 2026-11-26

- 面板级 **ErrorBoundary**：渲染期抛错显示内联错误行而非白屏整个 main
  slot；`componentDidCatch` 以 `repowiki:` 前缀写 console。

## [0.13.1] - 2026-11-26

- 修复深色模式：此前使用的 `--dsw-alias-color-*` 令牌名在本机构型不存在，
  所有 `var()` 回退浅色字面量（用户看到的 wiki `a.js` 白底白字）。换成
  官方页面验证过的令牌名（label/bg-layer/border/state-*）。

## [0.13.0] - 2026-11-26

- Wiki 与记忆详情改为**排版文字渲染**（零依赖 Markdown 渲染器）而非源码；
- 卡片详情展示完整正文（摘要之外的用途/关键符号/陷阱/关联模块）。

## [0.12.0] - 2026-11-26

- 面板新增 **Memory 页签**：列出记忆条目（状态徽章着色）并查看原文；
- 会话记忆三出口齐备（生成汇总 v0.10.0 / 检索 v0.11.0 / 面板本版）。

## [0.11.0] - 2026-11-26

- `repowiki-cards` 新增 `includeMemory`：把已 accept 的记忆条目按同一查询
  附到检索结果。

## [0.10.0] - 2026-11-26

- `repowiki-generate` 读取已 accept 的记忆作为项目约定/决策注入综合
  prompt，输出 `memoriesRead` 报告用量。

## [0.9.0] - 2026-11-26

- 新增 `repowiki-edit`：手工卡片 `create`（路径可不在索引内）与 `update`，
  均置 `manuallyEdited` 停止自动刷新；纯文件操作无模型调用。

## [0.8.1] - 2026-11-26

- 修复面板读取：`remote.workspaceFiles` 返回 RemoteResult
  （`{ok,value}`/`{ok:false,error}` 且永不 reject），此前直取 payload 导致
  全部加载失败（伪 `workspace-file/bad-read`）。

## [0.8.0] - 2026-11-26

- 新增 `repowiki-memory` 工具：会话知识写入 `.dsh-repowiki/memory/<locale>/`
  + `list`/`accept`/`reject` 审核闭环；偏离方案（投影候选→模型显式写入）
  记录于 `docs/checkpoints/phase-4a.md`。

## [0.7.0] - 2026-11-26

- 面板切片 3：**待更新检测**（digest 不一致的卡片计入提示并加 Stale 筛选）
  与 **Wiki 页签**。

## [0.6.0] - 2026-11-26

- 新增 `repowiki-export`/`-import`：整树快照备份/还原，overwrite 保护、
  index 兼容校验；Phase 3 完成。

## [0.5.1] - 2026-11-26

- 人工编辑保护（`manuallyEdited` 卡片不被自动刷新）与孤儿卡计数上报。

## [0.5.0] - 2026-11-26

- **内容 digest 增量重建索引**（sha256 前 12 位；未变化文件复用旧条目）；
- 卡片 frontmatter 记 `sourceDigest`，源文件变化才刷新。

## [0.4.0] - 2026-11-26

- Repo Wiki 面板切片 1：统计、全部/已生成/未生成筛选、搜索、网格/列表、
  卡片详情（Escape 关闭）。

## [0.3.0] - 2026-11-26

- Web 客户端模块：侧栏入口 + 独立页面 + 四个生成动作（经
  `ctx.uiWorkspace.startSession`，ADR-0004）。

## [0.2.0] - 2026-11-26

- 新增 `repowiki-extract`（每文件一个 spawn 子代理生成知识卡片）与
  `repowiki-generate`（消费卡片综合 Wiki）+ 项目级 plan 配置。

## [0.1.0] - 2026-11-25

- `repowiki-index`（零 LLM 确定性符号索引）+ `repowiki-cards`（跨会话检索）；
- 零 npm 运行时依赖、零构建工具。
