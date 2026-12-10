/**
 * 仓库符号级索引的常量与领域约定。
 *
 * 本模块是整个 bundle 的" schema 单一来源"：资产目录名、index.json 的
 * schemaVersion、默认排除规则、受支持语言映射都只在这里声明，其他模块
 * 一律引用而非重复定义（DRY）。
 */

/**
 * 项目内的资产目录名。资产索引、卡片、Wiki 全部落在此目录下，
 * 从而天然随 Git 共享（方案 §P4：资产本体写项目目录普通文件）。
 */
export const ASSET_DIR = '.dsh-repowiki'

/** 会话记忆条目目录名（Phase 4：模型显式沉淀的会话知识候选）。 */
export const MEMORY_DIR = 'memory'

/** 记忆条目 frontmatter 的数据版本。 */
export const MEMORY_SCHEMA_VERSION = 1

/** 记忆条目的状态流转：pending（待审）→ accepted（采信）/ rejected（否决）。 */
export const MEMORY_STATUS = ['pending', 'accepted', 'rejected']

/** 单次 Wiki 生成 prompt 中携带的已采信记忆条目上限（Phase 4 消费侧）。 */
export const MAX_MEMORIES_IN_PROMPT = 20

/** 索引文件相对资产目录的路径。 */
export const INDEX_REL_PATH = `${ASSET_DIR}/index.json`

