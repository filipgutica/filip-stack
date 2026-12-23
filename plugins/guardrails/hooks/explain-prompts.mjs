#!/usr/bin/env node
// PermissionRequest hook for Claude Code. It runs only when a shell command is about to ask the user
// for approval, before the command starts. A command that does not open with a comment goes back to the
// agent with a request to explain it, because a phone prompt shows little more than the first lines.
// It never approves a command, and any internal error leaves the normal prompt in charge.
import { readFileSync } from 'node:fs'

const MESSAGE = 'The user did not decline this. The approval prompt was held back because the command does not say what it is for. Run the same command again, starting with a one- or two-line # comment in plain words: what it does, why it is needed, and what it leaves alone.'

const isExplained = (command) => /^\s*#(?!!)[^\S\n]*\S/u.test(command)

const isHeldBack = ({ hook_event_name: event, tool_name: tool, tool_input: input }) => {
  // Codex loads the same hooks file and sets PLUGIN_ROOT. A leading comment there can stop its policy
  // rules from matching, and it also asks after a command has partly run, so its prompts pass through.
  if (process.env.PLUGIN_ROOT) return false
  return event === 'PermissionRequest' && tool === 'Bash' && typeof input?.command === 'string' && !isExplained(input.command)
}

try {
  if (isHeldBack(JSON.parse(readFileSync(0, 'utf8')))) {
    process.stdout.write(`${JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'deny', message: MESSAGE } } })}\n`)
  }
} catch {
  // Fail open: the user still gets the normal approval prompt.
}
