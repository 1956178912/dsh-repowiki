# 分支覆盖率天花板论证（结构性不可达台账）

> 滚动维护：随版本更新当前数值与模块分类；每轮覆盖率批次后核对。
> 权威度量以 `npm run coverage:check` 实时输出为准（本文数值截至 v0.387.0 开发时）。

## 执行摘要

- 全仓分支覆盖率 **92.28%**（阈值 85%，余量 7.28 点），行覆盖 99.43%、函数覆盖 97.94%。
- 结论：剩余缺口以 **结构性不可达的防御代码**（A 类）为主，可测但成本高（B 类）次之，
  真正值得继续补的（C 类）已经是少数。把 85% 阈值之上的投入转向真实缺陷预防
  （真实语料 A/B 回归、 bench 、 arch 基线）比把 92→95 更划算；后者边际成本
  急剧上升而质量收益递减。
- 本台账的作用：把"为什么不冲 95%"从感觉变成可审计的分类账，并防止后人
  把 A 类当作测试疏漏反复空转。

## 度量体系与三个已知陷阱

- 度量：`node --test --experimental-test-coverage test/*.test.js` 的模块表
  （**列序 file | line % | branch % | funcs % | uncovered lines**——取第 3 列，
  历史上已 4 次误读列序）+ `scripts/check-coverage.mjs` 汇总判据。
- V8 覆盖率探针的粒度限制（一手验证）：
  1. **函数顶层 range 掩盖**：函数体若被调用且外层 range count>0，内部行级
     细节可能仍不可分辨；相反对 `continue`/`break`/早退 `return`，探针可能
     报未覆盖而逻辑上已被测试覆盖（假阳性）。graph-rank.js 的 L36/37（坏边
     continue）与 L154（空图早退）均有测试断言其返回值，探针仍报 0。
  2. **条件表达式不细分**：三元 / `&&` / `??` 的左右支在行级探针下无法单独
     定位，只能靠读源码 + 偏移量解码（`NODE_V8_COVERAGE` 的 JSON range 反查
     字节偏移）。
  3. **守卫三元不进分支分母**：`typeof x === 'string' ? a : b` 这类浅层守卫
     三元不计入 branch 百分比的分母/分子，且 range 报告受同次运行的 range
     合并影响（未覆盖条目数可反向漂移，stack.js 56→83 的一手验证）。
     因此一个守卫密集型模块的 branch% 在加守卫测试后可纹丝不动——
     这不是测试无效，是计数口径不认这些分支。
- 因此台账的分支分类以 **源码阅读 + 偏移量解码** 为准，探针数字仅作入口。

## 缺口三分法

### A 类：结构性不可达（防御性代码，非测试疏漏）

特征：代码存在是为了防御"按契约/不变量不可能发生"的状态。典型形态：

1. **Map/Set 防御默认**：`map.get(k) ?? 0`，而 map 在同一函数前序已用全量键
   初始化（键必存在 → `??` 右侧不可达）。
2. **算法循环不变量保护**：Tarjan 的 `low.get(frame.node)` / `index.get(neighbour) ?? 0`——
   进入该分支前 `index.has` / `onStack.has` 守卫已保证键存在。
3. **契约必然字段**：outputSchema 把字段标为 required、调用方构造的对象
   保证字段存在时，处理函数里的 `field ?? fallback` 不可达。

处置：**保留代码、登记台账、不写测试**。删除防御代码会牺牲鲁棒性（未来
重构破坏不变量时静默出错），为覆盖率删除防御是本末倒置。

### B 类：可测但成本不可接受

特征：逻辑可达，但夹具成本与收益严重不匹配。典型形态：

1. **DOM 渲染分支**（`client.js` 87.29）：浏览器端渲染错误边界/降级分支，
   现有烟雾测试覆盖主路径；逐分支补需要 DOM 级夹具。
2. **工具 execute 的子代理错误路径**（tool-* 模块 87.9–90.9）：需要伪造
   `ctx.subagents` 的各类失败组合，部分已在 tool-llm mock 设施覆盖。
3. **超大规模夹具**：如 `MAX_FUNCTIONS_TOTAL=4000` 的截断已用 11×401 符号
   夹具覆盖，更大规模只证明同一分支。

处置：按 backlog 顺序、在边际成本低时补；不列为质量缺口。

### C 类：剩余可测（真正值得补）

