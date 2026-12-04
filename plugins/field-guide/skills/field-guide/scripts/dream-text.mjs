// Text scrubbing and byte measures shared by the dream plan and the nightly job. Nothing here
// reads or writes files.
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { redactUnsafeText } from './field-guide.mjs'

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
