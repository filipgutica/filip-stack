import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { startHub } from '../../plugins/field-guide/skills/field-guide/scripts/field-guide-hub.mjs'
import { projectState, stateDigest } from '../../plugins/field-guide/skills/field-guide/scripts/sync-merge.mjs'
import { fieldGuideScript, runCli } from './nightly-fixture.mjs'
import { fieldGuideSkillRoot } from './plugin-paths.mjs'
import { scratchGuide } from './sync-fixture.mjs'

const hubScript = fileURLToPath(new URL('scripts/field-guide-hub.mjs', fieldGuideSkillRoot))
const at = '2026-01-01T00:00:00.000Z'
const fingerprint = `fingerprint:v1:${'f'.repeat(64)}`
const confirmationId = `annotation:v1:${'1'.repeat(64)}`
const annotations = (records = {}) => ({ schemaVersion: 1, records })
const record = { subjectKey: 'tools', linkedSubjects: [], learning: 'Keep tools current.', confidence: 'high', examples: [] }
const state = (fields = {}) => ({
  active: [record],
  retired: [],
  annotations: annotations({ [fingerprint]: { confirmations: [{ id: confirmationId, at, seen: [] }], triggers: [], acknowledged: [], revocations: [] } }),
  ...fields,
})
const exchange = (fields) => {
  const each = state(fields)
  return { subscriptions: [], state: { schemaVersion: 3, ...each }, digest: stateDigest(projectState(each)) }
}

// Tailscale addresses the fake whois knows. The renamed node keeps machine-a's name with a new ID.
const nodes = {
  '100.64.0.1': { Node: { StableID: 'node-stable-a', Name: 'machine-a' } },
  '100.64.0.2': { Node: { StableID: 'node-stable-new', Name: 'machine-a' } },
}
const whois = async (address) => {
  if (!Object.hasOwn(nodes, address)) throw new Error('unknown address')
  return nodes[address]
}

const startTestHub = async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'fgh-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const config = {
    host: 'hub.example.com',
    logins: ['user@example.com'],
    machines: { 'node-stable-a': 'machine-a' },
    socket: join(directory, 'hub.sock'),
    database: join(directory, 'hub.db'),
  }
  const hub = await startHub({ config, whois })
  t.after(() => new Promise((resolveClose) => hub.server.close(() => { hub.db.close(); resolveClose() })))
  return { ...hub, config, directory }
}

const gateHeaders = [
  ['Host', 'localhost'],
  ['X-Forwarded-Host', 'hub.example.com'],
  ['Tailscale-User-Login', 'user@example.com'],
  ['X-Forwarded-For', '100.64.0.1'],
  ['Content-Type', 'application/json'],
]

// Sends the request bytes exactly as given, so repeated headers reach the hub unfolded. A hub that
// does not answer within five seconds yields status 0. `framing` replaces the Content-Length line
// and body, for a declared length with no body or a chunked body.
const send = ({ socket, method = 'POST', path = '/sync/v1/exchange', headers = gateHeaders, body = exchange(), framing }) => new Promise((resolveSend, rejectSend) => {
  const text = body === undefined ? '' : JSON.stringify(body)
  const connection = connect(socket)
  let data = ''
  connection.setEncoding('utf8')
  connection.setTimeout(5000, () => connection.destroy())
  connection.on('data', (chunk) => { data += chunk })
  connection.on('close', () => {
    if (!data) return resolveSend({ status: 0, head: '', body: null })
    const [head, payload] = [data.slice(0, data.indexOf('\r\n\r\n')), data.slice(data.indexOf('\r\n\r\n') + 4)]
    return resolveSend({ status: Number(head.split(' ')[1]), head, body: payload ? JSON.parse(payload) : null })
  })
  connection.on('error', (error) => (error.code === 'EPIPE' || error.code === 'ECONNRESET' ? undefined : rejectSend(error)))
  const lines = headers.map(([name, value]) => `${name}: ${value}\r\n`).join('')
  connection.write(`${method} ${path} HTTP/1.1\r\n${lines}Connection: close\r\n${framing ?? `Content-Length: ${Buffer.byteLength(text)}\r\n\r\n${text}`}`)
})

