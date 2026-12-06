// The hourly runner caches a closed status response for the session-start hook.
import { join } from 'node:path'
import { dateBefore, localDate } from './dream-calendar.mjs'
import { claimOnce } from './dream-report.mjs'
import { exact } from './dream-sessions.mjs'
import { dreamPaths, readJsonFile, writeJsonDurably } from './dream-state.mjs'
import { wireDate } from './dream-wire-schema.mjs'
import { readHubAnswer } from './hub-http.mjs'
import { readHubConfig } from './project-sync.mjs'

const validStatus = ({ status, today }) => exact(status, {
  night: (value) => wireDate(value) && value >= dateBefore({ date: today, days: 2 }) && value <= today,
  proposals: (value) => Number.isInteger(value) && value >= 0 && value <= 5,
  failed: (value) => typeof value === 'boolean',
})

export const refreshHubReport = async ({ guideRoot, now = Date.now() }) => {
  const config = readHubConfig(join(guideRoot, 'hub.json'))
  if (!config?.push) return
  const response = await fetch(new URL('/report/v1/status', config.origin), {
    redirect: 'error', signal: AbortSignal.timeout(1500),
  })
  const status = await readHubAnswer(response)
  if (!validStatus({ status, today: localDate(now) })) return
  const paths = dreamPaths(guideRoot)
  writeJsonDurably({ path: paths.hubReportStatus, value: { origin: config.origin, status }, root: guideRoot })
}

export const claimHubReport = ({ guideRoot, now = Date.now() }) => {
  const config = readHubConfig(join(guideRoot, 'hub.json'))
  if (!config?.push) return null
  const paths = dreamPaths(guideRoot)
  const cached = readJsonFile({ path: paths.hubReportStatus, fallback: null })
  if (cached?.origin !== config.origin || !validStatus({ status: cached.status, today: localDate(now) }) || cached.status.failed) return null
  const { night, proposals } = cached.status
  if (!claimOnce({ paths, id: `hub-report:${night}` })) return null
  return `Field Guide hub: ${night}, ${proposals} proposal${proposals === 1 ? '' : 's'}. Open Reports on your hub.`
}
