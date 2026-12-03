/**
 * repowiki-import 工具：从目录快照恢复知识库资产。
 *
 * 数据流：定位资产根 → 校验源目录非空 → 默认在目标资产已存在时拒绝
 * （overwrite=true 才覆盖）→ 把源目录内容原样复制回 .dsh-repowiki/。
 * 与 repowiki-export 对称：导出产生的目录快照可直接作为导入源。
 * 纯文件操作：无 LLM、无模型调用。
 */

import { resolveAssetRoot, readIndex } from './assets.js'
import {
  copyTree, dirHasContent, readSnapshotManifest, verifySnapshot, SNAPSHOT_MANIFEST,
} from './transfer.js'
import { cwdOf, toAbsPath, projectRelativePath } from './util.js'
import { withLock } from './lock.js'

/** 工具描述。 */
const DESCRIPTION = [
  'Import the .dsh-repowiki/ knowledge base of the current project from a directory',
  'snapshot (the output of repowiki-export: index.json, knowledge/, wiki/, plan file).',
  'Restores into .dsh-repowiki/ of the current project. The import is refused while',
  'existing assets are present unless overwrite=true, in which case the snapshot is',
  'merged in: files present in the snapshot overwrite their counterparts, and files',
  'that exist only in your assets are kept (import never deletes anything). Pure',
  'file copy with no model calls. When the snapshot contains the _snapshot.json',
  'manifest written by repowiki-export, every listed file is checked against its',
  'content digest before copying; a partial or corrupted snapshot is refused unless',
  'allowCorrupt=true. After import, index.json compatibility is verified and reported.',
].join(' ')

/**
 * 归一快照清单中的相对路径：统一正斜杠、去掉前导 `./`。
 * 绝对路径与向上越界的条目返回空串（丢弃），避免清单被篡改后把
 * 复制范围扩大到资产目录之外。
 * @param {*} value - 清单条目的 path 字段。
 * @returns {string} 可用的相对路径；不可用时为空串。
 */
function normalizeManifestPath(value) {
  return projectRelativePath(value) ?? ''
}

/**
 * 构造"前置拒绝"结果（零文件复制：source 缺失/为空、目标已有资产等）。
 * @param {string} root - 项目根。
 * @param {string} source - 快照源目录（绝对路径）。
 * @param {string} hint - 拒绝原因提示。
 * @param {number} [durationMs] - 已耗时。
 * @returns {object} 拒绝结果对象。
 */
function importRefusalResult(root, source, hint, durationMs = 0) {
  return {
    root, source, files: 0, dirs: 0, skipped: 0,
    snapshotManifest: false, snapshotVerified: false, snapshotChecked: 0,
    snapshotProblems: 0, snapshotCapped: false, snapshotUnlisted: 0, snapshotUnlistedPaths: [],
    indexOk: false, durationMs,
    hint,
  }
}

/**
 * 快照问题总数（无校验结果时按清单存在性计 1）。
 * @param {object|null} verification - verifySnapshot 结果。
 * @param {{exists:boolean}} snapshot - 清单读取结果。
 * @returns {number} 问题计数。
 */
function snapshotProblemCount(verification, snapshot) {
  return verification
    ? verification.mismatched + verification.missing + verification.unreadable
      + verification.invalid + (verification.partial ? 1 : 0)
    : (snapshot.exists ? 1 : 0)
}

/**
 * 快照校验失败的人类可读明细（各类问题计数与截断/部分导出标记）。
 * @param {object|null} verification - verifySnapshot 结果。
 * @param {string|undefined} manifestError - 清单读取/解析失败原因。
 * @returns {string} 明细字符串。
 */
function snapshotFailureDetail(verification, manifestError) {
  return verification
    ? [
      verification.mismatched > 0 ? `${verification.mismatched} mismatched` : '',
      verification.missing > 0 ? `${verification.missing} missing` : '',
      verification.unreadable > 0 ? `${verification.unreadable} unreadable` : '',
      verification.invalid > 0 ? `${verification.invalid} invalid` : '',
      verification.capped ? 'verification capped at 20,000 files' : '',
      verification.partial ? 'the export was partial' : '',
    ].filter(Boolean).join(', ')
    : (manifestError || 'manifest invalid')
}

