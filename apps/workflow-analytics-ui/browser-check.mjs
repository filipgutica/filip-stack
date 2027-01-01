// First, so every date below and in the dev hub follows the same fixed clock.
import './shifted-clock.mjs'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import AxeBuilder from '@axe-core/playwright'
import { chromium } from 'playwright'
import { dateBefore, localDate } from '../../plugins/workflow-analytics/scripts/dream-calendar.mjs'
import { serializeEnvelope } from '../../plugins/workflow-analytics/scripts/dream-wire-schema.mjs'
import { setupCauses } from '../../plugins/workflow-analytics/scripts/setup-errors.mjs'
import { serializeFieldGuideDay } from '../../plugins/workflow-analytics/scripts/field-guide-wire.mjs'
import { storeFieldGuide, storeIngest } from '../../plugins/workflow-analytics/scripts/hub-analytics.mjs'
import { DatabaseSync } from 'node:sqlite'
import { checkMemories } from './memories-check.mjs'

const repo = fileURLToPath(new URL('../../', import.meta.url))
const scripts = join(repo, 'plugins/workflow-analytics/scripts')
const assets = fileURLToPath(new URL('dist/', import.meta.url))
const { ANALYTICS_CAPTURE_DIR: capture } = process.env
const csp = "default-src 'none'; script-src 'self'; style-src 'self'; style-src-attr 'none'; img-src 'self'; font-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

const child = spawn(process.execPath, [
  '--import', fileURLToPath(new URL('shifted-clock.mjs', import.meta.url)), join(scripts, 'workflow-analytics-hub.mjs'), 'serve', '--dev', '--ui-dir', assets,
], { stdio: ['ignore', 'pipe', 'inherit'] })
const exit = once(child, 'exit')
const ready = async () => {
  const lines = createInterface({ input: child.stdout })
  try {
    const [line] = await Promise.race([
      once(lines, 'line'),
      exit.then(([status]) => { throw new Error(`dev hub stopped with status ${status}`) }),
    ])
    return JSON.parse(line)
  } finally {
    lines.close()
  }
}

const recordPolicyViolations = () => {
  const violations = []
  window.addEventListener('securitypolicyviolation', (event) => violations.push(`${event.effectiveDirective} ${event.blockedURI}`))
  window.policyViolations = violations
}

const key = (char) => `k:${char.repeat(64)}`

const requestsAt = (offset) => {
  const t3Windows = { evals: 0, reviews: 0, access: 0, delivery: 0, other: 0, accepted: 0, declined: 0 }
  if (offset === 8) return { t3Windows }
  return {
    t3: offset === 1 ? { evals: 3, reviews: 1, access: 0, delivery: 0, other: 2, accepted: 4, declined: 1 } : null,
    t3Windows,
  }
}

const seedAnalytics = async (url) => {
  for (const offset of [8, 3, 1]) {
    const date = dateBefore({ date: localDate(Date.now()), days: offset })
    const review = { kind: 'review-round', date, host: 'claude', session: key('a'), id: key(String(offset)), reviewKind: 'review-loop',
      run: key('c'), round: offset === 1 ? 2 : 1, pr: key('d'),
      findings: { blocker: 1, should: 1, nit: 0 }, newFindings: { blocker: 1, should: 1 },
      preventable: { 'docs-drift': 1, 'pr-claims': 0, 'viewport-a11y': 0, 'tests-without-fix': 0 }, verdict: 'changes' }
    const models = { lead: 'claude-opus-5-6', builder: null, reviewer: 'gpt-6.2-sol' }
    const loop = offset === 8 ? { ...review, models } : { ...review, models, outcomes: offset === 3 ? null : { accepted: 0, rejected: 0, duplicate: 1, unrelated: 0, regression: 1 } }
    const body = serializeEnvelope({ date, rows: [
      { kind: 'day', date, interactiveSessions: 1, eligibleSessions: 1, typedPrompts: offset + 4, eligiblePrompts: offset + 2,
        scheduledRuns: 0, excluded: { opening: 0, 'outside-sources': 0 },
        collectorRelease: '6.64.0',
        ...requestsAt(offset),
        ...(offset === 8 ? {} : { handoffs: offset === 1 ? { sessions: 2, prompts: 4, onePrompt: 1 } : { sessions: 1, prompts: 5, onePrompt: 0 } }) },
      { kind: 'session', date, host: 'claude', session: key('a'), sessionKind: 'interactive', source: 'work',
        typedPrompts: offset + 2, turns: 2, tools: { file: 0, shell: 0, search: 0, delegation: 0, connector: 0, other: 0 },
        wallMinutes: 4, transcriptRows: 5, models: [{ model: 'claude-sonnet-5-5', input: 120000, output: 30000, cacheRead: 100000, cacheWrite: 0 }] },
      { kind: 'session', date, host: 'claude', session: key('7'), sessionKind: 'delegate', source: 'work',
        typedPrompts: 0, turns: 3, tools: { file: 0, shell: 0, search: 0, delegation: 0, connector: 0, other: 0 },
        wallMinutes: 2, transcriptRows: 4, models: [{ model: 'claude-opus-5-5', input: 40000 * offset, output: 8000, cacheRead: 50000, cacheWrite: 2000 }] },
      loop,
      ...(offset === 1 ? [{ ...review, id: key('b'), run: key('9'), reviewKind: 'review-panel', round: 1 },
        { kind: 'review-arbiter', date, host: 'claude', session: key('a'), id: key('6'), run: key('c'), model: 'gpt-6.3-astra' }] : []),
      { kind: 'delegate', date, host: 'claude', session: key('a'), id: key('e'), task: key('f'),
        role: 'implementation', group: 'work', provider: 'codex', native: false, remote: false, restart: false },
    ] })
    const result = await fetch(`${url}/ingest/v1/push`, { method: 'POST', headers: { 'content-type': 'application/json' }, body })
    assert.equal(result.status, 200, await result.text())
  }
}

// A second machine with one day of rows, so each Overview chart draws two lines. The dev hub labels
// every push `dev`, so it is written to the database.
const seedOneWeekMachine = (stateDir) => {
  const date = dateBefore({ date: localDate(Date.now()), days: 1 })
  const db = new DatabaseSync(join(stateDir, 'hub.db'))
  try {
    storeIngest({ db, machine: 'solo', now: Date.now(), text: serializeEnvelope({ date, rows: [
      { kind: 'day', date, interactiveSessions: 1, eligibleSessions: 1, typedPrompts: 3, eligiblePrompts: 2, scheduledRuns: 0,
        excluded: { opening: 0, 'outside-sources': 0 }, collectorRelease: '6.64.0' },
      { kind: 'session', date, host: 'codex', session: key('9'), sessionKind: 'interactive', source: 'personal',
        typedPrompts: 2, turns: 2, tools: { file: 0, shell: 0, search: 0, delegation: 0, connector: 0, other: 0 },
        wallMinutes: 3, transcriptRows: 4, models: [{ model: 'gpt-6.2-sol', input: 50000, output: 9000, cacheRead: 0, cacheWrite: 0 }] },
    ] }) })
  } finally {
    db.close()
  }
}

// Period labels drawn at more than one place in the same chart, such as a day named twice.
const repeatedTickLabels = (page) => page.evaluate(() => [...document.querySelectorAll('figure')].flatMap((figure) => {
  const places = new Map()
  for (const label of figure.querySelectorAll('.fg-chart__periods span')) {
    places.set(label.textContent, new Set([...(places.get(label.textContent) ?? []), Math.round(label.getBoundingClientRect().x)]))
  }
  return [...places].filter(([, at]) => at.size > 1).map(([text]) => `${figure.querySelector('h2, h3')?.textContent}: ${text}`)
}))

// Landmarks that share a role and a name, so a screen reader lists the same place twice.
const repeatedLandmarks = async (page) => {
  const { violations } = await new AxeBuilder({ page }).withRules(['landmark-unique']).analyze()
  return violations.flatMap(({ nodes }) => nodes.map(({ target, any }) => [target, any.map(({ data }) => data?.accessibleText)]))
}

const card = (page, label) => page.getByRole('group', { name: 'Metrics' }).getByRole('button', { name: new RegExp(`^${label}`, 'u') })
const explorer = (page) => page.locator('#explorer')
const openCard = async (page, label) => {
  await card(page, label).press('Enter')
  await explorer(page).getByRole('heading', { name: label, level: 2 }).waitFor()
  assert.equal(await card(page, label).getAttribute('aria-pressed'), 'true')
  // On a phone the page moves focus to the panel in the next frame.
  await page.evaluate(() => new Promise((done) => { requestAnimationFrame(() => done()) }))
}
const showView = (page, label) => page.getByRole('group', { name: 'View' }).getByRole('button', { name: label, exact: true }).press('Enter')
const machineRows = (page) => explorer(page).getByRole('list', { name: 'By machine' }).getByRole('listitem').allTextContents()
const evidenceRows = async (page, name) => {
  await showView(page, 'Counts')
  const rows = explorer(page).getByRole('region', { name, exact: true }).locator('tbody tr')
  await rows.first().waitFor()
  return rows
}
// Opens a note from the keyboard, with a visible focus ring, and closes it with Escape.
const readNote = async (page, name) => {
  const button = page.getByRole('button', { name, exact: true })
  await button.focus()
  assert.equal(await button.evaluate((element) => getComputedStyle(element).outlineStyle), 'solid')
  await page.keyboard.press('Enter')
  const note = page.getByRole('dialog', { name, exact: true })
  const text = await note.innerText()
  await page.keyboard.press('Escape')
  await note.waitFor({ state: 'hidden' })
  assert.ok(await button.evaluate((element) => element === document.activeElement))
  return text
}
const cellsOf = (row) => row.locator('th, td').allTextContents()
// The plotted values, read from the table that takes the plot's place.
const plottedRows = async (page, title) => {
  const figure = page.locator('figure').filter({ has: page.getByRole('heading', { name: title, exact: true }) })
  const toggle = figure.getByRole('button', { name: 'View data' })
  await toggle.press('Enter')
  await figure.locator('table').waitFor()
  const rows = await figure.locator('table tbody tr').evaluateAll((list) => list.map((row) => [...row.querySelectorAll('th, td')].map(({ textContent }) => textContent)))
  await toggle.press('Enter')
  return rows
}

