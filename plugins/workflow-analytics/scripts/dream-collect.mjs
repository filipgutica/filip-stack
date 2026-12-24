import { join } from 'node:path'
import { dateBefore, datesBetween, isoWeek, localDate } from './dream-calendar.mjs'
import { delegateRows, readDelegates } from './dream-delegates.mjs'
import { escapedBugs } from './dream-escaped.mjs'
import { childKinds, openTranscript, originOf, readSession, realSourceFor, transcriptFiles } from './dream-reader.mjs'
import { reviewRows } from './dream-reviews.mjs'
import { sessionRow } from './dream-sessions.mjs'
import { preventableThemes, reviewKinds } from './dream-wire-schema.mjs'
import { cutoffDate, escapedWindowDays, pruneDays, storeReviewedPrs, writeLedger } from './client-ledger.mjs'
import { encodeDay, wireKey } from './dream-wire.mjs'
import { readJson } from './client-files.mjs'

const catchUpDays = 3

const readClassifiers = (root) => {
  const defaults = readJson(new URL('../defaults/classifiers.json', import.meta.url))
  const overrides = readJson(join(root, 'classifiers.json')) ?? {}
  if (Object.entries(overrides).some(([key, value]) => !Object.hasOwn(defaults, key) || typeof value !== 'string')) {
    throw new Error('classifiers.json must map fixed category names to regular expressions')
  }
  const configured = { ...defaults, ...overrides }
  const compile = (keys) => keys.map((key) => [key, new RegExp(configured[key], 'iu')])
  return { review: compile(reviewKinds), preventable: compile(preventableThemes) }
}

const onDate = (date) => ({ at }) => typeof at === 'string' && localDate(at) === date

const countDay = ({ sessions, date, collectorRelease }) => {
  const onDay = onDate(date)
  const counts = {
    kind: 'day', date, collectorRelease, interactiveSessions: 0, eligibleSessions: 0,
    typedPrompts: 0, eligiblePrompts: 0, scheduledRuns: 0, excluded: { opening: 0, 'outside-sources': 0 },
  }
  for (const session of sessions) {
    const prompts = session.prompts.filter(onDay)
    if (session.kind === 'scheduled' && (prompts.length || session.events.some((event) => event.kind === 'user' && onDay(event)))) counts.scheduledRuns += 1
    if (childKinds.has(session.kind)) counts.typedPrompts += prompts.length
    if (session.kind !== 'interactive' || prompts.length === 0) continue
    counts.typedPrompts += prompts.length
    counts.interactiveSessions += 1
    if (session.eligible) {
      counts.eligibleSessions += 1
      counts.eligiblePrompts += prompts.filter(({ dropped }) => !dropped).length
    } else {
      counts.excluded[session.reason] += 1
    }
  }
  return counts
}

const reviewWithRepo = ({ row, repo }) => row.pr?.startsWith('#') && repo.startsWith('github.com/')
  ? { ...row, pr: `${repo.slice('github.com/'.length)}${row.pr}` } : row

const parentKinds = new Set(['interactive', 'agent-launched', 'scheduled'])

// The start of a date's catch-up window, never before `since`, so a session that delegated earlier
// still links a later send.
const windowStart = ({ date, since }) => {
  const oldest = dateBefore({ date, days: catchUpDays })
  return since && since > oldest ? since : oldest
}

// Every session active in each date's window, as of the end of that date: what was written later
// never changes the date. Each transcript is parsed, read for every date, and released before the
// next, because the window's transcripts together can exceed Node's default heap.
const sessionsByDate = ({ files, config, dates }) => {
  const byDate = new Map(dates.map((date) => [date, []]))
  for (const file of files) {
    const transcript = openTranscript(file)
    for (const date of dates) {
      const session = readSession({ transcript, sources: config.sources, date, activeSince: windowStart({ date, since: config.since }) })
      if (session) byDate.get(date).push(session)
    }
  }
  return byDate
}

