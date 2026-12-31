// The only projection from transcript-derived rows to the closed ingest envelope.
import { createHmac, randomBytes } from 'node:crypto'
import { closeSync, constants, fstatSync, linkSync, openSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { getState, setState, writeLedger } from './client-ledger.mjs'
import { writeAtomic } from './client-files.mjs'
import { pick, serializeEnvelope } from './dream-wire-schema.mjs'

const keyAt = (path) => {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.uid !== process.getuid() || (stat.mode & 0o777) !== 0o600 || stat.size !== 64) throw new Error('wire.key must be a mode 0600 key file')
    if (stat.nlink !== 1) throw new Error(`wire.key must have link count 1 (found link count ${stat.nlink})`)
    const key = readFileSync(fd, 'utf8')
    if (!/^[0-9a-f]{64}$/u.test(key)) throw new Error('invalid wire.key')
    return Buffer.from(key, 'hex')
  } finally {
    closeSync(fd)
  }
}

const loadOrCreateKey = ({ db, path, fingerprint, create }) => {
  try {
    return keyAt(path)
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  if (fingerprint || db.prepare('SELECT 1 FROM days LIMIT 1').get()) {
    throw new Error('wire.key is missing for this ledger')
  }
  if (!create) return null
  writeAtomic({ path, text: randomBytes(32).toString('hex'), publish: linkSync })
  return keyAt(path)
}

export const wireKey = ({ db, root, create = true }) => writeLedger({ db, action: () => {
  // A collector killed after linkSync can leave the temporary name for the same inode.
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (entry.isFile() && /^wire[.]key[.].+[.]tmp$/u.test(entry.name)) rmSync(join(root, entry.name), { force: true })
  }
  const name = 'wireKeyFingerprint'
  const fingerprint = getState(db, name)
  const key = loadOrCreateKey({ db, path: join(root, 'wire.key'), fingerprint, create })
  if (!key) return null
  const actual = createHmac('sha256', key).update('wire-key-fingerprint\0v1').digest('hex')
  if (fingerprint && fingerprint !== actual) throw new Error('wire.key does not match this ledger')
  if (!fingerprint) setState({ db, name, value: actual })
  return key
} })

// Only a non-empty string is an identifier; anything else would key to a shared, wrong value.
const keyed = (key) => (kind, id) => {
  if (typeof id !== 'string' || id === '') throw new Error(`wire row has an invalid ${kind} identifier`)
  return `k:${createHmac('sha256', key).update(`${kind}\0${id}`).digest('hex')}`
}

const project = ({ row, keyOf }) => {
  const { kind, date } = row
  const base = { kind, date }
  switch (kind) {
    case 'session':
      return { ...base, ...pick(row, ['host', 'sessionKind', 'source', 'typedPrompts', 'turns', 'tools', 'wallMinutes', 'transcriptRows', 'models', 'reliability']), session: keyOf('session', row.session) }
    case 'review-round':
      return { ...base, ...pick(row, ['host', 'reviewKind', 'round', 'findings', 'newFindings', 'preventable', 'verdict', 'outcomes', 'models']), id: keyOf('review', row.id),
        session: keyOf('session', row.session), run: keyOf('run', row.run), pr: row.pr === null ? null : keyOf('pr', row.pr) }
    case 'review-arbiter':
      return { ...base, ...pick(row, ['host', 'model']), id: keyOf('review', row.id), session: keyOf('session', row.session), run: row.run === null ? null : keyOf('run', row.run) }
    case 'delegate':
      return { ...base, ...pick(row, ['host', 'role', 'group', 'provider', 'native', 'remote', 'restart']), id: keyOf('delegate', row.id),
        session: keyOf('session', row.session), task: keyOf('task', row.task) }
    case 'follow-up':
      return { ...base, ...pick(row, ['host', 'role', 'n', 'mode', 'afterHandback', 'chars', 'source']), id: keyOf('delegate', row.id),
        task: keyOf('task', row.task), send: keyOf('send', row.send) }
    case 'delegate-cancel':
      return { ...base, id: keyOf('delegate', row.id), task: keyOf('task', row.task) }
    case 'other-send':
      return { ...base, id: keyOf('delegate', row.id), send: keyOf('send', row.send) }
    case 'escaped-fixes':
      return { ...base, ...pick(row, ['week', 'fixes', 'reviewed', 'pending']) }
    default:
      throw new Error('unknown collector row')
  }
}

export const encodeDay = ({ key, day, facts }) => {
  const keyOf = keyed(key)
  return serializeEnvelope({ date: day.date, rows: [day, ...facts.map((row) => project({ row, keyOf }))] })
}
