// A call is a planned test × version × attempt for one matching provider.
// Neither a reservation nor the proxy's retry count measures subscription usage.
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const day = 86_400_000
export const dailyCallBudget = 12_000
const pressureBudget = 3_000
const reader = fileURLToPath(new URL('../host-config/agents/scripts/model-usage.mjs', import.meta.url))

export const readUsage = () => {
  try {
    const output = execFileSync(process.execPath, [reader], {
      timeout: 35_000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
    })
    return JSON.parse(output).providers ?? {}
  } catch {
    // Never echo reader errors, account details or provider output into the ledger.
    return {}
  }
}

const usageWindow = ({ usedPercent, resetsAt, status, willLastToReset }) => ({
  usedPercent, resetsAt, status, willLastToReset,
})

// The reader also reports model-specific limits, such as a Claude Fable window
// that should not block an Opus run.
const matchesModel = (model, name) => {
  const tokens = (s) => s.toLowerCase().split(/[^a-z0-9]+/u).filter(Boolean)
  const parts = tokens(model)
  const scope = tokens(name).filter((word) => !['claude', 'gpt', 'only'].includes(word))
  return scope.length > 0 && scope.every((word) => parts.includes(word))
}

const validWindow = ({ usedPercent, resetsAt, status }, now) =>
  Number.isFinite(usedPercent) && usedPercent >= 0 && (resetsAt == null || Date.parse(resetsAt) > now) && ['ok', 'short'].includes(status)

const allowance = (model, reading, now) => {
  const age = now - Date.parse(reading?.fetchedAt)
  if (!(age >= 0 && age <= day / 4) || !Array.isArray(reading?.windows) || !reading.windows.length) return { state: 'unknown' }
  const scoped = Object.entries(reading.models ?? {})
    .filter(([name]) => matchesModel(model, name))
    .map(([, window]) => window)
  const windows = [...reading.windows, ...scoped].map((w) => usageWindow(w ?? {}))
  const valid = windows.every((w) => validWindow(w, now))
  if (!valid || !['ok', 'short'].includes(reading.status)) return { state: 'unknown' }
  const held = windows.some((w) => w.usedPercent >= 90)
  // The reader discounts small differences from the expected pace.
  const pressured = reading.status === 'short' || windows.some((w) => w.status === 'short')
  const state = held ? 'reserve' : pressured ? 'pressure' : 'healthy'
  return { state, fetchedAt: reading.fetchedAt, windows }
}

const reasonFor = ({ state }, required, used) => {
  if (state === 'unknown') return 'missing, stale or invalid allowance'
  if (state === 'reserve') return 'last 10% reserved for normal work'
  if (state === 'pressure' && !required) return 'projected shortage, defer optional work'
  if (state === 'pressure' && !(used <= pressureBudget)) return 'required work exceeds the pressure limit'
  return null
}

// Legacy rows count against the global ceiling. They carry no host breakdown.
const ledgerEntry = (line) => {
  const entry = JSON.parse(line)
  if (!Number.isSafeInteger(entry?.at) || !Number.isSafeInteger(entry.calls)) throw new Error('Invalid eval ledger entry')
  if (entry.providers) {
    const total = entry.providers.reduce((n, p) => n + p.calls, 0)
    if (!entry.providers.every((p) => Number.isSafeInteger(p.calls)) || total !== entry.calls) throw new Error('Invalid eval ledger provider totals')
  }
  return entry
}

const throughReservation = (ledger, now, id) => {
  let used = 0
  const byHost = new Map()
  for (const line of readFileSync(ledger, 'utf8').split('\n')) {
    if (!line) continue
    const entry = ledgerEntry(line)
    if (entry.at <= now - day) continue
    used += entry.calls
    for (const p of entry.providers ?? []) {
      if (p.state === 'pressure') byHost.set(p.host, (byHost.get(p.host) ?? 0) + p.calls)
    }
    if (entry.id === id) return { used, byHost }
  }
  throw new Error('Could not verify the eval reservation.')
}

// One atomic append reserves the whole run. Decide from the prefix through
// this id, so two runners cannot both spend the last slot. A failed process
// leaves a conservative reservation that expires with the rolling window.
export const reserveCalls = ({
  suite, plan, usage, required = false, now = Date.now(),
  directory = join(homedir(), '.cache', 'filip-stack'),
}) => {
  const calls = plan.reduce((total, item) => total + item.calls, 0)
  if (!Number.isSafeInteger(calls) || calls <= 0 || calls > dailyCallBudget) {
    throw new Error(`Select a smaller run (1–${dailyCallBudget} planned calls).`)
  }
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const ledger = join(directory, 'eval-call-budget.jsonl')
  const id = randomUUID()
  const append = (entry) => appendFileSync(ledger, JSON.stringify({ at: now, id, ...entry }) + '\n', { mode: 0o600 })
  const providers = plan.map(({ model, host, calls }) => ({ model, host, calls, ...allowance(model, usage[host], now) }))
  append({ suite, calls, required, providers })
  const { used, byHost } = throughReservation(ledger, now, id)
  const reasons = []
  if (!(used <= dailyCallBudget)) reasons.push('rolling 24-hour safety ceiling')
  for (const p of providers) {
    const reason = reasonFor(p, required, byHost.get(p.host))
    if (reason) reasons.push(`${p.host}: ${reason}`)
  }
  if (reasons.length) {
    append({ calls: -calls, providers: providers.map(({ host, calls, state }) => ({ host, state, calls: -calls })), reasons })
    return { allowed: false, used: used - calls, reasons }
  }
  return { allowed: true, used }
}
