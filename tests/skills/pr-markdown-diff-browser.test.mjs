// Opens the pr skill's Markdown page in Chromium at phone width. Playwright comes from the Analytics UI
// project: `pnpm --dir apps/workflow-analytics-ui install`, then `playwright install chromium`.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { after, before, test } from 'node:test'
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

let browser
let page
before(async () => {
  browser = await chromium.launch()
  page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  await page.setContent(renderPage([{ path: 'README.md', before: 'a', after: 'b' }], { title: 'Changes' }, () => html + untouched))
})
after(() => browser?.close())

const visible = () => page.locator('table').first().locator('tr:visible').evaluateAll((rows) => rows.map((item) => item.cells[0].textContent.trim()))

test('a changed table folds its unchanged rows and keeps the header', async () => {
  const folded = ['Skill', '3 unchanged rows', 'short-film', 'todos', 'walkthrough']
  const all = ['Skill', '3 unchanged rows', 'agent-ready-environments', 'babysit-pr', 'council', 'short-film', 'todos', 'walkthrough']
  assert.deepEqual(await visible(), folded, 'a single unchanged row stays, because folding it saves nothing')
  const fold = page.getByRole('button', { name: '3 unchanged rows' })
  await fold.click()
  assert.deepEqual(await visible(), all)
  assert.equal(await fold.getAttribute('aria-expanded'), 'true')
  await fold.click()
  assert.deepEqual(await visible(), folded)
  await page.getByRole('button', { name: 'Show full files' }).click()
  assert.deepEqual(await visible(), all)
  await page.getByRole('button', { name: 'Show changes only' }).click()
  assert.deepEqual(await visible(), folded)
})

test('an unchanged table that stays visible keeps its rows', async () => {
  assert.equal(await page.locator('table').nth(1).locator('tr:visible').count(), 4)
  assert.equal(await page.locator('table').nth(1).getByRole('button').count(), 0)
})

test('names in a table never break inside a word at phone width', async () => {
  await page.getByRole('button', { name: 'Show full files' }).click()
  const lines = await page.locator('td code').evaluateAll((names) => names.map((name) => [name.textContent, name.getClientRects().length]))
  for (const [name, count] of lines) assert.ok(count <= name.split('-').length, `${name} takes ${count} lines`)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the page itself does not scroll sideways')
})
