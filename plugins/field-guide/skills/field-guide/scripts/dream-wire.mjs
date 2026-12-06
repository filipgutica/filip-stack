// The wire serializer: the one function that makes every row that may leave a machine, from a
// night's reading. Each row kind has a closed field list of numbers, booleans, listed enums, dates,
// record IDs, and IDs keyed under this machine's key; a row with any other field or string fails
// to serialize. No row carries prompt or excerpt text, or any other free text. Nothing here sends
// or stores a row.
import { createHmac, randomBytes } from 'node:crypto'
import { closeSync, constants, fchmodSync, fstatSync, lstatSync, openSync, readFileSync, writeSync } from 'node:fs'
import { storeSnapshot } from './field-guide.mjs'
import { hookSessions, readHookLog, storeCounts } from './dream-metrics.mjs'
import { readNight } from './dream-read.mjs'
import { exact, observeGuidance, sessionRowFields } from './dream-sessions.mjs'
import { appliedGuidanceCommit, dateBefore, dreamPaths, loadState, localDate, readDreamConfig } from './dream-state.mjs'

const keyName = 'wire.key'
const keyPattern = /^[0-9a-f]{64}$/u

const readKeyFile = (path) => {
  const descriptor = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  try {
    const stats = fstatSync(descriptor)
    if (!stats.isFile() || (stats.mode & 0o777) !== 0o600) throw new Error(`${keyName} must be a regular file with mode 0600`)
    const key = readFileSync(descriptor, 'utf8').trim()
    if (!keyPattern.test(key)) throw new Error(`${keyName} is not a wire key`)
    return key
  } finally {
    closeSync(descriptor)
  }
}

const makeOrReadKey = (path) => {
  if (lstatSync(path, { throwIfNoEntry: false })) return readKeyFile(path)
  const descriptor = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0), 0o600)
  try {
    fchmodSync(descriptor, 0o600)
    writeSync(descriptor, `${randomBytes(32).toString('hex')}\n`)
  } finally {
    closeSync(descriptor)
  }
  return readKeyFile(path)
}

// A system error's message names the path it failed on; only its code is kept.
const systemCode = (error) => (typeof error?.code === 'string' && /^E[A-Z0-9]+$/u.test(error.code) ? error.code : null)

/**
 * This machine's wire key: 32 random bytes as hex in `<guide-root>/wire.key`, made once with mode
 * 0600 and refused when it is a link, another kind of file, or readable by anyone else. It keys
 * every ID that leaves the machine and never leaves itself.
 */
export const wireKey = ({ guideRoot }) => {
  try {
    return makeOrReadKey(dreamPaths(guideRoot).wireKey)
  } catch (error) {
    const code = systemCode(error)
    throw code ? Object.assign(new Error(`${keyName} could not be read or made (${code}); it must be a regular file with mode 0600, not a link`), { code }) : error
  }
}

const count = (value) => Number.isSafeInteger(value) && value >= 0
const bool = (value) => typeof value === 'boolean'
const date = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(value) && new Date(`${value}T12:00:00Z`).toISOString().startsWith(value)
const keyed = (value) => typeof value === 'string' && /^k:[0-9a-f]{64}$/u.test(value)
const oneOf = (...values) => (value) => values.includes(value)
const nullable = (validate) => (value) => value === null || validate(value)
const listOf = (validate) => (value) => Array.isArray(value) && Object.getPrototypeOf(value) === Array.prototype
  && Reflect.ownKeys(value).length === value.length + 1 && value.every(validate)
const recordId = (value) => typeof value === 'string' && /^guidance:v1:[0-9a-f]{64}$/u.test(value)
const countsOf = (...keys) => (value) => exact(value, Object.fromEntries(keys.map((key) => [key, count])))

const host = oneOf('claude', 'codex')
const source = oneOf('personal', 'work')
const pick = (fields, names) => Object.fromEntries(names.map((name) => [name, fields[name]]))