/** index.json 的数据版本。任何字段或折叠语义变化必须 +1，
 *  读取侧据做兼容校验与降级（方案 §10.3-4：资产数据版本化）。
 *  v2：文件条目新增 digest（内容指纹），支撑增量重建与卡片失效检测。
 *  v3：正式纳入 files[].module 与 modules[]（模块树），读取侧兼容 v2。
 *  v4：新增 git 元数据与 stats.languages（语言分布），读取侧兼容 v2/v3。
 *  v5：依赖边新增 line（import/use/require 所在行），支撑行号级反向引用；
 *      读取侧兼容 v2–v4（旧边无 line，按文件级引用降级）。
 *  v6：文件条目新增 lines（源码行数），用于 Wiki 引用行号越界校验；
 *      读取侧兼容 v2–v5（旧条目无 lines，行号校验降级为未检查）。
 *  v7：新增独立的函数级 calls 数组与 files[].callSites（与文件级 edges
 *      完全隔离，不污染既有依赖图语义）；读取侧兼容 v2–v6，旧索引在内存中
 *      补齐空调用图，下次索引写 v7。
 *  v8：stats.callsExternal 把已知外部 API 调用从 callsUnresolved 中分流，
 *      让"未解析"只代表真正的召回缺口；读取侧兼容 v2–v7。
 *  v9：files[].receiverOrigins 记录同一作用域内的**全部**生产者
 *      （`producers`，可选字段，仅多次绑定时出现），并允许闭包捕获：内层函数
 *      复用外层函数的绑定；外部证明要求每条绑定都成立；读取侧兼容 v2–v8。
 *  v10：files[].callSites 新增可选 receiverChain（多段限定符的完整链，如
 *      `path.posix`、`mock.patch`；单段/无 receiver 时缺省）。receiver 仍为
 *      末段；归因层在末级无证据时降级到链根查来源与外部表。解析器 v72 起
 *      同一字段组新增可选 receiverAnonymous（receiver 是遮蔽后的字面量：
 *      `'a'.repeat(`、`/re/.test(`、`40..toFixed(`——此类调用永远不是仓库
 *      符号绑定，内置实例方法或通用原型方法表命中计 external、表外名称计
 *      unresolved）。读取侧兼容 v2–v9（旧 callSites 无这些字段，按既有
 *      语义运行）。解析器 v73 起单文件调用点上限由 500 提到 4000（500 会
 *      静默截掉真实大文件大部的调用图），并新增可选 files[].
 *      callSitesTruncated 与 stats.callSitesTruncatedFiles 披露命中上限
 *      的文件（这些文件尾部调用点未提取）；读取侧兼容旧索引（缺字段视为
 *      未知/0）。解析器 v74 起新增 stack.externalNpmSpecifiers（package.json
 *      声明的外部 npm 包名，供调用归因作 JS 默认导入/require 的外部模块
 *      证据；旧索引缺该字段视为未声明、回到 node: 协议-only 口径），
 *      files[].receiverOrigins 的采集范围扩大到 JS/TS 对象解构
 *      （`const { useState } = React` 按解构源记每个本地名的来源），
 *      读取侧兼容旧索引（缺字段按既有语义运行）。解析器 v75 起全库调用边
 *      上限由 20000 提升到 50000（旧上限丢弃最大真实语料近三分之一的边，
 *      且截断尾部站点漏计），触顶后改为计数模式：继续裁决其余站点、上限
 *      外的边不存，stats 新增可选 callsEdgesDropped（上限外另弃的边数，
 *      旧索引缺省视为 0），status 的 Call graph 行据此披露；读取侧兼容
 *      旧索引。解析器 v76 起调用归因新增跨文件再导出的外部证明（调用名/
 *      receiver 链根经导入绑定唯一解析到定义文件时，按定义文件的模块级
 *      来源与外部绑定裁决：`import { act } from './harness'` 而 harness
 *      内 `act = React.act` 判 external）与 DOM 全局 receiver 方法表
 *      （`document.createElement` 等，receiver 无类型证据时计 external）
 *      ——同为归因口径、索引字段不变、重建索引后生效。解析器 v77 起 Python
 *      的圆括号多行 from-import 具名列表不再整体丢失（`from x import (`
 *      跨行书写时此前 imported 为空，导入边无 symbols、调用归因失去绑
 *      定），bare Python specifier 按模块链（仓库 .py 路径的全部点链后
 *      缀）保守判定——整链命中才不判外部（sys.path 式单段导入命中仓库
 *      文件），`str.format` 入内置方法表；同为导入/归因口径、索引字
 *      段不变、重建索引后生效。解析器 v78 起 files[].receiverOrigins 的
 *      记录新增可选 ref 标记（全部绑定右侧都是无调用括号的纯引用——
 *      `orig = Class.method`、`cb = handler`；`Class.method()` 的调用
 *      结果与 self/this 根引用不带标记），bare 调用据此归因到被引用的
 *      方法/模块级函数本体（类方法限定该类的声明文件、模块成员限定
 *      唯一导入绑定文件；多绑定须全部解析且目标并集唯一）；读取侧缺该
 *      字段按原口径运行，重建索引后生效。解析器 v79 起模块别名接收者
 *      （`from pkg import mod as alias` / `import pkg.mod as alias`）的
 *      限定调用按唯一导入文件收窄到该文件的模块级同名定义（此前只有
 *      接收者是仓库类时才按导入绑定收窄，`alias.fn()` 落入全仓库同名
 *      定义的歧义池）；接收者名是仓库类、绑定多来源或目标文件无模块级
 *      同名定义时保持原口径；索引字段不变、重建索引后生效。解析器 v80 起
 *      self/this/cls 属性调用的纯引用归因（`self.handler = mod.fn` 后的
 *      `self.handler(...)`）：属性名按调用点作用域查 receiverOrigins 的
 *      纯引用记录（cls.x 属性赋值与 self.x 对称登记），归因沿用 v78 的
 *      三种目标（类方法/模块成员/裸标识符）与"多绑定全部解析、解析不全
 *      放弃"口径；调用结果（无 ref）与嵌套属性链（`self.a.b.handler`）
 *      保持原口径；索引字段不变、重建索引后生效。解析器 v81 起 symbols
 *      为空的**单段** import-as 边（`import impl as mod`、Dart
 *      `import 'm.dart' as p`、Rust `use m as p`）同样建立模块别名
 *      绑定——此前只收 dotted 形态（alias.from 含 '.'），单段模块绑定
 *      缺失使 `mod.fn()` 归因不可用；具名符号别名（边带 symbols：Kotlin
 *      `import Foo as Bar`、PHP `use User as U`、Go `import f "pkg"`）
 *      仍走 collectEdgeSymbols 的具名路径，不进模块别名收窄；索引字段
 *      不变、重建索引后生效。解析器 v82 起 `import * as ns from './m'`
 *      的命名空间绑定建立模块对象绑定（`edges[].namespace` 随边落盘，
 *      buildImportBindings 登记 ns → 目标文件）——此前 namespace 只
 *      参与外部证明（node: 协议），仓库内目标的 `ns.fn()`/`ns.Foo()`
 *      无绑定可收窄；绑定建立后 v79 模块分支与 receiverScope 自动
 *      对称生效，多文件绑定保守不猜；索引字段不变、重建索引后生效。
 *      解析器 v83 起 `export * as ns from './m'` 的命名空间再导出登记
 *      进再导出表（`edges[].namespace` 随 export-from 边落盘）——下游
 *      具名导入 ns 的绑定经 resolveReexportOrigins 解析到真实模块
 *      文件，`ns.fn()` 按 v79 模块分支归因到该文件的模块级同名定义；
 *      多来源命名空间再导出判歧义。索引字段不变、重建索引后生效。
 *      解析器 v84 起模块级类属性绑定（`ExecutorAgent._x = fn`、
 *      `X.attr = staticmethod(fn)` 包装解包）登记来源记录（owner 为被
 *      赋值的类名），self.attr(...) 的类层来源查询据此归因；self/this/
 *      cls 属性赋值支持可选类型注解（`self.x: T = …`）；函数内的
 *      `obj.attr = …`（局部对象变更）不登记。索引字段不变、重建索引
 *      后生效。解析器 v85 起 receiver 为仓库类名的调用（`ExecutorAgent.
 *      _extract_x(...)`）按调用方对 receiver 的导入绑定定位声明文件，
 *      跨文件查类属性来源记录归因（多文件声明不给证据）；类属性绑定
 *      不受调用点范围限制（无调用点的文件同样登记）。索引字段不变、
 *      重建索引后生效。解析器 v86 起重名函数作用域的闭包搬运放宽——
 *      各实例对同一名字的闭包来源（生产者链）完全一致时才搬运（此前
 *      要求作用域名唯一，多名实例如各测试方法里各自的 _patched_init
 *      嵌套函数被整体跳过，monkey-patch 模式的 bare 调用保持未解析）。
 *      索引字段不变、重建索引后生效。解析器 v87 起纯引用三段链
 *      （`mod.Class.method`——链根经唯一导入绑定解析到仓库文件、中段是
 *      该文件声明的类）归因到该类在绑定文件中的同名方法（此前两段链
 *      封顶，更长链无逐段证据不归因）；绑定多来源、类不在绑定文件或无
 *      同名方法时保持未解析。索引字段不变、重建索引后生效。解析器
 *      v88 起构造结果 receiver 的类型推断（`x = ClassName(...)` 后的
 *      x.method(...)）：来源 producer 是仓库类名时 receiver 的类型即
 *      该类，收窄候选到该类的同名方法（producer 非仓库类名不推断）。
 *      索引字段不变、重建索引后生效。解析器 v89 起圆括号多行 from-import
 *      的头行行尾注释（`import (  # noqa: E402`）不再污染首个符号名——
 *      此前 `# noqa: E402 alpha` 整体被 # 前缀检查丢弃，导入边缺首个
 *      符号、调用归因失去绑定。索引字段不变、重建索引后生效。解析器
 *      v90 起裸标识符引用经导入绑定文件的模块顶层别名赋值
 *      （`alias = original`，origin 记录 producer 为裸标识符）解析到
 *      original 的定义（深度上限防循环别名）；v91 修复闭包父链上溯的
 *      无限振荡（互相包含的作用域区间）——visited 集合保证终止。解析器
 *      v92 起两段链的链根为实例名（`analyzer.build_prompt`——`analyzer =
 *      ClassName(...)` 构造实例）时，经跨作用域扫描根名的来源记录推断其
 *      类型类（producer 链命中的仓库类名），归因到该类的同名方法；多类
 *      绑定不唯一时保守放弃。索引字段不变、重建索引后生效。解析器
 *      v93 起动态导入字面量（`tr = importlib.import_module("src.x.y")`
 *      / `__import__(...)`）的 receiver 调用与引用链按模块文件的顶层定义
 *      归因——字面量在遮蔽后丢失，从原始文本提取绑定来源（producer 记
 *      模块点链），点链映射到仓库文件（含模块文件内的类）。索引字段不变、
 *      重建索引后生效。解析器 v94 起函数/方法签名的形参类型注解
 *      （`def f(agent: ExecutorAgent)`）的 receiver 调用按形参类型收窄
 *      候选（按作用域名分组——同名形参不同类型时按作用域隔离）。索引
 *      字段不变、重建索引后生效。解析器 v95 起多行函数签名
 *      （`def name(\n    param: Type,\n)`）的形参类型注解与形参名提取
 *      拼接闭括号行（此前只取起始行——空参数列表遗漏后续行的注解/形参）。
 *      索引字段不变、重建索引后生效。解析器 v96 起引用链根的类型推断按
 *      调用点作用域优先（同名根在不同作用域绑到不同类时——调用点所在
 *      作用域的绑定才是相关证据；该作用域无记录时回退全作用域扫描）。
 *      索引字段不变、重建索引后生效。解析器 v97 起该推断增加闭包链上溯
 *      （调用点作用域无记录时沿父链找绑定作用域——spy 模式：引用赋值
 *      在更外层函数）；仍未命中时回退全作用域扫描。索引字段不变、
 *      重建索引后生效。解析器 v98 起 receiver 路径的推断接入同一闭包链
 *      与全作用域回退（originRecordForDynamicName——`agent._call_llm(...)`
 *      的形参 receiver 绑定在外层函数的形态）。索引字段不变、重建索引
 *      后生效。解析器 v99 起 receiver 收窄沿推断类型的继承链上溯（基类
 *      方法对子类实例有效——`agent._extract_python_code()` 的 GeneratorAgent
 *      实例、方法声明在基类 BaseAgent）。索引字段不变、重建索引后生效。
 *      解析器 v100 起 pythonHeaderEnd 的扫描上限由 40 行提升到 200 行——参数
 *      行内注释密集的签名可跨数十行，此前 40 行上限返回起始行，pythonBlockEnd
 *      把签名闭括号行当块结束截断方法体（generator.py 的 generate 实测
 *      251-329 应为 251-450）。索引字段不变、重建索引后生效。解析器
 *      v101 起 receiver/链根的类型推断接受 `new ClassName(...)` 构造
 *      调用作有效类型证据（剥 new 后 chain 即类名——`x = new Class(...)`
 *      的类型即 Class；此前 inferOne 拒绝 parsed.ctor 误杀）。索引
 *      字段不变、重建索引后生效。解析器 v102 起纯模块导入（`import config`
 *      / `import config from './m'`）的本地名绑定整个模块对象——receiver
 *      构造调用（`config.LLMConfig(...)`）按模块文件的类收窄（此前无绑定
 *      登记，receiverScope 为 null 保持未解析）。索引字段不变、重建索引
 *      后生效。解析器 v103 起工厂函数（`return ClassName(...)`）的
 *      返回类型参与 receiver/链根推断——producer 是裸函数名时查函数体
 *      返回类收窄（`agent = _get_agent()` 后的 `agent._call_llm(...)`）。
 *      索引字段不变、重建索引后生效。解析器 v105 起工厂返回注解
 *      （`-> ClassName`）参与推断（body 构造扫描够不到的单例形态——
 *      `get_event_bus() -> EventBus` 返回模块级单例），且工厂表跨文件
 *      （站点文件表优先、全局表回退）。索引字段不变、重建索引后生效。 */