const without = (name) => gateHeaders.filter(([each]) => each !== name)
const replacing = (name, value) => gateHeaders.map(([each, current]) => [each, each === name ? value : current])
const repeating = (name) => [...gateHeaders, gateHeaders.find(([each]) => each === name)]

test('the hub answers an enrolled machine and stores the gate’s label as the first delivery', async (t) => {
  const { server, db, config } = await startTestHub(t)
  const answered = await send({ socket: config.socket })
  assert.equal(answered.status, 200, JSON.stringify(answered.body))
  assert.equal(answered.body.revision, 1)
  assert.deepEqual(answered.body.state.active, [record])
  assert.deepEqual(answered.body.origins, { [confirmationId]: 'machine-a' })
  assert.equal(db.originOf(confirmationId), 'machine-a')
  assert.match(answered.head, /cache-control: no-store/iu)
  assert.doesNotMatch(answered.head, /access-control-/iu)

  const receipt = await send({ socket: config.socket, path: '/sync/v1/receipt', body: { revision: 1, digest: answered.body.digest } })
  assert.equal(receipt.status, 200)
  await send({ socket: config.socket, path: '/sync/v1/receipt', body: { revision: 1, digest: '0'.repeat(64) } })
  assert.deepEqual(db.receipts(), [{ machine: 'machine-a', revision: 1, digest: '0'.repeat(64), matched: false }])
  assert.equal(typeof server.address(), 'string')
})

test('the gate refuses each request that fails a rule, before reading its body', async (t) => {
  const { db, config } = await startTestHub(t)
  const refused = {
    'wrong Host': { headers: replacing('Host', 'hub.example.com') },
    'missing X-Forwarded-Host': { headers: without('X-Forwarded-Host') },
    'wrong X-Forwarded-Host': { headers: replacing('X-Forwarded-Host', 'other.example.com') },
    'missing login': { headers: without('Tailscale-User-Login') },
    'unlisted login': { headers: replacing('Tailscale-User-Login', 'someone@example.com') },
    'two logins in one header': { headers: replacing('Tailscale-User-Login', 'user@example.com, user@example.com') },
    'missing X-Forwarded-For': { headers: without('X-Forwarded-For') },
    'two forwarded addresses': { headers: replacing('X-Forwarded-For', '100.64.0.1, 100.64.0.9') },
    'unknown node': { headers: replacing('X-Forwarded-For', '100.64.0.7') },
    'renamed node': { headers: replacing('X-Forwarded-For', '100.64.0.2') },
    'repeated Host': { headers: repeating('Host') },
    'repeated X-Forwarded-Host': { headers: repeating('X-Forwarded-Host') },
    'repeated login': { headers: repeating('Tailscale-User-Login') },
    'repeated X-Forwarded-For': { headers: repeating('X-Forwarded-For') },
    'empty Origin': { headers: [...gateHeaders, ['Origin', '']] },
    'same-origin Origin': { headers: [...gateHeaders, ['Origin', 'https://hub.example.com']] },
    'Sec-Fetch-Site none': { headers: [...gateHeaders, ['Sec-Fetch-Site', 'none']] },
    'Sec-Fetch-Site same-origin': { headers: [...gateHeaders, ['Sec-Fetch-Site', 'same-origin']] },
  }
  for (const [name, request] of Object.entries(refused)) {
    const response = await send({ socket: config.socket, ...request })
    assert.equal(response.status, 403, `${name}: ${JSON.stringify(response.body)}`)
  }
  assert.equal(db.originOf(confirmationId), null)
})

test('the hub answers only its exact routes and methods', async (t) => {
  const { config } = await startTestHub(t)
  for (const path of ['/', '/memory', '/sync/v1/exchange/', '/sync/v1/exchange?x=1', '//sync/v1/exchange', '/sync/v1/Exchange']) {
    assert.equal((await send({ socket: config.socket, path })).status, 404, path)
  }
  for (const method of ['GET', 'HEAD', 'PUT', 'OPTIONS', 'DELETE']) {
    const response = await send({ socket: config.socket, method, body: method === 'GET' || method === 'HEAD' ? undefined : exchange() })
    assert.equal(response.status, 405, method)
  }
})

