import { BarList, Button, Sheet, SheetBody, SheetContent, SheetDescription, SheetHeader, SheetTitle, StatusLine } from '@filipgutica/react-ui'
import { useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Facts, Filter, HubTable, LinkButton, PageHeader, compact, machineName, numeric, quantity, showDate, showDay, whole } from './page-parts'
import type { Names, Period } from './page-parts'

const agents = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity', other: 'Another agent' }
const sessionKinds = { interactive: 'Interactive', delegate: 'Delegate', 'agent-launched': 'Agent-launched', scheduled: 'Scheduled', notice: 'Notice', empty: 'Empty' }
const sources = { work: 'Work', personal: 'Personal' }
const tools = { shell: 'Shell', file: 'Files', search: 'Search', delegation: 'Delegation', connector: 'Connectors', other: 'Other' }
const roles = { review: 'Review', implementation: 'Implementation', design: 'Design', research: 'Research', test: 'Test', general: 'General' }
const verdicts = { approve: 'Approved', changes: 'Changes requested' }
const themes = { 'docs-drift': 'Docs drift', 'pr-claims': 'PR claims', 'viewport-a11y': 'Phone width or keyboard', 'tests-without-fix': 'Tests without a fix' }
const decisions = { accepted: 'Accepted', rejected: 'Rejected', duplicate: 'Duplicate', unrelated: 'Unrelated', regression: 'Regressions' }

type Row = { date: string; machine: string; host: 'claude' | 'codex' }
type Severities = { blocker: number; should: number }
type Verdict = keyof typeof verdicts | null
type SessionRow = Row & {
  kind: 'session'; sessionKind: keyof typeof sessionKinds; source: keyof typeof sources; typedPrompts: number; turns: number; wallMinutes: number
  tools: Partial<Record<keyof typeof tools, number>>
  models: { model: string; input: number; output: number; cacheRead: number; cacheWrite: number }[]
}
type ReviewRow = Row & {
  kind: 'review-round'; reviewKind: 'review-loop' | 'review-panel'; round: number; verdict: Verdict; findings: Severities & { nit: number }; newFindings: Severities
  preventable: Partial<Record<keyof typeof themes, number>>
  /** The lead's decisions. `null` when it reported none, and absent for a round that is not tracked. */
  outcomes?: Record<keyof typeof decisions, number> | null
  /** `builder` is null when the lead built the change. */
  models?: { lead: string; builder: string | null; reviewer: string }
  /** The models of a loop's arbiters, or null from before they were recorded. */
  arbiters?: string[] | null
  /** The rounds of the same loop or panel in this period, this one included. */
  rounds: (Severities & { date: string; round: number; verdict: Verdict; current: boolean })[]
}
type DelegateRow = Row & {
  kind: 'delegate'; role: keyof typeof roles; provider: keyof typeof agents; native: boolean; remote: boolean; restart: boolean; cancelled: boolean; followUps: number; afterHandback: number
}
type Entry = SessionRow | ReviewRow | DelegateRow
export type LogData = {
  names: Names
  period: Period
  activity: Entry[]
  nights: { night: string; machines: number }[]
  exclusions: { machine: string; opening: number; outsideSources: number }[]
}

const kinds = { session: 'Session', 'review-round': 'Review round', delegate: 'Delegate' }
const newTokens = ({ input, output, cacheWrite }: SessionRow['models'][number]) => input + output + cacheWrite
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)
const modelName = (model: string) => (model === 'unknown' ? 'Unknown model' : model)

const severities = ({ blocker, should }: Severities) => [...(blocker ? [quantity(blocker, 'blocker')] : []), ...(should ? [`${whole.format(should)} should-fix`] : [])]
// A round without a verdict or a finding may have timed out, so it is not a clean one.
const unfound = { approve: 'no findings', changes: 'changes requested', none: 'no result' }
const roundResult = ({ verdict, ...found }: Severities & { verdict: Verdict }) => severities(found).join(', ') || unfound[verdict ?? 'none']

const sessionSummary = ({ sessionKind, typedPrompts, models }: SessionRow) =>
  `${sessionKind === 'interactive' ? quantity(typedPrompts, 'prompt') : sessionKinds[sessionKind]}, ${models.length ? `${compact.format(sum(models.map(newTokens)))} tokens` : 'no tokens'}`
const delegateSummary = ({ role, restart, cancelled, followUps }: DelegateRow) => {
  const events = [restart && 'restart', cancelled && 'cancelled', followUps > 0 && quantity(followUps, 'follow-up')].filter(Boolean)
  return [roles[role], ...(events.length ? events : ['no follow-up'])].join(', ')
}
/** One entry in a few words. */
const summaryOf = (entry: Entry) => {
  switch (entry.kind) {
    case 'session': return sessionSummary(entry)
    case 'review-round': return `${entry.reviewKind === 'review-panel' ? 'Panel round' : 'Round'} ${entry.round}, ${roundResult({ ...entry.findings, verdict: entry.verdict })}`
    case 'delegate': return delegateSummary(entry)
  }
}

