import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync,
  rmSync, statSync, symlinkSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { beforeEach, test } from 'node:test'
import { pathFor, readRecord, updateRecord, viewPathFor } from '../../skills/thread-record/scripts/store.mjs'

const ids = ['local', 'thread:1/../two']
const first = { environmentId: ids[0], threadId: ids[1], revision: 1 }
const second = { ...first, revision: 2 }
const mode = path => statSync(path).mode & 0o777
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' })

// Node runs this file in its own process, with the tests below sequential.
beforeEach(t => {
  const root = mkdtempSync(join(tmpdir(), 'thread-record-'))
  const cwd = process.cwd()
  const env = Object.entries(process.env).filter(([key]) => key.startsWith('GIT_') || key === 'HOME')
  for (const [key] of env) delete process.env[key]
  t.after(() => {
    process.chdir(cwd)
    delete process.env.HOME
    Object.assign(process.env, Object.fromEntries(env))
    rmSync(root, { recursive: true, force: true })
  })
  process.env.HOME = root
  mkdirSync(join(root, 'project'))
  process.chdir(join(root, 'project'))
})

test('a read leaves no files and the local name scopes arbitrary thread ids to a host', () => {
  const file = pathFor(...ids)
  const key = createHash('sha256').update(JSON.stringify(ids)).digest('hex')
  assert.equal(file, join(process.env.HOME, '.thread-record', key + '.json'))
  assert.equal(readRecord(...ids), null)
  assert.equal(existsSync(dirname(file)), false)
  assert.deepEqual(updateRecord(...ids, old => {
    assert.equal(old, null)
    return first
  }), first)
  assert.equal(mode(dirname(file)), 0o700)
  assert.equal(mode(file), 0o600)
  assert.equal(readRecord('remote', ids[1]), null)
  assert.deepEqual(readRecord(...ids), first)
  assert.deepEqual(readdirSync('.'), [])
})

test('a second writer cannot interleave, readers see the last commit and failures release the lock', () => {
  updateRecord(...ids, () => first)
  assert.throws(() => updateRecord(...ids, () => {
    assert.throws(() => updateRecord(...ids, () => second), /busy/u)
    assert.deepEqual(readRecord(...ids), first)
    throw new Error('abort')
  }), /abort/u)
  updateRecord(...ids, current => {
    assert.deepEqual(current, first)
    return second
  })
  assert.deepEqual(readRecord(...ids), second)
  const file = pathFor(...ids)
  assert.deepEqual(readdirSync(dirname(file)), [basename(file)])
})

test('the byte limit covers multibyte writes and oversized input, without truncating history', () => {
  const file = pathFor(...ids)
  updateRecord(...ids, () => first)
  assert.throws(() => updateRecord(...ids, () => ({ ...second, detail: '字'.repeat(400000) })), /1 MiB/u)
  assert.deepEqual(readRecord(...ids), first)
  writeFileSync(file, ' '.repeat(1024 * 1024) + '{}')
  assert.throws(() => readRecord(...ids), /1 MiB/u)
})

test('malformed data cannot become a new record or appear in an error', () => {
  const file = pathFor(...ids)
  updateRecord(...ids, () => first)
  for (const data of ['{private text}', 'null', '[]']) {
    writeFileSync(file, data)
    assert.throws(() => updateRecord(...ids, () => second), error =>
      /invalid/iu.test(error.message) && !error.message.includes('private text'))
    assert.equal(readFileSync(file, 'utf8'), data)
  }
})

test('non-private directories and linked files are never read or replaced', () => {
  const file = pathFor(...ids)
  symlinkSync(process.cwd(), dirname(file))
  assert.throws(() => updateRecord(...ids, () => first), /private/u)
  assert.throws(() => readRecord(...ids), /private/u)
  unlinkSync(dirname(file))
  mkdirSync(dirname(file), { mode: 0o700 })
  writeFileSync('other', JSON.stringify(second), { mode: 0o600 })
  for (const link of [symlinkSync, linkSync]) {
    link(join(process.cwd(), 'other'), file)
    assert.throws(() => updateRecord(...ids, () => first), /private/u)
    assert.throws(() => readRecord(...ids), /private/u)
    unlinkSync(file)
  }
  updateRecord(...ids, () => first)
  chmodSync(file, 0o644)
  assert.throws(() => readRecord(...ids), /private/u)
  chmodSync(dirname(file), 0o755)
  assert.throws(() => updateRecord(...ids, () => second), /private/u)
})

