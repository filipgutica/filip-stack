// Tool errors and token use by machine, within one host. It imports no code, so Node's tests can load it alone.
export const errorKinds = ['command', 'file', 'mcp', 'denied', 'other'] as const
type Errors = Record<typeof errorKinds[number], number>
/** Absent on a day from before the machine counted results. That is missing, not zero. */
type Reliability = { results: number; unknown: number; harmless: number; errors: Errors }
type Work = { turns: number; newTokens: number; reliability?: Reliability }
export type Host = 'claude' | 'codex'
/** One machine's sessions on one host and day, in total and by model. */
export type Efficiency = Work & { machine: string; date: string; host: Host; models: (Work & { model: string })[] }

/** The fewest results or turns that give a figure. Below 100 results, one error moves the rate by more than a point. */
export const minResults = 100
export const minTurns = 20
export const hostNames: Record<Host, string> = { claude: 'Claude', codex: 'Codex' }

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)
const resultsOf = (rows: Work[]) => sum(rows.map(({ reliability }) => reliability?.results ?? 0))

/**
 * One model on one host, or with a null model everything on that host. Hosts never mix. `comparable` and `active` are
 * the machines with enough results and enough turns.
 */
export type Choice = { id: string; host: Host; model: string | null; comparable: number; results: number; active: number; turns: number }
const unnamed = new Set(['several', 'unknown'])
/** Whether a choice is one model, so its machines ran the same one. */
export const isNamed = ({ model }: Choice) => model !== null && !unnamed.has(model)

const rowsOf = (entries: Efficiency[], { host, model }: Pick<Choice, 'host' | 'model'>) => entries.filter((entry) => entry.host === host)
  .flatMap((entry) => entry.models.filter((row) => model === null || row.model === model).map((row) => ({ machine: entry.machine, row })))

const choiceOf = (entries: Efficiency[], host: Host, model: string | null): Choice => {
  const rows = rowsOf(entries, { host, model })
  const machines = [...new Set(rows.map(({ machine }) => machine))].map((label) => rows.filter(({ machine }) => machine === label).map(({ row }) => row))
  const results = machines.map(resultsOf)
  const turns = machines.map((own) => sum(own.map((row) => row.turns)))
  return {
    id: model === null ? host : `${host}.${model}`, host, model,
    comparable: results.filter((count) => count >= minResults).length, results: sum(results),
    active: turns.filter((count) => count >= minTurns).length, turns: sum(turns),
  }
}

/** Reads each host with sessions on its own. */
const byHost = <T>(entries: Efficiency[], read: (host: Host, own: Efficiency[]) => T[]) => (Object.keys(hostNames) as Host[]).flatMap((host) => {
  const own = entries.filter((entry) => entry.host === host)
  return own.length ? read(host, own) : []
})

/** Each host's models by name, those that name no single model after them, then the whole host. */
export const choicesOf = (entries: Efficiency[]): Choice[] => byHost(entries, (host, own) => {
  const models = [...new Set(own.flatMap((entry) => entry.models.map(({ model }) => model)))]
    .sort((a, b) => Number(unnamed.has(a)) - Number(unnamed.has(b)) || a.localeCompare(b))
  return [...models, null].map((model) => choiceOf(entries, host, model))
})

// One machine with enough results has nothing to compare them with.
const pairs = ({ comparable }: Choice) => (comparable < 2 ? 0 : comparable)
/**
 * The model that the most machines have enough results with, because machines that ran different models do not compare.
 * Before two machines do, it is the one that the most machines have enough turns with.
 */
export const defaultChoice = (choices: Choice[]): Choice | undefined => choices.slice()
  .sort((a, b) => Number(isNamed(b)) - Number(isNamed(a)) || pairs(b) - pairs(a) || b.active - a.active || b.results - a.results || b.turns - a.turns)[0]

/** A figure with its sample size, or why there is none. */
export type Figure = { amount: number; of: number } | { amount: null; reason: string }
const none = (reason: string): Figure => ({ amount: null, reason })
const ratio = ({ part, of, scale = 1, min, unit }: { part: number; of: number; scale?: number; min: number; unit: string }): Figure =>
  of < min ? none(`Only ${of} ${unit}${of === 1 ? '' : 's'}`) : { amount: (scale * part) / of, of }

