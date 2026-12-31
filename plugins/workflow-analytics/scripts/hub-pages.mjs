// Count closed calendar days using one hub clock reading for the whole page.
import { dateBefore, datesBetween, localDate } from './dream-calendar.mjs'
import { analyticsPages } from './hub-analytics.mjs'
import { ledgerDays, outcomeKeys } from './dream-wire-schema.mjs'

// Receipt time can advance on a resend. The most recent measured day is independent.
const ranged = (path, read) => (db, size = path === '/field-guide' ? 7 : 28) => {
  const now = Date.now()
  const today = localDate(now)
  const start = dateBefore({ date: today, days: size })
  const end = dateBefore({ date: today, days: 1 })
  const query = path === '/field-guide'
    ? "SELECT MAX(date) AS latest FROM integration_field_guide WHERE date <= ? AND json_type(body, '$.day') = 'object'"
    : path === '/reports'
      ? 'SELECT MAX(activity_date) AS latest FROM hub_reports WHERE activity_date <= ?'
      : 'SELECT MAX(date) AS latest FROM ingest_ledger WHERE date <= ?'
  const { latest } = db.prepare(query).get(end)
  const period = { size, start, end, latest, asOf: new Date(now).toISOString(), zone: Intl.DateTimeFormat().resolvedOptions().timeZone }
  return { ...read(db, period), period }
}
// Sub-agent sessions, as modelTokenTotals splits main from child tokens.
const childKinds = new Set(['delegate', 'agent-launched'])

const sum = (values) => values.reduce((total, value) => total + value, 0)
// Input, output, and cache writes. Cache reads re-read context the model already has.
const newTokens = ({ input, output, cacheWrite }) => input + output + cacheWrite

const ledgerRows = ({ db, start, end, kinds }) => db.prepare(`
  SELECT machine, value FROM ingest_ledger, json_each(rows)
  WHERE date BETWEEN ? AND ? AND json_extract(value, '$.kind') IN (${kinds.map(() => '?').join(', ')})
  ORDER BY date, machine, json_each.key
`).all(start, end, ...kinds).map(({ machine, value }) => ({ machine, ...JSON.parse(value) }))

// A resend refreshes pushed_at even when it carries an old day. Only dated
// envelopes prove collection. Don't expect a machine before its first envelope.
const machineList = (db, end) => db.prepare(`
  SELECT machine AS label, pushed_at AS pushedAt,
    (SELECT min(date) FROM ingest_ledger WHERE machine = ingest_machines.machine) AS firstDay,
    (SELECT max(date) FROM ingest_ledger WHERE machine = ingest_machines.machine AND date <= ?) AS lastDay, (
    SELECT json_extract(metrics, '$.collectorRelease') FROM ingest_metrics
    WHERE machine = ingest_machines.machine ORDER BY date DESC LIMIT 1
  ) AS collectorRelease FROM ingest_machines ORDER BY machine
`).all(end)

// One machine's counts for one date. A follow-up or cancel sent on a later date still counts
// against the delegate's own date, so `later` holds the whole window's follow-ups and cancels.
const dayCounts = ({ rows, later }) => {
  const of = (kind) => rows.filter((row) => row.kind === kind)
  const [day] = of('day')
  const sessions = of('session')
  const models = sessions.flatMap(({ models }) => models)
  const delegates = of('delegate')
  const work = delegates.filter(({ group }) => group === 'work')
  const byModel = Map.groupBy(models, ({ model }) => model)
  return {
    ...(day && Object.hasOwn(day, 't3') && { t3: day.t3 }),
    ...(day && Object.hasOwn(day, 't3Windows') && { t3Windows: day.t3Windows }),
    ...(day?.handoffs && { handoffs: day.handoffs }),
    newTokens: sum(models.map(newTokens)),
    models: [...byModel].map(([model, usage]) => ({ model, newTokens: sum(usage.map(newTokens)) })),
    cacheRead: sum(models.map(({ cacheRead }) => cacheRead)),
    subAgentTokens: sum(sessions.filter(({ sessionKind }) => childKinds.has(sessionKind)).flatMap(({ models }) => models).map(newTokens)),
    workDelegates: work.length,
    reviewDelegates: delegates.length - work.length,
    firstTime: work.filter(({ task, restart }) => !restart && !later.has(task)).length,
    preventable: sum(of('review-round').map(({ preventable }) => sum(Object.values(preventable)))),
  }
}

// Review rounds on a PR and the distinct PRs they reviewed. A PR reviewed on several dates counts
// once; each machine keys PRs with its own key, so the same PR from two machines counts twice.
const prReviews = (rows) => {
  const withPr = rows.filter(({ kind, pr }) => kind === 'review-round' && pr)
  return { prRounds: withPr.length, prs: new Set(withPr.map(({ machine, pr }) => `${machine} ${pr}`)).size }
}

// Each machine's Field Guide counts from `start` on, by date: scored prompts, corrections, and
// eligible prompts. A row that carries only a sync has no counts.
const fieldGuideCounts = ({ db, start, end }) => db.prepare('SELECT machine, date, body FROM integration_field_guide WHERE date BETWEEN ? AND ? ORDER BY date, machine').all(start, end)
  .map(({ machine, date, body }) => ({ machine, date, day: JSON.parse(body).day }))
  .filter(({ day }) => day)

const guideFields = (day) => ({ scoredPrompts: day.scoredPrompts, corrections: day.corrections, fieldGuidePrompts: day.eligiblePrompts })

