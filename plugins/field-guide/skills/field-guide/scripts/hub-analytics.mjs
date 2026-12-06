// Analytics operates on validated wire rows in the hub database. Page projections omit all
// keyed identifiers, including identifiers for guidance shown to a restricted prompt.
import { dateBefore, isoWeek, localDate } from './dream-calendar.mjs'
import { delegationBlock, delegationWeeks } from './dream-delegate-metrics.mjs'
import { reviewSummary } from './dream-review-metrics.mjs'
import { modelTokenTotals, sessionBlock } from './dream-sessions.mjs'
import { envelopeDays, ledgerDays } from './dream-wire-schema.mjs'

export const analyticsSchema = `
CREATE TABLE IF NOT EXISTS ingest_envelopes (
  machine TEXT NOT NULL,
  date TEXT NOT NULL,
  received_at TEXT NOT NULL,
  envelope TEXT NOT NULL,
  PRIMARY KEY (machine, date)
);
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
CREATE INDEX IF NOT EXISTS ingest_metrics_date ON ingest_metrics (date);
CREATE INDEX IF NOT EXISTS ingest_ledger_date ON ingest_ledger (date);
`

const totalsFor = (sessions) => modelTokenTotals(sessionBlock(sessions))

const summarize = (rows) => {
  const day = rows.find(({ kind }) => kind === 'day')
  const sessions = rows.filter(({ kind }) => kind === 'session')
  const rounds = rows.filter(({ kind }) => kind === 'review-round')
  const reviews = reviewSummary(rounds)
  return {
    sessions: day.interactiveSessions, eligibleSessions: day.eligibleSessions,
    prompts: day.typedPrompts, eligiblePrompts: day.eligiblePrompts, excluded: day.excluded,
    guidance: day.guidance, scheduledRuns: day.scheduledRuns,
    reviews: { rounds: rounds.length, prs: reviews.prs_reviewed, roundsPerSolRun: reviews.rounds_per_run.mean },
    delegation: delegationBlock({ rows }),
    tokens: { personal: totalsFor(sessions.filter(({ source }) => source === 'personal')), work: totalsFor(sessions.filter(({ source }) => source === 'work')) },
    escaped: rows.filter(({ kind }) => kind === 'escaped-fixes').map(({ week, fixes, reviewed, pending }) => ({ week, fixes, reviewed, pending })),
  }
}

export const storeIngest = ({ db, machine, text, now }) => {
  const { date, rows } = JSON.parse(text)
  const at = new Date(now).toISOString()
  // Equal dates are complete replacements, including when a retry follows a lost response.
  db.prepare(`INSERT INTO ingest_envelopes VALUES (?, ?, ?, ?)
    ON CONFLICT (machine, date) DO UPDATE SET received_at = excluded.received_at, envelope = excluded.envelope`).run(machine, date, at, text)
  db.prepare(`INSERT INTO ingest_ledger VALUES (?, ?, ?)
    ON CONFLICT (machine, date) DO UPDATE SET rows = excluded.rows`).run(machine, date, JSON.stringify(rows))
  db.prepare(`INSERT INTO ingest_metrics VALUES (?, ?, ?)
    ON CONFLICT (machine, date) DO UPDATE SET metrics = excluded.metrics`).run(machine, date, JSON.stringify(summarize(rows)))
  db.prepare(`INSERT INTO ingest_machines VALUES (?, ?)
    ON CONFLICT (machine) DO UPDATE SET pushed_at = excluded.pushed_at`).run(machine, at)
  return { recorded: true }
}

export const dropMachineIngest = ({ db, machine }) => {
  for (const table of ['ingest_envelopes', 'ingest_ledger', 'ingest_metrics', 'ingest_machines']) {
    db.prepare(`DELETE FROM ${table} WHERE machine = ?`).run(machine)
  }
  return { removed: machine }
}

export const dreamOnHub = ({ db, now, reportHour, ifDue }) => {
  const night = localDate(now)
  const at = new Date(now).toISOString()
  db.prepare('DELETE FROM ingest_envelopes WHERE received_at < ?').run(new Date(now - envelopeDays * 86400000).toISOString())
  db.prepare('DELETE FROM ingest_ledger WHERE date < ?').run(dateBefore({ date: night, days: ledgerDays }))
  db.prepare('DELETE FROM hub_reports WHERE night < ?').run(dateBefore({ date: night, days: ledgerDays }))
  // Revisions are an audit log. Current state, annotation provenance and latest receipts remain.
  db.prepare('DELETE FROM revisions WHERE at < ?').run(new Date(now - 90 * 86400000).toISOString())
  if (ifDue && new Date(now).getHours() < reportHour) return { status: 'not-due', night }
  const result = db.prepare('INSERT OR IGNORE INTO hub_reports VALUES (?, ?, ?)').run(night, dateBefore({ date: night, days: 1 }), at)
  return { status: result.changes ? 'published' : 'already-published', night }
}

