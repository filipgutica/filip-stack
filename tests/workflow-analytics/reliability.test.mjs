import assert from 'node:assert/strict'
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { claude, codex, nightDates, writeClaudeSession, writeCodexSession } from '../field-guide/nightly-fixture.mjs'
import { dateBefore, localDate } from '../../plugins/workflow-analytics/scripts/dream-calendar.mjs'
import { serializeEnvelope } from '../../plugins/workflow-analytics/scripts/dream-wire-schema.mjs'
import { analyticsSchema, storeIngest } from '../../plugins/workflow-analytics/scripts/hub-analytics.mjs'
import { hubPages } from '../../plugins/workflow-analytics/scripts/hub-pages.mjs'
import { date, night, scratch } from './client-fixture.mjs'

const { at } = nightDates()
const noErrors = { command: 0, file: 0, mcp: 0, denied: 0, other: 0 }
const noCauses = { shell: 0, program: 0, permission: 0, readonly: 0, access: 0, browser: 0, storage: 0, memory: 0 }
const counts = ({ errors, causes, ...fields } = {}) => ({ results: 0, unknown: 0, harmless: 0, turnErrors: 0, abortedTurns: 0, ...fields, errors: { ...noErrors, ...errors }, causes: { ...noCauses, ...causes } })

/** A Claude call and its result, with fields for the result block and for its row. */
const call = ({ name, text = 'private output', block = {}, row = {}, time = at(), id }) => {
  const use = claude.tool({ name, input: { command: 'private command' }, at: time, model: 'claude-opus-5-5', ...(id && { id }) })
  const result = claude.result({ toolUseId: use.message.content[0].id, text, at: time })
  Object.assign(result.message.content[0], block)
  return [use, { ...result, ...row }]
}
const failed = (options) => call({ ...options, block: { is_error: true } })
const start = (time = at()) => claude.user({ text: 'Change the export', at: time })

const collected = async (cli, on = night) => {
  await cli('collect', '--night', on)
  const envelope = await cli('print', '--night', on)
  assert.doesNotMatch(JSON.stringify(envelope), /private/u)
  return envelope.rows.filter(({ kind }) => kind === 'session').map(({ reliability }) => reliability)
}
const totalResults = (rows) => rows.reduce((sum, { results }) => sum + results, 0)

test('a Claude result counts under how the host says it ended', async (t) => {
  const { machine, setup, cli } = scratch(t)
  await setup()
  writeClaudeSession({ machine, id: 'claude', cwd: machine.personal, rows: [
    start(),
    ...call({ name: 'Bash', block: { is_error: false } }), ...call({ name: 'Read' }),
    // A command whose own output reads like a refusal still failed as a command.
    ...failed({ name: 'Bash', text: 'Exit code 1\nPermission to use the port was denied' }),
    ...failed({ name: 'PowerShell', text: 'Exit code 1\nconvert: The term is not recognized as the name of a private cmdlet' }),
    ...failed({ name: 'Edit', text: '<tool_use_error>EACCES: permission denied, private' }),
    // A page or another program can quote such a message, so only commands and file calls have a cause.
    ...failed({ name: 'mcp__private-server__private_tool', text: 'bash: line 1: private: command not found' }), ...failed({ name: 'PrivateTool' }),
    ...call({ name: 'Bash', block: { is_error: true }, row: { toolDenialKind: 'permission-rule' } }),
    ...failed({ name: 'Read', text: 'PreToolUse:Read hook error: private' }),
    ...call({ name: 'Bash', block: { is_error: true }, row: { toolDenialKind: 'interrupted' } }),
    ...call({ name: 'Bash', block: { is_error: false }, row: { toolUseResult: { exitMeaning: 'no_match', returnCodeInterpretation: 'No matches found' } } }),
    ...call({ name: 'Bash', block: { is_error: false }, row: { toolUseResult: { returnCodeInterpretation: 'Files differ' } } }),
    ...call({ name: 'Bash', block: { is_error: false }, row: { toolUseResult: { backgroundTaskId: 'private' } } }),
    ...call({ name: 'Bash', block: { is_error: false }, row: { toolUseResult: { hiddenRunFailure: 'tests' } } }),
    ...call({ name: 'Bash', block: { is_error: false }, text: 'Command running in background with ID: private' }),
    ...call({ name: 'Bash', block: { is_error: 'private' } }),
    { ...claude.assistant({ text: 'private', at: at() }), isApiErrorMessage: true },
    claude.user({ text: '[Request interrupted by user]', at: at() }),
  ] })
  assert.deepEqual(await collected(cli), [counts({
    results: 16, unknown: 4, harmless: 2, turnErrors: 1, abortedTurns: 1, errors: { command: 3, file: 1, mcp: 1, denied: 2, other: 1 }, causes: { program: 1, permission: 1 },
  })])
})

