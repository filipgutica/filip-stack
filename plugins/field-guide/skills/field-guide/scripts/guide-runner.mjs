// The guide's runner, <guide-root>/runner, and the units that run it. The nightly timer and the
// hub service run the same runner, so both reach it through one install function and one receipt,
// <guide-root>/setup.json: each role passes its own unit texts, and the other role's recorded texts
// carry over unchanged.
import { spawnSync } from 'node:child_process'
import { existsSync, lstatSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readSmallJson } from './runner-files.mjs'
import { installRunner, treeHash } from './runner-install.mjs'

const scriptsDir = dirname(fileURLToPath(import.meta.url))
const pluginRoot = fileURLToPath(new URL('../../../', import.meta.url))
const launchdLabel = 'dev.field-guide.nightly'
export const hubService = 'field-guide-hub.service'
export const hubBackup = 'field-guide-hub-backup'

// The runner holds the scripts at the path the units name. A runner copied by an install from before
// the receipt has the same layout, so its tree compares with the source. The plugin no longer ships
// a hub UI bundle, but `hub-ui` stays a part: a kept runner from a release that shipped one still
// hashes to the tree its receipt recorded, so setup can upgrade from it and roll back to it. A part
// whose source folder is missing adds no files.
const runnerParts = [
  { name: 'scripts', from: scriptsDir, match: /^[^/]+\.mjs$/u },
  { name: 'hub-ui', from: join(pluginRoot, 'hub', 'ui') },
]

const pluginRelease = () => {
  try {
    const { version } = readSmallJson(join(pluginRoot, '.claude-plugin', 'plugin.json'))
    return /^\d+\.\d+\.\d+$/u.test(version) ? version : 'unknown'
  } catch {
    // A runner copy has no plugin manifest beside it.
    return 'unknown'
  }
}

export const unitDir = () => join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'systemd', 'user')

/** The nightly unit files this platform uses. */
export const nightlyUnitPaths = (platform = process.platform) => {
  if (platform === 'darwin') return [join(homedir(), 'Library', 'LaunchAgents', `${launchdLabel}.plist`)]
  if (platform === 'linux') return [join(unitDir(), 'field-guide-nightly.service'), join(unitDir(), 'field-guide-nightly.timer')]
  throw new Error(`the nightly timer supports Linux and macOS, not ${platform}`)
}

const hubUnitPaths = () => [hubService, `${hubBackup}.service`, `${hubBackup}.timer`].map((name) => join(unitDir(), name))
export const hubConfigPath = () => join(homedir(), '.config', 'field-guide-hub', 'config.json')

const rolePaths = ({ role, platform }) => new Set(role === 'hub' ? [...hubUnitPaths(), hubConfigPath()] : nightlyUnitPaths(platform))

const recordedState = (guideRoot) => {
  const receipt = readSmallJson(join(guideRoot, 'setup.json'), 256 * 1024)
  return receipt && { ...(receipt.pending?.next ?? receipt.current), held: receipt.held }
}

/** The release of the runner a script runs from, by its tree, as the receipt recorded it. */
export const runningRunner = (guideRoot) => {
  const tree = treeHash({ dir: dirname(scriptsDir), parts: runnerParts })
  const receipt = readSmallJson(join(guideRoot, 'setup.json'), 256 * 1024)
  const bundle = [receipt?.current, receipt?.previous].find((each) => each?.tree === tree)
  return { release: bundle?.release ?? 'unknown', tree }
}

// The guide root holds other files, so it need not be private, but it must be this user's and
// not writable by everyone.
const checkGuideRoot = (root) => {
  const stat = lstatSync(root)
  if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o002) !== 0) {
    throw new Error(`${root} must be a directory, not a link, owned by this user, that not everyone can write`)
  }
}

