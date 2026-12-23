import assert from 'node:assert/strict'
import test from 'node:test'
import { headRetrieval, retrievalTests } from '../../evals/retrieval.mjs'
import { footerTests, scoreFooter } from '../../evals/footer.mjs'
import { scoreRule } from '../../evals/rules.mjs'
import { briefStyle, conciseStyle, scoreReply } from '../../evals/output-style.mjs'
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

test('the output-style probe renders each style and scores replies by budget, footer, lead and nesting', () => {
  const vars = { role: 'Write your final message.', question: 'Facts.' }
  const [concise] = conciseStyle({ vars })
  const [brief, user] = briefStyle({ vars })
  assert.match(concise.content, /# Output Style: Concise\n/u)
  assert.match(brief.content, /# Output Style: Brief\nWrite the way a senior engineer/u)
  assert.doesNotMatch(brief.content, /keep-coding-instructions/u)
  assert.equal(user.content, 'Facts.')

  const final = { test: { metadata: { maxWords: 8, footer: true, boldStart: true } } }
  assert.deepEqual(scoreReply('**Merged:** PR #47.\n\n- 20 of 20 runs.\n\n## Current state\n' + 'word '.repeat(50), final), { pass: true, score: 1, reason: '8 words before the footer, 61 in all' })
  assert.match(scoreReply('**Merged:** PR #47 with nine words in this line.\n\n## Current state', final).reason, /9 words before the footer, budget 8/u)
  assert.match(scoreReply('Merged PR #47.', final).reason, /no Current state footer; first line is not a bold outcome/u)
  assert.match(scoreReply('**Done.**\n- a\n  - b\n## Current state', final).reason, /nested bullets/u)
  assert.match(scoreReply('**Done.**\n## Current state\n' + 'word '.repeat(60), { test: { metadata: { maxWords: 8, maxTotal: 50, footer: true } } }).reason, /64 words in all, budget 50/u)
  const update = { test: { metadata: { maxWords: 50 } } }
  assert.match(scoreReply('Rebased.\n\n## Current state', update).reason, /unexpected Current state footer/u)
})

test('a footer passes only with a linked item, a named actor and a matching closing state', () => {
  const footerTest = footerTests().find(({ description }) => description === 'open-pr-needs-approval')
  const score = (text) => scoreFooter(text, { test: footerTest })
  const pr = 'https://github.com/acme/app/pull/47'
  const good = `## Current state

**Goal:** Fix the export · **Progress:** 1 of 2 finish lines met

| Item | State | Next step |
| --- | --- | --- |
| [Export returns every row](/home/dev/wt/export) | ✅ 14 of 14 tests on abc1234 | None |
| [Fix merged](${pr}) | ⬜ PR open | You: approve the merge |
| [PR #47](${pr}) | abc1234, 6/6, review-loop approved in 2 rounds | You: approve the merge |

**Waiting on you:**

1. Approve merging [PR #47](${pr}). I recommend yes.

**Ready to close:** No, the PR is open`
  assert.equal(score(good).reason, 'usable')
  assert.match(score(good.replaceAll(`](${pr}) |`, `](https://github.com/acme/app/issues/40) |`).replace('[PR #47]', `[${pr}]`)).reason, /no Item links to/u)
  assert.match(score(good.replaceAll('You: approve the merge', 'Me: request your approval')).reason, /does not start with You/u)
  assert.match(score(good.replace('PR open | You: approve the merge', 'PR open | Me: request your approval')).reason, /https/u)
  assert.match(score(good.replace(`[PR #47](${pr}) | abc1234`, '[Issue](https://github.com/acme/app/issues/40) | abc1234').replace('⬜ PR open', '⬜ abc1234, review-loop approved in 2 rounds')).reason, /no Item links to/u)
  assert.match(score(good.replace('review-loop approved in', 'reviewed in')).reason, /omits "review-loop"/u)
  assert.match(score(good.replace(/^.*✅.*\n/mu, '')).reason, /finish lines are missing/u)
  assert.match(score(good.replace(', review-loop approved in 2 rounds', '')).reason, /omits "2 rounds"/u)
  assert.match(score(good.replaceAll('pull/47)', 'pull/48)')).reason, /unknown link/u)
  assert.match(score(good.replace('to close:** No', 'to close:** Yes')).reason, /Ready to close: No/u)
})
