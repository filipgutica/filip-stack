import { isoWeek } from './dream-calendar.mjs'

const count = (rows, test) => rows.filter(test).length

/** The daily row's delegation block, from the date's ledger rows. Each send has one row. */
export const delegationBlock = ({ rows }) => {
  const delegates = rows.filter(({ kind }) => kind === 'delegate')
  return {
    delegates: { work: count(delegates, ({ group }) => group === 'work'), review: count(delegates, ({ group }) => group === 'review') },
    follow_ups: count(rows, ({ kind }) => kind === 'follow-up'),
    with_follow_ups: new Set(rows.filter(({ kind }) => kind === 'follow-up').map(({ task }) => task)).size,
    cancelled: count(rows, ({ kind }) => kind === 'delegate-cancel'),
    restarts: count(delegates, ({ restart }) => restart),
    sends_to_other_threads: count(rows, ({ kind }) => kind === 'other-send'),
  }
}

/**
 * Weekly delegation trends from ledger rows: work and review delegates started that week, follow-ups
 * per work delegate, the share of work delegates with no follow-up, cancels, and restarts. A
 * follow-up sent in a later week still counts for its delegate's week.
 */
export const delegationWeeks = (ledger) => {
  const followUps = new Map()
  for (const row of ledger.filter(({ kind }) => kind === 'follow-up')) followUps.set(row.task, (followUps.get(row.task) ?? 0) + 1)
  const cancelled = new Set(ledger.filter(({ kind }) => kind === 'delegate-cancel').map(({ task }) => task))
  const delegates = ledger.filter(({ kind }) => kind === 'delegate')
  return [...new Set(delegates.map(({ date }) => isoWeek(date)))].sort().map((week) => {
    const inWeek = delegates.filter(({ date }) => isoWeek(date) === week)
    const work = inWeek.filter(({ group }) => group === 'work')
    const sent = work.reduce((sum, { task }) => sum + (followUps.get(task) ?? 0), 0)
    return {
      week,
      work: work.length,
      review: inWeek.length - work.length,
      followUpsPerWork: work.length ? Number((sent / work.length).toFixed(2)) : null,
      shareNoFollowUp: work.length ? Number((count(work, ({ task }) => !followUps.has(task)) / work.length).toFixed(2)) : null,
      cancelled: count(inWeek, ({ task }) => cancelled.has(task)),
      restarts: count(work, ({ restart }) => restart),
    }
  })
}