// A session of several models is not under any one of them.
const unused = ({ host, model }: Choice) => model === null ? `No ${hostNames[host]} sessions` : unnamed.has(model) ? 'No such sessions' : 'No sessions on this model alone'

export type MachineFigures = {
  label: string
  /** Errors per 100 tool results. */
  errors: Figure
  /** New tokens per tool result, on the days with counts only. Both token figures leave out rows with no token record. */
  perResult: Figure
  /** New tokens per turn, on every day, because turns need no tool results. */
  perTurn: Figure
  /** The machine has sessions for this choice, and some of them have counts. Without them a total of 0 is not a measured one. */
  ran: boolean
  counted: boolean
  results: number
  failed: number
  kinds: Errors
  harmless: number
  unknown: number
  turns: number
  newTokens: number
  countedTokens: number
  /** The days this machine ran any session, and how many of them have counts. */
  days: number
  countedDays: number
}

/** Every machine for one choice, in the order given. `reported` holds the machines with a report in the period. */
export const figuresOf = ({ entries, choice, machines, reported }: {
  entries: Efficiency[]; choice: Choice; machines: string[]; reported: string[]
}): MachineFigures[] => {
  const chosen = rowsOf(entries, choice)
  return machines.map((label) => {
    const own = entries.filter(({ machine }) => machine === label)
    const daysOf = (days: Efficiency[]) => new Set(days.map(({ date }) => date)).size
    const countedDays = daysOf(own.filter(({ reliability }) => reliability))
    const rows = chosen.filter(({ machine }) => machine === label).map(({ row }) => row)
    const counted = rows.filter(({ reliability }) => reliability)
    const counts = counted.flatMap(({ reliability }) => reliability ?? [])
    const kinds = Object.fromEntries(errorKinds.map((kind) => [kind, sum(counts.map(({ errors }) => errors[kind]))])) as Errors
    const [results, failed] = [resultsOf(counted), sum(Object.values(kinds))]
    const [turns, newTokens, countedTokens] = [sum(rows.map((row) => row.turns)), sum(rows.map((row) => row.newTokens)), sum(counted.map((row) => row.newTokens))]
    const uncounted = countedDays ? 'Not counted those days' : 'No counts yet'
    const absent = rows.length ? null : none(reported.includes(label) ? unused(choice) : 'No reports')
    const missing = absent ?? (counted.length ? null : none(uncounted))
    // A session without a token record is not one that used 0 tokens.
    const withTokens = rows.filter((row) => row.newTokens > 0)
    const tokensPer = (of: number, part: number, min: number, unit: string) => (part ? ratio({ part, of, min, unit }) : none('No tokens recorded'))
    return {
      label, errors: missing ?? ratio({ part: failed, of: results, scale: 100, min: minResults, unit: 'result' }),
      perResult: missing ?? tokensPer(resultsOf(withTokens), countedTokens, minResults, 'result'),
      perTurn: absent ?? tokensPer(sum(withTokens.map((row) => row.turns)), newTokens, minTurns, 'turn'),
      ran: rows.length > 0, counted: counted.length > 0, results, failed, kinds, harmless: sum(counts.map(({ harmless }) => harmless)), unknown: sum(counts.map(({ unknown }) => unknown)),
      turns, newTokens, countedTokens, days: daysOf(own), countedDays,
    }
  })
}

/** Shares of the tool results on one host, in percent, over every machine and model with counts. */
export type Vitals = {
  host: Host
  /** Results that say how they ended. */
  known: Figure
  /** Results with no recorded error. Harmless and unknown ones are in it. */
  clean: Figure
  /** The machine days with sessions, and how many of them have counts. */
  days: number
  countedDays: number
}

/** Each host with sessions, apart, because the two record results differently. */
export const vitalsOf = (entries: Efficiency[]): Vitals[] => byHost(entries, (host, own) => {
  const counts = own.flatMap(({ reliability }) => reliability ?? [])
  const results = resultsOf(own)
  const without = (part: number) => (counts.length ? ratio({ part: results - part, of: results, scale: 100, min: minResults, unit: 'result' }) : none('No counts yet'))
  return [{
    host, known: without(sum(counts.map(({ unknown }) => unknown))), clean: without(sum(counts.flatMap(({ errors }) => Object.values(errors)))),
    days: own.length, countedDays: counts.length,
  }]
})
