import { isDeepStrictEqual } from 'node:util'
import schema from '../schema.json' with { type: 'json' }

// Keep errors independent of the rejected input. Even a field name could be a secret.
function requireValid(condition, message = 'Invalid thread record field') {
  if (!condition) throw new Error(message)
}

const unsafeText = /[\p{Cc}\p{Cs}\p{Bidi_Control}\u2028\u2029\u200b\ufeff]/u
// High-signal checks supplement the author's responsibility to summarize safely.
const privateText = [
  /\b(?:gh[pousr]_|github_pat_|npm_|sk-|xox[baprs]-)[a-zA-Z0-9_-]{16,}/iu,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/u,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/u,
  /\bbearer\s+[\w+./=-]{12,}/iu,
  /\b[Bb][Aa][Ss][Ii][Cc]\s+(?=\S*[A-Z\d=])[\w+/=]{12,}/u,
  /(?:^|[^a-z0-9])(?:password|passwd|api[ _-]?key|(?:access[ _-]?)?token|(?:client[ _-]?)?secret(?:[ _-](?:access[ _-])?key)?|authorization)\s*[:=]\s*\S/iu,
  /[^\s/:@]+:[^\s/@]+@[^\s/@]+/u,
  /[a-z][a-z0-9+.-]*:\/\/(?:[^\s/?#@]*@|[^\s?]*\?\S)/iu,
  /^(?:user|assistant|system):\s|<\/?(?:user|assistant|system)>|BEGIN (?:RAW )?PROMPT/iu,
]

function checkText(value) {
  requireValid(!unsafeText.test(value) && !privateText.some(pattern => pattern.test(value)), 'Unsafe thread record text')
}

function checkLink(value) {
  let parsed, decoded
  try {
    parsed = new URL(value)
    decoded = decodeURIComponent(value)
  } catch {
    throw new Error('Invalid thread record link')
  }
  checkText(decoded)
  if (parsed.protocol === 't3-thread:') {
    requireValid(parsed.href === value && /^t3-thread:\/\/v2\/[\w.:-]+\/[\w.:+-]+$/u.test(decoded), 'Invalid thread link')
  }
}

// Interpret only the field types in the bundled, trusted schema. The entry kind
// constraints and references between entries are checked separately below.
const patterns = new Map(Object.values(schema.definitions)
  .filter(rule => rule.pattern)
  .map(rule => [rule, new RegExp(rule.pattern, 'u')]))

function checkString(value, rule) {
  requireValid(typeof value === 'string' && [...value].length <= rule.maxLength)
  requireValid(patterns.get(rule).test(value))
  checkText(value)
  if (rule === schema.definitions.timestamp) {
    requireValid(Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value, 'Invalid record date')
  }
  if (rule === schema.definitions.url) checkLink(value)
}

function checkObject(value, rule) {
  requireValid(value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype)
  for (const key of rule.required ?? []) requireValid(Object.hasOwn(value, key))
  for (const [key, item] of Object.entries(value)) {
    requireValid(Object.hasOwn(rule.properties, key), 'Unexpected thread record field')
    checkField(item, rule.properties[key])
  }
}

function checkField(value, rule) {
  if (rule.$ref) return checkField(value, schema.definitions[rule.$ref.split('/').at(-1)])
  if (rule.enum) return requireValid(rule.enum.includes(value))
  if ('const' in rule) return requireValid(value === rule.const)
  if (rule.type === 'object') return checkObject(value, rule)
  if (rule.type === 'string') return checkString(value, rule)
  if (rule.type === 'integer') return requireValid(Number.isSafeInteger(value) && value >= rule.minimum)
  requireValid(rule.type === 'array' && Array.isArray(value))
  requireValid(value.length >= (rule.minItems ?? 0) && value.length <= rule.maxItems)
  for (const item of value) checkField(item, rule.items)
}

function checkEntry(entry, previous) {
  requireValid((entry.kind === 'review-round') === Boolean(entry.review))
  requireValid((entry.kind === 'council') === Boolean(entry.council))
  requireValid(!entry.agent || entry.kind === 'agent')
  const { startedAt, endedAt } = entry.agent ?? {}
  if (startedAt && endedAt) requireValid(startedAt <= endedAt, 'Agent end precedes start')
  if (entry.supersedes) {
    requireValid(previous.get(entry.supersedes)?.kind === entry.kind, 'Expected an earlier entry of the same kind')
  }
}

export function validateRecord(record, environmentId, threadId) {
  checkObject(record, schema)
  requireValid(record.environmentId === environmentId && record.threadId === threadId, 'Wrong thread record')
  const previous = new Map()
  const prompts = new Set()
  for (const entry of record.entries) {
    requireValid(!previous.has(entry.id), 'Duplicate record ID')
    if (entry.kind === 'prompt') {
      const message = entry.refs?.messageId ?? entry.id
      requireValid(!prompts.has(message), 'Duplicate prompt message')
      prompts.add(message)
    }
    checkEntry(entry, previous)
    previous.set(entry.id, entry)
  }
  return record
}

export function appendRecord(record, environmentId, threadId, entries) {
  requireValid(Array.isArray(entries) && entries.length > 0 && entries.length <= schema.properties.entries.maxItems, 'Expected a batch of entries')
  if (record !== null) validateRecord(record, environmentId, threadId)
  const updatedAt = new Date().toISOString()
  const history = new Map(record?.entries.map(entry => [entry.id, entry]))
  for (const update of entries) {
    requireValid(update !== null && typeof update === 'object' && Object.getPrototypeOf(update) === Object.prototype)
    const prior = history.get(update.id)
    // An omitted timestamp on retry means the original time, even after resume.
    const entry = { at: prior?.at ?? updatedAt, ...update }
    if (prior) requireValid(isDeepStrictEqual(prior, entry), 'ID already used. Supply a new ID and supersedes.')
    else history.set(entry.id, entry)
  }
  if (history.size === record?.entries.length) return record
  return validateRecord({
    schema: 1, environmentId, threadId, updatedAt,
    revision: (record?.revision ?? 0) + 1,
    entries: [...history.values()],
  }, environmentId, threadId)
}