const readDate = ({ sessions, config, classifiers, repos }) => {
  const sourceOf = (session) => {
    const [cwd] = session.cwds
    return cwd ? realSourceFor({ path: cwd, sources: config.sources }) : null
  }
  const sources = new Map(sessions.map((session) => [session, sourceOf(session)]))
  const parents = sessions.filter((session) => sources.get(session) && parentKinds.has(session.kind))
  const reviews = parents.flatMap((session) => {
    const rows = reviewRows({ session, classifiers })
    if (!rows.some(({ pr }) => pr?.startsWith('#'))) return rows
    const [cwd] = session.cwds
    if (!repos.has(cwd)) repos.set(cwd, originOf({ repoRoot: cwd }))
    return rows.map((row) => reviewWithRepo({ row, repo: repos.get(cwd) }))
  })
  return { sessions, reviews, sources, delegation: readDelegates(parents) }
}

const sessionFacts = ({ session, date, source }) => sessionRow({
  session, date, source: source.work ? 'work' : 'personal', id: undefined, repo: null, observations: [],
})

// A day ends at the next local midnight.
const dayEndMs = (date) => new Date(`${dateBefore({ date, days: -1 })}T00:00:00`).getTime()

// Escaped fixes as of the end of `date`, from the pull requests reviewed in the 12 weeks up to it.
// When gh fails, the date gets none and `status` says so.
const escapedFor = ({ reviewed, date, listMerged }) => {
  const since = dateBefore({ date, days: escapedWindowDays })
  const rows = reviewed.filter((entry) => entry.date >= since && entry.date <= date)
  const { status, weeks } = escapedBugs({ rows, since, asOf: dayEndMs(date), weekOf: (time) => isoWeek(localDate(time)), listMerged })
  return { status, rows: weeks.map(({ week, escapedFixes, reviewedPrs, pending }) => ({ kind: 'escaped-fixes', date, week, fixes: escapedFixes, reviewed: reviewedPrs, pending })) }
}

/**
 * Each date's body, from the transcripts changed since the oldest date's catch-up window, each
 * parsed once. A session has a row on each date it has rows on, with that date's facts only.
 * Escaped fixes read the reviewed-PR store and the pull requests this reading adds to it.
 */
export const measure = ({ root, db, key, config, dates, collectorRelease, listMerged }) => {
  const from = windowStart({ date: dates.toSorted()[0], since: config.since })
  const files = transcriptFiles({ minMtimeMs: new Date(`${from}T00:00:00`).getTime() })
  const byDate = sessionsByDate({ files, config, dates })
  const classifiers = readClassifiers(root)
  const repos = new Map()
  const readings = dates.map((date) => {
    const { sessions, reviews, sources, delegation } = readDate({ sessions: byDate.get(date), config, classifiers, repos })
    const facts = [
      ...sessions.filter((session) => sources.get(session) && session.facts.transcriptRows > 0)
        .map((session) => sessionFacts({ session, date, source: sources.get(session) })),
      ...reviews.filter((row) => row.date === date),
      ...delegateRows({ ...delegation, date, sourceOf: (session) => sources.get(session) }),
    ]
    const prs = [...new Set(facts.flatMap(({ kind, pr }) => (kind === 'review-round' && pr?.includes('/') ? [pr] : [])))]
    return { date, day: countDay({ sessions, date, collectorRelease }), facts, prs }
  })
  const reviewed = [
    ...db.prepare('SELECT date, pr FROM reviewed_prs').all(),
    ...readings.flatMap(({ date, prs }) => prs.map((pr) => ({ date, pr }))),
  ]
  return readings.map(({ date, day, facts, prs }) => {
    const escaped = escapedFor({ reviewed, date, listMerged })
    return { date, text: encodeDay({ key, day, facts: [...facts, ...escaped.rows] }), prs, escaped: escaped.status }
  })
}

// `unmeasured` when gh failed for any measured date.
const escapedStatus = (readings) => (readings.some(({ escaped }) => escaped !== 'measured') ? 'unmeasured' : 'measured')

// A day is due 30 minutes after it ends, so its reads stay clear of the day's last minutes.
const dueAfterMs = 30 * 60000

