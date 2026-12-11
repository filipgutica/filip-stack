import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { createMachine, runCli } from './nightly-fixture.mjs'
import { releaseBeforeCutover, scriptAt } from './older-cli.mjs'
import { fieldGuidePluginRoot } from './plugin-paths.mjs'

// The release before setup existed: its installer copied the runner as a real folder.
const previousRelease = '22a16adc6ac92c5ec1935a9708071697f827d7e3'
// The last release that shipped the Memory bundle in its runner.
const scripts = (plugin) => join(plugin, 'skills/field-guide/scripts')
const current = fileURLToPath(fieldGuidePluginRoot)

const scratch = (t) => {
  const machine = createMachine()
  t.after(() => rmSync(machine.root, { recursive: true, force: true }))
  const units = join(machine.env.XDG_CONFIG_HOME, 'systemd/user')
  const data = join(machine.home, '.local/state/field-guide-hub')
  const managed = join(machine.home, '.config/field-guide-hub/config.json')
  for (const dir of [units, data, join(managed, '..')]) mkdirSync(dir, { recursive: true, mode: 0o700 })
  const status = join(machine.root, 'serve-status.json')
  const socket = join(data, 'hub.sock')
  writeFileSync(status, JSON.stringify({ TCP: { 8443: { HTTPS: true } }, Web: { 'hub.example.ts.net:8443': { Handlers: { '/': { Proxy: `unix:${socket}` } } } } }))
  writeFileSync(join(machine.bin, 'tailscale'), `#!/bin/sh\ncat "${status}"\n`)
  chmodSync(join(machine.bin, 'tailscale'), 0o755)
  const config = { host: 'hub.example.ts.net:8443', logins: ['user@example.com'], machines: { 'node-a': 'machine-a' }, socket, database: join(data, 'hub.db') }
  const configFile = join(machine.root, 'hub-config.json')
  writeFileSync(configFile, JSON.stringify(config))
  const run = async (script, ...args) => {
    const result = await runCli({ machine, script, args })
    assert.equal(result.status, 0, result.stderr || result.stdout)
    return JSON.parse(result.stdout)
  }
  const init = async () => run(join(scripts(current), 'field-guide.mjs'), 'init', '--repo-root', machine.personal, '--guide-root', machine.guideRoot)
  const setup = (plugin, ...args) => run(join(scripts(plugin), 'field-guide-hub.mjs'), 'setup', '--config', configFile, '--guide-root', machine.guideRoot, ...args)
  const join_ = (plugin, ...args) => run(join(scripts(plugin), 'field-guide.mjs'), 'hub', 'join', '--guide-root', machine.guideRoot, ...args)
  const dream = (plugin, ...args) => run(join(scripts(plugin), 'field-guide-dream.mjs'), ...args, '--guide-root', machine.guideRoot)
  const systemctl = () => (existsSync(machine.stubLog) ? readFileSync(machine.stubLog, 'utf8').split('\n').filter((line) => line.startsWith('systemctl')) : [])
  return { machine, units, data, config, managed, init, setup, join: join_, dream, systemctl }
}

// Two copies of the plugin, as two releases would install them, with different runner scripts.
const releases = (machine, versions) => versions.map((version) => {
  const copy = join(machine.root, `plugin-${version}`)
  cpSync(fileURLToPath(fieldGuidePluginRoot), copy, { recursive: true })
  const manifest = join(copy, '.claude-plugin/plugin.json')
  writeFileSync(manifest, JSON.stringify({ ...JSON.parse(readFileSync(manifest, 'utf8')), version }))
  writeFileSync(join(scripts(copy), 'hub-gate.mjs'), `${readFileSync(join(scripts(copy), 'hub-gate.mjs'), 'utf8')}// ${version}\n`)
  return copy
})

// A dev hub for the first sync of each join.
const devHub = (t) => new Promise((resolveStart, rejectStart) => {
  const child = spawn(process.execPath, [join(scripts(current), 'field-guide-hub.mjs'), 'serve', '--dev'], { stdio: ['ignore', 'pipe', 'inherit'] })
  t.after(() => child.kill())
  child.stdout.setEncoding('utf8').once('data', (line) => {
    const { url, stateDir } = JSON.parse(line)
    t.after(() => rmSync(stateDir, { recursive: true, force: true }))
    resolveStart(url)
  })
  child.on('error', rejectStart)
})

