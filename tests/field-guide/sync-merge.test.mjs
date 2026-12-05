// Ported from the fleet-preferences tests that proved these merge rules on dotfiles. Tests of that
// script's file handling (symlinked targets, file modes, collection digests, CLI arguments) stay
// with the script; these cover the rules it moved here.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { validateSyncState } from '../../plugins/field-guide/skills/field-guide/scripts/portable-schema.mjs'
import { mergeStates, projectState, stateDigest, stateOf, verifyNothingLost } from '../../plugins/field-guide/skills/field-guide/scripts/sync-merge.mjs'
import { scratchGuide } from './sync-fixture.mjs'


const portable = (active = [], retired = []) => ({ schemaVersion: 2, active, retired })
const annotations = (records = {}) => ({ schemaVersion: 1, records })
const guidance = (subjectKey, learning = 'Keep shared guidance current.') => ({ subjectKey, learning, confidence: 'high' })
const id = (kind, digit) => `${kind}:v1:${digit.repeat(64)}`
const fingerprintFor = ({ subjectKey, learning }) => `fingerprint:v1:${createHash('sha256').update(JSON.stringify([1, 'shared', subjectKey, learning.toLowerCase().replace(/\.$/u, '')])).digest('hex')}`
const state = (guidanceFile, annotationsFile) => stateOf({ guidance: guidanceFile, annotations: annotationsFile })
const merged = (...states) => mergeStates(states)

// A store on this machine: import a state, then export onto the same files, as the dotfile route
// did. Export keeps the sets already in its output, which holds retirements of records the store
// never had.
const store = (t) => {
  const { root, cli } = scratchGuide(t)
  return {
    sync: (input) => {
      const paths = { guidance: join(root, 'guidance.json'), annotations: join(root, 'annotations.json') }
      writeFileSync(paths.guidance, JSON.stringify(portable(input.active, input.retired)))
      writeFileSync(paths.annotations, JSON.stringify(input.annotations))
      cli('import', '--input', paths.guidance, '--annotations', paths.annotations)
      cli('export', '--output', paths.guidance, '--annotations', paths.annotations)
      return state(...['guidance', 'annotations'].map((kind) => JSON.parse(readFileSync(paths[kind], 'utf8'))))
    },
  }
}

test('merge deduplicates exact subject and learning pairs across three inputs', () => {
  const alpha = guidance('alpha')
  const beta = guidance('beta')
  const extra = guidance('alpha', 'Keep another record for this subject.')
  const inputs = [state(portable([alpha])), state(portable([beta, { ...alpha, confidence: 'low' }])), state(portable([extra, beta]))]
  const first = merged(...inputs)
  assert.equal(first.active.length, 3)
  assert.deepEqual(first.active.map(({ subjectKey, learning }) => [subjectKey, learning]), [
    [extra.subjectKey, extra.learning], [alpha.subjectKey, alpha.learning], [beta.subjectKey, beta.learning],
  ])
  assert.deepEqual(merged(...inputs.reverse()), first)
})

test('merge deduplicates different spellings of the same Field Guide fingerprint', (t) => {
  const first = state(portable([guidance('tools', 'Use pnpm.')]))
  const second = state(portable([guidance('tools', 'use  pnpm?!')]))
  const expected = merged(first, second)
  assert.equal(expected.active.length, 1)
  assert.deepEqual(merged(second, first), expected)
  assert.equal(store(t).sync(expected).active.length, 1)
})

test('merge validates the combined states before returning one', () => {
  const at = '2026-01-01T00:00:00.000Z'
  const fingerprint = id('fingerprint', 'f')
  const entry = id('annotation', '1')
  const one = state(undefined, annotations({ [fingerprint]: {
    confirmations: [{ id: entry, at, seen: [] }], triggers: [], acknowledged: [], revocations: [],
  } }))
  const two = state(undefined, annotations({ [fingerprint]: {
    confirmations: [], triggers: [{ id: entry, at, trigger: 'handoff' }], acknowledged: [], revocations: [],
  } }))
  assert.throws(() => merged(one, two), /repeats an entry ID/u)
})