test('the hub refuses a body of the wrong type or size', async (t) => {
  const { config } = await startTestHub(t)
  const withType = (value) => [...without('Content-Type'), ...(value ? [['Content-Type', value]] : [])]
  assert.equal((await send({ socket: config.socket, headers: withType(null) })).status, 415)
  assert.equal((await send({ socket: config.socket, headers: withType('text/plain') })).status, 415)
  assert.equal((await send({ socket: config.socket, headers: [...gateHeaders, ['Content-Type', 'application/json']] })).status, 415)
  assert.equal((await send({ socket: config.socket, headers: withType('application/json; charset=utf-8') })).status, 200)
  assert.equal((await send({ socket: config.socket, framing: `Content-Length: ${5 * 1024 * 1024}\r\n\r\n` })).status, 413)
  const chunk = 'x'.repeat(1024 * 1024)
  const chunked = `Transfer-Encoding: chunked\r\n\r\n${`${chunk.length.toString(16)}\r\n${chunk}\r\n`.repeat(5)}0\r\n\r\n`
  assert.equal((await send({ socket: config.socket, framing: chunked })).status, 413)
})

test('the hub refuses a body with a standing, approval, proposal, or origin field anywhere', async (t) => {
  const { db, config } = await startTestHub(t)
  const confirmation = (extra) => annotations({ [fingerprint]: { confirmations: [{ id: confirmationId, at, seen: [], ...extra }], triggers: [], acknowledged: [], revocations: [] } })
  const bodies = {
    'top-level standing': { ...exchange(), standing: [] },
    'top-level approval': { ...exchange(), approval: 'proposal:1' },
    'top-level proposal': { ...exchange(), proposal: {} },
    'top-level origin': { ...exchange(), origin: 'machine-b' },
    'state origins': { ...exchange(), state: { ...exchange().state, origins: { [confirmationId]: 'machine-b' } } },
    'record standing': exchange({ active: [{ ...record, standing: true }] }),
    'record origin': exchange({ active: [{ ...record, origin: 'machine-b' }] }),
    'confirmation origin': exchange({ annotations: confirmation({ origin: 'machine-b' }) }),
    'confirmation approval': exchange({ annotations: confirmation({ approval: 'proposal:1' }) }),
    'annotation record proposal': exchange({ annotations: annotations({ [fingerprint]: { confirmations: [], triggers: [], acknowledged: [], revocations: [], proposal: {} } }) }),
    subscriptions: { ...exchange(), subscriptions: ['remote:example.com/owner/repo'] },
    'mismatched digest': { ...exchange(), digest: '0'.repeat(64) },
    'receipt origin': { path: '/sync/v1/receipt', body: { revision: 1, digest: '0'.repeat(64), origin: 'machine-b' } },
  }
  for (const [name, body] of Object.entries(bodies)) {
    const response = await send({ socket: config.socket, ...(body.path ? body : { body }) })
    assert.equal(response.status, 400, `${name}: ${JSON.stringify(response.body)}`)
  }
  assert.equal(db.originOf(confirmationId), null)
  assert.deepEqual(db.receipts(), [])
})

// Fails unless the hub refuses to start, and stops a hub that started anyway so the run ends.
const refusesToStart = async ({ config, pattern }) => {
  const started = await startHub({ config, whois }).then((hub) => hub, (error) => error)
  if (!(started instanceof Error)) {
    await new Promise((resolveClose) => started.server.close(resolveClose))
    started.db.close()
  }
  assert.ok(started instanceof Error, 'the hub started')
  assert.match(started.message, pattern)
}

test('the hub refuses to start unless only its user can enter the directories of its socket and database', async (t) => {
  const parent = mkdtempSync(join(tmpdir(), 'fgh-'))
  t.after(() => rmSync(parent, { recursive: true, force: true }))
  const config = (socketDirectory) => ({
    host: 'hub.example.com', logins: ['user@example.com'], machines: {}, socket: join(socketDirectory, 'hub.sock'), database: join(parent, 'hub.db'),
  })
  const open = join(parent, 'open')
  mkdirSync(open, { mode: 0o700 })
  chmodSync(open, 0o711)
  await refusesToStart({ config: config(open), pattern: /no one else can enter/u })
  const linked = join(parent, 'linked')
  const target = join(parent, 'target')
  mkdirSync(target, { mode: 0o700 })
  symlinkSync(target, linked)
  await refusesToStart({ config: config(linked), pattern: /not a link/u })
  writeFileSync(join(target, 'hub.sock'), '')
  await refusesToStart({ config: config(target), pattern: /exists and is not a socket/u })
  await refusesToStart({ config: { ...config(target), socket: join(target, 'x'.repeat(120)) }, pattern: /longer than 107 bytes/u })
  const socketDirectory = join(parent, 'socket')
  mkdirSync(socketDirectory, { mode: 0o700 })
  await refusesToStart({ config: { ...config(socketDirectory), database: join(open, 'hub.db') }, pattern: new RegExp(`${open} must be a directory`, 'u') })
})

