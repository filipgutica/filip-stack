// Hub setup: the runner, the service and daily backup units, the managed config, and the Serve
// route check. It prints the Serve command and never runs it, and it names only its own units.
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { closeSync, constants, existsSync, fchmodSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readlinkSync, renameSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pluginSource, systemdArgument } from './client-timer.mjs'
import { httpsPort, requireRoute, routeState } from './serve-route.mjs'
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

// A path as the file system will resolve it, one segment at a time: a link is replaced by its
// target, even one that does not exist yet, before any `..` that follows it is applied.
const canonical = (path) => {
  const segments = path.split('/')
  let real = '/'
  let links = 0
  while (segments.length) {
    const segment = segments.shift()
    if (segment === '..') real = dirname(real)
    if (segment === '' || segment === '.' || segment === '..') continue
    const next = join(real, segment)
    if (!lstatSync(next, { throwIfNoEntry: false })?.isSymbolicLink()) {
      real = next
      continue
    }
    if (++links > 40) throw new Error(`${path} has too many links`)
    const target = readlinkSync(next)
    segments.unshift(...target.split('/'))
    if (target.startsWith('/')) real = '/'
  }
  return real
}

// The database and socket must not be a path setup writes or removes, however a link or a `.`
// segment spells it.
const requireSeparatePaths = ({ config, paths, units }) => {
  const owned = new Set(['runner', 'backups', 'config.json', 'setup.json'])
  const data = canonical(paths.data)
  const managed = new Set([...Object.keys(units), paths.config].map(canonical))
  const [database, socket] = [config.database, config.socket].map(canonical)
  for (const [label, path] of [['database', database], ['socket', socket]]) {
    const [first] = relative(data, path).split(sep)
    if (owned.has(first) || first.startsWith('.runner-') || managed.has(path)) throw new Error(`hub config ${label} must not be a path that setup manages`)
  }
  if (database === socket) throw new Error('hub config database and socket must differ')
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

const snapshotName = /^analytics-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.db$/u

/** Snapshots an existing database with VACUUM INTO, verifies the copy, and keeps the newest seven. */
export const backupHub = (config) => {
  const { data, backups } = hubPaths(config)
  requirePrivateDirectory(data)
  if (!lstatSync(config.database, { throwIfNoEntry: false })?.isFile()) throw new Error('the hub database must exist as a regular file')
  if (!existsSync(backups)) mkdirSync(backups, { mode: 0o700 })
  requirePrivateDirectory(backups)
  const name = `analytics-${new Date().toISOString().replace(/[:.]/gu, '-')}.db`
  const temp = join(backups, `.${randomUUID()}.tmp`)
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
    const fd = openSync(temp, constants.O_RDONLY | constants.O_NOFOLLOW)
    try {
      if (!fstatSync(fd).isFile()) throw new Error('the backup is not a regular file')
      fchmodSync(fd, 0o600)
    } finally {
      closeSync(fd)
    }
    renameSync(temp, join(backups, name))
  } finally {
    rmSync(temp, { force: true })
  }
  const snapshots = readdirSync(backups).filter((file) => snapshotName.test(file) && lstatSync(join(backups, file)).isFile()).sort()
  for (const file of snapshots.slice(0, -keptBackups)) rmSync(join(backups, file), { force: true })
  return { status: 'backed-up', backup: join(backups, name), kept: Math.min(snapshots.length, keptBackups) }
}

const systemctl = (...args) => {
  if (spawnSync('systemctl', ['--user', ...args], { stdio: ['ignore', 2, 2] }).status !== 0) throw new Error(`systemctl ${args.join(' ')} failed`)
}

const activate = ({ paths, service }) => async ({ action, held, files }) => {
  if (action === 'apply') {
    // Every upgrade or update starts from a verified snapshot of the database the target state's
    // recorded config names. A rollback skips it, so a failing backup cannot block the way back.
    const config = JSON.parse(files[paths.config])
    if (!held && existsSync(config.database)) backupHub(config)
    mkdirSync(dirname(config.socket), { recursive: true, mode: 0o700 })
    systemctl('daemon-reload')
    systemctl('enable', serviceName)
    systemctl('restart', serviceName)
    systemctl('enable', '--now', `${backupName}.timer`)
  } else if (action === 'stop') {
    // A service whose unit was never written has nothing to stop; any other stop must take.
    if (existsSync(service)) systemctl('disable', '--now', serviceName, `${backupName}.timer`)
  } else {
    systemctl('daemon-reload')
  }
}

/** Applies, rolls back, resumes, or removes the hub install described by a validated config. */
export const setupHub = async ({ config, mode, dryRun }) => {
  if (process.platform !== 'linux') throw new Error('hub setup requires Linux with systemd')
  const paths = hubPaths(config)
  const units = hubUnits(paths)
  requireSeparatePaths({ config, paths, units })
  for (const dir of new Set([paths.data, dirname(config.socket)])) {
    if (lstatSync(dir, { throwIfNoEntry: false })) requirePrivateDirectory(dir)
  }
  const install = { root: paths.data, parts: hubParts, source: pluginSource(), units, files: { [paths.config]: JSON.stringify(config, null, 2) + '\n' }, mode, dryRun, activate: activate({ paths, service: Object.keys(units)[0] }) }
  if (mode === 'remove') {
    // Retire the route only when it is confirmed to be this hub's.
    const route = routeState(config)
    const removed = await installRunner(install)
    return route === 'ready' ? { ...removed, retire: `sudo tailscale serve --https=${httpsPort(config)} off` } : { ...removed, route }
  }
  // The route is checked against the config of the state being applied, before anything switches,
  // so a dry run refuses the same way and a recorded state is never checked with this run's config.
  // A rollback changes no route, so it does not depend on reading one.
  const prepare = ({ files, held }) => (held ? {} : requireRoute(JSON.parse(files[paths.config])))
  return installRunner({ ...install, prepare })
}
