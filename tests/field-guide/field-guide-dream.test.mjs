import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import Ajv2020 from 'ajv/dist/2020.js'
import { cliAt } from './older-cli.mjs'
import { fieldGuideSkillRoot } from './plugin-paths.mjs'

const script = fileURLToPath(new URL('scripts/field-guide.mjs', fieldGuideSkillRoot))
const dreamScript = fileURLToPath(new URL('scripts/field-guide-dream.mjs', fieldGuideSkillRoot))
const readSchema = (name) => JSON.parse(readFileSync(fileURLToPath(new URL(`schemas/${name}`, fieldGuideSkillRoot)), 'utf8'))
const ajv = new Ajv2020({ allErrors: true, strict: false, validateFormats: false })
const validateMemoryV2 = ajv.compile(readSchema('memory-v2.schema.json'))
ajv.addSchema(readSchema('consolidation-v1.schema.json'))
const validateDreamInput = ajv.compile(readSchema('dream-apply-v1.schema.json'))
// The UserPromptSubmit hook is the only caller that confirms guidance or approves a proposal.
const { confirmFromPrompt, promptInjection } = await import(new URL('scripts/field-guide.mjs', fieldGuideSkillRoot))

// The last released CLI before memory version 2, and 6.15.0, the last release before dream apply.
const releasedCommit = '347cdfd5a7b9f1d8c411964d406f638eb98c6514'
const release615Commit = 'c067c9143cf388a7dae102d4871e7d846c51ba19'
const releasedCli = (commit = releasedCommit) => cliAt(commit)

const homePathPattern = /\/(?:Users|home)\/[^/\s]+\/|[A-Za-z]:\\Users\\/u

const createRepo = ({ parent, name }) => {
  const repoRoot = join(parent, name)
  const git = (...args) => execFileSync('git', ['-C', repoRoot, ...args], { stdio: 'ignore' })
  execFileSync('git', ['init', repoRoot], { stdio: 'ignore' })
  git('config', 'user.name', 'Field Guide Test')
  git('config', 'user.email', 'field-guide@example.test')
  writeFileSync(join(repoRoot, 'README.md'), '# Test\n')
  git('add', 'README.md')
  git('commit', '-m', 'test: initialize repository')
  git('remote', 'add', 'origin', `git@github.com:example/${name}.git`)
  return repoRoot
}

