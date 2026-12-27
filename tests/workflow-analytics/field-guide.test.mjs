// The optional Field Guide section: Field Guide's export, the client's lane, the hub's table and
// page, and the compatibility table of the hub-split plan. `previous` is the last release without
// the section, read from Git history (CI checks out the full history).
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { appendFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { refreshAnalyticsExport } from '../../plugins/field-guide/skills/field-guide/scripts/analytics-export.mjs'
import { dateBefore, localDate } from '../../plugins/workflow-analytics/scripts/dream-calendar.mjs'
import { serializeEnvelope } from '../../plugins/workflow-analytics/scripts/dream-wire-schema.mjs'
import { fieldGuideBodies, serializeFieldGuideDay } from '../../plugins/workflow-analytics/scripts/field-guide-wire.mjs'
import { analyticsPages, analyticsSchema, dropMachine, hasFieldGuide, storeFieldGuide, storeIngest } from '../../plugins/workflow-analytics/scripts/hub-analytics.mjs'
import { runCli } from '../field-guide/nightly-fixture.mjs'
import { listenLocal, plugin, scratch, syntheticUi } from './client-fixture.mjs'
import { writeLegacyGuide } from './legacy-fixture.mjs'
import privateStrings from './private-strings.json' with { type: 'json' }

const repo = fileURLToPath(new URL('../../', import.meta.url))
const today = localDate(Date.now())
const [first, last] = [3, 1].map((days) => dateBefore({ date: today, days }))
const marker = 98765
const sync = { at: new Date().toISOString(), revision: marker, current: true, projects: false }
const counts = { eligiblePrompts: 4, scoredPrompts: 3, corrections: 1, captures: 2, misses: { shown: 1, notShown: 1, unknown: 0 }, store: { active: 5, candidate: 1, standing: 0, suppressed: 0 } }
const exportOf = (dates, extra = {}) => ({ version: 1, days: dates.map((date) => ({ date, ...counts })), sync, ...extra })

const previous = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'wa-previous-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const archive = execFileSync('git', ['archive', 'v6.71.1', 'plugins/workflow-analytics'], { cwd: repo, maxBuffer: 64 * 1024 * 1024 })
  execFileSync('tar', ['-x', '-C', dir], { input: archive })
  return join(dir, 'plugins/workflow-analytics')
}

