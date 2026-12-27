import { LineChart } from '@filipgutica/ui-react/components/line-chart'
import type { ChartRow } from '@filipgutica/ui-react/components/line-chart'
import { StatusLine } from '@filipgutica/ui-react/components/status-line'
import { TableCell, TableRow } from '@filipgutica/ui-react/components/table'
import type { ReactNode } from 'react'
import { HubTable, PageHeader, Question, Timestamp, compact, machineName, showDate, whole } from './page-parts'
import type { Names, Period } from './page-parts'

const reasons = { evals: 'Evals', reviews: 'Review passes', access: 'Access', delivery: 'Delivery', other: 'Other' }
const decisions = { accepted: 'Allowed', declined: 'Declined' }
type Counts = Record<keyof typeof reasons | keyof typeof decisions, number>
const topics = Object.keys(reasons) as (keyof typeof reasons)[]
const columns = [...topics, 'accepted', 'declined'] as const

type Day = {
  t3?: Counts | null
  t3Windows?: Counts | null
  machine: string
  date: string
  handoffs?: { sessions: number; prompts: number; onePrompt: number }
  newTokens?: number
  subAgentTokens?: number
  workDelegates?: number
  reviewDelegates?: number
  firstTime?: number
  preventable?: number
  scoredPrompts?: number
  corrections?: number
  fieldGuidePrompts?: number
}
export type OverviewData = {
  period: Period
  names: Names
  machines: { label: string; pushedAt: string; collectorRelease: string; firstDay: string; lastDay: string | null }[]
  collection: { date: string; missing: string[] }[]
  days: Day[]
  fieldGuide: Day[]
  reviews: PrReviews
  tokens: { cacheRead: number; models: { model: string; newTokens: number }[] }
}
type PrReviews = { prRounds: number; prs: number }

const minScored = 10
// The target correction themes were frozen on this date from the corrections seen before it, so
// earlier days score those themes high and serve only as the baseline.
const themesFrozen = '2026-12-02'
const frozenDay = `${showDate(themesFrozen)}, ${themesFrozen.slice(0, 4)}`

const percent = (part: number, whole: number) => (whole ? (100 * part) / whole : null)
const total = (days: Day[], field: keyof Day) => days.reduce((sum, day) => sum + Number(day[field] ?? 0), 0)
const oneDecimal = (value: number | null) => (value === null ? '—' : value.toFixed(1))
const wholePercent = (value: number | null) => (value === null ? '—' : `${Math.round(value)}%`)

const daily = {
  subAgentShare: (day: Day) => (day.newTokens ? percent(day.subAgentTokens ?? 0, day.newTokens) : null),
  firstTime: (day: Day) => (day.workDelegates ? percent(day.firstTime ?? 0, day.workDelegates) : null),
  // Too few scored prompts to trust: the point is left out.
  corrections: (day: Day) => ((day.scoredPrompts ?? 0) >= minScored ? percent(day.corrections ?? 0, day.scoredPrompts ?? 0) : null),
  preventable: (day: Day) => day.preventable ?? null,
}

const seriesKeys = ['first', 'second', 'third'] as const
type SeriesKey = typeof seriesKeys[number]

// A line chart holds three series, so more machines split into charts of three.
const MachineChart = ({ title, days, dates, labels, names, value, unit, format = oneDecimal, note, dateLabel = showDate }: {
  title: string
  days: Day[]
  dates: string[]
  labels: string[]
  names: Names
  value: (day: Day) => number | null
  unit: string
  format?: (value: number) => string
  note?: ReactNode
  dateLabel?: (date: string) => string
}) => <>
  {labels.filter((_, index) => index % 3 === 0).map((first, group) => {
    const machines = labels.slice(group * 3, group * 3 + 3)
    const rows: ChartRow<SeriesKey>[] = dates.map((date) => ({
      label: dateLabel(date),
      ...Object.fromEntries(machines.map((machine, index) => {
        const day = days.find((entry) => entry.machine === machine && entry.date === date)
        return [seriesKeys[index], day ? value(day) : null]
      })),
    }))
    const shown = machines.map((machine) => machineName(names, machine))
    if (!rows.some(row => seriesKeys.some(key => row[key] != null))) return null
    return <LineChart key={first} headingLevel={3} title={labels.length > 3 ? `${title} (${shown.join(', ')})` : title}
      series={shown.map((label, index) => ({ key: seriesKeys[index], label }))} data={rows} unit={unit} categoryLabel="Day"
      formatValue={format} note={note} />
  })}
