// The one install function behind each plugin's setup. It owns the setup receipt, keeps one
// previous runner for --rollback, and refuses every setup run while the install is held. Both
// plugins ship this file byte for byte; each passes its own parts, source, and activation.
import { createHash, randomUUID } from 'node:crypto'
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, renameSync, rmdirSync, rmSync, symlinkSync } from 'node:fs'
import { basename, dirname, join, relative } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { requirePrivateDirectory } from './hub-gate.mjs'
import { readBoundedText, readSmallJson, writeAtomic, writeJson } from './runner-files.mjs'

const runnerDir = /^\.runner-[a-zA-Z0-9]+$/u

// A part is a folder name in the runner, such as hub/ui, copied from the same path in the source.
// An object part names its own source folder in `from`, and `match` keeps only the files whose
// path inside the part it matches.
const partName = (part) => (typeof part === 'string' ? part : part.name)

// Every segment of a part's folder must be a real folder, so no link leads the hash outside.
const partFolder = ({ dir, part, source }) => {
  const [start, segments] = source && part.from ? [dirname(part.from), [basename(part.from)]] : [dir, partName(part).split('/')]
  let path = start
  for (const segment of segments) {
    path = join(path, segment)
    const stat = lstatSync(path, { throwIfNoEntry: false })
    if (!stat) return null
    if (!stat.isDirectory()) throw new Error(`${partName(part)} in a runner bundle must be a folder, not a link or file`)
  }
  return path
}

// Each file of a bundle as its path in the runner and its path on disk, part by part.
const bundleFiles = ({ dir, parts, source = false }) => parts.flatMap((part) => {
  const folder = partFolder({ dir, part, source })
  if (!folder) return []
  const entries = readdirSync(folder, { recursive: true, withFileTypes: true })
    .map((entry) => [relative(folder, join(entry.parentPath, entry.name)), entry])
    .filter(([file]) => typeof part === 'string' || !part.match || part.match.test(file))
  if (entries.some(([, entry]) => !entry.isFile() && !entry.isDirectory())) throw new Error(`${partName(part)} in a runner bundle must hold only files and folders, not links`)
  return entries.filter(([, entry]) => entry.isFile()).map(([file]) => file).sort()
    .map((file) => [join(partName(part), file), join(folder, file)])
})

/**
 * A SHA-256 over the runner path and bytes of every file under the named parts of a runner, or of
 * the source a runner is copied from when `source` is set.
 */
export const treeHash = ({ dir, parts, source }) => {
  const hash = createHash('sha256')
  for (const [file, path] of bundleFiles({ dir, parts, source })) hash.update(file).update('\0').update(readFileSync(path)).update('\0')
  return hash.digest('hex')
}

const textLimit = 64 * 1024
const readText = (path) => readBoundedText({ path, limit: textLimit })
const receiptPath = (root) => join(root, 'setup.json')

const requireRunnerFolder = ({ root, runner }) => {
  if (typeof runner !== 'string' || !runnerDir.test(runner)) throw new Error('setup.json names an invalid runner folder')
  if (!lstatSync(join(root, runner), { throwIfNoEntry: false })?.isDirectory()) throw new Error(`runner folder ${runner} is missing; remove setup.json to set up again`)
}

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

// A recorded bundle names a runner folder in the root whose files still hash to its tree, whether
// its timer was enabled, and only unit and file paths this setup passed in.
const checkBundle = ({ root, bundle, parts, owned }) => {
  if (!isObject(bundle) || !isObject(bundle.units) || !isObject(bundle.files) || typeof bundle.enabled !== 'boolean') {
    throw new Error('setup.json names an invalid runner')
  }
  requireRunnerFolder({ root, runner: bundle.runner })
  if (treeHash({ dir: join(root, bundle.runner), parts }) !== bundle.tree) throw new Error(`runner folder ${bundle.runner} no longer matches setup.json`)
  const texts = Object.entries({ ...bundle.units, ...bundle.files })
  if (texts.some(([path, text]) => !owned.has(path) || (text !== null && typeof text !== 'string'))) throw new Error('setup.json names paths this setup does not own')
}

