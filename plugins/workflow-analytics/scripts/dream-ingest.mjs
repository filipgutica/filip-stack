import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { dateBefore, localDate } from './dream-calendar.mjs'
import { exact } from './dream-sessions.mjs'
import { ledgerDays, serializeEnvelope, wireDate } from './dream-wire-schema.mjs'
import { readJson, writeAtomic, writeJson } from './client-files.mjs'
import { validStatus } from './client-status.mjs'

// The file contains the same bytes that will be POSTed. Receipts apply to one origin and body.
const digest = ({ origin, body }) => createHash('sha256').update(origin ?? '').update('\0').update(body).digest('hex')

const retained = (db) => db.prepare('SELECT date, body, delivered FROM days WHERE date >= ? AND date < ? ORDER BY date')
  .all(dateBefore({ date: localDate(Date.now()), days: ledgerDays }), localDate(Date.now()))

export const stageOutbox = ({ db, root, origin }) => {
  const dir = join(root, 'outbox')
  const pending = new Map()
  for (const { date, body, delivered } of retained(db)) {
    const envelope = JSON.parse(body)
    if (envelope.date !== date) throw new Error('ledger date does not match its envelope')
    const text = serializeEnvelope(envelope)
    const hash = digest({ origin, body: text })
    const path = join(dir, `${date}.json`)
    // A staged body can have reached the hub even if its receipt never committed.
    if (delivered === hash && (!existsSync(path) || readFileSync(path, 'utf8') === text)) continue
    writeAtomic({ path, text })
    pending.set(date, hash)
  }
  const files = existsSync(dir) ? readdirSync(dir) : []
  for (const file of files) {
    if (file.endsWith('.json') && wireDate(file.slice(0, -5)) && !pending.has(file.slice(0, -5))) rmSync(join(dir, file), { force: true })
  }
  return pending
}

const answer = async (response) => {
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

const request = async ({ origin, route, body }) => answer(await fetch(new URL(route, origin), {
  redirect: 'error', signal: AbortSignal.timeout(body ? 10000 : 1500),
  ...(body ? { method: 'POST', body, headers: { 'content-type': 'application/json' } } : {}),
}))

const updateStatus = async ({ root, origin }) => {
  try {
    const status = await request({ origin, route: '/report/v1/status' })
    if (validStatus(status)) writeJson(join(root, 'status.json'), { origin, status })
  } catch {
    // A temporary network failure leaves the last valid cache subject to its normal expiry.
  }
}

export const pushDays = async ({ db, root, origin }) => {
  const pending = stageOutbox({ db, root, origin })
  const receipt = db.prepare('UPDATE days SET delivered = ? WHERE date = ?')
  let sent = 0
  try {
    for (const [date, hash] of pending) {
      const path = join(root, 'outbox', `${date}.json`)
      const body = serializeEnvelope(readJson(path))
      if (digest({ origin, body }) !== hash) throw new Error('outbox changed before push')
      // A lost response can mean the hub accepted the write. Drop the old receipt before trying.
      receipt.run(null, date)
      const result = await request({ origin, route: '/ingest/v1/push', body })
      if (!exact(result, { recorded: (value) => value === true })) break
      receipt.run(hash, date)
      sent += 1
    }
  } catch {
    // The staged file stays queued when the request, response, or receipt fails.
  }
  await updateStatus({ root, origin })
  return { status: sent === pending.size ? 'up-to-date' : 'queued', sent, pending: pending.size - sent }
}
