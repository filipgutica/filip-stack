// devchat guidance policy against Field Guide itself: each case runs Field Guide's real CLI in a
// scratch store and devchat's port on the same captures, and compares what they decide.
// Run alone with `node --test tests/devchat/guide.test.mjs`.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { desiredState, fingerprintOf, globalChannel, guidanceSwitched, rankGuidance, recaptureRefusal } from '../../plugins/devchat/skills/devchat/scripts/devchat-guide.mjs'

const fieldGuide = fileURLToPath(new URL('../../plugins/field-guide/skills/field-guide/scripts/field-guide.mjs', import.meta.url))
const root = mkdtempSync(join(tmpdir(), 'devchat-guide-'))
after(() => rmSync(root, { recursive: true, force: true }))

const makeRepo = (name, remote) => {
  const repo = join(root, name)
  execFileSync('git', ['init', '-q', repo])
  execFileSync('git', ['-C', repo, 'remote', 'add', 'origin', remote])
  return repo
}
const repos = {
  one: makeRepo('one', 'git@github.com:example/one.git'),
  two: makeRepo('two', 'git@github.com:example/two.git'),
  mixed: makeRepo('mixed', 'git@github.com:Example/Mixed.git'),
}

/** Runs Field Guide's CLI against a scratch store, outside any T3 thread. */
const runFieldGuide = ({ guideRoot, repo, args }) => {
  const result = spawnSync(process.execPath, [fieldGuide, ...args, '--repo-root', repos[repo], '--guide-root', guideRoot], {
    encoding: 'utf8', env: { ...process.env, T3CODE_THREAD_ID: '' },
  })
  assert.equal(result.status, 0, result.stderr)
  return JSON.parse(result.stdout)
}

/**
 * One capture, as Field Guide takes it and as devchat models it: `scope` project or shared, the
 * `repo` it runs in, the `source` (a conversation turn) or `manual`, and the capture's flags.
 */
const submission = ({ learning, scope = 'project', source, manual = false, explicit, generic, relationship, linked }) => ({
  schemaVersion: 1,
  decision: 'capture',
  confidence: 'high',
  scope,
  subjectKey: 'testing',
  learning,
  ...(linked ? { linkedSubjects: linked } : {}),
  ...(explicit === undefined ? {} : { explicitPreference: explicit }),
  ...(generic === undefined ? {} : { generic }),
  ...(relationship ? { relationship } : {}),
  evidence: {
    summary: 'The user said it.',
    pointers: [manual ? { kind: 'manual', sourceLabel: source } : { kind: 'conversation', client: 'codex', threadId: 'thread-1', turnId: source }],
  },
})

/** Field Guide's decisions for a capture sequence, in a fresh store. */
const fieldGuideRun = (steps) => {
  const guideRoot = mkdtempSync(join(root, 'store-'))
  for (const repo of Object.keys(repos)) runFieldGuide({ guideRoot, repo, args: ['init'] })
  const ids = []
  return steps.map(({ repo = 'one', target, ...step }, index) => {
    const input = join(guideRoot, `submit-${index}.json`)
    const relationship = target === undefined ? undefined : { kind: step.relationship, targetId: ids[target] }
    writeFileSync(input, JSON.stringify(submission({ ...step, relationship })))
    const { result } = runFieldGuide({ guideRoot, repo, args: ['submit', '--input', input] })
    ids.push(result.targetId)
    return { id: result.targetId.replace(/^guidance:v1:/u, ''), state: result.status, reason: result.promotionReason }
  })
}

const channelOf = ({ scope = 'project', repo }) => (scope === 'shared' ? globalChannel : `guide/gh/example/${repo}`)

/**
 * devchat's decisions for the same sequence: a record per fingerprint, one counted support
 * observation per source (a manual note counts nothing), and `desiredState` after each capture.
 * A source already observed replays its observation's post, so it decides nothing, as Field
 * Guide's `duplicate-evidence` does.
 */
