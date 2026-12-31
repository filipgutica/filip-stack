// The memories command on scratch guides, alone and between two machines on a dev hub.
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { confirmFromPrompt, rememberCheckout } from '../../plugins/field-guide/skills/field-guide/scripts/field-guide.mjs'
import { createGitRepo, fieldGuideScript } from './nightly-fixture.mjs'
import { cliAt } from './older-cli.mjs'
import { fieldGuideSkillRoot } from './plugin-paths.mjs'
import { scratchGuide } from './sync-fixture.mjs'

const hubScript = fileURLToPath(new URL('scripts/field-guide-hub.mjs', fieldGuideSkillRoot))
// The commit before a withdrawal's retirement ID could be found again.
const releaseBeforeRestore = 'ab726d54'

const guide = (t, options) => {
  const scratch = scratchGuide(t, options)
  // A delegate thread sees no confirmations, and the tests can run in one.
  const machine = { ...scratch, env: { ...scratch.env, T3CODE_THREAD_ID: undefined } }
  let turn = 0
  const run = (...args) => spawnSync(process.execPath, [fieldGuideScript, 'memories', ...args, '--guide-root', machine.guideRoot], { encoding: 'utf8', env: machine.env, cwd: machine.root })
  const list = () => {
    const result = run('list')
    assert.equal(result.status, 0, result.stderr)
    return JSON.parse(result.stdout).result
  }
  const input = ({ command, ...value }) => {
    const file = join(machine.root, 'input.json')
    writeFileSync(file, JSON.stringify({ schemaVersion: 1, ...value }))
    return machine.cli(command, '--input', file).result
  }
  return {
    ...machine,
    run,
    list,
    input,
    find: (id) => list().memories.find((memory) => memory.id === id),
    capture: ({ learning, active = true, scope = 'shared', ...rest }) => {
      turn += 1
      return input({
        command: 'submit', decision: 'capture', confidence: 'high', scope, subjectKey: 'code-style', learning, explicitPreference: active,
        evidence: { summary: 'The user stated a preference.', pointers: [{ kind: 'conversation', client: 'codex', threadId: 'thread-1', turnId: `turn-${turn}` }] },
        ...rest,
      }).targetId
    },
    write: (action, id) => {
      const result = run(action, id, '--revision', String(list().revision))
      assert.equal(result.stderr, '')
      return JSON.parse(result.stdout).result
    },
  }
}

const devHub = async (t) => {
  const child = spawn(process.execPath, [hubScript, 'serve', '--dev', '--machines', 'machine-a,machine-b'], { stdio: ['ignore', 'pipe', 'inherit'] })
  const lines = createInterface({ input: child.stdout })
  const [line] = await once(lines, 'line')
  const { url, stateDir } = JSON.parse(line)
  t.after(async () => {
    child.kill()
    await once(child, 'exit')
    rmSync(stateDir, { recursive: true, force: true })
  })
  return (machine, label, { projects } = {}) => {
    writeFileSync(join(machine.guideRoot, 'hub.json'), JSON.stringify({ url, ...(projects ? { projects } : {}) }))
    return () => {
      const result = spawnSync(process.execPath, [fieldGuideScript, 'sync', '--guide-root', machine.guideRoot], { encoding: 'utf8', env: { ...machine.env, FIELD_GUIDE_DEV_MACHINE: label } })
      assert.equal(result.status, 0, result.stderr)
    }
  }
}

const files = (directory) => Object.fromEntries(readdirSync(directory, { recursive: true }).sort()
  .filter((name) => statSync(join(directory, name)).isFile()).map((name) => [name, readFileSync(join(directory, name), 'utf8')]))
const validate = (machine) => machine.cli('validate')

test('memories list shows every record with what can be done, and writes nothing', (t) => {
  const machine = guide(t)
  const active = machine.capture({ learning: 'Prefer named constants.' })
  const candidate = machine.capture({ learning: 'Prefer short functions.', active: false, scope: 'project' })
  const before = files(machine.guideRoot)
  const { revision, memories } = machine.list()
  assert.equal(revision, 2)
  assert.deepEqual(memories.map(({ id, status, reach, actions }) => ({ id, status, reach, actions })), [
    { id: active, status: 'active', reach: 'local', actions: { remove: { returns: [] } } },
    { id: candidate, status: 'candidate', reach: 'local', actions: { promote: true, remove: { returns: [] } } },
  ])
  assert.equal(memories[1].project, 'filipgutica/filip-stack')
  assert.deepEqual(memories[0].evidence.map(({ summary, kind }) => ({ summary, kind })), [{ summary: 'The user stated a preference.', kind: 'conversation' }])
  assert.deepEqual([memories[0].learnedFrom, memories[0].shown], ['conversation', undefined])
  assert.deepEqual(files(machine.guideRoot), before)
})