const event = (payload) => ({ type: 'event_msg', timestamp: at(), payload })
const item = (fields, thread = 'codex') => event({ type: 'item_completed', thread_id: thread, item: { id: `item-${Math.random()}`, ...fields } })
const command = (fields, thread) => item({ type: 'CommandExecution', status: 'completed', exit_code: 0, aggregated_output: 'private', parsed_cmd: [{ type: 'unknown', cmd: 'private' }], ...fields }, thread)
const failedSearch = (cmd, exit = 1) => command({ status: 'failed', exit_code: exit, parsed_cmd: [{ type: 'search', cmd }] })
const response = (payload, time = at()) => ({ type: 'response_item', timestamp: time, payload })
let scripts = 0
/** A code-mode script: its call, the items inside it, and its output. */
const script = (state, items = [], text = '') => {
  const id = `script-${scripts += 1}`
  return [
    response({ type: 'custom_tool_call', name: 'exec', call_id: id, input: 'private' }), ...items,
    response({ type: 'custom_tool_call_output', call_id: id, output: [{ type: 'input_text', text: `Script ${state}\nWall time 1 second\nOutput:\n${text}` }] }),
  ]
}
const writeRollout = ({ machine, id = 'codex', rows, meta = {} }) => {
  const path = writeCodexSession({ machine, id, cwd: machine.personal, at: at(), items: [codex.user('Change the export')] })
  const [first, prompt] = readFileSync(path, 'utf8').trim().split('\n').map((line) => JSON.parse(line))
  Object.assign(first.payload, meta)
  writeFileSync(path, `${[first, prompt, ...rows].map((row) => JSON.stringify(row)).join('\n')}\n`)
  return path
}

test('a Codex result counts once from its completed item, also inside a script', async (t) => {
  const { machine, setup, cli } = scratch(t)
  await setup()
  const direct = { id: 'direct', type: 'McpToolCall', status: 'failed', server: 'private', tool: 'private', result: { isError: true } }
  writeRollout({ machine, rows: [
    // The failed command inside a completed script counts, and it explains the failed script.
    ...script('completed', [command(), command({ status: 'failed', exit_code: 1, aggregated_output: '(eval):1: no matches found: private*' })]),
    ...script('failed', [command({ status: 'failed', exit_code: 2 })]),
    // These scripts failed on their own.
    ...script('failed', [command()], 'private'), ...script('failed', [], 'apply_patch verification failed: private: Permission denied (os error 13)'),
    // The lines after a patch error quote the patch, so they name no cause.
    ...script('failed', [], 'apply_patch verification failed: no such lines in private:\nPermission denied'),
    ...script('failed', [], 'exec_command failed: CreateProcess { message: "Rejected(\\"private\\")" }'),
    ...script('running'), ...script('completed'),
    ...script('completed', [failedSearch('rg private'), failedSearch('find private'), failedSearch('grep private', 2)]),
    item({ type: 'FileChange', status: 'failed', stderr: 'private: Read-only file system' }), item({ type: 'FileChange', status: 'declined' }),
    item({ type: 'McpToolCall', status: 'failed', error: { message: 'user rejected MCP tool call' } }),
    item({ type: 'McpToolCall', status: 'failed', error: { message: 'This action was rejected due to unacceptable risk.\nReason: private' } }),
    item({ type: 'McpToolCall', status: 'failed', error: { message: 'The automatic permission approval review did not finish before its deadline. private' } }),
    item(direct), response({ type: 'function_call_output', call_id: 'direct', output: 'private' }),
    item({ type: 'Extension', kind: 'private' }), item({ type: 'AgentMessage', content: 'private' }),
    // Outputs with no item: an older command with its exit code, and one that says nothing.
    response({ type: 'function_call_output', call_id: 'old-ok', output: 'Chunk ID: 1\nProcess exited with code 0\nOutput:\nprivate' }),
    response({ type: 'function_call_output', call_id: 'old-failed', output: 'Process exited with code 2\nOutput:\nbash: line 1: private: command not found' }),
    response({ type: 'function_call_output', call_id: 'silent', output: 'private\nOutput:\nProcess exited with code 1' }),
    event({ type: 'turn_aborted', turn_id: 'a', reason: 'interrupted' }),
    event({ type: 'task_complete', turn_id: 'b', error: { message: 'private', codex_error_info: 'other' } }),
    event({ type: 'task_complete', turn_id: 'c' }),
  ] })
  assert.deepEqual(await collected(cli), [counts({
    results: 21, unknown: 2, harmless: 1, turnErrors: 1, abortedTurns: 1, errors: { command: 5, file: 3, mcp: 1, denied: 5, other: 1 }, causes: { shell: 1, readonly: 1, program: 1, permission: 1 },
  })])
})