const devchatRun = (steps) => {
  const records = new Map()
  return steps.map(({ repo = 'one', learning, source, manual = false, explicit, generic, relationship, scope }) => {
    const channel = channelOf({ scope, repo })
    const rid = fingerprintOf({ channel, subject: 'testing', text: learning })
    const entry = records.get(rid) ?? { record: { rid, channel, text: learning, labels: { state: 'candidate', subject: 'testing' } }, observations: [], sources: new Set() }
    records.set(rid, entry)
    if (generic) entry.record.labels.generic = '1'
    if (entry.sources.has(source)) return { id: rid, state: entry.record.labels.state, reason: undefined }
    entry.sources.add(source)
    entry.observations.push({ labels: { signal: 'support', counts: manual ? '0' : '1', ctx: `example/${repo}` } })
    const decided = desiredState({ record: entry.record, observations: entry.observations, explicit, relationship })
    entry.record.labels.state = decided.state
    return { id: rid, ...decided }
  })
}

const promotionCases = {
  'a project record: a repeated source counts once, a second source promotes it': [
    { learning: 'Verify keyboard behavior.', source: 'turn-1' },
    { learning: 'Verify keyboard behavior.', source: 'turn-1' },
    { learning: ' verify   keyboard behavior! ', source: 'turn-2' },
  ],
  'manual notes never count': [
    { learning: 'Keep helpers small.', source: 'local note one', manual: true },
    { learning: 'Keep helpers small.', source: 'local note two', manual: true },
  ],
  'a generic shared record needs sources in two repos': [
    { learning: 'Keep PR descriptions concise.', scope: 'shared', source: 'turn-1', generic: true },
    { learning: 'Keep PR descriptions concise.', scope: 'shared', source: 'turn-2', generic: true },
    { learning: 'Keep PR descriptions concise.', scope: 'shared', source: 'turn-3', repo: 'two' },
  ],
  'a shared record that is not generic stays a candidate': [
    { learning: 'Name branches by issue.', scope: 'shared', source: 'turn-1' },
    { learning: 'Name branches by issue.', scope: 'shared', source: 'turn-2', repo: 'two' },
  ],
  'an explicit capture is active at once': [
    { learning: 'Run the linter first.', source: 'turn-1', explicit: true },
  ],
  'a refining capture stays a candidate, unless it is explicit': [
    { learning: 'Extract every helper.', source: 'turn-1', explicit: true },
    { learning: 'Extract helpers used twice.', source: 'turn-2', relationship: 'refines', target: 0 },
    { learning: 'Keep single-use code inline.', source: 'turn-3', relationship: 'contradicts', target: 0, explicit: true },
  ],
}

for (const [name, steps] of Object.entries(promotionCases)) {
  test(`promotion matches Field Guide: ${name}`, () => {
    assert.deepEqual(devchatRun(steps), fieldGuideRun(steps))
  })
}

test('ranking matches Field Guide: subject, linked subject, then query overlap', () => {
  const guideRoot = mkdtempSync(join(root, 'store-'))
  runFieldGuide({ guideRoot, repo: 'one', args: ['init'] })
  const captures = [
    { learning: 'Run the keyboard tests before a release.', subject: 'testing', linked: ['release'] },
    { learning: 'Tag each release from main.', subject: 'release' },
    { learning: 'Check keyboard focus order in dialogs.', subject: 'accessibility' },
    { learning: 'Prefer small keyboard handlers in dialogs.', subject: 'components', scope: 'shared' },
    { learning: 'Run the keyboard tests before a release.', subject: 'testing', scope: 'shared' },
  ]
  for (const [index, { subject, scope, linked, learning }] of captures.entries()) {
    const input = join(guideRoot, `rank-${index}.json`)
    writeFileSync(input, JSON.stringify({ ...submission({ learning, scope, source: `turn-${index}`, explicit: true, linked }), subjectKey: subject }))
    runFieldGuide({ guideRoot, repo: 'one', args: ['submit', '--input', input] })
  }
  const memory = JSON.parse(readFileSync(join(guideRoot, 'memory.json'), 'utf8'))
  const records = memory.guidance.map((guidance) => ({
    rid: guidance.id.replace(/^guidance:v1:/u, ''),
    channel: guidance.scope.kind === 'shared' ? globalChannel : 'guide/gh/example/one',
    text: guidance.learning,
    labels: { state: guidance.status, subject: guidance.subjectKey, created: guidance.updatedAt, ...(guidance.linkedSubjects ? { linked: guidance.linkedSubjects.join(',') } : {}) },
  }))
  for (const [subject, query] of [['testing', undefined], ['accessibility', 'keyboard dialogs'], ['nothing', 'keyboard dialogs release']]) {
    const args = ['retrieve', '--subject', subject, ...(query ? ['--query', query] : [])]
    const expected = runFieldGuide({ guideRoot, repo: 'one', args }).result.guidance.map(({ id }) => id.replace(/^guidance:v1:/u, ''))
    assert.deepEqual(rankGuidance({ records, repo: 'example/one', subject, query }).map(({ rid }) => rid), expected, `${subject} ${query ?? ''}`)
  }
})

