/**
 * repowiki-export 的 render 分支矩阵（输出字段四条件展开）。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { repowikiExportTool } from '../src/tool-export.js'

const render = (value) => repowikiExportTool({}).output.render({}, value).map(part => part.text).join('\n')

const base = {
  root: '/p', assetDir: '/p/.dsh-repowiki', target: '/tmp/snap', files: 3, dirs: 1,
  skipped: 2, snapshot: '', snapshotFiles: 0, durationMs: 12,
}

test('render：快照清单写入时附加清单行', () => {
  const text = render({ ...base, snapshot: '/tmp/snap/snapshot.json', snapshotFiles: 3 })
  assert.match(text, /Exported 3 file\(s\) \(1 directories, 2 skipped\)/)
  assert.match(text, /Snapshot manifest: \/tmp\/snap\/snapshot\.json \(3 file\(s\)\)\./)
  assert.ok(!text.includes('Warning'))
  assert.ok(!text.includes('Cancelled'))
  assert.ok(!text.includes('Failed'))
})

test('render：清单写失败时附加告警行', () => {
  const text = render({ ...base, snapshotError: 'write EACCES' })
  assert.match(text, /Warning: snapshot manifest not written: write EACCES/)
  assert.ok(!text.includes('Snapshot manifest:'))
})

test('render：aborted 标记行程部分快照提示', () => {
  const text = render({ ...base, aborted: true })
  assert.match(text, /Cancelled: the snapshot may be partial\./)
})

test('render：失败条目列表（前 20 截断于调用方，此处全列）', () => {
  const text = render({
    ...base,
    failed: [{ path: 'a.json', reason: 'EACCES' }, { path: 'b.json', reason: 'ENOENT' }],
  })
  assert.match(text, /Failed items \(first 2\):/)
  assert.match(text, /- a\.json: EACCES/)
  assert.match(text, /- b\.json: ENOENT/)
})

test('render：无快照/无错误/未取消/无失败时只有首行', () => {
  const text = render({ ...base })
  const lines = text.split('\n')
  assert.equal(lines.length, 1)
  assert.match(lines[0], /^Exported 3 file\(s\)/)
})
