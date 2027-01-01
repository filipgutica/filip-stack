// Tool errors and token use by machine, within one host. It imports no code, so Node's tests can load it alone.
export const errorKinds = ['command', 'file', 'mcp', 'denied', 'other'] as const
type Errors = Record<typeof errorKinds[number], number>
/** What a machine's setup lacked when a command or file call failed. */
export const causeKinds = ['shell', 'program', 'permission', 'readonly', 'access', 'browser', 'storage', 'memory'] as const
export type SetupCause = typeof causeKinds[number]
type Causes = Record<SetupCause, number>
/** Absent on a day from before the machine counted results. That is missing, not zero. */
type Reliability = { results: number; unknown: number; harmless: number; errors: Errors }
/** `setup` came later than `reliability`, so it has its own results. */
type Work = { turns: number; newTokens: number; reliability?: Reliability; setup?: { results: number; causes: Causes } }
export type Host = 'claude' | 'codex'
/** One machine's sessions on one host and day, in total and by model. */
export type Efficiency = Work & { machine: string; date: string; host: Host; models: (Work & { model: string })[] }

/** The fewest results or turns that give a figure. Below 100 results, one error moves the rate by more than a point. */
export const minResults = 100
export const minTurns = 20
/** Setup errors are rare, and a summary names machines, so both need more results than a figure does. */
export const minSetupResults = 1000
export const hostNames: Record<Host, string> = { claude: 'Claude', codex: 'Codex' }

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)
const resultsOf = (rows: Work[]) => sum(rows.map(({ reliability }) => reliability?.results ?? 0))

/**
 * One model on one host, or with a null model everything on that host. Hosts never mix. `comparable` and `active` are
 * the machines with enough results and enough turns.
 */
export type Choice = { id: string; host: Host; model: string | null; comparable: number; active: number; newTokens: number }
const unnamed = new Set(['several', 'unknown'])
// Whether a choice is one model, so its machines ran the same one.
const isNamed = ({ model }: Choice) => model !== null && !unnamed.has(model)

const rowsOf = (entries: Efficiency[], { host, model }: Pick<Choice, 'host' | 'model'>) => entries.filter((entry) => entry.host === host)
  .flatMap((entry) => entry.models.filter((row) => model === null || row.model === model).map((row) => ({ machine: entry.machine, row })))

const choiceOf = (entries: Efficiency[], host: Host, model: string | null): Choice => {
  const rows = rowsOf(entries, { host, model })
  const machines = [...new Set(rows.map(({ machine }) => machine))].map((label) => rows.filter(({ machine }) => machine === label).map(({ row }) => row))
  const results = machines.map(resultsOf)
  const turns = machines.map((own) => sum(own.map((row) => row.turns)))
  return {
    id: model === null ? host : `${host}.${model}`, host, model,
    comparable: results.filter((count) => count >= minResults).length,
    active: turns.filter((count) => count >= minTurns).length, newTokens: sum(rows.map(({ row }) => row.newTokens)),
  }
}

/** Everything on each host, then its models by new tokens, then the sessions that name no single model. */
export const choicesOf = (entries: Efficiency[]): Choice[] => (Object.keys(hostNames) as Host[]).flatMap((host) => {
  const own = entries.filter((entry) => entry.host === host)
  if (!own.length) return []
  const models = [...new Set(own.flatMap((entry) => entry.models.map(({ model }) => model)))].map((model) => choiceOf(entries, host, model))
    .sort((a, b) => Number(isNamed(b)) - Number(isNamed(a)) || b.newTokens - a.newTokens || a.id.localeCompare(b.id))
  return [choiceOf(entries, host, null), ...models]
})

// Codex starts this one by itself to check its own requests, so nobody chose it. Its counts look like any sub-agent's, so
// only its name tells it apart.
const automaticReviewer = 'codex-auto-review'
// One machine has nothing to compare with.
const isShared = ({ comparable, active }: Choice) => comparable >= 2 || active >= 2
/**
 * The model with the most new tokens of those that two machines used enough to compare, because machines that ran
 * different models do not compare. Without one it is the model with the most new tokens.
 */