</>

type Context = Pick<OverviewData, 'days' | 'fieldGuide' | 'tokens' | 'reviews' | 'period'> & {
  chart: { days: Day[]; dates: string[]; labels: string[]; names: Names }
}

const requestSources = (days: Day[], names: Names) => {
  const core = days.filter(day => day.newTokens !== undefined)
  const sources = core.slice().reverse().flatMap(({ date, machine, t3, t3Windows }) => {
    const label = machineName(names, machine)
    return [
      ...(t3 === undefined ? [] : [{ date, label, counts: t3 }]),
      ...(t3Windows === undefined ? [] : [{ date, label: label + ' · Windows', counts: t3Windows }]),
    ]
  })
  const missing = core.filter(day => day.t3 === undefined && day.t3Windows === undefined).length
  return { sources, missing }
}

const quantity = (n: number, unit: string) => `${whole.format(n)} ${unit}${n === 1 ? '' : 's'}`

const Requests = ({ days, chart, period }: Context) => {
  const { sources, missing } = requestSources(days, chart.names)
  if (!sources.length) return null
  const observed = new Set<string>()
  const active = new Set<string>()
  const totals: Counts = { evals: 0, reviews: 0, access: 0, delivery: 0, other: 0, accepted: 0, declined: 0 }
  for (const { date, counts } of sources) {
    if (!counts) continue
    observed.add(date)
    if (columns.some(key => counts[key])) active.add(date)
    for (const key of columns) totals[key] += counts[key]
  }
  const cards = topics.reduce((sum, key) => sum + totals[key], 0)
  const permissions = totals.accepted + totals.declined
  const unavailable = sources.filter(row => !row.counts).length
  return <Question title="How often did T3 ask for input?"
    answer={observed.size ? <><strong>{quantity(cards, 'answered card')}</strong> and <strong>{quantity(permissions, 'permission decision')}</strong> on {active.size} of {quantity(observed.size, 'measured day')}.</>
      : 'T3 records were unavailable. No measured days.'}
    how="Counts resolved requests across projects, including archived threads, on the local day of the reply. A card can bundle questions. Its first matching topic wins, in order of evals, review passes, access and delivery. Topics are estimates from question wording. Permission decisions include session approvals and declines. T3 doesn’t identify who responded or whether work stopped. Chat follow-ups, automatic checks outside T3 and cancelled requests are excluded.">
    {observed.size > 0 && <ul aria-label="Estimated topics of answered cards" className="analytics-models">
      {topics.slice().sort((a, b) => totals[b] - totals[a]).map(key =>
        <li key={key}><span>{reasons[key]}</span><strong>{whole.format(totals[key])}</strong></li>)}
    </ul>}
    <div>
      {observed.size > 0 && <p>{totals.accepted} allowed · {totals.declined} declined</p>}
      <p className="ui-meta">{observed.size} of {period.size} days have at least one reading. {quantity(sources.length - unavailable, 'source reading')} · {unavailable} unavailable · {quantity(missing, 'machine report')} without T3.</p>
      <details className="analytics-how">
        <summary>Daily requests</summary>
        <HubTable title="T3 requests by source" columns={['Day', 'Source', ...Object.values(reasons), ...Object.values(decisions)]}>
          {sources.map(({ date, label, counts }, index) => <TableRow key={index}>
            <TableCell>{showDate(date)}</TableCell><TableCell>{label}</TableCell>
            {counts ? columns.map(key => <TableCell key={key}>{counts[key]}</TableCell>)
              : <TableCell colSpan={columns.length}>Unavailable</TableCell>}
          </TableRow>)}
        </HubTable>
      </details>
    </div>
  </Question>
}

