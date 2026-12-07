// <guide-root>/analytics-export.json: a public, versioned file of numbers that other local tools may
// read. Field Guide writes it after each nightly run and each successful sync, and reads nothing
// back from any reader. Version 1 holds `days`, one per measured date, and `sync`, the last exchange.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseJsonLines } from './dream-reader.mjs'
import { readSmallJson, writeJson } from './runner-files.mjs'

const analyticsExportFile = (guideRoot) => join(guideRoot, 'analytics-export.json')

const count = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : null)
const counts = (value, names) => {
  const picked = Object.fromEntries(names.map(([to, from]) => [to, count(value?.[from])]))
  return Object.values(picked).includes(null) ? null : picked
}

// The last 180 measured dates. A row picks named counts only, so no text in the metrics row, such
// as a model name or a theme, can reach the file; a row with a missing count is left out.
const exportDays = (guideRoot) => {
  let text
  try {
    text = readFileSync(join(guideRoot, 'dream', 'metrics.jsonl'), 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
  // A rescored date appends a newer row, so the last one wins.
  const rows = new Map(parseJsonLines(text).filter((row) => row?.instrument === 'nightly' && /^\d{4}-\d{2}-\d{2}$/u.test(row.date))
    .map((row) => [row.date, row]))
  return [...rows.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(-180).flatMap((row) => {
    const day = counts(row, [['eligiblePrompts', 'eligible_prompts'], ['scoredPrompts', 'scored_prompts'], ['corrections', 'corrections'], ['captures', 'captured']])
    const misses = counts(row.r10_misses, [['shown', 'shown'], ['notShown', 'not_shown'], ['unknown', 'unknown']])
    const store = counts(row.store, [['active', 'active'], ['candidate', 'candidate'], ['standing', 'standing'], ['suppressed', 'suppressed']])
    return day && misses && store ? [{ date: row.date, ...day, misses, store }] : []
  })
}

// The sync block of the current file. A file that does not hold one is treated as no sync yet.
const previousSync = (guideRoot) => {
  try {
    return readSmallJson(analyticsExportFile(guideRoot), 1024 * 1024)?.sync ?? null
  } catch {
    // An unreadable export is rewritten whole; the next successful sync restores the block.
    return null
  }
}

/**
 * Rewrites the export. Both writers rebuild `days` from the metrics ledger, so neither can lose the
 * other's days; a sync passes its new block and a nightly run keeps the current one. It returns the
 * outcome rather than throwing, so a failed write never fails the sync or the night it follows.
 */
export const refreshAnalyticsExport = ({ guideRoot, sync }) => {
  try {
    writeJson(analyticsExportFile(guideRoot), { version: 1, days: exportDays(guideRoot), sync: sync === undefined ? previousSync(guideRoot) : sync })
    return 'written'
  } catch (error) {
    return `failed: ${error.message}`
  }
}
