// The Memory page in a browser, on its own dev hub and a scratch guide with synthetic memories.
import './shifted-clock.mjs'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import AxeBuilder from '@axe-core/playwright'

const repo = fileURLToPath(new URL('../../', import.meta.url))
const guideScripts = join(repo, 'plugins/field-guide/skills/field-guide/scripts')
const hubScript = join(repo, 'plugins/workflow-analytics/scripts/workflow-analytics-hub.mjs')
const assets = fileURLToPath(new URL('dist/', import.meta.url))
const { ANALYTICS_CAPTURE_DIR: capture } = process.env

const longText = 'When a change touches a public function, update its documentation in the same commit, and name every caller that must follow, so a reviewer can check each of them without searching.'
const seeds = [
  { subject: 'code-clarity', learning: 'Prefer named constants for thresholds.', shown: 34 },
  { subject: 'code-clarity', learning: 'Name each threshold instead of repeating a number.', shown: 6 },
  { subject: 'code-clarity', learning: longText, shown: 2, examples: [{ kind: 'pattern', language: 'js', code: '/** Starts the job, and retries it until the limit that the caller gave. */\nstart({ retries })' }] },
  { subject: 'commit-style', learning: 'Write commit titles in the imperative.', shown: 21 },
  { subject: 'explanations', learning: 'Lead with the answer, then give the reasons.', shown: 12 },
  { subject: 'explanations', learning: 'Put the number beside the point it qualifies.', shown: 0 },
  { subject: 'testing', learning: 'Give each bug fix a test that fails first.', shown: 9 },
  { repo: 'lantern', subject: 'fixtures', learning: 'Keep fixtures small and synthetic.', shown: 4 },
  { repo: 'lantern', subject: 'routes', learning: 'List every route in one table.', shown: 3 },
  { repo: 'orchard', subject: 'exports', learning: 'Show export times in UTC.', shown: 1 },
  { subject: 'code-clarity', learning: 'Avoid flag arguments in public functions.', candidate: true },
  { subject: 'testing', learning: 'Run the narrowest test before the whole suite.', candidate: true },
  { repo: 'lantern', subject: 'fixtures', learning: 'Name fixtures after the case they cover.', candidate: true },
]

const captureOf = ({ repo: project, subject, learning, candidate, examples }, turn) => ({
  schemaVersion: 1, decision: 'capture', confidence: 'high', scope: project ? 'project' : 'shared', subjectKey: subject, learning, explicitPreference: !candidate, examples,
  evidence: { summary: candidate ? 'A reviewer asked for this once.' : 'The user stated this preference.', pointers: [{ kind: 'conversation', client: 'codex', threadId: 'thread-1', turnId: `turn-${turn}` }] },
})

const createGuide = (root) => {
  const guideRoot = join(root, 'guide')
  const env = { ...process.env, HOME: root, CLAUDE_CONFIG_DIR: undefined, CODEX_HOME: undefined, NODE_OPTIONS: `--import ${new URL('shifted-clock.mjs', import.meta.url)}` }
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: 'ignore' })
  const repos = Object.fromEntries(['notes', 'lantern', 'orchard'].map((name) => {
    const path = join(root, name)
    mkdirSync(path)
    git(path, 'init')
    git(path, 'remote', 'add', 'origin', `https://github.com/example/${name}.git`)
    return [name, path]
  }))
  const cli = (args, repoRoot = repos.notes) => JSON.parse(execFileSync(process.execPath, [join(guideScripts, 'field-guide.mjs'), ...args, '--guide-root', guideRoot, ...(repoRoot ? ['--repo-root', repoRoot] : [])], { encoding: 'utf8', env })).result
  for (const path of Object.values(repos)) cli(['init'], path)
  mkdirSync(join(guideRoot, 'runner'))
  symlinkSync(guideScripts, join(guideRoot, 'runner', 'scripts'))
  mkdirSync(join(guideRoot, 'hook-log'))
  const log = []
  seeds.forEach((seed, index) => {
    const { shown = 0 } = seed
    const { targetId } = cli(['submit', '--input-json', JSON.stringify(captureOf(seed, index))], repos[seed.repo ?? 'notes'])
    for (let time = 0; time < shown; time += 1) log.push({ at: new Date(Date.now() - 86400000 * (2 + time)).toISOString(), ids: [targetId] })
  })
  writeFileSync(join(guideRoot, 'hook-log', `${new Date().toISOString().slice(0, 7)}.jsonl`), log.map((line) => `\n${JSON.stringify(line)}`).join(''))
  const list = () => cli(['memories', 'list'], null)
  // Another writer promotes a suggestion, so the revision that an open page holds is stale.
  const changeElsewhere = () => {
    const { revision, memories } = list()
    cli(['memories', 'promote', memories.find(({ status }) => status === 'candidate').id, '--revision', String(revision)], null)
  }
  return { guideRoot, env, list, changeElsewhere, cli }
}

