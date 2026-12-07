// field-guide-hub.mjs setup: the hub service and its daily backup, run from the guide's runner, and
// the managed config, through the runner's receipt. It checks the Serve route and prints the Serve
// command without running it. The texts match what earlier hand-written installs used, so a hub
// already running from those files is adopted without a restart.
import { lstatSync, mkdirSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { hubBackup, hubConfigPath, hubService, setupRunner, unitDir } from './guide-runner.mjs'
import { requirePrivateDirectory } from './hub-gate.mjs'
import { fail } from './portable-schema.mjs'
import { httpsPort, requireRoute, routeState } from './serve-route.mjs'

// ExecStart expands both specifiers and environment variables even in quotes.
const quoteUnit = (value) => `"${value.replace(/[%$]/gu, '$&$&').replace(/[\\"\n\r\t]/gu, (char) => ({
  '\\': '\\\\', '"': '\\"', '\n': '\\n', '\r': '\\r', '\t': '\\t',
})[char])}"`

const configText = ({ host, logins, machines, socket, database, tailscaleSocket }) => `${JSON.stringify({ host, logins, machines, socket, database, tailscaleSocket }, null, 2)}\n`

const hubUnits = ({ guideRoot, config }) => {
  const runner = join(guideRoot, 'runner')
  const exec = (command, args) => [process.execPath, join(runner, 'scripts/field-guide-hub.mjs'), command, '--config', hubConfigPath(), ...args].map(quoteUnit).join(' ')
  const backups = join(dirname(config.database), 'backups')
  return {
    [join(unitDir(), hubService)]: `[Unit]\nDescription=Field Guide hub\n\n[Service]\nType=exec\nExecStart=${exec('serve', ['--ui-dir', join(runner, 'hub-ui')])}\nRestart=on-failure\n\n[Install]\nWantedBy=default.target\n`,
    [join(unitDir(), `${hubBackup}.service`)]: `[Unit]\nDescription=Back up the Field Guide hub\n\n[Service]\nType=oneshot\nExecStart=${exec('backup', ['--to', backups, '--keep', '7'])}\n`,
    [join(unitDir(), `${hubBackup}.timer`)]: '[Unit]\nDescription=Back up the Field Guide hub daily\n\n[Timer]\nOnCalendar=daily\nPersistent=true\n\n[Install]\nWantedBy=timers.target\n',
  }
}

// The database and socket must not sit where setup writes or prunes: the backups folder or the
// managed config.
const requireSeparatePaths = (config) => {
  const backups = join(dirname(config.database), 'backups')
  for (const path of [config.database, config.socket]) {
    if (path === hubConfigPath() || !relative(backups, path).split(sep)[0].startsWith('..')) fail('hub config database and socket must not be setup files')
  }
  if (config.database === config.socket) fail('hub config database and socket must differ')
}

// Setup creates the config, data, and socket folders private, and refuses a folder anyone else can enter.
const preparePrivateFolders = (config) => {
  for (const dir of new Set([dirname(hubConfigPath()), dirname(config.database), dirname(config.socket)])) {
    if (!lstatSync(dir, { throwIfNoEntry: false })) mkdirSync(dir, { recursive: true, mode: 0o700 })
    requirePrivateDirectory(dir)
  }
}

/** Applies, rolls back, resumes, or removes the hub install described by a validated config. */
export const setupHub = async ({ config, guideRoot, mode, dryRun }) => {
  if (process.platform !== 'linux') fail('hub setup requires Linux with systemd')
  requireSeparatePaths(config)
  const install = { guideRoot, role: 'hub', units: hubUnits({ guideRoot, config }), files: { [hubConfigPath()]: configText(config) }, mode, dryRun }
  if (mode === 'remove') {
    // Retire the route only when it is confirmed to be this hub's. The database and backups stay.
    const route = routeState(config)
    const removed = await setupRunner(install)
    return route === 'ready' ? { ...removed, retire: `sudo tailscale serve --https=${httpsPort(config)} off` } : { ...removed, route }
  }
  if (!dryRun) preparePrivateFolders(config)
  // A rollback changes no route, so it does not depend on reading one.
  const prepare = ({ files, held }) => (held || !files[hubConfigPath()] ? {} : requireRoute(JSON.parse(files[hubConfigPath()])))
  return setupRunner({ ...install, prepare })
}
