import assert from 'node:assert/strict'
import { chmodSync, cpSync, rmSync, existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { runCli } from '../field-guide/nightly-fixture.mjs'
import { plugin, scratch } from './client-fixture.mjs'

process.env.TZ = 'UTC'

// Two copies of the plugin, as two releases would install them.
const releases = (machine, versions) => versions.map((version) => {
  const copy = join(machine.root, `plugin-${version}`)
  cpSync(fileURLToPath(plugin), copy, { recursive: true })
  const manifest = join(copy, '.claude-plugin/plugin.json')
  writeFileSync(manifest, JSON.stringify({ ...JSON.parse(readFileSync(manifest, 'utf8')), version }))
  return copy
})

const runFrom = (machine) => async ({ copy, script, args }) => {
  const result = await runCli({ machine, script: join(copy, 'scripts', script), args })
  assert.equal(result.status, 0, result.stderr)
  return JSON.parse(result.stdout)
}

const held = ({ status, release, replaced }) => ({ status, release, replaced })
const runnerRelease = (root) => JSON.parse(readFileSync(join(root, 'runner/.claude-plugin/plugin.json'), 'utf8')).version

test('client setup upgrades through its receipt, keeps the previous runner, rolls back, holds, and resumes', async (t) => {
  const { machine, root } = scratch(t)
  const [older, newer] = releases(machine, ['6.66.0', '6.67.1'])
  const run = runFrom(machine)
  const client = (copy, ...args) => run({ copy, script: 'workflow-analytics.mjs', args: [...args, '--root', root] })
  const setup = (copy, ...args) => client(copy, 'setup', '--source', machine.personal, '--no-enable', ...args)
  assert.equal((await setup(older)).status, 'installed')
  assert.equal((await setup(older)).status, 'current')
  const dry = await setup(newer, '--dry-run')
  assert.deepEqual([dry.status, dry.action, dry.previous], ['dry-run', 'upgraded', '6.66.0'])
  assert.equal(runnerRelease(root), '6.66.0')
  assert.equal((await setup(newer)).status, 'upgraded')
  assert.equal(runnerRelease(root), '6.67.1')
  assert.equal(readdirSync(root).filter((name) => name.startsWith('.runner-')).length, 2)
  assert.deepEqual(held(await client(newer, 'setup', '--rollback', '--no-enable')), { status: 'held', release: '6.66.0', replaced: '6.67.1' })
  assert.equal(runnerRelease(root), '6.66.0')
  assert.equal((await setup(newer)).status, 'held')
  assert.equal(runnerRelease(root), '6.66.0')
  assert.deepEqual([(await client(newer, 'status')).status, (await client(newer, 'status')).previousRelease], ['held', '6.67.1'])
  assert.equal((await setup(newer, '--resume')).status, 'upgraded')
  assert.equal(runnerRelease(root), '6.67.1')
  await runCli({ machine, script: join(root, 'runner/scripts/workflow-analytics.mjs'), args: ['collect', '--if-due', '--root', root] })
  assert.equal((await client(newer, 'status')).lastCollect.release, '6.67.1')
})

test('client setup applied twice and removed leaves no file behind', async (t) => {
  const { machine, root, cli, setup } = scratch(t)
  await setup()
  assert.equal((await setup()).status, 'current')
  const units = join(machine.env.XDG_CONFIG_HOME, 'systemd/user')
  assert.deepEqual((await cli('setup', '--remove', '--no-enable', '--dry-run')).status, 'dry-run')
  assert.ok(existsSync(join(root, 'setup.json')))
  const removed = await cli('setup', '--remove', '--no-enable')
  assert.deepEqual([removed.status, removed.kept], ['removed', []])
  assert.equal(existsSync(root), false)
  assert.deepEqual(readdirSync(units), [])
})

const hubMachine = (t) => {
  const { machine } = scratch(t)
  const data = join(machine.root, 'analytics-hub')
  const config = join(machine.root, 'hub-config.json')
  const socket = join(data, 'hub.sock')
  writeFileSync(config, JSON.stringify({ host: 'hub.example.ts.net:8443', logins: ['user@example.com'], machines: { n1: 'machine-a' }, socket, database: join(data, 'hub.db') }))
  const status = join(machine.root, 'serve-status.json')
  const tailscale = join(machine.bin, 'tailscale')
  writeFileSync(tailscale, `#!/bin/sh\necho "tailscale $*" >> "${machine.stubLog}"\ncat "${status}"\n`)
  chmodSync(tailscale, 0o755)
  const units = join(machine.env.XDG_CONFIG_HOME, 'systemd/user')
  mkdirSync(units, { recursive: true })
  const fieldGuide = { 'field-guide-hub.service': '[Service]\nExecStart=/bin/true\n', 'field-guide-hub-backup.timer': '[Timer]\nOnCalendar=daily\n' }
  for (const [name, text] of Object.entries(fieldGuide)) writeFileSync(join(units, name), text)
  const log = () => (existsSync(machine.stubLog) ? readFileSync(machine.stubLog, 'utf8').trim().split('\n') : [])
  const serve = (value) => writeFileSync(status, JSON.stringify(value))
  const hub = (copy, ...args) => runCli({ machine, script: join(copy, 'scripts/workflow-analytics-hub.mjs'), args: [...args, '--config', config] })
  const fieldGuideIntact = () => Object.entries(fieldGuide).every(([name, text]) => readFileSync(join(units, name), 'utf8') === text)
  return { machine, data, socket, units, status, log, serve, hub, fieldGuideIntact }
}

const route = (target) => ({ TCP: { 8443: { HTTPS: true } }, Web: { 'hub.example.ts.net:8443': { Handlers: { '/': { Proxy: target } } } } })

test('hub setup refuses Funnel and a port that serves another target before it writes anything', async (t) => {
  const { machine, data, serve, hub } = hubMachine(t)
  const [copy] = releases(machine, ['6.67.0'])
  serve({ AllowFunnel: { 'hub.example.ts.net:443': true } })
  assert.match((await hub(copy, 'setup', '--dry-run')).stderr, /Funnel is on/u)
  serve({ Foreground: { session: { AllowFunnel: { 'hub.example.ts.net:8443': true } } } })
  assert.match((await hub(copy, 'setup')).stderr, /Funnel is on/u)
  serve(route('unix:/synthetic/field-guide-hub.sock'))
  assert.match((await hub(copy, 'setup')).stderr, /port 8443 already serves another target/u)
  assert.equal(existsSync(data), false)
})

test('hub setup prints the Serve command, restarts only on change, keeps the previous bundle, and removes only its own files', async (t) => {
  const { machine, data, socket, units, status, log, serve, hub, fieldGuideIntact } = hubMachine(t)
  const [older, newer] = releases(machine, ['6.66.0', '6.67.1'])
  const json = async (copy, ...args) => {
    const result = await hub(copy, ...args)
    assert.equal(result.status, 0, result.stderr)
    return JSON.parse(result.stdout)
  }
  serve({})
  const installed = await json(older, 'setup')
  assert.deepEqual([installed.status, installed.route, installed.command], ['installed', 'missing', `sudo tailscale serve --bg --https=8443 unix:${socket}`])
  assert.ok(log().includes('systemctl --user restart workflow-analytics-hub.service'))
  assert.ok(existsSync(join(data, 'runner/hub/ui/manifest.json')))
  const service = readFileSync(join(units, 'workflow-analytics-hub.service'), 'utf8')
  assert.ok(service.includes(`"serve" "--ui-dir" "${join(data, 'runner/hub/ui')}" "--config" "${join(data, 'config.json')}"`))
  serve(route(`unix:${socket}`))
  const calls = log().length
  assert.deepEqual([(await json(older, 'setup')).status, (await json(older, 'setup')).route], ['current', 'ready'])
  assert.deepEqual(log().slice(calls), ['tailscale serve status --json', 'tailscale serve status --json'])

  const db = new DatabaseSync(join(data, 'hub.db'))
  db.exec('CREATE TABLE kept (value TEXT); INSERT INTO kept VALUES (1)')
  db.close()
  assert.equal((await json(newer, 'setup')).status, 'upgraded')
  assert.equal(runnerRelease(data), '6.67.1')
  assert.equal(readdirSync(join(data, 'backups')).length, 1)
  rmSync(status)
  assert.match((await hub(newer, 'setup')).stderr, /could not read the Tailscale Serve status/u)
  assert.deepEqual(held(await json(newer, 'setup', '--rollback')), { status: 'held', release: '6.66.0', replaced: '6.67.1' })
  serve(route(`unix:${socket}`))
  assert.equal((await json(newer, 'setup')).status, 'held')
  assert.equal(runnerRelease(data), '6.66.0')
  for (let index = 0; index < 7; index += 1) await json(newer, 'backup')
  assert.equal(readdirSync(join(data, 'backups')).length, 7)

  assert.ok(log().every((line) => !line.startsWith('tailscale') || line === 'tailscale serve status --json'))
  const removed = await json(newer, 'setup', '--remove')
  assert.deepEqual([removed.status, removed.retire, removed.kept], ['removed', 'sudo tailscale serve --https=8443 off', ['backups', 'hub.db']])
  assert.deepEqual(readdirSync(units).sort(), ['field-guide-hub-backup.timer', 'field-guide-hub.service'])
  assert.ok(fieldGuideIntact())
})