const startHub = async ({ guideRoot, env }) => {
  const child = spawn(process.execPath, [hubScript, 'serve', '--dev', '--memories', guideRoot, '--ui-dir', assets], { stdio: ['ignore', 'pipe', 'inherit'], env })
  const [line] = await once(createInterface({ input: child.stdout }), 'line')
  const { url, stateDir } = JSON.parse(line)
  return { url, stop: async () => {
    child.kill()
    await once(child, 'exit')
    rmSync(stateDir, { recursive: true, force: true })
  } }
}

const open = async ({ browser, url, width, scheme = 'light', path = '/memories' }) => {
  const context = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: scheme })
  const page = await context.newPage()
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('console', (entry) => { if (entry.type() === 'error') errors.push(entry.text()) })
  page.on('pageerror', (error) => errors.push(error.message))
  await page.addInitScript(() => {
    window.policyViolations = []
    window.addEventListener('securitypolicyviolation', (event) => window.policyViolations.push(`${event.effectiveDirective} ${event.blockedURI}`))
  })
  await page.goto(`${url}${path}`)
  await page.getByRole('heading', { name: /^Memory/u, level: 1 }).waitFor()
  return { page, errors, close: () => context.close() }
}

const row = (page, learning) => page.getByRole('button', { name: learning })
const tab = (page, name) => page.getByRole('tab', { name })
const panel = (page) => page.getByRole('complementary', { name: 'Details' })
const waitForFocus = (page, text) => page.waitForFunction((wanted) => document.activeElement?.textContent?.includes(wanted), text)

// Every state a reader meets at this width: no page scroll, no WCAG or CSP problem.
const checkLayout = async ({ browser, url, width, scheme }) => {
  const { page, errors, close } = await open({ browser, url, width, scheme })
  const wide = width > 800
  const check = async (name) => {
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, `${name} at ${width}`)
    const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).withRules(['landmark-unique']).analyze()
    assert.deepEqual(violations.map(({ id, nodes }) => [id, nodes.map(({ target }) => target)]), [], `${name} at ${width} ${scheme}`)
    if (capture) await page.screenshot({ path: join(capture, `memories-${name}-${width}-${scheme}.png`) })
  }
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
  await check('saved')
  if (width === 320) {
    await page.evaluate(() => document.documentElement.style.setProperty('font-size', '200%', 'important'))
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320, 'at 200% text')
    await page.evaluate(() => document.documentElement.style.removeProperty('font-size'))
  }
  await row(page, 'When a change touches').click()
  const details = wide ? panel(page) : page.getByRole('dialog')
  await details.getByRole('heading', { name: longText }).waitFor()
  if (!wide) assert.equal(await page.evaluate(() => document.activeElement?.tagName), 'DIALOG')
  await details.getByText('2 times').waitFor()
  // A long line of code scrolls in its own box, and does not widen the details.
  assert.equal(await details.evaluate((element) => [element, ...element.querySelectorAll('.memories-detail')].every((each) => each.scrollWidth <= each.clientWidth)), true, `details at ${width}`)
  await details.getByText('The user stated this preference.').waitFor()
  assert.equal(await details.getByText('From a conversation').count(), 1, 'the evidence does not repeat the Learned line')
  await page.waitForTimeout(250)
  await check('detail')
  await details.getByRole('button', { name: 'Remove' }).click()
  await details.getByRole('heading', { name: 'Remove this memory?' }).waitFor()
  await details.getByText('Agents on the hub machine stop using it. You can undo this.').waitFor()
  await check('confirm')
  await details.getByRole('button', { name: 'Cancel' }).click()
  await page.waitForFunction(() => document.activeElement?.textContent === 'Remove')
  if (!wide) await page.keyboard.press('Escape')
  await tab(page, /^To review/u).click()
  await row(page, 'Avoid flag arguments').click()
  await details.getByRole('button', { name: 'Promote' }).waitFor()
  await page.waitForTimeout(250)
  await check('review')
  if (!wide) await page.keyboard.press('Escape')
  await tab(page, 'Removed').click()
  await page.getByText('No removed memories.').waitFor()
  await check('empty')
  assert.deepEqual(await page.evaluate(() => window.policyViolations), [])
  assert.deepEqual(errors, [])
  await close()
}

