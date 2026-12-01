/**
 * 索引编排器单元测试：在真实临时目录里造项目，验证遍历、提取、依赖边。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import * as nodefs from 'node:fs'
import * as path from 'node:path'
import * as os from 'node:os'
import { makeFakeFs } from './fake-fs.mjs'
import { buildIndex, digestText, stripJsonc } from '../src/indexer.js'
import { buildReferenceIndex } from '../src/references.js'
import { INDEX_SCHEMA_VERSION, INDEX_PARSER_VERSION, DIGEST_CHARS, MAX_FILE_BYTES } from '../src/schema.js'

/**
 * 创建临时项目并写入 fixture 文件。
 * @param {Record<string,string>} files - 相对路径 → 内容。
 * @returns {string} 项目根绝对路径。
 */
function makeProject(files) {
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-idx-'))
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel)
    nodefs.mkdirSync(path.dirname(abs), { recursive: true })
    nodefs.writeFileSync(abs, content)
  }
  return dir
}

test('端到端：JS/TS 项目产出符号、依赖边与技术栈', async () => {
  const dir = makeProject({
    'package.json': JSON.stringify({ name: 'demo', version: '0.1.0', dependencies: { express: '^4' } }),
    'src/app.ts': 'export function start(port: number) { return port }\n',
    'src/util.js': 'const help = (x) => x\nmodule.exports = { help }\n',
    'src/index.ts': "import { start } from './app';\nstart(3000);\n",
  })
  const fs = makeFakeFs(dir)
  const doc = await buildIndex(fs, dir)

  assert.equal(doc.schemaVersion, INDEX_SCHEMA_VERSION)
  assert.equal(doc.stack.projectName, 'demo')
  assert.ok(doc.stack.technologies.some(t => t.name === 'Express'))
  const paths = doc.files.map(f => f.path)
  assert.ok(paths.includes('src/app.ts'))
  assert.ok(paths.includes('src/util.js'))
  assert.ok(paths.includes('src/index.ts'))

  const app = doc.files.find(f => f.path === 'src/app.ts')
  assert.ok(app.symbols.some(s => s.name === 'start' && s.kind === 'function' && s.exported))
  assert.equal(app.lines, 1, 'v6 记录源码行数')
  assert.equal(doc.files.find(f => f.path === 'src/util.js').lines, 2)

  // 依赖边：src/index.ts → src/app.ts（.ts 后缀解析）
  const edge = doc.edges.find(e => e.from === 'src/index.ts')
  assert.ok(edge, '存在依赖边')
  assert.equal(edge.to, 'src/app.ts')
  assert.equal(edge.line, 1, '边记录 import 所在行（v5）')
  assert.deepEqual(edge.symbols, ['start'], '符号级引用')

  // stats 自洽
  assert.equal(doc.stats.files, 3)
  assert.equal(doc.stats.symbols, doc.files.reduce((n, f) => n + f.symbols.length, 0))
  assert.equal(doc.stats.edges, doc.edges.length)
})

