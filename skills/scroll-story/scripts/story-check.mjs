#!/usr/bin/env node
// Checks a scroll story the way a reader moves through it: for each width and theme it records
// script errors and horizontal overflow, screenshots every .slide and [data-step] after motion
// settles, and sweeps the [data-step] sequence to check that the active step's text is fully on
// screen wherever the pinned [data-stage] list is pinned. Sections with running animations also
// get a screenshot paused midway and at the end, and each width gets a reduced-motion pass.
// Each [data-chart] is swept down and back up to check that bars, labels and scroll agree.
// Usage: node story-check.mjs --file <page.html or http(s) URL> [--project <dir>] [--widths 390,1280]
//   [--themes light,dark] [--settle 4500] [--out <dir>]
// Playwright resolves from --project (default: the current directory). Prints one line per failure.
// Exits 1 when a check fails and 2 when a check cannot run.

import { mkdirSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

// A served page, such as a site whose assets use root-relative paths, is checked at its URL.
export const pageUrl = (file) => (/^https?:\/\//i.test(file) ? file : pathToFileURL(resolve(file)).href)

// A served error page would otherwise pass every check, so a page that fails to load, or holds no
// .slide or [data-step], is a failure.
export const loadFailure = ({ status, sections }) => {
  if (status >= 400) return `the page returned HTTP ${status}`
  if (sections === 0) return 'the page has no .slide or [data-step]'
  return null
}

// Each width runs once per theme with motion, then once more in the first theme with reduced
// motion, where every marker shows its resting position.
export const passes = (widths, themes) =>
  widths.flatMap((width) => [...themes.map((theme) => ({ width, theme, reduce: false })), { width, theme: themes[0], reduce: true }])

// Where to pause a section's animations, as document-timeline times, so animations that started at
// different moments stay in step: half-way and at the end. A one-shot motion ends at its end time;
// a loop counts one lap of its own duration from its start, without its delay, so a loop whose
// stops are delayed by their share of the lap ends with the lap that drives them.
export const seekTimes = (anims) => {
  if (!anims.length) return null
  const t0 = Math.min(...anims.map((a) => a.start))
  const end = Math.max(...anims.map((a) => a.start - t0 + (Number.isFinite(a.endTime) ? a.endTime : a.duration)))
  if (!(end > 0)) return null
  return { mid: t0 + end / 2, end: t0 + end }
}

const VIEWPORT_HEIGHT = { phone: 844, laptop: 800 }
const SWEEP_STEP = 40

export const parseArgs = (argv) => {
  const opts = { file: null, project: process.cwd(), widths: [390, 1280], themes: ['light', 'dark'], settle: 4500, out: null }
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i]
    const value = () => {
      const next = argv[++i]
      if (next === undefined) throw new Error(`${flag} needs a value`)
      return next
    }
    if (flag === '--file') opts.file = value()
    else if (flag === '--project') opts.project = value()
    else if (flag === '--widths') opts.widths = value().split(',').map(Number)
    else if (flag === '--themes') opts.themes = value().split(',')
    else if (flag === '--settle') opts.settle = Number(value())
    else if (flag === '--out') opts.out = value()
    else throw new Error(`Unknown option ${flag}`)
  }
  if (!opts.file) throw new Error('Pass --file')
  if (opts.widths.some((w) => !Number.isInteger(w) || w <= 0)) throw new Error('--widths takes positive integers')
  if (opts.themes.some((t) => t !== 'light' && t !== 'dark')) throw new Error('--themes takes light and dark')
  if (!Number.isFinite(opts.settle) || opts.settle < 0) throw new Error('--settle takes milliseconds')
  return opts
}

// A pinned sample fails unless exactly one stage is active, it is the step nearest the reading
// line, and its text is fully visible. Text under a pinned strip counts as off screen.
export const sweepFailures = (samples) =>
  samples.filter((s) => s.pinned && (s.activeCount !== 1 || s.active !== s.nearest || s.top < s.visibleTop || s.bottom > s.viewport))

// A sample counts as pinned only when the list has a numeric sticky inset, sits on it, and holds
// that viewport position at a neighbouring sample taken at a different scroll offset. A list that
// merely crosses its sticky line on the way past is not pinned.
export const markPinned = (samples) =>
  samples.map((s, i) => {
    const held = [samples[i - 1], samples[i + 1]].some((n) => n && n.y !== s.y && n.onLine && Math.abs(n.pinTop - s.pinTop) < 2)
    return { ...s, pinned: s.onLine && held }
  })

