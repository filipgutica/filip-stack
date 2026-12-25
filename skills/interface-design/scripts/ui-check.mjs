#!/usr/bin/env node
// Checks a running UI at each URL, width, and theme: screenshots, axe-core WCAG 2.2 AA, horizontal
// overflow, computed values that match no design token, and with --count, visible words, boxes, and
// controls. With --breakpoints, also checks just below, at, and above each breakpoint.
// Usage: node ui-check.mjs --url <url> [--url <url>] [--widths 320,375,1280] [--themes light,dark]
//   [--breakpoints auto|768,1024] [--theme-attr data-theme] [--tokens <css file>] [--fail-on-tokens] [--count] [--project <dir>] [--out <dir>]
// Playwright and @axe-core/playwright resolve from --project (default: the current directory).
// Writes <out>/results.json and one PNG per combination, plus a phone and desktop overview per URL. Prints the accessibility violation count as
// the last line. Exits 1 when a check fails and 2 when a check cannot run.

import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']
// Every page loads at this height; --count takes it as the first screen.
const VIEWPORT_HEIGHT = 900
// WCAG 1.4.10 asks for reflow down to this width, so a breakpoint found below it adds no checks.
const MIN_REFLOW_WIDTH = 320

const parseBreakpoints = (value) => {
  const parts = value.split(',')
  const listed = parts.filter((part) => part !== 'auto').map(Number)
  if (listed.some((w) => !Number.isInteger(w) || w < 2)) throw new Error('--breakpoints takes auto, widths in px, or both')
  return { auto: parts.includes('auto'), listed }
}

export const parseArgs = (argv) => {
  const opts = { urls: [], widths: [375, 1280], themes: ['light', 'dark'], breakpoints: null, themeAttr: null, tokens: null, failOnTokens: false, count: false, project: process.cwd(), out: null }
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i]
    const value = () => {
      const next = argv[++i]
      if (next === undefined) throw new Error(`${flag} needs a value`)
      return next
    }
    if (flag === '--url') opts.urls.push(value())
    else if (flag === '--widths') opts.widths = value().split(',').map(Number)
    else if (flag === '--themes') opts.themes = value().split(',')
    else if (flag === '--breakpoints') opts.breakpoints = parseBreakpoints(value())
    else if (flag === '--theme-attr') opts.themeAttr = value()
    else if (flag === '--tokens') opts.tokens = value()
    else if (flag === '--fail-on-tokens') opts.failOnTokens = true
    else if (flag === '--count') opts.count = true
    else if (flag === '--project') opts.project = value()
    else if (flag === '--out') opts.out = value()
    else throw new Error(`Unknown option ${flag}`)
  }
  if (!opts.urls.length) throw new Error('Pass at least one --url')
  if (opts.widths.some((w) => !Number.isInteger(w) || w <= 0)) throw new Error('--widths takes positive integers')
  if (opts.themes.some((t) => t !== 'light' && t !== 'dark')) throw new Error('--themes takes light and dark')
  return opts
}

// Every custom property in a CSS file, such as `--space-2: 8px;`, as { name, value }.
export const tokenValues = (css) =>
  [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/(--[\w-]+)\s*:\s*([^;}]+)/g)].map((m) => ({ name: m[1], value: m[2].trim() }))

// A screenshot file stem that stays unique when two URLs share a path, such as `/?a` and `/?b`.
export const fileStem = (url, index) => `${index + 1}-${new URL(url).pathname.replace(/[^\w]+/g, '-').replace(/^-|-$/g, '') || 'home'}`