test('merge refuses one entry ID with different data on two machines', () => {
  const fingerprint = id('fingerprint', 'f')
  const entry = (at) => state(undefined, annotations({ [fingerprint]: {
    confirmations: [{ id: id('annotation', '1'), at, seen: [] }], triggers: [], acknowledged: [], revocations: [],
  } }))
  assert.throws(() => merged(entry('2026-01-01T00:00:00.000Z'), entry('2026-01-02T00:00:00.000Z')), /conflicting data/u)
})

test('merge retains sorted unions of retirement and acknowledgment IDs', () => {
  const fingerprint = id('fingerprint', 'f')
  const first = id('retirement', '1')
  const second = id('retirement', '2')
  const third = id('retirement', '3')
  const one = state(portable([], [{ fingerprint, retirements: [third, second], acknowledged: [third] }]))
  const two = state(portable([], [{ fingerprint, retirements: [second, first], acknowledged: [first] }]))
  assert.deepEqual(merged(one, two).retired, [{ fingerprint, retirements: [first, second, third], acknowledged: [first, third] }])
})

test('syncing a retirement cannot resurrect the other machine’s active copy', (t) => {
  const stale = guidance('stale')
  const fresh = guidance('fresh')
  const fingerprint = fingerprintFor(stale)
  const retired = [{ fingerprint, retirements: [id('retirement', 'a')], acknowledged: [] }]
  const one = state(portable([stale, fresh]))
  const two = state(portable([], retired))
  const result = merged(one, two)
  assert.equal(result.active.length, 2)
  assert.deepEqual(projectState(result).active.map(({ subjectKey }) => subjectKey), ['fresh'])

  const exported = store(t).sync(result)
  verifyNothingLost({ sent: result, received: exported })
  assert.deepEqual(exported.active.map(({ subjectKey }) => subjectKey), ['fresh'])
  assert.deepEqual(exported.retired, retired)

  const other = store(t)
  assert.equal(other.sync(one).active.length, 2)
  assert.deepEqual(other.sync(result), exported)
  assert.equal(stateDigest(result), stateDigest(exported))
})

test('merge converts version 1 retirements using Field Guide’s baseline IDs', () => {
  const stale = guidance('stale')
  const fingerprint = fingerprintFor(stale)
  const retirementId = `retirement:v1:${createHash('sha256').update(JSON.stringify(['baseline', fingerprint])).digest('hex')}`
  const old = state({ schemaVersion: 1, active: [stale], retired: [fingerprint] })
  assert.equal(old.retired.length, 1)
  assert.deepEqual(merged(old), { ...state(portable([stale], [{ fingerprint, retirements: [retirementId], acknowledged: [] }])) })
})

test('an absent guidance or annotations input contributes an empty state', () => {
  const expected = state(portable([guidance('only')]))
  assert.deepEqual(merged(state(), expected), expected)
  assert.deepEqual(merged(state()).annotations, annotations())
})

test('merge unions annotation entries, acknowledgments, and revocations per fingerprint', () => {
  const at = '2026-01-01T00:00:00.000Z'
  const fingerprint = id('fingerprint', 'f')
  const confirmation = { id: id('annotation', '1'), at, host: 'codex', seen: [] }
  const secondConfirmation = { id: id('annotation', '2'), at, seen: [] }
  const trigger = { id: id('annotation', '3'), trigger: 'handoff', at }
  const firstRevocation = id('annotation', '4')
  const secondRevocation = id('annotation', '5')
  const one = state(undefined, annotations({ [fingerprint]: {
    confirmations: [confirmation], triggers: [trigger], acknowledged: [trigger.id], revocations: [secondRevocation],
  } }))
  const two = state(undefined, annotations({ [fingerprint]: {
    confirmations: [secondConfirmation, confirmation], triggers: [trigger], acknowledged: [confirmation.id], revocations: [firstRevocation],
  } }))
  assert.deepEqual(merged(one, two).annotations, annotations({ [fingerprint]: {
    confirmations: [confirmation, secondConfirmation], triggers: [trigger],
    acknowledged: [confirmation.id, trigger.id], revocations: [firstRevocation, secondRevocation],
  } }))
})

test('the digest ignores a machine’s own guidance details', (t) => {
  const record = guidance('tools')
  const incoming = state(portable([record]))
  const second = store(t)
  second.sync(state(portable([{ ...record, confidence: 'low', linkedSubjects: ['cli'] }])))
  const left = store(t).sync(incoming)
  const right = second.sync(incoming)
  assert.equal(right.active[0].confidence, 'low')
  assert.notDeepEqual(left, right)
  assert.match(stateDigest(left), /^[0-9a-f]{64}$/u)
  assert.equal(stateDigest(left), stateDigest(right))
})

