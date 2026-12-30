import { SectionHeader, Table } from '@filipgutica/react-ui'
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'

const dateFormat = new Intl.DateTimeFormat(undefined, {
  month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})
export const Timestamp = ({ at }: { at: string }) => <time dateTime={at}>{dateFormat.format(new Date(at))}</time>

export const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 })
export const whole = new Intl.NumberFormat()
const shortDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' })
export const showDate = (date: string) => shortDate.format(new Date(`${date}T12:00:00Z`))
export const quantity = (n: number, unit: string, plural = `${unit}s`) => `${whole.format(n)} ${n === 1 ? unit : plural}`
export const numeric = (label: string) => ({ label, numeric: true as const })

export type Period = { size: number; start: string; end: string; asOf: string; latest: string | null; zone: string }

/** `hash` is the page's current selection, so a new period opens on the same view. */
export const PageHeader = ({ title, period, hash = '', children }: { title: string; period: Period; hash?: string; children?: ReactNode }) => {
  const { size, start, end, asOf, latest, zone } = period
  const updated = new Intl.DateTimeFormat(undefined, {
    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short', timeZone: zone,
  }).format(new Date(asOf))
  const coverage = !latest ? 'No reports yet' : latest < end ? `Stale, last activity report ${showDate(latest)}` : `Reports through ${showDate(latest)}`
  return <SectionHeader level={1} title={title}
    actions={<nav className="analytics-period" aria-label="Date range">
      {[7, 14, 28, 90, 180].map((days) => <a key={days}
        href={`?days=${days}${hash}`} aria-current={days === size ? 'page' : undefined}>{days} days</a>)}
    </nav>}
    meta={<>{showDate(start)}–{showDate(end)} · {coverage} · Page updated <time dateTime={asOf}>{updated}</time></>}>
    {children}
  </SectionHeader>
}

/** Display names from the hub config, by machine label. A machine without one shows its label. */
export type Names = Record<string, string>
export const machineName = (names: Names, label: string) => (Object.hasOwn(names, label) ? names[label] : label)

type Selection = Partial<Record<'metric' | 'view' | 'machine', string>>
const readSelection = (): Selection | null => {
  const { hash } = window.location
  const values = Object.fromEntries(new URLSearchParams(hash.slice(1)))
  // Another fragment, such as the skip link's, is not a selection.
  return !hash || values.metric ? values : null
}
const writeSelection = (selection: Selection) => {
  const values = Object.entries(selection).filter((entry): entry is [string, string] => Boolean(entry[1]))
  return values.length ? `#${new URLSearchParams(values)}` : ''
}

/**
 * The page's selection lives in the URL fragment, which the hub never receives. Each choice is a history entry, so
 * Back undoes it. Callers check the values, because anyone can type them.
 */
export const useSelection = () => {
  const [selection, setSelection] = useState<Selection>(() => readSelection() ?? {})
  useEffect(() => {
    const update = () => {
      const next = readSelection()
      if (next) setSelection(next)
    }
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

export const Disclosure = ({ id, title, children }: { id?: string; title: string; children: ReactNode }) => (
  <details className="analytics-disclosure" id={id}>
    <summary>{title}</summary>
    <div>{children}</div>
  </details>
)

/** Opens closed evidence before moving to it. */
export const openDisclosure = (id: string) => {
  const details = document.getElementById(id)
  if (!(details instanceof HTMLDetailsElement)) return
  details.open = true
  details.querySelector('summary')?.focus({ preventScroll: true })
  details.scrollIntoView({ block: 'start' })
}

export const LinkButton = ({ onClick, children }: { onClick: () => void; children: ReactNode }) => (
  <button type="button" className="analytics-link" onClick={onClick}>{children}</button>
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

export const HubTable = ({ title, empty, columns, children }: {
  title: string
  empty?: string
  columns: Column[]
  children: ReactNode
}) => (
  // The table's own region carries the name, so this group has none.
  <div className="analytics-table">
    <SectionHeader title={title} />
    {empty ? <p className="analytics-meta">{empty}</p> : <DataRows label={title} columns={columns}>{children}</DataRows>}
  </div>
)