/**
 * 校验失败的结果对象（清单存在但不允许放行）。
 * @param {string} root - 项目根。
 * @param {string} sourceAbs - 快照源绝对路径。
 * @param {object|null} verification - verifySnapshot 结果。
 * @param {number} problems - 问题总数。
 * @param {number} startedAt - 开始时间戳。
 * @param {string|undefined} manifestError - 清单读取/解析失败原因。
 * @returns {object} 校验失败结果。
 */
function snapshotVerificationResult(root, sourceAbs, verification, problems, startedAt, manifestError) {
  return {
    root, source: sourceAbs, files: 0, dirs: 0, skipped: 0,
    snapshotManifest: true,
    snapshotVerified: false,
    snapshotChecked: verification?.checked ?? 0,
    snapshotProblems: problems,
    snapshotCapped: verification?.capped ?? false,
    snapshotUnlisted: 0, snapshotUnlistedPaths: [],
    indexOk: false, durationMs: Date.now() - startedAt,
    hint: `Snapshot verification failed (${snapshotFailureDetail(verification, manifestError)}). Pass allowCorrupt=true to import anyway.`,
  }
}

/**
 * 清单登记的允许复制集合（只复制清单内路径；无清单或非法形态为 null）。
 * @param {{exists:boolean, value?:{files?:Array}}} snapshot - 清单读取结果。
 * @returns {Set<string>|null} 允许复制的相对路径集合。
 */
function snapshotOnlyFiles(snapshot) {
  return snapshot.exists && Array.isArray(snapshot.value?.files)
    ? new Set(snapshot.value.files.map(item => normalizeManifestPath(item?.path)).filter(Boolean))
    : null
}

/**
 * 复制完成后的最终结果（含快照校验计数与三种放行提示）。
 * @param {string} root - 项目根。
 * @param {string} sourceAbs - 快照源绝对路径。
 * @param {object} counts - copyTree 计数。
 * @param {{exists:boolean}} snapshot - 清单读取结果。
 * @param {object|null} verification - verifySnapshot 结果。
 * @param {number} problems - 问题总数。
 * @param {boolean} indexOk - 导入后索引可读性。
 * @param {number} startedAt - 开始时间戳。
 * @param {string|undefined} manifestError - 清单读取/解析失败原因。
 * @returns {object} 导入结果。
 */
function importCountsResult(root, sourceAbs, counts, snapshot, verification, problems, indexOk, startedAt, manifestError) {
  return {
    root,
    source: sourceAbs,
    files: counts.files,
    dirs: counts.dirs,
    skipped: counts.skipped,
    failed: counts.failed,
    aborted: counts.aborted,
    snapshotManifest: snapshot.exists,
    snapshotVerified: verification?.verified === true,
    snapshotChecked: verification?.checked ?? 0,
    snapshotProblems: problems,
    snapshotCapped: verification?.capped ?? false,
    snapshotUnlisted: counts.unlisted,
    snapshotUnlistedPaths: counts.unlistedPaths,
    indexOk,
    ...(counts.aborted ? { hint: 'Cancelled: the import may be partial. Re-run repowiki-import to complete it.' } : {}),
    ...(snapshot.exists && !verification ? { hint: `Snapshot manifest is invalid (${manifestError}); imported because allowCorrupt=true.` } : {}),
    ...(snapshot.exists && verification && !verification.verified
      ? { hint: `Snapshot verification failed; imported because allowCorrupt=true.` }
      : {}),
    durationMs: Date.now() - startedAt,
  }
}

/**
 * 取工具调用的项目根参数（缺省/空串回退到会话目录）。
 * @param {object} args - 工具入参。
 * @param {PluginContext} ctx - 插件上下文。
 * @returns {string} 起始目录。
 */
