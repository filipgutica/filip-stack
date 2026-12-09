// Tests for the nightly job's reader half: the reading it hands to the scoring half, the share
// classification of each session, the wire serializer, its per-machine key, and `read --print`.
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
import { readSession, shareOf } from '../../plugins/field-guide/skills/field-guide/scripts/dream-reader.mjs'
import { dreamPaths, loadState, readDreamConfig } from '../../plugins/field-guide/skills/field-guide/scripts/dream-state.mjs'
import { previewNight, serializeRow, wireKey, wireRows } from '../../plugins/field-guide/skills/field-guide/scripts/dream-wire.mjs'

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
    const reading = readNight({ config: readDreamConfig(paths), date: dayBefore(night), night, observations: loadState(paths).guidanceObservations, keyFile: paths.wireKey })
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
const k = `k:${'a'.repeat(64)}`
const validRows = {
  session: { kind: 'session', date: '2026-12-02', host: 'claude', sessionKind: 'interactive', source: 'personal', guidance: 'unknown', typedPrompts: 1, turns: 1, tools: { file: 0, shell: 0, search: 0, delegation: 0, connector: 0, other: 0 }, wallMinutes: 3, transcriptRows: 4, models: [{ model: 'claude-opus-5-5', input: 1, output: 2, cacheRead: 0, cacheWrite: 0 }], session: k },
  'review-round': { kind: 'review-round', id: k, date: '2026-12-02', host: 'claude', session: k, reviewKind: 'sol-loop', run: k, round: 1, pr: k, findings: { blocker: 1, should: 0, nit: 0 }, newFindings: { blocker: 1, should: 0 }, preventable: { 'docs-drift': 1, 'pr-claims': 0, 'viewport-a11y': 0, 'tests-without-fix': 0 }, verdict: 'changes' },
  delegate: { kind: 'delegate', id: k, date: '2026-12-02', host: 'claude', session: k, task: k, role: 'implementation', group: 'work', provider: 'codex', native: false, remote: false, restart: false },
  'follow-up': { kind: 'follow-up', id: k, date: '2026-12-02', host: 'claude', task: k, role: 'implementation', n: 1, mode: 'queue', afterHandback: true, chars: 20, source: 'personal', send: k },
  'delegate-cancel': { kind: 'delegate-cancel', id: k, date: '2026-12-02', task: k },
  'other-send': { kind: 'other-send', id: k, date: '2026-12-02', send: k },
  prompt: { kind: 'prompt', date: '2026-12-02', session: k, sharedGuidance: [`guidance:v1:${'b'.repeat(64)}`], projectGuidance: 0 },
  day: { kind: 'day', date: '2026-12-02', interactiveSessions: 2, eligibleSessions: 1, typedPrompts: 3, scheduledRuns: 0, excluded: { opening: 1, 'outside-sources': 0 }, store: { active: 1, candidate: 0, standing: 0, suppressed: 0 }, guidance: 'abc1234' },
}

test('every row kind serializes its closed field list', () => {
  for (const [kind, row] of Object.entries(validRows)) assert.equal(serializeRow(row), JSON.stringify(row), kind)
})

// One copy of a row for each string value in it, nested ones included, with free text appended to
// that value. A JSON string followed by a colon is a key, not a value.
const textVariants = (row) => {
  const json = JSON.stringify(row)
  return [...json.matchAll(/"(?:[^"\\]|\\.)*"(:?)/gu)].filter(({ 1: colon }) => colon === '').map(({ index, 0: literal }) => {
    const end = index + literal.length - 1
    return JSON.parse(`${json.slice(0, end)} example/project${json.slice(end)}`)
  })
}

