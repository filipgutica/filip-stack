// The one install function behind client and hub setup. It owns the setup receipt, keeps one
// previous runner for --rollback, and refuses every setup run while the install is held.
import { createHash, randomUUID } from 'node:crypto'
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, renameSync, rmdirSync, rmSync, symlinkSync } from 'node:fs'
import { basename, dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readBoundedText, readJson, readSmallJson, writeAtomic, writeJson } from './client-files.mjs'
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
    const top = lstatSync(join(dir, part), { throwIfNoEntry: false })
    if (!top) continue
    const entries = top.isDirectory() ? readdirSync(join(dir, part), { recursive: true, withFileTypes: true }) : [top]
    if (top.isSymbolicLink() || entries.some((entry) => entry.isSymbolicLink())) throw new Error(`${part} in a runner bundle must not contain links`)
    const files = entries.filter((entry) => entry.isFile()).map((entry) => relative(dir, join(entry.parentPath, entry.name))).sort()
    for (const file of files) hash.update(file).update('\0').update(readFileSync(join(dir, file))).update('\0')
  }
  return hash.digest('hex')
}

const textLimit = 64 * 1024
const readText = (path) => readBoundedText({ path, limit: textLimit })
const receiptPath = (root) => join(root, 'setup.json')
const capture = (paths) => Object.fromEntries(paths.map((path) => [path, readText(path)]))

const requireRunnerFolder = ({ root, runner }) => {
  if (typeof runner !== 'string' || !runnerDir.test(runner)) throw new Error('setup.json names an invalid runner folder')
  if (!lstatSync(join(root, runner), { throwIfNoEntry: false })?.isDirectory()) throw new Error(`runner folder ${runner} is missing; remove setup.json to set up again`)
}

// A recorded bundle names a runner folder in the root whose files still hash to its tree, and only
// unit and file paths this setup passed in.
const checkBundle = ({ root, bundle, parts, owned }) => {
  if (bundle === null) return
  requireRunnerFolder({ root, runner: bundle?.runner })
  if (treeHash({ dir: join(root, bundle.runner), parts }) !== bundle.tree) throw new Error(`runner folder ${bundle.runner} no longer matches setup.json`)
  const texts = Object.entries({ ...bundle.units, ...bundle.files })
  if (texts.some(([path, text]) => !owned.has(path) || (text !== null && typeof text !== 'string'))) throw new Error('setup.json names paths this setup does not own')
}

/** Reads setup.json strictly; every runner it names is checked on disk before setup trusts it. */
const readReceipt = ({ root, parts, owned }) => {
  const receipt = readSmallJson(receiptPath(root), 4 * textLimit)
  if (receipt === null) return null
  if (receipt?.version !== 1 || typeof receipt.held !== 'boolean' || !(receipt.current || receipt.pending)) {
    throw new Error(receipt?.held ? 'setup.json is held but names no runner' : 'setup.json is invalid; remove it to set up again')
  }
  for (const bundle of [receipt.current, receipt.previous, receipt.pending?.next, receipt.pending?.previous]) {
    checkBundle({ root, bundle: bundle ?? null, parts, owned })
  }
  return receipt
}

// The runner folder the `runner` link names, or null before the first install.
const linkedRunner = (root) => {
  const link = lstatSync(join(root, 'runner'), { throwIfNoEntry: false })
  if (!link) return null
  if (!link.isSymbolicLink()) throw new Error('runner must be a symbolic link')
  const runner = readlinkSync(join(root, 'runner'))
  if (!runnerDir.test(runner)) throw new Error('runner must point to a runner folder in the root')
  return runner
}

