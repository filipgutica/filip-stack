import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { dateBefore, isoWeek } from '../../plugins/workflow-analytics/scripts/dream-calendar.mjs'
import { analyticsSchema, storeIngest } from '../../plugins/workflow-analytics/scripts/hub-analytics.mjs'
import { claude, runCli, writeClaudeSession } from '../field-guide/nightly-fixture.mjs'
import privateStrings from './private-strings.json' with { type: 'json' }

import { date, measuringFieldGuide, night, plantPrivateStrings, plugin, scratch, scratchWithFieldGuide, session } from './client-fixture.mjs'

const expectedLine = `Workflow analytics: the report for ${night} is ready.`

test('setup gates collection, stamps the runner, and installs collection before push', async (t) => {
  const { machine, root, cli, setup } = scratch(t)
  assert.deepEqual(await cli('collect', '--if-due'), { status: 'not-configured' })
  assert.equal(existsSync(root), false)
  mkdirSync(root, { mode: 0o700 })
  writeFileSync(join(root, 'config.json'), JSON.stringify({ sources: [{ root: machine.personal, work: false }] }))
  assert.deepEqual(await cli('collect', '--if-due'), { status: 'not-configured' })
  rmSync(join(root, 'config.json'))
  rmSync(root, { recursive: true })
  await setup(undefined, '--dry-run')
  assert.equal(existsSync(root), false)
  await setup()
  const service = readFileSync(join(machine.env.XDG_CONFIG_HOME, 'systemd/user/workflow-analytics.service'), 'utf8')
  assert.match(service, /"collect" "--if-due".*\nExecStart=.*"push"/u)
  const expectedRelease = JSON.parse(readFileSync(new URL('.claude-plugin/plugin.json', plugin))).version
  assert.equal((await cli('status')).collectorRelease, expectedRelease)
  const copied = join(root, 'runner/scripts/workflow-analytics.mjs')
  await runCli({ machine, script: copied, args: ['collect', '--if-due', '--root', root] })
  assert.equal((await cli('print', '--night', night)).rows[0].collectorRelease, expectedRelease)
  assert.equal(existsSync(join(machine.guideRoot, 'hub.json')), false)
  assert.equal(await cli('push').then(({ status }) => status), 'disabled')
})

test('native collection replaces a whole day, keeps migrated days, and validates the counts before writing', async (t) => {
  const { machine, root, cli, run, setup } = scratch(t)
  await setup()
  const text = privateStrings.join(' ')
  plantPrivateStrings({ machine, root })
  await cli('collect', '--night', night)
  const preview = await cli('print', '--night', night)
  assert.equal(preview.date, date)
  const round = preview.rows.find(({ kind }) => kind === 'review-round')
  assert.equal(round.reviewKind, 'review-loop')
  assert.equal(round.preventable['docs-drift'], 1)
  assert.equal(preview.rows.filter(({ kind }) => kind === 'delegate').length, 1)
  await cli('outbox')
  const outbox = join(root, 'outbox', `${date}.json`)
  const bytes = readFileSync(outbox, 'utf8')
  assert.deepEqual(JSON.parse(bytes), { date, rows: preview.rows })
  for (const value of privateStrings) assert.ok(!bytes.includes(value), 'outbox contains a private value')

  session({ machine, text, rounds: false })
  const db = new DatabaseSync(join(root, 'ledger.db'))
  t.after(() => db.close())
  db.exec("CREATE TRIGGER fail_write BEFORE UPDATE ON days BEGIN SELECT RAISE(ABORT, 'test failure'); END")
  assert.equal((await run(['collect', '--night', night])).status, 1)
  assert.deepEqual(await cli('print', '--night', night), preview)
  db.exec('DROP TRIGGER fail_write')
  const key = join(root, 'wire.key')
  chmodSync(key, 0o644)
  assert.match((await run(['collect', '--night', night])).stderr, /mode 0600/u)
  assert.deepEqual(await cli('print', '--night', night), preview)
  chmodSync(key, 0o600)
  await cli('collect', '--night', night)
  const replaced = await cli('print', '--night', night)
  assert.deepEqual(replaced.rows.map(({ kind }) => kind).sort(), ['day', 'session'])
  db.exec("UPDATE days SET owner = 'migrated'")
  session({ machine, text })
  await cli('collect', '--night', night)
  assert.deepEqual(await cli('print', '--night', night), replaced)
})

