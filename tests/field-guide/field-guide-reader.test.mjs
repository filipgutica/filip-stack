// Tests for the nightly job's reader half: the reading it hands to the scoring half, and the share
// classification of each session in the transcript reader both plugins ship.
// The process takes the machine's environment, so the reader reads the fixture's transcripts.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { appendFileSync, chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  claude, createMachine, fieldGuideScript, nightDates, runCli, startEndpoint, writeClaudeSession, writeConfig,
} from './nightly-fixture.mjs'
import { readNight } from '../../plugins/field-guide/skills/field-guide/scripts/dream-read.mjs'
import { scoreNight } from '../../plugins/field-guide/skills/field-guide/scripts/dream-night.mjs'
import { openTranscript, readSession, shareOf } from '../../plugins/field-guide/skills/field-guide/scripts/dream-reader.mjs'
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
 * A machine whose night has a scored personal correction, a work session, a review round, a
 * delegate with follow-ups, and a session that started on an earlier date that a first night
 * measured. Only the prompts reach the reading.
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
    report: report.text,
  }
}

const score = async ({ guideRoot, reading }) => {
  const paths = dreamPaths(guideRoot)
  await scoreNight({ paths, config: readDreamConfig(paths), state: loadState(paths), reading, latest: true, skipped: [], deferReport: false })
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
    const reading = readNight({ config: readDreamConfig(paths), date: dayBefore(night), night })
    const parsed = JSON.parse(JSON.stringify(reading))
    assert.deepStrictEqual(parsed, reading, 'the reading loses a value in JSON')
    assert.deepEqual(Object.keys(reading).sort(), ['date', 'day', 'night', 'readingVersion'], 'review rounds, delegates, and sessions are not read')
    assert.ok(reading.day.prompts.some(({ source }) => source === 'work'))
    assert.ok(reading.day.prompts.some(({ text }) => text === 'no, explain simply'))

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
    assert.deepEqual([...new Set(inMemory.ledger.split('\n').filter(Boolean).map((line) => JSON.parse(line).kind))], ['prompt'])
  } finally {
    await endpoint.close()
  }
})

test('the scoring half refuses a reading of another version', async () => {
  await assert.rejects(scoreNight({ reading: { readingVersion: 2 } }), /unsupported reading version: 2/u)
})

// Share rules. Three sources: one that shares text, one personal that does not, and a work one.
const shareRoots = () => {
  const root = mkdtempSync(join(tmpdir(), 'fg-share-'))
  const shared = join(root, 'shared')
  const unshared = join(root, 'unshared')
  const work = join(root, 'work')
  for (const dir of [shared, unshared, work]) mkdirSync(dir, { recursive: true })
  const sources = [{ root: shared, work: false, shareText: true, denyTerms: [] }, { root: unshared, work: false, shareText: false, denyTerms: [] }, { root: work, work: true, shareText: false, denyTerms: [] }]
  return { root, shared, unshared, work, sources }
}
const call = (name, input, cwd) => ({ kind: 'tool', name, input, cwd })
// A wire key outside every source, for the tests that do not read it.
const keyFile = join(tmpdir(), 'fg-no-key', 'wire.key')
const verdict = ({ sources, cwds, calls = [] }) => shareOf({ session: { cwds, calls }, sources, keyFile })

test('a session in a source that shares text, whose tools stay there, is personal under both rules', () => {
  const { shared, sources } = shareRoots()
  assert.deepEqual(verdict({ sources, cwds: [shared], calls: [call('Read', { file_path: join(shared, 'a.md') }, shared), call('TodoWrite', {}, shared)] }), { strict: [], relaxed: [] })
})