// Runs in the page at one scroll position.
const sample = () => {
  const stages = [...document.querySelectorAll('[data-stage]')]
  const steps = [...document.querySelectorAll('[data-step]')]
  let pin = stages[0]?.parentElement
  while (pin && getComputedStyle(pin).position !== 'sticky') pin = pin.parentElement
  if (!pin) return null
  const stickyTop = parseFloat(getComputedStyle(pin).top)
  const pinTop = pin.getBoundingClientRect().top
  // A pinned strip marked data-leaving has faded out after the last step's text passed it.
  const onLine = Number.isFinite(stickyTop) && Math.abs(pinTop - stickyTop) < 2 && !pin.hasAttribute('data-leaving')
  const activeCount = stages.filter((s) => s.hasAttribute('data-active')).length
  const active = stages.findIndex((s) => s.hasAttribute('data-active'))
  // The reading line from patterns.md: the list's centre beside the text, or mid-way down the
  // space below the list when it pins as a strip above the text.
  const p = pin.getBoundingClientRect(), t = steps[0].getBoundingClientRect()
  const strip = p.left < t.right && p.right > t.left
  const line = strip ? p.bottom + (innerHeight - p.bottom) / 2 : p.top + p.height / 2
  const centre = (s) => (s.firstElementChild.getBoundingClientRect().top + s.lastElementChild.getBoundingClientRect().bottom) / 2
  let nearest = 0
  steps.forEach((s, i) => { if (Math.abs(centre(s) - line) < Math.abs(centre(steps[nearest]) - line)) nearest = i })
  const step = steps[active]
  const top = step ? step.firstElementChild.getBoundingClientRect().top : 0
  const bottom = step ? step.lastElementChild.getBoundingClientRect().bottom : 0
  const visibleTop = strip ? Math.max(0, Math.round(p.bottom)) : 0
  return { y: Math.round(scrollY), onLine, pinTop: Math.round(pinTop), activeCount, active, nearest, top: Math.round(top), bottom: Math.round(bottom), visibleTop, viewport: innerHeight }
}

// The one number a chart label shows and the size of its last digit, or null when the label holds
// no number, several, a negative one, or separators this check would misread.
export const readNumber = (text) => {
  const match = text.match(/^[^\d\-\u2212]*(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?\D*$/)
  if (!match || /[.,]$/.test(text.slice(0, text.search(/\d/)))) return null
  return { value: Number(match[1].replaceAll(',', '') + (match[2] ?? '')), unit: 10 ** -Math.max(0, (match[2] ?? '').length - 1) }
}

const MIN_LABEL_PX = 12
// How many sweep positions must show the whole chart at its first and at its last values.
const HOLD_SAMPLES = 2

const overlap = (a, b) => ({ x: Math.min(a.right, b.right) - Math.max(a.left, b.left), y: Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) })
const shown = (s) => s.data.map((d) => d.text).join('|')
const inView = ({ data, viewport }) => data.every(({ mark, label }) => [mark, label].every((box) => box.top >= -1 && box.bottom <= viewport.height + 1))

const labelProblems = ({ data, viewport }) => data.flatMap((d, i) => {
  const name = `value ${i + 1}`
  const problems = []
  if (d.font < MIN_LABEL_PX) problems.push(`${name}'s label is ${Math.round(d.font)}px on screen, under ${MIN_LABEL_PX}px`)
  if (d.label.left < -1 || d.label.right > viewport.width + 1) problems.push(`${name}'s label is cut off at the side`)
  data.forEach((other, k) => {
    const label = overlap(d.label, other.label)
    if (k > i && label.x > 1 && label.y > 1) problems.push(`${name}'s label overlaps the label of value ${k + 1}`)
    const mark = overlap(d.label, other.mark)
    const inside = mark.x >= d.label.right - d.label.left - 1 && mark.y >= d.label.bottom - d.label.top - 1
    if (mark.x > 1 && mark.y > 1 && !inside) problems.push(`${name}'s label sits half on a mark`)
  })
  return problems
})

