#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, lstatSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { analyticsSchema, dreamOnHub, dropMachine, hasFieldGuide, parityLines, reportStatus, storeFieldGuide, storeIngest } from './hub-analytics.mjs'
import { serializeFieldGuideDay } from './field-guide-wire.mjs'
import { readJsonBody } from './hub-body.mjs'
import { createMemories, memoriesPath, memoryChangePath } from './hub-memories.mjs'
import { hubPages } from './hub-pages.mjs'
import { backupHub, setupHub } from './hub-setup.mjs'
import { loadAnalyticsUi, renderAnalyticsPage } from './hub-ui.mjs'
import { dateBefore, datesBetween, localDate } from './dream-calendar.mjs'
import { ledgerDays, maxIngestBytes, serializeEnvelope } from './dream-wire-schema.mjs'
import { checkDevRequest, checkServedRequest, defaultTailscaleSocket, machineLabel, prepareSocket, receivedHeaders, Refusal, refuse, requirePrivateDirectory, single, tailscaleWhois } from './hub-gate.mjs'

const hubDataVersion = 5
const machineLabelPattern = /^[a-z0-9-]{1,32}$/u
const fail = (message) => { throw new Error(message) }
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

// Validation failures in a request body are the caller's fault.
const checkBody = (validate) => {
  try {
    return validate()
  } catch (error) {
    if (error instanceof Refusal) throw error
    return refuse(400, error.message)
  }
}

const ingestPath = '/ingest/v1/push'
const fieldGuidePath = '/ingest/v1/integrations/field-guide'
const pagePaths = new Set(Object.keys(hubPages))

// Two time zones can be up to two calendar dates apart, so a client may be two days either side
// of the hub's date. It may send up to two days older than the hub's retention window, which the
// next hourly run expires, but no older.
const inWindow = ({ text, now }) => {
  const { date } = JSON.parse(text)
  const today = localDate(now)
  if (date < dateBefore({ date: today, days: ledgerDays + 2 }) || date > dateBefore({ date: today, days: -2 })) {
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
      return storeIngest({ db, machine, text: checkBody(() => inWindow({ text: serializeEnvelope(body), now })), now })
    },
  },
  [fieldGuidePath]: {
    POST: ({ body, machine, db }) => storeFieldGuide({ db, machine, text: checkBody(() => inWindow({ text: serializeFieldGuideDay(body), now: Date.now() })) }),
  },
  '/report/v1/status': {
    GET: ({ db }) => reportStatus(db) ?? refuse(404, 'no hub report yet'),
  },
}

const pageHeaders = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cross-origin-resource-policy': 'same-origin',
  'cross-origin-opener-policy': 'same-origin',
}
const pageCsp = "default-src 'none'; script-src 'self'; style-src 'self'; style-src-attr 'none'; img-src 'self'; font-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
// Only the Memories page sends requests, and only for a machine that may change them.
const memoriesCsp = pageCsp.replace("connect-src 'none'", "connect-src 'self'")

const checkBodyless = (headers) => {
  if (headers.has('transfer-encoding') || Number(headers.get('content-length')?.[0] ?? 0) !== 0) refuse(400, 'GET requests must be bodyless')
}

// Same-site includes other services. Only the configured directory can link to Overview.
const directoryNavigation = ({ headers, origin, directoryPort }) => {
  if (directoryPort === undefined || headers.has('origin')) return false
  const directory = new URL(origin)
  directory.port = String(directoryPort)
  const matches = (name, value) => headers.has(name) && single({ headers, name }) === value
  return matches('referer', directory.href)
    && matches('sec-fetch-mode', 'navigate')
    && matches('sec-fetch-dest', 'document')
}

const checkDirectoryClick = (headers) => {
  // WebKit omits this signal. Keep the refusal, but let the reader start a new same-origin navigation.
  if (!headers.has('sec-fetch-user')) return 'confirm'
  if (single({ headers, name: 'sec-fetch-user' }) !== '?1') refuse(403, 'invalid page fetch site')
}

const checkPageRead = ({ request, headers, origin, directoryPort }) => {
  if (request.method !== 'GET') refuse(405, 'method not allowed')
  checkBodyless(headers)
  if (headers.has('sec-fetch-site')) {
    const site = single({ headers, name: 'sec-fetch-site' })
    if (site === 'same-site' && request.url === '/overview' && directoryNavigation({ headers, origin, directoryPort })) {
      return checkDirectoryClick(headers)
    }
    if (site !== 'none' && site !== 'same-origin') refuse(403, 'invalid page fetch site')
  }
  if (headers.has('origin') && single({ headers, name: 'origin' }) !== origin) refuse(403, 'invalid page origin')
}

