import type { Period, Shift } from './page-parts'
import { useState } from 'react'
import { Card, CardActions, CardBody, CardHeader, CardTitle, Change, InfoTip, SegmentedControl, Sparkline, StatTile, StatTiles, StatusLine } from '@filipgutica/react-ui'
import { StackedBarChart } from '@filipgutica/react-ui/charts'
import { DataRows, PageHeader, compared, numeric, percent, quantity, shiftOf, showDate, useSelection, whole } from './page-parts'

const labels = { accepted: 'Accepted', regression: 'Regressions', rejected: 'Rejected', duplicate: 'Duplicates', unrelated: 'Unrelated' }
type Outcome = keyof typeof labels
type Outcomes = Record<Outcome, number> & { tracked: number; recorded: number }
type Findings = { rounds: number; blocker: number; should: number }
type Round = Findings & { round: string; outcomes?: Outcomes }
/** `untracked` loops have a round from before models and arbiters were recorded. */
type Totals = Findings & { loops: number; arbitrated: number; untracked: number }
type Pair = Omit<Totals, 'untracked'> & { implementer: string; reviewer: string }
type Models = { pairs: Pair[]; loops: number; arbitrated: number; untracked: number; unmatched: number }
type Kind = { kind: 'review-loop' | 'review-panel'; runs: number; rounds: Round[]; daily: ({ date: string } & Partial<Totals>)[]; before: Totals | null; models?: Models }
export type ReviewLoopsData = { period: Period; kinds: Kind[] }

const titles = { 'review-loop': 'Review loops', 'review-panel': 'Review panels' }
const sum = <Field extends string>(rows: Record<Field, number>[], field: Field) => rows.reduce((total, row) => total + row[field], 0)
const share = (value: number | null) => (value === null ? '—' : `${Math.round(value)}%`)

const ByRound = ({ rounds }: { rounds: Round[] }) => {
  const tracked = rounds.some(({ outcomes }) => outcomes)
  return (
    <DataRows label="Reviews and decisions by round" columns={['Count', ...rounds.map(({ round }) => numeric(`Round ${round}`))]}>
      <tr>
        <th scope="row">Reviews</th>
        {rounds.map(({ round, rounds: count }) => <td key={round} data-numeric>{whole.format(count)}</td>)}
      </tr>
      {tracked && <tr>
        <th scope="row">Decisions recorded</th>
        {rounds.map(({ round, outcomes }) => <td key={round} data-numeric>{outcomes ? `${whole.format(outcomes.recorded)} of ${whole.format(outcomes.tracked)}` : '—'}</td>)}
      </tr>}
      {tracked && (Object.keys(labels) as Outcome[]).map((key) => <tr key={key}>
        <th scope="row">{labels[key]}</th>
        {rounds.map(({ round, outcomes }) => <td key={round} data-numeric>{outcomes?.recorded ? whole.format(outcomes[key]) : '—'}</td>)}
      </tr>)}
    </DataRows>
  )
}

const ByDay = ({ daily, loop }: { daily: Kind['daily']; loop: boolean }) => (
  <DataRows label="Daily counts" columns={['Day', numeric('Blockers'), numeric('Should-fix'), numeric('Reviews'), ...(loop ? [numeric('To arbiter')] : [])]}>
    {daily.slice().reverse().map((day) => <tr key={day.date}>
      <th scope="row"><time dateTime={day.date}>{showDate(day.date)}</time></th>
      {(['blocker', 'should', 'rounds'] as const).map((field) => <td key={field} data-numeric>{day[field] === undefined ? '—' : whole.format(day[field])}</td>)}
      {loop && <td data-numeric>{day.loops ? `${whole.format(day.arbitrated!)} of ${whole.format(day.loops)}` : '—'}</td>}
    </tr>)}
  </DataRows>
)

const groupings = { pairs: 'Pairs', implementer: 'Implementer', reviewer: 'Reviewer' } as const
type Grouping = keyof typeof groupings
const groupingIds = Object.keys(groupings) as Grouping[]
const unnamed: Record<string, string> = { several: 'Several models', unknown: 'Unknown' }
const modelLabel = (model: string) => unnamed[model] ?? model

