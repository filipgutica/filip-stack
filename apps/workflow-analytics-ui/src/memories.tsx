import { Badge, SearchField, SectionHeader, Sheet, SheetContent, StatusLine, Tabs, TabsContent, TabsList, TabsTrigger, UndoBar } from '@filipgutica/react-ui'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { flushSync } from 'react-dom'
import './memories.css'
import { Age, appliesTo, endings, sendChange, viewIds, viewOf, views } from './memories-data'
import type { Action, List, Memory, View } from './memories-data'
import { MemoryPanel } from './memories-panel'
import { quantity, useSelection, whole } from './page-parts'

export type MemoriesData = { memories: { state: 'limited' } | { state: 'unavailable' } | ({ state: 'ready' } & List) }

// The width where the details no longer fit beside the list, as the stylesheet has it.
const narrowQuery = '(max-width: 800px)'
const useNarrow = () => {
  const [narrow, setNarrow] = useState(() => window.matchMedia(narrowQuery).matches)
  useEffect(() => {
    const media = window.matchMedia(narrowQuery)
    const update = () => setNarrow(media.matches)
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])
  return narrow
}

const sourceNames: Record<string, string> = { conversation: 'Conversation', review: 'Review', commit: 'Commit', 'local-artifact': 'File', manual: 'Note', merge: 'Merge', sync: 'Synced' }
const rowId = (id: string) => `memory-${id.split(':').at(-1)}`
const rowElement = (id: string | null) => (id ? document.getElementById(rowId(id)) : null)

type Group = { label: string; rows: Memory[] }
// Shared memories first, then a group for each project, each by subject so near-duplicates sit together.
const groupsOf = (memories: Memory[]): Group[] => {
  const groups = new Map<string, Memory[]>()
  for (const memory of memories) groups.set(appliesTo(memory), [...(groups.get(appliesTo(memory)) ?? []), memory])
  return [...groups]
    .map(([label, rows]) => ({ label, rows: rows.sort((left, right) => left.subject.localeCompare(right.subject) || right.createdAt.localeCompare(left.createdAt)) }))
    .sort((left, right) => Number(right.rows[0].scope === 'shared') - Number(left.rows[0].scope === 'shared') || left.label.localeCompare(right.label))
}

const Row = ({ memory, first, view, asOf, current, tabbable, open }: {
  memory: Memory; first: boolean; view: View; asOf: string; current: boolean; tabbable: boolean; open: () => void
}) => {
  const { shown, history } = memory
  return <li>
    <button type="button" id={rowId(memory.id)} className="memories-row" aria-current={current || undefined} tabIndex={tabbable ? 0 : -1} onClick={open}>
      <span className="memories-subject" data-repeat={!first || undefined}>{memory.subject}</span>
      <span className="memories-text">{memory.learning}</span>
      <span className="memories-source">{view === 'removed' ? endings[memory.status] : sourceNames[memory.learnedFrom]}</span>
      {view === 'saved' && shown && <span className="memories-shown" title={`Shown ${quantity(shown.times, 'time')}`}><span className="fg-sr-only">Shown </span>{whole.format(shown.times)}×</span>}
      <Age at={view === 'removed' ? history.at(-1)!.at : memory.createdAt} asOf={asOf} short />
    </button>
  </li>
}

type GroupsProps = { groups: Group[]; view: View; list: List; current?: string; closed: Set<string>; toggle: (label: string) => void; open: (id: string) => void }
const Groups = ({ groups, view, list, current, closed, toggle, open }: GroupsProps) => {
  const rows = visibleRows(groups, closed)
  // One Tab stop for the list, on the open row; the arrow keys move from there.
  const stop = rows.some(({ id }) => id === current) ? current : rows[0]?.id
  return groups.map((group, index) => {
    const { label } = group
    const expanded = !closed.has(label)
    return <section key={label} className="memories-group">
      <h2><button type="button" aria-expanded={expanded} aria-controls={`group-${index}`} onClick={() => toggle(label)}>
        <span>{label}</span><Badge>{whole.format(group.rows.length)}</Badge>
      </button></h2>
      <ul id={`group-${index}`} aria-label={label} hidden={!expanded}>
        {group.rows.map((memory, row) => <Row key={memory.id} memory={memory} first={memory.subject !== group.rows[row - 1]?.subject} view={view} asOf={list.asOf}
          current={memory.id === current} tabbable={memory.id === stop} open={() => open(memory.id)} />)}
      </ul>
    </section>
  })
}

