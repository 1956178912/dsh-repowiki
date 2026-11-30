/**
 * 文档一致性守卫：兼容矩阵声明的资产 schema 版本必须与代码常量一致。
 *
 * 背景：`docs/compatibility.md` 是用户核对“能否读取旧资产”的权威表，
 * 但版本号长期手工维护，曾在索引升到 v6、Wiki 清单升到 v3 后仍停留在
 * v5/v2。这里把文档中的版本数字与 `src/schema.js` 的常量绑定，升级
 * 常量却忘改文档时 CI 直接失败。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  CARD_SCHEMA_VERSION, INDEX_SCHEMA_VERSION, KNOWLEDGE_INDEX_SCHEMA_VERSION,
  MEMORY_SCHEMA_VERSION, WIKI_MANIFEST_SCHEMA_VERSION, SYMBOL_LANGUAGES,
  ARCH_BASELINE_SCHEMA_VERSION,
} from '../src/schema.js'
import { fenceLang } from '../src/prompts.js'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')

test('docs/compatibility.md 的资产版本与代码常量一致', () => {
  const doc = readFileSync(path.join(ROOT, 'docs/compatibility.md'), 'utf8')
  assert.match(doc, new RegExp(`\\| \`index\\.json\` \\| schemaVersion ${INDEX_SCHEMA_VERSION} \\|`),
    `兼容矩阵应声明索引 schemaVersion ${INDEX_SCHEMA_VERSION}`)
  assert.match(doc, new RegExp(`\\| \`knowledge/<locale>/_index\\.json\` \\| ${KNOWLEDGE_INDEX_SCHEMA_VERSION}`),
    `兼容矩阵应声明知识清单版本 ${KNOWLEDGE_INDEX_SCHEMA_VERSION}`)
  assert.match(doc, new RegExp(`\\| \`wiki/<locale>/_index\\.json\` \\| ${WIKI_MANIFEST_SCHEMA_VERSION}`),
    `兼容矩阵应声明 Wiki 清单版本 ${WIKI_MANIFEST_SCHEMA_VERSION}`)
  assert.match(doc, new RegExp(`\\| 卡片 frontmatter \\| ${CARD_SCHEMA_VERSION} \\|`),
    `兼容矩阵应声明卡片版本 ${CARD_SCHEMA_VERSION}`)
  assert.match(doc, new RegExp(`\\| 记忆 frontmatter \\| ${MEMORY_SCHEMA_VERSION} \\|`),
    `兼容矩阵应声明记忆版本 ${MEMORY_SCHEMA_VERSION}`)
  assert.match(doc, new RegExp(`\\| \`arch-baseline\\.json\` \\| ${ARCH_BASELINE_SCHEMA_VERSION} \\|`),
    `兼容矩阵应声明架构基线版本 ${ARCH_BASELINE_SCHEMA_VERSION}`)
})

test('每种符号语言都有提示词围栏与面板标签', () => {
  const clientSource = readFileSync(path.join(ROOT, 'client.js'), 'utf8')
  for (const lang of SYMBOL_LANGUAGES) {
    assert.notEqual(fenceLang(lang), '', `src/prompts.js 缺少 ${lang} 的围栏语言`)
    assert.match(clientSource, new RegExp(`\\n  ${lang}: '[^']+'`),
      `client.js 的 LANGUAGE_LABELS 缺少 ${lang}`)
  }
})

test('README 声明的语言数与 SYMBOL_LANGUAGES 一致', () => {
  // 历史漂移：Astro（v0.276）/GDScript（v0.277）并入 SYMBOL_LANGUAGES 后，
  // 两份 README 的 "45-language/45 语言" 双边一致地错，没有守卫
  const n = SYMBOL_LANGUAGES.size
  const en = readFileSync(path.join(ROOT, 'README.md'), 'utf8')
  const zh = readFileSync(path.join(ROOT, 'README.zh-CN.md'), 'utf8')
  assert.match(en, new RegExp(`${n}-language indexing`),
    `README.md stage 段应声明 ${n} 种语言（SYMBOL_LANGUAGES.size）`)
  assert.match(en, new RegExp(`symbol extraction \\(${n} languages`),
    `README.md 目录树应声明 ${n} 种语言`)
  assert.match(zh, new RegExp(`零依赖符号索引、${n} 语言`),
    `README.zh-CN.md stage 段应声明 ${n} 种语言`)
  assert.match(zh, new RegExp(`符号提取（${n} 语言`),
    `README.zh-CN.md 目录树应声明 ${n} 种语言`)
})

test('README 的测试用例数不写死，指向命令输出', () => {
  // 测试数随每次提交变化，写死必然腐烂（曾停在 535 而实际 971）；
  // 目录树行只允许引导到 npm test
  const enLine = readFileSync(path.join(ROOT, 'README.md'), 'utf8')
    .split('\n').find(l => l.startsWith('test/'))
  const zhLine = readFileSync(path.join(ROOT, 'README.zh-CN.md'), 'utf8')
    .split('\n').find(l => l.startsWith('test/'))
  assert.ok(enLine && zhLine, '两份 README 都应有 test/ 目录树行')
  assert.match(enLine, /npm test/, 'README.md 的 test/ 行应指向 npm test')
  assert.match(zhLine, /npm test/, 'README.zh-CN.md 的 test/ 行应指向 npm test')
  assert.doesNotMatch(enLine, /\d+ cases/, 'README.md 不得写死用例数')
  assert.doesNotMatch(zhLine, /\d+ 用例/, 'README.zh-CN.md 不得写死用例数')
})

test('docs/runbook.md 不写死索引 schema 版本号', () => {
  // runbook 是故障排查入口，版本号曾长期停留在"写 v6"而代码已到 v9；
  // 版本口径以 compatibility.md（由常量守卫）为唯一活表
  const doc = readFileSync(path.join(ROOT, 'docs/runbook.md'), 'utf8')
  assert.doesNotMatch(doc, /重建后写 v\d/,
    'runbook 不得写死 schema 版本，应指向 compatibility.md 与 INDEX_COMPATIBLE_VERSIONS')
  assert.match(doc, /compatibility\.md/,
    'runbook 应引导到 docs/compatibility.md 的权威兼容表')
})
