#!/usr/bin/env node
import { chmodSync, existsSync, statSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { parseArgs } from 'node:util'
import { defaultRoot, hubOrigin, readHub, readJson } from './client-files.mjs'
import { cachedStatus } from './client-status.mjs'
import { setupTimer } from './client-timer.mjs'
import { dateBefore, localDate } from './dream-calendar.mjs'
import { collectDays, measure } from './dream-collect.mjs'
import { pushDays, stageOutbox } from './dream-ingest.mjs'
import { expandHome } from './dream-reader.mjs'
import { collectorRelease, ledgerDays, serializeEnvelope, wireDate } from './dream-wire-schema.mjs'

const usage = 'Usage: workflow-analytics.mjs <setup | collect | outbox | push | print | status> [--root <dir>]'
const flags = {
  root: { type: 'string' }, night: { type: 'string' }, 'if-due': { type: 'boolean' },
  hub: { type: 'string' }, push: { type: 'boolean' }, source: { type: 'string', multiple: true },
  since: { type: 'string' }, 'dry-run': { type: 'boolean' }, 'no-enable': { type: 'boolean' },
}
const options = {
  setup: ['hub', 'push', 'source', 'since', 'dry-run', 'no-enable'],
  collect: ['night', 'if-due'], print: ['night'], push: [], outbox: [], status: [],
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

const setupHub = ({ root, values }) => {
  const previousHub = readHub(root)
  const url = values.hub === undefined ? previousHub?.url : hubOrigin(values.hub)
  const push = values.push ?? (previousHub?.url === url && Boolean(previousHub?.push))
  if (push && !url) throw new Error('--push requires a hub origin')
  return url ? { url, push } : null
}

const setup = ({ root, values }) => {
  const previous = readConfig(root)
  const sources = values.source?.map(sourceOption) ?? previous?.sources
  const since = values.since ?? previous?.since ?? null
  if (!sources?.length) throw new Error('setup requires at least one --source <dir>[:work]')
  if (since !== null && !wireDate(since)) throw new Error('--since must be YYYY-MM-DD')
  const hub = setupHub({ root, values })
  const dryRun = Boolean(values['dry-run'])
  return { ...setupTimer({ root, config: { sources, since }, hub, dryRun, enable: !values['no-enable'] }), hub }
}

const openLedger = (root) => {
  const path = join(root, 'ledger.db')
  const db = new DatabaseSync(path)
  try {
    chmodSync(path, 0o600)
    db.exec(`PRAGMA busy_timeout = 2000;
      CREATE TABLE IF NOT EXISTS days (
        date TEXT PRIMARY KEY, owner TEXT NOT NULL CHECK (owner IN ('native', 'migrated')),
        body TEXT NOT NULL, delivered TEXT
      )`)
    return db
  } catch (error) {
    db.close()
    throw error
  }
}

const writeLedger = async ({ db, action }) => {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = await action()
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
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
  const text = saved?.body ?? measure({ root, config, dates: [date], collectorRelease: runningRelease() })[0].text
  return { night, ...JSON.parse(serializeEnvelope(JSON.parse(text))) }
}

const runningRelease = () => readRelease(new URL('../.claude-plugin/plugin.json', import.meta.url))

const commands = {
  status: ({ db, root }) => ({
    status: 'configured',
    collectorRelease: readRelease(join(root, 'runner/.claude-plugin/plugin.json')),
    days: db.prepare('SELECT COUNT(*) AS count FROM days').get().count,
    report: cachedStatus(root),
  }),
  collect: ({ db, root, config, values }) => writeLedger({ db, action: () => collectDays({
    root, db, config, date: activityDate(values.night ?? localDate(Date.now())), collectorRelease: runningRelease(), ifDue: values['if-due'],
  }) }),
  print: ({ db, root, config, values }) => readDay({ root, db, config, night: values.night }),
  outbox: ({ db, root }) => writeLedger({ db, action: () => ({
    pending: [...stageOutbox({ db, root, origin: readHub(root)?.url }).keys()],
  }) }),
  push: ({ db, root }) => {
    const hub = readHub(root)
    if (!hub?.push) return { status: 'disabled' }
    return writeLedger({ db, action: () => pushDays({ db, root, origin: hub.url }) })
  },
}

const main = async () => {
  const [command, ...args] = process.argv.slice(2)
  if (!Object.hasOwn(options, command)) throw new Error(usage)
  const keys = ['root', ...options[command]]
  const { values } = parseArgs({ args, options: Object.fromEntries(keys.map((key) => [key, flags[key]])) })
  const root = resolve(expandHome(values.root ?? process.env.WORKFLOW_ANALYTICS_ROOT ?? defaultRoot()))
  if (command === 'setup') return setup({ root, values })
  const config = existsSync(join(root, 'runner/scripts/workflow-analytics.mjs')) ? readConfig(root) : null
  if (!config) return { status: 'not-configured' }
  const db = openLedger(root)
  try {
    return await commands[command]({ root, db, config, values })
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
