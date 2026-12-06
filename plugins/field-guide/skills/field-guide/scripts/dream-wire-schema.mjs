// The closed analytics wire schema shared by the machine serializer and the hub.
import { exact, sessionRowFields } from './dream-sessions.mjs'

const count = (value) => Number.isSafeInteger(value) && value >= 0
const bool = (value) => typeof value === 'boolean'
export const wireDate = (value) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false
  const time = Date.parse(`${value}T12:00:00Z`)
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value
}
const keyed = (value) => typeof value === 'string' && /^k:[0-9a-f]{64}$/u.test(value)
const oneOf = (...values) => (value) => values.includes(value)
const nullable = (validate) => (value) => value === null || validate(value)
const listOf = (validate) => (value) => Array.isArray(value) && Object.getPrototypeOf(value) === Array.prototype
  && Reflect.ownKeys(value).length === value.length + 1 && value.every(validate)
const recordId = (value) => typeof value === 'string' && /^guidance:v1:[0-9a-f]{64}$/u.test(value)
const countsOf = (...keys) => (value) => exact(value, Object.fromEntries(keys.map((key) => [key, count])))

const host = oneOf('claude', 'codex')
const source = oneOf('personal', 'work')
const pick = (fields, names) => Object.fromEntries(names.map((name) => [name, fields[name]]))

/** The closed field list of each row kind. */
const rowKinds = {
  session: {
    kind: oneOf('session'),
    ...pick(sessionRowFields, ['host', 'sessionKind', 'source', 'guidance', 'typedPrompts', 'turns', 'tools', 'wallMinutes', 'transcriptRows', 'models']),
    date: wireDate, session: keyed,
  },
  'review-round': {
    kind: oneOf('review-round'), id: keyed, date: wireDate, host, session: keyed, reviewKind: oneOf('council', 'sol-loop'), run: keyed, round: count, pr: nullable(keyed),
    findings: countsOf('blocker', 'should', 'nit'), newFindings: countsOf('blocker', 'should'),
    preventable: countsOf('docs-drift', 'pr-claims', 'viewport-a11y', 'tests-without-fix'), verdict: nullable(oneOf('approve', 'changes')),
  },
  delegate: {
    kind: oneOf('delegate'), id: keyed, date: wireDate, host, session: keyed, task: keyed, role: oneOf('review', 'implementation', 'design', 'research', 'test', 'general'),
    group: oneOf('review', 'work'), provider: oneOf('claude', 'codex', 'antigravity', 'other'), native: bool, remote: bool, restart: bool,
  },
  'follow-up': {
    kind: oneOf('follow-up'), id: keyed, date: wireDate, host, task: keyed, role: oneOf('review', 'implementation', 'design', 'research', 'test', 'general'),
    n: count, mode: oneOf('queue', 'steer'), afterHandback: bool, chars: count, source, send: keyed,
  },
  'delegate-cancel': { kind: oneOf('delegate-cancel'), id: keyed, date: wireDate, task: keyed },
  'other-send': { kind: oneOf('other-send'), id: keyed, date: wireDate, send: keyed },
  prompt: { kind: oneOf('prompt'), date: wireDate, session: keyed, sharedGuidance: nullable(listOf(recordId)), projectGuidance: nullable(count) },
  day: {
    kind: oneOf('day'), date: wireDate, interactiveSessions: count, eligibleSessions: count, typedPrompts: count, eligiblePrompts: count, scheduledRuns: count,
    excluded: countsOf('opening', 'outside-sources'), store: countsOf('active', 'candidate', 'standing', 'suppressed'), guidance: sessionRowFields.guidance,
  },
  'escaped-fixes': { kind: oneOf('escaped-fixes'), date: wireDate, week: (value) => typeof value === 'string' && /^\d{4}-W(?:0[1-9]|[1-4]\d|5[0-3])$/u.test(value), fixes: count, reviewed: count, pending: count },
}

// The row as the plain JSON value its text would hold. Checking this copy, not the value passed in,
// means a getter, a proxy, or a toJSON cannot change the text after the check.
const plainCopy = (value) => {
  try {
    const text = JSON.stringify(value)
    return text === undefined ? undefined : JSON.parse(text)
  } catch {
    throw new Error('wire row cannot be written as JSON')
  }
}

/**
 * Serializes one wire row as JSON text, or throws. The row's JSON must match its kind's field list
 * exactly; the error names the kind and the first field that fails, never a value.
 */
export const serializeRow = (value) => {
  const row = plainCopy(value)
  const kind = row?.kind
  const fields = Object.hasOwn(rowKinds, kind) ? rowKinds[kind] : null
  if (!fields) throw new Error('wire row of an unknown kind')
  if (!exact(row, fields)) {
    const field = Reflect.ownKeys(row).find((name) => !Object.hasOwn(fields, name) || !fields[name](row[name])) ?? Object.keys(fields).find((name) => !Object.hasOwn(row, name))
    throw new Error(`wire row ${kind} fails at ${String(field)}`)
  }
  return JSON.stringify(row)
}

export const maxIngestBytes = 2 * 1024 * 1024
export const ledgerDays = 180
export const envelopeDays = 14

/** Both the outbox and the hub validate the exact bytes accepted at the wire boundary. */
export const serializeEnvelope = (value) => {
  const envelope = plainCopy(value)
  if (!exact(envelope, { date: wireDate, rows: Array.isArray })) throw new Error('invalid ingest envelope')
  const { date, rows } = envelope
  const encoded = rows.map(serializeRow)
  if (rows.some((row) => row.date !== date) || rows.filter((row) => row.kind === 'day').length !== 1) {
    throw new Error('ingest envelope must contain one day row and only rows for its date')
  }
  const text = `{"date":"${date}","rows":[${encoded.join(',')}]}`
  if (Buffer.byteLength(text) > maxIngestBytes) throw new Error('ingest envelope exceeds the size limit')
  return text
}
