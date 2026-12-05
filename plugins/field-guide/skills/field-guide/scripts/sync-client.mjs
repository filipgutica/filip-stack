// The memory sync client: `field-guide.mjs sync` sends this store's shared guidance to the hub and
// imports the merged state it answers. It runs only when <guide-root>/hub.json names a hub. The
// CLI passes its store functions in as `store`, so this module does not import the CLI back.
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { assertClosedFields, assertObject, emptyAnnotations, fail, fingerprintFor, validateAnnotations, validateSyncState } from './portable-schema.mjs'
import { mergeStates, projectState, stateDigest, stateOf, verifyNothingLost } from './sync-merge.mjs'

const syncStateVersion = 1
const digestPattern = /^[0-9a-f]{64}$/u
const annotationIdPattern = /^annotation:v1:[0-9a-f]{64}$/u
const guidanceIdPattern = /^guidance:v1:[0-9a-f]{64}$/u
const arrivalIdPattern = /^[0-9a-f-]{36}$/u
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
  arrivalsDir: join(guideRoot, 'sync-arrivals'),
  seedFile: join(guideRoot, 'sync-seed.json'),
})

// The dotfile route's two portable files, where `host-config.mjs` keeps them. This module cannot
// import host-config, so the path is computed here the same way.
const dotfilePaths = () => {
  const directory = join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'filip-stack')
  return { guidance: join(directory, 'field-guide.json'), annotations: join(directory, 'field-guide-annotations.json') }
}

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

// The seed manifest records what a machine's first sync must not change: the details of every
// shared record, the annotation sets, and the bytes of retrieval.json and proposals.json. A sync
// may add to the annotation sets but may change nothing else in it.
const seedVersion = 1
const fileHash = (path) => (existsSync(path) ? createHash('sha256').update(readFileSync(path)).digest('hex') : 'missing')
const annotationSets = (annotationsFile) => {
  const { records } = existsSync(annotationsFile) ? validateAnnotations(readJson(annotationsFile)) : emptyAnnotations()
  return Object.fromEntries(Object.entries(records).map(([fingerprint, record]) => [fingerprint, {
    confirmations: record.confirmations.map(({ id }) => id).sort(),
    triggers: record.triggers.map(({ id }) => id).sort(),
    acknowledged: [...record.acknowledged].sort(),
    revocations: [...record.revocations].sort(),
  }]))
}

// The caller holds the memory lock, so the store and its files are read as one.
const seedManifestOf = ({ local, files }) => ({
  details: local.details,
  annotations: annotationSets(files.annotationsFile),
  files: { retrieval: fileHash(files.retrievalFile), proposals: fileHash(files.proposalsFile) },
})

const readSeed = (seedFile) => {
  if (!existsSync(seedFile)) return null
  const seed = readJson(seedFile)
  assertObject({ value: seed, label: 'sync-seed.json' })
  assertClosedFields({ value: seed, fields: ['schemaVersion', 'verified', 'manifest'], label: 'sync-seed.json' })
  if (seed.schemaVersion !== seedVersion) fail(`sync-seed.json has unsupported schema version: ${seed.schemaVersion}`)
  if (typeof seed.verified !== 'boolean') fail('sync-seed.json verified must be boolean')
  assertObject({ value: seed.manifest, label: 'sync-seed.json manifest' })
  return seed
}

const writeSeed = ({ store, seedFile, verified, manifest }) => store.writeTextAtomically({
  path: seedFile, content: `${JSON.stringify({ schemaVersion: seedVersion, verified, manifest }, null, 2)}\n`, mode: 0o600,
})

/**
 * Fails unless the store still matches the seed manifest: every recorded detail hash and both file
 * hashes unchanged, and every recorded annotation set kept whole.
 */
