// Ledger rows, the daily metrics row, proposals for the queue, and the import of audit metrics.
// Every row holds counts, IDs, hashes, theme keys, and scrubbed paraphrases only.
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { namesWorkContext } from './dream-text.mjs'
import { dateBefore, isoWeek, localDate, readJsonl } from './dream-state.mjs'
import { reviewSummary } from './dream-reviews.mjs'

const dayMs = 24 * 60 * 60 * 1000

/** Hook-log lines, from the monthly files. */
export const readHookLog = (dir) => (existsSync(dir)
  ? readdirSync(dir).filter((name) => /^\d{4}-\d{2}\.jsonl$/u.test(name)).sort().flatMap((name) => readJsonl(join(dir, name)))
  : [])

/** Hook-log lines grouped by session hash. */
export const hookSessions = (lines) => {
  const sessions = new Map()
  for (const line of lines) {
    if (typeof line?.session !== 'string') continue
    sessions.set(line.session, [...(sessions.get(line.session) ?? []), line])
  }
  return sessions
}

const shownBefore = ({ lines, recordId, at }) => lines.some((line) => Date.parse(line.at) <= Date.parse(at) && (line.ids ?? []).includes(recordId))

// A Claude transcript is joined to the hook log by the hash of its session ID. Codex hook input
// has not been shown to carry the rollout ID, so a Codex join is never trusted.
const joinedLines = ({ host, session, hooks }) => (host === 'claude' ? hooks.get(session) ?? null : null)

/**
 * Classifies one scored correction against the store: a miss (a record active before it was
 * typed: shown, not_shown, or unknown when the session cannot be joined) or a capture (its record
 * was created within a day after).
 */
export const missAndCapture = ({ row, records, hooks }) => {
  const record = row.durable && row.recordId ? records.get(row.recordId) : null
  if (!record) return { miss: null, captured: false, priorRecord: false }
  const created = Date.parse(record.createdAt)
  const at = Date.parse(row.at)
  if (created < at) {
    const lines = joinedLines({ host: row.host, session: row.session, hooks })
    const miss = lines ? (shownBefore({ lines, recordId: record.id, at: row.at }) ? 'shown' : 'not_shown') : 'unknown'
    return { miss, captured: false, priorRecord: true }
  }
  return { miss: null, captured: created - at <= dayMs, priorRecord: false }
}

/**
 * The scope a capture proposal would take. A personal source proposes shared guidance. A work
 * source proposes shared guidance only when the classifier judged it general and the text names
 * no deny term of any source, ticket key, URL, or email; otherwise it stays with the project.
 */
export const proposalScope = ({ source, generality, paraphrase, denyTerms }) => {
  if (!source.work) return 'shared'
  if (generality !== 'general') return 'project'
  return namesWorkContext({ text: paraphrase, denyTerms }) ? 'project' : 'shared'
}

/** A ledger row for one classified prompt. */
export const promptRow = ({ item, result, meta, records, hooks, targetKeys }) => {
  const base = {
    id: item.id,
    kind: 'prompt',
    night: meta.night,
    date: meta.date,
    at: meta.at,
    host: meta.host,
    session: meta.session,
    source: meta.source.work ? 'work' : 'personal',
    correction: result.correction,
    durable: result.durable,
    theme: result.correction ? result.theme : null,
    target: result.correction && result.durable && targetKeys.has(result.theme),
    recordId: result.recordId,
    confidence: result.confidence,
    paraphrase: result.correction ? meta.scrub(result.paraphrase) : null,
    generality: meta.source.work ? result.generality : null,
  }
  // The theme key becomes the subject key, so the guard reads it with the paraphrase. The scrub
  // leaves a placeholder for what it removed, which the guard also counts.
  const scope = base.durable ? proposalScope({ source: meta.source, generality: base.generality, paraphrase: `${base.paraphrase ?? ''} ${base.theme ?? ''}`, denyTerms: meta.denyTerms }) : null
  return { ...base, scope, ...missAndCapture({ row: base, records, hooks }) }
}

const bucketOf = (prompts) => (prompts <= 1 ? '1' : prompts <= 5 ? '2-5' : '6+')

const percentile = ({ values, share }) => {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor((sorted.length - 1) * share)]
}

/**
 * Hook characters given to the model per main-thread session whose first hook call fell on the date and that
 * had at least one typed prompt: median and p90 by host and typed-prompt bucket. Only the date's
 * events count, so a session that continues later never changes a past night's row.
 */
const hookChars = ({ hooks, date }) => {
  const groups = new Map()
  for (const session of hooks.values()) {
    if (localDate(session[0].at) !== date || !session.some((line) => line.mainThread)) continue
    const lines = session.filter((line) => localDate(line.at) === date)
    const typed = lines.filter((line) => line.event === 'UserPromptSubmit' && line.typed === true).length
    if (typed === 0) continue
    const key = `${lines[0].host}\0${bucketOf(typed)}`
    // Model context only: a user-visible message, such as the morning report, is not given to the model.
    groups.set(key, [...(groups.get(key) ?? []), lines.reduce((sum, line) => sum + (line.contextChars ?? 0), 0)])
  }
  return [...groups].map(([key, values]) => {
    const [host, bucket] = key.split('\0')
    return { host, bucket, sessions: values.length, median: percentile({ values, share: 0.5 }), p90: percentile({ values, share: 0.9 }) }
  }).sort((a, b) => `${a.host}${a.bucket}`.localeCompare(`${b.host}${b.bucket}`))
}

