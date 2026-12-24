// Caps the model calls `pnpm eval:<name>` may start in any 24 hours, so agents can run
// guidance tests without asking. It counts planned calls, not retries of a provider's
// failed (5xx) answers. The ledger is per user, so a separate results folder shares it.
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const dailyCallBudget = 2500
const day = 24 * 60 * 60 * 1000

// Records the calls first and refunds them when they do not fit, so two runs that
// start together cannot both take the last of the budget.
export const reserveCalls = ({ calls, overBudget = false, now = Date.now(), directory = join(homedir(), '.cache', 'filip-stack') }) => {
  mkdirSync(directory, { recursive: true })
  const ledger = join(directory, 'eval-call-budget.jsonl')
  const record = (count) => appendFileSync(ledger, `${JSON.stringify({ at: now, calls: count })}\n`)
  record(calls)
  const used = readFileSync(ledger, 'utf8').trim().split('\n').map((line) => JSON.parse(line))
    .filter(({ at }) => at > now - day)
    .reduce((total, entry) => total + entry.calls, 0)
  if (used <= dailyCallBudget || overBudget) return { allowed: true, used }
  record(-calls)
  return { allowed: false, used: used - calls }
}
