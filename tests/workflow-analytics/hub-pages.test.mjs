import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { dateBefore, localDate } from '../../plugins/workflow-analytics/scripts/dream-calendar.mjs'
import { serializeEnvelope } from '../../plugins/workflow-analytics/scripts/dream-wire-schema.mjs'
import { analyticsSchema, storeFieldGuide, storeIngest } from '../../plugins/workflow-analytics/scripts/hub-analytics.mjs'
import { hubPages } from '../../plugins/workflow-analytics/scripts/hub-pages.mjs'

const hubScript = fileURLToPath(new URL('../../plugins/workflow-analytics/scripts/workflow-analytics-hub.mjs', import.meta.url))
const now = Date.now()
const today = localDate(now)
const first = dateBefore({ date: today, days: 3 })
const second = dateBefore({ date: today, days: 2 })
const key = (char) => `k:${char.repeat(64)}`
const day = (date) => ({
  kind: 'day', date, collectorRelease: '6.72.1', interactiveSessions: 1, eligibleSessions: 1,
  typedPrompts: 2, eligiblePrompts: 2, scheduledRuns: 0, excluded: { opening: 0, 'outside-sources': 0 },
})
const tools = { file: 0, shell: 0, search: 0, delegation: 0, connector: 0, other: 0 }
const session = ({ date, id, sessionKind, model, input, cacheRead, cacheWrite }) => ({
  kind: 'session', date, host: 'claude', session: key(id), sessionKind, source: 'personal',
  typedPrompts: 0, turns: 1, tools, wallMinutes: 1, transcriptRows: 1, models: [{ model, input, output: 10, cacheRead, cacheWrite }],
})
const round = ({ date, run = 'c', round: number, pr = key('d'), blocker = 0, reviewKind = 'review-loop' }) => ({
  kind: 'review-round', date, host: 'claude', session: key('a'), id: key(String(number % 10)), reviewKind, run: key(run), round: number, pr,
  findings: { blocker: blocker + 5, should: 6, nit: 0 }, newFindings: { blocker, should: 1 },
  preventable: { 'docs-drift': 1, 'pr-claims': 0, 'viewport-a11y': 0, 'tests-without-fix': 0 }, verdict: 'changes',
})
const delegate = ({ date, task, group = 'work', restart = false }) => ({
  kind: 'delegate', date, host: 'claude', session: key('a'), id: key(task), task: key(task),
  role: group === 'work' ? 'implementation' : 'review', group, provider: 'codex', native: false, remote: false, restart,
})
const guide = { eligiblePrompts: 20, scoredPrompts: 16, corrections: 4, captures: 0, misses: { shown: 0, notShown: 0, unknown: 0 }, store: { active: 1, candidate: 0, standing: 0, suppressed: 0 } }

const hubDb = (t) => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec(analyticsSchema)
  const store = (machine, date, rows) => storeIngest({ db, machine, now, text: serializeEnvelope({ date, rows: [day(date), ...rows] }) })
  return { db, store }
}