// The hub units, config, and hub.json an earlier install wrote by hand, as the service runs them.
// Releases before the cutover served the Memory page from `--ui-dir`; `serveArgs` replaces that.
const seedHub = ({ machine, units, config, managed, url, serveArgs = ['--ui-dir', join(machine.guideRoot, 'runner', 'hub-ui')] }) => {
  const q = (value) => `"${value}"`
  const runner = join(machine.guideRoot, 'runner')
  const exec = (command, ...args) => [process.execPath, join(runner, 'scripts/field-guide-hub.mjs'), command, '--config', managed, ...args].map(q).join(' ')
  const files = {
    [join(units, 'field-guide-hub.service')]: `[Unit]\nDescription=Field Guide hub\n\n[Service]\nType=exec\nExecStart=${exec('serve', ...serveArgs)}\nRestart=on-failure\n\n[Install]\nWantedBy=default.target\n`,
    [join(units, 'field-guide-hub-backup.service')]: `[Unit]\nDescription=Back up the Field Guide hub\n\n[Service]\nType=oneshot\nExecStart=${exec('backup', '--to', join(config.database, '..', 'backups'), '--keep', '7')}\n`,
    [join(units, 'field-guide-hub-backup.timer')]: '[Unit]\nDescription=Back up the Field Guide hub daily\n\n[Timer]\nOnCalendar=daily\nPersistent=true\n\n[Install]\nWantedBy=timers.target\n',
    [managed]: `${JSON.stringify(config, null, 2)}\n`,
    [join(machine.guideRoot, 'hub.json')]: `${JSON.stringify({ url }, null, 2)}\n`,
  }
  for (const [path, text] of Object.entries(files)) writeFileSync(path, text, { mode: 0o600 })
  // The timer was enabled when it was installed.
  mkdirSync(join(units, 'timers.target.wants'), { recursive: true })
  symlinkSync(join(units, 'field-guide-nightly.timer'), join(units, 'timers.target.wants/field-guide-nightly.timer'))
  return () => Object.entries(files).every(([path, text]) => readFileSync(path, 'utf8') === text)
}

test('an install from before setup is upgraded by install --if-installed, then setup rewrites only the hub unit, without --ui-dir, and restarts once', { skip: process.platform !== 'linux' }, async (t) => {
  const { machine, units, config, managed, setup, join: joinHub, dream, systemctl , init } = scratch(t)
  const url = await devHub(t)
  await init()
  const previous = await runCli({ machine, script: scriptAt({ commit: previousRelease, name: 'field-guide-dream.mjs' }), args: ['install', '--no-enable', '--guide-root', machine.guideRoot] })
  assert.equal(previous.status, 0, previous.stderr)
  const nightly = readFileSync(join(units, 'field-guide-nightly.service'), 'utf8')
  seedHub({ machine, units, config, managed, url })
  const hubUnit = join(units, 'field-guide-hub.service')
  const kept = Object.fromEntries([join(units, 'field-guide-hub-backup.service'), join(units, 'field-guide-hub-backup.timer'), managed, join(machine.guideRoot, 'hub.json')]
    .map((path) => [path, readFileSync(path, 'utf8')]))
  assert.ok(lstatSync(join(machine.guideRoot, 'runner')).isDirectory())

  // The older runner differs, so the refresh every update runs replaces it and starts the receipt.
  assert.equal((await dream(current, 'install', '--if-installed', '--no-enable')).status, 'installed')
  assert.equal(readFileSync(join(units, 'field-guide-nightly.service'), 'utf8'), nightly, 'the nightly unit text is unchanged')
  assert.ok(lstatSync(join(machine.guideRoot, 'runner')).isSymbolicLink())
  assert.deepEqual(systemctl(), [])

  // The old unit passes --ui-dir, which this release only ignores, so setup rewrites it and restarts once.
  const planned = await setup(current, '--dry-run')
  assert.deepEqual([planned.status, planned.action, planned.changed, planned.restart], ['dry-run', 'updated', [hubUnit], true])
  const updated = await setup(current)
  assert.deepEqual([updated.status, updated.restart, updated.route], ['updated', true, 'ready'])
  assert.doesNotMatch(readFileSync(hubUnit, 'utf8'), /--ui-dir/u)
  assert.equal(systemctl().filter((line) => line.endsWith('restart field-guide-hub.service')).length, 1)
  assert.equal((await setup(current)).status, 'current')
  const joined = await joinHub(current, '--url', url)
  assert.deepEqual([joined.result.hubConfig, joined.result.runner.status], ['current', 'current'])
  for (const [path, text] of Object.entries(kept)) assert.equal(readFileSync(path, 'utf8'), text, `${path} keeps its bytes`)
  assert.equal(systemctl().filter((line) => line.endsWith('restart field-guide-hub.service')).length, 1, 'no second restart')
})

