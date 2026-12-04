// One nightly run: read the day's transcripts, count, classify eligible prompts within the spend
// caps, and publish the ledger, metrics, queue, report, and dashboard. It never writes the store.
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { originOf, resolvePaths, storeSnapshot } from './field-guide.mjs'
import { childKinds, readSession, realSourceFor, transcriptFiles } from './dream-reader.mjs'
import { cutToJsonBytes, scrubField, scrubPaths, scrubVersion, sha256Hex } from './dream-text.mjs'
import {
  appendJsonl, appliedGuidanceCommit, dateBefore, dateStartMs, isoWeek, loadState, localDate, readDreamConfig, readJsonFile, readJsonl, rewriteJsonl,
  checkDirInside, ensureDreamFolder, saveState, withRunLock, writeJsonDurably,
} from './dream-state.mjs'
import {
  batchBody, caps, createBatch, dispatch, dispatchesSentOn, fitRecords, nightSpend, packBatches, parseClassification, payloadItem, probeBody, probeReply,
  recoverDispatches, storedResponse,
} from './dream-model.mjs'
import { reviewRows, escapedBugs, reviewSummary } from './dream-reviews.mjs'
import { auditRows, dailyRow, hookSessions, nextQueue, promptRow, readHookLog, rescoredRow, retainedLedger, storeCounts } from './dream-metrics.mjs'
import { publishReport, reportText } from './dream-report.mjs'
import { renderDashboard } from './dream-dashboard.mjs'
import { delegateRows, delegationBlock, readDelegates } from './dream-delegates.mjs'
import { dreamPaths } from './dream-state.mjs'
import { observeGuidance, sessionBlock, sessionRow } from './dream-sessions.mjs'

const hosts = ['claude', 'codex']
const catchUpDays = 3
const runsKeptDays = 14

const onDate = ({ at, date }) => typeof at === 'string' && localDate(at) === date

const readTranscript = (config) => (file) => {
  try {
    return [readSession({ ...file, sources: config.sources })]
  } catch {
    // A transcript that cannot be read is left out; the next night reads it again.
    return []
  }
}

// Transcripts changed since the oldest date whose delegate rows a night may still add (see
// dayDelegateRows), and never before `since`. Every count filters its events by date.
const readSessions = ({ date, config }) => {
  const oldest = dateBefore({ date, days: catchUpDays })
  const from = config.since && config.since > oldest ? config.since : oldest
  return transcriptFiles({ minMtimeMs: dateStartMs(from) }).flatMap(readTranscript(config))
}

// State names a source by a hash of its root, so no file the job writes holds a local path.
const sourceKey = (source) => sha256Hex(source.root).slice(0, 16)

const sourceKind = (source) => (source?.work ? 'work' : 'personal')

/**
 * The counts that need no model, and the eligible prompts of the date. Session counts and eligible
 * prompts cover interactive main threads; user prompts also count what the user typed in T3 child
 * threads.
 */
const deterministicCounts = ({ sessions, date, hooks }) => {
  const withPrompts = sessions.filter((session) => session.prompts.some(({ at }) => onDate({ at, date })))
  const daySessions = withPrompts.filter((session) => session.kind === 'interactive')
  const excluded = {}
  for (const session of daySessions.filter(({ eligible }) => !eligible)) excluded[session.reason] = (excluded[session.reason] ?? 0) + 1
  const prompts = daySessions.filter(({ eligible }) => eligible).flatMap((session) => session.prompts
    .filter(({ at, dropped }) => onDate({ at, date }) && !dropped)
    .map((prompt) => ({ ...prompt, session, source: sourceKind(session.source) })))
  return {
    sessions: daySessions,
    prompts,
    scheduledRuns: sessions.filter((session) => session.kind === 'scheduled' && session.prompts.concat(session.events.filter(({ kind }) => kind === 'user')).some(({ at }) => onDate({ at, date }))).length,
    typedPrompts: withPrompts.filter(({ kind }) => kind === 'interactive' || childKinds.has(kind))
      .reduce((sum, session) => sum + session.prompts.filter(({ at }) => onDate({ at, date })).length, 0),
    excluded,
    unjoined: daySessions.filter((session) => session.host === 'codex' || !hooks.has(session.hash)).length,
    exclusions: daySessions.filter(({ eligible }) => !eligible).map(({ hash, host, reason }) => ({ session: hash, host, reason })),
  }
}

