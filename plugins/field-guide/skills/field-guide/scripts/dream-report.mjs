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

const yesterdayLine = ({ row, week }) => `Yesterday: ${plural({ n: row.corrections, one: 'correction' })}, ${row.target_theme_corrections} on target themes${sourceNote(row)}. `
  + `This week so far: ${week.target} on target themes in ${plural({ n: week.scored, one: 'scored prompt' })} (${week.eligible} eligible).`

const delegatesLine = (block) => {
  if (!block || block.delegates.work + block.delegates.review + block.follow_ups + block.cancelled === 0) return null
  return `Delegates yesterday: ${block.delegates.work} work, ${block.with_follow_ups} with follow-ups (${plural({ n: block.follow_ups, one: 'follow-up' })}), ${block.cancelled} cancelled.`
}

const perRound = (value) => (value === null || value === undefined ? '–' : String(value))

const reviewsLine = (review) => {
  if (!review) return null
  if (!review.recorded) return 'Reviews last week: not measured (no nights recorded that week).'
  if (review.yield.rounds['1'].rounds === 0 && review.escaped.reviewed === 0) {
    return review.escaped.status === 'measured' ? 'Reviews last week: no sol-loop or council rounds found.' : 'Reviews last week: none found; escaped fixes not measured (gh unavailable).'
  }
  const yieldText = `new blocker/should findings per round ${['1', '2', '3+'].map((bucket) => perRound(review.yield.rounds[bucket].perRound)).join(' → ')}`
  const share = review.yield.round1PreventableShare === null ? '' : `; ${Math.round(review.yield.round1PreventableShare * 100)}% of round-1 findings preventable`
  const escaped = review.escaped.status === 'measured'
    ? `${plural({ n: review.escaped.fixes, one: 'escaped fix', many: 'escaped fixes' })} in ${plural({ n: review.escaped.reviewed, one: 'reviewed PR' })}`
    : 'escaped fixes not measured (gh unavailable)'
  return `Reviews last week: ${escaped}; ${yieldText}${share}.`
}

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
export const reportText = ({ paths, night, row, week, queue, review, problems = [], failure = null, skipped = [] }) => {
  const lines = [`Field Guide, night of ${dayLabel(night)}. Nothing was changed.`]
  if (failure) lines.push(`The run failed: ${failure}.`)
  if (row) {
    lines.push(proposedLine(queue), yesterdayLine({ row, week }))
    lines.push(...[reviewsLine(review), delegatesLine(row.delegation), excludedLine(row), modelLine({ row, problems })].filter(Boolean))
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
  return claimOnce({ paths, id: report.id }) ? report.text : null
}

export const claimOnce = ({ paths, id }) => {
  ensureDirInside({ dir: paths.claims, root: paths.guideRoot })
  try {
    const descriptor = openSync(join(paths.claims, sha256Hex(id).slice(0, 32)), constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0), 0o600)
    closeSync(descriptor)
  } catch (error) {
    if (error.code === 'EEXIST') return false
    throw error
  }
  return true
}