export const INDEX_SCHEMA_VERSION = 10

/** 读取侧仍可兼容的旧索引版本（v2–v9 → 内存补齐派生字段，下次索引写 v10）。 */
export const INDEX_COMPATIBLE_VERSIONS = new Set([2, 3, 4, 5, 6, 7, 8, 9, 10])

/** 符号/依赖提取规则版本。解析器修复或语义变化时 +1；与 schemaVersion
 *  独立，用于在源码 digest 未变时也使旧的 files[].symbols/imports 缓存失效。
 *  v1：支持 JS/TS 多行 import/export-from，并记录具名导入证据。
 *  v2：v1 之后的解析规则演进批量失效（Elixir/Lua/Zig/Gleam 等新增语言的
 *      符号与依赖提取、Zig 公开再导出、Gleam 跨行未限定导入、Dart/PHP/
 *      Ruby/Swift/Scala 等既有规则的修复）。升级后首轮索引会重解析全部
 *      文件，统计表现为 changed=文件数、reused=0。
 *  v3：R6/S4 类内方法登记为 method + parent（R 符号提取规则变化）。
 *  v4：R S4 `setGeneric`/`setMethod`/`setRefClass` 符号（R 提取规则变化）。
 *  v5：Julia `@kwdef struct` 与 `@enum` 符号（Julia 提取规则变化）。
 *  v6：Nim `type` 块成员符号（Nim 提取规则变化）。
 *  v7：OCaml `and` 续接定义与 `{|…|}` 原始字符串屏蔽（OCaml 提取规则变化）。
 *  v8：Haskell 类方法签名与多行签名（Haskell 提取规则变化）。
 *  v9：Haskell 模块导出列表决定顶层/类方法可见性（Haskell 提取规则变化）。
 *  v10：Python `from x import *` 保留通配符（再导出链与潜在引用需要）。
 *  v11：Rust `pub use` 记为 `reexport`，星号再导出保留 `*`。
 *  v12：再导出别名（JS/Python/Rust）写入导入记录的 aliases。
 *  v13：JS/TS 具名默认导出符号标记 default（默认导出再导出解析）。
 *  v14：JS/TS 与 Rust 具名导入别名写入 aliases（使用点按本地名扫描）。
 *  v15：Python `__all__`/下划线决定星号导入可见性（starExported）。
 *  v16：C#/Kotlin 导入别名写入 aliases（使用点按本地名扫描）。
 *  v17：PHP `use … as` 与 Scala 重命名导入保留原名归因并写 aliases。
 *  v18：Go 导入别名写 aliases；`.`/`_` 导入分别为 `*` 与无符号引用。
 *  v19：Dart 无组合子导入/导出记 `*`，`hide` 排除名写 hidden。
 *  v20：JS `export * as ns` 不再记通配符（只导出命名空间对象）。
 *  v21：Rust `use a::b::{self}` 路径去掉 `::self`，导入名取模块名。
 *  v22：Java `import static` 归到成员名/`*`，specifier 指向类文件。
 *  v23：PHP 分组 use 内的 function/const 修饰词剥离后登记。
 *  v24：Groovy 静态/普通通配与 `as` 别名（不再把 `*` 截断成包名）。
 *  v25：C# `using static` 记 `*` 潜在引用，剥离 `global::` 限定符。
 *  v26：Dart `part 'x.dart'` 记为独立边形态 `kind: 'part'`（库合并）。
 *  v27：Rust `#[path = "…"] mod foo;` 记为 `mod-path`，Lua 长括号 require。
 *  v28：Swift `@_exported import` 记为 reexport，Rust `include!("…")` 建边。
 *  v29：GDScript `class_name` 标记 globalName，`extends Base` 全局类名解析。
 *  v30：新增 files[].callSites（词法调用点），解析器升级后重新提取缓存。
 *  v31：调用点额外记录 receiver/ownerParent，同名方法按 parent 收窄归因。
 *  v32：调用点记录 receiverType（new 赋值/类型标注推断），变量名限定符
 *       也能按 parent 收窄，提升跨文件同名方法的召回。
 *  v33：新增 files[].classInheritance（轻量继承声明），this/super 方法
 *       在本类无定义时沿父类链按最近类归因。
 *  v34：C#/Kotlin/Swift 的 `:` 继承语法按语言保守提取（接口/协议排除），
 *       继承图只接受本仓库有 class 定义的基类；Python/Ruby 的 self 与
 *       this/super 一同沿类链归因。
 *  v35：调用图归因使用文件级依赖边的显式导入绑定（含本地别名）收窄
 *       同名候选；解析规则未变，但派生调用边语义变化，旧缓存需重算。
 *  v36：Python 调用点排除关键字伪调用（`in`/`is`/`not` 等），外部调用分流
 *       按语言匹配内置函数与标准库/fixture receiver；旧的 callSites 缓存
 *       需重提取与重分类。
 *  v37：导入绑定感知归因沿再导出链解析唯一来源；解析规则未变，但派生
 *       调用边语义变化，旧缓存需重算。
 *  v38：Python 内置/标准库/测试框架方法在无同名定义时归入 external；
 *       解析规则未变，但派生调用边统计变化，旧缓存需重算。
 *  v39：外部调用守卫覆盖所有符号名（含本地 class/type），并在守卫通过后
 *       把 Python 标准库类型构造归入 external；派生统计重算。
 *  v40：Shell 调用点提取屏蔽 heredoc 内容，内嵌 Python/JSON 不再产生
 *       虚假调用点；旧 callSites 缓存需重提取。
 *  v41：无函数/方法候选的裸类名调用归因到唯一类符号（构造/实例化边，
 *       toSymbol 为类名），本地优先并经导入绑定收窄；解析规则未变，但
 *       派生调用边语义变化，旧缓存需重算。
 *  v44：新增 files[].receiverOrigins（receiver 的来源绑定：赋值 / for 迭代 /
 *       with 上下文 / self.this 属性，含单层传递回溯），并据此把
 *       `_TOKEN_RE = re.compile(...)` 这类外部对象的成员调用归入 external；
 *       Python `import x as y` 的别名也写入 aliases 参与外部证明。旧缓存需重提取。
 *  v45：同作用域多次绑定时记录全部生产者（不是全部一致才保留），并支持
 *       海象赋值与闭包捕获（内层函数复用外层绑定）；旧缓存需重提取。
 *  v46：源码遮蔽补 Python 三引号字符串（docstring / 跨行字符串），文档示例
 *       里的 `foo()` 不再成为调用点、也不再产生继承声明；旧缓存需重提取。
 *  v47：遮蔽器按语言分流——`#` 尾随注释（Python 无条件，PHP/Ruby 等
 *       `#` 语言前置空白即可，JS/TS 仍仅行首以免误伤私有字段）；块注释
 *       仅 Swift 按规范嵌套，其余 C 风格语言第一个星号斜杠即结束（修复
 *       注释里的斜杠星号吞掉真实代码）；三引号内转义引号不参与闭合判定。
 *       旧缓存需重提取。
 *  v48：Shell 扫描器识别命令替换嵌套 heredoc（`out="$("${PY}" - args
 *       <<'PY' … PY\n)"`），进入 heredoc 时挂起并保存引号状态、结束行
 *       恢复，嵌 heredoc 正文不再泄漏假 Shell 调用点。旧缓存需重提取。
 *  v49：外部分流补 pytest 框架属性生成器（`pytest.mark.skipif/xfail/…`，
 *       仓库内无同名 mark 符号时计 external）与 pydantic 模型族（receiver
 *       是仓库内类、方法名属于 BaseModel 时计 external）。旧缓存需重提取。
 *  v50：JS/TS 外部分流——`new Set()/new Map()/new AbortController()` 等
 *       ES 内置集合与 Web/Node 全局补入外部构造表；`import { x } from
 *       'node:…'` 的具名绑定按零歧义的 Node 内置协议计外部导入。旧缓存需重提取。
 *  v51：JS/TS 符号提取新增对象字面量方法（`const NAME = {`、
 *       `const NAME = (args) => ({`、`return {` 三种开启形态，归属外层
 *       变量名/函数名）——工具定义的 `execute` 入口此前完全不进符号表，
 *       定义行签名还产生假调用点。旧缓存需重提取。
 *  v52：调用点提取捕获多段限定符（`a.b.c(` 的完整链），新增可选
 *       receiverChain 字段（schema v10）；归因层在末级 receiver 无证据
 *       时降级到链根查来源与外部表（self/this/super 链根除外）。旧缓存需重提取。
 *  v53：JS/TS 导入提取记录 `import * as ns` 的本地名（imports[].namespace），
 *       外部导入证明把 ns 当模块对象计入 boundModules；receiver 形态的
 *       `nodefs.readFileSync()`、`path.join()` 不再滞留歧义或错建仓库同名边。旧缓存需重提取。
 *  v54：Python 外部分流补内置异常家族（`raise ImportError(...)` 等构造调用，
 *       仓库同名类仍由 knownNames 优先）与 datetime 的 `isoformat`。旧缓存需重提取。
 *  v55：Python 外部分流补 re.Match/Pattern 方法族（`match.start/groups`、
 *       `WE_VB.finditer`）、logging LogRecord（getMessage）、argparse（add_parser）、
 *       threading（is_alive）与 Counter（most_common）。旧缓存需重提取。
 *  v56：Python 外部分流补 importlib.abc.Loader 协议族（`spec.loader.exec_module`、
 *       create_module、load_module）。旧缓存需重提取。
 *  v57：receiver 形态构造归因收窄——`ex.ExecutorAgent()` 的 receiver 经导入
 *       绑定唯一解析到仓库文件时，在该文件内归因类构造（局部变量/外部库/
 *       多文件 barrel 一律保持未解析）。旧缓存需重提取。
 *  v58：findBlockEnd 块闭合精度修复——字符串/正则/模板字符串里的括号、
 *       单行 JSDoc 的假跨行状态不再把 endLine 撑到文件末尾（max 复杂度
 *       1469→176）。旧缓存需重提取。
 *  v59：Verilog macromodule 容器声明修复（此前匹配条件永不成立）。
 *       旧缓存需重提取。
 *  v60：JS/TS 的 require 与动态 import 提取改为字符串字面量感知——
 *       关键字位于字符串内部（文档示例、测试 fixture 里的示例代码）时
 *       不再登记真实引用，`@import("x.zig")` 也不再被 import( 正则误捕；
 *       unresolved 导入只保留真实引用。旧缓存需重提取。
 *  v61：JS/TS 提取改为字符串+注释双遮蔽状态机（跨行模板字面量与
 *       行/块注释内的 require/import 不登记），多行语句拼接收紧到
 *       具名导入/导出头——export class/function 头不再吞入函数体，
 *       体内 require 不再重复登记且行号不再错挂声明头。旧缓存需重提取。
 *  v62：JS/TS 单行对象字面量方法登记——`const obj = { run() { … } }`
 *       的开启行 `{` 之后此前不扫描：方法 run 不进符号表，其定义行
 *       签名被调用点提取当作调用点，run 在别处唯一定义时产生假的
 *       跨文件调用边。旧缓存需重提取。
 *  v63：JS/TS 对象字面量方法形态补齐——async 前缀（`async run() {`）、
 *       getter/setter（`get x() {` / `set x(v) {`）、单行 `return {…}`
 *       对象；这些形态此前同样漏符号并产生假调用点。旧缓存需重提取。
 *  v64：JS/TS 单行 class 方法登记——`class A { run() { … } }` 的开启行
 *       `{` 之后此前不扫描（单行类的块内循环为空）：方法不进符号表，
 *       定义行签名成为假调用点，名字在别处唯一定义时产生假的跨文件
 *       调用边。旧缓存需重提取。
 *  v65：TS interface/type 方法签名登记——`interface Opts { run(): void }`
 *       的签名此前不进符号表且 `run(` 成为模块级假调用点（别处唯一
 *       同名定义时出假跨文件边）；登记为 method 符号与 Kotlin/Scala/
 *       PHP 的 interface 方法对齐。旧缓存需重提取。
 *  v66：Java/C# interface（及抽象方法）签名登记——`void run();`/
 *       `void Run();` 此前要求方法体 `{` 而失配：签名不进符号表且
 *       `run(` 成为模块级假调用点（别处唯一同名定义时出假跨文件
 *       边）；登记后与 TS/Kotlin/Scala/PHP 的 interface 方法对齐，
 *       无方法体的签名 endLine 止于本行。旧缓存需重提取。
 *  v80：self/this/cls 属性调用的纯引用归因（`self.handler = mod.fn` 后的
 *       `self.handler(...)` 调的是被引用符号本体）：属性名按调用点作用域
 *       查 receiverOrigins 的纯引用记录（cls.x 属性赋值与 self.x 对称
 *       登记、调用点 receiver 为 self/this/cls 时属性名进入来源提取范围），
 *       归因沿用 v78 的三种目标与多绑定全解析口径；调用结果（无 ref）与
 *       嵌套属性链（`self.a.b.handler`）保持原口径。旧缓存需重提取。
 *  v81：symbols 为空的单段 import-as 边建立模块别名绑定（`import impl as
 *       mod`、Dart `import 'm.dart' as p`、Rust `use m as p`——此前只收
 *       dotted 形态，单段模块绑定缺失使 `mod.fn()` 归因不可用）；具名
 *       符号别名（边带 symbols）仍走具名路径。旧缓存需重提取。
 *  v82：`import * as ns from './m'` 的命名空间绑定建立模块对象绑定
 *       （edges[].namespace 随边落盘）——此前 namespace 只参与外部证明
 *       （node: 协议），仓库内目标的 ns.fn()/ns.Foo() 无绑定可收窄；
 *       绑定建立后 v79 模块分支与 receiverScope 自动对称生效。旧缓存
 *       需重提取。
 *  v83：`export * as ns from './m'` 的命名空间再导出登记进再导出表
 *       （deps.js 记录 namespace、reexports.js 建 namespaces 表、
 *       resolveReexportOrigins 解析到真实模块文件）——下游具名导入 ns
 *       的绑定延伸到真实模块，ns.fn() 归因到该文件的模块级同名定义；
 *       多来源判歧义。旧缓存需重提取。
 *  v84：模块级类属性绑定登记来源（`ExecutorAgent._x = fn`——owner 为
 *       被赋值的类名，self.attr(...) 的类层来源查询命中；staticmethod/
 *       classmethod 包装解包取参数本体）、self/this/cls 属性赋值支持
 *       可选类型注解。旧缓存需重提取。
 *  v85：类名 receiver 的跨文件类属性归因（`ExecutorAgent._extract_x(...)`
 *       按调用方导入绑定定位声明文件、跨文件查类属性来源记录）+
 *       类属性绑定不受调用点范围限制（无调用点的文件同样登记）。旧
 *       缓存需重提取。
 *  v86：重名函数作用域的闭包搬运放宽（各实例闭包来源一致才搬运——
 *       monkey-patch 模式的 _patched_init 嵌套函数可搬运）。旧缓存
 *       需重提取。
 *  v87：纯引用三段链（`mod.Class.method`——链根经唯一导入绑定解析到
 *       仓库文件、中段是该文件声明的类）归因到该类在绑定文件中的同名
 *       方法。旧缓存需重提取。
 *  v88：构造结果 receiver 的类型推断（`x = ClassName(...)` 后的
 *       x.method(...)——来源 producer 是仓库类名时收窄到该类的同名
 *       方法）。旧缓存需重提取。
 *  v89：圆括号多行 from-import 的头行行尾注释不吞首个符号（`import (
 *       # noqa` 形态——lint 豁免注释在开括号行）。旧缓存需重提取。
 *  v90：裸标识符引用经导入绑定文件的模块顶层别名赋值解析
 *      （`alias = original`——如 _m1_metrics 的 _suite_has_effective_pass
 *      = suite_has_effective_pass，深度上限防循环）。
 *  v91：闭包父链上溯的无限振荡修复（互相包含的作用域区间——对象字面量
 *      方法形态），visited 集合保证终止。旧缓存需重提取。
 *  v92：两段链链根为实例名（`analyzer.build_prompt`——analyzer 是构造
 *      实例）时经跨作用域扫描根名来源记录推断类型类，归因到该类的同名
 *      方法；多类绑定保守放弃。旧缓存需重提取。
 *  v93：动态导入字面量（`import_module("src.x.y")`）的 receiver 调用与
 *      引用链按模块文件的顶层定义归因（原始文本提取绑定来源、点链映射、
 *      含模块文件内的类）。旧缓存需重提取。
 *  v94：函数/方法签名的形参类型注解（`def f(agent: ExecutorAgent)`）的
 *      receiver 调用按形参类型收窄候选（作用域分组隔离）。旧缓存需重提取。
 *  v95：多行函数签名（`def name(\n    param: Type,\n)`）的形参类型注解
 *      与形参名提取拼接闭括号行。旧缓存需重提取。
 *  v96：引用链根的类型推断按调用点作用域优先（同名根跨作用域多类绑定
 *      时收窄到调用点作用域的绑定）。旧缓存需重提取。
 *  v97：闭包链上溯（调用点作用域无记录时沿父链找绑定作用域——spy 模式
 *      的引用赋值在更外层函数）。旧缓存需重提取。
 *  v98：receiver 路径的推断接入同一闭包链与全作用域回退（originRecordFor-
 *      DynamicName——形参 receiver 绑定在外层函数的形态）。旧缓存需重提取。
 *  v99：receiver 收窄沿推断类型的继承链上溯（基类方法对子类实例有效）。
 *      旧缓存需重提取。
 *  v100：pythonHeaderEnd 扫描上限 40 → 200 行（长多行签名的方法区间不再
 *      被签名闭括号截断）。旧缓存需重提取。
 *  v101：receiver/链根的类型推断接受 `new ClassName(...)` 构造调用作
 *      有效类型证据（此前 inferOne 拒绝 parsed.ctor 误杀）。旧缓存需重提取。
 *  v102：纯模块导入（`import config`）的本地名绑定整个模块对象——receiver
 *      构造调用按模块文件的类收窄。旧缓存需重提取。
 *  v103：工厂函数（`return ClassName(...)`）的返回类型参与 receiver/链根推断。
 *      旧缓存需重提取。
 *  v104：精确/闭包记录不可解析时不保守放弃，回退全作用域。旧缓存需重提取。
 *  v105：工厂返回注解（`-> ClassName`）参与推断；工厂表跨文件。旧缓存需重提取。 */
