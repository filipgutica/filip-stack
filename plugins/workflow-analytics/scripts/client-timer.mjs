import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readlinkSync, renameSync, rmSync, symlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, delimiter, dirname, isAbsolute, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { requirePrivateDirectory } from './hub-gate.mjs'
import { writeAtomic, writeJson } from './client-files.mjs'

const name = 'workflow-analytics'
const label = 'dev.workflow-analytics'
const systemdQuote = (value) => JSON.stringify(value.replace(/%/gu, '%%'))
const systemdArgument = (value) => systemdQuote(value.replace(/\$/gu, '$$$$'))
const xml = (value) => value.replace(/[&<>"']/gu, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[char])
const launchCommand = '"$1" "$2" collect --if-due --root "$3"; exec "$1" "$2" push --root "$3"'

const timerPath = () => {
  const git = (process.env.PATH ?? '').split(delimiter).find((entry) => isAbsolute(entry) && existsSync(join(entry, 'git')))
  return [...new Set([dirname(process.execPath), git, '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'].filter(Boolean))].join(delimiter)
}

const timerFor = ({ root, enable }) => {
  const node = process.execPath
  const script = join(root, 'runner/scripts/workflow-analytics.mjs')
  const env = ['CLAUDE_CONFIG_DIR', 'CODEX_HOME'].filter((key) => process.env[key]).map((key) => [key, process.env[key]])
  env.push(['PATH', timerPath()])
  const systemdRoot = process.env.XDG_CONFIG_HOME || join(homedir(), '.config')
  if ([root, node, systemdRoot, homedir(), ...env.map(([, value]) => value)].some((value) => /[\x00-\x1f]/u.test(value))) {
    throw new Error('timer paths and environment values must not contain control characters')
  }
  if (process.platform === 'darwin') {
    const target = `gui/${process.getuid()}`
    const file = join(enable ? join(homedir(), 'Library/LaunchAgents') : join(root, 'timer'), `${label}.plist`)
    const args = ['/bin/sh', '-c', launchCommand, label, node, script, root]
    return {
      files: [[file, [
        '<?xml version="1.0" encoding="UTF-8"?>', '<plist version="1.0"><dict>',
        `<key>Label</key><string>${label}</string>`,
        `<key>ProgramArguments</key><array>${args.map((arg) => `<string>${xml(arg)}</string>`).join('')}</array>`,
        `<key>EnvironmentVariables</key><dict>${env.map(([key, value]) => `<key>${key}</key><string>${xml(value)}</string>`).join('')}</dict>`,
        '<key>StartInterval</key><integer>3600</integer>', '<key>RunAtLoad</key><true/>', '</dict></plist>', '',
      ].join('\n')]],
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

const stageRunner = ({ root, config }) => {
  mkdirSync(root, { recursive: true, mode: 0o700 })
  requirePrivateDirectory(root)
  const runner = join(root, 'runner')
  const existing = lstatSync(runner, { throwIfNoEntry: false })
  if (existing && !existing.isSymbolicLink()) throw new Error('runner must be a symbolic link')
  const previous = existing?.isSymbolicLink() ? readlinkSync(runner) : null
  const staging = mkdtempSync(join(root, '.runner-'))
  const next = join(staging, 'current')
  try {
    for (const name of ['scripts', 'defaults', '.claude-plugin']) {
      const source = fileURLToPath(new URL(`../${name}`, import.meta.url))
      if (name !== '.claude-plugin' || existsSync(source)) cpSync(source, join(staging, name), { recursive: true })
    }
    writeJson(join(root, 'config.json'), config)
    symlinkSync(basename(staging), next)
    renameSync(next, runner)
  } catch (error) {
    rmSync(staging, { recursive: true, force: true })
    throw error
  }
  if (previous && /^\.runner-[a-zA-Z0-9]+$/u.test(previous)) rmSync(join(root, previous), { recursive: true, force: true })
}

const stopAndWait = async ([program, args]) => {
  spawnSync(program, args, { stdio: 'ignore' })
  const deadline = performance.now() + 2000
  // launchctl bootout can return before launchd removes the service.
  while (performance.now() < deadline) {
    const timeout = Math.max(1, Math.ceil(deadline - performance.now()))
    const status = spawnSync(program, ['print', args[1]], { stdio: 'ignore', timeout }).status
    if (status !== 0) return
    await delay(Math.min(75, Math.max(0, deadline - performance.now())))
  }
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

export const setupTimer = async ({ root, config, hub, dryRun, enable, dev }) => {
  const timer = dev ? { files: [] } : timerFor({ root, enable })
  const result = { status: dryRun ? 'dry-run' : 'configured', runner: join(root, 'runner'), units: timer.files.map(([path]) => path) }
  if (dryRun) return result
  stageRunner({ root, config })
  for (const [path, text] of timer.files) {
    mkdirSync(dirname(path), { recursive: true })
    writeAtomic({ path, text })
  }
  if (hub) writeJson(join(root, 'hub.json'), hub)
  if (enable && !dev) await activateTimer(timer)
  return result
}
