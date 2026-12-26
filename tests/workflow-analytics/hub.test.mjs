import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chmodSync, mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer, request } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { dateBefore, localDate } from '../../plugins/workflow-analytics/scripts/dream-calendar.mjs'
import { maxIngestBytes, serializeEnvelope } from '../../plugins/workflow-analytics/scripts/dream-wire-schema.mjs'
import { analyticsSchema, dreamOnHub, reportStatus, storeIngest } from '../../plugins/workflow-analytics/scripts/hub-analytics.mjs'
import { reviewSummary } from '../../plugins/workflow-analytics/scripts/dream-review-metrics.mjs'
import { validStatus } from '../../plugins/workflow-analytics/scripts/client-status.mjs'
import { startHub } from '../../plugins/workflow-analytics/scripts/workflow-analytics-hub.mjs'
import privateStrings from './private-strings.json' with { type: 'json' }
import { plantPrivateStrings, scratch as scratchClient } from './client-fixture.mjs'

const now = Date.now()
const night = localDate(now)
const date = dateBefore({ date: night, days: 1 })
const day = {
  kind: 'day', date, collectorRelease: '6.65.0', interactiveSessions: 1, eligibleSessions: 1,
  typedPrompts: 5, eligiblePrompts: 4, scheduledRuns: 0, excluded: { opening: 0, 'outside-sources': 0 },
}
const key = (char) => `k:${char.repeat(64)}`
const review = {
  kind: 'review-round', date, host: 'codex', session: key('a'), id: key('b'),
  reviewKind: 'review-loop', run: key('c'), round: 2, pr: key('d'),
  findings: { blocker: 1, should: 0, nit: 0 }, newFindings: { blocker: 1, should: 0 },
  preventable: { 'docs-drift': 1, 'pr-claims': 0, 'viewport-a11y': 0, 'tests-without-fix': 0 }, verdict: 'changes',
}
const envelope = { date, rows: [day, review] }

test('Sol outcomes accept only the five bounded counts and preserve legacy bytes', () => {
  assert.equal(serializeEnvelope(envelope), JSON.stringify(envelope))
  const counts = { accepted: 1, rejected: 2, duplicate: 3, unrelated: 4, regression: 5 }
  const encode = (outcomes, reviewKind = 'review-loop') => serializeEnvelope({ date, rows: [day, { ...review, reviewKind, outcomes }] })
  assert.deepEqual(JSON.parse(encode(counts)).rows[1].outcomes, counts)
  assert.equal(JSON.parse(encode(null)).rows[1].outcomes, null)
  for (const invalid of [{}, { ...counts, note: 'private' }, ...[-1, 0.5, 100, '1'].map((accepted) => ({ ...counts, accepted }))]) {
    assert.throws(() => encode(invalid), /fails at outcomes/u)
  }
  assert.throws(() => encode(counts, 'review-panel'), /unexpected fields/u)
})

test('a fresh analytics-only database publishes and expires both copies of old days', (t) => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec(analyticsSchema)
  const old = dateBefore({ date: night, days: 181 })
  for (const [machine, activity] of [['machine-a', date], ['machine-b', old]]) {
    const text = serializeEnvelope({ date: activity, rows: [{ ...day, date: activity }] })
    storeIngest({ db, machine, text, now })
  }
  assert.equal(dreamOnHub({ db, now, reportHour: 0, ifDue: false }).status, 'published')
  assert.deepEqual(reportStatus(db), { night, failed: false })
  assert.equal(dreamOnHub({ db, now, reportHour: 0, ifDue: false }).status, 'already-published')
  for (const table of ['ingest_ledger', 'ingest_metrics', 'ingest_machines']) {
    assert.deepEqual(db.prepare(`SELECT machine FROM ${table}`).all().map(({ machine }) => machine), ['machine-a'])
  }
  assert.equal(db.prepare("SELECT name FROM sqlite_schema WHERE name = 'revisions'").get(), undefined)
})

