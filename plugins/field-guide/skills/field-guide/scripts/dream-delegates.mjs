// Delegate churn with no model, read from the parent's transcript: each delegate a main thread
// started, the follow-up messages it sent that child, and the cancels. A child transcript is not
// needed, so remote and Antigravity children count too. Rows hold counts, enums, and hashes only.
import { agentHandback } from './dream-reader.mjs'
import { handbackIds, hasLabelledFinding } from './dream-reviews.mjs'
import { proposalScope } from './dream-metrics.mjs'
import { isoWeek, localDate } from './dream-state.mjs'
import { namesWorkContext, scrubField, sha256Hex } from './dream-text.mjs'

const t3 = (name) => `mcp__t3-code__${name}`
const nativeTools = new Set(['Agent', 'Task'])

// A field of the delegate_task result. Claude gives JSON text; Codex may wrap it in a string, so
// the quotes may be escaped.
const resultField = ({ text, field }) => text.match(new RegExp(`\\\\?"${field}\\\\?"\\s*:\\s*\\\\?"([^"\\\\]+)`, 'u'))?.[1] ?? null
const remoteThreadOf = (text) => text.match(/\\?"remoteChild\\?"\s*:\s*\{[^}]*?\\?"threadId\\?"\s*:\s*\\?"([^"\\]+)/u)?.[1] ?? null

const providerOf = (value) => String(value ?? '').toLowerCase().match(/^(claude|codex|antigravity)/u)?.[1] ?? 'other'
// A role is one of these, so no free text reaches a row; a native reviewer or critic reviews.
const roles = new Set(['review', 'implementation', 'design', 'research', 'test', 'general'])
const roleAliases = new Map([['reviewer', 'review'], ['critic', 'review']])
const roleOf = (value) => {
  const role = String(value ?? '').toLowerCase()
  return roles.has(role) ? role : roleAliases.get(role) ?? 'general'
}
const groupOf = (role) => (role === 'review' ? 'review' : 'work')
// The title with round words and digits removed, hashed, or null when nothing is left: a repeat
// marks a restart.
const titleKeyOf = (value) => {
  const title = String(value ?? '').toLowerCase().replace(/\bround \d+\b|\br\d+\b|\d+/gu, '').trim()
  return title === '' ? null : sha256Hex(title).slice(0, 12)
}

const t3Delegate = ({ event, result }) => {
  const taskId = resultField({ text: result, field: 'taskId' })
  if (!taskId) return null
  const remote = remoteThreadOf(result)
  return {
    taskId,
    threads: [resultField({ text: result, field: 'childThreadId' }), remote].filter(Boolean),
    // T3 Code writes the node as `node:<id>` here and as `<id>` in the hand-back.
    keys: [taskId, resultField({ text: result, field: 'childNodeId' })?.replace(/^node:/u, '')].filter(Boolean),
    provider: providerOf(resultField({ text: result, field: 'providerInstanceId' })),
    remote: remote !== null,
    native: false,
    role: roleOf(event.input?.role),
    title: titleKeyOf(event.input?.title),
  }
}

// A native subagent names itself in its result as `agentId: <id>`; SendMessage and TaskStop use it.
const nativeDelegate = ({ event, result, host }) => {
  const agentId = result.match(/\bagentId: ([\w-]+)/u)?.[1]
  if (!agentId) return null
  return { taskId: agentId, threads: [agentId], keys: [agentId], provider: host, remote: false, native: true, role: roleOf(event.input?.subagent_type), title: titleKeyOf(event.input?.description) }
}

const delegateOf = ({ event, result, host }) => {
  if (event.name === t3('delegate_task')) return t3Delegate({ event, result })
  return nativeTools.has(event.name) ? nativeDelegate({ event, result, host }) : null
}

// A message to a child: the target thread or agent, the text, and the T3 mode.
const sendOf = (event) => {
  if (event.name === t3('t3_thread_send')) return { target: event.input?.threadId, text: String(event.input?.message ?? ''), mode: event.input?.mode === 'steer' ? 'steer' : 'queue' }
  if (event.name === 'SendMessage') return { target: event.input?.to ?? event.input?.recipient, text: String(event.input?.message ?? event.input?.content ?? ''), mode: 'queue' }
  return null
}

const cancelTargetOf = (event) => {
  if (event.name === t3('task_cancel')) return event.input?.taskId
  return event.name === 'TaskStop' ? event.input?.task_id : undefined
}

const newState = () => ({ seen: new Set(), calls: new Map(), delegates: [], byThread: new Map(), byKey: new Map(), byTask: new Map(), sends: [], cancels: [], others: [] })