// The corrections chart has its own window: it starts at its first plotted day, and names each day
// before the target themes were frozen as the baseline.
// The fixed clock puts the plotted days on both sides of the baseline's end.
const checkCorrectionsChart = async (page) => {
  const dates = Array.from({ length: 41 }, (_, index) => dateBefore({ date: localDate(Date.now()), days: 41 - index }))
  assert.ok(dates.some((date) => date < '2026-12-02') && dates.some((date) => date >= '2026-12-02'), `the fixed clock no longer spans the baseline: ${dates}`)
  const days = await page.evaluate((list) => list.map((date) => new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`))), dates)
  const label = (index) => (dates[index] < '2026-12-02' ? `${days[index]} (baseline)` : days[index])
  assert.match(await readNote(page, 'About Corrections per 100'), /Days before Dec 2, 2026 are the baseline, never mixed/u)
  assert.match(await explorer(page).locator('.fg-chart__note').textContent(), /^Each point is a 7-day rolling rate\. Days before Dec 2, 2026 are the baseline\./u)
  // Each point counts the last seven dates, so days 41 and 40 add the quiet days before them and
  // day 1 adds day 6. Day 6 stays out because the rate cannot mix baseline and later days.
  const expect = (from, points) => dates.slice(41 - from).map((_, index) => [label(41 - from + index), new Map(points).get(from - index) ?? '\u2013'])
  // Together: day 39 adds the second machine to the first one's window.
  assert.deepEqual(await plottedRows(page, 'Corrections per 100 checked prompts'), expect(41, [[41, '27.3'], [40, '21.7'], [39, '20.0'], [8, '16.7'], [1, '20.0']]))
  const machines = explorer(page).getByRole('region', { name: 'By machine' })
  await machines.getByRole('button', { name: /^dev/u }).press('Enter')
  assert.deepEqual(await plottedRows(page, 'Corrections per 100 checked prompts, dev'), expect(41, [[41, '27.3'], [40, '21.7'], [8, '16.7'], [1, '20.0']]))
  await machines.getByRole('button', { name: /^solo/u }).press('Enter')
  assert.deepEqual(await plottedRows(page, 'Corrections per 100 checked prompts, solo'), expect(39, [[39, '16.7']]))
  await machines.getByRole('button', { name: /^All machines/u }).press('Enter')
}

const cards = ['Corrections per 100', 'Prompts to handoff', 'No follow-up', 'Rounds per PR', 'T3 cards answered', 'New tokens']

// The coverage card's table fits it at every width.
const checkCoverageTable = async (page) => {
  const table = page.getByRole('region', { name: 'Machine coverage', exact: true }).getByRole('table')
  const fit = await table.evaluate((element) => ({ scroll: element.parentElement.scrollWidth, client: element.parentElement.clientWidth }))
  assert.ok(fit.scroll <= fit.client, `the coverage table is ${fit.scroll}px wide in ${fit.client}px`)
}

// A metric, its view and its machine live in the fragment: a new period keeps them and Back undoes each one.
const checkSelection = async (page) => {
  await openCard(page, 'New tokens')
  await explorer(page).getByRole('button', { name: 'Share', exact: true }).press('Enter')
  await explorer(page).getByRole('button', { name: /^solo/u }).press('Enter')
  assert.equal(new URL(page.url()).hash, '#metric=tokens&view=share&machine=solo')
  const heading = explorer(page).getByRole('heading', { name: 'New tokens, solo', level: 2 })
  await heading.waitFor()
  // The models are this machine's own.
  await explorer(page).getByRole('button', { name: 'Models' }).press('Enter')
  assert.deepEqual(await explorer(page).getByRole('list', { name: 'By model' }).getByRole('listitem').allTextContents(), ['gpt-6.2-sol 59K'])
  await page.goBack()
  await selectPeriod(page, 14)
  await heading.waitFor()
  assert.equal(new URL(page.url()).hash, '#metric=tokens&view=share&machine=solo')
  // The skip link leaves the selection alone.
  await page.getByRole('link', { name: 'Skip to content' }).press('Enter')
  await page.waitForFunction(() => document.activeElement?.closest('main, [role="main"]') || document.activeElement?.id === 'main')
  await heading.waitFor()
  assert.equal(new URL(page.url()).hash, '#metric=tokens&view=share&machine=solo')
  await selectPeriod(page, 28)
  await explorer(page).getByRole('button', { name: /^All machines/u }).press('Enter')
  await explorer(page).getByRole('heading', { name: 'New tokens', level: 2, exact: true }).waitFor()
  await page.goBack()
  await heading.waitFor()
  // Unknown names fall back to the first card and every machine.
  await page.evaluate(() => { window.location.hash = '#metric=nope&machine=nope' })
  await explorer(page).getByRole('heading', { name: cards[0], level: 2, exact: true }).waitFor()
}

// Field Guide days 42, 41, 40, 8, 6, and 1 days back. Days 42, 41, and 6 each have fewer than 10
// scored prompts. Day 42 alone has too few to plot, but days 42 and 41 together have enough, so the
// corrections chart starts at day 41, before the four weeks the rest of the Overview holds. Day 6
// stays out: only day 8, a baseline day, falls in its seven days.
const fieldGuideOffsets = [42, 41, 40, 8, 6, 1]
const fieldGuideCounts = { eligiblePrompts: 14, scoredPrompts: 12, corrections: 2, captures: 1, misses: { shown: 1, notShown: 1, unknown: 0 }, store: { active: 9, candidate: 1, standing: 1, suppressed: 0 } }
const quietDays = {
  42: { eligiblePrompts: 8, scoredPrompts: 8, corrections: 1 },
  41: { scoredPrompts: 3 },
  6: { eligiblePrompts: 3, scoredPrompts: 3, corrections: 1 },
}
const seedFieldGuide = async ({ url, offsets = fieldGuideOffsets }) => {
  for (const offset of offsets) {
    const date = dateBefore({ date: localDate(Date.now()), days: offset })
    const sync = offset === 1 ? { at: new Date().toISOString(), revision: 42, current: true, projects: true } : null
    const day = { ...fieldGuideCounts, ...quietDays[offset] }
    const result = await fetch(`${url}/ingest/v1/integrations/field-guide`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ date, day, sync }),
    })
    assert.equal(result.status, 200, await result.text())
  }
}

// The second machine sends one Field Guide day, on a date the first machine did not send.
const soloFieldGuideOffset = 39
const seedSoloFieldGuide = (stateDir) => {
  const date = dateBefore({ date: localDate(Date.now()), days: soloFieldGuideOffset })
  const db = new DatabaseSync(join(stateDir, 'hub.db'))
  try {
    storeFieldGuide({ db, machine: 'solo', text: serializeFieldGuideDay({ date, day: fieldGuideCounts, sync: null }) })
  } finally {
    db.close()
  }
}

// Before any machine sends Field Guide rows, no page links to the section and it answers one sentence.
// With only Field Guide days older than the Overview's four weeks, the Overview still answers the
// Field Guide question, and only that one. No single day has 10 scored prompts, but two together do,
// so the chart still shows.
const checkOldFieldGuideOnly = async ({ browser, url }) => {
  const page = await browser.newPage()
  page.setDefaultTimeout(5000)
  try {
    await page.goto(`${url}/overview?days=90`)
    await page.getByRole('heading', { name: 'Corrections per 100', level: 2, exact: true }).waitFor({ timeout: 5000 })
    await page.getByRole('heading', { name: 'Corrections per 100 checked prompts', level: 3 }).waitFor()
    await page.locator('.fg-chart__mark').first().waitFor()
    assert.deepEqual(await page.getByRole('group', { name: 'Metrics' }).getByRole('button').count(), 1)
  } finally {
    await page.close()
  }
}

const checkFieldGuideAbsent = async ({ browser, url }) => {
  const page = await browser.newPage()
  try {
    await page.goto(`${url}/overview`)
    await page.getByRole('heading', { name: 'Overview', level: 1 }).waitFor({ timeout: 5000 })
    assert.equal(await page.getByRole('link', { name: 'Field Guide' }).count(), 0)
    await page.goto(`${url}/field-guide`)
    await page.getByText('No machine has sent Field Guide counts.', { exact: true }).waitFor({ timeout: 5000 })
    assert.equal(await page.getByRole('table').count(), 0)
  } finally {
    await page.close()
  }
}

const pages = { Overview: '/overview', Machines: '/machines', 'Review loops': '/review-loops', Log: '/log', Reports: '/reports', 'Field Guide': '/field-guide' }
const selectors = { Log: 'Show', Reports: 'Week' }

// What each page must show, after the checks every page shares. `selector` is the page's filter.
const selectPeriod = async (page, days) => {
  const link = page.getByRole('link', { name: days + ' days', exact: true })
  await Promise.all([page.waitForURL((url) => url.search === `?days=${days}`), link.press('Enter')])
  await page.getByRole('navigation', { name: 'Date range' }).locator('[aria-current]').waitFor()
  assert.equal(await link.getAttribute('aria-current'), 'page')
}

// A row opens its details by keyboard and by a press anywhere on it. Escape closes them, back on the row.
const checkLogPanel = async (page, activity) => {
  const panel = page.getByRole('dialog')
  const row = activity.getByRole('button', { name: 'Dec 8, Review round, dev: Round 2, 1 blocker, 1 should-fix', exact: true })
  const closed = async () => {
    await page.keyboard.press('Escape')
    await panel.waitFor({ state: 'hidden' })
    assert.ok(await row.evaluate((element) => element === document.activeElement))
  }
  await row.focus()
  assert.equal(await row.evaluate((element) => getComputedStyle(element).outlineStyle), 'solid')
  await page.keyboard.press('Enter')
  await panel.getByRole('heading', { name: 'Review loop, round 2', level: 2 }).waitFor()
  assert.deepEqual(await panel.getByRole('listitem').allTextContents(), ['Round 1 · Dec 11 blocker, 1 should-fix', 'Round 1 · Dec 61 blocker, 1 should-fix', 'Round 2 · Dec 81 blocker, 1 should-fix'])
  assert.match(await panel.locator('[aria-current]').innerText(), /^Round 2/u)
  const pairs = new Map(await panel.locator('dl > div').evaluateAll((list) => list.map((pair) => [...pair.children].map(({ textContent }) => textContent))))
  assert.deepEqual(['Built by', 'Reviewed by', 'Arbiter', 'Verdict', 'Blockers', 'Regressions'].map((name) => pairs.get(name)),
    ['claude-opus-5-6, the lead', 'gpt-6.2-sol', 'gpt-6.3-astra', 'Changes requested', '1, 1 new', '1'])
  const axe = await new AxeBuilder({ page }).include('dialog').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  assert.deepEqual(axe.violations.map(({ id }) => id), [])
  await closed()
  // The button's target covers the row, so the press goes to the place and not to the cell.
  const cell = await row.locator('xpath=ancestor::tr').getByRole('cell').last().boundingBox()
  await page.mouse.click(cell.x + cell.width / 2, cell.y + cell.height / 2)
  await panel.waitFor()
  await closed()
}

const pageChecks = {
  Overview: async ({ page }) => {
    for (const label of cards) await card(page, label).waitFor()
    assert.equal(await page.getByRole('group', { name: 'Metrics' }).getByRole('button').count(), cards.length)
    // Every card is on screen before any scrolling, and on a wide screen so is the first chart.
    if (page.viewportSize().width === 1200) {
      const plot = await explorer(page).locator('.fg-chart__plot').boundingBox()
      assert.ok(plot.y + plot.height <= page.viewportSize().height, `the first chart ends at ${plot.y + plot.height}px`)
    }
    await page.locator('.fg-chart__curve:visible').first().waitFor({ timeout: 5000 })

    await openCard(page, 'T3 cards answered')
    assert.match(await explorer(page).innerText(), /6 answered cards and 5 permission decisions on 1 of 3 measured days/u)
    const requests = await evidenceRows(page, 'T3 requests by source')
    assert.deepEqual(await cellsOf(requests.first()), ['Dec 8', 'dev', '3', '1', '0', '0', '2', '4', '1'])
    assert.equal(await requests.count(), 5)
    assert.match(await requests.nth(1).innerText(), /Windows/u)
    assert.match(await requests.nth(2).innerText(), /Unavailable/u)
    assert.match(await explorer(page).innerText(), /1 unavailable, 1 machine report without T3/u)
    await showView(page, 'Chart')
    // Day 1 is read, day 3's T3 reading is unavailable, and day 8 measured zero.
    const requested = new Map((await plottedRows(page, 'T3 requests per day')).map(([day, ...values]) => [day, values]))
    assert.deepEqual([requested.get('Dec 8'), requested.get('Dec 6'), requested.get('Dec 1')], [['6', '5'], ['\u2013', '\u2013'], ['0', '0']])

    await openCard(page, 'Prompts to handoff')
    assert.match(await card(page, 'Prompts to handoff').innerText(), /3\.0/u)
    await explorer(page).locator('.analytics-facts > div').filter({ hasText: /^Sessions3$/u }).waitFor()
    assert.deepEqual(await cellsOf((await evidenceRows(page, 'First ready handoffs')).first()), ['Dec 8', 'dev', '2', '4', '1'])

    await openCard(page, 'Rounds per PR')
    assert.match(await card(page, 'Rounds per PR').innerText(), /4\.0/u)
    await explorer(page).getByText('4 reviewer passes across 1 PR.').waitFor()
    // All four rounds are on the PR's last review day. The days without one are gaps, not zeroes.
    const perPr = new Map((await plottedRows(page, 'Rounds per PR, by last review day')).map(([day, value]) => [day, value]))
    assert.deepEqual([perPr.get('Dec 8'), perPr.get('Dec 6'), perPr.get('Dec 1')], ['4.0', '\u2013', '\u2013'])
    assert.deepEqual(await machineRows(page), ['All machines 4.0', 'dev 4.0', 'solo · No PR reviews —'])
    assert.deepEqual(await cellsOf((await evidenceRows(page, 'Rounds and guidance findings by machine')).filter({ hasText: 'dev' }).first()), ['Dec 8', 'dev', '4', '1', '2'])
    await showView(page, 'Rounds per PR')
    // The machine filter applies here too.
    await explorer(page).getByRole('button', { name: /^solo/u }).press('Enter')
    await explorer(page).getByText('No review rounds named a PR in this period.').waitFor()
    await explorer(page).getByRole('button', { name: /^All machines/u }).press('Enter')
    await explorer(page).getByRole('link', { name: 'See what later rounds found' }).waitFor()
    await explorer(page).getByRole('button', { name: 'Guidance findings' }).press('Enter')
    await explorer(page).getByRole('heading', { name: 'Findings on guidance topics per day', level: 3 }).waitFor()

    await openCard(page, 'No follow-up')
    await showView(page, 'Launches')
    assert.deepEqual((await plottedRows(page, 'Sub-agent launches per day')).at(-1), ['Dec 8', '0', '1', '1'])

    await openCard(page, 'New tokens')
    await explorer(page).getByText('Cache reads, not counted').waitFor()
    // Day 1 is the only day both machines reported since the second one started, so day 8 still plots
    // and a day the first machine missed is a gap.
    const spent = new Map((await plottedRows(page, 'New tokens per day')).map(([day, ...values]) => [day, values]))
    assert.deepEqual([spent.get('Dec 8'), spent.get('Dec 7')], [['209K', '50K', '259K'], ['\u2013', '\u2013', '\u2013']])

    await explorer(page).getByRole('button', { name: 'Models' }).press('Enter')
    await explorer(page).getByRole('list', { name: 'By model' }).getByText('claude-sonnet-5-5').waitFor()
    await checkSelection(page)
    await selectPeriod(page, 90)
    await openCard(page, 'Corrections per 100')
    await checkCorrectionsChart(page)
    await selectPeriod(page, 28)
    assert.deepEqual(await repeatedTickLabels(page), [])
    // Positive control: a chart over several days names its first, middle and last day.
    assert.ok(await page.evaluate(() => [...document.querySelectorAll('figure')].some((figure) =>
      new Set([...figure.querySelectorAll('.fg-chart__periods span')].map(({ textContent }) => textContent)).size === 3)))
    await checkCoverageTable(page)

    // On a phone the panel is below the cards, so a press moves there and a link leads back.
    if (page.viewportSize().width < 640) {
      await card(page, 'Prompts to handoff').click()
      await page.waitForFunction(() => document.activeElement?.id === 'explorer' && document.activeElement.getBoundingClientRect().top < 100)
      await explorer(page).getByRole('button', { name: 'Back to cards' }).click()
      assert.match(await page.evaluate(() => document.activeElement.textContent), /^Prompts to handoff/u)
    }

    const gaps = page.getByRole('button', { name: /days with missing reports$/u })
    await gaps.press('Enter')
    const sheet = page.getByRole('dialog')
    assert.match(await sheet.innerText(), /Dec 7\s+dev/u)
    await page.keyboard.press('Escape')
    await sheet.waitFor({ state: 'hidden' })
    assert.ok(await gaps.evaluate((element) => element === document.activeElement))
    await page.getByRole('region', { name: 'Machine coverage' }).getByRole('button', { name: 'dev', exact: true }).press('Enter')
    await sheet.getByRole('heading', { name: 'dev', level: 2 }).waitFor()
    assert.match(await sheet.innerText(), /3 of 8 expected days reported[\s\S]*6\.64\.0[\s\S]*Dec 7, Dec 5/u)
    const ownRounds = sheet.locator('.analytics-list > div').filter({ hasText: 'Rounds per PR' })
    assert.match(await ownRounds.innerText(), /4\.0/u)
    // The figure leads, so it keeps the text colour and not the muted one.
    assert.equal(...await ownRounds.locator('strong').evaluate((value) => [value, value.closest('dialog')].map((element) => getComputedStyle(element).color)))
    await sheet.getByRole('button', { name: 'Show only this machine' }).press('Enter')
    await sheet.waitFor({ state: 'hidden' })
    await page.waitForFunction(() => document.activeElement?.id === 'explorer')
    assert.match(new URL(page.url()).hash, /machine=dev$/u)
    await explorer(page).getByRole('button', { name: /^All machines/u }).press('Enter')

    for (const [label, text] of [['New tokens', /Tokens per PR and per sub-agent task are unknown/u], ['Rounds per PR', /Guidance cost is unknown/u]]) {
      await openCard(page, label)
      assert.match(await readNote(page, `About ${label}`), text)
    }
    assert.doesNotMatch(await page.locator('main').textContent(), /cutover/iu)
    // Definitions, tables and records each have a place of their own.
    assert.equal(await page.locator('main details').count(), 0)
    await openCard(page, 'Corrections per 100')
  },
  Machines: async ({ page }) => {
    // The page title names the comparison, so nothing under it says so again.
    assert.deepEqual(await page.locator('main :is(h1, h2, h3)').allTextContents(), ['Machines', 'New tokens per turn'])
    assert.equal(await page.getByLabel('Model', { exact: true }).inputValue(), 'claude.claude-opus-5-5')
  },
  'Review loops': async ({ page }) => {
    const tiles = page.getByRole('group', { name: 'Review loops' })
    const tile = (label) => tiles.locator('.fg-stat-card').filter({ hasText: label })
    // Without a complete period before, a card is its label, number and trend.
    assert.match(await tile('New blockers').innerText(), /^New blockers\s+3\s*$/u)
    assert.match(await tile('Went to arbiter').innerText(), /^Went to arbiter\s+100%\s*$/u)
    await page.getByText('1 loop in this period.').waitFor()
    await page.getByText(/^Rounds 1 and 2 found 100% of the blockers\./u).waitFor()
    const models = page.getByRole('region', { name: 'Loops by model' }).getByRole('table')
    await page.getByText('1 of 1 loop went to an arbiter.').waitFor()
    assert.deepEqual(await models.getByRole('row').nth(1).locator('th, td').allTextContents(), ['claude-opus-5-6', 'gpt-6.2-sol', '1 of 1', '2.0'])
    await page.getByRole('button', { name: 'Reviewer', exact: true }).press('Enter')
    await models.getByRole('columnheader', { name: 'Implementer' }).waitFor({ state: 'detached' })
    assert.deepEqual(await models.getByRole('row').nth(1).locator('th, td').allTextContents(), ['gpt-6.2-sol', '1 of 1', '2.0'])
    assert.match(await readNote(page, 'About these models'), /A loop counts once\./u)
    const outcomes = page.getByRole('region', { name: 'Reviews and decisions by round' }).getByRole('table')
    const cells = (label) => outcomes.getByRole('row').filter({ hasText: label }).getByRole('cell').allTextContents()
    assert.deepEqual(await cells('Decisions recorded'), ['0 of 1', '1 of 1'])
    assert.deepEqual(await cells('Reviews'), ['2', '1'])
    assert.deepEqual(await cells('Regressions'), ['—', '1'])
    assert.deepEqual(await cells('Accepted'), ['—', '0'])
    assert.equal(await page.getByText(/Stop after round 2/u).count(), 0)
    // The table by day has what the cards show under a pointer. This loop has a round on each of three days.
    await page.getByRole('button', { name: 'Day', exact: true }).press('Enter')
    const daily = page.getByRole('region', { name: 'Daily counts' }).getByRole('table')
    const shown = await daily.getByRole('row').filter({ hasText: '1 of 1' }).getByRole('cell').allTextContents()
    await page.getByRole('button', { name: 'Round', exact: true }).press('Enter')
    assert.deepEqual(shown, Array(3).fill(['1', '1', '1', '1 of 1']).flat())
    assert.match(await readNote(page, 'About these decisions'), /include timeouts and retries/u)
    await page.locator('.fg-chart__bar rect').first().waitFor({ timeout: 5000 })
    await page.getByRole('button', { name: 'Review panels' }).press('Enter')
    await page.getByRole('heading', { name: 'New findings per panel round' }).waitFor()
    // Only loops record decisions, models and arbiters.
    assert.deepEqual(await page.getByRole('region', { name: 'Reviews and decisions by round' }).locator('tbody th').allTextContents(), ['Reviews'])
    assert.equal(await page.getByRole('region', { name: 'Loops by model' }).count(), 0)
    await page.goBack()
    await outcomes.waitFor()
    assert.deepEqual(await repeatedTickLabels(page), [])
  },
  Log: async ({ page, selector }) => {
    const activity = page.getByRole('region', { name: 'Recent activity' }).getByRole('table')
    await activity.getByRole('cell', { name: '3 prompts, 150K tokens' }).waitFor()
    await activity.getByRole('cell', { name: 'Implementation, no follow-up' }).first().waitFor()
    await selector.selectOption('review-round')
    await activity.getByRole('cell', { name: 'Review round', exact: true }).first().waitFor()
    assert.equal(await activity.getByRole('cell', { name: 'Session', exact: true }).count(), 0)
    await checkLogPanel(page, activity)
    await selector.selectOption('all')
    assert.ok(await activity.locator('tbody tr').count() <= 25)
  },
  Reports: async ({ page }) => {
    await page.getByRole('article').getByText('dev', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Copy report text' }).click()
    await page.getByRole('status').getByText('Copied report text.').waitFor()
    assert.match(await page.evaluate(() => navigator.clipboard.readText()), /dev\n.*typed prompts/u)
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Download JSON' }).click()
    assert.match((await download).suggestedFilename(), /^workflow-analytics-\d{4}-W\d{2}\.json$/u)
  },
  'Field Guide': async ({ page }) => {
    // This hub has no Memories page, so there is nothing to switch to.
    assert.match(await page.getByRole('link', { name: 'Field Guide', exact: true }).getAttribute('href'), /^\/field-guide/u)
    assert.equal(await page.getByRole('navigation', { name: 'Field Guide', exact: true }).count(), 0)
    const daily = page.getByRole('region', { name: 'Daily counts', exact: true }).locator('tbody tr')
    const inPanel = () => page.evaluate(() => document.activeElement?.id === 'trend')
    await page.getByText('No complete days to plot in this period.').waitFor()
    // An exception opens its evidence and moves there.
    await page.getByRole('button', { name: 'Stale counts on 1 of 2 machines' }).press('Enter')
    await page.getByRole('cell', { name: '42', exact: true }).waitFor()
    assert.ok(await inPanel())
    await page.goBack()
    await page.getByRole('button', { name: /partial day/u }).press('Enter')
    await daily.first().waitFor()
    assert.ok(await inPanel())
    assert.deepEqual(await cellsOf(daily.nth(1)), ['Dec 7', 'Missing', '—', '—', '—', '—'])
    assert.deepEqual(await cellsOf(daily.first()), ['Dec 8', 'Partial · missing solo', '14', '12', '1', '2'])
    assert.match(await readNote(page, 'About these counts'), /does not grade your writing/u)
    assert.equal(await page.getByText(/vs prior/u).count(), 0)
    await card(page, 'Misses').press('Enter')
    // On a phone the press moves to the panel on the next frame.
    await page.evaluate(() => new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)) }))
    const longer = page.getByRole('link', { name: '14 days', exact: true })
    await longer.focus()
    await Promise.all([page.waitForURL('**/field-guide?days=14#metric=misses'), page.keyboard.press('Enter')])
    assert.equal(await longer.getAttribute('aria-current'), 'page')
    assert.equal(await card(page, 'Misses').getAttribute('aria-pressed'), 'true')
    await showView(page, 'Counts')
    assert.equal(await daily.count(), 14)
    await selectPeriod(page, 7)
    assert.equal(await daily.count(), 7)
    await showView(page, 'Weeks')
    await page.getByRole('region', { name: 'Captures and misses by week' }).getByRole('table').waitFor()
  },
}

const checkAnalytics = async ({ browser, url, width, scheme }) => {
  const context = await browser.newContext({ viewport: { width, height: 850 }, colorScheme: scheme, permissions: ['clipboard-read', 'clipboard-write'] })
  const page = await context.newPage()
  page.setDefaultTimeout(5000)
  const errors = []
  const requests = []
  page.on('console', (entry) => { if (entry.type() === 'error') errors.push(entry.text()) })
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('request', (request) => requests.push(request.resourceType()))
  await page.addInitScript(recordPolicyViolations)
  try {
    for (const [name, path] of Object.entries(pages)) {
      const response = await page.goto(`${url}${path}`)
      assert.equal(response.status(), 200)
      assert.equal((await response.allHeaders())['content-security-policy'], csp)
      await page.getByRole('heading', { name, level: 1, exact: true }).waitFor({ timeout: 5000 })
      assert.equal(await page.getByRole('link', { name, exact: true }).getAttribute('aria-current'), 'page')
      await page.keyboard.press('Tab')
      assert.equal(await page.evaluate(() => document.activeElement?.textContent?.trim()), 'Skip to content')
      const selector = selectors[name] && page.getByLabel(selectors[name], { exact: true })
      if (selector) {
        // The library's select shows focus with its edge, not a ring.
        const edge = () => selector.evaluate((element) => getComputedStyle(element).borderColor)
        const rest = await edge()
        await selector.focus()
        assert.notEqual(await edge(), rest)
      }
      const periods = page.getByRole('navigation', { name: 'Date range' })
      assert.equal(await periods.getByRole('link').count(), 5)
      for (const days of [14, name === 'Field Guide' ? 7 : 28]) {
        await selectPeriod(page, days)
        assert.equal(await page.getByRole('link', { name: 'Overview', exact: true }).getAttribute('href'), '/overview?days=' + days)
        assert.match(await page.locator('main').innerText(), /Page updated/u)
      }
      await pageChecks[name]({ page, selector })
      await page.evaluate(() => document.fonts.ready.then(() => undefined))
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
      if (width === 375) {
        await page.evaluate(() => document.documentElement.style.setProperty('font-size', '200%', 'important'))
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375, `${name} at 200% text`)
        await page.evaluate(() => document.documentElement.style.removeProperty('font-size'))
      }
      if (capture) await page.screenshot({ path: join(capture, `${path.slice(1)}-${width}-${scheme}.png`), fullPage: true })
      const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
      assert.deepEqual(axe.violations.map(({ id, nodes }) => [id, nodes.map(({ target }) => target)]), [], name)
      assert.deepEqual(await repeatedLandmarks(page), [], name)
      assert.deepEqual(await page.evaluate(() => window.policyViolations), [], name)
    }
    assert.deepEqual(errors, [])
    assert.equal(requests.includes('fetch') || requests.includes('xhr'), false)
    console.log(JSON.stringify({ width, scheme, pages: Object.keys(pages), wcagViolations: 0, cspViolations: 0 }))
  } finally {
    await context.close()
  }
}

const comparisonDay = (date) => ({
  kind: 'day', date, collectorRelease: '6.117.2', interactiveSessions: 1, eligibleSessions: 1,
  typedPrompts: 2, eligiblePrompts: 2, scheduledRuns: 0, excluded: { opening: 0, 'outside-sources': 0 },
})
// Four models: 10K tokens a day on each machine this week, and 5K in the week before.
const comparisonSessions = ({ date, offset, machine }) => {
  const size = offset > 7 ? 1 : 2
  const models = [['claude-opus-5-5', 2000], ['claude-sonnet-5-5', 1500], ['claude-haiku-5-5', 1000], ['gpt-6.2-sol', 500]]
    .map(([model, input]) => ({ model, input: input * size, output: 0, cacheRead: 0, cacheWrite: 0 }))
  return [{
    kind: 'session', date, host: 'claude', session: `k:${(machine === 'dev' ? '1' : '2').repeat(64)}`, sessionKind: 'interactive', source: 'personal', typedPrompts: 2, turns: 2,
    tools: { file: 0, shell: 0, search: 0, delegation: 0, connector: 0, other: 0 }, wallMinutes: 1, transcriptRows: 1, models,
  }]
}

// Two machines report every night, including one measured zero. The current
// week has 6 × 2 × 12 scores, the prior week 7 × 2 × 8.
const seedComparison = (stateDir) => {
  const db = new DatabaseSync(join(stateDir, 'hub.db'))
  try {
    for (const machine of ['dev', 'solo']) {
      for (let offset = 1; offset <= 14; offset++) {
        const date = dateBefore({ date: localDate(Date.now()), days: offset })
        const scoredPrompts = offset === 3 ? 0 : offset > 7 ? 8 : 12
        const day = scoredPrompts ? { ...fieldGuideCounts, scoredPrompts, eligiblePrompts: 12 + offset % 4 } : {
          ...fieldGuideCounts, eligiblePrompts: 0, scoredPrompts: 0, corrections: 0, captures: 0,
          misses: { shown: 0, notShown: 0, unknown: 0 },
        }
        storeFieldGuide({ db, machine, text: serializeFieldGuideDay({ date, day, sync: null }) })
        storeIngest({ db, machine, now: Date.now(), text: serializeEnvelope({ date, rows: [comparisonDay(date), ...comparisonSessions({ date, offset, machine })] }) })
      }
    }
  } finally {
    db.close()
  }
}

const comparison = (page) => page.locator('.analytics-row').getByRole('heading', { name: / vs prior /u })

// Two complete weeks compare. A rate whose earlier week is the baseline does not, and neither does a range with gaps before it.
const checkOverviewComparison = async ({ page, url }) => {
  const previous = (days) => explorer(page).locator('.analytics-facts > div').filter({ hasText: `Previous ${days} days` }).locator('dd')
  await page.goto(`${url}/overview?days=7#metric=tokens&view=models`)
  assert.equal(await card(page, 'New tokens').locator('.fg-stat-card__value').textContent(), '140K')
  // More tokens is neither good nor bad.
  await card(page, 'New tokens').getByText(/^vs prior 7d$/u).waitFor({ timeout: 5000 })
  assert.match(await card(page, 'New tokens').locator('.fg-change[data-tone="neutral"]').innerText(), /^up\s*100%$/u)
  assert.equal(await previous(7).textContent(), '70K')
  // Under a pointer, every card reads the same day.
  await card(page, 'New tokens').locator('.fg-sparkline svg').scrollIntoViewIfNeeded()
  const trend = await card(page, 'New tokens').locator('.fg-sparkline svg').boundingBox()
  await page.mouse.move(trend.x + trend.width - 2, trend.y + trend.height / 2)
  const readouts = page.locator('.analytics-cards .fg-stat-card__readout')
  await readouts.first().waitFor({ timeout: 5000 })
  assert.equal(await card(page, 'New tokens').locator('.fg-stat-card__read').textContent(), '20K')
  assert.equal(await readouts.count(), await page.locator('.analytics-cards .fg-sparkline').count())
  assert.equal(new Set(await page.locator('.analytics-cards .fg-stat-card__date').allTextContents()).size, 1)
  await page.keyboard.press('Escape')
  await readouts.first().waitFor({ state: 'detached', timeout: 5000 })
  // The change and its period share one line in a card of a small phone and of a narrow desktop window.
  const wide = page.viewportSize()
  for (const width of [360, 1040]) {
    await page.setViewportSize({ width, height: 800 })
    const lines = await page.locator('.analytics-cards .fg-stat-card__context').evaluateAll((found) => found.map((line) => ({ text: line.innerText, fits: [line, line.lastElementChild].every((part) => part.scrollWidth <= part.clientWidth || getComputedStyle(part).display === 'inline'), height: line.offsetHeight })))
    assert.ok(lines.length > 1)
    assert.ok(lines.every(({ fits, height }) => fits && height < 30), JSON.stringify(lines))
  }
  await page.setViewportSize(wide)
  // The chart draws two models and groups the rest. The list names every one.
  assert.deepEqual((await plottedRows(page, 'New tokens by model')).at(-1).slice(1), ['8K', '6K', '6K', '20K'])
  assert.deepEqual(await explorer(page).getByRole('list', { name: 'By model' }).getByRole('listitem').allTextContents(), ['claude-opus-5-5 56K', 'claude-sonnet-5-5 42K', 'claude-haiku-5-5 28K', 'gpt-6.2-sol 14K'])
  await page.getByRole('heading', { name: 'New tokens vs prior 7 days' }).waitFor()
  assert.deepEqual((await plottedRows(page, 'New tokens vs prior 7 days')).map((row) => row.slice(1)), Array(7).fill(['20K', '10K']))
  // One machine's sheet has the same change beside its count.
  await page.locator('th[scope=row]').getByRole('button').first().click()
  const sheet = page.getByRole('dialog')
  const tokens = sheet.locator('.analytics-list > div').filter({ hasText: 'New tokens' })
  assert.match(await tokens.locator('.fg-change').innerText(), /^up\s*[\d.]+%$/u)
  await tokens.getByText(/^vs prior 7d$/u).waitFor({ timeout: 5000 })
  await page.keyboard.press('Escape')
  await sheet.waitFor({ state: 'detached' })
  await openCard(page, 'Corrections per 100')
  // Corrections cannot cross the baseline, so the card keeps a comparison that can be made.
  await page.getByRole('heading', { name: 'New tokens vs prior 7 days' }).waitFor()
  assert.equal(await previous(7).textContent(), 'Not compared, it includes the baseline')
  await selectPeriod(page, 14)
  await openCard(page, 'New tokens')
  assert.equal(await previous(14).textContent(), 'Not compared, a machine joined later')
  await selectPeriod(page, 180)
  assert.equal(await previous(180).textContent(), 'Not kept')
  assert.equal(await comparison(page).count(), 0)
  await selectPeriod(page, 7)
  await openCard(page, 'Corrections per 100')
  await page.getByRole('button', { name: 'Explore', exact: true }).press('Enter')
  await explorer(page).getByRole('list', { name: 'By model' }).waitFor()
  await page.waitForFunction(() => document.activeElement?.id === 'explorer', undefined, { timeout: 5000 })
}

const checkComparison = async ({ browser, url, stateDir }) => {
  seedComparison(stateDir)
  for (const colorScheme of ['light', 'dark']) {
    const page = await browser.newPage({ colorScheme, viewport: { width: 1200, height: 900 } })
    try {
      await page.goto(`${url}/field-guide`)
      await card(page, 'Checked prompts').getByText(/^vs prior 7d$/u).waitFor({ timeout: 5000 })
      assert.match(await card(page, 'Checked prompts').locator('.fg-change').innerText(), /^up\s*29%$/u)
      // The share that a card leaves out is in the page's status.
      await page.getByText(/^\d+% of \d+ eligible prompts checked\. Compared with/u).waitFor({ timeout: 5000 })
      const tile = card(page, 'Checked prompts')
      assert.equal(await tile.locator('.fg-stat-card__value').textContent(), '144')
      await showView(page, 'Counts')
      const table = (name) => page.getByRole('region', { name, exact: true }).locator('tbody tr')
      await table('Previous period').first().waitFor()
      assert.deepEqual(await table('Previous period').locator('td:nth-child(4)').allTextContents(), Array(7).fill('16'))
      assert.deepEqual(await cellsOf(table('Daily counts').nth(2)), ['Dec 6', 'Complete', '0', '0', '0', '0'])
      await showView(page, 'Chart')
      await card(page, 'Captures').press('Enter')
      // The measured zero is a value, not a gap.
      assert.deepEqual((await plottedRows(page, 'Captures per day')).at(4), ['Dec 6', '0'])
      await tile.press('Enter')
      await page.getByRole('link', { name: '7 days', exact: true }).focus()
      await page.evaluate(() => document.fonts.ready.then(() => undefined))
      if (capture) await page.screenshot({ path: join(capture, `comparison-${colorScheme}.png`), fullPage: true })
      await selectPeriod(page, 14)
      assert.equal(await page.getByText(/vs prior/u).count(), 0)
      assert.equal(await tile.locator('.fg-stat-card__value').textContent(), '256')
      await checkOverviewComparison({ page, url })
      if (capture) await page.screenshot({ path: join(capture, `overview-comparison-${colorScheme}.png`), fullPage: true })
    } finally {
      await page.close()
    }
  }
}

// One of two machines did not report Dec 7. A bar from the other alone would read as a drop, so the day
// is a gap in every bar chart, and the chart says why.
const checkIncompleteDays = async ({ browser, url, stateDir }) => {
  const db = new DatabaseSync(join(stateDir, 'hub.db'))
  db.prepare('DELETE FROM ingest_ledger WHERE machine = ? AND date = ?').run('solo', dateBefore({ date: localDate(Date.now()), days: 2 }))
  db.close()
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } })
  page.setDefaultTimeout(5000)
  try {
    for (const view of ['metric=tokens', 'metric=tokens&view=models', 'metric=follow-ups&view=launches']) {
      await page.goto('about:blank')
      await page.goto(`${url}/overview?days=7#${view}`)
      const figure = explorer(page).locator('figure')
      await figure.locator('.fg-chart__bar rect').first().waitFor()
      const readout = figure.getByRole('status')
      const barsOn = async (day) => {
        for (let step = 0; step < 7 && !(await readout.textContent()).startsWith(`${day}:`); step++) await page.keyboard.press('ArrowRight')
        assert.ok((await readout.textContent()).startsWith(`${day}:`), `${view}: the readout reaches ${day}`)
        const column = await figure.locator('rect.fg-chart__cursor').boundingBox()
        const centres = await figure.locator('.fg-chart__bar rect').evaluateAll((bars) => bars.map((bar) => bar.getBoundingClientRect()).map(({ x, width }) => x + width / 2))
        return centres.filter((x) => x > column.x && x < column.x + column.width).length
      }
      await figure.locator('.fg-chart__surface').focus()
      assert.equal(await barsOn('Dec 7'), 0, `${view}: an incomplete day draws no bar`)
      assert.doesNotMatch((await readout.textContent()).replace('Dec 7', ''), /\d[KM]?(?:,|$)/u)
      assert.ok(await barsOn('Dec 8') > 0, `${view}: a complete day draws its bars`)
      await figure.getByText('A gap means a machine did not report that day.').waitFor()
    }
  } finally {
    await page.close()
  }
}

