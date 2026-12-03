// Reads Claude and Codex transcripts for the nightly job and decides, per session, whether any of
// its text may enter a model payload. Everything here is read-only and stays in memory; callers
// persist only counts and scrubbed fields.
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { originOf, promptSource } from './field-guide.mjs'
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
  // Any tool block, including kinds this reader does not know, such as `mcp_tool_use`.
  if (/tool_use$/u.test(String(block.type))) return [{ ...base, kind: 'tool', name: block.name ?? block.type, input: block.input ?? {}, toolUseId: block.id }]
  if (block.type === 'tool_result') return [{ ...base, kind: 'result', toolUseId: block.tool_use_id, text: textOf(block.content) }]
  // Other blocks in a user row, such as text or an image, come from the host or a paste.
  if (row.type === 'user') return [{ ...base, kind: 'injected' }]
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
    session.events.push(...claudeRowEvents(row).map((event) => ({ ...event, cwd: session.cwds.at(-1) ?? null })))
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

// One message is one event: its text parts joined. A part that is not text, such as an image,
// marks the message as pasted.
const codexMessageEvents = ({ payload, base }) => {
  const parts = Array.isArray(payload.content) ? payload.content : []
  const text = parts.map((part) => part?.text).filter((value) => typeof value === 'string').join('\n')
  const pasted = parts.some((part) => typeof part?.text !== 'string')
  return text || pasted ? [{ ...base, kind: payload.role, text, ...(pasted ? { pasted: true } : {}) }] : []
}

const codexPayloadEvents = ({ payload, id, at }) => {
  const base = { id, at }
  if (payload.type === 'message' && (payload.role === 'user' || payload.role === 'assistant')) return codexMessageEvents({ payload, base })
  if (payload.type === 'function_call') return [{ ...base, kind: 'tool', name: codexToolName(payload), input: parseArguments(payload.arguments), toolUseId: payload.call_id }]
  if (payload.type === 'custom_tool_call') return [{ ...base, kind: 'tool', name: payload.name, input: { command: String(payload.input ?? '') }, toolUseId: payload.call_id }]
  if (payload.type === 'function_call_output' || payload.type === 'custom_tool_call_output') return [{ ...base, kind: 'result', toolUseId: payload.call_id, text: textOf(payload.output) }]
  // Any other call, such as a web search or a kind this reader does not know, is an unknown tool.
  if (/(?:_call|_tool_use)$/u.test(String(payload.type))) return [{ ...base, kind: 'tool', name: payload.name ?? payload.type, input: {}, toolUseId: payload.call_id }]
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
    if (row.type !== 'response_item') return
    session.events.push(...codexPayloadEvents({ payload, id: `row:${index}`, at: row.timestamp ?? meta.timestamp }).map((event) => ({ ...event, cwd: session.cwds.at(-1) ?? null })))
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
 * `before` is null unless, since the previous typed prompt, the assistant used no tool or only
 * file tools whose real paths stay inside the session's own roots (see scopeFor), no other
 * user-role message arrived, and the previous prompt was not dropped. Once the work moves into a
 * repository outside the sources, every later prompt is dropped. A prompt that holds a pasted
 * marker or is longer than maxTurnChars is dropped too; a dropped prompt still counts as a typed
 * prompt.
 */
export const typedPrompts = (session, scope = null) => {
  let before = ''
  let withheld = false
  let left = false
  return session.events.flatMap((event) => {
    left ||= Boolean(scope?.leaves(event))
    if (event.kind === 'assistant') before = event.text
    if (!isTypedPrompt(event)) {
      withheld ||= bringsOutsideText({ event, scope })
      return []
    }
    if (withheld) before = null
    const prompt = typedPrompt({ session, event, before })
    withheld = prompt.dropped !== null
    return [left ? { ...prompt, dropped: 'left-sources' } : prompt]
  })
}

/** A delegate's or subagent's result as it reaches the main thread. */
export const agentHandback = /^(?:<task-notification>|Delegated task node:)/u

const isTypedPrompt = (event) => event.kind === 'user' && userSource(event.text) === 'typed'

// Whether an event other than a typed prompt may carry text from outside the session's own roots
// into the next assistant message: any other user-role message, and any tool except a file tool
// whose paths all stay inside the roots.
const bringsOutsideText = ({ event, scope }) => {
  if (event.kind === 'user' || event.kind === 'injected') return true
  return event.kind === 'tool' && !scope?.insideFileTool(event)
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

// The only tools after which the excerpt can be kept: their paths say everything they read.
const fileTools = new Set(['Read', 'Edit', 'Write', 'MultiEdit', 'Grep', 'Glob', 'NotebookEdit', 'apply_patch'])
const writeTools = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'apply_patch'])
const shellTools = new Set(['Bash', 'exec', 'exec_command', 'shell', 'local_shell'])

