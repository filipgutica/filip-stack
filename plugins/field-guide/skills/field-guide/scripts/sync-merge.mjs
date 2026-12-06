// Shared guidance and each project use the same sync block: { active, retired, annotations }.
// Every merge is a union. The hub and client use these rules without importing the local store.
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import {
  emptyAnnotations,
  fail,
  fingerprintFor,
  retirementRevocationId,
  sortedUnion,
  validateAnnotations,
  validatePortableSharedGuidance,
  validateSyncState,
} from './portable-schema.mjs'

const sha256 = (text) => createHash('sha256').update(text).digest('hex')
const json = (value) => `${JSON.stringify(value, null, 2)}\n`
const compare = (left, right) => left < right ? -1 : left > right ? 1 : 0
const sortEntries = (entries) => [...entries].sort(([left], [right]) => compare(left, right))

const sharedScope = { kind: 'shared' }
const projectScope = (repositoryIdentity) => ({ kind: 'project', repositoryIdentity })
const fingerprintIn = (scope) => ({ subjectKey, learning }) => fingerprintFor({ scope, subjectKey, learning })

const withProjects = (shared, entries) => entries.length > 0 ? { ...shared, projects: Object.fromEntries(entries) } : shared
export const selectProjects = ({ projects, ...shared }, identities) => withProjects(shared,
  identities.filter((identity) => Object.hasOwn(projects ?? {}, identity)).map((identity) => [identity, projects[identity]]))

/**
 * Returns the state of a shared guidance export, version 1 or 2, and an annotations file. Either
 * may be missing. A version 1 retired fingerprint becomes its baseline retirement ID.
 */
export const stateOf = ({ guidance, annotations } = {}) => {
  const { active, retired } = validatePortableSharedGuidance(guidance ?? { schemaVersion: 2, active: [], retired: [] })
  return { active, retired, annotations: validateAnnotations(annotations ?? emptyAnnotations()) }
}

// Orders object keys before duplicates with different details are compared.
const stableValue = (value) => {
  if (Array.isArray(value)) return value.map(stableValue)
  if (value && typeof value === 'object') {
    return Object.fromEntries(sortEntries(Object.entries(value)).map(([key, entry]) => [key, stableValue(entry)]))
  }
  return value
}

// Unions active records by fingerprint and retirement sets by fingerprint. When two inputs hold one
// fingerprint with different details, the record whose serialization sorts first wins, so every
// order of inputs picks the same record.
const mergeGuidance = ({ inputs, scope }) => {
  const activeByFingerprint = new Map()
  const retired = new Map()
  const fingerprintOf = fingerprintIn(scope)
  for (const input of inputs) {
    for (const record of input.active) {
      const fingerprint = fingerprintOf(record)
      const normalized = stableValue(record)
      const previous = activeByFingerprint.get(fingerprint)
      if (!previous || json(normalized) < json(previous)) activeByFingerprint.set(fingerprint, normalized)
    }
    for (const entry of input.retired) {
      const previous = retired.get(entry.fingerprint) ?? { retirements: [], acknowledged: [] }
      retired.set(entry.fingerprint, {
        fingerprint: entry.fingerprint,
        retirements: sortedUnion(previous.retirements, entry.retirements),
        acknowledged: sortedUnion(previous.acknowledged, entry.acknowledged),
      })
    }
  }
  const active = [...activeByFingerprint.values()].sort((left, right) =>
    compare(left.subjectKey, right.subjectKey) || compare(left.learning, right.learning))
  return { active, retired: sortEntries(retired).map(([, entry]) => entry) }
}

// An entry ID names one entry. Two inputs that give it different data are refused, unlike the local
// store's merge, because a sync must not choose between two machines' versions of one entry.
const unionEntries = (left, right) => {
  const entries = new Map()
  for (const entry of [...left, ...right]) {
    const normalized = stableValue(entry.seen ? { ...entry, seen: [...entry.seen].sort() } : entry)
    if (entries.has(entry.id) && !isDeepStrictEqual(entries.get(entry.id), normalized)) {
      fail(`annotation entry ${entry.id} has conflicting data`)
    }
    entries.set(entry.id, normalized)
  }
  return sortEntries(entries).map(([, entry]) => entry)
}

const mergeAnnotations = (inputs) => {
  const records = new Map()
  for (const { records: incoming } of inputs) {
    for (const [fingerprint, entry] of Object.entries(incoming)) {
      const previous = records.get(fingerprint) ?? { confirmations: [], triggers: [], acknowledged: [], revocations: [] }
      records.set(fingerprint, {
        confirmations: unionEntries(previous.confirmations, entry.confirmations),
        triggers: unionEntries(previous.triggers, entry.triggers),
        acknowledged: sortedUnion(previous.acknowledged, entry.acknowledged),
        revocations: sortedUnion(previous.revocations, entry.revocations),
      })
    }
  }
  return { schemaVersion: 1, records: Object.fromEntries(sortEntries(records)) }
}

/**
 * Returns the union of states. The result is validated whole, so inputs that are each valid but
 * conflict together, such as one entry ID used as a confirmation and as a trigger, are refused.
 */
const mergeBlock = ({ states, scope }) => {
  const { active, retired } = mergeGuidance({ inputs: states, scope })
  const annotations = mergeAnnotations(states.map(({ annotations: each }) => each))
  return { active, retired, annotations }
}

