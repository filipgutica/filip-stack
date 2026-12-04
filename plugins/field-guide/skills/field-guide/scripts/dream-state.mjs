// Files the nightly job owns under <guide-root>/dream, its config, the runner lock, and the durable
// writes that the spend rules depend on. All writes are synchronous so a kill leaves either the
// old file or the new one.
import {
  closeSync, constants, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, unlinkSync, writeSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { readStoreFile } from './field-guide.mjs'
import { expandHome, parseJsonLines } from './dream-reader.mjs'
import { assertSessionRow } from './dream-sessions.mjs'
import { hostConfigManifestPath } from './host-config-manifest.mjs'

export const dreamPaths = (guideRoot) => {
  const dir = join(guideRoot, 'dream')
  return {
    guideRoot,
    dir,
    state: join(dir, 'state.json'),
    lock: join(dir, 'run.lock'),
    runs: join(dir, 'runs'),
    ledger: join(dir, 'ledger.jsonl'),
    metrics: join(dir, 'metrics.jsonl'),
    queue: join(dir, 'queue.json'),
    history: join(dir, 'history.md'),
    report: join(dir, 'report.json'),
    claims: join(dir, 'claims'),
    reviewValue: join(dir, 'review-value.json'),
    dashboard: join(dir, 'dashboard.html'),
    config: join(guideRoot, 'config.json'),
    hookLog: join(guideRoot, 'hook-log'),
    runner: join(guideRoot, 'runner'),
    wireKey: join(guideRoot, 'wire.key'),
  }
}

const ensureDir = (path) => mkdirSync(path, { recursive: true, mode: 0o700 })

/**
 * Throws unless the real path of dir's nearest existing folder is inside root: a link anywhere on
 * the way would carry a write, or a delete, out of it.
 */
export const checkDirInside = ({ dir, root }) => {
  let existing = dir
  while (!existsSync(existing)) existing = dirname(existing)
  const real = realpathSync(existing)
  const guide = realpathSync(root)
  if (real !== guide && !real.startsWith(`${guide}${sep}`)) throw new Error('a dream folder resolves outside the guide root')
}

/**
 * Creates a folder the job writes into, after checkDirInside. A null root skips the check, for
 * files the job owns outside the guide root, such as timer units.
 */
export const ensureDirInside = ({ dir, root }) => {
  if (root !== null) checkDirInside({ dir, root })
  ensureDir(dir)
}

/** Writes a file through a temporary file that is flushed before the rename. Root is as in ensureDirInside. */
export const writeDurably = ({ path, content, root }) => {
  ensureDirInside({ dir: dirname(path), root })
  const temporary = `${path}.${process.pid}.tmp`
  const descriptor = openSync(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | (constants.O_NOFOLLOW ?? 0), 0o600)
  try {
    writeSync(descriptor, content)
    fsyncSync(descriptor)
  } finally {
    closeSync(descriptor)
  }
  renameSync(temporary, path)
}

export const writeJsonDurably = ({ path, value, root }) => writeDurably({ path, content: `${JSON.stringify(value, null, 2)}\n`, root })

export const readJsonFile = ({ path, fallback }) => {
  const text = readStoreFile(path)
  return text === null ? fallback : JSON.parse(text)
}

export const readJsonl = (path) => parseJsonLines(readStoreFile(path) ?? '')

export const appliedGuidanceCommit = () => {
  try {
    return readJsonFile({ path: hostConfigManifestPath(homedir()), fallback: null })?.commit
  } catch {
    // An incomplete or unreadable manifest cannot establish a guidance revision.
    return undefined
  }
}

const serializeRow = (row) => {
  if (row.kind === 'session') assertSessionRow(row)
  return JSON.stringify(row)
}

/** Appends rows, each on its own line, and flushes them before returning. */
export const appendJsonl = ({ path, rows, root }) => {
  if (rows.length === 0) return
  ensureDirInside({ dir: dirname(path), root })
  const descriptor = openSync(path, constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | (constants.O_NOFOLLOW ?? 0), 0o600)
  try {
    writeSync(descriptor, rows.map((row) => `\n${serializeRow(row)}`).join(''))
    fsyncSync(descriptor)
  } finally {
    closeSync(descriptor)
  }
}

/** Rewrites a JSONL file with only the rows to keep. */
export const rewriteJsonl = ({ path, rows, root }) => writeDurably({ path, content: rows.map((row) => `${serializeRow(row)}\n`).join(''), root })

const emptyState = () => ({ schemaVersion: 1, days: {}, batches: {}, providers: {} })

export const loadState = (paths) => {
  const state = readJsonFile({ path: paths.state, fallback: emptyState() })
  if (state?.schemaVersion !== 1 || typeof state.days !== 'object' || typeof state.batches !== 'object') throw new Error('dream/state.json is not a version 1 state file')
  return { ...emptyState(), ...state }
}

export const saveState = ({ paths, state }) => writeJsonDurably({ path: paths.state, value: state, root: paths.guideRoot })

const lockStaleMs = 6 * 60 * 60 * 1000

const processAlive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error.code === 'EPERM'
  }
}

