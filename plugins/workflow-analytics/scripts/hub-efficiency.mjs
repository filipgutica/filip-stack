// What each machine's sessions did on a day and how their tool calls ended, by host and model. Claude
// and Codex record results in different units, so no entry mixes them.
import { errorKinds } from './dream-tool-outcomes.mjs'
import { setupCauses } from './setup-errors.mjs'

const sum = (values) => values.reduce((total, value) => total + value, 0)
const total = (rows, field) => sum(rows.map((row) => row[field]))

// A session is counted whole, under one model, so its errors, turns, and minutes share a basis.
const modelOf = ({ models }) => (models.length > 1 ? 'several' : models[0]?.model ?? 'unknown')

// Absent when no session on the day came from a collector that counts results.
const reliability = (sessions) => {
  const measured = sessions.flatMap((session) => session.reliability ?? [])
  if (!measured.length) return {}
  return { reliability: {
    ...Object.fromEntries(['results', 'unknown', 'harmless', 'turnErrors', 'abortedTurns'].map((field) => [field, total(measured, field)])),
    errors: Object.fromEntries(errorKinds.map((kind) => [kind, total(measured.map(({ errors }) => errors), kind)])),
  } }
}

// Setup causes came later than the other counts, so they have their own results to divide by.
const setup = (sessions) => {
  const measured = sessions.flatMap(({ reliability: own }) => (own?.causes ? [own] : []))
  if (!measured.length) return {}
  return { setup: { results: total(measured, 'results'), causes: Object.fromEntries(setupCauses.map((cause) => [cause, total(measured.map(({ causes }) => causes), cause)])) } }
}

const counts = (sessions) => ({
  sessions: sessions.length,
  typedPrompts: total(sessions, 'typedPrompts'),
  turns: total(sessions, 'turns'),
  tools: sum(sessions.flatMap(({ tools }) => Object.values(tools))),
  wallMinutes: total(sessions, 'wallMinutes'),
  // Cache reads re-read context the model already has.
  newTokens: sum(sessions.flatMap(({ models }) => models).map(({ input, output, cacheWrite }) => input + output + cacheWrite)),
  ...reliability(sessions),
  ...setup(sessions),
})

/** One entry for each machine, day and host that has sessions, from ledger rows that carry their machine. */
export const machineEfficiency = (rows) => [...Map.groupBy(rows.filter(({ kind }) => kind === 'session'), ({ machine, date, host }) => `${date} ${machine} ${host}`).values()]
  .map((sessions) => ({
    machine: sessions[0].machine, date: sessions[0].date, host: sessions[0].host, ...counts(sessions),
    models: [...Map.groupBy(sessions, modelOf)].sort(([a], [b]) => a.localeCompare(b)).map(([model, group]) => ({ host: sessions[0].host, model, ...counts(group) })),
  }))
