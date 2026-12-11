import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { fileStem, parseArgs, summarize as summarizeCheck, tokenValues } from '../../skills/interface-design/scripts/ui-check.mjs'
import { summarize as summarizeModes, validateTasks } from '../../skills/interface-design/scripts/ui-modes.mjs'

test('reads token names and values, skipping commented-out tokens', () => {
  const css = ':root { --text: #1a1a1a; /* --old: red; */ --gap: var(--space-2) }'
  assert.deepEqual(tokenValues(css), [{ name: '--text', value: '#1a1a1a' }, { name: '--gap', value: 'var(--space-2)' }])
})

test('gives URLs that share a path different screenshot names', () => {
  assert.notEqual(fileStem('http://x/?screen=a', 0), fileStem('http://x/?screen=b', 1))
})

test('fails ui-check on axe or overflow findings, and on tokens only when asked', () => {
  const run = (axeNodes, overflow, offToken) => ({ axe: axeNodes ? [{ nodes: Array(axeNodes).fill('x') }] : [], overflow, offToken })
  const tokensOnly = [run(0, false, [{ kind: 'color', value: 'red' }])]
  assert.equal(summarizeCheck(tokensOnly, { failOnTokens: false }).failed, false)
  assert.equal(summarizeCheck(tokensOnly, { failOnTokens: true }).failed, true)
  // The score line counts axe nodes plus pages that overflow.
  const both = summarizeCheck([run(2, true, null), run(0, false, null)], { failOnTokens: false })
  assert.deepEqual([both.violations, both.failed], [3, true])
})

test('counts only with --count, which takes no value', () => {
  assert.equal(parseArgs(['--url', 'http://x/']).count, false)
  const opts = parseArgs(['--count', '--url', 'http://x/'])
  assert.deepEqual([opts.count, opts.urls], [true, ['http://x/']])
})

test('never fails ui-check on counts', () => {
  const counts = { firstScreen: { words: 900, boxes: 90, controls: 90 }, wholePage: { words: 9000, boxes: 900, controls: 900 } }
  assert.deepEqual(summarizeCheck([{ axe: [], overflow: false, offToken: null, counts }], { failOnTokens: true }),
    { axe: 0, overflow: 0, tokens: 0, violations: 0, failed: false })
})

test('rejects a tasks module that would run no tasks', () => {
  for (const bad of [undefined, [], [{ name: 'x' }]]) assert.throws(() => validateTasks(bad))
  assert.equal(validateTasks([{ name: 'x', run: async () => {} }]).length, 1)
})

test('fails ui-modes unless every check passes in every mode', () => {
  assert.equal(summarizeModes([{ ok: true }, { ok: true }]).failed, false)
  assert.deepEqual(summarizeModes([{ ok: true }, { ok: false }]), { passed: 1, total: 2, failed: true })
})

test('runs both scripts when reached through a symlinked skill folder, as ~/.claude/skills links to ~/.agents/skills', () => {
  const link = join(mkdtempSync(join(tmpdir(), 'interface-design-')), 'interface-design')
  symlinkSync(resolve('skills/interface-design'), link)
  for (const script of ['ui-check.mjs', 'ui-modes.mjs']) {
    const run = spawnSync(process.execPath, [join(link, 'scripts', script)], { encoding: 'utf8' })
    assert.deepEqual([script, run.status, run.stderr.trim()], [script, 2, 'Pass at least one --url'])
  }
})
