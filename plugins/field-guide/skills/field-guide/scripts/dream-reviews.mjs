// Review-loop metrics with no model: sol-loop and council rounds found in main-thread briefs,
// labelled findings in their hand-backs, finding yield per round, and fix PRs that followed a
// reviewed PR (escaped bugs), read from GitHub through `gh`.
import { spawnSync } from 'node:child_process'
import { eventIdFor } from './dream-reader.mjs'
import { isoWeek, localDate } from './dream-state.mjs'
import { sha256Hex } from './dream-text.mjs'

const briefFields = ['prompt', 'task', 'message', 'title', 'description']
const briefTools = new Set(['Agent', 'Task', 'mcp__t3-code__delegate_task', 'spawn_agent'])

const briefText = (input) => briefFields.map((field) => input?.[field]).filter((value) => typeof value === 'string').join('\n')
const modelOf = (input) => String(input?.target?.model ?? input?.model ?? '')

const councilHelper = /\b(?:designer|arbiter|fix-implementer)\b/iu

/** `council`, `sol-loop`, or null for a brief that is not a review round. */
export const reviewKindOf = ({ text, model }) => {
  if (/\bcouncil\b/iu.test(text) && !councilHelper.test(text)) return 'council'
  if (/\bsol[- ]loop\b/iu.test(text) || /\bround \d+\b/iu.test(text)) return 'sol-loop'
  return /^gpt-/u.test(model) && /\b(?:review|reviewer|critic)\b/iu.test(text) ? 'sol-loop' : null
}

const roundOf = (text) => Number(text.match(/\bround (\d+)\b/iu)?.[1] ?? 1)

/** The pull request a brief names: `owner/repo#n` when it says so, otherwise `#n`. */
const pullRequestOf = (text) => {
  const full = text.match(/\b([\w.-]+\/[\w.-]+)#(\d+)\b/u) ?? text.match(/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/u)
  if (full) return `${full[1]}#${full[2]}`
  const short = text.match(/\b(?:PR|pull request)\s*#?(\d+)\b/iu) ?? text.match(/(?:^|\s)#(\d+)\b/u)
  return short ? `#${short[1]}` : null
}

const stemOf = (text) => text.split('\n')[0].replace(/\bround \d+\b/giu, '').replace(/[^a-z0-9]+/giu, ' ').trim().toLowerCase().slice(0, 60)

const findingLine = /^\s*(?:[-*]\s+|\d+[.)]\s+)?(?:\*\*)?(?:([A-Za-z]{0,3}\d+)\s*[:.)-]?\s*)?(?:\*\*)?\s*[[(]?(blocker|should|nit)\b[\])]?/iu
const settledLine = /\b(?:resolved|fixed|still open|declined|addressed|withdrawn)\b/iu