// No request values, scripts, assets or hub data on the confirmation page.
const confirmationStyle = `body { color-scheme: light dark; background: Canvas; color: CanvasText;
  font: 1rem/1.5 system-ui, sans-serif; max-width: 26rem; margin: 15vh auto; padding: 0 1.5rem }
h1 { font-size: 1.5rem; line-height: 1.25 }
a { display: inline-block; padding: .75rem 1.25rem; border-radius: .5rem; font-weight: 600;
  color: white; background: #4b45d1; text-decoration: none }
a:focus-visible { outline: 3px solid CanvasText; outline-offset: 4px }
@media (prefers-color-scheme: dark) { a { background: #a5a1ff; color: black } }`
const styleHash = createHash('sha256').update(confirmationStyle).digest('base64')
const confirmationPage = `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Open Workflow Analytics</title><style>${confirmationStyle}</style>
<main><h1>Workflow Analytics</h1><p>Confirm to view your private dashboard.</p>
<a href="/overview">Open Analytics</a></main></html>`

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

// `names` maps machine labels to the display names the hub config gives; pages fall back to the label.
const sendDocument = ({ response, ui, db, data, config, status = 200, csp = pageCsp }) => {
  const compatible = ui?.manifest.dataVersion === hubDataVersion
  const text = compatible
    ? renderAnalyticsPage({ shell: ui.shell, data: { dataVersion: hubDataVersion, nav: { fieldGuide: hasFieldGuide(db), ...(config?.memories && { memories: true }) }, names: config?.labels ?? {}, ...data } })
    : '<!doctype html><html lang="en"><meta charset="utf-8"><title>Page unavailable</title><p>This page is unavailable.</p></html>'
  response.writeHead(compatible ? status : 503, {
    ...pageHeaders,
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'content-security-policy': csp,
    'content-length': Buffer.byteLength(text),
  }).end(text)
}

// The page's preset range, undefined without one, or null for any other query.
const rangeOf = ({ url, path }) => {
  if (url === path) return undefined
  const size = Number(url.slice(path.length + '?days='.length))
  return [7, 14, 28, 90, 180].includes(size) && url === `${path}?days=${size}` ? size : null
}

// The Memories routes exist only while the hub config turns them on. The page takes a range like
// every page, because links between pages keep it, and ignores it.
const serveMemories = async ({ request, response, headers, ui, db, origin, config, memories }) => {
  if (!memories) return false
  if (request.url === memoryChangePath) {
    send({ response, ...await memories.change({ request, response, headers, origin }) })
    return true
  }
  const [path] = request.url.split('?')
  if (path !== memoriesPath || rangeOf({ url: request.url, path }) === null) return false
  checkPageRead({ request, headers, origin })
  const data = await memories.pageData(headers)
  const limited = data.state === 'limited'
  sendDocument({ response, ui, db, config, data: { memories: data }, ...(limited ? { status: 403 } : { csp: memoriesCsp }) })
  return true
}

