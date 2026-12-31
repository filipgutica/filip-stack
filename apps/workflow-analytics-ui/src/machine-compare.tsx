import { BarList, Card, CardActions, CardBody, CardHeader, CardTitle, InfoTip, SegmentedControl, Select } from '@filipgutica/react-ui'
import { useState } from 'react'
import { choicesOf, defaultChoice, errorKinds, figuresOf, hostNames, isNamed, minResults, minTurns } from './efficiency'
import type { Choice, Figure, Host, MachineFigures } from './efficiency'
import { DataRows, compact, machineName, numeric, quantity, whole } from './page-parts'
import type { Names } from './page-parts'
import type { OverviewData } from './overview-metrics'

const kindNames: Record<typeof errorKinds[number], string> = { command: 'Command', file: 'File', mcp: 'MCP', denied: 'Refused', other: 'Other tool' }
const unnamed: Record<string, string> = { several: 'Several models', unknown: 'Unknown model' }
// Both hosts have these rows, so a closed picker names the host too.
const choiceName = ({ host, model }: Choice) => model === null ? `All ${hostNames[host]} models` : unnamed[model] ? `${unnamed[model]}, ${hostNames[host]}` : model

// A small rate must not read as a measured zero.
const perHundred = (value: number) => (value === 0 ? '0' : value < 0.05 ? '<0.1' : value.toFixed(1))
const tokenCount = (value: number) => compact.format(value)

const MeasureList = ({ title, how, unit, figures, names, read, format }: {
  title: string; how: string; unit: string; figures: MachineFigures[]; names: Names
  read: (figures: MachineFigures) => Figure; format: (value: number) => string
}) => <section className="analytics-machines">
  <h3>{title}</h3>
  {/* The machines keep one order in every list, so a row's place never ranks it. */}
  <BarList label={title} formatValue={format} emptyLabel="—" items={figures.map((machine) => {
    const figure = read(machine)
    return { value: machine.label, label: `${machineName(names, machine.label)} · ${figure.amount === null ? figure.reason : quantity(figure.of, unit)}`, amount: figure.amount }
  })} />
  <p className="analytics-meta">{how}</p>
</section>

type Row = [label: string, cell: (machine: MachineFigures) => string]
const outcomeRows = (cell: (machine: MachineFigures, count: number) => string): Row[] => [
  ...errorKinds.map((kind): Row => [kindNames[kind], (machine) => cell(machine, machine.kinds[kind])]),
  ['Harmless, not an error', (machine) => cell(machine, machine.harmless)],
  ['Unknown, not an error', (machine) => cell(machine, machine.unknown)],
]
const rateRows = outcomeRows(({ results }, count) => perHundred((100 * count) / results))
const counted = (read: (machine: MachineFigures) => number) => (machine: MachineFigures) => (machine.counted ? whole.format(read(machine)) : '—')
// No token record is not 0 tokens.
const tokenTotal = (value: number) => (value ? tokenCount(value) : '—')
const countRows: Row[] = [
  ['Tool results', counted(({ results }) => results)],
  ['Errors', counted(({ failed }) => failed)],
  ...outcomeRows((machine, count) => counted(() => count)(machine)),
  ['New tokens, counted days', ({ countedTokens }) => tokenTotal(countedTokens)],
  ['New tokens', ({ newTokens }) => tokenTotal(newTokens)],
  ['Turns', ({ ran, turns }) => (ran ? whole.format(turns) : '—')],
  ['Counted days, any model', ({ countedDays, days }) => (days ? `${countedDays} of ${days}` : '—')],
]

const FigureTable = ({ title, first, rows, figures, names }: { title: string; first: string; rows: Row[]; figures: MachineFigures[]; names: Names }) => (
  <DataRows label={title} columns={[first, ...figures.map(({ label }) => numeric(machineName(names, label)))]}>
    {rows.map(([label, cell]) => <tr key={label}>
      <th scope="row">{label}</th>{figures.map((machine) => <td key={machine.label} data-numeric>{cell(machine)}</td>)}
    </tr>)}
  </DataRows>
)

