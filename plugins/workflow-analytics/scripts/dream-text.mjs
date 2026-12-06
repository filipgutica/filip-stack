// Text scrubbing and byte measures shared by the dream plan and the nightly job. Nothing here
// reads or writes files.
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'

// Text that this version writes for the first time, such as a consolidation's replacement, an
// operation's reason, or a proposal, also refuses a query string or user information in a URL of
// any scheme, and a home directory without a trailing separator. A query is a `?` and more text
// in a token that starts with a scheme and a colon, with or without `//`, as in `mailto:a?b`.
// Windows ignores the case of Users, so a drive-rooted home, such as C:\users\<name>, WSL's
// /mnt/c/USERS/<name>, or /mnt/c/home/<name>, matches in any case. Stored records keep the
// patterns above, which released versions wrote, so their stores stay valid.
export const additionalUnsafeTextPatterns = [
  { pattern: /[a-z][a-z0-9+.-]*:[^\s?]*\?\S/iu, reason: 'URL query string' },
  { pattern: /[a-z][a-z0-9+.-]*:\/\/[^\s/?#@]*@/iu, reason: 'URL user information' },
  { pattern: /(?<![\w.-])\/(?:Users|home)\/[^/\s]+/u, reason: 'absolute home-directory path' },
  { pattern: /(?:\/mnt\/[a-z]\/(?:users|home)|[a-z]:[\\/]users)[\\/][^\\/\s]+/iu, reason: 'absolute home-directory path' },
]

// Output redaction stands alone in the reader kit. The hub keeps the patterns for released
// stores in portable-schema.mjs. Callers shorten home paths before or after this step.
const unsafeOutputTextPatterns = [
  { pattern: /https:\/\/[^\s?]+\?[^\s]*/iu, reason: 'URL query string' },
  { pattern: /%[0-9a-f]{2}/iu, reason: 'percent-encoded source text' },
  { pattern: /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----/u, reason: 'private key' },
  { pattern: /\b(?:github_pat_|gh[pousr]_|AKIA)[A-Za-z0-9_]{12,}\b/u, reason: 'credential token' },
  { pattern: /\bsk-[A-Za-z0-9_-]{20,}\b/u, reason: 'credential token' },
  { pattern: /\b(?:password|passwd|access[_-]?token|api[_-]?key|client[_-]?secret)\s*[:=]\s*[^\s,;]+/iu, reason: 'credential assignment' },
  { pattern: /^(?:user|assistant|system):\s+/imu, reason: 'raw transcript marker' },
  { pattern: /<(?:user|assistant|system)>|BEGIN (?:RAW )?PROMPT/iu, reason: 'raw prompt marker' },
  ...additionalUnsafeTextPatterns.filter(({ reason }) => reason !== 'absolute home-directory path'),
]

// Every marker that opens a raw prompt block or closes a tag block.
const rawBlockMarker = /<(\/?)(user|assistant|system)>|BEGIN (?:RAW )?PROMPT/giu
const rawBlockEvent = ([, slash, tag]) => {
  if (tag) return slash ? { closes: tag.toLowerCase() } : { opens: tag.toLowerCase() }
  return { opens: 'prompt' }
}
// A prompt block closes only at a line of its own that holds END, in capitals.
const promptBlockEnd = /^END(?: (?:RAW )?PROMPT)?$/u

// Drops each line that starts inside a raw prompt block. The markers are read in order across
// lines, and a block closes only at the closing marker of the innermost open block, so a block
// that never closes runs to the end of the text. A line where a block opens stays, and the line
// redaction replaces it.
const withoutRawBlockBodies = (lines) => {
  const open = []
  return lines.filter((line) => {
    const outside = open.length === 0
    // The END line starts inside the block, so it is dropped too.
    if (open.at(-1) === 'prompt' && promptBlockEnd.test(line.trim())) {
      open.pop()
      return false
    }
    for (const match of line.matchAll(rawBlockMarker)) {
      const { opens, closes } = rawBlockEvent(match)
      if (opens) open.push(opens)
      else if (closes && open.at(-1) === closes) open.pop()
    }
    return outside
  })
}

// Removes each private key block and each raw prompt block whole, and replaces each other line
// that holds unsafe text, for output that reaches a model but is never stored.
export const redactUnsafeText = (text) => withoutRawBlockBodies(text
  .replace(/-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z ]+ )?PRIVATE KEY-----|$)/gu, '[redacted private key]')
  .split('\n'))
  .map((line) => {
    const unsafe = unsafeOutputTextPatterns.find(({ pattern }) => pattern.test(line))
    return unsafe ? `[redacted ${unsafe.reason}]` : line
  })
  .join('\n')


