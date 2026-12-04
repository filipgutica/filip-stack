// Tests for the nightly job's reader half: the reading it hands to the scoring half, the share
// classification of each session, the wire serializer, its per-machine key, and `read --print`.
// The process takes the machine's environment, so the reader reads the fixture's transcripts.
import assert from 'node:assert/strict'
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import {
  claude, createMachine, fieldGuideScript, nightDates, runCli, startEndpoint, writeClaudeSession, writeConfig,
} from './nightly-fixture.mjs'
import { readNight } from '../../plugins/field-guide/skills/field-guide/scripts/dream-read.mjs'
import { scoreNight } from '../../plugins/field-guide/skills/field-guide/scripts/dream-night.mjs'
import { dreamPaths, loadState, readDreamConfig } from '../../plugins/field-guide/skills/field-guide/scripts/dream-state.mjs'

const json = (result) => {
  assert.equal(result.status, 0, result.stderr)
  return JSON.parse(result.stdout)
}
const dream = (machine, args) => runCli({ machine, args: [...args, '--guide-root', machine.guideRoot] })

// Both providers probed, so no dispatch is spent on a probe.
const markProbed = (guideRoot) => {
  mkdirSync(join(guideRoot, 'dream'), { recursive: true })
  writeFileSync(join(guideRoot, 'dream', 'state.json'), JSON.stringify({ schemaVersion: 1, days: {}, batches: {}, providers: { claude: { ok: true }, codex: { ok: true } } }))
}

const dayBefore = (date) => new Date(Date.parse(`${date}T12:00:00Z`) - 86400000).toISOString().slice(0, 10)

/**
 * A machine whose night has every kind of reading row: a scored personal correction, a work
 * session, a review round, a delegate with follow-ups, and a session that started on an earlier
 * date that a first night measured.
 */
const broadMachine = async (endpoint) => {
  const machine = createMachine()
  Object.assign(process.env, machine.env)
  writeConfig({ machine, endpoint: endpoint.url })
  json(await runCli({ machine, script: fieldGuideScript, args: ['init', '--repo-root', machine.personal, '--guide-root', machine.guideRoot] }))
  const { night, date, at } = nightDates()
  const earlier = (minutes) => new Date(Date.parse(at(minutes)) - 86400000).toISOString()
  writeClaudeSession({ machine, id: 'personal', cwd: machine.personal, rows: [
    claude.user({ text: 'Add a button', at: at(0) }), claude.assistant({ text: 'Added.', at: at(1) }), claude.user({ text: 'no, explain simply', at: at(2) }),
  ] })
  writeClaudeSession({ machine, id: 'work', cwd: machine.work, rows: [
    claude.user({ text: 'Fix the export', at: at(3) }), claude.assistant({ text: 'Fixed.', at: at(4) }), claude.user({ text: 'no, keep the Globex names', at: at(5) }),
  ] })
  writeClaudeSession({ machine, id: 'review', cwd: machine.personal, rows: [
    claude.user({ text: 'Ship it', at: at(6) }),
    claude.tool({ id: 'toolu_review1', name: 'mcp__t3-code__delegate_task', input: { title: 'sol-loop example/app#10 round 1', task: 'Review example/app#10, round 1', target: { model: 'gpt-6.2-sol' } }, at: at(7) }),
    claude.user({ text: '<task-notification>\n<tool-use-id>toolu_review1</tool-use-id>\nB1 [blocker] README still describes the old flag\nVERDICT: CHANGES', at: at(8) }),
  ] })
  const node = 'delegated-task:command%3Amcp%3Aexample%3Adelegate-task%3Atask-1'
  writeClaudeSession({ machine, id: 'parent', cwd: machine.personal, rows: [
    claude.user({ text: 'Build the export', at: at(10) }),
    claude.tool({ name: 'mcp__t3-code__delegate_task', id: 'toolu_delegate', at: at(11), input: { role: 'implementation', title: 'Export', task: 'build it' } }),
    claude.result({ toolUseId: 'toolu_delegate', at: at(11), text: JSON.stringify({ taskId: 'task-1', childThreadId: 'thread-task-1', childNodeId: `node:${node}`, providerInstanceId: 'codex' }) }),
    claude.user({ text: `Delegated task node:${node} (Export) [completed]:\ndone`, at: at(12) }),
    claude.tool({ name: 'mcp__t3-code__t3_thread_send', at: at(13), input: { threadId: 'thread-task-1', message: 'cover the empty case', mode: 'queue' } }),
  ] })
  writeClaudeSession({ machine, id: 'long', cwd: machine.personal, rows: [
    claude.user({ text: 'Start the migration', at: earlier(0) }), claude.assistant({ text: 'Started.', at: earlier(1) }), claude.user({ text: 'Continue it', at: at(20) }),
  ] })
  markProbed(machine.guideRoot)
  json(await dream(machine, ['run', '--night', date]))
  return { machine, night, date }
}

