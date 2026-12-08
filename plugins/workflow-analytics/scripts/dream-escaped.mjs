// Escaped bugs: fix PRs that followed a reviewed PR, read from GitHub through `gh` as of a time, so
// a measured date never changes. Field Guide and Workflow Analytics ship this file byte for byte,
// so both count the same fixes.
import { spawnSync } from 'node:child_process'

const fixTitle = /^fix(?:\([^)]*\))?!?:/iu
const isFix = (pr) => fixTitle.test(pr.title ?? '') || (pr.labels ?? []).some(({ name }) => /\bbug\b/iu.test(name ?? ''))
const filesOf = (pr) => new Set((pr.files ?? []).map(({ path }) => path))
const dayMs = 24 * 60 * 60 * 1000

/** Runs `gh` and parses its JSON, or returns null when gh is missing or fails. */
const ghJson = (args) => {
  const result = spawnSync('gh', args, { encoding: 'utf8', timeout: 60000 })
  if (result.status !== 0 || result.error) return null
  try {
    return JSON.parse(result.stdout)
  } catch {
    return null
  }
}

const mergedPullRequests = ({ repo, since }) => ghJson([
  'pr', 'list', '-R', repo, '--state', 'merged', '--limit', '300', '--search', `merged:>=${since}`,
  '--json', 'number,title,mergedAt,files,labels',
])

const reviewedByPr = (rows) => {
  const reviewed = new Map()
  rows.filter(({ pr }) => pr?.includes('/')).forEach((row) => {
    const entry = reviewed.get(row.pr) ?? { kinds: new Set(), rounds: 0 }
    entry.kinds.add(row.reviewKind)
    entry.rounds += 1
    reviewed.set(row.pr, entry)
  })
  return reviewed
}

const escapesFor = ({ number, merged, list, asOf }) => {
  const mergedAt = Date.parse(merged.mergedAt)
  const files = filesOf(merged)
  const fixes = list.filter((pr) => pr.number !== number && isFix(pr)
    && Date.parse(pr.mergedAt) > mergedAt && Date.parse(pr.mergedAt) <= mergedAt + 7 * dayMs
    && [...filesOf(pr)].some((path) => files.has(path)))
  return { mergedAt, fixes: fixes.map((pr) => pr.number), settled: asOf - mergedAt >= 7 * dayMs }
}

/**
 * Escaped bugs as of `asOf` (ms), per ISO week of the reviewed PR's merge (`weekOf` names the week
 * of a time): for each reviewed PR merged before `asOf`, the fix PRs merged within 7 days after it,
 * and before `asOf`, that touch at least one of its files. A PR merged less than 7 days before
 * `asOf` is pending. Returns { status: 'unmeasured' } when gh fails.
 */
export const escapedBugs = ({ rows, since, asOf, weekOf, listMerged = mergedPullRequests }) => {
  const reviewed = reviewedByPr(rows)
  const byRepo = new Map()
  for (const key of reviewed.keys()) {
    const [repo, number] = key.split('#')
    byRepo.set(repo, [...(byRepo.get(repo) ?? []), Number(number)])
  }
  const weeks = new Map()
  for (const [repo, numbers] of byRepo) {
    const listed = listMerged({ repo, since })
    if (!Array.isArray(listed)) return { status: 'unmeasured', reason: 'gh could not list merged pull requests', weeks: [] }
    const list = listed.filter((pr) => Date.parse(pr.mergedAt) < asOf)
    for (const number of numbers) {
      const merged = list.find((pr) => pr.number === number)
      if (!merged?.mergedAt) continue
      const { mergedAt, fixes, settled } = escapesFor({ number, merged, list, asOf })
      const week = weekOf(mergedAt)
      const entry = weeks.get(week) ?? { week, reviewedPrs: 0, escapedFixes: new Set(), pending: 0, prs: [] }
      const review = reviewed.get(`${repo}#${number}`)
      entry.reviewedPrs += 1
      entry.pending += settled ? 0 : 1
      fixes.forEach((fix) => entry.escapedFixes.add(`${repo}#${fix}`))
      entry.prs.push({ pr: `${repo}#${number}`, kinds: [...review.kinds].sort(), rounds: review.rounds, fixes: fixes.length })
      weeks.set(week, entry)
    }
  }
  return {
    status: 'measured',
    weeks: [...weeks.values()].sort((a, b) => a.week.localeCompare(b.week)).map((entry) => ({ ...entry, escapedFixes: entry.escapedFixes.size })),
  }
}
