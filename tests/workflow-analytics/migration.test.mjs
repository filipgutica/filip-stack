import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { dateBefore, localDate } from '../../plugins/workflow-analytics/scripts/dream-calendar.mjs'
import { analyticsSchema, parityLines, storeIngest } from '../../plugins/workflow-analytics/scripts/hub-analytics.mjs'
import { claude, runCli, startEndpoint, writeClaudeSession, writeConfig } from '../field-guide/nightly-fixture.mjs'
import { releaseBeforeDelegation, scriptAt } from '../field-guide/older-cli.mjs'
import { date, measuringFieldGuide, night, plugin, reviewRoundOn, scratch, scratchWithFieldGuide, session } from './client-fixture.mjs'
import { writeLegacyGuide } from './legacy-fixture.mjs'
import privateStrings from './private-strings.json' with { type: 'json' }

const today = localDate(Date.now())
const [invalid, first, skipped, last] = [4, 3, 2, 1].map((days) => dateBefore({ date: today, days }))
const nightOf = (date) => dateBefore({ date, days: -1 })
const imported = (date) => [{ date, reason: 'wire row delegate fails at provider' }]
const hubScript = fileURLToPath(new URL('scripts/workflow-analytics-hub.mjs', plugin))

const migrated = async (t) => {
  const client = scratch(t)
  const { machine, root, cli } = client
  const { sources } = writeLegacyGuide({ machine, since: invalid, dates: [first, last], invalid })
  writeClaudeSession({ machine, id: 'synthetic-backfill', cwd: machine.personal, rows: [claude.user({ text: 'Backfill the skipped day.', at: `${skipped}T10:00:00.000Z` })] })
  const setup = await cli('setup', '--hub', 'https://hub.example.ts.net', '--sources-from-field-guide', machine.guideRoot, '--no-enable')
  assert.deepEqual([setup.sources, setup.since], [sources, invalid])
  return { ...client, imported: await cli('import-field-guide', '--guide-root', machine.guideRoot) }
}

const bodies = (root) => {
  const db = new DatabaseSync(join(root, 'ledger.db'), { readOnly: true })
  try {
    return Object.fromEntries(db.prepare('SELECT date, owner, body FROM days ORDER BY date').all().map(({ date, owner, body }) => [date, { owner, body }]))
  } finally {
    db.close()
  }
}

test('import-field-guide migrates measured days through an allowlist and carries sources without deny terms', async (t) => {
  const { root, cli, imported } = await migrated(t)
  assert.deepEqual(imported.migrated, [first, last])
  assert.deepEqual(imported.skipped.map(({ date }) => date), [invalid])
  assert.match(imported.skipped[0].reason, /delegate fails at provider/u)
  const day = await cli('print', '--night', nightOf(last))
  assert.deepEqual(day.rows.map(({ kind }) => kind), ['day', 'session', 'review-round', 'delegate', 'follow-up', 'delegate-cancel', 'other-send', 'escaped-fixes'])
  assert.equal(day.rows[0].collectorRelease, 'unknown')
  assert.equal(day.rows.find(({ kind }) => kind === 'review-round').reviewKind, 'review-loop')
  assert.deepEqual(day.rows.at(-1), { kind: 'escaped-fixes', date: last, week: '2026-W48', fixes: 1, reviewed: 2, pending: 0 })
  assert.equal((await cli('print', '--night', nightOf(first))).rows[0].eligiblePrompts, 2)
  await cli('outbox')
  // The raw pull request lives only in the reviewed-PR store, which never leaves the machine.
  const pr = `${privateStrings[2]}#5`
  const db = new DatabaseSync(join(root, 'ledger.db'), { readOnly: true })
  const reviewed = db.prepare('SELECT date, pr FROM reviewed_prs ORDER BY date').all().map((row) => [row.date, row.pr])
  const otherTables = JSON.stringify([db.prepare('SELECT * FROM days').all(), db.prepare('SELECT * FROM client_state').all()])
  db.close()
  assert.deepEqual(reviewed, [[invalid, pr], [first, pr], [last, pr]])
  const stored = [Buffer.from(otherTables), readFileSync(join(root, 'config.json')), ...readdirSync(join(root, 'outbox')).map((name) => readFileSync(join(root, 'outbox', name)))]
  for (const value of privateStrings) assert.ok(stored.every((bytes) => !bytes.includes(value)), `a private value reached the client: ${value.slice(0, 12)}`)
  const ledger = readFileSync(join(root, 'ledger.db'))
  for (const value of privateStrings.filter((value) => value !== privateStrings[2])) assert.ok(!ledger.includes(value), `a private value reached the ledger: ${value.slice(0, 12)}`)
})