test('any other string fails to serialize: an extra field, free text in any listed field, or a plain hash for a keyed ID', () => {
  for (const [kind, row] of Object.entries(validRows)) {
    assert.throws(() => serializeRow({ ...row, note: 'example/project' }), /fails at note/u, `${kind} took an extra field`)
    const variants = textVariants(row)
    assert.ok(variants.length >= 2, `${kind} has too few string values to test`)
    for (const variant of variants) assert.throws(() => serializeRow(variant), /wire row/u, `${kind} took free text: ${JSON.stringify(variant)}`)
  }
  assert.throws(() => serializeRow({ ...validRows.session, session: 'a'.repeat(64) }), /fails at session/u)
  assert.throws(() => serializeRow({ ...validRows.session, models: [{ ...validRows.session.models[0], model: 'internal-model' }] }), /fails at models/u)
  assert.throws(() => serializeRow({ ...validRows.day, kind: 'transcript' }), /unknown kind/u)
  assert.throws(() => serializeRow({ ...validRows.prompt, sharedGuidance: ['~/work/notes.md'] }), /fails at sharedGuidance/u)
  // A hole leaves room for another own key, such as a toJSON that would replace the list.
  const holey = new Array(1)
  holey.toJSON = () => ['~/work/notes.md']
  assert.throws(() => serializeRow({ ...validRows.prompt, sharedGuidance: holey }), /fails at sharedGuidance/u)
  // A list whose slots describe a valid ID but read as a path is judged by the text it would write.
  const twoFaced = new Proxy([...validRows.prompt.sharedGuidance], {
    get: (target, name) => (name === '0' ? '/tmp/PLANTED_PRIVATE_REPO' : Reflect.get(target, name)),
  })
  assert.throws(() => serializeRow({ ...validRows.prompt, sharedGuidance: twoFaced }), /fails at sharedGuidance/u)
})

// A reading with one prompt from each session, for the serializer alone.
const promptReading = (shares) => ({
  readingVersion: 1, date: '2026-12-02', night: '2026-12-03', reviews: [], delegates: [], sessions: [], shares,
  day: {
    sessions: [], typedPrompts: 2, scheduledRuns: 0, excluded: {}, exclusions: [],
    prompts: ['personal', 'restricted', 'unknown'].map((session) => ({ eventId: `ev:${session}`, at: '2026-12-02T10:00:00.000Z', text: `PLANT-${session} no, explain simply`, before: 'PLANT-before', host: 'claude', session, source: 'personal', sourceKey: '0', identity: null })),
  },
})

test('every prompt leaves as counts only, whatever the verdict on its session: the shared guidance IDs shown and a count of project ones', () => {
  const reading = promptReading({ personal: { strict: [], relaxed: [] }, restricted: { strict: ['shell'], relaxed: [] } })
  const shownId = `guidance:v1:${'c'.repeat(64)}`
  const projectId = `guidance:v1:${'d'.repeat(64)}`
  const hooks = new Map(['personal', 'restricted', 'unknown'].map((session) => [session, [{ at: '2026-12-02T09:00:00.000Z', ids: [shownId, projectId] }]]))
  const snapshot = { guidance: [{ id: shownId, status: 'active', scope: { kind: 'shared' } }, { id: projectId, status: 'active', scope: { kind: 'project' } }], standing: [], suppressed: new Set() }
  const rows = wireRows({ reading, key: 'e'.repeat(64), hooks, snapshot, observations: [], guideRoot: '/nowhere', denyTerms: [] }).map((row) => JSON.parse(row))
  const prompts = rows.filter(({ kind }) => kind === 'prompt')
  assert.equal(prompts.length, 3)
  for (const row of prompts) {
    assert.deepEqual(Object.keys(row).sort(), ['date', 'kind', 'projectGuidance', 'session', 'sharedGuidance'])
    assert.deepEqual([row.sharedGuidance, row.projectGuidance], [[shownId], 1])
  }
  assert.ok(!JSON.stringify(rows).includes('PLANT'), 'prompt text left')
})

// Marks the machine's personal source, the first one, as a source that shares text.
const sharePersonal = (machine) => {
  const path = join(machine.guideRoot, 'config.json')
  const config = JSON.parse(readFileSync(path, 'utf8'))
  config.dream.sources[0].shareText = true
  writeFileSync(path, JSON.stringify(config))
}

// A machine with no night run yet whose personal source shares text, for the in-process reader.
const sharingMachine = () => {
  const machine = createMachine()
  Object.assign(process.env, machine.env)
  writeConfig({ machine })
  sharePersonal(machine)
  return machine
}

// The broad machine with its personal source sharing text, and two shell sessions there: one that
// only lists files, and one that reads a work file.
const shareMachine = async (endpoint) => {
  const fixture = await broadMachine(endpoint)
  const { machine } = fixture
  sharePersonal(machine)
  const { at } = nightDates()
  writeClaudeSession({ machine, id: 'list', cwd: machine.personal, rows: [claude.user({ text: 'List the files', at: at(30) }), claude.tool({ name: 'Bash', input: { command: 'ls' }, at: at(31) })] })
  writeClaudeSession({ machine, id: 'peek', cwd: machine.personal, rows: [claude.user({ text: 'Compare with the service', at: at(32) }), claude.tool({ name: 'Bash', input: { command: `cat ${machine.work}/main.ts` }, at: at(33) })] })
  return fixture
}

