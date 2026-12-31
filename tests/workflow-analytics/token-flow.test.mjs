import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { tokenFlow, tokenSplits } from '../../apps/workflow-analytics-ui/src/token-flow.ts'
import { dateBefore, localDate } from '../../plugins/workflow-analytics/scripts/dream-calendar.mjs'
import { serializeEnvelope } from '../../plugins/workflow-analytics/scripts/dream-wire-schema.mjs'
import { analyticsSchema, storeIngest } from '../../plugins/workflow-analytics/scripts/hub-analytics.mjs'
import { hubPages } from '../../plugins/workflow-analytics/scripts/hub-pages.mjs'

const sum = (values) => values.reduce((total, value) => total + value, 0)
const flow = ({ rows, machines = ['laptop', 'desktop'], idle = [] }) => tokenFlow({ splits: tokenSplits(rows), machines: machines.map((id) => ({ id, label: id })), idle })
const row = (machine, models) => ({ machine, models: Object.entries(models).map(([model, [newTokens, subAgentTokens = 0]]) => ({ model, newTokens, subAgentTokens })) })
const valuesOf = ({ links }) => Object.fromEntries(links.map(({ source, target, value }) => [`${source} > ${target}`, value]))
const labelsOf = ({ columns }) => columns.map(({ nodes }) => nodes.map(({ label }) => label))
/** What each column adds up to, from the links on its side. */
const totalsOf = ({ links }) => ['machine:', 'model', 'agent:'].map((prefix, column) => sum(links.filter(({ source, target }) => (column ? target : source).startsWith(prefix)).map(({ value }) => value)))
const checkIds = ({ columns, links }) => {
  const ids = columns.flatMap(({ nodes }) => nodes.map(({ id }) => id))
  assert.equal(new Set(ids).size, ids.length, 'a node id repeats')
  const pairs = links.map(({ source, target }) => `${source} > ${target}`)
  assert.equal(new Set(pairs).size, pairs.length, 'a link repeats')
  for (const { source, target } of links) assert.ok(ids.includes(source) && ids.includes(target), `${source} > ${target} has no node`)
}

test('every column adds up to the page\'s new tokens, and a session of several models keeps each model\'s own', (t) => {
  const now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec(analyticsSchema)
  const tools = { file: 0, shell: 0, search: 0, delegation: 0, connector: 0, other: 0 }
  const usage = (model, input) => ({ model, input, output: 10, cacheRead: 7000, cacheWrite: 5 })
  const store = (machine, days, sessions) => {
    const date = dateBefore({ date: localDate(now), days })
    storeIngest({ db, machine, now, text: serializeEnvelope({ date, rows: [
      { kind: 'day', date, collectorRelease: '6.125.0', interactiveSessions: 1, eligibleSessions: 1, typedPrompts: 2, eligiblePrompts: 2, scheduledRuns: 0, excluded: { opening: 0, 'outside-sources': 0 } },
      ...sessions.map(([sessionKind, models], index) => ({ kind: 'session', date, host: 'claude', session: `k:${String(index).repeat(64)}`, sessionKind, source: 'personal', typedPrompts: 0, turns: 1, tools, wallMinutes: 1, transcriptRows: 1, models })),
    ] }) })
  }
  store('laptop', 2, [['interactive', [usage('claude-opus-5-5', 1000)]], ['delegate', [usage('claude-opus-5-5', 200), usage('claude-sonnet-5-5', 300)]]])
  store('laptop', 1, [['agent-launched', [usage('claude-sonnet-5-5', 40)]], ['scheduled', [usage('claude-haiku-5-5', 60)]]])
  store('desktop', 1, [['interactive', [usage('claude-opus-5-5', 500), usage('claude-haiku-5-5', 70)]]])
  // Outside the seven days, so in neither figure.
  store('desktop', 9, [['interactive', [usage('claude-opus-5-5', 90_000)]]])
  const { days } = hubPages['/overview'](db, 7)

  const everything = flow({ rows: days })
  checkIds(everything)
  const newTokens = sum(days.map((day) => day.newTokens))
  assert.equal(newTokens, 2275)
  assert.deepEqual(totalsOf(everything), [newTokens, newTokens, newTokens])
  assert.deepEqual(valuesOf(everything), {
    'machine:laptop > model:claude-opus-5-5': 1230, 'machine:laptop > model:claude-sonnet-5-5': 370, 'machine:laptop > model:claude-haiku-5-5': 75,
    'machine:desktop > model:claude-opus-5-5': 515, 'machine:desktop > model:claude-haiku-5-5': 85,
    'model:claude-opus-5-5 > agent:main': 1530, 'model:claude-opus-5-5 > agent:sub': 215,
    'model:claude-sonnet-5-5 > agent:main': 0, 'model:claude-sonnet-5-5 > agent:sub': 370,
    'model:claude-haiku-5-5 > agent:main': 160, 'model:claude-haiku-5-5 > agent:sub': 0,
  })
  // Short names keep two versions of a model apart where a phone cuts them.
  assert.deepEqual(labelsOf(everything)[1], ['opus-5-5', 'sonnet-5-5', 'haiku-5-5'])
  assert.equal(sum(days.map((day) => day.subAgentTokens)), 585)

  const laptop = days.filter(({ machine }) => machine === 'laptop')
  assert.deepEqual(totalsOf(flow({ rows: laptop, machines: ['laptop'] })), Array(3).fill(sum(laptop.map((day) => day.newTokens))))
})

