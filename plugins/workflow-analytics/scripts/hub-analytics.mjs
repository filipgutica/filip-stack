// Analytics operates on validated counts and projects no keyed identifiers into pages.
import { dateBefore, isoWeek, localDate } from './dream-calendar.mjs'
import { delegationBlock, delegationWeeks } from './dream-delegate-metrics.mjs'
import { reviewSummary } from './dream-review-metrics.mjs'
import { modelTokenTotals } from './dream-session-metrics.mjs'
import { ledgerDays } from './dream-wire-schema.mjs'

export const analyticsSchema = `
CREATE TABLE IF NOT EXISTS ingest_ledger (
  machine TEXT NOT NULL,
  date TEXT NOT NULL,
  rows TEXT NOT NULL,
  PRIMARY KEY (machine, date)
);
CREATE TABLE IF NOT EXISTS ingest_metrics (
  machine TEXT NOT NULL,
  date TEXT NOT NULL,
  metrics TEXT NOT NULL,
  PRIMARY KEY (machine, date)
);
CREATE TABLE IF NOT EXISTS ingest_machines (
  machine TEXT PRIMARY KEY,
  pushed_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS hub_reports (
  night TEXT PRIMARY KEY,
  activity_date TEXT NOT NULL,
  published_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS integration_field_guide (
  machine TEXT NOT NULL,
  date TEXT NOT NULL,
  body TEXT NOT NULL,
  PRIMARY KEY (machine, date)
);
CREATE INDEX IF NOT EXISTS ingest_metrics_date ON ingest_metrics (date);
CREATE INDEX IF NOT EXISTS ingest_ledger_date ON ingest_ledger (date);
`

const summarize = (rows) => {
  const day = rows.find(({ kind }) => kind === 'day')
  const sessions = rows.filter(({ kind }) => kind === 'session')
  const rounds = rows.filter(({ kind }) => kind === 'review-round')
  const reviews = reviewSummary(rounds)
  return {
    sessions: day.interactiveSessions, eligibleSessions: day.eligibleSessions,
    prompts: day.typedPrompts, eligiblePrompts: day.eligiblePrompts, excluded: day.excluded,
    collectorRelease: day.collectorRelease, scheduledRuns: day.scheduledRuns,
    reviews: { rounds: rounds.length, prs: reviews.prs_reviewed, roundsPerReviewLoopRun: reviews.rounds_per_run.mean },
    delegation: delegationBlock({ rows }),
    tokens: { personal: modelTokenTotals(sessions.filter(({ source }) => source === 'personal')), work: modelTokenTotals(sessions.filter(({ source }) => source === 'work')) },
    escaped: rows.filter(({ kind }) => kind === 'escaped-fixes').map(({ week, fixes, reviewed, pending }) => ({ week, fixes, reviewed, pending })),
  }
}