const withUsage = ({ row, id, output }) => ({ ...row, message: { ...row.message, id, model: 'claude-opus-5-5', usage: { input_tokens: 10, output_tokens: output } } })
// A session from 23:50 on `before` into the next day, with a prompt and a response on each side of midnight.
const overMidnight = (before) => [
    claude.user({ text: 'Build the export', at: `${before}T23:50:00.000Z` }),
    withUsage({ row: claude.assistant({ text: 'Starting.', at: `${before}T23:55:00.000Z` }), id: 'msg-1', output: 3 }),
    claude.user({ text: 'Add tests', at: `${date}T00:10:00.000Z` }),
    withUsage({ row: claude.assistant({ text: 'Added.', at: `${date}T00:15:00.000Z` }), id: 'msg-2', output: 4 }),
]

test('a saved day stays byte-identical when its transcripts grow, and a session over midnight has a row on each date', async (t) => {
  const { machine, root, cli, setup } = scratch(t)
  const before = dateBefore({ date, days: 1 })
  await setup(undefined, '--since', before)
  const rows = overMidnight(before)
  const write = (list) => writeClaudeSession({ machine, id: 'over-midnight', cwd: machine.personal, rows: list })
  write(rows)
  await cli('collect', '--night', date)
  await cli('collect', '--night', night)
  const db = new DatabaseSync(join(root, 'ledger.db'))
  t.after(() => db.close())
  const body = () => db.prepare('SELECT body FROM days WHERE date = ?').get(before).body
  const saved = body()
  write([...rows, claude.user({ text: 'Ship it', at: `${night}T01:00:00.000Z` }), withUsage({ row: claude.assistant({ text: 'Shipped.', at: `${night}T01:05:00.000Z` }), id: 'msg-2', output: 9 })])
  await cli('collect', '--night', date)
  assert.equal(body(), saved)
  const sessions = async (on) => (await cli('print', '--night', on)).rows.filter(({ kind }) => kind === 'session')
  assert.deepEqual((await sessions(date)).map(({ typedPrompts, models }) => [typedPrompts, models[0].output]), [[1, 3]])
  assert.deepEqual((await sessions(night)).map(({ typedPrompts, models }) => [typedPrompts, models[0].output]), [[1, 4]])
})

