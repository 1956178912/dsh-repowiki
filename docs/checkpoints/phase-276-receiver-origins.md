# 检查点 276：receiver 来源证明（v0.300.0）

## 目标

上一轮明确留下的缺口：**赋值来源推断**。`_TOKEN_RE = re.compile(...)` 之后的
`_TOKEN_RE.findall()`、`loader = SourceFileLoader(...)` 之后的
`loader.exec_module()` 仍落在 unresolved 桶里；它们不是"难归因"，而是索引外
工具的返回值。本批让索引记录 receiver 的**来源绑定**，并据此证明外部。

## 诊断（v0.299.0 基线）

`diagnose:calls` 的 by receiver 头部：AITester `loader(36)`、`match(162)`、
`_TOKEN_RE` 类正则变量、`zf(10)`；skillspector 同类形状。这些名字都是函数内
赋值或循环变量的结果，此前没有任何证据可查。

## 实现

### 索引产物

`files[].receiverOrigins = [{name, producer, line, owner}]`：`owner` 为空串表示
模块顶层，类名表示类体属性（`self.x` / `this.x`）。只为本文件真正当 receiver
用过的名字提取，不为每个变量建表。

### 提取（`extractReceiverOrigins`，与调用点同一遍遮蔽）

- 赋值：`x = producer(...)`，含类型标注 `x: T = producer(...)`；
- `for x in producer(...):`；
- `with producer(...) as x, producer2(...) as y:`（按顶层逗号拆分，括号内逗号不拆）；
- 类体属性：`self.x = producer(...)` / `this.x = producer(...)`（owner 归到所属类）。

只接受**单表达式调用链**做 producer；右侧不是调用（字面量、容器、二元表达式、
三元）一律丢弃。同一作用域多次绑定时，只有 producer 全一致才保留；同名形参
（`collectParameterNames` 扫 `def`/`function` 签名）一律放弃。模块顶层与类体
绑定额外要求"全文件仅此一次绑定"，避免局部重绑定被内层误认领。

### 证明（`producerProof` + `lookupOrigin`）

查找顺序：本函数/方法 → 所属类（`ownerParent`）→ 模块顶层。命中后逐层判定：

- 根名命中仓库任何符号/类 → 不判外部（仓库代码可能被包装）；
- `DYNAMIC_PRODUCER_ROOTS`（`require`、`importlib`、`functools`、`copy`、
  `pickle`、`getattr`、`eval` 等）→ 不判外部；
- 已知模块 receiver、Python 内置/标准库类型、外部导入绑定名 → 成立；
- 可沿本地绑定回溯一层（`pattern = re.compile(...)` → `pattern.finditer()`），
  深度上限 3，带循环保护。

`buildCallEdges` 在导入来源证明之后、候选解析之前判定：命中即
`external += 1; continue`。**因此会撤掉此前被仓库同名自由函数错误认领的边**，
这是精度收益，不只是计数搬家。

### 导入侧

- `src/deps.js`：Python `import x as y` 之前丢弃别名，现记录
  `aliases: [{from: mod, to: alias}]`；
- `src/import-provenance.js`：新增 `boundModules`（`import x` / `import x as y`
  绑定的模块对象本地名；`from x import y` 不绑定 `x`），external 证明同时认
  `names` 与 `boundModules`。

### 标准库方法补全

`PYTHON_BUILTIN_METHODS` 增补字符串（`rsplit`/`isupper`/`islower`/`istitle`/
`isnumeric`/`isdecimal`/`isidentifier`/`isprintable`）、pathlib（`expanduser`/
`is_absolute`/`stat`/`touch`/`stem`/`suffix`/`suffixes`/`parts`/`parents`/
`samefile`/`as_uri`/`readlink`/`lstat`）、datetime（`strftime`/`strptime`/
`timestamp`/`fromisoformat`/`utcoffset`）、logging（`setLevel`/`addHandler`/
`removeHandler`/`setFormatter`）、functools（`cache_clear`/`cache_info`）。
仓库存在同名符号时不判外部的守卫不变。