// The width breakpoints, in px, in a list of media query texts, and the width queries it cannot read, such
// as calc(). In a media query, em and rem are the browser's initial font size, 16px.
export const breakpointsIn = (texts) => {
  const length = String.raw`(\d*\.?\d+)(px|r?em)`
  const compare = String.raw`\s*[<>=]=?\s*`
  const widths = new RegExp(String.raw`(?<![\w-])(?:min-|max-)?width(?:\s*:\s*|${compare})${length}|${length}${compare}width\b(?:${compare}${length})?`, 'g')
  const breakpoints = new Set()
  const unread = new Set()
  for (const query of texts.flatMap((text) => text.split(','))) {
    if (/^\s*(?:only\s+)?print\b/.test(query)) continue
    for (const [match] of query.matchAll(widths)) {
      for (const [, size, unit] of match.matchAll(new RegExp(length, 'g'))) breakpoints.add(Number(size) * (unit === 'px' ? 1 : 16))
    }
    // What remains after the widths it read: another width, or a comparison with a side it could not read.
    if (/(?<![\w-])(?:min-|max-)?width\b|#\s*[<>=]|[<>=]\s*#/.test(query.replace(widths, '#'))) unread.add(query.trim())
  }
  return { breakpoints: [...breakpoints].sort((a, b) => a - b), unread: [...unread] }
}

// Maps each width just below, at, and above a breakpoint to the breakpoints it tests. A fractional
// breakpoint, such as 767.98px, takes effect between two whole widths, so "at" is the upper one.
export const edgeWidths = (breakpoints) => {
  const edges = new Map()
  for (const breakpoint of breakpoints) {
    for (const width of [-1, 0, 1].map((step) => Math.ceil(breakpoint) + step)) edges.set(width, [...edges.get(width) ?? [], breakpoint])
  }
  return new Map([...edges].sort(([a], [b]) => a - b))
}

// The phone and desktop widths an overview shows, or null when --widths lacks either.
export const overviewWidths = (widths) => {
  const nearest = (list, target) => list.toSorted((a, b) => Math.abs(a - target) - Math.abs(b - target))[0]
  const phone = nearest(widths.filter((w) => w <= 480), 375)
  const desktop = nearest(widths.filter((w) => w >= 1024), 1280)
  return phone && desktop ? [phone, desktop] : null
}

// Fails the run with exit 2 when the page did not load, so an error page is never checked as a pass.
export const assertLoaded = (response, url) => {
  if (response && !response.ok()) throw Object.assign(new Error(`Cannot check ${url}: HTTP ${response.status()}`), { blocked: true })
}

// Runs in the page. Resolves each token through the page, so aliases such as var(--a) resolve, then
// lists computed colors, font sizes, radii, and spacing that match none of them. Tokens in `em` are
// resolved against each element's own font size, or its parent's for font-size.
const offTokenScan = (tokens) => {
  const root = getComputedStyle(document.documentElement)
  const resolved = tokens.map(({ name, value }) => root.getPropertyValue(name).trim() || value).filter((v) => !v.includes('var('))
  const em = /^(-?\d*\.?\d+)em$/
  const emFactors = resolved.map((v) => em.exec(v)).filter(Boolean).map((m) => Number(m[1]))
  const probe = document.createElement('div')
  document.body.append(probe)
  const known = new Set()
  // `em` tokens depend on each element's font size, so they match per element below, not here.
  for (const raw of resolved.filter((v) => !em.test(v))) {
    for (const prop of ['color', 'font-size', 'border-top-left-radius', 'padding-top']) {
      // An invalid value is rejected here, so it never falls back to an inherited value.
      probe.style.setProperty(prop, raw)
      if (probe.style.getPropertyValue(prop)) known.add(getComputedStyle(probe).getPropertyValue(prop))
      probe.style.removeProperty(prop)
    }
  }
  probe.remove()
  const ignore = new Set(['0px', 'rgba(0, 0, 0, 0)', 'normal', 'auto'])
  const checks = [
    ['color', 'color'], ['background-color', 'color'], ['font-size', 'font-size'],
    ['border-top-left-radius', 'radius'], ['padding-top', 'spacing'], ['padding-left', 'spacing'], ['row-gap', 'spacing'],
  ]
  const px = (v) => Math.round(parseFloat(v) * 100) / 100
  const found = new Map()
  for (const el of [document.body, ...document.body.querySelectorAll('*')]) {
    const style = getComputedStyle(el)
    const rect = el.getBoundingClientRect()
    if (style.display === 'none' || style.visibility === 'hidden' || !rect.width || !rect.height) continue
    for (const [prop, kind] of checks) {
      const value = style.getPropertyValue(prop)
      if (ignore.has(value) || known.has(value)) continue
      if (kind !== 'color' && emFactors.length) {
        const base = parseFloat(getComputedStyle(prop === 'font-size' ? el.parentElement ?? el : el).fontSize)
        if (emFactors.some((f) => px(`${f * base}px`) === px(value))) continue
      }
      const key = `${kind} ${value}`
      const entry = found.get(key) ?? { kind, value, count: 0, sample: '' }
      entry.count += 1
      entry.sample ||= el.tagName.toLowerCase() + (el.id ? `#${el.id}` : '') + (el.classList.length ? `.${[...el.classList].join('.')}` : '')
      found.set(key, entry)
    }
  }
  return [...found.values()]
}

// Runs in the page, scrolled to the top. Counts visible words, boxes, and controls on the first screen
// (elements that start above `screenHeight`) and on the whole page. Words leave out text that only screen readers
// get, so cutting visible words never means cutting accessible names. Counts are evidence, not checks.
export const countUi = (screenHeight) => {
  const wordsIn = (text) => (text.match(/[\p{L}\p{N}$%+−-]+/gu) ?? []).length
  // Inside a closed <details>, everything but its <summary> is hidden.
  const inClosedDetails = (el) => {
    for (let a = el; a; a = a.parentElement) {
      if (a.parentElement?.tagName === 'DETAILS' && !a.parentElement.open && a.tagName !== 'SUMMARY') return true
    }
    return false
  }
  const visible = (el, bottom) => {
    const r = el.getBoundingClientRect()
    return r.width > 0 && r.height > 0 && r.top < bottom && r.bottom > 0 && !inClosedDetails(el) && !el.closest('[hidden]') &&
      getComputedStyle(el).visibility !== 'hidden'
  }
  // The usual screen-reader-only patterns: clipped to nothing, or a box of 1px or less that hides its overflow.
  const srOnlyCache = new Map()
  const srOnly = (el) => {
    if (!el) return false
    if (!srOnlyCache.has(el)) {
      const s = getComputedStyle(el)
      const r = el.getBoundingClientRect()
      const hidden = s.clip === 'rect(0px, 0px, 0px, 0px)' || s.clipPath === 'inset(50%)' || (r.width <= 1 && r.height <= 1 && s.overflow === 'hidden')
      srOnlyCache.set(el, hidden || srOnly(el.parentElement))
    }
    return srOnlyCache.get(el)
  }
  const transparent = /^rgba\(.*, 0\)$|\/ 0\)$/
  // A box has three or more visible borders, or any shadow.
  const isBox = (el) => {
    const s = getComputedStyle(el)
    const borders = ['Top', 'Right', 'Bottom', 'Left'].filter((side) =>
      parseFloat(s[`border${side}Width`]) > 0 && s[`border${side}Style`] !== 'none' && !transparent.test(s[`border${side}Color`]))
    return borders.length >= 3 || s.boxShadow !== 'none'
  }
  const count = (bottom) => {
    let words = 0
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    while (walker.nextNode()) {
      const el = walker.currentNode.parentElement
      if (!el || el.closest('script,style,svg,[hidden],dialog:not([open])') || srOnly(el) || !visible(el, bottom)) continue
      words += wordsIn(walker.currentNode.textContent)
    }
    // The walk above skips svg; its <text> labels count here.
    for (const text of document.querySelectorAll('svg text')) {
      if (!text.closest('[hidden],dialog:not([open])') && !srOnly(text) && visible(text, bottom)) words += wordsIn(text.textContent)
    }
    const shown = [...document.querySelectorAll('body *')].filter((el) => !el.closest('svg,dialog:not([open])') && visible(el, bottom))
    const controls = shown.filter((el) => el.matches('button,select,input:not([type=hidden]),a[href],[role=button],summary'))
    return { words, boxes: shown.filter(isBox).length, controls: controls.length }
  }
  return { firstScreen: count(screenHeight), wholePage: count(Infinity) }
}

