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

/** The audit's review numbers for a set of review rows. */
export const reviewSummary = (rows) => {
  const runs = new Map()
  rows.forEach((row) => runs.set(row.run, [...(runs.get(row.run) ?? []), row]))
  const runList = [...runs.values()]
  const loopRuns = runList.filter((run) => run[0].reviewKind === 'review-loop')
  const panelRuns = runList.filter((run) => run[0].reviewKind === 'review-panel')
  const roundsOf = (run) => Math.max(...run.map(({ round }) => round))
  const hitBudget = loopRuns.filter((run) => roundsOf(run) >= 3 && run.at(-1).verdict !== 'approve').length
  const prs = new Map()
  rows.filter(({ pr }) => pr).forEach((row) => prs.set(row.pr, (prs.get(row.pr) ?? 0) + 1))
  return {
    review_loop_runs: loopRuns.length,
    rounds_per_run: { mean: mean(loopRuns.map(roundsOf)), median: median(loopRuns.map(roundsOf)), max: loopRuns.length ? Math.max(...loopRuns.map(roundsOf)) : null },
    share_hit_budget: loopRuns.length ? Number((hitBudget / loopRuns.length).toFixed(2)) : null,
    findings: rows.reduce((sum, { findings }) => ({ blocker: sum.blocker + findings.blocker, should: sum.should + findings.should, nit: sum.nit + findings.nit }), { blocker: 0, should: 0, nit: 0 }),
    review_panel_runs: panelRuns.length,
    panel_rounds_mean: mean(panelRuns.map(roundsOf)),
    prs_reviewed: prs.size,
    review_rounds_per_pr: prs.size ? mean([...prs.values()]) : null,
    yield: findingYield(rows),
  }
}
