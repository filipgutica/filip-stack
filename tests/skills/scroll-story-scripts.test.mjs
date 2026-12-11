import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { loadFailure, markPinned, pageUrl, parseArgs, passes, seekTimes, sweepFailures } from '../../skills/scroll-story/scripts/story-check.mjs'

test('requires a file and checks phone and laptop widths in both themes by default', () => {
  assert.throws(() => parseArgs([]), /--file/)
  const opts = parseArgs(['--file', 'page.html'])
  assert.deepEqual([opts.widths, opts.themes], [[390, 1280], ['light', 'dark']])
})

test('opens a served page by its URL and a local page as a file', () => {
  // A site that needs a server, such as one with root-relative asset paths, is checked at its URL.
  assert.equal(pageUrl('http://127.0.0.1:4321/docs/'), 'http://127.0.0.1:4321/docs/')
  assert.equal(pageUrl('https://example.com/story/'), 'https://example.com/story/')
  assert.equal(pageUrl('HTTP://127.0.0.1:4321/docs/'), 'HTTP://127.0.0.1:4321/docs/')
  assert.match(pageUrl('page.html'), /^file:\/\/\/.+\/page\.html$/)
})

test('fails a page that returns an HTTP error or holds no story sections', () => {
  assert.match(loadFailure({ status: 404, sections: 1 }), /HTTP 404/)
  assert.match(loadFailure({ status: 200, sections: 0 }), /no \.slide/)
  // A local file has no HTTP status.
  assert.equal(loadFailure({ status: 0, sections: 3 }), null)
  assert.equal(loadFailure({ status: 200, sections: 3 }), null)
})

test('fails a pinned position whose active text sits under the pinned strip', () => {
  const at = (top, extra = {}) => ({ y: 0, pinned: true, activeCount: 1, active: 1, nearest: 1, top, bottom: top + 200, visibleTop: 80, viewport: 844, ...extra })
  assert.equal(sweepFailures([at(100)]).length, 0)
  assert.equal(sweepFailures([at(40)]).length, 1)
  assert.equal(sweepFailures([at(700)]).length, 1)
  // Positions where the list is not pinned, or no stage is active while pinned, are judged apart.
  assert.equal(sweepFailures([at(-500, { pinned: false })]).length, 0)
  assert.equal(sweepFailures([at(100, { active: -1, activeCount: 0 })]).length, 1)
})

test('fails a pinned position that highlights a stage other than the nearest, or several', () => {
  const at = (extra) => ({ y: 0, pinned: true, activeCount: 1, active: 0, nearest: 0, top: 100, bottom: 300, visibleTop: 0, viewport: 800, ...extra })
  assert.equal(sweepFailures([at({ nearest: 1 })]).length, 1)
  assert.equal(sweepFailures([at({ activeCount: 2 })]).length, 1)
})

test('counts a list as pinned only when it holds its sticky position across scroll offsets', () => {
  const at = (y, pinTop, onLine) => ({ y, pinTop, onLine })
  // Crossing the sticky line once on the way past is not pinning.
  assert.deepEqual(markPinned([at(0, 40, false), at(40, 0, true), at(80, -40, false)]).map((s) => s.pinned), [false, false, false])
  assert.deepEqual(markPinned([at(0, 0, true), at(40, 0, true)]).map((s) => s.pinned), [true, true])
})

test('runs when reached through a symlinked skill folder, as ~/.claude/skills links to ~/.agents/skills', () => {
  const link = join(mkdtempSync(join(tmpdir(), 'story-check-')), 'scroll-story')
  symlinkSync(resolve('skills/scroll-story'), link)
  const run = spawnSync(process.execPath, [join(link, 'scripts/story-check.mjs')], { encoding: 'utf8' })
  assert.deepEqual([run.status, run.stderr.trim()], [2, 'Pass --file'])
})

test('adds one reduced-motion pass per width, in the first theme', () => {
  assert.deepEqual(passes([390], ['light', 'dark']), [
    { width: 390, theme: 'light', reduce: false },
    { width: 390, theme: 'dark', reduce: false },
    { width: 390, theme: 'light', reduce: true },
  ])
})

test('pauses a section half-way and at the end of its longest animation, counting one lap of a loop', () => {
  assert.deepEqual(seekTimes([{ delay: 1000, duration: 3000, endTime: 4000 }, { delay: 0, duration: 6000, endTime: Infinity }]), { mid: 3000, end: 6000 })
  assert.equal(seekTimes([]), null)
})
