import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { writeLedger } from './client-ledger.mjs'
import { dateBefore, localDate } from './dream-calendar.mjs'
import { serializeEnvelope, validT3Counts } from './dream-wire-schema.mjs'
import { readCounts } from './t3-read.mjs'

const midnight = date => new Date(date + 'T00:00:00').toISOString()

// WSL and native Windows can have independent T3 installations. Opening live SQLite files
// through a shared mount would bypass the owning system's locking. Only counts cross over.
const windowsCounts = (ranges) => {
  const script = readFileSync(new URL('./t3-read.mjs', import.meta.url), 'utf8')
  const result = spawnSync('/mnt/c/Program Files/nodejs/node.exe', ['--input-type=module', '-'], {
    env: { ...process.env, WSLENV: '' },
    cwd: '/mnt/c', encoding: 'utf8', timeout: 15000, maxBuffer: 65536,
    input: script + '\nconsole.log(JSON.stringify(readCounts(' + JSON.stringify(ranges) + ')))',
  })
  if (result.status !== 0) throw new Error('Windows T3 unavailable')
  return JSON.parse(result.stdout)
}

const readings = (read, ranges) => {
  try {
    const rows = read(ranges)
    if (rows.length === ranges.length && rows.every(row => row === null || validT3Counts(row))) return rows
  } catch {
    // A missing, locked or incompatible store must not lose the rest of the nightly report.
  }
  return ranges.map(() => null)
}

export const modes = ['off', 'local', 'local-and-windows']

export const t3Days = (mode, dates) => {
  if (!mode || mode === 'off') return dates.map(() => ({}))
  const ranges = dates.map(date => [midnight(date), midnight(dateBefore({ date, days: -1 }))])
  const local = readings(readCounts, ranges)
  const windows = mode === 'local-and-windows' && readings(windowsCounts, ranges)
  return dates.map((_, i) => ({ t3: local[i], ...(windows && { t3Windows: windows[i] }) }))
}

// Fill gaps only. Do not recompute existing metrics from today's transcripts or change imported days.
export const requestHistory = ({ db, config, dates, save }) => {
  if (!config.t3Requests || config.t3Requests === 'off') throw new Error('enable --t3-requests in setup first')
  if (dates.at(-1) >= localDate(Date.now()) || (config.since && dates[0] < config.since)) {
    throw new Error('use completed days since enrollment')
  }
  const days = t3Days(config.t3Requests, dates).map((counts, i) => ({ date: dates[i], ...counts }))
  if (!save) return { days }
  const updated = []
  writeLedger({ db, action: () => {
    const get = db.prepare("SELECT body FROM days WHERE date = ? AND owner = 'native'")
    const put = db.prepare('UPDATE days SET body = ? WHERE date = ?')
    for (const { date, ...counts } of days) {
      const saved = get.get(date)
      if (!saved) continue
      const envelope = JSON.parse(saved.body)
      const day = envelope.rows.find(row => row.kind === 'day')
      let changed = false
      for (const [source, values] of Object.entries(counts)) {
        if (day[source] == null && values) {
          day[source] = values
          changed = true
        }
      }
      if (changed) {
        put.run(serializeEnvelope(envelope), date)
        updated.push(date)
      }
    }
  } })
  return { updated }
}
