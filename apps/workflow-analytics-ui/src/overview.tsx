import { LineChart } from '@filipgutica/ui-react/components/line-chart'
import type { ChartRow } from '@filipgutica/ui-react/components/line-chart'
import { SectionHeader } from '@filipgutica/ui-react/components/section-header'
import { StatusLine } from '@filipgutica/ui-react/components/status-line'
import { TableCell, TableRow } from '@filipgutica/ui-react/components/table'
import type { ReactNode } from 'react'
import { HubTable, Question, Timestamp, compact, machineName, showDate, whole } from './page-parts'
import type { Names } from './page-parts'

type Day = {
  machine: string
  date: string
  newTokens?: number
  subAgentTokens?: number
  prRounds?: number
  prs?: number
  workDelegates?: number
  reviewDelegates?: number
  firstTime?: number
  preventable?: number
  scoredPrompts?: number
  corrections?: number
  fieldGuidePrompts?: number
}
export type OverviewData = {
  names: Names
  machines: { label: string; pushedAt: string; collectorRelease: string; firstDay: string; lastDay: string | null }[]
  collection: { date: string; missing: string[] }[]
  days: Day[]
  // Every retained Field Guide date, which the Field Guide question reads instead of `days`.
  fieldGuide: Day[]
  // The first of the last seven calendar dates, by the hub's clock.
  weekStart: string
  // PR reviews with each PR counted once per window, even when it was reviewed on several dates.
  reviews: Record<'window' | 'week', PrReviews>
  tokens: { cacheRead: number; models: { model: string; newTokens: number }[] }
}
type PrReviews = { prRounds: number; prs: number }

// Thresholds the "Do this" lines and the weekly list share.
const maxRoundsPerPr = 3
const minFirstTime = 70
const minScoredShare = 80
const minScored = 10
// The target correction themes were frozen on this date from the corrections seen before it, so
// earlier days score those themes high and serve only as the baseline.
const themesFrozen = '2026-12-02'
const frozenDay = `${showDate(themesFrozen)}, ${themesFrozen.slice(0, 4)}`

const ratio = (part: number, whole: number) => (whole ? part / whole : null)
const percent = (part: number, whole: number) => (whole ? (100 * part) / whole : null)
const total = (days: Day[], field: keyof Day) => days.reduce((sum, day) => sum + Number(day[field] ?? 0), 0)
const oneDecimal = (value: number | null) => (value === null ? '—' : value.toFixed(1))
const wholePercent = (value: number | null) => (value === null ? '—' : `${Math.round(value)}%`)

const daily = {
  subAgentShare: (day: Day) => (day.newTokens ? percent(day.subAgentTokens ?? 0, day.newTokens) : null),
  roundsPerPr: (day: Day) => (day.prs ? ratio(day.prRounds ?? 0, day.prs) : null),
  reviewPerWork: (day: Day) => (day.workDelegates ? ratio(day.reviewDelegates ?? 0, day.workDelegates) : null),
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
    return <LineChart key={first} headingLevel={3} title={labels.length > 3 ? `${title} (${shown.join(', ')})` : title}
      series={shown.map((label, index) => ({ key: seriesKeys[index], label }))} data={rows} unit={unit} categoryLabel="Day"
      formatValue={format} note={note} />
  })}
</>

type Change = { excess: number; action: string; detail: string; why: string }

// Fixed rules over the last seven dates, ordered by how far past its threshold each metric is.
const weeklyChanges = (week: Day[], reviews: PrReviews): Change[] => {
  const rounds = ratio(reviews.prRounds, reviews.prs)
  const firstTime = percent(total(week, 'firstTime'), total(week, 'workDelegates'))
  const scored = percent(total(week, 'scoredPrompts'), total(week, 'fieldGuidePrompts'))
  return [
    rounds !== null && rounds > maxRoundsPerPr && {
      excess: (rounds - maxRoundsPerPr) / maxRoundsPerPr, action: 'Cut review rounds.',
      detail: `PRs averaged ${rounds.toFixed(1)} rounds, against a target of ${maxRoundsPerPr}.`, why: 'See "Is review costing too much?"',
    },
    firstTime !== null && firstTime < minFirstTime && {
      excess: (minFirstTime - firstTime) / minFirstTime, action: 'Tighten sub-agent briefs.',
      detail: `${Math.round(100 - firstTime)}% of work sub-agents needed a follow-up, a restart, or a cancel.`, why: 'See "Do sub-agents get it right the first time?"',
    },
    scored !== null && scored < minScoredShare && {
      excess: (minScoredShare - scored) / minScoredShare, action: 'Fix nightly scoring.',
      detail: `Field Guide scored only ${Math.round(scored)}% of prompts.`, why: 'The Field Guide trend is unreadable until it scores every prompt.',
    },
  ].filter((change): change is Change => Boolean(change)).sort((a, b) => b.excess - a.excess)
}

