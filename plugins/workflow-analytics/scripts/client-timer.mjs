import { spawnSync } from 'node:child_process'
import { existsSync, lstatSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, isAbsolute, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { readJson } from './client-files.mjs'
import { collectorRelease } from './dream-wire-schema.mjs'
import { installRunner } from './runner-install.mjs'

/** The stamped plugin version of a bundle folder, or `unknown`. */
export const bundleRelease = (dir) => {
  const version = readJson(join(dir, '.claude-plugin/plugin.json'))?.version
  return collectorRelease(version) ? version : 'unknown'
}

const pluginRoot = fileURLToPath(new URL('..', import.meta.url))
/** This plugin copy as the source of a runner. */
export const pluginSource = () => ({ dir: pluginRoot, release: bundleRelease(pluginRoot) })

const name = 'workflow-analytics'
export const runnerParts = ['scripts', 'defaults', '.claude-plugin']
const label = 'dev.workflow-analytics'
const systemdQuote = (value) => JSON.stringify(value.replace(/%/gu, '%%'))
export const systemdArgument = (value) => systemdQuote(value.replace(/\$/gu, '$$$$'))
const xml = (value) => value.replace(/[&<>"']/gu, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[char])
const launchCommand = '"$1" "$2" collect --if-due --root "$3"; exec "$1" "$2" push --root "$3"'

// The first folder on the setup shell's PATH that holds `name`.
const folderOf = (name) => (process.env.PATH ?? '').split(delimiter).find((entry) => isAbsolute(entry) && existsSync(join(entry, name)))

// Node's folder, git's and gh's (escaped fixes read GitHub through gh), and the system folders.
const timerPath = () => [...new Set([dirname(process.execPath), folderOf('git'), folderOf('gh'), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'].filter(Boolean))].join(delimiter)

const timerFor = ({ root, enable }) => {
  const node = process.execPath
  const script = join(root, 'runner/scripts/workflow-analytics.mjs')
  const env = ['CLAUDE_CONFIG_DIR', 'CODEX_HOME'].filter((key) => process.env[key]).map((key) => [key, process.env[key]])
  env.push(['PATH', timerPath()])
  const systemdRoot = process.env.XDG_CONFIG_HOME || join(homedir(), '.config')
  if ([root, node, systemdRoot, homedir(), ...env.map(([, value]) => value)].some((value) => /[\x00-\x1f\x7f]/u.test(value))) {
    throw new Error('timer paths and environment values must not contain control characters')
  }
  if (process.platform === 'darwin') {
    const target = `gui/${process.getuid()}`
    const [file, other] = [enable, !enable].map((active) => join(active ? join(homedir(), 'Library/LaunchAgents') : join(root, 'timer'), `${label}.plist`))
    const args = ['/bin/sh', '-c', launchCommand, label, node, script, root]
    return {
      files: [[file, [
        '<?xml version="1.0" encoding="UTF-8"?>', '<plist version="1.0"><dict>',
        `<key>Label</key><string>${label}</string>`,
        `<key>ProgramArguments</key><array>${args.map((arg) => `<string>${xml(arg)}</string>`).join('')}</array>`,
        `<key>EnvironmentVariables</key><dict>${env.map(([key, value]) => `<key>${key}</key><string>${xml(value)}</string>`).join('')}</dict>`,
        '<key>StartInterval</key><integer>3600</integer>', '<key>RunAtLoad</key><true/>', '</dict></plist>', '',
      ].join('\n')], [other, null]],
      enable: [['launchctl', ['bootstrap', target, file]]],
      stop: ['launchctl', ['bootout', `${target}/${label}`]],
    }
  }
  if (process.platform !== 'linux') throw new Error('the hourly timer supports Linux and macOS')
  const dir = join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'systemd/user')
  const command = (...args) => [node, script, ...args, '--root', root].map(systemdArgument).join(' ')
  return {
    files: [
      [join(dir, `${name}.service`), [
        '[Service]', 'Type=oneshot', ...env.map(([key, value]) => `Environment=${systemdQuote(`${key}=${value}`)}`),
        `ExecStart=-${command('collect', '--if-due')}`, `ExecStart=${command('push')}`, '',
      ].join('\n')],
      [join(dir, `${name}.timer`), '[Timer]\nOnCalendar=hourly\nPersistent=true\n\n[Install]\nWantedBy=timers.target\n'],
    ],
    enable: [['systemctl', ['--user', 'daemon-reload']], ['systemctl', ['--user', 'enable', '--now', `${name}.timer`]]],
  }
}

// True once launchd no longer has the service.
const stopAndWait = async ([program, args]) => {
  spawnSync(program, args, { stdio: 'ignore' })
  const deadline = performance.now() + 2000
  // launchctl bootout can return before launchd removes the service.
  while (performance.now() < deadline) {
    const timeout = Math.max(1, Math.ceil(deadline - performance.now()))
    const { status, error } = spawnSync(program, ['print', args[1]], { stdio: 'ignore', timeout })
    // Only a real non-zero exit means launchd has no such service; a timeout or spawn error is unknown.
    if (!error && status !== null && status !== 0) return true
    await delay(Math.min(75, Math.max(0, deadline - performance.now())))
  }
  return false
}

const activateTimer = async (timer) => {
  if (timer.stop) await stopAndWait(timer.stop)
  for (const [program, args] of timer.enable) {
    const run = () => spawnSync(program, args, { stdio: ['ignore', 2, 2] }).status
    if (run() === 0) continue
    if (timer.stop) {
      await stopAndWait(timer.stop)
      if (run() === 0) continue
    }
    throw new Error('could not enable the hourly timer')
  }
}

// A stop that does not take fails the setup run, so no receipt records a timer as off while it runs.
const stopTimer = async (timer) => {
  if (process.platform === 'darwin') {
    if (!await stopAndWait(timer.stop)) throw new Error('could not stop the hourly timer')
    return
  }
  // Without its unit file the timer cannot be enabled, so there is nothing to stop.
  if (!existsSync(timer.files[1][0])) return
  if (spawnSync('systemctl', ['--user', 'disable', '--now', `${name}.timer`], { stdio: 'ignore' }).status !== 0) {
    throw new Error('could not stop the hourly timer')
  }
}

// Whether a timer from before the receipt may be on. On Linux, enabling it left a link in
// timers.target.wants; launchd answers a stop of a job it never loaded as stopped.
const mayRun = (timer) => process.platform === 'darwin'
  || Boolean(lstatSync(join(dirname(timer.files[1][0]), 'timers.target.wants', `${name}.timer`), { throwIfNoEntry: false }))

// The timer follows the recorded states, which a finishing or rollback run may not share with its
// own flags: a state without the timer stops the one the replaced state enabled, or may have.
const timerActions = (root) => async ({ action, enabled, wasEnabled }) => {
  if (action === 'reload') {
    if (process.platform !== 'darwin') spawnSync('systemctl', ['--user', 'daemon-reload'], { stdio: 'ignore' })
    return
  }
  const timer = timerFor({ root, enable: enabled === true })
  // Remove stops the timer unless the settled receipt says it was never on.
  if (action === 'stop') return enabled === false ? undefined : stopTimer(timer)
  if (enabled) return activateTimer(timer)
  if (wasEnabled ?? mayRun(timer)) return stopTimer(timer)
}

/** Installs, upgrades, rolls back, or removes the client runner and its hourly timer. */
export const setupTimer = async ({ root, config, hub, dryRun, enable, dev, mode }) => {
  const timer = dev ? { files: [] } : timerFor({ root, enable })
  // Both files are always owned, so a retry that writes one of them still owns the other.
  const files = {
    [join(root, 'config.json')]: config && JSON.stringify(config) + '\n',
    [join(root, 'hub.json')]: hub && JSON.stringify(hub) + '\n',
  }
  const result = await installRunner({
    root, parts: runnerParts, source: pluginSource(), units: Object.fromEntries(timer.files), files, enabled: Boolean(enable && !dev), mode, dryRun,
    activate: dev ? async () => {} : timerActions(root),
  })
  return result && { ...result, runner: join(root, 'runner'), units: timer.files.filter(([, text]) => text !== null).map(([path]) => path) }
}
