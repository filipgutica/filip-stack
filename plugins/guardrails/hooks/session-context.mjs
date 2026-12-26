#!/usr/bin/env node
// A hook can have a different environment from the tool sandbox. Report only
// observations, never infer permissions or sign-in from an installed program.
import { accessSync, constants, lstatSync, readFileSync, statSync } from 'node:fs'
import { delimiter, dirname, isAbsolute, join } from 'node:path'

const codex = Boolean(process.env.PLUGIN_ROOT)
const host = codex ? 'Codex' : process.env.CLAUDE_PLUGIN_ROOT && 'Claude'
const localPath = (path) => typeof path === 'string' && isAbsolute(path) && !/^[/\\]{2}/u.test(path)
const markerLocation = (depth) => depth ? `${depth} level${depth === 1 ? '' : 's'} up` : 'here'

// A Git file can mark a linked worktree or a submodule. A directory can
// belong to an independent clone. Neither establishes where edits are safe.
const checkout = (cwd) => {
  if (process.env.GIT_DIR || !localPath(cwd)) return 'Git root unknown'
  let dir = cwd
  for (let depth = 0; depth < 24; depth++) {
    const marker = lstatSync(join(dir, '.git'), { throwIfNoEntry: false })
    if (marker?.isFile()) return `Git file ${markerLocation(depth)}`
    if (marker?.isDirectory()) return `Git directory ${markerLocation(depth)}`
    if (marker || dir === dirname(dir)) break
    dir = dirname(dir)
  }
  return 'Git root unknown'
}

const executable = (path) => {
  try {
    accessSync(path, constants.X_OK)
    return statSync(path).isFile()
  } catch {
    return false
  }
}

const available = () => {
  const dirs = (process.env.PATH ?? '').split(delimiter).filter(localPath).slice(0, 32)
  const extensions = process.platform === 'win32' ? ['.exe', '.cmd', '.bat'] : ['']
  const names = ['git', 'gh', 'rg', 'node', 'pnpm', 'python3', 'bash', 'pwsh', 'docker']
  return names.filter((name) => dirs.some((dir) => extensions.some((ext) => executable(join(dir, name + ext)))))
}

try {
  const input = JSON.parse(readFileSync(0, 'utf8'))
  if (host && input.hook_event_name === 'SessionStart' && ['startup', 'resume', 'clear', 'compact'].includes(input.source)) {
    const facts = [
      `${host} hook on ${process.platform}. ${checkout(input.cwd)}.`,
      `Seen on hook PATH: ${available().join(', ') || 'none of the tools checked'}.`,
      codex && process.env.CODEX_SANDBOX_NETWORK_DISABLED === '1' && 'Hook reports network disabled.',
      'Check live tool restrictions, grants and required sign-in on the target before relying on access.',
    ]
    const additionalContext = facts.filter(Boolean).join(' ')
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext } }))
  }
} catch {
  // Unavailable context must never interrupt a session or change its permissions.
}