const matches = (memory: Memory, words: string[]) => {
  const text = `${memory.learning} ${memory.subject} ${appliesTo(memory)}`.toLowerCase()
  return words.every((word) => text.includes(word))
}

const Bar = ({ list, search, onSearch }: { list: List; search: string; onSearch: (text: string) => void }) => {
  const count = (id: View) => list.memories.filter((memory) => viewOf(memory) === id).length
  const waiting = count('review')
  return <div className="memories-bar">
    <SectionHeader level={1} title={<>Memory <span className="memories-count">{whole.format(count('saved'))}<span className="fg-sr-only"> saved</span></span></>} />
    <TabsList size="sm" label="Memories">
      {viewIds.map((id) => <TabsTrigger key={id} value={id}>{views[id]}{id === 'review' && waiting > 0 && <Badge tone="warning">{whole.format(waiting)}</Badge>}</TabsTrigger>)}
    </TabsList>
    <SearchField size="sm" label="Search memories" placeholder="Search" value={search} onValueChange={onSearch} />
  </div>
}

// The change that the notice reports. Its button acts on the page as it is then, not as it was.
type Notice = { action: Action; id: string; merged: boolean; status: Memory['status'] }
const undoMessages: Partial<Record<Memory['status'], string>> = { withdrawn: 'Still removed by another machine', superseded: 'Still replaced by a newer memory' }
const messageFor = ({ action, merged, status }: Notice) => {
  if (action === 'promote') return 'Promoted'
  if (action === 'undo') return undoMessages[status] ?? 'Restored'
  return merged ? 'Merge undone' : 'Removed'
}
// A removal offers its undo. Every other change offers the memory it moved to another tab.
const ChangeNotice = ({ notice, close, undo, view }: { notice: Notice | null; close: () => void; undo: (id: string) => void; view: (id: string) => void }) => {
  const offersUndo = notice?.action === 'remove' && !notice.merged
  return <UndoBar open={Boolean(notice)} onOpenChange={(next) => { if (!next) close() }} message={notice ? messageFor(notice) : ''}
    undoLabel={offersUndo ? 'Undo' : 'View'} onUndo={() => { if (notice) (offersUndo ? undo : view)(notice.id) }} />
}

// The row that an arrow key moves to from the focused one.
const steppedRow = (event: KeyboardEvent, rows: Memory[]) => {
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key]
  const from = rows.findIndex(({ id }) => rowId(id) === (event.target as HTMLElement).id)
  if (!step || from < 0) return undefined
  event.preventDefault()
  return rows[from + step]
}

// The changed row leaves the list, so focus and the panel move on to its neighbour.
const neighbourOf = (rows: Memory[], id: string) => {
  const index = rows.findIndex((row) => row.id === id)
  return index < 0 ? null : (rows[index + 1] ?? rows[index - 1])?.id ?? null
}

const visibleRows = (groups: Group[], closed: Set<string>) => groups.filter(({ label }) => !closed.has(label)).flatMap((group) => group.rows)

// Beside the list a memory is always open. In a sheet, only the one the reader opened.
const openMemory = ({ list, rows, chosen, narrow }: { list: List; rows: Memory[]; chosen: string | null; narrow: boolean }) => (narrow
  ? list.memories.find(({ id }) => id === chosen)
  : rows.find(({ id }) => id === chosen) ?? rows[0])

