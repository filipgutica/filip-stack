import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { appendFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { dateBefore, localDate } from '../../plugins/workflow-analytics/scripts/dream-calendar.mjs'
import { analyticsSchema, storeIngest } from '../../plugins/workflow-analytics/scripts/hub-analytics.mjs'
import { claude, runCli, writeClaudeSession } from '../field-guide/nightly-fixture.mjs'
import { plugin, scratch } from './client-fixture.mjs'
import { writeLegacyGuide } from './legacy-fixture.mjs'
import privateStrings from './private-strings.json' with { type: 'json' }

// The CLIs run with TZ=UTC; the dates computed here must agree with theirs.
process.env.TZ = 'UTC'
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
  const stored = [readFileSync(join(root, 'ledger.db')), readFileSync(join(root, 'config.json')), ...readdirSync(join(root, 'outbox')).map((name) => readFileSync(join(root, 'outbox', name)))]
  for (const value of privateStrings) assert.ok(stored.every((bytes) => !bytes.includes(value)), `a private value reached the client: ${value.slice(0, 12)}`)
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

test('the Field Guide reference prints the client lines for a day both measured, and a changed count fails the diff', async (t) => {
  const { machine, root, run } = await migrated(t)
  const json = async (...args) => JSON.parse((await run(args)).stdout)
  await json('backfill')
  const [day, ...facts] = (await json('print', '--night', nightOf(skipped))).rows
  // The same day as Field Guide v6.64.0 would record it, after its torn last ledger line.
  const dream = join(machine.guideRoot, 'dream')
  appendFileSync(join(dream, 'ledger.jsonl'), `\n${facts.map((row) => JSON.stringify({ ...row, id: `legacy:${row.kind}`, night: skipped, repo: null, guidance: 'unknown' })).join('\n')}\n`)
  const nightly = (extra) => appendFileSync(join(dream, 'metrics.jsonl'), `${JSON.stringify({
    instrument: 'nightly', date: skipped, interactive_sessions: day.interactiveSessions, eligible_sessions: day.eligibleSessions,
    user_prompts: day.typedPrompts, eligible_prompts: day.eligiblePrompts + extra, scheduled_runs: day.scheduledRuns, excluded: day.excluded,
  })}\n`)
  nightly(0)
  const parity = async (...args) => (await run(['parity', '--from', skipped, '--to', skipped, ...args])).stdout
  const client = await parity()
  assert.equal(await parity('--field-guide', machine.guideRoot), client)
  assert.match((await run(['parity', '--from', last, '--to', today, '--field-guide', machine.guideRoot])).stderr, new RegExp(`did not measure ${today}`, 'u'))
  nightly(1)
  writeFileSync(join(root, 'client.txt'), client)
  writeFileSync(join(root, 'reference.txt'), await parity('--field-guide', machine.guideRoot))
  const diff = spawnSync('diff', ['-u', join(root, 'client.txt'), join(root, 'reference.txt')], { encoding: 'utf8' })
  assert.equal(diff.status, 1)
  assert.match(diff.stdout, /^\+.* summary .*"eligiblePrompts":2/mu)
})