test('a session with one work file path, one uncertain path, a mixed directory, or no source is restricted', () => {
  const { root, shared, unshared, work, sources } = shareRoots()
  const restricted = (input) => verdict({ sources, ...input })
  assert.deepEqual(restricted({ cwds: [shared], calls: [call('Read', { file_path: join(shared, 'a.md') }, shared), call('Edit', { file_path: join(work, 'b.ts') }, shared)] }).strict, ['work-path'])
  assert.deepEqual(restricted({ cwds: [shared], calls: [call('Read', { file_path: join(unshared, 'notes.md') }, shared)] }).strict, ['unshared-path'])
  // Uncertain: a relative path with no working directory, a file tool with no path, a path in no source.
  assert.deepEqual(restricted({ cwds: [shared], calls: [call('Read', { file_path: 'a.md' }, null)] }).strict, ['uncertain-path'])
  assert.deepEqual(restricted({ cwds: [shared], calls: [call('Write', {}, shared)] }).strict, ['uncertain-path'])
  assert.deepEqual(restricted({ cwds: [shared], calls: [call('Read', { file_path: join(root, 'outside.md') }, shared)] }).strict, ['uncertain-path'])
  assert.deepEqual(restricted({ cwds: [shared], calls: [call('Read', { file_path: '../work/b.ts' }, shared)] }).strict, ['work-path'])
  // A mixed directory: the session worked in a shared and a work directory, or in one that holds both.
  assert.deepEqual(restricted({ cwds: [shared, work] }).strict, ['unshared-dir'])
  assert.deepEqual(restricted({ cwds: [root] }).strict, ['no-source'])
  assert.deepEqual(restricted({ cwds: [] }).strict, ['no-source'])
  assert.deepEqual(restricted({ cwds: [shared], calls: [call('mcp__example__read_ticket', { id: 'T-1' }, shared)] }).strict, ['tool'])
})

test('any shell call restricts under the strict rule; the relaxed rule restricts only one that names a work root', () => {
  const { shared, work, sources } = shareRoots()
  assert.deepEqual(verdict({ sources, cwds: [shared], calls: [call('Bash', { command: 'ls' }, shared)] }), { strict: ['shell'], relaxed: [] })
  assert.deepEqual(verdict({ sources, cwds: [shared], calls: [call('exec_command', { cmd: `cat ${work}/b.ts` }, shared)] }), { strict: ['shell'], relaxed: ['shell'] })
})

