// The Memories page: who may open it, what may change a guide, and that memory text stays on it.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { startHub } from '../../plugins/workflow-analytics/scripts/workflow-analytics-hub.mjs'
import { syntheticUi } from './client-fixture.mjs'

const repoRoot = fileURLToPath(new URL('../../', import.meta.url))
const hubScript = join(repoRoot, 'plugins/workflow-analytics/scripts/workflow-analytics-hub.mjs')
const guideScripts = join(repoRoot, 'plugins/field-guide/skills/field-guide/scripts')
const learnings = { active: 'Prefer amber lanterns.', candidate: 'Prefer violet lanterns.' }
const subject = 'lantern-colour'
const origin = 'https://hub.example.ts.net'
const readHeaders = { host: 'localhost', 'x-forwarded-host': 'hub.example.ts.net', 'tailscale-user-login': 'user@example.invalid', 'x-forwarded-for': '100.64.0.1' }
const writeHeaders = { ...readHeaders, origin, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' }

const send = ({ socketPath, method = 'GET', path, headers, body }) => new Promise((resolve, reject) => {
  const req = request({ socketPath, method, path, headers: { ...headers, ...(body !== undefined && { 'content-length': Buffer.byteLength(body) }) } }, (res) => {
    let text = ''
    res.setEncoding('utf8').on('data', (chunk) => { text += chunk })
    res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }))
  })
  req.setTimeout(20000, () => req.destroy(new Error('test request timed out')))
  req.on('error', reject)
  req.end(body)
})

