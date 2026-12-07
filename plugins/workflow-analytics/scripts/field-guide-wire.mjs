// The optional Field Guide section: the closed schema of Field Guide's analytics export (version 1)
// and of the one-date body the client posts to the hub. Core envelopes never carry these rows.
import { join } from 'node:path'
import { readSmallJson } from './client-files.mjs'
import { dateBefore, localDate } from './dream-calendar.mjs'
import { exact } from './dream-sessions.mjs'
import { ledgerDays, wireDate } from './dream-wire-schema.mjs'

/** The one file under a Field Guide root that workflow-analytics reads after the import. */
export const fieldGuideExportIn = (guideRoot) => join(guideRoot, 'analytics-export.json')

const count = (value) => Number.isSafeInteger(value) && value >= 0
const bool = (value) => typeof value === 'boolean'
const counts = (...names) => (value) => exact(value, Object.fromEntries(names.map((name) => [name, count])))
const timestamp = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value)
  && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value

const dayFields = {
  eligiblePrompts: count, scoredPrompts: count, corrections: count, captures: count,
  misses: counts('shown', 'notShown', 'unknown'), store: counts('active', 'candidate', 'standing', 'suppressed'),
}
const day = (value) => exact(value, dayFields)
const sync = (value) => exact(value, { at: timestamp, revision: count, current: (each) => each === null || bool(each), projects: bool })
const exportDay = (value) => exact(value, { date: wireDate, ...dayFields })
const nullable = (validate) => (value) => value === null || validate(value)

// The checked value as plain JSON, so a getter or toJSON cannot change the text after the check.
const plainCopy = (value) => {
  try {
    return JSON.parse(JSON.stringify(value) ?? 'null')
  } catch {
    return null
  }
}

/** One date's body as the exact bytes both ends accept, or throws without echoing a value. */
export const serializeFieldGuideDay = (value) => {
  const body = plainCopy(value)
  if (!exact(body, { date: wireDate, day: nullable(day), sync: nullable(sync) }) || (body.day === null && body.sync === null)) {
    throw new Error('invalid Field Guide day')
  }
  return JSON.stringify({ date: body.date, day: body.day, sync: body.sync })
}

/**
 * The export at `path` as one body per date, oldest first, or null when the file is missing. Any
 * field outside the closed schema rejects the whole file. The sync block rides on the newest
 * measured date, or on its own date when no date was measured, so an hourly sync re-sends one body.
 */
export const fieldGuideBodies = (path) => {
  const file = readSmallJson(path, 1024 * 1024)
  if (file === null) return null
  if (!exact(file, { version: (value) => value === 1, days: Array.isArray, sync: nullable(sync) }) || !file.days.every(exportDay)
    || new Set(file.days.map(({ date }) => date)).size !== file.days.length) {
    throw new Error('the Field Guide export does not match version 1')
  }
  const bodies = new Map(file.days.map(({ date, ...counted }) => [date, { date, day: counted, sync: null }]))
  if (file.sync) {
    // A date the lane would not send cannot carry the sync, so only retained dates are candidates.
    const cutoff = dateBefore({ date: localDate(Date.now()), days: ledgerDays })
    const date = file.days.map(({ date }) => date).filter((date) => date >= cutoff).sort().at(-1) ?? localDate(file.sync.at)
    bodies.set(date, { date, day: bodies.get(date)?.day ?? null, sync: file.sync })
  }
  return new Map([...bodies].sort(([a], [b]) => a.localeCompare(b)).map(([date, body]) => [date, serializeFieldGuideDay(body)]))
}
