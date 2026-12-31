import { Card, CardActions, CardBody, CardHeader, CardTitle, Change, InfoTip, SegmentedControl, Sparkline, StatTile, StatTiles, StatusLine } from '@filipgutica/react-ui'
import { LineChart } from '@filipgutica/react-ui/charts'
import { DataRows, LinkButton, PageHeader, Records, Timestamp, machineName, numeric, quantity, revealPanel, showDate, useSelection, whole } from './page-parts'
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

const metrics = {
  scored: { label: 'Checked prompts', chart: 'Prompts checked for corrections', unit: 'Prompts', series: [{ key: 'eligible', label: 'Eligible' }, { key: 'scored', label: 'Checked' }], note: 'The distance between the lines is still unchecked. ' },
  captures: { label: 'Captures', chart: 'Captures per day', unit: 'Captures', series: [{ key: 'captures', label: 'Captures' }], note: '' },
  misses: { label: 'Misses', chart: 'Misses per day', unit: 'Misses', series: [{ key: 'misses', label: 'Misses' }], note: '' },
} as const
type Field = 'scored' | 'eligible' | 'captures' | 'misses'
const keys = Object.keys(metrics) as (keyof typeof metrics)[]
const count = (value?: number) => value === undefined ? '—' : whole.format(value)
const complete = (day: Day) => day.reported > 0 && day.missing.length === 0
// Partial totals are evidence, but a smaller reporting population would look like a drop.
const point = (day: Day, key: Field) => complete(day) ? day[key]! : null
const range = (days: Day[]) => `${showDate(days[0].date)}–${showDate(days.at(-1)!.date)}`

const Evidence = ({ title, days, names }: { title: string; days: Day[]; names: Names }) => (
  <DataRows label={title} columns={['Day', 'Coverage', numeric('Eligible'), numeric('Checked'), numeric('Captures'), numeric('Misses')]}>
    {days.slice().reverse().map((day) => <tr key={day.date}>
      <th scope="row"><time dateTime={day.date}>{showDate(day.date)}</time></th>
      <td>{!day.reported ? 'Missing' : complete(day) ? 'Complete' : <>
        <span>Partial</span> · missing {day.missing.map((label) => machineName(names, label)).join(', ')}
      </>}</td>
      <td data-numeric>{count(day.eligible)}</td>
      <td data-numeric>{count(day.scored)}</td>
      <td data-numeric>{count(day.captures)}</td>
      <td data-numeric>{count(day.misses)}</td>
    </tr>)}
  </DataRows>
)

const Weeks = ({ weeks }: { weeks: Week[] }) => (
  <Records title="Captures and misses by week">
    {weeks.length ? <DataRows label="Captures and misses by week" columns={['Week', numeric('Captures'), numeric('Missed, shown'), numeric('Missed, not shown'), numeric('Missed, unknown')]}>
      {weeks.map(({ week, captures, shown, notShown, unknown }) => <tr key={week}>
        <th scope="row">{week.slice(5)}</th>
        <td data-numeric>{captures}</td>
        <td data-numeric>{shown}</td>
        <td data-numeric>{notShown}</td>
        <td data-numeric>{unknown}</td>
      </tr>)}
    </DataRows> : <p>No nightly counts for these dates.</p>}
  </Records>
)

const Machines = ({ machines, names }: { machines: Machine[]; names: Names }) => (
  <Records title="Machines">
    <DataRows label="Machines" columns={['Machine', 'Last counts', 'Last sync', numeric('Revision'), 'Highest']}>
      {machines.map(({ label, lastDay, syncAt, revision, highest }) => <tr key={label}>
        <th scope="row">{machineName(names, label)}</th>
        <td>{lastDay ? showDate(lastDay) : 'No counts'}</td>
        <td>{syncAt ? <Timestamp at={syncAt} /> : '—'}</td>
        <td data-numeric>{revision ?? '—'}</td>
        <td>{revision === null ? '—' : highest ? 'Yes' : 'No'}</td>
      </tr>)}
    </DataRows>
  </Records>
)

