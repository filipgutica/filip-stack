// Reads Claude and Codex transcripts for the nightly job and decides, per session, whether any of
// its text may enter a model payload. Everything here is read-only and stays in memory; callers
// persist only counts and scrubbed fields.
import { spawnSync } from 'node:child_process'
import { closeSync, existsSync, openSync, readdirSync, readSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { claudeUsage, codexUsage, usageSince } from './dream-sessions.mjs'
import { escapeRegExp, sha256Hex } from './dream-text.mjs'
import { unwrapToolCall } from './dream-tool-calls.mjs'
import { claudeOutcomes, codexItem, codexOutcomes } from './dream-tool-outcomes.mjs'

export const normalizeRemote = (remote) => {
  if (!remote) return ''

  const scpStyle = remote.match(/^[^@]+@([^:]+):(.+)$/)
  if (scpStyle) {
    return `${scpStyle[1].toLowerCase()}/${scpStyle[2]}`
      .replace(/\/+$/, '')
      .replace(/\.git$/i, '')
  }

  const withoutTransport = remote
    .replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
    .replace(/^.*@/, '')
  const firstSlash = withoutTransport.indexOf('/')
  const normalized = firstSlash > 0
    ? `${withoutTransport.slice(0, firstSlash).toLowerCase()}${withoutTransport.slice(firstSlash)}`
    : withoutTransport

  return normalized
    .replace(/\/+$/, '')
    .replace(/\.git$/i, '')
}

/** Returns the repository's normalized origin, such as github.com/owner/repo, or an empty string. */
export const originOf = ({ repoRoot }) => {
  const result = spawnSync('git', ['-C', repoRoot, 'remote', 'get-url', 'origin'], { encoding: 'utf8' })
  return result.status === 0 ? normalizeRemote(result.stdout.trim()) : ''
}

export const claudeRoot = () => process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')
export const codexRoot = () => process.env.CODEX_HOME || join(homedir(), '.codex')

export const expandHome = (path) => {
  if (path === '~' || path === '$HOME') return homedir()
  const prefix = ['~/', '$HOME/', '${HOME}/'].find((start) => path.startsWith(start))
  return prefix ? join(homedir(), path.slice(prefix.length)) : path
}

const walkJsonl = ({ dir, minMtimeMs }) => {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return walkJsonl({ dir: path, minMtimeMs })
    return entry.isFile() && entry.name.endsWith('.jsonl') && statSync(path).mtimeMs >= minMtimeMs ? [path] : []
  })
}

/** Lists transcripts changed since minMtimeMs, including native subagents for session facts. */
export const transcriptFiles = ({ minMtimeMs }) => {
  const projects = join(claudeRoot(), 'projects')
  return [
    ...walkJsonl({ dir: projects, minMtimeMs }).map((path) => ({
      host: 'claude', path, native: relative(projects, dirname(path)).split(sep).includes('subagents'),
    })),
    ...walkJsonl({ dir: join(codexRoot(), 'sessions'), minMtimeMs }).map((path) => ({ host: 'codex', path })),
  ]
}

const parseLine = (line) => {
  try {
    return JSON.parse(line)
  } catch {
    return undefined
  }
}

/** Parses JSONL text; a line cut short by a writer that was still appending is skipped. */
export const parseJsonLines = (text) => text.split('\n').filter((line) => line.trim()).map(parseLine).filter((row) => row !== undefined)

const textOf = (content) => {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.map((part) => (typeof part?.text === 'string' ? part.text : '')).filter(Boolean).join('\n')
}

const claudeBlockRows = ({ row, block }) => {
  const base = { id: row.uuid, at: row.timestamp }
  if (block.type === 'text' && row.type === 'assistant') return [{ ...base, kind: 'assistant', text: block.text }]
  // Any tool block, including kinds this reader does not know, such as `mcp_tool_use`.
  if (/tool_use$/u.test(String(block.type))) return [{
    ...base, kind: 'tool', name: block.name ?? block.type, input: block.input ?? {}, toolUseId: block.id, model: row.message.model,
    ...(row.forkedFrom ? { copied: true } : {}),
  }]
  if (block.type === 'tool_result') return [{ ...base, kind: 'result', toolUseId: block.tool_use_id, text: textOf(block.content) }]
  // Other blocks in a user row, such as text or an image, come from the host or a paste. A text
  // block keeps its raw text, which only the child-thread check reads.
  if (row.type === 'user') return [{ ...base, kind: 'injected', ...(typeof block.text === 'string' ? { raw: [block.text] } : {}) }]
  return []
}

const claudeRowEvents = (row) => {
  const content = row.message?.content
  // A meta row, such as a loaded skill, is host text in the user role. It keeps its raw text, which
  // only the child-thread check reads.
  // A listed host opener is never a typed prompt.
  if (row.type === 'user' && typeof content === 'string') return [{ id: row.uuid, at: row.timestamp, ...(row.isMeta ? { kind: 'injected', raw: [content] } : { kind: 'user', text: content, ...(hostOpening([content]) ? { untyped: true } : {}) }) }]
  if ((row.type === 'user' || row.type === 'assistant') && Array.isArray(content)) return content.flatMap((block) => claudeBlockRows({ row, block }))
  return []
}

// A Claude user row in the opening check: null when it is no message, only tool results, or only
// listed host openers; otherwise whether it is a plain string, not meta, typed on every line.
const claudeOpening = (row) => {
  const content = row.message?.content
  const blocks = Array.isArray(content) ? content : [{ type: 'text', text: content }]
  if (blocks.length > 0 && blocks.every((block) => block?.type === 'tool_result')) return null
  if (blocks.every((block) => block?.type === 'text' && typeof block.text === 'string') && hostOpening(blocks.map(({ text }) => text))) return null
  return typeof content === 'string' && row.isMeta !== true && plainTyped(content)
}

const spanOf = (rows) => {
  let started = Infinity
  let ended = -Infinity
  for (const row of rows) {
    const at = Date.parse(row.timestamp)
    if (!Number.isFinite(at)) continue
    started = Math.min(started, at)
    ended = Math.max(ended, at)
  }
  return { started, ended }
}

