import { useId, useState } from 'react'
import { LineChart } from '@filipgutica/ui-react/components/line-chart'
import type { ChartRow, ChartSeries } from '@filipgutica/ui-react/components/line-chart'
import { SectionHeader } from '@filipgutica/ui-react/components/section-header'
import { StackedBarChart } from '@filipgutica/ui-react/components/stacked-bar-chart'
import { StatusLine } from '@filipgutica/ui-react/components/status-line'
import { TableCell, TableRow } from '@filipgutica/ui-react/components/table'
import { HubTable, Timestamp } from './page-parts'
import './analytics.css'

type Source = 'personal' | 'work'
type TokenCount = { model: string; main: number; child: number }
type Excluded = { opening: number; 'outside-sources': number }
type Week = {
  machine: string
  week: string
  prompts: number
  eligiblePrompts: number
  followUpsPerWork: number | null
  reviews: { rounds: number; prs: number; roundsPerSolRun: number | null }
  escaped: { week: string; fixes: number; reviewed: number; pending: number } | null
  tokens: Record<Source, TokenCount[]>
}
export type OverviewData = {
  machines: { label: string; pushedAt: string; guidance: string }[]
  weeks: Week[]
}
type Activity = {
  date: string
  machine: string
  kind: 'session' | 'review-round' | 'delegate' | 'prompt'
  counts: Record<string, number | null>
}
export type LogData = {
  activity: Activity[]
  nights: { night: string; machines: number }[]
  exclusions: { machine: string; opening: number; outsideSources: number }[]
}
type ReportMachine = {
  machine: string
  sessions: number
  prompts: number
  eligiblePrompts: number
  excluded: Excluded
  reviewRounds: number
  workDelegates: number
  reviewDelegates: number
  followUps: number
}
type Report = { date: string; week: string; night: string; publishedAt: string; machines: ReportMachine[] }
export type ReportData = { reports: Report[] }

const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 })
const whole = new Intl.NumberFormat()
const day = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' })
const showDay = (date: string) => day.format(new Date(`${date}T12:00:00Z`))
const weekLabel = (week: string) => week.slice(5)
const countLabel = (count: number, label: string) => `${whole.format(count)} ${label}${count === 1 ? '' : 's'}`
const numeric = (label: string) => ({ label, numeric: true as const })

const Filter = ({ label, value, choices, change }: {
  label: string
  value: string
  choices: ReadonlyArray<readonly [string, string]>
  change: (value: string) => void
}) => {
  const id = useId()
  return <div className="analytics-filter"><label htmlFor={id}>{label}</label>
    <select id={id} value={value} onChange={(event) => change(event.target.value)}>
      {choices.map(([key, text]) => <option key={key} value={key}>{text}</option>)}
    </select>
  </div>
}

const seriesKeys = ['first', 'second', 'third'] as const
type MachineSeries = typeof seriesKeys[number]

const chartRows = ({ weeks, labels, value }: {
  weeks: Week[]
  labels: string[]
  value: (row: Week) => number | null
}): ChartRow<MachineSeries>[] => {
  // Series keys are generated locally so a label such as "label" cannot replace an x-axis field.
  const byWeek = new Map<string, ChartRow<MachineSeries>>()
  for (const row of weeks) {
    const point = byWeek.get(row.week) ?? { label: weekLabel(row.week) }
    point[seriesKeys[labels.indexOf(row.machine)]] = value(row)
    byWeek.set(row.week, point)
  }
  return [...byWeek.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, row]) => row)
}

const promptVolume = (row: Week) => row.eligiblePrompts
const followUps = (row: Week) => row.followUpsPerWork
const solRounds = (row: Week) => row.reviews.roundsPerSolRun
const countSeries = [
  ['Eligible prompts', promptVolume, 'Prompts'],
  ['Follow-ups per work delegate', followUps, 'Follow-ups per delegate'],
  ['Review rounds per Sol run', solRounds, 'Rounds per run'],
] as const