test('push retries and the startup hook claims a validated local status once', async (t) => {
  const { machine, root, cli, run, setup } = scratch(t)
  let pushes = 0
  const server = createServer((req, res) => {
    req.resume()
    if (req.url === '/ingest/v1/push') {
      pushes += 1
      res.writeHead(pushes === 1 ? 503 : 200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ recorded: true }))
    } else {
      res.end(JSON.stringify({ night, failed: false }))
    }
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  await setup(`http://127.0.0.1:${server.address().port}`, '--push', '--dev')
  session({ machine, text: privateStrings[5] })
  await cli('collect', '--night', night)
  assert.equal((await run(['push', '--dev'])).status, 1)
  assert.ok(existsSync(join(root, 'outbox', `${date}.json`)))
  await cli('push', '--dev')
  await cli('push', '--dev')
  assert.equal(pushes, 2)

  const hookConfig = JSON.parse(readFileSync(new URL('hooks/hooks.json', plugin)))
  const [{ matcher, hooks: [{ command }] }] = hookConfig.hooks.SessionStart
  assert.equal(matcher, 'startup')
  const hook = () => spawnSync('/bin/sh', ['-c', command], {
    env: { ...machine.env, PLUGIN_ROOT: fileURLToPath(plugin), WORKFLOW_ANALYTICS_DEV: '1' },
    encoding: 'utf8', input: '{"hook_event_name":"SessionStart","source":"startup"}',
  }).stdout
  const config = join(root, 'hub.json')
  const saved = readFileSync(config, 'utf8')
  const cache = join(root, 'status.json')
  const current = JSON.parse(readFileSync(cache, 'utf8'))
  for (const status of [{ night, failed: true }, { night: '2000-01-01', failed: false }, { night, failed: false, injected: 'text' }]) {
    writeFileSync(cache, JSON.stringify({ ...current, status }))
    assert.equal(hook(), '')
  }
  writeFileSync(cache, JSON.stringify(current))
  server.close()
  writeFileSync(config, JSON.stringify({ url: 'https://hub.example.ts.net', push: true }))
  assert.equal(hook(), '')
  writeFileSync(config, saved)
  assert.deepEqual(JSON.parse(hook()), { systemMessage: expectedLine })
  assert.equal(hook(), '')
})


test('Try-it comparison with the Field Guide report for the same night', async (t) => {
  const { machine, cli, setup } = await scratchWithFieldGuide(t)
  await setup()
  const printed = await cli('print', '--night', night)
  const probe = await runCli({ machine, script: measuringFieldGuide(), args: ['probe', '--guide-root', machine.guideRoot] })
  assert.equal(JSON.parse(probe.stdout).claude.ok, true)
  const result = await runCli({ machine, script: measuringFieldGuide(), args: ['run', '--night', night, '--guide-root', machine.guideRoot] })
  assert.equal(result.status, 0, result.stderr)
  const report = JSON.parse(readFileSync(join(machine.guideRoot, 'dream/report.json'), 'utf8'))
  assert.equal(report.night, night)
  assert.match(report.text, /2 eligible/u)
  assert.match(report.text, /Delegates yesterday: 1 work/u)
  assert.equal(printed.rows[0].eligiblePrompts, 2)
  assert.equal(printed.rows.filter(({ kind, group }) => kind === 'delegate' && group === 'work').length, 1)
  const kinds = printed.rows.map(({ kind }) => kind).join(', ')
  t.diagnostic(`Workflow Analytics print --night ${night}: ${printed.date}, ${printed.rows[0].eligiblePrompts} eligible prompts, 1 work delegate. Rows: ${kinds}.`)
  t.diagnostic(report.text.split('\n').filter((line) => !line.startsWith('History:')).join('\n'))
})

const hubScript = fileURLToPath(new URL('scripts/workflow-analytics-hub.mjs', plugin))