test('a failed metric write leaves the previous day intact', (t) => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec(analyticsSchema)
  const machine = 'machine-a'
  storeIngest({ db, machine, text: serializeEnvelope(envelope), now })
  db.exec("CREATE TRIGGER refuse_metrics BEFORE UPDATE ON ingest_metrics BEGIN SELECT RAISE(ABORT, 'test failure'); END")
  assert.throws(() => storeIngest({ db, machine, text: serializeEnvelope({ date, rows: [day] }), now }), /test failure/u)
  assert.deepEqual(JSON.parse(db.prepare('SELECT rows FROM ingest_ledger').get().rows), envelope.rows)
})

const gateHeaders = {
  host: 'localhost', 'x-forwarded-host': 'hub.example.ts.net', 'tailscale-user-login': 'user@example.invalid',
  'x-forwarded-for': '100.64.0.1', 'content-type': 'application/json',
}
const send = ({ socketPath, method = 'GET', path, extra = {}, body }) => new Promise((resolve, reject) => {
  const headers = { ...gateHeaders, ...extra }
  const text = body && JSON.stringify(body)
  if (text) headers['content-length'] = Buffer.byteLength(text)
  const req = request({ socketPath, method, path, headers }, (res) => {
    res.setEncoding('utf8')
    let text = ''
    res.on('data', (chunk) => { text += chunk })
    res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }))
    res.on('error', reject)
  })
  req.setTimeout(3000, () => req.destroy(new Error('test request timed out')))
  req.on('error', reject)
  req.end(text)
})

const hubConfig = (t) => {
  const scratch = mkdtempSync(join(tmpdir(), 'wa-hub-'))
  t.after(() => rmSync(scratch, { recursive: true, force: true }))
  return {
    host: 'hub.example.ts.net', logins: ['user@example.invalid'],
    machines: { nodeA: 'machine-a', nodeB: 'machine-b' },
    socket: join(scratch, 'hub.sock'), database: join(scratch, 'hub.db'),
  }
}

const push = (config, body, extra) => send({ socketPath: config.socket, method: 'POST', path: '/ingest/v1/push', body, extra })
const machineBHeaders = { 'x-forwarded-for': '100.64.0.3' }
const startTestHub = async (t, options) => {
  const hub = await startHub(options)
  t.after(() => { hub.server.close(); hub.db.close() })
  return hub
}

const syntheticUi = (root) => {
  const uiDirectory = join(root, 'ui')
  mkdirSync(join(uiDirectory, 'assets'), { recursive: true })
  const shell = '<!doctype html><html lang="en"><!-- hub-page-data --></html>'
  const asset = 'console.log("synthetic")\n'
  writeFileSync(join(uiDirectory, 'index.html'), shell)
  writeFileSync(join(uiDirectory, 'assets', 'app.js'), asset)
  writeFileSync(join(uiDirectory, 'manifest.json'), JSON.stringify({
    dataVersion: 1, sourceTree: 'a'.repeat(40),
    files: {
      'index.html': { contentType: 'text/html; charset=utf-8', sha256: createHash('sha256').update(shell).digest('hex') },
      'assets/app.js': { contentType: 'text/javascript; charset=utf-8', sha256: createHash('sha256').update(asset).digest('hex') },
    },
  }))
  return uiDirectory
}

const directoryNavHeaders = (referer) => ({
  'sec-fetch-site': 'same-site',
  'sec-fetch-mode': 'navigate',
  'sec-fetch-dest': 'document',
  'sec-fetch-user': '?1',
  referer,
})

