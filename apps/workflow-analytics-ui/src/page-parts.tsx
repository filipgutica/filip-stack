import { Field, SectionHeader, Select, Table } from '@filipgutica/react-ui'
import { useEffect, useState } from 'react'
import type { ComponentProps, ReactNode } from 'react'

const dateFormat = new Intl.DateTimeFormat(undefined, {
  month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})
export const Timestamp = ({ at }: { at: string }) => <time dateTime={at}>{dateFormat.format(new Date(at))}</time>

export const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 })
export const whole = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 })
const shortDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' })
export const showDate = (date: string) => shortDate.format(new Date(`${date}T12:00:00Z`))
const fullDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' })
export const showDay = (date: string) => fullDate.format(new Date(`${date}T12:00:00Z`))
export const percent = (part: number, all: number) => (all ? (100 * part) / all : null)
/** How a card's number moved since the period before. */
export type Shift = { text: string; direction: 'up' | 'down'; tone: 'good' | 'bad' | 'neutral' }
// A decimal helps only a small change. The badge and its period share one line of a phone's card.
const share = (value: number) => (value < 0.1 ? '<0.1' : (value < 10 ? tenths : whole).format(Math.round(value * 10) / 10))
const tenths = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 })
/**
 * The move as a percentage. From zero there is none, so it is the difference. A figure that is itself a percentage
 * moves in points, because a percentage of one reads as the difference. Null when nothing moved.
 */
export const shiftOf = ({ now, then, format, better, points = false }: {
  now: number; then: number; format: (value: number) => string; better?: Shift['direction']; points?: boolean
}): Shift | null => {
  if (now === then) return null
  const direction = now > then ? 'up' : 'down'
  const gap = Math.abs(now - then)
  const text = points ? `${share(gap)} ${share(gap) === '1' ? 'pt' : 'pts'}` : then ? `${share((100 * gap) / Math.abs(then))}%` : format(gap)
  return { text, direction, tone: better ? (better === direction ? 'good' : 'bad') : 'neutral' }
}
/** The one line under a card's number. Detail belongs in the page's status or in the panel. */
export const compared = (size: number, change: Shift | null) => `${change ? 'vs' : 'Same as'} prior ${size}d`

export const quantity = (n: number, unit: string, plural = `${unit}s`) => `${whole.format(n)} ${n === 1 ? unit : plural}`
export const numeric = (label: string) => ({ label, numeric: true as const })

export type Period = { size: number; start: string; end: string; asOf: string; latest: string | null; zone: string }

type PageLink = { href: string; label: string; current: boolean }
/** The segmented control's look on links, because each one loads a new page. */
const LinkSwitch = ({ label, links }: { label: string; links: PageLink[] }) => (
  <nav className="analytics-switch" aria-label={label}>
    {links.map((link) => <a key={link.href} href={link.href} aria-current={link.current ? 'page' : undefined}>{link.label}</a>)}
  </nav>
)

/** Field Guide's pages that the hub offers: Activity while a machine has sent counts, Memories while the hub config turns it on. */
export type Nav = { fieldGuide?: boolean; memories?: boolean }
export const guidePlaces = (nav?: Nav) => [
  ...(nav?.fieldGuide ? [{ href: '/field-guide', label: 'Activity' }] : []),
  ...(nav?.memories ? [{ href: '/memories', label: 'Memories' }] : []),
]
/** Moves between Field Guide's pages. Null while there is only one. */
export const guideSwitch = (nav: Nav) => {
  const places = guidePlaces(nav)
  const { pathname, search } = window.location
  return places.length > 1 ? <LinkSwitch label="Field Guide" links={places.map(({ href, label }) => ({ href: href + search, label, current: href === pathname }))} /> : null
}

/** `places` switches between the pages of one section, so it comes before the range. `hash` is the page's current selection, so a new period opens on the same view. */
export const PageHeader = ({ title, period, places, hash = '', children }: { title: string; period: Period; places?: ReactNode; hash?: string; children?: ReactNode }) => {
  const { size, start, end, asOf, latest, zone } = period
  const updated = new Intl.DateTimeFormat(undefined, {
    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short', timeZone: zone,
  }).format(new Date(asOf))
  const coverage = !latest ? 'No reports yet' : latest < end ? `Stale, last activity report ${showDate(latest)}` : `Reports through ${showDate(latest)}`
  const range = <LinkSwitch label="Date range" links={[7, 14, 28, 90, 180].map((days) => ({ href: `?days=${days}${hash}`, label: `${days} days`, current: days === size }))} />
  return <SectionHeader level={1} title={title} actions={places ? undefined : range}
    meta={<>{showDate(start)}–{showDate(end)} · {coverage} · Page updated <time dateTime={asOf}>{updated}</time></>}>
    {places && <div className="analytics-places">{places}{range}</div>}
    {children}
  </SectionHeader>
}