const identityOf = (cwd) => {
  try {
    return resolvePaths({ repoRoot: cwd }).identity
  } catch {
    return null
  }
}

// The target themes, each scrubbed like every other field that leaves the machine. The key comes
// from the scrubbed text, so it holds nothing the scrub removed.
const readThemes = ({ config, guideRoot }) => {
  if (!config.targetThemes || !existsSync(config.targetThemes)) return []
  const themes = (JSON.parse(readFileSync(config.targetThemes, 'utf8')).themes ?? [])
    .map(({ theme }) => scrubField({ text: String(theme), guideRoot, denyTerms: allDenyTerms(config) }))
  return [...new Map(themes.map((text) => [themeKey(text), { key: themeKey(text), text }])).values()]
}

/** A theme's key: its text as kebab-case, cut to 48 characters. */
const themeKey = (text) => String(text).toLowerCase().replace(/[^a-z0-9]+/gu, '-').replace(/^-|-$/gu, '').slice(0, 48).replace(/-$/u, '')

// The record index a batch may match against: shared records, which every session already
// receives, and project records of repositories the batch's sessions worked in.
const recordIndex = ({ snapshot, identities, guideRoot, denyTerms }) => {
  const usable = snapshot.guidance.filter((record) => record.status === 'active' && !snapshot.suppressed.has(record.fingerprint)
    && (record.scope.kind === 'shared' || identities.has(record.scope.repositoryIdentity)))
  const entries = usable.map((record, index) => ({ ref: `r${index + 1}`, record }))
  const records = fitRecords(entries.map(({ ref, record }) => ({ id: ref, subject: scrubField({ text: record.subjectKey, guideRoot, denyTerms }), text: cutToJsonBytes({ text: scrubField({ text: record.learning, guideRoot, denyTerms }), maxBytes: 600 }) })))
  return { records, byRef: new Map(entries.slice(0, records.length).map(({ ref, record }) => [ref, record.id])) }
}

// Every field from every source loses every source's deny terms, since a personal session or a
// record may name what a work session taught.
const allDenyTerms = (config) => [...new Set(config.sources.flatMap(({ denyTerms }) => denyTerms))]

// A prompt in any batch, open, scored, or skipped, is never batched again; one in a dropped batch
// may be.
const queuedIds = (state) => new Set(Object.values(state.batches).filter(({ kind, status }) => kind === 'classify' && status !== 'dropped')
  .flatMap(({ items }) => items.map(({ id }) => id)))

// What decides a request body: the sources, their kinds and deny terms, the since date, and the
// scrub version.
const payloadFingerprint = (config) => sha256Hex(JSON.stringify({ sources: config.sources.map(({ root, work, denyTerms }) => ({ root, work, denyTerms })), since: config.since ?? null, scrubVersion }))

/**
 * Drops each open batch built under another fingerprint that has no answer, and deletes its body,
 * so a body is never sent under rules it was not built for. Prompts of the night being run are
 * batched again; those of a finished night are not. A follow-up batch an earlier build queued is
 * dropped even with an answer: follow-up text is no longer sent or scored.
 */
const dropStaleBatches = ({ paths, state, fingerprint }) => {
  for (const batch of Object.values(state.batches)) {
    if (batch.kind !== 'classify' || batch.status !== 'open') continue
    if (batch.purpose !== 'follow-up' && (batch.fingerprint === fingerprint || batch.dispatches.some(({ status }) => status === 'ok'))) continue
    const path = join(paths.dir, batch.request)
    checkDirInside({ dir: dirname(path), root: paths.guideRoot })
    batch.status = 'dropped'
    rmSync(path, { force: true })
  }
}

