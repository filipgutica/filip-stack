// The closed analytics wire schema shared by the machine serializer and the hub.
import { exact, modelName, sessionRowFields } from './dream-sessions.mjs'
import { errorKinds } from './dream-tool-outcomes.mjs'
import { setupCauses } from './setup-errors.mjs'

const count = (value) => Number.isSafeInteger(value) && value >= 0
const bool = (value) => typeof value === 'boolean'
export const wireDate = (value) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false
  const time = Date.parse(`${value}T12:00:00Z`)
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value
}
export const collectorRelease = (value) => value === 'unknown' || (typeof value === 'string' && /^(?:0|[1-9]\d{0,4})(?:\.(?:0|[1-9]\d{0,4})){2}$/u.test(value))
const keyed = (value) => typeof value === 'string' && /^k:[0-9a-f]{64}$/u.test(value)
const oneOf = (...values) => (value) => values.includes(value)
const nullable = (validate) => (value) => value === null || validate(value)
const countsOf = (...keys) => (value) => exact(value, Object.fromEntries(keys.map((key) => [key, count])))

// A handoff can include prompts from earlier days. Each multi-prompt session contributes
// at least two; with no such sessions the total must match the one-prompt count exactly.
const handoffCounts = countsOf('sessions', 'prompts', 'onePrompt')
const handoffs = (value) => {
  if (!handoffCounts(value)) return false
  const { sessions, prompts, onePrompt } = value
  if (onePrompt > sessions || prompts > 2_147_483_647) return false
  return sessions === onePrompt ? prompts === sessions : prompts >= sessions * 2 - onePrompt
}

// Every result has one outcome, so those named here cannot exceed the results.
const reliabilityFields = { results: count, unknown: count, harmless: count, errors: countsOf(...errorKinds), turnErrors: count, abortedTurns: count }
// Collectors from before setup causes leave them out. Only a failed command or file call can have one.
const sumOf = (values) => values.reduce((sum, n) => sum + n, 0)
const reliability = (value) => {
  const hasCauses = Object.hasOwn(value ?? {}, 'causes')
  if (!exact(value, hasCauses ? { ...reliabilityFields, causes: countsOf(...setupCauses) } : reliabilityFields)) return false
  const { results, unknown, harmless, errors, causes } = value
  return results <= 2_147_483_647 && sumOf([unknown, harmless, ...Object.values(errors)]) <= results
    && (!hasCauses || sumOf(Object.values(causes)) <= errors.command + errors.file)
}

export const validT3Counts = countsOf('evals', 'reviews', 'access', 'delivery', 'other', 'accepted', 'declined')

const host = oneOf('claude', 'codex')
const source = oneOf('personal', 'work')
export const pick = (fields, names) => Object.fromEntries(names.map((name) => [name, fields[name]]))

export const reviewKinds = ['review-panel', 'review-loop']
export const outcomeKeys = ['accepted', 'rejected', 'duplicate', 'unrelated', 'regression']
const outcomeFields = Object.fromEntries(outcomeKeys.map((key) => [key, (value) => count(value) && value <= 99]))
export const preventableThemes = ['docs-drift', 'pr-claims', 'viewport-a11y', 'tests-without-fix']

/** The closed field list of each row kind. */
const rowKinds = {
  session: {
    kind: oneOf('session'),
    ...pick(sessionRowFields, ['host', 'sessionKind', 'source', 'typedPrompts', 'turns', 'tools', 'wallMinutes', 'transcriptRows', 'models']),
    date: wireDate, session: keyed,
  },
  'review-round': {
    kind: oneOf('review-round'), id: keyed, date: wireDate, host, session: keyed, reviewKind: oneOf(...reviewKinds), run: keyed, round: count, pr: nullable(keyed),
    findings: countsOf('blocker', 'should', 'nit'), newFindings: countsOf('blocker', 'should'),
    preventable: countsOf(...preventableThemes), verdict: nullable(oneOf('approve', 'changes')),
  },
  // A loop's arbiter. `run` is null when nothing in its brief names the loop.
  'review-arbiter': { kind: oneOf('review-arbiter'), id: keyed, date: wireDate, host, session: keyed, run: nullable(keyed), model: modelName },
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
  day: {
    kind: oneOf('day'), date: wireDate, interactiveSessions: count, eligibleSessions: count, typedPrompts: count, eligiblePrompts: count, scheduledRuns: count,
    excluded: countsOf('opening', 'outside-sources'), collectorRelease,
  },
  'escaped-fixes': { kind: oneOf('escaped-fixes'), date: wireDate, week: (value) => typeof value === 'string' && /^\d{4}-W(?:0[1-9]|[1-4]\d|5[0-3])$/u.test(value), fixes: count, reviewed: count, pending: count },
}

// Saved days without these fields must still validate when the outbox retries them.
const optionalFields = {
  day: { t3: nullable(validT3Counts), t3Windows: nullable(validT3Counts), handoffs },
  session: { reliability },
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
const serializeRow = (value) => {
  const row = plainCopy(value)
  const kind = row?.kind
  let fields = Object.hasOwn(rowKinds, kind) ? rowKinds[kind] : null
  for (const [name, validate] of Object.entries(optionalFields[kind] ?? {})) {
    if (Object.hasOwn(row, name)) fields = { ...fields, [name]: validate }
  }
  if (kind === 'review-round' && row.reviewKind === 'review-loop' && Object.hasOwn(row, 'outcomes')) {
    fields = { ...fields, outcomes: nullable((value) => exact(value, outcomeFields)) }
  }
  if (kind === 'review-round' && row.reviewKind === 'review-loop' && Object.hasOwn(row, 'models')) {
    fields = { ...fields, models: (value) => exact(value, { lead: modelName, builder: nullable(modelName), reviewer: modelName }) }
  }
  if (!fields) throw new Error('wire row of an unknown kind')
  if (!exact(row, fields)) {
    const field = Object.keys(fields).find((name) => !fields[name](row[name]))
    throw new Error(field ? `wire row ${kind} fails at ${field}` : `wire row ${kind} has unexpected fields`)
  }
  return JSON.stringify(row)
}

export const maxIngestBytes = 2 * 1024 * 1024
export const ledgerDays = 180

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