test('the analytics hub gates exact routes and keeps private values out of storage and pages', async (t) => {
  const config = { ...hubConfig(t), labels: { 'machine-a': 'Desk A' } }
  const uiDirectory = syntheticUi(dirname(config.database))
  const { db } = await startTestHub(t, {
    config, uiDirectory,
    whois: (address) => ({ Node: { StableID: address === '100.64.0.1' ? 'nodeA' : 'unknown' } }),
  })
  const get = (path, extra) => send({ socketPath: config.socket, path, extra })
  for (const path of ['/memory', '/overview/', '/ingest/v1/push?x=1', '/ingest/v1/integrations/field-guide?x=1', '/sync/v1/exchange']) {
    assert.equal((await get(path)).status, 404, path)
  }
  for (const path of ['/ingest/v1/push', '/ingest/v1/integrations/field-guide']) assert.equal((await get(path)).status, 405, path)
  // The Field Guide route sits behind the same gate as the core route.
  const section = (extra) => send({
    socketPath: config.socket, method: 'POST', path: '/ingest/v1/integrations/field-guide', extra,
    body: { date, day: null, sync: { at: new Date(now).toISOString(), revision: 1, current: null, projects: false } },
  })
  assert.equal((await section({ 'x-forwarded-for': '100.64.0.2' })).status, 403)
  assert.equal((await section({ origin: 'https://hub.example.ts.net' })).status, 403)
  assert.equal((await section()).status, 200)
  assert.equal((await get('/report/v1/status')).status, 404)
  assert.equal((await get('/overview', { 'tailscale-user-login': 'other@example.invalid' })).status, 403)
  assert.equal((await get('/overview', { 'sec-fetch-site': 'cross-site' })).status, 403)
  assert.equal((await get('/overview', directoryNavHeaders('https://hub.example.ts.net:8443/'))).status, 403)
  assert.equal((await get('/overview', { 'x-forwarded-for': '100.64.0.2' })).status, 200)
  assert.equal((await push(config, envelope, { 'x-forwarded-for': '100.64.0.2' })).status, 403)
  assert.equal((await push(config, envelope, { origin: 'https://hub.example.ts.net' })).status, 403)
  assert.equal((await push(config, envelope, { 'content-type': 'text/plain' })).status, 415)
  assert.equal((await push(config, { date, rows: [day], padding: 'a'.repeat(maxIngestBytes) })).status, 413)
  for (const candidate of [
    ...privateStrings.map((value) => ({ date, rows: [{ ...day, collectorRelease: value }] })),
    { date, rows: [day, { ...review, reviewKind: 'sol-loop' }] },
    { date, rows: [day, { ...review, preventable: { ...review.preventable, [privateStrings[0]]: 1 } }] },
    { date, rows: [day, { kind: 'prompt', date, text: privateStrings[5] }] },
    { date, rows: [{ ...day, guidance: privateStrings[6] }] },
    { date, rows: [{ ...day, [privateStrings[4]]: 1 }] },
  ]) {
    assert.throws(() => serializeEnvelope(candidate), /wire row/u)
    const response = await push(config, candidate)
    assert.equal(response.status, 400)
    for (const value of privateStrings) assert.ok(!response.text.includes(value))
  }
  assert.equal((await push(config, envelope)).status, 200)
  assert.equal((await push(config, { date, rows: [{ ...day, typedPrompts: 7 }, review] })).status, 200)
  const client = scratchClient(t)
  await client.setup()
  plantPrivateStrings(client)
  await client.cli('collect', '--night', night)
  await client.cli('outbox')
  const staged = readFileSync(join(client.root, 'outbox', `${date}.json`), 'utf8')
  for (const value of privateStrings) assert.ok(!staged.includes(value))
  assert.equal((await push(config, JSON.parse(staged))).status, 200)
  dreamOnHub({ db, now, reportHour: 0, ifDue: false })
  assert.deepEqual(JSON.parse((await get('/report/v1/status')).text), { night, failed: false })
  assert.equal((await get('/report/v1/status', { 'sec-fetch-site': 'same-origin' })).status, 403)
  const ledger = db.prepare('SELECT * FROM ingest_ledger').all()
  assert.equal(ledger.length, 1)
  assert.equal(ledger[0].machine, 'machine-a')
  for (const path of ['/overview', '/review-loops', '/log', '/reports']) {
    const page = await get(path)
    assert.equal(page.status, 200)
    assert.match(page.headers['content-security-policy'], /style-src-attr 'none'/u)
    // Pages keep the stored label and carry the configured display name beside it.
    assert.match(page.text, /"names":\{"machine-a":"Desk A"\}/u)
    const data = JSON.parse(/<script type="application\/json" id="hub-page-data">(.*?)<\/script>/su.exec(page.text)[1])
    const rows = { '/overview': data.machines, '/review-loops': null, '/log': data.activity, '/reports': data.reports?.[0]?.machines }[path]
    if (rows) assert.ok(rows.some(({ machine, label }) => (machine ?? label) === 'machine-a'), path)
    assert.doesNotMatch(page.text, /k:[0-9a-f]{64}/u)
    for (const value of privateStrings) assert.ok(!page.text.includes(value))
  }
  for (const file of [config.database, config.database + '-wal']) {
    const bytes = readFileSync(file)
    for (const value of privateStrings) assert.ok(!bytes.includes(value))
  }
})


