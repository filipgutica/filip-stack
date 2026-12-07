// `field-guide.mjs hub join | leave | status`: point a guide at a hub, with the runner that syncs
// it hourly, and check every machine's latest exchange and receipt.
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual, parseArgs } from 'node:util'
import { install } from './dream-install.mjs'
import { fail } from './portable-schema.mjs'
import { parseHubConfig, readHubConfig } from './project-sync.mjs'
import { writeAtomic } from './runner-files.mjs'
import { hubTransport, runSync, validateStatus } from './sync-client.mjs'

const usage = [
  'Usage: field-guide.mjs hub join --url <url> [--projects] [--dry-run] [--guide-root <dir>]',
  '       field-guide.mjs hub join (--rollback | --resume) [--dry-run] [--guide-root <dir>]',
  '       field-guide.mjs hub leave [--dry-run] [--guide-root <dir>]',
  '       field-guide.mjs hub status [--expect <label,...>] [--projects-on <label,...>] [--since <time>] [--max-age <n>(m|h|d)] [--guide-root <dir>]',
].join('\n')

const options = Object.fromEntries([
  ...['url', 'guide-root', 'expect', 'projects-on', 'since', 'max-age'].map((name) => [name, { type: 'string' }]),
  ...['projects', 'dry-run', 'rollback', 'resume'].map((name) => [name, { type: 'boolean' }]),
])

// hub.json is the user's file: join writes it when absent, keeps it when it already says the
// same, and refuses any other content.
const hubFile = ({ path, url, projects }) => {
  const wanted = { url, ...(projects ? { projects: true } : {}) }
  parseHubConfig(wanted)
  if (!existsSync(path)) return { state: 'written', text: `${JSON.stringify(wanted, null, 2)}\n` }
  let current
  try {
    current = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    current = null
  }
  if (!isDeepStrictEqual(current, wanted)) fail(`${path} names other hub settings; run hub leave first to replace them`)
  return { state: 'current' }
}

const joinHub = async ({ guideRoot, values, store }) => {
  const mode = values.rollback ? 'rollback' : values.resume ? 'resume' : 'apply'
  const dryRun = Boolean(values['dry-run'])
  if (mode === 'rollback' || (mode === 'resume' && !values.url)) return { runner: await install({ guideRoot, mode, dryRun }) }
  if (!values.url) fail(usage)
  const path = join(guideRoot, 'hub.json')
  const hub = hubFile({ path, url: values.url, projects: values.projects })
  if (values.projects) store.requireProjectSyncReaders()
  const runner = await install({ guideRoot, mode, dryRun })
  if (dryRun) return { hubConfig: hub.state, runner }
  if (hub.text) writeAtomic({ path, text: hub.text })
  const { origin, projects } = readHubConfig(path)
  try {
    return { hubConfig: hub.state, runner, sync: await runSync({ guideRoot, store, post: hubTransport(origin), projects }) }
  } catch (error) {
    process.exitCode = 1
    return { hubConfig: hub.state, runner, sync: { failed: error.message } }
  }
}

// Removes hub.json only; sync-state.json keeps the tombstones a later join still needs.
const leaveHub = ({ guideRoot, values }) => {
  const path = join(guideRoot, 'hub.json')
  if (!existsSync(path)) return { status: 'not-joined' }
  if (values['dry-run']) return { status: 'dry-run', removed: path }
  rmSync(path)
  return { status: 'left', removed: path }
}

const ageUnits = { m: 60000, h: 3600000, d: 86400000 }

// The oldest exchange and receipt time that passes: the later of --since and now minus --max-age.
const cutoff = (values) => {
  const times = []
  if (values.since !== undefined) {
    const since = Date.parse(values.since)
    if (Number.isNaN(since)) fail('--since takes an ISO 8601 time')
    times.push(since)
  }
  if (values['max-age'] !== undefined) {
    const age = /^([1-9]\d{0,5})([mhd])$/u.exec(values['max-age'])
    if (!age) fail('--max-age takes a number and m, h, or d, such as 24h')
    times.push(Date.now() - Number(age[1]) * ageUnits[age[2]])
  }
  return times.length ? Math.max(...times) : null
}

/** Each expected machine's problems, in the order the fresh-exchange check reads them. */
const problemsOf = ({ row, revision, oldest, projects }) => {
  if (!row) return ['not in the hub machine map']
  if (!row.exchangeAt) return ['never exchanged']
  if (!row.receiptAt) return ['no receipt after its exchange']
  return [
    !row.matched && 'receipt does not match its exchange',
    row.receiptRevision < revision && `receipt is behind revision ${revision}`,
    Date.parse(row.receiptAt) < Date.parse(row.exchangeAt) && 'receipt is older than its exchange',
    oldest !== null && Date.parse(row.exchangeAt) < oldest && 'exchange is too old',
    oldest !== null && Date.parse(row.receiptAt) < oldest && 'receipt is too old',
    projects && !row.projects && 'last exchange carried no project subscriptions',
  ].filter(Boolean)
}

const hubStatus = async ({ guideRoot, values }) => {
  const hub = readHubConfig(join(guideRoot, 'hub.json'))
  if (!hub) fail('hub.json is missing; run hub join first')
  const oldest = cutoff(values)
  const { revision, machines } = validateStatus(await hubTransport(hub.origin)('/sync/v1/status'))
  const expected = values.expect ? values.expect.split(',') : machines.map(({ label }) => label)
  // Only the caller knows which machines have project sync on, so it names them.
  const projects = new Set(values['projects-on']?.split(',') ?? [])
  const problems = Object.fromEntries([...new Set([...expected, ...projects])]
    .map((label) => [label, problemsOf({ row: machines.find((row) => row.label === label), revision, oldest, projects: projects.has(label) })])
    .filter(([, list]) => list.length > 0))
  if (Object.keys(problems).length > 0) process.exitCode = 1
  return { status: Object.keys(problems).length ? 'failing' : 'ok', revision, machines, problems }
}

/** `field-guide.mjs hub <join | leave | status>`. */
export const hubCommand = async ({ args, store }) => {
  const [action, ...rest] = args
  const handlers = { join: joinHub, leave: leaveHub, status: hubStatus }
  if (!Object.hasOwn(handlers, action)) fail(usage)
  const { values } = parseArgs({ args: rest, options })
  if (values.rollback && values.resume) fail(usage)
  const guideRoot = store.guideRootFor(values['guide-root'])
  const result = await handlers[action]({ guideRoot, values, store })
  process.stdout.write(`${JSON.stringify({ guideRoot, result }, null, 2)}\n`)
}
