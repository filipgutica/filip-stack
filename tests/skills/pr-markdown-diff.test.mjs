import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { diffMarkdown as diff, renderPage } from '../../skills/pr/scripts/markdown-diff.mjs'

test('marks changed words in place and keeps the rest of the document', () => {
  assert.equal(
    diff('# Setup\n\nKeep this.\n\n- Run the old\n  command first.\n', '# Setup\n\nKeep this.\n\n- Run the new\n  command first.\n- Then stop.\n'),
    '# Setup\n\nKeep this.\n\n- Run the <del>old</del> <ins>new</ins> command first.\n- <ins>Then stop.</ins>',
  )
  assert.equal(diff('Same\ntext.\n', 'Same text.\n'), '', 'rewrapping is not a change')
})

test('never splits a code span, bold text or link', () => {
  assert.equal(
    diff('Use `pnpm run a` and **very bold text** or [the guide](a.md) every time.', 'Use `pnpm run b` and **very bold words** or [the guide](b.md) every time.'),
    'Use <del>`pnpm run a` and **very bold text** or [the guide](a.md)</del> <ins>`pnpm run b` and **very bold words** or [the guide](b.md)</ins> every time.',
  )
})

test('keeps list levels, line breaks and emphasis, and shows when they change', () => {
  assert.equal(diff('- a\n  - b one\n- c', '- a\n  - b two\n- c'), '- a\n  - b <del>one</del> <ins>two</ins>\n- c')
  assert.equal(diff('-   a\n  - b one', '-   a\n  - b two'), '- a\n- b <del>one</del> <ins>two</ins>', 'two spaces do not reach the text of a, so b is its sibling')
  assert.equal(diff('- a\n  - b', '- a\n- b'), '- a\n  - <del>b</del>\n- <ins>b</ins>')
  assert.equal(diff('- a\n\n  ```\n  x\n  ```\n\n  - b one', '- a\n\n  ```\n  x\n  ```\n\n  - b two'), '- a\n\n  ```\n  x\n  ```\n\n  - b <del>one</del> <ins>two</ins>')
  assert.equal(diff('One line\nthen two.', 'One line  \nthen two.'), 'One <del>line then</del> <ins>line<br>then</ins> two.')
  assert.equal(diff('Use *old mode* in this case.', 'Use *new mode* in this case.'), 'Use <del>*old mode*</del> <ins>*new mode*</ins> in this case.')
  assert.match(diff('Run `mkdir a\\\nb` now.', 'Run `mkdir a  \nb` now.'), /^-Run `mkdir a\\$/mu)
  assert.match(diff('Match a* and b now.', 'Match a* and c now.'), /^```diff\n-Match/u)
})

test('never shows text as unchanged under another list item', () => {
  const list = (first, second) => `- Hosted\n  - ${first}\n- Local\n  - ${second}`
  const [on, off] = ['Turn it on.', 'Leave this off.']
  assert.equal(diff(list(on, off), list(off, on)), `- Hosted\n  - <del>${on}</del>\n  - <ins>${off}</ins>\n- Local\n  - <del>${off}</del>\n  - <ins>${on}</ins>`)
})

test('a wrapped line that starts with a number stays in its paragraph', () => {
  assert.equal(diff('Keep step\n3. Then run old checks.', 'Keep step\n3. Then run new checks.'), 'Keep step 3. Then run <del>old</del> <ins>new</ins> checks.')
  assert.equal(diff('1. a\n2. b old', '1. a\n2. b new'), '1. a\n2. b <del>old</del> <ins>new</ins>')
})

