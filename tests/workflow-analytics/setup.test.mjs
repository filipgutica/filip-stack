import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, cpSync, rmSync, symlinkSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { faultPreload, runCli } from '../field-guide/nightly-fixture.mjs'
import { plugin, scratch } from './client-fixture.mjs'
import { treeHash } from '../../plugins/workflow-analytics/scripts/runner-install.mjs'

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
  const configure = (overrides = {}) => writeFileSync(config, JSON.stringify({
    host: 'hub.example.ts.net:8443', logins: ['user@example.com'], machines: { n1: 'machine-a' }, socket, database: join(data, 'hub.db'), ...overrides,
  }))
  configure()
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
  return { machine, data, socket, units, status, log, serve, hub, configure, fieldGuideIntact }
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

const hubJson = (hub) => async (...args) => {
  const result = await hub(...args)
  assert.equal(result.status, 0, result.stderr)
  return JSON.parse(result.stdout)
}

test('hub setup refuses a config whose database or socket is a path setup manages, or holds a control character', async (t) => {
  const { machine, data, socket, units, serve, hub, configure } = hubMachine(t)
  const [copy] = releases(machine, ['6.67.0'])
  serve({})
  // However a path spells it, through a link (even one whose target is not there yet) or a `.`.
  symlinkSync(units, join(machine.root, 'units-link'))
  symlinkSync(join(data, 'runner'), join(machine.root, 'runner-link'))
  // `units-link/..` is the folder above the units, not the machine root, so this link names the units.
  symlinkSync('units-link/../user', join(machine.root, 'units-again'))
  for (const [field, value] of [['database', join(machine.root, 'units-again/workflow-analytics-hub.service')], ['database', `${units}/./workflow-analytics-hub.service`], ['database', join(machine.root, 'units-link/workflow-analytics-hub-backup.timer')],
    ['socket', join(machine.root, 'runner-link/hub.sock')], ['database', join(data, 'config.json')], ['socket', join(data, 'backups/hub.sock')], ['socket', join(data, 'setup.json')], ['socket', join(data, 'runner/hub.sock')], ['database', socket]]) {
    configure({ [field]: value })
    assert.match((await hub(copy, 'setup')).stderr, /must not be a path that setup manages|must differ/u, `${field} ${value}`)
  }
  for (const overrides of [{ database: join(data, 'hub\x7f.db') }, { socket: join(data, 'x'.repeat(120)) }, { database: `${data}/../hub-data/hub.db` }]) {
    configure(overrides)
    assert.match((await hub(copy, 'setup')).stderr, /control characters|at most 107 bytes|must not contain a \.\. segment/u)
  }
  assert.equal(existsSync(data), false)
  configure()
  for (const dir of [data, join(machine.root, 'sockets')]) {
    mkdirSync(dir, { mode: 0o755 })
    chmodSync(dir, 0o755)
    configure(dir === data ? {} : { socket: join(dir, 'hub.sock') })
    assert.match((await hub(copy, 'setup', '--dry-run')).stderr, /no one else can enter/u)
    chmodSync(dir, 0o700)
  }
})

test('hub Serve check reads foreground sessions, services, and every name on the port', async (t) => {
  const { machine, socket, serve, hub } = hubMachine(t)
  const [copy] = releases(machine, ['6.67.0'])
  const target = `unix:${socket}`
  const taken = [
    { Web: { 'node.tailnet-example.ts.net:8443': { Handlers: { '/': { Proxy: 'unix:/synthetic/other.sock' } } } } },
    { TCP: { 8443: { TCPForward: '127.0.0.1:9000' } } },
    { ...route(target), TCP: { 8443: { HTTPS: true, TerminateTLS: 'x' } } },
    { TCP: { 8443: { HTTPS: true } }, Web: { 'hub.example.ts.net:8443': { Handlers: { '/': { Proxy: target }, '/other': { Proxy: target } } } } },
    { TCP: { 8443: { HTTPS: true } }, Web: { 'hub.example.ts.net:8443': { Handlers: { '/': { Path: '/srv' } } } } },
    { Foreground: { session: route('unix:/synthetic/other.sock') } },
    // Only the background config can be this hub's route; `serve --https=<port> off` retires no other.
    { Foreground: { session: route(target) } },
    { Services: { 'svc:hub': route(target) } },
    { ...route(target), Foreground: { session: route('unix:/synthetic/other.sock') } },
    { ...route(target), Services: { 'svc:web': route('unix:/synthetic/other.sock') } },
    { ...route(target), Web: { ...route(target).Web, 'node.tailnet-example.ts.net:8443': {} } },
  ]
  for (const status of taken) {
    serve(status)
    assert.match((await hub(copy, 'setup', '--dry-run')).stderr, /already serves another target/u, JSON.stringify(status))
  }
  serve({ Services: { 'svc:web': { AllowFunnel: { 'web.tailnet-example.ts.net:443': true } } } })
  assert.match((await hub(copy, 'setup', '--dry-run')).stderr, /Funnel is on/u)
  // The gate accepts only the configured host, so this hub's route under another name is not ready.
  serve({ Web: { 'node.tailnet-example.ts.net:8443': { Handlers: { '/': { Proxy: target } } } }, TCP: { 8443: { HTTPS: true } } })
  assert.match((await hub(copy, 'setup', '--dry-run')).stderr, /serves this hub under another name/u)
  serve(route(target))
  assert.equal((await hubJson(hub)(copy, 'setup', '--dry-run')).route, 'ready')
})