// Waits for scripts that render after load, then counts from the top of the page, so a URL that scrolls
// on load, such as a deep link, counts the same, fixed and sticky elements included.
const countPage = async (page) => {
  await page.waitForTimeout(600)
  await page.evaluate(() => new Promise((done) => { scrollTo({ top: 0, behavior: 'instant' }); requestAnimationFrame(() => requestAnimationFrame(done)) }))
  return page.evaluate(countUi, VIEWPORT_HEIGHT)
}

// Every media query Chromium parsed for the page, including those in imported, cross-origin, and shadow DOM
// stylesheets, whose rules page scripts cannot always read.
const mediaQueries = async (page) => {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('DOM.enable')
  await cdp.send('CSS.enable')
  const { medias } = await cdp.send('CSS.getMediaQueries')
  return medias.map((media) => media.text)
}

// Runs in a blank page. Lays the screenshots out small, side by side, and cuts a long page into columns that
// read left to right, so the whole page fits in one image. Labels give each column's range in page pixels.
const drawOverview = async (views) => {
  const columnHeight = 800
  document.body.style.cssText = 'margin:0;padding:16px;width:fit-content;max-width:1568px;display:flex;flex-wrap:wrap;gap:16px;background:#d4d4d4;color:#111;font:12px sans-serif'
  for (const { width, shownWidth, src } of views) {
    const img = new Image()
    img.src = src
    await img.decode()
    const scale = shownWidth / width
    const step = Math.floor(columnHeight / scale)
    for (let top = 0; top < img.naturalHeight; top += step) {
      const bottom = Math.min(top + step, img.naturalHeight)
      const column = document.createElement('div')
      const crop = document.createElement('div')
      crop.style.cssText = `margin-top:4px;width:${img.naturalWidth * scale}px;height:${(bottom - top) * scale}px;background:url(${src}) 0 ${-top * scale}px / ${img.naturalWidth * scale}px auto no-repeat`
      column.append(`${width}px wide, ${top} to ${bottom}`, crop)
      document.body.append(column)
    }
  }
}