// A scratch guide with its runner, one active memory, and one candidate.
const scratchGuide = (root) => {
  const guideRoot = join(root, 'guide')
  const cli = (...args) => {
    const result = spawnSync(process.execPath, [join(guideScripts, 'field-guide.mjs'), ...args, '--guide-root', guideRoot], { encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
    return JSON.parse(result.stdout).result
  }
  const inRepo = (...args) => cli(...args, '--repo-root', repoRoot)
  inRepo('init')
  mkdirSync(join(guideRoot, 'runner'))
  symlinkSync(guideScripts, join(guideRoot, 'runner', 'scripts'))
  const ids = Object.fromEntries(Object.entries(learnings).map(([status, learning]) => [status, inRepo('submit', '--input-json', JSON.stringify({
    schemaVersion: 1, decision: 'capture', confidence: 'high', scope: 'shared', subjectKey: subject, learning, explicitPreference: status === 'active',
    evidence: { summary: 'A synthetic preference.', pointers: [{ kind: 'manual', sourceLabel: 'Test' }] },
  })).targetId]))
  return { guideRoot, ids, list: () => cli('memories', 'list') }
}

const nodes = { '100.64.0.1': 'nodeA', '100.64.0.2': 'nodeB', '100.64.0.3': 'stranger' }
const start = async (t, { memories = { machines: ['machine-a'] }, whois = (address) => ({ Node: { StableID: nodes[address] } }) } = {}) => {
  const root = mkdtempSync(join(tmpdir(), 'wa-memories-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  // The child reads the plugin copies in the home folder, so give it an empty one.
  const { HOME, CLAUDE_CONFIG_DIR, CODEX_HOME } = process.env
  Object.assign(process.env, { HOME: root })
  delete process.env.CLAUDE_CONFIG_DIR
  delete process.env.CODEX_HOME
  t.after(() => {
    for (const [name, value] of Object.entries({ HOME, CLAUDE_CONFIG_DIR, CODEX_HOME })) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  })
  const guide = scratchGuide(root)
  const config = {
    host: 'hub.example.ts.net', logins: ['user@example.invalid'], machines: { nodeA: 'machine-a', nodeB: 'machine-b' },
    socket: join(root, 'hub.sock'), database: join(root, 'hub.db'), ...(memories && { memories: { guideRoot: guide.guideRoot, ...memories } }),
  }
  const { server, db } = await startHub({ config, whois, uiDirectory: syntheticUi(root) })
  t.after(() => { server.close(); db.close() })
  const get = (path = '/memories', extra = {}) => send({ socketPath: config.socket, path, headers: { ...readHeaders, ...extra } })
  const post = (body, { headers = writeHeaders, path = '/memories/change', method = 'POST' } = {}) => send({
    socketPath: config.socket, method, path, headers, body: typeof body === 'string' ? body : JSON.stringify(body),
  })
  const change = (fields = {}) => ({ action: 'promote', id: guide.ids.candidate, revision: guide.list().revision, ...fields })
  return { guide, config, get, post, change, root }
}

const pageData = ({ text }) => JSON.parse(/id="hub-page-data">(.*?)<\/script>/su.exec(text)[1])
const holdsMemory = (text) => [...Object.values(learnings), subject].some((value) => text.includes(value))
const without = (headers, name) => Object.fromEntries(Object.entries(headers).filter(([key]) => key !== name))
// Runs an action, and requires that it left the guide alone and that no answer held memory text.
const unchanged = async ({ guide }, action) => {
  const before = readFileSync(join(guide.guideRoot, 'memory.md'), 'utf8')
  await action()
  assert.equal(readFileSync(join(guide.guideRoot, 'memory.md'), 'utf8'), before)
}

test('a listed machine reads the memories and changes them under one revision', async (t) => {
  const { guide, get, post, change } = await start(t)
  const page = await get()
  assert.equal(page.status, 200)
  assert.match(page.headers['content-security-policy'], /default-src 'none'.*connect-src 'self'/u)
  assert.equal(page.headers['cache-control'], 'no-store')
  const { memories, nav } = pageData(page)
  assert.equal(nav.memories, true)
  assert.deepEqual(memories.memories.map(({ learning, status }) => [learning, status]), [[learnings.active, 'active'], [learnings.candidate, 'candidate']])
  assert.equal(page.text.includes(guide.guideRoot), false)

  const promoted = await post(change())
  assert.equal(promoted.status, 200)
  const { status, list } = JSON.parse(promoted.text)
  assert.deepEqual([status, list.memories[1].status, list.memories[1].confirmed], ['active', 'active', false])
  assert.equal((await post(change({ action: 'remove' }))).status, 200)
  assert.equal(guide.list().memories[1].status, 'withdrawn')
  assert.equal((await post(change({ action: 'undo' }))).status, 200)
  assert.equal(guide.list().memories[1].status, 'active')
  assert.equal((await get('/memories?days=14')).status, 200)
  assert.equal((await get('/memories?days=15')).status, 404)
})

test('an unlisted machine, an unknown node, and a failed lookup get no memory and change nothing', async (t) => {
  const failing = () => { throw new Error('tailscaled is down') }
  for (const [name, { address = '100.64.0.1', ...options }] of Object.entries({
    'unlisted machine': { address: '100.64.0.2' },
    'unknown node': { address: '100.64.0.3' },
    'unresolved address': { address: '100.64.0.9' },
    'whois failure': { whois: failing },
    'whois without a node': { whois: () => ({}) },
  })) {
    const hub = await start(t, options)
    await unchanged(hub, async () => {
      const page = await hub.get('/memories', { 'x-forwarded-for': address })
      assert.equal(page.status, 403, name)
      const { memories, nav } = pageData(page)
      assert.deepEqual(memories, { state: 'limited' }, name)
      // The page still offers the way there, and says why it is closed.
      assert.equal(nav.memories, true, name)
      assert.match(page.headers['content-security-policy'], /connect-src 'none'/u, name)
      const write = await hub.post(hub.change(), { headers: { ...writeHeaders, 'x-forwarded-for': address } })
      assert.equal(write.status, 403, name)
      assert.equal(holdsMemory(page.text + write.text), false, name)
    })
  }
})

test('a login outside the list and a repeated address are refused before the lookup', async (t) => {
  let lookups = 0
  const hub = await start(t, { whois: () => { lookups += 1; return { Node: { StableID: 'nodeA' } } } })
  assert.equal((await hub.get('/memories', { 'tailscale-user-login': 'other@example.invalid' })).status, 403)
  assert.equal((await hub.get('/memories', { 'x-forwarded-for': '100.64.0.1, 100.64.0.2' })).status, 403)
  assert.equal(lookups, 0)
})

test('without the config block the routes do not exist and no page names them', async (t) => {
  const hub = await start(t, { memories: null })
  await unchanged(hub, async () => {
    assert.equal((await hub.get()).status, 404)
    assert.equal((await hub.post(hub.change())).status, 404)
    assert.equal(Object.hasOwn(pageData(await hub.get('/overview')).nav, 'memories'), false)
  })
})

test('a write needs this page\'s exact origin and a same-origin fetch', async (t) => {
  const hub = await start(t)
  const cases = {
    'missing origin': without(writeHeaders, 'origin'),
    'other origin': { ...writeHeaders, origin: 'https://evil.example' },
    'other port': { ...writeHeaders, origin: `${origin}:8443` },
    'http origin': { ...writeHeaders, origin: 'http://hub.example.ts.net' },
    'null origin': { ...writeHeaders, origin: 'null' },
    'missing fetch site': without(writeHeaders, 'sec-fetch-site'),
    ...Object.fromEntries(['cross-site', 'same-site', 'none'].map((site) => [site, { ...writeHeaders, 'sec-fetch-site': site }])),
  }
  await unchanged(hub, async () => {
    for (const [name, headers] of Object.entries(cases)) assert.equal((await hub.post(hub.change(), { headers })).status, 403, name)
  })
})

test('the page itself refuses a cross-site or same-site read', async (t) => {
  const hub = await start(t)
  for (const site of ['cross-site', 'same-site']) {
    const page = await hub.get('/memories', { 'sec-fetch-site': site })
    assert.equal(page.status, 403, site)
    assert.equal(holdsMemory(page.text), false, site)
  }
  assert.equal((await hub.get('/memories', { origin: 'https://evil.example' })).status, 403)
})

test('a write accepts only a small JSON body with exactly the three known fields', async (t) => {
  const hub = await start(t)
  const valid = hub.change()
  await unchanged(hub, async () => {
    for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'application/json;charset=latin1']) {
      assert.equal((await hub.post(valid, { headers: { ...writeHeaders, 'content-type': type } })).status, 415, type)
    }
    assert.equal((await hub.post(valid, { headers: without(writeHeaders, 'content-type') })).status, 415)
    assert.equal((await hub.post(JSON.stringify(valid) + ' '.repeat(2000))).status, 413)
    const invalid = {
      'not JSON': '{', array: '[]', null: 'null',
      'unknown field': { ...valid, confirmed: true },
      '__proto__ field': `{"__proto__":{},${JSON.stringify(valid).slice(1)}`,
      'missing revision': { action: valid.action, id: valid.id },
      'text revision': { ...valid, revision: String(valid.revision) },
      'negative revision': { ...valid, revision: -1 },
      'unknown action': { ...valid, action: 'delete' },
      'inherited action': { ...valid, action: 'constructor' },
      ...Object.fromEntries(['--guide-root', '--help', `${valid.id} --revision`, valid.id.slice(0, 24), `${valid.id}\n`, [valid.id]].map((id) => [`id ${id}`, { ...valid, id }])),
    }
    for (const [name, body] of Object.entries(invalid)) {
      const answer = await hub.post(body)
      assert.equal(answer.status, 400, name)
      assert.equal(holdsMemory(answer.text), false, name)
    }
  })
})

test('a stale revision, a change the status does not allow, and a request that is not a POST change nothing', async (t) => {
  const hub = await start(t)
  await unchanged(hub, async () => {
    const stale = await hub.post(hub.change({ revision: 1 }))
    assert.deepEqual([stale.status, JSON.parse(stale.text).reason], [409, 'stale-revision'])
    const refused = await hub.post(hub.change({ action: 'undo' }))
    assert.deepEqual([refused.status, JSON.parse(refused.text).reason], [409, 'not-allowed'])
    for (const method of ['GET', 'HEAD', 'PUT', 'DELETE']) assert.equal((await hub.post('', { method })).status, 405, method)
    for (const query of [`?action=promote&id=${hub.guide.ids.candidate}&revision=2`, '?x=1']) {
      assert.equal((await hub.get(`/memories${query}`)).status, 404)
      assert.equal((await hub.post(hub.change(), { path: `/memories/change${query}` })).status, 404)
    }
    assert.equal((await hub.post(hub.change(), { path: '/memories' })).status, 405)
  })
})

test('two writes at once apply one and refuse the other as stale', async (t) => {
  const hub = await start(t)
  const { revision } = hub.guide.list()
  const answers = await Promise.all([hub.change({ revision }), hub.change({ revision, action: 'remove', id: hub.guide.ids.active })].map((body) => hub.post(body)))
  assert.deepEqual(answers.map(({ status }) => status).sort(), [200, 409])
  assert.equal(hub.guide.list().revision, revision + 1)
})

test('memory text is on the Memories page alone, and a failing guide puts none in an answer or the log', async (t) => {
  const hub = await start(t)
  for (const path of ['/', '/overview', '/machines', '/review-loops', '/log', '/reports', '/field-guide', '/report/v1/status', '/memory', '/missing']) {
    const answer = await hub.get(path)
    assert.equal(holdsMemory(answer.text), false, path)
    if (path === '/overview') assert.match(answer.headers['content-security-policy'], /connect-src 'none'/u)
  }
  const logged = []
  t.mock.method(process.stderr, 'write', (text) => logged.push(text))
  // A command that quotes the memory everywhere it can, and gives no result.
  const runner = join(hub.guide.guideRoot, 'runner', 'scripts')
  rmSync(runner)
  mkdirSync(runner)
  writeFileSync(join(runner, 'field-guide.mjs'), `for (const out of [process.stdout, process.stderr]) out.write(${JSON.stringify(learnings.active)})\nprocess.exitCode = 1\n`)
  const page = await hub.get()
  assert.deepEqual([page.status, pageData(page).memories], [200, { state: 'unavailable' }])
  const write = await hub.post({ action: 'remove', id: hub.guide.ids.active, revision: 2 })
  assert.equal(write.status, 502)
  assert.equal(logged.length, 2)
  assert.equal(holdsMemory(page.text + write.text + logged.join('')), false)
})

test('the hub config turns the page on only with a guide root and enrolled machines', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'wa-memories-config-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  chmodSync(root, 0o700)
  const file = join(root, 'config.json')
  const config = { host: 'hub.example.ts.net', logins: ['user@example.invalid'], machines: { nodeA: 'machine-a' }, socket: join(root, 'hub.sock'), database: join(root, 'missing', 'hub.db') }
  const errorFor = (memories) => {
    writeFileSync(file, JSON.stringify({ ...config, memories }))
    return spawnSync(process.execPath, [hubScript, 'backup', '--config', file], { encoding: 'utf8' }).stderr
  }
  const valid = { guideRoot: join(root, 'guide'), machines: ['machine-a'] }
  assert.doesNotMatch(errorFor(valid), /hub config memories/u)
  for (const memories of [
    null, true, [], {}, { guideRoot: valid.guideRoot }, { machines: valid.machines }, { ...valid, open: true },
    { ...valid, guideRoot: 'guide' }, { ...valid, guideRoot: `${root}/../guide` }, { ...valid, guideRoot: `${root}/a\nb` },
    { ...valid, machines: [] }, { ...valid, machines: ['machine-b'] }, { ...valid, machines: ['machine-a', 'machine-a'] }, { ...valid, machines: 'machine-a' }, { ...valid, machines: ['*'] },
  ]) assert.match(errorFor(memories), /hub config memories/u, JSON.stringify(memories))
})