const Pairs = ({ items }: { items: [label: string, value: ReactNode][] }) => (
  <dl className="analytics-list analytics-pairs">{items.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
)
const Section = ({ id, title, children }: { id: string; title: string; children: ReactNode }) => (
  <section aria-labelledby={id}><h3 id={id}>{title}</h3>{children}</section>
)
const bars = (labels: Record<string, string>, counts: Partial<Record<string, number>>) =>
  Object.entries(labels).flatMap(([value, label]) => (counts[value] ? [{ value, label, amount: counts[value] }] : [])).sort((a, b) => b.amount - a.amount)

const SessionDetail = ({ entry }: { entry: SessionRow }) => {
  const total = (field: 'input' | 'output' | 'cacheRead' | 'cacheWrite') => compact.format(sum(entry.models.map((model) => model[field])))
  const used = bars(tools, entry.tools)
  return <>
    <Pairs items={[['Source', sources[entry.source]], ['Typed prompts', whole.format(entry.typedPrompts)], ['Turns', whole.format(entry.turns)], ['First to last activity', `${whole.format(entry.wallMinutes)} min`]]} />
    {entry.models.length > 0 && <>
      <Section id="entry-models" title="New tokens by model">
        <BarList label="New tokens by model" formatValue={(value) => compact.format(value)}
          items={entry.models.map((usage) => ({ value: usage.model, label: modelName(usage.model), amount: newTokens(usage) })).sort((a, b) => b.amount - a.amount)} />
      </Section>
      <Facts label="Tokens" items={[{ label: 'Input', value: total('input') }, { label: 'Output', value: total('output') }, { label: 'Cache writes', value: total('cacheWrite') }, { label: 'Cache reads, not counted', value: total('cacheRead') }]} />
    </>}
    {used.length > 0 && <Section id="entry-tools" title="Tool calls"><BarList label="Tool calls" formatValue={(value) => whole.format(value)} items={used} /></Section>}
  </>
}

const reviewers = ({ models, arbiters }: ReviewRow): [string, ReactNode][] => [
  ...(models ? [['Built by', models.builder ? modelName(models.builder) : `${modelName(models.lead)}, the lead`], ['Reviewed by', modelName(models.reviewer)]] as [string, string][] : []),
  ...(arbiters === undefined ? [] : [['Arbiter', arbiters === null ? 'Not recorded' : arbiters.map(modelName).join(', ') || 'None recorded']] as [string, string][]),
]
const withNew = (found: number, fresh: number) => (found ? `${whole.format(found)}, ${whole.format(fresh)} new` : '0')
const ReviewDetail = ({ entry }: { entry: ReviewRow }) => {
  const { findings, newFindings, preventable, outcomes, rounds, verdict } = entry
  const topics = bars(themes, preventable)
  return <>
    <Pairs items={[['Verdict', verdict ? verdicts[verdict] : 'Not recorded'], ...reviewers(entry)]} />
    {(rounds.length > 1 || rounds[0].round > 1) && <Section id="entry-rounds" title={entry.reviewKind === 'review-loop' ? 'Rounds in this loop' : 'Rounds in this panel'}>
      <ol className="analytics-list analytics-pairs">{rounds.map((round, index) => <li key={index} aria-current={round.current || undefined}>
        <div>Round {round.round} · {showDate(round.date)}</div><span>{roundResult(round)}{round.verdict === 'approve' && ', approved'}</span>
      </li>)}</ol>
      {rounds[0].round > 1 && <p className="analytics-meta">These dates have no report of the earlier rounds.</p>}
    </Section>}
    <Section id="entry-findings" title="Findings">
      <Pairs items={[['Blockers', withNew(findings.blocker, newFindings.blocker)], ['Should-fix', withNew(findings.should, newFindings.should)],
        ['Nits', whole.format(findings.nit)], ...topics.map(({ label, amount }): [string, string] => [`On guidance: ${label}`, whole.format(amount)])]} />
    </Section>
    {outcomes !== undefined && <Section id="entry-decisions" title="The lead’s decisions">
      {outcomes ? <Pairs items={(Object.keys(decisions) as (keyof typeof decisions)[]).map((key) => [decisions[key], whole.format(outcomes[key])])} /> : <p>None recorded for this round.</p>}
    </Section>}
  </>
}

const DelegateDetail = ({ entry }: { entry: DelegateRow }) => <Pairs items={[
  ['Started by', agents[entry.host]], ['Ran on', agents[entry.provider]], ['Started as', entry.native ? 'Native sub-agent' : entry.remote ? 'T3 delegate on another machine' : 'T3 delegate'],
  ['Restart of an earlier task', entry.restart ? 'Yes' : 'No'], ['Cancelled', entry.cancelled ? 'Yes' : 'No'],
  ['Follow-ups', entry.followUps ? `${whole.format(entry.followUps)}, ${whole.format(entry.afterHandback)} after handback` : 'None'],
]} />

const titleOf = (entry: Entry) => {
  switch (entry.kind) {
    case 'session': return `${sessionKinds[entry.sessionKind]} session`
    case 'review-round': return `${entry.reviewKind === 'review-loop' ? 'Review loop' : 'Review panel'}, round ${entry.round}`
    case 'delegate': return `${roles[entry.role]} delegate`
  }
}
const Detail = ({ entry }: { entry: Entry }) => {
  switch (entry.kind) {
    case 'session': return <SessionDetail entry={entry} />
    case 'review-round': return <ReviewDetail entry={entry} />
    case 'delegate': return <DelegateDetail entry={entry} />
  }
}

const pageRows = 25

const Activity = ({ names, rows, limit, open }: { names: Names; rows: Entry[]; limit: number; open: (entry: Entry, row: HTMLElement) => void }) => (
  <HubTable title="Recent activity" opens empty={rows.length ? undefined : 'No activity for this selection.'} columns={['When', 'Machine', 'Kind', 'Summary']}>
    {rows.slice(0, limit).map((row, index) => {
      const machine = machineName(names, row.machine)
      return <tr key={index}>
        <th scope="row"><LinkButton id={`entry-${index}`} aria-haspopup="dialog" aria-label={`${showDate(row.date)}, ${kinds[row.kind]}, ${machine}: ${summaryOf(row)}`}
          onClick={({ currentTarget }) => open(row, currentTarget)}><time dateTime={row.date}>{showDate(row.date)}</time></LinkButton></th>
        <td>{machine}</td>
        <td>{kinds[row.kind]}</td>
        <td>{summaryOf(row)}</td>
      </tr>
    })}
  </HubTable>
)

export const Log = ({ data }: { data: LogData }) => {
  const [kind, setKind] = useState('all')
  const [limit, setLimit] = useState(pageRows)
  const [{ entry, open }, setPanel] = useState<{ entry: Entry | null; open: boolean }>({ entry: null, open: false })
  const opener = useRef<HTMLElement | null>(null)
  const rows = data.activity.filter((row) => kind === 'all' || kind === row.kind)
  return <>
    <PageHeader title="Log" period={data.period}>
      <StatusLine tone="info">Up to 100 recent entries per machine and activity type.</StatusLine>
    </PageHeader>
    <div className="analytics-filters">
      <Filter label="Show" value={kind} change={(value) => { setKind(value); setLimit(pageRows) }} choices={[['all', 'All activity'], ...Object.entries(kinds)]} />
    </div>
    <Activity names={data.names} rows={rows} limit={limit} open={(next, row) => {
      opener.current = row
      setPanel({ entry: next, open: true })
    }} />
    {/* The panel's content stays while the sheet closes. */}
    <Sheet open={open} onOpenChange={(next) => setPanel({ entry, open: next })}>
      <SheetContent side="right" closeLabel="Close" finalFocusRef={opener}>
        {entry && <>
          <SheetHeader>
            <SheetTitle>{titleOf(entry)}</SheetTitle>
            <SheetDescription>{showDay(entry.date)} · {machineName(data.names, entry.machine)}{entry.kind !== 'delegate' && ` · ${agents[entry.host]}`}</SheetDescription>
          </SheetHeader>
          <SheetBody className="analytics-sheet"><Detail entry={entry} /></SheetBody>
        </>}
      </SheetContent>
    </Sheet>
    {rows.length > pageRows && <div className="analytics-more">
      <span className="analytics-meta" role="status">Showing {whole.format(Math.min(limit, rows.length))} of {whole.format(rows.length)} entries</span>
      {limit < rows.length && <Button variant="secondary" size="sm" onClick={() => {
        setLimit(limit + 4 * pageRows)
        // The button goes with the last rows, so focus moves to the first new one.
        requestAnimationFrame(() => document.getElementById(`entry-${limit}`)?.focus())
      }}>Show {whole.format(Math.min(4 * pageRows, rows.length - limit))} more</Button>}
    </div>}
    <HubTable title="Nightly runs" empty={data.nights.length ? undefined : 'No morning reports for these activity dates.'}
      columns={['Night', numeric('Machines reporting')]}>
      {data.nights.map(({ night, machines }) => <tr key={night}>
        <th scope="row"><time dateTime={night}>{showDay(night)}</time></th><td data-numeric>{machines}</td>
      </tr>)}
    </HubTable>
    <HubTable title="Excluded sessions in this period" empty={data.exclusions.length ? undefined : 'No session counts received.'}
      columns={['Machine', numeric('Outside sources'), numeric('Opening only')]}>
      {data.exclusions.map(({ machine, outsideSources, opening }) => <tr key={machine}>
        <th scope="row">{machineName(data.names, machine)}</th><td data-numeric>{outsideSources}</td><td data-numeric>{opening}</td>
      </tr>)}
    </HubTable>
  </>
}
