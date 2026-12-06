#!/usr/bin/env node
import { existsSync, lstatSync, statSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { defaultRoot, hubOrigin, readHub, readJson } from './client-files.mjs'
import { getState, openLedger, setState } from './client-ledger.mjs'
import { cachedStatus } from './client-status.mjs'
import { setupTimer } from './client-timer.mjs'
import { dateBefore, localDate } from './dream-calendar.mjs'
import { collectDays, measure } from './dream-collect.mjs'
import { wireKey } from './dream-wire.mjs'
import { requirePrivateDirectory } from './hub-gate.mjs'
import { pushDays, rejectedDates, stageOutbox } from './dream-ingest.mjs'
import { expandHome } from './dream-reader.mjs'
import { collectorRelease, ledgerDays, serializeEnvelope, wireDate } from './dream-wire-schema.mjs'

const usage = 'Usage: workflow-analytics.mjs <setup | collect | outbox | push | print | status> [--root <dir>]'
const flags = {
  root: { type: 'string' }, date: { type: 'string' }, 'retry-rejected': { type: 'boolean' }, night: { type: 'string' }, 'if-due': { type: 'boolean' },
  hub: { type: 'string' }, push: { type: 'boolean' }, source: { type: 'string', multiple: true },
  since: { type: 'string' }, dev: { type: 'boolean' }, 'dry-run': { type: 'boolean' }, 'no-enable': { type: 'boolean' },
}
const options = {
  setup: ['hub', 'push', 'source', 'since', 'dry-run', 'no-enable', 'dev'],
  collect: ['night', 'if-due'], print: ['night'], push: ['dev', 'retry-rejected', 'date'], outbox: ['dev'], status: ['dev'],
}

const readRelease = (path) => {
  const version = readJson(path)?.version
  return collectorRelease(version) ? version : 'unknown'
}

const sourceOption = (value) => {
  const work = value.endsWith(':work')
  const root = resolve(expandHome(work ? value.slice(0, -5) : value))
  if (!statSync(root, { throwIfNoEntry: false })?.isDirectory()) throw new Error('--source must name an existing directory')
  return { root, work }
}

const readConfig = (root) => {
  const config = readJson(join(root, 'config.json'))
  if (config === null) return null
  if (!Array.isArray(config.sources) || config.sources.length === 0 || config.sources.some((source) =>
    typeof source?.root !== 'string' || !isAbsolute(source.root) || typeof source.work !== 'boolean'
  ) || (config.since !== null && config.since !== undefined && !wireDate(config.since))) {
    throw new Error('invalid collector config.json')
  }
  return config
}

const readPreviousHub = ({ root, values }) => {
  try {
    return readHub({ root, dev: values.dev })
  } catch (error) {
    if (values.hub === undefined) throw error
    // An explicit destination replaces invalid or dev-only configuration.
    return null
  }
}

const setupHub = ({ root, values }) => {
  const previousHub = readPreviousHub({ root, values })
  const url = values.hub === undefined ? previousHub?.url : hubOrigin({ value: values.hub, dev: values.dev })
  const push = values.push ?? (previousHub?.url === url && Boolean(previousHub?.push))
  if (push && !url) throw new Error('--push requires a hub origin')
  return url ? { url, push } : null
}

const setup = async ({ root, values }) => {
  const previous = readConfig(root)
  const sources = values.source?.map(sourceOption) ?? previous?.sources
  const since = values.since ?? previous?.since ?? localDate(Date.now())
  if (!sources?.length) throw new Error('setup requires at least one --source <dir>[:work]')
  if (!wireDate(since)) throw new Error('--since must be YYYY-MM-DD')
  const hub = setupHub({ root, values })
  const dryRun = Boolean(values['dry-run'])
  const enable = !values['no-enable']
  if (values.dev && enable) throw new Error('--dev requires --no-enable')
  const config = { sources, since }
  return { ...await setupTimer({ root, config, hub, dryRun, enable, dev: values.dev }), hub, ...config }
}

const activityDate = (night) => {
  const today = localDate(Date.now())
  if (!wireDate(night) || night > today || night <= dateBefore({ date: today, days: ledgerDays })) {
    throw new Error('--night must be a date within the retention window, ending today')
  }
  return dateBefore({ date: night, days: 1 })
}

const readDay = ({ root, db, config, night }) => {
  if (!night) throw new Error('print requires --night YYYY-MM-DD')
  const date = activityDate(night)
  const saved = db.prepare('SELECT body FROM days WHERE date = ?').get(date)
  if (!saved && config.since && date < config.since) return { status: 'before-since', date }
  const text = saved?.body ?? measure({ root, key: wireKey({ db, root }), config, dates: [date], collectorRelease: runningRelease() })[0].text
  return { night, ...JSON.parse(serializeEnvelope(JSON.parse(text))) }
}

const runningRelease = () => readRelease(new URL('../.claude-plugin/plugin.json', import.meta.url))

const configuredSources = (root) => {
  const config = readConfig(root)
  if (!config) throw new Error('collector config.json is missing')
  return config
}

const collect = ({ db, root, values }) => {
  const at = new Date().toISOString()
  const record = (status) => setState({ db, name: 'lastCollect', value: { at, status } })
  try {
    const result = collectDays({
      root, db, config: configuredSources(root), date: activityDate(values.night ?? localDate(Date.now())),
      collectorRelease: runningRelease(), ifDue: values['if-due'],
    })
    record(result.status)
    return result
  } catch (error) {
    record('failed')
    throw error
  }
}

const installedRelease = (root) => readRelease(join(root, 'runner/.claude-plugin/plugin.json'))

const commands = {
  status: ({ db, root, values }) => {
    const hub = readHub({ root, dev: values.dev })
    return {
      status: 'configured',
      collectorRelease: installedRelease(root),
      days: db.prepare('SELECT COUNT(*) AS count FROM days').get().count,
      lastCollect: getState(db, 'lastCollect'),
      rejected: rejectedDates({ db, origin: hub?.url }),
      report: cachedStatus({ root, dev: values.dev }),
    }
  },
  collect,
  print: ({ db, root, values }) => readDay({ root, db, config: configuredSources(root), night: values.night }),
  outbox: ({ db, root, values }) => {
    wireKey({ db, root, create: false })
    const origin = readHub({ root, dev: values.dev })?.url
    return { pending: [...stageOutbox({ db, root, origin }).keys()] }
  },
  push: ({ db, root, values }) => {
    const { date, 'retry-rejected': retryRejected } = values
    if (date !== undefined) {
      if (!retryRejected) throw new Error('--date requires --retry-rejected')
      if (!wireDate(date)) throw new Error('--date must be YYYY-MM-DD')
    }
    const hub = readHub({ root, dev: values.dev })
    if (!hub?.push) return { status: 'disabled' }
    wireKey({ db, root, create: false })
    return pushDays({ db, root, origin: hub.url, recovery: { collectorRelease: installedRelease(root), retryRejected, date } })
  },
}

const main = async () => {
  const [command, ...args] = process.argv.slice(2)
  if (!Object.hasOwn(options, command)) throw new Error(usage)
  const keys = ['root', ...options[command]]
  const { values } = parseArgs({ args, options: Object.fromEntries(keys.map((key) => [key, flags[key]])) })
  const root = resolve(expandHome(values.root ?? process.env.WORKFLOW_ANALYTICS_ROOT ?? defaultRoot()))
  if (lstatSync(root, { throwIfNoEntry: false })) requirePrivateDirectory(root)
  if (command === 'setup') return setup({ root, values })
  if (!existsSync(join(root, 'runner/scripts/workflow-analytics.mjs'))) return { status: 'not-configured' }
  const db = openLedger(root)
  try {
    return await commands[command]({ root, db, values })
  } finally {
    db.close()
  }
}

main().then((result) => {
  process.stdout.write(JSON.stringify(result, null, 2) + '\n')
  if (result.status === 'queued') process.exitCode = 1
}).catch((error) => {
  process.stderr.write(`Workflow analytics: ${error.message}\n`)
  process.exitCode = 1
})
