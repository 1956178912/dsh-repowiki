// devOnly React 与宿主运行时版本的一致性守卫。
// 背景：client.js 运行时用宿主的 React（浏览器模块表），测试侧的
// react/react-dom devDependency 只为提供同一 API 面——若宿主升级到
// React 19 而 devDep 仍 18，测试与运行时行为可能分叉。0.3.0 起宿主把
// React 拆到 immediately row `dsh-client-ui-react`（lib/client.react*.js
// 内嵌 `exports.version`）；旧宿主（≤0.2.x）内嵌在 dsh-web-frontend bundle。
// 本测试从 app.asar 提取宿主 React 版本号比对；无 app.asar（CI）时跳过。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { findAsarPath, readAsarIndex, readAsarFile } from '../scripts/verify-host-tokens.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.join(__dirname, '..')

test('devOnly react 版本与宿主前端 bundle 内嵌版本一致', () => {
  const asar = findAsarPath()
  if (!asar) {
    console.log('跳过：本机未找到 app.asar（CI 正常）')
    return
  }
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
  // devDependency 形如 ^19.3.1，取其版本字面量
  const ours = String(pkg.devDependencies?.react ?? '').replace(/^[^\d]*/, '')
  assert.ok(/^\d+\.\d+\.\d+$/.test(ours), `devDependencies.react 应为可解析版本：${ours}`)

  const { base, files } = readAsarIndex(asar)
  // 0.3.0+：React 由 dsh-client-ui-react 的 chunk 提供；旧宿主回退 web-frontend bundle。
  const reactChunks = files.filter((f) =>
    /dsh-client-ui-react\/lib\/client\.react(?:-dom)?\.js$/.test(f.path))
  const bundles = reactChunks.length > 0
    ? reactChunks
    : files.filter((f) =>
      /dsh-web-frontend\/dist\/assets\/.*\.js$/.test(f.path)
      && /^(index|vendor)-/.test(path.basename(f.path)))
  assert.ok(bundles.length > 0, '应找到宿主 React chunk 或前端 index/vendor bundle')

  const versions = new Set()
  for (const f of bundles) {
    const t = readAsarFile(asar, f, base)
    for (const m of t.matchAll(/exports\.version\s*=\s*[`'"]([0-9]+\.[0-9]+\.[0-9]+)[`'"]/g)) versions.add(m[1])
    for (const m of t.matchAll(/["'`]((?:1[6-9])\.\d+\.\d+)["'`]/g)) versions.add(m[1])
  }
  assert.ok(versions.has(ours),
    `宿主 bundle 未发现我们的 react ${ours}（发现：${[...versions].slice(0, 10).join(', ')}）——` +
    '宿主已升级 React 主版本，需同步 devOnly devDependencies')
})
