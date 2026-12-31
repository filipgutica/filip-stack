import { useState } from 'react'
import { Button, SectionHeader, StatusLine } from '@filipgutica/react-ui'
import { Filter, PageHeader, Timestamp, machineName, quantity as countLabel, showDay, whole } from './page-parts'
import type { Names, Period } from './page-parts'

type Excluded = { opening: number; 'outside-sources': number }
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

const weekLabel = (week: string) => week.slice(5)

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
        <Button variant="secondary" onClick={copyReport}>Copy report text</Button>
        <Button variant="secondary" onClick={() => downloadReports(visible, week)}>Download JSON</Button>
      </div>
      {copy && <p className="analytics-meta" role="status">{copy}</p>}
      <div className="analytics-reports">{visible.map((report) => <ReportEntry key={report.night} report={report} names={names} />)}</div>
    </>}
  </>
}