// One machine: a guide, a repository, and a HOME of its own, so the writer gate never reads
// the real installed plugins.
const machine = ({ root, name = 'machine', repoRoot }) => {
  const guideRoot = join(root, `${name}-guide`)
  const home = join(root, `${name}-home`)
  mkdirSync(home, { recursive: true })
  const env = { ...process.env, HOME: home, CODEX_HOME: undefined, CLAUDE_CONFIG_DIR: undefined, T3CODE_THREAD_ID: undefined }
  // Runs a CLI and returns its parsed output, plus the raw text as stdout.
  const exec = ({ cli = script, command, args = [], expectFailure = false }) => {
    const result = spawnSync(process.execPath, [cli, command, '--repo-root', repoRoot, '--guide-root', guideRoot, ...args], { encoding: 'utf8', env })
    if (expectFailure) {
      assert.notEqual(result.status, 0, result.stdout)
      return result
    }
    assert.equal(result.status, 0, result.stderr)
    return { ...JSON.parse(result.stdout), stdout: result.stdout }
  }
  const inputFile = (value) => {
    const path = join(root, `input-${Math.random().toString(16).slice(2)}.json`)
    writeFileSync(path, `${JSON.stringify(value)}\n`)
    return path
  }
  const self = {
    guideRoot,
    home,
    exec,
    inputFile,
    learn: (learning, { scope = 'project', subjectKey = 'git-cleanup', turnId =learning.toLowerCase().replace(/[^a-z0-9]+/gu, '-'), cli, expectFailure = false, explicitPreference = true, linkedSubjects, relationship } = {}) => {
      const output = exec({
        cli,
        expectFailure,
        command: 'submit',
      args: ['--input', inputFile({
        schemaVersion: 1,
        decision: 'capture',
        confidence: 'high',
        scope,
        subjectKey,
        learning,
        explicitPreference,
        ...(linkedSubjects ? { linkedSubjects } : {}),
        ...(relationship ? { relationship } : {}),
        evidence: { summary: 'The user stated a cleanup preference.', pointers: [{ kind: 'conversation', client: 'codex', threadId: 'thread-1', turnId }] },
      })],
      })
      return expectFailure ? output : output.result.targetId
    },
    memory: () => JSON.parse(readFileSync(join(guideRoot, 'memory.json'), 'utf8')),
    record: (id) => self.memory().guidance.find((guidance) => guidance.id === id),
    activeIds: () => self.memory().guidance.filter(({ status }) => status === 'active').map(({ id }) => id).sort(),
    journal: () => (existsSync(join(guideRoot, 'operations.jsonl'))
      ? readFileSync(join(guideRoot, 'operations.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line))
      : []),
    consolidate: (input, { expectFailure, args = [] } = {}) => exec({
      command: 'consolidate',
      args: ['--input', inputFile({ schemaVersion: 1, reason: 'The records say the same thing.', source: 'agent', ...input }), ...args],
      expectFailure,
    }),
    // Previews, then applies with the preview token.
    consolidateApplied: (targetIds, learning = 'After a merge, remove its clean worktree and branch.') => {
      const input = { targetIds, replacement: { learning, confidence: 'high' } }
      const preview = self.consolidate(input).result
      assert.equal(preview.outcome, 'consolidate-preview')
      return self.consolidate({ ...input, apply: true, previewToken: preview.previewToken }).result
    },
    undo: (operationId, { expectFailure } = {}) => exec({ command: 'undo-operation', args: ['--id', operationId], expectFailure }),
    transition: (input, { expectFailure } = {}) => exec({
      command: 'transition',
      args: ['--input', inputFile({ schemaVersion: 1, reason: 'The user changed this learning.', source: 'user', ...input })],
      expectFailure,
    }),
    archive: (targetIds) => {
      const input = { schemaVersion: 1, action: 'archive', targetIds, reason: 'The user archived it.' }
      const preview = exec({ command: 'maintain', args: ['--input', inputFile(input)] }).result
      return exec({ command: 'maintain', args: ['--input', inputFile({ ...input, apply: true, previewToken: preview.previewToken })] }).result
    },
    dream: ({ subcommand, args, expectFailure }) => exec({ cli: dreamScript, command: subcommand, args, expectFailure }),
    plan: () => self.dream({ subcommand: 'plan' }),
    dreamApply: (input, { previewToken, expectFailure } = {}) => self.dream({
      subcommand: 'apply',
      args: ['--input', inputFile(input), ...(previewToken ? ['--preview-token', previewToken] : [])],
      expectFailure,
    }),
    confirm: (reference, { mainThread = true, prompt = `confirm fg:${reference}` } = {}) => confirmFromPrompt({ guideRoot, prompt, mainThread, host: 'claude' }),
    confirmed: (learning) => {
      const injection = promptInjection({ repoRoot, guideRoot, prompt: learning, excludeIds: [], mainThread: true })
      return Boolean(injection?.text.split('\n').some((line) => line.startsWith('- [confirmed]') && line.endsWith(learning)))
    },
    validate: () => exec({ command: 'validate' }),
    // Live guidance that a dream action can name as `live:claude-md`.
    writeClaudeMd: (text = '# Rules\n\nClean up after a merge.\n') => {
      mkdirSync(join(home, '.claude'), { recursive: true })
      writeFileSync(join(home, '.claude', 'CLAUDE.md'), text)
    },
  }
  exec({ command: 'init' })
  return self
}

const setup = (name) => {
  const root = mkdtempSync(join(tmpdir(), `field-guide-dream-${name}-`))
  const repoRoot = createRepo({ parent: root, name })
  return { root, repoRoot, guide: machine({ root, repoRoot }) }
}

const short = (id) => id.replace(/^\w+:v1:/u, '').slice(0, 8)
const cleanupTexts = [
  'After a merge, remove the merged worktree without asking.',
  'After a merge, remove the merged branch and worktree without asking.',
  'After a merge, delete the merged worktree and its branch without asking.',
]

// Every dream action names the subject state it was planned against.
const subjectFor = (plan, subjectKey = 'git-cleanup', scope = 'project') => plan.subjects.find((subject) => subject.subjectKey === subjectKey && subject.scope === scope)
const dreamInput = (plan, actions, subjectKey, scope) => {
  const subject = subjectFor(plan, subjectKey, scope)
  return {
    schemaVersion: 1,
    live: Object.fromEntries(plan.live.map(({ source, digest }) => [source, digest])),
    subjects: [{ subjectId: subject.subjectId, digest: subject.digest, actions }],
  }
}
// One input that lists the subjects of several inputs from the same plan.
const combinedInput = (...inputs) => ({ ...inputs[0], subjects: inputs.flatMap(({ subjects }) => subjects) })

test('consolidating three records into one and undoing it restores the prior active set', () => {
  const { guide } = setup('consolidate-undo')
  const [first, second, third] = cleanupTexts.map((learning) => guide.learn(learning))
  const unrelated = guide.learn('Name tests after the behavior they check.')
  guide.exec({ command: 'annotate', args: ['--id', first, '--triggers', 'pr-merged'] })
  guide.exec({ command: 'annotate', args: ['--id', second, '--triggers', 'handoff'] })
  const before = guide.activeIds()
  const revision = guide.memory().revision

  const preview = guide.consolidate({ targetIds: [first, second, third], replacement: { learning: 'After a merge, remove its clean worktree and branch.', confidence: 'high' } }).result
  assert.equal(guide.memory().revision, revision, 'a preview writes nothing')
  const applied = guide.consolidate({
    targetIds: [first, second, third],
    replacement: { learning: 'After a merge, remove its clean worktree and branch.', confidence: 'high' },
    apply: true,
    previewToken: preview.previewToken,
  }).result
  assert.equal(applied.outcome, 'consolidated')
  assert.equal(applied.undo, `undo-operation --id ${applied.operationId}`)
  const memory = guide.memory()
  assert.equal(memory.schemaVersion, 2)
  assert.ok(validateMemoryV2(memory), JSON.stringify(validateMemoryV2.errors))
  const replacement = guide.record(applied.replacementId)
  assert.deepEqual(replacement.consolidates, [first, second, third].sort())
  assert.equal(replacement.status, 'active')
  // Evidence carries over by reference; consolidation creates no evidence of its own.
  assert.equal(memory.evidence.length, 4)
  assert.deepEqual(replacement.evidenceIds.sort(), [first, second, third].flatMap((id) => guide.record(id).evidenceIds).sort())
  for (const id of [first, second, third]) {
    const last = guide.record(id).transitions.at(-1)
    assert.deepEqual([last.to, last.replacementId, last.operationId], ['superseded', applied.replacementId, applied.operationId])
  }
  const tagged = guide.exec({ command: 'retrieve', args: ['--event', 'handoff'] }).result.guidance.map(({ id }) => id)
  assert.deepEqual(tagged, [applied.replacementId], 'triggers move to the replacement')
  assert.deepEqual(guide.activeIds(), [applied.replacementId, unrelated].sort())
  guide.validate()

  const undone = guide.undo(applied.operationId).result
  assert.equal(undone.outcome, 'undone')
  assert.deepEqual(undone.restoredIds.sort(), [first, second, third].sort())
  assert.deepEqual(guide.activeIds(), before)
  assert.equal(guide.record(applied.replacementId).status, 'withdrawn')
  // Like the consolidation, the undo journals the revocations it mints, so a crash never lowers protection.
  const undoEntry = guide.journal().find(({ type, operationId }) => type === 'pending' && operationId === undone.operationId)
  assert.equal(undoEntry.revocationIds.length, 4)
  guide.validate()
  const afterUndo = readFileSync(join(guide.guideRoot, 'memory.md'), 'utf8')
  assert.equal(guide.undo(applied.operationId).result.outcome, 'already-undone')
  assert.equal(readFileSync(join(guide.guideRoot, 'memory.md'), 'utf8'), afterUndo, 'a repeated undo changes nothing')
})

test('undo leaves a record retired that something else retired after the consolidation', () => {
  const { guide } = setup('independent-retirement')
  const [first, second] = cleanupTexts.map((learning) => guide.learn(learning))
  const applied = guide.consolidateApplied([first, second])
  guide.archive([first])
  const deletion = guide.exec({ command: 'delete', args: ['--input', guide.inputFile({ schemaVersion: 1, targetId: first })], expectFailure: true })
  assert.match(deletion.stderr, /referenced by another guidance record/)

  const undone = guide.undo(applied.operationId).result
  assert.deepEqual(undone.restoredIds, [second])
  assert.deepEqual(undone.keptRetiredIds, [first])
  assert.equal(guide.record(first).status, 'archived')
  assert.equal(guide.record(second).status, 'active')
  guide.validate()
})

test('transition undo and withdraw refuse a consolidated replacement and name undo-operation', () => {
  const { guide } = setup('transition-undo-refused')
  const [first, second, third] = cleanupTexts.map((learning) => guide.learn(learning))
  const applied = guide.consolidateApplied([first, second])
  for (const action of ['undo', 'withdraw']) {
    const refused = guide.transition({ action, targetId: applied.replacementId }, { expectFailure: true })
    assert.match(refused.stderr, new RegExp(`${action} cannot retire a consolidated replacement; run undo-operation --id ${applied.operationId}`))
  }
  assert.equal(guide.record(applied.replacementId).status, 'active')
  // A replacement that still supersedes records cannot itself be consolidated.
  const refused = guide.consolidate({ targetIds: [applied.replacementId, third], replacement: { learning: 'Clean up merges.', confidence: 'high' } }, { expectFailure: true })
  assert.match(refused.stderr, /still replaces superseded guidance/)
})

test('a crash between the journal and the store recovers', () => {
  const { guide } = setup('crash-recovery')
  const [first, second, third] = cleanupTexts.map((learning) => guide.learn(learning))
  const journalPath = join(guide.guideRoot, 'operations.jsonl')

  // Crash after the store write and before the commit line: recovery commits it.
  const applied = guide.consolidateApplied([first, second])
  const withoutCommit = readFileSync(journalPath, 'utf8').trim().split('\n').filter((line) => !(JSON.parse(line).type === 'commit' && line.includes(applied.operationId)))
  writeFileSync(journalPath, `${withoutCommit.join('\n')}\n`)
  guide.undo(applied.operationId)
  assert.ok(guide.journal().some(({ type, operationId, recovered }) => type === 'commit' && operationId === applied.operationId && recovered === true))
  assert.equal(guide.record(first).status, 'active')

  // Crash after the pending line and before the store write: recovery aborts it.
  const pending = { ...guide.journal().find(({ type, operationId }) => type === 'pending' && operationId === applied.operationId), operationId: `operation:v1:${'f'.repeat(64)}`, fingerprints: [third.replace('guidance', 'fingerprint')] }
  appendFileSync(journalPath, `${JSON.stringify(pending)}\n`)
  const memoryBefore = readFileSync(join(guide.guideRoot, 'memory.md'), 'utf8')
  const aborted = guide.undo(pending.operationId, { expectFailure: true })
  assert.match(aborted.stderr, /never applied/)
  assert.ok(guide.journal().some(({ type, operationId }) => type === 'abort' && operationId === pending.operationId))
  assert.equal(readFileSync(join(guide.guideRoot, 'memory.md'), 'utf8'), memoryBefore)
  guide.validate()
})

test('a crash between a dream run\'s memory commit and its run entry recovers the run', () => {
  const { root, guide } = setup('run-recovery')
  const [first, second] = cleanupTexts.slice(0, 2).map((learning) => guide.learn(learning))
  const input = dreamInput(guide.plan(), [{ action: 'consolidate', targetIds: [first, second], replacement: { learning: 'After a merge, remove its clean worktree and branch.', confidence: 'high' }, reason: 'Same rule.' }])
  const { previewToken } = guide.dreamApply(input)
  const snapshot = join(root, 'guide-before-apply')
  cpSync(guide.guideRoot, snapshot, { recursive: true })
  const applied = guide.dreamApply(input, { previewToken })
  const journalPath = join(guide.guideRoot, 'operations.jsonl')
  const lines = readFileSync(journalPath, 'utf8').trim().split('\n')

  // Memory committed and the run entry is missing: the retry returns the run's result and writes
  // nothing; the next run records it.
  writeFileSync(journalPath, `${lines.filter((line) => JSON.parse(line).type !== 'run').join('\n')}\n`)
  const crashed = readFileSync(journalPath, 'utf8')
  const retried = guide.dreamApply(input, { previewToken })
  assert.equal(retried.outcome, 'already-applied')
  assert.deepEqual(retried.operations, applied.operations)
  assert.equal(readFileSync(journalPath, 'utf8'), crashed)
  guide.learn(cleanupTexts[2], { subjectKey: 'branch-hygiene' })
  reviewPlanned(guide, guide.plan())
  assert.ok(guide.journal().some(({ type, runId, recovered }) => type === 'run' && runId === applied.runId && recovered === true))

  // Memory never written: recovery aborts the operation and records no run, so a new preview applies it.
  rmSync(guide.guideRoot, { recursive: true })
  cpSync(snapshot, guide.guideRoot, { recursive: true })
  writeFileSync(journalPath, `${lines.filter((line) => !['commit', 'run'].includes(JSON.parse(line).type)).join('\n')}\n`)
  const reapplied = guide.dreamApply(input, { previewToken: guide.dreamApply(input).previewToken })
  assert.equal(reapplied.outcome, 'applied')
  assert.equal(guide.record(first).status, 'superseded')
  assert.equal(guide.journal().filter(({ type, runId }) => type === 'run' && runId === applied.runId).length, 1)
  guide.validate()
})

test('a declined set is not proposed again', () => {
  const { guide } = setup('declined-set')
  const [first, second] = cleanupTexts.slice(0, 2).map((learning) => guide.learn(learning))
  const planned = subjectFor(guide.plan())
  assert.deepEqual(planned.overlapGroups, [[first, second].sort()])

  const applied = guide.consolidateApplied([first, second])
  guide.undo(applied.operationId)
  const undoEntry = guide.journal().find(({ type, action }) => type === 'pending' && action === 'undo-operation')
  assert.deepEqual(undoEntry.declined, [first, second].map((id) => id.replace('guidance', 'fingerprint')).sort())
  const plan = guide.plan()
  assert.deepEqual(subjectFor(plan).overlapGroups, [])
  const rejected = guide.dreamApply(dreamInput(plan, [{ action: 'consolidate', targetIds: [first, second], replacement: { learning: 'After a merge, clean up.', confidence: 'high' }, reason: 'Same rule.' }]), { expectFailure: true })
  assert.match(rejected.stderr, /subjects\[0\]\.actions\[0\] \(consolidate\) rejected: .*declined.*; the run applied nothing/)
})

test('an undone consolidation of confirmed records is declined and not proposed again', () => {
  const { guide } = setup('declined-proposal')
  const [first, second] = cleanupTexts.slice(0, 2).map((learning) => guide.learn(learning))
  guide.confirm(short(first))
  const input = { targetIds: [first, second], replacement: { learning: 'After a merge, remove its clean worktree and branch.', confidence: 'high' } }
  const reference = guide.consolidate(input).result.confirmPrompt.slice('confirm fg:'.length)
  guide.confirm(reference)
  const applied = guide.exec({ command: 'consolidate', args: ['--approval', reference] }).result
  guide.undo(applied.operationId)
  // A restore revokes confirmations, so the user confirms the record again. The withdrawn
  // replacement keeps its text, so a new proposal for the set needs new text.
  guide.confirm(short(first))
  const retry = { ...input, replacement: { learning: 'After a merge, clean up its worktree and branch.', confidence: 'high' } }
  assert.match(guide.consolidate(retry, { expectFailure: true }).stderr, /declined/)
  assert.equal(JSON.parse(readFileSync(join(guide.guideRoot, 'proposals.json'), 'utf8')).proposals.length, 1)
})

test('dream apply rejects a stale preview and a changed subject digest', () => {
  const { guide } = setup('stale-preview')
  const [first, second] = cleanupTexts.map((learning) => guide.learn(learning))
  const input = dreamInput(guide.plan(), [{ action: 'consolidate', targetIds: [first, second], replacement: { learning: 'After a merge, remove its clean worktree and branch.', confidence: 'high' }, reason: 'Same rule.' }])
  assert.ok(validateDreamInput(input), JSON.stringify(validateDreamInput.errors))
  const preview = guide.dreamApply(input)
  assert.equal(preview.outcome, 'preview')

  guide.exec({ command: 'submit', args: ['--input', guide.inputFile({ schemaVersion: 1, decision: 'capture', confidence: 'low', scope: 'project', subjectKey: 'naming', learning: 'Name tests after behavior.', evidence: { summary: 'A naming note.', pointers: [{ kind: 'manual', sourceLabel: 'Direct request' }] } })] })
  assert.match(guide.dreamApply(input, { previewToken: preview.previewToken, expectFailure: true }).stderr, /current dry-run previewToken/)

  guide.learn('After a merge, prune remote branches too.')
  assert.match(guide.dreamApply(input, { expectFailure: true }).stderr, /subject .* changed since the plan/)
  assert.equal(guide.record(first).status, 'active')
})

test('replaying a finished dream run changes nothing', () => {
  const { guide } = setup('replay')
  const [first, second] = cleanupTexts.map((learning) => guide.learn(learning))
  const input = dreamInput(guide.plan(), [{ action: 'consolidate', targetIds: [first, second], replacement: { learning: 'After a merge, remove its clean worktree and branch.', confidence: 'high' }, reason: 'Same rule.' }])
  const applied = guide.dreamApply(input, { previewToken: guide.dreamApply(input).previewToken })
  assert.equal(applied.outcome, 'applied')
  assert.equal(applied.operations.length, 1)
  assert.equal(applied.undoWindowDays, 90)
  assert.equal(guide.record(first).status, 'superseded')

  const files = ['memory.md', 'operations.jsonl'].map((name) => readFileSync(join(guide.guideRoot, name), 'utf8'))
  assert.equal(guide.dreamApply(input).outcome, 'already-applied')
  assert.equal(guide.dreamApply(input, { previewToken: 'anything' }).outcome, 'already-applied')
  assert.deepEqual(['memory.md', 'operations.jsonl'].map((name) => readFileSync(join(guide.guideRoot, name), 'utf8')), files)
  const next = guide.plan()
  assert.equal(subjectFor(next), undefined, 'a subject the run resolved is not reviewed again')
  assert.equal(next.skippedSubjects, 1)
})

test('dream apply and consolidate reject confirmation fields', () => {
  const { guide } = setup('confirmation-fields')
  const [first, second] = cleanupTexts.map((learning) => guide.learn(learning))
  const plan = guide.plan()
  const action = { action: 'consolidate', targetIds: [first, second], replacement: { learning: 'After a merge, clean up.', confidence: 'high' }, reason: 'Same rule.' }
  for (const input of [
    dreamInput(plan, [{ ...action, confirmed: true }]),
    dreamInput(plan, [{ ...action, replacement: { ...action.replacement, explicitPreference: true } }]),
    { ...dreamInput(plan, [action]), approval: 'proposal:v1:abc' },
    dreamInput(plan, [{ action: 'flag', kind: 'conflict', targetIds: [first], reason: 'Conflicts.', confirmations: [] }]),
  ]) {
    assert.match(guide.dreamApply(input, { expectFailure: true }).stderr, /confirmation field/)
  }
  const consolidation = guide.consolidate({ targetIds: [first, second], replacement: { learning: 'After a merge, clean up.', confidence: 'high' }, confirmed: true }, { expectFailure: true })
  assert.match(consolidation.stderr, /confirmation field/)
  assert.equal(guide.journal().length, 0)
})

test('consolidating confirmed guidance needs the user\'s exact approval of the stored proposal', () => {
  const { guide } = setup('confirmed-approval')
  const [first, second] = cleanupTexts.map((learning) => guide.learn(learning))
  assert.match(guide.confirm(short(first)).systemMessage, /confirmed/)
  const learning = 'After a merge, remove its clean worktree and branch.'
  const memoryBefore = readFileSync(join(guide.guideRoot, 'memory.md'), 'utf8')

  const refused = guide.consolidate({ targetIds: [first, second], replacement: { learning, confidence: 'high' }, apply: true, previewToken: 'unused' }).result
  assert.equal(refused.outcome, 'approval-required')
  assert.match(refused.confirmPrompt, /^confirm fg:proposal:[0-9a-f]{12}$/u)
  assert.equal(readFileSync(join(guide.guideRoot, 'memory.md'), 'utf8'), memoryBefore, 'confirmed records are not rewritten')
  const reference = refused.confirmPrompt.slice('confirm fg:'.length)
  assert.match(guide.exec({ command: 'consolidate', args: ['--approval', reference], expectFailure: true }).stderr, /no approval from the user/)

  // Only the exact prompt, typed in a main thread, approves.
  for (const prompt of [`Please ${refused.confirmPrompt}`, `"${refused.confirmPrompt}"`, `${refused.confirmPrompt} confirm fg:${short(second)}`]) {
    assert.equal(guide.confirm(reference, { prompt }).exact, false)
  }
  assert.match(guide.confirm(reference, { mainThread: false }).systemMessage, /nothing confirmed/)
  assert.match(guide.exec({ command: 'consolidate', args: ['--approval', reference], expectFailure: true }).stderr, /no approval from the user/)
  assert.match(guide.confirm(reference).systemMessage, /approved .*the replacement will be confirmed/)

  // An approval binds the stored text: editing the proposal after approval voids it.
  const proposalsPath = join(guide.guideRoot, 'proposals.json')
  const stored = readFileSync(proposalsPath, 'utf8')
  writeFileSync(proposalsPath, stored.replace(learning, 'After a merge, delete everything.'))
  assert.match(guide.exec({ command: 'consolidate', args: ['--approval', reference], expectFailure: true }).stderr, /does not match/)
  writeFileSync(proposalsPath, stored)

  const applied = guide.exec({ command: 'consolidate', args: ['--approval', reference] }).result
  assert.equal(applied.outcome, 'consolidated')
  assert.equal(guide.record(first).status, 'superseded')
  assert.equal(guide.confirmed(learning), true, 'the approved replacement is confirmed in the same commit')
  assert.match(guide.exec({ command: 'consolidate', args: ['--approval', reference], expectFailure: true }).stderr, /already applied/)
  guide.validate()
})

test('an expired proposal cannot be approved', () => {
  const { guide } = setup('expired-proposal')
  const [first, second] = cleanupTexts.map((learning) => guide.learn(learning))
  guide.confirm(short(first))
  const refused = guide.consolidate({ targetIds: [first, second], replacement: { learning: 'After a merge, clean up.', confidence: 'high' } }).result
  const proposalsPath = join(guide.guideRoot, 'proposals.json')
  const proposals = JSON.parse(readFileSync(proposalsPath, 'utf8'))
  proposals.proposals[0].expiresAt = '2020-01-01T00:00:00.000Z'
  writeFileSync(proposalsPath, `${JSON.stringify(proposals, null, 2)}\n`)
  assert.match(guide.confirm(refused.confirmPrompt.slice('confirm fg:'.length)).systemMessage, /nothing confirmed; .*expired/)
})

test('dream apply changes no confirmed record and queues a contradiction with confirmed guidance', () => {
  const { guide } = setup('confirmed-queue')
  const [first, second, third] = cleanupTexts.map((learning) => guide.learn(learning))
  const fourth = guide.learn('After a merge, delete its worktree and branch without asking.')
  const shared = guide.learn('After a merge, delete the remote branch.', { scope: 'shared' })
  guide.confirm(short(first))
  guide.confirm(short(second))
  guide.writeClaudeMd()
  const plan = guide.plan()
  const project = subjectFor(plan)
  const sharedSubject = subjectFor(plan, 'git-cleanup', 'shared')
  const input = {
    schemaVersion: 1,
    live: Object.fromEntries(plan.live.map(({ source, digest }) => [source, digest])),
    subjects: [
      {
        subjectId: project.subjectId,
        digest: project.digest,
        actions: [
          { action: 'archive', targetId: first, duplicateOf: 'live:claude-md', reason: 'Global guidance says this.' },
          { action: 'contradiction', targetId: second, conflictingId: third, reason: 'One asks first, one does not.' },
          { action: 'consolidate', targetIds: [first, fourth], replacement: { learning: 'After a merge, remove its clean worktree and branch.', confidence: 'high' }, reason: 'Same rule.' },
        ],
      },
      {
        subjectId: sharedSubject.subjectId,
        digest: sharedSubject.digest,
        actions: [{ action: 'archive', targetId: shared, duplicateOf: 'live:claude-md', reason: 'Global guidance says this.' }],
      },
    ],
  }
  const memoryBefore = readFileSync(join(guide.guideRoot, 'memory.md'), 'utf8')
  const applied = guide.dreamApply(input, { previewToken: guide.dreamApply(input).previewToken })
  assert.equal(readFileSync(join(guide.guideRoot, 'memory.md'), 'utf8'), memoryBefore, 'nothing applied to confirmed or shared records')
  assert.deepEqual(applied.operations, [])
  assert.deepEqual(applied.queued.map(({ kind, targetId }) => [kind, targetId]), [['contradiction', second]])
  assert.deepEqual(applied.flags.map(({ kind, targetIds }) => [kind, targetIds]), [['confirmed-duplicate', [first]], ['shared-proposal', [shared]]])
  assert.equal(applied.proposals.length, 1)
  assert.match(applied.proposals[0].confirmPrompt, /^confirm fg:proposal:/u)
  assert.equal(guide.confirmed(cleanupTexts[0]), true)
  // Queued decisions and flags live only in the report, so their subjects are reviewed again.
  const next = guide.plan()
  assert.ok(subjectFor(next) && subjectFor(next, 'git-cleanup', 'shared'))
})

test('dream apply flags archives and consolidations of tracked project records', () => {
  const { guide } = setup('dream-synced-project')
  const [first, second, third] = cleanupTexts.map((learning) => guide.learn(learning))
  writeFileSync(join(guide.guideRoot, 'hub.json'), JSON.stringify({ url: 'https://hub.example.test', projects: true }))
  guide.writeClaudeMd()
  const input = dreamInput(guide.plan(), [
    { action: 'archive', targetId: first, duplicateOf: 'live:claude-md', reason: 'Global guidance says this.' },
    { action: 'consolidate', targetIds: [second, third], replacement: { learning: 'Clean up a merged branch.', confidence: 'high' }, reason: 'Same rule.' },
  ])
  const applied = guide.dreamApply(input, { previewToken: guide.dreamApply(input).previewToken })
  assert.deepEqual(applied.flags.map(({ kind, targetIds }) => [kind, targetIds]), [
    ['shared-proposal', [first]], ['shared-overlap', [second, third]],
  ])
  assert.deepEqual(applied.operations, [])
  assert.deepEqual(guide.activeIds(), [first, second, third].sort())
})

test('dream apply archives an unconfirmed project duplicate reversibly', () => {
  const { guide } = setup('reversible-archive')
  const [first] = cleanupTexts.map((learning) => guide.learn(learning))
  guide.writeClaudeMd()
  const input = dreamInput(guide.plan(), [{ action: 'archive', targetId: first, duplicateOf: 'live:claude-md', reason: 'Global guidance says this.' }])
  const applied = guide.dreamApply(input, { previewToken: guide.dreamApply(input).previewToken })
  assert.equal(guide.record(first).status, 'archived')
  assert.equal(guide.memory().schemaVersion, 2, 'a journaled archive alone makes the store version 2')
  const undone = guide.undo(applied.operations[0].operationId).result
  assert.equal(guide.record(first).status, 'active')
  assert.match(guide.undo(undone.operationId, { expectFailure: true }).stderr, /cannot undo an undo; archive the record again/)
  guide.validate()
  // A manual archive stays final.
  guide.archive([first])
  assert.match(guide.transition({ action: 'undo', targetId: first }, { expectFailure: true }).stderr, /candidate or active target/)
})

// Stores a proposal that replaces a confirmed record, approves it with the user's exact prompt,
// and returns its reference.
const approvedProposal = ({ guide, targetIds, learning }) => {
  const reference = guide.consolidate({ targetIds, replacement: { learning, confidence: 'high' } }).result.confirmPrompt.slice('confirm fg:'.length)
  assert.match(guide.confirm(reference).systemMessage, /approved .*the replacement will be confirmed/)
  return reference
}

// A guide with two cleanup records, the first confirmed, and an approved proposal to replace them.
const approvedSetup = (name) => {
  const { guide } = setup(name)
  const [first, second] = cleanupTexts.slice(0, 2).map((learning) => guide.learn(learning))
  guide.confirm(short(first))
  const learning = 'After a merge, remove its clean worktree and branch.'
  return { guide, first, second, learning, reference: approvedProposal({ guide, targetIds: [first, second], learning }) }
}

test('an approval binds the exact replacement text and whether the replacement is confirmed', () => {
  const { guide, first, learning, reference } = approvedSetup('approval-binding')

  const proposalsPath = join(guide.guideRoot, 'proposals.json')
  const stored = readFileSync(proposalsPath, 'utf8')
  assert.match(stored, /"confirmsReplacement": true/)
  const tampered = stored.replace('"confirmsReplacement": true', '"confirmsReplacement": false')
    .replace(/"confirmedFingerprints": \[[^\]]*\]/u, '"confirmedFingerprints": []')
  writeFileSync(proposalsPath, tampered)
  assert.match(guide.exec({ command: 'consolidate', args: ['--approval', reference], expectFailure: true }).stderr, /does not match/)
  writeFileSync(proposalsPath, stored)

  // The approval binds the exact text, not only the case-folded fingerprint.
  writeFileSync(proposalsPath, stored.replace(learning, learning.toUpperCase()))
  assert.match(guide.exec({ command: 'consolidate', args: ['--approval', reference], expectFailure: true }).stderr, /does not match/)
  writeFileSync(proposalsPath, stored)

  const result = guide.exec({ command: 'consolidate', args: ['--approval', reference] }).result
  assert.equal(result.confirmed, true)
  assert.equal(guide.record(first).status, 'superseded')
  assert.equal(guide.confirmed(learning), true)
})

test('a dream run keeps every record another action names as its duplicate', () => {
  const { guide } = setup('kept-duplicates')
  const [first, second, third] = cleanupTexts.map((learning) => guide.learn(learning))
  const plan = guide.plan()
  const archive = (targetId, duplicateOf) => ({ action: 'archive', targetId, duplicateOf, reason: 'Same as the other.' })
  for (const actions of [
    [archive(first, second), archive(second, first)],
    [archive(first, second), archive(second, third)],
    [archive(first, second), { action: 'consolidate', targetIds: [second, third], replacement: { learning: 'After a merge, clean up.', confidence: 'high' }, reason: 'Same rule.' }],
  ]) {
    const rejected = guide.dreamApply(dreamInput(plan, actions), { expectFailure: true })
    assert.match(rejected.stderr, /subjects\[0\]\.actions\[\d\] \((archive|consolidate)\) rejected: .* is kept .*; the run applied nothing/)
  }
  // A shared pair would only be flagged, but two flags that each keep the other still contradict.
  const shared = cleanupTexts.slice(0, 2).map((learning) => guide.learn(learning, { scope: 'shared' }))
  const sharedPlan = guide.plan()
  const sharedInput = dreamInput(sharedPlan, [archive(shared[0], shared[1]), archive(shared[1], shared[0])], 'git-cleanup', 'shared')
  // The project subject with the same key applies with it, so the input lists it too.
  sharedInput.subjects.push({ subjectId: subjectFor(sharedPlan).subjectId, digest: subjectFor(sharedPlan).digest, actions: [] })
  assert.match(guide.dreamApply(sharedInput, { expectFailure: true }).stderr, /actions\[0\] \(archive\) rejected: .* is kept /)
  assert.deepEqual(guide.activeIds(), [first, second, third, ...shared].sort())
  assert.equal(guide.journal().length, 0)
})

test('a live source that is absent cannot be named as a duplicate or a live edit', () => {
  const { guide } = setup('absent-live')
  const [first] = cleanupTexts.map((learning) => guide.learn(learning))
  const plan = guide.plan()
  for (const action of [
    { action: 'archive', targetId: first, duplicateOf: 'live:claude-md', reason: 'Global guidance says this.' },
    { action: 'flag', kind: 'live-edit', targetIds: [first], source: 'claude-md', reason: 'Global guidance should say this.' },
  ]) {
    assert.match(guide.dreamApply(dreamInput(plan, [action]), { expectFailure: true }).stderr, /live guidance claude-md is not present on this machine/)
  }
  assert.equal(guide.record(first).status, 'active')
})

test('dream apply refuses to archive a consolidated replacement before it writes anything', () => {
  const { guide } = setup('archive-replacement')
  const [first, second] = cleanupTexts.slice(0, 2).map((learning) => guide.learn(learning))
  const applied = guide.consolidateApplied([first, second])
  guide.writeClaudeMd()
  const files = () => ['memory.md', 'annotations.json', 'operations.jsonl'].map((name) => readFileSync(join(guide.guideRoot, name), 'utf8'))
  const before = files()
  const input = dreamInput(guide.plan(), [{ action: 'archive', targetId: applied.replacementId, duplicateOf: 'live:claude-md', reason: 'Global guidance says this.' }])
  assert.match(guide.dreamApply(input, { expectFailure: true }).stderr, /still replaces superseded guidance.*; the run applied nothing/)
  assert.deepEqual(files(), before)
  guide.validate()
})

// Time passes: the stored proposal and the run that stored it both record its expiry.
const expireProposal = (guide) => {
  const { expiresAt } = JSON.parse(readFileSync(join(guide.guideRoot, 'proposals.json'), 'utf8')).proposals[0]
  for (const name of ['proposals.json', 'operations.jsonl']) {
    const path = join(guide.guideRoot, name)
    writeFileSync(path, readFileSync(path, 'utf8').replaceAll(expiresAt, '2020-01-01T00:00:00.000Z'))
  }
}

test('an expired proposal makes its subject reviewable again', () => {
  const { guide } = setup('expired-schedule')
  const [first, second] = cleanupTexts.slice(0, 2).map((learning) => guide.learn(learning))
  guide.confirm(short(first))
  const input = dreamInput(guide.plan(), [{ action: 'consolidate', targetIds: [first, second], replacement: { learning: 'After a merge, remove its clean worktree and branch.', confidence: 'high' }, reason: 'Same rule.' }])
  assert.equal(guide.dreamApply(input, { previewToken: guide.dreamApply(input).previewToken }).proposals.length, 1)
  assert.equal(subjectFor(guide.plan()), undefined, 'a pending proposal waits for the user')

  expireProposal(guide)
  const lapsed = guide.plan()
  assert.ok(subjectFor(lapsed), 'an expired proposal is reviewed again')

  // A finished run is final: replaying its input after the lapse returns its report and writes nothing.
  const files = storeFiles(guide)
  const replayed = guide.dreamApply(input, { previewToken: 'unused' })
  assert.equal(replayed.outcome, 'already-applied')
  assert.deepEqual(storeFiles(guide), files)

  // The new plan names the lapse in the subject's digest, so its review is a new run.
  assert.notEqual(subjectFor(lapsed).digest, input.subjects[0].digest)
  const fresh = dreamInput(lapsed, input.subjects[0].actions)
  const again = guide.dreamApply(fresh, { previewToken: guide.dreamApply(fresh).previewToken })
  assert.equal(again.outcome, 'applied')
  assert.notEqual(again.runId, replayed.runId)
  assert.ok(Date.parse(again.proposals[0].expiresAt) > Date.now())
  assert.equal(subjectFor(guide.plan()), undefined)
  assert.equal(guide.journal().filter(({ type, runId }) => type === 'run' && runId === replayed.runId).length, 1)
})

test('dream plan writes nothing and its output and the journal hold no home paths or raw text', () => {
  const { root, guide } = setup('privacy')
  mkdirSync(join(guide.home, '.claude'), { recursive: true })
  mkdirSync(join(guide.home, '.agents', 'skills', 'cleanup'), { recursive: true })
  writeFileSync(join(guide.home, '.claude', 'CLAUDE.md'), '# Rules\n\nRead /home/someone/.agents/roles.md before work.\nSee https://example.test/page?ticket=4711 and set api_key = hunter2value.\nUser: keep my private plan here\n-----BEGIN PRIVATE KEY-----\nMIIBVgIBADANBgkq\n-----END PRIVATE KEY-----\nOr http://example.test/x?session=abc\n')
  writeFileSync(join(guide.home, '.agents', 'skills', 'cleanup', 'SKILL.md'), '---\nname: cleanup\ndescription: "Clean up after a merge."\n---\n\nBody text the plan leaves out.\n')
  const [first, second] = cleanupTexts.map((learning) => guide.learn(learning))
  const shared = cleanupTexts.slice(0, 2).map((learning) => guide.learn(learning, { scope: 'shared' }))
  const snapshot = () => readdirSync(guide.guideRoot, { recursive: true, withFileTypes: true })
    .map((entry) => join(entry.parentPath, entry.name))
    .sort()
    .map((path) => [path, statSync(path).isFile() ? readFileSync(path, 'utf8') : 'directory'])
  const before = snapshot()
  const plan = guide.plan()
  assert.deepEqual(snapshot(), before, 'dream plan writes nothing')
  assert.doesNotMatch(plan.stdout, homePathPattern)
  assert.ok(!plan.stdout.includes(root), 'no temporary or home directory path')
  assert.doesNotMatch(plan.stdout, /The user stated a cleanup preference|Body text the plan leaves out/)
  assert.match(plan.stdout, /Read ~\/\.agents\/roles\.md/)
  assert.doesNotMatch(plan.stdout, /ticket=4711|hunter2value|private plan|MIIBVgIBADANBgkq|session=abc/, 'live text is redacted like stored text')
  assert.deepEqual(plan.live.find(({ source }) => source === 'skills').text.trim(), 'cleanup: Clean up after a merge.')
  const withoutLive = { ...dreamInput(plan, [{ action: 'flag', kind: 'conflict', targetIds: [first], reason: 'Conflicts.' }]), live: {} }
  assert.match(guide.dreamApply(withoutLive, { expectFailure: true }).stderr, /live guidance claude-md changed since the plan/)

  // A run entry holds its report, here two flags, without guidance text.
  const sharedSubject = subjectFor(plan, 'git-cleanup', 'shared')
  const flagged = dreamInput(plan, [{ action: 'flag', kind: 'conflict', targetIds: [first], reason: 'Conflicts.' }])
  const run = {
    ...flagged,
    subjects: [
      ...flagged.subjects,
      { subjectId: sharedSubject.subjectId, digest: sharedSubject.digest, actions: [{ action: 'consolidate', targetIds: shared, replacement: { learning: 'After a merge, remove its clean worktree and branch.', confidence: 'high' }, reason: 'Same rule.' }] },
    ],
  }
  const dreamed = guide.dreamApply(run, { previewToken: guide.dreamApply(run).previewToken })
  assert.deepEqual(dreamed.flags.map(({ kind }) => kind), ['conflict', 'shared-overlap'])

  const applied = guide.consolidateApplied([first, second])
  guide.undo(applied.operationId)
  const journal = readFileSync(join(guide.guideRoot, 'operations.jsonl'), 'utf8')
  assert.doesNotMatch(journal, homePathPattern)
  assert.ok(!journal.includes(root))
  for (const learning of [...cleanupTexts, 'After a merge, remove its clean worktree and branch.']) assert.ok(!journal.includes(learning), 'the journal holds no guidance text')
})

test('the consolidation writer refuses while another host\'s installed plugin cannot read memory version 2', () => {
  const { guide } = setup('writer-gate')
  const [first, second] = cleanupTexts.map((learning) => guide.learn(learning))
  // A current copy ships the version 2 schema and the run-entry schema.
  const installCopy = (path, { v2 }) => {
    mkdirSync(join(path, 'skills', 'field-guide', 'schemas'), { recursive: true })
    if (!v2) return
    for (const schema of ['memory-v2.schema.json', 'dream-apply-v1.schema.json']) writeFileSync(join(path, 'skills', 'field-guide', 'schemas', schema), '{}\n')
  }
  const claudeCopy = join(guide.home, '.claude', 'plugins', 'cache', 'filip-stack', 'field-guide', '6.12.0')
  const codexCopy = join(guide.home, '.codex', 'plugins', 'cache', 'filip-stack', 'field-guide', '6.12.0')
  installCopy(claudeCopy, { v2: false })
  writeFileSync(join(guide.home, '.claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'field-guide@filip-stack': [{ installPath: claudeCopy, version: '6.12.0' }] } }))
  installCopy(codexCopy, { v2: true })
  const memoryBefore = readFileSync(join(guide.guideRoot, 'memory.md'), 'utf8')
  const attempt = () => {
    const input = { targetIds: [first, second], replacement: { learning: 'After a merge, clean up.', confidence: 'high' } }
    const preview = guide.consolidate(input).result
    return guide.consolidate({ ...input, apply: true, previewToken: preview.previewToken }, { expectFailure: true })
  }
  assert.match(attempt().stderr, /Claude .*older/)
  installCopy(claudeCopy, { v2: true })
  rmSync(codexCopy, { recursive: true })
  installCopy(codexCopy, { v2: false })
  assert.match(attempt().stderr, /Codex .*older/)
  assert.equal(readFileSync(join(guide.guideRoot, 'memory.md'), 'utf8'), memoryBefore)

  installCopy(codexCopy, { v2: true })
  const applied = guide.consolidateApplied([first, second])
  assert.equal(applied.outcome, 'consolidated')

  // Every writer of version 2 checks: undo and a nightly change refuse while a copy is older.
  rmSync(codexCopy, { recursive: true })
  installCopy(codexCopy, { v2: false })
  assert.match(guide.undo(applied.operationId, { expectFailure: true }).stderr, /Codex .*older/)
  guide.writeClaudeMd()
  const third = guide.activeIds().find((id) => id !== applied.replacementId)
  const archive = dreamInput(guide.plan(), [{ action: 'archive', targetId: third, duplicateOf: 'live:claude-md', reason: 'Global guidance says this.' }])
  const preview = guide.dreamApply(archive)
  assert.match(guide.dreamApply(archive, { previewToken: preview.previewToken, expectFailure: true }).stderr, /Codex .*older/)
  assert.equal(guide.record(third).status, 'active')
})

// Installs a Codex Field Guide copy in the plugin cache and returns its schemas directory; a v2
// copy ships the version 2 schema.
const installCodexCopy = ({ guide, marketplace, version, v2 }) => {
  const path = join(guide.home, '.codex', 'plugins', 'cache', marketplace, 'field-guide', version, 'skills', 'field-guide', 'schemas')
  mkdirSync(path, { recursive: true })
  if (v2) writeFileSync(join(path, 'memory-v2.schema.json'), '{}\n')
  return path
}

test('dream apply refuses even a flag-only run while an installed copy cannot read run entries', () => {
  const { guide } = setup('run-reader-gate')
  const [first] = cleanupTexts.map((learning) => guide.learn(learning))
  // A 6.15.0 copy reads memory version 2 but rejects run entries, and with them the whole journal.
  const schemas = installCodexCopy({ guide, marketplace: 'filip-stack', version: '6.15.0', v2: true })
  writeFileSync(join(guide.home, '.codex', 'config.toml'), '[plugins."field-guide@filip-stack"]\nenabled = true\n')
  const run = dreamInput(guide.plan(), [{ action: 'flag', kind: 'conflict', targetIds: [first], reason: 'Conflicts.' }])
  const journalFile = join(guide.guideRoot, 'operations.jsonl')
  const journalBefore = existsSync(journalFile) ? readFileSync(journalFile, 'utf8') : null
  const preview = guide.dreamApply(run)
  assert.match(guide.dreamApply(run, { previewToken: preview.previewToken, expectFailure: true }).stderr, /Codex .*older and cannot read nightly run entries/)
  assert.equal(existsSync(journalFile) ? readFileSync(journalFile, 'utf8') : null, journalBefore)

  writeFileSync(join(schemas, 'dream-apply-v1.schema.json'), '{}\n')
  assert.equal(guide.dreamApply(run, { previewToken: preview.previewToken }).outcome, 'applied')
})

test('the writer gate checks only the Codex copy that loads', () => {
  const { guide } = setup('writer-gate-newest')
  const [first, second] = cleanupTexts.map((learning) => guide.learn(learning))
  const installCopy = (options) => installCodexCopy({ guide, ...options })
  // Codex loads the newest version of each installed plugin; an older directory is a stale leftover.
  installCopy({ marketplace: 'filip-stack', version: '6.9.0', v2: false })
  installCopy({ marketplace: 'filip-stack', version: '6.12.0', v2: true })
  // config.toml names the installed plugins, so a marketplace it does not list is ignored.
  installCopy({ marketplace: 'retired', version: '9.0.0', v2: false })
  writeFileSync(join(guide.home, '.codex', 'config.toml'), '[plugins."field-guide@filip-stack"]\nenabled = true\n')
  const input = { targetIds: [first, second], replacement: { learning: 'After a merge, clean up.', confidence: 'high' } }
  const preview = guide.consolidate(input).result
  installCopy({ marketplace: 'filip-stack', version: '6.13.0', v2: false })
  assert.match(guide.consolidate({ ...input, apply: true, previewToken: preview.previewToken }, { expectFailure: true }).stderr, /Codex .*6\.13\.0 is older/)
  rmSync(join(guide.home, '.codex', 'plugins', 'cache', 'filip-stack', 'field-guide', '6.13.0'), { recursive: true })
  assert.equal(guide.consolidate({ ...input, apply: true, previewToken: preview.previewToken }).result.outcome, 'consolidated')
})

test('the released CLI reads a store this version writes, and fails closed after a consolidation', () => {
  const { guide } = setup('released-cli')
  const released = releasedCli()
  const ids = cleanupTexts.map((learning) => guide.learn(learning))
  guide.transition({ action: 'withdraw', targetId: ids[2] })
  assert.equal(guide.memory().schemaVersion, 1)
  guide.exec({ cli: released, command: 'validate' })
  guide.exec({ cli: released, command: 'retrieve', args: ['--subject', 'git-cleanup'] })

  guide.consolidateApplied(ids.slice(0, 2))
  const memoryBefore = readFileSync(join(guide.guideRoot, 'memory.md'), 'utf8')
  assert.match(guide.exec({ cli: released, command: 'validate', expectFailure: true }).stderr, /unsupported schema version: 2/)
  guide.learn('Prune remote branches after a merge.', { cli: released, expectFailure: true })
  assert.equal(readFileSync(join(guide.guideRoot, 'memory.md'), 'utf8'), memoryBefore, 'the released CLI writes nothing to a version 2 store')
})

const guideFiles = (guide, names = ['memory.md', 'annotations.json', 'operations.jsonl', 'proposals.json']) => names.map((name) => {
  const path = join(guide.guideRoot, name)
  return existsSync(path) ? readFileSync(path, 'utf8') : null
})

// Every file under the guide root, so a refused command can be shown to write nothing.
const storeFiles = (guide) => Object.fromEntries(readdirSync(guide.guideRoot, { recursive: true })
  .filter((name) => statSync(join(guide.guideRoot, name)).isFile())
  .map((name) => [name, readFileSync(join(guide.guideRoot, name), 'utf8')]))

test('approval refuses a proposal whose records\' confirmation changed since it was stored', () => {
  const learning = 'After a merge, remove its clean worktree and branch.'
  const changed = /confirmation of a record in proposal [0-9a-f]+ changed since it was stored; propose it again/

  // The user confirmed a record, approved the proposal, then withdrew the confirmation.
  const { guide: withdrawn } = setup('confirmation-withdrawn')
  const [first, second] = cleanupTexts.slice(0, 2).map((text) => withdrawn.learn(text))
  withdrawn.confirm(short(first))
  const proposal = withdrawn.consolidate({ targetIds: [first, second], replacement: { learning, confidence: 'high' } }).result
  assert.equal(proposal.confirmsReplacement, true)
  const reference = proposal.confirmPrompt.slice('confirm fg:'.length)
  withdrawn.confirm(reference)
  withdrawn.exec({ command: 'unconfirm', args: ['--id', short(first)] })
  const before = guideFiles(withdrawn)
  assert.match(withdrawn.exec({ command: 'consolidate', args: ['--approval', reference], expectFailure: true }).stderr, changed)
  assert.deepEqual(guideFiles(withdrawn), before)
  assert.equal(withdrawn.confirmed(learning), false)

  // The user confirmed one record, approved the proposal, then confirmed the other record too.
  const { guide: granted } = setup('confirmation-granted')
  const pair = cleanupTexts.slice(0, 2).map((text) => granted.learn(text))
  granted.confirm(short(pair[0]))
  const grantedReference = granted.consolidate({ targetIds: pair, replacement: { learning, confidence: 'high' } }).result.confirmPrompt.slice('confirm fg:'.length)
  granted.confirm(grantedReference)
  granted.confirm(short(pair[1]))
  const grantedBefore = guideFiles(granted)
  assert.match(granted.exec({ command: 'consolidate', args: ['--approval', grantedReference], expectFailure: true }).stderr, changed)
  assert.deepEqual(guideFiles(granted), grantedBefore)
  assert.equal(granted.record(pair[1]).status, 'active')

  // The user confirmed both records, approved the proposal, then withdrew one confirmation.
  const { guide: narrowed } = setup('confirmation-narrowed')
  const both = cleanupTexts.slice(0, 2).map((text) => narrowed.learn(text))
  both.forEach((id) => narrowed.confirm(short(id)))
  const narrowedReference = narrowed.consolidate({ targetIds: both, replacement: { learning, confidence: 'high' } }).result.confirmPrompt.slice('confirm fg:'.length)
  narrowed.confirm(narrowedReference)
  narrowed.exec({ command: 'unconfirm', args: ['--id', short(both[1])] })
  const narrowedBefore = guideFiles(narrowed)
  assert.match(narrowed.exec({ command: 'consolidate', args: ['--approval', narrowedReference], expectFailure: true }).stderr, changed)
  assert.deepEqual(guideFiles(narrowed), narrowedBefore)
})

test('a crash during an approved consolidation leaves its records unconfirmed until the approval is retried', () => {
  const { root, guide } = setup('approval-crash')
  const [first, second] = cleanupTexts.slice(0, 2).map((text) => guide.learn(text))
  guide.confirm(short(first))
  const learning = 'After a merge, remove its clean worktree and branch.'
  const reference = guide.consolidate({ targetIds: [first, second], replacement: { learning, confidence: 'high' } }).result.confirmPrompt.slice('confirm fg:'.length)
  guide.confirm(reference)
  const snapshot = join(root, 'guide-before-approval')
  cpSync(guide.guideRoot, snapshot, { recursive: true })
  guide.exec({ command: 'consolidate', args: ['--approval', reference] })

  // The crash: the pending entry and annotations were written, memory and the commit were not.
  const journal = readFileSync(join(guide.guideRoot, 'operations.jsonl'), 'utf8').trim().split('\n').filter((line) => JSON.parse(line).type !== 'commit')
  const annotations = readFileSync(join(guide.guideRoot, 'annotations.json'), 'utf8')
  rmSync(guide.guideRoot, { recursive: true })
  cpSync(snapshot, guide.guideRoot, { recursive: true })
  writeFileSync(join(guide.guideRoot, 'operations.jsonl'), `${journal.join('\n')}\n`)
  writeFileSync(join(guide.guideRoot, 'annotations.json'), annotations)
  assert.equal(guide.confirmed(cleanupTexts[0]), false, 'the crash fails closed')

  const crashed = join(root, 'guide-after-crash')
  cpSync(guide.guideRoot, crashed, { recursive: true })

  // The replacement never landed, so its confirmation is project data that export leaves out.
  const { replacementFingerprint } = guide.journal().find(({ type }) => type === 'pending')
  const exportedAnnotations = join(root, 'annotations-export.json')
  guide.exec({ command: 'export', args: ['--output', join(root, 'shared-export.json'), '--annotations', exportedAnnotations] })
  assert.equal(JSON.parse(readFileSync(exportedAnnotations, 'utf8')).records[replacementFingerprint], undefined)
  rmSync(guide.guideRoot, { recursive: true })
  cpSync(crashed, guide.guideRoot, { recursive: true })

  // Only the crash's own revocation is excused: a confirmation withdrawn after it still blocks the retry.
  guide.confirm(short(first))
  guide.exec({ command: 'unconfirm', args: ['--id', short(first)] })
  assert.match(guide.exec({ command: 'consolidate', args: ['--approval', reference], expectFailure: true }).stderr, /changed since it was stored/)
  assert.equal(guide.confirmed(learning), false)
  assert.deepEqual([first, second].map((id) => guide.record(id).status), ['active', 'active'])
  rmSync(guide.guideRoot, { recursive: true })
  cpSync(crashed, guide.guideRoot, { recursive: true })

  // Automation still treats the records as confirmed: the crash, not the user, revoked them. The
  // plan shows the confirmation, and apply flags the archive instead of applying it.
  const crashedPlan = guide.plan()
  assert.equal(subjectFor(crashedPlan).records.find(({ id }) => id === first).confirmed, true)
  const archive = dreamInput(crashedPlan, [{ action: 'archive', targetId: first, duplicateOf: second, reason: 'Same rule.' }])
  const flagged = guide.dreamApply(archive, { previewToken: guide.dreamApply(archive).previewToken })
  assert.deepEqual([flagged.operations, flagged.flags.map(({ kind }) => kind)], [[], ['confirmed-duplicate']])
  assert.equal(guide.record(first).status, 'active')
  rmSync(guide.guideRoot, { recursive: true })
  cpSync(crashed, guide.guideRoot, { recursive: true })

  const applied = guide.exec({ command: 'consolidate', args: ['--approval', reference] }).result
  assert.equal(applied.confirmed, true)
  assert.equal(guide.confirmed(learning), true)
  assert.ok(guide.journal().some(({ type }) => type === 'abort'))
  guide.validate()
})

test('a dream archive names only an active record as its duplicate', () => {
  const { guide } = setup('duplicate-active')
  const [first, second] = cleanupTexts.slice(0, 2).map((learning) => guide.learn(learning))
  const candidate = guide.learn('After a merge, tidy up the merged worktree.', { explicitPreference: false })
  assert.equal(guide.record(candidate).status, 'candidate')
  guide.transition({ action: 'withdraw', targetId: second })
  const plan = guide.plan()
  for (const [duplicateOf, status] of [[candidate, 'candidate'], [second, 'withdrawn']]) {
    const rejected = guide.dreamApply(dreamInput(plan, [{ action: 'archive', targetId: first, duplicateOf, reason: 'Same as the other.' }]), { expectFailure: true })
    assert.match(rejected.stderr, new RegExp(`actions\\[0\\] \\(archive\\) rejected: duplicateOf must name an active record: [0-9a-f]+ is ${status}; the run applied nothing`))
  }
  assert.equal(guide.record(first).status, 'active')
})

test('a consolidation whose result the store would reject fails before it writes anything', () => {
  const { guide } = setup('invalid-result')
  // Each record links 9 subjects; their union exceeds the 16 a record may link.
  const linked = (prefix) => Array.from({ length: 9 }, (_, index) => `${prefix}-${index}`)
  const [first, second] = cleanupTexts.slice(0, 2).map((learning, index) => guide.learn(learning, { linkedSubjects: linked(`linked-${index}`) }))
  const input = { targetIds: [first, second], replacement: { learning: 'After a merge, remove its clean worktree and branch.', confidence: 'high' } }
  const before = guideFiles(guide)
  assert.match(guide.consolidate(input, { expectFailure: true }).stderr, /linkedSubjects/)
  const dream = dreamInput(guide.plan(), [{ action: 'consolidate', ...input, reason: 'Same rule.' }])
  assert.match(guide.dreamApply(dream, { expectFailure: true }).stderr, /actions\[0\] \(consolidate\) rejected: .*linkedSubjects.*; the run applied nothing/)
  assert.deepEqual(guideFiles(guide), before)

  // A confirmed record would make it a proposal; an invalid result stores none.
  guide.confirm(short(first))
  const confirmed = guideFiles(guide)
  assert.match(guide.consolidate(input, { expectFailure: true }).stderr, /linkedSubjects/)
  assert.deepEqual(guideFiles(guide), confirmed)
})

test('dream plan digests the plugin skill contracts each host loads', () => {
  const { root, guide } = setup('plugin-skills')
  guide.learn(cleanupTexts[0])
  const writeSkill = ({ path, description }) => {
    mkdirSync(join(path, 'skills', 'engineering'), { recursive: true })
    writeFileSync(join(path, 'skills', 'engineering', 'SKILL.md'), `---\nname: engineering\ndescription: "${description}"\n---\n\nBody text the plan leaves out.\n`)
  }
  const claudeCopy = join(guide.home, '.claude', 'plugins', 'cache', 'filip-stack', 'workflow', '6.12.0')
  writeSkill({ path: claudeCopy, description: 'Use for an authorized code change.' })
  writeFileSync(join(guide.home, '.claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'workflow@filip-stack': [{ installPath: claudeCopy, version: '6.12.0' }] } }))
  // Codex loads the newest cached version; the older directory is a leftover.
  const codexCache = join(guide.home, '.codex', 'plugins', 'cache', 'filip-stack', 'workflow')
  writeSkill({ path: join(codexCache, '6.11.0'), description: 'A stale contract Codex no longer loads.' })
  writeSkill({ path: join(codexCache, '6.12.0'), description: 'Use for an authorized code change.' })
  writeFileSync(join(guide.home, '.codex', 'config.toml'), '[plugins."workflow@filip-stack"]\nenabled = true\n')

  const plan = guide.plan()
  const pluginSkills = plan.live.find(({ source }) => source === 'plugin-skills')
  assert.equal(pluginSkills.text, 'workflow:engineering: Use for an authorized code change.')
  assert.doesNotMatch(plan.stdout, homePathPattern)
  assert.ok(!plan.stdout.includes(root))
  assert.doesNotMatch(plan.stdout, /stale contract|Body text the plan leaves out/)

  // A change to a loaded contract changes the digest.
  writeSkill({ path: join(codexCache, '6.12.0'), description: 'Use for any code change.' })
  assert.notEqual(guide.plan().live.find(({ source }) => source === 'plugin-skills').digest, pluginSkills.digest)
})

test('consolidate refuses a declined set without confirmed records, and an undo cannot be undone', () => {
  const { guide } = setup('declined-unconfirmed')
  const [first, second] = cleanupTexts.slice(0, 2).map((learning) => guide.learn(learning))
  const applied = guide.consolidateApplied([first, second])
  const undone = guide.undo(applied.operationId).result
  const retry = { targetIds: [first, second], replacement: { learning: 'After a merge, clean up its worktree and branch.', confidence: 'high' } }
  assert.match(guide.consolidate(retry, { expectFailure: true }).stderr, /declined/)
  assert.match(guide.undo(undone.operationId, { expectFailure: true }).stderr, /cannot undo an undo; .*declined/)
})

test('replaying a run that applied changes returns its result after its proposal lapses', () => {
  const { guide } = setup('replay-lapsed')
  const [second, third] = cleanupTexts.slice(1).map((learning) => guide.learn(learning))
  // Nothing beside confirmed guidance is archived, so the archived record has its own subject.
  const first = guide.learn('Name tests after the behavior they check.', { subjectKey: 'naming' })
  guide.confirm(short(second))
  guide.writeClaudeMd()
  const plan = guide.plan()
  const input = combinedInput(
    dreamInput(plan, [{ action: 'consolidate', targetIds: [second, third], replacement: { learning: 'After a merge, remove its clean worktree and branch.', confidence: 'high' }, reason: 'Same rule.' }]),
    dreamInput(plan, [{ action: 'archive', targetId: first, duplicateOf: 'live:claude-md', reason: 'Global guidance says this.' }], 'naming'),
  )
  const applied = guide.dreamApply(input, { previewToken: guide.dreamApply(input).previewToken })
  assert.deepEqual([applied.operations.length, applied.proposals.length], [1, 1])

  expireProposal(guide)
  const replay = guide.dreamApply(input)
  assert.equal(replay.outcome, 'already-applied')
  assert.deepEqual(replay.operations, applied.operations)
  assert.equal(guide.record(first).status, 'archived')
})

test('dream plan counts a run that a crash left without its run entry, and writes nothing', () => {
  const { guide } = setup('plan-recovery')
  const [first, second] = cleanupTexts.slice(0, 2).map((learning) => guide.learn(learning))
  const input = dreamInput(guide.plan(), [{ action: 'consolidate', targetIds: [first, second], replacement: { learning: 'After a merge, remove its clean worktree and branch.', confidence: 'high' }, reason: 'Same rule.' }])
  guide.dreamApply(input, { previewToken: guide.dreamApply(input).previewToken })
  const journalPath = join(guide.guideRoot, 'operations.jsonl')
  const lines = readFileSync(journalPath, 'utf8').trim().split('\n')
  // The crash came after the memory write: before the run entry, or before the commit entry too.
  for (const dropped of [['run'], ['commit', 'run']]) {
    writeFileSync(journalPath, `${lines.filter((line) => !dropped.includes(JSON.parse(line).type)).join('\n')}\n`)
    const journal = readFileSync(journalPath, 'utf8')
    const plan = guide.plan()
    assert.equal(subjectFor(plan), undefined, `a run recovered after dropping ${dropped.join(' and ')} is not reviewed again`)
    assert.equal(readFileSync(journalPath, 'utf8'), journal, 'dream plan writes nothing')
  }
})

test('consolidate refuses shared guidance in a preview, an apply, and an approval', () => {
  const { guide } = setup('shared-refused')
  const shared = cleanupTexts.slice(0, 2).map((learning) => guide.learn(learning, { scope: 'shared' }))
  const project = guide.learn(cleanupTexts[2])
  const replacement = { learning: 'After a merge, remove its clean worktree and branch.', confidence: 'high' }
  const before = guideFiles(guide, ['memory.md', 'annotations.json', 'operations.jsonl'])
  const refused = /consolidation of shared guidance is not supported yet: [0-9a-f]+ is shared/
  for (const input of [
    { targetIds: shared, replacement },
    { targetIds: shared, replacement, apply: true, previewToken: 'unused' },
    { targetIds: [project, shared[0]], replacement },
  ]) {
    assert.match(guide.consolidate(input, { expectFailure: true }).stderr, refused)
  }
  // A shared proposal that an earlier build stored, already approved, is refused before its hash is checked.
  const now = Date.now()
  const proposal = {
    id: `proposal:v1:${'a'.repeat(64)}`,
    kind: 'consolidate',
    scopeDigest: createHash('sha256').update(JSON.stringify('shared')).digest('hex'),
    subjectKey: 'git-cleanup',
    targetFingerprints: shared.map((id) => guide.record(id).fingerprint).sort(),
    replacement,
    confirmsReplacement: false,
    confirmedFingerprints: [],
    reason: 'Same rule.',
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 86_400_000).toISOString(),
    approval: { at: new Date(now).toISOString() },
  }
  writeFileSync(join(guide.guideRoot, 'proposals.json'), `${JSON.stringify({ schemaVersion: 1, proposals: [proposal] }, null, 2)}\n`)
  assert.match(guide.exec({ command: 'consolidate', args: ['--approval', 'proposal:aaaaaaaaaaaa'], expectFailure: true }).stderr, refused)
  assert.deepEqual(guideFiles(guide, ['memory.md', 'annotations.json', 'operations.jsonl']), before)
})

test('a dream run flags a shared overlap and neither proposes nor applies it', () => {
  const { guide } = setup('shared-overlap')
  const shared = cleanupTexts.slice(0, 2).map((learning) => guide.learn(learning, { scope: 'shared' }))
  const plan = guide.plan()
  assert.deepEqual(subjectFor(plan, 'git-cleanup', 'shared').overlapGroups, [[...shared].sort()], 'the plan still groups shared overlaps')
  const input = dreamInput(plan, [{ action: 'consolidate', targetIds: shared, replacement: { learning: 'After a merge, remove its clean worktree and branch.', confidence: 'high' }, reason: 'Same rule.' }], 'git-cleanup', 'shared')
  const before = guideFiles(guide, ['memory.md', 'annotations.json'])
  const applied = guide.dreamApply(input, { previewToken: guide.dreamApply(input).previewToken })
  assert.deepEqual(applied.operations, [])
  assert.deepEqual(applied.proposals, [])
  assert.deepEqual(applied.flags.map(({ kind, targetIds }) => [kind, targetIds]), [['shared-overlap', shared]])
  assert.deepEqual(guideFiles(guide, ['memory.md', 'annotations.json']), before)
  assert.equal(existsSync(join(guide.guideRoot, 'proposals.json')), false)
  // A flag lives only in the report, so the subject is reviewed again.
  assert.ok(subjectFor(guide.plan(), 'git-cleanup', 'shared'))
})

test('a store the released CLI accepts with an http query string validates, and the plan redacts it', () => {
  const { guide } = setup('released-http-query')
  const id = guide.learn('Read http://example.test/help?topic=guide before a release.', { cli: releasedCli() })
  assert.equal(guide.memory().schemaVersion, 1)
  guide.validate()
  assert.deepEqual(guide.exec({ command: 'retrieve', args: ['--subject', 'git-cleanup'] }).result.guidance.map((guidance) => guidance.id), [id])
  const plan = guide.plan()
  assert.equal(subjectFor(plan).records[0].learning, '[redacted URL query string]')
  assert.doesNotMatch(plan.stdout, /topic=guide/)
})

test('a dream run keeps the records that a queued contradiction names', () => {
  const { guide } = setup('held-contradiction')
  const [first, second, third] = cleanupTexts.map((learning) => guide.learn(learning))
  guide.confirm(short(first))
  guide.writeClaudeMd()
  const plan = guide.plan()
  const contradiction = { action: 'contradiction', targetId: first, conflictingId: second, reason: 'One asks first, one does not.' }
  for (const change of [
    { action: 'archive', targetId: second, duplicateOf: 'live:claude-md', reason: 'Global guidance says this.' },
    { action: 'consolidate', targetIds: [second, third], replacement: { learning: 'After a merge, clean up.', confidence: 'high' }, reason: 'Same rule.' },
  ]) {
    // In either order, the contradiction holds both of its records for the whole run.
    for (const actions of [[contradiction, change], [change, contradiction]]) {
      const rejected = guide.dreamApply(dreamInput(plan, actions), { expectFailure: true })
      assert.match(rejected.stderr, new RegExp(`actions\\[${actions.indexOf(change)}\\] \\(${change.action}\\) rejected: [0-9a-f]+ is kept because a contradiction queued in this run names it; the run applied nothing`))
    }
  }
  assert.deepEqual(guide.activeIds(), [first, second, third].sort())
  assert.equal(guide.journal().length, 0)
})

// Host config's CLAUDE.md block only imports the shared guidance, so the plan must read through it.
test('dream plan reads the guidance that CLAUDE.md imports', () => {
  const { guide } = setup('claude-import')
  guide.learn(cleanupTexts[0])
  const shared = join(guide.home, '.agents', 'AGENTS.md')
  mkdirSync(join(guide.home, '.agents'), { recursive: true })
  writeFileSync(shared, '# Shared rules\n\nClean up after a merge.\n')
  // Other `@` lines stay as written, including a missing file and a directory with that name.
  const directory = join(mkdtempSync(join(tmpdir(), 'field-guide-dream-import-')), '.agents', 'AGENTS.md')
  mkdirSync(directory, { recursive: true })
  guide.writeClaudeMd(`Local note.\n@${shared}\n@/missing/.agents/AGENTS.md\n@${directory}\n@/etc/hosts\n`)
  const { text } = guide.plan().live.find(({ source }) => source === 'claude-md')
  assert.equal(text, `Local note.\n# Shared rules\n\nClean up after a merge.\n\n@/missing/.agents/AGENTS.md\n@${directory}\n@/etc/hosts\n`)
})

// Plans with these CLAUDE.md lines and checks that no payload line and every kept line reaches the packet.
const assertPlanRedacts = ({ name, lines, payload, kept }) => {
  const { guide } = setup(name)
  guide.learn(cleanupTexts[0])
  guide.writeClaudeMd([...lines, ''].join('\n'))
  const plan = guide.plan()
  const { text } = plan.live.find(({ source }) => source === 'claude-md')
  assert.doesNotMatch(plan.stdout, payload)
  for (const line of kept) assert.ok(text.includes(line), line)
}

test('dream plan removes raw prompt blocks whole, up to their closing marker', () => {
  assertPlanRedacts({
    name: 'raw-blocks',
    lines: [
      '# Rules',
      'Kept before the blocks.',
      '<user>',
      'payload-one stays private',
      '</user>',
      'Kept after the user block.',
      'BEGIN RAW PROMPT',
      'payload-two stays private',
      'END',
      'Kept after the prompt block.',
      '<assistant>',
      'payload-three stays private, and the block never closes',
    ],
    payload: /payload-(one|two|three)/,
    kept: ['Kept before the blocks.', 'Kept after the user block.', 'Kept after the prompt block.'],
  })
})

test('removing a live source makes the next plan review every subject once', () => {
  const { guide } = setup('removed-live')
  guide.learn(cleanupTexts[0])
  guide.writeClaudeMd()
  const review = () => {
    const input = dreamInput(guide.plan(), [])
    guide.dreamApply(input, { previewToken: guide.dreamApply(input).previewToken })
  }
  review()
  assert.equal(subjectFor(guide.plan()), undefined, 'a resolved subject waits for a change')
  rmSync(join(guide.home, '.claude', 'CLAUDE.md'))
  assert.ok(subjectFor(guide.plan()), 'a removed source can change what repeats live guidance')
  review()
  assert.equal(subjectFor(guide.plan()), undefined, 'a run after the removal records the source as absent')
})

test('dream plan fits large live guidance and its subjects within the packet budget', () => {
  const { guide } = setup('packet-budget')
  guide.learn(cleanupTexts[0])
  // A quote doubles in JSON, so each 32 KiB file costs 64 KiB of packet.
  const quotes = `${'"'.repeat(32 * 1024)}\n`
  guide.writeClaudeMd(quotes)
  mkdirSync(join(guide.home, '.codex'), { recursive: true })
  mkdirSync(join(guide.home, '.agents'), { recursive: true })
  for (const path of [join(guide.home, '.codex', 'AGENTS.md'), join(guide.home, '.agents', 'roles.md'), join(guide.home, '.agents', 'CODING_STANDARDS.md')]) writeFileSync(path, quotes)
  const plan = guide.plan()
  assert.ok(Buffer.byteLength(plan.stdout) <= 196_608, `${Buffer.byteLength(plan.stdout)} bytes`)
  assert.ok(subjectFor(plan), 'the subject is kept and live text is cut instead')
  assert.equal(plan.omittedSubjects, 0)
  assert.ok(plan.live.every(({ truncated }) => truncated === true))
})

const liveOf = (plan) => Object.fromEntries(plan.live.map(({ source, digest }) => [source, digest]))
// Applies a run that reviews every subject the plan lists, without actions.
const reviewPlanned = (guide, plan) => {
  const input = { schemaVersion: 1, live: liveOf(plan), subjects: plan.subjects.map(({ subjectId, digest }) => ({ subjectId, digest, actions: [] })) }
  guide.dreamApply(input, { previewToken: guide.dreamApply(input).previewToken })
}
const canonicalMemory = (guide) => {
  const content = readFileSync(join(guide.guideRoot, 'memory.md'), 'utf8')
  return JSON.parse(content.slice(content.lastIndexOf('```json\n') + '```json\n'.length, content.lastIndexOf('\n```')))
}
const rewriteJournal = (guide, entries) => writeFileSync(join(guide.guideRoot, 'operations.jsonl'), entries.map((entry) => `${JSON.stringify(entry)}\n`).join(''))

test('nightly and consolidation writes refuse an http query string that a stored record may hold', () => {
  const { guide } = setup('http-writes')
  const [first, second] = cleanupTexts.slice(0, 2).map((learning) => guide.learn(learning))
  guide.writeClaudeMd()
  const query = 'http://example.test/guide?lookup=PrivacyFixture'
  const before = guideFiles(guide, ['memory.md'])
  const archive = dreamInput(guide.plan(), [{ action: 'archive', targetId: first, duplicateOf: 'live:claude-md', reason: `See ${query}.` }])
  assert.match(guide.dreamApply(archive, { expectFailure: true }).stderr, /reason contains a forbidden URL query string/)
  const clean = { learning: 'After a merge, clean up.', confidence: 'high' }
  for (const input of [
    { replacement: { ...clean, learning: `After a merge, read ${query}.` } },
    { replacement: { ...clean, examples: [{ kind: 'pattern', language: 'text', code: query }] } },
    { replacement: clean, reason: `See ${query}.` },
    { replacement: clean, source: query },
  ]) {
    assert.match(guide.consolidate({ targetIds: [first, second], ...input }, { expectFailure: true }).stderr, /forbidden URL query string/)
  }
  assert.deepEqual(guideFiles(guide, ['memory.md']), before)
  assert.equal(guide.journal().length, 0)
})

test('dream plan removes several raw prompt blocks on one line and nested blocks', () => {
  assertPlanRedacts({
    name: 'raw-block-markers',
    lines: [
      'Kept first.',
      '<user>one</user> <assistant>',
      'payload-a stays private',
      '</assistant>',
      'Kept second.',
      '<user>',
      '<assistant>',
      'payload-b stays private',
      '</assistant>',
      'payload-c is still inside the user block',
      '</user>',
      'Kept third.',
      'BEGIN PROMPT',
      'payload-d reaches the end of the story',
      'END',
      'Kept fourth.',
      '<system>short</system> BEGIN RAW PROMPT',
      'payload-e never closes',
    ],
    payload: /payload-[a-e]/,
    kept: ['Kept first.', 'Kept second.', 'Kept third.', 'Kept fourth.'],
  })
})

test('a contradiction between a confirmed shared record and a project record is queued and holds both', () => {
  const { guide } = setup('cross-scope-contradiction')
  const shared = guide.learn('After a merge, keep the worktree.', { scope: 'shared' })
  const project = guide.learn('After a merge, remove the worktree.')
  guide.confirm(short(shared))
  guide.writeClaudeMd()
  const plan = guide.plan()
  const [projectSubject, sharedSubject] = [subjectFor(plan), subjectFor(plan, 'git-cleanup', 'shared')]
  const contradiction = { action: 'contradiction', targetId: project, conflictingId: shared, reason: 'One keeps the worktree, one removes it.' }
  const runOf = (actions, subjects = [projectSubject, sharedSubject]) => ({
    schemaVersion: 1,
    live: liveOf(plan),
    subjects: subjects.map(({ subjectId, digest }, index) => ({ subjectId, digest, actions: index === 0 ? actions : [] })),
  })
  assert.match(guide.dreamApply(runOf([contradiction], [projectSubject]), { expectFailure: true }).stderr, /list its subject .* with its digest/)
  const archive = { action: 'archive', targetId: project, duplicateOf: 'live:claude-md', reason: 'Global guidance says this.' }
  assert.match(guide.dreamApply(runOf([contradiction, archive]), { expectFailure: true }).stderr, /is kept because a contradiction queued in this run names it/)
  const reversed = { ...contradiction, targetId: shared, conflictingId: project }
  assert.deepEqual(guide.dreamApply(runOf([reversed], [sharedSubject, projectSubject])).queued.map(({ kind }) => kind), ['contradiction'])
  const memoryBefore = readFileSync(join(guide.guideRoot, 'memory.md'), 'utf8')
  const input = runOf([contradiction])
  const applied = guide.dreamApply(input, { previewToken: guide.dreamApply(input).previewToken })
  assert.deepEqual(applied.queued.map(({ kind, targetId, conflictingId }) => [kind, targetId, conflictingId]), [['contradiction', project, shared]])
  assert.equal(readFileSync(join(guide.guideRoot, 'memory.md'), 'utf8'), memoryBefore, 'nothing changes either record')
  assert.equal(guide.confirmed('After a merge, keep the worktree.'), true)
  const next = guide.plan()
  assert.ok(subjectFor(next) && subjectFor(next, 'git-cleanup', 'shared'), 'both subjects are reviewed again')
})

test('dream plan bounds audit data and pending operations within the packet budget', () => {
  const { guide } = setup('audit-budget')
  guide.learn(cleanupTexts[0])
  appendFileSync(join(guide.guideRoot, 'init.md'), Array.from({ length: 3500 }, (_, index) => `- [Missing ${index}](missing-guide-file-${index}.md)\n`).join(''))
  const linked = guide.plan()
  assert.ok(Buffer.byteLength(linked.stdout) <= 196_608, `${Buffer.byteLength(linked.stdout)} bytes`)
  assert.ok(subjectFor(linked))
  assert.match(linked.audit.validationErrors[0], /missing-guide-file-0\.md/)
  assert.equal(linked.audit.validationErrors.length + linked.omittedItems.validationErrors, 3500, 'one line per missing file')
  const at = new Date().toISOString()
  appendFileSync(join(guide.guideRoot, 'operations.jsonl'), Array.from({ length: 3000 }, (_, index) => `${JSON.stringify({
    type: 'pending', operationId: `operation:v1:${index.toString(16).padStart(64, '0')}`, action: 'archive', at, revision: 1, scope: 'project', subjectKey: 'git-cleanup', fingerprints: [], reason: 'An interrupted archive.',
  })}\n`).join(''))
  const pending = guide.plan()
  assert.ok(Buffer.byteLength(pending.stdout) <= 196_608, `${Buffer.byteLength(pending.stdout)} bytes`)
  assert.ok(subjectFor(pending))
  assert.equal(pending.pendingOperations.length + pending.omittedItems.pendingOperations, 3000)
})

test('a store stays version 2 after its last journaled record is deleted', () => {
  const { guide } = setup('monotonic-version')
  const first = guide.learn(cleanupTexts[0])
  guide.writeClaudeMd()
  const input = dreamInput(guide.plan(), [{ action: 'archive', targetId: first, duplicateOf: 'live:claude-md', reason: 'Global guidance says this.' }])
  guide.dreamApply(input, { previewToken: guide.dreamApply(input).previewToken })
  assert.equal(guide.memory().schemaVersion, 2)
  const remove = (fields) => guide.exec({ command: 'delete', args: ['--input', guide.inputFile({ schemaVersion: 1, targetId: first, ...fields })] }).result
  remove({ apply: true, previewToken: remove({}).previewToken })
  assert.deepEqual(guide.memory().guidance, [])
  assert.equal(guide.memory().schemaVersion, 2)
  assert.ok(validateMemoryV2(guide.memory()), JSON.stringify(validateMemoryV2.errors))
  assert.ok(guide.journal().length > 0)
  guide.validate()
})

test('undo-operation refuses a shared operation that an earlier build journaled', () => {
  const { guide } = setup('shared-journal')
  const [first, second] = cleanupTexts.slice(0, 2).map((learning) => guide.learn(learning))
  const applied = guide.consolidateApplied([first, second])
  // Earlier builds of this release could consolidate shared guidance; this one cannot reverse it.
  rewriteJournal(guide, guide.journal().map((entry) => (entry.type === 'pending' ? { ...entry, scope: 'shared' } : entry)))
  const memoryBefore = readFileSync(join(guide.guideRoot, 'memory.md'), 'utf8')
  assert.match(guide.undo(applied.operationId, { expectFailure: true }).stderr, /changed shared guidance/)
  assert.equal(readFileSync(join(guide.guideRoot, 'memory.md'), 'utf8'), memoryBefore)
})

// 6.58.0, the last release before a manual archive of shared guidance could be undone.
const release658Commit = '68b0be76d3f26e46bedcf14866dad6ebe3231eff'

// Three machines that share guidance through one portable file pair, as host-config does: each
// imports the pair, then exports into it. Two passes reach every machine with every change.
const sharedFleet = (name) => {
  const { root, repoRoot, guide: laptop } = setup(name)
  const machines = [laptop, machine({ root, name: 'desktop', repoRoot }), machine({ root, name: 'server', repoRoot })]
  const [guidanceFile, annotationsFile] = ['field-guide.json', 'field-guide-annotations.json'].map((file) => join(root, file))
  const syncOne = (guide) => {
    if (existsSync(guidanceFile)) guide.exec({ command: 'import', args: ['--input', guidanceFile, '--annotations', annotationsFile] })
    guide.exec({ command: 'export', args: ['--output', guidanceFile, '--annotations', annotationsFile] })
  }
  return {
    machines,
    sync: () => [...machines, ...machines].forEach(syncOne),
    statuses: (id) => machines.map((guide) => guide.record(id).status),
  }
}

// A shared record that the laptop and the desktop each archive before they next sync.
const concurrentArchives = (name) => {
  const fleet = sharedFleet(name)
  const [laptop, desktop] = fleet.machines
  const id = laptop.learn(cleanupTexts[0], { scope: 'shared' })
  fleet.sync()
  const [laptopArchive, desktopArchive] = [laptop, desktop].map((guide) => guide.archive([id]).operations[0].operationId)
  fleet.sync()
  return { ...fleet, id, laptopArchive, desktopArchive }
}

test('undo-operation restores a manual archive of shared guidance on every machine', () => {
  const { machines: [laptop, ...others], sync, statuses } = sharedFleet('shared-archive-undo')
  const id = laptop.learn(cleanupTexts[0], { scope: 'shared' })
  sync()
  const { operations: [{ operationId, undoUntil }] } = laptop.archive([id])
  assert.ok(undoUntil)
  const [pending] = laptop.journal().filter((entry) => entry.type === 'pending' && entry.operationId === operationId)
  assert.deepEqual([pending.action, pending.scope, pending.retirementIds], ['archive', 'shared', laptop.record(id).retirements])
  // The ID stays off the transition, which 6.58.0 refuses on anything but a supersession.
  assert.equal(laptop.record(id).transitions.at(-1).retirementId, undefined)
  sync()
  assert.deepEqual(statuses(id), ['archived', 'withdrawn', 'withdrawn'])
  assert.deepEqual(laptop.undo(operationId).result.restoredIds, [id])
  assert.equal(laptop.record(id).status, 'active')
  sync()
  assert.deepEqual(statuses(id), ['active', 'active', 'active'])
  for (const guide of [laptop, ...others]) guide.validate()
})

test('undoing a shared archive leaves the record withdrawn while another machine\'s retirement is outstanding', () => {
  const { machines: [laptop, desktop], sync, statuses, id, laptopArchive, desktopArchive } = concurrentArchives('shared-archive-outstanding')
  assert.deepEqual(statuses(id), ['archived', 'archived', 'withdrawn'])
  const undone = laptop.undo(laptopArchive).result
  assert.deepEqual([undone.restoredIds, undone.keptRetiredIds], [[], [id]])
  // archived->active->withdrawn, both under the undo's operation ID.
  assert.deepEqual(laptop.record(id).transitions.slice(-2).map(({ from, to, operationId }) => [from, to, operationId]), [
    ['archived', 'active', undone.operationId],
    ['active', 'withdrawn', undone.operationId],
  ])
  sync()
  // The desktop's own archive keeps it archived there; it is active nowhere.
  assert.deepEqual(statuses(id), ['withdrawn', 'archived', 'withdrawn'])
  assert.deepEqual(desktop.undo(desktopArchive).result.restoredIds, [id])
  sync()
  assert.deepEqual(statuses(id), ['active', 'active', 'active'])
  assert.equal(laptop.undo(laptopArchive).result.outcome, 'already-undone')
})

test('undo-operation refuses a shared archive that stored no retirement ID, which stays final', () => {
  const { machines: [laptop], sync, statuses } = sharedFleet('shared-archive-unstored')
  const [released, unstored] = cleanupTexts.slice(0, 2).map((learning) => laptop.learn(learning, { scope: 'shared' }))
  sync()
  // An archive made by 6.58.0 is not journaled, so there is no operation to undo.
  const cli = releasedCli(release658Commit)
  const input = { schemaVersion: 1, action: 'archive', targetIds: [released], reason: 'The user archived it.' }
  const { result: preview } = laptop.exec({ cli, command: 'maintain', args: ['--input', laptop.inputFile(input)] })
  laptop.exec({ cli, command: 'maintain', args: ['--input', laptop.inputFile({ ...input, apply: true, previewToken: preview.previewToken })] })
  assert.deepEqual(laptop.journal(), [])
  assert.match(laptop.transition({ action: 'undo', targetId: released }, { expectFailure: true }).stderr, /candidate or active target/)
  // A journaled shared archive whose entry lost its ID is refused; no ID is guessed from the record's set.
  const { operations: [{ operationId }] } = laptop.archive([unstored])
  rewriteJournal(laptop, laptop.journal().map((entry) => (entry.type === 'pending' ? { ...entry, retirementIds: [] } : entry)))
  const before = storeFiles(laptop)
  assert.match(laptop.undo(operationId, { expectFailure: true }).stderr, /stored no retirement ID, so it stays final/)
  assert.deepEqual(storeFiles(laptop), before)
  sync()
  assert.deepEqual(statuses(released), ['archived', 'withdrawn', 'withdrawn'])
  assert.deepEqual(statuses(unstored), ['archived', 'withdrawn', 'withdrawn'])
})

test('a manual archive of a shared candidate or superseded record stays final', () => {
  const { guide } = setup('shared-archive-not-active')
  const candidate = guide.learn(cleanupTexts[0], { scope: 'shared', explicitPreference: false })
  const original = guide.learn(cleanupTexts[1], { scope: 'shared' })
  const replacement = guide.learn(cleanupTexts[2], { scope: 'shared', relationship: { kind: 'refines', targetId: original } })
  guide.transition({ action: 'supersede', targetId: original, replacementId: replacement, confirmed: true })
  // No undo may promote a candidate past activation, or restore a record whose supersession its
  // replacement's undo then no longer reaches.
  assert.equal(guide.archive([candidate, original]).operations, undefined)
  assert.deepEqual(guide.journal(), [])
  // Withdrawing the replacement leaves the archived original archived, as before this change.
  guide.transition({ action: 'undo', targetId: replacement })
  assert.deepEqual([candidate, original].map((id) => guide.record(id).status), ['archived', 'archived'])
})

test('a manual archive of active and candidate shared guidance journals only the active record', () => {
  const { guide } = setup('shared-archive-mixed')
  const active = guide.learn(cleanupTexts[0], { scope: 'shared' })
  const candidate = guide.learn(cleanupTexts[1], { scope: 'shared', explicitPreference: false })
  const second = guide.learn(cleanupTexts[2], { scope: 'shared' })
  const { operations } = guide.archive([candidate, active, second])
  // Each operation names its record, so a caller never pairs them by position.
  assert.deepEqual(operations.map(({ targetId }) => targetId), [active, second])
  assert.deepEqual(guide.undo(operations[0].operationId).result.restoredIds, [active])
  assert.deepEqual([active, candidate, second].map((id) => guide.record(id).status), ['active', 'archived', 'archived'])
  guide.validate()
  guide.exec({ cli: releasedCli(release658Commit), command: 'validate' })
})

test('undo-operation refuses a shared archive entry that names a record twice', () => {
  const { guide } = setup('shared-archive-duplicate-fingerprint')
  const id = guide.learn(cleanupTexts[0], { scope: 'shared' })
  const { operations: [{ operationId }] } = guide.archive([id])
  rewriteJournal(guide, guide.journal().map((entry) => (entry.type === 'pending' ? { ...entry, fingerprints: [entry.fingerprints[0], entry.fingerprints[0]] } : entry)))
  const before = storeFiles(guide)
  const { stderr } = guide.undo(operationId, { expectFailure: true })
  assert.deepEqual(storeFiles(guide), before)
  assert.match(stderr, /names more than one record, so it stays final/)
})

test('a manual shared archive refuses while an installed copy cannot read its undo', () => {
  const { guide } = setup('shared-archive-restore-reader')
  const id = guide.learn(cleanupTexts[0], { scope: 'shared' })
  // A 6.15.0 copy reads memory version 2 but rejects the archived->active edge the undo writes.
  const schemas = installCodexCopy({ guide, marketplace: 'filip-stack', version: '6.15.0', v2: true })
  writeFileSync(join(guide.home, '.codex', 'config.toml'), '[plugins."field-guide@filip-stack"]\nenabled = true\n')
  assert.match(refusedArchiveApply({ guide, targetIds: [id] }), /Codex .*older and cannot read a restored archive/)
  writeFileSync(join(schemas, 'dream-apply-v1.schema.json'), '{}\n')
  assert.equal(maintainArchive({ guide, targetIds: [id] }).result.operations.length, 1)
})

test('undoing a supersession, then a later archive of the restored record, makes it active', () => {
  const { guide } = setup('shared-archive-after-supersession')
  const original = guide.learn(cleanupTexts[1], { scope: 'shared' })
  const replacement = guide.learn(cleanupTexts[2], { scope: 'shared', relationship: { kind: 'refines', targetId: original } })
  guide.transition({ action: 'supersede', targetId: original, replacementId: replacement, confirmed: true })
  guide.transition({ action: 'undo', targetId: replacement })
  const { operations: [{ operationId }] } = guide.archive([original])
  assert.deepEqual(guide.undo(operationId).result.restoredIds, [original])
  assert.equal(guide.record(original).status, 'active')
  guide.validate()
})

// Previews a manual archive, then applies it with the preview token.
// Applies a previewed manual archive that must refuse, and checks that it wrote nothing.
const refusedArchiveApply = ({ guide, targetIds }) => {
  const input = { schemaVersion: 1, action: 'archive', targetIds, reason: 'The user archived it.' }
  const { result: preview } = guide.exec({ command: 'maintain', args: ['--input', guide.inputFile(input)] })
  const before = storeFiles(guide)
  const { stderr } = guide.exec({ command: 'maintain', args: ['--input', guide.inputFile({ ...input, apply: true, previewToken: preview.previewToken })], expectFailure: true })
  assert.deepEqual(storeFiles(guide), before)
  return stderr
}

const maintainArchive = ({ guide, targetIds, reason = 'The user archived it.', expectFailure }) => {
  const input = { schemaVersion: 1, action: 'archive', targetIds, reason }
  const preview = guide.exec({ command: 'maintain', args: ['--input', guide.inputFile(input)], expectFailure })
  if (expectFailure) return preview
  return guide.exec({ command: 'maintain', args: ['--input', guide.inputFile({ ...input, apply: true, previewToken: preview.result.previewToken })] })
}

test('a manual shared archive refuses while an older plugin copy is installed, and a project archive stays unjournaled', () => {
  const { guide } = setup('shared-archive-readers')
  const shared = guide.learn(cleanupTexts[0], { scope: 'shared' })
  const project = guide.learn(cleanupTexts[1])
  const olderCopy = join(guide.home, '.claude', 'plugins', 'cache', 'filip-stack', 'field-guide', '6.12.0')
  mkdirSync(join(olderCopy, 'skills', 'field-guide', 'schemas'), { recursive: true })
  writeFileSync(join(guide.home, '.claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'field-guide@filip-stack': [{ installPath: olderCopy, version: '6.12.0' }] } }))
  assert.match(refusedArchiveApply({ guide, targetIds: [shared] }), /Claude Code plugin copy .* is older and cannot read memory version 2/)
  // A project archive writes no transition with an operation ID, so the older copy can still read it.
  assert.equal(maintainArchive({ guide, targetIds: [project] }).result.operations, undefined)
  assert.deepEqual([guide.record(project).status, guide.memory().schemaVersion, guide.journal()], ['archived', 1, []])
})

test('a manual shared archive refuses in its preview a reason that the journal does not store', () => {
  const { guide } = setup('shared-archive-reason')
  const shared = guide.learn(cleanupTexts[0], { scope: 'shared' })
  const project = guide.learn(cleanupTexts[1])
  const reason = 'See http://example.test/guide?lookup=PrivacyFixture.'
  const before = storeFiles(guide)
  assert.match(maintainArchive({ guide, targetIds: [shared], reason, expectFailure: true }).stderr, /reason contains a forbidden URL query string/)
  assert.deepEqual(storeFiles(guide), before)
  // A project archive is not journaled, so its reason passes the stored-text check alone.
  maintainArchive({ guide, targetIds: [project], reason })
  assert.equal(guide.record(project).status, 'archived')
})

test('a manual shared archive and its undo refuse a journal that the reports cannot read', () => {
  const { guide } = setup('shared-archive-unreadable-journal')
  const [archived, kept] = cleanupTexts.slice(0, 2).map((learning) => guide.learn(learning, { scope: 'shared' }))
  const { operations: [{ operationId }] } = guide.archive([archived])
  const journal = guide.journal()
  const bad = { type: 'pending', operationId: `operation:v1:${'a'.repeat(64)}`, action: 'consolidate', scope: 'project', fingerprints: 0 }
  rewriteJournal(guide, [...journal, bad, { type: 'abort', operationId: bad.operationId }])
  const before = storeFiles(guide)
  assert.match(maintainArchive({ guide, targetIds: [kept], reason: 'The user archived it.', expectFailure: true }).stderr, /operations\.jsonl entry \d+ has an invalid fingerprints/)
  assert.match(guide.undo(operationId, { expectFailure: true }).stderr, /operations\.jsonl entry \d+ has an invalid fingerprints/)
  assert.deepEqual(storeFiles(guide), before)
  rewriteJournal(guide, journal)
  assert.deepEqual(guide.undo(operationId).result.restoredIds, [archived])
})

test('6.58.0 validates and syncs stores where a shared archive was undone', () => {
  const { machines, sync, id, laptopArchive, desktopArchive } = concurrentArchives('shared-archive-released')
  const [laptop, desktop] = machines
  const cli = releasedCli(release658Commit)
  const releasedValidate = () => machines.forEach((guide) => guide.exec({ cli, command: 'validate' }))
  laptop.undo(laptopArchive)
  releasedValidate()
  sync()
  desktop.undo(desktopArchive)
  releasedValidate()
  // 6.58.0 imports the acknowledgment and restores its withdrawn copy through shared sync.
  const guidanceFile = join(desktop.home, 'field-guide.json')
  desktop.exec({ command: 'export', args: ['--output', guidanceFile] })
  laptop.exec({ cli, command: 'import', args: ['--input', guidanceFile] })
  assert.equal(laptop.record(id).status, 'active')
  releasedValidate()
  sync()
  releasedValidate()
})

test('a subject counts as reviewed only against the live guidance it was reviewed with', () => {
  const { guide } = setup('partial-live')
  guide.learn(cleanupTexts[0])
  // Another subject key, so the two subjects do not apply together.
  guide.learn(cleanupTexts[1], { scope: 'shared', subjectKey: 'branch-hygiene' })
  guide.writeClaudeMd()
  reviewPlanned(guide, guide.plan())
  assert.equal(guide.plan().subjects.length, 0)
  guide.writeClaudeMd(`# Rules\n\n${cleanupTexts[1]}\n`)
  const changed = guide.plan()
  assert.equal(changed.subjects.length, 2)
  // The reviewer returns only the project subject.
  const partial = dreamInput(changed, [])
  guide.dreamApply(partial, { previewToken: guide.dreamApply(partial).previewToken })
  const next = guide.plan()
  assert.deepEqual(next.subjects.map(({ scope }) => scope), ['shared'], 'the shared subject is still due against the new live guidance')
})

test('a subject the plan omitted for its budget stays due after live guidance changes', () => {
  const { guide } = setup('omitted-cursor')
  // Each subject fits the packet alone, and the two together do not.
  const filler = 'Keep each cleanup step small and explain it to the reviewer. '.repeat(60)
  for (const subjectKey of ['cleanup-a', 'cleanup-b']) {
    for (let index = 0; index < 26; index += 1) guide.learn(`Rule ${index} of ${subjectKey}. ${filler}`.trim(), { subjectKey, turnId: `${subjectKey}-${index}` })
  }
  guide.writeClaudeMd()
  const first = guide.plan()
  assert.equal(first.omittedSubjects, 1)
  reviewPlanned(guide, first)
  reviewPlanned(guide, guide.plan())
  assert.equal(guide.plan().subjects.length, 0)
  guide.writeClaudeMd('# Rules\n\nKeep cleanup steps small.\n')
  const changed = guide.plan()
  assert.equal(changed.omittedSubjects, 1)
  reviewPlanned(guide, changed)
  const next = guide.plan()
  assert.equal(next.subjects.length, 1)
  assert.notEqual(next.subjects[0].subjectKey, changed.subjects[0].subjectKey)
})

test('dream plan shortens home paths before it cuts live text', () => {
  const { guide } = setup('cut-home-path')
  guide.learn(cleanupTexts[0])
  // The 32 KiB cut falls inside the path.
  guide.writeClaudeMd(`${'a'.repeat(32 * 1024 - 10)}/home/privacyuser/notes.md\n`)
  const plan = guide.plan()
  assert.doesNotMatch(plan.stdout, /\/home\/priv/)
})

// The path of each string in a value, so a test can put text in every field, nested or not.
const stringPaths = (value, path = []) => {
  if (typeof value === 'string') return [path]
  if (value === null || typeof value !== 'object') return []
  return Object.entries(value).flatMap(([key, child]) => stringPaths(child, [...path, key]))
}
const withText = ({ value, path, text }) => {
  const copy = structuredClone(value)
  path.slice(0, -1).reduce((parent, key) => parent[key], copy)[path.at(-1)] = text
  return copy
}
const leakedQuery = 'http://ex.test/?token=s3cret'
const fullReplacement = {
  learning: 'After a merge, clean up.',
  confidence: 'high',
  examples: [{ kind: 'pattern', language: 'sh', code: 'git worktree remove x' }, { kind: 'antipattern', language: 'sh', code: 'rm -rf x' }],
}

test('the new-text guard covers every string in a consolidation input and a dream action', () => {
  const { guide } = setup('new-text-every-field')
  const [first, second] = cleanupTexts.slice(0, 2).map((learning) => guide.learn(learning))
  const input = { schemaVersion: 1, targetIds: [first, second], replacement: fullReplacement, reason: 'Same rule.', source: 'agent' }
  for (const path of stringPaths(input)) {
    const { stderr } = guide.consolidate(withText({ value: input, path, text: leakedQuery }), { expectFailure: true })
    assert.match(stderr, /forbidden URL query string/, path.join('.'))
  }
  const action = { action: 'consolidate', targetIds: [first, second], replacement: fullReplacement, reason: 'Same rule.' }
  const plan = guide.plan()
  for (const path of stringPaths(action)) {
    const { stderr } = guide.dreamApply(dreamInput(plan, [withText({ value: action, path, text: leakedQuery })]), { expectFailure: true })
    assert.match(stderr, /actions\[0\] .*forbidden URL query string.*the run applied nothing/, path.join('.'))
  }
  assert.equal(guide.journal().length, 0)
})

test('a replacement example language must be a language name, on both consolidation paths', () => {
  const { guide } = setup('example-language')
  const [first, second] = cleanupTexts.slice(0, 2).map((learning) => guide.learn(learning))
  const before = guideFiles(guide)
  const withLanguage = (language) => ({ ...fullReplacement, examples: [{ kind: 'pattern', language, code: 'git worktree remove x' }] })
  for (const language of ['https://ex.test/?token=s3cret', 'sh;rm']) {
    assert.match(guide.consolidate({ targetIds: [first, second], replacement: withLanguage(language) }, { expectFailure: true }).stderr, /language/)
  }
  const input = dreamInput(guide.plan(), [{ action: 'consolidate', targetIds: [first, second], replacement: withLanguage('http://ex.test/?token=s3cret'), reason: 'Same rule.' }])
  assert.match(guide.dreamApply(input, { expectFailure: true }).stderr, /language/)
  assert.deepEqual(guideFiles(guide), before)
})

test('a proposal refuses a bare home directory in its reason and replacement', () => {
  const { guide } = setup('proposal-home')
  const [first, second] = cleanupTexts.slice(0, 2).map((learning) => guide.learn(learning))
  guide.confirm(short(first))
  const clean = { learning: 'After a merge, clean up.', confidence: 'high' }
  // Windows ignores the case of Users, so a drive-rooted path matches it in any case.
  for (const home of [
    '/home/review-fixture-user', '/Users/review-fixture-user', 'C:\\Users\\review-fixture-user', '/mnt/c/Users/review-fixture-user',
    '/mnt/c/users/review-fixture-user', '/mnt/D/USERS/review-fixture-user', 'C:\\users\\review-fixture-user', 'c:/uSeRs/review-fixture-user',
    '/mnt/c/home/review-fixture-user',
  ]) {
    for (const input of [{ replacement: clean, reason: `Seen in ${home}` }, { replacement: { ...clean, learning: `After a merge, clean up ${home}` } }]) {
      assert.match(guide.consolidate({ targetIds: [first, second], ...input }, { expectFailure: true }).stderr, /absolute home-directory path/, home)
    }
  }
  assert.equal(existsSync(join(guide.guideRoot, 'proposals.json')), false)
})

test('dream plan keeps a prompt block open past END inside its text', () => {
  assertPlanRedacts({
    name: 'prompt-end-word',
    lines: ['Kept first.', 'BEGIN PROMPT', 'Stop at the END of the task.', 'payload-a stays private', '  END PROMPT  ', 'Kept after.'],
    payload: /payload-a/,
    kept: ['Kept first.', 'Kept after.'],
  })
})

// The timeout turns a child that never reaches the lock into a failure instead of a hang.
test('dream apply compares live guidance read under the memory lock', { timeout: 30_000 }, async () => {
  const { repoRoot, guide } = setup('live-under-lock')
  const [first] = cleanupTexts.slice(0, 2).map((learning) => guide.learn(learning))
  guide.writeClaudeMd()
  const input = dreamInput(guide.plan(), [{ action: 'archive', targetId: first, duplicateOf: 'live:claude-md', reason: 'CLAUDE.md says this.' }])
  const { previewToken } = guide.dreamApply(input)
  // Another writer holds the lock. Its owner data is not JSON, so the lock is stale only by age.
  const lockFile = join(guide.guideRoot, 'memory.lock')
  writeFileSync(lockFile, 'held by the test')
  const env = { ...process.env, HOME: guide.home, CODEX_HOME: undefined, CLAUDE_CONFIG_DIR: undefined, T3CODE_THREAD_ID: undefined }
  const child = spawn(process.execPath, [dreamScript, 'apply', '--repo-root', repoRoot, '--guide-root', guide.guideRoot, '--input', guide.inputFile(input), '--preview-token', previewToken], { env })
  let stderr = ''
  child.stderr.on('data', (chunk) => { stderr += chunk })
  const exited = new Promise((resolveExit) => child.on('exit', resolveExit))
  // The apply waits for the lock once its owner file exists.
  while (!readdirSync(guide.guideRoot).some((name) => name.startsWith('memory.lock.') && name.endsWith('.tmp'))) {
    await new Promise((resolveWait) => setTimeout(resolveWait, 5))
  }
  guide.writeClaudeMd('# Rules\n\nAsk before removing a worktree.\n')
  rmSync(lockFile)
  assert.notEqual(await exited, 0)
  assert.match(stderr, /live guidance claude-md changed since the plan/)
  assert.equal(guide.record(first).status, 'active')
})

// A guide in a repository without a remote under a home directory, with two cleanup records, the
// first confirmed. The repository identity is its Git directory, so it holds the home path.
const noRemoteSetup = (name) => {
  const root = mkdtempSync(join(tmpdir(), `field-guide-dream-${name}-`))
  const parent = join(root, 'home', 'review-fixture-user')
  mkdirSync(parent, { recursive: true })
  const repoRoot = createRepo({ parent, name: 'no-remote' })
  execFileSync('git', ['-C', repoRoot, 'remote', 'remove', 'origin'])
  const guide = machine({ root, repoRoot })
  const [first, second] = cleanupTexts.slice(0, 2).map((learning) => guide.learn(learning))
  guide.confirm(short(first))
  return { root, guide, first, second }
}

test('a project proposal round-trips in a repository without a remote under a home directory', () => {
  const { root, guide, first, second } = noRemoteSetup('no-remote')
  const learning = 'After a merge, clean up.'
  const refused = guide.consolidate({ targetIds: [first, second], replacement: { learning, confidence: 'high' } }).result
  assert.equal(refused.outcome, 'approval-required')
  // The proposal binds the scope by a digest, so it stores no local path.
  const proposals = readFileSync(join(guide.guideRoot, 'proposals.json'), 'utf8')
  assert.ok(!proposals.includes('/home/') && !proposals.includes(root), proposals)
  const reference = refused.confirmPrompt.slice('confirm fg:'.length)
  assert.match(guide.confirm(reference).systemMessage, /approved .*the replacement will be confirmed/)
  const merged = guide.exec({ command: 'consolidate', args: ['--approval', reference] }).result
  assert.equal(merged.outcome, 'consolidated')
  // The replacement keeps the scope capture stored in its targets, local identity included.
  assert.deepEqual(guide.record(merged.replacementId).scope, guide.record(first).scope)
  assert.equal(guide.confirmed(learning), true)
  guide.validate()
})

test('a contradiction queued for the user holds both records in later runs until it is resolved', () => {
  const { guide } = setup('open-contradiction')
  const [first, second] = cleanupTexts.slice(0, 2).map((learning) => guide.learn(learning))
  guide.confirm(short(first))
  guide.writeClaudeMd()
  const contradiction = { action: 'contradiction', targetId: first, conflictingId: second, reason: 'One asks first, one does not.' }
  const queuedRun = dreamInput(guide.plan(), [contradiction])
  assert.equal(guide.dreamApply(queuedRun, { previewToken: guide.dreamApply(queuedRun).previewToken }).queued.length, 1)
  // A later run that leaves the pair out reviews the subject without settling it.
  reviewPlanned(guide, guide.plan())
  assert.deepEqual(subjectFor(guide.plan()).queuedContradictions, [{ targetId: first, conflictingId: second }], 'the plan shows the open contradiction')
  const archive = { action: 'archive', targetId: second, duplicateOf: 'live:claude-md', reason: 'Global guidance says this.' }
  const rejected = guide.dreamApply(dreamInput(guide.plan(), [archive]), { expectFailure: true })
  assert.match(rejected.stderr, /actions\[0\] \(archive\) rejected: [0-9a-f]+ is kept because a contradiction queued for the user names it; the run applied nothing/)
  assert.deepEqual(guide.activeIds(), [first, second].sort())
  // An unconfirm does not settle it, because the user once confirmed the record.
  guide.exec({ command: 'unconfirm', args: ['--id', short(first)] })
  assert.match(guide.dreamApply(dreamInput(guide.plan(), [archive]), { expectFailure: true }).stderr, /is kept because a contradiction queued/)
  // Once the user retires one of the records, the contradiction is settled.
  guide.archive([first])
  const settled = dreamInput(guide.plan(), [archive])
  guide.dreamApply(settled, { previewToken: guide.dreamApply(settled).previewToken })
  assert.equal(guide.record(second).status, 'archived')
})

test('a subject digest covers every record field the plan shows', () => {
  const { guide } = setup('digest-fields')
  const [first] = cleanupTexts.slice(0, 2).map((learning) => guide.learn(learning))
  guide.writeClaudeMd()
  const plan = guide.plan()
  // Reinforcing the target adds a linked subject that the reviewer never saw.
  const status = guide.record(first).status
  guide.learn(cleanupTexts[0], { linkedSubjects: ['worktrees'], turnId: 'reinforcement' })
  assert.deepEqual([guide.record(first).linkedSubjects, guide.record(first).status], [['worktrees'], status])
  const input = dreamInput(plan, [{ action: 'archive', targetId: first, duplicateOf: 'live:claude-md', reason: 'Global guidance says this.' }])
  assert.match(guide.dreamApply(input, { expectFailure: true }).stderr, /subject git-cleanup \(project\) changed since the plan/)
  assert.equal(guide.record(first).status, 'active')
})

test('dream plan shortens bare home directories and redacts audit diagnostics', () => {
  const { guide } = setup('plan-leaks')
  guide.learn('After a merge, clean up /home/review-fixture-user')
  guide.learn('After a merge, clean up /mnt/c/Users/review-fixture-user')
  guide.learn('After a merge, tidy /mnt/c/users/review-fixture-user')
  guide.writeClaudeMd([
    '# Rules', '', 'Notes live in /Users/review-fixture-user', 'WSL notes live in /mnt/c/Users/review-fixture-user',
    'More in /mnt/D/USERS/review-fixture-user', 'And C:\\users\\review-fixture-user', 'And c:/uSeRs/review-fixture-user',
    'And /mnt/c/home/review-fixture-user', '',
  ].join('\n'))
  appendFileSync(join(guide.guideRoot, 'init.md'), '\n[Notes](api_key=synthetic-marker.md)\n')
  const plan = guide.plan()
  assert.ok(plan.audit.validationErrors.some((line) => line.includes('[redacted credential assignment]')))
  assert.doesNotMatch(plan.stdout, /review-fixture-user|synthetic-marker/)
})

test('a dream archive names live guidance only with the live: prefix', () => {
  const { guide } = setup('live-prefix')
  guide.writeClaudeMd()
  const first = guide.learn(cleanupTexts[0])
  const plan = guide.plan()
  const archiveOf = (duplicateOf) => dreamInput(plan, [{ action: 'archive', targetId: first, duplicateOf, reason: 'CLAUDE.md says this.' }])
  assert.match(guide.dreamApply(archiveOf('claude-md'), { expectFailure: true }).stderr, /duplicateOf must be a guidance ID or live:<source>/)
  assert.equal(guide.dreamApply(archiveOf('live:claude-md')).outcome, 'preview')
})

test('a subject reviewed against live guidance that returns to an earlier text is not due again', () => {
  const { guide } = setup('live-returns')
  guide.learn(cleanupTexts[0])
  const [before, after] = ['# Rules\n\nClean up after a merge.\n', '# Rules\n\nAsk before cleaning up.\n']
  guide.writeClaudeMd(before)
  reviewPlanned(guide, guide.plan())
  guide.writeClaudeMd(after)
  reviewPlanned(guide, guide.plan())
  guide.writeClaudeMd(before)
  const plan = guide.plan()
  assert.equal(plan.subjects.length, 0)
  assert.equal(plan.skippedSubjects, 1)
})

test('a saved approval cannot apply a set the user declined by undoing another consolidation of it', () => {
  const { guide } = setup('approval-after-undo')
  const [first, second] = cleanupTexts.slice(0, 2).map((learning) => guide.learn(learning))
  guide.confirm(short(first))
  const undone = approvedProposal({ guide, targetIds: [first, second], learning: 'After a merge, remove its clean worktree and branch.' })
  const saved = approvedProposal({ guide, targetIds: [first, second], learning: 'After a merge, clean up its worktree and branch.' })
  const applied = guide.exec({ command: 'consolidate', args: ['--approval', undone] }).result
  guide.undo(applied.operationId)
  guide.confirm(short(first))
  const fresh = { targetIds: [first, second], replacement: { learning: 'After a merge, tidy its worktree and branch.', confidence: 'high' } }
  assert.match(guide.consolidate(fresh, { expectFailure: true }).stderr, /declined/)
  const before = guideFiles(guide)
  assert.match(guide.exec({ command: 'consolidate', args: ['--approval', saved], expectFailure: true }).stderr, /declined/)
  assert.deepEqual(guideFiles(guide), before)
  assert.deepEqual([first, second].map((id) => guide.record(id).status), ['active', 'active'])
})

test('the writer gate refuses a Field Guide entry in config.toml that it cannot read', () => {
  const { guide } = setup('writer-gate-config-forms')
  const [first, second] = cleanupTexts.slice(0, 2).map((learning) => guide.learn(learning))
  installCodexCopy({ guide, marketplace: 'filip-stack', version: '6.12.0', v2: true })
  installCodexCopy({ guide, marketplace: 'older', version: '6.9.0', v2: false })
  const configFile = join(guide.home, '.codex', 'config.toml')
  const known = '[plugins."field-guide@filip-stack"]\nenabled = true\n'
  const input = { targetIds: [first, second], replacement: { learning: 'After a merge, clean up.', confidence: 'high' } }
  const preview = guide.consolidate(input).result
  const before = guideFiles(guide)
  for (const entry of [
    '[plugins.\'field-guide@older\']\nenabled = true',
    '[plugins.field-guide@older]\nenabled = true',
    '[ plugins . "field-guide@older" ]\nenabled = true',
    '  [plugins."field-guide@older"]\nenabled = true',
    '[plugins]\n"field-guide@older" = { enabled = true }',
    '[plugins."field-guide@older".settings]\nenabled = true',
    '[plugins."field\\u002Dguide@older"]\nenabled = true',
    '[plugins."field-guide@older"] # pinned\nenabled = true',
    // A comment enables nothing, but the check refuses it rather than read TOML comments.
    '# [plugins."field-guide@older"]',
  ]) {
    writeFileSync(configFile, `${known}\n${entry}\n`)
    const { stderr } = guide.consolidate({ ...input, apply: true, previewToken: preview.previewToken }, { expectFailure: true })
    assert.match(stderr, /config\.toml/, entry)
    assert.deepEqual(guideFiles(guide), before, entry)
  }
  // Codex records the trust of each plugin hook under a table of its own.
  const hookState = '[hooks.state."field-guide@filip-stack:hooks/hooks.json:session_start:0:0"]\ntrusted_hash = "sha256:00"\n'
  writeFileSync(configFile, `${known}\n${hookState}`)
  assert.equal(guide.consolidate({ ...input, apply: true, previewToken: preview.previewToken }).result.outcome, 'consolidated')
})

test('new text refuses URL user information and a query string in any URL, and the plan redacts both', () => {
  const { guide } = setup('url-userinfo')
  const [first, second] = cleanupTexts.slice(0, 2).map((learning) => guide.learn(learning))
  guide.confirm(short(first))
  const replacement = { learning: 'After a merge, clean up.', confidence: 'high' }
  for (const [url, reason] of [
    ['https://user:secret-pass@host.test/path', /URL user information/],
    ['ssh://deploy@host.test/repo', /URL user information/],
    ['ftp://files.test/x?token=s3cret', /URL query string/],
    ['wss://socket.test/?session=abc', /URL query string/],
    // A query needs no `//`.
    ['mailto:owner@example.test?subject=review-marker', /URL query string/],
    ['x-foo:bar?baz=1', /URL query string/],
  ]) {
    for (const input of [{ replacement, reason: `Seen at ${url}` }, { replacement: { ...replacement, learning: `After a merge, clean up ${url}` } }]) {
      assert.match(guide.consolidate({ targetIds: [first, second], ...input }, { expectFailure: true }).stderr, reason, url)
    }
  }
  assert.equal(existsSync(join(guide.guideRoot, 'proposals.json')), false)
  // A question mark in prose is not a query.
  const prose = guide.consolidate({ targetIds: [first, second], replacement, reason: 'Why? Ask: why? The user agreed.' }).result
  assert.equal(prose.outcome, 'approval-required')

  // A stored record keeps the released guard, so it stays readable; the plan redacts it.
  guide.learn('Mirror https://user:secret-pass@host.test/path after a merge.', { subjectKey: 'mirrors' })
  guide.validate()
  guide.writeClaudeMd('# Rules\n\nMirror https://user:secret-pass@host.test/path first.\nThen fetch ftp://files.test/x?token=s3cret.\nMail mailto:owner@example.test?subject=review-marker.\n')
  const plan = guide.plan()
  assert.equal(subjectFor(plan, 'mirrors').records[0].learning, '[redacted URL user information]')
  assert.doesNotMatch(plan.stdout, /secret-pass|token=s3cret|review-marker/)
})

test('dream plan redacts a multiline audit diagnostic as a whole', () => {
  const { guide } = setup('multiline-diagnostic')
  guide.learn(cleanupTexts[0])
  appendFileSync(join(guide.guideRoot, 'init.md'), '\n[Notes](<user>\nprivate-diagnostic-line\n</user>.md)\n')
  const plan = guide.plan()
  assert.ok(plan.audit.validationErrors.length > 0)
  assert.doesNotMatch(plan.stdout, /private-diagnostic-line/)
})

test('an archive that the store would reject fails at its preview and keeps confirmations', () => {
  const { guide } = setup('archive-replacement')
  const [first, second] = cleanupTexts.slice(0, 2).map((learning) => guide.learn(learning))
  const learning = 'After a merge, remove its clean worktree and branch.'
  const { replacementId } = guide.consolidateApplied([first, second], learning)
  guide.confirm(short(replacementId))
  assert.equal(guide.confirmed(learning), true)
  const before = guideFiles(guide)
  const input = { schemaVersion: 1, action: 'archive', targetIds: [replacementId], reason: 'The user archived it.' }
  assert.match(guide.exec({ command: 'maintain', args: ['--input', guide.inputFile(input)], expectFailure: true }).stderr, /archived result would be invalid/)
  const apply = { ...input, apply: true, previewToken: 'unused' }
  assert.match(guide.exec({ command: 'maintain', args: ['--input', guide.inputFile(apply)], expectFailure: true }).stderr, /archived result would be invalid/)
  assert.deepEqual(guideFiles(guide), before)
  assert.equal(guide.confirmed(learning), true)
})

// A consolidation whose replacement takes a predecessor's pr-merged trigger. crash() restores the
// store to a crash after the pending entry, with or without the annotation write, before memory,
// and returns the pending entry. injectedLine() is the replacement's line in injected guidance.
const crashedTriggerConsolidation = (name) => {
  const { root, repoRoot, guide } = setup(name)
  const [first, second] = cleanupTexts.slice(0, 2).map((learning) => guide.learn(learning))
  guide.exec({ command: 'annotate', args: ['--id', first, '--triggers', 'pr-merged'] })
  const learning = 'After a merge, remove its clean worktree and branch.'
  const snapshot = join(root, 'guide-before-consolidation')
  cpSync(guide.guideRoot, snapshot, { recursive: true })
  guide.consolidateApplied([first, second], learning)
  const journalPath = join(guide.guideRoot, 'operations.jsonl')
  const annotationsPath = join(guide.guideRoot, 'annotations.json')
  const pendingOnly = readFileSync(journalPath, 'utf8').trim().split('\n').filter((line) => JSON.parse(line).type !== 'commit')
  const annotations = readFileSync(annotationsPath, 'utf8')
  const crash = ({ withAnnotations }) => {
    rmSync(guide.guideRoot, { recursive: true })
    cpSync(snapshot, guide.guideRoot, { recursive: true })
    writeFileSync(journalPath, `${pendingOnly.join('\n')}\n`)
    if (withAnnotations) writeFileSync(annotationsPath, annotations)
    return guide.journal().find(({ type }) => type === 'pending')
  }
  const injectedLine = () => promptInjection({ repoRoot, guideRoot: guide.guideRoot, prompt: learning, excludeIds: [], mainThread: true })
    .text.split('\n').find((each) => each.endsWith(learning))
  return { guide, learning, annotationsPath, crash, injectedLine }
}

test('an aborted consolidation cancels the triggers it gave its replacement', () => {
  const { guide, learning, crash, injectedLine } = crashedTriggerConsolidation('aborted-triggers')
  for (const withAnnotations of [true, false]) {
    const { operationId } = crash({ withAnnotations })
    // The next journaled command recovers and aborts the operation.
    assert.match(guide.undo(operationId, { expectFailure: true }).stderr, /never applied/)
    guide.learn(learning, { turnId: 'recapture' })
    const line = injectedLine()
    assert.ok(line && !line.includes('[pr-merged]'), `${withAnnotations}: ${line}`)
    guide.validate()
  }
})

test('recovery cancels an aborted consolidation\'s triggers even after the same text is captured again', () => {
  const { guide, learning, annotationsPath, crash, injectedLine } = crashedTriggerConsolidation('aborted-triggers-recapture')
  for (const independent of [false, true]) {
    const { operationId, replacementFingerprint, triggerIds } = crash({ withAnnotations: true })
    // A capture of the same text, before any journaled command recovers the operation.
    guide.learn(learning, { turnId: 'recapture' })
    if (independent) {
      // The user's own trigger for the same text, such as one another machine's export brought.
      const stored = JSON.parse(readFileSync(annotationsPath, 'utf8'))
      const entry = { id: `annotation:v1:${'a'.repeat(64)}`, at: new Date().toISOString(), trigger: 'pr-merged' }
      assert.ok(!triggerIds.includes(entry.id))
      stored.records[replacementFingerprint].triggers.push(entry)
      writeFileSync(annotationsPath, `${JSON.stringify(stored, null, 2)}\n`)
    }
    assert.match(guide.undo(operationId, { expectFailure: true }).stderr, /never applied/)
    const line = injectedLine()
    assert.equal(line?.includes('[pr-merged]'), independent, `${independent}: ${line}`)
    guide.validate()
  }
})

test('dream plan keeps an audit error that follows one with an unclosed marker', () => {
  const { guide } = setup('audit-errors-apart')
  guide.learn(cleanupTexts[0])
  appendFileSync(join(guide.guideRoot, 'init.md'), '\n[Notes](notes-<user>-private.md)\n[Later](later-missing-target.md)\n')
  assert.match(guide.exec({ command: 'validate', expectFailure: true }).stderr, /later-missing-target/)
  const plan = guide.plan()
  assert.ok(plan.audit.validationErrors.some((line) => line.includes('later-missing-target')), plan.stdout)
  assert.doesNotMatch(plan.stdout, /notes-<user>-private/)
})

test('dream plan and the annotation export treat a malformed journal entry as an unreadable journal', () => {
  const { root, guide } = setup('malformed-journal-entry')
  const project = guide.learn(cleanupTexts[0])
  const shared = guide.learn(cleanupTexts[1], { scope: 'shared' })
  for (const id of [project, shared]) guide.confirm(short(id))
  const pending = { type: 'pending', operationId: `operation:v1:${'b'.repeat(64)}`, action: 'consolidate', at: new Date().toISOString(), scope: 'project', fingerprints: [] }
  for (const [name, entry] of [
    ['no fingerprints', { ...pending, fingerprints: undefined }],
    ['string fingerprints', { ...pending, fingerprints: 'fingerprint' }],
    ['unknown scope', { ...pending, scope: 'Project' }],
    ['string revocations', { ...pending, revocationIds: 'annotation' }],
    ['unknown type', { ...pending, type: 'pause' }],
    ['invalid operation ID', { type: 'commit', operationId: 'operation:v1:b' }],
  ]) {
    writeFileSync(join(guide.guideRoot, 'operations.jsonl'), `${JSON.stringify(entry)}\n`)
    const plan = guide.plan()
    assert.match(plan.audit.stateErrors.join('\n'), /operations\.jsonl entry 1/, name)
    assert.equal(plan.pendingOperations, undefined, name)
    const exported = join(root, `annotations-export-${name.replaceAll(' ', '-')}.json`)
    guide.exec({ command: 'export', args: ['--output', join(root, 'shared-export.json'), '--annotations', exported] })
    assert.deepEqual(Object.keys(JSON.parse(readFileSync(exported, 'utf8')).records), [guide.record(shared).fingerprint], name)
  }
})

test('dream plan shows an approved replacement unconfirmed while the watermark lags memory', () => {
  const { guide, learning, reference } = approvedSetup('watermark-lag')
  guide.exec({ command: 'consolidate', args: ['--approval', reference] })
  const shownConfirmed = () => subjectFor(guide.plan()).records.find((record) => record.learning === learning).confirmed
  assert.equal(shownConfirmed(), true)
  // The crash: memory.md and the cache were written, the watermark was not.
  const watermarkPath = join(guide.guideRoot, 'annotations-watermark.json')
  const watermark = JSON.parse(readFileSync(watermarkPath, 'utf8'))
  writeFileSync(watermarkPath, `${JSON.stringify({ ...watermark, memoryRevision: watermark.memoryRevision - 1 })}\n`)
  assert.equal(guide.confirmed(learning), false, 'the hook voids the confirmation')
  assert.equal(shownConfirmed(), false)
})

test('dream plan prints its packet without confirmations when annotations.json cannot be read', () => {
  for (const [name, content] of [['malformed', '{not json\n'], ['newer', `${JSON.stringify({ schemaVersion: 2, records: {} })}\n`]]) {
    const { guide } = setup(`unreadable-annotations-${name}`)
    const [first] = cleanupTexts.slice(0, 2).map((learning) => guide.learn(learning))
    guide.confirm(short(first))
    writeFileSync(join(guide.guideRoot, 'annotations.json'), content)
    const plan = guide.plan()
    assert.ok(plan.audit.validationErrors.some((line) => /annotations/.test(line)), name)
    assert.ok(subjectFor(plan).records.every(({ confirmed }) => confirmed === false), name)
  }
})

test('dream plan and the annotation export survive a journal line that is not JSON', () => {
  const { root, guide } = setup('malformed-journal')
  const project = guide.learn(cleanupTexts[0])
  const shared = guide.learn(cleanupTexts[1], { scope: 'shared' })
  for (const id of [project, shared]) guide.confirm(short(id))
  writeFileSync(join(guide.guideRoot, 'operations.jsonl'), '{not json\n')

  const plan = guide.plan()
  assert.deepEqual(plan.audit.stateErrors, ['operations.jsonl line 1 is not valid JSON'])
  assert.equal(plan.pendingOperations, undefined, 'the plan omits what it cannot read')
  assert.ok(subjectFor(plan))

  // Without the journal, only annotations of records that memory shows are shared are exported.
  const exported = join(root, 'annotations-export.json')
  guide.exec({ command: 'export', args: ['--output', join(root, 'shared-export.json'), '--annotations', exported] })
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(exported, 'utf8')).records), [guide.record(shared).fingerprint])
})


const consolidation = (targetIds) => ({ action: 'consolidate', targetIds, replacement: { learning: 'After a merge, remove its clean worktree and branch.', confidence: 'high' }, reason: 'Same rule.' })

test('dream plan reads the run entries dream apply writes and refuses a malformed one', () => {
  const { guide } = setup('run-entry-shape')
  const [first, second] = cleanupTexts.slice(0, 2).map((learning) => guide.learn(learning))
  const input = dreamInput(guide.plan(), [consolidation([first, second])])
  const applied = guide.dreamApply(input, { previewToken: guide.dreamApply(input).previewToken })
  guide.undo(applied.operations[0].operationId)
  const plan = guide.plan()
  assert.deepEqual(plan.audit.stateErrors, [])
  assert.deepEqual(subjectFor(plan).overlapGroups, [], 'the undone set stays declined')

  const journal = guide.journal()
  const index = journal.findIndex(({ type }) => type === 'run')
  const run = journal[index]
  const [operation] = run.report.operations
  for (const [name, entry] of [
    ['extra field', { ...run, note: 'x' }],
    ['malformed run ID', { ...run, runId: 'run:v1:abc' }],
    ['run-intent marked recovered', { ...run, type: 'run-intent', recovered: true }],
    ['subject digest under another key', { ...run, subjectDigests: { other: Object.values(run.subjectDigests)[0] } }],
    ['report with an extra field', { ...run, report: { ...run.report, note: 'x' } }],
    ['undo that names another operation', { ...run, report: { ...run.report, operations: [{ ...operation, undo: `undo-operation --id operation:v1:${'c'.repeat(64)}` }] } }],
    ['unknown flag kind', { ...run, report: { ...run.report, flags: [{ kind: 'stale', targetIds: [first], reason: 'Old.' }] } }],
  ]) {
    rewriteJournal(guide, journal.with(index, entry))
    const malformed = guide.plan()
    assert.match(malformed.audit.stateErrors.join('\n'), new RegExp(`operations\\.jsonl entry ${index + 1} has an invalid`), name)
    assert.equal(malformed.pendingOperations, undefined, name)
  }
})

test('without a readable journal, dream plan reviews every subject and lists no queued contradiction', () => {
  const { guide } = setup('unreadable-journal-due')
  const [first, second] = cleanupTexts.slice(0, 2).map((learning) => guide.learn(learning))
  guide.learn('Name tests after the behavior they check.', { subjectKey: 'naming' })
  guide.confirm(short(first))
  const plan = guide.plan()
  const naming = subjectFor(plan, 'naming')
  const input = dreamInput(plan, [{ action: 'contradiction', targetId: first, conflictingId: second, reason: 'One asks first, one does not.' }])
  input.subjects.push({ subjectId: naming.subjectId, digest: naming.digest, actions: [] })
  guide.dreamApply(input, { previewToken: guide.dreamApply(input).previewToken })
  const reviewed = guide.plan()
  assert.equal(reviewed.skippedSubjects, 1)
  assert.equal(subjectFor(reviewed).queuedContradictions.length, 1)

  appendFileSync(join(guide.guideRoot, 'operations.jsonl'), '{not json\n')
  const unreadable = guide.plan()
  assert.match(unreadable.audit.stateErrors.join('\n'), /not valid JSON/)
  assert.equal(unreadable.skippedSubjects, 0)
  assert.deepEqual(unreadable.subjects.map(({ subjectKey }) => subjectKey).sort(), ['git-cleanup', 'naming'])
  assert.ok(unreadable.subjects.every((subject) => subject.queuedContradictions === undefined))
})

test('dream apply refuses and writes nothing while the journal, annotations, or proposals cannot be read or the watermark lags memory', () => {
  for (const [name, damage, message] of [
    ['journal', (guide) => appendFileSync(join(guide.guideRoot, 'operations.jsonl'), '{not json\n'), /journal/],
    ['annotations', (guide) => writeFileSync(join(guide.guideRoot, 'annotations.json'), '{not json\n'), /annotations/],
    ['proposals', (guide) => writeFileSync(join(guide.guideRoot, 'proposals.json'), '{not json\n'), /proposals\.json/],
    ['watermark', (guide) => {
      const path = join(guide.guideRoot, 'annotations-watermark.json')
      const watermark = JSON.parse(readFileSync(path, 'utf8'))
      writeFileSync(path, `${JSON.stringify({ ...watermark, memoryRevision: watermark.memoryRevision - 1 })}\n`)
    }, /watermark/],
  ]) {
    const { guide } = setup(`refuse-${name}`)
    const first = guide.learn(cleanupTexts[0])
    guide.confirm(short(first))
    guide.writeClaudeMd()
    damage(guide)
    // The plan may show the confirmed record unconfirmed; apply must not act on that view.
    const plan = guide.plan()
    if (name === 'proposals') assert.match(plan.audit.stateErrors.join('\n'), /JSON/, 'the plan names the unreadable proposals')
    const input = dreamInput(plan, [{ action: 'archive', targetId: first, duplicateOf: 'live:claude-md', reason: 'Global guidance says this.' }])
    const before = storeFiles(guide)
    assert.match(guide.dreamApply(input, { expectFailure: true }).stderr, message, name)
    assert.match(guide.dreamApply(input, { previewToken: 'unused', expectFailure: true }).stderr, message, name)
    assert.deepEqual(storeFiles(guide), before, name)
  }
})

test('a proposal that a dream run stores holds a scope digest and applies after approval', () => {
  const { root, guide, first, second } = noRemoteSetup('run-proposal')
  const plan = guide.plan()
  const input = dreamInput(plan, [consolidation([first, second])])
  const applied = guide.dreamApply(input, { previewToken: guide.dreamApply(input).previewToken })
  assert.equal(applied.proposals.length, 1)
  const stored = readFileSync(join(guide.guideRoot, 'proposals.json'), 'utf8')
  assert.ok(!stored.includes('/home/') && !stored.includes(root), stored)
  assert.deepEqual(Object.keys(JSON.parse(stored).proposals[0]).filter((key) => key.startsWith('scope')), ['scopeDigest'])
  const run = guide.journal().find(({ type }) => type === 'run')
  assert.deepEqual(run.proposals.map(({ subjectId }) => subjectId), [subjectFor(plan).subjectId])

  const reference = applied.proposals[0].confirmPrompt.slice('confirm fg:'.length)
  assert.match(guide.confirm(reference).systemMessage, /approved .*the replacement will be confirmed/)
  assert.equal(guide.exec({ command: 'consolidate', args: ['--approval', reference] }).result.outcome, 'consolidated')
  assert.equal(guide.record(first).status, 'superseded')
  guide.validate()
})

// Rewrites the JSON block of canonical memory.md, as a hand edit would.
const editCanonicalMemory = (guide, edit) => {
  const path = join(guide.guideRoot, 'memory.md')
  const content = readFileSync(path, 'utf8')
  const [start, end] = [content.lastIndexOf('```json\n') + '```json\n'.length, content.lastIndexOf('\n```')]
  const memory = JSON.parse(content.slice(start, end))
  edit(memory)
  writeFileSync(path, `${content.slice(0, start)}${JSON.stringify(memory, null, 2)}${content.slice(end)}`)
}

test('only undo-operation of a journaled archive restores archived guidance', () => {
  const { guide } = setup('archive-restore-edge')
  const [first, second] = cleanupTexts.slice(0, 2).map((learning) => guide.learn(learning))
  guide.writeClaudeMd()
  guide.archive([second])
  const input = dreamInput(guide.plan(), [{ action: 'archive', targetId: first, duplicateOf: 'live:claude-md', reason: 'Global guidance says this.' }])
  guide.dreamApply(input, { previewToken: guide.dreamApply(input).previewToken })
  const operationId = `operation:v1:${'a'.repeat(64)}`
  const restore = (id, source, own) => editCanonicalMemory(guide, (memory) => {
    const record = memory.guidance.find((guidance) => guidance.id === id)
    record.transitions.push({ from: 'archived', to: 'active', reason: 'Restored by hand.', source, at: new Date().toISOString(), ...own })
    record.status = 'active'
  })
  const before = readFileSync(join(guide.guideRoot, 'memory.md'), 'utf8')
  for (const [name, id, source, own] of [
    ['manual archive', second, 'undo-operation', { operationId }],
    ['journaled archive', first, 'user', { operationId }],
    // The restore names the undo operation that made it, so recovery can find it.
    ['restore without its own operation', first, 'undo-operation', {}],
  ]) {
    restore(id, source, own)
    assert.match(guide.exec({ command: 'validate', expectFailure: true }).stderr, /archived->active requires undo-operation of a journaled archive/, name)
    writeFileSync(join(guide.guideRoot, 'memory.md'), before)
  }
})

test('dream apply refuses home paths and URL user information or query strings in new text', () => {
  const { guide } = setup('dream-new-text')
  const [first, second] = cleanupTexts.slice(0, 2).map((learning) => guide.learn(learning))
  guide.writeClaudeMd()
  const plan = guide.plan()
  const archive = (reason) => ({ action: 'archive', targetId: first, duplicateOf: 'live:claude-md', reason })
  const before = storeFiles(guide)
  for (const text of ['mailto:a@b.test?x=1', 'https://u@host/', '/home/review-fixture-user', '/mnt/c/users/review-fixture-user']) {
    for (const action of [
      archive(`See ${text}.`),
      { ...consolidation([first, second]), replacement: { learning: `After a merge, read ${text}.`, confidence: 'high' } },
      { ...consolidation([first, second]), replacement: { learning: 'After a merge, clean up.', confidence: 'high', examples: [{ kind: 'pattern', language: 'text', code: text }] } },
      { action: 'flag', kind: 'conflict', targetIds: [first], reason: `See ${text}.` },
    ]) {
      assert.match(guide.dreamApply(dreamInput(plan, [action]), { expectFailure: true }).stderr, /contains a forbidden/, `${text} in ${action.action}`)
    }
  }
  assert.deepEqual(storeFiles(guide), before)
  const prose = dreamInput(plan, [archive('Ask: why? Global guidance says this.')])
  assert.equal(guide.dreamApply(prose, { previewToken: guide.dreamApply(prose).previewToken }).outcome, 'applied')
})

// A nightly archive of one record interrupted after its canonical memory write: the cache, the
// watermark, and the commit and run entries are missing. The other record is confirmed.
const interruptedArchive = (name) => {
  const { guide } = setup(name)
  const keptLearning = 'Name tests after the behavior they check.'
  const kept = guide.learn(keptLearning, { subjectKey: 'naming' })
  const archived = guide.learn(cleanupTexts[0])
  guide.confirm(short(kept))
  guide.writeClaudeMd()
  const input = dreamInput(guide.plan(), [{ action: 'archive', targetId: archived, duplicateOf: 'live:claude-md', reason: 'Global guidance says this.' }])
  const { previewToken } = guide.dreamApply(input)
  const views = ['memory.json', 'annotations-watermark.json'].map((file) => [file, readFileSync(join(guide.guideRoot, file), 'utf8')])
  guide.dreamApply(input, { previewToken })
  for (const [file, text] of views) writeFileSync(join(guide.guideRoot, file), text)
  rewriteJournal(guide, guide.journal().filter(({ type }) => !['commit', 'run'].includes(type)))
  return { guide, kept, keptLearning, archived, input, previewToken }
}

test('a crash right after a nightly archive\'s canonical write refuses until a reconcile, and the next run recovers it', () => {
  const { guide, archived, input, previewToken } = interruptedArchive('archive-crash-cache')
  // The watermark lags memory, so the retry refuses and writes nothing until a locked command that
  // writes no memory, such as an export, reconciles it.
  const crashed = storeFiles(guide)
  assert.match(guide.dreamApply(input, { previewToken, expectFailure: true }).stderr, /watermark to match memory/)
  assert.deepEqual(storeFiles(guide), crashed)
  guide.exec({ command: 'export', args: ['--output', join(guide.guideRoot, '..', 'archive-crash-export.json')] })
  // A replay returns the interrupted run's report and writes nothing.
  const reconciled = storeFiles(guide)
  assert.equal(guide.dreamApply(input, { previewToken }).outcome, 'already-applied')
  assert.deepEqual(storeFiles(guide), reconciled)
  // The next run commits the archive, records the interrupted run, and rebuilds the cache.
  reviewPlanned(guide, guide.plan())
  assert.equal(guide.memory().revision, canonicalMemory(guide).revision)
  assert.ok(guide.journal().some(({ type, recovered }) => type === 'run' && recovered === true))
  assert.equal(guide.record(archived).status, 'archived')
  guide.validate()
  const deletion = guide.exec({ command: 'delete', args: ['--input', guide.inputFile({ schemaVersion: 1, targetId: archived })] }).result
  assert.equal(deletion.outcome, 'delete-preview')
})

test('dream apply refuses a discriminator, ID, or live source that is not a string, and writes nothing', () => {
  const { guide } = setup('non-string-discriminators')
  const [confirmed, other] = cleanupTexts.slice(0, 2).map((learning) => guide.learn(learning))
  guide.confirm(short(confirmed))
  guide.writeClaudeMd()
  const plan = guide.plan()
  const before = storeFiles(guide)
  for (const [name, actions] of [
    // An array action would skip the hold that a contradiction with confirmed guidance puts on both records.
    ['action', [
      { action: ['contradiction'], targetId: confirmed, conflictingId: other, reason: 'One keeps it, one removes it.' },
      { action: 'archive', targetId: other, duplicateOf: 'live:claude-md', reason: 'Global guidance says this.' },
    ]],
    ['kind', [{ action: 'flag', kind: ['conflict'], targetIds: [other], reason: 'Conflicts.' }]],
    ['source', [{ action: 'flag', kind: 'live-edit', targetIds: [other], source: ['claude-md'], reason: 'Global guidance should say this.' }]],
    ['targetId', [{ action: 'archive', targetId: [other], duplicateOf: 'live:claude-md', reason: 'Global guidance says this.' }]],
  ]) {
    const input = dreamInput(plan, actions)
    const preview = guide.dream({ subcommand: 'apply', args: ['--input', guide.inputFile(input)], expectFailure: true })
    assert.match(preview.stderr, /rejected/, name)
    assert.deepEqual(storeFiles(guide), before, name)
  }
})

// A guide whose one record a nightly run archived, with that archive's operation ID.
const nightlyArchive = (name) => {
  const { guide } = setup(name)
  const first = guide.learn(cleanupTexts[0])
  guide.writeClaudeMd()
  const input = dreamInput(guide.plan(), [{ action: 'archive', targetId: first, duplicateOf: 'live:claude-md', reason: 'Global guidance says this.' }])
  const [{ operationId }] = guide.dreamApply(input, { previewToken: guide.dreamApply(input).previewToken }).operations
  return { guide, first, operationId }
}

test('undo of a nightly archive refuses while an installed copy cannot read the restore', () => {
  const { guide, first, operationId } = nightlyArchive('archive-undo-reader')
  // A 6.15.0 copy reads memory version 2 but rejects the archived->active edge.
  const schemas = installCodexCopy({ guide, marketplace: 'filip-stack', version: '6.15.0', v2: true })
  writeFileSync(join(guide.home, '.codex', 'config.toml'), '[plugins."field-guide@filip-stack"]\nenabled = true\n')
  const before = storeFiles(guide)
  assert.match(guide.undo(operationId, { expectFailure: true }).stderr, /Codex .*older and cannot read a restored archive/)
  assert.deepEqual(storeFiles(guide), before)
  writeFileSync(join(schemas, 'dream-apply-v1.schema.json'), '{}\n')
  assert.equal(guide.undo(operationId).result.outcome, 'undone')
  assert.equal(guide.record(first).status, 'active')
})

test('undo-operation refuses a journaled operation whose action it does not know', () => {
  const { guide, first, operationId } = nightlyArchive('unknown-undo-action')
  rewriteJournal(guide, guide.journal().map((entry) => (entry.operationId === operationId && entry.type === 'pending' ? { ...entry, action: 'retire' } : entry)))
  const before = storeFiles(guide)
  assert.match(guide.undo(operationId, { expectFailure: true }).stderr, /unknown action/)
  assert.deepEqual(storeFiles(guide), before)
  assert.equal(guide.record(first).status, 'archived')
})

test('a proposal from a run that failed before it finished cannot be approved', { skip: process.getuid?.() === 0 && 'root ignores file permissions' }, () => {
  const { guide } = setup('failed-run-proposal')
  const [first, second] = cleanupTexts.slice(0, 2).map((learning) => guide.learn(learning))
  const unrelated = guide.learn('Name tests after the behavior they check.', { subjectKey: 'naming' })
  guide.confirm(short(first))
  guide.writeClaudeMd()
  const plan = guide.plan()
  const naming = subjectFor(plan, 'naming')
  const input = dreamInput(plan, [consolidation([first, second])])
  input.subjects.push({ subjectId: naming.subjectId, digest: naming.digest, actions: [{ action: 'archive', targetId: unrelated, duplicateOf: 'live:claude-md', reason: 'Global guidance says this.' }] })
  const preview = guide.dreamApply(input)
  // A preview prints no confirm prompt; the prompt its proposal would get approves nothing either.
  assert.equal(preview.proposals[0].confirmPrompt, undefined)
  const reference = `proposal:${short(preview.proposals[0].proposalId)}`
  const journalPath = join(guide.guideRoot, 'operations.jsonl')
  writeFileSync(journalPath, '')
  chmodSync(journalPath, 0o444)
  const before = storeFiles(guide)
  try {
    assert.match(guide.dreamApply(input, { previewToken: preview.previewToken, expectFailure: true }).stderr, /EACCES/)
    assert.deepEqual(storeFiles(guide), before, 'the failed run wrote nothing')
    assert.doesNotMatch(guide.confirm(reference).systemMessage ?? '', /approved/)
    assert.deepEqual(storeFiles(guide), before, 'the prompt approved nothing')
  } finally {
    chmodSync(journalPath, 0o644)
  }
})

test('the plan lists the other-scope subject with the same key as context, so a contradiction can name it', () => {
  const { guide } = setup('cross-scope-context')
  const sharedLearning = 'After a merge, keep the worktree.'
  const shared = guide.learn(sharedLearning, { scope: 'shared' })
  guide.confirm(short(shared))
  guide.writeClaudeMd()
  reviewPlanned(guide, guide.plan())
  assert.equal(guide.plan().subjects.length, 0, 'the reviewed shared subject is not due')

  const project = guide.learn('After a merge, remove the worktree.')
  const plan = guide.plan()
  const [projectSubject, sharedSubject] = [subjectFor(plan), subjectFor(plan, 'git-cleanup', 'shared')]
  assert.ok(projectSubject && !projectSubject.context)
  assert.equal(sharedSubject?.context, true, 'the counterpart comes as context')
  assert.equal(plan.skippedSubjects, 0)
  const input = {
    schemaVersion: 1,
    live: liveOf(plan),
    subjects: [projectSubject, sharedSubject].map(({ subjectId, digest }, index) => ({
      subjectId,
      digest,
      actions: index === 0 ? [{ action: 'contradiction', targetId: project, conflictingId: shared, reason: 'One keeps the worktree, one removes it.' }] : [],
    })),
  }
  const applied = guide.dreamApply(input, { previewToken: guide.dreamApply(input).previewToken })
  assert.deepEqual(applied.queued.map(({ kind }) => kind), ['contradiction'])
  assert.equal(guide.confirmed(sharedLearning), true)
})

test('the run-entry reader refuses report shapes that the writer never issues', () => {
  const { guide } = setup('run-entry-reader')
  const [first, second] = cleanupTexts.slice(0, 2).map((learning) => guide.learn(learning))
  guide.writeClaudeMd()
  const input = dreamInput(guide.plan(), [
    { action: 'archive', targetId: first, duplicateOf: 'live:claude-md', reason: 'Global guidance says this.' },
    { action: 'flag', kind: 'live-edit', targetIds: [second], source: 'claude-md', reason: 'Global guidance should say this.' },
  ])
  assertReportEditsUnreadable({ guide, input, edits: [
    ['an archive without targets', (report) => { report.operations[0].targetIds = [] }],
    ['an unknown live source', (report) => { report.flags[0].source = 'unknown-source' }],
    ['another undo window', (report) => { report.undoWindowDays = 30 }],
    ['a reason with URL user information', (report) => { report.flags[0].reason = 'See https://u@host/ for it.' }],
    ['a reason with a home path', (report) => { report.flags[0].reason = 'See /home/review-fixture-user/notes.' }],
  ] })
})

// Applies the input, then for each named edit of the stored run report checks that the plan
// reports the journal unreadable and apply refuses; the unedited journal replays the run.
const assertReportEditsUnreadable = ({ guide, input, edits }) => {
  const { previewToken } = guide.dreamApply(input)
  guide.dreamApply(input, { previewToken })
  const journal = guide.journal()
  for (const [name, edit] of edits) {
    rewriteJournal(guide, journal.map((entry) => {
      if (entry.type !== 'run') return entry
      const changed = structuredClone(entry)
      edit(changed.report)
      return changed
    }))
    assert.match(guide.plan().audit.stateErrors.join('\n'), /has an invalid report/, name)
    assert.match(guide.dreamApply(input, { previewToken, expectFailure: true }).stderr, /needs a readable journal/, name)
  }
  rewriteJournal(guide, journal)
  assert.equal(guide.dreamApply(input, { previewToken }).outcome, 'already-applied')
}

const appliedRun = (guide, input) => guide.dreamApply(input, { previewToken: guide.dreamApply(input).previewToken })

test('a confirmation that a reconcile voided still keeps nightly maintenance from archiving its record', () => {
  // released-reconcile: 6.15.0 does the reconcile, with revocation IDs of the ordinary shape.
  for (const lag of ['older-plugin', 'crash', 'released-reconcile']) {
    const { guide, kept, keptLearning } = interruptedArchive(`voided-${lag}`)
    if (lag === 'older-plugin') {
      // As if an older plugin had also captured the confirmed record after the last annotation-aware write.
      const path = join(guide.guideRoot, 'annotations-watermark.json')
      const watermark = JSON.parse(readFileSync(path, 'utf8'))
      const fingerprint = guide.record(kept).fingerprint
      writeFileSync(path, `${JSON.stringify({ ...watermark, fingerprints: watermark.fingerprints.filter((each) => each !== fingerprint) })}\n`)
    }
    // Any command that takes the memory lock reconciles the lag, which voids every confirmation.
    guide.exec({
      ...(lag === 'released-reconcile' ? { cli: releasedCli(release615Commit) } : {}),
      command: 'export',
      args: ['--output', join(guide.guideRoot, '..', `voided-${lag}.json`)],
    })
    assert.equal(guide.confirmed(keptLearning), false, 'the hook shows the voided confirmation no longer')
    const plan = guide.plan()
    assert.equal(subjectFor(plan, 'naming').records[0].confirmed, true, `${lag}: the plan still counts it`)
    const archive = dreamInput(plan, [{ action: 'archive', targetId: kept, duplicateOf: 'live:claude-md', reason: 'Global guidance says this.' }], 'naming')
    const applied = appliedRun(guide, archive)
    assert.deepEqual([applied.operations, applied.flags.map(({ kind }) => kind)], [[], ['confirmed-duplicate']], lag)
    // An approval cannot confirm a replacement again on a voided confirmation, so a merge is only flagged.
    const other = guide.learn('Name each test after the behavior it checks.', { subjectKey: 'naming' })
    const merge = dreamInput(guide.plan(), [{ action: 'consolidate', targetIds: [kept, other], replacement: { learning: 'Name tests after behavior.', confidence: 'high' }, reason: 'Same rule.' }], 'naming')
    const merged = appliedRun(guide, merge)
    assert.deepEqual([merged.operations, merged.proposals, merged.flags.map(({ kind }) => kind)], [[], [], ['confirmed-overlap']], lag)
    assert.equal(guide.record(kept).status, 'active')
    // 6.15.0 reads the reconcile's revocations.
    guide.exec({ cli: releasedCli(release615Commit), command: 'validate' })
  }
})

test('nightly maintenance never archives a record the user once confirmed, even after an unconfirm', () => {
  const { guide, kept, keptLearning } = interruptedArchive('voided-then-unconfirmed')
  guide.exec({ command: 'export', args: ['--output', join(guide.guideRoot, '..', 'voided-then-unconfirmed.json')] })
  guide.exec({ command: 'unconfirm', args: ['--id', short(kept)] })
  assert.equal(guide.confirmed(keptLearning), false)
  const plan = guide.plan()
  assert.equal(subjectFor(plan, 'naming').records[0].confirmed, true, 'the plan shows that the user once confirmed it')
  const archive = dreamInput(plan, [{ action: 'archive', targetId: kept, duplicateOf: 'live:claude-md', reason: 'Global guidance says this.' }], 'naming')
  const applied = appliedRun(guide, archive)
  assert.deepEqual([applied.operations, applied.flags.map(({ kind }) => kind)], [[], ['confirmed-duplicate']])
  assert.equal(guide.record(kept).status, 'active')
})

test('a merge whose replacement would hide confirmed shared guidance is flagged at night and refused by consolidate', () => {
  const { guide } = setup('hidden-shared')
  const sharedLearning = 'After a merge, remove its clean worktree and branch.'
  const shared = guide.learn(sharedLearning, { scope: 'shared', subjectKey: 'branch-hygiene' })
  guide.confirm(short(shared))
  const [first, second] = cleanupTexts.slice(0, 2).map((learning) => guide.learn(learning))
  const merge = { targetIds: [first, second], replacement: { learning: sharedLearning, confidence: 'high' } }
  const before = storeFiles(guide)
  assert.match(guide.consolidate(merge, { expectFailure: true }).stderr, /would hide confirmed shared guidance/)
  assert.deepEqual(storeFiles(guide), before)

  const applied = appliedRun(guide, dreamInput(guide.plan(), [consolidation([first, second])]))
  assert.deepEqual([applied.operations, applied.proposals, applied.flags.map(({ kind }) => kind)], [[], [], ['confirmed-overlap']])
  assert.equal(guide.confirmed(sharedLearning), true)

  // An approval given while the shared record was unconfirmed does not apply once it is confirmed.
  guide.exec({ command: 'unconfirm', args: ['--id', short(shared)] })
  guide.confirm(short(first))
  const reference = approvedProposal({ guide, targetIds: [first, second], learning: sharedLearning })
  guide.confirm(short(shared))
  assert.match(guide.exec({ command: 'consolidate', args: ['--approval', reference], expectFailure: true }).stderr, /would hide confirmed shared guidance/)
  assert.equal(guide.confirmed(sharedLearning), true)
})

// consolidate refuses to merge the targets, with an error that matches pattern, and writes nothing.
const assertConsolidateRefused = ({ guide, targetIds, pattern }) => {
  const before = storeFiles(guide)
  const replacement = { learning: 'After a merge, remove its clean worktree and branch.', confidence: 'high' }
  assert.match(guide.consolidate({ targetIds, replacement }, { expectFailure: true }).stderr, pattern)
  assert.deepEqual(storeFiles(guide), before)
}

test('a run refuses to store a subject key that the new-text guard refuses, and a merge that copies one is flagged', () => {
  const { guide } = setup('copied-subject-key')
  const subjectKey = `sk-${'x'.repeat(20)}`
  const [first, second, third] = cleanupTexts.map((learning) => guide.learn(learning, { subjectKey }))
  guide.writeClaudeMd()
  const before = storeFiles(guide)
  // The plan redacts the key, so the only project subject is the one to review.
  const onlySubject = (plan) => ({ ...plan, subjects: plan.subjects.map((subject) => ({ ...subject, subjectKey: 'git-cleanup' })) })
  // Before any confirmation, since nothing beside confirmed guidance is archived.
  const archive = dreamInput(onlySubject(guide.plan()), [{ action: 'archive', targetId: third, duplicateOf: 'live:claude-md', reason: 'Global guidance says this.' }])
  assert.match(guide.dreamApply(archive, { expectFailure: true }).stderr, /subjectKey contains a forbidden credential token/)
  assert.deepEqual(storeFiles(guide), before)
  guide.confirm(short(first))
  assertConsolidateRefused({ guide, targetIds: [first, second], pattern: /subjectKey contains a forbidden credential token/ })
  const merged = appliedRun(guide, dreamInput(onlySubject(guide.plan()), [consolidation([first, second])]))
  assert.deepEqual([merged.operations, merged.proposals, merged.flags.map(({ kind }) => kind)], [[], [], ['unsafe-overlap']])
  assert.deepEqual(guide.activeIds(), [first, second, third].sort())
})

test('a proposal lost before it was published makes its subject due, and a replay does not offer it', () => {
  const { guide } = setup('lost-proposal')
  const ids = cleanupTexts.slice(0, 2).map((learning) => guide.learn(learning))
  guide.confirm(short(ids[0]))
  const input = dreamInput(guide.plan(), [consolidation(ids)])
  assert.equal(appliedRun(guide, input).proposals.length, 1)
  // The crash: the run entry was written and proposals.json was not.
  rmSync(join(guide.guideRoot, 'proposals.json'))
  const files = storeFiles(guide)
  const replay = guide.dreamApply(input)
  assert.deepEqual([replay.outcome, replay.proposals], ['already-applied', []])
  assert.deepEqual(storeFiles(guide), files)

  const plan = guide.plan()
  assert.ok(subjectFor(plan), 'the subject is due again')
  const fresh = appliedRun(guide, dreamInput(plan, [consolidation(ids)]))
  assert.equal(fresh.outcome, 'applied')
  assert.match(guide.confirm(fresh.proposals[0].confirmPrompt.slice('confirm fg:'.length)).systemMessage, /approved/)
})

test('replaying a finished run writes nothing, whatever else the journal holds or how its keys are ordered', () => {
  const { guide } = setup('replay-final')
  const [first, second] = cleanupTexts.slice(0, 2).map((learning) => guide.learn(learning))
  guide.writeClaudeMd()
  const flagRun = dreamInput(guide.plan(), [{ action: 'flag', kind: 'conflict', targetIds: [first], reason: 'Conflicts.' }])
  const finished = appliedRun(guide, flagRun)
  const reordered = { subjects: flagRun.subjects.map(({ actions, digest, subjectId }) => ({ actions, digest, subjectId })), live: flagRun.live, schemaVersion: 1 }
  let files = storeFiles(guide)
  const replay = guide.dreamApply(reordered)
  assert.deepEqual([replay.outcome, replay.runId], ['already-applied', finished.runId])
  assert.deepEqual(storeFiles(guide), files)

  // Another run stopped after its memory write, before its commit and run entries.
  const interrupted = appliedRun(guide, dreamInput(guide.plan(), [{ action: 'archive', targetId: second, duplicateOf: 'live:claude-md', reason: 'Global guidance says this.' }]))
  const [{ operationId }] = interrupted.operations
  rewriteJournal(guide, guide.journal().filter((entry) => !(entry.type === 'commit' && entry.operationId === operationId) && !(entry.type === 'run' && entry.runId === interrupted.runId)))
  files = storeFiles(guide)
  assert.equal(guide.dreamApply(flagRun, { previewToken: 'unused' }).outcome, 'already-applied')
  assert.deepEqual(storeFiles(guide), files)
})

test('a context subject accepts only the counterpart of a due subject\'s contradiction', () => {
  const { guide } = setup('context-actions')
  const [first, second] = cleanupTexts.slice(0, 2).map((learning) => guide.learn(learning))
  guide.writeClaudeMd()
  reviewPlanned(guide, guide.plan())
  const shared = guide.learn('After a merge, keep the worktree.', { scope: 'shared' })
  const plan = guide.plan()
  assert.equal(subjectFor(plan).context, true)
  const withContext = (actions) => ({
    schemaVersion: 1,
    live: liveOf(plan),
    subjects: [subjectFor(plan), subjectFor(plan, 'git-cleanup', 'shared')].map(({ subjectId, digest }, index) => ({ subjectId, digest, actions: index === 0 ? actions : [] })),
  })
  const archive = { action: 'archive', targetId: first, duplicateOf: second, reason: 'Keep one copy.' }
  const before = storeFiles(guide)
  for (const input of [dreamInput(plan, [archive]), withContext([archive])]) {
    assert.match(guide.dreamApply(input, { expectFailure: true }).stderr, /is context for this run/)
    assert.deepEqual(storeFiles(guide), before)
  }
  const contradiction = withContext([{ action: 'contradiction', targetId: first, conflictingId: shared, reason: 'One keeps the worktree, one removes it.' }])
  assert.deepEqual(appliedRun(guide, contradiction).flags.map(({ kind }) => kind), ['conflict'])
  assert.equal(guide.record(first).status, 'active')
})

test('a due subject stays due when the input leaves out a subject that applies with it', () => {
  const { guide } = setup('missing-counterpart')
  guide.learn('After a merge, keep the worktree.', { scope: 'shared' })
  guide.writeClaudeMd()
  reviewPlanned(guide, guide.plan())
  guide.learn(cleanupTexts[0])
  // As when the packet budget left out the shared subject that comes as context.
  appliedRun(guide, dreamInput(guide.plan(), []))
  const project = subjectFor(guide.plan())
  assert.ok(project && !project.context, 'the project subject is still due')
})

test('the run-entry reader refuses a report whose proposals or operations do not match the run', () => {
  const { guide } = setup('run-report-match')
  const [first, second] = cleanupTexts.slice(0, 2).map((learning) => guide.learn(learning))
  const third = guide.learn('Name tests after the behavior they check.', { subjectKey: 'naming' })
  guide.confirm(short(first))
  guide.writeClaudeMd()
  const plan = guide.plan()
  const input = combinedInput(dreamInput(plan, [consolidation([first, second])]), archiveOf(plan, third, 'naming'))
  const [otherOperation, otherProposal] = ['operation', 'proposal'].map((kind) => `${kind}:v1:${'b'.repeat(64)}`)
  assertReportEditsUnreadable({ guide, input, edits: [
    ['a proposal that does not confirm its replacement', ({ proposals: [proposal] }) => { proposal.confirmsReplacement = false }],
    ['a proposal the run did not store', ({ proposals: [proposal] }) => Object.assign(proposal, { proposalId: otherProposal, confirmPrompt: `confirm fg:proposal:${'b'.repeat(12)}` })],
    ['another proposal expiry', ({ proposals: [proposal] }) => { proposal.expiresAt = '2030-01-01T00:00:00.000Z' }],
    ['an operation the run did not journal', ({ operations: [operation] }) => Object.assign(operation, { operationId: otherOperation, undo: `undo-operation --id ${otherOperation}` })],
    ['another undo deadline', ({ operations: [operation] }) => { operation.undoUntil = '2030-01-01T00:00:00.000Z' }],
  ] })
})

test('validate and undo-operation refuse a restore that no journaled undo of the archive made', () => {
  const { guide, first, operationId } = nightlyArchive('unlinked-restore')
  const consolidated = guide.consolidateApplied(cleanupTexts.slice(1).map((learning) => guide.learn(learning)))
  const memoryBefore = readFileSync(join(guide.guideRoot, 'memory.md'), 'utf8')
  const restore = (own) => editCanonicalMemory(guide, (memory) => {
    const record = memory.guidance.find(({ id }) => id === first)
    record.transitions.push({ from: 'archived', to: 'active', reason: 'Restored by hand.', source: 'undo-operation', at: new Date().toISOString(), ...own })
    record.status = 'active'
  })
  // The memory reader checks only the shape: both operation IDs are strings.
  restore({ operationId: [consolidated.operationId] })
  assert.match(guide.exec({ command: 'validate', expectFailure: true }).stderr, /archived->active requires undo-operation of a journaled archive/)
  writeFileSync(join(guide.guideRoot, 'memory.md'), memoryBefore)
  // The journal links a restore to its archive: an unrelated journaled operation does not.
  restore({ operationId: consolidated.operationId })
  assert.match(guide.exec({ command: 'validate', expectFailure: true }).stderr, /no journaled undo of archive operation/)
  const before = storeFiles(guide)
  assert.match(guide.undo(consolidated.operationId, { expectFailure: true }).stderr, /no journaled undo of archive operation/)
  assert.deepEqual(storeFiles(guide), before)
  writeFileSync(join(guide.guideRoot, 'memory.md'), memoryBefore)
  assert.equal(guide.undo(operationId).result.outcome, 'undone')
  guide.validate()
})

const archiveOf = (plan, targetId, subjectKey) => dreamInput(plan, [{ action: 'archive', targetId, duplicateOf: 'live:claude-md', reason: 'Global guidance says this.' }], subjectKey)

test('dream apply refuses and the plan reports a state error while annotations.json cannot establish confirmation history', () => {
  const { guide } = setup('annotation-history')
  const kept = guide.learn('Name tests after the behavior they check.', { subjectKey: 'naming' })
  guide.confirm(short(kept))
  guide.writeClaudeMd()
  assert.deepEqual(appliedRun(guide, archiveOf(guide.plan(), kept, 'naming')).flags.map(({ kind }) => kind), ['confirmed-duplicate'])
  const path = join(guide.guideRoot, 'annotations.json')
  const saved = readFileSync(path, 'utf8')
  for (const [name, change] of [['missing', () => rmSync(path)], ['emptied', () => writeFileSync(path, '{"schemaVersion":1,"records":{}}\n')]]) {
    change()
    const plan = guide.plan()
    assert.match(plan.audit.stateErrors.join('\n'), /annotations\.json/, name)
    const before = storeFiles(guide)
    assert.match(guide.dreamApply(archiveOf(plan, kept, 'naming'), { expectFailure: true }).stderr, /confirmation history/, name)
    assert.deepEqual(storeFiles(guide), before, name)
    writeFileSync(path, saved)
  }
  assert.equal(guide.record(kept).status, 'active')
})

test('a store that 6.15.0 built establishes its confirmation history', async () => {
  const { root, repoRoot, guide } = setup('released-history')
  const cli = releasedCli(release615Commit)
  const released = await import(cli)
  const confirm = (reference) => released.confirmFromPrompt({ guideRoot: guide.guideRoot, prompt: `confirm fg:${reference}`, mainThread: true, host: 'claude' })
  const [first, second] = cleanupTexts.slice(0, 2).map((learning) => guide.learn(learning, { cli }))
  // Its own subject, since nothing beside confirmed guidance is archived.
  const third = guide.learn('Name tests after the behavior they check.', { cli, subjectKey: 'naming' })
  confirm(short(first))
  const input = guide.inputFile({ schemaVersion: 1, targetIds: [first, second], replacement: { learning: 'After a merge, remove its clean worktree and branch.', confidence: 'high' }, reason: 'Same rule.', source: 'agent' })
  const { result: proposal } = guide.exec({ cli, command: 'consolidate', args: ['--input', input] })
  confirm(proposal.confirmPrompt.slice('confirm fg:'.length))
  guide.exec({ cli, command: 'consolidate', args: ['--approval', proposal.confirmPrompt.slice('confirm fg:'.length)] })
  // Shared guidance arrives by import, with and without its annotations file.
  const other = machine({ root, name: 'other', repoRoot })
  for (const [index, learning] of ['Keep each commit focused on one change.', 'Write commit subjects in the imperative.'].entries()) {
    other.learn(learning, { scope: 'shared', subjectKey: 'commits' })
    const [output, annotations] = ['guidance', 'annotations'].map((name) => join(root, `${name}-${index}.json`))
    other.exec({ command: 'export', args: ['--output', output, '--annotations', annotations] })
    guide.exec({ cli, command: 'import', args: ['--input', output, ...(index === 0 ? ['--annotations', annotations] : [])] })
  }
  guide.writeClaudeMd()
  const plan = guide.plan()
  assert.deepEqual(plan.audit.stateErrors, [])
  assert.equal(appliedRun(guide, archiveOf(plan, third, 'naming')).operations.length, 1)
})

test('a contradiction that memory records with confirmed guidance holds both records and is queued once', () => {
  const { guide } = setup('recorded-contradiction')
  const confirmedId = guide.learn(cleanupTexts[0])
  guide.confirm(short(confirmedId))
  // An explicit preference is active at once, even when it contradicts another record.
  const opposing = guide.learn('After a merge, keep the worktree for a day.', { relationship: { kind: 'contradicts', targetId: confirmedId } })
  assert.equal(guide.record(opposing).status, 'active')
  guide.writeClaudeMd()
  const plan = guide.plan()
  assert.deepEqual(subjectFor(plan).queuedContradictions, [{ targetId: opposing, conflictingId: confirmedId }])
  // Unrelated live guidance changes between the runs, so the second review is a new run.
  const changeLive = () => guide.writeClaudeMd('# Rules\n\nKeep the main branch green.\n')
  const before = storeFiles(guide)
  assert.match(guide.dreamApply(archiveOf(plan, opposing), { expectFailure: true }).stderr, /is kept because a contradiction/)
  assert.deepEqual(storeFiles(guide), before)
  const queued = appliedRun(guide, dreamInput(plan, [])).queued
  assert.deepEqual(queued.map(({ kind, targetId, conflictingId }) => [kind, targetId, conflictingId]), [['contradiction', opposing, confirmedId]])
  changeLive()
  const next = guide.plan()
  assert.ok(subjectFor(next), 'the subject stays due while the contradiction is open')
  assert.deepEqual(appliedRun(guide, dreamInput(next, [])).queued, [], 'an earlier report already queued it')
  assert.deepEqual(guide.activeIds(), [confirmedId, opposing].sort())
})

test('a merge that would copy unsafe subject metadata is flagged at night, refused by consolidate, and redacted in the plan', () => {
  const { guide } = setup('unsafe-linked-subjects')
  const token = `sk-${'x'.repeat(20)}`
  const [first, second] = cleanupTexts.slice(0, 2).map((learning) => guide.learn(learning, { linkedSubjects: [token] }))
  const plan = guide.plan()
  assert.ok(!plan.stdout.includes(token), 'the plan redacts the copied slug')
  assertConsolidateRefused({ guide, targetIds: [first, second], pattern: /linkedSubjects\[0\] contains a forbidden credential token/ })
  const applied = appliedRun(guide, dreamInput(plan, [consolidation([first, second])]))
  assert.deepEqual([applied.operations, applied.proposals, applied.flags.map(({ kind }) => kind)], [[], [], ['unsafe-overlap']])
  assert.deepEqual(guide.activeIds(), [first, second].sort())
})

test('a due subject listed without the subject that applies with it takes no archive or consolidation', () => {
  const { guide } = setup('omitted-counterpart')
  const shared = guide.learn('After a merge, keep the worktree.', { scope: 'shared' })
  guide.confirm(short(shared))
  guide.writeClaudeMd()
  reviewPlanned(guide, guide.plan())
  const [first, second] = cleanupTexts.slice(0, 2).map((learning) => guide.learn(learning))
  const plan = guide.plan()
  assert.equal(subjectFor(plan, 'git-cleanup', 'shared').context, true)
  const before = storeFiles(guide)
  for (const action of [{ action: 'archive', targetId: first, duplicateOf: 'live:claude-md', reason: 'Global guidance says this.' }, consolidation([first, second])]) {
    assert.match(guide.dreamApply(dreamInput(plan, [action]), { expectFailure: true }).stderr, /without the subject .* that applies with it/, action.action)
    assert.deepEqual(storeFiles(guide), before, action.action)
  }
  assert.ok(subjectFor(guide.plan()), 'the project subject is still due')
})

test('validate and undo-operation refuse a restore whose archive operation names another record', () => {
  const { guide, operationId } = nightlyArchive('restore-of-another-record')
  const { result: undone } = guide.undo(operationId)
  const other = guide.learn(cleanupTexts[1])
  guide.archive([other])
  // The other record borrows the real archive's operation and its undo.
  editCanonicalMemory(guide, (memory) => {
    const record = memory.guidance.find(({ id }) => id === other)
    record.transitions.at(-1).operationId = operationId
    record.transitions.push({ from: 'archived', to: 'active', reason: 'Restored by hand.', source: 'undo-operation', at: new Date().toISOString(), operationId: undone.operationId })
    record.status = 'active'
  })
  assert.match(guide.exec({ command: 'validate', expectFailure: true }).stderr, /no journaled undo of archive operation/)
  const before = storeFiles(guide)
  assert.match(guide.undo(operationId, { expectFailure: true }).stderr, /no journaled undo of archive operation/)
  assert.deepEqual(storeFiles(guide), before)
})

test('the run-entry reader refuses a report operation that does not match its journaled operation', () => {
  const { guide } = setup('run-report-operations')
  const [first, second, third] = cleanupTexts.map((learning) => guide.learn(learning))
  const other = guide.learn('Name tests after the behavior they check.')
  guide.writeClaudeMd()
  const input = dreamInput(guide.plan(), [consolidation([first, second]), { action: 'archive', targetId: third, duplicateOf: 'live:claude-md', reason: 'Global guidance says this.' }])
  assertReportEditsUnreadable({ guide, input, edits: [
    ['an archive that names another target', ({ operations: [, archive] }) => { archive.targetIds = [other] }],
    ['a consolidation that names other targets', ({ operations: [merge] }) => { merge.targetIds = [first, other].sort() }],
    ['a consolidation that names another replacement', ({ operations: [merge] }) => { merge.replacementId = other }],
  ] })
})

test('a merge of a confirmed record with one the user confirmed before is flagged, not proposed', () => {
  for (const revoke of ['reconcile', 'unconfirm']) {
    const { guide } = setup(`mixed-confirmation-${revoke}`)
    const [first, second] = cleanupTexts.slice(0, 2).map((learning) => guide.learn(learning))
    for (const id of [first, second]) guide.confirm(short(id))
    if (revoke === 'reconcile') {
      // A lagging watermark makes the next locked command void both confirmations; the user confirms one again.
      const path = join(guide.guideRoot, 'annotations-watermark.json')
      writeFileSync(path, `${JSON.stringify({ ...JSON.parse(readFileSync(path, 'utf8')), memoryRevision: 0 })}\n`)
      guide.exec({ command: 'export', args: ['--output', join(guide.guideRoot, '..', 'mixed.json')] })
      guide.confirm(short(first))
    } else {
      guide.exec({ command: 'unconfirm', args: ['--id', short(second)] })
    }
    const applied = appliedRun(guide, dreamInput(guide.plan(), [consolidation([first, second])]))
    assert.deepEqual([applied.operations, applied.proposals, applied.flags.map(({ kind }) => kind)], [[], [], ['confirmed-overlap']], revoke)
    assert.deepEqual(guide.activeIds(), [first, second].sort(), revoke)
  }
})

const withExamples = (targetIds, examples) => ({ ...consolidation(targetIds), replacement: { ...consolidation(targetIds).replacement, examples } })
const sortedExample = { code: 'git worktree remove ../done', kind: 'pattern', language: 'sh' }
const unsortedExample = { kind: 'pattern', language: 'sh', code: 'git worktree remove ../done' }

test('a proposal keeps its ID when the replacement examples list their keys in another order', () => {
  const { guide } = setup('example-key-order')
  const ids = cleanupTexts.slice(0, 2).map((learning) => guide.learn(learning))
  guide.confirm(short(ids[0]))
  const plan = guide.plan()
  const preview = guide.dreamApply(dreamInput(plan, [withExamples(ids, [unsortedExample])]))
  const applied = guide.dreamApply(dreamInput(plan, [withExamples(ids, [sortedExample])]), { previewToken: preview.previewToken })
  assert.equal(applied.proposals[0].proposalId, preview.proposals[0].proposalId)
  assert.match(guide.confirm(applied.proposals[0].confirmPrompt.slice('confirm fg:'.length)).systemMessage, /approved/)
})

test('a proposal that 6.15.0 stored with unsorted example keys still applies after approval', () => {
  const { guide } = setup('released-example-order')
  const cli = releasedCli(release615Commit)
  const ids = cleanupTexts.slice(0, 2).map((learning) => guide.learn(learning))
  guide.confirm(short(ids[0]))
  const { replacement } = withExamples(ids, [unsortedExample])
  const input = guide.inputFile({ schemaVersion: 1, targetIds: ids, replacement, reason: 'Same rule.', source: 'agent' })
  const reference = guide.exec({ cli, command: 'consolidate', args: ['--input', input] }).result.confirmPrompt.slice('confirm fg:'.length)
  assert.match(guide.confirm(reference).systemMessage, /approved/)
  assert.equal(guide.exec({ command: 'consolidate', args: ['--approval', reference] }).result.outcome, 'consolidated')
})

test('6.15.0 approves and applies a proposal this version stored with unsorted example keys', async () => {
  const { guide } = setup('stored-example-order')
  const cli = releasedCli(release615Commit)
  const released = await import(cli)
  const ids = cleanupTexts.slice(0, 2).map((learning) => guide.learn(learning))
  guide.confirm(short(ids[0]))
  const proposal = guide.consolidate({ targetIds: ids, replacement: withExamples(ids, [unsortedExample]).replacement }).result
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(guide.guideRoot, 'proposals.json'), 'utf8')).proposals[0].replacement.examples[0]), ['code', 'kind', 'language'])
  const reference = proposal.confirmPrompt.slice('confirm fg:'.length)
  assert.match(released.confirmFromPrompt({ guideRoot: guide.guideRoot, prompt: `confirm fg:${reference}`, mainThread: true, host: 'claude' }).systemMessage, /approved/)
  assert.equal(guide.exec({ cli, command: 'consolidate', args: ['--approval', reference] }).result.outcome, 'consolidated')
})

