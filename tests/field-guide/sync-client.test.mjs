import assert from 'node:assert/strict'
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import test from 'node:test'
import { syncStore } from '../../plugins/field-guide/skills/field-guide/scripts/field-guide.mjs'
import { fingerprintFor } from '../../plugins/field-guide/skills/field-guide/scripts/portable-schema.mjs'
import { claimArrivals, runSync } from '../../plugins/field-guide/skills/field-guide/scripts/sync-client.mjs'
import { mergeStates, projectState, stateDigest } from '../../plugins/field-guide/skills/field-guide/scripts/sync-merge.mjs'
import { faultPreload, fieldGuideScript, runCli } from './nightly-fixture.mjs'
import { scratchGuide } from './sync-fixture.mjs'

const emptyState = () => ({ active: [], retired: [], annotations: { schemaVersion: 1, records: {} } })
const retirement = (digit) => `retirement:v1:${digit.repeat(64)}`
const record = (subjectKey) => ({ subjectKey, linkedSubjects: [], learning: `Keep ${subjectKey} guidance current.`, confidence: 'high', examples: [] })

// A hub that applies the merge rules and records each request. `answer` can rewrite an answer, and
// `refuse` makes it answer 503.
const fakeHub = async (t) => {
  const hub = { state: emptyState(), revision: 0, exchanges: [], receipts: [], answer: (each) => each, refuse: false }
  const server = createServer((request, response) => {
    let body = ''
    request.on('data', (chunk) => { body += chunk })
    request.on('end', () => {
      const send = (status, value) => {
        response.writeHead(status, { 'content-type': 'application/json' })
        response.end(JSON.stringify(value))
      }
      if (hub.refuse) return send(503, { error: 'unavailable' })
      const input = JSON.parse(body)
      if (request.url === '/sync/v1/receipt') {
        hub.receipts.push(input)
        return send(200, { recorded: true })
      }
      const { schemaVersion, ...incoming } = input.state
      assert.equal(schemaVersion, 3)
      hub.exchanges.push(input)
      const merged = mergeStates([hub.state, incoming])
      if (stateDigest(merged) !== stateDigest(hub.state)) hub.revision += 1
      hub.state = merged
      const state = projectState(merged)
      return send(200, hub.answer({ revision: hub.revision, state: { schemaVersion: 3, ...state }, digest: stateDigest(state), origins: {} }))
    })
  })
  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen))
  t.after(() => server.close())
  hub.url = `http://127.0.0.1:${server.address().port}`
  return hub
}

const run = (args, { env = {}, preload = null } = {}) => runCli({ machine: { env: process.env }, script: fieldGuideScript, args, env, preload })

const machine = (t, hub) => {
  const { root, guideRoot, cli } = scratchGuide(t)
  if (hub) writeFileSync(join(guideRoot, 'hub.json'), JSON.stringify({ url: hub.url }))
  const memory = () => JSON.parse(readFileSync(join(guideRoot, 'memory.json'), 'utf8'))
  return {
    guideRoot,
    // Writes shared guidance as if another machine's export had arrived.
    give: ({ active = [], retired = [] }) => {
      const input = join(root, 'input.json')
      writeFileSync(input, JSON.stringify({ schemaVersion: 2, active, retired }))
      cli('import', '--input', input)
    },
    sync: (options) => run(['sync', '--guide-root', guideRoot], options),
    synced: async () => {
      const result = await run(['sync', '--guide-root', guideRoot])
      assert.equal(result.status, 0, result.stderr)
      return JSON.parse(result.stdout).result
    },
    status: (subjectKey) => memory().guidance.find((each) => each.subjectKey === subjectKey)?.status,
    record: (subjectKey) => memory().guidance.find((each) => each.subjectKey === subjectKey),
    syncState: () => JSON.parse(readFileSync(join(guideRoot, 'sync-state.json'), 'utf8')),
    hasSyncState: () => existsSync(join(guideRoot, 'sync-state.json')),
  }
}

