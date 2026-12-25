import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { breakpointsIn, edgeWidths, fileStem, overviewWidths, parseArgs, summarize as summarizeCheck, tokenValues } from '../../skills/interface-design/scripts/ui-check.mjs'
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

test('reads every width breakpoint from media query text, and names the ones it cannot read', () => {
  const read = (text) => breakpointsIn([text]).breakpoints
  assert.deepEqual(read('(min-width: 640px)'), [640])
  assert.deepEqual(read('(max-width: 767.98px)'), [767.98])
  assert.deepEqual(read('screen and (min-width: 48em)'), [768])
  assert.deepEqual(read('(600px <= width < 50rem)'), [600, 800])
  assert.deepEqual(read('(width >= 40rem) and (width < 1000px)'), [640, 1000])
  for (const text of ['(768px <= width)', '(768px = width)', '(width = 768px)']) assert.deepEqual(breakpointsIn([text]), { breakpoints: [768], unread: [] })
  // Print rules, screen size and height do not change the layout as the window narrows.
  assert.deepEqual(read('print and (max-width: 500px), (min-device-width: 700px), (min-height: 400px)'), [])
  assert.deepEqual(breakpointsIn(['(min-width: calc(20em + 100px))', '(min-width: 640px)']),
    { breakpoints: [640], unread: ['(min-width: calc(20em + 100px))'] })
  // A range can have one side it reads and one it cannot.
  assert.deepEqual(breakpointsIn(['(400px < width < calc(800px + 10em))']), { breakpoints: [400], unread: ['(400px < width < calc(800px + 10em))'] })
  assert.deepEqual(breakpointsIn(['(calc(10em + 1px) <= width < 700px)']), { breakpoints: [700], unread: ['(calc(10em + 1px) <= width < 700px)'] })
  assert.deepEqual(breakpointsIn(['(400px < width) and (height > 300px)']), { breakpoints: [400], unread: [] })
})

test('checks just below, at, and above each breakpoint, once per width', () => {
  // A max-width and min-width pair shares its middle widths.
  assert.deepEqual([...edgeWidths([767, 768])], [[766, [767]], [767, [767, 768]], [768, [767, 768]], [769, [768]]])
  assert.deepEqual([...edgeWidths([767.98]).keys()], [767, 768, 769])
})

test('takes auto, listed widths, or both for --breakpoints', () => {
  const read = (value) => parseArgs(['--url', 'http://x/', '--breakpoints', value]).breakpoints
  assert.equal(parseArgs(['--url', 'http://x/']).breakpoints, null)
  assert.deepEqual(read('auto,900'), { auto: true, listed: [900] })
  for (const bad of ['', 'wide', '1', '640.5']) assert.throws(() => read(bad), /--breakpoints/)
})

test('picks the phone and desktop widths nearest 375 and 1280 for the overview', () => {
  assert.deepEqual(overviewWidths([320, 375, 768, 1280, 1920]), [375, 1280])
  assert.equal(overviewWidths([320, 768]), null)
  assert.equal(overviewWidths([1280]), null)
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
