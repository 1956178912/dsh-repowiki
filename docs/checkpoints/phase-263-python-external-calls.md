# 检查点 263：按语言的 Python 外部调用分流（v0.287.0）

## 目标

phase 262 之后，AITester 的 `callsUnresolved` 仍为 40,550。对真实调用点抽样
发现绝大多数是 Python 内置函数（`str`/`len`/`isinstance`/`print`）、标准库与
pytest fixture（`json.dumps`/`monkeypatch.setenv`/`Path.write_text`）以及
`in`/`not` 等关键字伪调用——它们不是召回缺口，而是被 JS 中心的白名单漏掉
的"正确不建边"情形。本批按语言诚实分流，不新建任何调用边。

## 交付

- `src/callgraph.js`
  - 新增 `PYTHON_BUILTINS`、`PYTHON_MODULE_RECEIVERS`、
    `PYTHON_NON_CALL_KEYWORDS`；`isExternalCall(site, lang)` 在
    `lang === 'python'` 时按内置函数与模块/fixture receiver 分流。
  - `extractCallSites(text, symbols, lang)`：Python 关键字后的括号不作为
    调用点；JS 不套用该表，同名合法函数 `not()`/`is()` 仍可归因。
  - 既有守卫不变：只有仓库**没有任何同名定义**时才归入 external；本地
    定义优先，歧义仍不建边。
- `src/indexer.js`：调用点提取传入 `lang`；`src/schema.js` 解析器
  v35 → v36（旧 callSites 缓存需重提取/重分类；schema 仍为 v8）。
- `scripts/bench.mjs`：新增 200 次 Python 内置/模块调用场景，断言
  external=200、unresolved=0。
- 测试 +5：关键字过滤、JS 非回归、内置分流、模块 receiver、本地定义守卫。
- 文档：README 中英、CHANGELOG 中英、`docs/compatibility.md`、
  `docs/coverage.md`、本检查点。

## 真实仓库量化（`node scripts/bench-real.mjs …`）

| repo | external (v0.286.0) | external (v0.287.0) | unresolved (v0.286.0) | unresolved (v0.287.0) |
|---|---|---|---|---|
| AITester | 5,191 | 26,321 | 40,550 | **18,073** |
| skillspector | 1,143 | 4,458 | 8,279 | **4,824** |
| dsh-repowiki | 9,985 | 10,014 | 1,015 | 1,019 |

AITester 的 `callsUnresolved` 下降 22,477 条，其中内置的 `str`/`len`/
`isinstance`/`print`、模块 receiver 的 `json`/`ast`/`re`/`monkeypatch` 与
关键字伪调用是主要来源。本仓库是 JavaScript，除全量重提取带来的 4 个
站点漂移外语义不变，如实记录。AITester 的 `calls` 仍触及 20,000 全库上限，
不能用 calls 数字衡量收益。

## 语义边界

- 白名单只覆盖确定的 Python 内置名与标准库/fixture receiver；`path`、
  `lines`、`self` 等普通局部变量不在此列，不把用户对象误判为外部。
- 关键字过滤按语言生效，避免误伤 JS 中合法的同名函数。
- "无同名定义"守卫在仓库级别生效；一旦本仓库定义了 `len`，调用就按本地
  定义归因，不再归入 external。
- 未做完整类型推断与跨仓库依赖解析；非内置、非白名单的未知调用仍计入
  unresolved，不假装覆盖。

## 验证

- 定向：`node --test test/callgraph.test.js` 36/36。
- 全量：`npm test` 890/890（LANG=en 与 zh）；覆盖率 / lint / typecheck /
  verify:host / verify:wiki / verify:arch / scan:secrets 见最终门禁输出。
- `npm run bench -- 1000`：Python 分流断言通过（200/200 external，0 unresolved）；
  上一批的继承与导入断言仍通过。

## 回滚

`git revert <commit>`；解析器 v36 → v35 仅触发调用点重提取与重分类，
既有索引仍可读，无数据迁移。