test('a run after a crashed nightly merge previews without writing and applies with its recovery', () => {
  const { guide } = setup('crashed-merge')
  const [first, second] = cleanupTexts.slice(0, 2).map((learning) => guide.learn(learning))
  guide.writeClaudeMd()
  const views = ['memory.md', 'memory.json', 'annotations-watermark.json'].map((name) => [name, readFileSync(join(guide.guideRoot, name))])
  appliedRun(guide, dreamInput(guide.plan(), [consolidation([first, second])]))
  // A crash after the annotations write and before the memory write: the pending entry and the
  // merge's annotations stay, and memory and the watermark are as before.
  for (const [name, content] of views) writeFileSync(join(guide.guideRoot, name), content)
  const crashed = guide.journal().slice(0, guide.journal().findIndex(({ type }) => type === 'pending') + 1)
  rewriteJournal(guide, crashed)
  const input = dreamInput(guide.plan(), [consolidation([first, second])])
  const before = storeFiles(guide)
  const [preview, again] = [guide.dreamApply(input), guide.dreamApply(input)]
  assert.equal(again.previewToken, preview.previewToken)
  assert.deepEqual(storeFiles(guide), before, 'a preview writes no recovery')
  assert.deepEqual(guide.dreamApply(input, { previewToken: preview.previewToken }).operations.map(({ action }) => action), ['consolidate'])
  assert.deepEqual(guide.journal().slice(crashed.length).map(({ type }) => type), ['abort', 'run-intent', 'pending', 'commit', 'run'])
  guide.validate()
})

