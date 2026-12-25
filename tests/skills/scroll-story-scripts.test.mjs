import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { chartFailures, loadFailure, markPinned, pageUrl, parseArgs, passes, readNumber, seekTimes, sweepFailures } from '../../skills/scroll-story/scripts/story-check.mjs'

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

test('pauses a section on one shared timeline, half-way and at the end, counting a loop by the lap that drives it', () => {
  // A reveal that started 100 ms before a one-shot 3 s motion: the end is that motion's end.
  assert.deepEqual(seekTimes([{ start: 1000, duration: 700, endTime: 700 }, { start: 1100, duration: 3000, endTime: 4000 }]), { mid: 3050, end: 5100 })
  // A 6 s dot lap with four stops delayed by a quarter lap each ends after one lap, not after the last stop's delay.
  const loop = [{ start: 0, duration: 6000, endTime: Infinity }, ...[0, 1, 2, 3].map(() => ({ start: 0, duration: 6000, endTime: Infinity }))]
  assert.deepEqual(seekTimes(loop), { mid: 3000, end: 6000 })
  assert.equal(seekTimes([]), null)
})

test('scroll playback holds on a frame and seeks directly in either direction', async () => {
  const { frameAt } = await import('../../skills/scroll-story/scripts/playback.mjs')
  const keys = [[0, 0], [0.25, 4], [0.5, 4], [1, 10]]
  assert.deepEqual([-1, 0.125, 0.4, 0.75, 1.1, 0.25].map(p => frameAt(p, keys)), [0, 2, 4, 7, 10, 4])
})

test('a value between two keys stays unrounded, so a bar can move smoothly under a rounded label', async () => {
  const { valueAt } = await import('../../skills/scroll-story/scripts/playback.mjs')
  const series = [[0, 48], [1, 45], [2, 12]]
  assert.deepEqual([-1, 0.5, 1, 1.5, 3].map((at) => valueAt(at, series)), [48, 46.5, 45, 28.5, 12])
})

test('a glide closes in on the scroll position without passing it, at any frame rate, then lands', async () => {
  const { glide } = await import('../../skills/scroll-story/scripts/playback.mjs')
  const step = glide({ shown: 0, target: 1, elapsed: 16 })
  assert.ok(step > 0 && step < 0.3, `first frame moved ${step}`)
  // Two 8 ms frames land where one 16 ms frame does.
  assert.ok(Math.abs(glide({ shown: glide({ shown: 0, target: 1, elapsed: 8 }), target: 1, elapsed: 8 }) - step) < 1e-9)
  assert.ok(glide({ shown: 1, target: 0, elapsed: 16 }) > 0.7)
  assert.equal(glide({ shown: 0.9995, target: 1, elapsed: 16 }), 1)
})

test('reads one plainly formatted number from a chart label, with its precision', () => {
  assert.deepEqual(readNumber('$1,287 total'), { value: 1287, unit: 1 })
  assert.deepEqual(readNumber('4.25%'), { value: 4.25, unit: 0.01 })
  // A sign, a second number or another locale's separators would be compared with the wrong length.
  for (const text of ['', 'n/a', '-4', '\u22124', '3 of 12', '1.234,5']) assert.equal(readNumber(text), null, text)
})

// A chart that holds 40, moves to 10 and holds, at 5px per unit, beside a bar that stays at 20.
const chartAt = (y, value) => ({
  y, height: 2400, viewport: { width: 390, height: 844 },
  data: [[value, 100], [20, 200]].map(([shown, top]) => ({
    text: String(shown), font: 14, size: shown * 5,
    mark: { left: 0, right: shown * 5, top, bottom: top + 30 },
    label: { left: shown * 5 + 8, right: shown * 5 + 28, top: top + 5, bottom: top + 25 },
  })),
})
const sweepOf = (values) => values.map((value, i) => chartAt(i * 40, value))
const values = [40, 40, 40, 30, 20, 10, 10, 10]
const moving = (change = () => {}) => {
  const down = sweepOf(values), up = sweepOf(values).reverse()
  change({ down, up })
  return chartFailures({ down, up })
}

test('passes a chart whose bars and labels move together, retrace on the way up and hold at both ends', () => {
  assert.deepEqual(moving(), [])
  // The label may be rounded while the bar is not.
  assert.deepEqual(moving(({ down, up }) => { down[3].data[0].size += 2; up[4].data[0].size += 2 }), [])
})

test('fails a chart whose label and bar disagree, or whose axis changes under the bars', () => {
  assert.match(moving(({ down, up }) => { down[3].data[0].size = 180; up[4].data[0].size = 180 }).join(), /shows 30 but its mark is 180px long, not 150px/)
  assert.match(moving(({ down, up }) => { for (const s of [down[0], up[7]]) for (const d of s.data) d.size /= 2 }).join(), /shows 40 but its mark is 200px long, not 100px/)
})