const views = { trend: 'Chart', counts: 'Counts', weeks: 'Weeks', machines: 'Machines' } as const
type View = keyof typeof views
const viewIds = Object.keys(views) as View[]

const Coverage = ({ machines, days, full, missing, partial, open }: {
  machines: Machine[]; days: Day[]; full: number; missing: Day[]; partial: Day[]; open: (view: View) => void
}) => {
  const yesterday = days.at(-1)!.date
  const stale = machines.filter(({ lastDay }) => lastDay && lastDay < yesterday)
  const syncOnly = machines.filter(({ lastDay }) => !lastDay)
  const behind = machines.filter(({ highest, revision }) => revision !== null && !highest)
  const daily = () => open('counts')
  const sources = () => open('machines')
  const dates = (list: Day[]) => list.length > 4 ? '' : `: ${list.map(({ date }) => showDate(date)).join(', ')}`
  return <aside className="analytics-attention" aria-labelledby="coverage">
    <h3 id="coverage">Coverage</h3>
    <p>{full} of {days.length} days complete</p>
    {partial.length > 0 && <LinkButton onClick={daily}>{quantity(partial.length, 'partial day')}{dates(partial)}</LinkButton>}
    {missing.length > 0 && <LinkButton onClick={daily}>{quantity(missing.length, 'missing day')}{dates(missing)}</LinkButton>}
    {stale.length > 0 && <LinkButton onClick={sources}>Stale counts on {stale.length} of {machines.length} machines</LinkButton>}
    {syncOnly.length > 0 && <LinkButton onClick={sources}>No nightly counts on {syncOnly.length} of {machines.length} machines</LinkButton>}
    {behind.length > 0 && <LinkButton onClick={sources}>{behind.length} below the highest reported revision</LinkButton>}
  </aside>
}

const total = (list: Day[], key: Field) => list.reduce((sum, day) => sum + day[key]!, 0)
const checkedShare = (measured: Day[]) => {
  const eligible = total(measured, 'eligible')
  return eligible ? `${Math.round((100 * total(measured, 'scored')) / eligible)}% of ${count(eligible)} eligible` : 'No eligible prompts'
}
// `prior` is null when the two periods cannot be compared.
const contextOf = (key: typeof keys[number], measured: Day[], prior: Day[] | null) => {
  const change = prior && total(measured, key) - total(prior, key)
  const comparison = change === null ? '' : `${change === 0 ? 'No change ' : ''}vs prior ${prior!.length} days`
  const direction = change && change > 0 ? 'up' : 'down'
  // Fewer misses is better. More checks or captures is neither.
  const shift = change ? <Change direction={direction} tone={key !== 'misses' ? 'neutral' : direction === 'down' ? 'good' : 'bad'}>{count(Math.abs(change))}</Change> : undefined
  return { change: shift, context: [comparison, key === 'scored' && checkedShare(measured)].filter(Boolean).join(', ') || undefined }
}

const Reported = ({ size, full, received, prior, compare }: { size: number; full: number; received: number; prior: Day[]; compare: boolean }) => (
  <StatusLine tone={full === size ? 'info' : 'warning'}>
    {full === size ? `All ${size} days reported by every machine.`
      : received ? 'Totals include partial days. Trends skip them.' : 'No counts received.'}
    {' '}<span className="analytics-meta">{!prior.length ? 'No earlier period retained.' : compare ? `Compared with ${range(prior)}.` : 'Comparison needs two complete periods.'}</span>
  </StatusLine>
)