// Two periods compare only when every machine and T3 source was read on every day of both.
const checkComparisonGaps = async ({ browser, url, stateDir }) => {
  const db = new DatabaseSync(join(stateDir, 'hub.db'))
  const dateAt = (offset) => dateBefore({ date: localDate(Date.now()), days: offset })
  const counts = { evals: 0, reviews: 0, access: 0, delivery: 0, other: 1, accepted: 0, declined: 0 }
  const store = ({ machine, offset, t3 = {} }) => storeIngest({ db, machine, now: Date.now(), text: serializeEnvelope({
    date: dateAt(offset), rows: [{ ...comparisonDay(dateAt(offset)), ...t3 }, ...comparisonSessions({ date: dateAt(offset), offset, machine })],
  }) })
  const drop = db.prepare('DELETE FROM ingest_ledger WHERE machine = ? AND date >= ?')
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } })
  page.setDefaultTimeout(5000)
  const open = async (hash) => {
    await page.goto('about:blank')
    await page.goto(`${url}/overview?days=7${hash}`)
    await page.getByRole('heading', { name: 'Overview', level: 1 }).waitFor()
  }
  const context = (label) => card(page, label).innerText()
  try {
    // One of two machines missed Dec 7. The total does not compare, and the chart leaves that day out.
    await open('#metric=tokens')
    assert.doesNotMatch(await context('New tokens'), /vs prior/u)
    const compared = new Map((await plottedRows(page, 'New tokens vs prior 7 days')).map(([day, ...values]) => [day, values]))
    assert.deepEqual([compared.get('Dec 7'), compared.get('Dec 8')], [['\u2013', '10K'], ['20K', '10K']])

    // A known machine that sent nothing in either week is missing, not absent.
    drop.run('solo', dateAt(14))
    store({ machine: 'solo', offset: 20 })
    await open('#metric=tokens')
    assert.doesNotMatch(await context('New tokens'), /vs prior/u)
    // Nothing compares, so there is no card for it, and the other two share the row.
    assert.equal(await comparison(page).count(), 0)
    const row = await page.locator('.analytics-row').evaluate((element) => ({ end: element.getBoundingClientRect().right, cards: [...element.children].map((child) => child.getBoundingClientRect().right) }))
    assert.equal(row.cards.length, 2)
    assert.ok(Math.abs(row.end - row.cards[1]) < 1, JSON.stringify(row))
    // Its own figures are missing too, and not zero.
    await explorer(page).getByRole('button', { name: /^solo/u }).press('Enter')
    await explorer(page).getByText('This machine sent no reports for these dates.').waitFor()
    assert.equal(await explorer(page).locator('.analytics-facts').count(), 0)

    // Windows readings that start on the last day of the week before would look like a rise.
    for (let offset = 1; offset <= 14; offset++) for (const machine of ['dev', 'solo']) store({ machine, offset, t3: { t3: counts, ...(offset <= 8 ? { t3Windows: counts } : {}) } })
    await open('#metric=requests')
    assert.match(await context('T3 cards answered'), /28/u)
    assert.doesNotMatch(await context('T3 cards answered'), /vs prior/u)
    for (let offset = 9; offset <= 14; offset++) for (const machine of ['dev', 'solo']) store({ machine, offset, t3: { t3: counts, t3Windows: counts } })
    await open('#metric=requests')
    assert.match(await context('T3 cards answered'), /Same as prior 7d/u)
    // A machine that first reports after these dates is not missing from them.
    store({ machine: 'late', offset: 0, t3: { t3: counts, t3Windows: counts } })
    await open('#metric=tokens')
    assert.match(await context('New tokens'), /vs prior 7d/u)

    // One that joined three days ago is missing only from its first report on. Totals still do not compare.
    for (const offset of [3, 2, 1]) store({ machine: 'late', offset })
    await open('#metric=tokens')
    assert.doesNotMatch(await context('New tokens'), /vs prior/u)
    await explorer(page).getByText('Not compared, a machine joined later').waitFor()
    await page.getByText(/ late joined partway, so earlier days leave it out\.$/u).waitFor()
    const days = async () => new Map((await plottedRows(page, 'New tokens vs prior 7 days')).map(([day, ...values]) => [day, values]))
    const joined = await days()
    assert.deepEqual([joined.get('Dec 5'), joined.get('Dec 7')], [['20K', '10K'], ['30K', '10K']])
    // On its own it missed nothing either, until an earlier report leaves real gaps after it.
    await open('#metric=tokens&machine=late')
    await explorer(page).getByText('Not compared, a machine joined later').waitFor()
    // A day in the week before that lines up with a missing one compares nothing.
    store({ machine: 'late', offset: 14 })
    await open('#metric=tokens&machine=late')
    await explorer(page).getByText('Not compared, reports are missing').waitFor()
    assert.equal(await comparison(page).count(), 0)
    store({ machine: 'late', offset: 8 })
    await open('#metric=tokens&machine=late')
    await explorer(page).getByText('Not compared, reports are missing').waitFor()
    await page.getByRole('heading', { name: 'New tokens vs prior 7 days, late' }).waitFor()
    assert.equal(await page.getByText(/joined partway/u).count(), 0)
    db.prepare('DELETE FROM ingest_ledger WHERE machine = ? AND date IN (?, ?, ?)').run('late', dateAt(2), dateAt(8), dateAt(14))
    await open('#metric=tokens')
    assert.deepEqual((await days()).get('Dec 7'), ['\u2013', '10K'])
    drop.run('late', dateAt(3))

    // A machine can send its reports without Field Guide counts.
    db.exec("DELETE FROM integration_field_guide WHERE machine = 'solo'")
    await open('#metric=corrections&machine=solo')
    await explorer(page).getByText('This machine has not sent Field Guide counts.').waitFor()
    // Each kind of missing figure says why, and fits a small phone.
    await page.setViewportSize({ width: 320, height: 700 })
    const quiet = { ...fieldGuideCounts, corrections: 0, captures: 0, misses: { shown: 0, notShown: 0, unknown: 0 } }
    for (const [reason, offset, day] of [['Not collected here'], ['No counts', 20, quiet], ['No eligible prompts', 1, { ...quiet, eligiblePrompts: 0, scoredPrompts: 0 }], ['Not scored yet', 1, { ...quiet, scoredPrompts: 0 }], ['Too few checked', 1, { ...quiet, scoredPrompts: 3 }]]) {
      if (day) storeFieldGuide({ db, machine: 'solo', text: serializeFieldGuideDay({ date: dateAt(offset), day, sync: null }) })
      await open('#metric=corrections')
      const line = explorer(page).getByRole('list', { name: 'By machine' }).getByRole('listitem').filter({ hasText: 'solo' })
      assert.equal(await line.textContent(), `solo · ${reason} —`)
      assert.ok(await line.evaluate((element) => element.offsetHeight < 50 && document.documentElement.scrollWidth === 320), reason)
    }
    await page.setViewportSize({ width: 1200, height: 900 })
    db.exec("DELETE FROM integration_field_guide WHERE machine = 'solo'")

    // A result for every machine clears the machine filter.
    store({ machine: 'dev', offset: 2, t3: { t3: null, t3Windows: counts } })
    await open('#metric=tokens&machine=solo')
    const everyone = explorer(page).getByRole('button', { name: /^All machines/u })
    assert.equal(await everyone.getAttribute('aria-pressed'), 'false')
    await page.getByRole('button', { name: '1 T3 reading unavailable' }).press('Enter')
    await explorer(page).getByText('Unavailable', { exact: true }).waitFor()
    assert.equal(await everyone.getAttribute('aria-pressed'), 'true')
    await open('#metric=requests&machine=solo')
    await page.getByRole('button', { name: 'Explore', exact: true }).press('Enter')
    await explorer(page).getByRole('list', { name: 'By model' }).waitFor()
    assert.equal(await everyone.getAttribute('aria-pressed'), 'true')

    // A fragment that names no selection opens the first card, as a reload of it does.
    await page.evaluate(() => { window.location.hash = '#nothing' })
    await explorer(page).getByRole('heading', { name: 'Corrections per 100', level: 2 }).waitFor()

    // The last batch takes its button away, and focus moves to the rows it added.
    await page.goto(`${url}/log?days=28`)
    const more = page.getByRole('button', { name: /^Show \d+ more$/u })
    await more.waitFor()
    while (await more.count()) {
      await more.press('Enter')
      await page.waitForFunction(() => document.activeElement?.id.startsWith('entry-'))
    }

    // With no report at all, the gaps can still be opened, and nothing offers a panel that is not there.
    for (const machine of ['dev', 'solo']) drop.run(machine, dateAt(7))
    db.exec('DELETE FROM integration_field_guide')
    await open('')
    await page.getByText('No collection reports for these dates.').waitFor()
    await page.getByRole('button', { name: '7 days with missing reports' }).press('Enter')
    assert.equal(await page.getByRole('list', { name: 'Days with missing reports' }).getByRole('listitem').count(), 7)
    await page.keyboard.press('Escape')
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
    await page.getByRole('region', { name: 'Machine coverage', exact: true }).getByRole('button', { name: 'solo', exact: true }).press('Enter')
    await page.getByRole('dialog').getByRole('heading', { name: 'solo' }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Show only this machine' }).count(), 0)
  } finally {
    db.close()
    await page.close()
  }
}

