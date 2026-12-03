/**
 * 索引器语言解析器契约 B 批（HCL / Clojure / Erlang / Java / Godot /
 * Ruby / Verilog / Rust）：同一手法——每语言构造"命中 + 未命中 + 守卫"
 * 三类 import，断言解析器对命中产出依赖边、对未命中与守卫路径保守
 * 返回 null（不建边、不抛错）。
 *
 * 覆盖目标包括各解析器循环耗尽后的 return null、Java static 导入的
 * 逐段回退、Godot 相对路径与 res:// 分支、Rust 的 crate 入口回退与
 * `mod` 未命中兜底。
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
  const dir = nodefs.mkdtempSync(path.join(os.tmpdir(), 'repowiki-rsvb-'))
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel)
    nodefs.mkdirSync(path.dirname(abs), { recursive: true })
    nodefs.writeFileSync(abs, content)
  }
  return dir
}

/** 收集 doc 的依赖边为 "from -> to" 字符串集合。 */
const edgeSet = doc => new Set(doc.edges.map(e => `${e.from} -> ${e.to}`))

test('HCL：module source 命中目录的 main.tf，未命中与 registry 来源不建边', async () => {
  const dir = makeProject({
    'main.tf': 'module "web" {\n  source = "./modules/web"\n}\n',
    'modules/web/main.tf': 'resource "x" "y" {}\n',
    'bad.tf': 'module "gone" {\n  source = "./gone"\n}\nmodule "ext" {\n  source = "hashicorp/null"\n}\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  // ./gone 目录不存在；hashicorp/null 是 registry 外部来源（守卫拒绝）
  assert.deepEqual([...edgeSet(doc)], ['main.tf -> modules/web/main.tf'])
})

test('Clojure：ns :require 命中 src 根，未命中按各扩展名兜底不建边', async () => {
  const dir = makeProject({
    'src/foo/bar.clj': '(ns foo.bar)\n(defn f [] 1)\n',
    'src/app.clj': "(ns app.core\n  (:require [foo.bar :as fb]\n            [gone.core :as g]))\n",
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  // gone.core 在 src 根与项目根下试 .clj/.cljc/.cljs 全部未命中
  assert.deepEqual([...edgeSet(doc)], ['src/app.clj -> src/foo/bar.clj'])
})

test('Erlang：include 命中同目录与 include 根，未命中不建边', async () => {
  const dir = makeProject({
    'include/hrl.hrl': '-define(HELLO, 1).\n',
    'src/app.erl': '-include("hrl.hrl").\n-include("gone.hrl").\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  // include/ 是 Erlang 标准 include 根；gone.hrl 不存在
  assert.deepEqual([...edgeSet(doc)], ['src/app.erl -> include/hrl.hrl'])
})

test('Java：static 导入逐段回退到类，外部类与缺失成员不建边', async () => {
  const dir = makeProject({
    'com/acme/Util.java': 'package com.acme;\npublic class Util {\n  public static int helper() { return 1; }\n}\n',
    'com/acme/Main.java': 'package com.acme;\nimport static com.acme.Util.helper;\nimport static com.acme.Missing.thing;\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  // Util.helper 未直接导入 → 按最后一段回退到 com.acme.Util 类；
  // com.acme.Missing 类不存在 → 不建边
  assert.deepEqual([...edgeSet(doc)], ['com/acme/Main.java -> com/acme/Util.java'])
})

test('Godot：preload 相对路径与 res:// 都以项目根解析，未命中不建边', async () => {
  const dir = makeProject({
    'player.gd': 'extends Node\n',
    'main.gd': 'const Player = preload("player.gd")\nconst R = preload("res://player.gd")\nconst Gone = preload("gone.gd")\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  // 相对路径与 res:// 归一后都解析到 player.gd；gone.gd 不存在
  assert.ok(edgeSet(doc).has('main.gd -> player.gd'))
  assert.ok(!edgeSet(doc).has('main.gd -> gone.gd'))
})

test('Ruby：require_relative 命中同目录，未命中按 .rb/index.rb 兜底不建边', async () => {
  const dir = makeProject({
    'app.rb': 'require_relative "dep"\nrequire_relative "gone"\n',
    'dep.rb': 'def hi; end\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.deepEqual([...edgeSet(doc)], ['app.rb -> dep.rb'])
})

test('Verilog：`include 命中相对路径与 include 根，未命中不建边', async () => {
  const dir = makeProject({
    'sub.v': 'module sub();\nendmodule\n',
    'top.v': '`include "sub.v"\n`include "gone.v"\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  assert.deepEqual([...edgeSet(doc)], ['top.v -> sub.v'])
})

test('Rust：mod 命中同目录文件与目录 mod.rs，未命中不建边', async () => {
  const dir = makeProject({
    'src/main.rs': 'mod util;\nmod gone;\nfn main() {}\n',
    'src/util.rs': 'pub fn hi() {}\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  // mod gone 在 src/gone.rs 与 src/gone/mod.rs 都不存在
  assert.deepEqual([...edgeSet(doc)], ['src/main.rs -> src/util.rs'])
})

test('Rust：根 crate 的 mod 按项目根解析（crate 根含根级 main.rs）', async () => {
  const dir = makeProject({
    'main.rs': 'mod util;\nfn main() {}\n',
    'util.rs': 'pub fn hi() {}\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  // 根级 main.rs 使 crate 根退化为 '.'，mod util 按根目录解析
  assert.deepEqual([...edgeSet(doc)], ['main.rs -> util.rs'])
})

test('Rust：具名 crate 无源码时按 crate 入口回退仍不建边', async () => {
  const dir = makeProject({
    'Cargo.toml': '[workspace]\nmembers = ["sub"]\n',
    'sub/Cargo.toml': '[package]\nname = "sub"\nversion = "0.1.0"\n',
    'src/main.rs': 'use sub;\nfn main() {}\n',
  })
  const doc = await buildIndex(makeFakeFs(dir), dir)
  // sub crate 只有清单没有源码：crate 入口四个候选全部未命中 → 不建边
  assert.deepEqual([...edgeSet(doc)], [])
})
