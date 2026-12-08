import { SectionHeader } from '@filipgutica/ui-react/components/section-header'
import { StackedBarChart } from '@filipgutica/ui-react/components/stacked-bar-chart'
import { StatusLine } from '@filipgutica/ui-react/components/status-line'
import { Question, whole } from './page-parts'

type Round = { round: string; rounds: number; blocker: number; should: number }
type Kind = { kind: 'review-loop' | 'review-panel'; runs: number; rounds: Round[] }
export type ReviewLoopsData = { kinds: Kind[] }

const titles = { 'review-loop': 'Review loops', 'review-panel': 'Review panels' }
// Under this many new blockers per later round, rounds after the second rarely pay off.
const laterBlockerRate = 0.2
const sum = (rounds: Round[], field: 'rounds' | 'blocker' | 'should') => rounds.reduce((total, round) => total + round[field], 0)
const share = (part: number, all: number) => (all ? `${Math.round((100 * part) / all)}%` : '—')

const KindSection = ({ kind, runs, rounds }: Kind) => {
  const early = rounds.filter(({ round }) => round === '1' || round === '2')
  const later = rounds.filter((round) => !early.includes(round))
  const blockers = sum(rounds, 'blocker')
  const rate = sum(later, 'rounds') ? sum(later, 'blocker') / sum(later, 'rounds') : null
  return (
    <Question title={titles[kind]}
      answer={<>Rounds 1 and 2 found <strong>{share(sum(early, 'blocker'), blockers)}</strong> of {whole.format(blockers)} new blocker{blockers === 1 ? '' : 's'} across {whole.format(runs)} run{runs === 1 ? '' : 's'}.</>}
      todo={rate === null ? 'Nothing to change: no run went past round 2.' : rate < laterBlockerRate
        ? `Rounds after the second found ${(rate * 10).toFixed(1)} new blockers per 10 rounds. Stop after round 2 when round 2 finds no blocker.`
        : `Nothing to change: rounds after the second still find ${(rate * 10).toFixed(1)} new blockers per 10 rounds.`}
      how="A round is one reviewer pass in a run. New findings are blockers and should-fix items that no earlier round of the same run raised. Rounds from the sixth on share one bar. Sol-loop, critic, and council runs count together as review loops; their split, cap hits, and arbiter calls wait for collector data after the 2026-12-14 cutover.">
      <StackedBarChart headingLevel={3} title="New findings per round" categoryLabel="Round" unit="Findings"
        data={rounds.map(({ round, blocker, should }) => ({ label: `Round ${round}`, blocker, should }))}
        series={[{ key: 'blocker', label: 'Blockers' }, { key: 'should', label: 'Should-fix' }]}
        note={`Rounds run: ${rounds.map(({ round, rounds: count }) => `${whole.format(count)} at round ${round}`).join(', ')}.`} />
    </Question>
  )
}

export const ReviewLoops = ({ data: { kinds } }: { data: ReviewLoopsData }) => <>
  <SectionHeader level={1} title="Review loops">
    <StatusLine tone={kinds.length ? 'info' : 'warning'}>
      {kinds.length ? 'New findings per round, over every retained day.' : 'No review rounds yet.'}
    </StatusLine>
  </SectionHeader>
  {kinds.map((kind) => <KindSection key={kind.kind} {...kind} />)}
</>
