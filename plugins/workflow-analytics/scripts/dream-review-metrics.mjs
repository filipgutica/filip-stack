const roundBucket = (round) => (round >= 3 ? '3+' : String(round))

/** New blocker and should findings per round (1, 2, 3+) and the preventable share of round 1. */
const findingYield = (rows) => {
  const buckets = Object.fromEntries(['1', '2', '3+'].map((bucket) => {
    const rounds = rows.filter(({ round }) => roundBucket(round) === bucket)
    const fresh = rounds.reduce((sum, { newFindings }) => sum + newFindings.blocker + newFindings.should, 0)
    return [bucket, { rounds: rounds.length, perRound: rounds.length ? Number((fresh / rounds.length).toFixed(2)) : null }]
  }))
  const first = rows.filter(({ round }) => round === 1)
  const freshFirst = first.reduce((sum, { newFindings }) => sum + newFindings.blocker + newFindings.should, 0)
  const preventable = first.reduce((sum, { preventable: counts }) => sum + Object.values(counts).reduce((a, b) => a + b, 0), 0)
  return { rounds: buckets, round1Findings: freshFirst, round1PreventableShare: freshFirst ? Number((preventable / freshFirst).toFixed(2)) : null }
}

const median = (values) => {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

const mean = (values) => (values.length ? Number((values.reduce((a, b) => a + b, 0) / values.length).toFixed(2)) : null)

// A round verdict cannot establish final approval, the agreed limit, or whether an
// arbiter ran. Review rows supply none of this separate run-level evidence. The hub's Review
// loops page reads arbiters from rows of their own.
const budgetSummary = ({ loopRuns, loopRounds, evidence }) => {
  const unknown = { share_hit_budget: null, arbiter_runs: null, arbiter_calls: null }
  if (!loopRuns.length || !evidence) return unknown
  const runs = loopRuns.map(([first]) => evidence.get(first.run))
  if (runs.some((run) => !Number.isSafeInteger(run?.arbiterCalls) || run.arbiterCalls < 0)) return unknown
  const complete = runs.every(({ budget, approved }, index) =>
    Number.isSafeInteger(budget) && budget > 0 && loopRounds[index] <= budget && typeof approved === 'boolean')
  const hits = runs.filter(({ budget, approved, arbiterCalls }, index) =>
    loopRounds[index] === budget && !approved && arbiterCalls === 0)
  return {
    share_hit_budget: complete ? Number((hits.length / runs.length).toFixed(2)) : null,
    arbiter_runs: runs.filter(({ arbiterCalls }) => arbiterCalls > 0).length,
    arbiter_calls: runs.reduce((sum, { arbiterCalls }) => sum + arbiterCalls, 0),
  }
}

/** The audit's review numbers for a set of review rows, with optional final evidence keyed by run. */
export const reviewSummary = (rows, evidence) => {
  const runList = [...Map.groupBy(rows, ({ run }) => run).values()]
  const loopRuns = runList.filter((run) => run[0].reviewKind === 'review-loop')
  const panelRuns = runList.filter((run) => run[0].reviewKind === 'review-panel')
  const roundsOf = (run) => run.reduce((max, { round }) => Math.max(max, round), 0)
  const loopRounds = loopRuns.map(roundsOf)
  const prs = new Map()
  rows.filter(({ pr }) => pr).forEach((row) => prs.set(row.pr, (prs.get(row.pr) ?? 0) + 1))
  return {
    review_loop_runs: loopRuns.length,
    rounds_per_run: { mean: mean(loopRounds), median: median(loopRounds), max: loopRounds.reduce((max, rounds) => Math.max(max ?? rounds, rounds), null) },
    ...budgetSummary({ loopRuns, loopRounds, evidence }),
    findings: rows.reduce((sum, { findings }) => ({ blocker: sum.blocker + findings.blocker, should: sum.should + findings.should, nit: sum.nit + findings.nit }), { blocker: 0, should: 0, nit: 0 }),
    review_panel_runs: panelRuns.length,
    panel_rounds_mean: mean(panelRuns.map(roundsOf)),
    prs_reviewed: prs.size,
    review_rounds_per_pr: prs.size ? mean([...prs.values()]) : null,
    yield: findingYield(rows),
  }
}