test('memories list counts how often a hook showed a memory, from the hook log alone', (t) => {
  const machine = guide(t)
  const [shown, never] = ['Prefer named constants.', 'Prefer short functions.'].map((learning) => machine.capture({ learning }))
  mkdirSync(join(machine.guideRoot, 'hook-log'))
  const line = (at, ids) => `\n${JSON.stringify({ at, session: 'a'.repeat(64), event: 'UserPromptSubmit', ids })}`
  writeFileSync(join(machine.guideRoot, 'hook-log', '2026-10.jsonl'), line('2026-10-02T10:00:00.000Z', []) + line('2026-10-03T10:00:00.000Z', [shown]))
  writeFileSync(join(machine.guideRoot, 'hook-log', '2026-11.jsonl'), `${line('2026-11-01T10:00:00.000Z', [shown])}\n{"cut short`)
  assert.equal(machine.list().shownSince, '2026-10-02T10:00:00.000Z')
  assert.deepEqual([shown, never].map((id) => machine.find(id).shown), [{ times: 2, last: '2026-11-01T10:00:00.000Z' }, { times: 0 }])
})

test('promote never confirms, and a removed memory returns to its former status without its confirmation', (t) => {
  const machine = guide(t)
  const id = machine.capture({ learning: 'Prefer named constants.', active: false })
  assert.equal(machine.write('promote', id).status, 'active')
  assert.equal(machine.find(id).confirmed, false)
  assert.equal(machine.write('promote', id).reason, 'not-allowed')
  confirmFromPrompt({ guideRoot: machine.guideRoot, prompt: `confirm fg:${id}`, mainThread: true, host: 'claude' })
  assert.equal(machine.find(id).confirmed, true)
  assert.equal(machine.write('remove', id).status, 'withdrawn')
  assert.deepEqual(machine.find(id).actions, { undo: {} })
  assert.equal(machine.write('undo', id).status, 'active')
  assert.equal(machine.find(id).confirmed, false)
  validate(machine)

  const candidate = machine.capture({ learning: 'Prefer short functions.', active: false })
  machine.write('remove', candidate)
  assert.equal(machine.write('undo', candidate).status, 'candidate')
  // A second removal has its own retirement ID, so it is not acknowledged already.
  assert.equal(machine.write('remove', candidate).status, 'withdrawn')
  assert.equal(machine.write('undo', candidate).status, 'candidate')
  assert.deepEqual(machine.find(candidate).history.map(({ to }) => to), ['candidate', 'withdrawn', 'candidate', 'withdrawn', 'candidate'])
  validate(machine)
})

const twoGuides = async (t) => {
  const connect = await devHub(t)
  const [a, b] = [guide(t), guide(t)]
  return { a, b, syncA: connect(a, 'machine-a'), syncB: connect(b, 'machine-b') }
}

test('a removal and its undo reach another machine, and an undone candidate stays a candidate there', async (t) => {
  const { a, b, syncA, syncB } = await twoGuides(t)
  const active = a.capture({ learning: 'Prefer named constants.' })
  const candidate = a.capture({ learning: 'Prefer short functions.', active: false })
  assert.equal(b.capture({ learning: 'Prefer short functions.', active: false }), candidate)
  syncA()
  syncB()
  assert.deepEqual([b.find(active).status, b.find(active).learnedFrom, b.find(active).evidence], ['active', 'sync', []])
  assert.equal(a.find(active).reach, 'synced')

  a.write('remove', active)
  a.write('remove', candidate)
  syncA()
  syncB()
  assert.deepEqual([active, candidate].map((id) => b.find(id).status), ['withdrawn', 'withdrawn'])
  assert.deepEqual(b.find(active).actions, { blocked: 'removed-elsewhere' })
  assert.equal(b.write('undo', active).reason, 'not-allowed')

  a.write('undo', active)
  a.write('undo', candidate)
  syncA()
  syncB()
  syncA()
  for (const machine of [a, b]) {
    assert.deepEqual([active, candidate].map((id) => machine.find(id).status), ['active', 'candidate'])
    validate(machine)
  }
  a.write('promote', candidate)
  syncA()
  syncB()
  assert.equal(b.find(candidate).status, 'active')
})