const outcomes = ({ results, ...counts }) => ({
  results, unknown: 0, harmless: 0, turnErrors: 0, abortedTurns: 0, ...counts, errors: { command: 0, file: 0, mcp: 0, denied: 0, other: 0, ...counts.errors },
  ...(counts.causes && { causes: { ...Object.fromEntries(setupCauses.map((cause) => [cause, 0])), ...counts.causes } }),
})
/** One session: 60 turns and 120K new tokens. Its 7 tool calls are never the denominator. */
const comparedSession = ({ date, id, host = 'claude', model = 'claude-opus-5-5', reliability }) => ({
  kind: 'session', date, host, session: key(id), sessionKind: 'interactive', source: 'personal', typedPrompts: 2, turns: 60,
  tools: { file: 0, shell: 7, search: 0, delegation: 0, connector: 0, other: 0 }, wallMinutes: 1, transcriptRows: 1,
  models: model ? [{ model, input: 120_000, output: 0, cacheRead: 0, cacheWrite: 0 }] : [], ...(reliability && { reliability: outcomes(reliability) }),
})
// The laptop counted results on one of its two days, and one of its sessions has no token record. The desktop measured zero errors, the tablet has too few
// results, the workshop has no counts yet, and the attic last reported before this week.
const seedMachineCompare = (db) => {
  for (const table of ['ingest_ledger', 'ingest_metrics', 'ingest_machines', 'integration_field_guide']) db.exec(`DELETE FROM ${table}`)
  const store = (machine, offset, sessions) => {
    const date = dateBefore({ date: localDate(Date.now()), days: offset })
    storeIngest({ db, machine, now: Date.now(), text: serializeEnvelope({ date, rows: [comparisonDay(date), ...sessions.map((session, index) => comparedSession({ date, id: String(index + 1), ...session }))] }) })
  }
  const codex = { host: 'codex', model: 'gpt-6.2-sol' }
  store('laptop', 2, [{}])
  store('laptop', 1, [{ reliability: { results: 200, unknown: 6, harmless: 20, errors: { command: 5, denied: 3 } } }, { ...codex, reliability: { results: 400, errors: { command: 100 } } }, { model: null, reliability: { results: 300 } }])
  store('desktop', 1, [{ reliability: { results: 1000 } }])
  store('tablet', 1, [{ reliability: { results: 40, errors: { file: 20 } } }])
  store('workshop', 1, [{}])
  store('attic', 9, [{}])
}

