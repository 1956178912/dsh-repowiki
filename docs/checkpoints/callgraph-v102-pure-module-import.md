# 解析器 v102：纯模块导入的模块对象绑定（0.427.0）

## 目标

`import config`（Python，无 as 别名、imported 为空）与 `import config from
'./m'`（JS default）绑定本地名到整个模块对象，但 collectEdgeSymbols（仅具名
导入）与 collectModuleAliasBindings（仅 dotted 别名）都不登记绑定——
`config.LLMConfig(...)` receiver 调用无导入绑定，构造归因保持未解析。

## 根因

1. `buildImportBindings` 的三条登记路径各管一形态：collectEdgeSymbols 收
   具名导入（`from x import y`）、collectModuleAliasBindings 收 dotted
   别名（`import a.b as c`）、namespace 分支收 `import * as ns`——纯模块
   导入（`import config`）无具名符号、无别名、无 namespace，三条都不命中。
2. receiverScope（构造归因的文件限定）依赖导入绑定——无绑定即 null，构造
   调用保持未解析。

## 决策

- `pureModuleLocalName`：识别纯模块导入的本地绑定名——Python
  `import config`（单段 specifier、imported 空、无别名）、JS
  `import config from './m'`（imported 的 `default:` 前缀段）；dotted 纯
  导入（`import pkg.mod`）绑定顶层包、receiver 形态够不到，不登记。
- `importEdgeRecord` 携带 `moduleLocal`；`buildImportBindings` 登记为
  模块对象绑定（addModuleObjectBinding——与 namespace 绑定同路径）。

## 量化（diag:calls，v101 → v102，调用/未解析/歧义/外部）

- AITester：30,964/358/3,226/58,191 → **30,966**/**356**/**3,226**/
  58,191 —— **+2 真边、−2 未解析**（test_base_agent_pure_logic.py 的
  `config.LLMConfig(...)`——6 条边现已解析，此前 195/210 两条 receiver
  调用未解析）。
- skillspector：5,316/112/131/8,267 → **5,316**/112/131/8,267（不变）。

## 验证

- 新增 1 个测试（`test/callgraph.test.js`）：纯模块导入的本地名收窄
  receiver 构造调用到模块文件的类。
- 门禁：全量串行测试通过（1757/1757，含 1 个新测试；首轮 1 处失败为
  计时抖动，复跑全过）；覆盖率 99.89/92.98/98.38（阈值 95/85/85）；
  lint、typecheck、scan:secrets、verify:wiki、verify:arch（重建索引后
  max complexity 14）、verify:host、git diff --check 全通过。
- 发布：`chore(release): v0.427.0`，本地 tag `v0.427.0`（未推送）；
  基准报告 `docs/benchmarks-callgraph.md` 已按 v0.427.0 / 解析器 v102
  重新生成。

## 已知债务（后续轮次候选）

1. `get`(1,000)/`add`(500) 歧义仍是 AITester 最大宗（v79 债务 #1
   延续）：局部容器 receiver（`row.get`/`task.add`）无构造/标注
   证据，需要数据流/返回类型推断——词法分析诚实不可覆盖。
2. 多来源具名再导出的沿链收窄组合歧义（v83 债务 #2 延续）。
3. 实例属性别名的遮蔽（self.handler 同时是类属性与方法内局部绑定）
   按类记录优先——与 bare 口径的局部优先不对称（v78 债务 #5 延续）。
4. 四段及以上链（`pkg.mod.Class.method`）与嵌套类
   （`Class.Inner.method`）：无逐段证据，保持未解析（v87 债务 #4 延续）。
5. 动态导入的非常量参数（`import_module(module_var)`）：运行期才知
   模块，保持未解析（诚实）。
6. 闭包链上溯的绑定作用域有多类记录（沿链见到多个类）：诚实未解析
   （v98 的深化方向——沿调用点作用域链精确筛）。
