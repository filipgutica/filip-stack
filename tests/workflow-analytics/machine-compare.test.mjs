import assert from 'node:assert/strict'
import test from 'node:test'
import { choicesOf, defaultChoice, figuresOf, vitalsOf } from '../../apps/workflow-analytics-ui/src/efficiency.ts'

const opus = 'claude-opus-5-5'
const counted = ({ results, unknown = 0, harmless = 0, ...errors }) => ({
  results, unknown, harmless, turnErrors: 7, abortedTurns: 9, errors: { command: 0, file: 0, mcp: 0, denied: 0, other: 0, ...errors },
})
/** A machine's day on one host, from its models. Tool calls differ from results, so a wrong denominator shows. */
const entry = (machine, date, models, host = 'claude') => {
  const rows = models.map(({ model = opus, turns = 50, newTokens = 1000, reliability }) => ({
    host, model, sessions: 1, typedPrompts: 1, turns, tools: 10, wallMinutes: 5, newTokens, ...(reliability && { reliability: counted(reliability) }),
  }))
  const measured = rows.flatMap(({ reliability }) => reliability ?? [])
  const sum = (field) => rows.reduce((total, row) => total + row[field], 0)
  return {
    machine, date, host, sessions: rows.length, typedPrompts: rows.length, turns: sum('turns'), tools: 10, wallMinutes: 5, newTokens: sum('newTokens'),
    ...(measured.length && { reliability: counted({ ...Object.fromEntries(['results', 'unknown', 'harmless'].map((field) => [field, measured.reduce((total, row) => total + row[field], 0)])), command: measured.reduce((total, { errors }) => total + errors.command, 0) }) }),
    models: rows,
  }
}
const machines = ['laptop', 'desktop']
const compare = ({ entries, id = `claude.${opus}`, reported = machines }) => {
  const choice = choicesOf(entries).find((item) => item.id === id)
  return new Map(figuresOf({ entries, choice, machines, reported }).map((figure) => [figure.label, figure]))
}

test('errors are divided by results, with harmless and unknown results apart', () => {
  const laptop = compare({ entries: [entry('laptop', '2026-12-01', [{ reliability: { results: 200, unknown: 40, harmless: 30, command: 3, file: 2, mcp: 1, denied: 1, other: 1 } }])] }).get('laptop')
  assert.deepEqual(laptop.errors, { amount: 4, of: 200 })
  assert.deepEqual(laptop.kinds, { command: 3, file: 2, mcp: 1, denied: 1, other: 1 })
  assert.deepEqual([laptop.failed, laptop.harmless, laptop.unknown], [8, 30, 40])
})

test('a model on one host never mixes with the other host', () => {
  const entries = ['laptop', 'desktop'].flatMap((machine) => [
    entry(machine, '2026-12-01', [{ model: 'several', reliability: { results: 100, command: 1 } }]),
    entry(machine, '2026-12-01', [{ model: 'several', reliability: { results: 400, command: 100 } }], 'codex'),
  ])
  assert.deepEqual(choicesOf(entries).map(({ id }) => id), ['claude.several', 'claude', 'codex.several', 'codex'])
  for (const id of ['claude.several', 'claude']) assert.deepEqual(compare({ entries, id }).get('laptop').errors, { amount: 1, of: 100 })
  for (const id of ['codex.several', 'codex']) assert.deepEqual(compare({ entries, id }).get('desktop').errors, { amount: 25, of: 400 })
})

