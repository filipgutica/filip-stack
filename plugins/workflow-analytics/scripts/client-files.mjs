import { readFileSync } from 'node:fs'
import { isIP } from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { readSmallJson } from './runner-files.mjs'

export { readSmallJson, writeAtomic, writeJson } from './runner-files.mjs'

export const defaultRoot = () => join(homedir(), '.workflow-analytics')

export const readJson = (path) => {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    return null
  }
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
