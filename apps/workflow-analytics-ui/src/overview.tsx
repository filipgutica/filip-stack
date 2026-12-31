import { BarList, Card, CardActions, CardBody, CardHeader, CardTitle, Change, InfoTip, SegmentedControl, StatCard, StatCards, StatusLine } from '@filipgutica/react-ui'
import { FlowDiagram, LineChart, StackedBarChart } from '@filipgutica/react-ui/charts'
import type { ChartRow } from '@filipgutica/react-ui/charts'
import { useRef, useState } from 'react'
import { CoverageCard, CoverageSheet, gapsPanel, staleMachines } from './coverage'
import { DataRows, Facts, LinkButton, PageHeader, Records, compact, machineName, quantity, revealPanel, showDate, useSelection } from './page-parts'
import { comparisonOf, machineFigures, modelTotals, readMetrics, rowsFor, scopeOf, unavailableRequests } from './overview-metrics'
import type { Evidence as EvidenceTable, Metric, OverviewData, Trend, View } from './overview-metrics'

const seriesKeys = ['first', 'second', 'third'] as const
type SeriesKey = typeof seriesKeys[number]

const TrendChart = ({ view, suffix }: { view: Trend; suffix: string }) => {
  const Chart = view.kind === 'bar' ? StackedBarChart : LineChart
  const known = view.points.some(({ values }) => values.some((value) => value !== null))
  const data: ChartRow<SeriesKey>[] = known ? view.points.map(({ label, values }) => ({
    label, ...Object.fromEntries(values.map((value, index) => [seriesKeys[index], value])),
  })) : []
  return <Chart headingLevel={3} title={view.title + suffix} data={data} unit={view.unit} categoryLabel="Day" formatValue={view.format} note={view.note}
    series={view.series.map((label, index) => ({ key: seriesKeys[index], label }))} />
}

const ViewChart = ({ view, suffix }: { view: View; suffix: string }) => view.kind === 'flow'
  ? <FlowDiagram headingLevel={3} title={view.title + suffix} columns={view.flow.columns} links={view.flow.links} unit={view.unit} formatValue={view.format} note={view.note} />
  : <TrendChart view={view} suffix={suffix} />

// Compares the machines on the plotted figure. A row narrows the panel to that machine.
const MachineFilter = ({ data, metric, view, machine, choose }: {
  data: OverviewData; metric: Metric; view: View; machine: string | null; choose: (machine: string | null) => void
}) => {
  const rows = rowsFor(data, metric)
  // The list has one text for every empty row, so a machine's own reason goes beside its name.
  const machines = machineFigures(data, metric, view).map(({ label, amount, reason }) => ({
    value: label, label: [machineName(data.names, label), reason].filter(Boolean).join(' · '), amount,
  }))
  // A label never holds a space, so this cannot be one.
  const everyone = 'all machines'
  return <section className="analytics-machines" aria-labelledby="by-machine">
    <div className="analytics-beside">
      <h3 id="by-machine">By machine</h3>
      <a className="analytics-link" href={`/machines?days=${data.period.size}`}>Compare</a>
    </div>
    <BarList label="By machine" formatValue={view.format} value={machine ?? everyone} onValueChange={(next) => choose(next === everyone ? null : next)}
      total={{ value: everyone, label: 'All machines', amount: rows.length ? view.measure(rows) : null }}
      items={machines} emptyLabel="—" />
    <p className="analytics-meta">{view.measured ?? view.unit}</p>
  </section>
}

// The view that swaps the chart for the counts behind it.
const counts = 'counts'

const Evidence = ({ evidence }: { evidence: EvidenceTable }) => <Records title={evidence.title}>
  {evidence.rows.length ? <DataRows label={evidence.title} columns={evidence.columns}>
    {evidence.rows.map(([day, ...cells], index) => <tr key={index}>
      <th scope="row">{day}</th>{cells.map((cell, column) => <td key={column}>{cell}</td>)}
    </tr>)}
  </DataRows> : <p>No counts for this selection.</p>}
  {evidence.note && <p>{evidence.note}</p>}
</Records>