test('Overview counts new tokens without cache reads, charges later follow-ups and cancels to the delegate\'s date, and counts a PR once', (t) => {
  t.mock.method(Date, 'now', () => now)
  const { db, store } = hubDb(t)
  store('machine-a', first, [
    session({ date: first, id: '1', sessionKind: 'interactive', model: 'claude-opus-5-5', input: 100, cacheRead: 1000, cacheWrite: 0 }),
    session({ date: first, id: '2', sessionKind: 'delegate', model: 'claude-sonnet-5-5', input: 300, cacheRead: 500, cacheWrite: 90 }),
    session({ date: first, id: '4', sessionKind: 'agent-launched', model: 'claude-sonnet-5-5', input: 40, cacheRead: 0, cacheWrite: 0 }),
    round({ date: first, round: 1, blocker: 2 }), round({ date: first, round: 2 }), round({ date: first, round: 1, run: 'e', pr: null }),
    delegate({ date: first, task: 'f' }), delegate({ date: first, task: '7', restart: true }), delegate({ date: first, task: '8' }),
    delegate({ date: first, task: '6' }), delegate({ date: first, task: '9', group: 'review' }),
  ])
  store('machine-a', second, [
    { kind: 'follow-up', id: key('0'), date: second, host: 'claude', task: key('f'), role: 'implementation', n: 1, mode: 'queue', afterHandback: true, chars: 10, source: 'personal', send: key('5') },
    { kind: 'delegate-cancel', id: key('b'), date: second, task: key('6') },
    round({ date: second, round: 3 }),
  ])
  // A Field Guide date with no core rows still gets an entry, and old dates fall outside the window.
  storeFieldGuide({ db, machine: 'machine-b', text: JSON.stringify({ date: second, day: guide, sync: null }) })
  store('machine-a', dateBefore({ date: today, days: 40 }), [session({ date: dateBefore({ date: today, days: 40 }), id: '3', sessionKind: 'interactive', model: 'claude-haiku-5-5', input: 5, cacheRead: 5, cacheWrite: 5 })])
  const { days, period, previous, guideStarts } = hubPages['/overview'](db)
  assert.deepEqual(days, [
    { machine: 'machine-a', date: first, newTokens: 560, models: [{ model: 'claude-opus-5-5', newTokens: 110, subAgentTokens: 0 }, { model: 'claude-sonnet-5-5', newTokens: 450, subAgentTokens: 450 }], cacheRead: 1500, subAgentTokens: 450, sessions: 3, workDelegates: 4, reviewDelegates: 1, firstTime: 1, preventable: 3, prRounds: 0, prs: 0 },
    { machine: 'machine-a', date: second, newTokens: 0, models: [], cacheRead: 0, subAgentTokens: 0, sessions: 0, workDelegates: 0, reviewDelegates: 0, firstTime: 0, preventable: 1, prRounds: 3, prs: 1 },
    { machine: 'machine-b', date: second, scoredPrompts: 16, corrections: 4, fieldGuidePrompts: 20 },
  ])
  assert.deepEqual({ ...guideStarts }, { 'machine-b': second })
  assert.equal(period.start, dateBefore({ date: today, days: 28 }))
  // The day 40 days back is in the 28 days before this period, and only there.
  assert.deepEqual(previous.days.map(({ date, newTokens }) => [date, newTokens]), [[dateBefore({ date: today, days: 40 }), 20]])
})

test('Overview sends the period before, with its own gaps, and none when the ledger does not reach that far', (t) => {
  t.mock.method(Date, 'now', () => now)
  const { db, store } = hubDb(t)
  const ago = (days) => dateBefore({ date: today, days })
  store('machine-a', ago(14), [delegate({ date: ago(14), task: 'f' })])
  store('machine-a', ago(8), [round({ date: ago(8), round: 1 })])
  // A cancel sent after the earlier period ended does not reach back into it, as with a cancel sent after today.
  store('machine-a', ago(7), [{ kind: 'delegate-cancel', id: key('b'), date: ago(7), task: key('f') }])
  const { previous } = hubPages['/overview'](db, 7)
  assert.deepEqual([previous.start, previous.end], [ago(14), ago(8)])
  assert.deepEqual(previous.days.map(({ date, firstTime }) => [date, firstTime]), [[ago(14), 1], [ago(8), 0]])
  assert.deepEqual(previous.collection.filter(({ missing }) => missing.length).map(({ date }) => date), [13, 12, 11, 10, 9].map(ago))
  assert.deepEqual(previous.days.map(({ prRounds, prs }) => [prRounds, prs]), [[0, 0], [1, 1]])
  assert.equal(hubPages['/overview'](db, 90).previous.start, ago(180))
  assert.equal(hubPages['/overview'](db, 180).previous, null)
})

