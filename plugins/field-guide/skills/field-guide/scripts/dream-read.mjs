// The reader half of the nightly job: it reads the transcripts changed in the catch-up window and
// returns one reading, a plain JSON value that the scoring half (dream-night.mjs) takes as its only
// transcript input. It writes nothing. Filters on what the scoring half owns, such as the ledger
// and the measured dates, stay there, so the reading holds every candidate row of its window.
import { originOf, resolvePaths } from './field-guide.mjs'
import { childKinds, readSession, realSourceFor, shareOf, transcriptFiles, transcriptSessionHashes } from './dream-reader.mjs'
import { sha256Hex } from './dream-text.mjs'
import { dateBefore, dateStartMs, localDate } from './dream-state.mjs'
import { reviewRows } from './dream-reviews.mjs'
import { delegateRows, readDelegates } from './dream-delegates.mjs'
import { sessionRow } from './dream-sessions.mjs'

/** The reading's shape version. The scoring half refuses any other. */
export const readingVersion = 1

/** Days before the activity date whose delegate rows a night may still add. */
export const catchUpDays = 3

const onDate = ({ at, date }) => typeof at === 'string' && localDate(at) === date

// The sessions a transcript that cannot be read may be a copy of, or null when even its session
// IDs cannot be read, so it may be a copy of any session.
const unreadableCopyOf = (file) => {
  try {
    return transcriptSessionHashes(file)
  } catch {
    return null
  }
}

// A transcript that cannot be read is left out of every count; the next night reads it again. It
// still restricts the sessions it may be a copy of (see sessionShares).
const readTranscript = (config) => (file) => {
  try {
    return { session: readSession({ ...file, sources: config.sources }) }
  } catch {
    return { copyOf: unreadableCopyOf(file) }
  }
}

// Transcripts changed since the oldest date whose delegate rows a night may still add (see
// windowDelegateRows), and never before `since`. Every count filters its events by date.
const readSessions = ({ date, config }) => {
  const oldest = dateBefore({ date, days: catchUpDays })
  const from = config.since && config.since > oldest ? config.since : oldest
  const read = transcriptFiles({ minMtimeMs: dateStartMs(from) }).map(readTranscript(config))
  return { sessions: read.flatMap(({ session }) => (session ? [session] : [])), unreadableCopies: read.filter(({ session }) => !session).map(({ copyOf }) => copyOf) }
}

// State names a source by a hash of its root, so no file the job writes holds a local path.
export const sourceKey = (source) => sha256Hex(source.root).slice(0, 16)

// Every field from every source loses every source's deny terms, since a personal session or a
// record may name what a work session taught.
export const allDenyTerms = (config) => [...new Set(config.sources.flatMap(({ denyTerms }) => denyTerms))]

const sourceKind = (source) => (source?.work ? 'work' : 'personal')

const identityOf = (cwd) => {
  try {
    return resolvePaths({ repoRoot: cwd }).identity
  } catch {
    return null
  }
}

/**
 * The date's counts that need no model, and its eligible prompts. Session counts and eligible
 * prompts cover interactive main threads; user prompts also count what the user typed in T3 child
 * threads. Each prompt carries what the batches need: its text, its session's host and hash, its
 * source, and the repository identity of the session's first directory.
 */
const dayCounts = ({ sessions, date }) => {
  const withPrompts = sessions.filter((session) => session.prompts.some(({ at }) => onDate({ at, date })))
  const daySessions = withPrompts.filter((session) => session.kind === 'interactive')
  const excluded = {}
  for (const session of daySessions.filter(({ eligible }) => !eligible)) excluded[session.reason] = (excluded[session.reason] ?? 0) + 1
  const prompts = daySessions.filter(({ eligible }) => eligible).flatMap((session) => {
    const identity = identityOf(session.cwds[0])
    return session.prompts
      .filter(({ at, dropped }) => onDate({ at, date }) && !dropped)
      .map(({ eventId, at, text, before }) => ({
        eventId, at, text, before, host: session.host, session: session.hash, source: sourceKind(session.source), sourceKey: sourceKey(session.source), identity,
      }))
  })
  return {
    sessions: daySessions.map(({ host, hash, eligible, reason, source }) => ({ host, hash, eligible, reason, source: source ? { work: source.work } : null })),
    prompts,
    scheduledRuns: sessions.filter((session) => session.kind === 'scheduled' && session.prompts.concat(session.events.filter(({ kind }) => kind === 'user')).some(({ at }) => onDate({ at, date }))).length,
    typedPrompts: withPrompts.filter(({ kind }) => kind === 'interactive' || childKinds.has(kind))
      .reduce((sum, session) => sum + session.prompts.filter(({ at }) => onDate({ at, date })).length, 0),
    excluded,
    exclusions: daySessions.filter(({ eligible }) => !eligible).map(({ hash, host, reason }) => ({ session: hash, host, reason })),
  }
}

