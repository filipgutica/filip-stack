import { compact, machineName, quantity, showDate, whole } from './page-parts'
import type { Names, Period } from './page-parts'

const reasons = { evals: 'Evals', reviews: 'Review passes', access: 'Access', delivery: 'Delivery', other: 'Other' }
const decisions = { accepted: 'Allowed', declined: 'Declined' }
type Counts = Record<keyof typeof reasons | keyof typeof decisions, number>
const topics = Object.keys(reasons) as (keyof typeof reasons)[]
const columns = [...topics, 'accepted', 'declined'] as const

export type Day = {
  t3?: Counts | null
  t3Windows?: Counts | null
  machine: string
  date: string
  handoffs?: { sessions: number; prompts: number; onePrompt: number }
  newTokens?: number
  models?: { model: string; newTokens: number }[]
  cacheRead?: number
  subAgentTokens?: number
  workDelegates?: number
  reviewDelegates?: number
  firstTime?: number
  preventable?: number
  scoredPrompts?: number
  corrections?: number
  fieldGuidePrompts?: number
}
export type Machine = { label: string; pushedAt: string; collectorRelease: string; firstDay: string | null; lastDay: string | null }
type Range = {
  collection: { date: string; missing: string[] }[]
  days: Day[]
  fieldGuide: Day[]
  reviews: { prRounds: number; prs: number }
}
export type OverviewData = Range & {
  period: Period
  names: Names
  machines: Machine[]
  /** The period before, of the same length. `null` when the hub does not keep it. */
  previous: (Range & { start: string; end: string }) | null
}

const minScored = 10
// The target correction themes were frozen on this date from the corrections seen before it, so
// earlier days score those themes high and serve only as the baseline.
const themesFrozen = '2026-12-02'
const frozenDay = `${showDate(themesFrozen)}, ${themesFrozen.slice(0, 4)}`

const percent = (part: number, all: number) => (all ? (100 * part) / all : null)
const total = (days: Day[], field: keyof Day) => days.reduce((sum, day) => sum + Number(day[field] ?? 0), 0)
const oneDecimal = (value: number) => value.toFixed(1)
const wholePercent = (value: number) => `${Math.round(value)}%`

type Value = number | null
export type View = {
  id: string
  label: string
  title: string
  unit: string
  kind: 'line' | 'bar'
  series: string[]
  /** One value for each series, by day. `null` is a gap; 0 is a measured zero. */
  points: { date: string; label: string; values: Value[] }[]
  format: (value: number) => string
  note?: string
  /** The figure the machine list compares, over the rows it is given. */
  measure: (rows: Day[]) => Value
  /** What that figure counts, when it is not the chart's unit. */
  measured?: string
  /** The chart's parts over the whole period, when there can be more than it draws. */
  breakdown?: { label: string; items: { label: string; amount: number }[] }
}
export type Evidence = { title: string; columns: string[]; rows: (string | number)[][]; note?: string }
export type Metric = {
  id: MetricId
  label: string
  value: string
  unit?: string
  /** Its move since the period before, when both are complete and it moved. */
  change: Shift | null
  context: string
  summary: string
  views: View[]
  facts: { label: string; value: string }[]
  how: string
  link?: { href: string; label: string }
  evidence: Evidence
  /** The headline's own daily shape, or null when the hub sends no daily count for it. */
  spark: Value[] | null
  /** The headline is a count, so its days are bars. */
  counted?: boolean
}
/** The rows of every machine, or of one. `partial` holds the days that lack an expected machine. */
export type Scope = { data: OverviewData; machine: string | null; rows: Day[]; partial: Set<string>; dates: string[] }

export const scopeOf = (data: OverviewData, machine: string | null): Scope => ({
  data, machine,
  rows: machine === null ? data.days : data.days.filter((day) => day.machine === machine),
  partial: new Set(machine === null ? data.collection.filter(({ missing }) => missing.length).map(({ date }) => date) : []),
  dates: data.collection.map(({ date }) => date),
})

const isCore = (day: Day) => day.newTokens !== undefined