test('Overview puts all of a PR\'s rounds on its last review day, so the days add up to the period\'s rounds per PR', (t) => {
  t.mock.method(Date, 'now', () => now)
  const { db, store } = hubDb(t)
  const ago = (days) => dateBefore({ date: today, days })
  const other = key('e')
  // PR d spans three days here and the start of the period. PR e shares a day with it, and has a second loop.
  store('machine-a', ago(8), [round({ date: ago(8), round: 1 })])
  store('machine-a', ago(5), [round({ date: ago(5), round: 1 }), round({ date: ago(5), round: 2 })])
  store('machine-a', ago(4), [round({ date: ago(4), round: 3 }), round({ date: ago(4), round: 1, run: 'f', pr: other }), round({ date: ago(4), round: 1, run: '9', pr: other, reviewKind: 'review-panel' })])
  store('machine-a', ago(2), [round({ date: ago(2), round: 4 }), round({ date: ago(2), round: 1, run: 'b', pr: null })])
  // Another machine reviews a PR with the same key. Its dates do not move the first machine's.
  store('machine-b', ago(5), [round({ date: ago(5), round: 1 })])
  store('machine-b', ago(1), [round({ date: ago(1), round: 2 })])
  const { days, previous } = hubPages['/overview'](db, 7)
  const reviewed = (rows) => rows.filter(({ prs }) => prs).map(({ machine, date, prRounds, prs }) => [machine, date, prRounds, prs])
  assert.deepEqual(reviewed(days), [['machine-a', ago(4), 2, 1], ['machine-a', ago(2), 4, 1], ['machine-b', ago(1), 2, 1]])
  // Eight rounds named a PR in the period, on three machine and PR pairs.
  const total = (field) => days.reduce((sum, day) => sum + day[field], 0)
  assert.deepEqual([total('prRounds'), total('prs')], [8, 3])
  // The round before the period belongs to the period before.
  assert.deepEqual(reviewed(previous.days), [['machine-a', ago(8), 1, 1]])
})

// Every property that a Log entry may have. A new one needs a decision that it cannot identify anything.
const logFields = new Set(['date', 'machine', 'kind', 'host', 'sessionKind', 'source', 'typedPrompts', 'turns', 'wallMinutes', 'tools', 'file', 'shell', 'search', 'delegation', 'connector', 'other',
  'models', 'model', 'input', 'output', 'cacheRead', 'cacheWrite', 'reviewKind', 'round', 'rounds', 'current', 'verdict', 'findings', 'newFindings', 'blocker', 'should', 'nit',
  'preventable', 'docs-drift', 'pr-claims', 'viewport-a11y', 'tests-without-fix', 'outcomes', 'accepted', 'rejected', 'duplicate', 'unrelated', 'regression', 'lead', 'builder', 'reviewer', 'arbiters',
  'role', 'provider', 'native', 'remote', 'restart', 'cancelled', 'followUps', 'afterHandback'])
const fieldsIn = (value) => (value === null || typeof value !== 'object' ? [] : [...(Array.isArray(value) ? [] : Object.keys(value)), ...Object.values(value).flatMap(fieldsIn)])
const textsIn = (value) => (typeof value === 'string' ? [value] : value === null || typeof value !== 'object' ? [] : Object.values(value).flatMap(textsIn))

