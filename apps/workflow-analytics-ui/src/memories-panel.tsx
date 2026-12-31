import { Alert, Button, InfoTip, SheetBody, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@filipgutica/react-ui'
import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { Age, appliesTo, endings, shownText } from './memories-data'
import type { Action, List, Memory } from './memories-data'
import { quantity } from './page-parts'

const sources: Record<string, string> = {
  conversation: 'From a conversation', review: 'From a code review', commit: 'From a commit', 'local-artifact': 'From a file',
  manual: 'From a note', merge: 'Merged from older memories', sync: 'From another machine',
}

const blockedReasons: Record<string, string> = {
  replaced: 'A newer memory replaced this one.',
  'merge-final': 'This memory merged others, and that merge can no longer be undone here, so it cannot be removed on this page.',
  'merge-undone': 'Its merge was undone, so the memories it replaced are saved again.',
  'removed-elsewhere': 'Another machine removed this memory. Undo it there.',
  'earlier-version': 'An earlier Field Guide version removed this memory, so it cannot be restored here.',
  'archive-final': 'This memory was archived for good.',
}

const agents = ({ reach }: Memory) => (reach === 'synced' ? 'Agents on all synced machines' : 'Agents on the hub machine')
const removalEffect = (memory: Memory) => {
  const { status, reach, actions } = memory
  if (actions.remove?.merge) {
    const count = actions.remove.returns.length
    const outcome = count ? `${quantity(count, 'memory', 'memories')} it merged ${count === 1 ? 'is' : 'are'} saved again.` : 'The memories it merged stay removed, because another machine removed them.'
    return `${outcome} This cannot be undone.`
  }
  if (status === 'candidate') return 'It leaves the review list. You can undo this.'
  return `${agents(memory)} stop using it.${reach === 'waiting' ? ' Other machines follow after an agent next works in this project there.' : ''} You can undo this.`
}

/** The panel beside the list, or the same three parts in a sheet. */
const Frame = ({ sheet, title, description, footer, children }: { sheet: boolean; title: string; description?: string; footer?: ReactNode; children: ReactNode }) => (sheet
  ? <>
    <SheetHeader>
      <SheetTitle>{title}</SheetTitle>
      {description && <SheetDescription>{description}</SheetDescription>}
    </SheetHeader>
    <SheetBody className="memories-detail">{children}</SheetBody>
    {footer && <SheetFooter>{footer}</SheetFooter>}
  </>
  : <div className="memories-detail">
    <h2>{title}</h2>
    {description && <p>{description}</p>}
    {children}
    {footer && <div className="memories-actions">{footer}</div>}
  </div>)

const Failure = ({ text }: { text: string }) => {
  const ref = useRef<HTMLDivElement>(null)
  // A block body: React would call the promise that scrollIntoView can return as this effect's cleanup.
  useEffect(() => { ref.current?.scrollIntoView({ block: 'nearest' }) }, [text])
  return <Alert ref={ref} tone="danger" role="alert">
    <p>{text}</p>
    {text.includes('Reload') && <Button variant="secondary" size="sm" onClick={() => window.location.reload()}>Reload</Button>}
  </Alert>
}

type PanelProps = {
  memory: Memory
  list: List
  sheet: boolean
  busy: boolean
  error: string | null
  run: (action: Action) => void
}

const Confirm = ({ memory, list, sheet, busy, error, run, cancel }: PanelProps & { cancel: () => void }) => {
  const { returns = [], merge } = memory.actions.remove ?? {}
  const older = merge ? undefined : list.memories.find(({ id }) => id === returns[0])
  const cancelRef = useRef<HTMLButtonElement>(null)
  useEffect(() => { cancelRef.current?.focus() }, [])
  return <Frame sheet={sheet} title={merge ? 'Undo this merge?' : 'Remove this memory?'} description={removalEffect(memory)} footer={<>
    <Button ref={cancelRef} variant="secondary" size="sm" onClick={cancel}>Cancel</Button>
    <Button variant="danger" size="sm" loading={busy} onClick={() => run('remove')}>{merge ? 'Undo merge' : 'Remove'}</Button>
  </>}>
    <blockquote>{memory.learning}</blockquote>
    {older && <section><h3>This older memory comes back</h3><p>{older.learning}</p></section>}
    {memory.confirmed && <p>You confirmed this memory. Undo does not bring that confirmation back.</p>}
    {error && <Failure text={error} />}
  </Frame>
}

const Origin = ({ memory: { evidence, learnedFrom, createdAt }, asOf }: { memory: Memory; asOf: string }) => <section>
  <h3>Where it came from</h3>
  {evidence.length ? <ul>
    {evidence.map(({ summary, at, kind }, index) => <li key={index}>{summary}{(kind !== learnedFrom || at !== createdAt) && <span className="analytics-meta">{sources[kind]} · <Age at={at} asOf={asOf} /></span>}</li>)}
  </ul> : <p>{learnedFrom === 'sync' ? 'The machine that learned it keeps the evidence.' : 'No evidence is stored.'}</p>}
</section>

const relations = { reinforces: 'Supports', refines: 'Refines', contradicts: 'Contradicts' }
const eventLabel = ({ to }: Memory['history'][number], before?: string) => {
  if (to !== 'active' && to !== 'candidate') return endings[to]
  if (!before) return to === 'active' ? 'Saved' : 'Suggested'
  return before === 'candidate' ? 'Promoted' : 'Restored'
}

// Only what the lines above do not already say: how it relates to another memory, and why no action is offered.
const Context = ({ memory, list }: { memory: Memory; list: List }) => {
  const { status, relationship, history, actions, underReview } = memory
  const find = (id?: string) => list.memories.find((each) => each.id === id)
  const related = find(relationship?.targetId)
  const replacement = status === 'superseded' ? find(history.at(-1)?.replacementId) : undefined
  return <>
    {related && <section><h3>{relations[relationship!.kind]} this {related.status === 'active' ? 'saved ' : ''}memory</h3><p>{related.learning}</p></section>}
    {replacement && <section><h3>Replaced by</h3><p>{replacement.learning}</p></section>}
    {history.length > 1 && <section>
      <h3>History</h3>
      <dl className="analytics-list">
        {history.map((event, index) => <div key={index}><dt>{eventLabel(event, history[index - 1]?.to)}</dt><dd><Age at={event.at} asOf={list.asOf} /></dd></div>).reverse()}
      </dl>
    </section>}
    {underReview && <p>Agents do not see this memory while it is under review.</p>}
    {actions.blocked && !replacement && <p>{blockedReasons[actions.blocked]}</p>}
  </>
}

const Detail = ({ memory, list, sheet, busy, error, run, confirm, focusRemove }: PanelProps & { confirm: () => void; focusRemove: boolean }) => {
  const { actions, shown, status } = memory
  const removeRef = useRef<HTMLButtonElement>(null)
  // Cancel took the focused button away, so focus returns to the one that opened the question.
  useEffect(() => { if (focusRemove) removeRef.current?.focus() }, [focusRemove])
  return <Frame sheet={sheet} title={memory.learning} footer={!actions.blocked && <>
    {actions.remove && <Button ref={removeRef} variant="secondary" size="sm" onClick={confirm}>{actions.remove.merge ? 'Undo merge' : 'Remove'}</Button>}
    {actions.promote && <Button size="sm" loading={busy} onClick={() => run('promote')}>Promote</Button>}
    {actions.undo && <Button variant="secondary" size="sm" loading={busy} onClick={() => run('undo')}>Undo removal</Button>}
  </>}>
    <dl className="memories-facts">
      <div><dt>Applies to</dt><dd>{appliesTo(memory)}</dd></div>
      <div><dt>Subject</dt><dd>{memory.subject}</dd></div>
      <div><dt>Learned</dt><dd>{sources[memory.learnedFrom]} <span>· <Age at={memory.createdAt} asOf={list.asOf} /></span></dd></div>
      {shown && status === 'active' && <div>
        <dt>Shown<InfoTip label="About this count">Times Field Guide gave this memory to an agent on the hub machine since <Age at={list.shownSince!} asOf={list.asOf} full />. It does not show that the agent used it, and it leaves out other machines.</InfoTip></dt>
        <dd>{shownText(shown)}{shown.last && <span> · last <Age at={shown.last} asOf={list.asOf} /></span>}</dd>
      </div>}
    </dl>
    {memory.examples.map((example) => <section key={example.kind}>
      <h3>{example.kind === 'pattern' ? 'Do' : 'Avoid'}</h3>
      {/* Plain text: the library's highlighter would add a megabyte to the hub for a few lines. */}
      <pre tabIndex={0}><code>{example.code}</code></pre>
    </section>)}
    <Origin memory={memory} asOf={list.asOf} />
    <Context memory={memory} list={list} />
    {actions.promote && <p className="analytics-meta">{agents(memory)} start using a promoted memory. It approves no actions.</p>}
    {error && <Failure text={error} />}
  </Frame>
}

export const MemoryPanel = ({ confirming, setConfirming, ...panel }: PanelProps & { confirming: boolean | null; setConfirming: (next: boolean) => void }) => (confirming
  ? <Confirm {...panel} cancel={() => setConfirming(false)} />
  : <Detail {...panel} confirm={() => setConfirming(true)} focusRemove={confirming === false} />)