特征：纯函数或纯算法边界，夹具小。当前已知 C 类条目：

- `call-insights.js` 的 `moduleSites` 分支（call 无 fromSymbol 的模块级调用）、
  排序决胜三元（同 path 不同 symbol 的输入）；Tarjan 内部边界见下。
- `tool-*` 的参数归一回退（与 R28–R32 已补的模式同构）。

## 一手证据案例

### 案例 1：graph-rank.js 91.07（天花板 ≈ 91，6 处 A 类 + 3 处探针假阳性）

偏移量解码的全部 9 个未覆盖 range：

| 位置 | 代码 | 分类 |
|---|---|---|
| L118 | `(graph.outDegree.get(path) ?? 0)` 的 `??`（dangling 累加） | A：`rank` 由全 nodes 初始化 |
| L125 | `(rank.get(from) ?? 0)` 的 `??` | A：from ∈ adjacency 键 ⊆ nodes，rank 全初始化 |
| L126 | `(next.get(to) ?? 0)` 的 `??` | A：next 先为全 nodes set base |
| L129 ×2 | `(next.get(path) ?? 0)`、`(rank.get(path) ?? 0)` 的 `??` | A：同上 |
| L160 | `rank.get(path) ?? 0` 的 `??` | A：entries 的 path 来自 nodes |
| L36 / L37 | 坏边 / 自引用 `continue` | **探针假阳性**：`computeFileRank([null, {from:1,to:'a'}, {}])` 与自引用测试断言了这些路径 |
| L154 | 空图早退 `return` | **探针假阳性**：`computeFileRank([])` 的断言即此路径 |

即：graph-rank 的 91.07 里，约 6 个分支是 A 类（删掉 `??` 不改变任何行为），
其余 3 处是度量假阳性——模块真实覆盖率 ≈ 100%。

### 案例 3：stack.js 91.49（V8 分支计数口径伪缺口）

一手验证（R37）：给 `stack.js` 加 9 个守卫测试（podspec JSON 四态、
collect 四守卫、composer 坏输入三分、opam/godot/mix/pub 缺字段——此前
`*.podspec.json` 路径**完全无测试**），`NODE_V8_COVERAGE` 的未覆盖 range
反而从 56 **涨到 83**，而模块 branch% 纹丝不动（91.47–91.49）。

这说明该模块剩余缺口的主体是**守卫三元**（`typeof x === 'string' ? a : b`
这类浅层类型守卫），它们一不进入 V8 的 branch 分母/分子（加测试当然不
动百分比），二在 range 层面的报告还受同次运行的 range 合并影响
（未覆盖条目数可以反向漂移）。这与案例 1 的探针假阳性、R34 的
`tool-export` 三元支（render 四条件矩阵全测而 91.11 不变）同源。

结论：`stack.js` 91.49 与 `graph-rank` 91.07 同性质——真实行为覆盖率远
高于 branch%（行覆盖 99.63），剩余 8.5% 是计数口径伪缺口。此类模块的
守卫测试价值在**行为锁定**（各生态解析器的守卫语义：坏 JSON/缺字段/
未映射依赖如何降级），不在分数。

### 案例 2：call-insights.js 85.83（Tarjan 不变量保护为主）

未覆盖 range 偏移量解码（节选）：

| 位置 | 代码 | 分类 |
|---|---|---|
| L118 ×2 | `low.get(frame.node) ?? 0`、`index.get(neighbour) ?? 0` | A：分支守卫 `index.has` / `onStack.has` 已保证键存在 |
| L132 ×2 | `low.get(parent.node) ?? 0`、`low.get(frame.node) ?? 0` | A：Tarjan 回溯时父子节点均在栈中、low 已设 |
| L133 ×2 | `low.get / index.get(frame.node) ?? 0` | A：外层 `index.has(root)` 守卫 |
| L138 | `stack.pop()` 的 `undefined` break | A：`while (stack.length > 0)` 已保证非 undefined |
| L172 | `adjacency.get(node) ?? []` | A/B 临界：SCC 成员必有环内出边；纯被调符号构造可触发但意义有限 |
| L68–69 | `fromSymbol` 非字符串 → `moduleSites += 1` | **C：可测**（call 无 fromSymbol 的一条路径） |
| L250 | 排序决胜三元 `: a.path < b.path ? -1 : 1` 等 | **C：可测**（同 path 不同 symbol 的排序输入） |