const devHub = async (t, pluginDir = fileURLToPath(plugin)) => {
  // The installed shell isn't rebuilt until release. Test the new page contract with its matching shell.
  const root = mkdtempSync(join(tmpdir(), 'wa-shell-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const ui = pluginDir === fileURLToPath(plugin) ? ['--ui-dir', syntheticUi(root)] : []
  const child = spawn(process.execPath, [join(pluginDir, 'scripts/workflow-analytics-hub.mjs'), 'serve', '--dev', ...ui], { stdio: ['ignore', 'pipe', 'inherit'] })
  const lines = createInterface({ input: child.stdout })
  const [line] = await once(lines, 'line')
  lines.close()
  const hub = JSON.parse(line)
  t.after(async () => {
    child.kill()
    await once(child, 'exit').catch(() => {})
    rmSync(hub.stateDir, { recursive: true, force: true })
  })
  return hub
}

// A hub that records each POST by route and answers with `status(route, body)`.
const stubHub = async (t, status) => {
  const posts = []
  const server = createServer(async (request, response) => {
    if (request.method === 'GET') return response.end('{}')
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const body = Buffer.concat(chunks).toString('utf8')
    posts.push({ route: request.url, body })
    await hub.onPost?.(request.url)
    response.statusCode = status(request.url, JSON.parse(body))
    response.end(JSON.stringify({ recorded: true }))
  })
  const hub = { url: await listenLocal(t, server), posts, of: (route) => posts.filter((post) => post.route.endsWith(route)) }
  return hub
}

const fieldGuidePosts = (hub) => hub.of('/integrations/field-guide')
const postedDates = (hub) => fieldGuidePosts(hub).map(({ body }) => JSON.parse(body).date)
const exportPath = (machine) => join(machine.guideRoot, 'analytics-export.json')

// A client whose sources come from a Field Guide root with migrated days, set up to push to `url`.
const fieldGuideClient = async (t, { url, value = exportOf([first, last]), script } = {}) => {
  const client = scratch(t)
  const { machine } = client
  writeLegacyGuide({ machine, since: first, dates: [first, last] })
  if (value !== undefined) writeFileSync(exportPath(machine), typeof value === 'string' ? value : JSON.stringify(value))
  const run = async (...args) => {
    const result = await (script ? runCli({ machine, script, args: [...args, '--root', client.root] }) : client.run(args))
    assert.equal(result.status, 0, result.stderr)
    return JSON.parse(result.stdout)
  }
  const setup = await run('setup', '--hub', url, '--push', '--dev', '--sources-from-field-guide', machine.guideRoot, '--no-enable')
  await run('import-field-guide')
  return { ...client, cli: run, setup }
}

const lane = (root) => {
  const db = new DatabaseSync(join(root, 'ledger.db'))
  try {
    return JSON.parse(db.prepare("SELECT value FROM client_state WHERE name = 'fieldGuideLane'").get()?.value ?? 'null')
  } finally {
    db.close()
  }
}
const setLane = (root, value) => {
  const db = new DatabaseSync(join(root, 'ledger.db'))
  db.prepare("UPDATE client_state SET value = ? WHERE name = 'fieldGuideLane'").run(JSON.stringify(value))
  db.close()
}

// A legacy guide whose first date was rescored: a newer copy of its row, changed by `change`.
const rescoredGuide = (t, change) => {
  const { machine } = scratch(t)
  writeLegacyGuide({ machine, since: first, dates: [first, last] })
  const metrics = join(machine.guideRoot, 'dream', 'metrics.jsonl')
  const latest = JSON.parse(readFileSync(metrics, 'utf8').trim().split('\n').at(-2))
  appendFileSync(metrics, `${JSON.stringify({ ...latest, ...change })}\n`)
  return machine
}

test("Field Guide's export holds numbers only and passes the client's closed schema", (t) => {
  // A rescored row with private text in the fields the export must not copy.
  const machine = rescoredGuide(t, { model: { name: privateStrings[5] }, by_source: { [privateStrings[1]]: {} }, night: privateStrings[0] })
  assert.equal(refreshAnalyticsExport({ guideRoot: machine.guideRoot, sync }), 'written')
  // A nightly run keeps the last sync block.
  assert.equal(refreshAnalyticsExport({ guideRoot: machine.guideRoot }), 'written')
  const text = readFileSync(exportPath(machine), 'utf8')
  for (const value of privateStrings) assert.ok(!text.includes(value), value)
  const written = JSON.parse(text)
  assert.deepEqual(written.sync, sync)
  // The rescored first date keeps its last row; the audit row is left out.
  assert.deepEqual(written.days.map(({ date, eligiblePrompts }) => [date, eligiblePrompts]), [[first, 2], [last, 2]])
  assert.deepEqual([...fieldGuideBodies(exportPath(machine)).keys()], [first, last])
})

test('the sync rides on a retained date, and a malformed sync time is refused without an exception', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wa-carrier-'))
  try {
    const path = join(dir, 'analytics-export.json')
    writeFileSync(path, JSON.stringify(exportOf([dateBefore({ date: today, days: 200 })])))
    const bodies = fieldGuideBodies(path)
    assert.equal(JSON.parse(bodies.get(localDate(Date.parse(sync.at)))).sync.revision, marker)
    assert.equal(JSON.parse(bodies.get(dateBefore({ date: today, days: 200 }))).sync, null)
    writeFileSync(path, JSON.stringify(exportOf([last], { sync: { ...sync, at: '2026-13-01T00:00:00.000Z' } })))
    assert.throws(() => fieldGuideBodies(path), /does not match version 1/u)
    assert.throws(() => serializeFieldGuideDay({ date: last, day: null, sync: { ...sync, at: '2026-13-01T00:00:00.000Z' } }), /invalid Field Guide day/u)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a nightly run drops an invalid sync block and a date that is not on the calendar", (t) => {
  const machine = rescoredGuide(t, { date: '2026-02-30' })
  for (const invalid of [{ ...sync, at: privateStrings[0] }, { ...sync, extra: 1 }, { ...sync, revision: -1 }, 'text']) {
    writeFileSync(exportPath(machine), JSON.stringify({ version: 1, days: [], sync: invalid }))
    assert.equal(refreshAnalyticsExport({ guideRoot: machine.guideRoot }), 'written')
    const written = JSON.parse(readFileSync(exportPath(machine), 'utf8'))
    assert.equal(written.sync, null)
    assert.deepEqual(written.days.map(({ date }) => date), [first, last])
  }
  writeFileSync(exportPath(machine), JSON.stringify({ version: 1, days: [], sync }))
  refreshAnalyticsExport({ guideRoot: machine.guideRoot })
  assert.deepEqual(JSON.parse(readFileSync(exportPath(machine), 'utf8')).sync, sync)
})

test('setup records the export only while sources come from a Field Guide root that holds one', async (t) => {
  const { machine, cli } = scratch(t)
  writeLegacyGuide({ machine, since: first, dates: [first, last] })
  const fromGuide = ['--sources-from-field-guide', machine.guideRoot, '--no-enable']
  assert.equal((await cli('setup', ...fromGuide)).integrations, undefined)
  writeFileSync(exportPath(machine), JSON.stringify(exportOf([last])))
  const expected = { fieldGuide: exportPath(machine) }
  assert.deepEqual((await cli('setup', ...fromGuide, '--dry-run')).integrations, expected)
  assert.deepEqual((await cli('setup', ...fromGuide)).integrations, expected)
  assert.deepEqual((await cli('setup', '--no-enable')).integrations, expected)
  assert.equal((await cli('setup', '--source', machine.personal, '--no-enable')).integrations, undefined)
  assert.deepEqual((await cli('status')).fieldGuide, { status: 'off', rejected: [] })
})

test('new client, old hub: the lane reads unsupported once a day and core days are sent and stay sent', async (t) => {
  const old = await devHub(t, previous(t))
  const { cli, root } = await fieldGuideClient(t, { url: old.url })
  const pushed = await cli('push', '--dev')
  assert.deepEqual([pushed.status, pushed.sent > 0, pushed.fieldGuide.status], ['up-to-date', true, 'unsupported'])
  assert.deepEqual((await cli('status', '--dev')).fieldGuide, { status: 'unsupported', rejected: [] })
  const again = await cli('push', '--dev')
  assert.deepEqual([again.status, again.sent, again.fieldGuide.status], ['up-to-date', 0, 'unsupported'])
  // The next day the lane tries the hub again.
  setLane(root, { ...lane(root), unsupported: { origin: old.url, date: dateBefore({ date: today, days: 1 }) } })
  assert.equal((await cli('push', '--dev')).fieldGuide.status, 'unsupported')
  assert.equal(lane(root).unsupported.date, today)
})

const setLease = (root, pid) => {
  const db = new DatabaseSync(join(root, 'ledger.db'))
  db.prepare("INSERT INTO client_state (name, value) VALUES ('fieldGuideLease', ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value")
    .run(JSON.stringify({ pid, at: Date.now() }))
  db.close()
}

test("a running lane's lease queues only the lane, and a crashed lane's lease is reclaimed", async (t) => {
  const hub = await stubHub(t, () => 200)
  const { cli, root } = await fieldGuideClient(t, { url: hub.url })
  setLease(root, process.pid)
  const held = await cli('push', '--dev')
  assert.deepEqual([held.status, held.sent > 0, held.fieldGuide.status], ['up-to-date', true, 'queued'])
  assert.equal(fieldGuidePosts(hub).length, 0)
  const crashed = spawn(process.execPath, ['-e', ''])
  await once(crashed, 'exit')
  setLease(root, crashed.pid)
  assert.equal((await cli('push', '--dev')).fieldGuide.status, 'up-to-date')
  assert.deepEqual(postedDates(hub), [first, last])
})

test('a lane marked unsupported today sends nothing until the next day', async (t) => {
  const hub = await stubHub(t, () => 200)
  const { cli, root } = await fieldGuideClient(t, { url: hub.url })
  await cli('push', '--dev')
  assert.equal(fieldGuidePosts(hub).length, 2)
  setLane(root, { ...lane(root), delivered: {}, unsupported: { origin: hub.url, date: today } })
  assert.equal((await cli('push', '--dev')).fieldGuide.status, 'unsupported')
  assert.equal(fieldGuidePosts(hub).length, 2)
})

test('old client, new hub: no Field Guide rows, no link, and the three core pages render', async (t) => {
  const hub = await devHub(t)
  const old = previous(t)
  await fieldGuideClient(t, { url: hub.url, script: join(old, 'scripts/workflow-analytics.mjs') }).then(({ cli }) => cli('push', '--dev'))
  for (const path of ['/overview', '/log', '/reports', '/field-guide']) {
    const response = await fetch(`${hub.url}${path}`)
    assert.equal(response.status, 200, path)
    const data = JSON.parse(/<script type="application\/json" id="hub-page-data">(.*?)<\/script>/su.exec(await response.text())[1])
    assert.deepEqual(data.nav, { fieldGuide: false }, path)
    if (path === '/overview') assert.equal(data.machines.length, 1)
    if (path === '/field-guide') assert.deepEqual([data.machines, data.weeks], [[], []])
  }
  const db = new DatabaseSync(join(hub.stateDir, 'hub.db'), { readOnly: true })
  t.after(() => db.close())
  assert.equal(db.prepare('SELECT count(*) AS n FROM integration_field_guide').get().n, 0)
})

const day = (date) => ({
  kind: 'day', date, collectorRelease: '6.72.0', interactiveSessions: 1, eligibleSessions: 1,
  typedPrompts: 5, eligiblePrompts: 4, scheduledRuns: 0, excluded: { opening: 0, 'outside-sources': 0 },
})
const fieldGuideRow = (date) => serializeFieldGuideDay({ date, day: counts, sync: null })

test('a hub rolled back after rows arrived ignores the table and serves the core pages', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'wa-rollback-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'hub.db')
  const db = new DatabaseSync(path)
  db.exec(analyticsSchema)
  storeIngest({ db, machine: 'machine-a', text: serializeEnvelope({ date: last, rows: [day(last)] }), now: Date.now() })
  storeFieldGuide({ db, machine: 'machine-a', text: fieldGuideRow(last) })
  db.close()
  const old = await import(join(previous(t), 'scripts/hub-analytics.mjs'))
  const reopened = new DatabaseSync(path)
  t.after(() => reopened.close())
  reopened.exec(old.analyticsSchema)
  // The previous release still ingests core days into the tables this release left as they were.
  old.storeIngest({ db: reopened, machine: 'machine-b', text: serializeEnvelope({ date: first, rows: [day(first)] }), now: Date.now() })
  assert.equal(old.dreamOnHub({ db: reopened, now: Date.now(), reportHour: 0, ifDue: false }).status, 'published')
  assert.deepEqual(Object.keys(old.analyticsPages), ['/overview', '/log', '/reports'])
  assert.deepEqual(old.analyticsPages['/overview'](reopened).machines.map(({ label }) => label), ['machine-a', 'machine-b'])
  assert.equal(old.analyticsPages['/log'](reopened).activity.length, 0)
  assert.equal(old.analyticsPages['/reports'](reopened).reports.length, 1)
  assert.equal(reopened.prepare('SELECT count(*) AS n FROM integration_field_guide').get().n, 1)
})

test('with the integration off, or its export missing or corrupt, core envelopes are byte-identical', async (t) => {
  const hub = await stubHub(t, () => 200)
  const { cli, root, machine } = await fieldGuideClient(t, { url: hub.url, value: null })
  assert.equal((await cli('setup', '--no-enable', '--dev', '--source', machine.personal)).integrations, undefined)
  await cli('outbox', '--dev')
  const staged = Object.fromEntries(readdirSync(join(root, 'outbox')).map((file) => [file.slice(0, -5), readFileSync(join(root, 'outbox', file), 'utf8')]))
  assert.ok(Object.keys(staged).length > 0)
  await cli('setup', '--no-enable', '--dev', '--sources-from-field-guide', machine.guideRoot)
  for (const [value, status] of [['{"version":1,', 'invalid-export'], [JSON.stringify(exportOf([last], { extra: 1 })), 'invalid-export']]) {
    writeFileSync(exportPath(machine), value)
    assert.deepEqual((await cli('setup', '--no-enable', '--dev', '--sources-from-field-guide', machine.guideRoot)).integrations, { fieldGuide: exportPath(machine) })
    assert.equal((await cli('status', '--dev')).fieldGuide.status, status)
  }
  rmSync(exportPath(machine))
  const pushed = await cli('push', '--dev')
  assert.equal(pushed.fieldGuide.status, 'missing')
  assert.deepEqual(Object.fromEntries(hub.of('/ingest/v1/push').map(({ body }) => [JSON.parse(body).date, body])), staged)
  assert.equal(fieldGuidePosts(hub).length, 0)
  assert.equal(existsSync(join(root, 'outbox-field-guide')), false)
})

test('drop --integration field-guide clears only that machine\'s Field Guide rows, and a plain drop clears both', (t) => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec(analyticsSchema)
  for (const machine of ['machine-a', 'machine-b']) {
    storeIngest({ db, machine, text: serializeEnvelope({ date: last, rows: [day(last)] }), now: Date.now() })
    storeFieldGuide({ db, machine, text: fieldGuideRow(last) })
  }
  assert.deepEqual(dropMachine({ db, machine: 'machine-a', integration: 'field-guide' }), { status: 'dropped', machine: 'machine-a', integration: 'field-guide', days: 1 })
  const rows = (table) => db.prepare(`SELECT machine FROM ${table} ORDER BY machine`).all().map(({ machine }) => machine)
  assert.deepEqual([rows('ingest_ledger'), rows('integration_field_guide')], [['machine-a', 'machine-b'], ['machine-b']])
  assert.deepEqual(dropMachine({ db, machine: 'machine-b' }), { status: 'dropped', machine: 'machine-b', days: 1, fieldGuideDays: 1 })
  assert.deepEqual([rows('ingest_ledger'), rows('integration_field_guide')], [['machine-a'], []])
})

