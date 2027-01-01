// Which failed commands and file calls name a gap in the machine's setup, such as a missing program.
// Only a cause's name leaves this file, never the text it was read from.
export const setupCauses = ['shell', 'program', 'permission', 'readonly', 'access', 'browser', 'storage', 'memory']

// A shell names itself at the start of a line. Claude Code runs commands through eval, which zsh calls `(eval)`.
const shell = String.raw`^(?:\(eval\)|(?:\S*\/)?(?:ba|z|da)?sh):`

// The first match wins, so a cause that explains a later one comes before it.
const patterns = [
  ['storage', /\bNo space left on device\b|\bDisk quota exceeded\b|\bE(?:NOSPC|DQUOT)\b/u],
  ['memory', /\bCannot allocate memory\b|\bENOMEM\b|\bJavaScript heap out of memory\b/u],
  ['browser', /\b[Cc]annot open display\b|\bMissing X server\b|\bExecutable doesn't exist at\b|\bNo usable sandbox\b|\berror while loading shared libraries\b/u],
  ['access', /\bPermission denied \(publickey|\bHost key verification failed\b|\bcould not read Username\b|\bgh auth login\b|\bCould not resolve host\b|\bE(?:NOTFOUND|AI_AGAIN|NETUNREACH)\b|\bNetwork is unreachable\b/u],
  // zsh stops at a wildcard without a match. bash passes it on, and the program then fails on the same wildcard.
  ['shell', new RegExp(String.raw`${shell}.*(?:syntax error|parse error|unexpected EOF|bad substitution|bad pattern|no matches found|unmatched |unrecognized modifier|read-?only variable)|cannot (?:access|open|stat) '[^'\n]*\*[^'\n]*'`, 'mu')],
  ['program', new RegExp(String.raw`${shell}.*(?:command not found|\d: \S+: not found$)|\bis not recognized as (?:an internal|the name)|\bspawn \S+ ENOENT\b|^ModuleNotFoundError: |^env: .*: No such file or directory$`, 'mu')],
  ['readonly', /\bRead-only file system\b|\bEROFS\b/iu],
  ['permission', /\bPermission denied\b|\bE(?:ACCES|PERM)\b|\bOperation not permitted\b|\bsudo: (?:a password|a terminal|no tty)\b/iu],
]

/** The cause a failure's text names, or undefined. It is a minimum: a command can hide its own failure. */
export const setupCause = (text) => patterns.find(([, pattern]) => pattern.test(text))?.[0]
