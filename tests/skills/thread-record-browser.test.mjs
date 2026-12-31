import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { after, before, test } from 'node:test'
import example from '../../skills/thread-record/example.json' with { type: 'json' }
import { render } from '../../skills/thread-record/scripts/view.mjs'

const load = createRequire(new URL('../../apps/workflow-analytics-ui/package.json', import.meta.url))
const { chromium } = load('playwright')
const { AxeBuilder } = load('@axe-core/playwright')
let browser
before(async () => { browser = await chromium.launch() })
after(() => browser?.close())

for (const colorScheme of ['light', 'dark']) {
  test('keyboard, focus, layout and contrast on a narrow ' + colorScheme + ' screen', async t => {
    const context = await browser.newContext({ viewport: { width: 320, height: 700 }, colorScheme })
    t.after(() => context.close())
    const page = await context.newPage()
    await page.setContent(render(example))
    await page.keyboard.press('Tab')
    assert.equal(await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle), 'solid')
    await page.keyboard.press('Enter')
    await page.locator('.prompt[open] .event').first().waitFor({ state: 'visible', timeout: 2000 })
    const vote = page.locator('summary').filter({ hasText: 'Which order' })
    await vote.focus()
    await page.keyboard.press('Space')
    assert.ok(await page.getByText('Dissent', { exact: false }).isVisible())
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320)
    const report = await new AxeBuilder({ page }).withRules(['color-contrast']).analyze()
    assert.deepEqual(report.violations.flatMap(v => v.nodes.map(n => n.failureSummary)), [])
  })
}

test('a long offline history opens the last prompt and keeps older paths accessible without script', async t => {
  const page = await browser.newPage({ javaScriptEnabled: false })
  t.after(() => page.close())
  const entries = Array.from({ length: 1000 }, (_, index) => ({
    ...example.entries.find(item => item.kind === 'prompt'), id: String(index), title: 'Request ' + index,
  }))
  await page.setContent(render({ ...example, entries }))
  assert.equal(await page.locator('.prompt[open] > summary strong').textContent(), 'Request 999')
  await page.locator('summary').first().press('Enter')
  assert.equal(await page.locator('.prompt[open]').count(), 2)
})

test('following a revision opens its prior path without a script', async t => {
  const page = await browser.newPage({ javaScriptEnabled: false })
  t.after(() => page.close())
  await page.setContent(render(example))
  await page.locator('.prompt > summary').last().press('Enter')
  await page.getByRole('link', { name: /Revises/u }).click()
  await page.locator('.event').getByText('Include every column', { exact: true }).waitFor({ state: 'visible', timeout: 1500 })
})
