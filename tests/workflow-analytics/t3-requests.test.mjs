import assert from 'node:assert/strict'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { dateBefore } from '../../plugins/workflow-analytics/scripts/dream-calendar.mjs'
import { serializeEnvelope } from '../../plugins/workflow-analytics/scripts/dream-wire-schema.mjs'
import { date, night, scratch } from './client-fixture.mjs'

const empty = { evals: 0, reviews: 0, access: 0, delivery: 0, other: 0, accepted: 0, declined: 0 }
const yesterday = dateBefore({ date, days: 1 })

const fixture = (home) => {
  const dir = join(home, '.t3', 'userdata')
  mkdirSync(dir, { recursive: true })
  const db = new DatabaseSync(join(dir, 'statev2.sqlite'))
  db.exec(`
    CREATE TABLE orchestration_v2_projection_threads (thread_id, created_at, deleted_at, archived_at);
    INSERT INTO orchestration_v2_projection_threads VALUES ('archived', '${yesterday}T00:00:00.000Z', null, 'later'), ('gone', 'earlier', 'deleted', null);
    CREATE TABLE orchestration_v2_projection_runtime_requests (runtime_request_id, thread_id, node_id, kind, status, resolved_at, payload_json);
    CREATE TABLE orchestration_v2_projection_turn_items (node_id, thread_id, type, status, payload_json);
  `)
  let id = 0
  const add = ({ kind = 'user_input', decision, questions = ['private path'], at = date, status = 'resolved', thread = 'archived' } = {}) => {
    const requestId = ++id
    const input = kind === 'user_input'
    const completed = input && !decision && status === 'resolved'
    db.prepare('INSERT INTO orchestration_v2_projection_runtime_requests VALUES (?,?,?,?,?,?,?)')
      .run(id, thread, id, kind, status, at + 'T00:00:00.000Z', JSON.stringify(completed ? { answers: { private: 'private answer' } } : { decision }))
    db.prepare('INSERT INTO orchestration_v2_projection_turn_items VALUES (?,?,?,?,?)')
      .run(id, thread, input ? 'user_input_request' : 'approval_request', completed || decision === 'accept' ? 'completed' : 'cancelled',
        JSON.stringify({ requestId, questions: Array.isArray(questions) ? questions.map(question => ({ question })) : questions, prompt: 'private command' }))
  }
  add({ questions: ['Approve the eval calls?', 'Which scope?'] })
  db.exec('INSERT INTO orchestration_v2_projection_turn_items SELECT * FROM orchestration_v2_projection_turn_items')
  add({ questions: 'unexpected question shape' })
  add({ questions: ['One more focused recheck?'] })
  add({ questions: ['Can you sign in?'] })
  add({ questions: ['May I merge?'] })
  add()
  add({ kind: 'command', decision: 'acceptForSession' })
  add({ kind: 'file-read', decision: 'decline' })
  add({ kind: 'command', status: 'cancelled' })
  add({ status: 'pending' })
  add({ decision: 'cancel' })
  add({ thread: 'gone' })
  add({ at: night })
  db.close()
}

test('T3 is opt-in, groups questions by card, includes archived decisions and keeps only counts', async (t) => {
  const { machine, setup, cli, run } = scratch(t)
  fixture(machine.home)
  await setup(undefined, '--since', yesterday)
  await cli('collect', '--night', night)
  const read = async () => (await cli('print', '--night', night)).rows[0]
  const original = await read()
  assert.equal(original.t3, undefined)
  const args = ['t3-requests', '--from', yesterday, '--to', date]
  assert.notEqual((await run([...args, '--save'])).status, 0)
  await setup(undefined, '--since', yesterday, '--t3-requests', 'local')
  const counts = { evals: 1, reviews: 1, access: 1, delivery: 1, other: 2, accepted: 1, declined: 1 }
  const preview = await cli(...args)
  assert.deepEqual(preview.days, [{ date: yesterday, t3: empty }, { date, t3: counts }])
  assert.doesNotMatch(JSON.stringify(preview), /private|archived|sign in/u)
  assert.deepEqual(await read(), original)
  assert.deepEqual((await cli(...args, '--save')).updated, [date])
  assert.deepEqual((await cli(...args, '--save')).updated, [])
  assert.deepEqual(await read(), { ...original, t3: counts })
  await setup(undefined, '--since', yesterday)
  await cli('collect', '--night', night)
  assert.deepEqual((await read()).t3, counts)
  await setup(undefined, '--t3-requests', 'off')
  await cli('collect', '--night', night)
  assert.equal((await read()).t3, undefined)
})

test('unavailable T3 does not create its database, zero a day or fail the native report', async (t) => {
  const { machine, setup, cli } = scratch(t)
  await setup(undefined, '--t3-requests', 'local')
  await cli('collect', '--night', night)
  assert.equal((await cli('print', '--night', night)).rows[0].t3, null)
  assert.equal(existsSync(join(machine.home, '.t3/userdata/statev2.sqlite')), false)
})

test('neither T3 source can carry arbitrary fields or invalid counts', () => {
  const day = { kind: 'day', date, collectorRelease: 'unknown', interactiveSessions: 0, eligibleSessions: 0,
    typedPrompts: 0, eligiblePrompts: 0, scheduledRuns: 0, excluded: { opening: 0, 'outside-sources': 0 } }
  for (const key of ['t3', 't3Windows']) {
    const encode = (value) => serializeEnvelope({ date, rows: [{ ...day, [key]: value }] })
    for (const value of [empty, null]) assert.equal(JSON.parse(encode(value)).rows.length, 1)
    for (const value of [{ ...empty, text: 'private' }, {}, ...[-1, 2.5, '1', 1e16].map(evals => ({ ...empty, evals }))]) {
      assert.throws(() => encode(value), /fails at t3/u)
    }
  }
})