test('an undo stays removed while another machine also removed the memory', async (t) => {
  const { a, b, syncA, syncB } = await twoGuides(t)
  const id = a.capture({ learning: 'Prefer named constants.' })
  syncA()
  syncB()
  a.write('remove', id)
  b.write('remove', id)
  syncA()
  syncB()
  syncA()
  assert.equal(a.write('undo', id).status, 'withdrawn')
  assert.deepEqual(a.find(id).actions, { blocked: 'removed-elsewhere' })
  assert.equal(b.find(id).status, 'withdrawn')
  syncA()
  syncB()
  assert.equal(b.write('undo', id).status, 'active')
  syncB()
  syncA()
  assert.equal(a.find(id).status, 'active')
  validate(a)
})

test('removing a replacement names the memory it brings back, and undo replaces that memory again', async (t) => {
  const { a, b, syncA, syncB } = await twoGuides(t)
  const older = a.capture({ learning: 'Indent with tabs.' })
  const newer = a.capture({ learning: 'Indent with spaces.', active: false, relationship: { kind: 'contradicts', targetId: older } })
  a.input({ command: 'transition', action: 'supersede', targetId: older, replacementId: newer, confirmed: true, reason: 'The user corrected it.', source: 'user' })
  assert.deepEqual(a.find(older).actions, { blocked: 'replaced' })
  assert.deepEqual(a.find(newer).actions, { remove: { returns: [older] } })
  const statuses = (machine) => [older, newer].map((id) => machine.find(id)?.status)
  syncA()
  a.write('remove', newer)
  syncA()
  syncB()
  assert.deepEqual(statuses(a), ['active', 'withdrawn'])
  assert.deepEqual(statuses(b), ['active', undefined])
  a.write('undo', newer)
  syncA()
  syncB()
  assert.deepEqual(statuses(a), ['superseded', 'active'])
  assert.deepEqual(statuses(b), ['withdrawn', 'active'])
  assert.equal(a.write('remove', newer).status, 'withdrawn')
  assert.deepEqual(statuses(a), ['active', 'withdrawn'])
  validate(a)
  validate(b)
})

// "Indent with spaces." replaced "Indent with tabs." on this machine.
const replacementOn = (machine, scope = 'shared') => {
  const older = machine.capture({ learning: 'Indent with tabs.', scope })
  const newer = machine.capture({ learning: 'Indent with spaces.', scope, active: false, relationship: { kind: 'contradicts', targetId: older } })
  machine.input({ command: 'transition', action: 'supersede', targetId: older, replacementId: newer, confirmed: true, reason: 'The user corrected it.', source: 'user' })
  return { older, newer, statuses: (each) => [older, newer].map((id) => each.find(id).status) }
}
// Syncs in turn until every machine has seen every change, then requires that one more round changes no memory.
const settle = ({ a, b, syncA, syncB }) => {
  const round = () => { syncA(); syncB() }
  round()
  round()
  round()
  const memories = () => [a, b].map((machine) => readFileSync(join(machine.guideRoot, 'memory.md'), 'utf8'))
  const before = memories()
  round()
  assert.deepEqual(memories(), before)
  validate(a)
  validate(b)
}

test('on one machine a replacement that returns replaces the older memory again, in either order of undo', (t) => {
  for (const [undoFirst, scope] of [['older', 'shared'], ['newer', 'shared'], ['older', 'project'], ['newer', 'project']]) {
    const machine = guide(t)
    const { older, newer, statuses } = replacementOn(machine, scope)
    machine.write('remove', newer)
    machine.write('remove', older)
    assert.deepEqual(statuses(machine), ['withdrawn', 'withdrawn'])
    const order = undoFirst === 'older' ? [older, newer] : [newer, older]
    order.forEach((id) => machine.write('undo', id))
    assert.deepEqual(statuses(machine), ['superseded', 'active'], `${scope} ${undoFirst}`)
    validate(machine)
    assert.deepEqual(machine.find(newer).actions, { remove: { returns: [older] } })
    machine.write('remove', newer)
    assert.deepEqual(statuses(machine), ['active', 'withdrawn'], `${scope} ${undoFirst}`)
    validate(machine)
  }
})

// Removing the replacement again still brings the older memory back everywhere.
const requireOlderReturns = ({ newer, statuses, ...machines }) => {
  machines.a.write('remove', newer)
  settle(machines)
  assert.deepEqual([machines.a, machines.b].map(statuses), [['active', 'withdrawn'], ['active', 'withdrawn']])
}

