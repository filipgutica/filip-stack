#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import { existsSync, lstatSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { isAbsolute, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { defaultRoot, hubOrigin, readHub, readJson } from './client-files.mjs'
import { getState, openLedger, setState } from './client-ledger.mjs'
import { cachedStatus } from './client-status.mjs'
import { bundleRelease, runnerParts, setupTimer } from './client-timer.mjs'
import { dateBefore, datesBetween, localDate } from './dream-calendar.mjs'
import { backfillDays, collectDays, measure } from './dream-collect.mjs'
import { fieldGuideDays, fieldGuideSources, importFieldGuide, seedReviewedPrs } from './field-guide-import.mjs'
import { fieldGuideLane, pushFieldGuide } from './field-guide-lane.mjs'
import { fieldGuideExportIn } from './field-guide-wire.mjs'
import { exact } from './dream-sessions.mjs'
import { parityLines } from './hub-analytics.mjs'
import { treeHash } from './runner-install.mjs'
import { wireKey } from './dream-wire.mjs'
import { requirePrivateDirectory } from './hub-gate.mjs'
import { pushDays, rejectedDates, stageOutbox } from './dream-ingest.mjs'
import { modes as t3Modes, requestHistory } from './t3-requests.mjs'
import { expandHome } from './dream-reader.mjs'
import { ledgerDays, serializeEnvelope, wireDate } from './dream-wire-schema.mjs'