const Explorer = ({ data, metric, view, records, machine, choose }: {
  data: OverviewData; metric: Metric; view: View; records: boolean; machine: string | null
  choose: (next: { view?: string; machine?: string | null }) => void
}) => {
  const suffix = machine === null ? '' : `, ${machineName(data.names, machine)}`
  const { link } = metric
  return <section id="explorer" tabIndex={-1} aria-labelledby="explorer-title">
    <Card>
      <CardHeader>
        <div>
          <div className="analytics-titled">
            <CardTitle asChild><h2 id="explorer-title">{metric.label}{suffix}</h2></CardTitle>
            <InfoTip key={metric.id} label={`About ${metric.label}`}>{metric.how}</InfoTip>
          </div>
          <p className="analytics-meta">{metric.summary}</p>
        </div>
        <CardActions>
          <span className="analytics-to-cards"><LinkButton onClick={() => {
            const card = document.querySelector<HTMLElement>('.analytics-cards [aria-pressed="true"]')
            card?.focus({ preventScroll: true })
            card?.scrollIntoView({ block: 'center' })
          }}>Back to cards</LinkButton></span>
          <SegmentedControl variant="plain" size="sm" label="View" value={records ? counts : view.id} onValueChange={(id) => choose({ view: id })}
            items={[...metric.views.map(({ id, label }) => ({ value: id, label: metric.views.length > 1 ? label : 'Chart' })), { value: counts, label: 'Counts' }]} />
        </CardActions>
      </CardHeader>
      <CardBody className="analytics-explorer">
        <div className="analytics-plot">
          {records ? <div className="analytics-breakdowns">
            <Evidence evidence={metric.evidence} />
            {metric.split && <Evidence evidence={metric.split} />}
          </div> : <ViewChart key={view.title} view={view} suffix={suffix} />}
          <div className="analytics-breakdowns">
            <MachineFilter {...{ data, metric, view, machine }} choose={(next) => choose({ machine: next })} />
            {view.breakdown && <section className="analytics-machines" aria-labelledby="breakdown">
              <h3 id="breakdown">{view.breakdown.label}</h3>
              <BarList label={view.breakdown.label} formatValue={view.format} items={view.breakdown.items.map((item) => ({ ...item, value: item.label }))} />
            </section>}
          </div>
        </div>
        {metric.facts.length > 0 && <Facts label={`${metric.label}, breakdown`} items={metric.facts} />}
        {link && <a className="analytics-link" href={link.href}>{link.label}</a>}
      </CardBody>
    </Card>
  </section>
}

const joinedNote = (machines: string[]) => machines.length
  ? ` ${new Intl.ListFormat(undefined).format(machines)} joined partway, so earlier days leave ${machines.length === 1 ? 'it' : 'them'} out.` : ''

const CompareCard = ({ data, metrics, metric, machine }: { data: OverviewData; metrics: Metric[]; metric: Metric; machine: string | null }) => {
  const compared = comparisonOf(scopeOf(data, machine), metrics, metric)
  if (!compared) return null
  const { size } = data.period
  return <Card>
    <CardBody>
      <LineChart title={`${compared.label} vs prior ${size} days${machine === null ? '' : `, ${machineName(data.names, machine)}`}`} unit={compared.unit} categoryLabel="Day"
        formatValue={compared.format} data={compared.points} info="A gap is a day without a complete count."
        note={`Each day lines up with the one ${size} days earlier. The key shows each line’s last point.${joinedNote(compared.joined.map((label) => machineName(data.names, label)))}`}
        series={[{ key: 'now', label: `These ${size} days` }, { key: 'before', label: `Prior ${size} days`, quiet: true }]} />
    </CardBody>
  </Card>
}

const topModels = 5
const ModelsCard = ({ data, explore }: { data: OverviewData; explore: () => void }) => {
  const models = modelTotals(data.days)
  return <Card>
    <CardHeader>
      <CardTitle asChild><h2>Tokens by model</h2></CardTitle>
      <CardActions><LinkButton onClick={explore}>Explore</LinkButton></CardActions>
    </CardHeader>
    <CardBody>
      <BarList label="Tokens by model" formatValue={(value) => compact.format(value)} items={models.slice(0, topModels).map((item) => ({ ...item, value: item.label }))} />
      {models.length > topModels && <p className="analytics-meta">{quantity(models.length - topModels, 'more model')}</p>}
    </CardBody>
  </Card>
}

