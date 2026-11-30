# 检查点 275：未解析调用诊断与 Python 外部扩面（v0.299.0）

## 目标

上一轮把"影响面"补完整之后，回到调用图的主线：`callsUnresolved` 还剩多少、
下一处系统性缺口在哪。此前只能靠临时脚本猜测；本批先让索引**自报明细**，
再按数据做一轮分类扩面。

## 诊断能力（不改变索引产物）

`buildCallEdges(files, edges, diagnostics)` 新增可选第三参数：传入数组时，
每个 unresolved 调用点追加 `{path, line, name, receiver, lang}`。

- 索引与影响面调用不传该参数，运行时路径零额外开销；
- 明细**不写入索引**（不改变 schema、不让索引变大）；
- 新增 `npm run diagnose:calls -- <目录 ...>`（dev-only）建索引后聚合
  前 30 项，按名称、接收者、语言、文件四个维度输出，并校验脚本侧
  `unresolved` 与 `index.stats.callsUnresolved` 完全一致（防口径漂移）。

## 数据结论（AITester / skillspector）

诊断显示剩余未解析头部并不是"难归因的真实缺口"，而是两类可判定的外部 API：

1. dict 视图/集合操作：`rows.items()`（AITester 704 条）；
2. unittest/mock 断言族：`assertIsNone`、`assertRaisesRegex`、
   `assert_called_once_with` 等（两仓库合计约 250 条）；
3. logging 级别方法：`logger.warning()`（AITester 284 条）；
4. 已知模块对象：`click.option()`、`importlib.import_module()`、
   `yaml.safe_load()`、`typer.*`、`httpx.*` 等。

这些名字在仓库里**没有同名定义**时，不可能指向本仓库符号，因此归入
external（"已知正确不建边"），而不是继续算召回缺口。

## 实现

- `PYTHON_BUILTIN_METHODS` 增补：
  - 容器：`items/keys/values/get/update/add/discard/union/intersection/difference/issubset/issuperset`；
  - unittest/mock 断言族：`assertIn`…`assertWarns`、`assert_called*`、
    `assert_awaited*`；
  - logging：`debug/info/warning/error/critical/exception`。
- `PYTHON_MODULE_RECEIVERS` 增补：`importlib`、`click`、`typer`、`yaml`、
  `httpx`、`tomllib`、`mock`。
- 既有守卫不变：调用名命中仓库任意符号（含 class/type）就不判外部；
  非 Python 语言不套用这套白名单。
- 解析器版本 42 → 43（已有索引需重建一次），schema 不变。

## 实测（calls / ambiguous 完全不变，unresolved 1:1 转入 external）

| 仓库 | unresolved | external |
|---|---|---|
| AITester | 2,658 → 1,464（-1,194） | 36,407 → 37,601（+1,194） |
| skillspector | 1,500 → 980（-520） | 6,788 → 7,308（+520） |
| 本仓库（无 Python 文件） | 1,063 不变 | 10,487 不变 |

## 有意不做

- **赋值来源推断**（`_TOKEN_RE = re.compile(...)` → `_TOKEN_RE.findall()` 算
  外部；`loader = SourceFileLoader(...)` → `loader.exec_module()`）：这是剩余
  头部的真正来源，但需要索引记录 receiver 的赋值来源，属于新结构而不是白名单
  扩充，留作下一处结构性缺口。
- 不把诊断明细写进 status/索引：明细是维护工具，不是仓库事实。

## 验证

- `LANG=en npm test` / `LANG=zh npm test`：全绿（新增 3 例：扩展分类、
  同名本地定义优先、诊断收集器只记 unresolved）；
- `coverage:check`、`lint`、`typecheck`、`scan:secrets`、`verify:host`、
  `verify:wiki`、`verify:arch` 全部通过；
- `bench:report` 已重新生成（解析器 v43）；
- 解析器升级后本地索引重建为 149 文件，架构基线随之刷新（152 个高复杂度
  函数 / 最大复杂度 1440；此前的 142 是对着 142 文件旧索引算的，行号已漂移），
  `verify:arch` 通过；`verify:wiki` 重算 graphDigest 后 45 条引用零漂移。