test('judges a chart that falls a long way by its largest value, at either end', () => {
  const alone = (list, change = () => {}) => {
    const down = sweepOf(list).map((s) => ({ ...s, data: s.data.slice(0, 1) }))
    change(down[0].data[0])
    return chartFailures({ down, up: structuredClone(down).reverse() })
  }
  const fall = (end) => [48, 48, 48, 25, end, end, end]
  assert.deepEqual(alone(fall(2)), [])
  assert.deepEqual(alone(fall(0)), [])
  // The first bar is a fifth too short for its label.
  assert.match(alone(fall(2), (d) => { d.size *= 0.8 }).join(), /but its mark is/)
})

test('fails a chart whose label and bar disagree only while they glide to the scroll position', () => {
  const settled = { down: sweepOf(values), up: sweepOf(values).reverse() }
  const gliding = chartAt(100, 33)
  assert.deepEqual(chartFailures({ ...settled, moving: [gliding] }), [])
  gliding.data[0].size = 150
  assert.match(chartFailures({ ...settled, moving: [gliding] }).join(), /shows 33 but its mark is 150px long, not 165px/)
})

test('fails a chart that does not retrace its values when the reader scrolls back', () => {
  assert.match(moving(({ up }) => { up[4] = chartAt(120, 10) }).join(), /shows 30 on the way down and 10 on the way up/)
})

test('fails a chart that changes off screen, or leaves no time to read its first or last values', () => {
  assert.match(moving(({ down }) => { for (const d of down[4].data) d.mark.bottom = 900 }).join(), /changes while part of it is off screen/)
  assert.match(chartFailures({ down: sweepOf([40, 20, 10, 10, 10]), up: sweepOf([40, 20, 10, 10, 10]).reverse() }).join(), /first values/)
  assert.match(chartFailures({ down: sweepOf([40, 40, 40, 20, 10]), up: sweepOf([40, 40, 40, 20, 10]).reverse() }).join(), /last values/)
})

test('fails chart labels that are small, clipped, on top of each other or half on a mark', () => {
  assert.match(moving(({ down }) => { down[3].data[0].font = 9 }).join(), /9px/)
  assert.match(moving(({ down }) => { down[3].data[0].label.right = 400 }).join(), /cut off/)
  assert.match(moving(({ down }) => { down[3].data[0].label = down[3].data[1].label }).join(), /overlaps the label of value 2/)
  assert.match(moving(({ down }) => { down[3].data[0].label.left -= 15 }).join(), /half on a mark/)
  // A label wholly inside its bar is readable.
  assert.deepEqual(moving(({ down }) => { Object.assign(down[3].data[0].label, { left: 100, right: 120 }) }), [])
})

test('fails a chart the check cannot judge, so a marked chart never passes unread', () => {
  assert.match(chartFailures({ down: sweepOf([10, 10, 10]), up: sweepOf([10, 10, 10]) }).join(), /never change/)
  assert.match(moving(({ down }) => { down[3].data[0].text = 'about ten' }).join(), /cannot read/)
  assert.match(moving(({ down, up }) => { for (const s of [...down, ...up]) s.data = [] }).join(), /no \[data-datum\]/)
  assert.match(moving(({ down, up }) => { for (const s of [...down, ...up]) s.data[0].size = null }).join(), /needs one \[data-mark\] and one \[data-readout\]/)
})

test('fails reduced motion that moves, stops short of the final values or keeps the scroll travel', () => {
  const motion = chartAt(280, 10)
  const still = (list, height = 300) => list.map((s) => ({ ...s, height }))
  const reduced = (list, height) => chartFailures({ down: still(list, height), up: still(list, height).reverse(), motion })
  assert.deepEqual(reduced(sweepOf([10, 10, 10])), [])
  assert.match(reduced(sweepOf([40, 40, 40])).join(), /shows 40\|20 with reduced motion, but motion ends on 10\|20/)
  assert.match(reduced(sweepOf([40, 20, 10])).join(), /with reduced motion/)
  // A chart that ends at zero rests with no marks at all, and a mark left behind still fails.
  const empty = (size) => [0, 40, 80].map((y) => ({ ...chartAt(y, 0), height: 300 })).map((s) => ({ ...s, data: [{ ...s.data[0], size }] }))
  const zero = (size) => chartFailures({ down: empty(size), up: empty(size).reverse(), motion: { ...empty(0)[0], height: 2400 } })
  assert.deepEqual(zero(0), [])
  assert.match(zero(30).join(), /shows 0 but its mark is 30px long, not 0px/)
  assert.match(reduced(sweepOf([10, 10, 10]), 2400).join(), /scroll travel/)
})

test('the live example runs the code the skill ships', () => {
  const read = (path) => readFileSync(path, 'utf8').replace(/\s+/g, ' ')
  const example = read('docs/site/public/examples/scroll-chart.html')
  assert.ok(example.includes(read('skills/scroll-story/scripts/playback.mjs').replaceAll('export ', '').trim()), 'inline the current playback.mjs')
  const blocks = readFileSync('skills/scroll-story/references/charts.md', 'utf8').matchAll(/```(?:html|css|js)\n([\s\S]*?)```/g)
  for (const [, block] of blocks) assert.ok(example.includes(block.replace(/^import .*$/m, '').replace(/\s+/g, ' ').trim()), `the example is missing:\n${block}`)
})
