#!/usr/bin/env node

import { createHash } from 'node:crypto'
import {
  closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync, writeSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { basename, join, resolve } from 'node:path'

// The Field Guide modules load only after an event needs them, so a PostToolUse call for an
// unrelated command exits without parsing them.
let fieldGuide
const loadFieldGuide = async () => {
  const { appendAnalyticsEvent } = await import('../skills/field-guide/scripts/field-guide-analytics.mjs')
  const {
    confirmFromPrompt, eventInjection, isMainThread, originOf, promptInjection, promptSource, rememberCheckout, retractionFor, sessionStartInjection, storeVersionNotice,
  } = await import('../skills/field-guide/scripts/field-guide.mjs')
  fieldGuide = {
    appendAnalyticsEvent, confirmFromPrompt, eventInjection, isMainThread, originOf, promptInjection, promptSource, rememberCheckout, retractionFor, sessionStartInjection, storeVersionNotice,
  }
}

const isSupportedHost = () => Boolean(process.env.PLUGIN_ROOT || process.env.CLAUDE_PLUGIN_ROOT)
const hostName = () => (process.env.PLUGIN_ROOT ? 'codex' : 'claude')
const guideRoot = () => join(homedir(), '.field-guide')
const mainThreadFor = (input) => fieldGuide.isMainThread({ agentId: input.agent_id, env: process.env })

const promptContext = 'Before your final response, privately choose capture, ask, or skip for durable learning. Capture a clear, durable user preference, correction, or independently repeated miss, as a short paraphrase in your own words. Ask when the intended behavior, durability, scope, or relationship to stored guidance is unclear. Skip temporary or task-specific details, rules already in current instructions, and sensitive content such as credentials, personal data, or proprietary code, even when asked to remember it. Preserve the normal task response for every decision. Skip uses no tools, writes nothing, and adds nothing. If capture is warranted, follow $field-guide:field-guide and append only its concise change notice. If ask is warranted, append one focused learning question and write no memory while awaiting the answer. Learning must not delay or replace the task result. Add no other lifecycle or storage text.'

// Per-session state records which guidance is already in context and how much of each
// session allowance is spent. It lives in the user's own guide, never in a shared temporary
// directory.
const sessionsRoot = () => join(guideRoot(), 'sessions')
const sessionStateMaxAgeMs = 7 * 24 * 60 * 60 * 1000
const hasGuide = () => existsSync(join(guideRoot(), 'memory.md'))
// Matches state files and temporary files left by an interrupted write.
const sessionStateFileName = /^[0-9a-f]{64}\.json(\.\d+\.tmp)?$/
const sessionStatePath = (sessionId) => join(
  sessionsRoot(),
  `${createHash('sha256').update(sessionId).digest('hex')}.json`,
)

// Characters of prompt-matched and of `gh` and `op` event guidance a session may receive in
// total, across compactions. The start block has its own fixed sections, and a `retrieve --event`
// echo is counted in echoChars but never refused.
const promptAllowanceChars = 768
const eventAllowanceChars = 512

// eventKeys hold SHA-256 hashes of each injected event and target; sharedIds name the shared
// records the session received, which a compaction injects again. The counters hold the
// characters spent. reminded records that the capture reminder is in context. State from an
// older plugin lacks some fields and may carry promptPending, which nothing reads now.
const newSessionState = () => ({ injectedIds: [], eventKeys: [], sharedIds: [], promptChars: 0, eventChars: 0, echoChars: 0, reminded: false })
const listOr = (value) => (Array.isArray(value) ? value : [])
const countOr = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : 0)
const readSessionState = (sessionId) => {
  try {
    const state = JSON.parse(readFileSync(sessionStatePath(sessionId), 'utf8'))
    if (Array.isArray(state.injectedIds)) {
      return {
        injectedIds: state.injectedIds,
        eventKeys: listOr(state.eventKeys),
        sharedIds: listOr(state.sharedIds),
        promptChars: countOr(state.promptChars),
        eventChars: countOr(state.eventChars),
        echoChars: countOr(state.echoChars),
        reminded: state.reminded === true,
      }
    }
  } catch {
    // A missing or unreadable state means no injection has happened yet.
  }
  return newSessionState()
}
const unique = (values) => [...new Set(values)]

// Claude and Codex subagent hook input carries agent_id, and a Codex subagent may reuse the
// parent's session ID.
const isSubagent = (input) => typeof input.agent_id === 'string' && input.agent_id.length > 0
// A subagent prompt keeps its own state: its matches never count as in the parent's context or
// spend the parent's allowance.
const promptStateKey = (input) => (isSubagent(input) ? `${input.session_id}\0agent:${input.agent_id}` : input.session_id)