const Handoffs = ({ days, chart }: Context) => {
  const core = days.filter(day => day.newTokens !== undefined)
  const measured = core.filter(day => day.handoffs)
  const sessions = measured.reduce((sum, day) => sum + day.handoffs!.sessions, 0)
  const prompts = measured.reduce((sum, day) => sum + day.handoffs!.prompts, 0)
  const single = measured.reduce((sum, day) => sum + day.handoffs!.onePrompt, 0)
  return <Question title="How many prompts until the first ready handoff?"
    answer={sessions ? <><strong>{oneDecimal(prompts / sessions)} prompts</strong> on average across {whole.format(sessions)} sessions. {single} reached ready after one prompt.</>
      : measured.length ? 'No ready handoffs recorded in the measured days.' : 'Waiting for reports from collectors that measure ready handoffs.'}
    how="Each interactive session counts once, on the day of the first Ready to close: Yes reply. Prompts include the opening request, clarifications, corrections and added scope. Sessions without that reply, sessions started before collection and Codex forks with inherited history are excluded. A ready reply means the agent offered a handoff. You may have continued the thread.">
    <div>
      <p className="ui-meta">Measured in {measured.length} of {core.length} received machine reports. Older collectors left this unmeasured.</p>
      {measured.length > 0 && <details className="analytics-how">
        <summary>Daily handoffs</summary>
        <HubTable title="First ready handoffs" columns={['Day', 'Machine', 'Sessions', 'Prompts', 'After one prompt']}>
          {measured.slice().reverse().map(({ machine, date, handoffs }) => <TableRow key={machine + date}>
            <TableCell>{showDate(date)}</TableCell><TableCell>{machineName(chart.names, machine)}</TableCell>
            <TableCell>{handoffs!.sessions}</TableCell><TableCell>{handoffs!.prompts}</TableCell><TableCell>{handoffs!.onePrompt}</TableCell>
          </TableRow>)}
        </HubTable>
      </details>}
    </div>
  </Question>
}

const TokensQuestion = ({ days, chart, tokens }: Context) => {
  const allNew = tokens.models.reduce((sum, { newTokens }) => sum + newTokens, 0)
  const subAgents = percent(total(days, 'subAgentTokens'), total(days, 'newTokens'))
  const [top] = tokens.models
  return <Question title="Where do my tokens go?"
    answer={subAgents === null ? 'No new tokens recorded.' : <><strong>{wholePercent(subAgents)}</strong> of new tokens went to sub-agents{top && allNew ? <>, and <strong>{top.model}</strong> used <strong>{wholePercent(percent(top.newTokens, allNew))}</strong> of all new tokens</> : null}.</>}
    how="New tokens are input, output, and cache writes. Sub-agents are delegate and agent-launched sessions. Tokens per PR and per sub-agent task are unknown. The hub cannot link usage to individual PRs or tasks. Token share alone cannot tell you which model to choose.">
    <MachineChart {...chart} title="Share spent by sub-agents" unit="Percent of new tokens" value={daily.subAgentShare}
      format={(value) => `${Math.round(value)}%`} note="A day with no new tokens or no report has no share to plot." />
    <div className="analytics-chart-group">
      <p className="ui-meta">Cache reads are left out: {compact.format(tokens.cacheRead)} more tokens that re-read context the model already has, billed at a fraction of the price.</p>
      {tokens.models.length > 0 && <ul aria-label="Top models by new tokens" className="analytics-models">
        {tokens.models.slice(0, 4).map(({ model, newTokens }) => <li key={model}><span>{model}</span><strong>{compact.format(newTokens)}</strong></li>)}
      </ul>}
    </div>
  </Question>
}