/** The closed field list of each row kind. */
const rowKinds = {
  session: {
    kind: oneOf('session'),
    ...pick(sessionRowFields, ['date', 'host', 'sessionKind', 'source', 'guidance', 'typedPrompts', 'turns', 'tools', 'wallMinutes', 'transcriptRows', 'models']),
    session: keyed,
  },
  'review-round': {
    kind: oneOf('review-round'), id: keyed, date, host, session: keyed, reviewKind: oneOf('council', 'sol-loop'), run: keyed, round: count, pr: nullable(keyed),
    findings: countsOf('blocker', 'should', 'nit'), newFindings: countsOf('blocker', 'should'),
    preventable: countsOf('docs-drift', 'pr-claims', 'viewport-a11y', 'tests-without-fix'), verdict: nullable(oneOf('approve', 'changes')),
  },
  delegate: {
    kind: oneOf('delegate'), id: keyed, date, host, session: keyed, task: keyed, role: oneOf('review', 'implementation', 'design', 'research', 'test', 'general'),
    group: oneOf('review', 'work'), provider: oneOf('claude', 'codex', 'antigravity', 'other'), native: bool, remote: bool, restart: bool,
  },
  'follow-up': {
    kind: oneOf('follow-up'), id: keyed, date, host, task: keyed, role: oneOf('review', 'implementation', 'design', 'research', 'test', 'general'),
    n: count, mode: oneOf('queue', 'steer'), afterHandback: bool, chars: count, source, send: keyed,
  },
  'delegate-cancel': { kind: oneOf('delegate-cancel'), id: keyed, date, task: keyed },
  'other-send': { kind: oneOf('other-send'), id: keyed, date, send: keyed },
  prompt: { kind: oneOf('prompt'), date, session: keyed, sharedGuidance: nullable(listOf(recordId)), projectGuidance: nullable(count) },
  day: {
    kind: oneOf('day'), date, interactiveSessions: count, eligibleSessions: count, typedPrompts: count, scheduledRuns: count,
    excluded: countsOf('opening', 'outside-sources'), store: countsOf('active', 'candidate', 'standing', 'suppressed'), guidance: sessionRowFields.guidance,
  },
}

// The row as the plain JSON value its text would hold. Checking this copy, not the value passed in,
// means a getter, a proxy, or a toJSON cannot change the text after the check.
const plainCopy = (value) => {
  try {
    const text = JSON.stringify(value)
    return text === undefined ? undefined : JSON.parse(text)
  } catch {
    throw new Error('wire row cannot be written as JSON')
  }
}

/**
 * Serializes one wire row as JSON text, or throws. The row's JSON must match its kind's field list
 * exactly; the error names the kind and the first field that fails, never a value.
 */
export const serializeRow = (value) => {
  const row = plainCopy(value)
  const kind = row?.kind
  const fields = Object.hasOwn(rowKinds, kind) ? rowKinds[kind] : null
  if (!fields) throw new Error('wire row of an unknown kind')
  if (!exact(row, fields)) {
    const field = Reflect.ownKeys(row).find((name) => !Object.hasOwn(fields, name) || !fields[name](row[name])) ?? Object.keys(fields).find((name) => !Object.hasOwn(row, name))
    throw new Error(`wire row ${kind} fails at ${String(field)}`)
  }
  return JSON.stringify(row)
}

// The guidance IDs a Claude session was shown up to a prompt, from the hook log, or null when the
// session cannot be joined: Codex hook input carries no rollout ID.
const shownIds = ({ prompt, hooks }) => {
  const lines = prompt.host === 'claude' ? hooks.get(prompt.session) ?? null : null
  if (!lines) return null
  return [...new Set(lines.filter((line) => Date.parse(line.at) <= Date.parse(prompt.at)).flatMap((line) => line.ids ?? []))].filter(recordId).sort()
}

// The reasons the share rules count against a prompt's session under the strict and the relaxed
// shell rule, or `no-verdict` when it has none.
const promptReasons = ({ reading, prompt }) => {
  const share = reading.shares[prompt.session]
  return { strict: share?.strict ?? ['no-verdict'], relaxed: share?.relaxed ?? ['no-verdict'] }
}

// A prompt row is counts only: the shared guidance IDs the session was shown before it and a count
// of the project ones.
const promptRow = ({ prompt, keyOf, hooks, sharedIds }) => {
  const shown = shownIds({ prompt, hooks })
  return {
    kind: 'prompt', date: prompt.date, session: keyOf('session', prompt.session),
    sharedGuidance: shown && shown.filter((id) => sharedIds.has(id)), projectGuidance: shown && shown.filter((id) => !sharedIds.has(id)).length,
  }
}

const sessionWireRow = ({ row, keyOf }) => ({
  kind: 'session', ...pick(row, ['date', 'host', 'sessionKind', 'source', 'guidance', 'typedPrompts', 'turns', 'tools', 'wallMinutes', 'transcriptRows', 'models']), session: keyOf('session', row.session),
})

const reviewWireRow = ({ row, keyOf }) => ({
  kind: 'review-round', id: keyOf('review', row.id), date: row.date, host: row.host, session: keyOf('session', row.session), reviewKind: row.reviewKind,
  run: keyOf('run', row.run), round: row.round, pr: row.pr === null ? null : keyOf('pr', row.pr),
  findings: row.findings, newFindings: row.newFindings, preventable: row.preventable, verdict: row.verdict,
})

const delegateWireRow = ({ row, keyOf }) => {
  const base = { kind: row.kind, id: keyOf('delegate', row.id), date: row.date }
  if (row.kind === 'delegate') {
    return { ...base, host: row.host, session: keyOf('session', row.session), task: keyOf('task', row.task), ...pick(row, ['role', 'group', 'provider', 'native', 'remote', 'restart']) }
  }
  if (row.kind === 'follow-up') {
    return { ...base, host: row.host, task: keyOf('task', row.task), ...pick(row, ['role', 'n', 'mode', 'afterHandback', 'chars', 'source']), send: keyOf('send', row.send) }
  }
  return row.kind === 'delegate-cancel' ? { ...base, task: keyOf('task', row.task) } : { ...base, send: keyOf('send', row.send) }
}

