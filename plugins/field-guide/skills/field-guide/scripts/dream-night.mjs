// One nightly run: the reader half (dream-read.mjs) reads the day's transcripts into a reading;
// this scoring half counts, classifies eligible prompts within the spend caps, and publishes the
// ledger, metrics, queue, report, and dashboard. It never writes the store.
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { storeSnapshot } from './field-guide.mjs'
import { allDenyTerms, catchUpDays, readNight, readingVersion, sourceKey } from './dream-read.mjs'
import { cutToJsonBytes, scrubField, scrubPaths, scrubVersion, sha256Hex } from './dream-text.mjs'
import {
  appendJsonl, appliedGuidanceCommit, dateBefore, dateStartMs, isoWeek, loadState, localDate, readDreamConfig, readJsonFile, readJsonl, rewriteJsonl,
  checkDirInside, ensureDreamFolder, saveState, withRunLock, writeJsonDurably,
} from './dream-state.mjs'
import {
  batchBody, caps, createBatch, dispatch, dispatchesSentOn, dispatchLimit, fitRecords, nightSpend, packBatches, parseClassification, payloadItem, probeBody, probeReply,
  recoverDispatches, splitBatch, storedResponse,
} from './dream-model.mjs'
import { reviewSummary } from './dream-reviews.mjs'
import { escapedBugs } from './dream-escaped.mjs'
import { auditRows, dailyRow, hookSessions, nextQueue, promptRow, readHookLog, rescoredRow, retainedLedger, storeCounts } from './dream-metrics.mjs'
import { publishReport, reportText } from './dream-report.mjs'
import { renderDashboard } from './dream-dashboard.mjs'
import { refreshAnalyticsExport } from './analytics-export.mjs'
import { delegationBlock } from './dream-delegates.mjs'
import { dreamPaths } from './dream-state.mjs'
import { observeGuidance, sessionBlock } from './dream-sessions.mjs'

const hosts = ['claude', 'codex']
const runsKeptDays = 14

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


// A prompt in any batch, open, scored, or skipped, is never batched again; one in a dropped batch
// may be. A split batch's prompts are held by its halves.
const queuedIds = (state) => new Set(Object.values(state.batches).filter(({ kind, status }) => kind === 'classify' && status !== 'dropped' && status !== 'split')
  .flatMap(({ items }) => items.map(({ id }) => id)))

// The prompts a backfill leaves to their batch: those in an open one. A prompt whose batch was
// skipped, or scored without a row for it, may be batched again by a backfill.
const openIds = (state) => new Set(Object.values(state.batches).filter(({ kind, status }) => kind === 'classify' && status === 'open')
  .flatMap(({ items }) => items.map(({ id }) => id)))

const isBackfill = (batch) => batch.purpose === 'backfill'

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

/** Creates batches for the day's prompts that no ledger row holds and `holds` does not name. */
const planBatches = ({ paths, config, state, night, date, prompts, ledgerIds, snapshot, themes, purpose = null, holds = queuedIds }) => {
  const fingerprint = payloadFingerprint(config)
  dropStaleBatches({ paths, state, fingerprint })
  const held = holds(state)
  for (const host of hosts) {
    const pending = prompts.filter((prompt) => prompt.host === host && !ledgerIds.has(prompt.eventId) && !held.has(prompt.eventId))
    if (pending.length === 0) continue
    const identities = new Set(pending.map(({ identity }) => identity).filter(Boolean))
    const denyTerms = allDenyTerms(config)
    const { records, byRef } = recordIndex({ snapshot, identities, guideRoot: paths.guideRoot, denyTerms })
    const items = pending.map((prompt) => payloadItem({ prompt, guideRoot: paths.guideRoot, denyTerms, work: prompt.source === 'work' }))
    const meta = new Map(pending.map((prompt) => [prompt.eventId, { id: prompt.eventId, at: prompt.at, session: prompt.session, source: prompt.sourceKey, date }]))
    const { batches } = packBatches({ model: config.models[host], records, themes, items })
    for (const list of batches) {
      const batch = createBatch({ paths, state, host, kind: 'classify', date, night, items: list, body: batchBody({ model: config.models[host], records, themes, items: list }), maxTokens: caps.maxTokens, fingerprint, purpose })
      batch.items = list.map(({ id }) => meta.get(id))
      batch.recordRefs = Object.fromEntries(byRef)
    }
  }
  saveState({ paths, state })
}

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