type MetricId = 'corrections' | 'handoffs' | 'follow-ups' | 'reviews' | 'requests' | 'tokens'
/** The sources a day's row has for a metric, and whether each one was read. */
const readingsOf = (id: MetricId, { t3, t3Windows, ...day }: Day): [source: string, read: boolean][] => {
  if (id === 'requests') return [...(t3 === undefined ? [] : [['t3', t3 !== null] as [string, boolean]]), ...(t3Windows === undefined ? [] : [['windows', t3Windows !== null] as [string, boolean]])]
  if (id === 'handoffs' && !day.handoffs) return []
  return id === 'corrections' || isCore(day) ? [['', true]] : []
}
/**
 * The days of this period and the one before that have every expected reading, so their figures can be compared. A
 * machine or source that joined later is missing before it did. A machine that sent nothing in either period is missing
 * throughout, because its silence would hide a change. One that first reports after this period is not expected.
 */
const completeDays = ({ data, machine }: Scope, id: MetricId): { days: Set<string>; all: boolean } => {
  const ranges = [data.previous, data].filter((range) => range !== null)
  const rows = ranges.flatMap((range) => range[id === 'corrections' ? 'fieldGuide' : 'days']).filter((day) => machine === null || day.machine === machine)
  const readings = rows.flatMap((day) => readingsOf(id, day).map(([source, read]) => ({ date: day.date, key: `${day.machine} ${source}`, read })))
  const reporting = new Set(rows.filter(isCore).map((day) => day.machine))
  const silent = id === 'corrections' || machine !== null ? [] : data.machines.filter(({ label, firstDay }) => firstDay && firstDay <= data.period.end && !reporting.has(label)).map(({ label }) => label)
  const expected = [...new Set([...readings.map(({ key }) => key), ...silent])]
  const read = new Set(readings.flatMap(({ date, key, read: sent }) => (sent ? `${date} ${key}` : [])))
  const dates = ranges.flatMap(({ collection }) => collection.map(({ date }) => date))
  const days = new Set(dates.filter((date) => expected.length > 0 && expected.every((key) => read.has(`${date} ${key}`))))
  return { days, all: days.size === dates.length }
}

/** How a headline moved since the period before. */
export type Shift = { text: string; direction: 'up' | 'down'; tone: 'good' | 'bad' | 'neutral' }
/** The direction that is an improvement, for the metrics that have one. More tokens or more questions is neither. */
const better: Partial<Record<MetricId, Shift['direction']>> = { corrections: 'down', 'follow-ups': 'up', reviews: 'down' }

/** The headline of the period before, or why there is none. */
type Before = { value: string; change: Shift | null } | { reason: string }
const before = (scope: Scope, { id, now, headline, format, digits, unit = '' }: {
  id: MetricId
  now: Value
  headline: (range: Range, rows: Day[]) => Value
  format: (value: number) => string
  /** The decimals a rate prints with. Its change is between the two printed figures, so a reader can check it. */
  digits?: number
  /** Follows the change, such as the points between two percentages. */
  unit?: string
}): Before => {
  const { data, machine } = scope
  const { previous } = data
  if (!previous) return { reason: 'not kept' }
  if (id === 'corrections' && previous.start < themesFrozen && data.period.end >= themesFrozen) return { reason: 'not compared, it includes the baseline' }
  if (!completeDays(scope, id).all) return { reason: 'not compared, reports are missing' }
  const value = headline(previous, previous[id === 'corrections' ? 'fieldGuide' : 'days'].filter((day) => readingsOf(id, day).length > 0 && (machine === null || day.machine === machine)))
  if (value === null || now === null) return { reason: 'no count' }
  const [then, current] = digits === undefined ? [value, now] : [Number(value.toFixed(digits)), Number(now.toFixed(digits))]
  const gap = Math.abs(current - then)
  if (gap === 0) return { value: format(value), change: null }
  const direction = current > then ? 'up' : 'down'
  const tone = better[id] ? (better[id] === direction ? 'good' : 'bad') : 'neutral'
  return { value: format(value), change: { text: `${digits === undefined ? format(gap) : gap.toFixed(digits)}${unit}`, direction, tone } }
}
const beforeFact = ({ data: { period } }: Scope, found: Before) => ({ label: `Previous ${period.size} days`, value: 'value' in found ? found.value : found.reason[0].toUpperCase() + found.reason.slice(1) })
// The panel repeats what a card's context says, so a comparison takes its place.
const withBefore = ({ data: { period } }: Scope, context: string, found: Before) => 'value' in found
  ? { change: found.change, context: `${found.change ? '' : 'No change '}vs prior ${period.size} days` } : { change: null, context }