test('the digest includes retirement acknowledgments and annotation IDs', () => {
  const fingerprint = id('fingerprint', 'c')
  const retirementId = id('retirement', '2')
  const first = portable([], [{ fingerprint, retirements: [retirementId], acknowledged: [] }])
  const second = portable([], [{ fingerprint, retirements: [retirementId], acknowledged: [retirementId] }])
  const annotated = annotations({ [fingerprint]: {
    confirmations: [], triggers: [{ id: id('annotation', '1'), at: '2026-01-01T00:00:00.000Z', trigger: 'handoff' }],
    acknowledged: [], revocations: [],
  } })
  const plain = stateDigest(state(first))
  assert.notEqual(plain, stateDigest(state(second)))
  assert.notEqual(plain, stateDigest(state(first, annotated)))
})

test('the digest leaves out an active record its sets retire, so both machines agree', () => {
  const record = guidance('stale')
  const retirement = [{ fingerprint: fingerprintFor(record), retirements: [id('retirement', 'a')], acknowledged: [] }]
  const withText = merged(state(portable([record])), state(portable([], retirement)))
  assert.equal(stateDigest(withText), stateDigest(state(portable([], retirement))))
})

test('verification refuses a received state that drops active guidance', () => {
  const sent = state(portable([guidance('tools')]))
  assert.throws(() => verifyNothingLost({ sent, received: { ...sent, active: [] } }), /lost active guidance/u)
})

test('verification refuses a received state that drops a retirement, acknowledgment, or annotation', () => {
  const fingerprint = id('fingerprint', 'c')
  const retirement = id('retirement', '2')
  const entry = { id: id('annotation', '1'), at: '2026-01-01T00:00:00.000Z', trigger: 'handoff' }
  const sent = state(
    portable([], [{ fingerprint, retirements: [retirement], acknowledged: [retirement] }]),
    annotations({ [fingerprint]: { confirmations: [], triggers: [entry], acknowledged: [], revocations: [] } }),
  )
  verifyNothingLost({ sent, received: sent })
  assert.throws(() => verifyNothingLost({ sent, received: { ...sent, retired: [] } }), /lost retirement history/u)
  assert.throws(() => verifyNothingLost({ sent, received: { ...sent, retired: [{ fingerprint, retirements: [retirement], acknowledged: [] }] } }), /lost retirement history/u)
  assert.throws(() => verifyNothingLost({ sent, received: { ...sent, annotations: annotations() } }), /lost annotation history/u)
})

test('verification refuses a received state that publishes a record its sets retire', () => {
  const record = guidance('stale')
  const received = state(portable([record], [{ fingerprint: fingerprintFor(record), retirements: [id('retirement', 'a')], acknowledged: [] }]))
  assert.throws(() => verifyNothingLost({ sent: state(), received }), /resurrected/u)
})

test('sync state version 3 checks every record field as the store does', () => {
  const valid = { schemaVersion: 3, active: [{ ...guidance('tools'), createdAt: '2026-01-01T00:00:00.000Z' }], retired: [], annotations: annotations() }
  assert.deepEqual(validateSyncState(valid).active, valid.active)
  assert.throws(() => validateSyncState({ ...valid, schemaVersion: 2 }), /unsupported sync state version/u)
  assert.throws(() => validateSyncState({ ...valid, origin: 'machine-a' }), /unsupported field: origin/u)
  assert.throws(() => validateSyncState({ ...valid, active: [{ ...guidance('tools'), confirmed: true }] }), /unsupported field: confirmed/u)
  assert.throws(() => validateSyncState({ ...valid, active: [guidance('Not A Slug')] }), /portable slug/u)
  const homePath = ['', 'home', 'someone', 'notes'].join('/')
  assert.throws(() => validateSyncState({ ...valid, active: [guidance('tools', `Read ${homePath} first.`)] }), /forbidden absolute home-directory path/u)
  assert.throws(() => validateSyncState({ ...valid, active: [{ ...guidance('tools'), createdAt: 'yesterday' }] }), /ISO timestamp/u)
})