test('Log entries carry their counts and their loop\'s rounds, and no identifier', (t) => {
  t.mock.method(Date, 'now', () => now)
  const { db, store } = hubDb(t)
  const models = { lead: 'claude-opus-5-6', builder: null, reviewer: 'gpt-6.2-sol' }
  const outcomes = { accepted: 1, rejected: 0, duplicate: 0, unrelated: 0, regression: 0 }
  const arbiter = (run) => ({ kind: 'review-arbiter', date: second, host: 'claude', session: key('a'), id: key('2'), run: key(run), model: 'gpt-6.3-astra' })
  const followUp = (id, afterHandback) => ({ kind: 'follow-up', id: key(id), date: second, host: 'claude', task: key('f'), role: 'implementation', n: 1, mode: 'queue', afterHandback, chars: 10, source: 'personal', send: key(id) })
  store('machine-a', first, [
    { ...session({ date: first, id: '1', sessionKind: 'interactive', model: 'claude-opus-5-5', input: 100, cacheRead: 1000, cacheWrite: 7 }), typedPrompts: 3, tools: { ...tools, shell: 4 } },
    { ...round({ date: first, round: 1, blocker: 2 }), models, outcomes: null },
    delegate({ date: first, task: 'f' }), delegate({ date: first, task: '6', restart: true }),
    // From before models were recorded, so its arbiter is unknown.
    round({ date: first, round: 1, run: '7' }),
  ])
  store('machine-a', second, [
    { ...round({ date: second, round: 2 }), models, outcomes }, arbiter('c'), arbiter('7'),
    followUp('3', true), followUp('4', false), { kind: 'delegate-cancel', id: key('b'), date: second, task: key('6') },
  ])
  // Another machine's loop and task can share a key.
  store('machine-b', second, [{ ...round({ date: second, round: 1 }), models }, delegate({ date: second, task: 'f' })])
  // The wire refuses unknown nested fields, so these rows skip it. None of the fields may reach the page.
  const extra = (counts) => ({ ...counts, privateField: 1 })
  const stored = { ...round({ date: first, round: 1 }), models: extra(models), outcomes: extra(outcomes) }
  db.prepare('INSERT INTO ingest_ledger VALUES (?, ?, ?)').run('machine-c', first, JSON.stringify([
    { ...stored, findings: extra(stored.findings), newFindings: extra(stored.newFindings), preventable: extra(stored.preventable) },
    { ...session({ date: first, id: '1', sessionKind: 'interactive', model: 'claude-opus-5-5', input: 1, cacheRead: 0, cacheWrite: 0 }), tools: extra(tools) },
  ]))
  const { activity } = hubPages['/log'](db)
  assert.deepEqual(activity.filter(({ machine }) => machine === 'machine-c').flatMap((entry) => Object.keys(entry).filter((field) => fieldsIn(entry[field]).includes('privateField'))), [])
  const of = (machine, kind) => activity.filter((entry) => entry.machine === machine && entry.kind === kind)
  assert.deepEqual(of('machine-a', 'session'), [{
    date: first, machine: 'machine-a', kind: 'session', host: 'claude', sessionKind: 'interactive', source: 'personal', typedPrompts: 3, turns: 1, wallMinutes: 1, tools: { shell: 4 },
    models: [{ model: 'claude-opus-5-5', input: 100, output: 10, cacheRead: 1000, cacheWrite: 7 }],
  }])
  const [last, untracked, start] = of('machine-a', 'review-round')
  const rounds = (current) => [{ date: first, round: 1, verdict: 'changes', blocker: 7, should: 6, current: current === 1 }, { date: second, round: 2, verdict: 'changes', blocker: 5, should: 6, current: current === 2 }]
  assert.deepEqual(last, {
    date: second, machine: 'machine-a', kind: 'review-round', host: 'claude', reviewKind: 'review-loop', round: 2, verdict: 'changes', findings: { blocker: 5, should: 6, nit: 0 },
    newFindings: { blocker: 0, should: 1 }, preventable: { 'docs-drift': 1 }, outcomes, models, arbiters: ['gpt-6.3-astra'], rounds: rounds(2),
  })
  assert.deepEqual([start.outcomes, start.rounds], [null, rounds(1)])
  assert.deepEqual([untracked.arbiters, untracked.rounds.length, Object.hasOwn(untracked, 'outcomes'), Object.hasOwn(untracked, 'models')], [null, 1, false, false])
  assert.deepEqual(of('machine-a', 'delegate').map(({ role, restart, cancelled, followUps, afterHandback }) => [role, restart, cancelled, followUps, afterHandback]),
    [['implementation', true, true, 0, 0], ['implementation', false, false, 2, 1]])
  assert.deepEqual([of('machine-b', 'review-round')[0].rounds.length, of('machine-b', 'review-round')[0].arbiters, of('machine-b', 'delegate')[0].followUps], [1, [], 0])
  assert.deepEqual([...new Set(fieldsIn(activity))].filter((field) => !logFields.has(field)), [])
  assert.deepEqual(textsIn(activity).filter((text) => !/^[a-z0-9.-]{1,32}$/u.test(text)), [])
})