const checkMachineCompare = async ({ browser, url, stateDir }) => {
  const db = new DatabaseSync(join(stateDir, 'hub.db'))
  seedMachineCompare(db)
  try {
    for (const [width, colorScheme] of [[1200, 'light'], [1200, 'dark'], [375, 'light'], [320, 'dark']]) {
      const context = await browser.newContext({ colorScheme, viewport: { width, height: 850 } })
      const page = await context.newPage()
      page.setDefaultTimeout(5000)
      const card = page.locator('.fg-card')
      const list = (name) => card.getByRole('list', { name, exact: true }).getByRole('listitem').allTextContents()
      const rows = async (name) => Object.fromEntries((await card.getByRole('region', { name, exact: true }).locator('tbody tr').evaluateAll((found) => found.map((row) => [...row.children].map(({ textContent }) => textContent)))).map(([label, ...cells]) => [label, cells]))
      const model = card.getByLabel('Model', { exact: true })
      // Overview has one way there, and an old link to a comparison on it still opens it.
      await page.goto(`${url}/overview?days=7#compare=codex`)
      await page.getByRole('heading', { name: 'Overview', level: 1 }).waitFor()
      assert.equal(await page.getByLabel('Model', { exact: true }).count(), 0)
      await explorer(page).getByRole('link', { name: 'Compare', exact: true }).press('Enter')
      await page.waitForURL('**/machines?days=7')
      await card.waitFor()
      // The machines keep one order, whatever their figures, and each missing figure says why.
      assert.equal(await model.inputValue(), 'claude.claude-opus-5-5')
      assert.deepEqual(await list('Errors per 100 tool results'), ['attic · No reports —', 'desktop · 1,000 results 0', 'laptop · 200 results 4.0', 'tablet · Only 40 results —', 'workshop · No counts yet —'])
      assert.deepEqual(await list('New tokens per tool result'), ['attic · No reports —', 'desktop · 1,000 results 120', 'laptop · 200 results 600', 'tablet · Only 40 results —', 'workshop · No counts yet —'])
      assert.deepEqual(await list('New tokens per turn'), ['attic · No reports —', ...['desktop · 60', 'laptop · 120', 'tablet · 60', 'workshop · 60'].map((label) => `${label} turns 2K`)])
      await card.getByText('Results counted on 1 of 2 days on laptop. The other days are missing, not zero.').waitFor()
      await card.getByText('Every number below is for claude-opus-5-5, on each machine.', { exact: true }).waitFor()
      const kinds = await rows('By kind, per 100 results')
      assert.deepEqual([kinds.Command, kinds.Refused, kinds['Harmless, not an error'], kinds['Unknown, not an error']], [['0', '2.5'], ['0', '1.5'], ['0', '10.0'], ['0', '3.0']])
      const note = await readNote(page, 'About these figures')
      for (const text of [/a gap shows a difference and not its cause/u, /compare machines within one of them only/u, /several models is under Several models/u, /copied transcript can count its tokens twice/u]) assert.match(note, text)
      // Both views fit the page and pass the accessibility rules.
      const checkView = async () => {
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
        const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
        assert.deepEqual(axe.violations.map(({ id, nodes }) => [id, nodes.map(({ target }) => target)]), [])
        assert.deepEqual(await repeatedLandmarks(page), [])
      }

      await card.getByRole('button', { name: 'Counts', exact: true }).press('Enter')
      const counts = await rows('Counts by machine')
      assert.deepEqual([counts.Errors, counts['Tool results'], counts['Counted days, any model']], [['—', '0', '8', '20', '—'], ['—', '1,000', '200', '40', '—'], ['—', '1 of 1', '1 of 2', '1 of 1', '0 of 1']])
      await checkView()
      if (capture) await card.screenshot({ path: join(capture, `machines-counts-${width}-${colorScheme}.png`) })
      // No token record is a dash. The session's turns and results still count.
      await model.selectOption('claude.unknown')
      const silent = await rows('Counts by machine')
      assert.deepEqual(['New tokens', 'New tokens, counted days', 'Turns', 'Tool results'].map((name) => silent[name][2]), ['—', '—', '60', '300'])
      await page.goBack()
      await page.waitForFunction(() => document.querySelector('main select')?.value === 'claude.claude-opus-5-5')
      await card.getByRole('button', { name: 'Rates', exact: true }).press('Enter')
      if (capture) await card.screenshot({ path: join(capture, `machines-${width}-${colorScheme}.png`) })
      await checkView()

      // Another host is another comparison. The choice is in the address beside the panel's own, and Back undoes it.
      await model.selectOption('codex')
      assert.deepEqual((await list('Errors per 100 tool results')).slice(1, 3), ['desktop · No Codex sessions —', 'laptop · 400 results 25.0'])
      await card.getByText('Every number below is for all Codex models together, and machines can use different ones.', { exact: true }).waitFor()
      assert.equal(new URL(page.url()).hash, '#compare=codex')
      await selectPeriod(page, 14)
      assert.equal(await model.inputValue(), 'codex')
      await page.goBack()
      await page.goBack()
      await page.waitForFunction(() => document.querySelector('main select')?.value === 'claude.claude-opus-5-5')
      await context.close()
    }
    // A period with reports and no sessions is not a comparison of zeroes.
    for (const { machine, date } of db.prepare('SELECT machine, date FROM ingest_ledger').all()) storeIngest({ db, machine, now: Date.now(), text: serializeEnvelope({ date, rows: [comparisonDay(date)] }) })
    const page = await browser.newPage()
    await page.goto(`${url}/machines?days=7`)
    await page.getByText('No sessions in this period.', { exact: true }).waitFor({ timeout: 5000 })
    assert.equal(await page.getByLabel('Model', { exact: true }).count(), 0)
    await page.close()
  } finally {
    db.close()
  }
}

