import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { runCli, startEndpoint, writeConfig } from '../field-guide/nightly-fixture.mjs'
import privateStrings from './private-strings.json' with { type: 'json' }

import { date, night, plantPrivateStrings, plugin, scratch, session } from './client-fixture.mjs'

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
  const { machine, cli, setup } = scratch(t)
  const endpoint = await startEndpoint()
  t.after(endpoint.close)
  writeConfig({ machine, endpoint: endpoint.url, extra: { reportHour: 0 } })
  session({ machine, text: 'Check the workflow. Sol-loop round 1.' })
  session({ machine, text: 'Implement the workflow change.', role: 'implementation' })
  await setup()
  const printed = await cli('print', '--night', night)
  const probe = await runCli({ machine, args: ['probe', '--guide-root', machine.guideRoot] })
  assert.equal(JSON.parse(probe.stdout).claude.ok, true)
  const result = await runCli({ machine, args: ['run', '--night', night, '--guide-root', machine.guideRoot] })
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
