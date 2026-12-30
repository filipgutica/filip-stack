import { Button, Card, CardBody, CardHeader, CardTitle, Sheet, SheetBody, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@filipgutica/react-ui'
import type { RefObject } from 'react'
import { DataRows, Facts, LinkButton, Timestamp, machineName, quantity, showDate } from './page-parts'
import type { Names } from './page-parts'
import type { Machine, Metric, OverviewData } from './overview-metrics'

type Collection = OverviewData['collection']
const missingDays = (collection: Collection, label: string) => collection.filter(({ missing }) => missing.includes(label)).map(({ date }) => date)
const expectedDays = (collection: Collection, { firstDay }: Machine) => (firstDay ? collection.filter(({ date }) => date >= firstDay).length : 0)
export const staleMachines = ({ machines, collection }: Pick<OverviewData, 'machines' | 'collection'>) => {
  const yesterday = collection.at(-1)!.date
  return machines.filter(({ lastDay }) => lastDay && lastDay < yesterday)
}
const release = ({ collectorRelease }: Machine) => (collectorRelease === 'unknown' || !collectorRelease ? 'Unknown' : collectorRelease)

// One mark for each day: a full bar for a report, a short warning mark for a missing one, nothing before the first report.
const Strip = ({ machine, collection, summary }: { machine: Machine; collection: Collection; summary: string }) => (
  <svg className="analytics-strip" role="img" aria-label={summary} viewBox={`0 0 ${collection.length} 10`} preserveAspectRatio="none">
    {collection.map(({ date, missing }, index) => {
      if (!machine.firstDay || date < machine.firstDay) return null
      const gap = missing.includes(machine.label)
      return <rect key={date} x={index + 0.12} width={0.76} y={gap ? 7 : 0} height={gap ? 3 : 10} data-missing={gap ? '' : undefined} />
    })}
  </svg>
)

export const CoverageCard = ({ data: { machines, names, collection }, open }: { data: OverviewData; open: (panel: string) => void }) => {
  const pushedAt = machines.map((machine) => machine.pushedAt).sort().at(-1)
  return <Card>
    <CardHeader>
      <CardTitle asChild><h2>Machine coverage</h2></CardTitle>
      {pushedAt && <span className="analytics-meta">Latest upload <Timestamp at={pushedAt} />, may include older dates</span>}
    </CardHeader>
    <CardBody className="analytics-coverage">
      {machines.length === 0 ? <p className="analytics-meta">Machines appear after they push nightly counts.</p> : <>
        <DataRows label="Machine coverage" columns={['Machine', 'Reports by day', 'Days', 'Last counts', 'Release', 'Last push']}>
          {machines.map((machine) => {
            const expected = expectedDays(collection, machine)
            const reported = expected - missingDays(collection, machine.label).length
            return <tr key={machine.label}>
              <th scope="row"><LinkButton onClick={() => open(machine.label)}>{machineName(names, machine.label)}</LinkButton></th>
              <td><Strip machine={machine} collection={collection} summary={`${reported} of ${quantity(expected, 'day')} reported`} /></td>
              <td>{expected ? `${reported} of ${expected}` : '—'}</td>
              <td>{machine.lastDay ? showDate(machine.lastDay) : 'No counts'}</td>
              <td>{release(machine)}</td>
              <td><Timestamp at={machine.pushedAt} /></td>
            </tr>
          })}
        </DataRows>
        <p className="analytics-meta">Full bar: reported. Short bar: missing. Blank: before the machine’s first report.</p>
      </>}
    </CardBody>
  </Card>
}

export const gapsPanel = 'gaps:'

const Gaps = ({ names, collection, machines }: { names: Names; collection: Collection; machines: Machine[] }) => <>
  <SheetHeader>
    <SheetTitle>Collection gaps</SheetTitle>
    <SheetDescription>From each machine’s first report through yesterday.</SheetDescription>
  </SheetHeader>
  <SheetBody className="analytics-sheet">
    {staleMachines({ machines, collection }).map(({ label, lastDay }) => <p key={label}>{machineName(names, label)} is stale. It last reported {showDate(lastDay!)}.</p>)}
    <ul className="analytics-list" aria-label="Days with missing reports">{collection.filter(({ missing }) => missing.length).reverse().map(({ date, missing }) => <li key={date}>
      <time dateTime={date}>{showDate(date)}</time><span>{missing.map((label) => machineName(names, label)).join(', ')}</span>
    </li>)}</ul>
    <p className="analytics-meta">A push can resend an older day. Check <code>lastCollect</code> in the client’s <code>status</code> output.</p>
  </SheetBody>
</>

const MachineDetail = ({ machine, names, collection, metrics, explore }: {
  machine: Machine; names: Names; collection: Collection; metrics: Metric[]; explore: () => void
}) => {
  const missing = missingDays(collection, machine.label)
  const expected = expectedDays(collection, machine)
  return <>
    <SheetHeader>
      <SheetTitle>{machineName(names, machine.label)}</SheetTitle>
      <SheetDescription>{expected ? `${expected - missing.length} of ${quantity(expected, 'expected day')} reported.` : 'No reports in this period.'}</SheetDescription>
    </SheetHeader>
    <SheetBody className="analytics-sheet">
      <Facts label="Collection" items={[
        { label: 'First report', value: machine.firstDay ? showDate(machine.firstDay) : 'None' },
        { label: 'Last counts', value: machine.lastDay ? showDate(machine.lastDay) : 'No counts' },
        { label: 'Release', value: release(machine) },
        { label: 'Last push', value: <Timestamp at={machine.pushedAt} /> },
      ]} />
      <section aria-labelledby="missing-days">
        <h3 id="missing-days">Missing days</h3>
        <p>{missing.length ? missing.slice().reverse().map(showDate).join(', ') : 'None since its first report.'}</p>
      </section>
      <section aria-labelledby="machine-counts">
        <h3 id="machine-counts">This period</h3>
        {/* Rounds per PR has no count for one machine. */}
        <dl className="analytics-list">{metrics.filter(({ id }) => id !== 'reviews').map(({ id, label, value, context }) =>
          <div key={id}><dt>{label}</dt><dd><strong>{value}</strong> <span className="analytics-meta">{context}</span></dd></div>)}</dl>
      </section>
      <Button variant="secondary" onClick={explore}>Show only this machine</Button>
    </SheetBody>
  </>
}

/** `panel` is a machine's label or the gaps list. Labels never hold a colon. */
export const CoverageSheet = ({ data, panel, open, metrics, close, explore, finalFocusRef }: {
  data: OverviewData; panel: string; open: boolean; finalFocusRef: RefObject<HTMLElement | null>; metrics: Metric[]; close: () => void; explore: (machine: string) => void
}) => {
  const machine = data.machines.find(({ label }) => label === panel)
  return <Sheet open={open} onOpenChange={(next) => { if (!next) close() }}>
    <SheetContent closeLabel="Close" finalFocusRef={finalFocusRef}>
      {machine ? <MachineDetail {...{ machine, metrics }} names={data.names} collection={data.collection} explore={() => explore(machine.label)} />
        : <Gaps names={data.names} collection={data.collection} machines={data.machines} />}
    </SheetContent>
  </Sheet>
}
