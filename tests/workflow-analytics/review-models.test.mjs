import assert from 'node:assert/strict'
import test from 'node:test'
import { serializeEnvelope } from '../../plugins/workflow-analytics/scripts/dream-wire-schema.mjs'
import { claude, codex, writeClaudeSession, writeCodexSession } from '../field-guide/nightly-fixture.mjs'
import { date, night, scratch } from './client-fixture.mjs'

const at = `${date}T12:00:00Z`
const opus = 'claude-opus-5-6'
const sol = 'gpt-6.2-sol'
const astra = 'gpt-6.3-astra'

const launch = ({ title, task = '', role = 'review', model, lead = opus, ...input }) => claude.tool({
  name: 'mcp__t3-code__delegate_task', at, model: lead, input: { role, title, task, ...(model && { target: { model } }), ...input },
})

/** The review rows a Claude session with these launches leaves in the ledger. */
const collected = async (t, rows, write = writeClaudeSession) => {
  const { machine, cli, setup } = scratch(t)
  await setup()
  if (write === writeClaudeSession) write({ machine, id: 'lead', cwd: machine.personal, rows: [claude.user({ text: 'Ship it', at }), ...rows] })
  else write({ machine, id: 'lead', cwd: machine.personal, at, items: [codex.user('Ship it'), ...rows] })
  await cli('collect', '--night', night)
  const all = (await cli('print', '--night', night)).rows
  return { rounds: all.filter(({ kind }) => kind === 'review-round'), arbiters: all.filter(({ kind }) => kind === 'review-arbiter'), text: JSON.stringify(all) }
}

test('a round names who led, who built the reviewed branch or pull request, and who reviewed it', async (t) => {
  const { rounds } = await collected(t, [
    launch({ role: 'implementation', title: 'Export rows', task: 'In workspace/app on branch feat/export.', model: sol }),
    launch({ role: 'implementation', title: 'Other work', task: 'In workspace/app on branch fix/other.', model: 'claude-sonnet-5-6' }),
    launch({ title: 'review-loop round 1/2 export', task: 'Review workspace/app, branch feat/export.', model: 'gemini-4-neon' }),
    // A later brief leaves the branch out, and the loop keeps its builder.
    launch({ title: 'review-loop round 2/2 export', task: 'Recheck workspace/app.', model: 'gemini-4-neon' }),
    launch({ title: 'review-loop round 1/2 docs', task: 'Review workspace/app, branch feat/docs.', model: sol }),
    launch({ title: 'review-loop round 1/2 elsewhere', task: 'Review workspace/site.', model: sol }),
    // Nothing says whether a delegate in this repo built it.
    launch({ title: 'review-loop round 1/2 unclear', task: 'Review workspace/app.', model: sol }),
  ])
  assert.deepEqual(rounds.map(({ models }) => models), [
    { lead: opus, builder: sol, reviewer: 'gemini-4-neon' },
    { lead: opus, builder: sol, reviewer: 'gemini-4-neon' },
    { lead: opus, builder: null, reviewer: sol },
    { lead: opus, builder: null, reviewer: sol },
    { lead: opus, builder: 'unknown', reviewer: sol },
  ])
})

test('a delegate names the pull request in its reply, and a model outside the list never leaves the machine', async (t) => {
  const build = launch({ role: 'implementation', title: 'Export rows', model: 'private-model-7' })
  const { rounds, text } = await collected(t, [
    build, claude.result({ toolUseId: build.message.content[0].id, at, text: 'Opened https://github.com/example/app/pull/12' }),
    launch({ title: 'review-loop round 1/2 example/app#12', model: 'opus', lead: 'private-model-7' }),
  ])
  assert.deepEqual(rounds[0].models, { lead: 'unknown', builder: 'unknown', reviewer: 'unknown' })
  assert.doesNotMatch(text, /private-model/u)
})

