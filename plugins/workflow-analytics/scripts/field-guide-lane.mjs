// The Field Guide lane: its own outbox folder, its own receipts, and its own route. It reads only
// the export path setup recorded, and it never reads or writes a core day, file, or receipt.
import { existsSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { cutoffDate, getState, setState } from './client-ledger.mjs'
import { writeAtomic } from './client-files.mjs'
import { localDate } from './dream-calendar.mjs'
import { answer, digest, permanent, request } from './dream-ingest.mjs'
import { exact } from './dream-sessions.mjs'
import { fieldGuideBodies } from './field-guide-wire.mjs'
import { wireDate } from './dream-wire-schema.mjs'

const route = '/ingest/v1/integrations/field-guide'
const stateName = 'fieldGuideLane'

const laneState = (db) => {
  const state = getState(db, stateName)
  return { delivered: state?.delivered ?? {}, rejected: state?.rejected ?? {}, unsupported: state?.unsupported ?? null, sentOn: state?.sentOn ?? null }
}

/**
 * The lane as it stands: `off` without a recorded export, `unsupported` on the day the hub last
 * answered 404, `missing` or `invalid-export` when the export cannot be sent, and otherwise the
 * bodies still to send and the dates the hub refused with their current body.
 */
export const fieldGuideLane = ({ db, origin, path }) => {
  if (!path) return { status: 'off' }
  const state = laneState(db)
  const today = localDate(Date.now())
  if (state.unsupported?.origin === origin && state.unsupported.date === today) return { status: 'unsupported', state }
  let bodies
  try {
    bodies = fieldGuideBodies(path)
  } catch {
    // Nothing from a file that fails the schema is sent, logged, or echoed.
    return { status: 'invalid-export', state }
  }
  if (!bodies) return { status: 'missing', state }
  const { pending, rejected } = laneDates({ bodies, state, origin, today })
  return { status: pending.size ? 'pending' : rejected.length ? 'rejected' : 'up-to-date', state, pending, rejected }
}

// The retained dates to send and those the hub refused with their current body. With every date
// delivered, the newest is sent again once a day, so a hub rolled back since then answers 404 and
// the lane reads unsupported.
const laneDates = ({ bodies, state, origin, today }) => {
  const pending = new Map()
  const rejected = []
  const retained = [...bodies].filter(([date]) => date >= cutoffDate() && date <= today)
    .map(([date, body]) => ({ date, body, hash: digest({ origin, body }) }))
  for (const { date, body, hash } of retained) {
    if (state.rejected[date] === hash) rejected.push(date)
    else if (state.delivered[date] !== hash) pending.set(date, { body, hash })
  }
  const newest = retained.filter(({ date }) => !rejected.includes(date)).at(-1)
  const sentToday = state.sentOn?.origin === origin && state.sentOn.date === today
  if (!pending.size && newest && !sentToday) pending.set(newest.date, { body: newest.body, hash: newest.hash })
  return { pending, rejected }
}

const outcome = async ({ origin, body }) => {
  const response = await request({ origin, route, body })
  if (response.status === 404 || permanent.has(response.status)) {
    await response.body?.cancel()
    return response.status === 404 ? 'unsupported' : 'rejected'
  }
  return exact(await answer(response), { recorded: (value) => value === true }) ? 'delivered' : null
}

const stageFiles = ({ root, pending }) => {
  const dir = join(root, 'outbox-field-guide')
  for (const [date, { body }] of pending) writeAtomic({ path: join(dir, `${date}.json`), text: body })
  for (const file of existsSync(dir) ? readdirSync(dir) : []) {
    if (file.endsWith('.json') && wireDate(file.slice(0, -5)) && !pending.has(file.slice(0, -5))) rmSync(join(dir, file), { force: true })
  }
  return dir
}

// Sends each pending date in order and records its receipt. It stops at the first date whose
// outcome is unknown, and returns 'unsupported' when the hub answers 404.
const sendPending = async ({ db, dir, origin, lane }) => {
  const { state } = lane
  for (const [date, { body, hash }] of lane.pending) {
    const result = await outcome({ origin, body })
    if (!result) return null
    state.unsupported = result === 'unsupported' ? { origin, date: localDate(Date.now()) } : null
    state.sentOn = { origin, date: localDate(Date.now()) }
    if (result === 'unsupported') {
      setState({ db, name: stateName, value: state })
      return result
    }
    state.delivered[date] = result === 'delivered' ? hash : undefined
    state.rejected[date] = result === 'rejected' ? hash : undefined
    if (result === 'rejected') lane.rejected.push(date)
    setState({ db, name: stateName, value: state })
    rmSync(join(dir, `${date}.json`), { force: true })
    lane.pending.delete(date)
  }
  return null
}

/**
 * Sends the lane's pending dates under the caller's push lease. A 404 pauses the lane for the day.
 * `retryRejected` forgets every receipt, so each date in the export is sent again, as after the
 * hub's rows were dropped; the hub replaces equal dates.
 */
export const pushFieldGuide = async ({ db, root, origin, path, retryRejected }) => {
  if (retryRejected) setState({ db, name: stateName, value: { delivered: {}, rejected: {}, unsupported: null } })
  const lane = fieldGuideLane({ db, origin, path })
  if (!lane.pending) return { status: lane.status, rejected: lane.rejected ?? [] }
  const dir = stageFiles({ root, pending: lane.pending })
  const state = lane.state
  try {
    if (await sendPending({ db, dir, origin, lane }) === 'unsupported') return { status: 'unsupported', rejected: lane.rejected }
  } catch {
    // The staged file stays queued when the request or response fails.
  }
  const status = lane.pending.size ? 'queued' : lane.rejected.length ? 'rejected' : 'up-to-date'
  // Receipts for dates the export no longer holds are dropped, so the state stays one entry per date.
  const kept = (receipts) => Object.fromEntries(Object.entries(receipts).filter(([date, hash]) => hash && date >= cutoffDate()))
  setState({ db, name: stateName, value: { ...state, delivered: kept(state.delivered), rejected: kept(state.rejected) } })
  return { status, pending: lane.pending.size, rejected: lane.rejected.sort() }
}