test('hub remove prints the route to retire only when it belongs to this hub; drop and backup refuse what they do not own', async (t) => {
  const { machine, data, socket, serve, hub } = hubMachine(t)
  const [copy] = releases(machine, ['6.67.0'])
  const json = hubJson(hub)
  serve({})
  await json(copy, 'setup')
  assert.match((await hub(copy, 'backup')).stderr, /must exist as a regular file/u)
  assert.match((await hub(copy, 'drop', '--machine', 'machine-a')).stderr, /must exist as a regular file/u)
  assert.equal(existsSync(join(data, 'hub.db')), false)
  const db = new DatabaseSync(join(data, 'hub.db'))
  db.exec(`CREATE TABLE ingest_ledger (machine TEXT, date TEXT, rows TEXT); CREATE TABLE ingest_metrics (machine TEXT, date TEXT, metrics TEXT);
    CREATE TABLE ingest_machines (machine TEXT, pushed_at TEXT); INSERT INTO ingest_ledger VALUES ('machine-a', '2026-12-01', '[]'), ('machine-b', '2026-12-01', '[]')`)
  db.close()
  assert.deepEqual(await json(copy, 'drop', '--machine', 'machine-a'), { status: 'dropped', machine: 'machine-a', days: 1 })
  assert.deepEqual(await json(copy, 'drop', '--machine', 'machine-a'), { status: 'dropped', machine: 'machine-a', days: 0 })
  chmodSync(data, 0o755)
  assert.match((await hub(copy, 'drop', '--machine', 'machine-a')).stderr, /no one else can enter/u)
  chmodSync(data, 0o700)
  await json(copy, 'backup')
  writeFileSync(join(data, 'backups', 'analytics-keep-me.db'), 'not a snapshot')
  for (let index = 0; index < 8; index += 1) await json(copy, 'backup')
  assert.equal(readdirSync(join(data, 'backups')).length, 8)
  assert.ok(existsSync(join(data, 'backups', 'analytics-keep-me.db')))
  serve(route('unix:/synthetic/other.sock'))
  const kept = await json(copy, 'setup', '--remove')
  assert.deepEqual([kept.retire, kept.route], [undefined, 'taken'])
  serve({})
  await json(copy, 'setup')
  serve(route(`unix:${socket}`))
  const restore = failSystemctl(machine, 'disable')
  assert.match((await hub(copy, 'setup', '--remove')).stderr, /systemctl disable --now workflow-analytics-hub\.service .* failed/u)
  restore()
  assert.equal((await json(copy, 'setup', '--remove')).retire, 'sudo tailscale serve --https=8443 off')
})

test('hub activation backs up the database its recorded config names, and a rollback needs no backup', async (t) => {
  const { machine, data, serve, hub, configure } = hubMachine(t)
  const [older, newer] = releases(machine, ['6.66.0', '6.67.1'])
  const json = hubJson(hub)
  const receipt = () => JSON.parse(readFileSync(join(data, 'setup.json'), 'utf8'))
  const database = (bundle) => JSON.parse(bundle.files[join(data, 'config.json')]).database
  serve({})
  await json(older, 'setup')
  new DatabaseSync(join(data, 'hub.db')).close()
  const killed = await runCli({
    machine, preload: faultPreload, env: { FG_FAULT_ROOT: data, FG_CRASH_AFTER_RENAME: 'setup.json' },
    script: join(newer, 'scripts/workflow-analytics-hub.mjs'), args: ['setup', '--config', join(machine.root, 'hub-config.json')],
  })
  assert.equal(killed.status, 86)
  // The retry names a database that cannot be backed up. The recorded upgrade still finishes with
  // its own database; only the retry's own change fails.
  mkdirSync(join(data, 'moved.db'))
  configure({ database: join(data, 'moved.db') })
  assert.match((await hub(newer, 'setup')).stderr, /must exist as a regular file/u)
  assert.deepEqual([database(receipt().current), receipt().current.release, database(receipt().pending.next)], [join(data, 'hub.db'), '6.67.1', join(data, 'moved.db')])
  assert.deepEqual(held(await json(newer, 'setup', '--rollback')), { status: 'held', release: '6.67.1', replaced: '6.67.1' })
  assert.equal(database(receipt().current), join(data, 'hub.db'))
  // When the database cannot be backed up at all, the way back still works.
  configure()
  rmSync(join(data, 'hub.db'))
  mkdirSync(join(data, 'hub.db'))
  assert.match((await hub(newer, 'setup', '--resume')).stderr, /must exist as a regular file/u)
  assert.equal((await json(newer, 'setup', '--rollback')).status, 'held')
})