// A runner from a release before the receipt existed is adopted as the current one, with the unit
// and file texts on disk now, so the first upgrade keeps it and a rollback restores those texts.
const adoptRunner = ({ root, runner, parts, units, files }) => {
  if (!lstatSync(join(root, runner), { throwIfNoEntry: false })?.isDirectory()) return null
  const dir = join(root, runner)
  return { runner, release: bundleRelease(dir), tree: treeHash({ dir, parts }), units: capture(Object.keys(units)), files: capture(Object.keys(files)), enabled: null }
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

// Keeps only the named runner folders, which also clears interrupted stagings.
const pruneRunners = ({ root, keep }) => {
  for (const name of readdirSync(root)) {
    if ((runnerDir.test(name) && !keep.includes(name)) || name.startsWith('.runner-link-')) rmSync(join(root, name), { recursive: true, force: true })
  }
}

// A null text means the path did not exist in that state.
const writeFiles = (texts) => {
  for (const [path, text] of Object.entries(texts)) {
    if (readText(path) === text) continue
    if (text === null) {
      rmSync(path, { force: true })
      continue
    }
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    writeAtomic({ path, text })
  }
}

const finish = async ({ root, receipt, activate }) => {
  const { current, previous } = receipt
  pointRunner({ root, runner: current.runner })
  writeFiles({ ...current.units, ...current.files })
  await activate({ action: 'apply' })
  writeJson(receiptPath(root), receipt)
  // Only now is no receipt left that names a folder outside the new pair.
  pruneRunners({ root, keep: [current.runner, previous?.runner].filter(Boolean) })
}

/**
 * Moves the install from `replaced` to `next`. The whole transition, with the texts of both
 * states, is recorded before anything switches, so a run killed part way is finished by the next.
 */
const transition = async ({ root, receipt, replaced, next, held, activate }) => {
  const previous = replaced && replaced.runner !== next.runner ? replaced : receipt?.previous ?? null
  writeJson(receiptPath(root), { version: 1, held: receipt?.held ?? false, current: replaced, previous: receipt?.previous ?? null, pending: { next, previous, held } })
  await finish({ root, receipt: { version: 1, held, current: next, previous, pending: null }, activate })
}

const finishPending = ({ root, receipt, activate }) => finish({
  root, activate, receipt: { version: 1, held: receipt.pending.held, current: receipt.pending.next, previous: receipt.pending.previous, pending: null },
})

const rollback = async ({ root, receipt, dryRun, activate }) => {
  const { current, previous } = receipt ?? {}
  if (!previous) throw new Error('no previous runner to roll back to')
  const result = { status: 'held', release: previous.release, replaced: current.release }
  if (dryRun) return { ...result, status: 'dry-run', action: 'rollback' }
  await transition({ root, receipt, replaced: current, next: previous, held: true, activate })
  return result
}

// Removes only the caller's units and files, never a path read from the receipt.
const remove = async ({ root, units, files, dryRun, activate }) => {
  const paths = [...Object.keys(units), ...Object.keys(files)]
  if (dryRun) return { status: 'dry-run', action: 'remove', paths }
  if (!existsSync(root)) return { status: 'not-configured' }
  requirePrivateDirectory(root)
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

// What an apply run would change: a new runner when the plugin tree differs, and any unit or file
// text, or whether the timer is enabled.
const planApply = ({ root, receipt, parts, units, files, enabled }) => {
  const runner = existsSync(root) ? linkedRunner(root) : null
  const current = receipt?.current ?? (runner && adoptRunner({ root, runner, parts, units, files }))
  const source = { release: bundleRelease(pluginRoot), tree: treeHash({ dir: pluginRoot, parts }) }
  const upgrade = !current || current.tree !== source.tree || runner !== current.runner
  const changed = Object.entries({ ...units, ...files }).filter(([path, text]) => readText(path) !== text).map(([path]) => path)
  const pending = changed.length > 0 || current?.enabled !== enabled || Boolean(receipt?.held)
  const status = !current ? 'installed' : upgrade ? 'upgraded' : pending ? 'updated' : 'current'
  const previous = upgrade ? current?.release ?? null : receipt?.previous?.release ?? null
  return { current, source, upgrade, result: { status, release: source.release, previous, changed, restart: status !== 'current' } }
}

/**
 * Installs the plugin's `parts` as the runner under `root`, with `units` and `files` (path to
 * text), and calls `activate({ action })` with `apply`, `stop`, or `reload`. `mode` is `apply`,
 * `rollback`, `resume`, or `remove`. A held install answers `held` to `apply` and changes nothing.
 */
export const installRunner = async ({ root, parts, units, files, enabled = true, mode = 'apply', dryRun, activate }) => {
  if (mode === 'remove') return remove({ root, units, files, dryRun, activate })
  if (existsSync(root)) requirePrivateDirectory(root)
  const owned = new Set([...Object.keys(units), ...Object.keys(files)])
  let receipt = readReceipt({ root, parts, owned })
  if (receipt?.pending) {
    if (dryRun) return { status: 'dry-run', action: 'finish', release: receipt.pending.next.release }
    await finishPending({ root, receipt, activate })
    receipt = readReceipt({ root, parts, owned })
  }
  if (receipt?.held && mode === 'apply') return { status: 'held', release: receipt.current.release }
  if (mode === 'rollback') return rollback({ root, receipt, dryRun, activate })
  const plan = planApply({ root, receipt, parts, units, files, enabled })
  if (dryRun) return { ...plan.result, status: 'dry-run', action: plan.result.status }
  if (plan.result.status === 'current') return plan.result
  mkdirSync(root, { recursive: true, mode: 0o700 })
  requirePrivateDirectory(root)
  const next = plan.upgrade
    ? { runner: stageRunner({ root, parts }), ...plan.source, units, files, enabled }
    : { ...plan.current, units, files, enabled }
  await transition({ root, receipt, replaced: plan.current, next, held: false, activate })
  return plan.result
}
