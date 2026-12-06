import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import AxeBuilder from '@axe-core/playwright'
import { chromium } from 'playwright'
import { confirmFromPrompt } from '../../plugins/field-guide/skills/field-guide/scripts/field-guide.mjs'

const repo = fileURLToPath(new URL('../../', import.meta.url))
const scripts = join(repo, 'plugins/field-guide/skills/field-guide/scripts')
const assets = fileURLToPath(new URL('dist/', import.meta.url))
const scratch = mkdtempSync(join(tmpdir(), 'fg-memory-browser-'))
const { FG_HUB_CAPTURE_DIR: capture } = process.env
const env = { ...process.env, XDG_CONFIG_HOME: join(scratch, 'config') }
const csp = "default-src 'none'; script-src 'self'; style-src 'self'; style-src-attr 'none'; img-src 'self'; font-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

const child = spawn(process.execPath, [
  join(scripts, 'field-guide-hub.mjs'), 'serve', '--dev', '--ui-dir', assets,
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

const cli = ({ guideRoot, args }) => promisify(execFile)(process.execPath, [
  join(scripts, 'field-guide.mjs'), ...args, '--guide-root', guideRoot,
], { env })
const importState = ({ guideRoot, active = [], retired = [] }) => {
  const file = join(scratch, 'input.json')
  writeFileSync(file, JSON.stringify({ schemaVersion: 2, active, retired }))
  return cli({ guideRoot, args: ['import', '--repo-root', repo, '--input', file] })
}
const sync = (guideRoot) => cli({ guideRoot, args: ['sync'] })
const makeRecord = (subjectKey, learning) => ({ subjectKey, learning, linkedSubjects: [], confidence: 'high', examples: [] })
const readRecords = (guideRoot) => JSON.parse(readFileSync(join(guideRoot, 'memory.json'), 'utf8')).guidance

const seed = async (url) => {
  const [first, second] = ['a', 'b'].map((name) => join(scratch, `guide-${name}`))
  for (const guideRoot of [first, second]) {
    await cli({ guideRoot, args: ['init', '--repo-root', repo] })
    writeFileSync(join(guideRoot, 'hub.json'), JSON.stringify({ url }))
  }
  const records = [
    makeRecord('verification', 'Run the focused test before the full suite.'),
    makeRecord('handoff', 'Include the exact verification command in the handoff.'),
    makeRecord('branch-cleanup', 'Remove temporary branches after the work is merged.'),
    makeRecord('logging', 'Use the older logging format.'),
  ]
  await importState({ guideRoot: first, active: records })
  await sync(first)
  await sync(second)
  const record = (subject) => readRecords(first).find(({ subjectKey }) => subjectKey === subject)
  for (const subject of ['verification', 'handoff']) {
    const id = record(subject).id.slice('guidance:v1:'.length, 'guidance:v1:'.length + 8)
    const result = confirmFromPrompt({ guideRoot: first, prompt: `confirm fg:${id}`, mainThread: true, host: 'claude' })
    assert.match(result.systemMessage, /^Field Guide confirmed/u)
  }
  await sync(first)
  await sync(second)
  await importState({ guideRoot: second, retired: [{
    fingerprint: record('logging').fingerprint, retirements: [`retirement:v1:${'a'.repeat(64)}`], acknowledged: [],
  }] })
  await sync(second)
  await sync(first)
  for (const guideRoot of [first, second]) {
    assert.equal(readRecords(guideRoot).find(({ subjectKey }) => subjectKey === 'logging').status, 'withdrawn')
  }
}

const recordPolicyViolations = () => {
  const violations = []
  window.addEventListener('securitypolicyviolation', (event) => violations.push(`${event.effectiveDirective} ${event.blockedURI}`))
  window.policyViolations = violations
}

const checkKeyboard = async (page) => {
  const order = []
  for (const label of ['Skip to content', 'Field Guide', 'Memory']) {
    await page.keyboard.press('Tab')
    const focused = page.locator(':focus')
    assert.equal(await focused.textContent(), label)
    assert.equal(await focused.evaluate((element) => getComputedStyle(element).outlineStyle), 'solid', label)
    order.push(label)
  }
  for (const region of await page.locator('.ui-table-scroll[tabindex="0"]').all()) {
    await page.keyboard.press('Tab')
    assert.equal(await region.evaluate((element) => element === document.activeElement), true)
    assert.equal(await region.evaluate((element) => getComputedStyle(element).outlineStyle), 'solid')
    order.push(await region.getAttribute('aria-label'))
  }
  const before = page.url()
  await page.getByRole('link', { name: 'Skip to content' }).focus()
  await page.keyboard.press('Enter')
  assert.equal(await page.evaluate(() => document.activeElement.id), 'main')
  assert.equal(page.url(), before)
  return order
}

const checkView = async ({ browser, url, width, scheme }) => {
  const context = await browser.newContext({ viewport: { width, height: width > 600 ? 900 : 844 }, colorScheme: scheme })
  const page = await context.newPage()
  const errors = []
  const resources = new Set()
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('request', (request) => resources.add(request.resourceType()))
  page.on('requestfailed', (request) => errors.push(request.failure()?.errorText))
  await page.addInitScript(recordPolicyViolations)
  try {
    const response = await page.goto(`${url}/memory`)
    assert.equal(response.status(), 200)
    const headers = await response.allHeaders()
    assert.equal(headers['content-security-policy'], csp)
    assert.equal(headers['cache-control'], 'no-store')
    await page.getByRole('heading', { name: 'Memory', exact: true }).waitFor()
    await page.getByRole('row').filter({ hasText: 'Retired' }).filter({ hasText: 'logging' }).waitFor()
    await page.getByRole('region', { name: 'Confirmations' }).getByText('verification', { exact: true }).waitFor()
    assert.equal(await page.getByText('Use the older logging format.').count(), 0)
    await page.evaluate(() => document.fonts.ready.then(() => undefined))
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
    if (capture && [1200, 390].includes(width)) await page.screenshot({ path: join(capture, `memory-${width}-${scheme}.png`), fullPage: true })
    const keyboard = await checkKeyboard(page)
    // The app has no network data request. Axe runs in its own isolated browser world.
    assert.equal(resources.has('fetch') || resources.has('xhr'), false)
    const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
    assert.deepEqual(axe.violations.map(({ id, nodes }) => [id, nodes.map(({ target }) => target)]), [])
    assert.deepEqual(await page.evaluate(() => window.policyViolations), [])
    assert.deepEqual(errors, [])
    const request = await response.request().allHeaders()
    console.log(JSON.stringify({ width, scheme, keyboard, wcagViolations: 0, cspViolations: 0,
      request: { 'sec-fetch-site': request['sec-fetch-site'] ?? null, origin: request.origin ?? null },
      response: Object.fromEntries(Object.entries(headers).filter(([name]) => name.startsWith('cross-origin-') || ['content-type', 'cache-control', 'referrer-policy', 'x-content-type-options', 'content-security-policy'].includes(name))),
    }))
  } finally {
    await context.close()
  }
}

const checkDataVersion = async ({ browser, url }) => {
  const page = await browser.newPage()
  try {
    await page.route('**/memory', async (route) => {
      const response = await route.fetch()
      const html = await response.text()
      const incompatible = html.replace('"dataVersion":1', '"dataVersion":99')
      assert.notEqual(html, incompatible)
      await route.fulfill({ response, body: incompatible })
    })
    await page.goto(`${url}/memory`)
    await page.getByText('Memory data is unavailable.', { exact: false }).waitFor({ timeout: 5_000 })
    assert.equal(await page.getByRole('table').count(), 0)
  } finally {
    await page.close()
  }
}

let stateDir
let browser
try {
  const hub = await ready()
  stateDir = hub.stateDir
  if (capture) mkdirSync(capture, { recursive: true })
  await seed(hub.url)
  browser = await chromium.launch()
  for (const [width, scheme] of [[1200, 'light'], [390, 'dark'], [375, 'light'], [320, 'dark']]) {
    await checkView({ browser, url: hub.url, width, scheme })
  }
  await checkDataVersion({ browser, url: hub.url })
} finally {
  await browser?.close()
  child.kill()
  await exit
  if (stateDir) rmSync(stateDir, { recursive: true, force: true })
  rmSync(scratch, { recursive: true, force: true })
}