test('an arbiter joins its own loop and changes no round', async (t) => {
  const { rounds, arbiters, text } = await collected(t, [
    launch({ title: 'review-loop round 1/2 export', model: sol }),
    launch({ title: 'review-loop round 1/2 example/app#7', model: sol }),
    launch({ title: 'review-loop round 1/2 import', model: sol }),
    launch({ title: 'review-loop arbiter export', task: 'Settle S1.', model: astra }),
    launch({ title: 'Arbiter: example/app#7 final head', model: astra }),
    launch({ title: 'review-loop round 2/2 export', model: sol }),
    // A name of its own falls to the loop reviewed last.
    launch({ title: 'Final arbiter for the row limit', model: astra }),
  ])
  const run = (index) => rounds[index].run
  assert.deepEqual(rounds.map(({ round }) => round), [1, 1, 1, 2])
  assert.equal(run(3), run(0))
  assert.deepEqual(arbiters.map((row) => [row.run, row.model]), [[run(0), astra], [run(1), astra], [run(0), astra]])
  assert.doesNotMatch(text, /Settle|row limit/u)
})

test('council arbiters, fixes to arbiter code, and rounds about arbiters are not a loop\'s arbiter', async (t) => {
  const { rounds, arbiters } = await collected(t, [
    launch({ title: 'review-loop round 1/2 arbiter', task: 'Review workspace/app.', model: sol }),
    launch({ title: 'Council arbiter', model: astra }),
    launch({ title: 'Arbiter: storage choice', task: 'Council run ID: abc-1', model: astra }),
    launch({ role: 'implementation', title: 'Arbiter parsing fix', model: sol }),
    // It names a repo that no loop here reviewed.
    launch({ title: 'review-loop arbiter example/site#9', task: 'In workspace/site.', model: astra }),
  ])
  assert.equal(rounds.length, 1)
  assert.deepEqual(arbiters.map(({ run }) => run), [null])
})

test('a Codex lead has the model of the turn that launched the review', async (t) => {
  const review = (n) => codex.call({ namespace: 'mcp__t3_code', name: 'delegate_task', args: { role: 'review', title: `review-loop round ${n}/2 export`, target: { model: opus } } })
  const { rounds } = await collected(t, [
    { type: 'turn_context', model: astra }, review(1), { type: 'turn_context', model: sol }, review(2),
  ], writeCodexSession)
  assert.deepEqual(rounds.map(({ models }) => models), [{ lead: astra, builder: null, reviewer: opus }, { lead: sol, builder: null, reviewer: opus }])
})

test('the wire takes rounds without models and refuses free text in them', () => {
  const key = (char) => `k:${char.repeat(64)}`
  const day = { kind: 'day', date, collectorRelease: '6.72.1', interactiveSessions: 0, eligibleSessions: 0, typedPrompts: 0, eligiblePrompts: 0, scheduledRuns: 0, excluded: { opening: 0, 'outside-sources': 0 } }
  const round = {
    kind: 'review-round', date, host: 'claude', session: key('a'), id: key('b'), reviewKind: 'review-loop', run: key('c'), round: 1, pr: null,
    findings: { blocker: 0, should: 0, nit: 0 }, newFindings: { blocker: 0, should: 0 },
    preventable: { 'docs-drift': 0, 'pr-claims': 0, 'viewport-a11y': 0, 'tests-without-fix': 0 }, verdict: null,
  }
  const arbiter = { kind: 'review-arbiter', date, host: 'claude', session: key('a'), id: key('d'), run: null, model: astra }
  const models = { lead: opus, builder: null, reviewer: sol }
  const send = (...rows) => serializeEnvelope({ date, rows: [day, ...rows] })
  assert.ok(send(round, { ...round, models }, arbiter))
  for (const bad of [
    { ...round, models: { ...models, reviewer: 'a brief' } }, { ...round, models: { ...models, lead: null } }, { ...round, models: { ...models, note: 1 } },
    { ...round, reviewKind: 'review-panel', models }, { ...arbiter, model: 'a brief' }, { ...arbiter, title: 'x' },
  ]) assert.throws(() => send(bad), /wire row/u)
})