// What each question component reads: the window's days, the chart inputs, and the token totals.
type Context = Pick<OverviewData, 'days' | 'fieldGuide' | 'tokens' | 'reviews' | 'weekStart'> & { chart: { days: Day[]; dates: string[]; labels: string[]; names: Names } }

const TokensQuestion = ({ days, chart, tokens }: Context) => {
  const allNew = tokens.models.reduce((sum, { newTokens }) => sum + newTokens, 0)
  const subAgents = percent(total(days, 'subAgentTokens'), total(days, 'newTokens'))
  const [top] = tokens.models
  return <Question title="Where do my tokens go?"
    answer={<><strong>{wholePercent(subAgents)}</strong> of new tokens went to sub-agents{top && allNew ? <>, and <strong>{top.model}</strong> used <strong>{wholePercent(percent(top.newTokens, allNew))}</strong> of all new tokens</> : null}.</>}
    todo={subAgents === null ? 'Nothing to read yet: no session has sent token counts.' : subAgents >= 50
      ? 'Most new tokens go to sub-agents. Try the next model tier down for routine sub-agent work and compare this line next week.'
      : 'Nothing to change: main threads use most new tokens.'}
    how="New tokens are input, output, and cache writes. Sub-agents are delegate and agent-launched sessions. Tokens per PR and per sub-agent task are unknown. The hub cannot link usage to individual PRs or tasks.">
    <MachineChart {...chart} title="Share spent by sub-agents" unit="Percent of new tokens" value={daily.subAgentShare}
      format={(value) => `${Math.round(value)}%`} />
    <div className="analytics-chart-group">
      <p className="ui-meta">Cache reads are left out: {compact.format(tokens.cacheRead)} more tokens that re-read context the model already has, billed at a fraction of the price.</p>
      {tokens.models.length > 0 && <ul aria-label="Top models by new tokens" className="analytics-models">
        {tokens.models.slice(0, 4).map(({ model, newTokens }) => <li key={model}><span>{model}</span><strong>{compact.format(newTokens)}</strong></li>)}
      </ul>}
    </div>
  </Question>
}

const ReviewQuestion = ({ days, chart, reviews }: Context) => {
  const roundsPerPr = ratio(reviews.window.prRounds, reviews.window.prs)
  const reviewPerWork = ratio(total(days, 'reviewDelegates'), total(days, 'workDelegates'))
  return <Question title="Is review costing too much?"
    answer={<>Each PR took <strong>{oneDecimal(roundsPerPr)}</strong> review rounds on average, with <strong>{oneDecimal(reviewPerWork)}</strong> review sub-agents for every work sub-agent.</>}
    todo={roundsPerPr === null ? 'Nothing to read yet: no review round named a PR.' : roundsPerPr > maxRoundsPerPr
      ? `Rounds per PR above ${maxRoundsPerPr} mean fixes keep reopening review. Find the finding type that repeats on the Log page and turn it into guidance.`
      : `Nothing to change: rounds per PR are at or under ${maxRoundsPerPr}.`}
    how="A round is one reviewer pass on a PR; rounds without a PR are left out. A day with no PR or no work sub-agent shows no point.">
    <MachineChart {...chart} title="Review rounds per PR" unit="Rounds" value={daily.roundsPerPr} />
    <MachineChart {...chart} title="Review sub-agents per work sub-agent" unit="Sub-agents" value={daily.reviewPerWork} />
  </Question>
}

const FirstTimeQuestion = ({ days, chart }: Context) => {
  const firstTime = percent(total(days, 'firstTime'), total(days, 'workDelegates'))
  return <Question title="Do sub-agents get it right the first time?"
    answer={<><strong>{wholePercent(firstTime)}</strong> of work sub-agents finished with no follow-up, restart, or cancel.</>}
    todo={firstTime === null ? 'Nothing to read yet: no work sub-agent has started.' : firstTime < minFirstTime
      ? `Under ${minFirstTime}% means briefs are missing something. Open the follow-ups for the lowest day and check what they asked for.`
      : `Nothing to change: at least ${minFirstTime}% finished the first time.`}
    how="A work sub-agent finished the first time when it got no follow-up message, was not restarted, and was not cancelled.">
    <MachineChart {...chart} title="Finished the first time" unit="Percent of work sub-agents" value={daily.firstTime}
      format={(value) => `${Math.round(value)}%`} />
  </Question>
}

