import { Button, Card, CardBody, CardHeader, CardTitle, Change, CoverageStrip, InfoTip, Sheet, SheetBody, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@filipgutica/react-ui'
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

export const CoverageCard = ({ data: { machines, names, collection }, open }: { data: OverviewData; open: (panel: string) => void }) => {
  const pushedAt = machines.map((machine) => machine.pushedAt).sort().at(-1)
  return <Card>
    <CardHeader>
      <div className="analytics-titled">
        <CardTitle asChild><h2>Machine coverage</h2></CardTitle>
        <InfoTip label="About machine coverage">A full bar is a day with a report, and a short bar is a missing one. A blank is before the machine’s first report.</InfoTip>
      </div>
    </CardHeader>
    <CardBody className="analytics-coverage">
      {machines.length === 0 ? <p className="analytics-meta">Machines appear after they push nightly counts.</p> : <>
        <DataRows label="Machine coverage" columns={['Machine', 'Reports by day', 'Days']}>
          {machines.map((machine) => {
            const expected = expectedDays(collection, machine)
            const reported = expected - missingDays(collection, machine.label).length
            return <tr key={machine.label}>
              <th scope="row"><LinkButton onClick={() => open(machine.label)}>{machineName(names, machine.label)}</LinkButton></th>
              <td><CoverageStrip label="Daily reports" values={collection.map(({ date, missing }) => !machine.firstDay || date < machine.firstDay ? null : !missing.includes(machine.label))} /></td>
              <td>{expected ? `${reported} of ${expected}` : '—'}</td>
            </tr>
          })}
        </DataRows>
        {pushedAt && <p className="analytics-meta">Latest upload <Timestamp at={pushedAt} />, may include older dates</p>}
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
  machine: Machine; names: Names; collection: Collection; metrics: Metric[]; explore?: () => void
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
        <dl className="analytics-list">{metrics.filter(({ id }) => id !== 'reviews').map(({ id, label, value, change, context }) =>
          <div key={id}><dt>{label}</dt><dd><strong>{value}</strong> {change && <><Change direction={change.direction} tone={change.tone}>{change.text}</Change> </>}{context && <span className="analytics-meta">{context}</span>}</dd></div>)}</dl>
      </section>
      {explore && <Button variant="secondary" onClick={explore}>Show only this machine</Button>}
    </SheetBody>
  </>
}

/** `panel` is a machine's label or the gaps list. Labels never hold a colon. */
export const CoverageSheet = ({ data, panel, open, metrics, close, explore, finalFocusRef }: {
  data: OverviewData; panel: string; open: boolean; finalFocusRef: RefObject<HTMLElement | null>; metrics: Metric[]; close: () => void; explore?: (machine: string) => void
}) => {
  const machine = data.machines.find(({ label }) => label === panel)
  return <Sheet open={open} onOpenChange={(next) => { if (!next) close() }}>
    <SheetContent closeLabel="Close" finalFocusRef={finalFocusRef}>
      {machine ? <MachineDetail {...{ machine, metrics }} names={data.names} collection={data.collection} explore={explore && (() => explore(machine.label))} />
        : <Gaps names={data.names} collection={data.collection} machines={data.machines} />}
    </SheetContent>
  </Sheet>
}