const verifySeed = ({ manifest, current }) => {
  for (const [fingerprint, hash] of Object.entries(manifest.details)) {
    if (current.details[fingerprint] !== hash) fail(`sync changed this machine's details of ${fingerprint}; the seed manifest no longer matches`)
  }
  for (const [name, hash] of Object.entries(manifest.files)) {
    if (current.files[name] !== hash) fail(`sync changed ${name}.json; the seed manifest no longer matches`)
  }
  for (const [fingerprint, sets] of Object.entries(manifest.annotations)) {
    const now = current.annotations[fingerprint]
    for (const [name, ids] of Object.entries(sets)) {
      if (ids.some((id) => !now?.[name].includes(id))) fail(`sync lost ${name} of ${fingerprint}; the seed manifest no longer matches`)
    }
  }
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

const confirmationKey = ({ guidanceId, entryId }) => `${guidanceId} ${entryId}`

const validateArrivalBaseline = (arrival) => {
  assertObject({ value: arrival, label: 'arrival baseline' })
  assertClosedFields({ value: arrival, fields: ['id', 'before', 'parked'], label: 'arrival baseline' })
  if (typeof arrival.id !== 'string' || !arrivalIdPattern.test(arrival.id) || !Array.isArray(arrival.before)) fail('invalid arrival baseline')
  for (const key of arrival.before) {
    const [guidanceId, entryId, extra] = typeof key === 'string' ? key.split(' ') : []
    if (!guidanceIdPattern.test(guidanceId) || !annotationIdPattern.test(entryId) || extra !== undefined) fail('invalid arrival baseline entry')
  }
  if (arrival.parked !== undefined && (!Array.isArray(arrival.parked) ||
    arrival.parked.some((id) => typeof id !== 'string' || !annotationIdPattern.test(id)))) fail('invalid parked confirmation IDs')
}

// sync-state.json holds the hub's last answer. It keeps what the store cannot: retirement sets of
// fingerprints this machine never held, and each confirmation's first-delivery machine. While
// pending, its import has not finished, so the next run imports it first.
const readSyncState = (syncStateFile) => {
  if (!existsSync(syncStateFile)) return null
  const file = readJson(syncStateFile)
  assertObject({ value: file, label: 'sync-state.json' })
  assertClosedFields({ value: file, fields: ['schemaVersion', 'pending', 'revision', 'digest', 'state', 'origins', 'arrival'], label: 'sync-state.json' })
  if (file.schemaVersion !== syncStateVersion) fail(`sync-state.json has unsupported schema version: ${file.schemaVersion}`)
  if (typeof file.pending !== 'boolean') fail('sync-state.json pending must be boolean')
  if (!digestPattern.test(file.digest)) fail('sync-state.json digest must be a SHA-256 digest')
  if (file.arrival !== undefined) validateArrivalBaseline(file.arrival)
  return { ...file, revision: validateRevision(file.revision), state: validateSyncState(file.state), origins: validateOrigins(file.origins) }
}

const writeSyncState = ({ store, syncStateFile, pending, revision, digest, state, origins, arrival }) => {
  const content = { schemaVersion: syncStateVersion, pending, revision, digest, state: { schemaVersion: 3, ...state }, origins, ...(pending && arrival ? { arrival } : {}) }
  store.writeTextAtomically({ path: syncStateFile, content: `${JSON.stringify(content, null, 2)}\n`, mode: 0o600 })
}

// Replays use the same file. The hook can claim it after the pending mark has been cleared.
const writeArrivals = ({ store, arrivalsDir, arrivals, id }) => {
  if (arrivals.length === 0) return
  const path = join(arrivalsDir, `${id}.json`)
  if (existsSync(path)) return
  mkdirSync(arrivalsDir, { recursive: true, mode: 0o700 })
  const content = `${JSON.stringify({ schemaVersion: 1, arrivals }, null, 2)}\n`
  store.writeTextAtomically({ path, content, mode: 0o600 })
}

// Snapshot confirmations already counting and those waiting for a record supplied by the answer.
const arrivalBaseline = ({ store, files, state }) => {
  const local = store.localSharedState(files)
  const known = new Set(local.fingerprints)
  const parked = state.active
    .map(({ subjectKey, learning }) => fingerprintFor({ scope: { kind: 'shared' }, subjectKey, learning }))
    .filter((fingerprint) => !known.has(fingerprint))
    .flatMap((fingerprint) => local.annotations.records[fingerprint]?.confirmations.map(({ id }) => id) ?? [])
  return { id: randomUUID(), before: store.countedSharedConfirmations(files).map(confirmationKey), parked }
}

// Only announce confirmations supplied by the answer or unparked by its import. The saved
// baseline keeps newer local confirmations out of a replay.
const importState = ({ store, files, answer }) => store.withMemoryLock({
  paths: files,
  action: () => {
    const { state, origins } = answer
    const arrival = answer.arrival ?? arrivalBaseline({ store, files, state })
    if (!answer.arrival) writeSyncState({ store, ...files, ...answer, pending: true, arrival })
    const before = new Set(arrival.before)
    const received = Object.values(state.annotations.records).flatMap(({ confirmations }) => confirmations.map(({ id }) => id))
    const eligible = new Set([...received, ...(arrival.parked ?? [])])
    const imported = store.importSharedState({ paths: files, input: state, incoming: state.annotations, syncing: true })
    const arrivals = store.countedSharedConfirmations(files).filter((each) => eligible.has(each.entryId) && !before.has(confirmationKey(each)))
      .map(({ guidanceId, entryId }) => ({ guidanceId, entryId, ...(Object.hasOwn(origins, entryId) ? { origin: origins[entryId] } : {}) }))
    writeArrivals({ store, arrivalsDir: files.arrivalsDir, arrivals, id: arrival.id })
    return imported
  },
})

// Returns a transport that posts JSON to the hub over HTTPS and returns the parsed answer.
const hubTransport = (origin) => async (path, body) => {
  const response = await fetch(new URL(path, origin), {
    method: 'POST',
    redirect: 'error',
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

const withSyncLock = async ({ files, store, action }) => {
  const owner = store.acquireLock(files.syncLockFile)
  try {
    return await action()
  } finally {
    store.releaseLock({ lockFile: files.syncLockFile, owner })
  }
}

const replayPending = ({ previous, store, files }) => {
  if (!previous?.pending) return
  importState({ store, files, answer: previous })
  writeSyncState({ store, ...files, ...previous, pending: false })
}

/** Finishes the last import offline before the dotfile export reads the store and its tombstones. */
export const exportWithSyncState = ({ guideRoot, store, action }) => {
  const files = syncFilesFor({ guideRoot, store })
  return withSyncLock({ files, store, action: () => {
    const previous = readSyncState(files.syncStateFile)
    replayPending({ previous, store, files })
    return action(previous?.state)
  } })
}

/**
 * Runs one exchange with the hub, in order: replay a pending answer, send this store's state, keep
 * the answer as pending, import it and check that nothing was lost, then clear the mark and send
 * the receipt. A run that stops before the receipt reports failure, and the next run replays.
 */
export const runSync = ({ guideRoot, post, store }) => {
  const files = syncFilesFor({ guideRoot, store })
  const saveSyncState = (fields) => writeSyncState({ store, ...files, ...fields })
  const localState = () => store.withMemoryLock({ paths: files, action: () => store.localSharedState(files) })
  return withSyncLock({ files, store, action: async () => {
    const previous = readSyncState(files.syncStateFile)
    // Before a machine's first exchange, record what the sync must not change. Until
    // sync-state.json exists no hub state has reached the store, so a run that failed before then
    // records the manifest again, and a change the user made in between is not refused.
    if (!previous && !readSeed(files.seedFile)?.verified) {
      const manifest = store.withMemoryLock({ paths: files, action: () => seedManifestOf({ local: store.localSharedState(files), files }) })
      writeSeed({ store, seedFile: files.seedFile, verified: false, manifest })
    }
    const seed = readSeed(files.seedFile)
    const seeding = seed !== null && !seed.verified
    replayPending({ previous, store, files })
    const local = localState()
    // Until the seed is verified, each exchange also sends the dotfile route's two files.
    const dotfiles = dotfilePaths()
    const seedState = seeding ? stateOf({
      guidance: existsSync(dotfiles.guidance) ? readJson(dotfiles.guidance) : undefined,
      annotations: existsSync(dotfiles.annotations) ? readJson(dotfiles.annotations) : undefined,
    }) : null
    const sent = projectState(mergeStates([
      { active: local.active, retired: local.retired, annotations: local.annotations },
      ...(previous ? [previous.state] : []),
      ...(seedState ? [seedState] : []),
    ]))
    const answer = validateAnswer(await post('/sync/v1/exchange', {
      subscriptions: [],
      state: { schemaVersion: 3, ...sent },
      digest: stateDigest(sent),
    }))
    if (stateDigest(answer.state) !== answer.digest) fail('hub answer digest does not match its state')
    verifyNothingLost({ sent, received: answer.state })
    const kept = { revision: answer.revision, digest: answer.digest, state: answer.state, origins: { ...answer.origins, ...previous?.origins } }
    const imported = importState({ store, files, answer: kept })
    const held = heldState({ local: localState(), received: answer.state })
    verifyNothingLost({ sent: answer.state, received: held })
    if (stateDigest(held) !== answer.digest) fail('the store changed during sync; run sync again')
    // The manifest compares the whole store, so it also catches a change made by a replayed import.
    if (seeding) {
      const current = store.withMemoryLock({ paths: files, action: () => seedManifestOf({ local: store.localSharedState(files), files }) })
      verifySeed({ manifest: seed.manifest, current })
      writeSeed({ store, seedFile: files.seedFile, verified: true, manifest: seed.manifest })
    }
    saveSyncState({ ...kept, pending: false })
    await post('/sync/v1/receipt', { revision: answer.revision, digest: answer.digest })
    return { revision: answer.revision, digest: answer.digest, replayed: Boolean(previous?.pending), ...imported }
  } })
}

// Reads one arrivals file and returns its lines. Only a guidance ID's hex prefix and a label of
// the machine-label shape reach the text; a label of any other shape is dropped, and an entry
// without a valid guidance ID is skipped.
const arrivalLines = (path) => {
  const { arrivals } = JSON.parse(readFileSync(path, 'utf8'))
  if (!Array.isArray(arrivals)) return []
  return arrivals.filter((arrival) => typeof arrival?.guidanceId === 'string' && guidanceIdPattern.test(arrival.guidanceId)).map(({ guidanceId, origin }) => {
    const id = guidanceId.slice('guidance:v1:'.length, 'guidance:v1:'.length + 8)
    const machine = typeof origin === 'string' && machineLabelPattern.test(origin) ? origin : 'another machine'
    return `- ${id}, confirmed on ${machine}: unconfirm --id ${id}`
  })
}

/**
 * Claims every arrivals file in a guide and returns the one message that lists them, or null. A
 * file is claimed by deleting it, so each arrival is shown once even when two sessions start
 * together. The text comes from a fixed template, so no other hub text reaches it.
 */
export const claimArrivals = ({ guideRoot }) => {
  const arrivalsDir = join(guideRoot, 'sync-arrivals')
  if (!existsSync(arrivalsDir)) return null
  const lines = []
  const files = readdirSync(arrivalsDir).filter((each) => each.endsWith('.json') && arrivalIdPattern.test(each.slice(0, -5))).sort()
  const pending = files.length > 0 ? readSyncState(join(guideRoot, 'sync-state.json')) : null
  for (const name of files) {
    if (pending?.pending && name === `${pending.arrival?.id}.json`) continue
    const path = join(arrivalsDir, name)
    let claimed = []
    try {
      claimed = arrivalLines(path)
    } catch {
      // A file that is not valid JSON was not written by sync; it is removed below and not shown.
    }
    try {
      unlinkSync(path)
    } catch (error) {
      // Another session claimed it first and shows it.
      if (error.code === 'ENOENT') continue
      throw error
    }
    lines.push(...claimed)
  }
  const unique = [...new Set(lines)]
  if (unique.length === 0) return null
  return ['Field Guide: sync brought confirmations made on other machines, so this guidance now carries [confirmed] here. To remove one you did not make, run its command:', ...unique].join('\n')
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