const rollingDays = 7
const daysBefore = (date: string, count: number) => new Date(Date.parse(`${date}T12:00:00Z`) - count * 86_400_000).toISOString().slice(0, 10)

// Each machine's corrections and scored prompts over its last seven dates, on every date any machine
// sent, so a quiet day or a day without a row does not break the line. A window never mixes baseline
// days with later days.
const rollingCorrections = (days: Day[]) => [...new Set(days.map(({ machine }) => machine))].flatMap((machine) =>
  [...new Set(days.map(({ date }) => date))].map((date) => {
  const window = days.filter((day) => day.machine === machine && day.date <= date && day.date > daysBefore(date, rollingDays)
    && (day.date < themesFrozen) === (date < themesFrozen))
  return { machine, date, scoredPrompts: total(window, 'scoredPrompts'), corrections: total(window, 'corrections') }
}))

const fieldGuideTodo = ({ hasFieldGuide, scoredShare }: { hasFieldGuide: boolean; scoredShare: number | null }) => {
  if (!hasFieldGuide) return "Turn on the Field Guide section on a client that runs Field Guide's nightly report."
  if (scoredShare === null) return 'No eligible prompts were reported.'
  if (scoredShare < minScoredShare) return `Nightly scoring covered only ${Math.round(scoredShare)}% of prompts. Fix scoring before you read this trend.`
  return 'Nothing to change. Lower is better: watch whether this line falls.'
}

// Its own window: every retained Field Guide date, so the baseline stays in view.
const FieldGuideQuestion = ({ fieldGuide: days, chart }: Context) => {
  const trusted = days.filter((day) => (day.scoredPrompts ?? 0) >= minScored)
  const corrections = percent(total(trusted, 'corrections'), total(trusted, 'scoredPrompts'))
  const hasFieldGuide = days.length > 0
  const scoredShare = percent(total(days, 'scoredPrompts'), total(days, 'fieldGuidePrompts'))
  const answer = !hasFieldGuide ? 'No machine has sent Field Guide counts.' : corrections === null
    ? `No day has ${minScored} scored prompts yet, too few to read.`
    : <>On days with at least {minScored} scored prompts, you corrected the agent <strong>{oneDecimal(corrections)}</strong> times per 100 scored prompts. <a className="analytics-link" href="/field-guide">Check daily coverage</a></>
  const rolling = rollingCorrections(days)
  // The chart starts at its first plotted day, not at the first day the Overview holds.
  const first = rolling.filter((day) => day.scoredPrompts >= minScored).map(({ date }) => date).sort()[0]
  return <Question title="Is Field Guide working?" answer={answer} todo={fieldGuideTodo({ hasFieldGuide, scoredShare })}
    how={`A correction is a prompt where you corrected the agent, as a model scores it each night. Fewer corrections over time suggest that guidance helps, but cannot prove it, because the work changes from day to day. Days before ${frozenDay} are the baseline: the target correction themes were frozen that day from the corrections seen before it, so those days are selected high.`}>
    {first !== undefined && <MachineChart {...chart} days={rolling} dates={[...new Set(days.map(({ date }) => date))].sort().filter((date) => date >= first)}
      labels={[...new Set([...chart.labels, ...days.map(({ machine }) => machine)])]} title="Corrections per 100 scored prompts"
      unit="Corrections per 100 prompts" value={daily.corrections} dateLabel={(date) => (date < themesFrozen ? `${showDate(date)} (baseline)` : showDate(date))}
      note={`Each point is a 7-day rolling rate. ${first < themesFrozen ? `Baseline: days before ${frozenDay}, never mixed with later days. ` : ''}A point with fewer than ${minScored} scored prompts in its 7 days is left out.`} />}
  </Question>
}

