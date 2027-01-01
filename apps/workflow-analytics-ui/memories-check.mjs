// Field Guide's Memories page in a browser, on its own dev hub and a scratch guide with synthetic memories.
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
  const statusOf = (start) => list().memories.find(({ learning }) => learning.startsWith(start)).status
  // Runs an action while another writer holds the guide, so that every change is refused.
  const whileBusy = async (action) => {
    const lock = join(guideRoot, 'memory.lock')
    writeFileSync(lock, 'another writer')
    try {
      await action()
    } finally {
      rmSync(lock)
    }
  }
  return { guideRoot, env, list, statusOf, changeElsewhere, whileBusy, cli }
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

// `earlyFrames` runs each animation frame before React draws, as a busy machine can. Waits on such a page need `polling`,
// because by default they use animation frames too.
const open = async ({ browser, url, width, scheme = 'light', path = '/memories', earlyFrames = false }) => {
  const context = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: scheme })
  const page = await context.newPage()
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('console', (entry) => { if (entry.type() === 'error') errors.push(entry.text()) })
  const crashes = []
  page.on('pageerror', (error) => { errors.push(error.message); crashes.push(error.message) })
  await page.addInitScript(() => {
    window.policyViolations = []
    window.addEventListener('securitypolicyviolation', (event) => window.policyViolations.push(`${event.effectiveDirective} ${event.blockedURI}`))
  })
  if (earlyFrames) await page.addInitScript(() => { window.requestAnimationFrame = (run) => { queueMicrotask(() => run(performance.now())); return 0 } })
  await page.goto(`${url}${path}`)
  await page.getByRole('heading', { name: 'Field Guide', level: 1, exact: true }).waitFor()
  return { page, errors, close: async () => {
    assert.deepEqual(crashes, [])
    await context.close()
  } }
}

const row = (page, learning) => page.getByRole('button', { name: learning })
const tab = (page, name) => page.getByRole('tab', { name })
const panel = (page) => page.getByRole('complementary', { name: 'Details' })
const waitForFocus = (page, text) => page.waitForFunction((wanted) => document.activeElement?.matches('button') && document.activeElement.textContent.includes(wanted), text, { polling: 50 })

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
  await tab(page, /^Saved\s*10$/u).waitFor()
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
  const { page, errors, close } = await open({ browser, url, width: 1440, earlyFrames: true })
  const { statusOf } = guide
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

const busyText = 'Nothing changed. Field Guide is busy'
const undoButton = (page) => page.getByRole('button', { name: 'Undo', exact: true })
const everywhere = (page) => page.getByRole('button', { name: /^Everywhere/u })
const askToRemove = async (page, start) => {
  await row(page, start).click()
  await panel(page).getByRole('button', { name: 'Remove' }).click()
  await panel(page).getByRole('heading', { name: 'Remove this memory?' }).waitFor()
}
const remove = async (page, start) => {
  await askToRemove(page, start)
  await panel(page).getByRole('button', { name: 'Remove' }).click()
  await undoButton(page).waitFor()
}
const refuseRemoval = async ({ page, guide, start }) => {
  await askToRemove(page, start)
  await guide.whileBusy(async () => {
    await panel(page).getByRole('button', { name: 'Remove' }).click()
    await panel(page).getByRole('alert').getByText(busyText).waitFor()
  })
}

// Every way on from a refused change leaves the page working.
const checkAfterRefusal = async ({ browser, url, guide }) => {
  const start = 'Write commit titles'
  const ways = {
    cancel: (page) => panel(page).getByRole('button', { name: 'Cancel' }).click(),
    'another row': (page) => row(page, 'Prefer named constants').click(),
    'another tab': (page) => tab(page, /^To review/u).click(),
    retry: async (page) => {
      await panel(page).getByRole('button', { name: 'Remove' }).click()
      await undoButton(page).waitFor()
    },
  }
  for (const [name, leave] of Object.entries(ways)) {
    const { page, close } = await open({ browser, url, width: 1440 })
    await refuseRemoval({ page, guide, start })
    await leave(page)
    await page.getByRole('alert').waitFor({ state: 'detached' })
    assert.equal(await page.getByRole('heading', { name: 'Field Guide', level: 1, exact: true }).count(), 1, name)
    assert.ok(await page.locator('.memories-row').count() > 0, name)
    await close()
  }
  assert.equal(guide.statusOf(start), 'withdrawn')
}