test('the reviewed-PR seed runs once, at the import or the first collect, and keeps a date the collector stored', async (t) => {
  const { root, cli } = await migrated(t)
  const pr = `${privateStrings[2]}#5`
  const db = new DatabaseSync(join(root, 'ledger.db'))
  t.after(() => db.close())
  const stored = () => db.prepare('SELECT date, pr FROM reviewed_prs ORDER BY date, pr').all().map((row) => [row.date, row.pr])
  db.prepare('DELETE FROM reviewed_prs WHERE date = ?').run(first)
  await cli('import-field-guide')
  assert.deepEqual(stored(), [[invalid, pr], [last, pr]])
  // A client that imported before the store existed seeds at its next collect.
  db.exec("DELETE FROM reviewed_prs; DELETE FROM client_state WHERE name = 'reviewedPrsSeeded'")
  db.prepare('INSERT INTO reviewed_prs (date, pr) VALUES (?, ?)').run(last, 'example/native#1')
  await cli('collect', '--if-due', '--night', nightOf(last))
  // The same run then measures the date the import skipped, which keeps its seeded rows.
  assert.deepEqual(stored(), [[invalid, pr], [first, pr], [last, 'example/native#1']])
  assert.equal(db.prepare('SELECT owner FROM days WHERE date = ?').get(invalid).owner, 'native')
})

test('the reviewed-PR seed waits while Field Guide\'s ledger is missing', async (t) => {
  const { machine, root, cli } = await migrated(t)
  const db = new DatabaseSync(join(root, 'ledger.db'))
  t.after(() => db.close())
  const ledger = join(machine.guideRoot, 'dream/ledger.jsonl')
  db.exec("DELETE FROM reviewed_prs; DELETE FROM client_state WHERE name = 'reviewedPrsSeeded'")
  renameSync(ledger, `${ledger}.moved`)
  await cli('import-field-guide')
  assert.equal(db.prepare("SELECT value FROM client_state WHERE name = 'reviewedPrsSeeded'").get(), undefined)
  renameSync(`${ledger}.moved`, ledger)
  await cli('import-field-guide')
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM reviewed_prs').get().n, 3)
})

test('import takes each date\'s escaped fixes from its metrics row, and the latest older row from review-value.json', async (t) => {
  const { machine, cli } = scratch(t)
  writeLegacyGuide({ machine, since: invalid, dates: [first, last], invalid })
  const metrics = join(machine.guideRoot, 'dream/metrics.jsonl')
  const [row] = readFileSync(metrics, 'utf8').trim().split('\n').map((line) => JSON.parse(line)).filter(({ date }) => date === first).slice(-1)
  appendFileSync(metrics, `${JSON.stringify({ ...row, escaped: { status: 'measured', weeks: [{ week: '2026-W49', reviewedPrs: 3, escapedFixes: 1, pending: 2 }] } })}\n`)
  await cli('setup', '--sources-from-field-guide', machine.guideRoot, '--no-enable')
  await cli('import-field-guide', '--guide-root', machine.guideRoot)
  const escaped = async (date) => (await cli('print', '--night', nightOf(date))).rows.filter(({ kind }) => kind === 'escaped-fixes')
  assert.deepEqual(await escaped(first), [{ kind: 'escaped-fixes', date: first, week: '2026-W49', fixes: 1, reviewed: 3, pending: 2 }])
  assert.deepEqual(await escaped(last), [{ kind: 'escaped-fixes', date: last, week: '2026-W48', fixes: 1, reviewed: 2, pending: 0 }])
})

