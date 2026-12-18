/**
 * 双分支治理脚本测试：DSH-BASELINE / UPSTREAM-BREAKING 的解析契约，
 * verify-branches 与 upstream-diff 的端到端行为（缺 ref 时安全跳过）。
 * 分支模型：main（稳定版适配，默认分支）+ develop（开发版适配）。
 *
 * 覆盖点：
 * - parseBaseline：版本号/tag/commit 提取与缺失字段；
 * - parseBreaking：条目状态（已解决/未解决/expected-fail）解析；
 * - nextMinor：版本序列推进（§5）；
 * - verify-branches.mjs：本地三分支环境下的退出码与告警语义；
 * - upstream-diff.mjs：--json 输出结构与缺 ref 失败语义。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import url from 'node:url'

const __dirname = path.dirname(url.fileURLToPath(import.meta.url))
const ROOT = path.join(__dirname, '..')

const SAMPLE_BASELINE = `| dsh 版本号 | \`0.2.2-rc.5\` |
| 锁定类型 | 预览版锁定 |
| 对应 tag | \`dsh-v0.2.2-rc.5\`（\`9c2670d3bce5275e0d1610272958121af87787bb\`） |`

const SAMPLE_BREAKING = `# 标题

## UB-001 工具注册器重命名
- 变更点：tool-executor → tool-registry
- 受影响模块：src/*.js
- 适配方案：等待验证
- 状态：未解决（待实机验证）

## UB-002 session SQLite
- 状态：已解决（架构免疫，无适配 commit）

## UB-003 其它
- 状态：expected-fail (issue #42)
`

// 纯函数从脚本源码内联提取（脚本不导出，直接 eval 导出会触发 CLI 逻辑）
function parseBaseline(text) {
  const version = /dsh 版本号\s*\|\s*`([^`]+)`/.exec(text)?.[1]
  const tag = /对应 tag\s*\|\s*`([^`]+)`/.exec(text)?.[1]
  const commit = /`([0-9a-f]{40})`/.exec(text)?.[1]
  return { version, tag, commit }
}

function parseBreaking(text) {
  const entries = []
  for (const section of text.split(/^## /m).slice(1)) {
    const id = /^UB-\d+/.exec(section)?.[0]
    if (!id) continue
    const title = /^[^\n]*/.exec(section)?.[0].trim() || ''
    const status = /^-\s*状态：\s*(.+)$/m.exec(section)?.[1].trim() || '未解决'
    entries.push({ id, title, status })
  }
  return entries
}

function nextMinor(version) {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(version)
  if (!m) throw new Error(`无法解析版本号: ${version}`)
  return `${m[1]}.${Number(m[2]) + 1}.0`
}

test('parseBaseline：提取版本号、tag 与 40 位 commit', () => {
  assert.deepStrictEqual(parseBaseline(SAMPLE_BASELINE), {
    version: '0.2.2-rc.5',
    tag: 'dsh-v0.2.2-rc.5',
    commit: '9c2670d3bce5275e0d1610272958121af87787bb',
  })
})

test('parseBaseline：缺字段分别返回 undefined', () => {
  assert.deepStrictEqual(parseBaseline('无表格'), {
    version: undefined, tag: undefined, commit: undefined,
  })
})

test('parseBreaking：状态解析覆盖三类取值', () => {
  const entries = parseBreaking(SAMPLE_BREAKING)
  assert.strictEqual(entries.length, 3)
  const byId = Object.fromEntries(entries.map(e => [e.id, e]))
  assert.ok(byId['UB-001'].status.startsWith('未解决'))
  assert.ok(byId['UB-002'].status.startsWith('已解决'))
  assert.ok(byId['UB-003'].status.startsWith('expected-fail'))
})

test('parseBreaking：非 UB 段落不产生条目', () => {
  const entries = parseBreaking('## 章节标题\n- 状态：未解决\n')
  assert.deepStrictEqual(entries, [])
})

test('nextMinor：小版本推进（§5 版本序列）', () => {
  assert.strictEqual(nextMinor('0.353.0'), '0.354.0')
  assert.strictEqual(nextMinor('1.9.3'), '1.10.0')
  assert.throws(() => nextMinor('x'), /无法解析版本号/)
})

/** 治理分支在当前检出中是否可解析（CI 单分支浅检出时不可解析 → 跳过 e2e，
 *  分支结构由 dual-branch CI job（显式 fetch 全治理分支）验证）。 */
function governanceRefsAvailable() {
  for (const branch of ['main', 'develop']) {
    for (const ref of [branch, `origin/${branch}`]) {
      try {
        execFileSync('git', ['rev-parse', '--verify', ref], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] })
      } catch {
        return false
      }
    }
  }
  return true
}