const writeSessionState = (sessionId, state) => {
  mkdirSync(sessionsRoot(), { recursive: true, mode: 0o700 })
  // A symlinked directory would send writes and pruning to another location.
  const stats = lstatSync(sessionsRoot())
  if (!stats.isDirectory() || stats.isSymbolicLink()) throw new Error('sessions must be a local directory')
  const path = sessionStatePath(sessionId)
  // Rename replaces the path itself, so a planted symlink is never followed.
  const temporaryPath = `${path}.${process.pid}.tmp`
  writeFileSync(temporaryPath, `${JSON.stringify(state)}\n`, { mode: 0o600, flag: 'wx' })
  renameSync(temporaryPath, path)
}

const pruneSessionStates = () => {
  const cutoff = Date.now() - sessionStateMaxAgeMs
  for (const name of readdirSync(sessionsRoot())) {
    if (!sessionStateFileName.test(name)) continue
    const path = join(sessionsRoot(), name)
    try {
      const stats = lstatSync(path)
      if (stats.isFile() && stats.mtimeMs < cutoff) unlinkSync(path)
    } catch {
      // Another session may remove or replace the file first; pruning is best effort.
    }
  }
}

// The hook log records the size of every output a supported event could carry, including
// empty ones, so per-session cost is measurable on both hosts. It holds sizes and record IDs
// only: no prompt, command, path, or text. Files are monthly; a session start keeps the
// current month and the two before it.
const hookLogRoot = () => join(guideRoot(), 'hook-log')
const hookLogFileName = /^(\d{4})-(\d{2})\.jsonl$/
const hookLogMonthsKept = 3
const monthIndex = (year, month) => (year * 12) + month - 1
const hookLogIds = []
const noteLoggedIds = (ids) => {
  hookLogIds.push(...(ids ?? []))
}
// Whether a prompt was typed by the user rather than written by a host or agent; prompts only.
let hookLogTyped

// Only known session-start sources are logged, so no other input text reaches the log.
const sessionStartSources = ['startup', 'resume', 'clear', 'compact']
const hookLogEvent = (input) => (input.hook_event_name === 'SessionStart' && sessionStartSources.includes(input.source)
  ? `SessionStart:${input.source}`
  : input.hook_event_name)

const appendHookLog = ({ input, output }) => {
  if (typeof input.session_id !== 'string' || !hasGuide()) return
  try {
    mkdirSync(hookLogRoot(), { recursive: true, mode: 0o700 })
    const stats = lstatSync(hookLogRoot())
    if (!stats.isDirectory() || stats.isSymbolicLink()) return
    const now = new Date()
    const entry = {
      at: now.toISOString(),
      session: hashOf(input.session_id),
      host: hostName(),
      mainThread: mainThreadFor(input),
      event: hookLogEvent(input),
      contextChars: output.hookSpecificOutput?.additionalContext?.length ?? 0,
      messageChars: output.systemMessage?.length ?? 0,
      ids: unique(hookLogIds),
      ...(hookLogTyped === undefined ? {} : { typed: hookLogTyped }),
    }
    const path = join(hookLogRoot(), `${now.toISOString().slice(0, 7)}.jsonl`)
    // O_NOFOLLOW refuses a planted symlink at the log path, and O_NONBLOCK keeps a planted
    // FIFO from holding the hook open before the regular-file check.
    const flags = constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | constants.O_NONBLOCK | (constants.O_NOFOLLOW ?? 0)
    const descriptor = openSync(path, flags, 0o600)
    try {
      // Each line starts with a newline, so a line an earlier write cut short never joins the
      // next one. Readers skip blank and unparseable lines.
      if (fstatSync(descriptor).isFile()) writeSync(descriptor, `\n${JSON.stringify(entry)}`)
    } finally {
      closeSync(descriptor)
    }
    if (input.hook_event_name === 'SessionStart') pruneHookLog(now)
  } catch {
    // Logging is best effort and never changes the hook output.
  }
}

const pruneHookLog = (now) => {
  const oldestKept = monthIndex(now.getUTCFullYear(), now.getUTCMonth() + 1) - (hookLogMonthsKept - 1)
  for (const name of readdirSync(hookLogRoot())) {
    const match = hookLogFileName.exec(name)
    if (!match || monthIndex(Number(match[1]), Number(match[2])) >= oldestKept) continue
    try {
      unlinkSync(join(hookLogRoot(), name))
    } catch {
      // Another session may remove the file first.
    }
  }
}

// Analytics events name a project, so an injection outside a repository records none.
const recordInjection = ({ trigger, injection }) => injection.projectKey && fieldGuide.appendAnalyticsEvent({
  guideRoot: guideRoot(),
  event: { type: 'injection', projectKey: injection.projectKey, trigger, guidanceIds: injection.guidanceIds },
})

/**
 * Injects standing guidance, project guidance, and the subject index at startup, clear, and
 * after compaction. A compaction also injects the shared records the session received, and keeps
 * the event keys and the spent allowances.
 */