// Each loop is in one pair, so a side's rows are sums of its pairs. Rows that name no single model go last.
const groupPairs = (pairs: Pair[], grouping: Grouping) => {
  const sides = grouping === 'pairs' ? ['implementer', 'reviewer'] as const : [grouping]
  const groups = new Map<string, { models: string[]; pairs: Pair[] }>()
  for (const pair of pairs) {
    const models = sides.map((side) => pair[side])
    const group = groups.get(models.join(' ')) ?? { models, pairs: [] }
    group.pairs.push(pair)
    groups.set(models.join(' '), group)
  }
  const rows = [...groups].map(([key, group]) => ({
    key, models: group.models, named: group.models.every((model) => !unnamed[model]),
    loops: sum(group.pairs, 'loops'), arbitrated: sum(group.pairs, 'arbitrated'), rounds: sum(group.pairs, 'rounds'),
    findings: sum(group.pairs, 'blocker') + sum(group.pairs, 'should'),
  }))
  return { sides, rows: rows.sort((a, b) => Number(b.named) - Number(a.named) || b.loops - a.loops) }
}

const perRound = new Intl.NumberFormat(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const ByModel = ({ models, grouping, choose }: { models: Models; grouping: Grouping; choose: (grouping: Grouping) => void }) => {
  const { sides, rows } = groupPairs(models.pairs, grouping)
  const { loops, arbitrated, untracked, unmatched } = models
  return <Card>
    <CardHeader>
      <div className="analytics-heading">
        <div className="analytics-titled">
          <CardTitle asChild><h2>Loops by model</h2></CardTitle>
          <InfoTip label="About these models">
            <p>The implementer is the delegate that built the change, when its brief or reply names the loop’s branch, pull request or issue. Otherwise it is the model that ran the session. Unknown means a delegate of another model may have built it, or the model is not on the list.</p>
            <p>A loop counts once. When its rounds had different models, it is under Several models. Loops with rounds from before models were recorded are left out.</p>
            <p>Findings are new blockers and should-fix findings, estimated from the reviewers’ replies. A high count can mean a stricter reviewer or a weaker change.</p>
          </InfoTip>
        </div>
        <p className="analytics-meta">{!loops ? 'No loops with recorded models in this period.'
          : `${whole.format(arbitrated)} of ${quantity(loops, 'loop')} went to an arbiter.${untracked ? ` ${quantity(untracked, 'earlier loop')} recorded no models.` : ''}${unmatched ? ` ${quantity(unmatched, 'more arbiter call')} named no loop.` : ''}`}</p>
      </div>
      {loops > 0 && <CardActions>
        <SegmentedControl variant="plain" size="sm" label="Group by" value={grouping} onValueChange={choose}
          items={groupingIds.map((id) => ({ value: id, label: groupings[id] }))} />
      </CardActions>}
    </CardHeader>
    {loops > 0 && <CardBody className="analytics-models">
      <DataRows label="Loops by model" columns={[...sides.map((side) => groupings[side]), numeric('To arbiter'), numeric('Findings per round')]}>
        {rows.map((row) => <tr key={row.key}>
          {row.models.map((model, index) => index === 0 ? <th key={sides[index]} scope="row">{modelLabel(model)}</th> : <td key={sides[index]}>{modelLabel(model)}</td>)}
          <td data-numeric>{whole.format(row.arbitrated)} of {whole.format(row.loops)}</td>
          <td data-numeric>{perRound.format(row.findings / row.rounds)}</td>
        </tr>)}
      </DataRows>
    </CardBody>}
  </Card>
}

type TileProps = { label: string; now: number | null; then: number | null | undefined; format: (value: number) => string; size: number; daily: (number | null)[]; kind?: 'line' | 'bar'; days: string[]; empty?: string; points?: boolean }
const Tile = ({ label, now, then, format, size, daily, kind = 'bar', days, empty, points }: TileProps) => {
  const comparable = now !== null && typeof then === 'number'
  const change: Shift | null = comparable ? shiftOf({ now, then, format, points }) : null
  return <StatTile label={label} value={now === null ? '—' : format(now)}
    change={change && <Change direction={change.direction} tone={change.tone}>{change.text}</Change>}
    context={comparable ? compared(size, change) : now === null ? empty : undefined}
    trend={daily.some((value) => value !== null) && <Sparkline hideLabel kind={kind} label={`${label} by day, ${days[0]} to ${days.at(-1)}`} values={daily} labels={days} formatValue={format} />} />
}

// The badge is the gap between the two printed figures.
const rounded = (value: number | null) => (value === null ? null : Math.round(value))
const arbiterShare = (totals?: Partial<Totals> | null) => percent(totals?.arbitrated ?? 0, totals?.loops ?? 0)

/** The same counts by round, or by day as the cards show them, for a keyboard and a screen reader too. */
const Counts = ({ rounds, daily, loop }: { rounds: Round[]; daily: Kind['daily']; loop: boolean }) => {
  const [byDay, setByDay] = useState(false)
  return (
    <Card>
      <CardHeader>
        <div className="analytics-titled">
          <CardTitle asChild><h2>{byDay ? 'Daily counts' : loop ? 'Reviews and decisions by round' : 'Reviews by round'}</h2></CardTitle>
          {loop && !byDay && <InfoTip label="About these decisions">Counts come from the lead’s summary line after each review, and include timeouts and retries. Accepted excludes regressions that an earlier fix caused. A dash means no summary. Whether a loop used up its agreed rounds is unknown.</InfoTip>}
        </div>
        <CardActions>
          <SegmentedControl variant="plain" size="sm" label="Show by" value={byDay ? 'day' : 'round'} onValueChange={(value) => setByDay(value === 'day')}
            items={[{ value: 'round', label: 'Round' }, { value: 'day', label: 'Day' }]} />
        </CardActions>
      </CardHeader>
      <CardBody>{byDay ? <ByDay {...{ daily, loop }} /> : <ByRound rounds={rounds} />}</CardBody>
    </Card>
  )
}

const KindPanel = ({ period, kind, rounds, daily, before, models, grouping, choose }: Kind & { period: Period; grouping: Grouping; choose: (grouping: Grouping) => void }) => {
  const early = rounds.filter(({ round }) => round === '1' || round === '2')
  const blockers = sum(rounds, 'blocker')
  const loop = kind === 'review-loop'
  const count = (field: 'blocker' | 'should' | 'rounds') => ({
    now: sum(rounds, field), then: before?.[field], format: (value: number) => whole.format(value), daily: daily.map((day) => day[field] ?? null),
  })
  const shared = { size: period.size, days: daily.map(({ date }) => showDate(date)) }
  return <>
    <StatTiles className="analytics-tiles" role="group" aria-label={titles[kind]}>
      <Tile {...shared} {...count('blocker')} label="New blockers" />
      <Tile {...shared} {...count('should')} label="Should-fix findings" />
      <Tile {...shared} {...count('rounds')} label="Reviews" />
      {models && <Tile {...shared} label="Went to arbiter" kind="line" points empty="Not recorded yet" format={share}
        now={rounded(arbiterShare(models))} then={models.untracked || before?.untracked ? null : rounded(arbiterShare(before))} daily={daily.map(arbiterShare)} />}
    </StatTiles>
    {models && <ByModel {...{ models, grouping, choose }} />}
    <div className="analytics-pair">
      <Card><CardBody>
        <StackedBarChart title={`New findings per ${loop ? 'loop' : 'panel'} round`} categoryLabel="Round" unit="Findings"
          data={rounds.map(({ round, blocker, should }) => ({ label: `Round ${round}`, blocker, should }))}
          series={[{ key: 'blocker', label: 'Blockers' }, { key: 'should', label: 'Should-fix' }]}
          info={`New blockers and should-fix findings, estimated from the reviewers’ replies. Round 6+ groups later passes.${loop ? '' : ' Panels include councils.'}`}
          note={blockers ? `Rounds 1 and 2 found ${share(percent(sum(early, 'blocker'), blockers))} of the blockers. Fewer reviews reach later rounds.` : undefined} />
      </CardBody></Card>
      <Counts {...{ rounds, daily, loop }} />
    </div>
  </>
}

export const ReviewLoops = ({ data: { kinds, period } }: { data: ReviewLoopsData }) => {
  const { selection, select, hash } = useSelection()
  const shown = kinds.find(({ kind }) => kind === selection.metric) ?? kinds[0]
  const grouping = groupingIds.find((id) => id === selection.view) ?? 'pairs'
  return <>
    <PageHeader title="Review loops" period={period} hash={hash}>
      {shown ? <StatusLine tone="info">{quantity(shown.runs, shown.kind === 'review-loop' ? 'loop' : 'panel')} in this period.{' '}
        <span className="analytics-meta">{shown.before ? `Compared with the prior ${period.size} days.` : 'Comparison needs two complete periods.'}</span></StatusLine>
        : <StatusLine tone="warning">No recorded rounds in this period.</StatusLine>}
    </PageHeader>
    {kinds.length > 1 && <SegmentedControl className="analytics-kind" label="Review type" value={shown.kind} onValueChange={(metric) => select({ metric })}
      items={kinds.map(({ kind }) => ({ value: kind, label: titles[kind] }))} />}
    {shown && <KindPanel {...shown} {...{ period, grouping }} choose={(view) => select({ metric: selection.metric, view })} />}
  </>
}
