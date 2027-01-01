import assert from 'node:assert/strict'
import test from 'node:test'
import { setupCauses } from '../../plugins/workflow-analytics/scripts/setup-errors.mjs'
import { choicesOf, defaultChoice, figuresOf, causeKinds, spreadOf, uncountedOf } from '../../apps/workflow-analytics-ui/src/efficiency.ts'

const opus = 'claude-opus-5-5'
const counted = ({ results, unknown = 0, harmless = 0, ...errors }) => ({
  results, unknown, harmless, turnErrors: 7, abortedTurns: 9, errors: { command: 0, file: 0, mcp: 0, denied: 0, other: 0, ...errors },
})
const searched = ({ results, ...causes }) => ({ results, causes: { ...Object.fromEntries(causeKinds.map((cause) => [cause, 0])), ...causes } })
/** A machine's day on one host, from its models. Tool calls differ from results, so a wrong denominator shows. */
const entry = (machine, date, models, host = 'claude') => {
  const rows = models.map(({ model = opus, turns = 50, newTokens = 1000, reliability, setup }) => ({
    host, model, sessions: 1, typedPrompts: 1, turns, tools: 10, wallMinutes: 5, newTokens, ...(reliability && { reliability: counted(reliability) }), ...(setup && { setup: searched(setup) }),
  }))
  const measured = rows.flatMap(({ reliability }) => reliability ?? [])
  const sum = (field) => rows.reduce((total, row) => total + row[field], 0)
  return {
    machine, date, host, sessions: rows.length, typedPrompts: rows.length, turns: sum('turns'), tools: 10, wallMinutes: 5, newTokens: sum('newTokens'),
    ...(measured.length && { reliability: counted({ results: measured.reduce((total, { results }) => total + results, 0), command: measured.reduce((total, { errors }) => total + errors.command, 0) }) }),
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
  assert.deepEqual(choicesOf(entries).map(({ id }) => id), ['claude', 'claude.several', 'codex', 'codex.several'])
  for (const id of ['claude.several', 'claude']) assert.deepEqual(compare({ entries, id }).get('laptop').errors, { amount: 1, of: 100 })
  for (const id of ['codex.several', 'codex']) assert.deepEqual(compare({ entries, id }).get('desktop').errors, { amount: 25, of: 400 })
})

test('the first choice is the named model with the most new tokens that two machines used enough', () => {
  const work = (newTokens, turns = 50) => ({ newTokens, turns })
  const entries = [
    // More tokens than any other, but on one machine, on two with one of them barely used, or in sessions of several models.
    entry('laptop', '2026-12-01', [{ model: 'claude-sonnet-5-5', ...work(9000) }, { model: 'claude-fable-5-1', ...work(8000) }, { model: 'several', ...work(7000) }, work(600), { model: 'claude-haiku-5-5', ...work(100) }]),
    entry('desktop', '2026-12-01', [{ model: 'claude-fable-5-1', ...work(8000, 19) }, { model: 'several', ...work(7000) }, work(500), { model: 'claude-haiku-5-5', ...work(100) }]),
    // On the most machines, with few tokens.
    entry('tablet', '2026-12-01', [{ model: 'claude-haiku-5-5', ...work(100) }]),
  ]
  assert.equal(defaultChoice(choicesOf(entries)).id, `claude.${opus}`)
  // Without a pair to compare, it is still one model.
  assert.equal(defaultChoice(choicesOf(entries.slice(0, 1))).id, 'claude.claude-sonnet-5-5')
  assert.equal(defaultChoice(choicesOf([])), undefined)
  // Enough results are enough, whatever the turns.
  const counted = ['laptop', 'desktop'].map((machine) => entry(machine, '2026-12-02', [{ model: 'claude-fable-5-1', ...work(8000, 1), reliability: { results: 100 } }]))
  assert.equal(defaultChoice(choicesOf([...entries, ...counted])).id, 'claude.claude-fable-5-1')
})

test('the automatic reviewer is the first choice only when no other model can be compared', () => {
  const reviewer = { model: 'codex-auto-review', turns: 90, newTokens: 900_000 }
  const everywhere = ['laptop', 'desktop', 'tablet'].map((machine) => entry(machine, '2026-12-01', [reviewer], 'codex'))
  const shared = ['laptop', 'desktop'].map((machine) => entry(machine, '2026-12-01', [{ newTokens: 10 }]))
  assert.equal(defaultChoice(choicesOf([...everywhere, ...shared])).id, `claude.${opus}`)
  assert.equal(defaultChoice(choicesOf(everywhere)).id, 'codex.codex-auto-review')
})

