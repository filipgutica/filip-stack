import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const cli = fileURLToPath(new URL('../../skills/thread-record/scripts/thread-record.mjs', import.meta.url))
function session(t) {
  const home = mkdtempSync(join(tmpdir(), 'thread-record-cli-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  return (command, input, ...flags) => spawnSync(process.execPath, [cli, command, 'local', 'thread:demo', ...flags],
    { cwd: home, env: { HOME: home, PATH: process.env.PATH }, input, encoding: 'utf8' })
}

test('two independent writers can resume, retry and reopen the same offline history', t => {
  const run = session(t)
  const first = run('append', '{"id":"q","kind":"prompt","title":"Filter sales"}')
  assert.equal(first.status, 0, first.stderr)
  const file = JSON.parse(first.stdout).view
  assert.match(readFileSync(file, 'utf8'), /Filter sales/u)
  const update = '[{"id":"a","kind":"result","title":"Filtered","refs":{"messageId":"q"}}]'
  const second = run('append', update)
  assert.equal(second.status, 0)
  assert.equal(JSON.parse(second.stdout).revision, 2)
  assert.equal(run('append', update).stdout, second.stdout)
  assert.equal(run('view').stdout, second.stdout)
  const saved = JSON.parse(readFileSync(JSON.parse(second.stdout).record, 'utf8'))
  assert.deepEqual(saved.entries.map(entry => entry.id), ['q', 'a'])
  assert.match(readFileSync(file, 'utf8'), /Filtered/u)
})

test('bad input, unsupported flags and missing history fail without printing private data', t => {
  const run = session(t)
  for (const result of [run('view'), run('append', 'unpublished'), run('append', '"unpublished"'),
    run('append', '{"id":"p","kind":"note","title":"unpublished"}', '--publish'),
    run('append', 'unpublished'.repeat(100000))]) {
    assert.equal(result.status, 1)
    assert.match(result.stderr, /^Thread record: /u)
    assert.doesNotMatch(result.stderr, /unpublished|SyntaxError/u)
    assert.equal(result.stdout, '')
  }
  assert.equal(run('view').status, 1)
})