// Judges one chart from samples taken on the way down and at the same scroll positions on the way
// up, each once the chart has caught up with the scroll. `moving` holds samples taken right after a
// scroll, when a gliding chart is still on its way: its labels must be right there too.
// The check compares each mark's drawn length with the number its label shows, never with a value
// the page declares, on the scale of the largest value held at either end. A reduced-motion pass
// also gets the motion pass's last sample. Repeats of a problem are reported once, with their count.
export const chartFailures = ({ down, up, moving = [], motion = null }) => {
  const all = [...down, ...up, ...moving]
  if (all.some((s) => !s.data.length)) return ['no [data-datum] in the chart']
  if (all.some((s) => s.data.some((d) => d.size === null))) return ['each [data-datum] needs one [data-mark] and one [data-readout]']
  const unread = all.flatMap((s) => s.data).find((d) => !readNumber(d.text))
  if (unread) return [`cannot read one plain number from the label "${unread.text}"`]
  const last = down.at(-1)
  const largest = [...down[0].data, ...last.data].map((d) => ({ size: d.size, value: readNumber(d.text).value })).reduce((a, b) => (b.value > a.value ? b : a))
  // At rest a chart that ends at zero has no length to set a scale from, and needs none.
  const emptyAtRest = motion !== null && largest.value === 0
  if (!emptyAtRest && !(largest.value > 0 && largest.size > 0)) return ['the first or last values need a mark longer than zero to set the scale']

  const found = new Map()
  const add = (key, y, text) => {
    const entry = found.get(key) ?? { text: `at scroll ${y}, ${text}`, count: 0 }
    entry.count += 1
    found.set(key, entry)
  }
  const scale = emptyAtRest ? 0 : largest.size / largest.value
  for (const s of all) {
    s.data.forEach((d, i) => {
      const { value, unit } = readNumber(d.text)
      // Rounding can hide half a digit in this label and in the one that set the scale.
      const slack = 1.5 + scale * unit / 2 * (1 + value / (largest.value || 1))
      if (Math.abs(d.size - value * scale) > slack) add(`sync ${i}`, s.y, `value ${i + 1} shows ${d.text} but its mark is ${Math.round(d.size)}px long, not ${Math.round(value * scale)}px`)
    })
    for (const problem of labelProblems(s)) add(problem, s.y, problem)
  }
  const back = new Map(up.map((s) => [s.y, s]))
  for (const s of down) {
    const again = back.get(s.y)
    if (!again) continue
    s.data.forEach((d, i) => {
      const { text, size } = again.data[i]
      if (text !== d.text || Math.abs(size - d.size) > 1) add(`reverse ${i}`, s.y, `value ${i + 1} shows ${d.text} on the way down and ${text} on the way up`)
    })
    if (s.words !== again.words) add('words', s.y, 'the chart\'s text differs on the way up')
  }

  const failures = () => [...found.values()].map(({ text, count }) => (count > 1 ? `${text} (${count} positions)` : text))
  if (motion) {
    for (const s of all) if (shown(s) !== shown(motion)) add('still', s.y, `the chart shows ${shown(s)} with reduced motion, but motion ends on ${shown(motion)}`)
    if (motion.height > motion.viewport.height && last.height >= motion.height) add('travel', last.y, 'the chart keeps its scroll travel with reduced motion')
    return failures()
  }
  if (down.every((s) => shown(s) === shown(last))) return [...failures(), 'the values never change; leave data-chart off a chart that does not move']
  down.forEach((s, i) => {
    if (i && shown(s) !== shown(down[i - 1]) && !inView(s)) add('unseen', s.y, 'the chart changes while part of it is off screen')
  })
  const held = (end) => down.filter((s) => shown(s) === shown(end) && inView(s)).length >= HOLD_SAMPLES
  if (!held(down[0])) add('first', down[0].y, 'the reader never gets the whole chart held at its first values')
  if (!held(last)) add('last', last.y, 'the reader never gets the whole chart held at its last values')
  return failures()
}

// Runs in the page: scrolls to one position, lets the page draw its next frame, and measures the
// nth chart. A mark or label still catching up on a transition or timer is measured as it is. With
// settle, it first waits up to a second for a chart that says it is gliding to arrive.
const sampleChart = async ([n, y, settle]) => {
  window.scrollTo({ top: y, behavior: 'instant' })
  for (let i = 0; i < 2; i += 1) await new Promise(requestAnimationFrame)
  const chart = document.querySelectorAll('[data-chart]')[n]
  for (let i = 0; settle && i < 60 && chart.hasAttribute('data-gliding'); i += 1) await new Promise(requestAnimationFrame)
  const box = ({ left, right, top, bottom }) => ({ left, right, top, bottom })
  const textBox = (el) => {
    const range = document.createRange()
    range.selectNodeContents(el)
    return box(range.getBoundingClientRect())
  }
  // An SVG scaled to its column draws its text smaller than its font size says.
  const fontOf = (el) => parseFloat(getComputedStyle(el).fontSize) * (el.getScreenCTM ? Math.abs(el.getScreenCTM().d) : 1)
  return {
    y: Math.round(scrollY), height: chart.getBoundingClientRect().height, words: chart.textContent,
    viewport: { width: document.documentElement.clientWidth, height: innerHeight },
    data: [...chart.querySelectorAll('[data-datum]')].map((datum) => {
      const marks = datum.querySelectorAll('[data-mark]'), labels = datum.querySelectorAll('[data-readout]')
      if (marks.length !== 1 || labels.length !== 1) return { size: null }
      const mark = marks[0].getBoundingClientRect()
      return {
        text: labels[0].textContent.trim(), font: fontOf(labels[0]),
        size: chart.dataset.chart === 'y' ? mark.height : mark.width,
        mark: box(mark), label: textBox(labels[0]),
      }
    }),
  }
}