const servePage = ({ request, response, headers, ui, db, origin, config }) => {
  if (request.url === '/') {
    checkPageRead({ request, headers, origin })
    response.writeHead(302, { ...pageHeaders, location: '/overview', 'cache-control': 'no-store', 'content-length': 0 }).end()
    return true
  }
  const asset = request.url.startsWith('/') ? ui?.assets.get(request.url.slice(1)) : undefined
  // Only the page routes accept these exact presets. Keep the original URL for access checks.
  const [path] = request.url.split('?')
  if (!asset && !pagePaths.has(path)) return false
  const size = asset ? undefined : rangeOf({ url: request.url, path })
  if (size === null) return false
  const access = checkPageRead({ request, headers, origin, directoryPort: config?.directoryPort })
  if (access === 'confirm') {
    response.writeHead(403, {
      ...pageHeaders,
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'content-security-policy': `default-src 'none'; style-src 'sha256-${styleHash}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      'content-length': Buffer.byteLength(confirmationPage),
    }).end(confirmationPage)
  } else if (asset) sendAsset({ response, headers, asset })
  else sendDocument({ response, ui, db, config, data: hubPages[path](db, size) })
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
const createHubHandler = ({ config = null, db, ui, whois = null, dev = null }) => {
  const checkRate = ingestRateLimit()
  const settings = dev ?? config
  const memories = settings.memories ? createMemories({ ...settings.memories, config, whois }) : null
  return async (request, response) => {
    try {
      const headers = receivedHeaders(request.rawHeaders)
      if (dev) checkDevRequest({ headers, port: dev.port })
      else checkServedRequest({ headers, config })
      const origin = dev ? `http://${single({ headers, name: 'host' })}` : `https://${config.host}`
      if (await serveMemories({ request, response, headers, ui, db, origin, config: settings, memories })
        || servePage({ request, response, headers, ui, db, origin, config: settings })) return
      const route = Object.hasOwn(routes, request.url) ? routes[request.url] : null
      if (!route) refuse(404, 'not found')
      const handle = Object.hasOwn(route, request.method) ? route[request.method] : null
      if (!handle) refuse(405, 'method not allowed')
      const machine = await machineLabel({ headers, config, whois })
      // Each lane has its own hourly window, so a Field Guide backfill cannot hold back core days.
      if (request.url === ingestPath) checkRate({ machine, now: Date.now() })
      if (request.url === fieldGuidePath) checkRate({ machine: `${machine}/field-guide`, now: Date.now() })
      const body = request.method === 'POST'
        ? await readJsonBody({ request, response, headers, maxBytes: maxIngestBytes })
        : checkBodyless(headers)
      send({ response, status: 200, body: handle({ body, machine, db }) })
    } catch (error) {
      if (!(error instanceof Refusal)) {
        send({ response, status: 500, body: { error: 'internal error' } })
        process.stderr.write(`workflow-analytics-hub: ${error.stack}\n`)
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


// The database sits in a private folder and, once created, is a regular file, never a link.
const requireDatabaseFile = (path, { create = true } = {}) => {
  requirePrivateDirectory(dirname(path))
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (stat ? !stat.isFile() : !create) fail('the hub database must exist as a regular file')
  return path
}

const openDatabase = (path) => {
  const db = new DatabaseSync(path, { timeout: 5000 })
  try {
    db.exec('PRAGMA journal_mode = WAL')
    // SQLite gives the WAL files the database's mode, so an owner-only database keeps them private too.
    for (const file of [path, `${path}-wal`, `${path}-shm`]) if (existsSync(file)) chmodSync(file, 0o600)
    db.exec(analyticsSchema)
    return db
  } catch (error) {
    db.close()
    throw error
  }
}

/** Starts the production hub on its unix socket. It never binds a TCP port. */
export const startHub = async ({ config, whois = tailscaleWhois(config.tailscaleSocket ?? defaultTailscaleSocket), uiDirectory }) => {
  const ui = loadAnalyticsUi(uiDirectory)
  prepareSocket(config.socket)
  const db = openDatabase(requireDatabaseFile(config.database))
  const server = hubServer({ config, db, ui, whois })
  await listen(server, config.socket)
  chmodSync(config.socket, 0o600)
  return { server, db }
}

/**
 * Starts a dev hub on loopback with a scratch database. `memories` names a scratch guide root: any
 * program on this computer can reach a dev hub, so it must not be a guide in use.
 */
const startDevHub = async ({ port = 0, uiDirectory, memories }) => {
  const ui = loadAnalyticsUi(uiDirectory)
  const stateDir = mkdtempSync(join(tmpdir(), 'workflow-analytics-dev-'))
  const database = join(stateDir, 'hub.db')
  const db = openDatabase(database)
  dreamOnHub({ db, now: Date.now(), reportHour: 0, ifDue: false })
  const dev = { port, ...(memories && { memories: { guideRoot: memories, machines: ['dev'] } }) }
  const server = hubServer({ db, ui, dev })
  await listen(server, { host: '127.0.0.1', port })
  dev.port = server.address().port
  return { server, db, stateDir, url: `http://127.0.0.1:${dev.port}` }
}

const requirePath = ({ value, label }) => {
  if (typeof value !== 'string' || !isAbsolute(value)) fail(`hub config ${label} must be an absolute path`)
  if (/[\x00-\x1f\x7f]/u.test(value)) fail(`hub config ${label} must not contain control characters`)
  // A `..` after a link resolves through the link's target, not lexically, so none is allowed.
  if (value.split('/').includes('..')) fail(`hub config ${label} must not contain a .. segment`)
}

// Paths go into systemd units and onto a unix socket, so they hold no control characters and the
// socket fits the platform limit.
const requireConfigPaths = (config) => {
  for (const label of ['socket', 'database', 'tailscaleSocket']) {
    if (config[label] === undefined && label === 'tailscaleSocket') continue
    requirePath({ value: config[label], label })
  }
  if (Buffer.byteLength(config.socket) > 107) fail('hub config socket must be at most 107 bytes')
}

// Display names are optional and shown only on pages; storage, parity, and ingest keep the label.
const requireLabels = ({ machines, labels }) => {
  if (labels === undefined) return
  const known = new Set(Object.values(machines))
  const names = isObject(labels) ? Object.entries(labels) : null
  const displayName = (name) => typeof name === 'string' && name.length >= 1 && name.length <= 40 && name === name.trim() && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(name)
  if (!names || names.some(([label, name]) => !known.has(label) || !displayName(name))
    || new Set(names.map(([, name]) => name)).size !== names.length) {
    fail('hub config labels must map machine labels to unique display names of 1 to 40 characters')
  }
}

// Off without the block. `machines` lists every enrolled machine that may read and change the
// guide; a machine that sends analytics is not one of them by default.
const requireMemories = ({ machines, memories }) => {
  if (memories === undefined) return
  if (!isObject(memories) || Object.keys(memories).sort().join() !== 'guideRoot,machines') fail('hub config memories must hold only guideRoot and machines')
  requirePath({ value: memories.guideRoot, label: 'memories guideRoot' })
  const known = Object.values(machines)
  const listed = memories.machines
  if (!Array.isArray(listed) || listed.length === 0 || listed.some((label) => !known.includes(label)) || new Set(listed).size !== listed.length) {
    fail('hub config memories machines must list at least one machine label from machines, each once')
  }
}

const requireHubHost = ({ host, directoryPort }) => {
  const match = typeof host === 'string' && /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?(?::([1-9]\d{0,4}))?$/u.exec(host)
  if (!match || Number(match[1] ?? 0) > 65535) fail('hub config host must be a host name with an optional port (1–65535)')
  if (directoryPort === undefined) return
  if (!Number.isInteger(directoryPort) || directoryPort < 1 || directoryPort > 65535 || directoryPort === Number(match[1] ?? 443)) {
    fail('hub config directoryPort must be an HTTPS port (1–65535) different from the hub port')
  }
}

/** Reads the hub config: the hub host, the allowed logins, the machine map, display names, its two paths, and who may open Memories. */
const readHubConfig = (path) => {
  const config = JSON.parse(readFileSync(path, 'utf8'))
  const fields = ['host', 'directoryPort', 'logins', 'machines', 'labels', 'socket', 'database', 'tailscaleSocket', 'reportHour', 'memories']
  if (!isObject(config) || Object.keys(config).some((field) => !fields.includes(field))) fail('invalid hub config fields')
  requireHubHost(config)
  if (!Array.isArray(config.logins) || config.logins.length === 0 || config.logins.some((login) => typeof login !== 'string' || !/^[^\s,]{1,256}$/u.test(login))) {
    fail('hub config logins must list at least one login')
  }
  if (!isObject(config.machines)) fail('hub config machines must be an object')
  const labels = Object.values(config.machines)
  if (labels.some((label) => typeof label !== 'string' || !machineLabelPattern.test(label)) || new Set(labels).size !== labels.length) {
    fail('hub config machines must map node IDs to unique labels of lowercase letters, digits, and hyphens')
  }
  requireLabels(config)
  requireMemories(config)
  requireConfigPaths(config)
  const reportHour = config.reportHour === undefined ? 7 : config.reportHour
  if (!Number.isInteger(reportHour) || reportHour < 0 || reportHour > 23) fail('hub config reportHour must be an hour from 0 to 23')
  return { ...config, reportHour }
}

const usage = [
  'Usage: workflow-analytics-hub.mjs serve (--config <file> | --dev [--port <n>] [--memories <scratch-guide-root>]) [--ui-dir <dir>]',
  '       workflow-analytics-hub.mjs setup --config <file> [--dry-run] [--remove | --rollback | --resume]',
  '       workflow-analytics-hub.mjs backup --config <file>',
  '       workflow-analytics-hub.mjs drop --config <file> --machine <label> [--integration field-guide]',
  '       workflow-analytics-hub.mjs parity --config <file> --machine <label> --from <date> --to <date>',
].join('\n')

const scheduleHubDream = ({ server, db, reportHour }) => {
  const run = () => {
    try {
      dreamOnHub({ db, now: Date.now(), reportHour, ifDue: true })
    } catch {
      process.stderr.write('Workflow analytics hub: could not publish the report or prune expired data.\n')
    }
  }
  run()
  const timer = setInterval(run, 3600000).unref()
  server.once('close', () => clearInterval(timer))
}

const serve = async (args) => {
  const { values } = parseArgs({
    args,
    options: { config: { type: 'string' }, dev: { type: 'boolean' }, port: { type: 'string' }, memories: { type: 'string' }, 'ui-dir': { type: 'string' } },
  })
  if (values.dev ? values.config !== undefined : values.config === undefined || values.port !== undefined || values.memories !== undefined) fail(usage)
  if (values.memories !== undefined) requirePath({ value: values.memories, label: 'memories guideRoot' })
  const port = values.port === undefined ? 0 : Number(values.port)
  if (!Number.isInteger(port) || port < 0 || port > 65535) fail('--port must be a port number')
  const uiDirectory = values['ui-dir']
  const config = values.dev ? null : readHubConfig(values.config)
  const hub = config ? await startHub({ config, uiDirectory }) : await startDevHub({ port, uiDirectory, memories: values.memories })
  if (config) scheduleHubDream({ ...hub, reportHour: config.reportHour })
  process.stdout.write(`${JSON.stringify(values.dev ? { url: hub.url, stateDir: hub.stateDir } : { socket: hub.server.address() })}\n`)
  const stop = () => hub.server.close(() => hub.db.close())
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
}

const isEntryPoint = () => {
  try {
    return realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
  } catch {
    return false
  }
}

const setupModes = ['remove', 'rollback', 'resume']

const setup = async (args) => {
  const { values } = parseArgs({ args, options: {
    config: { type: 'string' }, 'dry-run': { type: 'boolean' }, ...Object.fromEntries(setupModes.map((mode) => [mode, { type: 'boolean' }])),
  } })
  const modes = setupModes.filter((mode) => values[mode])
  if (values.config === undefined || modes.length > 1) fail(usage)
  return setupHub({ config: readHubConfig(values.config), mode: modes[0] ?? 'apply', dryRun: Boolean(values['dry-run']) })
}

/** The page projections of one machine's dates, from the rows the hub stored. */
const parity = (args) => {
  const { values } = parseArgs({ args, options: { config: { type: 'string' }, machine: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' } } })
  if (!values.config || !values.machine) fail(usage)
  const dates = datesBetween({ from: values.from, to: values.to })
  const db = new DatabaseSync(readHubConfig(values.config).database, { readOnly: true })
  try {
    // The Log reads the stored rows; Overview and Reports read the stored summary.
    const stored = db.prepare(`SELECT rows, metrics FROM ingest_ledger JOIN ingest_metrics USING (machine, date)
      WHERE machine = ? AND date = ?`)
    return parityLines(dates.map((date) => {
      const day = stored.get(values.machine, date)
      if (!day) fail(`${values.machine} has no stored rows for ${date}`)
      const rows = JSON.parse(day.rows)
      // Migrated days carry no collector release; parity compares native days only.
      if (rows.find(({ kind }) => kind === 'day').collectorRelease === 'unknown') fail(`${date} is not a native day`)
      return { date, rows, summary: JSON.parse(day.metrics) }
    }))
  } finally {
    db.close()
  }
}

const commands = {
  serve,
  setup: async (args) => process.stdout.write(`${JSON.stringify(await setup(args), null, 2)}\n`),
  backup: (args) => {
    const { values } = parseArgs({ args, options: { config: { type: 'string' } } })
    if (!values.config) fail(usage)
    process.stdout.write(`${JSON.stringify(backupHub(readHubConfig(values.config)))}\n`)
  },
  parity: (args) => process.stdout.write(parity(args).map((line) => `${line}\n`).join('')),
  // Deletes one machine's analytics rows, or only its Field Guide rows. Running it again deletes nothing.
  drop: (args) => {
    const { values } = parseArgs({ args, options: { config: { type: 'string' }, machine: { type: 'string' }, integration: { type: 'string' } } })
    if (!values.config || !machineLabelPattern.test(values.machine ?? '') || ![undefined, 'field-guide'].includes(values.integration)) fail(usage)
    const db = openDatabase(requireDatabaseFile(readHubConfig(values.config).database, { create: false }))
    try {
      process.stdout.write(`${JSON.stringify(dropMachine({ db, machine: values.machine, integration: values.integration }))}\n`)
    } finally {
      db.close()
    }
  },
}

const main = async () => {
  const [command, ...args] = process.argv.slice(2)
  if (!Object.hasOwn(commands, command)) fail(usage)
  return commands[command](args)
}

if (isEntryPoint()) {
  main().catch((error) => {
    process.stderr.write(`${basename(process.argv[1])}: ${error.message}\n`)
    process.exitCode = 1
  })
}
