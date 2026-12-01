import assert from 'node:assert/strict'
import test from 'node:test'
import { parseArgs, sweepFailures } from '../../skills/scroll-story/scripts/story-check.mjs'

test('requires a file and checks phone and laptop widths in both themes by default', () => {
  assert.throws(() => parseArgs([]), /--file/)
  const opts = parseArgs(['--file', 'page.html'])
  assert.deepEqual([opts.widths, opts.themes], [[390, 1280], ['light', 'dark']])
})

test('fails a pinned position whose active text sits under the pinned strip', () => {
  const at = (top, extra = {}) => ({ y: 0, pinned: true, active: 1, top, bottom: top + 200, visibleTop: 80, viewport: 844, ...extra })
  assert.equal(sweepFailures([at(100)]).length, 0)
  assert.equal(sweepFailures([at(40)]).length, 1)
  assert.equal(sweepFailures([at(700)]).length, 1)
  // Positions where the list is not pinned, or no stage is active while pinned, are judged apart.
  assert.equal(sweepFailures([at(-500, { pinned: false })]).length, 0)
  assert.equal(sweepFailures([at(100, { active: -1 })]).length, 1)
})
