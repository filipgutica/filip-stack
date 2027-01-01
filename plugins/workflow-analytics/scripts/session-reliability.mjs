// Counts of how a session's tool calls and turns ended, for its ledger row.
import { errorKinds } from './dream-tool-outcomes.mjs'
import { setupCauses } from './setup-errors.mjs'

const tally = (outcomes) => {
  const errors = Object.fromEntries(errorKinds.map((kind) => [kind, 0]))
  const causes = Object.fromEntries(setupCauses.map((cause) => [cause, 0]))
  const counts = { results: 0, ok: 0, unknown: 0, harmless: 0, turnError: 0, aborted: 0 }
  for (const { outcome, cause } of outcomes) {
    if (cause) causes[cause] += 1
    if (outcome !== 'turnError' && outcome !== 'aborted') counts.results += 1
    if (Object.hasOwn(errors, outcome)) errors[outcome] += 1
    else counts[outcome] += 1
  }
  const { results, unknown, harmless, turnError, aborted } = counts
  return { results, unknown, harmless, errors, causes, turnErrors: turnError, abortedTurns: aborted }
}

/**
 * Counts each result once across the transcripts of one collection. A resumed or copied transcript
 * repeats results without a mark, some with a later time, so a result belongs to the transcript
 * that holds it earliest. `add` takes every session first, also one with no `row` for the day, then
 * `settle` fills in the rows.
 */
export const reliabilityCounter = () => {
  const owners = new Map()
  const pending = []
  // Each host writes its own form of ID, so one map holds both.
  const claim = (path, outcomes) => {
    for (const entry of outcomes) {
      entry.path = path
      const owner = owners.get(entry.id)
      if (!owner || (owner.path !== path && Date.parse(entry.at) < Date.parse(owner.at))) owners.set(entry.id, entry)
    }
  }
  return {
    add: ({ row, path, facts: { outcomes, earlierOutcomes } }) => {
      claim(path, earlierOutcomes)
      claim(path, outcomes)
      if (row) pending.push({ row, path, outcomes })
    },
    settle: () => {
      for (const { row, path, outcomes } of pending) {
        row.reliability = tally(outcomes.filter(({ id }) => typeof id !== 'string' || owners.get(id).path === path))
      }
    },
  }
}
