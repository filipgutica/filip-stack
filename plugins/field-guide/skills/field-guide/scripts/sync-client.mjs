// The memory sync client: `field-guide.mjs sync` sends this store's shared guidance to the hub and
// imports the merged state it answers. It runs only when <guide-root>/hub.json names a hub. The
// CLI passes its store functions in as `store`, so this module does not import the CLI back.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { assertClosedFields, assertObject, emptyAnnotations, fail, validateSyncState } from './portable-schema.mjs'
import { mergeStates, projectState, stateDigest, verifyNothingLost } from './sync-merge.mjs'

const syncStateVersion = 1
const digestPattern = /^[0-9a-f]{64}$/u
const annotationIdPattern = /^annotation:v1:[0-9a-f]{64}$/u
// A machine label from the hub's machine map. Only this shape is ever shown to the user.
const machineLabelPattern = /^[a-z0-9-]{1,32}$/u
// Two requests and two imports must finish well inside the 60-second age at which a lock is stale.
const requestTimeoutMs = 20_000

// Sync touches the guide's shared files only, so it runs outside any repository.
const syncFilesFor = ({ guideRoot, store }) => ({
  ...store.guideFilesFor(guideRoot),
  guideRoot,
  rootIndex: join(guideRoot, 'init.md'),
  hubFile: join(guideRoot, 'hub.json'),
  syncStateFile: join(guideRoot, 'sync-state.json'),
  syncLockFile: join(guideRoot, 'sync.lock'),
})

const readJson = (path) => {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    fail(`${path} is not valid JSON: ${error.message}`)
  }
}

const loopbackHosts = new Set(['localhost', '127.0.0.1', '[::1]'])

// hub.json is { "url": "https://<hub host>" }. Plain HTTP is allowed only to this machine, for
// `field-guide-hub.mjs serve --dev`.
const readHubUrl = (hubFile) => {
  const config = readJson(hubFile)
  assertObject({ value: config, label: 'hub.json' })
  assertClosedFields({ value: config, fields: ['url'], label: 'hub.json' })
  let url
  try {
    url = new URL(config.url)
  } catch {
    fail('hub.json url must be an absolute URL')
  }
  const secure = url.protocol === 'https:' || (url.protocol === 'http:' && loopbackHosts.has(url.hostname))
  if (!secure || url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    fail('hub.json url must be https://<host> with no path, query, or user, or http on this machine')
  }
  return url.origin
}

const validateOrigins = (origins) => {
  assertObject({ value: origins, label: 'sync origins' })
  for (const [id, label] of Object.entries(origins)) {
    if (!annotationIdPattern.test(id) || typeof label !== 'string' || !machineLabelPattern.test(label)) fail('sync origins must map entry IDs to machine labels')
  }
  return origins
}

const validateRevision = (revision) => {
  if (!Number.isSafeInteger(revision) || revision < 0) fail('sync revision must be a non-negative integer')
  return revision
}

// sync-state.json holds the hub's last answer. It keeps what the store cannot: retirement sets of
// fingerprints this machine never held, and each confirmation's first-delivery machine. While
// pending, its import has not finished, so the next run imports it first.
const readSyncState = (syncStateFile) => {
  if (!existsSync(syncStateFile)) return null
  const file = readJson(syncStateFile)
  assertObject({ value: file, label: 'sync-state.json' })
  assertClosedFields({ value: file, fields: ['schemaVersion', 'pending', 'revision', 'digest', 'state', 'origins'], label: 'sync-state.json' })
  if (file.schemaVersion !== syncStateVersion) fail(`sync-state.json has unsupported schema version: ${file.schemaVersion}`)
  if (typeof file.pending !== 'boolean') fail('sync-state.json pending must be boolean')
  if (!digestPattern.test(file.digest)) fail('sync-state.json digest must be a SHA-256 digest')
  return { ...file, revision: validateRevision(file.revision), state: validateSyncState(file.state), origins: validateOrigins(file.origins) }
}

const writeSyncState = ({ store, syncStateFile, pending, revision, digest, state, origins }) => {
  const content = { schemaVersion: syncStateVersion, pending, revision, digest, state: { schemaVersion: 3, ...state }, origins }
  store.writeTextAtomically({ path: syncStateFile, content: `${JSON.stringify(content, null, 2)}\n`, mode: 0o600 })
}