// Only facts about the evidence. It never judges a metric as good or bad.
const Exceptions = ({ data, metrics, hasCore, open, showRequests }: { data: OverviewData; metrics: Metric[]; hasCore: boolean; open: (panel: string) => void; showRequests: () => void }) => {
  const comparison = <span className="analytics-meta">{!data.previous ? 'No earlier period retained.'
    : metrics.every(({ context }) => context) ? `Compared with ${showDate(data.previous.start)}–${showDate(data.previous.end)}.` : 'A card without a change has no complete prior period.'}</span>
  const gaps = data.collection.filter(({ missing }) => missing.length).length
  const stale = staleMachines(data)
  const unavailable = unavailableRequests(data)
  const items = [
    ...(stale.length ? [{ label: quantity(stale.length, 'stale machine'), act: () => open(stale.length === 1 ? stale[0].label : gapsPanel) }] : []),
    ...(gaps ? [{ label: `${quantity(gaps, 'day')} with missing reports`, act: () => open(gapsPanel) }] : []),
    ...(unavailable ? [{ label: `${quantity(unavailable, 'T3 reading')} unavailable`, act: showRequests }] : []),
  ]
  if (!items.length && hasCore) return <StatusLine tone="info">No collection gaps after each machine’s first report. {comparison}</StatusLine>
  return <StatusLine tone="warning">
    <span className="analytics-exceptions">{items.map(({ label, act }) => <LinkButton key={label} onClick={act}>{label}</LinkButton>)}
      <span className="analytics-meta">{hasCore ? 'Totals use reported days.' : 'No collection reports for these dates.'}</span> {hasCore && comparison}</span>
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
  const show = (id: string, next?: string, scope = machine) => {
    choose({ metric: id, view: next, machine: scope })
    requestAnimationFrame(() => revealPanel('explorer'))
  }
  const openSheet = (next: string) => {
    afterSheet.current = null
    setSheet({ panel: next, open: true })
  }
  // The panel's content stays while the sheet closes.
  const closeSheet = () => setSheet({ panel, open: false })
  const range = `${showDate(data.period.start)} to ${showDate(data.period.end)}`
  const days = data.collection.map(({ date }) => showDate(date))
  return <>
    <PageHeader title="Overview" period={data.period} hash={hash}>
      <Exceptions data={data} metrics={everything} hasCore={data.days.some((day) => day.newTokens !== undefined)} open={openSheet} showRequests={() => show('requests', counts, null)} />
    </PageHeader>
    {metric && view && <>
      <StatCards className="analytics-cards" role="group" aria-label="Metrics">
        {everything.map(({ id, label, value, change, context, spark, counted, views: [{ format }] }) => <StatCard key={id} label={label} value={value} context={context} change={change && <Change direction={change.direction} tone={change.tone}>{change.text}</Change>}
          current={id === metric.id} onClick={() => show(id)}
          sparkline={spark ? { kind: counted ? 'bar' : 'line', label: `${label} by day, ${range}`, values: spark, labels: days, formatValue: format } : undefined} />)}
      </StatCards>
      <Explorer {...{ data, metric, view, machine, choose }} records={selection.view === counts} />
    </>}
    <div className="analytics-row">
      {metric && <CompareCard {...{ data, metric, machine }} metrics={narrowed} />}
      {modelTotals(data.days).length > 0 && <ModelsCard data={data} explore={() => {
        show('tokens', 'models', null)
        requestAnimationFrame(() => document.getElementById('explorer')?.focus())
      }} />}
      <CoverageCard data={data} open={openSheet} />
    </div>
    <CoverageSheet {...{ data, panel, open }} close={closeSheet} finalFocusRef={afterSheet} metrics={readMetrics(scopeOf(data, panel))}
      explore={metric && ((label) => {
        afterSheet.current = document.getElementById('explorer')
        choose({ machine: label })
        closeSheet()
        afterSheet.current?.scrollIntoView({ block: 'start' })
      })} />
  </>
}
