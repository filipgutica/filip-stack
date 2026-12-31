import { appendRecord, validateRecord } from './record.mjs'
import { pathFor, updateRecord, viewPathFor } from './store.mjs'
import { render } from './view.mjs'

async function readUpdates() {
  const chunks = []
  let size = 0
  for await (const chunk of process.stdin) {
    size += chunk.length
    if (size > 1024 * 1024) throw new Error('Update exceeds 1 MiB.')
    chunks.push(chunk)
  }
  try {
    const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))
    return Array.isArray(value) ? value : [value]
  } catch {
    throw new Error('Expected a JSON entry or array on stdin.')
  }
}

async function run([command, environmentId, threadId, ...flags]) {
  if (!['append', 'view'].includes(command) || !environmentId || !threadId ||
      flags.length > 1 || (flags.length && flags[0] !== '--mirror')) {
    throw new Error('Use append or view, then environmentId threadId [--mirror].')
  }
  const updates = command === 'append' ? await readUpdates() : null
  const record = updateRecord(environmentId, threadId, old => {
    if (updates) return appendRecord(old, environmentId, threadId, updates)
    if (!old) throw new Error('No checkpoint for this thread.')
    return validateRecord(old, environmentId, threadId)
  }, flags.includes('--mirror'), render)
  console.log(JSON.stringify({
    revision: record.revision, updatedAt: record.updatedAt,
    record: pathFor(environmentId, threadId), view: viewPathFor(environmentId, threadId),
  }))
}

run(process.argv.slice(2)).catch(error => {
  console.error('Thread record: ' + (error.code ?? error.message))
  process.exitCode = 1
})
