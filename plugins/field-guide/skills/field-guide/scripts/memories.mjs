// field-guide.mjs memories: lists every record for a person to review, and promotes, removes, or
// restores one. Like the sync client, it takes the store as an argument instead of importing the CLI.
// The analytics hub runs it as a child process, so each refusal is a result, not an error text.
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseJsonLines } from './dream-reader.mjs'
import { fail, isProjectIdentity } from './portable-schema.mjs'
import { currentSubscriptions, readHubConfig } from './project-sync.mjs'

export const memoryWrites = ['promote', 'remove', 'undo']

const dayMs = 24 * 60 * 60 * 1000
const refused = (reason) => ({ outcome: 'refused', reason })

const readHub = (guideRoot) => {
  try {
    return readHubConfig(join(guideRoot, 'hub.json'))
  } catch {
    // `sync` reports invalid settings. Until they are fixed, nothing leaves this machine.
    return null
  }
}

// Who else a change reaches: `synced` machines, `waiting` until a checkout of the repository is
// used here, because project sync covers only current checkouts, or `local` to this machine.
const reachReader = ({ files, store }) => {
  const hub = readHub(files.guideRoot)
  const subscribed = hub?.projects ? currentSubscriptions({ guideRoot: files.guideRoot, identityAt: store.identityAt }) : []
  return ({ kind, repositoryIdentity }) => {
    if (kind === 'shared') return hub ? 'synced' : 'local'
    if (!hub?.projects || !isProjectIdentity(repositoryIdentity)) return 'local'
    return subscribed.includes(repositoryIdentity) ? 'synced' : 'waiting'
  }
}

