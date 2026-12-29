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
import { serializeFieldGuideDay } from '../../plugins/workflow-analytics/scripts/field-guide-wire.mjs'
import { storeFieldGuide, storeIngest } from '../../plugins/workflow-analytics/scripts/hub-analytics.mjs'
import { DatabaseSync } from 'node:sqlite'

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
    const review = { kind: 'review-round', date, host: 'claude', session: key('a'), id: key('b'), reviewKind: 'review-loop',
      run: key('c'), round: offset === 1 ? 2 : 1, pr: key('d'),
      findings: { blocker: 1, should: 1, nit: 0 }, newFindings: { blocker: 1, should: 1 },
      preventable: { 'docs-drift': 1, 'pr-claims': 0, 'viewport-a11y': 0, 'tests-without-fix': 0 }, verdict: 'changes' }
    const loop = offset === 8 ? review : { ...review, outcomes: offset === 3 ? null : { accepted: 0, rejected: 0, duplicate: 1, unrelated: 0, regression: 1 } }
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
      ...(offset === 1 ? [{ ...review, id: key('8'), run: key('9'), reviewKind: 'review-panel', round: 1 }] : []),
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

// Category labels drawn at more than one place in the same chart, such as a day named twice. Value
// ticks start with a digit; day and round labels do not.
const repeatedTickLabels = (page) => page.evaluate(() => [...document.querySelectorAll('figure')].flatMap((figure) => {
  const places = new Map()
  for (const label of figure.querySelectorAll('.recharts-cartesian-axis-tick-label')) {
    if (/^\d/u.test(label.textContent)) continue
    places.set(label.textContent, new Set([...(places.get(label.textContent) ?? []), Math.round(label.getBoundingClientRect().x)]))
  }
  return [...places].filter(([, at]) => at.size > 1).map(([text]) => `${figure.querySelector('h2, h3')?.textContent}: ${text}`)
}))

// Landmarks that share a role and a name, so a screen reader lists the same place twice. The tables in
// closed notes count too.
const repeatedLandmarks = async (page) => {
  await page.evaluate(() => { for (const note of document.querySelectorAll('details')) note.open = true })
  const { violations } = await new AxeBuilder({ page }).withRules(['landmark-unique']).analyze()
  return violations.flatMap(({ nodes }) => nodes.map(({ target, any }) => [target, any.map(({ data }) => data?.accessibleText)]))
}

