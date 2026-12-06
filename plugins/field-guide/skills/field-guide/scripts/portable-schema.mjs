// The portable formats that leave a machine: shared guidance exports, annotations, and the sync
// state built from them. Field Guide's CLI and the hub both validate with these, so a record the hub
// accepts is one every machine's import accepts. This module imports no Field Guide script.
import { createHash } from 'node:crypto'

export const fail = (message) => {
  throw new Error(message)
}

export const assertObject = ({ value, label }) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    fail(`${label} must be an object`)
  }
}

export const assertClosedFields = ({ value, fields, label }) => {
  for (const key of Object.keys(value)) {
    if (!fields.includes(key)) fail(`${label} has unsupported field: ${key}`)
  }
}

export const byteLength = (value) => Buffer.byteLength(value, 'utf8')

const hasControlCharacters = ({ value, allowNewlines }) => (
  allowNewlines
    ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value)
    : /[\u0000-\u001f\u007f]/u.test(value)
)

export const portableKey = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

export const fingerprintPattern = /^fingerprint:v1:[0-9a-f]{64}$/

export const retirementIdPattern = /^retirement:v1:[0-9a-f]{64}$/

export const requireString = ({ value, label, maxBytes, nonEmpty = true, noWhitespace = false, allowNewlines = false }) => {
  if (typeof value !== 'string' || (nonEmpty && value.trim().length === 0)) {
    fail(`${label} must be a non-empty string`)
  }
  if (hasControlCharacters({ value, allowNewlines })) fail(`${label} must not contain control characters`)
  if (noWhitespace && /\s/u.test(value)) fail(`${label} must not contain whitespace`)
  if (maxBytes && byteLength(value) > maxBytes) fail(`${label} exceeds ${maxBytes} UTF-8 bytes`)
  return value
}