const addDelegate = ({ state, event, result, session }) => {
  const found = delegateOf({ event, result, host: session.host })
  if (!found) return
  const delegate = { ...found, host: session.host, session, at: event.at, call: event.toolUseId, followUps: [], handbacks: [] }
  state.delegates.push(delegate)
  state.byTask.set(delegate.taskId, delegate)
  for (const thread of delegate.threads) state.byThread.set(thread, delegate)
  // A hand-back names its delegate by one of these keys, or a native one by the call's tool-use id.
  for (const key of [...delegate.keys, event.toolUseId]) state.byKey.set(key, delegate)
}

const readToolEvent = ({ state, event, results, session }) => {
  if (state.seen.has(event.toolUseId)) return
  state.seen.add(event.toolUseId)
  addDelegate({ state, event, result: results.get(event.toolUseId) ?? '', session })
  const send = sendOf(event)
  if (send) state.sends.push({ ...send, event, session })
  const cancel = cancelTargetOf(event)
  if (typeof cancel === 'string') state.cancels.push({ target: cancel, event })
}

const readSessionEvents = ({ state, session }) => {
  const results = new Map(session.events.filter(({ kind }) => kind === 'result').map((event) => [event.toolUseId, event.text]))
  state.calls.set(session, new Set(session.events.filter(({ kind }) => kind === 'tool').map(({ toolUseId }) => toolUseId)))
  for (const event of session.events) {
    if (event.kind === 'tool') readToolEvent({ state, event, results, session })
    if (event.kind === 'user' && agentHandback.test(event.text.trim())) state.handbacks = [...(state.handbacks ?? []), { ids: handbackIds(event.text), at: event.at }]
  }
}

// Links sends, hand-backs, and cancels to their delegates, once every session is read, so a
// follow-up in a forked copy of the transcript still finds its delegate.
const link = (state) => {
  for (const { ids, at } of state.handbacks ?? []) {
    const delegate = ids.map((id) => state.byKey.get(id)).find(Boolean)
    if (delegate) delegate.handbacks.push(at)
  }
  // A send is a follow-up only from a transcript that holds the delegate's launch: the one that
  // started it, or a fork of it. Any other send goes to another thread.
  for (const send of state.sends) {
    const delegate = state.byThread.get(send.target)
    if (delegate && state.calls.get(send.session).has(delegate.call)) delegate.followUps.push(send)
    else state.others.push(send)
  }
  for (const cancel of state.cancels) {
    const delegate = state.byTask.get(cancel.target)
    if (delegate) delegate.cancel ??= cancel.event
  }
}

// A work delegate whose role and title repeat an earlier one in its session: a restart proxy.
const markRestarts = (delegates) => {
  const seen = new Set()
  for (const delegate of [...delegates].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) {
    const key = `${delegate.session.id}\0${delegate.role}\0${delegate.title}`
    delegate.restart = groupOf(delegate.role) === 'work' && delegate.title !== null && seen.has(key)
    if (delegate.title !== null) seen.add(key)
  }
}

/**
 * Every delegate the parent sessions started, with its follow-ups (in time order, each with its
 * text, which never reaches a row) and its cancel, plus the sends to threads that are no delegate
 * of the sender's.
 */
export const readDelegates = (sessions) => {
  const state = newState()
  for (const session of sessions) readSessionEvents({ state, session })
  link(state)
  markRestarts(state.delegates)
  for (const delegate of state.delegates) delegate.followUps.sort((a, b) => Date.parse(a.event.at) - Date.parse(b.event.at))
  return { delegates: state.delegates, otherSends: state.others }
}

const taskHash = (delegate) => sha256Hex(`${delegate.host}\0${delegate.taskId}`).slice(0, 16)
const followUpId = ({ delegate, send }) => `follow-up:${sha256Hex(`${taskHash(delegate)}\0${send.event.toolUseId}`).slice(0, 24)}`
const afterHandback = ({ delegate, send }) => delegate.handbacks.some((at) => Date.parse(at) < Date.parse(send.event.at))

/** The ledger ID of a follow-up's classification. */
export const classIdOf = (followUp) => `follow-up-class:${followUp.slice('follow-up:'.length)}`

const delegateRow = ({ delegate, night }) => ({
  id: `delegate:${taskHash(delegate)}`,
  kind: 'delegate',
  night,
  date: localDate(delegate.at),
  at: delegate.at,
  host: delegate.host,
  session: delegate.session.hash,
  task: taskHash(delegate),
  role: delegate.role,
  group: groupOf(delegate.role),
  provider: delegate.provider,
  native: delegate.native,
  remote: delegate.remote,
  restart: delegate.restart,
})

