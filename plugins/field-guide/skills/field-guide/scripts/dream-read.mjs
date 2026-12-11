// The reader half of the nightly job: it reads the transcripts changed in the catch-up window, each
// as of the end of the night's date, and returns one reading, a plain JSON value that the scoring
// half (dream-night.mjs) takes as its only transcript input. It writes nothing. Rows written after
// the date never change the reading, so a measured date stays as measured. Review rounds,
// delegates, and session facts are workflow-analytics' to read; this reading holds prompts only.
import { resolvePaths } from './field-guide.mjs'
import { childKinds, openTranscript, readSession, transcriptFiles } from './dream-reader.mjs'
import { sha256Hex } from './dream-text.mjs'
import { dateBefore, dateStartMs, localDate } from './dream-state.mjs'

/** The reading's shape version. The scoring half refuses any other. */
export const readingVersion = 1

/** Days before the activity date whose transcripts a night still reads, and whose nights it catches up. */
export const catchUpDays = 3

const onDate = ({ at, date }) => typeof at === 'string' && localDate(at) === date

// A transcript that cannot be read is left out of every count; the next night reads it again. A
// readable one gives the session as of the date's end, or null when it had no row by then in the
// date's window (`activeSince` to the date's end).
const readTranscript = ({ config, date, activeSince }) => (file) => {
  try {
    return readSession({ transcript: openTranscript(file), sources: config.sources, date, activeSince })
  } catch {
    return null
  }
}

// Transcripts active in the catch-up window before the date, and never before `since`. Every count
// filters its events by date.
const readSessions = ({ date, config }) => {
  const oldest = dateBefore({ date, days: catchUpDays })
  const from = config.since && config.since > oldest ? config.since : oldest
  return transcriptFiles({ minMtimeMs: dateStartMs(from) }).map(readTranscript({ config, date, activeSince: from })).filter(Boolean)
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

/**
 * Reads one night's transcripts, as of the end of its date, into a reading: the date's counts and
 * eligible prompts. Nothing is read before `since`.
 */
export const readNight = ({ config, date, night }) => {
  const sessions = config.since && date < config.since ? [] : readSessions({ date, config })
  return { readingVersion, date, night, day: dayCounts({ sessions, date }) }
}