const bundleOrNull = (value) => value === null || isObject(value)

// A settled receipt names its current runner. A pending one names the runner it moves to and the
// previous one it keeps; only its starting point may be no install.
const validReceipt = (receipt) => receipt?.version === 1 && typeof receipt.held === 'boolean' && bundleOrNull(receipt.previous)
  && (receipt.pending === null || receipt.pending === undefined ? isObject(receipt.current) : validPending(receipt))
const validPending = ({ pending, current }) => isObject(pending) && typeof pending.held === 'boolean' && isObject(pending.next)
  && bundleOrNull(pending.previous) && bundleOrNull(current)

/** Reads setup.json strictly; every runner it names is checked on disk before setup trusts it. */
const readReceipt = ({ root, parts, owned }) => {
  const receipt = readSmallJson(receiptPath(root), 4 * textLimit)
  if (receipt === null) return null
  if (!validReceipt(receipt)) throw new Error(receipt?.held && !receipt.current ? 'setup.json is held but names no runner' : 'setup.json is invalid; remove it to set up again')
  for (const bundle of [receipt.current, receipt.previous, receipt.pending?.next, receipt.pending?.previous]) {
    if (bundle !== null && bundle !== undefined) checkBundle({ root, bundle, parts, owned })
  }
  return receipt
}

// The runner folder the `runner` link names, or null before the first install. With `adopt`, a
// real folder that an install from before the receipt left there is the runner `runner`.
const linkedRunner = ({ root, adopt }) => {
  const link = lstatSync(join(root, 'runner'), { throwIfNoEntry: false })
  if (!link) return null
  if (adopt && link.isDirectory()) return 'runner'
  if (!link.isSymbolicLink()) throw new Error('runner must be a symbolic link')
  const runner = readlinkSync(join(root, 'runner'))
  if (!runnerDir.test(runner)) throw new Error('runner must point to a runner folder in the root')
  return runner
}

const pointRunner = ({ root, runner }) => {
  const next = join(root, `.runner-link-${randomUUID()}`)
  symlinkSync(runner, next)
  renameSync(next, join(root, 'runner'))
}

// A runner folder from before the receipt moves aside under a runner folder name, so the link can
// take its place. Returns that name, or null when `runner` is not a real folder.
const moveFolderRunner = (root) => {
  if (!lstatSync(join(root, 'runner'), { throwIfNoEntry: false })?.isDirectory()) return null
  const name = `.runner-${randomUUID().replaceAll('-', '')}`
  renameSync(join(root, 'runner'), join(root, name))
  return name
}