test('a Log entry\'s loop keeps the rounds past the page\'s 100 entries', (t) => {
  t.mock.method(Date, 'now', () => now)
  const { db, store } = hubDb(t)
  store('machine-a', first, [round({ date: first, round: 1 })])
  store('machine-a', second, Array.from({ length: 100 }, (_, index) => round({ date: second, round: index + 2, run: index === 99 ? 'c' : 'e' })))
  const { activity } = hubPages['/log'](db)
  assert.equal(activity.length, 100)
  assert.deepEqual(activity[0].rounds.map(({ date }) => date), [first, second])
})

test('Review loops groups new findings by kind and round, with the sixth round on in one bucket', (t) => {
  const { db, store } = hubDb(t)
  const old = dateBefore({ date: today, days: 100 })
  store('machine-a', old, [1, 2, 3].map((number) => round({ date: old, round: number, blocker: number === 1 ? 3 : 0 })))
  store('machine-a', first, [6, 7].map((number) => round({ date: first, round: number, blocker: 1 })))
  store('machine-b', first, [round({ date: first, round: 1, reviewKind: 'review-panel', blocker: 1 })])
  const kinds = hubPages['/review-loops'](db, 180).kinds.map(({ kind, runs, rounds }) => ({ kind, runs, rounds }))
  assert.deepEqual(kinds, [
    { kind: 'review-loop', runs: 1, rounds: [
      { round: '1', rounds: 1, blocker: 3, should: 1 }, { round: '2', rounds: 1, blocker: 0, should: 1 },
      { round: '3', rounds: 1, blocker: 0, should: 1 }, { round: '6+', rounds: 2, blocker: 2, should: 2 },
    ] },
    { kind: 'review-panel', runs: 1, rounds: [{ round: '1', rounds: 1, blocker: 1, should: 1 }] },
  ])
})

test('Review loops separates missing Sol outcomes from recorded zeroes and untagged rounds', (t) => {
  const { db, store } = hubDb(t)
  const row = round({ date: first, round: 2 })
  const zero = { accepted: 0, rejected: 0, duplicate: 0, unrelated: 0, regression: 0 }
  const counts = { accepted: 1, rejected: 2, duplicate: 3, unrelated: 4, regression: 5 }
  store('machine-a', first, [row, { ...row, outcomes: null }, { ...row, outcomes: zero }, { ...row, outcomes: counts }])
  store('machine-b', first, [{ ...row, outcomes: counts }, { ...round({ date: first, round: 3 }), outcomes: null }])
  const [secondRound, thirdRound] = hubPages['/review-loops'](db).kinds[0].rounds
  assert.deepEqual(secondRound.outcomes, { tracked: 4, recorded: 3, accepted: 2, rejected: 4, duplicate: 6, unrelated: 8, regression: 10 })
  assert.deepEqual(thirdRound.outcomes, { tracked: 1, recorded: 0, ...zero })
})