// The share rule counts cover the sessions of the printed prompt rows: one per distinct keyed session.
const assertCountsMatchRows = ({ rows, shareRules }) => {
  const prompts = rows.filter(({ kind }) => kind === 'prompt')
  assert.equal(shareRules.sessions, new Set(prompts.map(({ session }) => session)).size)
}

const filesUnder = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? filesUnder(join(dir, entry.name)) : [join(dir, entry.name)]))
const treeDigest = (dir) => Object.fromEntries(filesUnder(dir).map((file) => [file, createHash('sha256').update(readFileSync(file)).digest('hex')]))

test('read --print shows the rows that would leave and the share rule counts, writes only the key, and never prints it', async () => {
  const endpoint = await startEndpoint()
  try {
    const { machine, night, date } = await shareMachine(endpoint)
    const before = treeDigest(machine.guideRoot)
    const result = await dream(machine, ['read', '--print', '--night', night])
    const printed = json(result)
    const keyPath = join(machine.guideRoot, 'wire.key')
    const key = readFileSync(keyPath, 'utf8').trim()
    assert.equal(statSync(keyPath).mode & 0o777, 0o600)
    const after = treeDigest(machine.guideRoot)
    delete after[keyPath]
    assert.deepEqual(after, before, 'read --print wrote a file other than the key')
    for (const text of [result.stdout, result.stderr, ...filesUnder(machine.guideRoot).filter((file) => file !== keyPath).map((file) => readFileSync(file, 'utf8'))]) {
      assert.ok(!text.includes(key), 'the key was printed or stored')
    }
    assert.equal(printed.date, date)
    assert.ok(!JSON.stringify(printed).includes('Globex'), 'work text left')
    assert.deepEqual(printed.rows.map(({ kind }) => kind).filter((kind, index, kinds) => kinds.indexOf(kind) === index), ['day', 'session', 'review-round', 'delegate', 'follow-up', 'prompt'])
    // Sessions with prompts on the date: personal, work, review, parent, long, list, peek. Long
    // started the day before. Review and parent call T3 tools; work is in the work source; list
    // and peek ran a shell.
    assert.deepEqual(printed.shareRules, {
      sessions: 7,
      strict: { restricted: 5, reasons: { shell: 2, tool: 2, 'unshared-dir': 1 } },
      relaxed: { restricted: 4, reasons: { shell: 1, tool: 2, 'unshared-dir': 1 } },
    })
    assertCountsMatchRows(printed)
    // The printed rows are the serializer's rows, and a second print keys every ID the same way.
    assert.deepEqual(previewNight({ guideRoot: machine.guideRoot, night }).rows, printed.rows)
    assert.deepEqual(json(await dream(machine, ['read', '--print', '--night', night])).rows, printed.rows)
  } finally {
    await endpoint.close()
  }
})

test('read --print sends no text: a session the share rules count as shareable leaves only counts and keyed IDs', async () => {
  const machine = sharingMachine()
  json(await runCli({ machine, script: fieldGuideScript, args: ['init', '--repo-root', machine.personal, '--guide-root', machine.guideRoot] }))
  const key = wireKey({ guideRoot: machine.guideRoot })
  const { night, at } = nightDates()
  // One session in the shareText source that runs no tool: the share rules count it as shareable.
  writeClaudeSession({ machine, id: 'shareable', cwd: machine.personal, rows: [
    claude.user({ text: 'PLANTPROMPT add a button', at: at(0) }), claude.assistant({ text: 'Added it, PLANTEXCERPT', at: at(1) }),
    claude.user({ text: `no, keep ${machine.personal}/plantpath.md`, at: at(2) }), claude.assistant({ text: 'Kept.', at: at(3) }),
    claude.user({ text: `what is ${key}?`, at: at(4) }),
  ] })
  const result = await dream(machine, ['read', '--print', '--night', night])
  const printed = json(result)
  for (const planted of ['PLANTPROMPT', 'PLANTEXCERPT', 'plantpath', machine.root, key]) {
    assert.ok(!result.stdout.toLowerCase().includes(planted.toLowerCase()), `read --print printed ${planted === key ? 'the key' : planted}`)
  }
  const shareable = { restricted: 0, reasons: {} }
  assert.deepEqual(printed.shareRules, { sessions: 1, strict: shareable, relaxed: shareable })
  const prompts = printed.rows.filter(({ kind }) => kind === 'prompt')
  assert.equal(prompts.length, 3)
  for (const row of prompts) assert.deepEqual(Object.keys(row).sort(), ['date', 'kind', 'projectGuidance', 'session', 'sharedGuidance'])
  // The prompt row's closed field list has no text field.
  for (const field of ['prompt', 'before', 'text']) assert.throws(() => serializeRow({ ...prompts[0], [field]: 'add a button' }), new RegExp(`fails at ${field}`, 'u'))
})

