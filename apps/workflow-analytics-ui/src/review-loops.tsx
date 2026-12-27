import type { Period } from './page-parts'
import { StackedBarChart } from '@filipgutica/ui-react/components/stacked-bar-chart'
import { StatusLine } from '@filipgutica/ui-react/components/status-line'
import { TableCell, TableRow } from '@filipgutica/ui-react/components/table'
import { PageHeader, HubTable, Question, whole } from './page-parts'

const labels = { accepted: 'Accepted', regression: 'Regressions', rejected: 'Rejected', duplicate: 'Duplicates', unrelated: 'Unrelated' }
type Outcome = keyof typeof labels
type Outcomes = Record<Outcome, number> & { tracked: number; recorded: number }
type Round = { round: string; rounds: number; blocker: number; should: number; outcomes?: Outcomes }
type Kind = { kind: 'review-loop' | 'review-panel'; runs: number; rounds: Round[] }
export type ReviewLoopsData = { period: Period; kinds: Kind[] }

const titles = { 'review-loop': 'Review loops', 'review-panel': 'Review panels' }
const Decisions = ({ rounds }: { rounds: Round[] }) => {
  const tracked = rounds.flatMap(({ round, outcomes }) => outcomes ? [{ round, ...outcomes }] : [])
  return (
    <HubTable title="Review decisions by round" empty={tracked.length ? undefined : 'No tracked review rounds yet.'}
      columns={['Outcome', ...tracked.map(({ round }) => ({ label: `Round ${round}`, numeric: true as const }))]}>
      <TableRow>
        <TableCell>Recorded</TableCell>
        {tracked.map(({ round, recorded, tracked: count }) => <TableCell key={round} numeric>{whole.format(recorded)} of {whole.format(count)}</TableCell>)}
      </TableRow>
      {(Object.keys(labels) as Outcome[]).map((key) => <TableRow key={key}>
        <TableCell>{labels[key]}</TableCell>
        {tracked.map((row) => <TableCell key={row.round} numeric>{row.recorded ? whole.format(row[key]) : '—'}</TableCell>)}
      </TableRow>)}
    </HubTable>
  )
}

const sum = (rounds: Round[], field: 'rounds' | 'blocker' | 'should') => rounds.reduce((total, round) => total + round[field], 0)
const share = (part: number, all: number) => (all ? `${Math.round((100 * part) / all)}%` : '—')

const KindSection = ({ kind, runs, rounds }: Kind) => {
  const early = rounds.filter(({ round }) => round === '1' || round === '2')
  const blockers = sum(rounds, 'blocker')
  const loop = kind === 'review-loop'
  const attempts = sum(rounds, 'rounds')
  const tracked = rounds.reduce((count, round) => count + (round.outcomes?.tracked ?? 0), 0)
  return (
    <Question title={titles[kind]}
      answer={<>
        {blockers ? <>Rounds 1 and 2 found <strong>{share(sum(early, 'blocker'), blockers)}</strong> of {whole.format(blockers)} new blocker{blockers === 1 ? '' : 's'} across {whole.format(runs)} run{runs === 1 ? '' : 's'}.</> : 'No new blockers detected.'}
        {loop && <span> {whole.format(tracked)} of {whole.format(attempts)} attempt{attempts === 1 ? '' : 's'} tracked for decisions.</span>}
      </>}
      todo={attempts > sum(early, 'rounds') ? 'Fewer reviews reach later rounds. Compare the number of attempts before drawing conclusions.' : undefined}
      how={`The chart estimates new blockers and should-fix findings from replies within these dates. Round 6+ groups later passes.${loop ? ' Stored rounds omit the agreed limit and arbiter history. Separate critic counts are unknown. Recorded counts lead summaries for titled attempts, including timeouts and retries. Older and untagged rounds stay in the chart. Accepted excludes regressions caused by earlier fixes. A dash means no summary.' : ' This group includes councils. Separate council counts are unknown.'}`}>
      {loop && <Decisions rounds={rounds} />}
      <StackedBarChart headingLevel={3} title="New findings per round" categoryLabel="Round" unit="Findings"
        data={rounds.map(({ round, blocker, should }) => ({ label: `Round ${round}`, blocker, should }))}
        series={[{ key: 'blocker', label: 'Blockers' }, { key: 'should', label: 'Should-fix' }]}
        note={`Rounds run: ${rounds.map(({ round, rounds: count }) => `${whole.format(count)} at round ${round}`).join(', ')}.`} />
    </Question>
  )
}

export const ReviewLoops = ({ data: { kinds, period } }: { data: ReviewLoopsData }) => <>
  <PageHeader title="Review loops" period={period}>
    <StatusLine tone={kinds.length ? 'info' : 'warning'}>
      {kinds.length ? 'Budget hits and arbiter calls are unknown.' : 'No recorded rounds in this period.'}
    </StatusLine>
  </PageHeader>
  {kinds.map((kind) => <KindSection key={kind.kind} {...kind} />)}
</>