export const unsafePersistedTextPatterns = [
  { pattern: /\/(?:Users|home)\/[^/\s]+\//u, reason: 'absolute home-directory path' },
  { pattern: /[A-Za-z]:\\Users\\[^\\\s]+\\/u, reason: 'absolute home-directory path' },
  { pattern: /https:\/\/[^\s?]+\?[^\s]*/iu, reason: 'URL query string' },
  { pattern: /%[0-9a-f]{2}/iu, reason: 'percent-encoded source text' },
  { pattern: /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----/u, reason: 'private key' },
  { pattern: /\b(?:github_pat_|gh[pousr]_|AKIA)[A-Za-z0-9_]{12,}\b/u, reason: 'credential token' },
  { pattern: /\bsk-[A-Za-z0-9_-]{20,}\b/u, reason: 'credential token' },
  { pattern: /\b(?:password|passwd|access[_-]?token|api[_-]?key|client[_-]?secret)\s*[:=]\s*[^\s,;]+/iu, reason: 'credential assignment' },
  { pattern: /^(?:user|assistant|system):\s+/imu, reason: 'raw transcript marker' },
  { pattern: /<(?:user|assistant|system)>|BEGIN (?:RAW )?PROMPT/iu, reason: 'raw prompt marker' },
]

export const assertSafePersistedText = ({ value, label, patterns = unsafePersistedTextPatterns }) => {
  for (const { pattern, reason } of patterns) {
    if (pattern.test(value)) fail(`${label} contains a forbidden ${reason}`)
  }
}

export const requireTimestamp = ({ value, label }) => {
  requireString({ value, label, maxBytes: 64 })
  if (Number.isNaN(Date.parse(value)) || new Date(value).toISOString() !== value) {
    fail(`${label} must be an ISO timestamp`)
  }
}

export const validateExamples = (examples = []) => {
  if (!Array.isArray(examples) || examples.length > 2) fail('guidance examples must contain at most two entries')
  let totalBytes = 0
  const kinds = new Set()
  for (const example of examples) {
    assertObject({ value: example, label: 'guidance example' })
    assertClosedFields({ value: example, fields: ['kind', 'language', 'code'], label: 'guidance example' })
    if (!['pattern', 'antipattern'].includes(example.kind) || kinds.has(example.kind)) {
      fail('guidance examples must use unique pattern or antipattern kinds')
    }
    kinds.add(example.kind)
    requireString({ value: example.language, label: 'example language', maxBytes: 64, noWhitespace: true })
    requireString({ value: example.code, label: 'example code', maxBytes: 6144, allowNewlines: true })
    assertSafePersistedText({ value: example.code, label: 'example code' })
    if (example.code.split('\n').length > 40) fail('guidance example exceeds 40 lines')
    totalBytes += byteLength(example.code)
  }
  if (totalBytes > 6144) fail('guidance examples exceed 6144 UTF-8 bytes combined')
}

export const normalizeLearning = (learning) => (
  learning
    .normalize('NFC')
    .toLowerCase()
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(/[.!?]+$/u, '')
)

export const hashIdentity = ({ prefix, values }) => (
  `${prefix}:v1:${createHash('sha256').update(JSON.stringify(values)).digest('hex')}`
)

export const scopeIdentity = (scope) => (
  scope.kind === 'project' ? `project:${scope.repositoryIdentity}` : 'shared'
)

export const fingerprintFor = ({ scope, subjectKey, learning }) => (
  hashIdentity({
    prefix: 'fingerprint',
    values: [1, scopeIdentity(scope), subjectKey, normalizeLearning(learning)],
  })
)

export const baselineRetirementId = (fingerprint) => hashIdentity({ prefix: 'retirement', values: ['baseline', fingerprint] })

// A retirement ID enters annotations in annotation format, which the first annotation release accepts.
export const retirementRevocationId = (id) => hashIdentity({ prefix: 'annotation', values: ['retirement', id] })

export const sortedUnion = (...lists) => [...new Set(lists.flat())].sort()

export const validateRetirementSets = ({ retirements, acknowledged, label }) => {
  for (const [name, ids] of [['retirements', retirements], ['acknowledged', acknowledged]]) {
    if (!Array.isArray(ids) || new Set(ids).size !== ids.length || ids.some((id) => !retirementIdPattern.test(id))) {
      fail(`${label} ${name} must be a unique array of retirement IDs`)
    }
  }
  if (acknowledged.some((id) => !retirements.includes(id))) fail(`${label} acknowledges an unknown retirement`)
}

export const annotationTriggers = ['handoff', 'pr-created', 'pr-merged', 'secret-read']

const annotationIdPattern = /^annotation:v1:[0-9a-f]{64}$/

export const supportedSchemaVersion = 1

export const emptyAnnotations = () => ({ schemaVersion: supportedSchemaVersion, records: {} })

export const emptyAnnotationRecord = () => ({ confirmations: [], triggers: [], acknowledged: [], revocations: [] })

const requireAnnotationIds = ({ ids, label, allowRetirements = false }) => {
  const valid = (id) => annotationIdPattern.test(id) || (allowRetirements && retirementIdPattern.test(id))
  if (!Array.isArray(ids) || !ids.every(valid) || new Set(ids).size !== ids.length) {
    fail(`${label} must list unique annotation IDs`)
  }
}

// A newer version may add triggers. Its entries are read and kept on every rewrite, so this
// version can still save records, but only known triggers are shown or retrieved.
const triggerShapePattern = /^[a-z][a-z0-9-]{0,63}$/u

const validateAnnotationEntry = ({ entry, kind }) => {
  const label = `annotation ${kind}`
  assertObject({ value: entry, label })
  assertClosedFields({ value: entry, fields: kind === 'trigger' ? ['id', 'trigger', 'at'] : ['id', 'at', 'host', 'seen'], label })
  if (kind === 'confirmation') requireAnnotationIds({ ids: entry.seen, label: `${label} seen`, allowRetirements: true })
  if (!annotationIdPattern.test(entry.id)) fail(`${label} has an invalid id`)
  requireTimestamp({ value: entry.at, label: `${label} at` })
  if (kind === 'trigger' && !(typeof entry.trigger === 'string' && triggerShapePattern.test(entry.trigger))) fail(`${label} has an invalid trigger`)
  if (entry.host !== undefined && !['claude', 'codex'].includes(entry.host)) fail(`${label} host must be claude or codex`)
}

const validateAnnotationRecord = (record) => {
  assertObject({ value: record, label: 'annotations record' })
  assertClosedFields({ value: record, fields: ['confirmations', 'triggers', 'acknowledged', 'revocations'], label: 'annotations record' })
  if (![record.confirmations, record.triggers, record.acknowledged].every(Array.isArray)) {
    fail('annotations record needs confirmations, triggers, and acknowledged arrays')
  }
  requireAnnotationIds({ ids: record.revocations, label: 'annotations record revocations' })
  record.confirmations.forEach((entry) => validateAnnotationEntry({ entry, kind: 'confirmation' }))
  record.triggers.forEach((entry) => validateAnnotationEntry({ entry, kind: 'trigger' }))
  const ids = [...record.confirmations, ...record.triggers].map(({ id }) => id)
  if (new Set(ids).size !== ids.length) fail('annotations record repeats an entry ID')
  if (new Set(record.acknowledged).size !== record.acknowledged.length || record.acknowledged.some((id) => !ids.includes(id))) {
    fail('annotations record acknowledges an unknown or repeated entry')
  }
}

export const validateAnnotations = (annotations) => {
  assertObject({ value: annotations, label: 'annotations' })
  assertClosedFields({ value: annotations, fields: ['schemaVersion', 'records'], label: 'annotations' })
  if (annotations.schemaVersion !== supportedSchemaVersion) fail(`annotations have unsupported schema version: ${annotations.schemaVersion}`)
  assertObject({ value: annotations.records, label: 'annotations records' })
  for (const [fingerprint, record] of Object.entries(annotations.records)) {
    if (!fingerprintPattern.test(fingerprint)) fail('annotations record key must be a guidance fingerprint')
    validateAnnotationRecord(record)
  }
  return annotations
}

const portableGuidanceFields = ['subjectKey', 'linkedSubjects', 'learning', 'confidence', 'generic', 'examples']

const validatePortableRetired = (retired) => {
  for (const entry of retired) {
    assertObject({ value: entry, label: 'shared guidance retirement' })
    assertClosedFields({ value: entry, fields: ['fingerprint', 'retirements', 'acknowledged'], label: 'shared guidance retirement' })
    if (!fingerprintPattern.test(entry.fingerprint)) fail('shared guidance export has an invalid retired fingerprint')
    validateRetirementSets({ ...entry, label: 'shared guidance retirement' })
    if (entry.retirements.length === 0) fail('shared guidance retirement needs at least one retirement ID')
  }
  if (new Set(retired.map(({ fingerprint }) => fingerprint)).size !== retired.length) fail('shared guidance export repeats a retired fingerprint')
  return retired
}

// Returns the export in version 2 form. Version 1 listed retired fingerprints only, so each
// becomes its fingerprint's baseline retirement.
export const validatePortableSharedGuidance = (input) => {
  assertObject({ value: input, label: 'shared guidance export' })
  assertClosedFields({ value: input, fields: ['schemaVersion', 'active', 'retired'], label: 'shared guidance export' })
  if (![1, 2].includes(input.schemaVersion)) fail(`unsupported shared guidance export version: ${input.schemaVersion}`)
  if (!Array.isArray(input.active) || !Array.isArray(input.retired)) fail('shared guidance export needs active and retired arrays')
  input.active.forEach((record) => {
    assertObject({ value: record, label: 'shared guidance' })
    assertClosedFields({ value: record, fields: portableGuidanceFields, label: 'shared guidance' })
  })
  const retired = input.schemaVersion === 1
    ? input.retired.map((fingerprint) => ({ fingerprint, retirements: [baselineRetirementId(fingerprint)], acknowledged: [] }))
    : input.retired
  return { ...input, retired: validatePortableRetired(retired) }
}

// The fields a guidance record shares with every machine. A store record checks them the same way.
export const validatePortableFields = (guidance) => {
  if (!portableKey.test(guidance.subjectKey)) fail('guidance subjectKey must be a portable slug')
  if (byteLength(guidance.subjectKey) > 128) fail('guidance subjectKey exceeds 128 UTF-8 bytes')
  const linkedSubjects = guidance.linkedSubjects ?? []
  if (!Array.isArray(linkedSubjects)
    || linkedSubjects.length > 16
    || new Set(linkedSubjects).size !== linkedSubjects.length
    || linkedSubjects.some((subject) => !portableKey.test(subject) || byteLength(subject) > 128)) {
    fail('guidance linkedSubjects must be unique portable slugs')
  }
  requireString({ value: guidance.learning, label: 'guidance learning', maxBytes: 4096 })
  assertSafePersistedText({ value: guidance.learning, label: 'guidance learning' })
  if (!['low', 'medium', 'high'].includes(guidance.confidence)) fail('guidance record has invalid confidence')
  if (guidance.generic !== undefined && typeof guidance.generic !== 'boolean') fail('guidance generic must be boolean')
  validateExamples(guidance.examples)
}

// Wire identities carry only the normalized host and path. Classify the original Git URL before
// using this shape to decide whether a local checkout is portable.
export const isProjectIdentity = (value) => typeof value === 'string' && byteLength(value) <= 1024
  && /^remote:(?:[a-z0-9-]+\.)+[a-z0-9-]+(?::[0-9]{1,5})?(?:\/(?!\.{1,2}(?:\/|$))[a-zA-Z0-9._~-]+)+$/u.test(value)

export const requireProjectIdentity = (value) => {
  if (!isProjectIdentity(value)) fail('project sync requires a remote repository identity')
  return value
}

export const requireSubscriptions = (value) => {
  if (!Array.isArray(value) || new Set(value).size !== value.length) fail('project subscriptions must be a unique array')
  return value.map(requireProjectIdentity)
}

/**
 * Returns a SHA-256 hash of the details a machine keeps for a fingerprint: confidence, linked
 * subjects, generic, and examples, in the form an export writes them. The seed manifest compares
 * it before and after a machine's first sync, so the CLI and the sync client must hash alike.
 */
export const detailHash = ({ confidence, linkedSubjects, generic, examples }) => createHash('sha256').update(JSON.stringify({
  confidence,
  linkedSubjects: linkedSubjects ?? [],
  generic: generic ?? null,
  examples: (examples ?? []).map(({ kind, language, code }) => ({ kind, language, code })),
})).digest('hex')

export const syncBlockFingerprints = ({ input, scope }) => [
  ...input.active.map((record) => fingerprintFor({ scope, ...record })),
  ...input.retired.map(({ fingerprint }) => fingerprint),
  ...Object.keys(input.annotations.records),
]

/**
 * Validates one guidance block. Shared state and each project have the same closed fields.
 * The entire exchange shares one owner for each fingerprint and annotation entry ID.
 */
const validateSyncBlock = ({ input, scope, ids, owners }) => {
  assertObject({ value: input, label: 'sync block' })
  assertClosedFields({ value: input, fields: ['active', 'retired', 'annotations'], label: 'sync block' })
  if (!Array.isArray(input.active) || !Array.isArray(input.retired)) fail('sync state needs active and retired arrays')
  for (const record of input.active) {
    assertObject({ value: record, label: 'sync guidance' })
    assertClosedFields({ value: record, fields: [...portableGuidanceFields, 'createdAt'], label: 'sync guidance' })
    validatePortableFields(record)
    if (record.createdAt !== undefined) requireTimestamp({ value: record.createdAt, label: 'sync guidance createdAt' })
  }
  const annotations = validateAnnotations(input.annotations)
  const retired = validatePortableRetired(input.retired)
  const fingerprints = new Set(syncBlockFingerprints({ input: { active: input.active, retired, annotations }, scope }))
  for (const fingerprint of fingerprints) {
    if (owners.has(fingerprint)) fail(`sync state repeats ${fingerprint} across guidance blocks`)
    owners.add(fingerprint)
  }
  for (const { confirmations, triggers } of Object.values(annotations.records)) {
    for (const { id } of [...confirmations, ...triggers]) {
      if (ids.has(id)) fail(`sync state repeats annotation entry ${id} across fingerprints`)
      ids.add(id)
    }
  }
  return { active: input.active, retired, annotations }
}

/** Validates the shared state and optional project blocks in sync state version 3. */
export const validateSyncState = (input) => {
  assertObject({ value: input, label: 'sync state' })
  const { schemaVersion, projects, ...shared } = input
  if (schemaVersion !== 3) fail(`unsupported sync state version: ${schemaVersion}`)
  const ids = new Set()
  const owners = new Set()
  const state = validateSyncBlock({ input: shared, scope: { kind: 'shared' }, ids, owners })
  if (projects === undefined) return state
  assertObject({ value: projects, label: 'sync projects' })
  const entries = Object.entries(projects).map(([identity, block]) => {
    const scope = { kind: 'project', repositoryIdentity: requireProjectIdentity(identity) }
    return [identity, validateSyncBlock({ input: block, scope, ids, owners })]
  })
  return entries.length > 0 ? { ...state, projects: Object.fromEntries(entries) } : state
}
