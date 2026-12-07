#!/usr/bin/env node
// The Field Guide hub: one service on an always-on machine that merges every machine's shared
// guidance. It listens only on a unix socket that `tailscale serve` forwards to, and trusts a
// request only through the gate below. `serve --dev` is the one TCP mode: loopback, scratch state,
// and a fixed machine label, for trying sync on one machine.
//
// The hub stores and merges what machines send. It never creates a confirmation, approval, or
// standing entry, and this module and its imports do not reach the code that does.
import { chmodSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { backupHub } from './hub-backup.mjs'
import { maxExchangeBytes, memoryDataVersion, openHubDb, pruneSyncLog, readMemoryPage } from './hub-db.mjs'
import { loadHubUi, renderMemoryPage } from './hub-ui.mjs'
import { assertClosedFields, assertObject, fail, requireSubscriptions, validateSyncState } from './portable-schema.mjs'
import { checkDevRequest, checkServedRequest, defaultTailscaleSocket, machineLabel, prepareSocket, receivedHeaders, Refusal, refuse, requirePrivateDirectory, single, tailscaleWhois } from './hub-gate.mjs'
import { stateDigest } from './sync-merge.mjs'

const machineLabelPattern = /^[a-z0-9-]{1,32}$/u
const digestPattern = /^[0-9a-f]{64}$/u
// A dev hub with a machine list names each caller by this header, so one machine can try several.
const devMachineHeader = 'x-field-guide-dev-machine'
const jsonMediaTypes = new Set(['application/json', 'application/json;charset=utf-8'])

// Validation failures in a request body are the caller's fault.
const checkBody = (validate) => {
  try {
    return validate()
  } catch (error) {
    if (error instanceof Refusal) throw error
    return refuse(400, error.message)
  }
}

const readJsonBody = async ({ request, response, headers }) => {
  const types = headers.get('content-type') ?? []
  if (types.length !== 1 || !jsonMediaTypes.has(types[0].toLowerCase().replace(/\s+/gu, ''))) refuse(415, 'the body must be application/json')
  const declared = Number(headers.get('content-length')?.[0] ?? 0)
  if (declared > maxExchangeBytes) refuse(413, 'the body is too large')
  if (headers.get('expect')?.[0]?.toLowerCase() === '100-continue') response.writeContinue()
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > maxExchangeBytes) refuse(413, 'the body is too large')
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
const routes = {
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
  '/sync/v1/status': {
    GET: ({ db, labels }) => db.status(labels),
  },
}

const checkBodyless = ({ headers }) => {
  if (headers.has('transfer-encoding') || Number(headers.get('content-length')?.[0] ?? 0) !== 0) refuse(400, 'status reads must be bodyless')
  return null
}

const checkServed = ({ headers, config }) => {
  checkServedRequest({ headers, config })
  if (headers.has(devMachineHeader)) refuse(403, `${devMachineHeader} is accepted only by a dev hub`)
}

// The gate's label for the caller; a dev hub with a machine list takes a listed label from its header.
const callerLabel = async ({ headers, config, whois, dev }) => {
  const label = await machineLabel({ headers, config, whois })
  if (!dev?.machines || !headers.has(devMachineHeader)) return label
  const machine = single({ headers, name: devMachineHeader })
  if (!dev.machines.includes(machine)) refuse(403, 'this dev machine is not listed')
  return machine
}

const pageHeaders = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cross-origin-resource-policy': 'same-origin',
  'cross-origin-opener-policy': 'same-origin',
}
const memoryCsp = "default-src 'none'; script-src 'self'; style-src 'self'; style-src-attr 'none'; img-src 'self'; font-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