/** Labelled findings in a hand-back, one per finding ID or line, without settled ones. */
export const findingsIn = (text) => {
  const seen = new Set()
  return text.split('\n').flatMap((line) => {
    const match = line.match(findingLine)
    if (!match || settledLine.test(line)) return []
    const severity = match[2].toLowerCase()
    const body = line.slice(match[0].length).replace(/[*_`[\]]/gu, '').trim().toLowerCase()
    const key = match[1] ? `${match[1].toLowerCase()}` : body.slice(0, 60)
    if (seen.has(key)) return []
    seen.add(key)
    return [{ severity, key: body.slice(0, 60), text: body }]
  })
}

/** The four themes an author can prevent before review. A finding may match none. */
const preventableThemes = [
  { key: 'docs-drift', pattern: /\b(?:docs?|documentation|readme|site page|changelog|jsdoc|reference|spec|adr)\b[^.]*\b(?:stale|outdated|lag|contradict|still (?:says|describes)|not updated|out of date|missing|update)\b|\b(?:stale|outdated)\b[^.]*\b(?:docs?|readme)\b/iu },
  { key: 'pr-claims', pattern: /\b(?:pr (?:description|body)|description (?:claims?|says|states))\b|\bunsupported claim|\bclaims? (?:is |are )?(?:not|un)(?:supported|backed|verified)/iu },
  { key: 'viewport-a11y', pattern: /\b(?:a11y|accessib\w*|contrast|focus(?: ring| order| state)?|keyboard|screen reader|aria-\w+|viewport|phone width|mobile|responsive)\b/iu },
  { key: 'tests-without-fix', pattern: /\btests?\b[^.]*\b(?:pass(?:es)? without|without the fix|does(?: not|n't) fail|would (?:still )?pass|never fails?|vacuous)\b/iu },
]

export const preventableTheme = (text) => preventableThemes.find(({ pattern }) => pattern.test(text))?.key ?? null

const verdictOf = (text) => {
  const match = text.match(/\bVERDICT:\s*\**\s*(APPROVE|REQUEST[_ ]CHANGES|CHANGES|BLOCK)/iu)
  return match ? (match[1].toUpperCase() === 'APPROVE' ? 'approve' : 'changes') : null
}

const handbackEvent = (event) => event.kind === 'result' || (event.kind === 'user' && /^(?:<task-notification>|Delegated task node:)/u.test(event.text.trim()))

const reviewCalls = (session) => session.events.flatMap((event, index) => {
  if (event.kind !== 'tool' || !briefTools.has(event.name)) return []
  const text = briefText(event.input)
  const kind = reviewKindOf({ text, model: modelOf(event.input) })
  return kind ? [{ index, event, text, kind, round: roundOf(text), pr: pullRequestOf(text), stem: stemOf(String(event.input?.title ?? text)) }] : []
})

// Groups rounds into runs: same kind and pull request (or title stem), and a round number that
// continues the open run. Round 1, or a number at or below the open run's last, starts a new run.
const groupRuns = (calls) => {
  const open = new Map()
  return calls.map((call) => {
    const key = `${call.kind}\0${call.pr ?? call.stem}`
    const run = open.get(key)
    const continues = run && call.round > run.lastRound
    const next = continues ? { ...run, lastRound: call.round, position: run.position + 1 } : { id: `${key}\0${call.index}`, lastRound: call.round, position: 1 }
    open.set(key, next)
    return { ...call, run: next.id, position: next.position }
  })
}

const handbacksBetween = ({ session, from, to }) => session.events.slice(from + 1, to).filter(handbackEvent).map(({ text }) => text).join('\n')

const severityCounts = (findings) => ({
  blocker: findings.filter(({ severity }) => severity === 'blocker').length,
  should: findings.filter(({ severity }) => severity === 'should').length,
  nit: findings.filter(({ severity }) => severity === 'nit').length,
})

/**
 * The review rounds of one session, as ledger rows. A finding is new in a round when its text did
 * not appear in an earlier round of the same run. Rows hold counts, kinds, and the pull request;
 * no brief or finding text.
 */
export const reviewRows = ({ session, night }) => {
  const calls = groupRuns(reviewCalls(session))
  const seenByRun = new Map()
  return calls.map((call, position) => {
    const text = handbacksBetween({ session, from: call.index, to: calls[position + 1]?.index ?? session.events.length })
    const findings = findingsIn(text)
    const seen = seenByRun.get(call.run) ?? new Set()
    const fresh = findings.filter(({ key, severity }) => severity !== 'nit' && !seen.has(key))
    findings.forEach(({ key }) => seen.add(key))
    seenByRun.set(call.run, seen)
    const preventable = Object.fromEntries(preventableThemes.map(({ key }) => [key, fresh.filter(({ text: line }) => preventableTheme(line) === key).length]))
    return {
      id: eventIdFor({ host: session.host, sessionId: session.id, rowId: call.event.toolUseId ?? call.event.id, kind: 'review' }),
      kind: 'review-round',
      night,
      date: localDate(call.event.at ?? Date.now()),
      host: session.host,
      session: session.hash,
      reviewKind: call.kind,
      run: sha256Hex(`${session.id}\0${call.run}`).slice(0, 16),
      round: call.position,
      pr: call.pr,
      findings: severityCounts(findings),
      newFindings: { blocker: fresh.filter(({ severity }) => severity === 'blocker').length, should: fresh.filter(({ severity }) => severity === 'should').length },
      preventable,
      verdict: verdictOf(text),
    }
  })
}

const roundBucket = (round) => (round >= 3 ? '3+' : String(round))

/** New blocker and should findings per round (1, 2, 3+) and the preventable share of round 1. */
export const findingYield = (rows) => {
  const buckets = Object.fromEntries(['1', '2', '3+'].map((bucket) => {
    const rounds = rows.filter(({ round }) => roundBucket(round) === bucket)
    const fresh = rounds.reduce((sum, { newFindings }) => sum + newFindings.blocker + newFindings.should, 0)
    return [bucket, { rounds: rounds.length, perRound: rounds.length ? Number((fresh / rounds.length).toFixed(2)) : null }]
  }))
  const first = rows.filter(({ round }) => round === 1)
  const freshFirst = first.reduce((sum, { newFindings }) => sum + newFindings.blocker + newFindings.should, 0)
  const preventable = first.reduce((sum, { preventable: counts }) => sum + Object.values(counts).reduce((a, b) => a + b, 0), 0)
  return { rounds: buckets, round1Findings: freshFirst, round1PreventableShare: freshFirst ? Number((preventable / freshFirst).toFixed(2)) : null }
}

const median = (values) => {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

const mean = (values) => (values.length ? Number((values.reduce((a, b) => a + b, 0) / values.length).toFixed(2)) : null)

/** The audit's review numbers for a set of review rows. */
export const reviewSummary = (rows) => {
  const runs = new Map()
  rows.forEach((row) => runs.set(row.run, [...(runs.get(row.run) ?? []), row]))
  const runList = [...runs.values()]
  const solRuns = runList.filter((run) => run[0].reviewKind === 'sol-loop')
  const councilRuns = runList.filter((run) => run[0].reviewKind === 'council')
  const roundsOf = (run) => Math.max(...run.map(({ round }) => round))
  const hitBudget = solRuns.filter((run) => roundsOf(run) >= 3 && run.at(-1).verdict !== 'approve').length
  const prs = new Map()
  rows.filter(({ pr }) => pr).forEach((row) => prs.set(row.pr, (prs.get(row.pr) ?? 0) + 1))
  return {
    sol_loop_runs: solRuns.length,
    rounds_per_run: { mean: mean(solRuns.map(roundsOf)), median: median(solRuns.map(roundsOf)), max: solRuns.length ? Math.max(...solRuns.map(roundsOf)) : null },
    share_hit_budget: solRuns.length ? Number((hitBudget / solRuns.length).toFixed(2)) : null,
    findings: rows.reduce((sum, { findings }) => ({ blocker: sum.blocker + findings.blocker, should: sum.should + findings.should, nit: sum.nit + findings.nit }), { blocker: 0, should: 0, nit: 0 }),
    council_runs: councilRuns.length,
    council_rounds_mean: mean(councilRuns.map(roundsOf)),
    prs_reviewed: prs.size,
    review_rounds_per_pr: prs.size ? mean([...prs.values()]) : null,
    yield: findingYield(rows),
  }
}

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

const escapesFor = ({ number, merged, list, now }) => {
  const mergedAt = Date.parse(merged.mergedAt)
  const files = filesOf(merged)
  const fixes = list.filter((pr) => pr.number !== number && isFix(pr)
    && Date.parse(pr.mergedAt) > mergedAt && Date.parse(pr.mergedAt) <= mergedAt + 7 * dayMs
    && [...filesOf(pr)].some((path) => files.has(path)))
  return { mergedAt, fixes: fixes.map((pr) => pr.number), settled: now - mergedAt >= 7 * dayMs }
}

/**
 * Escaped bugs per ISO week of the reviewed PR's merge: for each reviewed PR that merged, the fix
 * PRs merged within 7 days after it that touch at least one of its files. A week whose PRs merged
 * less than 7 days ago is marked pending. Returns { status: 'unmeasured' } when gh fails.
 */
export const escapedBugs = ({ rows, since, now = Date.now(), listMerged = mergedPullRequests }) => {
  const reviewed = reviewedByPr(rows)
  const byRepo = new Map()
  for (const key of reviewed.keys()) {
    const [repo, number] = key.split('#')
    byRepo.set(repo, [...(byRepo.get(repo) ?? []), Number(number)])
  }
  const weeks = new Map()
  for (const [repo, numbers] of byRepo) {
    const list = listMerged({ repo, since })
    if (!Array.isArray(list)) return { status: 'unmeasured', reason: 'gh could not list merged pull requests', weeks: [] }
    for (const number of numbers) {
      const merged = list.find((pr) => pr.number === number)
      if (!merged?.mergedAt) continue
      const { mergedAt, fixes, settled } = escapesFor({ number, merged, list, now })
      const week = isoWeek(localDate(mergedAt))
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