const measuredRange = ({ db, machines, start, end }) => {
  const rows = ledgerRows({ db, start, end, kinds: ['day', 'session', 'review-round', 'delegate', 'follow-up', 'delegate-cancel'] })
  const fieldGuide = fieldGuideCounts({ db, start, end })
  const key = ({ machine, date }) => `${date} ${machine}`
  const core = new Set(db.prepare('SELECT machine, date FROM ingest_ledger WHERE date BETWEEN ? AND ?').all(start, end).map(key))
  const collection = datesBetween({ from: start, to: end }).map((date) => ({
    date, missing: machines.filter(({ label, firstDay }) => firstDay && date >= firstDay && !core.has(key({ date, machine: label }))).map(({ label }) => label),
  }))
  const guides = new Map(fieldGuide.map((entry) => [key(entry), entry.day]))
  const byDay = Map.groupBy(rows, key)
  const later = new Map([...Map.groupBy(rows.filter(({ kind }) => kind === 'follow-up' || kind === 'delegate-cancel'), ({ machine }) => machine)]
    .map(([machine, sent]) => [machine, new Set(sent.map(({ task }) => task))]))
  const days = [...new Set([...core, ...guides.keys()])].sort().map((day) => {
    const [date, machine] = day.split(' ')
    const guide = guides.get(day)
    return {
      machine, date,
      ...(core.has(day) ? dayCounts({ rows: byDay.get(day) ?? [], later: later.get(machine) ?? new Set() }) : {}),
      ...(guide ? guideFields(guide) : {}),
    }
  })
  return {
    collection,
    days,
    fieldGuide: fieldGuide.map(({ machine, date, day }) => ({ machine, date, ...guideFields(day) })),
    reviews: prReviews(rows),
  }
}

// The period before this one, of the same length, or null when the ledger does not keep that far back.
// The page decides whether the two are complete enough to compare.
const overview = (db, { start, end, size }) => {
  const machines = machineList(db, end)
  const before = { start: dateBefore({ date: start, days: size }), end: dateBefore({ date: start, days: 1 }) }
  return {
    machines,
    ...measuredRange({ db, machines, start, end }),
    previous: size * 2 <= ledgerDays ? { ...before, ...measuredRange({ db, machines, ...before }) } : null,
  }
}

const lastRound = 6

// Untagged history and other review types have no outcome field. Null is a missed
// observation, whereas a recorded clean review contributes to coverage with zero findings.
const roundOutcomes = (group) => {
  const tracked = group.filter((row) => Object.hasOwn(row, 'outcomes'))
  if (!tracked.length) return {}
  const recorded = tracked.filter(({ outcomes }) => outcomes !== null)
  const totals = Object.fromEntries(outcomeKeys.map((key) => [key, sum(recorded.map(({ outcomes }) => outcomes[key]))]))
  return { outcomes: { tracked: tracked.length, recorded: recorded.length, ...totals } }
}

/**
 * New blocker and should-fix findings by round for each stored review kind, in the selected period. Rounds from the sixth on share one bucket.
 */
const reviewLoops = (db, { start, end }) => {
  const rounds = ledgerRows({ db, start, end, kinds: ['review-round'] })
  return {
    kinds: [...Map.groupBy(rounds, ({ reviewKind }) => reviewKind)].sort(([a], [b]) => a.localeCompare(b)).map(([kind, rows]) => ({
      kind,
      runs: new Set(rows.map(({ machine, run }) => `${machine} ${run}`)).size,
      rounds: [...Map.groupBy(rows, ({ round }) => Math.min(round, lastRound))].sort(([a], [b]) => a - b).map(([round, group]) => ({
        round: round === lastRound ? `${lastRound}+` : String(round),
        rounds: group.length,
        ...roundOutcomes(group),
        blocker: sum(group.map(({ newFindings }) => newFindings.blocker)),
        should: sum(group.map(({ newFindings }) => newFindings.should)),
      })),
    })),
  }
}

// Compare the same reporting population across two equal periods. A sync is
// evidence of participation, never a measurement. Keep absent counts absent.
const fieldGuidePage = (db, period) => {
  const { start, end, size } = period
  const page = analyticsPages['/field-guide'](db, period)
  const from = size * 2 <= ledgerDays ? dateBefore({ date: start, days: size }) : start
  const rows = fieldGuideCounts({ db, start: dateBefore({ date: end, days: ledgerDays - 1 }), end })
  const last = new Map(rows.map(({ machine, date }) => [machine, date]))
  const machines = page.machines.map((machine) => ({ ...machine, lastDay: last.get(machine.label) ?? null }))
  const byDate = Map.groupBy(rows, ({ date }) => date)
  const daily = datesBetween({ from, to: end }).map((date) => {
    const entries = byDate.get(date) ?? []
    const received = new Set(entries.map(({ machine }) => machine))
    const missing = machines.map(({ label }) => label).filter((label) => !received.has(label))
    const coverage = { date, missing, reported: entries.length }
    if (!entries.length) return coverage
    return {
      ...coverage,
      eligible: sum(entries.map(({ day }) => day.eligiblePrompts)),
      scored: sum(entries.map(({ day }) => day.scoredPrompts)),
      captures: sum(entries.map(({ day }) => day.captures)),
      misses: sum(entries.map(({ day: { misses } }) => misses.shown + misses.notShown + misses.unknown)),
    }
  })
  return { ...page, machines, daily }
}

const pages = { ...analyticsPages, '/overview': overview, '/review-loops': reviewLoops, '/field-guide': fieldGuidePage }
export const hubPages = Object.fromEntries(Object.entries(pages).map(([path, read]) => [path, ranged(path, read)]))
