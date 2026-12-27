import { LineChart } from '@filipgutica/ui-react/components/line-chart'
import { Sparkline } from '@filipgutica/ui-react/components/sparkline'
import { StatGrid, StatTile } from '@filipgutica/ui-react/components/stat-tile'
import { SectionHeader } from '@filipgutica/ui-react/components/section-header'
import { StatusLine } from '@filipgutica/ui-react/components/status-line'
import { TableCell, TableRow } from '@filipgutica/ui-react/components/table'
import { HubTable, PageHeader, Timestamp, machineName, showDate, whole } from './page-parts'
import type { Names, Period } from './page-parts'

type Machine = { label: string; syncAt: string | null; revision: number | null; highest: boolean; lastDay: string | null }
type Week = { week: string; captures: number; shown: number; notShown: number; unknown: number }
type Day = {
  date: string
  missing: string[]
  reported: number
  eligible?: number
  scored?: number
  captures?: number
  misses?: number
}
export type FieldGuideData = { period: Period; names: Names; machines: Machine[]; weeks: Week[]; daily: Day[] }

const numeric = (label: string) => ({ label, numeric: true as const })
const metrics = [
  ['scored', 'Scored prompts'], ['captures', 'Captures'], ['misses', 'Misses'],
] as const
const count = (value?: number) => value === undefined ? '—' : whole.format(value)
const signed = new Intl.NumberFormat(undefined, { signDisplay: 'exceptZero' })
const complete = (day: Day) => day.reported > 0 && day.missing.length === 0
// Partial totals are evidence, but a smaller reporting population would look like a drop.
const point = (day: Day, key: 'scored' | 'eligible' | 'captures' | 'misses') => complete(day) ? day[key]! : null
const scoringSummary = (scored: number, eligible: number) => eligible
  ? `${count(scored)} of ${count(eligible)} eligible prompts checked (${Math.round(100 * scored / eligible)}%).`
  : 'No eligible prompts reported.'
const range = (days: Day[]) => `${showDate(days[0].date)}–${showDate(days.at(-1)!.date)}`

const Evidence = ({ title, days, names }: { title: string; days: Day[]; names: Names }) => (
  <HubTable title={title} columns={['Day', 'Coverage', numeric('Eligible'), numeric('Scored'), numeric('Captures'), numeric('Misses')]}>
    {days.slice().reverse().map((day) => <TableRow key={day.date}>
      <TableCell><time dateTime={day.date}>{showDate(day.date)}</time></TableCell>
      <TableCell wrap>{!day.reported ? 'Missing' : complete(day) ? 'Complete' : <>
        <span>Partial</span> · missing {day.missing.map((label) => machineName(names, label)).join(', ')}
      </>}</TableCell>
      <TableCell numeric>{count(day.eligible)}</TableCell>
      <TableCell numeric>{count(day.scored)}</TableCell>
      <TableCell numeric>{count(day.captures)}</TableCell>
      <TableCell numeric>{count(day.misses)}</TableCell>
    </TableRow>)}
  </HubTable>
)

const Coverage = ({ machines, yesterday, missing, partial, unscored }: {
  machines: Machine[]
  yesterday: string
  missing: Day[]
  partial: Day[]
  unscored: number
}) => {
  const stale = machines.filter(({ lastDay }) => lastDay && lastDay < yesterday)
  const syncOnly = machines.filter(({ lastDay }) => !lastDay)
  const behind = machines.filter(({ highest, revision }) => revision !== null && !highest)
  return <aside className="analytics-attention" aria-labelledby="coverage">
    <SectionHeader id="coverage" title="Coverage" />
    {stale.length > 0 && <p>Stale counts on {stale.length} of {machines.length} machines. <a href="#sources">Check last dates</a></p>}
    {syncOnly.length > 0 && <p>No nightly counts on {syncOnly.length} of {machines.length} machines. <a href="#sources">Check syncs</a></p>}
    {behind.length > 0 && <p>{behind.length} below the highest reported revision. <a href="#sources">Check revisions</a></p>}
    {unscored > 0 && <p>{count(unscored)} eligible prompts unscored.</p>}
    {missing.length > 0 && <p>Missing · {missing.length > 4 ? `${missing.length} days` : missing.map(({ date }) => showDate(date)).join(', ')}</p>}
    {partial.length > 0 && <p>Partial · {partial.length > 4 ? `${partial.length} days` : partial.map(({ date }) => showDate(date)).join(', ')}</p>}
    <a href="#daily">See daily counts</a>
  </aside>
}