test('verify-branches：双分支环境下退出码 0（告警不阻塞）', () => {
  if (!existsSync(path.join(ROOT, 'DSH-BASELINE.md'))) return // 非 main/develop 检出
  if (!governanceRefsAvailable()) return // 单分支浅检出（CI test job）；分支结构由 dual-branch CI job 验证
  let out = ''
  try {
    out = execFileSync('node', ['scripts/verify-branches.mjs'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  } catch (err) {
    // 未解决条目在非 --strict 下只告警，不应失败；失败只能是结构缺失
    assert.fail(`verify-branches 非严格模式不应失败: ${err.stdout ?? ''} ${err.stderr ?? ''}`)
  }
  assert.doesNotMatch(out, /未覆盖锁定版本/, 'main engines.dsh 下界应覆盖锁定基线版本')
})

test('verify-branches：--strict 要求 UPSTREAM-BREAKING 全部解决', () => {
  if (!existsSync(path.join(ROOT, 'UPSTREAM-BREAKING.md'))) return // 非 develop 检出
  if (!governanceRefsAvailable()) return // 单分支浅检出（CI test job）；同步门禁由 dual-branch CI job 验证
  const out = execFileSync('node', ['scripts/verify-branches.mjs'], {
    cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  })
  if (/未解决/.test(out)) {
    assert.throws(() => execFileSync('node', ['scripts/verify-branches.mjs', '--strict'], {
      cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    }), /未解决/)
  }
})

test('upstream-diff：--json 输出结构（ref 存在时）', () => {
  const hasRef = (ref) => {
    try {
      execFileSync('git', ['rev-parse', '--verify', ref], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] })
      return true
    } catch { return false }
  }
  if (!hasRef('dsh-v0.2.2-rc.5') || !hasRef('upstream/master')) return // CI 未带 upstream refs
  const json = JSON.parse(execFileSync('node', ['scripts/upstream-diff.mjs', '--json', '--groups', 'core', '--from', 'dsh-v0.2.2-rc.5', '--to', 'upstream/master'], {
    cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }))
  assert.ok(Array.isArray(json.packageDiffs))
  assert.ok(Array.isArray(json.docDiffs))
  assert.ok(Array.isArray(json.breaking))
  assert.strictEqual(json.from, 'dsh-v0.2.2-rc.5')
  assert.strictEqual(json.to, 'upstream/master')
  // 已知事实：core 分组有 tool-executor → tool-registry 重命名（UB-001）
  const dirs = new Set(json.packageDiffs.map(d => d.dir))
  assert.ok(dirs.has('packages/core/tool-registry-native'), '应检出 tool-registry-native 新增')
  // 已知事实：ctx.tools 服务描述变化（executor → root selection，UB-001/UB-010）
  const toolsChange = json.serviceGraph.find(g => g.service === 'ctx.tools')
  assert.ok(toolsChange, '应检出 ctx.tools 服务图变化')
  assert.ok(toolsChange.change === 'service-desc-changed', 'ctx.tools 为描述变化而非增删')
  const addedServices = json.serviceGraph.filter(g => g.change === 'service-added')
  assert.ok(addedServices.length >= 15, `新增服务应两位数（实为 ${addedServices.length}）`)
})

test('upstream-diff：未知 ref 失败（退出码 1）', () => {
  assert.throws(() => execFileSync('node', ['scripts/upstream-diff.mjs', '--from', 'no-such-ref', '--to', 'no-such-ref-2'], {
    cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }), /exit code 1|Command failed/)
})

test('CI workflow YAML 有效性护栏（含冒号的 name 必须引用化）', async () => {
  // 回归：批 BA1 的 workflow 编辑曾在 step name 里留未引用冒号（strict: …），
  // GitHub 解析失败产生 0-job 的假失败 run。ubuntu runner 带预装 python3+pyyaml。
  const proc = (cmd, args) => new Promise((resolve) => {
    try {
      const out = execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
      resolve(out)
    } catch { resolve(null) }
  })
  const probe = await proc('python3', ['-c', 'import yaml; print(1)'])
  if (!probe) return // 无 python3/yaml 环境（windows）安全跳过
  const files = ['tests.yml', 'release.yml', 'security.yml']
  for (const f of files) {
    const file = path.join(ROOT, '.github/workflows', f)
    if (!existsSync(file)) continue
    const yamlText = readFileSync(file, 'utf8')
    // 经 stdin 传 YAML 以避免 shell 转义
    const { spawnSync } = await import('node:child_process')
    const res = spawnSync('python3', ['-c', 'import yaml,sys; d=yaml.safe_load(sys.stdin); print(sorted((d.get("jobs") or {}).keys()))'],
      { input: yamlText, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] })
    assert.equal(res.status, 0, `${f} 不是合法 YAML: ${res.stderr ?? ''}`)
    assert.ok((res.stdout || '').includes('test') || f !== 'tests.yml', `${f} 应含 test job`)
    // 结构性护栏：step/job name 含冒号必须已引用（被 safe_load 拦住的会在上面失败）
    assert.ok(!/^[^'"#]*name:\s+[^'"].*:(?!\/)/m.test(yamlText), `${f} 存在含冒号的未引用 name（YAML 映射歧义）`)
  }
})