const count = (rows, test) => rows.filter(test).length
const per100 = ({ part, whole }) => (whole ? Number(((100 * part) / whole).toFixed(1)) : null)

const correctionCounts = (rows) => ({
  corrections: count(rows, (row) => row.correction),
  durable: count(rows, (row) => row.durable),
  target_theme_corrections: count(rows, (row) => row.target),
})

const sourceSplit = ({ sessions, prompts, scored }) => Object.fromEntries(['work', 'personal'].map((kind) => [kind, {
  sessions: count(sessions, (session) => (session.source?.work ? 'work' : 'personal') === kind),
  prompts: count(prompts, (prompt) => prompt.source === kind),
  ...correctionCounts(scored.filter((row) => row.source === kind)),
}]))

// The fields of a daily row that come from the date's scored prompts.
const scoredFields = (scored) => {
  const durableNoPrior = scored.filter((row) => row.durable && !row.priorRecord)
  const misses = scored.filter((row) => row.miss)
  return {
    ...correctionCounts(scored),
    corrections_per_100_prompts: per100({ part: count(scored, (row) => row.correction), whole: scored.length }),
    r10_misses: { shown: count(misses, (row) => row.miss === 'shown'), not_shown: count(misses, (row) => row.miss === 'not_shown'), unknown: count(misses, (row) => row.miss === 'unknown') },
    captured: count(scored, (row) => row.captured),
    capture_share: durableNoPrior.length ? Number((count(durableNoPrior, (row) => row.captured) / durableNoPrior.length).toFixed(2)) : null,
    capture_base: durableNoPrior.length,
    scored_prompts: scored.length,
  }
}

/** A daily row again after late results for its date: the scored fields are recomputed, the rest kept. */
export const rescoredRow = ({ row, scored }) => ({
  ...row,
  ...scoredFields(scored),
  by_source: Object.fromEntries(Object.entries(row.by_source).map(([kind, split]) => [kind, { ...split, ...correctionCounts(scored.filter((entry) => entry.source === kind)) }])),
})

/**
 * The daily row, with the audit's metric names, for the activity date. `sessions` are the
 * interactive sessions with a typed prompt that day, `prompts` their eligible prompts, and
 * `scored` the ledger prompt rows for the date.
 */
export const dailyRow = ({ date, night, deterministic, scored, reviews, hooks, store, model, delegation }) => {
  const { sessions, prompts, scheduledRuns, typedPrompts, excluded, unjoined } = deterministic
  return {
    instrument: 'nightly',
    date,
    night,
    week: isoWeek(date),
    interactive_sessions: sessions.length,
    scheduled_runs: scheduledRuns,
    user_prompts: typedPrompts,
    ...scoredFields(scored),
    ...reviewSummary(reviews),
    eligible_sessions: count(sessions, (session) => session.eligible),
    eligible_prompts: prompts.length,
    hook_chars: hookChars({ hooks, date }),
    unjoined_sessions: unjoined,
    excluded,
    by_source: sourceSplit({ sessions: sessions.filter((session) => session.eligible), prompts, scored }),
    store,
    changes: { approved: 0, undone: 0 },
    model,
    delegation,
  }
}

/** Counts of the store: active and candidate records, standing IDs, and suppressed fingerprints. */
export const storeCounts = (snapshot) => ({
  active: count(snapshot.guidance, (record) => record.status === 'active'),
  candidate: count(snapshot.guidance, (record) => record.status === 'candidate'),
  standing: snapshot.standing.length,
  suppressed: snapshot.suppressed.size,
})

const recentlyWithdrawn = ({ snapshot, now }) => new Set(snapshot.guidance
  .filter((record) => record.status === 'withdrawn' && now - Date.parse(record.updatedAt) <= 30 * dayMs)
  .map((record) => record.subjectKey))

const captureSubmission = (row) => ({
  schemaVersion: 1,
  decision: 'capture',
  confidence: row.confidence,
  scope: row.scope,
  subjectKey: row.theme,
  learning: row.paraphrase,
  evidence: { summary: 'The nightly report found a durable correction with no stored record.', pointers: [{ kind: 'manual', sourceLabel: 'Nightly report' }] },
})

const captureProposals = ({ rows, withdrawn }) => {
  const byTheme = new Map()
  for (const row of rows) {
    if (!row.durable || row.recordId || row.captured || !row.theme || !row.paraphrase || withdrawn.has(row.theme)) continue
    if (!byTheme.has(row.theme)) byTheme.set(row.theme, row)
  }
  return [...byTheme.values()].map((row) => ({
    id: `capture:${row.theme}`,
    kind: 'capture',
    source: row.source,
    generality: row.generality,
    scope: row.scope,
    theme: row.theme,
    submission: captureSubmission(row),
  }))
}