const OverviewTrends = ({ weeks, labels }: { weeks: Week[]; labels: string[] }) => (
  <div className="analytics-grid">
    {countSeries.map(([title, value, unit]) => (
      <div key={title} className="analytics-chart-group">
        {labels.filter((_, index) => index % 3 === 0).map((first, group) => {
          const machines = labels.slice(group * 3, group * 3 + 3)
          const series = machines.map((label, index) => ({ key: seriesKeys[index], label }))
          const rows = chartRows({ weeks: weeks.filter((row) => machines.includes(row.machine)), labels: machines, value })
          return <LineChart key={first} title={labels.length > 3 ? `${title} (${machines.join(', ')})` : title}
            series={series} data={rows} unit={unit} categoryLabel="Week" />
        })}
      </div>
    ))}
  </div>
)

const tokenSeries: ChartSeries<'main' | 'child'>[] = [{ key: 'main', label: 'Main' }, { key: 'child', label: 'Delegate' }]
const tokenCounts = (row: Week, source: string) => source === 'personal' || source === 'work'
  ? row.tokens[source] : [...row.tokens.personal, ...row.tokens.work]

const TokenCharts = ({ labels, weeks, source }: { labels: string[]; weeks: Week[]; source: string }) => (
  <section className="memory-section" aria-labelledby="tokens-by-model">
    <SectionHeader id="tokens-by-model" title="Tokens by model" />
    <div className="analytics-grid">
      {labels.map((label) => {
        const machineWeeks = weeks.filter((row) => row.machine === label).sort((a, b) => a.week.localeCompare(b.week))
        const usage = machineWeeks.map((row) => tokenCounts(row, source))
        const totals = usage.map((models, index) => ({
          label: weekLabel(machineWeeks[index].week),
          main: models.reduce((sum, each) => sum + each.main, 0),
          child: models.reduce((sum, each) => sum + each.child, 0),
        }))
        const latest = new Map<string, number>()
        for (const { model, main, child } of usage.at(-1) ?? []) latest.set(model, (latest.get(model) ?? 0) + main + child)
        const models = [...latest].sort((a, b) => b[1] - a[1])
        return <div className="analytics-chart-group" key={label}>
          <StackedBarChart title={label} headingLevel={3} data={usage.some((entries) => entries.length) ? totals : []} series={tokenSeries}
            categoryLabel="Week" unit="Tokens" formatValue={(value) => compact.format(value)} />
          {models.length > 0 && <ul aria-label={`Latest week by model for ${label}`} className="analytics-models">
            {models.map(([model, total]) => <li key={model}><span>{model}</span><strong>{compact.format(total)}</strong></li>)}
          </ul>}
        </div>
      })}
    </div>
  </section>
)