export const INDEX_PARSER_VERSION = 105

/** 产物支持的语言（卡片与 Wiki 的 locale 目录名）。 */
export const SUPPORTED_LOCALES = ['zh', 'en']

/**
 * 文件内容指纹的十六进制位数（sha256 前 12 位）。
 * 48-bit 指纹用于"文件是否变化"的判定，碰撞概率对增量用途可忽略；
 * 不取全长是为了缩小随 Git 共享的 index.json 体积。
 */
export const DIGEST_CHARS = 12

/**
 * 索引工具结果条目的默认上限。检索工具的输出必须是有界的
 * （tool-design.md：Prefer bounded outputs），超限截断并显式标记 truncated。
 */
export const DEFAULT_RESULT_LIMIT = 50

/** 单次索引扫描的文件数硬上限，防止巨型仓库耗尽工具超时预算。 */
export const MAX_FILES_DEFAULT = 5000

/** 单个源码文件读取的字符数上限（4 MiB 字符；按字符而非字节计数，CJK
 * 文件的实际字节数约为字符数 3 倍——比较发生在 readText 全量读取之后，
 * 故为读取预算而非内存峰值防线）。 */
export const MAX_FILE_BYTES = 4 * 1024 * 1024

/**
 * 无条件排除的目录名（跨语言约定：依赖目录、版本控制、构建产物、
 * 编辑器/运行时缓存、资产自身）。这些目录即使被遍历也只会产出噪声符号。
 */