/** Before any machine counts results. The automatic reviewer ran on the most machines, and with the most turns and tokens. */
const seedUncounted = (db) => {
  for (const table of ['ingest_ledger', 'ingest_metrics', 'ingest_machines', 'integration_field_guide']) db.exec(`DELETE FROM ${table}`)
  const store = (machine, sessions) => {
    const date = dateBefore({ date: localDate(Date.now()), days: 1 })
    storeIngest({ db, machine, now: Date.now(), text: serializeEnvelope({ date, rows: [comparisonDay(date), ...sessions.map(([model, tokens, reliability], index) => {
      const session = comparedSession({ date, id: String(index + 1), host: /^claude/u.test(model) ? 'claude' : 'codex', model, reliability })
      return { ...session, models: [{ ...session.models[0], input: tokens }] }
    })] }) })
  }
  const reviewer = ['codex-auto-review', 900_000]
  store('desktop', [['claude-opus-5-5', 300_000], ['claude-haiku-5-5', 5_000], reviewer])
  store('laptop', [['claude-opus-5-5', 200_000], ['claude-haiku-5-5', 5_000], ['claude-sonnet-5-5', 700_000], ['gpt-6.3-astra', 9_000], reviewer])
  store('tablet', [['claude-haiku-5-5', 5_000], reviewer])
  store('workshop', [reviewer])
  return () => store('workshop', [[...reviewer, { results: 400 }]])
}