/** One follow-up's facts, without its text. `source` is the sender's source kind. */
const followUpRow = ({ delegate, send, n, night, source }) => ({
  id: followUpId({ delegate, send }),
  kind: 'follow-up',
  night,
  date: localDate(send.event.at),
  at: send.event.at,
  host: send.session.host,
  task: taskHash(delegate),
  role: delegate.role,
  n,
  mode: send.mode,
  afterHandback: afterHandback({ delegate, send }),
  chars: send.text.length,
  source,
  cause: hasLabelledFinding(send.text) ? 'review-finding' : null,
})

const cancelRow = ({ delegate, night }) => ({
  id: `delegate-cancel:${taskHash(delegate)}`, kind: 'delegate-cancel', night, date: localDate(delegate.cancel.at), task: taskHash(delegate),
})

/**
 * The ledger rows of the date: delegates started, follow-ups sent, and delegates cancelled that
 * day. `sourceOf` gives a session's source; a follow-up takes its sender's.
 */
export const delegateRows = ({ delegates, date, night, sourceOf }) => delegates.flatMap((delegate) => [
  delegateRow({ delegate, night }),
  ...delegate.followUps.map((send, index) => followUpRow({ delegate, send, n: index + 1, night, source: sourceOf(send.session)?.work ? 'work' : 'personal' })),
  ...(delegate.cancel ? [cancelRow({ delegate, night })] : []),
]).filter((row) => row.date === date)