test('the first choice is the named model that most machines can compare', () => {
  const results = (count) => ({ reliability: { results: count } })
  const entries = [
    // The busiest rows: one machine alone, and sessions of several models.
    entry('laptop', '2026-12-01', [{ model: 'claude-sonnet-5-5', ...results(9000) }, { model: 'several', ...results(5000) }, { ...results(150) }]),
    entry('desktop', '2026-12-01', [{ model: 'several', ...results(5000) }, { ...results(150) }, { model: 'claude-haiku-5-5', ...results(99) }]),
    entry('laptop', '2026-12-02', [{ model: 'claude-haiku-5-5', ...results(8000) }]),
  ]
  assert.equal(defaultChoice(choicesOf(entries)).id, `claude.${opus}`)
  // Without a pair to compare, it is still one model.
  assert.equal(defaultChoice(choicesOf(entries.slice(0, 1))).id, 'claude.claude-sonnet-5-5')
  assert.equal(defaultChoice(choicesOf([])), undefined)
})

test('before any machine has counts, the first choice is the model that most machines ran', () => {
  const entries = [
    entry('laptop', '2026-12-01', [{ model: 'claude-haiku-5-5', turns: 900 }, {}]),
    entry('desktop', '2026-12-01', [{ model: 'claude-haiku-5-5', turns: 1 }, {}]),
  ]
  assert.equal(defaultChoice(choicesOf(entries)).id, `claude.${opus}`)
  // One machine with enough results has nothing to compare them with, so it does not outrank the shared model.
  const updated = entry('laptop', '2026-12-02', [{ model: 'claude-haiku-5-5', reliability: { results: 500 } }])
  assert.equal(defaultChoice(choicesOf([...entries, updated])).id, `claude.${opus}`)
})

test('sessions with no token record leave the token figures but stay in the totals', () => {
  const silent = { model: 'unknown', turns: 300, newTokens: 0, reliability: { results: 400, command: 4 } }
  const entries = [entry('laptop', '2026-12-01', [{ turns: 100, newTokens: 20_000, reliability: { results: 100 } }, silent]), entry('desktop', '2026-12-01', [silent])]
  const unknown = compare({ entries, id: 'claude.unknown' }).get('laptop')
  assert.deepEqual([unknown.perResult, unknown.perTurn], Array(2).fill({ amount: null, reason: 'No tokens recorded' }))
  assert.deepEqual(unknown.errors, { amount: 1, of: 400 })
  const everything = compare({ entries, id: 'claude' })
  const laptop = everything.get('laptop')
  assert.deepEqual([laptop.perResult, laptop.perTurn], [{ amount: 200, of: 100 }, { amount: 200, of: 100 }])
  assert.deepEqual([laptop.errors, laptop.results, laptop.turns], [{ amount: 0.8, of: 500 }, 500, 400])
  assert.deepEqual(everything.get('desktop').perTurn, { amount: null, reason: 'No tokens recorded' })
})

test('days without counts are missing, not zero, and add nothing to tokens per result', () => {
  const entries = [
    entry('laptop', '2026-12-01', [{ turns: 100, newTokens: 900_000 }]),
    entry('laptop', '2026-12-02', [{ turns: 100, newTokens: 20_000, reliability: { results: 100 } }]),
    entry('desktop', '2026-12-02', [{ turns: 100, newTokens: 50_000 }]),
  ]
  const figures = compare({ entries })
  const laptop = figures.get('laptop')
  assert.deepEqual(laptop.errors, { amount: 0, of: 100 })
  assert.deepEqual(laptop.perResult, { amount: 200, of: 100 })
  // Turns need no tool results, so every day counts.
  assert.deepEqual(laptop.perTurn, { amount: 4600, of: 200 })
  assert.deepEqual([laptop.days, laptop.countedDays], [2, 1])
  const desktop = figures.get('desktop')
  assert.deepEqual([desktop.errors, desktop.perResult], Array(2).fill({ amount: null, reason: 'No counts yet' }))
  assert.deepEqual(desktop.perTurn, { amount: 500, of: 100 })
  assert.equal(desktop.countedDays, 0)
})