export const EXCLUDE_DIRS = new Set([
  'node_modules',
  'vendor', // PHP Composer 依赖目录（Go 的 vendor 同样为第三方代码）
  '.dart_tool', // Dart/Flutter 生成的包配置与构建缓存
  '.git',
  '.hg',
  '.svn',
  'dist',
  'build',
  'out',
  '.next',
  '.nuxt',
  '.vite',
  '.turbo',
  'target',
  'bin',
  'obj',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  '.ruff_cache',
  '.venv',
  'venv',
  'env',
  '.idea',
  '.vscode',
  '.dsh-repowiki', // 资产目录自身不索引，避免自引用
  '.dsh', // DSH profile 本地缓存
])

/**
 * 清单文件（生态识别数据源）的相对路径集合。
 * key 是相对于项目根的路径，value 是生态名。
 */
export const MANIFEST_FILES = {
  'package.json': 'npm',
  'requirements.txt': 'pip',
  'pyproject.toml': 'pip',
  'go.mod': 'go',
  'Cargo.toml': 'cargo',
  'composer.json': 'composer',
  'pom.xml': 'maven',
  'build.gradle': 'gradle',
  'build.gradle.kts': 'gradle',
  'Gemfile': 'bundler',
  'Package.swift': 'swiftpm',
  'Podfile': 'cocoapods',
  'Cartfile': 'carthage',
  'Cartfile.private': 'carthage',
  'build.sbt': 'sbt',
  'pubspec.yaml': 'pub',
  'mix.exs': 'mix',
  'build.zig.zon': 'zig',
  'gleam.toml': 'gleam',
  'DESCRIPTION': 'r',
  'NAMESPACE': 'r',
  'Project.toml': 'julia',
  'dune-project': 'dune',
  'rebar.config': 'rebar',
  'foundry.toml': 'foundry',
  'deps.edn': 'clojure',
  'project.clj': 'clojure',
  '.terraform.lock.hcl': 'terraform',
  'CMakeLists.txt': 'cmake',
  'project.godot': 'godot',
}