const sessionStartContext = (input) => {
  if (typeof input.session_id !== 'string' || typeof input.cwd !== 'string' || !hasGuide()) return null
  // A native subagent gets no start block, and the state under its session ID may be the
  // parent's, so it neither reads nor writes that state.
  if (isSubagent(input)) return null
  // A new session has a new ID, so state at startup belongs to a parent session:
  // Codex subagent hooks reuse the parent's session ID. Keep the parent's state.
  if (input.source === 'startup' && existsSync(sessionStatePath(input.session_id))) return null
  try {
    fieldGuide.rememberCheckout({ repoRoot: input.cwd, guideRoot: guideRoot() })
  } catch {
    // Outside Git or when the checkout cannot be recorded, retrieval still runs.
  }
  try {
    // Compaction drops the capture reminder from context, so the next typed prompt gets it again.
    const kept = input.source === 'compact' ? { ...readSessionState(input.session_id), reminded: false } : newSessionState()
    let injection = null
    try {
      injection = fieldGuide.sessionStartInjection({ repoRoot: input.cwd, mainThread: mainThreadFor(input), restoreIds: kept.sharedIds })
    } catch {
      // Failed retrieval still starts the session and permits state pruning.
    }
    // Write state before returning text so a failed write never repeats injection.
    writeSessionState(input.session_id, { ...kept, injectedIds: injection?.guidanceIds ?? [] })
    pruneSessionStates()
    if (!injection) return null
    noteLoggedIds(injection.guidanceIds)
    recordInjection({ trigger: 'session-start', injection })
    return injection.text
  } catch {
    // A state-write or pruning failure suppresses guidance and never blocks the session.
    return null
  }
}

const matchPrompt = ({ input, state }) => {
  const remaining = promptAllowanceChars - state.promptChars
  if (remaining <= 0) return null
  try {
    return fieldGuide.promptInjection({
      repoRoot: input.cwd, prompt: input.prompt, excludeIds: state.injectedIds, mainThread: mainThreadFor(input), maxChars: remaining,
    })
  } catch {
    // A failed retrieval injects nothing; a later prompt tries again.
    return null
  }
}

/**
 * Returns one line about guidance in context that is now suppressed and, when match is true,
 * prompt-matched guidance within the session's remaining prompt allowance. shown names records a
 * confirmation displayed, which join the session state without spending the allowance. Retracted
 * records leave the session state, so the line appears once.
 */
const promptGuidanceContext = ({ input, match, shown = { guidanceIds: [], sharedIds: [] } }) => {
  if (typeof input.session_id !== 'string' || typeof input.cwd !== 'string' || typeof input.prompt !== 'string') return null
  if (!hasGuide()) return null
  try {
    const key = promptStateKey(input)
    const read = readSessionState(key)
    const retraction = fieldGuide.retractionFor({ guideRoot: guideRoot(), ids: read.injectedIds })
    const kept = (ids) => ids.filter((id) => !(retraction?.ids ?? []).includes(id))
    const state = { ...read, injectedIds: kept(read.injectedIds), sharedIds: kept(read.sharedIds) }
    const injection = match ? matchPrompt({ input, state }) : null
    if (!retraction && !injection && shown.guidanceIds.length === 0) return null
    // Write state before returning text so a failed write never repeats injection.
    writeSessionState(key, {
      ...state,
      injectedIds: unique([...state.injectedIds, ...shown.guidanceIds, ...(injection?.guidanceIds ?? [])]),
      sharedIds: unique([...state.sharedIds, ...shown.sharedIds, ...(injection?.sharedIds ?? [])]),
      promptChars: state.promptChars + (injection?.text.length ?? 0),
    })
    if (injection) {
      noteLoggedIds(injection.guidanceIds)
      recordInjection({ trigger: 'prompt', injection })
    }
    return [retraction?.text, injection?.text].filter(Boolean).join('\n\n')
  } catch {
    // A state-read or state-write failure suppresses guidance and never blocks the prompt.
    return null
  }
}

/**
 * Handles a prompt that mentions `confirm fg:`. Returns null for any other prompt. An exact
 * confirm prompt gets only this result, so it neither receives nor consumes prompt-matched
 * guidance; a near miss keeps the normal flow and adds the note for the agent only.
 */
const confirmation = (input) => {
  if (typeof input.prompt !== 'string') return null
  try {
    return fieldGuide.confirmFromPrompt({ guideRoot: guideRoot(), prompt: input.prompt, mainThread: mainThreadFor(input), host: hostName() })
  } catch (error) {
    // A busy or unreadable guide confirms nothing; say which instead of failing silently.
    const text = /locked by another writer/u.test(error.message)
      ? 'Field Guide: nothing confirmed; another writer holds the guide lock, so try again.'
      : 'Field Guide: nothing confirmed; the guide or annotations.json is unreadable or newer than this plugin reads. Run validate or update the plugin.'
    return { exact: true, systemMessage: text, context: text }
  }
}

// The nightly report's one delivery attempt: the first typed main-thread prompt after a report
// is published claims it and shows it to the user. Any failure shows nothing; history keeps it.
// The report module loads only here, so a failure in it never touches other guidance.
const morningReport = async () => {
  try {
    const { claimReport } = await import('../skills/field-guide/scripts/dream-report.mjs')
    return claimReport({ guideRoot: guideRoot() })
  } catch {
    return null
  }
}