// A question or an error belongs to one memory, and never moves to another that opens in its place.
const checkOneMemory = async ({ browser, url, guide }) => {
  const { page, close } = await open({ browser, url, width: 1440 })
  const question = panel(page).getByRole('heading', { name: 'Remove this memory?' })
  await askToRemove(page, 'Prefer named constants')
  await everywhere(page).click()
  await panel(page).getByRole('heading', { name: 'Keep fixtures small' }).waitFor()
  assert.equal(await question.count(), 0, 'after a fold')
  await everywhere(page).click()
  await tab(page, /^To review/u).click()
  await tab(page, 'Saved').click()
  await askToRemove(page, 'Prefer named constants')
  await page.goBack()
  await panel(page).getByRole('heading', { name: 'Avoid flag arguments' }).waitFor()
  assert.equal(await question.count(), 0, 'after Back')
  await tab(page, 'Saved').click()
  // The refusal arrives after the reader opened another memory: it returns them to the one it is about.
  await askToRemove(page, 'Prefer named constants')
  await guide.whileBusy(async () => {
    await panel(page).getByRole('button', { name: 'Remove' }).click()
    await row(page, 'Give each bug fix').click()
    await panel(page).getByRole('heading', { name: 'Give each bug fix' }).waitFor()
    assert.equal(await page.getByRole('alert').count(), 0)
    await page.getByRole('alert').getByText(busyText).waitFor()
  })
  await panel(page).getByRole('heading', { name: 'Prefer named constants' }).waitFor()
  await close()
}

// A folded group opens for the memory that a refused undo, View, or an undo is about.
const checkFolded = async ({ browser, url, guide }) => {
  const { page, close } = await open({ browser, url, width: 1440 })
  const heading = panel(page).getByRole('heading', { name: 'Lead with the answer' })
  await remove(page, 'Lead with the answer')
  await everywhere(page).click()
  await guide.whileBusy(async () => {
    await undoButton(page).click()
    await panel(page).getByRole('alert').getByText(busyText).waitFor()
  })
  await heading.waitFor()
  await everywhere(page).click()
  await panel(page).waitFor({ state: 'detached' })
  await everywhere(page).click()
  await panel(page).getByRole('button', { name: 'Undo removal' }).click()
  await page.getByRole('status').getByText('Restored').waitFor({ state: 'attached' })
  await tab(page, 'Saved').click()
  await everywhere(page).click()
  await page.getByRole('button', { name: 'View', exact: true }).click()
  await heading.waitFor()
  await waitForFocus(page, 'Lead with the answer')
  await remove(page, 'Lead with the answer')
  await everywhere(page).click()
  await undoButton(page).click()
  await heading.waitFor()
  await waitForFocus(page, 'Lead with the answer')
  await close()
}

// With no sheet open, an undo from the notice moves focus to the memory it brought back.
const checkNarrowUndo = async ({ browser, url }) => {
  for (const width of [375, 320]) {
    const { page, close } = await open({ browser, url, width })
    await row(page, 'Put the number').click()
    await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click()
    // The page takes no key press while the sheet closes.
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    await undoButton(page).press('Enter')
    await page.getByRole('status').getByText('Restored').waitFor({ state: 'attached' })
    await waitForFocus(page, 'Put the number')
    await close()
  }
}

// The same failure twice is two alerts, so a screen reader announces both.
const checkRepeatedFailure = async ({ browser, url, guide }) => {
  const { page, close } = await open({ browser, url, width: 1440 })
  await refuseRemoval({ page, guide, start: 'Name each threshold' })
  await page.getByRole('alert').evaluate((element) => { element.id = 'first-alert' })
  await guide.whileBusy(async () => {
    await panel(page).getByRole('button', { name: 'Remove' }).click()
    await page.locator('[role="alert"]:not(#first-alert)').getByText(busyText).waitFor()
  })
  await close()
}

