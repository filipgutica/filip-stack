// hub.db: the hub's one SQLite file. It holds the merged shared state and its revision, the digest
// of each revision, the machine that first delivered each annotation entry, and each machine's
// latest exchange and receipt. Only the hub opens it.
import { DatabaseSync } from 'node:sqlite'
import { emptyAnnotations, validateSyncState } from './portable-schema.mjs'
import { mergeStates, projectState, stateDigest } from './sync-merge.mjs'

export const maxExchangeBytes = 4 * 1024 * 1024

const schema = `
CREATE TABLE IF NOT EXISTS memory (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  revision INTEGER NOT NULL,
  state TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS revisions (
  revision INTEGER PRIMARY KEY,
  digest TEXT NOT NULL,
  at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS origins (
  entry_id TEXT PRIMARY KEY,
  machine TEXT NOT NULL,
  at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS exchanges (
  machine TEXT PRIMARY KEY,
  revision INTEGER NOT NULL,
  digest TEXT NOT NULL,
  at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS receipts (
  machine TEXT PRIMARY KEY,
  revision INTEGER NOT NULL,
  digest TEXT NOT NULL,
  matched INTEGER NOT NULL,
  at TEXT NOT NULL
);
`

const emptyState = () => ({ active: [], retired: [], annotations: emptyAnnotations() })
const entryIds = (state) => Object.values(state.annotations.records)
  .flatMap(({ confirmations, triggers }) => [...confirmations, ...triggers].map(({ id }) => id))

/** Opens hub.db, creating its tables, and returns the hub's sync operations. */
export const openHubDb = (path) => {
  const db = new DatabaseSync(path)
  db.exec('PRAGMA journal_mode = WAL')
  db.exec(schema)
  const readMemory = db.prepare('SELECT revision, state FROM memory WHERE id = 1')
  const writeMemory = db.prepare('INSERT INTO memory (id, revision, state) VALUES (1, ?, ?) ON CONFLICT (id) DO UPDATE SET revision = excluded.revision, state = excluded.state')
  const addRevision = db.prepare('INSERT INTO revisions (revision, digest, at) VALUES (?, ?, ?)')
  const revisionDigest = db.prepare('SELECT digest FROM revisions WHERE revision = ?')
  const addOrigin = db.prepare('INSERT OR IGNORE INTO origins (entry_id, machine, at) VALUES (?, ?, ?)')
  const originOf = db.prepare('SELECT machine FROM origins WHERE entry_id = ?')
  const recordExchange = db.prepare('INSERT INTO exchanges (machine, revision, digest, at) VALUES (?, ?, ?, ?) ON CONFLICT (machine) DO UPDATE SET revision = excluded.revision, digest = excluded.digest, at = excluded.at')
  const recordReceipt = db.prepare('INSERT INTO receipts (machine, revision, digest, matched, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (machine) DO UPDATE SET revision = excluded.revision, digest = excluded.digest, matched = excluded.matched, at = excluded.at')

  const transaction = (action) => {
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

  return {
    /**
     * Merges a machine's validated state into the hub's in one transaction and returns the answer:
     * the projected merged state, its digest and revision, and the first-delivery machine of each
     * entry in it. The revision grows only when the digest changes.
     */
    exchange: ({ machine, state }) => transaction(() => {
      const at = new Date().toISOString()
      const row = readMemory.get()
      const stored = row ? validateSyncState(JSON.parse(row.state)) : emptyState()
      let merged
      try {
        merged = mergeStates([stored, state])
      } catch (error) {
        throw Object.assign(error, { code: 'MERGE_REFUSED' })
      }
      const answer = { schemaVersion: 3, ...projectState(merged) }
      const digest = stateDigest(answer)
      const exchangeBytes = Buffer.byteLength(JSON.stringify({ subscriptions: [], state: answer, digest }))
      if (exchangeBytes > maxExchangeBytes) {
        throw Object.assign(new Error('merged state exceeds the exchange limit'), { code: 'EXCHANGE_TOO_LARGE' })
      }
      let revision = row?.revision ?? 0
      if (!row || digest !== stateDigest(stored)) {
        revision += 1
        addRevision.run(revision, digest, at)
      }
      writeMemory.run(revision, JSON.stringify({ schemaVersion: 3, ...merged }))
      for (const id of entryIds(state)) addOrigin.run(id, machine, at)
      recordExchange.run(machine, revision, digest, at)
      const origins = Object.fromEntries(entryIds(answer).map((id) => [id, originOf.get(id)?.machine]).filter(([, label]) => label))
      return { revision, state: answer, digest, origins }
    }),
    /** Records a machine's receipt, and whether it names a digest the hub answered at that revision. */
    receipt: ({ machine, revision, digest }) => {
      const matched = revisionDigest.get(revision)?.digest === digest
      recordReceipt.run(machine, revision, digest, matched ? 1 : 0, new Date().toISOString())
      return { recorded: true }
    },
    /** Returns the first-delivery machine of an entry, for tests and the Memory page. */
    originOf: (id) => originOf.get(id)?.machine ?? null,
    receipts: () => db.prepare('SELECT machine, revision, digest, matched FROM receipts ORDER BY machine').all()
      .map((row) => ({ ...row, matched: row.matched === 1 })),
    close: () => db.close(),
  }
}