const checkUncounted = async ({ browser, url, stateDir }) => {
  const db = new DatabaseSync(join(stateDir, 'hub.db'))
  const start = seedUncounted(db)
  const read = async (page) => {
    await page.goto(`${url}/machines?days=7`)
    await page.getByLabel('Model', { exact: true }).waitFor()
    return page.locator('.fg-card').getByRole('list')
  }
  try {
    for (const [width, colorScheme] of [[1200, 'light'], [1200, 'dark'], [375, 'light'], [375, 'dark'], [320, 'light']]) {
      const context = await browser.newContext({ colorScheme, viewport: { width, height: 850 } })
      const page = await context.newPage()
      page.setDefaultTimeout(5000)
      const lists = await read(page)
      const model = page.getByLabel('Model', { exact: true })
      assert.equal(await model.inputValue(), 'claude.claude-opus-5-5')
      assert.deepEqual(await model.locator('option').allTextContents(), ['All Claude models', 'claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-5-5', 'All Codex models', 'codex-auto-review', 'gpt-6.3-astra'])
      // The figures that exist lead, and one line stands for those that do not.
      assert.equal(await lists.count(), 1)
      assert.deepEqual(await page.getByRole('list', { name: 'New tokens per turn' }).getByRole('listitem').allTextContents(), ['desktop · 60 turns 5K', 'laptop · 60 turns 3.3K', 'tablet · No sessions on this model alone —', 'workshop · No sessions on this model alone —'])
      await page.getByText('No machine has counts of tool results for these dates. A machine’s errors and tokens per result appear after 100 counted results.', { exact: true }).waitFor()
      assert.equal(await page.getByText('No counts yet').count(), 0)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
      const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
      assert.deepEqual(axe.violations.map(({ id, nodes }) => [id, nodes.map(({ target }) => target)]), [])
      if (capture) await page.screenshot({ path: join(capture, `uncounted-${width}-${colorScheme}.png`), fullPage: true })
      await page.getByRole('button', { name: 'Counts', exact: true }).press('Enter')
      assert.deepEqual(await page.getByRole('region', { name: 'Counts by machine' }).locator('tbody th').allTextContents(), ['New tokens', 'Turns', 'Counted days, any model'])
      await context.close()
    }
    // Counting has started, for another choice. On that one, each machine has its own reason again.
    start()
    const page = await browser.newPage()
    page.setDefaultTimeout(5000)
    const lists = await read(page)
    await page.getByText(/^Machines have started to count tool results, but none has counts for this choice in these dates\./u).waitFor()
    await page.getByLabel('Model', { exact: true }).selectOption('codex.codex-auto-review')
    assert.equal(await lists.count(), 4)
    // Counts from before setup causes are unknown, and the page says so.
    assert.equal((await page.getByRole('list', { name: 'Setup errors per 1,000 tool results' }).getByRole('listitem').allTextContents()).at(-1), 'workshop · No causes yet —')
    assert.deepEqual(await page.getByRole('list', { name: 'Errors per 100 tool results' }).getByRole('listitem').allTextContents(), ['desktop · No counts yet —', 'laptop · No counts yet —', 'tablet · No counts yet —', 'workshop · 400 results 0'])
    await page.close()
  } finally {
    db.close()
  }
}

/** One machine fails far more on its setup, two are close, one has too few results, and one has not sent causes yet. */
const seedSetupErrors = (db) => {
  for (const table of ['ingest_ledger', 'ingest_metrics', 'ingest_machines', 'integration_field_guide']) db.exec(`DELETE FROM ${table}`)
  const date = dateBefore({ date: localDate(Date.now()), days: 1 })
  for (const [machine, reliability] of Object.entries({
    desktop: { results: 8600, errors: { command: 430, file: 40 }, causes: { shell: 44, program: 12, readonly: 4, permission: 3 } },
    laptop: { results: 7200, errors: { command: 250, file: 38 }, causes: { program: 3, access: 2, shell: 1 } },
    workshop: { results: 3100, errors: { command: 110, file: 18 }, causes: { program: 6, storage: 2, browser: 1 } },
    tablet: { results: 400, errors: { command: 12 }, causes: { program: 1 } },
    attic: { results: 5000, errors: { command: 210 } },
  })) storeIngest({ db, machine, now: Date.now(), text: serializeEnvelope({ date, rows: [comparisonDay(date), comparedSession({ date, id: '1', reliability })] }) })
}

