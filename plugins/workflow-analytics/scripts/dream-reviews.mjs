import { agentHandback, eventIdFor } from './dream-reader.mjs'
import { localDate } from './dream-calendar.mjs'
import { sha256Hex } from './dream-text.mjs'
import { t3, unwrapToolCall } from './dream-tool-calls.mjs'
import { t3ReviewResult } from './review-results.mjs'
import { outcomeKeys } from './dream-wire-schema.mjs'

const briefFields = ['prompt', 'task', 'message', 'title', 'description']
const briefTools = new Set(['Agent', 'Task', 'mcp__t3-code__delegate_task', 'spawn_agent'])
const nativeSends = new Set(['followup_task', 'send_message', 'send_input', 'SendMessage'])
const briefText = (input) => briefFields.map((field) => input?.[field]).filter((value) => typeof value === 'string').join('\n')

const councilHelper = /\b(?:designer|arbiter|fix-implementer)\b/iu

// "r2" in a title, but not a workstream code such as R2.1.
const shortRound = /\br(\d+)(?![\w.])/iu

// "Round 2 of a review-loop", "round 2/3", or "round 2 of 3": the brief says it belongs to a loop.
const roundMarker = /\bround (\d+)(?: of (?:a |the )?(?:review|sol)[- ]loop\b|\s*(?:\/|of)\s*\d+)/iu

// The round a brief states, or null. The title comes first: a later round's text often quotes an
// earlier one ("the round 1 findings").
const roundOf = ({ text, title }) => {
  const number = (title.match(/\bround (\d+)\b/iu) ?? title.match(shortRound) ?? text.match(roundMarker) ?? text.match(/\bround (\d+)\b/iu))?.[1]
  return number ? Number(number) : null
}