// Sends one change at a time. Without a new list the change was made, but only a reload can show it.
const useChanges = ({ revision, onError, onChanged }: {
  revision: number
  onError: (id: string, text: string) => void
  onChanged: (change: { action: Action; id: string; status: Memory['status']; next: List }) => void
}) => {
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)
  // The answer can arrive after the reader moved on, so it acts on the page as it is then.
  const latest = useRef({ onError, onChanged })
  useEffect(() => { latest.current = { onError, onChanged } })
  const run = async (action: Action, id: string) => {
    setBusy(true)
    setNotice(null)
    const result = await sendChange({ action, id, revision })
    setBusy(false)
    if ('error' in result) latest.current.onError(id, result.error)
    else if (result.list) latest.current.onChanged({ action, id, status: result.status, next: result.list })
    else window.location.reload()
  }
  return { busy, notice, setNotice, run }
}

const emptyText = { saved: 'No saved memories.', review: 'Nothing to review.', removed: 'No removed memories.' }
const Listing = ({ words, ...groups }: GroupsProps & { words: string[] }) => <>
  {groups.view === 'review' && <p className="analytics-meta">Suggestions from other machines are not listed here.</p>}
  {groups.groups.length === 0 && <p>{words.length ? 'No memories match.' : emptyText[groups.view]}</p>}
  <Groups {...groups} />
</>
const toggled = (labels: Set<string>, label: string) => new Set(labels.has(label) ? [...labels].filter((each) => each !== label) : [...labels, label])

// The memory the reader chose, the one whose removal is being confirmed, and the one whose last
// change failed. A question or an error keeps its memory's ID, because another memory can open in
// its place, as when a group folds.
const usePanel = () => {
  const [chosen, setChosen] = useState<string | null>(null)
  const [question, setQuestion] = useState<{ id: string; confirming: boolean } | null>(null)
  const [failure, setFailure] = useState<{ id: string; text: string } | null>(null)
  const show = (id: string | null) => {
    setChosen(id)
    setQuestion(null)
    setFailure(null)
  }
  const stateOf = (id: string) => ({
    confirming: question?.id === id ? question.confirming : null,
    error: failure?.id === id ? failure.text : null,
    setConfirming: (confirming: boolean) => {
      setQuestion({ id, confirming })
      setFailure(null)
    },
  })
  return { chosen, show, stateOf, setFailure }
}

// Where focus goes after a change or a closed sheet: a row, or the list when that row is gone.
const useRowFocus = () => {
  const listRef = useRef<HTMLDivElement>(null)
  const returnTo = useRef<string | null>(null)
  const finalFocus = useMemo(() => ({
    get current() { return rowElement(returnTo.current) ?? listRef.current },
  }), [])
  return { listRef, returnTo, finalFocus, focusRow: (id: string | null) => (rowElement(id) ?? listRef.current)?.focus() }
}