const stageRunner = ({ root, parts, source }) => {
  const staging = mkdtempSync(join(root, '.runner-'))
  try {
    for (const [file, path] of bundleFiles({ dir: source.dir, parts, source: true })) {
      mkdirSync(dirname(join(staging, file)), { recursive: true, mode: 0o700 })
      copyFileSync(path, join(staging, file))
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

// `live` is the state being replaced, whose timer may still run.
const finish = async ({ root, receipt, live, activate }) => {
  const { current, previous } = receipt
  // A runner with no recorded state, as from before the receipt, may have its timer on: null.
  const wasEnabled = live ? live.enabled : existsSync(join(root, 'runner')) ? null : false
  moveFolderRunner(root)
  pointRunner({ root, runner: current.runner })
  writeFiles({ ...current.units, ...current.files })
  // Activation follows the recorded states and files, never the flags of the run that finishes it.
  await activate({ action: 'apply', enabled: current.enabled, wasEnabled, held: receipt.held, files: current.files, live, next: current })
  writeJson(receiptPath(root), receipt)
  // Only now is no receipt left that names a folder outside the new pair.
  pruneRunners({ root, keep: [current.runner, previous?.runner].filter(Boolean) })
}

/**
 * Moves the install from `replaced` to `next`. The whole transition, with the texts of both
 * states, is recorded before anything switches, so a run killed part way is finished by the next.
 */
const transition = async ({ root, receipt, replaced, next, held, activate,
  previous = replaced && replaced.runner !== next.runner ? replaced : receipt?.previous ?? null }) => {
  writeJson(receiptPath(root), { version: 1, held: receipt?.held ?? false, current: replaced, previous: receipt?.previous ?? null, pending: { next, previous, held } })
  await finish({ root, live: replaced, receipt: { version: 1, held, current: next, previous, pending: null }, activate })
}

const finishPending = ({ root, receipt, activate }) => finish({
  root, activate, live: receipt.current, receipt: { version: 1, held: receipt.pending.held, current: receipt.pending.next, previous: receipt.pending.previous, pending: null },
})

// Each rollback is recorded before it switches. A pending rollback is recorded again and finished,
// a pending upgrade, which may have failed to activate, is undone to the state before it, and a
// settled install returns to its previous runner. A runner set up before the receipt existed is
// replaced, never kept, so nothing rolls back to it.
const rollback = async ({ root, receipt, dryRun, activate }) => {
  const { current, previous, pending } = receipt ?? {}
  const [from, to, keep] = pending?.held ? [current, pending.next, pending.previous] : pending ? [pending.next, current, previous] : [current, previous, current]
  if (!to) throw new Error('no earlier state to roll back to')
  const result = { status: 'held', release: to.release, replaced: from.release }
  if (dryRun) return { ...result, status: 'dry-run', action: 'rollback' }
  await transition({ root, receipt, replaced: from, next: to, previous: keep, held: true, activate })
  return result
}

// Whether the settled install's timer is enabled: null when no settled receipt says so.
const recordedEnabled = (root) => {
  try {
    const receipt = readSmallJson(receiptPath(root), 4 * textLimit)
    return !receipt?.pending && typeof receipt?.current?.enabled === 'boolean' ? receipt.current.enabled : null
  } catch {
    return null
  }
}

// Removes only the caller's units and files, never a path read from the receipt.
const remove = async ({ root, units, files, dryRun, checkRoot, activate }) => {
  const paths = [...Object.keys(units), ...Object.keys(files)]
  if (dryRun) return { status: 'dry-run', action: 'remove', paths }
  if (!existsSync(root)) return { status: 'not-configured' }
  checkRoot(root)
  await activate({ action: 'stop', enabled: recordedEnabled(root) })
  for (const path of paths) rmSync(path, { force: true })
  rmSync(join(root, 'runner'), { recursive: true, force: true })
  pruneRunners({ root, keep: [] })
  rmSync(receiptPath(root), { force: true })
  await activate({ action: 'reload' })
  const kept = readdirSync(root).sort()
  if (!kept.length) rmdirSync(root)
  return { status: 'removed', kept }
}

// With `adopt`, an install whose files already hold every text, and whose runner matches the
// source, is recorded as it is: a runner from before the receipt, or a receipt that lacks texts.
const adoptable = ({ root, receipt, parts, units, files, enabled, runner, tree, upgrade, changed }) => {
  if (receipt?.held || changed.length > 0) return false
  if (receipt) return !upgrade && receipt.current.enabled === enabled && !isDeepStrictEqual({ ...receipt.current.units, ...receipt.current.files }, { ...units, ...files })
  return runner !== null && treeHash({ dir: join(root, 'runner'), parts }) === tree
}

// What an apply run would change: a new runner when the source tree differs, and any unit or file
// text, or whether the timer is enabled.
const planApply = ({ root, receipt, parts, source, units, files, enabled, adopt }) => {
  const runner = existsSync(root) ? linkedRunner({ root, adopt }) : null
  const current = receipt?.current ?? null
  const plan = { release: source.release, tree: treeHash({ dir: source.dir, parts, source: true }) }
  const upgrade = !current || current.tree !== plan.tree || runner !== current.runner
  const changed = Object.entries({ ...units, ...files }).filter(([path, text]) => readText(path) !== text).map(([path]) => path)
  const pending = changed.length > 0 || current?.enabled !== enabled || Boolean(receipt?.held)
  const adopted = adopt && adoptable({ root, receipt, parts, units, files, enabled, runner, tree: plan.tree, upgrade, changed })
  const { status, previous } = outcome({ receipt, adopted, upgrade, pending })
  const restart = !['current', 'adopt'].includes(status)
  return { current, runner, source: plan, upgrade: upgrade && !adopted, result: { status, release: source.release, previous, changed, restart } }
}

// An apply run's status, and the release it keeps for a rollback.
const outcome = ({ receipt, adopted, upgrade, pending }) => {
  if (adopted) return { status: 'adopt', previous: receipt?.previous?.release ?? null }
  if (!receipt?.current) return { status: 'installed', previous: null }
  if (upgrade) return { status: 'upgraded', previous: receipt.current.release }
  return { status: pending ? 'updated' : 'current', previous: receipt.previous?.release ?? null }
}

// Any other run while a transition is pending finishes that transition with what it recorded and
// returns, so no argument of this run mixes with the recorded state.
const finishRecorded = async ({ root, receipt, dryRun, prepare, activate }) => {
  const { next, held } = receipt.pending
  const result = { release: next.release, ...prepare({ files: next.files, held }) }
  if (dryRun) return { ...result, status: 'dry-run', action: 'finish' }
  await finishPending({ root, receipt, activate })
  return { ...result, status: 'finished', note: 'finished the setup an earlier run recorded; rerun setup to apply this one' }
}

/**
 * Installs `parts` of `source.dir`, stamped `source.release`, as the runner under `root`, with
 * `units` and `files` (path to text), and calls `activate({ action })` with `apply`, `stop`, or
 * `reload`. `apply` also passes the new state's `enabled` flag, `files`, and `held`, the replaced
 * state's `wasEnabled`, null when a runner from before the receipt is replaced, and both states as
 * `live` and `next`; `stop`
 * passes the settled `enabled` flag, or null when no settled receipt records it. `prepare({ files,
 * held })` checks a state's files before anything switches and returns fields for the result.
 * `mode` is `apply`, `rollback`, `resume`, `remove`, or `finish`, which only finishes a pending
 * transition and otherwise returns null. A held install answers `held` to `apply`. `owned` adds
 * paths a recorded state may name beyond this run's, `checkRoot` checks the root folder, and
 * `adopt` records a matching install without activating it.
 */
export const installRunner = async ({ root, parts, source, units, files, owned = [], enabled = true, mode = 'apply', dryRun, adopt = false, checkRoot = requirePrivateDirectory, prepare = () => ({}), activate }) => {
  if (mode === 'remove') return remove({ root, units, files, dryRun, checkRoot, activate })
  if (existsSync(root)) checkRoot(root)
  const paths = new Set([...owned, ...Object.keys(units), ...Object.keys(files)])
  const receipt = readReceipt({ root, parts, owned: paths })
  if (receipt?.pending && mode !== 'rollback') return finishRecorded({ root, receipt, dryRun, prepare, activate })
  if (mode === 'finish') return null
  if (receipt?.held && mode === 'apply') return { status: 'held', release: receipt.current.release }
  if (mode === 'rollback') return rollback({ root, receipt, dryRun, activate })
  const plan = planApply({ root, receipt, parts, source, units, files, enabled, adopt })
  const result = { ...plan.result, ...prepare({ files, held: false }) }
  if (dryRun) return { ...result, status: 'dry-run', action: plan.result.status }
  if (plan.result.status === 'current') return result
  mkdirSync(root, { recursive: true, mode: 0o700 })
  checkRoot(root)
  if (plan.result.status === 'adopt') {
    const runner = moveFolderRunner(root) ?? plan.runner
    await transition({ root, receipt, replaced: plan.current, next: { runner, ...plan.source, units, files, enabled }, held: false, activate: async () => {} })
    return result
  }
  const next = plan.upgrade
    ? { runner: stageRunner({ root, parts, source }), ...plan.source, units, files, enabled }
    : { ...plan.current, units, files, enabled }
  await transition({ root, receipt, replaced: plan.current, next, held: false, activate })
  return result
}