const tryLock = (path) => {
  try {
    const descriptor = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0), 0o600)
    writeSync(descriptor, JSON.stringify({ pid: process.pid, at: Date.now() }))
    closeSync(descriptor)
    return true
  } catch (error) {
    if (error.code === 'EEXIST') return false
    throw error
  }
}

// A lock whose process is gone, or that is older than a night's run could last, is left over from
// a kill, so it is removed once.
const staleLock = (path) => {
  try {
    const { pid, at } = JSON.parse(readFileSync(path, 'utf8'))
    return !Number.isSafeInteger(pid) || !processAlive(pid) || Date.now() - at > lockStaleMs
  } catch {
    return true
  }
}

/**
 * Creates the dream folder and checks that it, and its runs folder, resolve inside the guide root:
 * a link that points elsewhere would carry reports and request bodies out of it.
 */
export const ensureDreamFolder = (paths) => {
  ensureDir(paths.dir)
  const guide = realpathSync(paths.guideRoot)
  for (const dir of [paths.dir, paths.runs].filter((path) => existsSync(path))) {
    if (!realpathSync(dir).startsWith(`${guide}${sep}`)) throw new Error('the dream folder resolves outside the guide root')
  }
}

/** Runs action under the runner lock. Returns { locked: true } without running when another run holds it. */
export const withRunLock = async ({ paths, action }) => {
  ensureDreamFolder(paths)
  if (!tryLock(paths.lock)) {
    if (!staleLock(paths.lock)) return { locked: true }
    rmSync(paths.lock, { force: true })
    if (!tryLock(paths.lock)) return { locked: true }
  }
  try {
    return await action()
  } finally {
    if (existsSync(paths.lock)) unlinkSync(paths.lock)
  }
}

const defaultModels = { claude: 'claude-haiku-5-5', codex: 'gpt-6-luna' }

const configError = (message) => new Error(`config.json dream: ${message}`)

const stringList = ({ value, label }) => {
  if (value === undefined) return []
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string' && item.trim())) throw configError(`${label} must be a list of non-empty strings`)
  return value.map((item) => item.trim())
}

const sourceOf = (entry) => {
  if (typeof entry?.root !== 'string' || !entry.root.trim()) throw configError('each source needs a root')
  const written = expandHome(entry.root.trim())
  // A relative root would resolve against whatever folder the timer runs in.
  if (!isAbsolute(written)) throw configError('a source root must be absolute or start at ~')
  const root = resolve(written)
  if (entry.work !== undefined && typeof entry.work !== 'boolean') throw configError('work must be true or false')
  if (entry.shareText !== undefined && typeof entry.shareText !== 'boolean') throw configError('shareText must be true or false')
  // The share rules never count a work source as one that may share text.
  if (entry.work === true && entry.shareText === true) throw configError('a work source cannot set shareText')
  return { root, work: entry.work === true, shareText: entry.shareText === true, denyTerms: stringList({ value: entry.denyTerms, label: 'denyTerms' }) }
}

