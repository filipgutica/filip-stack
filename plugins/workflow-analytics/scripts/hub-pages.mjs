// The hub's page projections. The client imports hub-analytics.mjs for parity, so that file stays
// unchanged during the parity freeze; the Overview and Review loops projections live here instead.
import { dateBefore, datesBetween, localDate } from './dream-calendar.mjs'
import { analyticsPages } from './hub-analytics.mjs'
import { ledgerDays, outcomeKeys } from './dream-wire-schema.mjs'

const overviewDays = 28
const weekDays = 7
// Sub-agent sessions, as modelTokenTotals splits main from child tokens.
const childKinds = new Set(['delegate', 'agent-launched'])

const sum = (values) => values.reduce((total, value) => total + value, 0)
// Input, output, and cache writes. Cache reads re-read context the model already has.
const newTokens = ({ input, output, cacheWrite }) => input + output + cacheWrite

const ledgerRows = ({ db, start, kinds }) => db.prepare(`
  SELECT machine, value FROM ingest_ledger, json_each(rows)
  WHERE date >= ? AND json_extract(value, '$.kind') IN (${kinds.map(() => '?').join(', ')})
  ORDER BY date, machine, json_each.key
`).all(start, ...kinds).map(({ machine, value }) => ({ machine, ...JSON.parse(value) }))

// A resend refreshes pushed_at even when it carries an old day. Only dated
// envelopes prove collection. Don't expect a machine before its first envelope.
const machineList = (db, today) => db.prepare(`
  SELECT machine AS label, pushed_at AS pushedAt,
    (SELECT min(date) FROM ingest_ledger WHERE machine = ingest_machines.machine) AS firstDay,
    (SELECT max(date) FROM ingest_ledger WHERE machine = ingest_machines.machine AND date < ?) AS lastDay, (
    SELECT json_extract(metrics, '$.collectorRelease') FROM ingest_metrics
    WHERE machine = ingest_machines.machine ORDER BY date DESC LIMIT 1
  ) AS collectorRelease FROM ingest_machines ORDER BY machine
`).all(today)

// One machine's counts for one date. A follow-up or cancel sent on a later date still counts
// against the delegate's own date, so `later` holds the whole window's follow-ups and cancels.
const dayCounts = ({ rows, later }) => {
  const of = (kind) => rows.filter((row) => row.kind === kind)
  const sessions = of('session')
  const models = sessions.flatMap(({ models }) => models)
  const withPr = of('review-round').filter(({ pr }) => pr)
  const delegates = of('delegate')
  const work = delegates.filter(({ group }) => group === 'work')
  return {
    newTokens: sum(models.map(newTokens)),
    subAgentTokens: sum(sessions.filter(({ sessionKind }) => childKinds.has(sessionKind)).flatMap(({ models }) => models).map(newTokens)),
    prRounds: withPr.length,
    prs: new Set(withPr.map(({ pr }) => pr)).size,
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
const fieldGuideCounts = ({ db, start }) => db.prepare('SELECT machine, date, body FROM integration_field_guide WHERE date >= ? ORDER BY date, machine').all(start)
  .map(({ machine, date, body }) => ({ machine, date, day: JSON.parse(body).day }))
  .filter(({ day }) => day)

/**
 * The Overview's daily counts for the last four weeks, one entry per machine and date that has
 * core or Field Guide rows, plus the window's cache reads, new tokens by model, and PR reviews over
 * the window and over the last seven calendar dates, which start at `weekStart`. `fieldGuide`
 * holds every retained Field Guide date, so the Field Guide question can show its baseline.
 */
const guideFields = (day) => ({ scoredPrompts: day.scoredPrompts, corrections: day.corrections, fieldGuidePrompts: day.eligiblePrompts })

const overview = (db) => {
  const today = localDate(Date.now())
  const start = dateBefore({ date: today, days: overviewDays - 1 })
  const weekStart = dateBefore({ date: today, days: weekDays - 1 })
  const rows = ledgerRows({ db, start, kinds: ['session', 'review-round', 'delegate', 'follow-up', 'delegate-cancel'] })
  const fieldGuide = fieldGuideCounts({ db, start })
  const key = ({ machine, date }) => `${date} ${machine}`
  const core = new Set(db.prepare('SELECT machine, date FROM ingest_ledger WHERE date >= ?').all(start).map(key))
  const machines = machineList(db, today)
  const collection = datesBetween({ from: start, to: dateBefore({ date: today, days: 1 }) }).map((date) => ({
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
  const models = Map.groupBy(rows.filter(({ kind }) => kind === 'session').flatMap(({ models }) => models), ({ model }) => model)
  return {
    machines, collection,
    days,
    fieldGuide: fieldGuideCounts({ db, start: dateBefore({ date: today, days: ledgerDays }) }).map(({ machine, date, day }) => ({ machine, date, ...guideFields(day) })),
    weekStart,
    reviews: { window: prReviews(rows), week: prReviews(rows.filter(({ date }) => date >= weekStart)) },
    tokens: {
      cacheRead: sum([...models.values()].flat().map(({ cacheRead }) => cacheRead)),
      models: [...models].map(([model, usage]) => ({ model, newTokens: sum(usage.map(newTokens)) }))
        .sort((a, b) => b.newTokens - a.newTokens || a.model.localeCompare(b.model)),
    },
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
 * New blocker and should-fix findings by round for each stored review kind, over every retained
 * date. Rounds from the sixth on share one bucket.
 */
const reviewLoops = (db) => {
  const rounds = ledgerRows({ db, start: '0000-00-00', kinds: ['review-round'] })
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
const fieldGuidePage = (db) => {
  const page = analyticsPages['/field-guide'](db)
  const today = localDate(Date.now())
  const start = dateBefore({ date: today, days: 28 })
  const rows = fieldGuideCounts({ db, start: dateBefore({ date: today, days: ledgerDays }) }).filter(({ date }) => date < today)
  const last = new Map(rows.map(({ machine, date }) => [machine, date]))
  const machines = page.machines.map((machine) => ({ ...machine, lastDay: last.get(machine.label) ?? null }))
  const byDate = Map.groupBy(rows, ({ date }) => date)
  const daily = datesBetween({ from: start, to: dateBefore({ date: today, days: 1 }) }).map((date) => {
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

export const hubPages = { ...analyticsPages, '/overview': overview, '/field-guide': fieldGuidePage, '/review-loops': reviewLoops }
