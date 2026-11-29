# 检查点 266：Python 内置方法的诚实分流（v0.290.0）

## 目标

phase 263 之后，AITester 仍有 18,071 条 `callsUnresolved`。逐名统计显示
大头是 Python 内置/标准库方法：`append` 3,393、`strip` 1,130、
`write_text` 1,002、`read_text` 836、`items` 801、`add_argument` 599、
`startswith` 558、`parametrize` 446、`MagicMock` 431、`splitlines` 427、
`mkdir` 381 等。它们同样是"正确不建边"，不是召回缺口。本批按语言扩展
外部 API 白名单。

## 交付

- `src/callgraph.js`
  - 新增 `PYTHON_BUILTIN_METHODS`：容器/序列、字符串/字节、pathlib/文件与
    哈希、argparse/pytest/unittest/signal 框架 API 方法名。
  - `isExternalCall(site, lang)` 在 `lang === 'python'` 且命中该方法集时
    归入 external；"仓库无同名定义"守卫与本地定义优先保持不变。
  - `isExternalCall` 导出，供分析脚本与基准复用（不加入工具 schema）。
- `src/schema.js` 解析器 v37 → v38（派生调用统计重算；schema 仍为 v8）。
- `scripts/bench.mjs`：Python 场景混合内置函数、模块 receiver 与内置方法，
  断言 200/200 external、0 unresolved。
- 测试 +3：方法分流、同名本地定义守卫、JS 非回归。
- 文档：README 中英、CHANGELOG 中英、`docs/compatibility.md`、
  `docs/coverage.md`、本检查点。

## 真实仓库量化（`node scripts/bench-real.mjs …`）

| repo | unresolved (v0.289.0) | unresolved (v0.290.0) | external (v0.289.0) | external (v0.290.0) |
|---|---|---|---|---|
| AITester | 18,071 | **8,460** | 26,320 | 35,931 |
| skillspector | 4,824 | **3,034** | 4,458 | 6,248 |
| dsh-repowiki | 1,020 | 1,021 | 10,036 | 10,062 |

本仓库是 JavaScript，仅因自身源码变化产生 1 个站点漂移，语义不变。
AITester 的 `calls` 仍受 20,000 全库上限约束，不能用 calls 数字衡量收益；
下降量全部体现在 unresolved → external 的诚实分流。

## 语义边界

- 白名单只收录确定的 Python 内置/标准库/框架方法；只对 `lang='python'`
  生效，JS 的 `rglob()` 等仍计 unresolved。
- 仓库中若定义了同名函数/方法（如本地 `append`），仍按本地定义归因，
  不会被误标为外部。
- Shell 脚本里内嵌的 Python 片段仍按 shell 处理，未在本批跨语言借用
  白名单，避免把 shell 命令误判为 Python 方法。
- 类构造器（如 `Path`、`Counter`）不在此列：现有 definitions 只收
  function/method，加入构造器白名单会绕开本地类的守卫，宁漏不错。
- schema 未变（v8），解析器 v38 只触发派生调用边统计重算。

## 验证

- 定向：`node --test test/callgraph.test.js` 42/42。
- 全量：`npm test` 897/897（LANG=en 与 zh）；覆盖率 / lint / typecheck /
  verify:host / verify:wiki / verify:arch / scan:secrets 见最终门禁输出。
- `npm run bench -- 1000`：混合 Python 场景 200/200 external；前几批的
  继承、导入绑定、barrel 断言仍通过。

## 回滚

`git revert <commit>`；解析器 v38 → v37 仅触发调用边统计重算，无数据迁移。