// Shows a 1280px page at quarter size, and a phone page larger so its text stays readable.
const saveOverview = async (browser, views, path) => {
  const page = await browser.newPage({ viewport: { width: 1600, height: VIEWPORT_HEIGHT } })
  await page.evaluate(drawOverview, views.map(({ width, screenshot }) => ({
    width, shownWidth: width <= 480 ? 160 : 320, src: `data:image/png;base64,${readFileSync(screenshot, 'base64')}`,
  })))
  await page.locator('body').screenshot({ path })
  await page.close()
}

const countLine = ({ url, width, theme, counts: { firstScreen: f, wholePage: w } }) =>
  `Counts, first screen / whole page, ${url} at ${width}px ${theme}: words ${f.words} / ${w.words}, boxes ${f.boxes} / ${w.boxes}, controls ${f.controls} / ${w.controls}`

// One pass or fail summary across every combination, for the exit code and the last output line.
export const summarize = (runs, { failOnTokens }) => {
  const axe = runs.reduce((n, r) => n + r.axe.reduce((m, v) => m + v.nodes.length, 0), 0)
  const overflow = runs.filter((r) => r.overflow).length
  const tokens = runs.reduce((n, r) => n + (r.offToken?.length ?? 0), 0)
  const failed = axe > 0 || overflow > 0 || (failOnTokens && tokens > 0)
  return { axe, overflow, tokens, violations: axe + overflow, failed }
}

const load = (project) => {
  const req = createRequire(join(resolve(project), 'package.json'))
  const pick = (names) => {
    for (const name of names) {
      try { return req(name) } catch {}
    }
    return null
  }
  const playwright = pick(['playwright', '@playwright/test'])
  const axe = pick(['@axe-core/playwright'])
  const missing = [!playwright && 'playwright or @playwright/test', !axe && '@axe-core/playwright'].filter(Boolean)
  if (missing.length) throw new Error(`Cannot run: install ${missing.join(' and ')} in ${resolve(project)}`)
  return { chromium: playwright.chromium, AxeBuilder: axe.default ?? axe.AxeBuilder }
}