test('a runner from before the receipt is adopted in place: only the receipt and the link change', { skip: process.platform !== 'linux' }, async (t) => {
  const { machine, units, config, managed, setup, join: joinHub, dream, systemctl , init } = scratch(t)
  const url = await devHub(t)
  await init()
  // The current scripts in the layout the previous installer wrote: a real runner folder, no receipt.
  await dream(current, 'install', '--no-enable')
  const runner = join(machine.guideRoot, 'runner')
  const folder = join(machine.guideRoot, readlinkSync(runner))
  rmSync(runner)
  cpSync(folder, runner, { recursive: true })
  for (const name of readdirSync(machine.guideRoot).filter((each) => each.startsWith('.runner-') || each === 'setup.json')) rmSync(join(machine.guideRoot, name), { recursive: true })
  const unchanged = seedHub({ machine, units, config, managed, url, serveArgs: [] })
  const before = readdirSync(machine.guideRoot).sort()

  assert.equal((await setup(current)).status, 'adopt')
  const after = readdirSync(machine.guideRoot).sort()
  assert.deepEqual(after.filter((name) => !before.includes(name)).map((name) => name.replace(/^\.runner-\w+$/u, '.runner-*')), ['.runner-*', 'setup.json'])
  assert.ok(lstatSync(runner).isSymbolicLink())
  assert.equal((await setup(current)).status, 'current')
  assert.equal((await joinHub(current, '--url', url)).result.runner.status, 'adopt')
  assert.equal((await joinHub(current, '--url', url)).result.runner.status, 'current')
  assert.ok(unchanged())
  assert.deepEqual(systemctl(), [])
})

test('setup and join upgrade from a newer plugin copy, keep the previous runner, roll back, hold, and resume', { skip: process.platform !== 'linux' }, async (t) => {
  const { machine, config, setup, join: joinHub, dream, systemctl , init } = scratch(t)
  const url = await devHub(t)
  await init()
  const [older, newer] = releases(machine, ['6.68.0', '6.69.0'])
  // The older release still ships the Memory bundle, which its runner, as that release laid it
  // out, keeps as hub-ui.
  mkdirSync(join(older, 'hub/ui'), { recursive: true })
  writeFileSync(join(older, 'hub/ui/manifest.json'), '{}\n')
  cpSync(scriptAt({ commit: releaseBeforeCutover, name: 'guide-runner.mjs' }), join(scripts(older), 'guide-runner.mjs'))
  const bundled = () => existsSync(join(machine.guideRoot, 'runner/hub-ui/manifest.json'))
  const release = () => JSON.parse(readFileSync(join(machine.guideRoot, 'setup.json'), 'utf8')).current.release
  const db = new DatabaseSync(config.database)
  db.exec('CREATE TABLE memory (id INTEGER PRIMARY KEY)')
  db.close()

  assert.equal((await joinHub(older, '--url', url)).result.runner.status, 'installed')
  assert.ok(bundled())
  assert.equal((await setup(older)).status, 'updated')
  assert.ok(systemctl().includes('systemctl --user restart field-guide-hub.service'))
  assert.equal((await joinHub(newer, '--url', url)).result.runner.status, 'upgraded')
  assert.equal(release(), '6.69.0')
  assert.ok(!bundled())
  assert.equal(readdirSync(machine.guideRoot).filter((name) => name.startsWith('.runner-')).length, 2, 'the previous runner is kept')
  // The runner change restarted the hub that runs from it, after a verified snapshot.
  assert.equal(systemctl().filter((line) => line.endsWith('restart field-guide-hub.service')).length, 2)
  assert.equal(readdirSync(join(config.database, '..', 'backups')).filter((name) => name.endsWith('.db')).length, 2)

  const rolled = await setup(newer, '--rollback')
  assert.deepEqual([rolled.status, rolled.release, rolled.replaced], ['held', '6.68.0', '6.69.0'])
  assert.equal(release(), '6.68.0')
  assert.ok(bundled(), 'the rollback restores the runner with its bundle')
  assert.equal((await setup(newer)).status, 'held')
  const removeHeld = await runCli({ machine, script: join(scripts(newer), 'field-guide-hub.mjs'), args: ['setup', '--remove', '--config', join(machine.root, 'hub-config.json'), '--guide-root', machine.guideRoot] })
  assert.match(removeHeld.stderr, /the runner install is held; run --resume before removing one of its roles/u)
  assert.ok(existsSync(join(machine.env.XDG_CONFIG_HOME, 'systemd/user/field-guide-hub.service')), 'a refused remove keeps the hub')
  assert.equal((await joinHub(newer, '--url', url)).result.runner.status, 'held')
  // install --if-installed is also what filip-stack update runs (scripts/host-config.mjs).
  assert.equal((await dream(newer, 'install', '--if-installed', '--no-enable')).status, 'held')
  assert.equal((await dream(newer, 'install')).status, 'held')
  assert.equal(release(), '6.68.0')

  assert.equal((await joinHub(newer, '--resume')).result.runner.status, 'upgraded')
  assert.equal(release(), '6.69.0')
  assert.equal((await setup(newer)).status, 'current')

  // A scheduled run from the installed runner records the release it ran with, and status prints it.
  await runCli({ machine, script: join(machine.guideRoot, 'runner/scripts/field-guide-dream.mjs'), args: ['run', '--if-due', '--guide-root', machine.guideRoot] })
  assert.equal((await dream(newer, 'status')).lastScheduled.release, '6.69.0')
})

