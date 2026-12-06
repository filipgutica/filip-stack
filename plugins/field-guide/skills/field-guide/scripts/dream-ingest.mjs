// The outbox owns one complete envelope per activity date. A failed request leaves the
// exact bytes queued, and a successful response records which hub received them.
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { catchUpDays } from './dream-read.mjs'
import { exact, modelTokenTotals } from './dream-sessions.mjs'
import { dateBefore, dreamPaths, ensureDirInside, localDate, readJsonFile, readJsonl, withRunLock, writeJsonDurably } from './dream-state.mjs'
import { envelopeDays, ledgerDays, serializeEnvelope, wireDate } from './dream-wire-schema.mjs'
import { previewNight, wireKey, wireLedger } from './dream-wire.mjs'
import { readHubAnswer } from './hub-http.mjs'
import { readHubConfig } from './project-sync.mjs'

const latestMetrics = ({ paths, since }) => {
  const days = new Map()
  for (const metric of readJsonl(paths.metrics)) {
    if (metric.instrument === 'nightly' && wireDate(metric.date) && metric.date >= since) days.set(metric.date, metric)
  }
  return [...days.values()].sort((a, b) => a.date.localeCompare(b.date))
}

const ledgerByDay = (path) => {
  const days = new Map()
  for (const row of readJsonl(path)) {
    if (!days.has(row.date)) days.set(row.date, [])
    days.get(row.date).push(row)
  }
  return days
}

const loadOutbox = ({ paths, now, today }) => {
  ensureDirInside({ dir: paths.outbox, root: paths.guideRoot })
  const items = new Map()
  const oldest = dateBefore({ date: today, days: ledgerDays })
  for (const name of readdirSync(paths.outbox)) {
    if (!name.endsWith('.json') || !wireDate(name.slice(0, -5))) continue
    const date = name.slice(0, -5)
    const path = join(paths.outbox, name)
    const item = readJsonFile({ path, fallback: null })
    if (!Number.isFinite(item?.queuedAt) || item.queuedAt < now - envelopeDays * 86400000 || date < oldest) {
      unlinkSync(path)
    } else {
      items.set(date, item)
    }
  }
  return items
}

const savedPromptRows = ({ cached, metric, live }) => {
  if (cached?.live) return JSON.parse(cached.text).rows
  if (!live || metric.night === undefined) return null
  const preview = previewNight({ guideRoot: live, night: metric.night })
  const rows = preview.rows
  return preview.date === metric.date && rows?.filter(({ kind }) => kind === 'prompt').length === metric.eligible_prompts ? rows : null
}

const queueDay = ({ metric, previous, key, ledger, escaped, live, now, backfill }) => {
  const liveRows = savedPromptRows({ cached: previous, metric, live })
  const text = wireLedger({ metric, ledger, key, escaped, liveRows })
  if (!backfill && previous?.text === text) return null
  const queuedAt = previous?.sentTo ? now : previous?.queuedAt ?? now
  return { text, queuedAt, sentTo: null, live: Boolean(liveRows) }
}

const queueDays = ({ paths, items, today, now, backfill }) => {
  const since = dateBefore({ date: today, days: backfill ? ledgerDays : catchUpDays + 1 })
  const metrics = latestMetrics({ paths, since }).filter(({ date }) => date <= today)
  if (metrics.length === 0) return
  const key = wireKey({ guideRoot: paths.guideRoot })
  const ledger = ledgerByDay(paths.ledger)
  const escaped = readJsonFile({ path: paths.reviewValue, fallback: null })?.escaped?.weeks ?? []
  const newest = metrics.at(-1).date
  for (const metric of metrics) {
    const { date } = metric
    const item = queueDay({
      metric, previous: items.get(date), ledger: ledger.get(date) ?? [], key, now, backfill,
      escaped: date === newest ? escaped : [], live: !backfill && date === newest ? paths.guideRoot : null,
    })
    if (!item) continue
    writeJsonDurably({ path: join(paths.outbox, `${date}.json`), value: item, root: paths.guideRoot })
    items.set(date, item)
  }
}

const pushEnvelope = async ({ origin, date, item }) => {
  // Outbox files survive process restarts. Validate before every send, even after local edits.
  const envelope = JSON.parse(item.text)
  if (envelope.date !== date) throw new Error('outbox filename does not match its envelope date')
  const body = serializeEnvelope(envelope)
  try {
    const response = await fetch(new URL('/ingest/v1/push', origin), {
      method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json' }, body,
      signal: AbortSignal.timeout(10000),
    })
    return exact(await readHubAnswer(response), { recorded: (value) => value === true })
  } catch {
    return false
  }
}

const sendQueued = async ({ paths, items, origin }) => {
  const pending = [...items].filter(([, item]) => item.sentTo !== origin).sort(([a], [b]) => a.localeCompare(b))
  let sent = 0
  for (const [date, item] of pending) {
    if (!await pushEnvelope({ origin, date, item })) break
    writeJsonDurably({ path: join(paths.outbox, `${date}.json`), value: { ...item, sentTo: origin }, root: paths.guideRoot })
    sent += 1
  }
  return { status: sent === pending.length ? 'up-to-date' : 'queued', sent, pending: pending.length - sent }
}

export const pushNightly = ({ guideRoot, backfill = false, now = Date.now() }) => {
  const config = readHubConfig(join(guideRoot, 'hub.json'))
  const paths = dreamPaths(guideRoot)
  if (!config?.push && !existsSync(paths.outbox)) return { status: 'disabled' }
  const today = localDate(now)
  return withRunLock({ paths, action: () => {
    const items = loadOutbox({ paths, now, today })
    if (!config?.push) return { status: 'disabled' }
    queueDays({ paths, items, today, now, backfill })
    return sendQueued({ paths, items, origin: config.origin })
  } })
}

export const runHourlyHubTasks = async ({ guideRoot }) => {
  try {
    const result = await pushNightly({ guideRoot })
    if (result.status === 'queued') process.stderr.write('Field Guide hub: ingest is queued for retry.\n')
  } catch {
    process.stderr.write('Field Guide hub: could not prepare ingest. Check hub.json and the local dream files.\n')
  }
  const config = join(guideRoot, 'hub-server.json')
  if (!existsSync(config)) return
  try {
    // Keep SQLite out of every machine's module graph, including the lifecycle hook.
    const hub = fileURLToPath(new URL('field-guide-hub.mjs', import.meta.url))
    execFileSync(process.execPath, [hub, 'dream', '--config', config, '--if-due'], { timeout: 15000, stdio: 'pipe' })
  } catch {
    process.stderr.write('Field Guide hub: could not publish the report. Check hub-server.json and run hub dream directly for details.\n')
  }
}

export const localParity = ({ guideRoot, since }) => {
  const paths = dreamPaths(guideRoot)
  const ledger = ledgerByDay(paths.ledger)
  return latestMetrics({ paths, since }).map((metric) => ({
    date: metric.date, sessions: metric.interactive_sessions, prompts: metric.user_prompts, eligiblePrompts: metric.eligible_prompts,
    excluded: { opening: metric.excluded.opening ?? 0, 'outside-sources': metric.excluded['outside-sources'] ?? 0 },
    reviewRounds: (ledger.get(metric.date) ?? []).filter(({ kind }) => kind === 'review-round').length,
    delegates: metric.delegation?.delegates ?? { work: 0, review: 0 },
    tokens: modelTokenTotals(metric.sessions).reduce((sum, row) => sum + row.main + row.child, 0),
  }))
}