/**
 * 扩展名 → 语言标识的映射。未列出的扩展名不被索引（Phase 1 只覆盖
 * 符号提取有实现的语言；新增语言只需扩展本表与 symbols.js）。
 */
export const EXTENSION_LANGS = {
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  ts: 'typescript',
  tsx: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  vue: 'vue',
  svelte: 'svelte',
  astro: 'astro',
  gd: 'gdscript',
  py: 'python',
  pyi: 'python',
  go: 'go',
  rs: 'rust',
  java: 'java',
  cs: 'csharp',
  kt: 'kotlin',
  php: 'php',
  rb: 'ruby',
  rake: 'ruby',
  swift: 'swift',
  scala: 'scala',
  dart: 'dart',
  ex: 'elixir',
  exs: 'elixir',
  lua: 'lua',
  zig: 'zig',
  gleam: 'gleam',
  sh: 'shell',
  bash: 'shell',
  zsh: 'shell',
  bats: 'shell',
  R: 'r',
  r: 'r',
  jl: 'julia',
  nim: 'nim',
  nims: 'nim',
  ml: 'ocaml',
  mli: 'ocaml',
  hs: 'haskell',
  lhs: 'haskell',
  erl: 'erlang',
  hrl: 'erlang',
  sol: 'solidity',
  clj: 'clojure',
  cljs: 'clojure',
  cljc: 'clojure',
  tf: 'hcl',
  groovy: 'groovy',
  ps1: 'powershell',
  psm1: 'powershell',
  f: 'fortran',
  for: 'fortran',
  f77: 'fortran',
  f90: 'fortran',
  f95: 'fortran',
  f03: 'fortran',
  f08: 'fortran',
  F: 'fortran',
  FOR: 'fortran',
  F77: 'fortran',
  F90: 'fortran',
  F95: 'fortran',
  F03: 'fortran',
  F08: 'fortran',
  pl: 'perl',
  pm: 'perl',
  t: 'perl',
  pas: 'pascal',
  pp: 'pascal',
  dpr: 'pascal',
  dpk: 'pascal',
  lpr: 'pascal',
  nix: 'nix',
  vb: 'vbnet',
  tcl: 'tcl',
  fs: 'fsharp',
  fsx: 'fsharp',
  fsi: 'fsharp',
  adb: 'ada',
  ads: 'ada',
  v: 'verilog',
  vh: 'verilog',
  sv: 'systemverilog',
  svh: 'systemverilog',
  m: 'objc',
  mm: 'objc',
  c: 'c',
  h: 'c',
  cc: 'cpp',
  cpp: 'cpp',
  cxx: 'cpp',
  hpp: 'cpp',
  hh: 'cpp',
  hxx: 'cpp',
  ipp: 'cpp',
}

