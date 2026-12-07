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
import { storeIngest } from '../../plugins/workflow-analytics/scripts/hub-analytics.mjs'
import { DatabaseSync } from 'node:sqlite'

const repo = fileURLToPath(new URL('../../', import.meta.url))
const scripts = join(repo, 'plugins/workflow-analytics/scripts')
const assets = fileURLToPath(new URL('dist/', import.meta.url))
const { ANALYTICS_CAPTURE_DIR: capture } = process.env
const csp = "default-src 'none'; script-src 'self'; style-src 'self'; style-src-attr 'none'; img-src 'self'; font-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

const child = spawn(process.execPath, [
  join(scripts, 'workflow-analytics-hub.mjs'), 'serve', '--dev', '--ui-dir', assets,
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

const seedAnalytics = async (url) => {
  for (const offset of [8, 3, 1]) {
    const date = dateBefore({ date: localDate(Date.now()), days: offset })
    const body = serializeEnvelope({ date, rows: [
      { kind: 'day', date, interactiveSessions: 1, eligibleSessions: 1, typedPrompts: offset + 4, eligiblePrompts: offset + 2,
        scheduledRuns: 0, excluded: { opening: 0, 'outside-sources': 0 },
        collectorRelease: '6.64.0' },
      { kind: 'session', date, host: 'claude', session: key('a'), sessionKind: 'interactive', source: 'work',
        typedPrompts: offset + 2, turns: 2, tools: { file: 0, shell: 0, search: 0, delegation: 0, connector: 0, other: 0 },
        wallMinutes: 4, transcriptRows: 5, models: [{ model: 'claude-sonnet-5-5', input: 120000, output: 30000, cacheRead: 100000, cacheWrite: 0 }] },
      { kind: 'review-round', date, host: 'claude', session: key('a'), id: key('b'), reviewKind: 'review-loop',
        run: key('c'), round: offset === 1 ? 2 : 1, pr: key('d'),
        findings: { blocker: 1, should: 1, nit: 0 }, newFindings: { blocker: 1, should: 1 },
        preventable: { 'docs-drift': 1, 'pr-claims': 0, 'viewport-a11y': 0, 'tests-without-fix': 0 }, verdict: 'changes' },
      { kind: 'delegate', date, host: 'claude', session: key('a'), id: key('e'), task: key('f'),
        role: 'implementation', group: 'work', provider: 'codex', native: false, remote: false, restart: false },
    ] })
    const result = await fetch(`${url}/ingest/v1/push`, { method: 'POST', headers: { 'content-type': 'application/json' }, body })
    assert.equal(result.status, 200, await result.text())
  }
}

// A second machine with one day of rows: its own token chart, and the trend charts filtered to it,
// each have a single week. The dev hub labels every push `dev`, so it is written to the database.
const seedOneWeekMachine = (stateDir) => {
  const date = localDate(Date.now())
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

// Week labels drawn at more than one place in the same chart, such as W49W49 for a single week.
const repeatedWeekLabels = (page) => page.evaluate(() => [...document.querySelectorAll('figure')].flatMap((figure) => {
  const places = new Map()
  for (const label of figure.querySelectorAll('.recharts-cartesian-axis-tick-label')) {
    if (!/^W\d{2}$/u.test(label.textContent)) continue
    places.set(label.textContent, new Set([...(places.get(label.textContent) ?? []), Math.round(label.getBoundingClientRect().x)]))
  }
  return [...places].filter(([, at]) => at.size > 1).map(([week]) => `${figure.querySelector('h2, h3')?.textContent}: ${week}`)
}))

// The machines table fits the viewport, and each Last push time stays on one line.
const checkMachinesTable = async (page) => {
  const table = page.getByRole('region', { name: /^Machines in W\d{2}$/u }).getByRole('table')
  const fit = await table.evaluate((element) => ({ scroll: element.parentElement.scrollWidth, client: element.parentElement.clientWidth }))
  assert.ok(fit.scroll <= fit.client, `the machines table is ${fit.scroll}px wide in ${fit.client}px`)
  const lines = await table.locator('time').evaluateAll((times) => times.map((time) => time.getClientRects().length))
  assert.ok(lines.length > 0 && lines.every((count) => count === 1), `Last push wraps: ${lines}`)
}

const seedFieldGuide = async (url) => {
  const counts = { eligiblePrompts: 6, scoredPrompts: 5, corrections: 2, captures: 1, misses: { shown: 1, notShown: 1, unknown: 0 }, store: { active: 9, candidate: 1, standing: 1, suppressed: 0 } }
  for (const offset of [8, 1]) {
    const date = dateBefore({ date: localDate(Date.now()), days: offset })
    const sync = offset === 1 ? { at: new Date().toISOString(), revision: 42, current: true, projects: true } : null
    const result = await fetch(`${url}/ingest/v1/integrations/field-guide`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ date, day: counts, sync }),
    })
    assert.equal(result.status, 200, await result.text())
  }
}