// The paths a file tool names, as written. A search with no path searches its working directory,
// and a glob pattern can name a folder of its own.
const fileToolPaths = (event) => {
  const input = event.input ?? {}
  if (event.name === 'apply_patch') return patchPaths(String(input.input ?? input.command ?? ''))
  const named = pathFields.map((field) => input[field]).filter((value) => typeof value === 'string')
  if (event.name === 'Glob' && typeof input.pattern === 'string') {
    const pattern = expandHome(input.pattern)
    named.push(isAbsolute(pattern) ? pattern : `${named[0] ?? '.'}${sep}${pattern}`)
  }
  return named.length || event.name !== 'Grep' ? named : ['.']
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

const gitRun = ({ cwd, args }) => {
  const result = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', timeout: 10000 })
  return result.status === 0 ? result.stdout.trim() : null
}

const existingDir = (path) => {
  let dir = path
  while (!existsSync(dir) || !statSync(dir).isDirectory()) {
    if (dirname(dir) === dir) return null
    dir = dirname(dir)
  }
  return dir
}

// The repository a path is in, as its top folder and its origin remote as host/owner/repo, or
// the top folder when it has no origin.
const repoCache = new Map()
const repoOf = (path) => {
  const dir = existingDir(path)
  if (!dir) return null
  if (!repoCache.has(dir)) {
    const top = gitRun({ cwd: dir, args: ['rev-parse', '--show-toplevel'] })
    repoCache.set(dir, top ? { top, identity: originOf({ repoRoot: top }) || top } : null)
  }
  return repoCache.get(dir)
}

/**
 * The rule 2 scope of a session: its own kind's roots, whether a file tool stays inside them, and
 * whether an event moves the work into a repository outside the sources. A clone of an opted-in
 * repository, such as a checkout of a source repository in another folder, counts as inside: its
 * origin matches a root or a folder of the same name in one.
 */
export const scopeFor = ({ sources, source }) => {
  const roots = sources.filter(({ work }) => work === source.work).map(({ root }) => root)
  const realSources = sources.map((entry) => ({ ...entry, root: realPath({ path: entry.root, cwd: null }) }))
  // Inside means the most specific source holding the path is of the session's own kind.
  const insideReal = (path) => sourceFor({ path, sources: realSources })?.work === source.work
  const inside = (path) => insideReal(path) || sourceFor({ path, sources })?.work === source.work
  const optedIn = (repo) => roots.some((root) => [root, join(root, basename(repo.top))].some((dir) => repoOf(dir)?.identity === repo.identity && inside(repoOf(dir).top)))
  const leavesFor = (path) => {
    if (inside(path)) return false
    const repo = repoOf(path)
    return Boolean(repo) && !inside(repo.top) && !optedIn(repo)
  }
  // A folder the work moves to leaves the sources when it cannot be known, no longer exists
  // outside the roots, or is in a repository outside them.
  const movesOut = (path) => path === null || (!inside(path) && (!existsSync(path) || leavesFor(path)))
  const insideFileTool = (event) => {
    if (!fileTools.has(event.name)) return false
    const paths = fileToolPaths(event).map((path) => realPath({ path, cwd: event.cwd }))
    return paths.length > 0 && paths.every((path) => path !== null && insideReal(path))
  }
  return { insideFileTool, leaves: (event) => eventLeaves({ event, leavesFor, movesOut }) }
}

const fileToolLeaves = ({ event, leavesFor }) => writeTools.has(event.name)
  && fileToolPaths(event).some((path) => leavesFor(resolve(event.cwd ?? '/', expandHome(path))))

// Shell words: whitespace, an operator, a parenthesis, a quoted string, an escaped character, or
// a run of other characters. A redirect such as `2>&1` stays one word.
const shellToken = /(\s+)|(&&|\|\||[;|&\n()])|'([^']*)'|"((?:\\.|[^"\\])*)"|\\(.)|((?:[<>]&|[^\s;|&()'"\\])+)/gsu

