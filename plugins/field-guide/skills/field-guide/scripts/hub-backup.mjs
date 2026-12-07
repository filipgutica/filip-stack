// Hub snapshots: SQLite's online backup of the live database, checked for integrity, published
// under a timestamped name, and pruned to the newest `keep`.
import { chmodSync, linkSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, unlinkSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { requirePrivateDirectory } from './hub-gate.mjs'
import { backupHubDb, verifySnapshot } from './hub-db.mjs'

const snapshotPattern = /^hub-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.\d{3}Z\.db$/u

// Publish a completed snapshot without replacing a file when two backups use the same timestamp.
const publishSnapshot = ({ staged, directory }) => {
  for (let time = Date.now(); ; time += 1) {
    const timestamp = new Date(time).toISOString().replaceAll(':', '-')
    const snapshot = join(directory, `hub-${timestamp}.db`)
    try {
      linkSync(staged, snapshot)
      return snapshot
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
    }
  }
}

const pruneSnapshots = ({ directory, database, keep }) => {
  const source = realpathSync(database)
  const liveName = dirname(source) === realpathSync(directory) ? basename(source) : null
  const snapshots = readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name !== liveName && snapshotPattern.test(entry.name))
    .map(({ name }) => name).sort().reverse()
  let removed = 0
  for (const name of snapshots.slice(keep)) {
    try {
      unlinkSync(join(directory, name))
      removed += 1
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
  }
  return { kept: Math.min(keep, snapshots.length), removed }
}

/** Saves a verified snapshot of `database` into `directory` and keeps the newest `keep` snapshots. */
export const backupHub = async ({ database, directory: target, keep }) => {
  requirePrivateDirectory(dirname(database))
  const directory = resolve(target)
  mkdirSync(directory, { mode: 0o700, recursive: true })
  requirePrivateDirectory(directory, 0o700)
  const staging = mkdtempSync(join(directory, '.hub-backup-'))
  try {
    const staged = join(staging, 'hub.db')
    await backupHubDb({ database, destination: staged })
    verifySnapshot(staged)
    chmodSync(staged, 0o600)
    const snapshot = publishSnapshot({ staged, directory })
    return { snapshot, ...pruneSnapshots({ directory, database, keep }) }
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
}