/**
 * 支持符号提取的语言集合：扩展名映射推导，另加按内容识别的 `matlab`
 * （`.m` 默认归 objc，命中 MATLAB 标记后才改判，无法由扩展名表表达）。
 */
export const SYMBOL_LANGUAGES = new Set([...Object.values(EXTENSION_LANGS), 'matlab'])

/**
 * JS/TS 相对 import specifier 解析为文件路径时尝试的后缀与入口
 * （Node 的 ESM/CJS 解析约定的子集，够用于建立文件级依赖边）。
 */
export const JS_PATH_CANDIDATES = ['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.json', '']

/** Python 相对 import 解析时尝试的后缀。 */
export const PY_PATH_CANDIDATES = ['.py', '']

/**
 * 知识卡片文件的 schemaVersion（卡片 frontmatter 内）。
 * 卡片结构变化必须 +1，读取侧校验后降级。
 */
export const CARD_SCHEMA_VERSION = 1

/**
 * 知识清单（knowledge/<locale>/_index.json）的 schemaVersion。
 * v2 增加 lastRun 最近运行快照；v1 仍可读。
 */
export const KNOWLEDGE_INDEX_SCHEMA_VERSION = 2

/**
 * Wiki 清单（wiki/<locale>/_index.json）的 schemaVersion。
 * v2 增加章节级 sections，v3 增加输入/记忆指纹、引用指纹与失败页；
 * 读取侧按可得字段降级。
 */