const Rates = ({ figures, names }: { figures: MachineFigures[]; names: Names }) => {
  const shared = { figures, names }
  const rated = figures.filter(({ errors }) => errors.amount !== null)
  const partial = figures.filter(({ results, days, countedDays }) => results > 0 && countedDays < days)
  return <div className="analytics-explorer">
    <div className="analytics-pair">
      <div className="analytics-breakdowns">
        <MeasureList {...shared} title="Errors per 100 tool results" how="Results that failed or were refused." unit="result" read={({ errors }) => errors} format={perHundred} />
        {rated.length > 0 && <section className="analytics-machines">
          <h3>By kind, per 100 results</h3>
          <FigureTable figures={rated} names={names} title="By kind, per 100 results" first="Kind" rows={rateRows} />
        </section>}
      </div>
      <div className="analytics-breakdowns">
        <MeasureList {...shared} title="New tokens per tool result" how="Input, output and cache writes per result, on days with counts." unit="result" read={({ perResult }) => perResult} format={tokenCount} />
        <MeasureList {...shared} title="New tokens per turn" how="Input, output and cache writes per turn, on every reported day." unit="turn" read={({ perTurn }) => perTurn} format={tokenCount} />
      </div>
    </div>
    {partial.length > 0 && <p className="analytics-meta">Results counted on {new Intl.ListFormat(undefined).format(partial.map(({ label, days, countedDays }) => `${countedDays} of ${quantity(days, 'day')} on ${machineName(names, label)}`))}. The other days are missing, not zero.</p>}
  </div>
}

const ModelPicker = ({ choices, choice, choose }: { choices: Choice[]; choice: Choice; choose: (id: string) => void }) => (
  <Select aria-label="Model" size="sm" value={choice.id} onChange={(event) => choose(event.target.value)}>
    {[...new Set(choices.map(({ host }) => host))].map((host: Host) => <optgroup key={host} label={hostNames[host]}>
      {choices.filter((item) => item.host === host).map((item) => <option key={item.id} value={item.id}>{choiceName(item)}</option>)}
    </optgroup>)}
  </Select>
)

/** Tool errors and token use by machine, for one model on one host. `chosen` comes from the page address, so it can name nothing. */
export const MachineCompare = ({ data, chosen, choose }: { data: OverviewData; chosen?: string; choose: (id: string) => void }) => {
  const [asCounts, setAsCounts] = useState(false)
  const choices = choicesOf(data.efficiency)
  const choice = choices.find(({ id }) => id === chosen) ?? defaultChoice(choices)
  const figures = choice ? figuresOf({
    entries: data.efficiency, choice, machines: data.machines.map(({ label }) => label),
    reported: data.days.flatMap(({ machine, newTokens }) => (newTokens === undefined ? [] : [machine])),
  }) : []
  return <Card>
    <CardHeader>
      <div className="analytics-heading">
        <div className="analytics-titled">
          <CardTitle asChild><h2>Machines compared</h2></CardTitle>
          <InfoTip label="About this comparison">
            <p>Claude and Codex report errors differently, so compare machines within one of them only. A session that used several models is under Several models, not under each one.</p>
            <p>A figure needs {minResults} results or {minTurns} turns, and a small gap can still be chance. A copied transcript can count its tokens twice and its results once, which raises tokens per result.</p>
            <p>A turn starts with a message to the agent. Harmless is a search without a match, or a difference. Unknown has no recorded outcome, so it can hide an error.</p>
          </InfoTip>
        </div>
        <p className="analytics-meta">{!choice ? 'No sessions in this period.' : <>
          Machines do different work, so this shows differences, not causes.
          {!isNamed(choice) && ' This choice can mix models.'}
          {choice.comparable < 2 && ' Fewer than two machines have enough results to compare errors here.'}
        </>}</p>
      </div>
      {choice && <CardActions>
        <ModelPicker {...{ choices, choice, choose }} />
        <SegmentedControl variant="plain" size="sm" label="Show as" value={asCounts ? 'counts' : 'rates'} onValueChange={(value) => setAsCounts(value === 'counts')}
          items={[{ value: 'rates', label: 'Rates' }, { value: 'counts', label: 'Counts' }]} />
      </CardActions>}
    </CardHeader>
    {choice && <CardBody>
      {asCounts ? <FigureTable title="Counts by machine" first="Count" rows={countRows} figures={figures} names={data.names} /> : <Rates figures={figures} names={data.names} />}
    </CardBody>}
  </Card>
}