const run = (command, args) => {
  const result = spawnSync(command, args, { encoding: 'utf8' })
  if (result.error || result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed: ${(result.stderr || result.error?.message || '').trim().split('\n')[0]}`)
}
const systemctl = (...args) => run('systemctl', ['--user', ...args])

const startTimer = ({ platform, plist }) => {
  if (platform === 'darwin') {
    spawnSync('launchctl', ['bootout', `gui/${process.getuid()}/${launchdLabel}`], { encoding: 'utf8' })
    run('launchctl', ['bootstrap', `gui/${process.getuid()}`, plist])
    return
  }
  systemctl('daemon-reload')
  systemctl('enable', '--now', 'field-guide-nightly.timer')
}

const stopTimer = (platform) => {
  if (platform === 'darwin') spawnSync('launchctl', ['bootout', `gui/${process.getuid()}/${launchdLabel}`], { encoding: 'utf8' })
  else spawnSync('systemctl', ['--user', 'disable', '--now', 'field-guide-nightly.timer'], { encoding: 'utf8' })
}

// Whether the nightly timer runs: an install from before the receipt does not record it.
const timerEnabled = (platform) => (platform === 'darwin'
  ? existsSync(nightlyUnitPaths(platform)[0])
  : Boolean(lstatSync(join(unitDir(), 'timers.target.wants', 'field-guide-nightly.timer'), { throwIfNoEntry: false })))

const has = (state, path) => typeof state?.units?.[path] === 'string'

// The hub restarts only when its runner or one of its texts changes, after a verified snapshot of
// its database; a rollback skips the snapshot, so a failing backup cannot block the way back.
const applyHub = async ({ live, next, held }) => {
  const [service] = hubUnitPaths()
  if (!has(next, service)) {
    if (!has(live, service)) return
    // The unit files are gone by now; stop still reaches the loaded units.
    spawnSync('systemctl', ['--user', 'stop', hubService, `${hubBackup}.timer`], { encoding: 'utf8' })
    spawnSync('systemctl', ['--user', 'daemon-reload'], { encoding: 'utf8' })
    return
  }
  const paths = [...hubUnitPaths(), hubConfigPath()]
  const text = (state, path) => state?.units?.[path] ?? state?.files?.[path]
  if (live?.runner === next.runner && paths.every((path) => text(live, path) === text(next, path))) return
  const config = JSON.parse(next.files[hubConfigPath()])
  if (!held && existsSync(config.database)) {
    const { backupHub } = await import('./hub-backup.mjs')
    await backupHub({ database: config.database, directory: join(dirname(config.database), 'backups'), keep: 7 })
  }
  systemctl('daemon-reload')
  systemctl('enable', hubService)
  systemctl('restart', hubService)
  systemctl('enable', '--now', `${hubBackup}.timer`)
}

// The nightly timer follows the recorded states: it starts when a state turns it on or changes
// its unit, and stops when a state turns it off. `timer: false` leaves it as it is, for a caller
// that reloads it itself.
const activation = ({ platform, timer }) => async ({ action, live, next, held }) => {
  const [nightly] = nightlyUnitPaths(platform)
  const on = (state) => has(state, nightly) && state.enabled
  const texts = (state) => nightlyUnitPaths(platform).map((path) => state?.units?.[path])
  if (action === 'reload') {
    if (platform === 'linux') spawnSync('systemctl', ['--user', 'daemon-reload'], { encoding: 'utf8' })
    return
  }
  if (action === 'stop') {
    if (existsSync(nightly)) stopTimer(platform)
    if (existsSync(hubUnitPaths()[0])) spawnSync('systemctl', ['--user', 'disable', '--now', hubService, `${hubBackup}.timer`], { encoding: 'utf8' })
    return
  }
  if (timer && on(next) && (!on(live) || texts(live).some((text, index) => text !== texts(next)[index]))) startTimer({ platform, plist: nightly })
  else if (timer && on(live) && !on(next)) stopTimer(platform)
  await applyHub({ live, next, held })
}

// The other role still runs from the runner, so only this role's paths become absent. Its units
// stop first, while their files still exist.
const removeRole = async ({ install, state, kept, mine, role, platform }) => {
  if (state.held) throw new Error('the runner install is held; run --resume before removing one of its roles')
  if (!install.dryRun && role === 'hub' && has(state, hubUnitPaths()[0])) systemctl('disable', '--now', hubService, `${hubBackup}.timer`)
  if (!install.dryRun && role === 'nightly' && has(state, nightlyUnitPaths(platform)[0])) stopTimer(platform)
  const absent = (paths) => Object.fromEntries(paths.filter((path) => mine.has(path)).map((path) => [path, null]))
  const result = await installRunner({ ...install, units: { ...kept.units, ...absent([...nightlyUnitPaths(platform), ...hubUnitPaths()]) }, files: { ...kept.files, ...absent([hubConfigPath()]) } })
  return ['updated', 'current'].includes(result.status) ? { ...result, status: 'removed' } : result
}

/**
 * Applies, rolls back, resumes, or removes one role's part of the runner install: `nightly` with
 * the nightly units, or `hub` with the hub units and its config file. Removing a role while the
 * other is recorded keeps the runner and removes only the role's files.
 */
export const setupRunner = async ({ guideRoot, role, units, files = {}, mode = 'apply', dryRun = false, timer = true, platform = process.platform, prepare }) => {
  const mine = rolePaths({ role, platform })
  const state = existsSync(join(guideRoot, 'setup.json')) ? recordedState(guideRoot) : null
  const others = (texts) => Object.fromEntries(Object.entries(texts ?? {}).filter(([path, text]) => !mine.has(path) && text !== null))
  const kept = { units: others(state?.units), files: others(state?.files) }
  // A run that leaves the timer alone keeps the recorded state; a nightly run with the timer starts it.
  const enabled = (role === 'nightly' && timer) || (state ? state.enabled : timerEnabled(platform))
  const install = {
    root: guideRoot, enabled, parts: runnerParts, source: { dir: pluginRoot, release: pluginRelease() },
    owned: [...nightlyUnitPaths(platform), ...hubUnitPaths(), hubConfigPath()],
    dryRun, adopt: true, checkRoot: checkGuideRoot, prepare, activate: activation({ platform, timer }),
  }
  if (mode === 'remove' && Object.keys(kept.units).length > 0) return removeRole({ install, state, kept, mine, role, platform })
  return installRunner({ ...install, mode, units: { ...kept.units, ...units }, files: { ...kept.files, ...files } })
}