test('the hub refuses an exchange that conflicts with its state and keeps its state unchanged', async (t) => {
  const { db, config } = await startTestHub(t)
  const first = await send({ socket: config.socket })
  assert.equal(first.status, 200)
  const changed = annotations({ [fingerprint]: { confirmations: [{ id: confirmationId, at: '2026-02-01T00:00:00.000Z', seen: [] }], triggers: [], acknowledged: [], revocations: [] } })
  const conflict = await send({ socket: config.socket, body: exchange({ active: [{ ...record, subjectKey: 'editor' }], annotations: changed }) })
  assert.equal(conflict.status, 409, JSON.stringify(conflict.body))
  assert.match(conflict.body.error, /conflicting data/u)
  const again = await send({ socket: config.socket })
  assert.deepEqual(again.body, first.body)
  assert.equal(db.originOf(confirmationId), 'machine-a')
})

test('the hub binds a TCP port only with --dev', async () => {
  for (const args of [['serve', '--port', '8080'], ['serve', '--config', '/nonexistent.json', '--port', '8080'], ['serve', '--dev', '--config', '/nonexistent.json']]) {
    const result = await runCli({ machine: { env: process.env }, script: hubScript, args })
    assert.equal(result.status, 1, args.join(' '))
    assert.match(result.stderr, /Usage: field-guide-hub\.mjs/u)
  }
  const source = readFileSync(hubScript, 'utf8')
  assert.deepEqual([...source.matchAll(/\blisten\(server, (\{[^}]*\}|[\w.]+)\)/gu)].map(([, target]) => target), ['config.socket', "{ host: '127.0.0.1', port }"])
})

// Starts `serve --dev` and returns its URL once it prints it.
const devHub = (t) => new Promise((resolveStart, rejectStart) => {
  const child = spawn(process.execPath, [hubScript, 'serve', '--dev'], { stdio: ['ignore', 'pipe', 'pipe'] })
  t.after(() => child.kill())
  let output = ''
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (chunk) => {
    output += chunk
    if (output.includes('\n')) resolveStart(JSON.parse(output.slice(0, output.indexOf('\n'))))
  })
  child.on('exit', (status) => rejectStart(new Error(`dev hub exited with ${status}`)))
})

test('two machines converge through a dev hub on loopback', async (t) => {
  const { url, stateDir } = await devHub(t)
  t.after(() => rmSync(stateDir, { recursive: true, force: true }))
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/u)
  const machines = [scratchGuide(t), scratchGuide(t)]
  for (const { guideRoot } of machines) writeFileSync(join(guideRoot, 'hub.json'), JSON.stringify({ url }))
  const input = join(machines[0].root, 'input.json')
  writeFileSync(input, JSON.stringify({ schemaVersion: 2, active: [record], retired: [] }))
  machines[0].cli('import', '--input', input)
  const sync = async ({ guideRoot }) => {
    const result = await runCli({ machine: { env: process.env }, script: fieldGuideScript, args: ['sync', '--guide-root', guideRoot] })
    assert.equal(result.status, 0, result.stderr)
    return JSON.parse(result.stdout).result
  }
  await sync(machines[0])
  await sync(machines[1])
  const memory = JSON.parse(readFileSync(join(machines[1].guideRoot, 'memory.json'), 'utf8'))
  assert.deepEqual(memory.guidance.map(({ subjectKey, status }) => [subjectKey, status]), [['tools', 'active']])

  const browser = await fetch(new URL('/sync/v1/receipt', url), {
    method: 'POST', headers: { 'content-type': 'application/json', origin: url }, body: JSON.stringify({ revision: 1, digest: '0'.repeat(64) }),
  })
  assert.equal(browser.status, 403)

  // The dev hub answers only requests addressed to its loopback port.
  const status = await new Promise((resolveStatus, rejectStatus) => {
    const request = httpRequest(new URL('/sync/v1/receipt', url), {
      method: 'POST', headers: { host: 'hub.example.com', 'content-type': 'application/json' },
    }, (response) => {
      response.resume()
      resolveStatus(response.statusCode)
    })
    request.on('error', rejectStatus)
    request.end(JSON.stringify({ revision: 1, digest: '0'.repeat(64) }))
  })
  assert.equal(status, 403)
})