const daily = (dates: string[], rows: Day[], read: (rows: Day[], date: string) => Value[] | null, series = 1) => {
  return dates.map((date) => {
    const found = rows.filter((day) => day.date === date)
    return { date, label: showDate(date), values: (found.length ? read(found, date) : null) ?? Array<Value>(series).fill(null) }
  })
}
// A rate pools the machines that reported. A count does not: fewer machines would look like a drop, so the day is a gap.
const partialRate = 'Days with missing reports pool the machines that did report.'
const partialCount = ({ machine, partial }: Scope) => machine !== null ? 'A gap means no report that day.'
  : partial.size ? 'A gap means a machine did not report that day.' : undefined
const dash = (value: Value, format: (value: number) => string) => (value === null ? '—' : format(value))
const byDay = (rows: Day[], names: Names, cells: (day: Day) => (string | number)[]) =>
  rows.slice().reverse().map((day) => [showDate(day.date), machineName(names, day.machine), ...cells(day)])

const sourcesOf = (rows: Day[], names: Names) => rows.slice().reverse().flatMap(({ date, machine, t3, t3Windows }) => {
  const label = machineName(names, machine)
  return [
    ...(t3 === undefined ? [] : [{ date, label, counts: t3 }]),
    ...(t3Windows === undefined ? [] : [{ date, label: `${label} · Windows`, counts: t3Windows }]),
  ]
})
export const unavailableRequests = (data: OverviewData) => sourcesOf(data.days, data.names).filter(({ counts }) => !counts).length

const cardsOf = (counts: Counts) => topics.reduce((sum, key) => sum + counts[key], 0)
const requests = (scope: Scope): Metric | null => {
  const { data: { names, period, days }, partial, dates } = scope
  if (!sourcesOf(days, names).length) return null
  const rows = scope.rows.filter(isCore)
  const sources = sourcesOf(rows, names)
  const read = sources.flatMap(({ date, counts }) => (counts ? [{ date, counts }] : []))
  const totals: Counts = { evals: 0, reviews: 0, access: 0, delivery: 0, other: 0, accepted: 0, declined: 0 }
  for (const { counts } of read) for (const key of columns) totals[key] += counts[key]
  const observed = new Set(read.map(({ date }) => date)).size
  const active = new Set(read.filter(({ counts }) => columns.some((key) => counts[key])).map(({ date }) => date)).size
  const cards = cardsOf(totals)
  const earlier = before(scope, {
    id: 'requests', now: observed ? cards : null, format: (value) => whole.format(value),
    headline: (_, found) => sourcesOf(found, names).reduce((sum, { counts }) => sum + (counts ? cardsOf(counts) : 0), 0),
  })
  const permissions = totals.accepted + totals.declined
  const missing = rows.filter((day) => day.t3 === undefined && day.t3Windows === undefined).length
  const points = daily(dates, rows, (found, date) => {
    const readings = sourcesOf(found, names).map(({ counts }) => counts)
    const counts = readings.filter((reading) => reading !== null)
    // An unavailable reading makes the day's count partial.
    return partial.has(date) || !counts.length || counts.length < readings.length ? null
      : [counts.reduce((sum, reading) => sum + cardsOf(reading), 0), counts.reduce((sum, { accepted, declined }) => sum + accepted + declined, 0)]
  }, 2)
  return {
    id: 'requests', label: 'T3 cards answered', counted: true, spark: points.map(({ values: [value] }) => value),
    value: observed ? whole.format(cards) : '—',
    ...(observed ? withBefore(scope, quantity(permissions, 'permission'), earlier) : { change: null, context: 'Records unavailable' }),
    summary: observed ? `${quantity(cards, 'answered card')} and ${quantity(permissions, 'permission decision')} on ${active} of ${quantity(observed, 'measured day')}.`
      : 'T3 records were unavailable. No measured days.',
    views: [{
      id: 'daily', label: 'Daily', title: 'T3 requests per day', unit: 'Requests', kind: 'line', series: ['Answered cards', 'Permission decisions'],
      points,
      format: (value) => whole.format(value),
      note: 'A gap means a missing report or T3 reading.',
      measured: 'Answered cards',
      measure: (found) => {
        const counts = sourcesOf(found, names).flatMap((source) => source.counts ?? [])
        return counts.length ? counts.reduce((sum, reading) => sum + cardsOf(reading), 0) : null
      },
    }],
    facts: observed ? [
      ...topics.slice().sort((a, b) => totals[b] - totals[a]).map((key) => ({ label: reasons[key], value: whole.format(totals[key]) })),
      ...(['accepted', 'declined'] as const).map((key) => ({ label: decisions[key], value: whole.format(totals[key]) })),
      beforeFact(scope, earlier),
    ] : [],
    how: 'Counts resolved requests across projects, including archived threads, on the local day of the reply. A card can bundle questions. Its first matching topic wins, in order of evals, review passes, access and delivery. Topics are estimates from question wording. Permission decisions include session approvals and declines. T3 doesn’t identify who responded or whether work stopped. Chat follow-ups, automatic checks outside T3 and cancelled requests are excluded.',
    evidence: {
      title: 'T3 requests by source', columns: ['Day', 'Source', ...Object.values(reasons), ...Object.values(decisions)],
      rows: sources.map(({ date, label, counts }) => [showDate(date), label, ...(counts ? columns.map((key) => counts[key]) : columns.map((_, index) => (index ? '—' : 'Unavailable')))]),
      note: `${observed} of ${period.size} days have at least one reading. ${quantity(read.length, 'source reading')}, ${sources.length - read.length} unavailable, ${quantity(missing, 'machine report')} without T3.`,
    },
  }
}