export const sha256Hex = (text) => createHash('sha256').update(text).digest('hex')

// Raise when the scrub or the eligibility rules change what a request body may hold: open bodies
// built under an older version are then dropped unsent.
export const scrubVersion = 4

export const jsonBytes = (text) => Buffer.byteLength(JSON.stringify(text))

// Replaces the guide root and any home directory with placeholders, so no output names a local
// path. In JSON a bare home directory, the form the new-text guard also refuses, ends at a quote
// or an escape, and a backslash appears escaped; in plain text it is single. As in the guard, a
// drive-rooted home, such as C:\users\<name>, /mnt/c/USERS/<name>, or /mnt/c/home/<name>, matches
// in any case.
export const scrubPaths = ({ text, guideRoot }) => text
  .replaceAll(guideRoot, '<guide-root>')
  .replaceAll(homedir(), '~')
  .replace(/(?:\/mnt\/[a-z]\/(?:users|home)|[a-z]:(?:\\\\?|\/)users)(?:\\\\?|\/)[^\\/\s"]+/giu, '~')
  .replace(/\/(?:Users|home)\/[^/\s"]+\//gu, '~/')
  .replace(/(?<![\w.-])\/(?:Users|home)\/[^/\s"\\]+/gu, '~')

// The longest start of text whose JSON string fits in maxBytes, never splitting a surrogate pair.
export const cutToJsonBytes = ({ text, maxBytes }) => {
  if (jsonBytes(text) <= maxBytes) return text
  let [low, high] = [0, text.length]
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (jsonBytes(text.slice(0, middle)) <= maxBytes) low = middle
    else high = middle - 1
  }
  return /[\uD800-\uDBFF]$/u.test(text.slice(0, low)) ? text.slice(0, low - 1) : text.slice(0, low)
}

// A fenced block runs to its closing fence or, when it never closes, to the end of the text.
const codeBlocks = /```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)/gu

// Patterns that identify a person, a customer, or a system. They are replaced in every payload
// field, before any length cut.
const workPatterns = [
  { pattern: /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/gu, label: '[email]' },
  { pattern: /\b[a-z][a-z0-9+.-]*:\/\/\S+/giu, label: '[url]' },
  { pattern: /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/giu, label: '[uuid]' },
  { pattern: /\b(?:\d{1,3}\.){3}\d{1,3}\b/gu, label: '[ip]' },
  // A compressed IPv6 address, such as fe80::1 or ::1, but not a name such as std::vector. It runs
  // before the full form, which would take only the part after `::`.
  { pattern: /(?<![\w:])(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4})*::(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4})*)?|::[0-9a-f]{1,4}(?::[0-9a-f]{1,4})*)(?![\w:])/giu, label: '[ip]' },
  { pattern: /\b(?:[0-9a-f]{1,4}:){2,7}[0-9a-f]{1,4}\b/giu, label: '[ip]' },
  { pattern: /\d{6,}/gu, label: '[number]' },
]

export const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')

const denyPattern = (denyTerms) => (denyTerms.length === 0
  ? null
  : new RegExp(denyTerms.map(escapeRegExp).join('|'), 'giu'))

/** Replaces customer and system identifiers, and each deny term, with placeholders. */
const scrubIdentifiers = ({ text, denyTerms }) => {
  const deny = denyPattern(denyTerms)
  const scrubbed = workPatterns.reduce((value, { pattern, label }) => value.replace(pattern, label), text)
  return deny ? scrubbed.replace(deny, '[term]') : scrubbed
}

/** Whether work text names something a shared record must not: a deny term, a ticket key, a URL, an email, or a scrub placeholder. */
export const namesWorkContext = ({ text, denyTerms }) => {
  const deny = denyPattern(denyTerms)
  return Boolean(deny?.test(text))
    || /\[(?:term|url|email|uuid|ip|number)\]/u.test(text)
    || /\b[A-Z][A-Z0-9]+-\d+\b/u.test(text)
    || /\b[a-z][a-z0-9+.-]*:\/\/\S+/iu.test(text)
    || /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/u.test(text)
}

/**
 * Scrubs one payload field whole: code blocks removed, unsafe lines redacted, home paths
 * shortened, and identifiers and deny terms replaced. Only then may the caller cut it, so a cut
 * never splits a block the scrub would have removed.
 */
export const scrubField = ({ text, guideRoot, denyTerms }) => {
  const redacted = redactUnsafeText(text.replace(codeBlocks, '[code removed]'))
  return scrubIdentifiers({ text: scrubPaths({ text: redacted, guideRoot }), denyTerms })
}