// Each total describes only received rows. Compare only like-for-like windows.
const Dashboard = ({ daily, machines, names, period, weeks }: FieldGuideData) => {
  const { selection, select, hash } = useSelection()
  const { size } = period
  const days = daily.slice(-size)
  const prior = daily.slice(-2 * size, -size)
  const measured = days.filter((day) => day.reported)
  const full = days.filter(complete).length
  const compare = full === size && prior.length === size && prior.every(complete)
  const missing = days.filter((day) => !day.reported)
  const partial = measured.filter((day) => !complete(day))
  const selected = keys.find((key) => key === selection.metric) ?? 'scored'
  const { chart, label, unit, series, note } = metrics[selected]
  const view = viewIds.find((id) => id === selection.view) ?? 'trend'
  // An exception opens its evidence and moves there.
  const open = (next: View) => {
    select({ metric: selected, view: next })
    document.getElementById('trend')?.focus()
  }
  return <>
    <PageHeader title="Field Guide" period={period} hash={hash}>
      <Reported {...{ size, full, received: measured.length, prior, compare }} />
    </PageHeader>
    {measured.length > 0 && <StatTiles className="analytics-tiles" role="group" aria-label="Metrics">
      {keys.map((key) => <StatTile key={key} label={metrics[key].label} value={count(total(measured, key))} {...contextOf(key, measured, compare ? prior : null)}
        current={key === selected} onClick={() => {
          select({ metric: key })
          requestAnimationFrame(() => revealPanel('trend'))
        }}
        trend={full > 0 && <Sparkline hideLabel kind="bar" label={`Daily, ${range(days)}`} values={days.map((day) => point(day, key))} />} />)}
    </StatTiles>}
    <section id="trend" tabIndex={-1} aria-labelledby="trend-title">
      <Card>
        <CardHeader>
          <div className="analytics-titled">
            <CardTitle asChild><h2 id="trend-title">{label}</h2></CardTitle>
            <InfoTip label="About these counts">
              <p>Field Guide looks for corrections you made to the agent. A nightly model checks prompts for them. The percentage measures how many eligible prompts it checked. It does not grade your writing.</p>
              <p>A capture means Field Guide saved a lasting preference within a day of the correction. A miss means you had to repeat a correction for a preference already on file, so fewer are better. The weekly table shows whether the agent had seen it.</p>
            </InfoTip>
          </div>
          <CardActions>
            <SegmentedControl variant="plain" size="sm" label="View" value={view} onValueChange={(next) => select({ metric: selected, view: next })}
              items={viewIds.map((id) => ({ value: id, label: views[id] }))} />
          </CardActions>
        </CardHeader>
        {view === 'trend' && <CardBody className="analytics-plot">
          {full ? <LineChart key={selected} title={chart} headingLevel={3} unit={unit} categoryLabel="Day" series={series}
            data={days.map((day) => ({ label: showDate(day.date), eligible: point(day, 'eligible'), scored: point(day, 'scored'), captures: point(day, 'captures'), misses: point(day, 'misses') }))}
            note={`${note}A gap means missing or partial reports.`} />
            : <p className="analytics-meta">No complete days to plot in this period.</p>}
          <Coverage {...{ machines, days, full, missing, partial, open }} />
        </CardBody>}
        {view === 'counts' && <CardBody className="analytics-panel">
          <Records title="Daily counts">
            <Evidence title="Daily counts" days={days} names={names} />
            <p>A dash means no counts. Coverage includes sync-only machines. Days before a machine’s first report also count as missing here. Misses combine all three weekly categories.</p>
          </Records>
          {prior.length > 0 && <Records title={`Previous ${size} days, ${range(prior)}`}><Evidence title="Previous period" days={prior} names={names} /></Records>}
        </CardBody>}
        {view === 'weeks' && <CardBody><Weeks weeks={weeks} /></CardBody>}
        {view === 'machines' && <CardBody><Machines machines={machines} names={names} /></CardBody>}
      </Card>
    </section>
  </>
}

export const FieldGuide = ({ data }: { data: FieldGuideData }) => data.machines.length ? <Dashboard {...data} />
  : <PageHeader title="Field Guide" period={data.period}>
    <StatusLine tone="info">No machine has sent Field Guide counts.</StatusLine>
  </PageHeader>
