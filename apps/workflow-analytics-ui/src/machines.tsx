import { BarList, Card, CardActions, CardBody, CardHeader, Field, InfoTip, SegmentedControl, Select } from '@filipgutica/react-ui'
import { useState } from 'react'
import { choicesOf, defaultChoice, errorKinds, figuresOf, hostNames, minResults, minSetupResults, minTurns, causeKinds, spreadOf, uncountedOf } from './efficiency'
import type { Choice, Efficiency, Figure, Host, MachineFigures, SetupCause } from './efficiency'
import { DataRows, PageHeader, compact, machineName, numeric, quantity, useSelection, whole } from './page-parts'
import type { Names, Period } from './page-parts'

const kindNames: Record<typeof errorKinds[number], string> = { command: 'Command', file: 'File', mcp: 'MCP', denied: 'Refused', other: 'Other tool' }
const causeNames: Record<SetupCause, string> = {
  shell: 'Shell syntax', program: 'Missing program', permission: 'No permission', readonly: 'Read-only folder',
  access: 'Network or sign-in', browser: 'Browser or display', storage: 'Disk full', memory: 'Out of memory',
}
const unnamed: Record<string, string> = { several: 'Several models', unknown: 'Unknown model' }
// Both hosts have these rows, so a closed picker names the host too.
const choiceName = ({ host, model }: Choice) => model === null ? `All ${hostNames[host]} models` : unnamed[model] ? `${unnamed[model]}, ${hostNames[host]}` : model

// A small rate must not read as a measured zero.
const rate = (value: number) => (value === 0 ? '0' : value < 0.05 ? '<0.1' : value.toFixed(1))
const tokenCount = (value: number) => compact.format(value)