const run = async (opts) => {
  const { chromium, AxeBuilder } = load(opts.project)
  const tokens = opts.tokens ? tokenValues(readFileSync(opts.tokens, 'utf8')) : null
  const out = opts.out ?? join(tmpdir(), `ui-check-${Date.now()}`)
  mkdirSync(out, { recursive: true })
  const browser = await chromium.launch()
  const runs = []
  const overviews = []
  const unread = new Set()
  // Checks one combination in a fresh context, so each screenshot comes from a fresh page load. Counts and
  // tokens stay at the ordinary widths, so an edge check never changes a before and after comparison of them.
  const checkPage = async ({ url, index, width, theme, breakpoints = null }) => {
    const context = await browser.newContext({ viewport: { width, height: VIEWPORT_HEIGHT }, colorScheme: theme })
    const page = await context.newPage()
    assertLoaded(await page.goto(url, { waitUntil: 'load' }), url)
    if (opts.themeAttr) await page.evaluate(([attr, value]) => document.documentElement.setAttribute(attr, value), [opts.themeAttr, theme])
    const counts = opts.count && !breakpoints ? await countPage(page) : null
    const screenshot = join(out, `${fileStem(url, index)}-${width}-${theme}.png`)
    await page.screenshot({ path: screenshot, fullPage: true })
    const result = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze()
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)
    const offToken = tokens && !breakpoints ? await page.evaluate(offTokenScan, tokens) : null
    runs.push({
      url, width, theme, breakpoints, screenshot, overflow, offToken, counts,
      axe: result.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.map((n) => n.target.join(' ')) })),
    })
    const queries = opts.breakpoints?.auto && !breakpoints ? await mediaQueries(page) : []
    await context.close()
    return queries
  }
  // The layout at an edge does not depend on the theme, so edges run in the first theme only.
  const checkEdges = async ({ url, index, queries }) => {
    const found = breakpointsIn(queries)
    for (const query of found.unread) unread.add(query)
    const auto = found.breakpoints.filter((b) => b >= MIN_REFLOW_WIDTH)
    if (opts.breakpoints.auto) console.log(`Breakpoints in ${url}: ${auto.length ? auto.map((b) => `${b}px`).join(', ') : 'no width media queries found'}`)
    for (const [width, breakpoints] of edgeWidths(new Set([...auto, ...opts.breakpoints.listed]))) {
      const tooNarrow = width < MIN_REFLOW_WIDTH && !breakpoints.some((b) => opts.breakpoints.listed.includes(b))
      if (!tooNarrow && !opts.widths.includes(width)) await checkPage({ url, index, width, theme: opts.themes[0], breakpoints })
    }
  }
  const overviewOf = overviewWidths(opts.widths)
  try {
    for (const [index, url] of opts.urls.entries()) {
      const queries = []
      for (const width of opts.widths) {
        for (const theme of opts.themes) queries.push(...await checkPage({ url, index, width, theme }))
      }
      if (overviewOf) {
        const file = join(out, `${fileStem(url, index)}-overview.png`)
        const views = overviewOf.map((width) => runs.find((r) => r.url === url && r.width === width))
        await saveOverview(browser, views, file)
        overviews.push({ url, theme: opts.themes[0], widths: overviewOf, file })
      }
      if (opts.breakpoints) await checkEdges({ url, index, queries })
    }
  } finally {
    await browser.close()
  }
  const summary = summarize(runs, opts)
  const unchecked = ['Non-text contrast of control boundaries and states (WCAG 1.4.11)', 'Target size (WCAG 2.5.8)', 'Keyboard paths and focus order', 'Task success']
  if (!tokens) unchecked.push('Design tokens (pass --tokens)')
  if (!opts.breakpoints) unchecked.push('Breakpoint edges (pass --breakpoints auto)')
  if (opts.breakpoints?.auto) unchecked.push('Breakpoints set in container queries or scripts (list their widths in --breakpoints)')
  if (unread.size) unchecked.push(`Breakpoints it could not read (list their widths in --breakpoints): ${[...unread].join(' | ')}`)
  writeFileSync(join(out, 'results.json'), `${JSON.stringify({ summary, unchecked, overviews, runs }, null, 2)}\n`)
  console.log(`axe violations: ${summary.axe} nodes; horizontal overflow: ${summary.overflow} of ${runs.length} pages; off-token values: ${tokens ? summary.tokens : 'not checked'}`)
  for (const r of runs.filter((x) => x.overflow)) console.log(`Sideways scroll: ${r.url} at ${r.width}px ${r.theme}${r.breakpoints ? ` (edge of ${r.breakpoints.map((b) => `${b}px`).join(', ')})` : ''}`)
  for (const counted of runs.filter((r) => r.counts)) console.log(countLine(counted))
  console.log(`Not checked: ${unchecked.join('; ')}`)
  for (const { url, file } of overviews) console.log(`Overview of ${url}: ${file}`)
  if (!overviews.length) console.log('Overview: skipped, because --widths needs a phone width (480 or less) and a desktop width (1024 or more)')
  console.log(`Results: ${join(out, 'results.json')}`)
  console.log(summary.violations)
  return summary.failed ? 1 : 0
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
