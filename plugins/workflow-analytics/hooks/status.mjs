import { defaultRoot } from '../scripts/client-files.mjs'
import { claimStatus } from '../scripts/client-status.mjs'

try {
  const message = claimStatus(process.env.WORKFLOW_ANALYTICS_ROOT || defaultRoot())
  if (message) process.stdout.write(JSON.stringify({ systemMessage: message }) + '\n')
} catch {
  // Invalid or unreadable local status must not interrupt session startup.
}
