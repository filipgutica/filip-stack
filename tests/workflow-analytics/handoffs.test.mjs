import assert from 'node:assert/strict'
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs'
import test from 'node:test'
import { claude, codex, nightDates, writeClaudeSession, writeCodexSession } from '../field-guide/nightly-fixture.mjs'
import { dateBefore } from '../../plugins/workflow-analytics/scripts/dream-calendar.mjs'
import { serializeEnvelope } from '../../plugins/workflow-analytics/scripts/dream-wire-schema.mjs'
import { date, night, scratch } from './client-fixture.mjs'

const ready = '## Current state\n\n**Waiting on you:** Nothing\n\n**Ready to close:** Yes'
const empty = { sessions: 0, prompts: 0, onePrompt: 0 }
const before = (days) => dateBefore({ date, days })

test('only the first ready day receives all typed prompts through handoff, even across midnight', async (t) => {
  const { machine, setup, cli } = scratch(t)
  await setup(undefined, '--since', before(2))
  const user = (text) => claude.user({ text, at: before(2) + 'T23:59:00Z' })
  const reply = (text) => claude.assistant({ text, at: before(2) + 'T23:59:30Z' })
  writeClaudeSession({ machine, id: 'overnight', cwd: machine.personal, rows: [
    user('Change the export'), reply('**Ready to close:** No, waiting for tests'),
    user('Use JSON'), reply('Example:\n```md\n' + ready + '\n```'), reply('> Ready to close: Yes'),
    claude.assistant({ text: ready, at: before(1) + 'T00:01:00Z' }),
    claude.user({ text: 'One more thing', at: date + 'T09:00:00Z' }),
    claude.assistant({ text: ready, at: date + 'T09:01:00Z' }),
  ] })
  // An earlier opener makes the whole handoff ineligible, even if a follow-up is in range.
  writeClaudeSession({ machine, id: 'before-enrollment', cwd: machine.personal, rows: [
    claude.user({ text: 'Earlier request', at: before(3) + 'T23:59:00Z' }),
    user('And this'), reply(ready),
  ] })
  await cli('backfill')
  const day = async (on) => (await cli('print', '--night', on)).rows.find((row) => row.kind === 'day')
  assert.deepEqual((await day(before(1))).handoffs, empty)
  assert.deepEqual((await day(date)).handoffs, { sessions: 1, prompts: 2, onePrompt: 0 })
  assert.deepEqual((await day(night)).handoffs, empty)
})

test('handoffs exclude notices, commentary, duplicate rollouts, copied rows, delegates and sessions outside the source', async (t) => {
  const { machine, cli, setup } = scratch(t)
  const cwd = machine.personal
  const at = nightDates().at()
  await setup()
  const rollout = writeCodexSession({ machine, id: 'main', cwd, at, items: [
    codex.user('Do this'), { ...codex.assistant(ready), phase: 'commentary' },
    codex.user('Add tests'), codex.user('Delegated task finished. Read the result with task_status {"taskId":"example"}'),
    codex.user('Background command completed (exit 0): pnpm test'), codex.user('Update on pull request #1'),
    { ...codex.assistant(ready), phase: 'final_answer' }, codex.user('Later'), codex.assistant(ready),
  ] })
  copyFileSync(rollout, rollout + '.copy.jsonl')
  const fork = writeCodexSession({ machine, id: 'codex-fork', cwd, at, items: [
    codex.user('Do this'), codex.user('Add tests'), codex.assistant(ready), codex.user('New branch'),
  ] })
  const rows = readFileSync(fork, 'utf8').trim().split('\n').map(line => JSON.parse(line))
  rows[0].payload.forked_from_id = 'main'
  writeFileSync(fork, rows.map(row => JSON.stringify(row)).join('\n') + '\n')
  const work = [codex.user('Implement a feature'), codex.assistant(ready)]
  writeCodexSession({ machine, id: 'outside', cwd: machine.outside, at, items: work })
  writeCodexSession({ machine, id: 'child', cwd, at, source: { subagent: {} }, items: work })
  writeClaudeSession({ machine, id: 'fork', cwd, rows: [
    ...[claude.user({ text: 'Parent', at }), claude.user({ text: 'Earlier', at }), claude.assistant({ text: ready, at })]
      .map((row) => ({ ...row, forkedFrom: { sessionId: 'original' } })),
    claude.user({ text: 'Start here', at }), claude.assistant({ text: 'Ready to close: Yes', at }),
  ] })
  await cli('collect', '--night', night)
  const envelope = await cli('print', '--night', night)
  assert.deepEqual(envelope.rows.find((row) => row.kind === 'day').handoffs, { sessions: 2, prompts: 3, onePrompt: 1 })
  assert.doesNotMatch(JSON.stringify(envelope), /Implement a feature|Ready to close|Start here|original/u)
})

test('legacy days stay unmeasured and handoff counters reject extra fields and inconsistent totals', () => {
  const day = { kind: 'day', date, collectorRelease: 'unknown', interactiveSessions: 0, eligibleSessions: 0, typedPrompts: 0,
    eligiblePrompts: 0, scheduledRuns: 0, excluded: { opening: 0, 'outside-sources': 0 } }
  const legacy = { date, rows: [day] }
  assert.equal(serializeEnvelope(legacy), JSON.stringify(legacy))
  const encode = (handoffs) => serializeEnvelope({ date, rows: [{ ...day, handoffs }] })
  assert.deepEqual(JSON.parse(encode(empty)).rows[0].handoffs, empty)
  for (const value of [null, { ...empty, session: 'private' }, { ...empty, prompts: 1 },
    { sessions: 1, prompts: 1, onePrompt: 0 }, { sessions: 1, prompts: 2, onePrompt: 1 },
    { sessions: 1, prompts: 2, onePrompt: 2 }, ...[-1, 1.5, '2', Number.MAX_SAFE_INTEGER].map((prompts) => ({ sessions: 1, prompts, onePrompt: 0 }))]) {
    assert.throws(() => encode(value), /fails at handoffs/u)
  }
})