// The keyboard alone: move down the list, promote, remove, undo, search, and fold a group.
const checkKeyboard = async ({ browser, url, guide }) => {
  const { page, errors, close } = await open({ browser, url, width: 1440 })
  const statusOf = (start) => guide.list().memories.find(({ learning }) => learning.startsWith(start)).status
  // The first memory is open before any press.
  const first = page.locator('.memories-row[aria-current]')
  await first.focus()
  await page.keyboard.press('ArrowDown')
  await panel(page).getByRole('heading', { name: await page.locator('.memories-row[aria-current] .memories-text').innerText() }).waitFor()
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-current')), 'true')
  assert.notEqual(await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle), 'none')
  assert.equal(await page.locator('.memories-row[tabindex="0"]').count(), 1)

  await tab(page, /^To review/u).click()
  assert.equal(await tab(page, /^To review/u).innerText().then((text) => text.replace(/\s+/gu, ' ')), 'To review 3')
  await row(page, 'Avoid flag arguments').press('Enter')
  await panel(page).getByRole('button', { name: 'Promote' }).press('Enter')
  await page.getByRole('status').getByText('Promoted').waitFor({ state: 'attached' })
  // Focus and the panel move on to the next one to review.
  await waitForFocus(page, 'Run the narrowest test')
  await panel(page).getByRole('heading', { name: 'Run the narrowest test' }).waitFor()
  assert.equal(statusOf('Avoid flag'), 'active')

  await page.getByRole('button', { name: 'View', exact: true }).press('Enter')
  await panel(page).getByRole('heading', { name: 'Avoid flag arguments' }).waitFor()
  assert.equal(await tab(page, 'Saved').getAttribute('aria-selected'), 'true')
  await panel(page).getByRole('button', { name: 'Remove' }).press('Enter')
  await waitForFocus(page, 'Cancel')
  assert.equal(statusOf('Avoid flag'), 'active')
  await panel(page).getByRole('button', { name: 'Remove' }).press('Enter')
  await page.getByRole('status').getByText('Removed').waitFor({ state: 'attached' })
  assert.equal(statusOf('Avoid flag'), 'withdrawn')
  assert.equal(await row(page, 'Avoid flag arguments').count(), 0)
  await page.getByRole('button', { name: 'Undo', exact: true }).press('Enter')
  await waitForFocus(page, 'Avoid flag arguments')
  await panel(page).getByRole('heading', { name: 'Avoid flag arguments' }).waitFor()
  assert.equal(statusOf('Avoid flag'), 'active')

  await page.getByRole('searchbox', { name: 'Search memories' }).fill('threshold clarity')
  assert.equal(await page.locator('.memories-row').count(), 2)
  await page.getByRole('searchbox', { name: 'Search memories' }).fill('zebra')
  await page.getByText('No memories match.').waitFor()
  await page.getByRole('searchbox', { name: 'Search memories' }).fill('')
  const group = page.getByRole('button', { name: /^Everywhere/u })
  await group.press('Enter')
  assert.equal(await group.getAttribute('aria-expanded'), 'false')
  assert.equal(await row(page, 'Prefer named constants').isVisible(), false)
  assert.deepEqual(errors, [])
  await close()
}

