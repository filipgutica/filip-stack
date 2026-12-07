import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { confirmFromPrompt, syncStore } from '../../plugins/field-guide/skills/field-guide/scripts/field-guide.mjs'
import { fingerprintFor } from '../../plugins/field-guide/skills/field-guide/scripts/portable-schema.mjs'
import { claimArrivals, runSync } from '../../plugins/field-guide/skills/field-guide/scripts/sync-client.mjs'
import { mergeStates, projectState, stateDigest } from '../../plugins/field-guide/skills/field-guide/scripts/sync-merge.mjs'
import { faultPreload, fieldGuideScript, runCli } from './nightly-fixture.mjs'
import { scratchGuide } from './sync-fixture.mjs'

const emptyState = () => ({ active: [], retired: [], annotations: { schemaVersion: 1, records: {} } })
const retirement = (digit) => `retirement:v1:${digit.repeat(64)}`
const record = (subjectKey) => ({ subjectKey, linkedSubjects: [], learning: `Keep ${subjectKey} guidance current.`, confidence: 'high', examples: [] })
const recordFingerprint = (subjectKey) => fingerprintFor({ scope: { kind: 'shared' }, ...record(subjectKey) })
const confirmation = { id: `annotation:v1:${'f'.repeat(64)}`, at: '2026-01-01T00:00:00.000Z', seen: [] }
const withConfirmation = (subjectKey, seen = confirmation.seen) => ({
  schemaVersion: 1,
  records: { [recordFingerprint(subjectKey)]: { confirmations: [{ ...confirmation, seen }], triggers: [], acknowledged: [], revocations: [] } },
})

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
      if (hub.redirect?.path === request.url) {
        response.writeHead(hub.redirect.status, { location: hub.redirect.location })
        return response.end()
      }
      // Like a hub from before the status route, it answers only its two POST routes.
      if (request.method !== 'POST') return send(404, { error: 'not found' })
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

