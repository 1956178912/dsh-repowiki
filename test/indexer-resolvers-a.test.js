/**
 * 索引器语言解析器契约 A 批（F# / Perl / Tcl / Nix / Pascal / Shell /
 * R / Julia / Nim / Solidity / PowerShell）：每种语言构造
 * "命中 + 未命中 + 守卫（绝对路径/上跳/外部名）"三类 import，
 * 断言命中的解析器产出依赖边、未命中与守卫路径保守返回 null（不建边、
 * 不抛错、不影响其他边）。
 *
 * 这些解析器的兜底 return null 与守卫分支此前从未被执行
 * （既有测试覆盖 JS/TS/Python 为主）；本批用真实临时目录 + fake-fs
 * 驱动 buildIndex 全链路验证。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import * as nodefs from 'node:fs'
import * as path from 'node:path'
import * as os from 'node:os'
import { makeFakeFs } from './fake-fs.mjs'
import { buildIndex } from '../src/indexer.js'

/**
 * 创建临时项目并写入 fixture 文件。
 * @param {Record<string,string>} files - 相对路径 → 内容。
 * @returns {string} 项目根绝对路径。
 */
function makeProject(files) {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-rsva-'))
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel)
    nodefs.mkdirSync(path.dirname(abs), { recursive: true })
    nodefs.writeFileSync(abs, content)
  }
  return dir
}

/** 收集 doc 的依赖边为 "from -> to" 字符串集合。 */
const edgeSet = doc => new Set(doc.edges.map(e => `${e.from} -> ${e.to}`))

test('F#：open 命中模块、逐段回退与非法名称都不误建边', async () => {
  const dir = makeProject({
    'lib/mod.fs': 'module MyMod\nlet x = 1\n',
    'app.fs': 'open MyMod\nopen Unseen.Deep\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  // open MyMod 命中模块映射；open Unseen.Deep 逐段回退（Deep→Unseen）后耗尽
  assert.deepEqual([...edgeSet(doc)], ['app.fs -> lib/mod.fs'])
})

test('Perl：use/require 命中 lib 根与脚本目录，未命中按 null 兜底', async () => {
  const dir = makeProject({
    'lib/Tool.pm': 'package Tool;\n1;\n',
    'scripts/tool.pl': 'print 1;\n',
    'scripts/app.pl': 'use Tool;\nrequire "./tool.pl";\nuse Missing::Deep;\nrequire "./gone.pl";\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  // use Tool 经 lib/ 根命中；./tool.pl 经脚本目录回退命中；
  // Missing::Deep（外部 CPAN）与 ./gone.pl（不存在）不建边
  assert.deepEqual([...edgeSet(doc)].sort(), [
    'scripts/app.pl -> lib/Tool.pm',
    'scripts/app.pl -> scripts/tool.pl',
  ])
})

test('Tcl：source 命中同目录与项目根，未命中按起始行兜底不建边', async () => {
  const dir = makeProject({
    'main.tcl': 'source lib.tcl\nsource gone.tcl\n',
    'lib.tcl': 'proc hi {} { return 1 }\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.deepEqual([...edgeSet(doc)], ['main.tcl -> lib.tcl'])
})

test('Nix：import 命中相对路径与默认文件，未命中与搜索路径不建边', async () => {
  const dir = makeProject({
    'dep.nix': '{ }: 1\n',
    'svc/default.nix': '{ }: 2\n',
    'main.nix': 'let d = import ./dep.nix; s = import ./svc; g = import ./gone.nix; in\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  // ./svc 命中目录下的 default.nix；./gone.nix 不存在
  assert.deepEqual([...edgeSet(doc)].sort(), [
    'main.nix -> dep.nix',
    'main.nix -> svc/default.nix',
  ])
})

test('Pascal：uses 纯单元名与 in 路径形式都能命中，非法名与缺失路径不建边', async () => {
  const dir = makeProject({
    'units/sysutils.pas': 'unit SysUtils;\ninterface\nimplementation\nend.\n',
    'main.pas': "program Main;\nuses SysUtils, Missing in 'sub/gone.pas';\nbegin\nend.\n",
    'bad.pas': "program Bad;\nuses U in '9bad';\nbegin\nend.\n",
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  // 纯单元名按小写文件名映射命中；in 'sub/gone.pas' 路径分支耗尽不建边；
  // in '9bad' 非法单元名（不含路径特征）按守卫拒绝
  assert.deepEqual([...edgeSet(doc)], ['main.pas -> units/sysutils.pas'])
})

test('Shell：source/dot 命中同目录与项目根，未命中按 null 兜底', async () => {
  const dir = makeProject({
    'main.sh': 'source lib.sh\n. gone.sh\nsource /etc/profile\n',
    'lib.sh': 'hi() { echo hi; }\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  // /etc/profile 是绝对路径（守卫拒绝），gone.sh 不存在
  assert.deepEqual([...edgeSet(doc)], ['main.sh -> lib.sh'])
})

test('R：source 命中 .R/.r 后缀，未命中与绝对路径不建边', async () => {
  const dir = makeProject({
    'main.R': 'source("dep.R")\nsource("gone.R")\nsource("/abs.R")\n',
    'dep.R': 'f <- function(x) x\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.deepEqual([...edgeSet(doc)], ['main.R -> dep.R'])
})

test('Julia：include 命中同目录并补 .jl，未命中按文件尾兜底', async () => {
  const dir = makeProject({
    'main.jl': 'include("dep.jl")\ninclude("gone")\n',
    'dep.jl': 'f() = 1\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  // gone 补 .jl 后仍不存在 → 不建边
  assert.deepEqual([...edgeSet(doc)], ['main.jl -> dep.jl'])
})

test('Nim：import 命中 src 根与同目录，std/ 与未命中不建边', async () => {
  const dir = makeProject({
    'src/util.nim': 'proc hi() = echo 1\n',
    'src/main.nim': 'import util\nimport gone\nimport std/tables\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.deepEqual([...edgeSet(doc)], ['src/main.nim -> src/util.nim'])
})

test('Solidity：相对 import 命中并补 .sol，外部依赖与未命中不建边', async () => {
  const dir = makeProject({
    'Dep.sol': 'contract Dep {}\n',
    'Main.sol': 'import "./Dep.sol";\nimport "./gone.sol";\nimport "@openzeppelin/Token.sol";\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  // @openzeppelin/... 是 npm 外部依赖（非相对路径守卫拒绝）
  assert.deepEqual([...edgeSet(doc)], ['Main.sol -> Dep.sol'])
})

test('PowerShell：using module 命中 .psm1，未命中与裸模块名不建边', async () => {
  const dir = makeProject({
    'mod.psm1': 'function Invoke-Thing { }\n',
    'main.ps1': 'using module .\\mod.psm1\nusing module .\\gone.psm1\nusing module NonBare\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  // 裸模块名 NonBare 无路径特征（守卫拒绝）；gone.psm1 不存在
  assert.deepEqual([...edgeSet(doc)], ['main.ps1 -> mod.psm1'])
})