// From the cutover release on, Field Guide's nightly rows carry no workflow counts (no `delegation`).
const guidanceOnly = ({ delegation, escaped, sol_loop_runs, ...row }) => row
const metricsOf = (machine) => join(machine.guideRoot, 'dream/metrics.jsonl')
const lastMetric = (machine, on) => readFileSync(metricsOf(machine), 'utf8').trim().split('\n').map((line) => JSON.parse(line)).filter(({ date }) => date === on).at(-1)

test('import leaves a date Field Guide measured without workflow counts to native collection', async (t) => {
  const { machine, root, cli } = scratch(t)
  writeLegacyGuide({ machine, since: invalid, dates: [first, last], invalid })
  writeClaudeSession({ machine, id: 'synthetic-backfill', cwd: machine.personal, rows: [claude.user({ text: 'Collect the guidance-only day.', at: `${skipped}T10:00:00.000Z` })] })
  appendFileSync(metricsOf(machine), `${JSON.stringify({ ...guidanceOnly(lastMetric(machine, last)), date: skipped, night: nightOf(skipped) })}\n`)
  await cli('setup', '--sources-from-field-guide', machine.guideRoot, '--no-enable')
  assert.deepEqual((await cli('import-field-guide', '--guide-root', machine.guideRoot)).migrated, [first, last])
  assert.deepEqual((await cli('backfill')).collected, [invalid, skipped])
  assert.equal(bodies(root)[skipped].owner, 'native')
})

test('import and parity keep a date v6.56.1 measured, before nightly rows carried delegation', async (t) => {
  const { machine, cli, run } = scratch(t)
  writeConfig({ machine, extra: { since: date, reportHour: 0 } })
  reviewRoundOn({ machine, on: date })
  const nightly = await runCli({ machine, script: scriptAt({ commit: releaseBeforeDelegation, name: 'field-guide-dream.mjs' }), args: ['run', '--night', night, '--guide-root', machine.guideRoot] })
  assert.equal(nightly.status, 0, nightly.stderr)
  const row = lastMetric(machine, date)
  assert.equal(Object.hasOwn(row, 'delegation'), false)
  assert.equal(row.sol_loop_runs, 1)
  await cli('setup', '--sources-from-field-guide', machine.guideRoot, '--no-enable')
  const parity = await run(['parity', '--from', date, '--to', date, '--field-guide', machine.guideRoot])
  assert.equal(parity.status, 0, parity.stderr)
  assert.match(parity.stdout, / entry review-round /u)
  assert.deepEqual((await cli('import-field-guide')).migrated, [date])
  assert.ok((await cli('print', '--night', night)).rows.some(({ kind }) => kind === 'review-round'))
})

