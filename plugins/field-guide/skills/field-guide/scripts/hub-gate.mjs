// Serve identity and the local socket boundary shared by both hubs.
import { lstatSync, unlinkSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { isIP } from 'node:net'
import { dirname, isAbsolute } from 'node:path'

const maxSocketPathBytes = 107
const devLabel = 'dev'
export const defaultTailscaleSocket = '/var/run/tailscale/tailscaled.sock'
const whoisTimeoutMs = 5000
// Browsers send at least one of these on machine requests.
const browserHeaders = ['origin', 'sec-fetch-site']
const fail = (message) => { throw new Error(message) }

export class Refusal extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

export const refuse = (status, message) => {
  throw new Refusal(status, message)
}

// Header values as received, before Node folds or drops duplicates. Names are case-insensitive.
export const receivedHeaders = (rawHeaders) => {
  const headers = new Map()
  for (let index = 0; index < rawHeaders.length; index += 2) {
    const name = rawHeaders[index].toLowerCase()
    headers.set(name, [...(headers.get(name) ?? []), rawHeaders[index + 1]])
  }
  return headers
}

// A gate header must arrive once, with one value.
export const single = ({ headers, name }) => {
  const values = headers.get(name) ?? []
  if (values.length !== 1 || values[0].includes(',')) refuse(403, `${name} must appear exactly once with one value`)
  return values[0].trim()
}

// Rule 1: only `tailscale serve` reaches the socket, and it asserts the caller's login.
export const checkServedRequest = ({ headers, config }) => {
  if (single({ headers, name: 'host' }) !== 'localhost') refuse(403, 'host must be localhost')
  if (single({ headers, name: 'x-forwarded-host' }) !== config.host) refuse(403, 'x-forwarded-host is not this hub')
  if (!config.logins.includes(single({ headers, name: 'tailscale-user-login' }))) refuse(403, 'this login may not use the hub')
}

export const checkDevRequest = ({ headers, port }) => {
  if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(single({ headers, name: 'host' }))) refuse(403, 'host must be this dev hub')
}

// Rules 2 and 3: a machine route refuses browsers, then names the machine from its stable node ID.
export const machineLabel = async ({ headers, config, whois }) => {
  if (browserHeaders.some((name) => headers.has(name))) refuse(403, 'machine routes refuse browser requests')
  return nodeLabel({ headers, config, whois })
}

/** The enrolled machine that tailscaled names for the caller. A page that needs it checks the browser itself. */
export const nodeLabel = async ({ headers, config, whois }) => {
  if (!config) return devLabel
  const address = single({ headers, name: 'x-forwarded-for' })
  if (isIP(address) === 0) refuse(403, 'x-forwarded-for must be one address')
  let identity
  try {
    identity = await whois(address)
  } catch {
    refuse(403, 'the caller\'s node could not be identified')
  }
  const stableId = identity?.Node?.StableID
  if (typeof stableId !== 'string' || !Object.hasOwn(config.machines, stableId)) refuse(403, 'this node is not enrolled')
  return config.machines[stableId]
}

// A private directory is the hub's access control on its own host: only its user may enter the
// directories that hold its socket and hub.db, whatever modes the files inside get.
export const requirePrivateDirectory = (path, expectedMode) => {
  const directory = lstatSync(path, { throwIfNoEntry: false })
  const permissionMask = expectedMode === undefined ? 0o077 : 0o777
  if (!directory?.isDirectory() || directory.uid !== process.getuid() || (directory.mode & permissionMask) !== (expectedMode ?? 0)) {
    fail(`${path} must be a directory, not a link, owned by this user, that no one else can enter (mode 0700)`)
  }
}

export const prepareSocket = (socket) => {
  if (!isAbsolute(socket)) fail('socket must be an absolute path')
  if (Buffer.byteLength(socket) > maxSocketPathBytes) fail(`socket path is longer than ${maxSocketPathBytes} bytes`)
  requirePrivateDirectory(dirname(socket))
  const existing = lstatSync(socket, { throwIfNoEntry: false })
  if (existing && !existing.isSocket()) fail(`${socket} exists and is not a socket`)
  if (existing) unlinkSync(socket)
}

// tailscaled's LocalAPI answers whois for an address on the tailnet with the node and its owner.
export const tailscaleWhois = (socketPath) => (address) => new Promise((resolveWhois, rejectWhois) => {
  const request = httpRequest({
    socketPath,
    host: 'local-tailscaled.sock',
    path: `/localapi/v0/whois?addr=${encodeURIComponent(address)}`,
    timeout: whoisTimeoutMs,
  }, (response) => {
    const chunks = []
    response.on('error', rejectWhois)
    response.on('close', () => {
      if (!response.complete) rejectWhois(new Error('whois closed before the response completed'))
    })
    response.on('data', (chunk) => chunks.push(chunk))
    response.on('end', () => {
      if (response.statusCode !== 200) return rejectWhois(new Error(`whois answered ${response.statusCode}`))
      try {
        return resolveWhois(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch (error) {
        return rejectWhois(error)
      }
    })
  })
  request.on('timeout', () => request.destroy(new Error('whois timed out')))
  request.on('error', rejectWhois)
  request.end()
})