// Another writer changes the guide while the page is open.
const checkStale = async ({ browser, url, guide }) => {
  const { page, close } = await open({ browser, url, width: 1440 })
  guide.changeElsewhere()
  await row(page, 'Write commit titles').click()
  await panel(page).getByRole('button', { name: 'Remove' }).click()
  await panel(page).getByRole('button', { name: 'Remove' }).click()
  await page.getByRole('alert').getByText('The memories changed after you opened this page.').waitFor()
  if (capture) await page.screenshot({ path: join(capture, 'memories-stale-1440-light.png') })
  await page.getByRole('button', { name: 'Reload' }).click()
  await page.getByRole('alert').waitFor({ state: 'detached' })
  assert.equal(guide.list().memories.find(({ learning }) => learning.startsWith('Write commit')).status, 'active')
  // The link to this page keeps another page's range.
  await page.goto(`${url}/overview?days=14`)
  await page.getByRole('link', { name: 'Memory', exact: true }).click()
  await page.getByRole('heading', { name: /^Memory/u, level: 1 }).waitFor()
  await close()
}

// An undo from the notice that the guide refuses says so on the removed memory, not on another one.
const checkRefusedUndo = async ({ browser, url, guide, width, start }) => {
  const { page, close } = await open({ browser, url, width })
  const details = width > 800 ? panel(page) : page.getByRole('dialog')
  await row(page, start).click()
  await details.getByRole('button', { name: 'Remove' }).click()
  await details.getByRole('button', { name: 'Remove' }).click()
  await page.getByRole('button', { name: 'Undo', exact: true }).waitFor()
  guide.changeElsewhere()
  // The reader has moved to another tab, so the undo cannot rely on the list it was offered from.
  await tab(page, /^To review/u).click()
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await details.getByRole('heading', { name: start }).waitFor()
  await details.getByRole('alert').getByText('The memories changed after you opened this page.').waitFor()
  assert.equal(guide.list().memories.find(({ learning }) => learning.startsWith(start)).status, 'withdrawn')
  await close()
}

// A guide the hub cannot read.
const checkUnavailable = async ({ browser, url, guideRoot }) => {
  writeFileSync(join(guideRoot, 'memory.md'), '')
  const { page, close } = await open({ browser, url, width: 390 })
  await page.getByText('The hub cannot read its Field Guide.').waitFor()
  await close()
}

export const checkMemories = async ({ browser }) => {
  const root = mkdtempSync(join(tmpdir(), 'wa-memories-ui-'))
  if (capture) mkdirSync(capture, { recursive: true })
  let hub
  try {
    const guide = createGuide(root)
    hub = await startHub(guide)
    const { url } = hub
    // The layout passes only read the guide.
    await Promise.all([[1440, 'light'], [1440, 'dark'], [820, 'light'], [375, 'light'], [375, 'dark'], [320, 'light']].map(([width, scheme]) => checkLayout({ browser, url, width, scheme })))
    await checkKeyboard({ browser, url, guide })
    await checkStale({ browser, url, guide })
    await checkRefusedUndo({ browser, url, guide, width: 1440, start: 'Give each bug fix' })
    guide.cli(['submit', '--input-json', JSON.stringify(captureOf({ subject: 'testing', learning: 'Seed each random test.', candidate: true }, 99))])
    await checkRefusedUndo({ browser, url, guide, width: 375, start: 'Lead with the answer' })
    await checkUnavailable({ browser, url, guideRoot: guide.guideRoot })
    console.log(JSON.stringify({ page: 'Memory', widths: [1440, 820, 375, 320], wcagViolations: 0, cspViolations: 0 }))
  } finally {
    await hub?.stop()
    rmSync(root, { recursive: true, force: true })
  }
}
