import assert from 'node:assert/strict'
import test from 'node:test'
import { setupCause } from '../../plugins/workflow-analytics/scripts/setup-errors.mjs'

// The messages bash 5.3, zsh 5.9 and the programs themselves print for the same mistakes, directly and through eval.
const messages = {
  shell: [
    'zsh:1: no matches found: --include=*.ts', '(eval):1: no matches found: docs/*.gif', "ls: cannot access '/data/*.gif': No such file or directory",
    'bash: -c: line 1: syntax error near unexpected token `)\'', 'bash: eval: line 1: syntax error near unexpected token `)\'', "(eval):1: parse error near `)'",
    'bash: -c: line 1: unexpected EOF while looking for matching `"\'', '(eval):1: unmatched "',
    'bash: line 1: ${x!}: bad substitution', '(eval):1: bad substitution', 'zsh:1: read-only variable: status', 'bash: line 1: UID: readonly variable',
  ],
  program: [
    'bash: line 1: convert: command not found', '(eval):1: command not found: convert', '/bin/sh: 1: convert: not found', "ModuleNotFoundError: No module named 'PIL'",
    'Error: spawn ffmpeg ENOENT', "'rg' is not recognized as an internal or external command,", 'env: ‘python’: No such file or directory',
  ],
  permission: ["touch: cannot touch '/opt/a': Permission denied", 'sudo: a password is required', "Error: EACCES: permission denied, open '/opt/a'"],
  readonly: ["mkdir: cannot create directory '/opt/a': Read-only file system"],
  access: ['git@github.com: Permission denied (publickey).', 'curl: (6) Could not resolve host: example.com'],
  browser: ["browserType.launch: Executable doesn't exist at /home/me/chrome", 'chrome: error while loading shared libraries: libnss3.so'],
  storage: ['cp: error writing: No space left on device', 'write failed: Disk quota exceeded'],
  memory: ['fork: Cannot allocate memory', 'FATAL ERROR: JavaScript heap out of memory'],
}

test('a failure names the same setup cause whichever shell reports it', () => {
  for (const [cause, texts] of Object.entries(messages)) {
    for (const text of texts) assert.equal(setupCause(`Exit code 1\nsome output\n${text}\n`), cause, text)
  }
})

test('a failure of the work itself names no setup cause', () => {
  for (const text of [
    'Exit code 1\n3 tests failed', "ls: cannot access '/data/a.gif': No such file or directory", "Error: Cannot find module './export'",
    // Killed on purpose, the agent's own server, and a word that only looks like a display fault.
    'Exit code 137', 'connect ECONNREFUSED 127.0.0.1:5173', 'DISPLAY_NAME is required', 'src/a.ts(3,1): error TS1005: syntax error', '',
  ]) assert.equal(setupCause(text), undefined, text)
})
