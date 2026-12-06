import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readlinkSync, renameSync, rmSync, symlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { writeAtomic, writeJson } from './client-files.mjs'

const name = 'workflow-analytics'
const label = 'dev.workflow-analytics'
const systemdQuote = (value) => JSON.stringify(value.replace(/%/gu, '%%').replace(/\$/gu, '$$$$'))
const xml = (value) => value.replace(/[&<>"']/gu, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[char])
const launchCommand = '"$1" "$2" collect --if-due --root "$3"; exec "$1" "$2" push --root "$3"'

const timerFor = (root) => {
  const node = process.execPath
  const script = join(root, 'runner/scripts/workflow-analytics.mjs')
  const env = ['CLAUDE_CONFIG_DIR', 'CODEX_HOME'].filter((key) => process.env[key]).map((key) => [key, process.env[key]])
  if (process.platform === 'darwin') {
    const target = `gui/${process.getuid()}`
    const file = join(homedir(), 'Library/LaunchAgents', `${label}.plist`)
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
  const command = (...args) => [node, script, ...args, '--root', root].map(systemdQuote).join(' ')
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
  const staging = mkdtempSync(join(root, '.runner-'))
  const runner = join(root, 'runner')
  const next = join(staging, 'current')
  const previous = existsSync(runner) ? readlinkSync(runner) : null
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

export const setupTimer = ({ root, config, hub, dryRun, enable }) => {
  const timer = timerFor(root)
  const result = { status: dryRun ? 'dry-run' : 'configured', runner: join(root, 'runner'), units: timer.files.map(([path]) => path) }
  if (dryRun) return result
  stageRunner({ root, config })
  for (const [path, text] of timer.files) {
    mkdirSync(dirname(path), { recursive: true })
    writeAtomic({ path, text })
  }
  if (hub) writeJson(join(root, 'hub.json'), hub)
  if (enable) {
    if (timer.stop) spawnSync(...timer.stop)
    for (const [program, args] of timer.enable) {
      if (spawnSync(program, args, { stdio: 'inherit' }).status !== 0) throw new Error('could not enable the hourly timer')
    }
  }
  return result
}