export const mergeStates = (states) => {
  const byProject = new Map()
  for (const { projects = {} } of states) {
    for (const [identity, block] of Object.entries(projects)) {
      const blocks = byProject.get(identity) ?? []
      blocks.push(block)
      byProject.set(identity, blocks)
    }
  }
  const shared = mergeBlock({ states, scope: sharedScope })
  const projects = sortEntries(byProject).map(([identity, blocks]) => [
    identity, mergeBlock({ states: blocks, scope: projectScope(identity) }),
  ])
  return validateSyncState(withProjects({ schemaVersion: 3, ...shared }, projects))
}

const retiredBy = (retired) => {
  const entries = new Map(retired.map((entry) => [entry.fingerprint, entry]))
  return (fingerprint) => {
    const entry = entries.get(fingerprint)
    return Boolean(entry?.retirements.some((id) => !entry.acknowledged.includes(id)))
  }
}

/**
 * Returns the state as a machine holds it after import. An active record that its retirement sets
 * retire leaves as its fingerprint only, so its text stays where it was written. Each retirement ID
 * also revokes its fingerprint's confirmations, as import records it.
 */
const projectBlock = (state, scope) => {
  const isRetired = retiredBy(state.retired)
  const records = structuredClone(state.annotations.records)
  for (const { fingerprint, retirements } of state.retired) {
    const record = records[fingerprint] ?? { confirmations: [], triggers: [], acknowledged: [], revocations: [] }
    records[fingerprint] = { ...record, revocations: sortedUnion(record.revocations, retirements.map(retirementRevocationId)) }
  }
  return {
    active: state.active.filter((record) => !isRetired(fingerprintIn(scope)(record))),
    retired: state.retired,
    annotations: mergeAnnotations([{ records }]),
  }
}

export const projectState = (state) => withProjects(projectBlock(state, sharedScope),
  sortEntries(Object.entries(state.projects ?? {})).map(([identity, block]) => [identity, projectBlock(block, projectScope(identity))]))

/**
 * Returns a digest of what a state means: the projected active fingerprints, the retirement sets,
 * and the annotation entry IDs. Record details are left out, because a machine keeps its own
 * details for a fingerprint, so two machines that agree have equal digests.
 */
const digestFields = (state, scope) => {
  const { active: projected, retired: retiredEntries, annotations } = projectBlock(state, scope)
  const active = [...new Set(projected.map(fingerprintIn(scope)))].sort()
  const retired = sortEntries(retiredEntries.map(({ fingerprint, retirements, acknowledged }) => [
    fingerprint, [[...retirements].sort(), [...acknowledged].sort()],
  ]))
  const annotationIds = sortEntries(Object.entries(annotations.records)).map(([fingerprint, record]) => [
    fingerprint, [
      record.confirmations.map(({ id }) => id).sort(),
      record.triggers.map(({ id }) => id).sort(),
      [...record.acknowledged].sort(),
      [...record.revocations].sort(),
    ],
  ]).filter(([, lists]) => lists.some((ids) => ids.length > 0))
  return { active, retired, annotationIds }
}

export const stateDigest = (state) => sha256(JSON.stringify(withProjects(digestFields(state, sharedScope),
  sortEntries(Object.entries(state.projects ?? {})).map(([identity, block]) => [identity, digestFields(block, projectScope(identity))]))))

/**
 * Fails unless the received state keeps everything the sent state held: every retirement and
 * acknowledgment ID, every active fingerprint that is not retired, and every annotation entry,
 * acknowledgment, and revocation. It also fails when the received state publishes a record its
 * own sets retire.
 */
const verifyBlock = ({ sent, received, scope }) => {
  const fingerprintOf = fingerprintIn(scope)
  const retired = new Map(received.retired.map((entry) => [entry.fingerprint, entry]))
  const isRetired = retiredBy(received.retired)
  for (const { fingerprint, retirements, acknowledged } of sent.retired) {
    const entry = retired.get(fingerprint)
    if (!entry || retirements.some((id) => !entry.retirements.includes(id)) || acknowledged.some((id) => !entry.acknowledged.includes(id))) {
      fail(`sync lost retirement history for ${fingerprint}`)
    }
  }
  const active = new Set(received.active.map(fingerprintOf))
  for (const fingerprint of active) {
    if (isRetired(fingerprint)) fail(`sync resurrected ${fingerprint}`)
  }
  for (const record of sent.active) {
    const fingerprint = fingerprintOf(record)
    if (!active.has(fingerprint) && !isRetired(fingerprint)) fail(`sync lost active guidance for ${fingerprint}`)
  }
  const annotations = mergeAnnotations([received.annotations])
  if (!isDeepStrictEqual(mergeAnnotations([sent.annotations, annotations]), annotations)) {
    fail('sync lost annotation history')
  }
}

export const verifyNothingLost = ({ sent, received }) => {
  verifyBlock({ sent, received, scope: sharedScope })
  const identities = new Set([...Object.keys(sent.projects ?? {}), ...Object.keys(received.projects ?? {})])
  for (const identity of identities) {
    const incoming = received.projects?.[identity]
    if (!incoming) fail(`sync lost project guidance for ${identity}`)
    verifyBlock({ sent: sent.projects?.[identity] ?? stateOf(), received: incoming, scope: projectScope(identity) })
  }
}
