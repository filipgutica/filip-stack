// Count closed calendar days using one hub clock reading for the whole page.
import { dateBefore, datesBetween, localDate } from './dream-calendar.mjs'
import { analyticsPages, ledgerRows } from './hub-analytics.mjs'
import { machineEfficiency } from './hub-efficiency.mjs'
import { log } from './hub-log.mjs'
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

const dayKey = ({ machine, date }) => `${date} ${machine}`
const sum = (values) => values.reduce((total, value) => total + value, 0)
// Input, output, and cache writes. Cache reads re-read context the model already has.
const newTokens = ({ input, output, cacheWrite }) => input + output + cacheWrite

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
  const usage = sessions.flatMap(({ sessionKind, models }) => models.map((model) => ({ ...model, newTokens: newTokens(model), child: childKinds.has(sessionKind) })))
  const spent = (rows) => sum(rows.map((row) => row.newTokens))
  const byChild = (rows) => spent(rows.filter(({ child }) => child))
  const delegates = of('delegate')
  const work = delegates.filter(({ group }) => group === 'work')
  return {
    ...(day && Object.hasOwn(day, 't3') && { t3: day.t3 }),
    ...(day && Object.hasOwn(day, 't3Windows') && { t3Windows: day.t3Windows }),
    ...(day?.handoffs && { handoffs: day.handoffs }),
    newTokens: spent(usage),
    models: [...Map.groupBy(usage, ({ model }) => model)].map(([model, own]) => ({ model, newTokens: spent(own), subAgentTokens: byChild(own) })),
    cacheRead: sum(usage.map(({ cacheRead }) => cacheRead)),
    subAgentTokens: byChild(usage),
    sessions: sessions.length,
    workDelegates: work.length,
    reviewDelegates: delegates.length - work.length,
    firstTime: work.filter(({ task, restart }) => !restart && !later.has(task)).length,
    preventable: sum(of('review-round').map(({ preventable }) => sum(Object.values(preventable)))),
  }
}

// The PRs whose last review in the range was on each date, by machine, with all their rounds in the
// range. A PR counts on one date only, so the dates add up to the range's own rounds and PRs. Each
// machine keys PRs with its own key, so the same PR from two machines counts twice.
const prReviews = (rows) => {
  const reviewed = Map.groupBy(rows.filter(({ kind, pr }) => kind === 'review-round' && pr), ({ machine, pr }) => `${machine} ${pr}`)
  const ended = [...reviewed.values()].map((rounds) => ({ machine: rounds[0].machine, date: rounds.map(({ date }) => date).sort().at(-1), rounds: rounds.length }))
  return new Map([...Map.groupBy(ended, dayKey)].map(([day, prs]) => [day, { prRounds: sum(prs.map(({ rounds }) => rounds)), prs: prs.length }]))
}

// Each machine's Field Guide counts from `start` on, by date: scored prompts, corrections, and
// eligible prompts. A row that carries only a sync has no counts.
const fieldGuideCounts = ({ db, start, end }) => db.prepare('SELECT machine, date, body FROM integration_field_guide WHERE date BETWEEN ? AND ? ORDER BY date, machine').all(start, end)
  .map(({ machine, date, body }) => ({ machine, date, day: JSON.parse(body).day }))
  .filter(({ day }) => day)

const guideFields = (day) => ({ scoredPrompts: day.scoredPrompts, corrections: day.corrections, fieldGuidePrompts: day.eligiblePrompts })

// The first date each machine sent Field Guide counts for. A machine that only syncs has none.
const guideStarts = ({ db, end }) => Object.fromEntries(db.prepare(`
  SELECT machine, min(date) AS date FROM integration_field_guide
  WHERE date <= ? AND json_type(body, '$.day') = 'object' GROUP BY machine
`).all(end).map(({ machine, date }) => [machine, date]))