// Day slices: a session read as of a date's end, with the facts of that date only.
const sliceRows = (path, rows) => writeFileSync(path, `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`)
const withUsage = ({ row, id, input, output }) => ({
  ...row, message: { ...row.message, id, model: 'claude-opus-5-5', usage: { input_tokens: input, output_tokens: output, cache_read_input_tokens: 4, cache_creation_input_tokens: 2 } },
})
const factSum = (slices) => slices.reduce((sum, facts) => {
  const tools = [...sum.tools, ...facts.tools].sort()
  const models = new Map(sum.models.map((entry) => [entry.model, { ...entry }]))
  for (const entry of facts.models) {
    const total = models.get(entry.model) ?? { model: entry.model, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
    for (const field of ['input', 'output', 'cacheRead', 'cacheWrite']) total[field] += entry[field]
    models.set(entry.model, total)
  }
  return { transcriptRows: sum.transcriptRows + facts.transcriptRows, turns: sum.turns + facts.turns, typedPrompts: sum.typedPrompts + facts.typedPrompts, wallMinutes: sum.wallMinutes + facts.wallMinutes, tools, models: [...models.values()] }
}, { transcriptRows: 0, turns: 0, typedPrompts: 0, wallMinutes: 0, tools: [], models: [] })
const totals = ({ transcriptRows, turns, typedPrompts, wallMinutes, tools, models }) => ({ transcriptRows, turns, typedPrompts, wallMinutes, tools: [...tools].sort(), models })

test('a session read as of each date gives day slices that sum to the whole session, and later rows leave a read date unchanged', () => {
  const { shared, sources } = shareRoots()
  const path = join(mkdtempSync(join(tmpdir(), 'fg-slice-')), 'slice.jsonl')
  const row = (value) => ({ ...value, sessionId: 'slice', cwd: shared })
  const untimed = row(claude.attachment({ text: 'host context', at: undefined }))
  delete untimed.timestamp
  const rows = [
    row(claude.user({ text: 'Build the export', at: '2026-12-01T23:50:00.000Z' })),
    row(withUsage({ row: claude.assistant({ text: 'Starting.', at: '2026-12-01T23:55:00.000Z' }), id: 'msg-1', input: 10, output: 3 })),
    // The same response's usage again after midnight, now higher.
    row(withUsage({ row: claude.thinking({ text: 'More.', at: '2026-12-02T00:05:00.000Z' }), id: 'msg-1', input: 10, output: 5 })),
    row(withUsage({ row: claude.tool({ name: 'Read', input: { file_path: join(shared, 'a.ts') }, at: '2026-12-02T10:00:00.000Z' }), id: 'msg-2', input: 1, output: 1 })),
    // No timestamp: it takes the time of the row before it.
    untimed,
    row(claude.user({ text: 'Add tests', at: '2026-12-03T00:30:00.000Z' })),
    row(withUsage({ row: claude.assistant({ text: 'Added.', at: '2026-12-03T00:31:00.000Z' }), id: 'msg-3', input: 7, output: 2 })),
    // Written last with an older timestamp: it counts on the day it was written.
    row(claude.assistant({ text: 'Late.', at: '2026-12-01T23:00:00.000Z' })),
  ]
  sliceRows(path, rows)
  const dates = ['2026-12-01', '2026-12-02', '2026-12-03']
  const slices = dates.map((date) => readSession({ host: 'claude', path, sources, date }))
  assert.deepEqual(slices.map(({ facts }) => facts.transcriptRows), [2, 3, 3])
  assert.deepEqual(slices.map(({ facts }) => facts.typedPrompts), [1, 0, 1])
  assert.deepEqual(slices[1].facts.models, [{ model: 'claude-opus-5-5', input: 1, output: 3, cacheRead: 4, cacheWrite: 2 }])
  assert.deepEqual(factSum(slices.map(({ facts }) => facts)), totals(readSession({ host: 'claude', path, sources }).facts))
  assert.equal(readSession({ host: 'claude', path, sources, date: '2026-11-30' }), null)

  const frozen = ({ kind, eligible, prompts, facts }) => ({ kind, eligible, prompts, facts })
  const before = frozen(slices[1])
  sliceRows(path, [...rows, row(withUsage({ row: claude.assistant({ text: 'Again.', at: '2026-12-04T09:00:00.000Z' }), id: 'msg-1', input: 50, output: 50 }))])
  assert.deepEqual(frozen(readSession({ host: 'claude', path, sources, date: '2026-12-02' })), before)
})

test('a response whose model is named only after midnight keeps one model, so its day slices sum to the whole session', () => {
  const { shared, sources } = shareRoots()
  const path = join(mkdtempSync(join(tmpdir(), 'fg-slice-model-')), 'model.jsonl')
  const row = (value) => ({ ...value, sessionId: 'model', cwd: shared })
  const unnamed = withUsage({ row: claude.assistant({ text: 'Starting.', at: '2026-12-01T23:55:00.000Z' }), id: 'msg-1', input: 10, output: 3 })
  delete unnamed.message.model
  sliceRows(path, [
    row(claude.user({ text: 'Build the export', at: '2026-12-01T23:50:00.000Z' })),
    row(unnamed),
    row(withUsage({ row: claude.thinking({ text: 'More.', at: '2026-12-02T00:05:00.000Z' }), id: 'msg-1', input: 10, output: 5 })),
  ])
  const slices = ['2026-12-01', '2026-12-02'].map((date) => readSession({ host: 'claude', path, sources, date }).facts)
  assert.deepEqual(factSum(slices).models, readSession({ host: 'claude', path, sources }).facts.models)
})

test('a JSON line that is not an object does not cut a date read short', () => {
  const { shared, sources } = shareRoots()
  const path = join(mkdtempSync(join(tmpdir(), 'fg-slice-scalar-')), 'scalar.jsonl')
  const row = (value) => ({ ...value, sessionId: 'scalar', cwd: shared })
  writeFileSync(path, [
    JSON.stringify(row(claude.user({ text: 'Build the export', at: '2026-12-01T10:00:00.000Z' }))),
    '5',
    JSON.stringify(row(claude.user({ text: 'Add tests', at: '2026-12-02T10:00:00.000Z' }))),
  ].join('\n'))
  const slices = ['2026-12-01', '2026-12-02'].map((date) => readSession({ host: 'claude', path, sources, date }).facts.typedPrompts)
  assert.deepEqual(slices, [1, 1])
})

test('Codex keeps row positions and text without retaining repeated media across cuts', (t) => {
  const { root, shared, sources } = shareRoots()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const path = join(root, 'rollout.jsonl')
  const timestamp = '2026-12-01T12:00:00Z'
  const audio = { type: 'input_audio', audio_url: 'data:audio/wav;base64,' + 'A'.repeat(200000) }
  const output = [{ text: 'first' }, audio, { text: 'last' }]
  const rows = [
    { type: 'session_meta', timestamp, payload: { id: 'c', cwd: shared, source: 'cli' } },
    { type: 'response_item', timestamp, payload: { type: 'message', role: 'user', content: [{ text: 'Check the audio' }] } },
    { type: 'compacted', timestamp, payload: { replacement_history: [{ output }] } },
    { type: 'event_msg', timestamp, payload: { type: 'item_completed', item: { output } } },
    { type: 'response_item', timestamp, payload: { type: 'custom_tool_call_output', call_id: 'a', output } },
  ]
  const last = { type: 'response_item', timestamp, payload: { type: 'message', role: 'assistant', content: [{ text: '🎵'.repeat(40000) }] } }
  writeFileSync(path, rows.map((row) => JSON.stringify(row)).join('\r\n') + '\n  \n{"broken":\n' + JSON.stringify(last))
  const transcript = openTranscript({ host: 'codex', path })
  const session = readSession({ transcript, sources })
  assert.equal(session.facts.transcriptRows, 6)
  assert.equal(transcript.unread, 1)
  assert.deepEqual(shareOf({ session, sources, keyFile }).strict, ['unreadable-call'])
  assert.equal(session.events[1].id, 'row:4')
  assert.equal(session.events[1].text, 'first\nlast')
  assert.equal(session.events[2].text, last.payload.content[0].text)
  assert.ok(!JSON.stringify(transcript.rows).includes(audio.audio_url))
})

test('a Codex rollout read as of each date splits its cumulative usage by date', () => {
  const { shared, sources } = shareRoots()
  const path = join(mkdtempSync(join(tmpdir(), 'fg-slice-codex-')), 'rollout.jsonl')
  const event = (timestamp, type, payload) => ({ type, timestamp, payload })
  const snapshot = (timestamp, input, cached, output) => event(timestamp, 'event_msg', { type: 'token_count', info: { total_token_usage: { input_tokens: input, cached_input_tokens: cached, output_tokens: output } } })
  sliceRows(path, [
    event('2026-12-01T23:00:00.000Z', 'session_meta', { id: 'rollout', cwd: shared, source: 'vscode', timestamp: '2026-12-01T23:00:00.000Z' }),
    event('2026-12-01T23:00:00.000Z', 'turn_context', { cwd: shared, model: 'gpt-6.2-sol' }),
    event('2026-12-01T23:00:00.000Z', 'event_msg', { type: 'task_started' }),
    event('2026-12-01T23:00:00.000Z', 'response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Build the export' }] }),
    snapshot('2026-12-01T23:30:00.000Z', 100, 20, 10),
    event('2026-12-02T01:00:00.000Z', 'event_msg', { type: 'task_started' }),
    snapshot('2026-12-02T01:10:00.000Z', 150, 30, 20),
  ])
  const slices = ['2026-12-01', '2026-12-02'].map((date) => readSession({ host: 'codex', path, sources, date }).facts)
  assert.deepEqual(slices.map(({ models }) => models), [
    [{ model: 'gpt-6.2-sol', input: 80, output: 10, cacheRead: 20, cacheWrite: 0 }],
    [{ model: 'gpt-6.2-sol', input: 40, output: 10, cacheRead: 10, cacheWrite: 0 }],
  ])
  assert.deepEqual(slices.map(({ turns }) => turns), [1, 1])
  assert.deepEqual(factSum(slices), totals(readSession({ host: 'codex', path, sources }).facts))
})