const repoOf = (text) => (text.match(/\bworkspace\/([\w-]+(?:\.[\w-]+)*)/u)
  ?? text.match(/\b[\w.-]+\/([\w-]+(?:\.[\w-]+)*)#\d+\b/u)
  ?? text.match(/github\.com\/[\w.-]+\/([\w.-]+)\/pull\//u))?.[1] ?? null

const branchOf = (text) => text.match(/\bbranch:?\s+`?([\w.-]+\/[\w./-]*[\w-])`?/iu)?.[1] ?? null

const councilRunOf = (text) => text.match(/\bcouncil run(?: id)?[:\s]+`?([\w-]+)/iu)?.[1] ?? null

/** The pull request a brief names: `owner/repo#n` when it says so, otherwise `#n`. */
const pullRequestOf = (text) => {
  const full = text.match(/\b([\w.-]+\/[\w.-]+)#(\d+)\b/u) ?? text.match(/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/u)
  if (full) return `${full[1]}#${full[2]}`
  const short = text.match(/\b(?:PR|pull request)\s*#?(\d+)\b/iu) ?? text.match(/(?:^|\s)#(\d+)\b/u)
  return short ? `#${short[1]}` : null
}

const stemOf = (text) => text.split('\n')[0].replace(/\(.*?\)/gu, '').replace(/\bround \d+\b|\br\d+(?![\w.])/giu, '').replace(/[^a-z0-9]+/giu, ' ').trim().toLowerCase().slice(0, 60)

const findingLine = /^\s*(?:[-*]\s+|\d+[.)]\s+)?(?:\*\*)?(?:([A-Za-z]{0,3}\d+)\s*[:.)-]?\s*)?(?:\*\*)?\s*[[(]?(blocker|should|nit)\b[\])]?/iu
const settledLine = /\b(?:resolved|fixed|still open|declined|addressed|withdrawn)\b/iu

/** Labelled findings in a hand-back, one per finding ID or line, without settled ones. */
const findingsIn = (text) => {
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

const verdictOf = (text) => {
  const match = text.match(/\bVERDICT(?:\*\*)?:\s*\**\s*(APPROVE|REQUEST[_ ]CHANGES|CHANGES|BLOCK)\b/iu)
    ?? text.trimStart().match(/^\**(APPROVE|CHANGES|REQUEST[_ ]CHANGES|BLOCK)\**[. \t]*(?:\r?\n|$)/u)
  return match ? (match[1].toUpperCase() === 'APPROVE' ? 'approve' : 'changes') : null
}


// A T3 Code brief names its role; only a review role is a review round, so the brief that fixes
// a round's findings is not one. An arbiter or designer is not a round either.
const reviewRole = (input) => typeof input?.role !== 'string' || input.role === 'review'

const loopTitle = /^(?:review|sol)-loop round [1-9]\d*\/[1-9]\d* .+$/u

const reviewBrief = ({ name, input }) => {
  if (!reviewRole(input)) return null
  if (briefTools.has(name)) return briefText(input)
  if (!nativeSends.has(name)) return null
  // A message to an existing reviewer can also be a status request or a stop.
  const text = String(input?.message ?? input?.content ?? '')
  return loopTitle.test(input?.title ?? text.split('\n')[0]) ? text : null
}

const reviewCalls = ({ session, classifiers }) => session.events.flatMap((event, index) => {
  if (event.kind !== 'tool') return []
  const call = unwrapToolCall(event)
  const text = reviewBrief(call)
  if (!text) return []
  const { input } = call
  const title = String(input?.title ?? text.split('\n')[0])
  const tracked = loopTitle.test(title)
  if (session.kind === 'delegate' && !tracked) return []
  // An explicit loop title wins over a reference to council in the subject or brief.
  if (!tracked && councilHelper.test(String(input?.title ?? ''))) return []
  const kind = classifiers.review.find(([key, pattern]) => pattern.test(text)
    && (key !== 'review-panel' || (!tracked && !councilHelper.test(text))))?.[0]
  const titlePr = pullRequestOf(title)
  return kind ? [{ index, event, text, kind, outcomeTitle: tracked ? title : null, round: roundOf({ text, title }), pr: titlePr ?? pullRequestOf(text), prInTitle: Boolean(titlePr), stem: stemOf(title) }] : []
})

// The keys that tie a round to its run, strongest first. A shared key names the run across
// sessions and nights; any other key joins only within one session.
// - review-loop: a round marker with repo and branch; the pull request; repo and branch; the title.
// - council: its run ID; its question, read from the title without the member's model.
const runKeysOf = (call) => {
  if (call.kind === 'review-panel') {
    const id = councilRunOf(call.text)
    return [...(id ? [{ type: 'run', key: id, shared: true }] : []), { type: 'question', key: call.stem, shared: false }]
  }
  const repo = repoOf(call.pr?.includes('/') ? call.pr : call.text)
  const branch = branchOf(call.text)
  const number = call.pr?.match(/#(\d+)$/u)?.[1]
  return [
    ...(roundMarker.test(call.text) && repo && branch ? [{ type: 'branch', key: `${repo}:${branch}`, shared: true }] : []),
    // Only an owner/repo#n or URL names a pull request across sessions; a bare #n's repo is a guess.
    ...(number ? [{ type: 'pr', key: `${repo ?? ''}#${number}`, shared: call.pr.includes('/'), firm: call.prInTitle }] : []),
    ...(repo && branch ? [{ type: 'branch', key: `${repo}:${branch}`, shared: false }] : []),
    { type: 'title', key: call.stem, shared: false },
  ]
}

// A stated round below the open run's last starts a new run. The same number repeats the round,
// as a retry or another council member does. A round with no number follows the open run.
const restarts = ({ call, run }) => call.round !== null && call.round < run.lastRound

const nextRound = ({ call, run }) => call.round ?? (!run ? 1 : run.lastRound + (call.kind === 'review-panel' ? 0 : 1))

// A round whose title names a pull request other than its run's is another loop. A pull request
// read only from the brief's body may be one it merely mentions, so it never splits a run.
const conflicts = ({ keys, run }) => keys.some(({ type, key, firm }) => type === 'pr' && firm && run.keys.has('pr') && run.keys.get('pr') !== key)

const openRunFor = ({ keys, open, call }) => {
  const run = keys.map(({ type, key }) => open.get(`${type}\0${key}`)).find(Boolean)
  return run && !conflicts({ keys, run }) && !restarts({ call, run }) ? run : null
}

// Joins each round to the first open run in this session that one of its keys ties it to, in
// rule order, and otherwise starts a run named by its strongest key.
const groupRuns = ({ calls, sessionId }) => {
  const open = new Map()
  return calls.map((call) => {
    const keys = runKeysOf(call).map((entry) => ({ ...entry, key: `${call.kind}\0${entry.key}` }))
    const joined = openRunFor({ keys, open, call })
    // Only the first run on a shared key takes its name; a later loop on it is named in this session.
    const named = keys[0].shared && !open.has(`${keys[0].type}\0${keys[0].key}`)
    const run = joined ?? { id: sha256Hex(named ? `${keys[0].type}\0${keys[0].key}` : `${sessionId}\0${call.index}`).slice(0, 16), keys: new Map(), lastRound: 0 }
    run.lastRound = nextRound({ call, run: joined })
    keys.forEach(({ type, key }) => {
      if (!run.keys.has(type)) run.keys.set(type, key)
      open.set(`${type}\0${key}`, run)
    })
    return { ...call, run: run.id, round: run.lastRound }
  })
}

// The ids a hand-back names: a Claude task notification's task and tool-use ids, or the node of a
// T3 Code delegate.
export const handbackIds = (text) => [
  ...[...text.matchAll(/<(?:task-id|tool-use-id)>([^<]+)</gu)].map((match) => match[1].trim()),
  ...[...text.matchAll(/^Delegated task node:\s*(\S+)/gmu)].map((match) => match[1]),
]

/**
 * The text a review call got back: its own tool result, and each later hand-back that names the
 * call or an id its result named. A hand-back that names no call stays unmeasured.
 */
const callResults = ({ session, call }) => {
  const toolUseId = call.event.toolUseId
  if (!toolUseId) return ''
  const later = session.events.slice(call.index + 1)
  const own = later.filter((event) => event.kind === 'result' && event.toolUseId === toolUseId).map(({ text }) => text)
  if (unwrapToolCall(call.event).name === t3('delegate_task')) {
    const summary = t3ReviewResult(own.join('\n'), later, verdictOf)
    if (summary) return summary
  }
  // A short id could appear in any result by chance, so only a long one is matched inside it.
  const names = (id) => id === toolUseId || (id.length >= 8 && own.some((text) => text.includes(id)))
  const handbacks = later.filter((event) => event.kind === 'user' && (event.parts ?? [event.text]).some((part) => agentHandback.test(part.trim())) && handbackIds(event.text).some(names))
  return [...own, ...handbacks.map(({ text }) => text)].join('\n')
}

// Only a lead's own line can classify findings. The full title separates concurrent reviews.
// A retry starts uncovered, and a correction replaces the earlier totals for the same call.
const outcomePattern = new RegExp(`^((?:review|sol)-loop round .+) \\| ${outcomeKeys.map((key) => `${key} ([0-9]{1,2})`).join(', ')}$`, 'u')
const collectOutcomes = (calls, events) => {
  const starts = new Map(calls.filter((call) => call.outcomeTitle).map((call) => [call.event, call]))
  if (!starts.size) return
  const pending = new Map()
  for (const event of events) {
    const start = starts.get(event)
    if (start) {
      start.outcomes = null
      pending.set(start.outcomeTitle, start)
    } else if (event.kind === 'assistant' && typeof event.text === 'string') {
      for (const line of event.text.split('\n')) {
        const match = line.trim().replace(/^`([^`]+)`$/u, '$1').match(outcomePattern)
        const call = match && pending.get(match[1])
        if (call) call.outcomes = Object.fromEntries(outcomeKeys.map((key, i) => [key, Number(match[i + 2])]))
      }
    }
  }
}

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
export const reviewRows = ({ session, classifiers, continuations }) => {
  const calls = groupRuns({ calls: reviewCalls({ session, classifiers }), sessionId: session.id })
  collectOutcomes(calls, session.events)
  const seenByRun = new Map()
  return calls.flatMap((call) => {
    const text = callResults({ session, call })
    const findings = findingsIn(text)
    const seen = seenByRun.get(call.run) ?? new Set()
    const fresh = findings.filter(({ key, severity }) => severity !== 'nit' && !seen.has(key))
    findings.forEach(({ key }) => seen.add(key))
    seenByRun.set(call.run, seen)

    const preventable = Object.fromEntries(classifiers.preventable.map(([key]) => [key, 0]))
    for (const { text: line } of fresh) {
      const theme = classifiers.preventable.find(([, pattern]) => pattern.test(line))?.[0]
      if (theme) preventable[theme] += 1
    }
    const row = {
      id: eventIdFor({ host: session.host, sessionId: session.id, rowId: call.event.toolUseId ?? call.event.id, kind: 'review' }),
      kind: 'review-round',
      date: localDate(call.event.at ?? session.facts.started),
      host: session.host,
      session: session.hash,
      reviewKind: call.kind,
      run: call.run,
      round: call.round,
      pr: call.pr,
      findings: severityCounts(findings),
      newFindings: { blocker: fresh.filter(({ severity }) => severity === 'blocker').length, should: fresh.filter(({ severity }) => severity === 'should').length },
      preventable,
      verdict: verdictOf(text),
      ...(call.outcomeTitle ? { outcomes: call.outcomes } : {}),
    }
    // A fork may finish a pending launch. It never owns another round.
    if (session.host === 'claude' && call.event.toolUseId && continuations) {
      const key = JSON.stringify([session.cwds[0], row.date, call.event.toolUseId, call.outcomeTitle])
      if (!continuations.has(key)) continuations.set(key, [])
      continuations.get(key).push({ row, copied: call.event.copied })
    }
    return call.event.copied ? [] : [row]
  })
}

// Only fill missing evidence on the original call. Two forks can disagree,
// and the order in which the filesystem returned them cannot break the tie.
const agreed = values => new Set(values.map(value => JSON.stringify(value))).size === 1 ? values[0] : null

export const completeReviews = (continuations) => {
  for (const entries of continuations.values()) {
    if (entries.length < 2) continue
    const owners = entries.filter(entry => !entry.copied)
    if (owners.length !== 1) continue
    const original = owners[0].row
    const copies = entries.filter(entry => entry.copied).map(entry => entry.row)
    if (original.outcomes === null) original.outcomes = agreed(copies.map(row => row.outcomes).filter(Boolean))
    if (!original.verdict) {
      const result = agreed(copies.filter(row => row.verdict).map(({ verdict, findings, newFindings, preventable }) =>
        ({ verdict, findings, newFindings, preventable })))
      if (result) Object.assign(original, result)
    }
  }
}
