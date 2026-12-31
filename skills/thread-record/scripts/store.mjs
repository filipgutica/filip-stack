import { spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import {
  closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync,
  rmdirSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'

const folder = '.thread-record'

export function pathFor(environmentId, threadId) {
  const key = createHash('sha256').update(JSON.stringify([environmentId, threadId])).digest('hex')
  return join(homedir(), folder, key + '.json')
}

export function viewPathFor(environmentId, threadId) {
  return pathFor(environmentId, threadId).replace(/\.json$/u, '.html')
}

function privatePath(path, directory = false) {
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (!stat) return false
  const valid = directory ? stat.isDirectory() : stat.isFile() && stat.nlink === 1
  if (!valid || (stat.mode & 0o077) || stat.uid !== process.getuid?.()) {
    throw new Error('Expected a private thread record path owned by this user.')
  }
  return true
}

function ensureDirectory(path) {
  mkdirSync(path, { recursive: true, mode: 0o700 })
  privatePath(path, true)
}

function checkSize(bytes) {
  if (bytes > 1024 * 1024) throw new Error('Thread record exceeds the 1 MiB read limit.')
}

function readPrivate(path) {
  if (!privatePath(path)) return null
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    checkSize(fstatSync(fd).size)
    return readFileSync(fd, 'utf8')
  } finally {
    closeSync(fd)
  }
}

function readObject(path) {
  const text = readPrivate(path)
  if (text === null) return null
  try {
    const record = JSON.parse(text)
    if (record && typeof record === 'object' && !Array.isArray(record)) return record
  } catch {
    // JSON.parse errors can contain fragments of private text.
  }
  throw new Error('Invalid thread record. Existing data left intact.')
}

export function readRecord(environmentId, threadId) {
  const file = pathFor(environmentId, threadId)
  return privatePath(dirname(file), true) ? readObject(file) : null
}

function git(args, input) {
  const result = spawnSync('git', ['-c', 'core.fsmonitor=false', ...args], {
    encoding: 'utf8', input, timeout: 5000,
    env: { PATH: process.env.PATH, HOME: homedir() },
  })
  if (result.error || result.status !== 0) throw new Error('Git could not verify a private mirror.')
  return result.stdout
}

function mirrorPath(file, record) {
  // A site build can publish a nested public directory even when Git ignores it.
  if (git(['rev-parse', '--is-inside-work-tree', '--show-prefix']) !== 'true\n\n') {
    throw new Error('Run --mirror from the Git checkout root.')
  }
  const target = join(folder, basename(file))
  const ignore = join(folder, '.gitignore')
  if (git(['ls-files', '--cached', '--', folder])) throw new Error('Git tracks the mirror path.')
  ensureDirectory(folder)
  const rules = readPrivate(ignore)
  if (rules === null) writeFileSync(ignore, '*\n', { flag: 'wx', mode: 0o600 })
  else if (rules !== '*\n') throw new Error('Unexpected mirror ignore rules.')
  const old = readObject(target)
  if (old && (old.threadId !== record.threadId || old.environmentId !== record.environmentId)) {
    throw new Error('Mirror identity mismatch.')
  }
  const paths = [ignore, target, ''].join('\0')
  if (git(['check-ignore', '-z', '--stdin'], paths) !== paths) throw new Error('Git does not ignore both mirror files.')
  return target
}

function replace(path, text) {
  const temporary = path + '.' + randomUUID()
  const fd = openSync(temporary, 'wx', 0o600)
  try {
    try {
      writeFileSync(fd, text, { flush: true })
    } finally {
      closeSync(fd)
    }
    renameSync(temporary, path)
  } catch (error) {
    unlinkSync(temporary)
    throw error
  }
}

export function updateRecord(environmentId, threadId, transform, mirror = false, render) {
  const file = pathFor(environmentId, threadId)
  ensureDirectory(dirname(file))
  const lock = file + '.lock'
  try {
    mkdirSync(lock, { mode: 0o700 })
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error('Thread record busy. Retry after the other writer finishes.')
    throw error
  }
  try {
    const next = transform(readRecord(environmentId, threadId))
    const text = JSON.stringify(next)
    checkSize(Buffer.byteLength(text))
    const view = viewPathFor(environmentId, threadId)
    if (render) privatePath(view)
    const html = render?.(next)
    const target = mirror && mirrorPath(file, next)
    // Only the JSON file is authoritative. Rebuild projections even on an idempotent retry.
    replace(file, text)
    try {
      if (render) replace(view, html)
      if (target) replace(target, text)
    } catch {
      throw new Error('Record saved locally. Retry this update to refresh the view or mirror.')
    }
    return next
  } finally {
    rmdirSync(lock)
  }
}