// Text another agent, tool, or file may have written: any tag, a BEGIN or END marker line, a
// hand-back, an agent header, or a pull request notice. A follow-up holding one is withheld whole.
const quotedOutput = /<\/?[A-Za-z]|^\s*-*\s*(?:BEGIN|END)\b|Delegated task node:|\[T3 Code: the agent in T3 thread|Update on pull request/mu
const excerptChars = 600
const minExcerptChars = 80

// Drops fenced blocks: a fence closes only on the same character, at least as long, so a shorter
// fence inside stays inside; a fence never closed runs to the end.
const withoutFences = (text) => {
  let open = null
  return text.split('\n').filter((line) => {
    const fence = line.match(/^\s*(`{3,}|~{3,})/u)?.[1]
    if (open === null) {
      if (fence) open = fence
      return !fence
    }
    if (fence && fence[0] === open[0] && fence.length >= open.length && line.trim() === fence) open = null
    return false
  }).join('\n')
}

// Drops inline code: a run of backticks closes only on a run of the same length, across lines too.
const withoutCodeSpans = (text) => text.replace(/(?<!`)(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)/gu, '')

// A token with a slash or backslash, a dotfile, or a file name with an extension, bracketed or
// not; a version number is none of these.
const pathToken = /^[("'[]*(?:\S*[\\/]\S*|\.[A-Za-z]\S*|[\w.-]*[A-Za-z][\w-]*\.[A-Za-z][A-Za-z0-9]{1,7})$/u
const plainWord = /^[A-Za-z]+(?:['’-][A-Za-z]+)*[.,;:!?)"']*$/u
const notProseStart = /^(?:>|[-*+]\s|\d+[.)]\s|#{1,6}\s)/u

// A line of sentences: not indented, no list, quote, or heading start, no table pipe, and at least
// five words, seven in ten of them plain words. Path-like tokens become `[path]` first.
const proseLine = (line) => {
  if (line.trim() === '' || /^\s/u.test(line) || notProseStart.test(line) || line.includes('|')) return null
  const tokens = line.split(/\s+/u).filter(Boolean).map((token) => (pathToken.test(token.replace(/[.,;:!?)\]"']+$/u, '')) ? '[path]' : token))
  return tokens.length >= 5 && tokens.filter((token) => plainWord.test(token)).length >= tokens.length * 0.7 ? tokens.join(' ') : null
}

// A setext heading's underline, which makes the line above it a heading.
const setextUnderline = /^ {0,3}(?:=+|-+)\s*$/u
const withoutSetextHeadings = (lines) => lines.filter((line, index) => !setextUnderline.test(line) && !setextUnderline.test(lines[index + 1] ?? ''))

/**
 * The part of a follow-up that may leave the machine, or null when none may. A follow-up holding a
 * labelled finding, settled or not, a tag, a BEGIN or END line, or another agent's output is
 * withheld whole. Otherwise fenced and inline code and setext headings go, only sentence-like prose
 * lines stay, and those are scrubbed and cut to 600 characters; fewer than 80 are not sent.
 */
export const followUpExcerpt = ({ text, guideRoot, denyTerms }) => {
  if (hasLabelledFinding(text) || quotedOutput.test(text)) return null
  const prose = withoutSetextHeadings(withoutCodeSpans(withoutFences(text)).split('\n')).map(proseLine).filter((line) => line !== null).join('\n')
  const excerpt = scrubField({ text: prose, guideRoot, denyTerms }).slice(0, excerptChars)
  return excerpt.length < minExcerptChars ? null : excerpt
}

/**
 * The follow-ups of the date that may be classified, each with its payload item and the facts its
 * ledger row keeps. Routing is by the sender's host, whose model wrote the text, and the source is
 * the sender's.
 */
export const followUpItems = ({ delegates, date, sourceOf, guideRoot, denyTerms }) => delegates
  .flatMap((delegate) => delegate.followUps.map((send, index) => ({ delegate, send, n: index + 1 })))
  .filter(({ send }) => localDate(send.event.at) === date)
  .flatMap(({ delegate, send, n }) => {
    const text = followUpExcerpt({ text: send.text, guideRoot, denyTerms })
    if (text === null) return []
    const source = sourceOf(send.session)
    const id = followUpId({ delegate, send })
    return [{
      host: send.session.host,
      source,
      item: { id, text, role: delegate.role, n, mode: send.mode, afterHandback: afterHandback({ delegate, send }), ...(source.work ? { work: true } : {}) },
      meta: { id, at: send.event.at, date, task: taskHash(delegate) },
    }]
  })

/**
 * A ledger row for one classified follow-up. The paraphrase is scrubbed, and dropped when it still
 * names work context; a work source's lesson stays with the project unless it is general.
 */
export const followUpClassRow = ({ meta, result, source, scrub, denyTerms, night, host }) => {
  const paraphrase = result.correction ? scrub(result.paraphrase) : null
  const generality = source.work ? result.generality : null
  return {
    id: classIdOf(meta.id),
    kind: 'follow-up-class',
    night,
    date: meta.date,
    at: meta.at,
    host,
    task: meta.task,
    source: source.work ? 'work' : 'personal',
    correction: result.correction,
    cause: result.cause,
    durable: result.durable,
    target: result.target,
    confidence: result.confidence,
    paraphrase: paraphrase !== null && namesWorkContext({ text: paraphrase, denyTerms }) ? null : paraphrase,
    generality,
    scope: result.durable ? proposalScope({ source, generality, paraphrase: paraphrase ?? '', denyTerms }) : null,
  }
}

const count = (rows, test) => rows.filter(test).length

/** The daily row's delegation block, from the date's ledger rows. */
export const delegationBlock = ({ rows, otherSends }) => {
  const delegates = rows.filter(({ kind }) => kind === 'delegate')
  const causes = {}
  // A labelled finding gives its follow-up's cause locally; the classifier gives the others'.
  for (const { cause } of rows.filter((row) => row.cause && (row.kind === 'follow-up' || (row.kind === 'follow-up-class' && row.correction)))) causes[cause] = (causes[cause] ?? 0) + 1
  return {
    delegates: { work: count(delegates, ({ group }) => group === 'work'), review: count(delegates, ({ group }) => group === 'review') },
    follow_ups: count(rows, ({ kind }) => kind === 'follow-up'),
    with_follow_ups: new Set(rows.filter(({ kind }) => kind === 'follow-up').map(({ task }) => task)).size,
    scored_follow_ups: count(rows, ({ kind }) => kind === 'follow-up-class'),
    causes,
    cancelled: count(rows, ({ kind }) => kind === 'delegate-cancel'),
    restarts: count(delegates, ({ restart }) => restart),
    sends_to_other_threads: otherSends,
  }
}

/**
 * Weekly delegation trends from ledger rows: work and review delegates started that week, follow-ups
 * per work delegate, the share of work delegates with no follow-up, cancels, and restarts. A
 * follow-up sent in a later week still counts for its delegate's week.
 */
export const delegationWeeks = (ledger) => {
  const followUps = new Map()
  for (const row of ledger.filter(({ kind }) => kind === 'follow-up')) followUps.set(row.task, (followUps.get(row.task) ?? 0) + 1)
  const cancelled = new Set(ledger.filter(({ kind }) => kind === 'delegate-cancel').map(({ task }) => task))
  const delegates = ledger.filter(({ kind }) => kind === 'delegate')
  return [...new Set(delegates.map(({ date }) => isoWeek(date)))].sort().map((week) => {
    const inWeek = delegates.filter(({ date }) => isoWeek(date) === week)
    const work = inWeek.filter(({ group }) => group === 'work')
    const sent = work.reduce((sum, { task }) => sum + (followUps.get(task) ?? 0), 0)
    return {
      week,
      work: work.length,
      review: inWeek.length - work.length,
      followUpsPerWork: work.length ? Number((sent / work.length).toFixed(2)) : null,
      shareNoFollowUp: work.length ? Number((count(work, ({ task }) => !followUps.has(task)) / work.length).toFixed(2)) : null,
      cancelled: count(inWeek, ({ task }) => cancelled.has(task)),
      restarts: count(work, ({ restart }) => restart),
    }
  })
}
