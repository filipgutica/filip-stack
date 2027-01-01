// Which failed commands and file calls name a gap in the machine's setup, such as a missing program.
// Only a cause's name leaves this file, never the text it was read from.
export const setupCauses = ['shell', 'program', 'permission', 'readonly', 'access', 'browser', 'storage', 'memory']

// A shell names itself at the start of a line. Claude Code runs commands through eval, which zsh calls `(eval)`.
const shell = String.raw`^(?:\(eval\)|(?:\S*\/)?(?:ba|z|da)?sh):`
// A failed command can also print a file or a search result that quotes an error. A message counts only where a program
// puts it: at the start of a line, or after the program's name and a colon. A search result has no space after its colons.
const said = (message) => String.raw`^\s*(?:<tool_use_error>)?(?:(?:[^\s:]+(?: [^\s:]+){0,3}: |npm (?:error|ERR!) |\S*sh:\d+: |\(eval\):\d+: )(?:.*[\s:])?)?(?:${message})`
const ends = String.raw`(?:[.,:]|\s?\(|$)`
const any = (...sources) => new RegExp(sources.join('|'), 'imu')

// The first match wins, so a cause that explains a later one comes before it.
const patterns = [
  ['storage', any(said(`(?:No space left on device|Disk quota exceeded|ENOSPC|EDQUOT)${ends}`))],
  ['memory', any(said(`(?:Cannot allocate memory|ENOMEM|JavaScript heap out of memory)${ends}`))],
  ['browser', any(said(String.raw`(?:cannot open display|Missing X server|Executable doesn't exist at|No usable sandbox|error while loading shared libraries)\b`))],
  ['access', any(said(String.raw`Permission denied \(publickey|Host key verification failed|could not read Username|To get started with GitHub CLI|Could not resolve host|getaddrinfo E(?:NOTFOUND|AI_AGAIN)|(?:connect )?ENETUNREACH|Network is unreachable`))],
  // zsh stops at a wildcard without a match. bash passes it on, and the program then fails on the same wildcard.
  ['shell', any(
    String.raw`${shell}.*(?:syntax error|parse error|unexpected EOF|bad substitution|bad pattern|no matches found|unmatched |unrecognized modifier|read-?only variable)`,
    String.raw`^[\w.-]+: .*\*.*: No such file or directory`,
  )],
  ['program', any(
    String.raw`${shell}.*(?:command not found|\d: \S+: not found$)`, String.raw`^\S+\s?: .*is not recognized as (?:an internal|the name)`, `^'.*' is not recognized as an internal`,
    said(String.raw`spawn \S+ ENOENT\b`), '^ModuleNotFoundError: ', '^env: .*: No such file or directory$',
  )],
  ['readonly', any(said(`(?:Read-only file system|EROFS)${ends}`))],
  ['permission', any(said(`(?:Permission denied|Operation not permitted|EACCES|EPERM)${ends}`), '^sudo: (?:a password|a terminal|no tty)')],
]

/** The cause a failure's text names, or undefined. It is a minimum: a command can hide its own failure. */
export const setupCause = (text) => patterns.find(([, pattern]) => pattern.test(text))?.[0]