test('a file a sidechain row read restricts its session, though the sidechain is not one of its events', () => {
  const { shared, work, sources } = shareRoots()
  const path = join(mkdtempSync(join(tmpdir(), 'fg-share-t-')), 's.jsonl')
  const at = '2026-12-02T10:00:00.000Z'
  writeFileSync(path, [
    { ...claude.user({ text: 'Add a button', at }), sessionId: 's', cwd: shared },
    { ...claude.tool({ name: 'Read', input: { file_path: join(work, 'secret.ts') }, at }), sessionId: 's', cwd: shared, isSidechain: true },
  ].map((row) => JSON.stringify(row)).join('\n'))
  const session = readSession({ host: 'claude', path, sources })
  assert.ok(!session.events.some(({ kind }) => kind === 'tool'), 'the sidechain call became an event')
  assert.deepEqual(shareOf({ session, sources, keyFile }).strict, ['work-path'])
})

test('shareText counts only as true on a personal source, and never refuses a config the nightly run accepts', () => {
  const root = mkdtempSync(join(tmpdir(), 'fg-share-c-'))
  const configWith = (source) => {
    writeFileSync(join(root, 'config.json'), JSON.stringify({ dream: { sources: [{ root, ...source }] } }))
    return () => readDreamConfig(dreamPaths(root))
  }
  assert.equal(configWith({ work: true, shareText: true })().sources[0].shareText, false)
  assert.equal(configWith({ shareText: 'yes' })().sources[0].shareText, false)
  assert.equal(configWith({ shareText: true })().sources[0].shareText, true)
})

