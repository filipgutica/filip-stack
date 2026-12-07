import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { localDate } from './dream-calendar.mjs'
import { exact } from './dream-sessions.mjs'
import { serializeEnvelope, wireDate } from './dream-wire-schema.mjs'
import { cutoffDate, getState, pruneDays, setState, withPush, writeLedger } from './client-ledger.mjs'
import { writeAtomic, writeJson } from './client-files.mjs'
import { validStatus } from './client-status.mjs'

// The file contains the same bytes that will be POSTed. Receipts apply to one origin and body.
export const digest = ({ origin, body }) => createHash('sha256').update(origin ?? '').update('\0').update(body).digest('hex')

const retained = (db) => db.prepare('SELECT date, body, delivered, rejected FROM days WHERE date >= ? AND date < ? ORDER BY date')
  .all(cutoffDate(), localDate(Date.now()))

export const rejectedDates = ({ db, origin }) => retained(db).filter(({ body, rejected }) =>
  rejected && rejected === digest({ origin, body })).map(({ date }) => date)

const refreshRejections = ({ db, collectorRelease, retryRejected, date }) => {
  const name = 'rejectionCollectorRelease'
  const changed = getState(db, name) !== collectorRelease
  if (changed || (retryRejected && !date)) {
    db.exec('UPDATE days SET rejected = NULL WHERE rejected IS NOT NULL')
  } else if (retryRejected) {
    db.prepare('UPDATE days SET rejected = NULL WHERE date = ? AND rejected IS NOT NULL').run(date)
  }
  if (changed) setState({ db, name, value: collectorRelease })
}

export const stageOutbox = ({ db, root, origin, recovery }) => writeLedger({ db, action: () => {
  pruneDays(db)
  if (recovery) refreshRejections({ db, ...recovery })
  const dir = join(root, 'outbox')
  const pending = new Map()
  for (const { date, body, delivered, rejected } of retained(db)) {
    const envelope = JSON.parse(body)
    if (envelope.date !== date) throw new Error('ledger date does not match its envelope')
    const text = serializeEnvelope(envelope)
    const hash = digest({ origin, body: text })
    const path = join(dir, `${date}.json`)
    // A staged body can have reached the hub even if its receipt never committed.
    if (rejected === hash) continue
    if (delivered === hash && (!existsSync(path) || readFileSync(path, 'utf8') === text)) continue
    writeAtomic({ path, text })
    pending.set(date, { hash, body: text, path })
  }
  const files = existsSync(dir) ? readdirSync(dir) : []
  for (const file of files) {
    if (file.endsWith('.json') && wireDate(file.slice(0, -5)) && !pending.has(file.slice(0, -5))) rmSync(join(dir, file), { force: true })
  }
  return pending
} })

export const answer = async (response) => {
  if (response.status !== 200 || !response.body) {
    await response.body?.cancel()
    return null
  }
  const chunks = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.length
    if (size > 1024) return null
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks))
}

export const request = ({ origin, route, body }) => fetch(new URL(route, origin), {
  redirect: 'error', signal: AbortSignal.timeout(body ? 10000 : 1500),
  ...(body ? { method: 'POST', body, headers: { 'content-type': 'application/json' } } : {}),
})

const updateStatus = async ({ root, origin }) => {
  try {
    const status = await answer(await request({ origin, route: '/report/v1/status' }))
    if (validStatus(status)) writeJson(join(root, 'status.json'), { origin, status })
  } catch {
    // A temporary network failure leaves the last valid cache subject to its normal expiry.
  }
}

export const permanent = new Set([400, 413, 415])

const outcome = async ({ origin, body }) => {
  const response = await request({ origin, route: '/ingest/v1/push', body })
  if (permanent.has(response.status)) {
    await response.body?.cancel()
    return 'rejected'
  }
  return exact(await answer(response), { recorded: (value) => value === true }) ? 'delivered' : null
}

const sendDay = async ({ db, origin, date, item }) => {
  const { body, hash, path } = item
  // Clear the old delivery before sending. The hub can accept a POST whose reply is lost.
  db.prepare('UPDATE days SET delivered = NULL WHERE date = ?').run(date)
  const result = await outcome({ origin, body })
  if (!result) return null
  writeLedger({ db, action: () => {
    db.prepare('UPDATE days SET delivered = ?, rejected = ? WHERE date = ?')
      .run(result === 'delivered' ? hash : null, result === 'rejected' ? hash : null, date)
  } })
  if (existsSync(path) && readFileSync(path, 'utf8') === body) rmSync(path, { force: true })
  return result
}

/** Pushes the core days, then runs `lane`, another outbox, under its own lease. */
export const pushDays = async ({ db, root, origin, recovery, lane }) => {
  const result = await pushCore({ db, root, origin, recovery })
  return lane ? { ...result, fieldGuide: await withPush({ db, name: 'fieldGuideLease', action: lane }) } : result
}

const pushCore = ({ db, root, origin, recovery }) => withPush({ db, action: async () => {
  const pending = stageOutbox({ db, root, origin, recovery })
  let sent = 0
  let completed = 0
  try {
    for (const [date, item] of pending) {
      const result = await sendDay({ db, origin, date, item })
      if (!result) break
      if (result === 'delivered') sent += 1
      completed += 1
    }
  } catch {
    // The staged file stays queued when the request, response, or receipt fails.
  }
  await updateStatus({ root, origin })
  const rejected = rejectedDates({ db, origin })
  const remaining = pending.size - completed
  const status = remaining ? 'queued' : rejected.length ? 'rejected' : 'up-to-date'
  return { status, sent, pending: remaining, rejected }
} })