// The capture reminder goes to the first typed main-thread prompt of a session and the first after
// each compaction: it stays in context, so repeating it on every prompt spends tokens and adds
// nothing. Without a guide or a session ID there is no state, so every such prompt gets it.
const claimReminder = (input) => {
  if (typeof input.session_id !== 'string' || !hasGuide()) return true
  try {
    const state = readSessionState(input.session_id)
    if (state.reminded) return false
    writeSessionState(input.session_id, { ...state, reminded: true })
  } catch {
    // An unwritable state shows the reminder rather than losing it.
  }
  return true
}

/**
 * Answers a prompt. A prompt the user typed or an agent sent gets matched guidance; a host notice
 * gets none. Only a typed prompt in a main thread may get the capture reminder (see claimReminder) and claim the
 * nightly report. An exact confirm prompt gets only its answer. Any prompt may carry the retraction line.
 */
const promptOutput = async (input) => {
  fieldGuide.appendAnalyticsEvent({ guideRoot: guideRoot(), event: { type: 'hook_invoked', host: hostName() } })
  const source = typeof input.prompt === 'string' ? fieldGuide.promptSource(input.prompt) : 'typed'
  hookLogTyped = source === 'typed'
  const confirmed = confirmation(input)
  const exact = confirmed?.exact === true
  const report = !exact && source === 'typed' && mainThreadFor(input) ? await morningReport() : null
  const message = [confirmed?.systemMessage, report].filter(Boolean).join('\n\n')
  const systemMessage = message ? { systemMessage: message } : {}
  const guidance = promptGuidanceContext({ input, match: !exact && source !== 'notice', shown: confirmed?.guidanceIds ? confirmed : undefined })
  const reminder = !exact && source === 'typed' && mainThreadFor(input) && claimReminder(input) ? promptContext : null
  const parts = exact ? [guidance, confirmed.context] : [guidance, confirmed?.context, reminder]
  const additionalContext = parts.filter(Boolean).join('\n\n')
  return {
    ...systemMessage,
    ...(additionalContext ? { hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext } } : {}),
  }
}

// Confirmations that sync brought from other machines, shown once to the user of a main thread.
// A subagent or delegate does not claim them, so its start never uses up the one showing. A
// startup with existing session state is a Codex subagent that reuses its parent's session ID.
// A failure in claiming never touches other guidance.
const syncArrivals = async ({ input, reusedSession }) => {
  if (reusedSession || isSubagent(input) || !mainThreadFor(input)) return null
  try {
    const { claimArrivals } = await import('../skills/field-guide/scripts/sync-client.mjs')
    return claimArrivals({ guideRoot: guideRoot() })
  } catch {
    return null
  }
}

const sessionStartOutput = async (input) => {
  // Read before sessionStartContext writes this session's state.
  const reusedSession = input.source === 'startup' && typeof input.session_id === 'string' && existsSync(sessionStatePath(input.session_id))
  const additionalContext = sessionStartContext(input)
  const notice = [fieldGuide.storeVersionNotice({ guideRoot: guideRoot() }), await syncArrivals({ input, reusedSession })].filter(Boolean).join('\n\n')
  return {
    ...(notice ? { systemMessage: notice } : {}),
    ...(additionalContext ? { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext } } : {}),
  }
}