test('only an authenticated directory click can open Overview across ports', async (t) => {
  const config = { ...hubConfig(t), directoryPort: 8443 }
  const { db } = await startTestHub(t, {
    config, uiDirectory: syntheticUi(dirname(config.database)), whois: () => ({ Node: { StableID: 'nodeA' } }),
  })
  dreamOnHub({ db, now, reportHour: 0, ifDue: false })
  const nav = directoryNavHeaders('https://hub.example.ts.net:8443/')
  const get = (path, extra = nav) => send({ socketPath: config.socket, path, extra })
  const allowed = await get('/overview')
  assert.equal(allowed.status, 200)
  assert.match(allowed.text, /id="hub-page-data"/u)
  assert.match(allowed.headers['content-security-policy'], /frame-ancestors 'none'/u)
  assert.equal(allowed.headers['cross-origin-opener-policy'], 'same-origin')
  assert.equal(allowed.headers['cross-origin-resource-policy'], 'same-origin')
  assert.equal(allowed.headers['referrer-policy'], 'no-referrer')

  for (const path of ['/', '/review-loops', '/log', '/reports', '/assets/app.js', '/report/v1/status']) {
    assert.equal((await get(path)).status, 403, path)
  }
  assert.equal((await get('/overview?from=directory')).status, 404)
  assert.equal((await push(config, envelope, nav)).status, 403)
  assert.equal((await send({ socketPath: config.socket, method: 'POST', path: '/overview', extra: nav })).status, 405)
  assert.equal((await send({ socketPath: config.socket, path: '/overview', extra: nav, body: {} })).status, 400)
  assert.equal((await get('/report/v1/status', {})).status, 200)
  assert.equal((await get('/overview', { 'sec-fetch-site': 'none' })).status, 200)
  assert.equal((await get('/assets/app.js', { 'sec-fetch-site': 'same-origin' })).status, 200)

  for (const [name, values] of Object.entries({
    'tailscale-user-login': ['other@example.invalid'],
    'x-forwarded-host': ['other.example.ts.net'],
    'sec-fetch-site': ['cross-site'],
    'sec-fetch-mode': ['cors', 'no-cors'],
    'sec-fetch-dest': ['iframe', 'object', 'empty', 'script'],
    'sec-fetch-user': ['?0', ''],
    origin: ['https://hub.example.ts.net:8443', 'https://hub.example.ts.net', 'null', ''],
    referer: [
      'https://hub.example.ts.net:8443', 'https://hub.example.ts.net:8443/apps', 'https://hub.example.ts.net:8443/?query',
      'https://user@hub.example.ts.net:8443/', 'http://hub.example.ts.net:8443/', 'https://hub.example.ts.net/',
      'https://hub.example.ts.net:9443/', 'https://sibling.example.ts.net:8443/', 'https://unrelated.example.invalid:8443/',
    ],
  })) {
    for (const value of values) assert.equal((await get('/overview', { ...nav, [name]: value })).status, 403, name + '=' + value)
  }
  for (const [name, value] of Object.entries(nav)) {
    const headers = { ...nav }
    delete headers[name]
    if (name !== 'sec-fetch-site') assert.equal((await get('/overview', headers)).status, 403, 'missing ' + name)
    assert.equal((await get('/overview', { ...nav, [name]: [value, value] })).status, 403, 'duplicate ' + name)
    assert.equal((await get('/overview', { ...nav, [name]: value + ', ' + value })).status, 403, 'comma ' + name)
  }
})

