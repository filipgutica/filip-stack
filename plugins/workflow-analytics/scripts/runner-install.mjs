// The one install function behind client and hub setup. It owns the setup receipt, keeps one
// previous runner for --rollback, and refuses every setup run while the install is held.
import { createHash, randomUUID } from 'node:crypto'
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, renameSync, rmdirSync, rmSync, symlinkSync } from 'node:fs'
import { basename, dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readJson, writeAtomic, writeJson } from './client-files.mjs'
import { collectorRelease } from './dream-wire-schema.mjs'
import { requirePrivateDirectory } from './hub-gate.mjs'

const pluginRoot = fileURLToPath(new URL('..', import.meta.url))
const runnerDir = /^\.runner-[a-zA-Z0-9]+$/u

/** The stamped plugin version of a bundle folder, or `unknown`. */
export const bundleRelease = (dir) => {
  const version = readJson(join(dir, '.claude-plugin/plugin.json'))?.version
  return collectorRelease(version) ? version : 'unknown'
}

/** A SHA-256 over the relative path and bytes of every file under the named parts of a folder. */
export const treeHash = ({ dir, parts }) => {
  const hash = createHash('sha256')
  for (const part of parts) {
    if (!existsSync(join(dir, part))) continue
    const files = readdirSync(join(dir, part), { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile()).map((entry) => relative(dir, join(entry.parentPath, entry.name))).sort()
    for (const file of files) hash.update(file).update('\0').update(readFileSync(join(dir, file))).update('\0')
  }
  return hash.digest('hex')
}

const readText = (path) => {
  try {
    return readFileSync(path, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
}

const receiptPath = (root) => join(root, 'setup.json')

// The runner folder the `runner` link names, or null before the first install.
const linkedRunner = (root) => {
  const link = lstatSync(join(root, 'runner'), { throwIfNoEntry: false })
  if (!link) return null
  if (!link.isSymbolicLink()) throw new Error('runner must be a symbolic link')
  const runner = readlinkSync(join(root, 'runner'))
  if (!runnerDir.test(runner)) throw new Error('runner must point to a runner folder in the root')
  return runner
}

// A runner from a release before the receipt existed is adopted as the current one, so the first
// upgrade keeps it for --rollback. Its unit texts were not recorded.
const adoptRunner = ({ root, runner, parts }) => {
  const dir = join(root, runner)
  return existsSync(dir) ? { runner, release: bundleRelease(dir), tree: treeHash({ dir, parts }), units: null } : null
}

const pointRunner = ({ root, runner }) => {
  const next = join(root, `.runner-link-${randomUUID()}`)
  symlinkSync(runner, next)
  renameSync(next, join(root, 'runner'))
}

const stageRunner = ({ root, parts }) => {
  const staging = mkdtempSync(join(root, '.runner-'))
  try {
    for (const part of parts) {
      if (existsSync(join(pluginRoot, part))) cpSync(join(pluginRoot, part), join(staging, part), { recursive: true })
    }
  } catch (error) {
    rmSync(staging, { recursive: true, force: true })
    throw error
  }
  return basename(staging)
}

// Keeps only the current and the previous runner folders, which also clears interrupted stagings.
const pruneRunners = ({ root, keep }) => {
  for (const name of readdirSync(root)) {
    if ((runnerDir.test(name) && !keep.includes(name)) || name.startsWith('.runner-link-')) rmSync(join(root, name), { recursive: true, force: true })
  }
}

const writeFiles = (texts) => {
  for (const [path, text] of Object.entries(texts)) {
    if (readText(path) === text) continue
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    writeAtomic({ path, text })
  }
}

// The receipt marks a change applied only after activation succeeds, so an interrupted run retries it.
const commit = async ({ root, receipt, activate }) => {
  writeJson(receiptPath(root), { ...receipt, pending: true })
  await activate({ action: 'apply' })
  writeJson(receiptPath(root), { ...receipt, pending: false })
}

const rollback = async ({ root, receipt, dryRun, activate }) => {
  const { current, previous } = receipt ?? {}
  if (!previous || !existsSync(join(root, previous.runner))) throw new Error('no previous runner to roll back to')
  const result = { status: 'held', release: previous.release, replaced: current.release }
  if (dryRun) return { ...result, status: 'dry-run', action: 'rollback' }
  pointRunner({ root, runner: previous.runner })
  if (previous.units) writeFiles(previous.units)
  await commit({ root, activate, receipt: { version: 1, held: true, current: { ...previous, units: previous.units ?? current.units }, previous: current } })
  return result
}

const remove = async ({ root, receipt, units, files, dryRun, activate }) => {
  const paths = [...new Set([...Object.keys(units), ...Object.keys(receipt?.current?.units ?? {}), ...Object.keys(files)])]
  if (dryRun) return { status: 'dry-run', action: 'remove', paths }
  if (!existsSync(root)) return { status: 'not-configured' }
  await activate({ action: 'stop' })
  for (const path of paths) rmSync(path, { force: true })
  rmSync(join(root, 'runner'), { force: true })
  pruneRunners({ root, keep: [] })
  rmSync(receiptPath(root), { force: true })
  await activate({ action: 'reload' })
  const kept = readdirSync(root).sort()
  if (!kept.length) rmdirSync(root)
  return { status: 'removed', kept }
}

// What an apply run would change: a new runner when the plugin tree differs, and any unit or file text.
const planApply = ({ root, receipt, parts, units, files }) => {
  const runner = existsSync(root) ? linkedRunner(root) : null
  const current = receipt?.current ?? (runner && adoptRunner({ root, runner, parts }))
  const source = { release: bundleRelease(pluginRoot), tree: treeHash({ dir: pluginRoot, parts }) }
  const upgrade = !current || current.tree !== source.tree || runner !== current.runner || !existsSync(join(root, runner))
  const changed = Object.entries({ ...units, ...files }).filter(([path, text]) => readText(path) !== text).map(([path]) => path)
  const pending = changed.length > 0 || Boolean(receipt?.pending || receipt?.held)
  const status = !current ? 'installed' : upgrade ? 'upgraded' : pending ? 'updated' : 'current'
  const previous = upgrade ? current?.release ?? null : receipt?.previous?.release ?? null
  return { current, source, upgrade, result: { status, release: source.release, previous, changed, restart: status !== 'current' } }
}

const apply = async ({ root, receipt, parts, units, files, plan, activate }) => {
  const { current, source, upgrade } = plan
  mkdirSync(root, { recursive: true, mode: 0o700 })
  requirePrivateDirectory(root)
  let next = current
  let previous = receipt?.previous ?? null
  if (upgrade) {
    next = { runner: stageRunner({ root, parts }), ...source }
    pointRunner({ root, runner: next.runner })
    if (current && existsSync(join(root, current.runner))) previous = current
  }
  writeFiles({ ...units, ...files })
  pruneRunners({ root, keep: [next.runner, previous?.runner].filter(Boolean) })
  await commit({ root, activate, receipt: { version: 1, held: false, current: { ...next, units }, previous } })
}

/**
 * Installs the plugin's `parts` as the runner under `root`, with `units` and `files` (path to
 * text), and calls `activate({ action })` with `apply`, `stop`, or `reload`. `mode` is `apply`,
 * `rollback`, `resume`, or `remove`. A held install answers `held` to `apply` and changes nothing.
 */
export const installRunner = async ({ root, parts, units, files, mode = 'apply', dryRun, activate }) => {
  const receipt = readJson(receiptPath(root))
  if (mode === 'remove') return remove({ root, receipt, units, files, dryRun, activate })
  if (receipt?.held && mode === 'apply') return { status: 'held', release: receipt.current.release }
  if (mode === 'rollback') return rollback({ root, receipt, dryRun, activate })
  const plan = planApply({ root, receipt, parts, units, files })
  if (dryRun) return { ...plan.result, status: 'dry-run', action: plan.result.status }
  if (plan.result.status !== 'current') await apply({ root, receipt, parts, units, files, plan, activate })
  return plan.result
}