/** Creates batches for the day's prompts that no ledger row or live batch holds. */
const planBatches = ({ paths, config, state, night, date, prompts, ledgerIds, snapshot, themes }) => {
  const fingerprint = payloadFingerprint(config)
  dropStaleBatches({ paths, state, fingerprint })
  const held = queuedIds(state)
  for (const host of hosts) {
    const pending = prompts.filter((prompt) => prompt.session.host === host && !ledgerIds.has(prompt.eventId) && !held.has(prompt.eventId))
    if (pending.length === 0) continue
    const identities = new Set(pending.map(({ session }) => identityOf(session.cwds[0])).filter(Boolean))
    const denyTerms = allDenyTerms(config)
    const { records, byRef } = recordIndex({ snapshot, identities, guideRoot: paths.guideRoot, denyTerms })
    const items = pending.map((prompt) => payloadItem({ prompt, guideRoot: paths.guideRoot, denyTerms, work: prompt.session.source.work }))
    const meta = new Map(pending.map((prompt) => [prompt.eventId, { id: prompt.eventId, at: prompt.at, session: prompt.session.hash, source: sourceKey(prompt.session.source), date }]))
    const { batches } = packBatches({ model: config.models[host], records, themes, items })
    for (const list of batches) {
      const batch = createBatch({ paths, state, host, kind: 'classify', date, night, items: list, body: batchBody({ model: config.models[host], records, themes, items: list }), maxTokens: caps.maxTokens, fingerprint })
      batch.items = list.map(({ id }) => meta.get(id))
      batch.recordRefs = Object.fromEntries(byRef)
    }
  }
  saveState({ paths, state })
}

const sourceOfSession = ({ session, config }) => realSourceFor({ path: session.cwds[0], sources: config.sources })

const readKey = (config) => {
  if (!config.keyFile) return { key: null }
  try {
    return { key: readFileSync(config.keyFile, 'utf8').trim() }
  } catch {
    return { problem: 'the key file cannot be read' }
  }
}

/** Why a host's text stays report-only tonight, or null when it may be classified. */
export const providerProblem = ({ config, state, host, keyProblem = null }) => {
  if (!config.endpoint) return 'no endpoint is configured'
  // A key file that cannot be read holds back only the run that found it.
  if (keyProblem) return keyProblem
  const provider = state.providers[host]
  if (!provider) return 'its provider has not passed a probe'
  return provider.ok ? null : `its provider failed: ${provider.reason}`
}

const markOverCap = ({ state, host, entry }) => {
  if (entry.status === 'over-cap') state.providers[host] = { ok: false, reason: entry.reason, at: entry.at }
}

/** Dispatches open batches, oldest first, within the day's caps. Each batch gets at most two dispatches ever. */
const dispatchOpen = async ({ paths, config, state, night, key, keyProblem }) => {
  const open = Object.values(state.batches).filter(({ kind, status }) => kind === 'classify' && status === 'open').sort((a, b) => a.night.localeCompare(b.night))
  for (const batch of open) {
    while (batch.status === 'open' && !batch.dispatches.some(({ status }) => status === 'ok')) {
      if (batch.dispatches.length >= caps.dispatchesPerBatch) {
        batch.status = 'skipped'
        saveState({ paths, state })
        break
      }
      if (providerProblem({ config, state, host: batch.host, keyProblem }) || dispatchesSentOn({ state, day: localDate(Date.now()) }) >= caps.dispatchesPerNight) break
      const entry = await dispatch({ paths, state, batch, night, endpoint: config.endpoint, key })
      markOverCap({ state, host: batch.host, entry })
      saveState({ paths, state })
    }
  }
}


/**
 * Writes ledger rows for every batch with a stored response, then marks it scored. A stored result
 * is never requested again.
 */
const scoreBatches = ({ paths, config, state, ledgerIds, snapshot, hooks, themes }) => {
  const records = new Map(snapshot.guidance.map((record) => [record.id, record]))
  const targetKeys = new Set(themes.map(({ key }) => key))
  const denyTerms = allDenyTerms(config)
  const scrub = (text) => scrubField({ text, guideRoot: paths.guideRoot, denyTerms })
  for (const batch of Object.values(state.batches).filter(({ kind, status }) => kind === 'classify' && status === 'open')) {
    const stored = storedResponse({ paths, batch })
    if (!stored) continue
    const refs = new Map(Object.entries(batch.recordRefs ?? {}))
    const results = parseClassification({ content: stored.content, itemIds: batch.items.map(({ id }) => id), recordIds: new Set(refs.keys()), themeKeys: targetKeys }) ?? []
    const rows = results.flatMap((result) => {
      const meta = batch.items.find(({ id }) => id === result.id)
      // A source removed from config since the batch was made is treated as work, the stricter kind.
      const source = config.sources.find((entry) => sourceKey(entry) === meta.source) ?? { work: true, denyTerms: [] }
      if (ledgerIds.has(meta.id)) return []
      const mapped = { ...result, recordId: result.recordId ? refs.get(result.recordId) : null }
      return [promptRow({ item: meta, result: mapped, meta: { ...meta, night: batch.night, host: batch.host, source, scrub, denyTerms }, records, hooks, targetKeys })]
    })
    appendJsonl({ path: paths.ledger, rows, root: paths.guideRoot })
    rows.forEach(({ id }) => ledgerIds.add(id))
    batch.status = 'scored'
    batch.scored = rows.length
    saveState({ paths, state })
  }
}