// The machines each date still lacks, from each machine's first envelope on.
const collectionGaps = ({ db, machines, start, end }) => {
  const received = new Set(db.prepare('SELECT machine, date FROM ingest_ledger WHERE date BETWEEN ? AND ?').all(start, end).map(({ machine, date }) => `${date} ${machine}`))
  return datesBetween({ from: start, to: end }).map((date) => ({
    date, missing: machines.filter(({ label, firstDay }) => firstDay && date >= firstDay && !received.has(`${date} ${label}`)).map(({ label }) => label),
  }))
}

const measuredRange = ({ db, machines, start, end }) => {
  const rows = ledgerRows({ db, start, end, kinds: ['day', 'session', 'review-round', 'delegate', 'follow-up', 'delegate-cancel'] })
  const fieldGuide = fieldGuideCounts({ db, start, end })
  const core = new Set(db.prepare('SELECT machine, date FROM ingest_ledger WHERE date BETWEEN ? AND ?').all(start, end).map(dayKey))
  const collection = collectionGaps({ db, machines, start, end })
  const guides = new Map(fieldGuide.map((entry) => [dayKey(entry), entry.day]))
  const byDay = Map.groupBy(rows, dayKey)
  const later = new Map([...Map.groupBy(rows.filter(({ kind }) => kind === 'follow-up' || kind === 'delegate-cancel'), ({ machine }) => machine)]
    .map(([machine, sent]) => [machine, new Set(sent.map(({ task }) => task))]))
  const reviews = prReviews(rows)
  const days = [...new Set([...core, ...guides.keys()])].sort().map((day) => {
    const [date, machine] = day.split(' ')
    const guide = guides.get(day)
    return {
      machine, date,
      ...(core.has(day) ? { ...dayCounts({ rows: byDay.get(day) ?? [], later: later.get(machine) ?? new Set() }), ...(reviews.get(day) ?? { prRounds: 0, prs: 0 }) } : {}),
      ...(guide ? guideFields(guide) : {}),
    }
  })
  return {
    collection,
    days,
    fieldGuide: fieldGuide.map(({ machine, date, day }) => ({ machine, date, ...guideFields(day) })),
  }
}

// The period before this one, of the same length, or null when the ledger does not keep that far back.
// The page decides whether the two are complete enough to compare.
const overview = (db, { start, end, size }) => {
  const machines = machineList(db, end)
  const before = { start: dateBefore({ date: start, days: size }), end: dateBefore({ date: start, days: 1 }) }
  return {
    machines,
    guideStarts: guideStarts({ db, end }),
    ...measuredRange({ db, machines, start, end }),
    previous: size * 2 <= ledgerDays ? { ...before, ...measuredRange({ db, machines, ...before }) } : null,
  }
}