// Sweeps every chart down and back up, saves it part-way through a change and at its last values,
// and returns its failures. `ends` keeps each width's last motion sample for the reduced pass.
const checkCharts = async ({ page, tag, shot, width, reduce, settle, ends }) => {
  const failures = []
  const count = await page.evaluate(() => document.querySelectorAll('[data-chart]').length)
  // The section screenshots already scrolled the whole page, which would hide a chart that only
  // runs forward. Start the sweep from a fresh load at the top, as a reload restores the scroll.
  if (count) {
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
    await page.reload({ waitUntil: 'load' })
    // A script may add the charts, or start moving them, after load.
    await page.waitForFunction((n) => document.querySelectorAll('[data-chart]').length >= n, count)
    await page.waitForTimeout(settle)
  }
  for (let n = 0; n < count; n += 1) {
    const range = await page.evaluate((k) => {
      const { top, bottom } = document.querySelectorAll('[data-chart]')[k].getBoundingClientRect()
      return { start: Math.max(0, top + scrollY - innerHeight), end: Math.min(bottom + scrollY, document.documentElement.scrollHeight - innerHeight) }
    }, n)
    // Settling takes longest, so do it at every other step and measure in passing between them.
    const stops = []
    const passing = []
    for (let y = range.start; y < range.end; y += SWEEP_STEP * 2) stops.push(y)
    stops.push(range.end)
    const sweep = async (list) => {
      const samples = []
      for (const [i, y] of list.entries()) {
        if (i) passing.push(await page.evaluate(sampleChart, [n, (list[i - 1] + y) / 2, false]))
        samples.push(await page.evaluate(sampleChart, [n, y, true]))
      }
      return samples
    }
    const down = await sweep(stops)
    const up = await sweep(stops.toReversed())
    const key = `${width}-${n}`
    const name = `${tag}: chart ${n + 1}`
    for (const line of chartFailures({ down, up, moving: passing, motion: reduce ? ends.get(key) : null })) failures.push(`${name}: ${line}`)
    if (!reduce) ends.set(key, down.at(-1))
    const changed = down.flatMap((s, i) => (i && s.data.length && shown(s) !== shown(down[i - 1]) ? [i] : []))
    // The first position at a held value has changed too, so prefer one that differs on both sides.
    const between = changed.filter((i) => down[i + 1] && shown(down[i + 1]) !== shown(down[i]))
    const moving = between.length ? between : changed
    const views = [['moving', moving[Math.floor(moving.length / 2)]], ['last', down.findIndex((s) => inView(s) && shown(s) === shown(down.at(-1)))]]
    for (const [view, i] of views) {
      if (!(i >= 0) || down[i].data.some((d) => d.size === null)) continue
      await page.evaluate(sampleChart, [n, stops[i], true])
      await page.screenshot({ path: shot(`chart-${n + 1}-${view}`) })
    }
    console.log(`${name} checked at ${stops.length} positions, down and up`)
  }
  return failures
}

const load = (project) => {
  const req = createRequire(join(resolve(project), 'package.json'))
  for (const name of ['playwright', 'playwright-core', '@playwright/test']) {
    try { return req(name).chromium } catch {}
  }
  throw new Error(`Cannot run: install playwright or playwright-core in ${resolve(project)}`)
}