test('a tombstone kept only in one machine’s sync state returns to a hub that lost its database', async (t) => {
  const machines = [scratchGuide(t), scratchGuide(t), scratchGuide(t)]
  const [desktop, laptop, phone] = machines
  const point = ({ guideRoot }, url) => writeFileSync(join(guideRoot, 'hub.json'), JSON.stringify({ url }))
  const sync = async ({ guideRoot }) => {
    const result = await runCli({ machine: { env: process.env }, script: fieldGuideScript, args: ['sync', '--guide-root', guideRoot] })
    assert.equal(result.status, 0, result.stderr)
  }
  const give = ({ root, cli }, shared) => {
    const input = join(root, 'input.json')
    writeFileSync(input, JSON.stringify({ schemaVersion: 2, active: [], retired: [], ...shared }))
    cli('import', '--input', input)
  }
  const statusOf = ({ guideRoot }) => JSON.parse(readFileSync(join(guideRoot, 'memory.json'), 'utf8')).guidance.map(({ status }) => status)

  const first = await devHub(t)
  t.after(() => rmSync(first.stateDir, { recursive: true, force: true }))
  for (const each of machines) point(each, first.url)
  give(desktop, { active: [record] })
  const { fingerprint: retiredFingerprint } = JSON.parse(readFileSync(join(desktop.guideRoot, 'memory.json'), 'utf8')).guidance[0]
  give(desktop, { retired: [{ fingerprint: retiredFingerprint, retirements: [`retirement:v1:${'a'.repeat(64)}`], acknowledged: [] }] })
  await sync(desktop)
  await sync(laptop)
  assert.deepEqual(statusOf(laptop), [])

  // A new hub with an empty database: only the laptop's sync-state.json still holds the tombstone.
  const second = await devHub(t)
  t.after(() => rmSync(second.stateDir, { recursive: true, force: true }))
  point(laptop, second.url)
  point(phone, second.url)
  await sync(laptop)
  give(phone, { active: [record] })
  await sync(phone)
  assert.deepEqual(statusOf(phone), ['withdrawn'])
})

// The hub must not be able to create authority: no module it loads may reach the confirmation
// entry constructor or the confirm hook.
test('no hub module references the confirmation entry constructor or the confirm hook', () => {
  const closure = new Set()
  const visit = (path) => {
    if (closure.has(path)) return
    closure.add(path)
    const source = readFileSync(path, 'utf8')
    for (const [, specifier] of source.matchAll(/(?:^(?:import|export|\})[^'"\n]*\bfrom\s*|^import\s*|\bimport\(\s*)['"](\.[^'"]+)['"]/gmu)) {
      visit(resolve(dirname(path), specifier))
    }
  }
  visit(hubScript)
  const names = [...closure].map((path) => path.split('/').at(-1)).sort()
  assert.deepEqual(names, ['field-guide-hub.mjs', 'hub-db.mjs', 'portable-schema.mjs', 'sync-merge.mjs'])
  for (const path of closure) {
    assert.doesNotMatch(readFileSync(path, 'utf8'), /newAnnotationEntry|confirmFromPrompt|field-guide-lifecycle/u, path)
  }
})

// Every machine runs the sync client; only the hub may need node:sqlite.
test('only the hub database module loads node:sqlite', () => {
  const scripts = fileURLToPath(new URL('scripts/', fieldGuideSkillRoot))
  const loaders = readdirSync(scripts).filter((name) => name.endsWith('.mjs') && readFileSync(join(scripts, name), 'utf8').includes('node:sqlite'))
  assert.deepEqual(loaders, ['hub-db.mjs'])
})
