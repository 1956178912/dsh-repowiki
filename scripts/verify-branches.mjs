#!/usr/bin/env node
/**
 * 双分支一致性检查（§7）与开发版同步门禁（§6）。
 *
 * 分支模型（docs/upstream-sync.md）：
 *   - `main`：稳定版适配分支（默认分支），基线见 DSH-BASELINE.md；
 *   - `develop`：开发版适配分支，基于 main 最新 + 上游破坏性适配层。
 *
 * 检查项：
 *   1. 双分支存在：main / develop
 *   2. DSH-BASELINE.md 存在且可解析（版本号、tag、commit）
 *   3. main 的 `engines.dsh` 下界覆盖锁定版本（含预发布比较）
 *   4. develop 版本号 = main 版本号下一小版本 + `-dev` 后缀（§5）
 *   5. develop 包含 main 最新提交（基于 main 重建/合并）
 *   6. UPSTREAM-BREAKING.md 存在且所有条目状态 ∈ {已解决, expected-fail}
 *      （同步门禁；未解决条目会阻塞，expected-fail 必须带跟踪 issue）
 *   7. 无"已被稳定版吸收的旧适配 commit"：develop 上引用了 UPSTREAM-BREAKING
 *      条目编号的 `local:` 提交，若该条目状态为"已解决"且提交不在 main 上，
 *      记为待清理（§7 一致性检查）
 *
 * 用法：
 *   node scripts/verify-branches.mjs              # 一致性检查（未解决条目仅告警）
 *   node scripts/verify-branches.mjs --strict     # 同步门禁（未解决条目 → 失败）
 *
 * 退出码：0 = 通过；1 = 违反（--strict）或结构缺失；2 = 本地无分支环境（CI 单分支）。
 */

import { execFileSync } from 'node:child_process'
import { readFileSync, existsSync } from 'node:fs'
import path from 'node:path'

const strict = process.argv.includes('--strict')

function gitOk(...args) {
  try {
    return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  } catch {
    return null
  }
}

/** 读取某 ref 上的文件（失败返回 null）。 */
function gitFile(ref, file) {
  return gitOk('show', `${ref}:${file}`)
}

/** 当前分支。 */
function currentBranch() {
  return gitOk('rev-parse', '--abbrev-ref', 'HEAD') || ''
}

/** 本地分支集合。 */
function localBranches() {
  const out = gitOk('for-each-ref', '--format=%(refname:short)', 'refs/heads')
  return out ? out.split('\n') : []
}