test('a mixed-case origin hashes its lowercased identity, so its rid differs from its Field Guide ID', () => {
  const [{ id }] = fieldGuideRun([{ learning: 'Verify keyboard behavior.', source: 'turn-1', repo: 'mixed' }])
  const hash = (values) => createHash('sha256').update(JSON.stringify(values)).digest('hex')
  assert.equal(id, hash([1, 'project:remote:github.com/Example/Mixed', 'testing', 'verify keyboard behavior']), 'Field Guide keeps the case')
  const lowercased = hash([1, 'project:remote:github.com/example/mixed', 'testing', 'verify keyboard behavior'])
  for (const channel of ['guide/gh/Example/Mixed', 'guide/gh/example/mixed']) {
    assert.equal(fingerprintOf({ channel, subject: 'testing', text: ' Verify   keyboard behavior! ' }), lowercased, channel)
  }
})

test('a capture revives a retired record only as Field Guide\'s lifecycle allows', () => {
  const record = (state) => ({ rid: 'abc123', channel: globalChannel, labels: { state, ...(state === 'superseded' ? { 'superseded-by': 'def456' } : {}) } })
  for (const explicit of [false, true]) {
    assert.equal(recaptureRefusal({ record: record('withdrawn'), explicit }), 'abc123 was retired by the user: ask the user whether to restore it. Nothing was saved.')
    assert.equal(recaptureRefusal({ record: record('superseded'), explicit }), 'abc123 was replaced by def456: capture against that record instead. Nothing was saved.')
    for (const state of ['candidate', 'active']) assert.equal(recaptureRefusal({ record: record(state), explicit }), null, state)
    assert.equal(recaptureRefusal({ record: undefined, explicit }), null, 'a new record')
  }
  assert.equal(recaptureRefusal({ record: record('archived') }), 'abc123 is archived: only an explicit capture reactivates it. Nothing was saved.')
  assert.equal(recaptureRefusal({ record: record('archived'), explicit: true }), null, 'an explicit capture reactivates it')
})

test('the switch flag reads as switched only when it is exactly the flag migrate local writes', () => {
  const stateDir = mkdtempSync(join(root, 'state-'))
  const write = (value) => writeFileSync(join(stateDir, 'switch.json'), typeof value === 'string' ? value : JSON.stringify(value))
  const flag = { schema: 1, guidance: 'devchat', at: '2026-12-02T00:00:00Z', plan: 'a'.repeat(64) }
  assert.equal(guidanceSwitched(stateDir), false, 'absent')
  write(flag)
  assert.equal(guidanceSwitched(stateDir), true)
  for (const changed of [{ ...flag, guidance: 'field-guide' }, { ...flag, schema: 2 }, { ...flag, extra: 1 }, [flag], 'not json']) {
    write(changed)
    assert.equal(guidanceSwitched(stateDir), false, JSON.stringify(changed))
  }
  rmSync(join(stateDir, 'switch.json'))
  mkdirSync(join(stateDir, 'switch.json'))
  assert.equal(guidanceSwitched(stateDir), false, 'a directory')
})