// Each on its own guide, because each changes it.
const refusalChecks = [checkAfterRefusal, checkOneMemory, checkFolded, checkNarrowUndo, checkRepeatedFailure]

const menu = (page) => page.getByRole('navigation', { name: 'Hub' })
const places = (page) => page.getByRole('navigation', { name: 'Field Guide', exact: true })
const currentPlace = (page) => places(page).locator('[aria-current="page"]')
const sendCounts = async (url) => {
  const day = { eligiblePrompts: 2, scoredPrompts: 0, corrections: 0, captures: 0, misses: { shown: 0, notShown: 0, unknown: 0 }, store: { active: 1, candidate: 0, standing: 0, suppressed: 0 } }
  const body = JSON.stringify({ date: new Date(Date.now() - 86400000).toISOString().slice(0, 10), day, sync: null })
  const stored = await fetch(`${url}/ingest/v1/integrations/field-guide`, { method: 'POST', headers: { 'content-type': 'application/json' }, body })
  assert.equal(stored.status, 200, await stored.text())
}

// A phone scrolls the menu, so each link must come into view when it takes focus.
const checkMenuFocus = async (page) => {
  const links = await menu(page).getByRole('link').all()
  await links[0].focus()
  for (const [index, link] of links.entries()) {
    if (index) await page.keyboard.press('Tab')
    assert.ok(await link.evaluate((element) => {
      const [own, strip] = [element, element.parentElement].map((each) => each.getBoundingClientRect())
      return element === document.activeElement && own.left >= strip.left - 1 && own.right <= Math.min(strip.right, window.innerWidth) + 1
    }), await link.innerText())
  }
}

// One menu link covers Activity and Memories, and a switch under the title moves between them.
const checkPlaces = async ({ browser, url }) => {
  // No machine has sent counts, so Memories is the only place.
  const alone = await open({ browser, url, width: 375 })
  const link = menu(alone.page).getByRole('link', { name: 'Field Guide', exact: true })
  assert.deepEqual([await link.getAttribute('href'), await link.getAttribute('aria-current')], ['/memories', 'page'])
  assert.equal(await places(alone.page).count(), 0)
  // An old link to Activity still leads on to Memories.
  await alone.page.goto(`${url}/field-guide`)
  assert.deepEqual([await link.getAttribute('href'), await link.getAttribute('aria-current')], ['/memories', null])
  await alone.close()

  await sendCounts(url)
  const both = [[1200, 'light'], [375, 'dark'], [320, 'light']]
  await Promise.all(both.map(async ([width, scheme]) => {
    const { page, errors, close } = await open({ browser, url, width, scheme, path: '/field-guide?days=14' })
    const checkPlace = async (name, title, path) => {
      assert.equal(await currentPlace(page).innerText(), name)
      assert.equal(await page.title(), `${title} · Workflow Analytics`)
      assert.equal(await page.getByRole('heading', { name: 'Field Guide', level: 1, exact: true }).count(), 1)
      assert.deepEqual(await menu(page).getByRole('link').allTextContents(), ['Overview', 'Machines', 'Review loops', 'Log', 'Reports', 'Field Guide'])
      const current = menu(page).locator('[aria-current="page"]')
      assert.deepEqual([await current.innerText(), await current.getAttribute('href')], ['Field Guide', path])
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, `${name} at ${width}`)
      const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).withRules(['landmark-unique']).analyze()
      assert.deepEqual(violations.map(({ id, nodes }) => [id, nodes.map(({ target }) => target)]), [], `${name} at ${width} ${scheme}`)
      if (capture) await page.screenshot({ path: join(capture, `places-${name}-${width}-${scheme}.png`) })
      return places(page).boundingBox()
    }
    const go = async (name, path) => {
      const target = places(page).getByRole('link', { name, exact: true })
      await target.focus()
      await page.keyboard.press('Shift+Tab')
      await page.keyboard.press('Tab')
      assert.ok(await target.evaluate((element) => element === document.activeElement && getComputedStyle(element).outlineStyle !== 'none'), `${name} shows focus`)
      await Promise.all([page.waitForURL(`${url}${path}`), page.keyboard.press('Enter')])
      await currentPlace(page).getByText(name).waitFor()
    }
    await page.evaluate(() => document.fonts.ready.then(() => undefined))
    const activity = await checkPlace('Activity', 'Field Guide', '/field-guide?days=14')
    if (width === 320) await checkMenuFocus(page)
    await go('Memories', '/memories?days=14')
    await page.evaluate(() => document.fonts.ready.then(() => undefined))
    // The switch stays put, so a second press goes back.
    assert.deepEqual(await checkPlace('Memories', 'Field Guide memories', '/memories?days=14'), activity)
    await go('Activity', '/field-guide?days=14')
    await menu(page).getByRole('link', { name: 'Machines', exact: true }).click()
    await page.getByRole('heading', { name: 'Machines', level: 1, exact: true }).waitFor()
    assert.equal(await menu(page).getByRole('link', { name: 'Field Guide', exact: true }).getAttribute('href'), '/field-guide?days=14')
    assert.deepEqual(errors, [])
    await close()
  }))
}