// The hourly run (`ifDue`) fills missing due days only, since a saved day is final. A named night
// measures its date again unless the date is migrated.
const daysDue = ({ db, date, since, ifDue, now }) => {
  const owner = db.prepare('SELECT owner FROM days WHERE date = ?')
  const cutoff = cutoffDate()
  const dates = Array.from({ length: ifDue ? catchUpDays + 1 : 1 }, (_, days) => dateBefore({ date, days }))
    .filter((day) => day >= cutoff && (!since || day >= since))
    .map((day) => ({ day, owner: owner.get(day)?.owner }))
  if (ifDue) return dates.filter((entry) => !entry.owner && dayEndMs(entry.day) + dueAfterMs <= now).map(({ day }) => day)
  return dates.filter((entry) => entry.owner !== 'migrated').map(({ day }) => day)
}

// The hourly run leaves a day gh could not measure unsaved, so a later run measures it again, until
// the day after it ends. Then it saves the day without escaped fixes, so a broken gh holds nothing back.
const retryEscaped = ({ readings, ifDue, now }) => new Set(ifDue
  ? readings.filter(({ date, escaped }) => escaped !== 'measured' && now < dayEndMs(dateBefore({ date, days: -1 }))).map(({ date }) => date)
  : [])

export const collectDays = ({ root, db, config, date, collectorRelease, ifDue, now = Date.now(), listMerged }) => {
  const dates = daysDue({ db, date, since: config.since, ifDue, now })
  const key = wireKey({ db, root, create: dates.length > 0 })
  pruneDays(db)
  if (config.since && date < config.since) return { status: 'before-since', date }
  if (!dates.length) return { status: 'current', date }
  const measured = measure({ root, db, key, config, dates, collectorRelease, listMerged })
  const retry = retryEscaped({ readings: measured, ifDue, now })
  // The hourly run only fills a missing day, so one that another run saved meanwhile stays as it
  // was. A named night replaces its native day.
  const save = db.prepare(`INSERT INTO days (date, owner, body) VALUES (?, 'native', ?)
    ON CONFLICT(date) DO ${ifDue ? 'NOTHING' : "UPDATE SET body = excluded.body WHERE days.owner = 'native'"}`)
  const missing = db.prepare('SELECT NOT EXISTS (SELECT 1 FROM days WHERE date = ?) AS missing')
  writeLedger({ db, action: () => {
    for (const { date: day, text, prs } of measured) {
      // A day left for a retry keeps the pull requests it resolved, in case its checkout goes away,
      // unless another run saved it meanwhile.
      const stored = retry.has(day) ? missing.get(day).missing : save.run(day, text).changes
      if (stored) storeReviewedPrs({ db, date: day, prs })
    }
  } })
  return { status: retry.size < measured.length ? 'collected' : 'retrying', date, escaped: escapedStatus(measured) }
}

/**
 * Collects each missing day, from the later of `since` and the retention cutoff to yesterday, from
 * the transcripts that still exist. Migrated and native days are left as they are.
 */
export const backfillDays = ({ root, db, config, collectorRelease }) => {
  const yesterday = dateBefore({ date: localDate(Date.now()), days: 1 })
  const from = config.since && config.since > cutoffDate() ? config.since : cutoffDate()
  const owned = new Set(db.prepare('SELECT date FROM days').all().map(({ date }) => date))
  const dates = from > yesterday ? [] : datesBetween({ from, to: yesterday }).filter((date) => !owned.has(date))
  if (!dates.length) return { status: 'current', collected: [] }
  const readings = measure({ root, db, key: wireKey({ db, root }), config, dates, collectorRelease })
  const save = db.prepare("INSERT INTO days (date, owner, body) VALUES (?, 'native', ?) ON CONFLICT(date) DO NOTHING")
  const collected = writeLedger({ db, action: () => readings.filter(({ date, text, prs }) => {
    if (!save.run(date, text).changes) return false
    storeReviewedPrs({ db, date, prs })
    return true
  }).map(({ date }) => date) })
  return { status: 'collected', collected, escaped: escapedStatus(readings) }
}