const checkSetupErrors = async ({ browser, url, stateDir }) => {
  const db = new DatabaseSync(join(stateDir, 'hub.db'))
  seedSetupErrors(db)
  db.close()
  const check = async ({ width, colorScheme }) => {
    const context = await browser.newContext({ colorScheme, viewport: { width, height: 850 } })
    const page = await context.newPage()
    page.setDefaultTimeout(5000)
    await page.goto(`${url}/machines?days=7`)
    await page.getByText('Setup errors per 1,000 results: fewest on laptop (0.8), most on desktop (7.3, mostly shell syntax).', { exact: true }).waitFor()
    await page.getByText('All errors per 100: fewest on laptop (4.0), most on desktop (5.5).', { exact: true }).waitFor()
    assert.deepEqual(await page.getByRole('list', { name: 'Setup errors per 1,000 tool results' }).getByRole('listitem').allTextContents(),
      ['attic · No causes yet —', 'desktop · 8,600 results 7.3', 'laptop · 7,200 results 0.8', 'tablet · Only 400 results —', 'workshop · 3,100 results 2.9'])
    // A table with many machines scrolls in its own box. It must not push the lists beside it out of the card.
    assert.deepEqual(await page.locator('.fg-card').evaluate((card) => [...card.querySelectorAll('li')].filter((row) => row.getBoundingClientRect().right > card.getBoundingClientRect().right).map(({ textContent }) => textContent)), [])
    if (capture) await page.screenshot({ path: join(capture, `setup-${width}-${colorScheme}.png`), fullPage: true })
    await page.getByRole('button', { name: 'Counts', exact: true }).press('Enter')
    const causes = await page.getByRole('region', { name: 'Setup errors by cause' }).locator('tbody tr').evaluateAll((rows) => rows.map((row) => [...row.children].map(({ textContent }) => textContent)))
    assert.deepEqual([causes.length, causes[0]], [7, ['Shell syntax', '—', '44', '1', '0', '0']])
    if (capture) await page.screenshot({ path: join(capture, `setup-counts-${width}-${colorScheme}.png`), fullPage: true })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
    const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
    assert.deepEqual(violations.map(({ id, nodes }) => [id, nodes.map(({ target }) => target)]), [])
    assert.deepEqual(await repeatedLandmarks(page), [])
    await context.close()
  }
  for (const [width, colorScheme] of [[1200, 'light'], [1200, 'dark'], [375, 'light'], [375, 'dark'], [320, 'light']]) await check({ width, colorScheme })
}

/** Seven models, a delegate session of three, a machine that ran nothing, and one that last reported before this week. */
const seedTokenFlow = (db) => {
  for (const table of ['ingest_ledger', 'ingest_metrics', 'ingest_machines', 'integration_field_guide']) db.exec(`DELETE FROM ${table}`)
  const used = (tokens) => Object.entries(tokens).map(([model, thousands]) => ({ model, input: thousands * 1000, output: 0, cacheRead: 9_000_000, cacheWrite: 0 }))
  const store = (machine, offset, sessions) => {
    const date = dateBefore({ date: localDate(Date.now()), days: offset })
    storeIngest({ db, machine, now: Date.now(), text: serializeEnvelope({ date, rows: [comparisonDay(date), ...sessions.map(({ tokens, sessionKind = 'interactive', ...session }, index) => ({ ...comparedSession({ date, id: String(index + 1), ...session }), sessionKind, models: used(tokens) }))] }) })
  }
  store('laptop', 1, [
    { tokens: { 'claude-opus-5-5': 1200 } },
    { tokens: { 'claude-sonnet-5-5': 600, 'claude-haiku-5-5': 300, 'claude-opus-5-6': 200 }, sessionKind: 'delegate' },
  ])
  store('laptop', 2, [{ host: 'codex', tokens: { 'gpt-6.3-astra': 400, 'gpt-6.2-sol': 100, 'gpt-6.2-luna': 40 } }])
  store('desktop', 1, [{ tokens: { 'claude-opus-5-5': 500 } }, { tokens: { 'claude-haiku-5-5': 60 }, sessionKind: 'agent-launched' }])
  store('spare', 1, [])
  store('attic', 9, [{ tokens: { 'claude-opus-5-5': 700 } }])
}

const checkTokenFlow = async ({ browser, url, stateDir }) => {
  const db = new DatabaseSync(join(stateDir, 'hub.db'))
  try {
    seedTokenFlow(db)
  } finally {
    db.close()
  }
  for (const [width, colorScheme] of [[1200, 'light'], [1200, 'dark'], [375, 'light'], [375, 'dark'], [320, 'light']]) {
    const context = await browser.newContext({ colorScheme, viewport: { width, height: 850 } })
    const page = await context.newPage()
    page.setDefaultTimeout(5000)
    await page.addInitScript(recordPolicyViolations)
    await page.goto(`${url}/overview?days=7`)
    await openCard(page, 'New tokens')
    assert.match(await card(page, 'New tokens').innerText(), /3\.4M/u)
    await showView(page, 'Flow')
    const flow = explorer(page).getByRole('figure', { name: 'Where new tokens went' })
    const labelsOf = async (figure) => {
      // The drawing follows its first measured width.
      await figure.locator('.fg-flow__label').first().waitFor()
      return figure.locator('.fg-flow__label').allTextContents()
    }
    assert.deepEqual(await labelsOf(flow), ['attic No data', 'desktop 560K', 'laptop 2.8M', 'spare 0', 'opus-5-5 1.7M', 'sonnet-5-5 600K', 'gpt-6.3-astra 400K', 'haiku-5-5 360K', 'opus-5-6 200K', 'Other (2) 140K', 'Main agent 2.2M', 'Sub-agents 1.2M'])
    // No name is cut, at any width.
    assert.deepEqual(await flow.locator('.fg-flow__label span').evaluateAll((names) => names.filter((name) => name.scrollWidth > name.clientWidth).map(({ textContent }) => textContent)), [])
    await flow.getByText('Other is the 2 smallest models. Counts lists every model.').waitFor()
    // Tab reaches the drawing once, the arrow keys follow a link, and Escape puts its value away.
    await flow.getByRole('application').focus()
    const said = flow.getByRole('status')
    assert.equal(await said.textContent(), 'Machine attic: no data')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowRight')
    assert.equal(await said.textContent(), 'desktop to opus-5-5: 500K, 89% of desktop')
    await page.keyboard.press('Escape')
    assert.equal(await said.textContent(), '')
    const passes = async () => {
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
      const cut = await explorer(page).evaluate((panel) => [...panel.querySelectorAll('.fg-segmented__item')].filter((item) => item.getBoundingClientRect().right > panel.getBoundingClientRect().right || item.scrollWidth > item.clientWidth).map(({ textContent }) => textContent))
      assert.deepEqual(cut, [])
      const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
      assert.deepEqual(axe.violations.map(({ id, nodes }) => [id, nodes.map(({ target }) => target)]), [])
      assert.deepEqual(await repeatedLandmarks(page), [])
      assert.deepEqual(await page.evaluate(() => window.policyViolations), [])
    }
    await passes()
    if (capture) await explorer(page).screenshot({ path: join(capture, `flow-${width}-${colorScheme}.png`) })

    // The chart's own table has the drawn links, and Counts has every model.
    await flow.getByRole('button', { name: 'View data' }).press('Enter')
    const data = await flow.locator('tbody tr').evaluateAll((rows) => rows.map((row) => [...row.children].map(({ textContent }) => textContent).join(' ')))
    for (const row of ['laptop Other (2) 140K', 'spare opus-5-5 0', 'All Sub-agents 1.2M']) assert.ok(data.includes(row), `${row} is not in ${data.join(', ')}`)
    const split = await evidenceRows(page, 'Tokens by machine and model')
    assert.deepEqual(await split.evaluateAll((rows) => rows.map((row) => [...row.children].map(({ textContent }) => textContent).join(' '))), [
      'attic No reports — — —', 'desktop claude-opus-5-5 500K 0 500K', 'desktop claude-haiku-5-5 0 60K 60K',
      'laptop claude-opus-5-5 1.2M 0 1.2M', 'laptop claude-sonnet-5-5 0 600K 600K', 'laptop gpt-6.3-astra 400K 0 400K', 'laptop claude-haiku-5-5 0 300K 300K',
      'laptop claude-opus-5-6 0 200K 200K', 'laptop gpt-6.2-sol 100K 0 100K', 'laptop gpt-6.2-luna 40K 0 40K', 'spare No sessions 0 0 0',
    ])
    await passes()
    if (capture) await explorer(page).screenshot({ path: join(capture, `flow-counts-${width}-${colorScheme}.png`) })
    // One machine's flow is that machine's own.
    await showView(page, 'Flow')
    await explorer(page).getByRole('button', { name: /^desktop/u }).press('Enter')
    assert.deepEqual(await labelsOf(explorer(page).getByRole('figure', { name: 'Where new tokens went, desktop' })), ['desktop 560K', 'opus-5-5 500K', 'haiku-5-5 60K', 'Main agent 500K', 'Sub-agents 60K'])

    await context.close()
  }
}

let stateDir
let browser
try {
  const hub = await ready()
  stateDir = hub.stateDir
  if (capture) mkdirSync(capture, { recursive: true })
  browser = await chromium.launch()
  await checkFieldGuideAbsent({ browser, url: hub.url })
  await seedFieldGuide({ url: hub.url, offsets: [42, 41] })
  await checkOldFieldGuideOnly({ browser, url: hub.url })
  await seedAnalytics(hub.url)
  seedOneWeekMachine(hub.stateDir)
  await seedFieldGuide({ url: hub.url })
  seedSoloFieldGuide(hub.stateDir)
  // Each pass only reads the hub, in its own browser context.
  const { url } = hub
  await Promise.all([
    ...[[1200, 'light'], [1200, 'dark'], [390, 'light'], [390, 'dark'], [375, 'light']]
      .map(([width, scheme]) => checkAnalytics({ browser, url, width, scheme })),
    checkMemories({ browser }),
  ])
  await checkComparison({ browser, url: hub.url, stateDir })
  await checkIncompleteDays({ browser, url, stateDir })
  await checkComparisonGaps({ browser, url, stateDir })
  await checkMachineCompare({ browser, url, stateDir })
  await checkUncounted({ browser, url, stateDir })
  await checkSetupErrors({ browser, url, stateDir })
  await checkTokenFlow({ browser, url, stateDir })
} finally {
  await browser?.close()
  child.kill()
  await exit
  if (stateDir) rmSync(stateDir, { recursive: true, force: true })
}