test('a machine that never ran the model has no counts, unlike one with none to count', () => {
  const entries = [
    entry('laptop', '2026-12-01', [{ reliability: { results: 0 } }]),
    entry('desktop', '2026-12-01', [{ model: 'claude-sonnet-5-5', reliability: { results: 500 } }]),
  ]
  assert.deepEqual([...compare({ entries }).values()].map(({ ran, counted, results }) => [ran, counted, results]), [[true, true, 0], [false, false, 0]])
})

test('each missing figure says why', () => {
  const reasonOf = (entries, options) => compare({ entries: [entry('desktop', '2026-12-01', [{}]), ...entries], ...options }).get('laptop').errors
  const none = (reason) => ({ amount: null, reason })
  assert.deepEqual(reasonOf([], { reported: ['desktop'] }), none('No reports'))
  assert.deepEqual(reasonOf([]), none('No sessions on this model alone'))
  // A session that also used another model is under several.
  const mixed = entry('laptop', '2026-12-01', [{ model: 'several', reliability: { results: 500 } }])
  assert.deepEqual(reasonOf([mixed]), none('No sessions on this model alone'))
  assert.deepEqual(compare({ entries: [mixed, entry('desktop', '2026-12-01', [{}])], id: 'claude.several' }).get('desktop').errors, none('No such sessions'))
  assert.deepEqual(reasonOf([], { id: 'claude' }), none('No Claude sessions'))
  // The machine counted results on another day only.
  assert.deepEqual(reasonOf([entry('laptop', '2026-12-01', [{}]), entry('laptop', '2026-12-02', [{ model: 'claude-sonnet-5-5', reliability: { results: 500 } }])]), none('Not counted those days'))
  assert.deepEqual(reasonOf([entry('laptop', '2026-12-01', [{ reliability: { results: 99, command: 9 } }])]), none('Only 99 results'))
  assert.deepEqual(reasonOf([entry('laptop', '2026-12-01', [{ reliability: { results: 0 } }])]), none('Only 0 results'))
  const turnsOf = (turns) => compare({ entries: [entry('laptop', '2026-12-01', [{ turns }])] }).get('laptop').perTurn
  assert.deepEqual([turnsOf(1), turnsOf(19)], [none('Only 1 turn'), none('Only 19 turns')])
  assert.deepEqual(turnsOf(20), { amount: 50, of: 20 })
})

test('vitals divide by results and keep the two hosts apart', () => {
  const entries = [
    entry('laptop', '2026-12-01', [{ reliability: { results: 150, command: 9, unknown: 12, harmless: 40 } }]),
    entry('desktop', '2026-12-01', [{ model: 'claude-haiku-5-5', reliability: { results: 50, command: 1 } }]),
    entry('laptop', '2026-12-01', [{ model: 'gpt-6.2-sol', reliability: { results: 400, command: 100 } }], 'codex'),
    // A day without counts is missing, so it adds nothing to either part.
    entry('desktop', '2026-12-02', [{ turns: 900 }]),
  ]
  assert.deepEqual(vitalsOf(entries), [
    // Harmless and unknown results are not errors, and only unknown ones have no outcome.
    { host: 'claude', known: { amount: 94, of: 200 }, clean: { amount: 95, of: 200 }, days: 3, countedDays: 2 },
    { host: 'codex', known: { amount: 100, of: 400 }, clean: { amount: 75, of: 400 }, days: 1, countedDays: 1 },
  ])
})

test('vitals say why there is no share, and leave out a host that ran nothing', () => {
  const none = (reason) => ({ amount: null, reason })
  const vital = (entries) => vitalsOf(entries).map(({ host, known, clean }) => [host, known, clean])
  assert.deepEqual(vital([entry('laptop', '2026-12-01', [{}])]), [['claude', none('No counts yet'), none('No counts yet')]])
  assert.deepEqual(vital([entry('laptop', '2026-12-01', [{ reliability: { results: 99, command: 9 } }])]), [['claude', none('Only 99 results'), none('Only 99 results')]])
  assert.deepEqual(vital([]), [])
})