test('a receipt is trusted only after its runners and paths check out, and remove deletes only the caller paths', async (t) => {
  const { machine, root } = scratch(t)
  const [copy] = releases(machine, ['6.67.0'])
  const run = (...args) => runCli({ machine, script: join(copy, 'scripts/workflow-analytics.mjs'), args: [...args, '--root', root] })
  const setup = () => run('setup', '--source', machine.personal, '--no-enable')
  assert.equal((await setup()).status, 0)
  const path = join(root, 'setup.json')
  const saved = JSON.parse(readFileSync(path, 'utf8'))
  const outside = join(machine.root, 'outside.txt')
  writeFileSync(outside, 'keep')
  const tampered = [
    [{ ...saved, current: { ...saved.current, runner: '../outside' } }, /invalid runner folder/u],
    [{ ...saved, current: { ...saved.current, units: { [outside]: 'x' } } }, /does not own/u],
    [{ ...saved, held: true, current: null }, /held but names no runner/u],
    [{ ...saved, pending: { previous: null, held: false } }, /setup\.json is invalid/u],
    [{ ...saved, pending: { next: saved.current, held: false } }, /setup\.json is invalid/u],
    [{ ...saved, pending: { next: saved.current, previous: null, held: 'no' } }, /setup\.json is invalid/u],
    [{ ...saved, current: { ...saved.current, enabled: 'yes' } }, /names an invalid runner/u],
  ]
  for (const [receipt, message] of tampered) {
    writeFileSync(path, JSON.stringify(receipt))
    assert.match((await setup()).stderr, message)
    // Refused before anything switched: the receipt is as it was.
    assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), receipt)
  }
  writeFileSync(path, JSON.stringify(saved))
  writeFileSync(join(root, saved.current.runner, 'scripts/extra.mjs'), '')
  assert.match((await setup()).stderr, /no longer matches setup\.json/u)
  rmSync(join(root, saved.current.runner, 'scripts/extra.mjs'))
  symlinkSync(outside, join(root, saved.current.runner, 'scripts/link.mjs'))
  assert.match((await setup()).stderr, /not links/u)
  writeFileSync(path, JSON.stringify({ ...saved, current: { ...saved.current, units: { [outside]: 'x' } } }))
  assert.equal((await run('setup', '--remove', '--no-enable')).status, 0)
  assert.equal(readFileSync(outside, 'utf8'), 'keep')
})