const qualifiedPr = ({ pr, session }) => {
  if (!pr || pr.includes('/')) return pr
  try {
    const origin = originOf({ repoRoot: session.cwds[0] })
    const repo = origin?.replace(/^github\.com\//u, '')
    return repo && repo !== origin ? `${repo}${pr}` : pr
  } catch {
    return pr
  }
}

const mainThreadKinds = new Set(['interactive', 'agent-launched', 'scheduled'])

// Main threads that started in a source: their review rounds and delegates are read.
const parentSessions = ({ sessions, config }) => sessions
  .filter((session) => mainThreadKinds.has(session.kind) && session.cwds[0] && sourceOfSession({ session, config }))

const dayReviewRows = ({ parents, date, night, ledgerIds }) => parents
  .flatMap((session) => reviewRows({ session, night }).map((row) => ({ ...row, pr: qualifiedPr({ pr: row.pr, session }) })))
  .filter((row) => row.date === date && !ledgerIds.has(row.id))

const delegateKinds = new Set(['delegate', 'follow-up', 'delegate-cancel', 'other-send'])

// The delegate rows of the date and of each date a night already measured in the catch-up window,
// such as a delegate whose launch result came after midnight. No date before `since` gets rows.
const dayDelegateRows = ({ delegation, date, night, config, measured }) => Array.from({ length: catchUpDays + 1 }, (_, days) => dateBefore({ date, days }))
  .filter((day) => (day === date || measured.has(day)) && !(config.since && day < config.since))
  .flatMap((day) => delegateRows({ ...delegation, date: day, night, sourceOf: (session) => sourceOfSession({ session, config }) }))

// The delegate rows the ledger lacks, and the ones whose send now reads differently: a send to
// another thread whose launch result came, or a bare name a newer delegate now matches. A send has
// one row, by its send key, so the new row replaces the old one.
const delegateUpdates = ({ rows, ledger }) => {
  const byId = new Map(ledger.map((row) => [row.id, row]))
  const moved = (row) => ['kind', 'task', 'n'].some((field) => byId.get(row.id)[field] !== row[field])
  return { added: rows.filter((row) => !byId.has(row.id)), replaced: new Map(rows.filter((row) => byId.has(row.id) && moved(row)).map((row) => [row.id, row])) }
}
const withReplaced = ({ rows, replaced }) => rows.map((row) => replaced.get(row.id) ?? row)

// Whole sessions belong to the date they started. Rereading a live transcript can update a
// previously measured date, even when the session has been open past the catch-up window.
const sessionUpdates = ({ sessions, config, date, measured, observations }) => {
  const repos = new Map()
  return sessions.flatMap((session) => {
    if (!Number.isFinite(session.facts.started) || !session.cwds[0]) return []
    const day = localDate(session.facts.started)
    if (day > date || (day !== date && !measured.has(day)) || (config.since && day < config.since)) return []
    const source = sourceOfSession({ session, config })
    if (!source) return []
    const [cwd] = session.cwds
    if (!repos.has(cwd)) {
      const identity = identityOf(cwd)
      repos.set(cwd, identity === null ? null : sha256Hex(identity))
    }
    const id = `session:${sha256Hex(`${session.host}\0${session.id}`)}`
    return [sessionRow({ session, date: day, id, source: sourceKind(source), repo: repos.get(cwd), observations })]
  })
}

const replaceSessions = ({ ledger, updates }) => {
  const byId = new Map(ledger.map((row) => [row.id, row]))
  for (const row of updates) {
    // A transcript may be temporarily shorter while a host rewrites it. Keep the fuller snapshot.
    const previousRows = byId.get(row.id)?.transcriptRows ?? 0
    if (row.transcriptRows >= previousRows) byId.set(row.id, row)
  }
  return [...byId.values()]
}

const latestRows = (rows) => [...new Map(rows.map((row) => [row.date ?? `${row.machine}:${row.week}`, row])).values()]

// An earlier date's row with its scored fields and its delegation block taken again from the
// ledger rows it still has; a kind whose rows were pruned keeps its fields. A row written before
// delegation was counted gains the block.
const refreshedRow = ({ row, prompts, delegation, sessions }) => {
  const scored = prompts.filter((entry) => entry.date === row.date)
  const delegates = delegation.filter((entry) => entry.date === row.date)
  const fresh = scored.length > 0 ? rescoredRow({ row, scored }) : row
  return {
    ...fresh,
    ...(delegates.length > 0 ? { delegation: delegationBlock({ rows: delegates }) } : {}),
    ...(sessions ? { sessions: sessionBlock(sessions) } : {}),
  }
}

// Each earlier date gets its row again when its fields no longer match the ledger rows it still
// has: after late results, or after a crash between the ledger write and the metrics write.
const staleRows = ({ metrics, ledger, date }) => {
  const prompts = ledger.filter((entry) => entry.kind === 'prompt')
  const delegation = ledger.filter((entry) => delegateKinds.has(entry.kind))
  const sessions = Map.groupBy(ledger.filter((entry) => entry.kind === 'session'), (entry) => entry.date)
  return latestRows(metrics.filter((row) => row.instrument === 'nightly'))
    .filter((row) => row.date !== date)
    .map((row) => [row, refreshedRow({ row, prompts, delegation, sessions: sessions.get(row.date) })])
    .filter(([row, fresh]) => JSON.stringify(fresh) !== JSON.stringify(row))
    .map(([, fresh]) => fresh)
}

const weekSoFar = ({ metrics, date }) => {
  const rows = latestRows(metrics.filter((row) => row.instrument === 'nightly' && row.week === isoWeek(date)))
  return { target: rows.reduce((sum, row) => sum + row.target_theme_corrections, 0), scored: rows.reduce((sum, row) => sum + row.scored_prompts, 0), eligible: rows.reduce((sum, row) => sum + row.eligible_prompts, 0) }
}

const reviewValue = ({ ledger, metrics, date, listMerged }) => {
  const rows = ledger.filter((row) => row.kind === 'review-round')
  const lastWeek = isoWeek(dateBefore({ date, days: 7 }))
  const since = dateBefore({ date, days: 12 * 7 })
  const escaped = escapedBugs({ rows: rows.filter((row) => row.date >= since), since, listMerged })
  const weekEscaped = escaped.weeks.find(({ week }) => week === lastWeek)
  return {
    lastWeek,
    summary: reviewSummary(rows.filter((row) => isoWeek(row.date) === lastWeek)),
    weeks: [...new Set(rows.map((row) => isoWeek(row.date)))].sort().map((week) => ({ week, ...reviewSummary(rows.filter((row) => isoWeek(row.date) === week)) })),
    escaped,
    reportLine: {
      // Zero rounds means nothing only when the job read that week; a first week has no nights yet.
      recorded: metrics.some((row) => row.instrument === 'nightly' && row.week === lastWeek),
      yield: reviewSummary(rows.filter((row) => isoWeek(row.date) === lastWeek)).yield,
      escaped: { status: escaped.status, fixes: weekEscaped?.escapedFixes ?? 0, reviewed: weekEscaped?.reviewedPrs ?? 0 },
    },
  }
}

const pruneRuns = ({ paths, night }) => {
  if (!existsSync(paths.runs)) return
  const oldest = dateBefore({ date: night, days: runsKeptDays })
  for (const name of readdirSync(paths.runs)) {
    if (/^\d{4}-\d{2}-\d{2}$/u.test(name) && name < oldest) rmSync(join(paths.runs, name), { recursive: true, force: true })
  }
}

// A batch with a dispatch sent today stays until the day ends, so the day's cap still counts it.
const pruneBatches = ({ state, night }) => {
  const oldest = dateBefore({ date: night, days: runsKeptDays })
  const today = localDate(Date.now())
  for (const [id, batch] of Object.entries(state.batches)) {
    if (batch.night < oldest && !batch.dispatches.some(({ at }) => localDate(Date.parse(at)) === today)) delete state.batches[id]
  }
}

const modelNumbers = ({ state, night }) => {
  const spend = nightSpend({ state, night })
  return { dispatches: spend.dispatches, probes: spend.probes, body_bytes: spend.bodyBytes, output_tokens: spend.outputTokens, unknown: spend.unknown, over_cap: spend.overCap }
}

// The date's prompts in batches still open, after a failed dispatch or a spent daily cap: a later
// run sends them.
const waitingNotes = ({ state, date }) => {
  const waiting = Object.values(state.batches).filter((batch) => batch.kind === 'classify' && batch.status === 'open' && batch.date === date)
    .reduce((sum, { items }) => sum + items.length, 0)
  return waiting ? [`${waiting} ${waiting === 1 ? 'waits' : 'wait'} for a later run`] : []
}

const providerNotes = ({ config, state, prompts, keyProblem }) => hosts.flatMap((host) => {
  const problem = providerProblem({ config, state, host, keyProblem })
  return problem && prompts.some(({ session }) => session.host === host) ? [`${host} text is report-only because ${problem}`] : []
})

/** Runs one night: the activity date is the day before it. */
const runNight = async ({ paths, config, state, night, latest, skipped, listMerged, deferReport }) => {
  const date = dateBefore({ date: night, days: 1 })
  const floor = config.since && date < config.since
  const sessions = floor ? [] : readSessions({ date, config })
  const hooks = hookSessions(readHookLog(paths.hookLog))
  const counts = deterministicCounts({ sessions, date, hooks })
  const snapshot = storeSnapshot({ guideRoot: paths.guideRoot })
  const themes = readThemes({ config, guideRoot: paths.guideRoot })
  const ledgerIds = new Set(readJsonl(paths.ledger).filter(({ kind }) => kind !== 'session').map(({ id }) => id))
  writeJsonDurably({ path: join(paths.runs, night, 'excluded.json'), value: counts.exclusions, root: paths.guideRoot })
  const { key, problem: keyProblem } = readKey(config)
  planBatches({ paths, config, state, night, date, prompts: counts.prompts.filter(({ session }) => !providerProblem({ config, state, host: session.host, keyProblem })), ledgerIds, snapshot, themes })
  const parents = parentSessions({ sessions, config })
  const delegation = readDelegates(parents)
  await dispatchOpen({ paths, config, state, night, key, keyProblem })
  scoreBatches({ paths, config, state, ledgerIds, snapshot, hooks, themes })
  const measured = new Set(readJsonl(paths.metrics).filter((entry) => entry.instrument === 'nightly').map((entry) => entry.date))
  const { added, replaced } = delegateUpdates({ rows: dayDelegateRows({ delegation, date, night, config, measured }), ledger: readJsonl(paths.ledger) })
  appendJsonl({ path: paths.ledger, rows: [...dayReviewRows({ parents, date, night, ledgerIds }), ...added], root: paths.guideRoot })
  const updated = withReplaced({ rows: readJsonl(paths.ledger), replaced })
  const facts = sessionUpdates({ sessions, config, date, measured, observations: state.guidanceObservations })
  const ledger = retainedLedger({ rows: replaceSessions({ ledger: updated, updates: facts }), today: night })
  rewriteJsonl({ path: paths.ledger, rows: ledger, root: paths.guideRoot })
  const scored = ledger.filter((row) => row.kind === 'prompt' && row.date === date)
  const reviews = ledger.filter((row) => row.kind === 'review-round' && row.date === date)
  const delegates = delegationBlock({ rows: ledger.filter((entry) => delegateKinds.has(entry.kind) && entry.date === date) })
  const row = {
    ...dailyRow({ date, night, deterministic: counts, scored, reviews, hooks, store: storeCounts(snapshot), model: modelNumbers({ state, night }), delegation: delegates }),
    sessions: sessionBlock(ledger.filter((entry) => entry.kind === 'session' && entry.date === date)),
  }
  appendJsonl({ path: paths.metrics, rows: [row, ...staleRows({ metrics: readJsonl(paths.metrics), ledger, date })], root: paths.guideRoot })
  const queue = nextQueue({ queue: readJsonFile({ path: paths.queue, fallback: { schemaVersion: 1, items: [], expired: [] } }), ledger, snapshot, now: Date.now() })
  writeJsonDurably({ path: paths.queue, value: { schemaVersion: 1, items: queue.items, expired: queue.expired }, root: paths.guideRoot })
  const metrics = readJsonl(paths.metrics)
  const review = reviewValue({ ledger, metrics, date, listMerged })
  writeJsonDurably({ path: paths.reviewValue, value: review, root: paths.guideRoot })
  // The report reads metrics and open batches when it is written, so with `deferReport` it waits
  // for a later night of the same run to dispatch and score. Its proposals are this night's. Its ID
  // is fixed, so a pending copy saved for a killed run is published at most once.
  const id = `report:${night}:${Date.now()}`
  const reportNow = (failure = null) => {
    const current = readJsonl(paths.metrics)
    return reportText({
      paths, night, row: latestRows(current.filter((entry) => entry.instrument === 'nightly' && entry.date === date))[0] ?? row, week: weekSoFar({ metrics: current, date }),
      queue, review: review.reportLine, failure,
      problems: [...waitingNotes({ state, date }), ...providerNotes({ config, state, prompts: counts.prompts, keyProblem })], skipped,
    })
  }
  // `failure` is a catch-up night's, which tonight's report carries.
  const report = (failure = null) => {
    const text = reportNow(failure)
    publishReport({ paths, night, text, latest, id })
    if (state.pendingReport?.id === id) delete state.pendingReport
    saveState({ paths, state })
    return text
  }
  // A catch-up night's failure goes into the saved copy too, so a killed run's recovery publishes
  // the same text.
  const keepPending = (failure = null) => {
    state.pendingReport = { night, id, text: reportNow(failure) }
  }
  if (deferReport) keepPending()
  const text = deferReport ? null : report()
  state.days[night] = { status: 'finished', date, at: new Date().toISOString() }
  pruneRuns({ paths, night })
  pruneBatches({ state, night })
  saveState({ paths, state })
  renderDashboard({ paths, state, metrics, ledger, queue, review })
  return { result: { night, date, text }, report, keepPending }
}

// Unfinished nights after the first run: those older than three days are closed as skipped and
// reported; the oldest of the rest is the catch-up candidate.
const settleOlderNights = ({ state, today }) => {
  const first = state.firstNight ?? today
  const skipped = []
  const pending = []
  for (let days = 7; days >= 1; days -= 1) {
    const night = dateBefore({ date: today, days })
    if (night < first || state.days[night]) continue
    if (days > catchUpDays) {
      state.days[night] = { status: 'skipped', at: new Date().toISOString() }
      skipped.push(night)
    } else {
      pending.push(night)
    }
  }
  return { skipped, catchUp: pending[0] ?? null }
}

// The first line of a night's error, with home paths shortened.
const failureOf = ({ paths, error }) => scrubPaths({ text: error.message.split('\n')[0], guideRoot: paths.guideRoot }).slice(0, 200)

// A failed night's report, for the history and, when `latest`, for the hook.
const failureReport = ({ paths, state, night, failure, latest }) => {
  publishReport({ paths, night, latest, text: reportText({ paths, night, failure }) })
  state.days[night] = { status: 'failed', at: new Date().toISOString() }
  saveState({ paths, state })
}

const isDue = ({ state, today, now, config }) => new Date(now).getHours() >= config.reportHour && !state.days[today]

// Tonight's report, saved when a catch-up night followed it and the run was killed before it was
// published. It goes out once: a report.json that already holds its ID is not published again.
const publishPendingReport = ({ paths, state }) => {
  const pending = state.pendingReport
  if (!pending) return
  if (readJsonFile({ path: paths.report, fallback: null })?.id !== pending.id) publishReport({ paths, ...pending, latest: true })
  delete state.pendingReport
  saveState({ paths, state })
}

/**
 * Runs tonight, then the catch-up night if there is one. Tonight's report is published once, after
 * the catch-up night has run, so its week counts take that night in. A catch-up night's failure
 * goes to the history only, and tonight's report carries it.
 */
// Reports a night that failed. A catch-up night's failure goes into tonight's saved report before
// the night is marked failed, and is returned for tonight's one report.
const failNight = ({ paths, state, night, error, latest, tonight }) => {
  const failure = failureOf({ paths, error })
  const note = latest ? null : `the catch-up night of ${night}: ${failure}`
  if (note && tonight) tonight.keepPending(note)
  failureReport({ paths, state, night, failure, latest })
  return note
}

const runNights = async ({ paths, config, state, today, catchUp, skipped, listMerged }) => {
  const nights = [[today, true], ...(catchUp ? [[catchUp, false]] : [])]
  const results = []
  let tonight = null
  let catchUpFailure = null
  for (const [index, [night, latest]] of nights.entries()) {
    try {
      const { result, report, keepPending } = await runNight({ paths, config, state, night, latest, skipped: latest ? skipped : [], listMerged, deferReport: index < nights.length - 1 })
      results.push(result)
      if (latest) tonight = { result, report, keepPending }
    } catch (error) {
      catchUpFailure = failNight({ paths, state, night, error, latest, tonight }) ?? catchUpFailure
      results.push({ night, failed: error.message })
    }
  }
  if (tonight && catchUp) tonight.result.text = tonight.report(catchUpFailure)
  return results
}

/**
 * Runs the nightly job under the runner lock. With ifDue, it exits at once unless local time is
 * past the report hour and today is unfinished. It finishes today first and publishes its report,
 * then catches up at most one older unfinished night.
 */
export const runJob = async ({ guideRoot, ifDue = false, night: forced = null, now = Date.now(), listMerged }) => {
  const paths = dreamPaths(guideRoot)
  const config = readDreamConfig(paths)
  if (!config) return { status: 'not-configured' }
  return withRunLock({
    paths,
    action: async () => {
      const state = loadState(paths)
      recoverDispatches({ paths, state })
      publishPendingReport({ paths, state })
      const today = forced ?? localDate(now)
      if (ifDue && !isDue({ state, today, now, config })) return { status: 'not-due' }
      state.guidanceObservations = observeGuidance({ observations: state.guidanceObservations, commit: appliedGuidanceCommit(), now })
      state.firstNight ??= today
      const { skipped, catchUp } = forced ? { skipped: [], catchUp: null } : settleOlderNights({ state, today })
      saveState({ paths, state })
      const results = await runNights({ paths, config, state, today, catchUp, skipped, listMerged })
      return { status: 'ran', results }
    },
  })
}

const probeOk = ({ entry, stored }) => entry.status === 'ok' && stored?.content === probeReply

/**
 * Probes each provider once through the nightly request path and stores whether it passed: a
 * reply with usage, no tool call, and output within the probe's max_tokens. A probe is a dispatch
 * and counts against today's caps.
 */
export const probeProviders = async ({ guideRoot, now = Date.now() }) => {
  const paths = dreamPaths(guideRoot)
  const config = readDreamConfig(paths)
  if (!config?.endpoint) throw new Error('config.json dream.endpoint is not set')
  return withRunLock({
    paths,
    action: async () => {
      const state = loadState(paths)
      recoverDispatches({ paths, state })
      const night = localDate(now)
      const { key, problem } = readKey(config)
      const results = {}
      for (const host of hosts) {
        if (problem) {
          results[host] = { ok: false, reason: problem }
          continue
        } else if (dispatchesSentOn({ state, day: localDate(now) }) >= caps.dispatchesPerNight) {
          results[host] = { ok: false, reason: 'today\'s dispatch cap is spent' }
          continue
        } else {
          const batch = createBatch({ paths, state, host, kind: 'probe', date: night, night, items: [], body: probeBody({ model: config.models[host] }), maxTokens: caps.probeMaxTokens })
          const entry = await dispatch({ paths, state, batch, night, endpoint: config.endpoint, key })
          batch.status = 'scored'
          const ok = probeOk({ entry, stored: storedResponse({ paths, batch }) })
          state.providers[host] = { ok, reason: ok ? null : entry.reason ?? 'unexpected reply', at: entry.at }
        }
        results[host] = state.providers[host]
        saveState({ paths, state })
      }
      return results
    },
  })
}

/** Imports audit metrics files as weekly rows marked `instrument: audit`; a file imported again replaces its rows. */
export const importAuditMetrics = ({ guideRoot, files }) => {
  const paths = dreamPaths(guideRoot)
  ensureDreamFolder(paths)
  const imported = files.map((file) => {
    const content = JSON.parse(readFileSync(file, 'utf8'))
    return auditRows({ file: content, label: typeof content.machine === 'string' ? content.machine : 'audit' })
  }).flat()
  const labels = new Set(imported.map(({ machine }) => machine))
  const kept = readJsonl(paths.metrics).filter((row) => !(row.instrument === 'audit' && labels.has(row.machine)))
  rewriteJsonl({ path: paths.metrics, rows: [...kept, ...imported], root: paths.guideRoot })
  return { rows: imported.length, machines: [...labels] }
}