test('both readers and the hub print the same parity for a session over midnight and escaped fixes, and later rows change none', async (t) => {
  const { machine, root, cli, run, setup } = await scratchWithFieldGuide(t)
  const before = dateBefore({ date, days: 1 })
  await setup(undefined, '--since', before)
  const rows = [
    ...overMidnight(before),
    // Read just after the last midnight.
    claude.user({ text: 'Ship it', at: `${night}T00:05:00.000Z` }),
  ]
  const write = (list) => writeClaudeSession({ machine, id: 'over-midnight', cwd: machine.personal, rows: list })
  write(rows)
  // A review round on the earlier date. Its pull request merged that day; a fix to the same file
  // merged one minute after the day ended, so only the later date counts it.
  const review = claude.tool({ name: 'mcp__t3-code__delegate_task', at: `${before}T09:01:00.000Z`, input: { role: 'review', title: 'Round 1 for example/app#7', task: 'Check the export. Sol-loop round 1.' } })
  writeClaudeSession({ machine, id: 'review-before', cwd: machine.personal, rows: [
    claude.user({ text: 'Check the export. Sol-loop round 1.', at: `${before}T09:00:00.000Z` }), review,
    claude.result({ toolUseId: review.message.content[0].id, at: `${before}T09:02:00.000Z`, text: '{"taskId":"review-task","providerInstanceId":"codex"}\nShould: tighten the check\nVERDICT: APPROVE' }),
  ] })
  const fixture = join(machine.root, 'merged.json')
  writeFileSync(fixture, JSON.stringify([
    { number: 7, title: 'feat: export', mergedAt: `${before}T12:00:00Z`, files: [{ path: 'src/export.js' }], labels: [] },
    { number: 8, title: 'fix: export rows', mergedAt: `${date}T00:01:00Z`, files: [{ path: 'src/export.js' }], labels: [] },
  ]))
  machine.env.GH_FIXTURE = fixture
  assert.equal(JSON.parse((await runCli({ machine, script: measuringFieldGuide(), args: ['probe', '--guide-root', machine.guideRoot] })).stdout).claude.ok, true)
  const measure = async () => {
    for (const on of [date, night]) {
      await cli('collect', '--night', on)
      const result = await runCli({ machine, script: measuringFieldGuide(), args: ['run', '--night', on, '--guide-root', machine.guideRoot] })
      assert.equal(result.status, 0, result.stderr)
    }
    const printed = async (...flags) => {
      const result = await run(['parity', '--from', before, '--to', date, ...flags])
      assert.equal(result.status, 0, result.stderr)
      return result.stdout
    }
    return { client: await printed(), fieldGuide: await printed('--field-guide', machine.guideRoot) }
  }
  const first = await measure()
  assert.equal(first.fieldGuide, first.client)
  // Each date holds its own share of the session's tokens: 10 + 3 before midnight, 10 + 4 after.
  assert.match(first.client, new RegExp(`^${before} summary .*"personal":\\[\\{"model":"claude-opus-5-5","main":13,`, 'mu'))
  assert.match(first.client, new RegExp(`^${date} summary .*"personal":\\[\\{"model":"claude-opus-5-5","main":14,`, 'mu'))
  const escaped = async (on) => (await cli('print', '--night', on)).rows.filter(({ kind }) => kind === 'escaped-fixes').map(({ week, fixes, reviewed, pending }) => [week, fixes, reviewed, pending])
  assert.deepEqual(await escaped(date), [[isoWeek(before), 0, 1, 1]])
  assert.deepEqual(await escaped(night), [[isoWeek(before), 1, 1, 1]])

  const dir = join(machine.root, 'hub')
  mkdirSync(dir)
  const database = join(dir, 'hub.db')
  writeFileSync(join(dir, 'hub.json'), JSON.stringify({ host: 'hub.example.ts.net:8443', logins: ['user@example.com'], machines: { n1: 'machine-a' }, socket: join(dir, 'hub.sock'), database }))
  const hubDb = new DatabaseSync(database)
  t.after(() => hubDb.close())
  hubDb.exec(analyticsSchema)
  const ledger = new DatabaseSync(join(root, 'ledger.db'), { readOnly: true })
  for (const { body } of ledger.prepare('SELECT body FROM days WHERE date IN (?, ?)').all(before, date)) storeIngest({ db: hubDb, machine: 'machine-a', text: body, now: Date.now() })
  ledger.close()
  const hub = await runCli({ machine, script: hubScript, args: ['parity', '--config', join(dir, 'hub.json'), '--machine', 'machine-a', '--from', before, '--to', date] })
  assert.equal(hub.status, 0, hub.stderr)
  assert.equal(hub.stdout, first.client)
  assert.ok(!readFileSync(database).includes('example/app#7'), 'the hub stored a raw pull request')

  write([...rows, withUsage({ row: claude.assistant({ text: 'Shipped.', at: `${night}T01:00:00.000Z` }), id: 'msg-2', output: 9 })])
  assert.deepEqual(await measure(), first)
})