test('keeps underlined headings and code inside lists as they are', () => {
  assert.match(diff('Old title\n---\n\nText', 'New title\n---\n\nText'), /^```diff\n-Old title\n\+New title\n ---\n```/u)
  assert.equal(diff('- Run:\n\n      # list\n      ls\n\nOld.', '- Run:\n\n      # list\n      ls\n\nNew.'), '- Run:\n\n      # list\n      ls\n\n<del>Old.</del>\n\n<ins>New.</ins>')
  for (const list of ['- Run:\n\n      echo ready\n- Next', '- Run\n  ---\n  - a\n- Next']) {
    assert.equal(diff(`${list}\n\nOld.`, `${list}\n\nNew.`).replace(/\n+/gu, '\n'), `${list}\n\n<del>Old.</del>\n<ins>New.</ins>`.replace(/\n+/gu, '\n'))
  }
  assert.match(diff('- Run:\n\n      # old', '- Run:\n\n      # new'), /^ {2}-\s+# old$/mu)
})

test('shows table edits by cell and code edits as a line diff', () => {
  assert.equal(
    diff('| Name | Use |\n| --- | --- |\n| a | one |\n| b | two |', '| Name | Use |\n| --- | --- |\n| a | one |\n| b | three |'),
    '| Name | Use |\n| --- | --- |\n| a | one |\n| b | <del>two</del> <ins>three</ins> |',
  )
  assert.match(diff('| Name | Use |\n| --- | --- |\n| Watch | On |', '| Name | Use |\n| --- | --- |\n| Watch |'), /^-\| Watch \| On \|$/mu)
  assert.match(diff('| A |\n| --- |\n| b |', '| A |\n| :-: |\n| b |'), /^\+\| :-: \|$/mu)
  assert.equal(diff('```sh\nrun a\n```', '```sh\nrun b\n```'), '````diff\n ```sh\n-run a\n+run b\n ```\n````')
})

test('text that looks like tags stays visible, and links resolve to the changed file', () => {
  assert.match(diff('', 'Add <!-- note --> and <ins>x here.'), /&lt;!-- note --> and &lt;ins>x/u)
  // Backtick runs of different lengths are literal text, so where code ends is unclear.
  assert.match(diff('', 'A ``` b ` </details> c'), /^````+diff\n/u)
  const options = { path: 'docs/a/c.md', blobUrl: 'https://github.com/o/r/blob/abc' }
  assert.match(diff('', 'See [x](../b.md).', options), /\(https:\/\/github\.com\/o\/r\/blob\/abc\/docs\/b\.md\)/u)
  assert.match(diff('', 'Write `[x](b.md)`.', options), /`\[x\]\(b\.md\)`/u)
})

test('the page holds changed and new files, names deleted ones, and skips files with no text change', () => {
  const page = renderPage([
    { path: 'a.md', before: 'One old line.', after: 'One new line.' },
    { path: 'b.md', before: undefined, after: '---\nname: b\n---\nNew $& text.' },
    { path: 'c.md', before: 'Gone.', after: undefined },
    { path: 'd.md', before: 'Same\ntext.', after: 'Same text.' },
  ], { title: 'A <b> title' }, (markdown) => `<p>${markdown}</p>`)
  assert.match(page, /<div class="doc"><p>One <del>old<\/del> <ins>new<\/ins> line\.<\/p>/u)
  assert.match(page, /New file<\/span><\/h2><div class="doc"><p>New \$& text\.<\/p>/u)
  assert.match(page, /c\.md<span>Deleted<\/span><\/h2><div class="doc"><p><del>Gone\.<\/del>/u)
  assert.doesNotMatch(page, /d\.md|A <b>|\{\{/u)
  const image = renderPage([{ path: 'a.md', before: '![A](old.png)', after: '![A](new.png)' }], { title: 'A' }, () => '<img alt="A" src="old.png"><img src="new.png" alt="A">')
  assert.match(image, /\[Image: A, old\.png\]\[Image: A, new\.png\]/u)
})

test('the command compares a branch with its merge base', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'pr-markdown-diff-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: directory, stdio: 'pipe' })
  const commit = (file, text) => {
    writeFileSync(join(directory, file), text)
    git('add', '.')
    git('commit', '-qm', file)
  }
  git('init', '-qb', 'main')
  commit('a.md', 'One old line here.\n')
  git('switch', '-qc', 'topic')
  commit('a.md', 'One new line here.\n')
  commit('b.md', 'New.\n')
  git('switch', '-q', 'main')
  commit('c.md', 'Only on main.\n')
  // A stand-in for gh returns the Markdown it was sent, so the test needs no network.
  writeFileSync(join(directory, 'gh'), '#!/usr/bin/env node\nprocess.stdin.on("data", (data) => process.stdout.write(JSON.parse(data).text))\n', { mode: 0o755 })
  const script = new URL('../../skills/pr/scripts/markdown-diff.mjs', import.meta.url).pathname
  execFileSync(process.execPath, [script, '--base', 'main', '--head', 'topic', '--out', 'page.html'], { cwd: directory, env: { ...process.env, PATH: `${directory}:${process.env.PATH}` } })
  const page = readFileSync(join(directory, 'page.html'), 'utf8')
  assert.match(page, /One <del>old<\/del> <ins>new<\/ins> line here\./u)
  assert.match(page, /b\.md<span>New file/u)
  assert.doesNotMatch(page, /c\.md/u)
})

test('pairs edits with their source lines, keeps the heading and escapes Markdown in the comparison', () => {
  const page = renderPage([
    { path: 'guide.md', before: '# Guide\n\nRun the old check.', after: '# Guide\n\n\nRun the new check.\n\n<script>alert(1)</script>' },
    { path: 'empty.md', before: '', after: 'Two words.' },
  ], { title: 'Changes' }, () => '<p>Sanitized</p>')
  assert.match(page, /<h3>Guide<\/h3>/u)
  assert.match(page, /L3<\/span>.*Run the <del>old<\/del> check\./u)
  assert.match(page, /L4<\/span>.*Run the <ins>new<\/ins> check\./u)
  assert.match(page, /&#60;script&#62;/u)
  assert.doesNotMatch(page, /<script|Infinity|NaN|fonts.googleapis/u)
  assert.match(page, /6 → 9 words/u)
})

test('groups rewrites without crossing unchanged text, with visible code and no active markup', () => {
  const page = renderPage([{
    path: 'guide.md', before: 'Old.\n\nStill.\n\nEnd.', after: '**First.**\n\nUse `<img>`.\n\nStill.\n\nLast.',
  }], { title: 'Changes' }, () => '<p>Inline</p>')
  assert.equal(page.match(/class="pair"/gu).length, 2)
  assert.match(page, /Old\..*<strong>First\.<\/strong>.*<code>&#60;img&#62;<\/code>/u)
  assert.doesNotMatch(page, /<img>/u)
})

test('marks only edited source lines and keeps the previous section when adding a heading', () => {
  const page = renderPage([{
    path: 'commands.md', before: '~~~\nold <cmd>\n~~~\n\n## Setup\n\nStart.',
    after: '~~~\nnew <cmd>\n~~~\n\n## Setup\n\nStart.\n\nThen restart.  \n**`foo`**\n\n## Usage',
  }], { title: 'Changes' }, () => '<p>Inline</p>')
  assert.match(page, /<pre>~~~\n<del>old &#60;cmd&#62;<\/del>\n~~~/u)
  assert.match(page, /<pre>~~~\n<ins>new &#60;cmd&#62;<\/ins>\n~~~/u)
  assert.match(page, /<h3>Setup<\/h3>.*Then restart\.<br><strong><code>foo<\/code><\/strong>/u)
})
