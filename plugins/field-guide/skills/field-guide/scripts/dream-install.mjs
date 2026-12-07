// Installs the nightly job on an OS timer: a systemd user timer on Linux and WSL, a launchd agent
// on macOS. The unit runs the guide's runner, <guide-root>/runner, never a checkout or a plugin
// cache, with absolute paths to Node and that runner. The runner, its receipt, and the hold live in
// the one install function in guide-runner.mjs.
import { existsSync, readFileSync } from 'node:fs'
import { delimiter, dirname, isAbsolute, join } from 'node:path'
import { nightlyUnitPaths, setupRunner } from './guide-runner.mjs'

const launchdLabel = 'dev.field-guide.nightly'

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

const unescapeXml = (value) => value.replace(/&(amp|lt|gt|quot|apos);/gu, (_, name) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[name])

// The guide root an installed unit runs with, or null when its unit cannot be read.
const installedGuideRoot = (platform) => {
  const [file] = nightlyUnitPaths(platform)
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
 * Installs or refreshes the runner and writes the unit through the runner's receipt. With
 * ifInstalled, does nothing unless a unit exists, and then keeps the guide root the unit was
 * installed with, so host-config can refresh an installed copy without moving it. With enable
 * false, writes files only and leaves the timer as it is. A held install changes nothing.
 */
export const install = async ({ guideRoot: requested, platform = process.platform, enable = true, ifInstalled = false, mode = 'apply', dryRun = false }) => {
  const files = nightlyUnitPaths(platform)
  if (ifInstalled && !files.some((path) => existsSync(path))) return { installed: false }
  const guideRoot = ifInstalled ? installedGuideRoot(platform) : requested
  if (!guideRoot) return { installed: true, refreshed: false, reason: 'the installed unit names no guide root' }
  const runner = join(guideRoot, 'runner')
  const scripts = join(runner, 'scripts')
  const unit = { node: process.execPath, nightly: join(scripts, 'field-guide-dream.mjs'), sync: join(scripts, 'field-guide.mjs'), guideRoot }
  const texts = platform === 'darwin' ? [launchdAgent(unit)] : Object.values(systemdUnits(unit))
  const units = Object.fromEntries(files.map((path, index) => [path, texts[index]]))
  const result = await setupRunner({ guideRoot, role: 'nightly', units, mode, dryRun, timer: enable, platform })
  return { installed: true, ...result, runner, units: files, enabled: enable }
}

/** Disables the timer and removes the unit, and the runner unless the hub service still runs it. */
export const uninstall = async ({ guideRoot, platform = process.platform }) => {
  const units = Object.fromEntries(nightlyUnitPaths(platform).map((path) => [path, null]))
  const result = await setupRunner({ guideRoot, role: 'nightly', units, mode: 'remove', platform })
  return { ...result, removed: Object.keys(units) }
}

export const installed = (platform = process.platform) => nightlyUnitPaths(platform).some((path) => existsSync(path))
