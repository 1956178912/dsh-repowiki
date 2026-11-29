/**
 * 真实仓库检索基准（dev-only）：用本仓库的 index + 卡片/Wiki 语料，
 * 对比普通符号检索与零依赖混合检索的延迟与排序。
 * 用法：npm run bench:search
 */

import { makeFakeFs } from '../test/fake-fs.mjs'
import { resolveAssetRoot, readIndex, searchIndex } from '../src/assets.js'
import { readCardDocuments, readWikiDocuments } from '../src/knowledge.js'
import { rankSymbolsHybrid } from '../src/hybrid-search.js'

/** 一组覆盖标识符、英文短语与中文的查询。 */
const QUERIES = [
  'wiki',
  'render',
  'index',
  'card',
  'buildIndex',
  'symbol',
  '调用图',
]

const elapsed = (start) => Number(process.hrtime.bigint() - start) / 1e6

async function main() {
  const dir = process.cwd()
  const fs = makeFakeFs(dir)
  const { root } = await resolveAssetRoot(fs, dir)
  const index = await readIndex(fs, root)
  if (!index) throw new Error('No usable index; run repowiki-index first.')

  const [cards, wiki] = await Promise.all([
    readCardDocuments(fs, root, 'zh'),
    readWikiDocuments(fs, root, 'zh'),
  ])
  const docs = [
    ...cards.map(doc => ({ path: doc.path, title: doc.title, body: doc.body ?? '' })),
    ...wiki.map(doc => ({ path: doc.path, title: doc.title, body: doc.body ?? '' })),
  ]

  console.log(`index: schema v${index.schemaVersion}, ${index.files.length} files, ${index.stats.symbols} symbols`)
  console.log(`knowledge docs: ${docs.length}`)
  console.log('| query | plain (ms) | hybrid (ms) | results | reordered | top plain | top hybrid |')
  console.log('|---|---|---|---|---|---|---|')
  for (const query of QUERIES) {
    const startPlain = process.hrtime.bigint()
    const plain = searchIndex(index, { query, limit: 10 })
    const plainMs = elapsed(startPlain)
    const startHybrid = process.hrtime.bigint()
    const hybrid = rankSymbolsHybrid(index, query, docs, { limit: 10 })
    const hybridMs = elapsed(startHybrid)
    const topPlain = plain.matches[0]?.path ?? '—'
    const topHybrid = hybrid.matches[0]?.path ?? '—'
    const reordered = plain.matches.some((match, i) => match.path !== hybrid.matches[i]?.path)
    if (hybrid.total !== plain.total) {
      throw new Error(`recall drift for "${query}": ${plain.total} → ${hybrid.total}`)
    }
    console.log(`| ${query} | ${plainMs.toFixed(2)} | ${hybridMs.toFixed(2)} | ${hybrid.total} | ${reordered ? 'yes' : 'no'} | ${topPlain} | ${topHybrid} |`)
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