const sourceOfSession = ({ session, config }) => realSourceFor({ path: session.cwds[0], sources: config.sources })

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

const dateReviewRows = ({ parents, date, night }) => parents
  .flatMap((session) => reviewRows({ session, night }).map((row) => ({ ...row, pr: qualifiedPr({ pr: row.pr, session }) })))
  .filter((row) => row.date === date)

// The delegate rows of the date and of each earlier date in the catch-up window, such as a
// delegate whose launch result came after midnight, in date order from the newest. No date before
// `since` gets rows. The scoring half keeps an earlier date's rows only when it measured that date.
const windowDelegateRows = ({ parents, date, night, config }) => {
  const delegation = readDelegates(parents)
  return Array.from({ length: catchUpDays + 1 }, (_, days) => dateBefore({ date, days }))
    .filter((day) => !(config.since && day < config.since))
    .flatMap((day) => delegateRows({ ...delegation, date: day, night, sourceOf: (session) => sourceOfSession({ session, config }) }))
}

// Whole sessions belong to the date they started: a row for each session in a source that started
// on or before the date, and not before `since`. The scoring half keeps an earlier date's rows only
// when it measured that date, so rereading a live transcript can update it.
const sessionRows = ({ sessions, config, date, observations }) => {
  const repos = new Map()
  return sessions.flatMap((session) => {
    if (!Number.isFinite(session.facts.started) || !session.cwds[0]) return []
    const day = localDate(session.facts.started)
    if (day > date || (config.since && day < config.since)) return []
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

const unreadable = { strict: ['unreadable-call'], relaxed: ['unreadable-call'] }

// A session the share rules cannot read stays restricted, and the night still runs.
const shareOrRestricted = ({ session, config, keyFile }) => {
  try {
    return shareOf({ session, sources: config.sources, keyFile })
  } catch {
    return unreadable
  }
}

// Each session's share verdict by its hash: the reasons the share rules would not let it share
// text under the strict and the relaxed shell rule (see shareOf). Transcripts that copy one session, such as a resumed one
// in another folder, share one verdict that holds every copy's reasons. A copy that cannot be read
// adds `unreadable-call` to each session it may be a copy of, and to every session when its
// session IDs cannot be read either. Only the wire serializer reads it.
const sessionShares = ({ sessions, unreadableCopies, config, keyFile }) => {
  const shares = {}
  const add = (hash, share) => {
    const seen = shares[hash] ?? { strict: [], relaxed: [] }
    shares[hash] = {
      strict: [...new Set([...seen.strict, ...share.strict])].sort(),
      relaxed: [...new Set([...seen.relaxed, ...share.relaxed])].sort(),
    }
  }
  for (const session of sessions) add(session.hash, shareOrRestricted({ session, config, keyFile }))
  for (const hashes of unreadableCopies) for (const hash of hashes ?? Object.keys(shares)) add(hash, unreadable)
  return shares
}

/**
 * Reads one night's transcripts into a reading: the date's counts and eligible prompts, its review
 * rounds, the delegate rows of the catch-up window, the session rows up to the date, and each
 * session's share verdict. Nothing is read before `since`. `observations` are the
 * applied-guidance observations that date each session row; `keyFile` is the wire key, which no
 * session that shares text may touch.
 */
export const readNight = ({ config, date, night, observations, keyFile }) => {
  const { sessions, unreadableCopies } = config.since && date < config.since ? { sessions: [], unreadableCopies: [] } : readSessions({ date, config })
  const parents = parentSessions({ sessions, config })
  return {
    readingVersion,
    date,
    night,
    day: dayCounts({ sessions, date }),
    reviews: dateReviewRows({ parents, date, night }),
    delegates: windowDelegateRows({ parents, date, night, config }),
    sessions: sessionRows({ sessions, config, date, observations }),
    shares: sessionShares({ sessions, unreadableCopies, config, keyFile }),
  }
}
