// Reads Claude and Codex transcripts for the nightly job and decides, per session, whether any of
// its text may enter a model payload. Everything here is read-only and stays in memory; callers
// persist only counts and scrubbed fields.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { promptSource } from './field-guide.mjs'
import { sha256Hex } from './dream-text.mjs'

export const claudeRoot = () => process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')
export const codexRoot = () => process.env.CODEX_HOME || join(homedir(), '.codex')

export const expandHome = (path) => {
  if (path === '~' || path === '$HOME') return homedir()
  const prefix = ['~/', '$HOME/', '${HOME}/'].find((start) => path.startsWith(start))
  return prefix ? join(homedir(), path.slice(prefix.length)) : path
}

const walkJsonl = ({ dir, minMtimeMs, skipDir = () => false }) => {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return skipDir(entry.name) ? [] : walkJsonl({ dir: path, minMtimeMs, skipDir })
    return entry.isFile() && entry.name.endsWith('.jsonl') && statSync(path).mtimeMs >= minMtimeMs ? [path] : []
  })
}

/** Lists main-thread transcript files changed since minMtimeMs. Claude subagent files are left out. */
export const transcriptFiles = ({ minMtimeMs }) => [
  ...walkJsonl({ dir: join(claudeRoot(), 'projects'), minMtimeMs, skipDir: (name) => name === 'subagents' }).map((path) => ({ host: 'claude', path })),
  ...walkJsonl({ dir: join(codexRoot(), 'sessions'), minMtimeMs }).map((path) => ({ host: 'codex', path })),
]

/** Parses JSONL text; a line cut short by a writer that was still appending is skipped. */
export const parseJsonLines = (text) => text.split('\n').flatMap((line) => {
  if (!line.trim()) return []
  try {
    return [JSON.parse(line)]
  } catch {
    return []
  }
})

const textOf = (content) => {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.map((part) => (typeof part?.text === 'string' ? part.text : '')).filter(Boolean).join('\n')
}

const claudeBlockRows = ({ row, block }) => {
  const base = { id: row.uuid, at: row.timestamp }
  if (block.type === 'text' && row.type === 'assistant') return [{ ...base, kind: 'assistant', text: block.text }]
  if (block.type === 'tool_use' || block.type === 'server_tool_use') return [{ ...base, kind: 'tool', name: block.name, input: block.input ?? {}, toolUseId: block.id }]
  if (block.type === 'tool_result') return [{ ...base, kind: 'result', toolUseId: block.tool_use_id, text: textOf(block.content) }]
  return []
}

const claudeRowEvents = (row) => {
  const content = row.message?.content
  if (row.type === 'user' && typeof content === 'string') return row.isMeta ? [] : [{ id: row.uuid, at: row.timestamp, kind: 'user', text: content }]
  if ((row.type === 'user' || row.type === 'assistant') && Array.isArray(content)) return content.flatMap((block) => claudeBlockRows({ row, block }))
  return []
}

