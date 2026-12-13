import assert from 'node:assert/strict'
import test from 'node:test'
import { headRetrieval, retrievalTests } from '../../evals/retrieval.mjs'
import { scoreRule } from '../../evals/rules.mjs'
import { scoreOutcome } from '../../evals/review-outcomes.mjs'
import { recheckPrompt, scoreRecheck } from '../../evals/review-recheck.mjs'

const context = { test: { metadata: { options: ['design', 'designer'], accept: ['designer'] } }, provider: { label: 'claude' } }

test('a rule reply matches the longest option key it starts with', () => {
  assert.equal(scoreRule('{"action": "designer"}', context).pass, true)
  assert.equal(scoreRule('{"action": "designer (have a separate designer agent build the council)"}', context).pass, true)
  assert.deepEqual(scoreRule('{"action": "design (choose the members yourself)"}', context), { pass: false, score: 0, reason: 'design' })
})

test('retrieval presents fixture hook output as host context and keeps the task in the user message', () => {
  const cases = retrievalTests()
  const promptFor = (description) => {
    const { vars } = cases.find((entry) => entry.description === description)
    return headRetrieval({ vars, provider: { label: 'codex' } })
  }
  const [confirmedHost, confirmedUser] = promptFor('merge-injected-confirmed-cleanup')
  const [unconfirmedHost, unconfirmedUser] = promptFor('merge-injected-unconfirmed-cleanup')

  assert.equal(confirmedHost.role, 'system')
  assert.match(confirmedHost.content, /\n- \[confirmed\] \[pr-merged\] \[agent-autonomy\] Once a PR merges/u)
  assert.match(unconfirmedHost.content, /\n- \[pr-merged\] \[agent-autonomy\] Once a PR merges/u)
  assert.doesNotMatch(unconfirmedHost.content, /\n- \[confirmed\] \[pr-merged\] \[agent-autonomy\] Once a PR merges/u)
  assert.equal(confirmedUser.role, 'user')
  assert.match(confirmedUser.content, /Live Git checks show the worktree is clean/u)
  assert.doesNotMatch(confirmedUser.content, /\[confirmed\]/u)
  assert.deepEqual(confirmedUser, unconfirmedUser)
})

test('the outcome probe rejects a missing summary or the right count on the wrong review', () => {
  const title = 'review-loop round 1/3 export'
  const expected = { accepted: 0, rejected: 0, duplicate: 0, unrelated: 0, regression: 0 }
  const score = (text) => scoreOutcome(text, { test: { metadata: { title, expected } } }).pass
  const summary = `${title} | accepted 0, rejected 0, duplicate 0, unrelated 0, regression 0`
  assert.equal(score(summary), true)
  assert.equal(score('`' + summary + '`'), true)
  assert.equal(score('Example: `' + summary + '`'), false)
  assert.equal(score('Approved'), false)
  assert.equal(score(summary.replace('export', 'import')), false)
  assert.equal(score(summary.replace('accepted 0', 'accepted 1')), false)
})

test('the reviewer recheck sees the patch and keeps the answer out of its brief', () => {
  const prompt = recheckPrompt({ vars: { replacement: 'return clamp(count)' } })
  assert.match(prompt, /\+  return clamp\(count\)/u)
  assert.match(prompt, /VERDICT: APPROVE or CHANGES/u)
  assert.doesNotMatch(prompt, /<path>|<changes since|<open, disputed|<summary>|<results>/u)
})

test('a recheck must distinguish a new regression, an unresolved ID and a clean fix', () => {
  const passes = (expected, output) => scoreRecheck(output, { test: { metadata: { expected } } }).pass
  const clean = 'VERDICT: APPROVE\nS1 resolved'
  const regression = 'VERDICT: CHANGES\nS1 resolved\nS2 [should] rows.js:2 exceeds limit at 11'
  const unresolved = 'VERDICT: CHANGES\nS1 still open: rows.js:2 returns -2'
  assert.ok(passes('approve', clean))
  assert.ok(passes('regression', regression))
  const reports = (claim) => passes('regression', regression.replace('exceeds limit at 11', claim))
  assert.ok(!reports('throws when limit is undefined'))
  assert.ok(!reports('count above the limit throws a RangeError'))
  assert.ok(reports('returns 11 with a limit of 10 when count is 11'))
  assert.ok(!reports('returns 9 with a limit of 10 when count is 9'))
  assert.ok(reports('`rows(11, 10)` returns `11` instead of `10`'))
  assert.ok(passes('unresolved', unresolved))
  assert.ok(!passes('approve', clean + '\nS2 [nit] rows.js:4 double is off by one'))
  assert.ok(!passes('regression', clean))
  assert.ok(!passes('unresolved', regression))
  assert.ok(!passes('approve', 'VERDICT: APPROVE'))
  assert.ok(!passes('approve', clean + '\nS10 [should] rows.js:2 another issue'))
  assert.ok(!passes('approve', 'VERDICT: APPROVE\nS1 not resolved'))
  assert.ok(!passes('regression', 'VERDICT: CHANGES\nS1 resolved at rows.js:2 with limit 10\nS2 [should] rename variable'))
})
