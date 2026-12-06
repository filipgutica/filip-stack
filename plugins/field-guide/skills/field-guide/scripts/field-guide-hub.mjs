#!/usr/bin/env node
// The Field Guide hub: one service on an always-on machine that merges every machine's shared
// guidance. It listens only on a unix socket that `tailscale serve` forwards to, and trusts a
// request only through the gate below. `serve --dev` is the one TCP mode: loopback, scratch state,
// and a fixed machine label, for trying sync on one machine.
//
// The hub stores and merges what machines send. It never creates a confirmation, approval, or
// standing entry, and this module and its imports do not reach the code that does.
import { chmodSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, unlinkSync } from 'node:fs'
import { createServer, request as httpRequest } from 'node:http'
import { isIP } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { backupHubDb, hubDataVersion, maxExchangeBytes, openHubDb, readAnalyticsPage, readHubParity, readMemoryPage } from './hub-db.mjs'
import { loadHubUi, renderHubPage } from './hub-ui.mjs'
import { assertClosedFields, assertObject, fail, requireSubscriptions, validateSyncState } from './portable-schema.mjs'
import { stateDigest } from './sync-merge.mjs'
import { dateBefore, localDate } from './dream-calendar.mjs'
import { ledgerDays, maxIngestBytes, serializeEnvelope, wireDate } from './dream-wire-schema.mjs'

const maxSocketPathBytes = 107
const devLabel = 'dev'
const machineLabelPattern = /^[a-z0-9-]{1,32}$/u
const digestPattern = /^[0-9a-f]{64}$/u
const snapshotPattern = /^hub-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.\d{3}Z\.db$/u
const defaultTailscaleSocket = '/var/run/tailscale/tailscaled.sock'
const whoisTimeoutMs = 5000
const jsonMediaTypes = new Set(['application/json', 'application/json;charset=utf-8'])
// A browser sends one of these on every request it makes, so a machine route refuses any of them.
const browserHeaders = ['origin', 'sec-fetch-site']

class Refusal extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

const refuse = (status, message) => {
  throw new Refusal(status, message)
}

// Validation failures in a request body are the caller's fault.
const checkBody = (validate) => {
  try {
    return validate()
  } catch (error) {
    if (error instanceof Refusal) throw error
    return refuse(400, error.message)
  }
}

// Header values as received, before Node folds or drops duplicates. Names are case-insensitive.
const receivedHeaders = (rawHeaders) => {
  const headers = new Map()
  for (let index = 0; index < rawHeaders.length; index += 2) {
    const name = rawHeaders[index].toLowerCase()
    headers.set(name, [...(headers.get(name) ?? []), rawHeaders[index + 1]])
  }
  return headers
}

// A gate header must arrive once, with one value.
const single = ({ headers, name }) => {
  const values = headers.get(name) ?? []
  if (values.length !== 1 || values[0].includes(',')) refuse(403, `${name} must appear exactly once with one value`)
  return values[0].trim()
}

// Rule 1: only `tailscale serve` reaches the socket, and it asserts the caller's login.
const checkServedRequest = ({ headers, config }) => {
  if (single({ headers, name: 'host' }) !== 'localhost') refuse(403, 'host must be localhost')
  if (single({ headers, name: 'x-forwarded-host' }) !== config.host) refuse(403, 'x-forwarded-host is not this hub')
  if (!config.logins.includes(single({ headers, name: 'tailscale-user-login' }))) refuse(403, 'this login may not use the hub')
}

const checkDevRequest = ({ headers, port }) => {
  if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(single({ headers, name: 'host' }))) refuse(403, 'host must be this dev hub')
}

// Rules 2 and 3: a machine route refuses browsers, then names the machine from its stable node ID.
const machineLabel = async ({ headers, config, whois }) => {
  if (browserHeaders.some((name) => headers.has(name))) refuse(403, 'machine routes refuse browser requests')
  if (!config) return devLabel
  const address = single({ headers, name: 'x-forwarded-for' })
  if (isIP(address) === 0) refuse(403, 'x-forwarded-for must be one address')
  let identity
  try {
    identity = await whois(address)
  } catch {
    refuse(403, 'the caller\'s node could not be identified')
  }
  const stableId = identity?.Node?.StableID
  if (typeof stableId !== 'string' || !Object.hasOwn(config.machines, stableId)) refuse(403, 'this node is not enrolled')
  return config.machines[stableId]
}

