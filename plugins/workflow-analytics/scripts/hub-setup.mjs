// Hub setup: the runner, the service and daily backup units, the managed config, and the Serve
// route check. It prints the Serve command and never runs it, and it names only its own units.
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { systemdArgument } from './client-timer.mjs'
import { requirePrivateDirectory } from './hub-gate.mjs'
import { installRunner } from './runner-install.mjs'

const hubParts = ['scripts', '.claude-plugin', 'hub/ui']
const serviceName = 'workflow-analytics-hub.service'
const backupName = 'workflow-analytics-hub-backup'
const keptBackups = 7

// The runner, receipt, managed config, and backups live beside the database.
const hubPaths = (config) => {
  const data = dirname(config.database)
  return { data, runner: join(data, 'runner'), config: join(data, 'config.json'), backups: join(data, 'backups') }
}

const shellWord = (value) => (/^[\w@%+=:,./-]+$/u.test(value) ? value : `'${value.replaceAll("'", "'\\''")}'`)
const httpsPort = (config) => config.host.split(':')[1] ?? '443'

/**
 * Reads `tailscale serve status --json`. It refuses when Funnel is on or when the hub's port
 * already serves another target, such as the Field Guide hub; otherwise it reports the route as
 * `ready`, or `missing` with the exact command for the user to run.
 */
const serveRoute = (config) => {
  const port = httpsPort(config)
  const target = `unix:${config.socket}`
  const command = `sudo tailscale serve --bg --https=${port} ${shellWord(target)}`
  const answer = spawnSync('tailscale', ['serve', 'status', '--json'], { encoding: 'utf8' })
  if (answer.status !== 0) throw new Error('could not read the Tailscale Serve status; check that Tailscale runs on this host, then rerun setup')
  const status = answer.stdout.trim() ? JSON.parse(answer.stdout) : {}
  if ([status, ...Object.values(status.Foreground ?? {})].some((entry) => Object.values(entry?.AllowFunnel ?? {}).includes(true))) {
    throw new Error('Tailscale Funnel is on. Turn it off on the hub host, then rerun setup')
  }
  const proxy = status.Web?.[`${config.host.split(':')[0]}:${port}`]?.Handlers?.['/']?.Proxy
  if (proxy !== undefined && proxy !== target) throw new Error(`port ${port} already serves another target; give the analytics hub its own port in the config host`)
  return status.TCP?.[port]?.HTTPS === true && proxy === target ? { route: 'ready' } : { route: 'missing', command }
}

const hubUnits = (paths) => {
  const script = join(paths.runner, 'scripts/workflow-analytics-hub.mjs')
  const values = [process.execPath, script, paths.config, paths.runner]
  if (values.some((value) => /[\x00-\x1f]/u.test(value))) throw new Error('hub paths must not contain control characters')
  const exec = (...args) => [process.execPath, script, ...args, '--config', paths.config].map(systemdArgument).join(' ')
  const dir = join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'systemd/user')
  return {
    [join(dir, serviceName)]: `[Unit]\nDescription=Workflow analytics hub\n\n[Service]\nType=exec\nExecStart=${exec('serve', '--ui-dir', join(paths.runner, 'hub/ui'))}\nRestart=on-failure\n\n[Install]\nWantedBy=default.target\n`,
    [join(dir, `${backupName}.service`)]: `[Unit]\nDescription=Back up the workflow analytics hub\n\n[Service]\nType=oneshot\nExecStart=${exec('backup')}\n`,
    [join(dir, `${backupName}.timer`)]: '[Unit]\nDescription=Back up the workflow analytics hub daily\n\n[Timer]\nOnCalendar=daily\nPersistent=true\n\n[Install]\nWantedBy=timers.target\n',
  }
}

/** Snapshots the database with VACUUM INTO, verifies the copy, and keeps the newest seven. */
export const backupHub = (config) => {
  const { backups } = hubPaths(config)
  mkdirSync(backups, { recursive: true, mode: 0o700 })
  requirePrivateDirectory(backups)
  const name = `analytics-${new Date().toISOString().replace(/[:.]/gu, '-')}.db`
  const temp = join(backups, `.${name}.tmp`)
  try {
    const db = new DatabaseSync(config.database, { timeout: 5000 })
    try {
      db.prepare('VACUUM INTO ?').run(temp)
    } finally {
      db.close()
    }
    const copy = new DatabaseSync(temp, { readOnly: true })
    try {
      if (copy.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') throw new Error('the backup failed its integrity check')
    } finally {
      copy.close()
    }
    chmodSync(temp, 0o600)
    renameSync(temp, join(backups, name))
  } finally {
    rmSync(temp, { force: true })
  }
  const snapshots = readdirSync(backups).filter((file) => /^analytics-.+\.db$/u.test(file)).sort()
  for (const file of snapshots.slice(0, -keptBackups)) rmSync(join(backups, file), { force: true })
  return { status: 'backed-up', backup: join(backups, name), kept: Math.min(snapshots.length, keptBackups) }
}

const systemctl = (...args) => {
  if (spawnSync('systemctl', ['--user', ...args], { stdio: ['ignore', 2, 2] }).status !== 0) throw new Error(`systemctl ${args.join(' ')} failed`)
}

const activate = (config) => async ({ action }) => {
  if (action === 'apply') {
    // Every restart setup causes starts from a verified snapshot.
    if (existsSync(config.database)) backupHub(config)
    systemctl('daemon-reload')
    systemctl('enable', serviceName)
    systemctl('restart', serviceName)
    systemctl('enable', '--now', `${backupName}.timer`)
  } else if (action === 'stop') {
    // A unit that is not loaded has nothing to stop.
    spawnSync('systemctl', ['--user', 'disable', '--now', serviceName, `${backupName}.timer`], { stdio: 'ignore' })
  } else {
    systemctl('daemon-reload')
  }
}

/** Applies, rolls back, resumes, or removes the hub install described by a validated config. */
export const setupHub = async ({ config, mode, dryRun }) => {
  if (process.platform !== 'linux') throw new Error('hub setup requires Linux with systemd')
  const paths = hubPaths(config)
  const install = { root: paths.data, parts: hubParts, units: hubUnits(paths), files: { [paths.config]: JSON.stringify(config, null, 2) + '\n' }, mode, dryRun, activate: activate(config) }
  if (mode === 'remove') {
    return { ...await installRunner(install), retire: `sudo tailscale serve --https=${httpsPort(config)} off` }
  }
  // Checked before anything is written, so a dry run refuses the same way. A rollback changes no
  // route, so it does not depend on reading one.
  const route = mode === 'rollback' ? {} : serveRoute(config)
  return { ...await installRunner(install), ...route }
}
