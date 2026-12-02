// devchat guidance (release 3): the parts of Field Guide that stay as policy once the board is the
// store (spec §11, "Keep"): learning normalization and the fingerprint, the promotion rule, and
// retrieval ranking. Each is ported from plugins/field-guide/skills/field-guide/scripts/field-guide.mjs
// and keeps its behavior; tests/devchat/guide.test.mjs compares them with Field Guide itself.

import { createHash } from 'node:crypto'
import { closeSync, constants, fstatSync, openSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

// Provisional until @filipgutica/devchat publishes fixtures/guide.json (D3.1): the channel names,
// and the labels a record and an observation carry.
export const globalChannel = 'guide/global'
// Board channels cannot hold a dot, so a repo whose name has one has no project channel, and its
// guidance stays on this machine (D3.1).
const projectChannelPattern = /^guide\/gh\/([A-Za-z0-9](?:-?[A-Za-z0-9])*\/[A-Za-z0-9_-]{1,100})$/u

/** The repo a project guidance channel names, `<owner>/<repo>`, or null for any other channel. */
const projectRepoOf = (channel) => projectChannelPattern.exec(channel)?.[1] ?? null

// The switch flag (plan §2): `{schema: 1, guidance: "devchat", at, plan}`, which `devchat migrate
// local` writes last. Until it says devchat, Field Guide keeps the guidance and devchat's guide
// commands refuse. A file that is not exactly that shape counts as absent.
const switchFields = ['schema', 'guidance', 'at', 'plan']
const maxSwitchBytes = 4096

/** Whether this machine's guidance moved to devchat: the switch flag in `stateDir`, read through one descriptor. */
export const guidanceSwitched = (stateDir) => {
  let descriptor
  try {
    descriptor = openSync(join(stateDir, 'switch.json'), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    const stat = fstatSync(descriptor)
    if (!stat.isFile() || stat.size > maxSwitchBytes) return false
    const flag = JSON.parse(readFileSync(descriptor, 'utf8'))
    return typeof flag === 'object' && flag !== null && !Array.isArray(flag)
      && Object.keys(flag).length === switchFields.length && switchFields.every((key) => Object.hasOwn(flag, key))
      && flag.schema === 1 && flag.guidance === 'devchat' && typeof flag.at === 'string' && typeof flag.plan === 'string'
  } catch {
    return false
  } finally {
    if (descriptor !== undefined) closeSync(descriptor)
  }
}

// Field Guide's `normalizeLearning`: NFC, lowercase, one space for each whitespace run, trimmed,
// without trailing sentence punctuation.
const normalizeLearning = (learning) => learning.normalize('NFC').toLowerCase().replace(/\s+/gu, ' ').trim().replace(/[.!?]+$/u, '')

// Field Guide's scope string for a channel: `shared`, or `project:remote:github.com/<owner>/<repo>`
// lowercased, since repo identity compares without case. Migration lowercases Field Guide's stored
// identity the same way, so a mixed-case origin's rid differs from its Field Guide ID, but every
// machine derives the same rid.
const scopeOfChannel = (channel) => (channel === globalChannel ? 'shared' : `project:remote:github.com/${projectRepoOf(channel).toLowerCase()}`)

/**
 * A record's fingerprint: Field Guide's formula, the SHA-256 of `[1, scope, subject, normalized
 * learning]` as JSON, hex, over the channel's scope string.
 */
export const fingerprintOf = ({ channel, subject, text }) => createHash('sha256')
  .update(JSON.stringify([1, scopeOfChannel(channel), subject, normalizeLearning(text)]))
  .digest('hex')

/**
 * Why a capture may not reach `record`, the record its fingerprint names, or null, as Field Guide's
 * lifecycle allows. A user's retire outranks an agent's capture, so a withdrawn record comes back
 * only when the user undoes the retire; a superseded one stays behind its replacement; an archived one comes
 * back only through an explicit capture, which reactivates it.
 */
export const recaptureRefusal = ({ record, explicit = false }) => {
  const state = record?.labels.state
  if (state === 'withdrawn') return `${record.rid} was retired by the user: ask the user whether to restore it. Nothing was saved.`
  if (state === 'superseded') return `${record.rid} was replaced by ${record.labels['superseded-by']}: capture against that record instead. Nothing was saved.`
  if (state === 'archived' && !explicit) return `${record.rid} is archived: only an explicit capture reactivates it. Nothing was saved.`
  return null
}

// Promotion (spec §4, F18): Field Guide's `desiredStatus`, over a board record and its
// observations. An explicit capture wins over a refining or contradicting one, as in Field Guide.
const isCounted = (observation) => observation.labels.signal === 'support' && observation.labels.counts === '1'

/**
 * The state a capture leaves a record in, with Field Guide's reason. `record` is a guidance root
 * (`channel`, `labels`), `observations` its replies, and the capture's `explicit` and
 * `relationship` (`reinforces`, `refines`, or `contradicts`) come from the call.
 */
export const desiredState = ({ record, observations, explicit = false, relationship }) => {
  if (record.labels.state === 'active') return { state: 'active', reason: 'already-active' }
  if (explicit) return { state: 'active', reason: 'explicit-preference' }
  if (relationship === 'refines' || relationship === 'contradicts') return { state: 'candidate', reason: 'semantic-change-requires-confirmation' }
  const counted = observations.filter(isCounted)
  if (projectRepoOf(record.channel) !== null && counted.length >= 2) return { state: 'active', reason: 'independent-evidence-threshold' }
  const contexts = new Set(counted.map(({ labels }) => labels.ctx).filter(Boolean))
  if (record.channel === globalChannel && record.labels.generic === '1' && contexts.size >= 2) return { state: 'active', reason: 'multi-project-evidence-threshold' }
  return { state: 'candidate', reason: 'inferred-observation' }
}

// Retrieval ranking (Field Guide's `rankGuidance` and `fitWholeRecords`), over snapshot records.
// The stopword list repeats Field Guide's on purpose: the release 3 fleet switch deletes that plugin.
// fallow-ignore-next-line code-duplication
const retrievalStopwords = new Set([
  'and', 'are', 'but', 'capture', 'correction', 'corrections', 'durable', 'field',
  'for', 'from', 'guidance', 'guide', 'into', 'learning', 'memory', 'preference',
  'preferences', 'project', 'remember', 'repository', 'shared', 'that', 'the',
  'their', 'them', 'then', 'these', 'this', 'those', 'use', 'used', 'uses',
  'using', 'was', 'were', 'will', 'with', 'would', 'your',
  'about', 'after', 'again', 'all', 'also', 'another', 'any', 'before', 'being',
  'both', 'can', 'could', 'does', 'each', 'either', 'every', 'has', 'have', 'how',
  'its', 'just', 'may', 'more', 'most', 'not', 'only', 'other', 'our', 'out',
  'over', 'own', 'same', 'should', 'some', 'such', 'than', 'too', 'under', 'what',
  'when', 'where', 'whether', 'which', 'who', 'why', 'you',
])

const relevanceTerms = (value) => new Set(normalizeLearning(value ?? '')
  .split(/[^\p{L}\p{N}]+/u)
  .filter((term) => term.length >= 3 && !retrievalStopwords.has(term)))

const linkedOf = (record) => (record.labels.linked ?? '').split(',').filter(Boolean)

// The number of query terms a record shares: at least 2, or 1 for a one-term query; else 0.
const applicabilityScore = ({ record, query }) => {
  const requested = relevanceTerms(query)
  if (requested.size === 0) return 0
  const available = relevanceTerms([record.labels.subject, ...linkedOf(record), record.text].join(' '))
  const overlap = [...requested].filter((term) => available.has(term)).length
  return overlap >= (requested.size === 1 ? 1 : 2) ? overlap : 0
}

const isProject = (record) => projectRepoOf(record.channel) !== null

/**
 * The active records `get` returns for `repo` (null outside an allowlisted repo), in Field Guide's
 * order: this subject in the project, then shared; a linked subject; then by query overlap. A
 * shared record whose text a project record repeats is left out.
 */
export const rankGuidance = ({ records, repo, subject, query }) => {
  const applicable = records.filter((record) => record.labels.state === 'active' && (record.channel === globalChannel || projectRepoOf(record.channel) === repo))
  const repeated = new Set(applicable.filter(isProject).map(({ text }) => normalizeLearning(text)))
  const visible = applicable.filter((record) => isProject(record) || !repeated.has(normalizeLearning(record.text)))
  const linked = new Set(visible.filter(({ labels }) => labels.subject === subject).flatMap(linkedOf))
  const ranked = visible.flatMap((record) => {
    if (record.labels.subject === subject) return [{ record, rank: isProject(record) ? 0 : 1, score: 0 }]
    if (linked.has(record.labels.subject)) return [{ record, rank: 2, score: 0 }]
    const score = applicabilityScore({ record, query })
    return score === 0 ? [] : [{ record, rank: 3, score }]
  })
  ranked.sort((left, right) => left.rank - right.rank
    || right.score - left.score
    || Number(isProject(right.record)) - Number(isProject(left.record))
    || (right.record.labels.created ?? '').localeCompare(left.record.labels.created ?? '')
    || left.record.rid.localeCompare(right.record.rid))
  return ranked.map(({ record }) => record)
}

/** Field Guide's `fitWholeRecords`: whole records, in order, while the count and the JSON size fit. */
const fitWholeRecords = ({ records, maxRecords, maxBytes }) => {
  const included = []
  for (const record of records) {
    if (included.length >= maxRecords || Buffer.byteLength(JSON.stringify([...included, record])) > maxBytes) continue
    included.push(record)
  }
  return { records: included, omittedCount: records.length - included.length }
}