const readJsonBody = async ({ request, response, headers, limit = maxExchangeBytes }) => {
  const types = headers.get('content-type') ?? []
  if (types.length !== 1 || !jsonMediaTypes.has(types[0].toLowerCase().replace(/\s+/gu, ''))) refuse(415, 'the body must be application/json')
  const declared = Number(headers.get('content-length')?.[0] ?? 0)
  if (declared > limit) refuse(413, 'the body is too large')
  if (headers.get('expect')?.[0]?.toLowerCase() === '100-continue') response.writeContinue()
  const chunks = []
  let size = 0
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length
    if (size > limit) refuse(413, 'the body is too large')
    chunks.push(chunk)
  }
  return checkBody(() => JSON.parse(Buffer.concat(chunks).toString('utf8')))
}

const validateExchange = (body) => {
  assertObject({ value: body, label: 'exchange' })
  assertClosedFields({ value: body, fields: ['subscriptions', 'state', 'digest', 'projectRestore'], label: 'exchange' })
  const subscriptions = requireSubscriptions(body.subscriptions)
  const state = validateSyncState(body.state)
  if (body.projectRestore !== undefined && body.projectRestore !== true) fail('exchange projectRestore must be true when declared')
  if ((subscriptions.length > 0 || state.projects) && body.projectRestore !== true) fail('exchange requires the project restore capability')
  if (body.digest !== stateDigest(state)) fail('exchange digest does not match its state')
  return { state, subscriptions }
}

const validateReceipt = (body) => {
  assertObject({ value: body, label: 'receipt' })
  assertClosedFields({ value: body, fields: ['revision', 'digest'], label: 'receipt' })
  if (!Number.isSafeInteger(body.revision) || body.revision < 1) fail('receipt revision must be a positive integer')
  if (!digestPattern.test(body.digest)) fail('receipt digest must be a SHA-256 digest')
  return body
}

// Every route the hub answers, by exact path and method. Nothing else falls through to a page.
const ingestPath = '/ingest/v1/push'
const pagePaths = new Set(['/memory', '/overview', '/log', '/reports'])

const ingestText = ({ body, now }) => {
  const text = serializeEnvelope(body)
  // A client may be on the other side of midnight. It cannot extend the retention window.
  const today = localDate(now)
  if (body.date < dateBefore({ date: today, days: ledgerDays + 1 }) || body.date > dateBefore({ date: today, days: -1 })) {
    fail('ingest date is outside the retention window')
  }
  return text
}

// One window per enrolled label. A full 180-day backfill fits in one window.
const ingestRateLimit = () => {
  const windows = new Map()
  return ({ machine, now }) => {
    const hour = Math.floor(now / 3600000)
    const previous = windows.get(machine)
    const requests = previous?.hour === hour ? previous.requests + 1 : 1
    if (requests > 240) refuse(429, 'this machine reached its hourly ingest limit')
    windows.set(machine, { hour, requests })
  }
}

const routes = {
  [ingestPath]: {
    POST: ({ body, machine, db }) => {
      const now = Date.now()
      return db.ingest({ machine, text: checkBody(() => ingestText({ body, now })), now })
    },
  },
  '/report/v1/status': {
    GET: ({ db }) => db.reportStatus() ?? refuse(404, 'no hub report yet'),
  },
  '/sync/v1/exchange': {
    POST: ({ body, machine, db }) => {
      const exchange = checkBody(() => validateExchange(body))
      try {
        return db.exchange({ machine, ...exchange })
      } catch (error) {
        // A state that is valid alone but conflicts with the hub's, such as one entry ID with other data.
        if (error.code === 'MERGE_REFUSED') refuse(409, error.message)
        if (error.code === 'EXCHANGE_TOO_LARGE') refuse(413, error.message)
        throw error
      }
    },
  },
  '/sync/v1/receipt': {
    POST: ({ body, machine, db }) => db.receipt({ machine, ...checkBody(() => validateReceipt(body)) }),
  },
}

