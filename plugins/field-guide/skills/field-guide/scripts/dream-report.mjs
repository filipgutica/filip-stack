// The morning report: its text, report.json (the latest), history.md (every report, newest
// first), and the one delivery attempt the prompt hook makes by claiming a report exclusively.
import { closeSync, constants, openSync, readdirSync, rmSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { readStoreFile } from './field-guide.mjs'
import { checkDirInside, dreamPaths, ensureDirInside, readJsonFile, writeDurably, writeJsonDurably } from './dream-state.mjs'
import { sha256Hex } from './dream-text.mjs'

const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const dayLabel = (date) => `${monthNames[Number(date.slice(5, 7)) - 1]} ${Number(date.slice(8, 10))}`
const plural = ({ n, one, many = `${one}s` }) => `${n} ${n === 1 ? one : many}`
const display = (path) => path.replace(homedir(), '~')

const proposedLine = (queue) => {
  if (!queue || queue.added === 0) return 'Proposed: nothing new.'
  const fresh = queue.items.slice(-queue.added)
  const captures = fresh.filter(({ kind }) => kind === 'capture').length
  const standing = fresh.filter(({ kind }) => kind === 'standing')
  const parts = [
    ...(captures ? [plural({ n: captures, one: 'capture' })] : []),
    ...(standing.length ? [`${plural({ n: standing.length, one: 'standing record' })} (${standing.map(({ theme }) => `"${theme ?? 'a missed record'}"`).join(', ')})`] : []),
  ]
  return `Proposed: ${parts.join(', ')}. Say "field guide review".`
}

const sourceNote = (row) => (row.by_source.work.prompts > 0
  ? ` (work ${row.by_source.work.corrections}, personal ${row.by_source.personal.corrections})`
  : '')

const weekText = (week) => (week.eligible > 0 && week.scored === 0
  ? `This week so far: none of ${plural({ n: week.eligible, one: 'eligible prompt' })} scored.`
  : `This week so far: ${week.target} on target themes in ${plural({ n: week.scored, one: 'scored prompt' })} (${week.eligible} eligible).`)

// A day with eligible prompts and no scores has no correction count yet, so it never reads as zero.
const yesterdayText = ({ row, daysBehind }) => {
  if (row.eligible_prompts > 0 && row.scored_prompts === 0) return `Yesterday: ${daysBehind > 0 ? 'not scored yet' : 'not scored'}.`
  return `Yesterday: ${plural({ n: row.corrections, one: 'correction' })}, ${row.target_theme_corrections} on target themes${sourceNote(row)}.`
}

/** How far scoring is behind, as a sentence, or null when nothing waits. */
export const behindText = (daysBehind) => (daysBehind > 0 ? `Scoring is ${plural({ n: daysBehind, one: 'day' })} behind.` : null)

const yesterdayLine = ({ row, week, daysBehind }) => [yesterdayText({ row, daysBehind }), behindText(daysBehind), weekText(week)].filter(Boolean).join(' ')

const excludedLine = (row) => {
  const total = Object.values(row.excluded).reduce((sum, n) => sum + n, 0)
  if (total === 0) return null
  const reasons = Object.entries(row.excluded).sort(([, a], [, b]) => b - a).map(([reason, n]) => `${reason} ${n}`).join(', ')
  return `Not classified: ${plural({ n: total, one: 'session' })} (${reasons}).`
}

const modelLine = ({ row, problems }) => {
  const unscored = row.eligible_prompts - row.scored_prompts
  const notes = [
    ...(unscored > 0 ? [`${plural({ n: unscored, one: 'eligible prompt' })} not scored`] : []),
    ...problems,
  ]
  return notes.length ? `Model: ${notes.join('; ')}.` : null
}

/**
 * The morning report text. A failed or skipped run is reported even when nothing else happened,
 * and every report ends with the history path.
 */
export const reportText = ({ paths, night, row, week, queue, daysBehind = 0, problems = [], failure = null, skipped = [] }) => {
  const lines = [`Field Guide, night of ${dayLabel(night)}. Nothing was changed.`]
  if (failure) lines.push(`The run failed: ${failure}.`)
  if (row) {
    lines.push(proposedLine(queue), yesterdayLine({ row, week, daysBehind }))
    lines.push(...[excludedLine(row), modelLine({ row, problems })].filter(Boolean))
  }
  if (skipped.length) lines.push(`Skipped: ${skipped.map(dayLabel).join(', ')} (older than 3 days).`)
  lines.push(`History: ${display(paths.history)}   Dashboard: ${display(paths.dashboard)}`)
  return lines.join('\n')
}

const historyHeader = '# Field Guide nightly reports\n\nNewest first. Each report was offered once, on the first typed prompt after it was published.\n'
const historyEntries = 400

/**
 * Publishes a report under `id`: history.md gains it at the top, once per ID, so a report published
 * again after a crash adds no second entry; report.json, the one the hook offers, is replaced only
 * when `latest` is true.
 */
export const publishReport = ({ paths, night, text, latest, id = `report:${night}:${Date.now()}` }) => {
  const previous = readHistoryEntries(paths)
  const marker = `<!-- ${id} -->`
  if (!previous.some((entry) => entry.includes(marker))) {
    const entry = `## ${night}\n\n${marker}\n\n\`\`\`text\n${text}\n\`\`\`\n`
    writeDurably({ path: paths.history, content: `${historyHeader}\n${[entry, ...previous].slice(0, historyEntries).join('\n')}`, root: paths.guideRoot })
  }
  if (latest) writeJsonDurably({ path: paths.report, value: { schemaVersion: 1, id, night, at: new Date().toISOString(), text }, root: paths.guideRoot })
  pruneClaims(paths)
  return id
}

// Each entry starts at its `## YYYY-MM-DD` heading.
const readHistoryEntries = (paths) => (readStoreFile(paths.history) ?? '')
  .split(/^(?=## \d{4}-\d{2}-\d{2}$)/mu)
  .filter((part) => part.startsWith('## '))

const claimDays = 30

const pruneClaims = (paths) => {
  let names
  try {
    names = readdirSync(paths.claims)
  } catch {
    return
  }
  checkDirInside({ dir: paths.claims, root: paths.guideRoot })
  const cutoff = Date.now() - claimDays * 24 * 60 * 60 * 1000
  for (const name of names) {
    const path = join(paths.claims, name)
    if (statSync(path).mtimeMs < cutoff) rmSync(path, { force: true })
  }
}

/**
 * Claims the latest report once. Creating the claim file exclusively is the one delivery attempt,
 * so two prompts at once produce one. Returns the report text, or null when there is no report or
 * it was claimed before. A claim records an attempt, not that the user saw it.
 */
export const claimReport = ({ guideRoot }) => {
  const paths = dreamPaths(guideRoot)
  const report = readJsonFile({ path: paths.report, fallback: null })
  if (typeof report?.id !== 'string' || typeof report.text !== 'string') return null
  ensureDirInside({ dir: paths.claims, root: guideRoot })
  try {
    const descriptor = openSync(join(paths.claims, sha256Hex(report.id).slice(0, 32)), constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0), 0o600)
    closeSync(descriptor)
  } catch (error) {
    if (error.code === 'EEXIST') return null
    throw error
  }
  return report.text
}
