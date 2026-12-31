// Reads one bounded JSON request body.
import { refuse } from './hub-gate.mjs'

const jsonMediaTypes = new Set(['application/json', 'application/json;charset=utf-8'])

export const readJsonBody = async ({ request, response, headers, maxBytes }) => {
  const types = headers.get('content-type') ?? []
  if (types.length !== 1 || !jsonMediaTypes.has(types[0].toLowerCase().replace(/\s+/gu, ''))) refuse(415, 'the body must be application/json')
  const declared = Number(headers.get('content-length')?.[0] ?? 0)
  if (declared > maxBytes) refuse(413, 'the body is too large')
  if (headers.get('expect')?.[0]?.toLowerCase() === '100-continue') response.writeContinue()
  const chunks = []
  let size = 0
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length
    if (size > maxBytes) refuse(413, 'the body is too large')
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    return refuse(400, 'the body must be valid JSON')
  }
}
