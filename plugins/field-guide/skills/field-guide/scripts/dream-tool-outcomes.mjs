// How each tool call and turn in a transcript ended. A host's own flags decide it. Text is read only
// against fixed messages, and only the names of an outcome and its setup cause leave this file.
import { setupCause } from './setup-errors.mjs'

export const errorKinds = ['command', 'file', 'mcp', 'denied', 'other']

const commandTools = new Set(['Bash', 'PowerShell'])
const fileTools = new Set(['Read', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit'])

const claudeErrorKind = (name) => {
  if (commandTools.has(name)) return 'command'
  if (fileTools.has(name)) return 'file'
  return String(name).startsWith('mcp__') ? 'mcp' : 'other'
}

// Other failures quote pages and other programs, whose text says nothing about this machine.
const causeOf = (outcome, text) => (outcome === 'command' || outcome === 'file' ? setupCause(text) : undefined)

const textOf = (content) => {
  if (typeof content === 'string') return content
  return Array.isArray(content) ? content.map((part) => part?.text ?? '').join('\n') : ''
}

// The start of a refusal, for rows from before Claude Code recorded `toolDenialKind`.
const claudeRefusal = /^(?:PreToolUse:\S+ hook |Permission to use |Permission for this |The user doesn't want to |Claude requested permissions? to )/u
// A shell call that returned while its command still ran, for rows without a structured result.
const claudeBackground = /^Command (?:running in background with ID|did not complete within|was manually backgrounded)/u
// A nonzero exit Claude Code itself reads as an answer: a search without a match, or a diff.
const claudeAnswers = new Set(['no_match', 'files_differ', 'No matches found', 'Files differ'])
// Structured results without a final outcome, because the command moved to the background.
const claudeOpenEnded = ['backgroundTaskId', 'backgroundOutputPath', 'timedOutAfterMs']

const claudeFailure = ({ row, block, name }) => {
  // A call the user interrupted neither failed nor was refused.
  if (row.toolDenialKind === 'interrupted' || row.toolDenialKind === 'cancelled') return 'unknown'
  return row.toolDenialKind || claudeRefusal.test(textOf(block.content)) ? 'denied' : claudeErrorKind(name)
}

const claudeOutcome = ({ row, block, name }) => {
  // A server tool, such as web search, reports an error as its content's type.
  if (block.is_error === true || /_error$/u.test(block.content?.type)) return claudeFailure({ row, block, name })
  // Claude Code leaves the flag out for most tools unless they fail, as the API's default allows.
  if (block.is_error !== undefined && block.is_error !== false) return 'unknown'
  const result = row.toolUseResult ?? {}
  // Claude Code saw a failure that the command's exit code hides.
  if (result.hiddenRunFailure) return 'command'
  if (claudeAnswers.has(result.exitMeaning ?? result.returnCodeInterpretation)) return 'harmless'
  const open = claudeOpenEnded.some((field) => result[field]) || (commandTools.has(name) && claudeBackground.test(textOf(block.content)))
  return open ? 'unknown' : 'ok'
}

const claudeInterrupt = /^\[Request interrupted by user(?: for tool use)?\]$/u

// A replayed row gets a new row ID and time but keeps its tool-use ID, so the first one counts.
const outcomeList = () => {
  const seen = new Set()
  const list = []
  const add = ({ row, id, outcome, cause }) => {
    if (typeof id === 'string') {
      if (seen.has(id)) return
      seen.add(id)
    }
    list.push({ id, outcome, cause, at: row.timestamp })
  }
  return { list, add }
}

const claudeToolNames = (rows) => {
  const names = new Map()
  for (const { type, message } of rows) {
    if (type !== 'assistant' || !Array.isArray(message?.content)) continue
    for (const block of message.content) if (/tool_use$/u.test(block?.type)) names.set(block.id, block.name)
  }
  return names
}

/** The outcomes of a Claude session's own rows. A call's name can be in a row it copied. */
export const claudeOutcomes = ({ rows, owned }) => {
  const names = claudeToolNames(rows)
  const { list, add } = outcomeList()
  const addBlock = (row, block) => {
    if (/tool_result$/u.test(block?.type)) {
      const outcome = claudeOutcome({ row, block, name: names.get(block.tool_use_id) })
      add({ row, id: block.tool_use_id, outcome, cause: causeOf(outcome, textOf(block.content)) })
    } else if (row.type === 'user' && claudeInterrupt.test(block?.text)) add({ row, id: row.uuid, outcome: 'aborted' })
  }
  // Other rows, such as a saved API request, repeat earlier results without a fork mark.
  for (const row of owned.filter(({ type }) => type === 'user' || type === 'assistant')) {
    const content = row.message?.content
    if (row.isApiErrorMessage === true) add({ row, id: row.uuid, outcome: 'turnError' })
    else if (Array.isArray(content)) for (const block of content) addBlock(row, block)
    else if (content) addBlock(row, { text: content })
  }
  return list
}

const codexErrorKinds = { CommandExecution: 'command', FileChange: 'file', ImageView: 'file', McpToolCall: 'mcp' }
// The start of each fixed message Codex gives for a call that a person, a policy or its reviewer stopped.
const codexRefusal = /^(?:user (?:rejected|cancelled) MCP tool call|MCP tool call (?:requires approval|cancelled|blocked)|This action was rejected due to unacceptable risk|The automatic permission approval review did not finish)/u
const searchCommand = /^(?:rg|grep|egrep|fgrep|git grep)\s/u

// These programs exit with 1 only when nothing matched, and with 2 when they fail.
const searchedInVain = ({ exit_code: exit, parsed_cmd: parsed }) => exit === 1 && Array.isArray(parsed) && parsed.length > 0
  && parsed.every(({ type, cmd } = {}) => type === 'search' && searchCommand.test(cmd))

const codexItemOutcome = (item) => {
  if (item.status === 'declined') return 'denied'
  if (item.status === 'failed') {
    if (searchedInVain(item)) return 'harmless'
    return codexRefusal.test(item.error?.message) ? 'denied' : codexErrorKinds[item.type] ?? 'other'
  }
  if (item.failure) return 'other'
  return item.status === 'completed' ? 'ok' : 'unknown'
}

/**
 * What a completed Codex item says about a tool call, or undefined for one that is no tool call,
 * such as a message. The reader keeps this in place of the item.
 */
export const codexItem = ({ thread_id: thread, item }) => {
  const tool = typeof item?.status === 'string' || item?.type === 'ImageView' || item?.type === 'Extension'
  if (!tool) return undefined
  const outcome = codexItemOutcome(item)
  return { id: item.id, thread, outcome, cause: causeOf(outcome, item.aggregated_output ?? item.stderr ?? '') }
}

// The refusal is quoted inside another message, so its own quote can be escaped.
const scriptRefusal = /\bRejected\(\\?"|(?:patch|exec command) rejected by user/u
const scriptFailure = (text) => {
  if (scriptRefusal.test(text)) return 'denied'
  return text.includes('apply_patch verification failed') ? 'file' : 'other'
}

// The lines after the message quote the patch.
const patchCause = (text) => causeOf('file', /^apply_patch verification failed: .*/mu.exec(text)?.[0] ?? '')

// Rollouts from before completed items give the exit code above the output.
const plainOutcome = (text) => {
  const exit = /^Process exited with code (\d+)$/mu.exec(text.split('\nOutput:\n', 1)[0])?.[1]
  if (exit === undefined) return 'unknown'
  return exit === '0' ? 'ok' : 'command'
}

/**
 * The outcomes of a Codex rollout. Each completed item is one result, also inside a code-mode
 * script. A script adds a result only when it failed and none of its items did. A fork copies its
 * parent's rows with new times, so its items must name its own thread and its turns must have
 * started after it did.
 */
export const codexOutcomes = ({ rows, meta }) => {
  const forkedAt = meta.forked_from_id ? Math.floor(Date.parse(meta.timestamp) / 1000) : null
  const scripts = new Set()
  let copied = forkedAt !== null
  let itemFailed = false

  // Each reads one kind of row and returns its outcome, with a cause where one is known. A row without an outcome is none.
  const ofItem = ({ thread, outcome, cause }) => {
    if (typeof thread === 'string' && thread !== meta.id) return undefined
    itemFailed ||= errorKinds.includes(outcome)
    return { outcome, cause }
  }
  const ofScript = (text) => {
    const state = /^Script (completed|failed|running)\b/u.exec(text)?.[1]
    if (!state) return 'unknown'
    return state === 'failed' && !itemFailed ? scriptFailure(text) : undefined
  }
  const ofResponse = ({ type, name, call_id: id, output }) => {
    if (name === 'exec' && type === 'custom_tool_call') itemFailed = false
    if (/_call$/u.test(type) && (name === 'exec' || name === 'wait')) scripts.add(id)
    if (copied || !/_call_output$/u.test(type)) return undefined
    // The reader has already joined the output's text.
    if (scripts.has(id)) return { outcome: ofScript(output), cause: patchCause(output) }
    const outcome = plainOutcome(output)
    return { outcome, cause: causeOf(outcome, output) }
  }
  const ofEvent = ({ type, started_at: started, error }) => {
    if (type === 'task_started' && forkedAt !== null) copied = !(started >= forkedAt)
    if (copied) return undefined
    if (type === 'turn_aborted') return { outcome: 'aborted' }
    return type === 'task_complete' && error ? { outcome: 'turnError' } : undefined
  }
  const { list, add } = outcomeList()
  // A direct call's output repeats its item, which comes first.
  for (const row of rows) {
    const payload = row.payload ?? {}
    const end = row.item ? ofItem(row.item) : row.type === 'response_item' ? ofResponse(payload) : row.type === 'event_msg' ? ofEvent(payload) : undefined
    if (end?.outcome) add({ row, id: row.item?.id ?? payload.call_id ?? payload.turn_id, ...end })
  }
  return list
}