test('a core day resent leaves that day\'s Field Guide row unchanged, and the reverse', (t) => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec(analyticsSchema)
  const machine = 'machine-a'
  const core = () => db.prepare('SELECT rows FROM ingest_ledger').get().rows
  const section = () => db.prepare('SELECT body FROM integration_field_guide').get().body
  storeIngest({ db, machine, text: serializeEnvelope({ date: last, rows: [day(last)] }), now: Date.now() })
  storeFieldGuide({ db, machine, text: fieldGuideRow(last) })
  const before = section()
  storeIngest({ db, machine, text: serializeEnvelope({ date: last, rows: [{ ...day(last), typedPrompts: 9 }] }), now: Date.now() })
  assert.equal(section(), before)
  const resent = core()
  storeFieldGuide({ db, machine, text: serializeFieldGuideDay({ date: last, day: { ...counts, captures: 7 }, sync: null }) })
  assert.equal(core(), resent)
  assert.equal(JSON.parse(section()).day.captures, 7)
})

test('after the section is turned off and its hub rows dropped, push --retry-rejected sends every date again', async (t) => {
  const hub = await stubHub(t, () => 200)
  const { cli, machine } = await fieldGuideClient(t, { url: hub.url })
  await cli('push', '--dev')
  assert.equal(fieldGuidePosts(hub).length, 2)
  await cli('setup', '--no-enable', '--dev', '--source', machine.personal)
  assert.equal((await cli('push', '--dev')).fieldGuide, undefined)
  // The hub's rows are dropped here; turning the section on again sends nothing by itself.
  await cli('setup', '--no-enable', '--dev', '--sources-from-field-guide', machine.guideRoot)
  await cli('push', '--dev')
  assert.equal(fieldGuidePosts(hub).length, 2)
  assert.deepEqual((await cli('push', '--dev', '--retry-rejected')).fieldGuide, { status: 'up-to-date', pending: 0, rejected: [] })
  assert.deepEqual(postedDates(hub).slice(2), [first, last])
})

