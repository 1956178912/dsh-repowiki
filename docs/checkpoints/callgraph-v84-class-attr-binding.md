# 解析器 v84：模块级类属性绑定的 self.attr 归因（0.410.0）

## 目标

AITester executor 模式的系统缺口：`ExecutorAgent._execute_docker =
execute_docker`（模块底部运行期类属性赋值）后的
`self._execute_docker(...)` 无可用证据——`self.` 属性赋值只在方法内
记录来源（owner 为所属类），模块底部的 `Class.attr = fn` 绑定不进
receiverOrigins，调用回落按变量名匹配（未解析——`_execute_docker`
本身无定义）。

## 根因

1. `parseBindings` 的属性赋值模式只有 self/this/cls 根（语言分支内），
   模块级的 `X.attr = rhs`（X 是类名）不匹配任何模式。
2. `self.x: T = …` 注解形态（冒号隔断）不匹配属性赋值正则。
3. `X.attr = staticmethod(fn)` 的 rhs 是包装调用——fn 本体才是真实
   引用，包装器本身不是符号。

## 决策

- `parseBindings` 增加共享的模块级类属性模式（语言分支之后，两种
  语言同判）：`X.attr = rhs`，owner 记为被赋值的类名（root 字段），
  仅模块顶层登记（函数内的 `obj.attr = …` 是局部对象变更，不登记）。
- staticmethod/classmethod/property 包装解包取参数本体（fn 是真实
  引用）；包装目标在绑定文件内不可见时保守不猜（与裸标识符引用同
  口径）。
- self/this/cls 属性赋值正则放宽可选类型注解（`self.x: T = …`）。
- 消费侧零改动：v80 的 self 分支按调用名查 lookupOrigin，类层查询
  命中新登记的类属性记录，v78 引用规则归因。

## 量化（diag:calls，v83 → v84，调用/未解析/歧义/外部）

- AITester：30,611/428/3,511/58,189 → **30,613**/**426**/3,511/58,189
  —— **+2 真边**（_execute_docker/_execute_sandboxed → executor_modes
  的 execute_docker/execute_sandboxed），四轮解析器迭代以来的首个
  非零语料增量。
- skillspector：5,195/137/229/8,265 → **5,195**/137/229/8,265（不变）。
- staticmethod 包装的 4 个站点（_build_error_info/_parse_coverage/
  _cleanup_temp_file/_cleanup_sandbox）目标在 executor.py 内不可见
  （executor_output/executor_runtime 经 executor_modes 中转，无直接
  导入）——保守不猜是正确行为，不强行跨文件猜。

## 验证

- 新增 5 个测试（`test/callgraph.test.js`）：模块级类属性绑定记
  来源（owner=类、ref、staticmethod 解包）；self.attr(...) 归因跨
  文件；包装目标不可见保守不猜；注解属性赋值记来源；端到端
  buildIndex（executor.py 形态）。
- 附带架构债务偿还：`parseBindings`（v84 的类属性分支）复杂度 17
  超阈值——Python 与 JS 家族绑定抽为 `pythonBindings` / `jsBindings`
  helper（类属性绑定抽为共享的 `classAttrBinding`），复杂度回到 14、
  高复杂度函数归零，verify:arch 恢复 PASS（score 65）。
- 门禁：全量串行测试通过（1719/1719，含 5 个新测试）；覆盖率
  99.88/93.02/98.36（阈值 95/85/85）；lint、typecheck、scan:secrets、
  verify:wiki、verify:arch（重建索引后 max complexity 14）、verify:host、
  git diff --check 全通过。
- 发布：`chore(release): v0.410.0`，本地 tag `v0.410.0`（未推送）；
  基准报告 `docs/benchmarks-callgraph.md` 已按 v0.410.0 / 解析器 v84
  重新生成。

## 已知债务（后续轮次候选）

1. `get`(1,426)/`add`(684) 歧义仍是 AITester 最大宗（v79 债务 #1
   延续）：receiver 是局部容器/循环变量，需要数据流/返回类型推断。
2. staticmethod 包装目标的跨文件中转解析（executor.py 经
   executor_modes 中转 executor_output/executor_runtime）：包装目标
   在绑定文件内不可见时止步——可经导入绑定的传递解析（mod.fn 的
   fn 再经 mod 的导入绑定解析），与 v78 裸标识符的导入绑定口径
   同构。
3. 多来源具名再导出的沿链收窄组合歧义（v83 债务 #2 延续）。
4. 实例属性别名的遮蔽（self.handler 同时是类属性与方法内局部绑定）
   按类记录优先——与 bare 口径的局部优先不对称（v78 债务 #5 延续）。