test('a replacement that two machines removed replaces the older memory again when sync restores it', async (t) => {
  const machines = await twoGuides(t)
  const { a, b } = machines
  const { newer, statuses } = replacementOn(a)
  settle(machines)
  // B has never seen the older memory, because a replaced memory does not sync.
  a.write('remove', newer)
  b.write('remove', newer)
  settle(machines)
  assert.deepEqual(statuses(a), ['active', 'withdrawn'])
  assert.equal(a.write('undo', newer).status, 'withdrawn')
  settle(machines)
  assert.equal(b.write('undo', newer).status, 'active')
  settle(machines)
  assert.deepEqual([a, b].map(statuses), [['superseded', 'active'], ['withdrawn', 'active']])
  requireOlderReturns({ ...machines, newer, statuses })
})

test('an older memory that another machine removed stays replaced after both removals are undone', async (t) => {
  const machines = await twoGuides(t)
  const { a, b } = machines
  const older = a.capture({ learning: 'Indent with tabs.' })
  settle(machines)
  b.write('remove', older)
  const { newer, statuses } = replacementOn(a)
  settle(machines)
  a.write('remove', newer)
  settle(machines)
  assert.deepEqual(statuses(a), ['withdrawn', 'withdrawn'])
  a.write('undo', newer)
  settle(machines)
  b.write('undo', older)
  settle(machines)
  assert.deepEqual([a, b].map(statuses), [['withdrawn', 'active'], ['withdrawn', 'active']])
  requireOlderReturns({ ...machines, newer, statuses })
})

test('a sync adds nothing to a guide whose replaced memory was archived', async (t) => {
  const machines = await twoGuides(t)
  const { a, syncA } = machines
  const { older, statuses } = replacementOn(a)
  settle(machines)
  const archive = { command: 'maintain', action: 'archive', targetIds: [older], reason: 'No longer used.' }
  a.input({ ...archive, apply: true, previewToken: a.input(archive).previewToken })
  const before = readFileSync(join(a.guideRoot, 'memory.md'), 'utf8')
  syncA()
  assert.equal(readFileSync(join(a.guideRoot, 'memory.md'), 'utf8'), before)
  assert.deepEqual(statuses(a), ['archived', 'active'])
})

const twoProjectGuides = async (t) => {
  const connect = await devHub(t)
  const checkout = (root) => createGitRepo(join(root, 'app'))
  const [a, b] = [guide(t, { checkout }), guide(t, { checkout })]
  for (const machine of [a, b]) rememberCheckout({ repoRoot: machine.repoRoot, guideRoot: machine.guideRoot })
  return { a, b, syncA: connect(a, 'machine-a', { projects: true }), syncB: connect(b, 'machine-b', { projects: true }) }
}

test('a merge names only the memories that its undo brings back', async (t) => {
  const machines = await twoProjectGuides(t)
  const { a, b } = machines
  const originals = ['Keep tests small.', 'Keep each test focused.'].map((learning) => a.capture({ learning, scope: 'project' }))
  settle(machines)
  const merge = { command: 'consolidate', targetIds: originals, replacement: { learning: 'Keep tests small and focused.', confidence: 'high' }, reason: 'Same rule.', source: 'user' }
  a.input({ ...merge, apply: true, previewToken: a.input(merge).previewToken })
  b.write('remove', originals[0])
  settle(machines)
  const merged = a.list().memories.find(({ learning }) => learning === 'Keep tests small and focused.')
  assert.deepEqual(merged.actions.remove.returns, [originals[1]])
  assert.equal(a.write('remove', merged.id).status, 'withdrawn')
  assert.deepEqual(originals.map((id) => a.find(id).status), ['withdrawn', 'active'])
  assert.deepEqual(a.find(originals[0]).actions, { blocked: 'removed-elsewhere' })
  assert.deepEqual(a.find(merged.id).actions, { blocked: 'merge-undone' })
})

test('an undone archive that another machine still removes is blocked by that removal, not by a merge', async (t) => {
  const machines = await twoGuides(t)
  const { a, b } = machines
  const id = a.capture({ learning: 'Prefer named constants.' })
  settle(machines)
  const archive = { command: 'maintain', action: 'archive', targetIds: [id], reason: 'No longer used.' }
  a.input({ ...archive, apply: true, previewToken: a.input(archive).previewToken })
  b.write('remove', id)
  settle(machines)
  assert.equal(a.write('undo', id).status, 'withdrawn')
  assert.deepEqual(a.find(id).actions, { blocked: 'removed-elsewhere' })
})