test('a forked, copied or resumed transcript does not count a result again', async (t) => {
  const { machine, setup, cli } = scratch(t)
  const before = dateBefore({ date, days: 1 })
  const earlier = (minutes) => `${before}T10:0${minutes}:00.000Z`
  await setup(undefined, '--since', before)
  const [use, result] = failed({ name: 'Bash', id: 'toolu_shared', time: earlier(0) })
  const later = (row, uuid) => ({ ...row, uuid, timestamp: at() })
  const original = writeClaudeSession({ machine, id: 'original', cwd: machine.personal, rows: [
    // The replayed result has a new row ID and falls on the next day.
    start(earlier(0)), use, result, later(result, 'replayed'), ...failed({ name: 'Edit' }),
  ] })
  copyFileSync(original, original.replace(/original\.jsonl$/u, 'zz-copy.jsonl'))
  // Its name sorts first, and its copied rows carry the next day's time and no fork mark.
  writeClaudeSession({ machine, id: 'aa-resumed', cwd: machine.personal, rows: [start(), later(use, 'u1'), later(result, 'u2'), ...failed({ name: 'Write' })] })
  const inherited = [start(), ...failed({ name: 'Bash' })]
  writeClaudeSession({ machine, id: 'forked', cwd: machine.personal, rows: [
    ...inherited.map((row) => ({ ...row, forkedFrom: { sessionId: 'elsewhere' } })), start(),
    // A saved request repeats earlier results with no fork mark, row ID or time.
    { type: 'api-request-blob', hash: 'private', message: inherited.at(-1).message },
  ] })
  const seconds = Date.parse(at()) / 1000
  const rollout = writeRollout({ machine, id: 'codex-fork', meta: { forked_from_id: 'codex' }, rows: [
    response({ type: 'function_call_output', call_id: 'inherited-first', output: 'private' }),
    event({ type: 'task_started', started_at: seconds - 60 }), command({ status: 'failed', exit_code: 1 }, 'codex'),
    response({ type: 'function_call_output', call_id: 'inherited', output: 'private' }), event({ type: 'turn_aborted', turn_id: 'inherited' }),
    event({ type: 'task_started', started_at: seconds }), command({ status: 'failed', exit_code: 1 }, 'codex-fork'),
  ] })
  copyFileSync(rollout, `${rollout}.copy.jsonl`)

  const first = await collected(cli, date)
  assert.deepEqual([totalResults(first), first.reduce((sum, { errors }) => sum + errors.command, 0)], [1, 1])
  const second = await collected(cli)
  // One edit, one write and the fork's own command.
  assert.equal(totalResults(second), 3)
  assert.equal(second.reduce((sum, { abortedTurns }) => sum + abortedTurns, 0), 0)
  assert.deepEqual(second.reduce((sum, { errors }) => ({ command: sum.command + errors.command, file: sum.file + errors.file }), { command: 0, file: 0 }), { command: 1, file: 2 })
})