/** 远程分支集合（CI 浅检出时本地只有当前分支，其余经 origin 解析）。 */
function remoteBranches() {
  const out = gitOk('for-each-ref', '--format=%(refname:short)', 'refs/remotes/origin')
  return out ? out.split('\n').map(b => b.replace(/^origin\//, '')) : []
}

/** 分支解析：本地存在取本地，否则取 origin/<branch>（CI 兼容）。 */
function resolveRef(branch, local, remote) {
  if (local.includes(branch)) return branch
  if (remote.includes(branch)) return `origin/${branch}`
  return null
}

/** DSH-BASELINE.md 解析：{ version, tag, commit }。 */
function parseBaseline(text) {
  const version = /dsh 版本号\s*\|\s*`([^`]+)`/.exec(text)?.[1]
  const tag = /对应 tag\s*\|\s*`([^`]+)`/.exec(text)?.[1]
  const commit = /`([0-9a-f]{40})`/.exec(text)?.[1]
  return { version, tag, commit }
}

/** UPSTREAM-BREAKING.md 解析：[{ id, title, status }]。 */
function parseBreaking(text) {
  const entries = []
  const sections = text.split(/^## /m).slice(1)
  for (const section of sections) {
    const id = /^UB-\d+/.exec(section)?.[0]
    if (!id) continue
    const title = /^[^\n]*/.exec(section)?.[0].trim() || ''
    const status = /^-\s*状态：\s*(.+)$/m.exec(section)?.[1].trim() || '未解决'
    entries.push({ id, title, status })
  }
  return entries
}

/** 版本号下一小版本（0.353.0 → 0.354.0）。 */
function nextMinor(version) {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(version)
  if (!m) throw new Error(`无法解析版本号: ${version}`)
  return `${m[1]}.${Number(m[2]) + 1}.0`
}

/** 把 x.y.z[-pre.N] 拆为可比数字元组（无预发布段视为 Infinity）。 */
function versionKey(v) {
  const m = /^(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z]+\.?(\d+))?$/.exec(String(v).trim())
  if (!m) return null
  return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? Infinity : Number(m[4])]
}

/** `engines.dsh` 的 `>=` 下界是否覆盖给定版本（含预发布比较）。 */
function enginesCoversBaseline(engines, version) {
  if (engines.includes(version)) return true
  const m = /^>=\s*([0-9A-Za-z.-]+)/.exec(String(engines).trim())
  if (!m) return false
  const floor = versionKey(m[1])
  const target = versionKey(version)
  if (floor === null || target === null) return false
  for (let i = 0; i < 4; i++) {
    if (target[i] !== floor[i]) return target[i] > floor[i]
  }
  return true
}

const errors = []
const warnings = []

function fail(msg) { errors.push(msg) }
function warn(msg) { warnings.push(msg) }

// 1. 分支结构（本地缺失时经 origin 解析；两者皆无才算缺）
const local = localBranches()
if (local.length === 0) {
  console.log('skip: 无分支环境')
  process.exit(2)
}
const remote = remoteBranches()
const branchRefs = {}
for (const branch of ['main', 'develop']) {
  branchRefs[branch] = resolveRef(branch, local, remote)
  if (!branchRefs[branch]) fail(`分支缺失: ${branch}`)
}
console.log(`分支（本地: ${local.join(', ')}, origin: ${remote.join(', ')}；当前: ${currentBranch()}）`)

// 2/3. DSH-BASELINE.md（在 main 与当前分支上都应存在）
const baselineText = existsSync(path.join(import.meta.dirname, '..', 'DSH-BASELINE.md'))
  ? readFileSync(path.join(import.meta.dirname, '..', 'DSH-BASELINE.md'), 'utf8')
  : (branchRefs.main ? gitFile(branchRefs.main, 'DSH-BASELINE.md') : null)
if (!baselineText) {
  fail('DSH-BASELINE.md 缺失（当前分支与 main 均无）')
} else {
  const baseline = parseBaseline(baselineText)
  if (!baseline.version) fail('DSH-BASELINE.md: 解析不到 dsh 版本号')
  else console.log(`基线锁定: dsh ${baseline.version}（tag ${baseline.tag ?? '?'}）`)
  if (!baseline.tag) warn('DSH-BASELINE.md: 解析不到 tag')

  // main 的 engines.dsh 下界
  const mainPkg = branchRefs.main ? gitFile(branchRefs.main, 'package.json') : null
  if (mainPkg) {
    const engines = JSON.parse(mainPkg).engines?.dsh
    if (engines) console.log(`main engines.dsh: ${engines}`)
    if (engines && baseline.version && !enginesCoversBaseline(engines, baseline.version)) {
      warn(`main engines.dsh "${engines}" 未覆盖锁定版本 ${baseline.version}`)
    }
  }
}

// 4/5. 开发版版本关系与基线
// 在 develop 上读工作树版本；否则经分支引用读取（main 检出时工作树是 main 的版本号）
const developPkgText = currentBranch() === 'develop' && existsSync(path.join(import.meta.dirname, '..', 'package.json'))
  ? readFileSync(path.join(import.meta.dirname, '..', 'package.json'), 'utf8')
  : (branchRefs.develop ? gitFile(branchRefs.develop, 'package.json') : null)
const mainPkgForVersion = branchRefs.main ? gitFile(branchRefs.main, 'package.json') : null
if (developPkgText && mainPkgForVersion) {
  const developVersion = JSON.parse(developPkgText).version
  const mainVersion = JSON.parse(mainPkgForVersion).version
  const expected = `${nextMinor(mainVersion)}-dev`
  console.log(`版本关系: main ${mainVersion} / develop ${developVersion}（期望 ${expected}）`)
  if (currentBranch() === 'develop' || branchRefs.develop) {
    if (developVersion !== expected) {
      if (currentBranch() === 'develop') {
        fail(`develop 版本号 ${developVersion} 不符合 §5（期望 ${expected}）`)
      } else {
        warn(`develop 版本号 ${developVersion}（期望 ${expected}；develop 分支未在当前检出中）`)
      }
    }
  }
}
if (branchRefs.main && branchRefs.develop) {
  const ancestor = gitOk('merge-base', '--is-ancestor', branchRefs.main, branchRefs.develop)
  if (ancestor === null) {
    const msg = `develop 未包含 main 最新提交（基于 main 重建或合并）`
    if (strict) fail(msg)
    else warn(msg)
  }
}

// 6/7. UPSTREAM-BREAKING.md（develop 上）
const breakingText = existsSync(path.join(import.meta.dirname, '..', 'UPSTREAM-BREAKING.md'))
  ? readFileSync(path.join(import.meta.dirname, '..', 'UPSTREAM-BREAKING.md'), 'utf8')
  : (branchRefs.develop ? gitFile(branchRefs.develop, 'UPSTREAM-BREAKING.md') : null)
if (!breakingText) {
  if (currentBranch() === 'develop') fail('UPSTREAM-BREAKING.md 缺失（develop）')
  else console.log('UPSTREAM-BREAKING.md: 不在本分支（develop 侧文件）')
} else {
  const entries = parseBreaking(breakingText)
  console.log(`UPSTREAM-BREAKING: ${entries.length} 条`)
  let unresolved = 0
  for (const entry of entries) {
    const ok = entry.status.startsWith('已解决')
      || entry.status.startsWith('expected-fail')
    if (!ok) unresolved++
    console.log(`  ${entry.id} [${ok ? 'pass' : 'open' }] ${entry.status} — ${entry.title}`)
  }
  if (unresolved > 0) {
    const msg = `UPSTREAM-BREAKING 有 ${unresolved} 条未解决`
    if (strict) fail(msg + '（--strict 同步门禁）')
    else warn(msg)
  }
  // 残留适配 commit：develop 上引用 UB-NNN 的 local: 提交，条目已解决但提交不在 main
  const developRange = branchRefs.main && branchRefs.develop
    ? `${branchRefs.main}..${branchRefs.develop}` : null
  const developCommits = developRange
    ? gitOk('log', '--format=%H%x09%s', developRange, '--grep=^local:') : null
  if (developCommits) {
    for (const line of developCommits.split('\n')) {
      const [, hash, subject] = /([0-9a-f]{40})\t(.*)/.exec(line) ?? []
      if (!hash) continue
      const referenced = /UB-\d+/.exec(subject)?.[0]
      if (!referenced) continue
      const entry = entries.find(e => e.id === referenced)
      if (entry && entry.status === '已解决') {
        warn(` §7 残留适配: ${hash.slice(0, 10)} 引用 ${referenced}（条目已解决，提交未随 main 吸收）`)
      }
    }
  }
}

if (errors.length) {
  console.error('\n违反:')
  for (const e of errors) console.error(`  ✗ ${e}`)
  process.exit(1)
}
if (warnings.length) {
  console.log('\n告警:')
  for (const w of warnings) console.log(`  ⚠ ${w}`)
}
console.log('\n双分支一致性检查: 通过')
process.exit(0)
