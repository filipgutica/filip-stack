// Delegate churn with no model, read from the parent's transcript: each delegate a main thread
// started, the follow-up messages it sent that child, and the cancels. A child transcript is not
// needed, so remote and Antigravity children count too. Rows hold counts, enums, and hashes only.
import { agentHandback } from './dream-reader.mjs'
import { handbackIds } from './dream-reviews.mjs'
import { isoWeek, localDate } from './dream-state.mjs'
import { sha256Hex } from './dream-text.mjs'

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

// Arguments or a result given as an object or JSON text; text that is not JSON reads as empty.
const argumentsOf = (value) => {
  if (typeof value !== 'string') return value ?? {}
  try {
    return JSON.parse(value)
  } catch {
    return {}
  }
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

// A Codex native agent: spawn_agent returns the child's task path, such as `/root/review`, or, in
// earlier Codex, its agent ID; sends and close_agent name it as `target` or `id`, the path in full
// or, bare, by its last part. Two parents can reuse a path, so the delegate is the spawn call, and a send
// finds it only in the sender's own transcript.
const codexDelegate = ({ event, result, host }) => {
  const parsed = argumentsOf(result)
  const agentId = parsed?.task_name ?? parsed?.agent_id
  if (typeof agentId !== 'string') return null
  return {
    taskId: `spawn:${event.toolUseId}`, threads: [...new Set([agentId, agentId.split('/').at(-1)])], keys: [],
    provider: host, remote: false, native: true, role: roleOf(event.input?.agent_type), title: titleKeyOf(event.input?.task_name),
  }
}
const codexSends = new Set(['send_message', 'followup_task', 'send_input'])
const codexTarget = (input) => input?.target ?? input?.id ?? input?.agent_id

const delegateOf = ({ event, result, host }) => {
  if (event.name === t3('delegate_task')) return t3Delegate({ event, result })
  if (event.name === 'spawn_agent') return codexDelegate({ event, result, host })
  return nativeTools.has(event.name) ? nativeDelegate({ event, result, host }) : null
}

// A message to a child: the target thread or agent, the text, and the T3 mode.
const sendOf = (event) => {
  if (event.name === t3('t3_thread_send')) return { target: event.input?.threadId, text: String(event.input?.message ?? ''), mode: event.input?.mode === 'steer' ? 'steer' : 'queue' }
  if (event.name === 'SendMessage') return { target: event.input?.to ?? event.input?.recipient, text: String(event.input?.message ?? event.input?.content ?? ''), mode: 'queue' }
  if (codexSends.has(event.name)) return { target: codexTarget(event.input), text: String(event.input?.message ?? ''), mode: 'queue' }
  return null
}

const cancelTargetOf = (event) => {
  if (event.name === t3('task_cancel')) return event.input?.taskId
  if (event.name === 'close_agent') return codexTarget(event.input)
  return event.name === 'TaskStop' ? event.input?.task_id : undefined
}

const newState = () => ({ seen: new Set(), calls: new Map(), delegates: [], byThread: new Map(), byKey: new Map(), byTask: new Map(), sends: [], cancels: [], others: [] })

const addDelegate = ({ state, event, result, session }) => {
  const found = delegateOf({ event, result, host: session.host })
  if (!found) return
  const delegate = { ...found, host: session.host, session, at: event.at, call: event.toolUseId, followUps: [], handbacks: [] }
  state.delegates.push(delegate)
  state.byTask.set(delegate.taskId, delegate)
  for (const thread of delegate.threads) state.byThread.set(thread, [...(state.byThread.get(thread) ?? []), delegate])
  // A hand-back names its delegate by one of these keys, or a native one by the call's tool-use id.
  for (const key of [...delegate.keys, event.toolUseId]) state.byKey.set(key, delegate)
}

// A call under the name of the tool it runs. Codex puts its native agent tools in the
// collaboration namespace. T3 Code's generic tool_call names the tool, bare or in full, and its
// arguments; it is read as that tool's call, under the same tool-use ID.
const unwrapped = (event) => {
  if (event.name?.startsWith('collaboration__')) return { ...event, name: event.name.slice('collaboration__'.length) }
  if (event.name !== t3('tool_call')) return event
  const name = String(event.input?.name ?? '')
  return { ...event, name: name.startsWith('mcp__') ? name : t3(name), input: argumentsOf(event.input?.arguments) }
}

const readToolEvent = ({ state, event: raw, results, session }) => {
  if (state.seen.has(raw.toolUseId)) return
  state.seen.add(raw.toolUseId)
  const event = unwrapped(raw)
  addDelegate({ state, event, result: results.get(event.toolUseId) ?? '', session })
  const send = sendOf(event)
  if (send) state.sends.push({ ...send, event, session })
  const cancel = cancelTargetOf(event)
  if (typeof cancel === 'string') state.cancels.push({ target: cancel, event, session })
}

const readSessionEvents = ({ state, session, results }) => {
  state.calls.set(session, new Set(session.events.filter(({ kind }) => kind === 'tool').map(({ toolUseId }) => toolUseId)))
  for (const event of session.events) {
    if (event.kind === 'tool') readToolEvent({ state, event, results, session })
    // A Codex message keeps its parts, so a hand-back behind a host part is still found.
    if (event.kind === 'user' && (event.parts ?? [event.text]).some((part) => agentHandback.test(part.trim()))) state.handbacks = [...(state.handbacks ?? []), { ids: handbackIds(event.text), at: event.at }]
  }
}

// The delegate a send or cancel names: one launched in the sender's transcript or a fork of it,
// the latest launched by then. A Codex path matches only in full; a bare name matches a path's
// last part, which each Codex delegate also registers.
const ownDelegate = ({ state, target, session, at }) => (state.byThread.get(String(target ?? '')) ?? [])
  .filter((delegate) => state.calls.get(session).has(delegate.call) && !(Date.parse(delegate.at) > Date.parse(at)))
  .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  .at(-1) ?? null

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
    const delegate = ownDelegate({ state, target: send.target, session: send.session, at: send.event.at })
    if (delegate) delegate.followUps.push(send)
    else state.others.push(send)
  }
  for (const cancel of state.cancels) {
    const delegate = state.byTask.get(cancel.target) ?? ownDelegate({ state, target: cancel.target, session: cancel.session, at: cancel.event.at })
    if (delegate) delegate.cancel ??= cancel.event
  }
}