const MeasureList = ({ title, how, unit, figures, names, read, format }: {
  title: string; how: string; unit: string; figures: MachineFigures[]; names: Names
  read: (figures: MachineFigures) => Figure; format: (value: number) => string
}) => <section className="analytics-machines">
  <h2>{title}</h2>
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
const rateRows = outcomeRows(({ results }, count) => rate((100 * count) / results))
const counted = (read: (machine: MachineFigures) => number) => (machine: MachineFigures) => (machine.counted ? whole.format(read(machine)) : '—')
// No token record is not 0 tokens.
const tokenTotal = (value: number) => (value ? tokenCount(value) : '—')
const resultRows: Row[] = [
  ['Tool results', counted(({ results }) => results)],
  ['Errors', counted(({ failed }) => failed)],
  ...outcomeRows((machine, count) => counted(() => count)(machine)),
  ['New tokens, counted days', ({ countedTokens }) => tokenTotal(countedTokens)],
]
// A cause that no machine had would only add a row of zeros.
const causeRows = (figures: MachineFigures[]): Row[] => causeKinds.filter((cause) => figures.some(({ causes }) => causes[cause])).map((cause) => [causeNames[cause], ({ searched, causes }) => (searched ? whole.format(causes[cause]) : '—')])
const workRows: Row[] = [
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

const PerTurn = (shared: { figures: MachineFigures[]; names: Names }) => (
  <MeasureList {...shared} title="New tokens per turn" how="Input, output and cache writes per turn, on every reported day." unit="turn" read={({ perTurn }) => perTurn} format={tokenCount} />
)

const mainCause = ({ causes }: MachineFigures) => causeKinds.reduce((most, cause) => (causes[cause] > causes[most] ? cause : most))
/** One sentence for each error rate: which machines are lowest and highest, or that the gap can be chance. */
const AtAGlance = ({ figures, names }: { figures: MachineFigures[]; names: Names }) => {
  const sentences = [
    { title: 'Setup errors per 1,000 results', scale: 1000, read: ({ setup }: MachineFigures) => setup, detail: (machine: MachineFigures) => `, mostly ${causeNames[mainCause(machine)].toLowerCase()}` },
    { title: 'All errors per 100', scale: 100, read: ({ errors }: MachineFigures) => errors, detail: () => '' },
  ].flatMap(({ title, scale, read, detail }) => {
    const spread = spreadOf(figures, read, scale)
    if (!spread) return []
    const shown = (machine: MachineFigures) => `${machineName(names, machine.label)} (${rate(read(machine).amount ?? 0)}`
    return [{ title, text: spread.clear ? `fewest on ${shown(spread.low)}), most on ${shown(spread.high)}${detail(spread.high)}).` : 'no clear difference between machines.' }]
  })
  return sentences.length > 0 && <section className="analytics-machines">
    <h2>At a glance</h2>
    {sentences.map(({ title, text }) => <p key={title}><strong>{title}:</strong> {text}</p>)}
  </section>
}

const Rates = ({ figures, names }: { figures: MachineFigures[]; names: Names }) => {
  const shared = { figures, names }
  const rated = figures.filter(({ errors }) => errors.amount !== null)
  const partial = figures.filter(({ results, days, countedDays }) => results > 0 && countedDays < days)
  return <>
    <AtAGlance {...shared} />
    <div className="analytics-pair">
      <div className="analytics-breakdowns">
        {figures.some(({ searched }) => searched) && <MeasureList {...shared} title="Setup errors per 1,000 tool results" how="Commands and file calls that failed on the machine’s setup, such as a missing program or a blocked folder." unit="result" read={({ setup }) => setup} format={rate} />}
        <MeasureList {...shared} title="Errors per 100 tool results" how="Results that failed or were refused." unit="result" read={({ errors }) => errors} format={rate} />
        {rated.length > 0 && <section className="analytics-machines">
          <h2>By kind, per 100 results</h2>
          <FigureTable figures={rated} names={names} title="By kind, per 100 results" first="Kind" rows={rateRows} />
        </section>}
      </div>
      <div className="analytics-breakdowns">
        <MeasureList {...shared} title="New tokens per tool result" how="Input, output and cache writes per result, on days with counts." unit="result" read={({ perResult }) => perResult} format={tokenCount} />
        <PerTurn {...shared} />
      </div>
    </div>
    {partial.length > 0 && <p className="analytics-meta">Results counted on {new Intl.ListFormat(undefined).format(partial.map(({ label, days, countedDays }) => `${countedDays} of ${quantity(days, 'day')} on ${machineName(names, label)}`))}. The other days are missing, not zero.</p>}
  </>
}

// What the numbers cover. A choice without one model says that it can mix them.
const scopeText = ({ host, model }: Choice) => {
  if (model === null) return `Every number below is for all ${hostNames[host]} models together, and machines can use different ones.`
  if (model === 'several') return `Every number below is for ${hostNames[host]} sessions that used several models.`
  if (model === 'unknown') return `Every number below is for ${hostNames[host]} sessions with no known model.`
  return `Every number below is for ${model}, on each machine.`
}

const ModelPicker = ({ choices, choice, choose }: { choices: Choice[]; choice: Choice; choose: (id: string) => void }) => (
  <Field label="Model" description={scopeText(choice)}>
    <Select value={choice.id} onChange={(event) => choose(event.target.value)}>
      {[...new Set(choices.map(({ host }) => host))].map((host: Host) => <optgroup key={host} label={hostNames[host]}>
        {choices.filter((item) => item.host === host).map((item) => <option key={item.id} value={item.id}>{choiceName(item)}</option>)}
      </optgroup>)}
    </Select>
  </Field>
)

const uncountedText = {
  period: 'No machine has counts of tool results for these dates.',
  choice: 'Machines have started to count tool results, but none has counts for this choice in these dates.',
}

/** `reported` is whether the machine sent a report for a day in the period. */
export type MachinesData = { period: Period; names: Names; machines: { label: string; reported: boolean }[]; efficiency: Efficiency[] }

const Comparison = ({ data: { names, machines, efficiency }, choices, choice, choose }: {
  data: MachinesData; choices: Choice[]; choice: Choice; choose: (id: string) => void
}) => {
  const [asCounts, setAsCounts] = useState(false)
  const figures = figuresOf({
    entries: efficiency, choice, machines: machines.map(({ label }) => label), reported: machines.flatMap(({ label, reported }) => (reported ? [label] : [])),
  })
  const uncounted = uncountedOf(efficiency, choice)
  return <Card>
    <CardHeader>
      <ModelPicker {...{ choices, choice, choose }} />
      <CardActions>
        <InfoTip label="About these figures">
          <p>Machines do different work, so a gap shows a difference and not its cause.</p>
          <p>Claude and Codex report errors differently, so compare machines within one of them only. A session that used several models is under Several models, not under each one.</p>
          <p>Setup errors are a minimum, because a command can hide its own failure. Shell syntax also counts commands written for another shell.</p>
          <p>A figure needs {minResults} results or {minTurns} turns, and setup errors and At a glance need {whole.format(minSetupResults)} results. At a glance names two machines only when chance alone rarely makes a gap that wide. A copied transcript can count its tokens twice and its results once, which raises tokens per result.</p>
          <p>A turn starts with a message to the agent. Harmless is a search without a match, or a difference. Unknown has no recorded outcome, so it can hide an error.</p>
        </InfoTip>
        <SegmentedControl variant="plain" size="sm" label="Show as" value={asCounts ? 'counts' : 'rates'} onValueChange={(value) => setAsCounts(value === 'counts')}
          items={[{ value: 'rates', label: 'Rates' }, { value: 'counts', label: 'Counts' }]} />
      </CardActions>
    </CardHeader>
    <CardBody className="analytics-explorer">
      {asCounts ? <>
        <FigureTable title="Counts by machine" first="Count" rows={uncounted ? workRows : [...resultRows, ...workRows]} figures={figures} names={names} />
        {causeRows(figures).length > 0 && <section className="analytics-machines">
          <h2>Setup errors by cause</h2>
          <FigureTable title="Setup errors by cause" first="Cause" rows={causeRows(figures)} figures={figures} names={names} />
        </section>}
      </>
        : uncounted ? <PerTurn figures={figures} names={names} /> : <Rates figures={figures} names={names} />}
      {uncounted && <p className="analytics-meta">{uncountedText[uncounted]} A machine’s errors and tokens per result appear after {minResults} counted results.</p>}
    </CardBody>
  </Card>
}

/** Tool errors and token use by machine, for one model on one host. The choice comes from the page address, so it can name nothing. */
export const Machines = ({ data }: { data: MachinesData }) => {
  const { selection, select, hash } = useSelection()
  const choices = choicesOf(data.efficiency)
  const choice = choices.find(({ id }) => id === selection.compare) ?? defaultChoice(choices)
  return <>
    <PageHeader title="Machines" period={data.period} hash={hash} />
    {choice ? <Comparison {...{ data, choices, choice }} choose={(compare) => select({ compare })} /> : <p className="analytics-meta">No sessions in this period.</p>}
  </>
}
