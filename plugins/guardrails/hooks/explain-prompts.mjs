#!/usr/bin/env node
// PermissionRequest hook for Claude Code and Codex. It runs only when a shell command is about to
// ask the user for approval. A command that does not start with a comment goes back to the agent
// with a request to explain it, because a phone prompt shows little more than the first lines.
// It never approves a command, and any internal error leaves the normal prompt in charge.
import { readFileSync } from 'node:fs'

const MIN_WORDS = 4
const MESSAGE = 'The user did not decline this. The approval prompt was held back because the command does not say what it is for. Run the same command again, starting with a one- or two-line # comment in plain words: what it does, why it is needed, and what it leaves alone.'

const isExplained = (command) => {
  const [first] = command.trimStart().split('\n')
  return first.startsWith('#') && !first.startsWith('#!') && first.replace(/^#+/u, '').split(/\s+/u).filter(Boolean).length >= MIN_WORDS
}

const isHeldBack = ({ hook_event_name: event, tool_name: tool, tool_input: input }) => {
  if (event !== 'PermissionRequest' || tool !== 'Bash' || typeof input?.command !== 'string') return false
  // Codex asks about network access while the command already runs, so a rerun could repeat its effects.
  if (typeof input.description === 'string' && input.description.startsWith('network-access ')) return false
  // Codex's 1Password rule matches only a plain `op` command, which a comment would break. Codex sets PLUGIN_ROOT.
  if (process.env.PLUGIN_ROOT && /^op\s/u.test(input.command.trimStart())) return false
  return !isExplained(input.command)
}

try {
  if (isHeldBack(JSON.parse(readFileSync(0, 'utf8')))) {
    process.stdout.write(`${JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'deny', message: MESSAGE } } })}\n`)
  }
} catch {
  // Fail open: the user still gets the normal approval prompt.
}