// A repository without a network remote is identified by its Git directory. Show only its name.
const nameOf = ({ kind, repositoryIdentity }) => {
  if (kind === 'shared') return undefined
  if (isProjectIdentity(repositoryIdentity)) return repositoryIdentity.replace(/^remote:[^/]+\//u, '')
  return repositoryIdentity.replace(/\/\.git$/u, '').split('/').at(-1)
}

// Names each project. When two have one name, each gets a short hash, which shows no path.
const projectNamer = (guidance) => {
  const identities = new Map()
  for (const { scope } of guidance) identities.set(nameOf(scope), (identities.get(nameOf(scope)) ?? new Set()).add(scope.repositoryIdentity))
  return (scope) => {
    const name = nameOf(scope)
    if (name === undefined || identities.get(name).size === 1) return name
    return `${name} (${createHash('sha256').update(scope.repositoryIdentity).digest('hex').slice(0, 6)})`
  }
}

// The journaled archive that undo-operation can still reverse, if any.
const undoableArchive = ({ guidance, operations, now, store }) => {
  const operation = operations?.get(guidance.transitions.at(-1).operationId)
  if (operation?.action !== 'archive' || operation.state === 'aborted' || now - Date.parse(operation.at) > store.undoWindowDays * dayMs) return undefined
  if (!store.tracksRetirements(guidance)) return operation.operationId
  const own = store.journaledArchiveRetirementId(operation)
  return own && store.retirementSetsOf(guidance).retirements.includes(own) ? operation.operationId : undefined
}

/**
 * What a person can do with a record here, or `blocked`, the reason that nothing can. `returns`
 * lists the records that a removal makes active again. A merged record is removed by undoing its
 * merge, which cannot itself be undone.
 */
const actionsFor = ({ memory, guidance, operations, now, store }) => {
  if (guidance.status === 'candidate') return { promote: true, remove: { returns: [] } }
  if (guidance.status === 'active') {
    if (!guidance.consolidates) return { remove: { returns: store.returnsToActive({ memory, guidance }).map(({ id }) => id) } }
    const merge = store.mergedPredecessors({ memory, guidance, operations, now })
    return merge ? { remove: { returns: merge.predecessors.map(({ id }) => id), merge: merge.operationId } } : { blocked: 'merge-final' }
  }
  if (guidance.status === 'withdrawn') {
    const problem = store.restoreProblem(guidance)
    return problem ? { blocked: problem } : { undo: {} }
  }
  if (guidance.status === 'superseded') return { blocked: 'replaced' }
  const operation = undoableArchive({ guidance, operations, now, store })
  return operation ? { undo: { operation } } : { blocked: 'archive-final' }
}

// How this guide got a memory: a merge, another machine, or what its first evidence points to.
const learnedFrom = ({ guidance, evidence }) => {
  if (guidance.consolidates) return 'merge'
  if (evidence.length === 0) return 'sync'
  return evidence[0].kind
}

/**
 * How often a hook gave each memory to an agent on this machine, and since when, from the hook
 * log. The log keeps the current month and the two before it, and it cannot show that an agent used
 * what it was given. Null without a log.
 */
const readShown = (guideRoot) => {
  const log = join(guideRoot, 'hook-log')
  const months = existsSync(log) ? readdirSync(log).filter((name) => /^\d{4}-\d{2}\.jsonl$/u.test(name)) : []
  const lines = months.flatMap((name) => parseJsonLines(readFileSync(join(log, name), 'utf8'))).filter(({ at, ids }) => Number.isFinite(Date.parse(at)) && Array.isArray(ids))
  if (lines.length === 0) return null
  const counts = new Map()
  let since = lines[0].at
  for (const { at, ids } of lines) {
    if (at < since) since = at
    for (const id of ids) {
      const { times, last } = counts.get(id) ?? { times: 0, last: at }
      counts.set(id, { times: times + 1, last: at > last ? at : last })
    }
  }
  return { since, counts }
}

const contextOf = ({ files, store }) => {
  const memory = store.readInitializedMemory(files)
  return { memory, operations: store.journalForDisplay(files).operations, now: Date.now(), store }
}

const listMemories = ({ files, store }) => {
  const context = contextOf({ files, store })
  const { memory } = context
  const annotations = store.readAnnotationsForDisplay(files.annotationsFile)
  // A stale watermark voids every confirmation at the next write, so none is reported now.
  const confirmable = store.isMainThread({ env: process.env }) && store.watermarkCurrent({ paths: files, memory })
  const suppressed = store.suppressedFingerprints(files)
  const reachOf = reachReader({ files, store })
  const projectName = projectNamer(memory.guidance)
  const shown = readShown(files.guideRoot)
  const evidenceById = new Map(memory.evidence.map(({ id, summary, createdAt, pointers }) => [id, { summary, at: createdAt, kind: pointers[0].kind }]))
  const project = (guidance) => {
    const evidence = guidance.evidenceIds.map((id) => evidenceById.get(id))
    return {
      id: guidance.id,
      status: guidance.status,
      scope: guidance.scope.kind,
      project: projectName(guidance.scope),
      reach: reachOf(guidance.scope),
      subject: guidance.subjectKey,
      learning: guidance.learning,
      examples: guidance.examples ?? [],
      relationship: guidance.relationship,
      evidence,
      learnedFrom: learnedFrom({ guidance, evidence }),
      shown: shown ? shown.counts.get(guidance.id) ?? { times: 0 } : undefined,
      confirmed: confirmable && guidance.status === 'active' && store.annotationMarkers({ annotations, guidance }).confirmed,
      underReview: suppressed.has(guidance.fingerprint),
      createdAt: guidance.createdAt,
      history: guidance.transitions.map(({ to, at, replacementId }) => ({ to, at, replacementId })),
      actions: actionsFor({ ...context, guidance }),
    }
  }
  return { revision: memory.revision, shownSince: shown?.since, memories: memory.guidance.map(project) }
}

const transitions = {
  promote: { action: 'activate', reason: 'The user promoted this memory.', source: 'user' },
  remove: { action: 'withdraw', reason: 'The user removed this memory.', source: 'user' },
  undo: { action: 'restore', reason: 'The user restored this memory.', source: 'user' },
}

const writeMemory = ({ files, action, id, revision, store }) => {
  const context = contextOf({ files, store })
  const { memory } = context
  if (memory.revision !== revision) return refused('stale-revision')
  const guidance = memory.guidance.find((each) => each.id === id)
  const allowed = guidance && actionsFor({ ...context, guidance })[action]
  if (!allowed) return refused('not-allowed')
  // A removal promises an undo, so it is refused too while another copy could not read that undo.
  if (action !== 'promote' && !store.currentRestoreReaders()) return refused('older-plugin')
  const operation = allowed.merge ?? allowed.operation
  if (operation) store.undoOperationUnlocked({ paths: files, reference: operation })
  else store.applyTransition({ paths: files, memory, input: { ...transitions[action], targetId: id } })
  const after = store.readInitializedMemory(files)
  return { outcome: action, targetId: id, status: after.guidance.find((each) => each.id === id).status, revision: after.revision }
}

/** Runs one memories action. A write needs the revision that the caller last read. */
export const memoriesCommand = ({ files, action, ids, options, store }) => {
  if (action === 'list') return listMemories({ files, store })
  if (ids.length !== 1 || !store.guidanceIdPattern.test(ids[0])) fail(`memories ${action} takes one full guidance ID`)
  if (!/^\d{1,15}$/u.test(options.revision ?? '')) fail(`memories ${action} requires --revision <n> from memories list`)
  try {
    return store.withMemoryLock({ paths: files, action: () => writeMemory({ files, action, id: ids[0], revision: Number(options.revision), store }) })
  } catch (error) {
    if (error.code === 'guide-locked') return refused('busy')
    throw error
  }
}