test('Review loops counts each loop once by who built and reviewed it, and the loops that reached an arbiter', (t) => {
  const { db, store } = hubDb(t)
  const opus = 'claude-opus-5-6'
  const sol = 'gpt-6.2-sol'
  const by = (models, row) => ({ ...round({ date: first, round: 1, ...row }), models: { lead: opus, builder: null, reviewer: sol, ...models } })
  const arbiter = (run, id) => ({ kind: 'review-arbiter', date: first, host: 'claude', session: key('a'), id: key(id), run: run && key(run), model: 'gpt-6.3-astra' })
  store('machine-a', first, [
    by({}, { run: '1', blocker: 2 }), by({}, { run: '1', round: 2 }),
    by({ builder: sol, reviewer: opus }, { run: '2' }),
    // A second reviewer joins, so no single model reviewed this loop.
    by({}, { run: '3' }), by({ reviewer: opus }, { run: '3', round: 2 }),
    // One round predates the models, so an earlier arbiter would be missing too.
    round({ date: first, round: 1, run: '4' }), by({}, { run: '4', round: 2 }),
    // A retried arbiter is still one loop.
    arbiter('1', '5'), arbiter('1', '6'), arbiter('4', '7'), arbiter(null, '8'),
  ])
  // Another machine's loop can share a key.
  store('machine-b', first, [by({}, { run: '1' })])
  const [{ models, daily, before }] = hubPages['/review-loops'](db).kinds
  assert.deepEqual(models, {
    loops: 4, arbitrated: 1, untracked: 1, unmatched: 1,
    pairs: [
      { implementer: opus, reviewer: sol, loops: 2, arbitrated: 1, rounds: 3, blocker: 2, should: 3 },
      { implementer: opus, reviewer: 'several', loops: 1, arbitrated: 0, rounds: 2, blocker: 0, should: 2 },
      { implementer: sol, reviewer: opus, loops: 1, arbitrated: 0, rounds: 1, blocker: 0, should: 1 },
    ],
  })
  assert.deepEqual(daily.find(({ date }) => date === first), { date: first, rounds: 8, blocker: 2, should: 8, loops: 4, arbitrated: 1, untracked: 1 })
  assert.equal(before, null, 'nothing was reported before')
})

test('Review loops counts an arbiter that ran after midnight on its loop\'s dates', (t) => {
  const { db, store } = hubDb(t)
  const ago = (days) => dateBefore({ date: today, days })
  const models = { lead: 'claude-opus-5-6', builder: null, reviewer: 'gpt-6.2-sol' }
  const arbiter = (run, date) => ({ kind: 'review-arbiter', date, host: 'claude', session: key('a'), id: key(run), run: key(run), model: 'gpt-6.3-astra' })
  const rows = { 8: [{ ...round({ date: ago(8), round: 1, run: '1' }), models }], 7: [arbiter('1', ago(7))], 4: [{ ...round({ date: ago(4), round: 1, run: '2' }), models }], 3: [arbiter('2', ago(3))] }
  for (let days = 14; days > 0; days--) store('machine-a', ago(days), rows[days] ?? [])
  const [{ models: now, daily, before }] = hubPages['/review-loops'](db, 7).kinds
  assert.deepEqual([now.loops, now.arbitrated, now.unmatched], [1, 1, 0])
  assert.deepEqual([before.loops, before.arbitrated], [1, 1])
  assert.deepEqual(daily.filter(({ loops }) => loops).map(({ date, arbitrated }) => [date, arbitrated]), [[ago(4), 1]])
})

test('Review loops compares with the period before only when every machine reported in both', (t) => {
  const { db, store } = hubDb(t)
  const ago = (days) => dateBefore({ date: today, days })
  for (let days = 14; days > 0; days--) store('machine-a', ago(days), [round({ date: ago(days), round: 1, blocker: days > 7 ? 2 : 1 })])
  const read = () => hubPages['/review-loops'](db, 7).kinds[0]
  assert.deepEqual(read().before, { rounds: 7, blocker: 14, should: 7, loops: 0, arbitrated: 0, untracked: 1 })
  // A machine that joins in this period would look like a rise, and its missing day is a gap.
  store('machine-b', ago(3), [])
  store('machine-b', ago(1), [])
  assert.equal(read().before, null)
  assert.deepEqual(read().daily.map(({ blocker }) => blocker), [1, 1, 1, 1, 1, undefined, 1])
})