const fingerprintOf = (store, subjectKey) => store.record(subjectKey).fingerprint

// The laptop shares a record, both machines sync, and the desktop retires it and syncs.
const retiredOnDesktop = async (t) => {
  const hub = await fakeHub(t)
  const laptop = machine(t, hub)
  const desktop = machine(t, hub)
  laptop.give({ active: [record('tools')] })
  await laptop.synced()
  await desktop.synced()
  desktop.give({ retired: [{ fingerprint: fingerprintOf(desktop, 'tools'), retirements: [retirement('a')], acknowledged: [] }] })
  assert.equal(desktop.status('tools'), 'withdrawn')
  await desktop.synced()
  return { hub, laptop, desktop }
}

test('sync does nothing without a configured hub', async (t) => {
  const store = machine(t)
  assert.deepEqual(await store.synced(), { configured: false })
  assert.equal(store.hasSyncState(), false)
})

test('sync carries shared guidance and retirements between machines, with a receipt for each run', async (t) => {
  const { hub, laptop, desktop } = await retiredOnDesktop(t)
  assert.equal(desktop.record('tools').createdAt, laptop.record('tools').createdAt)
  await laptop.synced()
  assert.equal(laptop.status('tools'), 'withdrawn')

  assert.equal(hub.receipts.length, 4)
  assert.deepEqual(hub.receipts.at(-1), { revision: hub.revision, digest: stateDigest(projectState(hub.state)) })
  assert.equal(laptop.syncState().pending, false)
  assert.equal(statSync(join(laptop.guideRoot, 'sync-state.json')).mode & 0o777, 0o600)
})

test('a client killed after it saved the answer applies the tombstone on its next run and sends its receipt only then', async (t) => {
  const { hub, laptop } = await retiredOnDesktop(t)
  const receipts = hub.receipts.length

  const killed = await laptop.sync({ preload: faultPreload, env: { FG_FAULT_ROOT: laptop.guideRoot, FG_CRASH_AFTER_RENAME: 'sync-state.json' } })
  assert.equal(killed.status, 86, killed.stderr)
  assert.equal(laptop.syncState().pending, true)
  assert.equal(laptop.status('tools'), 'active')
  assert.equal(hub.receipts.length, receipts)

  // The replay runs before the exchange, so it applies even while the hub is down.
  hub.refuse = true
  const offline = await laptop.sync()
  assert.equal(offline.status, 1)
  assert.match(offline.stderr, /HTTP 503/u)
  assert.equal(laptop.status('tools'), 'withdrawn')
  assert.equal(laptop.syncState().pending, false)
  assert.equal(hub.receipts.length, receipts)

  hub.refuse = false
  const result = await laptop.synced()
  assert.equal(result.replayed, false)
  assert.equal(hub.receipts.length, receipts + 1)
})