export const Overview = ({ data: { machines, weeks } }: { data: OverviewData }) => {
  const [machine, setMachine] = useState('')
  const [source, setSource] = useState('all')
  const labels = machines.map(({ label }) => label).filter((label) => machine === '' || label === machine)
  const latest = weeks.map(({ week }) => week).sort().at(-1)
  const latestWeeks = new Map(weeks.filter((row) => row.week === latest).map((row) => [row.machine, row]))
  const escaped = labels.flatMap((label) => {
    const row = latestWeeks.get(label)
    return row?.escaped ? [{ machine: label, ...row.escaped }] : []
  })
  return <>
    <SectionHeader level={1} title="Overview">
      <StatusLine tone={machines.length ? 'info' : 'warning'}>
        {machines.length ? `${countLabel(machines.length, 'machine')} reporting. Prompts are counts only.` : 'Waiting for the first push.'}
      </StatusLine>
    </SectionHeader>
    {machines.length > 0 && <>
      <div className="analytics-filters">
        <Filter label="Machine" value={machine} change={setMachine} choices={[['', 'All machines'], ...machines.map(({ label }) => [label, label] as const)]} />
        <Filter label="Source" value={source} change={setSource} choices={[['all', 'All token sources'], ['personal', 'Personal'], ['work', 'Work']]} />
      </div>
      <OverviewTrends weeks={weeks} labels={labels} />
      {escaped.length > 0 && <p className="ui-meta">Escaped fixes in {latest && weekLabel(latest)}. {escaped.map(({ machine, fixes, reviewed }) =>
        `${machine}: ${fixes} fixes across ${reviewed} reviewed PRs`).join('. ')}.</p>}
      <TokenCharts labels={labels} weeks={weeks} source={source} />
    </>}
    <HubTable title={latest ? `Machines in ${weekLabel(latest)}` : 'Machines'}
      empty={machines.length ? undefined : 'Machines appear after they push nightly counts.'}
      columns={['Machine', 'Guidance revision', numeric('Eligible prompts'), numeric('Reviewed PRs'), numeric('Review rounds'), 'Last push']}>
      {machines.map(({ label, pushedAt, guidance }) => (
        <TableRow key={label}>
          <TableCell>{label}</TableCell>
          <TableCell>{guidance === 'unknown' ? 'Unknown' : guidance.slice(0, 12)}</TableCell>
          <TableCell numeric>{latestWeeks.get(label)?.eligiblePrompts ?? '—'}</TableCell>
          <TableCell numeric>{latestWeeks.get(label)?.reviews.prs ?? '—'}</TableCell>
          <TableCell numeric>{latestWeeks.get(label)?.reviews.rounds ?? '—'}</TableCell>
          <TableCell><Timestamp at={pushedAt} /></TableCell>
        </TableRow>
      ))}
    </HubTable>
  </>
}

const kinds = {
  session: 'Session',
  'review-round': 'Review round',
  delegate: 'Delegate',
  prompt: 'Prompt',
}
const activityDetail = ({ kind, counts }: Activity) => {
  switch (kind) {
    case 'session': return `${countLabel(counts.prompts ?? 0, 'prompt')}, ${countLabel(counts.turns ?? 0, 'turn')}`
    case 'review-round': return `Round ${counts.round}, ${countLabel(counts.blockers ?? 0, 'blocker')}, ${counts.should} should-fix`
    case 'delegate': return countLabel(counts.restarts ?? 0, 'restart')
    case 'prompt': {
      const { shared, project } = counts
      if (shared != null && project != null) return `${shared} shared, ${project} project guidance records`
      if (shared != null) return countLabel(shared, 'shared guidance record')
      if (project != null) return countLabel(project, 'project guidance record')
      return 'Guidance counts unavailable'
    }
  }
}

export const Log = ({ data }: { data: LogData }) => {
  const [kind, setKind] = useState('all')
  const rows = data.activity.filter((row) => kind === 'all' || kind === row.kind)
  return <>
    <SectionHeader level={1} title="Log">
      <StatusLine tone="info">Recent activity from the machines that pushed counts.</StatusLine>
    </SectionHeader>
    <div className="analytics-filters">
      <Filter label="Show" value={kind} change={setKind} choices={[['all', 'All activity'], ...Object.entries(kinds)]} />
    </div>
    <HubTable title="Recent activity" empty={rows.length ? undefined : 'No activity for this selection.'}
      columns={['When', 'Machine', 'Kind', 'Detail']}>
      {rows.map((row, index) => <TableRow key={index}>
        <TableCell><time dateTime={row.date}>{showDay(row.date)}</time></TableCell>
        <TableCell>{row.machine}</TableCell>
        <TableCell>{kinds[row.kind]}</TableCell>
        <TableCell wrap>{activityDetail(row)}<span className="ui-meta analytics-counts-only">Counts only</span></TableCell>
      </TableRow>)}
    </HubTable>
    <HubTable title="Nightly runs" empty={data.nights.length ? undefined : 'No morning report has been published.'}
      columns={['Night', numeric('Machines reporting')]}>
      {data.nights.map(({ night, machines }) => <TableRow key={night}>
        <TableCell><time dateTime={night}>{showDay(night)}</time></TableCell><TableCell numeric>{machines}</TableCell>
      </TableRow>)}
    </HubTable>
    <HubTable title="Excluded sessions in the last seven days" empty={data.exclusions.length ? undefined : 'No session counts received.'}
      columns={['Machine', numeric('Outside sources'), numeric('Opening only')]}>
      {data.exclusions.map(({ machine, outsideSources, opening }) => <TableRow key={machine}>
        <TableCell>{machine}</TableCell><TableCell numeric>{outsideSources}</TableCell><TableCell numeric>{opening}</TableCell>
      </TableRow>)}
    </HubTable>
  </>
}

