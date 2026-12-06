import { defaultRoot } from '../scripts/client-files.mjs'
import { expandHome } from '../scripts/dream-reader.mjs'
import { claimStatus } from '../scripts/client-status.mjs'

try {
  const message = claimStatus({
    root: expandHome(process.env.WORKFLOW_ANALYTICS_ROOT || defaultRoot()),
    dev: process.env.WORKFLOW_ANALYTICS_DEV === '1',
  })
  if (message) process.stdout.write(JSON.stringify({ systemMessage: message }) + '\n')
} catch {
  // Invalid or unreadable local status must not interrupt session startup.
}