test('an adopted runner keeps its unit text for rollback, and an upgrade killed after it was recorded is finished by the next run', async (t) => {
  const { machine, root } = scratch(t)
  const [older, newer, newest, latest] = releases(machine, ['6.66.0', '6.67.1', '6.68.0', '6.69.0'])
  const run = runFrom(machine)
  const client = (copy, ...args) => run({ copy, script: 'workflow-analytics.mjs', args: [...args, '--root', root] })
  const setup = (copy, ...args) => client(copy, 'setup', '--source', machine.personal, ...args)
  const receipt = () => JSON.parse(readFileSync(join(root, 'setup.json'), 'utf8'))
  const unit = join(machine.env.XDG_CONFIG_HOME, 'systemd/user/workflow-analytics.service')
  await setup(older, '--no-enable')
  // An install from before the receipt: no setup.json, and a unit text no current release writes.
  rmSync(join(root, 'setup.json'))
  const legacy = '[Service]\nExecStart=/synthetic/legacy\n'
  writeFileSync(unit, legacy)
  assert.equal((await setup(newer, '--no-enable')).status, 'upgraded')
  // The adopted runner's timer state is unknown, so a state recorded without the timer stops it.
  assert.ok(readFileSync(machine.stubLog, 'utf8').includes('systemctl --user disable --now workflow-analytics.timer'))
  assert.notEqual(readFileSync(unit, 'utf8'), legacy)
  assert.equal((await client(newer, 'setup', '--rollback', '--no-enable')).release, '6.66.0')
  assert.equal(readFileSync(unit, 'utf8'), legacy)
  assert.equal((await setup(newer, '--resume', '--no-enable')).status, 'upgraded')

  // Killed right after the transition is recorded: the link has not moved and no unit is written.
  const before = { runner: readlinkSync(join(root, 'runner')), unit: readFileSync(unit, 'utf8') }
  const killed = await runCli({
    machine, preload: faultPreload, env: { FG_FAULT_ROOT: root, FG_CRASH_AFTER_RENAME: 'setup.json' },
    script: join(newest, 'scripts/workflow-analytics.mjs'), args: ['setup', '--source', machine.personal, '--root', root],
  })
  assert.equal(killed.status, 86)
  const recorded = receipt().pending
  assert.deepEqual([recorded.next.release, recorded.previous.release], ['6.68.0', '6.67.1'])
  assert.deepEqual({ runner: readlinkSync(join(root, 'runner')), unit: readFileSync(unit, 'utf8') }, before)
  // The next run, from a newer copy still, finishes the recorded transition before it upgrades.
  assert.equal((await setup(latest)).status, 'upgraded')
  assert.deepEqual([receipt().pending, receipt().current.release, receipt().previous.runner], [null, '6.69.0', recorded.next.runner])
})

test('a second setup that enables a timer set up with --no-enable enables it', async (t) => {
  const { machine, root } = scratch(t)
  const [copy] = releases(machine, ['6.67.0'])
  const run = runFrom(machine)
  const setup = (...args) => run({ copy, script: 'workflow-analytics.mjs', args: ['setup', '--source', machine.personal, '--root', root, ...args] })
  await setup('--no-enable')
  assert.equal(existsSync(machine.stubLog), false)
  assert.equal((await setup()).status, 'updated')
  assert.ok(readFileSync(machine.stubLog, 'utf8').includes('systemctl --user enable --now workflow-analytics.timer'))
  assert.equal((await setup()).status, 'current')
})

// Each setup run can be killed right after it records its transition in setup.json.
const killedRun = ({ machine, root }) => (copy, ...args) => runCli({
  machine, preload: faultPreload, env: { FG_FAULT_ROOT: root, FG_CRASH_AFTER_RENAME: 'setup.json' },
  script: join(copy, 'scripts/workflow-analytics.mjs'), args: [...args, '--root', root],
})
const failSystemctl = (machine, verb) => {
  const path = join(machine.bin, 'systemctl')
  const working = readFileSync(path, 'utf8')
  writeFileSync(path, working.replace('#!/bin/sh\n', `#!/bin/sh\ncase "$*" in *" ${verb} "*) exit 1;; esac\n`))
  return () => writeFileSync(path, working)
}

test('--rollback finishes a pending rollback without rolling forward, and records an undo before it switches', async (t) => {
  const { machine, root } = scratch(t)
  const [older, newer, newest] = releases(machine, ['6.66.0', '6.67.1', '6.68.0'])
  const client = (copy, ...args) => runFrom(machine)({ copy, script: 'workflow-analytics.mjs', args: [...args, '--root', root] })
  const killed = killedRun({ machine, root })
  const receipt = () => JSON.parse(readFileSync(join(root, 'setup.json'), 'utf8'))
  await client(older, 'setup', '--source', machine.personal, '--no-enable')
  await client(newer, 'setup', '--source', machine.personal, '--no-enable')
  assert.equal((await killed(newer, 'setup', '--rollback')).status, 86)
  assert.deepEqual(held(await client(newer, 'setup', '--rollback')), { status: 'held', release: '6.66.0', replaced: '6.67.1' })
  assert.equal(runnerRelease(root), '6.66.0')

  // An upgrade whose activation fails stays pending; --rollback undoes it, and the undo is recorded first.
  const restore = failSystemctl(machine, 'enable')
  const failed = await runCli({ machine, script: join(newest, 'scripts/workflow-analytics.mjs'), args: ['setup', '--resume', '--source', machine.personal, '--root', root] })
  assert.match(failed.stderr, /could not enable the hourly timer/u)
  assert.equal((await killed(newest, 'setup', '--rollback')).status, 86)
  assert.deepEqual([receipt().pending.held, receipt().pending.next.release], [true, '6.66.0'])
  assert.deepEqual(held(await client(newest, 'setup', '--rollback')), { status: 'held', release: '6.66.0', replaced: '6.68.0' })
  assert.deepEqual([runnerRelease(root), receipt().pending], ['6.66.0', null])
  restore()
})