### 落盘

`indexOneFile` 改用 `extractCalls`（一次性返回 `{sites, receiverOrigins}`），
缓存复用条件新增 `Array.isArray(cached.receiverOrigins)`。schema 仍为 v8，
解析器 43 → 44（一次性重建）。

## 实测

| 仓库 | 指标 | v0.299.0 | 本版关闭来源证明 | 本版完整 |
|---|---|---|---|---|
| AITester | unresolved | 1,464 | 1,186 | **988** |
| AITester | ambiguous | 8,628 | 7,818 | **6,782** |
| AITester | external | 37,601 | 38,966 | **40,778** |
| skillspector | unresolved | 980 | 909 | **678** |
| skillspector | ambiguous | 632 | 604 | **581** |
| skillspector | external | 7,308 | 7,423 | **7,700** |
| skillspector | calls | 4,673 | 4,657 | **4,634** |

- 来源记录量：AITester 4,962 条（694/998 文件有绑定）；skillspector 667 条
  （104/181 文件）。
- AITester `calls` 恒为 20,000（触顶），因此 external 的增长里含"撤边后预算
  重新分配到后续调用点"的成分；数字对比以 skillspector 为准（无截断）。
- skillspector 撤掉 23 条唯一误边（39 个调用点，重复调用点合并）；AITester
  撤掉 232 条误边（同一轮又有 242 个后续调用点进入预算，不是新增语义边）。
- 本仓库（JS 语料）：calls 3,772、unresolved 1,079、ambiguous 805，来源绑定
  收益主要体现在 Python 语料。

## 精度抽样（撤销的边全部是误认领）

skillspector 23 条、AITester 232 条，抽样：`lang_non_en.add(...)`（仓库
`static_patterns_ssrf.py` 有同名 `add` 方法）、`m.group(1)`、`root.glob(...)`、
`f.read(...)`、`run_notes.count("429")`、`response.json()` /
`raise_for_status()`。此前这些调用被同名仓库函数/方法认领，现在归 external。

## 有意不做

- **嵌套闭包捕获**：外层函数局部绑定被内层函数引用（`start = threading.Event()`
  在测试函数里，内层 `_create_instance` 里 `start.wait()`）。需要函数嵌套链与
  捕获分析，是下一处结构性缺口。
- **海象赋值**：`(match := pattern.search(...))`。
- **属性/容器元素来源**：`for r in caplog.records`、`for x in self.items`。
- **跨文件/构造器来源**：`self.conn = connect(...)` 在别的模块，或字段由
  `__init__` 形参注入。
- 不做全量 AST/类型推断：仍是词法 + 单行绑定，多行调用链、三元、条件表达式一律放弃。

## 验证

- `node --test test/*.test.js`：964 pass（新增 13 例：作用域单次赋值、注释/字符串
  屏蔽、多次绑定与形参丢弃、`for`/`with`/`self` 绑定、传递回溯、仓库内生产者不回溯、
  外部 receiver 不被同名自由函数认领、`new`/`require` 守卫、端到端落盘、`extractCalls`
  双产出、`boundModules`、`import a.b.c as abc` 别名）。
- `npm run lint`、`npm run typecheck` 清；`coverage:check` lines 98.8% /
  branches 89.71% / functions 97.29%；`scan:secrets` 486 文件 clean；`verify:host` OK。
- 解析器 v44 重建本仓库索引（149 文件）；`verify:arch` PASS（基线 155 个高复杂度
  函数 / 最大复杂度 1440 / 5 个 unresolved imports）；`verify:wiki` PASS
  （3 页 45 条引用、0 drift）。
- `scripts/bench.mjs` 新增第 5 个合成场景 receiver provenance：带来源 0 边 /
  200 external / 0 unresolved；不带来源 200 条错误边。`bench:report` 已重生成。
