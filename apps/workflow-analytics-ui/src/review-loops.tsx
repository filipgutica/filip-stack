import type { Period } from './page-parts'
import { Card, CardBody, CardHeader, CardTitle, SegmentedControl, StatTile, StatTiles, StatusLine } from '@filipgutica/react-ui'
import { StackedBarChart } from '@filipgutica/react-ui/charts'
import { DataRows, Disclosure, PageHeader, numeric, quantity, useSelection, whole } from './page-parts'

const labels = { accepted: 'Accepted', regression: 'Regressions', rejected: 'Rejected', duplicate: 'Duplicates', unrelated: 'Unrelated' }
type Outcome = keyof typeof labels
type Outcomes = Record<Outcome, number> & { tracked: number; recorded: number }
type Round = { round: string; rounds: number; blocker: number; should: number; outcomes?: Outcomes }
type Kind = { kind: 'review-loop' | 'review-panel'; runs: number; rounds: Round[] }
export type ReviewLoopsData = { period: Period; kinds: Kind[] }

const titles = { 'review-loop': 'Review loops', 'review-panel': 'Review panels' }
const Decisions = ({ rounds }: { rounds: Round[] }) => {
  const tracked = rounds.flatMap(({ round, outcomes }) => outcomes ? [{ round, ...outcomes }] : [])
  if (!tracked.length) return <p className="analytics-meta">No tracked review rounds yet.</p>
  return (
    <DataRows label="Review decisions by round" columns={['Outcome', ...tracked.map(({ round }) => numeric(`Round ${round}`))]}>
      <tr>
        <th scope="row">Recorded</th>
        {tracked.map(({ round, recorded, tracked: count }) => <td key={round} data-numeric>{whole.format(recorded)} of {whole.format(count)}</td>)}
      </tr>
      {(Object.keys(labels) as Outcome[]).map((key) => <tr key={key}>
        <th scope="row">{labels[key]}</th>
        {tracked.map((row) => <td key={row.round} data-numeric>{row.recorded ? whole.format(row[key]) : '—'}</td>)}
      </tr>)}
    </DataRows>
  )
}

const sum = (rounds: Round[], field: 'rounds' | 'blocker' | 'should') => rounds.reduce((total, round) => total + round[field], 0)
const outcomeSum = (rounds: Round[], field: 'recorded' | 'tracked') => rounds.reduce((total, { outcomes }) => total + (outcomes?.[field] ?? 0), 0)

const KindPanel = ({ kind, runs, rounds }: Kind) => {
  const early = rounds.filter(({ round }) => round === '1' || round === '2')
  const blockers = sum(rounds, 'blocker')
  const loop = kind === 'review-loop'
  const attempts = sum(rounds, 'rounds')
  const tracked = outcomeSum(rounds, 'tracked')
  return <>
    <StatTiles className="analytics-tiles" role="group" aria-label={titles[kind]}>
      <StatTile label="New blockers" value={whole.format(blockers)}
        context={blockers ? `${Math.round((100 * sum(early, 'blocker')) / blockers)}% found in rounds 1 and 2` : 'None detected'} />
      <StatTile label="New should-fix findings" value={whole.format(sum(rounds, 'should'))} context={`Across ${quantity(runs, 'run')}`} />
      <StatTile label="Review attempts" value={whole.format(attempts)} context={rounds.map(({ round, rounds: count }) => `${whole.format(count)} at round ${round}`).join(', ')} />
      {loop && <StatTile label="Decisions recorded" value={tracked ? `${whole.format(outcomeSum(rounds, 'recorded'))} of ${whole.format(tracked)}` : '—'}
        context={`${whole.format(tracked)} of ${quantity(attempts, 'attempt')} tracked`} />}
    </StatTiles>
    <div className="analytics-pair" data-single={loop ? undefined : ''}>
      <Card><CardBody>
        <StackedBarChart title={`New findings per ${loop ? 'loop' : 'panel'} round`} categoryLabel="Round" unit="Findings"
          data={rounds.map(({ round, blocker, should }) => ({ label: `Round ${round}`, blocker, should }))}
          series={[{ key: 'blocker', label: 'Blockers' }, { key: 'should', label: 'Should-fix' }]}
          note={attempts > sum(early, 'rounds') ? 'Fewer reviews reach later rounds, so compare the attempts first.' : undefined} />
      </CardBody></Card>
      {loop && <Card>
        <CardHeader><CardTitle asChild><h2>Review decisions by round</h2></CardTitle></CardHeader>
        <CardBody><Decisions rounds={rounds} /></CardBody>
      </Card>}
    </div>
    <div className="analytics-notes">
      <Disclosure title="How it’s measured">
        <p>{`The chart estimates new blockers and should-fix findings from replies within these dates. Round 6+ groups later passes. Budget hits and arbiter calls are unknown.${loop ? ' Stored rounds omit the agreed limit and arbiter history. Separate critic counts are unknown. Recorded counts lead summaries for titled attempts, including timeouts and retries. Older and untagged rounds stay in the chart. Accepted excludes regressions caused by earlier fixes. A dash means no summary.' : ' This group includes councils. Separate council counts are unknown.'}`}</p>
      </Disclosure>
    </div>
  </>
}

export const ReviewLoops = ({ data: { kinds, period } }: { data: ReviewLoopsData }) => {
  const { selection, select, hash } = useSelection()
  const shown = kinds.find(({ kind }) => kind === selection.metric) ?? kinds[0]
  return <>
    <PageHeader title="Review loops" period={period} hash={hash}>
      {!shown && <StatusLine tone="warning">No recorded rounds in this period.</StatusLine>}
    </PageHeader>
    {kinds.length > 1 && <SegmentedControl className="analytics-kind" label="Review type" value={shown.kind} onValueChange={(metric) => select({ metric })}
      items={kinds.map(({ kind }) => ({ value: kind, label: titles[kind] }))} />}
    {shown && <KindPanel {...shown} />}
  </>
}