test('dream apply refuses a live digest that is not a digest before it recovers anything', () => {
  const { guide, operationId } = nightlyArchive('live-digest-type')
  const second = guide.learn(cleanupTexts[1])
  // A crash before the archive's commit entry: the next locked writer would recover it.
  rewriteJournal(guide, guide.journal().filter((entry) => !(entry.type === 'commit' && entry.operationId === operationId)))
  const input = dreamInput(guide.plan(), [{ action: 'flag', kind: 'conflict', targetIds: [second], reason: 'Conflicts.' }])
  const before = storeFiles(guide)
  for (const live of [{ ...input.live, roles: null }, { ...input.live, 'claude-md': 42 }]) {
    assert.match(guide.dreamApply({ ...input, live }, { expectFailure: true }).stderr, /live digest/)
    assert.deepEqual(storeFiles(guide), before)
  }
})

test('a nightly run retires nothing beside confirmed guidance, so a lost journal cannot settle a queued contradiction', () => {
  for (const loss of ['removed', 'emptied']) {
    const { guide } = setup(`forgotten-contradiction-${loss}`)
    const [first, second, third] = cleanupTexts.map((learning) => guide.learn(learning))
    guide.confirm(short(first))
    const other = guide.learn('Name tests after the behavior they check.', { subjectKey: 'naming' })
    guide.writeClaudeMd()
    // The queued contradiction changes no record, so only the journal shows it.
    const contradiction = { action: 'contradiction', targetId: first, conflictingId: second, reason: 'One asks first, one does not.' }
    assert.equal(appliedRun(guide, dreamInput(guide.plan(), [contradiction])).queued.length, 1)
    const journal = join(guide.guideRoot, 'operations.jsonl')
    if (loss === 'removed') rmSync(journal)
    else writeFileSync(journal, '')
    const plan = guide.plan()
    const archived = appliedRun(guide, combinedInput(archiveOf(plan, second), archiveOf(plan, other, 'naming')))
    assert.deepEqual(archived.flags.map(({ kind, targetIds }) => [kind, targetIds]), [['confirmed-subject', [second]]], loss)
    // A subject without confirmed guidance still archives.
    assert.deepEqual(archived.operations.map(({ action, targetIds }) => [action, targetIds]), [['archive', [other]]], loss)
    const merge = { action: 'consolidate', targetIds: [second, third], replacement: { learning: 'After a merge, remove the worktree.', confidence: 'high' }, reason: 'Same rule.' }
    const merged = appliedRun(guide, dreamInput(guide.plan(), [merge]))
    assert.deepEqual([merged.operations, merged.proposals, merged.flags.map(({ kind }) => kind)], [[], [], ['confirmed-overlap']], loss)
    assert.deepEqual(guide.activeIds(), [first, second, third].sort(), loss)
  }
})