const reportCounts = (row: ReportMachine) => [
  `${countLabel(row.sessions, 'session')}, ${whole.format(row.eligiblePrompts)} of ${whole.format(row.prompts)} typed prompts eligible`,
  `${countLabel(row.reviewRounds, 'review round')}, ${countLabel(row.workDelegates, 'work delegate')}, ${countLabel(row.reviewDelegates, 'review delegate')}, ${countLabel(row.followUps, 'follow-up')}`,
  ...(row.excluded.opening + row.excluded['outside-sources'] > 0
    ? [`Excluded ${row.excluded.opening} opening-only and ${row.excluded['outside-sources']} outside sources`]
    : []),
]

const reportLines = ({ night, date, machines }: Report) => [
  `Field Guide morning report for ${showDay(night)}`,
  `Activity on ${showDay(date)}`,
  ...machines.flatMap((machine) => [machine.machine, ...reportCounts(machine)]),
  ...(machines.length ? [] : ['No machines sent counts for this report.']),
]

const downloadReports = (reports: Report[], week: string) => {
  const href = URL.createObjectURL(new Blob([JSON.stringify(reports, null, 2)], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = href
  link.download = `field-guide-${week}.json`
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(href), 1000)
}

const ReportEntry = ({ report }: { report: Report }) => (
  <article className="memory-section" aria-labelledby={`report-${report.night}`}>
    <SectionHeader id={`report-${report.night}`} title={showDay(report.night)}
      meta={<>Activity on {showDay(report.date)} · Published <Timestamp at={report.publishedAt} /></>} />
    {report.machines.length === 0 ? <p className="ui-meta">No machines sent counts for this report.</p> : (
      <ul className="analytics-report-list">
        {report.machines.map((row) => <li key={row.machine}>
          <strong>{row.machine}</strong>
          {reportCounts(row).map((line) => <span key={line}>{line}</span>)}
        </li>)}
      </ul>
    )}
  </article>
)

export const Reports = ({ data: { reports } }: { data: ReportData }) => {
  const weeks = [...new Set(reports.map(({ week }) => week))]
  const [week, setWeek] = useState(weeks[0] ?? '')
  const [copy, setCopy] = useState('')
  const visible = reports.filter((report) => report.week === week)
  const copyReport = async () => {
    try {
      await navigator.clipboard.writeText(visible.map((report) => reportLines(report).join('\n')).join('\n\n'))
      setCopy('Copied report text.')
    } catch {
      setCopy('Could not copy the report. Try Download JSON.')
    }
  }
  return <>
    <SectionHeader level={1} title="Reports">
      <StatusLine tone="info">{reports.length ? 'One morning report for all machines.' : 'No morning reports yet.'}</StatusLine>
    </SectionHeader>
    {weeks.length > 0 && <>
      <div className="analytics-filters">
        <Filter label="Week" value={week} change={(value) => { setWeek(value); setCopy('') }}
          choices={weeks.map((key) => [key, `${key.slice(0, 4)} · ${weekLabel(key)}`])} />
        <button className="analytics-control" type="button" onClick={copyReport}>Copy report text</button>
        <button className="analytics-control" type="button" onClick={() => downloadReports(visible, week)}>Download JSON</button>
      </div>
      {copy && <p className="ui-meta" role="status">{copy}</p>}
      <div className="analytics-reports">{visible.map((report) => <ReportEntry key={report.night} report={report} />)}</div>
    </>}
  </>
}
