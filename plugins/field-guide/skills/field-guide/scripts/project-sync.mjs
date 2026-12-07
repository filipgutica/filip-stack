// Project retirement sets live beside canonical memory. A pending set is selected only if its
// memory write landed. A local operation and the sync client both update this file under memory.lock.
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, isAbsolute, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import {
  assertClosedFields, assertObject, baselineRetirementId, fail, fingerprintPattern, isProjectIdentity,
  requireProjectIdentity, validateRetirementSets,
} from './portable-schema.mjs'

const stateVersion = 1
const pending = 'pendingProjectRetirements'
const committed = 'projectRetirements'
const syncDocumentPath = (paths) => join(dirname(paths.memoryFile), 'sync-state.json')

const readSyncFile = (path) => {
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (!stat) return { schemaVersion: stateVersion }
  if (!stat.isFile()) fail('sync-state.json must be a regular file')
  const file = JSON.parse(readFileSync(path, 'utf8'))
  assertObject({ value: file, label: 'sync-state.json' })
  return file
}

export const readSyncDocument = (path) => {
  const file = readSyncFile(path)
  assertClosedFields({
    value: file,
    fields: ['schemaVersion', 'pending', 'revision', 'digest', 'state', 'origins', 'arrival', 'subscriptions', committed, pending],
    label: 'sync-state.json',
  })
  if (file.schemaVersion !== stateVersion) fail(`sync-state.json has unsupported schema version: ${file.schemaVersion}`)
  return file
}

export const writeSyncDocument = ({ path, file, writeTextAtomically }) => writeTextAtomically({
  path, content: `${JSON.stringify(file, null, 2)}\n`, mode: 0o600,
})

const loopbackHosts = new Set(['localhost', '127.0.0.1', '[::1]'])

// Plain HTTP is allowed only to this machine, for `field-guide-hub.mjs serve --dev`.
export const readHubConfig = (hubFile) => {
  if (!existsSync(hubFile)) return null
  let config
  try {
    config = JSON.parse(readFileSync(hubFile, 'utf8'))
  } catch (error) {
    fail(`${hubFile} is not valid JSON: ${error.message}`)
  }
  return parseHubConfig(config)
}

/** Validates hub.json's content and returns the hub origin and the project switch. */
export const parseHubConfig = (config) => {
  assertObject({ value: config, label: 'hub.json' })
  assertClosedFields({ value: config, fields: ['url', 'projects'], label: 'hub.json' })
  if (config.projects !== undefined && typeof config.projects !== 'boolean') fail('hub.json projects must be boolean')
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
  return { origin: url.origin, projects: config.projects === true }
}

const projectSyncEnabled = (paths) => {
  try {
    return readHubConfig(join(dirname(paths.memoryFile), 'hub.json'))?.projects === true
  } catch {
    // Sync reports invalid hub settings. Local commands still work with the existing ID sets.
    return false
  }
}

const memoryHash = (memory) => createHash('sha256').update(JSON.stringify(memory)).digest('hex')

const retirementEntries = (value) => {
  assertObject({ value, label: 'project retirement sets' })
  for (const [fingerprint, entry] of Object.entries(value)) {
    if (!fingerprintPattern.test(fingerprint)) fail('project retirement sets need guidance fingerprints')
    assertObject({ value: entry, label: 'project retirement set' })
    assertClosedFields({ value: entry, fields: ['identity', 'retirements', 'acknowledged'], label: 'project retirement set' })
    requireProjectIdentity(entry.identity)
    validateRetirementSets({ ...entry, label: 'project retirement set' })
  }
  return value
}

const effectiveRetirements = ({ file, memory }) => {
  const staged = file[pending]
  return retirementEntries(staged && staged.memoryHash === memoryHash(memory) ? staged.entries : file[committed] ?? {})
}

// The metadata stays out of the canonical document and its JSON cache.
const byRecord = new WeakMap()
export const projectSetsFor = (guidance) => byRecord.get(guidance)
export const tracksProjectRetirements = (guidance) => byRecord.has(guidance)
export const setProjectRetirements = ({ guidance, sets }) => byRecord.set(guidance, sets)

const readProjectTracking = ({ paths, memory }) => {
  try {
    const file = readSyncFile(syncDocumentPath(paths))
    return { entries: effectiveRetirements({ file, memory }), synced: file.state?.projects ?? {} }
  } catch {
    // Local reads can still use memory when sync metadata is unreadable. Sync and writes validate it.
    return { entries: {}, synced: {} }
  }
}

