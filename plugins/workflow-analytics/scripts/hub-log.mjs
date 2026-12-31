// The Log page's entries. Rows are joined here by their keyed identifiers, and only counts, enums,
// dates and listed model names go to the page. Nested objects pass by named field too.
import { ledgerRows, reports } from './hub-analytics.mjs'
import { toolClasses } from './dream-sessions.mjs'
import { ledgerDays, outcomeKeys, pick, preventableThemes } from './dream-wire-schema.mjs'

const recentRows = ({ db, start, end }) => db.prepare(`
  WITH ranked AS (
    SELECT date, machine, value, json_extract(value, '$.kind') AS kind, json_each.key AS position,
      row_number() OVER (PARTITION BY machine, json_extract(value, '$.kind') ORDER BY date DESC, json_each.key DESC) AS rank
    FROM ingest_ledger, json_each(rows)
    WHERE date BETWEEN ? AND ? AND kind IN ('session', 'review-round', 'delegate')
  )
  SELECT machine, value FROM ranked
  WHERE rank <= 100
  ORDER BY date DESC, machine, position DESC
`).all(start, end).map(({ machine, value }) => ({ machine, ...JSON.parse(value) }))

const counted = (counts, keys) => pick(counts, keys.filter((key) => counts[key] > 0))

const sessionEntry = (row) => ({
  ...pick(row, ['host', 'sessionKind', 'source', 'typedPrompts', 'turns', 'wallMinutes']), tools: counted(row.tools, toolClasses),
  models: row.models.map((usage) => pick(usage, ['model', 'input', 'output', 'cacheRead', 'cacheWrite'])),
})

const loopRound = (row) => ({ ...pick(row, ['date', 'round', 'verdict']), ...pick(row.findings, ['blocker', 'should']) })

/**
 * The arbiters of a review loop by model, or null when they cannot be known: a loop with a round
 * from before models were recorded is also from before arbiters were.
 */
const arbitersOf = ({ rounds, arbiters }) => (rounds.every(({ models }) => models) ? arbiters.map(({ model }) => model) : null)

// `outcomes` is absent for an untitled round and null when the lead reported no decisions.
const reviewEntry = (row, { rounds, arbiters }) => ({
  ...pick(row, ['host', 'reviewKind', 'round', 'verdict']), findings: pick(row.findings, ['blocker', 'should', 'nit']), newFindings: pick(row.newFindings, ['blocker', 'should']),
  preventable: counted(row.preventable, preventableThemes),
  ...(Object.hasOwn(row, 'outcomes') && { outcomes: row.outcomes && pick(row.outcomes, outcomeKeys) }),
  ...(row.models && { models: pick(row.models, ['lead', 'builder', 'reviewer']) }),
  ...(row.reviewKind === 'review-loop' && { arbiters: arbitersOf({ rounds, arbiters }) }),
  rounds: rounds.map((other) => ({ ...loopRound(other), current: other.id === row.id })),
})

const delegateEntry = (row, { followUps, cancelled }) => ({
  ...pick(row, ['host', 'role', 'provider', 'native', 'remote', 'restart']), cancelled,
  followUps: followUps.length, afterHandback: followUps.filter(({ afterHandback }) => afterHandback).length,
})

// A key is one machine's own, so a join never crosses machines.
const byKey = (rows, field) => Map.groupBy(rows, (row) => `${row.machine} ${row[field]}`)

const activity = ({ db, start, end }) => {
  const related = Map.groupBy(ledgerRows({ db, start, end, kinds: ['review-round', 'review-arbiter', 'follow-up', 'delegate-cancel'] }), ({ kind }) => kind)
  const of = (kind, field) => byKey(related.get(kind) ?? [], field)
  // Two sessions can share one loop, so a date's rows are not in round order.
  const rounds = new Map([...of('review-round', 'run')].map(([run, group]) => [run, group.toSorted((a, b) => a.date.localeCompare(b.date) || a.round - b.round)]))
  const arbiters = of('review-arbiter', 'run')
  const followUps = of('follow-up', 'task')
  const cancels = of('delegate-cancel', 'task')
  const details = {
    session: sessionEntry,
    'review-round': (row) => {
      const run = `${row.machine} ${row.run}`
      return reviewEntry(row, { rounds: rounds.get(run), arbiters: arbiters.get(run) ?? [] })
    },
    delegate: (row) => {
      const task = `${row.machine} ${row.task}`
      return delegateEntry(row, { followUps: followUps.get(task) ?? [], cancelled: cancels.has(task) })
    },
  }
  return recentRows({ db, start, end }).map((row) => ({ ...pick(row, ['date', 'machine', 'kind']), ...details[row.kind](row) }))
}

export const log = (db, { start, end }) => ({
  activity: activity({ db, start, end }),
  nights: reports({ db, start, end, limit: ledgerDays }).map(({ night, machines }) => ({ night, machines: machines.length })),
  exclusions: db.prepare(`
    SELECT machine, sum(json_extract(metrics, '$.excluded.opening')) AS opening,
      sum(json_extract(metrics, '$.excluded.outside-sources')) AS outsideSources
    FROM ingest_metrics WHERE date BETWEEN ? AND ? GROUP BY machine ORDER BY machine
  `).all(start, end),
})