test('依赖边：未解析的相对 import 不产生边（JS/Python 均返回 null）', async () => {
  const dir = makeProject({
    'src/a.ts': "import { x } from './missing'\nimport './also/missing'\n",
    'py/b.py': 'from .gone import x\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.equal(doc.edges.length, 0, '目标文件不在索引中时不建边')
})

test('Python 项目：相对与绝对 import 解析、方法归属', async () => {
  const dir = makeProject({
    'pkg/__init__.py': '',
    'pkg/mod.py': 'def hello():\n    return 1\n',
    'pkg/main.py': 'from .mod import hello\n\nhello()\n',
    'pkg/other.py': 'from pkg.mod import hello\n',
  })
  const fs = makeFakeFs(dir)
  const doc = await buildIndex(fs, dir)
  const edges = doc.edges.filter(e => e.to === 'pkg/mod.py')
  assert.ok(edges.some(e => e.from === 'pkg/main.py'), 'from .mod 相对引用解析')
  assert.equal(edges.find(e => e.from === 'pkg/other.py')?.line, 1, '绝对包名引用解析到同仓库文件')

  const mod = doc.files.find(f => f.path === 'pkg/mod.py')
  assert.ok(mod.symbols.some(s => s.name === 'hello' && s.kind === 'function'))
})

test('Python 绝对导入：项目根与 src/lib 导入根，from-import 优先子模块', async () => {
  const dir = makeProject({
    'src/app/__init__.py': '',
    'src/app/core.py': 'def core():\n    return 1\n',
    'src/app/services/__init__.py': '',
    'src/app/services/user.py': 'def get_user():\n    return 1\n',
    'src/app/main.py': [
      'import app.core',
      'from app.services.user import get_user',
      'from app.services import user',
      'from app import core',
      'import os',
      'from requests import get',
    ].join('\n'),
    'tests/test_main.py': 'from app.core import core\n',
    'lib/toolkit/__init__.py': '',
    'lib/toolkit/strings.py': 'def clean():\n    return ""\n',
    'lib/toolkit/user.py': 'from toolkit.strings import clean\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  const edge = (from, to) => doc.edges.find(e => e.from === from && e.to === to)
  assert.deepEqual(
    doc.edges.filter(e => e.from === 'src/app/main.py').map(e => [e.line, e.to]),
    [
      [1, 'src/app/core.py'],
      [2, 'src/app/services/user.py'],
      [3, 'src/app/services/user.py'],
      [4, 'src/app/core.py'],
    ],
    'import a.b、from a.b.c、from 包 import 子模块、from app import core 各自解析；标准库/第三方不建边',
  )
  assert.equal(edge('tests/test_main.py', 'src/app/core.py')?.line, 1, '测试目录同样使用 src 导入根')
  assert.equal(edge('lib/toolkit/user.py', 'lib/toolkit/strings.py')?.line, 1, 'lib 布局作为导入根')
})

test('多语言：Go/Rust/Java 符号、本地依赖边、语言分布与 JVM 技术栈', async () => {
  const dir = makeProject({
    'go.mod': 'module example.com/demo\n\ngo 1.22\n',
    'main.go': 'package main\n\nimport "example.com/demo/internal/greeter"\n\nfunc main() { greeter.Hello() }\n',
    'internal/greeter/greeter.go': 'package greeter\n\nfunc Hello() {}\n',
    'Cargo.toml': '[package]\nname = "demo"\n',
    'src/lib.rs': 'pub mod a;\npub mod b;\n',
    'src/a.rs': 'pub struct Thing;\npub fn hello() {}\n',
    'src/b.rs': 'use crate::a::{hello, Thing};\n',
    'pom.xml': [
      '<project>',
      '  <artifactId>demo</artifactId>',
      '  <dependencies>',
      '    <dependency><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-web</artifactId><version>3.2.0</version></dependency>',
      '  </dependencies>',
      '</project>',
    ].join('\n'),
    'src/main/java/com/acme/App.java': 'package com.acme;\nimport com.acme.util.Helper;\npublic class App { public static void main(String[] args) { Helper.run(); } }\n',
    'src/main/java/com/acme/util/Helper.java': 'package com.acme.util;\npublic class Helper { public static void run() {} }\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)

  assert.deepEqual(doc.stats.languages, { go: 2, java: 2, rust: 3 })
  assert.ok(doc.files.find(f => f.path === 'main.go').symbols.some(s => s.name === 'main' && s.kind === 'function'))
  assert.ok(doc.files.find(f => f.path === 'src/a.rs').symbols.some(s => s.name === 'Thing' && s.kind === 'class'))
  assert.ok(doc.files.find(f => f.path === 'src/main/java/com/acme/App.java').symbols.some(s => s.name === 'App' && s.kind === 'class'))

  const edge = (from, to) => doc.edges.find(e => e.from === from && e.to === to)
  assert.equal(edge('main.go', 'internal/greeter/greeter.go')?.line, 3, 'Go import 行号')
  assert.equal(edge('src/b.rs', 'src/a.rs')?.line, 1, 'Rust use 行号')
  assert.equal(edge('src/lib.rs', 'src/a.rs')?.line, 1, 'Rust mod 行号')
  assert.equal(edge('src/main/java/com/acme/App.java', 'src/main/java/com/acme/util/Helper.java')?.line, 2, 'Java import 行号')

  assert.equal(doc.stack.projectName, 'demo')
  assert.ok(doc.stack.technologies.some(t => t.name === 'Spring Boot' && t.ecosystem === 'jvm'))
  assert.equal(doc.stack.dependencyCounts.maven, 1)
})

test('Java：通配符与 static 成员 import 解析到类文件', async () => {
  const dir = makeProject({
    'src/main/java/com/acme/util/Helper.java': 'package com.acme.util;\npublic class Helper { public static void run() {} }\n',
    'src/main/java/com/acme/App.java': [
      'package com.acme;',
      'import com.acme.util.*;',
      'import static com.acme.util.Helper.run;',
      'public class App {}',
    ].join('\n'),
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  const fromApp = doc.edges.filter(e => e.from === 'src/main/java/com/acme/App.java')
  assert.equal(fromApp.length, 2, '通配符与 static 导入各产生一条边')
  assert.ok(fromApp.every(e => e.to === 'src/main/java/com/acme/util/Helper.java'))
  const staticEdge = fromApp.find(e => e.line === 3)
  assert.deepEqual(staticEdge?.symbols, ['run'], 'static 成员导入符号为成员名')
  const wildcardEdge = fromApp.find(e => e.line === 2)
  assert.deepEqual(wildcardEdge?.symbols, [], '普通通配导入保持文件级边')
})

test('C#：using static 解析到类文件并记潜在通配引用', async () => {
  const dir = makeProject({
    'src/App/Program.cs': [
      'using static App.Math.Util;',
      'using System;',
      'class Program { static int Run() { return Abs(-1); } }',
    ].join('\n'),
    'src/App/Math/Util.cs': 'namespace App.Math;\npublic static class Util {\n  public static int Abs(int x) { return x < 0 ? -x : x; }\n}\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  const fromProgram = doc.edges.filter(e => e.from === 'src/App/Program.cs')

  assert.equal(fromProgram.length, 1, '仅静态导入解析到本地类文件')
  assert.equal(fromProgram[0].to, 'src/App/Math/Util.cs')
  assert.equal(fromProgram[0].line, 1, '保留 using 行号')
  assert.deepEqual(fromProgram[0].symbols, ['*'], '静态成员导入不臆造具体成员名')
})

test('Kotlin：类型通配导入记潜在引用，包通配保持文件级', async () => {
  const dir = makeProject({
    'src/com/acme/App.kt': [
      'package com.acme',
      'import com.acme.util.Constants.*',
      'import com.acme.util.*',
      'class App { fun run() = MAX_SIZE }',
    ].join('\n'),
    'src/com/acme/util/Constants.kt': 'package com.acme.util\nobject Constants {\n  const val MAX_SIZE = 1\n}\n',
    'src/com/acme/util/Helper.kt': 'package com.acme.util\nfun help() {}\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  const fromApp = doc.edges.filter(e => e.from === 'src/com/acme/App.kt')

  const typeWildcard = fromApp.find(e => e.line === 2)
  assert.equal(typeWildcard?.to, 'src/com/acme/util/Constants.kt', '类型通配解析到类型文件')
  assert.deepEqual(typeWildcard?.symbols, ['*'], '类型成员通配按潜在引用')

  const packageWildcard = fromApp.find(e => e.line === 3)
  assert.equal(packageWildcard?.to, 'src/com/acme/util/Constants.kt', '包通配解析到排序最前的代表文件')
  assert.deepEqual(packageWildcard?.symbols, [], '包通配不臆造具体符号')
})

test('Go：无 go.mod 时不解析、module 根导入解析到根包文件', async () => {
  const noMod = makeProject({
    'main.go': 'package main\nimport "fmt"\nfunc main() {}\n',
    'internal/pkg/pkg.go': 'package pkg\nfunc F() {}\n',
  })
  const without = await buildIndex(makeFakeFs(noMod), noMod)
  assert.equal(without.edges.length, 0, '缺少 go.mod module 路径时外部 import 不建边')

  const withMod = makeProject({
    'go.mod': 'module example.com/demo\n\ngo 1.22\n',
    'app.go': 'package main\nfunc App() {}\n',
    'internal/greeter/greeter.go': 'package greeter\nfunc Hello() {}\n',
    'internal/blank/blank.go': 'package blank\nfunc Init() {}\n',
    'main.go': [
      'package main',
      'import "example.com/demo"',
      'import alias "example.com/demo/internal/greeter"',
      'import _ "example.com/demo/internal/blank"',
      'func main() { App() }',
    ].join('\n'),
  })
  const doc = await buildIndex(makeFakeFs(withMod), withMod)
  assert.ok(doc.edges.some(e => e.from === 'main.go' && e.to === 'app.go'), 'module 根导入解析到根包代表文件')
  const greeterEdge = doc.edges.find(e => e.from === 'main.go' && e.to === 'internal/greeter/greeter.go')
  assert.deepEqual(greeterEdge?.aliases, [{ from: 'greeter', to: 'alias' }], 'Go 别名写入边')
  const blankEdge = doc.edges.find(e => e.from === 'main.go' && e.to === 'internal/blank/blank.go')
  assert.deepEqual(blankEdge?.symbols, [], '空白导入保留依赖边但无符号引用')
})

test('Rust：self/super 相对模块、无 crate 根降级', async () => {
  const dir = makeProject({
    'src/lib.rs': 'pub mod a;\n',
    'src/a.rs': 'pub mod inner;\npub fn hello() {}\n',
    'src/a/inner.rs': 'use super::hello;\nuse self::leaf::Y;\n',
    'src/a/inner/leaf.rs': 'pub struct Y;\n',
    'standalone.rs': 'use crate::missing::Z;\nuse local::Thing;\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  const inner = doc.edges.filter(e => e.from === 'src/a/inner.rs')
  assert.ok(inner.some(e => e.to === 'src/a.rs'), 'super::hello 解析到父模块文件')
  assert.ok(inner.some(e => e.to === 'src/a/inner/leaf.rs'), 'self::leaf 解析到子模块文件')
  assert.equal(doc.edges.filter(e => e.from === 'standalone.rs').length, 0, 'crate 根之外与未知本地路径不建边')
})

test('Rust：#[path] 显式模块路径解析到目标文件', async () => {
  const dir = makeProject({
    'Cargo.toml': '[package]\nname = "demo"\nversion = "0.1.0"\n',
    'src/main.rs': [
      '#[path = "generated/api.rs"]',
      'mod api;',
      'fn main() {}',
    ].join('\n'),
    'src/generated/api.rs': 'pub fn call() {}\n',
    'src/escape.rs': '#[path = "../../outside.rs"] mod outside;\n',
    'src/absolute.rs': '#[path = "/tmp/outside.rs"] mod outside;\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  const edge = doc.edges.find(e => e.from === 'src/main.rs' && e.to === 'src/generated/api.rs')
  assert.equal(edge?.kind, 'mod-path', '显式路径记为 mod-path')
  assert.equal(edge?.line, 2, '行号取 mod 语句行')
  assert.ok(!doc.edges.some(e => e.from === 'src/main.rs' && e.to.includes('api/mod.rs')),
    '有显式路径时不按模块名猜测')
  assert.ok(!doc.edges.some(e => e.from === 'src/escape.rs'), '越出项目根的路径不建边')
  assert.ok(!doc.edges.some(e => e.from === 'src/absolute.rs'), '绝对路径不建边')
})

test('Rust：include! 字面量路径建文件边，动态路径跳过', async () => {
  const dir = makeProject({
    'Cargo.toml': '[package]\nname = "demo"\nversion = "0.1.0"\n',
    'src/main.rs': [
      'include!("common.rs");',
      'include!(concat!(env!("OUT_DIR"), "/generated.rs"));',
      'fn main() {}',
    ].join('\n'),
    'src/common.rs': 'pub fn helper() {}\n',
    'src/escape.rs': 'include!("../../outside.rs");\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  const edges = doc.edges.filter(e => e.from === 'src/main.rs')

  assert.equal(edges.length, 1, '动态 concat!/env! 路径不建边')
  assert.deepEqual([edges[0].to, edges[0].kind, edges[0].line],
    ['src/common.rs', 'require', 1], 'include! 字面量解析到同目录文件')
  assert.ok(!doc.edges.some(e => e.from === 'src/escape.rs'), '越出项目根的 include! 不建边')
})

test('Rust：crate 入口再导出回退只对已导出名生效', async () => {
  const dir = makeProject({
    'Cargo.toml': '[package]\nname = "demo"\nversion = "0.1.0"\n',
    'src/lib.rs': 'pub mod core;\npub use crate::core::Foo;\n',
    'src/core.rs': 'pub struct Foo;\n',
    'src/app.rs': 'use crate::Foo;\nuse crate::Missing;\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  const appEdges = doc.edges.filter(edge => edge.from === 'src/app.rs')
  assert.deepEqual(appEdges.map(edge => [edge.line, edge.to, edge.symbols]), [
    [1, 'src/lib.rs', ['Foo']],
  ], '入口导出 Foo → 回退 lib.rs；Missing 不产生猜测边')
  const reexport = doc.edges.find(edge => edge.from === 'src/lib.rs' && edge.kind === 'reexport')
  assert.deepEqual([reexport.to, reexport.symbols], ['src/core.rs', ['Foo']], 'pub use 保留再导出形态')
})

test('C#/Kotlin/PHP：符号、本地依赖边与 Composer 技术栈', async () => {
  const dir = makeProject({
    'composer.json': JSON.stringify({
      name: 'acme/app',
      require: { 'laravel/framework': '^10', php: '^8.2' },
    }),
    'app/Models/User.php': '<?php\nnamespace App\\Models;\nclass User {}\n',
    'app/Services/UserService.php': [
      '<?php',
      'namespace App\\Services;',
      'use App\\Models\\User as U;',
      "require_once __DIR__ . '/bootstrap.php';",
      'class UserService {',
      '  public function run(): void {}',
      '}',
    ].join('\n'),
    'app/Services/bootstrap.php': '<?php\n',
    'src/App/Models/User.cs': 'namespace App.Models;\npublic class User {}\n',
    'src/App/Services/UserService.cs': [
      'using App.Models;',
      'using U = App.Models.User;',
      'namespace App.Services;',
      'public class UserService {',
      '  public int Add(int a, int b) { return a + b; }',
      '}',
    ].join('\n'),
    'src/main/kotlin/com/acme/App.kt': [
      'package com.acme',
      'import com.acme.util.Helper',
      'import com.acme.util.Helper as H',
      'class App {',
      '  fun run() {}',
      '}',
    ].join('\n'),
    'src/main/kotlin/com/acme/util/Helper.kt': 'package com.acme.util\nobject Helper {\n  fun help() {}\n}\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)

  assert.deepEqual(doc.stats.languages, { csharp: 2, kotlin: 2, php: 3 })
  assert.ok(doc.files.find(f => f.path === 'src/App/Services/UserService.cs').symbols.some(s => s.name === 'Add' && s.kind === 'method'))
  assert.ok(doc.files.find(f => f.path === 'src/main/kotlin/com/acme/App.kt').symbols.some(s => s.name === 'run' && s.parent === 'App'))
  assert.ok(doc.files.find(f => f.path === 'app/Services/UserService.php').symbols.some(s => s.name === 'run' && s.parent === 'UserService'))

  const edge = (from, to) => doc.edges.find(e => e.from === from && e.to === to)
  assert.equal(edge('app/Services/UserService.php', 'app/Models/User.php')?.line, 3, 'PHP use 行号')
  assert.deepEqual(edge('app/Services/UserService.php', 'app/Models/User.php')?.aliases,
    [{ from: 'User', to: 'U' }], 'PHP use as 别名写入边')
  assert.equal(edge('app/Services/UserService.php', 'app/Services/bootstrap.php')?.line, 4, 'PHP __DIR__ require')
  assert.equal(edge('src/App/Services/UserService.cs', 'src/App/Models/User.cs')?.line, 1, 'C# using 行号')
  assert.equal(edge('src/main/kotlin/com/acme/App.kt', 'src/main/kotlin/com/acme/util/Helper.kt')?.line, 2, 'Kotlin import 行号')
  assert.deepEqual(
    doc.edges.find(e => e.from === 'src/App/Services/UserService.cs' && e.aliases)?.aliases,
    [{ from: 'User', to: 'U' }], 'C# using 别名写入边',
  )
  assert.deepEqual(
    doc.edges.find(e => e.from === 'src/main/kotlin/com/acme/App.kt' && e.aliases)?.aliases,
    [{ from: 'Helper', to: 'H' }], 'Kotlin as 别名写入边',
  )

  assert.equal(doc.stack.projectName, 'acme/app')
  assert.ok(doc.stack.technologies.some(t => t.name === 'Laravel' && t.ecosystem === 'composer'))
  assert.equal(doc.stack.dependencyCounts.composer, 2)
})

test('PHP：composer PSR-4 映射解析 use（最长前缀、autoload-dev、嵌套包）', async () => {
  const dir = makeProject({
    'composer.json': JSON.stringify({
      name: 'acme/app',
      require: { 'laravel/framework': '^10' },
      autoload: {
        'psr-4': {
          'App\\': 'src/',
          'App\\Models\\': 'models/',
          'Legacy\\': ['legacy/src/', 'legacy/generated/'],
          '': 'fallback/',
        },
      },
      'autoload-dev': { 'psr-4': { 'Tests\\': 'tests/' } },
    }),
    'src/Http/Controller.php': [
      '<?php',
      'namespace App\\Http;',
      'use App\\Models\\User;',
      'use Legacy\\Thing;',
      'use Tests\\Fixtures\\PostFactory;',
      'use Misc\\Helper;',
      'use Monolog\\Logger;',
      'class Controller {}',
    ].join('\n'),
    'models/User.php': '<?php\nnamespace App\\Models;\nclass User {}\n',
    'legacy/src/Thing.php': '<?php\nnamespace Legacy;\nclass Thing {}\n',
    'tests/Fixtures/PostFactory.php': '<?php\nnamespace Tests\\Fixtures;\nclass PostFactory {}\n',
    'fallback/Misc/Helper.php': '<?php\nnamespace Misc;\nclass Helper {}\n',
    'packages/admin/composer.json': JSON.stringify({
      autoload: { 'psr-4': { 'Admin\\': 'lib/' } },
    }),
    'packages/admin/lib/Dashboard.php': '<?php\nnamespace Admin;\nclass Dashboard {}\n',
    'packages/admin/lib/Panel.php': [
      '<?php',
      'namespace Admin;',
      'use Admin\\Dashboard;',
      'class Panel {}',
    ].join('\n'),
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  const edge = (from, to) => doc.edges.find(e => e.from === from && e.to === to)

  assert.equal(edge('src/Http/Controller.php', 'models/User.php')?.line, 3, '最长前缀 App\\Models\\ 胜出')
  assert.equal(edge('src/Http/Controller.php', 'legacy/src/Thing.php')?.line, 4, 'PSR-4 数组目录')
  assert.equal(edge('src/Http/Controller.php', 'tests/Fixtures/PostFactory.php')?.line, 5, 'autoload-dev 参与解析')
  assert.equal(edge('src/Http/Controller.php', 'fallback/Misc/Helper.php')?.line, 6, '空前缀兜底映射')
  assert.equal(edge('src/Http/Controller.php', 'vendor/monolog/Logger.php'), undefined, '外部包不建边')
  assert.equal(edge('packages/admin/lib/Panel.php', 'packages/admin/lib/Dashboard.php')?.line, 3, '嵌套 composer.json 以自身目录为基准')
  assert.equal(doc.stack.dependencyCounts.composer, 1, '技术栈仍只统计根清单')
})

test('默认排除依赖目录：vendor 与 .dart_tool 不参与索引', async () => {
  const dir = makeProject({
    'app/Http/Controller.php': '<?php\nclass Controller {}\n',
    'vendor/acme/pkg/src/Lib.php': '<?php\nclass Lib {}\n',
    'lib/main.dart': 'class Main {}\n',
    '.dart_tool/build/generated.dart': 'class Generated {}\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.deepEqual(doc.files.map(f => f.path).sort(), ['app/Http/Controller.php', 'lib/main.dart'])
})

test('Ruby/Swift/Scala：符号、本地依赖边与三生态技术栈', async () => {
  const dir = makeProject({
    Gemfile: "source 'https://rubygems.org'\ngem 'rails', '~> 7.1'\n",
    'Package.swift': [
      '// swift-tools-version:5.9',
      'import PackageDescription',
      'let package = Package(',
      '    name: "DemoServer",',
      '    dependencies: [.package(url: "https://github.com/vapor/vapor.git", from: "4.92.0")],',
      '    targets: [.target(name: "App")]',
      ')',
    ].join('\n'),
    'build.sbt': [
      'name := "demo-scala"',
      'libraryDependencies += "org.typelevel" %% "cats-effect" % "3.5.2"',
    ].join('\n'),
    'lib/billing/base.rb': [
      'module Billing',
      '  class Base',
      '    def id',
      '      1',
      '    end',
      '  end',
      'end',
    ].join('\n'),
    'lib/billing/invoice.rb': [
      "require_relative 'base'",
      "require 'json'",
      'module Billing',
      '  class Invoice < Base',
      '    def total(items)',
      '      items.sum',
      '    end',
      '  end',
      'end',
    ].join('\n'),
    'Sources/App/main.swift': 'import Foundation\nstruct App {\n  func run() {}\n}\n',
    'Sources/App/Helper.swift': 'func helper() {}\n',
    'src/main/scala/com/acme/App.scala': [
      'package com.acme',
      'import com.acme.util.Helper',
      'import com.acme.util.Helper as H',
      'object App {',
      '  def run(): Unit = Helper.run()',
      '}',
    ].join('\n'),
    'src/main/scala/com/acme/util/Helper.scala': 'package com.acme.util\nobject Helper {\n  def run(): Unit = {}\n}\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)

  assert.deepEqual(doc.stats.languages, { ruby: 2, scala: 2, swift: 2 }, 'Package.swift 作为清单不计入源码')
  assert.ok(!doc.files.some(f => f.path === 'Package.swift'), 'Package.swift 只作清单')

  const rubyFile = doc.files.find(f => f.path === 'lib/billing/invoice.rb')
  assert.ok(rubyFile.symbols.some(s => s.name === 'total' && s.kind === 'method' && s.parent === 'Invoice'))
  assert.ok(doc.files.find(f => f.path === 'Sources/App/main.swift').symbols.some(s => s.name === 'run' && s.parent === 'App'))
  assert.ok(doc.files.find(f => f.path === 'src/main/scala/com/acme/App.scala').symbols.some(s => s.name === 'run' && s.parent === 'App'))

  const edge = (from, to) => doc.edges.find(e => e.from === from && e.to === to)
  assert.equal(edge('lib/billing/invoice.rb', 'lib/billing/base.rb')?.line, 1, 'require_relative 行号')
  assert.ok(!doc.edges.some(e => e.from === 'lib/billing/invoice.rb' && e.to === 'json'), 'gem require 不建本地边')
  assert.equal(edge('src/main/scala/com/acme/App.scala', 'src/main/scala/com/acme/util/Helper.scala')?.line, 2, 'Scala 点分包导入')
  assert.deepEqual(
    doc.edges.find(e => e.from === 'src/main/scala/com/acme/App.scala' && e.aliases)?.aliases,
    [{ from: 'Helper', to: 'H' }], 'Scala as 别名写入边',
  )
  assert.equal(doc.edges.filter(e => e.from === 'Sources/App/main.swift').length, 0, '外部 Swift 模块（Foundation）不建边')

  // 多清单仓库的项目名取首个提供者（依赖目录遍历顺序），两者都是合法来源
  assert.ok(['DemoServer', 'demo-scala'].includes(doc.stack.projectName), '项目名来自 Swift 或 sbt 清单')
  assert.ok(doc.stack.technologies.some(t => t.name === 'Ruby on Rails' && t.ecosystem === 'bundler'))
  assert.ok(doc.stack.technologies.some(t => t.name === 'Vapor' && t.ecosystem === 'swiftpm'))
  assert.ok(doc.stack.technologies.some(t => t.name === 'Cats Effect' && t.ecosystem === 'sbt'))
  assert.deepEqual(doc.stack.dependencyCounts, { bundler: 1, sbt: 1, swiftpm: 1 })
})

test('Dart：符号、本地 import/part 边与 pub 技术栈', async () => {
  const dir = makeProject({
    'pubspec.yaml': [
      'name: demo_app',
      'environment:',
      '  sdk: ">=3.0.0 <4.0.0"',
      'dependencies:',
      '  flutter:',
      '    sdk: flutter',
      '  provider: ^6.1.0',
      'dev_dependencies:',
      '  flutter_test:',
      '    sdk: flutter',
    ].join('\n'),
    'lib/app.dart': [
      "import 'package:flutter/material.dart';",
      "import 'src/screen.dart' show Screen;",
      "import 'package:demo_app/src/screen.dart';",
      "import 'package:shared_ui/widgets/button.dart';",
      "part 'app.g.dart';",
      'class App extends StatelessWidget {',
      '  const App({super.key});',
      '  @override',
      '  Widget build(BuildContext context) => Screen();',
      '}',
    ].join('\n'),
    'lib/src/screen.dart': [
      'class Screen extends StatelessWidget {',
      '  const Screen({super.key});',
      '  @override',
      '  Widget build(BuildContext context) => const Placeholder();',
      '}',
    ].join('\n'),
    'lib/app.g.dart': "part of 'app.dart';\nclass Generated {}\n",
    'test/app_test.dart': [
      "import 'package:flutter_test/flutter_test.dart';",
      "import '../lib/app.dart';",
      'void main() {}',
    ].join('\n'),
    'packages/shared/pubspec.yaml': [
      'name: shared_ui',
      'dependencies:',
      '  flutter:',
      '    sdk: flutter',
    ].join('\n'),
    'packages/shared/lib/widgets/button.dart': 'class SharedButton {}\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)

  assert.deepEqual(doc.stats.languages, { dart: 5 })
  assert.ok(!doc.files.some(f => f.path === 'pubspec.yaml'), 'pubspec 只作清单')
  assert.ok(!doc.files.some(f => f.path === 'packages/shared/pubspec.yaml'), '嵌套 pubspec 只作清单')
  const appSymbols = doc.files.find(f => f.path === 'lib/app.dart').symbols
  assert.ok(appSymbols.some(s => s.name === 'App' && s.kind === 'class'))
  assert.ok(appSymbols.some(s => s.name === 'build' && s.parent === 'App'))
  assert.ok(doc.files.find(f => f.path === 'test/app_test.dart').symbols.some(s => s.name === 'main'))

  const edge = (from, to) => doc.edges.find(e => e.from === from && e.to === to)
  assert.equal(edge('lib/app.dart', 'lib/src/screen.dart')?.line, 2, '相对 import 行号')
  assert.deepEqual(
    doc.edges.find(e => e.from === 'lib/app.dart' && e.to === 'lib/src/screen.dart' && e.line === 2)?.symbols,
    ['Screen'], 'show 精确导入写入边',
  )
  assert.deepEqual(
    doc.edges.find(e => e.from === 'lib/app.dart' && e.to === 'lib/src/screen.dart' && e.line === 3)?.symbols,
    ['*'], '无组合子导入按潜在通配写入边',
  )
  assert.equal(edge('lib/app.dart', 'lib/app.g.dart')?.kind, 'part', 'part 记为库合并边')
  assert.deepEqual(edge('lib/app.dart', 'lib/app.g.dart')?.symbols, [], 'part 不声称符号引用')
  assert.equal(edge('lib/app.dart', 'lib/app.g.dart')?.line, 5, 'part 指令建本地边')
  assert.equal(edge('test/app_test.dart', 'lib/app.dart')?.line, 2, '../lib 相对路径解析')
  const selfPackage = doc.edges.find(e => e.from === 'lib/app.dart' && e.to === 'lib/src/screen.dart' && e.line === 3)
  assert.ok(selfPackage, 'package:<本包>/src/screen.dart 解析到 lib/src/screen.dart')
  const shared = doc.edges.find(e => e.from === 'lib/app.dart'
    && e.to === 'packages/shared/lib/widgets/button.dart')
  assert.equal(shared?.line, 4, '工作区 package: 解析到嵌套包的 lib/')
  assert.ok(!doc.edges.some(e => e.from === 'lib/app.dart' && e.to.includes('flutter')), 'package: 外部依赖不建边')

  assert.equal(doc.stack.projectName, 'demo_app')
  assert.ok(doc.stack.technologies.some(t => t.name === 'Flutter' && t.ecosystem === 'pub'))
  assert.ok(doc.stack.technologies.some(t => t.name === 'Provider' && t.ecosystem === 'pub'))
  assert.equal(doc.stack.dependencyCounts.pub, 4, '根包 3 + 嵌套包 1')
})

test('Dart：part 声明经主库归到 part 文件（库合并）', async () => {
  const dir = makeProject({
    'lib/widgets.dart': [
      "part 'widgets.g.dart';",
      'class Widget {}',
    ].join('\n'),
    'lib/widgets.g.dart': "part of 'widgets.dart';\nclass GeneratedHelper {}",
    'lib/app.dart': [
      "import 'widgets.dart' show GeneratedHelper;",
      "import 'widgets.dart';",
      'class App {}',
    ].join('\n'),
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)

  const partEdge = doc.edges.find(e => e.from === 'lib/widgets.dart' && e.to === 'lib/widgets.g.dart')
  assert.equal(partEdge?.kind, 'part')
  assert.deepEqual(partEdge?.symbols, [], 'part 边不声称符号引用')
  assert.ok(!doc.edges.some(e => e.from === 'lib/widgets.g.dart'), 'part of 不建反向边，避免伪循环')

  const refs = buildReferenceIndex(doc.edges, doc.files)
  const partRefs = refs.get('lib/widgets.g.dart')
  assert.deepEqual(partRefs?.get('GeneratedHelper'), [{ path: 'lib/app.dart', line: 1 }],
    '具名导入经主库归到 part 文件')
  assert.deepEqual(partRefs?.get('*'), [{ path: 'lib/app.dart', line: 2 }],
    '通配导入把潜在引用传到 part 文件')
})

test('Swift：本地 target 导入解析到 Sources/<Target> 代表文件', async () => {
  const dir = makeProject({
    'Package.swift': '// swift-tools-version:5.9\nimport PackageDescription\n',
    // 代表文件 import 自身所在 target：解析结果等于文件自身，应跳过自引用
    'Sources/Core/Core.swift': 'import Core\npublic struct Core {}\n',
    'Sources/Core/Util.swift': 'func helper() {}\n',
    'Sources/App/main.swift': 'import Core\nimport Foundation\nimport Core.Models\n',
    'Tests/AppTests/AppTests.swift': 'import Core\nimport App\nimport XCTest\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)

  const edge = (from, to) => doc.edges.find(e => e.from === from && e.to === to)
  assert.equal(edge('Sources/App/main.swift', 'Sources/Core/Core.swift')?.line, 1, '本地 target 建边（代表文件）')
  assert.equal(edge('Sources/App/main.swift', 'Sources/Core/Core.swift')?.to, 'Sources/Core/Core.swift')
  assert.ok(!doc.edges.some(e => e.from === 'Sources/Core/Core.swift' && e.to === 'Sources/Core/Core.swift'), '自引用不建边')
  assert.equal(doc.edges.filter(e => e.from === 'Sources/App/main.swift').length, 2, 'Core 与 Core.Models 两处 import 各记一条边')
  assert.equal(edge('Tests/AppTests/AppTests.swift', 'Sources/Core/Core.swift')?.line, 1, '测试 target 可导入被测模块')
  assert.equal(edge('Tests/AppTests/AppTests.swift', 'Sources/App/main.swift')?.line, 2, 'App target 解析到其代表文件')
  assert.equal(doc.edges.filter(e => e.from === 'Tests/AppTests/AppTests.swift').length, 2, 'XCTest 外部模块不建边')
})

test('Swift：@_exported import 记为再导出边', async () => {
  const dir = makeProject({
    'Package.swift': '// swift-tools-version:5.9\nimport PackageDescription\n',
    'Sources/Core/Core.swift': 'public struct Core {}\n',
    'Sources/Umbrella/Exports.swift': '@_exported import Core\n',
    'Sources/App/main.swift': 'import Umbrella\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)

  const reexport = doc.edges.find(e => e.from === 'Sources/Umbrella/Exports.swift'
    && e.to === 'Sources/Core/Core.swift')
  assert.equal(reexport?.kind, 'reexport', '@_exported 记为再导出形态')
  assert.equal(reexport?.line, 1)
  const appEdge = doc.edges.find(e => e.from === 'Sources/App/main.swift')
  assert.deepEqual([appEdge?.to, appEdge?.kind], ['Sources/Umbrella/Exports.swift', 'import'],
    '普通 import 不受影响')
})

test('Swift：Package.swift 自定义 path 目标优先于 Sources 约定，注释声明被忽略', async () => {
  const dir = makeProject({
    'Package.swift': [
      '// swift-tools-version:5.9',
      'import PackageDescription',
      '',
      '// 注释里的声明不应生效：.target(name: "Ghost", path: "Modules/CoreKit")',
      'let package = Package(',
      '  name: "Demo",',
      '  targets: [',
      '    .executableTarget(',
      '      name: "App",',
      '      dependencies: [.target(name: "CoreKit")],',
      '      path: "Modules/App"',
      '    ),',
      '    .target(name: "CoreKit", path: "Modules/CoreKit"),',
      '    .testTarget(name: "AppTests", dependencies: ["App"], path: "Modules/AppTests")',
      '  ]',
      ')',
    ].join('\n'),
    'Modules/App/main.swift': 'import CoreKit\nimport AppTests\nimport Ghost\n',
    'Modules/CoreKit/Zeta.swift': 'public let zeta = 1\n',
    'Modules/CoreKit/Alpha.swift': 'public let version = 1\n',
    'Modules/AppTests/AppTests.swift': 'import App\n',
    // 同名目录约定存在时，显式 path 仍优先
    'Sources/CoreKit/Convention.swift': 'public let convention = 1\n',
    'Sources/Legacy/entry.swift': 'import CoreKit\nimport Ghost\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  const edge = (from, to) => doc.edges.find(e => e.from === from && e.to === to)
  assert.equal(edge('Modules/App/main.swift', 'Modules/CoreKit/Alpha.swift')?.line, 1, '自定义 path 目录代表文件（字典序最小）')
  assert.equal(edge('Modules/App/main.swift', 'Modules/AppTests/AppTests.swift')?.line, 2, 'testTarget 同样可被导入')
  assert.equal(doc.edges.filter(e => e.from === 'Modules/App/main.swift').length, 2, '注释声明/未声明 target 不建边')
  assert.equal(edge('Modules/AppTests/AppTests.swift', 'Modules/App/main.swift')?.line, 1, 'testTarget 依赖 App 目标')
  assert.equal(edge('Sources/Legacy/entry.swift', 'Modules/CoreKit/Alpha.swift')?.line, 1, '显式 path 优先于 Sources 约定')
  assert.ok(!doc.edges.some(e => e.to === 'Sources/CoreKit/Convention.swift'), '同名约定目录不参与解析')
})

test('Ruby：裸 require 按 lib 加载路径解析，require_relative 保持文件相对', async () => {
  const dir = makeProject({
    'lib/billing.rb': "require 'billing/invoice'\n",
    'lib/billing/invoice.rb': "require 'billing/base'\nrequire_relative 'tax'\n",
    'lib/billing/base.rb': 'module Base; end\n',
    'lib/billing/tax.rb': 'module Tax; end\n',
    // 多级 lib：全局加载路径依次尝试
    'packages/core/lib/core.rb': "require 'core/util'\n",
    'packages/core/lib/core/util.rb': 'module Core::Util; end\n',
    'app.rb': "require 'billing/invoice'\nrequire 'json'\n",
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  const edge = (from, to) => doc.edges.find(e => e.from === from && e.to === to)
  assert.equal(edge('lib/billing/invoice.rb', 'lib/billing/base.rb')?.line, 1, '裸 require 相对 lib 根而非当前文件目录')
  assert.equal(edge('lib/billing/invoice.rb', 'lib/billing/tax.rb')?.line, 2, 'require_relative 仍相对文件目录')
  assert.equal(edge('lib/billing.rb', 'lib/billing/invoice.rb')?.line, 1, '包入口 require 命中 lib 根')
  assert.equal(edge('packages/core/lib/core.rb', 'packages/core/lib/core/util.rb')?.line, 1, '多级 lib 目录参与加载路径')
  assert.equal(edge('app.rb', 'lib/billing/invoice.rb')?.line, 1, '根目录文件的裸 require 也走加载路径')
  assert.equal(doc.edges.filter(e => e.from === 'app.rb').length, 1, '外部 gem require 不建边')
})

test('Git 元数据：索引记录分支与提交（只读 .git/HEAD）', async () => {
  const dir = makeProject({
    'a.ts': 'export function main() {}\n',
    '.git/HEAD': 'ref: refs/heads/main\n',
    '.git/refs/heads/main': `${'b'.repeat(40)}\n`,
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.deepEqual(doc.git, { branch: 'main', commit: 'b'.repeat(40), shortCommit: 'bbbbbbb' })
  assert.ok(!doc.files.some(f => f.path.startsWith('.git/')), '.git 不进入文件索引')
})

test('排除规则：node_modules/.git/资产目录不进入索引', async () => {
  const dir = makeProject({
    'keep.ts': 'export const a = 1\n',
    'node_modules/lib/index.js': 'export const b = 2\n',
    '.git/HEAD': 'ref: refs/heads/main',
    'dist/bundle.js': 'var c = 3\n',
    '.dsh-repowiki/index.json': '{}',
  })
  const fs = makeFakeFs(dir)
  const doc = await buildIndex(fs, dir)
  const paths = doc.files.map(f => f.path)
  assert.ok(paths.includes('keep.ts'))
  for (const p of paths) {
    assert.ok(!p.startsWith('node_modules/'), p)
    assert.ok(!p.startsWith('.git/'), p)
    assert.ok(!p.startsWith('dist/'), p)
    assert.ok(!p.startsWith('.dsh-repowiki/'), p)
  }
})

test('maxFiles 上限停扫且 capped=true', async () => {
  const files = {}
  for (let i = 0; i < 10; i++) files[`f${i}.ts`] = 'export const x = 1\n'
  const dir = makeProject(files)
  const fs = makeFakeFs(dir)
  const doc = await buildIndex(fs, dir, { maxFiles: 4 })
  assert.equal(doc.stats.capped, true)
  assert.ok(doc.stats.files <= 4)
})

test('F4 回归：非源码文件耗尽预算时 capped 必须为真（不得谎报索引完整）', async () => {
  // 5000 个 .md 文件（不入索引）+ 10 个源码文件；maxFiles=100 时预算在
  // 非源码文件上耗尽——旧实现 capped=false，用户会误以为索引完整
  const files = {}
  for (let i = 0; i < 150; i++) files[`note${i}.md`] = '# note\n'
  for (let i = 0; i < 10; i++) files[`s${i}.ts`] = 'export const x = 1\n'
  const dir = makeProject(files)
  const fs = makeFakeFs(dir)
  const doc = await buildIndex(fs, dir, { maxFiles: 100 })
  assert.equal(doc.stats.capped, true, '遍历因预算提前终止时 capped 必须为真')
  assert.ok(doc.stats.files < 10, '预算被非源码文件占用，源码文件应有遗漏')
})

test('不可读文件不阻断整体索引', async () => {
  const dir = makeProject({
    'good.ts': 'export const fine = 1\n',
    'bad.ts': 'export const oops = 2\n',
  })
  nodefs.chmodSync(path.join(dir, 'bad.ts'), 0o000)
  const fs = makeFakeFs(dir)
  try {
    const doc = await buildIndex(fs, dir)
    assert.ok(doc.files.some(f => f.path === 'good.ts'))
  } finally {
    nodefs.chmodSync(path.join(dir, 'bad.ts'), 0o644)
  }
})

test('增量重建：未变文件复用旧条目，变化文件重算', async () => {
  const dir = makeProject({
    'package.json': '{}',
    'src/stable.ts': 'export const a = 1\n',
    'src/moving.ts': 'export const b = 2\n',
  })
  const fs = makeFakeFs(dir)
  const first = await buildIndex(fs, dir)
  assert.equal(first.stats.reused, 0, '无基准时全量提取')
  assert.equal(first.stats.added, 2, '首版两个源码文件均为新增')
  assert.equal(first.stats.changed, 0)
  assert.equal(first.stats.removed, 0)

  // 内容未变：全部复用，条目内容与首版一致
  const same = await buildIndex(fs, dir, { previous: first })
  assert.equal(same.stats.reused, first.stats.files)
  assert.equal(same.stats.added, 0)
  assert.equal(same.stats.changed, 0)
  assert.equal(same.stats.removed, 0)
  assert.deepEqual(
    same.files.find(f => f.path === 'src/stable.ts'),
    first.files.find(f => f.path === 'src/stable.ts'),
  )

  // 修改一个文件：只有它重算，digest 变化可观测
  nodefs.writeFileSync(path.join(dir, 'src/moving.ts'), 'export const b = 22\n')
  const after = await buildIndex(fs, dir, { previous: first })
  assert.equal(after.stats.reused, first.stats.files - 1)
  assert.equal(after.stats.added, 0)
  assert.equal(after.stats.changed, 1, '修改文件计入 changed')
  assert.equal(after.stats.removed, 0)
  assert.notEqual(
    after.files.find(f => f.path === 'src/moving.ts').digest,
    first.files.find(f => f.path === 'src/moving.ts').digest,
  )
  assert.equal(
    after.files.find(f => f.path === 'src/stable.ts').digest,
    first.files.find(f => f.path === 'src/stable.ts').digest,
  )
  for (const f of after.files) {
    assert.equal(typeof f.digest, 'string')
    assert.equal(f.digest.length, DIGEST_CHARS)
  }

  // 删除一个文件：不再出现在索引
  nodefs.unlinkSync(path.join(dir, 'src/stable.ts'))
  const dropped = await buildIndex(fs, dir, { previous: after })
  assert.ok(!dropped.files.some(f => f.path === 'src/stable.ts'))
  assert.equal(dropped.stats.removed, 1, '删除文件计入 removed')
  assert.equal(dropped.stats.added, 0)
  assert.equal(dropped.stats.changed, 0)
})

test('增量重建：解析器版本变化使旧 imports 缓存失效且保留变更统计', async () => {
  const dir = makeProject({
    'src/a.ts': 'export const alpha = 1\n',
    'src/b.ts': "import {\n  alpha,\n} from './a'\nexport const beta = alpha\n",
  })
  const fs = makeFakeFs(dir)
  const first = await buildIndex(fs, dir)
  assert.equal(first.parserVersion, INDEX_PARSER_VERSION)
  const legacy = JSON.parse(JSON.stringify(first))
  legacy.parserVersion = INDEX_PARSER_VERSION - 1
  legacy.files.find(file => file.path === 'src/b.ts').imports = []
  legacy.edges = []

  const rebuilt = await buildIndex(fs, dir, { previous: legacy })
  assert.equal(rebuilt.stats.reused, 0, '旧解析规则的结果不能复用')
  assert.equal(rebuilt.stats.added, 0, '缓存失效不把已存在文件误报为新增')
  assert.equal(rebuilt.stats.changed, first.stats.files)
  assert.equal(rebuilt.stats.removed, 0)
  assert.deepEqual(rebuilt.edges.map(edge => ({ from: edge.from, to: edge.to, symbols: edge.symbols })),
    [{ from: 'src/b.ts', to: 'src/a.ts', symbols: ['alpha'] }])

  const next = await buildIndex(fs, dir, { previous: rebuilt })
  assert.equal(next.stats.reused, first.stats.files, '同解析规则的下一次恢复增量复用')
  assert.equal(next.stats.changed, 0)
})

test('digestText：同一内容稳定、不同内容相异', () => {
  assert.equal(digestText('hello'), digestText('hello'))
  assert.notEqual(digestText('hello'), digestText('hello!'))
  assert.equal(digestText('hello').length, DIGEST_CHARS)
})

test('buildIndex：协作式取消（预 abort）返回 aborted，调用方可安全丢弃', async () => {
  const dir = makeProject({ 'app.ts': 'export function main() {}\n' })
  const ac = new AbortController()
  ac.abort()
  const doc = await buildIndex(makeFakeFs(dir), dir, { signal: ac.signal })
  assert.equal(doc.stats.aborted, true)
  assert.equal(doc.files.length, 0, '取消后不再读取/解析文件')
})

test('索引并发：读取并发有界，装配顺序与串行一致', async () => {
  const files = {}
  for (let i = 0; i < 24; i++) files[`mod/f${i}.ts`] = `export const v${i} = ${i}\n`
  const dir = makeProject(files)
  const base = makeFakeFs(dir)
  let active = 0
  let maxActive = 0
  const delayed = {
    ...base,
    async readText(target) {
      active++
      maxActive = Math.max(maxActive, active)
      try {
        await new Promise(resolve => setTimeout(resolve, 5))
        return await base.readText(target)
      } finally {
        active--
      }
    },
  }
  const fast = await buildIndex(delayed, dir, { readConcurrency: 4 })
  assert.ok(maxActive > 1, '并发读取实际发生')
  assert.ok(maxActive <= 4, '并发不超过上限')
  const slow = await buildIndex(base, dir, { readConcurrency: 1 })
  assert.deepEqual(fast.files, slow.files, '并行与串行的文件条目完全一致（顺序与内容）')
  assert.equal(fast.stats.files, 24)
})

test('索引并发：清单文件有界并发读取，结果与串行一致', async () => {
  const files = { 'package.json': JSON.stringify({ name: 'demo', dependencies: { react: '^18' } }) }
  for (let i = 0; i < 12; i++) {
    files[`packages/p${String(i).padStart(2, '0')}/tsconfig.json`] = JSON.stringify({
      compilerOptions: { baseUrl: '.', paths: { [`@p${i}/*`]: [`src/${i}/*`] } },
    })
    files[`packages/p${String(i).padStart(2, '0')}/src/main.ts`] = 'export const x = 1\n'
  }
  const dir = makeProject(files)
  const base = makeFakeFs(dir)
  let active = 0
  let peak = 0
  const delayed = {
    ...base,
    async readText(target) {
      if (!String(target.displayPath).endsWith('json')) return base.readText(target)
      active++
      peak = Math.max(peak, active)
      try {
        await new Promise(resolve => setTimeout(resolve, 5))
        return await base.readText(target)
      } finally {
        active--
      }
    },
  }
  const fast = await buildIndex(delayed, dir)
  assert.ok(peak > 1, '清单读取应并发发生')
  assert.ok(peak <= 8, '清单读取并发不超过上限')
  const serial = await buildIndex(base, dir)
  assert.deepEqual(fast.files, serial.files, '清单并发不影响文件条目')
  assert.deepEqual(fast.edges, serial.edges)
  assert.deepEqual(fast.stack, serial.stack, '技术栈与清单键顺序一致')
})

test('Python 自定义布局：pyproject package-dir / poetry from 作为导入根', async () => {
  const dir = makeProject({
    'pyproject.toml': [
      '[tool.setuptools]',
      'package-dir = {"" = "backend"}',
      '[tool.poetry]',
      'packages = [{ include = "acme", from = "python" }]',
    ].join('\n'),
    'backend/app/core.py': 'def core():\n    return 1\n',
    'backend/app/main.py': 'from app.core import core\n',
    'python/acme/util.py': 'def helper():\n    return 1\n',
    'tools/run.py': 'from acme.util import helper\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  const edge = (from, to) => doc.edges.find(e => e.from === from && e.to === to)
  assert.equal(edge('backend/app/main.py', 'backend/app/core.py')?.line, 1, 'setuptools package-dir 作为导入根')
  assert.equal(edge('tools/run.py', 'python/acme/util.py')?.line, 1, 'poetry from 作为导入根')
  assert.deepEqual(doc.stats.languages, { python: 4 })
})

test('Python 自定义布局：非法导入根（绝对/上跳）被忽略', async () => {
  const dir = makeProject({
    'pyproject.toml': [
      '[tool.setuptools]',
      'package-dir = {"" = "/abs/path"}',
      '[tool.poetry]',
      'packages = [{ include = "acme", from = "../outside" }]',
    ].join('\n'),
    'app/core.py': 'def core():\n    return 1\n',
    'main.py': 'from app.core import core\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.ok(doc.edges.some(e => e.from === 'main.py' && e.to === 'app/core.py'), '合法导入不受非法根影响')
})

test('索引跳过：超大文件计入 skipped 并给出告警（不静默丢文件）', async () => {
  const dir = makeProject({
    'ok.ts': 'export function ok() { return 1 }\n',
    'huge.ts': `export function huge() { return 1 }\n// ${'x'.repeat(MAX_FILE_BYTES)}\n`,
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.equal(doc.stats.files, 1, '超大文件不进入索引')
  assert.equal(doc.stats.skipped, 1)
  assert.equal(doc.stats.skippedTooLarge, 1)
  assert.ok(doc.warnings?.some(w => /1 source file\(s\) skipped/.test(w)), '跳过原因进入 warnings')
})

test('Go 多模块：嵌套 go.mod 的 module 前缀解析到子模块包', async () => {
  const dir = makeProject({
    'go.mod': 'module example.com/root\n\ngo 1.22\n',
    'api/go.mod': 'module example.com/api\n\ngo 1.22\n',
    'api/handler/h.go': 'package handler\n\nfunc Handle() {}\n',
    'api/main.go': 'package main\n\nimport "example.com/api/handler"\n',
    'rootpkg/x.go': 'package rootpkg\n\nfunc X() {}\n',
    'main.go': 'package main\n\nimport "example.com/root/rootpkg"\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  const edge = (from, to) => doc.edges.find(e => e.from === from && e.to === to)
  assert.equal(edge('api/main.go', 'api/handler/h.go')?.line, 3, '子模块 module 前缀生效')
  assert.equal(edge('main.go', 'rootpkg/x.go')?.line, 3, '根模块仍可解析')
})

test('Go internal 可见性：跨边界导入进入 warnings，树内导入不告警', async () => {
  const dir = makeProject({
    'go.mod': 'module example.com/demo\n\ngo 1.22\n',
    'pkg/internal/secret/s.go': 'package secret\n\nfunc S() {}\n',
    'pkg/ok/ok.go': 'package ok\n\nimport "example.com/demo/pkg/internal/secret"\n',
    'other/use.go': 'package other\n\nimport "example.com/demo/pkg/internal/secret"\n',
    'nested/internal/deep/internal/leaf/l.go': 'package leaf\n\nfunc L() {}\n',
    'nested/x.go': 'package nested\n\nimport "example.com/demo/nested/internal/deep/internal/leaf"\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  const edge = (from, to) => doc.edges.find(e => e.from === from && e.to === to)
  assert.ok(edge('pkg/ok/ok.go', 'pkg/internal/secret/s.go'), '树内导入仍建边')
  assert.ok(edge('other/use.go', 'pkg/internal/secret/s.go'), '违规导入仍建边（索引不隐藏事实）')
  const warnings = (doc.warnings ?? []).filter(w => w.includes('internal'))
  assert.equal(warnings.length, 2, '两条跨边界导入各一条 warning')
  assert.ok(warnings.some(w => w.includes('other/use.go') && w.includes('pkg/internal')),
    '外层越界导入告警并指明边界')
  assert.ok(warnings.some(w => w.includes('nested/x.go') && w.includes('nested/internal/deep/internal')),
    '嵌套 internal 取最内层边界')
  assert.ok(!warnings.some(w => w.includes('pkg/ok/ok.go')), '树内导入不告警')

  // 根 internal 对所有包可见：不告警
  const rootDir = makeProject({
    'go.mod': 'module example.com/demo\n\ngo 1.22\n',
    'internal/util/u.go': 'package util\n\nfunc U() {}\n',
    'cmd/use.go': 'package cmd\n\nimport "example.com/demo/internal/util"\n',
  })
  const rootDoc = await buildIndex(makeFakeFs(rootDir), rootDir)
  assert.deepEqual((rootDoc.warnings ?? []).filter(w => w.includes('internal')), [], '根 internal 不限制导入方')
})

test('Go internal 违规超过 50 条时折叠为汇总（防止索引膨胀）', async () => {
  const fixture = {
    'go.mod': 'module example.com/demo\n\ngo 1.22\n',
    'pkg/internal/secret/s.go': 'package secret\n\nfunc S() {}\n',
  }
  // 60 个模块外文件各越界导入同一 internal 包 → 60 条违规
  for (let i = 0; i < 60; i++) {
    fixture[`use${String(i).padStart(2, '0')}.go`] =
      'package use\n\nimport "example.com/demo/pkg/internal/secret"\n'
  }
  const dir = makeProject(fixture)
  const doc = await buildIndex(makeFakeFs(dir), dir)
  const internal = (doc.warnings ?? []).filter(w => w.includes('internal'))
  assert.equal(internal.length, 51, '前 50 条 + 1 条汇总')
  assert.match(internal.at(-1), /… 10 more Go internal visibility violation\(s\) omitted \(capped at 50\)\./)
})

test('Vue SFC：脚本块符号与相对导入进入索引，行号对齐', async () => {
  const dir = makeProject({
    'App.vue': [
      '<template>',
      '  <div>{{ label }}</div>',
      '</template>',
      '',
      '<script setup lang="ts">',
      "import { helper } from './util'",
      'const label = helper()',
      'export function boot() {',
      '  return label',
      '}',
      '</script>',
    ].join('\n'),
    'util.ts': 'export function helper() { return 1 }\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  const app = doc.files.find(f => f.path === 'App.vue')
  assert.equal(app?.lang, 'vue')
  assert.deepEqual(app?.symbols.map(s => [s.name, s.line]), [['boot', 8]])
  const edge = doc.edges.find(e => e.from === 'App.vue')
  assert.equal(edge?.to, 'util.ts', 'SFC 内相对导入解析为本地边')
  assert.equal(edge?.line, 6, 'import 行号指向源文件而非 script 块内偏移')
  assert.deepEqual(doc.stats.languages, { typescript: 1, vue: 1 })
})

test('GDScript：res:// 路径解析、语言分布与 Godot 项目元数据', async () => {
  const dir = makeProject({
    'project.godot': [
      '; Engine configuration file.',
      'config_version=5',
      '',
      '[application]',
      'config/name="Demo Game"',
      'config/features=PackedStringArray("4.2", "GL Compatibility")',
    ].join('\n'),
    'scripts/player.gd': [
      'extends "res://scripts/base.gd"',
      'const Scene = preload("res://scenes/enemy.gd")',
      'func _ready():',
      '\tpass',
    ].join('\n'),
    'scripts/base.gd': 'class_name Base\n',
    'scenes/enemy.gd': 'class_name Enemy\n',
    'scripts/warrior.gd': 'extends Base\nfunc strike():\n\tpass\n',
    'scripts/ghost.gd': 'extends Missing\n',
    'external.gd': 'const X = preload("user://save.gd")\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)

  assert.equal(doc.stats.languages.gdscript, 6)
  const edges = doc.edges.filter(e => e.from === 'scripts/player.gd')
  assert.deepEqual(edges.map(e => [e.to, e.line]), [
    ['scripts/base.gd', 1],
    ['scenes/enemy.gd', 2],
  ], 'res:// 解析为项目根相对路径')
  assert.ok(!doc.edges.some(e => e.from === 'external.gd'), 'user:// 不建边')
  const inherit = doc.edges.find(e => e.from === 'scripts/warrior.gd')
  assert.deepEqual([inherit?.to, inherit?.kind, inherit?.symbols, inherit?.line],
    ['scripts/base.gd', 'extends-class', ['Base'], 1], 'extends 全局类名解析到 class_name 文件')
  assert.ok(!doc.edges.some(e => e.from === 'scripts/ghost.gd'), '未知全局类名不建边')
  assert.equal(doc.stack.projectName, 'Demo Game')
  assert.ok(doc.stack.technologies.some(t => t.name === 'Godot'
    && t.ecosystem === 'godot' && t.version === '4.2'), 'Godot 技术与引擎版本')
})

test('Astro：frontmatter 符号与相对导入进入索引，行号对齐', async () => {
  const dir = makeProject({
    'package.json': JSON.stringify({ name: 'demo', dependencies: { astro: '^4' } }),
    'src/layouts/Base.astro': '---\nconst title = "demo"\n---\n<slot />\n',
    'src/lib/format.ts': 'export function format() { return 1 }\n',
    'src/pages/index.astro': [
      '---',
      "import Layout from '../layouts/Base.astro'",
      "import { format } from '../lib/format'",
      'export const prerender = true',
      '---',
      '<Layout>',
      '  <p>{format()}</p>',
      '</Layout>',
    ].join('\n'),
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  const page = doc.files.find(f => f.path === 'src/pages/index.astro')

  assert.equal(page?.lang, 'astro')
  assert.deepEqual(page?.symbols.map(s => [s.name, s.line]), [['prerender', 4]])
  const layoutEdge = doc.edges.find(e => e.from === 'src/pages/index.astro' && e.to === 'src/layouts/Base.astro')
  assert.equal(layoutEdge?.line, 2, 'frontmatter 导入行号对齐源文件')
  assert.ok(doc.edges.some(e => e.from === 'src/pages/index.astro' && e.to === 'src/lib/format.ts'),
    '具名导入解析为本地边')
  assert.equal(doc.stats.languages.astro, 2)
  assert.ok(doc.stack.technologies.some(t => t.name === 'Astro' && t.ecosystem === 'npm'))
})

test('Svelte：脚本块符号与相对导入进入索引', async () => {
  const dir = makeProject({
    'Counter.svelte': [
      '<script context="module">',
      "import { helper } from './util'",
      '</script>',
      '',
      '<script>',
      'export let count = 0',
      '</script>',
      '',
      '<button>{count}</button>',
    ].join('\n'),
    'util.ts': 'export function helper() { return 1 }\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  const counter = doc.files.find(f => f.path === 'Counter.svelte')
  assert.equal(counter?.lang, 'svelte')
  assert.deepEqual(counter?.symbols.map(s => [s.name, s.line]), [['count', 6]])
  const edge = doc.edges.find(e => e.from === 'Counter.svelte')
  assert.equal(edge?.to, 'util.ts')
  assert.equal(edge?.line, 2, '模块脚本行号对齐')
  assert.deepEqual(doc.stats.languages, { svelte: 1, typescript: 1 })
})

test('Python 自定义布局：Hatch packages 的父目录作为导入根', async () => {
  const dir = makeProject({
    'pyproject.toml': [
      '[tool.hatch.build.targets.wheel]',
      'packages = [',
      '  "src/foo",',
      '  "backend/bar",',
      ']',
    ].join('\n'),
    'src/foo/core.py': 'def core():\n    return 1\n',
    'backend/bar/util.py': 'def helper():\n    return 1\n',
    'apps/main.py': 'from foo.core import core\nfrom bar.util import helper\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  const edge = (from, to) => doc.edges.find(e => e.from === from && e.to === to)
  assert.equal(edge('apps/main.py', 'src/foo/core.py')?.line, 1, 'Hatch src/foo → 导入根 src')
  assert.equal(edge('apps/main.py', 'backend/bar/util.py')?.line, 2, 'Hatch backend/bar → 导入根 backend')
})

test('Python 自定义布局：Hatch 单段包名与非法值被忽略', async () => {
  const dir = makeProject({
    'pyproject.toml': [
      '[tool.hatch.build]',
      'packages = ["app", "../outside/pkg"]',
    ].join('\n'),
    'app/core.py': 'def core():\n    return 1\n',
    'main.py': 'from app.core import core\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.ok(doc.edges.some(e => e.from === 'main.py' && e.to === 'app/core.py'), '项目根导入仍生效')
})

test('JS/TS 别名：tsconfig paths（通配/精确）与 baseUrl 解析为本地边', async () => {
  const dir = makeProject({
    // JSONC：注释与尾逗号是 tsconfig 的常态写法
    'tsconfig.json': `{
      // 路径别名
      "compilerOptions": {
        "baseUrl": ".",
        "paths": {
          "@/*": ["src/*"],
          "@config": ["src/config/index.ts"],
        },
      },
    }`,
    'src/app.ts': [
      "import { x } from '@/lib/util';",
      "import cfg from '@config';",
      "import { y } from 'src/lib/util';",
      "import { z } from 'react';",
    ].join('\n'),
    'src/lib/util.ts': 'export const x = 1\nexport const y = 1\n',
    'src/config/index.ts': 'export default 1\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  const edges = doc.edges.filter(e => e.from === 'src/app.ts')
  assert.deepEqual(
    edges.map(e => [e.line, e.to]).sort((a, b) => a[0] - b[0]),
    [
      [1, 'src/lib/util.ts'],
      [2, 'src/config/index.ts'],
      [3, 'src/lib/util.ts'],
    ],
    '通配别名、精确别名与 baseUrl 绝对导入各自建边；外部包不建边',
  )
})

test('JS/TS 别名：tsconfig extends 继承 baseUrl/paths', async () => {
  const dir = makeProject({
    'tsconfig.base.json': '{ "compilerOptions": { "baseUrl": ".", "paths": { "@/*": ["src/*"] } } }',
    'tsconfig.json': '{ "extends": "./tsconfig.base.json" }',
    'src/app.ts': "import { x } from '@/util';\n",
    'src/util.ts': 'export const x = 1\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.equal(
    doc.edges.find(edge => edge.from === 'src/app.ts')?.to,
    'src/util.ts',
    '子配置继承基础配置的别名',
  )
})

test('JS/TS 别名：extends 子配置的 paths 覆盖父配置，不泄漏父别名', async () => {
  const dir = makeProject({
    'tsconfig.base.json': '{ "compilerOptions": { "baseUrl": ".", "paths": { "@/*": ["src/*"] } } }',
    'tsconfig.json': '{ "extends": "./tsconfig.base.json", "compilerOptions": { "paths": { "~/*": ["lib/*"] } } }',
    'src/app.ts': "import { x } from '@/util';\nimport { y } from '~/tool';\n",
    'src/util.ts': 'export const x = 1\n',
    'lib/tool.ts': 'export const y = 1\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  const edges = doc.edges.filter(edge => edge.from === 'src/app.ts')
  assert.deepEqual(edges.map(edge => [edge.line, edge.to]), [[2, 'lib/tool.ts']],
    '子配置 paths 替换父 paths，父 @/ 不再生效')
})

test('JS/TS 别名：extends 数组后者覆盖前者', async () => {
  const dir = makeProject({
    'tsconfig.a.json': '{ "compilerOptions": { "baseUrl": ".", "paths": { "a/*": ["src/*"] } } }',
    'tsconfig.b.json': '{ "compilerOptions": { "baseUrl": ".", "paths": { "b/*": ["src/*"] } } }',
    'tsconfig.json': '{ "extends": ["./tsconfig.a.json", "./tsconfig.b.json"] }',
    'src/app.ts': "import { x } from 'a/util';\nimport { y } from 'b/util';\n",
    'src/util.ts': 'export const x = 1\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  const edges = doc.edges.filter(edge => edge.from === 'src/app.ts')
  assert.deepEqual(edges.map(edge => [edge.line, edge.to]), [[2, 'src/util.ts']],
    'extends 数组后面的配置覆盖前面，a/* 不生效')
})

test('JS/TS 别名：就近 tsconfig 优先，跨包别名不互相污染', async () => {
  const dir = makeProject({
    'tsconfig.json': '{ "compilerOptions": { "baseUrl": ".", "paths": { "@/*": ["src/*"] } } }',
    'packages/ui/tsconfig.json': '{ "compilerOptions": { "baseUrl": ".", "paths": { "@/*": ["src/*"] } } }',
    'src/helper.ts': 'export const which = "root"\n',
    'src/b.ts': "import { which } from '@/helper';\n",
    'packages/ui/src/helper.ts': 'export const which = "ui"\n',
    'packages/ui/src/a.ts': "import { which } from '@/helper';\n",
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  const edge = (from, to) => doc.edges.find(e => e.from === from && e.to === to)
  assert.ok(edge('packages/ui/src/a.ts', 'packages/ui/src/helper.ts'), '包内文件用包自己的配置')
  assert.ok(!edge('packages/ui/src/a.ts', 'src/helper.ts'), '不得解析到根目录同名文件')
  assert.ok(edge('src/b.ts', 'src/helper.ts'), '根目录文件用根配置')
})

test('JS/TS 工作区：monorepo 包名导入解析到 exports / 入口 / 子路径', async () => {
  const dir = makeProject({
    'package.json': JSON.stringify({ name: 'monorepo', private: true, workspaces: ['packages/*'] }),
    'packages/ui/package.json': JSON.stringify({
      name: '@acme/ui',
      main: 'dist/index.js',
      // 子路径导出（含通配）；main 指向未索引的 dist，需回退源码入口
      exports: {
        '.': './src/index.ts',
        './button': './src/button.ts',
        './hooks/*': './src/hooks/*.ts',
      },
    }),
    'packages/ui/src/index.ts': 'export const Button = 1\n',
    'packages/ui/src/button.ts': 'export const thing = 2\n',
    'packages/ui/src/hooks/use-thing.ts': 'export const useThing = 3\n',
    // 条件导出（无子路径键）：根入口按值顺序收集
    'packages/config/package.json': JSON.stringify({
      name: '@acme/config',
      exports: { '.': { import: './src/main.ts', default: ['./src/fallback.ts'] } },
    }),
    'packages/config/src/main.ts': 'export const config = 1\n',
    'apps/web/src/app.ts': [
      "import { Button } from '@acme/ui';",
      "import { thing } from '@acme/ui/button';",
      "import { useThing } from '@acme/ui/hooks/use-thing';",
      "import { config } from '@acme/config';",
      "import lodash from 'lodash';",
    ].join('\n'),
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  const edge = (to) => doc.edges.find(e => e.from === 'apps/web/src/app.ts' && e.to === to)
  assert.equal(edge('packages/ui/src/index.ts')?.line, 1, 'exports "." 映射到源码入口')
  assert.equal(edge('packages/ui/src/button.ts')?.line, 2, '精确子路径导出')
  assert.equal(edge('packages/ui/src/hooks/use-thing.ts')?.line, 3, '通配子路径导出')
  assert.equal(edge('packages/config/src/main.ts')?.line, 4, '条件导出取首个可解析目标')
  assert.equal(doc.edges.filter(e => e.from === 'apps/web/src/app.ts').length, 4, '外部包 lodash 不建边')
})

test('JS/TS 别名容错：坏配置/缺 name/非数组 paths 均静默降级；同名包根目录优先', async () => {
  const dir = makeProject({
    'tsconfig.json': '{ "compilerOptions": { "paths": { "@bad": "src/x", "@/ok/*": [1, "src/*"] } } }',
    'tsconfig.node.json': '{ "compilerOptions": ',
    'package.json': JSON.stringify({ name: 'dup' }),
    'src/index.ts': 'export const root = 1\n',
    'src/x.ts': 'export const x = 1\n',
    'packages/x/package.json': JSON.stringify({ name: 'dup', main: 'src/main.ts' }),
    'packages/x/src/main.ts': 'export const nested = 1\n',
    'packages/y/package.json': JSON.stringify({ private: true }),
    'app.ts': "import { root } from 'dup';\nimport { x } from '@bad';\nimport { ok } from '@/ok/x';\n",
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  const edges = doc.edges.filter(e => e.from === 'app.ts')
  assert.equal(edges.find(e => e.line === 1)?.to, 'src/index.ts', '同名包取目录更浅的（根包）')
  assert.equal(edges.find(e => e.line === 2), undefined, '非数组 paths 目标被跳过')
  assert.equal(edges.find(e => e.line === 3)?.to, 'src/x.ts', '数组中的非法项被跳过，合法项仍生效')
})

test('stripJsonc：注释与尾逗号，字符串内的 // 与逗号不受影响', () => {
  const text = `{
    // 行注释
    "url": "http://example.com//path",
    /* 块注释 */
    "list": [1, 2,],
  }`
  assert.deepEqual(JSON.parse(stripJsonc(text)), {
    url: 'http://example.com//path',
    list: [1, 2],
  })
  assert.equal(stripJsonc('{ "a": 1, }'), '{ "a": 1 }')
  assert.equal(typeof stripJsonc('/* 未闭合'), 'string', '未闭合注释不抛错')
})

test('C/C++：#include 相对目录与 include/src 根解析，系统头不建边', async () => {
  const dir = makeProject({
    'CMakeLists.txt': 'cmake_minimum_required(VERSION 3.20)\nproject(DemoC)\nfind_package(fmt REQUIRED)\n',
    'plugins/extra/CMakeLists.txt': 'project(Extra)\nfind_package(Qt6 COMPONENTS Core)\n',
    'src/main.c': '#include "util/helpers.h"\n#include <stdio.h>\n#include "local.h"\n',
    'src/util/helpers.h': '#pragma once\nint helper(void);\n',
    'src/local.h': '#pragma once\n',
    'include/core/api.hpp': '#pragma once\nclass Api { public: void run(); };\n',
    'src/service.cpp': '#include <core/api.hpp>\n#include "../src/util/helpers.h"\n#include <vector>\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  const edge = (from, to) => doc.edges.find(e => e.from === from && e.to === to)
  assert.equal(edge('src/main.c', 'src/util/helpers.h')?.line, 1, '同目录相对 include')
  assert.equal(edge('src/main.c', 'src/local.h')?.line, 3)
  assert.equal(doc.edges.filter(e => e.from === 'src/main.c').length, 2, '系统头 <stdio.h> 不建边')
  assert.equal(edge('src/service.cpp', 'include/core/api.hpp')?.line, 1, '尖括号 include 经 include 根解析')
  assert.equal(edge('src/service.cpp', 'src/util/helpers.h')?.line, 2, '相对路径规范化（../src）')
  assert.equal(doc.edges.filter(e => e.from === 'src/service.cpp').length, 2, '系统头 <vector> 不建边')
  assert.deepEqual(doc.stats.languages, { c: 3, cpp: 2 })
  assert.equal(doc.stack.projectName, 'DemoC', 'CMake project() 提供项目名')
  assert.ok(doc.stack.technologies.some(t => t.name === 'fmt' && t.ecosystem === 'cmake'), 'CMake find_package 技术识别')
  assert.equal(doc.stack.dependencyCounts.cmake, 2, '嵌套子项目 CMake 依赖计数合并')
  assert.ok(doc.stack.technologies.some(t => t.name === 'Qt' && t.source === 'plugins/extra/CMakeLists.txt'), '子项目清单来源可追溯')
  const header = doc.files.find(f => f.path === 'src/util/helpers.h')
  assert.ok(header.symbols.some(s => s.name === 'helper' && s.kind === 'function'), '头文件原型计入符号')
})

test('Elixir：defmodule 模块索引解析 alias/import，mix.exs 技术栈', async () => {
  const dir = makeProject({
    'mix.exs': [
      'defmodule Demo.MixProject do',
      '  use Mix.Project',
      '  def project do',
      '    [app: :demo, version: "0.1.0", deps: deps()]',
      '  end',
      '  defp deps do',
      '    [',
      '      {:phoenix, "~> 1.7"},',
      '      {:ecto_sql, "~> 3.10"}',
      '    ]',
      '  end',
      'end',
    ].join('\n'),
    'lib/my_app/repo.ex': 'defmodule MyApp.Repo do\n  use Ecto.Repo\nend\n',
    'lib/my_app/accounts.ex': [
      'defmodule MyApp.Accounts do',
      '  alias MyApp.Repo',
      '  import MyApp.Helpers',
      '  def list, do: Repo.all()',
      'end',
    ].join('\n'),
    'lib/my_app/helpers.ex': 'defmodule MyApp.Helpers do\n  def format(x), do: x\nend\n',
    'lib/my_app/nested.ex': [
      'defmodule MyApp.Outer do',
      '  defmodule Inner do',
      '    def run, do: :ok',
      '  end',
      'end',
    ].join('\n'),
    'lib/my_app/caller.ex': [
      'defmodule MyApp.Caller do',
      '  alias MyApp.Outer.Inner',
      '  def go, do: Inner.run()',
      'end',
    ].join('\n'),
    'apps/web/lib/web/router.ex': 'defmodule Web.Router do\n  use Plug.Router\nend\n',
    'apps/web/lib/web/endpoint.ex': 'defmodule Web.Endpoint do\n  alias Web.Router\nend\n',
    'apps/web/mix.exs': [
      'defmodule Web.MixProject do',
      '  use Mix.Project',
      '  def project do',
      '    [app: :web, deps: deps()]',
      '  end',
      '  defp deps do',
      '    [{:phoenix, "~> 1.7"}, {:plug, "~> 1.15"}]',
      '  end',
      'end',
    ].join('\n'),
    'apps/api/mix.exs': [
      'defmodule Api.MixProject do',
      '  use Mix.Project',
      '  def project do',
      '    [app: :api, deps: deps()]',
      '  end',
      '  defp deps do',
      '    [{:oban, "~> 2.17"}]',
      '  end',
      'end',
    ].join('\n'),
    'test/my_app/accounts_test.exs': [
      'defmodule MyApp.AccountsTest do',
      '  use ExUnit.Case, async: true',
      '  alias MyApp.Accounts',
      '  test "list" do',
      '    assert Accounts.list() == []',
      '  end',
      'end',
    ].join('\n'),
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.deepEqual(doc.stats.languages, { elixir: 8 }, '含 .exs 测试文件')

  const edge = (from, to) => doc.edges.find(e => e.from === from && e.to === to)
  assert.equal(edge('lib/my_app/accounts.ex', 'lib/my_app/repo.ex')?.line, 2, 'alias 边与行号')
  assert.equal(edge('lib/my_app/accounts.ex', 'lib/my_app/helpers.ex')?.line, 3, 'import 边')
  assert.equal(edge('lib/my_app/caller.ex', 'lib/my_app/nested.ex')?.line, 2, '嵌套模块 alias 解析到声明文件')
  assert.equal(edge('apps/web/lib/web/endpoint.ex', 'apps/web/lib/web/router.ex')?.line, 2, 'umbrella 布局按 defmodule 解析')
  assert.equal(edge('test/my_app/accounts_test.exs', 'lib/my_app/accounts.ex')?.line, 3, '.exs 测试文件也建立依赖边')
  assert.equal(doc.edges.length, 5, '外部 Ecto/Plug/ExUnit 不建边')

  const accounts = doc.files.find(f => f.path === 'lib/my_app/accounts.ex')
  assert.ok(accounts.symbols.some(s => s.name === 'MyApp.Accounts' && s.kind === 'class'))
  assert.ok(accounts.symbols.some(s => s.name === 'list' && s.kind === 'method' && s.parent === 'MyApp.Accounts'))
  assert.ok(doc.files.find(f => f.path === 'lib/my_app/nested.ex').symbols
    .some(s => s.name === 'MyApp.Outer.Inner' && s.kind === 'class'), '嵌套模块记录完整名')

  assert.equal(doc.stack.projectName, 'demo')
  assert.equal(doc.stack.dependencyCounts.mix, 5, 'umbrella 各 app 的依赖合并计数')
  assert.ok(doc.stack.technologies.some(t => t.name === 'Phoenix' && t.ecosystem === 'mix'))
  assert.ok(doc.stack.technologies.some(t => t.name === 'Ecto' && t.ecosystem === 'mix'))
  assert.ok(doc.stack.technologies.some(t => t.name === 'Plug' && t.source === 'apps/web/mix.exs'), '子 app 技术栈可追溯')
  assert.ok(doc.stack.technologies.some(t => t.name === 'Oban' && t.source === 'apps/api/mix.exs'))
})

test('Lua：require 解析 lua/ 根与 init.lua，符号进入索引', async () => {
  const dir = makeProject({
    'lua/myplugin/init.lua': [
      'local M = {}',
      'function M.setup()',
      '  return require("myplugin.util")',
      'end',
      'return M',
    ].join('\n'),
    'lua/myplugin/util.lua': 'local U = {}\nfunction U.trim(s) return s end\nreturn U\n',
    'src/tool.lua': 'local helper = require("myplugin.util")\nreturn helper\n',
    'src/extra.lua': 'return require("myplugin")\n',
    'src/external.lua': 'return require("socket")\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.deepEqual(doc.stats.languages, { lua: 5 })

  const edge = (from, to) => doc.edges.find(e => e.from === from && e.to === to)
  assert.equal(edge('lua/myplugin/init.lua', 'lua/myplugin/util.lua')?.line, 3, '点分模块名换算路径')
  assert.equal(edge('src/tool.lua', 'lua/myplugin/util.lua')?.line, 1, 'lua/ 作为加载根')
  assert.equal(edge('src/extra.lua', 'lua/myplugin/init.lua')?.line, 1, '包根解析为 init.lua')
  assert.equal(doc.edges.filter(e => e.from === 'src/external.lua').length, 0, '外部模块不建边')
  assert.equal(doc.edges.length, 3)

  const util = doc.files.find(f => f.path === 'lua/myplugin/util.lua')
  assert.ok(util.symbols.some(s => s.name === 'trim' && s.kind === 'method' && s.parent === 'U'))
})

test('Zig：@import 相对当前文件解析与 build.zig.zon 技术栈', async () => {
  const dir = makeProject({
    'build.zig.zon': [
      '.{',
      '    .name = .demo,',
      '    .version = "0.1.0",',
      '    .dependencies = .{',
      '        .zap = .{ .url = "git+https://example.com/zap" },',
      '    },',
      '}',
    ].join('\n'),
    'build.zig': 'const std = @import("std");\n',
    'src/main.zig': [
      'const std = @import("std");',
      'const util = @import("util.zig");',
      'const model = @import("model/mod.zig");',
      'pub fn main() void {}',
      'test "smoke" { try std.testing.expect(true); }',
    ].join('\n'),
    'src/util.zig': 'pub fn trim(s: []const u8) []const u8 { return s; }\n',
    'src/model/mod.zig': 'pub const Model = struct {};\n',
    'src/outside.zig': 'const up = @import("../src/util.zig");\nconst ext = @import("builtin");\n',
    'apps/tool/build.zig.zon': '.{ .name = .tool, .version = "9.9.9", .dependencies = .{ .clap = .{} } }',
    'apps/tool/src/tool.zig': 'pub fn run() void {}\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.deepEqual(doc.stats.languages, { zig: 6 })

  const edge = (from, to) => doc.edges.find(e => e.from === from && e.to === to)
  assert.equal(edge('src/main.zig', 'src/util.zig')?.line, 2, '同目录相对路径')
  assert.equal(edge('src/main.zig', 'src/model/mod.zig')?.line, 3, '子目录相对路径')
  assert.equal(edge('src/outside.zig', 'src/util.zig')?.line, 1, '上级相对路径归一')
  assert.equal(doc.edges.filter(e => e.from === 'src/outside.zig').length, 1, '外部模块不建边')
  assert.equal(doc.edges.length, 3)

  assert.equal(doc.stack.projectName, 'demo')
  assert.equal(doc.stack.projectVersion, '0.1.0')
  assert.equal(doc.stack.dependencyCounts.zig, 2, '子包 build.zig.zon 依赖累加')

  const util = doc.files.find(f => f.path === 'src/util.zig')
  assert.ok(util.symbols.some(s => s.name === 'trim' && s.kind === 'function' && s.exported))
  const main = doc.files.find(f => f.path === 'src/main.zig')
  assert.ok(main.symbols.some(s => s.name === 'smoke' && s.kind === 'function'))
  const model = doc.files.find(f => f.path === 'src/model/mod.zig')
  assert.ok(model.symbols.some(s => s.name === 'Model' && s.kind === 'class'))
})

test('Gleam：src/test 源根解析、未限定导入与技术栈', async () => {
  const dir = makeProject({
    'gleam.toml': [
      'name = "demo"',
      'version = "1.2.0"',
      '',
      '[dependencies]',
      'gleam_stdlib = ">= 0.44.0"',
      'wisp = "~> 1.0"',
      '',
      '[dev-dependencies]',
      'gleeunit = "~> 1.0"',
    ].join('\n'),
    'src/demo.gleam': 'pub fn main() { Nil }\n',
    'src/demo/user.gleam': [
      'pub type User { User(name: String) }',
      'pub fn name(user: User) -> String { user.name }',
    ].join('\n'),
    'src/demo/web.gleam': [
      'import demo/user.{type User, User}',
      'import gleam/io',
      'pub fn show(user: User) { io.println(user.name) }',
    ].join('\n'),
    'test/demo_test.gleam': 'import demo/user\nimport demo/web\n',
    'apps/web/gleam.toml': 'name = "web"\n[dependencies]\nlustre = "~> 4.0"\n',
    'apps/web/src/web.gleam': 'pub fn page() { Nil }\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.deepEqual(doc.stats.languages, { gleam: 5 })

  const edge = (from, to) => doc.edges.find(e => e.from === from && e.to === to)
  assert.equal(edge('src/demo/web.gleam', 'src/demo/user.gleam')?.line, 1)
  assert.equal(edge('test/demo_test.gleam', 'src/demo/user.gleam')?.line, 1, 'test 源根解析 src 模块')
  assert.equal(edge('test/demo_test.gleam', 'src/demo/web.gleam')?.line, 2)
  assert.equal(doc.edges.filter(e => e.from === 'src/demo/web.gleam').length, 1, '外部 gleam/io 不建边')

  assert.equal(doc.stack.projectName, 'demo')
  assert.equal(doc.stack.projectVersion, '1.2.0')
  assert.equal(doc.stack.dependencyCounts.gleam, 4, '子包清单依赖累加')
  assert.ok(doc.stack.technologies.some(t => t.name === 'Wisp' && t.source === 'gleam.toml'))
  assert.ok(doc.stack.technologies.some(t => t.name === 'Lustre' && t.source === 'apps/web/gleam.toml'), '子包技术栈可追溯')

  const web = doc.files.find(f => f.path === 'src/demo/web.gleam')
  assert.deepEqual(web.imports[0].imported, ['User'], '未限定导入去重（type User + User）')
  const user = doc.files.find(f => f.path === 'src/demo/user.gleam')
  assert.ok(user.symbols.some(s => s.name === 'User' && s.kind === 'class'))
})

test('Shell：source 相对脚本目录与项目根解析', async () => {
  const dir = makeProject({
    'scripts/lib/util.sh': 'util_helper() { echo ok; }\n',
    'scripts/lib/extra.sh': 'source ./util.sh\n',
    'scripts/deploy.sh': [
      '#!/usr/bin/env bash',
      'source ./lib/util.sh',
      '. lib/extra.sh',
      'source "$SCRIPT_DIR/dynamic.sh"',
      'deploy() { echo deploying; }',
    ].join('\n'),
    'tools/tool.sh': 'source ../scripts/lib/util.sh\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.deepEqual(doc.stats.languages, { shell: 4 })

  const edge = (from, to) => doc.edges.find(e => e.from === from && e.to === to)
  assert.equal(edge('scripts/deploy.sh', 'scripts/lib/util.sh')?.line, 2)
  assert.equal(edge('scripts/deploy.sh', 'scripts/lib/extra.sh')?.line, 3, '点命令 + 项目根回退')
  assert.equal(edge('scripts/lib/extra.sh', 'scripts/lib/util.sh')?.line, 1)
  assert.equal(edge('tools/tool.sh', 'scripts/lib/util.sh')?.line, 1, '上跳相对路径归一')
  assert.equal(doc.edges.filter(e => e.from === 'scripts/deploy.sh').length, 2, '动态路径不建边')

  const deploy = doc.files.find(f => f.path === 'scripts/deploy.sh')
  assert.ok(deploy.symbols.some(s => s.name === 'deploy' && s.kind === 'function'))
})

test('R：source 相对脚本目录与项目根解析、DESCRIPTION 技术栈', async () => {
  const dir = makeProject({
    'DESCRIPTION': 'Package: demo\nVersion: 0.2.0\nImports:\n    dplyr,\n    ggplot2\n',
    'NAMESPACE': 'export(main)\nexportClasses(Counter)\nS3method(print, person)\n',
    'R/util.R': 'util_fun <- function(x) x + 1\n',
    'R/main.R': [
      'source("R/util.R")',
      'main <- function() util_fun(1)',
      'internal <- function() 2',
      '.hidden <- function() 3',
      'print.person <- function(x) x',
      'Counter <- R6Class("Counter")',
    ].join('\n'),
    'tests/testthat/test-main.R': 'source("../../R/main.R")\ntest_that("works", { expect_true(TRUE) })\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.deepEqual(doc.stats.languages, { r: 3 })

  const edge = (from, to) => doc.edges.find(e => e.from === from && e.to === to)
  assert.equal(edge('R/main.R', 'R/util.R')?.line, 1, '项目根回退')
  assert.equal(edge('tests/testthat/test-main.R', 'R/main.R')?.line, 1, '上跳相对路径归一')

  assert.equal(doc.stack.projectName, 'demo')
  assert.equal(doc.stack.projectVersion, '0.2.0')
  assert.equal(doc.stack.dependencyCounts.r, 2)
  assert.ok(doc.stack.technologies.some(t => t.name === 'ggplot2' && t.source === 'DESCRIPTION'))

  const main = doc.files.find(f => f.path === 'R/main.R')
  const symbol = name => main.symbols.find(s => s.name === name)
  assert.equal(symbol('main').exported, true, 'NAMESPACE export() 决定导出')
  assert.equal(symbol('internal').exported, false, '未在 NAMESPACE 导出的函数')
  assert.equal(symbol('.hidden').exported, false, '. 前缀保持私有')
  assert.equal(symbol('print.person').exported, true, 'S3method 导出 generic.class')
  assert.equal(symbol('Counter').exported, true, 'exportClasses 导出 R6/S4 类')
  const util = doc.files.find(f => f.path === 'R/util.R')
  assert.equal(util.symbols.find(s => s.name === 'util_fun').exported, false, '其他 R 文件同样按 NAMESPACE 收紧')
})

test('R：NAMESPACE exportPattern 时保持约定推断', async () => {
  const dir = makeProject({
    'NAMESPACE': 'exportPattern("^[^\\\\.]")\n',
    'R/main.R': 'internal <- function() 1\n.hidden <- function() 2\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  const main = doc.files.find(f => f.path === 'R/main.R')
  assert.equal(main.symbols.find(s => s.name === 'internal').exported, true, '动态导出无法展开时回退默认')
  assert.equal(main.symbols.find(s => s.name === '.hidden').exported, false)
})

test('Julia：include 相对文件解析与 Project.toml 技术栈', async () => {
  const dir = makeProject({
    'Project.toml': 'name = "Demo"\nversion = "0.1.0"\n[deps]\nDataFrames = "uuid"\n',
    'src/Demo.jl': [
      'module Demo',
      'include("util.jl")',
      'export add',
      'add(x) = x + 1',
      'end',
    ].join('\n'),
    'src/util.jl': 'util_helper(x) = x\n',
    'test/runtests.jl': 'include("../src/Demo.jl")\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.deepEqual(doc.stats.languages, { julia: 3 })

  const edge = (from, to) => doc.edges.find(e => e.from === from && e.to === to)
  assert.equal(edge('src/Demo.jl', 'src/util.jl')?.line, 2, '同目录 include')
  assert.equal(edge('test/runtests.jl', 'src/Demo.jl')?.line, 1, '上跳相对路径归一')

  assert.equal(doc.stack.projectName, 'Demo')
  assert.equal(doc.stack.projectVersion, '0.1.0')
  assert.equal(doc.stack.dependencyCounts.julia, 1)
  assert.ok(doc.stack.technologies.some(t => t.name === 'DataFrames' && t.source === 'Project.toml'))

  const demo = doc.files.find(f => f.path === 'src/Demo.jl')
  assert.ok(demo.symbols.some(s => s.name === 'add' && s.kind === 'function' && s.exported))
  assert.ok(demo.symbols.some(s => s.name === 'Demo' && s.kind === 'class'))
})

test('R：S4 setGeneric/setMethod/setRefClass 符号', async () => {
  const dir = makeProject({
    'NAMESPACE': 'export(area)\nexportClasses(Counter)\n',
    'R/shapes.R': [
      'setGeneric("area", function(shape) standardGeneric("area"))',
      'setMethod("area", "Circle", function(shape) 3.14)',
      'setMethod("area", signature("Square"), function(shape) 4)',
      'setRefClass("Counter", fields = list(value = "numeric"))',
    ].join('\n'),
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  const file = doc.files.find(f => f.path === 'R/shapes.R')

  const generic = file.symbols.find(s => s.name === 'area' && s.kind === 'function')
  assert.ok(generic, 'setGeneric 登记为函数符号')
  assert.equal(generic.exported, true, 'NAMESPACE 导出泛型')
  const methods = file.symbols.filter(s => s.name === 'area' && s.kind === 'method')
  assert.deepEqual(methods.map(m => m.parent), ['Circle', 'Square'], 'S4 方法归属签名类')
  assert.ok(methods.every(m => m.exported === false), '方法不经包导出')

  const cls = file.symbols.find(s => s.name === 'Counter')
  assert.equal(cls.kind, 'class')
  assert.equal(cls.exported, true, 'exportClasses 导出 setRefClass')
})

test('Nim：src 源根解析、相对路径与 .nimble 技术栈', async () => {
  const dir = makeProject({
    'demo.nimble': 'version = "0.1.0"\nrequires "nim >= 1.6.0", "jester"\n',
    'src/demo.nim': 'import app\nimport std/os\n',
    'src/app.nim': 'import utils/helpers\nproc run*() = discard\n',
    'src/utils/helpers.nim': 'proc trim*(s: string): string = s\n',
    'tests/test_app.nim': 'import ../src/app\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.deepEqual(doc.stats.languages, { nim: 4 })

  const edge = (from, to) => doc.edges.find(e => e.from === from && e.to === to)
  assert.equal(edge('src/demo.nim', 'src/app.nim')?.line, 1, 'src 源根解析')
  assert.equal(edge('src/app.nim', 'src/utils/helpers.nim')?.line, 1)
  assert.equal(edge('tests/test_app.nim', 'src/app.nim')?.line, 1, '相对路径归一')
  assert.equal(doc.edges.filter(e => e.from === 'src/demo.nim').length, 1, 'std/os 不建边')

  assert.equal(doc.stack.projectName, 'demo')
  assert.equal(doc.stack.projectVersion, '0.1.0')
  assert.equal(doc.stack.dependencyCounts.nim, 1)
  assert.ok(doc.stack.technologies.some(t => t.name === 'Jester' && t.source === 'demo.nimble'))

  const app = doc.files.find(f => f.path === 'src/app.nim')
  assert.ok(app.symbols.some(s => s.name === 'run' && s.exported))
})

test('OCaml：模块名解析、.mli 优先 .ml 与 dune/opam 技术栈', async () => {
  const dir = makeProject({
    'dune-project': '(lang dune 3.0)\n(name ocaml_demo)\n(version 0.1.0)\n',
    'ocaml_demo.opam': 'depends: [ "dune" {>= "3.0"} "lwt" ]\n',
    'lib/util.ml': 'let helper x = x + 1\n',
    'lib/util.mli': 'val helper : int -> int\n',
    'app/main.ml': 'open Util\nopen Core\nmodule U = Util\nlet () = print_int (U.helper 1)\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.deepEqual(doc.stats.languages, { ocaml: 3 })

  const edges = doc.edges.filter(e => e.from === 'app/main.ml')
  assert.deepEqual(edges.map(e => [e.line, e.to]), [
    [1, 'lib/util.ml'],
    [3, 'lib/util.ml'],
  ], 'open 与模块别名都建边，同名实现优先 .ml，外部 Core 不建边')

  assert.equal(doc.stack.projectName, 'ocaml_demo')
  assert.equal(doc.stack.projectVersion, '0.1.0')
  assert.equal(doc.stack.dependencyCounts.ocaml, 2)
  assert.ok(doc.stack.technologies.some(t => t.name === 'Dune' && t.source === 'ocaml_demo.opam'))

  const main = doc.files.find(f => f.path === 'app/main.ml')
  assert.ok(main.symbols.some(s => s.name === 'U' && s.kind === 'class'))
  assert.ok(!main.symbols.some(s => s.name === 'print_int'))
})

test('OCaml：同名模块按目录亲缘度选最近文件', async () => {
  const dir = makeProject({
    'lib/a/foo.ml': 'let x = 1\n',
    'lib/b/foo.ml': 'let y = 2\n',
    'lib/a/bar.ml': 'open Foo\n',
    'lib/b/baz.ml': 'open Foo\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  const edge = (from, to) => doc.edges.find(e => e.from === from && e.to === to)
  assert.equal(edge('lib/a/bar.ml', 'lib/a/foo.ml')?.line, 1, '同目录优先')
  assert.equal(edge('lib/b/baz.ml', 'lib/b/foo.ml')?.line, 1, '同目录优先（另一库）')
  assert.equal(doc.edges.filter(e => e.to === 'lib/b/foo.ml').length, 1)
})

test('Haskell：模块路径解析、src/app 源根与 cabal 技术栈', async () => {
  const dir = makeProject({
    'demo.cabal': 'name: demo\nversion: 0.3.0.0\nlibrary\n  build-depends: base, aeson\n',
    'src/Demo/Core.hs': 'module Demo.Core (run) where\n\nrun :: Int -> Int\nrun x = x + 1\n',
    'src/Demo/Util.hs': 'module Demo.Util where\n\nimport Demo.Core\n\nutil = run 1\n',
    'app/Main.hs': 'module Main where\n\nimport qualified Demo.Util as U\nimport Data.Text\n\nmain = print U.util\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.deepEqual(doc.stats.languages, { haskell: 3 })

  const edge = (from, to) => doc.edges.find(e => e.from === from && e.to === to)
  assert.equal(edge('src/Demo/Util.hs', 'src/Demo/Core.hs')?.line, 3)
  assert.equal(edge('app/Main.hs', 'src/Demo/Util.hs')?.line, 3, 'app 入口经 src 源根解析')
  assert.equal(doc.edges.filter(e => e.from === 'app/Main.hs').length, 1, 'Data.Text 不建边')

  assert.equal(doc.stack.projectName, 'demo')
  assert.equal(doc.stack.projectVersion, '0.3.0.0')
  assert.equal(doc.stack.dependencyCounts.haskell, 2)
  assert.ok(doc.stack.technologies.some(t => t.name === 'Aeson' && t.source === 'demo.cabal'))

  const core = doc.files.find(f => f.path === 'src/Demo/Core.hs')
  assert.ok(core.symbols.some(s => s.name === 'Demo.Core' && s.kind === 'class'))
  assert.ok(core.symbols.some(s => s.name === 'run' && s.kind === 'function'))
})

test('Rust：workspace 跨 crate use 解析（包名 - → _ 与路径依赖）', async () => {
  const dir = makeProject({
    'Cargo.toml': '[workspace]\nmembers = ["crates/core", "crates/app"]\n',
    'crates/core/Cargo.toml': '[package]\nname = "core-lib"\nversion = "0.1.0"\n',
    'crates/core/src/lib.rs': 'pub mod helper;\n',
    'crates/core/src/helper.rs': 'pub fn help() -> i32 { 1 }\n',
    'crates/app/Cargo.toml': '[package]\nname = "app"\nversion = "0.1.0"\n\n[dependencies]\ncore-lib = { path = "../core" }\n',
    'crates/app/src/main.rs': 'use core_lib::helper;\n\nfn main() {}\n',
    'crates/app/src/ui.rs': 'use core_lib;\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.deepEqual(doc.stats.languages, { rust: 4 })

  const edge = (from, to) => doc.edges.find(e => e.from === from && e.to === to)
  assert.equal(edge('crates/app/src/main.rs', 'crates/core/src/helper.rs')?.line, 1, '跨 crate 子模块')
  assert.equal(edge('crates/app/src/ui.rs', 'crates/core/src/lib.rs')?.line, 1, '无子模块回退 crate 入口')
})

test('Haskell：cabal hs-source-dirs 自定义源根', async () => {
  const dir = makeProject({
    'demo.cabal': [
      'name: demo',
      'version: 0.1.0.0',
      'library',
      '  hs-source-dirs: source',
      '  build-depends: base',
      'executable demo-exe',
      '  hs-source-dirs:',
      '      app',
      '  build-depends: base',
    ].join('\n'),
    'source/Demo/Core.hs': 'module Demo.Core where\n\nrun = 1\n',
    'app/Main.hs': 'module Main where\n\nimport Demo.Core\n\nmain = print run\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  const edge = doc.edges.find(e => e.from === 'app/Main.hs' && e.to === 'source/Demo/Core.hs')
  assert.equal(edge?.line, 3, '自定义 source 根解析')
})

test('嵌套清单读取上限：pubspec 与 dune-project', async () => {
  const files = {}
  for (let i = 0; i < 35; i++) {
    const dir = `pkgs/p${String(i).padStart(2, '0')}`
    files[`${dir}/pubspec.yaml`] = `name: p${i}\n`
    files[`${dir}/lib/x.dart`] = 'class X {}\n'
  }
  for (let i = 0; i < 25; i++) {
    const dir = `ocaml/b${String(i).padStart(2, '0')}`
    files[`${dir}/dune-project`] = `(name b${i})\n`
    files[`${dir}/lib.ml`] = 'let x = 1\n'
  }
  const dir = makeProject(files)
  const base = makeFakeFs(dir)
  let pubspecReads = 0
  let duneReads = 0
  const counting = {
    ...base,
    async readText(target) {
      if (target.displayPath.endsWith('pubspec.yaml')) pubspecReads++
      if (target.displayPath.endsWith('dune-project')) duneReads++
      return base.readText(target)
    },
  }
  const doc = await buildIndex(counting, dir)
  assert.equal(doc.stats.languages.dart, 35)
  assert.ok(pubspecReads <= 30, `pubspec 读取应有上限（实际 ${pubspecReads}）`)
  assert.ok(duneReads <= 20, `dune-project 读取应有上限（实际 ${duneReads}）`)
})

test('Erlang：include 解析、src/include 根与 rebar 技术栈', async () => {
  const dir = makeProject({
    'rebar.config': '{deps, [{cowboy, "2.10.0"}]}.\n',
    'include/shared.hrl': '-define(X, 1).\n',
    'include/extra.hrl': '-define(Y, 2).\n',
    'src/app.erl': '-module(app).\n-export([run/1]).\n-include("shared.hrl").\n-include_lib("myapp/include/extra.hrl").\n\nrun(X) -> X.\n',
    'src/unused.hrl': '-define(Z, 3).\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.deepEqual(doc.stats.languages, { erlang: 4 })

  const edges = doc.edges.filter(e => e.from === 'src/app.erl')
  assert.deepEqual(edges.map(e => [e.line, e.to]).sort(), [
    [3, 'include/shared.hrl'],
    [4, 'include/extra.hrl'],
  ], 'include 经 include 根，include_lib 剥离应用名')

  assert.equal(doc.stack.dependencyCounts.erlang, 1)
  assert.ok(doc.stack.technologies.some(t => t.name === 'Cowboy' && t.ecosystem === 'rebar'))
})

test('Solidity：相对 import 解析与 foundry 技术栈', async () => {
  const dir = makeProject({
    'foundry.toml': '[profile.default]\nsrc = "src"\n',
    'src/Token.sol': 'pragma solidity ^0.8.20;\nimport "./IERC20.sol";\ncontract Token {}\n',
    'src/IERC20.sol': 'interface IERC20 {}\n',
    'src/Other.sol': 'import "hardhat/console.sol";\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.deepEqual(doc.stats.languages, { solidity: 3 })

  const edge = doc.edges.find(e => e.from === 'src/Token.sol' && e.to === 'src/IERC20.sol')
  assert.equal(edge?.line, 2)
  assert.equal(doc.edges.filter(e => e.from === 'src/Other.sol').length, 0, '外部包不建边')
  assert.ok(doc.stack.technologies.some(t => t.name === 'Foundry' && t.ecosystem === 'foundry'))
})

test('Clojure：src 根命名空间解析与 deps.edn 技术栈', async () => {
  const dir = makeProject({
    'deps.edn': '{:deps {org.clojure/clojure {:mvn/version "1.11.1"}}}\n',
    'src/app/core.clj': '(ns app.core\n  (:require [app.util :as util]))\n\n(defn run [] (util/x))\n',
    'src/app/util.clj': '(ns app.util)\n\n(defn x [] 1)\n',
    'src/app/ui.cljs': '(ns app.ui\n  (:require [app.util :as util]))\n',
    'src/app/util.cljs': '(ns app.util)\n\n(defn y [] 2)\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.deepEqual(doc.stats.languages, { clojure: 4 })

  const edge = (from, to) => doc.edges.find(e => e.from === from && e.to === to)
  assert.equal(edge('src/app/core.clj', 'src/app/util.clj')?.line, 2)
  assert.equal(edge('src/app/ui.cljs', 'src/app/util.cljs')?.line, 2, 'cljs 优先同类扩展')

  assert.equal(doc.stack.dependencyCounts.clojure, 1)
  assert.ok(doc.stack.technologies.some(t => t.name === 'Clojure' && t.ecosystem === 'clojure'))
})

test('HCL：module source 解析到模块代表文件与 provider 技术栈', async () => {
  const dir = makeProject({
    '.terraform.lock.hcl': 'provider "registry.terraform.io/hashicorp/aws" {}\n',
    'infra/main.tf': 'module "vpc" {\n  source = "./modules/vpc"\n}\n',
    'infra/modules/vpc/main.tf': 'resource "aws_vpc" "this" {}\n',
    'infra/modules/vpc/outputs.tf': 'output "id" { value = "x" }\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.deepEqual(doc.stats.languages, { hcl: 3 })

  const edge = doc.edges.find(e => e.from === 'infra/main.tf' && e.to === 'infra/modules/vpc/main.tf')
  assert.equal(edge?.line, 2, 'main.tf 代表模块')
  assert.equal(doc.stack.dependencyCounts.terraform, 1)
  assert.ok(doc.stack.technologies.some(t => t.name === 'AWS' && t.ecosystem === 'terraform'))
})

test('规模与性能回归：300 文件合成仓库', async () => {
  const files = {}
  for (let i = 0; i < 300; i++) {
    const next = (i + 1) % 300
    files[`src/mod${i % 10}/f${i}.ts`] = [
      `import { f${next} } from '../mod${next % 10}/f${next}'`,
      `export function fn${i}() { return ${i} }`,
      `export class C${i} { run() { return ${i} } }`,
      `export const v${i} = ${i}`,
    ].join('\n')
  }
  const dir = makeProject(files)
  const started = Date.now()
  const doc = await buildIndex(makeFakeFs(dir), dir)
  const elapsed = Date.now() - started
  assert.equal(doc.stats.files, 300)
  assert.ok(doc.stats.symbols >= 900, `符号数异常：${doc.stats.symbols}`)
  assert.equal(doc.stats.edges, 300, '每个文件一条 import 边')
  assert.ok(elapsed < 5000, `索引耗时异常：${elapsed}ms`)
})

test('Groovy：点分 import 解析到 Groovy/Java 文件', async () => {
  const dir = makeProject({
    'src/com/example/Pipeline.groovy': 'package com.example\nclass Pipeline { def run() {} }\n',
    'src/com/example/Utils.java': 'package com.example;\npublic class Utils {}\n',
    'src/App.groovy': 'import com.example.Pipeline\nimport static com.example.Utils.trim\n\ndef main() {}\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.deepEqual(doc.stats.languages, { groovy: 2, java: 1 })

  const edges = doc.edges.filter(e => e.from === 'src/App.groovy')
  assert.deepEqual(edges.map(e => [e.line, e.to]).sort(), [
    [1, 'src/com/example/Pipeline.groovy'],
    [2, 'src/com/example/Utils.java'],
  ])
})

test('PowerShell：模块/脚本路径解析到 psm1/ps1 与模块目录形式', async () => {
  const dir = makeProject({
    'Modules/Logger.psm1': 'function Write-Log { param($m) }\n',
    'Modules/Other/Other.psm1': 'function Get-Other { }\n',
    'scripts/Common.psm1': 'function Invoke-Common { }\n',
    'scripts/Shared.ps1': 'function Get-Shared { }\n',
    'scripts/Build.ps1': [
      'using module ../Modules/Logger.psm1',
      'Import-Module ./Common.psm1 -Force',
      '. ./Shared.ps1',
      'Import-Module ../Modules/Other',
      'Import-Module Pester',
    ].join('\n'),
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.deepEqual(doc.stats.languages, { powershell: 5 })

  const edges = doc.edges.filter(e => e.from === 'scripts/Build.ps1')
  assert.deepEqual(edges.map(e => [e.line, e.to]).sort(), [
    [1, 'Modules/Logger.psm1'],
    [2, 'scripts/Common.psm1'],
    [3, 'scripts/Shared.ps1'],
    [4, 'Modules/Other/Other.psm1'],
  ])
})

test('Fortran：use 模块名解析（大小写不敏感、模块名与文件名无关）', async () => {
  const dir = makeProject({
    'src/math/math_utils.f90': [
      'module Math_Utils',
      'contains',
      '  integer function add(a, b)',
      '    add = a + b',
      '  end function add',
      'end module Math_Utils',
    ].join('\n'),
    'src/other/case_mod.F90': 'module Case_Mod\nend module Case_Mod\n',
    'src/other/user.f90': 'use case_mod\n',
    'src/app/main.f90': [
      'program main',
      '  use math_utils',
      '  use, intrinsic :: iso_fortran_env',
      'end program main',
    ].join('\n'),
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.deepEqual(doc.stats.languages, { fortran: 4 })

  const mainEdge = doc.edges.find(e => e.from === 'src/app/main.f90')
  assert.equal(mainEdge?.to, 'src/math/math_utils.f90')
  assert.equal(mainEdge?.line, 2)
  const caseEdge = doc.edges.find(e => e.from === 'src/other/user.f90')
  assert.equal(caseEdge?.to, 'src/other/case_mod.F90', '大小写不敏感')
  assert.equal(doc.stats.edges, 2, 'intrinsic 模块不建边')
})

test('Perl：模块名经 lib/ 根解析、相对 require 与 t/ 测试路径', async () => {
  const dir = makeProject({
    'lib/My/App.pm': 'package My::App;\nsub new { return bless {}, shift; }\n1;\n',
    'lib/My/Util.pm': 'package My::Util;\nsub trim { return $_[0]; }\n1;\n',
    't/app.t': 'use My::App;\nuse My::Util;\n',
    'scripts/run.pl': "require './lib/My/App.pm';\nuse My::Util;\n",
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.deepEqual(doc.stats.languages, { perl: 4 })

  const testEdges = doc.edges.filter(e => e.from === 't/app.t')
  assert.deepEqual(testEdges.map(e => [e.line, e.to]).sort(), [
    [1, 'lib/My/App.pm'],
    [2, 'lib/My/Util.pm'],
  ])
  const scriptEdges = doc.edges.filter(e => e.from === 'scripts/run.pl')
  assert.deepEqual(scriptEdges.map(e => [e.line, e.to]).sort(), [
    [1, 'lib/My/App.pm'],
    [2, 'lib/My/Util.pm'],
  ])
})

test('Pascal：uses 单元名（大小写不敏感）与 in 显式路径解析', async () => {
  const dir = makeProject({
    'src/Demo.Base.pas': 'unit Demo.Base;\ninterface\nimplementation\nend.\n',
    'src/Demo.Utils.pas': 'unit Demo.Utils;\ninterface\nuses Demo.Base;\nimplementation\nend.\n',
    'src/Demo.Helper.pas': 'unit Demo.Helper;\ninterface\nimplementation\nend.\n',
    'src/app.dpr': "program App;\nuses\n  Demo.Utils in 'src/Demo.Utils.pas',\n  demo.helper;\nbegin\nend.\n",
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.deepEqual(doc.stats.languages, { pascal: 4 })

  const utilsEdges = doc.edges.filter(e => e.from === 'src/Demo.Utils.pas')
  assert.deepEqual(utilsEdges.map(e => [e.line, e.to]), [[3, 'src/Demo.Base.pas']])
  const appEdges = doc.edges.filter(e => e.from === 'src/app.dpr')
  assert.deepEqual(appEdges.map(e => [e.line, e.to]).sort(), [
    [2, 'src/Demo.Helper.pas'],
    [2, 'src/Demo.Utils.pas'],
  ])
})

test('Nix：import 相对路径、目录 default.nix 与外部搜索路径跳过', async () => {
  const dir = makeProject({
    'default.nix': '{ pkgs ? import <nixpkgs> {} }:\n{\n  pkg = import ./pkg.nix;\n  mod = import ./modules/foo;\n}\n',
    'pkg.nix': '{ }:\n{ }\n',
    'modules/foo/default.nix': '{ }:\n{ }\n',
    'flake.nix': '{ inputs }:\n{\n  outputs = { self }: { packages.default = import ./default.nix; };\n}\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.deepEqual(doc.stats.languages, { nix: 4 })

  const defaultEdges = doc.edges.filter(e => e.from === 'default.nix')
  assert.deepEqual(defaultEdges.map(e => [e.line, e.to]).sort(), [
    [3, 'pkg.nix'],
    [4, 'modules/foo/default.nix'],
  ])
  const flakeEdges = doc.edges.filter(e => e.from === 'flake.nix')
  assert.deepEqual(flakeEdges.map(e => [e.line, e.to]), [[3, 'default.nix']])
})

test('VB.NET：命名空间后缀解析与 Inherits 依赖', async () => {
  const dir = makeProject({
    'src/Demo/Core/Widget.vb': 'Namespace Demo.Core\n    Public Class Widget\n    End Class\nEnd Namespace\n',
    'src/Demo/Base.vb': 'Namespace Demo\n    Public Class Base\n    End Class\nEnd Namespace\n',
    'src/App.vb': [
      'Imports Demo.Core.Widget',
      'Public Class App',
      '    Inherits Demo.Base',
      'End Class',
    ].join('\n'),
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.deepEqual(doc.stats.languages, { vbnet: 3 })

  const edges = doc.edges.filter(e => e.from === 'src/App.vb')
  assert.deepEqual(edges.map(e => [e.line, e.to]).sort(), [
    [1, 'src/Demo/Core/Widget.vb'],
    [3, 'src/Demo/Base.vb'],
  ])
})

test('Tcl：source 相对路径、项目根与脚本目录解析', async () => {
  const dir = makeProject({
    'lib/util.tcl': 'proc util_help {} {}\n',
    'scripts/init.tcl': 'source ./lib/util.tcl\nproc init {} {}\n',
    'app/main.tcl': 'source ./lib/util.tcl\nsource scripts/init.tcl\nnamespace eval ::App { proc run {} {} }\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.deepEqual(doc.stats.languages, { tcl: 3 })

  const initEdges = doc.edges.filter(e => e.from === 'scripts/init.tcl')
  assert.deepEqual(initEdges.map(e => [e.line, e.to]), [[1, 'lib/util.tcl']])
  const mainEdges = doc.edges.filter(e => e.from === 'app/main.tcl')
  assert.deepEqual(mainEdges.map(e => [e.line, e.to]).sort(), [
    [1, 'lib/util.tcl'],
    [2, 'scripts/init.tcl'],
  ])
})

test('F#：open 命名空间与父命名空间.模块名解析', async () => {
  const dir = makeProject({
    'src/Core/Math.fs': 'namespace Demo.Core\n\nmodule Math =\n    let add x y = x + y\n',
    'src/Core/Types.fs': 'namespace Demo.Core\n\ntype Point(x: int) =\n    member this.X = x\n',
    'src/App.fs': 'namespace Demo.App\n\nopen Demo.Core\nopen Demo.Core.Math\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.deepEqual(doc.stats.languages, { fsharp: 3 })

  const edges = doc.edges.filter(e => e.from === 'src/App.fs')
  assert.deepEqual(edges.map(e => [e.line, e.to]).sort(), [
    [3, 'src/Core/Math.fs'],
    [4, 'src/Core/Math.fs'],
  ])
})

test('索引确定性：目录枚举顺序不影响 files/edges 输出', async () => {
  const dir = makeProject({
    'c/x.js': 'export function x() {}\n',
    'b/index.ts': "import { a } from '../a/z'\nimport { y } from '../a/y'\n",
    'a/z.ts': 'export const a = 1\n',
    'a/y.ts': 'export const y = 2\n',
  })
  const base = makeFakeFs(dir)
  const reversed = {
    ...base,
    async listDir(target) {
      const entries = await base.listDir(target)
      return entries.reverse()
    },
  }
  const normal = await buildIndex(base, dir)
  const shuffled = await buildIndex(reversed, dir)
  assert.deepEqual(normal.files.map(f => f.path), ['a/y.ts', 'a/z.ts', 'b/index.ts', 'c/x.js'], '文件按路径排序')
  assert.deepEqual(shuffled.files.map(f => f.path), normal.files.map(f => f.path), '枚举顺序不影响文件列表')
  assert.deepEqual(shuffled.edges, normal.edges, '边按 from/行号/to 排序')
  assert.deepEqual(normal.edges.map(e => [e.from, e.line, e.to]), [
    ['b/index.ts', 1, 'a/z.ts'],
    ['b/index.ts', 2, 'a/y.ts'],
  ])
  assert.deepEqual(shuffled.modules, normal.modules, '模块树不受枚举顺序影响')
})

test('索引遍历：目录列举有界预取，结果与串行一致', async () => {
  const files = {}
  for (let i = 0; i < 12; i++) {
    files[`d${String(i).padStart(2, '0')}/f.ts`] = `export const v${i} = ${i}\n`
  }
  const dir = makeProject(files)
  const base = makeFakeFs(dir)
  let active = 0
  let peak = 0
  const slow = {
    ...base,
    async listDir(target) {
      active++
      peak = Math.max(peak, active)
      try {
        await new Promise(resolve => setTimeout(resolve, 3))
        return await base.listDir(target)
      } finally {
        active--
      }
    },
  }
  const serial = await buildIndex(base, dir)
  const prefetched = await buildIndex(slow, dir)
  assert.deepEqual(prefetched.files.map(f => f.path), serial.files.map(f => f.path), '预取不改变索引内容与顺序')
  assert.deepEqual(prefetched.edges, serial.edges)
  assert.ok(peak > 1, '兄弟目录应并发列举（预取生效）')
  assert.ok(peak <= 8, '预取并发不超过上限')
})

test('索引遍历：目录 displayPath 与 posix 拼接形态不一致时仍命中预取（Windows 回归）', async () => {
  // 回归 v0.355：walk 曾用 path.posix.join(父路径, 名字) 递归子目录，与
  // listDir 返回的原生 displayPath 不等（Windows 上 D:\x\d00 会拼成
  // D:\x/d00），pending 表永不命中 → 每行列举另起未受并发闸保护的现查
  // （peak 9 > 上限 8），预取结果被白白丢弃。这里用“目录 displayPath 带
  // 尾斜杠”跨平台复现同一 bug 类：posix.join 会剥掉尾斜杠，与 pending
  // 键（原始 displayPath）不等。
  const files = {}
  for (let i = 0; i < 12; i++) {
    files[`d${String(i).padStart(2, '0')}/f.ts`] = `export const v${i} = ${i}\n`
  }
  const dir = makeProject(files)
  const base = makeFakeFs(dir)
  const trailing = {
    ...base,
    async listDir(target) {
      const entries = await base.listDir(target)
      return entries.map(e => (e.type === 'directory'
        ? { ...e, target: { ...e.target, displayPath: `${e.target.displayPath}/` } }
        : e))
    },
  }
  let active = 0
  let peak = 0
  const slow = {
    ...trailing,
    async listDir(target) {
      active++
      peak = Math.max(peak, active)
      try {
        await new Promise(resolve => setTimeout(resolve, 3))
        return await trailing.listDir(target)
      } finally {
        active--
      }
    },
  }
  const serial = await buildIndex(base, dir)
  const prefetched = await buildIndex(slow, dir)
  assert.deepEqual(prefetched.files.map(f => f.path), serial.files.map(f => f.path), 'displayPath 形态差异下结果与串行一致')
  assert.deepEqual(prefetched.edges, serial.edges)
  assert.ok(peak > 1, '兄弟目录应并发列举（预取生效）')
  assert.ok(peak <= 8, '现查不应绕过并发闸（预取 pending 必须命中）')
})

test('Ada：with 单元名大小写不敏感，spec 优先、body 兜底', async () => {
  const dir = makeProject({
    'demo-utils.ads': 'package Demo.Utils is\n   procedure Hello;\nend Demo.Utils;\n',
    'demo-utils.adb': 'package body Demo.Utils is\n   procedure Hello is\n   begin\n      null;\n   end Hello;\nend Demo.Utils;\n',
    'solo.adb': 'package body Solo is\nend Solo;\n',
    'main.adb': [
      'with demo.utils;',
      'with Solo;',
      'with Ada.Text_IO;',
      'procedure Main is',
      'begin',
      '   null;',
      'end Main;',
    ].join('\n'),
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.deepEqual(doc.stats.languages, { ada: 4 })
  const edges = doc.edges.filter(edge => edge.from === 'main.adb')
  assert.deepEqual(edges.map(edge => [edge.line, edge.to]).sort(), [
    [1, 'demo-utils.ads'],
    [2, 'solo.adb'],
  ], 'spec 优先、仅有 body 时回退 body，外部 Ada.Text_IO 不建边')
})

test('Ada：点分子单元支持连字符与目录两种文件名约定', async () => {
  const dir = makeProject({
    'src/demo-utils.ads': 'package Demo.Utils is\nend Demo.Utils;\n',
    'src/demo/io.ads': 'package Demo.IO is\nend Demo.IO;\n',
    'app.adb': 'with Demo.Utils;\nwith Demo.IO;\nprocedure App is\nbegin\n   null;\nend App;\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  const edges = doc.edges.filter(edge => edge.from === 'app.adb')
  assert.deepEqual(edges.map(edge => [edge.line, edge.to]).sort(), [
    [1, 'src/demo-utils.ads'],
    [2, 'src/demo/io.ads'],
  ])
})

test('Verilog/SystemVerilog：include 根与包名解析，`.v` 按内容区分 Coq', async () => {
  const dir = makeProject({
    'rtl/pkg/fifo_pkg.sv': 'package fifo_pkg;\n  typedef logic [7:0] byte_t;\nendpackage\n',
    'rtl/include/defs.svh': '`define WIDTH 8\n',
    'rtl/fifo.sv': [
      '`include "defs.svh"',
      'import fifo_pkg::*;',
      'module fifo(input logic clk);',
      'endmodule',
    ].join('\n'),
    'proof/list.v': 'Require Import Coq.Lists.List.\nTheorem foo : True.\nProof. trivial. Qed.\n',
    'legacy.v': 'module legacy(input clk);\nendmodule\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.deepEqual(doc.stats.languages, { coq: 1, systemverilog: 3, verilog: 1 })

  const fifo = doc.files.find(file => file.path === 'rtl/fifo.sv')
  assert.equal(fifo.lang, 'systemverilog')
  assert.deepEqual(fifo.symbols.map(symbol => symbol.name), ['fifo'])

  const proof = doc.files.find(file => file.path === 'proof/list.v')
  assert.equal(proof.lang, 'coq', 'Coq 源码不被标成 Verilog')
  assert.deepEqual(proof.symbols, [])

  const edges = doc.edges.filter(edge => edge.from === 'rtl/fifo.sv')
  assert.deepEqual(edges.map(edge => [edge.line, edge.to]).sort(), [
    [1, 'rtl/include/defs.svh'],
    [2, 'rtl/pkg/fifo_pkg.sv'],
  ], 'quote include 经 include 根命中，import 经包名映射')
})

test('Objective-C：.h 按内容改判、.m 的 MATLAB 识别与 #import 边', async () => {
  const dir = makeProject({
    'App/Widget.h': [
      '#import <Foundation/Foundation.h>',
      '@interface Widget : NSObject',
      '@property (nonatomic, copy) NSString *title;',
      '- (void)reload;',
      '@end',
    ].join('\n'),
    'App/Widget.m': '#import "Widget.h"\n@implementation Widget\n- (void)reload {}\n@end\n',
    'App/Helper.m': 'function y = helper(x)\n% comment\ny = x + 1;\nend\n',
    'App/Glue.mm': '#import "Widget.h"\n@implementation Glue\n@end\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.deepEqual(doc.stats.languages, { matlab: 1, objc: 3 })

  const header = doc.files.find(file => file.path === 'App/Widget.h')
  assert.equal(header.lang, 'objc', '含 @interface 的 .h 改判为 objc')
  assert.deepEqual(header.symbols.map(symbol => symbol.name).sort(), ['Widget', 'reload', 'title'])

  const matlab = doc.files.find(file => file.path === 'App/Helper.m')
  assert.equal(matlab.lang, 'matlab', 'MATLAB 写法的 .m 不被标成 Objective-C')
  assert.deepEqual(
    matlab.symbols.map(symbol => [symbol.name, symbol.kind, symbol.line, symbol.endLine]),
    [['helper', 'function', 1, 4]],
    'MATLAB 函数提取且不被 Objective-C 解析器吞掉',
  )

  const edges = doc.edges.filter(edge => edge.to === 'App/Widget.h')
  assert.deepEqual(edges.map(edge => [edge.from, edge.line]).sort(), [
    ['App/Glue.mm', 1],
    ['App/Widget.m', 1],
  ], 'Objective-C 与 Objective-C++ 的 #import 都建边，框架头不建')
})

test('Podfile/Cartfile：根与嵌套清单计入 cocoapods/carthage 技术栈', async () => {
  const dir = makeProject({
    'Podfile': "target 'App' do\n  pod 'AFNetworking'\nend\n",
    'ios/Podfile': "target 'Lib' do\n  pod 'SnapKit'\n  pod 'Firebase/Core'\nend\n",
    'Cartfile': 'github "Alamofire/Alamofire" ~> 5.8\n',
    'ios/Cartfile.private': 'github "Quick/Quick" ~> 6.0\n',
    'App/Widget.m': '@implementation Widget\n@end\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.equal(doc.stack.dependencyCounts.cocoapods, 3, '根 1 + 嵌套 2')
  assert.equal(doc.stack.dependencyCounts.carthage, 2, '根 1 + 嵌套私有清单 1')
  const techs = doc.stack.technologies.map(t => `${t.ecosystem}:${t.name}`)
  assert.ok(techs.includes('cocoapods:AFNetworking'))
  assert.ok(techs.includes('cocoapods:Firebase'))
  assert.ok(techs.includes('cocoapods:SnapKit'))
  assert.ok(techs.includes('carthage:Alamofire'))
})

test('podspec：根与嵌套清单聚合到 cocoapods 技术栈', async () => {
  const dir = makeProject({
    'DemoPod.podspec': [
      'Pod::Spec.new do |s|',
      "  s.name = 'DemoPod'",
      "  s.version = '1.2.3'",
      "  s.dependency 'SnapKit', '~> 5.0'",
      'end',
    ].join('\n'),
    'Sub/SubPod.podspec': [
      'Pod::Spec.new do |s|',
      "  s.dependency 'Firebase/Core'",
      'end',
    ].join('\n'),
    'Sub/JsonPod.podspec.json': JSON.stringify({ dependencies: { Alamofire: '~> 5.8' } }),
    'Demo.swift': 'struct Demo {}\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.equal(doc.stack.projectName, 'DemoPod')
  assert.equal(doc.stack.projectVersion, '1.2.3')
  assert.equal(doc.stack.dependencyCounts.cocoapods, 3, '根 1 + Ruby 嵌套 1 + JSON 嵌套 1')
  const techs = doc.stack.technologies.map(t => `${t.ecosystem}:${t.name}`)
  assert.ok(techs.includes('cocoapods:SnapKit'))
  assert.ok(techs.includes('cocoapods:Firebase'))
  assert.ok(techs.includes('cocoapods:Alamofire'), 'JSON podspec 依赖也进入技术栈')
})

test('JS 默认导入：同名/别名/barrel 解析与 export * 不转发 default', async () => {
  const dir = makeProject({
    'src/a.ts': 'export default function parse() { return 1 }\nexport function other() {}\n',
    'src/b.ts': "import parse from './a'\nexport const value = parse()\n",
    'src/c.ts': "import thing from './a'\nexport const value = thing()\n",
    'src/star.ts': "export * from './a'\n",
    'src/d.ts': "import parse from './star'\nexport const value = parse()\n",
    'src/default.ts': "export { default } from './a'\n",
    'src/e.ts': "import parse from './default'\nexport const value = parse()\n",
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  const edge = from => doc.edges.find(item => item.from === from)
  assert.deepEqual(edge('src/b.ts').symbols, ['parse'], '本地名与目标导出同名时解析为真实符号')
  assert.deepEqual(edge('src/c.ts').symbols, ['parse'], '别名默认导入解析到默认符号')
  assert.deepEqual(edge('src/c.ts').aliases, [{ from: 'parse', to: 'thing' }], '本地绑定名进入 aliases')
  assert.deepEqual(edge('src/d.ts').symbols, [], 'export * 不转发 default，标记丢弃')
  assert.deepEqual(edge('src/e.ts').symbols, ['default'], '具名 default 再导出经 barrel 保留导出名')
  assert.deepEqual(edge('src/e.ts').aliases, [{ from: 'default', to: 'parse' }], '本地名进入 aliases')
})