const GuidanceQuestion = ({ days, chart }: Context) => <Question title="How often do reviews flag guidance topics?"
  answer={<><strong>{whole.format(total(days, 'preventable'))}</strong> findings matched guidance topics. Guidance cost is unknown.</>}
  todo="Check recurring findings before changing guidance."
  how="Guidance targets four finding types: docs drift, PR claims, phone-width and keyboard checks, and tests without a fix. The hub lacks entry sizes and use counts.">
  <MachineChart {...chart} title="Findings on guidance topics" unit="Findings" value={daily.preventable}
    format={(value) => whole.format(value)} />
</Question>

const WeeklyChanges = ({ days, reviews, weekStart }: Context) => {
  const changes = weeklyChanges(days.filter(({ date }) => date >= weekStart), reviews.week)
  return <section className="analytics-question" aria-labelledby="changes">
    <SectionHeader id="changes" title="What should I change this week?" />
    {changes.length ? <ol className="analytics-changes">
      {changes.map(({ action, detail, why }) => <li key={action}>{action} {detail}<span className="ui-meta">{why}</span></li>)}
    </ol> : <p className="analytics-answer">Nothing is past its threshold this week.</p>}
    <details className="analytics-how">
      <summary>How these are picked</summary>
      <p>Fixed rules over the last seven days: rounds per PR over {maxRoundsPerPr}, a first-time rate under {minFirstTime}%, or a scored share under {minScoredShare}%, ordered by how far past its threshold each one is.</p>
    </details>
  </section>
}

const questions = [TokensQuestion, ReviewQuestion, FirstTimeQuestion, FieldGuideQuestion, GuidanceQuestion, WeeklyChanges]

export const Overview = ({ data: { names, machines, collection, days, fieldGuide, tokens, reviews, weekStart } }: { data: OverviewData }) => {
  const gaps = collection.filter(({ missing }) => missing.length)
  const yesterday = collection.at(-1)!.date
  const stale = machines.filter(({ lastDay }) => lastDay && lastDay < yesterday)
  const first = machines.map(({ firstDay }) => firstDay).sort()[0]
  const dates = collection.map(({ date }) => date).filter((date) => date >= first)
  const today = days.find((day) => day.newTokens !== undefined && day.date > yesterday)?.date
  if (today) dates.push(today)
  const hasCore = days.some((day) => day.newTokens !== undefined)
  const labels = machines.map(({ label }) => label)
  const context = { days, fieldGuide, tokens, reviews, weekStart, chart: { days, dates, labels, names } }
  return <>
    <SectionHeader level={1} title="Overview">
      <StatusLine tone={gaps.length || !hasCore ? 'warning' : 'info'}>
        {gaps.length
          ? `${gaps.length} ${gaps.length === 1 ? 'day has' : 'days have'} missing collection data${stale.length ? ` · ${stale.length} stale ${stale.length === 1 ? 'machine' : 'machines'}` : ''}. Totals use reported days.`
          : hasCore ? `Collection dates run from ${showDate(dates[0])} to ${showDate(dates.at(-1)!)}.` : 'Waiting for the first collection.'}
      </StatusLine>
      {gaps.length > 0 && <details className="analytics-how analytics-coverage">
        <summary>Collection gaps</summary>
        <p>Checking from each machine’s first report through yesterday. A push can resend an older day. Check <code>lastCollect</code> in the client’s <code>status</code> output.</p>
        {stale.map(({ label, lastDay }) => <p key={label}>Stale · {machineName(names, label)} last reported {showDate(lastDay!)}.</p>)}
        <ul>{gaps.slice().reverse().map(({ date, missing }) => <li key={date}>
          <time dateTime={date}>{showDate(date)}</time> · {missing.map((label) => machineName(names, label)).join(', ')}
        </li>)}</ul>
      </details>}
    </SectionHeader>
    {/* The Field Guide question has its own window, so its retained days alone are enough to show it. */}
    {questions.filter((Section) => hasCore || (Section === FieldGuideQuestion && fieldGuide.length > 0))
      .map((Section, index) => <Section key={index} {...context} />)}
    <HubTable title="Machines" empty={machines.length ? undefined : 'Machines appear after they push nightly counts.'}
      columns={['Machine', 'Release (newest day)', 'Last push']}>
      {machines.map(({ label, pushedAt, collectorRelease }) => <TableRow key={label}>
        <TableCell>{machineName(names, label)}</TableCell>
        <TableCell>{collectorRelease === 'unknown' ? 'Unknown' : collectorRelease}</TableCell>
        <TableCell><Timestamp at={pushedAt} /></TableCell>
      </TableRow>)}
    </HubTable>
  </>
}