test('a Field Guide POST held open does not hold back a core push', async (t) => {
  let competing
  const hub = await stubHub(t, () => 200)
  const { cli, run } = await fieldGuideClient(t, { url: hub.url })
  // The first Field Guide POST stays open while a second push runs.
  hub.onPost = async (route) => {
    if (route.endsWith('/field-guide') && !competing) competing = await run(['push', '--dev'])
  }
  await cli('push', '--dev')
  const second = JSON.parse(competing.stdout)
  assert.deepEqual([second.status, second.fieldGuide], ['up-to-date', { status: 'queued' }])
})

test('a lane with every date delivered still sends its newest date once a day, so a rolled-back hub reads unsupported', async (t) => {
  let answer = 200
  const hub = await stubHub(t, (route) => (route.endsWith('/field-guide') ? answer : 200))
  const { cli, root } = await fieldGuideClient(t, { url: hub.url })
  await cli('push', '--dev')
  assert.equal(fieldGuidePosts(hub).length, 2)
  answer = 404
  assert.equal((await cli('push', '--dev')).fieldGuide.status, 'up-to-date')
  assert.equal(fieldGuidePosts(hub).length, 2)
  setLane(root, { ...lane(root), sentOn: { origin: hub.url, date: dateBefore({ date: today, days: 1 }) } })
  assert.equal((await cli('push', '--dev')).fieldGuide.status, 'unsupported')
  assert.deepEqual(postedDates(hub).slice(2), [last])
})

