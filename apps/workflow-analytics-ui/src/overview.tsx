import { Card, CardActions, CardBody, CardHeader, CardTitle, SegmentedControl, Sparkline, StatTile, StatTiles, StatusLine } from '@filipgutica/react-ui'
import { LineChart, StackedBarChart } from '@filipgutica/react-ui/charts'
import type { ChartRow } from '@filipgutica/react-ui/charts'
import { useRef, useState } from 'react'
import { CoverageCard, CoverageSheet, gapsPanel, staleMachines } from './coverage'
import { DataRows, Disclosure, Facts, LinkButton, PageHeader, machineName, quantity, revealPanel, showDate, useSelection } from './page-parts'
import { readMetrics, rowsFor, scopeOf, unavailableRequests } from './overview-metrics'
import type { Metric, OverviewData, View } from './overview-metrics'

const seriesKeys = ['first', 'second'] as const
type SeriesKey = typeof seriesKeys[number]

const TrendChart = ({ view, suffix }: { view: View; suffix: string }) => {
  const Chart = view.kind === 'bar' ? StackedBarChart : LineChart
  const known = view.points.some(({ values }) => values.some((value) => value !== null))
  const data: ChartRow<SeriesKey>[] = known ? view.points.map(({ label, values }) => ({
    label, ...Object.fromEntries(values.map((value, index) => [seriesKeys[index], value])),
  })) : []
  return <Chart headingLevel={3} title={view.title + suffix} data={data} unit={view.unit} categoryLabel="Day" formatValue={view.format} note={view.note}
    series={view.series.map((label, index) => ({ key: seriesKeys[index], label }))} />
}

// Compares the machines on the plotted figure. A row narrows the panel to that machine.
const MachineFilter = ({ data, metric, view, machine, choose }: {
  data: OverviewData; metric: Metric; view: View; machine: string | null; choose: (machine: string | null) => void
}) => {
  const rows = rowsFor(data, metric)
  const machines = [...new Set([...data.machines.map(({ label }) => label), ...rows.map((day) => day.machine)])]
    .map((label) => ({ label, value: view.measure(rows.filter((day) => day.machine === label)), reported: rows.some((day) => day.machine === label) }))
  const total = view.measure(rows)
  const top = Math.max(0, ...machines.map(({ value }) => value ?? 0))
  return <section className="analytics-machines" aria-labelledby="by-machine">
    <h3 id="by-machine">By machine</h3>
    <ul>
      <li><button type="button" aria-pressed={machine === null} onClick={() => choose(null)}><span>All machines</span>
        <strong>{total === null || !rows.length ? 'No data' : view.format(total)}</strong></button></li>
      {machines.map(({ label, value, reported }) => <li key={label}>
        <button type="button" aria-pressed={machine === label} onClick={() => choose(label)}>
          <span>{machineName(data.names, label)}</span>
          <strong>{value === null || !reported ? 'No data' : view.format(value)}</strong>
          {value !== null && reported && <span className="analytics-bar" aria-hidden="true"><span style={{ inlineSize: `${top ? (100 * value) / top : 0}%` }} /></span>}
        </button>
      </li>)}
    </ul>
    <p className="analytics-meta">{view.measured ?? view.unit}</p>
  </section>
}

const Explorer = ({ data, metric, view, machine, choose }: {
  data: OverviewData; metric: Metric; view: View; machine: string | null
  choose: (next: { view?: string; machine?: string | null }) => void
}) => {
  const suffix = machine === null ? '' : `, ${machineName(data.names, machine)}`
  const { evidence, link } = metric
  return <section id="explorer" tabIndex={-1} aria-labelledby="explorer-title">
    <Card>
      <CardHeader>
        <div>
          <CardTitle asChild><h2 id="explorer-title">{metric.label}{suffix}</h2></CardTitle>
          <p className="analytics-meta">{metric.summary}</p>
        </div>
        <CardActions>
          <span className="analytics-to-cards"><LinkButton onClick={() => {
            const card = document.querySelector<HTMLElement>('.analytics-cards [aria-pressed="true"]')
            card?.focus({ preventScroll: true })
            card?.scrollIntoView({ block: 'center' })
          }}>Back to cards</LinkButton></span>
          {metric.views.length > 1 && <SegmentedControl size="sm" label="Chart" value={view.id} onValueChange={(id) => choose({ view: id })}
            items={metric.views.map(({ id, label }) => ({ value: id, label }))} />}
        </CardActions>
      </CardHeader>
      <CardBody className="analytics-explorer">
        <div className="analytics-plot">
          <TrendChart view={view} suffix={suffix} />
          <MachineFilter {...{ data, metric, view, machine }} choose={(next) => choose({ machine: next })} />
        </div>
        {metric.facts.length > 0 && <Facts label={`${metric.label}, breakdown`} items={metric.facts} />}
        <div className="analytics-notes" key={metric.id}>
          {link && <a className="analytics-link" href={link.href}>{link.label}</a>}
          <Disclosure title="Daily counts">
            {evidence.rows.length ? <DataRows label={evidence.title} columns={evidence.columns}>
              {evidence.rows.map(([day, ...cells], index) => <tr key={index}>
                <th scope="row">{day}</th>{cells.map((cell, column) => <td key={column}>{cell}</td>)}
              </tr>)}
            </DataRows> : <p>No counts for this selection.</p>}
            {evidence.note && <p>{evidence.note}</p>}
          </Disclosure>
          <Disclosure title="How it’s measured"><p>{metric.how}</p></Disclosure>
        </div>
      </CardBody>
    </Card>
  </section>
}

