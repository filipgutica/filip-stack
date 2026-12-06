import { closeSync, openSync } from 'node:fs'
import { join } from 'node:path'
import { dateBefore, localDate } from './dream-calendar.mjs'
import { exact } from './dream-sessions.mjs'
import { wireDate } from './dream-wire-schema.mjs'
import { readHub, readJson } from './client-files.mjs'

export const validStatus = (status) => exact(status, {
  night: (value) => wireDate(value) && value >= dateBefore({ date: localDate(Date.now()), days: 2 }) && value <= localDate(Date.now()),
  failed: (value) => typeof value === 'boolean',
})

export const cachedStatus = (root) => {
  const hub = readHub(root)
  if (!hub?.push) return null
  const cached = readJson(join(root, 'status.json'))
  return cached?.origin === hub.url && validStatus(cached.status) ? cached.status : null
}

export const claimStatus = (root) => {
  const status = cachedStatus(root)
  if (!status || status.failed) return null
  try {
    closeSync(openSync(join(root, `notice-${status.night}`), 'wx', 0o600))
  } catch (error) {
    if (error.code === 'EEXIST') return null
    throw error
  }
  return `Workflow analytics: the report for ${status.night} is ready.`
}