// The nightly's own dispatch budget: the day's cap.
const withinDayCap = (state) => () => dispatchesSentOn({ state, day: localDate(Date.now()) }) < caps.dispatchesPerNight

/**
 * Dispatches the open batches that `owns` selects, oldest first, while `canSend` allows. A failed
 * batch of two or more prompts is sent again as two halves of one dispatch each; a batch of one
 * prompt is sent twice. A batch out of dispatches is closed as skipped.
 */
const dispatchOpen = async ({ paths, config, state, night, key, keyProblem, owns, canSend }) => {
  const open = Object.values(state.batches).filter((batch) => batch.kind === 'classify' && batch.status === 'open' && owns(batch)).sort((a, b) => a.night.localeCompare(b.night))
  // The halves join the end of the list, so this loop sends them in turn.
  for (const batch of open) {
    while (batch.status === 'open' && !batch.dispatches.some(({ status }) => status === 'ok')) {
      if (batch.dispatches.length >= dispatchLimit(batch)) {
        batch.status = 'skipped'
        batch.skippedOn = night
        saveState({ paths, state })
        break
      }
      if (providerProblem({ config, state, host: batch.host, keyProblem }) || !canSend()) break
      // Split only when a half can be sent, so a batch waiting for the cap stays open as it is.
      if (batch.dispatches.length > 0 && batch.items.length > 1) {
        open.push(...splitBatch({ paths, state, batch }))
        saveState({ paths, state })
        break
      }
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
const scoreBatches = ({ paths, config, state, ledgerIds, snapshot, hooks, themes, owns }) => {
  const records = new Map(snapshot.guidance.map((record) => [record.id, record]))
  const targetKeys = new Set(themes.map(({ key }) => key))
  const denyTerms = allDenyTerms(config)
  const scrub = (text) => scrubField({ text, guideRoot: paths.guideRoot, denyTerms })
  for (const batch of Object.values(state.batches).filter((entry) => entry.kind === 'classify' && entry.status === 'open' && owns(entry))) {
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

const delegateKinds = new Set(['delegate', 'follow-up', 'delegate-cancel', 'other-send'])

// A reading's delegate or session rows of the date and of each earlier date a night already
// measured.
const measuredRows = ({ rows, date, measured }) => rows.filter((row) => row.date === date || measured.has(row.date))

// The delegate rows the ledger lacks, and the ones whose send now reads differently: a send to
// another thread whose launch result came, or a bare name a newer delegate now matches. A send has
// one row, by its send key, so the new row replaces the old one.
const delegateUpdates = ({ rows, ledger }) => {
  const byId = new Map(ledger.map((row) => [row.id, row]))
  const moved = (row) => ['kind', 'task', 'n'].some((field) => byId.get(row.id)[field] !== row[field])
  return { added: rows.filter((row) => !byId.has(row.id)), replaced: new Map(rows.filter((row) => byId.has(row.id) && moved(row)).map((row) => [row.id, row])) }
}
const withReplaced = ({ rows, replaced }) => rows.map((row) => replaced.get(row.id) ?? row)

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

// Escaped fixes as of the end of the date, from the review rounds of the 12 weeks up to it, so a
// later night or a later merge never changes what the date measured.
const escapedAsOf = ({ ledger, date, listMerged }) => {
  const since = dateBefore({ date, days: 12 * 7 })
  const rows = ledger.filter((row) => row.kind === 'review-round' && row.date >= since && row.date <= date)
  return escapedBugs({ rows, since, asOf: dateStartMs(dateBefore({ date, days: -1 })), weekOf: (time) => isoWeek(localDate(time)), listMerged })
}

// The date's escaped fixes for its metrics row: the status and the counts per week, with no pull
// request named.
const escapedCounts = ({ status, weeks }) => ({ status, weeks: weeks.map(({ week, reviewedPrs, escapedFixes, pending }) => ({ week, reviewedPrs, escapedFixes, pending })) })

const reviewValue = ({ ledger, metrics, date, escaped }) => {
  const rows = ledger.filter((row) => row.kind === 'review-round')
  const lastWeek = isoWeek(dateBefore({ date, days: 7 }))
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
// Prompts of this date that wait for a later run, and prompts of other dates whose batch this
// night closed after its second failed dispatch, which no other report would mention.
const waitingNotes = ({ state, date, night }) => {
  const classify = Object.values(state.batches).filter((batch) => batch.kind === 'classify')
  const count = (batches) => batches.reduce((sum, { items }) => sum + items.length, 0)
  const waiting = count(classify.filter((batch) => batch.status === 'open' && batch.date === date))
  const closed = count(classify.filter((batch) => batch.status === 'skipped' && batch.skippedOn === night && batch.date !== date))
  return [
    ...(waiting ? [`${waiting} ${waiting === 1 ? 'waits' : 'wait'} for a later run`] : []),
    ...(closed ? [`${closed} ${closed === 1 ? 'prompt' : 'prompts'} from another night not scored after two tries`] : []),
  ]
}

const providerNotes = ({ config, state, prompts, keyProblem }) => hosts.flatMap((host) => {
  const problem = providerProblem({ config, state, host, keyProblem })
  return problem && prompts.some((prompt) => prompt.host === host) ? [`${host} text is report-only because ${problem}`] : []
})

// The reading's day counts, with the sessions the hook log cannot join: every Codex session, and
// each Claude session whose hash it lacks.
const dayCounts = ({ day, hooks }) => ({
  ...day,
  unjoined: day.sessions.filter((session) => session.host === 'codex' || !hooks.has(session.hash)).length,
})

/**
 * Scores one night from its reading: batches, dispatches, and scores the eligible prompts, then
 * writes the ledger, metrics, queue, review value, report, and dashboard.
 */
export const scoreNight = async ({ paths, config, state, reading, latest, skipped, listMerged, deferReport }) => {
  if (reading?.readingVersion !== readingVersion) throw new Error(`unsupported reading version: ${reading?.readingVersion}`)
  const { night, date } = reading
  const hooks = hookSessions(readHookLog(paths.hookLog))
  const counts = dayCounts({ day: reading.day, hooks })
  const snapshot = storeSnapshot({ guideRoot: paths.guideRoot })
  const themes = readThemes({ config, guideRoot: paths.guideRoot })
  const ledgerIds = new Set(readJsonl(paths.ledger).filter(({ kind }) => kind !== 'session').map(({ id }) => id))
  writeJsonDurably({ path: join(paths.runs, night, 'excluded.json'), value: counts.exclusions, root: paths.guideRoot })
  const { key, problem: keyProblem } = readKey(config)
  planBatches({ paths, config, state, night, date, prompts: counts.prompts.filter(({ host }) => !providerProblem({ config, state, host, keyProblem })), ledgerIds, snapshot, themes })
  // Backfill batches wait for a backfill run, so they never take the nightly's cap.
  await dispatchOpen({ paths, config, state, night, key, keyProblem, owns: (batch) => !isBackfill(batch), canSend: withinDayCap(state) })
  scoreBatches({ paths, config, state, ledgerIds, snapshot, hooks, themes, owns: (batch) => !isBackfill(batch) })
  const measured = new Set(readJsonl(paths.metrics).filter((entry) => entry.instrument === 'nightly').map((entry) => entry.date))
  const { added, replaced } = delegateUpdates({ rows: measuredRows({ rows: reading.delegates, date, measured }), ledger: readJsonl(paths.ledger) })
  appendJsonl({ path: paths.ledger, rows: [...reading.reviews.filter(({ id }) => !ledgerIds.has(id)), ...added], root: paths.guideRoot })
  const updated = withReplaced({ rows: readJsonl(paths.ledger), replaced })
  const facts = measuredRows({ rows: reading.sessions, date, measured })
  const ledger = retainedLedger({ rows: replaceSessions({ ledger: updated, updates: facts }), today: night })
  rewriteJsonl({ path: paths.ledger, rows: ledger, root: paths.guideRoot })
  const scored = ledger.filter((row) => row.kind === 'prompt' && row.date === date)
  const reviews = ledger.filter((row) => row.kind === 'review-round' && row.date === date)
  const delegates = delegationBlock({ rows: ledger.filter((entry) => delegateKinds.has(entry.kind) && entry.date === date) })
  const escaped = escapedAsOf({ ledger, date, listMerged })
  const row = {
    ...dailyRow({ date, night, deterministic: counts, scored, reviews, hooks, store: storeCounts(snapshot), model: modelNumbers({ state, night }), delegation: delegates }),
    sessions: sessionBlock(ledger.filter((entry) => entry.kind === 'session' && entry.date === date)),
    escaped: escapedCounts(escaped),
  }
  appendJsonl({ path: paths.metrics, rows: [row, ...staleRows({ metrics: readJsonl(paths.metrics), ledger, date })], root: paths.guideRoot })
  const queue = nextQueue({ queue: readJsonFile({ path: paths.queue, fallback: { schemaVersion: 1, items: [], expired: [] } }), ledger, snapshot, now: Date.now() })
  writeJsonDurably({ path: paths.queue, value: { schemaVersion: 1, items: queue.items, expired: queue.expired }, root: paths.guideRoot })
  const metrics = readJsonl(paths.metrics)
  const review = reviewValue({ ledger, metrics, date, escaped })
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
      problems: [...waitingNotes({ state, date, night }), ...providerNotes({ config, state, prompts: counts.prompts, keyProblem })], skipped,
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
      const reading = readNight({ config, date: dateBefore({ date: night, days: 1 }), night, observations: state.guidanceObservations, keyFile: paths.wireKey })
      const { result, report, keepPending } = await scoreNight({ paths, config, state, reading, latest, skipped: latest ? skipped : [], listMerged, deferReport: index < nights.length - 1 })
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
      return { status: 'ran', results, analyticsExport: refreshAnalyticsExport({ guideRoot }) }
    },
  })
}

// A past date's metrics row after a backfill. A measured date keeps its row with the scored fields
// taken again from the ledger, so its session, review, and delegate counts stay as measured. A
// date with no row gets the row the nightly would have written from the reading, without escaped
// fixes, while its session, review, and delegate rows stay out of the ledger. That row is marked
// `backfilled`, which later rescores keep, so a reader of measured dates can leave it out.
const backfilledRow = ({ metrics, ledger, reading, state, hooks, snapshot }) => {
  const { date, night } = reading
  const scored = ledger.filter((row) => row.kind === 'prompt' && row.date === date)
  const [latest] = latestRows(metrics.filter((row) => row.instrument === 'nightly' && row.date === date))
  if (latest) {
    const fresh = scored.length > 0 ? rescoredRow({ row: latest, scored }) : latest
    return JSON.stringify(fresh) === JSON.stringify(latest) ? [] : [fresh]
  }
  return [{
    ...dailyRow({ date, night, deterministic: dayCounts({ day: reading.day, hooks }), scored, reviews: reading.reviews, hooks, store: storeCounts(snapshot), model: modelNumbers({ state, night }), delegation: delegationBlock({ rows: reading.delegates }) }),
    sessions: sessionBlock(reading.sessions),
    backfilled: true,
  }]
}

const datesFrom = ({ from, to }) => {
  const dates = []
  for (let date = from; date <= to; date = dateBefore({ date, days: -1 })) dates.push(date)
  return dates
}

/**
 * Scores the eligible prompts of each past date from `from` to `to` that no ledger row or open
 * batch holds: dates before `since`, read as the nightly would have read them, and prompts whose
 * batch was skipped or scored without a row for them. It uses the nightly's classifier, eligibility, batches,
 * and ledger rows, and files its batches under today. It sends at most `maxDispatches` requests,
 * or what is left of today's cap, and leaves the rest open for a later backfill. Then it writes
 * each date's metrics row (see `backfilledRow`), the analytics export, and the dashboard. It never
 * writes session, review, or delegate rows, the queue, or a report, and a rerun sends nothing for
 * a date already scored.
 */
export const backfillScores = async ({ guideRoot, from, to, maxDispatches = null }) => {
  const paths = dreamPaths(guideRoot)
  const config = readDreamConfig(paths)
  if (!config) return { status: 'not-configured' }
  if (from > to) throw new Error('backfill takes --from on or before --to')
  const today = localDate(Date.now())
  // A forced run can record a future night, so the finished-night check alone does not hold this.
  if (to >= today) throw new Error('backfill takes past dates, with --to before today')
  return withRunLock({
    paths,
    action: async () => {
      const state = loadState(paths)
      // A date at or after the nightly's latest measured night is still the nightly's to read.
      const limit = Object.keys(state.days).filter((night) => state.days[night].status === 'finished').sort().at(-1) ?? today
      if (to >= limit) throw new Error(`backfill takes dates before ${limit}, the nightly's latest measured night`)
      // Tonight and each unfinished night of the catch-up window, from the first night on, may still
      // run; their dates stay the nightly's, so no backfill batch holds a prompt the catch-up would
      // score. With no first night yet, the nightly's first run will be tonight.
      const first = state.firstNight ?? today
      const windowStart = [dateBefore({ date: today, days: catchUpDays }), first].sort().at(-1)
      const pending = datesFrom({ from, to }).filter((date) => {
        const night = dateBefore({ date, days: -1 })
        return night >= windowStart && state.days[night]?.status !== 'finished'
      })
      if (pending.length) throw new Error(`backfill leaves ${pending.join(', ')} to the nightly, which may still run or catch up its night`)
      recoverDispatches({ paths, state })
      const hooks = hookSessions(readHookLog(paths.hookLog))
      const snapshot = storeSnapshot({ guideRoot: paths.guideRoot })
      const themes = readThemes({ config, guideRoot: paths.guideRoot })
      const ledgerIds = new Set(readJsonl(paths.ledger).filter(({ kind }) => kind !== 'session').map(({ id }) => id))
      const { key, problem: keyProblem } = readKey(config)
      const readings = datesFrom({ from, to }).map((date) => {
        // `since` holds back only the nightly; a date before it is read as if `since` were earlier.
        const reading = readNight({ config: config.since && date < config.since ? { ...config, since: null } : config, date, night: dateBefore({ date, days: -1 }), observations: state.guidanceObservations ?? [], keyFile: paths.wireKey })
        const prompts = reading.day.prompts.filter(({ host }) => !providerProblem({ config, state, host, keyProblem }))
        planBatches({ paths, config, state, night: today, date, prompts, ledgerIds, snapshot, themes, purpose: 'backfill', holds: openIds })
        return reading
      })
      // This run's reservations, whatever date each was sent on.
      const reservations = () => Object.values(state.batches).reduce((sum, { dispatches }) => sum + dispatches.length, 0)
      const before = reservations()
      const sent = () => reservations() - before
      // Only this run's dates, and never a nightly batch or reply.
      const dates = new Set(readings.map(({ date }) => date))
      const owns = (batch) => isBackfill(batch) && dates.has(batch.date)
      await dispatchOpen({ paths, config, state, night: today, key, keyProblem, owns, canSend: maxDispatches === null ? withinDayCap(state) : () => sent() < maxDispatches })
      scoreBatches({ paths, config, state, ledgerIds, snapshot, hooks, themes, owns })
      const ledger = readJsonl(paths.ledger)
      const rows = readings.flatMap((reading) => backfilledRow({ metrics: readJsonl(paths.metrics), ledger, reading, state, hooks, snapshot }))
      appendJsonl({ path: paths.metrics, rows, root: paths.guideRoot })
      saveState({ paths, state })
      renderDashboard({
        paths, state, metrics: readJsonl(paths.metrics), ledger,
        queue: readJsonFile({ path: paths.queue, fallback: null }), review: readJsonFile({ path: paths.reviewValue, fallback: null }),
      })
      const open = Object.values(state.batches).filter(({ kind, status }) => kind === 'classify' && status === 'open')
      return {
        status: 'ran',
        dispatches: sent(),
        dates: readings.map(({ date, day }) => ({
          date,
          eligible: day.prompts.length,
          scored: ledger.filter((row) => row.kind === 'prompt' && row.date === date).length,
          waiting: open.filter((batch) => batch.date === date).reduce((sum, { items }) => sum + items.length, 0),
        })),
        analyticsExport: refreshAnalyticsExport({ guideRoot }),
      }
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
