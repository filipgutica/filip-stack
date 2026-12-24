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

test('shows table edits by cell and code edits as a line diff', () => {
  assert.equal(
    diff('| Name | Use |\n| --- | --- |\n| a | one |\n| b | two |', '| Name | Use |\n| --- | --- |\n| a | one |\n| b | three |'),
    '| Name | Use |\n| --- | --- |\n| b | <del>two</del> <ins>three</ins> |',
  )
  assert.equal(diff('```sh\nrun a\n```', '```sh\nrun b\n```'), '````diff\n ```sh\n-run a\n+run b\n ```\n````')
})

test('the document cannot ping people, close issues or end the collapsed section', () => {
  const output = diff('', 'Ask @octocat about #12 and acme/api#7. Fixes https://github.com/acme/api/issues/9 </details> but `@types/node #1` stays.')
  assert.doesNotMatch(output, /@octocat|#12|api#7|Fixes https|<\/details>/u)
  assert.match(output, /`@types\/node #1`/u)
})

test('relative links resolve to the changed file, and long output says what it left out', () => {
  assert.match(diff('', 'See [x](../b.md).', { path: 'docs/a/c.md', blobUrl: 'https://github.com/o/r/blob/abc' }), /\(https:\/\/github\.com\/o\/r\/blob\/abc\/docs\/b\.md\)/u)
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