// 6.8.0, a release before annotations: it writes neither annotations.json nor the watermark.
const preAnnotationCommit = 'dd51bb955c4f748708961291cd26a2ab49673c77'

// As a crash right after the memory rename leaves it: the watermark names the revision before.
const lagWatermark = (guide) => {
  const path = join(guide.guideRoot, 'annotations-watermark.json')
  const mark = JSON.parse(readFileSync(path, 'utf8'))
  writeFileSync(path, JSON.stringify({ ...mark, memoryRevision: mark.memoryRevision - 1 }))
}

test('a reconcile creates no annotation entry for a record the watermark lists, so a lost annotations.json stays visible', () => {
  // The write between the loss and the lag starts a new annotations.json that lacks the confirmed record.
  for (const partial of ['none', 'capture', 'confirm']) {
    const { guide, root } = setup(`lost-annotations-${partial}`)
    const kept = guide.learn(cleanupTexts[0])
    guide.confirm(short(kept))
    const other = guide.learn('Name tests after the behavior they check.', { subjectKey: 'naming' })
    guide.writeClaudeMd()
    rmSync(join(guide.guideRoot, 'annotations.json'))
    if (partial === 'capture') guide.learn('Keep each commit to one change.', { subjectKey: 'commits' })
    if (partial === 'confirm') guide.confirm(short(other))
    lagWatermark(guide)
    // Any command that takes the memory lock reconciles the lag.
    guide.exec({ command: 'export', args: ['--output', join(root, 'export.json')] })
    guide.learn('Squash fixup commits before review.', { subjectKey: 'review' })
    const plan = guide.plan()
    assert.match(plan.audit.stateErrors.join('\n'), new RegExp(`annotations\\.json has no entry for ${short(kept)}`), partial)
    const before = storeFiles(guide)
    assert.match(guide.dreamApply(archiveOf(plan, kept), { expectFailure: true }).stderr, /confirmation history/, partial)
    assert.deepEqual(storeFiles(guide), before, partial)
    assert.equal(guide.record(kept).status, 'active', partial)
  }
})