const usage = 'Usage: workflow-analytics.mjs <setup | hourly | collect | outbox | push | print | status | import-field-guide | backfill | t3-requests | parity> [--root <dir>]'
const flags = {
  't3-requests': { type: 'string' }, save: { type: 'boolean' },
  root: { type: 'string' }, date: { type: 'string' }, 'retry-rejected': { type: 'boolean' }, night: { type: 'string' }, 'if-due': { type: 'boolean' },
  hub: { type: 'string' }, push: { type: 'boolean' }, source: { type: 'string', multiple: true },
  since: { type: 'string' }, dev: { type: 'boolean' }, 'dry-run': { type: 'boolean' }, 'no-enable': { type: 'boolean' },
  remove: { type: 'boolean' }, rollback: { type: 'boolean' }, resume: { type: 'boolean' }, 'sources-from-field-guide': { type: 'string' },
  'guide-root': { type: 'string' }, 'field-guide': { type: 'string' }, from: { type: 'string' }, to: { type: 'string' },
}
const options = {
  't3-requests': ['from', 'to', 'save'],
  setup: ['t3-requests', 'hub', 'push', 'source', 'since', 'dry-run', 'no-enable', 'dev', 'remove', 'rollback', 'resume', 'sources-from-field-guide'],
  hourly: [], collect: ['night', 'if-due'], print: ['night'], push: ['dev', 'retry-rejected', 'date'], outbox: ['dev'], status: ['dev'],
  'import-field-guide': ['guide-root'], backfill: ['dev'], parity: ['from', 'to', 'field-guide'],
}
const setupModes = ['remove', 'rollback', 'resume']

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
  ) || (config.since !== null && config.since !== undefined && !wireDate(config.since))
    || (config.t3Requests !== undefined && !t3Modes.includes(config.t3Requests))
    || (config.fieldGuide !== undefined && (typeof config.fieldGuide !== 'string' || !isAbsolute(config.fieldGuide)))
    || (config.integrations !== undefined && !exact(config.integrations, { fieldGuide: (path) => typeof path === 'string' && isAbsolute(path) }))) {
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

// Sources come from --source or, without deny terms, from a Field Guide dream config. The Field
// Guide section follows the sources: on when they come from a Field Guide root that holds its
// export, off when --source names them, and as before when neither flag is given.
const setupSources = ({ values, previous }) => {
  const guideRoot = values['sources-from-field-guide']
  if (guideRoot === undefined) {
    const integrations = values.source ? undefined : previous?.integrations
    return { sources: values.source?.map(sourceOption) ?? previous?.sources, since: previous?.since, fieldGuide: previous?.fieldGuide, integrations }
  }
  if (values.source) throw new Error('use either --source or --sources-from-field-guide')
  // The history starts where Field Guide's does: at its since, or, without one, at the retention
  // limit. An earlier setup's since does not carry over; only --since replaces it.
  const fieldGuide = resolve(expandHome(guideRoot))
  const imported = fieldGuideSources(fieldGuide)
  const exported = fieldGuideExportIn(fieldGuide)
  return { sources: imported.sources, since: imported.since, fieldGuide, integrations: existsSync(exported) ? { fieldGuide: exported } : undefined }
}

const requestOption = (value, previous) => {
  const t3Requests = value ?? previous?.t3Requests ?? 'off'
  if (!t3Modes.includes(t3Requests)) throw new Error('--t3-requests must be off, local or local-and-windows')
  return t3Requests === 'off' ? {} : { t3Requests }
}

const setup = async ({ root, values }) => {
  const modes = setupModes.filter((mode) => values[mode])
  if (modes.length > 1) throw new Error('use at most one of --remove, --rollback, and --resume')
  const mode = modes[0] ?? 'apply'
  const dryRun = Boolean(values['dry-run'])
  const enable = !values['no-enable']
  if (values.dev && enable) throw new Error('--dev requires --no-enable')
  if (mode === 'remove' || mode === 'rollback') return setupTimer({ root, config: null, hub: null, dryRun, enable, dev: values.dev, mode })
  // A transition an earlier run recorded is finished on its own; this run's arguments wait for a rerun.
  const recorded = await setupTimer({ root, config: null, hub: null, dryRun, enable, dev: values.dev, mode: 'finish' })
  if (recorded) return recorded
  const previous = readConfig(root)
  const { sources, since: carried, fieldGuide, integrations } = setupSources({ values, previous })
  const since = values.since ?? (carried === undefined ? localDate(Date.now()) : carried)
  if (!sources?.length) throw new Error('setup requires at least one --source <dir>[:work]')
  if (since !== null && !wireDate(since)) throw new Error('--since must be YYYY-MM-DD')
  const hub = setupHub({ root, values })
  const config = { sources, since, ...requestOption(values['t3-requests'], previous), ...(fieldGuide ? { fieldGuide } : {}), ...(integrations ? { integrations } : {}) }
  return { ...await setupTimer({ root, config, hub, dryRun, enable, dev: values.dev, mode }), hub, ...config }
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
  const text = saved?.body ?? measure({ root, db, key: wireKey({ db, root }), config, dates: [date], collectorRelease: runningRelease })[0].text
  return { night, ...JSON.parse(serializeEnvelope(JSON.parse(text))) }
}

const runningRunner = fileURLToPath(new URL('..', import.meta.url))
const runningRelease = bundleRelease(runningRunner)

const configuredSources = (root) => {
  const config = readConfig(root)
  if (!config) throw new Error('collector config.json is missing')
  return config
}

// A client set up from Field Guide collects nothing until its history is imported, so neither the
// timer nor a run at load can claim a day that Field Guide measured.
const awaitingImport = ({ db, config }) => config.fieldGuide && getState(db, 'fieldGuideImport')?.guideRoot !== config.fieldGuide

// The import that releases collection reads the Field Guide root setup recorded and validated, so
// a mistyped root cannot import nothing and still count as done.
const importFrom = ({ config, values }) => {
  const guideRoot = values['guide-root'] === undefined ? config.fieldGuide : resolve(expandHome(values['guide-root']))
  if (!guideRoot) throw new Error('import-field-guide requires --guide-root <dir>')
  if (config.fieldGuide && guideRoot !== config.fieldGuide) throw new Error(`setup recorded the Field Guide root ${config.fieldGuide}; import from it`)
  fieldGuideSources(guideRoot)
  return guideRoot
}

// Record the runner that attempted collection, including abrupt exits that bypass catch.
const recordCollect = (db, at, status, escaped) => setState({ db, name: 'lastCollect', value: {
  at, status, release: runningRelease, tree: treeHash({ dir: runningRunner, parts: runnerParts }), ...(escaped ? { escaped } : {}),
} })

const collect = ({ db, root, values }) => {
  const at = new Date().toISOString()
  try {
    const config = configuredSources(root)
    if (awaitingImport({ db, config })) {
      recordCollect(db, at, 'awaiting-import')
      return { status: 'awaiting-import' }
    }
    // A client that imported before the reviewed-PR store existed seeds it here, once.
    if (config.fieldGuide) seedReviewedPrs({ db, guideRoot: config.fieldGuide })
    const result = collectDays({
      root, db, config, date: activityDate(values.night ?? localDate(Date.now())),
      collectorRelease: runningRelease, ifDue: values['if-due'],
    })
    recordCollect(db, at, result.status, result.escaped)
    return result
  } catch (error) {
    recordCollect(db, at, 'failed')
    throw error
  }
}

const installedRelease = (root) => bundleRelease(join(root, 'runner'))

// Each date must be a native day: parity never compares migrated history. With --field-guide it
// prints Field Guide's numbers for the same dates, the reference the native collector must match.
const parity = ({ db, values }) => {
  const dates = datesBetween({ from: values.from, to: values.to })
  const guideRoot = values['field-guide']
  const days = guideRoot ? fieldGuideDays({ guideRoot: resolve(expandHome(guideRoot)), dates }) : dates.map((date) => {
    const day = db.prepare('SELECT owner, body FROM days WHERE date = ?').get(date)
    if (day?.owner !== 'native') throw new Error(`${date} is not a native day (${day?.owner ?? 'missing'})`)
    return { date, rows: JSON.parse(day.body).rows }
  })
  return parityLines(days).map((line) => `${line}\n`).join('')
}

const backfill = async ({ db, root, values }) => {
  const config = configuredSources(root)
  if (awaitingImport({ db, config })) return { status: 'awaiting-import' }
  const result = backfillDays({ root, db, config, collectorRelease: runningRelease })
  const hub = readHub({ root, dev: values.dev })
  if (!hub?.push) return { ...result, push: 'disabled' }
  return { ...result, push: await pushDays({ db, root, origin: hub.url, recovery: { collectorRelease: installedRelease(root) }, lane: fieldGuideLaneFor({ db, root, origin: hub.url, config }) }) }
}

// The Field Guide lane runs only when setup recorded an export.
const fieldGuideLaneFor = ({ db, root, origin, config, retryRejected }) => {
  const path = config?.integrations?.fieldGuide
  return path && (() => pushFieldGuide({ db, root, origin, path, retryRejected }))
}

const commands = {
  't3-requests': ({ root, db, values }) => requestHistory({
    db, config: configuredSources(root), dates: datesBetween(values), save: values.save,
  }),
  status: ({ db, root, values }) => {
    const hub = readHub({ root, dev: values.dev })
    const receipt = readJson(join(root, 'setup.json'))
    return {
      status: receipt?.held ? 'held' : 'configured',
      collectorRelease: installedRelease(root),
      previousRelease: receipt?.previous?.release ?? null,
      days: db.prepare('SELECT COUNT(*) AS count FROM days').get().count,
      lastCollect: getState(db, 'lastCollect'),
      rejected: rejectedDates({ db, origin: hub?.url }),
      report: cachedStatus({ root, dev: values.dev }),
      fieldGuide: (({ status, rejected }) => ({ status, rejected: rejected ?? [] }))(fieldGuideLane({ db, origin: hub?.url, path: readConfig(root)?.integrations?.fieldGuide })),
    }
  },
  // Keep push independent so a bad transcript cannot strand an earlier upload or Field Guide.
  // The parent survives an out-of-memory abort and fails the timer even if push succeeds.
  hourly: (context) => {
    const at = new Date().toISOString()
    const child = spawnSync(process.execPath, [fileURLToPath(import.meta.url), 'collect', '--if-due', '--root', context.root], {
      stdio: ['ignore', 2, 2],
    })
    if (child.status !== 0) {
      process.exitCode = 1
      process.stderr.write(`Workflow analytics: collect failed (${child.error?.message ?? child.signal ?? child.status})\n`)
      recordCollect(context.db, at, 'failed')
    }
    return commands.push(context)
  },
  collect,
  'import-field-guide': ({ db, root, values }) => {
    const config = configuredSources(root)
    const guideRoot = importFrom({ config, values })
    const result = importFieldGuide({ db, key: wireKey({ db, root }), guideRoot, since: config.since })
    seedReviewedPrs({ db, guideRoot })
    setState({ db, name: 'fieldGuideImport', value: { at: new Date().toISOString(), guideRoot, migrated: result.migrated.length } })
    return result
  },
  backfill,
  parity,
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
    const lane = fieldGuideLaneFor({ db, root, origin: hub.url, config: readConfig(root), retryRejected: retryRejected && date === undefined })
    return pushDays({ db, root, origin: hub.url, recovery: { collectorRelease: installedRelease(root), retryRejected, date }, lane })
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
  process.stdout.write(typeof result === 'string' ? result : JSON.stringify(result, null, 2) + '\n')
  if (result.status === 'queued') process.exitCode = 1
}).catch((error) => {
  process.stderr.write(`Workflow analytics: ${error.message}\n`)
  process.exitCode = 1
})