const ReviewQuestion = ({ days, reviews, period }: Context) => {
  const reviewers = total(days, 'reviewDelegates')
  const workers = total(days, 'workDelegates')
  return <Question title="How much review work was recorded?"
    answer={reviews.prs ? <><strong>{oneDecimal(reviews.prRounds / reviews.prs)} rounds per PR</strong> · {reviews.prRounds} reviewer passes across {reviews.prs} PRs.</>
      : 'No review rounds named a PR in this period.'}
    todo={reviews.prRounds > 0 ? <a className="analytics-link" href={`/review-loops?days=${period.size}`}>See what later rounds found</a> : undefined}
    how="A round is one reviewer pass that named a PR. A PR reviewed on several days counts once per machine. Launches are separate counts. Work includes implementation, research, design, testing and other non-review roles.">
    <p className="ui-meta">Sub-agent launches · {reviewers} for review, {workers} for other work. Reviewers aren’t matched to individual work tasks.</p>
  </Question>
}

const FirstTimeQuestion = ({ days, chart }: Context) => {
  const first = total(days, 'firstTime')
  const work = total(days, 'workDelegates')
  if (!work) return null
  return <Question title="How often did delegated work avoid follow-up?"
    answer={<><strong>{wholePercent(percent(first, work))}</strong> of work launches ({first} of {work}) had no recorded follow-up, restart or cancellation.</>}
    how="This counts recorded actions in the selected period, not successful completions. A follow-up can add scope. A recently launched task can still receive one later.">
    <MachineChart {...chart} title="Work without follow-up, restart or cancellation" unit="Percent of work launches" value={daily.firstTime}
      format={(value) => `${Math.round(value)}%`} note="Gaps mean no work launched or the machine did not report." />
  </Question>
}

const rollingDays = 7
const daysBefore = (date: string, count: number) => new Date(Date.parse(`${date}T12:00:00Z`) - count * 86_400_000).toISOString().slice(0, 10)

// Use the reports within the selected range and never draw a point for an absent report.
const rollingCorrections = (days: Day[]) => days.map(({ machine, date }) => {
  const start = daysBefore(date, rollingDays)
  const window = days.filter(day => day.machine === machine && day.date <= date && day.date > start
    && (day.date < themesFrozen) === (date < themesFrozen))
  return { machine, date, scoredPrompts: total(window, 'scoredPrompts'), corrections: total(window, 'corrections') }
})

const FieldGuideQuestion = ({ fieldGuide: days, chart, period }: Context) => {
  if (!days.length) return null
  const trusted = days.filter((day) => (day.scoredPrompts ?? 0) >= minScored)
  const corrections = percent(total(trusted, 'corrections'), total(trusted, 'scoredPrompts'))
  const scoredShare = percent(total(days, 'scoredPrompts'), total(days, 'fieldGuidePrompts'))
  const answer = corrections === null ? `No machine reported ${minScored} checked prompts on a single day.`
    : <>On days with at least {minScored} checked prompts per machine, Field Guide detected <strong>{oneDecimal(corrections)} corrections per 100</strong> checked prompts.</>
  const rolling = rollingCorrections(days)
  // The chart starts at its first plotted day, not at the first day the Overview holds.
  const first = rolling.filter((day) => day.scoredPrompts >= minScored).map(({ date }) => date).sort()[0]
  return <Question title="How often did I correct the agent?" answer={answer}
    todo={<>{scoredShare !== null && `Field Guide checked ${wholePercent(scoredShare)} of eligible prompts. `}<a className="analytics-link" href={`/field-guide?days=${period.size}`}>Check daily coverage</a></>}
    how={`A correction is a prompt where you corrected the agent, as a model scores it each night. Fewer corrections over time suggest that guidance helps, but cannot prove it, because the work changes from day to day. Days before ${frozenDay} are the baseline: the target correction themes were frozen that day from the corrections seen before it, so those days are selected high.`}>
    {first !== undefined && <MachineChart {...chart} days={rolling} dates={chart.dates.filter(date => date >= first)}
      labels={[...new Set(days.map(({ machine }) => machine))]} title="Corrections per 100 scored prompts"
      unit="Corrections per 100 prompts" value={daily.corrections} dateLabel={(date) => (date < themesFrozen ? `${showDate(date)} (baseline)` : showDate(date))}
      note={`Each point is a 7-day rolling rate. ${first < themesFrozen ? `Baseline: days before ${frozenDay}, never mixed with later days. ` : ''}Only reports inside the range count. Gaps mean no report or fewer than ${minScored} checks in the window.`} />}
  </Question>
}