const handoffTotals = (rows: Day[]) => rows.reduce((sum, { handoffs }) => handoffs ? {
  sessions: sum.sessions + handoffs.sessions, prompts: sum.prompts + handoffs.prompts, onePrompt: sum.onePrompt + handoffs.onePrompt,
} : sum, { sessions: 0, prompts: 0, onePrompt: 0 })
const promptsPerSession = (rows: Day[]) => {
  const { sessions, prompts } = handoffTotals(rows)
  return sessions ? prompts / sessions : null
}
const handoffs = (scope: Scope): Metric => {
  const { rows: all, dates, data: { names } } = scope
  const rows = all.filter(isCore)
  const measured = rows.filter((day) => day.handoffs)
  const { sessions, onePrompt } = handoffTotals(measured)
  const points = daily(dates, measured, (found) => [promptsPerSession(found)])
  const earlier = before(scope, { id: 'handoffs', now: promptsPerSession(measured), headline: (_, found) => promptsPerSession(found), format: oneDecimal, digits: 1 })
  return {
    id: 'handoffs', label: 'Prompts to handoff', spark: points.map(({ values: [value] }) => value),
    value: dash(promptsPerSession(measured), oneDecimal),
    ...(sessions ? withBefore(scope, quantity(sessions, 'session'), earlier) : { change: null, context: measured.length ? 'No ready handoffs' : 'Not measured yet' }),
    summary: sessions ? 'Average prompts until the first reply that was ready to close.'
      : measured.length ? 'No ready handoffs recorded in the measured days.' : 'Waiting for reports from collectors that measure ready handoffs.',
    views: [{
      id: 'daily', label: 'Daily', title: 'Prompts per session until the first ready handoff', unit: 'Prompts per session', kind: 'line', series: ['Prompts per session'],
      points, format: oneDecimal,
      note: 'A gap means no ready handoff or no report.', measure: promptsPerSession,
    }],
    facts: measured.length ? [
      { label: 'Sessions', value: whole.format(sessions) },
      { label: 'Ready after one prompt', value: whole.format(onePrompt) },
      { label: 'Machine reports with this count', value: `${measured.length} of ${rows.length}` },
      beforeFact(scope, earlier),
    ] : [],
    how: 'Each interactive session counts once, on the day of the first Ready to close: Yes reply. Prompts include the opening request, clarifications, corrections and added scope. Sessions without that reply, sessions started before collection and Codex forks with inherited history are excluded. A ready reply means the agent offered a handoff. You may have continued the thread. Older collectors left this unmeasured.',
    evidence: { title: 'First ready handoffs', columns: ['Day', 'Machine', 'Sessions', 'Prompts', 'After one prompt'],
      rows: byDay(measured, names, (day) => [day.handoffs!.sessions, day.handoffs!.prompts, day.handoffs!.onePrompt]) },
  }
}

