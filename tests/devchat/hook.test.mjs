// devchat's guidance hook (release 3, R3.2): what it prints at each event, `authority.json` and the
// `[confirmed]` marker, `exposures/`, and the hook's own session state. Every run goes through the
// exact command hooks.json registers, in a scratch home with no harness variables inherited.
// Run alone with `node --test tests/devchat/hook.test.mjs`.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, beforeEach, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { globalChannel, guideChannelFor, ridOf } from '../../plugins/devchat/skills/devchat/scripts/devchat-guide.mjs'

const pluginRoot = fileURLToPath(new URL('../../plugins/devchat/', import.meta.url))
const launcher = join(pluginRoot, 'skills/devchat/scripts/devchat.sh')
const noNetwork = pathToFileURL(fileURLToPath(new URL('no-network.mjs', import.meta.url))).href
const scratch = mkdtempSync(join(tmpdir(), 'devchat-hook-'))
after(() => rmSync(scratch, { recursive: true, force: true }))

const owner = 'example-owner'
const boardUrl = 'http://127.0.0.1:9/api/board'
const checkout = (name, origin) => {
  const dir = join(scratch, 'checkouts', name)
  execFileSync('git', ['init', '-q', dir])
  if (origin) execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', origin])
  return dir
}
const here = checkout('tools', `git@github.com:${owner}/tools.git`)
const hereRepo = `${owner}/tools`

// Each test gets a fresh home. The environment is built whole, so a session key or a T3 delegate
// thread of the harness running these tests never reaches the hook.
let state
beforeEach(() => {
  const home = mkdtempSync(join(scratch, 'home-'))
  state = {
    home,
    dir: join(home, 'state', 'devchat'),
    env: {
      PATH: process.env.PATH,
      HOME: home,
      XDG_CONFIG_HOME: join(home, 'config'),
      XDG_STATE_HOME: join(home, 'state'),
      DEVCHAT_NODE: process.execPath,
      DEVCHAT_TEST_NETWORK_LOG: join(home, 'network.log'),
      NODE_OPTIONS: `--import=${noNetwork}`,
      T3CODE_THREAD_ID: '',
    },
  }
})

const writeFile = (path, value) => {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, typeof value === 'string' ? value : JSON.stringify(value))
}
const statePath = (...parts) => join(state.dir, ...parts)
const readState = (...parts) => JSON.parse(readFileSync(statePath(...parts), 'utf8'))

/** The machine after `devchat migrate local`: a readwrite config, the switch flag, and a snapshot of the board. */
const switchedMachine = ({ guidance = [], items = [], switched = true } = {}) => {
  writeFile(join(state.env.XDG_CONFIG_HOME, 'devchat', 'config.json'), { mode: 'readwrite', githubLogin: owner, boardUrl })
  writeFile(statePath('snapshot.json'), { schema: 1, board: boardUrl, epoch: '1', items, resolved: [], guidance })
  if (switched) writeFile(statePath('switch.json'), { schema: 1, guidance: 'devchat', at: '2026-12-02T00:00:00Z', plan: 'a'.repeat(64) })
}

/** A board guidance record: global, or of `repo`, active with `act=1` unless the labels say otherwise. */
const boardRecord = ({ repo = null, subject = 'testing', text, labels = {} }) => {
  const channel = repo === null ? globalChannel : guideChannelFor(repo)
  const rid = ridOf({ channel, subject, text })
  return { id: '1', channel, rid, text, createdAt: '2026-12-01T00:00:00Z', labels: { rid, state: 'active', act: '1', subject, origin: 'explicit', created: '2026-12-01', ...labels } }
}

const sha256 = (text) => createHash('sha256').update(text, 'utf8').digest('hex')
const authorityEntry = (record) => ({ rid: record.rid, textHash: sha256(record.text), act: record.labels.act, at: '2026-12-02T00:00:00.000Z' })

const devchat = (args) => spawnSync('/bin/sh', [launcher, ...args], { cwd: here, encoding: 'utf8', env: state.env })

test('T8: guide unconfirm drops the one entry, says so, and reports a record that was not confirmed', () => {
  const kept = boardRecord({ repo: hereRepo, text: 'Run one test file before the whole suite.' })
  const dropped = boardRecord({ text: 'Delete the branch after a merge.', subject: 'git-branching' })
  switchedMachine({ guidance: [kept, dropped] })
  writeFile(statePath('authority.json'), { schema: 1, entries: [authorityEntry(kept), authorityEntry(dropped)] })

  const first = devchat(['guide', 'unconfirm', dropped.rid.slice(0, 8)])
  assert.equal(first.status, 0, first.stderr)
  assert.equal(first.stdout, `${dropped.rid}: unconfirmed on this machine\n`)
  assert.deepEqual(readState('authority.json').entries, [authorityEntry(kept)], 'only that entry is gone')

  const again = devchat(['guide', 'unconfirm', dropped.rid])
  assert.equal(again.status, 0, again.stderr)
  assert.equal(again.stdout, `${dropped.rid}: was not confirmed on this machine\n`)
  assert.equal(existsSync(state.env.DEVCHAT_TEST_NETWORK_LOG), false, 'no network')
})

test('T8: guide unconfirm refuses a malformed authority file and an unknown rid, and changes nothing', () => {
  const record = boardRecord({ text: 'Delete the branch after a merge.' })
  switchedMachine({ guidance: [record] })
  writeFile(statePath('authority.json'), '{"schema":1,"entries":[{"rid":"g-1"}]}')
  const malformed = devchat(['guide', 'unconfirm', record.rid])
  assert.equal(malformed.status, 1)
  assert.equal(malformed.stderr, 'devchat: authority.json on this machine is not in the shape devchat reads: fix or remove it. Nothing was changed.\n')
  assert.equal(readFileSync(statePath('authority.json'), 'utf8'), '{"schema":1,"entries":[{"rid":"g-1"}]}')

  rmSync(statePath('authority.json'))
  const unknown = devchat(['guide', 'unconfirm', 'g-ffff'])
  assert.equal(unknown.status, 1)
  assert.equal(unknown.stderr, 'devchat: no guidance record has a rid that starts with g-ffff: find it with devchat guide list. Nothing was changed.\n')
  assert.equal(existsSync(statePath('authority.json')), false, 'nothing written')
})
