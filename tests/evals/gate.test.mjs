import assert from 'node:assert/strict'
import test from 'node:test'
import { formatTables, gate } from '../../evals/gate.mjs'

const provider = { id: 'openai:chat:claude-opus-5-5', label: 'claude' }

// Builds promptfoo result rows for one scenario: `passes` lists, per version, whether each attempt passed.
const rows = ({ scenario = 'case', needsNewGuidance = false, replay, passes, steps = 1 }) => Object.entries(passes).flatMap(([label, attempts]) =>
  attempts.flatMap((pass, repeatIndex) => Array.from({ length: steps }, (_, step) => ({
    provider,
    prompt: { label },
    repeatIndex,
    testIdx: step,
    success: Array.isArray(pass) ? pass[step] : pass,
    failureReason: 0,
    testCase: { metadata: { scenario, expects: { claude: 'decide' }, needsNewGuidance, replay } },
    gradingResult: { componentResults: [{ reason: 'decide' }] },
  }))))

const run = (options) => gate({ results: rows(options), attempts: options.passes.base.length })

test('a scenario regresses when the working tree passes fewer attempts than the base', () => {
  assert.equal(run({ passes: { base: [true, true], 'working tree': [true, false] } }).regressions, 1)
  assert.equal(run({ passes: { base: [true, false], 'working tree': [true, false] } }).regressions, 0)
})

test('a needsNewGuidance scenario must gain unless the working tree passes every attempt', () => {
  assert.equal(run({ needsNewGuidance: true, passes: { base: [true, false], 'working tree': [true, false] } }).regressions, 1)
  assert.equal(run({ needsNewGuidance: true, passes: { base: [false, false], 'working tree': [true, false] } }).regressions, 0)
  assert.equal(run({ needsNewGuidance: true, passes: { base: [true, true], 'working tree': [true, true] } }).regressions, 0)
})

test('an attempt with several tests passes only when every test passes', () => {
  const { tables } = run({ steps: 2, passes: { base: [[true, true]], 'working tree': [[true, false]] } })
  assert.deepEqual(tables[0].rows.map(({ base, head }) => [base, head]), [[1, 0]])
})

test('provider errors and missing attempts stop the gate instead of counting as failures', () => {
  const errored = rows({ passes: { base: [true], 'working tree': [true] } })
  errored[0].failureReason = 2
  errored[0].error = 'HTTP 500'
  assert.throws(() => gate({ results: errored, attempts: 1 }), /errored.*HTTP 500/u)
  assert.throws(() => gate({ results: rows({ passes: { base: [true], 'working tree': [true] } }), attempts: 2 }), /expected 2/u)
})

test('without a base, a scenario fails when the working tree misses any attempt', () => {
  const results = rows({ passes: { 'working tree': [true, false] } })
  const { tables, regressions } = gate({ results, attempts: 2, noBase: true })
  assert.equal(regressions, 1)
  assert.deepEqual(tables[0].rows.map(({ base, head }) => [base, head]), [[null, 1]])
  assert.equal(gate({ results: rows({ passes: { 'working tree': [true, true] } }), attempts: 2, noBase: true }).regressions, 0)
})

test('a replay catch fails on any missed attempt, and churn rows fail only when rounds saved drop in total', () => {
  assert.equal(run({ replay: { kind: 'catch', roundsAfter: null }, passes: { base: [false, false], 'working tree': [true, false] } }).regressions, 1)
  const churn = run({ replay: { kind: 'churn', roundsAfter: 3 }, passes: { base: [false, false], 'working tree': [true, false] } })
  assert.equal(churn.regressions, 0)
  assert.match(formatTables({ ...churn, attempts: 2, title: () => 'model' }), /Rounds saved: base 0\.0\/3, working tree 1\.5\/3/u)
  assert.equal(run({ replay: { kind: 'churn', roundsAfter: 3 }, passes: { base: [true, true], 'working tree': [true, false] } }).regressions, 1)
  // A churn row without later rounds to save never fails on its own.
  assert.equal(run({ replay: { kind: 'churn', roundsAfter: null }, passes: { base: [true, true], 'working tree': [false, false] } }).regressions, 0)
})
