// The outbox owns one complete envelope per activity date. A failed request leaves the
// exact bytes queued, and a successful response records which hub received them.
import { existsSync, readdirSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { catchUpDays } from './dream-read.mjs'
import { exact, modelTokenTotals } from './dream-sessions.mjs'
import { dateBefore, dreamPaths, ensureDirInside, localDate, readJsonFile, readJsonl, withRunLock, writeJsonDurably } from './dream-state.mjs'
import { envelopeDays, ledgerDays, serializeEnvelope, wireDate } from './dream-wire-schema.mjs'
import { previewNight, wireKey, wireLedger } from './dream-wire.mjs'
import { readHubAnswer } from './hub-http.mjs'
import { refreshHubReport } from './hub-report-client.mjs'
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

const skippedDate = (date) => process.stderr.write(`Field Guide hub: skipped ingest for ${date}.\n`)

const loadOutbox = ({ paths, now, today }) => {
  ensureDirInside({ dir: paths.outbox, root: paths.guideRoot })
  const items = new Map()
  const oldest = dateBefore({ date: today, days: ledgerDays })
  for (const name of readdirSync(paths.outbox)) {
    const path = join(paths.outbox, name)
    if (/^\d{4}-\d{2}-\d{2}\.json\.\d+\.tmp$/u.test(name)) {
      unlinkSync(path)
      continue
    }
    const date = name.slice(0, -5)
    if (!name.endsWith('.json') || !wireDate(date)) continue
    try {
      const item = readJsonFile({ path, fallback: null })
      if (!Number.isFinite(item?.queuedAt) || item.queuedAt < now - envelopeDays * 86400000 || date < oldest) unlinkSync(path)
      else items.set(date, item)
    } catch {
      skippedDate(date)
    }
  }
  return items
}

const retainedMetrics = ({ paths, today, days }) => latestMetrics({
  paths, since: dateBefore({ date: today, days }),
}).filter(({ date }) => date <= today)

const envelopesFor = ({ paths, newest }) => {
  const key = wireKey({ guideRoot: paths.guideRoot })
  const ledger = ledgerByDay(paths.ledger)
  const escaped = readJsonFile({ path: paths.reviewValue, fallback: null })?.escaped?.weeks ?? []
  return (metric) => wireLedger({
    metric, ledger: ledger.get(metric.date) ?? [], key, escaped: metric.date === newest ? escaped : [],
  })
}

export const printNight = ({ guideRoot, night }) => previewNight({
  guideRoot, night,
  savedEnvelope: ({ paths, date, today }) => {
    const metrics = retainedMetrics({ paths, today, days: ledgerDays })
    const metric = metrics.find((entry) => entry.date === date)
    return metric ? JSON.parse(envelopesFor({ paths, newest: metrics.at(-1).date })(metric)) : null
  },
})

const saveItem = ({ paths, date, item }) => writeJsonDurably({
  path: join(paths.outbox, `${date}.json`), value: item, root: paths.guideRoot,
})

const queueDays = ({ paths, items, today, now, backfill }) => {
  // A catch-up night can update facts another catch-up window back.
  const metrics = retainedMetrics({ paths, today, days: backfill ? ledgerDays : 2 * catchUpDays + 1 })
  if (metrics.length === 0) return
  const envelope = envelopesFor({ paths, newest: metrics.at(-1).date })
  for (const metric of metrics) {
    const { date } = metric
    let text
    try {
      text = envelope(metric)
    } catch {
      skippedDate(date)
      items.delete(date)
      continue
    }
    const previous = items.get(date)
    if (!backfill && previous?.text === text) continue
    const queuedAt = previous?.sentTo || previous?.rejectedBy ? now : previous?.queuedAt ?? now
    const item = { text, queuedAt, sentTo: null }
    saveItem({ paths, date, item })
    items.set(date, item)
  }
}

const queuedBody = ({ date, item }) => {
  // Outbox files survive process restarts. Validate before every send, even after local edits.
  const envelope = JSON.parse(item.text)
  if (envelope.date !== date) throw new Error('outbox filename does not match its envelope date')
  return serializeEnvelope(envelope)
}

const pushEnvelope = async ({ origin, body }) => {
  try {
    const response = await fetch(new URL('/ingest/v1/push', origin), {
      method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json' }, body,
      signal: AbortSignal.timeout(10000),
    })
    if (response.status >= 400 && response.status < 500) {
      await response.body?.cancel().catch(() => {})
      return 'rejected'
    }
    return exact(await readHubAnswer(response), { recorded: (value) => value === true }) ? 'sent' : 'retry'
  } catch {
    return 'retry'
  }
}

const sendQueued = async ({ paths, items, origin }) => {
  const pending = [...items].filter(([, item]) => item.sentTo !== origin && item.rejectedBy !== origin)
    .sort(([a], [b]) => a.localeCompare(b))
  let sent = 0
  let remaining = pending.length
  for (const [date, item] of pending) {
    let body
    try {
      body = queuedBody({ date, item })
    } catch {
      skippedDate(date)
      remaining -= 1
      continue
    }
    const result = await pushEnvelope({ origin, body })
    if (result === 'retry') break
    if (result === 'rejected') {
      skippedDate(date)
      saveItem({ paths, date, item: { ...item, rejectedBy: origin } })
    } else {
      saveItem({ paths, date, item: { ...item, sentTo: origin } })
      sent += 1
    }
    remaining -= 1
  }
  return { status: remaining === 0 ? 'up-to-date' : 'queued', sent, pending: remaining }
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
  try {
    await refreshHubReport({ guideRoot })
  } catch {
    process.stderr.write('Field Guide hub: could not refresh report status.\n')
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
