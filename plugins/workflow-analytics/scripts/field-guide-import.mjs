// The only code in workflow-analytics that reads Field Guide's files: its dream config, and the
// legacy ledgers that v6.64.0 writes under <guide-root>/dream. It copies an allowlisted projection
// into whole migrated days. Paraphrases, record IDs, repositories, revisions, and prompt rows
// are never read into a row, and deny terms are never copied.
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import { readJson } from './client-files.mjs'
import { cutoffDate, getState, reviewedCutoffDate, setState, writeLedger } from './client-ledger.mjs'
import { localDate } from './dream-calendar.mjs'
import { expandHome } from './dream-reader.mjs'
import { encodeDay } from './dream-wire.mjs'
import { wireDate } from './dream-wire-schema.mjs'

/** The dream sources (root and work flag only) and `since` from a Field Guide config. */
export const fieldGuideSources = (guideRoot) => {
  const dream = readJson(join(guideRoot, 'config.json'))?.dream
  if (!Array.isArray(dream?.sources) || dream.sources.length === 0) throw new Error('the Field Guide config has no dream sources')
  const sources = dream.sources.map((source) => {
    const root = typeof source?.root === 'string' ? expandHome(source.root.trim()) : ''
    if (!isAbsolute(root)) throw new Error('a Field Guide source root must be absolute or start at ~')
    return { root: resolve(root), work: source?.work === true }
  })
  const since = dream.since ?? null
  if (since !== null && !wireDate(since)) throw new Error('the Field Guide since must be YYYY-MM-DD')
  return { sources, since }
}