test('on a machine whose only text source is work, the share rules count every session as restricted', async () => {
  const endpoint = await startEndpoint()
  try {
    const { machine, night } = await broadMachine(endpoint)
    const printed = json(await dream(machine, ['read', '--print', '--night', night]))
    assert.ok(printed.rows.some(({ kind }) => kind === 'prompt'))
    // Sessions with prompts on the date: personal, work, review, parent, long. No source sets
    // shareText, so every one is in an unshared directory; review and parent also call T3 tools.
    const restricted = { restricted: 5, reasons: { tool: 2, 'unshared-dir': 5 } }
    assert.deepEqual(printed.shareRules, { sessions: 5, strict: restricted, relaxed: restricted })
    assertCountsMatchRows(printed)
  } finally {
    await endpoint.close()
  }
})

test('the wire key is made once with mode 0600, and a key file anyone else can read, or a link, is refused', () => {
  const guideRoot = mkdtempSync(join(tmpdir(), 'fg-key-'))
  const key = wireKey({ guideRoot })
  const path = join(guideRoot, 'wire.key')
  assert.match(key, /^[0-9a-f]{64}$/u)
  assert.equal(statSync(path).mode & 0o777, 0o600)
  assert.equal(wireKey({ guideRoot }), key)
  chmodSync(path, 0o644)
  assert.throws(() => wireKey({ guideRoot }), /mode 0600/u)
  rmSync(path)
  const elsewhere = join(mkdtempSync(join(tmpdir(), 'fg-key-')), 'wire.key')
  writeFileSync(elsewhere, `${'f'.repeat(64)}\n`, { mode: 0o600 })
  symlinkSync(elsewhere, path)
  assert.ok(lstatSync(path).isSymbolicLink())
  assert.throws(() => wireKey({ guideRoot }), /ELOOP|link/u)
  assert.ok(existsSync(elsewhere))
  rmSync(path)
  mkdirSync(path, { mode: 0o700 })
  chmodSync(path, 0o600)
  assert.throws(() => wireKey({ guideRoot }), /regular file/u)
  rmSync(path, { recursive: true })
  writeFileSync(path, 'not a key\n', { mode: 0o600 })
  assert.throws(() => wireKey({ guideRoot }), /not a wire key/u)
})

test('read takes --print, and only read does; a read usage error echoes nothing it was given', async () => {
  const machine = createMachine()
  const run = await dream(machine, ['run', '--print'])
  assert.notEqual(run.status, 0)
  assert.match(run.stderr, /read needs --print, and only read takes it/u)
  for (const args of [['read'], ['read', '--print', '/tmp/PLANTED_PRIVATE_REPO'], ['read', '--print', '--night', 'PLANTED_NIGHT']]) {
    const result = await dream(machine, args)
    assert.notEqual(result.status, 0)
    assert.equal(result.stderr, 'field-guide-dream.mjs: read takes --print, and optionally --night YYYY-MM-DD and --guide-root <path>\n', args.join(' '))
  }
})

test('a preview with no nightly config reports it and makes no key', () => {
  const guideRoot = mkdtempSync(join(tmpdir(), 'fg-key-'))
  assert.deepEqual(previewNight({ guideRoot }), { status: 'not-configured' })
  assert.ok(!existsSync(join(guideRoot, 'wire.key')))
})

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