/** Normalizes one Claude transcript. Rows repeated by side-chat copies are read once, by uuid. */
const readClaudeSession = (path) => {
  const rows = parseJsonLines(readFileSync(path, 'utf8'))
  const seen = new Set()
  const session = { host: 'claude', id: null, cwds: [], events: [], subagent: false }
  for (const row of rows) {
    if (typeof row.uuid === 'string') {
      if (seen.has(row.uuid)) continue
      seen.add(row.uuid)
    }
    session.id ??= typeof row.sessionId === 'string' ? row.sessionId : null
    if (typeof row.cwd === 'string') session.cwds.push(row.cwd)
    if (row.isSidechain === true) continue
    session.events.push(...claudeRowEvents(row))
  }
  session.id ??= path.split(sep).at(-1).replace(/\.jsonl$/u, '')
  session.cwds = [...new Set(session.cwds)]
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

const codexPayloadEvents = ({ payload, id, at }) => {
  const base = { id, at }
  if (payload.type === 'message' && (payload.role === 'user' || payload.role === 'assistant')) {
    return (Array.isArray(payload.content) ? payload.content : []).map((part) => part?.text).filter((text) => typeof text === 'string')
      .map((text) => ({ ...base, kind: payload.role, text }))
  }
  if (payload.type === 'function_call') return [{ ...base, kind: 'tool', name: codexToolName(payload), input: parseArguments(payload.arguments), toolUseId: payload.call_id }]
  if (payload.type === 'custom_tool_call') return [{ ...base, kind: 'tool', name: payload.name, input: { command: String(payload.input ?? '') }, toolUseId: payload.call_id }]
  if (payload.type === 'web_search_call') return [{ ...base, kind: 'tool', name: 'web_search', input: {} }]
  if (payload.type === 'function_call_output' || payload.type === 'custom_tool_call_output') return [{ ...base, kind: 'result', toolUseId: payload.call_id, text: textOf(payload.output) }]
  return []
}

/** Normalizes one Codex rollout. A subagent rollout carries an object source. */
const readCodexSession = (path) => {
  const rows = parseJsonLines(readFileSync(path, 'utf8'))
  const meta = rows[0]?.type === 'session_meta' ? rows[0].payload ?? {} : {}
  const session = { host: 'codex', id: typeof meta.id === 'string' ? meta.id : null, cwds: [], events: [], subagent: typeof meta.source !== 'string' }
  if (typeof meta.cwd === 'string') session.cwds.push(meta.cwd)
  rows.forEach((row, index) => {
    const payload = row.payload ?? {}
    if (row.type === 'turn_context' && typeof payload.cwd === 'string') session.cwds.push(payload.cwd)
    if (row.type === 'response_item') session.events.push(...codexPayloadEvents({ payload, id: `row:${index}`, at: row.timestamp ?? meta.timestamp }))
  })
  session.id ??= path.split(sep).at(-1).replace(/\.jsonl$/u, '')
  session.cwds = [...new Set(session.cwds)]
  return session
}

// Messages a host or tool writes into the user role. The list follows the audit reader.
const hostText = /^(?:\[T3 Code: scheduled task|Continue where you left off|Context handoff|Reply with (?:exactly|the single)|Delegated task node:|This session is being continued|Update on pull request|\[assistant-quote|Field-guide:|Field Guide:|<task-notification>|<command-|<local-command|Caveat:|<environment_context>|# AGENTS\.md|<user_instructions>|<permissions|<turn_aborted>|<subagent|<user_shell_command>)/u
const scheduledPrompt = /^\[T3 Code: scheduled task/u
const delegateBrief = /^(?:Act as (?:the|a|an)\b|Role:\s)/u
const systemReminder = /<system-reminder>[\s\S]*?(?:<\/system-reminder>|$)/gu

/** The text the user typed, without system reminders the host appended. */
const typedText = (text) => text.replace(systemReminder, '').trim()

/** Classifies a user-role message as `typed`, `agent`, `notice`, or `host`. */
export const userSource = (text) => {
  const trimmed = typedText(text)
  if (trimmed === '' || hostText.test(trimmed)) return 'host'
  return promptSource(trimmed)
}

/** The session's kind, from its first message that is not host text. */
export const sessionKind = (session) => {
  if (session.subagent) return 'subagent'
  const first = session.events.find((event) => event.kind === 'user' && (scheduledPrompt.test(typedText(event.text)) || userSource(event.text) !== 'host'))
  if (!first) return 'empty'
  const text = typedText(first.text)
  if (scheduledPrompt.test(text)) return 'scheduled'
  const source = userSource(text)
  // A T3 delegate child starts with the agent header, then its brief.
  if (source === 'agent') return delegateBrief.test(text.split('\n').slice(1).join('\n').trimStart()) ? 'delegate' : 'agent-launched'
  if (source === 'notice') return 'notice'
  return delegateBrief.test(text) ? 'delegate' : 'interactive'
}

const maxTurnChars = 1500
const pastedMarker = /\[File: pasted|\[Pasted text|<pasted_content|\[Image\b/u

export const eventIdFor = ({ host, sessionId, rowId, kind }) => `ev:${sha256Hex(`${host}\0${sessionId}\0${rowId}\0${kind}`).slice(0, 32)}`

/**
 * The typed prompts of a session, in order, each with the end of the assistant message before it.
 * `before` is null when the turn that wrote that message called a tool that brings in outside
 * text, since the message may repeat it. A prompt that holds a pasted marker or is longer than
 * maxTurnChars is marked dropped; it still counts as a typed prompt.
 */
export const typedPrompts = (session) => {
  let before = ''
  let turnReadOutside = false
  return session.events.flatMap((event) => {
    turnReadOutside ||= readsOutside(event)
    if (event.kind === 'assistant') before = turnReadOutside ? null : event.text
    if (!isTypedPrompt(event)) return []
    turnReadOutside = false
    return [typedPrompt({ session, event, before })]
  })
}

/** A delegate's or subagent's result as it reaches the main thread. */
export const agentHandback = /^(?:<task-notification>|Delegated task node:)/u

const readsOutside = (event) => (event.kind === 'tool' && bringsOutsideText(String(event.name)))
  || (event.kind === 'user' && agentHandback.test(event.text.trim()))

const isTypedPrompt = (event) => event.kind === 'user' && userSource(event.text) === 'typed'

const typedPrompt = ({ session, event, before }) => {
  const text = typedText(event.text)
  const dropped = pastedMarker.test(text) ? 'pasted' : text.length > maxTurnChars ? 'long' : null
  return { eventId: eventIdFor({ host: session.host, sessionId: session.id, rowId: event.id, kind: 'prompt' }), at: event.at, text, before, dropped }
}

// Tools that touch only the local machine. Each lists the input fields that name a path; every
// other string field except written content is scanned for path-like words.
const pathFields = ['file_path', 'path', 'notebook_path', 'workdir', 'cwd']
const contentFields = new Set(['content', 'old_string', 'new_string', 'edits', 'new_source', 'description'])
const localTools = new Set([
  'Read', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'Glob', 'Grep', 'LS', 'Bash', 'BashOutput', 'KillShell', 'Monitor',
  'TodoWrite', 'Task', 'Agent', 'SendMessage', 'ListAgents', 'TaskStop', 'ToolSearch', 'Skill', 'AskUserQuestion',
  'EnterPlanMode', 'ExitPlanMode', 'advisor', 'ScheduleWakeup', 'PushNotification',
  'exec', 'exec_command', 'shell', 'local_shell', 'apply_patch', 'update_plan', 'write_stdin', 'spawn_agent', 'send_input', 'wait', 'close_agent',
])
// T3 Code's own tools count as local. The ones below return text from another thread, GitHub, CI,
// another machine, or another agent, so the assistant message after them is never sent. A
// subagent's result is outside text too: its transcript is never read, so nothing checked where
// it read.
const t3Tool = /^mcp__t3-code__/u
const outsideTextTools = new Set([
  ...['t3_thread_read', 't3_thread_search', 't3_thread_wait', 't3_thread_send', 'pull_request_read', 'ci_logs', 't3_environment_read', 't3_project_list',
    'delegate_task', 'task_status'].map((name) => `mcp__t3-code__${name}`),
  'Agent', 'Task', 'wait',
])
const webTools = new Set(['WebFetch', 'WebSearch', 'web_search', 'web_fetch'])

/** `local`, `connector` (a web tool or any MCP tool other than T3 Code's), or `unknown`. */
export const toolKind = (name) => {
  if (localTools.has(name) || t3Tool.test(name)) return 'local'
  if (webTools.has(name) || /^mcp(?:__|\.)/u.test(name) || name.startsWith('mcp_')) return 'connector'
  return 'unknown'
}

const bringsOutsideText = (name) => outsideTextTools.has(name) || toolKind(name) === 'connector'

// Binaries and device files that carry no private content.
const neutralPaths = ['/dev/null', '/dev/stdout', '/dev/stderr', '/dev/stdin', '/dev/tty']
const neutralPrefixes = ['/usr/bin/', '/bin/', '/usr/local/bin/', '/opt/homebrew/bin/', '/usr/sbin/', '/sbin/']
const isNeutral = (path) => neutralPaths.includes(path) || neutralPrefixes.some((prefix) => path.startsWith(prefix))

/** Whether path is a root or inside one. */
const insideAny = ({ path, roots }) => roots.some((root) => path === root || path.startsWith(root.endsWith(sep) ? root : `${root}${sep}`))

// A word names a path when it starts at the file system root, at home, or climbs with `..`. A
// variable other than HOME at the start cannot be resolved, so it fails closed.
const pathWord = (word) => /^(?:~|\$\{?HOME\}?)?\/(?!\/)/u.test(word) || /^\$\{?\w+\}?\//u.test(word) || /(?:^|\/)\.\.(?:\/|$)/u.test(word)

/** The path-like words of a command or brief, as written. */
export const pathWords = (text) => text.split(/[\s;|&<>()`'"=,]+/u).filter((word) => word && pathWord(word))

const resolveWord = ({ word, cwd }) => {
  if (/^\$\{?(?!HOME\b)\w+\}?\//u.test(word)) return null
  return resolve(cwd, expandHome(word))
}

const outsideWords = ({ text, cwd, roots }) => pathWords(text).some((word) => {
  const path = resolveWord({ word, cwd })
  return path === null || (!isNeutral(path) && !insideAny({ path, roots }))
})

const patchPaths = (text) => [...text.matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gmu)].map((match) => match[1].trim())

const stringsOf = (value, key = '') => {
  if (contentFields.has(key)) return []
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.flatMap((item) => stringsOf(item))
  if (value !== null && typeof value === 'object') return Object.entries(value).flatMap(([name, child]) => stringsOf(child, name))
  return []
}

/** Whether a local tool call read, wrote, or moved outside roots, as far as its input shows. */
const toolLeavesRoots = ({ tool, cwd, roots }) => {
  const input = tool.input ?? {}
  const fields = pathFields.map((field) => input[field]).filter((value) => typeof value === 'string')
  const patch = tool.name === 'apply_patch' ? patchPaths(String(input.input ?? input.command ?? '')) : []
  const named = [...fields, ...patch].map((path) => resolve(cwd, expandHome(path)))
  if (named.some((path) => !isNeutral(path) && !insideAny({ path, roots }))) return true
  const texts = tool.name === 'apply_patch' ? [] : stringsOf(input).filter((text) => !fields.includes(text))
  return texts.some((text) => outsideWords({ text, cwd, roots }))
}

const sourceFor = ({ cwd, sources }) => sources.find(({ root }) => insideAny({ path: cwd, roots: [root] })) ?? null

/**
 * Applies the four eligibility rules to a session. Returns the matching source and either
 * `eligible: true` or the first reason it fails: its kind, `outside-sources`, `connector`,
 * `unknown-tool`, or `outside-roots`. A session may stay within every source of its own kind
 * (work or personal); touching a root of the other kind or none excludes it whole.
 */
export const eligibility = ({ session, kind, sources }) => {
  if (kind !== 'interactive') return { eligible: false, reason: kind, source: null }
  const source = session.cwds[0] ? sourceFor({ cwd: session.cwds[0], sources }) : null
  if (!source) return { eligible: false, reason: 'outside-sources', source: null }
  const roots = sources.filter(({ work }) => work === source.work).map(({ root }) => root)
  const tools = session.events.filter((event) => event.kind === 'tool')
  const kinds = tools.map(({ name }) => toolKind(String(name)))
  if (kinds.includes('connector')) return { eligible: false, reason: 'connector', source }
  if (kinds.includes('unknown')) return { eligible: false, reason: 'unknown-tool', source }
  const cwd = session.cwds[0]
  const leaves = session.cwds.some((dir) => !insideAny({ path: dir, roots }))
    || tools.some((tool) => toolLeavesRoots({ tool, cwd, roots }))
  return leaves ? { eligible: false, reason: 'outside-roots', source } : { eligible: true, reason: null, source }
}

const sessionHash = (sessionId) => sha256Hex(sessionId)

/** Reads one transcript into a session digest: kind, eligibility, and typed prompts. */
export const readSession = ({ host, path, sources }) => {
  const session = host === 'claude' ? readClaudeSession(path) : readCodexSession(path)
  const kind = sessionKind(session)
  return { ...session, kind, hash: sessionHash(session.id), ...eligibility({ session, kind, sources }), prompts: typedPrompts(session) }
}
