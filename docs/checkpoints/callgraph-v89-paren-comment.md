# 解析器 v89：圆括号导入头行注释不吞首个符号（0.415.0）

## 目标

多行圆括号 from-import（`from x import (\n a,\n b,\n)`）自 v77 起拼接，
但头行带行尾注释时（开括号后紧跟的极常见 `# noqa: E402` lint 豁免），
注释文本粘到首个符号名上（`# noqa: E402 check_postcondition_consistency`），
`#` 前缀检查把整个首个符号丢弃——导入边缺该符号，调用归因失去绑定
（AITester 的 smt_witness_batch.py：`solver = check_postcondition_consistency`
+ `solver(...)` → 未解析，另有 14 个同型站点）。

## 根因

`joinParenImportNames` 的多行拼接路径把头行的 names 段（原样含注释）
作为 parts[0]，拼接后首个符号名变成 `# noqa: E402 check_...`；随后
split 循环的 `part.startsWith('#')` 检查将其整体跳过。v77 的测试覆盖了
括号内尾随注释（中间行），未覆盖头行注释形态。

## 决策

- `joinParenImportNames` 拼接前从头部 names 段剥离行尾注释
  （`names.replace(/\s+#.*$/, ' ')`）——单行形态（`from x import (a, b)
  # c`）的尾注释本就由 split 循环的 replace 处理，行为不变；多行形态
  的头行注释在拼接点剥离。

## 量化（diag:calls，v88 → v89，调用/未解析/歧义/外部）

- AITester：30,867/392/3,289/58,191 → **30,882**/**386**/**3,280**/
  58,191 —— **+15 真边、−6 未解析、−9 歧义**（均经恢复的导入绑定：
  solver/func 等 → spec_smt.py 的 check_* 函数，抽查验证）。
- skillspector：5,286/113/160/8,267 → **5,286**/113/160/8,267（不变）。

## 验证

- 新增 1 个测试（`test/deps.test.js`）：头行注释形态保留首个符号
  （`from src.specs.spec_smt import (  # noqa: E402`）。
- 门禁：全量串行测试通过（1738/1738，含 1 个新测试）；覆盖率
  99.90/93.08/98.36（阈值 95/85/85）；lint、typecheck、scan:secrets、
  verify:wiki、verify:arch（max complexity 14）、verify:host、
  git diff --check 全通过。
- 发布：`chore(release): v0.415.0`，本地 tag `v0.415.0`（未推送）；
  基准报告 `docs/benchmarks-callgraph.md` 已按 v0.415.0 / 解析器 v89
  重新生成。

## 已知债务（后续轮次候选）

1. `get`(1,000)/`add`(500) 歧义仍是 AITester 最大宗（v79 债务 #1
   延续）：局部容器 receiver（`row.get`/`task.add`）无构造/标注
   证据，需要数据流/返回类型推断——词法分析诚实不可覆盖。
2. 多来源具名再导出的沿链收窄组合歧义（v83 债务 #2 延续）。
3. 实例属性别名的遮蔽（self.handler 同时是类属性与方法内局部绑定）
   按类记录优先——与 bare 口径的局部优先不对称（v78 债务 #5 延续）。
4. 四段及以上链（`pkg.mod.Class.method`）与嵌套类
   （`Class.Inner.method`）：无逐段证据，保持未解析（v87 债务 #4
   延续）。
5. `solver` 形态的多绑定 bare 引用（同作用域两次绑定不同函数）：
   归因目标并集为 2 → 歧义（诚实——运行时按分支择一），不可再收窄。