const run = async (opts) => {
  const chromium = load(opts.project)
  const out = opts.out ?? join(tmpdir(), `story-check-${Date.now()}`)
  mkdirSync(out, { recursive: true })
  const url = pageUrl(opts.file)
  const failures = []
  const ends = new Map()
  const browser = await chromium.launch()
  try {
    for (const { width, theme, reduce } of passes(opts.widths, opts.themes)) {
      const tag = `${width}-${theme}${reduce ? '-reduce' : ''}`
      // Under reduced motion nothing animates, so a short wait settles each section.
      const settle = reduce ? Math.min(opts.settle, 500) : opts.settle
      const height = width < 800 ? VIEWPORT_HEIGHT.phone : VIEWPORT_HEIGHT.laptop
      const context = await browser.newContext({ viewport: { width, height }, colorScheme: theme, reducedMotion: reduce ? 'reduce' : 'no-preference' })
      const page = await context.newPage()
      page.on('pageerror', (err) => failures.push(`${tag}: script error: ${err.message}`))
      const response = await page.goto(url, { waitUntil: 'load' })
      // A page may render its sections from script after load, so wait for the first one, up to the
      // settle time. Waiting the full settle here would let the opening reveal finish uncaptured.
      await page.waitForFunction(() => document.querySelector('.slide, [data-step]'), null, { timeout: settle }).catch(() => {})
      const count = await page.evaluate(() => document.querySelectorAll('.slide, [data-step]').length)
      const notLoaded = loadFailure({ status: response?.status() ?? 0, sections: count })
      if (notLoaded) {
        failures.push(`${tag}: cannot check ${url}: ${notLoaded}`)
        await context.close()
        continue
      }
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      if (wide > 0) failures.push(`${tag}: page is ${wide}px wider than the viewport`)
      for (let i = 0; i < count; i += 1) {
        await page.evaluate((n) => document.querySelectorAll('.slide, [data-step]')[n].scrollIntoView({ block: 'center', behavior: 'instant' }), i)
        const shot = join(out, `${tag}-${String(i + 1).padStart(2, '0')}`)
        // A final-state screenshot misses a marker that crosses a label or a label coloured wrong
        // mid-motion. Catch the section's animations while they run, reveal transitions included,
        // freeze them, capture them half-way and at the end, then put each back where it was.
        await page.waitForTimeout(150)
        const anims = await page.evaluate((n) => {
          const section = document.querySelectorAll('.slide, [data-step]')[n]
          window.__storyAnims = document.getAnimations().filter((a) => section.contains(a.effect?.target) && a.startTime !== null)
          return window.__storyAnims.map((a) => {
            // Read the start time first: pausing clears it.
            const start = a.startTime, state = a.playState
            a.pause()
            const t = a.effect.getComputedTiming()
            return { start, duration: Number(t.duration) || 0, endTime: t.endTime, current: a.currentTime, state }
          })
        }, i)
        const seek = seekTimes(anims)
        if (seek) {
          for (const [name, at] of [['mid', seek.mid], ['end', seek.end]]) {
            await page.evaluate(([at, starts]) => window.__storyAnims.forEach((a, k) => { a.currentTime = Math.max(0, at - starts[k]) }), [at, anims.map((a) => a.start)])
            await page.screenshot({ path: `${shot}-${name}.png` })
          }
        }
        await page.evaluate((saved) => window.__storyAnims.forEach((a, k) => {
          a.currentTime = saved[k].current
          if (saved[k].state === 'running') a.play()
        }), anims)
        await page.waitForTimeout(settle)
        await page.screenshot({ path: `${shot}.png` })
      }
      const range = await page.evaluate(() => {
        const steps = document.querySelectorAll('[data-step]')
        if (!steps.length) return null
        const first = steps[0].getBoundingClientRect(), last = steps[steps.length - 1].getBoundingClientRect()
        return { start: Math.max(0, first.top + scrollY - innerHeight), end: last.bottom + scrollY }
      })
      if (range) {
        const raw = []
        for (let y = range.start; y <= range.end; y += SWEEP_STEP) {
          await page.evaluate((top) => window.scrollTo({ top, behavior: 'instant' }), y)
          await page.waitForTimeout(60)
          const s = await page.evaluate(sample)
          if (s) raw.push(s)
        }
        const samples = markPinned(raw)
        if (!samples.some((s) => s.pinned)) failures.push(`${tag}: [data-step] found but the [data-stage] list never pins`)
        for (const s of sweepFailures(samples)) failures.push(`${tag}: at scroll ${s.y}, ${s.activeCount} active, active ${s.active}, nearest ${s.nearest}, text spans ${s.top}..${s.bottom}, visible area ${s.visibleTop}..${s.viewport}`)
        console.log(`${tag}: pinned sweep checked ${samples.filter((s) => s.pinned).length} positions`)
      }
      failures.push(...await checkCharts({ page, tag, width, reduce, settle, ends, shot: (name) => join(out, `${tag}-${name}.png`) }))
      await context.close()
    }
  } finally {
    await browser.close()
  }
  for (const line of failures) console.log(line)
  console.log(`Screenshots: ${out}`)
  console.log(`${failures.length} failures`)
  return failures.length ? 1 : 0
}

// Node runs a script reached through a symlink, such as ~/.claude/skills/..., from its real path.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    process.exitCode = await run(parseArgs(process.argv.slice(2)))
  } catch (err) {
    console.error(err.message)
    process.exitCode = 2
  }
}
