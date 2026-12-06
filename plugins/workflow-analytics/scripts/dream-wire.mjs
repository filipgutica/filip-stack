// The only projection from transcript-derived rows to the closed ingest envelope.
import { createHmac, randomBytes } from 'node:crypto'
import { closeSync, constants, fstatSync, linkSync, openSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeAtomic } from './client-files.mjs'
import { pick, serializeEnvelope } from './dream-wire-schema.mjs'

const keyAt = (path) => {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || (stat.mode & 0o777) !== 0o600 || stat.size !== 64) throw new Error('wire.key must be a mode 0600 key file')
    const key = readFileSync(fd, 'utf8')
    if (!/^[0-9a-f]{64}$/u.test(key)) throw new Error('invalid wire.key')
    return Buffer.from(key, 'hex')
  } finally {
    closeSync(fd)
  }
}

const wireKey = (root) => {
  const path = join(root, 'wire.key')
  try {
    return keyAt(path)
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  try {
    writeAtomic({ path, text: randomBytes(32).toString('hex'), publish: linkSync })
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
  }
  return keyAt(path)
}

const keyed = (key) => (kind, id) => `k:${createHmac('sha256', key).update(`${kind}\0${id}`).digest('hex')}`

const project = ({ row, keyOf }) => {
  const { kind, date } = row
  const base = { kind, date }
  switch (kind) {
    case 'session':
      return { ...base, ...pick(row, ['host', 'sessionKind', 'source', 'typedPrompts', 'turns', 'tools', 'wallMinutes', 'transcriptRows', 'models']), session: keyOf('session', row.session) }
    case 'review-round':
      return { ...base, ...pick(row, ['host', 'reviewKind', 'round', 'findings', 'newFindings', 'preventable', 'verdict']), id: keyOf('review', row.id),
        session: keyOf('session', row.session), run: keyOf('run', row.run), pr: row.pr === null ? null : keyOf('pr', row.pr) }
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
    default:
      throw new Error('unknown collector row')
  }
}

export const encodeDay = ({ root, day, facts }) => {
  const keyOf = keyed(wireKey(root))
  return serializeEnvelope({ date: day.date, rows: [day, ...facts.map((row) => project({ row, keyOf }))] })
}
