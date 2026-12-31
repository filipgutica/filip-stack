// The memory sync client: `field-guide.mjs sync` sends this store's guidance to the hub and
// imports the merged state it answers. It runs only when <guide-root>/hub.json names a hub. The
// CLI passes its store functions in as `store`, so this module does not import the CLI back.
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { assertClosedFields, assertObject, emptyAnnotations, fail, fingerprintFor, requireSubscriptions, requireTimestamp, validateAnnotations, validateSyncState } from './portable-schema.mjs'
import { currentSubscriptions, readHubConfig, readSyncDocument, writeSyncDocument } from './project-sync.mjs'
import { mergeStates, projectState, selectProjects, stateDigest, stateOf, verifyNothingLost } from './sync-merge.mjs'

const digestPattern = /^[0-9a-f]{64}$/u
const annotationIdPattern = /^annotation:v1:[0-9a-f]{64}$/u
const guidanceIdPattern = /^guidance:v1:[0-9a-f]{64}$/u
const arrivalIdPattern = /^[0-9a-f-]{36}$/u
// A machine label from the hub's machine map. Only this shape is ever shown to the user.
const machineLabelPattern = /^[a-z0-9-]{1,32}$/u
// Two requests and two imports must finish well inside the 60-second age at which a lock is stale.
const requestTimeoutMs = 20_000

// Sync runs outside any repository.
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
  const { state, revision, digest, pending, origins, arrival, subscriptions } = readSyncDocument(syncStateFile)
  if (state === undefined && revision === undefined && pending === undefined) return null
  if (typeof pending !== 'boolean') fail('sync-state.json pending must be boolean')
  if (!digestPattern.test(digest)) fail('sync-state.json digest must be a SHA-256 digest')
  if (arrival !== undefined) validateArrivalBaseline(arrival)
  return { pending, revision: validateRevision(revision), digest, state: validateSyncState(state),
    origins: validateOrigins(origins), arrival, subscriptions: subscriptions === undefined ? [] : requireSubscriptions(subscriptions) }
}