const GuidanceQuestion = ({ days, chart }: Context) => total(days, 'preventable') === 0 ? null : <Question title="How often do reviews flag guidance topics?"
  answer={<><strong>{whole.format(total(days, 'preventable'))}</strong> findings matched guidance topics.</>}
  how="Guidance targets four finding types: docs drift, PR claims, phone-width and keyboard checks, and tests without a fix. Guidance cost is unknown because the hub lacks entry sizes and use counts.">
  <MachineChart {...chart} title="Findings on guidance topics" unit="Findings" value={daily.preventable}
    format={(value) => whole.format(value)} />
</Question>

const questions = [Requests, Handoffs, FirstTimeQuestion, ReviewQuestion, FieldGuideQuestion, TokensQuestion, GuidanceQuestion]

const CollectionHeader = ({ names, machines, collection, period, hasCore }:
  Pick<OverviewData, 'names' | 'machines' | 'collection' | 'period'> & { hasCore: boolean }) => {
  const gaps = collection.filter(({ missing }) => missing.length)
  const yesterday = collection.at(-1)!.date
  const stale = machines.filter(({ lastDay }) => lastDay && lastDay < yesterday)
  const pushedAt = machines.map(machine => machine.pushedAt).sort().at(-1)
  return <PageHeader title="Overview" period={period}>
    <StatusLine tone={gaps.length || !hasCore ? 'warning' : 'info'}>
      {gaps.length
        ? `Missing reports on ${gaps.length} of ${period.size} days · Stale machines ${stale.length} · Totals use reported days.`
        : hasCore ? 'No collection gaps after each machine’s first report.' : 'No collection reports for these dates.'}
    </StatusLine>
    {pushedAt && <span className="ui-meta">Latest upload <Timestamp at={pushedAt} /> · May include older dates</span>}
    {gaps.length > 0 && <details className="analytics-how analytics-coverage">
      <summary>Collection gaps</summary>
      <p>Checking from each machine’s first report through yesterday. A push can resend an older day. Check <code>lastCollect</code> in the client’s <code>status</code> output.</p>
      {stale.map(({ label, lastDay }) => <p key={label}>Stale · {machineName(names, label)} last reported {showDate(lastDay!)}.</p>)}
      <ul>{gaps.slice().reverse().map(({ date, missing }) => <li key={date}>
        <time dateTime={date}>{showDate(date)}</time> · {missing.map((label) => machineName(names, label)).join(', ')}
      </li>)}</ul>
    </details>}
  </PageHeader>
}

export const Overview = ({ data: { names, machines, collection, days, fieldGuide, tokens, reviews, period } }: { data: OverviewData }) => {
  const dates = collection.map(({ date }) => date)
  const hasCore = days.some((day) => day.newTokens !== undefined)
  const labels = machines.map(({ label }) => label)
  const context = { days, fieldGuide, tokens, reviews, period, chart: { days, dates, labels, names } }
  return <>
    <CollectionHeader {...{ names, machines, collection, period, hasCore }} />
    {questions.filter((Section) => hasCore || (Section === FieldGuideQuestion && fieldGuide.length > 0))
      .map((Section, index) => <Section key={index} {...context} />)}
    <HubTable title="Machines" empty={machines.length ? undefined : 'Machines appear after they push nightly counts.'}
      columns={['Machine', 'Last counts · release', 'Last push']}>
      {machines.map(({ label, lastDay, pushedAt, collectorRelease }) => <TableRow key={label}>
        <TableCell>{machineName(names, label)}</TableCell>
        <TableCell>{lastDay ? showDate(lastDay) : 'No counts'} · {collectorRelease === 'unknown' ? 'Unknown' : collectorRelease}</TableCell>
        <TableCell><Timestamp at={pushedAt} /></TableCell>
      </TableRow>)}
    </HubTable>
  </>
}