const optionalString = ({ value, label }) => {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string' || !value.trim()) throw configError(`${label} must be a non-empty string`)
  return value.trim()
}

// The endpoint receives scrubbed session text, so it must run on this machine.
const loopbackHost = /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])$/u

const endpointOf = (value) => {
  const endpoint = optionalString({ value, label: 'endpoint' })
  if (endpoint === null) return null
  const url = URL.canParse(endpoint) ? new URL(endpoint) : null
  if (!url || !['http:', 'https:'].includes(url.protocol) || !loopbackHost.test(url.hostname)) {
    throw configError('endpoint must be an http URL on a loopback host, such as 127.0.0.1')
  }
  return endpoint
}

const validDate = (value) => value === null || /^\d{4}-\d{2}-\d{2}$/u.test(value)

/**
 * Reads `dream` from config.json. Returns null when the job is not configured. Paths may start
 * at `~`. Throws on an invalid entry, so a run reports it instead of guessing.
 */
export const readDreamConfig = (paths) => {
  const config = readJsonFile({ path: paths.config, fallback: {} })?.dream
  if (config === undefined) return null
  if (config === null || typeof config !== 'object' || !Array.isArray(config.sources)) throw configError('sources must be a list')
  const since = optionalString({ value: config.since, label: 'since' })
  if (!validDate(since)) throw configError('since must be a YYYY-MM-DD date')
  const keyFile = optionalString({ value: config.keyFile, label: 'keyFile' })
  const themesFile = optionalString({ value: config.targetThemes, label: 'targetThemes' })
  return {
    sources: config.sources.map(sourceOf),
    since,
    endpoint: endpointOf(config.endpoint),
    keyFile: keyFile ? resolve(expandHome(keyFile)) : null,
    targetThemes: themesFile ? resolve(expandHome(themesFile)) : null,
    models: {
      claude: optionalString({ value: config.models?.claude, label: 'models.claude' }) ?? defaultModels.claude,
      codex: optionalString({ value: config.models?.codex, label: 'models.codex' }) ?? defaultModels.codex,
    },
    reportHour: Number.isSafeInteger(config.reportHour) && config.reportHour >= 0 && config.reportHour < 24 ? config.reportHour : 3,
  }
}

const pad = (value) => String(value).padStart(2, '0')

/** The local calendar date of a time, as YYYY-MM-DD. */
export const localDate = (time) => {
  const date = new Date(time)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** The local date `days` before a YYYY-MM-DD date. */
export const dateBefore = ({ date, days }) => {
  const [year, month, day] = date.split('-').map(Number)
  return localDate(new Date(year, month - 1, day - days, 12))
}

/** Local midnight at the start of a YYYY-MM-DD date, in milliseconds. */
export const dateStartMs = (date) => {
  const [year, month, day] = date.split('-').map(Number)
  return new Date(year, month - 1, day).getTime()
}

/** The ISO week of a YYYY-MM-DD date, such as 2026-W49. */
export const isoWeek = (date) => {
  const [year, month, day] = date.split('-').map(Number)
  const time = new Date(Date.UTC(year, month - 1, day))
  const weekday = (time.getUTCDay() + 6) % 7
  time.setUTCDate(time.getUTCDate() - weekday + 3)
  const weekYear = time.getUTCFullYear()
  const firstThursday = new Date(Date.UTC(weekYear, 0, 4))
  const week = 1 + Math.round(((time - firstThursday) / 86400000 - 3 + ((firstThursday.getUTCDay() + 6) % 7)) / 7)
  return `${weekYear}-W${pad(week)}`
}
