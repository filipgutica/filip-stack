import { useId, useState } from 'react'
import { Button, SectionHeader, StatusLine } from '@filipgutica/react-ui'
import { PageHeader, HubTable, Timestamp, machineName, numeric, quantity as countLabel, whole } from './page-parts'
import type { Names, Period } from './page-parts'

type Excluded = { opening: number; 'outside-sources': number }
type Activity = {
  date: string
  machine: string
  kind: 'session' | 'review-round' | 'delegate'
  counts: Record<string, number | null>
}
export type LogData = {
  names: Names
  period: Period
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
export type ReportData = { period: Period; names: Names; reports: Report[] }

const day = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' })
const showDay = (date: string) => day.format(new Date(`${date}T12:00:00Z`))
const weekLabel = (week: string) => week.slice(5)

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

const kinds = {
  session: 'Session',
  'review-round': 'Review round',
  delegate: 'Delegate',
}
const activityDetail = ({ kind, counts }: Activity) => {
  switch (kind) {
    case 'session': return `${countLabel(counts.prompts ?? 0, 'prompt')}, ${countLabel(counts.turns ?? 0, 'turn')}`
    case 'review-round': return `Round ${counts.round}, ${countLabel(counts.blockers ?? 0, 'blocker')}, ${counts.should} should-fix`
    case 'delegate': return countLabel(counts.restarts ?? 0, 'restart')
  }
}

const pageRows = 25

export const Log = ({ data }: { data: LogData }) => {
  const [kind, setKind] = useState('all')
  const [limit, setLimit] = useState(pageRows)
  const rows = data.activity.filter((row) => kind === 'all' || kind === row.kind)
  return <>
    <PageHeader title="Log" period={data.period}>
      <StatusLine tone="info">Up to 100 recent entries per machine and activity type.</StatusLine>
    </PageHeader>
    <div className="analytics-filters">
      <Filter label="Show" value={kind} change={(value) => { setKind(value); setLimit(pageRows) }} choices={[['all', 'All activity'], ...Object.entries(kinds)]} />
    </div>
    <HubTable title="Recent activity" empty={rows.length ? undefined : 'No activity for this selection.'}
      columns={['When', 'Machine', 'Kind', 'Detail']}>
      {rows.slice(0, limit).map((row, index) => <tr key={index}>
        <th scope="row" id={`entry-${index}`} tabIndex={-1}><time dateTime={row.date}>{showDay(row.date)}</time></th>
        <td>{machineName(data.names, row.machine)}</td>
        <td>{kinds[row.kind]}</td>
        <td>{activityDetail(row)}<span className="analytics-meta analytics-counts-only">Counts only</span></td>
      </tr>)}
    </HubTable>
    {rows.length > pageRows && <div className="analytics-more">
      <span className="analytics-meta" role="status">Showing {whole.format(Math.min(limit, rows.length))} of {whole.format(rows.length)} entries</span>
      {limit < rows.length && <Button variant="secondary" size="sm" onClick={() => {
        setLimit(limit + 4 * pageRows)
        // The button goes with the last rows, so focus moves to the first new one.
        requestAnimationFrame(() => document.getElementById(`entry-${limit}`)?.focus())
      }}>Show {whole.format(Math.min(4 * pageRows, rows.length - limit))} more</Button>}
    </div>}
    <HubTable title="Nightly runs" empty={data.nights.length ? undefined : 'No morning reports for these activity dates.'}
      columns={['Night', numeric('Machines reporting')]}>
      {data.nights.map(({ night, machines }) => <tr key={night}>
        <th scope="row"><time dateTime={night}>{showDay(night)}</time></th><td data-numeric>{machines}</td>
      </tr>)}
    </HubTable>
    <HubTable title="Excluded sessions in this period" empty={data.exclusions.length ? undefined : 'No session counts received.'}
      columns={['Machine', numeric('Outside sources'), numeric('Opening only')]}>
      {data.exclusions.map(({ machine, outsideSources, opening }) => <tr key={machine}>
        <th scope="row">{machineName(data.names, machine)}</th><td data-numeric>{outsideSources}</td><td data-numeric>{opening}</td>
      </tr>)}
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

const reportLines = ({ night, date, machines }: Report, names: Names) => [
  `Workflow Analytics report for ${showDay(night)}`,
  `Activity on ${showDay(date)}`,
  ...machines.flatMap((machine) => [machineName(names, machine.machine), ...reportCounts(machine)]),
  ...(machines.length ? [] : ['No machines sent counts for this report.']),
]

const downloadReports = (reports: Report[], week: string) => {
  const href = URL.createObjectURL(new Blob([JSON.stringify(reports, null, 2)], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = href
  link.download = `workflow-analytics-${week}.json`
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(href), 1000)
}

const ReportEntry = ({ report, names }: { report: Report; names: Names }) => (
  <article aria-labelledby={`report-${report.night}`}>
    <SectionHeader id={`report-${report.night}`} title={showDay(report.night)}
      meta={<>Activity on {showDay(report.date)} · Published <Timestamp at={report.publishedAt} /></>} />
    {report.machines.length === 0 ? <p className="analytics-meta">No machines sent counts for this report.</p> : (
      <ul className="analytics-report-list">
        {report.machines.map((row) => <li key={row.machine}>
          <strong>{machineName(names, row.machine)}</strong>
          {reportCounts(row).map((line) => <span key={line}>{line}</span>)}
        </li>)}
      </ul>
    )}
  </article>
)

export const Reports = ({ data: { names, reports, period } }: { data: ReportData }) => {
  const weeks = [...new Set(reports.map(({ week }) => week))]
  const [week, setWeek] = useState(weeks[0] ?? '')
  const [copy, setCopy] = useState('')
  const visible = reports.filter((report) => report.week === week)
  const copyReport = async () => {
    try {
      await navigator.clipboard.writeText(visible.map((report) => reportLines(report, names).join('\n')).join('\n\n'))
      setCopy('Copied report text.')
    } catch {
      setCopy('Could not copy the report. Try Download JSON.')
    }
  }
  return <>
    <PageHeader title="Reports" period={period}>
      <StatusLine tone="info">{reports.length ? 'Weeks and downloads include only the selected activity dates.' : 'No reports for these activity dates.'}</StatusLine>
    </PageHeader>
    {weeks.length > 0 && <>
      <div className="analytics-filters">
        <Filter label="Week" value={week} change={(value) => { setWeek(value); setCopy('') }}
          choices={weeks.map((key) => [key, `${key.slice(0, 4)} · ${weekLabel(key)}`])} />
        <button className="analytics-control" type="button" onClick={copyReport}>Copy report text</button>
        <button className="analytics-control" type="button" onClick={() => downloadReports(visible, week)}>Download JSON</button>
      </div>
      {copy && <p className="analytics-meta" role="status">{copy}</p>}
      <div className="analytics-reports">{visible.map((report) => <ReportEntry key={report.night} report={report} names={names} />)}</div>
    </>}
  </>
}