const readJsonl = (path) => {
  let text
  try {
    text = readFileSync(path, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
  // An interrupted append can leave a torn last line; Field Guide skips such lines too.
  return text.split('\n').flatMap((line) => {
    try {
      return line.trim() ? [JSON.parse(line)] : []
    } catch {
      return []
    }
  })
}

const legacyReviewKinds = { 'sol-loop': 'review-loop', council: 'review-panel' }
// The legacy row kinds a day keeps. Every other kind, `prompt` and `ingest-prompts` among them, is
// dropped whole. `encodeDay` copies only each kind's wire fields, keys each identifier, and
// validates the row, so `night`, `at`, `repo`, `guidance`, and `paraphrase` never reach a day.
const legacyKinds = new Set(['session', 'review-round', 'delegate', 'follow-up', 'delegate-cancel', 'other-send'])

// Field Guide rewrites a session row and can append a row again; per date, the last copy wins. A
// row without a string date belongs to no day. A row whose identifier is not a non-empty string
// marks its date invalid, before it can build a key, so only that day is skipped.
const ledgerFacts = (rows) => {
  const latest = new Map()
  const invalid = new Map()
  for (const row of rows) {
    if (!legacyKinds.has(row?.kind) || typeof row.date !== 'string') continue
    if (typeof row.id !== 'string' || row.id === '') {
      invalid.set(row.date, `a legacy ${row.kind} row has an invalid identifier`)
      continue
    }
    const projected = row.kind === 'review-round' ? { ...row, reviewKind: typeof row.reviewKind === 'string' && Object.hasOwn(legacyReviewKinds, row.reviewKind) ? legacyReviewKinds[row.reviewKind] : row.reviewKind } : row
    latest.set(`${row.kind}\0${row.id}\0${row.date}`, projected)
  }
  return { facts: Map.groupBy(latest.values(), ({ date }) => date), invalid }
}

const dayRow = (metric) => ({
  kind: 'day', date: metric.date, collectorRelease: 'unknown',
  interactiveSessions: metric.interactive_sessions, eligibleSessions: metric.eligible_sessions,
  typedPrompts: metric.user_prompts, eligiblePrompts: metric.eligible_prompts, scheduledRuns: metric.scheduled_runs,
  excluded: { opening: metric.excluded?.opening ?? 0, 'outside-sources': metric.excluded?.['outside-sources'] ?? 0 },
})

const count = (value) => Number.isSafeInteger(value) && value >= 0
const validWeek = (entry) => typeof entry?.week === 'string' && /^\d{4}-W(?:0[1-9]|[1-4]\d|5[0-3])$/u.test(entry.week)
  && count(entry.escapedFixes) && count(entry.reviewedPrs) && count(entry.pending)

// Escaped fixes per week, without the reviewed pull requests. A malformed week is left out; nothing
// from it is echoed.
const escapedWeekRows = ({ escaped, date }) => {
  const weeks = escaped?.status === 'measured' && Array.isArray(escaped.weeks) ? escaped.weeks : []
  return weeks.filter(validWeek).map((week) => ({ kind: 'escaped-fixes', date, week: week.week, fixes: week.escapedFixes, reviewed: week.reviewedPrs, pending: week.pending }))
}

// A metrics row that holds its date's escaped fixes carries them. Before Field Guide wrote them
// there, only the last measured date carried review-value.json's; a malformed file gives none.
const escapedRows = ({ dream, metric, date, latest }) => {
  if (Object.hasOwn(metric, 'escaped')) return escapedWeekRows({ escaped: metric.escaped, date })
  if (date !== latest) return []
  try {
    return escapedWeekRows({ escaped: readJson(join(dream, 'review-value.json'))?.escaped, date })
  } catch {
    return []
  }
}

// The measured dates of a guide root and a function that encodes one of them as a wire day.
const readLegacy = (guideRoot) => {
  const dream = join(guideRoot, 'dream')
  // A date is measured when it has a nightly metrics row with workflow counts; a rescored night
  // appends a newer one. Every release from v6.56.0 to v6.77.1 wrote `sol_loop_runs` on such a
  // row. `delegation` is no marker: after a rollback, an earlier release rewrites a row the
  // cutover release replayed with `delegation` but no review counts. A row a backfill wrote for a
  // date no night measured has no session, review, or delegate rows. From the release that handed
  // workflow counts to this plugin, Field Guide writes rows without `sol_loop_runs`: such a date is
  // left to native collection, and a replayed night's row leaves the earlier measured row in place.
  const workflowMeasured = (row) => Object.hasOwn(row, 'sol_loop_runs')
  const metrics = new Map(readJsonl(join(dream, 'metrics.jsonl'))
    .filter((row) => row?.instrument === 'nightly' && row.backfilled !== true && workflowMeasured(row) && wireDate(row.date))
    .map((row) => [row.date, row]))
  const { facts, invalid } = ledgerFacts(readJsonl(join(dream, 'ledger.jsonl')))
  const latest = [...metrics.keys()].sort().at(-1)
  const encode = ({ key, date }) => {
    if (invalid.has(date)) throw new Error(invalid.get(date))
    return encodeDay({
      key, day: dayRow(metrics.get(date)), facts: [...(facts.get(date) ?? []), ...escapedRows({ dream, metric: metrics.get(date), date, latest })],
    })
  }
  return { metrics, encode }
}

/**
 * Writes each retained date that Field Guide measured as a migrated day: one atomic write, never
 * over a day that exists. A date whose rows fail the wire schema stays missing for `backfill`.
 */
export const importFieldGuide = ({ db, key, guideRoot, since }) => {
  const { metrics, encode } = readLegacy(guideRoot)
  const today = localDate(Date.now())
  const dates = [...metrics.keys()].filter((date) => date >= cutoffDate() && date < today && (!since || date >= since)).sort()
  const skipped = []
  const days = dates.flatMap((date) => {
    try {
      return [{ date, text: encode({ key, date }) }]
    } catch (error) {
      skipped.push({ date, reason: error.message })
      return []
    }
  })
  const insert = db.prepare("INSERT INTO days (date, owner, body) VALUES (?, 'migrated', ?) ON CONFLICT(date) DO NOTHING")
  const migrated = writeLedger({ db, action: () => days.filter(({ date, text }) => insert.run(date, text).changes).map(({ date }) => date) })
  return { status: 'imported', migrated, kept: days.length - migrated.length, skipped }
}

/**
 * Copies, once, the reviewed pull requests of Field Guide's retained review rounds into the
 * reviewed-PR store, so escaped fixes have the weeks before native collection. A date that
 * already has store rows keeps them. The pull requests stay in the local store only. While the
 * ledger is missing, nothing is marked done, so a later run copies it.
 */
export const seedReviewedPrs = ({ db, guideRoot }) => {
  const name = 'reviewedPrsSeeded'
  const ledger = join(guideRoot, 'dream', 'ledger.jsonl')
  if (getState(db, name) || !existsSync(ledger)) return
  const cutoff = reviewedCutoffDate()
  const rounds = readJsonl(ledger)
    .filter((row) => row?.kind === 'review-round' && wireDate(row.date) && row.date >= cutoff && typeof row.pr === 'string' && /^[^/#\s]+\/[^/#\s]+#\d+$/u.test(row.pr))
  writeLedger({ db, action: () => {
    const kept = new Set(db.prepare('SELECT DISTINCT date FROM reviewed_prs').all().map(({ date }) => date))
    const insert = db.prepare('INSERT OR IGNORE INTO reviewed_prs (date, pr) VALUES (?, ?)')
    for (const { date, pr } of rounds) if (!kept.has(date)) insert.run(date, pr)
    setState({ db, name, value: { at: new Date().toISOString(), rounds: rounds.length } })
  } })
}

/**
 * Field Guide's own rows for `dates`, as wire rows for the parity reference. Nothing is stored. A
 * throwaway key keeps which rows share an identifier, which is all the projections read.
 */
export const fieldGuideDays = ({ guideRoot, dates }) => {
  const { metrics, encode } = readLegacy(guideRoot)
  const key = randomBytes(32)
  return dates.map((date) => {
    if (!metrics.has(date)) throw new Error(`Field Guide did not measure ${date}`)
    return { date, rows: JSON.parse(encode({ key, date })).rows }
  })
}
