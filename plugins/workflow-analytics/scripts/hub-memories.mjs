// The Memories page. It reads and changes the Field Guide of the machine the hub runs on, only
// through that guide's installed CLI, and only for the enrolled machines the hub config lists.
// Memory text leaves this module in the page data and the answer to a change, never in an error or
// a log line.
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { readJsonBody } from './hub-body.mjs'
import { nodeLabel, Refusal, refuse, single } from './hub-gate.mjs'

export const memoriesPath = '/memories'
export const memoryChangePath = '/memories/change'

const maxChangeBytes = 1024
const guideTimeoutMs = 20_000
const maxGuideBytes = 32 * 1024 * 1024
const changeFields = ['action', 'id', 'revision']
const changeActions = ['promote', 'remove', 'undo']
const guidanceId = /^guidance:v1:[0-9a-f]{64}$/u
const refusalStatus = { 'stale-revision': 409, 'not-allowed': 409, busy: 503, 'older-plugin': 503 }

// Resolves to the command's result, or null when it gave none. The child's output and the error
// can quote memory text, so the log names only the command and its exit status.
const runGuide = ({ guideRoot, args }) => new Promise((resolve) => {
  const script = join(guideRoot, 'runner', 'scripts', 'field-guide.mjs')
  const options = { encoding: 'utf8', timeout: guideTimeoutMs, maxBuffer: maxGuideBytes }
  execFile(process.execPath, [script, 'memories', ...args, '--guide-root', guideRoot], options, (error, stdout) => {
    try {
      resolve(JSON.parse(stdout).result)
    } catch {
      process.stderr.write(`workflow-analytics-hub: field-guide memories ${args[0]} failed with status ${error?.code ?? error?.signal ?? 0}\n`)
      resolve(null)
    }
  })
})

const readChange = (body) => {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) refuse(400, 'the body must be an object')
  const fields = Object.keys(body)
  if (fields.length !== changeFields.length || changeFields.some((field) => !fields.includes(field))) refuse(400, 'the body must hold only action, id, and revision')
  const { action, id, revision } = body
  if (!changeActions.includes(action)) refuse(400, 'unknown action')
  if (typeof id !== 'string' || id.length !== 76 || !guidanceId.test(id)) refuse(400, 'invalid memory ID')
  if (!Number.isSafeInteger(revision) || revision < 0) refuse(400, 'invalid revision')
  return { action, id, revision }
}

// A write must come from this page: browsers set both headers, and a page cannot forge them.
const checkSamePage = ({ headers, origin }) => {
  if (single({ headers, name: 'origin' }) !== origin) refuse(403, 'invalid origin')
  if (single({ headers, name: 'sec-fetch-site' }) !== 'same-origin') refuse(403, 'invalid fetch site')
}

/**
 * Returns the page's two operations for one guide. Each checks that the caller's node is a listed
 * machine, because the login alone also covers machines that must not see this text.
 */
export const createMemories = ({ guideRoot, machines, config, whois }) => {
  const requireListed = async (headers) => {
    if (!machines.includes(await nodeLabel({ headers, config, whois }))) refuse(403, 'this machine may not open memories')
  }
  const list = async () => {
    const result = await runGuide({ guideRoot, args: ['list'] })
    return result && { ...result, asOf: new Date().toISOString() }
  }
  const apply = async ({ action, id, revision }) => {
    const result = await runGuide({ guideRoot, args: [action, id, '--revision', String(revision)] })
    if (!result) return { status: 502, body: { error: 'the guide could not be changed' } }
    if (result.outcome === 'refused') return { status: refusalStatus[result.reason] ?? 502, body: { error: 'the guide refused the change', reason: result.reason } }
    return { status: 200, body: { status: result.status, list: await list() } }
  }
  // One write at a time. The guide also has its own lock, against sync and the hooks.
  let queue = Promise.resolve()
  return {
    pageData: async (headers) => {
      try {
        await requireListed(headers)
      } catch (error) {
        if (error instanceof Refusal) return { state: 'limited' }
        throw error
      }
      const result = await list()
      return result ? { state: 'ready', ...result } : { state: 'unavailable' }
    },
    change: async ({ request, response, headers, origin }) => {
      if (request.method !== 'POST') refuse(405, 'method not allowed')
      checkSamePage({ headers, origin })
      await requireListed(headers)
      const change = readChange(await readJsonBody({ request, response, headers, maxBytes: maxChangeBytes }))
      const answer = queue.then(() => apply(change))
      queue = answer.catch(() => {})
      return answer
    },
  }
}