export const WIKI_MANIFEST_SCHEMA_VERSION = 3

/** 知识卡片目录名（相对资产目录）：knowledge/{locale}/。 */
export const KNOWLEDGE_DIR = 'knowledge'

/** Wiki 页面目录名（相对资产目录）：wiki/{locale}/。 */
export const WIKI_DIR = 'wiki'

/**
 * 项目级配置文件名（相对资产目录）。JSON 格式、随 Git 共享。
 * 承载项目级偏好（方案 §5.5：项目级配置随仓库走，不受 profile 影响）。
 */
export const PLAN_FILE = 'repowiki-plan.json'

/**
 * 架构基线文件名（相对资产目录）。由 `verify:arch --update` 写入并随 Git
 * 共享，记录当前已知的循环/分层违规/坏导入与各项上限，供 CI 只拦截
 * **新增**退化（ratchet），而不是要求一次性清零历史问题。
 */
export const ARCH_BASELINE_FILE = 'arch-baseline.json'

/** 架构基线 schemaVersion（字段语义变化时递增，读取方按版本拒绝）。 */
export const ARCH_BASELINE_SCHEMA_VERSION = 1

/**
 * 卡片提取的默认阈值与上限（方案 §11.4 成本模型）：
 * 符号数低于 threshold 的文件只产签名信息、不值得子代理提取；
 * maxCards 限制单次提取的卡片数，超限分批。
 */
export const CARD_COMPLEXITY_THRESHOLD = 3
export const MAX_CARDS_PER_RUN_DEFAULT = 40

/**
 * 单次提取的并发子代理数上限与默认值。
 * 并发只影响模型派发；写卡片仍逐张经资产根锁串行化。默认 1 保持旧行为，
 * 由 plan/工具参数显式提高（过高会放大限流与成本风险）。
 */
export const MAX_EXTRACT_CONCURRENCY = 4
export const EXTRACT_CONCURRENCY_DEFAULT = 1

/**
 * 单文件提取的最大尝试次数（含首次）与默认值。
 * 失败（抛错或模型返回不可用结构）时按指数退避重试；明确 skip 不重试。
 * 默认 2 次可在网络抖动/偶发坏输出下补救一次，同时限制成本放大。
 */
export const MAX_EXTRACT_ATTEMPTS = 3
export const EXTRACT_ATTEMPTS_DEFAULT = 2

/** 嵌入提取 prompt 的源码截断上限（字符）。超限截断并在 prompt 中告知。 */
export const MAX_SOURCE_CHARS = 20_000

/** generate 一次喂入 prompt 的卡片摘要上限（防止 prompt 爆炸）。 */
export const MAX_CARDS_IN_PROMPT = 200

/**
 * 依赖边种类。Phase 1 只有模块 import 一种；Phase 3 增量更新会
 * 复用该字段表达更强的传导语义。
 */
export const EDGE_KIND_IMPORT = 'import'
