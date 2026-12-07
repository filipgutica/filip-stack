import { randomUUID } from 'node:crypto'
import { closeSync, constants, fchmodSync, fstatSync, fsyncSync, mkdirSync, openSync, readFileSync, readSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { isIP } from 'node:net'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

export const defaultRoot = () => join(homedir(), '.workflow-analytics')

export const readJson = (path) => {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    return null
  }
}

export const writeAtomic = ({ path, text, publish = renameSync }) => {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const temp = `${path}.${randomUUID()}.tmp`
  try {
    const fd = openSync(temp, 'wx', 0o600)
    try {
      fchmodSync(fd, 0o600)
      writeFileSync(fd, text)
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    publish(temp, path)
  } finally {
    rmSync(temp, { force: true })
  }
}

export const writeJson = (path, value) => writeAtomic({ path, text: JSON.stringify(value) + '\n' })

// Inputs must be bounded regular files, even when a path has been replaced by a link.
export const readBoundedText = ({ path, limit, label = 'regular file' }) => {
  let fd
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.size > limit) throw new Error(`expected a ${label} of at most ${limit} bytes`)
    const bytes = Buffer.alloc(limit + 1)
    const count = readSync(fd, bytes)
    if (count > limit) throw new Error(`file exceeds ${limit} bytes`)
    return bytes.toString('utf8', 0, count)
  } finally {
    closeSync(fd)
  }
}

export const readSmallJson = (path, limit = 4096) => {
  const text = readBoundedText({ path, limit, label: 'JSON file' })
  return text === null ? null : JSON.parse(text)
}

export const hubOrigin = ({ value, dev }) => {
  const invalidOrigin = () => new Error('hub URL must be an HTTPS origin or a loopback dev origin')
  let url
  try {
    url = new URL(value)
  } catch {
    throw invalidOrigin()
  }
  const hostname = url.hostname.replace(/^\[|\]$/gu, '')
  const validScheme = (url.protocol === 'https:' && !isIP(hostname))
    || (dev && url.protocol === 'http:' && hostname === '127.0.0.1')
  if (!validScheme || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw invalidOrigin()
  return url.origin
}

export const readHub = ({ root, dev }) => {
  const config = readSmallJson(join(root, 'hub.json'))
  if (!config) return null
  if (Object.keys(config).length !== 2 || typeof config.push !== 'boolean' || typeof config.url !== 'string') {
    throw new Error('hub.json must contain url and push')
  }
  return { url: hubOrigin({ value: config.url, dev }), push: config.push }
}
