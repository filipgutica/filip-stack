// hub.db: the hub's one SQLite file. It holds the merged shared and project state and its revision, the digest
// of each revision, the machine that first delivered each annotation entry, and each machine's
// latest exchange and receipt. Only the hub opens it. A release may add a column with a default,
// never a table, so the previous release still opens a database this one wrote.
import { DatabaseSync } from 'node:sqlite'
import { emptyAnnotations, fingerprintFor, retirementRevocationId, validateSyncState } from './portable-schema.mjs'
import { mergeStates, projectState, selectProjects, stateDigest } from './sync-merge.mjs'

export const maxExchangeBytes = 4 * 1024 * 1024
export const memoryDataVersion = 1
const recentLimit = 12

const schema = `
CREATE TABLE IF NOT EXISTS memory (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  revision INTEGER NOT NULL,
  state TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS memory_changes (
  id INTEGER PRIMARY KEY,
  fingerprint TEXT NOT NULL,
  subject TEXT NOT NULL,
  kind TEXT NOT NULL,
  machine TEXT NOT NULL,
  at TEXT NOT NULL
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
const entryIds = (state) => [state, ...Object.values(state.projects ?? {})].flatMap(({ annotations }) =>
  Object.values(annotations.records).flatMap(({ confirmations, triggers }) => [...confirmations, ...triggers].map(({ id }) => id)))

const activeByFingerprint = (state) => new Map(state.active.map((record) => [
  fingerprintFor({ scope: { kind: 'shared' }, ...record }), record,
]))

const outstandingRetirements = (state) => new Set(state.retired
  .filter(({ retirements, acknowledged }) => retirements.some((id) => !acknowledged.includes(id)))
  .map(({ fingerprint }) => fingerprint))

// Rows keep event metadata. The view can read current guidance text only for active records.
const memoryChanges = ({ before, after }) => {
  const active = activeByFingerprint(after)
  const prior = activeByFingerprint(before)
  const retired = outstandingRetirements(before)
  const added = [...active].filter(([id]) => !prior.has(id))
    .map(([id, record]) => [id, record.subjectKey, retired.has(id) ? 'Restored' : 'Added'])
  const withdrawn = [...outstandingRetirements(after)].filter((id) => !retired.has(id))
    .map((id) => [id, prior.get(id)?.subjectKey ?? id.slice('fingerprint:v1:'.length, 'fingerprint:v1:'.length + 8), 'Retired'])
  const triggers = [...active].filter(([id]) => {
    const previous = new Set(before.annotations.records[id]?.triggers.map((entry) => entry.id))
    return after.annotations.records[id]?.triggers.some((entry) => !previous.has(entry.id))
  }).map(([id, record]) => [id, record.subjectKey, 'Trigger added'])
  return [...added, ...withdrawn, ...triggers]
}

const pageGuidance = (db) => {
  const retired = db.prepare(`
    SELECT json_extract(value, '$.fingerprint') AS fingerprint,
      json_extract(value, '$.retirements') AS retirements, json_extract(value, '$.acknowledged') AS acknowledged
    FROM memory, json_each(memory.state, '$.retired')
  `).all().map(({ fingerprint, retirements, acknowledged }) => ({
    fingerprint, retirements: JSON.parse(retirements), acknowledged: JSON.parse(acknowledged),
  }))
  const records = db.prepare(`
    SELECT json_extract(value, '$.subjectKey') AS subjectKey, json_extract(value, '$.learning') AS learning
    FROM memory, json_each(memory.state, '$.active')
  `).all()
  const withdrawn = outstandingRetirements({ retired })
  const active = activeByFingerprint({ active: records })
  for (const id of withdrawn) active.delete(id)
  const retirements = new Map(retired.map(({ fingerprint, retirements: ids }) => [fingerprint, ids.map(retirementRevocationId)]))
  return { active, retirements }
}

const confirmationsFor = ({ db, active, retirements }) => {
  const rows = db.prepare(`
    SELECT records.key AS fingerprint, json_extract(entries.value, '$.id') AS id,
      json_extract(entries.value, '$.at') AS at, json_extract(entries.value, '$.seen') AS seen,
      origins.machine
    FROM memory, json_each(memory.state, '$.annotations.records') AS records
    JOIN json_each(records.value, '$.confirmations') AS entries
    LEFT JOIN origins ON origins.entry_id = json_extract(entries.value, '$.id')
    WHERE records.key IN (SELECT value FROM json_each(?))
    ORDER BY at DESC, id LIMIT ?
  `).all(JSON.stringify([...active.keys()]), recentLimit)
  if (rows.length === 0) return []

  // Read each displayed record's arrays once even when it has several recent confirmations.
  const annotationSets = new Map(db.prepare(`
    SELECT key AS fingerprint, json_extract(value, '$.acknowledged') AS acknowledged,
      json_extract(value, '$.revocations') AS revocations
    FROM memory, json_each(memory.state, '$.annotations.records')
    WHERE key IN (SELECT value FROM json_each(?))
  `).all(JSON.stringify(rows.map(({ fingerprint }) => fingerprint))).map(({ fingerprint, acknowledged, revocations }) => [fingerprint, {
    acknowledged: new Set(JSON.parse(acknowledged)),
    revocations: [...JSON.parse(revocations), ...(retirements.get(fingerprint) ?? [])],
  }]))
  return rows.map(({ fingerprint, id, at, seen, machine }) => {
    const { subjectKey: subject, learning: guidance } = active.get(fingerprint)
    const { acknowledged, revocations } = annotationSets.get(fingerprint)
    const known = new Set(JSON.parse(seen))
    const revoked = acknowledged.has(id) || revocations.some((entry) => !known.has(entry))
    return { id, at, subject, guidance, machine, revoked }
  })
}

/** Reads the fields for Memory from one read-only SQLite snapshot. */
export const readMemoryPage = (path) => {
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    db.exec('BEGIN')
    const revision = db.prepare('SELECT revision FROM memory WHERE id = 1').get()?.revision ?? 0
    const { active, retirements } = pageGuidance(db)
    const machines = db.prepare(`
      SELECT exchanges.machine AS label, exchanges.at AS syncedAt, receipts.revision,
        receipts.revision = ? AND receipts.digest = exchanges.digest AND receipts.matched = 1 AS matched
      FROM exchanges LEFT JOIN receipts USING (machine) ORDER BY label
    `).all(revision).map((machine) => ({ ...machine, matched: Boolean(machine.matched) }))
    const changes = db.prepare('SELECT id, fingerprint, subject, kind, machine, at FROM memory_changes ORDER BY id DESC LIMIT ?')
      .all(recentLimit).map(({ fingerprint, ...change }) => ({ ...change, guidance: change.kind === 'Retired' ? null : active.get(fingerprint)?.learning ?? null }))
    const confirmations = confirmationsFor({ db, active, retirements })
    return { dataVersion: memoryDataVersion, revision, machines, changes, confirmations }
  } finally {
    db.close()
  }
}

/** Snapshots the live database, including commits still in its WAL. */
export const backupHubDb = async ({ database, destination }) => {
  const { backup } = await import('node:sqlite')
  if (!backup) throw new Error('hub backup requires Node.js 22.16+ on the 22.x line or Node.js 23.8+')
  const db = new DatabaseSync(database, { readOnly: true })
  try {
    await backup(db, destination)
  } finally {
    db.close()
  }
}

/** Opens a snapshot read-only and refuses it unless SQLite's integrity check passes. */
export const verifySnapshot = (path) => {
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    if (db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') throw new Error('the hub snapshot failed its integrity check')
  } finally {
    db.close()
  }
}

/** Deletes sync-log rows older than `days`, keeping the current revision's. Returns the count. */
export const pruneSyncLog = ({ database, days = 90, now = Date.now() }) => {
  const db = new DatabaseSync(database, { timeout: 5000 })
  try {
    return Number(db.prepare('DELETE FROM revisions WHERE at < ? AND revision < (SELECT COALESCE(MAX(revision), 0) FROM revisions)')
      .run(new Date(now - days * 86400000).toISOString()).changes)
  } finally {
    db.close()
  }
}

/** Opens hub.db, creating its tables, and returns the hub's sync operations. */
export const openHubDb = (path) => {
  const db = new DatabaseSync(path)
  db.exec('PRAGMA journal_mode = WAL')
  db.exec(schema)
  // Whether a machine's latest exchange carried project subscriptions; an older release leaves 0.
  if (!db.prepare('PRAGMA table_info(exchanges)').all().some(({ name }) => name === 'projects')) {
    db.exec('ALTER TABLE exchanges ADD COLUMN projects INTEGER NOT NULL DEFAULT 0')
  }
  const readMemory = db.prepare('SELECT revision, state FROM memory WHERE id = 1')
  const writeMemory = db.prepare('INSERT INTO memory (id, revision, state) VALUES (1, ?, ?) ON CONFLICT (id) DO UPDATE SET revision = excluded.revision, state = excluded.state')
  const addRevision = db.prepare('INSERT INTO revisions (revision, digest, at) VALUES (?, ?, ?)')
  const addChange = db.prepare('INSERT INTO memory_changes (fingerprint, subject, kind, machine, at) VALUES (?, ?, ?, ?, ?)')
  const pruneChanges = db.prepare('DELETE FROM memory_changes WHERE id <= (SELECT id FROM memory_changes ORDER BY id DESC LIMIT 1 OFFSET ?)')
  const lastExchange = db.prepare('SELECT revision, digest FROM exchanges WHERE machine = ?')
  const addOrigin = db.prepare('INSERT OR IGNORE INTO origins (entry_id, machine, at) VALUES (?, ?, ?)')
  const originOf = db.prepare('SELECT machine FROM origins WHERE entry_id = ?')
  const recordExchange = db.prepare('INSERT INTO exchanges (machine, revision, digest, at, projects) VALUES (?, ?, ?, ?, ?) ON CONFLICT (machine) DO UPDATE SET revision = excluded.revision, digest = excluded.digest, at = excluded.at, projects = excluded.projects')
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
    exchange: ({ machine, state, subscriptions = [] }) => transaction(() => {
      const at = new Date().toISOString()
      const row = readMemory.get()
      const stored = row ? validateSyncState(JSON.parse(row.state)) : emptyState()
      let merged
      try {
        merged = mergeStates([stored, state])
      } catch (error) {
        throw Object.assign(error, { code: 'MERGE_REFUSED' })
      }
      const projected = projectState(merged)
      const wholeDigest = stateDigest(projected)
      const exchangeBytes = Buffer.byteLength(JSON.stringify({
        subscriptions, ...(projected.projects ? { projectRestore: true } : {}),
        state: { schemaVersion: 3, ...projected }, digest: wholeDigest,
      }))
      if (exchangeBytes > maxExchangeBytes) {
        throw Object.assign(new Error('merged state exceeds the exchange limit'), { code: 'EXCHANGE_TOO_LARGE' })
      }
      let revision = row?.revision ?? 0
      if (!row || wholeDigest !== stateDigest(stored)) {
        revision += 1
        addRevision.run(revision, wholeDigest, at)
        for (const change of memoryChanges({ before: projectState(stored), after: projected })) addChange.run(...change, machine, at)
        pruneChanges.run(recentLimit)
      }
      writeMemory.run(revision, JSON.stringify({ schemaVersion: 3, ...merged }))
      for (const id of entryIds(state)) addOrigin.run(id, machine, at)
      const answer = { schemaVersion: 3, ...selectProjects(projected, subscriptions) }
      const digest = stateDigest(answer)
      recordExchange.run(machine, revision, digest, at, subscriptions.length > 0 ? 1 : 0)
      const origins = Object.fromEntries(entryIds(answer).map((id) => [id, originOf.get(id)?.machine]).filter(([, label]) => label))
      return { revision, state: answer, digest, origins }
    }),
    /** Matches a receipt to this machine's latest exchange, including its subscribed view. */
    receipt: ({ machine, revision, digest }) => {
      const exchange = lastExchange.get(machine)
      const matched = exchange?.revision === revision && exchange.digest === digest
      recordReceipt.run(machine, revision, digest, matched ? 1 : 0, new Date().toISOString())
      return { recorded: true }
    },
    /**
     * One row for each label, and for any other machine that exchanged: its latest exchange and
     * receipt times, the receipt's revision, whether the receipt matched that exchange, and
     * whether the exchange carried project subscriptions. Unknown values are null.
     */
    status: (labels) => {
      const revision = readMemory.get()?.revision ?? 0
      const rows = db.prepare(`
        SELECT exchanges.machine AS label, exchanges.at AS exchangeAt, exchanges.projects, receipts.at AS receiptAt,
          receipts.revision AS receiptRevision,
          receipts.revision = exchanges.revision AND receipts.digest = exchanges.digest AND receipts.matched = 1 AS matched
        FROM exchanges LEFT JOIN receipts USING (machine)
      `).all()
      const byLabel = new Map(rows.map((row) => [row.label, row]))
      const machines = [...new Set([...labels, ...byLabel.keys()])].sort().map((label) => {
        const row = byLabel.get(label)
        return {
          label, exchangeAt: row?.exchangeAt ?? null, receiptAt: row?.receiptAt ?? null, receiptRevision: row?.receiptRevision ?? null,
          matched: row?.receiptAt ? row.matched === 1 : null, projects: row ? row.projects === 1 : null,
        }
      })
      return { revision, machines }
    },
    /** Returns the first-delivery machine of an entry, for tests and the Memory page. */
    originOf: (id) => originOf.get(id)?.machine ?? null,
    receipts: () => db.prepare('SELECT machine, revision, digest, matched FROM receipts ORDER BY machine').all()
      .map((row) => ({ ...row, matched: row.matched === 1 })),
    close: () => db.close(),
  }
}