// The parts of quoted or bare text: literal text and variable references, or null when it holds
// anything else that expands, such as a command substitution, an escape, or, unquoted, a glob.
const textParts = ({ raw, bare }) => {
  if (/[`\\]|\$\(|\$(?![\w{])|\$\{\w*[^\w}]/u.test(raw) || (bare && /[*?[]/u.test(raw))) return null
  const parts = []
  let last = 0
  for (const match of raw.matchAll(/\$(?:\{(\w+)\}|(\w+))/gu)) {
    if (match.index > last) parts.push({ text: raw.slice(last, match.index) })
    parts.push({ variable: match[1] ?? match[2] })
    last = match.index + match[0].length
  }
  return last < raw.length ? [...parts, { text: raw.slice(last) }] : parts
}

// One quoted or bare piece of a word as parts; a bare `~` at the start of a word is home.
const wordParts = ({ match, first }) => {
  const [, , , single, double, escaped, bare] = match
  if (single !== undefined || escaped !== undefined) return [{ text: single ?? escaped }]
  if (double !== undefined) return textParts({ raw: double, bare: false })
  return textParts({ raw: first && /^~(?=\/|$)/u.test(bare) ? `${homedir()}${bare.slice(1)}` : bare, bare: true })
}

/** The simple commands of a shell command line, each a list of words; a word is a list of parts, or null when unknown. */
const shellCommands = (command) => {
  const commands = [[]]
  let word
  const finish = () => {
    if (word !== undefined) commands.at(-1).push(word)
    word = undefined
  }
  for (const match of command.matchAll(shellToken)) {
    if (match[1] || match[2]) finish()
    if (match[2]) commands.push([])
    if (match[1] || match[2]) continue
    const parts = wordParts({ match, first: word === undefined })
    word = word === undefined ? parts : word && parts && [...word, ...parts]
  }
  finish()
  return commands.filter((words) => words.length > 0)
}

// A word's text when it holds no variable, else null.
const literal = (word) => (word && word.every((part) => 'text' in part) ? word.map(({ text }) => text).join('') : null)

/** A word's possible values with the variables known so far, or null when any part is unknown. */
const expand = ({ word, vars }) => {
  if (!word) return null
  let values = ['']
  for (const part of word) {
    const options = 'text' in part ? [part.text] : vars.get(part.variable)
    if (!options) return null
    values = values.flatMap((value) => options.map((option) => value + option))
  }
  return values
}

const assignment = (word) => (word?.[0] && 'text' in word[0] ? word[0].text.match(/^(\w+)=/u)?.[1] ?? null : null)

// Sets each NAME=value word for the rest of the line; a value that cannot be known unsets it.
const assign = ({ words, vars }) => words.forEach((word) => {
  const name = assignment(word)
  if (!name) return
  const values = expand({ word, vars })
  if (values) vars.set(name, values.map((value) => value.slice(name.length + 1)))
  else vars.delete(name)
})

// `for NAME in words`: the loop variable takes each word's value.
const bindLoop = ({ words, vars }) => {
  const values = words.slice(3).map((word) => expand({ word, vars }))
  if (values.every(Boolean)) vars.set(literal(words[1]), values.flat())
  else vars.delete(literal(words[1]))
}

const folderAt = ({ state, word }) => {
  const values = expand({ word, vars: state.vars })
  return values ? values.map((value) => realPath({ path: value, cwd: state.dir })) : [null]
}

// Every folder `git -C` names, each relative to the one before.
const gitFolders = ({ words, state }) => {
  const folders = []
  const local = { ...state }
  for (let index = 1; index < words.length && literal(words[index])?.startsWith('-'); index += 1) {
    const option = literal(words[index])
    if (option === '-C') folders.push(...folderAt({ state: local, word: words[index + 1] }))
    if (option === '-C') local.dir = folders.at(-1)
    if (['-C', '-c', '--git-dir', '--work-tree', '--namespace'].includes(option)) index += 1
  }
  return folders
}

// The folders `cd` or `pushd` may move to: a bare `cd` goes home, `-` goes back.
const cdFolders = ({ words, state }) => {
  const args = words.slice(1).filter((word) => !/^-[LPe@]+$|^--$/u.test(literal(word) ?? ''))
  if (args.length === 0) return [literal(words[0]) === 'cd' ? homedir() : null]
  return literal(args[0]) === '-' ? [state.previous] : folderAt({ state, word: args[0] })
}

const keywords = new Set(['{', '}', '!', 'do', 'done', 'then', 'else', 'elif', 'fi', 'if', 'while', 'until', 'time'])
const declarations = new Set(['export', 'readonly', 'local', 'declare', 'typeset'])

// What one simple command names and where later commands run from. `state` holds the current
// folder, the one before it, the pushd stack, and the variables set so far. When a loop gives
// `cd` several folders, each is checked and later commands run from the first.
const commandFolders = ({ words: all, state }) => {
  const words = all.slice(all.findIndex((word) => !keywords.has(literal(word))))
  const first = literal(words[0])
  if (keywords.has(first)) return []
  if (first === 'for' && literal(words[2]) === 'in') return bindLoop({ words, vars: state.vars }) ?? []
  if (words.every(assignment) || declarations.has(first)) return assign({ words, vars: state.vars }) ?? []
  // Assignments before a program apply to that program only.
  return programFolders({ words: words.slice(words.findIndex((word) => !assignment(word))), state })
}

const programFolders = ({ words, state }) => {
  const program = basename(literal(words[0]) ?? '')
  if (['bash', 'sh', 'zsh'].includes(program) && /^-\w*c$/u.test(literal(words[1]) ?? '')) {
    return (expand({ word: words[2], vars: state.vars }) ?? [null]).flatMap((script) => (script === null ? [null] : shellFolders({ command: script, cwd: state.dir })))
  }
  if (program === 'git') return gitFolders({ words, state })
  if (program === 'popd') state.dir = state.stack.pop() ?? state.dir
  if (program !== 'cd' && program !== 'pushd') return []
  const next = cdFolders({ words, state })
  if (program === 'pushd') state.stack.push(state.dir)
  ;[state.previous, state.dir] = [state.dir, next[0]]
  return next
}

/**
 * The folders a shell command line moves to, in order: every `cd` or `pushd` target, which later
 * commands run from, and every `git -C` folder. A shell started with `-c` is read too. null is a
 * folder that cannot be known: one built from a command, or from a variable the line never set
 * other than HOME.
 */
const shellFolders = ({ command, cwd }) => {
  const state = { dir: cwd, previous: null, stack: [], vars: new Map([['HOME', [homedir()]]]) }
  return shellCommands(command).flatMap((words) => commandFolders({ words, state }))
}

const shellLeaves = ({ event, movesOut }) => {
  const input = event.input ?? {}
  // An argument list, such as `["bash", "-lc", "cd x && ls"]`, is quoted back into one line.
  const command = Array.isArray(input.command) ? input.command.map((arg) => `'${String(arg).replaceAll("'", "'\\''")}'`).join(' ') : String(input.command ?? input.cmd ?? '')
  const workdir = input.workdir ?? input.cwd
  const cwd = workdir === undefined ? event.cwd : realPath({ path: String(workdir), cwd: event.cwd })
  return (workdir !== undefined && movesOut(cwd)) || shellFolders({ command, cwd }).some(movesOut)
}

// A working directory that moved out of the sources leaves them, and so does a shell command that
// moves there or a file tool that writes into a repository outside them.
const eventLeaves = ({ event, leavesFor, movesOut }) => (Boolean(event.cwd) && movesOut(event.cwd))
  || (event.kind === 'tool' && (shellTools.has(event.name) ? shellLeaves({ event, movesOut }) : fileToolLeaves({ event, leavesFor })))

/** The source a path is in: the most specific root that holds it, on path boundaries, or null. */
export const sourceFor = ({ path, sources }) => sources.filter(({ root }) => insideAny({ path, roots: [root] }))
  .reduce((best, entry) => (best && best.root.length >= entry.root.length ? best : entry), null)

/**
 * Applies the session rules: an interactive main thread whose first working directory is inside a
 * source. Returns the matching source and either `eligible: true` or the reason it fails: its kind
 * or `outside-sources`. What the session did later is judged per event by its scope (scopeFor).
 */
export const eligibility = ({ session, kind, sources }) => {
  if (kind !== 'interactive') return { eligible: false, reason: kind, source: null }
  const source = session.cwds[0] ? sourceFor({ path: session.cwds[0], sources }) : null
  return source ? { eligible: true, reason: null, source } : { eligible: false, reason: 'outside-sources', source: null }
}

const sessionHash = (sessionId) => sha256Hex(sessionId)

/** Reads one transcript into a session digest: kind, eligibility, and typed prompts. */
export const readSession = ({ host, path, sources }) => {
  const session = host === 'claude' ? readClaudeSession(path) : readCodexSession(path)
  const kind = sessionKind(session)
  const decision = eligibility({ session, kind, sources })
  const scope = decision.eligible ? scopeFor({ sources, source: decision.source }) : null
  return { ...session, kind, hash: sessionHash(session.id), ...decision, prompts: typedPrompts(session, scope) }
}
