// Runs ui-check.mjs in Chromium against small pages served here. Playwright and axe-core come from
// the Analytics UI project: `pnpm --dir apps/workflow-analytics-ui install`, then `playwright install chromium`.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'

const html = (title, css, body) => `<!doctype html><html lang="en"><meta name="viewport" content="width=device-width"><title>${title}</title>
<style>*{box-sizing:border-box}body{margin:0;font:16px sans-serif}${css}</style><main><h1>${title}</h1>${body}</main></html>`

const pages = {
  // The two columns need 780px but start at 768px, so the page fits at 320, 375 and 1280 and at 767, and
  // scrolls sideways only from 768 to 779.
  '/edge': html('Edge', '@media (min-width:768px){.cols{display:grid;grid-template-columns:380px 400px}}', '<div class="cols"><p>One</p><p>Two</p></div>'),
  // Same breakpoint, with every pattern that hides or scrolls overflow on purpose, and a fractional width.
  '/healthy': html('Healthy', `
    .cols{display:grid;gap:7px}
    @media (min-width:48em){.cols{grid-template-columns:repeat(3,1fr)}}
    @media print and (min-width:500px){.cols{width:3000px}}
    .table{overflow-x:auto}.table div{width:2000px}
    .cut{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
    .drawer{position:fixed;top:0;left:0;width:280px;transform:translateX(-100%)}`,
  `<div class="cols"><p>One</p><p>Two</p><p>Three</p></div><div class="table" tabindex="0" role="region" aria-label="Usage"><div>Wide table</div></div>
   <p class="cut">${'A long file name that is cut on purpose '.repeat(20)}</p><div class="drawer" aria-hidden="true">Menu</div>`),
  // No media query says where this one changes, so only a listed width can reach it.
  '/container': html('Container', 'main{container-type:inline-size}@container (min-width:600px){.cols{width:620px}}', '<div class="cols">One</div>'),
  '/long': html('Long', 'p{height:400px;margin:0}', '<p>Row</p>'.repeat(30)),
}

let server
let origin
before(async () => {
  server = createServer((req, res) => {
    res.writeHead(pages[req.url] ? 200 : 404, { 'content-type': 'text/html' })
    res.end(pages[req.url])
  })
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  origin = `http://127.0.0.1:${server.address().port}`
})
after(() => server.close())

const check = async (path, ...flags) => {
  const out = mkdtempSync(join(tmpdir(), 'ui-check-test-'))
  const child = spawn(process.execPath, ['skills/interface-design/scripts/ui-check.mjs', '--url', origin + path,
    '--project', 'apps/workflow-analytics-ui', '--out', out, '--widths', '320,375,1280', ...flags])
  let text = ''
  child.stdout.on('data', (chunk) => { text += chunk })
  child.stderr.on('data', (chunk) => { text += chunk })
  const status = await new Promise((done) => child.on('close', done))
  const file = join(out, 'results.json')
  return { status, text, results: existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null }
}
const overflowing = ({ results }) => results.runs.filter((r) => r.overflow).map((r) => r.width)
const pngSize = (file) => {
  const png = readFileSync(file)
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) }
}

describe('ui-check in Chromium', { concurrency: true }, () => {
  test('fails a page that breaks only at a breakpoint edge, which ordinary widths pass', async () => {
    const ordinary = await check('/edge')
    assert.deepEqual([ordinary.status, overflowing(ordinary)], [0, []], ordinary.text)
    const edges = await check('/edge', '--breakpoints', 'auto')
    assert.deepEqual([edges.status, overflowing(edges)], [1, [768, 769]], edges.text)
    assert.match(edges.text, /Sideways scroll: .*\/edge at 768px light \(edge of 768px\)/)
    assert.equal(edges.text.trim().split('\n').at(-1), '2')
  })

  test('passes a healthy page at its edges, with scroll regions, cut text, a hidden drawer, and a print rule', async () => {
    const result = await check('/healthy', '--breakpoints', 'auto')
    assert.equal(result.status, 0, result.text)
    // The edges load once, in the first theme, and the print rule adds none.
    assert.deepEqual(result.results.runs.filter((r) => r.breakpoints).map((r) => [r.width, r.theme]), [[767, 'light'], [768, 'light'], [769, 'light']])
  })

  test('checks a container query edge only when its width is listed, and says so', async () => {
    const auto = await check('/container', '--breakpoints', 'auto')
    assert.equal(auto.status, 0, auto.text)
    assert.match(auto.text, /no width media queries found/)
    assert.match(auto.text, /Not checked: .*container queries/i)
    const listed = await check('/container', '--breakpoints', '600')
    assert.deepEqual([listed.status, overflowing(listed)], [1, [600, 601]], listed.text)
  })

  test('puts phone and desktop in one compact overview, and wraps a long page into columns', async () => {
    const { results, text } = await check('/long', '--themes', 'light')
    const [overview] = results.overviews
    assert.deepEqual(overview.widths, [375, 1280], text)
    const size = pngSize(overview.file)
    assert.ok(size.width <= 1600 && size.height <= 1800, JSON.stringify(size))
    // The page is 12,000px tall, so one unbroken phone strip would be over 6,000px.
    assert.ok(size.height > 500, JSON.stringify(size))
  })

  test('names the missing width when it cannot build an overview', async () => {
    const { status, results, text } = await check('/healthy', '--widths', '320,375')
    assert.deepEqual([status, results.overviews], [0, []], text)
    assert.match(text, /Overview: skipped/)
  })
})