test('a replayed night or a later guidance-only date leaves each measured date its escaped fixes', async (t) => {
  const { machine, cli, run } = scratch(t)
  writeLegacyGuide({ machine, since: invalid, dates: [first, skipped], invalid })
  const [early, later] = [lastMetric(machine, first), lastMetric(machine, skipped)]
  const measured = { ...early, escaped: { status: 'measured', weeks: [{ week: '2026-W49', reviewedPrs: 3, escapedFixes: 1, pending: 2 }] } }
  // The cutover release replays the first night, then measures a later date.
  const rows = [measured, guidanceOnly(early), { ...guidanceOnly(later), date: last, night: nightOf(last) }]
  appendFileSync(metricsOf(machine), `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`)
  await cli('setup', '--sources-from-field-guide', machine.guideRoot, '--no-enable')
  const parity = async (on) => run(['parity', '--from', on, '--to', on, '--field-guide', machine.guideRoot])
  assert.match((await parity(first)).stdout, /^\S+ summary .*"escaped":\[\{/mu)
  assert.match((await parity(last)).stderr, new RegExp(`did not measure ${last}`, 'u'))
  assert.deepEqual((await cli('import-field-guide', '--guide-root', machine.guideRoot)).migrated, [first, skipped])
  const escaped = async (on) => (await cli('print', '--night', nightOf(on))).rows.filter(({ kind }) => kind === 'escaped-fixes').map(({ week, fixes }) => [week, fixes])
  assert.deepEqual(await escaped(first), [['2026-W49', 1]])
  // review-value.json belongs to the last date an earlier release measured, not the later one.
  assert.deepEqual(await escaped(skipped), [['2026-W48', 1]])
})

test('a night replayed by the cutover release and then rolled back keeps its escaped fixes', async (t) => {
  const { machine, cli, run } = scratch(t)
  const before = dateBefore({ date, days: 1 })
  writeConfig({ machine, extra: { since: before, reportHour: 0 } })
  reviewRoundOn({ machine, on: before })
  machine.env.GH_FIXTURE = join(machine.root, 'gh.json')
  writeFileSync(machine.env.GH_FIXTURE, JSON.stringify([
    { number: 7, title: 'feat: change a file', mergedAt: `${before}T12:00:00Z`, files: [{ path: 'src/main.js' }] },
    { number: 8, title: 'fix: repair the change', mergedAt: `${before}T13:00:00Z`, files: [{ path: 'src/main.js' }] },
  ]))
  const fieldGuide = async (script, on) => {
    const result = await runCli({ machine, script, args: ['run', '--night', on, '--guide-root', machine.guideRoot] })
    assert.equal(result.status, 0, result.stderr)
  }
  // v6.77.1 measures the night, the cutover release replays it, and after a rollback v6.77.1
  // runs the next night, which rewrites the replayed row with `delegation` but no review counts.
  await fieldGuide(measuringFieldGuide(), date)
  await fieldGuide(undefined, date)
  await fieldGuide(measuringFieldGuide(), night)
  await cli('setup', '--sources-from-field-guide', machine.guideRoot, '--no-enable')
  const parity = await run(['parity', '--from', before, '--to', before, '--field-guide', machine.guideRoot])
  assert.equal(parity.status, 0, parity.stderr)
  assert.match(parity.stdout, /^\S+ summary .*"escaped":\[\{[^\]]*"fixes":1/mu)
  assert.ok((await cli('import-field-guide')).migrated.includes(before))
  const escaped = (await cli('print', '--night', date)).rows.filter(({ kind }) => kind === 'escaped-fixes')
  assert.deepEqual(escaped.map(({ fixes }) => fixes), [1])
})

test('migrated days are frozen: a rerun keeps them, backfill fills only the skipped day, and collect leaves them', async (t) => {
  const { machine, root, cli, run } = await migrated(t)
  const before = bodies(root)
  assert.deepEqual(await cli('import-field-guide', '--guide-root', machine.guideRoot), { status: 'imported', migrated: [], kept: 2, skipped: imported(invalid) })
  const filled = await cli('backfill')
  assert.deepEqual([filled.collected, filled.push], [[invalid, skipped], 'disabled'])
  await cli('collect', '--night', nightOf(last))
  const after = bodies(root)
  for (const date of [first, last]) assert.deepEqual(after[date], before[date])
  assert.equal(after[skipped].owner, 'native')
  assert.deepEqual((await cli('backfill')).collected, [])
  assert.match((await run(['parity', '--from', first, '--to', skipped])).stderr, new RegExp(`${first} is not a native day \\(migrated\\)`, 'u'))
})

test('client and hub parity print the same page projections, and a stored difference fails the diff', async (t) => {
  const { machine, root, cli, run } = await migrated(t)
  await cli('backfill')
  const dir = mkdtempSync(join(tmpdir(), 'wa-parity-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const config = join(dir, 'hub.json')
  const database = join(dir, 'hub.db')
  writeFileSync(config, JSON.stringify({ host: 'hub.example.ts.net:8443', logins: ['user@example.com'], machines: { n1: 'machine-a' }, socket: join(dir, 'hub.sock'), database }))
  const db = new DatabaseSync(database)
  t.after(() => db.close())
  db.exec(analyticsSchema)
  const days = bodies(root)
  for (const date of [skipped, last]) storeIngest({ db, machine: 'machine-a', text: days[date].body, now: Date.now() })
  const hub = (...args) => runCli({ machine, script: hubScript, args: ['parity', '--config', config, '--machine', 'machine-a', ...args] })
  const client = (await run(['parity', '--from', skipped, '--to', skipped])).stdout
  const served = await hub('--from', skipped, '--to', skipped)
  assert.equal(served.status, 0, served.stderr)
  assert.equal(served.stdout, client)
  assert.match(client, new RegExp(`^${skipped} entry session \\{"prompts":1,"turns":\\d+\\}$`, 'mu'))
  assert.match((await hub('--from', last, '--to', last)).stderr, new RegExp(`${last} is not a native day`, 'u'))
  // Overview and Reports read the stored summary, so a difference only there fails parity too.
  const summary = db.prepare('SELECT metrics FROM ingest_metrics WHERE date = ?').get(skipped).metrics
  db.prepare("UPDATE ingest_metrics SET metrics = json_set(metrics, '$.prompts', 7) WHERE date = ?").run(skipped)
  assert.match((await hub('--from', skipped, '--to', skipped)).stdout, new RegExp(`^${skipped} summary .*"prompts":7`, 'mu'))
  db.prepare('UPDATE ingest_metrics SET metrics = ? WHERE date = ?').run(summary, skipped)

  const stored = JSON.parse(db.prepare('SELECT rows FROM ingest_ledger WHERE date = ?').get(skipped).rows)
  stored.find(({ kind }) => kind === 'session').turns += 1
  db.prepare('UPDATE ingest_ledger SET rows = ? WHERE date = ?').run(JSON.stringify(stored), skipped)
  const changed = join(dir, 'hub.txt')
  writeFileSync(join(dir, 'client.txt'), client)
  writeFileSync(changed, (await hub('--from', skipped, '--to', skipped)).stdout)
  const diff = spawnSync('diff', ['-u', join(dir, 'client.txt'), changed], { encoding: 'utf8' })
  assert.equal(diff.status, 1)
  assert.match(diff.stdout, /^\+.* entry session /mu)
})

test('Field Guide\'s own nightly rows and the native collector print the same parity lines, and a changed count fails the diff', async (t) => {
  const { machine, root, run, setup } = await scratchWithFieldGuide(t)
  const nightly = await runCli({ machine, script: measuringFieldGuide(), args: ['run', '--night', nightOf(last), '--guide-root', machine.guideRoot] })
  assert.equal(nightly.status, 0, nightly.stderr)
  await setup()
  assert.equal((await run(['collect', '--night', nightOf(last)])).status, 0)
  const parity = async (...args) => (await run(['parity', '--from', last, '--to', last, ...args])).stdout
  const client = await parity()
  assert.match(client, / entry review-round /u)
  assert.equal(await parity('--field-guide', machine.guideRoot), client)
  // Both readers measure the date's escaped fixes; one Field Guide measured alone makes the reference differ.
  const metrics = join(machine.guideRoot, 'dream/metrics.jsonl')
  const measured = readFileSync(metrics, 'utf8')
  const [measuredRow] = measured.trim().split('\n').map((line) => JSON.parse(line)).filter(({ date }) => date === last).slice(-1)
  appendFileSync(metrics, `${JSON.stringify({ ...measuredRow, escaped: { status: 'measured', weeks: [{ week: '2026-W48', reviewedPrs: 1, escapedFixes: 1, pending: 0 }] } })}\n`)
  assert.notEqual(await parity('--field-guide', machine.guideRoot), client)
  writeFileSync(metrics, measured)
  assert.match((await run(['parity', '--from', last, '--to', today, '--field-guide', machine.guideRoot])).stderr, new RegExp(`did not measure ${today}`, 'u'))
  const [latest] = readFileSync(metrics, 'utf8').trim().split('\n').map((line) => JSON.parse(line)).filter(({ date }) => date === last).slice(-1)
  appendFileSync(metrics, `\n${JSON.stringify({ ...latest, eligible_prompts: latest.eligible_prompts + 1 })}\n`)
  writeFileSync(join(root, 'client.txt'), client)
  const changed = await run(['parity', '--from', last, '--to', last, '--field-guide', machine.guideRoot])
  assert.equal(changed.status, 0, changed.stderr)
  writeFileSync(join(root, 'reference.txt'), changed.stdout)
  const diff = spawnSync('diff', ['-u', join(root, 'client.txt'), join(root, 'reference.txt')], { encoding: 'utf8' })
  assert.equal(diff.status, 1)
  assert.match(diff.stdout, /^\+.* summary .*"eligiblePrompts":/mu)
})

test('parity compares the Overview weeks: a follow-up moved to another task changes them', () => {
  const key = (char) => `k:${char.repeat(64)}`
  const day = (date) => ({ kind: 'day', date, collectorRelease: '6.67.0', interactiveSessions: 0, eligibleSessions: 0, typedPrompts: 0, eligiblePrompts: 0, scheduledRuns: 0, excluded: { opening: 0, 'outside-sources': 0 } })
  const delegate = { kind: 'delegate', id: key('a'), date: first, host: 'claude', session: key('b'), task: key('c'), role: 'implementation', group: 'work', provider: 'codex', native: false, remote: false, restart: false }
  const followUp = (task) => ({ kind: 'follow-up', id: key('d'), date: skipped, host: 'claude', task, role: 'implementation', n: 1, mode: 'queue', afterHandback: false, chars: 10, source: 'personal', send: key('e') })
  const lines = (task) => parityLines([{ date: first, rows: [day(first), delegate] }, { date: skipped, rows: [day(skipped), followUp(task)] }])
  assert.match(lines(key('c')).join('\n'), /week .*"followUpsPerWork":1/u)
  assert.notDeepEqual(lines(key('f')), lines(key('c')))
})

test('a client set up from Field Guide collects nothing until it imports from that root, and takes since only from Field Guide', async (t) => {
  const { machine, cli, run } = scratch(t)
  writeLegacyGuide({ machine, since: undefined, dates: [first, last], invalid })
  assert.equal((await cli('setup', '--source', machine.personal, '--since', invalid, '--no-enable')).since, invalid)
  const setup = await cli('setup', '--sources-from-field-guide', machine.guideRoot, '--no-enable')
  assert.equal(setup.since, null)
  // A mistyped root neither imports nor releases collection.
  assert.match((await run(['import-field-guide', '--guide-root', `${machine.guideRoot}-typo`])).stderr, /setup recorded the Field Guide root/u)
  // The recorded root must still look like Field Guide's when the import runs.
  const config = join(machine.guideRoot, 'config.json')
  const saved = readFileSync(config)
  rmSync(config)
  assert.match((await run(['import-field-guide'])).stderr, /no dream sources/u)
  writeFileSync(config, saved)
  assert.deepEqual(await cli('collect', '--if-due'), { status: 'awaiting-import' })
  assert.deepEqual(await cli('backfill'), { status: 'awaiting-import' })
  assert.equal((await cli('status')).days, 0)
  assert.deepEqual((await cli('import-field-guide', '--guide-root', machine.guideRoot)).migrated, [first, last])
  assert.equal((await cli('collect', '--if-due')).status, 'collected')
  // An import from one Field Guide root does not release collection set up from another.
  const other = `${machine.guideRoot}-other`
  cpSync(machine.guideRoot, other, { recursive: true })
  await cli('setup', '--sources-from-field-guide', other, '--no-enable')
  assert.deepEqual(await cli('collect', '--if-due'), { status: 'awaiting-import' })
})

test('a malformed review-value.json or identifier leaves only what it touches out, and echoes nothing', async (t) => {
  const { machine, cli } = scratch(t)
  writeLegacyGuide({ machine, since: invalid, dates: [first, last], invalid })
  const dream = join(machine.guideRoot, 'dream')
  writeFileSync(join(dream, 'review-value.json'), `{"escaped": ${JSON.stringify(privateStrings[5])}`)
  const ledger = readFileSync(join(dream, 'ledger.jsonl'), 'utf8').replace(`"id":"delegate:${first}"`, '"id":{"toString":1}')
    .replace(new RegExp(`("id":"review:${first}"[^\\n]*?)"reviewKind":"sol-loop"`, 'u'), '$1"reviewKind":{"toString":1}')
  writeFileSync(join(dream, 'ledger.jsonl'), ledger)
  await cli('setup', '--sources-from-field-guide', machine.guideRoot, '--no-enable')
  const result = await cli('import-field-guide', '--guide-root', machine.guideRoot)
  assert.deepEqual(result.migrated, [last])
  assert.deepEqual(result.skipped.map(({ date, reason }) => [date, reason]), [[invalid, 'wire row delegate fails at provider'], [first, 'a legacy delegate row has an invalid identifier']])
  assert.ok(!JSON.stringify(result).includes(privateStrings[5]))
  assert.equal((await cli('print', '--night', nightOf(last))).rows.some(({ kind }) => kind === 'escaped-fixes'), false)
})

test('a Field Guide backfill of a measured date with a skipped batch scores it and leaves every parity line unchanged', async (t) => {
  const { machine, run, setup } = scratch(t)
  let refuse = true
  const refusal = { body: { choices: [{ message: { role: 'assistant', content: 'I cannot classify these.' }, finish_reason: 'stop' }], usage: { completion_tokens: 5 } } }
  const endpoint = await startEndpoint({ respond: () => (refuse ? refusal : null) })
  t.after(endpoint.close)
  writeConfig({ machine, endpoint: endpoint.url, extra: { reportHour: 0 } })
  mkdirSync(join(machine.guideRoot, 'dream'), { recursive: true })
  writeFileSync(join(machine.guideRoot, 'dream/state.json'), JSON.stringify({ schemaVersion: 1, days: {}, batches: {}, providers: { claude: { ok: true }, codex: { ok: true } } }))
  session({ machine, text: 'Check the workflow. Sol-loop round 1.' })
  session({ machine, text: 'no, implement the workflow change.', role: 'implementation' })
  const fieldGuide = (...args) => runCli({ machine, script: measuringFieldGuide(), args: [...args, '--guide-root', machine.guideRoot] })
  assert.equal((await fieldGuide('run', '--night', nightOf(last))).status, 0)
  const state = JSON.parse(readFileSync(join(machine.guideRoot, 'dream/state.json'), 'utf8'))
  assert.ok(Object.values(state.batches).some(({ status }) => status === 'skipped'), 'no batch was skipped')
  await setup()
  const ledger = () => readFileSync(join(machine.guideRoot, 'dream/ledger.jsonl'), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line))
  const facts = () => ledger().filter(({ kind }) => kind !== 'prompt')
  const parity = async () => {
    const result = await run(['parity', '--from', last, '--to', last, '--field-guide', machine.guideRoot])
    assert.equal(result.status, 0, result.stderr)
    return result.stdout
  }
  const [before, factsBefore] = [await parity(), facts()]
  assert.match(before, / entry review-round /u)
  assert.equal(ledger().filter(({ kind }) => kind === 'prompt').length, 0)
  refuse = false
  const backfill = await fieldGuide('backfill', '--from', last, '--to', last)
  assert.equal(backfill.status, 0, backfill.stderr)
  assert.deepEqual(JSON.parse(backfill.stdout).dates, [{ date: last, eligible: 2, scored: 2, waiting: 0 }])
  assert.equal(ledger().filter(({ kind, date }) => kind === 'prompt' && date === last).length, 2)
  assert.deepEqual(facts(), factsBefore)
  assert.equal(await parity(), before)
})

test('parity --field-guide still refuses a date only a Field Guide backfill scored', async (t) => {
  const { machine, run, setup } = scratch(t)
  const endpoint = await startEndpoint()
  t.after(endpoint.close)
  writeConfig({ machine, endpoint: endpoint.url, extra: { since: last } })
  mkdirSync(join(machine.guideRoot, 'dream'), { recursive: true })
  writeFileSync(join(machine.guideRoot, 'dream/state.json'), JSON.stringify({ schemaVersion: 1, days: {}, batches: {}, providers: { claude: { ok: true }, codex: { ok: true } } }))
  writeClaudeSession({ machine, id: 'synthetic-early', cwd: machine.personal, rows: [claude.user({ text: 'no, explain simply', at: `${first}T10:00:00.000Z` })] })
  const backfill = await runCli({ machine, script: measuringFieldGuide(), args: ['backfill', '--from', first, '--to', first, '--guide-root', machine.guideRoot] })
  assert.equal(backfill.status, 0, backfill.stderr)
  assert.deepEqual(JSON.parse(backfill.stdout).dates, [{ date: first, eligible: 1, scored: 1, waiting: 0 }])
  await setup()
  const parity = await run(['parity', '--from', first, '--to', first, '--field-guide', machine.guideRoot])
  assert.notEqual(parity.status, 0)
  assert.match(parity.stderr, new RegExp(`did not measure ${first}`, 'u'))
})

// A machine that upgrades from the last release that measured workflow keeps that release's rows.
// Parity and the import then show each date as the release that measured it saw it.
test('after an upgrade, Field Guide keeps the earlier release\'s rows and export; parity and import take only the dates it measured', async (t) => {
  const { machine, run, setup } = await scratchWithFieldGuide(t)
  const before = dateBefore({ date, days: 1 })
  reviewRoundOn({ machine, on: before })
  const current = fileURLToPath(new URL('../../plugins/field-guide/skills/field-guide/scripts/field-guide-dream.mjs', import.meta.url))
  const fieldGuide = async (script, ...args) => {
    const result = await runCli({ machine, script, args: [...args, '--guide-root', machine.guideRoot] })
    assert.equal(result.status, 0, result.stderr)
  }
  const ledger = () => readFileSync(join(machine.guideRoot, 'dream/ledger.jsonl'), 'utf8').split('\n').filter(Boolean)
  const facts = () => ledger().filter((line) => JSON.parse(line).kind !== 'prompt')
  const exported = () => JSON.parse(readFileSync(join(machine.guideRoot, 'analytics-export.json'), 'utf8')).days

  await fieldGuide(measuringFieldGuide(), 'run', '--night', date)
  const measured = facts()
  assert.ok(['review-round', 'delegate'].every((kind) => measured.some((line) => JSON.parse(line).kind === kind)))
  const [earlier] = exported()
  await fieldGuide(current, 'run', '--night', night)
  await fieldGuide(current, 'backfill', '--from', before, '--to', before)
  assert.deepEqual(facts(), measured)
  const days = exported()
  assert.deepEqual(days.map(({ date: on }) => on), [before, date])
  assert.deepEqual(days[0], earlier)
  assert.deepEqual(Object.keys(days[1]), Object.keys(earlier))
  assert.equal(days[1].eligiblePrompts, 2)
  assert.match(readFileSync(join(machine.guideRoot, 'dream/dashboard.html'), 'utf8'), /on the workflow-analytics hub/u)

  await setup(undefined, '--since', before)
  for (const on of [date, night]) assert.equal((await run(['collect', '--night', on])).status, 0)
  const parity = async (on, ...flags) => {
    const result = await run(['parity', '--from', on, '--to', on, ...flags])
    assert.equal(result.status, 0, result.stderr)
    return result.stdout
  }
  assert.equal(await parity(before, '--field-guide', machine.guideRoot), await parity(before))
  assert.match(await parity(date), / entry review-round /u)
  assert.match((await run(['parity', '--from', date, '--to', date, '--field-guide', machine.guideRoot])).stderr, new RegExp(`did not measure ${date}`, 'u'))

  const other = join(machine.home, '.workflow-analytics-import')
  const wa = (...args) => runCli({ machine, script: fileURLToPath(new URL('scripts/workflow-analytics.mjs', plugin)), args: [...args, '--root', other] })
  assert.equal((await wa('setup', '--hub', 'https://hub.example.ts.net', '--sources-from-field-guide', machine.guideRoot, '--no-enable')).status, 0)
  assert.deepEqual(JSON.parse((await wa('import-field-guide')).stdout).migrated, [before])
  assert.ok(JSON.parse((await wa('backfill')).stdout).collected.includes(date))
  const kinds = async (on) => JSON.parse((await wa('print', '--night', nightOf(on))).stdout).rows.map(({ kind }) => kind)
  assert.ok((await kinds(before)).includes('review-round'))
  assert.ok((await kinds(date)).includes('review-round'), 'native collection measured the later date')
})