const machines = (db, { start, end }) => {
  const reported = new Set(db.prepare('SELECT machine FROM ingest_ledger WHERE date BETWEEN ? AND ?').all(start, end).map(({ machine }) => machine))
  return {
    machines: machineList(db, end).map(({ label }) => ({ label, reported: reported.has(label) })),
    efficiency: machineEfficiency(ledgerRows({ db, start, end, kinds: ['session'] })),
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

const runOf = ({ machine, run }) => `${machine} ${run}`
const one = (values) => (new Set(values).size === 1 ? values[0] : 'several')
const findingTotals = (rows) => ({
  blocker: sum(rows.map(({ newFindings }) => newFindings.blocker)),
  should: sum(rows.map(({ newFindings }) => newFindings.should)),
})

/**
 * The loops by who built and who reviewed them, and which went to an arbiter. A loop with any round
 * from before models were recorded is left out, because its arbiter would be missing too. A loop
 * whose rounds differ is one of "several", so each loop counts once. An arbiter belongs to its
 * loop's dates, because it can run after midnight.
 */
const loopModels = (rounds, arbiters) => {
  const settled = new Set(arbiters.filter(({ run }) => run).map(runOf))
  const runs = [...Map.groupBy(rounds, runOf)]
  const loops = runs.filter(([, rows]) => rows.every(({ models }) => models)).map(([run, rows]) => ({
    // The lead built it unless a delegate did.
    implementer: one(rows.map(({ models }) => models.builder ?? models.lead)),
    reviewer: one(rows.map(({ models }) => models.reviewer)),
    arbitrated: Number(settled.has(run)), rounds: rows.length, ...findingTotals(rows),
  }))
  const pairs = [...Map.groupBy(loops, ({ implementer, reviewer }) => `${implementer} ${reviewer}`).values()].map((group) => ({
    implementer: group[0].implementer, reviewer: group[0].reviewer, loops: group.length,
    ...Object.fromEntries(['arbitrated', 'rounds', 'blocker', 'should'].map((field) => [field, sum(group.map((loop) => loop[field]))])),
  }))
  return {
    pairs: pairs.sort((a, b) => b.loops - a.loops || `${a.implementer} ${a.reviewer}`.localeCompare(`${b.implementer} ${b.reviewer}`)),
    loops: loops.length, arbitrated: sum(loops.map(({ arbitrated }) => arbitrated)), untracked: runs.length - loops.length,
  }
}

const loopTotals = (rounds, arbiters) => {
  const { loops, arbitrated, untracked } = loopModels(rounds, arbiters)
  return { rounds: rounds.length, ...findingTotals(rounds), loops, arbitrated, untracked }
}

/**
 * New blocker and should-fix findings of each stored review kind, by round and by day, with the
 * period before when both are complete. Rounds from the sixth on share one bucket.
 */
const reviewLoops = (db, { start, end, size }) => {
  const from = size * 2 <= ledgerDays ? dateBefore({ date: start, days: size }) : start
  const rows = ledgerRows({ db, start: from, end, kinds: ['review-round', 'review-arbiter'] })
  const machines = machineList(db, end)
  const gaps = collectionGaps({ db, machines, start: from, end })
  const missing = new Set(gaps.filter((day) => day.missing.length).map(({ date }) => date))
  // A machine that joined later would look like a rise.
  const compared = from < start && !missing.size && machines.every(({ firstDay }) => !firstDay || firstDay <= from || firstDay > end)
  const rounds = rows.filter(({ kind }) => kind === 'review-round')
  const current = rounds.filter(({ date }) => date >= start)
  return {
    kinds: [...Map.groupBy(current, ({ reviewKind }) => reviewKind)].sort(([a], [b]) => a.localeCompare(b)).map(([kind, now]) => {
      const loop = kind === 'review-loop'
      const arbiters = loop ? rows.filter((row) => row.kind === 'review-arbiter') : []
      const within = (list, first, last) => list.filter(({ date }) => date >= first && date <= last)
      const all = rounds.filter(({ reviewKind }) => reviewKind === kind)
      const priorEnd = dateBefore({ date: start, days: 1 })
      return {
        kind,
        runs: new Set(now.map(runOf)).size,
        rounds: [...Map.groupBy(now, ({ round }) => Math.min(round, lastRound))].sort(([a], [b]) => a - b).map(([round, group]) => ({
          round: round === lastRound ? `${lastRound}+` : String(round),
          rounds: group.length,
          ...roundOutcomes(group),
          ...findingTotals(group),
        })),
        // A count from fewer machines would look like a drop, so that day is a gap.
        daily: datesBetween({ from: start, to: end }).map((date) => ({
          date, ...(!missing.has(date) && loopTotals(within(now, date, date), arbiters)),
        })),
        before: compared ? loopTotals(within(all, from, priorEnd), arbiters) : null,
        // An arbiter whose brief names no loop still ran.
        ...(loop && { models: { ...loopModels(now, arbiters), unmatched: within(arbiters, start, end).filter(({ run }) => !run).length } }),
      }
    }),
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

const pages = { ...analyticsPages, '/overview': overview, '/machines': machines, '/review-loops': reviewLoops, '/field-guide': fieldGuidePage, '/log': log }
export const hubPages = Object.fromEntries(Object.entries(pages).map(([path, read]) => [path, ranged(path, read)]))