test('two projects with one name are told apart without a path', (t) => {
  const localRepo = (path) => {
    mkdirSync(path, { recursive: true })
    spawnSync('git', ['init', '-q', path])
    return path
  }
  const machine = guide(t, { checkout: (root) => localRepo(join(root, 'first', 'notes')) })
  const ids = [machine.capture({ learning: 'Keep notes short.', scope: 'project' })]
  assert.equal(machine.find(ids[0]).project, 'notes')
  const other = localRepo(join(machine.root, 'second', 'notes'))
  const inOther = (...args) => {
    const result = spawnSync(process.execPath, [fieldGuideScript, ...args, '--repo-root', other, '--guide-root', machine.guideRoot], { encoding: 'utf8', env: machine.env })
    assert.equal(result.status, 0, result.stderr)
    return JSON.parse(result.stdout).result
  }
  inOther('init')
  ids.push(inOther('submit', '--input-json', JSON.stringify({
    schemaVersion: 1, decision: 'capture', confidence: 'high', scope: 'project', subjectKey: 'code-style', learning: 'Date each note.', explicitPreference: true,
    evidence: { summary: 'The user stated a preference.', pointers: [{ kind: 'manual', sourceLabel: 'Test' }] },
  })).targetId)
  const labels = ids.map((id) => machine.find(id).project)
  assert.equal(new Set(labels).size, 2)
  for (const label of labels) assert.match(label, /^notes \([0-9a-f]{6}\)$/u)
  assert.equal(JSON.stringify(machine.list()).includes(machine.root), false)
})

test('project memories change without a checkout, and reach other machines once one is used', async (t) => {
  const { a, b, syncA, syncB } = await twoProjectGuides(t)
  const id = a.capture({ learning: 'Keep fixtures small.', scope: 'project' })
  syncA()
  syncB()
  assert.deepEqual([b.find(id).status, a.find(id).reach, a.find(id).project], ['active', 'synced', 'example/app'])
  const moved = readdirSync(join(a.guideRoot, 'sync-checkouts')).map((name) => join(a.guideRoot, 'sync-checkouts', name))
  moved.forEach((path) => rmSync(path))
  assert.equal(a.find(id).reach, 'waiting')
  a.write('remove', id)
  syncA()
  syncB()
  assert.equal(b.find(id).status, 'active')
  rememberCheckout({ repoRoot: a.repoRoot, guideRoot: a.guideRoot })
  syncA()
  syncB()
  assert.equal(b.find(id).status, 'withdrawn')
  a.write('undo', id)
  syncA()
  syncB()
  assert.deepEqual([a, b].map((machine) => machine.find(id).status), ['active', 'active'])
  validate(a)
  validate(b)
})

test('a repository without a remote shows only its folder name', (t) => {
  const machine = guide(t, { checkout: (root) => {
    const repoRoot = createGitRepo(join(root, 'notes'))
    spawnSync('git', ['-C', repoRoot, 'remote', 'remove', 'origin'])
    return repoRoot
  } })
  const id = machine.capture({ learning: 'Keep notes short.', scope: 'project' })
  rmSync(machine.repoRoot, { recursive: true })
  const memory = machine.find(id)
  assert.deepEqual([memory.project, memory.reach], ['notes', 'local'])
  assert.equal(JSON.stringify(machine.list()).includes(machine.root), false)
  assert.equal(machine.write('remove', id).status, 'withdrawn')
  assert.equal(machine.write('undo', id).status, 'active')
})

test('a merged memory is removed by undoing its merge, which cannot be undone', (t) => {
  const machine = guide(t)
  const originals = ['Keep tests small.', 'Keep each test focused.'].map((learning) => machine.capture({ learning, scope: 'project' }))
  const merge = { command: 'consolidate', targetIds: originals, replacement: { learning: 'Keep tests small and focused.', confidence: 'high' }, reason: 'Same rule.', source: 'user' }
  const { previewToken } = machine.input(merge)
  machine.input({ ...merge, apply: true, previewToken })
  const merged = machine.list().memories.find(({ learning }) => learning === 'Keep tests small and focused.')
  assert.deepEqual(merged.actions.remove.returns.sort(), [...originals].sort())
  assert.match(merged.actions.remove.merge, /^operation:v1:/u)
  assert.equal(machine.write('remove', merged.id).status, 'withdrawn')
  assert.deepEqual(originals.map((id) => machine.find(id).status), ['active', 'active'])
  assert.deepEqual(machine.find(merged.id).actions, { blocked: 'merge-undone' })
  validate(machine)
})