const dayWireRow = ({ reading, snapshot, observations }) => ({
  kind: 'day',
  date: reading.date,
  interactiveSessions: reading.day.sessions.length,
  eligibleSessions: reading.day.sessions.filter(({ eligible }) => eligible).length,
  typedPrompts: reading.day.typedPrompts,
  scheduledRuns: reading.day.scheduledRuns,
  excluded: { opening: reading.day.excluded.opening ?? 0, 'outside-sources': reading.day.excluded['outside-sources'] ?? 0 },
  store: storeCounts(snapshot),
  guidance: observations.at(-1)?.revision ?? 'unknown',
})

/**
 * The rows of a night that may leave this machine, each serialized: the date's day row, session
 * rows, review rounds, delegate rows, and one counts-only prompt row per eligible typed prompt.
 */
export const wireRows = ({ reading, key, hooks, snapshot, observations }) => {
  const keyOf = (kind, value) => `k:${createHmac('sha256', key).update(`${kind}\0${value}`).digest('hex')}`
  const sharedIds = new Set(snapshot.guidance.filter((record) => record.scope.kind === 'shared').map(({ id }) => id))
  const onDate = ({ date: day }) => day === reading.date
  return [
    dayWireRow({ reading, snapshot, observations }),
    ...reading.sessions.filter(onDate).map((row) => sessionWireRow({ row, keyOf })),
    ...reading.reviews.map((row) => reviewWireRow({ row, keyOf })),
    ...reading.delegates.filter(onDate).map((row) => delegateWireRow({ row, keyOf })),
    ...reading.day.prompts.map((prompt) => promptRow({ prompt: { ...prompt, date: reading.date }, keyOf, hooks, sharedIds })),
  ].map(serializeRow)
}

const reasonCounts = (verdicts) => {
  const counts = {}
  for (const reason of verdicts.flat()) counts[reason] = (counts[reason] ?? 0) + 1
  return Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)))
}

/**
 * How many of the sessions with prompt rows on the date each shell rule would restrict, and for
 * which reasons: a measurement of how much typed text the share rules would let a later hub
 * receive, to compare the strict rule with the relaxed one. A session counts as restricted when
 * any of its prompts has a reason (promptReasons). A session that started earlier counts when it
 * has a prompt on the date. No rule decides what leaves: every prompt row is counts only.
 */
const shareRuleCounts = ({ reading }) => {
  const sessions = new Map()
  for (const prompt of reading.day.prompts) {
    const reasons = promptReasons({ reading, prompt })
    const seen = sessions.get(prompt.session) ?? { strict: new Set(), relaxed: new Set() }
    for (const name of ['strict', 'relaxed']) for (const reason of reasons[name]) seen[name].add(reason)
    sessions.set(prompt.session, seen)
  }
  const rule = (name) => {
    const verdicts = [...sessions.values()].map((reasons) => [...reasons[name]])
    return { restricted: verdicts.filter((reasons) => reasons.length > 0).length, reasons: reasonCounts(verdicts) }
  }
  return { sessions: sessions.size, strict: rule('strict'), relaxed: rule('relaxed') }
}

// What a failure may say about itself: a system error's code, or the name of its error class. Its
// message may quote a path or a file, so it is never shown.
const failureKind = (error) => systemCode(error) ?? (error instanceof Error ? error.constructor.name : typeof error)

/**
 * Shows what a night would send without sending or storing anything: the wire rows of its activity
 * date and the share rule counts. It reads the transcripts, the store, and the hook log, and it
 * writes only the wire key, once. Every failure prints one fixed message with only its kind.
 */
export const previewNight = (options) => {
  try {
    return preview(options)
  } catch (error) {
    throw new Error(`read --print failed (${failureKind(error)}); check the nightly config, the memory store, the hook log, and ${keyName}, which must be a regular file with mode 0600`)
  }
}

const preview = ({ guideRoot, night = null, now = Date.now() }) => {
  const paths = dreamPaths(guideRoot)
  const config = readDreamConfig(paths)
  if (!config) return { status: 'not-configured' }
  const observations = observeGuidance({ observations: loadState(paths).guidanceObservations, commit: appliedGuidanceCommit(), now })
  const tonight = night ?? localDate(now)
  const reading = readNight({ config, date: dateBefore({ date: tonight, days: 1 }), night: tonight, observations, keyFile: paths.wireKey })
  const key = wireKey({ guideRoot })
  const rows = wireRows({ reading, key, hooks: hookSessions(readHookLog(paths.hookLog)), snapshot: storeSnapshot({ guideRoot }), observations })
  return { night: tonight, date: reading.date, rows: rows.map((row) => JSON.parse(row)), shareRules: shareRuleCounts({ reading }) }
}