// Only facts about the evidence. It never judges a metric as good or bad.
const Exceptions = ({ data, hasCore, open, showRequests }: { data: OverviewData; hasCore: boolean; open: (panel: string) => void; showRequests: () => void }) => {
  if (!hasCore) return <StatusLine tone="warning">No collection reports for these dates.</StatusLine>
  const gaps = data.collection.filter(({ missing }) => missing.length).length
  const stale = staleMachines(data)
  const unavailable = unavailableRequests(data)
  const items = [
    ...(stale.length ? [{ label: quantity(stale.length, 'stale machine'), act: () => open(stale.length === 1 ? stale[0].label : gapsPanel) }] : []),
    ...(gaps ? [{ label: `${quantity(gaps, 'day')} with missing reports`, act: () => open(gapsPanel) }] : []),
    ...(unavailable ? [{ label: `${quantity(unavailable, 'T3 reading')} unavailable`, act: showRequests }] : []),
  ]
  if (!items.length) return <StatusLine tone="info">No collection gaps after each machine’s first report.</StatusLine>
  return <StatusLine tone="warning">
    <span className="analytics-exceptions">{items.map(({ label, act }) => <LinkButton key={label} onClick={act}>{label}</LinkButton>)}
      <span className="analytics-meta">Totals use reported days.</span></span>
  </StatusLine>
}

export const Overview = ({ data }: { data: OverviewData }) => {
  const { selection, select, hash } = useSelection()
  const [{ panel, open }, setSheet] = useState({ panel: gapsPanel, open: false })
  const afterSheet = useRef<HTMLElement | null>(null)
  const everything = readMetrics(scopeOf(data, null))
  const labels = new Set([...data.machines.map(({ label }) => label), ...data.fieldGuide.map((day) => day.machine)])
  // Anyone can type the fragment, so an unknown name falls back.
  const machine = selection.machine && labels.has(selection.machine) ? selection.machine : null
  const narrowed = machine === null ? everything : readMetrics(scopeOf(data, machine))
  const metric = narrowed.find(({ id }) => id === selection.metric) ?? narrowed[0]
  const view = metric?.views.find(({ id }) => id === selection.view) ?? metric?.views[0]
  const choose = (next: { metric?: string; view?: string; machine?: string | null }) => {
    const target = next.machine === undefined ? machine : next.machine
    select({ metric: next.metric ?? metric?.id, view: next.view ?? (next.metric ? undefined : selection.view), machine: target ?? undefined })
  }
  const show = (id: string) => {
    choose({ metric: id })
    requestAnimationFrame(() => revealPanel('explorer'))
  }
  const openSheet = (next: string) => {
    afterSheet.current = null
    setSheet({ panel: next, open: true })
  }
  // The panel's content stays while the sheet closes.
  const closeSheet = () => setSheet({ panel, open: false })
  const range = `${showDate(data.period.start)} to ${showDate(data.period.end)}`
  return <>
    <PageHeader title="Overview" period={data.period} hash={hash}>
      <Exceptions data={data} hasCore={data.days.some((day) => day.newTokens !== undefined)} open={openSheet} showRequests={() => show('requests')} />
    </PageHeader>
    {metric && view && <>
      <StatTiles className="analytics-cards" role="group" aria-label="Metrics">
        {everything.map(({ id, label, value, context, spark }) => <StatTile key={id} label={label} value={value} context={context}
          current={id === metric.id} onClick={() => show(id)}
          trend={spark?.some((point) => point !== null) && <Sparkline label={`${label} by day, ${range}`} values={spark} />} />)}
      </StatTiles>
      <Explorer {...{ data, metric, view, machine, choose }} />
    </>}
    <CoverageCard data={data} open={openSheet} />
    <CoverageSheet {...{ data, panel, open }} close={closeSheet} finalFocusRef={afterSheet} metrics={readMetrics(scopeOf(data, panel))}
      explore={(label) => {
        afterSheet.current = document.getElementById('explorer')
        choose({ machine: label })
        closeSheet()
        afterSheet.current?.scrollIntoView({ block: 'start' })
      }} />
  </>
}