test('each host lists everything first, then its models by new tokens, then the sessions with no single model', () => {
  const entries = [
    entry('laptop', '2026-12-01', [{ model: 'claude-haiku-5-5', newTokens: 5 }, { model: 'unknown', newTokens: 0 }, { model: 'several', newTokens: 900 }, { newTokens: 30 }]),
    entry('desktop', '2026-12-01', [{ model: 'claude-sonnet-5-5', newTokens: 40 }, { newTokens: 30 }]),
    entry('laptop', '2026-12-01', [{ model: 'gpt-6.2-sol', newTokens: 1 }, { model: 'gpt-6.3-astra', newTokens: 2 }], 'codex'),
  ]
  assert.deepEqual(choicesOf(entries).map(({ id }) => id), [
    'claude', `claude.${opus}`, 'claude.claude-sonnet-5-5', 'claude.claude-haiku-5-5', 'claude.several', 'claude.unknown',
    // This host ran no such sessions, so it lists none.
    'codex', 'codex.gpt-6.3-astra', 'codex.gpt-6.2-sol',
  ])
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

test('one reason replaces the result figures only when no machine has counts for the choice', () => {
  const uncounted = (entries, id = `claude.${opus}`) => uncountedOf(entries, choicesOf(entries).find((choice) => choice.id === id))
  const plain = ['laptop', 'desktop'].map((machine) => entry(machine, '2026-12-01', [{}]))
  assert.equal(uncounted(plain), 'period')
  // Counting has started somewhere, on another model or host.
  assert.equal(uncounted([...plain, entry('laptop', '2026-12-02', [{ model: 'claude-haiku-5-5', reliability: { results: 5 } }])]), 'choice')
  assert.equal(uncounted([...plain, entry('laptop', '2026-12-02', [{ model: 'gpt-6.2-sol', reliability: { results: 5 } }], 'codex')]), 'choice')
  // One machine with counts, even of no results, keeps every machine's own reason.
  assert.equal(uncounted([...plain, entry('laptop', '2026-12-02', [{ reliability: { results: 0 } }])]), null)
})

test('the page knows every cause a machine sends', () => assert.deepEqual([...causeKinds], setupCauses))

test('setup errors use their own results, and need 1,000 of them', () => {
  const on = (setup, results = 5000) => ({ reliability: { results, command: 50 }, ...(setup && { setup }) })
  const figures = compare({ entries: [
    entry('laptop', '2026-12-01', [on(null)]), entry('laptop', '2026-12-02', [on({ results: 2000, shell: 8, program: 2 })]),
    entry('desktop', '2026-12-02', [on({ results: 999, shell: 9 })]),
  ] })
  assert.deepEqual([figures.get('laptop').setup, figures.get('laptop').errors], [{ amount: 5, of: 2000 }, { amount: 1, of: 10_000 }])
  assert.deepEqual(figures.get('desktop').setup, { amount: null, reason: 'Only 999 results' })
  // Counts from before setup causes are unknown, not zero.
  const older = compare({ entries: [entry('laptop', '2026-12-01', [on(null)])] }).get('laptop')
  assert.deepEqual([older.setup, older.searched], [{ amount: null, reason: 'No causes yet' }, false])
})

test('the summary names two machines only when their gap is wider than chance', () => {
  const spread = (laptop, desktop) => {
    const figures = compare({ entries: [['laptop', laptop], ['desktop', desktop]].map(([machine, setup]) => entry(machine, '2026-12-01', [{ reliability: { results: setup.results }, setup }])) })
    const found = spreadOf([...figures.values()], ({ setup }) => setup, 1000)
    return found && [found.low.label, found.high.label, found.clear]
  }
  assert.deepEqual(spread({ results: 8642, shell: 63 }, { results: 7267, shell: 6 }), ['desktop', 'laptop', true])
  assert.deepEqual(spread({ results: 3152, program: 9 }, { results: 7267, program: 6 }), ['desktop', 'laptop', false])
  // No errors in few results is not proof of none.
  assert.deepEqual(spread({ results: 1000 }, { results: 1000, shell: 3 }), ['laptop', 'desktop', false])
  assert.equal(spread({ results: 8642, shell: 63 }, { results: 500 }), null)
  // A rate from few results shows in the lists, but it is not named as the lowest.
  const all = compare({ entries: [['laptop', 400, 4], ['desktop', 8000, 440]].map(([machine, results, command]) => entry(machine, '2026-12-01', [{ reliability: { results, command } }])) })
  assert.deepEqual([all.get('laptop').errors.amount, spreadOf([...all.values()], ({ errors }) => errors, 100)], [1, null])
})
