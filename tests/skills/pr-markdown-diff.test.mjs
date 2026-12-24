import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { diffMarkdown, renderFiles } from '../../skills/pr/scripts/markdown-diff.mjs'

const diff = (before, after, options) => diffMarkdown(before, after, options).join('\n\n')

test('marks changed words in place, under their heading, and leaves out unchanged blocks', () => {
  assert.equal(
    diff('# Setup\n\nKeep this.\n\n- Run the old\n  command first.\n', '# Setup\n\nKeep this.\n\n- Run the new\n  command first.\n- Then stop.\n'),
    '<sub>In “Setup”</sub>\n\n- Run the <del>old</del> <ins>new</ins> command first.\n- <ins>Then stop.</ins>',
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
  assert.equal(diff('- a\n  - b one\n- c', '- a\n  - b two\n- c'), '- a\n  - b <del>one</del> <ins>two</ins>')
  assert.equal(diff('-   a\n  - b one', '-   a\n  - b two'), '- b <del>one</del> <ins>two</ins>', 'two spaces do not reach the text of a, so b is its sibling')
  assert.equal(diff('- a\n  - b', '- a\n- b'), '- b <sub>(was at list level 2)</sub>')
  assert.equal(diff('One line\nthen two.', 'One line  \nthen two.'), 'One <del>line then</del> <ins>line<br>then</ins> two.')
  assert.equal(diff('Use *old mode* in this case.', 'Use *new mode* in this case.'), 'Use <del>*old mode*</del> <ins>*new mode*</ins> in this case.')
  assert.match(diff('Run `mkdir a\\\nb` now.', 'Run `mkdir a  \nb` now.'), /^-Run `mkdir a\\$/mu)
  assert.match(diff('Match a* and b now.', 'Match a* and c now.'), /^```diff\n-Match/u)
})

test('shows table edits by cell and code edits as a line diff', () => {
  assert.equal(
    diff('| Name | Use |\n| --- | --- |\n| a | one |\n| b | two |', '| Name | Use |\n| --- | --- |\n| a | one |\n| b | three |'),
    '| Name | Use |\n| --- | --- |\n| b | <del>two</del> <ins>three</ins> |',
  )
  assert.match(diff('| Name | Use |\n| --- | --- |\n| Watch | On |', '| Name | Use |\n| --- | --- |\n| Watch |'), /^-\| Watch \| On \|$/mu)
  assert.match(diff('| A |\n| --- |\n| b |', '| A |\n| :-: |\n| b |'), /^\+\| :-: \|$/mu)
  assert.equal(diff('```sh\nrun a\n```', '```sh\nrun b\n```'), '````diff\n ```sh\n-run a\n+run b\n ```\n````')
})

test('the document cannot ping people, close issues or end the collapsed section', () => {
  const output = diff('', 'Ask @octocat about #12 and acme/api#7. Fixes https://github.com/acme/api/issues/9 </details> but `@types/node #1` stays.')
  assert.doesNotMatch(output, /@octocat|#12|api#7|Fixes https|<\/details>/u)
  assert.match(output, /`@types\/node #1`/u)
  // Backtick runs of different lengths are literal text, so the tag after them would be live.
  assert.match(diff('', 'A ``` b ` </details> c'), /^````+diff\n/u)
})

test('relative links resolve to the changed file, and long output says what it left out', () => {
  assert.match(diff('', 'See [x](../b.md).', { path: 'docs/a/c.md', blobUrl: 'https://github.com/o/r/blob/abc' }), /\(https:\/\/github\.com\/o\/r\/blob\/abc\/docs\/b\.md\)/u)
  assert.match(diff('', 'Write `[x](b.md)`.', { path: 'a.md', blobUrl: 'https://example.com' }), /`\[x\]\(b\.md\)`/u)
  const files = [{ path: 'a.md', before: '# A\n\nx\n\n# B\n\ny', after: `# A\n\n${'long '.repeat(50)}\n\n# B\n\nz` }]
  assert.match(renderFiles(files, { maxChars: 300 }), /1 more changed section did not fit/u)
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
  const script = new URL('../../skills/pr/scripts/markdown-diff.mjs', import.meta.url).pathname
  const output = execFileSync(process.execPath, [script, '--base', 'main', '--head', 'topic'], { cwd: directory, encoding: 'utf8' })
  assert.match(output, /\(2 files\)/u)
  assert.match(output, /One <del>old<\/del> <ins>new<\/ins> line here\./u)
  assert.match(output, /\*\*`b\.md`\*\* · New file/u)
  assert.doesNotMatch(output, /c\.md/u)
})