// The two command substitutions the hook reads past: `$(cat <<'EOF'` with its body up to the
// first delimiter line and a `)` on the next, and a one-line `$(…)` with no quotes, parentheses,
// expansions, redirects, or separators. Each becomes the word `$_`, which is never a literal
// path or PR. A substitution that reads a secret becomes `secretReadMark` (see `markSecretReads`);
// any other heredoc, substitution, or backtick makes the command unrecognized.
const heredocSubstitution = /\$\([^\S\n]*cat[^\S\n]+<<[^\S\n]*(['"]?)([A-Za-z_]\w*)\1[^\S\n]*\n(?:(?!\2\n)[^\n]*\n)*\2\n[^\S\n]*\)/gu
const plainSubstitution = /\$\([^'"()`$<>;&|\n]*\)/gu
// One separator run or one word. A word joins plain characters, escapes, quoted spans, and a
// redirect's `>&`, so `echo "gh pr merge"` has the words `echo` and `gh pr merge`. A parenthesis
// matches neither, so a subshell stops the scan.
const shellToken = /[^\S\n]*(?:(?<separator>[;&|\n][;&|\s]*)|(?<word>(?:'[^']*'|"(?:[^"\\]|\\[\s\S])*"|\\[\s\S]|[<>]&|[^\s'"\\;&|()])+))/uy
const unquote = (word) => word.replace(
  /'([^']*)'|"((?:[^"\\]|\\[\s\S])*)"|\\([\s\S])/gu,
  (_, single, double, escaped) => single ?? double?.replace(/\\([\s\S])/gu, '$1') ?? escaped,
)

/**
 * Splits a shell command into simple commands, each with its unquoted words and the separator
 * after it without whitespace ('' for a newline, null at the end). Returns null for text it
 * cannot split, including a comment and any substitution it does not read past. This recognizes
 * commands; it is not a shell parser.
 */
const simpleCommands = (command) => {
  const text = markSecretReads(command.replace(heredocSubstitution, '$$_')).replace(plainSubstitution, '$$_')
  if (/<<|\$\(|`/u.test(text)) return null
  const commands = [{ words: [], next: null }]
  let end = 0
  shellToken.lastIndex = 0
  for (let match = shellToken.exec(text); match; match = shellToken.exec(text)) {
    end = shellToken.lastIndex
    if (match.groups.word?.startsWith('#')) return null
    if (match.groups.word !== undefined) commands.at(-1).words.push(unquote(match.groups.word))
    else {
      commands.at(-1).next = match.groups.separator.replace(/\s/gu, '')
      commands.push({ words: [], next: null })
    }
  }
  if (text.slice(end).trim() !== '') return null
  // A trailing newline or `;` ends the command; a trailing `&` stays and fails the `&&` check.
  if (commands.at(-1).words.length === 0 && commands.length > 1) {
    commands.pop()
    if (['', ';'].includes(commands.at(-1).next)) commands.at(-1).next = null
  }
  return commands.filter(({ words }) => words.length > 0)
}

// Drops leading `NAME=value` assignments and `env` or `command` prefixes.
const withoutPrefixes = (words) => {
  const start = words.findIndex((word) => !/^[A-Za-z_][A-Za-z0-9_]*=/u.test(word) && !['env', 'command'].includes(basename(word)))
  return start < 0 ? [] : words.slice(start)
}

// Returns the index of the script in `bash -c '…'`, `zsh -i -c '…'`, and similar wrappers, or -1.
// Every word before the script must be an option, and none may be `-n` or `-o`, which can stop it
// running.
const wrappedScriptIndex = (command) => {
  if (!['sh', 'bash', 'zsh'].includes(basename(command[0] ?? ''))) return -1
  const script = command.findIndex((word, index) => index > 0 && !word.startsWith('-'))
  const options = command.slice(1, script)
  if (script < 0 || !options.some((word) => /^-[A-Za-z]*c/u.test(word)) || options.some((word) => /^-[A-Za-z]*[no]/u.test(word))) return -1
  return script
}

// A path the hook can resolve without the shell: no expansion, globbing, or `cd -`.
const literalPath = (word) => word !== undefined && !/^[-~]|[$*?[\]{}]/u.test(word)

// Only `cd <literal path> &&` changes the directory; any other `cd`, `pushd`, or `popd` makes it unknown.
const directoryAfter = ({ command, next, dir }) => {
  if (!['cd', 'pushd', 'popd'].includes(command[0])) return dir
  const literal = command[0] === 'cd' && command.length === 2 && next === '&&' && literalPath(command[1])
  return dir !== null && literal ? resolve(dir, command[1]) : null
}

/**
 * Lists a script's simple commands with the directory each runs in, opening shell wrappers one
 * level. A wrapper's last command takes the wrapper's separator, because its exit status is the
 * wrapper's. A wrapper's `cd` stays inside the wrapper; an unknown directory is null. A secret
 * read in a wrapper's other words, such as its arguments or a prefix assignment, becomes one more
 * entry with no command and the wrapper's separator.
 */
const chainOf = ({ script, cwd, nested = false }) => {
  const commands = simpleCommands(script)
  if (commands === null) return null
  const chain = []
  let dir = cwd
  for (const { words, next } of commands) {
    const command = withoutPrefixes(words)
    const script = nested ? -1 : wrappedScriptIndex(command)
    if (script >= 0) {
      const innerChain = chainOf({ script: command[script], cwd: dir, nested: true })
      if (!innerChain?.length) return null
      innerChain.at(-1).next ??= next
      chain.push(...innerChain)
      // The script word holds its own reads, which the inner chain already placed.
      const scriptWord = words.length - command.length + script
      const outerReads = words.filter((word, index) => index !== scriptWord && word.includes(secretReadMark))
      if (outerReads.length > 0) chain.push({ command: [], words: outerReads, next })
      continue
    }
    chain.push({ command, words, next, dir })
    dir = directoryAfter({ command, next, dir })
  }
  return chain
}

// A cheap check that runs before any parsing: every recognized command names gh, op, or the CLI.
const mayNameEvent = /\b(?:gh|op)\b|field-guide\.(?:sh|mjs)/u
const fieldGuideScript = /^field-guide\.(?:sh|mjs)$/u
const hashOf = (text) => createHash('sha256').update(text).digest('hex')
const ghEvents = new Map([['pr merge', 'pr-merged'], ['stack merge', 'pr-merged'], ['pr create', 'pr-created']])
// The 1Password CLI subcommands that read a secret, and the options that take a separate value:
// the global ones from `op --help`, then `op run --help`. `--vault` is not global, but
// `op --vault x item get` is a read too.
const secretReads = ['read', 'inject', 'run', 'item get']
const opValueOptions = ['--account', '--config', '--encoding', '--format', '--session', '--vault', '--env-file', '--environment']
// Help, a dry run, a browser form, and turning off auto-merge create or merge nothing.
const nonActions = ['--help', '-h', '--dry-run', '--web', '-w', '--disable-auto']
const pullRequestUrl = /^https?:\/\/([^/\s]+\/[^/\s]+\/[^/\s]+)\/pull\/(\d+)(?:[/?#]\S*)?$/u

// The `gh pr merge` options that take a separate value, from `gh pr merge --help`.
const valueOptions = ['-A', '--author-email', '-b', '--body', '-F', '--body-file', '--match-head-commit', '-t', '--subject', '-R', '--repo']

// The positional PR of a `gh pr merge` by number or URL; null for the current branch.
const positionalOf = (words) => words.slice(3).find((word, index, rest) => !word.startsWith('-') && !valueOptions.includes(rest[index - 1]))
const pullRequestOf = (words) => {
  const target = positionalOf(words) ?? ''
  const url = pullRequestUrl.exec(target)
  if (url) return { repo: url[1], number: url[2] }
  return /^#?\d+$/u.test(target) ? { repo: null, number: target.replace(/^#/u, '') } : null
}

// The `-R`, `--repo`, or `--repo=` value as host/owner/repo, or null.
const repoFlagOf = (words) => {
  const index = words.findIndex((word) => word === '-R' || word === '--repo')
  const repo = index >= 0 ? words[index + 1] : words.find((word) => word.startsWith('--repo='))?.slice('--repo='.length)
  return repo === undefined ? null : repo.split('/').length === 2 ? `github.com/${repo}` : repo
}

// Option spellings the hook does not read: a short-option cluster or attached value that includes
// a value option, and `--flag=value` for a flag that takes no value.
const unreadOption = (word) => (/^-[^-]./u.test(word) && /[AFRbt]/u.test(word.slice(1)))
  || (/^--[^=]+=/u.test(word) && !valueOptions.includes(word.slice(0, word.indexOf('='))))

const ghEventFor = ({ command, dir }) => {
  const event = ghEvents.get(command.slice(1, 3).join(' '))
  if (!event || command.some(unreadOption)) return null
  const merge = command[1] === 'pr' && event === 'pr-merged'
  // A substitution or variable in the PR position can name another PR or repository.
  if (merge && positionalOf(command)?.includes('$')) return null
  const pullRequest = merge ? pullRequestOf(command) : null
  const repo = pullRequest?.repo ?? repoFlagOf(command)
  return { event, dir, repo, pullRequest, queuedMerge: event === 'pr-merged' && command.includes('--auto') }
}

// A retrieve has no PR: the agent asked for that output, so it gets the marked lines every time.
const retrieveEventFor = ({ command, dir }) => {
  // The script runs directly or as a node, sh, or bash script; elsewhere it is only an argument.
  const script = fieldGuideScript.test(basename(command[0])) ? 0
    : ['node', 'sh', 'bash'].includes(basename(command[0])) && fieldGuideScript.test(basename(command[1] ?? '')) ? 1 : -1
  // Another guide root is not the store this hook reads.
  if (script < 0 || command[script + 1] !== 'retrieve' || command.some((word) => word.startsWith('--guide-root'))) return null
  const valueOf = (option) => (command.includes(option) ? command[command.indexOf(option) + 1] ?? null : undefined)
  const event = valueOf('--event')
  const repoRoot = valueOf('--repo-root')
  if (typeof event !== 'string' || repoRoot === null) return null
  const root = repoRoot === undefined ? dir : dir !== null && literalPath(repoRoot) ? resolve(dir, repoRoot) : null
  return { event, dir: root, pullRequest: null, queuedMerge: false, echo: true }
}

// Returns the Field Guide event a simple command stands for, other than a secret read, or null.
const eventFor = ({ command, dir }) => {
  if (command.length === 0 || command.some((word) => nonActions.includes(word))) return null
  return basename(command[0]) === 'gh' ? ghEventFor({ command, dir }) : retrieveEventFor({ command, dir })
}

// Whether every separator from a chain entry on is `&&`, one of `extra`, or the end.
const onlyAfter = ({ chain, index, extra = [] }) => chain.slice(index).every(({ next }) => next === null || ['&&', ...extra].includes(next))

// Whether a simple command reads a secret: `op` with a read subcommand after any global options,
// or any word holding a substitution that `markSecretReads` marked, such as `TOKEN=$(op read …)`.
// The words from `--`, or from the child command of `op run`, are not op's, so a child's `--help`
// leaves the read.
const readsSecret = ({ command, words }) => {
  if (words.some((word) => word.includes(secretReadMark))) return true
  if (basename(command[0] ?? '') !== 'op') return false
  const end = command.includes('--') ? command.indexOf('--') : command.length
  const positions = command.slice(0, end).flatMap((word, index, list) => (index > 0 && !word.startsWith('-') && !opValueOptions.includes(list[index - 1]) ? [index] : []))
  const [name, next] = positions.map((index) => command[index])
  const own = command.slice(0, name === 'run' && next !== undefined ? positions[1] : end)
  if (own.some((word) => nonActions.includes(word))) return false
  return secretReads.includes(name) || secretReads.includes(`${name} ${next}`)
}

// The entries of a chain that read a secret, with no `||` anywhere and only `&&` or `|` after
// them. A pipe hides the read's exit status; the read counts anyway, because a missed read costs
// more than one extra reminder.
const secretReadsIn = (chain) => (chain.some(({ next }) => next === '||') ? []
  : chain.filter((entry, index) => readsSecret(entry) && onlyAfter({ chain, index, extra: ['|'] })))

// The word that stands for a `$(…)` or backtick substitution that reads a secret. It starts with
// `$`, so it is never a literal path or PR, and holds a NUL, which no shell command contains.
const secretReadMark = '$\0secret-read'
// A `$(…)` with no parentheses or backticks inside, or a backtick span.
const shellSubstitution = /\$\(([^()`]*)\)|`([^`]*)`/gu

/**
 * Replaces each substitution whose script reads a secret with `secretReadMark`, wherever it is,
 * including in an assignment or a double-quoted argument. Like `plainSubstitution`, this ignores
 * quotes and escapes, so a shell wrapper's script keeps its mark, and so do a single-quoted literal
 * such as `echo '$(op read …)'` and an escaped `\$(op read …)`.
 */
const markSecretReads = (text) => text.replace(shellSubstitution, (match, dollar, backtick) => {
  const chain = chainOf({ script: dollar ?? backtick, cwd: null })
  return chain !== null && secretReadsIn(chain).length > 0 ? secretReadMark : match
})

/**
 * Lists the Field Guide events in a PostToolUse Bash call that a zero exit proves ran and
 * succeeded: no `||` anywhere, and only `&&` after the event's command. A secret read may also
 * be piped on or inside a substitution; see `secretReadsIn`. Returns no `gh` or `retrieve` events
 * when their directory is unknown or differs. A secret read acts on the session's directory, so it
 * counts only when the other events, if any, act there too. Loads no module.
 */
const toolEvents = (input) => {
  const command = input.tool_input?.command
  if (typeof command !== 'string' || typeof input.cwd !== 'string' || !mayNameEvent.test(command)) return []
  // A background command returns when it starts, so its result proves nothing.
  if (input.tool_input.run_in_background === true || input.tool_response?.backgroundTaskId !== undefined) return []
  // GH_REPO and GH_HOST change the repository gh acts on.
  if (/\bGH_(?:REPO|HOST)=/u.test(command)) return []
  const chain = chainOf({ script: command, cwd: input.cwd }) ?? []
  if (chain.some(({ next }) => next === '||')) return []
  const found = chain.map((entry, index) => (onlyAfter({ chain, index }) ? eventFor(entry) : null)).filter(Boolean)
  const events = found.every(({ dir }) => dir !== null && dir === found[0].dir) ? found : []
  if (secretReadsIn(chain).length === 0 || (events[0]?.dir ?? input.cwd) !== input.cwd) return events
  return [...events, { event: 'secret-read', dir: input.cwd, repo: null, pullRequest: null, queuedMerge: false, secretRead: true }]
}

// Claude reports failures as PostToolUseFailure; these checks cover the other result shapes.
const commandFailed = (response) => {
  if (typeof response === 'string') return /^(?:Exit code:|Process exited with code) *[1-9]/mu.test(response)
  if (!response || typeof response !== 'object') return false
  return response.interrupted === true || response.is_error === true || response.isError === true
    || [response.exit_code, response.exitCode].some((code) => typeof code === 'number' && code !== 0)
    || (typeof response.error === 'string' && response.error.length > 0)
}

// Codex sends a failed command to PostToolUse too, with a response of any type, so a Codex event
// needs a zero exit: the first exit line of the output text, which precedes the command's own
// output, or a numeric exit code field.
const codexSucceeded = (response) => (typeof response === 'string'
  ? /^(?:Exit code:|Process exited with code) *(\d+)/mu.exec(response)?.[1] === '0'
  : [response?.exit_code, response?.exitCode, response?.metadata?.exit_code].includes(0))

/**
 * Injects one block of event-tagged guidance in a main thread only. A merge that names its PR
 * injects once per PR per session, a secret read once per session, and other events every time.
 * A `gh` or `op` event skips records already in context and spends the session's event
 * allowance. A `retrieve --event` echo shows every tagged record the agent asked for, within the
 * old per-call limit, and is counted but never refused.
 */
const toolOutput = ({ input, events }) => {
  if (typeof input.session_id !== 'string' || !mainThreadFor(input) || !hasGuide()) return {}
  try {
    const repoRoot = events[0].dir
    const origin = events.some(({ repo, pullRequest }) => repo || pullRequest) ? fieldGuide.originOf({ repoRoot }).toLowerCase() : ''
    // A PR URL or `--repo` outside the directory's origin leaves the project unknown.
    if (events.some(({ repo }) => repo && repo.toLowerCase() !== origin)) return {}
    const state = readSessionState(input.session_id)
    // A PR's key names it as host/owner/repo#number, so its number and URL forms match. A queued
    // merge has not happened yet, so it leaves the PR pending. A secret read's key is the event
    // alone, because the state is per session; nothing about the secret reaches it. An echo has
    // no key, so it never spends or skips one.
    const keyFor = (event) => {
      if (event.secretRead) return hashOf(event.event)
      return event.pullRequest && origin && !event.queuedMerge ? hashOf(`${event.event}\0${origin}#${event.pullRequest.number}`) : null
    }
    const keyed = events.map((event) => ({ ...event, key: keyFor(event) }))
    const pending = keyed.filter(({ key }, index) => key === null || (!state.eventKeys.includes(key) && keyed.findIndex((other) => other.key === key) === index))
    if (pending.length === 0) return {}
    const { action, echo, actionEvents } = eventInjections({ repoRoot, state, pending })
    // With nothing tagged, the event records nothing, so a later one can still inject.
    if (!action && !echo) return {}
    const shown = [action, echo].filter(Boolean)
    // Write state before returning text so a failed write never repeats injection. A `gh` or `op`
    // event records its key only when the block showed a record tagged with that event, so a
    // target with nothing new stays pending.
    const shownEvents = action?.events ?? []
    writeSessionState(input.session_id, {
      ...state,
      injectedIds: unique([...state.injectedIds, ...shown.flatMap(({ guidanceIds }) => guidanceIds)]),
      eventKeys: [...state.eventKeys, ...actionEvents.filter(({ key, event }) => key && shownEvents.includes(event)).map(({ key }) => key)],
      sharedIds: unique([...state.sharedIds, ...shown.flatMap(({ sharedIds }) => sharedIds)]),
      eventChars: state.eventChars + (action?.text.length ?? 0),
      echoChars: state.echoChars + (echo?.text.length ?? 0),
    })
    noteLoggedIds(shown.flatMap(({ guidanceIds }) => guidanceIds))
    return { hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: shown.map(({ text }) => text).join('\n\n') } }
  } catch {
    // A failed retrieval, state read, or state write suppresses guidance and records nothing.
    return {}
  }
}