const withoutFollowUp = (rows: Day[]) => percent(total(rows, 'firstTime'), total(rows, 'workDelegates'))
const followUps = (scope: Scope): Metric => {
  const { rows: all, dates, data: { names } } = scope
  const rows = all.filter(isCore)
  const first = total(rows, 'firstTime')
  const work = total(rows, 'workDelegates')
  const points = daily(dates, rows, (found) => [withoutFollowUp(found)])
  const earlier = before(scope, { id: 'follow-ups', now: percent(first, work), headline: (_, found) => withoutFollowUp(found), format: wholePercent, digits: 0, unit: ' points' })
  return {
    id: 'follow-ups', label: 'No follow-up', spark: points.map(({ values: [value] }) => value),
    value: dash(percent(first, work), wholePercent),
    ...(work ? withBefore(scope, `${whole.format(first)} of ${quantity(work, 'launch', 'launches')}`, earlier) : { change: null, context: 'No work launches' }),
    summary: work ? 'Share of delegated work with no recorded follow-up, restart or cancellation.' : 'No delegated work was launched in this period.',
    views: [{
      id: 'daily', label: 'Daily', title: 'Work without follow-up, restart or cancellation', unit: 'Percent of work launches', kind: 'line', series: ['Without follow-up'],
      points, format: wholePercent,
      note: `A gap means no work launched or no report. ${partialRate}`, measure: withoutFollowUp,
    }],
    facts: [{ label: 'Work launches', value: whole.format(work) }, { label: 'Without follow-up', value: whole.format(first) },
      { label: 'With follow-up, restart or cancellation', value: whole.format(work - first) }, beforeFact(scope, earlier)],
    how: 'A higher share is better. This counts recorded actions in the selected period, not successful completions. A follow-up can add scope. A recently launched task can still receive one later.',
    evidence: { title: 'Delegated work by machine', columns: ['Day', 'Machine', 'Work launches', 'Without follow-up'],
      rows: byDay(rows, names, (day) => [day.workDelegates!, day.firstTime!]) },
  }
}

const reviews = (scope: Scope): Metric => {
  const { rows: all, dates, partial, machine, data: { names, reviews: { prs, prRounds }, period } } = scope
  const rows = all.filter(isCore)
  const count = (field: 'reviewDelegates' | 'workDelegates' | 'preventable') => (rows.length ? whole.format(total(rows, field)) : '—')
  const note = partialCount(scope)
  const earlier = before({ ...scope, machine: null }, { id: 'reviews', now: prs ? prRounds / prs : null, headline: ({ reviews: old }) => (old.prs ? old.prRounds / old.prs : null), format: oneDecimal, digits: 1 })
  const everywhere = machine === null ? '' : ', all machines'
  return {
    // The hub sends rounds and PRs for the whole period only, so this card has no daily shape.
    id: 'reviews', label: 'Rounds per PR', spark: null,
    value: prs ? oneDecimal(prRounds / prs) : '—',
    ...(prs ? withBefore(scope, quantity(prs, 'PR'), earlier) : { change: null, context: 'No PR reviews' }),
    summary: prs ? `${quantity(prRounds, 'reviewer pass', 'reviewer passes')} across ${quantity(prs, 'PR')}${everywhere}. Rounds have no daily count, so the chart shows launches.`
      : 'No review rounds named a PR in this period.',
    views: [{
      id: 'launches', label: 'Launches', title: 'Sub-agent launches per day', unit: 'Launches', kind: 'bar', series: ['Review', 'Other work'],
      points: daily(dates, rows, (found, date) => partial.has(date) ? null : [total(found, 'reviewDelegates'), total(found, 'workDelegates')], 2),
      format: (value) => whole.format(value), note, measure: (found) => total(found, 'reviewDelegates') + total(found, 'workDelegates'),
    }, {
      id: 'guidance', label: 'Guidance findings', title: 'Findings on guidance topics per day', unit: 'Findings', kind: 'line', series: ['Findings'],
      points: daily(dates, rows, (found, date) => partial.has(date) ? null : [total(found, 'preventable')]),
      format: (value) => whole.format(value), note, measure: (found) => total(found, 'preventable'),
    }],
    facts: [
      { label: `Reviewer passes${everywhere}`, value: whole.format(prRounds) }, { label: `PRs reviewed${everywhere}`, value: whole.format(prs) },
      { label: 'Review launches', value: count('reviewDelegates') }, { label: 'Other launches', value: count('workDelegates') },
      { label: 'Findings on guidance topics', value: count('preventable') },
      { ...beforeFact(scope, earlier), label: `Rounds per PR, previous ${period.size} days${everywhere}` },
    ],
    how: 'Fewer rounds are better. A round is one reviewer pass that named a PR. A PR reviewed on several days counts once per machine. Launches are separate counts, and reviewers aren’t matched to individual work tasks. Other work includes implementation, research, design, testing and other non-review roles. Guidance targets four finding types: docs drift, PR claims, phone-width and keyboard checks, and tests without a fix. Guidance cost is unknown because the hub lacks entry sizes and use counts.',
    link: prRounds ? { href: `/review-loops?days=${period.size}`, label: 'See what later rounds found' } : undefined,
    evidence: { title: 'Launches and guidance findings by machine', columns: ['Day', 'Machine', 'Review launches', 'Other launches', 'Guidance findings'],
      rows: byDay(rows, names, (day) => [day.reviewDelegates!, day.workDelegates!, day.preventable!]) },
  }
}