const configCheck = (t, overrides) => {
  const scratch = mkdtempSync(join(tmpdir(), 'wa-config-'))
  t.after(() => rmSync(scratch, { recursive: true, force: true }))
  const path = join(scratch, 'config.json')
  writeFileSync(path, JSON.stringify({
    host: 'hub.example.ts.net', logins: ['user@example.invalid'], machines: { nodeA: 'machine-a', nodeB: 'machine-b' },
    socket: join(scratch, 'hub.sock'), database: join(scratch, 'missing', 'hub.db'), ...overrides,
  }))
  // `backup` reads the config first, so a refused config fails before any file is touched.
  return spawnSync(process.execPath, [hubScript, 'backup', '--config', path], { encoding: 'utf8' }).stderr
}

test('hub config display names must name configured machines with unique, single-line names', (t) => {
  const refusal = /hub config labels must map machine labels to unique display names/u
  for (const labels of [{ 'machine-c': 'Other' }, { 'machine-a': '' }, { 'machine-a': ' Padded' }, { 'machine-a': 'Two\nlines' },
    { 'machine-a': 'x'.repeat(41) }, { 'machine-a': 'Same', 'machine-b': 'Same' }, ['Desk'],
    { 'machine-a': 'Desk\u0000' }, { 'machine-a': 'Two\u2028lines' }]) {
    assert.match(configCheck(t, { labels }), refusal, JSON.stringify(labels))
  }
  assert.doesNotMatch(configCheck(t, { labels: { 'machine-a': 'Desk A', 'machine-b': 'Laptop' } }), refusal)
})

test('directoryPort must be a distinct HTTPS port', (t) => {
  // A valid config reaches backup's check for the deliberately missing directory.
  for (const directoryPort of [1, 65535, 443]) {
    assert.match(configCheck(t, { host: 'hub.example.ts.net:8443', directoryPort }), /must be a directory/u)
  }
  for (const directoryPort of [0, -1, 65536, 8443.5, '8443', null, true, {}, [], 443]) {
    assert.match(configCheck(t, { directoryPort }), /directoryPort/u, JSON.stringify(directoryPort))
  }
  assert.match(configCheck(t, { host: 'hub.example.ts.net:8443', directoryPort: 8443 }), /directoryPort/u)
})

test('Overview limits Field Guide to the selected range, including older dates when expanded', (t) => {
  t.mock.method(Date, 'now', () => now)
  const { db } = hubDb(t)
  const old = dateBefore({ date: today, days: 40 })
  for (const [machine, date] of [['machine-b', old], ['machine-a', second], ['machine-b', dateBefore({ date: today, days: 200 })]]) {
    storeFieldGuide({ db, machine, text: JSON.stringify({ date, day: guide, sync: null }) })
  }
  // A sync-only row has no day and no counts.
  storeFieldGuide({ db, machine: 'machine-a', text: JSON.stringify({ date: first, day: null, sync: { at: new Date(now).toISOString(), revision: 1, current: true, projects: false } }) })
  const { days, fieldGuide } = hubPages['/overview'](db)
  assert.deepEqual(days.map(({ machine, date }) => [machine, date]), [['machine-a', second]])
  assert.deepEqual(fieldGuide.map(({ date }) => date), [second])
  assert.deepEqual(hubPages['/overview'](db, 180).fieldGuide, [
    { machine: 'machine-b', date: old, scoredPrompts: 16, corrections: 4, fieldGuidePrompts: 20 },
    { machine: 'machine-a', date: second, scoredPrompts: 16, corrections: 4, fieldGuidePrompts: 20 },
  ])
})