export const defaultChoice = (choices: Choice[]): Choice | undefined => [isNamed, isShared, ({ model }: Choice) => model !== automaticReviewer]
  .reduce((left, fits) => (left.some(fits) ? left.filter(fits) : left), choices)
  .reduce<Choice | undefined>((most, choice) => (most && most.newTokens >= choice.newTokens ? most : choice), undefined)

/**
 * Why no machine has counts of tool results for a choice: none has any in the period, or only for other choices. Null
 * when a machine has some, because each machine then has its own reason.
 */
export const uncountedOf = (entries: Efficiency[], choice: Choice): 'period' | 'choice' | null => {
  if (rowsOf(entries, choice).some(({ row }) => row.reliability)) return null
  return entries.some(({ reliability }) => reliability) ? 'choice' : 'period'
}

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
  /** Setup errors per 1,000 tool results, from the sessions that looked for a cause. */
  setup: Figure
  /** Some of the machine's sessions looked for a cause. Without them its causes are unknown, not zero. */
  searched: boolean
  causes: Causes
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
    const searched = rows.flatMap((row) => row.setup ?? [])
    const causes = Object.fromEntries(causeKinds.map((cause) => [cause, sum(searched.map((own) => own.causes[cause]))])) as Causes
    const uncounted = countedDays ? 'Not counted those days' : 'No counts yet'
    const absent = rows.length ? null : none(reported.includes(label) ? unused(choice) : 'No reports')
    const missing = absent ?? (counted.length ? null : none(uncounted))
    // A session without a token record is not one that used 0 tokens.
    const withTokens = rows.filter((row) => row.newTokens > 0)
    const tokensPer = (of: number, part: number, min: number, unit: string) => (part ? ratio({ part, of, min, unit }) : none('No tokens recorded'))
    return {
      label, errors: missing ?? ratio({ part: failed, of: results, scale: 100, min: minResults, unit: 'result' }),
      setup: missing ?? (searched.length ? ratio({ part: sum(Object.values(causes)), of: sum(searched.map((own) => own.results)), scale: 1000, min: minSetupResults, unit: 'result' }) : none('No causes yet')),
      searched: searched.length > 0, causes,
      perResult: missing ?? tokensPer(resultsOf(withTokens), countedTokens, minResults, 'result'),
      perTurn: absent ?? tokensPer(sum(withTokens.map((row) => row.turns)), newTokens, minTurns, 'turn'),
      ran: rows.length > 0, counted: counted.length > 0, results, failed, kinds, harmless: sum(counts.map(({ harmless }) => harmless)), unknown: sum(counts.map(({ unknown }) => unknown)),
      turns, newTokens, countedTokens, days: daysOf(own), countedDays,
    }
  })
}

/** The machines with the lowest and highest rate, or null when fewer than two have enough results. */
export type Spread = { low: MachineFigures; high: MachineFigures; clear: boolean } | null
/**
 * `clear` means the gap is more than three standard errors, so chance alone rarely makes it. Two would be too few,
 * because these are the two machines furthest apart. It does not say why they differ. One is added to each count, because a count of zero would otherwise claim to be exact.
 */
export const spreadOf = (figures: MachineFigures[], read: (machine: MachineFigures) => Figure, scale: number): Spread => {
  const rated = figures.flatMap((machine) => {
    const { amount, ...rest } = read(machine)
    return amount === null || !('of' in rest) || rest.of < minSetupResults ? [] : [{ machine, rate: amount / scale, variance: ((amount / scale) * rest.of + 1) / rest.of ** 2 }]
  }).sort((a, b) => a.rate - b.rate)
  if (rated.length < 2) return null
  const [low, high] = [rated[0], rated[rated.length - 1]]
  return { low: low.machine, high: high.machine, clear: high.rate - low.rate > 3 * Math.sqrt(low.variance + high.variance) }
}