const Dashboard = ({ initial }: { initial: List }) => {
  const [list, setList] = useState(initial)
  const { selection, select } = useSelection()
  const view = viewIds.find((id) => id === selection.view) ?? 'saved'
  const [search, setSearch] = useState('')
  const [closed, setClosed] = useState<Set<string>>(new Set())
  const { chosen, show, stateOf, setFailure } = usePanel()
  const { listRef, returnTo, finalFocus, focusRow } = useRowFocus()
  const narrow = useNarrow()
  // The sheet takes focus itself, so it opens at its title and not on its first button.
  const sheetRef = useRef<HTMLDialogElement>(null)

  const words = search.toLowerCase().split(/\s+/u).filter(Boolean)
  const groups = groupsOf(list.memories.filter((memory) => viewOf(memory) === view && matches(memory, words)))
  // A search opens every group, so no match stays hidden.
  const collapsed = words.length ? new Set<string>() : closed
  const rows = visibleRows(groups, collapsed)
  const memory = openMemory({ list, rows, chosen, narrow })

  const showView = (next: View, id: string | null = null) => {
    show(id)
    setSearch('')
    select({ view: next })
  }

  const unfold = (target: Memory) => setClosed((labels) => new Set([...labels].filter((label) => label !== appliesTo(target))))
  const openIt = (id: string) => {
    const target = list.memories.find((each) => each.id === id)!
    // The row must exist before it can take focus.
    flushSync(() => {
      unfold(target)
      showView(viewOf(target), id)
    })
    focusRow(id)
  }

  const { busy, notice, setNotice, run } = useChanges({
    revision: list.revision,
    onError: (id, text) => {
      // An undo from the notice can fail while another memory, or none, is open.
      if (memory?.id !== id) openIt(id)
      setFailure({ id, text })
    },
    onChanged: ({ action, id, status, next }) => {
      const merged = Boolean(list.memories.find((each) => each.id === id)?.actions.remove?.merge)
      const changed = next.memories.find((each) => each.id === id)!
      // An undo from the notice opens the memory it brought back to this tab.
      const back = viewOf(changed) === view
      const elsewhere = memory && memory.id !== id ? memory.id : null
      const target = back ? id : elsewhere ?? neighbourOf(rows, id)
      returnTo.current = target
      flushSync(() => {
        if (back) unfold(changed)
        setList(next)
        show(narrow ? null : target)
        setNotice({ action, id, merged, status })
      })
      // A sheet returns focus itself when it closes.
      if (!narrow || !memory) focusRow(target)
    },
  })

  const moveRow = (event: KeyboardEvent) => {
    const next = steppedRow(event, rows)
    if (!next) return
    if (!narrow) show(next.id)
    rowElement(next.id)?.focus()
  }

  // A repeated failure is a new alert, so the last one goes before the change starts.
  const change = (action: Action, id: string) => {
    setFailure(null)
    void run(action, id)
  }
  const panel = memory && <MemoryPanel key={memory.id} {...{ memory, list, busy }} {...stateOf(memory.id)} sheet={narrow} run={(action) => change(action, memory.id)} />
  return <Tabs className="memories" value={view} onValueChange={(next) => showView(next as View)}>
    <Bar list={list} search={search} onSearch={(text) => { setSearch(text); show(null) }} />
    {viewIds.map((id) => <TabsContent key={id} value={id} className="memories-panes">
      <div ref={listRef} className="memories-list" tabIndex={-1} onKeyDown={moveRow}>
        <Listing {...{ view, words, groups, list }} current={memory?.id} closed={collapsed} toggle={(label) => setClosed(toggled(closed, label))} open={(each) => { returnTo.current = each; show(each) }} />
      </div>
      {!narrow && panel && <aside className="memories-panel" aria-label="Details">{panel}</aside>}
    </TabsContent>)}
    <ChangeNotice notice={notice} close={() => setNotice(null)} undo={(id) => change('undo', id)} view={openIt} />
    {narrow && <Sheet open={Boolean(memory)} onOpenChange={(next) => { if (!next && !busy) show(null) }}>
      <SheetContent ref={sheetRef} tabIndex={-1} className="memories-sheet" initialFocusRef={sheetRef} finalFocusRef={finalFocus}>{panel}</SheetContent>
    </Sheet>}
  </Tabs>
}

const Closed = ({ children, tone }: { children: ReactNode; tone: 'warning' | 'danger' }) => (
  <SectionHeader level={1} title="Memory"><StatusLine tone={tone}>{children}</StatusLine></SectionHeader>
)

export const Memories = ({ data: { memories } }: { data: MemoriesData }) => {
  if (memories.state === 'limited') return <Closed tone="warning">This machine may not open memories. The hub config lists the machines that can.</Closed>
  if (memories.state === 'unavailable') return <Closed tone="danger">The hub cannot read its Field Guide. Update Field Guide on the hub machine, then reload this page.</Closed>
  return <Dashboard initial={memories} />
}