// Each total describes only received rows. Compare only like-for-like windows.
const Dashboard = ({ daily, machines, names, period }: FieldGuideData) => {
  const { size } = period
  const days = daily.slice(-size)
  const prior = daily.slice(-2 * size, -size)
  const measured = days.filter((day) => day.reported)
  const trend = days.map((day) => ({ label: showDate(day.date), eligible: point(day, 'eligible'), scored: point(day, 'scored') }))
  const full = days.filter(complete).length
  const compare = full === size && prior.length === size && prior.every(complete)
  const eligible = measured.reduce((sum, day) => sum + day.eligible!, 0)
  const scored = measured.reduce((sum, day) => sum + day.scored!, 0)
  const missing = days.filter((day) => !day.reported)
  const partial = measured.filter((day) => !complete(day))
  return <>
    <PageHeader title="Field Guide" period={period}>
      <StatusLine tone={full === size ? 'info' : 'warning'}>
        <span role="status">{full === size ? `All ${size} days reported by every machine.`
          : `${missing.length} missing · ${partial.length} partial · ${full} complete days. Totals include partial days. Trends skip them.`}</span>
      </StatusLine>
      <span className="ui-meta">{!prior.length ? 'No earlier period retained.' : compare ? `Compared with ${range(prior)}.` : 'Comparison needs two complete periods.'}</span>
    </PageHeader>
    {measured.length > 0 && <StatGrid>
      {metrics.map(([key, label]) => {
        const total = measured.reduce((sum, day) => sum + day[key]!, 0)
        const change = compare ? total - prior.reduce((sum, day) => sum + day[key]!, 0) : null
        return <StatTile key={key} label={label} value={count(total)} href="#daily"
          context={change === null ? undefined : `${change === 0 ? 'No change' : signed.format(change)} vs prior ${size} days`}>
          {full > 0 && <Sparkline label={`Daily, ${range(days)}`} values={days.map((day) => point(day, key))} />}
        </StatTile>
      })}
    </StatGrid>}
    <p className="analytics-answer"><strong>{measured.length ? scoringSummary(scored, eligible) : 'No counts received.'}</strong> Field Guide looks for corrections you made to the agent. The percentage measures how many eligible prompts it checked overnight.</p>
    <details className="analytics-how">
      <summary>What do scoring, captures and misses mean?</summary>
      <p>A nightly model checks prompts for corrections. It does not grade your writing.</p>
      <p>A capture means Field Guide saved a lasting preference within a day of the correction. A miss means you had to repeat a correction for a preference already on file. The weekly table shows whether the agent had seen it.</p>
    </details>
    <div className="analytics-dashboard">
      {full ? <LineChart title="Prompts checked for corrections" unit="Prompts" categoryLabel="Day"
        series={[{ key: 'eligible', label: 'Eligible' }, { key: 'scored', label: 'Scored' }]}
        data={trend}
        note="The distance between lines is the number still unchecked. A gap means missing or partial reports." />
        : <SectionHeader title="Prompts checked for corrections" meta="No complete days to plot in this period." />}
      <Coverage machines={machines} yesterday={days.at(-1)!.date} missing={missing} partial={partial} unscored={eligible - scored} />
    </div>
    <div id="daily" tabIndex={-1}>
      <Evidence title="Daily counts" days={days} names={names} />
      {prior.length > 0 && <details className="analytics-how">
        <summary>Previous {size} days · {range(prior)}</summary>
        <Evidence title="Previous period" days={prior} names={names} />
      </details>}
      <p className="ui-meta">A dash means no counts. Coverage includes sync-only machines. Days before a machine’s first report also count as missing here. Misses combine all three weekly categories.</p>
    </div>
  </>
}

export const FieldGuide = ({ data }: { data: FieldGuideData }) => {
  const { names, machines, weeks } = data
  if (!machines.length) return <PageHeader title="Field Guide" period={data.period}>
    <StatusLine tone="info">No machine has sent Field Guide counts.</StatusLine>
  </PageHeader>
  return <>
    <Dashboard {...data} />
    <div id="sources" tabIndex={-1}>
      <HubTable title="Machines" columns={['Machine', 'Last counts', 'Last sync', numeric('Revision'), 'Highest']}>
        {machines.map(({ label, lastDay, syncAt, revision, highest }) => <TableRow key={label}>
          <TableCell>{machineName(names, label)}</TableCell>
          <TableCell>{lastDay ? showDate(lastDay) : 'No counts'}</TableCell>
          <TableCell>{syncAt ? <Timestamp at={syncAt} /> : '—'}</TableCell>
          <TableCell numeric>{revision ?? '—'}</TableCell>
          <TableCell>{revision === null ? '—' : highest ? 'Yes' : 'No'}</TableCell>
        </TableRow>)}
      </HubTable>
    </div>
    <HubTable title="Captures and misses by week" empty={weeks.length ? undefined : 'No nightly counts for these dates.'}
      columns={['Week', numeric('Captures'), numeric('Missed, shown'), numeric('Missed, not shown'), numeric('Missed, unknown')]}>
      {weeks.map(({ week, captures, shown, notShown, unknown }) => <TableRow key={week}>
        <TableCell>{week.slice(5)}</TableCell>
        <TableCell numeric>{captures}</TableCell>
        <TableCell numeric>{shown}</TableCell>
        <TableCell numeric>{notShown}</TableCell>
        <TableCell numeric>{unknown}</TableCell>
      </TableRow>)}
    </HubTable>
  </>
}