const rollingDays = 7
const daysBefore = (date: string, count: number) => new Date(Date.parse(`${date}T12:00:00Z`) - count * 86_400_000).toISOString().slice(0, 10)
// Uses the reports within the selected range, never mixes the baseline with later days, and skips a day without a report.
const rollingRate = (rows: Day[], date: string) => {
  const start = daysBefore(date, rollingDays)
  const window = rows.filter((day) => day.date <= date && day.date > start && (day.date < themesFrozen) === (date < themesFrozen))
  return total(window, 'scoredPrompts') >= minScored ? percent(total(window, 'corrections'), total(window, 'scoredPrompts')) : null
}
// Days with too few checked prompts on a machine are left out of the period's rate.
const correctionRate = (rows: Day[]) => {
  const trusted = rows.filter((day) => (day.scoredPrompts ?? 0) >= minScored)
  return percent(total(trusted, 'corrections'), total(trusted, 'scoredPrompts'))
}
const corrections = (scope: Scope): Metric | null => {
  const { data: { fieldGuide, names, period }, dates, machine } = scope
  if (!fieldGuide.length) return null
  const rows = machine === null ? fieldGuide : fieldGuide.filter((day) => day.machine === machine)
  const rate = correctionRate(rows)
  const checked = percent(total(rows, 'scoredPrompts'), total(rows, 'fieldGuidePrompts'))
  const points = daily(dates, rows, (_, date) => [rollingRate(rows, date)])
  // The chart starts at its first plotted day.
  const first = points.findIndex(({ values: [value] }) => value !== null)
  const plotted = first === -1 ? [] : points.slice(first)
  const earlier = before(scope, { id: 'corrections', now: rate, headline: (_, found) => correctionRate(found), format: oneDecimal, digits: 1 })
  const baseline = plotted.some(({ date }) => date < themesFrozen)
  return {
    id: 'corrections', label: 'Corrections per 100', spark: plotted.map(({ values: [value] }) => value),
    value: dash(rate, oneDecimal),
    ...(checked === null ? { change: null, context: 'No eligible prompts' } : withBefore(scope, `${wholePercent(checked)} checked`, earlier)),
    summary: rate === null ? `No machine reported ${minScored} checked prompts on a single day.` : 'Prompts where you corrected the agent, per 100 that Field Guide checked.',
    views: [{
      id: 'daily', label: 'Daily', title: 'Corrections per 100 checked prompts', unit: 'Corrections per 100 prompts', kind: 'line', series: ['7-day rate'],
      points: plotted.map((point) => ({ ...point, label: point.date < themesFrozen ? `${point.label} (baseline)` : point.label })),
      format: oneDecimal, note: `Each point is a 7-day rolling rate.${baseline ? ` Days before ${frozenDay} are the baseline.` : ''}`, measure: correctionRate,
    }],
    facts: [{ label: 'Eligible prompts', value: whole.format(total(rows, 'fieldGuidePrompts')) }, { label: 'Checked', value: whole.format(total(rows, 'scoredPrompts')) },
      { label: 'Corrections found', value: whole.format(total(rows, 'corrections')) }, beforeFact(scope, earlier)],
    how: `Fewer corrections are better. A correction is a prompt where you corrected the agent, as a model scores it each night. The headline uses only days with at least ${minScored} checked prompts on a machine. The chart counts every report inside the range, and a gap means no report or fewer than ${minScored} checks in the window. Fewer corrections over time suggest that guidance helps, but cannot prove it, because the work changes from day to day. Days before ${frozenDay} are the baseline, never mixed with later days: the target correction themes were frozen that day from the corrections seen before it, so those days are selected high.`,
    link: { href: `/field-guide?days=${period.size}`, label: 'Check daily coverage' },
    evidence: { title: 'Checked prompts by machine', columns: ['Day', 'Machine', 'Eligible', 'Checked', 'Corrections'],
      rows: byDay(rows, names, (day) => [day.fieldGuidePrompts!, day.scoredPrompts!, day.corrections!]) },
  }
}

