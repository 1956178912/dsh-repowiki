# 解析器 v105：工厂返回注解与跨文件工厂表（0.430.0）

## 目标

两个缺口一次闭合：
1. **注解缺口**：`get_event_bus() -> EventBus` 返回模块级单例（
   `return _bus`）——body 构造扫描看不到 `return Class()` 形态，工厂表
   漏记，`bus.clear(...)` 保持歧义。
2. **跨文件缺口**：工厂表按定义文件索引，但 factoryTypeFor 按站点
   文件查询——event_bus.py 的工厂对 scripts/tools/ 的调用点不可见。

## 根因

1. extractFactoryReturns 只扫描函数体的 `return Class(...)`——返回
   注解（`-> ClassName`）是另一形态（单例/惰性初始化），未采集。
2. factoryTypes（文件 → 工厂表）与 factoryTypeFor（按站点文件查询）的
   键空间不一致——跨文件工厂（工厂定义与调用点不同文件）查不到。

## 决策

- extractFactoryReturns 同批采集签名注解（`-> ClassName` / `-> ClassName
  | None`）与 body 构造；同函数多来源不一致（条件分支）不记录（保守）。
- buildFactoryTypesByName：全局工厂表（producer 名 → 跨文件返回类
  并集；冲突保守不用）；factoryTypeFor 站点文件表优先、全局表回退。

## 量化（diag:calls，v104 → v105，调用/未解析/歧义/外部）

- AITester：31,086/356/3,085/58,191 → **31,107**/**356**/**3,085**/
  58,191 —— **+21 真边**（`bus.clear/stats(...)` 经 get_event_bus、
  `agent._call_llm(...)` 经注解工厂等，抽查验证：e2e_probes_platform.py 的
  7 条 bus 边现已归因到 event_bus.py 的 EventBus 方法）。
- skillspector：5,320/112/126/8,267 → **5,320**/112/126/8,267（不变）。

## 验证

- 新增 1 个测试（`test/callgraph.test.js`）：跨文件工厂 + 返回注解收窄
  receiver 调用到类的同名方法。
- 门禁：全量串行测试通过（1760/1760，含 1 个新测试）；覆盖率
  99.90/93.00/98.38（阈值 95/85/85）；lint、typecheck、scan:secrets、
  verify:wiki、verify:arch（重建索引后 max complexity 14）、verify:host、
  git diff --check 全通过。
- 发布：`chore(release): v0.430.0`，本地 tag `v0.430.0`（未推送）；
  基准报告 `docs/benchmarks-callgraph.md` 已按 v0.430.0 / 解析器 v105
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