test('copies of one session share one verdict, so a restricted copy restricts it whichever copy is read first', async () => {
  const machine = sharingMachine()
  const { night, date, at } = nightDates()
  // Two folders that each hold a work copy of one session and a personal copy of the other, so
  // whichever folder is read first, one session has its personal copy read last.
  const copy = ({ folder, id, cwd }) => {
    const dir = join(machine.env.CLAUDE_CONFIG_DIR, 'projects', folder)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, `${id}-${folder}.jsonl`), `${JSON.stringify({ ...claude.user({ text: `Typed in ${id}`, at: at(0) }), sessionId: id, cwd })}\n`)
  }
  copy({ folder: 'x', id: 'copied-a', cwd: machine.work })
  copy({ folder: 'x', id: 'copied-b', cwd: machine.personal })
  copy({ folder: 'y', id: 'copied-a', cwd: machine.personal })
  copy({ folder: 'y', id: 'copied-b', cwd: machine.work })
  const paths = dreamPaths(machine.guideRoot)
  const reading = readNight({ config: readDreamConfig(paths), date, night, observations: [], keyFile: join(machine.guideRoot, 'wire.key') })
  for (const id of ['copied-a', 'copied-b']) {
    const hash = createHash('sha256').update(id).digest('hex')
    assert.ok(reading.shares[hash].strict.includes('unshared-dir'), `${id} reads as personal`)
  }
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

const sessionHashOf = (id) => createHash('sha256').update(id).digest('hex')

test('a transcript the reader cannot read, or read in full, restricts every session it may be a copy of', () => {
  const machine = sharingMachine()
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
  const read = () => readNight({ config: readDreamConfig(dreamPaths(machine.guideRoot)), date, night, observations: [], keyFile: join(machine.guideRoot, 'wire.key') })
  const strict = (reading, id) => reading.shares[sessionHashOf(id)]?.strict
  const reading = read()
  assert.deepEqual(strict(reading, 'solo'), [])
  for (const id of ['twin', 'cut', 'repeat']) assert.deepEqual(strict(reading, id), ['unreadable-call'], id)
  // The copy that cannot be read stays out of every count, as before.
  assert.deepEqual(reading.day.prompts.map(({ text }) => text).sort(), ['Add a button', 'Add a footer', 'Add a header', 'Add a link'])

  // A copy whose bytes cannot be read names no session, so it may be a copy of any of them.
  const hidden = writeClaudeSession({ machine, id: 'hidden', cwd: machine.work, rows: [typed('Fix the build', 7)] })
  chmodSync(hidden, 0)
  try {
    assert.throws(() => readFileSync(hidden), /EACCES/u, 'this test needs a user that file modes bind')
    assert.deepEqual(strict(read(), 'solo'), ['unreadable-call'])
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

test('read --print fails with one fixed line that names only the kind of failure', async () => {
  const planted = 'PLANTED'
  const failures = {
    'a linked wire key': (machine) => {
      const elsewhere = join(machine.root, 'elsewhere.key')
      writeFileSync(elsewhere, `${'f'.repeat(64)}\n`, { mode: 0o600 })
      symlinkSync(elsewhere, join(machine.guideRoot, 'wire.key'))
    },
    'a wire key anyone can read': (machine) => writeFileSync(join(machine.guideRoot, 'wire.key'), `${'f'.repeat(64)}\n`, { mode: 0o644 }),
    'a config that is not JSON': (machine) => writeFileSync(join(machine.guideRoot, 'config.json'), `{"dream": ${planted}`),
    'a hook log that is a file where a folder belongs': (machine) => writeFileSync(join(machine.guideRoot, 'hook-log'), `{${planted}\n`),
    'a memory record that is not JSON': (machine) => writeFileSync(join(machine.guideRoot, 'memory.md'), `# Memory\n\n<!-- field-guide-memory-json:v1 -->\n\`\`\`json\n{"records": ${planted}}\n\`\`\`\n`),
  }
  for (const [label, breakIt] of Object.entries(failures)) {
    const machine = createMachine()
    writeConfig({ machine })
    breakIt(machine)
    const result = await dream(machine, ['read', '--print'])
    assert.notEqual(result.status, 0, label)
    assert.match(result.stderr, /^field-guide-dream\.mjs: read --print failed \((?:E[A-Z0-9]+|\w+Error|Error)\); check the nightly config, the memory store, the hook log, and wire\.key, which must be a regular file with mode 0600\n$/u, `${label}: ${result.stderr}`)
  }
})