test('a timer stop that fails fails rollback and remove, and an unknown timer flag is left as it was', async (t) => {
  const { machine, root } = scratch(t)
  const [older, newer] = releases(machine, ['6.66.0', '6.67.1'])
  const client = (...args) => runCli({ machine, script: join(newer, 'scripts/workflow-analytics.mjs'), args: [...args, '--root', root] })
  const receipt = () => JSON.parse(readFileSync(join(root, 'setup.json'), 'utf8'))
  assert.equal((await runFrom(machine)({ copy: older, script: 'workflow-analytics.mjs', args: ['setup', '--source', machine.personal, '--no-enable', '--root', root] })).status, 'installed')
  assert.equal((await client('setup', '--source', machine.personal)).status, 0)
  const restore = failSystemctl(machine, 'disable')
  assert.match((await client('setup', '--remove', '--no-enable')).stderr, /could not stop the hourly timer/u)
  assert.match((await client('setup', '--rollback')).stderr, /could not stop the hourly timer/u)
  assert.deepEqual([receipt().pending.held, receipt().current.release], [true, '6.67.1'])
  restore()
  rmSync(machine.stubLog)
  // The release rolled back to was set up with --no-enable, so its timer is turned off, whatever
  // this run's flags say.
  assert.equal((await client('setup', '--rollback')).status, 0)
  assert.deepEqual(readFileSync(machine.stubLog, 'utf8').trim().split('\n'), ['systemctl --user disable --now workflow-analytics.timer'])

  // A runner from before the receipt has an unknown flag: restoring it over an enabled timer keeps
  // the timer on, and remove stops it.
  rmSync(join(root, 'setup.json'))
  assert.equal((await client('setup', '--source', machine.personal)).status, 0)
  rmSync(machine.stubLog)
  assert.equal((await client('setup', '--rollback', '--no-enable')).status, 0)
  assert.equal(receipt().current.enabled, null)
  assert.ok(readFileSync(machine.stubLog, 'utf8').includes('systemctl --user enable --now workflow-analytics.timer'))
  assert.ok(!readFileSync(machine.stubLog, 'utf8').includes('disable'))
  assert.equal((await client('setup', '--remove', '--no-enable')).status, 0)
  assert.ok(readFileSync(machine.stubLog, 'utf8').includes('systemctl --user disable --now workflow-analytics.timer'))
})

test('a retry without --hub finishes a recorded setup that names hub.json', async (t) => {
  const { machine, root } = scratch(t)
  const copy = fileURLToPath(plugin)
  const killed = await killedRun({ machine, root })(copy, 'setup', '--hub', 'https://hub.example.ts.net', '--source', machine.personal, '--no-enable')
  assert.equal(killed.status, 86)
  const retry = await runCli({ machine, script: join(copy, 'scripts/workflow-analytics.mjs'), args: ['setup', '--source', machine.personal, '--no-enable', '--root', root] })
  assert.equal(retry.status, 0, retry.stderr)
  assert.equal(JSON.parse(retry.stdout).hub.url, 'https://hub.example.ts.net')
  assert.equal(JSON.parse(readFileSync(join(root, 'hub.json'), 'utf8')).url, 'https://hub.example.ts.net')
})

test('remove skips the timer stop when the settled receipt says the timer was never on', async (t) => {
  const { machine, root, cli } = scratch(t)
  await cli('setup', '--source', machine.personal, '--no-enable')
  const restore = failSystemctl(machine, 'disable')
  assert.equal((await cli('setup', '--remove', '--no-enable')).status, 'removed')
  restore()
})

test('a runner tree hash refuses a link in any segment of a part, a part that is a file, and special files', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'wa-tree-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  mkdirSync(join(dir, 'real/ui'), { recursive: true })
  symlinkSync(join(dir, 'real'), join(dir, 'hub'))
  assert.throws(() => treeHash({ dir, parts: ['hub/ui'] }), /must be a folder/u)
  writeFileSync(join(dir, 'scripts'), '')
  assert.throws(() => treeHash({ dir, parts: ['scripts'] }), /must be a folder/u)
  mkdirSync(join(dir, 'defaults'))
  assert.equal(spawnSync('mkfifo', [join(dir, 'defaults/pipe')]).status, 0)
  assert.throws(() => treeHash({ dir, parts: ['defaults'] }), /only files and folders/u)
})