const claudeFacts = ({ rows, session }) => {
  const owned = rows.filter((row) => !row.forkedFrom && (session.subagent || row.isSidechain !== true))
  return {
    ...spanOf(owned),
    transcriptRows: owned.length,
    models: claudeUsage(owned),
    outcomes: claudeOutcomes({ rows, owned }),
    turns: owned.filter((row) => row.type === 'user' && !row.isMeta && claudeOpening(row) !== null).length,
    copiedRows: new Set(rows.filter(({ forkedFrom, uuid }) => forkedFrom && typeof uuid === 'string').map(({ uuid }) => uuid)),
  }
}

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

// Rollouts can exceed V8's string limit. Split only the new chunk so a long line
// is scanned once, and let the decoder carry partial UTF-8 characters across reads.
function* transcriptLines(path) {
  const decoder = new StringDecoder('utf8')
  const buffer = Buffer.allocUnsafe(64 * 1024)
  const fd = openSync(path, 'r')
  try {
    let pending = ''
    for (let n = readSync(fd, buffer); n; n = readSync(fd, buffer)) {
      const lines = decoder.write(buffer.subarray(0, n)).split('\n')
      pending += lines[0]
      if (lines.length === 1) continue
      yield pending
      for (let i = 1; i < lines.length - 1; i++) yield lines[i]
      pending = lines.at(-1)
    }
    yield pending + decoder.end()
  } finally {
    closeSync(fd)
  }
}

// Preserve row indices and timestamps for date cuts. Codex repeats media in
// compactions and completion events. Only response items supply the result text, and a completed
// item leaves its tool call's outcome.
const trimCodexRow = (row) => {
  const payload = row.payload
  if (row.type === 'compacted' || (row.type === 'event_msg' && payload?.type === 'item_completed')) {
    if (payload) row.item = codexItem(payload)
    delete row.payload
  } else if (row.type === 'response_item' && (payload?.type === 'function_call_output' || payload?.type === 'custom_tool_call_output')) {
    payload.output = textOf(payload.output)
  }
}

const transcriptRows = (path, host) => {
  const rows = []
  let unread = 0
  for (const line of transcriptLines(path)) {
    if (!line.trim()) continue
    const row = parseLine(line)
    if (!isRecord(row)) unread++
    else if (host === 'codex') trimCodexRow(row)
    if (row !== undefined) rows.push(row)
  }
  return { rows, unread }
}

// Claude rows after deduplicating repeated row UUIDs. A repeat that differs from the row it
// repeats is dropped unread, so it counts as unread too.
const uniqueClaudeRows = (path) => {
  const { rows, unread } = transcriptRows(path, 'claude')
  const seen = new Map()
  let changed = 0
  const unique = rows.filter((row) => {
    const { uuid } = row
    if (typeof uuid !== 'string') return true
    if (seen.has(uuid)) {
      if (JSON.stringify(seen.get(uuid)) !== JSON.stringify(row)) changed += 1
      return false
    }
    seen.set(uuid, row)
    return true
  })
  return { rows: unique, unread: unread + changed }
}

/**
 * A tool call no share rule can place, so it restricts its session (`unreadable-call`): the
 * stand-in for a row or line the reader does not recognise, which may hold a call it cannot see.
 * Only the share rules read it; events and counts never do.
 */
const unreadableCall = (cwd) => ({ kind: 'tool', name: null, input: {}, cwd })

// The content blocks whose shape this reader knows: text-only blocks, any tool result, and any
// tool use with a string name. A plain string is text only.
const textBlocks = new Set(['text', 'thinking', 'redacted_thinking', 'image', 'document'])
const knownBlock = (block) => typeof block?.type === 'string'
  && (textBlocks.has(block.type) || /tool_result$/u.test(block.type) || (/tool_use$/u.test(block.type) && typeof block.name === 'string'))
const knownContent = (content) => typeof content === 'string' || (Array.isArray(content) && content.every(knownBlock))

// Whether the reader can see every tool call a row may hold. A user or assistant row must hold
// known content. A sidechain row is read only for its calls, so it must be such a row; other main
// rows hold host records, which carry no calls the session made.
const knownClaudeRow = ({ row, sidechain }) => {
  if (row.type === 'user' || row.type === 'assistant') return knownContent(row.message?.content)
  return !sidechain
}

// The calls of a row that only the share rules read: a stand-in for a row whose shape the reader
// does not know, and the tool calls of a known sidechain row, which is not one of the session's
// events.
const shareOnlyCalls = ({ row, sidechain, cwd }) => {
  if (!knownClaudeRow({ row, sidechain })) return [unreadableCall(cwd)]
  return sidechain ? claudeRowEvents(row).filter(({ kind }) => kind === 'tool').map((event) => ({ ...event, cwd })) : []
}

const fileStem = (path) => path.split(sep).at(-1).replace(/\.jsonl$/u, '')
const claudeSessionId = ({ sessionId, path, native }) => (native ? `${sessionId ?? ''}:${fileStem(path)}` : sessionId ?? fileStem(path))

/**
 * Normalizes one Claude transcript's rows, already deduplicated by row UUID.
 * plainOpening describes the first user message after any listed host openers.
 */
const claudeSession = ({ rows, unread, path, native }) => {
  const session = { host: 'claude', id: null, cwds: [], events: [], calls: [], subagent: native, plainOpening: null }
  if (unread > 0) session.calls.push(unreadableCall(null))
  for (const row of rows) {
    session.id ??= typeof row.sessionId === 'string' ? row.sessionId : null
    if (typeof row.cwd === 'string') session.cwds.push(row.cwd)
    const cwd = session.cwds.at(-1) ?? null
    const sidechain = row.isSidechain === true && !native
    session.calls.push(...shareOnlyCalls({ row, sidechain, cwd }))
    if (sidechain) continue
    if (row.type === 'user') session.plainOpening ??= claudeOpening(row)
    const events = claudeRowEvents(row).map((event) => ({ ...event, cwd }))
    // Every tool call, sidechains included, for the share rules (shareOf).
    session.calls.push(...events.filter(({ kind }) => kind === 'tool'))
    session.events.push(...events)
  }
  session.id = claudeSessionId({ sessionId: session.id, path, native })
  session.cwds = [...new Set(session.cwds)]
  session.facts = claudeFacts({ rows, session })
  return session
}

