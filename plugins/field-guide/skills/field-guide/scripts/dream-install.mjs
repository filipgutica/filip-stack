// Installs the nightly job on an OS timer: a systemd user timer on Linux and WSL, a launchd agent
// on macOS. The unit runs a copy of these scripts in <guide-root>/runner, never a checkout or a
// plugin cache, with absolute paths to Node and that copy.
import { spawnSync } from 'node:child_process'
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { dreamPaths, writeDurably } from './dream-state.mjs'

const scriptsDir = dirname(fileURLToPath(import.meta.url))
const pluginUi = fileURLToPath(new URL('../../../hub/ui/', import.meta.url))
const unitName = 'field-guide-nightly'
const launchdLabel = 'dev.field-guide.nightly'

const systemdDir = () => join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'systemd', 'user')
const launchdPlist = () => join(homedir(), 'Library', 'LaunchAgents', `${launchdLabel}.plist`)

/** The unit files this platform uses. */
const unitFiles = (platform = process.platform) => {
  if (platform === 'darwin') return [launchdPlist()]
  if (platform === 'linux') return [join(systemdDir(), `${unitName}.service`), join(systemdDir(), `${unitName}.timer`)]
  throw new Error(`the nightly timer supports Linux and macOS, not ${platform}`)
}

const systemBins = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin']

// The folder that holds gh on the install shell's PATH, or null.
const ghFolder = () => (process.env.PATH ?? '').split(delimiter)
  .find((entry) => isAbsolute(entry) && existsSync(join(entry, 'gh'))) ?? null

// The timer's PATH: Node's folder, gh's folder, and the system folders, so nothing from the install
// shell, such as a checkout's tool folder, carries over.
const timerPath = () => [...new Set([dirname(process.execPath), ghFolder(), ...systemBins].filter(Boolean))].join(delimiter)

