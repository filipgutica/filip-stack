import { closeSync, constants, fchmodSync, fstatSync, openSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { dateBefore, localDate } from './dream-calendar.mjs'
import { ledgerDays } from './dream-wire-schema.mjs'

export const writeLedger = ({ db, action }) => {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = action()
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

export const openLedger = (root) => {
  const path = join(root, 'ledger.db')
  const fd = openSync(path, constants.O_CREAT | constants.O_NOFOLLOW | constants.O_NONBLOCK | constants.O_RDWR, 0o600)
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.uid !== process.getuid() || stat.nlink !== 1 || (stat.mode & 0o077) !== 0) {
      throw new Error('ledger.db must be a private regular file owned by this user')
    }
    if ((stat.mode & 0o777) !== 0o600) fchmodSync(fd, 0o600)
  } finally {
    closeSync(fd)
  }
  const db = new DatabaseSync(path)
  try {
    db.exec('PRAGMA busy_timeout = 2000')
    writeLedger({ db, action: () => {
      db.exec(`CREATE TABLE IF NOT EXISTS days (
        date TEXT PRIMARY KEY, owner TEXT NOT NULL CHECK (owner IN ('native', 'migrated')),
        body TEXT NOT NULL, delivered TEXT, rejected TEXT
      ); CREATE TABLE IF NOT EXISTS client_state (name TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS reviewed_prs (date TEXT NOT NULL, pr TEXT NOT NULL, PRIMARY KEY (date, pr))`)
      if (!db.prepare("SELECT 1 FROM pragma_table_info('days') WHERE name = 'rejected'").get()) {
        db.exec('ALTER TABLE days ADD COLUMN rejected TEXT')
      }
    } })
    return db
  } catch (error) {
    db.close()
    throw error
  }
}

export const getState = (db, name) => JSON.parse(db.prepare('SELECT value FROM client_state WHERE name = ?').get(name)?.value ?? 'null')

export const setState = ({ db, name, value }) => db.prepare(`INSERT INTO client_state VALUES (?, ?)
  ON CONFLICT(name) DO UPDATE SET value = excluded.value`).run(name, JSON.stringify(value))

export const cutoffDate = () => dateBefore({ date: localDate(Date.now()), days: ledgerDays })

// Escaped fixes read the pull requests reviewed in the 12 weeks up to a day.
export const escapedWindowDays = 12 * 7

// The reviewed-PR store reaches one escaped window before the ledger, so a retained day measures
// again with the same escaped fixes.
export const reviewedCutoffDate = () => dateBefore({ date: cutoffDate(), days: escapedWindowDays })

export const pruneDays = (db) => {
  db.prepare('DELETE FROM days WHERE date < ?').run(cutoffDate())
  db.prepare('DELETE FROM reviewed_prs WHERE date < ?').run(reviewedCutoffDate())
}

/**
 * Adds a date's reviewed pull requests (`owner/repo#n`) to the local store, which escaped fixes
 * read. A later reading that can no longer qualify a pull request, such as after its checkout is
 * gone, never removes it; only pruning deletes. Only this table holds them raw; no day body,
 * outbox file, or hub row does.
 */
export const storeReviewedPrs = ({ db, date, prs }) => {
  const insert = db.prepare('INSERT OR IGNORE INTO reviewed_prs (date, pr) VALUES (?, ?)')
  for (const pr of prs) insert.run(date, pr)
}

const activePush = (lease) => {
  if (!lease || Date.now() - lease.at > 3600000) return false
  try {
    process.kill(lease.pid, 0)
    return true
  } catch (error) {
    return error.code !== 'ESRCH'
  }
}

// A push can wait on the network without holding SQLite's write lock. Serialize pushes only; each
// lane passes its own lease name, so one lane's slow request never holds back the other.
export const withPush = async ({ db, action, name = 'pushLease' }) => {
  const value = { pid: process.pid, at: Date.now() }
  const acquired = writeLedger({ db, action: () => {
    if (activePush(getState(db, name))) return false
    setState({ db, name, value })
    return true
  } })
  if (!acquired) return { status: 'queued' }
  try {
    return await action()
  } finally {
    db.prepare('DELETE FROM client_state WHERE name = ? AND value = ?').run(name, JSON.stringify(value))
  }
}