/** Display names from the hub config, by machine label. A machine without one shows its label. */
export type Names = Record<string, string>
export const machineName = (names: Names, label: string) => (Object.hasOwn(names, label) ? names[label] : label)

type Selection = Partial<Record<'metric' | 'view' | 'machine' | 'compare', string>>
const readSelection = (): Selection => Object.fromEntries(new URLSearchParams(window.location.hash.slice(1)))
const writeSelection = (selection: Selection) => {
  const values = Object.entries(selection).filter((entry): entry is [string, string] => Boolean(entry[1]))
  return values.length ? `#${new URLSearchParams(values)}` : ''
}

/**
 * The page's selection lives in the URL fragment, which the hub never receives. Each choice is a history entry, so
 * Back undoes it. Callers check the values, because anyone can type them.
 */
export const useSelection = () => {
  const [selection, setSelection] = useState(readSelection)
  useEffect(() => {
    const update = () => setSelection(readSelection())
    window.addEventListener('hashchange', update)
    return () => window.removeEventListener('hashchange', update)
  }, [])
  const select = (next: Selection) => {
    setSelection(next)
    window.location.hash = writeSelection(next)
  }
  return { selection, select, hash: writeSelection(selection) }
}

/** Moves to a panel that a press changed out of sight, as on a phone. A panel in view keeps focus on the control. */
export const revealPanel = (id: string) => {
  const panel = document.getElementById(id)
  if (!panel || panel.getBoundingClientRect().top < window.innerHeight * 0.6) return
  panel.focus({ preventScroll: true })
  panel.scrollIntoView({ block: 'start' })
}

/** Opens something in place. Its chevron says so, so it needs no underline. */
export const LinkButton = (props: ComponentProps<'button'>) => <button type="button" className="analytics-link" {...props} />

export const Filter = ({ label, value, choices, change }: {
  label: string
  value: string
  choices: ReadonlyArray<readonly [string, string]>
  change: (value: string) => void
}) => (
  <Field label={label}>
    <Select value={value} onChange={(event) => change(event.target.value)}>
      {choices.map(([key, text]) => <option key={key} value={key}>{text}</option>)}
    </Select>
  </Field>
)

/** A table in a panel. A long one scrolls in place, so the page around it stays short. */
export const Records = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="analytics-records">
    <h3>{title}</h3>
    {children}
  </section>
)

/** Short named values in one row, such as the parts of a total. */
export const Facts = ({ label, items }: { label: string; items: { label: string; value: ReactNode }[] }) => (
  <dl className="analytics-facts" aria-label={label}>
    {items.map((item) => <div key={item.label}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}
  </dl>
)

type Column = string | { label: string; numeric: true }
/** A table on its own. `label` names its region, so place it under a visible title that says the same. */
export const DataRows = ({ label, columns, children }: { label: string; columns: Column[]; children: ReactNode }) => (
  <Table label={label}>
    <thead>
      <tr>
        {columns.map((column) => typeof column === 'string'
          ? <th key={column} scope="col">{column}</th>
          : <th key={column.label} scope="col" data-numeric>{column.label}</th>)}
      </tr>
    </thead>
    <tbody>{children}</tbody>
  </Table>
)

export const HubTable = ({ title, empty, columns, children, opens }: {
  title: string
  /** Each row opens something, so the whole row is the target of its link button. */
  opens?: boolean
  empty?: string
  columns: Column[]
  children: ReactNode
}) => (
  // The table's own region carries the name, so this group has none.
  <div className={opens ? 'analytics-table analytics-opens' : 'analytics-table'}>
    <SectionHeader title={title} />
    {empty ? <p className="analytics-meta">{empty}</p> : <DataRows label={title} columns={columns}>{children}</DataRows>}
  </div>
)