// A shared record missed while not shown in two distinct sessions is proposed as standing. A miss
// from a work session counts only when the classifier judged the preference general.
const standingProposals = ({ rows, snapshot }) => {
  const sessions = new Map()
  for (const row of rows.filter((entry) => entry.miss === 'not_shown' && (entry.source === 'personal' || entry.generality === 'general'))) {
    sessions.set(row.recordId, new Set([...(sessions.get(row.recordId) ?? []), row.session]))
  }
  const standing = new Set(snapshot.standing)
  return [...sessions].filter(([recordId, seen]) => {
    const record = snapshot.guidance.find(({ id }) => id === recordId)
    return seen.size >= 2 && record?.scope.kind === 'shared' && record.status === 'active' && !standing.has(recordId) && !snapshot.suppressed.has(record.fingerprint)
  }).map(([recordId, seen]) => ({ id: `standing:${recordId.slice('guidance:v1:'.length, 'guidance:v1:'.length + 12)}`, kind: 'standing', recordId, sessions: seen.size, theme: rows.find((row) => row.recordId === recordId)?.theme ?? null }))
}

// A lesson for delegation, from durable follow-up corrections with one cause and target in two
// distinct delegates. A brief lesson carries ready submit input; a worker lesson is listed only,
// since the place to apply it is roles.md, which the job never edits. A project-scoped row keeps
// the proposal with the project.
const delegationProposals = ({ rows }) => {
  const groups = Map.groupBy(rows.filter((row) => row.durable && row.target && row.paraphrase), (row) => `${row.cause}:${row.target}`)
  return [...groups].filter(([, list]) => new Set(list.map(({ task }) => task)).size >= 2).map(([key, list]) => {
    const [row] = list
    const scope = list.some((entry) => entry.scope === 'project') ? 'project' : 'shared'
    const base = { id: `delegation:${key}`, kind: 'delegation', cause: row.cause, target: row.target, delegates: new Set(list.map(({ task }) => task)).size, source: list.some((entry) => entry.source === 'work') ? 'work' : 'personal', scope }
    if (row.target === 'worker') return { ...base, paraphrase: row.paraphrase, applyIn: 'roles.md' }
    return { ...base, submission: { ...captureSubmission({ ...row, scope, theme: 'delegation' }), evidence: { summary: 'The nightly report found the same durable follow-up correction in two delegates.', pointers: [{ kind: 'manual', sourceLabel: 'Nightly report' }] } } }
  })
}

const queueLimit = 5
const queueDays = 30

/**
 * Updates the queue: items older than 30 days expire and are logged; open items stay; new
 * proposals fill the free places up to five. Proposals come from the last 30 days of the ledger.
 */
export const nextQueue = ({ queue, ledger, snapshot, now }) => {
  const within = (row) => now - Date.parse(row.at) <= queueDays * dayMs
  const recent = ledger.filter((row) => row.kind === 'prompt' && within(row))
  const proposals = [
    ...standingProposals({ rows: recent, snapshot }),
    ...captureProposals({ rows: recent, withdrawn: recentlyWithdrawn({ snapshot, now }) }),
    ...delegationProposals({ rows: ledger.filter((row) => row.kind === 'follow-up-class' && within(row)) }),
  ]
  const expired = queue.items.filter((item) => now - Date.parse(item.createdAt) > queueDays * dayMs)
  const kept = queue.items.filter((item) => !expired.includes(item))
  const known = new Set([...kept, ...expired].map(({ id }) => id))
  const added = proposals.filter(({ id }) => !known.has(id)).slice(0, Math.max(0, queueLimit - kept.length))
    .map((item) => ({ ...item, createdAt: new Date(now).toISOString() }))
  return {
    schemaVersion: 1,
    items: [...kept, ...added],
    expired: [...queue.expired, ...expired.map(({ id }) => ({ id, at: new Date(now).toISOString() }))].slice(-50),
    added: added.length,
  }
}

/** Keeps ledger rows from the last 180 days. */
export const retainedLedger = ({ rows, today }) => rows.filter((row) => row.date >= dateBefore({ date: today, days: 180 }))

const auditWeek = (label) => (/^\d{4}-W\d{2}$/u.test(label) ? label : /^\d{4}-\d{2}-\d{2}$/u.test(label) ? isoWeek(label) : null)

/**
 * Turns an audit metrics file (the metrics-spec shape) into weekly rows marked `instrument: audit`.
 * A week given as a Monday date becomes its ISO week. Rows are context only and never a gate.
 */
export const auditRows = ({ file, label }) => {
  if (!Array.isArray(file?.weeks)) throw new Error('an audit metrics file needs a weeks list')
  return file.weeks.map((week) => {
    const iso = auditWeek(String(week.week))
    if (!iso) throw new Error(`week ${String(week.week).slice(0, 20)} is neither an ISO week nor a date`)
    return { ...week, instrument: 'audit', week: iso, machine: label }
  })
}