// Wire rows. One valid row of each kind; each test changes one field.
// Review fixes. Each test below failed on the first preview build.

test('a session that reads the wire key is restricted', () => {
  const { shared, sources } = shareRoots()
  const guideRoot = join(shared, '.field-guide')
  mkdirSync(guideRoot)
  const keyPath = join(guideRoot, 'wire.key')
  const key = 'e'.repeat(64)
  writeFileSync(keyPath, `${key}\n`, { mode: 0o600 })
  const keyed = (calls) => shareOf({ session: { cwds: [shared], calls }, sources, keyFile: keyPath }).strict
  assert.deepEqual(keyed([call('Read', { file_path: keyPath }, shared)]), ['wire-key'])
  assert.deepEqual(keyed([call('Read', { file_path: join(shared, 'a.md') }, shared)]), [])
})

test('when two sources resolve to one folder, the more restrictive one decides', () => {
  const root = mkdtempSync(join(tmpdir(), 'fg-share-a-'))
  const work = join(root, 'work')
  const alias = join(root, 'alias')
  mkdirSync(work)
  symlinkSync(work, alias)
  const aliasSource = { root: alias, work: false, shareText: true, denyTerms: [] }
  const workSource = { root: work, work: true, shareText: false, denyTerms: [] }
  for (const sources of [[aliasSource, workSource], [workSource, aliasSource]]) {
    assert.deepEqual(verdict({ sources, cwds: [alias], calls: [call('Read', { file_path: join(alias, 'a.ts') }, alias)] }).strict, ['unshared-dir', 'work-path'])
  }
})