// The chart draws three parts at most, so the smaller models share the last one.
export const modelTotals = (rows: Day[]) => {
  const totals = new Map<string, number>()
  for (const { model, newTokens } of rows.flatMap(({ models = [] }) => models)) totals.set(model, (totals.get(model) ?? 0) + newTokens)
  return [...totals].map(([label, amount]) => ({ label, amount })).sort((a, b) => b.amount - a.amount || a.label.localeCompare(b.label))
}
const subAgentShare = (rows: Day[]) => percent(total(rows, 'subAgentTokens'), total(rows, 'newTokens'))
const tokens = (scope: Scope): Metric => {
  const { rows: all, dates, partial, data: { names } } = scope
  const rows = all.filter(isCore)
  const fresh = total(rows, 'newTokens')
  const share = subAgentShare(rows)
  const models = modelTotals(rows)
  const drawn = models.slice(0, models.length > 3 ? 2 : 3).map(({ label }) => label)
  const others = models.length > drawn.length
  const earlier = before(scope, { id: 'tokens', now: fresh, headline: (_, found) => total(found, 'newTokens'), format: (value) => compact.format(value) })
  const points = daily(dates, rows, (found, date) => partial.has(date) ? null : [total(found, 'newTokens') - total(found, 'subAgentTokens'), total(found, 'subAgentTokens')], 2)
  return {
    id: 'tokens', label: 'New tokens', counted: true, spark: points.map(({ values: [main, child] }) => (main === null || child === null ? null : main + child)),
    value: rows.length ? compact.format(fresh) : '—',
    ...(share === null ? { change: null, context: 'None recorded' } : withBefore(scope, `${wholePercent(share)} by sub-agents`, earlier)),
    summary: share === null ? 'No new tokens recorded.' : `Input, output and cache writes. Sub-agents used ${wholePercent(share)}.`,
    views: [{
      id: 'total', label: 'Tokens', title: 'New tokens per day', unit: 'Tokens', kind: 'bar', series: ['Main agent', 'Sub-agents'],
      points,
      format: (value) => compact.format(value), note: partialCount(scope), measure: (found) => total(found, 'newTokens'),
    }, {
      id: 'share', label: 'Sub-agent share', title: 'Share spent by sub-agents', unit: 'Percent of new tokens', kind: 'line', series: ['Sub-agent share'],
      points: daily(dates, rows, (found) => [subAgentShare(found)]), format: wholePercent, note: `A gap means no new tokens or no report. ${partialRate}`, measure: subAgentShare,
    }, ...(models.length ? [{
      id: 'models', label: 'Models', title: 'New tokens by model', unit: 'Tokens', kind: 'bar' as const, series: [...drawn, ...(others ? ['Other models'] : [])],
      points: daily(dates, rows, (found, date) => {
        if (partial.has(date)) return null
        const amounts = new Map(modelTotals(found).map(({ label, amount }) => [label, amount]))
        const values = drawn.map((model) => amounts.get(model) ?? 0)
        return others ? [...values, total(found, 'newTokens') - values.reduce((sum, value) => sum + value, 0)] : values
      }, drawn.length + Number(others)),
      format: (value: number) => compact.format(value), note: partialCount(scope), measure: (found: Day[]) => total(found, 'newTokens'),
      breakdown: { label: 'By model', items: models },
    }] : [])],
    facts: [
      { label: 'Main agent', value: compact.format(fresh - total(rows, 'subAgentTokens')) },
      { label: 'Sub-agents', value: compact.format(total(rows, 'subAgentTokens')) },
      { label: 'Cache reads, not counted', value: compact.format(total(rows, 'cacheRead')) },
      beforeFact(scope, earlier),
    ],
    how: 'New tokens are input, output, and cache writes. Cache reads are left out: they re-read context the model already has, billed at a fraction of the price. Sub-agents are delegate and agent-launched sessions. Tokens per PR and per sub-agent task are unknown. The hub cannot link usage to individual PRs or tasks. Token share alone cannot tell you which model to choose.',
    evidence: { title: 'Tokens by machine', columns: ['Day', 'Machine', 'New tokens', 'By sub-agents', 'Share'],
      rows: byDay(rows, names, (day) => [compact.format(day.newTokens!), compact.format(day.subAgentTokens!), dash(subAgentShare([day]), wholePercent)]) },
  }
}

