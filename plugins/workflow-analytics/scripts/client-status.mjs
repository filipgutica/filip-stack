import { closeSync, openSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { dateBefore, localDate } from './dream-calendar.mjs'
import { exact } from './dream-sessions.mjs'
import { requirePrivateDirectory } from './hub-gate.mjs'
import { wireDate } from './dream-wire-schema.mjs'
import { readHub, readSmallJson } from './client-files.mjs'

const recentNight = () => dateBefore({ date: localDate(Date.now()), days: 2 })

export const validStatus = (status) => exact(status, {
  // Two time zones can be up to two calendar dates apart, so the hub's date can be two days ahead.
  night: (value) => wireDate(value) && value >= recentNight() && value <= dateBefore({ date: localDate(Date.now()), days: -2 }),
  failed: (value) => typeof value === 'boolean',
})

export const cachedStatus = ({ root, dev }) => {
  const hub = readHub({ root, dev })
  if (!hub?.push) return null
  const cached = readSmallJson(join(root, 'status.json'))
  return exact(cached, { origin: (value) => value === hub.url, status: validStatus }) ? cached.status : null
}

const pruneNotices = (root) => {
  const cutoff = recentNight()
  for (const file of readdirSync(root)) {
    const date = file.slice('notice-'.length)
    if (file.startsWith('notice-') && wireDate(date) && date < cutoff) rmSync(join(root, file), { force: true })
  }
}

export const claimStatus = ({ root, dev }) => {
  requirePrivateDirectory(root)
  const status = cachedStatus({ root, dev })
  if (!status || status.failed) return null
  pruneNotices(root)
  try {
    closeSync(openSync(join(root, `notice-${status.night}`), 'wx', 0o600))
  } catch (error) {
    if (error.code === 'EEXIST') return null
    throw error
  }
  return `Workflow analytics: the report for ${status.night} is ready.`
}