// The memory lock protects the project retirement sets that local operations write here too.
const writeSyncState = ({ store, syncStateFile, pending, revision, digest, state, origins, arrival, subscriptions = [] }) => {
  const saved = readSyncDocument(syncStateFile)
  delete saved.arrival
  delete saved.subscriptions
  const file = { ...saved, pending, revision, digest, state: { schemaVersion: 3, ...state }, origins,
    ...(pending && arrival ? { arrival } : {}), ...(pending && subscriptions.length > 0 ? { subscriptions } : {}) }
  writeSyncDocument({ path: syncStateFile, file, writeTextAtomically: store.writeTextAtomically })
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

// Snapshot confirmations already counting and local confirmations for the answer's active records.
const arrivalBaseline = ({ store, files, state }) => {
  const projects = Object.keys(state.projects ?? {})
  const { records } = store.readAnnotations(files.annotationsFile)
  const localEntries = (block, scope) => block.active
    .map(({ subjectKey, learning }) => fingerprintFor({ scope, subjectKey, learning }))
    .flatMap((fingerprint) => records[fingerprint]?.confirmations.map(({ id }) => id) ?? [])
  const parked = [
    ...localEntries(state, { kind: 'shared' }),
    ...projects.flatMap((repositoryIdentity) => localEntries(state.projects[repositoryIdentity], { kind: 'project', repositoryIdentity })),
  ]
  return { id: randomUUID(), before: store.countedSharedConfirmations(files, projects).map(confirmationKey), parked }
}

// Only announce confirmations supplied by the answer or unparked by its import. The saved
// baseline keeps newer local confirmations out of a replay.
const importState = ({ store, files, answer, subscriptions = answer.subscriptions }) => store.withMemoryLock({
  paths: files,
  action: () => {
    const state = selectProjects(answer.state, subscriptions)
    const { origins } = answer
    const arrival = answer.arrival ?? arrivalBaseline({ store, files, state })
    // A crash can commit a project's confirmation before the machine stops subscribing to it.
    const noticeState = answer.arrival ? selectProjects(answer.state, answer.subscriptions) : state
    const before = new Set(arrival.before)
    const received = [noticeState, ...Object.values(noticeState.projects ?? {})].flatMap(({ annotations }) =>
      Object.values(annotations.records).flatMap(({ confirmations }) => confirmations.map(({ id }) => id)))
    const eligible = new Set([...received, ...(arrival.parked ?? [])])
    const imported = store.importSharedState({ paths: files, input: state, incoming: state.annotations, syncing: true,
      beforeWrite: () => {
        if (!answer.arrival) writeSyncState({ store, ...files, ...answer, pending: true, arrival })
      },
    })
    const arrivals = store.countedSharedConfirmations(files, Object.keys(noticeState.projects ?? {}))
      .filter((each) => eligible.has(each.entryId) && !before.has(confirmationKey(each)))
      .map(({ guidanceId, entryId }) => ({ guidanceId, entryId, ...(Object.hasOwn(origins, entryId) ? { origin: origins[entryId] } : {}) }))
    writeArrivals({ store, arrivalsDir: files.arrivalsDir, arrivals, id: arrival.id })
    return imported
  },
})

// A dev hub on this machine can name each caller from FIELD_GUIDE_DEV_MACHINE, so one machine
// can try several; no other hub accepts the header.
const devHeaders = (origin) => {
  const machine = process.env.FIELD_GUIDE_DEV_MACHINE
  return machine && new URL(origin).protocol === 'http:' ? { 'x-field-guide-dev-machine': machine } : {}
}

// The hub refuses a merged state over 4 MiB, the same limit as hub-db.mjs's maxExchangeBytes,
// which this module does not import because that loads SQLite. The status answer is far smaller.
const answerLimit = (path) => (path === '/sync/v1/status' ? 256 * 1024 : 4 * 1024 * 1024 + 64 * 1024)

const readCapped = async ({ response, path }) => {
  const limit = answerLimit(path)
  if (Number(response.headers.get('content-length')) > limit) fail(`hub answered ${path} with more than ${limit} bytes`)
  const chunks = []
  let size = 0
  // Leaving the loop early cancels the rest of the answer.
  for await (const chunk of response.body ?? []) {
    size += chunk.length
    if (size > limit) break
    chunks.push(chunk)
  }
  if (size > limit) fail(`hub answered ${path} with more than ${limit} bytes`)
  return Buffer.concat(chunks).toString('utf8')
}

// Returns a transport that sends a request to the hub over HTTPS and returns the parsed answer: a
// POST of JSON with a body, a bodyless GET without one.
export const hubTransport = (origin) => async (path, body) => {
  const response = await fetch(new URL(path, origin), {
    method: body === undefined ? 'GET' : 'POST',
    redirect: 'error',
    headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...devHeaders(origin) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(requestTimeoutMs),
  })
  if (response.status !== 200) fail(`hub answered ${path} with HTTP ${response.status}`)
  const text = await readCapped({ response, path })
  try {
    return JSON.parse(text)
  } catch {
    fail(`hub answered ${path} with invalid JSON`)
  }
}

const statusRow = (row) => {
  assertObject({ value: row, label: 'hub status row' })
  assertClosedFields({ value: row, fields: ['label', 'exchangeAt', 'receiptAt', 'receiptRevision', 'matched', 'projects'], label: 'hub status row' })
  const flags = [row.matched, row.projects].every((value) => value === null || typeof value === 'boolean')
  const revision = row.receiptRevision === null || (Number.isSafeInteger(row.receiptRevision) && row.receiptRevision >= 0)
  if (typeof row.label !== 'string' || !machineLabelPattern.test(row.label) || !flags || !revision) {
    fail('hub status rows need a machine label, times, a revision, and flags')
  }
  for (const field of ['exchangeAt', 'receiptAt']) if (row[field] !== null) requireTimestamp({ value: row[field], label: `hub status ${field}` })
  return row
}

/** Validates the hub's status answer: its revision and one row per machine. */
export const validateStatus = (answer) => {
  assertObject({ value: answer, label: 'hub status' })
  assertClosedFields({ value: answer, fields: ['revision', 'machines'], label: 'hub status' })
  if (!Number.isSafeInteger(answer.revision) || answer.revision < 0) fail('hub status revision must be a whole number')
  if (!Array.isArray(answer.machines) || answer.machines.length > 1000) fail('hub status machines must be a list')
  const machines = answer.machines.map(statusRow)
  if (new Set(machines.map(({ label }) => label)).size !== machines.length) fail('hub status lists a machine twice')
  return { revision: answer.revision, machines }
}

const validateAnswer = (answer) => {
  assertObject({ value: answer, label: 'hub answer' })
  assertClosedFields({ value: answer, fields: ['revision', 'state', 'digest', 'origins'], label: 'hub answer' })
  if (!digestPattern.test(answer.digest)) fail('hub answer digest must be a SHA-256 digest')
  return { revision: validateRevision(answer.revision), state: validateSyncState(answer.state), digest: answer.digest, origins: validateOrigins(answer.origins) }
}

// What the store holds after import: its shared state, plus the retirement sets of fingerprints
// it has no record of, which import cannot store and sync-state.json keeps instead.
const wireBlock = ({ active, retired, annotations }) => ({ active, retired, annotations })
const wireState = (local) => ({
  ...wireBlock(local),
  ...(local.projects ? { projects: Object.fromEntries(Object.entries(local.projects).map(([identity, block]) => [identity, wireBlock(block)])) } : {}),
})

const withoutProjectHistory = ({ state, fingerprints }) => ({
  ...state,
  retired: state.retired.filter(({ fingerprint }) => !fingerprints.has(fingerprint)),
  annotations: { ...state.annotations, records: Object.fromEntries(Object.entries(state.annotations.records).filter(([id]) => !fingerprints.has(id))) },
})

const parkedState = ({ local, received, project = false }) => {
  const known = new Set(local.fingerprints)
  const annotations = emptyAnnotations()
  if (project) annotations.records = Object.fromEntries(Object.entries(received.annotations.records).filter(([id]) => !known.has(id)))
  return { active: [], retired: received.retired.filter(({ fingerprint }) => !known.has(fingerprint)), annotations }
}

const heldState = ({ local, received }) => {
  const parked = Object.fromEntries(Object.entries(received.projects ?? {}).map(([identity, block]) => [identity,
    parkedState({ local: local.projects?.[identity] ?? { fingerprints: [] }, received: block, project: true }),
  ]))
  return projectState(mergeStates([
    wireState(local),
    { ...parkedState({ local, received }), projects: parked },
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

const saveAnswer = ({ store, files, answer }) => store.withMemoryLock({
  paths: files, action: () => writeSyncState({ store, ...files, ...answer, pending: false }),
})

const replayPending = ({ previous, store, files, subscriptions = [] }) => {
  if (!previous?.pending) return
  const eligible = previous.subscriptions.filter((identity) => subscriptions.includes(identity))
  importState({ store, files, answer: previous, subscriptions: eligible })
  saveAnswer({ store, files, answer: previous })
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

const exchangeBody = ({ local, previous, subscriptions, seedState, projects }) => {
  const inputs = [
    wireState(local),
    ...(previous ? [selectProjects(previous.state, subscriptions)] : []),
    ...(seedState ? [seedState] : []),
  ]
  const state = projectState(mergeStates(inputs.map((input) => withoutProjectHistory({ state: input, fingerprints: local.projectFingerprints }))))
  return {
    subscriptions,
    ...(projects ? { projectRestore: true } : {}),
    state: { schemaVersion: 3, ...state },
    digest: stateDigest(state),
  }
}

// Records a successful exchange in the analytics export. `current` says whether this machine holds
// the hub's latest revision; it is null without a status route. The session-start hook imports this
// module, so the export's reader loads only when a sync has run.
const exportSync = async ({ guideRoot, revision, status, projects }) => (await import('./analytics-export.mjs')).refreshAnalyticsExport({
  guideRoot, sync: { at: new Date().toISOString(), revision, current: status ? status.revision === revision : null, projects },
})

/**
 * Runs one exchange with the hub, in order: replay a pending answer, send this store's state, keep
 * the answer as pending, import it and check that nothing was lost, then clear the mark and send
 * the receipt. A run that stops before the receipt reports failure, and the next run replays.
 */
export const runSync = ({ guideRoot, post, store, projects = false }) => {
  const files = syncFilesFor({ guideRoot, store })
  return withSyncLock({ files, store, action: async () => {
    const previous = readSyncState(files.syncStateFile)
    // Before a machine's first exchange, record what the sync must not change. A run that failed
    // before saving an answer records the manifest again, including any intervening local changes.
    if (!previous && !readSeed(files.seedFile)?.verified) {
      const manifest = store.withMemoryLock({ paths: files, action: () => seedManifestOf({ local: store.localSharedState(files), files }) })
      writeSeed({ store, seedFile: files.seedFile, verified: false, manifest })
    }
    const seed = readSeed(files.seedFile)
    const seeding = seed !== null && !seed.verified
    const subscriptions = projects ? currentSubscriptions({ guideRoot, identityAt: store.identityAt }) : []
    const localState = () => store.withMemoryLock({ paths: files, action: () => store.localSharedState(files, subscriptions) })
    replayPending({ previous, store, files, subscriptions })
    const local = localState()
    // Until the seed is verified, each exchange also sends the dotfile route's two files.
    const dotfiles = dotfilePaths()
    const seedState = seeding ? stateOf({
      guidance: existsSync(dotfiles.guidance) ? readJson(dotfiles.guidance) : undefined,
      annotations: existsSync(dotfiles.annotations) ? readJson(dotfiles.annotations) : undefined,
    }) : null
    const request = exchangeBody({ local, previous, subscriptions, seedState, projects })
    const answer = validateAnswer(await post('/sync/v1/exchange', request))
    if (Object.keys(answer.state.projects ?? {}).some((identity) => !subscriptions.includes(identity))) fail('hub answered with an unsubscribed project')
    if (stateDigest(answer.state) !== answer.digest) fail('hub answer digest does not match its state')
    verifyNothingLost({ sent: request.state, received: answer.state })
    const state = { ...answer.state, projects: { ...previous?.state.projects, ...answer.state.projects } }
    const kept = { ...answer, state: validateSyncState({ schemaVersion: 3, ...state }), subscriptions, origins: { ...answer.origins, ...previous?.origins } }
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
    saveAnswer({ store, files, answer: kept })
    // Only after the store matched the answer: this local change adds retirements that the next sync sends.
    store.withMemoryLock({ paths: files, action: () => store.replaceReturnedUnlocked(files) })
    await post('/sync/v1/receipt', { revision: answer.revision, digest: answer.digest })
    // A hub from before the status route answers 404; the exchange has succeeded either way.
    const status = await Promise.resolve().then(async () => validateStatus(await post('/sync/v1/status'))).catch(() => null)
    return {
      revision: answer.revision, digest: answer.digest, replayed: Boolean(previous?.pending), ...imported, ...(status ? { hubStatus: status } : {}),
      analyticsExport: await exportSync({ guideRoot, revision: answer.revision, status, projects }),
    }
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
  const hub = readHubConfig(hubFile)
  if (hub?.projects) store.requireProjectSyncReaders()
  const result = hub
    ? await runSync({ guideRoot, store, post: hubTransport(hub.origin), projects: hub.projects })
    : { configured: false }
  process.stdout.write(`${JSON.stringify({ guideRoot, result }, null, 2)}\n`)
}