test('a new push and a Field Guide sync cannot fill a missing collection date', (t) => {
  t.mock.method(Date, 'now', () => now)
  const { db, store } = hubDb(t)
  const yesterday = dateBefore({ date: today, days: 1 })
  store('machine-a', first, [])
  store('machine-a', yesterday, [])
  store('machine-b', first, [])
  storeFieldGuide({ db, machine: 'machine-a', text: JSON.stringify({ date: second, day: guide, sync: null }) })
  storeFieldGuide({ db, machine: 'machine-b', text: JSON.stringify({ date: yesterday, day: null, sync: { at: new Date(now).toISOString(), revision: 1 } }) })
  const overview = hubPages['/overview'](db)
  assert.equal(overview.machines[1].pushedAt, new Date(now).toISOString())
  assert.deepEqual(overview.collection.slice(-3), [
    { date: first, missing: [] },
    { date: second, missing: ['machine-a', 'machine-b'] },
    { date: yesterday, missing: ['machine-b'] },
  ])
  assert.equal(overview.machines[1].lastDay, first)
  assert.deepEqual(overview.collection.at(-4).missing, [])
  const page = hubPages['/field-guide'](db)
  assert.equal(page.daily.length, 14)
  assert.deepEqual(page.daily.at(-2), {
    date: second, missing: ['machine-b'], reported: 1, eligible: 20, scored: 16, captures: 0, misses: 0,
  })
  assert.deepEqual(page.daily.at(-1), { date: yesterday, missing: ['machine-a', 'machine-b'], reported: 0 })
  assert.deepEqual(page.machines.map(({ lastDay }) => lastDay), [second, null])
})

test('daily Field Guide counts add machines, replace retries and exclude today', (t) => {
  t.mock.method(Date, 'now', () => now)
  const { db } = hubDb(t)
  for (const [machine, date, captures] of [['a', second, 10], ['a', second, 0], ['b', second, 4], ['a', today, 30]]) {
    const day = { ...guide, captures, misses: { shown: 1, notShown: 2, unknown: 3 } }
    storeFieldGuide({ db, machine, text: JSON.stringify({ date, day, sync: null }) })
  }
  const page = hubPages['/field-guide'](db)
  assert.deepEqual(page.daily.at(-2), { date: second, missing: [], reported: 2, eligible: 40, scored: 32, captures: 4, misses: 12 })
  assert.equal(page.machines[0].lastDay, second)
})

test('page ranges share closed activity dates, actual freshness and private session counts', (t) => {
  t.mock.method(Date, 'now', () => now)
  const { db, store } = hubDb(t)
  const ago = (days) => dateBefore({ date: today, days })
  for (const offset of [8, 7, 1, 0]) {
    const date = ago(offset)
    const entry = session({ date, id: '1', sessionKind: 'interactive', model: 'claude-opus-5-5', input: 1, cacheRead: 0, cacheWrite: 0 })
    store('a', date, [{ ...entry, typedPrompts: offset }, round({ date, round: 1 })])
    storeFieldGuide({ db, machine: 'a', text: JSON.stringify({ date, day: guide, sync: null }) })
    db.prepare('INSERT INTO hub_reports VALUES (?, ?, ?)').run(ago(offset - 1), date, new Date(now).toISOString())
  }
  const data = Object.fromEntries(Object.entries(hubPages).map(([path, read]) => [path, read(db, 7)]))
  for (const page of Object.values(data)) {
    assert.equal(page.period.start, ago(7))
    assert.equal(page.period.end, ago(1))
    assert.equal(page.period.asOf, new Date(now).toISOString())
    assert.doesNotMatch(JSON.stringify(page), /k:[0-9a-f]{64}/u)
  }
  assert.deepEqual(data['/overview'].days.map(({ date }) => date), [ago(7), ago(1)])
  assert.deepEqual(data['/overview'].days.map(({ models: [model] }) => model.newTokens), [11, 11])
  assert.equal(data['/review-loops'].kinds[0].rounds[0].rounds, 2)
  assert.equal(data['/log'].activity.length, 4)
  assert.equal(data['/log'].nights.length, 2)
  assert.deepEqual(data['/reports'].reports.map(({ date }) => date), [ago(1), ago(7)])
  assert.equal(data['/field-guide'].weeks.reduce((sum, row) => sum + row.captures, 0), guide.captures * 2)
  assert.equal(hubPages['/log'](db, 14).activity.length, 6)
})