test('small models fold into one node that says how many, and the totals stay', () => {
  const sizes = { a: 100, b: 90, c: 80, d: 70, e: 60, f: 5, g: 3 }
  const rows = [row('laptop', Object.fromEntries(Object.entries(sizes).map(([model, size]) => [model, [size, 1]]))), row('desktop', { g: [4], a: [1] })]
  const folded = flow({ rows })
  checkIds(folded)
  assert.deepEqual(labelsOf(folded), [['laptop', 'desktop'], ['a', 'b', 'c', 'd', 'e', 'Other (2)'], ['Main agent', 'Sub-agents']])
  assert.equal(folded.folded, 2)
  assert.deepEqual(totalsOf(folded), [413, 413, 413])
  const values = valuesOf(folded)
  assert.deepEqual([values['machine:laptop > models:other'], values['machine:desktop > models:other'], values['models:other > agent:main'], values['models:other > agent:sub']], [8, 4, 10, 2])
  // The table under Counts has every model.
  assert.deepEqual(tokenSplits(rows).map(({ machine, model }) => `${machine} ${model}`), [...Object.keys(sizes).map((model) => `laptop ${model}`), 'desktop g', 'desktop a'])
})

test('one model past the limit keeps its name, because folding it saves no room', () => {
  const six = flow({ rows: [row('laptop', { a: [6], b: [5], c: [4], d: [3], e: [2], f: [1] })] })
  assert.deepEqual([labelsOf(six)[1], six.folded], [['a', 'b', 'c', 'd', 'e', 'f'], 0])
})

test('a machine, a model and an agent with one name stay apart', () => {
  const same = flow({ rows: [row('main', { main: [5, 1], other: [4], sub: [3] })], machines: ['main'] })
  checkIds(same)
  assert.deepEqual(totalsOf(same), [12, 12, 12])
})

test('a machine with nothing to draw has no value, unless it reported and ran nothing', () => {
  const drawn = flow({ rows: [row('laptop', { a: [5] }), { machine: 'desktop', models: [] }, { machine: 'spare', models: [] }], machines: ['laptop', 'desktop', 'spare', 'attic'], idle: ['spare'] })
  checkIds(drawn)
  assert.deepEqual(labelsOf(drawn)[0], ['laptop', 'desktop', 'spare', 'attic'])
  assert.deepEqual(drawn.links.filter(({ source }) => source.startsWith('machine:')), [
    { source: 'machine:laptop', target: 'model:a', value: 5 }, { source: 'machine:spare', target: 'model:a', value: 0 },
  ])
})