// The dev hub lists its own machine, so this gives the page the data that any other machine gets.
const checkLimited = async ({ browser, url }) => {
  await sendCounts(url)
  const { page, close } = await open({ browser, url, width: 320, path: '/field-guide' })
  await page.route('**/memories', async (route) => {
    const response = await route.fetch()
    const body = (await response.text()).replace(/(id="hub-page-data">)(.*?)(?=<\/script>)/su, (_, start, data) => start + JSON.stringify({ ...JSON.parse(data), memories: { state: 'limited' } }))
    await route.fulfill({ response, body })
  })
  await places(page).getByRole('link', { name: 'Memories', exact: true }).click()
  await page.getByText('Only chosen machines can open memories. To add this one, edit memories.machines in the hub config.').waitFor()
  assert.equal(await currentPlace(page).innerText(), 'Memories')
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320)
  if (capture) await page.screenshot({ path: join(capture, 'places-limited-320-light.png') })
  await close()
}

// A guide the hub cannot read.
const checkUnavailable = async ({ browser, url, guideRoot }) => {
  writeFileSync(join(guideRoot, 'memory.md'), '')
  const { page, close } = await open({ browser, url, width: 390 })
  await page.getByText('The hub cannot read its Field Guide.').waitFor()
  await close()
}

const onGuide = async (check) => {
  const root = mkdtempSync(join(tmpdir(), 'wa-memories-ui-'))
  let hub
  try {
    const guide = createGuide(root)
    hub = await startHub(guide)
    await check({ guide, url: hub.url })
  } finally {
    await hub?.stop()
    rmSync(root, { recursive: true, force: true })
  }
}

const checkRefusals = ({ browser }) => Promise.all(refusalChecks.map((check) => onGuide(({ guide, url }) => check({ browser, url, guide }))))

export const checkMemories = async ({ browser }) => {
  if (capture) mkdirSync(capture, { recursive: true })
  await Promise.all([checkRefusals({ browser }), ...[checkPlaces, checkLimited].map((check) => onGuide(({ url }) => check({ browser, url }))), onGuide(async ({ guide, url }) => {
    // The layout passes only read the guide.
    await Promise.all([[1440, 'light'], [1440, 'dark'], [820, 'light'], [375, 'light'], [375, 'dark'], [320, 'light']].map(([width, scheme]) => checkLayout({ browser, url, width, scheme })))
    await checkKeyboard({ browser, url, guide })
    await checkStale({ browser, url, guide })
    await checkRefusedUndo({ browser, url, guide, width: 1440, start: 'Give each bug fix' })
    guide.cli(['submit', '--input-json', JSON.stringify(captureOf({ subject: 'testing', learning: 'Seed each random test.', candidate: true }, 99))])
    await checkRefusedUndo({ browser, url, guide, width: 375, start: 'Lead with the answer' })
    await checkUnavailable({ browser, url, guideRoot: guide.guideRoot })
  })])
  console.log(JSON.stringify({ page: 'Memories', widths: [1440, 1200, 820, 390, 375, 320], wcagViolations: 0, cspViolations: 0 }))
}
