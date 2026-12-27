// Opens the pr skill's Markdown page in Chromium at phone width. Playwright comes from the Analytics UI
// project: `pnpm --dir apps/workflow-analytics-ui install`, then `playwright install chromium`.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { after, before, beforeEach, test } from 'node:test'
import { renderPage } from '../../skills/pr/scripts/markdown-diff.mjs'

const { chromium } = createRequire(new URL('../../apps/workflow-analytics-ui/package.json', import.meta.url))('playwright')

const row = (name, use) => `<tr><td><code>${name}</code></td><td>${use}</td></tr>`
const use = 'Audits or sets up a repository or its agent guidance so agents can check their own work.'
const table = (rows) => `<table><thead><tr><th>Skill</th><th>Use</th></tr></thead><tbody>${rows.join('')}</tbody></table>`
const html = table([
  row('agent-ready-environments', use), row('babysit-pr', use), row('council', use),
  row('short-film', `${use} <ins>Now with demos.</ins>`),
  row('todos', use),
  row('walkthrough', '<del>Old.</del>'),
])
// The document's own subscript is not a change.
const untouched = table([row('water', 'H<sub>2</sub>O'), row('salt', 'NaCl'), row('iron', 'Fe')])

// Three unchanged blocks, then a heading that places the change below it.
const blocks = '<p>One.</p><hr><p>Two.</p><div class="markdown-heading"><h2>Place</h2></div><p>New <ins>text</ins>.</p>'
const ownFold = '<details><summary>More</summary><p>Hidden <del>text</del>.</p></details>'

let browser
let page
before(async () => {
  browser = await chromium.launch()
  // GitHub does not run a pull request artifact's scripts.
  page = await browser.newPage({ javaScriptEnabled: false, viewport: { width: 390, height: 844 } })
  page.setDefaultTimeout(5000)
})
beforeEach(async () => {
  await page.setContent(renderPage([{ path: 'README.md', before: 'a', after: 'b' }], { title: 'Changes', url: 'https://github.com/o/r/pull/1' }, () => html + untouched + blocks + ownFold))
  await page.getByRole('radio', { name: 'Inline' }).check()
})
after(() => browser?.close())

const visible = () => page.locator('table').first().locator('tr:visible').evaluateAll((rows) => rows.map((item) => item.cells[0].textContent.trim()))
const showAll = () => page.getByRole('checkbox', { name: 'Show full files' })

test('a changed table folds its unchanged rows and keeps the header', async () => {
  const folded = ['Skill', 'Show 3 unchanged rows', 'short-film', 'todos', 'walkthrough']
  const names = ['agent-ready-environments', 'babysit-pr', 'council', 'short-film', 'todos', 'walkthrough']
  assert.deepEqual(await visible(), folded, 'a single unchanged row stays, because folding it saves nothing')
  const fold = page.getByRole('checkbox', { name: 'Show 3 unchanged rows' })
  await fold.check()
  assert.deepEqual(await visible(), ['Skill', 'Show 3 unchanged rows', ...names])
  await fold.uncheck()
  assert.deepEqual(await visible(), folded)
  await showAll().check()
  assert.deepEqual(await visible(), ['Skill', ...names])
  await showAll().uncheck()
  assert.deepEqual(await visible(), folded)
})

test('unchanged blocks fold, and the heading above a change stays', async () => {
  const shown = async () => Promise.all(['One.', 'Two.', 'Place', 'New text.'].map((text) => page.getByText(text, { exact: true }).isVisible()))
  assert.deepEqual(await shown(), [false, false, true, true])
  await page.getByRole('checkbox', { name: 'Show 3 unchanged blocks' }).check()
  assert.deepEqual(await shown(), [true, true, true, true])
})

test("a change inside the document's own closed section is visible", async () => {
  assert.equal(await page.getByText('Hidden text.').isVisible(), true)
})

test('an unchanged table keeps its rows', async () => {
  await showAll().check()
  assert.equal(await page.locator('table').nth(1).locator('tr:visible').count(), 4)
  assert.equal(await page.locator('table').nth(1).getByRole('checkbox').count(), 0)
})

test('a file link jumps in the page, and a link to another site opens a new tab', async () => {
  const targets = await page.locator('a').evaluateAll((links) => links.map((link) => [link.getAttribute('href'), link.target]))
  assert.deepEqual(targets, [['https://github.com/o/r/pull/1', '_blank'], ['#files', ''], ['#file-1', '']])
})

test('names in a table never break inside a word at phone width', async () => {
  await showAll().check()
  assert.equal(await page.locator('.scroll').first().evaluate((table) => table.tabIndex), 0)
  const lines = await page.locator('td code').evaluateAll((names) => names.map((name) => [name.textContent, name.getClientRects().length]))
  for (const [name, count] of lines) assert.ok(count <= name.split('-').length, `${name} takes ${count} lines`)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the page itself does not scroll sideways')
})

test('compare works without scripts and preserves the inline view at both widths', async () => {
  const files = ['host-config/guidance.md', 'skills/test/SKILL.md'].map((path) => ({
    path, before: 'Use the old name.', after: 'Use the new name.',
  }))
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 750 })
    await page.emulateMedia({ colorScheme: width === 320 ? 'dark' : 'light' })
    await page.setContent(renderPage(files, { title: 'Changes' }, (markdown) => '<p>' + markdown + '</p>'))
    const pair = page.locator('.pair').first()
    assert.ok(await pair.isVisible())
    const [old, next] = await Promise.all(['del', 'ins'].map((selector) => pair.locator(selector).boundingBox()))
    assert.ok(width === 320 ? old.y < next.y : old.x < next.x && old.y === next.y)
    const compare = page.getByRole('radio', { name: 'Compare' })
    await page.keyboard.press('Tab')
    assert.ok(await compare.evaluate((el) => el.matches(':focus-visible') && getComputedStyle(el.parentElement).outlineStyle === 'solid'))
    await page.keyboard.press('ArrowRight')
    assert.equal(await pair.isVisible(), false)
    assert.equal(await page.locator('.doc').first().innerText(), 'Use the old new name.')
    await page.keyboard.press('ArrowLeft')
    assert.ok(await pair.isVisible())
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
})