test('sync sends no receipt when the store changed between the exchange and the import', async (t) => {
  const hub = await fakeHub(t)
  const laptop = machine(t, hub)
  laptop.give({ active: [record('tools')] })
  const post = (url) => async (path, body) => {
    // Another writer adds shared guidance while the answer is in flight.
    if (path === '/sync/v1/exchange') laptop.give({ active: [record('editor')] })
    const response = await fetch(new URL(path, url), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    return response.json()
  }
  await assert.rejects(runSync({ guideRoot: laptop.guideRoot, post: post(hub.url), store: syncStore }), /store changed during sync/u)
  assert.equal(hub.receipts.length, 0)
  assert.equal(laptop.syncState().pending, true)
  await laptop.synced()
  assert.equal(hub.receipts.length, 1)
})

test('a tombstone for a fingerprint this machine never held survives an emptied hub', async (t) => {
  const hub = await fakeHub(t)
  const laptop = machine(t, hub)
  const desktop = machine(t, hub)
  const phone = machine(t, hub)
  desktop.give({ active: [record('tools')] })
  const fingerprint = fingerprintOf(desktop, 'tools')
  desktop.give({ retired: [{ fingerprint, retirements: [retirement('b')], acknowledged: [] }] })
  await desktop.synced()
  await laptop.synced()
  assert.equal(laptop.record('tools'), undefined)
  assert.deepEqual(laptop.syncState().state.retired.map((entry) => entry.fingerprint), [fingerprint])

  hub.state = emptyState()
  hub.revision = 0
  await laptop.synced()
  assert.deepEqual(hub.state.retired.map((entry) => entry.fingerprint), [fingerprint])

  phone.give({ active: [record('tools')] })
  await phone.synced()
  assert.equal(phone.status('tools'), 'withdrawn')
})

test('sync refuses an answer that loses what it sent or whose digest does not match, and sends no receipt', async (t) => {
  const hub = await fakeHub(t)
  const laptop = machine(t, hub)
  laptop.give({ active: [record('tools')] })
  hub.answer = (answer) => ({ ...answer, state: { ...answer.state, active: [] }, digest: stateDigest({ ...answer.state, active: [] }) })
  const lost = await laptop.sync()
  assert.equal(lost.status, 1)
  assert.match(lost.stderr, /lost active guidance/u)

  hub.answer = (answer) => ({ ...answer, digest: '0'.repeat(64) })
  const mismatched = await laptop.sync()
  assert.equal(mismatched.status, 1)
  assert.match(mismatched.stderr, /digest does not match/u)

  hub.answer = (answer) => ({ ...answer, origins: { [`annotation:v1:${'1'.repeat(64)}`]: 'Not A Label' } })
  const origins = await laptop.sync()
  assert.equal(origins.status, 1)
  assert.match(origins.stderr, /machine labels/u)

  assert.equal(hub.receipts.length, 0)
  assert.equal(laptop.hasSyncState(), false)
})

test('sync lists a confirmation that arrived before its record once the record arrives, and only then', async (t) => {
  const hub = await fakeHub(t)
  const laptop = machine(t, hub)
  const fingerprint = fingerprintFor({ scope: { kind: 'shared' }, subjectKey: 'tools', learning: record('tools').learning })
  const entry = { id: `annotation:v1:${'c'.repeat(64)}`, at: '2026-01-01T00:00:00.000Z', seen: [] }
  hub.state = { ...emptyState(), annotations: { schemaVersion: 1, records: { [fingerprint]: { confirmations: [entry], triggers: [], acknowledged: [], revocations: [] } } } }
  hub.answer = (answer) => ({ ...answer, origins: { [entry.id]: 'machine-a' } })
  await laptop.synced()
  assert.equal(claimArrivals({ guideRoot: laptop.guideRoot }), null)

  hub.state = mergeStates([hub.state, { ...emptyState(), active: [record('tools')] }])
  await laptop.synced()
  const id = laptop.record('tools').id.slice('guidance:v1:'.length, 'guidance:v1:'.length + 8)
  assert.equal(claimArrivals({ guideRoot: laptop.guideRoot }).split('\n').slice(1).join('\n'), `- ${id}, confirmed on machine-a: unconfirm --id ${id}`)
  assert.equal(claimArrivals({ guideRoot: laptop.guideRoot }), null)
  await laptop.synced()
  assert.equal(claimArrivals({ guideRoot: laptop.guideRoot }), null)
})

test('sync refuses a hub URL that is not HTTPS, except on this machine', async (t) => {
  const store = machine(t)
  for (const url of ['http://hub.example.com', 'https://hub.example.com/path', 'https://user@hub.example.com', 'https://hub.example.com/?q=1']) {
    writeFileSync(join(store.guideRoot, 'hub.json'), JSON.stringify({ url }))
    const result = await store.sync()
    assert.equal(result.status, 1, url)
    assert.match(result.stderr, /hub\.json url must be https/u)
  }
})