const mirror = () => join('.thread-record', basename(pathFor(...ids)))
const ignore = join('.thread-record', '.gitignore')

test('an opt-in mirror ignores itself and never supplies the previous record', () => {
  git('init', '-q')
  updateRecord(...ids, () => first, true)
  assert.equal(mode('.thread-record'), 0o700)
  assert.equal(mode(mirror()), 0o600)
  assert.equal(readFileSync(ignore, 'utf8'), '*\n')
  assert.equal(git('status', '--porcelain', '--untracked-files=all'), '')
  writeFileSync(mirror(), JSON.stringify({ ...first, changed: true }))
  updateRecord(...ids, old => {
    assert.deepEqual(old, first)
    return second
  }, true)
  assert.deepEqual(readFileSync(mirror()), readFileSync(pathFor(...ids)))
})

test('a missing repository, altered ignore rules and tracked files block publication', () => {
  const save = () => updateRecord(...ids, () => second, true)
  assert.throws(save, /Git/u)
  git('init', '-q')
  updateRecord(...ids, () => first, true)
  writeFileSync(ignore, '*.json\n')
  assert.throws(save, /ignore/u)
  assert.equal(readFileSync(ignore, 'utf8'), '*.json\n')
  writeFileSync(ignore, '*\n')
  git('add', '-f', mirror())
  assert.throws(save, /Git/u)
  assert.deepEqual(readRecord(...ids), first)
  assert.deepEqual(JSON.parse(readFileSync(mirror())), first)
})

test('a mirror refuses links, tracked ignore rules and unrelated content', () => {
  git('init', '-q')
  const save = () => updateRecord(...ids, () => first, true)
  symlinkSync(process.env.HOME, '.thread-record')
  assert.throws(save, /private/u)
  unlinkSync('.thread-record')
  mkdirSync('.thread-record', { mode: 0o700 })
  for (const path of [ignore, mirror()]) {
    symlinkSync('missing', path)
    assert.throws(save, /private/u)
    unlinkSync(path)
  }
  writeFileSync(mirror(), JSON.stringify({ ...first, threadId: 'other' }), { mode: 0o600 })
  assert.throws(save, /identity/u)
  unlinkSync(mirror())
  git('add', '-f', ignore)
  unlinkSync(ignore)
  assert.throws(save, /Git/u)
  assert.equal(existsSync(ignore), false)
  assert.equal(readRecord(...ids), null)
})

test('a private view is rendered under the same lock and repaired on retries', () => {
  const render = record => {
    assert.throws(() => updateRecord(...ids, () => second), /busy/u)
    return '<p>Revision ' + record.revision + '</p>'
  }
  const view = viewPathFor(...ids)
  assert.equal(view, pathFor(...ids).replace(/\.json$/u, '.html'))
  updateRecord(...ids, () => first, false, render)
  assert.equal(mode(view), 0o600)
  assert.equal(readFileSync(view, 'utf8'), '<p>Revision 1</p>')
  writeFileSync(view, 'stale')
  updateRecord(...ids, record => record, false, render)
  assert.equal(readFileSync(view, 'utf8'), '<p>Revision 1</p>')
  assert.throws(() => updateRecord(...ids, () => second, false, () => {
    throw new Error('render failure')
  }), /render failure/u)
  assert.deepEqual(readRecord(...ids), first)
  assert.equal(readFileSync(view, 'utf8'), '<p>Revision 1</p>')
  unlinkSync(view)
  symlinkSync('missing', view)
  assert.throws(() => updateRecord(...ids, () => second, false, render), /private/u)
  assert.deepEqual(readRecord(...ids), first)
})

test('a subdirectory cannot receive a mirror or advance the saved record', () => {
  git('init', '-q')
  mkdirSync('public')
  process.chdir('public')
  assert.throws(() => updateRecord(...ids, () => first, true), /checkout root/u)
  assert.equal(existsSync('.thread-record'), false)
  assert.equal(readRecord(...ids), null)
})
