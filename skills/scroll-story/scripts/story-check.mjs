#!/usr/bin/env node
// Checks a scroll story the way a reader moves through it: for each width and theme it records
// script errors and horizontal overflow, screenshots every .slide and [data-step] after motion
// settles, and sweeps the [data-step] sequence to check that the active step's text is fully on
// screen wherever the pinned [data-stage] list is pinned. Sections with running animations also
// get a screenshot paused midway and at the end, and each width gets a reduced-motion pass.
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

// The shared timeline points to pause a section's animations at: half-way through and at the end
// of the longest one. A looping animation counts one lap.
export const seekTimes = (timings) => {
  const ends = timings.map((t) => (Number.isFinite(t.endTime) ? t.endTime : t.delay + t.duration)).filter((e) => e > 0)
  if (!ends.length) return null
  const end = Math.max(...ends)
  return { mid: end / 2, end }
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
      // Count after the settle wait: a page may render its sections from script after load.
      await page.waitForTimeout(settle)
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
        await page.waitForTimeout(settle)
        const shot = join(out, `${tag}-${String(i + 1).padStart(2, '0')}`)
        await page.screenshot({ path: `${shot}.png` })
        // A final-state screenshot misses a marker that crosses a label or a label coloured wrong
        // mid-motion, so pause the section's animations at shared points and capture those too.
        const timings = await page.evaluate((n) => {
          const section = document.querySelectorAll('.slide, [data-step]')[n]
          return document.getAnimations().filter((a) => section.contains(a.effect?.target)).map((a) => {
            const t = a.effect.getComputedTiming()
            return { delay: t.delay, duration: Number(t.duration) || 0, endTime: t.endTime }
          })
        }, i)
        const seek = seekTimes(timings)
        if (seek) {
          for (const [name, time] of [['mid', seek.mid], ['end', seek.end]]) {
            await page.evaluate(([n, at]) => {
              const section = document.querySelectorAll('.slide, [data-step]')[n]
              for (const a of document.getAnimations()) if (section.contains(a.effect?.target)) { a.pause(); a.currentTime = at }
            }, [i, time])
            await page.screenshot({ path: `${shot}-${name}.png` })
          }
          await page.evaluate((n) => {
            const section = document.querySelectorAll('.slide, [data-step]')[n]
            for (const a of document.getAnimations()) {
              if (!section.contains(a.effect?.target)) continue
              // play() would rewind a finished one-shot motion and replay it; finish() keeps its end.
              if (Number.isFinite(a.effect.getComputedTiming().endTime)) a.finish()
              else a.play()
            }
          }, i)
        }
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