const transaction = (db, write) => {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = write()
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

export const storeIngest = ({ db, machine, text, now }) => transaction(db, () => {
  const { date, rows } = JSON.parse(text)
  const at = new Date(now).toISOString()
  // Equal dates are complete replacements, including when a retry follows a lost response.
  db.prepare(`INSERT INTO ingest_ledger VALUES (?, ?, ?)
    ON CONFLICT (machine, date) DO UPDATE SET rows = excluded.rows`).run(machine, date, JSON.stringify(rows))
  db.prepare(`INSERT INTO ingest_metrics VALUES (?, ?, ?)
    ON CONFLICT (machine, date) DO UPDATE SET metrics = excluded.metrics`).run(machine, date, JSON.stringify(summarize(rows)))
  db.prepare(`INSERT INTO ingest_machines VALUES (?, ?)
    ON CONFLICT (machine) DO UPDATE SET pushed_at = excluded.pushed_at`).run(machine, at)
  return { recorded: true }
})

// The Field Guide section's own rows: a core resend never reads or replaces them, and the reverse.
export const storeFieldGuide = ({ db, machine, text }) => {
  const { date } = JSON.parse(text)
  db.prepare(`INSERT INTO integration_field_guide VALUES (?, ?, ?)
    ON CONFLICT (machine, date) DO UPDATE SET body = excluded.body`).run(machine, date, text)
  return { recorded: true }
}

const dropFieldGuide = ({ db, machine }) => db.prepare('DELETE FROM integration_field_guide WHERE machine = ?').run(machine).changes

/** Deletes one machine's rows: everything, or with `integration` only that section's rows. */
export const dropMachine = ({ db, machine, integration }) => transaction(db, () => {
  if (integration) return { status: 'dropped', machine, integration, days: dropFieldGuide({ db, machine }) }
  const { changes } = db.prepare('DELETE FROM ingest_ledger WHERE machine = ?').run(machine)
  db.prepare('DELETE FROM ingest_metrics WHERE machine = ?').run(machine)
  db.prepare('DELETE FROM ingest_machines WHERE machine = ?').run(machine)
  return { status: 'dropped', machine, days: changes, fieldGuideDays: dropFieldGuide({ db, machine }) }
})

export const dreamOnHub = ({ db, now, reportHour, ifDue }) => transaction(db, () => {
  const night = localDate(now)
  const at = new Date(now).toISOString()
  const cutoff = dateBefore({ date: night, days: ledgerDays })
  db.prepare('DELETE FROM ingest_ledger WHERE date < ?').run(cutoff)
  db.prepare('DELETE FROM hub_reports WHERE night < ?').run(cutoff)
  db.prepare('DELETE FROM ingest_metrics WHERE date < ?').run(cutoff)
  db.prepare('DELETE FROM integration_field_guide WHERE date < ?').run(cutoff)
  db.prepare('DELETE FROM ingest_machines WHERE NOT EXISTS (SELECT 1 FROM ingest_ledger WHERE machine = ingest_machines.machine)').run()
  if (ifDue && new Date(now).getHours() < reportHour) return { status: 'not-due', night }
  const result = db.prepare('INSERT OR IGNORE INTO hub_reports VALUES (?, ?, ?)').run(night, dateBefore({ date: night, days: 1 }), at)
  return { status: result.changes ? 'published' : 'already-published', night }
})

export const reportStatus = (db) => {
  const report = db.prepare(`SELECT night, NOT EXISTS (
    SELECT 1 FROM ingest_metrics WHERE date = hub_reports.activity_date
  ) AS failed FROM hub_reports ORDER BY night DESC LIMIT 1`).get()
  return report ? { night: report.night, failed: Boolean(report.failed) } : null
}

const metricRows = (rows) => rows.map(({ machine, date, metrics }) => ({ machine, date, ...JSON.parse(metrics) }))

const weekStart = (date) => dateBefore({ date, days: (new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7 })

const tokenWeek = (days, source) => {
  const models = new Map()
  for (const day of days) {
    for (const { model, main, child } of day.tokens[source]) {
      const total = models.get(model) ?? { model, main: 0, child: 0 }
      total.main += main
      total.child += child
      models.set(model, total)
    }
  }
  return [...models.values()]
}

const reviewWeek = (rounds) => {
  const summary = reviewSummary(rounds)
  return { rounds: rounds.length, prs: summary.prs_reviewed, roundsPerReviewLoopRun: summary.rounds_per_run.mean }
}

const machineWeeks = ({ days, rows, machine }) => {
  const weeks = Map.groupBy(days, ({ date }) => isoWeek(date))
  const rounds = Map.groupBy(rows.filter(({ kind }) => kind === 'review-round'), ({ date }) => isoWeek(date))
  const delegates = new Map(delegationWeeks(rows).map(({ week, followUpsPerWork }) => [week, followUpsPerWork]))
  // Later measurement dates may carry updated escaped-fix totals for the same week.
  const escaped = new Map(days.flatMap((day) => day.escaped).map((entry) => [entry.week, entry]))
  return [...weeks].map(([week, days]) => ({
    machine, week,
    prompts: days.reduce((sum, day) => sum + day.prompts, 0),
    eligiblePrompts: days.reduce((sum, day) => sum + day.eligiblePrompts, 0),
    followUpsPerWork: delegates.get(week) ?? null,
    reviews: reviewWeek(rounds.get(week) ?? []),
    escaped: escaped.get(week) ?? null,
    tokens: { personal: tokenWeek(days, 'personal'), work: tokenWeek(days, 'work') },
  }))
}

const overview = (db) => {
  const start = dateBefore({ date: weekStart(localDate(Date.now())), days: 49 })
  const days = Map.groupBy(metricRows(db.prepare('SELECT * FROM ingest_metrics WHERE date >= ? ORDER BY date, machine').all(start)), ({ machine }) => machine)
  const rows = Map.groupBy(db.prepare(`
    SELECT machine, value FROM ingest_ledger, json_each(rows)
    WHERE date >= ? AND json_extract(value, '$.kind') IN ('review-round', 'delegate', 'follow-up', 'delegate-cancel')
    ORDER BY date, json_each.key
  `).all(start), ({ machine }) => machine)
  const machines = db.prepare(`
    SELECT machine AS label, pushed_at AS pushedAt, (
      SELECT json_extract(metrics, '$.collectorRelease') FROM ingest_metrics
      WHERE machine = ingest_machines.machine ORDER BY date DESC LIMIT 1
    ) AS collectorRelease FROM ingest_machines ORDER BY machine
  `).all()
  return {
    machines,
    weeks: machines.flatMap(({ label }) => machineWeeks({
      machine: label, days: days.get(label) ?? [], rows: (rows.get(label) ?? []).map(({ value }) => JSON.parse(value)),
    })),
  }
}

/** The counts the Log page shows for one session, review round, or delegate row. */
const logCounts = (row) => {
  if (row.kind === 'session') return { prompts: row.typedPrompts, turns: row.turns }
  if (row.kind === 'review-round') return { round: row.round, blockers: row.findings.blocker, should: row.findings.should }
  return { restarts: Number(row.restart) }
}
const logKinds = new Set(['session', 'review-round', 'delegate'])

// Project only the counts rendered in the log.
const activity = (db, start, end) => db.prepare(`
  WITH ranked AS (
    SELECT date, machine, value, json_extract(value, '$.kind') AS kind, json_each.key AS position,
      row_number() OVER (PARTITION BY machine, json_extract(value, '$.kind') ORDER BY date DESC, json_each.key DESC) AS rank
    FROM ingest_ledger, json_each(rows)
    WHERE date BETWEEN ? AND ? AND kind IN ('session', 'review-round', 'delegate')
  )
  SELECT date, machine, kind, value FROM ranked
  WHERE rank <= 100
  ORDER BY date DESC, machine, position DESC
`).all(start, end).map(({ value, ...row }) => ({ ...row, counts: logCounts(JSON.parse(value)) }))

const tally = (rows, keyOf) => Object.entries(Object.groupBy(rows, keyOf)).map(([key, group]) => `${key} ${group.length}`)
const sumCounts = (objects) => objects.reduce((sum, value) => Object.fromEntries(Object.entries(value).map(([key, n]) => [key, (sum[key] ?? 0) + n])), {})

const overviewKinds = new Set(['review-round', 'delegate', 'follow-up', 'delegate-cancel'])

// The Overview's weekly rows for these days, as the page computes them for one machine.
const weekLines = (days) => machineWeeks({
  machine: null,
  days: days.map(({ date, rows, summary = summarize(rows) }) => ({ date, ...summary })),
  rows: days.flatMap(({ rows }) => rows.filter(({ kind }) => overviewKinds.has(kind))),
}).map(({ machine, week, ...figures }) => `${week} week ${JSON.stringify(figures)}`)

/**
 * One machine's days as the sorted lines that parity compares with `diff -u`: the per-day summary
 * the hub stores for its pages, the breakdowns behind them, one line per Log entry, and the
 * Overview's weekly rows. A day's `summary` is the stored one, when the hub has it; otherwise it is
 * computed from the rows, as the hub would store it.
 */
export const parityLines = (days) => [...weekLines(days), ...days.flatMap(({ date, rows, summary = summarize(rows) }) => {
  const of = (kind) => rows.filter((row) => row.kind === kind)
  const rounds = of('review-round')
  return [
    // The collector release names who measured a day, not what it holds; the Field Guide reference has none.
    `summary ${JSON.stringify({ ...summary, collectorRelease: undefined })}`,
    ...tally(of('session'), ({ host, sessionKind, source }) => `sessions ${host}/${sessionKind}/${source}`),
    ...tally(rounds, ({ reviewKind, verdict }) => `rounds ${reviewKind}/${verdict}`),
    `findings ${JSON.stringify(sumCounts(rounds.map(({ findings }) => findings)))}`,
    `preventable ${JSON.stringify(sumCounts(rounds.map(({ preventable }) => preventable)))}`,
    ...tally(of('delegate'), ({ group, role, provider }) => `delegates ${group}/${role}/${provider}`),
    ...rows.filter(({ kind }) => logKinds.has(kind)).map((row) => `entry ${row.kind} ${JSON.stringify(logCounts(row))}`),
  ].map((line) => `${date} ${line}`)
})].sort()

const reports = ({ db, limit, start = '0000-00-00', end = '9999-12-31' }) => {
  const nights = db.prepare('SELECT * FROM hub_reports WHERE activity_date BETWEEN ? AND ? ORDER BY night DESC LIMIT ?').all(start, end, limit)
  const days = db.prepare('SELECT * FROM ingest_metrics WHERE date = ? ORDER BY machine')
  return nights.map(({ night, activity_date: date, published_at: publishedAt }) => ({
    night, date, week: isoWeek(date), publishedAt,
    machines: metricRows(days.all(date)).map(({ machine, sessions, prompts, eligiblePrompts, excluded, reviews, delegation }) => ({
      machine, sessions, prompts, eligiblePrompts, excluded, reviewRounds: reviews.rounds, workDelegates: delegation.delegates.work,
      reviewDelegates: delegation.delegates.review, followUps: delegation.follow_ups,
    })),
  }))
}

const log = (db, { start, end }) => ({
  activity: activity(db, start, end),
  nights: reports({ db, start, end, limit: ledgerDays }).map(({ night, machines }) => ({ night, machines: machines.length })),
  exclusions: db.prepare(`
    SELECT machine, sum(json_extract(metrics, '$.excluded.opening')) AS opening,
      sum(json_extract(metrics, '$.excluded.outside-sources')) AS outsideSources
    FROM ingest_metrics WHERE date BETWEEN ? AND ? GROUP BY machine ORDER BY machine
  `).all(start, end),
})

/** Whether any machine sent Field Guide rows inside the retention window; the navigation follows it. */
export const hasFieldGuide = (db) => Boolean(db.prepare('SELECT 1 FROM integration_field_guide WHERE date >= ? LIMIT 1')
  .get(dateBefore({ date: localDate(Date.now()), days: ledgerDays })))

// Each machine's last reported sync, with whether its revision is the highest any machine
// reported, and captures and misses by week across machines.
const fieldGuide = (db, period) => {
  const rows = db.prepare('SELECT machine, date, body FROM integration_field_guide WHERE date >= ? ORDER BY machine, date')
    .all(dateBefore({ date: localDate(Date.now()), days: ledgerDays })).map(({ machine, date, body }) => ({ machine, date, ...JSON.parse(body) }))
  const syncs = new Map()
  for (const { machine, sync } of rows) {
    if (!syncs.has(machine)) syncs.set(machine, null)
    if (sync && (!syncs.get(machine) || sync.at > syncs.get(machine).at)) syncs.set(machine, sync)
  }
  const highest = Math.max(-1, ...[...syncs.values()].map((sync) => sync?.revision ?? -1))
  const start = period?.start ?? dateBefore({ date: weekStart(localDate(Date.now())), days: 49 })
  const weeks = Map.groupBy(rows.filter(({ day, date }) => day && date >= start && (!period || date <= period.end)), ({ date }) => isoWeek(date))
  return {
    machines: [...syncs].map(([label, sync]) => ({ label, syncAt: sync?.at ?? null, revision: sync?.revision ?? null, highest: sync?.revision === highest })),
    weeks: [...weeks].sort(([a], [b]) => a.localeCompare(b)).map(([week, days]) => ({
      week, ...sumCounts(days.map(({ day: { captures, misses } }) => ({ captures, ...misses }))),
    })),
  }
}

export const analyticsPages = {
  '/overview': overview,
  '/log': log,
  '/reports': (db, period) => ({ reports: reports({ db, ...period, limit: ledgerDays }) }),
  '/field-guide': fieldGuide,
}