const checkPageRead = ({ request, headers, origin }) => {
  if (request.method !== 'GET') refuse(405, 'method not allowed')
  if (headers.has('transfer-encoding') || Number(headers.get('content-length')?.[0] ?? 0) !== 0) refuse(400, 'page reads must be bodyless')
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

const sendMemory = ({ response, ui, database }) => {
  const compatible = ui?.manifest.dataVersion === memoryDataVersion
  const text = compatible
    ? renderMemoryPage({ shell: ui.shell, data: readMemoryPage(database) })
    : '<!doctype html><html lang="en"><meta charset="utf-8"><title>Memory unavailable</title><p>Memory is unavailable.</p></html>'
  response.writeHead(compatible ? 200 : 503, {
    ...pageHeaders,
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'content-security-policy': memoryCsp,
    'content-length': Buffer.byteLength(text),
  }).end(text)
}

const servePage = ({ request, response, headers, ui, database, origin }) => {
  const asset = request.url.startsWith('/') ? ui?.assets.get(request.url.slice(1)) : undefined
  if (!asset && request.url !== '/memory') return false
  checkPageRead({ request, headers, origin })
  if (asset) sendAsset({ response, headers, asset })
  else sendMemory({ response, ui, database })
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
const createHubHandler = ({ config = null, db, database, ui, whois = null, dev = null }) => async (request, response) => {
  try {
    const headers = receivedHeaders(request.rawHeaders)
    if (dev) checkDevRequest({ headers, port: dev.port })
    else checkServed({ headers, config })
    const origin = dev ? `http://${single({ headers, name: 'host' })}` : `https://${config.host}`
    if (servePage({ request, response, headers, ui, database, origin })) return
    const route = Object.hasOwn(routes, request.url) ? routes[request.url] : null
    if (!route) refuse(404, 'not found')
    const handle = Object.hasOwn(route, request.method) ? route[request.method] : null
    if (!handle) refuse(405, 'method not allowed')
    const machine = await callerLabel({ headers, config, whois, dev })
    const body = request.method === 'GET' ? checkBodyless({ headers }) : await readJsonBody({ request, response, headers })
    send({ response, status: 200, body: handle({ body, machine, db, labels: dev ? dev.machines ?? ['dev'] : Object.values(config.machines) }) })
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
const startDevHub = async ({ port = 0, uiDirectory, machines }) => {
  const ui = loadHubUi(uiDirectory)
  const stateDir = mkdtempSync(join(tmpdir(), 'field-guide-hub-dev-'))
  const database = join(stateDir, 'hub.db')
  const db = openHubDb(database)
  const dev = { port, machines }
  const server = hubServer({ db, database, ui, dev })
  await listen(server, { host: '127.0.0.1', port })
  dev.port = server.address().port
  return { server, db, stateDir, url: `http://127.0.0.1:${dev.port}` }
}

const requireAbsolute = ({ value, label }) => {
  if (typeof value !== 'string' || !isAbsolute(value)) fail(`hub config ${label} must be an absolute path`)
}

/** Reads the hub config: the hub host, the allowed logins, the machine map, and its two paths. */
const readHubConfig = (path) => {
  const config = JSON.parse(readFileSync(path, 'utf8'))
  assertObject({ value: config, label: 'hub config' })
  assertClosedFields({ value: config, fields: ['host', 'logins', 'machines', 'socket', 'database', 'tailscaleSocket'], label: 'hub config' })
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
  return config
}

const usage = [
  'Usage: field-guide-hub.mjs serve --config <file> [--ui-dir <dir>]',
  '       field-guide-hub.mjs serve --dev [--port <n>] [--machines <label,...>] [--ui-dir <dir>]',
  '       field-guide-hub.mjs backup --config <file> --to <dir> --keep <n>',
  '       field-guide-hub.mjs setup --config <file> [--guide-root <dir>] [--dry-run] [--rollback | --resume | --remove]',
].join('\n')

const serve = async (args) => {
  const { values } = parseArgs({
    args,
    options: { config: { type: 'string' }, dev: { type: 'boolean' }, port: { type: 'string' }, machines: { type: 'string' }, 'ui-dir': { type: 'string' } },
  })
  if (values.dev ? values.config !== undefined : values.config === undefined || values.port !== undefined || values.machines !== undefined) fail(usage)
  const machines = values.machines?.split(',')
  if (machines?.some((label) => !machineLabelPattern.test(label))) fail('--machines takes labels of lowercase letters, digits, and hyphens')
  const port = values.port === undefined ? 0 : Number(values.port)
  if (!Number.isInteger(port) || port < 0 || port > 65535) fail('--port must be a port number')
  const uiDirectory = values['ui-dir']
  const hub = values.dev
    ? await startDevHub({ port, uiDirectory, machines })
    : await startHub({ config: readHubConfig(values.config), uiDirectory })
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
  const saved = await backupHub({ database, directory: values.to, keep })
  // The sync log is pruned only after a verified snapshot holds it.
  process.stdout.write(`${JSON.stringify({ ...saved, pruned: pruneSyncLog({ database }) })}\n`)
}

const setupCommand = async (args) => {
  const { values } = parseArgs({ args, options: Object.fromEntries([
    ...['config', 'guide-root'].map((name) => [name, { type: 'string' }]),
    ...['dry-run', 'rollback', 'resume', 'remove'].map((name) => [name, { type: 'boolean' }]),
  ]) })
  const modes = ['rollback', 'resume', 'remove'].filter((name) => values[name])
  if (!values.config || modes.length > 1) fail(usage)
  const { setupHub } = await import('./hub-setup.mjs')
  const guideRoot = resolve(values['guide-root'] ?? join(homedir(), '.field-guide'))
  const result = await setupHub({ config: readHubConfig(values.config), guideRoot, mode: modes[0] ?? 'apply', dryRun: values['dry-run'] })
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
}

const main = async () => {
  const [command, ...args] = process.argv.slice(2)
  if (command === 'serve') return serve(args)
  if (command === 'backup') return backupCommand(args)
  if (command === 'setup') return setupCommand(args)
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