test('a 400 rejects only that lane date; the others and the core lane are sent', async (t) => {
  const hub = await stubHub(t, (route, body) => (route.endsWith('/field-guide') && body.date === first ? 400 : 200))
  const { cli, machine } = await fieldGuideClient(t, { url: hub.url })
  const pushed = await cli('push', '--dev')
  assert.deepEqual([pushed.status, pushed.fieldGuide], ['up-to-date', { status: 'rejected', pending: 0, rejected: [first] }])
  assert.deepEqual(postedDates(hub), [first, last])
  assert.deepEqual((await cli('status', '--dev')).fieldGuide, { status: 'rejected', rejected: [first] })
  await cli('push', '--dev')
  assert.equal(fieldGuidePosts(hub).length, 2)
  // An hourly sync changes only the newest date's body, so only that date is sent again.
  writeFileSync(exportPath(machine), JSON.stringify(exportOf([first, last], { sync: { ...sync, revision: marker + 1 } })))
  await cli('push', '--dev')
  assert.deepEqual(postedDates(hub).slice(2), [last])
})

test('private strings planted in the export reach no outbox, hub database, or page', async (t) => {
  const stub = await stubHub(t, (route) => (route.endsWith('/field-guide') ? 503 : 200))
  const { cli, root, machine } = await fieldGuideClient(t, { url: stub.url })
  // Positive control: a valid export is staged and kept while the hub answers 503.
  assert.equal((await cli('push', '--dev')).fieldGuide.status, 'queued')
  const staged = () => ['outbox', 'outbox-field-guide'].flatMap((dir) => readdirSync(join(root, dir)).map((file) => readFileSync(join(root, dir, file), 'utf8')))
  assert.ok(staged().some((text) => text.includes(String(marker))))
  const valid = exportOf([last])
  for (const planted of [
    { ...valid, note: privateStrings[5] },
    { ...valid, sync: { ...sync, at: privateStrings[0] } },
    { ...valid, sync: { ...sync, current: privateStrings[3] } },
    { ...valid, days: [{ ...valid.days[0], date: privateStrings[4] }] },
    { ...valid, days: [{ ...valid.days[0], misses: { ...counts.misses, [privateStrings[1]]: 1 } }] },
    { ...valid, days: [{ ...valid.days[0], store: { ...counts.store, active: privateStrings[6] } }] },
  ]) {
    writeFileSync(exportPath(machine), JSON.stringify(planted))
    assert.equal((await cli('push', '--dev')).fieldGuide.status, 'invalid-export')
  }
  for (const text of [...staged(), ...stub.posts.map(({ body }) => body)]) {
    for (const value of privateStrings) assert.ok(!text.includes(value), value)
  }

  const hub = await devHub(t)
  const post = (body) => fetch(`${hub.url}/ingest/v1/integrations/field-guide`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  assert.equal((await post({ date: last, day: counts, sync })).status, 200)
  for (const body of [
    { date: last, day: counts, sync, note: privateStrings[5] },
    { date: last, day: null, sync: { ...sync, at: privateStrings[0] } },
    { date: privateStrings[4], day: counts, sync: null },
    { date: last, day: { ...counts, [privateStrings[1]]: 1 }, sync: null },
    { date: last, day: null, sync: null },
  ]) {
    const response = await post(body)
    assert.equal(response.status, 400)
    const text = await response.text()
    for (const value of privateStrings) assert.ok(!text.includes(value), value)
  }
  const page = await (await fetch(`${hub.url}/field-guide`)).text()
  const stored = ['hub.db', 'hub.db-wal'].map((file) => join(hub.stateDir, file)).filter(existsSync).map((file) => readFileSync(file, 'latin1')).join('')
  for (const text of [page, stored]) {
    assert.ok(text.includes(String(marker)))
    for (const value of privateStrings) assert.ok(!text.includes(value), value)
  }
})

test('the Field Guide page marks the highest revision, sums weeks, and the link follows retained rows', (t) => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec(analyticsSchema)
  const page = analyticsPages['/field-guide']
  assert.deepEqual(page(db), { machines: [], weeks: [] })
  const old = dateBefore({ date: today, days: 200 })
  storeFieldGuide({ db, machine: 'machine-c', text: serializeFieldGuideDay({ date: old, day: counts, sync: null }) })
  assert.equal(hasFieldGuide(db), false)
  storeFieldGuide({ db, machine: 'machine-a', text: serializeFieldGuideDay({ date: first, day: counts, sync: { ...sync, revision: 5 } }) })
  storeFieldGuide({ db, machine: 'machine-a', text: serializeFieldGuideDay({ date: last, day: counts, sync: null }) })
  storeFieldGuide({ db, machine: 'machine-b', text: serializeFieldGuideDay({ date: last, day: null, sync: { ...sync, revision: 7 } }) })
  assert.equal(hasFieldGuide(db), true)
  const { machines, weeks } = page(db)
  assert.deepEqual(machines.map(({ label, revision, highest }) => [label, revision, highest]), [['machine-a', 5, false], ['machine-b', 7, true]])
  const total = weeks.reduce((sum, week) => sum + week.captures, 0)
  assert.equal(total, 2 * counts.captures)
  assert.deepEqual(Object.keys(weeks[0]), ['week', 'captures', 'shown', 'notShown', 'unknown'])
})
