// The hook can claim a hub report only from a small, closed status response.
import { join } from 'node:path'
import { dateBefore, localDate } from './dream-calendar.mjs'
import { claimOnce } from './dream-report.mjs'
import { exact } from './dream-sessions.mjs'
import { dreamPaths } from './dream-state.mjs'
import { wireDate } from './dream-wire-schema.mjs'
import { readHubAnswer } from './hub-http.mjs'
import { readHubConfig } from './project-sync.mjs'

const validStatus = ({ status, today }) => exact(status, {
  night: (value) => wireDate(value) && value >= dateBefore({ date: today, days: 2 }) && value <= today,
  proposals: (value) => Number.isInteger(value) && value >= 0 && value <= 5,
  failed: (value) => typeof value === 'boolean',
})

export const claimHubReport = async ({ guideRoot, now = Date.now() }) => {
  const config = readHubConfig(join(guideRoot, 'hub.json'))
  if (!config?.push) return null
  const response = await fetch(new URL('/report/v1/status', config.origin), {
    redirect: 'error', signal: AbortSignal.timeout(1500),
  })
  const status = await readHubAnswer(response)
  if (!validStatus({ status, today: localDate(now) })) return null
  const { night, proposals, failed } = status
  if (!claimOnce({ paths: dreamPaths(guideRoot), id: `hub-report:${night}` })) return null
  const summary = failed ? 'no counts received' : `${proposals} proposal${proposals === 1 ? '' : 's'}`
  return `Field Guide hub: ${night}, ${summary}. Open Reports on your hub.`
}
