// The reader half of the nightly job: it reads the transcripts changed in the catch-up window, each
// as of the end of the night's date, and returns one reading, a plain JSON value that the scoring
// half (dream-night.mjs) takes as its only transcript input. It writes nothing. Rows written after
// the date never change the reading, so a measured date stays as measured.
import { originOf, resolvePaths } from './field-guide.mjs'
import { childKinds, openTranscript, readSession, realSourceFor, shareOf, transcriptFiles, transcriptSessionHashes } from './dream-reader.mjs'
import { sha256Hex } from './dream-text.mjs'
import { dateBefore, dateStartMs, localDate } from './dream-state.mjs'
import { reviewRows } from './dream-reviews.mjs'
import { delegateRows, readDelegates } from './dream-delegates.mjs'
import { sessionRow } from './dream-sessions.mjs'

/** The reading's shape version. The scoring half refuses any other. */
export const readingVersion = 1

/** Days before the activity date whose transcripts a night still reads, and whose nights it catches up. */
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
// still restricts the sessions it may be a copy of (see sessionShares). A readable one gives the
// session as of the date's end, or null when it had no row by then in the date's window
// (`activeSince` to the date's end), and the whole session, which
// only the share rules read.
const readTranscript = ({ config, date, activeSince }) => (file) => {
  try {
    const transcript = openTranscript(file)
    return { session: readSession({ transcript, sources: config.sources, date, activeSince }), whole: readSession({ transcript, sources: config.sources }) }
  } catch {
    return { copyOf: unreadableCopyOf(file) }
  }
}

// Transcripts active in the catch-up window before the date, and never before `since`, so a
// session that delegated earlier still links a later send. Every count filters its events by date.
const readSessions = ({ date, config }) => {
  const oldest = dateBefore({ date, days: catchUpDays })
  const from = config.since && config.since > oldest ? config.since : oldest
  const read = transcriptFiles({ minMtimeMs: dateStartMs(from) }).map(readTranscript({ config, date, activeSince: from }))
  const readable = read.filter(({ whole }) => whole)
  return {
    sessions: readable.flatMap(({ session }) => (session ? [session] : [])),
    wholes: readable.map(({ whole }) => whole),
    unreadableCopies: read.filter(({ whole }) => !whole).map(({ copyOf }) => copyOf),
  }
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

// The delegate rows of the date, as its transcripts stood at its end.
const dateDelegateRows = ({ parents, date, night, config }) => delegateRows({
  ...readDelegates(parents), date, night, sourceOf: (session) => sourceOfSession({ session, config }),
})

// A row for each session in a source with rows on the date, holding that date's facts only. Its ID
// names the session and the date, so a session over midnight has one row per date.
const sessionRows = ({ sessions, config, date, observations }) => {
  const repos = new Map()
  return sessions.flatMap((session) => {
    if (session.facts.transcriptRows === 0 || !session.cwds[0]) return []
    const source = sourceOfSession({ session, config })
    if (!source) return []
    const [cwd] = session.cwds
    if (!repos.has(cwd)) {
      const identity = identityOf(cwd)
      repos.set(cwd, identity === null ? null : sha256Hex(identity))
    }
    const id = `session:${sha256Hex(`${session.host}\0${session.id}\0${date}`)}`
    return [sessionRow({ session, date, id, source: sourceKind(source), repo: repos.get(cwd), observations })]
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
 * Reads one night's transcripts, as of the end of its date, into a reading: the date's counts and
 * eligible prompts, its review rounds, delegate rows, and session rows, and each session's share
 * verdict. Nothing is read before `since`. `observations` are the
 * applied-guidance observations that date each session row; `keyFile` is the wire key, which no
 * session that shares text may touch.
 */
export const readNight = ({ config, date, night, observations, keyFile }) => {
  const { sessions, wholes, unreadableCopies } = config.since && date < config.since ? { sessions: [], wholes: [], unreadableCopies: [] } : readSessions({ date, config })
  const parents = parentSessions({ sessions, config })
  return {
    readingVersion,
    date,
    night,
    day: dayCounts({ sessions, date }),
    reviews: dateReviewRows({ parents, date, night }),
    delegates: dateDelegateRows({ parents, date, night, config }),
    sessions: sessionRows({ sessions, config, date, observations }),
    shares: sessionShares({ sessions: wholes, unreadableCopies, config, keyFile }),
  }
}