test('malformed sidechain rows keep the prompts the scoring half counts and restrict the session', () => {
  const { shared, sources } = shareRoots()
  const at = '2026-12-02T10:00:00.000Z'
  const sidechains = {
    'null block': { type: 'assistant', uuid: 'side-1', timestamp: at, message: { role: 'assistant', content: [null] } },
    'numeric tool name': { type: 'assistant', uuid: 'side-2', timestamp: at, message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_side', name: 42, input: {} }] } },
  }
  for (const [label, sidechain] of Object.entries(sidechains)) {
    const path = join(mkdtempSync(join(tmpdir(), 'fg-share-m-')), 's.jsonl')
    writeFileSync(path, [
      claude.user({ text: 'Add a button', at }), { ...sidechain, isSidechain: true }, claude.assistant({ text: 'Added.', at }), claude.user({ text: 'no, explain simply', at }),
    ].map((row) => JSON.stringify({ ...row, sessionId: 's', cwd: shared })).join('\n'))
    const session = readSession({ host: 'claude', path, sources })
    assert.deepEqual(session.prompts.map(({ text }) => text), ['Add a button', 'no, explain simply'], label)
    assert.deepEqual(shareOf({ session, sources, keyFile }).strict, ['unreadable-call'], label)
  }
})

test('the relaxed rule finds a work root written from the home folder in any form, on path boundaries', () => {
  const home = mkdtempSync(join(tmpdir(), 'fg-share-h-'))
  const previous = process.env.HOME
  process.env.HOME = home
  try {
    const shared = join(home, 'code')
    const work = join(home, 'sources', 'work')
    for (const dir of [shared, work, join(home, 'sources', 'workshop')]) mkdirSync(dir, { recursive: true })
    const sources = [{ root: shared, work: false, shareText: true, denyTerms: [] }, { root: '~/sources/work', work: true, shareText: false, denyTerms: [] }]
    const relaxed = (command) => verdict({ sources, cwds: [shared], calls: [call('Bash', { command }, shared)] }).relaxed
    for (const command of ['cat "${HOME}/sources/work/x"', 'cat ${HOME}/sources/work/x', 'cat "$HOME"/sources/work/x', "ls '~/sources/work'", `cat ${work}/x`, 'cd ~/sources/work']) {
      assert.deepEqual(relaxed(command), ['shell'], command)
    }
    for (const command of ['cat "$HOME/sources/workshop/x"', `cat ${work}shop/x`, 'cat $HOMEDIR/sources/work/x']) assert.deepEqual(relaxed(command), [], command)
  } finally {
    process.env.HOME = previous
  }
})

// Fail-closed fixes. Each test below failed on ca567224: a signal the reader does not positively
// recognise as safe restricts the session.

test('a transcript the reader cannot read stays out of every count', () => {
  const machine = createMachine()
  Object.assign(process.env, machine.env)
  writeConfig({ machine })
  const { night, date, at } = nightDates()
  const typed = (text, minutes) => claude.user({ text, at: at(minutes) })
  writeClaudeSession({ machine, id: 'solo', cwd: machine.personal, rows: [typed('Add a button', 0)] })
  // The twin's work copy holds a main row the reader cannot read, so reading that copy fails.
  writeClaudeSession({ machine, id: 'twin', cwd: machine.personal, rows: [typed('Add a link', 1)] })
  writeClaudeSession({ machine, id: 'twin', cwd: machine.work, rows: [typed('Fix the export', 2), { type: 'assistant', uuid: 'broken', timestamp: at(3), message: { role: 'assistant', content: [null] } }] })
  // A line cut short, and a repeated row that differs from the row it repeats: both dropped unread.
  const cut = writeClaudeSession({ machine, id: 'cut', cwd: machine.personal, rows: [typed('Add a footer', 4)] })
  appendFileSync(cut, `{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Read","input":{"file_path":"${machine.work}`)
  const header = typed('Add a header', 5)
  writeClaudeSession({ machine, id: 'repeat', cwd: machine.personal, rows: [header, { ...claude.tool({ name: 'Read', input: { file_path: join(machine.work, 'a.ts') }, at: at(6) }), uuid: header.uuid }] })
  const read = () => readNight({ config: readDreamConfig(dreamPaths(machine.guideRoot)), date, night })
  const prompts = () => read().day.prompts.map(({ text }) => text).sort()
  assert.deepEqual(prompts(), ['Add a button', 'Add a footer', 'Add a header', 'Add a link'])

  // A copy whose bytes cannot be read is skipped too.
  const hidden = writeClaudeSession({ machine, id: 'hidden', cwd: machine.work, rows: [typed('Fix the build', 7)] })
  chmodSync(hidden, 0)
  try {
    assert.throws(() => readFileSync(hidden), /EACCES/u, 'this test needs a user that file modes bind')
    assert.deepEqual(prompts(), ['Add a button', 'Add a footer', 'Add a header', 'Add a link'])
  } finally {
    chmodSync(hidden, 0o600)
  }
})

test('every Glob and Grep call restricts its session under both rules, wherever it searches', () => {
  const { shared, work, sources } = shareRoots()
  symlinkSync(work, join(shared, 'peer'))
  const searches = [
    ['Glob', { pattern: 'peer/*.txt' }], ['Glob', { pattern: '{../work,src}/*.txt' }], ['Glob', { pattern: '*.md', path: shared }],
    ['Grep', { pattern: 'x', path: join(shared, 'peer') }], ['Grep', { pattern: 'x', glob: '*.md' }],
  ]
  for (const [name, input] of searches) {
    assert.deepEqual(verdict({ sources, cwds: [shared], calls: [call(name, input, shared)] }), { strict: ['search'], relaxed: ['search'] }, `${name} ${JSON.stringify(input)}`)
  }
})

test('a row in a shape the reader does not recognise restricts its session, in a sidechain or not, on either host', () => {
  const { shared, work, sources } = shareRoots()
  const at = '2026-12-02T10:00:00.000Z'
  const toolUse = { type: 'tool_use', id: 'toolu_x', name: 'Read', input: { file_path: join(work, 'a.ts') } }
  const claudeShare = (row) => {
    const path = join(mkdtempSync(join(tmpdir(), 'fg-share-u-')), 's.jsonl')
    writeFileSync(path, [claude.user({ text: 'Add a button', at }), { uuid: 'row', timestamp: at, ...row }].map((entry) => JSON.stringify({ ...entry, sessionId: 's', cwd: shared })).join('\n'))
    return shareOf({ session: readSession({ host: 'claude', path, sources }), sources, keyFile }).strict
  }
  const unrecognised = {
    'a sidechain tool use that is not in a list': { type: 'assistant', isSidechain: true, message: { role: 'assistant', content: toolUse } },
    'a main tool use that is not in a list': { type: 'assistant', message: { role: 'assistant', content: toolUse } },
    'a sidechain row with no message': { type: 'system', isSidechain: true, content: 'x' },
    'a block of an unknown type': { type: 'assistant', message: { role: 'assistant', content: [{ type: 'future_block' }] } },
  }
  for (const [label, row] of Object.entries(unrecognised)) assert.deepEqual(claudeShare(row), ['unreadable-call'], label)
  // A plain string and an empty list are recognised shapes that hold no call.
  const recognised = {
    'a sidechain prompt as a string': { type: 'user', isSidechain: true, message: { role: 'user', content: 'Look around' } },
    'an empty sidechain reply': { type: 'assistant', isSidechain: true, message: { role: 'assistant', content: [] } },
    'a thinking block': { type: 'assistant', message: { role: 'assistant', content: [{ type: 'thinking', thinking: 'hm' }] } },
  }
  for (const [label, row] of Object.entries(recognised)) assert.deepEqual(claudeShare(row), [], label)

  const codexShare = (payload) => {
    const path = join(mkdtempSync(join(tmpdir(), 'fg-share-u-')), 'rollout.jsonl')
    writeFileSync(path, [
      { type: 'session_meta', timestamp: at, payload: { id: 'c', cwd: shared, source: 'cli', timestamp: at } },
      { type: 'response_item', timestamp: at, payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Add a button' }] } },
      { type: 'response_item', timestamp: at, payload },
    ].map((entry) => JSON.stringify(entry)).join('\n'))
    return shareOf({ session: readSession({ host: 'codex', path, sources }), sources, keyFile }).strict
  }
  for (const payload of [{ type: 'future_item' }, null, { type: 'message', role: 'assistant', content: { type: 'output_text', text: 'x' } }]) {
    assert.deepEqual(codexShare(payload), ['unreadable-call'], JSON.stringify(payload))
  }
  for (const payload of [{ type: 'reasoning', summary: [] }, { type: 'additional_tools', tools: [] }]) assert.deepEqual(codexShare(payload), [], payload.type)
})