test('an unmarked copy adds nothing when its original has no rows that day', async (t) => {
  const { machine, setup, cli } = scratch(t)
  const before = dateBefore({ date, days: 1 })
  await setup(undefined, '--since', before)
  const rows = [start(`${before}T10:00:00.000Z`), ...failed({ name: 'Bash', time: `${before}T10:01:00.000Z` })]
  writeClaudeSession({ machine, id: 'original', cwd: machine.personal, rows })
  writeClaudeSession({ machine, id: 'aa-resumed', cwd: machine.personal, rows: rows.map((row, index) => ({ ...row, uuid: `copy-${index}`, timestamp: at() })) })
  assert.deepEqual(await collected(cli), [counts()])
})

test('a session across midnight counts each result on its own day', async (t) => {
  const { machine, setup, cli } = scratch(t)
  const before = dateBefore({ date, days: 1 })
  await setup(undefined, '--since', before)
  writeClaudeSession({ machine, id: 'overnight', cwd: machine.personal, rows: [
    start(`${before}T23:58:00.000Z`), ...failed({ name: 'Bash', time: `${before}T23:59:00.000Z` }),
    ...failed({ name: 'Edit', time: `${date}T00:01:00.000Z` }), ...call({ name: 'Read', time: `${date}T00:02:00.000Z` }),
  ] })
  assert.deepEqual(await collected(cli, date), [counts({ results: 1, errors: { command: 1 } })])
  assert.deepEqual(await collected(cli), [counts({ results: 2, errors: { file: 1 } })])
})

const dayRow = (on) => ({
  kind: 'day', date: on, collectorRelease: 'unknown', interactiveSessions: 0, eligibleSessions: 0,
  typedPrompts: 0, eligiblePrompts: 0, scheduledRuns: 0, excluded: { opening: 0, 'outside-sources': 0 },
})
const usage = (model, input) => ({ model, input, output: 10, cacheRead: 1000, cacheWrite: 5 })
const sessionOn = (on, { models, ...fields }) => ({
  kind: 'session', date: on, host: 'claude', session: `k:${'a'.repeat(64)}`, sessionKind: 'interactive', source: 'personal', typedPrompts: 1, turns: 2,
  tools: { file: 1, shell: 2, search: 0, delegation: 0, connector: 0, other: 0 }, wallMinutes: 5, transcriptRows: 9, models, ...fields,
})

test('the wire accepts days without the counts and rejects any text, key or impossible total in them', () => {
  const session = sessionOn(date, { models: [] })
  const envelope = (row) => ({ date, rows: [dayRow(date), row] })
  assert.equal(serializeEnvelope(envelope(session)), JSON.stringify(envelope(session)))
  const valid = counts({ results: 3, unknown: 1, errors: { command: 1, denied: 1 }, causes: { shell: 1 } })
  // A machine from before setup causes still sends its counts without them.
  const { causes, ...older } = valid
  for (const kept of [valid, older]) assert.deepEqual(JSON.parse(serializeEnvelope(envelope({ ...session, reliability: kept }))).rows[1].reliability, kept)
  for (const value of [
    null, 'private', {}, { ...valid, tool: 'private' }, { ...valid, results: 'private' }, { ...valid, unknown: -1 },
    { ...valid, errors: { ...valid.errors, private: 1 } }, { ...valid, errors: { ...valid.errors, command: 'private' } },
    { ...valid, causes: null }, { ...valid, causes: { shell: 1 } }, { ...valid, causes: { ...causes, private: 1 } }, { ...valid, causes: { ...causes, shell: 'private' } },
    // A refused call has no setup cause, so there cannot be more causes than failed commands and file calls.
    { ...valid, causes: { ...causes, program: 1 } }, { ...valid, errors: { command: 1 } }, { ...valid, results: 2 }, { ...valid, results: 2 ** 31 },
  ]) {
    assert.throws(() => serializeEnvelope(envelope({ ...session, reliability: value })), (error) => {
      assert.equal(error.message, 'wire row session fails at reliability')
      return true
    })
  }
})

/** The counts of a machine from before setup causes. */
const earlier = (fields) => {
  const { causes, ...rest } = counts(fields)
  return rest
}

