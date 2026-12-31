import { agentHandback, eventIdFor } from './dream-reader.mjs'
import { localDate } from './dream-calendar.mjs'
import { sha256Hex } from './dream-text.mjs'
import { t3, unwrapToolCall } from './dream-tool-calls.mjs'
import { modelOf } from './dream-sessions.mjs'
import { resultField, t3ReviewResult } from './review-results.mjs'
import { outcomeKeys } from './dream-wire-schema.mjs'

const briefFields = ['prompt', 'task', 'message', 'title', 'description']
const briefTools = new Set(['Agent', 'Task', 'mcp__t3-code__delegate_task', 'spawn_agent'])
const nativeSends = new Set(['followup_task', 'send_message', 'send_input', 'SendMessage'])
// A field that is not text, such as an object, reads as missing.
const textField = (value) => (typeof value === 'string' ? value : undefined)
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
  ?? text.match(/(?<![\w.-])[\w.-]+\/([\w-]+(?:\.[\w-]+)*)#\d+\b/u)
  ?? text.match(/github\.com\/[\w.-]+\/([\w.-]+)\/pull\//u))?.[1] ?? null

// The branches a text calls a branch. One on a remote, such as origin/main, is what the work is compared with.
const branchesOf = (text) => [...text.matchAll(/\bbranch:?\s+`?(?!(?:origin|upstream)\/)([\w.-]+\/[\w./-]*[\w-])/giu)].map((match) => match[1])
const branchOf = (text) => branchesOf(text)[0] ?? null

const councilRunOf = (text) => text.match(/\bcouncil run(?: id)?[:\s]+`?([\w-]+)/iu)?.[1] ?? null

/** The pull request a brief names: `owner/repo#n` when it says so, otherwise `#n`. */
const pullRequestOf = (text) => {
  const full = text.match(/(?<![\w.-])([\w.-]+\/[\w.-]+)#(\d+)\b/u) ?? text.match(/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/u)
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
  const text = textField(input?.message) ?? textField(input?.content) ?? ''
  return loopTitle.test(textField(input?.title) ?? text.split('\n')[0]) ? text : null
}

// "review-loop arbiter foo", "Arbiter: foo", or "foo arbiter". A round of a loop about arbiters is
// a round, and a council's arbiter settles a council.
const arbiterTitle = /^(?:(?:review|sol)-loop )?(?:final |independent )?arbiter\b|\barbiter$/iu
const isArbiter = ({ name, title, text }) => !loopTitle.test(title) && briefTools.has(name) && arbiterTitle.test(title)
  && !/\bcouncil\b/iu.test(title) && !councilRunOf(text)

// What a loop calls itself: its round titles and its arbiter's title without their fixed words.
const loopNameOf = (title) => title.replace(/^(?:review|sol)-loop (?:round \d+\/\d+)?/iu, '').replace(/\b(?:final |independent )?arbiter\b/iu, '')
  .replace(/[^a-z0-9]+/giu, ' ').trim().toLowerCase()

const builderRoles = new Set(['implementation', 'worker'])

const arbiterCall = ({ index, event, text, title }) => {
  const titlePr = pullRequestOf(title)
  return { index, event, text, kind: 'review-loop', arbiter: true, name: loopNameOf(title), round: null, pr: titlePr ?? pullRequestOf(text), prInTitle: Boolean(titlePr), stem: stemOf(title) }
}

const roundCalls = ({ session, classifiers, event, index, input, text }) => {
  const title = textField(input?.title) ?? text.split('\n')[0]
  const tracked = loopTitle.test(title)
  if (session.kind === 'delegate' && !tracked) return []
  // An explicit loop title wins over a reference to council in the subject or brief.
  if (!tracked && councilHelper.test(textField(input?.title) ?? '')) return []
  const kind = classifiers.review.find(([key, pattern]) => pattern.test(text)
    && (key !== 'review-panel' || (!tracked && !councilHelper.test(text))))?.[0]
  const titlePr = pullRequestOf(title)
  return kind ? [{ index, event, text, kind, name: tracked ? loopNameOf(title) : null, outcomeTitle: tracked ? title : null, round: roundOf({ text, title }), pr: titlePr ?? pullRequestOf(text), prInTitle: Boolean(titlePr), stem: stemOf(title) }] : []
}

const reviewCalls = ({ session, classifiers }) => session.events.flatMap((event, index) => {
  if (event.kind !== 'tool') return []
  const { name, input } = unwrapToolCall(event)
  const text = reviewBrief({ name, input })
  if (!text) return []
  // Without a title, a brief starts with one.
  const [opening] = text.split('\n')
  const title = textField(input?.title) ?? (loopTitle.test(opening) ? opening : textField(input?.description) ?? opening)
  return !builderRoles.has(input?.subagent_type ?? input?.agent_type) && isArbiter({ name, title, text }) ? [arbiterCall({ index, event, text, title })] : roundCalls({ session, classifiers, event, index, input, text })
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

// The repos, branches, and pull requests a text names, and every #n in `refs`. `named` has only what it
// calls a branch, because words such as "fix/decline" also look like one. A bare #n is often an
// issue, so it is a pull request only after "PR". `pr` is the one a review's title names.
const workKeysOf = (text, pr = null) => ({
  repos: new Set([repoOf(pr?.includes('/') ? pr : text)].filter(Boolean)),
  named: new Set(branchesOf(text)),
  branches: new Set([
    ...branchesOf(text),
    // Prefixes that are not also folder names, as `docs/` and `test/` are.
    ...(text.match(/\b(?:feat|fix|chore|refactor|perf)\/[\w./-]*[\w-]/gu) ?? []),
  ]),
  prs: new Set([pr, ...[...text.matchAll(/\b(?:PR|pull request)\s*#?(\d+)\b|\/pull\/(\d+)/giu)].map((match) => match[1] ?? match[2])]
    .filter(Boolean).map((value) => value.replace(/^.*#/u, ''))),
  refs: new Set([...text.matchAll(/#(\d+)\b/gu)].map((match) => match[1])),
})
const callKeysOf = ({ text, pr, prInTitle }) => workKeysOf(text, prInTitle ? pr : null)
const apart = (a, b) => a.size > 0 && b.size > 0 && a.isDisjointFrom(b)
const otherWork = (a, b) => apart(a.repos, b.repos) || apart(a.branches, b.branches) || apart(a.prs, b.prs)

// The open loop an arbiter settles: the one with its name, then its title's pull request, its
// branch, and the pull request its brief names. Otherwise it is the loop reviewed last, unless the
// two name different work. It reads the open runs and never changes one.
const settledRun = ({ call, keys, open, names, latest }) => {
  // Words such as "fix/decline" are no branch here, so only a named one tells two works apart.
  const work = { ...callKeysOf(call), branches: new Set([branchOf(call.text)].filter(Boolean)) }
  const fits = (run) => run && !conflicts({ keys, run })
  const named = names.get(call.name)
  if (fits(named)) return named
  const byType = (kind) => keys.filter(({ type }) => type === kind)
  const run = [...byType('pr').filter(({ firm }) => firm), ...byType('branch'), ...byType('pr')].map(({ type, key }) => open.get(`${type}\0${key}`)).find(Boolean)
  if (fits(run)) return run
  return latest && !otherWork(work, latest.work) ? latest.run : null
}

// Joins each round to the first open run in this session that one of its keys ties it to, in
// rule order, and otherwise starts a run named by its strongest key.
const groupRuns = ({ calls, sessionId }) => {
  const open = new Map()
  const names = new Map()
  let latest = null
  return calls.map((call) => {
    const keys = runKeysOf(call).map((entry) => ({ ...entry, key: `${call.kind}\0${entry.key}` }))
    if (call.arbiter) return { ...call, run: settledRun({ call, keys, open, names, latest })?.id ?? null }
    const joined = openRunFor({ keys, open, call })
    // Only the first run on a shared key takes its name; a later loop on it is named in this session.
    const named = keys[0].shared && !open.has(`${keys[0].type}\0${keys[0].key}`)
    const run = joined ?? { id: sha256Hex(named ? `${keys[0].type}\0${keys[0].key}` : `${sessionId}\0${call.index}`).slice(0, 16), keys: new Map(), lastRound: 0 }
    run.lastRound = nextRound({ call, run: joined })
    keys.forEach(({ type, key }) => {
      if (!run.keys.has(type)) run.keys.set(type, key)
      open.set(`${type}\0${key}`, run)
    })
    if (call.name) {
      names.set(call.name, run)
      latest = { run, work: callKeysOf(call) }
    }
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

// The model a launch asked for, or the one its result says it got.
const launchedModel = ({ session, event }) => {
  const { input } = unwrapToolCall(event)
  const asked = input?.target?.model ?? input?.model
  if (asked || !event.toolUseId) return modelOf(asked)
  const own = session.events.find(({ kind, toolUseId }) => kind === 'result' && toolUseId === event.toolUseId)
  return modelOf(resultField({ text: own?.text ?? '', field: 'model' }))
}

// Whether a delegate built what a loop reviews. A named branch says so first, then the pull request.
// Different work is ruled out. An issue in common makes it likely, unless another delegate shares
// it too. Two pull requests with a number in common can still be one work, because a brief also
// cites older ones. Anything else, such as the same repo alone, is unclear.
const builtBy = ({ work, loop }) => {
  if (apart(work.repos, loop.repos) || apart(work.named, loop.named)) return 'other'
  if (!work.branches.isDisjointFrom(loop.branches) || !work.prs.isDisjointFrom(loop.prs)) return 'same'
  if (apart(work.branches, loop.branches)) return 'other'
  const shared = !work.refs.isDisjointFrom(loop.refs.union(loop.prs))
  if (apart(work.prs, loop.prs)) return shared ? 'unclear' : 'other'
  return shared ? 'likely' : 'unclear'
}

const builderOf = ({ builders, loop, lead }) => {
  const near = builders.map(({ model, work }) => ({ model, tie: builtBy({ work, loop }) })).filter(({ tie }) => tie !== 'other')
  const of = (tie) => near.filter((builder) => builder.tie === tie).map(({ model }) => model)
  const [same, likely, unclear] = ['same', 'likely', 'unclear'].map(of)
  if (same.length) return same.at(-1)
  if (likely.length) return new Set(likely).size === 1 ? likely[0] : 'unknown'
  // Whoever built it, the model is the same.
  return unclear.every((model) => model === lead) ? null : 'unknown'
}

// The implementation delegates of a session, each with the branch and pull request that its brief
// or its hand-back names.
const buildersOf = (session) => session.events.flatMap((event, index) => {
  if (event.kind !== 'tool') return []
  const { name, input } = unwrapToolCall(event)
  if (!briefTools.has(name) || !builderRoles.has(input?.role ?? input?.subagent_type ?? input?.agent_type)) return []
  const text = `${briefText(input)}\n${callResults({ session, call: { event, index } })}`
  return [{ index, model: launchedModel({ session, event }), work: workKeysOf(text) }]
})

/**
 * The models behind one round. `lead` ran the session and launched the review. `builder` is the
 * nearest earlier implementation delegate on the same branch or pull request: null when none
 * worked on it, so the lead built it, and "unknown" when one may have.
 */
const modelsOf = ({ session, call, loop, builders, last }) => {
  const lead = modelOf(call.event.model)
  const sent = nativeSends.has(unwrapToolCall(call.event).name)
  return {
    lead,
    builder: builderOf({ builders: builders.filter(({ index }) => index < call.index), loop, lead }),
    // A message to an existing reviewer names no model.
    reviewer: sent ? last?.reviewer ?? 'unknown' : launchedModel({ session, event: call.event }),
  }
}

// The models behind each round of the session's loops, by call.
const loopModels = ({ session, calls }) => {
  const rounds = calls.filter(({ kind, arbiter }) => kind === 'review-loop' && !arbiter)
  const builders = rounds.length ? buildersOf(session) : []
  const found = new Map()
  for (const group of Map.groupBy(rounds, ({ run }) => run).values()) {
    let text = ''
    let pr = null
    let last = null
    for (const call of group) {
      // A later round's brief can leave out the branch that the first one named.
      text += `\n${call.text}`
      pr ??= call.prInTitle ? call.pr : null
      last = modelsOf({ session, call, loop: workKeysOf(text, pr), builders, last })
      found.set(call, last)
    }
  }
  return found
}

const arbiterRow = ({ session, call }) => ({
  id: eventIdFor({ host: session.host, sessionId: session.id, rowId: call.event.toolUseId ?? call.event.id, kind: 'arbiter' }),
  kind: 'review-arbiter',
  date: localDate(call.event.at ?? session.facts.started),
  host: session.host,
  session: session.hash,
  run: call.run,
  model: launchedModel({ session, event: call.event }),
})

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

// A fork may finish a pending launch. It never owns another round.
const continueReview = ({ session, call, row, continuations }) => {
  if (session.host !== 'claude' || !call.event.toolUseId) return
  const key = JSON.stringify([session.cwds[0], row.date, call.event.toolUseId, call.outcomeTitle])
  if (!continuations.has(key)) continuations.set(key, [])
  continuations.get(key).push({ row, copied: call.event.copied })
}

/**
 * The review rounds of one session, as ledger rows. A finding is new in a round when its text did
 * not appear in an earlier round of the same run. Rows hold counts, kinds, and the pull request;
 * no brief or finding text. A loop's arbiter has a row of its own, with no round.
 */
export const reviewRows = ({ session, classifiers, continuations }) => {
  const calls = groupRuns({ calls: reviewCalls({ session, classifiers }), sessionId: session.id })
  collectOutcomes(calls, session.events)
  const seenByRun = new Map()
  const models = loopModels({ session, calls })
  return calls.flatMap((call) => {
    if (call.arbiter) return call.event.copied ? [] : [arbiterRow({ session, call })]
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
      ...(models.has(call) && { models: models.get(call) }),
    }
    if (continuations) continueReview({ session, call, row, continuations })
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
