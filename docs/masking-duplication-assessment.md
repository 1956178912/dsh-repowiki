# 提案：遮蔽逻辑的技术债评估（建议保持现状 + 新增语言走通用遮蔽器）

## 背景

audit-code 指出"遮蔽逻辑在 4+ 处重复且规则分叉是最大技术债"。实际盘点：

| 位置 | 数量 | 服务对象 |
|---|---|---|
| `src/callgraph.js` `maskSources` | 1 | 调用点/继承遮蔽（全部语言，v0.303 起按语言分流注释规则） |
| `src/symbols.js` 各语言 `xxxScan` | 22（shell/julia/nim/ocaml/haskell/erlang/solidity/clojure/hcl/groovy/powershell/fortran/perl/pascal/nix/vbnet/tcl/fsharp/ada/verilog/objc/matlab） | 符号提取的 masked 行 + 依赖提取的 code 行（双轨） |
| `src/symbols.js` `stripLuaComments` 等单用途 | 若干 | 单语言块注释 |

共同模式：逐字符状态机（`quote`/`blockDepth` 跨行状态）、注释与字符串识别、
`code`（保留字符串内容供依赖路径读取）与 `masked`（遮蔽供符号/调用匹配）
双轨输出。

## 为什么不建议抽象成统一遮蔽器

1. **语义特例已被 53 个 parser 版本与 2200+ 测试固化**：Julia 的 `#=…=#`
   嵌套块注释、三引号跨行、Shell 的引号跨行延续、Perl 的 POD、Fortran 的
   continuation、MATLAB 的 `'` 转置歧义、OCaml/Haskell 的嵌套括号注释……
   每语言都是"看似同构、实则分叉"的规则。抽象后仍需大量特判配置，
   DRY 收益被特例淹没。
2. **回归风险极高**：一次抽象错误同时影响 22 种语言的符号/依赖/调用
   三条链路，且多数语言没有真实语料基准（只有 Python/JS/Shell 有
   AITester/skillspector/自索引三语料持续验证）。
3. **双轨语义不可统一**：`code` 行与 `masked` 行的字幕保留策略随语言
   不同（Shell 保留 `${VAR}`、Julia 保留引号字符、Python 遮蔽字符串内容）。

## 建议（低风险路径）

- **现有 22 个 scan 不重构**；保持"每语言显式、规则就地可读"的形态。
- **新增语言**时若注释/字符串规则与现有某 scan 同构，直接复用该函数
  或写同构实现，不强制抽象。
- 若未来某个 scan 出现真实语料暴露的缺陷，**单点修复**（如 v0.302 的
  maskSources 三引号、v0.303 的按语言分流、v0.304 的 heredoc 嵌套），
  每次 bump parser 并附回归测试——这是本项目已验证的演进模式。
- 通用遮蔽器（规则配置化）可作为**独立实验**（新文件 + 新语言试点），
  成功后再评估替换，不在主链路冒险。

## 状态

评估后归档：**保持现状**。记录为"已知技术债（重复但可控）"，避免
"为了 DRY 而 DRY"的重构风险。
