import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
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
    writeFileSync(temp, text, { flag: 'wx', mode: 0o600, flush: true })
    publish(temp, path)
  } finally {
    rmSync(temp, { force: true })
  }
}

export const writeJson = (path, value) => writeAtomic({ path, text: JSON.stringify(value) + '\n' })

export const hubOrigin = (value) => {
  const invalidOrigin = () => new Error('hub URL must be an HTTPS origin or a loopback dev origin')
  let url
  try {
    url = new URL(value)
  } catch {
    throw invalidOrigin()
  }
  const validScheme = url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === '127.0.0.1')
  if (!validScheme || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw invalidOrigin()
  return url.origin
}

export const readHub = (root) => {
  const config = readJson(join(root, 'hub.json'))
  if (!config) return null
  if (Object.keys(config).length !== 2 || typeof config.push !== 'boolean' || typeof config.url !== 'string') {
    throw new Error('hub.json must contain url and push')
  }
  return { url: hubOrigin(config.url), push: config.push }
}