// The corrections chart has its own window: it starts at its first plotted day, even one older
// than the Overview's four weeks, and names each day before the target themes were frozen as the
// baseline.
// The fixed clock puts the plotted days on both sides of the baseline's end.
const checkCorrectionsChart = async (page) => {
  const chart = page.locator('figure').filter({ has: page.getByRole('heading', { name: 'Corrections per 100 scored prompts', level: 3 }) })
  const dates = Array.from({ length: 41 }, (_, index) => dateBefore({ date: localDate(Date.now()), days: 41 - index }))
  assert.ok(dates.some((date) => date < '2026-12-02') && dates.some((date) => date >= '2026-12-02'), `the fixed clock no longer spans the baseline: ${dates}`)
  const days = await page.evaluate((list) => list.map((date) => new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`))), dates)
  assert.deepEqual(await chart.locator('table tbody tr th').allTextContents(), dates.map((date, index) => (date < '2026-12-02' ? `${days[index]} (baseline)` : days[index])))
  await page.getByText(/Days before Dec 2, 2026 are the baseline/u).waitFor({ state: 'attached' })
  // Each point counts its machine's last seven dates, so days 41 and 40 add the quiet days before
  // them and day 1 adds day 6. Day 39 only plots the second machine which reported it.
  // Day 6 stays out because the rolling rate cannot mix baseline and later days.
  const plotted = await chart.locator('table tbody tr').evaluateAll((rows) => rows.map((row) =>
    [...row.querySelectorAll('td')].map(({ textContent }) => textContent).filter((text) => text !== '\u2013').sort()))
  const expected = new Map([[41, ['27.3']], [40, ['21.7']], [39, ['16.7']], [8, ['16.7']], [1, ['20.0']]])
  assert.deepEqual(plotted, dates.map((_, index) => expected.get(41 - index) ?? []))
  // The key line under the chart names the rolling rate and the baseline, as it names a chart's other states.
  assert.match(await chart.locator('.fg-chart__note').textContent(), /^Each point is a 7-day rolling rate\. Baseline: days before Dec 2, 2026, /u)
}

const overviewQuestions = [
  'Where do my tokens go?', 'How much review work was recorded?', 'How often did delegated work avoid follow-up?',
  'How often did I correct the agent?', 'How often do reviews flag guidance topics?', 'How many prompts until the first ready handoff?',
]

// The machines table fits the viewport, and each Last push time stays on one line.
const checkMachinesTable = async (page) => {
  const table = page.getByRole('region', { name: 'Machines', exact: true }).getByRole('table')
  const fit = await table.evaluate((element) => ({ scroll: element.parentElement.scrollWidth, client: element.parentElement.clientWidth }))
  assert.ok(fit.scroll <= fit.client, `the machines table is ${fit.scroll}px wide in ${fit.client}px`)
  const lines = await table.locator('time').evaluateAll((times) => times.map((time) => time.getClientRects().length))
  assert.ok(lines.length > 0 && lines.every((count) => count === 1), `Last push wraps: ${lines}`)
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
  try {
    await page.goto(`${url}/overview?days=90`)
    await page.getByRole('heading', { name: 'How often did I correct the agent?', level: 2 }).waitFor({ timeout: 5000 })
    await page.getByRole('heading', { name: 'Corrections per 100 scored prompts', level: 3 }).waitFor()
    assert.equal(await page.getByRole('heading', { name: 'Where do my tokens go?', level: 2 }).count(), 0)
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

const pages = { Overview: '/overview', 'Review loops': '/review-loops', Log: '/log', Reports: '/reports', 'Field Guide': '/field-guide' }
const selectors = { Log: 'Show', Reports: 'Week' }

// What each page must show, after the checks every page shares. `selector` is the page's filter.
const selectPeriod = async (page, days) => {
  const link = page.getByRole('link', { name: days + ' days', exact: true })
  await Promise.all([page.waitForURL(`**?days=${days}`), link.press('Enter')])
  await page.locator('.analytics-period [aria-current]').waitFor()
  assert.equal(await link.getAttribute('aria-current'), 'page')
}

const pageChecks = {
  Overview: async ({ page }) => {
    for (const question of overviewQuestions) await page.getByRole('heading', { name: question, level: 2, exact: true }).waitFor()
    await page.locator('.recharts-line-curve:visible').first().waitFor({ timeout: 5000 })
    assert.equal(await page.getByText('Do this:', { exact: true }).count(), 0)
    const requests = page.getByRole('region', { name: 'How often did T3 ask for input?' })
    assert.match(await requests.innerText(), /6 answered cards and 5 permission decisions on 1 of 3 measured days/u)
    assert.match(await requests.innerText(), /1 unavailable · 1 machine report without T3/u)
    await requests.getByText('Daily requests').press('Enter')
    const rows = requests.locator('tbody tr')
    assert.deepEqual(await rows.first().locator('th, td').allTextContents(), ['Dec 8', 'dev', '3', '1', '0', '0', '2', '4', '1'])
    assert.equal(await rows.count(), 5)
    assert.match(await rows.nth(1).innerText(), /Windows/u)
    assert.match(await rows.nth(2).innerText(), /Unavailable/u)
    await requests.getByText('Daily requests').press('Enter')
    assert.match(await page.locator('main').innerText(), /3.0 prompts on average across 3 sessions/u)
    await page.getByText('Daily handoffs').press('Enter')
    const handoffs = page.getByRole('region', { name: 'First ready handoffs' }).getByRole('table')
    assert.deepEqual(await handoffs.locator('tbody tr').first().locator('th, td').allTextContents(), ['Dec 8', 'dev', '2', '4', '1'])
    await page.getByText('Daily handoffs').press('Enter')
    await page.getByText(/^Cache reads are left out/u).waitFor()
    await page.getByRole('list', { name: 'Top models by new tokens' }).getByText('claude-sonnet-5-5').waitFor()
    await page.getByRole('heading', { name: 'Corrections per 100 scored prompts', level: 3 }).waitFor()
    await selectPeriod(page, 90)
    await checkCorrectionsChart(page)
    await selectPeriod(page, 28)
    await page.getByRole('heading', { name: 'Where do my tokens go?' }).waitFor()
    assert.deepEqual(await repeatedTickLabels(page), [])
    // Positive control: a chart over several days names its first and last day.
    assert.ok(await page.evaluate(() => [...document.querySelectorAll('figure')].some((figure) =>
      new Set([...figure.querySelectorAll('.recharts-cartesian-axis-tick-label')].map(({ textContent }) => textContent).filter((text) => !/^\d/u.test(text))).size === 2)))
    await checkMachinesTable(page)
    const gaps = page.getByText('Collection gaps', { exact: true })
    await gaps.press('Enter')
    assert.match(await page.locator('.analytics-coverage').innerText(), /Dec 7.*dev/u)
    await gaps.press('Enter')
    const overview = await page.locator('main').textContent()
    assert.doesNotMatch(overview, /cutover/iu)
    assert.match(overview, /Tokens per PR and per sub-agent task are unknown/u)
    assert.match(overview, /Guidance cost is unknown/u)
    // Each method note starts closed and opens from the keyboard.
    assert.equal(await page.locator('details.analytics-how[open]').count(), 0)
    await page.locator('details.analytics-how summary').first().focus()
    assert.equal(await page.locator('details.analytics-how summary').first().evaluate((element) => getComputedStyle(element).outlineStyle), 'solid')
    await page.keyboard.press('Enter')
    assert.equal(await page.locator('details.analytics-how[open]').count(), 1)
  },
  'Review loops': async ({ page }) => {
    await page.getByRole('heading', { name: 'Review loops', level: 2, exact: true }).waitFor()
    await page.getByText(/^Rounds 1 and 2 found 100% of 3 new blockers across 1 run\./u).waitFor()
    await page.getByRole('heading', { name: 'Review panels', exact: true }).waitFor({ timeout: 5000 })
    assert.equal(await page.getByText('Budget hits and arbiter calls are unknown.', { exact: true }).count(), 1)
    assert.equal(await page.getByText('2 of 3 attempts tracked for decisions.', { exact: true }).count(), 1)
    const outcomes = page.getByRole('region', { name: 'Review decisions by round' }).getByRole('table')
    const cells = (label) => outcomes.getByRole('row').filter({ hasText: label }).getByRole('cell').allTextContents()
    assert.deepEqual(await cells('Recorded'), ['0 of 1', '1 of 1'])
    assert.deepEqual(await cells('Regressions'), ['—', '1'])
    assert.deepEqual(await cells('Accepted'), ['—', '0'])
    assert.equal(await page.getByText(/Stop after round 2/u).count(), 0)
    const method = page.locator('details.analytics-how summary').first()
    await method.focus()
    assert.equal(await method.evaluate((element) => getComputedStyle(element).outlineStyle), 'solid')
    await page.keyboard.press('Enter')
    assert.ok(await page.getByText(/including timeouts and retries/u).isVisible())
    await page.keyboard.press('Enter')
    await page.locator('.recharts-bar-rectangle path').first().waitFor({ timeout: 5000 })
    if (page.viewportSize().width === 375) {
      await page.evaluate(() => document.documentElement.style.setProperty('font-size', '200%', 'important'))
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375)
      await page.evaluate(() => document.documentElement.style.removeProperty('font-size'))
    }
    assert.deepEqual(await repeatedTickLabels(page), [])
  },
  Log: async ({ page, selector }) => {
    const activity = page.getByRole('region', { name: 'Recent activity' }).getByRole('table')
    await activity.getByText('Counts only').first().waitFor()
    await selector.selectOption('review-round')
    await activity.getByRole('cell', { name: 'Review round', exact: true }).first().waitFor()
    assert.equal(await activity.getByRole('cell', { name: 'Session', exact: true }).count(), 0)
    await selector.selectOption('all')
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
    await page.getByRole('cell', { name: '42', exact: true }).waitFor()
    assert.match(await page.locator('aside').innerText(), /Stale counts on 1 of 2 machines/u)
    assert.deepEqual(await page.locator('#daily > .analytics-table tbody tr').nth(1).locator('th, td').allTextContents(), ['Dec 7', 'Missing', '—', '—', '—', '—'])
    await page.getByText('No complete days to plot in this period.').waitFor()
    const definition = page.getByText('What do scoring, captures and misses mean?')
    await definition.press('Enter')
    assert.ok(await page.getByText(/does not grade your writing/u).isVisible())
    await definition.press('Enter')
    assert.deepEqual(await page.locator('#daily > .analytics-table tbody tr').first().locator('th, td').allTextContents(), ['Dec 8', 'Partial · missing solo', '14', '12', '1', '2'])
    assert.equal(await page.getByText(/vs prior/u).count(), 0)
    const longer = page.getByRole('link', { name: '14 days', exact: true })
    await longer.focus()
    await Promise.all([page.waitForURL('**/field-guide?days=14'), page.keyboard.press('Enter')])
    assert.equal(await longer.getAttribute('aria-current'), 'page')
    assert.equal(await page.locator('#daily > .analytics-table tbody tr').count(), 14)
    await selectPeriod(page, 7)
    await page.getByRole('link', { name: 'See daily counts' }).press('Enter')
    assert.equal(await page.evaluate(() => document.activeElement.id), 'daily')
    assert.equal(await page.locator('#daily > .analytics-table tbody tr').count(), 7)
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
        await selector.focus()
        assert.equal(await selector.evaluate((element) => getComputedStyle(element).outlineStyle), 'solid')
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
      }
    }
  } finally {
    db.close()
  }
}

const checkComparison = async ({ browser, url, stateDir }) => {
  seedComparison(stateDir)
  for (const colorScheme of ['light', 'dark']) {
    const page = await browser.newPage({ colorScheme, viewport: { width: 1200, height: 900 } })
    try {
      await page.goto(`${url}/field-guide`)
      await page.getByText('+32 vs prior 7 days', { exact: true }).waitFor({ timeout: 5000 })
      const tile = page.getByRole('link', { name: /Scored prompts/u })
      assert.equal(await tile.locator('.fg-stat-tile__value').textContent(), '144')
      await tile.press('Enter')
      assert.equal(await page.evaluate(() => document.activeElement.id), 'daily')
      await page.locator('#daily summary').press('Enter')
      assert.deepEqual(await page.locator('#daily details tbody tr td:nth-child(4)').allTextContents(), Array(7).fill('16'))
      await page.locator('#daily summary').press('Enter')
      await page.getByRole('link', { name: '7 days', exact: true }).focus()
      assert.deepEqual(await page.locator('#daily > .analytics-table tbody tr').nth(2).locator('th, td').allTextContents(), ['Dec 6', 'Complete', '0', '0', '0', '0'])
      await page.evaluate(() => document.fonts.ready.then(() => undefined))
      if (capture) await page.screenshot({ path: join(capture, `comparison-${colorScheme}.png`), fullPage: true })
      await selectPeriod(page, 14)
      assert.equal(await page.getByText(/vs prior/u).count(), 0)
      assert.equal(await tile.locator('.fg-stat-tile__value').textContent(), '256')
    } finally {
      await page.close()
    }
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
  for (const [width, scheme] of [[1200, 'light'], [1200, 'dark'], [390, 'light'], [390, 'dark'], [375, 'light']]) {
    await checkAnalytics({ browser, url: hub.url, width, scheme })
  }
  await checkComparison({ browser, url: hub.url, stateDir })
} finally {
  await browser?.close()
  child.kill()
  await exit
  if (stateDir) rmSync(stateDir, { recursive: true, force: true })
}