// A work delegate whose role and title repeat an earlier one launched in the same transcript or a
// fork of it, whichever copy was read first: a restart proxy.
const markRestarts = ({ delegates, calls }) => {
  const together = (a, b) => [...calls.values()].some((held) => held.has(a.call) && held.has(b.call))
  const sorted = [...delegates].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  sorted.forEach((delegate, index) => {
    delegate.restart = groupOf(delegate.role) === 'work' && delegate.title !== null
      && sorted.slice(0, index).some((earlier) => earlier.role === delegate.role && earlier.title === delegate.title && together(earlier, delegate))
  })
}

/**
 * Every delegate the parent sessions started, with its follow-ups (in time order, each with its
 * text, which never reaches a row) and its cancel, plus the sends to threads that are no delegate
 * of the sender's.
 */
export const readDelegates = (sessions) => {
  const state = newState()
  // A call's result may be only in another copy of the transcript, such as a fork made before it
  // came back, so results are gathered from every session before any call is read.
  const results = new Map(sessions.flatMap((session) => session.events.filter(({ kind }) => kind === 'result').map((event) => [event.toolUseId, event.text])))
  for (const session of sessions) readSessionEvents({ state, session, results })
  link(state)
  markRestarts({ delegates: state.delegates, calls: state.calls })
  for (const delegate of state.delegates) delegate.followUps.sort((a, b) => Date.parse(a.event.at) - Date.parse(b.event.at))
  return { delegates: state.delegates, otherSends: state.others }
}

const taskHash = (delegate) => sha256Hex(`${delegate.host}\0${delegate.taskId}`).slice(0, 16)
// A send's own key, the same in a follow-up row and in an other-thread row.
const sendHash = (send) => sha256Hex(`${send.session.host}\0${send.event.toolUseId}`).slice(0, 16)
const followUpId = ({ delegate, send }) => `follow-up:${sha256Hex(`${taskHash(delegate)}\0${send.event.toolUseId}`).slice(0, 24)}`
const afterHandback = ({ delegate, send }) => delegate.handbacks.some((at) => Date.parse(at) < Date.parse(send.event.at))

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
  send: sendHash(send),
})

// A send to a thread that is no delegate of its sender's, as far as this night can tell.
const otherSendRow = ({ send, night }) => ({ id: `other-send:${sendHash(send)}`, kind: 'other-send', night, date: localDate(send.event.at), send: sendHash(send) })

const cancelRow = ({ delegate, night }) => ({
  id: `delegate-cancel:${taskHash(delegate)}`, kind: 'delegate-cancel', night, date: localDate(delegate.cancel.at), task: taskHash(delegate),
})

/**
 * The ledger rows of the date: delegates started, follow-ups sent, delegates cancelled, and sends to
 * other threads that day. `sourceOf` gives a session's source; a follow-up takes its sender's.
 */
export const delegateRows = ({ delegates, otherSends = [], date, night, sourceOf }) => [
  ...delegates.flatMap((delegate) => [
    delegateRow({ delegate, night }),
    ...delegate.followUps.map((send, index) => followUpRow({ delegate, send, n: index + 1, night, source: sourceOf(send.session)?.work ? 'work' : 'personal' })),
    ...(delegate.cancel ? [cancelRow({ delegate, night })] : []),
  ]),
  ...otherSends.map((send) => otherSendRow({ send, night })),
].filter((row) => row.date === date)

const count = (rows, test) => rows.filter(test).length

/**
 * The daily row's delegation block, from the date's ledger rows. A send a later night found to be
 * a follow-up, once its launch result came, no longer counts as a send to another thread.
 */
export const delegationBlock = ({ rows }) => {
  const delegates = rows.filter(({ kind }) => kind === 'delegate')
  const followed = new Set(rows.filter(({ kind }) => kind === 'follow-up').map(({ send }) => send))
  return {
    delegates: { work: count(delegates, ({ group }) => group === 'work'), review: count(delegates, ({ group }) => group === 'review') },
    follow_ups: count(rows, ({ kind }) => kind === 'follow-up'),
    with_follow_ups: new Set(rows.filter(({ kind }) => kind === 'follow-up').map(({ task }) => task)).size,
    cancelled: count(rows, ({ kind }) => kind === 'delegate-cancel'),
    restarts: count(delegates, ({ restart }) => restart),
    sends_to_other_threads: count(rows, ({ kind, send }) => kind === 'other-send' && !followed.has(send)),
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