test('a directory navigation without a click signal offers a second tap without exposing Overview', async (t) => {
  const config = { ...hubConfig(t), directoryPort: 8443 }
  await startTestHub(t, { config, uiDirectory: syntheticUi(dirname(config.database)) })
  const nav = directoryNavHeaders('https://hub.example.ts.net:8443/')
  delete nav['sec-fetch-user']
  const get = (extra, path = '/overview') => send({ socketPath: config.socket, path, extra })
  const prompt = await get(nav)
  assert.equal(prompt.status, 403)
  assert.match(prompt.headers['content-type'], /^text\/html/u)
  assert.match(prompt.text, /<a href="\/overview">Open Analytics<\/a>/u)
  assert.doesNotMatch(prompt.text, /hub-page-data|<script|http-equiv|user@example|hub\.example/iu)
  assert.equal(prompt.headers['cache-control'], 'no-store')
  assert.equal(prompt.headers['referrer-policy'], 'no-referrer')
  assert.match(prompt.headers['content-security-policy'], /default-src 'none'.*frame-ancestors 'none'/u)
  const opened = await get({ 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' })
  assert.equal(opened.status, 200)
  assert.match(opened.text, /id="hub-page-data"/u)

  for (const extra of [
    { 'sec-fetch-user': '?0' }, { 'sec-fetch-user': '' }, { 'sec-fetch-user': ['?1', '?1'] },
    { 'sec-fetch-dest': 'iframe' }, { 'sec-fetch-mode': 'cors' }, { 'sec-fetch-site': 'cross-site' },
    { referer: 'https://hub.example.ts.net:9443/' }, { origin: 'null' },
    { 'tailscale-user-login': 'other@example.invalid' },
  ]) {
    const rejected = await get({ ...nav, ...extra })
    assert.equal(rejected.status, 403)
    assert.match(rejected.headers['content-type'], /^application\/json/u)
  }
  for (const path of ['/', '/review-loops', '/assets/app.js', '/report/v1/status']) {
    assert.match((await get(nav, path)).headers['content-type'], /^application\/json/u, path)
  }
})

test('directory links use the directory port even when the hub has a custom port', async (t) => {
  for (const [directoryPort, referer] of [[443, 'https://hub.example.ts.net/'], [9443, 'https://hub.example.ts.net:9443/']]) {
    const config = { ...hubConfig(t), host: 'hub.example.ts.net:8443', directoryPort }
    await startTestHub(t, { config, uiDirectory: syntheticUi(dirname(config.database)) })
    const get = (extra) => send({ socketPath: config.socket, path: '/overview', extra: { 'x-forwarded-host': config.host, ...extra } })
    assert.equal((await get(directoryNavHeaders(referer))).status, 200)
    assert.equal((await get(directoryNavHeaders('https://hub.example.ts.net:8443/'))).status, 403)
    assert.equal((await get({ 'sec-fetch-site': 'same-origin', origin: 'https://hub.example.ts.net:8443' })).status, 200)
    assert.equal((await get({ 'sec-fetch-site': 'same-origin', origin: 'https://hub.example.ts.net' })).status, 403)
  }
})

test('HTTP ingest accepts the retention window with two days of time-zone skew at each end', async (t) => {
  const config = hubConfig(t)
  t.mock.method(Date, 'now', () => now)
  await startTestHub(t, { config, whois: () => ({ Node: { StableID: 'nodeA' } }) })
  for (const [offset, expectedStatus] of [[183, 400], [-3, 400], [182, 200], [180, 200], [-2, 200]]) {
    const activity = dateBefore({ date: night, days: offset })
    const response = await push(config, { date: activity, rows: [{ ...day, date: activity }] })
    assert.equal(response.status, expectedStatus, activity)
  }
})

test('a client accepts a report night up to two days after its own date', () => {
  const ahead = (days) => validStatus({ night: dateBefore({ date: night, days: -days }), failed: false })
  assert.deepEqual([ahead(0), ahead(2), ahead(3)], [true, true, false])
})

test('the hub opens only a regular database file in a private folder', async (t) => {
  const config = hubConfig(t)
  const target = join(dirname(config.database), 'elsewhere.db')
  writeFileSync(target, '')
  symlinkSync(target, config.database)
  // A hub that starts anyway is closed, so the failure is reported instead of hanging the run.
  await assert.rejects(startTestHub(t, { config, whois: () => ({}) }), /must exist as a regular file/u)
})

test('the hub makes a world-readable database and its WAL files owner-only', async (t) => {
  const config = hubConfig(t)
  const existing = new DatabaseSync(config.database)
  existing.exec('PRAGMA journal_mode = WAL; CREATE TABLE kept (id INTEGER)')
  const sidecars = [config.database + '-wal', config.database + '-shm']
  for (const file of [config.database, ...sidecars]) chmodSync(file, 0o644)
  await startTestHub(t, { config, whois: () => ({}) })
  existing.close()
  for (const file of [config.database, ...sidecars]) assert.equal(statSync(file).mode & 0o777, 0o600, file)
})

test('the bare root redirects to the overview behind the page checks', async (t) => {
  const config = hubConfig(t)
  await startTestHub(t, { config, whois: () => ({ Node: { StableID: 'nodeA' } }) })
  const root = await send({ socketPath: config.socket, path: '/' })
  assert.equal(root.status, 302)
  assert.equal(root.headers.location, '/overview')
  assert.equal((await send({ socketPath: config.socket, path: '/', extra: { 'tailscale-user-login': 'other@example.invalid' } })).status, 403)
  assert.equal((await send({ socketPath: config.socket, path: '/', extra: { 'sec-fetch-site': 'cross-site' } })).status, 403)
  assert.equal((await send({ socketPath: config.socket, method: 'POST', path: '/' })).status, 405)
})

// A hub at a fixed time that sees two machines: the default peer and `machineBHeaders`.
const twoMachineHub = async (t) => {
  const config = hubConfig(t)
  t.mock.method(Date, 'now', () => now)
  const { db } = await startTestHub(t, {
    config, whois: (address) => ({ Node: { StableID: address === '100.64.0.1' ? 'nodeA' : 'nodeB' } }),
  })
  return { config, db }
}

test('HTTP ingest caps each machine at 240 pushes an hour and keeps same-date rows separate', async (t) => {
  const { config, db } = await twoMachineHub(t)
  for (let attempt = 1; attempt <= 240; attempt += 1) {
    assert.equal((await push(config, envelope)).status, 200, `push ${attempt}`)
  }
  assert.equal((await push(config, envelope)).status, 429)
  const second = { date, rows: [{ ...day, typedPrompts: 9 }] }
  assert.equal((await push(config, second, machineBHeaders)).status, 200)
  const ledger = db.prepare('SELECT machine, rows FROM ingest_ledger WHERE date = ? ORDER BY machine').all(date)
  assert.deepEqual(ledger.map(({ machine, rows }) => [machine, JSON.parse(rows)]), [
    ['machine-a', envelope.rows], ['machine-b', second.rows],
  ])
})

test('the Field Guide route has its own hourly window and keeps each machine\'s rows for a date apart', async (t) => {
  const { config, db } = await twoMachineHub(t)
  const counts = { eligiblePrompts: 4, scoredPrompts: 3, corrections: 1, captures: 1, misses: { shown: 0, notShown: 1, unknown: 0 }, store: { active: 2, candidate: 0, standing: 0, suppressed: 0 } }
  const section = (body, extra) => send({ socketPath: config.socket, method: 'POST', path: '/ingest/v1/integrations/field-guide', body, extra })
  const first = { date, day: counts, sync: null }
  for (let attempt = 1; attempt <= 240; attempt += 1) assert.equal((await push(config, envelope)).status, 200, `push ${attempt}`)
  assert.equal((await push(config, envelope)).status, 429)
  for (let attempt = 1; attempt <= 240; attempt += 1) assert.equal((await section(first)).status, 200, `section ${attempt}`)
  assert.equal((await section(first)).status, 429)
  const second = { date, day: { ...counts, captures: 7 }, sync: null }
  assert.equal((await section(second, machineBHeaders)).status, 200)
  const rows = db.prepare('SELECT machine, body FROM integration_field_guide WHERE date = ? ORDER BY machine').all(date)
  assert.deepEqual(rows.map(({ machine, body }) => [machine, JSON.parse(body)]), [['machine-a', first], ['machine-b', second]])
})

test('HTTP ingest rejects a JSON __proto__ field and writes no ledger row', async (t) => {
  const config = hubConfig(t)
  const { db } = await startTestHub(t, { config, whois: () => ({ Node: { StableID: 'nodeA' } }) })
  const row = { ...day, ['__proto__']: { typedPrompts: 99 } }
  assert.equal((await push(config, { date, rows: [row] })).status, 400)
  assert.equal(db.prepare('SELECT count(*) AS count FROM ingest_ledger').get().count, 0)
})

test('a truncated whois response returns 403 and leaves the hub running', async (t) => {
  const config = hubConfig(t)
  config.tailscaleSocket = join(dirname(config.socket), 'whois.sock')
  const fake = createServer((_, response) => {
    response.writeHead(200, { 'content-length': 128 })
    response.write('{', () => response.socket?.end())
  })
  t.after(() => fake.close())
  await new Promise((resolve, reject) => {
    fake.once('error', reject)
    fake.listen(config.tailscaleSocket, resolve)
  })
  await startTestHub(t, { config })
  assert.equal((await push(config, envelope)).status, 403)
  assert.equal((await push(config, envelope)).status, 403)
})

test('weekly budget hits require the full limit without approval or arbitration, once per loop', () => {
  const rows = (run, rounds) => rounds.map((round) => ({ ...review, run, round }))
  const loops = [...rows('docs', [1, 2, 2]), ...rows('code', [1, 2, 3]), ...rows('short', [1, 2, 2]),
    ...rows('approved', [1, 2]), ...rows('disputed', [1, 2, 3]), { ...review, reviewKind: 'review-panel' }]
  const evidence = new Map([
    ['docs', { budget: 2, approved: false, arbiterCalls: 0 }],
    ['code', { budget: 3, approved: false, arbiterCalls: 0 }],
    ['short', { budget: 3, approved: false, arbiterCalls: 0 }],
    ['approved', { budget: 2, approved: true, arbiterCalls: 0 }],
    ['disputed', { budget: 3, approved: false, arbiterCalls: 2 }],
  ])
  assert.equal(reviewSummary(rows('docs', [1, 2]), evidence).share_hit_budget, 1)
  assert.equal(reviewSummary(rows('disputed', [1, 2, 3]), evidence).share_hit_budget, 0)
  const summary = reviewSummary(loops, evidence)
  assert.equal(summary.share_hit_budget, 0.4)
  assert.equal(summary.arbiter_runs, 1)
  assert.equal(summary.arbiter_calls, 2)
})

test('incomplete evidence leaves the full cohort rate unknown, including legacy three-round runs', () => {
  const rows = [1, 2, 3].map((round) => ({ ...review, round }))
  const legacy = reviewSummary(rows)
  assert.equal(legacy.share_hit_budget, null)
  assert.equal(legacy.arbiter_calls, null)
  for (const missing of ['budget', 'approved', 'arbiterCalls']) {
    const partial = { budget: 3, approved: false, arbiterCalls: 0, [missing]: null }
    const evidence = new Map([[review.run, partial], ['known', { budget: 2, approved: true, arbiterCalls: 0 }]])
    const summary = reviewSummary([...rows, { ...review, run: 'known' }], evidence)
    assert.equal(summary.share_hit_budget, null, missing)
    assert.equal(summary.arbiter_runs, missing === 'arbiterCalls' ? null : 0, missing)
  }
})

test('review metrics handle both many runs and a long run without a call-argument limit', () => {
  const singleRounds = Array.from({ length: 140_000 }, (_, run) => ({ ...review, run, round: 1 }))
  assert.equal(reviewSummary(singleRounds).rounds_per_run.max, 1)
  const longRun = Array.from({ length: 140_000 }, (_, round) => ({ ...review, round: round + 1 }))
  const { review_loop_runs, rounds_per_run, share_hit_budget } = reviewSummary(singleRounds.concat(longRun))
  assert.equal(review_loop_runs, 140_001)
  assert.deepEqual(rounds_per_run, { mean: 2, median: 1, max: 140_000 })
  assert.equal(share_hit_budget, null)
})