export const reportStatus = (db) => {
  const report = db.prepare(`SELECT night, NOT EXISTS (
    SELECT 1 FROM ingest_metrics WHERE date = hub_reports.activity_date
  ) AS failed FROM hub_reports ORDER BY night DESC LIMIT 1`).get()
  return report ? { night: report.night, proposals: 0, failed: Boolean(report.failed) } : null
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
  return { rounds: rounds.length, prs: summary.prs_reviewed, roundsPerSolRun: summary.rounds_per_run.mean }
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
      SELECT json_extract(metrics, '$.guidance') FROM ingest_metrics
      WHERE machine = ingest_machines.machine ORDER BY date DESC LIMIT 1
    ) AS guidance FROM ingest_machines ORDER BY machine
  `).all()
  return {
    machines,
    weeks: machines.flatMap(({ label }) => machineWeeks({
      machine: label, days: days.get(label) ?? [], rows: (rows.get(label) ?? []).map(({ value }) => JSON.parse(value)),
    })),
  }
}

// Only the fields rendered for each row are selected. Counts remain meaningful when the recorded
// source or shown guidance is unknown, such as a pre-ingest prompt in the local ledger.
const activity = (db) => db.prepare(`
  SELECT date, machine, json_extract(value, '$.kind') AS kind,
    CASE json_extract(value, '$.kind')
      WHEN 'session' THEN json_object('prompts', json_extract(value, '$.typedPrompts'), 'turns', json_extract(value, '$.turns'))
      WHEN 'review-round' THEN json_object('round', json_extract(value, '$.round'), 'blockers', json_extract(value, '$.findings.blocker'), 'should', json_extract(value, '$.findings.should'))
      WHEN 'delegate' THEN json_object('restarts', json_extract(value, '$.restart'))
      WHEN 'prompt' THEN json_object('shared', json_array_length(json_extract(value, '$.sharedGuidance')), 'project', json_extract(value, '$.projectGuidance'))
    END AS counts
  FROM (SELECT * FROM ingest_ledger ORDER BY date DESC, machine LIMIT 120), json_each(rows)
  WHERE kind IN ('session', 'review-round', 'delegate', 'prompt')
  ORDER BY date DESC, machine, json_each.key DESC LIMIT 100
`).all().map(({ counts, ...row }) => ({ ...row, counts: JSON.parse(counts) }))

const reports = ({ db, limit }) => {
  const nights = db.prepare('SELECT * FROM hub_reports ORDER BY night DESC LIMIT ?').all(limit)
  const days = db.prepare('SELECT * FROM ingest_metrics WHERE date = ? ORDER BY machine')
  return nights.map(({ night, activity_date: date, published_at: publishedAt }) => ({
    night, date, week: isoWeek(date), publishedAt,
    machines: metricRows(days.all(date)).map(({ machine, sessions, prompts, eligiblePrompts, excluded, reviews, delegation }) => ({
      machine, sessions, prompts, eligiblePrompts, excluded, reviewRounds: reviews.rounds, workDelegates: delegation.delegates.work,
      reviewDelegates: delegation.delegates.review, followUps: delegation.follow_ups,
    })),
  }))
}

const log = (db) => ({
  activity: activity(db),
  nights: reports({ db, limit: 7 }).map(({ night, machines }) => ({ night, machines: machines.length })),
  exclusions: db.prepare(`
    SELECT machine, sum(json_extract(metrics, '$.excluded.opening')) AS opening,
      sum(json_extract(metrics, '$.excluded.outside-sources')) AS outsideSources
    FROM ingest_metrics WHERE date >= ? AND date < ? GROUP BY machine ORDER BY machine
  `).all(dateBefore({ date: localDate(Date.now()), days: 7 }), localDate(Date.now())),
})

export const analyticsPages = {
  '/overview': overview,
  '/log': log,
  '/reports': (db) => ({ reports: reports({ db, limit: ledgerDays }) }),
}

const parityTokens = ({ personal, work }) => [...personal, ...work].reduce((sum, row) => sum + row.main + row.child, 0)

export const hubParity = ({ db, machine, since }) => metricRows(db.prepare(`
  SELECT * FROM ingest_metrics WHERE machine = ? AND date >= ? ORDER BY date
`).all(machine, since)).map(({ date, sessions, prompts, eligiblePrompts, excluded, reviews, delegation, tokens }) => ({
  date, sessions, prompts, eligiblePrompts, excluded, reviewRounds: reviews.rounds, delegates: delegation.delegates, tokens: parityTokens(tokens),
}))
