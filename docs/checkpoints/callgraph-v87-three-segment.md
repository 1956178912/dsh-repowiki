# 解析器 v87：纯引用三段链的归因（0.413.0）

## 目标

`original_execute = exec_mod.ExecutorAgent.execute`（导入别名模块绑定 →
类 → 方法，monkey-patch 保存/恢复模式）后的 `original_execute(...)`
未解析——引用归因两段链封顶（`Class.method` / `mod.fn`），三段及以上
无逐段证据。v78 债务 #1 的前置条件（模块路径绑定）自 v81 起已具备。

## 根因

`referenceTargetCandidates` 对两段链封顶（`segments.length > 2`
返回空）——`mod.Class.method` 的链根（mod）经唯一导入绑定解析到仓库
文件、中段（Class）是该文件声明的类，两段证据齐备，但形态判定直接
拒绝。

## 决策

- `referenceTargetCandidates` 增加三段链分支：链根经唯一导入绑定
  （fileBindings）解析到仓库文件、中段是**该文件内声明的类**
  （classPaths 校验）——归因到该类在绑定文件中的同名方法。
- 保守边界：绑定多来源、类不在绑定文件（包代表文件与定义文件分离）、
  无同名方法均保持未解析；四段及以上与嵌套类（`Class.Inner.method`）
  仍无逐段证据。

## 量化（diag:calls，v86 → v87，调用/未解析/歧义/外部）

- AITester：30,643/394/3,511/58,191 → **30,645**/**392**/3,511/58,191
  —— **+2 真边**（run_b8_injection.py 的 monkey-patch 保存/恢复站点
  → executor.py 的 ExecutorAgent.execute，抽查验证）。
- skillspector：5,217/113/229/8,267 → **5,217**/113/229/8,267（不变）。

## 验证

- 新增 3 个测试（`test/callgraph.test.js`）：三段链归因到绑定文件的
  类方法；保守边界（多来源绑定/类不在绑定文件/无同名方法）；端到端
  buildIndex。
- 门禁：全量串行测试通过（1732/1732，含 3 个新测试）；覆盖率
  99.90/93.10/98.36（阈值 95/85/85）；lint、typecheck、scan:secrets、
  verify:wiki、verify:arch（max complexity 14——三段分支未推高超阈值）、
  verify:host、git diff --check 全通过。
- 发布：`chore(release): v0.413.0`，本地 tag `v0.413.0`（未推送）；
  基准报告 `docs/benchmarks-callgraph.md` 已按 v0.413.0 / 解析器 v87
  重新生成。

## 已知债务（后续轮次候选）

1. `get`(1,426)/`add`(684) 歧义仍是 AITester 最大宗（v79 债务 #1
   延续）：receiver 是局部容器/循环变量（oracle_quality_replay.py 的
   460 处），需要数据流/返回类型推断——词法分析诚实不可覆盖。
2. 多来源具名再导出的沿链收窄组合歧义（v83 债务 #2 延续）。
3. 实例属性别名的遮蔽（self.handler 同时是类属性与方法内局部绑定）
   按类记录优先——与 bare 口径的局部优先不对称（v78 债务 #5 延续）。
4. 四段及以上链（`pkg.mod.Class.method`）与嵌套类
   （`Class.Inner.method`）：无逐段证据，保持未解析。
