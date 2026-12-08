import { SectionHeader } from '@filipgutica/ui-react/components/section-header'
import { Table, TableBody, TableHead, TableHeader, TableRow } from '@filipgutica/ui-react/components/table'
import type { ReactNode } from 'react'

const dateFormat = new Intl.DateTimeFormat(undefined, {
  month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})
export const Timestamp = ({ at }: { at: string }) => <time dateTime={at}>{dateFormat.format(new Date(at))}</time>

export const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 })
export const whole = new Intl.NumberFormat()
const shortDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' })
export const showDate = (date: string) => shortDate.format(new Date(`${date}T12:00:00Z`))

/** Display names from the hub config, by machine label. A machine without one shows its label. */
export type Names = Record<string, string>
export const machineName = (names: Names, label: string) => (Object.hasOwn(names, label) ? names[label] : label)

const slug = (title: string) => title.toLowerCase().replaceAll(/[^a-z0-9]+/gu, '-').replace(/-$/u, '')

/** One question on a page: its answer in a sentence, its charts, what to do, and a closed note on the method. */
export const Question = ({ title, answer, todo, how, children }: {
  title: string
  answer: ReactNode
  todo: string
  how: string
  children?: ReactNode
}) => {
  const id = slug(title)
  return (
    <section className="analytics-question" aria-labelledby={id}>
      <SectionHeader id={id} title={title} />
      <p className="analytics-answer">{answer}</p>
      {children && <div className="analytics-grid">{children}</div>}
      <p className="analytics-todo"><strong>Do this:</strong> {todo}</p>
      <details className="analytics-how">
        <summary>How it's measured</summary>
        <p>{how}</p>
      </details>
    </section>
  )
}

export const HubTable = ({ title, empty, columns, children }: {
  title: string
  empty?: string
  columns: Array<string | { label: string; numeric: true }>
  children: ReactNode
}) => {
  const id = title.toLowerCase().replaceAll(' ', '-')
  return (
    <section className="memory-section" aria-labelledby={id}>
      <SectionHeader id={id} title={title} />
      {empty ? <p className="ui-meta">{empty}</p> : (
        <Table label={title}>
          <TableHeader>
            <TableRow>
              {columns.map((column) => typeof column === 'string'
                ? <TableHead key={column}>{column}</TableHead>
                : <TableHead key={column.label} numeric>{column.label}</TableHead>)}
            </TableRow>
          </TableHeader>
          <TableBody>{children}</TableBody>
        </Table>
      )}
    </section>
  )
}