const parseArguments = (value) => {
  if (typeof value !== 'string') return value ?? {}
  try {
    return JSON.parse(value)
  } catch {
    return { command: value }
  }
}

// Codex names an MCP tool by its server's namespace and the bare tool name. T3 Code's server
// becomes the name Claude uses, so one list covers both hosts.
const codexToolName = ({ namespace, name }) => {
  if (!namespace) return name
  return /^mcp__t3[_-]code(?:_\w+)?$/u.test(namespace) ? `mcp__t3-code__${name}` : `${namespace}__${name}`
}

// One message is one event with its text parts joined, as reviews read it. A user message with
// several parts also keeps them in `parts`, which the session kind and hand-backs read one by one.
// It is typed only when every part is: a part with any other marker, such as an agent's header, a
// hand-back, a notice, or host text, makes the whole message `untyped`, as does a listed host
// opener. A part that is not text, such as an image, marks the message as pasted.
const codexMessageEvents = ({ payload, base }) => {
  const parts = Array.isArray(payload.content) ? payload.content : []
  const texts = parts.map((part) => part?.text).filter((value) => typeof value === 'string')
  const untyped = payload.role === 'user' && ((texts.length > 1 && texts.some((value) => userSource(value) !== 'typed')) || hostOpening(texts))
  const pasted = parts.some((part) => typeof part?.text !== 'string')
  const text = texts.join('\n')
  const marks = {
    ...(payload.phase === 'commentary' ? { commentary: true } : {}),
    ...(pasted ? { pasted: true } : {}),
    ...(payload.role === 'user' && texts.length > 1 ? { parts: texts } : {}),
    ...(untyped ? { untyped: true } : {}),
  }
  return text || pasted ? [{ ...base, kind: payload.role, text, ...marks }] : []
}

const codexPayloadEvents = ({ payload, id, at }) => {
  const base = { id, at }
  if (payload.type === 'message' && (payload.role === 'user' || payload.role === 'assistant')) return codexMessageEvents({ payload, base })
  // A developer or system message is host text the next reply can repeat.
  if (payload.type === 'message') return [{ ...base, kind: 'injected' }]
  if (payload.type === 'function_call') return [{ ...base, kind: 'tool', name: codexToolName(payload), input: parseArguments(payload.arguments), toolUseId: payload.call_id }]
  if (payload.type === 'custom_tool_call') return [{ ...base, kind: 'tool', name: payload.name, input: { command: String(payload.input ?? '') }, toolUseId: payload.call_id }]
  if (payload.type === 'function_call_output' || payload.type === 'custom_tool_call_output') return [{ ...base, kind: 'result', toolUseId: payload.call_id, text: textOf(payload.output) }]
  // Any other call, such as a web search or a kind this reader does not know, is an unknown tool.
  if (/(?:_call|_tool_use)$/u.test(String(payload.type))) return [{ ...base, kind: 'tool', name: payload.name ?? payload.type, input: {}, toolUseId: payload.call_id }]
  return []
}

// Whether a Codex user message is plainly typed: every part is text, typed on every line.
const plainCodexMessage = (payload) => Array.isArray(payload.content) && payload.content.length > 0
  && payload.content.every((part) => typeof part?.text === 'string' && plainTyped(part.text))

// A Codex user message in the opening check: null when every part is a listed host opener;
// otherwise whether it is plainly typed in every part.
const codexOpening = (payload) => {
  const parts = Array.isArray(payload.content) ? payload.content : []
  return parts.every((part) => typeof part?.text === 'string') && hostOpening(parts.map(({ text }) => text)) ? null : plainCodexMessage(payload)
}

// The Codex item kinds whose shape this reader knows: a message with a list of parts, its
// reasoning, the tool list and configuration Codex records, and any call or call output.
const codexItemKinds = new Set(['reasoning', 'additional_tools', 'configuration_update'])
const knownCodexItem = (payload) => typeof payload?.type === 'string'
  && (payload.type === 'message' ? Array.isArray(payload.content) : codexItemKinds.has(payload.type) || /(?:_call|_tool_use|_output)$/u.test(payload.type))

const codexMeta = (rows) => (rows[0]?.type === 'session_meta' ? rows[0].payload ?? {} : {})
const codexSessionId = ({ meta, path }) => (typeof meta.id === 'string' ? meta.id : fileStem(path))

/**
 * Normalizes one Codex rollout's rows. A subagent rollout carries an object source. `plainOpening`
 * says whether the first user message after any listed host openers is plainly typed in every part.
 */
const codexSession = ({ rows, unread, path }) => {
  const meta = codexMeta(rows)
  const session = { host: 'codex', id: null, cwds: [], events: [], subagent: typeof meta.source !== 'string', plainOpening: null }
  if (typeof meta.cwd === 'string') session.cwds.push(meta.cwd)
  const unknown = []
  let model
  rows.forEach((row, index) => {
    const payload = row.payload ?? {}
    if (row.type === 'turn_context' && typeof payload.cwd === 'string') session.cwds.push(payload.cwd)
    if (row.type === 'turn_context' && typeof payload.model === 'string') model = payload.model
    if (row.type !== 'response_item') return
    const cwd = session.cwds.at(-1) ?? null
    if (!knownCodexItem(row.payload)) unknown.push(unreadableCall(cwd))
    if (payload.type === 'message' && payload.role === 'user') session.plainOpening ??= codexOpening(payload)
    session.events.push(...codexPayloadEvents({ payload, id: `row:${index}`, at: row.timestamp ?? meta.timestamp }).map((event) => ({ ...event, cwd, ...(event.kind === 'tool' && { model }) })))
  })
  session.id = codexSessionId({ meta, path })
  session.cwds = [...new Set(session.cwds)]
  session.calls = [...session.events.filter(({ kind }) => kind === 'tool'), ...unknown, ...(unread > 0 ? [unreadableCall(null)] : [])]
  session.facts = {
    ...spanOf(rows),
    transcriptRows: rows.length,
    models: codexUsage(rows),
    outcomes: codexOutcomes({ rows, meta }),
    forked: Boolean(meta.forked_from_id),
    turns: rows.filter(({ type, payload }) => type === 'event_msg' && payload?.type === 'task_started').length,
  }
  const started = Date.parse(meta.timestamp)
  if (Number.isFinite(started)) {
    session.facts.started = started
    session.facts.ended = Math.max(started, session.facts.ended)
  }
  return session
}