function toolRootArg(args, ctx) {
  return typeof args.root === 'string' && args.root.trim() ? args.root : cwdOf(ctx)
}

/**
 * 读取并初步校验快照清单（存在且 JSON 合法时执行摘要校验）。
 * @param {FsService} fs - ctx.fs 服务。
 * @param {string} sourceAbs - 快照源绝对路径。
 * @returns {Promise<{snapshot:object, verification:object|null, manifestError:string|undefined}>}
 *   清单读取结果、校验结果与清单错误原因。
 */
async function readSnapshotForImport(fs, sourceAbs) {
  const snapshot = await readSnapshotManifest(fs, sourceAbs)
  let verification = null
  let manifestError = snapshot.error
  if (snapshot.exists && snapshot.value) {
    verification = await verifySnapshot(fs, sourceAbs, snapshot.value)
  } else if (snapshot.exists) {
    manifestError = manifestError || 'snapshot manifest is not valid JSON'
  }
  return { snapshot, verification, manifestError }
}

/**
 * 构造 repowiki-import 工具定义。
 * @param {PluginContext} ctx - 插件上下文（提供 ctx.fs）。
 * @returns {object} ToolDefinition。
 */
export function repowikiImportTool(ctx) {
  return {
    name: 'repowiki-import',
    description: DESCRIPTION,
    parameters: {
      root: {
        type: 'string',
        description: 'Optional project root to import into. Defaults to the current directory; the asset root is found by walking up for .dsh-repowiki.',
      },
      source: {
        type: 'string',
        description: 'Source directory of the snapshot (required). Relative paths resolve against the session directory.',
      },
      overwrite: {
        type: 'boolean',
        description: 'Overwrite an existing .dsh-repowiki/ in the project. Default false (the import is refused while existing assets are present).',
      },
      allowCorrupt: {
        type: 'boolean',
        description: 'Import even when the snapshot manifest reports mismatched/missing files or a partial export. Default false (integrity failures refuse the import).',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          root: { type: 'string' },
          source: { type: 'string' },
          files: { type: 'integer' },
          dirs: { type: 'integer' },
          skipped: { type: 'integer' },
          failed: { type: 'array', items: { type: 'object', additionalProperties: false, properties: { path: { type: 'string' }, reason: { type: 'string' } }, required: ['path', 'reason'] }, description: 'Bounded list (first 20) of items that could not be copied.' },
          aborted: { type: 'boolean', description: 'True when the caller cancelled; the import may be partial.' },
          snapshotManifest: { type: 'boolean', description: `True when ${SNAPSHOT_MANIFEST} was found in the source snapshot.` },
          snapshotVerified: { type: 'boolean', description: 'True when every listed file matched its digest and the snapshot was not partial.' },
          snapshotChecked: { type: 'integer', description: 'Number of snapshot files whose digest was compared.' },
          snapshotProblems: { type: 'integer', description: 'Mismatched + missing + unreadable + invalid entries reported by the manifest.' },
          snapshotCapped: { type: 'boolean', description: 'True when verification stopped at the 20,000-file cap.' },
          snapshotUnlisted: { type: 'integer', description: 'Text files present in the snapshot but absent from the manifest; they were not imported.' },
          snapshotUnlistedPaths: { type: 'array', items: { type: 'string' }, description: 'First 5 unlisted paths (bounded).' },
          indexOk: { type: 'boolean' },
          durationMs: { type: 'integer' },
          hint: { type: 'string', description: 'Present when the tool degrades instead of performing the action; explains the precondition or failure.' },
        },
        required: [
          'root', 'source', 'files', 'dirs', 'skipped', 'snapshotManifest',
          'snapshotVerified', 'snapshotChecked', 'snapshotProblems', 'snapshotCapped',
          'snapshotUnlisted', 'snapshotUnlistedPaths', 'indexOk', 'durationMs',
        ],
      },
      render: (_args, value) => [{
        type: 'text',
        text: [
          `Imported ${value.files} file(s) (${value.dirs} directories, ${value.skipped} skipped) from ${value.source} in ${value.durationMs}ms.`,
          value.snapshotManifest
            ? (value.snapshotVerified
              ? `Snapshot: verified ${value.snapshotChecked} file(s).`
              : `Warning: snapshot verification found ${value.snapshotProblems} problem(s)${value.snapshotCapped ? ' (check capped)' : ''}; imported anyway.`)
            : 'Snapshot: no manifest found; integrity was not verified (legacy or hand-made snapshot).',
          ...(value.snapshotUnlisted > 0
            ? [`Skipped ${value.snapshotUnlisted} unlisted file(s) not present in the manifest${value.snapshotUnlistedPaths.length > 0 ? `: ${value.snapshotUnlistedPaths.join(', ')}` : ''}.`]
            : []),
          ...(value.aborted ? ['Cancelled: the import may be partial.'] : []),
          ...(value.failed?.length ? [`Failed items (first ${value.failed.length}):`, ...value.failed.map(f => `- ${f.path}: ${f.reason}`)] : []),
          value.indexOk ? 'index.json is present and compatible.' : 'Warning: index.json is missing or its schema version is incompatible — run repowiki-index.',
        ].join('\n'),
      }],
    },
    timeoutMs: 120_000,
    async execute(args, exec) {
      const fs = ctx.fs
      if (!fs) throw new Error('repowiki-import requires the ctx.fs capability')
      const startedAt = Date.now()
      const startDir = toolRootArg(args, ctx)
      const { root, assetDir } = await resolveAssetRoot(fs, startDir)

      if (typeof args.source !== 'string' || !args.source.trim()) {
        return importRefusalResult(root, '', 'source is required: the snapshot directory to import from.')
      }
      const sourceAbs = toAbsPath(args.source, cwdOf(ctx))
      if (!(await dirHasContent(fs, sourceAbs))) {
        return importRefusalResult(root, sourceAbs, `Source ${sourceAbs} does not exist or is empty. Nothing to import.`)
      }
      // 写操作串行化（O5，ADR-0005）：校验、覆盖判定与复制整体进入临界区，
      // 避免“检查通过→另一路并发改动→复制”的 TOCTOU 交错
      return withLock(root, async () => {
        if (!args.overwrite && (await dirHasContent(fs, assetDir))) {
          return importRefusalResult(root, sourceAbs, `${assetDir} already holds assets. Pass overwrite=true to replace them.`)
        }
        // 快照清单校验：导出写入的 _snapshot.json 记录每个文件的指纹；
        // 损坏/缺失/部分导出默认拒绝，allowCorrupt=true 才继续。
        const { snapshot, verification, manifestError } = await readSnapshotForImport(fs, sourceAbs)
        const problems = snapshotProblemCount(verification, snapshot)
        const allowCorrupt = args.allowCorrupt === true
        if (snapshot.exists && (!verification || !verification.verified) && !allowCorrupt) {
          return snapshotVerificationResult(root, sourceAbs, verification, problems, startedAt, manifestError)
        }
        // 只复制清单登记过的文件：快照目录里混入的未登记文本文件会被
        // 跳过并计数，避免手工添加/被注入的内容随导入进入资产。
        const only = snapshotOnlyFiles(snapshot)
        const counts = await copyTree(fs, sourceAbs, assetDir, {
          signal: exec.signal,
          exclude: new Set([SNAPSHOT_MANIFEST]),
          ...(only ? { only } : {}),
        })
        // 导入后校验索引可读性（版本不兼容时提示重建而非失败）
        const indexOk = (await readIndex(fs, root)) !== null
        return importCountsResult(root, sourceAbs, counts, snapshot, verification, problems, indexOk, startedAt, manifestError)
      })
    },
    presentCall: (args) => ({
      card: 'generic',
      title: 'Import knowledge base snapshot',
      kind: 'execute',
      rawInput: { source: args.source ?? '(unset)', overwrite: args.overwrite ?? false },
    }),
  }
}