const pageHeaders = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cross-origin-resource-policy': 'same-origin',
  'cross-origin-opener-policy': 'same-origin',
}
const pageCsp = "default-src 'none'; script-src 'self'; style-src 'self'; style-src-attr 'none'; img-src 'self'; font-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

const checkBodyless = (headers) => {
  if (headers.has('transfer-encoding') || Number(headers.get('content-length')?.[0] ?? 0) !== 0) refuse(400, 'GET requests must be bodyless')
}

const checkPageRead = ({ request, headers, origin }) => {
  if (request.method !== 'GET') refuse(405, 'method not allowed')
  checkBodyless(headers)
  if (headers.has('sec-fetch-site') && !['none', 'same-origin'].includes(single({ headers, name: 'sec-fetch-site' }))) refuse(403, 'invalid page fetch site')
  if (headers.has('origin') && single({ headers, name: 'origin' }) !== origin) refuse(403, 'invalid page origin')
}

const sendAsset = ({ response, headers, asset }) => {
  const { bytes, contentType, etag } = asset
  const tags = (headers.get('if-none-match') ?? []).flatMap((header) => header.split(',').map((tag) => tag.trim().replace(/^W\//u, '')))
  const responseHeaders = { ...pageHeaders, 'content-type': contentType, 'cache-control': 'private, no-cache', etag }
  if (tags.includes(etag) || tags.includes('*')) {
    response.writeHead(304, responseHeaders).end()
    return
  }
  response.writeHead(200, { ...responseHeaders, 'content-length': bytes.length }).end(bytes)
}

const sendDocument = ({ response, ui, database, path }) => {
  const compatible = ui?.manifest.dataVersion === hubDataVersion
  const text = compatible
    ? renderHubPage({ shell: ui.shell, data: path === '/memory' ? readMemoryPage(database) : readAnalyticsPage({ path, database }) })
    : '<!doctype html><html lang="en"><meta charset="utf-8"><title>Page unavailable</title><p>This page is unavailable.</p></html>'
  response.writeHead(compatible ? 200 : 503, {
    ...pageHeaders,
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'content-security-policy': pageCsp,
    'content-length': Buffer.byteLength(text),
  }).end(text)
}

const servePage = ({ request, response, headers, ui, database, origin }) => {
  const asset = request.url.startsWith('/') ? ui?.assets.get(request.url.slice(1)) : undefined
  if (!asset && !pagePaths.has(request.url)) return false
  checkPageRead({ request, headers, origin })
  if (asset) sendAsset({ response, headers, asset })
  else sendDocument({ response, ui, database, path: request.url })
  return true
}

const send = ({ response, status, body }) => {
  const text = JSON.stringify(body)
  response.writeHead(status, {
    'content-type': 'application/json',
    'content-length': Buffer.byteLength(text),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...(status === 413 ? { connection: 'close' } : {}),
  })
  response.end(text)
}

/**
 * Returns the hub's request handler. In production `config` names the hub host, the allowed
 * logins, and the machine map, and `whois` resolves an address to tailscaled's whois answer. With
 * `dev`, the identity checks are replaced by a loopback Host check and the fixed label `dev`.
 */
const createHubHandler = ({ config = null, db, database, ui, whois = null, dev = null }) => {
  const checkRate = ingestRateLimit()
  return async (request, response) => {
    try {
      const headers = receivedHeaders(request.rawHeaders)
      if (dev) checkDevRequest({ headers, port: dev.port })
      else checkServedRequest({ headers, config })
      const origin = dev ? `http://${single({ headers, name: 'host' })}` : `https://${config.host}`
      if (servePage({ request, response, headers, ui, database, origin })) return
      const route = Object.hasOwn(routes, request.url) ? routes[request.url] : null
      if (!route) refuse(404, 'not found')
      const handle = Object.hasOwn(route, request.method) ? route[request.method] : null
      if (!handle) refuse(405, 'method not allowed')
      const machine = await machineLabel({ headers, config, whois })
      const ingest = request.url === ingestPath
      if (ingest) checkRate({ machine, now: Date.now() })
      const body = request.method === 'POST'
        ? await readJsonBody({ request, response, headers, limit: ingest ? maxIngestBytes : maxExchangeBytes })
        : checkBodyless(headers)
      send({ response, status: 200, body: handle({ body, machine, db }) })
    } catch (error) {
      if (!(error instanceof Refusal)) {
        send({ response, status: 500, body: { error: 'internal error' } })
        process.stderr.write(`field-guide-hub: ${error.stack}\n`)
        return
      }
      send({ response, status: error.status, body: { error: error.message } })
      request.resume()
    }
  }
}

const hubServer = (options) => {
  const handle = createHubHandler(options)
  return createServer(handle).on('checkContinue', handle)
}

const listen = (server, target) => new Promise((resolveListen, rejectListen) => {
  server.once('error', rejectListen)
  server.listen(target, () => {
    server.off('error', rejectListen)
    resolveListen()
  })
})

// A private directory is the hub's access control on its own host: only its user may enter the
// directories that hold its socket and hub.db, whatever modes the files inside get.
const requirePrivateDirectory = (path, expectedMode) => {
  const directory = lstatSync(path, { throwIfNoEntry: false })
  const permissionMask = expectedMode === undefined ? 0o077 : 0o777
  if (!directory?.isDirectory() || directory.uid !== process.getuid() || (directory.mode & permissionMask) !== (expectedMode ?? 0)) {
    fail(`${path} must be a directory, not a link, owned by this user, that no one else can enter (mode 0700)`)
  }
}

const prepareSocket = (socket) => {
  if (!isAbsolute(socket)) fail('socket must be an absolute path')
  if (Buffer.byteLength(socket) > maxSocketPathBytes) fail(`socket path is longer than ${maxSocketPathBytes} bytes`)
  requirePrivateDirectory(dirname(socket))
  const existing = lstatSync(socket, { throwIfNoEntry: false })
  if (existing && !existing.isSocket()) fail(`${socket} exists and is not a socket`)
  if (existing) unlinkSync(socket)
}

/** Starts the production hub on its unix socket. It never binds a TCP port. */
export const startHub = async ({ config, whois = tailscaleWhois(config.tailscaleSocket ?? defaultTailscaleSocket), uiDirectory }) => {
  const ui = loadHubUi(uiDirectory)
  prepareSocket(config.socket)
  requirePrivateDirectory(dirname(config.database))
  const db = openHubDb(config.database)
  const server = hubServer({ config, db, database: config.database, ui, whois })
  await listen(server, config.socket)
  chmodSync(config.socket, 0o600)
  return { server, db }
}

/** Starts a dev hub on loopback with a scratch database. */
const startDevHub = async ({ port = 0, uiDirectory }) => {
  const ui = loadHubUi(uiDirectory)
  const stateDir = mkdtempSync(join(tmpdir(), 'field-guide-hub-dev-'))
  const database = join(stateDir, 'hub.db')
  const db = openHubDb(database)
  db.dream({ reportHour: 0, ifDue: false })
  const dev = { port }
  const server = hubServer({ db, database, ui, dev })
  await listen(server, { host: '127.0.0.1', port })
  dev.port = server.address().port
  return { server, db, stateDir, url: `http://127.0.0.1:${dev.port}` }
}

// tailscaled's LocalAPI answers whois for an address on the tailnet with the node and its owner.
const tailscaleWhois = (socketPath) => (address) => new Promise((resolveWhois, rejectWhois) => {
  const request = httpRequest({
    socketPath,
    host: 'local-tailscaled.sock',
    path: `/localapi/v0/whois?addr=${encodeURIComponent(address)}`,
    timeout: whoisTimeoutMs,
  }, (response) => {
    const chunks = []
    response.on('data', (chunk) => chunks.push(chunk))
    response.on('end', () => {
      if (response.statusCode !== 200) return rejectWhois(new Error(`whois answered ${response.statusCode}`))
      try {
        return resolveWhois(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch (error) {
        return rejectWhois(error)
      }
    })
  })
  request.on('timeout', () => request.destroy(new Error('whois timed out')))
  request.on('error', rejectWhois)
  request.end()
})

const requireAbsolute = ({ value, label }) => {
  if (typeof value !== 'string' || !isAbsolute(value)) fail(`hub config ${label} must be an absolute path`)
}

/** Reads the hub config: the hub host, the allowed logins, the machine map, and its two paths. */
const readHubConfig = (path) => {
  const config = JSON.parse(readFileSync(path, 'utf8'))
  assertObject({ value: config, label: 'hub config' })
  assertClosedFields({ value: config, fields: ['host', 'logins', 'machines', 'socket', 'database', 'tailscaleSocket', 'reportHour'], label: 'hub config' })
  const host = typeof config.host === 'string' && /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?(?::([1-9]\d{0,4}))?$/u.exec(config.host)
  if (!host || Number(host[1] ?? 0) > 65535) fail('hub config host must be a host name with an optional port (1–65535)')
  if (!Array.isArray(config.logins) || config.logins.length === 0 || config.logins.some((login) => typeof login !== 'string' || !/^[^\s,]{1,256}$/u.test(login))) {
    fail('hub config logins must list at least one login')
  }
  assertObject({ value: config.machines, label: 'hub config machines' })
  const labels = Object.values(config.machines)
  if (labels.some((label) => typeof label !== 'string' || !machineLabelPattern.test(label)) || new Set(labels).size !== labels.length) {
    fail('hub config machines must map node IDs to unique labels of lowercase letters, digits, and hyphens')
  }
  requireAbsolute({ value: config.socket, label: 'socket' })
  requireAbsolute({ value: config.database, label: 'database' })
  if (config.tailscaleSocket !== undefined) requireAbsolute({ value: config.tailscaleSocket, label: 'tailscaleSocket' })
  const reportHour = config.reportHour === undefined ? 7 : config.reportHour
  if (!Number.isInteger(reportHour) || reportHour < 0 || reportHour > 23) fail('hub config reportHour must be an hour from 0 to 23')
  return { ...config, reportHour }
}

// Publish a completed snapshot without replacing a file when two backups use the same timestamp.
const publishSnapshot = ({ staged, directory }) => {
  for (let time = Date.now(); ; time += 1) {
    const timestamp = new Date(time).toISOString().replaceAll(':', '-')
    const snapshot = join(directory, `hub-${timestamp}.db`)
    try {
      linkSync(staged, snapshot)
      return snapshot
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
    }
  }
}

const pruneSnapshots = ({ directory, database, keep }) => {
  const source = realpathSync(database)
  const liveName = dirname(source) === realpathSync(directory) ? basename(source) : null
  const snapshots = readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name !== liveName && snapshotPattern.test(entry.name))
    .map(({ name }) => name).sort().reverse()
  let removed = 0
  for (const name of snapshots.slice(keep)) {
    try {
      unlinkSync(join(directory, name))
      removed += 1
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
  }
  return { kept: Math.min(keep, snapshots.length), removed }
}

const usage = [
  'Usage: field-guide-hub.mjs serve --config <file> [--ui-dir <dir>]',
  '       field-guide-hub.mjs serve --dev [--port <n>] [--ui-dir <dir>]',
  '       field-guide-hub.mjs backup --config <file> --to <dir> --keep <n>',
  '       field-guide-hub.mjs dream --config <file> [--if-due]',
  '       field-guide-hub.mjs parity --config <file> --machine <label> --since YYYY-MM-DD',
  '       field-guide-hub.mjs drop --config <file> --machine <label>',
].join('\n')

const scheduleHubDream = ({ server, db, reportHour }) => {
  const run = () => {
    try {
      db.dream({ reportHour, ifDue: true })
    } catch {
      process.stderr.write('Field Guide hub: could not publish the report or prune expired data.\n')
    }
  }
  run()
  const timer = setInterval(run, 3600000).unref()
  server.once('close', () => clearInterval(timer))
}

const serve = async (args) => {
  const { values } = parseArgs({
    args,
    options: { config: { type: 'string' }, dev: { type: 'boolean' }, port: { type: 'string' }, 'ui-dir': { type: 'string' } },
  })
  if (values.dev ? values.config !== undefined : values.config === undefined || values.port !== undefined) fail(usage)
  const port = values.port === undefined ? 0 : Number(values.port)
  if (!Number.isInteger(port) || port < 0 || port > 65535) fail('--port must be a port number')
  const uiDirectory = values['ui-dir']
  const config = values.dev ? null : readHubConfig(values.config)
  const hub = config ? await startHub({ config, uiDirectory }) : await startDevHub({ port, uiDirectory })
  if (config) scheduleHubDream({ ...hub, reportHour: config.reportHour })
  process.stdout.write(`${JSON.stringify(values.dev ? { url: hub.url, stateDir: hub.stateDir } : { socket: hub.server.address() })}\n`)
  const stop = () => hub.server.close(() => hub.db.close())
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
}

const backupCommand = async (args) => {
  const { values } = parseArgs({ args, options: { config: { type: 'string' }, to: { type: 'string' }, keep: { type: 'string' } } })
  if (!values.config || !values.to || values.keep === undefined) fail(usage)
  const keep = Number(values.keep)
  if (!/^\d+$/u.test(values.keep) || !Number.isSafeInteger(keep) || keep < 1) fail('--keep must be a positive integer')
  const { database } = readHubConfig(values.config)
  requirePrivateDirectory(dirname(database))
  const directory = resolve(values.to)
  mkdirSync(directory, { mode: 0o700, recursive: true })
  requirePrivateDirectory(directory, 0o700)
  const staging = mkdtempSync(join(directory, '.hub-backup-'))
  try {
    const staged = join(staging, 'hub.db')
    await backupHubDb({ database, destination: staged })
    chmodSync(staged, 0o600)
    const snapshot = publishSnapshot({ staged, directory })
    const retained = pruneSnapshots({ directory, database, keep })
    process.stdout.write(`${JSON.stringify({ snapshot, ...retained })}\n`)
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
}

const privateDatabase = (file) => {
  const config = readHubConfig(file)
  requirePrivateDirectory(dirname(config.database))
  return config
}

const updateHub = ({ file, update }) => {
  const { database, reportHour } = privateDatabase(file)
  const db = openHubDb(database)
  try {
    process.stdout.write(`${JSON.stringify(update({ db, reportHour }))}\n`)
  } finally {
    db.close()
  }
}

const dreamCommand = (args) => {
  const { values } = parseArgs({ args, options: { config: { type: 'string' }, 'if-due': { type: 'boolean' } } })
  if (!values.config) fail(usage)
  updateHub({ file: values.config, update: ({ db, reportHour }) => db.dream({ reportHour, ifDue: values['if-due'] }) })
}

const machineCommand = ({ args, parity }) => {
  const { values } = parseArgs({
    args, options: { config: { type: 'string' }, machine: { type: 'string' }, ...(parity ? { since: { type: 'string' } } : {}) },
  })
  if (!values.config || !machineLabelPattern.test(values.machine ?? '') || (parity && !wireDate(values.since))) fail(usage)
  if (!parity) return updateHub({ file: values.config, update: ({ db }) => db.drop(values.machine) })
  const { database } = privateDatabase(values.config)
  const rows = readHubParity({ database, machine: values.machine, since: values.since })
  process.stdout.write(`${JSON.stringify(rows, null, 2)}\n`)
}

const main = async () => {
  const [command, ...args] = process.argv.slice(2)
  if (command === 'serve') return serve(args)
  if (command === 'dream') return dreamCommand(args)
  if (command === 'parity' || command === 'drop') return machineCommand({ args, parity: command === 'parity' })
  if (command === 'backup') return backupCommand(args)
  fail(usage)
}

const isEntryPoint = () => {
  try {
    return realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
  } catch {
    return false
  }
}

if (isEntryPoint()) {
  main().catch((error) => {
    process.stderr.write(`${basename(process.argv[1])}: ${error.message}\n`)
    process.exitCode = 1
  })
}