// Before any machine sends Field Guide rows, no page links to the section and it answers one sentence.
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

const pages = { Overview: '/overview', Log: '/log', Reports: '/reports', 'Field Guide': '/field-guide' }
const selectors = { Overview: 'Source', Log: 'Show', Reports: 'Week' }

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
      if (name === 'Overview') {
        await page.locator('.recharts-line-curve').first().waitFor({ timeout: 5000 })
        await page.locator('.recharts-bar-rectangle path').first().waitFor({ timeout: 5000 })
        await page.getByRole('columnheader', { name: 'Reviewed PRs' }).waitFor()
        assert.deepEqual(await repeatedWeekLabels(page), [])
        // Positive control: a chart over several weeks names its first and last week.
        assert.ok(await page.evaluate(() => [...document.querySelectorAll('figure')].some((figure) =>
          new Set([...figure.querySelectorAll('.recharts-cartesian-axis-tick-label')].map(({ textContent }) => textContent).filter((text) => /^W\d{2}$/u.test(text))).size === 2)))
        await checkMachinesTable(page)
        const machine = page.getByLabel('Machine', { exact: true })
        await machine.selectOption('solo')
        await page.locator('.recharts-line-curve, .recharts-line-dot, .ui-dot').first().waitFor()
        assert.deepEqual(await repeatedWeekLabels(page), [])
        await machine.selectOption('')
        await selector.press('End')
        await selector.press('Enter')
        assert.equal(await selector.inputValue(), 'work')
        await page.locator('summary').first().focus()
        await page.keyboard.press('Enter')
        assert.equal(await page.locator('details[open]').count(), 1)
      }
      if (name === 'Log') {
        const activity = page.getByRole('region', { name: 'Recent activity' }).getByRole('table')
        await activity.getByText('Counts only').first().waitFor()
        await selector.selectOption('review-round')
        await activity.getByRole('cell', { name: 'Review round', exact: true }).first().waitFor()
        assert.equal(await activity.getByRole('cell', { name: 'Session', exact: true }).count(), 0)
        await selector.selectOption('all')
      }
      if (name === 'Reports') {
        await page.getByRole('article').getByText('dev', { exact: true }).waitFor()
        await page.getByRole('button', { name: 'Copy report text' }).click()
        await page.getByRole('status').getByText('Copied report text.').waitFor()
        assert.match(await page.evaluate(() => navigator.clipboard.readText()), /dev\n.*typed prompts/u)
        const download = page.waitForEvent('download')
        await page.getByRole('button', { name: 'Download JSON' }).click()
        assert.match((await download).suggestedFilename(), /^workflow-analytics-\d{4}-W\d{2}\.json$/u)
      }
      if (name === 'Field Guide') {
        await page.getByRole('cell', { name: '42', exact: true }).waitFor()
        await page.getByRole('region', { name: 'Captures and misses by week' }).getByRole('table').waitFor()
      }
      await page.evaluate(() => document.fonts.ready.then(() => undefined))
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
      if (capture) await page.screenshot({ path: join(capture, `${path.slice(1)}-${width}-${scheme}.png`), fullPage: true })
      const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
      assert.deepEqual(axe.violations.map(({ id, nodes }) => [id, nodes.map(({ target }) => target)]), [], name)
      assert.deepEqual(await page.evaluate(() => window.policyViolations), [], name)
    }
    assert.deepEqual(errors, [])
    assert.equal(requests.includes('fetch') || requests.includes('xhr'), false)
    console.log(JSON.stringify({ width, scheme, pages: Object.keys(pages), wcagViolations: 0, cspViolations: 0 }))
  } finally {
    await context.close()
  }
}

let stateDir
let browser
try {
  const hub = await ready()
  stateDir = hub.stateDir
  if (capture) mkdirSync(capture, { recursive: true })
  await seedAnalytics(hub.url)
  seedOneWeekMachine(hub.stateDir)
  browser = await chromium.launch()
  await checkFieldGuideAbsent({ browser, url: hub.url })
  await seedFieldGuide(hub.url)
  for (const [width, scheme] of [[1200, 'light'], [1200, 'dark'], [390, 'light'], [390, 'dark']]) {
    await checkAnalytics({ browser, url: hub.url, width, scheme })
  }
} finally {
  await browser?.close()
  child.kill()
  await exit
  if (stateDir) rmSync(stateDir, { recursive: true, force: true })
}