const quoteSystemd = (value) => `"${value.replace(/\\/gu, '\\\\').replace(/"/gu, '\\"')}"`
const escapeXml = (value) => value.replace(/[&<>"']/gu, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[char])

const systemdUnits = ({ node, nightly, sync, guideRoot }) => ({
  service: [
    '[Unit]', 'Description=Field Guide nightly report', '',
    '[Service]', 'Type=oneshot',
    `Environment=${quoteSystemd(`PATH=${timerPath()}`)}`,
    `ExecStart=-${[node, sync, 'sync', '--guide-root', guideRoot].map(quoteSystemd).join(' ')}`,
    `ExecStart=${[node, nightly, 'run', '--if-due', '--guide-root', guideRoot].map(quoteSystemd).join(' ')}`, '',
  ].join('\n'),
  timer: [
    '[Unit]', 'Description=Run the Field Guide nightly report hourly until it is done for the day', '',
    '[Timer]', 'OnCalendar=hourly', 'Persistent=true', '',
    '[Install]', 'WantedBy=timers.target', '',
  ].join('\n'),
})

// launchd runs one command. The shell receives all paths as arguments and runs nightly even
// when sync exits unsuccessfully.
const launchdCommand = 'node=$1 sync=$2 nightly=$3; shift 3; "$node" "$sync" sync "$@"; exec "$node" "$nightly" run --if-due "$@"'

const launchdAgent = ({ node, nightly, sync, guideRoot }) => [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
  '<plist version="1.0"><dict>',
  `<key>Label</key><string>${launchdLabel}</string>`,
  '<key>ProgramArguments</key><array>',
  ...['/bin/sh', '-c', launchdCommand, launchdLabel, node, sync, nightly, '--guide-root', guideRoot].map((part) => `<string>${escapeXml(part)}</string>`),
  '</array>',
  `<key>EnvironmentVariables</key><dict><key>PATH</key><string>${escapeXml(timerPath())}</string></dict>`,
  '<key>StartInterval</key><integer>3600</integer>',
  '<key>RunAtLoad</key><true/>',
  '</dict></plist>', '',
].join('\n')

// Copies the scripts and UI into a new folder, then renames it over the old copy, so the timer never
// runs a half-written runner.
const copyRunner = (paths) => {
  const staging = `${paths.runner}.tmp-${process.pid}`
  rmSync(staging, { recursive: true, force: true })
  mkdirSync(join(staging, 'scripts'), { recursive: true, mode: 0o700 })
  for (const name of readdirSync(scriptsDir).filter((file) => file.endsWith('.mjs'))) copyFileSync(join(scriptsDir, name), join(staging, 'scripts', name))
  if (existsSync(pluginUi)) cpSync(pluginUi, join(staging, 'hub-ui'), { recursive: true })
  const previous = `${paths.runner}.old-${process.pid}`
  if (existsSync(paths.runner)) renameSync(paths.runner, previous)
  renameSync(staging, paths.runner)
  rmSync(previous, { recursive: true, force: true })
}

const run = (command, args) => {
  const result = spawnSync(command, args, { encoding: 'utf8' })
  if (result.error || result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed: ${(result.stderr || result.error?.message || '').trim().split('\n')[0]}`)
}

const enable = (platform) => {
  if (platform === 'darwin') {
    spawnSync('launchctl', ['bootout', `gui/${process.getuid()}/${launchdLabel}`], { encoding: 'utf8' })
    run('launchctl', ['bootstrap', `gui/${process.getuid()}`, launchdPlist()])
    return
  }
  run('systemctl', ['--user', 'daemon-reload'])
  run('systemctl', ['--user', 'enable', '--now', `${unitName}.timer`])
}

const unescapeXml = (value) => value.replace(/&(amp|lt|gt|quot|apos);/gu, (_, name) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[name])

// The guide root an installed unit runs with, or null when its unit cannot be read.
const installedGuideRoot = (platform) => {
  const [file] = unitFiles(platform)
  if (!existsSync(file)) return null
  const text = readFileSync(file, 'utf8')
  if (platform === 'darwin') {
    const match = text.match(/<string>--guide-root<\/string>\s*<string>([^<]*)<\/string>/u)
    return match ? unescapeXml(match[1]) : null
  }
  const match = text.match(/"--guide-root" "((?:\\.|[^"\\])*)"/u)
  return match ? match[1].replace(/\\(.)/gu, '$1') : null
}

/**
 * Copies the runner and writes the unit. With ifInstalled, does nothing unless a unit exists, and
 * then keeps the guide root the unit was installed with, so host-config can refresh an installed
 * copy without moving it. With enable false, writes files only.
 */
export const install = ({ guideRoot: requested, platform = process.platform, enable: activate = true, ifInstalled = false }) => {
  const files = unitFiles(platform)
  if (ifInstalled && !files.some((path) => existsSync(path))) return { installed: false }
  const guideRoot = ifInstalled ? installedGuideRoot(platform) : requested
  if (!guideRoot) return { installed: true, refreshed: false, reason: 'the installed unit names no guide root' }
  const paths = dreamPaths(guideRoot)
  copyRunner(paths)
  const scripts = join(paths.runner, 'scripts')
  const unit = { node: process.execPath, nightly: join(scripts, 'field-guide-dream.mjs'), sync: join(scripts, 'field-guide.mjs'), guideRoot }
  if (platform === 'darwin') {
    // Timer units live outside the guide root.
    writeDurably({ path: files[0], content: launchdAgent(unit), root: null })
  } else {
    const { service, timer } = systemdUnits(unit)
    writeDurably({ path: files[0], content: service, root: null })
    writeDurably({ path: files[1], content: timer, root: null })
  }
  if (activate) enable(platform)
  return { installed: true, runner: paths.runner, units: files, enabled: activate }
}

/** Disables the timer and removes the unit and the runner copy. */
export const uninstall = ({ guideRoot, platform = process.platform, disable = true }) => {
  const files = unitFiles(platform)
  if (disable && files.some((path) => existsSync(path))) {
    if (platform === 'darwin') spawnSync('launchctl', ['bootout', `gui/${process.getuid()}/${launchdLabel}`], { encoding: 'utf8' })
    else spawnSync('systemctl', ['--user', 'disable', '--now', `${unitName}.timer`], { encoding: 'utf8' })
  }
  files.forEach((path) => rmSync(path, { force: true }))
  rmSync(dreamPaths(guideRoot).runner, { recursive: true, force: true })
  if (platform === 'linux' && disable) spawnSync('systemctl', ['--user', 'daemon-reload'], { encoding: 'utf8' })
  return { removed: files }
}

export const installed = (platform = process.platform) => unitFiles(platform).some((path) => existsSync(path))