const importState = ({ store, files, state }) => store.withMemoryLock({
  paths: files,
  action: () => store.importSharedState({ paths: files, input: state, incoming: state.annotations }),
})

// Returns a transport that posts JSON to the hub over HTTPS and returns the parsed answer.
const hubTransport = (origin) => async (path, body) => {
  const response = await fetch(new URL(path, origin), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(requestTimeoutMs),
  })
  if (response.status !== 200) fail(`hub answered ${path} with HTTP ${response.status}`)
  try {
    return JSON.parse(await response.text())
  } catch {
    fail(`hub answered ${path} with invalid JSON`)
  }
}

const validateAnswer = (answer) => {
  assertObject({ value: answer, label: 'hub answer' })
  assertClosedFields({ value: answer, fields: ['revision', 'state', 'digest', 'origins'], label: 'hub answer' })
  if (!digestPattern.test(answer.digest)) fail('hub answer digest must be a SHA-256 digest')
  return { revision: validateRevision(answer.revision), state: validateSyncState(answer.state), digest: answer.digest, origins: validateOrigins(answer.origins) }
}

// What the store holds after import: its shared state, plus the retirement sets of fingerprints
// it has no record of, which import cannot store and sync-state.json keeps instead.
const heldState = ({ local, received }) => {
  const known = new Set(local.fingerprints)
  return projectState(mergeStates([
    { active: local.active, retired: local.retired, annotations: local.annotations },
    { active: [], retired: received.retired.filter(({ fingerprint }) => !known.has(fingerprint)), annotations: emptyAnnotations() },
  ]))
}

/**
 * Runs one exchange with the hub, in order: replay a pending answer, send this store's state, keep
 * the answer as pending, import it and check that nothing was lost, then clear the mark and send
 * the receipt. A run that stops before the receipt reports failure, and the next run replays.
 */
export const runSync = async ({ guideRoot, post, store }) => {
  const files = syncFilesFor({ guideRoot, store })
  const saveSyncState = (fields) => writeSyncState({ store, ...files, ...fields })
  const localState = () => store.withMemoryLock({ paths: files, action: () => store.localSharedState(files) })
  const owner = store.acquireLock(files.syncLockFile)
  try {
    const previous = readSyncState(files.syncStateFile)
    if (previous?.pending) {
      importState({ store, files, state: previous.state })
      saveSyncState({ ...previous, pending: false })
    }
    const local = localState()
    const sent = projectState(mergeStates([
      { active: local.active, retired: local.retired, annotations: local.annotations },
      ...(previous ? [previous.state] : []),
    ]))
    const answer = validateAnswer(await post('/sync/v1/exchange', {
      subscriptions: [],
      state: { schemaVersion: 3, ...sent },
      digest: stateDigest(sent),
    }))
    if (stateDigest(answer.state) !== answer.digest) fail('hub answer digest does not match its state')
    verifyNothingLost({ sent, received: answer.state })
    const kept = { revision: answer.revision, digest: answer.digest, state: answer.state, origins: { ...answer.origins, ...previous?.origins } }
    saveSyncState({ ...kept, pending: true })
    const imported = importState({ store, files, state: answer.state })
    const held = heldState({ local: localState(), received: answer.state })
    verifyNothingLost({ sent: answer.state, received: held })
    if (stateDigest(held) !== answer.digest) fail('the store changed during sync; run sync again')
    saveSyncState({ ...kept, pending: false })
    await post('/sync/v1/receipt', { revision: answer.revision, digest: answer.digest })
    return { revision: answer.revision, digest: answer.digest, replayed: Boolean(previous?.pending), ...imported }
  } finally {
    store.releaseLock({ lockFile: files.syncLockFile, owner })
  }
}

/** `field-guide.mjs sync [--guide-root <path>]`. Without hub.json it does nothing. */
export const syncCommand = async ({ args, store }) => {
  const options = store.parseOptions(args)
  const unsupported = Object.keys(options).find((option) => option !== 'guide-root')
  if (unsupported) fail(`--${unsupported} is not supported for sync`)
  const guideRoot = store.guideRootFor(options['guide-root'])
  const { hubFile } = syncFilesFor({ guideRoot, store })
  const result = existsSync(hubFile)
    ? await runSync({ guideRoot, store, post: hubTransport(readHubUrl(hubFile)) })
    : { configured: false }
  process.stdout.write(`${JSON.stringify({ guideRoot, result }, null, 2)}\n`)
}