## 模块现状（<92% 分支，截至 v0.391.0）

| 模块 | 分支 % | 主导缺口分类 |
|---|---|---|
| client.js | 87.29 | B（DOM 渲染分支） |
| call-insights.js | 86.82 | A（Tarjan 不变量；C 类已 R34 清完） |
| indexer.js | 87.63 | A（防御默认密集）+ B（条件表达式探针无法定位） |
| hybrid-search.js | 87.64 | A/B（降级路径与防御默认） |
| tool-context.js | 87.92 | B（子代理交互错误路径） |
| tool-impact.js | 88.01 | B（execute 触发的 notes 分支） |
| architecture-page.js | 90.68 | B/C |
| tool-extract.js | 90.73 | B（R31 已从 86.43 提升） |
| tool-memory.js | 90.74 | B |
| tool-index.js | 90.91 | B |
| graph-rank.js | 91.07 | A（本文案例 1：天花板，真实 ≈100） |
| tool-export.js | 91.11 | C（render 条件展开；V8 不细分三元支） |
| stack.js | 91.49 | V8 口径伪缺口（本文案例 3）；守卫语义已行为锁定 |
| impact.js | 91.57 | C（R32 已从 87.21 提升） |
| tool-edit.js | 91.67 | C |
| usages.js | 91.43 | C |

已清零或接近的参照：`sfc.js` 100（R33）、`transfer.js` 97.52（R35，
行覆盖 100）、`util.js` 98.70、`duplicates.js` 97.01、`unused-exports.js`
98.39、`complexity.js` 96.30、`prompts.js` 95.00、`layers.js` 95.00、
`references.js` 95.03（R34）。

## 天花板估算与维持策略

- 若把 A 类全部"证实为不可达"（不是覆盖，而是从分母里标记），
  全仓分支的理论上限约在 **94–95%**；继续硬冲 95 意味着为防御代码写
  无信息量的测试或删防御——两者都损害工程价值。
- 维持策略：
  1. 阈值已设 lines 95 / branches 85 / functions 85，`coverage:check`
     在每次发布流水线强制执行；
  2. 新功能/修复的测试批次顺带覆盖其 C 类分支（probe-first 方法不变）；
  3. 本台账随版本滚动：每轮批次更新模块表，A 类条目附偏移量解码证据；
  4. 模块若因重构出现新的 A 类代码，先评估能否改为 narrowing（`if (key in map)`）
     而非 `??`，减少不可达分支的总量。

## 回归保护：覆盖率批次的 A/B 零回归证据

覆盖率批次全部为纯测试变更（无产品代码改动、无解析器 bump），其不破坏
索引行为的最强证据是**真实语料 A/B**：对两个第三方仓库用基准版本与当前
版本分别构建完整索引，归一化 `generatedAt` / `durationMs` 后逐字段比对。

- 方法：`git worktree add <基线标签>` + `node /tmp/ab-index-r23.mjs <checkout>
  <目标仓库> <输出>`（脚本经 fake-fs 直接驱动 `buildIndex`，不经工具层）。
- 最近一次结果（v0.385.0 → v0.389.0，即四个覆盖率批次 R32–R35 之后）：
  - AITester（1000 文件 / 21741 符号 / 4284 边 / 20000 调用）：
    **逐字段完全一致**（含 stats 全量与 files/edges/calls 数组）。
  - skillspector（181 文件 / 3407 符号 / 639 边 / 4601 调用）：
    **逐字段完全一致**。
- 结论：92.1% 的分支实绩建立在零行为回归之上；后续每轮纯测试批次建议
  复跑此 A/B（约 30 秒）作为发布前检查。若批次含解析器改动，
  A/B 差异应与 `docs/compatibility.md` 的版本链记录逐一对应。

## 附：台账方法论（供后续轮次复用）

1. 跑 `node --test --experimental-test-coverage test/*.test.js` 拿模块表（第 3 列）；
2. 对目标模块跑 `NODE_V8_COVERAGE=<dir> node --test test/<模块>*.test.js`；
3. 读 `coverage-*.json` 的 `result[].functions[].ranges`，筛 `count===0`；
4. 用 `src.slice(0, startOffset).split('\n').length` 把偏移量映射到行号；
5. 逐行读源码分类 A/B/C，A 类必须有"为什么不可达"的一句话说理（契约/不变量）。
