/**
 * 技术栈解析器的守卫分支：podspec JSON 三态、Ruby podspec 缺元数据、
 * composer 坏清单与类型守卫、opam/godot/mix/pub 缺字段与未映射依赖。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { detectStack } from '../src/stack.js'

test('podspec.json：坏 JSON、数组与 null 都不产出依赖', () => {
  for (const bad of ['{"unclosed', '[]', 'null', '42']) {
    const info = detectStack({ 'X.podspec.json': bad })
    assert.equal(info.dependencyCounts.cocoapods, 0, `${bad} 计数为 0`)
    assert.equal(info.projectName, undefined)
    assert.equal(info.technologies.length, 0)
  }
})

test('podspec.json：完整规格的顶层与 subspec 依赖合并去重', () => {
  const json = JSON.stringify({
    name: 'JsonPod', version: '2.0.0',
    dependencies: { Alamofire: '5.0.0' },
    subspecs: [
      { dependencies: { Alamofire: '~> 5.6', Realm: '10.0' } },
      { dependencies: { SwiftyJSON: 3 } }, // constraint 非字符串不附版本
    ],
  })
  const info = detectStack({ 'JsonPod.podspec.json': json })
  assert.equal(info.projectName, 'JsonPod')
  assert.equal(info.projectVersion, '2.0.0')
  assert.equal(info.dependencyCounts.cocoapods, 3, 'Alamofire 重复跳过')
  const byName = Object.fromEntries(info.technologies.map(t => [t.name, t]))
  assert.equal(byName.Alamofire.version, '5.0.0', '取首次约束')
  assert.equal(byName.SwiftyJSON.version, undefined, '非字符串约束不附版本')
})

test('podspec.json：缺 name/version 且 dependencies 非对象仍产出依赖', () => {
  const json = JSON.stringify({ dependencies: 'not-an-object' })
  const info = detectStack({ 'Edge.podspec.json': json })
  assert.equal(info.projectName, undefined)
  assert.equal(info.projectVersion, undefined)
  assert.equal(info.dependencyCounts.cocoapods, 0, '非对象 dependencies 不产出')
  const withDeps = detectStack({
    'Edge.podspec.json': JSON.stringify({ subspecs: [{ dependencies: { SnapKit: '~> 5' } }] }),
  })
  assert.equal(withDeps.dependencyCounts.cocoapods, 1, 'subspec 仍被收集')
  assert.equal(withDeps.projectName, undefined, '无 name 不设项目名')
})

test('Ruby podspec：缺 name/version 只有依赖，且无版本约束的依赖不附 version', () => {
  const podspec = [
    'Pod::Spec.new do |s|',
    "  s.dependency 'Moya'",
    "  s.dependency 'SnapKit', '5.0.0'",
    'end',
  ].join('\n')
  const info = detectStack({ 'NoMeta.podspec': podspec })
  assert.equal(info.projectName, undefined)
  assert.equal(info.projectVersion, undefined)
  assert.equal(info.dependencyCounts.cocoapods, 2)
  const byName = Object.fromEntries(info.technologies.map(t => [t.name, t]))
  assert.equal(byName.Moya.version, undefined, '无第二参数不附版本')
  assert.equal(byName.SnapKit.version, '5.0.0')
})

test('composer.json：坏 JSON 与 null 不计数，空数组计 0 不产技术', () => {
  for (const bad of ['{broken', 'null']) {
    const info = detectStack({ 'composer.json': bad })
    assert.equal(info.projectName, undefined, `${bad} 不设项目名`)
    assert.equal(info.dependencyCounts.composer, undefined, `${bad} 直接 return 不计数`)
    assert.equal(info.technologies.length, 0)
  }
  // '[]' 可解析为对象但无 require：依赖计 0，仍不产技术
  const arr = detectStack({ 'composer.json': '[]' })
  assert.equal(arr.dependencyCounts.composer, 0)
  assert.equal(arr.technologies.length, 0)
})

test('composer.json：name 与版本值类型守卫、php 依赖跳过', () => {
  const json = JSON.stringify({
    name: 42, // 非字符串不设项目名
    require: { php: '^8.2', 'phpunit/phpunit': 10 }, // version 数字
  })
  const info = detectStack({ 'composer.json': json })
  assert.equal(info.projectName, undefined, '非字符串 name 不采用')
  assert.equal(info.dependencyCounts.composer, 2, 'php 计入依赖总数但跳过技术')
  const tech = info.technologies.find(t => t.name === 'PHPUnit')
  assert.ok(tech, 'PHPUnit 仍识别')
  assert.equal(tech.version, undefined, '非字符串约束不附版本')
})

test('opam：缺 name/version 字段且未映射依赖只计依赖不产技术', () => {
  const opam = [
    'opam-version: "2.0"',
    'depends: [',
    '  "unknown-ocaml-lib"',
    ']',
  ].join('\n')
  const info = detectStack({ 'pkg.opam': opam })
  assert.equal(info.dependencyCounts.ocaml, 1)
  assert.equal(info.technologies.length, 0, '未映射依赖不产技术')
  assert.equal(info.projectName, 'pkg', 'opam 无 name 字段时回退文件名')
})

test('project.godot：缺 config/features 时引擎版本不附', () => {
  const godot = [
    '[application]',
    'config/name="My Game"',
  ].join('\n')
  const info = detectStack({ 'project.godot': godot })
  assert.equal(info.projectName, 'My Game')
  const tech = info.technologies.find(t => t.name === 'Godot')
  assert.ok(tech)
  assert.equal(tech.version, undefined, '无 config/features 不附版本')
})

test('mix.exs 与 pubspec.yaml：未映射依赖只计依赖不产技术', () => {
  const mix = [
    'defp deps do',
    '  [{:unknown_elixir_lib, "~> 1.0"}]',
    'end',
  ].join('\n')
  const mixInfo = detectStack({ 'mix.exs': mix })
  assert.equal(mixInfo.dependencyCounts.mix, 1)
  assert.equal(mixInfo.technologies.length, 0, '未映射 mix 依赖不产技术')

  const pub = [
    'name: my_app',
    'dependencies:',
    '  unknown_flutter_pkg:',
    '  http: ^1.0',
  ].join('\n')
  const pubInfo = detectStack({ 'pubspec.yaml': pub })
  assert.equal(pubInfo.dependencyCounts.pub, 2)
  const names = pubInfo.technologies.map(t => t.name)
  assert.ok(names.includes('http'), '映射的 http 仍识别')
  assert.ok(!names.some(n => n.includes('unknown')))
})