// Messages a host or tool writes into the user role. The list follows the audit reader.
const hostText = /^(?:\[T3 Code: scheduled task|Continue where you left off|Context handoff|Reply with (?:exactly|the single)|Delegated task node:|This session is being continued|Update on pull request|\[assistant-quote|Field-guide:|Field Guide:|<task-notification>|<command-|<local-command|Caveat:|<environment_context>|# AGENTS\.md|<user_instructions>|<permissions|<turn_aborted>|<subagent|<user_shell_command>)/u
const scheduledPrompt = /^\[T3 Code: scheduled task/u
const delegateBrief = /^(?:Act as (?:the|a|an)\b|Role:\s)/u
const systemReminder = /<system-reminder>[\s\S]*?(?:<\/system-reminder>|$)/gu
// A reminder inside a typed prompt: the text leaves the prompt, but the next reply can repeat it.
const inlineReminder = /<system-reminder>/u

/** The text the user typed, without system reminders the host appended. */
const typedText = (text) => text.replace(systemReminder, '').trim()

/**
 * Whether raw text holds a marker: a system reminder, or a line that, read with the line after it,
 * starts host text, an agent's header, or a notice.
 */
const markedText = (text) => {
  const lines = text.split('\n')
  return inlineReminder.test(text) || lines.some((line, index) => line.trim() !== '' && userSource(`${line}\n${lines[index + 1] ?? ''}`) !== 'typed')
}

/** Whether raw user text is plainly typed: not empty, and with no marker (see markedText). */
const plainTyped = (text) => text.trim() !== '' && !markedText(text)

// The host messages that may come before the first typed message, each matched whole by its fixed
// shape. The text inside, `body`, may hold no marker, and its raw text is still read for child
// marks. Any other message before the first typed one keeps the session to counts only.
const hostOpenerShapes = [
  // Codex: the AGENTS.md files it loaded, for a folder or not.
  /^# AGENTS\.md instructions(?: for [^\n]+)?\n\n<INSTRUCTIONS>\n(?<body>[\s\S]*)\n<\/INSTRUCTIONS>$/u,
  // Codex: the working folder, shell, date, time zone, and file system.
  /^<environment_context>\n(?<body>[\s\S]*)\n<\/environment_context>$/u,
  // Codex: instructions from the user's config.
  /^<user_instructions>\n(?<body>[\s\S]*)\n<\/user_instructions>$/u,
  // Codex: its sandbox and approval rules.
  /^<permissions instructions>\n(?<body>[\s\S]*)\n<\/permissions instructions>$/u,
  // Claude Code: a slash command the user ran, its message and name in either order, then its arguments.
  /^(?:<command-message>[^<\n]*<\/command-message>\n<command-name>[^<\n]*<\/command-name>|<command-name>[^<\n]*<\/command-name>\n<command-message>[^<\n]*<\/command-message>)(?:\n<command-args>(?<body>[\s\S]*)<\/command-args>)?$/u,
  // Claude Code: the skill a slash command loaded.
  /^Base directory for this skill: [^\n]+\n(?<body>[\s\S]*)$/u,
]

const hostOpenerPart = (text) => {
  const match = hostOpenerShapes.map((shape) => shape.exec(text)).find(Boolean)
  return match !== undefined && !markedText(match.groups?.body ?? '')
}

/** Whether every part of a message is a listed host opener. */
const hostOpening = (texts) => texts.length > 0 && texts.every(hostOpenerPart)

// Prompts the user did not type. Each pattern matches the whole first line a host writes, so a
// typed prompt that only starts with the same words stays typed. Keep these lists short and here.
// A notice gets no prompt-matched guidance: T3 Code delegate completions, pull request watch
// notices, scheduled-task prompts, and server notices, and Claude agent hand-backs and task
// notifications.
const noticePatterns = [
  /^Delegated task node:\S+\n/u,
  /^Update on pull request #\d+ \(https?:\/\/\S+\) which T3 Code is watching for you:(?:\n|$)/u,
  /^Pull request #\d+ \(https?:\/\/\S+\) [^\n]*, so T3 Code stopped watching it\.(?:\n|$)/u,
  /^\[T3 Code: scheduled task "[^"\n]*" sent this prompt, not the user typing in this chat\.\](?:\n|$)/u,
  /^Note: the T3 server restarted, and this background work was cancelled before it finished\./u,
  /^Your turn ended while [^\n.]* (?:was|were) still running\./u,
  /^Another Claude session sent a message:\n<agent-message from="[^"\n]*">/u,
  /^\[SYSTEM NOTIFICATION - NOT USER INPUT\]\n/u,
  /^<task-notification>\n<task-id>/u,
]
// A message another agent sent through T3 Code, such as a delegate's brief, carries task content,
// so it is matched, but it is not the user's.
const agentPatterns = [
  // A child on another machine adds the environment it runs in.
  /^\[T3 Code: the agent in T3 thread "[^"\n]*"(?: on linked environment "[^"\n]*")? sent this message, not the user\.\](?:\n|$)/u,
  /^\[T3 Code: this message came through T3 Code's tools, not from the user typing in this chat\.\](?:\n|$)/u,
]

/** Classifies a prompt as `typed` by the user, sent by an `agent`, or a host `notice`. */
export const promptSource = (prompt) => {
  const text = prompt.trimStart()
  if (noticePatterns.some((pattern) => pattern.test(text))) return 'notice'
  return agentPatterns.some((pattern) => pattern.test(text)) ? 'agent' : 'typed'
}

/** Classifies a user-role message as `typed`, `agent`, `notice`, or `host`. */
export const userSource = (text) => {
  const trimmed = typedText(text)
  if (trimmed === '' || hostText.test(trimmed)) return 'host'
  return promptSource(trimmed)
}

/**
 * The session's opener: its first user text that is not host text, reading a message's parts one
 * by one, with the event that holds it, or null.
 */
const openerOf = (session) => {
  for (const event of session.events.filter(({ kind }) => kind === 'user')) {
    const text = (event.parts ?? [event.text]).find((part) => scheduledPrompt.test(typedText(part)) || userSource(part) !== 'host')
    if (text !== undefined) return { event, text }
  }
  return null
}

// A line that may start an agent's header, a hand-back, or a task notification.
const childLine = /^(?:\[T3 Code: (?:the agent|this message came)|Delegated task node:|<task-notification>)/gmu

// The event's text from a line with an agent's header or a hand-back, in any part and on any line,
// or undefined. A Claude meta row or text block is read from its raw text.
const agentPartOf = (event) => (event.raw ?? event.parts ?? [event.text]).map(typedText)
  .flatMap((part) => [...part.matchAll(childLine)].map(({ index }) => part.slice(index)))
  .find((part) => userSource(part) === 'agent' || agentHandback.test(part))

// The first part with an agent's header, a hand-back, or a task notification in any user-role
// event up to and including the first typed prompt, host-only events, Claude meta rows, and text
// blocks included, or undefined.
const childMarkOf = (session) => {
  for (const event of session.events.filter(({ kind, raw }) => kind === 'user' || raw)) {
    const part = agentPartOf(event)
    if (part !== undefined) return part
    if (isTypedPrompt(event)) return undefined
  }
  return undefined
}

/**
 * The session's kind, from its opener. A session with an agent's header, a hand-back, or a task
 * notification in any part of any message up to its first typed prompt is a child thread, read for
 * counts only.
 */
export const sessionKind = (session) => {
  if (session.subagent) return 'subagent'
  const opener = openerOf(session)
  if (opener === null) return 'empty'
  const text = typedText(opener.text)
  if (scheduledPrompt.test(text)) return 'scheduled'
  const agentPart = childMarkOf(session)
  // A T3 delegate child starts with the agent header, then its brief.
  if (agentPart !== undefined) return [agentPart.split('\n').slice(1).join('\n').trimStart(), text].some((brief) => delegateBrief.test(brief)) ? 'delegate' : 'agent-launched'
  if (userSource(text) === 'notice') return 'notice'
  return delegateBrief.test(text) ? 'delegate' : 'interactive'
}

const maxTurnChars = 1500
const pastedMarker = /\[File: pasted|\[Pasted text|<pasted_content|\[Image\b/u

export const eventIdFor = ({ host, sessionId, rowId, kind }) => `ev:${sha256Hex(`${host}\0${sessionId}\0${rowId}\0${kind}`).slice(0, 32)}`

/**
 * The typed prompts of a session, in order, each with the end of the assistant message before it.
 * `before` is empty when no reply came after the previous typed prompt. It is null unless, since
 * the previous typed prompt, the assistant used no tool or only file tools whose real paths stay
 * inside the session's own roots (see scopeFor), no other user-role message arrived, and the
 * previous prompt was not dropped and held no parts other than typed text and no system reminder. A prompt that holds a pasted marker or
 * is longer than maxTurnChars is dropped; a dropped prompt still counts as a typed prompt.
 */
export const typedPrompts = (session, scope = null) => {
  let before = ''
  let withheld = false
  // The calls since the last typed prompt whose results may reach the excerpt.
  const allowed = new Set()
  return session.events.flatMap((event) => {
    if (event.kind === 'assistant') before = event.text
    if (!isTypedPrompt(event)) {
      withheld ||= bringsOutsideText({ event, scope, allowed })
      return []
    }
    if (withheld) before = null
    const prompt = typedPrompt({ session, event, before })
    before = ''
    allowed.clear()
    withheld = prompt.dropped !== null || inlineReminder.test(event.text)
    return [prompt]
  })
}

/** A delegate's or subagent's result as it reaches the main thread. */
export const agentHandback = /^(?:<task-notification>|Delegated task node:)/u

const isTypedPrompt = (event) => event.kind === 'user' && !event.untyped && userSource(event.text) === 'typed'

// Whether an event other than a typed prompt may carry text from outside the session's own roots
// into the next assistant message: any other user-role message, any tool except a file tool whose
// paths all stay inside the roots, and any result that does not answer such a call made since the
// last typed prompt, such as a shell's output that arrives after a prompt typed while it ran.
// Records each allowed call in `allowed`.
const bringsOutsideText = ({ event, scope, allowed }) => {
  if (event.kind === 'user' || event.kind === 'injected') return true
  if (event.kind === 'result') return !allowed.has(event.toolUseId)
  if (event.kind !== 'tool') return false
  if (!scope?.insideFileTool(event)) return true
  // A call without an id has no result that can match it.
  if (typeof event.toolUseId === 'string') allowed.add(event.toolUseId)
  return false
}

const typedPrompt = ({ session, event, before }) => {
  const text = typedText(event.text)
  const dropped = event.pasted || pastedMarker.test(text) ? 'pasted' : text.length > maxTurnChars ? 'long' : null
  return { eventId: eventIdFor({ host: session.host, sessionId: session.id, rowId: event.id, kind: 'prompt' }), at: event.at, text, before, dropped }
}

// The input fields of a file tool that name a path.
const pathFields = ['file_path', 'path', 'notebook_path']
/** Whether path is a root or inside one. */
const insideAny = ({ path, roots }) => roots.some((root) => path === root || path.startsWith(root.endsWith(sep) ? root : `${root}${sep}`))

// Every path a patch names, including the new name of a moved file.
const patchPaths = (text) => [...text.matchAll(/^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+)$/gmu)].map((match) => match[1].trim())

// The only tools after which the excerpt can be kept: their paths say everything they read. A
// search is not one, since it reads every file under its path, links included.
const fileTools = new Set(['Read', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'apply_patch'])

// The paths a file tool names, as written.
const fileToolPaths = (event) => {
  const input = event.input ?? {}
  if (event.name === 'apply_patch') return patchPaths(String(input.input ?? input.command ?? ''))
  return pathFields.map((field) => input[field]).filter((value) => typeof value === 'string')
}

// The path the file system opens: each existing prefix has its symlinks resolved, so a `..` after
// a link climbs from the link's target. A relative path without a working directory is null.
const realPath = ({ path, cwd }) => {
  const expanded = expandHome(path)
  if (!isAbsolute(expanded) && !cwd) return null
  return (isAbsolute(expanded) ? expanded : `${cwd}${sep}${expanded}`).split(sep).filter(Boolean).reduce((dir, part) => {
    const next = part === '..' ? dirname(dir) : part === '.' ? dir : join(dir, part)
    try {
      return realpathSync(next)
    } catch {
      return next
    }
  }, sep)
}

/**
 * The scope of a session: whether a file tool stays inside the roots of the session's own kind.
 * Inside means the most specific source holding the real path is of that kind.
 */
export const scopeFor = ({ sources, source }) => {
  const realSources = sources.map((entry) => ({ ...entry, root: realPath({ path: entry.root, cwd: null }) }))
  const insideFileTool = (event) => {
    if (!fileTools.has(event.name)) return false
    const paths = fileToolPaths(event).map((path) => realPath({ path, cwd: event.cwd }))
    return paths.length > 0 && paths.every((path) => path !== null && sourceFor({ path, sources: realSources })?.work === source.work)
  }
  return { insideFileTool }
}

/** The source a path is in: the most specific root that holds it, on path boundaries, or null. */
export const sourceFor = ({ path, sources }) => sources.filter(({ root }) => insideAny({ path, roots: [root] }))
  .reduce((best, entry) => (best && best.root.length >= entry.root.length ? best : entry), null)

/** The configured source an absolute path is in once the path and every root have their symlinks resolved, or null. */
export const realSourceFor = ({ path, sources }) => {
  const real = realPath({ path, cwd: null })
  const realSources = sources.map((source) => ({ source, root: realPath({ path: source.root, cwd: null }) })).filter(({ root }) => root !== null)
  return real === null ? null : sourceFor({ path: real, sources: realSources })?.source ?? null
}

// Tools that read only the session's own task list, plan, or questions to the user: they bring no
// file or outside text into a session.
const localTools = new Set(['TodoWrite', 'ToolSearch', 'AskUserQuestion', 'EnterPlanMode', 'ExitPlanMode', 'update_plan'])
const pathSearchTools = new Set(['Glob', 'Grep'])

// Where a path is, for the share rules: null inside a source that shares text, `work-path` or
// `unshared-path` inside another source, `uncertain-path` when it cannot be placed, and `wire-key`
// for the wire key, which no session the share rules count as personal may touch.
const pathReason = ({ path, cwd, sources, keyFile }) => {
  const real = realPath({ path, cwd })
  if (real !== null && real === keyFile) return 'wire-key'
  const source = real === null ? null : sourceFor({ path: real, sources })
  if (!source) return 'uncertain-path'
  if (source.shareText) return null
  return source.work ? 'work-path' : 'unshared-path'
}

const dirReason = ({ dir, sources }) => {
  const real = realPath({ path: dir, cwd: null })
  const source = real === null ? null : sourceFor({ path: real, sources })
  if (!source) return 'no-source'
  return source.shareText ? null : 'unshared-dir'
}

// The string values of a tool input, nested ones included.
const inputStrings = (value) => {
  if (typeof value === 'string') return [value]
  return value !== null && typeof value === 'object' ? Object.values(value).flatMap(inputStrings) : []
}

// Shell text without quotes and with the home folder, written as ~, $HOME, or ${HOME}, expanded.
const expandShellHome = (text) => text.replace(/["']/gu, '').replace(/(?<![\w$])(?:\$\{HOME\}|\$HOME(?!\w)|~(?=\/|\s|$))/gu, () => homedir())

// A shell call names a work root when a string in its input, read as shell text, holds the root as
// configured or as resolved, on path boundaries: `~/work/x` names `~/work`, `~/workshop` does not.
const namesWorkRoot = ({ input, workRoots }) => {
  const texts = inputStrings(input).map(expandShellHome)
  return workRoots.some((root) => {
    const pattern = new RegExp(`(?<![\\w.-])${escapeRegExp(root)}(?![\\w.-])`, 'u')
    return texts.some((text) => pattern.test(text))
  })
}

// The reasons one tool call keeps a session from sharing text, under the strict and the relaxed
// shell rule. Only two kinds of call can leave a session personal: a file tool whose every path
// is inside a source that shares text, and a local tool. Everything else restricts it: a call this
// reader cannot name, Glob or Grep (`search`), whose patterns and links can reach any folder, a
// shell call (strict rule), and any other tool, which may bring outside text.
const callReasons = ({ call, sources, workRoots, keyFile }) => {
  if (typeof call.name !== 'string') return { strict: ['unreadable-call'], relaxed: ['unreadable-call'] }
  const event = unwrapToolCall(call)
  if (fileTools.has(event.name)) {
    const paths = fileToolPaths(event)
    const reasons = paths.length === 0 ? ['uncertain-path'] : paths.map((path) => pathReason({ path, cwd: event.cwd, sources, keyFile }))
    return { strict: reasons, relaxed: reasons }
  }
  if (pathSearchTools.has(event.name)) return { strict: ['search'], relaxed: ['search'] }
  if (toolClass(event.name) === 'shell') return { strict: ['shell'], relaxed: namesWorkRoot({ input: event.input, workRoots }) ? ['shell'] : [] }
  const reasons = localTools.has(event.name) ? [] : ['tool']
  return { strict: reasons, relaxed: reasons }
}

// The sources with their roots resolved. Sources that resolve to one folder, such as a link and
// its target, become one source that shares text only when each does and is work when any is.
const shareSources = (sources) => {
  const byRoot = new Map()
  for (const source of sources) {
    const root = realPath({ path: source.root, cwd: null })
    if (root === null) continue
    const seen = byRoot.get(root)
    byRoot.set(root, seen ? { ...seen, work: Boolean(seen.work || source.work), shareText: Boolean(seen.shareText && source.shareText) } : { ...source, root })
  }
  return [...byRoot.values()]
}

/**
 * Whether the share rules would let a session share its typed text, under the strict shell rule
 * and the relaxed one, as the reasons they would not: an empty list means personal. This is a
 * measurement for `read --print`; no text leaves the machine. A session is personal only when
 * every directory it worked in and every path a file tool named, in every transcript row,
 * sidechains included, is inside a source that sets `shareText`, no tool touched the wire key at
 * `keyFile`, and every other call is a local tool (see callReasons). Under the strict rule any
 * shell call restricts it; under the relaxed rule only one that names a work root does.
 */
export const shareOf = ({ session, sources, keyFile }) => {
  const realSources = shareSources(sources)
  const realKey = realPath({ path: keyFile, cwd: null })
  const workRoots = [...new Set(sources.filter(({ work }) => work).flatMap(({ root }) => [expandHome(root).replace(/(?<=.)\/+$/u, ''), realPath({ path: root, cwd: null })]).filter(Boolean))]
  const dirs = session.cwds.length === 0 ? ['no-source'] : session.cwds.map((dir) => dirReason({ dir, sources: realSources }))
  const calls = session.calls.map((call) => callReasons({ call, sources: realSources, workRoots, keyFile: realKey }))
  const reasons = (rule) => [...new Set([...dirs, ...calls.flatMap((call) => call[rule])].filter(Boolean))].sort()
  return { strict: reasons('strict'), relaxed: reasons('relaxed') }
}

// T3 child threads: what the user types there is counted, never sent. An agent's message there
// carries the T3 header, so typed text can be told apart; a native subagent cannot.
export const childKinds = new Set(['delegate', 'agent-launched'])

/**
 * Applies the session rules: an interactive main thread whose first user message is plainly typed
 * (see plainTyped) and whose first working directory is inside a source, both with symlinks
 * resolved. Returns the configured source and either `eligible: true` or the reason it fails: its
 * kind, `opening`, or `outside-sources`. What the session did later is judged per
 * event by its scope (scopeFor).
 */
export const eligibility = ({ session, kind, sources }) => {
  if (kind !== 'interactive') return { eligible: false, reason: kind, source: null }
  if (session.plainOpening !== true) return { eligible: false, reason: 'opening', source: null }
  const source = session.cwds[0] ? realSourceFor({ path: session.cwds[0], sources }) : null
  return source ? { eligible: true, reason: null, source } : { eligible: false, reason: 'outside-sources', source: null }
}

const sessionHash = (sessionId) => sha256Hex(sessionId)

// In a child thread, an opener that is a brief is never a prompt, even when it reads as typed.
const childPrompts = ({ session, prompts }) => {
  const opener = openerOf(session)
  // Only a real brief leaves the prompts; a typed turn after a hand-back stays.
  const brief = opener && delegateBrief.test(typedText(opener.text)) ? opener.event : null
  const briefId = brief ? eventIdFor({ host: session.host, sessionId: session.id, rowId: brief.id, kind: 'prompt' }) : null
  return prompts.filter(({ eventId }) => eventId !== briefId)
}

const shellTools = new Set(['Bash', 'exec_command', 'write_stdin', 'shell_call'])
const searchTools = new Set(['Glob', 'Grep', 'WebFetch', 'WebSearch', 'web_search_call'])
const delegateTools = new Set(['Agent', 'Task', 'SendMessage', 'TaskStop', 'spawn_agent', 'send_message', 'followup_task', 'send_input', 'close_agent', 'resume_agent', 'interrupt_agent', 'list_agents', 'wait_agent'])
const toolClass = (name) => {
  if (fileTools.has(name)) return 'file'
  if (shellTools.has(name)) return 'shell'
  if (searchTools.has(name)) return 'search'
  if (delegateTools.has(name) || /^mcp__t3-code__(?:delegate_task|t3_thread_send|task_cancel)$/u.test(name)) return 'delegation'
  return /^(?:mcp__|[^_]+__)/u.test(name) ? 'connector' : 'other'
}

const sessionTools = (events) => {
  const seen = new Set()
  return events.flatMap((event) => {
    if (event.kind !== 'tool') return []
    const id = event.toolUseId
    if (id && seen.has(id)) return []
    if (id) seen.add(id)
    return [toolClass(unwrapToolCall(event).name)]
  })
}

// The final line of the reply, excluding blockquotes, fenced examples and progress updates.
const readyFooter = (event) => {
  if (event.kind !== 'assistant' || event.commentary || typeof event.text !== 'string') return false
  const text = event.text.trimEnd()
  const line = text.slice(text.lastIndexOf('\n') + 1).replaceAll('**', '')
  return /^Ready to close:[ \t]+Yes\.?$/iu.test(line)
}

const hostNotice = /^(?:Delegated task finished\. Read the result with task_status |Background command completed \(exit \d+\): )/u

const firstHandoff = (events) => {
  let prompts = 0
  let firstAt
  for (const event of events) {
    if (isTypedPrompt(event) && !hostNotice.test(event.text.trimStart())) {
      if (!prompts) firstAt = event.at
      prompts++
    }
    if (readyFooter(event)) return prompts ? { prompts, firstAt } : null
  }
  return null
}

const factsOf = ({ session, kind, prompts }) => {
  const { copiedRows, forked, ...facts } = session.facts
  // A fork still has its original opener for classification and delegate churn. The new usage,
  // typed prompts and tools belong to the session that starts after the copied rows.
  const owned = copiedRows?.size ? { ...session, events: session.events.filter(({ id }) => !copiedRows.has(id)) } : session
  const ownedKind = owned === session ? kind : sessionKind(owned)
  const ownedPrompts = owned === session ? prompts : sessionPrompts({ session: owned, scope: null, kind: ownedKind })
  return {
    ...facts,
    wallMinutes: Number.isFinite(facts.started) ? Math.round((facts.ended - facts.started) / 60000) : 0,
    kind: ownedKind,
    // A Codex fork has no reliable boundary between inherited prompts and its own.
    handoff: ownedKind === 'interactive' && !forked ? firstHandoff(owned.events) : null,
    typedPrompts: ownedKind === 'subagent' ? 0 : ownedPrompts.length,
    tools: sessionTools(owned.events),
  }
}

const sessionPrompts = ({ session, scope, kind }) => {
  const prompts = typedPrompts(session, scope)
  return childKinds.has(kind) ? childPrompts({ session, prompts }) : prompts
}

/**
 * The hashes of the sessions a transcript that readSession could not read may be a copy of: each
 * session ID its rows name, or the one the reader falls back to when they name none. Throws when
 * the file cannot be read.
 */
export const transcriptSessionHashes = ({ host, path, native = false }) => {
  const { rows } = transcriptRows(path, host)
  if (host === 'codex') {
    const named = rows.filter((row) => row?.type === 'session_meta' && typeof row.payload?.id === 'string').map((row) => row.payload.id)
    return [...new Set([codexSessionId({ meta: codexMeta(rows), path }), ...named])].map(sessionHash)
  }
  const named = [...new Set(rows.map((row) => row?.sessionId).filter((id) => typeof id === 'string'))]
  return (named.length > 0 ? named : [null]).map((sessionId) => sessionHash(claudeSessionId({ sessionId, path, native })))
}

const digestOf = ({ transcript, count, sources }) => {
  const { host, path, native, unread } = transcript
  const rows = transcript.rows.slice(0, count)
  const session = host === 'claude' ? claudeSession({ rows, unread, path, native }) : codexSession({ rows, unread, path })
  const kind = sessionKind(session)
  const decision = eligibility({ session, kind, sources })
  const scope = decision.eligible ? scopeFor({ sources, source: decision.source }) : null
  const prompts = sessionPrompts({ session, scope, kind })
  const facts = factsOf({ session, kind, prompts })
  return { ...session, kind, hash: sessionHash(session.id), ...decision, prompts, facts }
}

// A row's time is the latest timestamp at or before it in file order; rows before the first
// timestamp take that one. Each row's timestamp is set to its time, so a row written late with an
// older timestamp counts when it was written, and a cut at any time is a prefix of the file.
const withRowTimes = (rows) => {
  let latest = rows.find((row) => isRecord(row) && Number.isFinite(Date.parse(row.timestamp)))?.timestamp
  for (const row of rows) {
    if (!isRecord(row) || latest === undefined) continue
    if (Date.parse(row.timestamp) > Date.parse(latest)) latest = row.timestamp
    else row.timestamp = latest
  }
  return rows
}

/**
 * Parses one transcript once, so readSession can read it as of several dates without reading the
 * file again. Pass the same sources to every read of one transcript: digests are kept by cut.
 */
export const openTranscript = ({ host, path, native = false }) => {
  const { rows, unread } = host === 'claude' ? uniqueClaudeRows(path) : transcriptRows(path, host)
  return { host, path, native, rows: withRowTimes(rows), unread, digests: new Map() }
}

// The number of rows before `ms`. A line that is not an object has no time and never ends the
// cut; a file with no timestamp has no row before any time.
const rowsBefore = ({ rows }, ms) => {
  const index = rows.findIndex((row) => isRecord(row) && !(Date.parse(row.timestamp) < ms))
  return index === -1 ? rows.length : index
}

const localDayBounds = (date) => {
  const [year, month, day] = date.split('-').map(Number)
  return { start: new Date(year, month - 1, day).getTime(), end: new Date(year, month - 1, day + 1).getTime() }
}

// Each count as of the date's end minus the same count as of its start, so a session's dates sum
// to its whole facts. A prefix only adds rows, so no count falls; the floor keeps a count valid
// if a host ever reports a lower cumulative count.
const since = (after, before = 0) => Math.max(0, after - before)
const toolsSince = ({ after, before }) => {
  const left = [...after]
  for (const name of before) {
    const index = left.indexOf(name)
    if (index !== -1) left.splice(index, 1)
  }
  return left
}

const dayFacts = ({ after, before }) => ({
  ...after,
  transcriptRows: since(after.transcriptRows, before?.transcriptRows),
  turns: since(after.turns, before?.turns),
  typedPrompts: since(after.typedPrompts, before?.typedPrompts),
  handoff: before?.handoff ? null : after.handoff,
  wallMinutes: since(after.wallMinutes, before?.wallMinutes),
  tools: toolsSince({ after: after.tools, before: before?.tools ?? [] }),
  models: usageSince({ after: after.models, before: before?.models ?? [] }),
  // An outcome depends only on earlier rows, so a later cut only adds to the list.
  outcomes: after.outcomes.slice(before?.outcomes.length ?? 0),
  earlierOutcomes: before?.outcomes ?? [],
})

/**
 * Reads one transcript into a session digest: kind, eligibility, and typed prompts. With `date`
 * (YYYY-MM-DD), it reads only the rows written by the end of that local date, so later rows never
 * change it, and its facts count that date's rows only (see dayFacts). It returns null when no row
 * was written by then, or, with `activeSince` (YYYY-MM-DD), when its last row by then is older than
 * that date, so whether a file counts for the date never depends on when it was last modified.
 * `transcript`, from openTranscript, replaces host, path, and native.
 */
export const readSession = ({ host, path, sources, native = false, date = null, activeSince = null, transcript = openTranscript({ host, path, native }) }) => {
  const at = (count) => {
    if (!transcript.digests.has(count)) transcript.digests.set(count, digestOf({ transcript, count, sources }))
    return transcript.digests.get(count)
  }
  if (date === null) return at(transcript.rows.length)
  const { start, end } = localDayBounds(date)
  const [first, last] = [rowsBefore(transcript, start), rowsBefore(transcript, end)]
  if (last === 0) return null
  const lastTime = Date.parse(transcript.rows.slice(0, last).findLast(isRecord)?.timestamp)
  if (activeSince !== null && !(lastTime >= localDayBounds(activeSince).start)) return null
  const after = at(last)
  return { ...after, facts: dayFacts({ after: after.facts, before: first > 0 ? at(first).facts : null }) }
}