test('a merge that is no longer journaled here offers no removal', (t) => {
  const machine = guide(t)
  const originals = ['Keep tests small.', 'Keep each test focused.'].map((learning) => machine.capture({ learning, scope: 'project' }))
  const merge = { command: 'consolidate', targetIds: originals, replacement: { learning: 'Keep tests small and focused.', confidence: 'high' }, reason: 'Same rule.', source: 'user' }
  machine.input({ ...merge, apply: true, previewToken: machine.input(merge).previewToken })
  rmSync(join(machine.guideRoot, 'operations.jsonl'))
  const merged = machine.list().memories.find(({ status }) => status === 'active')
  assert.deepEqual(merged.actions, { blocked: 'merge-final' })
  assert.equal(machine.write('remove', merged.id).reason, 'not-allowed')
})

test('a journaled archive can be undone, and a final one says so', (t) => {
  const machine = guide(t)
  const archive = (id) => {
    const input = { command: 'maintain', action: 'archive', targetIds: [id], reason: 'No longer used.' }
    machine.input({ ...input, apply: true, previewToken: machine.input(input).previewToken })
  }
  const active = machine.capture({ learning: 'Prefer named constants.' })
  const candidate = machine.capture({ learning: 'Prefer short functions.', active: false })
  archive(active)
  archive(candidate)
  assert.deepEqual(machine.find(candidate).actions, { blocked: 'archive-final' })
  assert.match(machine.find(active).actions.undo.operation, /^operation:v1:/u)
  assert.equal(machine.write('undo', active).status, 'active')
  validate(machine)
})

test('a memory that an earlier version withdrew has no undo, because its retirement ID is unknown', (t) => {
  const machine = guide(t)
  const id = machine.capture({ learning: 'Prefer named constants.' })
  const file = join(machine.root, 'withdraw.json')
  writeFileSync(file, JSON.stringify({ schemaVersion: 1, action: 'withdraw', targetId: id, reason: 'Not needed.', source: 'user' }))
  const older = spawnSync(process.execPath, [cliAt(releaseBeforeRestore), 'transition', '--input', file, '--repo-root', machine.repoRoot, '--guide-root', machine.guideRoot], { encoding: 'utf8', env: machine.env })
  assert.equal(older.status, 0, older.stderr)
  assert.deepEqual(machine.find(id).actions, { blocked: 'earlier-version' })
})

test('writes are refused on a stale revision, while another writer holds the lock, and beside an older plugin copy', (t) => {
  const machine = guide(t)
  const id = machine.capture({ learning: 'Prefer named constants.' })
  const before = files(machine.guideRoot)
  const refusal = (...args) => {
    const result = machine.run(...args)
    assert.equal(result.status, 1)
    return JSON.parse(result.stdout).result
  }
  assert.deepEqual(refusal('remove', id, '--revision', '0'), { outcome: 'refused', reason: 'stale-revision' })
  assert.deepEqual(refusal('remove', `guidance:v1:${'0'.repeat(64)}`, '--revision', '1'), { outcome: 'refused', reason: 'not-allowed' })

  const lock = join(machine.guideRoot, 'memory.lock')
  writeFileSync(lock, 'another writer')
  assert.deepEqual(refusal('remove', id, '--revision', '1'), { outcome: 'refused', reason: 'busy' })
  rmSync(lock)

  const plugins = join(machine.root, '.claude', 'plugins')
  mkdirSync(join(plugins, 'older'), { recursive: true })
  writeFileSync(join(plugins, 'installed_plugins.json'), JSON.stringify({ plugins: { 'field-guide@example': [{ installPath: join(plugins, 'older') }] } }))
  assert.deepEqual(refusal('remove', id, '--revision', '1'), { outcome: 'refused', reason: 'older-plugin' })
  for (const args of [['remove', '--revision', '1'], ['remove', '--help', '--revision', '1'], ['remove', id], ['remove', id, '--revision', 'x'], ['remove', id.slice(0, 24), '--revision', '1'], ['delete', id, '--revision', '1'], ['list', '--revision', '1']]) {
    const result = machine.run(...args)
    assert.equal(result.status, 1, args.join(' '))
    assert.equal(result.stdout, '', args.join(' '))
  }
  assert.deepEqual(files(machine.guideRoot), before)
})