/** The metrics this data can show, in card order. An optional source that never reported has no card. */
export const readMetrics = (scope: Scope): Metric[] => {
  const core = scope.data.days.some(isCore) ? [handoffs(scope), followUps(scope), reviews(scope), requests(scope), tokens(scope)] : []
  const { machine, rows, data } = scope
  return [corrections(scope), ...core].filter((metric) => metric !== null).map((metric) => {
    // The pass and PR counts cover every machine, so that card keeps them.
    if (machine === null || metric.id === 'reviews') return metric
    const reported = metric.id === 'corrections' ? data.fieldGuide.some((day) => day.machine === machine) : rows.some(isCore)
    // No report is not a measured zero.
    if (reported) return metric
    const absent = metric.id === 'corrections' ? { context: 'No counts', summary: 'This machine sent no Field Guide counts for these dates.' }
      : { context: 'No reports', summary: 'This machine sent no reports for these dates.' }
    return { ...metric, ...absent, value: '—', change: null, facts: [] }
  })
}
export const rowsFor = (data: OverviewData, metric: Metric) => metric.id === 'corrections' ? data.fieldGuide : data.days.filter(isCore)

type Comparison = { label: string; unit: string; format: (value: number) => string; points: { label: string; now: Value; before: Value }[] } | { reason: string }
// The day's figure on the card. A card without a daily count compares what its chart shows.
const dailyFigure = ({ id, views: [{ points }] }: Metric) => points.map(({ date, values }) => {
  if (values.some((value) => value === null)) return { date, value: null }
  return { date, value: id === 'requests' ? values[0] : (values as number[]).reduce((sum, value) => sum + value, 0) }
})
/** A metric day by day against the period before. A day without every reading is a gap in its line. */
const compareDays = (scope: Scope, metric: Metric): Comparison => {
  const { data, machine, dates } = scope
  const { previous } = data
  if (!previous) return { reason: 'The hub does not keep the period before this one.' }
  if (metric.id === 'corrections' && previous.start < themesFrozen && data.period.end >= themesFrozen) return { reason: `Days before ${frozenDay} are the baseline, so they are not compared.` }
  const complete = completeDays(scope, metric.id)
  // Each of these points pools seven days, so one missing report reaches many points.
  if (metric.id === 'corrections' && !complete.all) return { reason: 'Reports are missing, so these rates are not compared.' }
  const earlier = scopeOf({ ...data, ...previous }, machine)
  const found = readMetrics(earlier).find(({ id }) => id === metric.id)
  const byDate = (figure: Metric) => new Map(dailyFigure(figure).filter(({ date, value }) => value !== null && complete.days.has(date)).map(({ date, value }) => [date, value]))
  const [then, now] = [found ? byDate(found) : new Map<string, Value>(), byDate(metric)]
  if (!then.size || !now.size) return { reason: `${then.size ? 'This period' : 'The period before'} has no complete day to compare.` }
  const { unit, format, series } = metric.views[0]
  return {
    label: metric.id === 'reviews' ? 'Launches' : metric.id === 'requests' ? series[0] : metric.label, unit, format,
    points: dates.map((date, index) => ({ label: showDate(date), now: now.get(date) ?? null, before: then.get(earlier.dates[index]) ?? null })),
  }
}
/** The selected metric's comparison, or the last card's that has one, so the page always shows a change when it can. */
export const comparisonOf = (scope: Scope, metrics: Metric[], selected: Metric): Comparison => {
  const first = compareDays(scope, selected)
  if (!('reason' in first)) return first
  return metrics.slice().reverse().map((metric) => compareDays(scope, metric)).find((found) => !('reason' in found)) ?? first
}
