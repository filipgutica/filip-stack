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
import { observeGuidance } from './dream-sessions.mjs'
import { serializeEnvelope, serializeRow } from './dream-wire-schema.mjs'
export { serializeRow } from './dream-wire-schema.mjs'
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

const pick = (fields, names) => Object.fromEntries(names.map((name) => [name, fields[name]]))
const recordId = (value) => typeof value === 'string' && /^guidance:v1:[0-9a-f]{64}$/u.test(value)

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
const promptCounts = ({ prompt, hooks, sharedIds }) => {
  const shown = shownIds({ prompt, hooks })
  return {
    session: prompt.session,
    sharedGuidance: shown && shown.filter((id) => sharedIds.has(id)),
    projectGuidance: shown && shown.filter((id) => !sharedIds.has(id)).length,
  }
}

const wirePrompt = ({ prompt, date, keyOf }) => ({
  kind: 'prompt', date, session: keyOf('session', prompt.session),
  sharedGuidance: prompt.sharedGuidance, projectGuidance: prompt.projectGuidance,
})

export const measuredPrompts = ({ reading, hooks, snapshot }) => {
  const sharedIds = new Set(snapshot.guidance.filter((record) => record.scope.kind === 'shared').map(({ id }) => id))
  return reading.day.prompts.map((prompt) => promptCounts({ prompt, hooks, sharedIds }))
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
  eligiblePrompts: reading.day.prompts.length,
  scheduledRuns: reading.day.scheduledRuns,
  excluded: { opening: reading.day.excluded.opening ?? 0, 'outside-sources': reading.day.excluded['outside-sources'] ?? 0 },
  store: storeCounts(snapshot),
  guidance: observations.at(-1)?.revision ?? 'unknown',
})

/**
 * The rows of a night that may leave this machine, each serialized: the date's day row, session
 * rows, review rounds, delegate rows, and one counts-only prompt row per eligible typed prompt.
 */
const keyedIds = (key) => (kind, value) => `k:${createHmac('sha256', key).update(`${kind}\0${value}`).digest('hex')}`

const wireFacts = ({ sessions, reviews, delegates, date, keyOf }) => {
  const onDate = (row) => row.date === date
  return [
    ...sessions.filter(onDate).map((row) => sessionWireRow({ row, keyOf })),
    ...reviews.filter(onDate).map((row) => reviewWireRow({ row, keyOf })),
    ...delegates.filter(onDate).map((row) => delegateWireRow({ row, keyOf })),
  ]
}

export const wireRows = ({ reading, key, hooks, snapshot, observations }) => {
  const keyOf = keyedIds(key)
  return [
    dayWireRow({ reading, snapshot, observations }),
    ...wireFacts({ ...reading, keyOf }),
    ...measuredPrompts({ reading, hooks, snapshot }).map((prompt) => wirePrompt({ prompt, date: reading.date, keyOf })),
  ].map(serializeRow)
}


/** Serializes historical facts with the same field lists and HMAC namespace as a live reading. */
export const wireLedger = ({ metric, ledger, key, escaped }) => {
  const { date } = metric
  const keyOf = keyedIds(key)
  const sessions = ledger.filter(({ kind }) => kind === 'session')
  const measured = ledger.find(({ kind }) => kind === 'ingest-prompts')
  if (measured && measured.prompts.length !== metric.eligible_prompts) throw new Error('prompt counts do not match the nightly measurement')
  const day = {
    kind: 'day', date, interactiveSessions: metric.interactive_sessions, eligibleSessions: metric.eligible_sessions,
    typedPrompts: metric.user_prompts, eligiblePrompts: metric.eligible_prompts, scheduledRuns: metric.scheduled_runs,
    excluded: { opening: metric.excluded.opening ?? 0, 'outside-sources': metric.excluded['outside-sources'] ?? 0 },
    store: metric.store, guidance: measured?.guidance ?? sessions.at(-1)?.guidance ?? 'unknown',
  }
  // Pre-ingest ledgers have detail rows only for scored prompts. Their aggregate still counts
  // every eligible prompt.
  const prompts = measured?.prompts ?? ledger.filter(({ kind }) => kind === 'prompt').map(({ session }) => ({
    session, sharedGuidance: null, projectGuidance: null,
  }))
  const facts = wireFacts({
    date, keyOf, sessions, reviews: ledger.filter(({ kind }) => kind === 'review-round'),
    delegates: ledger.filter(({ kind }) => ['delegate', 'follow-up', 'delegate-cancel', 'other-send'].includes(kind)),
  })
  return serializeEnvelope({ date, rows: [day, ...facts, ...prompts.map((prompt) => wirePrompt({ prompt, date, keyOf })), ...escaped.map(({ week, escapedFixes, reviewedPrs, pending }) => ({
    kind: 'escaped-fixes', date, week, fixes: escapedFixes, reviewed: reviewedPrs, pending,
  }))] })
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

const preview = ({ guideRoot, night = null, now = Date.now(), savedEnvelope }) => {
  const paths = dreamPaths(guideRoot)
  const tonight = night ?? localDate(now)
  const date = dateBefore({ date: tonight, days: 1 })
  const saved = savedEnvelope?.({ paths, date, today: localDate(now) })
  const config = readDreamConfig(paths)
  if (!config) return saved ? { night: tonight, ...saved } : { status: 'not-configured' }
  const observations = observeGuidance({ observations: loadState(paths).guidanceObservations, commit: appliedGuidanceCommit(), now })
  const reading = readNight({ config, date, night: tonight, observations, keyFile: paths.wireKey })
  const rows = saved?.rows ?? wireRows({
    reading, key: wireKey({ guideRoot }), hooks: hookSessions(readHookLog(paths.hookLog)), snapshot: storeSnapshot({ guideRoot }), observations,
  }).map((row) => JSON.parse(row))
  return { night: tonight, date, rows, shareRules: shareRuleCounts({ reading }) }
}
