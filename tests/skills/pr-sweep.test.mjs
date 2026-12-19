import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const check = fileURLToPath(new URL('../../skills/pr-sweep/scripts/check-votes.mjs', import.meta.url))
const pr = 'example/widgets#21'
const base = 'a'.repeat(40)
const head = 'b'.repeat(40)
const votes = ['gpt-6.3-astra', 'claude-fable-5-2', 'gemini-4-neon'].map(model => ({
  model, pr, base, head, win: 'high', risk: 'low', ship: true, caveats: [],
}))
const run = (input, snapshot = [pr, base, head]) => spawnSync(process.execPath, [check, ...snapshot], {
  encoding: 'utf8', input: JSON.stringify(input),
})
const expectHold = (input, snapshot) => {
  const result = run(input, snapshot)
  assert.equal(result.status, 1, JSON.stringify(input))
  assert.equal(result.stdout, '')
  assert.match(result.stderr, /^Hold:/u)
}

test('a unanimous panel can advance to the live checks, in any order', () => {
  const result = run(votes.toReversed())
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout.trim(), 'unanimous')
})

test('missing, extra or repeated votes cannot stand in for the three families', () => {
  for (const input of [null, [], votes.slice(1), [...votes, votes[0]], [votes[0], votes[1], votes[1]]]) {
    expectHold(input)
  }
})

test('matching abbreviated references are insufficient even when all reviewers agree', () => {
  const short = head.slice(0, 7)
  expectHold(votes.map(vote => ({ ...vote, head: short })), [pr, base, short])
})

test('a ship vote without explicit clearance of caveats stays on hold', () => {
  for (const caveats of [['Needs a regression test'], undefined, 'none']) {
    expectHold([{ ...votes[0], caveats }, ...votes.slice(1)])
  }
})

test('one changed answer, substitution or mismatched snapshot holds the PR', () => {
  for (const change of [
    { win: 'medium' }, { risk: 'medium' }, { ship: false }, { ship: 'true' },
    { model: 'claude-opus-5-5' }, { pr: 'example/other#21' },
    { head: 'c'.repeat(40) }, { base: 'd'.repeat(40) },
  ]) {
    expectHold([{ ...votes[0], ...change }, ...votes.slice(1)])
  }
})