const dreamFiles = (guideRoot) => {
  const dir = join(guideRoot, 'dream')
  const report = JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8'))
  return {
    ledger: readFileSync(join(dir, 'ledger.jsonl'), 'utf8'),
    metrics: readFileSync(join(dir, 'metrics.jsonl'), 'utf8'),
    // A queue item's creation time is the only clock value the scoring half writes.
    queue: readFileSync(join(dir, 'queue.json'), 'utf8').replace(/"createdAt": "[^"]+"/gu, '"createdAt": "<time>"'),
    reviewValue: readFileSync(join(dir, 'review-value.json'), 'utf8'),
    report: report.text,
  }
}

const score = async ({ guideRoot, reading }) => {
  const paths = dreamPaths(guideRoot)
  await scoreNight({ paths, config: readDreamConfig(paths), state: loadState(paths), reading, latest: true, skipped: [], listMerged: () => [], deferReport: false })
  return dreamFiles(guideRoot)
}

test('a reading passed through JSON scores the same night as the reading in memory', async () => {
  const endpoint = await startEndpoint()
  try {
    const { machine, night, date } = await broadMachine(endpoint)
    // Each half scores the same guide root from the same files, so the report's paths match.
    const backup = join(machine.root, 'guide-backup')
    cpSync(machine.guideRoot, backup, { recursive: true })
    const paths = dreamPaths(machine.guideRoot)
    const reading = readNight({ config: readDreamConfig(paths), date: dayBefore(night), night, observations: loadState(paths).guidanceObservations })
    const parsed = JSON.parse(JSON.stringify(reading))
    assert.deepStrictEqual(parsed, reading, 'the reading loses a value in JSON')
    // The reading holds every kind of row, so the comparison covers each of them.
    assert.ok(reading.day.prompts.some(({ source }) => source === 'work'))
    assert.ok(reading.day.prompts.some(({ text }) => text === 'no, explain simply'))
    assert.equal(reading.reviews.length, 1)
    assert.deepEqual(reading.delegates.map(({ kind }) => kind), ['delegate', 'follow-up'])
    assert.ok(reading.sessions.some((row) => row.date === date), 'no session row on the earlier measured date')

    const before = endpoint.requests.length
    const inMemory = await score({ guideRoot: machine.guideRoot, reading })
    const inMemoryRequests = endpoint.requests.slice(before)
    const afterFirst = endpoint.requests.length
    rmSync(machine.guideRoot, { recursive: true })
    cpSync(backup, machine.guideRoot, { recursive: true })
    const roundTrip = await score({ guideRoot: machine.guideRoot, reading: parsed })
    assert.ok(inMemoryRequests.length > 0, 'the night sent no request')
    assert.deepEqual(endpoint.requests.slice(afterFirst), inMemoryRequests)
    assert.deepEqual(roundTrip, inMemory)
    assert.match(inMemory.ledger, /"kind":"review-round"/u)
    assert.match(inMemory.ledger, new RegExp(`"kind":"session","date":"${date}"`, 'u'))
  } finally {
    await endpoint.close()
  }
})

test('the scoring half refuses a reading of another version', async () => {
  await assert.rejects(scoreNight({ reading: { readingVersion: 2 } }), /unsupported reading version: 2/u)
})