const initialProjectRetirements = ({ guidance, archiveRetirementId }) => {
  if (!['archived', 'withdrawn', 'superseded'].includes(guidance.status)) return undefined
  const transition = Array.isArray(guidance.transitions) ? guidance.transitions.at(-1) : undefined
  // A sync withdrawal or partial undo retains existing IDs. A consolidation undo also withdraws
  // its replacement with a new ID, so that withdrawal still needs a baseline if its sets are lost.
  if (transition?.source === 'project-sync') return undefined
  if (transition?.source === 'undo-operation' && transition.operationId
    && (transition.from === 'superseded' || guidance.transitions.at(-2)?.operationId === transition.operationId)) return undefined
  const archiveId = guidance.status === 'archived' && transition?.operationId ? archiveRetirementId(guidance) : undefined
  return { retirements: [archiveId ?? baselineRetirementId(guidance.fingerprint)], acknowledged: [] }
}

export const attachProjectRetirements = ({ paths, memory, archiveRetirementId }) => {
  const projects = memory.guidance.filter((guidance) => isProjectIdentity(guidance?.scope?.repositoryIdentity))
  if (projects.length === 0) return
  const { entries, synced } = readProjectTracking({ paths, memory })
  const enabled = projectSyncEnabled(paths)
  for (const guidance of projects) {
    const { repositoryIdentity } = guidance.scope
    const entry = entries[guidance.fingerprint]
    if (entry && entry.identity === repositoryIdentity) {
      setProjectRetirements({ guidance, sets: { retirements: entry.retirements, acknowledged: entry.acknowledged } })
    } else if (enabled || Object.hasOwn(synced, repositoryIdentity)) {
      setProjectRetirements({ guidance, sets: initialProjectRetirements({ guidance, archiveRetirementId }) })
    }
  }
}

export const cloneMemoryWithProjectRetirements = (memory) => {
  const clone = structuredClone(memory)
  for (const [index, guidance] of memory.guidance.entries()) {
    if (byRecord.has(guidance)) byRecord.set(clone.guidance[index], byRecord.get(guidance))
  }
  return clone
}

// Local deletes keep the set and its project identity, so a hub restored from an old snapshot
// cannot bring the deleted record back. The same staging covers journaled and ordinary writes.
export const stageProjectRetirements = ({ paths, current, memory, writeTextAtomically }) => {
  const kept = new Set(memory.guidance.map(({ fingerprint }) => fingerprint))
  const deleted = current.guidance.filter(({ fingerprint }) => !kept.has(fingerprint))
  const updates = [...memory.guidance, ...deleted].flatMap((guidance) => {
    const sets = projectSetsFor(guidance)
    return sets ? [[guidance.fingerprint, { identity: guidance.scope.repositoryIdentity, ...sets }]] : []
  })
  const path = syncDocumentPath(paths)
  if (updates.length === 0 && !existsSync(path)) return null
  const file = readSyncDocument(path)
  const before = effectiveRetirements({ file, memory: current })
  const after = { ...before, ...Object.fromEntries(updates) }
  if (!file[pending] && isDeepStrictEqual(before, after)) return null
  writeSyncDocument({
    path, writeTextAtomically,
    file: { ...file, [committed]: before, [pending]: { memoryHash: memoryHash(memory), entries: after } },
  })
  return () => {
    delete file[pending]
    writeSyncDocument({ path, writeTextAtomically, file: { ...file, [committed]: after } })
  }
}

export const projectRetirementEntries = ({ paths, memory, file = readSyncDocument(syncDocumentPath(paths)) }) =>
  effectiveRetirements({ file, memory })

// Store one file per Git common directory. Starting sessions in two checkouts concurrently
// cannot lose one of them. These paths stay local, including when a worktree is removed.
export const recordCheckout = ({ guideRoot, identity, commonDir, writeTextAtomically }) => {
  if (!isProjectIdentity(identity)) return
  const directory = join(guideRoot, 'sync-checkouts')
  const path = join(directory, `${createHash('sha256').update(commonDir).digest('hex')}.json`)
  const content = `${JSON.stringify({ identity, commonDir })}\n`
  if (existsSync(path) && readFileSync(path, 'utf8') === content) return
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  writeTextAtomically({ path, content, mode: 0o600 })
}

export const currentSubscriptions = ({ guideRoot, identityAt }) => {
  const directory = join(guideRoot, 'sync-checkouts')
  if (!existsSync(directory)) return []
  const subscriptions = new Set()
  for (const file of readdirSync(directory, { withFileTypes: true })) {
    if (!file.isFile() || !/^[0-9a-f]{64}\.json$/u.test(file.name)) continue
    try {
      const { identity, commonDir } = JSON.parse(readFileSync(join(directory, file.name), 'utf8')) ?? {}
      if (isProjectIdentity(identity) && typeof commonDir === 'string' && isAbsolute(commonDir) && identityAt(commonDir) === identity) {
        subscriptions.add(identity)
      }
    } catch {
      // An unreadable entry or checkout must not block exchanges for other checkouts.
      continue
    }
  }
  return [...subscriptions].sort()
}