// Posts to a fake hub from this process, for runs that pass their own store to runSync.
const hubPost = (hub) => async (path, body) => {
  const response = await fetch(new URL(path, hub.url), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  return response.json()
}

const run = (args, { env = {}, preload = null } = {}) => runCli({ machine: { env: process.env }, script: fieldGuideScript, args, env, preload })

const machine = (t, hub) => {
  const { root, guideRoot, cli } = scratchGuide(t)
  if (hub) writeFileSync(join(guideRoot, 'hub.json'), JSON.stringify({ url: hub.url }))
  const memory = () => JSON.parse(readFileSync(join(guideRoot, 'memory.json'), 'utf8'))
  return {
    guideRoot,
    root,
    cli,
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
const crashAfter = (store, file) => store.sync({
  preload: faultPreload,
  env: { FG_FAULT_ROOT: store.guideRoot, FG_CRASH_AFTER_RENAME: file },
})

const interruptedMemoryImport = async (t) => {
  const hub = await fakeHub(t)
  const store = machine(t, hub)
  store.give({ active: [record('tools')] })
  const id = store.record('tools').id.slice('guidance:v1:'.length, 'guidance:v1:'.length + 8)
  const confirmed = confirmFromPrompt({ guideRoot: store.guideRoot, prompt: `confirm fg:${id}`, mainThread: true, host: 'claude' })
  assert.match(confirmed.systemMessage, /^Field Guide confirmed/u)
  await store.synced()
  hub.state = mergeStates([hub.state, { ...emptyState(), active: [record('editor')] }])
  assert.equal((await crashAfter(store, 'memory.json')).status, 86)
  assert.equal(store.status('editor'), 'active')
  return { hub, store }
}

test('replaying an interrupted import does not revoke unrelated confirmations', async (t) => {
  const { hub, store } = await interruptedMemoryImport(t)
  const prior = hub.state.annotations.records[recordFingerprint('tools')]
  await store.synced()
  assert.deepEqual(hub.exchanges.at(-1).state.annotations.records[recordFingerprint('tools')], prior)
})

test('a sync write marker cannot clear a watermark for different canonical memory', async (t) => {
  const { hub, store } = await interruptedMemoryImport(t)
  // Another writer replaced the document without the watermark, at the same revision.
  const canonical = join(store.guideRoot, 'memory.md')
  const before = readFileSync(canonical, 'utf8')
  const changed = before.replace('This index contains concise guidance.', 'This index contains reviewed guidance.')
  assert.notEqual(changed, before)
  writeFileSync(canonical, changed)
  await store.synced()
  assert.equal(hub.exchanges.at(-1).state.annotations.records[recordFingerprint('tools')].revocations.length, 1)
})

test('sync announces a confirmation once after a crash at the annotations rename', async (t) => {
  const hub = await fakeHub(t)
  const store = machine(t, hub)
  store.give({ active: [record('tools')] })
  await store.synced()
  hub.state = { ...hub.state, annotations: withConfirmation('tools') }
  hub.answer = (answer) => ({ ...answer, origins: { [confirmation.id]: 'machine-a' } })
  assert.equal((await crashAfter(store, 'annotations.json')).status, 86)
  const interruptedReplay = await store.sync({
    preload: faultPreload,
    env: { FG_FAULT_ROOT: store.guideRoot, FG_CRASH_AFTER_RENAME_IN: 'sync-arrivals' },
  })
  assert.equal(interruptedReplay.status, 86)
  assert.equal(claimArrivals({ guideRoot: store.guideRoot }), null)
  await store.synced()
  assert.match(claimArrivals({ guideRoot: store.guideRoot }) ?? '', /confirmed on machine-a/u)
  assert.equal(claimArrivals({ guideRoot: store.guideRoot }), null)
})

test('sync replay announces the pending remote confirmation and leaves a later local confirmation out', async (t) => {
  const hub = await fakeHub(t)
  const store = machine(t, hub)
  store.give({ active: [record('tools'), record('editor')] })
  await store.synced()
  hub.state = { ...hub.state, annotations: withConfirmation('editor') }
  hub.answer = (answer) => ({ ...answer, origins: { [confirmation.id]: 'machine-a' } })
  assert.equal((await crashAfter(store, 'sync-state.json')).status, 86)

  const localId = store.record('tools').id.slice('guidance:v1:'.length, 'guidance:v1:'.length + 8)
  const confirmed = confirmFromPrompt({ guideRoot: store.guideRoot, prompt: `confirm fg:${localId}`, mainThread: true, host: 'claude' })
  assert.match(confirmed.systemMessage, /^Field Guide confirmed/u)
  assert.equal((await store.synced()).replayed, true)

  const remoteId = store.record('editor').id.slice('guidance:v1:'.length, 'guidance:v1:'.length + 8)
  assert.deepEqual(claimArrivals({ guideRoot: store.guideRoot })?.split('\n').slice(1), [
    `- ${remoteId}, confirmed on machine-a: unconfirm --id ${remoteId}`,
  ])
})

for (const localStatus of [undefined, 'candidate']) {
  test(`sync replay announces a parked confirmation imported during the exchange (${localStatus ?? 'no local record'})`, async (t) => {
    const hub = await fakeHub(t)
    const store = machine(t, hub)
    const tools = record('tools')
    let seen = []
    if (localStatus === 'candidate') {
      store.cli('submit', '--input-json', JSON.stringify({
        schemaVersion: 1,
        decision: 'capture',
        scope: 'shared',
        subjectKey: tools.subjectKey,
        learning: tools.learning,
        confidence: tools.confidence,
        evidence: { summary: tools.learning, pointers: [{ kind: 'conversation', client: 'codex', threadId: 'thread-1', turnId: 'turn-1' }] },
      }))
      // The remote confirmation must have seen the revocation created when the candidate was captured.
      const localAnnotations = JSON.parse(readFileSync(join(store.guideRoot, 'annotations.json'), 'utf8'))
      seen = localAnnotations.records[recordFingerprint('tools')].revocations
    }
    hub.state = { ...emptyState(), active: [tools] }
    const input = join(store.root, 'input.json')
    const annotations = join(store.root, 'annotations.json')
    writeFileSync(input, JSON.stringify({ schemaVersion: 2, active: [], retired: [] }))
    writeFileSync(annotations, JSON.stringify(withConfirmation('tools', seen)))
    hub.answer = (answer) => {
      store.cli('import', '--input', input, '--annotations', annotations)
      assert.equal(store.status('tools'), localStatus)
      return answer
    }

    assert.equal((await crashAfter(store, 'memory.json')).status, 86)
    assert.equal(store.status('tools'), 'active')
    hub.answer = (answer) => answer
    assert.equal((await store.synced()).replayed, true)

    const guidanceId = store.record('tools').id
    const paths = syncStore.guideFilesFor(store.guideRoot)
    assert.deepEqual(syncStore.countedSharedConfirmations(paths), [{ guidanceId, entryId: confirmation.id }])
    const id = guidanceId.slice('guidance:v1:'.length, 'guidance:v1:'.length + 8)
    assert.deepEqual(claimArrivals({ guideRoot: store.guideRoot })?.split('\n').slice(1), [
      `- ${id}, confirmed on another machine: unconfirm --id ${id}`,
    ])
    assert.equal(claimArrivals({ guideRoot: store.guideRoot }), null)
  })
}

test('sync refuses a malformed pending arrival baseline before replaying it', async (t) => {
  const hub = await fakeHub(t)
  const store = machine(t, hub)
  hub.state = { ...emptyState(), active: [record('tools')], annotations: withConfirmation('tools') }
  assert.equal((await crashAfter(store, 'sync-state.json')).status, 86)
  const pending = store.syncState()
  const file = join(store.guideRoot, 'sync-state.json')
  for (const [arrival, pattern] of [
    [{ ...pending.arrival, id: '../other' }, /invalid arrival baseline/u],
    [{ ...pending.arrival, before: ['unknown entry'] }, /invalid arrival baseline entry/u],
    [{ ...pending.arrival, parked: ['unknown entry'] }, /invalid parked confirmation IDs/u],
  ]) {
    writeFileSync(file, JSON.stringify({ ...pending, arrival }))
    const result = await store.sync()
    assert.equal(result.status, 1)
    assert.match(result.stderr, pattern)
    assert.equal(store.record('tools'), undefined)
  }
  // A pre-existing pending answer without a checkpoint can still start an import.
  delete pending.arrival
  writeFileSync(file, JSON.stringify(pending))
  await store.synced()
  assert.match(claimArrivals({ guideRoot: store.guideRoot }) ?? '', /confirmed on another machine/u)
})

test('rollback exports pending active records, annotations and tombstones while offline', async (t) => {
  const hub = await fakeHub(t)
  const store = machine(t, hub)
  const tombstone = { fingerprint: recordFingerprint('old-tools'), retirements: [retirement('e')], acknowledged: [] }
  hub.state = { active: [record('tools')], retired: [tombstone], annotations: withConfirmation('tools') }
  assert.equal((await crashAfter(store, 'sync-state.json')).status, 86)
  rmSync(join(store.guideRoot, 'hub.json'))
  const guidance = join(store.root, 'export.json')
  const annotations = join(store.root, 'annotations.json')
  store.cli('export', '--output', guidance, '--annotations', annotations)
  assert.deepEqual(JSON.parse(readFileSync(guidance, 'utf8')), { schemaVersion: 2, active: [record('tools')], retired: [tombstone] })
  assert.deepEqual(JSON.parse(readFileSync(annotations, 'utf8')).records[recordFingerprint('tools')].confirmations, [confirmation])
  assert.equal(store.syncState().pending, false)
  assert.equal(hub.receipts.length, 0)
})

test('sync refuses redirects without forwarding the exchange or receipt body', async (t) => {
  const hub = await fakeHub(t)
  const store = machine(t, hub)
  store.give({ active: [record('tools')] })
  const forwarded = []
  const sink = createServer((request, response) => {
    forwarded.push(request.method)
    request.resume()
    response.writeHead(200, { 'content-type': 'application/json' }).end('{}')
  })
  await new Promise((resolveListen) => sink.listen(0, '127.0.0.1', resolveListen))
  t.after(() => sink.close())
  const location = `http://127.0.0.1:${sink.address().port}/unexpected`
  for (const [path, status] of [['/sync/v1/exchange', 307], ['/sync/v1/receipt', 308]]) {
    hub.redirect = { path, status, location }
    assert.equal((await store.sync()).status, 1, path)
    assert.deepEqual(forwarded, [], path)
  }
})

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
  assert.equal((await laptop.synced()).analyticsExport, 'written')
  assert.equal(laptop.status('tools'), 'withdrawn')
  // Each successful sync records its exchange in the analytics export; this hub has no status route.
  const { at, ...exported } = JSON.parse(readFileSync(join(laptop.guideRoot, 'analytics-export.json'), 'utf8')).sync
  assert.deepEqual(exported, { revision: hub.revision, current: null, projects: false })
  assert.ok(Date.parse(at) <= Date.now())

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

const seedOf = ({ guideRoot }) => JSON.parse(readFileSync(join(guideRoot, 'sync-seed.json'), 'utf8'))

test('a first sync sends the dotfile route’s files with the store, keeps this machine’s details, and verifies its seed', async (t) => {
  const hub = await fakeHub(t)
  const laptop = machine(t, hub)
  laptop.give({ active: [{ ...record('tools'), confidence: 'medium' }] })
  const configHome = mkdtempSync(join(tmpdir(), 'field-guide-sync-dotfiles-'))
  t.after(() => rmSync(configHome, { recursive: true, force: true }))
  mkdirSync(join(configHome, 'filip-stack'))
  const guidancePath = join(configHome, 'filip-stack/field-guide.json')
  const annotationsPath = join(configHome, 'filip-stack/field-guide-annotations.json')
  const fingerprint = fingerprintFor({ scope: { kind: 'shared' }, subjectKey: 'tools', learning: record('tools').learning })
  const confirmation = { id: `annotation:v1:${'d'.repeat(64)}`, at: '2026-01-01T00:00:00.000Z', seen: [] }
  // The dotfile holds this machine's record with other details, which the hub keeps, and one more record.
  writeFileSync(guidancePath, JSON.stringify({ schemaVersion: 2, active: [{ ...record('tools'), confidence: 'high' }, record('editor')], retired: [] }))
  writeFileSync(annotationsPath, JSON.stringify({ schemaVersion: 1, records: { [fingerprint]: { confirmations: [confirmation], triggers: [], acknowledged: [], revocations: [] } } }))
  const dotfiles = () => [readFileSync(guidancePath, 'utf8'), readFileSync(annotationsPath, 'utf8')]
  const before = dotfiles()
  const env = { XDG_CONFIG_HOME: configHome }

  const first = await laptop.sync({ env })
  assert.equal(first.status, 0, first.stderr)
  assert.deepEqual(hub.exchanges[0].state.active.map(({ subjectKey, confidence }) => [subjectKey, confidence]), [['editor', 'high'], ['tools', 'high']])
  assert.deepEqual(hub.exchanges[0].state.annotations.records[fingerprint].confirmations, [confirmation])
  assert.equal(laptop.record('tools').confidence, 'medium')
  assert.equal(laptop.status('editor'), 'active')
  assert.equal(hub.receipts.length, 1)
  const seed = seedOf(laptop)
  assert.equal(seed.verified, true)
  assert.deepEqual(Object.keys(seed.manifest.details), [fingerprint])
  assert.deepEqual(seed.manifest.files, { retrieval: 'missing', proposals: 'missing' })
  assert.equal(statSync(join(laptop.guideRoot, 'sync-seed.json')).mode & 0o777, 0o600)
  assert.deepEqual(dotfiles(), before)

  // Once the seed is verified, a sync sends the store and its sync state only.
  writeFileSync(guidancePath, JSON.stringify({ schemaVersion: 2, active: [record('docs')], retired: [] }))
  const second = await laptop.sync({ env })
  assert.equal(second.status, 0, second.stderr)
  assert.equal(hub.state.active.some(({ subjectKey }) => subjectKey === 'docs'), false)
  assert.deepEqual(seedOf(laptop).manifest, seed.manifest)
})

test('a first sync that failed before the hub answered records its seed again on the next run', async (t) => {
  const hub = await fakeHub(t)
  const laptop = machine(t, hub)
  laptop.give({ active: [record('tools')] })
  hub.refuse = true
  assert.equal((await laptop.sync()).status, 1)
  assert.deepEqual(seedOf(laptop).manifest.files, { retrieval: 'missing', proposals: 'missing' })
  // The user changes standing guidance while the hub is down.
  const standing = await run(['standing', 'set', laptop.record('tools').id, '--guide-root', laptop.guideRoot])
  assert.equal(standing.status, 0, standing.stderr)
  hub.refuse = false
  await laptop.synced()
  assert.equal(seedOf(laptop).verified, true)
  assert.notEqual(seedOf(laptop).manifest.files.retrieval, 'missing')
})

test('a first sync that changes what the seed manifest records fails without a receipt', async (t) => {
  let projectFingerprint
  // Each fault runs inside the import, under the memory lock, as another writer's change would.
  const faults = {
    'a detail of a record': ({ files, state }) => { state.details[fingerprintFor({ scope: { kind: 'shared' }, subjectKey: 'tools', learning: record('tools').learning })] = '0'.repeat(64) },
    'retrieval.json': ({ files }) => writeFileSync(files.retrievalFile, '{}\n'),
    'proposals.json': ({ files }) => writeFileSync(files.proposalsFile, '{}\n'),
    'an annotation revocation': ({ files }) => {
      const annotations = JSON.parse(readFileSync(files.annotationsFile, 'utf8'))
      annotations.records[projectFingerprint].revocations = []
      writeFileSync(files.annotationsFile, JSON.stringify(annotations))
    },
  }
  for (const [name, fault] of Object.entries(faults)) {
    const hub = await fakeHub(t)
    const laptop = machine(t, hub)
    laptop.give({ active: [record('tools')] })
    // A project record's annotations are never sent, so only the manifest guards them.
    const { targetId } = laptop.cli('submit', '--input-json', JSON.stringify({
      schemaVersion: 1,
      decision: 'capture',
      confidence: 'high',
      scope: 'project',
      subjectKey: 'testing',
      learning: 'Run the focused test first.',
      explicitPreference: true,
      evidence: { summary: 'The user asked for focused tests.', pointers: [{ kind: 'conversation', client: 'codex', threadId: 'thread-1', turnId: 'turn-1' }] },
    })).result
    laptop.cli('unconfirm', '--id', targetId)
    projectFingerprint = targetId.replace('guidance', 'fingerprint')
    let imported = false
    const store = {
      ...syncStore,
      importSharedState: (options) => {
        const result = syncStore.importSharedState(options)
        imported = true
        if (name !== 'a detail of a record') fault({ files: options.paths })
        return result
      },
      localSharedState: (files) => {
        const state = syncStore.localSharedState(files)
        if (imported && name === 'a detail of a record') fault({ files, state })
        return state
      },
    }
    await assert.rejects(runSync({ guideRoot: laptop.guideRoot, post: hubPost(hub), store }), /seed manifest no longer matches/u, name)
    assert.equal(hub.receipts.length, 0, name)
    assert.equal(seedOf(laptop).verified, false, name)
    assert.equal(laptop.syncState().pending, true, name)
  }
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