test('Machines compares machines by day and model, and leaves a day without counts unmeasured', (t) => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec(analyticsSchema)
  const today = localDate(Date.now())
  const [older, newer] = [3, 2].map((days) => dateBefore({ date: today, days }))
  const store = (machine, on, sessions) => storeIngest({ db, machine, now: Date.now(), text: serializeEnvelope({ date: on, rows: [dayRow(on), ...sessions.map((fields) => sessionOn(on, fields))] }) })
  const opus = usage('claude-opus-5-5', 100)
  store('machine-a', older, [{ models: [opus] }])
  store('machine-a', newer, [
    { models: [opus], reliability: earlier({ results: 4, unknown: 1, harmless: 1, errors: { command: 1 } }) },
    { models: [opus], reliability: earlier({ results: 2, turnErrors: 1, abortedTurns: 1, errors: { denied: 1 } }) },
    { models: [opus, usage('claude-sonnet-5-5', 20)], reliability: earlier({ results: 5, errors: { mcp: 2 } }) },
    { models: [], reliability: earlier() },
    { host: 'codex', models: [usage('gpt-5.5', 30)], reliability: earlier({ results: 9, errors: { command: 3 } }) },
  ])
  store('machine-b', newer, [{ models: [opus], reliability: earlier() }])
  const each = { typedPrompts: 1, turns: 2, tools: 3, wallMinutes: 5 }
  const work = (sessions, newTokens) => ({ sessions, ...Object.fromEntries(Object.entries(each).map(([field, n]) => [field, n * sessions])), newTokens })
  store('machine-c', newer, [])
  const { efficiency, machines } = hubPages['/machines'](db, 7)
  assert.deepEqual(efficiency, [
    { machine: 'machine-a', date: older, host: 'claude', ...work(1, 115), models: [{ host: 'claude', model: 'claude-opus-5-5', ...work(1, 115) }] },
    { machine: 'machine-a', date: newer, host: 'claude', ...work(4, 380),
      reliability: earlier({ results: 11, unknown: 1, harmless: 1, turnErrors: 1, abortedTurns: 1, errors: { command: 1, denied: 1, mcp: 2 } }),
      models: [
        { host: 'claude', model: 'claude-opus-5-5', ...work(2, 230), reliability: earlier({ results: 6, unknown: 1, harmless: 1, turnErrors: 1, abortedTurns: 1, errors: { command: 1, denied: 1 } }) },
        { host: 'claude', model: 'several', ...work(1, 150), reliability: earlier({ results: 5, errors: { mcp: 2 } }) },
        { host: 'claude', model: 'unknown', ...work(1, 0), reliability: earlier() },
      ] },
    { machine: 'machine-a', date: newer, host: 'codex', ...work(1, 45), reliability: earlier({ results: 9, errors: { command: 3 } }),
      models: [{ host: 'codex', model: 'gpt-5.5', ...work(1, 45), reliability: earlier({ results: 9, errors: { command: 3 } }) }] },
    { machine: 'machine-b', date: newer, host: 'claude', ...work(1, 115), reliability: earlier(), models: [{ host: 'claude', model: 'claude-opus-5-5', ...work(1, 115), reliability: earlier() }] },
  ])
  // A machine whose last report is before the period is listed as one that did not report.
  store('machine-d', dateBefore({ date: newer, days: 20 }), [])
  assert.deepEqual([machines, hubPages['/machines'](db, 7).machines.at(-1)], [['machine-a', 'machine-b', 'machine-c'].map((label) => ({ label, reported: true })), { label: 'machine-d', reported: false }])
})

test('setup errors divide only by the results of sessions that looked for a cause', (t) => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec(analyticsSchema)
  const on = dateBefore({ date: localDate(Date.now()), days: 2 })
  const sessions = [
    { reliability: counts({ results: 40, errors: { command: 3 }, causes: { shell: 2 } }) },
    { reliability: counts({ results: 10, errors: { file: 1 }, causes: { permission: 1 } }) },
    { reliability: earlier({ results: 500, errors: { command: 9 } }) }, {},
  ]
  storeIngest({ db, machine: 'machine-a', now: Date.now(), text: serializeEnvelope({ date: on, rows: [dayRow(on), ...sessions.map((fields) => sessionOn(on, { models: [usage('claude-opus-5-5', 100)], ...fields }))] }) })
  const [{ reliability, setup, models: [model] }] = hubPages['/machines'](db, 7).efficiency
  assert.equal(reliability.results, 550)
  assert.deepEqual(setup, { results: 50, causes: { ...noCauses, shell: 2, permission: 1 } })
  assert.deepEqual(model.setup, setup)
})
