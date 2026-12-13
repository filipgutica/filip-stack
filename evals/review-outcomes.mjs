import { isDeepStrictEqual } from 'node:util'
import { reviewRows } from '../plugins/workflow-analytics/scripts/dream-reviews.mjs'

// Feed the lead's unconstrained reply through the collector. A plausible-looking
// summary that the nightly job cannot associate with its review must fail too.
export function scoreOutcome(output, { test }) {
  const { title, expected } = test.metadata
  const events = [
    { kind: 'tool', name: 'mcp__t3-code__delegate_task', input: { role: 'review', title }, at: '2026-12-01T12:00:00Z', toolUseId: 'call' },
    { kind: 'assistant', text: output },
  ]
  const session = { host: 'codex', id: 'example', events }
  const classifiers = { review: [['review-loop', /review-loop/u]], preventable: [] }
  const [row] = reviewRows({ session, classifiers })
  const pass = isDeepStrictEqual(row?.outcomes, expected)
  return { pass, score: Number(pass), reason: `Collected ${JSON.stringify(row?.outcomes)}, expected ${JSON.stringify(expected)}` }
}