/**
 * Fits `gh` and `op` events and `retrieve --event` echoes in one command separately. The echo
 * shows every tagged record it asks for and is counted apart; a `gh` or `op` event skips records
 * already in context or in the echo, and fits the event allowance left.
 */
const eventInjections = ({ repoRoot, state, pending }) => {
  const inject = (events, limits) => (events.length === 0 ? null : fieldGuide.eventInjection({
    repoRoot,
    events: unique(events.map(({ event }) => event)),
    queuedMerge: events.some(({ queuedMerge }) => queuedMerge),
    mainThread: true,
    ...limits,
  }))
  const echo = inject(pending.filter((event) => event.echo), {})
  const actionEvents = pending.filter((event) => !event.echo)
  const remaining = eventAllowanceChars - state.eventChars
  const action = remaining > 0
    ? inject(actionEvents, { excludeIds: [...state.injectedIds, ...(echo?.guidanceIds ?? [])], maxChars: remaining })
    : null
  return { action, echo, actionEvents }
}

const outputFor = async (input) => {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {}
  if (input.hook_event_name === 'Stop') return {}
  if (!isSupportedHost()) return {}
  if (input.hook_event_name === 'SessionStart') {
    await loadFieldGuide()
    return logged(input, await sessionStartOutput(input))
  }
  if (input.hook_event_name === 'UserPromptSubmit') {
    await loadFieldGuide()
    return logged(input, await promptOutput(input))
  }
  if (input.hook_event_name === 'PostToolUse') {
    const events = toolEvents(input)
    if (events.length === 0) return {}
    if (hostName() === 'codex' ? !codexSucceeded(input.tool_response) : commandFailed(input.tool_response)) return {}
    await loadFieldGuide()
    return logged(input, toolOutput({ input, events }))
  }
  return {}
}

// A PostToolUse call for an unrelated command returns before this, so it logs nothing.
const logged = (input, output) => {
  appendHookLog({ input, output })
  return output
}

let stdin = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => {
  stdin += chunk
})
process.stdin.on('end', async () => {
  let output = {}
  try {
    output = await outputFor(JSON.parse(stdin))
  } catch {
    output = {}
  }
  process.stdout.write(`${JSON.stringify(output)}\n`)
})
process.stdin.resume()