test('hub leave --dry-run keeps hub.json, and hub leave removes only hub.json', async (t) => {
  const { machine } = scratch(t)
  const leave = (...args) => runCli({ machine, script: join(scripts(current), 'field-guide.mjs'), args: ['hub', 'leave', '--guide-root', machine.guideRoot, ...args] })
  for (const name of ['hub.json', 'sync-state.json']) writeFileSync(join(machine.guideRoot, name), '{}\n')
  assert.equal(JSON.parse((await leave('--dry-run')).stdout).result.status, 'dry-run')
  assert.ok(existsSync(join(machine.guideRoot, 'hub.json')))
  assert.equal(JSON.parse((await leave()).stdout).result.status, 'left')
  assert.deepEqual([existsSync(join(machine.guideRoot, 'hub.json')), existsSync(join(machine.guideRoot, 'sync-state.json'))], [false, true])
})

test('removing the hub stops it before its files go and keeps the runner the nightly timer uses; uninstall then removes it', { skip: process.platform !== 'linux' }, async (t) => {
  const { machine, units, managed, init, setup, dream, systemctl } = scratch(t)
  await init()
  await dream(current, 'install', '--no-enable')
  await setup(current)
  // Each systemctl call logs whether the hub unit file still exists.
  writeFileSync(join(machine.bin, 'systemctl'), `#!/bin/sh\nif [ -e "${join(units, 'field-guide-hub.service')}" ]; then f=present; else f=absent; fi\necho "systemctl $* ($f)" >> "${machine.stubLog}"\n`)
  const removed = await setup(current, '--remove')
  assert.deepEqual([removed.status, removed.retire], ['removed', 'sudo tailscale serve --https=8443 off'])
  assert.ok(systemctl().includes('systemctl --user disable --now field-guide-hub.service field-guide-hub-backup.timer (present)'), systemctl().join('\n'))
  assert.deepEqual(systemctl().filter((line) => line.includes('nightly')), [], 'the nightly timer the user turned off stays off')
  assert.deepEqual([existsSync(join(units, 'field-guide-hub.service')), existsSync(managed)], [false, false])
  assert.ok(existsSync(join(machine.guideRoot, 'runner/scripts/field-guide-dream.mjs')))
  await dream(current, 'uninstall')
  assert.deepEqual(readdirSync(machine.guideRoot).filter((name) => /runner|setup\.json/u.test(name)), [])
})