test('a store that a release before annotations built gets its confirmation history from the next write', () => {
  const { guide } = setup('pre-annotation')
  const cli = releasedCli(preAnnotationCommit)
  rmSync(guide.guideRoot, { recursive: true })
  guide.exec({ cli, command: 'init' })
  const [first] = cleanupTexts.slice(0, 2).map((learning) => guide.learn(learning, { cli }))
  assert.deepEqual(['annotations.json', 'annotations-watermark.json'].map((name) => existsSync(join(guide.guideRoot, name))), [false, false])
  guide.learn('Name tests after the behavior they check.', { subjectKey: 'naming' })
  guide.writeClaudeMd()
  const plan = guide.plan()
  assert.deepEqual(plan.audit.stateErrors, [])
  assert.ok(guide.dreamApply(archiveOf(plan, first)).previewToken)
})

test('a reconcile writes an annotation entry for a record that an older copy added after the watermark', () => {
  const { guide, root } = setup('older-copy-record')
  const kept = guide.learn(cleanupTexts[0])
  guide.confirm(short(kept))
  const added = guide.learn('Name tests after the behavior they check.', { subjectKey: 'naming', cli: releasedCli(preAnnotationCommit) })
  guide.exec({ command: 'export', args: ['--output', join(root, 'export.json')] })
  const annotations = JSON.parse(readFileSync(join(guide.guideRoot, 'annotations.json'), 'utf8'))
  assert.ok(Object.hasOwn(annotations.records, guide.record(added).fingerprint))
  const plan = guide.plan()
  assert.deepEqual(plan.audit.stateErrors, [])
  assert.equal(subjectFor(plan).records.find(({ id }) => id === kept).confirmed, true)
})
