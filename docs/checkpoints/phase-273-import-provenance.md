# 检查点 273：导入来源证明（谁来自索引之外）（v0.297.0）

## 目标

v0.295.0 的结论是"剩余未解析主体是 Python 标准库/框架 API"，但此前只能靠
手工白名单把它们标成外部。本批换掉这个机制：**让索引自己证明**"这个名字
来自索引之外"，而不是继续扩名单。同时修掉一个真实的提取缺陷：Python 的
带点基类 `class TestX(unittest.TestCase)` 此前完全没有被继承提取记录。

## 判定链（三步全部可在索引内复核）

一个非相对导入的绑定名被判为"索引外"，必须同时满足：

1. 该导入是**非相对**导入（相对导入指向仓库内文件，解析失败只能是索引
   缺口或坏链，不能算外部）；
2. 该导入行**没有**产生文件级依赖边（索引解析器自己认为它不指向任何被
   索引文件）；
3. specifier 的顶层模块名**不是**仓库里的任何顶层包/目录名（含 `src/`、
   `lib/` 布局下的第二层）。

任一不成立就保持沉默、继续计入 unresolved。这样 `src/` 包布局、JS 路径
别名、索引自身的解析缺口都不会被误判成外部。

判定成立时，这个名字在本文件里就是外部绑定：
- 裸调用（`patch(...)`）→ 计 external，**且不再参与归因**；
- receiver 是外部导入的模块对象（`re.findall(...)`）→ 计 external；
- 这一条是精度收益：`from unittest.mock import patch` 的 `patch()` 此前
  会被仓库里别处的同名函数"认领"，现在不会了。

## 交付

- `src/import-provenance.js`（新增，`// @ts-check`，纯函数）
  - `repoTopModuleNames`、`buildExternalImports`（文件 → 外部绑定名/模块名）、
    `externalBase`、`inheritsExternalBase`、`inheritanceByFile`。
  - 只处理 Python：其他语言的非相对 specifier（node_modules、包管理器）
    语义不同，误判成本更高，本模块不越界（有测试固定这一点）。
- `src/callgraph.js`
  - `buildCallEdges` 在解析前先拦下外部导入绑定名：不建边、不计歧义、
    计 external。
  - `extractClassInheritance` 的 Python 分支重写：支持带点基类
    （`class X(unittest.TestCase)` → `{name, base:'TestCase', module:'unittest'}`）、
    多基类（逐个记录）、泛型基类（`Base[int]` → `Base`），跳过
    `metaclass=`、`*args`、`**kwargs`。
  - 带点基类**不进入**本地继承收窄：无法在本地按名字验证，宁可不用，
    也不与仓库内同名类串线（有测试）。
- `src/schema.js` 解析器 v41 → v42（`classInheritance` 内容变化，触发缓存
  重算；schema 仍 v8）。
- 测试 +13：`test/import-provenance.test.js` 9 例（仓库内包守卫、相对导入
  不判外部、只处理 Python、外部基类链、外部导入裸调用/模块 receiver、
  仓库内导入不被误伤、带点基类不进收窄），`test/callgraph.test.js` 1 例
  （带点/多基类提取）。

## 真实仓库量化

| repo | 口径 | unresolved | external | ambiguous | calls |
|---|---|---|---|---|---|
| AITester | v0.296.0 | 3,051 | 35,884 | 8,662 | 20,000（截断） |
| AITester | v0.297.0 | **2,658** | 36,407 | **8,628** | 20,000（截断） |
| skillspector | v0.296.0 | 1,785 | 6,503 | 632 | 4,673 |
| skillspector | v0.297.0 | **1,500** | 6,788 | 632 | 4,673 |

- skillspector 无截断，是干净的 1:1 对照：unresolved −285、external +285、
  calls 与 ambiguous 完全不变——证明来源证明只改分类、不建边、不丢归因。
- AITester 受 20,000 边上限约束：unresolved −393、ambiguous −34（来源证明
  还消掉了 34 条"被仓库同名定义认领"的假歧义），external +523。多出的条目
  来自截断点后移：少建边后循环能走到更靠后的调用点，这些点此前根本没被
  统计（`callsTruncated` 仍为 true）。
- 实例（均为真实外部 API）：`load_dotenv`、`dataclass`、`field`、`comb`、
  `lgamma`、`ChatOpenAI`、`SecretStr`、`ThreadPoolExecutor`、`as_completed`、
  `Console`、`Field`。
- 本仓库（纯 JS/TS）无 Python 文件：用 HEAD 版本的检测器对当前仓库同口径
  复核，四个计数完全一致（1,060 / 10,428 / 3,823 / 858），确认代码改动对
  非 Python 仓库零影响。

## 边界（有意保守）

- 只认"证据链三步全成立"的导入，绝不用"名字像标准库"来猜。
- 相对导入与仓库内顶层包名一律不判外部；索引解析缺口继续留在 unresolved，
  这是真实缺口，不粉饰。
- 不做"类继承外部基类 ⇒ 所有未知 self 方法都是外部"的整类推断：实例属性
  持有可调用对象（`self.callback(...)`）会被误判，代价大于收益。
- 白名单机制没有删除，仍是兜底（`lines.append`、importlib 等没有显式导入
  证据的场景继续靠它）；来源证明是**前置的更强证据**，不是替代品。

## 验证

- 定向：`test/import-provenance.test.js` 9/9、`test/callgraph.test.js` 57/57。
- 全量：942/942（LANG=en 与 zh）；覆盖率 lines 98.8% / branches 89.71% /
  functions 97.26%；lint、typecheck、verify:host、verify:wiki、verify:arch、
  scan:secrets 全过（结果见提交前门禁）。
- `npm run bench:report` 重新生成 `docs/benchmarks-callgraph.md`，补 v0.297.0
  里程碑。

## 回滚

`git revert <commit>`；解析器 v42 → v41 仅触发缓存重算，无数据迁移。
